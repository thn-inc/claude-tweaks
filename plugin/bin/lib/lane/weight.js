'use strict';
// The lane's weight rules (#6856), the bottom layer queue.js and state.js both build on: capacity,
// room, the weight already in use, outside slot holders, the process listing, and the injectable
// deps. It requires neither of them, so the lane's modules depend one way: weight <- state <- queue.
// Outside-holder rule: a suite-slot holder that sits under no running entry's recorded shell and is not
// a self entry's owner (running, or waiting: it took its slot first, #6860) or a descendant is outside the lane
// and weighs workerCap(capacity, 1).
// Fail-open posture: a process listing that cannot be read (null) makes every holder count as outside,
// so the lane over-counts weight rather than admitting a call it cannot prove has room.
const os = require('os');
const fs = require('fs');
const { execFileSync } = require('child_process');
const { workerCap } = require('../verify/slot');
const { isPidAlive } = require('../suite-slot');

// The lane's own bound on the process listing: the listing runs inside the lane lock, so a hung ps
// must not hold the lock past every waiter's bound. On timeout the listing reads as null (fail-open).
const LIST_TIMEOUT_MS = 2000;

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
  // A waiting self entry already holds its own suite slot (slot first, lane second, #6860): that holder is the
  // entry itself, whose weight counts once it runs, so it never counts as an outside holder against its own room.
  for (const e of entries) if (e.kind === 'self' && e.state === 'waiting') covered.add(e.pid);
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

function listProcesses({ env = process.env, exec = execFileSync } = {}) {
  try {
    const out = exec('ps', ['-axo', 'pid=,ppid='], {
      encoding: 'utf8', windowsHide: true, timeout: LIST_TIMEOUT_MS, maxBuffer: 16 * 1024 * 1024, env: { ...env, LC_ALL: 'C' },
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
  LIST_TIMEOUT_MS, laneCapacity, hasRoom, outsideWeight, ancestorsOf, weightInUse, needsProcesses, listProcesses, laneDeps,
};
