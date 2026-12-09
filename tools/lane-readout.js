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

const { repositoryOf, tableFile } = require('../plugin/bin/lib/lane/paths');
const { commandsOf } = require('../plugin/bin/lib/lane/names');
const { NOT_HEAVY_DAYS } = require('../plugin/bin/lib/lane/table');

const MATCH_WINDOW_MS = 2000;
const LONG_CALL_MS = 30000;
const contexts = new WeakMap();

// A call's command names and repository. A cwd that no longer exists (a reaped worktree) takes its
// repository key from the nearest existing ancestor, with worktree null and the cwd as worktree root.
function callContext(call, fsDeps = {}) {
  if (contexts.has(call)) return contexts.get(call);
  const realpath = fsDeps.realpath || fs.realpathSync;
  const cwd = call.cwd;
  let repo = null;
  let worktreeRoot = cwd;
  if (typeof cwd === 'string' && cwd) {
    let gone = false;
    try { realpath(cwd); } catch { gone = true; }
    if (!gone) {
      const r = repositoryOf(cwd);
      if (r) { repo = { key: r.key, worktree: r.worktree }; worktreeRoot = r.worktreeRoot; }
    } else {
      let dir = cwd;
      for (;;) {
        const parent = path.dirname(dir);
        if (parent === dir) break;
        dir = parent;
        let exists = true;
        try { realpath(dir); } catch { exists = false; }
        if (!exists) continue;
        const r = repositoryOf(dir);
        if (r) repo = { key: r.key, worktree: null };
        break;
      }
    }
  }
  let names = [];
  if (typeof call.command === 'string' && typeof cwd === 'string' && cwd) {
    names = commandsOf(call.command, { cwd, worktreeRoot }).map((c) => c.name);
  }
  const ctx = { names, repo };
  contexts.set(call, ctx);
  return ctx;
}

const runNames = (line) => (Array.isArray(line.commands) ? line.commands : [])
  .map((c) => (typeof c === 'string' ? c : c && typeof c === 'object' ? c.name : null))
  .filter((n) => typeof n === 'string');
const sameNames = (a, b) => { const x = [...a].sort(); const y = [...b].sort(); return x.length === y.length && x.every((n, i) => n === y[i]); };

// Joins each call to at most one run line and each run line to at most one call: within 2 s, same
// repository (and worktree when the call's is known); equal command names win over a nearer askedAt.
function matchRuns(calls, runLines, fsDeps) {
  const lines = runLines.filter((l) => l && l.event === 'run' && Number.isFinite(Date.parse(l.askedAt)));
  const used = new Set();
  const out = new Map();
  for (const c of [...calls].sort((a, b) => a.startMs - b.startMs)) {
    const ctx = callContext(c, fsDeps);
    let best = null;
    for (const l of lines) {
      if (used.has(l)) continue;
      const gap = Math.abs(Date.parse(l.askedAt) - c.startMs);
      if (gap > MATCH_WINDOW_MS) continue;
      if (ctx.repo && (l.repositoryKey !== ctx.repo.key || (ctx.repo.worktree !== null && l.worktree !== ctx.repo.worktree))) continue;
      const cand = { l, gap, same: sameNames(ctx.names, runNames(l)) };
      if (!best || (cand.same && !best.same) || (cand.same === best.same && cand.gap < best.gap)) best = cand;
    }
    if (best) { used.add(best.l); out.set(c.id, best.l); }
  }
  return out;
}

function isJudged(row, tMs) {
  if (!row || typeof row !== 'object') return false;
  const at = Date.parse(row.judgedAt);
  if (!Number.isFinite(at) || at > tMs) return false;
  if (row.state === 'heavy') return true;
  return row.state === 'not-heavy' && tMs - at <= NOT_HEAVY_DAYS * DAY_MS;
}

function compareVersions(a, b) {
  const x = String(a).split('.').map(Number);
  const y = String(b).split('.').map(Number);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] || 0) - (y[i] || 0);
    if (d) return d < 0 ? -1 : 1;
  }
  return 0;
}

// The lowest readable version among sessions owning a matched run line; null when none.
function lowestRunVersion(calls, matches, sessions) {
  let low = null;
  for (const c of calls) {
    if (!matches.has(c.id)) continue;
    const s = sessions.get(c.sessionId);
    const v = s && s.version;
    if (v && (low === null || compareVersions(v, low) < 0)) low = v;
  }
  return low;
}

// Rules in order: (a) matched, not measuring -> seen; (b) matched, measuring -> measuring; (c) session on an
// older or unreadable version -> older; (d) every command judged before the call -> seen; (e) measuring.
function place(call, lane) {
  const m = lane.matches.get(call.id);
  if (m) return m.measuring === true ? 'measuring' : 'seen';
  const s = lane.sessions.get(call.sessionId);
  const v = s ? s.version : null;
  if (!v || (lane.minVersion && compareVersions(v, lane.minVersion) < 0)) return 'older';
  const ctx = callContext(call, lane.fsDeps);
  if (ctx.repo && ctx.names.length) {
    const rows = lane.rowsFor(ctx.repo.key);
    if (ctx.names.every((n) => Object.hasOwn(rows, n) && isJudged(rows[n], call.startMs))) return 'seen';
  }
  return 'measuring';
}

// One day's long-call time split three ways; the parts add up to longMs exactly.
function coverageDay(calls, lane) {
  const day = { longMs: 0, seenMs: 0, olderMs: 0, measuringMs: 0, olderSessions: [], measuringNames: new Set(), counts: false };
  const older = new Map();
  for (const c of calls) {
    if (!(c.durMs >= LONG_CALL_MS)) continue;
    day.longMs += c.durMs;
    const where = place(c, lane);
    if (where === 'seen') day.seenMs += c.durMs;
    else if (where === 'older') {
      day.olderMs += c.durMs;
      const s = lane.sessions.get(c.sessionId);
      const name = s ? s.name : String(c.sessionId).slice(0, 8);
      const prev = older.get(c.sessionId);
      older.set(c.sessionId, { name, ms: (prev ? prev.ms : 0) + c.durMs });
    } else {
      day.measuringMs += c.durMs;
      for (const n of callContext(c, lane.fsDeps).names) day.measuringNames.add(n);
    }
  }
  day.olderSessions = [...older.values()].sort((a, b) => b.ms - a.ms || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  day.counts = day.longMs > 0 && day.seenMs * 10 >= day.longMs * 9;
  return day;
}

// rowsFor over the raw table files (not table.js readTable, which rewrites state by today's clock).
function tableRows(home, readFile = fs.readFileSync) {
  const cache = new Map();
  return (key) => {
    if (cache.has(key)) return cache.get(key);
    let rows = {};
    try {
      const t = JSON.parse(readFile(tableFile(home, key), 'utf8'));
      if (t && t.v === 1 && t.rows && typeof t.rows === 'object' && !Array.isArray(t.rows)) rows = t.rows;
    } catch { rows = {}; }
    cache.set(key, rows);
    return rows;
  };
}

// Every day from recording start to yesterday (UTC) -> its coverage; today never counts.
function countDays(lane, calls, today) {
  const ph = lane.phases;
  const perDay = new Map();
  const recordingCounted = [];
  const holdingCounted = [];
  if (!ph.recordingStart) return { perDay, recordingCounted, holdingCounted };
  const byDay = new Map();
  for (const c of calls) byDay.set(c.day, [...(byDay.get(c.day) || []), c]);
  const last = dayOf(Date.parse(today + 'T00:00:00.000Z') - DAY_MS);
  for (let t = Date.parse(ph.recordingStart + 'T00:00:00.000Z'); dayOf(t) <= last; t += DAY_MS) {
    const d = dayOf(t);
    const cov = coverageDay(byDay.get(d) || [], lane);
    perDay.set(d, cov);
    if (!cov.counts) continue;
    if (ph.byDay.get(d) === 'recording') recordingCounted.push(d);
    else if (ph.byDay.get(d) === 'holding') holdingCounted.push(d);
  }
  return { perDay, recordingCounted, holdingCounted };
}

// The counted recording day with the most lane weight asked for (earliest on a tie); null when none has any.
function replayDay(runLines, recordingCounted) {
  const w = new Map(recordingCounted.map((d) => [d, 0]));
  for (const l of runLines) {
    if (!l || l.event !== 'run' || l.measuring || typeof l.weight !== 'number') continue;
    const t = Date.parse(l.askedAt);
    if (Number.isNaN(t) || !w.has(dayOf(t))) continue;
    w.set(dayOf(t), w.get(dayOf(t)) + l.weight);
  }
  let best = null;
  for (const d of [...w.keys()].sort()) if (best === null || w.get(d) > w.get(best)) best = d;
  return best !== null && w.get(best) > 0 ? best : null;
}

const HEADER = 'day         long-call time  seen by the lane  counts';

function renderCoverage({ shown, perDay, minVersion, ph, recordingCounted, holdingCounted, replay }) {
  const out = [HEADER];
  for (const d of shown) {
    const c = perDay.get(d);
    out.push(d.padEnd(10) + ((c.longMs / 3600000).toFixed(1) + ' h').padStart(16)
      + (c.longMs ? Math.floor(c.seenMs * 100 / c.longMs) + '%' : '—').padStart(18) + '  ' + (c.counts ? 'yes' : 'no'));
  }
  if (shown.length) {
    const d = shown[shown.length - 1];
    const c = perDay.get(d);
    const parts = [];
    if (c.longMs) {
      const o = (c.olderMs * 100 / c.longMs).toFixed(1);
      const m = (c.measuringMs * 100 / c.longMs).toFixed(1);
      if (o !== '0.0') parts.push(`${o}% in ${c.olderSessions.length} sessions started before the build (${minVersion || 'unknown build'}): ${c.olderSessions.map((s) => s.name).join(', ')}`);
      if (m !== '0.0') parts.push(`${m}% in commands still being measured (${c.measuringNames.size} names)`);
    }
    out.push(`not seen on ${d.slice(5)}: ${parts.length ? parts.join(' · ') : 'nothing'}`);
  }
  const holding = ph.holdingDays.length > 0;
  const n = holding ? holdingCounted.length : recordingCounted.length;
  let next;
  if (holding) next = `Next: the readout, when ${DAYS_NEEDED} holding days count.`;
  else if (n < DAYS_NEEDED) next = `Next: the replay, when ${DAYS_NEEDED} days count.`;
  else next = `Next: the replay: node tools/lane-replay.js --day ${replay} --pass today`;
  out.push(`${holding ? 'holding' : 'recording'} days counted: ${n} of ${DAYS_NEEDED}. ${next} Decide by ${ph.lastDate} at the latest.`);
  return out;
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
  if (args.coverage) {
    const runLines = lane.lines.filter((l) => l.event === 'run');
    const matches = matchRuns(transcripts.calls, runLines, d);
    const cl = { matches, sessions: transcripts.sessions, rowsFor: tableRows(d.laneHome, d.readFile), fsDeps: d, phases: ph };
    cl.minVersion = lowestRunVersion(transcripts.calls, matches, transcripts.sessions);
    const counted = countDays(cl, transcripts.calls, dayOf(d.now()));
    const shown = args.day ? (counted.perDay.has(args.day) ? [args.day] : []) : [...counted.perDay.keys()];
    d.stdout(renderCoverage({ shown, perDay: counted.perDay, minVersion: cl.minVersion, ph, recordingCounted: counted.recordingCounted,
      holdingCounted: counted.holdingCounted, replay: replayDay(runLines, counted.recordingCounted) || counted.recordingCounted[0] }).join('\n') + '\n');
  }
  return 0;
}

module.exports = { run, parseArgs, phases, readLane, dayOf, median, defaultRoots, readTranscripts, USAGE,
  MATCH_WINDOW_MS, LONG_CALL_MS, callContext, matchRuns, isJudged, compareVersions, lowestRunVersion, place, coverageDay, tableRows, countDays, replayDay, renderCoverage };

if (require.main === module) process.exitCode = run(process.argv.slice(2));
