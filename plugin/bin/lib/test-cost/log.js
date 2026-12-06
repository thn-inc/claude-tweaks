'use strict';

// Atomicity assumption: whole lines interleave because each line is one appendFileSync (O_APPEND) of under
// MAX_LINE_BYTES on a local POSIX filesystem; Windows and network filesystems are best effort, so readers
// skip any unparseable line. Cost-log readers also skip lines whose `v` is not 1 and pass unknown events through.

const fs = require('node:fs');
const path = require('node:path');
const { sumCosts } = require('./measure');

const LOG_DIR = 'claude-tweaks-test-costs';
const RETENTION_DAYS = 30;
const MAX_LINE_BYTES = 4096;
const COMMAND_CUT = 300;
const DAY_MS = 86400000;
// The line's own fields; any other key of an entry is an extra and follows exitCode.
const FIXED_KEYS = new Set(['v', 'at', 'worktree', 'tool', 'event', 'check', 'command', 'wallMs', 'cpuUserMs', 'cpuSystemMs', 'processStarts', 'exitCode']);
// Also the day's notice file (notice.js) and its crash-left temp files `notice-<day>.json.tmp-*`.
const DAY_RE = /^(?:(\d{4}-\d{2}-\d{2})\.(?:jsonl|notice)|notice-(\d{4}-\d{2}-\d{2})\.json(?:\.tmp-.+)?)$/;
const JSONL_RE = /^(\d{4}-\d{2}-\d{2})\.jsonl$/;

function dayOf(isoString) {
  return String(isoString).slice(0, 10);
}

function nul(v) {
  return v === undefined ? null : v;
}

function dayMs(day) {
  return Date.parse(`${day}T00:00:00.000Z`);
}

// Age comes from the filename date, never mtime. 30 days old is kept; 31 is deleted.
function pruneOld(dir, todayUtc, fsImpl) {
  const impl = fsImpl || fs;
  let names;
  try {
    names = impl.readdirSync(dir);
  } catch (_) {
    return;
  }
  const today = dayMs(todayUtc);
  for (const name of names) {
    const m = DAY_RE.exec(name);
    if (!m) continue;
    const t = dayMs(m[1] || m[2]);
    if (Number.isNaN(t) || (today - t) / DAY_MS <= RETENTION_DAYS) continue;
    try {
      impl.unlinkSync(path.join(dir, name));
    } catch (_) {
      // ENOENT (a sibling pruned it first) or any other failure: retention is best effort.
    }
  }
}

// The cost-log entry a verify check owes, or null when none: skipped, or CI-answered with no local
// retry attempt. A non-CI check's cost already sums its retries; a CI-answered check's line carries
// the attempts' sum alone. An unavailable or absent cost writes null cpu fields; a timed-out check
// has no exit code.
function runEntryFor(check, extra = null) {
  if (!check || check.skipped) return null;
  const attempts = check.retryAttempts || [];
  if (check.ci && attempts.length === 0) return null;
  const attemptMs = attempts.reduce((n, a) => n + (a.durationMs || 0), 0);
  const cost = check.ci ? sumCosts(attempts.map((a) => a.cost)) : check.cost;
  const usable = cost && !cost.unavailable ? cost : null;
  let exitCode = check.ci ? attempts[attempts.length - 1].exitCode : check.exitCode;
  if (check.timedOut) exitCode = null;
  return {
    tool: 'verify',
    event: 'run',
    check: check.name,
    command: check.command,
    wallMs: check.ci ? attemptMs : (check.durationMs || 0) + attemptMs,
    cpuUserMs: usable ? usable.cpuUserMs : null,
    cpuSystemMs: usable ? usable.cpuSystemMs : null,
    processStarts: usable && usable.processStarts !== undefined ? usable.processStarts : null,
    exitCode,
    ...(usable && usable.perFile ? { perFile: usable.perFile } : {}),
    ...(extra || {}),
  };
}

function appendRunLine(commonDir, entry, opts) {
  try {
    if (commonDir === null || commonDir === undefined) return { written: false, reason: 'no-common-dir' };
    const o = opts || {};
    const impl = o.fsImpl || fs;
    const nowMs = (o.now || Date.now)();
    const at = new Date(nowMs).toISOString();
    const src = entry || {};
    // Every own key of the entry that is not a fixed field rides after exitCode, in the entry's order.
    const extras = {};
    for (const k of Object.keys(src)) if (!FIXED_KEYS.has(k)) extras[k] = src[k];
    const build = (command, dropBulk) => JSON.stringify({
      v: 1,
      at,
      tool: src.tool,
      event: src.event,
      worktree: o.worktree,
      check: nul(src.check),
      command,
      wallMs: nul(src.wallMs),
      cpuUserMs: nul(src.cpuUserMs),
      cpuSystemMs: nul(src.cpuSystemMs),
      processStarts: nul(src.processStarts),
      exitCode: nul(src.exitCode),
      ...extras,
      ...(dropBulk ? { files: undefined, perFile: undefined } : {}),
    }) + '\n';
    const cut = typeof src.command === 'string' ? src.command.slice(0, COMMAND_CUT) : nul(src.command);
    // "Under 4 KB": a line of MAX_LINE_BYTES or more (newline included) is too big.
    // Shrink in two steps: command first, then the bulky files and perFile.
    let line = build(cut, false);
    if (Buffer.byteLength(line) >= MAX_LINE_BYTES) line = build(null, false);
    if (Buffer.byteLength(line) >= MAX_LINE_BYTES) line = build(null, true);
    if (Buffer.byteLength(line) >= MAX_LINE_BYTES) return { written: false, reason: 'oversize' };

    const dir = path.join(commonDir, LOG_DIR);
    const day = dayOf(at);
    const file = path.join(dir, `${day}.jsonl`);
    impl.mkdirSync(dir, { recursive: true });
    let created = false;
    try {
      impl.writeFileSync(file, '', { flag: 'wx' });
      created = true;
    } catch (e) {
      if (!e || e.code !== 'EEXIST') throw e;
    }
    if (created) pruneOld(dir, day, impl);
    impl.appendFileSync(file, line);
    return { written: true };
  } catch (e) {
    return { written: false, reason: (e && e.code) || (e && e.message) || 'error' };
  }
}

function readLines(commonDir, opts) {
  const o = opts || {};
  const impl = o.fsImpl || fs;
  for (const k of ['from', 'to']) {
    if (typeof o[k] !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o[k])) {
      throw new TypeError(`readLines: ${k} must be a YYYY-MM-DD string`);
    }
  }
  if (commonDir === null || commonDir === undefined) return [];
  const dir = path.join(commonDir, LOG_DIR);
  let names;
  try {
    names = impl.readdirSync(dir);
  } catch (_) {
    return [];
  }
  const files = names
    .map((n) => ({ n, m: JSONL_RE.exec(n) }))
    .filter((x) => x.m && x.m[1] >= o.from && x.m[1] <= o.to)
    .sort((a, b) => {
      if (a.m[1] < b.m[1]) return -1;
      return a.m[1] > b.m[1] ? 1 : 0;
    });
  const out = [];
  for (const { n } of files) {
    let text;
    try {
      text = impl.readFileSync(path.join(dir, n), 'utf8');
    } catch (_) {
      continue;
    }
    for (const raw of String(text).split('\n')) {
      if (!raw) continue;
      let obj;
      try {
        obj = JSON.parse(raw);
      } catch (_) {
        continue;
      }
      if (!obj || typeof obj !== 'object' || obj.v !== 1) continue;
      out.push(obj);
    }
  }
  return out;
}

module.exports = { LOG_DIR, RETENTION_DAYS, MAX_LINE_BYTES, appendRunLine, runEntryFor, readLines, dayOf, pruneOld };
