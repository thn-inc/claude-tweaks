'use strict';
// plugin/bin/lib/engine/sandbox-check.js (#7003): the clone, the Test step run and its verdict, the header and release lines.
// The git is real (a fixture checkout in a scratch dir); the runners are fakes that throw on any input they do not expect, and
// the platform is injected, so nothing here needs macOS or starts a sandbox.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { scratchDir } = require('../../helpers/tmp-dir');
const LIB = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib');
const S = require(path.join(LIB, 'engine', 'sandbox-check'));
const { itemDir } = require(path.join(LIB, 'engine', 'checkpoint'));
const { run } = require(path.join(LIB, 'engine-exec', 'exec'));

const RELEASE = '6.201.0';
const BASELINE = 'npm test -- --full --exclude-from tests/sandbox-refused-suites.txt';
const cardText = ({ install = false } = {}) => [
  'card: 1',
  'engine: on',
  'merge-grants-from: 2026-12-05',
  'tests:',
  '  affected: npm test -- --exclude-from tests/sandbox-refused-suites.txt',
  `  baseline: ${BASELINE}`,
  ...(install ? ['  install: npm ci'] : []),
  '  full: ci',
  'ci:',
  '  workflow: test.yml',
  '  job: test',
  '  starts-on: pull-request',
  'guarded:',
  '  - .claude-tweaks/policy.yml',
  '  - tests/sandbox-refused-suites.txt',
  'screens: []',
  '',
].join('\n');

// A checkout with a card, a policy and one list, committed; origin/HEAD names `branch` (none when null).
function checkout({ card = cardText(), branch = 'main' } = {}) {
  const dir = scratchDir('sbx-src-');
  const home = scratchDir('sbx-home-');
  const env = { PATH: process.env.PATH, HOME: home, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
  const sh = (args, cwd = dir) => {
    const r = run('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.invalid', '-c', 'init.defaultBranch=work', '-c', 'commit.gpgsign=false', ...args], { cwd, env });
    assert.equal(r.code, 0, `git ${args.join(' ')}: ${r.stderr}`);
    return r.stdout.trim();
  };
  sh(['init', '-q']);
  fs.mkdirSync(path.join(dir, '.claude-tweaks'));
  fs.mkdirSync(path.join(dir, 'tests'));
  if (card !== null) fs.writeFileSync(path.join(dir, '.claude-tweaks', 'project-card.yml'), card);
  fs.writeFileSync(path.join(dir, '.claude-tweaks', 'policy.yml'), 'merge-sensitive-paths: .claude-tweaks/policy.yml,tests/sandbox-refused-suites.txt\n');
  fs.writeFileSync(path.join(dir, 'tests', 'sandbox-refused-suites.txt'), 'tests/x.test.js\n');
  fs.writeFileSync(path.join(dir, 'a.txt'), 'committed\n');
  sh(['add', '-A']);
  sh(['commit', '-q', '-m', 'seed']);
  if (branch !== null) {
    sh(['update-ref', `refs/remotes/origin/${branch}`, 'HEAD']);
    sh(['symbolic-ref', 'refs/remotes/origin/HEAD', `refs/remotes/origin/${branch}`]);
  }
  return { dir, home, sh, head: sh(['rev-parse', 'HEAD']) };
}

const unexpected = (what) => async (opts) => { throw new Error(`unexpected ${what} ${opts && opts.command}`); };

// A test runner that accepts only `expect` and answers `result`, after `act(opts)`.
function runner({ expect = BASELINE, result = {}, act } = {}) {
  const calls = [];
  const fn = async (opts) => {
    if (opts.command !== expect) throw new Error(`unexpected ${opts.command}`);
    calls.push(opts);
    const extra = act ? await act(opts) : undefined;
    return { outcome: 'passed', reason: null, code: 0, signal: null, output: '', cut: false, detail: null, ...result, ...extra };
  };
  fn.calls = calls;
  return fn;
}

function world(over = {}, fixture = {}) {
  const w = checkout(fixture);
  const calls = { out: [], roots: [], logs: [], clones: [] };
  const deps = {
    source: w.dir,
    platform: 'darwin',
    env: { PATH: process.env.PATH, HOME: w.home },
    exec: run,
    runTestCommand: runner(),
    runInstallCommand: unexpected('install'),
    openPackages: () => { throw new Error('unexpected openPackages'); },
    runPlainTestCommand: unexpected('rerun'),
    mkdtemp: () => { const dir = scratchDir('sbx-'); calls.roots.push(dir); return dir; },
    writeFile: (file, text) => calls.logs.push({ file, text }),
    stdout: (text) => calls.out.push(text),
    engineVersion: () => RELEASE,
    onClone: (wc) => calls.clones.push(wc),
    ...over,
  };
  const lines = () => calls.out.map((t) => { assert.ok(t.endsWith('\n')); return t.slice(0, -1); });
  return { w, deps, calls, lines };
}
const check = (deps, opts = {}) => S.runSandboxCheck({ lastGreen: null, command: null, log: null, ...opts }, deps);

const PASSED = `engine sandbox (macOS) · engine ${RELEASE} - passed`;
const FAILED = `engine sandbox (macOS) · engine ${RELEASE} - failed`;
const NO_EARLIER = '  main has no earlier green run of this check';

test('AC5.1 AC5.2: all pass and guards hold → exit 0, first line passed, then the release line', async () => {
  const { deps, lines } = world();
  assert.equal(await check(deps), 0);
  assert.deepEqual(lines(), [PASSED, NO_EARLIER]);
  assert.equal(deps.runTestCommand.calls.length, 1);
});

test('AC2.1: --last-green 6.200.0 with engine 6.201.0 prints the release-changed line', async () => {
  const { deps, lines } = world();
  assert.equal(await check(deps, { lastGreen: '6.200.0' }), 0);
  assert.equal(lines()[1], "  main's last green run of this check used engine 6.200.0: the release changed since, and may be the cause");
  const same = world();
  await check(same.deps, { lastGreen: RELEASE });
  assert.equal(same.lines()[1], "  main's last green run of this check used engine 6.201.0, the same release");
});

test('AC2.2: no --last-green prints main has no earlier green run', async () => {
  const { deps, lines } = world();
  await check(deps);
  assert.equal(lines()[1], NO_EARLIER);
  assert.equal(S.releaseLine({ branch: null, lastGreen: null, release: RELEASE }), '  the default branch has no earlier green run of this check');
});

test('AC8.1 AC8.2: --last-green v6.200.0 reads 6.200.0; --last-green main exits 2', async () => {
  assert.deepEqual(S.parseSandboxArgs(['--last-green', 'v6.200.0']), { lastGreen: '6.200.0', command: null, log: null, help: false });
  assert.equal(S.parseSandboxArgs(['--last-green', '6.200.0-rc.1']).lastGreen, '6.200.0-rc.1');
  assert.equal(S.parseSandboxArgs(['--last-green', 'main']), null);
  assert.equal(S.parseSandboxArgs(['--last-green', '6.200']), null);
  assert.equal(S.parseSandboxArgs(['--last-green']), null);
  assert.equal(S.parseSandboxArgs(['--bogus', 'x']), null);
  assert.equal(S.parseSandboxArgs(['constructor', 'x']), null);
  assert.equal(S.parseSandboxArgs(['--help']).help, true);

  const bad = world();
  const out = [];
  assert.equal(await S.runSandboxVerb(['--last-green', 'main'], { stdout: (t) => out.push(t), cwd: () => bad.w.dir }), 2);
  assert.deepEqual(out, [`${S.USAGE_SANDBOX}\n`]);
  assert.equal(S.USAGE_SANDBOX, 'usage: engine sandbox [--last-green <release>] [--command <cmd>] [--log <file>]');

  const good = world();
  const handlers = [];
  let offs = 0;
  const verbDeps = { ...good.deps, source: undefined, cwd: () => good.w.dir, onSignal: (h) => { handlers.push(h); return () => { offs += 1; }; } };
  assert.equal(await S.runSandboxVerb(['--last-green', 'v6.200.0'], verbDeps), 0);
  assert.equal(good.lines()[1], "  main's last green run of this check used engine 6.200.0: the release changed since, and may be the cause");
  assert.equal(handlers.length, 1);
  assert.equal(offs, 1);
});

test('runSandboxVerb: a signal through onSignal interrupts the run as an engine restart, exit 1', async () => {
  let handler = null;
  let offs = 0;
  const signalled = runner({
    act: (opts) => {
      handler('SIGINT');
      assert.equal(opts.signal.aborted, true);
      return { outcome: 'interrupted', reason: opts.signal.reason };
    },
  });
  const { w, deps, lines } = world({ runTestCommand: signalled });
  const verbDeps = { ...deps, cwd: () => w.dir, onSignal: (h) => { handler = h; return () => { offs += 1; }; } };
  assert.equal(await S.runSandboxVerb([], verbDeps), 1);
  assert.deepEqual(lines(), ['engine sandbox: the run was interrupted: engine-restart']);
  assert.equal(offs, 1);
});

test("AC15.1 AC15.2: origin/HEAD at trunk reads trunk's; none reads the default branch's", async () => {
  const trunk = world({}, { branch: 'trunk' });
  await check(trunk.deps, { lastGreen: RELEASE });
  assert.equal(trunk.lines()[1], "  trunk's last green run of this check used engine 6.201.0, the same release");
  const none = world({}, { branch: null });
  await check(none.deps, { lastGreen: RELEASE });
  assert.equal(none.lines()[1], "  the default branch's last green run of this check used engine 6.201.0, the same release");
});

test('AC7.1: a launch-error exits 2 with the could-not-start line and no failing list', async () => {
  const { deps, lines } = world({ runTestCommand: runner({ result: { outcome: 'failed', reason: 'launch-error', code: null, detail: 'sandbox-exec: refused', output: 'not ok 1 - x\n' } }) });
  assert.equal(await check(deps), 2);
  assert.deepEqual(lines(), ['engine sandbox: the test sandbox could not start on this machine: sandbox-exec: refused']);
});

test('AC7.1: a runner throwing SANDBOX_UNAVAILABLE exits 2 the same way', async () => {
  const thrown = async () => { throw Object.assign(new Error('the sandbox is not available'), { code: 'SANDBOX_UNAVAILABLE' }); };
  const { deps, lines } = world({ runTestCommand: thrown });
  assert.equal(await check(deps), 2);
  assert.deepEqual(lines(), ['engine sandbox: the test sandbox could not start on this machine: the test command could not be started: the sandbox is not available']);
});

test("AC19.1: a setup fault exits 2 with the Test step's detail, never a failing list", async () => {
  const packages = (outDir) => {
    const store = path.join(outDir, 'pk', 'store');
    const home = path.join(outDir, 'pk', 'home');
    fs.mkdirSync(store, { recursive: true });
    fs.mkdirSync(home, { recursive: true });
    return { store, home, close: () => null };
  };
  const install = async (opts) => {
    if (opts.command !== 'npm ci') throw new Error(`unexpected ${opts.command}`);
    return { outcome: 'failed', reason: null, code: 1, signal: null, output: 'npm ERR! boom\n', detail: null };
  };
  const inst = world({ runInstallCommand: install, openPackages: packages, runTestCommand: unexpected('test') }, { card: cardText({ install: true }) });
  assert.equal(await check(inst.deps), 2);
  assert.deepEqual(inst.lines(), ['engine sandbox: the tests could not be run: the install command failed (exit 1): npm ERR! boom']);

  const moved = runner({
    act: (opts) => {
      const r = run('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.invalid', 'commit', '-q', '--allow-empty', '-m', 'moved'], { cwd: opts.workingCopy, env: { PATH: process.env.PATH, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' } });
      assert.equal(r.code, 0, r.stderr);
      return { outcome: 'failed', code: 1, output: 'not ok 1 - x\n# fail 1\n' };
    },
  });
  const tm = world({ runTestCommand: moved });
  assert.equal(await check(tm.deps), 2);
  assert.deepEqual(tm.lines(), ['engine sandbox: the tests could not be run: HEAD or the index moved while the test command ran; the committed tree is not what was tested']);
});

test('AC11.1: passed with ℹ fail 3 exits 1 with the passed-but-failing line; passed with # fail 2 exits 1', async () => {
  for (const output of ['ℹ tests 9\nℹ pass 6\nℹ fail 3\n', 'TAP version 13\n# pass 4\n# fail 2\n']) {
    const { deps, lines } = world({ runTestCommand: runner({ result: { output } }) });
    assert.equal(await check(deps), 1);
    assert.deepEqual(lines(), [FAILED, NO_EARLIER, '  the command passed but its output reports failing tests']);
  }
});

test('AC11.2: a passed vitest output holding "fail 3" in another form exits 0', async () => {
  const { deps, lines } = world({ runTestCommand: runner({ result: { output: ' Test Files  2 passed\n      Tests  3 fail | 9 passed\nfail 3\n' } }) });
  assert.equal(await check(deps), 0);
  assert.deepEqual(lines(), [PASSED, NO_EARLIER]);
});

test('AC11.3: failed with no failing line exits 1', async () => {
  const { deps, lines } = world({ runTestCommand: runner({ result: { outcome: 'failed', code: 1, output: 'something broke\n' } }) });
  assert.equal(await check(deps), 1);
  assert.deepEqual(lines().slice(0, 2), [FAILED, NO_EARLIER]);
});

test('AC11.4: interrupted exits 1 with the interrupted line', async () => {
  const { deps, lines } = world({ runTestCommand: runner({ result: { outcome: 'interrupted', reason: 'silence', code: null } }) });
  assert.equal(await check(deps), 1);
  assert.deepEqual(lines(), ['engine sandbox: the run was interrupted: silence']);
});

test('AC18.1: platform linux or win32 exits 2 with the macOS-only line and starts nothing', async () => {
  for (const platform of ['linux', 'win32']) {
    const never = (what) => () => { throw new Error(`${what} was called`); };
    const { deps, lines } = world({
      platform, exec: never('exec'), mkdtemp: never('mkdtemp'), runTestCommand: never('runTestCommand'),
      runInstallCommand: never('runInstallCommand'), openPackages: never('openPackages'), loadProcess: never('loadProcess'),
    });
    assert.equal(await check(deps), 2);
    assert.deepEqual(lines(), ["engine sandbox: the engine's test sandbox exists on macOS only"]);
  }
});

test('AC9.1: an edited tracked file is tested at HEAD and the edit stays in the checkout', async () => {
  let seen = null;
  const { w, deps } = world({ runTestCommand: runner({ act: (opts) => { seen = fs.readFileSync(path.join(opts.workingCopy, 'a.txt'), 'utf8'); } }) });
  fs.writeFileSync(path.join(w.dir, 'a.txt'), 'edited\n');
  assert.equal(await check(deps), 0);
  assert.equal(seen, 'committed\n');
  assert.equal(fs.readFileSync(path.join(w.dir, 'a.txt'), 'utf8'), 'edited\n');
});

test('AC10.1: the working copy is a standalone clone at <item>/work, detached at the checkout HEAD', async () => {
  let inside = null;
  const { w, deps, calls } = world({
    runTestCommand: runner({
      act: (opts) => {
        const env = { PATH: process.env.PATH, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
        inside = {
          gitDir: fs.lstatSync(path.join(opts.workingCopy, '.git')).isDirectory(),
          head: run('git', ['rev-parse', 'HEAD'], { cwd: opts.workingCopy, env }).stdout.trim(),
          branch: run('git', ['symbolic-ref', '-q', 'HEAD'], { cwd: opts.workingCopy, env }).code,
        };
      },
    }),
  });
  assert.equal(await check(deps), 0);
  const opts = deps.runTestCommand.calls[0];
  const item = itemDir(opts.engineDir, 'claude-tweaks', 1000);
  assert.equal(opts.workingCopy, path.join(item, 'work'));
  assert.equal(opts.outDir, path.join(item, 'workers'));
  assert.ok(item.length >= S.ITEM_FOLDER_MIN);
  assert.equal(opts.commandOutput, S.COMMAND_OUTPUT);
  assert.deepEqual(inside, { gitDir: true, head: w.head, branch: 1 });
  assert.deepEqual(calls.clones, [opts.workingCopy]);
});

test('the clone, the HEAD read and the checkout are the three git calls, with --end-of-options', async () => {
  const seen = [];
  const recording = (file, args, opts) => { seen.push({ file, args, cwd: opts.cwd, env: opts.env }); return run(file, args, opts); };
  const { w, deps } = world({ exec: recording });
  assert.equal(await check(deps), 0);
  const wc = deps.runTestCommand.calls[0].workingCopy;
  assert.deepEqual(seen.slice(0, 3).map((c) => c.args), [
    ['clone', '--quiet', '--no-hardlinks', '--end-of-options', w.dir, wc],
    ['rev-parse', '--verify', 'HEAD'],
    ['checkout', '--quiet', '--detach', '--end-of-options', w.head],
  ]);
  assert.deepEqual(seen.slice(1, 3).map((c) => c.cwd), [w.dir, wc]);
  for (const c of seen.slice(0, 3)) {
    assert.equal(c.env.GIT_CONFIG_GLOBAL, '/dev/null');
    assert.equal(c.env.GIT_CONFIG_SYSTEM, '/dev/null');
  }
});

test('AC10.2: engineDirFor pads a short root to ITEM_FOLDER_MIN and leaves a long one', () => {
  assert.equal(S.ITEM_FOLDER_MIN, 71);
  const short = S.engineDirFor('/t');
  assert.equal(short.item.length, 71);
  assert.equal(short.item, itemDir(short.engineDir, 'claude-tweaks', 1000));
  const fixed = itemDir(path.join('x', '.claude-tweaks', 'engine'), 'claude-tweaks', 1000).length - 1;
  const oneShort = S.engineDirFor('x'.repeat(S.ITEM_FOLDER_MIN - fixed - 1));
  assert.equal(oneShort.item.length, 72);
  const long = '/' + 'r'.repeat(99);
  assert.equal(S.engineDirFor(long).engineDir, path.join(long, '.claude-tweaks', 'engine'));
  // the /tmp root the real run uses (22 characters) reaches exactly the engine length
  assert.equal(S.engineDirFor('/private/tmp/etsabcdef').item.length, S.ITEM_FOLDER_MIN);
});

test('AC20.1: tracked, untracked, HEAD and index of the checkout are unchanged after a run', async () => {
  const { w, deps } = world();
  fs.writeFileSync(path.join(w.dir, 'a.txt'), 'edited\n');
  fs.writeFileSync(path.join(w.dir, 'untracked.txt'), 'u\n');
  fs.writeFileSync(path.join(w.dir, 'staged.txt'), 's\n');
  w.sh(['add', 'staged.txt']);
  const snap = () => ({
    status: w.sh(['--no-optional-locks', 'status', '--porcelain']),
    head: w.sh(['rev-parse', 'HEAD']),
    index: fs.readFileSync(path.join(w.dir, '.git', 'index')).toString('hex'),
    files: ['a.txt', 'untracked.txt', 'staged.txt'].map((f) => fs.readFileSync(path.join(w.dir, f), 'utf8')),
  });
  const before = snap();
  assert.equal(await check(deps), 0);
  assert.deepEqual(snap(), before);
});

test('AC20.2: the temp tree is removed on pass, fail and a thrown error', async () => {
  const pass = world();
  assert.equal(await check(pass.deps), 0);
  const fail = world({ runTestCommand: runner({ result: { outcome: 'failed', code: 1 } }) });
  assert.equal(await check(fail.deps), 1);
  const thrown = world({ loadProcess: () => { throw new Error('process data unreadable'); } });
  assert.equal(await check(thrown.deps), 2);
  assert.deepEqual(thrown.lines(), ['engine sandbox: the tests could not be run: process data unreadable']);
  for (const w of [pass, fail, thrown]) {
    assert.equal(w.calls.roots.length, 1);
    assert.equal(fs.existsSync(w.calls.roots[0]), false);
  }
});

test('AC20.3: a failed removal turns a pass into exit 2', async () => {
  const { deps, lines } = world({ rm: () => { throw Object.assign(new Error('busy'), { code: 'EBUSY' }); } });
  assert.equal(await check(deps), 2);
  assert.deepEqual(lines(), [PASSED, NO_EARLIER, 'engine sandbox: the temporary tree could not be removed: EBUSY']);
});

test('AC16.6: a missing card exits 2 even with --command', async () => {
  const missing = world({ runTestCommand: unexpected('test') }, { card: null });
  assert.equal(await check(missing.deps, { command: 'echo hi' }), 2);
  assert.deepEqual(missing.lines(), ['engine sandbox: the project card cannot be read: there is no project card at .claude-tweaks/project-card.yml']);
  const invalid = world({ runTestCommand: unexpected('test') }, { card: 'card: 1\nengine: on\n' });
  assert.equal(await check(invalid.deps, { command: 'echo hi' }), 2);
  assert.match(invalid.lines()[0], /^engine sandbox: the project card cannot be read: it is not valid \(merge-grants-from is required; /);
  assert.equal(invalid.lines().length, 1);
});

test('a dep handed as undefined falls back to its default, as engine.js hands its runners', async () => {
  const { deps, lines } = world({ exec: undefined, onClone: undefined });
  assert.equal(await check(deps), 0);
  assert.deepEqual(lines(), [PASSED, NO_EARLIER]);
});

test('--command replaces the card baseline', async () => {
  const { deps } = world({ runTestCommand: runner({ expect: 'echo hi' }) });
  assert.equal(await check(deps, { command: 'echo hi' }), 0);
  assert.equal(deps.runTestCommand.calls.length, 1);
});

test('--log writes the test output, then every printed line; an unwritable log turns a pass into exit 2', async () => {
  const { deps, calls, lines } = world({ runTestCommand: runner({ result: { output: 'ok 1 - x\n# fail 0' } }) });
  assert.equal(await check(deps, { log: 'out.log' }), 0);
  assert.deepEqual(calls.logs, [{ file: 'out.log', text: `ok 1 - x\n# fail 0\n${PASSED}\n${NO_EARLIER}\n` }]);
  assert.deepEqual(lines(), [PASSED, NO_EARLIER]);

  const unwritable = () => { throw Object.assign(new Error('no dir'), { code: 'ENOENT' }); };
  const passed = world({ writeFile: unwritable });
  assert.equal(await check(passed.deps, { log: 'x.log' }), 2);
  assert.equal(passed.lines().at(-1), 'engine sandbox: the log file could not be written: ENOENT');
  const failed = world({ writeFile: unwritable, runTestCommand: runner({ result: { outcome: 'failed', code: 1 } }) });
  assert.equal(await check(failed.deps, { log: 'x.log' }), 1);
});

test('the edge scrubber prints the clone root as <clone> and home as ~ (given and real form)', async () => {
  const base = scratchDir('sbx-scrub-', { realpath: true });
  const real = (name) => { const p = path.join(base, name); fs.mkdirSync(p); return p; };
  const link = (target, name) => { const p = path.join(base, name); fs.symlinkSync(target, p); return p; };
  const clone = real('clone-real');
  const home = real('home-real');
  const checkout = path.join(home, 'code', 'repo');
  fs.mkdirSync(checkout, { recursive: true });
  const cloneLink = link(clone, 'clone-link');
  const homeLink = link(home, 'home-link');
  const scrub = S.edgeScrubber({ clone: cloneLink, checkout, home: homeLink });
  assert.equal(scrub(`${cloneLink}/w and ${clone}/w`), '<clone>/w and <clone>/w');
  assert.equal(scrub(`${homeLink}/a, ${home}/b.`), '~/a, ~/b.');
  assert.equal(scrub(`at ${checkout}/x and ${home}x`), `at <checkout>/x and ${home}x`);

  // through a run: a detail naming the working copy prints it under <clone>
  const named = runner({ act: (opts) => ({ outcome: 'failed', reason: 'launch-error', detail: `cannot start in ${opts.workingCopy} with ${deps.env.HOME}/cache` }) });
  const { deps, calls, lines } = world({ runTestCommand: named });
  assert.equal(await check(deps), 2);
  const wc = calls.clones[0];
  const root = fs.realpathSync(path.dirname(calls.roots[0])) + path.sep + path.basename(calls.roots[0]);
  assert.ok(wc.startsWith(root));
  // HOME is the injected env's (a scratch dir), not this machine's os.homedir()
  assert.deepEqual(lines(), [`engine sandbox: the test sandbox could not start on this machine: cannot start in <clone>${wc.slice(root.length)} with ~/cache`]);
});

test('a detail runTest cut inside the clone root or the home prints the fragment as its label', async () => {
  // runTest collapses a setup fault's detail to 400 characters (397 and the ... mark) before the edge scrubber sees it
  const padFor = (prefix, root) => `${'x'.repeat(397 - prefix.length - 1 - (root.length - 3))} `;
  const cutInside = (prefix, root) => `${prefix}${padFor(prefix, root)}${root}/work/rest`;
  let root = null;
  const clone = runner({
    act: () => ({ outcome: 'failed', reason: 'launch-error', detail: cutInside('at ', root) }),
  });
  const c = world({ runTestCommand: clone, mkdtemp: () => { const dir = scratchDir('sbx-'); root = fs.realpathSync(dir); return dir; } });
  assert.equal(await check(c.deps), 2);
  assert.deepEqual(c.lines(), [`engine sandbox: the test sandbox could not start on this machine: at ${padFor('at ', root)}<clone>...`]);

  let home = null;
  const homed = runner({ act: () => ({ outcome: 'failed', reason: 'launch-error', detail: cutInside('in ', home) }) });
  const h = world({ runTestCommand: homed });
  home = h.deps.env.HOME;
  assert.equal(await check(h.deps), 2);
  assert.deepEqual(h.lines(), [`engine sandbox: the test sandbox could not start on this machine: in ${padFor('in ', home)}~...`]);
  // a line no earlier step cut keeps a text that merely ends like a root
  assert.equal(S.edgeScrubber({ home })(`see ${home.slice(0, -3)}`), `see ${home.slice(0, -3)}`);
});

test('a cut fragment is labelled only where a path can start', () => {
  const scrub = S.edgeScrubber({ clone: '/nonexistent-7003/etsXYZ' });
  assert.equal(scrub('dir ab/n...'), 'dir ab/n...');
  assert.equal(scrub('log at ./nonex...'), 'log at ./nonex...');
  assert.equal(scrub('log at /nonex...'), 'log at <clone>...');
  assert.equal(scrub('path="/nonex...'), 'path="<clone>...');
  assert.equal(scrub('/nonexistent-7003/e...'), '<clone>...');
  assert.equal(scrub('err >/nonex...'), 'err ><clone>...');
  assert.equal(scrub('file:///nonexistent-7003/et...'), 'file://<clone>...');
  assert.equal(scrub('\x1b[0m/nonexistent-7003/e...'), '\x1b[0m<clone>...');
  assert.equal(scrub('a|/nonex...'), 'a|<clone>...');
  assert.equal(scrub('err [0m/nonexistent-7003/e...'), 'err [0m<clone>...');
  assert.equal(scrub('[1;31m/nonex...'), '[1;31m<clone>...');
});

test('a cut fragment that begins several roots is named by the shortest', () => {
  const scrub = S.edgeScrubber({ checkout: '/nonexistent-7003/user/code/repo', home: '/nonexistent-7003/user' });
  assert.equal(scrub('x /nonexistent-7003/us...'), 'x ~...');
  assert.equal(scrub('x /nonexistent-7003/user/code/re...'), 'x ~/code/re...');
});

test('a passed output with a long run of blank lines before ℹ fail 1 exits 1', async () => {
  const output = `ℹ tests 1\n${'\n'.repeat(200000)}ℹ fail 1\n`;
  const { deps, lines } = world({ runTestCommand: runner({ result: { output } }) });
  assert.equal(await check(deps), 1);
  assert.deepEqual(lines(), [FAILED, NO_EARLIER, '  the command passed but its output reports failing tests']);
});

test("a GH_TOKEN in the caller's env reaches no git call", async () => {
  const seen = [];
  const recording = (file, args, opts) => { if (file === 'git') seen.push(opts.env); return run(file, args, opts); };
  const { w, deps } = world({ exec: recording });
  deps.env = { ...deps.env, GH_TOKEN: 'ghp_secret', GITHUB_TOKEN: 'ghs_secret' };
  assert.equal(await check(deps), 0);
  assert.ok(seen.length >= 4, `only ${seen.length} git calls recorded`);
  for (const env of seen) {
    assert.equal(env.GH_TOKEN, undefined);
    assert.equal(env.GITHUB_TOKEN, undefined);
    assert.equal(env.HOME, w.home);
  }
});

test("the default runners are worker.js's and the default temp root is made under /tmp", () => {
  const worker = require(path.join(LIB, 'engine', 'worker'));
  const d = S.defaultSandboxDeps();
  assert.equal(d.runTestCommand, worker.runTestCommand);
  assert.equal(d.runInstallCommand, worker.runInstallCommand);
  assert.equal(d.openPackages, worker.openPackages);
  assert.equal(d.runPlainTestCommand, worker.runPlainTestCommand);
  assert.equal(d.maxListed, S.MAX_LISTED);
  const dir = d.mkdtemp();
  try {
    assert.match(path.basename(dir), /^ets/);
    // /tmp when it is writable; inside the engine's test sandbox it is not, and the root falls back to os.tmpdir().
    let tmpWritable = false;
    try { fs.rmSync(fs.mkdtempSync('/tmp/ets-probe-'), { recursive: true, force: true }); tmpWritable = true; } catch { /* not writable */ }
    const expected = tmpWritable ? fs.realpathSync('/tmp') : fs.realpathSync(require('node:os').tmpdir());
    if (process.platform !== 'win32') assert.equal(fs.realpathSync(path.dirname(dir)), expected);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the default removal renames the tree aside first, then removes it', () => {
  const parent = scratchDir('sbx-rm-');
  const dir = path.join(parent, 'root');
  fs.mkdirSync(path.join(dir, 'a'), { recursive: true });
  S.defaultSandboxDeps().rm(dir);
  assert.deepEqual(fs.readdirSync(parent), []);
});
