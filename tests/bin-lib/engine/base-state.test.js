'use strict';
// The repository base state (#7000): bases.json, the machine facts, the verdict key and the block engine status prints.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const LIB = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib', 'engine');
const bs = require(path.join(LIB, 'base-state'));
const checkpoint = require(path.join(LIB, 'checkpoint'));
const { readText } = require('../../helpers/read-skill');

const dirs = [];
test.after(() => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });
const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'engine-bs-')); dirs.push(d); return d; };
const REPO = 'thn-inc/claude-tweaks';
const A = 'a0f99e60123456789abcdef0123456789abcdef0';
const F = 'f3c2d100123456789abcdef0123456789abcdef0';
const TESTS = Array.from({ length: 11 }, (_, i) => `not ok ${i + 1} - tests/x${i}.test.js`);
const facts = (git, system, node) => ({ git, system, node });
const failing = (extra) => ({ since: '2026-12-14T09:00:00.000Z', base: A, changed: 'main', failure: 'tests', lastPassed: F, tests: TESTS,
  machineThen: null, machineNow: null, mainTestedAt: null, mainHead: A, triedAt: null, lastPassedRun: null, rejudge: false, ...extra });
const FIRST = `setup · ${REPO}: main at a0f99e6 fails 11 tests on this machine`;
const TAIL_MAIN = ['  the engine starts no visit in this repository · 7 items keep their place, with no question', '  it tests main again after every merge, and every hour'];
const TAIL_MACHINE = '  the engine starts no visit in this repository until a base passes here · it tries again every hour';
const THEN = { ...facts('2.47.1', '27.2', '22.1.0'), at: '2026-12-14T09:00:00.000Z' };

test('AC9.1: the main block prints exactly the four lines', () => {
  assert.deepStrictEqual(bs.failingBlock(REPO, failing(), 7), [FIRST, '  the last base that passed here, f3c2d10, still passes: main changed', ...TAIL_MAIN]);
  assert.strictEqual(bs.failingBlock(REPO, failing(), 1)[2], '  the engine starts no visit in this repository · 1 item keeps its place, with no question');
});

test('AC10.1: the machine block, git and the system differ', () => {
  const block = bs.failingBlock(REPO, failing({ changed: 'machine', lastPassedRun: { tests: 11, same: true }, machineThen: THEN, machineNow: facts('2.48.0', '27.3', '22.1.0') }), 7);
  assert.deepStrictEqual(block, [FIRST, '  the last base that passed here, f3c2d10, fails the same 11 now: this machine changed, not main',
    '  differs from the last pass, on 2026-12-14: git 2.47.1 → 2.48.0 · the system 27.2 → 27.3', TAIL_MACHINE]);
});

test('AC10.2: node shows as node 22.1.0 → 22.2.0 after the system', () => {
  const block = bs.failingBlock(REPO, failing({ changed: 'machine', lastPassedRun: { tests: 11, same: true }, machineThen: THEN, machineNow: facts('2.47.1', '27.3', '22.2.0') }), 7);
  assert.strictEqual(block[2], '  differs from the last pass, on 2026-12-14: the system 27.2 → 27.3 · node 22.1.0 → 22.2.0');
});

test('AC10.3: no fact differs', () => {
  const block = bs.failingBlock(REPO, failing({ changed: 'machine', lastPassedRun: { tests: 11, same: true }, machineThen: THEN, machineNow: facts('2.47.1', '27.2', '22.1.0') }), 7);
  assert.strictEqual(block[2], '  no recorded fact differs from the last pass, on 2026-12-14');
});

test('AC10.4: fails {n} now without the same', () => {
  const block = bs.failingBlock(REPO, failing({ changed: 'machine', lastPassedRun: { tests: 4, same: false }, machineThen: THEN, machineNow: THEN }), 7);
  assert.strictEqual(block[1], '  the last base that passed here, f3c2d10, fails 4 now: this machine changed, not main');
});

test('AC10.5: with no recorded pass the block is exactly the four lines', () => {
  assert.deepStrictEqual(bs.failingBlock(REPO, failing({ changed: 'cannot-tell', lastPassed: null }), 7),
    [FIRST, '  no base has passed on this machine yet: the engine cannot tell whether main or this machine changed', ...TAIL_MAIN]);
  assert.strictEqual(bs.failingBlock(REPO, failing({ changed: 'cannot-tell' }), 7)[1],
    '  the last base that passed here, f3c2d10, could not be run again: the engine cannot tell whether main or this machine changed');
});

test('AC11.1: the install first line', () => {
  assert.strictEqual(bs.failingBlock(REPO, failing({ failure: 'install', tests: [] }), 7)[0], `setup · ${REPO}: main at a0f99e6 fails its install step on this machine`);
});

test('the event texts are the block without its lead (the events example file)', () => {
  assert.strictEqual(bs.waitingText(failing()), 'main at a0f99e6 fails 11 tests on this machine; the last base that passed here, f3c2d10, still passes: main changed');
  assert.strictEqual(bs.waitingText(failing({ changed: 'cannot-tell', lastPassed: null })),
    'main at a0f99e6 fails 11 tests on this machine; no base has passed on this machine yet: the engine cannot tell whether main or this machine changed');
  assert.strictEqual(bs.clearedText('4be0c110123456789abcdef0123456789abcdef0'), 'main at 4be0c11 passes on this machine: the engine goes on in this repository');
});

const example = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', '..', 'plugin', 'engine', 'examples', 'checkpoint.json'), 'utf8'));
function item(dir, repo, number, patch) {
  const folder = checkpoint.itemDir(dir, repo.split('/')[1], number);
  fs.mkdirSync(folder, { recursive: true });
  checkpoint.writeCheckpoint(folder, { ...example, item: `${repo}#${number}`, ending: null, ...patch }, () => new Date('2026-12-14T09:00:00.000Z'));
  return folder;
}

test('AC12.1: itemsHeld counts working, held, waiting and at-Accept checkpoints and not ended or removed ones', () => {
  const dir = tmp();
  item(dir, REPO, 1, {});
  item(dir, REPO, 2, { held: { reason: 'question', text: '' } });
  item(dir, REPO, 3, { last: { station: 'accept', step: 'ask', try: 0 } });
  item(dir, REPO, 4, { ending: { reason: 'merged', commented: true } });
  item(dir, 'thn-inc/other', 5, {});
  const removed = item(dir, REPO, 7, {});
  fs.rmSync(removed, { recursive: true });
  fs.mkdirSync(checkpoint.itemDir(dir, 'claude-tweaks', 6), { recursive: true });
  assert.strictEqual(bs.itemsHeld(dir, REPO), 3);
  assert.strictEqual(bs.itemsHeld(tmp(), REPO), 0);
});

const PASS = { base: F, endedAt: '2026-12-14T09:00:00.000Z', command: 'npm test', install: null, machine: facts('2.47.1', '27.2', '22.1.0') };

test('AC15.1: a pass that ended earlier than the recorded lastPass does not replace it', () => {
  const dir = tmp();
  assert.strictEqual(bs.recordPass(dir, REPO, PASS), true);
  assert.strictEqual(bs.recordPass(dir, REPO, { ...PASS, base: A, endedAt: '2026-12-14T08:00:00.000Z' }), false);
  assert.strictEqual(bs.readBases(dir).repos[REPO].lastPass.base, F);
  assert.strictEqual(bs.recordPass(dir, REPO, { ...PASS, base: A, endedAt: '2026-12-14T10:00:00.000Z' }), true);
  const pass = bs.readBases(dir).repos[REPO].lastPass;
  assert.deepStrictEqual([pass.base, pass.at, pass.command, pass.install], [A, '2026-12-14T10:00:00.000Z', 'npm test', null]);
});

test('a pass made with another command or install command is not comparable', () => {
  const dir = tmp();
  bs.recordPass(dir, REPO, PASS);
  const entry = bs.readBases(dir).repos[REPO];
  assert.strictEqual(bs.comparablePass(entry, { command: 'npm test', install: null }).base, F);
  assert.strictEqual(bs.comparablePass(entry, { command: 'npm run t', install: null }), null);
  assert.strictEqual(bs.comparablePass(entry, { command: 'npm test', install: 'npm ci' }), null);
  assert.strictEqual(bs.comparablePass(undefined, { command: 'npm test', install: null }), null);
  // an older pass under another command is replaced by a newer one made with the card's command
  assert.strictEqual(bs.recordPass(dir, REPO, { ...PASS, base: A, endedAt: '2026-12-14T08:00:00.000Z', command: 'npm run t' }), true);
  assert.strictEqual(bs.readBases(dir).repos[REPO].lastPass.command, 'npm run t');
});

test('recordPass keeps each recorded pass in passes, oldest first, the last 60 days only', () => {
  const dir = tmp();
  const day = (d) => new Date(Date.parse('2026-10-01T00:00:00.000Z') + d * 864e5).toISOString();
  bs.recordPass(dir, REPO, { ...PASS, base: A, endedAt: day(0) });
  bs.recordPass(dir, REPO, { ...PASS, base: F, endedAt: day(30) });
  assert.strictEqual(bs.recordPass(dir, REPO, { ...PASS, base: A, endedAt: day(10) }), false); // older than the last pass: not recorded
  assert.deepStrictEqual(bs.readBases(dir).repos[REPO].passes, [{ base: A, at: day(0) }, { base: F, at: day(30) }]);
  bs.recordPass(dir, REPO, { ...PASS, base: A, endedAt: day(61) });
  assert.deepStrictEqual(bs.readBases(dir).repos[REPO].passes, [{ base: F, at: day(30) }, { base: A, at: day(61) }]);
  // the field is additive: another write keeps it and the file still reads
  bs.recordFailing(dir, REPO, failing());
  assert.strictEqual(bs.readBases(dir).repos[REPO].passes.length, 2);
  assert.ok(bs.readBasesChecked(dir).state);
});

test('failing is recorded, read and cleared, and a pass is kept beside it', () => {
  const dir = tmp();
  bs.recordPass(dir, REPO, PASS);
  assert.strictEqual(bs.failingOf(dir, REPO), null);
  bs.recordFailing(dir, REPO, failing());
  assert.deepStrictEqual(bs.failingOf(dir, REPO), failing());
  bs.clearFailing(dir, REPO);
  assert.strictEqual(bs.failingOf(dir, REPO), null);
  const entry = bs.readBases(dir).repos[REPO];
  assert.strictEqual(entry.failing, null);
  assert.strictEqual(entry.lastPass.base, F);
  assert.strictEqual(bs.failingOf(dir, 'thn-inc/none'), null);
});

test('verdictKey ignores order, duplicates and durations', () => {
  const a = ['not ok 1 - tests/a.test.js (12.3ms)', '✖ tests/b.test.js (3ms)', 'not ok 7 - tests/a.test.js # SKIP'];
  const b = ['✖ tests/b.test.js (99ms)', 'not ok 2 - tests/a.test.js'];
  assert.strictEqual(bs.verdictKey('tests', a), bs.verdictKey('tests', b));
  assert.notStrictEqual(bs.verdictKey('tests', a), bs.verdictKey('install', a));
  assert.notStrictEqual(bs.verdictKey('tests', a), bs.verdictKey('tests', [...b, 'not ok 3 - tests/c.test.js']));
  assert.strictEqual(bs.failingCount(a), 2);
  assert.strictEqual(bs.testIdOf('  not ok 12 - tests/a.test.js > works (1.5ms) # TODO x'), 'tests/a.test.js > works');
  assert.strictEqual(bs.failingCount([]), 0);
});

test('splitVerdictKey is verdictKey\'s inverse, for a tests key and an install key', () => {
  const bv = require(path.join(LIB, 'base-verdict'));
  for (const k of [bs.verdictKey('tests', [...TESTS, 'not ok 12 - tests/x2.test.js (1.5ms)']), bs.verdictKey('install', [])]) {
    const { failure, tests } = bv.splitVerdictKey(k);
    assert.strictEqual(bv.verdictKey(failure, tests), k);
  }
  assert.deepStrictEqual(bv.splitVerdictKey(bs.verdictKey('install', [])), { failure: 'install', tests: [] });
});

test('Review Focus 5: a v 2 file reads as empty, is not written over, and is said once', () => {
  const dir = tmp();
  const text = JSON.stringify({ v: 2, repos: { x: 1 } });
  fs.writeFileSync(path.join(dir, bs.BASES_FILE), text);
  const said = [];
  const say = (t) => said.push(t);
  assert.deepStrictEqual(bs.readBases(dir, { say }), { v: 1, repos: {} });
  assert.deepStrictEqual(bs.readBases(dir, { say }), { v: 1, repos: {} });
  assert.strictEqual(bs.recordPass(dir, REPO, PASS, { say }), false);
  assert.strictEqual(bs.recordFailing(dir, REPO, failing(), { say }), false);
  assert.strictEqual(bs.clearFailing(dir, REPO, { say }), false);
  assert.strictEqual(readText(path.join(dir, bs.BASES_FILE)), text);
  assert.strictEqual(said.length, 1);
});

test('an unparseable file reads as empty and is said once', () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, bs.BASES_FILE), '{not json');
  const said = [];
  assert.deepStrictEqual(bs.readBases(dir, { say: (t) => said.push(t) }), { v: 1, repos: {} });
  bs.readBases(dir, { say: (t) => said.push(t) });
  assert.strictEqual(said.length, 1);
  assert.ok(!said[0].includes(dir));
  assert.strictEqual(bs.recordPass(dir, REPO, PASS), false);
  assert.strictEqual(readText(path.join(dir, bs.BASES_FILE)), '{not json');
  assert.deepStrictEqual(bs.readBases(tmp()), { v: 1, repos: {} });
});

test('AC17.1: machineFacts reads git through the run seam and the system as os.release major.minor', () => {
  const calls = [];
  const run = (file, args) => { calls.push([file, args]); return { code: 0, stdout: 'git version 2.47.1\n', stderr: '', error: null }; };
  assert.deepStrictEqual(bs.machineFacts({ run, release: () => '27.2.0', version: 'v22.1.0' }), { git: '2.47.1', system: '27.2', node: '22.1.0' });
  assert.deepStrictEqual(calls, [['git', ['version']]]);
  assert.strictEqual(bs.machineFacts({ run: () => ({ code: 0, stdout: 'git version 2.39.3 (Apple Git-145)' }) }).git, '2.39.3');
  assert.strictEqual(bs.machineFacts({ run: () => ({ code: null, stdout: '', error: 'ENOENT' }) }).git, null);
  assert.strictEqual(bs.machineFacts({ run: () => { throw new Error('x'); } }).git, null);
  assert.strictEqual(bs.machineFacts({ run, release: () => 'weird' }).system, null);
});

test('baseDirOf and the constants', () => {
  assert.strictEqual(bs.baseDirOf('/e', 'thn-inc/claude-tweaks'), path.join('/e', 'bases', 'thn-inc-claude-tweaks'));
  assert.strictEqual(bs.BASE_RETRY_MS, 3600000);
});

// ---- the carried fixes ----

test('testIdOf cuts a TAP directive only, never a # inside the test name', () => {
  assert.strictEqual(bs.testIdOf('not ok 3 - suite > fixes issue #12'), 'suite > fixes issue #12');
  assert.strictEqual(bs.testIdOf('not ok 3 - suite > a # skip because'), 'suite > a');
  assert.strictEqual(bs.testIdOf('not ok 3 - suite > a #12 # TODO later'), 'suite > a #12');
  assert.notStrictEqual(bs.verdictKey('tests', ['not ok 1 - x > fixes #1']), bs.verdictKey('tests', ['not ok 1 - x > fixes #2']));
});

test('failingBlock with no last pass reads as the cannot-tell form, never null', () => {
  for (const changed of ['main', 'machine']) {
    const block = bs.failingBlock(REPO, failing({ changed, lastPassed: null }), 7);
    assert.ok(!block.join('\n').includes('null'));
    assert.strictEqual(block[1], '  no base has passed on this machine yet: the engine cannot tell whether main or this machine changed');
  }
});

test('recordPass refuses an unparseable endedAt, says it once and writes nothing', () => {
  const dir = tmp();
  const said = [];
  const say = (t) => said.push(t);
  assert.strictEqual(bs.recordPass(dir, REPO, { ...PASS, endedAt: 'not a time' }, { say }), false);
  assert.strictEqual(bs.recordPass(dir, REPO, { ...PASS, endedAt: NaN }, { say }), false);
  assert.strictEqual(said.length, 1);
  assert.strictEqual(fs.existsSync(path.join(dir, bs.BASES_FILE)), false);
});

test('machineFacts runs git through the exec seam with a PATH-only environment', () => {
  const calls = [];
  const exec = (file, args, o) => { calls.push([file, args, o]); return { code: 0, stdout: 'git version 2.50.0\n' }; };
  assert.strictEqual(bs.machineFacts({ runCmd: exec, release: () => '27.2.0', version: 'v22.1.0' }).git, '2.50.0');
  assert.deepStrictEqual(calls, [['git', ['version'], { env: { PATH: process.env.PATH || '' } }]]);
});

// ---- base runs, the verdict, the wait and the retry ----

const { mock } = test;
const { createGithub } = require(path.join(LIB, 'claim'));
const { run } = require(path.join(LIB, '..', 'engine-exec', 'exec'));
const ws = require(path.join(LIB, 'workspace'));
const events = require(path.join(LIB, 'events'));
const pulls = require(path.join(LIB, 'pulls'));
const { validateEvent } = require(path.join(LIB, 'shapes'));

const SLUG = 'acme/widgets';
const HOST = 'github.test';
const URL = 'https://' + HOST + '/' + SLUG + '.git';
const CARD = { tests: { affected: 'npm test' } };
const CARD_INSTALL = { tests: { affected: 'npm test', install: 'npm ci' } };
const FACTS = facts('2.47.1', '27.2', '22.1.0');
const T0 = Date.parse('2026-12-14T09:00:00.000Z');
const MIN = 60000;

// a repository whose commits say, in status.txt, whether the tests pass (the first line) and which lines they fail with
function world(t, { card = CARD } = {}) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'engine-bs-w-')));
  t.after(() => { mock.restoreAll(); fs.rmSync(root, { recursive: true, force: true }); });
  const home = path.join(root, 'home');
  fs.mkdirSync(home);
  const sh = (cwd, ...args) => {
    const r = run('git', ['-c', 'user.name=Tester', '-c', 'user.email=tester@example.invalid', '-c', 'init.defaultBranch=trunk', '-c', 'commit.gpgsign=false', ...args],
      { cwd, env: { PATH: process.env.PATH, HOME: home, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' } });
    assert.strictEqual(r.code, 0, 'git ' + args.join(' ') + ': ' + r.stderr);
    return r.stdout.trim();
  };
  const bare = path.join(root, 'remote.git');
  fs.mkdirSync(bare);
  sh(bare, 'init', '--bare');
  const seed = path.join(root, 'seed');
  fs.mkdirSync(seed);
  sh(seed, 'init');
  sh(seed, 'remote', 'add', 'origin', bare);
  let made = 0;
  const commit = (status, install = 'ok') => {
    fs.writeFileSync(path.join(seed, 'status.txt'), status + '\n');
    fs.writeFileSync(path.join(seed, 'install.txt'), install + '\n');
    fs.writeFileSync(path.join(seed, 'n.txt'), String(++made) + '\n');
    sh(seed, 'add', '-A');
    sh(seed, 'commit', '-m', 'c' + Math.random());
    sh(seed, 'push', 'origin', 'trunk');
    return sh(seed, 'rev-parse', 'HEAD');
  };
  const exec = (file, args, o) => (file === 'git' ? run(file, ['-c', 'url.' + bare + '.insteadOf=' + URL, ...args], o) : run(file, args, o));
  const github = createGithub({
    exec: (f, a, o) => (f === '/usr/bin/security' ? { code: 0, signal: null, stdout: 'tok_BASES_TEST_0123456789\n', stderr: '', error: null } : run(f, a, o)),
    env: { PATH: process.env.PATH, HOME: home, SSH_ASKPASS: '/bin/false', GIT_ASKPASS: '/bin/false' },
    platform: 'darwin', host: HOST,
  });
  const dir = path.join(root, 'engine');
  fs.mkdirSync(dir);
  const issueCalls = {};
  for (const name of ['onFailing', 'onRetried', 'onPassed']) issueCalls[name] = async (_ctx, args) => { w.calls.push({ name, args }); };
  const w = { calls: [], issueCalls, root, sh, bare, seed, commit, dir, runs: [], head: { value: null, fail: false }, clock: { now: T0 }, interrupt: { on: false }, said: [], card };
  const read = (workDir, name) => fs.readFileSync(path.join(workDir, name), 'utf8').trim().split('\n');
  w.ctx = {
    dir, exec, github: { ...github, defaultBranch: () => 'trunk' }, proc: { worker: { commandOutput: null, silence: null } }, account: 'a1',
    now: () => w.clock.now, scrub: (x) => x, machineFacts: () => FACTS, baseIssue: w.issueCalls,
    runTestCommand: async ({ workingCopy }) => {
      w.runs.push(sh(workingCopy, 'rev-parse', 'HEAD'));
      if (w.interrupt.on) return { outcome: 'interrupted', reason: 'pause' };
      const [verdict, ...lines] = read(workingCopy, 'status.txt');
      return verdict === 'pass' ? { outcome: 'passed', output: '' } : { outcome: 'failed', output: lines.join('\n'), code: 1 };
    },
    runInstallCommand: async ({ workingCopy }) => (read(workingCopy, 'install.txt')[0] === 'ok' ? { outcome: 'passed' } : { outcome: 'failed', code: 1, output: 'boom' }),
    openPackages: (outDir) => { const p = path.join(outDir, 'pk'); fs.mkdirSync(p, { recursive: true }); return { store: p, home: p, close: () => null }; },
  };
  mock.method(pulls, 'branchHead', () => { if (w.head.fail) throw new Error('head read failed'); return w.head.value; });
  w.say = (x) => w.said.push(x);
  w.enter = (base, failure, tests, extra = {}) => bs.enterFailing(w.ctx, { repo: SLUG, card, base, failure, tests, say: w.say, ...extra });
  w.card = card;
  w.retry = () => bs.retryFailing(w.ctx, { repo: SLUG, card, say: w.say });
  w.pass = (base, extra = {}) => bs.recordPass(dir, SLUG, { base, endedAt: T0 - 60 * MIN, command: 'npm test', install: card.tests.install || null, machine: FACTS, ...extra });
  w.failing = () => bs.failingOf(dir, SLUG);
  w.events = () => events.newestEvents(dir).filter((e) => e.kind === 'waiting' && e.cause === 'base-failed');
  return w;
}
const lines = (n, tag = 'a') => Array.from({ length: n }, (_, i) => 'not ok ' + (i + 1) + ' - tests/' + tag + i + '.test.js');
const failStatus = (ls) => ['fail', ...ls].join('\n');
const valid = (e) => { const v = validateEvent(e); assert.deepStrictEqual(v.errors || [], []); };

test('AC1.1: a rerun of lastPass that passes is changed main, failure tests, lastPassed the recorded pass, every failing line kept', async (t) => {
  const w = world(t);
  const c1 = w.commit('pass');
  const ls = lines(5);
  const c2 = w.commit(failStatus(ls));
  w.head.value = c2;
  w.pass(c1);
  const r = await w.enter(c2, 'tests', ls);
  assert.deepStrictEqual(r, { started: true });
  const f = w.failing();
  assert.deepStrictEqual([f.changed, f.failure, f.lastPassed, f.base, f.mainHead, f.rejudge], ['main', 'tests', c1, c2, c2, false]);
  assert.deepStrictEqual(f.tests, ls);
  assert.deepStrictEqual(w.runs, [c1]);
  assert.strictEqual(bs.readBases(w.dir).repos[SLUG].lastPass.at, isoAt(T0), 'the passing rerun records the pass');
  assert.deepStrictEqual(f.machineThen, { ...FACTS, at: isoAt(T0 - 60 * MIN) });
  const [e] = w.events();
  assert.deepStrictEqual([e.changed, e.failure, e.lastPassed, e.base, e.failingTests], ['main', 'tests', c1, c2, 5]);
  valid(e);
  assert.deepStrictEqual(w.said, bs.failingBlock(SLUG, f, 0));
});
function isoAt(ms) { return new Date(ms).toISOString(); }

test('AC2.1: a rerun that fails is changed machine, with the run counted', async (t) => {
  const w = world(t);
  const ls = lines(3);
  const c1 = w.commit(failStatus(ls));
  const c2 = w.commit(failStatus(ls));
  w.head.value = c2;
  w.pass(c1);
  await w.enter(c2, 'tests', ls);
  const f = w.failing();
  assert.deepStrictEqual([f.changed, f.lastPassed, f.lastPassedRun], ['machine', c1, { tests: 3, same: true }]);
  assert.deepStrictEqual(f.machineNow, FACTS);
  valid(w.events()[0]);
  const g = world(t);
  g.pass(g.commit(failStatus(lines(2, 'b'))));
  const gc2 = g.commit(failStatus(ls));
  g.head.value = gc2;
  await g.enter(gc2, 'tests', ls);
  assert.deepStrictEqual(g.failing().lastPassedRun, { tests: 2, same: false });
});

test('AC2.2: no recorded lastPass is cannot-tell with lastPassed null and no run', async (t) => {
  const w = world(t);
  const ls = lines(2);
  const c2 = w.commit(failStatus(ls));
  w.head.value = c2;
  await w.enter(c2, 'tests', ls);
  const f = w.failing();
  assert.deepStrictEqual([f.changed, f.lastPassed, f.rejudge], ['cannot-tell', null, false]);
  assert.deepStrictEqual(w.runs, []);
  valid(w.events()[0]);
  // a pass made with another command is not comparable either
  const x = world(t);
  x.pass(x.commit('pass'), { command: 'npm run other' });
  const xc = x.commit(failStatus(ls));
  x.head.value = xc;
  await x.enter(xc, 'tests', ls);
  assert.strictEqual(x.failing().changed, 'cannot-tell');
  assert.deepStrictEqual(x.runs, []);
});

test('an install failure keeps the install\'s last 20 lines', async (t) => {
  const w = world(t, { card: CARD_INSTALL });
  const c1 = w.commit('pass', 'broken');
  const out = Array.from({ length: 25 }, (_, n) => 'line ' + (n + 1)).join('\n');
  w.ctx.runInstallCommand = async () => ({ outcome: 'failed', code: 1, output: out });
  const r = await bs.runBaseAt(w.ctx, { repo: SLUG, commit: c1, card: w.card });
  assert.deepStrictEqual([r.outcome, r.failure, r.tests], ['failed', 'install', []]);
  assert.deepStrictEqual(r.installTail, Array.from({ length: 20 }, (_, n) => 'line ' + (n + 6)));
});

test('an install tail line is scrubbed, redacted, then cut: a secret across character 300 leaves no prefix', async (t) => {
  const w = world(t, { card: CARD_INSTALL });
  const c1 = w.commit('pass', 'broken');
  w.ctx.scrub = (x) => x.split(w.root).join('<root>');
  // after the scrub, the secret starts at character 290 and runs past 300
  const line = w.root + '/x ' + 'a'.repeat(280) + ' ghp_' + 'A'.repeat(36);
  w.ctx.runInstallCommand = async () => ({ outcome: 'failed', code: 1, output: line });
  const r = await bs.runBaseAt(w.ctx, { repo: SLUG, commit: c1, card: w.card });
  const tail = r.installTail[r.installTail.length - 1];
  assert.ok(tail.startsWith('<root>/x '), tail);
  assert.ok(!tail.includes(w.root) && !tail.includes('ghp_'), tail);
  assert.ok(tail.length <= 300);
});

test('the verdict key ignores installTail: a retry that fails the same way refreshes the stored tail', async (t) => {
  const w = world(t, { card: CARD_INSTALL });
  const c1 = w.commit('pass', 'broken');
  w.head.value = c1;
  let n = 0;
  w.ctx.runInstallCommand = async () => ({ outcome: 'failed', code: 1, output: 'run ' + (++n) });
  await w.enter(c1, 'install', [], { installTail: ['run 0'] });
  assert.deepStrictEqual(w.failing().installTail, ['run 0']);
  w.clock.now += 61 * MIN;
  assert.strictEqual(await bs.retryFailing(w.ctx, { repo: SLUG, card: w.card }), 'same');
  assert.deepStrictEqual(w.failing().installTail, ['run 1']);
});

test('AC3.1: an install failure whose lastPass installs is main, failure install, failingTests 0', async (t) => {
  const w = world(t, { card: CARD_INSTALL });
  const c1 = w.commit('pass', 'ok');
  const c2 = w.commit('pass', 'broken');
  w.head.value = c2;
  w.pass(c1);
  // main's own run fails at its install
  const own = await bs.runBaseAt(w.ctx, { repo: SLUG, commit: c2, card: w.card });
  assert.deepStrictEqual([own.outcome, own.failure, own.tests], ['failed', 'install', []]);
  await w.enter(c2, 'install', []);
  const f = w.failing();
  assert.deepStrictEqual([f.changed, f.failure, f.lastPassed, f.tests], ['main', 'install', c1, []]);
  const [e] = w.events();
  assert.deepStrictEqual([e.failure, e.failingTests], ['install', 0]);
  valid(e);
});

test('a rerun of lastPass whose install fails is cannot-tell with lastPassed kept', async (t) => {
  const w = world(t, { card: CARD_INSTALL });
  const c1 = w.commit('pass', 'broken');
  const c2 = w.commit(failStatus(lines(2)), 'ok');
  w.head.value = c2;
  w.pass(c1);
  await w.enter(c2, 'tests', lines(2));
  const f = w.failing();
  assert.deepStrictEqual([f.changed, f.lastPassed, f.rejudge], ['cannot-tell', c1, false]);
  const e = w.events()[0];
  assert.strictEqual(e.lastPassed, null, 'the event ties lastPassed to a verdict');
  valid(e);
  assert.ok(bs.failingBlock(SLUG, f, 0)[1].includes('could not be run again'));
});

test('AC13.2: a lastPass commit that cannot be checked out is cannot-tell, said once', async (t) => {
  const w = world(t);
  w.commit('pass');
  const ls = lines(2);
  const c2 = w.commit(failStatus(ls));
  w.head.value = c2;
  const gone = '0'.repeat(40);
  w.pass(gone);
  await w.enter(c2, 'tests', ls);
  const f = w.failing();
  assert.deepStrictEqual([f.changed, f.lastPassed], ['cannot-tell', gone]);
  assert.ok(w.said.some((l) => l.startsWith(SLUG + ': the base 0000000 could not be run on this machine (')), w.said.join('\n'));
  valid(w.events()[0]);
});

test('AC13.1: an interrupted rerun leaves cannot-tell and rejudge, and the next retry judges again', async (t) => {
  const w = world(t);
  const c1 = w.commit('pass');
  const ls = lines(2);
  const c2 = w.commit(failStatus(ls));
  w.head.value = c2;
  w.pass(c1);
  w.interrupt.on = true;
  await w.enter(c2, 'tests', ls);
  let f = w.failing();
  assert.deepStrictEqual([f.changed, f.lastPassed, f.rejudge], ['cannot-tell', c1, true]);
  w.interrupt.on = false;
  w.runs.length = 0;
  w.clock.now += MIN;
  assert.strictEqual(await w.retry(), 'changed');
  f = w.failing();
  assert.deepStrictEqual([f.changed, f.rejudge, f.mainHead], ['main', false, c2]);
  assert.deepStrictEqual(w.runs, [c1], 'only the judgment ran, no main run');
  assert.deepStrictEqual(w.events().map((e) => e.changed), ['cannot-tell', 'main']);
  assert.strictEqual(await w.retry(), 'idle');
});

test('AC4.1 AC4.2: one waiting event per repository however many enterFailing and same-key retries, and it validates', async (t) => {
  const w = world(t);
  const ls = lines(4);
  const c2 = w.commit(failStatus(ls));
  w.head.value = c2;
  assert.deepStrictEqual(await w.enter(c2, 'tests', ls), { started: true });
  assert.deepStrictEqual(await w.enter(c2, 'tests', [...ls].reverse()), { started: false });
  const c3 = w.commit(failStatus(ls));
  w.head.value = c3;
  assert.deepStrictEqual(await w.enter(c3, 'tests', ls), { started: false });
  assert.strictEqual(w.failing().base, c3);
  w.clock.now += 61 * MIN;
  assert.strictEqual(await w.retry(), 'same');
  w.clock.now += 61 * MIN;
  assert.strictEqual(await w.retry(), 'same');
  assert.strictEqual(w.events().length, 1);
  valid(w.events()[0]);
  assert.deepStrictEqual(Object.keys(events.readWaiting(w.dir)), ['base:' + SLUG]);
  assert.deepStrictEqual(bs.syncWaits({ dir: w.dir, now: w.clock.now, account: 'a1' }), []);
  assert.strictEqual(w.events().length, 1);
});

test('AC7.1 AC7.2 AC7.3: a retry waits for an hour or a new head of main, and runs once', async (t) => {
  const w = world(t);
  const ls = lines(2);
  const c2 = w.commit(failStatus(ls));
  w.head.value = c2;
  await w.enter(c2, 'tests', ls);
  w.runs.length = 0;
  w.clock.now += 59 * MIN;
  assert.strictEqual(await w.retry(), 'idle');
  assert.deepStrictEqual(w.runs, [], 'AC7.1');
  w.clock.now += MIN;
  assert.strictEqual(await w.retry(), 'same');
  assert.deepStrictEqual(w.runs, [c2], 'AC7.2');
  assert.strictEqual(w.failing().triedAt, isoAt(w.clock.now));
  assert.strictEqual(await w.retry(), 'idle');
  const c3 = w.commit(failStatus(ls));
  w.head.value = c3;
  w.clock.now += MIN;
  assert.strictEqual(await w.retry(), 'same');
  assert.deepStrictEqual(w.runs, [c2, c3], 'AC7.3: at the new head');
  assert.deepStrictEqual([w.failing().base, w.failing().mainHead, w.failing().mainTestedAt], [c3, c3, isoAt(w.clock.now)]);
  assert.strictEqual(await w.retry(), 'idle');
});

test('AC8.1: a run that passes removes failing, records lastPass at the new base and writes one cleared event that validates', async (t) => {
  const w = world(t);
  const ls = lines(2);
  const c2 = w.commit(failStatus(ls));
  w.head.value = c2;
  await w.enter(c2, 'tests', ls);
  const c4 = w.commit('pass');
  w.head.value = c4;
  w.clock.now += MIN;
  assert.strictEqual(await w.retry(), 'cleared');
  assert.strictEqual(w.failing(), null);
  const pass = bs.readBases(w.dir).repos[SLUG].lastPass;
  assert.deepStrictEqual([pass.base, pass.at, pass.command, pass.machine], [c4, isoAt(w.clock.now), 'npm test', FACTS]);
  const cleared = events.newestEvents(w.dir).filter((e) => e.kind === 'cleared');
  assert.strictEqual(cleared.length, 1);
  assert.deepStrictEqual([cleared[0].base, cleared[0].text], [c4, bs.clearedText(c4)]);
  valid(cleared[0]);
  assert.deepStrictEqual(events.readWaiting(w.dir), {});
  assert.strictEqual(await w.retry(), 'idle');
  assert.strictEqual(events.newestEvents(w.dir).filter((e) => e.kind === 'cleared').length, 1);
});

test('enterFailing sets mainHead to main\'s head read then; a failed read stores the failing base and is said once', async (t) => {
  const w = world(t);
  const ls = lines(2);
  const c2 = w.commit(failStatus(ls));
  const c3 = w.commit(failStatus(ls));
  w.head.value = c3;
  await w.enter(c2, 'tests', ls);
  assert.deepStrictEqual([w.failing().base, w.failing().mainHead], [c2, c3]);
  const v = world(t);
  const vc = v.commit(failStatus(ls));
  v.head.fail = true;
  await v.enter(vc, 'tests', ls);
  await v.enter(vc, 'tests', ls);
  assert.strictEqual(v.failing().mainHead, vc);
  assert.strictEqual(v.said.filter((l) => l === SLUG + ': main\'s head could not be read; the base is tried again every hour').length, 1);
});

test('enterFailing on the same verdict never moves the base or mainHead back past the head already stamped', async (t) => {
  const w = world(t);
  const ls = lines(2);
  const c2 = w.commit(failStatus(ls));
  const c3 = w.commit(failStatus(ls));
  w.head.value = c3;
  await w.enter(c3, 'tests', ls);
  assert.deepStrictEqual(await w.enter(c2, 'tests', ls), { started: false }); // an item whose base lags main
  assert.deepStrictEqual([w.failing().base, w.failing().mainHead], [c3, c3]);
  const c4 = w.commit(failStatus(ls));
  w.head.value = c4;
  await w.enter(c4, 'tests', ls); // an item at main's head moves it on
  assert.deepStrictEqual([w.failing().base, w.failing().mainHead], [c4, c4]);
});

test('a retry failing other tests ends the open wait and writes a new one', async (t) => {
  const w = world(t);
  const ls = lines(2);
  const c2 = w.commit(failStatus(ls));
  w.head.value = c2;
  await w.enter(c2, 'tests', ls);
  const before = events.readWaiting(w.dir)['base:' + SLUG].event.key;
  const other = lines(3, 'b');
  const c3 = w.commit(failStatus(other));
  w.head.value = c3;
  w.clock.now += MIN;
  assert.strictEqual(await w.retry(), 'changed');
  assert.deepStrictEqual(w.failing().tests, other);
  assert.strictEqual(w.failing().since, isoAt(T0));
  assert.deepStrictEqual(w.events().map((e) => e.failingTests), [2, 3]);
  const open = events.readWaiting(w.dir)['base:' + SLUG].event;
  assert.notStrictEqual(open.key, before);
  w.events().forEach(valid);
});

test('a retry whose base cannot be run moves triedAt and mainHead to the head tried and says so once', async (t) => {
  const w = world(t);
  const ls = lines(2);
  const c2 = w.commit(failStatus(ls));
  w.head.value = c2;
  await w.enter(c2, 'tests', ls);
  w.head.value = '1'.repeat(40);
  w.clock.now += MIN;
  assert.strictEqual(await w.retry(), 'unrunnable');
  w.clock.now += 61 * MIN;
  assert.strictEqual(await w.retry(), 'unrunnable');
  const f = w.failing();
  assert.deepStrictEqual([f.base, f.mainHead, f.triedAt], [c2, '1'.repeat(40), isoAt(w.clock.now)]);
  assert.strictEqual(await w.retry(), 'idle', 'the head tried is stamped: the next try is the hour\'s, not the next cycle\'s');
  assert.strictEqual(w.said.filter((l) => l.startsWith(SLUG + ': the base 1111111 could not be run')).length, 1);
  assert.strictEqual(w.events().length, 1);
});

test('an interrupted main run writes nothing', async (t) => {
  const w = world(t);
  const ls = lines(2);
  const c2 = w.commit(failStatus(ls));
  w.head.value = c2;
  await w.enter(c2, 'tests', ls);
  const before = readText(path.join(w.dir, bs.BASES_FILE));
  w.interrupt.on = true;
  w.clock.now += 61 * MIN;
  assert.strictEqual(await w.retry(), 'interrupted');
  assert.strictEqual(readText(path.join(w.dir, bs.BASES_FILE)), before);
});

test('Review Focus 1: a kill after bases.json and before the event: syncWaits writes it once; a kill after clearFailing and before the cleared event: once', async (t) => {
  const w = world(t);
  const f = failing({ base: A, lastPassed: F, tests: lines(2) });
  bs.recordFailing(w.dir, SLUG, f);
  assert.deepStrictEqual(events.readWaiting(w.dir), {});
  const sync = () => bs.syncWaits({ dir: w.dir, now: T0, account: 'a1' });
  assert.deepStrictEqual(sync(), [SLUG]);
  assert.deepStrictEqual(sync(), []);
  assert.strictEqual(w.events().length, 1);
  valid(w.events()[0]);
  bs.recordPass(w.dir, SLUG, { ...PASS, base: F, endedAt: T0 });
  bs.clearFailing(w.dir, SLUG);
  assert.deepStrictEqual(sync(), []);
  assert.deepStrictEqual(sync(), []);
  const cleared = events.newestEvents(w.dir).filter((e) => e.kind === 'cleared');
  assert.strictEqual(cleared.length, 1);
  assert.strictEqual(cleared[0].base, F);
  valid(cleared[0]);
  // a kill inside the wait's own start (recorded, not appended) is finished by the next sync
  bs.recordFailing(w.dir, SLUG, f);
  const key = 'base:' + SLUG;
  let killed = false;
  const realFs = fs.appendFileSync;
  mock.method(fs, 'appendFileSync', (...a) => { if (!killed) { killed = true; throw new Error('killed'); } return realFs(...a); });
  assert.throws(() => sync(), /killed/);
  mock.restoreAll();
  assert.strictEqual(events.readWaiting(w.dir)[key].appended, false);
  assert.deepStrictEqual(sync(), [SLUG]);
  assert.deepStrictEqual(sync(), []);
  assert.strictEqual(w.events().length, 2);
});

test('syncWaits changes nothing while bases.json may not be read', (t) => {
  const w = world(t);
  bs.recordFailing(w.dir, SLUG, failing({ tests: lines(2) }));
  bs.syncWaits({ dir: w.dir, now: T0, account: 'a1' });
  fs.writeFileSync(path.join(w.dir, bs.BASES_FILE), '{not json');
  assert.deepStrictEqual(bs.syncWaits({ dir: w.dir, now: T0, account: 'a1', say: () => {} }), []);
  assert.deepStrictEqual(Object.keys(events.readWaiting(w.dir)), ['base:' + SLUG]);
  assert.strictEqual(events.newestEvents(w.dir).filter((e) => e.kind === 'cleared').length, 0);
});

test('baseRunDue is the one due rule: moved head, an hour, or a judgment due; an unreadable head is said once and counts as not moved; retryFailing given its answer reads the head no more', async (t) => {
  const w = world(t);
  const ls = lines(2);
  const c2 = w.commit(failStatus(ls));
  w.head.value = c2;
  await w.enter(c2, 'tests', ls);
  const ask = () => bs.baseRunDue(w.ctx, { repo: SLUG, say: w.say });
  assert.deepStrictEqual(ask().due, false);
  assert.strictEqual(bs.baseRunDue(w.ctx, { repo: 'acme/none' }).due, false);
  w.head.value = w.commit(failStatus(ls));
  assert.deepStrictEqual([ask().due, ask().moved, ask().head], [true, true, w.head.value]);
  w.head.value = c2;
  w.clock.now += 61 * MIN;
  assert.deepStrictEqual([ask().due, ask().hour], [true, true]);
  w.clock.now -= 61 * MIN;
  w.head.fail = true;
  assert.deepStrictEqual([ask().due, ask().head], [false, null]);
  assert.strictEqual(w.said.filter((l) => l.includes('main\'s head could not be read')).length, 1);
  w.head.fail = false;
  const calls = () => pulls.branchHead.mock.calls.length;
  const before = calls();
  assert.strictEqual(await bs.retryFailing(w.ctx, { repo: SLUG, card: w.card, say: w.say, due: ask() }), 'idle');
  assert.strictEqual(calls() - before, 1, 'the ask read the head once, retryFailing with its answer none');
});

test('Review Focus 3: branchHead throwing every cycle is said once and the hourly rule still runs', async (t) => {
  const w = world(t);
  const ls = lines(2);
  const c2 = w.commit(failStatus(ls));
  w.head.value = c2;
  await w.enter(c2, 'tests', ls);
  w.head.fail = true;
  w.runs.length = 0;
  w.clock.now += 10 * MIN;
  assert.strictEqual(await w.retry(), 'idle');
  w.clock.now += 10 * MIN;
  assert.strictEqual(await w.retry(), 'idle');
  assert.deepStrictEqual(w.runs, []);
  w.clock.now += 40 * MIN;
  assert.strictEqual(await w.retry(), 'same');
  assert.deepStrictEqual(w.runs, [c2]);
  assert.strictEqual(w.said.filter((l) => l.includes('main\'s head could not be read')).length, 1);
});

test('AC16.1: a base run leaves an item\'s working copy branch, commit and tree unchanged', async (t) => {
  const w = world(t);
  const c1 = w.commit('pass');
  const item = ws.create({ exec: w.ctx.exec, github: w.ctx.github, slug: SLUG, itemDir: path.join(w.dir, 'items', 'widgets-7'), number: 7, run: 1, baseRef: 'trunk' });
  const snap = () => [w.sh(item.workDir, 'rev-parse', '--abbrev-ref', 'HEAD'), w.sh(item.workDir, 'rev-parse', 'HEAD'), w.sh(item.workDir, 'rev-parse', 'HEAD^{tree}'), w.sh(item.workDir, 'status', '--porcelain')];
  const before = snap();
  const c2 = w.commit(failStatus(lines(2)));
  const r = await bs.runBaseAt(w.ctx, { repo: SLUG, commit: c2, card: w.card });
  assert.strictEqual(r.outcome, 'failed');
  const p = await bs.runBaseAt(w.ctx, { repo: SLUG, commit: c1, card: w.card });
  assert.strictEqual(p.outcome, 'passed');
  assert.deepStrictEqual(snap(), before);
  assert.ok(fs.existsSync(path.join(w.dir, 'bases', 'acme-widgets', 'work')));
});

test('sweepCopies removes the folder of a repository that left the list', (t) => {
  const dir = tmp();
  for (const n of ['acme-widgets', 'acme-gadgets']) fs.mkdirSync(path.join(dir, 'bases', n, 'work'), { recursive: true });
  bs.sweepCopies(dir, ['acme/widgets']);
  assert.deepStrictEqual(fs.readdirSync(path.join(dir, 'bases')), ['acme-widgets']);
  bs.sweepCopies(dir, []);
  assert.deepStrictEqual(fs.readdirSync(path.join(dir, 'bases')), []);
  bs.sweepCopies(tmp(), []);
});

// ---- fix round 1 ----

test('a base that passed here and fails again is machine: no rerun, lastPassed the base, the block and the event', async (t) => {
  const w = world(t);
  const ls = lines(3);
  const c2 = w.commit(failStatus(ls));
  w.head.value = c2;
  w.pass(c2);
  await w.enter(c2, 'tests', ls);
  assert.deepStrictEqual(w.runs, [], 'the failing run is the rerun');
  const f = w.failing();
  assert.deepStrictEqual([f.changed, f.lastPassed, f.lastPassedRun, f.machineThen, f.machineNow], ['machine', c2, { tests: 3, same: true }, { ...FACTS, at: isoAt(T0 - 60 * MIN) }, FACTS]);
  const block = bs.failingBlock(SLUG, f, 2);
  assert.strictEqual(block[0], 'setup · ' + SLUG + ': main at ' + c2.slice(0, 7) + ' fails 3 tests on this machine');
  assert.strictEqual(block[1], '  main at ' + c2.slice(0, 7) + ' passed here on 2026-12-14 and fails now: this machine changed, not main');
  assert.strictEqual(block[2], '  no recorded fact differs from the last pass, on 2026-12-14');
  assert.strictEqual(block[3], '  the engine starts no visit in this repository until a base passes here · it tries again every hour');
  const [e] = w.events();
  assert.deepStrictEqual([e.changed, e.lastPassed, e.base], ['cannot-tell', null, c2]);
  assert.strictEqual(e.text, bs.waitingText(f));
  assert.ok(e.text.includes('this machine changed, not main'));
  valid(e);
  assert.deepStrictEqual(w.said, block);
});

test('an install failure on the base that passed here is machine too', async (t) => {
  const w = world(t, { card: CARD_INSTALL });
  const c2 = w.commit('pass', 'broken');
  w.head.value = c2;
  w.pass(c2);
  await w.enter(c2, 'install', []);
  const f = w.failing();
  assert.deepStrictEqual([f.changed, f.failure, f.lastPassedRun], ['machine', 'install', { tests: 0, same: true }]);
  const [e] = w.events();
  assert.deepStrictEqual([e.changed, e.lastPassed, e.failingTests], ['cannot-tell', null, 0]);
  valid(e);
});

test('a stop that kills the install gives interrupted, not a failed install', async (t) => {
  const w = world(t, { card: CARD_INSTALL });
  const c1 = w.commit('pass', 'ok');
  const sig = { aborted: false, reason: 'pause' };
  w.ctx.signal = sig;
  w.ctx.runInstallCommand = async () => { sig.aborted = true; return { outcome: 'failed', code: 137, output: 'killed' }; };
  assert.strictEqual((await bs.runBaseAt(w.ctx, { repo: SLUG, commit: c1, card: w.card })).outcome, 'interrupted');
  // the judge reads it as no verdict
  const c2 = w.commit(failStatus(lines(2)), 'ok');
  w.head.value = c2;
  w.pass(c1);
  sig.aborted = false;
  await w.enter(c2, 'tests', lines(2));
  const f = w.failing();
  assert.deepStrictEqual([f.changed, f.rejudge, f.lastPassed], ['cannot-tell', true, c1]);
  // and a retry's main run writes nothing
  const before = readText(path.join(w.dir, bs.BASES_FILE));
  sig.aborted = false;
  w.clock.now += 61 * MIN;
  assert.strictEqual(await w.retry(), 'interrupted');
  assert.strictEqual(readText(path.join(w.dir, bs.BASES_FILE)), before);
});

test('entering with another verdict keeps the original since', async (t) => {
  const w = world(t);
  const c2 = w.commit(failStatus(lines(2)));
  w.head.value = c2;
  await w.enter(c2, 'tests', lines(2));
  w.clock.now += 5 * MIN;
  assert.deepStrictEqual(await w.enter(c2, 'tests', lines(3, 'b')), { started: true });
  assert.strictEqual(w.failing().since, isoAt(T0));
  assert.strictEqual(w.failing().triedAt, isoAt(T0 + 5 * MIN));
});

test('an open wait with no recorded base ends without a cleared event, said once', (t) => {
  const w = world(t);
  const scope = 'base:' + SLUG;
  const event = { kind: 'waiting', repo: SLUG, item: null, reason: 'setup', cause: 'base-failed', changed: 'main', failure: 'tests', lastPassed: F, failingTests: 1, text: 'x' };
  events.startWait({ dir: w.dir, scope, event, now: T0, account: 'a1', validate: () => ({ ok: true }) });
  const said = [];
  const sync = () => bs.syncWaits({ dir: w.dir, now: T0, account: 'a1', say: (x) => said.push(x) });
  assert.deepStrictEqual(sync(), []);
  assert.deepStrictEqual(events.readWaiting(w.dir), {});
  assert.strictEqual(events.newestEvents(w.dir).filter((e) => e.kind === 'cleared').length, 0);
  events.startWait({ dir: w.dir, scope, event, now: T0, account: 'a1', validate: () => ({ ok: true }) });
  sync();
  assert.strictEqual(said.length, 1);
  assert.ok(!said[0].includes('undefined'));
});

test('a passing main run whose write is refused is not cleared, and says so', async (t) => {
  const w = world(t);
  const ls = lines(2);
  const c2 = w.commit(failStatus(ls));
  w.head.value = c2;
  await w.enter(c2, 'tests', ls);
  const c3 = w.commit('pass');
  w.head.value = c3;
  const inner = w.ctx.runTestCommand;
  w.ctx.runTestCommand = async (a) => { const r = await inner(a); fs.writeFileSync(path.join(w.dir, bs.BASES_FILE), '{not json'); return r; };
  w.clock.now += MIN;
  assert.strictEqual(await w.retry(), 'blocked');
  assert.ok(w.said.some((l) => l.includes('may not be written')), w.said.join('\n'));
  assert.strictEqual(events.newestEvents(w.dir).filter((e) => e.kind === 'cleared').length, 0);
});

test('a test command that cannot be run, with no stop, is unrunnable with its detail', async (t) => {
  const w = world(t);
  const c1 = w.commit('pass');
  w.ctx.runTestCommand = async () => { throw new Error('no sandbox here'); };
  const r = await bs.runBaseAt(w.ctx, { repo: SLUG, commit: c1, card: w.card });
  assert.deepStrictEqual([r.outcome, r.failure, r.tests], ['unrunnable', null, []]);
  assert.ok(r.detail.includes('the test command could not be started: no sandbox here'), r.detail);
});

// ---- review (#7000) ----

test('sweepCopies leaves a folder it cannot delete for the next cycle and throws nothing', (t) => {
  const dir = tmp();
  fs.mkdirSync(path.join(dir, 'bases', 'acme-gadgets', 'work'), { recursive: true });
  t.mock.method(fs, 'rmSync', () => { throw Object.assign(new Error('resource busy'), { code: 'EBUSY' }); });
  assert.doesNotThrow(() => bs.sweepCopies(dir, []));
  t.mock.restoreAll();
  assert.deepStrictEqual(fs.readdirSync(path.join(dir, 'bases')), ['acme-gadgets']);
  bs.sweepCopies(dir, []);
  assert.deepStrictEqual(fs.readdirSync(path.join(dir, 'bases')), []);
});

test('a bases.json that is a link is refused, not followed: it reads as empty and is never written through', { skip: process.platform === 'win32' && 'symlinks need privileges on windows' }, () => {
  const dir = tmp();
  const target = path.join(tmp(), 'elsewhere.json');
  const text = JSON.stringify({ v: 1, repos: { [REPO]: { lastPass: null, failing: failing() } } });
  fs.writeFileSync(target, text);
  fs.symlinkSync(target, path.join(dir, bs.BASES_FILE));
  const said = [];
  assert.strictEqual(bs.failingOf(dir, REPO, { say: (l) => said.push(l) }), null);
  assert.ok(said.some((l) => l.includes('cannot be read')), said.join('\n'));
  assert.strictEqual(bs.recordFailing(dir, REPO, failing()), false);
  assert.strictEqual(fs.readFileSync(target, 'utf8'), text);
});

test('a reader with no printer leaves the said-once line for a later caller that can print', () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, bs.BASES_FILE), '{not json');
  assert.deepStrictEqual(bs.readBases(dir), { v: 1, repos: {} });
  const said = [];
  bs.failingOf(dir, REPO, { say: (l) => said.push(l) });
  assert.deepStrictEqual(said, [`${bs.BASES_FILE} does not parse: the engine treats it as empty and leaves it alone`]);
});

test('an unrunnable base keeps its detail unscrubbed: the item\'s wait and the printer scrub it for their own audience', async (t) => {
  const w = world(t);
  const c1 = w.commit('pass');
  w.ctx.scrub = () => '<scrubbed>';
  w.ctx.runTestCommand = async () => { throw new Error('no sandbox in /Users/someone/engine'); };
  const r = await bs.runBaseAt(w.ctx, { repo: SLUG, commit: c1, card: w.card });
  assert.strictEqual(r.outcome, 'unrunnable');
  assert.ok(r.detail.includes('no sandbox in /Users/someone/engine'), r.detail);
});

// ---- the failing-base issue (#7001): the three block forms and the three calls ----

test('the issue line: main form third line, machine form prefixes the detection, cannot-tell form after the second', () => {
  assert.deepStrictEqual(bs.failingBlock(REPO, failing({ issue: 6990 }), 7), [FIRST, '  the last base that passed here, f3c2d10, still passes: main changed',
    '  issue #6990 is filed · add `ready` and the grant, and the session lane builds the fix at its next pull', ...TAIL_MAIN]);
  const machine = bs.failingBlock(REPO, failing({ issue: 6991, changed: 'machine', lastPassedRun: { tests: 11, same: true }, machineThen: THEN, machineNow: facts('2.48.0', '27.3', '22.1.0') }), 7);
  assert.deepStrictEqual(machine, [FIRST, '  the last base that passed here, f3c2d10, fails the same 11 now: this machine changed, not main',
    '  issue #6991 is filed · differs from the last pass, on 2026-12-14: git 2.47.1 → 2.48.0 · the system 27.2 → 27.3', TAIL_MACHINE]);
  const same = bs.failingBlock(REPO, failing({ issue: 6991, changed: 'machine', lastPassedRun: { tests: 11, same: true }, machineThen: THEN, machineNow: THEN }), 7);
  assert.strictEqual(same[2], '  issue #6991 is filed · no recorded fact differs from the last pass, on 2026-12-14');
  assert.deepStrictEqual(bs.failingBlock(REPO, failing({ issue: 6992, changed: 'cannot-tell', lastPassed: null }), 7),
    [FIRST, '  no base has passed on this machine yet: the engine cannot tell whether main or this machine changed',
      '  issue #6992 is filed · add `ready` and the grant, or repair the machine', ...TAIL_MAIN]);
  assert.strictEqual(bs.failingBlock(REPO, failing({ issue: 'x' }), 7).length, 4, 'a non-integer issue prints no line');
  assert.strictEqual(bs.waitingText(failing({ issue: 6990 })), bs.waitingText(failing()), 'the event text carries no issue line');
});

test('recordIssue sets the fields on the failing entry, and is false with none', async (t) => {
  const w = world(t);
  assert.strictEqual(bs.recordIssue(w.dir, SLUG, { issue: 5 }), false);
  const ls = lines(2);
  const c2 = w.commit(failStatus(ls));
  w.head.value = c2;
  await w.enter(c2, 'tests', ls);
  assert.strictEqual(bs.recordIssue(w.dir, SLUG, { issue: 5, filedTests: 'k', filedChanged: 'main' }), true);
  const f = w.failing();
  assert.deepStrictEqual([f.issue, f.filedTests, f.filedChanged], [5, 'k', 'main']);
});

test('enterFailing calls onFailing once, before the block prints, and record writes the issue onto the entry', async (t) => {
  const w = world(t);
  w.issueCalls.onFailing = async (ctx, args) => {
    w.calls.push({ name: 'onFailing', args });
    assert.deepStrictEqual(w.said, [], 'the block is not printed yet');
    assert.strictEqual(args.record({ issue: 6990, filedTests: 'k', filedChanged: 'main' }), true);
  };
  const ls = lines(2);
  const c2 = w.commit(failStatus(ls));
  w.head.value = c2;
  await w.enter(c2, 'tests', ls);
  assert.deepStrictEqual(w.calls.map((c) => c.name), ['onFailing']);
  const a = w.calls[0].args;
  assert.deepStrictEqual([a.repo, a.held, a.failing.base, typeof a.say], [SLUG, 0, c2, 'function']);
  assert.ok(w.said.includes('  issue #6990 is filed · add `ready` and the grant, or repair the machine'), w.said.join('\n'));
  await w.enter(c2, 'tests', ls);
  assert.strictEqual(w.calls.length, 1, 'the same verdict calls nothing');
});

test('an enterFailing whose rerun of the last pass is interrupted calls no issue; the retry that settles it files it in the settled form', async (t) => {
  const w = world(t);
  const c1 = w.commit('pass');
  const ls = lines(2);
  const c2 = w.commit(failStatus(ls));
  w.head.value = c2;
  w.pass(c1);
  w.interrupt.on = true;
  await w.enter(c2, 'tests', ls);
  assert.strictEqual(w.failing().rejudge, true);
  assert.deepStrictEqual(w.calls, [], 'a provisional verdict files nothing');
  w.interrupt.on = false;
  w.clock.now += MIN;
  assert.strictEqual(await w.retry(), 'changed');
  assert.deepStrictEqual(w.calls.map((c) => c.name), ['onFailing']);
  assert.deepStrictEqual([w.calls[0].args.failing.changed, w.calls[0].args.failing.rejudge], ['main', false]);
});

test('a changed verdict found by a retry keeps the issue the earlier failing state filed', async (t) => {
  const w = world(t);
  const c2 = w.commit(failStatus(lines(2)));
  w.head.value = c2;
  await w.enter(c2, 'tests', lines(2));
  bs.recordIssue(w.dir, SLUG, { issue: 8, filedTests: 'k', filedChanged: 'main' });
  const c3 = w.commit(failStatus(lines(3, 'b')));
  w.head.value = c3;
  w.clock.now += MIN;
  assert.strictEqual(await w.retry(), 'changed');
  assert.deepStrictEqual([w.failing().issue, w.failing().filedTests], [8, 'k']);
  assert.deepStrictEqual(w.calls.map((c) => c.name), ['onFailing', 'onFailing']);
  assert.strictEqual(w.calls[1].args.failing.issue, 8);
});

test('retryFailing routes same to onRetried, changed to onFailing, a pass to onPassed before the entry goes, and an interrupted run to none', async (t) => {
  const w = world(t);
  const ls = lines(2);
  const c2 = w.commit(failStatus(ls));
  w.head.value = c2;
  await w.enter(c2, 'tests', ls);
  w.calls.length = 0;
  w.clock.now += 61 * MIN;
  w.interrupt.on = true;
  assert.strictEqual(await w.retry(), 'interrupted');
  assert.deepStrictEqual(w.calls, [], 'an interrupted run calls nothing');
  w.interrupt.on = false;
  assert.strictEqual(await w.retry(), 'same');
  assert.deepStrictEqual(w.calls.map((c) => c.name), ['onRetried']);
  const c3 = w.commit(failStatus(lines(3, 'b')));
  w.head.value = c3;
  w.clock.now += MIN;
  assert.strictEqual(await w.retry(), 'changed');
  assert.deepStrictEqual(w.calls.map((c) => c.name), ['onRetried', 'onFailing']);
  const c4 = w.commit('pass');
  w.head.value = c4;
  w.clock.now += MIN;
  let atCall = null;
  w.issueCalls.onPassed = async (ctx, args) => { atCall = { failing: w.failing(), args }; w.calls.push({ name: 'onPassed', args }); };
  assert.strictEqual(await w.retry(), 'cleared');
  assert.deepStrictEqual(w.calls.map((c) => c.name), ['onRetried', 'onFailing', 'onPassed']);
  assert.ok(atCall.failing, 'the failing entry is still there when onPassed runs');
  assert.strictEqual(atCall.args.failing.base, c4, 'onPassed gets the base that passed');
});

test('a passed base whose issue could not be closed clears failing, keeps closePending, and a later cycle closes it', async (t) => {
  const w = world(t);
  const c2 = w.commit(failStatus(lines(2)));
  w.head.value = c2;
  await w.enter(c2, 'tests', lines(2));
  bs.recordIssue(w.dir, SLUG, { issue: 8, filedTests: 'k', filedChanged: 'main' });
  const c3 = w.commit('pass');
  w.head.value = c3;
  w.clock.now += MIN;
  w.issueCalls.onPassed = async () => false;
  assert.strictEqual(await w.retry(), 'cleared');
  assert.strictEqual(w.failing(), null);
  assert.deepStrictEqual(bs.readBases(w.dir).repos[SLUG].closePending, { issue: 8, base: c3, filedTests: 'k', filedChanged: 'main', triedAt: isoAt(w.clock.now) });
  const seen = [];
  w.issueCalls.onPassed = async (_ctx, args) => { seen.push(args.failing); return true; };
  assert.strictEqual(await bs.retryPendingClose(w.ctx, { repo: SLUG, say: w.say }), 'pending', 'not before the hour is out');
  assert.deepStrictEqual(seen, [], 'no call inside the hour');
  w.clock.now += 61 * MIN;
  w.issueCalls.onPassed = async (_ctx, args) => { seen.push(args.failing); return false; };
  assert.strictEqual(await bs.retryPendingClose(w.ctx, { repo: SLUG, say: w.say }), 'pending');
  assert.ok(bs.closePendingOf(w.dir, SLUG), 'still held');
  w.clock.now += 61 * MIN;
  assert.deepStrictEqual([seen[0].issue, seen[0].base], [8, c3]);
  w.issueCalls.onPassed = async () => true;
  w.clock.now += 61 * MIN;
  assert.strictEqual(await bs.retryPendingClose(w.ctx, { repo: SLUG, say: w.say }), 'closed');
  assert.strictEqual(bs.closePendingOf(w.dir, SLUG), null);
  assert.strictEqual('closePending' in bs.readBases(w.dir).repos[SLUG], false);
  assert.strictEqual(await bs.retryPendingClose(w.ctx, { repo: SLUG, say: w.say }), 'none');
});

test('a new failure while closePending is held follows its issue and clears it', async (t) => {
  const w = world(t);
  const c2 = w.commit(failStatus(lines(2)));
  w.head.value = c2;
  await w.enter(c2, 'tests', lines(2));
  bs.recordIssue(w.dir, SLUG, { issue: 8, filedTests: 'k', filedChanged: 'main' });
  const c3 = w.commit('pass');
  w.head.value = c3;
  w.clock.now += MIN;
  w.issueCalls.onPassed = async () => false;
  await w.retry();
  w.calls.length = 0;
  const other = lines(3, 'b');
  const c4 = w.commit(failStatus(other));
  w.head.value = c4;
  assert.deepStrictEqual(await w.enter(c4, 'tests', other), { started: true });
  assert.deepStrictEqual([w.failing().issue, w.failing().filedTests, w.failing().filedChanged], [8, undefined, undefined], 'only the number: follow must tell the issue this failure');
  assert.strictEqual(bs.closePendingOf(w.dir, SLUG), null);
  assert.deepStrictEqual(w.calls.map((c) => [c.name, c.args.failing.issue]), [['onFailing', 8]]);
});

test('a close that stays pending is stamped again, and a pass with no issue number records no closePending', async (t) => {
  const w = world(t);
  const c2 = w.commit(failStatus(lines(2)));
  w.head.value = c2;
  await w.enter(c2, 'tests', lines(2));
  bs.recordIssue(w.dir, SLUG, { issue: 8, filedTests: 'k', filedChanged: 'main' });
  const c3 = w.commit('pass');
  w.head.value = c3;
  w.clock.now += MIN;
  w.issueCalls.onPassed = async () => false;
  await w.retry();
  w.clock.now += 61 * MIN;
  assert.strictEqual(await bs.retryPendingClose(w.ctx, { repo: SLUG, say: w.say }), 'pending');
  assert.strictEqual(bs.readBases(w.dir).repos[SLUG].closePending.triedAt, isoAt(w.clock.now));

  const v = world(t);
  const d2 = v.commit(failStatus(lines(2)));
  v.head.value = d2;
  await v.enter(d2, 'tests', lines(2));
  const d3 = v.commit('pass');
  v.head.value = d3;
  v.clock.now += MIN;
  v.issueCalls.onPassed = async () => false;
  assert.strictEqual(await v.retry(), 'cleared');
  assert.strictEqual('closePending' in bs.readBases(v.dir).repos[SLUG], false, 'no issue: nothing to close later');
});

test('an unrunnable retry calls nothing', async (t) => {
  const w = world(t);
  const c2 = w.commit(failStatus(lines(2)));
  w.head.value = c2;
  await w.enter(c2, 'tests', lines(2));
  w.calls.length = 0;
  w.head.value = '1'.repeat(40);
  w.clock.now += MIN;
  assert.strictEqual(await w.retry(), 'unrunnable');
  assert.deepStrictEqual(w.calls, []);
});

test('enterFailing with another verdict carries the earlier entry\'s issue fields into the new entry and onFailing', async (t) => {
  const w = world(t);
  const c2 = w.commit(failStatus(lines(2)));
  w.head.value = c2;
  await w.enter(c2, 'tests', lines(2));
  bs.recordIssue(w.dir, SLUG, { issue: 8, filedTests: 'k', filedChanged: 'main' });
  w.calls.length = 0;
  const other = lines(3, 'b');
  const c3 = w.commit(failStatus(other));
  w.head.value = c3;
  assert.deepStrictEqual(await w.enter(c3, 'tests', other), { started: true });
  assert.deepStrictEqual(w.failing().tests, other);
  assert.deepStrictEqual([w.failing().issue, w.failing().filedTests, w.failing().filedChanged], [8, 'k', 'main']);
  assert.deepStrictEqual(w.calls.map((c) => c.name), ['onFailing']);
  assert.strictEqual(w.calls[0].args.failing.issue, 8);
});

test('a retry that only judges again and is interrupted again calls none of the three hooks', async (t) => {
  const w = world(t);
  const c1 = w.commit('pass');
  const c2 = w.commit(failStatus(lines(2)));
  w.head.value = c2;
  w.pass(c1);
  w.interrupt.on = true;
  await w.enter(c2, 'tests', lines(2));
  assert.strictEqual(w.failing().rejudge, true);
  w.calls.length = 0;
  w.clock.now += MIN;
  assert.strictEqual(await w.retry(), 'interrupted');
  assert.strictEqual(w.failing().rejudge, true);
  assert.deepStrictEqual(w.calls, []);
});

test('a same-verdict retry whose write bases.json refuses calls no hook', async (t) => {
  const w = world(t);
  const ls = lines(2);
  const c2 = w.commit(failStatus(ls));
  w.head.value = c2;
  await w.enter(c2, 'tests', ls);
  w.calls.length = 0;
  const run = w.ctx.runTestCommand;
  // the file turns unreadable between the due check and the write
  w.ctx.runTestCommand = async (a) => { fs.writeFileSync(path.join(w.dir, bs.BASES_FILE), 'not json'); return run(a); };
  w.clock.now += 61 * MIN;
  assert.strictEqual(await w.retry(), 'same');
  assert.deepStrictEqual(w.calls, []);
});

// ---- fix runs (#7002) ----

const FIXROW = (extra) => ({ issue: 7000, pr: 71, head: 'h1', outcome: 'running', notRun: [], at: '2026-12-14T09:00:00.000Z', failing: [], n: 0, k: null, install: false, detail: null, commented: false, ...extra });

test('AC9.1: recordFixRun keeps one row per pr and head, and clearFailing leaves fixRuns', () => {
  const dir = tmp();
  assert.strictEqual(bs.recordFixRun(dir, REPO, FIXROW()), true);
  assert.strictEqual(bs.recordFixRun(dir, REPO, FIXROW({ outcome: 'passed' })), true);
  assert.strictEqual(bs.recordFixRun(dir, REPO, FIXROW({ pr: 72 })), true);
  bs.recordFailing(dir, REPO, failing());
  bs.clearFailing(dir, REPO);
  const rows = bs.fixRunsOf(dir, REPO, 7000);
  assert.deepStrictEqual(rows.map((r) => [r.pr, r.head, r.outcome]), [[71, 'h1', 'passed'], [72, 'h1', 'running']]);
  assert.deepStrictEqual(bs.fixRunsOf(dir, REPO, 9), []);
  assert.deepStrictEqual(bs.fixRunsOf(dir, 'other/repo', 7000), []);
});

test('fixRunsOf with no issue lists the rows of every issue, also after clearFailing', () => {
  const dir = tmp();
  bs.recordFailing(dir, REPO, failing());
  bs.recordFixRun(dir, REPO, FIXROW());
  bs.recordFixRun(dir, REPO, FIXROW({ issue: 8000, pr: 81 }));
  bs.clearFailing(dir, REPO);
  assert.deepStrictEqual(bs.fixRunsOf(dir, REPO).map((r) => r.pr).sort(), [71, 81]);
  assert.deepStrictEqual(bs.fixRunsOf(dir, REPO, null).length, 2);
});

test('recordFixRun on a blocked bases.json writes nothing and answers false', () => {
  const dir = tmp();
  const file = path.join(dir, bs.BASES_FILE);
  fs.writeFileSync(file, 'not json');
  assert.strictEqual(bs.recordFixRun(dir, REPO, FIXROW()), false);
  assert.strictEqual(bs.dropFixRun(dir, REPO, { issue: 7000, pr: 71, head: 'h1' }), false);
  assert.strictEqual(fs.statSync(file).size, 'not json'.length, 'the file is left as it was');
  assert.deepStrictEqual(bs.fixRunsOf(dir, REPO), []);
});

test('dropFixRun removes only the named row', () => {
  const dir = tmp();
  bs.recordFixRun(dir, REPO, FIXROW());
  bs.recordFixRun(dir, REPO, FIXROW({ head: 'h2' }));
  bs.recordFixRun(dir, REPO, FIXROW({ pr: 72 }));
  assert.strictEqual(bs.dropFixRun(dir, REPO, { issue: 7000, pr: 71, head: 'h1' }), true);
  assert.deepStrictEqual(bs.fixRunsOf(dir, REPO, 7000).map((r) => [r.pr, r.head]), [[71, 'h2'], [72, 'h1']]);
  assert.strictEqual(bs.dropFixRun(dir, REPO, { issue: 7000, pr: 99, head: 'zz' }), false);
});

test('runBaseAt passes baseRef to baseCopyAt and runs the command a function returns for the work folder', async (t) => {
  const w = world(t);
  const c1 = w.commit('pass');
  const gits = [];
  const exec = w.ctx.exec;
  w.ctx.exec = (f, a, o) => { gits.push(a.join(' ')); return exec(f, a, o); };
  const seen = [];
  const run = w.ctx.runTestCommand;
  w.ctx.runTestCommand = async (a) => { seen.push(a.command); return run(a); };
  const defaultRef = w.ctx.github.defaultBranch;
  w.ctx.github.defaultBranch = () => { throw new Error('the default branch must not be asked'); };
  let given = null;
  const r = await bs.runBaseAt(w.ctx, { repo: SLUG, commit: c1, card: w.card, baseRef: 'trunk', command: (workDir) => { given = workDir; return 'npm run only-this'; } });
  w.ctx.github.defaultBranch = defaultRef;
  assert.strictEqual(r.outcome, 'passed');
  assert.ok(given && given.endsWith('work'), String(given));
  assert.deepStrictEqual(seen, ['npm run only-this']);
  assert.ok(gits.some((g) => g.includes('trunk')), gits.join('\n'));
});

test('runBaseAt with a command function returning null runs nothing and answers unrunnable', async (t) => {
  const w = world(t);
  const c1 = w.commit('pass');
  const r = await bs.runBaseAt(w.ctx, { repo: SLUG, commit: c1, card: w.card, command: () => null });
  assert.deepStrictEqual([r.outcome, r.failure, r.tests, r.detail], ['unrunnable', null, [], 'no test command to run']);
  assert.ok(Number.isFinite(r.endedAt));
  assert.deepStrictEqual(w.runs, []);
});

test('runBaseAt with a command function that throws answers unrunnable with the error text', async (t) => {
  const w = world(t);
  const c1 = w.commit('pass');
  const r = await bs.runBaseAt(w.ctx, { repo: SLUG, commit: c1, card: w.card, command: () => { throw new Error('no package.json here'); } });
  assert.strictEqual(r.outcome, 'unrunnable');
  assert.ok(r.detail.includes('no package.json here'), r.detail);
  assert.deepStrictEqual(w.runs, []);
});

test('runBaseAt with a command function returning undefined, an empty or a non-string value runs nothing and answers unrunnable', async (t) => {
  const w = world(t);
  const c1 = w.commit('pass');
  for (const bad of [undefined, '', 7, {}]) {
    const r = await bs.runBaseAt(w.ctx, { repo: SLUG, commit: c1, card: w.card, command: () => bad });
    assert.deepStrictEqual([r.outcome, r.detail], ['unrunnable', 'no test command to run'], String(bad));
  }
  assert.deepStrictEqual(w.runs, []);
});

test('runBaseAt keeps the WorkspaceError code of a copy that could not be had, and null for any other cause (#7002)', async (t) => {
  const w = world(t);
  const c1 = w.commit('pass');
  assert.strictEqual((await bs.runBaseAt(w.ctx, { repo: SLUG, commit: c1, card: w.card })).outcome, 'passed', 'the copy is cloned');
  const lost = await bs.runBaseAt(w.ctx, { repo: SLUG, commit: 'f'.repeat(40), card: w.card });
  assert.deepStrictEqual([lost.outcome, lost.code], ['unrunnable', 'lost']);
  const exec = w.ctx.exec;
  w.ctx.exec = (f, a, o) => (f === 'git' && a.includes('fetch') ? { code: 128, signal: null, stdout: '', stderr: 'fatal: unable to access', error: null } : exec(f, a, o));
  const fetch = await bs.runBaseAt(w.ctx, { repo: SLUG, commit: c1, card: w.card });
  assert.deepStrictEqual([fetch.outcome, fetch.code], ['unrunnable', 'fetch-failed']);
  w.ctx.exec = exec;
  const thrown = await bs.runBaseAt(w.ctx, { repo: SLUG, commit: c1, card: w.card, command: () => { throw new Error('no package.json here'); } });
  assert.deepStrictEqual([thrown.outcome, thrown.code], ['unrunnable', null]);
  const defaultRef = w.ctx.github.defaultBranch;
  w.ctx.github.defaultBranch = () => { throw new Error('no default branch'); };
  const other = await bs.runBaseAt(w.ctx, { repo: SLUG, commit: c1, card: w.card });
  w.ctx.github.defaultBranch = defaultRef;
  assert.deepStrictEqual([other.outcome, other.code], ['unrunnable', null]);
});

test('runBaseAt runs a string command as given', async (t) => {
  const w = world(t);
  const c1 = w.commit('pass');
  const seen = [];
  const run = w.ctx.runTestCommand;
  w.ctx.runTestCommand = async (a) => { seen.push(a.command); return run(a); };
  const r = await bs.runBaseAt(w.ctx, { repo: SLUG, commit: c1, card: w.card, command: 'npm run as-given' });
  assert.strictEqual(r.outcome, 'passed');
  assert.deepStrictEqual(seen, ['npm run as-given']);
});

test('recordFixRun refuses a row without an integer issue and pr or a head, and writes nothing', () => {
  const dir = tmp();
  for (const bad of [{ issue: null }, { issue: '7000' }, { pr: undefined }, { pr: 1.5 }, { head: '' }, { head: undefined }]) {
    assert.strictEqual(bs.recordFixRun(dir, REPO, FIXROW(bad)), false, JSON.stringify(bad));
  }
  assert.strictEqual(fs.existsSync(path.join(dir, bs.BASES_FILE)), false);
});

test('dropFixRun deletes the issue key once no rows remain', () => {
  const dir = tmp();
  bs.recordFixRun(dir, REPO, FIXROW());
  assert.strictEqual(bs.dropFixRun(dir, REPO, { issue: 7000, pr: 71, head: 'h1' }), true);
  assert.deepStrictEqual(bs.readBases(dir).repos[REPO].fixRuns, {});
});

test('runBaseAt with an empty string command runs nothing and answers unrunnable', async (t) => {
  const w = world(t);
  const c1 = w.commit('pass');
  const r = await bs.runBaseAt(w.ctx, { repo: SLUG, commit: c1, card: w.card, command: '' });
  assert.deepStrictEqual([r.outcome, r.detail], ['unrunnable', 'no test command to run']);
  assert.deepStrictEqual(w.runs, []);
});
