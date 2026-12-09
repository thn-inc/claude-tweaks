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
// that failed); 2 a usage error; 3 not run (no runs, an unquiet machine, passes that do not match).
// --help / -h prints usage and exits 0.
//
// Seam: run(argv, deps) returns the exit code; deps holds stdout, stderr, now, sleep, spawn, cpuTimes,
// cores, env, homedir, tmpdir, isAlive, readFile, writeFile, rename, rm and onSignal. stdout and stderr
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
  const lines = readLines(home, { from: day, to: day }).filter((l) => {
    const t = l && typeof l.askedAt === 'string' ? Date.parse(l.askedAt) : NaN;
    return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === day;
  });
  return { lines };
}

function withDefaults(deps = {}) {
  return {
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

const notQuietLine = (r) => 'not started: the machine is not quiet (' + r.live + ' heavy runs live, ' + r.busy.toFixed(1) + ' of ' +
  r.cores + ' cores busy). Run it when nothing else is building.\n';
const quietLine = (r) => 'quiet: no heavy run live, ' + r.busy.toFixed(1) + ' of ' + r.cores +
  ' cores busy. Starting; it stops if a real heavy run starts.\n';

async function run(argv, deps) {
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
  const day = readDay(home, args.day, d);
  if (day.error) {
    d.stderr('lane-replay: cannot read ' + logDir(home) + ': ' + (day.error.message || day.error) + '\n');
    return 1;
  }
  const runs = day.lines.filter(standInEligible);
  if (runs.length === 0) {
    d.stdout("no runs: the lane's log has no run lines for " + args.day + '.\n');
    return 3;
  }
  if (args.pass) {
    const q = await quietCheck(d);
    if (!q.quiet) {
      d.stdout(notQuietLine(q));
      return 3;
    }
    d.stdout(quietLine(q));
  }
  d.stderr('lane-replay: not built yet\n');
  return 1;
}

module.exports = { busyCores, liveMachineRuns, quietCheck, notQuietLine, quietLine, USAGE, parseArgs, standInEligible, leftOutLine, busiestWindow, readDay, run,
  runStart, costStart, costMatches, pairCostLines, mainCheckout, resolveWidth, priorRuns, holdingBound };

if (require.main === module) {
  Promise.resolve(run(process.argv.slice(2))).then((c) => { process.exitCode = c; });
}
