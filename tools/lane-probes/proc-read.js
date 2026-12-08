'use strict';

// proc-read — shared process reader for the lane probes (#6853).
// macOS: one `ps` call for the list, and childTotals makes one `osascript` call per
// reading (proc_pid_rusage). Linux: /proc directly, so a node:20 container without
// ps works. A process that vanishes mid-read is skipped.

const cp = require('node:child_process');
const nodeFs = require('node:fs');

const PS_TIME = /^(?:(\d+)-)?(?:(\d+):)?(\d+):(\d+)(?:\.(\d+))?$/;
const PS_LINE = /^[ \t]*(\d+)[ \t]+(\d+)[ \t]+(\S+)(?:[ \t]+(.*))?$/;

// [dd-][hh:]mm:ss.cc -> ms, or null.
function parsePsTime(token) {
  const m = PS_TIME.exec(String(token));
  if (!m) return null;
  const [, d, h, mi, s, f] = m;
  const secs = (Number(d || 0) * 24 + Number(h || 0)) * 3600 + Number(mi) * 60 + Number(s);
  return Math.round((secs + (f ? Number('0.' + f) : 0)) * 1000);
}

function parsePsLine(line) {
  const m = PS_LINE.exec(String(line));
  if (!m) return null;
  const cpuMs = parsePsTime(m[3]);
  if (cpuMs === null) return null;
  return { pid: Number(m[1]), ppid: Number(m[2]), cpuMs, command: m[4] || '' };
}

// /proc/<pid>/stat: fields after the last ")" — ppid is index 1, utime 11, stime 12,
// cutime 13, cstime 14 (the finished, collected children). Too short for them: null.
function parseProcStat(text, clkTck) {
  const s = String(text);
  const close = s.lastIndexOf(')');
  if (close < 0) return null;
  const f = s.slice(close + 1).trim().split(/[ \t]+/);
  const ppid = Number(f[1]);
  const ticks = Number(f[11]) + Number(f[12]);
  const childTicks = Number(f[13]) + Number(f[14]);
  if (!Number.isFinite(ppid) || !Number.isFinite(ticks) || !Number.isFinite(childTicks)) return null;
  return { ppid, cpuMs: Math.round((ticks / clkTck) * 1000), childCpuMs: Math.round((childTicks / clkTck) * 1000) };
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

// Helper output -> Map<pid, { cpuMs, childCpuMs }>; rc != 0 or a short buffer is left out.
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
    out.set(Number(m[1]), { cpuMs: (u(16) + u(24)) * k, childCpuMs: (u(96) + u(104)) * k });
  }
  return out;
}

const clkCache = new WeakMap(); // per execFile: an injected fake is always consulted once
function clkTck(execFile) {
  if (clkCache.has(execFile)) return clkCache.get(execFile);
  let clk = 100;
  try {
    const n = Number(String(execFile('getconf', ['CLK_TCK'], { encoding: 'utf8' })).trim());
    if (n > 0) clk = n;
  } catch (_e) { /* default */ }
  clkCache.set(execFile, clk);
  return clk;
}

// Own and finished-children CPU per pid. Linux: a pid whose `known` entry (from this
// sample's listProcesses) carries childCpuMs is not re-read, so a sample is one instant;
// macOS: one osascript call, and the pids are read in the order given (descendantsOf's
// breadth-first, parent before child), so a child reaped into its parent's cutime/cstime
// between reads cannot count twice.
// On Linux the values come from listProcesses, read in ascending pid order: parent-before-child
// holds only while a child's pid exceeds its parent's, and after pid wraparound a child read
// first, then reaped into its parent's totals before the parent is read, counts twice in
// that sample and the max over samples keeps it (accepted: one sample stays one instant).
function childTotals(pids, { platform = process.platform, execFile = cp.execFileSync, fs = nodeFs, known = [] } = {}) {
  const out = new Map();
  if (!pids.length) return out;
  if (platform === 'darwin') {
    try {
      const text = String(execFile('/usr/bin/osascript', ['-l', 'JavaScript', '-e', RUSAGE_JXA, ...pids.map(String)], {
        encoding: 'utf8', maxBuffer: 16 * 1024 * 1024,
      }));
      return decodeRusage(text);
    } catch (_e) { return out; }
  }
  const byPid = new Map(known.filter((p) => p.childCpuMs !== undefined).map((p) => [p.pid, p]));
  for (const pid of pids) {
    const k = byPid.get(pid);
    if (k) { out.set(pid, { cpuMs: k.cpuMs, childCpuMs: k.childCpuMs }); continue; }
    const clk = clkTck(execFile);
    try {
      const st = parseProcStat(fs.readFileSync('/proc/' + pid + '/stat', 'utf8'), clk);
      if (st) out.set(pid, { cpuMs: st.cpuMs, childCpuMs: st.childCpuMs });
    } catch (_e) { /* gone mid-read */ }
  }
  return out;
}

function listProcesses({ platform = process.platform, execFile = cp.execFileSync, fs = nodeFs } = {}) {
  if (platform === 'darwin') {
    const out = String(execFile('ps', ['-axww', '-o', 'pid=,ppid=,time=,command='], {
      encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, env: { ...process.env, LC_ALL: 'C' },
    }));
    const list = [];
    for (const line of out.split('\n')) {
      const p = parsePsLine(line);
      if (p) list.push(p);
    }
    return list;
  }
  const clk = clkTck(execFile);
  const list = [];
  for (const name of fs.readdirSync('/proc')) {
    if (!/^\d+$/.test(name)) continue;
    try {
      const st = parseProcStat(fs.readFileSync('/proc/' + name + '/stat', 'utf8'), clk);
      if (!st) continue;
      const command = String(fs.readFileSync('/proc/' + name + '/cmdline', 'utf8')).replace(/\0/g, ' ').trim();
      list.push({ pid: Number(name), ppid: st.ppid, cpuMs: st.cpuMs, childCpuMs: st.childCpuMs, command });
    } catch (_e) { /* gone mid-read */ }
  }
  return list;
}

function childrenOf(pid, list) {
  return list.filter((p) => p.ppid === pid);
}

function descendantsOf(pid, list) {
  const out = [];
  const seen = new Set([pid]);
  const queue = [pid];
  while (queue.length) {
    for (const c of childrenOf(queue.shift(), list)) {
      if (seen.has(c.pid)) continue;
      seen.add(c.pid);
      out.push(c);
      queue.push(c.pid);
    }
  }
  return out;
}

module.exports = { parsePsTime, parsePsLine, parseProcStat, decodeRusage, childTotals, listProcesses, childrenOf, descendantsOf };
