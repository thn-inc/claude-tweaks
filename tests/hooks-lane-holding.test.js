'use strict';
// The lane hook's wait with real processes (#6859): a held hook shows as a waiting entry in the lane's
// state, and a hook killed mid-wait leaves none. Real processes only: `node plugin/bin/hooks.js pre-tool-use`
// and `node plugin/bin/lane.js state`. Every process this test starts is stopped by the pid it captured.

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
const LANE = path.join(__dirname, '..', 'plugin', 'bin', 'lane.js');

const CALL = 'node burn.js';
const SLOTS = scratchDir('ct-lane-hold-slots-');

// A holding lane that is full: one live running entry, owned by this test process, weighing the whole
// capacity of this machine (the child sees the same os.availableParallelism()), and a heavy row for CALL
// with a 360 s usual run time (so the wait bound is 240 s and a loaded machine cannot run it out early).
function fullLane(cwd) {
  const laneHome = path.join(scratchDir('ct-lane-hold-home-'), 'lane');
  const laneTmp = path.join(scratchDir('ct-lane-hold-tmp-'), 'lane');
  writeMode(laneHome, 'holding', Date.now(), { machine: 'hold', previous: 'off' });
  const repo = repositoryOf(cwd);
  const names = commandsOf(CALL, { cwd, worktreeRoot: repo.worktreeRoot }).map((c) => c.name);
  fs.mkdirSync(path.dirname(tableFile(laneHome, repo.key)), { recursive: true });
  const rows = {};
  for (const n of names) rows[n] = { state: 'heavy', weight: 4, usualRunMs: 360000 };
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

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const stateOf = (env, cwd) => {
  const res = spawnSync(process.execPath, [LANE, 'state'], { cwd, env, encoding: 'utf8', timeout: 20000, killSignal: 'SIGKILL', windowsHide: true });
  assert.strictEqual(res.status, 0, res.stderr);
  return JSON.parse(res.stdout);
};

test('AC7.1 AC7.2: while the hook waits ct-lane state counts its entry; once the hook is killed the next state call shows none',
  { skip: process.platform === 'win32' && 'the lane is off on Windows by design' }, async () => {
    const cwd = gitRepo();
    fs.writeFileSync(path.join(cwd, 'burn.js'), '');
    const { env, entryFile } = fullLane(cwd);
    const payload = JSON.stringify({ tool_name: 'Bash', tool_input: { command: CALL }, cwd, session_id: 's-hold', tool_use_id: 'toolu_hold' });
    let hook = null;
    let exited = false;
    try {
      hook = spawn(process.execPath, [HOOKS, 'pre-tool-use'], { cwd, env, stdio: ['pipe', 'ignore', 'ignore'], windowsHide: true });
      hook.on('exit', () => { exited = true; });
      hook.stdin.end(payload);
      const hookPid = hook.pid;
      assert.ok(hookPid > 0);

      // Up to 240 polls 250 ms apart (about 60 s): a poll count, not a clock, so load only lengthens the wait.
      let st = null;
      for (let polls = 0; polls < 240; polls++) {
        st = stateOf(env, cwd);
        if (st.waiting === 1) break;
        await sleep(250);
      }
      assert.strictEqual(st.waiting, 1, 'the hook shows as one waiting entry: ' + JSON.stringify(st));
      assert.strictEqual(st.waitingWeight, 4);
      assert.strictEqual(st.demand, st.running + 4);
      assert.strictEqual(exited, false, 'the hook is still waiting');

      process.kill(hookPid, 'SIGKILL');
      for (let polls = 0; polls < 240 && !exited; polls++) await sleep(50);
      assert.strictEqual(exited, true, 'the hook ended');

      const after = stateOf(env, cwd);
      assert.strictEqual(after.waiting, 0, 'no waiting entry once the hook is gone: ' + JSON.stringify(after));
      assert.ok(!fs.readdirSync(path.dirname(entryFile)).some((n) => n.includes('-' + hookPid + '-')), 'no entry file of the hook remains');
    } finally {
      if (hook && hook.pid && !exited) { try { process.kill(hook.pid, 'SIGKILL'); } catch { /* already gone */ } }
      try { fs.unlinkSync(entryFile); } catch { /* already gone */ }
    }
  });
