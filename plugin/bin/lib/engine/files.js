'use strict';
// The engine's file writes (#6384): every shared file of the engine's folder is written to a temporary name in the
// same directory and renamed, so no reader sees a half-written file, and a destination that is a link is refused
// (a write must not follow a link out of the folder). lock.js, events.js and checkpoint.js share these.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { lstatType } = require('../path-guard');

// A clock reading (a Date, a time, or a function returning either; absent means now), in milliseconds and as an ISO string.
// A reading that is no time throws, so it never becomes a NaN in an age, a claim or an event.
function msOf(now) {
  const v = typeof now === 'function' ? now() : now;
  const ms = v instanceof Date ? v.getTime() : new Date(v === undefined ? Date.now() : v).getTime();
  if (!Number.isFinite(ms)) throw new Error(`the engine needs a valid now, got ${String(v)}`);
  return ms;
}
const isoOf = (now) => new Date(msOf(now)).toISOString();
// The hh:mm (UTC) of an ISO time as the status and pause lines print it; `--:--` when there is none.
const hhmm = (iso) => { const m = /^\d{4}-\d\d-\d\dT(\d\d:\d\d)/.exec(typeof iso === 'string' ? iso : ''); return m ? m[1] : '--:--'; };

const hex = (bytes = 8) => crypto.randomBytes(bytes).toString('hex');

// Untrusted text with each run of control characters (a line break included) as one space; nothing else is touched.
const printable = (v) => String(v === undefined || v === null ? '' : v).replace(/[\x00-\x1f\x7f-\x9f]+/g, ' ');

// Untrusted text (a file's value, a tool's output) as one line for a message: control characters become spaces, runs of
// spaces one, trimmed, capped.
function collapse(v, max = 200) {
  const t = printable(v).replace(/ +/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max - 3)}...` : t;
}

// The short form, for a status line; an absent value is named.
const oneLine = (v) => collapse(String(v), 80);

// A value (a file name, a finding's where) as a GitHub code span, inside which GitHub links nothing: the fence is one
// backtick longer than the longest run in the value, with a space each side only when the value starts or ends with a
// backtick (GitHub strips one such pair). Line breaks become spaces. A loop finds the longest run, not Math.max(...runs),
// which a value with enough runs would overflow.
function codeSpan(v) {
  const text = String(v === undefined || v === null ? '' : v).replace(/\r\n|\r|\n/g, ' ');
  let longest = 0;
  for (const [run] of text.matchAll(/`+/g)) longest = Math.max(longest, run.length);
  const fence = '`'.repeat(longest + 1);
  const pad = text.startsWith('`') || text.endsWith('`') ? ' ' : '';
  return `${fence}${pad}${text}${pad}${fence}`;
}

// The message of a caught error. A JavaScript fault (a TypeError and its like) is the engine's own, and its message alone
// cannot be located: its name and the file and line it came from are added.
function faultText(err) {
  const message = err && err.message ? err.message : String(err);
  if (!(err instanceof TypeError || err instanceof RangeError || err instanceof ReferenceError || err instanceof SyntaxError)) return message;
  const at = /([^/\\\s()]+\.js:\d+):\d+/.exec(String(err.stack).split('\n').slice(1).join('\n'));
  return `${err.name}: ${message}${at ? ` (at ${at[1]})` : ''}`;
}

function fileError(code, message) {
  const err = new Error(message);
  err.code = code;
  return err;
}

// Throws when `file` is a link; returns the lstat type otherwise ('missing', 'file', 'directory', ...).
function refuseLink(file) {
  const { type } = lstatType(file);
  if (type === 'symlink') throw fileError('ENGINE_FILE_IS_LINK', `${path.basename(file)} is a link; the engine does not write through links`);
  return type;
}

// Text of a regular file, or null when absent; a link or a non-file is refused, not followed.
function readText(file) {
  const type = refuseLink(file);
  if (type === 'missing') return null;
  if (type !== 'file') throw fileError('ENGINE_FILE_NOT_FILE', `${path.basename(file)} is not a regular file`);
  try { return fs.readFileSync(file, 'utf8'); } catch (err) {
    if (err.code === 'ENOENT') return null; // gone since the look at it
    throw err;
  }
}

function tempName(file) {
  return path.join(path.dirname(file), `.${path.basename(file)}.tmp-${process.pid}-${hex(4)}`);
}

// Write `text` to a fresh private temporary file beside `file`; returns its path. The caller renames or links it.
function writeTemp(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = tempName(file);
  try {
    fs.writeFileSync(tmp, text, { flag: 'wx', mode: 0o600 });
  } catch (err) {
    try { fs.unlinkSync(tmp); } catch { /* not created */ }
    throw err;
  }
  return tmp;
}

function writeAtomic(file, text) {
  refuseLink(file);
  const tmp = writeTemp(file, text);
  try {
    fs.renameSync(tmp, file);
  } catch (err) {
    try { fs.unlinkSync(tmp); } catch { /* already gone */ }
    throw err;
  }
}

const writeJsonAtomic = (file, value) => writeAtomic(file, `${JSON.stringify(value, null, 2)}\n`);

// One line appended to an append-only file of the engine's folder, as events.jsonl is written: one fs.appendFileSync of one
// line, a link refused, and a last line cut short (or missing only its newline) left on a line of its own.
function appendLine(file, line) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const type = refuseLink(file);
  let lead = '';
  if (type === 'file') {
    const fd = fs.openSync(file, 'r');
    try {
      const size = fs.fstatSync(fd).size;
      const last = Buffer.alloc(1);
      if (size > 0 && fs.readSync(fd, last, 0, 1, size - 1) === 1 && last[0] !== 10) lead = '\n';
    } finally {
      fs.closeSync(fd);
    }
  }
  fs.appendFileSync(file, `${lead}${line}\n`, { mode: 0o600 });
}

// A crash between writeTemp and the rename strands `.{name}.tmp-{pid}-{hex}`. The lock holder calls sweepEngine at
// startup (Task 9 wires it): it removes such files older than minAgeMs (a live writer's, such as a contender's lock
// temporary or a request being written, is younger) from the engine folder, requests/ and each item folder.
const TEMP = /^\..+\.tmp-\d+-[0-9a-f]+$/;
function sweepTemps(dir, { minAgeMs = 60000, now = Date.now() } = {}) {
  let removed = 0;
  let names;
  try { names = fs.readdirSync(dir); } catch { return 0; }
  for (const name of names) {
    if (!TEMP.test(name)) continue;
    const file = path.join(dir, name);
    try {
      const st = fs.lstatSync(file);
      if (st.isFile() && now - st.mtimeMs >= minAgeMs) { fs.unlinkSync(file); removed++; }
    } catch { /* gone already */ }
  }
  return removed;
}

// A delete in place, for a path nothing else can reach: a read-only directory (a module cache) is made writable and the
// delete tried again. Throws the delete's own error when that fails too.
function makeWritable(p) {
  const stack = [p];
  while (stack.length) {
    const d = stack.pop();
    let st;
    try { st = fs.lstatSync(d); } catch { continue; }
    if (!st.isDirectory()) continue;
    try { fs.chmodSync(d, 0o700); } catch { /* the delete says what is left */ }
    let names = [];
    try { names = fs.readdirSync(d); } catch { /* unreadable */ }
    for (const n of names) stack.push(path.join(d, n));
  }
}

function removeTree(p) {
  try { fs.rmSync(p, { recursive: true, force: true }); return; } catch { /* retried below */ }
  makeWritable(p);
  fs.rmSync(p, { recursive: true, force: true });
}

// `items/.gone-{hex}` is an item folder workspace.remove renamed aside before deleting it (so no survivor of a worker
// can reach it by its old name); a crash during that delete strands it. Only the lock holder deletes, so no age gate.
const GONE = /^\.gone-[0-9a-f]+$/;

// -> { removed, failed }: `failed` lists the `.gone-*` folders that could not be deleted (the next start tries again; the
// caller prints one line).
function sweepEngine(dir, opts) {
  let removed = sweepTemps(dir, opts) + sweepTemps(path.join(dir, 'requests'), opts);
  const failed = [];
  let items = [];
  try { items = fs.readdirSync(path.join(dir, 'items'), { withFileTypes: true }).filter((e) => e.isDirectory()); } catch { /* none */ }
  for (const e of items) {
    if (GONE.test(e.name)) {
      const p = path.join(dir, 'items', e.name);
      try { removeTree(p); removed++; } catch { failed.push(p); }
    } else removed += sweepTemps(path.join(dir, 'items', e.name), opts);
  }
  return { removed, failed };
}

// The version of the plugin this code runs from (not the installed one: the sandbox and test launch that make a test
// environment are the running code's); 'unknown' when unreadable.
const PLUGIN_JSON = path.join(__dirname, '..', '..', '..', '.claude-plugin', 'plugin.json');
function engineVersion(file = PLUGIN_JSON) {
  try {
    const v = JSON.parse(readText(file)).version;
    return typeof v === 'string' && v ? v : 'unknown';
  } catch { return 'unknown'; }
}

module.exports = { engineVersion, msOf, isoOf, hhmm, hex, printable, collapse, oneLine, codeSpan, faultText, fileError, refuseLink, readText, tempName, writeTemp, writeAtomic, writeJsonAtomic, appendLine, sweepTemps, sweepEngine, removeTree };
