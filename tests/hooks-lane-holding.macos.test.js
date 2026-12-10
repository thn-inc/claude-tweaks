'use strict';
// The lane's wait end to end on macOS (#6859): a heavy call in a full holding lane is held by the real hook
// for the wait bound, then starts without room, and the real watcher logs one run line with startedWithoutRoom.
// The bounds are not read off a clock: the upper one (the hook exits within 20 s + 3 s) is spawnSync's timeout
// (a hook still running then is killed, which shows as a signal and an error), the lower one (it waited out
// its 20 s bound) is the run line's waitedMs, the hook's own measure carried by the watcher.
// Real processes only (the hook, a stand-in session, the watcher); every process this test starts is stopped
// by the pid it captured, the watcher by removing its call marker (which ends its search).

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const { scratchDir } = require('./helpers/tmp-dir');
const { hookEnv, HOOKS } = require('./helpers/hook-event');
const { gitRepo } = require('./helpers/git-fixtures');
const { writeMode } = require('../plugin/bin/lib/lane/mode');
const { writeEntry, newEntryId } = require('../plugin/bin/lib/lane/entries');
const { commandsOf } = require('../plugin/bin/lib/lane/names');
const { repositoryOf, tableFile, ensureEntriesDir, entriesDir } = require('../plugin/bin/lib/lane/paths');
const { readLines } = require('../plugin/bin/lib/lane/log');

const DAY_MS = 86400000;
// 3 s of CPU time, not wall time, so the shell lives long enough for the watcher to find it under load.
const BURN = 'const t0 = process.cpuUsage(); for (;;) { const u = process.cpuUsage(t0); if ((u.user + u.system) / 1000 >= 3000) break; }\n';
// The stand-in session: waits for the go-file, then runs the call's shell as its child and waits for it.
// The shell's command line holds eval '<call>' <, the form the watcher looks for.
const SESSION = [
  "const fs = require('fs'); const { spawn } = require('child_process');",
  'const [go, cwd, call] = process.argv.slice(1);',
  'const timer = setInterval(() => {',
  '  if (!fs.existsSync(go)) return;',
  '  clearInterval(timer);',
  "  const sh = spawn('bash', ['-c', \"eval '\" + call + \"' < /dev/null\"], { cwd, stdio: 'ignore' });",
  "  sh.on('exit', () => process.exit(0));",
  '}, 50);',
].join('\n');
const day = (ms) => new Date(ms).toISOString().slice(0, 10);
const runLines = (laneHome) => readLines(laneHome, { from: day(Date.now() - DAY_MS), to: day(Date.now() + DAY_MS) }).filter((l) => l.event === 'run');

const CALL = 'node burn.js';
const SLOTS = scratchDir('ct-lane-hold-slots-');

// A holding lane that is full: one live running entry, owned by this test process, weighing the whole
// capacity of this machine (the child sees the same os.availableParallelism()), and a heavy row for CALL
// with no usual run time (so the wait bound is the 20 s default).
function fullLane(cwd) {
  const laneHome = path.join(scratchDir('ct-lane-hold-home-'), 'lane');
  const laneTmp = path.join(scratchDir('ct-lane-hold-tmp-'), 'lane');
  writeMode(laneHome, 'holding', Date.now(), { machine: 'hold', previous: 'off' });
  const repo = repositoryOf(cwd);
  const names = commandsOf(CALL, { cwd, worktreeRoot: repo.worktreeRoot }).map((c) => c.name);
  fs.mkdirSync(path.dirname(tableFile(laneHome, repo.key)), { recursive: true });
  const rows = {};
  for (const n of names) rows[n] = { state: 'heavy', weight: 4 };
  fs.writeFileSync(tableFile(laneHome, repo.key), JSON.stringify({ v: 1, repositoryKey: repo.key, repository: repo.repository, rows }));
  const capacity = os.availableParallelism();
  const id = newEntryId({ now: Date.now(), pid: process.pid });
  writeEntry(ensureEntriesDir(laneTmp), {
    v: 1, id, kind: 'call', state: 'running', pid: process.pid, shellPid: null, callId: 'toolu_occupier', sessionId: 's-occ',
    asker: 'main', agentId: null, repositoryKey: repo.key, repository: repo.repository, worktree: repo.worktree,
    commands: names, weight: capacity, waitBoundMs: null, askedAt: new Date().toISOString(), startedAt: new Date().toISOString(), mode: 'holding',
  });
  const entryFile = path.join(entriesDir(laneTmp), id + '.json');
  const env = hookEnv({ CT_LANE_HOME: laneHome, CT_LANE_TMP: laneTmp, CT_TEST_SUITE_SLOT_DIR: SLOTS, HOME: laneHome, CI: '', CLAUDE_CODE_REMOTE: '' });
  return { laneHome, laneTmp, env, entryFile };
}

test('AC12.1 AC12.2: a held call end to end on macOS', { skip: process.platform !== 'darwin' && 'macOS only' }, async () => {
  const cwd = gitRepo();
  fs.writeFileSync(path.join(cwd, 'burn.js'), BURN);
  const { laneHome, laneTmp, env, entryFile } = fullLane(cwd);
  const go = path.join(scratchDir('ct-lane-hold-go-'), 'go');
  const payload = JSON.stringify({ tool_name: 'Bash', tool_input: { command: CALL }, cwd, session_id: 's-hold', tool_use_id: 'toolu_hold_e2e' });
  let session = null;
  try {
    session = spawn(process.execPath, ['-e', SESSION, go, cwd, CALL], { cwd, stdio: 'ignore' });
    assert.ok(session.pid > 0);

    // The real hook holds for the 20 s bound (no usual run time), then lets the call start without room.
    const pre = spawnSync(process.execPath, [HOOKS, 'pre-tool-use'], { cwd, env: { ...env, CLAUDE_PID: String(session.pid) }, input: payload, encoding: 'utf8', timeout: 23000, killSignal: 'SIGTERM' });
    assert.strictEqual(pre.error, undefined, 'the hook ended within 23 s: ' + (pre.error && pre.error.code));
    assert.strictEqual(pre.signal, null);
    assert.strictEqual(pre.status, 0, pre.stderr);
    fs.writeFileSync(go, 'go');

    let runs = [];
    // Up to 480 polls 250 ms apart (about 120 s): a poll count, not a clock, so load only lengthens the wait.
    for (let polls = 0; polls < 480; polls++) {
      runs = runLines(laneHome);
      if (runs.length > 0) break;
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
    runs = runLines(laneHome);
    assert.strictEqual(runs.length, 1, 'one run line');
    assert.strictEqual(runs[0].startedWithoutRoom, true, JSON.stringify(runs[0]));
    assert.ok(runs[0].waitedMs >= 20000, 'the hook waited out its bound: ' + JSON.stringify(runs[0]));
    assert.strictEqual(runs[0].ended, 'done');
  } finally {
    if (session && session.pid) { try { process.kill(session.pid); } catch { /* already gone */ } }
    try { fs.unlinkSync(path.join(laneTmp, 'calls', 'toolu_hold_e2e')); } catch { /* already gone */ }
    try { fs.unlinkSync(entryFile); } catch { /* already gone */ }
  }
});
