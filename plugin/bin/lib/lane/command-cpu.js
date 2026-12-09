'use strict';
// The machine lane watcher's CPU figures (#6857): one sample's CPU per command of a call and the
// call's own figure, idle cores between two CPU readings, and each running lane entry's call figure.
const { ASSIGNMENT_RE } = require('./names');
const { programsOf, descendantsOf } = require('./proc-read');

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

module.exports = { totalsPids, callFigure, commandCpu, idleCores, laneFigures, runningAlive, hasListedShell };
