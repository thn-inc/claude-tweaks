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
const { isPidAlive } = require('../suite-slot');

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

module.exports = {
  PASS_LIMIT_MS, POLL_MS, laneCapacity, hasRoom, outsideWeight, weightInUse, needsProcesses,
  orderWaiting, mayAdmit, listProcesses, ancestorsOf, laneDeps,
};
