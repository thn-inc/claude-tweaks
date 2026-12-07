// bin/lib/hooks/checks-count.js — the per-session count of typed `gh pr checks` reads behind gh-read-gate.js's
// hint (#6729). The file is `ct-gh-checks-{sessionId}.json` in the OS temp dir (envTmpdir of the hook env):
// one JSON object, each key a PR number (or `_` for a read that named none) holding the epoch seconds of
// that session's reads inside the window. countCheck drops entries older than the window, appends the
// call and returns how many the key now holds.
//
// The file is read and written through session-file/index.js, the safe open wait-for/marker.js's
// per-session files share: a final-component symlink, a non-file, an unreadable, replaced or foreign-owned
// file is refused (null), and the open never follows a symlink or blocks on a FIFO. Every failure returns
// null: the hint is a courtesy and never blocks a command. A lost update between two hooks is accepted.
'use strict';
const fs = require('fs');
const path = require('path');
const ctxLib = require('./context');
const { envTmpdir } = require('../session-tmp');
const { SESSION_ID_RE, readOwnedText, openOwned } = require('../session-file');

const WINDOW_SEC = 300;

function checksCountPath(sessionId, { env } = {}) {
  ctxLib.assertEnvObject(env, 'checksCountPath');
  if (typeof sessionId !== 'string' || !SESSION_ID_RE.test(sessionId)) return null;
  return path.join(envTmpdir(env), 'ct-gh-checks-' + sessionId + '.json');
}

// The parsed state object at `p`: {} for a missing file or text that is not a JSON object. A file that may
// not be trusted throws readOwnedText's refusal, which countCheck turns into null.
function readState(p, constants) {
  const text = readOwnedText(p, { constants });
  if (text === null) return {};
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
    const kept = {};
    for (const [k, v] of Object.entries(state)) {
      const times = Array.isArray(v) ? v.filter((t) => Number.isFinite(t) && t >= nowSec - windowSec) : [];
      if (times.length) kept[k] = times;
    }
    kept[key] = [...(kept[key] || []), nowSec];
    // No O_TRUNC: openOwned refuses a file someone else owns before it is emptied, then it is truncated through the fd.
    const fd = openOwned(p, constants.O_WRONLY | constants.O_CREAT, { constants });
    try {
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
