'use strict';
// tools/engine-replay-score.js (#6390). Nothing here starts a worker: scoreItem is injected, `root` is a scratch checkout
// holding copies of the scored files, and `homeDir` is a scratch directory, so the repository's own plugin/engine/ is
// never written.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const path = require('node:path');
const { scratchDir } = require('../helpers/tmp-dir');
const { chmodDenialSkip } = require('../helpers/root');
const { readText } = require('../helpers/read-skill');
const { execFileSync } = require('node:child_process');
const { run } = require('../../tools/engine-replay-score');
const { renderBlock } = require('../../tools/engine-replay-score/block');
const { scoreItem } = require('../../tools/engine-replay-score/score-item');
const { checkStamp, STAMP_PATH } = require('../../tools/engine-replay-score/stamp');
const { readStamps, readBar } = require('../../plugin/bin/lib/engine/stamps');
const { PROBED_PLATFORMS } = require('../../plugin/bin/lib/engine/sandbox');

const REPO = path.join(__dirname, '..', '..');
const SHA = 'a'.repeat(40);
const KEYS = ['item', 'testsFirstTime', 'filesChanged', 'filesBesideMerged', 'tokens', 'findings', 'route', 'pass', 'ceilings', 'trips', 'testsLastTime', 'mergedTests', 'points'];
const lineOf = (item) => ({ item, testsFirstTime: true, filesChanged: ['x.js'], filesBesideMerged: [], tokens: { input: 1 }, findings: [], route: 'small', pass: true, ceilings: 0, trips: 0, testsLastTime: true, mergedTests: 'passed', points: 1 });

function copyTree(from, to) {
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.cpSync(from, to, { recursive: true });
}

function checkout() {
  const root = scratchDir('replay-cli-root-', { realpath: true });
  copyTree(path.join(REPO, 'plugin', 'engine', 'process.json'), path.join(root, 'plugin', 'engine', 'process.json'));
  copyTree(path.join(REPO, 'plugin', 'engine', 'bar.json'), path.join(root, 'plugin', 'engine', 'bar.json'));
  copyTree(path.join(REPO, 'plugin', 'engine', 'briefs'), path.join(root, 'plugin', 'engine', 'briefs'));
  copyTree(path.join(REPO, 'docs', 'workers'), path.join(root, 'docs', 'workers'));
  copyTree(path.join(REPO, '.claude-tweaks', 'project-card.yml'), path.join(root, '.claude-tweaks', 'project-card.yml'));
  copyTree(path.join(REPO, '.claude-tweaks', 'policy.yml'), path.join(root, '.claude-tweaks', 'policy.yml'));
  return root;
}

function replaySet(names, { skipBase = [], sizes = {} } = {}) {
  const dir = scratchDir('replay-cli-set-', { realpath: true });
  for (const n of names) {
    const d = path.join(dir, String(n));
    fs.mkdirSync(d);
    fs.writeFileSync(path.join(d, 'issue.md'), `# Item ${n}\nbody\n`);
    if (sizes[n] !== undefined) fs.writeFileSync(path.join(d, 'size'), `${sizes[n]}\n`);
    if (!skipBase.includes(n)) fs.writeFileSync(path.join(d, 'base'), `${SHA}\n`);
    fs.writeFileSync(path.join(d, 'merged.diff'), 'diff --git a/x.js b/x.js\n--- a/x.js\n+++ b/x.js\n');
  }
  return dir;
}

function setup(over = {}) {
  const out = [];
  const err = [];
  const signals = new EventEmitter();
  const root = checkout();
  const homeDir = scratchDir('replay-cli-home-', { realpath: true });
  const engineDir = scratchDir('replay-cli-engine-', { realpath: true });
  const deps = {
    engineDir: () => engineDir,
    stdout: (s) => out.push(s), stderr: (s) => err.push(s), platform: PROBED_PLATFORMS[0], homeDir,
    now: () => new Date('2026-12-02T10:00:00Z'), signals, root,
    scoreItem: async ({ item }) => ({ line: lineOf(item.name) }), ...over,
  };
  return { deps, out, err, root, homeDir, signals };
}
const stamped = (root) => fs.existsSync(path.join(root, STAMP_PATH));

test('AC1.1: one JSON line per item, in order, with the line keys', async () => {
  const s = setup();
  const code = await run([replaySet([2, 10])], s.deps);
  assert.equal(code, 0);
  assert.equal(s.out.length, 2);
  const lines = s.out.map((l) => JSON.parse(l));
  assert.deepEqual(lines.map((l) => l.item), ['2', '10']);
  for (const l of lines) assert.deepEqual(Object.keys(l), KEYS);
});

test('AC4.1: an item that cannot run is reported with its reason and the exit is 1', async () => {
  const reason = 'the Review worker gave no usable reply in 2 tries (no reply)';
  const s = setup({ scoreItem: async ({ item }) => (item.name === '2' ? { notRun: reason } : { line: lineOf(item.name) }) });
  const code = await run([replaySet([1, 2, 3])], s.deps);
  assert.equal(code, 1);
  assert.equal(s.out.length, 3);
  assert.equal(s.out[1], JSON.stringify({ item: '2', notRun: reason }));
  assert.equal(JSON.parse(s.out[2]).item, '3');
  assert.ok(!stamped(s.root));
  assert.match(s.err.join('\n'), /scored 2 of 3 items; 1 could not run; no stamp written/);
});

test('AC4.1: an item folder missing its base is reported from the reader, not skipped', async () => {
  const s = setup({ scoreItem: async ({ item }) => { assert.notEqual(item.name, '5'); return { line: lineOf(item.name) }; } });
  const code = await run([replaySet([4, 5], { skipBase: [5] })], s.deps);
  assert.equal(code, 1);
  const lines = s.out.map((l) => JSON.parse(l));
  assert.match(lines.find((l) => l.item === '5').notRun, /base is missing/);
  assert.ok(!stamped(s.root));
});

test('a policy file that is there but cannot be read stops the run instead of scoring on the default models', async () => {
  let scored = 0;
  const s = setup({ scoreItem: async ({ item }) => { scored += 1; return { line: lineOf(item.name) }; } });
  const policy = path.join(s.root, '.claude-tweaks', 'policy.yml');
  fs.rmSync(policy);
  fs.mkdirSync(policy);
  assert.equal(await run([replaySet([1])], s.deps), 1);
  assert.equal(scored, 0);
  assert.ok(!stamped(s.root));
  assert.match(s.err.join('\n'), /the process data, policy or project card cannot be read/);
});

test('no policy file scores on the default models', async () => {
  const s = setup();
  fs.rmSync(path.join(s.root, '.claude-tweaks', 'policy.yml'));
  assert.equal(await run([replaySet([1])], s.deps), 0);
});

test('AC2.1: a run in which every item ran writes the stamp', async () => {
  const s = setup();
  const code = await run([replaySet([1, 2, 3])], s.deps);
  assert.equal(code, 0);
  assert.ok(checkStamp(s.root).ok);
  assert.match(s.err.join('\n'), /scored 3 of 3 items; stamp written to plugin\/engine\/scored\.json/);
});

test('AC3.1: nothing printed names the replay set, the scratch directory or the home directory', async () => {
  const s = setup();
  const set = replaySet([1, 2]);
  s.deps.scoreItem = async ({ item, scratch }) => (item.name === '1'
    ? { notRun: `failed in ${set}/1/base and ${scratch}/items and ${s.homeDir}/x and ${s.root}/plugin` }
    : { line: { ...lineOf('2'), findings: [`see ${set}/2/issue.md`] } });
  const code = await run([set], s.deps);
  assert.equal(code, 1);
  const all = [...s.out, ...s.err].join('\n');
  for (const secret of [set, s.homeDir, s.root]) assert.ok(!all.includes(secret), 'printed a local path');
  assert.match(all, /<replay set>/);
});

test('AC3.1: a failure of the reader names no path either', async () => {
  const s = setup();
  assert.equal(await run([path.join(s.homeDir, 'no-such-set')], s.deps), 1);
  const all = [...s.out, ...s.err].join('\n');
  assert.ok(!all.includes(s.homeDir));
  assert.match(all, /the replay set cannot be read/);
});

test('AC3.1: the harness, the stamp module and the tests hold no absolute path', () => {
  const ABSOLUTE = /(^|[\s"'`(])(\/Users\/|\/home\/|[A-Za-z]:\\)/m;
  assert.ok(ABSOLUTE.test('"' + '/' + 'Users/someone/replay"'));
  const files = [path.join(REPO, 'tools', 'engine-replay-score.js')];
  for (const dir of ['tools/engine-replay-score', 'tests/engine-replay-score']) {
    for (const f of fs.readdirSync(path.join(REPO, dir))) files.push(path.join(REPO, dir, f));
  }
  assert.ok(files.length >= 5);
  for (const f of files) {
    const text = readText(f);
    assert.ok(!ABSOLUTE.test(text), `${path.basename(f)} holds an absolute path`);
  }
});

test('a scored file edited during the run writes no stamp, exits 1 and says so', async () => {
  const s = setup();
  s.deps.scoreItem = async ({ item }) => {
    fs.appendFileSync(path.join(s.root, 'plugin', 'engine', 'briefs', 'review.md'), 'an edit during the run\n');
    return { line: lineOf(item.name) };
  };
  assert.equal(await run([replaySet([1])], s.deps), 1);
  assert.ok(!stamped(s.root));
  assert.ok(s.err.includes('engine-replay-score.js: the scored files changed during the run; no stamp written'));
});

test("an item's clone is taken away once its result is printed, before the next item starts", async () => {
  const s = setup();
  const seen = [];
  s.deps.scoreItem = async ({ item, scratch }) => {
    const items = path.join(scratch, 'items');
    seen.push(fs.existsSync(items) ? fs.readdirSync(items) : []);
    fs.mkdirSync(path.join(items, `replay-${item.name}`), { recursive: true });
    fs.writeFileSync(path.join(items, `replay-${item.name}`, 'marker'), 'x');
    return { line: lineOf(item.name) };
  };
  assert.equal(await run([replaySet([1, 2])], s.deps), 0);
  assert.deepEqual(seen, [[], []]);
});

test("a failed take-away of an item's clone prints one scrubbed line and keeps the result", async () => {
  const s = setup();
  s.deps.scoreItem = async ({ item, scratch }) => {
    fs.mkdirSync(path.join(scratch, 'items', `replay-${item.name}`), { recursive: true });
    return { line: lineOf(item.name) };
  };
  let n = 0;
  s.deps.rename = (from, to) => { n += 1; if (n === 1) throw new Error(`no ${from}`); fs.renameSync(from, to); };
  assert.equal(await run([replaySet([1])], s.deps), 0);
  assert.equal(JSON.parse(s.out[0]).item, '1');
  assert.ok(s.err.some((l) => /could not be taken away/.test(l)));
  assert.ok(![...s.err, ...s.out].join('\n').includes(s.homeDir));
});

test('AC4.1: a scoreItem that throws is reported and the next item still runs', async () => {
  const s = setup({ scoreItem: async ({ item }) => { if (item.name === '1') throw new Error('boom\nsecond line'); return { line: lineOf(item.name) }; } });
  const code = await run([replaySet([1, 2])], s.deps);
  assert.equal(code, 1);
  assert.equal(s.out[0], '{"item":"1","notRun":"the harness failed on this item: boom"}');
  assert.equal(JSON.parse(s.out[1]).item, '2');
  assert.ok(!stamped(s.root));
});

const USAGE = 'usage: node tools/engine-replay-score.js <replay set> [--route <name>] [--items small|medium] [--wider]';

test('usage: no argument is exit 2, --help is exit 0, a flag or a second argument is exit 2', async () => {
  const s = setup();
  assert.equal(await run([], s.deps), 2);
  assert.equal(s.err[0], USAGE);
  assert.equal(await run(['--help'], s.deps), 0);
  assert.match(s.out[0], /^usage: /);
  assert.equal(await run(['-x'], s.deps), 2);
  assert.equal(await run(['a', 'b'], s.deps), 2);
});

test('a platform outside the probed ones is refused with exit 1', async () => {
  const s = setup({ platform: 'plan9' });
  assert.equal(await run([replaySet([1])], s.deps), 1);
  assert.deepEqual(s.err, ['engine-replay-score.js: the sandbox is not available on this platform']);
});

test('a bad route is exit 2 before the platform check', async () => {
  const s = setup({ platform: 'plan9' });
  assert.equal(await run([replaySet([1]), '--route', 'large', '--items', 'small'], s.deps), 2);
  assert.deepEqual(s.err, ['no route large in the process data']);
});

test('an empty replay set is exit 1 with no stamp', async () => {
  const s = setup();
  assert.equal(await run([replaySet([])], s.deps), 1);
  assert.ok(!stamped(s.root));
  assert.equal(s.out.length, 0);
});

test('a replay set with no item of the selected size is exit 2 with no block and no stamp', async () => {
  const s = setup();
  assert.equal(await run([replaySet([1, 2], { sizes: { 1: 'medium', 2: 'medium' } })], s.deps), 2);
  assert.deepEqual(s.err, ['the replay set holds no small item']);
  assert.ok(!stamped(s.root));
  assert.equal(s.out.length, 0);
  const t = setup();
  assert.equal(await run([replaySet([1, 2]), '--items', 'medium'], t.deps), 2);
  assert.deepEqual(t.err, ['the replay set holds no medium item']);
  assert.ok(!stamped(t.root));
});

test('a signal stops the run with no stamp', async () => {
  const s = setup();
  s.deps.scoreItem = async ({ item }) => { s.signals.emit('SIGINT'); return { line: lineOf(item.name) }; };
  assert.equal(await run([replaySet([1, 2])], s.deps), 1);
  assert.ok(!stamped(s.root));
  assert.equal(s.out.length, 0);
  assert.equal(s.signals.listenerCount('SIGINT'), 0);
});

test('the throwaway directory is removed, and a failed rename leaves it and says so', async () => {
  const s = setup();
  await run([replaySet([1])], s.deps);
  assert.deepEqual(fs.readdirSync(s.homeDir), []);
  const t = setup({ rename: () => { throw new Error('nope'); } });
  await run([replaySet([1])], t.deps);
  assert.match(t.err.join('\n'), /could not be taken away/);
});

test('a signal during the only item prints nothing for it, removes the throwaway and writes no stamp', async () => {
  const s = setup();
  s.deps.scoreItem = async ({ item }) => { s.signals.emit('SIGINT'); return { line: lineOf(item.name) }; };
  assert.equal(await run([replaySet([1])], s.deps), 1);
  assert.ok(!stamped(s.root));
  assert.equal(s.out.length, 0);
  assert.ok(s.err.some((l) => l.endsWith('stopped by a signal; no stamp written')));
  assert.deepEqual(fs.readdirSync(s.homeDir), []);
});

test('a result with notRun counts as not run even when it also has a line', async () => {
  const s = setup({ scoreItem: async ({ item }) => ({ line: lineOf(item.name), notRun: 'the Review worker gave no usable reply' }) });
  assert.equal(await run([replaySet([1])], s.deps), 1);
  assert.equal(s.out[0], '{"item":"1","notRun":"the Review worker gave no usable reply"}');
  assert.ok(!stamped(s.root));
});

test("an item whose Build ended with no change is scored, counts as run, and the stamp is written (the real harness, a fake worker)", async () => {
  const s = setup();
  // the scratch checkout as a repository, its one commit the item's base
  const env = {
    PATH: process.env.PATH, HOME: s.root, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1',
    GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@example.invalid', GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@example.invalid',
  };
  const git = (...args) => execFileSync('git', ['-c', 'init.defaultBranch=main', '-c', 'commit.gpgsign=false', ...args], { cwd: s.root, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  git('init', '--quiet');
  git('add', '-A');
  git('commit', '--quiet', '-m', 'seed');
  const base = git('rev-parse', 'HEAD');
  const set = scratchDir('replay-cli-set-', { realpath: true });
  fs.mkdirSync(path.join(set, '7'));
  fs.writeFileSync(path.join(set, '7', 'issue.md'), '# Item 7\nbody\n');
  fs.writeFileSync(path.join(set, '7', 'base'), `${base}\n`);
  fs.writeFileSync(path.join(set, '7', 'merged.diff'), 'diff --git a/x.js b/x.js\n--- a/x.js\n+++ b/x.js\n');
  // a Build worker that ends its turn with a done card and changes nothing; no Review or test may start
  const launches = [];
  const launchWorker = async (opts) => {
    launches.push(opts.name);
    const outputFile = path.join(opts.outDir, `${opts.name}.out.jsonl`);
    fs.writeFileSync(path.join(opts.workingCopy, 'HANDOFF-CARD.txt'), 'CARD 1\nItem: #7 Item 7\nDid: nothing\nChanged: none\nDecided: none\nFor the next step: none\nOpen: none\nSTATUS: done\n');
    fs.writeFileSync(outputFile, `${JSON.stringify({ type: 'result', result: 'done' })}\n`);
    return { outcome: 'ended', reason: null, detail: null, block: { tokens: { input: 5, output: 1, cacheWrite: 0, cacheRead: 2 } }, outputFile, tallyFile: path.join(opts.outDir, `${opts.name}.tally.json`) };
  };
  const runTestCommand = async () => { throw new Error('nothing is tested on an empty Build'); };
  s.deps.scoreItem = (args) => scoreItem({ ...args, deps: { launchWorker, runTestCommand, now: () => new Date('2026-12-02T10:00:00Z') } });
  const code = await run([set], s.deps);
  assert.deepEqual(s.out.map((l) => JSON.parse(l)), [{
    item: '7', testsFirstTime: false, filesChanged: [], filesBesideMerged: [], tokens: { input: 10, output: 2, cacheWrite: 0, cacheRead: 4 },
    findings: null, held: 'no usable end in 2 tries (a done card and no change)', route: 'small', pass: false,
    failed: 'held: no usable end in 2 tries (a done card and no change)', ceilings: 0, trips: 0, testsLastTime: false, mergedTests: 'not laid over: Build left no change', points: null,
  }]);
  assert.deepEqual(launches, ['build-7-1', 'build-7-2']);
  assert.equal(code, 0, s.err.join('\n'));
  assert.ok(checkStamp(s.root).ok);
  assert.match(s.err.join('\n'), /scored 1 of 1 items; stamp written to plugin\/engine\/scored\.json/);
});

test('a stamp that cannot be written is exit 1 with its kind and no path', chmodDenialSkip('mode bits are not honored here'), async () => {
  const s = setup();
  // Every scored file reads fine at both snapshots; only the write of plugin/engine/scored.json is denied.
  const dir = path.join(s.root, 'plugin', 'engine');
  fs.chmodSync(dir, 0o555);
  try {
    assert.equal(await run([replaySet([1])], s.deps), 1);
  } finally {
    fs.chmodSync(dir, 0o755);
  }
  const all = [...s.out, ...s.err].join('\n');
  assert.match(all, /engine-replay-score\.js: the stamp could not be written \(EACCES\)/);
  assert.ok(!all.includes(s.root));
});

const UNREADABLE = /engine-replay-score\.js: the scored files could not be read \(EACCES\); no stamp written/;

test('a scored file unreadable at the start stops the run before any item and writes no stamp', chmodDenialSkip('mode bits are not honored here'), async () => {
  const s = setup();
  const file = path.join(s.root, 'docs', 'workers', 'hooks.md');
  let scored = 0;
  s.deps.scoreItem = async ({ item }) => {
    scored += 1;
    return { line: lineOf(item.name) };
  };
  fs.chmodSync(file, 0o000);
  try {
    assert.equal(await run([replaySet([1])], s.deps), 1);
  } finally {
    fs.chmodSync(file, 0o644);
  }
  assert.equal(scored, 0);
  assert.ok(!stamped(s.root));
  const all = [...s.out, ...s.err].join('\n');
  assert.match(all, UNREADABLE);
  assert.ok(!all.includes(s.root));
});

test('a scored file that becomes unreadable by the end of the run writes no stamp', chmodDenialSkip('mode bits are not honored here'), async () => {
  const s = setup();
  const file = path.join(s.root, 'docs', 'workers', 'hooks.md');
  s.deps.scoreItem = async ({ item }) => { fs.chmodSync(file, 0o000); return { line: lineOf(item.name) }; };
  try {
    assert.equal(await run([replaySet([1])], s.deps), 1);
  } finally {
    fs.chmodSync(file, 0o644);
  }
  assert.ok(!stamped(s.root));
  assert.match(s.err.join('\n'), UNREADABLE);
});

test('AC13.1: every stdout line parses and starts with {"item":', async () => {
  const s = setup();
  await run([replaySet([1, 2], { sizes: { 2: 'large' } })], s.deps);
  assert.ok(s.out.length > 0);
  for (const l of s.out) { JSON.parse(l); assert.ok(l.startsWith('{"item":')); }
});

test('usage names --wider, and --wider reaches scoreItem as wider: true, once only (#7016)', async () => {
  const s = setup();
  assert.equal(await run(['--help'], s.deps), 0);
  assert.ok(s.out[0].includes('[--wider]'));
  const seen = [];
  const t = setup({ scoreItem: async (a) => { seen.push(a.wider); return { line: lineOf(a.item.name) }; } });
  assert.equal(await run([replaySet([1]), '--wider'], t.deps), 0);
  assert.equal(await run([replaySet([1])], t.deps), 0);
  assert.deepEqual(seen, [true, false]);
  assert.ok(stamped(t.root), 'the default route and items write the stamp with --wider too');
  const u = setup();
  assert.equal(await run([replaySet([1]), '--wider', '--wider'], u.deps), 2);
  assert.deepEqual(u.err, [USAGE]);
});

test('a warning from scoreItem reaches stderr through the path scrubber (#7016)', async () => {
  const s = setup();
  const set = replaySet([1]);
  s.deps.scoreItem = async ({ item, deps }) => { deps.warn(`item ${item.name}: skipped under ${set}`); return { line: lineOf(item.name) }; };
  assert.equal(await run([set], s.deps), 0);
  assert.ok(s.err.some((l) => l.startsWith('item 1: skipped under <replay set>')), s.err.join('|'));
});

test('usage: --route twice, --route with no value, or an unknown flag is exit 2 with the usage line', async () => {
  const s = setup();
  const set = replaySet([1]);
  for (const argv of [[set, '--route', 'small', '--route', 'small'], [set, '--route'], [set, '--items'], [set, '--items', 'small', '--items', 'small'], [set, '--bogus']]) {
    s.err.length = 0;
    assert.equal(await run(argv, s.deps), 2, argv.join(' '));
    assert.deepEqual(s.err, [USAGE]);
  }
});

test("AC11.1: --route large with today's process data is exit 2", async () => {
  let scored = 0;
  const s = setup({ scoreItem: async () => { scored += 1; return { notRun: 'x' }; } });
  assert.equal(await run([replaySet([1]), '--route', 'large', '--items', 'small'], s.deps), 2);
  assert.deepEqual(s.err, ['no route large in the process data']);
  assert.equal(scored, 0);
  assert.deepEqual(fs.readdirSync(s.homeDir), []);
});

function withRoutes(root, routes) {
  const file = path.join(root, 'plugin', 'engine', 'process.json');
  const proc = JSON.parse(fs.readFileSync(file, 'utf8'));
  proc.routes = { ...proc.routes, ...routes };
  fs.writeFileSync(file, JSON.stringify(proc));
}

test('a route naming a station the harness cannot replay is exit 2', async () => {
  const s = setup();
  withRoutes(s.root, { medium: ['schedule', 'bake', 'build', 'test', 'review', 'merge', 'accept'] });
  assert.equal(await run([replaySet([1]), '--route', 'medium'], s.deps), 2);
  assert.deepEqual(s.err, ['the harness cannot replay the station bake of the route medium yet']);
});

test('AC17: --route medium is not refused at the plan station, and scoreItem gets the models of the medium route, write among them', async () => {
  const seen = [];
  const s = setup({ scoreItem: async ({ item, models, route }) => { seen.push({ models, route }); return { line: lineOf(item.name) }; } });
  assert.equal(await run([replaySet([1], { sizes: { 1: 'medium' } }), '--route', 'medium'], s.deps), 0);
  assert.equal(seen.length, 1);
  assert.equal(seen[0].route, 'medium');
  assert.ok(Object.hasOwn(seen[0].models, 'write'));
  assert.ok(Object.hasOwn(seen[0].models, 'implement'), 'Build still runs on implement');
  assert.equal(typeof seen[0].models.write.model, 'string');
});

test('a small run hands scoreItem models without a write tier', async () => {
  const seen = [];
  const s = setup({ scoreItem: async ({ item, models }) => { seen.push(models); return { line: lineOf(item.name) }; } });
  assert.equal(await run([replaySet([1])], s.deps), 0);
  assert.ok(!Object.hasOwn(seen[0], 'write'));
});

test('AC11.2: --route small --items medium scores only the medium folders', async () => {
  const seen = [];
  const s = setup({ scoreItem: async ({ item, route }) => { seen.push([item.size, route]); return { line: lineOf(item.name) }; } });
  const code = await run([replaySet([1, 2, 3], { sizes: { 2: 'medium', 3: 'medium' } }), '--route', 'small', '--items', 'medium'], s.deps);
  assert.equal(code, 0);
  assert.deepEqual(seen, [['medium', 'small'], ['medium', 'small']]);
  assert.deepEqual(s.out.map((l) => JSON.parse(l).item), ['2', '3']);
});

test('AC11.3: --items large is exit 2', async () => {
  const s = setup();
  assert.equal(await run([replaySet([1]), '--items', 'large'], s.deps), 2);
  assert.deepEqual(s.err, [USAGE]);
});

test('AC14.1: no flag behaves as today and writes the stamp when every item ran', async () => {
  const s = setup();
  assert.equal(await run([replaySet([1, 2])], s.deps), 0);
  assert.ok(stamped(s.root));
  assert.equal(s.err[s.err.length - 1], 'scored 2 of 2 items; stamp written to plugin/engine/scored.json');
});

const stampOf = (root) => JSON.parse(fs.readFileSync(path.join(root, STAMP_PATH), 'utf8'));
const REFUSAL = 'The medium route has had its 3 scored attempts and met its bar in neither. Medium items stay with the session lane in this order.';
const mrun = (passes) => ({ date: '2026-12-12', items: 'medium', of: 12, passes, points: 6.1 });
const under = (attempt, hash) => ({ hash: hash.repeat(64), scored: [], files: {}, runs: [mrun(10), mrun(8)], attempt, against: { route: 'small', hash: 'a'.repeat(64), passes: 3 } });
const MEDIUM = ['schedule', 'build', 'test', 'review', 'merge', 'accept'];
function seedStamp(root, stamp) {
  fs.writeFileSync(path.join(root, STAMP_PATH), `${JSON.stringify({ note: 'n', v: 2, ...stamp }, null, 2)}\n`);
  return fs.readFileSync(path.join(root, STAMP_PATH));
}

test('AC16.1: the refusal of a fourth attempt happens before the fake scoreItem is called once', async () => {
  let scored = 0;
  const s = setup({ scoreItem: async ({ item }) => { scored += 1; return { line: lineOf(item.name) }; } });
  withRoutes(s.root, { medium: MEDIUM });
  const before = seedStamp(s.root, { routes: {}, history: { medium: [under(1, 'c'), under(2, 'd'), under(3, 'e')] } });
  assert.equal(await run([replaySet([1], { sizes: { 1: 'medium' } }), '--route', 'medium'], s.deps), 1);
  assert.equal(scored, 0);
  assert.ok(s.err.includes(REFUSAL));
  assert.ok(fs.readFileSync(path.join(s.root, STAMP_PATH)).equals(before));
  assert.deepEqual(fs.readdirSync(s.homeDir), []);
  assert.equal(s.out.length, 0);
});

test('AC16.2: the real fourth attempt is refused before scoring', async () => {
  let scored = 0;
  const s = setup({ scoreItem: async ({ item }) => { scored += 1; return { line: lineOf(item.name) }; } });
  withRoutes(s.root, { medium: MEDIUM });
  const before = seedStamp(s.root, { routes: { medium: under(3, 'e') }, history: { medium: [under(1, 'c'), under(2, 'd')] } });
  assert.equal(await run([replaySet([1], { sizes: { 1: 'medium' } }), '--route', 'medium'], s.deps), 1);
  assert.equal(scored, 0);
  assert.ok(s.err.includes(REFUSAL));
  assert.ok(fs.readFileSync(path.join(s.root, STAMP_PATH)).equals(before));
});

test('AC4.2: a third attempt is scored, not refused', async () => {
  let scored = 0;
  const s = setup({ scoreItem: async ({ item }) => { scored += 1; return { line: lineOf(item.name) }; } });
  withRoutes(s.root, { medium: MEDIUM });
  seedStamp(s.root, { routes: { medium: under(2, 'd') }, history: { medium: [under(1, 'c')] } });
  assert.equal(await run([replaySet([1], { sizes: { 1: 'medium' } }), '--route', 'medium'], s.deps), 0);
  assert.equal(scored, 1);
  assert.ok(!s.err.includes(REFUSAL));
  assert.equal(stampOf(s.root).routes.medium.attempt, 3);
});

test('a medium run on the files of the current entry is not refused and adds a run', async () => {
  const s = setup();
  withRoutes(s.root, { medium: MEDIUM });
  const set = replaySet([1], { sizes: { 1: 'medium' } });
  assert.equal(await run([set, '--route', 'medium'], s.deps), 0);
  assert.equal(await run([set, '--route', 'medium'], s.deps), 0);
  const entry = stampOf(s.root).routes.medium;
  assert.equal(entry.runs.length, 2);
  assert.equal(entry.attempt, 1);
});

test('a bar.json that does not parse stops the run before scoring', async () => {
  let scored = 0;
  const s = setup({ scoreItem: async ({ item }) => { scored += 1; return { line: lineOf(item.name) }; } });
  fs.writeFileSync(path.join(s.root, 'plugin', 'engine', 'bar.json'), '{ not json');
  const before = seedStamp(s.root, { routes: {}, history: {} });
  assert.equal(await run([replaySet([1])], s.deps), 1);
  assert.equal(scored, 0);
  assert.deepEqual(s.err, ['engine-replay-score.js: plugin/engine/bar.json cannot be read; no stamp written']);
  assert.ok(fs.readFileSync(path.join(s.root, STAMP_PATH)).equals(before));
});

test('a stamp file that does not parse stops the run before scoring', async () => {
  let scored = 0;
  const s = setup({ scoreItem: async ({ item }) => { scored += 1; return { line: lineOf(item.name) }; } });
  fs.writeFileSync(path.join(s.root, STAMP_PATH), '{ not json');
  assert.equal(await run([replaySet([1])], s.deps), 1);
  assert.equal(scored, 0);
  assert.deepEqual(s.err, ['engine-replay-score.js: plugin/engine/scored.json cannot be read; no stamp written. Restore it from git (git checkout -- plugin/engine/scored.json), then score.']);
  assert.equal(fs.readFileSync(path.join(s.root, STAMP_PATH), 'utf8'), '{ not json');
});

test('--route small --items medium keeps the run in the small route\'s entry', async () => {
  const s = setup();
  assert.equal(await run([replaySet([1], { sizes: { 1: 'medium' } }), '--items', 'medium'], s.deps), 0);
  assert.equal(stampOf(s.root).routes.small.runs[0].items, 'medium');
});

test('a default run writes a v2 stamp with one small run', async () => {
  const s = setup();
  assert.equal(await run([replaySet([1, 2, 3])], s.deps), 0);
  assert.ok(checkStamp(s.root).ok);
  const stamp = stampOf(s.root);
  assert.equal(stamp.v, 2);
  assert.equal(stamp.routes.small.runs.length, 1);
  assert.equal(stamp.routes.small.runs[0].of, 3);
  assert.equal(stamp.routes.small.runs[0].passes, 3);
  assert.equal(stamp.routes.small.runs[0].date, '2026-12-02');
});

test('a second default run on unchanged files keeps two runs', async () => {
  const s = setup();
  const set = replaySet([1, 2, 3]);
  assert.equal(await run([set], s.deps), 0);
  assert.equal(await run([set], s.deps), 0);
  const stamp = stampOf(s.root);
  assert.equal(stamp.routes.small.runs.length, 2);
  assert.deepEqual(stamp.history.small, []);
});

test('a stamp file that stops parsing during the run writes nothing, exits 1 and prints the block without stamp lines', async () => {
  const s = setup();
  s.deps.scoreItem = async ({ item }) => { fs.writeFileSync(path.join(s.root, STAMP_PATH), '{ not json'); return { line: lineOf(item.name) }; };
  assert.equal(await run([replaySet([1])], s.deps), 1);
  assert.equal(fs.readFileSync(path.join(s.root, STAMP_PATH), 'utf8'), '{ not json');
  assert.ok(s.err.includes('engine-replay-score.js: plugin/engine/scored.json cannot be read; no stamp written. Restore it from git (git checkout -- plugin/engine/scored.json), then score.'));
  assert.ok(s.err.some((l) => l.startsWith('replay score · ')));
  assert.ok(!s.err.some((l) => l.startsWith('stamps in the release')));
});

test('a stamp that was written but cannot be read back says so, exits 1 and prints the block without stamp lines', async () => {
  const s = setup();
  // Every read of the stamp file after the tool wrote it gets corrupt text, however many reads came before the write.
  const stampFile = path.join(s.root, STAMP_PATH);
  const realRead = fs.readFileSync;
  const realWrite = fs.writeFileSync;
  let wrote = false;
  let corrupted = 0;
  fs.writeFileSync = function patchedWrite(p, ...rest) {
    const out = realWrite.call(this, p, ...rest);
    if (p === stampFile) wrote = true;
    return out;
  };
  fs.readFileSync = function patchedRead(p, ...rest) {
    if (wrote && p === stampFile) { corrupted += 1; return '{ not json'; }
    return realRead.call(this, p, ...rest);
  };
  let code;
  try {
    code = await run([replaySet([1])], s.deps);
  } finally {
    fs.readFileSync = realRead;
    fs.writeFileSync = realWrite;
  }
  assert.ok(wrote);
  assert.ok(corrupted >= 1);
  assert.equal(code, 1);
  assert.equal(stampOf(s.root).routes.small.runs.length, 1);
  assert.ok(s.err.includes('engine-replay-score.js: the stamp was written to plugin/engine/scored.json but could not be read back'));
  assert.ok(s.err.some((l) => l.startsWith('replay score · ')));
  assert.ok(!s.err.some((l) => l.startsWith('stamps in the release')));
  assert.ok(!s.err.some((l) => l.includes('stamp written to plugin')));
});

test('the stored run date is the block date even when the clock passes midnight during the run', async () => {
  const s = setup();
  const times = ['2026-12-02T23:59:59Z', '2026-12-03T00:00:05Z', '2026-12-03T00:00:06Z'];
  let n = 0;
  s.deps.now = () => new Date(times[Math.min(n++, times.length - 1)]);
  assert.equal(await run([replaySet([1])], s.deps), 0);
  assert.equal(stampOf(s.root).routes.small.runs[0].date, '2026-12-02');
  assert.ok(s.err[0].startsWith('replay score · 2026-12-02 '));
});

test('a route with no row writes no stamp and says so', async () => {
  const s = setup();
  withRoutes(s.root, { other: ['schedule', 'build', 'test', 'review', 'merge', 'accept'] });
  assert.equal(await run([replaySet([1]), '--route', 'other', '--items', 'small'], s.deps), 0);
  assert.ok(!stamped(s.root));
  assert.ok(s.err.includes('no stamp written: the route other has no row in tools/engine-replay-score/stamp.js'));
});

test("AC12.1: the block prints on stderr after the last item line", async () => {
  const s = setup();
  assert.equal(await run([replaySet([1, 2])], s.deps), 0);
  const bar = readBar(fs.readFileSync(path.join(s.root, 'plugin', 'engine', 'bar.json'), 'utf8')).bar;
  const block = renderBlock({ date: '2026-12-02', route: 'small', size: 'small', lines: [lineOf('1'), lineOf('2')], selected: 2, weightsRead: false,
    set: { total: 2, small: 2, medium: 0, underGit: false }, stamps: readStamps(fs.readFileSync(path.join(s.root, STAMP_PATH), 'utf8')), bar });
  assert.deepEqual(s.err.slice(0, block.length), block);
  assert.equal(s.err[block.length], 'scored 2 of 2 items; stamp written to plugin/engine/scored.json');
  assert.equal(s.out.length, 2);
});

test('AC12.2: weights.json missing gives points null and a - cost', async () => {
  const s = setup();
  await run([replaySet([1])], s.deps);
  assert.match(s.err[0], /this score cost - points/);
});

test('a weights.json that reads is passed to scoreItem and prices the block', async () => {
  let got;
  const s = setup({ scoreItem: async ({ item, weights }) => { got = weights; return { line: lineOf(item.name) }; } });
  const weights = { v: 1, measured: '2026-12-01', unit: 'points', sonnet: { input: 1, output: 1, cacheWrite: 1, cacheRead: 1 } };
  fs.writeFileSync(path.join(s.deps.engineDir(), 'weights.json'), JSON.stringify(weights));
  await run([replaySet([1])], s.deps);
  assert.deepEqual(got, weights);
  assert.match(s.err[0], /this score cost 1\.0 points/);
});

test('an item with no known size is in no selection, is printed, and blocks the stamp', async () => {
  const s = setup();
  const code = await run([replaySet([1, 2, 3], { sizes: { 2: 'large' } })], s.deps);
  assert.equal(code, 1);
  assert.ok(s.out.includes(JSON.stringify({ item: '2', notRun: 'size holds neither small nor medium' })));
  assert.match(s.err[0], /· 2 small items ·/);
  assert.ok(!stamped(s.root));
  assert.match(s.err.join('\n'), /scored 2 of 3 items; 1 could not run; no stamp written/);
});

test('an inherited property is not a route: --route constructor is exit 2', async () => {
  const s = setup();
  assert.equal(await run([replaySet([1]), '--route', 'constructor', '--items', 'small'], s.deps), 2);
  assert.deepEqual(s.err, ['no route constructor in the process data']);
});

test('a route other than small and medium needs --items', async () => {
  const s = setup();
  withRoutes(s.root, { other: ['schedule', 'build', 'test', 'review', 'merge', 'accept'] });
  const set = replaySet([1]);
  assert.equal(await run([set, '--route', 'other'], s.deps), 2);
  assert.deepEqual(s.err, [USAGE]);
  assert.equal(await run([set, '--route', 'other', '--items', 'small'], s.deps), 0);
  assert.ok(!stamped(s.root));
});
