// bin/lib/hooks/checks-count.js — the per-session count of typed `gh pr checks` reads behind gh-read-gate.js's
// hint (#6729). The file is `ct-gh-checks-{sessionId}.json` in the OS temp dir (envTmpdir of the hook env):
// one JSON object, each key a PR number (or `_` for a read that named none) holding the epoch seconds of
// that session's reads inside the window. countCheck drops entries older than the window, appends the
// call and returns how many the key now holds.
//
// The file is read and written the way wait-for/marker.js reads and writes its per-session files: a
// final-component symlink, a non-file, an unreadable, replaced or foreign-owned file is refused (null), and
// the open never follows a symlink or blocks on a FIFO. Every failure returns null: the hint is a courtesy
// and never blocks a command. A lost update between two hooks is accepted.
'use strict';
const fs = require('fs');
const path = require('path');
const ctxLib = require('./context');
const { envTmpdir } = require('../session-tmp');
const { SESSION_ID_RE } = require('../wait-for/marker');
const { lstatType } = require('../path-guard');

const WINDOW_SEC = 300;

function checksCountPath(sessionId, { env } = {}) {
  ctxLib.assertEnvObject(env, 'checksCountPath');
  if (typeof sessionId !== 'string' || !SESSION_ID_RE.test(sessionId)) return null;
  return path.join(envTmpdir(env), 'ct-gh-checks-' + sessionId + '.json');
}

const foreignOwner = (st) => typeof process.getuid === 'function' && BigInt(st.uid) !== BigInt(process.getuid());

// The parsed state object at `p`: {} for a missing file or text that is not a JSON object, null when the
// file may not be trusted.
function readState(p, constants) {
  const leaf = lstatType(p);
  if (leaf.type === 'missing') return {};
  if (leaf.type !== 'file') return null;
  const fd = fs.openSync(p, constants.O_RDONLY | (constants.O_NOFOLLOW || 0) | (constants.O_NONBLOCK || 0));
  let text;
  try {
    const opened = fs.fstatSync(fd, { bigint: true });
    const current = fs.lstatSync(p, { bigint: true });
    if (!opened.isFile() || opened.dev !== current.dev || opened.ino !== current.ino) return null;
    if (foreignOwner(opened)) return null;
    text = fs.readFileSync(fd, 'utf8');
  } finally {
    fs.closeSync(fd);
  }
  try {
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

// countCheck(sessionId, key, { env, nowSec, windowSec, constants }) -> the number of reads under `key` inside
// the window, this one included, or null.
function countCheck(sessionId, key, { env, nowSec, windowSec = WINDOW_SEC, constants = fs.constants } = {}) {
  const p = checksCountPath(sessionId, { env });
  if (p === null) return null;
  try {
    const state = readState(p, constants);
    if (state === null) return null;
    const kept = {};
    for (const [k, v] of Object.entries(state)) {
      const times = Array.isArray(v) ? v.filter((t) => Number.isFinite(t) && t >= nowSec - windowSec) : [];
      if (times.length) kept[k] = times;
    }
    kept[key] = [...(kept[key] || []), nowSec];
    // No O_TRUNC: a file someone else owns is refused before it is emptied, then truncated through the fd.
    const fd = fs.openSync(p, constants.O_WRONLY | constants.O_CREAT | (constants.O_NOFOLLOW || 0) | (constants.O_NONBLOCK || 0), 0o600);
    try {
      if (foreignOwner(fs.fstatSync(fd))) return null;
      fs.ftruncateSync(fd, 0);
      fs.writeSync(fd, JSON.stringify(kept));
    } finally {
      fs.closeSync(fd);
    }
    return kept[key].length;
  } catch {
    return null;
  }
}

module.exports = { checksCountPath, countCheck, WINDOW_SEC };
