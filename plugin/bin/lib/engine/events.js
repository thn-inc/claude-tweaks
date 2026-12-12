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
const CHUNK = 64 * 1024;

// -> { name, source } with source one of 'variable', 'default', 'config-dir'.
function accountName(env = process.env) {
  if (env.CLAUDE_TWEAKS_ENGINE_ACCOUNT) return { name: env.CLAUDE_TWEAKS_ENGINE_ACCOUNT, source: 'variable' };
  if (!env.CLAUDE_CONFIG_DIR) return { name: 'primary', source: 'default' };
  const last = path.basename(env.CLAUDE_CONFIG_DIR.replace(/[\\/]+$/, ''));
  return { name: last || 'primary', source: last ? 'config-dir' : 'default' };
}

const newKey = () => files.hex(8);

// Fill what the move does not carry. A field the caller set (a replayed event's key, at, account) is kept.
function completeEvent({ event, now, account }) {
  const out = { ...event };
  out.v = event.v ?? EVENT_VERSION;
  out.key = event.key ?? newKey();
  out.at = event.at ?? files.isoOf(now);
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

// The text of the last DEDUP_LINES lines, read backwards from the end until DEDUP_LINES + 1 newlines or the start of the
// file, plus whether the file ends in a newline (a cut-off last line does not).
function tailText(file) {
  const type = files.refuseLink(file);
  if (type !== 'file') return { lines: [], size: 0, endsInNewline: true };
  const fd = fs.openSync(file, 'r');
  let text;
  let size;
  let endsInNewline = true;
  try {
    size = fs.fstatSync(fd).size;
    const chunks = [];
    let pos = size;
    let newlines = 0;
    while (pos > 0 && newlines <= DEDUP_LINES) {
      const len = Math.min(CHUNK, pos);
      pos -= len;
      const buf = Buffer.alloc(len);
      let got = 0;
      while (got < len) {
        const n = fs.readSync(fd, buf, got, len - got, pos + got);
        if (n === 0) break;
        got += n;
      }
      const piece = buf.subarray(0, got);
      for (const byte of piece) if (byte === 10) newlines++;
      chunks.unshift(piece);
    }
    const all = Buffer.concat(chunks);
    if (size > 0) endsInNewline = all[all.length - 1] === 10;
    text = all.toString('utf8');
    if (pos > 0) text = text.slice(text.indexOf('\n') + 1); // the first line is cut
  } finally {
    fs.closeSync(fd);
  }
  return { lines: text.split(/\r?\n/).filter(Boolean).slice(-DEDUP_LINES), size, endsInNewline };
}

// The keys of the last DEDUP_LINES lines.
function recentKeys(file) {
  const { lines, size, endsInNewline } = tailText(file);
  const keys = new Set();
  for (const line of lines) {
    try { const o = JSON.parse(line); if (o && typeof o.key === 'string') keys.add(o.key); } catch { /* a cut or foreign line */ }
  }
  return { keys, size, endsInNewline };
}

// The parsed events of the last DEDUP_LINES lines, oldest first; a line that does not parse to an object is skipped.
function newestEvents(dir) {
  const out = [];
  for (const line of tailText(eventsFile(dir)).lines) {
    try { const o = JSON.parse(line); if (o && typeof o === 'object' && !Array.isArray(o)) out.push(o); } catch { /* a cut or foreign line */ }
  }
  return out;
}

// A last line cut short (a short write) or missing only its newline gets the new event on a line of its own.
function appendEvent({ dir, event, now, account, validate = validateEvent }) {
  const full = completeEvent({ event, now, account });
  const verdict = validate(full);
  if (!verdict.ok) throw invalid(full, verdict.errors);
  const file = eventsFile(dir);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  files.refuseLink(file);
  const { keys, size, endsInNewline } = recentKeys(file);
  if (keys.has(full.key)) return { written: false, event: full };
  const lead = size > 0 && !endsInNewline ? '\n' : '';
  fs.appendFileSync(file, `${lead}${JSON.stringify(full)}\n`, { mode: 0o600 });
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

// A wait's record in waiting.json is {since, event, appended}, and `record`'s keys beside them (a credential wait's
// failedExpiresAt), never in the event. The completed event is recorded first (appended false), then appended, then the
// record is marked appended: a crash between leaves a record whose event the next call (or endWait) appends once, by key.
// An open wait is the same wait only when its reason and its cause both match: it takes `record`'s keys in one write and
// no second event. Anything else for the same scope is a new wait: the old event is settled, then the new one written.
// -> { written, healed }
function settle(dir, waits, scope, { now, account, validate }) {
  const rec = waits[scope];
  if (!rec || rec.appended) return false;
  const { written } = appendEvent({ dir, event: rec.event, now, account, validate });
  rec.appended = true;
  files.writeJsonAtomic(waitingFile(dir), waits);
  return written;
}

function startWait({ dir, scope, event, now, account, validate = validateEvent, record = {} }) {
  const waits = readWaiting(dir);
  // A record holding `ending` is a wait whose end was cut short: finish it (the key check makes the append safe) so a
  // new wait of the same reason and cause is not mistaken for it and left without its waiting event.
  if (waits[scope] && waits[scope].ending) {
    appendEvent({ dir, event: waits[scope].ending, now, account, validate });
    delete waits[scope];
    files.writeJsonAtomic(waitingFile(dir), waits);
  }
  const rec = waits[scope];
  if (rec && rec.event.reason === event.reason && rec.event.cause === event.cause) {
    Object.assign(rec, record);
    if (!rec.appended) return { written: false, healed: settle(dir, waits, scope, { now, account, validate }) };
    if (Object.keys(record).length) files.writeJsonAtomic(waitingFile(dir), waits);
    return { written: false, healed: false };
  }
  const full = completeEvent({ event, now, account });
  const verdict = validate(full);
  if (!verdict.ok) throw invalid(full, verdict.errors);
  const healed = settle(dir, waits, scope, { now, account, validate });
  waits[scope] = { since: full.at, event: full, appended: false, ...record };
  files.writeJsonAtomic(waitingFile(dir), waits);
  const { written } = appendEvent({ dir, event: full, now, account, validate });
  waits[scope].appended = true;
  files.writeJsonAtomic(waitingFile(dir), waits);
  return { written, healed };
}

// Ends a wait; one recorded but not yet appended is appended first, so its event is never lost. With `event`, the wait's
// end is also an event: completed once and stored on the record as `ending` (one write), appended by key, and only then
// is the scope removed, so a kill in between replays the same stored event (same key) once on the next endWait.
function endWait({ dir, scope, now, account, validate = validateEvent, event }) {
  const waits = readWaiting(dir);
  if (!waits[scope]) return false;
  settle(dir, waits, scope, { now, account, validate });
  // A stored `ending` wins: a new `event` is ignored when one is stored, so the replay keeps its key.
  if (event || waits[scope].ending) {
    if (!waits[scope].ending) {
      const full = completeEvent({ event, now, account });
      const verdict = validate(full);
      if (!verdict.ok) throw invalid(full, verdict.errors);
      waits[scope].ending = full;
      files.writeJsonAtomic(waitingFile(dir), waits);
    }
    appendEvent({ dir, event: waits[scope].ending, now, account, validate });
  }
  delete waits[scope];
  files.writeJsonAtomic(waitingFile(dir), waits);
  return true;
}

module.exports = { accountName, newKey, completeEvent, appendEvent, newestEvents, startWait, endWait, readWaiting, EVENT_VERSION, DEDUP_LINES };
