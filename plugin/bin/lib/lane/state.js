'use strict';
// The heavy-run lane's state (#6856): reaping entries whose owner is gone, demand over the last
// minute, whether a repository's runs are heavy, the hold verdict, and the claim-held line.
// Reaping goes through takeForRemoval, so of two readers reaping one entry only the winner writes
// its closing line. readState takes no lock; any failure reading the lane comes back as
// { unavailable } rather than a throw.
const { laneHome, laneTmp, entriesDir, logDir, machine } = require('./paths');
const { readEntries, takeForRemoval, restoreEntry } = require('./entries');
const { appendLine, readLines } = require('./log');
const { effectiveMode } = require('./mode');
const { laneCapacity, weightInUse, needsProcesses, laneDeps } = require('./weight');
const { listSlotHolders, defaultSlotBase } = require('../suite-slot');

// A call entry is running with no shell recorded yet while its owner hands over to the shell.
const HANDOVER_GRACE_MS = 30000;
// Repository heavy (AC11): the median over the repository's worktrees of each worktree's held lane
// weight (weight × run time) in the last 7 days is at least 5 core-minutes.
const HEAVY_REPOSITORY_CORE_MS = 300000;
const HEAVY_WINDOW_MS = 7 * 86400000;
const DEMAND_WINDOW_MS = 60000;

const day = (ms) => new Date(ms).toISOString().slice(0, 10);
const finiteOr0 = (n) => (Number.isFinite(n) ? n : 0);

function probeLane({ home, tmp, fs }) {
  for (const dir of [entriesDir(tmp), logDir(home)]) {
    try {
      fs.readdirSync(dir);
    } catch (err) {
      if (!err || err.code !== 'ENOENT') throw err;
    }
  }
}

function inHandoverGrace(entry, now) {
  return entry.state === 'running' && entry.kind === 'call' && entry.shellPid == null
    && now - Date.parse(entry.startedAt) < HANDOVER_GRACE_MS;
}

function liveRows(rows, now) {
  return rows.filter((r) => r.alive || inHandoverGrace(r.entry, now));
}

function closingLine(entry, { now, machine: machineName }) {
  const started = Date.parse(entry.startedAt);
  return {
    event: 'run', askedAt: entry.askedAt, machine: machineName, mode: entry.mode, repository: entry.repository,
    repositoryKey: entry.repositoryKey, worktree: entry.worktree, asker: entry.asker, commands: entry.commands,
    weight: entry.weight, waitedMs: started - Date.parse(entry.askedAt), wallMs: now - started, cpuMs: null,
    perCommand: [], withRoom: false, startsDocker: false, ended: 'watcher-gone',
  };
}

function machineName(d) {
  return machine({ hostname: d.hostname, cores: laneCapacity({ osImpl: d.osImpl }) }).name;
}

function reapGone({ now, deps }) {
  const d = laneDeps(deps);
  const home = laneHome(d.env, d.homedir);
  const tmp = laneTmp(d.env, d.tmpdir);
  let removed = 0;
  for (const row of readEntries(entriesDir(tmp), { isPidAlive: d.isAlive })) {
    if (row.alive || inHandoverGrace(row.entry, now)) continue;
    const taken = takeForRemoval(row.path);
    if (!taken) continue;
    // The watcher's takeover can land between the read above and the take, so the entry just taken may
    // now name a live owner: put it back untouched rather than reap a running call.
    if (d.isAlive(taken.pid)) { restoreEntry(row.path, taken); continue; }
    removed += 1;
    if (taken.state === 'running' && taken.kind === 'call' && taken.shellPid != null) {
      appendLine(home, closingLine(taken, { now, machine: machineName(d) }), { now: () => now });
    }
  }
  return { removed };
}

// One reading of the lane's live load: reap gone owners, then the live entries, the slot holders and
// the weight in use. readState and waitForRoom's admission both read the lane through it, so the
// ct-lane state verdict and the admission decision always count the same things.
function laneSnapshot({ tmp, now, deps }) {
  const d = laneDeps(deps);
  reapGone({ now, deps: d });
  const entries = liveRows(readEntries(entriesDir(tmp), { isPidAlive: d.isAlive }), now).map((r) => r.entry);
  const holders = listSlotHolders(defaultSlotBase(d.env, d.tmpdir), { isAlive: d.isAlive });
  const processes = needsProcesses({ entries, holders }) ? d.listProcesses({ env: d.env }) : null;
  const capacity = laneCapacity({ osImpl: d.osImpl });
  const { inUse, outsideHolders } = weightInUse({ entries, holders, processes, capacity });
  return { entries, capacity, inUse, outsideHolders };
}

// The time-average over the last minute of the weight asked for and not finished (AC10, AC21). A live
// entry counts from its askedAt, so a waiting call is demand too; a run line counts over its whole span,
// asked + waited + ran; an outside slot holder counts from its startedAt (the window start when that is
// unreadable). A finished run is a log line and no longer an entry, so nothing counts twice. A
// measuring run (one of a newly nominated command's first runs, which never waits) is not lane demand,
// and claim-held, mode and outside-load lines are not runs.
function demandLastMinute({ entries, lines, outsideHolders, now }) {
  const windowStart = now - DEMAND_WINDOW_MS;
  let integral = 0;
  const add = (weight, start, end) => {
    const overlap = Math.min(end, now) - Math.max(start, windowStart);
    if (Number.isFinite(weight) && Number.isFinite(overlap) && overlap > 0) integral += weight * overlap;
  };
  for (const e of entries) add(e.weight, Date.parse(e.askedAt), now);
  for (const l of lines) {
    if (!l || l.event !== 'run' || l.measuring) continue;
    const asked = Date.parse(l.askedAt);
    add(l.weight, asked, asked + finiteOr0(l.waitedMs) + finiteOr0(l.wallMs));
  }
  for (const h of outsideHolders) {
    const started = Date.parse(h.startedAt);
    add(h.weight, Number.isFinite(started) ? started : windowStart, now);
  }
  return integral / DEMAND_WINDOW_MS;
}

function median(values) {
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

// Whether a repository's runs are heavy (AC11, AC21): sum each worktree's counted runs, weight × wallMs,
// over the last 7 days, and compare the median across worktrees that ran at least once. Measuring runs
// are left out, as in demandLastMinute. The match is by repositoryKey when the caller has it, else by the
// shown name, so two repositories whose main checkouts share a folder name count together on purpose
// (`ct-lane state --repository <name>`); callers that hold the key pass it.
function repositoryHeavy({ lines, repositoryKey, repository, now }) {
  if (!repositoryKey && !repository) return false;
  const perWorktree = new Map();
  for (const l of lines) {
    if (!l || l.event !== 'run' || l.measuring) continue;
    const asked = Date.parse(l.askedAt);
    if (!(asked >= now - HEAVY_WINDOW_MS && asked <= now)) continue;
    if (repositoryKey ? l.repositoryKey !== repositoryKey : l.repository !== repository) continue;
    if (typeof l.worktree !== 'string' || l.worktree === '') continue;
    const coreMs = l.weight * l.wallMs;
    if (!Number.isFinite(coreMs)) continue;
    perWorktree.set(l.worktree, (perWorktree.get(l.worktree) || 0) + coreMs);
  }
  if (perWorktree.size === 0) return false;
  return median(perWorktree.values()) >= HEAVY_REPOSITORY_CORE_MS;
}

function readState({ repositoryKey, repository, now, deps } = {}) {
  try {
    const d = laneDeps(deps);
    const at = Number.isFinite(now) ? now : d.now();
    const home = laneHome(d.env, d.homedir);
    const tmp = laneTmp(d.env, d.tmpdir);
    probeLane({ home, tmp, fs: d.fs });
    const { entries, capacity, inUse, outsideHolders } = laneSnapshot({ tmp, now: at, deps: d });
    const waitingEntries = entries.filter((e) => e.state === 'waiting');
    const waitingWeight = waitingEntries.reduce((sum, e) => sum + e.weight, 0);
    const lines = readLines(home, { from: day(at - HEAVY_WINDOW_MS), to: day(at) });
    const lastMinute = demandLastMinute({ entries, lines, outsideHolders, now: at });
    const heavy = repositoryHeavy({ lines, repositoryKey, repository, now: at });
    const congested = lastMinute > capacity;
    const mode = effectiveMode({ home, env: d.env, platform: d.platform }).mode;
    return {
      v: 1,
      machine: machine({ hostname: d.hostname, cores: capacity }).name,
      at: new Date(at).toISOString(),
      mode,
      capacity,
      running: inUse,
      waiting: waitingEntries.length,
      waitingWeight,
      demand: inUse + waitingWeight,
      demandLastMinute: lastMinute,
      congested,
      repositoryHeavy: heavy,
      hold: mode === 'holding' && congested && heavy,
      entries,
      outsideHolders,
    };
  } catch (err) {
    return { unavailable: `${(err && err.code) || 'ERROR'}: ${err && err.message ? err.message : String(err)}` };
  }
}

function appendClaimHeld({ repository, repositoryKey, waitedMs, cleared, deps }) {
  const d = laneDeps(deps);
  const home = laneHome(d.env, d.homedir);
  const at = new Date(d.now()).toISOString();
  return appendLine(home, { event: 'claim-held', at, machine: machineName(d), repository, repositoryKey, waitedMs, cleared }, { now: d.now });
}

module.exports = {
  HANDOVER_GRACE_MS, HEAVY_REPOSITORY_CORE_MS, HEAVY_WINDOW_MS, DEMAND_WINDOW_MS,
  probeLane, reapGone, closingLine, laneSnapshot, demandLastMinute, repositoryHeavy, readState, appendClaimHeld, liveRows,
};
