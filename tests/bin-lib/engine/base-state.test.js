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
  assert.strictEqual(fs.readFileSync(path.join(dir, bs.BASES_FILE), 'utf8'), text);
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
  assert.strictEqual(fs.readFileSync(path.join(dir, bs.BASES_FILE), 'utf8'), '{not json');
  assert.deepStrictEqual(bs.readBases(tmp()), { v: 1, repos: {} });
});

test('AC17.1: machineFacts reads git through the run seam and the system as os.release major.minor', () => {
  const calls = [];
  const run = (file, args) => { calls.push([file, args]); return { code: 0, stdout: 'git version 2.47.1\n', stderr: '', error: null }; };
  assert.deepStrictEqual(bs.machineFacts({ run, release: () => '27.2.0', version: 'v22.1.0' }), { git: '2.47.1', system: '27.2', node: '22.1.0' });
  assert.deepStrictEqual(calls, [['git', ['--version']]]);
  assert.strictEqual(bs.machineFacts({ run: () => ({ code: 0, stdout: 'git version 2.39.3 (Apple Git-145)' }) }).git, '2.39.3');
  assert.strictEqual(bs.machineFacts({ run: () => ({ code: null, stdout: '', error: 'ENOENT' }) }).git, null);
  assert.strictEqual(bs.machineFacts({ run: () => { throw new Error('x'); } }).git, null);
  assert.strictEqual(bs.machineFacts({ run, release: () => 'weird' }).system, null);
});

test('baseDirOf and the constants', () => {
  assert.strictEqual(bs.baseDirOf('/e', 'thn-inc/claude-tweaks'), path.join('/e', 'bases', 'thn-inc-claude-tweaks'));
  assert.strictEqual(bs.BASE_RETRY_MS, 3600000);
});
