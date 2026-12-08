'use strict';

// proc-read — shared process reader for the lane probes (#6853).
// macOS: one `ps` call. Linux: /proc directly, so a node:20 container without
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

// /proc/<pid>/stat: fields after the last ")" — ppid is index 1, utime 11, stime 12.
function parseProcStat(text, clkTck) {
  const s = String(text);
  const close = s.lastIndexOf(')');
  if (close < 0) return null;
  const f = s.slice(close + 1).trim().split(/[ \t]+/);
  const ppid = Number(f[1]);
  const ticks = Number(f[11]) + Number(f[12]);
  if (!Number.isFinite(ppid) || !Number.isFinite(ticks)) return null;
  return { ppid, cpuMs: Math.round((ticks / clkTck) * 1000) };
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
  let clk = 100;
  try {
    const n = Number(String(execFile('getconf', ['CLK_TCK'], { encoding: 'utf8' })).trim());
    if (n > 0) clk = n;
  } catch (_e) { /* default 100 */ }
  const list = [];
  for (const name of fs.readdirSync('/proc')) {
    if (!/^\d+$/.test(name)) continue;
    try {
      const st = parseProcStat(fs.readFileSync('/proc/' + name + '/stat', 'utf8'), clk);
      if (!st) continue;
      const command = String(fs.readFileSync('/proc/' + name + '/cmdline', 'utf8')).replace(/\0/g, ' ').trim();
      list.push({ pid: Number(name), ppid: st.ppid, cpuMs: st.cpuMs, command });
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

module.exports = { parsePsTime, parsePsLine, parseProcStat, listProcesses, childrenOf, descendantsOf };
