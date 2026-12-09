#!/usr/bin/env node
'use strict';
// tools/lane-readout.js — #6865: measures the machine lane experiment (maintainer-side, not shipped).
//
//   node tools/lane-readout.js [--coverage [--day <YYYY-MM-DD>]] [--by-command] [--projects-dir <dir>]... [--help]
//
// --coverage   report which days count (a day counts when 90% or more of its long Bash-call time was seen by
//              the lane); --day limits it to one day and is a usage error without --coverage.
// --by-command add the per-command medians to the verdict form.
// --projects-dir  a transcript root, repeatable.
//
// Definitions (spec #6865, Acceptance Criteria 2-15). Built so far:
//   Phases (AC 2): a UTC day (of a run line's askedAt) is a recording day when every run line of that day says
//   "mode":"recording", a holding day when every one says "holding"; a switch day (both) or a day with no run
//   line is neither. Recording starts on the first recording day; the last date is that day plus 30 days.
//   Later tasks add the coverage denominator and seen rules (AC 3-6), the verdict conditions (AC 7-9, 15), the
//   equal-demand table (AC 10), the cost-change split (AC 11), the cross-checks (AC 12-14).
//
// Known limit: REPL-mode sessions run shell commands as REPL calls, not Bash tool calls, so virtual Bash lines
// are skipped and those sessions are outside coverage.
//
// Exit codes: 0 rendered; 1 the lane's log (or a transcript root) unreadable for a reason other than absence;
// 2 usage error; 3 no verdict, or --coverage with no recording day.
//
// Seam: run(argv, deps) returns the exit code; deps holds stdout, stderr, now, env, laneHome, readdir.

const fs = require('node:fs');
const os = require('node:os');
const { laneHome: defaultLaneHome, logDir } = require('../plugin/bin/lib/lane/paths');
const { readLines, RETENTION_DAYS } = require('../plugin/bin/lib/lane/log');

const USAGE = 'usage: node tools/lane-readout.js [--coverage [--day <YYYY-MM-DD>]] [--by-command] [--projects-dir <dir>]... [--help]';
const DAY_MS = 86400000;
const DAYS_NEEDED = 7;
const WINDOW_DAYS = 30;

const dayOf = (ms) => new Date(ms).toISOString().slice(0, 10);

function validDay(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const t = Date.parse(s + 'T00:00:00.000Z');
  return !Number.isNaN(t) && dayOf(t) === s;
}

// Nearest-rank median, as in tools/slot-waits.js; null for an empty list.
function median(values) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.ceil(0.5 * sorted.length) - 1];
}

function parseArgs(argv) {
  const out = { ok: true, coverage: false, day: null, byCommand: false, projectsDirs: [], help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') out.help = true;
    else if (a === '--coverage') out.coverage = true;
    else if (a === '--by-command') out.byCommand = true;
    else if (a === '--day' || a === '--projects-dir') {
      const v = argv[++i];
      if (v === undefined || v.startsWith('--')) return { ok: false };
      if (a === '--day') {
        if (!validDay(v)) return { ok: false };
        out.day = v;
      } else out.projectsDirs.push(v);
    } else return { ok: false };
  }
  if (out.day !== null && !out.coverage) return { ok: false };
  return out;
}

function phases(runLines) {
  const modes = new Map();
  for (const l of runLines) {
    if (!l || l.event !== 'run') continue;
    const t = Date.parse(l.askedAt);
    if (Number.isNaN(t)) continue;
    const day = dayOf(t);
    if (!modes.has(day)) modes.set(day, new Set());
    modes.get(day).add(l.mode);
  }
  const byDay = new Map();
  for (const day of [...modes.keys()].sort()) {
    const set = modes.get(day);
    byDay.set(day, set.size === 1 && set.has('recording') ? 'recording' : set.size === 1 && set.has('holding') ? 'holding' : null);
  }
  const days = [...byDay.keys()];
  const recordingDays = days.filter((d) => byDay.get(d) === 'recording');
  const holdingDays = days.filter((d) => byDay.get(d) === 'holding');
  const recordingStart = recordingDays[0] || null;
  const lastDate = recordingStart ? dayOf(Date.parse(recordingStart + 'T00:00:00.000Z') + WINDOW_DAYS * DAY_MS) : null;
  return { byDay, recordingDays, holdingDays, recordingStart, lastDate };
}

function readLane(deps) {
  const now = deps.now();
  const dir = logDir(deps.laneHome);
  try {
    deps.readdir(dir);
  } catch (err) {
    if (err && err.code === 'ENOENT') return { ok: true, lines: [] };
    return { ok: false, dir, code: (err && err.code) || 'error' };
  }
  const lines = readLines(deps.laneHome, { from: dayOf(now - RETENTION_DAYS * DAY_MS), to: dayOf(now) });
  return { ok: true, lines };
}

function run(argv, deps = {}) {
  const env = deps.env || process.env;
  const d = {
    stdout: (t) => process.stdout.write(t),
    stderr: (t) => process.stderr.write(t),
    now: () => Date.now(),
    readdir: fs.readdirSync,
    ...deps,
    env,
  };
  d.laneHome = deps.laneHome || defaultLaneHome(env, os.homedir());
  const args = parseArgs(argv);
  if (!args.ok) {
    d.stderr(USAGE + '\n');
    return 2;
  }
  if (args.help) {
    d.stdout(USAGE + '\n');
    return 0;
  }
  const lane = readLane(d);
  if (!lane.ok) {
    d.stderr(`lane-readout: cannot read ${lane.dir} (${lane.code})\n`);
    return 1;
  }
  const ph = phases(lane.lines.filter((l) => l.event === 'run'));
  if (!ph.recordingStart) {
    d.stdout(args.coverage
      ? "no recording yet: the lane's log has no recording day.\n"
      : `no verdict: 0 of ${DAYS_NEEDED} recording days count.\n`);
    return 3;
  }
  return 0;
}

module.exports = { run, parseArgs, phases, readLane, dayOf, median, USAGE };

if (require.main === module) process.exitCode = run(process.argv.slice(2));
