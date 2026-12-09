// plugin/bin/lib/verify/slot.js — verify.js's machine-wide suite slot (#5119):
// pure helpers for how many slots a project's runs may hold at once, which of the
// three lanes (full, subset, quick — #5761) a run queues in and how many test
// workers one slot may use, plus holdSlot, which takes and holds one and writes its
// wait-log lines. The lock and the log live in plugin/bin/lib/suite-slot.js.
'use strict';

const os = require('os');
const path = require('path');
const {
  acquireSlot, releaseSlot, isPidAlive, ensureOwnDir, slotLane, slotIndexOf, defaultSlotBase, SLOT_DIR_VAR,
} = require('../suite-slot');
const { coreCount } = require('../core-count');

const SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP'];

// The wait line's raise-the-limit advice. A declared count wins over the
// policy key's flag, so raising the key would change nothing there.
function slotHint(source) {
  const declared = 'raise concurrency.suiteSlots in .claude-tweaks/verify-scope.json';
  return source === 'declaration' ? declared : `${declared}, or the verify-suite-slots policy key`;
}

// A lock dir holdSlot cannot use (not a directory owned by this user, not
// writable, …): verify.js exits 2 on it, never 1 as if a check had failed.
// The message names the failure itself (`suite slot unavailable — {cause}`), so
// a caller that only records err.message (--baseline adjudication's
// `adjudication error: …`) still says what failed.
class SlotUnavailableError extends Error {
  constructor(cause) {
    super(`suite slot unavailable — ${cause}`);
  }
}

// A declared concurrency.suiteSlots wins, then --default-suite-slots, then one
// slot. `declared` and `flag` are positive integers or null (validated by
// declaration.js and args.js).
function resolveSuiteSlots({ declared, flag }) {
  if (declared !== null && declared !== undefined) return { slots: declared, source: 'declaration' };
  if (flag !== null && flag !== undefined) return { slots: flag, source: 'flag' };
  return { slots: 1, source: 'default' };
}

// The lane follows the commands that run, not the selection mode: no local
// check means nothing to queue for (null); a run whose local checks include a
// full-suite command takes the 'full' lane; a run whose every local check is
// quick takes the 'quick' lane (#5761); any other run queues as 'subset'.
// The caller computes fullSuiteRuns (excluding declared suites listed in
// subsetLaneSuites, #5368) and quick (every local check a listed suite running
// its declared command, or the impact subset of at most QUICK_MAX_FILES files).
function chooseLane({ localCheckCount, fullSuiteRuns, quick = false }) {
  if (localCheckCount === 0) return null;
  if (fullSuiteRuns) return 'full';
  return quick ? 'quick' : 'subset';
}

// Test-worker cap per slot: half the cores split across the slots, at least 1.
function workerCap(cores, slots) {
  return Math.max(1, Math.floor(cores / (2 * slots)));
}

// Takes one of `slots` machine-wide suite slots in `lane` ('full', 'subset' or 'quick') and holds it
// until release(). The same `slots` count applies in every lane (verify.js ignores the CT_TEST_*
// count knobs). The hold writes its queued/acquired/released lines to the wait log in
// `<slot base>/waits`, with `files` (the run's file count, or null when unknown) and tool
// `tool` (default `verify.js`, also the wait-line label prefix); a log failure is reported once through
// `log` and never fails the hold. `maxWaitMs` (null = unbounded) gives up the wait: it returns
// `{ timedOut: true, lane, waitedMs, queuedAtMs, base, release() {} }` (`queuedAtMs`: the time the
// `queued` line was stamped with), holding nothing and leaving `env` alone; the caller starts
// unslotted and logs it with appendUnslotted.
// Returns null, touching nothing (no lock, no log line), when there is nothing to queue for (`lane` null) or a
// parent already holds a slot for this process tree (CT_TEST_SUITE_SLOT_HELD=1), so a nested
// verify.js or run-tests.js never waits on its own parent. While held, every child inherits
// CT_TEST_SUITE_SLOT_HELD=1 and a CT_TEST_WORKERS cap (a value the caller set wins); release
// restores both. The slot is freed on every exit path: an 'exit' hook, and SIGINT/SIGTERM/SIGHUP
// handlers that first run `beforeRelease(signal)` (verify.js stops its running checks there),
// then — only when no other listener for that signal remains — release and exit 128+n.
// Otherwise adjudicate()'s own handler, registered later, removes its scratch worktree and exits,
// and the 'exit' hook releases the slot after that removal (#5150). The acquire wait is
// synchronous: no check runs while a run waits. A lock dir it cannot use throws
// SlotUnavailableError. When `limitSet` is false and the injected `laneHolds()` answers true (a throw
// reads as false; this module never requires test-runs/lane.js, which would cycle through lane/weight.js,
// #6860) the machine's lane holds the call: no slot is taken, no wait line is written, no handler is
// registered, and the hold is `{ laneHeld: true, lane: null, waitedMs: 0, release }` — callers read it
// as no slot. `cores` defaults to the core count, read only once a slot is held, from
// `osImpl.availableParallelism()`, or `osImpl.cpus().length` on a Node without it (before 18.14).
function laneAnswers(laneHolds) {
  try {
    return laneHolds() === true;
  } catch {
    return false;
  }
}

// The lane-held hold: the same env the slot hold sets (HELD, and a one-slot worker cap unless the caller set one).
function laneHeldHold(env, cpuCount) {
  const prior = { CT_TEST_SUITE_SLOT_HELD: env.CT_TEST_SUITE_SLOT_HELD, CT_TEST_WORKERS: env.CT_TEST_WORKERS };
  env.CT_TEST_SUITE_SLOT_HELD = '1';
  if (env.CT_TEST_WORKERS === undefined) env.CT_TEST_WORKERS = String(workerCap(cpuCount, 1));
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    for (const [key, value] of Object.entries(prior)) {
      if (value === undefined) delete env[key];
      else env[key] = value;
    }
  };
  return {
    laneHeld: true, lane: null, waitedMs: 0, release,
  };
}

// One listener per signal in SIGNALS: run beforeRelease(sig), then, when no later listener is left, release and exit
// with 128 + the signal's number. Returns the function that removes the listeners. holdSlot installs it for a held
// slot; verify.js installs it itself for a lane-held hold (#6860), which registers nothing here.
function installSignalTeardown({ proc = process, beforeRelease = () => {}, release, log = (l) => process.stderr.write(`${l}\n`) }) {
  const handlers = [];
  for (const sig of SIGNALS) {
    const handler = () => {
      const last = proc.listenerCount(sig) === 1;
      try {
        beforeRelease(sig);
      } catch (err) {
        // A throw would stop the listener chain, and adjudicate()'s later handler would never
        // remove its scratch worktree: name it and carry on (#5150).
        log(`verify.js: stopping the running checks on ${sig} failed — ${String((err && err.message) || err)}`);
      }
      // #5150: a later listener (adjudicate()'s) still has to remove this slot's scratch
      // worktree, so the slot stays held until that listener exits — the 'exit' hook releases
      // it — and a waiter on this slot never starts on the path while it is torn down.
      if (last) {
        release();
        proc.exit(128 + os.constants.signals[sig]);
      }
    };
    handlers.push([sig, handler]);
    proc.on(sig, handler);
  }
  return () => {
    for (const [sig, handler] of handlers) proc.removeListener(sig, handler);
  };
}

function holdSlot({
  lane, slots, source, files = null, beforeRelease = () => {}, env = process.env, tmpdir = os.tmpdir(),
  cores, osImpl = os, pid = process.pid, cwd = process.cwd(), isAlive = isPidAlive, now = Date.now,
  sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms),
  log = (l) => process.stderr.write(`${l}\n`), proc = process, maxWaitMs = null, tool = 'verify.js',
  laneHolds = () => false, limitSet = true,
}) {
  if (env.CT_TEST_SUITE_SLOT_HELD === '1' || lane === null) return null;
  if (!limitSet && laneAnswers(laneHolds)) return laneHeldHold(env, cores ?? coreCount(osImpl));
  const base = defaultSlotBase(env, tmpdir);
  const startedMs = now();
  const waitLog = {
    dir: path.join(base, 'waits'), lane, files, pattern: false, tool, warn: log,
  };
  let lockPath;
  let queuedAtMs = startedMs;
  try {
    ensureOwnDir(base, SLOT_DIR_VAR);
    lockPath = acquireSlot({
      dir: slotLane(base, lane).dir, slots, pid, cwd, isAlive, now, sleep, log,
      label: `${tool} [${lane} lane]`, hint: slotHint(source), waitLog, maxWaitMs, onQueued: (ms) => { queuedAtMs = ms; },
    });
  } catch (err) {
    throw new SlotUnavailableError(String((err && err.message) || err));
  }
  const waitedMs = now() - startedMs;
  // A bounded wait expired: no slot is held, so the env stays untouched and no handler is registered.
  if (lockPath === null) return { timedOut: true, lane, waitedMs, queuedAtMs, base, release() {} };
  const cpuCount = cores ?? coreCount(osImpl);
  const prior = { CT_TEST_SUITE_SLOT_HELD: env.CT_TEST_SUITE_SLOT_HELD, CT_TEST_WORKERS: env.CT_TEST_WORKERS };
  env.CT_TEST_SUITE_SLOT_HELD = '1';
  if (env.CT_TEST_WORKERS === undefined) env.CT_TEST_WORKERS = String(workerCap(cpuCount, slots));
  let released = false;
  let removeTeardown = () => {};
  const release = () => {
    if (released) return;
    released = true;
    releaseSlot(lockPath, pid, { waitLog, now });
    for (const [key, value] of Object.entries(prior)) {
      if (value === undefined) delete env[key];
      else env[key] = value;
    }
    proc.removeListener('exit', release);
    removeTeardown();
  };
  proc.on('exit', release);
  removeTeardown = installSignalTeardown({ proc, beforeRelease, release, log });
  // `base` is the lock dir the slot was taken under: with `index` it keys the scratch worktree path
  // a --baseline adjudication reuses (#5150).
  return {
    lane, index: slotIndexOf(lockPath), slots, source, waitedMs, release, base,
  };
}

module.exports = {
  resolveSuiteSlots, chooseLane, workerCap, holdSlot, installSignalTeardown, SlotUnavailableError,
};
