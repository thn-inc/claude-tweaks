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
