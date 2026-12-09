#!/usr/bin/env node
'use strict';
// tools/lane-replay.js — #6864: replays the busiest 20 minutes of one UTC day of the machine lane's log
// through the suite-slot queue as it is today (--pass today) and through the lane's holding queue
// (--pass holding), then compares the two passes (--compare). Maintainer-side, not shipped.
//
//   node tools/lane-replay.js --day <YYYY-MM-DD> (--pass today|holding | --compare) [--help]
//
// Reading. The day's `run` lines come from <lane home>/log/<day>.jsonl through the lane's readLines; a line
// whose askedAt is not on that UTC day is not the day's. A run line is malformed when its weight is not a
// positive integer, its commands is not an array, or its askedAt does not parse: it gets no stand-in and is
// not counted anywhere. A well-formed run line gets a stand-in only when it is `ended: "done"`, has no
// `measuring` mark and a finite cpuMs above 0. Well-formed lines that would otherwise be heavy runs (no
// `measuring` mark, not `not-started`, and `watcher-gone` or a cpuMs of null or 0) are "left out": they
// are removed before the window is chosen and counted when asked inside it.
//
// Window. The busiest 20 minutes: of the windows [t, t + 20 min) that start at a usable line's askedAt, the
// one with the greatest summed weight; a tie goes to the earlier. With no usable run line the script prints
// `no runs: the lane's log has no run lines for <day>.` and exits 3 without creating <lane home>/replay.
//
// Passes. Run lines are paired with the test-cost log's lines, a stand-in controller per replayed run takes
// today's suite slot (--pass today) or a place in the replay's own lane queue (--pass holding), after a
// quiet-machine check; each pass writes <lane home>/replay/<day>/<pass>.json, and --compare renders the two
// passes with the gate line.
//
// Decisions where the spec is silent:
//   - leftOut counts the well-formed left-out lines asked inside the chosen window; measuring and
//     not-started lines are not heavy runs and are not counted.
//   - In the today pass every matched stand-in has slotLane set to its lane and slotWaitMs = startMs -
//     arrivalMs, including a quick-lane stand-in whose 20-second wait ran out and started without a slot.
//     An unmatched stand-in and every holding stand-in have slotLane null and slotWaitMs null.
//     startedWithoutRoom is false for every today stand-in.
//   - The done line's <m> is the pass's minutes from time zero to the last stand-in's end, to one decimal.
//   - Times in the compare table are seconds to one decimal followed by " s"; the short command is whole
//     milliseconds followed by " ms"; the slot row's today cell is "<n> runs, median <x.x> s".
//   - The quiet check takes 61 readings of cpuTimes() one second apart and averages the 60 busy figures
//     between them.
//   - The slot width of a run whose repositoryKey does not end in ".git" (no main checkout to read) is 1,
//     the resolveSuiteSlots default; it is not resolved from the matched cost line's worktree. Width is what
//     the repository resolves when the replay runs, not when the run was recorded.
//
// Run it from a terminal or as a person's `!` command. Typed through an agent's Bash call in a session the
// lane records, the call gets its own entry in the machine's lane (the stand-ins' CPU counts under its
// shell), so the quiet check refuses and its CPU enters the machine's log.
//
// Not detected: the stop check reads the machine's lane once a second, so a real heavy run that starts and
// ends between two reads is not seen; the quiet rule is checked only before a pass, so load outside the
// lane that starts during a pass (an IDE indexing, Docker) is not detected; the gate is one run of each
// pass, with no repeat and no measured noise floor (the 5% margin is the approved rule). Run a pass for a
// day that has ended (UTC): the log of a day in progress grows and the two passes would replay different
// runs.
//
// Exit codes: 0 done; 1 runtime failure (the log folder unreadable for a reason other than absence, a pass
// that failed, a result file that could not be read or is malformed); 2 a usage error; 3 not run (no runs, an unquiet machine, passes that do not match).
// --help / -h prints usage and exits 0.
//
// --compare reads <home>/replay/<day>/today.json and holding.json and prints a header line (the window and
// run count), five rows (median and p90 time from first asking to verdict, the short command's median,
// runs started without room, today's slot waits), a "left out" line when runs had no CPU figure, and a
// last gate line: holding is worse when its median time to verdict or its short-command median is more
// than 5% above today's (holding * 100 > today * 105).
//
// Seam: run(argv, deps) returns the exit code; deps holds stdout, stderr, now, sleep, spawn, cpuTimes,
// cores, env, homedir, tmpdir, isAlive, readFile, writeFile, rename, rm, mkdir, mkdtemp and onSignal. stdout and stderr
// take a string and append it.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { laneHome, logDir, laneTmp, entriesDir } = require('../plugin/bin/lib/lane/paths');
const { readEntries } = require('../plugin/bin/lib/lane/entries');
const { coreCount } = require('../plugin/bin/lib/core-count');
const { isPidAlive } = require('../plugin/bin/lib/suite-slot');
const { readLines } = require('../plugin/bin/lib/lane/log');
const { waitBoundMs, usualRunMs } = require('../plugin/bin/lib/lane/wait-bound');
const { resolveSuiteSlots } = require('../plugin/bin/lib/verify/slot');
const { readDeclaration, resolveScopePath, DECLARATION_PATH } = require('../plugin/bin/lib/verify/declaration');

const USAGE = 'usage: node tools/lane-replay.js --day <YYYY-MM-DD> (--pass today|holding | --compare) [--help]';
const WINDOW_MS = 20 * 60 * 1000;
// test-run.js's QUICK_WAIT_MS: a quick-lane run waits at most this long for its slot. Not exported there; a test pins the two equal.
const QUICK_LANE_WAIT_MS = 20000;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

function isDay(v) {
  if (typeof v !== 'string' || !DAY_RE.test(v)) return false;
  const t = Date.parse(v + 'T00:00:00.000Z');
  return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === v;
}

function parseArgs(argv) {
  let day = null;
  let pass = null;
  let compare = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') return { help: true };
    if (a === '--day' || a === '--pass') {
      const v = argv[++i];
      if (v === undefined || v.startsWith('--')) return { error: a + ' needs a value' };
      if (a === '--day') {
        if (!isDay(v)) return { error: '--day needs a YYYY-MM-DD date' };
        day = v;
      } else {
        if (v !== 'today' && v !== 'holding') return { error: '--pass needs today or holding' };
        pass = v;
      }
    } else if (a === '--compare') {
      compare = true;
    } else {
      return { error: 'unknown argument ' + a };
    }
  }
  if (day === null) return { error: '--day is required' };
  if (pass !== null && compare) return { error: '--pass and --compare cannot be combined' };
  if (pass !== null) return { day, pass };
  if (compare) return { day, compare: true };
  return { error: 'one of --pass or --compare is required' };
}

const isRun = (l) => !!l && typeof l === 'object' && l.event === 'run';
const askedMs = (l) => (typeof l.askedAt === 'string' ? Date.parse(l.askedAt) : NaN);

// A run line the replay can read: weight a positive integer, commands an array, askedAt parseable.
function wellFormed(line) {
  return isRun(line)
    && Number.isInteger(line.weight) && line.weight > 0
    && Array.isArray(line.commands)
    && !Number.isNaN(askedMs(line));
}

function standInEligible(line) {
  return wellFormed(line)
    && line.ended === 'done'
    && line.measuring !== true
    && Number.isFinite(line.cpuMs) && line.cpuMs > 0;
}

function leftOutLine(line) {
  return wellFormed(line)
    && line.measuring !== true
    && line.ended !== 'not-started'
    && (line.ended === 'watcher-gone' || !Number.isFinite(line.cpuMs) || line.cpuMs === 0);
}

function busiestWindow(runLines) {
  const pts = runLines
    .map((l) => ({ t: askedMs(l), w: l.weight }))
    .filter((p) => !Number.isNaN(p.t) && Number.isFinite(p.w))
    .sort((a, b) => a.t - b.t);
  let best = null;
  let bestW = -Infinity;
  for (const p of pts) {
    let sum = 0;
    for (const q of pts) if (q.t >= p.t && q.t < p.t + WINDOW_MS) sum += q.w;
    if (sum > bestW) { bestW = sum; best = p.t; }
  }
  return best === null ? null : { from: best, to: best + WINDOW_MS };
}

const PAIR_WINDOW_MS = 5000;
const COST_LANES = ['full', 'subset', 'quick'];

const runStart = (line) => Date.parse(line.askedAt) + line.waitedMs;
const costStart = (c) => Date.parse(c.at) - c.wallMs;

function costMatches(runLine, c) {
  return !!c && c.event === 'run'
    && (c.tool === 'test-run' || c.tool === 'verify')
    && COST_LANES.includes(c.lane)
    && typeof c.worktree === 'string' && path.basename(c.worktree) === runLine.worktree
    && Math.abs(costStart(c) - runStart(runLine)) <= PAIR_WINDOW_MS;
}

// One to one: run lines in start order each take the closest unused matching cost line (equal distance: the earlier at).
function pairCostLines(runLines, costLines) {
  const used = new Set();
  const out = new Map();
  for (const r of [...runLines].sort((a, b) => runStart(a) - runStart(b))) {
    let best = null;
    let bestD = Infinity;
    for (const c of costLines) {
      if (used.has(c) || !costMatches(r, c)) continue;
      const d = Math.abs(costStart(c) - runStart(r));
      if (d < bestD || (d === bestD && Date.parse(c.at) < Date.parse(best.at))) { best = c; bestD = d; }
    }
    if (best) { used.add(best); out.set(r, best); }
  }
  return out;
}

// A repositoryKey is the repository's .git folder; one that does not end in .git has no main checkout, so its width is 1.
function mainCheckout(repositoryKey) {
  return typeof repositoryKey === 'string' && path.basename(repositoryKey) === '.git' ? path.dirname(repositoryKey) : null;
}

// The same two reads as test-run.js's resolveSlots; a failed read leaves that source out.
function resolveWidth(root, env) {
  if (root === null) return 1;
  let declared = null;
  try {
    const r = readDeclaration(resolveScopePath(DECLARATION_PATH, root, root));
    if (r.ok && r.decl) declared = r.decl.concurrency.suiteSlots;
  } catch (_err) {
    declared = null;
  }
  let flag = null;
  try {
    const { resolvePolicy, callerDeps } = require('../plugin/bin/resolve-policy');
    const out = resolvePolicy({ keys: ['verify-suite-slots'] }, callerDeps({ cwd: root, env, stderr: () => {} }));
    const entry = out && out.code === 0 && out.result ? out.result['verify-suite-slots'] : null;
    if (entry && Number.isInteger(entry.value) && entry.value >= 1) flag = entry.value;
  } catch (_err) {
    flag = null;
  }
  return resolveSuiteSlots({ declared, flag }).slots;
}

function priorRuns(lines, runLine, beforeMs) {
  const key = JSON.stringify(runLine.commands);
  return lines
    .filter((l) => isRun(l) && l.ended === 'done' && l.repositoryKey === runLine.repositoryKey
      && Array.isArray(l.commands) && JSON.stringify(l.commands) === key && askedMs(l) < beforeMs)
    .sort((a, b) => askedMs(a) - askedMs(b));
}

const holdingBound = (lines, runLine, beforeMs) => waitBoundMs(usualRunMs(priorRuns(lines, runLine, beforeMs)));

function readDay(home, day, deps = {}) {
  const readdir = deps.readdir || fs.readdirSync;
  try {
    readdir(logDir(home));
  } catch (err) {
    if (err && err.code === 'ENOENT') return { lines: [] };
    return { error: err };
  }
  const dayFile = path.join(logDir(home), day + '.jsonl');
  try {
    (deps.readFile || fs.readFileSync)(dayFile, 'utf8');
  } catch (err) {
    if (!(err && err.code === 'ENOENT')) return { error: err, path: dayFile };
  }
  const lines = readLines(home, { from: day, to: day }).filter((l) => {
    const t = l && typeof l.askedAt === 'string' ? Date.parse(l.askedAt) : NaN;
    return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === day;
  });
  return { lines };
}

function withDefaults(deps = {}) {
  return {
    spawn: require('node:child_process').spawn,
    stdout: (s) => { process.stdout.write(s); },
    stderr: (s) => { process.stderr.write(s); },
    now: Date.now,
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    cores: coreCount(),
    cpuTimes: () => os.cpus(),
    isAlive: isPidAlive,
    env: process.env,
    homedir: os.homedir(),
    tmpdir: os.tmpdir(),
    readFile: fs.readFileSync,
    writeFile: fs.writeFileSync,
    rename: fs.renameSync,
    rm: fs.rmSync,
    mkdir: fs.mkdirSync,
    mkdtemp: fs.mkdtempSync,
    onSignal: (fn) => {
      const on = { SIGINT: () => fn('SIGINT'), SIGTERM: () => fn('SIGTERM') };
      for (const [sig, h] of Object.entries(on)) process.on(sig, h);
      return () => { for (const [sig, h] of Object.entries(on)) process.off(sig, h); };
    },
    ...deps,
  };
}

// Busy cores between two cpuTimes() readings: per core 1 - idle delta / total delta, summed.
function busyCores(before, after) {
  let busy = 0;
  for (let i = 0; i < after.length; i++) {
    const b = before[i] ? before[i].times : {};
    const a = after[i].times;
    let total = 0;
    for (const k of Object.keys(a)) total += (a[k] || 0) - (b[k] || 0);
    if (total > 0) busy += 1 - ((a.idle || 0) - (b.idle || 0)) / total;
  }
  return busy;
}

// The machine lane's live heavy runs: entries whose pid is alive.
function liveMachineRuns(deps) {
  return readEntries(entriesDir(laneTmp(deps.env, deps.tmpdir)), { isPidAlive: deps.isAlive })
    .filter((row) => row.alive).map((row) => row.entry);
}

async function quietCheck(deps) {
  const liveBefore = liveMachineRuns(deps).length;
  let prev = deps.cpuTimes();
  let sum = 0;
  for (let i = 0; i < 60; i++) {
    await deps.sleep(1000);
    const next = deps.cpuTimes();
    sum += busyCores(prev, next);
    prev = next;
  }
  const busy = sum / 60;
  const live = Math.max(liveBefore, liveMachineRuns(deps).length);
  return { quiet: live === 0 && busy < 2, live, busy, cores: deps.cores };
}

const DAY_MS = 86400000;
const STAND_IN = path.join(__dirname, 'lane-replay-stand-in.js');
const { slotLane } = require('../plugin/bin/lib/suite-slot');
const costLog = require('../plugin/bin/lib/test-cost/log');

const shiftDay = (day, n) => new Date(Date.parse(day + 'T00:00:00.000Z') + n * DAY_MS).toISOString().slice(0, 10);

// One spec per replayed run, in arrival order. today: a paired run queues for its lane's suite slot in the
// pass's private slots folder; holding: every run takes a place in the pass's own lane queue.
function passSpecs({ pass, runs, window, pairs, widthFor, machineLines, folders, cores }) {
  return [...runs].sort((a, b) => askedMs(a) - askedMs(b)).map((run) => {
    const spec = { weight: run.weight, cpuMs: run.cpuMs, slot: null, queue: null };
    if (pass === 'today') {
      const cost = pairs.get(run);
      if (cost) {
        spec.slot = { dir: slotLane(folders.slots, cost.lane).dir, slots: widthFor(run.repositoryKey), maxWaitMs: cost.lane === 'quick' ? QUICK_LANE_WAIT_MS : null };
      }
    } else {
      const entry = {
        kind: 'self', state: 'waiting', shellPid: null, callId: null, sessionId: null, asker: run.asker, agentId: null,
        repositoryKey: run.repositoryKey, repository: run.repository, worktree: run.worktree, commands: run.commands,
        weight: run.weight, waitBoundMs: holdingBound(machineLines, run, window.from), startedAt: null, mode: 'holding',
      };
      spec.queue = { entry, home: folders.laneHome, tmp: folders.laneTmp, slots: folders.slots, cores };
    }
    return { run, arrivalMs: askedMs(run) - window.from, spec };
  });
}

const resultPath = (home, day, pass) => path.join(home, 'replay', day, pass + '.json');

// Wakes a waiting loop when any watched child closes, so a close is seen at once, not at the next sleep's end.
function waker() {
  let wake = () => {};
  return {
    wait: (sleepPromise) => Promise.race([sleepPromise, new Promise((r) => { wake = r; })]),
    poke: () => wake(),
  };
}

// Waits until the child has closed or the pass is halted; resolves its exit code.
async function waitClosed(state, d, w, halted = () => false) {
  while (!state.closed && !halted()) await w.wait(d.sleep(5));
  return state.code;
}

const STOP_GRACE_MS = 5000;
const SIGNAL_EXIT = { SIGINT: 130, SIGTERM: 143 };

const stoppedLine = (entry) => 'stopped: a real heavy run started (' + (Array.isArray(entry.commands) ? entry.commands.join(' && ') : '') +
  ' in ' + entry.repository + ' · ' + entry.worktree + '). Nothing was kept; run the pass again when the machine is quiet.\n';
const unavailableLine = (reason) => "stopped: the replay's own lane could not be read (" + reason + ').\n';
const errText = (err) => (err && err.message ? err.message : String(err));

const STDERR_KEEP = 2000;

function watch(child, now, w) {
  const state = { child, closed: false, code: null, closedAt: null, lines: [], buf: '', err: '' };
  const parse = (raw) => {
    if (!raw.trim()) return;
    try { state.lines.push(JSON.parse(raw)); } catch { state.lines.push({ failed: 'unparseable line: ' + raw }); }
  };
  if (child.stdout) {
    child.stdout.on('data', (b) => {
      state.buf += String(b);
      let i;
      while ((i = state.buf.indexOf('\n')) >= 0) {
        parse(state.buf.slice(0, i));
        state.buf = state.buf.slice(i + 1);
      }
    });
  }
  if (child.stderr) child.stderr.on('data', (b) => { state.err = (state.err + String(b)).slice(-STDERR_KEEP); });
  const close = (code) => {
    if (state.closed) return;
    parse(state.buf);
    state.buf = '';
    state.closed = true;
    state.closedAt = now();
    state.code = code;
    w.poke();
  };
  // An error on a child that has a pid (a failed kill, say) does not mean it has exited: it stays for cleanup's kill.
  child.on('error', (err) => {
    if (state.error === undefined) state.error = err;
    if (child.pid === undefined) close(1);
    else w.poke();
  });
  child.on('close', (code) => close(code));
  return state;
}

// git with no GIT_* variable from this process's environment, so the probe reads only the fixture repository.
const gitEnv = (env) => Object.fromEntries(Object.entries(env).filter(([k]) => !k.startsWith('GIT_')));

function writeResult(file, result, d) {
  const part = file + '.tmp-' + process.pid;
  try {
    d.mkdir(path.dirname(file), { recursive: true });
    d.writeFile(part, JSON.stringify(result, null, 2) + '\n');
    d.rename(part, file);
    return true;
  } catch (err) {
    try { d.rm(part, { force: true }); } catch { /* best effort */ }
    d.stderr('lane-replay: could not write ' + file + ': ' + (err && err.message ? err.message : err) + '\n');
    return false;
  }
}

async function runPass({ day, pass, home, window, runs, leftOut, deps: d }) {
  const tmp = d.mkdtemp(path.join(d.tmpdir, 'ct-lane-replay-'));
  const w = waker();
  const children = [];
  let halt = null; // { code, out, err }: the pass stops at the loop's next turn
  const halted = () => halt !== null;
  const stop = (h) => { if (!halt) halt = h; w.poke(); };
  const startFailed = (name, err) => ({ code: 1, err: 'lane-replay: could not start ' + name + ': ' + errText(err) + '\n' });
  // A child that never spawned (no pid) could not start; one that did start and then errored failed.
  const childFailed = (c) => (c.child.pid === undefined ? startFailed(c.name, c.error)
    : { code: 1, err: 'lane-replay: ' + c.name + ' failed: ' + errText(c.error) + '\n' });
  const start = (cmd, args, opts) => {
    const name = cmd === 'git' ? 'git' : 'controller';
    let child;
    try {
      child = d.spawn(cmd, args, opts);
    } catch (err) {
      stop(startFailed(name, err));
      return null;
    }
    const state = watch(child, d.now, w);
    state.name = name;
    children.push(state);
    return state;
  };
  // Every way out of a pass: SIGTERM each live controller, give them STOP_GRACE_MS to exit, SIGKILL what is
  // left (a controller in its synchronous wait acts on SIGTERM only when the wait ends), kill a running git,
  // remove the pass temp folder.
  const cleanup = async () => {
    const live = () => children.filter((c) => !c.closed);
    for (const c of live()) {
      try { c.child.kill(c.name === 'git' ? 'SIGKILL' : 'SIGTERM'); } catch { /* already gone */ }
    }
    const until = d.now() + STOP_GRACE_MS;
    while (live().some((c) => c.name !== 'git') && d.now() < until) await w.wait(d.sleep(Math.min(50, until - d.now())));
    for (const c of live()) {
      if (c.name === 'git') continue;
      try { c.child.kill('SIGKILL'); } catch { /* already gone */ }
    }
    d.rm(tmp, { recursive: true, force: true });
  };
  // A halt ends the pass with its line and code; no result file is written.
  const finish = () => {
    if (halt.out) d.stdout(halt.out);
    if (halt.err) d.stderr(halt.err);
    return halt.code;
  };
  const unregister = d.onSignal && d.onSignal((sig) => stop({ code: SIGNAL_EXIT[sig] || 143 }));
  const folders = { slots: path.join(tmp, 'slots'), laneHome: path.join(tmp, 'lane-home'), laneTmp: path.join(tmp, 'lane-tmp') };
  const repo = path.join(tmp, 'repo');
  const specDir = path.join(tmp, 'specs');
  try {
    for (const dir of [folders.slots, folders.laneHome, folders.laneTmp, repo, specDir]) d.mkdir(dir);
    const genv = gitEnv(d.env);
    const init = start('git', ['init', '-q', repo], { env: genv, stdio: 'ignore' });
    if (init) await waitClosed(init, d, w, halted);
    if (!halt && init && init.error !== undefined) stop(childFailed(init));
    if (halt) return finish();
    if (init.code !== 0) {
      d.stderr('lane-replay: git init failed in ' + repo + '\n');
      return 1;
    }
    let pairs = new Map();
    let machineLines = [];
    if (pass === 'today') {
      // Paired per repository: a cost line is only ever its own repository's.
      for (const key of new Set(runs.map((r) => r.repositoryKey))) {
        const own = runs.filter((r) => r.repositoryKey === key);
        for (const [r, c] of pairCostLines(own, costLog.readLines(key, { from: day, to: shiftDay(day, 1) }))) pairs.set(r, c);
      }
    } else {
      machineLines = readLines(home, { from: shiftDay(day, -89), to: day });
    }
    const widths = new Map();
    const widthFor = (key) => {
      if (!widths.has(key)) widths.set(key, resolveWidth(mainCheckout(key), d.env));
      return widths.get(key);
    };
    const specs = passSpecs({ pass, runs, window, pairs, widthFor, machineLines, folders, cores: d.cores });
    const files = specs.map((s, i) => {
      const f = path.join(specDir, i + '.json');
      d.writeFile(f, JSON.stringify(s.spec));
      return f;
    });

    const t0 = d.now();
    const controllers = [];
    const probes = [];
    let nextProbe = t0;
    for (;;) {
      if (halt) return finish();
      const now = d.now();
      while (!halt && controllers.length < specs.length && t0 + specs[controllers.length].arrivalMs <= now) {
        const i = controllers.length;
        const c = start(process.execPath, [STAND_IN, '--controller', files[i]], { env: d.env, stdio: ['ignore', 'pipe', 'pipe'] });
        if (c) controllers.push(c);
      }
      for (const c of children) {
        if (c.error !== undefined) stop(childFailed(c));
      }
      for (const c of controllers) {
        const u = c.lines.find((l) => l.unavailable !== undefined);
        if (u) stop({ code: 1, out: unavailableLine(u.unavailable) });
      }
      if (halt) return finish();
      if (controllers.length === specs.length && controllers.every((c) => c.closed)) break;
      if (now >= nextProbe) {
        const p = start('git', ['status'], { cwd: repo, env: genv, stdio: 'ignore' });
        if (p) probes.push({ at: now, state: p });
        while (nextProbe <= now) nextProbe += 1000;
        // The stop check, once a loop second, after the short command.
        const live = liveMachineRuns(d);
        if (live.length) stop({ code: 3, out: stoppedLine(live[0]) });
        if (halt) return finish();
      }
      const nextStart = controllers.length < specs.length ? t0 + specs[controllers.length].arrivalMs : Infinity;
      await w.wait(d.sleep(Math.min(nextStart, nextProbe) - now));
    }
    for (const p of probes) await waitClosed(p.state, d, w, halted);
    for (const p of probes) if (!halt && p.state.error !== undefined) stop(childFailed(p.state));
    if (halt) return finish();

    const out = [];
    for (let i = 0; i < specs.length; i++) {
      const c = controllers[i];
      const started = c.lines.find((l) => typeof l.started === 'number');
      const ended = c.lines.find((l) => typeof l.ended === 'number');
      const bad = c.lines.find((l) => l.failed !== undefined);
      if (c.code !== 0 || !started || !ended || bad) {
        const why = bad ? 'failed: ' + bad.failed : 'exit ' + c.code;
        const tail = c.err.trim().split('\n').slice(-5).join('\n');
        d.stderr('lane-replay: stand-in ' + i + ' did not complete (' + why + '); no result written.\n' + (tail ? tail + '\n' : ''));
        return 1;
      }
      const { run, arrivalMs, spec } = specs[i];
      const startMs = started.started - t0;
      const endMs = ended.ended - t0;
      const lane = spec.slot ? pairs.get(run).lane : null;
      out.push({
        command: run.commands.join(' && '), weight: run.weight, arrivalMs, startMs, endMs, runMs: endMs - startMs,
        startedWithoutRoom: started.startedWithoutRoom === true, slotLane: lane, slotWaitMs: lane === null ? null : startMs - arrivalMs,
      });
    }
    const lastEnd = out.reduce((m, r) => Math.max(m, r.endMs), 0);
    const result = {
      v: 1, day, pass, window: { from: new Date(window.from).toISOString(), to: new Date(window.to).toISOString() }, cores: d.cores,
      runs: out, leftOut, shortCommandMs: probes.map((p) => p.state.closedAt - p.at),
      startedAt: new Date(t0).toISOString(), endedAt: new Date(d.now()).toISOString(),
    };
    if (!writeResult(resultPath(home, day, pass), result, d)) return 1;
    d.stdout('pass "' + pass + '" done: ' + out.length + ' heavy runs, ' + (lastEnd / 60000).toFixed(1) + ' min.\n');
    return 0;
  } finally {
    // Unregistered only after cleanup: a second signal during the grace is absorbed (stop keeps the first halt).
    try {
      await cleanup();
    } finally {
      if (typeof unregister === 'function') unregister();
    }
  }
}

const notQuietLine = (r) => 'not started: the machine is not quiet (' + r.live + ' heavy runs live, ' + r.busy.toFixed(1) + ' of ' +
  r.cores + ' cores busy). Run it when nothing else is building.\n';
const quietLine = (r) => 'quiet: no heavy run live, ' + r.busy.toFixed(1) + ' of ' + r.cores +
  ' cores busy. Starting; it stops if a real heavy run starts.\n';

const timeToVerdict = (r) => r.endMs - r.arrivalMs;
const pct = (arr, p) => {
  if (!arr.length) return null;
  const s = arr.slice().sort((a, b) => a - b);
  return s[Math.ceil(p * s.length) - 1];
};
const secs = (ms) => (ms === null ? '—' : (ms / 1000).toFixed(1) + ' s');
const hhmm = (iso) => new Date(iso).toISOString().slice(11, 16);

function compare(today, holding) {
  const header = 'the busiest 20 minutes (' + hhmm(today.window.from) + ' to ' + hhmm(today.window.to) + ', ' + today.runs.length + ' heavy runs)';
  const times = (r) => r.runs.map(timeToVerdict);
  const short = (r) => pct(r.shortCommandMs, 0.5);
  const waits = today.runs.filter((r) => r.slotWaitMs !== null && r.slotWaitMs !== undefined).map((r) => r.slotWaitMs);
  const ms = (v) => (v === null ? '—' : v + ' ms');
  const rows = [
    ['median time from first asking to verdict', secs(pct(times(today), 0.5)), secs(pct(times(holding), 0.5))],
    ['p90 time from first asking to verdict', secs(pct(times(today), 0.9)), secs(pct(times(holding), 0.9))],
    ['short command (git status), median', ms(short(today)), ms(short(holding))],
    ['started without room', '—', String(holding.runs.filter((r) => r.startedWithoutRoom).length)],
    ["waited for today's suite slot", waits.length + ' runs, median ' + secs(pct(waits, 0.5)), '—'],
  ];
  return { rows, header, leftOut: today.leftOut };
}

function gate(today, holding) {
  const worse = (t, h) => t !== null && h !== null && h * 100 > t * 105;
  const verdict = worse(pct(today.runs.map(timeToVerdict), 0.5), pct(holding.runs.map(timeToVerdict), 0.5));
  const shortCmd = worse(pct(today.shortCommandMs, 0.5), pct(holding.shortCommandMs, 0.5));
  if (!verdict && !shortCmd) return 'gate: holding is no worse on time to verdict and on the short command.';
  let what = 'the short command';
  if (verdict) what = shortCmd ? 'time to verdict and the short command' : 'time to verdict';
  return 'gate: holding is worse on ' + what + '. Do not switch to holding.';
}

function renderCompare(today, holding) {
  const c = compare(today, holding);
  const w = c.header.length + 5;
  const line = (a, b, h) => a.padEnd(w) + (b.length >= 11 ? b + '  ' : b.padEnd(12)) + h + '\n';
  let out = line(c.header, 'as today', 'holding');
  for (const r of c.rows) out += line(r[0], r[1], r[2]);
  if (c.leftOut !== 0) out += 'left out: ' + c.leftOut + ' runs with no CPU figure\n';
  return out + gate(today, holding) + '\n';
}

function shapeProblem(r) {
  if (!r || typeof r !== 'object' || r.v !== 1) return 'not a version 1 result';
  if (!r.window || typeof r.window.from !== 'string' || typeof r.window.to !== 'string') return 'no window';
  if (Number.isNaN(Date.parse(r.window.from)) || Number.isNaN(Date.parse(r.window.to))) return 'window is not a date';
  if (!Array.isArray(r.runs) || r.runs.length === 0) return 'no runs';
  if (!r.runs.every((x) => x && typeof x === 'object' && Number.isFinite(x.arrivalMs) && Number.isFinite(x.endMs) && x.endMs >= x.arrivalMs)) return 'a run has no usable arrival and end';
  if (!Array.isArray(r.shortCommandMs) || r.shortCommandMs.length === 0 || !r.shortCommandMs.every((n) => typeof n === 'number')) return 'no short command timings';
  if (typeof r.leftOut !== 'number') return 'no leftOut count';
  if (!r.runs.every((x) => (x.slotWaitMs === null || Number.isFinite(x.slotWaitMs)) && typeof x.startedWithoutRoom === 'boolean')) return 'a run has no usable slot wait or started-without-room flag';
  return null;
}

function runCompare(day, home, d) {
  const loaded = {};
  for (const pass of ['today', 'holding']) {
    const file = resultPath(home, day, pass);
    let text;
    try {
      text = d.readFile(file, 'utf8');
    } catch (e) {
      if (e && e.code === 'ENOENT') {
        d.stdout('no comparison: pass "' + pass + '" has not been run for ' + day + '. Run: node tools/lane-replay.js --day ' + day + ' --pass ' + pass + '\n');
        return 3;
      }
      d.stderr('lane-replay: cannot read ' + file + ': ' + e.message + '\n');
      return 1;
    }
    try {
      loaded[pass] = JSON.parse(text);
    } catch (e) {
      d.stderr('lane-replay: cannot parse ' + file + ': ' + e.message + '\n');
      return 1;
    }
    const bad = shapeProblem(loaded[pass]);
    if (bad) {
      d.stderr('lane-replay: cannot read ' + file + ': ' + bad + '\n');
      return 1;
    }
  }
  const { today, holding } = loaded;
  if (today.window.from !== holding.window.from || today.window.to !== holding.window.to ||
      today.runs.length !== holding.runs.length || today.leftOut !== holding.leftOut) {
    d.stdout('no comparison: the two passes replayed different runs; run both passes again.\n');
    return 3;
  }
  d.stdout(renderCompare(today, holding));
  return 0;
}

async function run(argv, deps) {
  try {
    return await runInner(argv, deps);
  } catch (err) {
    withDefaults(deps).stderr('lane-replay: ' + (err && err.message ? err.message : String(err)) + '\n');
    return 1;
  }
}

async function runInner(argv, deps) {
  const d = withDefaults(deps);
  const args = parseArgs(argv);
  if (args.help) {
    d.stdout(USAGE + '\n');
    return 0;
  }
  if (args.error) {
    d.stderr(args.error + '\n' + USAGE + '\n');
    return 2;
  }
  const home = laneHome(d.env, d.homedir);
  if (!args.pass) return runCompare(args.day, home, d);
  const day = readDay(home, args.day, d);
  if (day.error) {
    d.stderr('lane-replay: cannot read ' + (day.path || logDir(home)) + ': ' + (day.error.message || day.error) + '\n');
    return 1;
  }
  const runs = day.lines.filter(standInEligible);
  if (runs.length === 0) {
    d.stdout("no runs: the lane's log has no run lines for " + args.day + '.\n');
    return 3;
  }
  const q = await quietCheck(d);
  if (!q.quiet) {
    d.stdout(notQuietLine(q));
    return 3;
  }
  d.stdout(quietLine(q));
  const window = busiestWindow(runs);
  const inside = (l) => askedMs(l) >= window.from && askedMs(l) < window.to;
  return runPass({ day: args.day, pass: args.pass, home, window, runs: runs.filter(inside), leftOut: day.lines.filter((l) => leftOutLine(l) && inside(l)).length, deps: d });
}

module.exports = { busyCores, liveMachineRuns, quietCheck, notQuietLine, quietLine, USAGE, parseArgs, standInEligible, leftOutLine, busiestWindow, readDay, run,
  runStart, costStart, costMatches, pairCostLines, mainCheckout, resolveWidth, priorRuns, holdingBound, passSpecs, resultPath, runPass, stoppedLine,
  timeToVerdict, compare, gate, renderCompare, QUICK_LANE_WAIT_MS };

if (require.main === module) {
  Promise.resolve(run(process.argv.slice(2))).then((c) => { process.exitCode = c; });
}
