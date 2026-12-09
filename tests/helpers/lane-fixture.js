'use strict';
// A private heavy-run lane for a test (#6860): a home and a tmp folder, a mode file written by the real
// writer, and a way to hold a call the way the lane's watcher does. The env points CT_LANE_HOME and
// CT_LANE_TMP at the two folders, so no lane code reads the machine's own.
const path = require('node:path');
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
  function holdCall({ shellPid, pid = process.pid, weight = 1, repositoryKey = null, worktree = null }) {
    const now = new Date().toISOString();
    return writeEntry(ensureEntriesDir(tmp), {
      v: 1, id: newEntryId({ pid }), kind: 'call', state: 'running', pid, shellPid, callId: null, sessionId: null,
      asker: null, agentId: null, repositoryKey, repository: repositoryKey ? path.basename(path.dirname(repositoryKey)) : null,
      worktree, commands: [], weight, waitBoundMs: null, askedAt: now, startedAt: now, mode,
    });
  }
  return { home, tmp, env, holdCall };
}

// The env a lane-on child needs: CI and CLAUDE_CODE_REMOTE force the lane off.
function laneChildEnv(base) {
  const env = { ...base };
  delete env.CI;
  delete env.CLAUDE_CODE_REMOTE;
  return env;
}

module.exports = { laneFixture, laneChildEnv };
