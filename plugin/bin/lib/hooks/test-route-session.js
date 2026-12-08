'use strict';

// bin/lib/hooks/test-route-session.js — test routing's per-session store (#6630): the session file
// `claude-tweaks-test-route-<id>.json` under envTmpdir(env), its routing-off marker
// `claude-tweaks-test-route-<id>.off` beside it, the one builder of a new session's object, and the
// not-found matcher that turns routing off. A leaf: test-route.js, test-route-gate.js (the prefilter's
// gate), session-start.js, permission-denied.js and post-tool-use-failure.js read and write the session
// through it, so none of them loads the decision module for the file alone.
//
// Every open goes through bin/lib/session-file (readOwnedText, openOwned): the names are predictable and
// the temp dir may be shared, so a symlink, a FIFO or a file another user owns at either path is refused,
// never followed or blocked on. A refused or unreadable session file reads as no session, and a write
// over one is skipped (false); nothing here throws past its caller or blocks a hook.
//
// Routing off is permanent and race-proof. The marker is created exclusively (O_EXCL) and never
// deleted, and readSession reads a session whose marker exists as `routing: "off"` whatever its JSON
// holds, so a write that read "on" before the marker existed cannot bring routing back. The JSON keeps
// its `routing: "off"` too (written by turnRoutingOff and kept by every later merge), so a reader on
// the previous release, which reads the JSON alone, still sees it. Only the caller whose exclusive create
// succeeded prints the one routing-off line.
//
// writeSession merges under a compare-and-swap: it reads the file, merges the patch (declaredWords one
// entry per checkout root, so a patch adds or replaces its own roots and keeps every other), writes an
// exclusively created temp sibling, reads the file again, and renames only when the text is unchanged;
// a changed file is merged again (WRITE_ATTEMPTS in all). The window left is the one between that second
// read and the rename; a write lost there costs one declared-words cache miss, and the marker covers
// routing.
//
// Top-level requires stay at fs, path and ../session-tmp: the prefilter loads this module through
// test-route-gate.js on Bash calls with no other covered word, and on a failed call that names
// ct-test-run. ../session-file, ../atomic-write and ../plugin-version load inside the function that needs
// them. No `process.env`, `process.cwd()` or `os.tmpdir()`: a missing `env` throws.

const fs = require('fs');
const path = require('path');
const { envTmpdir, resolveSessionId } = require('../session-tmp');

const FILE_PREFIX = 'claude-tweaks-test-route-';
const WRITE_ATTEMPTS = 4;

// bash `bash: ct-test-run: command not found`, zsh `zsh: command not found: ct-test-run`, dash `sh: 1: ct-test-run: not found`.
const TEST_RUN_NOT_FOUND_RE = /(?:^|[\s:])ct-test-run: (?:command )?not found|command not found: ct-test-run(?:\s|$)/;

function requireEnv(env, who) {
  if (env === null || typeof env !== 'object') throw new TypeError(`${who}: env is required`);
  return env;
}

function isPlainObject(v) {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

// The session id when it is one session-file's SESSION_ID_RE allows in a name, else null.
function plainId(sessionId) {
  const id = resolveSessionId(sessionId);
  if (!id) return null;
  const { SESSION_ID_RE } = require('../session-file');
  return SESSION_ID_RE.test(id) ? id : null;
}

// The session's file named `<prefix><id><extension>` under envTmpdir(env), or null for an empty id or
// one that is not a plain name.
function sessionPath(sessionId, env, extension) {
  requireEnv(env, 'test-route');
  const id = plainId(sessionId);
  return id ? path.join(envTmpdir(env), `${FILE_PREFIX}${id}${extension}`) : null;
}

function sessionFilePath(sessionId, env) {
  return sessionPath(sessionId, env, '.json');
}

// The session's routing-off marker beside its file, or null when the file has no path.
function offMarkerPath(sessionId, env) {
  return sessionPath(sessionId, env, '.off');
}

function ownedText(p) {
  return require('../session-file').readOwnedText(p);
}

// Whether this user's marker exists as a plain file. A refused marker (a symlink, a FIFO, another
// user's file) is no marker.
function markerSet(marker) {
  try {
    return ownedText(marker) !== null;
  } catch {
    return false;
  }
}

function parseSession(text) {
  if (typeof text !== 'string') return null;
  try {
    const value = JSON.parse(text);
    return isPlainObject(value) ? value : null;
  } catch {
    return null;
  }
}

// The session file's object, or null when it is missing, refused, not JSON or not an object; with
// `routing: "off"` whenever the session's marker exists (`{ routing: "off" }` alone when the file is
// missing, refused or unreadable).
function readSession(sessionId, env) {
  const file = sessionFilePath(sessionId, env);
  if (!file) return null;
  let value = null;
  try {
    value = parseSession(ownedText(file));
  } catch {
    value = null;
  }
  if (markerSet(offMarkerPath(sessionId, env))) return { ...(value || {}), routing: 'off' };
  return value;
}

// `patch` over `current`: declaredWords merged per checkout root, and a routing already off (in the
// JSON or by the marker) kept off whatever the patch says (Planning Decision 13).
function mergeSession(current, patch, off) {
  const next = { ...current, ...patch };
  if (isPlainObject(patch.declaredWords)) {
    next.declaredWords = { ...(isPlainObject(current.declaredWords) ? current.declaredWords : {}), ...patch.declaredWords };
  }
  if (off || current.routing === 'off') next.routing = 'off';
  return next;
}

// An exclusively created, owner-only temp sibling of `file` holding `text`; its path.
function writeTemp(file, text) {
  const { openOwned } = require('../session-file');
  const tmp = `${file}.tmp-${process.pid}-${Math.random().toString(36).slice(2, 10)}`;
  const fd = openOwned(tmp, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL);
  try {
    fs.writeFileSync(fd, text);
  } catch (err) {
    fs.closeSync(fd);
    try { fs.unlinkSync(tmp); } catch { /* best-effort */ }
    throw err;
  }
  fs.closeSync(fd);
  return tmp;
}

// Read-modify-write of the session file with `patch` merged over what is there (mergeSession), under
// the compare-and-swap in the header. false when the file has no path, the patch is no object, the
// file is refused, every attempt saw the file change, or any step fails. `deps.readText(p)` replaces
// the owned read in tests (the text, null when missing; a throw is a refusal).
function writeSession(sessionId, env, patch, deps = {}) {
  const file = sessionFilePath(sessionId, env);
  if (!file || !isPlainObject(patch)) return false;
  const readText = deps.readText || ownedText;
  const marker = offMarkerPath(sessionId, env);
  try {
    const { renameWithRetry } = require('../atomic-write');
    for (let attempt = 0; attempt < WRITE_ATTEMPTS; attempt += 1) {
      const before = readText(file);
      const next = mergeSession(parseSession(before) || {}, patch, markerSet(marker));
      const tmp = writeTemp(file, `${JSON.stringify(next)}\n`);
      let unchanged = false;
      try {
        unchanged = readText(file) === before;
      } catch {
        unchanged = false;
      }
      try {
        if (unchanged) {
          renameWithRetry(tmp, file);
          return true;
        }
      } finally {
        if (!unchanged) {
          try { fs.unlinkSync(tmp); } catch { /* best-effort */ }
        }
      }
    }
    return false;
  } catch {
    return false;
  }
}

// Creates the marker exclusively: 'created', 'exists' (this user's marker was already there) or
// 'failed' (no path, a refused file in the way, or any other failure).
function createMarker(marker) {
  if (!marker) return 'failed';
  try {
    const { openOwned } = require('../session-file');
    fs.closeSync(openOwned(marker, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL));
    return 'created';
  } catch (err) {
    if (err && err.code === 'EEXIST' && markerSet(marker)) return 'exists';
    return 'failed';
  }
}

// Turns routing off for the session for good: the marker, then the JSON (`patch` with `routing: "off"`).
// true when this caller is the one that prints the routing-off line: its exclusive create made the
// marker, or (no marker could be made) its JSON write landed. false when the marker was already there.
function turnRoutingOff(sessionId, env, patch = {}, deps = {}) {
  if (!sessionFilePath(sessionId, env)) return false;
  const made = createMarker(offMarkerPath(sessionId, env));
  if (made === 'exists') return false;
  const wrote = writeSession(sessionId, env, { ...(isPlainObject(patch) ? patch : {}), routing: 'off' }, deps);
  return made === 'created' || wrote;
}

// A new session's object: routing on with an empty declared-words cache, the plugin folder and build.
function initialSession(env) {
  requireEnv(env, 'test-route initialSession');
  const { resolvePluginVersion } = require('../plugin-version');
  return { v: 1, pluginRoot: env.CLAUDE_PLUGIN_ROOT, build: resolvePluginVersion(env), routing: 'on', declaredWords: {} };
}

module.exports = {
  sessionFilePath,
  offMarkerPath,
  readSession,
  writeSession,
  turnRoutingOff,
  initialSession,
  requireEnv,
  isPlainObject,
  TEST_RUN_NOT_FOUND_RE,
};
