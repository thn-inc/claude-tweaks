'use strict';
// plugin/bin/lib/hooks/lane.js's holding wait (#6859): beforeCall waits for room before a heavy call in
// holding mode, skips a call whose command takes the lane itself, fails open, and hands its running
// entry to the watcher. The recording-mode cases are in tests/bin-lib/hooks/lane.test.js.
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { chmodDenialSkip } = require('../../helpers/root');
const { beforeCall } = require('../../../plugin/bin/lib/hooks/lane');
const { repositoryOf, tableFile, modeFile, ensureEntriesDir, entriesDir } = require('../../../plugin/bin/lib/lane/paths');
const { writeEntry } = require('../../../plugin/bin/lib/lane/entries');
const { waitForRoom } = require('../../../plugin/bin/lib/lane/queue');
const { readState } = require('../../../plugin/bin/lib/lane/state');

const NOW = Date.parse('2026-12-09T12:00:00.000Z');
const HOOK_PID = 4343001;
const heavy = (weight, usualRunMs = 41000, over = {}) => ({ state: 'heavy', weight, usualRunMs, ...over });

const made = [];
after(() => { for (const dir of made) fs.rmSync(dir, { recursive: true, force: true }); });

// The fixture of tests/bin-lib/hooks/lane.test.js, in holding mode, with an injected clock that only sleep
// advances, 12 cores, live pids by set, a startWatcher spy and a waitForRoom wrapper that delegates.
function fixture({ mode = 'holding', rows = {} } = {}) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'lane-hold-')));
  made.push(root);
  const repoDir = path.join(root, 'repo');
  fs.mkdirSync(path.join(repoDir, 'apps', 'web'), { recursive: true });
  execFileSync('git', ['init', '-q', repoDir]);
  const home = path.join(root, 'home');
  const tmp = path.join(root, 'tmp');
  const slots = path.join(root, 'slots');
  const osTmp = path.join(root, 'os-tmp');
  fs.mkdirSync(home, { recursive: true });
  fs.mkdirSync(slots, { recursive: true });
  if (mode) fs.writeFileSync(modeFile(home), JSON.stringify({ v: 1, mode, since: '2026-12-01T00:00:00.000Z', setBy: 'person' }));
  const repo = repositoryOf(repoDir);
  fs.mkdirSync(path.dirname(tableFile(home, repo.key)), { recursive: true });
  fs.writeFileSync(tableFile(home, repo.key), JSON.stringify({ v: 1, repositoryKey: repo.key, repository: repo.repository, rows }));
  const env = { CT_LANE_HOME: home, CT_LANE_TMP: tmp, CT_TEST_SUITE_SLOT_DIR: slots, CLAUDE_PID: '4242' };
  const f = {
    root, repoDir, home, tmp, osTmp, env, repo, t: NOW, sleeps: 0, onSleep: null,
    livePids: new Set([HOOK_PID]), specs: [], waits: [],
  };
  f.lane = {
    startWatcher: (spec) => { f.specs.push(spec); return { started: true, pid: 99 }; },
    waitForRoom: (args) => { f.waits.push({ entry: structuredClone(args.entry), deps: args.deps }); return waitForRoom(args); },
  };
  f.deps = {
    now: () => f.t,
    sleep: (ms) => { f.t += ms; f.sleeps += 1; if (f.onSleep) f.onSleep(f.sleeps); },
    pid: HOOK_PID,
    isAlive: (pid) => f.livePids.has(pid),
    osImpl: { availableParallelism: () => 12 },
    listProcesses: () => [],
    platform: 'darwin',
    tmpdir: () => osTmp,
  };
  f.run = ({ command, finalCommand = command, input = {}, envOver = {}, deps = {} } = {}) => {
    const ctx = {
      input: { cwd: repoDir, session_id: 's1', tool_use_id: 'toolu_01', tool_input: { command }, ...input },
      cwd: repoDir, env: { ...env, ...envOver }, homeDir: () => home, finalCommand,
    };
    return beforeCall(ctx, { ...f.deps, ...deps, lane: { ...f.lane, ...(deps.lane || {}) } });
  };
  let seq = 0;
  // An entry another live process holds.
  f.occupy = (weight, over = {}) => {
    seq += 1;
    const pid = 5000 + seq;
    f.livePids.add(pid);
    const entry = {
      v: 1, id: 'occ' + seq + '-' + pid, kind: 'call', state: 'running', pid, shellPid: null, callId: 'toolu_x' + seq,
      sessionId: 's0', asker: 'main', agentId: null, repositoryKey: repo.key, repository: repo.repository, worktree: 'w',
      commands: ['x'], weight, waitBoundMs: 20000, askedAt: new Date(NOW - 5000).toISOString(),
      startedAt: new Date(NOW - 5000).toISOString(), mode: 'holding', ...over,
    };
    return { entry, file: writeEntry(ensureEntriesDir(tmp), entry) };
  };
  f.entryFiles = () => { try { return fs.readdirSync(entriesDir(tmp)).filter((n) => n.endsWith('.json')); } catch { return []; } };
  f.marker = path.join(tmp, 'calls', 'toolu_01');
  f.markers = () => { try { return fs.readdirSync(path.join(tmp, 'calls')); } catch { return []; } };
  return f;
}

const TYPED = 'cd apps/web && pnpm vitest run';
const WEB = 'apps/web · pnpm vitest run';

test('AC1.1 AC1.2: recording mode on a full lane returns at once; waitForRoom is not called and the watcher spec has waitedMs 0, startedWithoutRoom false, entryId null', () => {
  const f = fixture({ mode: 'recording', rows: { [WEB]: heavy(4) } });
  f.occupy(12);
  assert.strictEqual(f.run({ command: TYPED }), undefined);
  assert.strictEqual(f.waits.length, 0);
  assert.strictEqual(f.sleeps, 0);
  assert.strictEqual(f.specs.length, 1);
  assert.strictEqual(f.specs[0].waitedMs, 0);
  assert.strictEqual(f.specs[0].startedWithoutRoom, false);
  assert.strictEqual(f.specs[0].entryId, null);
  assert.strictEqual(f.specs[0].mode, 'recording');
});

test('AC2.1: holding, 12 cores, nothing in use: cd apps/web && pnpm vitest run (weight 4) returns at once with waitedMs 0', () => {
  const f = fixture({ rows: { [WEB]: heavy(4) } });
  assert.strictEqual(f.run({ command: TYPED }), undefined);
  assert.strictEqual(f.waits.length, 1);
  assert.strictEqual(f.sleeps, 0);
  assert.strictEqual(f.specs.length, 1);
  assert.strictEqual(f.specs[0].waitedMs, 0);
  assert.strictEqual(f.specs[0].startedWithoutRoom, false);
  assert.strictEqual(f.specs[0].entryId, f.waits[0].entry.id);
  assert.strictEqual(f.specs[0].mode, 'holding');
});

test('AC3.1 AC3.2: holding, 12 of 12 in use by live entries, usual run 41 s: waits 82 s; spec waitedMs 82000, startedWithoutRoom true', () => {
  const f = fixture({ rows: { [WEB]: heavy(4, 41000) } });
  f.occupy(8);
  f.occupy(4);
  assert.strictEqual(f.run({ command: TYPED }), undefined);
  assert.strictEqual(f.t - NOW, 82000);
  assert.strictEqual(f.specs.length, 1);
  assert.strictEqual(f.specs[0].waitedMs, 82000);
  assert.strictEqual(f.specs[0].startedWithoutRoom, true);
  assert.strictEqual(f.specs[0].entryId, f.waits[0].entry.id);
});

test('AC4.1 AC4.2 AC4.3 AC4.4 AC4.5 AC4.6 AC4.7: the bound on a full lane by usual run', () => {
  const cases = [[9000, 20000], [null, 20000], [41000, 82000], [150000, 120000], [250000, 20000], [360000, 240000]];
  for (const [usual, bound] of cases) {
    const f = fixture({ rows: { [WEB]: heavy(4, usual) } });
    f.occupy(12);
    assert.strictEqual(f.run({ command: TYPED }), undefined);
    assert.strictEqual(f.waits[0].entry.waitBoundMs, bound, String(usual));
    assert.strictEqual(f.specs[0].waitedMs, bound, String(usual));
    assert.strictEqual(f.specs[0].startedWithoutRoom, true, String(usual));
  }
});

test('AC5.1 AC5.2: a later weight-2 call passes an earlier weight-4 waiter under 60 s, not after', () => {
  const row = { '. · pnpm test': heavy(2, 41000) };
  const waiter = (askedAgoMs) => ({ state: 'waiting', startedAt: null, weight: 4, askedAt: new Date(NOW - askedAgoMs).toISOString() });
  const under = fixture({ rows: row });
  under.occupy(10);
  under.occupy(4, waiter(30000));
  under.run({ command: 'pnpm test' });
  assert.strictEqual(under.specs[0].waitedMs, 0);
  assert.strictEqual(under.specs[0].startedWithoutRoom, false);
  const past = fixture({ rows: row });
  past.occupy(10);
  past.occupy(4, waiter(60000));
  past.run({ command: 'pnpm test' });
  assert.ok(past.specs[0].waitedMs > 0, String(past.specs[0].waitedMs));
});

test('AC6.1: weight 16 on 12 cores waits while any weight is in use and starts once nothing else is', () => {
  const f = fixture({ rows: { [WEB]: heavy(16, 41000) } });
  const { file } = f.occupy(1);
  f.onSleep = (n) => { if (n === 3) fs.unlinkSync(file); };
  f.run({ command: TYPED });
  assert.strictEqual(f.specs[0].startedWithoutRoom, false);
  assert.strictEqual(f.specs[0].waitedMs, 3000);
  assert.strictEqual(f.specs[0].weight, 16);
});

test('AC8.1: two heavy commands (8 s weight 1, 41 s weight 4) wait as weight 4 with bound waitBoundMs(49000) = 98000', () => {
  const f = fixture({ rows: { '. · pnpm exec tsc --noEmit': heavy(1, 8000), '. · pnpm vitest run': heavy(4, 41000) } });
  f.occupy(12);
  f.run({ command: 'pnpm exec tsc --noEmit && pnpm vitest run' });
  assert.strictEqual(f.waits.length, 1);
  assert.strictEqual(f.waits[0].entry.weight, 4);
  assert.strictEqual(f.waits[0].entry.waitBoundMs, 98000);
  assert.strictEqual(f.specs[0].waitedMs, 98000);
});

test('AC9.1: takesLaneItself returns at once and starts no watcher, in holding and in recording', () => {
  for (const mode of ['holding', 'recording']) {
    const f = fixture({ mode, rows: { '. · npm test': heavy(4, 41000, { takesLaneItself: true }) } });
    f.occupy(12);
    assert.strictEqual(f.run({ command: 'npm test' }), undefined, mode);
    assert.strictEqual(f.waits.length, 0, mode);
    assert.strictEqual(f.sleeps, 0, mode);
    assert.strictEqual(f.specs.length, 0, mode);
    assert.deepStrictEqual(f.markers(), [], mode);
  }
});

test('a typed test command routed to ct-test-run, whose routed row takes the lane itself, is not held twice', () => {
  // The test path marks its row under the routed name (test-runs/path.js); the typed name can still earn
  // a heavy row of its own, so only the final text shows that the call takes the lane itself.
  for (const mode of ['holding', 'recording']) {
    const f = fixture({ mode, rows: {
      '. · npm test': heavy(4, 41000),
      '. · ct-test-run -- npm test': heavy(4, 41000, { takesLaneItself: true }),
    } });
    f.occupy(12);
    assert.strictEqual(f.run({ command: 'npm test', finalCommand: 'ct-test-run -- npm test' }), undefined, mode);
    assert.strictEqual(f.waits.length, 0, mode);
    assert.strictEqual(f.sleeps, 0, mode);
    assert.strictEqual(f.specs.length, 0, mode);
    assert.deepStrictEqual(f.markers(), [], mode);
  }
});

test('AC10.1 AC10.2: the live-entries folder made unwritable during the wait fails open', chmodDenialSkip('root bypasses directory modes'), () => {
  const f = fixture({ rows: { [WEB]: heavy(4, 41000) } });
  const { file } = f.occupy(12);
  const dir = entriesDir(f.tmp);
  f.onSleep = (n) => { if (n === 2) { fs.unlinkSync(file); fs.chmodSync(dir, 0o500); } };
  try {
    assert.strictEqual(f.run({ command: TYPED }), undefined);
  } finally {
    fs.chmodSync(dir, 0o700);
  }
  assert.strictEqual(f.specs.length, 1);
  assert.strictEqual(f.specs[0].entryId, null);
  assert.strictEqual(f.specs[0].startedWithoutRoom, false);
  assert.strictEqual(f.specs[0].waitedMs, 2000);
});

test('AC13.1 AC13.2: the hand-off keeps one entry', () => {
  const f = fixture({ rows: { [WEB]: heavy(4, 41000) } });
  f.run({ command: TYPED });
  const id = f.waits[0].entry.id;
  assert.deepStrictEqual(f.entryFiles(), [id + '.json']);
  const entry = JSON.parse(fs.readFileSync(path.join(entriesDir(f.tmp), id + '.json'), 'utf8'));
  assert.strictEqual(entry.state, 'running');
  assert.strictEqual(entry.startedAt, new Date(NOW).toISOString());
  assert.strictEqual(f.specs[0].entryId, id);
  const startedAt = Date.parse(entry.startedAt);
  const state = readState({
    deps: {
      env: f.env, homedir: f.home, tmpdir: f.osTmp, platform: 'darwin', hostname: 'mac.local',
      osImpl: { availableParallelism: () => 12 }, listProcesses: () => [], isAlive: () => false, now: () => startedAt + 10000,
    },
  });
  assert.strictEqual(state.unavailable, undefined);
  assert.strictEqual(state.running, 4);
  assert.strictEqual(state.entries.length, 1);
});

test('AC14.1: readTable or waitForRoom throwing fails open: returns undefined, no watcher, no marker', () => {
  const boom = () => { throw new Error('boom'); };
  for (const lane of [{ readTable: boom }, { waitForRoom: boom }]) {
    const f = fixture({ rows: { [WEB]: heavy(4, 41000) } });
    assert.strictEqual(f.run({ command: TYPED, deps: { lane } }), undefined);
    assert.strictEqual(f.specs.length, 0);
    assert.deepStrictEqual(f.markers(), []);
  }
});

test('holding: a measuring-only call and a not-heavy call never wait', () => {
  const f = fixture({ rows: { '. · a': { state: 'measuring' }, '. · git status': { state: 'not-heavy', judgedAt: new Date(NOW).toISOString() } } });
  f.occupy(12);
  f.run({ command: 'a' });
  f.run({ command: 'git status' });
  f.run({ command: 'ls -la' });
  assert.strictEqual(f.waits.length, 0);
  assert.strictEqual(f.sleeps, 0);
  assert.strictEqual(f.specs.length, 1);
  assert.strictEqual(f.specs[0].weight, null);
  assert.strictEqual(f.specs[0].waitedMs, 0);
  assert.strictEqual(f.specs[0].entryId, null);
});

test('holding: a call with no valid session pid never waits', () => {
  const f = fixture({ rows: { [WEB]: heavy(4, 41000) } });
  f.occupy(12);
  assert.strictEqual(f.run({ command: TYPED, envOver: { CLAUDE_PID: undefined }, deps: { parentPid: 0 } }), undefined);
  assert.strictEqual(f.waits.length, 0);
  assert.strictEqual(f.sleeps, 0);
  assert.strictEqual(f.specs.length, 0);
  assert.strictEqual(f.entryFiles().length, 1);
});

test('holding: no call marker exists while the hook waits', () => {
  const f = fixture({ rows: { [WEB]: heavy(4, 41000) } });
  f.occupy(12);
  const seen = [];
  f.onSleep = () => { seen.push(fs.existsSync(f.marker)); };
  f.run({ command: TYPED });
  assert.ok(seen.length > 0);
  assert.ok(seen.every((present) => present === false));
  assert.ok(fs.existsSync(f.marker));
  assert.strictEqual(f.specs[0].callMarker, f.marker);
});

test('holding: the waiting entry carries exactly the spec\'s fields and lands under CT_LANE_TMP', () => {
  const f = fixture({
    rows: {
      '. · pnpm lint': { state: 'measuring' },
      '. · pnpm vitest run': heavy(4, 41000),
      '. · git status': { state: 'not-heavy', judgedAt: new Date(NOW).toISOString() },
    },
  });
  f.run({ command: 'pnpm lint && pnpm vitest run && git status', input: { agent_id: 'agent-7' } });
  assert.strictEqual(f.waits.length, 1);
  const { entry, deps } = f.waits[0];
  assert.deepStrictEqual(Object.keys(entry).sort(), [
    'v', 'id', 'kind', 'state', 'pid', 'shellPid', 'callId', 'sessionId', 'asker', 'agentId', 'repositoryKey', 'repository',
    'worktree', 'commands', 'weight', 'waitBoundMs', 'askedAt', 'startedAt', 'mode',
  ].sort());
  assert.match(entry.id, new RegExp('^' + NOW + '-' + HOOK_PID + '-[0-9a-f]{8}$'));
  const { id, ...rest } = entry;
  assert.deepStrictEqual(rest, {
    v: 1, kind: 'call', state: 'waiting', pid: HOOK_PID, shellPid: null, callId: 'toolu_01', sessionId: 's1',
    asker: 'subagent', agentId: 'agent-7', repositoryKey: f.repo.key, repository: f.repo.repository, worktree: f.repo.worktree,
    commands: ['. · pnpm lint', '. · pnpm vitest run'], weight: 4, waitBoundMs: 82000,
    askedAt: new Date(NOW).toISOString(), startedAt: null, mode: 'holding',
  });
  assert.ok(fs.existsSync(path.join(entriesDir(f.tmp), id + '.json')));
  assert.ok(!fs.existsSync(path.join(f.osTmp, 'ct-lane')));
  assert.strictEqual(deps.env.CT_LANE_TMP, f.tmp);
  assert.strictEqual(deps.homedir, f.home);
  assert.strictEqual(deps.tmpdir, f.osTmp);
  assert.strictEqual(deps.platform, 'darwin');
  for (const key of ['now', 'sleep', 'isAlive', 'listProcesses']) assert.strictEqual(deps[key], f.deps[key], key);
  assert.strictEqual(deps.osImpl, f.deps.osImpl);
});

// ---- the wait runs after the gates decided, on both hook paths (Task 3) ----

const preToolUseHook = require('../../../plugin/bin/lib/hooks/pre-tool-use');
const { runHookCli, hookEnv } = require('../../helpers/hook-event');

// A pre-tool-use ctx for the fixture's repo, with the fixture's env, so run() reaches laneBefore.
const gateCtx = (f, command) => ({
  input: { tool_name: 'Bash', tool_input: { command }, cwd: f.repoDir, session_id: 's1', tool_use_id: 'toolu_01' },
  cwd: f.repoDir, env: { ...f.env, CI: '', CLAUDE_CODE_REMOTE: '' }, homeDir: () => f.home,
});

test('AC11.1: a call another gate denies is denied without waiting', () => {
  const f = fixture({ rows: { [WEB]: heavy(4, 41000) } });
  f.occupy(12);
  const before = f.entryFiles().length;
  const out = preToolUseHook.run(gateCtx(f, TYPED), {
    laneDeps: { ...f.deps, lane: f.lane },
    testRoute: { routeBash: () => ({ action: 'refuse', message: 'no' }) },
  });
  assert.strictEqual(out.json.hookSpecificOutput.permissionDecision, 'deny');
  assert.strictEqual(f.t, NOW);
  assert.strictEqual(f.sleeps, 0);
  assert.strictEqual(f.waits.length, 0);
  assert.strictEqual(f.entryFiles().length, before);
  assert.strictEqual(f.specs.length, 0);
});

test('AC3.3: the outcome after a wait equals the outcome with no wait, and carries no lane text', () => {
  const waited = fixture({ rows: { [WEB]: heavy(4, 41000) } });
  waited.occupy(12);
  const waitedOut = preToolUseHook.run(gateCtx(waited, TYPED), {
    laneDeps: { ...waited.deps, lane: waited.lane }, testRoute: { routeBash: () => null },
  });
  assert.strictEqual(waited.t - NOW, 82000);
  const quiet = fixture({ mode: 'off', rows: { [WEB]: heavy(4, 41000) } });
  const quietOut = preToolUseHook.run(gateCtx(quiet, TYPED), {
    laneDeps: { ...quiet.deps, lane: quiet.lane }, testRoute: { routeBash: () => null },
  });
  assert.strictEqual(quiet.t, NOW);
  assert.deepStrictEqual(waitedOut, quietOut);
  const json = waitedOut.json || {};
  assert.strictEqual(json.systemMessage, undefined);
  assert.strictEqual(json.hookSpecificOutput && json.hookSpecificOutput.permissionDecision, undefined);
  assert.ok(!JSON.stringify(waitedOut).includes('additionalContext'));
});

test('AC3: the event path through runHookCli prints no lane text on a call that needs no wait', { skip: process.platform === 'win32' && 'the lane is off on Windows by design' }, async () => {
  const f = fixture({ rows: { '. · pnpm vitest run': heavy(4, 41000) } });
  const spawned = [];
  const spawnFake = (...args) => { spawned.push(args); return { pid: 99, on() {}, unref() {} }; };
  const res = await runHookCli(['pre-tool-use'], {
    cwd: f.repoDir,
    env: hookEnv({ ...f.env, CI: '', CLAUDE_CODE_REMOTE: '' }),
    deps: { spawn: spawnFake },
    input: JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'pnpm vitest run' }, cwd: f.repoDir, session_id: 's1', tool_use_id: 'toolu_01' }),
  });
  assert.strictEqual(res.code, 0);
  assert.ok(!/lane|waiting|holding|room/i.test(res.stdout), res.stdout);
  assert.strictEqual(res.stderr, '');
  assert.strictEqual(spawned.length, 1);
  assert.strictEqual(path.basename(spawned[0][1][0]), 'lane-watcher.js');
});
