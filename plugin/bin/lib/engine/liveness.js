'use strict';
// Whether an engine runs on this machine (#6388): the lock's owner is alive and of this boot. engineRunning is read-only: it
// writes nothing, so `engine status`, `engine pause` and `engine resume` can ask without taking the lock.
// The liveness file (#6393): every engine process touches it every 30 seconds, from a timer that runs whatever a step is doing,
// so its age says whether an engine is working or hung; `engine status` and the machine agent read it.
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
// A link is refused, not followed, as every engine write (files.js).
function touch({ dir, now }) {
  try {
    const file = path.join(dir, LIVENESS_FILE);
    files.refuseLink(file);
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

// Touches once at once, then every ms -> cancel. The repeat runs on a worker thread (liveness-worker.js, with its own clock): the
// engine's git and gh calls are synchronous and block the main thread's timers for longer than LIVENESS_MS, which would make a busy
// engine look hung. A worker that errors or exits on its own is replaced by an unref'd main-thread timer, and `out` (optional,
// line -> void) is told once. `every(ms, fn) -> cancel` runs the repeat in-process and `Worker` replaces worker_threads' class;
// both are test seams.
const FALLBACK_LINE = 'the liveness timer runs on the main thread: a long step can look silent';
function startLiveness({ dir, now, every, ms = TOUCH_MS, Worker, out }) {
  touch({ dir, now });
  if (typeof every === 'function') return every(ms, () => { touch({ dir, now }); });
  const mainThread = () => {
    try { if (typeof out === 'function') out(FALLBACK_LINE); } catch { /* a closed output does not stop the touches */ }
    const timer = setInterval(() => { touch({ dir, now }); }, ms);
    if (typeof timer.unref === 'function') timer.unref();
    return () => clearInterval(timer);
  };
  try {
    const WorkerClass = Worker || require('node:worker_threads').Worker;
    const worker = new WorkerClass(path.join(__dirname, 'liveness-worker.js'), { workerData: { dir, ms } });
    worker.unref();
    let fallback = null;
    let stopped = false;
    const lost = () => { if (!stopped && !fallback) fallback = mainThread(); };
    worker.on('error', lost);
    worker.on('exit', lost);
    return () => {
      stopped = true;
      if (fallback) { fallback(); fallback = null; }
      worker.terminate().catch(() => {});
    };
  } catch {
    return mainThread();
  }
}

// -> { running, owner: { pid, bootId, since } | null, silentSince: string | null, accounts }. silentSince, with `now` given: the liveness
// file's mtime as ISO when no engine runs and the file exists, or an engine runs and the file is older than LIVENESS_MS.
// accounts: the running engine's recorded account choice (#6561), or null when no engine runs or it recorded none, so
// callers can use it as is: a dead or stale lock's record never reaches status or check.
function engineRunning({ dir, bootId, alive, now }) {
  const text = files.readText(path.join(dir, 'lock'));
  const o = text === null ? null : lock.parseOwner(text);
  const silence = (running) => {
    if (typeof now !== 'function') return null;
    const touched = lastTouch(dir);
    if (touched === null) return null;
    return running && now().getTime() - touched.getTime() <= LIVENESS_MS ? null : touched.toISOString();
  };
  if (!o) return { running: false, owner: null, silentSince: silence(false), accounts: null };
  const owner = { pid: o.pid, bootId: o.bootId, since: o.since };
  const running = Boolean(alive(o.pid)) && lock.sameBoot(o.bootId, bootId);
  return { running, owner, silentSince: silence(running), accounts: running && lock.validAccounts(o.accounts) ? o.accounts : null };
}

module.exports = { LIVENESS_MS, LIVENESS_FILE, TOUCH_MS, ALLOWANCE_MAX_AGE_MS, FALLBACK_LINE, touch, lastTouch, startLiveness, engineRunning };
