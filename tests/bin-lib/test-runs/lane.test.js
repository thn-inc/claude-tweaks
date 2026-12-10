'use strict';
// The test path's lane decisions (#6860): limit, mode, the ancestry look, the call's name, the gate's weight.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { scratchDir } = require('../../helpers/tmp-dir');
const { initRepo } = require('../../helpers/git-fixtures');
const { laneFixture, laneChildEnv } = require('../../helpers/lane-fixture');
const lane = require('../../../plugin/bin/lib/test-runs/lane');
const { commandsOf } = require('../../../plugin/bin/lib/lane/names');
const { repositoryOf } = require('../../../plugin/bin/lib/lane/paths');

const { repositorySetLimit, readLimitSet, laneHoldsCall, laneMode, ownCallName, gateWeight } = lane;
const POSIX = { skip: process.platform === 'win32' };
const ENTRY = { v: 1, id: 'E1', kind: 'call', state: 'running', pid: 1, shellPid: 2 };

function clock() {
  const c = { t: 0 };
  c.now = () => c.t;
  c.sleep = (ms) => { c.t += ms; };
  return c;
}

function repoDir() {
  const dir = scratchDir('ct-lane-name-', { realpath: true });
  initRepo(dir, { name: 'T', email: 't@example.com' });
  return dir;
}

test('AC1.1 AC1.2: repositorySetLimit — a declared count, any non-default source, invalid and unreadable are limits', () => {
  assert.equal(repositorySetLimit({ declaredSlots: 1, policyEntry: { value: 1, source: 'default' } }), true);
  for (const source of ['policy', 'factory', 'run-config']) {
    assert.equal(repositorySetLimit({ declaredSlots: null, policyEntry: { value: 1, source } }), true, source);
  }
  assert.equal(repositorySetLimit({ declaredSlots: null, policyEntry: { value: 1, source: 'default', invalid: true } }), true);
  assert.equal(repositorySetLimit({ declaredSlots: null, policyEntry: null }), true);
  assert.equal(repositorySetLimit({ declaredSlots: null, policyEntry: { value: 1, source: 'default' } }), false);
});

test('readLimitSet reads the declaration and the policy key of the folder it is given', () => {
  const home = scratchDir('ct-lane-home-', { realpath: true });
  const env = { HOME: home, USERPROFILE: home };
  const write = (root, rel, text) => {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), text);
  };
  const empty = scratchDir('ct-lane-limit-', { realpath: true });
  assert.equal(readLimitSet({ root: empty, env }), false);
  const policy = scratchDir('ct-lane-limit-', { realpath: true });
  write(policy, '.claude-tweaks/policy.yml', 'verify-suite-slots: 1\n');
  assert.equal(readLimitSet({ root: policy, env }), true);
  const declared = scratchDir('ct-lane-limit-', { realpath: true });
  write(declared, '.claude-tweaks/verify-scope.json', JSON.stringify({ checks: { tests: 'npm test' }, rules: [], concurrency: { suiteSlots: 2 } }));
  assert.equal(readLimitSet({ root: declared, env }), true);
});

test('readLimitSet: a declaration that exists but is malformed or invalid is a limit; a missing one is not', () => {
  const home = scratchDir('ct-lane-home-', { realpath: true });
  const env = { HOME: home, USERPROFILE: home };
  const withFile = (text) => {
    const root = scratchDir('ct-lane-limit-', { realpath: true });
    if (text !== null) {
      fs.mkdirSync(path.join(root, '.claude-tweaks'), { recursive: true });
      fs.writeFileSync(path.join(root, '.claude-tweaks', 'verify-scope.json'), text);
    }
    return root;
  };
  assert.equal(readLimitSet({ root: withFile('{ not json'), env }), true);
  assert.equal(readLimitSet({ root: withFile(JSON.stringify({ checks: 'nope', rules: 3 })), env }), true);
  assert.equal(readLimitSet({ root: withFile(null), env }), false);
});

test('AC3.1: an entry that appears 600 ms after the first look is found', () => {
  const c = clock();
  const pids = [];
  const deps = {
    now: c.now, sleep: c.sleep, effectiveMode: () => ({ mode: 'holding' }),
    findHoldingEntry: ({ pid }) => { pids.push(pid); return c.t >= 600 ? ENTRY : null; },
  };
  assert.equal(laneHoldsCall({ pid: 4242, env: {}, limitSet: false, deps }), ENTRY);
  assert.equal(c.t, 600);
  assert.ok(pids.length > 1);
  assert.ok(pids.every((p) => p === 4242));
});

test('AC3.2: no entry by 1,000 ms answers null after exactly 1,000 fake ms', () => {
  const c = clock();
  const deps = { now: c.now, sleep: c.sleep, effectiveMode: () => ({ mode: 'holding' }), findHoldingEntry: () => null };
  assert.equal(laneHoldsCall({ pid: 4242, env: {}, limitSet: false, deps }), null);
  assert.equal(c.t, 1000);
});

test('AC4.1 AC4.2 AC4.6 AC4.8: off, recording and a set limit never look and spend 0 ms', () => {
  const cases = [
    { mode: 'off', limitSet: false },
    { mode: 'recording', limitSet: false },
    { mode: 'holding', limitSet: true },
  ];
  for (const { mode, limitSet } of cases) {
    const c = clock();
    let calls = 0;
    const deps = { now: c.now, sleep: c.sleep, effectiveMode: () => ({ mode }), findHoldingEntry: () => { calls += 1; return ENTRY; } };
    assert.equal(laneHoldsCall({ pid: 1, env: {}, limitSet, deps }), null, mode + ' ' + limitSet);
    assert.equal(calls, 0, mode + ' ' + limitSet);
    assert.equal(c.t, 0, mode + ' ' + limitSet);
  }
});

test('AC4.3 AC4.8: CI set reads as off with a real holding mode file — no look, 0 ms', POSIX, () => {
  const fx = laneFixture({ mode: 'holding' });
  const c = clock();
  let calls = 0;
  const deps = { now: c.now, sleep: c.sleep, platform: 'darwin', findHoldingEntry: () => { calls += 1; return ENTRY; } };
  const withCi = { ...fx.env, CI: '1' };
  assert.equal(laneMode({ env: withCi, deps }), 'off');
  assert.equal(laneHoldsCall({ pid: 1, env: withCi, limitSet: false, deps }), null);
  assert.equal(calls, 0);
  assert.equal(c.t, 0);
  assert.equal(laneMode({ env: laneChildEnv({ ...fx.env, CI: '1' }), deps }), 'holding');
});

test('laneFixture.holdCall writes an entry the real ancestry look finds', POSIX, () => {
  const fx = laneFixture({ mode: 'holding' });
  fx.holdCall({ shellPid: process.pid });
  const found = laneHoldsCall({ pid: process.pid, env: fx.env, limitSet: false, deps: { platform: 'darwin' } });
  assert.equal(found && found.shellPid, process.pid);
});

test('AC4.4: an effectiveMode or findHoldingEntry that throws answers null', () => {
  const boom = () => { throw new Error('boom'); };
  const c = clock();
  assert.equal(laneHoldsCall({ pid: 1, env: {}, limitSet: false, deps: { now: c.now, sleep: c.sleep, effectiveMode: boom } }), null);
  assert.equal(laneMode({ env: {}, deps: { effectiveMode: boom } }), 'off');
  const deps = { now: c.now, sleep: c.sleep, effectiveMode: () => ({ mode: 'holding' }), findHoldingEntry: boom };
  assert.equal(laneHoldsCall({ pid: 1, env: {}, limitSet: false, deps }), null);
});

test('laneChildEnv deletes CI and CLAUDE_CODE_REMOTE and keeps the rest', () => {
  const base = { CI: '1', CLAUDE_CODE_REMOTE: 'true', KEEP: 'x' };
  assert.deepEqual(laneChildEnv(base), { KEEP: 'x' });
  assert.equal(base.CI, '1');
});

test('AC7.1: ownCallName names ct-test-run -- npm test at the worktree root ". · ct-test-run -- npm test"', POSIX, () => {
  const repo = repoDir();
  assert.equal(ownCallName({ cwd: repo, words: ['ct-test-run', '--', 'npm', 'test'] }), '. · ct-test-run -- npm test');
});

test('AC8.1: ownCallName names the gate ". · node <files> --local" for a script path without blanks', POSIX, () => {
  const repo = repoDir();
  const script = path.join(repo, 'verify.js');
  fs.writeFileSync(script, '');
  assert.equal(ownCallName({ cwd: repo, words: ['node', script, '--local'] }), '. · node <files> --local');
});

test('ownCallName equals the hook name of the typed, double-quoted call when the path holds a blank', POSIX, () => {
  const repo = repoDir();
  const script = path.join(repo, 'a b', 'verify.js');
  fs.mkdirSync(path.dirname(script), { recursive: true });
  fs.writeFileSync(script, '');
  const typed = commandsOf('node "' + script + '" --local', { cwd: repo, worktreeRoot: repositoryOf(repo).worktreeRoot })[0].name;
  assert.equal(ownCallName({ cwd: repo, words: ['node', script, '--local'] }), typed);
});

test('ownCallName outside a repository is null', () => {
  const dir = scratchDir('ct-lane-norepo-', { realpath: true });
  assert.equal(ownCallName({ cwd: dir, words: ['ct-test-run', '--', 'npm', 'test'] }), null);
});

test('ownCallName works when path.js is loaded before lane.js (no import cycle leaves quoteWord undefined)', POSIX, () => {
  const repo = repoDir();
  const root = path.resolve(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib', 'test-runs');
  for (const f of ['path.js', 'lane.js']) delete require.cache[require.resolve(path.join(root, f))];
  require(path.join(root, 'path.js'));
  const fresh = require(path.join(root, 'lane.js'));
  assert.equal(fresh.ownCallName({ cwd: repo, words: ['ct-test-run', '--', 'npm', 'test'] }), '. · ct-test-run -- npm test');
});

test('AC8.1: gateWeight — stage 1 sums, later checks count alone, rounded, at least 1', () => {
  const c = (name, cores) => ({ name, durationMs: 10000, cost: { cpuUserMs: cores * 10000, cpuSystemMs: 0 } });
  assert.equal(gateWeight([c('types', 3.0), c('lint', 2.0), c('tests', 4.2)]), 5);
  assert.equal(gateWeight([c('types', 1.0), c('tests', 6.6)]), 7);
  assert.equal(gateWeight([{ name: 'tests', durationMs: 0, cost: null }]), 1);
  assert.equal(gateWeight([]), 1);
});

// ---- the lane after the slot and the weights-table rows (#6860) ----
const { takeLaneAfterSlot, writeDeclaredRow, writeGateRow, rowWeight } = lane;
const { writeDeclared, readTable } = require('../../../plugin/bin/lib/lane/table');
const { readLines } = require('../../../plugin/bin/lib/lane/log');
const { readEntries } = require('../../../plugin/bin/lib/lane/entries');
const { entriesDir } = require('../../../plugin/bin/lib/lane/paths');

const NAME = '. · ct-test-run -- npm test';

function afterSlotWorld(opts) {
  const fx = laneFixture(opts);
  const repo = repoDir();
  const slotDir = scratchDir('ct-lane-slot-', { realpath: true });
  const env = { ...laneChildEnv(fx.env), CT_TEST_SUITE_SLOT_DIR: slotDir };
  const c = clock();
  const deps = { now: c.now, sleep: c.sleep, isAlive: () => true, osImpl: { availableParallelism: () => 4 }, listProcesses: () => [] };
  return { fx, repo, env, c, deps, key: repositoryOf(repo).key };
}
const todayLines = (home) => readLines(home, { from: '1970-01-01', to: '2999-12-31' });
const runLines = (home) => todayLines(home).filter((l) => l.event === 'run');
const entryFiles = (tmp) => fs.readdirSync(entriesDir(tmp)).filter((f) => f.endsWith('.json'));

test('AC5.2: a full lane and a 41 s usual run wait 82,000 fake ms, then start without room', POSIX, () => {
  const w = afterSlotWorld();
  const repo = repositoryOf(w.repo);
  writeDeclared(w.fx.home, w.key, repo.repository, NAME, { source: 'declared', workers: 2, wallMs: 41000, cpuMs: 1, exitCode: 0 });
  w.fx.holdCall({ shellPid: 123, weight: 4 });
  const h = takeLaneAfterSlot({ cwd: w.repo, name: NAME, weight: 2, mode: 'holding', env: w.env, deps: w.deps });
  assert.equal(h.waitedMs, 82000);
  assert.equal(h.startedWithoutRoom, true);
  h.release({ wallMs: 5000, cpuMs: 9000 });
  const runs = runLines(w.fx.home);
  assert.equal(runs.length, 1);
  const line = runs[0];
  assert.equal(line.waitedMs, 82000);
  assert.equal(line.startedWithoutRoom, true);
  assert.equal(line.weight, 2);
  assert.equal(line.asker, null);
  assert.deepEqual(line.commands, [NAME]);
  assert.equal(line.wallMs, 5000);
  assert.equal(line.cpuMs, 9000);
  assert.deepEqual(line.perCommand, [{ name: NAME, cpuMs: 9000 }]);
  assert.equal(line.withRoom, false);
  assert.equal(line.startsDocker, false);
  assert.equal(line.ended, 'done');
  assert.equal(typeof line.machine, 'string');
  assert.equal(entryFiles(w.fx.tmp).length, 1, 'only the call entry remains');
  assert.equal(readEntries(entriesDir(w.fx.tmp))[0].entry.kind, 'call');
});

test('AC5.2: with no row the entry waits waitBoundMs(null) = 20,000 ms', POSIX, () => {
  const w = afterSlotWorld();
  w.fx.holdCall({ shellPid: 123, weight: 4 });
  const h = takeLaneAfterSlot({ cwd: w.repo, name: NAME, weight: 2, mode: 'holding', env: w.env, deps: w.deps });
  assert.equal(h.waitedMs, 20000);
  assert.equal(h.startedWithoutRoom, true);
  h.release({ wallMs: 1, cpuMs: 1 });
});

test('AC6.1: recording writes a running entry at once and one run line with "waitedMs":0 on release', POSIX, () => {
  const w = afterSlotWorld({ mode: 'recording' });
  const h = takeLaneAfterSlot({ cwd: w.repo, name: NAME, weight: 2, mode: 'recording', env: w.env, deps: w.deps });
  const live = readEntries(entriesDir(w.fx.tmp)).map((r) => r.entry);
  assert.equal(live.length, 1);
  assert.equal(live[0].kind, 'self');
  assert.equal(live[0].state, 'running');
  assert.equal(live[0].pid, process.pid);
  assert.equal(live[0].shellPid, null);
  h.release({ wallMs: 10, cpuMs: 20 });
  assert.equal(readEntries(entriesDir(w.fx.tmp)).length, 0);
  const runs = runLines(w.fx.home);
  assert.equal(runs.length, 1);
  assert.equal(runs[0].waitedMs, 0);
  assert.equal('startedWithoutRoom' in runs[0], false);
});

test('AC6.2: mode off writes no entry and no line', POSIX, () => {
  const w = afterSlotWorld({ mode: 'off' });
  const h = takeLaneAfterSlot({ cwd: w.repo, name: NAME, weight: 2, mode: 'off', env: w.env, deps: w.deps });
  assert.deepEqual({ w: h.waitedMs, s: h.startedWithoutRoom }, { w: 0, s: false });
  h.release({ wallMs: 1, cpuMs: 1 });
  assert.equal(fs.existsSync(entriesDir(w.fx.tmp)), false);
  assert.deepEqual(runLines(w.fx.home), []);
});

test('a null name (no single command found) takes nothing, like the rows', POSIX, () => {
  const w = afterSlotWorld({ mode: 'recording' });
  const h = takeLaneAfterSlot({ cwd: w.repo, name: null, weight: 2, mode: 'recording', env: w.env, deps: w.deps });
  h.release({ wallMs: 1, cpuMs: 1 });
  assert.equal(fs.existsSync(entriesDir(w.fx.tmp)), false);
  assert.deepEqual(runLines(w.fx.home), []);
});

test('release writes its line once: a second release, or an entry already taken, writes nothing', POSIX, () => {
  const w = afterSlotWorld({ mode: 'recording' });
  const h = takeLaneAfterSlot({ cwd: w.repo, name: NAME, weight: 1, mode: 'recording', env: w.env, deps: w.deps });
  h.release({ wallMs: 1, cpuMs: 1 });
  h.release({ wallMs: 1, cpuMs: 1 });
  assert.equal(runLines(w.fx.home).length, 1);
  const g = takeLaneAfterSlot({ cwd: w.repo, name: NAME, weight: 1, mode: 'recording', env: w.env, deps: w.deps });
  for (const f of entryFiles(w.fx.tmp)) fs.unlinkSync(path.join(entriesDir(w.fx.tmp), f));
  g.release({ wallMs: 1, cpuMs: 1 });
  assert.equal(runLines(w.fx.home).length, 1);
});

test('an unavailable lane (home is a regular file) returns a no-op hold and never throws', POSIX, () => {
  const w = afterSlotWorld();
  const file = path.join(scratchDir('ct-lane-file-', { realpath: true }), 'home');
  fs.writeFileSync(file, 'x');
  const env = { ...w.env, CT_LANE_HOME: file };
  const h = takeLaneAfterSlot({ cwd: w.repo, name: NAME, weight: 1, mode: 'holding', env, deps: w.deps });
  assert.equal(h.waitedMs, 0);
  assert.equal(h.startedWithoutRoom, false);
  assert.doesNotThrow(() => h.release({ wallMs: 1, cpuMs: 1 }));
});

test('an unavailable answer from waitForRoom is a no-op hold: no wait reported, no entry, no line', POSIX, () => {
  const w = afterSlotWorld();
  const waitForRoom = () => ({ unavailable: 'X', waitedMs: 5, startedWithoutRoom: true });
  const h = takeLaneAfterSlot({ cwd: w.repo, name: NAME, weight: 1, mode: 'holding', env: w.env, deps: { ...w.deps, waitForRoom } });
  assert.equal(h.waitedMs, 0);
  assert.equal(h.startedWithoutRoom, false);
  h.release({ wallMs: 1, cpuMs: 1 });
  assert.equal(fs.existsSync(entriesDir(w.fx.tmp)), false);
  assert.deepEqual(runLines(w.fx.home), []);
});

test('the lane wait runs with no SIGINT, SIGTERM or SIGHUP listener, and they are back after it (even after a throw)', POSIX, () => {
  const { EventEmitter } = require('node:events');
  const SIGS = ['SIGINT', 'SIGTERM', 'SIGHUP'];
  for (const throws of [false, true]) {
    const w = afterSlotWorld();
    const proc = new EventEmitter();
    const listener = () => {};
    proc.on('SIGTERM', listener);
    const during = {};
    const waitForRoom = () => {
      for (const sig of SIGS) during[sig] = proc.listenerCount(sig);
      if (throws) throw new Error('boom');
      return { waitedMs: 0, startedWithoutRoom: false, entryId: null };
    };
    const h = takeLaneAfterSlot({ cwd: w.repo, name: NAME, weight: 1, mode: 'holding', env: w.env, deps: { ...w.deps, waitForRoom, proc } });
    assert.deepEqual(during, { SIGINT: 0, SIGTERM: 0, SIGHUP: 0 });
    assert.deepEqual(proc.listeners('SIGTERM'), [listener]);
    assert.equal(proc.listenerCount('SIGINT') + proc.listenerCount('SIGHUP'), 0);
    h.release({ wallMs: 1, cpuMs: 1 });
  }
});

test('a row write with an omitted or unknown mode fails closed: null and no row', POSIX, () => {
  const w = afterSlotWorld();
  const costLine = { wallMs: 1, cpuUserMs: 1, cpuSystemMs: 1, exitCode: 0 };
  for (const mode of [undefined, 'recordin', null]) {
    assert.equal(writeDeclaredRow({ cwd: w.repo, name: NAME, workers: 1, costLine, takesLaneItself: false, mode, env: w.env, deps: w.deps }), null, String(mode));
    assert.equal(writeGateRow({ cwd: w.repo, name: NAME, checks: [], wallMs: 1, exitCode: 0, takesLaneItself: false, mode, env: w.env, deps: w.deps }), null, String(mode));
  }
  assert.equal(fs.existsSync(path.join(w.fx.home, 'weights')), false);
});

test('AC7.1 AC7.2 AC7.3: writeDeclaredRow — source declared, heavy, weight = workers, the cost line run, the mark only with a limit', POSIX, () => {
  for (const mode of ['recording', 'holding']) {
    for (const limit of [true, false]) {
      const w = afterSlotWorld({ mode });
      const costLine = { wallMs: 1200, cpuUserMs: 400, cpuSystemMs: 300, exitCode: 1 };
      const row = writeDeclaredRow({ cwd: w.repo, name: NAME, workers: 3, costLine, takesLaneItself: limit, mode, env: w.env, deps: w.deps });
      assert.ok(row, mode);
      const stored = readTable(w.fx.home, w.key).rows[NAME];
      assert.equal(stored.source, 'declared');
      assert.equal(stored.state, 'heavy');
      assert.equal(stored.weight, 3);
      assert.equal(stored.takesLaneItself, limit);
      const last = stored.runs.at(-1);
      assert.deepEqual({ w: last.wallMs, c: last.cpuMs, e: last.exitCode, k: last.workers }, { w: 1200, c: 700, e: 1, k: 3 });
    }
  }
  const w = afterSlotWorld({ mode: 'off' });
  assert.equal(writeDeclaredRow({ cwd: w.repo, name: NAME, workers: 3, costLine: { wallMs: 1, cpuUserMs: 1, cpuSystemMs: 1, exitCode: 0 }, takesLaneItself: true, mode: 'off', env: w.env, deps: w.deps }), null);
  assert.equal(fs.existsSync(path.join(w.fx.home, 'weights')), false);
});

test('writeDeclaredRow: a half-measured cost line has cpuMs null; a null name writes nothing', POSIX, () => {
  const w = afterSlotWorld();
  writeDeclaredRow({ cwd: w.repo, name: NAME, workers: 1, costLine: { wallMs: 5, cpuUserMs: 4, cpuSystemMs: null, exitCode: 0 }, takesLaneItself: false, mode: 'recording', env: w.env, deps: w.deps });
  assert.equal(readTable(w.fx.home, w.key).rows[NAME].runs.at(-1).cpuMs, null);
  assert.equal(rowWeight({ cwd: w.repo, name: NAME, env: w.env, deps: w.deps }), 1);
  assert.equal(rowWeight({ cwd: w.repo, name: 'nope', env: w.env, deps: w.deps }), null);
  assert.equal(writeDeclaredRow({ cwd: w.repo, name: null, workers: 1, costLine: { wallMs: 5 }, takesLaneItself: false, mode: 'recording', env: w.env, deps: w.deps }), null);
});

test('AC8.2 AC8.3 AC8.4: writeGateRow — one gate row per name, a second run updates it, off writes none', POSIX, () => {
  const w = afterSlotWorld();
  const c = (name, cores) => ({ name, durationMs: 10000, cost: { cpuUserMs: cores * 10000, cpuSystemMs: 0 } });
  const checks = [c('types', 3.0), c('lint', 2.0), c('tests', 4.2)];
  const args = { cwd: w.repo, name: NAME, checks, wallMs: 9000, exitCode: 0, takesLaneItself: true, mode: 'recording', env: w.env, deps: w.deps };
  const row = writeGateRow(args);
  assert.equal(row.weight, 5);
  const first = readTable(w.fx.home, w.key).rows[NAME];
  assert.equal(first.source, 'gate');
  assert.equal(first.weight, 5);
  assert.equal(first.runs[0].cpuMs, 92000);
  writeGateRow(args);
  const t = readTable(w.fx.home, w.key);
  assert.equal(Object.keys(t.rows).length, 1);
  assert.equal(t.rows[NAME].runs.length, 2);
  for (const n of ['types', 'lint', 'tests']) assert.equal(Object.hasOwn(t.rows, n), false);
  const off = afterSlotWorld({ mode: 'off' });
  assert.equal(writeGateRow({ ...args, cwd: off.repo, mode: 'off', env: off.env, deps: off.deps }), null);
  assert.equal(fs.existsSync(path.join(off.fx.home, 'weights')), false);
  const none = writeGateRow({ ...args, checks: [{ name: 'tests', durationMs: 0, cost: null }], cwd: w.repo });
  assert.equal(none.runs.at(-1).cpuMs, null);
});

test('a row write that fails (weights folder is a file) returns null and never throws', POSIX, () => {
  const w = afterSlotWorld();
  fs.mkdirSync(w.fx.home, { recursive: true });
  fs.writeFileSync(path.join(w.fx.home, 'weights'), 'x');
  const costLine = { wallMs: 1, cpuUserMs: 1, cpuSystemMs: 1, exitCode: 0 };
  assert.equal(writeDeclaredRow({ cwd: w.repo, name: NAME, workers: 1, costLine, takesLaneItself: false, mode: 'recording', env: w.env, deps: w.deps }), null);
  assert.equal(writeGateRow({ cwd: w.repo, name: NAME, checks: [], wallMs: 1, exitCode: 0, takesLaneItself: false, mode: 'recording', env: w.env, deps: w.deps }), null);
});

// ---- first-hold and collision notices (Task 3) ----
const { firstHoldNotice, collisionNotice, FIRST_HOLD_NOTICE } = lane;
const { appendLine } = require('../../../plugin/bin/lib/lane/log');
const { writeEntry, newEntryId } = require('../../../plugin/bin/lib/lane/entries');
const { ensureEntriesDir } = require('../../../plugin/bin/lib/lane/paths');

const FIRST_TEXT = "verify: this machine's lane now holds heavy runs, so this repository's suites no longer wait for a slot and may run side by side. If they share a database or a port, set concurrency.suiteSlots: 1 in .claude-tweaks/verify-scope.json.";
const noticesFile = (home) => path.join(home, 'notices.json');

test('AC10.1 AC10.2: firstHoldNotice prints once per repository key and records it', POSIX, () => {
  const w = afterSlotWorld();
  const a = { repositoryKey: 'k1', mode: 'holding', limitSet: false, env: w.env, deps: w.deps };
  assert.equal(firstHoldNotice(a), FIRST_TEXT);
  assert.equal(FIRST_HOLD_NOTICE, FIRST_TEXT);
  assert.equal(firstHoldNotice(a), null);
  const saved = JSON.parse(fs.readFileSync(noticesFile(w.fx.home), 'utf8'));
  assert.equal(saved.v, 1);
  assert.deepEqual(Object.keys(saved.firstHold), ['k1']);
  assert.equal(typeof saved.firstHold.k1, 'string');
  assert.equal(new Date(saved.firstHold.k1).toISOString(), saved.firstHold.k1);
  assert.equal(firstHoldNotice({ ...a, repositoryKey: 'k2' }), FIRST_TEXT);
});

test('AC10.3: never in a repository that set a limit, nor in mode recording or off', POSIX, () => {
  const w = afterSlotWorld();
  const a = { repositoryKey: 'k1', env: w.env, deps: w.deps };
  assert.equal(firstHoldNotice({ ...a, mode: 'holding', limitSet: true }), null);
  assert.equal(firstHoldNotice({ ...a, mode: 'recording', limitSet: false }), null);
  assert.equal(firstHoldNotice({ ...a, mode: 'off', limitSet: false }), null);
  assert.equal(firstHoldNotice({ ...a, mode: 'holding', limitSet: false, repositoryKey: null }), null);
  assert.equal(fs.existsSync(noticesFile(w.fx.home)), false);
});

test('an unparseable notices.json or one with v 2 reads as empty, and the notice prints', POSIX, () => {
  for (const body of ['{not json', JSON.stringify({ v: 2, firstHold: { k1: 'x' } })]) {
    const w = afterSlotWorld();
    fs.writeFileSync(noticesFile(w.fx.home), body);
    assert.equal(firstHoldNotice({ repositoryKey: 'k1', mode: 'holding', limitSet: false, env: w.env, deps: w.deps }), FIRST_TEXT);
    assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(noticesFile(w.fx.home), 'utf8')).firstHold), ['k1']);
  }
});

test('AC17.1: a second notice attempted between the first one\'s read and its write is refused, and the key is recorded once', POSIX, () => {
  const w = afterSlotWorld();
  const a = { repositoryKey: 'k1', mode: 'holding', limitSet: false, env: w.env, deps: w.deps };
  const real = fs.readFileSync;
  let fired = 0;
  let inner = 'unset';
  fs.readFileSync = function (p, ...rest) {
    if (p === noticesFile(w.fx.home) && fired === 0) {
      fired++;
      fs.readFileSync = real;
      inner = firstHoldNotice({ ...a, waitMs: 0 });
    }
    return real.call(this, p, ...rest);
  };
  let outer;
  try { outer = firstHoldNotice(a); } finally { fs.readFileSync = real; }
  assert.equal(fired, 1);
  assert.equal(inner, null);
  assert.equal(outer, FIRST_TEXT);
  assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(noticesFile(w.fx.home), 'utf8')).firstHold), ['k1']);
});

test('AC17.1: two child processes started at once print the notice exactly once between them', POSIX, () => {
  const w = afterSlotWorld();
  const go = path.join(w.fx.home, 'go.flag');
  const code = `
    const fs = require('fs');
    const lane = require(${JSON.stringify(path.resolve(__dirname, '../../../plugin/bin/lib/test-runs/lane'))});
    fs.writeFileSync(process.argv[1] + '.' + process.pid, '');
    while (!fs.existsSync(process.argv[1])) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5);
    process.stdout.write(lane.firstHoldNotice({ repositoryKey: 'k1', mode: 'holding', limitSet: false, env: process.env, deps: {}, waitMs: 5000 }) || '');
  `;
  const { spawn } = require('node:child_process');
  const outs = [];
  let done = 0;
  const kids = [0, 1].map(() => {
    const c = spawn(process.execPath, ['-e', code, go], { env: w.env, stdio: ['ignore', 'pipe', 'inherit'], timeout: 20000, killSignal: 'SIGKILL' });
    let out = '';
    c.stdout.on('data', (b) => { out += b; });
    c.on('close', () => { outs.push(out); done++; });
    return c;
  });
  return new Promise((resolve, reject) => {
    const started = setInterval(() => {
      const n = fs.readdirSync(w.fx.home).filter((f) => f.startsWith('go.flag.')).length;
      if (n === 2) { clearInterval(started); fs.writeFileSync(go, ''); }
    }, 10);
    const finish = setInterval(() => {
      if (done < 2) return;
      clearInterval(finish);
      try {
        assert.deepEqual(outs.filter((o) => o !== '').length, 1);
        assert.ok(outs.includes(FIRST_TEXT));
        resolve();
      } catch (e) { reject(e); }
    }, 20);
    setTimeout(() => { clearInterval(started); clearInterval(finish); kids.forEach((k) => k.kill('SIGKILL')); reject(new Error('children did not finish')); }, 25000).unref();
  });
});

function collisionWorld(opts) {
  const w = afterSlotWorld({ mode: 'holding', ...opts });
  const at = (h, m) => new Date(2026, 11, 9, h, m).getTime();
  w.at = at;
  w.deps = { ...w.deps, now: () => at(10, 30) };
  w.line = (over = {}) => appendLine(w.fx.home, {
    event: 'run', askedAt: new Date(at(10, 2)).toISOString(), waitedMs: 0, wallMs: 7 * 60000, repositoryKey: w.key,
    worktree: 'flow-record-907', commands: [NAME], mode: 'holding', ...over,
  }, { now: w.deps.now });
  w.row = (name = NAME, source = 'declared') => writeDeclared(w.fx.home, w.key, 'r', name, { source, workers: 3, wallMs: 1000, cpuMs: 1000, exitCode: 0, takesLaneItself: false }, { now: w.deps.now() });
  w.ask = (over = {}) => collisionNotice({
    repositoryKey: w.key, worktree: 'flow-record-1000', startMs: at(10, 5), endMs: at(10, 6), mode: 'holding', limitSet: false, env: w.env, deps: w.deps, ...over,
  });
  return w;
}

test('AC11.1: collisionNotice names flow-record-907, 10:02 to 10:09, in the exact text', POSIX, () => {
  const w = collisionWorld();
  w.row();
  w.line();
  assert.equal(w.ask(), "verify: these tests failed while another suite of this repository was running (flow-record-907, 10:02 to 10:09). This repository set no limit, so its suites run side by side on this machine. If they share a database or a port, set concurrency.suiteSlots: 1 in .claude-tweaks/verify-scope.json.");
});

test('AC11.2: nothing when no run overlapped, when the repository set a limit, or in mode off', POSIX, () => {
  const w = collisionWorld();
  w.row();
  w.line();
  assert.equal(w.ask({ startMs: w.at(10, 20), endMs: w.at(10, 21) }), null);
  assert.equal(w.ask({ limitSet: true }), null);
  assert.equal(w.ask({ mode: 'off' }), null);
  assert.equal(w.ask({ mode: 'recording' }), null);
});

test('AC18.1: a live entry of another worktree (waiting: from askedAt) is named', POSIX, () => {
  const w = collisionWorld();
  w.row();
  writeEntry(ensureEntriesDir(w.fx.tmp), {
    v: 1, id: newEntryId({ pid: process.pid }), kind: 'self', state: 'waiting', pid: process.pid, shellPid: null,
    repositoryKey: w.key, repository: 'r', worktree: 'flow-record-55', commands: [NAME], weight: 3,
    askedAt: new Date(w.at(10, 4)).toISOString(), startedAt: null, mode: 'holding',
  });
  assert.equal(w.ask(), "verify: these tests failed while another suite of this repository was running (flow-record-55, 10:04 to 10:30). This repository set no limit, so its suites run side by side on this machine. If they share a database or a port, set concurrency.suiteSlots: 1 in .claude-tweaks/verify-scope.json.");
});

test('AC18.1: of two overlapping runs the one that started first is named', POSIX, () => {
  const w = collisionWorld();
  w.row();
  w.line({ worktree: 'late', askedAt: new Date(w.at(10, 4)).toISOString() });
  w.line({ worktree: 'early', askedAt: new Date(w.at(10, 1)).toISOString() });
  assert.match(w.ask(), /\(early, 10:01 to 10:08\)/);
});

test('AC18.2: commands whose rows are learned only (a build) give null', POSIX, () => {
  const w = collisionWorld();
  require('../../../plugin/bin/lib/lane/table').nominate(w.fx.home, w.key, 'r', ['. · npm run build'], { now: w.deps.now() });
  w.line({ commands: ['. · npm run build'] });
  assert.equal(w.ask(), null);
  w.line({ commands: ['. · unknown'] });
  assert.equal(w.ask(), null);
});

test('AC18.2: a line from the same worktree, or from another repositoryKey, gives null', POSIX, () => {
  const w = collisionWorld();
  w.row();
  w.line({ worktree: 'flow-record-1000' });
  w.line({ repositoryKey: 'other' });
  assert.equal(w.ask(), null);
});

test('a gate row counts as heavy, and an unreadable lane answers null', POSIX, () => {
  const w = collisionWorld();
  w.row('. · node <files> --local', 'gate');
  w.line({ commands: ['. · node <files> --local'] });
  assert.match(w.ask(), /flow-record-907/);
  assert.equal(collisionNotice({ repositoryKey: w.key, worktree: 'x', startMs: NaN, endMs: NaN, mode: 'holding', limitSet: false, env: w.env, deps: w.deps }), null);
});

test('a run asked at 23:58 UTC the day before is named by a check spanning 00:02 UTC (lines are filed by askedAt)', POSIX, () => {
  const w = collisionWorld();
  w.row();
  const ask = Date.UTC(2026, 11, 8, 23, 58);
  const chk = Date.UTC(2026, 11, 9, 0, 2);
  w.line({ askedAt: new Date(ask).toISOString(), wallMs: 10 * 60000 });
  assert.match(w.ask({ startMs: chk, endMs: chk + 60000 }), /\(flow-record-907, /);
});

test('AC17.1: two verify.js runs in two worktrees started at once print the first-hold notice once between them', { skip: process.platform === 'win32' }, async () => {
  const { execFileSync, execFile } = require('node:child_process');
  const { slotEnv } = require('../../helpers/suite-slot-env');
  const repo = repoDir();
  execFileSync('git', ['-C', repo, 'commit', '-q', '--allow-empty', '-m', 'init'], { stdio: 'ignore' });
  const wt = path.join(scratchDir('ct-lane-wt-', { realpath: true }), 'second');
  execFileSync('git', ['-C', repo, 'worktree', 'add', '-q', '-b', 'second', wt], { stdio: 'ignore' });
  const fx = laneFixture({ mode: 'holding' });
  const dir = scratchDir('ct-lane-slot-', { realpath: true });
  const env = laneChildEnv(slotEnv(dir, fx.env));
  const cli = path.resolve(__dirname, '../../../plugin/bin/verify.js');
  const runIn = (cwd) => new Promise((resolve) => {
    execFile(process.execPath, [cli, '--cmd', 'tests=node -e 0'], { cwd, env, timeout: 60000, killSignal: 'SIGKILL' },
      (err, stdout, stderr) => resolve({ code: err ? err.code : 0, stdout, stderr }));
  });
  const runs = await Promise.all([runIn(repo), runIn(wt)]);
  for (const r of runs) assert.equal(r.code, 0, r.stdout + r.stderr);
  const lines = runs.flatMap((r) => r.stdout.split('\n')).filter((l) => l === FIRST_TEXT);
  assert.equal(lines.length, 1);
  const saved = JSON.parse(fs.readFileSync(noticesFile(fx.home), 'utf8'));
  assert.deepEqual(Object.keys(saved.firstHold), [repositoryOf(repo).key]);
});
