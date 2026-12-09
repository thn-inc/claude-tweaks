// The heavy-run lane's queue rules (#6856): capacity, room, the weight already in use, the order rule.
// Order rule: waiting calls are ordered by askedAt then id; a later call may pass an earlier one that
// has no room, but only until that earlier one has waited PASS_LIMIT_MS, so a heavy call is never starved.
// Outside-holder rule: a suite-slot holder that sits under no running entry's recorded shell and is not
// a running self entry's owner (or its descendant) is outside the lane and weighs workerCap(capacity, 1).
// Fail-open posture: a process listing that cannot be read (null) makes every holder count as outside,
// so the lane over-counts weight rather than admitting a call it cannot prove has room.
'use strict';
const os = require('os');
const fs = require('fs');
const { execFileSync } = require('child_process');
const { workerCap } = require('../verify/slot');
const { isPidAlive, listSlotHolders, defaultSlotBase } = require('../suite-slot');
const { laneHome, laneTmp, entriesDir, ensureEntriesDir } = require('./paths');
const { writeEntry, readEntries, updateEntry, takeForRemoval } = require('./entries');
const { withLaneLock } = require('./lock');
const { waitBoundMs } = require('./wait-bound');

const PASS_LIMIT_MS = 60000;
const POLL_MS = 1000;

function laneCapacity({ osImpl = os } = {}) {
  return typeof osImpl.availableParallelism === 'function' ? osImpl.availableParallelism() : osImpl.cpus().length;
}

// The lane is empty when nothing is in use, so a call heavier than the whole capacity still runs alone.
function hasRoom({ inUse, weight, capacity }) {
  return inUse === 0 || inUse + weight <= capacity;
}

function outsideWeight(capacity) {
  return workerCap(capacity, 1);
}

// The pid itself, then each parent upward; stops at pid 1, a pid absent from the listing, or a repeat.
function ancestorsOf(pid, processes) {
  const parentOf = new Map((processes || []).map((p) => [p.pid, p.ppid]));
  const chain = [];
  const seen = new Set();
  let cur = pid;
  while (Number.isInteger(cur) && cur !== 1 && !seen.has(cur)) {
    chain.push(cur);
    seen.add(cur);
    if (!parentOf.has(cur)) break;
    cur = parentOf.get(cur);
  }
  return chain;
}

function runningOf(entries) {
  return entries.filter((e) => e.state === 'running');
}

function weightInUse({ entries, holders, processes, capacity }) {
  const running = runningOf(entries);
  const covered = new Set();
  for (const e of running) {
    if (e.kind === 'self') covered.add(e.pid);
    if (e.shellPid != null) covered.add(e.shellPid);
  }
  const weight = outsideWeight(capacity);
  const outsideHolders = [];
  for (const h of holders) {
    const chain = processes === null ? [h.pid] : ancestorsOf(h.pid, processes);
    if (chain.some((p) => covered.has(p))) continue;
    outsideHolders.push({ lane: h.lane, index: h.index, pid: h.pid, cwd: h.cwd, startedAt: h.startedAt, weight });
  }
  const inUse = running.reduce((sum, e) => sum + e.weight, 0) + outsideHolders.length * weight;
  return { inUse, outsideHolders };
}

// The process listing is only worth reading when some holder could sit under a running entry's shell or self owner.
function needsProcesses({ entries, holders }) {
  if (holders.length === 0) return false;
  return runningOf(entries).some((e) => e.shellPid != null || e.kind === 'self');
}

function orderWaiting(entries) {
  return entries
    .filter((e) => e.state === 'waiting')
    .sort((a, b) => (Date.parse(a.askedAt) - Date.parse(b.askedAt)) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

function mayAdmit({ entry, waiting, inUse, capacity, now }) {
  if (!hasRoom({ inUse, weight: entry.weight, capacity })) return false;
  const ordered = orderWaiting(waiting);
  const at = ordered.findIndex((e) => e.id === entry.id);
  // A candidate missing from `waiting` is conservatively treated as last: every waiting entry counts as ahead of it.
  const before = at === -1 ? ordered : ordered.slice(0, at);
  return !before.some((e) => hasRoom({ inUse, weight: e.weight, capacity }) || now - Date.parse(e.askedAt) >= PASS_LIMIT_MS);
}

function listProcesses({ env = process.env, exec = execFileSync } = {}) {
  try {
    const out = exec('ps', ['-axo', 'pid=,ppid='], {
      encoding: 'utf8', windowsHide: true, maxBuffer: 16 * 1024 * 1024, env: { ...env, LC_ALL: 'C' },
    });
    const rows = [];
    for (const line of String(out).split('\n')) {
      const m = /^\s*(\d+)\s+(\d+)\s*$/.exec(line);
      if (m) rows.push({ pid: Number(m[1]), ppid: Number(m[2]) });
    }
    return rows;
  } catch {
    return null;
  }
}

function laneDeps(deps = {}) {
  const d = { ...deps };
  if (!('now' in d)) d.now = Date.now;
  if (!('sleep' in d)) d.sleep = (ms) => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); };
  if (!('isAlive' in d)) d.isAlive = isPidAlive;
  if (!('listProcesses' in d)) d.listProcesses = listProcesses;
  if (!('osImpl' in d)) d.osImpl = os;
  if (!('env' in d)) d.env = process.env;
  if (!('tmpdir' in d)) d.tmpdir = os.tmpdir();
  if (!('homedir' in d)) d.homedir = os.homedir();
  if (!('hostname' in d)) d.hostname = os.hostname();
  if (!('platform' in d)) d.platform = process.platform;
  if (!('fs' in d)) d.fs = fs;
  return d;
}

// A call that waits for room (#6856). Writes the caller's waiting entry, then polls under the lane lock:
// reap gone owners, read the live entries and slot holders, and mark the entry running when it may be
// admitted or has waited its bound. A busy lane lock (LOCK_TIMEOUT) is not an unreadable lane: that poll
// is skipped, and a lock still busy at the bound starts the call without room, marking its own entry
// running outside the lock (only the owner updates its entry). Any other failure returns { unavailable }
// after removing the entry it wrote, so no waiting entry is left to block later callers. Writes no output.
function waitForRoom({ entry, deps }) {
  let file = null;
  try {
    // Required here, not at load: state.js requires this file at load.
    const { reapGone, probeLane, liveRows } = require('./state');
    const d = laneDeps(deps);
    const home = laneHome(d.env, d.homedir);
    const tmp = laneTmp(d.env, d.tmpdir);
    const bound = Number.isFinite(entry.waitBoundMs) ? entry.waitBoundMs : waitBoundMs(null);
    probeLane({ home, tmp, fs: d.fs });
    // A home that cannot be written is an unavailable lane, not a busy lock: the lane lock's fail-closed
    // mkdir would report it as LOCK_TIMEOUT and the call would wait its whole bound.
    d.fs.mkdirSync(home, { recursive: true });
    d.fs.accessSync(home, fs.constants.W_OK);
    const start = d.now();
    file = writeEntry(ensureEntriesDir(tmp), entry);
    const markRunning = (now, room) => {
      updateEntry(file, { state: 'running', startedAt: new Date(now).toISOString() });
      return { startedWithoutRoom: !room, waitedMs: now - start, entryId: entry.id };
    };
    for (;;) {
      let decided = null;
      try {
        decided = withLaneLock(home, () => {
          reapGone({ now: d.now(), deps: d });
          const live = liveRows(readEntries(entriesDir(tmp), { isPidAlive: d.isAlive }), d.now()).map((r) => r.entry);
          const holders = listSlotHolders(defaultSlotBase(d.env, d.tmpdir), { isAlive: d.isAlive });
          const processes = needsProcesses({ entries: live, holders }) ? d.listProcesses({ env: d.env }) : null;
          const capacity = laneCapacity({ osImpl: d.osImpl });
          const { inUse } = weightInUse({ entries: live, holders, processes, capacity });
          const me = live.find((e) => e.id === entry.id);
          if (!me) throw new Error('the lane entry ' + entry.id + ' vanished while waiting');
          const now = d.now();
          const room = mayAdmit({ entry: me, waiting: orderWaiting(live), inUse, capacity, now });
          return room || now - start >= bound ? markRunning(now, room) : null;
        }, { env: d.env });
      } catch (err) {
        if (!err || err.code !== 'LOCK_TIMEOUT') throw err;
        const now = d.now();
        if (now - start >= bound) decided = markRunning(now, false);
      }
      if (decided) return decided;
      d.sleep(Math.max(0, Math.min(POLL_MS, bound - (d.now() - start))));
    }
  } catch (err) {
    if (file !== null) {
      try { takeForRemoval(file); } catch { /* the entry stays; nothing more to do without output */ }
    }
    return {
      startedWithoutRoom: false, waitedMs: 0, entryId: null,
      unavailable: `${(err && err.code) || 'ERROR'}: ${err && err.message ? err.message : String(err)}`,
    };
  }
}

// The running entry whose recorded shell is in the chain of pid then its ancestors (pid itself included), or null.
// Takes no lock. A lane it cannot read is not holding: any failure returns null.
function findHoldingEntry({ pid, deps }) {
  try {
    const { reapGone } = require('./state');
    const d = laneDeps(deps);
    const tmp = laneTmp(d.env, d.tmpdir);
    reapGone({ now: d.now(), deps: d });
    const running = readEntries(entriesDir(tmp), { isPidAlive: d.isAlive })
      .filter((r) => r.alive && r.entry.state === 'running' && r.entry.shellPid != null)
      .map((r) => r.entry);
    const chain = new Set(ancestorsOf(pid, d.listProcesses({ env: d.env }) || []));
    return running.find((e) => chain.has(e.shellPid)) || null;
  } catch {
    return null;
  }
}

module.exports = {
  PASS_LIMIT_MS, POLL_MS, laneCapacity, hasRoom, outsideWeight, weightInUse, needsProcesses,
  orderWaiting, mayAdmit, listProcesses, ancestorsOf, laneDeps, waitForRoom, findHoldingEntry,
};
