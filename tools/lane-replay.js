#!/usr/bin/env node
'use strict';
// tools/lane-replay.js — #6864: replays the busiest 20 minutes of one UTC day of the machine lane's log
// through the suite-slot queue as it is today (--pass today) and through the lane's holding queue
// (--pass holding), then compares the two passes (--compare). Maintainer-side, not shipped.
//
//   node tools/lane-replay.js --day <YYYY-MM-DD> (--pass today|holding | --compare) [--help]
//
// Reading. The day's `run` lines come from <lane home>/log/<day>.jsonl through the lane's readLines; a line
// whose askedAt is not on that UTC day is not the day's. A run line gets a stand-in command only when it is
// `ended: "done"`, has no `measuring` mark, a finite cpuMs above 0, a finite weight above 0 and a parseable
// askedAt. Lines that are not that but would otherwise be heavy runs (no `measuring` mark, not
// `not-started`, and `watcher-gone` or a cpuMs of null or 0) are "left out": they are removed before the
// window is chosen and counted when asked inside it.
//
// Window. The busiest 20 minutes: of the windows [t, t + 20 min) that start at a usable line's askedAt, the
// one with the greatest summed weight; a tie goes to the earlier. With no usable run line the script prints
// `no runs: the lane's log has no run lines for <day>.` and exits 3 without creating <lane home>/replay.
//
// Passes (Tasks 2-7 of the plan): pairing of run lines with test-cost rows, the stand-in controller
// (tools/lane-replay/stand-in.js), the quiet-machine check, the today and holding passes, which write
// <lane home>/replay/<day>/<pass>.json, and the comparison with its gate line.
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
const { laneHome, logDir } = require('../plugin/bin/lib/lane/paths');
const { readLines } = require('../plugin/bin/lib/lane/log');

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

function standInEligible(line) {
  return isRun(line)
    && line.ended === 'done'
    && line.measuring !== true
    && Number.isFinite(line.cpuMs) && line.cpuMs > 0
    && Number.isFinite(line.weight) && line.weight > 0
    && !Number.isNaN(askedMs(line));
}

function leftOutLine(line) {
  return isRun(line)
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
  let out = '';
  let err = '';
  return {
    stdout: (s) => { out += s; process.stdout.write(s); },
    stderr: (s) => { err += s; process.stderr.write(s); },
    now: Date.now,
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    cores: os.cpus().length,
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
  d.stderr('lane-replay: not built yet\n');
  return 1;
}

module.exports = { USAGE, parseArgs, standInEligible, leftOutLine, busiestWindow, readDay, run };

if (require.main === module) {
  run(process.argv.slice(2)).then((code) => { process.exitCode = code; });
}
