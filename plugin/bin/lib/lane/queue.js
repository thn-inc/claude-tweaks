// The heavy-run lane's queue (#6856): the order rule, admission, and the waiting loop. The weight rules
// (capacity, room, the weight already in use, outside slot holders) live in weight.js and are re-exported.
// Order rule: waiting calls are ordered by askedAt then id; a later call may pass an earlier one that
// has no room, but only until that earlier one has waited PASS_LIMIT_MS, so a heavy call is never starved.
'use strict';
const fs = require('fs');
const {
  LIST_TIMEOUT_MS, laneCapacity, hasRoom, outsideWeight, ancestorsOf, weightInUse, needsProcesses, listProcesses, laneDeps,
} = require('./weight');
const { probeLane, reapGone, laneSnapshot } = require('./state');
const { laneHome, laneTmp, entriesDir, ensureEntriesDir } = require('./paths');
const { writeEntry, readEntries, updateEntry, takeForRemoval } = require('./entries');
const { withLaneLock } = require('./lock');
const { waitBoundMs } = require('./wait-bound');

const PASS_LIMIT_MS = 60000;
const POLL_MS = 1000;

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

// A call that waits for room (#6856). Writes the caller's waiting entry, then polls under the lane lock:
// reap gone owners, read the live entries and slot holders, and mark the entry running when it may be
// admitted or has waited its bound. A busy lane lock (LOCK_TIMEOUT) is not an unreadable lane: that poll
// is skipped, and a lock still busy at the bound starts the call without room, marking its own entry
// running outside the lock (only the owner updates its entry). Any other failure returns { unavailable }
// after removing the entry it wrote, so no waiting entry is left to block later callers. Writes no output.
function waitForRoom({ entry, deps }) {
  let file = null;
  try {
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
          const { entries: live, inUse, capacity } = laneSnapshot({ tmp, now: d.now(), deps: d });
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
  PASS_LIMIT_MS, POLL_MS, LIST_TIMEOUT_MS, laneCapacity, hasRoom, outsideWeight, weightInUse, needsProcesses,
  orderWaiting, mayAdmit, listProcesses, ancestorsOf, laneDeps, waitForRoom, findHoldingEntry,
};
