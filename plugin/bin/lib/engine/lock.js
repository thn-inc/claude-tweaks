'use strict';
// The engine's machine lock (#6384): exactly one engine process per machine. Contract:
//  - `lock` holds {pid, bootId, since, nonce}. An absent lock is taken by writing a temporary file and hard-linking it
//    to `lock` (EEXIST: lost), so no reader ever sees an empty lock.
//  - A stale lock (its pid not alive, another boot id, or text that does not parse) is taken over by name: the
//    contender creates `lock.take-{hash of the exact stale text}` exclusively. When that name exists and its owner is
//    dead it tries `lock.take-{hash of that file's text}`, and so on, so each name is won by one process only; a live
//    owner there means held: false. The winner re-reads `lock` and renames its own over it only when the text is still
//    the stale one; otherwise it removes its take file and reports held: false. No "unlink then create".
//  - release removes the lock only when pid, boot id and nonce are the caller's own.
// Hand-over requests live in `requests/`, one JSON file each, consumed exactly once (a rename claims a file).
// `bootId` reads the machine's boot through injected deps (no child_process here). Windows is not a target for the
// lock; the module loads and the pure parts work anywhere.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const files = require('./files');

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

// deps: { platform, exec(cmd, args) -> string, readFile(path) -> string }. A boot that cannot be read yields
// 'unknown', which compares equal to itself: the pid check then carries the staleness alone.
function bootId({ platform = process.platform, exec: runCommand, readFile = (f) => fs.readFileSync(f, 'utf8') } = {}) {
  if (platform === 'darwin' && typeof runCommand === 'function') {
    try {
      const out = String(runCommand('sysctl', ['-n', 'kern.boottime'])).trim();
      const m = /sec\s*=\s*(\d+)/.exec(out);
      if (m) return m[1];
      if (out) return out;
    } catch { /* fall through to the Linux source */ }
  }
  try {
    const id = String(readFile('/proc/sys/kernel/random/boot_id')).trim();
    if (id) return id;
  } catch { /* no boot id on this platform */ }
  return 'unknown';
}

const hashOf = (text) => crypto.createHash('sha1').update(text).digest('hex').slice(0, 16);
const toIso = (now) => {
  const v = typeof now === 'function' ? now() : now;
  return (v instanceof Date ? v : new Date(v === undefined ? Date.now() : v)).toISOString();
};

function parseOwner(text) {
  try {
    const o = JSON.parse(text);
    if (o && typeof o === 'object' && Number.isInteger(o.pid) && typeof o.bootId === 'string') return o;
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

const ownerView = (o) => (o ? { pid: o.pid, bootId: o.bootId, since: o.since } : { pid: null, bootId: null, since: null });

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
  return !o || o.bootId !== boot || !alive(o.pid);
}

// -> { held: true, nonce } | { held: false, owner: { pid, bootId, since } }
function acquire({ dir, pid, bootId: boot, alive, now }) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const nonce = files.hex(8);
  const mine = JSON.stringify({ pid, bootId: boot, since: toIso(now), nonce });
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

// Win `lock.take-{hash}` for the stale text, then replace the lock when it still reads as that text.
function takeOver({ dir, stale, mine, pid, bootId: boot, alive, nonce, now }) {
  const takeText = JSON.stringify({ pid, bootId: boot, since: toIso(now), nonce });
  const created = [];
  const cleanup = () => created.forEach((f) => { try { fs.unlinkSync(f); } catch { /* already gone */ } });
  let name = `lock.take-${hashOf(stale)}`;
  let won = false;
  for (let i = 0; i < TAKE_CHAIN_LIMIT && !won; i++) {
    const file = path.join(dir, name);
    if (createExclusive(file, takeText)) { created.push(file); won = true; break; }
    let other;
    try { other = fs.readFileSync(file, 'utf8'); } catch (err) {
      if (err.code === 'ENOENT') continue; // the holder finished between our create and read: same name again
      throw err;
    }
    const o = parseOwner(other);
    if (o && o.bootId === boot && alive(o.pid)) return { held: false, final: true, owner: ownerView(o) };
    name = `lock.take-${hashOf(other)}`; // its owner is gone: the next name in the chain
    created.push(file); // a dead owner's file is ours to remove once we hold the chain's end
  }
  if (!won) { created.length = 0; return { held: false, final: false, owner: ownerView(parseOwner(stale)) }; }
  try {
    const now2 = readLock(dir);
    if (now2 === stale) {
      const tmp = files.writeTemp(lockFile(dir), mine);
      try { fs.renameSync(tmp, lockFile(dir)); } catch (err) { try { fs.unlinkSync(tmp); } catch { /* gone */ } throw err; }
      return { held: true };
    }
    return { held: false, final: true, owner: ownerView(now2 === null ? null : parseOwner(now2)) };
  } finally {
    cleanup();
  }
}

function release({ dir, pid, bootId: boot, nonce }) {
  const text = readLock(dir);
  const o = text === null ? null : parseOwner(text);
  if (!o || o.pid !== pid || o.bootId !== boot || o.nonce !== nonce) return false;
  fs.unlinkSync(lockFile(dir));
  return true;
}

const requestsDir = (dir) => path.join(dir, 'requests');

function writeRequest({ dir, request, now }) {
  const stamp = String(typeof now === 'function' ? +now() : Date.now()).padStart(15, '0');
  const file = path.join(requestsDir(dir), `${stamp}-${files.hex(4)}.json`);
  files.writeAtomic(file, `${JSON.stringify(request)}\n`);
  return file;
}

// Each file is claimed by a rename, so two takers never both read one. The result is an array of the requests, with
// a non-enumerable `bad`: the files that did not parse (deleted).
function takeRequests({ dir }) {
  const out = [];
  const bad = [];
  let names = [];
  try { names = fs.readdirSync(requestsDir(dir)).filter((n) => /^\d+-[0-9a-f]+\.json$/.test(n)).sort(); } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
  for (const name of names) {
    const file = path.join(requestsDir(dir), name);
    const claimed = `${file}.taking-${process.pid}-${files.hex(4)}`;
    try { fs.renameSync(file, claimed); } catch (err) {
      if (err.code === 'ENOENT') continue; // another taker has it
      throw err;
    }
    try {
      if (files.refuseLink(claimed) !== 'file') throw new Error('not a regular file');
      const parsed = JSON.parse(fs.readFileSync(claimed, 'utf8'));
      if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('not an object');
      out.push(parsed);
    } catch (err) {
      bad.push({ file: name, error: err.message });
    } finally {
      try { fs.rmSync(claimed, { force: true }); } catch { /* best effort */ }
    }
  }
  Object.defineProperty(out, 'bad', { value: bad, enumerable: false });
  return out;
}

module.exports = { engineDir, bootId, acquire, release, writeRequest, takeRequests, parseOwner, TAKE_CHAIN_LIMIT };
