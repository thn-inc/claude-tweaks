#!/usr/bin/env node
'use strict';
// tools/lane-readout.js — #6865: measures the machine lane experiment (maintainer-side, not shipped).
//
//   node tools/lane-readout.js [--coverage [--day <YYYY-MM-DD>]] [--by-command] [--projects-dir <dir>]... [--help]
//
// --coverage      report which days count; --day <YYYY-MM-DD> prints that one day's row (a usage error without
//                 --coverage; a day outside recording start to yesterday prints
//                 "lane-readout: <day> is outside recording start (<start>) to yesterday; no row." on stderr, exit 0).
// --by-command    add the per-command medians to the verdict form.
// --projects-dir  a transcript root, repeatable. Default roots: $CLAUDE_CONFIG_DIR/projects (when set),
//                 ~/.claude/projects and every ~/.claude-accounts/<name>/projects, de-duplicated by realpath; a
//                 symlinked project or account folder is followed. A --projects-dir that does not exist prints
//                 "lane-readout: <dir> does not exist; nothing read from it." on stderr; an absent default root is
//                 skipped silently.
//
// Days are UTC everywhere: a run line's day is that of its askedAt; a cost, outside-load or claim-held line's, of
// its at; a transcript call's, of its tool_use line's timestamp. A line whose time field does not parse is skipped.
// Medians are nearest-rank. Every count covers recording start to yesterday only; today never counts.
//
// Definitions (spec #6865, Acceptance Criteria 2-15):
//   Phases (AC 2): a UTC day is a recording day when every run line of that day says "mode":"recording", a holding
//     day when every one says "holding"; a switch day (both) or a day with no run line is neither. Recording starts
//     on the first recording day; the last date is that day plus 30 days.
//   Coverage denominator (AC 3): a day's long-call time is the sum of the durations (tool_result timestamp minus
//     tool_use timestamp) of transcript Bash calls of 30 s or more whose tool_use falls on that day, each tool_use id
//     counted once across all roots. A transcript file last written before recording start's UTC midnight is not
//     read, and calls and minutes outside recording start to yesterday are dropped.
//   Joining (AC 4): a run line matches a call when its askedAt is within 2 s of the tool_use timestamp and, when
//     the call's cwd resolves to a repository, its repositoryKey and worktree equal the call's; equal command names
//     win, then the nearest askedAt; each run line matches at most one call. A reaped cwd takes its repository from
//     the nearest existing ancestor, with the worktree not compared.
//   Seen (AC 4): each long call is placed by the first rule that applies: (a) a matched run line without the
//     measuring mark: seen; (b) a matched run line with "measuring":true: not seen, a command still being
//     measured; (c) the session is on an older build — its version is lower than the lowest version among sessions
//     owning a matched run line, or cannot be read: not seen, a session started before the build; (d) every command
//     of the call was judged before its tool_use timestamp: seen; (e) otherwise not seen, a command still being
//     measured (an unknown command included). A command counts as judged at time t when its table row's state is
//     heavy with judgedAt at or before t, or not-heavy with judgedAt at or before t and no more than 7 days before t.
//     Table rows are read raw from tableFile(home, repositoryKey); an unparseable table or v other than 1 has no rows.
//   Version: a session's version is the first claude-tweaks/<x.y.z>/ path across the session's files that are
//     read, top-level files before subagent files; a subagent's calls take their session's version.
//   Counted day (AC 5): a day counts when its seen time is 90% or more of its long-call time (a day with none does
//     not count). Seen + before-the-build + still-measured time = long-call time, exactly.
//   Next step (AC 6): "recording days counted: <n> of 7." (holding once a holding day exists), then "Next: the
//     replay, when 7 days count." below 7 recording days; "Next: the replay: node tools/lane-replay.js --day <D>
//     --pass today" at 7, D the counted recording day with the most weight asked for (sum of weight over its run
//     lines without the measuring mark, by askedAt's day; earliest on a tie); "Next: the readout, when 7 holding
//     days count." during holding; always "Decide by <last date> at the latest."
//   No verdict (AC 7, exit 3): "no verdict: <n> of 7 recording days count." below 7 counted recording days;
//     "no verdict: <n> of 7 holding days count." below 7 counted holding days; "no verdict: no 5-minute window with
//     10 or more runs in flight in the <phase> phase." with no qualifying window in a phase; "no verdict: every run
//     line in the <phase> phase's qualifying windows holds a command whose run cost changed." when the cost-change
//     exclusion leaves a phase no pooled figure.
//   First condition (AC 8): over counted days' run lines with "ended":"done" and no measuring mark, a run line's
//     time to verdict is waitedMs + wallMs and its in-flight interval [askedAt + waitedMs, + wallMs] (closed). A
//     5-minute UTC window qualifies when at some instant in it 10 or more in-flight intervals of the same phase
//     overlap (per run line, never per command; an interval straddling an edge counts at the instants it covers
//     inside). A run line belongs to the window holding its askedAt, so only windows holding some run line's askedAt
//     are evaluated. The pooled median over run lines asked in qualifying windows leaves out every run line holding
//     a cost-changed command (on a shrunk line, whose perCommand was dropped and commands cut, a name also matches
//     when one is a prefix of the other); "lower: yes" when holding is strictly lower.
//   Second condition (AC 9): run lines with "asker":"subagent" whose waitedMs + wallMs exceeds 300,000 per 100
//     heavy runs (the phase's run lines on counted days, ended done, no measuring mark), to one decimal;
//     "not higher: yes" when holding is at most recording.
//   Equal demand (AC 10): 5-minute windows grouped by heavy runs asked in them (under 20, 20 to 39, 40 and over),
//     the median time to verdict per group and phase; --by-command adds per-command medians. Neither is a condition.
//   Cost change (AC 11): a command whose holding median cpuMs (perCommand, over run lines on counted days ended
//     done, measuring lines included) differs from its recording median by more than 20% of it, with at least 3
//     figures in each phase, is listed under "releases that changed run cost between the phases:" ("none" when empty).
//   Cross-checks (AC 12): short calls, live (median duration of transcript Bash calls under 30 s with no run line);
//     fleet steps per minute at 30+ busy actors (tool calls per UTC minute, median over minutes in which 30 or more
//     transcript files have a line); started without room (run lines with startedWithoutRoom: true, holding only);
//     main-session calls over 5 min (run lines with "asker":"main", measuring or not, whatever their end, whose
//     waitedMs + wallMs exceeds 300,000); minutes per day the lane was congested (UTC minutes whose time-averaged
//     weight of non-measuring run lines over [askedAt, askedAt + waitedMs + wallMs] exceeds the core count; median
//     over counted days); cores busy outside the lane while congested (median coresBusyOutside of outside-load lines
//     in congested minutes); suites that failed (AC 13); claims held by queue pull (holding only: count, median
//     waitedMs, how many reached 180,000 ms).
//   Suites alongside (AC 13): per repository seen in the log, cost lines of tool test-run or verify, event run, on
//     counted days, with a numeric exitCode and wallMs; interval [at - wallMs, at]; alongside when another counted
//     line of the same repository from a different worktree overlaps it; failed means exitCode not 0. A recording
//     start before the oldest kept cost day adds "suites alongside: cost lines before <date> are no longer kept
//     (<k> of <n> counted recording days)".
//   Not-heavy commands (AC 14): the three commands judged not heavy with the most transcript Bash call time on
//     counted days (a call's whole duration to each of its names, 0 ms left out), in hours, "(starts Docker)" where
//     the row says so.
//   Verdict line (AC 15): both conditions met: "verdict: holding is faster above the knee and no more subagent
//     calls crossed 5 minutes. This script changes nothing. ..."; else "verdict: holding is not kept (<first failed
//     condition>). To switch it off: ct-lane mode recording".
//
// Output: --coverage prints "day  long-call time  seen by the lane  counts" rows, the "not seen on <MM-DD>: ..."
// line for the last day shown and the days-counted line. The verdict form prints the phase table, the two
// conditions, the equal-demand table (and per-command table with --by-command), the cross-checks, the largest
// not-heavy commands, the cost-change line and the verdict line. With no recording day, --coverage prints
// "no recording yet: the lane's log has no recording day." and the verdict form "no verdict: 0 of 7 recording days
// count."; neither reads a transcript.
//
// Known limit: REPL-mode sessions run shell commands as REPL calls, not Bash tool calls, so virtual Bash lines
// (isVirtual) are skipped and REPL-mode sessions are outside coverage.
//
// Exit codes: 0 rendered; 1 the lane's log or a transcript root unreadable for a reason other than absence;
// 2 usage error; 3 no verdict, or --coverage with no recording day.
//
// Seam: run(argv, deps) returns the exit code; deps holds stdout, stderr, now, env, home, cores, laneHome, readdir,
// readFile, realpath, stat and readCostLines. Writes nothing.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { laneHome: defaultLaneHome, logDir, repositoryOf, tableFile, machine } = require('../plugin/bin/lib/lane/paths');
const { readLines, RETENTION_DAYS } = require('../plugin/bin/lib/lane/log');
const { commandsOf } = require('../plugin/bin/lib/lane/names');
const { NOT_HEAVY_DAYS } = require('../plugin/bin/lib/lane/table');
const costLog = require('../plugin/bin/lib/test-cost/log');

const USAGE = 'usage: node tools/lane-readout.js [--coverage [--day <YYYY-MM-DD>]] [--by-command] [--projects-dir <dir>]... [--help]';
const DAY_MS = 86400000;
const DAYS_NEEDED = 7;
const WINDOW_DAYS = 30;

const dayOf = (ms) => new Date(ms).toISOString().slice(0, 10);

// Ascending string order for sort callbacks.
const compareText = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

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
    if (a === '--help') out.help = true;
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
    let mode = null;
    if (set.size === 1 && set.has('recording')) mode = 'recording';
    else if (set.size === 1 && set.has('holding')) mode = 'holding';
    byDay.set(day, mode);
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
  let names;
  try {
    names = deps.readdir(dir);
  } catch (err) {
    if (err && err.code === 'ENOENT') return { ok: true, lines: [] };
    return { ok: false, dir, code: (err && err.code) || 'error' };
  }
  const from = dayOf(now - RETENTION_DAYS * DAY_MS);
  const to = dayOf(now);
  // readLines skips a day file it cannot read, and AC 18 makes an unreadable log exit 1: open each day file of the
  // window first (one removed in between is absence, not an error), then parse through readLines.
  const readFile = deps.readFile || fs.readFileSync;
  for (const name of names) {
    const m = /^(\d{4}-\d{2}-\d{2})\.jsonl$/.exec(String(name));
    if (!m || m[1] < from || m[1] > to) continue;
    const file = path.join(dir, String(name));
    try {
      readFile(file, 'utf8');
    } catch (err) {
      if (err && err.code === 'ENOENT') continue;
      return { ok: false, dir: file, code: (err && err.code) || 'error' };
    }
  }
  return { ok: true, lines: readLines(deps.laneHome, { from, to }) };
}

const MINUTE_MS = 60000;
const VERSION_RE = /claude-tweaks\/(\d+\.\d+\.\d+)\//;

// A directory entry that is a directory, or a symlink to one (followed with stat, as tools/wait-polls.js does).
function isDir(e, p, stat) {
  if (typeof e.isDirectory === 'function' && e.isDirectory()) return true;
  if (typeof e.isSymbolicLink !== 'function' || !e.isSymbolicLink()) return false;
  try {
    return stat(p).isDirectory();
  } catch {
    return false;
  }
}

// Transcript roots: $CLAUDE_CONFIG_DIR/projects when set, <home>/.claude/projects, and every
// <home>/.claude-accounts/<name>/projects; the reader de-duplicates them by realpath. A root that does not exist
// is the reader's concern.
function defaultRoots({ env, home, readdir, stat = fs.statSync }) {
  const roots = [];
  if (env && env.CLAUDE_CONFIG_DIR) roots.push(path.join(env.CLAUDE_CONFIG_DIR, 'projects'));
  roots.push(path.join(home, '.claude', 'projects'));
  const accounts = path.join(home, '.claude-accounts');
  let names = [];
  try {
    names = readdir(accounts, { withFileTypes: true });
  } catch {
    names = [];
  }
  for (const n of names) {
    const name = typeof n === 'string' ? n : n.name;
    if (typeof n !== 'string' && !isDir(n, path.join(accounts, name), stat)) continue;
    roots.push(path.join(accounts, name, 'projects'));
  }
  return roots;
}

// Lists a directory; ENOENT (vanished) is { gone: true }, any other error is { fail: code }.
function listDir(deps, dir) {
  try {
    return { entries: deps.readdir(dir, { withFileTypes: true }).sort((a, b) => compareText(a.name, b.name)) };
  } catch (err) {
    if (err && err.code === 'ENOENT') return { gone: true };
    return { fail: (err && err.code) || 'error' };
  }
}

function transcriptFiles(roots, deps, explicit) {
  const stat = deps.stat || fs.statSync;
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
      if (!isDir(slug, path.join(real, slug.name), stat)) continue;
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
        if (!isDir(it, p, stat)) {
          if (it.name.endsWith('.jsonl')) top.push(p);
          continue;
        }
        const subs = listDir(deps, path.join(p, 'subagents'));
        if (subs.fail) return { ok: false, path: path.join(p, 'subagents'), code: subs.fail };
        if (subs.gone) continue;
        for (const s of subs.entries) if (!isDir(s, path.join(p, 'subagents', s.name), stat) && s.name.endsWith('.jsonl')) sub.push(path.join(p, 'subagents', s.name));
      }
    }
  }
  return { ok: true, files: [...top.sort(), ...sub.sort()] };
}

// Reads every transcript under the roots (top-level files before subagent files). A Bash tool_use is a call
// when it has a tool_result; isVirtual lines contribute nothing; a tool_use counts once by id across roots.
// With from (ms), a file last written before from is not read; calls and minutes outside [from, to) are dropped.
function readTranscripts(roots, deps, { explicit = false, from, to } = {}) {
  const walked = transcriptFiles(roots, deps, explicit);
  if (!walked.ok) return walked;
  const stat = deps.stat || fs.statSync;
  const inWindow = (t) => (from === undefined || t >= from) && (to === undefined || t < to);
  const uses = new Map();
  const results = new Map();
  const sessions = new Map();
  const minutes = new Map();
  const countedIds = new Set();
  for (const file of walked.files) {
    let text;
    try {
      if (from !== undefined && stat(file).mtimeMs < from) continue;
      text = deps.readFile(file, 'utf8');
    } catch (err) {
      if (err && err.code === 'ENOENT') continue;
      return { ok: false, path: file, code: (err && err.code) || 'error' };
    }
    const fileSession = path.basename(file, '.jsonl');
    const version = (VERSION_RE.exec(text) || [])[1] || null;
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
      const inside = minute !== null && inWindow(ts);
      if (inside) {
        let m = minutes.get(minute);
        if (!m) {
          m = { tools: 0, files: new Set() };
          minutes.set(minute, m);
        }
        m.files.add(file);
      }
      const content = line.message && Array.isArray(line.message.content) ? line.message.content : [];
      for (const block of content) {
        if (!block || typeof block !== 'object') continue;
        if (block.type === 'tool_use' && typeof block.id === 'string') {
          if (!inside || countedIds.has(block.id)) continue;
          countedIds.add(block.id);
          minutes.get(minute).tools += 1;
          if (block.name === 'Bash') {
            uses.set(block.id, { id: block.id, sessionId, cwd: line.cwd || null, command: block.input && block.input.command, startMs: ts });
          }
        } else if (block.type === 'tool_result' && typeof block.tool_use_id === 'string' && minute !== null && (from === undefined || ts >= from)
          && !results.has(block.tool_use_id)) {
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

const MATCH_WINDOW_MS = 2000;
const LONG_CALL_MS = 30000;
// fsDeps -> (call -> context): a context is cached per fsDeps, so a different fsDeps never reads another's.
const NO_DEPS = {};
const contexts = new WeakMap();

// A call's command names and repository. A cwd that no longer exists (a reaped worktree) takes its
// repository key from the nearest existing ancestor, with worktree null and the cwd as worktree root.
function callContext(call, fsDeps = NO_DEPS) {
  let byCall = contexts.get(fsDeps);
  if (!byCall) {
    byCall = new WeakMap();
    contexts.set(fsDeps, byCall);
  }
  if (byCall.has(call)) return byCall.get(call);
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
  byCall.set(call, ctx);
  return ctx;
}

const runNames = (line) => (Array.isArray(line.commands) ? line.commands : [])
  .map((c) => (typeof c === 'string' ? c : c && typeof c === 'object' ? c.name : null))
  .filter((n) => typeof n === 'string');
const sameNames = (a, b) => { const x = [...a].sort(); const y = [...b].sort(); return x.length === y.length && x.every((n, i) => n === y[i]); };

// Joins each call to at most one run line and each run line to at most one call: within 2 s, same
// repository (and worktree when the call's is known); equal command names win over a nearer askedAt.
// Run lines are sorted by askedAt once and each call binary-searches its ±2 s window.
function matchRuns(calls, runLines, fsDeps) {
  const lines = [];
  for (const l of runLines) {
    if (!l || l.event !== 'run') continue;
    const t = Date.parse(l.askedAt);
    if (Number.isFinite(t)) lines.push({ l, t, names: null, used: false });
  }
  lines.sort((a, b) => a.t - b.t);
  const out = new Map();
  for (const c of [...calls].sort((a, b) => a.startMs - b.startMs)) {
    let lo = 0;
    let hi = lines.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (lines[mid].t < c.startMs - MATCH_WINDOW_MS) lo = mid + 1;
      else hi = mid;
    }
    let ctx = null;
    let best = null;
    for (let i = lo; i < lines.length && lines[i].t <= c.startMs + MATCH_WINDOW_MS; i++) {
      const e = lines[i];
      if (e.used) continue;
      if (!ctx) ctx = callContext(c, fsDeps);
      const l = e.l;
      if (ctx.repo && (l.repositoryKey !== ctx.repo.key || (ctx.repo.worktree !== null && l.worktree !== ctx.repo.worktree))) continue;
      if (e.names === null) e.names = runNames(l);
      const cand = { e, gap: Math.abs(e.t - c.startMs), same: sameNames(ctx.names, e.names) };
      if (!best || (cand.same && !best.same) || (cand.same === best.same && cand.gap < best.gap)) best = cand;
    }
    if (best) { best.e.used = true; out.set(c.id, best.e.l); }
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
  day.olderSessions = [...older.values()].sort((a, b) => b.ms - a.ms || compareText(a.name, b.name));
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
  for (const c of calls) {
    let list = byDay.get(c.day);
    if (!list) {
      list = [];
      byDay.set(c.day, list);
    }
    list.push(c);
  }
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

// The counted recording day with the most lane weight asked for (earliest on a tie, an all-zero tie included);
// null only with no counted recording day.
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
  return best;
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

// --- the verdict (AC 7-11, 15) ---
const WINDOW_MS = 300000;
const OVER_MS = 300000;
const QUALIFY_IN_FLIGHT = 10;
const COST_CHANGE = 0.2;
const MIN_COST_FIGURES = 3;
const num = (v) => typeof v === 'number' && Number.isFinite(v);
const windowOf = (t) => Math.floor(t / WINDOW_MS) * WINDOW_MS;
const askedMs = (l) => Date.parse(l.askedAt);
// A run line's time to verdict (waitedMs + wallMs); null when either is not a number.
const ttv = (l) => (num(l.waitedMs) && num(l.wallMs) ? l.waitedMs + l.wallMs : null);

// Run lines on counted days that ended done (measuring lines kept): the cost-change input (AC 11).
function doneLines(runLines, countedDays) {
  const days = new Set(countedDays);
  return runLines.filter((l) => l && l.event === 'run' && l.ended === 'done' && Number.isFinite(askedMs(l)) && days.has(dayOf(askedMs(l))));
}

// The same without the measuring mark: the heavy runs (AC 9) and every time figure's input.
const heavyLines = (runLines, countedDays) => doneLines(runLines, countedDays).filter((l) => l.measuring !== true);

function cpuFigures(lines) {
  const out = new Map();
  for (const l of lines) {
    for (const c of Array.isArray(l.perCommand) ? l.perCommand : []) {
      if (!c || typeof c.name !== 'string' || !num(c.cpuMs)) continue;
      let list = out.get(c.name);
      if (!list) {
        list = [];
        out.set(c.name, list);
      }
      list.push(c.cpuMs);
    }
  }
  return out;
}

// Commands whose holding median cpuMs differs from the recording median by more than 20% of it (AC 11).
function costChanges(rec, hold) {
  const r = cpuFigures(rec);
  const h = cpuFigures(hold);
  const out = [];
  for (const name of [...r.keys()].sort()) {
    if (!h.has(name) || r.get(name).length < MIN_COST_FIGURES || h.get(name).length < MIN_COST_FIGURES) continue;
    const recordingMs = median(r.get(name));
    const holdingMs = median(h.get(name));
    if (Math.abs(holdingMs - recordingMs) > COST_CHANGE * recordingMs) out.push({ name, recordingMs, holdingMs });
  }
  return out;
}

// Windows (by start) in which at some instant 10 or more closed in-flight intervals [askedAt + waitedMs, + wallMs]
// overlap. Only windows holding some line's askedAt are evaluated (a line belongs to the window of its askedAt, so
// no other window can add to a median). A window's peak is at its start or at a start inside it, and the count in
// flight at instant t is (starts at or before t) - (ends before t), read from one sorted list of starts and ends.
function qualifyingWindows(lines) {
  const starts = [];
  const ends = [];
  const candidates = new Set();
  for (const l of lines) {
    const t = askedMs(l);
    if (!Number.isFinite(t) || ttv(l) === null) continue;
    const s = t + l.waitedMs;
    starts.push(s);
    ends.push(s + l.wallMs);
    candidates.add(windowOf(t));
  }
  starts.sort((a, b) => a - b);
  ends.sort((a, b) => a - b);
  // count of values in a sorted list that are below x (strict) or at most x
  const below = (list, x, orEqual) => {
    let lo = 0;
    let hi = list.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (list[mid] < x || (orEqual && list[mid] === x)) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };
  const inFlight = (t) => below(starts, t, true) - below(ends, t, false);
  const out = new Set();
  for (const w of candidates) {
    let peak = inFlight(w);
    for (let i = below(starts, w, false); i < starts.length && starts[i] < w + WINDOW_MS && peak < QUALIFY_IN_FLIGHT; i++) {
      peak = Math.max(peak, inFlight(starts[i]));
    }
    if (peak >= QUALIFY_IN_FLIGHT) out.add(w);
  }
  return out;
}

// A run line holds an excluded (cost-changed) command when one of its names is excluded; on a shrunk line (perCommand
// dropped, commands cut short by the log's size limit) a name also matches when one is a prefix of the other.
function holdsExcluded(l, excluded) {
  if (!excluded.size) return false;
  const shrunk = !Array.isArray(l.perCommand);
  return runNames(l).some((n) => excluded.has(n) || (shrunk && [...excluded].some((x) => x.startsWith(n) || n.startsWith(x))));
}

function phaseFirst(lines, excluded) {
  const windows = qualifyingWindows(lines);
  const values = lines
    .filter((l) => windows.has(windowOf(askedMs(l))) && !holdsExcluded(l, excluded))
    .map(ttv).filter((v) => v !== null);
  return { ms: median(values), qualifying: windows.size };
}

// AC 8: the pooled median time to verdict over run lines asked in qualifying windows, per phase.
function firstCondition({ recording, holding, excluded = new Set() }) {
  const r = phaseFirst(recording, excluded);
  const h = phaseFirst(holding, excluded);
  return { recordingMs: r.ms, holdingMs: h.ms, qualifying: { recording: r.qualifying, holding: h.qualifying },
    lower: r.ms !== null && h.ms !== null && h.ms < r.ms };
}

function phaseSecond(lines) {
  const over = lines.filter((l) => l.asker === 'subagent' && ttv(l) !== null && ttv(l) > OVER_MS).length;
  return { over, heavy: lines.length, per100: lines.length ? (over * 100) / lines.length : null };
}

// AC 9: subagent calls over 5 minutes per 100 heavy runs.
function secondCondition({ recording, holding }) {
  const r = phaseSecond(recording);
  const h = phaseSecond(holding);
  return { recording: r, holding: h, notHigher: r.per100 !== null && h.per100 !== null && h.per100 <= r.per100 };
}

const DEMAND_GROUPS = [['under 20', 0, 19], ['20 to 39', 20, 39], ['40 and over', 40, Infinity]];

// AC 10: windows grouped by heavy runs asked in them; the median time to verdict per group.
function demandGroups(lines) {
  const byWindow = new Map();
  for (const l of lines) {
    const t = askedMs(l);
    if (!Number.isFinite(t)) continue;
    let list = byWindow.get(windowOf(t));
    if (!list) {
      list = [];
      byWindow.set(windowOf(t), list);
    }
    list.push(l);
  }
  return DEMAND_GROUPS.map(([label, lo, hi]) => {
    const values = [];
    for (const ls of byWindow.values()) if (ls.length >= lo && ls.length <= hi) for (const l of ls) if (ttv(l) !== null) values.push(ttv(l));
    return { label, ms: median(values) };
  });
}

// AC 10: the median time to verdict of the run lines holding each command.
function byCommand(lines) {
  const values = new Map();
  for (const l of lines) for (const n of new Set(runNames(l))) {
    if (!values.has(n)) values.set(n, []);
    if (ttv(l) !== null) values.get(n).push(ttv(l));
  }
  return new Map([...values.keys()].sort().map((n) => [n, median(values.get(n))]));
}

// --- the cross-checks (AC 12-14) ---
const SHORT_CALL_MS = 30000;
const BUSY_ACTORS = 30;
const CLAIM_REACHED_MS = 180000;
const dur = (ms) => (ms === null ? '—' : ms < MINUTE_MS ? Math.round(ms / 1000) + ' s' : Math.round(ms / MINUTE_MS) + ' min');
const phaseOfDay = (counted) => {
  const rec = new Set(counted.recordingCounted);
  const hold = new Set(counted.holdingCounted);
  return (day) => {
    if (rec.has(day)) return 'recording';
    return hold.has(day) ? 'holding' : null;
  };
};

// UTC minutes (their start) in which demand is above capacity: the time-average over the minute of the weight of
// each line over [askedAt, askedAt + waitedMs + wallMs]; a line whose weight, waitedMs or wallMs is not a number adds nothing.
// With a range [from, to) (ms), only minutes inside it are stepped, so a corrupt huge span costs no more than the range.
function congestedMinutes(runLines, capacity, { from = -Infinity, to = Infinity } = {}) {
  const sum = new Map();
  for (const l of runLines) {
    const t = askedMs(l);
    if (!Number.isFinite(t) || ttv(l) === null || !num(l.weight)) continue;
    const e = t + ttv(l);
    const stop = Math.min(e, to);
    for (let m = Math.floor(Math.max(t, from) / MINUTE_MS) * MINUTE_MS; m < stop; m += MINUTE_MS) {
      sum.set(m, (sum.get(m) || 0) + l.weight * (Math.min(e, m + MINUTE_MS) - Math.max(t, m)));
    }
  }
  return new Set([...sum].filter(([, v]) => v > capacity * MINUTE_MS).map(([m]) => m));
}

// AC 13: cost lines (each with a repositoryKey) of tool test-run or verify, event run; a line ran alongside when
// another counted line of the same repository from a different worktree overlaps [at - wallMs, at].
function suitesAlongside(costLines) {
  const counted = [];
  for (const l of costLines) {
    if (!l || (l.tool !== 'test-run' && l.tool !== 'verify') || l.event !== 'run') continue;
    if (!num(l.exitCode) || !num(l.wallMs)) continue;
    const end = Date.parse(l.at);
    if (!Number.isFinite(end)) continue;
    counted.push({ l, end, start: end - l.wallMs });
  }
  const out = { alongside: { failed: 0, n: 0 }, none: { failed: 0, n: 0 }, perRepository: new Map() };
  for (const a of counted) {
    const together = counted.some((b) => b !== a && b.l.repositoryKey === a.l.repositoryKey && b.l.worktree !== a.l.worktree
      && b.start <= a.end && a.start <= b.end);
    const failed = a.l.exitCode !== 0 ? 1 : 0;
    const bucket = together ? out.alongside : out.none;
    bucket.n += 1;
    bucket.failed += failed;
    if (together) {
      const r = out.perRepository.get(a.l.repositoryKey) || { failed: 0, n: 0 };
      r.n += 1;
      r.failed += failed;
      out.perRepository.set(a.l.repositoryKey, r);
    }
  }
  return out;
}

// AC 14: the transcript Bash call time of each command judged not heavy, a call giving its whole duration to
// each of its names; the printed name drops a leading ". · ".
function notHeavyTop(calls, contexts, rowsFor) {
  const by = new Map();
  for (const c of calls) {
    const ctx = contexts(c);
    if (!ctx.repo) continue;
    const rows = rowsFor(ctx.repo.key);
    for (const n of ctx.names) {
      const row = Object.hasOwn(rows, n) ? rows[n] : null;
      if (!row || row.state !== 'not-heavy') continue;
      const name = n.replace(/^\. · /, '');
      const e = by.get(name) || { name, ms: 0, startsDocker: false };
      e.ms += c.durMs;
      if (row.startsDocker === true) e.startsDocker = true;
      by.set(name, e);
    }
  }
  return [...by.values()].filter((e) => e.ms > 0).sort((a, b) => b.ms - a.ms || compareText(a.name, b.name)).slice(0, 3);
}

// The cross-checks block (storyboard labels) and the largest not-heavy commands line.
function crossChecks(ctx) {
  const { runLines, counted, recording, holding } = ctx;
  const calls = ctx.calls || [];
  const fsDeps = ctx.fsDeps || {};
  const rowsFor = ctx.rowsFor || (() => ({}));
  const matches = ctx.matches || new Map();
  const phaseOf = phaseOfDay(counted);
  const days = { recording: counted.recordingCounted, holding: counted.holdingCounted };
  const both = (f) => ({ recording: f('recording'), holding: f('holding') });
  const row = (label, v, flag = '') => condRow(label, v.recording, v.holding, flag).trimEnd();
  const lines = [];

  const short = both((p) => dur2ms(median(calls.filter((c) => phaseOf(c.day) === p && c.durMs < SHORT_CALL_MS && !matches.has(c.id)).map((c) => c.durMs))));
  const fleet = both((p) => {
    const values = [];
    for (const [m, v] of ctx.minutes || new Map()) if (phaseOf(dayOf(m)) === p && v.files.size >= BUSY_ACTORS) values.push(v.tools);
    return median(values) === null ? '—' : String(median(values));
  });
  const noRoom = runLines.filter((l) => l && l.event === 'run' && l.startedWithoutRoom === true && Number.isFinite(askedMs(l)));
  const room = both((p) => (p === 'recording' ? '—' : String(noRoom.filter((l) => phaseOf(dayOf(askedMs(l))) === p).length)));
  const nonMeasuring = runLines.filter((l) => l && l.event === 'run' && l.measuring !== true);
  const main = both((p) => String(runLines.filter((l) => l && l.event === 'run' && l.asker === 'main' && Number.isFinite(askedMs(l)) && phaseOf(dayOf(askedMs(l))) === p
    && ttv(l) !== null && ttv(l) > OVER_MS).length));
  const capacity = machine({ hostname: os.hostname(), cores: ctx.cores || 1 }).capacity;
  // only minutes on counted days can be attributed to a phase
  const countedSorted = [...days.recording, ...days.holding].sort();
  const overAll = countedSorted.length
    ? congestedMinutes(nonMeasuring, capacity, { from: Date.parse(countedSorted[0] + 'T00:00:00.000Z'), to: Date.parse(countedSorted[countedSorted.length - 1] + 'T00:00:00.000Z') + DAY_MS })
    : new Set();
  const minutesOver = both((p) => new Set([...overAll].filter((m) => phaseOf(dayOf(m)) === p)));
  const congested = both((p) => {
    const byDay = new Map();
    for (const m of minutesOver[p]) byDay.set(dayOf(m), (byDay.get(dayOf(m)) || 0) + 1);
    const perDay = days[p].map((d) => byDay.get(d) || 0);
    return median(perDay) === null ? '—' : String(median(perDay));
  });
  const outside = both((p) => {
    const values = (ctx.laneLines || []).filter((l) => l && l.event === 'outside-load' && num(l.coresBusyOutside)
      && Number.isFinite(Date.parse(l.at)) && minutesOver[p].has(Math.floor(Date.parse(l.at) / MINUTE_MS) * MINUTE_MS))
      .map((l) => l.coresBusyOutside);
    return median(values) === null ? '—' : median(values).toFixed(1);
  });
  lines.push('cross-checks'.padEnd(COND_LABEL) + 'recording   holding');
  lines.push(row('short calls, live (sessions with durations)', short));
  lines.push(row('fleet steps per minute at 30+ busy actors', fleet));
  lines.push(row('started without room', room));
  lines.push(row('main-session calls over 5 min', main));
  lines.push(row('minutes per day the lane was congested', congested));
  lines.push(row('cores busy outside the lane while congested, median', outside));

  const names = new Map();
  for (const l of runLines) if (l && l.event === 'run' && typeof l.repositoryKey === 'string' && !names.has(l.repositoryKey)) names.set(l.repositoryKey, l.repository);
  const all = [...counted.recordingCounted, ...counted.holdingCounted].sort();
  const readCost = ctx.readCostLines || costLog.readLines;
  const countedAll = new Set(all);
  const costLines = [];
  if (all.length) {
    for (const key of names.keys()) {
      for (const l of readCost(key, { from: all[0], to: dayOf(ctx.now || Date.now()) })) {
        const t = l && typeof l.at === 'string' ? Date.parse(l.at) : NaN;
        if (Number.isFinite(t) && countedAll.has(dayOf(t))) costLines.push({ ...l, repositoryKey: key });
      }
    }
  }
  const sa = suitesAlongside(costLines);
  const per = [...sa.perRepository].map(([k, v]) => [String(names.get(k) || k), v]).sort((a, b) => compareText(a[0], b[0]));
  lines.push(`  suites that failed: with another suite of the repository alongside ${sa.alongside.failed} of ${sa.alongside.n} · with none alongside ${sa.none.failed} of ${sa.none.n}`
    + (per.length ? `   (${per.map(([n, v]) => `${n} ${v.failed} of ${v.n}`).join(' · ')})` : ''));
  const phs = phases(runLines.filter((l) => l && l.event === 'run'));
  const oldest = dayOf(Date.parse(dayOf(ctx.now || Date.now()) + 'T00:00:00.000Z') - costLog.RETENTION_DAYS * DAY_MS);
  if (phs.recordingStart && phs.recordingStart < oldest) {
    lines.push(`  suites alongside: cost lines before ${oldest} are no longer kept (${counted.recordingCounted.filter((d) => d < oldest).length} of ${counted.recordingCounted.length} counted recording days)`);
  }
  const claims = (ctx.laneLines || []).filter((l) => l && l.event === 'claim-held' && num(l.waitedMs) && Number.isFinite(Date.parse(l.at))
    && phaseOf(dayOf(Date.parse(l.at))) === 'holding');
  lines.push(condRow('claims held by queue pull', '—', String(claims.length),
    claims.length ? `(median ${dur(median(claims.map((l) => l.waitedMs)))}, ${claims.filter((l) => l.waitedMs >= CLAIM_REACHED_MS).length} reached ${dur(CLAIM_REACHED_MS)})` : '').trimEnd());

  const inCounted = calls.filter((c) => countedAll.has(c.day));
  const top = notHeavyTop(inCounted, (c) => callContext(c, fsDeps), rowsFor);
  lines.push('largest not-heavy commands by call time: ' + (top.length
    ? top.map((t) => `${t.name} ${(t.ms / 3600000).toFixed(1)} h${t.startsDocker ? ' (starts Docker)' : ''}`).join(' · ')
    : 'none'));
  return lines;
}
function dur2ms(ms) { return ms === null ? '—' : Math.round(ms) + ' ms'; }

const secs = (ms) => (ms === null ? '—' : Math.round(ms / 1000) + ' s');
const COND_LABEL = 62;
const condRow = (label, r, h, flag) => ('  ' + label).padEnd(COND_LABEL) + r.padStart(9) + h.padStart(10) + '   ' + flag;
const per100 = (v) => (v === null ? '—' : v.toFixed(1));

// The verdict form (AC 7-11, 15): { code, out } from the run lines and the counted days.
function verdictForm({ runLines, counted, byCommand: withCommands = false, lane = {} }) {
  const rc = counted.recordingCounted;
  const hc = counted.holdingCounted;
  if (rc.length < DAYS_NEEDED) return { code: 3, out: [`no verdict: ${rc.length} of ${DAYS_NEEDED} recording days count.`] };
  if (hc.length < DAYS_NEEDED) return { code: 3, out: [`no verdict: ${hc.length} of ${DAYS_NEEDED} holding days count.`] };
  const recording = heavyLines(runLines, rc);
  const holding = heavyLines(runLines, hc);
  const changes = costChanges(doneLines(runLines, rc), doneLines(runLines, hc));
  const first = firstCondition({ recording, holding, excluded: new Set(changes.map((c) => c.name)) });
  for (const phase of ['recording', 'holding']) {
    if (!first.qualifying[phase]) return { code: 3, out: [`no verdict: no 5-minute window with 10 or more runs in flight in the ${phase} phase.`] };
  }
  for (const [phase, ms] of [['recording', first.recordingMs], ['holding', first.holdingMs]]) {
    if (ms === null) return { code: 3, out: [`no verdict: every run line in the ${phase} phase's qualifying windows holds a command whose run cost changed.`] };
  }
  const second = secondCondition({ recording, holding });
  const seenShare = (days) => {
    let long = 0;
    let seen = 0;
    for (const d of days) { const c = counted.perDay && counted.perDay.get(d); if (c) { long += c.longMs; seen += c.seenMs; } }
    return long ? Math.floor((seen * 100) / long) + '%' : '—';
  };
  const out = ['phase       counted days  heavy runs  seen by the lane'];
  for (const [name, days, ls] of [['recording', rc, recording], ['holding', hc, holding]]) {
    out.push(name.padEnd(10) + String(days.length).padStart(14) + ls.length.toLocaleString('en-US').padStart(12) + seenShare(days).padStart(18));
  }
  out.push('', "the verdict's two conditions".padEnd(COND_LABEL) + 'recording   holding',
    condRow('median time to verdict, 5-min windows with 10+ runs in flight', secs(first.recordingMs), secs(first.holdingMs), 'lower: ' + (first.lower ? 'yes' : 'no')),
    condRow('subagent calls over 5 min, per 100 heavy runs', per100(second.recording.per100), per100(second.holding.per100), 'not higher: ' + (second.notHigher ? 'yes' : 'no')));
  const rg = demandGroups(recording);
  const hg = demandGroups(holding);
  out.push('', 'at equal demand (heavy runs asked for per 5 minutes)');
  rg.forEach((g, i) => out.push('  ' + g.label.padEnd(13) + 'recording ' + secs(g.ms) + '   holding ' + secs(hg[i].ms)));
  if (withCommands) {
    const rcm = byCommand(recording);
    const hcm = byCommand(holding);
    const names = [...new Set([...rcm.keys(), ...hcm.keys()])].sort();
    out.push('', 'per command (median time to verdict)');
    const width = Math.max(...names.map((n) => n.length));
    for (const n of names) out.push('  ' + n.padEnd(width) + '   recording ' + secs(rcm.has(n) ? rcm.get(n) : null) + '   holding ' + secs(hcm.has(n) ? hcm.get(n) : null));
  }
  out.push('', ...crossChecks({ ...lane, runLines, counted, recording, holding }));
  out.push('releases that changed run cost between the phases: ' + (changes.length
    ? changes.map((c) => `${c.name} (recording ${c.recordingMs.toLocaleString('en-US')} ms, holding ${c.holdingMs.toLocaleString('en-US')} ms)`).join(' · ')
    : 'none'));
  out.push('');
  if (first.lower && second.notHigher) {
    out.push('verdict: holding is faster above the knee and no more subagent calls crossed 5 minutes. This script changes nothing. Holding stays on here; which mode the plugin ships with is a later record.');
  } else {
    const why = !first.lower ? 'time to verdict is not lower above the knee' : 'more subagent calls crossed 5 minutes';
    out.push(`verdict: holding is not kept (${why}). To switch it off: ct-lane mode recording`);
  }
  return { code: 0, out };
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
    stat: fs.statSync,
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
  const runLines = lane.lines.filter((l) => l && l.event === 'run');
  const ph = phases(runLines);
  if (!ph.recordingStart) {
    d.stdout(args.coverage
      ? "no recording yet: the lane's log has no recording day.\n"
      : `no verdict: 0 of ${DAYS_NEEDED} recording days count.\n`);
    return 3;
  }
  const today = dayOf(d.now());
  const explicit = args.projectsDirs.length > 0;
  const roots = explicit ? args.projectsDirs : defaultRoots({ env: d.env, home: d.home || os.homedir(), readdir: d.readdir, stat: d.stat });
  const transcripts = readTranscripts(roots, d, { explicit, from: Date.parse(ph.recordingStart + 'T00:00:00.000Z'), to: Date.parse(today + 'T00:00:00.000Z') });
  if (!transcripts.ok) {
    d.stderr(`lane-readout: cannot read ${transcripts.path} (${transcripts.code})\n`);
    return 1;
  }
  const matches = matchRuns(transcripts.calls, runLines, d);
  const cl = { matches, sessions: transcripts.sessions, rowsFor: tableRows(d.laneHome, d.readFile), fsDeps: d, phases: ph };
  cl.minVersion = lowestRunVersion(transcripts.calls, matches, transcripts.sessions);
  const counted = countDays(cl, transcripts.calls, today);
  if (args.coverage) {
    if (args.day && !counted.perDay.has(args.day)) {
      d.stderr(`lane-readout: ${args.day} is outside recording start (${ph.recordingStart}) to yesterday; no row.\n`);
    }
    const shown = args.day ? (counted.perDay.has(args.day) ? [args.day] : []) : [...counted.perDay.keys()];
    d.stdout(renderCoverage({ shown, perDay: counted.perDay, minVersion: cl.minVersion, ph, recordingCounted: counted.recordingCounted,
      holdingCounted: counted.holdingCounted, replay: replayDay(runLines, counted.recordingCounted) }).join('\n') + '\n');
    return 0;
  }
  const verdict = verdictForm({ runLines, counted, byCommand: args.byCommand,
    lane: { calls: transcripts.calls, minutes: transcripts.minutes, matches, rowsFor: cl.rowsFor, fsDeps: d, laneLines: lane.lines,
      cores: d.cores || (os.availableParallelism ? os.availableParallelism() : os.cpus().length), readCostLines: d.readCostLines, now: d.now() } });
  d.stdout(verdict.out.join('\n') + '\n');
  return verdict.code;
}

module.exports = { run, parseArgs, phases, readLane, dayOf, median, defaultRoots, readTranscripts, USAGE,
  MATCH_WINDOW_MS, LONG_CALL_MS, callContext, matchRuns, isJudged, compareVersions, lowestRunVersion, place, coverageDay, tableRows, countDays, replayDay, renderCoverage,
  doneLines, heavyLines, congestedMinutes, suitesAlongside, notHeavyTop, costChanges, firstCondition, secondCondition, demandGroups, byCommand, crossChecks, verdictForm };

if (require.main === module) process.exitCode = run(process.argv.slice(2));
