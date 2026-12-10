'use strict';
// The machine lane watcher's process reads (#6857): a process list with per-process CPU and command
// line, and the own and finished-children CPU totals of chosen pids. It never signals or waits on a
// process. macOS: one `ps` call for the list and one `osascript` (proc_pid_rusage) call per totals
// reading. Linux: /proc directly, so a container without ps works. A process that vanishes mid-read is
// skipped; a read that fails as a whole throws, so the sample is unreadable.
const cp = require('node:child_process');
const nodeFs = require('node:fs');
const path = require('node:path');

const CPU_TOTALS_TIMEOUT_MS = 5000;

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

// Known limitation: a continuation line of a multi-line command that itself begins with
// pid/ppid/time-shaped tokens ("123 45 0:01.00 ...") parses as a new process, not as part of the
// previous command. ps -o command= gives no delimiter that tells the two apart.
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

// Helper output -> Map<pid, { ownMs, childrenMs }>; rc != 0 or a short buffer is left out. A garbled
// timebase line, or no well-formed row at all, throws (the read as a whole failed).
function decodeRusage(text) {
  const lines = String(text).split('\n');
  const out = new Map();
  const tb = Buffer.from(lines[0].trim(), 'base64');
  if (tb.length < 8) throw new Error('rusage helper output unreadable: no timebase line');
  // mach_timebase_info is { numer, denom }: k turns mach absolute-time ticks into milliseconds.
  const k = tb.readUInt32LE(0) / tb.readUInt32LE(4) / 1e6;
  if (!Number.isFinite(k) || !(k > 0)) throw new Error('rusage helper output unreadable: bad timebase');
  let rows = 0;
  for (const line of lines.slice(1)) {
    const m = RUSAGE_ROW.exec(line.trim());
    if (!m) continue;
    rows += 1;
    if (Number(m[2]) !== 0) continue;
    const b = Buffer.from(m[3], 'base64');
    // rusage_info_v1 offsets: ri_user_time 16, ri_system_time 24, ri_child_user_time 96,
    // ri_child_system_time 104 (all in mach ticks); 112 is the end of ri_child_system_time.
    if (b.length < 112) continue;
    const u = (off) => Number(b.readBigUInt64LE(off));
    out.set(Number(m[1]), { ownMs: Math.round((u(16) + u(24)) * k), childrenMs: Math.round((u(96) + u(104)) * k) });
  }
  // The helper prints one row per pid, so a read with no well-formed row is a failed read, not "every pid gone".
  if (!rows) throw new Error('rusage helper output unreadable: no well-formed row');
  return out;
}

const clkCache = new WeakMap(); // per execFileSync: an injected fake is consulted once
function clkTck(execFileSync, env = process.env) {
  if (clkCache.has(execFileSync)) return clkCache.get(execFileSync);
  let clk = 100;
  try {
    const n = Number(String(execFileSync('getconf', ['CLK_TCK'], { encoding: 'utf8', windowsHide: true, env })).trim());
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
    const out = String(execFileSync('/bin/ps', ['-axww', '-o', 'pid=,ppid=,time=,command='], {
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
  const clk = clkTck(execFileSync, env);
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
function readCpuTotals(pids, { platform = process.platform, execFileSync = cp.execFileSync, fsImpl = nodeFs, env = process.env } = {}) {
  if (!pids.length) return new Map();
  if (platform === 'darwin') {
    const text = String(execFileSync('/usr/bin/osascript', ['-l', 'JavaScript', '-e', RUSAGE_JXA, ...pids.map(String)], {
      encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, timeout: CPU_TOTALS_TIMEOUT_MS, windowsHide: true, env,
    }));
    return decodeRusage(text);
  }
  const out = new Map();
  const clk = clkTck(execFileSync, env);
  for (const pid of pids) {
    try {
      const st = parseProcStat(fsImpl.readFileSync('/proc/' + pid + '/stat', 'utf8'), clk);
      if (st) out.set(pid, { ownMs: st.ownMs, childrenMs: st.childrenMs });
    } catch (_e) { /* gone mid-read */ }
  }
  return out;
}

// Breadth-first, parent before child; the process itself is not included. One pass builds the
// ppid -> children map, so the walk never rescans the list.
function descendantsOf(pid, processes) {
  const kids = new Map();
  for (const p of processes) {
    const list = kids.get(p.ppid);
    if (list) list.push(p);
    else kids.set(p.ppid, [p]);
  }
  const out = [];
  const seen = new Set([pid]);
  const queue = [pid];
  for (let head = 0; head < queue.length; head += 1) {
    for (const c of kids.get(queue[head]) || []) {
      if (seen.has(c.pid)) continue;
      seen.add(c.pid);
      out.push(c);
      queue.push(c.pid);
    }
  }
  return out;
}

module.exports = { CPU_TOTALS_TIMEOUT_MS, parsePsTime, programsOf, listProcesses, readCpuTotals, descendantsOf };
