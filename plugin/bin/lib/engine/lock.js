'use strict';
// The engine's machine lock (#6384): exactly one engine process per machine. Contract:
//  - `lock` holds {pid, bootId, since, nonce}, and {accounts} after them when the engine recorded how it picks accounts. An absent lock is taken by writing a temporary file and hard-linking it
//    to `lock` (EEXIST: lost), so no reader ever sees an empty lock.
//  - A stale lock (its pid not alive, another boot id, or text that does not parse) is taken over by name: the
//    contender creates `lock.take-{hash of the exact stale text}` exclusively. When that name exists and its owner is
//    dead it tries `lock.take-{hash of that file's text}`, and so on, so each name is won by one process only; a live
//    owner there means held: false, and TAKE_CHAIN_LIMIT dead owners in a row throw ENGINE_TAKEOVER_STUCK. The winner
//    re-reads `lock` and renames its own over it only when the text is still the stale one; otherwise it removes its
//    take file and, when the lock is gone or stale, retries from the top (a live owner there means held: false).
//    No "unlink then create".
//  - release removes the lock only when pid, boot id and nonce are the caller's own.
// Hand-over requests live in `requests/`, one JSON file each; the lock holder reads, saves, then deletes each one.
// `machine-id` is this machine's id, the one thing of it the engine's claims name (claim.js): random, never a hardware id
// (claims are public), made once by whichever command comes first, and read by every later one.
// `bootId` reads the machine's boot through injected deps (no child_process here); a boot id counts as different only
// when both sides are known. Windows is not a target for the
// lock; the module loads and the pure parts work anywhere.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const files = require('./files');
const { lstatType } = require('../path-guard');
const { GRAPHQL_INT_MAX } = require('../issues/cross-repo-refs');

const TAKE_CHAIN_LIMIT = 16;
const ACQUIRE_ATTEMPTS = 5;

function engineDir(env = process.env) {
  if (env.CLAUDE_TWEAKS_ENGINE_DIR) return env.CLAUDE_TWEAKS_ENGINE_DIR;
  const home = env.HOME || env.USERPROFILE;
  if (!home) {
    const err = new Error('cannot find the engine folder: HOME is not set (set HOME, or CLAUDE_TWEAKS_ENGINE_DIR)');
    err.code = 'ENGINE_NO_HOME';
    throw err;
  }
  return path.join(home, '.claude-tweaks', 'engine');
}

// deps: { platform, exec(cmd, args) -> string, readFile(path) -> string }. The boot id is a machine's boot session,
// read as text: macOS `kern.bootsessionuuid` (kern.boottime moves when the wall clock is stepped, so it is no id),
// else Linux's boot_id. null when none can be read, and null is the only "unknown": a lock then counts as from another
// boot only when both boot ids are known (sameBoot), so an unreadable one never makes a live lock stale. A reader of the
// checkpoint's `engine` ({pid, bootId}) judges it the same way, with sameBoot.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SYSCTL = '/usr/sbin/sysctl';
function bootId({ platform = process.platform, exec: runCommand, readFile = (f) => fs.readFileSync(f, 'utf8') } = {}) {
  if (platform === 'darwin' && typeof runCommand === 'function') {
    try {
      const out = String(runCommand(SYSCTL, ['-n', 'kern.bootsessionuuid'])).trim();
      if (UUID.test(out)) return out;
    } catch { /* fall through to the Linux source */ }
  }
  try {
    const id = String(readFile('/proc/sys/kernel/random/boot_id')).trim();
    if (id) return id;
  } catch { /* no boot id on this platform */ }
  return null;
}

const sameBoot = (a, b) => a === null || b === null || a === b;

const hashOf = (text) => crypto.createHash('sha1').update(text).digest('hex').slice(0, 16);

function parseOwner(text) {
  try {
    const o = JSON.parse(text);
    if (o && typeof o === 'object' && Number.isInteger(o.pid) && (o.bootId === null || typeof o.bootId === 'string')) return o;
  } catch { /* unparseable */ }
  return null;
}

const lockFile = (dir) => path.join(dir, 'lock');

// Create `file` with `text` or lose to whoever has: written to a temporary name, then hard-linked into place.
function createExclusive(file, text) {
  const tmp = files.writeTemp(file, text);
  try {
    fs.linkSync(tmp, file);
    return true;
  } catch (err) {
    if (err.code === 'EEXIST') return false;
    throw err;
  } finally {
    try { fs.unlinkSync(tmp); } catch { /* already gone */ }
  }
}

// -> the id in `machine-id`, which is created when it is absent. A file that holds no id is refused, never replaced: the
// claims of the id it held would then be nobody's.
function machineId(dir) {
  const file = path.join(dir, 'machine-id');
  if (files.refuseLink(file) === 'missing') createExclusive(file, `${crypto.randomUUID()}\n`); // lost: the winner's is read
  const id = files.readText(file).trim();
  if (!UUID.test(id)) throw files.fileError('ENGINE_MACHINE_ID', 'machine-id in the engine\'s folder holds no id; put it back, or remove it (claims made with the old one are then released by hand)');
  return id;
}

// -> the id in `machine-id` when the file holds one, else null: read as text and tested, never created (`engine status` and
// `engine check` read it without making it).
function readMachineId(dir) {
  const text = files.readText(path.join(dir, 'machine-id'));
  const id = text === null ? '' : text.trim();
  return UUID.test(id) ? id : null;
}

const ownerView = (o) => (o ? { pid: o.pid, bootId: o.bootId, since: o.since } : { pid: null, bootId: null, since: null });

// The engine's recorded account choice (#6561): { picked: false } or { picked: true, ccRouter: non-empty string }, nothing
// else. Anything else counts as unrecorded, for the writer (acquire) and the reader (engineRunning) alike.
function validAccounts(v) {
  if (v === null || typeof v !== 'object' || Array.isArray(v)) return false;
  const keys = Object.keys(v);
  if (v.picked === false) return keys.length === 1;
  return v.picked === true && keys.length === 2 && typeof v.ccRouter === 'string' && v.ccRouter !== '';
}

function readLock(dir) {
  const file = lockFile(dir);
  const type = files.refuseLink(file);
  if (type === 'missing') return null;
  try {
    return fs.readFileSync(file, 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') return null;
    throw err;
  }
}

function isStale(text, { bootId: boot, alive }) {
  const o = parseOwner(text);
  return !o || !sameBoot(o.bootId, boot) || !alive(o.pid);
}

// -> { held: true, nonce } | { held: false, owner: { pid, bootId, since } }
function acquire({ dir, pid, bootId: boot, alive, now, accounts }) {
  if (boot !== null && typeof boot !== 'string') {
    // JSON drops an undefined field, and parseOwner rejects a lock without one: every later contender would take it over.
    const err = new Error('acquire needs a string boot id, or null when none can be read');
    err.code = 'ENGINE_BAD_BOOT_ID';
    throw err;
  }
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const nonce = files.hex(8);
  const mine = JSON.stringify({ pid, bootId: boot, since: files.isoOf(now), nonce, ...(validAccounts(accounts) ? { accounts } : {}) });
  let lost = null;
  for (let attempt = 0; attempt < ACQUIRE_ATTEMPTS; attempt++) {
    files.refuseLink(lockFile(dir));
    if (createExclusive(lockFile(dir), mine)) return { held: true, nonce };
    const stale = readLock(dir);
    if (stale === null) continue; // released between the failed create and the read: try again
    if (!isStale(stale, { bootId: boot, alive })) return { held: false, owner: ownerView(parseOwner(stale)) };
    lost = takeOver({ dir, stale, mine, pid, bootId: boot, alive, nonce, now });
    if (lost.held || lost.final) return lost.held ? { held: true, nonce } : { held: false, owner: lost.owner };
  }
  return { held: false, owner: lost ? lost.owner : ownerView(null) };
}

// Win `lock.take-{hash}` for the stale text, then replace the lock when it still reads as that text. Take files, the
// caller's own included, are removed only once the takeover is settled (renamed, or the lock text turned out different).
// A throw in between leaves them all: a contender that read ours, and finds us gone, goes on to the next name of the
// chain, so freeing this name would let another win it too, and both would rename. The cost: if the caller survives its
// throw, takeover stays refused until it exits; its own retry also meets its own live take file.
function takeOver({ dir, stale, mine, pid, bootId: boot, alive, nonce, now }) {
  const takeText = JSON.stringify({ pid, bootId: boot, since: files.isoOf(now), nonce });
  const dead = [];
  let own = null;
  let name = `lock.take-${hashOf(stale)}`;
  for (let i = 0; i < TAKE_CHAIN_LIMIT && !own; i++) {
    const file = path.join(dir, name);
    if (createExclusive(file, takeText)) { own = file; break; }
    let other;
    try { other = fs.readFileSync(file, 'utf8'); } catch (err) {
      if (err.code === 'ENOENT') continue; // the holder finished between our create and read: same name again
      throw err;
    }
    const o = parseOwner(other);
    if (o && sameBoot(o.bootId, boot) && alive(o.pid)) return { held: false, final: true, owner: ownerView(o) };
    name = `lock.take-${hashOf(other)}`; // its owner is gone: the next name in the chain
    dead.push(file);
  }
  if (!own && dead.length >= TAKE_CHAIN_LIMIT) {
    // Every name of the chain is a take file of a dead owner: nothing here will ever clear them, so say what to remove.
    const err = new Error(`the engine's takeover is stuck: ${dead.length} dead take files in ${dir} (${dead.map((f) => path.basename(f)).join(', ')}); remove them, then start the engine again`);
    err.code = 'ENGINE_TAKEOVER_STUCK';
    err.files = dead.map((f) => path.basename(f));
    throw err;
  }
  if (!own) return { held: false, final: false, owner: ownerView(parseOwner(stale)) };
  const rm = (f) => { try { fs.unlinkSync(f); } catch { /* already gone */ } };
  let outcome;
  const current = readLock(dir);
  if (current === stale) {
    const tmp = files.writeTemp(lockFile(dir), mine);
    try { fs.renameSync(tmp, lockFile(dir)); } catch (err) { rm(tmp); throw err; }
    outcome = { held: true };
  } else {
    // The lock changed under us. Gone, or naming a dead owner: retry from the top; a live owner: it holds the lock.
    const o = current === null ? null : parseOwner(current);
    outcome = current === null || isStale(current, { bootId: boot, alive })
      ? { held: false, final: false, owner: ownerView(o) }
      : { held: false, final: true, owner: ownerView(o) };
  }
  rm(own);
  dead.forEach(rm);
  return outcome;
}

function release({ dir, pid, bootId: boot, nonce }) {
  const text = readLock(dir);
  const o = text === null ? null : parseOwner(text);
  if (!o || o.pid !== pid || o.bootId !== boot || o.nonce !== nonce) return false;
  fs.unlinkSync(lockFile(dir));
  return true;
}

const requestsDir = (dir) => path.join(dir, 'requests');
const REQUEST = /^\d+-[0-9a-f]+\.json$/;

// The names of the hand-over requests that wait, sorted; regular files only (what takeRequests can save and remove).
function pendingRequests(dir) {
  let names = [];
  try { names = fs.readdirSync(requestsDir(dir)); } catch (err) { if (err.code !== 'ENOENT') throw err; }
  return names.filter((n) => REQUEST.test(n) && lstatType(path.join(requestsDir(dir), n)).type === 'file').sort();
}

function writeRequest({ dir, request, now }) {
  const stamp = String(typeof now === 'function' ? +now() : Date.now()).padStart(15, '0');
  const file = path.join(requestsDir(dir), `${stamp}-${files.hex(4)}.json`);
  files.writeAtomic(file, `${JSON.stringify(request)}\n`);
  return file;
}

// Only the lock holder takes requests. `save` is required: it is the engine's own copy of each request, written before
// the file goes, so a throw partway loses nothing that was saved. Every file is read before any is deleted (a read
// error propagates with every file still there); then each request is handed to `save` and deleted in order (a crash
// between leaves it to be taken again); last, the `bad` ones go: a file that does not parse, or an entry that is not a
// regular file (a link is removed, never followed; a directory only when empty), best effort, so one bad entry never
// blocks the others, and one that stays is reported again on the next call. The result is an array of the requests
// with a non-enumerable `bad`.
function removeBestEffort(file) {
  try { fs.unlinkSync(file); return; } catch { /* a directory, or already gone */ }
  try { fs.rmdirSync(file); } catch { /* not empty, or gone */ }
}

// A request is { repo: 'owner/name', numbers: [positive integers, at least one], host (absent is github.com) }. An `unchecked` key written by an
// older `engine once` is ignored. A wrong-shaped one is bad (reported, removed), so `save` only ever sees a request the named list can take.
function requestError(r) {
  if (typeof r.repo !== 'string' || !/^[^/\s]+\/[^/\s]+$/.test(r.repo)) return 'repo must be owner/name';
  if (!Array.isArray(r.numbers) || !r.numbers.length || !r.numbers.every((n) => Number.isInteger(n) && n > 0 && n <= GRAPHQL_INT_MAX)) return 'numbers must be a non-empty array of item numbers';
  if ('host' in r && (typeof r.host !== 'string' || !/^[A-Za-z0-9.-]+(:\d+)?$/.test(r.host))) return 'host must be a host name';
  return null;
}

function takeRequests({ dir, save }) {
  if (typeof save !== 'function') {
    const err = new Error('takeRequests needs save(request, name): the engine\'s own copy, written before the file is deleted');
    err.code = 'ENGINE_SAVE_REQUIRED';
    throw err;
  }
  let names = [];
  try { names = fs.readdirSync(requestsDir(dir)).filter((n) => REQUEST.test(n)).sort(); } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
  const good = [];
  const bad = [];
  for (const name of names) {
    const file = path.join(requestsDir(dir), name);
    const { type, code } = lstatType(file);
    if (type === 'missing') continue;
    if (type === 'unreadable') throw files.fileError('ENGINE_REQUEST_UNREADABLE', `cannot read request ${name}: ${code}`);
    if (type !== 'file') { bad.push({ file: name, error: 'not a regular file' }); continue; }
    let parsed;
    let error = null;
    const text = fs.readFileSync(file, 'utf8');
    try {
      parsed = JSON.parse(text);
      if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) error = 'not an object';
      else error = requestError(parsed);
    } catch (err) { error = files.oneLine(`does not parse as JSON (${err.name})`); } // the engine's message, never the parser's: it quotes file bytes
    if (error) bad.push({ file: name, error }); else good.push({ name, file, parsed });
  }
  const out = [];
  for (const { name, file, parsed } of good) {
    save(parsed, name);
    out.push(parsed);
    try { fs.unlinkSync(file); } catch (err) { if (err.code !== 'ENOENT') throw err; }
  }
  for (const { file } of bad) removeBestEffort(path.join(requestsDir(dir), file));
  Object.defineProperty(out, 'bad', { value: bad, enumerable: false });
  return out;
}

module.exports = { engineDir, bootId, sameBoot, machineId, readMachineId, createExclusive, acquire, validAccounts, release, writeRequest, pendingRequests, takeRequests, parseOwner, TAKE_CHAIN_LIMIT };
