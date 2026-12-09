'use strict';
// The machine lane watcher's shell claim (#6857): finds the held call's shell among the session's
// children and claims it, one watcher per shell, through an exclusive-create claim file and a
// stale-takeover lock.
const crypto = require('node:crypto');
const nodeFs = require('node:fs');
const path = require('node:path');
const { listProcesses } = require('./proc-read');

const TAKEOVER_LOCK_STALE_MS = 10000;

// The call text as a shell's command line may print it: verbatim, with each ' as '"'"' or as '\'',
// then each of those with every newline as the four characters \012.
function callTextForms(callText) {
  const base = [callText, callText.replace(/'/g, "'\"'\"'"), callText.replace(/'/g, "'\\''")];
  const all = base.concat(base.map((f) => f.replace(/\n/g, '\\012')));
  return Array.from(new Set(all));
}

// Lowest pid among the session's direct children whose command holds the call text as the shell
// form's whole eval argument (eval '<form>' <); only when none does, the lowest whose command holds
// it anywhere, so a longer concurrent call that contains this one is not claimed first.
function findShell({ sessionPid, callText, processes, claimed }) {
  const forms = callTextForms(callText).filter((f) => f !== '');
  if (!forms.length) return null;
  const anchored = forms.map((f) => "eval '" + f + "' <");
  let best = null;
  let bestAnchored = null;
  for (const p of processes) {
    if (p.ppid !== sessionPid || claimed.has(p.pid)) continue;
    if (!forms.some((f) => p.command.includes(f))) continue;
    if (best === null || p.pid < best) best = p.pid;
    if (anchored.some((f) => p.command.includes(f)) && (bestAnchored === null || p.pid < bestAnchored)) bestAnchored = p.pid;
  }
  return bestAnchored !== null ? bestAnchored : best;
}

function claimPath(claimsDir, shellPid) {
  return path.join(claimsDir, 'shell-' + shellPid + '.claim');
}

// The takeover lock and its break markers ("lock files"): an exclusive create holding
// { v: 1, watcherPid, nonce, claimedAt }. claimedAt is the real time of the create, never the caller's
// now: acquireShell reuses one now across shells and listings, so a stamp from it could make a held
// lock look old. A reader judges age against its own now, which can only lag, so a lagging reader only
// waits longer.
const LOCK_NONCE = /^[0-9a-f]{16}$/;

function createExclusive(target, body, fsImpl) {
  try {
    fsImpl.writeFileSync(target, JSON.stringify(body), { flag: 'wx' });
    return true;
  } catch (e) {
    if (e && e.code === 'EEXIST') return false;
    throw e;
  }
}

// A lock file's identity and the time it was taken: its nonce and claimedAt, else (an older or
// half-written file) its inode, size and mtime, with claimedAt or the mtime as the time. Content and
// stat come from one open file, so they describe the same file. null when missing or unreadable.
function lockIdentity(target, fsImpl) {
  let fd;
  try {
    fd = fsImpl.openSync(target, 'r');
  } catch (_e) {
    return null;
  }
  try {
    const st = fsImpl.fstatSync(fd);
    let body = null;
    try { body = JSON.parse(fsImpl.readFileSync(fd, 'utf8')); } catch (_e) { /* identity from stat */ }
    const stamp = body && typeof body === 'object' ? Date.parse(body.claimedAt) : NaN;
    if (LOCK_NONCE.test(body && body.nonce) && !Number.isNaN(stamp)) return { id: 'n' + body.nonce, since: stamp };
    return { id: 's' + st.ino + '-' + st.size + '-' + String(st.mtimeMs).replace('.', '_'), since: Number.isNaN(stamp) ? st.mtimeMs : stamp };
  } catch (_e) {
    return null;
  } finally {
    try { fsImpl.closeSync(fd); } catch (_e) { /* closed */ }
  }
}

// Remove a lock file only while it still carries this holder's nonce.
function releaseLock(target, nonce, fsImpl) {
  try {
    if (JSON.parse(fsImpl.readFileSync(target, 'utf8')).nonce === nonce) fsImpl.unlinkSync(target);
  } catch (_e) { /* gone or not ours */ }
}

// Take a lock file; one that exists and is older than TAKEOVER_LOCK_STALE_MS is broken and the
// create tried once more. Breaking identity I of <target>: only the creator of the break marker
// <target>.break-<I> may remove I, and it removes <target> only while <target> still carries I, so
// two breakers of one old lock never remove a lock someone took after it. The marker is a lock file
// too: its creator removes it at once, and one left by a breaker that died is itself broken once old
// (the lock, its marker, and the marker's own break marker: depth 0, 1, 2). The depth-2 marker is only
// ever created, never broken: one left by a dead breaker keeps that shell unclaimable until the tmp dir
// clears (out of model, like the SIGSTOPped holder in claimShell's comment). A marker for an identity
// already gone is inert: that identity never returns.
function takeLock(target, body, nowMs, fsImpl, depth) {
  if (createExclusive(target, body, fsImpl)) return true;
  if (depth > 1) return false;
  const seen = lockIdentity(target, fsImpl);
  if (!seen || !(nowMs - seen.since > TAKEOVER_LOCK_STALE_MS)) return false;
  const marker = target + '.break-' + seen.id;
  const breaker = { ...body, nonce: crypto.randomBytes(8).toString('hex'), claimedAt: new Date().toISOString() };
  if (!takeLock(marker, breaker, nowMs, fsImpl, depth + 1)) return false;
  try {
    const now = lockIdentity(target, fsImpl);
    if (now && now.id === seen.id) {
      try { fsImpl.unlinkSync(target); } catch (_e) { /* gone */ }
    }
  } finally {
    releaseLock(marker, breaker.nonce, fsImpl);
  }
  return createExclusive(target, body, fsImpl);
}

const UNREADABLE = Symbol('unreadable');
function readClaim(file, fsImpl) {
  try {
    return fsImpl.readFileSync(file, 'utf8');
  } catch (e) {
    return e && e.code === 'ENOENT' ? null : UNREADABLE;
  }
}

function freshListing() {
  return listProcesses();
}

// One watcher per shell: an exclusive create. When the create finds a claim, its bytes C0 are read and
// a listing is taken after that read (listProcesses, the real process list unless injected; never the
// caller's snapshot). A watcher exists before it writes its claim, so when that listing lacks C0's
// watcherPid or shows it running something other than lane-watcher.js, C0's writer is gone for good
// and C0 stays stale for as long as those bytes stay put. A stale claim is replaced under a takeover
// lock: holding it, the claim is read again, and only when it still holds C0's bytes (or is gone) is it
// deleted and the create tried once more (losing that create means taken). Other bytes are a newer
// claim: taken. Every claim delete happens under the lock and only of bytes judged stale; no listing
// runs under the lock, so it is held for a few file calls. A lock held by another watcher means taken
// (one unmeasured call, never two watchers) until it is older than TAKEOVER_LOCK_STALE_MS (takeLock).
// An unreadable or unparseable claim is held, never deleted. Out of model: a watcher stopped (SIGSTOP)
// for longer than TAKEOVER_LOCK_STALE_MS between two of those file calls can have its lock broken.
function claimShell({ claimsDir, shellPid, watcherPid, listProcesses: listing = freshListing, now, fsImpl = nodeFs }) {
  const file = claimPath(claimsDir, shellPid);
  const nowMs = new Date(now).getTime();
  const mine = { v: 1, watcherPid, shellPid, claimedAt: new Date(nowMs).toISOString() };
  if (createExclusive(file, mine, fsImpl)) return true;
  const seen = readClaim(file, fsImpl);
  if (seen === null) return createExclusive(file, mine, fsImpl);
  if (seen === UNREADABLE) return false;
  let held;
  try { held = JSON.parse(seen); } catch (_e) { return false; }
  if (!held || typeof held !== 'object') return false;
  const owner = listing().find((p) => p.pid === held.watcherPid);
  if (owner && owner.command.includes('lane-watcher.js')) return false;
  const lock = file + '.takeover';
  const key = { v: 1, watcherPid, nonce: crypto.randomBytes(8).toString('hex'), claimedAt: new Date().toISOString() };
  if (!takeLock(lock, key, nowMs, fsImpl, 0)) return false;
  try {
    const again = readClaim(file, fsImpl);
    if (again !== null && again !== seen) return false;
    if (again !== null) {
      try { fsImpl.unlinkSync(file); } catch (e) { if (!e || e.code !== 'ENOENT') throw e; }
    }
    return createExclusive(file, mine, fsImpl);
  } finally {
    releaseLock(lock, key.nonce, fsImpl);
  }
}

// Remove this watcher's claim, and only a claim that parses and holds this watcherPid.
function releaseClaim({ claimsDir, shellPid, watcherPid, fsImpl = nodeFs }) {
  const file = claimPath(claimsDir, shellPid);
  try {
    const held = JSON.parse(fsImpl.readFileSync(file, 'utf8'));
    if (!held || held.watcherPid !== watcherPid) return false;
    fsImpl.unlinkSync(file);
    return true;
  } catch (_e) {
    return false;
  }
}

// Find the call's shell and claim it; a refused shell is set aside and the next one tried. At most
// one pass per process (plus one), so a findShell that repeats a pid cannot spin.
function acquireShell({ sessionPid, callText, processes, listProcesses: listing, claimsDir, watcherPid, now, fsImpl, findShellImpl = findShell }) {
  const claimed = new Set();
  for (let i = 0; i <= processes.length; i++) {
    const pid = findShellImpl({ sessionPid, callText, processes, claimed });
    if (pid === null) return null;
    if (claimShell({ claimsDir, shellPid: pid, watcherPid, listProcesses: listing, now, fsImpl })) return pid;
    claimed.add(pid);
  }
  return null;
}

module.exports = {
  TAKEOVER_LOCK_STALE_MS, callTextForms, findShell, claimShell, acquireShell, claimPath, releaseClaim, releaseLock,
};
