'use strict';
// A private heavy-run lane for a test (#6860): a home and a tmp folder, a mode file written by the real
// writer, and a way to hold a call the way the lane's watcher does. The env points CT_LANE_HOME and
// CT_LANE_TMP at the two folders, so no lane code reads the machine's own.
const { spawn } = require('child_process');
const { scratchDir } = require('./tmp-dir');
const { writeMode } = require('../../plugin/bin/lib/lane/mode');
const { writeEntry, newEntryId } = require('../../plugin/bin/lib/lane/entries');
const { ensureEntriesDir } = require('../../plugin/bin/lib/lane/paths');

function laneFixture({ mode = 'holding' } = {}) {
  const home = scratchDir('ct-lane-fixture-', { realpath: true });
  const tmp = scratchDir('ct-lane-fixture-', { realpath: true });
  if (mode !== 'off') writeMode(home, mode, Date.now(), { machine: 'test', previous: null });
  const env = { CT_LANE_HOME: home, CT_LANE_TMP: tmp };
  // A running call entry owned by pid, whose shell is shellPid; returns the entry's file.
  function holdCall({ shellPid, pid = process.pid, weight = 1, repositoryKey = null, repository = null, worktree = null }) {
    const now = new Date().toISOString();
    return writeEntry(ensureEntriesDir(tmp), {
      v: 1, id: newEntryId({ pid }), kind: 'call', state: 'running', pid, shellPid, callId: null, sessionId: null,
      asker: null, agentId: null, repositoryKey, repository,
      worktree, commands: [], weight, waitBoundMs: null, askedAt: now, startedAt: now, mode,
    });
  }
  // Spawns file with args and holds the lane's call under the child's own pid (the entry's shellPid), so the
  // child's ancestor walk finds it at its own pid and no ps is needed (#6945). env is required: a child left on
  // the inherited process.env reads the machine's lane, not this one. Resolves on close, entry naming the hold.
  function runHeld(file, args, { cwd, env, timeout = 60000, killSignal = 'SIGKILL' } = {}) {
    if (!env) throw new Error('runHeld needs env: pass laneChildEnv({ ...base, ...lane.env }) so the child reads this lane');
    const child = spawn(file, args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    const entry = holdCall({ shellPid: child.pid });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (c) => { stdout += c; });
    child.stderr.on('data', (c) => { stderr += c; });
    const timer = setTimeout(() => { child.kill(killSignal); }, timeout);
    return new Promise((resolve) => {
      child.on('error', (error) => {
        clearTimeout(timer);
        resolve({ code: null, signal: null, stdout, stderr, pid: child.pid, entry, error });
      });
      child.on('close', (code, signal) => {
        clearTimeout(timer);
        resolve({ code, signal, stdout, stderr, pid: child.pid, entry });
      });
    });
  }
  return { home, tmp, env, holdCall, runHeld };
}

// The env a lane-on child needs: CI and CLAUDE_CODE_REMOTE force the lane off.
function laneChildEnv(base) {
  const env = { ...base };
  delete env.CI;
  delete env.CLAUDE_CODE_REMOTE;
  return env;
}

module.exports = { laneFixture, laneChildEnv };
