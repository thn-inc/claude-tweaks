'use strict';
// Whether an engine runs on this machine (#6388): the lock's owner is alive and of this boot. Read-only: it writes nothing,
// so `engine status`, `engine pause` and `engine resume` can ask without taking the lock.
// The liveness file (#6393): every engine process touches it every 30 seconds, from a timer that runs whatever a step is doing,
// so its age says whether an engine is working or hung; `engine status` and the loop read it.
const fs = require('node:fs');
const path = require('node:path');
const files = require('./files');
const lock = require('./lock');
// The allowance file's age threshold (ten minutes), named here beside LIVENESS_MS so the two "no engine running" thresholds live in
// one module (the spec's Gotcha); allowance.js's readAllowance applies it.
const { MAX_AGE_MS: ALLOWANCE_MAX_AGE_MS } = require('./allowance');

// The liveness file's age threshold, the machine agent's two-minute rule.
const LIVENESS_MS = 2 * 60 * 1000;
const LIVENESS_FILE = 'liveness';
const TOUCH_MS = 30 * 1000;

// Creates {dir}/liveness if absent and sets its mtime and atime to now(); false on any failure, which the next tick retries.
function touch({ dir, now }) {
  try {
    const file = path.join(dir, LIVENESS_FILE);
    const at = now();
    try { fs.utimesSync(file, at, at); } catch (err) {
      if (!err || err.code !== 'ENOENT') throw err;
      fs.closeSync(fs.openSync(file, 'a'));
      fs.utimesSync(file, at, at);
    }
    return true;
  } catch { return false; }
}

// The file's mtime, null when absent or unreadable.
function lastTouch(dir) {
  try { return fs.statSync(path.join(dir, LIVENESS_FILE)).mtime; } catch { return null; }
}

// The worker's body: it touches with its own clock, on its own thread.
const WORKER_SOURCE = `
const fs = require('node:fs');
const { file, ms } = require('node:worker_threads').workerData;
setInterval(() => {
  try {
    const at = new Date();
    try { fs.utimesSync(file, at, at); } catch (err) {
      if (!err || err.code !== 'ENOENT') throw err;
      fs.closeSync(fs.openSync(file, 'a'));
      fs.utimesSync(file, at, at);
    }
  } catch {}
}, ms);
`;

// Touches once at once, then every ms -> cancel. The repeat runs on a worker thread: the engine's git and gh calls are synchronous
// and block the main thread's timers for longer than LIVENESS_MS, which would make a busy engine look hung. `every(ms, fn) -> cancel`
// is the test seam and runs the repeat in-process.
function startLiveness({ dir, now, every, ms = TOUCH_MS }) {
  touch({ dir, now });
  if (typeof every === 'function') return every(ms, () => { touch({ dir, now }); });
  const mainThread = () => {
    const timer = setInterval(() => { touch({ dir, now }); }, ms);
    if (typeof timer.unref === 'function') timer.unref();
    return () => clearInterval(timer);
  };
  let cancel;
  try {
    const { Worker } = require('node:worker_threads');
    const worker = new Worker(WORKER_SOURCE, { eval: true, workerData: { file: path.join(dir, LIVENESS_FILE), ms } });
    worker.unref();
    let fallback = null;
    let stopped = false;
    worker.on('error', () => { if (!stopped && !fallback) fallback = mainThread(); });
    cancel = () => {
      stopped = true;
      if (fallback) { fallback(); fallback = null; }
      worker.terminate().catch(() => {});
    };
    return cancel;
  } catch {
    cancel = mainThread();
    return cancel;
  }
}

// -> { running, owner: { pid, bootId, since } | null, silentSince: string | null }. silentSince, with `now` given: the liveness
// file's mtime as ISO when no engine runs and the file exists, or an engine runs and the file is older than LIVENESS_MS.
function engineRunning({ dir, bootId, alive, now }) {
  const text = files.readText(path.join(dir, 'lock'));
  const o = text === null ? null : lock.parseOwner(text);
  const silence = (running) => {
    if (typeof now !== 'function') return null;
    const touched = lastTouch(dir);
    if (touched === null) return null;
    return running && now().getTime() - touched.getTime() <= LIVENESS_MS ? null : touched.toISOString();
  };
  if (!o) return { running: false, owner: null, silentSince: silence(false) };
  const owner = { pid: o.pid, bootId: o.bootId, since: o.since };
  const running = Boolean(alive(o.pid)) && lock.sameBoot(o.bootId, bootId);
  return { running, owner, silentSince: silence(running) };
}

module.exports = { LIVENESS_MS, LIVENESS_FILE, TOUCH_MS, ALLOWANCE_MAX_AGE_MS, touch, lastTouch, startLiveness, engineRunning };
