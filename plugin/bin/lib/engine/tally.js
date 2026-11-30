'use strict';
// The engine's running token tally (#6383): an append-only file of one worker's tokens, written synchronously
// after every message so a hard kill of the engine still leaves a readable partial tally. One reducer
// (applyLine) serves the live tally and the read-back, so the two cannot disagree.
//
// File lines: a header {"v":1,"model","effort","account"}; one {"id","model","main","u":{input,output,cacheWrite,
// cacheRead}} per changed message (u holds the message's largest value of each kind so far); one {"pid","started"} of
// the worker's process, written once it runs (started null when it could not be read; a file of an earlier version has
// no such line); a closing {"closed":true,"outcome","reason"}.
const fs = require('node:fs');
const { TOKEN_KINDS } = require('./shapes');

const USAGE_KEYS = Object.freeze({
  input: 'input_tokens',
  output: 'output_tokens',
  cacheWrite: 'cache_creation_input_tokens',
  cacheRead: 'cache_read_input_tokens',
});

const zeroTokens = () => Object.fromEntries(TOKEN_KINDS.map((k) => [k, 0]));
const count = (v) => (Number.isInteger(v) && v >= 0 ? v : 0);

function newState() {
  return { header: null, worker: null, closed: null, messages: new Map() };
}

// Fold one message record into the state; returns true when anything changed (a new message or a larger value).
// The largest-value rule is mergeUsage's (plugin/bin/lib/timing/transcript.js), for this file's own records: a change
// to that rule belongs here too.
function applyLine(state, rec) {
  let msg = state.messages.get(rec.id);
  let changed = false;
  if (!msg) {
    msg = { id: rec.id, model: null, main: rec.main === true, u: zeroTokens() };
    state.messages.set(rec.id, msg);
    changed = true;
  }
  if (msg.model === null && typeof rec.model === 'string' && rec.model) { msg.model = rec.model; changed = true; }
  for (const kind of TOKEN_KINDS) {
    const v = count(rec.u && rec.u[kind]);
    if (v > msg.u[kind]) { msg.u[kind] = v; changed = true; }
  }
  return changed;
}

const contextOf = (u) => u.input + u.cacheRead + u.cacheWrite;

function blockOf(state) {
  const header = state.header || {};
  const fallbackModel = header.model || 'unknown';
  const tokens = zeroTokens();
  const byModel = {};
  const turns = [];
  for (const msg of state.messages.values()) {
    const model = msg.model || fallbackModel;
    byModel[model] ??= zeroTokens();
    for (const kind of TOKEN_KINDS) {
      tokens[kind] += msg.u[kind];
      byModel[model][kind] += msg.u[kind];
    }
    if (msg.main) turns.push(msg.u);
  }
  // Cache-write tokens of a turn beyond what the context grew by since the turn before; the first turn counts nothing.
  // A turn whose context shrank counts 0 (a ruling on #6383): the formula alone would count more than the turn wrote.
  let rewritten = 0;
  for (let i = 1; i < turns.length; i++) {
    const growth = contextOf(turns[i]) - contextOf(turns[i - 1]);
    if (growth >= 0) rewritten += Math.max(0, turns[i].cacheWrite - growth);
  }
  return {
    model: fallbackModel,
    effort: header.effort || 'default',
    turns: turns.length,
    firstTurn: turns.length ? contextOf(turns[0]) : 0,
    rewritten,
    tokens,
    byModel,
  };
}

const usageOf = (raw) => {
  const u = raw && typeof raw === 'object' ? raw : {};
  return Object.fromEntries(TOKEN_KINDS.map((kind) => [kind, count(u[USAGE_KEYS[kind]])]));
};

// One parsed stream object -> { rec, delta } (rec is a message record; delta marks a message_delta), or null when
// the object carries no message usage. lastStart maps a thread (parent_tool_use_id) to its last message_start id;
// ignored holds the ids of <synthetic> messages (the CLI's own placeholders, not model output), which count nothing.
const SYNTHETIC = '<synthetic>';
function recordOf(obj, { lastStart, ignored }) {
  if (!obj || typeof obj !== 'object') return null;
  const parent = obj.parent_tool_use_id ?? null;
  const main = parent === null;
  const ev = obj.event;
  if (obj.type === 'stream_event' && ev && typeof ev === 'object') {
    if (ev.type === 'message_start' && ev.message && typeof ev.message.id === 'string') {
      lastStart.set(parent, ev.message.id);
      if (ev.message.model === SYNTHETIC) { ignored.add(ev.message.id); return null; }
      return { rec: { id: ev.message.id, model: ev.message.model, main, u: usageOf(ev.message.usage) }, delta: false };
    }
    if (ev.type === 'message_delta') {
      const id = typeof obj.api_message_id === 'string' ? obj.api_message_id : lastStart.get(parent);
      if (typeof id !== 'string' || ignored.has(id)) return null;
      const stop = ev.delta && typeof ev.delta.stop_reason === 'string' ? ev.delta.stop_reason : null;
      return { rec: { id, main, u: usageOf(ev.usage) }, delta: true, stop };
    }
    return null;
  }
  if (obj.type === 'assistant' && obj.message && typeof obj.message.id === 'string') {
    if (obj.message.model === SYNTHETIC) { ignored.add(obj.message.id); return null; }
    if (ignored.has(obj.message.id)) return null;
    return { rec: { id: obj.message.id, model: obj.message.model, main, u: usageOf(obj.message.usage) }, delta: false };
  }
  return null;
}

// Every byte of a line, or a throw: writeSync may take fewer bytes than asked, so loop on its count.
function writeAll(writeSync, fd, text) {
  const buf = Buffer.from(text);
  let off = 0;
  while (off < buf.length) off += writeSync(fd, buf, off, buf.length - off) ?? buf.length - off;
}

const lineOf = (msg) => JSON.stringify({ id: msg.id, model: msg.model, main: msg.main, u: msg.u });

// deps.writeSync is the test seam for a failing write. Flag ax: EEXIST refuses an existing file, and every write
// appends, so a second writer (closeTally of the next engine) is never overwritten by this descriptor's offset.
function createTally(file, { model, effort, account }, { writeSync = fs.writeSync } = {}) {
  const fd = fs.openSync(file, 'ax', 0o600);
  const state = newState();
  state.header = { v: 1, model, effort: effort ?? 'default', account };
  try {
    writeAll(writeSync, fd, `${JSON.stringify(state.header)}\n`);
  } catch (err) {
    // Close and remove the file this call created, so a retry on the same path is not refused as EEXIST.
    fs.closeSync(fd);
    try { fs.unlinkSync(file); } catch { /* already gone */ }
    throw err;
  }
  // After a failed write a partial line may sit at the end of the file; the next write starts with a newline so
  // it cannot glue to it (the read-back skips the blank or cut-off line).
  let dirty = false;
  const append = (text) => {
    try {
      writeAll(writeSync, fd, dirty ? `\n${text}` : text);
      dirty = false;
    } catch (err) {
      dirty = true;
      throw err;
    }
  };
  const seen = { lastStart: new Map(), ignored: new Set() };
  let open = true;
  let finalBlock = null;

  function observe(obj) {
    if (!open) return null;
    const got = recordOf(obj, seen);
    if (!got) return null;
    // The file leads: a failed append puts the message back as it was, so the next change writes the line again.
    const before = state.messages.get(got.rec.id);
    const snapshot = before ? { ...before, u: { ...before.u } } : null;
    if (applyLine(state, got.rec)) {
      try {
        append(`${lineOf(state.messages.get(got.rec.id))}\n`);
      } catch (err) {
        if (snapshot) state.messages.set(got.rec.id, snapshot);
        else state.messages.delete(got.rec.id);
        throw err;
      }
    }
    if (!got.delta || !got.rec.main) return null;
    const block = blockOf(state);
    const context = contextOf(state.messages.get(got.rec.id).u);
    return { turns: block.turns, context, stopReason: got.stop };
  }

  function recordProcess({ pid, started }) {
    append(`${JSON.stringify({ pid, started })}\n`);
  }

  function close({ outcome, reason }) {
    if (!open) return finalBlock;
    finalBlock = blockOf(state);
    open = false;
    try {
      append(`${JSON.stringify({ closed: true, outcome, reason })}\n`);
    } finally {
      fs.closeSync(fd);
    }
    return finalBlock;
  }

  return { observe, recordProcess, block: () => (open ? blockOf(state) : finalBlock), close };
}

function readTally(file) {
  const text = fs.readFileSync(file, 'utf8');
  const state = newState();
  const lines = text.split('\n');
  const tail = lines.pop();
  let truncated = false;
  if (tail !== '') {
    // The last line has no newline: whole when it parses, else the cut-off write of a killed engine.
    try { JSON.parse(tail); lines.push(tail); } catch { truncated = true; }
  }
  for (const raw of lines) {
    if (raw === '') continue;
    let rec;
    try { rec = JSON.parse(raw); } catch { truncated = true; continue; }
    if (!rec || typeof rec !== 'object') continue;
    if (rec.closed === true) state.closed ??= { outcome: rec.outcome, reason: rec.reason };
    else if (typeof rec.id === 'string') applyLine(state, rec);
    else if (Number.isInteger(rec.pid)) state.worker ??= { pid: rec.pid, started: typeof rec.started === 'string' ? rec.started : null };
    else if (rec.v !== undefined && !state.header) state.header = rec;
  }
  return { header: state.header, worker: state.worker, block: blockOf(state), closed: state.closed, truncated };
}

// Close a tally an earlier engine left open; appends the closing line only when none is there.
function closeTally(file, { outcome, reason }) {
  const read = readTally(file);
  if (read.closed) return read.block;
  const text = fs.readFileSync(file, 'utf8');
  const lead = text.length > 0 && !text.endsWith('\n') ? '\n' : '';
  fs.appendFileSync(file, `${lead}${JSON.stringify({ closed: true, outcome, reason })}\n`);
  return read.block;
}

module.exports = { createTally, readTally, closeTally, applyLine };
