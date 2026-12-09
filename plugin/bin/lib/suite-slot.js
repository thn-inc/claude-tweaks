'use strict';

// The machine-wide test-suite slot lock: a cross-process semaphore (`slot-<i>.lock`), a FIFO
// queue of waiters (`ticket-<seq>.json`) and the reclaim mutex (`slot-<i>.reclaim`) that keeps a
// dead holder's slot from being taken twice. Bounding how many suites run at once is what keeps a
// dev machine usable when sibling worktrees each run one (#3969, #4333).
//
// Two callers share this one implementation, one lock directory and one ticket format:
// tools/run-tests.js (the maintainer test runner) and bin/verify.js (the shipped verify gate). Do not
// change the lock directory, the lock/ticket file names (`slot-<i>.lock`, `slot-<i>.reclaim`,
// `ticket-<seq>.json`, `subset/`, `quick/`, `waits/`) or the ticket JSON shape
// (`{ pid, startedAt, cwd, slots? }`): sibling worktrees on an older run-tests.js share the same
// directory and read these files. The wait log in `waits/` (`<YYYY-MM-DD>.jsonl`, one JSON line per
// queued/acquired/released event, plus `unslotted` when a bounded wait gave up and the run started
// without a slot) keeps its field names stable; new fields may be added.
// `heldMs` is `null` (never NaN) when the lock's start time was unreadable.
//
// The lock functions read no `process`/`os` state except through their parameters, so tests drive
// the lock with fake pids, clocks and sleeps. Three places do read the process: `isPidAlive` probes
// with `process.kill`, `ensureOwnDir` compares against `process.getuid()`, and `waitLog.warn`
// defaults to writing `process.stderr`.

const fs = require('fs');
const path = require('path');

// Matches a positive integer with no sign, fraction, or leading zero — the shape
// `CT_TEST_SUITE_SLOTS`, `CT_TEST_SUBSET_SLOTS` and `CT_TEST_QUICK_SLOTS` accept.
const POSITIVE_INT = /^[1-9]\d*$/;

// The variable that moves the lock directory (defaultSlotBase), named in ensureOwnDir's refusal.
const SLOT_DIR_VAR = 'CT_TEST_SUITE_SLOT_DIR';

// How many full suites may run at once across processes (the slot semaphore). Defaults to 1;
// `CT_TEST_SUITE_SLOTS` overrides with a positive integer. An invalid value falls back to 1 and
// says so once through `log`, so a typo is visible instead of silently changing the cap. `key`
// names the variable read — `CT_TEST_SUBSET_SLOTS` for the subset lane, same rules. `label` prefixes
// the message with the calling tool's name; each caller passes its own.
// `fallback` is the count an unset or invalid value yields (the lane's default: 1, or 2 for quick).
function resolveSlots(env, log, key = 'CT_TEST_SUITE_SLOTS', label = 'suite-slot', fallback = 1) {
  const raw = env[key];
  if (raw === undefined) return fallback;
  if (typeof raw === 'string' && POSITIVE_INT.test(raw)) return Number(raw);
  log(`${label}: ignoring invalid ${key}=${JSON.stringify(raw)} (want a positive integer) — using ${fallback} slot${fallback === 1 ? '' : 's'}.`);
  return fallback;
}

// The most files a run may name and still use the quick lane (#5761).
const QUICK_MAX_FILES = 4;

// Whether a run of `fileCount` test files is small enough for the quick lane: the one place both callers
// (tools/run-tests.js, plugin/bin/verify.js) apply QUICK_MAX_FILES.
function isQuickFileCount(fileCount) {
  return fileCount <= QUICK_MAX_FILES;
}

// The slot lanes: `sub` is the directory under the slot base (null = the base itself), `slotsVar` the
// knob that sets the lane's width, `defaultSlots` its width when the knob is unset or invalid.
const LANES = Object.freeze({
  full: Object.freeze({ sub: null, slotsVar: 'CT_TEST_SUITE_SLOTS', defaultSlots: 1 }),
  subset: Object.freeze({ sub: 'subset', slotsVar: 'CT_TEST_SUBSET_SLOTS', defaultSlots: 1 }),
  quick: Object.freeze({ sub: 'quick', slotsVar: 'CT_TEST_QUICK_SLOTS', defaultSlots: 2 }),
});
const LANE_NAMES = Object.freeze(Object.keys(LANES));

// The slot lane a run waits in: `full` is the base directory, `subset` (a `--files-from` run) its
// `subset/` directory, `quick` (a few named files) its `quick/` directory (#5761). Pure: `baseDir`
// and `lane` are parameters; any other `lane` (a boolean included) throws.
function slotLane(baseDir, lane) {
  if (typeof lane !== 'string' || !Object.hasOwn(LANES, lane)) {
    throw new TypeError(`slotLane: unknown lane ${JSON.stringify(lane)} (want one of ${LANE_NAMES.join(', ')})`);
  }
  const { sub, slotsVar, defaultSlots } = LANES[lane];
  return { dir: sub === null ? baseDir : path.join(baseDir, sub), slotsVar, defaultSlots };
}

// Whether `pid` names a live process: signal 0 probes without delivering anything. ESRCH means
// gone; EPERM means it exists but belongs to someone else, which still counts as alive — a slot
// holder we cannot signal must not be treated as dead and have its lock stolen. A non-positive or
// non-integer pid is never a process: `kill(0, 0)` would probe our own process group and report it
// alive forever.
function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err.code === 'EPERM';
  }
}

// Creates `lockPath` exclusively (`wx`) with the holder's identity. Returns false when another
// process already owns the file; any other error propagates. The identity is what lets a waiter
// name the holder and lets a later run tell a dead holder from a live one. `extra` fields ride
// along in the identity (a queue ticket records its `slots` limit there); a slot lock passes none.
function createLock(lockPath, pid, cwd, now, extra = {}) {
  let fd;
  try {
    fd = fs.openSync(lockPath, 'wx');
  } catch (err) {
    if (err.code === 'EEXIST') return false;
    throw err;
  }
  try {
    fs.writeSync(fd, JSON.stringify({ pid, startedAt: new Date(now()).toISOString(), cwd, ...extra }));
  } catch (err) {
    // An empty lock left behind would read as a live unknown holder and stall every other run
    // for `staleUnparseableMs`, so a failed write removes the file before surfacing the error.
    fs.closeSync(fd);
    unlinkQuiet(lockPath);
    throw err;
  }
  fs.closeSync(fd);
  return true;
}

// Stands in for a holder whose identity is not readable (caught between create and write, or a
// reclaim in flight).
const UNKNOWN_HOLDER = Object.freeze({ pid: 'unknown', cwd: 'unknown', startedAt: 'unknown' });

// Classifies an existing lock file: `null` if it vanished, `{ stale: true }` if it is
// reclaimable (dead holder, or unparseable and older than `staleUnparseableMs`), else the
// held-by info. A fresh unparseable file is a holder caught between create and write, so it is
// treated as held with unknown identity rather than reclaimed.
function readHolder(lockPath, { isAlive, now, staleUnparseableMs }) {
  let text;
  let mtimeMs;
  try {
    text = fs.readFileSync(lockPath, 'utf8');
    mtimeMs = fs.statSync(lockPath).mtimeMs;
  } catch (err) {
    if (err.code === 'ENOENT') return null;
    throw err;
  }
  let held;
  try {
    held = JSON.parse(text);
  } catch (_) {
    held = null;
  }
  if (held && Number.isInteger(held.pid) && held.pid > 0) {
    return isAlive(held.pid) ? { pid: held.pid, cwd: held.cwd, startedAt: held.startedAt, slots: held.slots } : { stale: true };
  }
  if (now() - mtimeMs > staleUnparseableMs) return { stale: true };
  return UNKNOWN_HOLDER;
}

function unlinkQuiet(p) {
  try {
    fs.unlinkSync(p);
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
}

// Creates the reclaim mutex exclusively; false when it already exists.
function createMutex(mutex) {
  try {
    fs.closeSync(fs.openSync(mutex, 'wx'));
    return true;
  } catch (err) {
    if (err.code === 'EEXIST') return false;
    throw err;
  }
}

// Reclaims a lock its caller judged stale, atomically enough that two reclaimers cannot both end
// up holding the slot. The race without a mutex: A and B both read the same dead lock; A unlinks it
// and creates its own; B then unlinks A's live lock and creates its own — both hold the slot. So
// only the process that creates `slot-<i>.reclaim` (`wx`) may reclaim, and under it the lock is
// RE-READ and must still be stale before the unlink + create. A mutex older than `staleReclaimMs`
// was left by a reclaimer that crashed inside its window: it is cleared and taken once. Residual
// risk: a reclaimer crashing inside the window, or two processes clearing the same old mutex, can
// at worst let two suites run at once one time — never a deadlock, since the mutex always ages out.
// Returns true when `lockPath` is now ours; false when someone else holds or is reclaiming it.
function reclaimSlot(lockPath, { pid, cwd, isAlive, now, staleUnparseableMs, staleReclaimMs }) {
  const mutex = lockPath.replace(/\.lock$/, '.reclaim');
  if (!createMutex(mutex)) {
    let ageMs;
    try {
      ageMs = now() - fs.statSync(mutex).mtimeMs;
    } catch (err) {
      if (err.code !== 'ENOENT') throw err;
    }
    if (ageMs !== undefined && ageMs <= staleReclaimMs) return false;
    unlinkQuiet(mutex);
    if (!createMutex(mutex)) return false;
  }
  try {
    const holder = readHolder(lockPath, { isAlive, now, staleUnparseableMs });
    if (holder !== null && !holder.stale) return false;
    if (holder !== null) unlinkQuiet(lockPath);
    return createLock(lockPath, pid, cwd, now);
  } finally {
    unlinkQuiet(mutex);
  }
}

// Creates `dir` if needed and refuses it unless it is a real directory owned by this user. The slot
// and run-root parents sit at fixed names under the tmpdir; where that is a shared, world-writable
// /tmp (multi-user Linux), another user could pre-create either — a symlink steering the sweep's
// deletes, or a directory of theirs holding a lock that blocks every run. Throws on a mismatch.
// A user who does not own such a directory cannot remove it from a sticky /tmp either, so when the
// directory has an override variable (`overrideVar`, `CT_TEST_SUITE_SLOT_DIR` for the slot lock)
// the message names it as the way out.
function ensureOwnDir(dir, overrideVar = null) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const st = fs.lstatSync(dir);
  const uid = typeof process.getuid === 'function' ? process.getuid() : null;
  if (!st.isDirectory() || (uid !== null && st.uid !== uid)) {
    const override = overrideVar ? `, or set ${overrideVar} to a directory this user owns` : '';
    throw new Error(`${dir} is not a directory owned by this user — remove it and re-run${override}.`);
  }
}

// The queue tickets in `dir` (`ticket-<seq>.json`), oldest first. Only names of exactly that shape
// count, so `slot-*.lock`, `.reclaim` mutexes and the `subset/` lane directory are never tickets.
function listTickets(dir) {
  const tickets = [];
  for (const name of fs.readdirSync(dir)) {
    const match = /^ticket-(\d+)\.json$/.exec(name);
    if (match) tickets.push({ seq: Number(match[1]), path: path.join(dir, name) });
  }
  return tickets.sort((a, b) => a.seq - b.seq);
}

// Joins the queue: creates the ticket after the highest one listed (1 when none), recording the
// waiter's `slots` limit, and moves to the next number whenever another process took the one tried.
function takeTicket(dir, { pid, cwd, now, slots }) {
  const listed = listTickets(dir);
  for (let seq = listed.length ? listed[listed.length - 1].seq + 1 : 1; ; seq++) {
    const ticketPath = path.join(dir, `ticket-${seq}.json`);
    if (createLock(ticketPath, pid, cwd, now, { slots })) return { seq, path: ticketPath };
  }
}

// The tickets ahead of `seq`, judged like slot locks: a stale one (dead pid, our own pid, or
// unparseable and older than `staleUnparseableMs` — never age alone) is removed, a vanished one is
// skipped. `floor` is the lowest slot index the caller may try: the largest limit among the live
// tickets ahead (0 when none), where a ticket's limit is its `slots` when that is a positive integer
// and unlimited (`Infinity`) otherwise, so a ticket whose limit is unreadable blocks every index.
// `first` is the lowest live ticket ahead whose limit reaches the caller's own `slots` — the one
// that alone blocks every index the caller can use — or null; it exists whenever `floor >= slots`.
// `holderOpts.slots` is the caller's limit.
function ticketsAhead(dir, seq, holderOpts) {
  let floor = 0;
  let first = null;
  for (const ticket of listTickets(dir)) {
    if (ticket.seq >= seq) break;
    const holder = readHolder(ticket.path, holderOpts);
    if (holder === null) continue;
    if (holder.stale) {
      unlinkQuiet(ticket.path);
      continue;
    }
    const limit = Number.isInteger(holder.slots) && holder.slots > 0 ? holder.slots : Infinity;
    if (limit > floor) floor = limit;
    if (!first && limit >= holderOpts.slots) first = { ...holder, lockPath: ticket.path };
  }
  return { floor, first };
}

// Whether the lock or ticket at `filePath` still names `pid`: false when it was deleted, is
// unparseable or not an object (`null` included), or a newcomer was numbered into its seq.
function namesPid(filePath, pid) {
  try {
    const held = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    return !!held && held.pid === pid;
  } catch (err) {
    if (err.code === 'ENOENT' || err instanceof SyntaxError) return false;
    throw err;
  }
}

// Takes one of `slots` cross-process suite slots (`slot-<i>.lock` in `dir`) and returns the lock
// path, polling every `pollMs` until one frees up (#3969). Waiters are served in arrival order
// (#4333): each takes a `ticket-<seq>.json` first and tries a slot only past the tickets ahead of
// it. Tickets decide order only; the slot locks still decide exclusivity. Each ticket records its
// `slots` limit, and a waiter may try `slot-<i>` only when no earlier live ticket has `slots > i` —
// so a later arrival with a higher limit still takes an index the waiters ahead of it cannot use,
// and a ticket whose limit is unreadable counts as unlimited and blocks every index. A ticket is
// stale by pid liveness, never by age — a live waiter's ticket may legitimately be hours old. A
// number below a live ticket is practically never reissued (a later arrival lists the directory
// while every earlier live waiter's ticket exists), so reaping a stale ticket ahead practically never
// deletes a newer one. Two races remain: `takeTicket`'s list-then-create is not atomic (P lists none,
// W1 and W2 create tickets 1 and 2, W1 acquires and removes ticket 1, P creates ticket 1 below live
// ticket 2, so P is served ahead of W2), and `ticketsAhead`'s read-then-unlink is not atomic (two
// reapers judging ticket k stale can delete a fresh ticket reissued at k in between; the waiter
// that lost its ticket fails its own-ticket check, `namesPid`, on its next poll and rejoins at the
// tail).
// Residual risk: a ticket whose pid was reused by an unrelated process, or whose waiter is stopped
// rather than dead, blocks the queue until a human deletes the ticket the log line names — the same
// risk slot locks already accept. The usual source of an orphan ticket is an interrupted wait: a
// default SIGINT/SIGTERM during the synchronous `Atomics.wait` skips `finally`, and such a ticket
// is reaped once its pid is dead unless the pid has been reused (the case above). A lock held by a
// dead pid is reclaimed immediately, so a crashed run never wedges the queue. The wait message is
// logged once per call.
// `isAlive`, `now`, `sleep` and `log` are parameters so tests never touch real processes or time.
// A lock or ticket naming our own `pid` is stale by definition — a prior run that crashed and whose
// pid the OS then reused for this one — so it is reclaimed rather than waited on forever.
// `maxWaitMs` (ms; null = wait without limit) bounds the wait: checked after each poll sleep, the call
// returns null on expiry and leaves no ticket behind. `onQueued(queuedMs)` is called once with the
// time the `queued` line is stamped with, so a caller that gives up can key its own line to this run.
// `label` prefixes the wait line with the calling tool's name (each caller passes its own); `hint`
// replaces its trailing "set <slotsVar> to raise the limit" advice when that variable is not the
// caller's knob.
function acquireSlot({ dir, slots, pid, cwd, isAlive: isPidLive, now, sleep, log, pollMs = 2000, staleUnparseableMs = 600000, staleReclaimMs = 30000, slotsVar = 'CT_TEST_SUITE_SLOTS', label = 'suite-slot', hint = null, waitLog = null, maxWaitMs = null, onQueued = null }) {
  const isAlive = (holderPid) => holderPid !== pid && isPidLive(holderPid);
  ensureOwnDir(dir, SLOT_DIR_VAR);
  const advice = hint ?? `set ${slotsVar} to raise the limit`;
  const holderOpts = { isAlive, now, staleUnparseableMs, slots };
  let ticket = takeTicket(dir, { pid, cwd, now, slots });
  // The wait log (#5761): `queued` goes out before the first slot try so an abandoned wait leaves it.
  const queuedMs = now();
  const queuedAt = new Date(queuedMs).toISOString();
  if (onQueued) onQueued(queuedMs);
  if (waitLog) {
    const { lane, files = null, pattern = false, tool = null } = waitLog;
    appendWaitLine(waitLog, queuedMs, { v: 1, event: 'queued', at: queuedAt, queuedAt, lane, limit: slots, files, pattern, tool, pid, cwd });
  }
  const acquired = (lockPath) => {
    if (!waitLog) return lockPath;
    queuedAtByLock.set(lockPath, queuedAt);
    const atMs = now();
    appendWaitLine(waitLog, atMs, {
      v: 1, event: 'acquired', at: new Date(atMs).toISOString(), queuedAt, waitedMs: atMs - queuedMs,
      lane: waitLog.lane, index: slotIndexOf(lockPath), pid,
    });
    return lockPath;
  };
  let logged = false;
  try {
    for (;;) {
      // Our ticket must still be ours: deleted by hand, unparseable, or naming another pid (a newcomer
      // numbered into our deleted seq). Rejoin at the tail; the file at the old path is not ours to remove.
      if (!namesPid(ticket.path, pid)) ticket = takeTicket(dir, { pid, cwd, now, slots });
      const { floor, first } = ticketsAhead(dir, ticket.seq, holderOpts);
      let blocker = null;
      for (let i = floor; i < slots; i++) {
        const lockPath = path.join(dir, `slot-${i}.lock`);
        if (createLock(lockPath, pid, cwd, now)) return acquired(lockPath);
        const holder = readHolder(lockPath, { isAlive, now, staleUnparseableMs });
        if (holder === null || holder.stale) {
          if (reclaimSlot(lockPath, { pid, cwd, isAlive, now, staleUnparseableMs, staleReclaimMs })) return acquired(lockPath);
          // Someone else is reclaiming this slot or won it: it is held now, so keep scanning.
          if (!blocker) blocker = { ...UNKNOWN_HOLDER, lockPath };
          continue;
        }
        if (!blocker || blocker.pid === 'unknown') blocker = { ...holder, lockPath };
      }
      if (!logged) {
        logged = true;
        // The lock or ticket path is named so a maintainer can delete one whose pid was reused by an
        // unrelated long-lived process (isAlive cannot tell it from the run that took the slot).
        log(
          floor >= slots
            ? `${label}: waiting for a test-suite slot — queued behind pid ${first.pid} (cwd ${first.cwd}) ` +
                `since ${first.startedAt}; ${advice} (ticket: ${first.lockPath})`
            : `${label}: waiting for a test-suite slot — held by pid ${blocker.pid} (cwd ${blocker.cwd}) ` +
                `since ${blocker.startedAt}; ${advice} (lock: ${blocker.lockPath})`,
        );
      }
      sleep(pollMs);
      // A bounded wait gives up here; the finally below removes our ticket. No `acquired` line is written.
      if (maxWaitMs !== null && now() - queuedMs >= maxWaitMs) return null;
    }
  } finally {
    releaseSlot(ticket.path, pid); // removes the ticket only while it still names our pid
  }
}

// Frees `lockPath` only if it still names `pid`, so a run that lost its lock to a reclaim never
// deletes the new owner's. Never throws: this runs on exit paths where a failure must not mask
// the suite's own exit code.
// With `waitLog` (the one `acquireSlot` got) it also writes the `released` line when it removed the lock.
function releaseSlot(lockPath, pid, { waitLog = null, now = Date.now } = {}) {
  const queuedAt = queuedAtByLock.get(lockPath);
  queuedAtByLock.delete(lockPath);
  let startedAt = null;
  let removed = false;
  try {
    if (namesPid(lockPath, pid)) {
      if (waitLog) startedAt = readStartedAt(lockPath);
      fs.unlinkSync(lockPath);
      removed = true;
    }
  } catch (_) {
    // missing, unparseable or already gone — nothing to release
  }
  // No `queuedAt` means this process never acquired the lock: there is no run to attach a line to, so none is written.
  if (removed && waitLog && queuedAt !== undefined) {
    const atMs = now();
    const startMs = startedAt === null ? NaN : Date.parse(startedAt);
    const heldMs = Number.isNaN(startMs) ? null : atMs - startMs;
    appendWaitLine(waitLog, atMs, {
      v: 1, event: 'released', at: new Date(atMs).toISOString(), queuedAt,
      lane: waitLog.lane, index: slotIndexOf(lockPath), pid, heldMs,
    });
  }
}

// The lock's `startedAt`, read directly; null when the file vanished or holds no readable time.
function readStartedAt(lockPath) {
  try {
    const held = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
    return held && typeof held.startedAt === 'string' ? held.startedAt : null;
  } catch (_) {
    return null;
  }
}

// How many days of day files the wait log keeps (#5761).
const WAIT_LOG_RETENTION_DAYS = 14;
// A wait-log day file's name, `<YYYY-MM-DD>.jsonl` (UTC day); tools/slot-waits.js reads the same names.
const DAY_FILE = /^(\d{4})-(\d{2})-(\d{2})\.jsonl$/;
const DAY_MS = 86400000;

// `queuedAt` of each lock `acquireSlot` took with a wait log, so `releaseSlot` can carry it on `released`.
const queuedAtByLock = new Map();
let waitLogWarned = false;

// Removes the dated day files more than WAIT_LOG_RETENTION_DAYS before `day` (YYYY-MM-DD); any other
// name, and anything that fails to unlink (a directory named like a day file), is left alone.
function pruneWaitLog(dir, day) {
  const dayMs = Date.parse(day);
  for (const name of fs.readdirSync(dir)) {
    const match = DAY_FILE.exec(name);
    if (!match) continue;
    const fileMs = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
    if ((dayMs - fileMs) / DAY_MS <= WAIT_LOG_RETENTION_DAYS) continue;
    try {
      fs.unlinkSync(path.join(dir, name));
    } catch (_) {
      // not ours to remove, or already gone
    }
  }
}

// Appends one line to `<dir>/<UTC day of atMs>.jsonl`. The exclusive create (`ax`) decides who made the
// day file; only that writer prunes. Never throws: a failure warns once per process and the run goes on.
function appendWaitLine(waitLog, atMs, entry) {
  try {
    ensureOwnDir(waitLog.dir);
    const day = new Date(atMs).toISOString().slice(0, 10);
    const file = path.join(waitLog.dir, `${day}.jsonl`);
    const line = JSON.stringify(entry) + '\n';
    let created = true;
    try {
      fs.appendFileSync(file, line, { flag: 'ax' });
    } catch (err) {
      if (err.code !== 'EEXIST') throw err;
      created = false;
      fs.appendFileSync(file, line, { flag: 'a' });
    }
    if (created) {
      try {
        pruneWaitLog(waitLog.dir, day);
      } catch (_) {
        // the line is written; a failed prune is retried by the next day's writer
      }
    }
  } catch (err) {
    if (waitLogWarned) return;
    waitLogWarned = true;
    try {
      const warn = waitLog.warn ?? ((l) => process.stderr.write(l + '\n'));
      warn(`suite-slot: wait log unavailable — ${err && err.message}; the run continues without it`);
    } catch (_) {
      // the warning itself failed; the run still continues
    }
  }
}

// Writes the `unslotted` wait-log line: a bounded wait (`maxWaitMs`) expired and the run starts without a
// slot. `queuedAtMs` is the time acquireSlot stamped its `queued` line with (holdSlot's timed-out result
// carries it), so readers group the two lines as one run; `limit` is the slot count, as on `queued`, and
// the wait limit is `maxWaitMs`. Never throws (appendWaitLine warns once and carries on).
function appendUnslotted({ dir, lane, limit, maxWaitMs = null, files = null, pattern = false, tool = null, pid, cwd, queuedAtMs, waitedMs, now = Date.now, warn }) {
  const atMs = now();
  appendWaitLine({ dir, warn }, atMs, {
    v: 1, event: 'unslotted', at: new Date(atMs).toISOString(), queuedAt: new Date(queuedAtMs).toISOString(),
    waitedMs, lane, limit, maxWaitMs, files, pattern, tool, pid, cwd,
  });
}

// The `<i>` of a `slot-<i>.lock` basename (the path acquireSlot returns), null for any other name.
function slotIndexOf(lockPath) {
  const match = /^slot-(\d+)\.lock$/.exec(path.basename(lockPath));
  return match ? Number(match[1]) : null;
}

// Where the slot locks live: `CT_TEST_SUITE_SLOT_DIR` when it is a non-empty string, else
// `ct-test-suite-slots` under `tmpdir`. Pure: `env` and `tmpdir` are parameters.
function defaultSlotBase(env, tmpdir) {
  const override = env[SLOT_DIR_VAR];
  return typeof override === 'string' && override !== '' ? override : path.join(tmpdir, 'ct-test-suite-slots');
}

// The live slot holders under `baseDir`, ordered by lane (LANE_NAMES) then slot index. Read-only: it
// only lists and reads `slot-<i>.lock` files (never readHolder, which stats for reclaim, nor any
// create, unlink or rename), so a dead or unparseable lock is skipped and left for acquireSlot to reclaim.
// A missing lane directory yields nothing; `isAlive` is a parameter so tests use fake pids.
function listSlotHolders(baseDir, { isAlive = isPidAlive } = {}) {
  const holders = [];
  for (const lane of LANE_NAMES) {
    const { dir } = slotLane(baseDir, lane);
    let names;
    try {
      names = fs.readdirSync(dir);
    } catch (_) {
      continue;
    }
    const slots = [];
    for (const name of names) {
      const match = /^slot-(\d+)\.lock$/.exec(name);
      if (match) slots.push({ index: Number(match[1]), name });
    }
    slots.sort((a, b) => a.index - b.index);
    for (const { index, name } of slots) {
      let held;
      try {
        held = JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'));
      } catch (_) {
        continue;
      }
      if (!held || !Number.isInteger(held.pid) || held.pid <= 0 || !isAlive(held.pid)) continue;
      holders.push({ lane, index, pid: held.pid, cwd: held.cwd, startedAt: held.startedAt });
    }
  }
  return holders;
}

module.exports = {
  listSlotHolders, isPidAlive, ensureOwnDir, acquireSlot, appendUnslotted, releaseSlot, slotLane, resolveSlots, slotIndexOf, defaultSlotBase, SLOT_DIR_VAR,
  QUICK_MAX_FILES, isQuickFileCount, LANE_NAMES, WAIT_LOG_RETENTION_DAYS, WAIT_LOG_DAY_FILE: DAY_FILE,
};
