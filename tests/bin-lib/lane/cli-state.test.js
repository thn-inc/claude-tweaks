'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { scratchDir } = require('../../helpers/tmp-dir');
const { runCliSync } = require('../../helpers/run-cli');
const { initRepo } = require('../../helpers/git-fixtures');
const { ensureEntriesDir, repositoryOf } = require('../../../plugin/bin/lib/lane/paths');
const { writeEntry } = require('../../../plugin/bin/lib/lane/entries');
const { appendLine } = require('../../../plugin/bin/lib/lane/log');
const { writeMode } = require('../../../plugin/bin/lib/lane/mode');
const { withLaneLock } = require('../../../plugin/bin/lib/lane/lock');
const { laneCapacity } = require('../../../plugin/bin/lib/lane/queue');

const LANE = path.resolve(__dirname, '..', '..', '..', 'plugin', 'bin', 'lane.js');
const { STATE_USAGE } = require(LANE);
const T = Date.parse('2026-12-20T10:00:00Z');
const KEYS = ['v', 'machine', 'at', 'mode', 'capacity', 'running', 'waiting', 'waitingWeight', 'demand',
  'demandLastMinute', 'congested', 'repositoryHeavy', 'hold'];
const iso = (ms) => new Date(ms).toISOString();
let seq = 0;

function setup() {
  const base = scratchDir('lane-state-cli-');
  return { base, home: path.join(base, 'home'), tmp: path.join(base, 'tmp'), slots: path.join(base, 'slots') };
}
const laneEnv = (p) => ({ CT_LANE_HOME: p.home, CT_LANE_TMP: p.tmp, CT_TEST_SUITE_SLOT_DIR: p.slots });
function fakes(extra = {}) {
  return {
    platform: 'darwin', now: () => T, hostname: () => 'mac.local', isAlive: () => true, listProcesses: () => [],
    osImpl: { availableParallelism: () => 12 }, ...extra,
  };
}
function state(argv, p, deps = {}, opts = {}) {
  return runCliSync(LANE, argv, { env: laneEnv(p), deps: fakes(deps), ...opts });
}
function childEnv(p) {
  const env = { ...process.env };
  for (const k of Object.keys(env)) if (k === 'CI' || k === 'CLAUDE_CODE_REMOTE' || k.startsWith('CT_LANE_')) delete env[k];
  return { ...env, ...laneEnv(p) };
}
function child(argv, p) {
  return spawnSync(process.execPath, [LANE, ...argv], { encoding: 'utf8', env: childEnv(p), timeout: 20000, killSignal: 'SIGKILL', windowsHide: true });
}
function waiting(p, now, weight, askedMs) {
  seq += 1;
  return writeEntry(ensureEntriesDir(p.tmp), {
    v: 1, id: `1000-${process.pid}-c${seq}`, kind: 'call', state: 'waiting', pid: process.pid, shellPid: null,
    callId: 'toolu_1', sessionId: 's1', asker: 'main', agentId: null, repositoryKey: '/a/dispatch/.git', repository: 'dispatch',
    worktree: 'w', commands: ['test'], weight, waitBoundMs: 1000, askedAt: iso(now - askedMs), startedAt: null, mode: 'holding',
  });
}
function runLine(over = {}) {
  return {
    event: 'run', askedAt: iso(T - 86400000), machine: 'mac', mode: 'holding', repository: 'dispatch', repositoryKey: '/a/dispatch/.git',
    worktree: 'w', asker: 'main', commands: ['test'], weight: 1, waitedMs: 0, wallMs: 360000, cpuMs: 1,
    perCommand: [], withRoom: true, startsDocker: false, ended: 'done', ...over,
  };
}
const setHolding = (p, now) => withLaneLock(p.home, () => writeMode(p.home, 'holding', now, { machine: 'mac', previous: 'off' }));

test('AC13.1 AC13.2: ct-lane state --repository dispatch prints one JSON line with exactly the state keys and exits 0', () => {
  const p = setup();
  const r = state(['state', '--repository', 'dispatch'], p);
  assert.strictEqual(r.code, 0);
  assert.strictEqual(r.stderr, '');
  assert.ok(r.stdout.endsWith('\n') && r.stdout.indexOf('\n') === r.stdout.length - 1, r.stdout);
  const parsed = JSON.parse(r.stdout);
  assert.deepStrictEqual(Object.keys(parsed), KEYS);
  assert.strictEqual(parsed.v, 1);
});

test('AC14.1: a reader in another process sees congested and hold', { skip: process.platform === 'win32' && 'the lane is off on Windows' }, () => {
  const p = setup();
  const capacity = laneCapacity();
  const now = Date.now();
  setHolding(p, now);
  waiting(p, now, 2 * capacity, 120000); // asked before the minute window, so it counts whole whenever the child reads
  appendLine(p.home, runLine({ askedAt: iso(now - 86400000) }), { now: () => now });
  const r = child(['state', '--repository', 'dispatch'], p);
  assert.strictEqual(r.status, 0, r.stderr);
  const parsed = JSON.parse(r.stdout);
  assert.strictEqual(parsed.mode, 'holding');
  assert.strictEqual(parsed.congested, true);
  assert.strictEqual(parsed.repositoryHeavy, true);
  assert.strictEqual(parsed.hold, true);
});

test('AC14.1b: the exact fixture gives demandLastMinute 24.5', () => {
  const p = setup();
  setHolding(p, T);
  waiting(p, T, 24, 30000);
  appendLine(p.home, runLine({ askedAt: iso(T - 86400000) }), { now: () => T });
  appendLine(p.home, runLine({ askedAt: iso(T - 60000), weight: 25, waitedMs: 0, wallMs: 30000, repository: 'other', repositoryKey: '/o/.git' }), { now: () => T });
  const r = state(['state', '--repository', 'dispatch'], p);
  assert.strictEqual(r.code, 0, r.stderr);
  const parsed = JSON.parse(r.stdout);
  assert.strictEqual(parsed.demandLastMinute, 24.5);
  assert.strictEqual(parsed.capacity, 12);
  assert.strictEqual(parsed.congested, true);
  assert.strictEqual(parsed.repositoryHeavy, true);
  assert.strictEqual(parsed.hold, true);
});

test('AC14.2: an unreadable lane prints the unavailable line on stdout, no JSON, exit 1', () => {
  const p = setup();
  fs.mkdirSync(p.base, { recursive: true });
  fs.writeFileSync(p.tmp, 'not a folder');
  const r = child(['state', '--repository', 'dispatch'], p);
  assert.strictEqual(r.status, 1, r.stderr);
  assert.match(r.stdout, /^ct-lane: the machine lane is unavailable \([A-Z]+: .+\)\.\n$/);
  assert.ok(!r.stdout.includes('{'), r.stdout);
});

test('AC15.1: without --repository, outside a git repository, repositoryHeavy and hold are false', () => {
  const p = setup();
  const dir = scratchDir('lane-state-cwd-');
  assert.strictEqual(repositoryOf(dir), null);
  setHolding(p, T);
  waiting(p, T, 100, 30000);
  appendLine(p.home, runLine(), { now: () => T });
  const r = state(['state'], p, {}, { cwd: dir });
  assert.strictEqual(r.code, 0, r.stderr);
  const parsed = JSON.parse(r.stdout);
  assert.strictEqual(parsed.mode, 'holding');
  assert.strictEqual(parsed.congested, true);
  assert.strictEqual(parsed.repositoryHeavy, false);
  assert.strictEqual(parsed.hold, false);
});

test('AC15.2: an unknown flag or a missing value exits 2 with the usage line on stderr', () => {
  for (const argv of [['state', '--repo', 'x'], ['state', '--repository'], ['state', '--repository', ''], ['state', '--repository', '--x'], ['state', 'extra']]) {
    assert.deepStrictEqual(state(argv, setup()), { code: 2, stdout: '', stderr: STATE_USAGE + '\n' }, argv.join(' '));
  }
  assert.deepStrictEqual(state(['state', '--help'], setup()), { code: 0, stdout: STATE_USAGE + '\n', stderr: '' });
});

test('AC23.1 AC23.2 AC23.3: --repository matches the shown name; no flag matches repositoryKey from repositoryOf(cwd)', () => {
  const p = setup();
  const cwdRepo = scratchDir('lane-state-repo-');
  initRepo(cwdRepo, { windowsHide: true });
  const found = repositoryOf(cwdRepo);
  assert.ok(found, 'git init fixture is a repository');
  const K = found.key;
  appendLine(p.home, runLine(), { now: () => T });
  appendLine(p.home, runLine({ repository: 'other', repositoryKey: K, wallMs: 60000 }), { now: () => T });
  const heavy = (argv) => JSON.parse(state(argv, p, {}, { cwd: cwdRepo }).stdout).repositoryHeavy;
  assert.strictEqual(heavy(['state', '--repository', 'dispatch']), true);
  assert.strictEqual(heavy(['state']), false);
  appendLine(p.home, runLine({ repository: 'other', repositoryKey: K, wallMs: 360000 }), { now: () => T });
  assert.strictEqual(heavy(['state']), true);
});
