'use strict';
// The test container's state folder (default ~/.claude-tweaks/test-container/, override
// CT_TEST_CONTAINER_STATE_DIR):
//   state.json  routing, mount, image and docker facts, and the set-up step's last written result
//   setup.lock  the set-up lock: { pid, at }, held while a writer works
//   setup.log   the set-up step's log
//
// Writers (`on`, `off`, `setup`) write state.json only while they hold setup.lock, as a temporary
// file in the folder followed by a rename. Readers take no lock: the rename means they see the old
// file or the new one, never a partial one.
//
// Residual risk: taking over a dead owner's lock moves it aside, and if the moved file turns out to
// be a live owner's (a faster taker replaced the stale lock first), it is put back with a link. When
// that put-back finds a third process created the lock in between, two holders exist once.
// `lock.write` checks that setup.lock still names this pid before every write, so the holder that
// lost the file writes nothing.
//
// A second residual risk: an owner whose lock a taker moves aside for a moment (the taker read the
// owner as dead, then found it alive and is putting the file back) reads `stillHeld` false for that
// moment, its write throws LOCK_LOST, and its release is skipped; the lock is reclaimed once that pid
// is dead.
//
// Debris of a process killed mid-write is swept: `writeState` (it runs under the lock) removes other
// `state.json.*.tmp` files before it writes, and taking the lock removes `setup.lock.*.new` and
// `setup.lock.stale.*` files whose embedded pid is not alive (a live pid's may be mid-take). When two
// processes hold the lock for a moment (the first residual risk), removing the other's temporary state
// file makes its rename fail, and it then writes nothing.
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { isPidAlive } = require('../plugin/bin/lib/suite-slot.js');

const POLL_MS = 250;

function stateDir(env = process.env) {
  const v = env.CT_TEST_CONTAINER_STATE_DIR;
  if (typeof v === 'string' && v !== '') return v;
  return path.join(os.homedir(), '.claude-tweaks', 'test-container');
}

function paths(dir) {
  return {
    dir,
    state: path.join(dir, 'state.json'),
    lock: path.join(dir, 'setup.lock'),
    log: path.join(dir, 'setup.log'),
  };
}

function emptyState() {
  return { v: 1, routing: { on: false, since: null }, mount: null, image: null, docker: null, setup: null };
}

function readState(dir = stateDir()) {
  let text;
  try {
    text = fs.readFileSync(paths(dir).state, 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') return null;
    throw err;
  }
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (_) {
    return { unknownVersion: true };
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed) || parsed.v !== 1) {
    return { unknownVersion: true };
  }
  return parsed;
}

function rand() {
  return crypto.randomBytes(6).toString('hex');
}

function writeState(state, dir = stateDir()) {
  fs.mkdirSync(dir, { recursive: true });
  const p = paths(dir);
  for (const name of fs.readdirSync(dir)) {
    if (/^state\.json\..*\.tmp$/.test(name)) unlinkQuiet(path.join(dir, name));
  }
  const tmp = path.join(dir, `state.json.${process.pid}.${rand()}.tmp`);
  try {
    fs.writeFileSync(tmp, `${JSON.stringify({ ...state, v: 1 }, null, 2)}\n`);
    fs.renameSync(tmp, p.state);
  } catch (err) {
    unlinkQuiet(tmp);
    throw err;
  }
}

function unlinkQuiet(p) {
  try {
    fs.unlinkSync(p);
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
}

// Parses lock text into { pid, at }; pid is null unless it is a positive integer.
function parseLock(text) {
  let held = null;
  try {
    held = JSON.parse(text);
  } catch (_) {
    held = null;
  }
  if (held && typeof held === 'object' && Number.isInteger(held.pid) && held.pid > 0) {
    return { pid: held.pid, at: typeof held.at === 'string' ? held.at : null };
  }
  return { pid: null, at: null };
}

function ownerOf(file, isAlive) {
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') return null;
    throw err;
  }
  const { pid, at } = parseLock(text);
  return { pid, at, alive: pid !== null && isAlive(pid) };
}

function readLockOwner(dir, { isAlive = isPidAlive } = {}) {
  return ownerOf(paths(dir).lock, isAlive);
}

// Creates setup.lock holding { pid, at }: the content is written to a temporary name and linked
// into place, so the lock is never visible empty. False when someone holds it.
function createLock(p, pid, now) {
  const tmp = `${p.lock}.${process.pid}.${rand()}.new`;
  fs.writeFileSync(tmp, JSON.stringify({ pid, at: new Date(now()).toISOString() }));
  try {
    fs.linkSync(tmp, p.lock);
    return true;
  } catch (err) {
    if (err.code === 'EEXIST') return false;
    throw err;
  } finally {
    unlinkQuiet(tmp);
  }
}

// One attempt to own the lock. Returns { taken: true } or { taken: false, owner }.
function tryAcquire(p, { pid, now, isAlive, hooks }) {
  for (;;) {
    if (createLock(p, pid, now)) return { taken: true };
    const owner = ownerOf(p.lock, isAlive);
    if (owner === null) continue; // released between our create and our read
    if (owner.alive) return { taken: false, owner };
    if (hooks && typeof hooks.afterRead === 'function') hooks.afterRead();
    // Never remove-then-create: move the stale file aside, so a taker that replaced it first is
    // noticed on the re-read below instead of being deleted.
    const moved = `${p.lock}.stale.${process.pid}.${rand()}`;
    try {
      fs.renameSync(p.lock, moved);
    } catch (err) {
      if (err.code === 'ENOENT') continue; // another taker moved it
      throw err;
    }
    const movedOwner = ownerOf(moved, isAlive);
    if (movedOwner !== null && movedOwner.alive) {
      // A faster taker had replaced the stale lock and we moved its live one: put it back.
      try {
        fs.linkSync(moved, p.lock);
      } catch (err) {
        if (err.code !== 'EEXIST') {
          unlinkQuiet(moved);
          throw err;
        }
        // a third process created the lock in between: the residual risk in the header comment
      }
      unlinkQuiet(moved);
      return { taken: false, owner: movedOwner };
    }
    unlinkQuiet(moved);
  }
}

// Removes the files a process killed mid-take left: `setup.lock.{pid}.{rand}.new` and
// `setup.lock.stale.{pid}.{rand}` whose pid is not alive. A live pid's file may be mid-take, so it stays.
function sweepLockDebris(p, isAlive) {
  for (const name of fs.readdirSync(p.dir)) {
    const m = /^setup\.lock\.(?:(\d+)\.[0-9a-f]+\.new|stale\.(\d+)\.[0-9a-f]+)$/.exec(name);
    if (!m) continue;
    if (!isAlive(Number(m[1] || m[2]))) unlinkQuiet(path.join(p.dir, name));
  }
}

function lockNamesPid(p, pid) {
  const owner = ownerOf(p.lock, () => false);
  return owner !== null && owner.pid === pid;
}

async function withSetupLock(fn, opts = {}) {
  const {
    dir = stateDir(),
    pid = process.pid,
    now = Date.now,
    isAlive = isPidAlive,
    waitMs = 0,
    sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    onHeld,
    signal,
    hooks,
  } = opts;
  const p = paths(dir);
  fs.mkdirSync(dir, { recursive: true });
  const limit = now() + waitMs;
  const announced = new Set();
  let result;
  let lastTry = false;
  for (;;) {
    result = tryAcquire(p, { pid, now, isAlive, hooks });
    if (result.taken) break;
    if (waitMs <= 0 || lastTry) return result;
    if (signal && signal.aborted) return { ...result, aborted: true };
    if (typeof onHeld === 'function' && !announced.has(result.owner.pid)) {
      announced.add(result.owner.pid);
      onHeld(result.owner);
    }
    await sleep(POLL_MS);
    if (signal && signal.aborted) return { ...result, aborted: true };
    // One more attempt after the final sleep, then not taken.
    if (now() > limit) lastTry = true;
  }
  sweepLockDebris(p, isAlive);
  const lock = {
    stillHeld: () => lockNamesPid(p, pid),
    write(state) {
      if (!lockNamesPid(p, pid)) {
        const err = new Error('setup.lock no longer names this process');
        err.code = 'LOCK_LOST';
        throw err;
      }
      writeState(state, dir);
    },
  };
  try {
    return { taken: true, value: await fn(lock) };
  } finally {
    if (lockNamesPid(p, pid)) unlinkQuiet(p.lock);
  }
}

module.exports = { stateDir, paths, emptyState, readState, writeState, readLockOwner, withSetupLock };
