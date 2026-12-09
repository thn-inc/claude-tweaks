'use strict';
// The machine lane's watcher (order #6857): reads what a held call's processes cost. This part is
// the process reads: a process list with per-process CPU and command line, and the own and
// finished-children CPU totals of chosen pids. The module never signals or waits on a process; it
// only reads. macOS: one `ps` call for the list and one `osascript` (proc_pid_rusage) call per
// totals reading. Linux: /proc directly, so a container without ps works. A process that vanishes
// mid-read is skipped; a read that fails as a whole throws, so the sample is unreadable.
const cp = require('node:child_process');
const nodeFs = require('node:fs');
const path = require('node:path');

const FIRST_POLL_MS = 50;
const FIRST_POLL_FOR_MS = 5000;
const POLL_MS = 1000;
const GIVE_BACK_MS = 30000;
const OUTSIDE_LOAD_EVERY_MS = 60000;
const MINUTE_START_SLACK_MS = 2000;
const MARKER_KEEP_MS = 600000;
const CPU_TOTALS_TIMEOUT_MS = 5000;
const TAKEOVER_LOCK_STALE_MS = 10000;

const PS_TIME = /^(?:(\d+)-)?(?:(\d+):)?(\d+):(\d+)(?:\.(\d+))?$/;
const PS_LINE = /^[ \t]*(\d+)[ \t]+(\d+)[ \t]+(\S+)(?:[ \t]+(.*))?$/;

// [dd-][hh:]mm:ss.cc -> ms, or null.
function parsePsTime(text) {
  const m = PS_TIME.exec(String(text));
  if (!m) return null;
  const [, d, h, mi, s, f] = m;
  const secs = (Number(d || 0) * 24 + Number(h || 0)) * 3600 + Number(mi) * 60 + Number(s);
  return Math.round((secs + (f ? Number('0.' + f) : 0)) * 1000);
}

// The base names of the first three words, each without a trailing .js/.cjs/.mjs, each run of
// digits replaced by <n>.
function programsOf(command) {
  return String(command).trim().split(/\s+/).filter(Boolean).slice(0, 3)
    .map((w) => path.basename(w).replace(/\.(?:js|cjs|mjs)$/, '').replace(/\d+/g, '<n>'));
}

function parsePsLine(line) {
  const m = PS_LINE.exec(String(line));
  if (!m) return null;
  const cpuMs = parsePsTime(m[3]);
  if (cpuMs === null) return null;
  return { pid: Number(m[1]), ppid: Number(m[2]), cpuMs, command: m[4] || '' };
}

// /proc/<pid>/stat: fields after the last ")" - ppid is index 1, utime 11, stime 12, cutime 13,
// cstime 14 (the finished, collected children). Too short for them: null.
function parseProcStat(text, clkTck) {
  const s = String(text);
  const close = s.lastIndexOf(')');
  if (close < 0) return null;
  const f = s.slice(close + 1).trim().split(/[ \t]+/);
  const ppid = Number(f[1]);
  const ticks = Number(f[11]) + Number(f[12]);
  const childTicks = Number(f[13]) + Number(f[14]);
  if (!Number.isFinite(ppid) || !Number.isFinite(ticks) || !Number.isFinite(childTicks)) return null;
  return { ppid, ownMs: Math.round((ticks / clkTck) * 1000), childrenMs: Math.round((childTicks / clkTck) * 1000) };
}

// JXA helper for macOS: proc_pid_rusage (flavor 1, RUSAGE_INFO_V1) per pid argument.
// Output: line 1 the base64 mach_timebase_info struct, then "<pid> <rc> <base64 rusage_info_v1>".
const RUSAGE_JXA = [
  "ObjC.import('Foundation');",
  "ObjC.bindFunction('proc_pid_rusage', ['int', ['int', 'int', 'void *']]);",
  "ObjC.bindFunction('mach_timebase_info', ['int', ['void *']]);",
  'function run(argv) {',
  '  const tb = $.NSMutableData.dataWithLength(8); $.mach_timebase_info(tb.mutableBytes);',
  '  const out = [tb.base64EncodedStringWithOptions(0).js];',
  '  for (const a of argv) {',
  '    const d = $.NSMutableData.dataWithLength(320);',
  '    const r = $.proc_pid_rusage(parseInt(a, 10), 1, d.mutableBytes);',
  "    out.push(a + ' ' + r + ' ' + d.base64EncodedStringWithOptions(0).js);",
  '  }',
  "  return out.join('\\n');",
  '}',
].join('\n');

const RUSAGE_ROW = /^(\d+) (-?\d+) ([A-Za-z0-9+/=]{1,1024})$/;

// Helper output -> Map<pid, { ownMs, childrenMs }>; rc != 0 or a short buffer is left out.
function decodeRusage(text) {
  const lines = String(text).split('\n');
  const out = new Map();
  const tb = Buffer.from(lines[0].trim(), 'base64');
  if (tb.length < 8) return out;
  const k = tb.readUInt32LE(0) / tb.readUInt32LE(4) / 1e6;
  for (const line of lines.slice(1)) {
    const m = RUSAGE_ROW.exec(line.trim());
    if (!m || Number(m[2]) !== 0) continue;
    const b = Buffer.from(m[3], 'base64');
    if (b.length < 112) continue;
    const u = (off) => Number(b.readBigUInt64LE(off));
    out.set(Number(m[1]), { ownMs: Math.round((u(16) + u(24)) * k), childrenMs: Math.round((u(96) + u(104)) * k) });
  }
  return out;
}

const clkCache = new WeakMap(); // per execFileSync: an injected fake is consulted once
function clkTck(execFileSync) {
  if (clkCache.has(execFileSync)) return clkCache.get(execFileSync);
  let clk = 100;
  try {
    const n = Number(String(execFileSync('getconf', ['CLK_TCK'], { encoding: 'utf8', windowsHide: true })).trim());
    if (n > 0) clk = n;
  } catch (_e) { /* default */ }
  clkCache.set(execFileSync, clk);
  return clk;
}

/**
 * Every process with its own CPU time and command line.
 * @returns {Array<{ pid: number, ppid: number, cpuMs: number, command: string }>}
 */
function listProcesses({ platform = process.platform, execFileSync = cp.execFileSync, fsImpl = nodeFs, env = process.env } = {}) {
  if (platform === 'darwin') {
    const out = String(execFileSync('ps', ['-axww', '-o', 'pid=,ppid=,time=,command='], {
      encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, windowsHide: true, env: { ...env, LC_ALL: 'C', TZ: 'UTC' },
    }));
    const list = [];
    for (const line of out.split('\n')) {
      const p = parsePsLine(line);
      if (p) list.push(p);
      else if (list.length && line !== '') list[list.length - 1].command += '\n' + line;
    }
    return list;
  }
  const clk = clkTck(execFileSync);
  const list = [];
  for (const name of fsImpl.readdirSync('/proc')) {
    if (!/^\d+$/.test(name)) continue;
    try {
      const st = parseProcStat(fsImpl.readFileSync('/proc/' + name + '/stat', 'utf8'), clk);
      if (!st) continue;
      const command = String(fsImpl.readFileSync('/proc/' + name + '/cmdline', 'utf8')).replace(/\0/g, ' ').trim();
      list.push({ pid: Number(name), ppid: st.ppid, cpuMs: st.ownMs, command });
    } catch (_e) { /* gone mid-read */ }
  }
  return list;
}

/**
 * Own and finished-children CPU per pid. Throws when the read as a whole fails; a pid that could
 * not be read is left out of the Map.
 * @returns {Map<number, { ownMs: number, childrenMs: number }>}
 */
function readCpuTotals(pids, { platform = process.platform, execFileSync = cp.execFileSync, fsImpl = nodeFs } = {}) {
  if (!pids.length) return new Map();
  if (platform === 'darwin') {
    const text = String(execFileSync('/usr/bin/osascript', ['-l', 'JavaScript', '-e', RUSAGE_JXA, ...pids.map(String)], {
      encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, timeout: CPU_TOTALS_TIMEOUT_MS, windowsHide: true,
    }));
    return decodeRusage(text);
  }
  const out = new Map();
  const clk = clkTck(execFileSync);
  for (const pid of pids) {
    try {
      const st = parseProcStat(fsImpl.readFileSync('/proc/' + pid + '/stat', 'utf8'), clk);
      if (st) out.set(pid, { ownMs: st.ownMs, childrenMs: st.childrenMs });
    } catch (_e) { /* gone mid-read */ }
  }
  return out;
}

// Breadth-first, parent before child.
function descendantsOf(pid, processes) {
  const out = [];
  const seen = new Set([pid]);
  const queue = [pid];
  while (queue.length) {
    const at = queue.shift();
    for (const c of processes) {
      if (c.ppid !== at || seen.has(c.pid)) continue;
      seen.add(c.pid);
      out.push(c);
      queue.push(c.pid);
    }
  }
  return out;
}

// The call text as a shell's command line may print it: verbatim, with each ' as '"'"' or as '\'',
// then each of those with every newline as the four characters \012.
function callTextForms(callText) {
  const base = [callText, callText.replace(/'/g, "'\"'\"'"), callText.replace(/'/g, "'\\''")];
  const all = base.concat(base.map((f) => f.replace(/\n/g, '\\012')));
  return Array.from(new Set(all));
}

// Lowest pid among the session's direct children whose command holds the call text.
function findShell({ sessionPid, callText, processes, claimed }) {
  const forms = callTextForms(callText).filter((f) => f !== '');
  if (!forms.length) return null;
  let best = null;
  for (const p of processes) {
    if (p.ppid !== sessionPid || claimed.has(p.pid)) continue;
    if (!forms.some((f) => p.command.includes(f))) continue;
    if (best === null || p.pid < best) best = p.pid;
  }
  return best;
}

function claimPath(claimsDir, shellPid) {
  return path.join(claimsDir, 'shell-' + shellPid + '.claim');
}

// One watcher per shell: an exclusive create. A claim that reads stale (its watcher is gone, or is
// another program) is taken over under a takeover lock, so two watchers never both replace it: the
// lock is an exclusive create too, and while a fresh lock exists (another watcher is mid-takeover)
// the shell counts as taken - one unmeasured call, never two watchers. A lock older than
// TAKEOVER_LOCK_STALE_MS (its holder died; pids are reused) is renamed aside - one rename wins -
// and the lock created once more. Holding the lock the claim is read again. Staleness is judged
// against a listing taken after the claim was read (listProcesses; else the passed processes): a
// watcher exists before it writes its claim, so that listing holds every live writer. An unreadable
// claim is held, never deleted.
function claimShell({ claimsDir, shellPid, watcherPid, processes, listProcesses, now, fsImpl = nodeFs }) {
  const file = claimPath(claimsDir, shellPid);
  const lock = file + '.takeover';
  const nowMs = new Date(now).getTime();
  const at = new Date(nowMs).toISOString();
  const create = (target, body) => {
    try {
      fsImpl.writeFileSync(target, JSON.stringify(body), { flag: 'wx' });
      return true;
    } catch (e) {
      if (e && e.code === 'EEXIST') return false;
      throw e;
    }
  };
  const mine = { v: 1, watcherPid, shellPid, claimedAt: at };
  if (create(file, mine)) return true;
  // 'stale' | 'gone' | 'live' (a live lane-watcher.js, or unreadable: held)
  const state = () => {
    let held;
    try {
      held = JSON.parse(fsImpl.readFileSync(file, 'utf8'));
    } catch (e) {
      return e && e.code === 'ENOENT' ? 'gone' : 'live';
    }
    if (!held || typeof held !== 'object') return 'live';
    const list = listProcesses ? listProcesses() : processes;
    const owner = list.find((p) => p.pid === held.watcherPid);
    return owner && owner.command.includes('lane-watcher.js') ? 'live' : 'stale';
  };
  const lockIsOld = () => {
    let since = NaN;
    try { since = Date.parse(JSON.parse(fsImpl.readFileSync(lock, 'utf8')).claimedAt); } catch (_e) { /* mtime below */ }
    if (Number.isNaN(since)) {
      try { since = fsImpl.statSync(lock).mtimeMs; } catch (_e) { return false; }
    }
    return nowMs - since > TAKEOVER_LOCK_STALE_MS;
  };
  if (state() !== 'stale') return false;
  const lockBody = { v: 1, watcherPid, claimedAt: at };
  if (!create(lock, lockBody)) {
    if (!lockIsOld()) return false;
    const aside = lock + '.old-' + watcherPid + '-' + Math.random().toString(36).slice(2);
    try { fsImpl.renameSync(lock, aside); } catch (_e) { return false; }
    try { fsImpl.unlinkSync(aside); } catch (_e) { /* already gone */ }
    if (!create(lock, lockBody)) return false;
  }
  try {
    if (state() === 'live') return false;
    try { fsImpl.unlinkSync(file); } catch (e) { if (!e || e.code !== 'ENOENT') throw e; }
    return create(file, mine);
  } finally {
    try { fsImpl.unlinkSync(lock); } catch (_e) { /* already gone */ }
  }
}

// Remove this watcher's claim, and only a claim that parses and holds this watcherPid.
function releaseClaim({ claimsDir, shellPid, watcherPid, fsImpl = nodeFs }) {
  const file = claimPath(claimsDir, shellPid);
  try {
    const held = JSON.parse(fsImpl.readFileSync(file, 'utf8'));
    if (!held || held.watcherPid !== watcherPid) return false;
    fsImpl.unlinkSync(file);
    return true;
  } catch (_e) {
    return false;
  }
}

// Find the call's shell and claim it; a refused shell is set aside and the next one tried. At most
// one pass per process (plus one), so a findShell that repeats a pid cannot spin.
function acquireShell({ sessionPid, callText, processes, listProcesses, claimsDir, watcherPid, now, fsImpl, findShellImpl = findShell }) {
  const claimed = new Set();
  for (let i = 0; i <= processes.length; i++) {
    const pid = findShellImpl({ sessionPid, callText, processes, claimed });
    if (pid === null) return null;
    if (claimShell({ claimsDir, shellPid: pid, watcherPid, processes, listProcesses, now, fsImpl })) return pid;
    claimed.add(pid);
  }
  return null;
}

module.exports = {
  FIRST_POLL_MS, FIRST_POLL_FOR_MS, POLL_MS, GIVE_BACK_MS, OUTSIDE_LOAD_EVERY_MS,
  MINUTE_START_SLACK_MS, MARKER_KEEP_MS, CPU_TOTALS_TIMEOUT_MS, TAKEOVER_LOCK_STALE_MS,
  parsePsTime, programsOf, listProcesses, readCpuTotals, descendantsOf,
  callTextForms, findShell, claimShell, acquireShell, claimPath, releaseClaim,
};
