'use strict';
// The machine lane's JSONL day log (order #6852), modelled on test-cost/log.js. One line is one
// appendFileSync of under MAX_LINE_BYTES, so whole lines interleave on a local POSIX filesystem;
// readers skip any unparseable line and any line whose `v` is not 1.
const fs = require('node:fs');
const path = require('node:path');
const { logDir } = require('./paths');

const RETENTION_DAYS = 90;
const MAX_LINE_BYTES = 4096;
const COMMAND_CUT = 300;
const SHRUNK_COMMAND_CUT = 80;
const DAY_MS = 86400000;
const JSONL_RE = /^(\d{4}-\d{2}-\d{2})\.jsonl$/;

/**
 * @typedef {Object} RunLine
 * @property {'run'} event
 * @property {string} askedAt ISO
 * @property {string} machine
 * @property {string} mode
 * @property {string} repository
 * @property {string} repositoryKey
 * @property {string} worktree
 * @property {string} asker
 * @property {string[]} commands each cut to COMMAND_CUT characters
 * @property {number} weight
 * @property {number} waitedMs
 * @property {true} [startedWithoutRoom] present only when true
 * @property {true} [measuring] present only when true
 * @property {number} wallMs
 * @property {number|null} cpuMs null on a watcher-gone line
 * @property {Array<{name:string, cpuMs:number}>} [perCommand] each name cut to COMMAND_CUT characters
 * @property {boolean} withRoom
 * @property {boolean} startsDocker
 * @property {'done'|'watcher-gone'|'not-started'} ended
 */
/**
 * @typedef {Object} OutsideLoadLine
 * @property {'outside-load'} event
 * @property {string} at ISO
 * @property {string} machine
 * @property {number} coresBusyOutside
 * @property {number} laneWeight
 */
/**
 * @typedef {Object} ClaimHeldLine
 * @property {'claim-held'} event
 * @property {string} at ISO
 * @property {string} machine
 * @property {string} repository
 * @property {string} repositoryKey
 * @property {number} waitedMs
 * @property {boolean} cleared
 */
/**
 * @typedef {Object} ModeLine
 * @property {'mode'} event
 * @property {string} at ISO
 * @property {string} machine
 * @property {string} mode
 * @property {string|null} previous
 */

// A day string that round-trips through Date is a real calendar day; '2026-13-40' is not.
function dayMs(day) {
  const t = Date.parse(`${day}T00:00:00.000Z`);
  if (Number.isNaN(t) || new Date(t).toISOString().slice(0, 10) !== day) return NaN;
  return t;
}

function isDay(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(dayMs(value));
}

// Age comes from the filename date, never mtime. 90 days old is kept; 91 is deleted.
function pruneOld(dir, todayUtc) {
  let names;
  try {
    names = fs.readdirSync(dir);
  } catch (_) {
    return;
  }
  const today = dayMs(todayUtc);
  for (const name of names) {
    const m = JSONL_RE.exec(name);
    if (!m) continue;
    const t = dayMs(m[1]);
    if (Number.isNaN(t) || (today - t) / DAY_MS <= RETENTION_DAYS) continue;
    try {
      fs.unlinkSync(path.join(dir, name));
    } catch (_) {
      // A sibling pruned it first, or any other failure: retention is best effort.
    }
  }
}

const cut = (s) => (typeof s === 'string' ? s.slice(0, COMMAND_CUT) : s);

function appendLine(home, line, { now } = {}) {
  try {
    const src = { ...(line || {}) };
    delete src.v;
    if (Array.isArray(src.commands)) src.commands = src.commands.map(cut);
    if (Array.isArray(src.perCommand)) {
      src.perCommand = src.perCommand.map((p) => (p && typeof p === 'object' ? { ...p, name: cut(p.name) } : p));
    }
    // The line's own at/askedAt picks its day file (a line belongs to the day it describes); the clock is
    // only the fallback for a line with no usable stamp, and alone decides retention below.
    const today = new Date((now || Date.now)()).toISOString().slice(0, 10);
    const stamp = src.at || src.askedAt;
    const claimed = stamp ? String(stamp).slice(0, 10) : '';
    const day = isDay(claimed) ? claimed : today;
    // "Under 4 KB": a line of MAX_LINE_BYTES or more (newline included) is too big. Shrink in two steps,
    // as test-cost/log.js does: drop perCommand, then cut each commands string shorter; then refuse.
    const serialize = () => JSON.stringify({ v: 1, ...src }) + '\n';
    const tooBig = (t) => Buffer.byteLength(t) >= MAX_LINE_BYTES;
    let text = serialize();
    if (tooBig(text) && src.perCommand !== undefined) {
      delete src.perCommand;
      text = serialize();
    }
    if (tooBig(text) && Array.isArray(src.commands)) {
      src.commands = src.commands.map((c) => (typeof c === 'string' ? c.slice(0, SHRUNK_COMMAND_CUT) : c));
      text = serialize();
    }
    if (tooBig(text)) return { written: false, reason: 'oversize' };

    const dir = logDir(home);
    const file = path.join(dir, `${day}.jsonl`);
    fs.mkdirSync(dir, { recursive: true });
    let created = false;
    try {
      fs.writeFileSync(file, '', { flag: 'wx' });
      created = true;
    } catch (e) {
      if (!e || e.code !== 'EEXIST') throw e;
    }
    // Pruning runs only when this append created the day file, so it runs once per day (AC 14).
    if (created) pruneOld(dir, today);
    fs.appendFileSync(file, text);
    return { written: true };
  } catch (e) {
    return { written: false, reason: (e && e.code) || (e && e.message) || 'error' };
  }
}

function readLines(home, { from, to } = {}) {
  for (const [k, v] of [['from', from], ['to', to]]) {
    if (!isDay(v)) {
      throw new TypeError(`readLines: ${k} must be a YYYY-MM-DD string`);
    }
  }
  const dir = logDir(home);
  let names;
  try {
    names = fs.readdirSync(dir);
  } catch (_) {
    return [];
  }
  const files = names
    .map((n) => ({ n, m: JSONL_RE.exec(n) }))
    .filter((x) => x.m && !Number.isNaN(dayMs(x.m[1])) && x.m[1] >= from && x.m[1] <= to)
    .sort((a, b) => a.m[1].localeCompare(b.m[1]));
  const out = [];
  for (const { n } of files) {
    let text;
    try {
      text = fs.readFileSync(path.join(dir, n), 'utf8');
    } catch (_) {
      continue;
    }
    for (const raw of text.split('\n')) {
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

module.exports = { RETENTION_DAYS, MAX_LINE_BYTES, COMMAND_CUT, appendLine, readLines };
