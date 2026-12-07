'use strict';

// The per-session files `wait-for.js` coordinates through, in the OS temp dir:
//
//   ct-agent-stops-{sessionId}.jsonl   one line per SubagentStop event:
//       {"agentId":"…","at":<epoch seconds>,"blocked":<bool>,"pending":<int|null>}
//   ct-agent-waits-{sessionId}.jsonl   one line per wait-record event:
//       {"kind":"open","window","target","key","openedAt","deadline","n"[,"ids"]}
//       {"kind":"close","window","reason":"deadline"|"done"[,"head"]}   head: a ci --pr deadline close's last read commit
//       {"kind":"delivered","agentId","stop","claim"}   claim: the appending call's random token
//       {"kind":"first-read","window","at","head"?}   at: epoch seconds of a ci --pr window's first good read of head (the no-checks clock; a later record restarts it on a new head)
//
// Lines are appended and never rewritten. Nothing deletes either file — the OS
// clears its temp directory. The stop line's field meanings are a contract
// between plugin/bin/lib/hooks/subagent-stop.js (the writer) and
// plugin/bin/lib/wait-for/index.js (the reader) — #5066 and #5543 edit the hook.
//
// The session id is interpolated into a file name, so it is validated against
// SESSION_ID_RE; an id outside it yields no path. Both files are opened through
// session-file/index.js: never following a final-component symlink, refusing a
// file another user owns, and readers refuse anything that is not a plain file
// before opening it (a FIFO would block the open). SESSION_ID_RE is re-exported
// from there for this module's callers.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { SESSION_ID_RE, readOwnedText, openOwned } = require('../session-file');

class MarkerFileError extends Error {
  constructor(reason, filePath) {
    super(`marker file ${filePath} refused: ${reason}`);
    this.name = 'MarkerFileError';
    this.path = filePath;
    this.reason = reason;
  }
}

function validId(sessionId) {
  return typeof sessionId === 'string' && SESSION_ID_RE.test(sessionId);
}

function stopsPath(sessionId, { tmpDir = os.tmpdir() } = {}) {
  return validId(sessionId) ? path.join(tmpDir, 'ct-agent-stops-' + sessionId + '.jsonl') : null;
}

function waitsPath(sessionId, { tmpDir = os.tmpdir() } = {}) {
  return validId(sessionId) ? path.join(tmpDir, 'ct-agent-waits-' + sessionId + '.jsonl') : null;
}

function formatStop({ agentId, at, blocked, pending }) {
  return JSON.stringify({ agentId, at, blocked, pending }) + '\n';
}

// A refusal from session-file/index.js, thrown as this module's MarkerFileError.
const refuseAs = (p) => (reason) => new MarkerFileError(reason, p);

// One writeSync of one line to an append-only fd openOwned opened (no-follow,
// non-blocking, owned by this user).
function appendLine(p, line, constants) {
  const fd = openOwned(p, constants.O_WRONLY | constants.O_APPEND | constants.O_CREAT, { constants, refuse: refuseAs(p) });
  try {
    fs.writeSync(fd, line);
  } finally {
    fs.closeSync(fd);
  }
  return true;
}

function appendStop(sessionId, stop, { tmpDir, constants = fs.constants } = {}) {
  const p = stopsPath(sessionId, { tmpDir });
  if (p === null) return false;
  return appendLine(p, formatStop(stop), constants);
}

function appendWait(sessionId, record, { tmpDir, constants = fs.constants } = {}) {
  const p = waitsPath(sessionId, { tmpDir });
  if (p === null) return false;
  return appendLine(p, JSON.stringify(record) + '\n', constants);
}

// Parsed lines of the file at `p` as `{ index, value }`, index being the
// 0-based line position (unparseable lines keep their position but are
// omitted). `[]` when the file is missing.
function readLines(p, constants) {
  const text = readOwnedText(p, { constants, refuse: refuseAs(p) });
  if (text === null) return [];

  const pieces = text.split(/\r?\n/);
  if (pieces.length && pieces[pieces.length - 1] === '') pieces.pop();
  const out = [];
  pieces.forEach((piece, index) => {
    try {
      out.push({ index, value: JSON.parse(piece) });
    } catch (_err) {
      // a torn or non-JSON line is skipped; its position is still counted
    }
  });
  return out;
}

function requireId(sessionId) {
  if (!validId(sessionId)) throw new TypeError('invalid session id');
}

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isStr = (v) => typeof v === 'string';
const isNonEmptyStr = (v) => typeof v === 'string' && v.length > 0;

function validStop(v) {
  return (
    isObj(v) &&
    isNonEmptyStr(v.agentId) &&
    typeof v.at === 'number' &&
    Number.isFinite(v.at) &&
    typeof v.blocked === 'boolean' &&
    (v.pending === null || (Number.isInteger(v.pending) && v.pending >= 0))
  );
}

function validWait(v) {
  if (!isObj(v)) return false;
  switch (v.kind) {
    case 'open':
      return (
        isStr(v.window) &&
        isStr(v.target) &&
        isStr(v.key) &&
        Number.isInteger(v.openedAt) &&
        Number.isInteger(v.deadline) &&
        Number.isInteger(v.n) &&
        (v.target !== 'agents' || (Array.isArray(v.ids) && v.ids.every(isNonEmptyStr)))
      );
    case 'close':
      return isStr(v.window) && (v.reason === 'deadline' || v.reason === 'done');
    case 'delivered':
      return isNonEmptyStr(v.agentId) && Number.isInteger(v.stop) && v.stop >= 0;
    case 'first-read':
      return isStr(v.window) && Number.isInteger(v.at);
    default:
      return false;
  }
}

function readStops(sessionId, { tmpDir, constants = fs.constants } = {}) {
  requireId(sessionId);
  const stops = readLines(stopsPath(sessionId, { tmpDir }), constants)
    .filter(({ value }) => validStop(value))
    .map(({ index, value }) => ({
      index,
      agentId: value.agentId,
      at: value.at,
      blocked: value.blocked,
      pending: value.pending,
    }));
  return { stops, count: stops.length };
}

function readWaits(sessionId, { tmpDir, constants = fs.constants } = {}) {
  requireId(sessionId);
  return readLines(waitsPath(sessionId, { tmpDir }), constants)
    .filter(({ value }) => validWait(value))
    .map(({ index, value }) => ({ ...value, index }));
}

function isFinalStop(stop) {
  return stop.blocked === false && stop.pending === 0;
}

// The earlier windows of one target and key that closed `deadline` first -> [{ open, close }],
// close being that first close record. A window counts only when its FIRST close is
// `deadline`: a joiner still running after a sibling closed the window `done` appends a
// later deadline close that does not count. resolveWindow's `n` and stuckCount share it.
function deadlineClosedWindows(waits, { target, key }) {
  const opens = new Map();
  const firstClose = new Map();
  for (const w of waits) {
    if (w.kind === 'open') opens.set(w.window, w);
    else if (w.kind === 'close' && !firstClose.has(w.window)) firstClose.set(w.window, w);
  }
  const out = [];
  for (const [id, close] of firstClose) {
    const open = opens.get(id);
    if (close.reason === 'deadline' && open && open.target === target && open.key === key) out.push({ open, close });
  }
  return out;
}

module.exports = {
  SESSION_ID_RE,
  deadlineClosedWindows,
  stopsPath,
  waitsPath,
  formatStop,
  appendStop,
  appendWait,
  readStops,
  readWaits,
  isFinalStop,
  MarkerFileError,
};
