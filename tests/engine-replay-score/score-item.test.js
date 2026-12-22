'use strict';
// Scoring one replay item: a clone at the item's base, the engine's Build step, the card's affected-test step and the
// Review step, and one scoring line or a not-run reason. The git is real; the worker launcher and the test runner are
// fakes passed through `deps`, so no worker or test command ever starts here.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { scratchDir } = require('../helpers/tmp-dir');
const { readText } = require('../helpers/read-skill');
const { loadProcess, routeWorkerSteps, BRIEFS_DIR } = require('../../plugin/bin/lib/engine/shapes');
const admitMod = require('../../plugin/bin/lib/engine/admit');
const { scoreItem, scrubOf, passOf, STATIONS, unreplayable } = require('../../tools/engine-replay-score/score-item');

const PROC = loadProcess();
const MODELS = { implement: { model: 'sonnet', effort: 'medium' }, read: { model: 'opus', effort: 'medium' } };
const CARD = { tests: { affected: 'node --test current', full: 'ci' }, conventions: [], screens: [] };
const BASE_CARD = 'card: 1\ntests:\n  affected: npm test\n  full: ci\n';
const TOKENS = { input: 10, output: 2, cacheWrite: 3, cacheRead: 4 };
const NOW = () => new Date('2026-12-01T12:00:00Z');
const firstLine = (file) => readText(file).split('\n')[0];

// The hermetic git environment of the fixture repositories, and a git call in `cwd` under it.
const gitEnv = (home) => ({
  PATH: process.env.PATH, HOME: home, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1',
  GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@example.invalid', GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@example.invalid',
});
const gitIn = (cwd, ...args) => execFileSync('git', ['-c', 'init.defaultBranch=main', '-c', 'commit.gpgsign=false', ...args], { cwd, env: gitEnv(cwd), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

// A scratch repository with one commit: src/a.js and, unless `card` is null, the project card. `later` adds a commit
// after it (the item's merged answer, src/b.js) on main, on a branch and under a tag; `files` are more files of the seed.
function fixture({ card = BASE_CARD, later = false, files = {} } = {}) {
  const root = scratchDir('replay-score-root-', { realpath: true });
  const git = (...args) => gitIn(root, ...args);
  git('init', '--quiet');
  fs.mkdirSync(path.join(root, 'src'));
  fs.writeFileSync(path.join(root, 'src', 'a.js'), 'one\n');
  if (card !== null) {
    fs.mkdirSync(path.join(root, '.claude-tweaks'));
    fs.writeFileSync(path.join(root, '.claude-tweaks', 'project-card.yml'), card);
  }
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), text);
  }
  git('add', '-A');
  git('commit', '--quiet', '-m', 'seed');
  const base = git('rev-parse', 'HEAD');
  if (!later) return { root, base };
  fs.writeFileSync(path.join(root, 'src', 'b.js'), 'the answer\n');
  git('add', '-A');
  git('commit', '--quiet', '-m', 'the merged answer');
  git('branch', 'answer');
  git('tag', 'v-answer');
  return { root, base, later: git('rev-parse', 'HEAD') };
}

// A reply with one finding inside the change at src/a.js:2: listed (ship true) unless `ship` is false, when it is open
// and sends the item back to Build.
const READINGS = { instruction: { yes: false, why: 'none' }, sensitive: { yes: false, why: 'none' }, asked: 'nothing' };
const reviewReply = (text = 'line two is wrong', { ship = true } = {}) => JSON.stringify({
  readings: READINGS,
  findings: [{ inside: true, ship, where: 'src/a.js:2', text }],
  verdicts: {},
});
const openReply = (text) => reviewReply(text, { ship: false });
// A reply that finds nothing new and says the open finding f1 is fixed.
const FIXED_REPLY = JSON.stringify({ readings: READINGS, findings: [], verdicts: { f1: 'fixed' } });
// A reply function for fakeLauncher: the n-th Review gets list[n - 1], the last one after the list runs out.
const replies = (list) => { let n = 0; return () => list[Math.min(n++, list.length - 1)]; };

// A card the Build worker leaves, with `status`; a gap's question goes in Open:.
const cardText = (status, open = 'none') => `CARD 1\nItem: #42 Fix a\nDid: edited src/a.js\nChanged: src/a.js\nDecided: none\nFor the next step: none\nOpen: ${open}\nSTATUS: ${status}\n`;

// A launcher fake: a build (a build-* or a task-* worker) appends a line to src/a.js and leaves a card; a review answers `reply`. Each writes its
// stream-json output file. `build`, `edit` and `card` may be functions of the build's try number (1, 2, ...): `card`
// is a status, or null for no card.
// `noResult`: a build's stream has no closing `result` line (a stream cut short).
function fakeLauncher({ build = {}, review = {}, edit = true, card = 'done', reply = reviewReply(), act, buildThrows, noResult = false } = {}) {
  const calls = [];
  let builds = 0;
  const at = (v, n) => (typeof v === 'function' ? v(n) : v);
  const fn = async (opts) => {
    calls.push(opts);
    const isBuild = /^(build|task)-/.test(opts.name); // a medium route's task visit is a Build worker too
    if (isBuild && buildThrows) throw new Error(buildThrows);
    if (isBuild) builds += 1;
    const outputFile = path.join(opts.outDir, `${opts.name}.out.jsonl`);
    const result = isBuild ? 'done' : (typeof reply === 'function' ? reply(opts) : reply);
    if (isBuild && act) act(opts, builds);
    if (isBuild && at(edit, builds)) fs.appendFileSync(path.join(opts.workingCopy, 'src', 'a.js'), 'two\n');
    const status = isBuild ? at(card, builds) : null;
    // a status word, or a whole card text (a string with a line break)
    if (status) fs.writeFileSync(path.join(opts.workingCopy, 'HANDOFF-CARD.txt'), status.includes('\n') ? status : cardText(status, status === 'gap' ? 'should a.js keep line one?' : 'none'));
    fs.writeFileSync(outputFile, isBuild && noResult ? '' : `${JSON.stringify({ type: 'result', result })}\n`);
    return {
      outcome: 'ended', reason: null, detail: null, block: { tokens: { ...TOKENS } }, outputFile,
      tallyFile: path.join(opts.outDir, `${opts.name}.tally.json`), ...(isBuild ? at(build, builds) : review),
    };
  };
  fn.calls = calls;
  return fn;
}

// A test runner fake; `result` may be a function of the call number (1, 2, ...).
function fakeRunner(result = { outcome: 'passed', output: '' }) {
  const calls = [];
  const fn = async (opts) => { calls.push(opts); return typeof result === 'function' ? result(calls.length) : result; };
  fn.calls = calls;
  return fn;
}

async function score({ diff, fx = fixture(), mergedFiles = ['src/b.js'], base, launcher = fakeLauncher(), runner = fakeRunner(), scratch, scrub, proc = PROC, card = CARD, deps = {}, signal, weights, wider, route, models = MODELS, issue = '# Fix a\nChange `src/a.js`.\n' } = {}) {
  const dir = scratch || scratchDir('replay-score-scratch-');
  const item = { name: '42', issue, title: 'Fix a', base: base || fx.base, mergedFiles, diff };
  const r = await scoreItem({
    item, root: fx.root, scratch: dir, proc, card, models, route,
    scrub: scrub || scrubOf({ replayDir: path.join(dir, 'set'), scratch: dir, home: os.homedir(), root: fx.root }), signal,
    deps: { launchWorker: launcher, runTestCommand: runner, now: NOW, ...deps }, weights, wider,
  });
  return { r, launcher, runner, scratch: dir, fx };
}

test('AC1.1: a scored item gives the whole line: its thirteen keys, in order, and their values', async () => {
  const fx = fixture();
  const { r } = await score({ fx });
  assert.strictEqual(r.notRun, undefined, r.notRun);
  const { line } = r;
  assert.strictEqual(line.item, '42');
  assert.strictEqual(line.testsFirstTime, true);
  assert.deepStrictEqual(line.filesChanged, ['src/a.js']);
  assert.deepStrictEqual(line.filesBesideMerged, ['src/a.js']);
  assert.deepStrictEqual(line.tokens, { input: 20, output: 4, cacheWrite: 6, cacheRead: 8 });
  assert.strictEqual(line.findings.findings[0].where, 'src/a.js:2');
  assert.deepStrictEqual(Object.keys(line), ['item', 'testsFirstTime', 'filesChanged', 'filesBesideMerged', 'tokens', 'findings', 'route', 'pass', 'ceilings', 'trips', 'testsLastTime', 'mergedTests', 'points']);
  assert.strictEqual(line.route, 'small');
  assert.strictEqual(line.pass, true);
  assert.strictEqual(line.ceilings, 0);
  assert.strictEqual(line.trips, 0);
  assert.strictEqual(line.testsLastTime, true);
  const inside = await score({ fx, mergedFiles: ['src/a.js'] });
  assert.deepStrictEqual(inside.r.line.filesBesideMerged, []);
});

test('AC1.1: a failing first test run is testsFirstTime false', async () => {
  const { r } = await score({ runner: fakeRunner({ outcome: 'failed', reason: null, output: 'not ok' }) });
  assert.strictEqual(r.line.testsFirstTime, false);
});

test('the test command comes from the card at the base commit, else the current card', async () => {
  const atBase = await score();
  assert.strictEqual(atBase.runner.calls[0].command, 'npm test');
  const none = await score({ fx: fixture({ card: null }) });
  assert.strictEqual(none.runner.calls[0].command, 'node --test current');
});

test("a card with tests.install: the replay's Test step runs the install and opens the package folders through the seams it was given, as the engine's does", async () => {
  // The base commit's card gives only tests.affected (cardFor); the install comes from the card the harness is handed.
  const card = { ...CARD, tests: { ...CARD.tests, install: 'npm ci' } };
  const installer = fakeRunner();
  const opened = [];
  const openPackages = (outDir) => {
    const dir = path.join(outDir, 'test-packages-fake');
    opened.push({ outDir, closes: 0 });
    return { dir, store: path.join(dir, 'store'), home: path.join(dir, 'home'), close() { opened[opened.length - 1].closes += 1; return null; } };
  };
  const { r, runner } = await score({ card, deps: { runInstallCommand: installer, openPackages } });
  assert.strictEqual(r.notRun, undefined, r.notRun);
  assert.strictEqual(r.line.testsFirstTime, true);
  // Build's install first, then Test's own: two installs, two folder sets, each closed once
  assert.strictEqual(installer.calls.length, 2);
  assert.strictEqual(installer.calls[1].command, 'npm ci');
  assert.deepStrictEqual(opened.map((o) => o.closes), [1, 1]);
  const home = path.join(opened[1].outDir, 'test-packages-fake', 'home');
  assert.strictEqual(installer.calls[1].packages.home, home);
  assert.strictEqual(runner.calls[0].packages.home, home);
  assert.deepStrictEqual(fs.readdirSync(opened[0].outDir).filter((f) => f.startsWith('test-packages-')), [], 'no real package folder was made');
});

const INSTALL_CARD = { ...CARD, tests: { ...CARD.tests, install: 'npm ci' } };
function fakePackages() {
  const opened = [];
  const openPackages = (outDir) => {
    const dir = path.join(outDir, 'test-packages-fake');
    const rec = { outDir, closes: 0 };
    opened.push(rec);
    return { dir, store: path.join(dir, 'store'), home: path.join(dir, 'home'), close() { rec.closes += 1; return null; } };
  };
  return { opened, openPackages };
}

test('buildTries runs the card install once and hands its home to every try', async () => {
  const installer = fakeRunner();
  const { opened, openPackages } = fakePackages();
  const closesWhenLastTryRan = [];
  const launcher = fakeLauncher({ card: (n) => (n === 1 ? 'partial' : 'done'), act: (opts, n) => { if (n === 2) closesWhenLastTryRan.push(opened[0].closes); } });
  const { r } = await score({ card: INSTALL_CARD, launcher, deps: { runInstallCommand: installer, openPackages } });
  assert.strictEqual(r.notRun, undefined, r.notRun);
  const builds = launcher.calls.filter((c) => c.name.startsWith('build-'));
  assert.strictEqual(builds.length, 2);
  const home = path.join(opened[0].outDir, 'test-packages-fake', 'home');
  assert.deepStrictEqual(builds.map((b) => b.packages && b.packages.home), [home, home]);
  assert.strictEqual(installer.calls[0].command, 'npm ci');
  assert.deepStrictEqual(closesWhenLastTryRan, [0], 'the folders stay open until the last try ends');
  // one install for Build, one for Test (its own folders)
  assert.deepStrictEqual(opened.map((o) => o.closes), [1, 1]);
  assert.strictEqual(installer.calls.length, 2);
});

test('buildTries: a card without tests.install makes no install for Build and hands the worker no packages', async () => {
  const installer = fakeRunner();
  const launcher = fakeLauncher();
  const { r } = await score({ launcher, deps: { runInstallCommand: installer } });
  assert.strictEqual(r.notRun, undefined, r.notRun);
  assert.strictEqual(installer.calls.length, 0);
  assert.ok(launcher.calls.filter((c) => c.name.startsWith('build-')).every((c) => c.packages === undefined));
});

test('buildTries: an install that fails is not run, and no worker starts', async () => {
  const launcher = fakeLauncher();
  const { opened, openPackages } = fakePackages();
  const installer = fakeRunner({ outcome: 'failed', code: 1, output: 'npm ERR! boom\n' });
  const { r } = await score({ card: INSTALL_CARD, launcher, deps: { runInstallCommand: installer, openPackages } });
  assert.ok(r.notRun.startsWith('the dependencies could not be installed:'), r.notRun);
  assert.strictEqual(launcher.calls.length, 0);
  assert.deepStrictEqual(opened.map((o) => o.closes), [1]);
});

test('buildTries: folders that cannot be made are not run, and a silent install too', async () => {
  const a = await score({ card: INSTALL_CARD, deps: { runInstallCommand: fakeRunner(), openPackages: () => { throw new Error('disk full'); } } });
  assert.ok(a.r.notRun.startsWith('the dependencies could not be installed:'), a.r.notRun);
  assert.ok(a.r.notRun.includes('disk full'), a.r.notRun);
  const b = await score({ card: INSTALL_CARD, deps: { runInstallCommand: fakeRunner({ outcome: 'interrupted', reason: 'silence' }) } });
  assert.ok(b.r.notRun.startsWith('the dependencies could not be installed:'), b.r.notRun);
});

test('buildTries: a stop of the harness during or after the install is its stop, not a failed install', async () => {
  const notInstalled = (r) => assert.ok(!/dependencies could not be installed/.test(r.notRun), r.notRun);
  // already stopped: nothing is opened or run
  const before = new AbortController();
  before.abort('pause');
  const pk0 = fakePackages();
  const installer0 = fakeRunner();
  const a = await score({ card: INSTALL_CARD, signal: before.signal, launcher: fakeLauncher(), deps: { runInstallCommand: installer0, openPackages: pk0.openPackages } });
  assert.strictEqual(a.r.notRun, 'the Build install was stopped (pause)');
  assert.strictEqual(installer0.calls.length + pk0.opened.length + a.launcher.calls.length, 0);
  const none = new AbortController();
  none.abort();
  const b = await score({ card: INSTALL_CARD, signal: none.signal, deps: { runInstallCommand: fakeRunner(), openPackages: fakePackages().openPackages } });
  assert.strictEqual(b.r.notRun, 'the Build install was stopped (engine-restart)');
  // stopped while the install ran, which ended by that stop
  const during = new AbortController();
  const pk1 = fakePackages();
  const c = await score({
    card: INSTALL_CARD, signal: during.signal,
    deps: { runInstallCommand: async () => { during.abort('pause'); return { outcome: 'interrupted', reason: 'pause' }; }, openPackages: pk1.openPackages },
  });
  assert.strictEqual(c.r.notRun, 'the Build install was stopped (pause)');
  assert.deepStrictEqual(pk1.opened.map((o) => o.closes), [1]);
  assert.strictEqual(c.launcher.calls.length, 0);
  // stopped after the install passed: its folders are closed and no worker starts
  const after = new AbortController();
  const pk2 = fakePackages();
  const d = await score({
    card: INSTALL_CARD, signal: after.signal,
    deps: { runInstallCommand: async () => { after.abort('pause'); return { outcome: 'passed', output: '' }; }, openPackages: pk2.openPackages },
  });
  assert.strictEqual(d.r.notRun, 'the Build install was stopped (pause)');
  assert.deepStrictEqual(pk2.opened.map((o) => o.closes), [1]);
  assert.strictEqual(d.launcher.calls.length, 0);
  // the runner's own silence is still a failed install
  const e = await score({ card: INSTALL_CARD, deps: { runInstallCommand: fakeRunner({ outcome: 'interrupted', reason: 'silence' }), openPackages: fakePackages().openPackages } });
  assert.ok(e.r.notRun.startsWith('the dependencies could not be installed:'), e.r.notRun);
  [a, b, c, d].forEach((x) => notInstalled(x.r));
});

test('buildTries: a card without tests.install and a stopped harness ends as it did before the install step: the worker was stopped', async () => {
  const ac = new AbortController();
  ac.abort('pause');
  const installer = fakeRunner();
  const { r, launcher } = await score({ signal: ac.signal, deps: { runInstallCommand: installer, openPackages: fakePackages().openPackages } });
  assert.strictEqual(r.notRun, 'the Build worker was stopped (pause)');
  assert.strictEqual(installer.calls.length, 0);
  assert.strictEqual(launcher.calls.length, 0);
});

test("the workers' clone holds the base and its history only: no remote, no path to the checkout, no later commit, and origin/main at the base", async () => {
  const fx = fixture({ later: true });
  let seen = null;
  const launcher = fakeLauncher({
    act: (opts) => {
      if (seen) return;
      const dir = opts.workingCopy;
      let laterObject = true;
      try { gitIn(dir, 'cat-file', '-e', fx.later); } catch (_) { laterObject = false; }
      const dotGit = path.join(dir, '.git');
      const logs = [];
      const walk = (d) => {
        for (const e of fs.readdirSync(d, { withFileTypes: true })) {
          const p = path.join(d, e.name);
          if (e.isDirectory()) walk(p); else logs.push({ file: path.relative(dotGit, p), text: readText(p) });
        }
      };
      walk(path.join(dotGit, 'logs'));
      seen = {
        logs,
        remotes: gitIn(dir, 'remote'),
        config: fs.readFileSync(path.join(dotGit, 'config'), 'utf8'),
        reachable: gitIn(dir, 'rev-list', '--all', '--reflog').split('\n'),
        refs: gitIn(dir, 'for-each-ref', '--format=%(refname) %(objectname)'),
        head: gitIn(dir, 'rev-parse', 'HEAD'),
        fetchHead: fs.existsSync(path.join(dotGit, 'FETCH_HEAD')),
        laterObject,
      };
    },
  });
  const { r } = await score({ fx, launcher });
  assert.strictEqual(r.notRun, undefined, r.notRun);
  assert.ok(seen.logs.some((l) => l.file === path.join('logs', 'HEAD')), 'the reflog of HEAD is read');
  for (const l of seen.logs) assert.ok(!l.text.includes(fx.root), `${l.file} names the checkout: ${l.text}`);
  assert.strictEqual(seen.remotes, '', 'the clone has no remote');
  assert.ok(!seen.config.includes(fx.root), seen.config);
  assert.strictEqual(seen.fetchHead, false, 'no FETCH_HEAD names the checkout');
  assert.strictEqual(seen.head, fx.base);
  assert.strictEqual(seen.refs, `refs/remotes/origin/main ${fx.base}`, 'no branch or tag; the one remote-tracking ref is the base, as the engine clone holds it');
  assert.deepStrictEqual(seen.reachable, [fx.base], 'nothing after the base is reachable from a ref or the reflog');
  assert.strictEqual(seen.laterObject, false, "the later commit's object is not in the clone");
});

test("the Test command's comparison point is the item's base, as in the engine's clone: run-tests.js's base resolves there and the change is measured from it", async () => {
  // tools/run-tests.js's impact selection calls resolveBase({ integrationBranch: 'main' }) in the checkout it runs in, then
  // changedFiles from that base; a clone with no origin/main or main cannot resolve it, and the selection runs the whole suite
  const { resolveBase, changedFiles } = require('../../plugin/bin/lib/verify/changed-files');
  const fx = fixture({ later: true });
  const seen = [];
  const runner = fakeRunner();
  const spy = async (opts) => {
    const execImpl = (cmd, args, options) => execFileSync(cmd, args, { ...options, cwd: opts.workingCopy, env: gitEnv(opts.workingCopy) });
    let base;
    try { base = resolveBase({ integrationBranch: 'main', execImpl }); } catch (err) { base = `unresolved: ${err.message}`; }
    seen.push({ base, files: base === fx.base ? changedFiles({ base, execImpl }).files : null });
    return runner(opts);
  };
  const { r } = await score({ fx, runner: spy });
  assert.strictEqual(r.notRun, undefined, r.notRun);
  assert.deepStrictEqual(seen, [{ base: fx.base, files: ['src/a.js'] }]);
});

// Runs `fn` with HOME at a fresh folder whose .gitconfig is `config`: the harness's git calls read the user's global
// config from HOME (it strips GIT_*), so this is the user's config as the harness sees it.
async function withUserGitConfig(config, fn) {
  const home = scratchDir('replay-score-home-', { realpath: true });
  fs.writeFileSync(path.join(home, '.gitconfig'), config);
  const was = process.env.HOME;
  process.env.HOME = home;
  try { return await fn(home); } finally { if (was === undefined) delete process.env.HOME; else process.env.HOME = was; }
}

test("the base fetch names protocol v2: a user's protocol.version=0 does not refuse a base no ref points at", async () => {
  const fx = fixture({ later: true }); // the base is no ref's tip, so v0 would not advertise it
  const { r } = await withUserGitConfig('[protocol]\n\tversion = 0\n', () => score({ fx }));
  assert.strictEqual(r.notRun, undefined, r.notRun);
  assert.deepStrictEqual(r.line.filesChanged, ['src/a.js']);
});

test("a fetch that fails on a base the checkout holds says git's own first line, not that the base is absent", async () => {
  const fx = fixture({ later: true });
  const gone = path.join(scratchDir('replay-score-gone-', { realpath: true }), 'nowhere');
  // the fetch's URL is rewritten to a folder that is not a repository; the checks of the root itself do not use a URL
  const { r } = await withUserGitConfig(`[url "${gone}"]\n\tinsteadOf = ${fx.root}\n`, () => score({ fx }));
  assert.ok(r.notRun.startsWith('the replay clone failed: fatal: '), r.notRun);
  assert.ok(r.notRun.includes('nowhere'), `the fetch, the one call by URL, failed: ${r.notRun}`);
  assert.ok(r.notRun.includes('does not appear to be a git repository'), r.notRun);
  assert.ok(!r.notRun.includes('is not in this checkout'), r.notRun);
});

test("the workers get today's briefs", async () => {
  const { launcher } = await score();
  const [build, review] = launcher.calls;
  assert.ok(build.input.includes(firstLine(path.join(BRIEFS_DIR, 'implement.md'))));
  assert.ok(review.input.includes(firstLine(path.join(BRIEFS_DIR, 'review.md'))));
});

test('the issue material holds the title once: the engine puts the title in the card slot, not in the issue text', async () => {
  const { launcher } = await score();
  const text = launcher.calls[0].input;
  assert.strictEqual(text.split('Fix a').length - 1, 1);
  assert.ok(text.includes('Change `src/a.js`.'));
});

test('AC4.1: each failure is a reason, never a throw', async () => {
  const missing = 'f'.repeat(40);
  assert.deepStrictEqual((await score({ base: missing })).r, { notRun: `the base commit ${missing} is not in this checkout` });
  assert.deepStrictEqual((await score({ fx: fixture({ card: 'card: 1\n' }) })).r, { notRun: 'the project card at the base commit has no usable tests.affected' });
  assert.deepStrictEqual((await score({ launcher: fakeLauncher({ build: { outcome: 'died', reason: 'exit' } }) })).r, { notRun: 'the Build worker had no usable end in 2 tries (died (exit))' });
  const launchError = fakeRunner({ outcome: 'failed', reason: 'launch-error', output: '', detail: 'the sandbox could not start' });
  assert.deepStrictEqual((await score({ runner: launchError })).r, { notRun: 'the test command could not run on its commit: the sandbox could not start' });
  let why;
  try { JSON.parse('not json'); } catch (err) { why = err.message; }
  assert.deepStrictEqual((await score({ launcher: fakeLauncher({ reply: 'not json' }) })).r, { notRun: `the Review worker gave no usable reply in 2 tries (the reply is not JSON: ${why})` });
});

test("an issue over Build's material limit is scored as a fail that names it, not as not run: no worker starts, nothing is tested or reviewed", async () => {
  const limit = routeWorkerSteps(PROC, 'small').get('build.implement').material.issue;
  const { r, launcher, runner } = await score({ issue: `# Fix a\n${'x'.repeat(limit + 1)}\n` });
  assert.strictEqual(r.notRun, undefined, r.notRun);
  const { line } = r;
  const m = new RegExp(`^issue is (\\d+) characters; the limit is ${limit}$`).exec(line.overLimit);
  assert.ok(m && Number(m[1]) > limit, line.overLimit);
  assert.deepStrictEqual([line.pass, line.failed], [false, `the issue is over the material limit (${line.overLimit})`]);
  assert.deepStrictEqual([line.filesChanged, line.filesBesideMerged, line.findings, line.testsFirstTime, line.testsLastTime], [[], [], null, false, false]);
  assert.deepStrictEqual([line.held, line.givenBack, line.trips, line.ceilings], [undefined, undefined, 0, 0]);
  assert.strictEqual(line.mergedTests, 'not laid over: the issue is over the material limit, so no Build worker started');
  assert.deepStrictEqual([launcher.calls.length, runner.calls.length], [0, 0]);
});

test('a material kind other than the issue over its limit is still not run', async (t) => {
  t.mock.method(require('../../plugin/bin/lib/engine/build'), 'runBuild', async () => ({ refused: ['convention'], over: [{ kind: 'convention', size: 5, limit: 4 }] }));
  assert.deepStrictEqual((await score()).r, { notRun: 'the convention material is over its limit' });
});

test("Build takes the engine's tries: a done card with no change is tried again from the base, and both tries' tokens count", async () => {
  const seen = [];
  const launcher = fakeLauncher({ edit: (n) => n === 2, act: (opts) => seen.push(fs.readFileSync(path.join(opts.workingCopy, 'src', 'a.js'), 'utf8')) });
  const { r } = await score({ launcher });
  assert.strictEqual(r.notRun, undefined, r.notRun);
  const builds = launcher.calls.filter((c) => c.name.startsWith('build-'));
  assert.strictEqual(builds.length, 2);
  assert.deepStrictEqual(seen, ['one\n', 'one\n']);
  assert.ok(!builds[1].input.includes('### earlier-try'), 'a try after no valid card starts fresh');
  assert.deepStrictEqual(r.line.tokens, { input: 30, output: 6, cacheWrite: 9, cacheRead: 12 });
  assert.deepStrictEqual(r.line.filesChanged, ['src/a.js']);
});

test("Build's tries: a fresh try starts from the base tree, whatever the earlier worker left", async () => {
  const seen = [];
  const launcher = fakeLauncher({ card: (n) => (n === 1 ? 'invalid-status' : 'done'), act: (opts) => seen.push(fs.readFileSync(path.join(opts.workingCopy, 'src', 'a.js'), 'utf8')) });
  const { r } = await score({ launcher });
  assert.strictEqual(r.notRun, undefined, r.notRun);
  assert.deepStrictEqual(seen, ['one\n', 'one\n']);
  assert.deepStrictEqual(r.line.filesChanged, ['src/a.js']);
});

test("Build's tries: a fresh try after a continued one starts from the recorded start, not the base", async () => {
  const proc = JSON.parse(JSON.stringify(PROC));
  proc.stations.build.find((s) => s.step === 'implement').tries = 3;
  const seen = [];
  const launcher = fakeLauncher({
    build: (n) => (n === 1 ? { outcome: 'ceiling', reason: 'turns' } : n === 2 ? { outcome: 'died', reason: 'exit' } : {}),
    card: (n) => (n === 1 ? 'partial' : n === 2 ? null : 'done'),
    act: (opts) => seen.push(fs.readFileSync(path.join(opts.workingCopy, 'src', 'a.js'), 'utf8')),
  });
  const { r } = await score({ launcher, proc });
  assert.strictEqual(r.notRun, undefined, r.notRun);
  assert.deepStrictEqual(seen, ['one\n', 'one\ntwo\n', 'one\ntwo\n'], "try 3 starts from try 1's staged tree, not try 2's edits or the base");
  const builds = launcher.calls.filter((c) => c.name.startsWith('build-'));
  assert.ok(builds[2].input.includes('STATUS: partial'), "try 3 is handed try 1's card");
  assert.ok(!builds[2].input.includes('### earlier-try'), 'a try after a dead worker gets no earlier-try account');
});

test("Build's tries: a ceiling or a partial card is continued from the worker's edits and card, with the earlier try's account", async () => {
  for (const first of [{ build: (n) => (n === 1 ? { outcome: 'ceiling', reason: 'turns' } : {}), card: 'partial' }, { card: (n) => (n === 1 ? 'partial' : 'done') }]) {
    const seen = [];
    const launcher = fakeLauncher({ ...first, act: (opts) => seen.push(fs.readFileSync(path.join(opts.workingCopy, 'src', 'a.js'), 'utf8')) });
    const { r } = await score({ launcher });
    const builds = launcher.calls.filter((c) => c.name.startsWith('build-'));
    assert.strictEqual(r.notRun, undefined, r.notRun);
    if (first.build) {
      assert.strictEqual(r.line.held, 'no usable end in 2 tries (a partial card)', 'the engine would hold it; its tree is still scored');
      assert.deepStrictEqual(r.line.filesChanged, ['src/a.js']);
      assert.ok(launcher.calls.some((c) => c.name.startsWith('review-')), 'Review reads the held tree');
    } else assert.strictEqual(r.line.held, undefined);
    assert.strictEqual(builds.length, 2);
    assert.deepStrictEqual(seen, ['one\n', 'one\ntwo\n'], "the second try starts from the first try's edits");
    assert.ok(builds[1].input.includes('### earlier-try'), builds[1].input.slice(-600));
    assert.ok(builds[1].input.includes('STATUS: partial'), "the second try is handed the first try's card");
  }
});

test("Build's tries: a last try that ended with no valid card is held and scored; a dead last worker is not run", async () => {
  const noCard = (await score({ launcher: fakeLauncher({ card: null }) })).r;
  assert.strictEqual(noCard.notRun, undefined, noCard.notRun);
  assert.strictEqual(noCard.line.held, 'no usable end in 2 tries (ended)');
  assert.deepStrictEqual(noCard.line.filesChanged, ['src/a.js']);
  const deadLast = fakeLauncher({ card: null, build: (n) => (n === 2 ? { outcome: 'died', reason: 'exit' } : {}) });
  assert.deepStrictEqual((await score({ launcher: deadLast })).r, { notRun: 'the Build worker had no usable end in 2 tries (died (exit))' });
});

// The line of a Build that ended with no change: nothing tested, no files, Build's tokens (`builds` tries), no Review.
const emptyLine = (held, builds, { ceilings = 0, trips = 0 } = {}) => ({
  item: '42', testsFirstTime: false, filesChanged: [], filesBesideMerged: [],
  tokens: { input: 10 * builds, output: 2 * builds, cacheWrite: 3 * builds, cacheRead: 4 * builds }, findings: null, held,
  route: 'small', pass: false, failed: `held: ${held}`, ceilings, trips, testsLastTime: false, mergedTests: 'not laid over: Build left no change', points: null,
});

test("Build's tries: an end that left no change is scored, not run: nothing tested, no files, Build's tokens, no Review", async () => {
  for (const [launcher, held, builds] of [
    [fakeLauncher({ edit: false }), 'no usable end in 2 tries (a done card and no change)', 2],
    [fakeLauncher({ card: null, edit: false }), 'no usable end in 2 tries (ended with no change)', 2],
    [fakeLauncher({ card: 'partial', edit: false }), 'no usable end in 2 tries (a partial card with no change)', 2],
    [fakeLauncher({ card: 'gap', edit: false }), 'a gap card: should a.js keep line one? (no change)', 1],
  ]) {
    const { r, runner } = await score({ launcher });
    assert.deepStrictEqual(r, { line: emptyLine(held, builds) });
    assert.strictEqual(launcher.calls.filter((c) => c.name.startsWith('build-')).length, builds);
    assert.strictEqual(launcher.calls.filter((c) => c.name.startsWith('review-')).length, 0, 'Review is not run on an empty diff');
    assert.strictEqual(runner.calls.length, 0, 'nothing is tested');
  }
});

test("Build's tries: a last end at a ceiling that left no change is scored, its reason the ceiling's with no change", async () => {
  const launcher = fakeLauncher({ edit: false, card: null, build: { outcome: 'ceiling', reason: 'turns' } });
  const { r, runner } = await score({ launcher });
  assert.deepStrictEqual(r, { line: emptyLine('no usable end in 2 tries (ceiling (turns) with no change)', 2, { ceilings: 2 }) });
  assert.strictEqual(launcher.calls.filter((c) => c.name.startsWith('review-')).length, 0);
  assert.strictEqual(runner.calls.length, 0);
});

test("Build's tries: a dead last worker or a stream cut short stays not run, change or none", async () => {
  for (const edit of [true, false]) {
    const deadLast = fakeLauncher({ edit, card: null, build: (n) => (n === 2 ? { outcome: 'died', reason: 'exit' } : {}) });
    assert.deepStrictEqual((await score({ launcher: deadLast })).r, { notRun: 'the Build worker had no usable end in 2 tries (died (exit))' });
    const cut = fakeLauncher({ edit, card: null, noResult: true });
    assert.deepStrictEqual((await score({ launcher: cut })).r, { notRun: 'the Build worker had no usable end in 2 tries (ended)' });
    const cutGap = fakeLauncher({ edit, card: 'gap', noResult: true });
    assert.deepStrictEqual((await score({ launcher: cutGap })).r, { notRun: 'the Build worker met a gap it cannot settle: should a.js keep line one?' });
  }
});

test("Build's tries: a gap card is held at once; a stop or a launch error is never tried again; two silences are the engine's fault", async () => {
  const buildsOf = (l) => l.calls.filter((c) => c.name.startsWith('build-')).length;
  const gap = fakeLauncher({ card: 'gap' });
  const held = (await score({ launcher: gap })).r;
  assert.strictEqual(held.notRun, undefined, held.notRun);
  assert.strictEqual(held.line.held, 'a gap card: should a.js keep line one?');
  assert.deepStrictEqual(held.line.filesChanged, ['src/a.js']);
  assert.strictEqual(buildsOf(gap), 1);
  const stopped = fakeLauncher({ build: { outcome: 'interrupted', reason: 'signal' } });
  assert.deepStrictEqual((await score({ launcher: stopped })).r, { notRun: 'the Build worker was stopped (signal)' });
  assert.strictEqual(buildsOf(stopped), 1);
  const launchError = fakeLauncher({ build: { outcome: 'died', reason: 'launch-error', detail: 'no sandbox' } });
  assert.deepStrictEqual((await score({ launcher: launchError })).r, { notRun: 'the Build step could not start: no sandbox' });
  assert.strictEqual(buildsOf(launchError), 1);
  const silent = fakeLauncher({ build: { outcome: 'interrupted', reason: 'silence' } });
  assert.deepStrictEqual((await score({ launcher: silent })).r, { notRun: 'the Build worker printed nothing in two tries in a row' });
  assert.strictEqual(buildsOf(silent), 2);
});

// A convention the issue's key files (src/a.js) do not name, so the first visit is not handed it, and a Build worker that
// writes src/b.js under it on its first try without reading the document.
const CONVENTION = 'B CONVENTION: name things plainly\n';
const conventionCard = { ...CARD, conventions: [{ paths: ['src/b.js'], read: 'docs/b-conv.md' }] };
const writesB = (seen) => fakeLauncher({
  act: (opts, n) => {
    const b = path.join(opts.workingCopy, 'src', 'b.js');
    seen.push(fs.existsSync(b) ? fs.readFileSync(b, 'utf8') : null);
    if (n === 1) fs.writeFileSync(b, 'b\n');
  },
});

test("Build's checks: an end that did not read its convention is sent back once, handed the document, from the tree that was judged, with fresh tries", async () => {
  // Visit 1 uses both its tries: try 1 writes b.js = first and leaves no card (no valid card: try 2 starts fresh, from
  // the base), try 2 writes b.js = b and a done card, and is judged. Between the judging and the next visit a stray edit
  // lands in the working copy (when the trip reads the last card), so a next visit that is not put back at the judged
  // tree sees it, and one put back at the base or the visit's own start sees no b.js. Visit 2's first try also leaves no
  // card: with its own two tries it has a second, but with visit 1's failed end carried over it would have none left, and
  // the item would be held.
  const seen = [];
  const launcher = fakeLauncher({
    card: (n) => (n === 1 || n === 3 ? null : 'done'),
    act: (opts, n) => {
      const b = path.join(opts.workingCopy, 'src', 'b.js');
      seen.push(`${fs.existsSync(b) ? fs.readFileSync(b, 'utf8') : 'none'}${fs.existsSync(path.join(opts.workingCopy, 'src', 'stray.js')) ? ' +stray' : ''}`);
      if (n === 1) fs.writeFileSync(b, 'first\n');
      if (n === 2) fs.writeFileSync(b, 'b\n');
    },
  });
  const checkpointMod = require('../../plugin/bin/lib/engine/checkpoint');
  const readCard = checkpointMod.readCard;
  let strayed = false;
  checkpointMod.readCard = (itemDir) => {
    const builds = launcher.calls.filter((c) => c.name.startsWith('build-')).length;
    if (builds === 2 && !strayed) {
      strayed = true;
      const work = path.join(itemDir, 'work');
      fs.writeFileSync(path.join(work, 'src', 'b.js'), 'stray edit\n');
      fs.writeFileSync(path.join(work, 'src', 'stray.js'), 'stray\n');
    }
    return readCard(itemDir);
  };
  let r;
  try {
    ({ r } = await score({ fx: fixture({ files: { 'docs/b-conv.md': CONVENTION } }), launcher, card: conventionCard }));
  } finally { checkpointMod.readCard = readCard; }
  assert.strictEqual(r.notRun, undefined, r.notRun);
  assert.ok(strayed, 'the stray edit landed between the judging and the next visit');
  const builds = launcher.calls.filter((c) => c.name.startsWith('build-'));
  assert.strictEqual(r.line.held, undefined, 'the next visit was not held for the try visit 1 used');
  assert.strictEqual(builds.length, 4, 'visit 1 used both its tries, and the trip back gave the next visit both of its own');
  assert.ok(!builds[1].input.includes(CONVENTION), 'the first visit was not handed the document');
  for (const b of builds.slice(2)) {
    assert.ok(b.input.includes(CONVENTION), 'the visit after the trip is handed it');
    assert.ok(b.input.includes('STATUS: done'), "the visit after the trip starts from the judged try's card");
    assert.ok(!b.input.includes('### earlier-try'), 'the visit after the trip has no earlier try to continue');
  }
  assert.deepStrictEqual(seen, ['none', 'none', 'b\n', 'b\n'], 'try 2 starts from the base; both tries after the trip from the judged tree, the stray edit gone');
  assert.deepStrictEqual(r.line.filesChanged, ['src/a.js', 'src/b.js']);
  assert.deepStrictEqual(r.line.tokens, { input: 50, output: 10, cacheWrite: 15, cacheRead: 20 }, "every try's tokens count");
});

test("Build's checks: a trip past the process's round trips is held and scored; a document not in the checkout is not run", async () => {
  const proc = JSON.parse(JSON.stringify(PROC));
  proc.roundTrips = 0;
  const seen = [];
  const noTrips = writesB(seen);
  const held = (await score({ fx: fixture({ files: { 'docs/b-conv.md': CONVENTION } }), launcher: noTrips, card: conventionCard, proc })).r;
  assert.strictEqual(held.notRun, undefined, held.notRun);
  assert.strictEqual(held.line.held, 'a third trip back to build would be needed (convention-not-read)');
  assert.deepStrictEqual(held.line.filesChanged, ['src/a.js', 'src/b.js']);
  assert.strictEqual(noTrips.calls.filter((c) => c.name.startsWith('build-')).length, 1);
  const absent = (await score({ launcher: writesB([]), card: conventionCard })).r;
  assert.deepStrictEqual(absent, { notRun: 'the convention document docs/b-conv.md is not in this checkout' });
  // the engine asks for the documents before the round-trip limit: with no trip left, a missing one is still its fault
  const absentNoTrips = (await score({ launcher: writesB([]), card: conventionCard, proc })).r;
  assert.deepStrictEqual(absentNoTrips, { notRun: 'the convention document docs/b-conv.md is not in this checkout' });
  const small = JSON.parse(JSON.stringify(proc));
  small.stations.build.find((s) => s.step === 'implement').material.convention = 5;
  const overNoTrips = (await score({ fx: fixture({ files: { 'docs/b-conv.md': CONVENTION } }), launcher: writesB([]), card: conventionCard, proc: small })).r;
  assert.deepStrictEqual(overNoTrips, { notRun: `the convention documents would total ${CONVENTION.length} characters; the limit is 5, so the missing one cannot be handed over` });
});

test("Build's checks: an empty Build on the visit after a convention trip is scored with every visit's tokens", async () => {
  // visit 1: src/b.js written without its document, a done card: a trip; visit 2: both tries put the tree back to the
  // base's (no change) with a done card, so the item ends as an empty Build after three Build workers in all
  const launcher = fakeLauncher({
    edit: (n) => n === 1,
    act: (opts, n) => {
      const b = path.join(opts.workingCopy, 'src', 'b.js');
      if (n === 1) fs.writeFileSync(b, 'b\n');
      else {
        fs.rmSync(b, { force: true });
        fs.writeFileSync(path.join(opts.workingCopy, 'src', 'a.js'), 'one\n');
      }
    },
  });
  const { r, runner } = await score({ fx: fixture({ files: { 'docs/b-conv.md': CONVENTION } }), launcher, card: conventionCard });
  const builds = launcher.calls.filter((c) => c.name.startsWith('build-'));
  assert.strictEqual(builds.length, 3);
  assert.ok(builds[1].input.includes(CONVENTION), 'the second visit came after the convention trip');
  assert.deepStrictEqual(r, { line: emptyLine('no usable end in 2 tries (a done card and no change)', 3, { trips: 1 }) }, "the line's tokens hold the first visit's worker too");
  assert.strictEqual(runner.calls.length, 0);
});

test("Review takes the engine's tries: a reply that is not JSON is tried again, fresh, and both tries' tokens count", async () => {
  let n = 0;
  const launcher = fakeLauncher({ reply: () => { n += 1; return n === 1 ? 'not json' : reviewReply(); } });
  const { r } = await score({ launcher });
  assert.strictEqual(r.notRun, undefined, r.notRun);
  const reviews = launcher.calls.filter((c) => c.name.startsWith('review-'));
  assert.strictEqual(reviews.length, 2);
  assert.ok(!reviews[1].input.includes('### earlier-try'), 'a try after an invalid reply starts fresh');
  assert.deepStrictEqual(r.line.tokens, { input: 30, output: 6, cacheWrite: 9, cacheRead: 12 });
  assert.strictEqual(r.line.findings.findings[0].where, 'src/a.js:2');
});

test("Review's tries: a ceiling is continued with the earlier try's account; a stop is never tried again", async () => {
  let n = 0;
  const ceilingThenPass = fakeLauncher({ reply: () => reviewReply() });
  const launch = ceilingThenPass;
  const wrapped = async (opts) => {
    const res = await launch(opts);
    if (opts.name.startsWith('review-')) { n += 1; if (n === 1) return { ...res, outcome: 'ceiling', reason: 'turns' }; }
    return res;
  };
  wrapped.calls = launch.calls;
  const { r } = await score({ launcher: wrapped });
  assert.strictEqual(r.notRun, undefined, r.notRun);
  const reviews = launch.calls.filter((c) => c.name.startsWith('review-'));
  assert.strictEqual(reviews.length, 2);
  assert.ok(reviews[1].input.includes('The earlier try reached its turns ceiling'), reviews[1].input.slice(-400));
  const stopped = fakeLauncher({ review: { outcome: 'interrupted', reason: 'signal' } });
  assert.deepStrictEqual((await score({ launcher: stopped })).r, { notRun: 'the Review worker gave no usable reply (interrupted)' });
  assert.strictEqual(stopped.calls.filter((c) => c.name.startsWith('review-')).length, 1);
});

test("Review's tries: a launch error or a launcher that throws is never tried again; two silences are the engine's fault", async () => {
  const reviewsOf = (l) => l.calls.filter((c) => c.name.startsWith('review-')).length;
  const launchError = fakeLauncher({ review: { outcome: 'died', reason: 'launch-error', detail: 'no sandbox' } });
  assert.deepStrictEqual((await score({ launcher: launchError })).r, { notRun: 'the Review worker gave no usable reply (no sandbox)' });
  assert.strictEqual(reviewsOf(launchError), 1);
  const inner = fakeLauncher();
  const throwing = async (opts) => {
    if (opts.name.startsWith('review-')) { inner.calls.push(opts); throw new Error('spawn failed'); }
    return inner(opts);
  };
  throwing.calls = inner.calls;
  assert.deepStrictEqual((await score({ launcher: throwing })).r, { notRun: 'the Review worker gave no usable reply (spawn failed)' });
  assert.strictEqual(reviewsOf(inner), 1);
  const silent = fakeLauncher({ review: { outcome: 'interrupted', reason: 'silence' } });
  assert.deepStrictEqual((await score({ launcher: silent })).r, { notRun: 'the Review worker printed nothing in two tries in a row' });
  assert.strictEqual(reviewsOf(silent), 2);
});

test('AC4.1: a throw inside a step is a reason', async () => {
  const notRepo = { root: scratchDir('replay-score-bare-', { realpath: true }), base: 'a'.repeat(40) };
  const clone = await score({ fx: notRepo });
  assert.ok(clone.r.notRun.startsWith('the replay clone failed: '), clone.r.notRun);
  const nested = fakeLauncher({ act: (opts) => fs.mkdirSync(path.join(opts.workingCopy, 'src', '.git')) });
  const staged = await score({ launcher: nested });
  assert.ok(staged.r.notRun.startsWith("the worker's tree could not be staged: "), staged.r.notRun);
  assert.ok(staged.r.notRun.includes('nested'), staged.r.notRun);
});

test("AC3.1: a finding's text is scrubbed", async () => {
  const launcher = fakeLauncher({ reply: (opts) => reviewReply(`see ${opts.workingCopy}/src/a.js`) });
  const { r, scratch } = await score({ launcher });
  const text = r.line.findings.findings[0].text;
  assert.ok(text.includes('<scratch>'), text);
  assert.ok(!text.includes(scratch), text);
  assert.ok(!text.includes(fs.realpathSync(scratch)), text);
});

test('AC3.1: a reason carries no scratch or home path', async () => {
  const scratch = scratchDir('replay-score-scratch-');
  const launcher = fakeLauncher({ build: { outcome: 'died', reason: 'exit', detail: `${scratch}/x failed` } });
  const { r } = await score({ scratch, launcher });
  assert.strictEqual(r.notRun, 'the Build worker had no usable end in 2 tries (died (exit))');
  assert.ok(!r.notRun.includes(scratch));
  const home = os.homedir();
  const replayDir = path.join(scratch, 'set');
  const root = path.join(scratch, 'checkout');
  const scrub = scrubOf({ replayDir, scratch, home, root });
  assert.strictEqual(scrub(`${home}/a`), '~/a');
  assert.strictEqual(scrub(`${scratch}/b`), '<scratch>/b');
  assert.strictEqual(scrub(`${replayDir}/c`), '<replay set>/c');
  assert.strictEqual(scrub(`${root}/d`), '<checkout>/d');
  assert.strictEqual(scrub(`${fs.realpathSync(scratch)}/b`), '<scratch>/b');
});

test('AC3.1: a reason that names a scratch path is scrubbed', async () => {
  const scratch = scratchDir('replay-score-scratch-');
  const { r } = await score({ scratch, launcher: fakeLauncher({ buildThrows: `${scratch}/x failed` }) });
  assert.strictEqual(r.notRun, 'the Build step could not start: <scratch>/x failed');
  assert.ok(!r.notRun.includes(scratch), r.notRun);
});

test('AC3.1: a root is replaced only as a whole path prefix', () => {
  const scrub = scrubOf({ home: '/H/a' });
  assert.strictEqual(scrub('/H/ab/x'), '/H/ab/x');
  assert.strictEqual(scrub('/H/a/x'), '~/x');
  assert.strictEqual(scrub('at /H/a: gone'), 'at ~: gone');
  assert.strictEqual(scrub("'/H/a'"), "'~'");
});

test('AC3.1: a root that ends a sentence is scrubbed, and a period that continues a name is not an end', () => {
  const scrub = scrubOf({ home: '/H/u' });
  assert.strictEqual(scrub('at /H/u.'), 'at ~.');
  assert.strictEqual(scrub('at /H/u. Then'), 'at ~. Then');
  assert.strictEqual(scrub('(/H/u];'), '(~];');
  assert.strictEqual(scrub('<a /H/u>'), '<a ~>');
  assert.strictEqual(scrub('/H/u.x'), '/H/u.x');
  assert.strictEqual(scrub('/H/u;x'), '/H/u;x');
});

// ---- trips back to Build, as the engine takes them ----

// Runs `fn` with build.runBuild and review.runReview wrapped on the module exports (score-item calls them through the
// module), recording what each Build try and each Review try was handed.
const buildMod = require('../../plugin/bin/lib/engine/build');
const reviewMod = require('../../plugin/bin/lib/engine/review');
async function withHanded(fn) {
  const handed = { build: [], review: [] };
  const { runBuild } = buildMod;
  const { runReview } = reviewMod;
  buildMod.runBuild = (args) => { handed.build.push(args.material); return runBuild(args); };
  reviewMod.runReview = (args) => { handed.review.push({ material: args.material, openIds: args.openIds }); return runReview(args); };
  try { return { ...(await fn()), handed }; } finally { buildMod.runBuild = runBuild; reviewMod.runReview = runReview; }
}
const FAILED = { outcome: 'failed', reason: null, output: 'not ok 1 - a is wrong\n' };
const PASSED = { outcome: 'passed', output: '' };
// A runner whose runs on the item's base (HEAD at the base commit, not the harness's local `replay` commit) answer
// `onBase`; the item's own runs go to `runner`, so `calls` counts the item's Test steps alone.
function withBase(runner, onBase = PASSED) {
  const baseCalls = [];
  const fn = async (opts) => {
    if (gitIn(opts.workingCopy, 'log', '-1', '--format=%s').startsWith('replay ')) return runner(opts);
    baseCalls.push(opts);
    return onBase;
  };
  fn.calls = runner.calls;
  fn.baseCalls = baseCalls;
  return fn;
}
const failsFirst = () => withBase(fakeRunner((n) => (n === 1 ? FAILED : PASSED)));
const F1 = [{ read: 'f1 at src/a.js:2', text: 'line two is wrong' }];

test('AC1.1: a failing first test then a passing one makes one trip back and passes', async () => {
  const runner = failsFirst();
  const { r, handed } = await withHanded(() => score({ runner }));
  assert.strictEqual(r.notRun, undefined, r.notRun);
  assert.strictEqual(r.line.trips, 1);
  assert.strictEqual(r.line.testsFirstTime, false);
  assert.strictEqual(r.line.testsLastTime, true);
  assert.strictEqual(r.line.pass, true);
  assert.strictEqual(r.line.failed, undefined);
  assert.strictEqual(runner.calls.length, 2);
  assert.strictEqual(runner.baseCalls.length, 1, 'the failing Test was first run on the base, which passed');
  assert.strictEqual(handed.build.length, 2);
  assert.strictEqual(handed.build[0]['failing-output'], undefined);
  assert.strictEqual(handed.build[1]['failing-output'], FAILED.output, "the second Build is handed the first Test's output");
  assert.strictEqual(handed.review.length, 1, 'the visit whose tests failed goes back before Review');
});

test("a failing Test on a red base that names no failing test holds the item with the engine's text, takes no trip and builds once", async () => {
  const fx = fixture();
  const runner = withBase(fakeRunner({ outcome: 'failed', reason: null, output: 'the runner crashed before any test\n' }), { outcome: 'failed', reason: null, output: 'not ok 1 - the base is wrong elsewhere\n' });
  const launcher = fakeLauncher();
  const { r } = await score({ fx, runner, launcher });
  assert.strictEqual(r.notRun, undefined, r.notRun);
  const held = `the base ${fx.base.slice(0, 7)} fails on this machine too, so the failure is the setup's, not the item's; no trip was counted`;
  assert.strictEqual(r.line.held, held);
  assert.strictEqual(r.line.failed, `held: ${held}`);
  assert.strictEqual(r.line.trips, 0);
  assert.strictEqual(runner.baseCalls.length, 1);
  assert.strictEqual(launcher.calls.filter((c) => c.name.startsWith('build-')).length, 1, 'no second Build');
  assert.strictEqual(r.line.excusedTests, undefined);
});

// The backstop: a failing test that fails on the unchanged base too is excused, and the line names it.
const failingOf = (...names) => ({ outcome: 'failed', reason: null, output: names.map((t, i) => `not ok ${i + 1} - ${t}\n`).join('') });

test('a failing Test whose every failing test also fails on the base is excused: no hold, no trip, the line names each excused test', async () => {
  const runner = withBase(fakeRunner(failingOf('AC2.1 reads the env')), failingOf('AC2.1 reads the env', 'another base failure'));
  const launcher = fakeLauncher();
  const { r } = await score({ runner, launcher });
  assert.strictEqual(r.notRun, undefined, r.notRun);
  assert.strictEqual(r.line.held, undefined);
  assert.deepStrictEqual(r.line.excusedTests, ['AC2.1 reads the env']);
  assert.strictEqual(r.line.trips, 0);
  assert.strictEqual(r.line.testsFirstTime, true);
  assert.strictEqual(r.line.testsLastTime, true);
  assert.strictEqual(r.line.pass, true, JSON.stringify(r.line));
  assert.strictEqual(runner.baseCalls.length, 1);
  assert.strictEqual(launcher.calls.filter((c) => c.name.startsWith('build-')).length, 1, 'no second Build');
});

test('a failure the item introduced is never excused: beside one the base has, it takes the trip a green base gives, the output handed on (#7212)', async () => {
  // Test 1: the base's setup failure and the item's own; Test 2, after the trip: only the base's
  const runner = withBase(fakeRunner((n) => (n === 1 ? failingOf('AC2.1 reads the env', 'the item broke this') : failingOf('AC2.1 reads the env'))), failingOf('AC2.1 reads the env'));
  const { r, handed } = await withHanded(() => score({ runner }));
  assert.strictEqual(r.notRun, undefined, r.notRun);
  assert.strictEqual(r.line.held, undefined);
  assert.strictEqual(r.line.trips, 1, 'one tests-failed trip, as on a green base');
  assert.strictEqual(handed.build.length, 2);
  assert.match(handed.build[1]['failing-output'], /the item broke this/);
  assert.deepStrictEqual(r.line.excusedTests, ['AC2.1 reads the env']);
  assert.strictEqual(r.line.testsFirstTime, false);
  assert.strictEqual(r.line.testsLastTime, true);
  assert.strictEqual(r.line.pass, true, JSON.stringify(r.line));
});

test('an item failure that stays after its trips is held past roundTrips as on a green base, never excused (#7212)', async () => {
  const runner = withBase(fakeRunner(failingOf('AC2.1 reads the env', 'the item broke this')), failingOf('AC2.1 reads the env'));
  const { r } = await score({ runner, proc: { ...PROC, roundTrips: 1 } });
  assert.strictEqual(r.line.trips, 1);
  assert.strictEqual(r.line.held, 'a third trip back to build would be needed (tests-failed)');
  assert.strictEqual(r.line.pass, false);
});

test("a base verdict cached with only its first lines still excuses a failure further down the base's list", async () => {
  // two items on one base in one scratch folder: the first runs the base (5 failing tests), the second reads the cached verdict,
  // whose lines are the first 3; its own failure is the base's fifth
  const fx = fixture();
  const dir = scratchDir('replay-score-scratch-');
  const onBase = failingOf('one', 'two', 'three', 'four', 'five');
  const a = await score({ fx, scratch: dir, runner: withBase(fakeRunner(failingOf('one')), onBase) });
  assert.deepStrictEqual(a.r.line.excusedTests, ['one']);
  fs.rmSync(path.join(dir, 'items'), { recursive: true, force: true });
  const runner = withBase(fakeRunner(failingOf('five')), onBase);
  const b = await score({ fx, scratch: dir, runner });
  assert.strictEqual(b.r.notRun, undefined, b.r.notRun);
  assert.strictEqual(runner.baseCalls.length, 0, 'the base verdict was cached');
  assert.deepStrictEqual(b.r.line.excusedTests, ['five']);
  assert.strictEqual(b.r.line.held, undefined);
});

const limitsMod = require('../../plugin/bin/lib/engine/limits');
const PS_NOTE = limitsMod.refusalsOf(limitsMod.loadLimits()).find((r) => r.name === 'ps').note;
const PS_OUT = (at) => ['✔ fine (1ms)', `  test at ${at}:3:1`, '✖ uses ps (2ms)', '    Error: ps: operation not permitted', '  more'].join('\n') + '\n';
const failsWith = (output) => withBase(fakeRunner((n) => (n === 1 ? { outcome: 'failed', reason: null, output } : PASSED)));

test('a failing Test whose block for a changed test file shows a sandbox refusal trips back with the table\'s note and no base comparison (#7016)', async () => {
  const runner = failsWith(PS_OUT('src/a.js'));
  const { r, handed } = await withHanded(() => score({ runner }));
  assert.strictEqual(r.notRun, undefined, r.notRun);
  assert.strictEqual(r.line.trips, 1, 'one trip on the shared counter');
  assert.strictEqual(runner.baseCalls.length, 0, 'no base comparison');
  assert.strictEqual(handed.build.length, 2);
  assert.strictEqual(handed.build[0]['limit-note'], undefined);
  assert.strictEqual(handed.build[1]['limit-note'], PS_NOTE);
  assert.strictEqual(handed.build[1]['failing-output'], PS_OUT('src/a.js'), 'the failing output goes beside the note');
});

test('the same refusal in the block of an unchanged file runs the base comparison as today (#7016)', async () => {
  const runner = failsWith(PS_OUT('src/other.js'));
  const { r, handed } = await withHanded(() => score({ runner }));
  assert.strictEqual(r.notRun, undefined, r.notRun);
  assert.strictEqual(runner.baseCalls.length, 1);
  assert.strictEqual(r.line.trips, 1);
  assert.strictEqual(handed.build[1]['limit-note'], undefined);
});

test('a sandbox trip counts on the one counter: a second failing Test past roundTrips 1 is held (#7016)', async () => {
  const runner = withBase(fakeRunner({ outcome: 'failed', reason: null, output: PS_OUT('src/a.js') }));
  const { r } = await score({ runner, proc: { ...PROC, roundTrips: 1 } });
  assert.strictEqual(r.line.trips, 1);
  assert.strictEqual(r.line.held, 'a third trip back to build would be needed (tests-failed)');
});

test('the next visit after a convention trip that followed a sandbox trip carries no limit-note (#7016)', async () => {
  // Test 1 fails with the refusal (trip 1, note handed); the visit that follows leaves b.js, whose convention it did not read
  // (convention trip 2): that visit is handed the document and not the note.
  const launcher = fakeLauncher({
    card: 'done',
    act: (opts, n) => { if (n === 2) fs.writeFileSync(path.join(opts.workingCopy, 'src', 'b.js'), 'b\n'); },
  });
  const { r, handed } = await withHanded(() => score({
    fx: fixture({ files: { 'docs/b-conv.md': CONVENTION } }), launcher, card: conventionCard,
    runner: failsWith(PS_OUT('src/a.js')), proc: { ...PROC, roundTrips: 3 },
  }));
  assert.strictEqual(r.notRun, undefined, r.notRun);
  assert.strictEqual(r.line.trips, 2);
  assert.strictEqual(handed.build[1]['limit-note'], PS_NOTE);
  assert.strictEqual(handed.build[2]['limit-note'], undefined, 'the convention trip drops the note');
  assert.ok(handed.build[2].convention.length > 0);
});

test('a refusal check that throws falls through to the base comparison (#7016)', async () => {
  const limits = require('../../plugin/bin/lib/engine/limits');
  const { loadLimits } = limits;
  limits.loadLimits = () => { throw new Error('table unreadable'); };
  try {
    const runner = failsWith(PS_OUT('src/a.js'));
    const warned = [];
    const { r } = await score({ runner, deps: { warn: (s) => warned.push(s) } });
    assert.strictEqual(r.notRun, undefined, r.notRun);
    assert.strictEqual(runner.baseCalls.length, 1);
    assert.strictEqual(r.line.trips, 1);
    assert.deepStrictEqual(warned, ['item 42: the sandbox-refusal check was skipped: table unreadable'], 'the skipped check is said on stderr');
  } finally { limits.loadLimits = loadLimits; }
});

test('wider: true hands the Build the Needs fragment, and without it the input has none (#7016)', async () => {
  const needs = readText(path.join(BRIEFS_DIR, 'needs.md'));
  const needLine = needs.split('\n').find((l) => l.startsWith('- Needs: other'));
  assert.ok(needLine, 'needs.md carries the Needs: other line');
  const inputOf = (launcher) => launcher.calls.find((c) => c.name.startsWith('build-')).input;
  const wide = fakeLauncher();
  await score({ launcher: wide, wider: true });
  assert.ok(String(inputOf(wide)).includes(needLine));
  const plain = fakeLauncher();
  await score({ launcher: plain });
  assert.ok(!String(inputOf(plain)).includes(needLine));
});

test('AC2.1: a finding inside the change with ship false, then a fixed verdict, makes one trip back and passes', async () => {
  const launcher = fakeLauncher({ reply: replies([openReply(), FIXED_REPLY]) });
  const { r, handed } = await withHanded(() => score({ launcher }));
  assert.strictEqual(r.notRun, undefined, r.notRun);
  assert.strictEqual(handed.review.length, 2);
  assert.strictEqual(handed.review[0].material.finding, undefined);
  assert.deepStrictEqual(handed.review[0].openIds, []);
  assert.deepStrictEqual(handed.review[1].material.finding, F1);
  assert.deepStrictEqual(handed.review[1].openIds, ['f1']);
  assert.deepStrictEqual(handed.build[1].finding, F1, 'the second Build is handed the open finding');
  assert.strictEqual(r.line.findings.findings[0].state, 'fixed');
  assert.strictEqual(r.line.trips, 1);
  assert.strictEqual(r.line.pass, true);
});

test('AC2.2: a finding still open until the trips run out ends held', async () => {
  const launcher = fakeLauncher({ reply: () => openReply() });
  const { r } = await score({ launcher });
  assert.strictEqual(r.notRun, undefined, r.notRun);
  assert.strictEqual(r.line.pass, false);
  assert.strictEqual(r.line.held, 'a third trip back to build would be needed (finding)');
  assert.strictEqual(r.line.failed, 'held: a third trip back to build would be needed (finding)');
  assert.ok(r.line.failed.includes('third trip back'));
  assert.strictEqual(r.line.trips, PROC.roundTrips);
  assert.strictEqual(launcher.calls.filter((c) => c.name.startsWith('build-')).length, 3);
  assert.strictEqual(launcher.calls.filter((c) => c.name.startsWith('review-')).length, 3);
});

test('open findings over the limit a worker can be handed hold the item after a Review pass', async () => {
  const proc = JSON.parse(JSON.stringify(PROC));
  proc.stations.review.find((s) => s.step === 'read').material.finding = 10;
  const launcher = fakeLauncher({ reply: () => openReply() });
  const { r } = await score({ proc, launcher });
  assert.strictEqual(r.notRun, undefined, r.notRun);
  const held = 'the open findings are 17 characters; the limit a worker can be handed is 10';
  assert.strictEqual(r.line.held, held);
  assert.strictEqual(r.line.failed, `held: ${held}`);
  assert.strictEqual(r.line.trips, 0);
  assert.strictEqual(launcher.calls.filter((c) => c.name.startsWith('build-')).length, 1);
});

test('open findings over the limit a worker can be handed hold the item before Review starts', async () => {
  const findingsMod = require('../../plugin/bin/lib/engine/findings');
  const limit = PROC.stations.review.find((s) => s.step === 'read').material.finding;
  const { openSize } = findingsMod;
  // the first size of a real findings doc is its own (under the limit, so the finding's trip is taken); every later one is over
  let sized = 0;
  findingsMod.openSize = (doc) => (doc && sized++ > 0 ? limit + 1 : openSize(doc));
  const launcher = fakeLauncher({ reply: () => openReply() });
  let r;
  try { ({ r } = await score({ launcher })); } finally { findingsMod.openSize = openSize; }
  assert.strictEqual(r.notRun, undefined, r.notRun);
  const held = `the open findings are ${limit + 1} characters; the limit a worker can be handed is ${limit}`;
  assert.strictEqual(r.line.held, held);
  assert.strictEqual(r.line.failed, `held: ${held}`);
  assert.strictEqual(r.line.trips, 1);
  assert.strictEqual(launcher.calls.filter((c) => c.name.startsWith('build-')).length, 2);
  assert.strictEqual(launcher.calls.filter((c) => c.name.startsWith('review-')).length, 1, 'the second visit is held before its Review');
});

test('AC3.1: a ceiling try continued to a finish gives ceilings 1 and fails on the ceiling', async () => {
  const launcher = fakeLauncher({ build: (n) => (n === 1 ? { outcome: 'ceiling', reason: 'turns' } : {}), card: (n) => (n === 1 ? 'partial' : 'done') });
  const { r } = await score({ launcher });
  assert.strictEqual(r.notRun, undefined, r.notRun);
  assert.strictEqual(r.line.held, undefined);
  assert.strictEqual(r.line.ceilings, 1);
  assert.strictEqual(r.line.pass, false);
  assert.strictEqual(r.line.failed, 'a visit ended at the ceiling');
});

test('AC4.1: a last try at the ceiling is held, counts its ceiling, and fails on held', async () => {
  const launcher = fakeLauncher({ build: { outcome: 'ceiling', reason: 'turns' }, card: 'partial' });
  const { r } = await score({ launcher });
  assert.strictEqual(r.notRun, undefined, r.notRun);
  assert.match(r.line.held, /^no usable end in 2 tries \(/);
  assert.strictEqual(r.line.ceilings, 2);
  assert.ok(r.line.failed.startsWith('held: '), r.line.failed);
  assert.strictEqual(r.line.pass, false);
});

test('AC6.1: with roundTrips 1, a failing test then a finding ends held at the finding', async () => {
  const { r } = await score({ proc: { ...PROC, roundTrips: 1 }, runner: failsFirst(), launcher: fakeLauncher({ reply: () => openReply() }) });
  assert.strictEqual(r.notRun, undefined, r.notRun);
  assert.strictEqual(r.line.held, 'a third trip back to build would be needed (finding)');
  assert.ok(r.line.held.endsWith('(finding)'));
  assert.strictEqual(r.line.trips, 1);
});

test('AC6.2: with roundTrips 3, the item takes both trips', async () => {
  const launcher = fakeLauncher({ reply: replies([openReply(), FIXED_REPLY]) });
  const { r } = await score({ proc: { ...PROC, roundTrips: 3 }, runner: failsFirst(), launcher });
  assert.strictEqual(r.notRun, undefined, r.notRun);
  assert.strictEqual(r.line.trips, 2);
  assert.strictEqual(r.line.pass, true);
});

test('AC6.3: the convention trip counts in the same counter', async () => {
  const launcher = writesB([]);
  const { r, runner } = await score({
    fx: fixture({ files: { 'docs/b-conv.md': CONVENTION } }), launcher, card: conventionCard,
    proc: { ...PROC, roundTrips: 1 }, runner: withBase(fakeRunner(FAILED)),
  });
  assert.strictEqual(r.notRun, undefined, r.notRun);
  assert.strictEqual(r.line.held, 'a third trip back to build would be needed (tests-failed)');
  assert.ok(r.line.held.endsWith('(tests-failed)'));
  assert.strictEqual(r.line.trips, 1);
  assert.strictEqual(r.line.testsLastTime, false);
  assert.strictEqual(launcher.calls.filter((c) => c.name.startsWith('build-')).length, 2);
  assert.strictEqual(runner.calls.length, 1, 'the convention trip came before any Test');
  assert.strictEqual(launcher.calls.filter((c) => c.name.startsWith('review-')).length, 1, 'held is still reviewed once');
});

// ---- parity with the engine's per-try judging ----

// The same worker ends, handed once to the engine (runItem over the engine-world fakes) and once to the harness, must be
// judged alike, try by try, and by the one judge-try.js both call: its buildEnd and reviewEnd are wrapped to record each
// verdict, and launchEnd and continueEnd each call's answer, so a caller that judges by a copy of its own of any of the
// four records less than the other side.
const judgeTry = require('../../plugin/bin/lib/engine/judge-try');
const { runItem } = require('../../plugin/bin/lib/engine/run-item');
const engineWorld = require('../bin-lib/engine/engine-world');

function recordJudging() {
  const seen = [];
  const orig = { launchEnd: judgeTry.launchEnd, givesBackAtBuild: judgeTry.givesBackAtBuild, buildEnd: judgeTry.buildEnd, reviewEnd: judgeTry.reviewEnd, continueEnd: judgeTry.continueEnd };
  const said = (v) => (v.passed ? 'passed' : `${v.entry.outcome}/${v.entry.card}`);
  judgeTry.launchEnd = (...args) => { const v = orig.launchEnd(...args); seen.push(`launch ${JSON.stringify(v)}`); return v; };
  judgeTry.givesBackAtBuild = (...args) => { const v = orig.givesBackAtBuild(...args); seen.push(`gives-back ${v ? v.need : null}`); return v; };
  judgeTry.buildEnd = (...args) => { const v = orig.buildEnd(...args); seen.push(`build ${said(v)}`); return v; };
  judgeTry.reviewEnd = (...args) => { const v = orig.reviewEnd(...args); seen.push(`review ${said(v)}`); return v; };
  judgeTry.continueEnd = (...args) => { const v = orig.continueEnd(...args); seen.push(`continue ${v}`); return v; };
  return { seen, restore: () => Object.assign(judgeTry, orig) };
}

// A harness launcher whose Build try n ends as build(n) with card(n), and Review try n as review(n) (outcome fields over
// the fake's) with reply(n) (default a valid reply).
function endsLauncher({ build, card, review, reply = () => reviewReply() }) {
  let reviews = 0;
  const inner = fakeLauncher({ build, card, reply: () => reply(reviews) });
  const fn = async (opts) => {
    const isReview = opts.name.startsWith('review-');
    if (isReview) reviews += 1;
    const res = await inner(opts);
    return isReview ? { ...res, ...review(reviews) } : res;
  };
  fn.calls = inner.calls;
  return fn;
}

const PARITY = [
  {
    name: 'a partial card then a pass; a reply that is not JSON then a valid one',
    engine: { queue: [{ edit: true, card: 'partial' }, { edit: true, card: 'done' }], reviewQueue: [{ reply: 'not json' }, {}] },
    harness: { card: (n) => (n === 1 ? 'partial' : 'done'), reply: (n) => (n === 1 ? 'not json' : reviewReply()), review: () => ({}) },
    want: [
      'gives-back null', 'launch null', 'build ended/partial', 'continue true', 'gives-back null', 'launch null', 'build passed',
      'launch null', 'review ended/invalid', 'continue false', 'launch null', 'review passed',
    ],
  },
  {
    name: 'a dead worker then a pass; a review ceiling then a valid reply',
    engine: { queue: [{ edit: true, outcome: 'died', reason: 'exit' }, { edit: true, card: 'done' }], reviewQueue: [{ outcome: 'ceiling', reason: 'turns' }, {}] },
    harness: { build: (n) => (n === 1 ? { outcome: 'died', reason: 'exit' } : {}), card: (n) => (n === 1 ? null : 'done'), review: (n) => (n === 1 ? { outcome: 'ceiling', reason: 'turns' } : {}) },
    want: [
      'launch null', 'build died/null', 'continue false', 'gives-back null', 'launch null', 'build passed',
      'launch null', 'review ceiling/none', 'continue true', 'launch null', 'review passed',
    ],
  },
];

for (const c of PARITY) {
  test(`parity: the engine and the harness judge each try alike, through judge-try.js (${c.name})`, async (t) => {
    const engine = recordJudging();
    try {
      const w = engineWorld.world(t);
      const edit = ({ workDir }) => fs.appendFileSync(path.join(workDir, 'src', 'a.js'), '// x\n');
      w.queue.push(...c.engine.queue.map(({ edit: e, card, ...rest }) => ({ ...(e ? { act: edit } : {}), ...(card ? { card: engineWorld.cardText(card) } : {}), ...rest })));
      w.reviewQueue.push(...c.engine.reviewQueue);
      const r = await engineWorld.runWith(w, runItem);
      assert.strictEqual(r.end, 'reviewed', JSON.stringify(r));
    } finally { engine.restore(); }
    const harness = recordJudging();
    try {
      const { r } = await score({ launcher: endsLauncher(c.harness) });
      assert.strictEqual(r.notRun, undefined, r.notRun);
    } finally { harness.restore(); }
    assert.deepStrictEqual(engine.seen, c.want, 'the engine judged by judge-try.js');
    assert.deepStrictEqual(harness.seen, engine.seen, 'the harness judged each try as the engine did');
  });
}

// A Build card with a Needs line between Open: and STATUS:, as the engine's own suites make one.
const needsCard = (status, needs) => cardText(status).replace(`STATUS: ${status}`, `Needs: ${needs}\nSTATUS: ${status}`);

test('parity: a Needs card under wider is a give-back to the engine and to the harness alike (#7018)', async (t) => {
  const { go, edit } = require('../bin-lib/engine/run-item-harness');
  const checkpoint = require('../../plugin/bin/lib/engine/checkpoint');
  const NEED = 'network to add yaml';
  for (const on of [true, false]) {
    const engine = recordJudging();
    let ended;
    try {
      const w = engineWorld.world(t);
      w.queue.push(edit('p', needsCard('partial', NEED)));
      const deps = on ? { onTaken: () => checkpoint.writeAdmit(w.itemDir, { ...checkpoint.readAdmit(w.itemDir), wider: true }) } : {};
      if (!on) w.queue.push(edit('p', engineWorld.cardText('done')));
      ended = (await go(w, { deps })).end;
    } finally { engine.restore(); }
    const harness = recordJudging();
    let r;
    try {
      ({ r } = await score({ wider: on, launcher: endsLauncher({ card: (n) => (n === 1 ? needsCard('partial', NEED) : 'done'), build: () => ({}), review: () => ({}) }) }));
    } finally { harness.restore(); }
    assert.strictEqual(r.notRun, undefined, r.notRun);
    if (on) {
      assert.strictEqual(ended, 'given-back');
      assert.deepStrictEqual(engine.seen, ['gives-back network']);
      // a give-back, not a hold: no Test and no Review of the tree, as the engine commits nothing after it
      assert.strictEqual(r.line.held, undefined);
      assert.strictEqual(r.line.givenBack, 'network');
      assert.deepStrictEqual([r.line.pass, r.line.failed], [false, 'given back']);
      assert.deepStrictEqual([r.line.filesChanged, r.line.findings, r.line.testsLastTime], [[], null, false]);
      assert.strictEqual(r.line.mergedTests, 'not laid over: the item was given back at Build');
    } else {
      assert.strictEqual(engine.seen[0], 'gives-back null');
      assert.strictEqual(r.line.givenBack, undefined);
    }
    assert.deepStrictEqual(harness.seen, engine.seen, 'the harness asked as the engine did');
  }
});

test('parity: an auth death is a launch fault to the engine and the harness alike', async (t) => {
  const AUTH = 'Failed to authenticate: x';
  const engine = recordJudging();
  try {
    const w = engineWorld.world(t);
    w.queue.push({ outcome: 'died', reason: 'exit', card: null, authFailed: AUTH });
    const r = await engineWorld.runWith(w, runItem);
    assert.deepStrictEqual([r.end, r.reason], ['waiting', 'setup'], JSON.stringify(r));
  } finally { engine.restore(); }
  const harness = recordJudging();
  let line;
  try {
    const { r } = await score({ launcher: endsLauncher({ build: () => ({ outcome: 'died', reason: 'exit', authFailed: AUTH }), card: () => null, review: () => ({}) }) });
    line = r;
  } finally { harness.restore(); }
  const fault = `launch ${JSON.stringify({ fault: `the worker could not log in: ${AUTH}`, authError: AUTH })}`;
  assert.deepStrictEqual(engine.seen, [fault]);
  assert.deepStrictEqual(harness.seen, engine.seen, 'the harness judged the auth death as the engine did');
  assert.ok(String(line.notRun).includes('could not log in'), line.notRun);
});

test('parity: a changed test\'s sandbox refusal is one trip, no base comparison and the same limit-note, to the engine and the harness alike (#7016)', async (t) => {
  const { go, edit } = require('../bin-lib/engine/run-item-harness');
  const mkTest = (workDir) => { fs.mkdirSync(path.join(workDir, 'tests'), { recursive: true }); fs.writeFileSync(path.join(workDir, 'tests', 'a.test.js'), '// a test\n'); };
  const OUT = PS_OUT('tests/a.test.js');
  const w = engineWorld.world(t);
  w.queue.push({ act: ({ workDir }) => mkTest(workDir), card: engineWorld.cardText('done') }, edit('more'));
  w.testQueue.push({ result: { outcome: 'failed', output: OUT } });
  await go(w);
  const material = JSON.parse(fs.readFileSync(path.join(w.itemDir, 'material.json'), 'utf8'));
  const runner = failsWith(OUT);
  const launcher = fakeLauncher({ act: (opts, n) => { if (n === 1) mkTest(opts.workingCopy); } });
  const { r, handed } = await withHanded(() => score({ runner, launcher }));
  assert.strictEqual(r.notRun, undefined, r.notRun);
  assert.strictEqual(w.events().filter((e) => e.kind === 'sent-back').length, 1);
  assert.strictEqual(w.cp().roundTrips, 1);
  assert.strictEqual(r.line.trips, 1);
  assert.strictEqual(w.baseRuns.length, 0, 'the engine ran no base comparison');
  assert.strictEqual(runner.baseCalls.length, 0, 'the harness ran no base comparison');
  assert.strictEqual(material['limit-note'], PS_NOTE);
  assert.strictEqual(handed.build[1]['limit-note'], material['limit-note'], 'the second Build is handed the same note');
  assert.ok(w.launches[1].input.includes(PS_NOTE));
  assert.ok(launcher.calls.filter((c) => c.name.startsWith('build-'))[1].input.includes(PS_NOTE));
});

// passOf: one closed rule over the printed line, five conditions in a fixed order.
const openDoc = { findings: [{ id: 'f1', where: 'a.js:1', text: 'bad', state: 'open' }] };
const allFailing = { held: 'x', givenBack: true, overLimit: 'issue is 2 characters; the limit is 1', ceilings: 1, testsLastTime: false, findings: openDoc };
test('AC5.1: passOf pins the order of the five conditions and their exact failed strings', () => {
  const line = { ...allFailing };
  assert.deepStrictEqual(passOf(line), { pass: false, failed: 'held: x' });
  delete line.held;
  assert.deepStrictEqual(passOf(line), { pass: false, failed: 'given back' });
  line.givenBack = false;
  assert.deepStrictEqual(passOf(line), { pass: false, failed: 'the issue is over the material limit (issue is 2 characters; the limit is 1)' });
  delete line.overLimit;
  assert.deepStrictEqual(passOf(line), { pass: false, failed: 'a visit ended at the ceiling' });
  line.ceilings = 0;
  assert.deepStrictEqual(passOf(line), { pass: false, failed: 'the Test step failed' });
  line.testsLastTime = true;
  assert.deepStrictEqual(passOf(line), { pass: false, failed: 'a finding left as is' });
  line.findings = null;
  assert.deepStrictEqual(passOf(line), { pass: true });
});

test('AC9.1: each condition is the one named when it is the first failing one', () => {
  const ok = { givenBack: false, ceilings: 0, testsLastTime: true, findings: null };
  assert.strictEqual(passOf({ ...ok, held: 'why' }).failed, 'held: why');
  assert.strictEqual(passOf({ ...ok, givenBack: true }).failed, 'given back');
  assert.strictEqual(passOf({ ...ok, overLimit: 'issue is 2 characters; the limit is 1' }).failed, 'the issue is over the material limit (issue is 2 characters; the limit is 1)');
  assert.strictEqual(passOf({ ...ok, ceilings: 2 }).failed, 'a visit ended at the ceiling');
  assert.strictEqual(passOf({ ...ok, testsLastTime: false }).failed, 'the Test step failed');
  assert.strictEqual(passOf({ ...ok, findings: openDoc }).failed, 'a finding left as is');
});

test('AC8.1: a listed finding (ship: true) does not fail the item', () => {
  const listed = { findings: [{ id: 'f1', where: 'a.js:1', text: 'ok', state: 'listed' }] };
  assert.deepStrictEqual(passOf({ givenBack: false, ceilings: 0, testsLastTime: true, findings: listed }), { pass: true });
});

test('a held item after a last-try ceiling reads held first', () => {
  const r = passOf({ held: 'no usable end in 2 tries (ceiling)', ceilings: 1, givenBack: false, testsLastTime: true, findings: null });
  assert.ok(r.failed.startsWith('held: '));
});

test('STATIONS: the small route replays; a station not in the table is named', () => {
  assert.strictEqual(unreplayable(['schedule', 'build', 'test', 'review', 'merge', 'accept']), null);
  assert.strictEqual(unreplayable(['schedule', 'plan', 'build']), null);
  assert.strictEqual(unreplayable(['schedule', 'bake', 'build']), 'bake');
  assert.ok(Object.isFrozen(STATIONS));
});

// ---- the plan station on the medium route (#7021) ----

// the models the CLI hands a medium run: the small route's tiers under the medium route's (setupOf)
const MEDIUM_MODELS = Object.fromEntries(Object.entries({ ...admitMod.modelsFor(PROC, {}, 'small'), ...admitMod.modelsFor(PROC, {}, 'medium') })
  .map(([step, v]) => { const [model, effort = null] = v.split('/'); return [step, { model, effort }]; }));
const PLAN = { v: 1, tasks: [{ n: 1, title: 'Edit a', files: ['src/a.js'], doneWhen: [], tests: [], after: [], needs: [] }] };
// A launcher in which a plan worker's try n ends as plan(n) over a stream whose reply is reply(n), and every other worker as the fake's.
// A `split-` worker's try n ends as split(n) over a stream whose reply is splitReply(n) (the tasks that replace the split task).
function planLauncher({ plan = () => ({}), reply = () => JSON.stringify(PLAN), split = () => ({}), splitReply = () => JSON.stringify({ v: 1, tasks: PLAN.tasks }), ...rest } = {}) {
  const inner = fakeLauncher(rest);
  let plans = 0;
  let splits = 0;
  const fn = async (opts) => {
    const isSplit = opts.name.startsWith('split-');
    if (!opts.name.startsWith('plan-') && !isSplit) return inner(opts);
    if (isSplit) splits += 1; else plans += 1;
    fn.calls.push(opts);
    const outputFile = path.join(opts.outDir, `${opts.name}.out.jsonl`);
    fs.writeFileSync(outputFile, `${JSON.stringify({ type: 'result', result: isSplit ? splitReply(splits) : reply(plans) })}\n`);
    return { outcome: 'ended', reason: null, detail: null, block: { tokens: { ...TOKENS } }, outputFile, tallyFile: path.join(opts.outDir, `${opts.name}.tally.json`), ...(isSplit ? split(splits) : plan(plans)) };
  };
  fn.calls = [];
  fn.inner = inner;
  return fn;
}
// Build's workers: build.implement's, or on the medium route build.task's (#7023)
const builds = (l) => l.inner.calls.filter((c) => /^(build|task)-/.test(c.name));
const planPath = (scratch) => path.join(scratch, 'items', 'replay-42', 'plan.json');

test('AC17: a medium item is planned first by a worker on the write model, and plan.json is written to the item folder; a small one is not', async () => {
  const l = planLauncher();
  const { r, scratch } = await score({ launcher: l, route: 'medium', models: MEDIUM_MODELS });
  assert.strictEqual(r.notRun, undefined, r.notRun);
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(planPath(scratch), 'utf8')), PLAN);
  assert.strictEqual(l.calls.length, 1);
  assert.strictEqual(l.calls[0].model, 'opus');
  assert.strictEqual(l.calls[0].effort, 'high');
  assert.ok(builds(l).length >= 1, 'Build ran after the plan');
  assert.strictEqual(r.line.route, 'medium');
  assert.strictEqual(r.line.planState, 'written');
  assert.deepStrictEqual(r.line.tokens, { input: 10 * 3, output: 2 * 3, cacheWrite: 3 * 3, cacheRead: 4 * 3 }, 'the plan try, Build and Review each count');
  const small = planLauncher();
  const s = await score({ launcher: small });
  assert.strictEqual(small.calls.length, 0);
  assert.ok(!fs.existsSync(planPath(s.scratch)));
  assert.ok(!('planState' in s.r.line));
});

test('AC16: a plan worker that ends at the ceiling ends the item there: pass false and no Build worker', async () => {
  const l = planLauncher({ plan: () => ({ outcome: 'ceiling', reason: 'turns' }) });
  const { r, scratch } = await score({ launcher: l, route: 'medium', models: MEDIUM_MODELS });
  assert.strictEqual(r.notRun, undefined, r.notRun);
  assert.strictEqual(r.line.pass, false);
  assert.strictEqual(r.line.planState, 'ceiling');
  assert.strictEqual(r.line.ceilings, 1);
  assert.strictEqual(l.calls.length, 1, 'a ceiling is final: no second plan try');
  assert.strictEqual(builds(l).length, 0);
  assert.strictEqual(l.inner.calls.length, 0, 'no later station ran');
  assert.ok(!fs.existsSync(planPath(scratch)));
  assert.deepStrictEqual(r.line.filesChanged, []);
  assert.deepStrictEqual(r.line.tokens, TOKENS);
});

test('a plan reply that is not a plan uses a try, the next is fresh, and a valid one is written', async () => {
  const l = planLauncher({ reply: (n) => (n === 1 ? 'not json' : JSON.stringify(PLAN)) });
  const { r, scratch } = await score({ launcher: l, route: 'medium', models: MEDIUM_MODELS });
  assert.strictEqual(r.line.planState, 'written');
  assert.strictEqual(l.calls.length, 2);
  assert.ok(fs.existsSync(planPath(scratch)));
});

test('AC6.1: the harness sends the second plan try the first try\'s refusal reasons', async () => {
  const l = planLauncher({ reply: (n) => (n === 1 ? 'not json' : JSON.stringify(PLAN)) });
  await score({ launcher: l, route: 'medium', models: MEDIUM_MODELS });
  assert.doesNotMatch(l.calls[0].input, /## Why your last reply was refused/);
  assert.match(l.calls[1].input, /## Why your last reply was refused\n[^]*(not valid JSON|Unexpected token)/);
});

test('two plan tries with no valid plan hold the item at the plan station: held, planState null, no Build', async () => {
  const l = planLauncher({ reply: () => 'not json' });
  const { r } = await score({ launcher: l, route: 'medium', models: MEDIUM_MODELS });
  assert.strictEqual(r.notRun, undefined, r.notRun);
  assert.strictEqual(l.calls.length, 2);
  assert.strictEqual(r.line.planState, null);
  assert.strictEqual(r.line.pass, false);
  assert.match(r.line.failed, /^held: no usable plan in 2 tries/);
  assert.strictEqual(l.inner.calls.length, 0);
});

test('a plan visit too large to send is the checkpoint-only end: no worker, planState too-large, pass false', async () => {
  const l = planLauncher();
  const { r } = await score({ launcher: l, route: 'medium', models: MEDIUM_MODELS, issue: `# Fix a\n${'x'.repeat(3000000)}\n` });
  assert.strictEqual(r.notRun, undefined, r.notRun);
  assert.strictEqual(r.line.planState, 'too-large');
  assert.strictEqual(r.line.pass, false);
  assert.strictEqual(l.calls.length, 0);
  assert.strictEqual(l.inner.calls.length, 0);
});

test('a plan worker that dies, or is stopped, is a dead try, then a not-run', async () => {
  // a worker that died on every try gave no reply: an outage the harness could not run through, never a held line (#7210)
  const dies = planLauncher({ plan: () => ({ outcome: 'died', reason: 'exit' }) });
  const a = await score({ launcher: dies, route: 'medium', models: MEDIUM_MODELS });
  assert.strictEqual(a.r.line, undefined, JSON.stringify(a.r.line));
  assert.strictEqual(a.r.notRun, 'the Plan worker had no usable plan in 2 tries (died (exit))');
  assert.strictEqual(dies.calls.length, 2);
  const stopped = planLauncher({ plan: () => ({ outcome: 'interrupted', reason: 'engine-restart' }) });
  const b = await score({ launcher: stopped, route: 'medium', models: MEDIUM_MODELS });
  assert.match(b.r.notRun, /the Plan worker was stopped/);
});

test('the last Plan try decides: a bad reply after a dead try still holds the item; a dead worker after a bad reply is not run (#7210)', async () => {
  // as buildTries holds only a last end that replied: a worker that replied badly is a measurement
  const deadThenBad = planLauncher({ plan: (n) => (n === 1 ? { outcome: 'died', reason: 'exit' } : {}), reply: () => 'not json' });
  const a = await score({ launcher: deadThenBad, route: 'medium', models: MEDIUM_MODELS });
  assert.strictEqual(a.r.notRun, undefined, a.r.notRun);
  assert.match(a.r.line.held, /^no usable plan in 2 tries/);
  assert.strictEqual(a.r.line.pass, false);
  const badThenDead = planLauncher({ plan: (n) => (n === 2 ? { outcome: 'died', reason: 'exit' } : {}), reply: () => 'not json' });
  const b = await score({ launcher: badThenDead, route: 'medium', models: MEDIUM_MODELS });
  assert.strictEqual(b.r.line, undefined, JSON.stringify(b.r.line));
  assert.strictEqual(b.r.notRun, 'the Plan worker had no usable plan in 2 tries (died (exit))');
  // a silent last worker is no reply either
  const silent = planLauncher({ plan: () => ({ outcome: 'interrupted', reason: 'silence' }), reply: () => 'not json' });
  const c = await score({ launcher: silent, route: 'medium', models: MEDIUM_MODELS });
  assert.strictEqual(c.r.line, undefined, JSON.stringify(c.r.line));
  assert.match(c.r.notRun, /^the Plan worker (had no usable plan|printed nothing)/);
});

test('passOf reads a plan end: any planState but written fails the item, after held', () => {
  assert.deepStrictEqual(passOf({ ceilings: 0, testsLastTime: true, planState: 'written' }), { pass: true });
  assert.deepStrictEqual(passOf({ ceilings: 0, testsLastTime: true, planState: 'too-large' }), { pass: false, failed: 'the plan station ended at too-large' });
  assert.deepStrictEqual(passOf({ held: 'x', planState: 'ceiling' }), { pass: false, failed: 'held: x' });
});

test('the plan written to the scratch folder keeps no path of this machine: its words pass the harness scrubber', async () => {
  const scratch = scratchDir('replay-score-scratch-');
  // in a need's words (limit 300), not a title (limit 120): a long temp folder must not make the raw reply invalid
  const words = `edit ${scratch}/work/src/a.js`;
  const plan = { v: 1, tasks: [{ ...PLAN.tasks[0], needs: [{ word: 'other', words, doneWhen: [] }] }] };
  const l = planLauncher({ reply: () => JSON.stringify(plan) });
  const { r } = await score({ launcher: l, route: 'medium', models: MEDIUM_MODELS, scratch });
  assert.strictEqual(r.line.planState, 'written');
  const kept = fs.readFileSync(planPath(scratch), 'utf8');
  assert.ok(!kept.includes(scratch), kept);
  assert.ok(kept.includes('<scratch>/work/src/a.js'), kept);
});

test("a medium run's checkpoint records the models of every worker step of the route, as the engine's does", async () => {
  const l = planLauncher();
  const { scratch } = await score({ launcher: l, route: 'medium', models: MEDIUM_MODELS });
  const cp = JSON.parse(fs.readFileSync(path.join(scratch, 'items', 'replay-42', 'checkpoint.json'), 'utf8'));
  const want = Object.fromEntries(Object.entries(MEDIUM_MODELS).map(([k, m]) => [k, `${m.model}/${m.effort}`]));
  assert.ok(['implement', 'read', 'write'].every((k) => k in want), Object.keys(want).join());
  assert.deepStrictEqual(cp.models, want);
});

test('a convention over the plan step\'s limit is not run; any other throw while building the visit surfaces as a throw', async () => {
  const fx = fixture({ files: { 'docs/b-conv.md': 'x'.repeat(400000) } });
  const over = await score({ fx, launcher: planLauncher(), route: 'medium', models: MEDIUM_MODELS, issue: '# Fix a\nChange it.\n\n## Key Files\n- `src/a.js`\n', card: { ...CARD, conventions: [{ paths: ['src/a.js'], read: 'docs/b-conv.md' }] } });
  assert.match(over.r.notRun, /the Plan visit could not be built: convention is 400000 characters/);
  // planVisit's own throw with no code (a fault, not a refusal) is not a not-run: with the filter gone both halves would read alike
  const planMod = require('../../plugin/bin/lib/engine/plan');
  const real = planMod.planVisit;
  planMod.planVisit = () => { throw new Error('boom'); };
  try {
    const bad = await score({ launcher: planLauncher(), route: 'medium', models: MEDIUM_MODELS });
    assert.strictEqual(bad.r.notRun, 'the scoring threw: boom');
  } finally { planMod.planVisit = real; }
});

// ---- the plan check and the planner split on the medium route (#7022) ----

const splitsOf = (l) => l.calls.filter((c) => c.name.startsWith('split-'));
const planCheckMod = require('../../plugin/bin/lib/engine/plan-check');
const taskMod = require('../../plugin/bin/lib/engine/task');
const planMod = require('../../plugin/bin/lib/engine/plan');
// An item whose one task names three 56000-character files, two of them under a 100000-character convention each (the plan visit, which only reads the convention of the issue's key file src/a.js,
// never sees them): its build visit (the conventions, the issue, the plan, the task and its files, any file too large to send listed) does not fit, the split visit (no conventions, no issue) does,
// and each task of a split of it (one convention at most) does.
const BIG = `${'x'.repeat(79)}\n`.repeat(700); // 56000 characters in short lines, so Build's appended line makes a small diff
const BIG_ISSUE = '# Fix a\nChange it.\n\n## Key Files\n- `src/a.js`\n';
const BIG_CARD = { ...CARD, conventions: [{ paths: ['src/b.js'], read: 'docs/conv-b.md' }, { paths: ['src/c.js'], read: 'docs/conv-c.md' }] };
const bigFixture = () => fixture({ files: { 'src/b.js': BIG, 'src/c.js': BIG, 'src/a.js': BIG, 'docs/conv-b.md': 'c'.repeat(100000), 'docs/conv-c.md': 'd'.repeat(100000) } });
const BIG_PLAN = { v: 1, tasks: [{ n: 1, title: 'Edit all', files: ['src/a.js', 'src/b.js', 'src/c.js'], doneWhen: [], tests: [], after: [], needs: [] }] };
const task = (n, files) => ({ n, title: `Edit ${n}`, files, doneWhen: [], tests: [], after: [], needs: [] });

test('AC15.1: a medium run whose scripted plan has a task that does not fit runs the plan check and one split for that item', async () => {
  const fx = bigFixture();
  // both preconditions, from the engine's own sizing: the build visit does not fit, the split visit does
  const issue = '# Fix a\nChange it.\n\n## Key Files\n- `src/a.js`\n';
  const sizeOf = planCheckMod.sizeOfTaskFor({ proc: PROC, issue, card: BIG_CARD, workDir: fx.root });
  assert.strictEqual(sizeOf(BIG_PLAN.tasks[0], BIG_PLAN).fits, false, 'build.task does not fit');
  assert.strictEqual(planMod.splitVisit({ proc: PROC, plan: BIG_PLAN, n: 1, doneWhen: [], workDir: fx.root }).fits, true, 'plan.split fits');
  const l = planLauncher({
    reply: () => JSON.stringify(BIG_PLAN),
    splitReply: () => JSON.stringify({ v: 1, tasks: [task(1, ['src/a.js']), task(2, ['src/b.js']), task(3, ['src/c.js'])] }),
  });
  const { r, scratch } = await score({ fx, launcher: l, route: 'medium', models: MEDIUM_MODELS, issue, card: BIG_CARD });
  assert.strictEqual(r.notRun, undefined, r.notRun);
  assert.strictEqual(splitsOf(l).length, 1);
  assert.strictEqual(l.calls.filter((c) => c.name.startsWith('plan-')).length, 1);
  assert.strictEqual(r.line.planState, 'written');
  assert.ok(builds(l).length >= 1, 'Build ran after the check');
  assert.strictEqual(JSON.parse(fs.readFileSync(planPath(scratch), 'utf8')).tasks.length, 3, 'the changed plan is the one on disk');
  assert.deepStrictEqual(r.line.tokens, { input: 10 * 6, output: 2 * 6, cacheWrite: 3 * 6, cacheRead: 4 * 6 }, 'the plan try, the split, a Build visit for each of the three tasks (#7023) and Review each count');
});

test("the split's tokens are weighed under the split model, the plan's under the write model; the token totals are unchanged", async () => {
  const models = { ...MEDIUM_MODELS, split: { model: 'haiku', effort: 'low' } };
  const weights = { sonnet: WEIGHT(1e6), opus: WEIGHT(1e6), haiku: WEIGHT(1e7) };
  const l = planLauncher({
    reply: () => JSON.stringify(BIG_PLAN),
    splitReply: () => JSON.stringify({ v: 1, tasks: [task(1, ['src/a.js']), task(2, ['src/b.js']), task(3, ['src/c.js'])] }),
  });
  const { r } = await score({ fx: bigFixture(), launcher: l, route: 'medium', models, issue: BIG_ISSUE, card: BIG_CARD, weights });
  assert.strictEqual(r.notRun, undefined, r.notRun);
  assert.strictEqual(splitsOf(l)[0].model, 'haiku');
  assert.deepStrictEqual(r.line.tokens, { input: 10 * 6, output: 2 * 6, cacheWrite: 3 * 6, cacheRead: 4 * 6 });
  near(r.line.points, 10 + 10 * 10 + 3 * 10 + 10); // plan (opus), split (haiku, x10), a Build visit for each of the three tasks (sonnet, #7023), Review (opus)
  // given back at Plan after a split that ended at the ceiling: the plan's and the split's tokens, each under its own model
  const ceil = planLauncher({ reply: () => JSON.stringify(BIG_PLAN), split: () => ({ outcome: 'ceiling', reason: 'turns' }) });
  const b = await score({ fx: bigFixture(), launcher: ceil, route: 'medium', models, issue: BIG_ISSUE, card: BIG_CARD, weights });
  assert.strictEqual(b.r.line.givenBack, 'large');
  assert.deepStrictEqual(b.r.line.tokens, { input: 10 * 2, output: 2 * 2, cacheWrite: 3 * 2, cacheRead: 4 * 2 });
  near(b.r.line.points, 10 + 10 * 10);
});

test('AC15.2: a run without --route medium does not run the plan check or a split', async () => {
  const fx = bigFixture();
  const l = planLauncher({ reply: () => JSON.stringify(BIG_PLAN) });
  const { r } = await score({ fx, launcher: l, models: MEDIUM_MODELS, issue: BIG_ISSUE, card: BIG_CARD });
  assert.strictEqual(l.calls.length, 0);
  assert.strictEqual(splitsOf(l).length, 0);
  assert.ok(!('planState' in r.line));
});

test('a medium plan naming a network need is given back at Plan: givenBack network, failed given back, no Build', async () => {
  const plan = { v: 1, tasks: [{ ...PLAN.tasks[0], needs: [{ word: 'network', words: 'fetches a page', doneWhen: [] }] }] };
  const l = planLauncher({ reply: () => JSON.stringify(plan) });
  const { r } = await score({ launcher: l, route: 'medium', models: MEDIUM_MODELS });
  assert.strictEqual(r.line.givenBack, 'network', JSON.stringify(r.line));
  assert.strictEqual(r.line.pass, false);
  assert.strictEqual(r.line.failed, 'given back');
  assert.strictEqual(builds(l).length, 0);
  assert.strictEqual(l.inner.calls.length, 0, 'no later station ran');
  assert.deepStrictEqual(r.line.tokens, TOKENS);
});

test('the give-back need comes from plan-check.js givingBack, the one mapping the engine uses too', async (t) => {
  const plan = { v: 1, tasks: [{ ...PLAN.tasks[0], needs: [{ word: 'network', words: 'fetches a page', doneWhen: [] }] }] };
  const mapping = t.mock.method(planCheckMod, 'givingBack');
  const { r } = await score({ launcher: planLauncher({ reply: () => JSON.stringify(plan) }), route: 'medium', models: MEDIUM_MODELS });
  assert.strictEqual(mapping.mock.callCount(), 1);
  assert.strictEqual(mapping.mock.calls[0].arguments[0].kind, 'give-back-need');
  assert.strictEqual(r.line.givenBack, mapping.mock.calls[0].result.need);
});

test('the planner split: two invalid replies hold the item no-valid-card; a ceiling or a visit too large gives it back as large', async () => {
  const issue = BIG_ISSUE;
  const bad = planLauncher({ reply: () => JSON.stringify(BIG_PLAN), splitReply: () => 'not json' });
  const a = await score({ fx: bigFixture(), launcher: bad, route: 'medium', models: MEDIUM_MODELS, issue, card: BIG_CARD });
  assert.strictEqual(splitsOf(bad).length, 2);
  assert.match(a.r.line.held, /no usable split in 2 tries/);
  assert.strictEqual(builds(bad).length, 0);
  const ceil = planLauncher({ reply: () => JSON.stringify(BIG_PLAN), split: () => ({ outcome: 'ceiling', reason: 'turns' }) });
  const b = await score({ fx: bigFixture(), launcher: ceil, route: 'medium', models: MEDIUM_MODELS, issue, card: BIG_CARD });
  assert.strictEqual(b.r.line.givenBack, 'large');
  assert.strictEqual(splitsOf(ceil).length, 1, 'a ceiling is final');
  assert.strictEqual(builds(ceil).length, 0);
});

test('the planner split: a split visit that does not fit gives the item back as large with no split launch', async (t) => {
  t.mock.method(planMod, 'splitVisit', () => ({ fits: false, size: { tokens: 1, may: 0, parts: [] } }));
  const l = planLauncher({ reply: () => JSON.stringify(BIG_PLAN) });
  const { r } = await score({ fx: bigFixture(), launcher: l, route: 'medium', models: MEDIUM_MODELS, issue: BIG_ISSUE, card: BIG_CARD });
  assert.strictEqual(r.line.givenBack, 'large');
  assert.strictEqual(splitsOf(l).length, 0);
  assert.strictEqual(builds(l).length, 0);
});

test('AC6.1: the harness sends the second split try the first split try\'s refusal reasons', async () => {
  const l = planLauncher({ reply: () => JSON.stringify(BIG_PLAN), splitReply: (n) => (n === 1 ? 'not json' : JSON.stringify({ v: 1, tasks: [task(1, ['src/a.js', 'src/b.js', 'src/c.js'])] })) });
  await score({ fx: bigFixture(), launcher: l, route: 'medium', models: MEDIUM_MODELS, issue: BIG_ISSUE, card: BIG_CARD });
  assert.doesNotMatch(splitsOf(l)[0].input, /## Why your last reply was refused/);
  assert.match(splitsOf(l)[1].input, /## Why your last reply was refused/);
});

test('the planner split: a split that leaves the task too big again is given back as large once limits.medium.splits are used', async () => {
  const l = planLauncher({ reply: () => JSON.stringify(BIG_PLAN), splitReply: () => JSON.stringify({ v: 1, tasks: [task(1, ['src/a.js', 'src/b.js', 'src/c.js'])] }) });
  const { r } = await score({ fx: bigFixture(), launcher: l, route: 'medium', models: MEDIUM_MODELS, issue: BIG_ISSUE, card: BIG_CARD });
  assert.strictEqual(splitsOf(l).length, PROC.limits.medium.splits);
  assert.strictEqual(r.line.givenBack, 'large');
  assert.strictEqual(r.line.failed, 'given back');
  assert.strictEqual(builds(l).length, 0);
});

test('a plan that leaves a task with no file is replanned, with the missing text, and counts against plan.write tries', async () => {
  const noFile = { v: 1, tasks: [{ ...PLAN.tasks[0], files: [] }] };
  const l = planLauncher({ reply: (n) => JSON.stringify(n === 1 ? noFile : PLAN) });
  const { r } = await score({ launcher: l, route: 'medium', models: MEDIUM_MODELS });
  assert.strictEqual(l.calls.length, 2);
  assert.match(l.calls[1].input, /## What the last plan missed\n.*Task 1 names no files\./s);
  assert.doesNotMatch(l.calls[0].input, /What the last plan missed/);
  assert.strictEqual(r.line.planState, 'written');
  assert.ok(builds(l).length >= 1);
  // a second plan with no file too: the step's two tries are spent, the item is held
  const never = planLauncher({ reply: () => JSON.stringify(noFile) });
  const b = await score({ launcher: never, route: 'medium', models: MEDIUM_MODELS });
  assert.strictEqual(never.calls.length, 2);
  // held with no launch: the reason names the last plan end, never "(null)"
  assert.strictEqual(b.r.line.held, 'no usable plan in 2 tries (replan)');
});

test('a first plan that ends at the ceiling or too large is given back as large at Plan, worded as a replan that ends there', async () => {
  const ceil = planLauncher({ plan: () => ({ outcome: 'ceiling', reason: 'turns' }) });
  const a = await score({ launcher: ceil, route: 'medium', models: MEDIUM_MODELS });
  assert.strictEqual(a.r.notRun, undefined, a.r.notRun);
  assert.strictEqual(a.r.line.givenBack, 'large');
  assert.strictEqual(a.r.line.failed, 'the plan station ended at ceiling');
  assert.strictEqual(a.r.line.mergedTests, 'not laid over: the item was given back at Plan');
  const big = await score({ launcher: planLauncher(), route: 'medium', models: MEDIUM_MODELS, issue: `# Fix a\n${'x'.repeat(3000000)}\n` });
  assert.strictEqual(big.r.notRun, undefined, big.r.notRun);
  assert.strictEqual(big.r.line.givenBack, 'large');
  assert.strictEqual(big.r.line.failed, 'the plan station ended at too-large');
  assert.strictEqual(big.r.line.mergedTests, 'not laid over: the item was given back at Plan');
  // a replan that ends at the ceiling reads the same
  const noFile = { v: 1, tasks: [{ ...PLAN.tasks[0], files: [] }] };
  const re = planLauncher({ reply: () => JSON.stringify(noFile), plan: (n) => (n === 2 ? { outcome: 'ceiling', reason: 'turns' } : {}) });
  const c = await score({ launcher: re, route: 'medium', models: MEDIUM_MODELS });
  assert.deepStrictEqual([c.r.line.givenBack, c.r.line.failed, c.r.line.mergedTests], [a.r.line.givenBack, a.r.line.failed, a.r.line.mergedTests]);
});

test('a replan whose tries are used up is held no-valid-card before its visit is sized, as the engine decides the hold first', async () => {
  const noFile = { v: 1, tasks: [{ ...PLAN.tasks[0], files: [] }] };
  const l = planLauncher({ reply: (n) => (n === 1 ? 'not json' : JSON.stringify(noFile)) });
  const real = planMod.planVisit;
  // the replan's visit (the one sent what the last plan missed) grew too large to send: the engine never sizes it, its tries being used
  planMod.planVisit = (args) => { const v = real(args); return args.missing ? { ...v, fits: false } : v; };
  try {
    const { r } = await score({ launcher: l, route: 'medium', models: MEDIUM_MODELS });
    assert.strictEqual(r.notRun, undefined, r.notRun);
    assert.strictEqual(l.calls.length, 2);
    assert.strictEqual(r.line.givenBack, undefined, JSON.stringify(r.line));
    assert.strictEqual(r.line.held, 'no usable plan in 2 tries (replan)');
  } finally { planMod.planVisit = real; }
});

// ---- Build, one task a visit, on the medium route (#7023) ----

const tasksOfName = (l) => l.calls.filter((c) => c.name.startsWith('task-'));
const THREE = { v: 1, tasks: [task(1, ['src/a.js']), task(2, ['src/b.js']), task(3, ['src/c.js'])] };
const threeFixture = () => fixture({ files: { 'src/b.js': 'b\n', 'src/c.js': 'c\n' } });
// A launcher over planLauncher in which a task-{item}-{n}-{starts} worker appends a line to its task's first file and leaves a
// done card, unless taskEnd(n, k) (k: that task's launch count) gives its end instead (an outcome and reason, `edit: false`).
function taskLauncher({ plan = THREE, taskEnd = () => ({}), ...rest } = {}) {
  const inner = planLauncher({ reply: () => JSON.stringify(plan), ...rest });
  const per = {};
  const fn = async (opts) => {
    const m = /^task-\d+-(\d+)-\d+$/.exec(opts.name);
    if (!m) return inner(opts);
    const n = Number(m[1]);
    per[n] = (per[n] || 0) + 1;
    fn.calls.push(opts);
    const { edit = true, card = 'done', open = 'none', ...end } = taskEnd(n, per[n]);
    const file = JSON.parse(fs.readFileSync(path.join(opts.outDir, 'plan.json'), 'utf8')).tasks[n - 1].files[0];
    if (edit) fs.appendFileSync(path.join(opts.workingCopy, file), `task ${n} try ${per[n]}\n`);
    if (card) fs.writeFileSync(path.join(opts.workingCopy, 'HANDOFF-CARD.txt'), cardText(card, open));
    const outputFile = path.join(opts.outDir, `${opts.name}.out.jsonl`);
    fs.writeFileSync(outputFile, `${JSON.stringify({ type: 'result', result: 'done' })}\n`);
    return { outcome: 'ended', reason: null, detail: null, block: { tokens: { ...TOKENS } }, outputFile, tallyFile: path.join(opts.outDir, `${opts.name}.tally.json`), ...end };
  };
  fn.calls = inner.calls; // the plan and split workers' launches and the tasks'
  fn.inner = inner.inner; // the fake behind them, whose calls hold Build's and Review's
  return fn;
}

test('AC19.1: --route medium over a one-item set with a fake launcher runs one build visit for each task of the plan', async () => {
  const l = taskLauncher();
  const runner = fakeRunner();
  const { r } = await score({ fx: threeFixture(), launcher: l, runner, route: 'medium', models: MEDIUM_MODELS });
  assert.strictEqual(r.notRun, undefined, r.notRun);
  const visits = tasksOfName(l);
  assert.deepStrictEqual(visits.map((c) => c.name.replace(/-\d+$/, '')), ['task-42-1', 'task-42-2', 'task-42-3'], 'one visit a task, in plan order');
  assert.strictEqual(new Set(visits.map((c) => c.name)).size, 3, 'a new worker name each visit');
  assert.ok(visits.every((c) => c.step.step === 'task' && c.model === MEDIUM_MODELS.task.model), 'each visit is build.task on its model');
  // the shared part is the same bytes for every task: everything before "## Your task"
  const shared = visits.map((c) => c.input.slice(0, c.input.indexOf('## Your task\n')));
  assert.ok(shared.every((p) => p === shared[0] && p.endsWith('## The plan\n' + fs.readFileSync(path.join(visits[0].outDir, 'plan.json'), 'utf8') + '\n\n')));
  assert.strictEqual(l.inner.calls.filter((c) => c.name.startsWith('build-')).length, 0, 'no build.implement visit on the medium route');
  assert.strictEqual(runner.calls.length, 4, "each task's Test, then the whole change's");
  assert.deepStrictEqual(r.line.filesChanged, ['src/a.js', 'src/b.js', 'src/c.js']);
  assert.strictEqual(r.line.pass, true, JSON.stringify(r.line));
  assert.strictEqual(r.line.trips, 0);
  // the plan try, three task visits and Review
  assert.deepStrictEqual(r.line.tokens, { input: 10 * 5, output: 2 * 5, cacheWrite: 3 * 5, cacheRead: 4 * 5 });
});

test('AC19.2: a run without --route medium does not', async () => {
  const l = taskLauncher();
  const { r } = await score({ fx: threeFixture(), launcher: l, models: MEDIUM_MODELS });
  assert.strictEqual(r.notRun, undefined, r.notRun);
  assert.strictEqual(tasksOfName(l).length, 0);
  assert.ok(builds(l).length >= 1, 'the small route builds through build.implement');
});

test("a task's failing Test on a green base goes back to that task; the whole change's failure to the task naming its file", async () => {
  const l = taskLauncher();
  // per-task runs: task 1 fails once, then every task passes; the whole change fails once in src/b.js, then passes
  const fail = (file) => ({ outcome: 'failed', output: `test at ${file}:1:1\n✖ broken (1ms)\n` });
  const runner = withBase(fakeRunner((k) => ({ 1: fail('src/a.js'), 5: fail('src/b.js') })[k] || PASSED));
  const { r } = await score({ fx: threeFixture(), launcher: l, runner, route: 'medium', models: MEDIUM_MODELS });
  assert.strictEqual(r.notRun, undefined, r.notRun);
  assert.deepStrictEqual(tasksOfName(l).map((c) => c.name.replace(/-\d+$/, '')), ['task-42-1', 'task-42-1', 'task-42-2', 'task-42-3', 'task-42-2']);
  assert.match(tasksOfName(l)[1].input, /### failing-output\n/);
  assert.strictEqual(r.line.trips, 2);
  assert.strictEqual(r.line.testsFirstTime, false);
  assert.strictEqual(r.line.pass, true, JSON.stringify(r.line));
});

test("a medium task's own failure on a red base goes back to that task, the base's failure set aside (#7212)", async () => {
  const l = taskLauncher();
  const both = { outcome: 'failed', output: 'test at src/a.js:1:1\n✖ broken (1ms)\n✖ AC2.1 reads the env (0.4ms)\n' };
  const baseOnly = { outcome: 'failed', output: '✖ AC2.1 reads the env (0.4ms)\n' };
  const runner = withBase(fakeRunner((k) => (k === 1 ? both : baseOnly)), baseOnly);
  const { r } = await score({ fx: threeFixture(), launcher: l, runner, route: 'medium', models: MEDIUM_MODELS });
  assert.strictEqual(r.notRun, undefined, r.notRun);
  assert.deepStrictEqual(tasksOfName(l).map((c) => c.name.replace(/-\d+$/, '')), ['task-42-1', 'task-42-1', 'task-42-2', 'task-42-3']);
  assert.match(tasksOfName(l)[1].input, /### failing-output\n/);
  assert.strictEqual(r.line.held, undefined);
  assert.strictEqual(r.line.trips, 1);
  assert.deepStrictEqual(r.line.excusedTests, ['AC2.1 reads the env']);
  assert.strictEqual(r.line.pass, true, JSON.stringify(r.line));
});

test("a medium item whose task Tests and whole change's Test fail only on the base's failing test is excused at each: no trip, no hold", async () => {
  const l = taskLauncher();
  const failing = { outcome: 'failed', output: '✖ AC2.1 reads the env (0.4ms)\n' };
  const runner = withBase(fakeRunner(() => failing), failing);
  const { r } = await score({ fx: threeFixture(), launcher: l, runner, route: 'medium', models: MEDIUM_MODELS });
  assert.strictEqual(r.notRun, undefined, r.notRun);
  assert.deepStrictEqual(tasksOfName(l).map((c) => c.name.replace(/-\d+$/, '')), ['task-42-1', 'task-42-2', 'task-42-3']);
  assert.strictEqual(runner.calls.length, 4, "each task's Test, then the whole change's");
  assert.strictEqual(runner.baseCalls.length, 1, 'the base ran once; its verdict is cached for the other Tests');
  assert.deepStrictEqual(r.line.excusedTests, ['AC2.1 reads the env']);
  assert.strictEqual(r.line.trips, 0);
  assert.strictEqual(r.line.testsFirstTime, true);
  assert.strictEqual(r.line.pass, true, JSON.stringify(r.line));
});

test('a task visit that ends at the context ceiling is split by the planner, never sent again; with no split left the item is given back as large', async () => {
  const split = { v: 1, tasks: [task(1, ['src/a.js']), task(2, ['src/a.js'])] };
  const l = taskLauncher({ plan: PLAN, splitReply: () => JSON.stringify(split), taskEnd: (n, k) => (n === 1 && k === 1 ? { outcome: 'ceiling', reason: 'context', card: 'partial' } : {}) });
  const { r } = await score({ launcher: l, route: 'medium', models: MEDIUM_MODELS });
  assert.strictEqual(r.notRun, undefined, r.notRun);
  assert.strictEqual(splitsOf(l).length, 1);
  assert.deepStrictEqual(tasksOfName(l).map((c) => c.name.replace(/-\d+$/, '')), ['task-42-1', 'task-42-1', 'task-42-2']);
  assert.strictEqual(r.line.ceilings, 1);
  const always = taskLauncher({ plan: PLAN, taskEnd: () => ({ outcome: 'ceiling', reason: 'context', card: 'partial' }) });
  const b = await score({ launcher: always, route: 'medium', models: MEDIUM_MODELS });
  assert.strictEqual(b.r.notRun, undefined, b.r.notRun);
  assert.strictEqual(splitsOf(always).length, PROC.limits.medium.splits);
  assert.strictEqual(b.r.line.givenBack, 'large');
  assert.strictEqual(b.r.line.failed, 'given back');
  assert.strictEqual(b.r.line.givenBackWords, planCheckMod.largeWords('no-split-left', PROC, 'build'));
});

test('AC3.2: a Build-time split that leaves the plan over the task limit is given back naming the task limit, as the engine words it', async () => {
  const proc = JSON.parse(JSON.stringify(PROC));
  const two = { v: 1, tasks: [task(1, ['src/a.js']), task(2, ['src/b.js'])] };
  proc.limits.medium.tasks = two.tasks.length;
  const l = taskLauncher({ plan: two, splitReply: () => JSON.stringify({ v: 1, tasks: [task(2, ['src/b.js']), task(3, ['src/b.js'])] }), taskEnd: (n, k) => (n === 2 && k === 1 ? { outcome: 'ceiling', reason: 'context', card: 'partial' } : {}) });
  const { r } = await score({ fx: threeFixture(), launcher: l, route: 'medium', models: MEDIUM_MODELS, proc });
  assert.strictEqual(r.notRun, undefined, r.notRun);
  assert.strictEqual(splitsOf(l).length, 1);
  assert.strictEqual(r.line.givenBack, 'large');
  assert.strictEqual(r.line.givenBackWords, planCheckMod.largeWords('over-tasks', proc));
});

test('AC3.2: a plan given back at Plan carries the plan check\'s words', async () => {
  const proc = JSON.parse(JSON.stringify(PROC));
  proc.limits.medium.tasks = 1;
  const l = planLauncher({ reply: () => JSON.stringify(THREE) });
  const { r } = await score({ fx: threeFixture(), launcher: l, route: 'medium', models: MEDIUM_MODELS, proc });
  assert.strictEqual(r.line.givenBack, 'large');
  assert.strictEqual(r.line.givenBackWords, planCheckMod.largeWords('over-tasks', proc));
});

test('AC3.2: a task visit that does not fit, with no split left, carries the fit sentence', async () => {
  const proc = JSON.parse(JSON.stringify(PROC));
  proc.limits.medium.splits = 0;
  const l = planLauncher({ reply: () => JSON.stringify(BIG_PLAN) });
  const { r } = await score({ fx: bigFixture(), launcher: l, route: 'medium', models: MEDIUM_MODELS, issue: BIG_ISSUE, card: BIG_CARD, proc });
  assert.strictEqual(r.line.givenBack, 'large');
  assert.strictEqual(r.line.givenBackWords, planCheckMod.largeWords('no-split-left', proc, 'plan'));
});

test('AC3.2: a split visit that ends at the ceiling, or is too large to start, carries the shared split words', async (t) => {
  const ceil = planLauncher({ reply: () => JSON.stringify(BIG_PLAN), split: () => ({ outcome: 'ceiling', reason: 'turns' }) });
  const a = await score({ fx: bigFixture(), launcher: ceil, route: 'medium', models: MEDIUM_MODELS, issue: BIG_ISSUE, card: BIG_CARD });
  assert.strictEqual(a.r.line.givenBackWords, planCheckMod.largeWords('split-ceiling', PROC));
  assert.strictEqual(a.r.line.notRun, undefined);
  assert.strictEqual(a.r.line.givenBack, 'large');
  t.mock.method(planMod, 'splitVisit', () => ({ fits: false, size: { tokens: 1, may: 0, parts: [] } }));
  const big = planLauncher({ reply: () => JSON.stringify(BIG_PLAN) });
  const b = await score({ fx: bigFixture(), launcher: big, route: 'medium', models: MEDIUM_MODELS, issue: BIG_ISSUE, card: BIG_CARD });
  assert.strictEqual(b.r.line.givenBackWords, planCheckMod.largeWords('split-too-large', PROC));
  assert.strictEqual(b.r.line.notRun, undefined);
  assert.strictEqual(b.r.line.givenBack, 'large');
});

test('a split whose worker dies on every try is not run, never held (#7210)', async () => {
  const l = taskLauncher({ plan: PLAN, split: () => ({ outcome: 'died', reason: 'exit' }), taskEnd: () => ({ outcome: 'ceiling', reason: 'context', card: 'partial' }) });
  const { r } = await score({ launcher: l, route: 'medium', models: MEDIUM_MODELS });
  assert.strictEqual(r.line, undefined, JSON.stringify(r.line));
  assert.strictEqual(r.notRun, 'the split worker had no usable split in 2 tries (died (exit))');
  assert.strictEqual(splitsOf(l).length, 2);
});

test('a split that holds (no valid split in its tries) is scored on the tree the split left, not a throw', async () => {
  const l = taskLauncher({ plan: PLAN, splitReply: () => 'not json', taskEnd: () => ({ outcome: 'ceiling', reason: 'context', card: 'partial' }) });
  const { r } = await score({ launcher: l, route: 'medium', models: MEDIUM_MODELS });
  assert.strictEqual(r.notRun, undefined, r.notRun);
  assert.strictEqual(splitsOf(l).length, 2);
  assert.match(r.line.held, /^no usable split in 2 tries/);
  assert.strictEqual(r.line.pass, false);
  assert.deepStrictEqual(r.line.filesChanged, ['src/a.js'], "the continued try's edits are the tree the split left");
});

// mirrors run-item-task.test.js AC1 and AC3 (#7216): a medium task whose two tries both end on a partial card goes to the planner's
// split with the card's Open text handed to it, unless no split is left, when it is held as before
test("a medium task whose two tries end on a partial card is split by the planner, the split visit handed the Open text, as the engine does", async () => {
  const split = { v: 1, tasks: [task(1, ['src/a.js']), task(2, ['src/a.js'])] };
  const l = taskLauncher({ plan: PLAN, splitReply: () => JSON.stringify(split), taskEnd: (n, k) => (n === 1 && k <= 2 ? { card: 'partial', open: 'tests for AC14 left' } : {}) });
  const { r } = await score({ launcher: l, route: 'medium', models: MEDIUM_MODELS });
  assert.strictEqual(r.notRun, undefined, r.notRun);
  assert.strictEqual(splitsOf(l).length, 1);
  assert.match(splitsOf(l)[0].input, /## What the build visits left undone/);
  assert.ok(splitsOf(l)[0].input.includes('tests for AC14 left'));
  assert.notStrictEqual(r.line.held, 'no usable end in 2 tries (a partial card)');
  assert.deepStrictEqual(tasksOfName(l).map((c) => c.name.replace(/-\d+$/, '')), ['task-42-1', 'task-42-1', 'task-42-1', 'task-42-2'], 'two partial tries, then the split tasks');
});

test('a turns ceiling, then a partial card, is split as the engine splits it (#7216, run-item-task.test.js AC2)', async () => {
  const split = { v: 1, tasks: [task(1, ['src/a.js']), task(2, ['src/a.js'])] };
  const end = (n, k) => (n !== 1 || k > 2 ? {} : k === 1 ? { outcome: 'ceiling', reason: 'turns', card: 'partial' } : { card: 'partial', open: 'tests for AC14 left' });
  const l = taskLauncher({ plan: PLAN, splitReply: () => JSON.stringify(split), taskEnd: end });
  const { r } = await score({ launcher: l, route: 'medium', models: MEDIUM_MODELS });
  assert.strictEqual(r.notRun, undefined, r.notRun);
  assert.strictEqual(splitsOf(l).length, 1);
  assert.ok(splitsOf(l)[0].input.includes('tests for AC14 left'));
});

test('the Open text reaches the second split visit too, rebuilt after a refused first split try (#7216)', async () => {
  const split = { v: 1, tasks: [task(1, ['src/a.js']), task(2, ['src/a.js'])] };
  const l = taskLauncher({ plan: PLAN, splitReply: (k) => (k === 1 ? 'not json' : JSON.stringify(split)), taskEnd: (n, k) => (n === 1 && k <= 2 ? { card: 'partial', open: 'tests for AC14 left' } : {}) });
  const { r } = await score({ launcher: l, route: 'medium', models: MEDIUM_MODELS });
  assert.strictEqual(r.notRun, undefined, r.notRun);
  assert.strictEqual(splitsOf(l).length, 2);
  for (const c of splitsOf(l)) {
    assert.match(c.input, /## What the build visits left undone/);
    assert.ok(c.input.includes('tests for AC14 left'));
  }
  assert.match(splitsOf(l)[1].input, /## Why your last reply was refused/);
});

test('with no split left, two partial ends hold as before (#7216)', async () => {
  const proc = JSON.parse(JSON.stringify(PROC));
  proc.limits.medium.splits = 0;
  const l = taskLauncher({ plan: PLAN, taskEnd: () => ({ card: 'partial', open: 'tests for AC14 left' }) });
  const { r } = await score({ launcher: l, route: 'medium', models: MEDIUM_MODELS, proc });
  assert.strictEqual(r.notRun, undefined, r.notRun);
  assert.strictEqual(splitsOf(l).length, 0);
  assert.strictEqual(r.line.held, 'no usable end in 2 tries (a partial card)');
});

test('a task trip past tripsPerTask, or past tripsPerItem, holds the item naming the task and both counts', async () => {
  const fail = (file) => ({ outcome: 'failed', output: `test at ${file}:1:1\n✖ broken (1ms)\n` });
  const own = taskLauncher();
  const a = await score({ fx: threeFixture(), launcher: own, runner: withBase(fakeRunner(() => fail('src/a.js'))), route: 'medium', models: MEDIUM_MODELS });
  assert.strictEqual(a.r.notRun, undefined, a.r.notRun);
  assert.strictEqual(tasksOfName(own).length, 1 + PROC.limits.medium.tripsPerTask);
  assert.strictEqual(a.r.line.held, `task 1 would need another trip back to build (tests-failed): 2 of 2 trips for the task, 2 of ${PROC.limits.medium.tripsPerItem} for the item`);
  assert.strictEqual(a.r.line.trips, 2);
  // the item's limit at 1: task 1 takes it, and task 2's first failure is held with its own trips left
  const proc = { ...PROC, limits: { ...PROC.limits, medium: { ...PROC.limits.medium, tripsPerItem: 1 } } };
  const item = taskLauncher();
  const runner = withBase(fakeRunner((k) => ({ 1: fail('src/a.js'), 3: fail('src/b.js') })[k] || PASSED));
  const b = await score({ fx: threeFixture(), launcher: item, runner, proc, route: 'medium', models: MEDIUM_MODELS });
  assert.strictEqual(b.r.notRun, undefined, b.r.notRun);
  assert.strictEqual(b.r.line.held, 'task 2 would need another trip back to build (tests-failed): 0 of 2 trips for the task, 1 of 1 for the item');
  assert.deepStrictEqual(tasksOfName(item).map((c) => c.name.replace(/-\d+$/, '')), ['task-42-1', 'task-42-1', 'task-42-2']);
});

test('a held split with no try launched since the last split leaves the base tree: no file changed and no Review launched', async () => {
  // task 1's first try ends at the context ceiling with edits (continued, so they are the recorded start); the split passes; the
  // split task's first try does not fit (a second split, before any launch), and that split has no valid card in its tries
  let splitN = 0;
  const l = taskLauncher({
    plan: PLAN, taskEnd: () => ({ outcome: 'ceiling', reason: 'context', card: 'partial' }),
    splitReply: () => { splitN += 1; return splitN === 1 ? JSON.stringify(PLAN) : 'not json'; },
  });
  const real = taskMod.sizeTaskVisit;
  let sized = 0;
  taskMod.sizeTaskVisit = (args) => { sized += 1; const v = real(args); return sized === 1 ? v : { ...v, fits: false }; };
  try {
    const { r } = await score({ launcher: l, route: 'medium', models: MEDIUM_MODELS });
    assert.strictEqual(r.notRun, undefined, r.notRun);
    assert.strictEqual(tasksOfName(l).length, 1);
    assert.strictEqual(splitsOf(l).length, 3);
    assert.match(r.line.held, /^no usable split in 2 tries/);
    // the split task's first task starts from the last committed tree (taskPhase's renumbering): nothing was committed, so the
    // tree the held split left is the base's, the ceiling try's edits are no task's, and Review has no diff to read and no card
    assert.deepStrictEqual(r.line.filesChanged, []);
    assert.ok(!l.inner.calls.some((c) => c.name.startsWith('review-')), 'no Review of an empty tree');
  } finally { taskMod.sizeTaskVisit = real; }
});

// The final review's fix wave (#7023). A launcher over taskLauncher whose reviewer replies replyOf(k) on its k-th launch.
function reviewing(l, replyOf) {
  let k = 0;
  const fn = async (opts) => {
    if (!opts.name.startsWith('review-')) return l(opts);
    k += 1;
    fn.reviews.push(opts);
    const outputFile = path.join(opts.outDir, `${opts.name}.out.jsonl`);
    fs.writeFileSync(outputFile, `${JSON.stringify({ type: 'result', result: replyOf(k) })}\n`);
    return { outcome: 'ended', reason: null, detail: null, block: { tokens: { ...TOKENS } }, outputFile, tallyFile: path.join(opts.outDir, `${opts.name}.tally.json`) };
  };
  fn.reviews = [];
  return fn;
}

// The medium route's Review (#7024): the change read is sized and cut, each open note is a task of its own, and each note's fix
// is read once on its own.
const EMPTY_REPLY = JSON.stringify({ readings: READINGS, findings: [], verdicts: {} });
const twoOpen = () => JSON.stringify({ readings: READINGS, findings: [
  { inside: true, ship: false, where: 'src/a.js:2', text: 'line two of a is wrong. More words.' },
  { inside: true, ship: false, where: 'src/b.js:2', text: 'line two of b is wrong.' },
], verdicts: {} });
// the material's `### diff` section: the brief and the other sections (the plan names every file) are not the diff
const diffOf = (input) => { const from = input.indexOf('### diff\n'); const to = input.indexOf('\n### ', from + 1); return input.slice(from, to < 0 ? input.length : to); };

test('AC12.1/AC12.2: --route medium runs the sized review read, a note made a task, and the read of that note\'s fix alone; a run without it makes no task launch', async () => {
  const tasks = taskLauncher();
  const l = reviewing(tasks, (k) => (k === 1 ? openReply() : FIXED_REPLY));
  const runner = fakeRunner();
  const { r } = await score({ fx: threeFixture(), launcher: l, runner, route: 'medium', models: MEDIUM_MODELS });
  assert.strictEqual(r.notRun, undefined, r.notRun);
  const visits = tasksOfName(tasks);
  assert.deepStrictEqual(visits.map((c) => c.name.replace(/-\d+$/, '')), ['task-42-1', 'task-42-2', 'task-42-3', 'task-42-4'], "the note's task is the fourth; none goes back to task 3");
  assert.match(visits[3].input, /### finding\n/);
  assert.match(visits[3].input, /line two is wrong/);
  assert.strictEqual(tasks.inner.calls.filter((c) => c.name.startsWith('build-')).length, 0, 'no build.implement visit');
  assert.strictEqual(runner.calls.length, 6, "three tasks' Tests and the whole change's, then the note task's and the whole change's");
  assert.strictEqual(l.reviews.length, 2, 'the change read, then the fix read');
  const [change, fix] = l.reviews.map((c) => diffOf(c.input));
  assert.ok(change.includes('src/b.js') && change.includes('src/c.js'), 'the change read holds every file');
  assert.ok(/^\+task 4 try 1$/m.test(fix) && !/^\+task 1 try 1$/m.test(fix), "the fix read adds the note task's line only");
  assert.ok(!fix.includes('src/b.js') && !fix.includes('src/c.js'), "limited to the note task's files");
  assert.strictEqual(r.line.trips, 1, 'one trip for the note');
  assert.strictEqual(r.line.findings.findings[0].state, 'fixed');
  assert.strictEqual(r.line.pass, true, JSON.stringify(r.line));
  // no --route medium: Review's finding goes back to build.implement, no task launch
  const small = taskLauncher();
  const ls = reviewing(small, (k) => (k === 1 ? openReply() : FIXED_REPLY));
  const { r: rs } = await score({ fx: threeFixture(), launcher: ls, models: MEDIUM_MODELS });
  assert.strictEqual(rs.notRun, undefined, rs.notRun);
  assert.strictEqual(tasksOfName(small).length, 0);
});

test('two notes are two tasks in order, one trip each, and each fix is read on its own; a note still open after its read is listed', async () => {
  const tasks = taskLauncher();
  const l = reviewing(tasks, (k) => [twoOpen(), JSON.stringify({ readings: READINGS, findings: [], verdicts: { f1: 'fixed' } }), JSON.stringify({ readings: READINGS, findings: [], verdicts: { f2: 'still open' } })][k - 1]);
  const { r } = await score({ fx: threeFixture(), launcher: l, runner: fakeRunner(), route: 'medium', models: MEDIUM_MODELS });
  assert.strictEqual(r.notRun, undefined, r.notRun);
  assert.deepStrictEqual(tasksOfName(tasks).map((c) => c.name.replace(/-\d+$/, '')), ['task-42-1', 'task-42-2', 'task-42-3', 'task-42-4', 'task-42-5']);
  assert.strictEqual(l.reviews.length, 3);
  const [, first, second] = l.reviews.map((c) => diffOf(c.input));
  assert.ok(/^\+task 4 try 1$/m.test(first) && !/^\+task 5 try 1$/m.test(first), "the first fix read is the first note's task");
  assert.ok(/^\+task 5 try 1$/m.test(second) && !/^\+task 4 try 1$/m.test(second), "the second is the second note's");
  assert.strictEqual(r.line.trips, 2);
  assert.deepStrictEqual(r.line.findings.findings.map((f) => f.state), ['fixed', 'listed']);
});

test("notes that would pass the item's trips make no task: held, and no task launch past the plan's", async () => {
  const proc = JSON.parse(JSON.stringify(PROC));
  proc.limits.medium.tripsPerItem = 1;
  const tasks = taskLauncher();
  const l = reviewing(tasks, () => twoOpen());
  const { r } = await score({ fx: threeFixture(), launcher: l, runner: fakeRunner(), route: 'medium', models: MEDIUM_MODELS, proc });
  assert.strictEqual(r.notRun, undefined, r.notRun);
  assert.strictEqual(tasksOfName(tasks).length, 3, 'no note became a task');
  assert.strictEqual(r.line.held, '2 review notes would each need a trip back to build (finding); no note is made a task, and it takes a decision from you', "the engine's noteTrips hold, word for word");
  assert.strictEqual(r.line.trips, 0);
  assert.strictEqual(l.reviews.length, 1);
});

test('a change over the review read is cut at whole files, never held for its size; the files left are not sent', async () => {
  const tasks = taskLauncher();
  const big = async (opts) => {
    const out = await tasks(opts);
    if (/^task-/.test(opts.name)) {
      const n = Number(/^task-\d+-(\d+)-/.exec(opts.name)[1]);
      fs.appendFileSync(path.join(opts.workingCopy, ['src/a.js', 'src/b.js', 'src/c.js'][n - 1]), `${'x'.repeat(40000)}\n`);
    }
    return out;
  };
  big.calls = tasks.calls;
  const l = reviewing(Object.assign(big, { inner: tasks.inner }), () => EMPTY_REPLY);
  const { r } = await score({ fx: threeFixture(), launcher: l, runner: fakeRunner(), route: 'medium', models: MEDIUM_MODELS });
  assert.strictEqual(r.notRun, undefined, r.notRun);
  assert.strictEqual(r.line.held, undefined);
  assert.strictEqual(l.reviews.length, 1);
  const sent = diffOf(l.reviews[0].input);
  assert.ok(sent.includes('src/a.js') && sent.includes('src/b.js') && !sent.includes('src/c.js'), 'a and b are read, c is left');
});

test("a plan over limits.medium.plan is the medium Review's refusal, and the stop names the plan, not a diff", async () => {
  const proc = JSON.parse(JSON.stringify(PROC));
  const tasks = taskLauncher();
  // the limit shrinks after the plan was admitted, so only Review's material is over it
  const shrinking = async (opts) => { if (/^task-42-3-/.test(opts.name)) proc.limits.medium.plan = 10; return tasks(opts); };
  shrinking.calls = tasks.calls;
  shrinking.inner = tasks.inner;
  const l = reviewing(shrinking, () => EMPTY_REPLY);
  const { r } = await score({ fx: threeFixture(), launcher: l, runner: fakeRunner(), route: 'medium', models: MEDIUM_MODELS, proc });
  assert.match(r.notRun, /the plan is over the review material limit \(limits\.medium\.plan\)/);
  assert.doesNotMatch(r.notRun, /the diff is over/);
});

test('the change is read while limits.medium.reviewReads allows it: none allowed is a stop, as the engine\'s damaged checkpoint', async () => {
  const proc = JSON.parse(JSON.stringify(PROC));
  proc.limits.medium.reviewReads = 0;
  const l = reviewing(taskLauncher(), () => EMPTY_REPLY);
  const { r } = await score({ fx: threeFixture(), launcher: l, runner: fakeRunner(), route: 'medium', models: MEDIUM_MODELS, proc });
  assert.match(r.notRun, /every review read of the change is spent, yet the item is not reviewed/);
  assert.strictEqual(l.reviews.length, 0);
});

test("a note whose task is split is read from the files of every part: the fix read holds each part's change", async () => {
  const two = { v: 1, tasks: [task(4, ['src/a.js']), task(5, ['src/b.js'])] }; // the parts, numbered from the task they replace
  const tasks = taskLauncher({ splitReply: () => JSON.stringify(two), taskEnd: (n, k) => (n === 4 && k === 1 ? { outcome: 'ceiling', reason: 'context', card: 'partial' } : {}) });
  const l = reviewing(tasks, (k) => (k === 1 ? openReply() : FIXED_REPLY));
  const { r } = await score({ fx: threeFixture(), launcher: l, runner: fakeRunner(), route: 'medium', models: MEDIUM_MODELS });
  assert.strictEqual(r.notRun, undefined, r.notRun);
  assert.deepStrictEqual(tasksOfName(tasks).map((c) => c.name.replace(/-\d+$/, '')), ['task-42-1', 'task-42-2', 'task-42-3', 'task-42-4', 'task-42-4', 'task-42-5']);
  assert.strictEqual(l.reviews.length, 2);
  const fix = diffOf(l.reviews[1].input);
  assert.ok(/^\+task 4 try 2$/m.test(fix) && /^\+task 5 try 1$/m.test(fix), "both parts' lines are in the fix read");
  assert.ok(fix.includes('src/a.js') && fix.includes('src/b.js') && !fix.includes('src/c.js'));
  assert.strictEqual(r.line.findings.findings[0].state, 'fixed');
});

test("a split note's first part built again after the whole change's Test failed is in the fix read: the fix's range ends at its commit", async () => {
  const two = { v: 1, tasks: [task(4, ['src/a.js']), task(5, ['src/b.js'])] };
  const tasks = taskLauncher({ splitReply: () => JSON.stringify(two), taskEnd: (n, k) => (n === 4 && k === 1 ? { outcome: 'ceiling', reason: 'context', card: 'partial' } : {}) });
  const l = reviewing(tasks, (k) => (k === 1 ? openReply() : FIXED_REPLY));
  // the whole change's Test after both parts fails in src/a.js: taskOfFailure names the first part (task 4), the highest naming it
  const failing = { outcome: 'failed', output: 'test at src/a.js:3:1\n✖ the empty case (1.2ms)\n  AssertionError: expected 1\n' };
  const runner = fakeRunner((k) => (k === 7 ? failing : { outcome: 'passed', output: '' }));
  const { r } = await score({ fx: threeFixture(), launcher: l, runner, route: 'medium', models: MEDIUM_MODELS });
  assert.strictEqual(r.notRun, undefined, r.notRun);
  assert.deepStrictEqual(tasksOfName(tasks).map((c) => c.name.replace(/-\d+$/, '')), ['task-42-1', 'task-42-2', 'task-42-3', 'task-42-4', 'task-42-4', 'task-42-5', 'task-42-4']);
  assert.strictEqual(l.reviews.length, 2);
  const fix = diffOf(l.reviews[1].input);
  assert.ok(/^\+task 4 try 3$/m.test(fix), "the rebuilt part's line is in the fix read");
  assert.ok(/^\+task 4 try 2$/m.test(fix) && /^\+task 5 try 1$/m.test(fix), "both parts' lines are still in it");
});

test("a split note's last part built again after the whole change's Test failed sends its fix read the card the rebuild left", async () => {
  const two = { v: 1, tasks: [task(4, ['src/a.js']), task(5, ['src/b.js'])] };
  const tasks = taskLauncher({ splitReply: () => JSON.stringify(two), taskEnd: (n, k) => {
    if (n === 4 && k === 1) return { outcome: 'ceiling', reason: 'context', card: 'partial' };
    return n === 5 && k === 2 ? { open: 'the rebuilt part.' } : {};
  } });
  const l = reviewing(tasks, (k) => (k === 1 ? openReply() : FIXED_REPLY));
  // the whole change's Test after both parts fails in src/b.js: taskOfFailure names the last part (task 5)
  const failing = { outcome: 'failed', output: 'test at src/b.js:3:1\n✖ the empty case (1.2ms)\n  AssertionError: expected 1\n' };
  const runner = fakeRunner((k) => (k === 7 ? failing : { outcome: 'passed', output: '' }));
  const { r } = await score({ fx: threeFixture(), launcher: l, runner, route: 'medium', models: MEDIUM_MODELS });
  assert.strictEqual(r.notRun, undefined, r.notRun);
  assert.deepStrictEqual(tasksOfName(tasks).map((c) => c.name.replace(/-\d+$/, '')).slice(-2), ['task-42-5', 'task-42-5']);
  assert.strictEqual(l.reviews.length, 2);
  assert.ok(l.reviews[1].input.includes('Open: the rebuilt part.'), "the fix read is sent the rebuild's card");
});

test('limits.medium.reviewReads above 1 is not scored half: the run stops before any worker', async () => {
  const proc = JSON.parse(JSON.stringify(PROC));
  proc.limits.medium.reviewReads = 2;
  const l = reviewing(taskLauncher(), () => EMPTY_REPLY);
  const { r } = await score({ fx: threeFixture(), launcher: l, runner: fakeRunner(), route: 'medium', models: MEDIUM_MODELS, proc });
  assert.match(r.notRun, /limits\.medium\.reviewReads above 1 is not mirrored/);
  assert.strictEqual(l.reviews.length, 0);
});

test('a task whose worker ends done with no change commits nothing and goes to its own Test', async () => {
  const l = taskLauncher({ taskEnd: (n) => (n === 2 ? { edit: false } : {}) });
  const runner = fakeRunner();
  const { r } = await score({ fx: threeFixture(), launcher: l, runner, route: 'medium', models: MEDIUM_MODELS });
  assert.strictEqual(r.notRun, undefined, r.notRun);
  assert.deepStrictEqual(tasksOfName(l).map((c) => c.name.replace(/-\d+$/, '')), ['task-42-1', 'task-42-2', 'task-42-3'], 'one try a task');
  assert.strictEqual(runner.calls.length, 4, "each task's Test, task 2's too, then the whole change's");
  assert.deepStrictEqual(r.line.filesChanged, ['src/a.js', 'src/c.js']);
  assert.strictEqual(r.line.pass, true, JSON.stringify(r.line));
});

test("a split after a ceiling starts the split's first task from the last committed tree, not the ceiling try's edits", async () => {
  const split = { v: 1, tasks: [task(1, ['src/a.js']), task(2, ['src/a.js'])] };
  const l = taskLauncher({ plan: PLAN, splitReply: () => JSON.stringify(split), taskEnd: (n, k) => (n === 1 && k === 1 ? { outcome: 'ceiling', reason: 'context', card: 'partial' } : {}) });
  const { r } = await score({ launcher: l, route: 'medium', models: MEDIUM_MODELS });
  assert.strictEqual(r.notRun, undefined, r.notRun);
  const after = tasksOfName(l)[1];
  assert.strictEqual(after.name.replace(/-\d+$/, ''), 'task-42-1');
  assert.ok(!after.input.includes('task 1 try 1'), "the ceiling try's edit is not in the next task's start");
});

test("a split at Build priced: the split's tokens under the split model, every task visit's under the task model, the plan's under the write model; noSplitLeft decides", async (t) => {
  const models = { ...MEDIUM_MODELS, write: { model: 'opus', effort: 'high' }, read: { model: 'opus', effort: 'medium' }, split: { model: 'haiku', effort: 'low' }, task: { model: 'fable', effort: 'medium' }, implement: { model: 'sonnet', effort: 'medium' } };
  const weights = { opus: WEIGHT(1e6), haiku: WEIGHT(1e7), fable: WEIGHT(1e8), sonnet: WEIGHT(1e9) };
  const spy = t.mock.method(planCheckMod, 'noSplitLeft');
  const split = { v: 1, tasks: [task(1, ['src/a.js']), task(2, ['src/a.js'])] };
  const l = taskLauncher({ plan: PLAN, splitReply: () => JSON.stringify(split), taskEnd: (n, k) => (n === 1 && k === 1 ? { outcome: 'ceiling', reason: 'context', card: 'partial' } : {}) });
  const { r } = await score({ launcher: l, route: 'medium', models, weights });
  assert.strictEqual(r.notRun, undefined, r.notRun);
  assert.strictEqual(splitsOf(l)[0].model, 'haiku');
  assert.ok(tasksOfName(l).every((c) => c.model === 'fable'));
  // the plan (opus), three task visits (fable, x100), the split (haiku, x10), Review (opus): nothing under implement's sonnet
  near(r.line.points, 10 + 3 * 1000 + 100 + 10);
  assert.ok(spy.mock.calls.some((c) => c.arguments[1] === PROC), "the split at Build asks plan-check's noSplitLeft");
});

test('a replan after a split at Build with a task built gives the item back as large, as planCheckPhase does; no second plan visit', async () => {
  const two = { v: 1, tasks: [task(1, ['src/a.js']), task(2, ['src/b.js'])] };
  const l = taskLauncher({ plan: two, splitReply: () => JSON.stringify({ v: 1, tasks: [task(2, [])] }), taskEnd: (n, k) => (n === 2 && k === 1 ? { outcome: 'ceiling', reason: 'context', card: 'partial' } : {}) });
  const { r } = await score({ fx: threeFixture(), launcher: l, route: 'medium', models: MEDIUM_MODELS });
  assert.strictEqual(r.notRun, undefined, r.notRun);
  assert.strictEqual(splitsOf(l).length, 1);
  assert.strictEqual(l.calls.filter((c) => c.name.startsWith('plan-')).length, 1, 'no replan');
  assert.strictEqual(r.line.givenBack, 'large', JSON.stringify(r.line));
  assert.strictEqual(r.line.givenBackWords, planCheckMod.largeWords('no-renumber', PROC, 'build'));
});

test('AC3.2: a Build-time split whose changed plan has a task that still does not fit, with no split left, carries the fit sentence, not the build one', async () => {
  const proc = JSON.parse(JSON.stringify(PROC));
  proc.limits.medium.splits = 1;
  const two = { v: 1, tasks: [task(1, ['src/a.js']), task(2, ['src/a.js'])] };
  const l = taskLauncher({ plan: two, splitReply: () => JSON.stringify({ v: 1, tasks: [task(2, ['src/a.js', 'src/b.js', 'src/c.js'])] }), taskEnd: (n, k) => (n === 2 && k === 1 ? { outcome: 'ceiling', reason: 'context', card: 'partial' } : {}) });
  const { r } = await score({ fx: bigFixture(), launcher: l, route: 'medium', models: MEDIUM_MODELS, issue: BIG_ISSUE, card: BIG_CARD, proc });
  assert.strictEqual(r.notRun, undefined, r.notRun);
  assert.strictEqual(splitsOf(l).length, 1);
  assert.strictEqual(r.line.givenBack, 'large', JSON.stringify(r.line));
  assert.strictEqual(r.line.givenBackWords, planCheckMod.largeWords('no-split-left', proc, 'plan'));
});

// ---- the merged change's own tests, laid over (mergedTests) ----
const { mergedTestPaths, layOver } = require('../../tools/engine-replay-score/merged-tests');

// A repository whose seed holds `files`; `change` edits it, and the merged diff is what git says that change is.
function mergedFixture(files, change) {
  const fx = fixture({ files });
  gitIn(fx.root, 'branch', '-m', 'work');
  change(fx.root);
  gitIn(fx.root, 'add', '-A');
  gitIn(fx.root, 'commit', '--quiet', '-m', 'merged');
  const diff = execFileSync('git', ['diff', '-M', fx.base, 'HEAD'], { cwd: fx.root, env: gitEnv(fx.root), encoding: 'utf8' });
  return { fx, diff };
}
const put = (root, rel, text) => { fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); fs.writeFileSync(path.join(root, rel), text); };
// a runner that records the command and what the working copy holds at each call
function watching(files, result = () => PASSED) {
  const seen = [];
  const fn = fakeRunner((n) => result(n));
  const run = async (opts) => {
    seen.push({ command: opts.command, files: Object.fromEntries(files.map((f) => [f, fs.existsSync(path.join(opts.workingCopy, f)) ? fs.readFileSync(path.join(opts.workingCopy, f), 'utf8') : null])) });
    return fn(opts);
  };
  run.seen = seen;
  return run;
}
const scoreMerged = (m, runner, extra = {}) => score({ fx: m.fx, runner, mergedFiles: ['tests/a.test.js'], ...extra, deps: { ...(extra.deps || {}) }, diff: m.diff });

test('AC10.1: a merged test file is laid over at its merged bytes and its path is given to the test command', async () => {
  const m = mergedFixture({ 'tests/a.test.js': 'base\n' }, (r) => put(r, 'tests/a.test.js', 'merged\n'));
  const ok = watching(['tests/a.test.js']);
  const { r } = await scoreMerged(m, ok);
  assert.strictEqual(r.notRun, undefined, r.notRun);
  assert.strictEqual(r.line.mergedTests, 'passed');
  assert.strictEqual(ok.seen.length, 2);
  assert.ok(ok.seen[1].command.endsWith(' tests/a.test.js'), ok.seen[1].command);
  assert.strictEqual(ok.seen[1].files['tests/a.test.js'], 'merged\n');
  assert.strictEqual(ok.seen[0].files['tests/a.test.js'], 'base\n');
  const bad = await scoreMerged(m, watching(['tests/a.test.js'], (n) => (n === 1 ? PASSED : FAILED)));
  assert.strictEqual(bad.r.line.mergedTests, 'failed');
});

test('AC10.2: the merged tests never change the pass', async () => {
  const m = mergedFixture({ 'tests/a.test.js': 'base\n' }, (r) => put(r, 'tests/a.test.js', 'merged\n'));
  const { r } = await scoreMerged(m, watching([], (n) => (n === 1 ? PASSED : FAILED)));
  assert.strictEqual(r.line.mergedTests, 'failed');
  assert.strictEqual(r.line.pass, true);
  assert.strictEqual(r.line.failed, undefined);
});

test('AC10.3: no test file in the merged diff is not laid over', async () => {
  const runner = fakeRunner();
  const { r } = await score({ runner, diff: 'diff --git a/src/b.js b/src/b.js\nnew file mode 100644\n--- /dev/null\n+++ b/src/b.js\n@@ -0,0 +1 @@\n+x\n' });
  assert.strictEqual(r.line.mergedTests, 'not laid over: the merged change touches no test file');
  assert.strictEqual(runner.calls.length, 1);
});

test('AC7.1: a deleted and a renamed test file are removed and moved', async () => {
  const body = (s) => `${s}\n`.repeat(8);
  const m = mergedFixture({ 'tests/b.test.js': 'bee\n', 'tests/c.test.js': body('see') }, (r) => {
    fs.rmSync(path.join(r, 'tests/b.test.js'));
    fs.renameSync(path.join(r, 'tests/c.test.js'), path.join(r, 'tests/d.test.js'));
    fs.appendFileSync(path.join(r, 'tests/d.test.js'), 'more\n');
  });
  const run = watching(['tests/b.test.js', 'tests/c.test.js', 'tests/d.test.js']);
  const { r } = await scoreMerged(m, run);
  assert.strictEqual(r.line.mergedTests, 'passed');
  assert.deepStrictEqual(run.seen[1].files, { 'tests/b.test.js': null, 'tests/c.test.js': null, 'tests/d.test.js': body('see') + 'more\n' });
  assert.strictEqual(run.seen[0].files['tests/b.test.js'], 'bee\n', 'the first Test ran on the route tree, before the lay-over');
});

test('a binary test hunk is not laid over', async () => {
  const diff = 'diff --git a/tests/x.test.js b/tests/x.test.js\nindex 1..2 100644\nBinary files a/tests/x.test.js and b/tests/x.test.js differ\n';
  const { r } = await score({ diff });
  assert.strictEqual(r.line.mergedTests, 'not laid over: a binary test file');
});

test('a failure to apply is not laid over, cut to 200 characters and scrubbed', async () => {
  const long = `tests/${'q'.repeat(250)}.test.js`;
  const diff = `diff --git a/${long} b/${long}\n--- a/${long}\n+++ b/${long}\n@@ -1 +1 @@\n-nothing like this\n+x\n`;
  const { r, scratch } = await score({ diff });
  assert.ok(r.line.mergedTests.startsWith('not laid over: '), r.line.mergedTests);
  assert.strictEqual(r.line.mergedTests.slice('not laid over: '.length).length, 200, 'git\'s first line is over 200 characters and is cut to exactly 200');
  assert.ok(!r.line.mergedTests.includes(scratch));
  assert.ok(!r.line.mergedTests.includes('\n'));
});

test('a root that crosses character 200 of a not-laid-over reason leaves no piece of it', async () => {
  const home = `/${'Users'}/someone${'h'.repeat(10)}`;
  const diff = 'diff --git a/tests/a.test.js b/tests/a.test.js\n--- a/tests/a.test.js\n+++ b/tests/a.test.js\n@@ -1 +1 @@\n-a\n+b\n';
  const dir = scratchDir('replay-layover-', { realpath: true });
  const lead = 'x'.repeat(200 - 'not laid over: '.length - 1 - 5); // a root starts 5 characters before character 200 of the whole line, 20 before the reason's 200-character cut
  const git = () => { throw new Error(`${lead} ${home}/deep/file`); };
  const scrub = scrubOf({ replayDir: null, scratch: null, home, root: null });
  const got = await layOver({ item: { diff }, workDir: dir, itemDir: dir, base: 'b', proc: {}, projectCard: {}, git, firstLine: (e) => e.message, scrub });
  assert.ok(got.startsWith('not laid over: '), got);
  assert.ok(!got.includes('Users'), got);
  assert.ok(!got.includes(home.slice(0, 8)), got);
  assert.ok(got.slice('not laid over: '.length).length <= 200);
});

test('a C-quoted test path is laid over like any other', async () => {
  const name = 'tests/sp\u00e9c.test.js';
  const m = mergedFixture({ [name]: 'base\n' }, (r) => put(r, name, 'merged\n'));
  assert.ok(m.diff.includes('"'), 'git quotes the path');
  assert.deepStrictEqual(mergedTestPaths(m.diff).write, [name]);
  const run = watching([name]);
  const { r } = await scoreMerged(m, run);
  assert.strictEqual(r.line.mergedTests, 'passed');
  assert.strictEqual(run.seen[1].files[name], 'merged\n');
});

test('a delete-only diff runs tests.affected, no path appended, on the tree without the deleted file', async () => {
  const m = mergedFixture({ 'tests/b.test.js': 'bee\n' }, (r) => fs.rmSync(path.join(r, 'tests/b.test.js')));
  const run = watching(['tests/b.test.js']);
  const { r } = await scoreMerged(m, run);
  assert.strictEqual(r.line.mergedTests, 'passed');
  assert.strictEqual(run.seen.length, 2);
  assert.strictEqual(run.seen[1].command, run.seen[0].command);
  assert.strictEqual(run.seen[1].files['tests/b.test.js'], null);
  assert.strictEqual(run.seen[0].files['tests/b.test.js'], 'bee\n');
});

test('an empty Build takes no lay-over', async () => {
  const runner = fakeRunner();
  const { r } = await score({ runner, launcher: fakeLauncher({ edit: false }), diff: 'diff --git a/tests/a.test.js b/tests/a.test.js\n--- a/tests/a.test.js\n+++ b/tests/a.test.js\n@@ -1 +1 @@\n-a\n+b\n' });
  assert.strictEqual(r.line.mergedTests, 'not laid over: Build left no change');
  assert.strictEqual(runner.calls.length, 0);
});

test('a test renamed to a non-test path is removed; a file renamed to a test path is written', () => {
  const rename = (a, b) => `diff --git a/${a} b/${b}\nsimilarity index 90%\nrename from ${a}\nrename to ${b}\n`;
  assert.deepStrictEqual(mergedTestPaths(rename('tests/a.test.js', 'tests/helpers/a.js')), { write: [], remove: ['tests/a.test.js'], binary: false });
  assert.deepStrictEqual(mergedTestPaths(rename('src/a.js', 'tests/a.test.js')), { write: ['tests/a.test.js'], remove: [], binary: false });
  assert.deepStrictEqual(mergedTestPaths(rename('tests/a.test.js', 'tests/b.test.js')), { write: ['tests/b.test.js'], remove: ['tests/a.test.js'], binary: false });
  assert.deepStrictEqual(mergedTestPaths(undefined), { write: [], remove: [], binary: false });
});

const WEIGHT = (input) => ({ input, output: 0, cacheWrite: 0, cacheRead: 0 });

const tok = (input) => ({ block: { tokens: { input, output: 0, cacheWrite: 0, cacheRead: 0 } } });
const modelsOf = (implement, read) => ({ implement: { model: implement, effort: 'medium' }, read: { model: read, effort: 'medium' } });
async function scoreWith({ models, weights, launcher }) {
  const fx = fixture();
  const dir = scratchDir('replay-score-scratch-');
  const item = { name: '42', issue: '# Fix a\nChange `src/a.js`.\n', title: 'Fix a', base: fx.base, mergedFiles: ['src/b.js'] };
  const r = await scoreItem({
    item, root: fx.root, scratch: dir, proc: PROC, card: CARD, models,
    scrub: scrubOf({ replayDir: path.join(dir, 'set'), scratch: dir, home: os.homedir(), root: fx.root }),
    deps: { launchWorker: launcher, runTestCommand: fakeRunner(), now: NOW }, weights,
  });
  assert.strictEqual(r.notRun, undefined, r.notRun);
  return r.line.points;
}
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, String(a));

test('points weigh Build under the implement model and Review under the read model', async () => {
  // Build 30 input x 1 + Review 7 input x 10 = 100 (a swapped split would give 307)
  const points = await scoreWith({
    models: modelsOf('claude-sonnet-4-5', 'claude-opus-4-5'), weights: { sonnet: WEIGHT(1e6), opus: WEIGHT(1e7) },
    launcher: fakeLauncher({ build: tok(30), review: tok(7) }),
  });
  near(points, 100);
});

test('points sum Build and Review under one key when both models share a family', async () => {
  const points = await scoreWith({
    models: modelsOf('claude-sonnet-4-5', 'claude-sonnet-4-6'), weights: { sonnet: WEIGHT(2e6) },
    launcher: fakeLauncher({ build: tok(30), review: tok(7) }),
  });
  near(points, 74);
});

test("an empty Build with weights has points from Build's tokens only", async () => {
  // two tries of 30 input each, no Review
  const points = await scoreWith({
    models: modelsOf('claude-sonnet-4-5', 'claude-opus-4-5'), weights: { sonnet: WEIGHT(1e6), opus: WEIGHT(1e7) },
    launcher: fakeLauncher({ edit: false, build: tok(30) }),
  });
  near(points, 60);
});

test('AC12.2: points are null without weights', async () => {
  const { r } = await score({ weights: null });
  assert.strictEqual(r.line.points, null);
});

test('a family weights.json has no entry for adds no points', async () => {
  const { r } = await score({ weights: { sonnet: WEIGHT(1e6) } });
  // MODELS: implement 'sonnet' weighed (Build 10 input), read 'opus' has no entry
  assert.strictEqual(r.line.points, 10);
});
