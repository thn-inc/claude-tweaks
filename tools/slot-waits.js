#!/usr/bin/env node
'use strict';
// tools/slot-waits.js — #5761: reports how long runs waited for the machine-wide test-suite slot, per
// lane, from the wait log plugin/bin/lib/suite-slot.js writes, and replays the quick lane's runs under the
// old rule (quick runs queued with subset runs) to give a before figure beside the logged after figure.
//
//   node tools/slot-waits.js [--dir <slot base>] [--since <ISO time>] [--slots <n>] [--json] [--help]
//
// --dir    the slot base; default `defaultSlotBase(env, tmpdir)` (CT_TEST_SUITE_SLOT_DIR, else
//          `<tmpdir>/ct-test-suite-slots`). The log is `<dir>/waits/<YYYY-MM-DD>.jsonl` (UTC day).
// --since  the window's start; default 7 days before now.
// --slots  the replay's slot count, a positive integer; default the highest `limit` on a subset-lane
//          `queued` line in the window, else 1.
// --json   print the JSON object below instead of text.
//
// Reading. A run is the `queued`, `acquired`, `released` and `unslotted` lines sharing a `pid` and a `queuedAt` (a pid
// alone is reused). Lines are grouped into runs across every day file read, then a run is kept only when
// its `queuedAt` is at or after --since: a run queued before the window is dropped whole, even when its
// later lines sit in a later day file. A day file named for a day before --since's UTC day is not read; a
// file that vanishes between listing and read (ENOENT) is skipped silently; names that are not
// `YYYY-MM-DD.jsonl` are ignored. A line that is not JSON, lacks `event`/`pid`/`queuedAt`, has an
// unparseable `queuedAt`, or is an `acquired` line without a numeric `waitedMs` is skipped and counted in
// `skippedLines`. Fields the tool does not know are ignored. When one run has two lines for the same
// event, the first one read is kept and the later ones are dropped without being counted anywhere.
//
// Counting. A lane's `runs` are its runs with an `acquired` line; median, p90, max and total are over
// their `waitedMs`. A run with an `unslotted` line (a bounded wait gave up and the run started without a
// slot, #6629) is counted in `unslotted`, never as waiting or abandoned, and has no wait figure. A
// `queued` run with no `acquired` or `unslotted` line is `abandoned` when its pid is not alive and
// `waiting` when it is. Percentiles are nearest-rank (`sorted[ceil(p × n) - 1]`, median p = 0.5); an
// empty list gives zeros. `lanes` always holds `full`, `subset` and `quick`, plus any other lane seen.
//
// Replay. Every subset- and quick-lane run with an `acquired` line and a `released` line carrying a
// numeric `heldMs` is served, in `queuedAt` order, through one arrival-order queue of `replaySlots`
// slots: start = max(arrival, earliest free slot), hold = `heldMs`. A quick run's replay wait is its
// before figure; its logged `waitedMs` is its after figure. A subset- or quick-lane run with an `acquired`
// line but no `released` line, or one whose `heldMs` is null, has no hold time: it is left out of the
// replay and counted in `quickReplay.leftOut`.
//
// Output (--json): { since, skippedLines, replaySlots, lanes: { <lane>: { runs, medianMs, p90Ms, maxMs,
// totalMs, abandoned, waiting, unslotted } }, quickReplay: { runs, after: { medianMs, p90Ms, maxMs, totalMs },
// before: { medianMs, p90Ms, maxMs, totalMs, waitsMs }, leftOut, limits } }. Text: one line per lane, the
// quick replay line, the two limit sentences, and the skipped-line count when non-zero; a lane's line ends
// with `, N unslotted` only when N is non-zero.
//
// Exit codes: 0 done; 1 `waits/` (or a day file in it) unreadable for a reason other than absence; 2 a
// usage error (unknown flag or operand, a flag with no value, an unparseable --since, a --slots that is
// not a positive integer). --help / -h prints usage and exits 0.
//
// It starts no child process. Seam: run(argv, deps) returns the exit code; deps holds stdout, stderr,
// isAlive, now, env, tmpdir, readdir and readFile. readLog and summarize are pure exports.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { isPidAlive, defaultSlotBase, LANE_NAMES, WAIT_LOG_DAY_FILE } = require('../plugin/bin/lib/suite-slot');

const USAGE = 'usage: node tools/slot-waits.js [--dir <slot base>] [--since <ISO time>] [--slots <n>] [--json] [--help]';
const DAY_MS = 86400000;
const POSITIVE_INT = /^[1-9]\d*$/;
const REPLAY_LANES = new Set(['subset', 'quick']);
const EVENTS = new Set(['queued', 'acquired', 'released', 'unslotted']);
const LIMITS = Object.freeze([
  'Runs from checkouts or plugin builds without the wait log are missing, and runs still holding a slot (no `released` line) are left out of the replay and counted in left out, so the before figure is a lower bound.',
  'The replay keeps each run\'s logged arrival time and hold time; it estimates the old rule on the same workload and is not a rerun.',
]);

// The parsed line when it can belong to a run, else null.
function parseLine(text) {
  let obj;
  try {
    obj = JSON.parse(text);
  } catch (_) {
    return null;
  }
  if (!obj || typeof obj !== 'object' || typeof obj.event !== 'string' || obj.pid === undefined || obj.pid === null) return null;
  if (typeof obj.queuedAt !== 'string' || Number.isNaN(Date.parse(obj.queuedAt))) return null;
  if (obj.event === 'acquired' && !Number.isFinite(obj.waitedMs)) return null;
  return obj;
}

// Reads `waitsDir`'s day files into runs `{ pid, queuedAt, arrivalMs, queued, acquired, released, unslotted }`
// (each event's line, or null), keeping only runs queued at or after `since` (ms). Throws the readdir or
// read error for anything but ENOENT.
function readLog(waitsDir, { since, readdir = fs.readdirSync, readFile = fs.readFileSync }) {
  let names;
  try {
    names = readdir(waitsDir);
  } catch (err) {
    if (err && err.code === 'ENOENT') return { runs: [], skippedLines: 0 };
    throw err;
  }
  const sinceDay = new Date(since).toISOString().slice(0, 10);
  const byKey = new Map();
  let skippedLines = 0;
  for (const name of [...names].sort()) {
    if (!WAIT_LOG_DAY_FILE.test(name) || name.slice(0, 10) < sinceDay) continue;
    let text;
    try {
      text = readFile(path.join(waitsDir, name), 'utf8');
    } catch (err) {
      if (err && err.code === 'ENOENT') continue;
      throw err;
    }
    for (const raw of String(text).split(/\r?\n/)) {
      if (raw.trim() === '') continue;
      const entry = parseLine(raw);
      if (!entry) {
        skippedLines += 1;
        continue;
      }
      const key = `${entry.pid}\u0000${entry.queuedAt}`;
      let runEntry = byKey.get(key);
      if (!runEntry) {
        runEntry = { pid: entry.pid, queuedAt: entry.queuedAt, arrivalMs: Date.parse(entry.queuedAt), queued: null, acquired: null, released: null, unslotted: null };
        byKey.set(key, runEntry);
      }
      if (EVENTS.has(entry.event) && runEntry[entry.event] === null) runEntry[entry.event] = entry;
    }
  }
  const runs = [...byKey.values()].filter((r) => r.arrivalMs >= since);
  return { runs, skippedLines };
}

// Nearest-rank figures over `values`; zeros for an empty list.
function figures(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const n = sorted.length;
  const rank = (p) => (n === 0 ? 0 : sorted[Math.ceil(p * n) - 1]);
  return { medianMs: rank(0.5), p90Ms: rank(0.9), maxMs: n === 0 ? 0 : sorted[n - 1], totalMs: sorted.reduce((a, b) => a + b, 0) };
}

function laneOf(r) {
  const first = r.queued || r.acquired || r.released || r.unslotted;
  const lane = first ? first.lane : null;
  return typeof lane === 'string' ? lane : 'unknown';
}

// The report object for `runs` (readLog's), per the header's counting and replay rules.
function summarize(runs, { slots = null, isAlive = isPidAlive, since, skippedLines = 0 }) {
  const replaySlots = slots ?? runs.reduce(
    (max, r) => (r.queued && r.queued.lane === 'subset' && POSITIVE_INT.test(String(r.queued.limit)) ? Math.max(max, r.queued.limit) : max),
    1,
  );
  const lanes = {};
  const waitsByLane = {};
  for (const lane of LANE_NAMES) waitsByLane[lane] = [];
  const counts = {};
  const bump = (lane, field) => {
    counts[lane] = counts[lane] || { abandoned: 0, waiting: 0, unslotted: 0 };
    counts[lane][field] += 1;
  };
  const replayable = [];
  let leftOut = 0;
  for (const r of runs) {
    const lane = laneOf(r);
    if (!waitsByLane[lane]) waitsByLane[lane] = [];
    if (r.acquired) {
      waitsByLane[lane].push(r.acquired.waitedMs);
      if (REPLAY_LANES.has(lane)) {
        if (r.released && Number.isFinite(r.released.heldMs)) replayable.push({ lane, run: r });
        else leftOut += 1;
      }
    } else if (r.unslotted) {
      bump(lane, 'unslotted');
    } else if (r.queued) {
      bump(lane, isAlive(r.pid) ? 'waiting' : 'abandoned');
    }
  }
  for (const [lane, waits] of Object.entries(waitsByLane)) {
    const c = counts[lane] || { abandoned: 0, waiting: 0, unslotted: 0 };
    lanes[lane] = {
      runs: waits.length, ...figures(waits), abandoned: c.abandoned, waiting: c.waiting, unslotted: c.unslotted,
    };
  }

  replayable.sort((a, b) => a.run.arrivalMs - b.run.arrivalMs);
  // A replay of n runs never uses more than n slots, so a huge --slots or logged limit allocates no more.
  const free = new Array(Math.min(replaySlots, replayable.length)).fill(-Infinity);
  const before = [];
  const after = [];
  for (const { lane, run: r } of replayable) {
    let slot = 0;
    for (let i = 1; i < free.length; i += 1) if (free[i] < free[slot]) slot = i;
    const start = Math.max(r.arrivalMs, free[slot]);
    free[slot] = start + r.released.heldMs;
    if (lane === 'quick') {
      before.push(start - r.arrivalMs);
      after.push(r.acquired.waitedMs);
    }
  }
  return {
    since: new Date(since).toISOString(),
    skippedLines,
    replaySlots,
    lanes,
    quickReplay: {
      runs: before.length,
      after: figures(after),
      before: { ...figures(before), waitsMs: before },
      leftOut,
      limits: [...LIMITS],
    },
  };
}

const secs = (ms) => `${(ms / 1000).toFixed(1)}s`;

function renderText(report) {
  const out = [];
  for (const [lane, l] of Object.entries(report.lanes)) {
    out.push(`${lane}: ${l.runs} runs, wait median ${secs(l.medianMs)}, p90 ${secs(l.p90Ms)}, max ${secs(l.maxMs)}, total ${secs(l.totalMs)}, ${l.abandoned} abandoned, ${l.waiting} waiting${l.unslotted > 0 ? `, ${l.unslotted} unslotted` : ''}`);
  }
  const q = report.quickReplay;
  out.push(`quick replay (${report.replaySlots} slot(s)): ${q.runs} runs — after median ${secs(q.after.medianMs)}, p90 ${secs(q.after.p90Ms)}, max ${secs(q.after.maxMs)}; before median ${secs(q.before.medianMs)}, p90 ${secs(q.before.p90Ms)}, max ${secs(q.before.maxMs)}; total ${secs(q.after.totalMs)} → ${secs(q.before.totalMs)}; ${q.leftOut} left out`);
  out.push(...q.limits);
  if (report.skippedLines > 0) out.push(`${report.skippedLines} unreadable line(s) skipped`);
  return out.join('\n') + '\n';
}

// The parsed flags, or a string naming the usage error.
function parseArgs(argv) {
  const opts = { dir: null, since: null, slots: null, json: false, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') opts.help = true;
    else if (arg === '--json') opts.json = true;
    else if (arg === '--dir' || arg === '--since' || arg === '--slots') {
      const value = argv[i + 1];
      if (value === undefined) return `${arg} needs a value`;
      i += 1;
      if (arg === '--dir') opts.dir = value;
      else if (arg === '--since') {
        const ms = Date.parse(value);
        if (Number.isNaN(ms)) return `--since is not a time: ${value}`;
        opts.since = ms;
      } else {
        if (!POSITIVE_INT.test(value)) return `--slots must be a positive integer: ${value}`;
        opts.slots = Number(value);
      }
    } else return `unknown argument: ${arg}`;
  }
  return opts;
}

function run(argv, deps = {}) {
  const {
    stdout, stderr, isAlive = isPidAlive, now = Date.now, env = process.env, tmpdir = os.tmpdir(),
    readdir = fs.readdirSync, readFile = fs.readFileSync,
  } = deps;
  const opts = parseArgs(argv);
  if (typeof opts === 'string') {
    stderr(`slot-waits.js: ${opts}\n${USAGE}\n`);
    return 2;
  }
  if (opts.help) {
    stdout(`${USAGE}\n`);
    return 0;
  }
  const since = opts.since ?? now() - 7 * DAY_MS;
  const waitsDir = path.join(opts.dir ?? defaultSlotBase(env, tmpdir), 'waits');
  let log;
  try {
    log = readLog(waitsDir, { since, readdir, readFile });
  } catch (err) {
    stderr(`slot-waits.js: cannot read ${waitsDir} (${(err && err.code) || (err && err.message)})\n`);
    return 1;
  }
  const report = summarize(log.runs, { slots: opts.slots, isAlive, since, skippedLines: log.skippedLines });
  stdout(opts.json ? `${JSON.stringify(report, null, 2)}\n` : renderText(report));
  return 0;
}

module.exports = { run, readLog, summarize };

if (require.main === module) process.exitCode = run(process.argv.slice(2), { stdout: (t) => process.stdout.write(t), stderr: (t) => process.stderr.write(t) });
