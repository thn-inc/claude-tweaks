'use strict';
// The engine's event log (#6384): events.jsonl, one JSON line per move, append-only, one per machine. Every event is
// completed (v 2, a random 16-hex key made once, at, order null, account), validated against validateEvent, and
// appended as one fs.appendFileSync of one line. The key is made once per move: a move replayed after a crash keeps
// it, so an event already among the last 200 lines is skipped, never written twice (checkpoint.js's move/replayPending).
// Waits (a machine's, a repository's or an item's) are written once per wait through waiting.json: startWait writes
// the event when the scope has no wait recorded, endWait clears it.
const fs = require('node:fs');
const path = require('node:path');
const files = require('./files');
const { validateEvent } = require('./shapes');

const EVENT_VERSION = 2;
const DEDUP_LINES = 200;
const TAIL_BYTES = 256 * 1024;

// -> { name, source } with source one of 'variable', 'default', 'config-dir'.
function accountName(env = process.env) {
  if (env.CLAUDE_TWEAKS_ENGINE_ACCOUNT) return { name: env.CLAUDE_TWEAKS_ENGINE_ACCOUNT, source: 'variable' };
  if (!env.CLAUDE_CONFIG_DIR) return { name: 'primary', source: 'default' };
  const last = path.basename(env.CLAUDE_CONFIG_DIR.replace(/[\\/]+$/, ''));
  return { name: last || 'primary', source: last ? 'config-dir' : 'default' };
}

const newKey = () => files.hex(8);
const isoOf = (now) => {
  const v = typeof now === 'function' ? now() : now;
  return (v instanceof Date ? v : new Date(v === undefined ? Date.now() : v)).toISOString();
};

// Fill what the move does not carry. A field the caller set (a replayed event's key, at, account) is kept.
function completeEvent({ event, now, account }) {
  const out = { ...event };
  out.v = event.v ?? EVENT_VERSION;
  out.key = event.key ?? newKey();
  out.at = event.at ?? isoOf(now);
  out.order = event.order ?? null;
  out.account = event.account ?? account;
  return out;
}

function invalid(event, errors) {
  const err = new Error(`invalid ${event && event.kind} event: ${errors.join('; ')}`);
  err.code = 'EVENT_INVALID';
  err.errors = errors;
  return err;
}

const eventsFile = (dir) => path.join(dir, 'events.jsonl');

// The keys of the last DEDUP_LINES lines, read from the end of the file.
function recentKeys(file) {
  if (files.refuseLink(file) !== 'file') return new Set();
  const fd = fs.openSync(file, 'r');
  let text;
  try {
    const size = fs.fstatSync(fd).size;
    const start = Math.max(0, size - TAIL_BYTES);
    const buf = Buffer.alloc(size - start);
    fs.readSync(fd, buf, 0, buf.length, start);
    text = buf.toString('utf8');
    if (start > 0) text = text.slice(text.indexOf('\n') + 1); // the first line is cut
  } finally {
    fs.closeSync(fd);
  }
  const keys = new Set();
  for (const line of text.split(/\r?\n/).filter(Boolean).slice(-DEDUP_LINES)) {
    try { const o = JSON.parse(line); if (o && typeof o.key === 'string') keys.add(o.key); } catch { /* a cut or foreign line */ }
  }
  return keys;
}

function appendEvent({ dir, event, now, account, validate = validateEvent }) {
  const full = completeEvent({ event, now, account });
  const verdict = validate(full);
  if (!verdict.ok) throw invalid(full, verdict.errors);
  const file = eventsFile(dir);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  files.refuseLink(file);
  if (recentKeys(file).has(full.key)) return { written: false, event: full };
  fs.appendFileSync(file, `${JSON.stringify(full)}\n`, { mode: 0o600 });
  return { written: true, event: full };
}

const waitingFile = (dir) => path.join(dir, 'waiting.json');

function readWaiting(dir) {
  const text = files.readText(waitingFile(dir));
  if (text === null) return {};
  try {
    const o = JSON.parse(text);
    return o && typeof o === 'object' && !Array.isArray(o) ? o : {};
  } catch { return {}; }
}

// The wait's event is written when its scope has none recorded. The completed event is recorded first, then
// appended: a crash between leaves the record, and the next call appends the same key (skipped when already there).
function startWait({ dir, scope, event, now, account, validate = validateEvent }) {
  const waits = readWaiting(dir);
  if (waits[scope]) {
    const again = appendEvent({ dir, event: waits[scope].event, now, account, validate });
    return { written: false, healed: again.written };
  }
  const full = completeEvent({ event, now, account });
  const verdict = validate(full);
  if (!verdict.ok) throw invalid(full, verdict.errors);
  waits[scope] = { since: full.at, event: full };
  files.writeJsonAtomic(waitingFile(dir), waits);
  return { written: appendEvent({ dir, event: full, now, account, validate }).written, healed: false };
}

function endWait({ dir, scope }) {
  const waits = readWaiting(dir);
  if (!waits[scope]) return false;
  delete waits[scope];
  files.writeJsonAtomic(waitingFile(dir), waits);
  return true;
}

module.exports = { accountName, newKey, completeEvent, appendEvent, startWait, endWait, readWaiting, EVENT_VERSION, DEDUP_LINES };
