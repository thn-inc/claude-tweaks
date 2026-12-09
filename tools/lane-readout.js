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
const path = require('node:path');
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

const MINUTE_MS = 60000;
const VERSION_RE = /claude-tweaks\/(\d+\.\d+\.\d+)\//;

// Transcript roots: $CLAUDE_CONFIG_DIR/projects when set, else <home>/.claude/projects, plus every
// <home>/.claude-accounts/<name>/projects. A root that does not exist is the reader's concern.
function defaultRoots({ env, home, readdir }) {
  const roots = [env && env.CLAUDE_CONFIG_DIR ? path.join(env.CLAUDE_CONFIG_DIR, 'projects') : path.join(home, '.claude', 'projects')];
  let names = [];
  try {
    names = readdir(path.join(home, '.claude-accounts'), { withFileTypes: true });
  } catch {
    names = [];
  }
  for (const n of names) {
    if (typeof n.isDirectory === 'function' && !n.isDirectory()) continue;
    const name = typeof n === 'string' ? n : n.name;
    roots.push(path.join(home, '.claude-accounts', name, 'projects'));
  }
  return roots;
}

const isDir = (e) => (typeof e.isDirectory === 'function' ? e.isDirectory() : false);

// Lists a directory; ENOENT (vanished) is { gone: true }, any other error is { fail: code }.
function listDir(deps, dir) {
  try {
    return { entries: deps.readdir(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)) };
  } catch (err) {
    if (err && err.code === 'ENOENT') return { gone: true };
    return { fail: (err && err.code) || 'error' };
  }
}

function transcriptFiles(roots, deps, explicit) {
  const top = [];
  const sub = [];
  const seenRoots = new Set();
  const seenSlugs = new Set();
  for (const root of roots) {
    let real;
    try {
      real = deps.realpath(root);
    } catch (err) {
      if (err && (err.code === 'ENOENT' || (!explicit && err.code === 'ENOTDIR'))) {
        if (explicit) deps.stderr(`lane-readout: ${root} does not exist; nothing read from it.\n`);
        continue;
      }
      return { ok: false, path: root, code: (err && err.code) || 'error' };
    }
    if (seenRoots.has(real)) continue;
    seenRoots.add(real);
    const slugs = listDir(deps, real);
    if (slugs.fail) return { ok: false, path: real, code: slugs.fail };
    if (slugs.gone) continue;
    for (const slug of slugs.entries) {
      if (!isDir(slug)) continue;
      let slugReal;
      try {
        slugReal = deps.realpath(path.join(real, slug.name));
      } catch (err) {
        if (err && err.code === 'ENOENT') continue;
        return { ok: false, path: path.join(real, slug.name), code: (err && err.code) || 'error' };
      }
      if (seenSlugs.has(slugReal)) continue;
      seenSlugs.add(slugReal);
      const items = listDir(deps, slugReal);
      if (items.fail) return { ok: false, path: slugReal, code: items.fail };
      if (items.gone) continue;
      for (const it of items.entries) {
        const p = path.join(slugReal, it.name);
        if (!isDir(it)) {
          if (it.name.endsWith('.jsonl')) top.push(p);
          continue;
        }
        const subs = listDir(deps, path.join(p, 'subagents'));
        if (subs.fail) return { ok: false, path: path.join(p, 'subagents'), code: subs.fail };
        if (subs.gone) continue;
        for (const s of subs.entries) if (!isDir(s) && s.name.endsWith('.jsonl')) sub.push(path.join(p, 'subagents', s.name));
      }
    }
  }
  return { ok: true, files: [...top.sort(), ...sub.sort()] };
}

// Reads every transcript under the roots (top-level files before subagent files). A Bash tool_use is a call
// when it has a tool_result; isVirtual lines contribute nothing; a tool_use counts once by id across roots.
function readTranscripts(roots, deps, { explicit = false } = {}) {
  const walked = transcriptFiles(roots, deps, explicit);
  if (!walked.ok) return walked;
  const uses = new Map();
  const results = new Map();
  const sessions = new Map();
  const minutes = new Map();
  const countedIds = new Set();
  for (const file of walked.files) {
    let text;
    try {
      text = deps.readFile(file, 'utf8');
    } catch (err) {
      if (err && err.code === 'ENOENT') continue;
      return { ok: false, path: file, code: (err && err.code) || 'error' };
    }
    const fileSession = path.basename(file, '.jsonl');
    const version = (VERSION_RE.exec(text) || [])[1] || null;
    const touched = new Set();
    for (const raw of text.split('\n')) {
      if (!raw.trim()) continue;
      let line;
      try {
        line = JSON.parse(raw);
      } catch {
        continue;
      }
      if (!line || typeof line !== 'object' || line.isVirtual === true) continue;
      const sessionId = typeof line.sessionId === 'string' ? line.sessionId : fileSession;
      let s = sessions.get(sessionId);
      if (!s) {
        s = { name: sessionId.slice(0, 8), version: null };
        sessions.set(sessionId, s);
      }
      if (s.version === null && version) s.version = version;
      if (typeof line.customTitle === 'string' && line.customTitle) s.name = line.customTitle;
      const ts = Date.parse(line.timestamp);
      const minute = Number.isNaN(ts) ? null : Math.floor(ts / MINUTE_MS) * MINUTE_MS;
      if (minute !== null) {
        let m = minutes.get(minute);
        if (!m) {
          m = { tools: 0, files: new Set() };
          minutes.set(minute, m);
        }
        m.files.add(file);
        touched.add(minute);
      }
      const content = line.message && Array.isArray(line.message.content) ? line.message.content : [];
      for (const block of content) {
        if (!block || typeof block !== 'object') continue;
        if (block.type === 'tool_use' && typeof block.id === 'string') {
          if (countedIds.has(block.id)) continue;
          countedIds.add(block.id);
          if (minute !== null) minutes.get(minute).tools += 1;
          if (block.name === 'Bash' && minute !== null) {
            uses.set(block.id, { id: block.id, sessionId, cwd: line.cwd || null, command: block.input && block.input.command, startMs: ts });
          }
        } else if (block.type === 'tool_result' && typeof block.tool_use_id === 'string' && minute !== null && !results.has(block.tool_use_id)) {
          results.set(block.tool_use_id, ts);
        }
      }
    }
  }
  const calls = [];
  for (const u of uses.values()) {
    if (!results.has(u.id)) continue;
    const endMs = results.get(u.id);
    calls.push({ ...u, endMs, durMs: Math.max(0, endMs - u.startMs), day: dayOf(u.startMs) });
  }
  calls.sort((a, b) => a.startMs - b.startMs);
  return { ok: true, calls, sessions, minutes };
}

function run(argv, deps = {}) {
  const env = deps.env || process.env;
  const d = {
    stdout: (t) => process.stdout.write(t),
    stderr: (t) => process.stderr.write(t),
    now: () => Date.now(),
    readdir: fs.readdirSync,
    readFile: fs.readFileSync,
    realpath: fs.realpathSync,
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
  const explicit = args.projectsDirs.length > 0;
  const roots = explicit ? args.projectsDirs : defaultRoots({ env: d.env, home: d.home || os.homedir(), readdir: d.readdir });
  const transcripts = readTranscripts(roots, d, { explicit });
  if (!transcripts.ok) {
    d.stderr(`lane-readout: cannot read ${transcripts.path} (${transcripts.code})\n`);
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

module.exports = { run, parseArgs, phases, readLane, dayOf, median, defaultRoots, readTranscripts, USAGE };

if (require.main === module) process.exitCode = run(process.argv.slice(2));
