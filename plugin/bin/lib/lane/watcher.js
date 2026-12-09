'use strict';
// The machine lane's watcher (order #6857): follows one held call's shell and writes what it cost.
// It holds the process reads (a process list with per-process CPU and command line; the own and
// finished-children CPU totals of chosen pids), the one-watcher-per-shell claim and its takeover lock,
// the per-command CPU split, the once-a-minute outside-load line and the watch loop. It never signals
// or waits on a process. macOS: one `ps` call for the list and one `osascript` (proc_pid_rusage) call per
// totals reading. Linux: /proc directly, so a container without ps works. A process that vanishes
// mid-read is skipped; a read that fails as a whole throws, so the sample is unreadable.
const cp = require('node:child_process');
const crypto = require('node:crypto');
const nodeFs = require('node:fs');
const path = require('node:path');
const { ensureOwnDir } = require('../suite-slot');
const { ensureEntriesDir, entriesDir, machine, TMP_VAR } = require('./paths');
const { ASSIGNMENT_RE } = require('./names');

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

// The call text as a shell's command line may print it: verbatim, with each ' as '"'"' or as '\'',
// then each of those with every newline as the four characters \012.
function callTextForms(callText) {
  const base = [callText, callText.replace(/'/g, "'\"'\"'"), callText.replace(/'/g, "'\\''")];
  const all = base.concat(base.map((f) => f.replace(/\n/g, '\\012')));
  return Array.from(new Set(all));
}

// Lowest pid among the session's direct children whose command holds the call text as the shell
// form's whole eval argument (eval '<form>' <); only when none does, the lowest whose command holds
// it anywhere, so a longer concurrent call that contains this one is not claimed first.
function findShell({ sessionPid, callText, processes, claimed }) {
  const forms = callTextForms(callText).filter((f) => f !== '');
  if (!forms.length) return null;
  const anchored = forms.map((f) => "eval '" + f + "' <");
  let best = null;
  let bestAnchored = null;
  for (const p of processes) {
    if (p.ppid !== sessionPid || claimed.has(p.pid)) continue;
    if (!forms.some((f) => p.command.includes(f))) continue;
    if (best === null || p.pid < best) best = p.pid;
    if (anchored.some((f) => p.command.includes(f)) && (bestAnchored === null || p.pid < bestAnchored)) bestAnchored = p.pid;
  }
  return bestAnchored !== null ? bestAnchored : best;
}

function claimPath(claimsDir, shellPid) {
  return path.join(claimsDir, 'shell-' + shellPid + '.claim');
}

// The takeover lock and its break markers ("lock files"): an exclusive create holding
// { v: 1, watcherPid, nonce, claimedAt }. claimedAt is the real time of the create, never the caller's
// now: acquireShell reuses one now across shells and listings, so a stamp from it could make a held
// lock look old. A reader judges age against its own now, which can only lag, so a lagging reader only
// waits longer.
const LOCK_NONCE = /^[0-9a-f]{16}$/;

function createExclusive(target, body, fsImpl) {
  try {
    fsImpl.writeFileSync(target, JSON.stringify(body), { flag: 'wx' });
    return true;
  } catch (e) {
    if (e && e.code === 'EEXIST') return false;
    throw e;
  }
}

// A lock file's identity and the time it was taken: its nonce and claimedAt, else (an older or
// half-written file) its inode, size and mtime, with claimedAt or the mtime as the time. Content and
// stat come from one open file, so they describe the same file. null when missing or unreadable.
function lockIdentity(target, fsImpl) {
  let fd;
  try {
    fd = fsImpl.openSync(target, 'r');
  } catch (_e) {
    return null;
  }
  try {
    const st = fsImpl.fstatSync(fd);
    let body = null;
    try { body = JSON.parse(fsImpl.readFileSync(fd, 'utf8')); } catch (_e) { /* identity from stat */ }
    const stamp = body && typeof body === 'object' ? Date.parse(body.claimedAt) : NaN;
    if (LOCK_NONCE.test(body && body.nonce) && !Number.isNaN(stamp)) return { id: 'n' + body.nonce, since: stamp };
    return { id: 's' + st.ino + '-' + st.size + '-' + String(st.mtimeMs).replace('.', '_'), since: Number.isNaN(stamp) ? st.mtimeMs : stamp };
  } catch (_e) {
    return null;
  } finally {
    try { fsImpl.closeSync(fd); } catch (_e) { /* closed */ }
  }
}

// Remove a lock file only while it still carries this holder's nonce.
function releaseLock(target, nonce, fsImpl) {
  try {
    if (JSON.parse(fsImpl.readFileSync(target, 'utf8')).nonce === nonce) fsImpl.unlinkSync(target);
  } catch (_e) { /* gone or not ours */ }
}

// Take a lock file; one that exists and is older than TAKEOVER_LOCK_STALE_MS is broken and the
// create tried once more. Breaking identity I of <target>: only the creator of the break marker
// <target>.break-<I> may remove I, and it removes <target> only while <target> still carries I, so
// two breakers of one old lock never remove a lock someone took after it. The marker is a lock file
// too: its creator removes it at once, and one left by a breaker that died is itself broken once old
// (the lock, its marker, and the marker's own break marker: depth 0, 1, 2). The depth-2 marker is only
// ever created, never broken: one left by a dead breaker keeps that shell unclaimable until the tmp dir
// clears (out of model, like the SIGSTOPped holder in claimShell's comment). A marker for an identity
// already gone is inert: that identity never returns.
function takeLock(target, body, nowMs, fsImpl, depth) {
  if (createExclusive(target, body, fsImpl)) return true;
  if (depth > 1) return false;
  const seen = lockIdentity(target, fsImpl);
  if (!seen || !(nowMs - seen.since > TAKEOVER_LOCK_STALE_MS)) return false;
  const marker = target + '.break-' + seen.id;
  const breaker = { ...body, nonce: crypto.randomBytes(8).toString('hex'), claimedAt: new Date().toISOString() };
  if (!takeLock(marker, breaker, nowMs, fsImpl, depth + 1)) return false;
  try {
    const now = lockIdentity(target, fsImpl);
    if (now && now.id === seen.id) {
      try { fsImpl.unlinkSync(target); } catch (_e) { /* gone */ }
    }
  } finally {
    releaseLock(marker, breaker.nonce, fsImpl);
  }
  return createExclusive(target, body, fsImpl);
}

const UNREADABLE = Symbol('unreadable');
function readClaim(file, fsImpl) {
  try {
    return fsImpl.readFileSync(file, 'utf8');
  } catch (e) {
    return e && e.code === 'ENOENT' ? null : UNREADABLE;
  }
}

function freshListing() {
  return listProcesses();
}

// One watcher per shell: an exclusive create. When the create finds a claim, its bytes C0 are read and
// a listing is taken after that read (listProcesses, the real process list unless injected; never the
// caller's snapshot). A watcher exists before it writes its claim, so when that listing lacks C0's
// watcherPid or shows it running something other than lane-watcher.js, C0's writer is gone for good
// and C0 stays stale for as long as those bytes stay put. A stale claim is replaced under a takeover
// lock: holding it, the claim is read again, and only when it still holds C0's bytes (or is gone) is it
// deleted and the create tried once more (losing that create means taken). Other bytes are a newer
// claim: taken. Every claim delete happens under the lock and only of bytes judged stale; no listing
// runs under the lock, so it is held for a few file calls. A lock held by another watcher means taken
// (one unmeasured call, never two watchers) until it is older than TAKEOVER_LOCK_STALE_MS (takeLock).
// An unreadable or unparseable claim is held, never deleted. Out of model: a watcher stopped (SIGSTOP)
// for longer than TAKEOVER_LOCK_STALE_MS between two of those file calls can have its lock broken.
function claimShell({ claimsDir, shellPid, watcherPid, listProcesses: listing = freshListing, now, fsImpl = nodeFs }) {
  const file = claimPath(claimsDir, shellPid);
  const nowMs = new Date(now).getTime();
  const mine = { v: 1, watcherPid, shellPid, claimedAt: new Date(nowMs).toISOString() };
  if (createExclusive(file, mine, fsImpl)) return true;
  const seen = readClaim(file, fsImpl);
  if (seen === null) return createExclusive(file, mine, fsImpl);
  if (seen === UNREADABLE) return false;
  let held;
  try { held = JSON.parse(seen); } catch (_e) { return false; }
  if (!held || typeof held !== 'object') return false;
  const owner = listing().find((p) => p.pid === held.watcherPid);
  if (owner && owner.command.includes('lane-watcher.js')) return false;
  const lock = file + '.takeover';
  const key = { v: 1, watcherPid, nonce: crypto.randomBytes(8).toString('hex'), claimedAt: new Date().toISOString() };
  if (!takeLock(lock, key, nowMs, fsImpl, 0)) return false;
  try {
    const again = readClaim(file, fsImpl);
    if (again !== null && again !== seen) return false;
    if (again !== null) {
      try { fsImpl.unlinkSync(file); } catch (e) { if (!e || e.code !== 'ENOENT') throw e; }
    }
    return createExclusive(file, mine, fsImpl);
  } finally {
    releaseLock(lock, key.nonce, fsImpl);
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
function acquireShell({ sessionPid, callText, processes, listProcesses: listing, claimsDir, watcherPid, now, fsImpl, findShellImpl = findShell }) {
  const claimed = new Set();
  for (let i = 0; i <= processes.length; i++) {
    const pid = findShellImpl({ sessionPid, callText, processes, claimed });
    if (pid === null) return null;
    if (claimShell({ claimsDir, shellPid: pid, watcherPid, listProcesses: listing, now, fsImpl })) return pid;
    claimed.add(pid);
  }
  return null;
}

// --- Per-command CPU (spec Technical Approach, "Per command") ---

// [shellPid, ...its descendants parent before child]: the order readCpuTotals is given, so a child
// collected between two reads of one sample cannot count twice.
function totalsPids(shellPid, processes) {
  return [shellPid, ...descendantsOf(shellPid, processes).map((p) => p.pid)];
}

const sumOf = (procs, totals) => procs.reduce((s, p) => {
  const t = totals.get(p.pid);
  return t ? s + t.ownMs + t.childrenMs : s;
}, 0);

// The shell's finished-children CPU plus own+children over all its live descendants (the shell's
// own CPU is not counted); null when totals are unreadable or lack the shell.
function callFigure({ shellPid, processes, totals }) {
  if (!totals || !totals.has(shellPid)) return null;
  return totals.get(shellPid).childrenMs + sumOf(descendantsOf(shellPid, processes), totals);
}

// Wrapper words that run the program after them in their own process or the shell's: each with the
// options that take a following value.
const WRAPPERS = new Map([
  ['env', new Set(['-u', '-C', '-P', '-S'])],
  ['nice', new Set(['-n'])],
  ['time', new Set()],
  ['nohup', new Set()],
  ['command', new Set()],
]);

// A command's program: the base name of its first word after any leading NAME=VALUE assignments and
// wrapper words (env, nice, time, nohup, command, with their options and env's assignments),
// normalized as programsOf normalizes a process word (no trailing .js/.cjs/.mjs, digit runs as <n>).
function commandProgram(command) {
  const words = (command.words || []).map(String);
  let i = 0;
  for (;;) {
    while (i < words.length && ASSIGNMENT_RE.test(words[i])) i += 1;
    const valued = WRAPPERS.get(words[i]);
    if (!valued) break;
    i += 1;
    while (i < words.length && words[i].startsWith('-')) {
      if (words[i] === '--') { i += 1; break; }
      i += valued.has(words[i]) ? 2 : 1;
    }
  }
  const first = words[i] || '';
  return first ? programsOf(first)[0] : '';
}

// The assignment of a live process, or undefined: an entry whose recorded parent differs is another
// process that reused the pid.
function entryOf(assigned, p) {
  const e = assigned.get(p.pid);
  return e && e.ppid === p.ppid ? e : undefined;
}

/**
 * One sample's CPU per command, indexed by command position, and the call's figure. `assigned`
 * (Map<childPid, { ppid, to: number|'other'|'look-through' }>) is the caller's, mutated in place
 * across samples; an assignment never changes, and once its process is gone from the shell's tree
 * it is kept under a retired key, so a reused pid is a new child. The caller keeps the peaks. Each
 * sample is taken to list every process: a pid absent from one sample's listing is retired at once
 * (a listing that dropped a live process would split its figures across a new assignment).
 * totals null (unreadable): every figure null.
 */
function commandCpu({ shellPid, commands, processes, totals, assigned }) {
  const programs = commands.map(commandProgram);
  const shell = processes.find((p) => p.pid === shellPid);
  const shellProgram = shell ? programsOf(shell.command)[0] : undefined;
  const matchesOf = (p) => {
    const own = programsOf(p.command);
    return programs.map((prog, i) => (prog && own.includes(prog) ? i : -1)).filter((i) => i >= 0);
  };
  const isLookThrough = (p) => {
    const e = entryOf(assigned, p);
    if (e) return e.to === 'look-through';
    return !matchesOf(p).length && programsOf(p.command)[0] === shellProgram;
  };
  // The shell and its looked-through subshells: their children are matched as the shell's.
  const parents = new Set([shellPid]);
  const children = [];
  for (const queue = [shellPid]; queue.length;) {
    const at = queue.shift();
    for (const c of processes) {
      if (c.ppid !== at || parents.has(c.pid)) continue;
      children.push(c);
      if (isLookThrough(c)) { parents.add(c.pid); queue.push(c.pid); }
    }
  }
  const live = new Set(children.filter((c) => entryOf(assigned, c)).map((c) => c.pid));
  for (const [key, e] of [...assigned]) {
    if (typeof key === 'number' && !live.has(key)) {
      assigned.delete(key);
      let n = 0;
      while (assigned.has('retired:' + key + ':' + n)) n += 1;
      assigned.set('retired:' + key + ':' + n, e);
    }
  }
  const taken = new Set([...assigned.values()].map((e) => e.to).filter((v) => typeof v === 'number'));
  for (const child of children.filter((c) => !live.has(c.pid)).sort((a, b) => a.pid - b.pid)) {
    const matches = matchesOf(child);
    const free = matches.find((i) => !taken.has(i));
    let to;
    // A child whose every matching command already has a child joins the last of them in call
    // order (a loop running one command several times), so that command's figure includes the
    // extra children.
    if (matches.length) to = free !== undefined ? free : matches[matches.length - 1];
    else to = programsOf(child.command)[0] === shellProgram ? 'look-through' : 'other';
    assigned.set(child.pid, { ppid: child.ppid, to });
    if (typeof to === 'number') taken.add(to);
  }
  const under = commands.map(() => []);
  for (const c of children) {
    const i = assigned.get(c.pid).to;
    if (typeof i === 'number' && i < commands.length) under[i].push(c, ...descendantsOf(c.pid, processes));
  }
  const hasDocker = (procs) => procs.some((p) => programsOf(p.command).includes('docker'));
  // A call with one command: that command is the call, so docker anywhere under the shell is its.
  const dockerByCommand = commands.length === 1 ? [hasDocker(descendantsOf(shellPid, processes))] : under.map(hasDocker);
  if (!totals) return { byCommand: commands.map(() => null), callMs: null, dockerByCommand };
  const callMs = callFigure({ shellPid, processes, totals });
  // A call with one command: that command is the call, whatever process runs it.
  const byCommand = commands.length === 1 ? [callMs] : under.map((procs) => sumOf(procs, totals));
  return { byCommand, callMs, dockerByCommand };
}

// Idle cores between two os.cpus() readings: Σ idle delta / Σ total delta × core count; null when
// no time passed or a core has no previous reading (an absolute counter is never a delta).
function idleCores(prevCpus, cpus) {
  const total = (t) => t.user + t.nice + t.sys + t.idle + t.irq;
  let idle = 0;
  let all = 0;
  for (let i = 0; i < cpus.length; i += 1) {
    if (!prevCpus || !prevCpus[i]) return null;
    idle += cpus[i].times.idle - prevCpus[i].times.idle;
    all += total(cpus[i].times) - total(prevCpus[i].times);
  }
  return all > 0 ? (idle * cpus.length) / all : null;
}

// --- The outside-load line (spec Technical Approach, "Outside load") ---

// The two tests on an entry row that the outside-load line applies in more than one place.
const runningAlive = ({ entry, alive }) => Boolean(entry) && entry.state === 'running' && Boolean(alive);
const hasListedShell = ({ entry }, processes) => Number.isInteger(entry.shellPid) && processes.some((p) => p.pid === entry.shellPid);

// Each running, live entry's call figure, keyed by entry id; an entry with no integer shellPid in the
// listing, or an unreadable figure, is left out.
function laneFigures({ rows, processes, totals }) {
  const out = new Map();
  for (const row of rows) {
    if (!runningAlive(row) || !hasListedShell(row, processes)) continue;
    const { entry } = row;
    const figure = callFigure({ shellPid: entry.shellPid, processes, totals });
    if (figure !== null) out.set(entry.id, figure);
  }
  return out;
}

const minuteName = (minuteMs) => new Date(minuteMs).toISOString().slice(0, 16).replace(':', '-');
const MARKER_NAME = /^(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})\.marker$/;

/**
 * One watcher's share of the once-a-minute outside-load line. A sample in minute m that finds a base
 * kept in minute m - 1 competes for that minute's marker (an exclusive create); the winner writes the
 * line. A base is only kept from a sample within MINUTE_START_SLACK_MS of its minute's start, so a
 * watcher that came late in a minute does not compete for it.
 */
function createOutsideLoad({ home, tmp, hostname, cores, appendLine, fsImpl = nodeFs }) {
  const dir = path.join(tmp, 'outside-load');
  let base = null;
  let backedOff = null; // the minute a failed read gave up on
  const minuteOf = (now) => Math.floor(now / OUTSIDE_LOAD_EVERY_MS);
  const canKeep = (now) => now - minuteOf(now) * OUTSIDE_LOAD_EVERY_MS <= MINUTE_START_SLACK_MS;

  function needsSample(now) {
    const m = minuteOf(now);
    if (backedOff === m) return false;
    if (base && base.minute === m) return false;
    return Boolean(base && base.minute === m - 1) || canKeep(now);
  }

  function compete({ now, cpus, figures, laneWeight }) {
    const idle = idleCores(base.cpus, cpus);
    const elapsed = now - base.now;
    if (idle === null || !(elapsed > 0)) return;
    ensureOwnDir(dir, TMP_VAR);
    const startMs = base.minute * OUTSIDE_LOAD_EVERY_MS;
    try {
      fsImpl.writeFileSync(path.join(dir, minuteName(startMs) + '.marker'), '', { flag: 'wx' });
    } catch (e) {
      if (e && e.code === 'EEXIST') return;
      throw e;
    }
    let rise = 0;
    for (const [id, figure] of figures) rise += figure - (base.figures.get(id) ?? 0);
    const busy = cpus.length - idle;
    const coresBusyOutside = Math.round(Math.max(0, busy - rise / elapsed) * 100) / 100;
    appendLine(home, {
      event: 'outside-load', at: new Date(startMs).toISOString(), machine: machine({ hostname, cores }).name,
      coresBusyOutside, laneWeight,
    }, { now: () => now });
    for (const name of fsImpl.readdirSync(dir)) {
      const m = MARKER_NAME.exec(name);
      if (!m || Date.parse(m[1] + 'T' + m[2] + ':' + m[3] + ':00.000Z') >= now - MARKER_KEEP_MS) continue;
      try { fsImpl.unlinkSync(path.join(dir, name)); } catch (_e) { /* gone */ }
    }
  }

  function observe({ now, cpus, figures, laneWeight }) {
    const m = minuteOf(now);
    if (base && base.minute === m) return;
    const prior = base && base.minute === m - 1 ? base : null;
    base = prior;
    try {
      if (prior) compete({ now, cpus, figures, laneWeight });
    } finally {
      base = canKeep(now) ? { minute: m, now, cpus, figures } : null;
    }
  }

  // A failed read is not retried for the rest of that minute.
  const backOff = (now) => { backedOff = minuteOf(now); };

  return { observe, needsSample, backOff };
}

// --- The watch loop (spec Technical Approach, "Ownership", "Give-back and the late start", "The closing line") ---

const isWatched = (c) => c.state === 'heavy' || c.state === 'measuring';

/**
 * Follow one call: own its entry, find and claim its shell, sample it until it is gone, then remove
 * the entry and write the closing run line and each heavy or measuring command's measurement.
 * Every clock, listing and lane write comes from deps.
 */
async function watch({ spec, deps }) {
  const start = deps.now();
  const weighted = spec.weight !== null && spec.weight !== undefined;
  const watched = spec.commands.map((c, i) => ({ c, i })).filter(({ c }) => isWatched(c));
  const names = watched.map(({ c }) => c.name);
  const claimsDir = path.join(deps.tmp, 'claims');
  // Directory creation goes through the real fs on purpose: ensureOwnDir and ensureEntriesDir check
  // ownership and mode, which a fake fsImpl cannot answer. deps.fsImpl is the seam for the claim and
  // lock files, whose races are what the tests interleave.
  let dir = null;
  const runningEntry = (id, askedAt, startedAt) => ({
    v: 1, id, kind: 'call', state: 'running', pid: deps.pid, shellPid: null, callId: spec.callId, sessionId: spec.sessionId,
    asker: spec.asker, agentId: spec.agentId, repositoryKey: spec.repositoryKey, repository: spec.repository,
    worktree: spec.worktree, commands: names, weight: spec.weight, waitBoundMs: null, askedAt, startedAt, mode: spec.mode,
  });

  // Own: take over the hook's entry, write it again when gone, or write a new one. Called inside the
  // failure path's try, so a throw here never rejects watch.
  let entryPath = null;
  const own = () => {
    ensureOwnDir(claimsDir, TMP_VAR);
    if (!weighted) return;
    dir = ensureEntriesDir(deps.tmp);
    const startedAt = new Date(start).toISOString();
    if (spec.mode === 'holding' && spec.entryId) {
      entryPath = path.join(dir, spec.entryId + '.json');
      try {
        deps.updateEntry(entryPath, { pid: deps.pid });
      } catch (e) {
        if (!e || e.code !== 'ENOENT') throw e;
        entryPath = deps.writeEntry(dir, runningEntry(spec.entryId, spec.askedAt, startedAt));
      }
    } else {
      entryPath = deps.writeEntry(dir, runningEntry(deps.newEntryId({ now: start, pid: deps.pid }), spec.askedAt, startedAt));
    }
  };
  const giveBack = () => {
    if (entryPath) deps.takeForRemoval(entryPath);
    entryPath = null;
  };

  const outside = createOutsideLoad({
    home: deps.home, tmp: deps.tmp, hostname: deps.hostname, cores: deps.cores, appendLine: deps.appendLine, fsImpl: deps.fsImpl,
  });
  // Only a watcher that holds a running entry competes; an unreadable sample or a failed write skips
  // this observation (and the rest of that minute's tries) and never the call's own measurement.
  const observeOutside = (processes, at, readCpus) => {
    if (!entryPath || !outside.needsSample(at)) return;
    try {
      const rows = deps.readEntries(entriesDir(deps.tmp), { isPidAlive: deps.isAlive }).filter(runningAlive);
      const pids = new Set();
      for (const row of rows) {
        if (hasListedShell(row, processes)) totalsPids(row.entry.shellPid, processes).forEach((p) => pids.add(p));
      }
      const totals = deps.readCpuTotals([...pids]);
      outside.observe({
        now: at, cpus: readCpus(), figures: laneFigures({ rows, processes, totals }),
        laneWeight: rows.reduce((s, r) => s + (Number(r.entry.weight) || 0), 0),
      });
    } catch (_e) {
      try { outside.backOff(at); } catch (_e2) { /* skipped */ }
    }
  };

  let shellPid = null;
  let firstSeen;
  let late = false;
  let stopped = false;
  let removedHere = false; // this watcher removed the entry, so the closing line is its to write
  let lineAttempted = false; // the closing line is tried once, on any path
  const unsubs = [];
  // A signal removes the claim at once and leaves the entry and the log alone: the entry's owner is
  // then dead, which is what lets the next reader reap it.
  const stop = () => {
    stopped = true;
    if (shellPid !== null) releaseClaim({ claimsDir, shellPid, watcherPid: deps.pid, fsImpl: deps.fsImpl });
  };
  const runFields = () => {
    const line = {
      event: 'run',
      askedAt: late ? new Date(firstSeen).toISOString() : spec.askedAt,
      machine: machine({ hostname: deps.hostname, cores: deps.cores }).name,
      mode: spec.mode, repository: spec.repository, repositoryKey: spec.repositoryKey, worktree: spec.worktree,
      asker: spec.asker, commands: names, weight: weighted ? spec.weight : 0, waitedMs: late ? 0 : spec.waitedMs,
    };
    if (spec.startedWithoutRoom === true && !late) line.startedWithoutRoom = true;
    if (!weighted) line.measuring = true;
    return line;
  };
  // The failure ending: a held entry is removed and one watcher-gone line carries what is known. A
  // measuring-only call holds no entry and writes nothing (its run is a gap to readers); an entry
  // lost earlier, or taken by someone else, means this watcher writes nothing on any path. Never throws.
  const goneEnd = (wallMs) => {
    try {
      if (lineAttempted) return;
      if (!removedHere) {
        if (!entryPath) return;
        const removed = deps.takeForRemoval(entryPath);
        entryPath = null;
        if (removed === null) return;
        removedHere = true;
      }
      const wall = wallMs === undefined ? (firstSeen === undefined ? 0 : deps.now() - firstSeen) : wallMs;
      lineAttempted = true;
      deps.appendLine(deps.home, {
        ...runFields(), wallMs: wall, cpuMs: null, withRoom: false, startsDocker: false, ended: 'watcher-gone',
      }, { now: deps.now });
    } catch (_e) { /* nothing escapes watch */ }
  };

  try {
    // The watcher outlives the session's terminal, so SIGHUP is ignored: without a handler its
    // default action would end the watcher.
    unsubs.push(deps.onSignal('SIGHUP', () => {}));
    unsubs.push(deps.onSignal('SIGTERM', stop));
    unsubs.push(deps.onSignal('SIGINT', stop));
    own();

    // Search: every FIRST_POLL_MS at first, then every POLL_MS; give the weight back at GIVE_BACK_MS.
    let gaveBack = false;
    let processes;
    for (;;) {
      processes = deps.listProcesses();
      if (stopped) return;
      const at = deps.now();
      if (!processes.some((p) => p.pid === spec.sessionPid)) {
        giveBack();
        return;
      }
      shellPid = acquireShell({
        sessionPid: spec.sessionPid, callText: spec.callText, processes, claimsDir, watcherPid: deps.pid,
        now: at, fsImpl: deps.fsImpl, listProcesses: deps.listProcesses,
      });
      if (shellPid !== null) { firstSeen = at; break; }
      observeOutside(processes, at, deps.cpus);
      if (entryPath && at - start >= GIVE_BACK_MS) {
        giveBack();
        gaveBack = true;
      }
      await deps.sleep(at - start < FIRST_POLL_FOR_MS ? FIRST_POLL_MS : POLL_MS);
      if (stopped) return;
    }

    // Found: record the shell on the entry; a late shell gets a new running entry from first sight.
    late = weighted && gaveBack;
    let lost = false;
    if (late) {
      const seenAt = new Date(firstSeen).toISOString();
      entryPath = deps.writeEntry(dir, { ...runningEntry(deps.newEntryId({ now: firstSeen, pid: deps.pid }), seenAt, seenAt), shellPid });
    } else if (entryPath) {
      try {
        deps.updateEntry(entryPath, { shellPid });
      } catch (e) {
        if (!e || e.code !== 'ENOENT') throw e;
        lost = true;
        entryPath = null;
      }
    }
    // An entry lost here means no line and no measurement on any path: stop now (the finally
    // releases the claim) rather than sample a shell whose figures nothing will write.
    if (lost) return;

    // Follow: one sample at first sight, then every POLL_MS (from the start of one sample to the
    // start of the next) until the shell is gone.
    const assigned = new Map();
    const peaks = spec.commands.map(() => null);
    const docker = spec.commands.map(() => false);
    let callPeak = null;
    let readable = false; // some sample produced a call figure
    const sample = () => {
      let totals;
      try {
        totals = deps.readCpuTotals(totalsPids(shellPid, processes));
      } catch (_e) {
        totals = null;
      }
      const r = commandCpu({ shellPid, commands: spec.commands, processes, totals, assigned });
      r.byCommand.forEach((v, i) => { if (v !== null && (peaks[i] === null || v > peaks[i])) peaks[i] = v; });
      r.dockerByCommand.forEach((v, i) => { if (v) docker[i] = true; });
      if (r.callMs !== null) {
        readable = true;
        if (callPeak === null || r.callMs > callPeak) callPeak = r.callMs;
      }
    };
    sample();
    let prevCpus = deps.cpus();
    const intervals = [];
    let goneAt;
    let sampleStart = firstSeen;
    for (;;) {
      await deps.sleep(Math.max(0, POLL_MS - (deps.now() - sampleStart)));
      if (stopped) return;
      sampleStart = deps.now();
      processes = deps.listProcesses();
      if (stopped) return;
      const at = deps.now();
      const cpus = deps.cpus();
      intervals.push(idleCores(prevCpus, cpus));
      prevCpus = cpus;
      if (!processes.some((p) => p.pid === shellPid)) { goneAt = at; break; }
      observeOutside(processes, at, () => cpus);
      sample();
    }

    // End: only the process that removed the entry (or a measuring-only call) writes the line. No
    // sample with a call figure ends as a failure does.
    const wallMs = goneAt - firstSeen;
    const withRoom = intervals.length > 0 && intervals.every((x) => x !== null && x >= 1);
    if (!readable) {
      goneEnd(wallMs);
      return;
    }
    if (entryPath) {
      const removed = deps.takeForRemoval(entryPath);
      entryPath = null;
      if (removed === null) return;
      removedHere = true;
    }
    lineAttempted = true;
    deps.appendLine(deps.home, {
      ...runFields(),
      wallMs, cpuMs: callPeak, perCommand: watched.map(({ c, i }) => ({ name: c.name, cpuMs: peaks[i] })),
      withRoom, startsDocker: docker.some(Boolean), ended: 'done',
    }, { now: () => goneAt });
    const at = new Date(goneAt).toISOString();
    for (const { c, i } of watched) {
      try {
        deps.recordMeasurement(deps.home, spec.repositoryKey, c.name,
          { at, wallMs, cpuMs: peaks[i], withRoom, startsDocker: docker[i] }, { now: goneAt });
      } catch (_e) { /* one command's table write failing skips only that command */ }
    }
  } catch (_e) {
    if (!stopped) goneEnd();
  } finally {
    for (const unsub of unsubs) {
      try { if (typeof unsub === 'function') unsub(); } catch (_e) { /* gone */ }
    }
    if (shellPid !== null) releaseClaim({ claimsDir, shellPid, watcherPid: deps.pid, fsImpl: deps.fsImpl });
  }
}

module.exports = {
  FIRST_POLL_MS, FIRST_POLL_FOR_MS, POLL_MS, GIVE_BACK_MS, OUTSIDE_LOAD_EVERY_MS,
  MINUTE_START_SLACK_MS, MARKER_KEEP_MS, CPU_TOTALS_TIMEOUT_MS, TAKEOVER_LOCK_STALE_MS,
  parsePsTime, programsOf, listProcesses, readCpuTotals, descendantsOf,
  callTextForms, findShell, claimShell, acquireShell, claimPath, releaseClaim,
  totalsPids, callFigure, commandCpu, idleCores, laneFigures, createOutsideLoad, releaseLock, watch,
};
