'use strict';
// Whether an engine runs on this machine (#6388): the lock's owner is alive and of this boot. Read-only: it writes nothing,
// so `engine status`, `engine pause` and `engine resume` can ask without taking the lock.
const path = require('node:path');
const files = require('./files');
const lock = require('./lock');
// The allowance file's age threshold (ten minutes), named here beside LIVENESS_MS so the two "no engine running" thresholds live in
// one module (the spec's Gotcha); allowance.js's readAllowance applies it.
const { MAX_AGE_MS: ALLOWANCE_MAX_AGE_MS } = require('./allowance');

// The liveness file's age threshold, the machine agent's two-minute rule: `engine status` and the loop read it once the part
// "Run the loop" writes the liveness file. Until then status decides from the lock alone (engineRunning below).
const LIVENESS_MS = 2 * 60 * 1000;

// -> { running, owner: { pid, bootId, since } | null }
function engineRunning({ dir, bootId, alive }) {
  const text = files.readText(path.join(dir, 'lock'));
  const o = text === null ? null : lock.parseOwner(text);
  if (!o) return { running: false, owner: null };
  const owner = { pid: o.pid, bootId: o.bootId, since: o.since };
  return { running: Boolean(alive(o.pid)) && lock.sameBoot(o.bootId, bootId), owner };
}

module.exports = { LIVENESS_MS, ALLOWANCE_MAX_AGE_MS, engineRunning };
