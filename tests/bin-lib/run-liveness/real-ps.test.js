'use strict';
// #6489: the two run-liveness cases that need the real `ps` — the engine's test sandbox refuses to start the
// setuid-root /bin/ps, so tests/sandbox-refused-suites.txt leaves this file out of the card's tests.affected.
// CI runs it. The bodies moved unchanged from index.test.js and process-probe.test.js.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { scratchDir } = require('../../helpers/tmp-dir');

const { runLiveness } = require('../../../plugin/bin/lib/run-liveness');
const { pidStartTime } = require('../../../plugin/bin/lib/run-liveness/process-probe');

const MIN = 60_000;
const HOUR = 3_600_000;
const NOW = Date.UTC(2026, 9, 24, 12, 0, 0);

// A run dir holding run-state.json and an empty events.jsonl; the state's worktree is a real directory.
function fixture({ state = {} } = {}) {
  const base = fs.realpathSync(scratchDir('ct-liveness-'));
  const runId = `${new Date(NOW - HOUR).toISOString().slice(0, 19).replace(/:/g, '')}-record-1`;
  const runDir = path.join(base, '.claude-tweaks', 'pipelines', runId);
  fs.mkdirSync(runDir, { recursive: true });
  const full = { ...state, worktree: fs.realpathSync(scratchDir('ct-liveness-wt-')) };
  fs.writeFileSync(path.join(runDir, 'run-state.json'), JSON.stringify(full));
  fs.writeFileSync(path.join(runDir, 'events.jsonl'), '');
  return { runDir, now: NOW };
}
function entry(res, probe) {
  return res.evidence.find((e) => e.probe === probe);
}

test('AC3.1 a re-stamped owner block for the running process reads live through the PID row', { skip: process.platform === 'win32' }, () => {
  const restamped = {
    sessionId: 's', host: os.hostname(), pid: process.pid, pidSource: 'env',
    pidStartedAt: pidStartTime(process.pid), heartbeatAt: new Date(NOW - 20 * MIN).toISOString(),
  };
  assert.ok(restamped.pidStartedAt, 'the real start-time probe answers for this process');
  const fx = fixture({ state: { owner: restamped } });
  const res = runLiveness(fx.runDir, {
    now: NOW,
    probes: { lockInUse: () => false, lastCommitAt: () => null, ownEventAt: () => ({ lastOwnMs: null, lastSessionEndMs: null }) },
  });
  assert.strictEqual(res.verdict, 'live');
  assert.strictEqual(entry(res, 'owner-pid').result, 'positive');
});

test('pidStartTime: own pid yields a stable non-empty string (non-win32)', { skip: process.platform === 'win32' }, () => {
  const a = pidStartTime(process.pid);
  assert.strictEqual(typeof a, 'string');
  assert.ok(a.length > 0);
  assert.strictEqual(a, a.trim());
  assert.strictEqual(pidStartTime(process.pid), a);
});
