'use strict';

// bin/lib/session-file — the safe open of a per-session file in the OS temp dir, shared by
// wait-for/marker.js (the stops and waits files), hooks/checks-count.js (the gh pr checks count) and
// hooks/test-route-session.js (the test-route session file and its routing-off marker).
//
// The file names hold the session id, so SESSION_ID_RE is the one pattern an id must match before it
// is put in a name. The names are predictable and the temp dir may be shared with another user, so a
// file that user created first is refused on both sides: a reader would take their lines for ours, and
// a writer would hand ours to them. A platform with no process.getuid (Windows) has per-user temp dirs
// and skips the owner check. No open follows a final-component symlink (a missing O_NOFOLLOW, on
// Windows, contributes 0), and O_NONBLOCK makes a FIFO with no reader fail with ENXIO instead of
// hanging the caller; regular files ignore it.
//
// A refusal throws the caller's `refuse(reason)` (default: a SessionFileError), reason one of
// `symlink`, `unreadable`, `not-a-file`, `replaced` and `not-owned`.

const fs = require('fs');
const { lstatType } = require('../path-guard');

const SESSION_ID_RE = /^[A-Za-z0-9_-]+$/;

class SessionFileError extends Error {
  constructor(reason, filePath) {
    super(`session file ${filePath} refused: ${reason}`);
    this.name = 'SessionFileError';
    this.path = filePath;
    this.reason = reason;
  }
}

function foreignOwner(st) {
  return typeof process.getuid === 'function' && BigInt(st.uid) !== BigInt(process.getuid());
}

const safeFlags = (constants) => (constants.O_NOFOLLOW || 0) | (constants.O_NONBLOCK || 0);
const defaultRefuse = (p) => (reason) => new SessionFileError(reason, p);

// The text of the file at `p`, or null when it is missing. Anything but a plain file this user owns is
// refused before or after the open: the leaf is checked first (a FIFO would block the open), and the
// opened fd must still be the file at `p` (same dev and ino), so a file swapped in between is refused.
function readOwnedText(p, { constants = fs.constants, refuse = defaultRefuse(p) } = {}) {
  const leaf = lstatType(p);
  if (leaf.type === 'missing') return null;
  if (leaf.type === 'symlink') throw refuse('symlink');
  if (leaf.type === 'unreadable') throw refuse('unreadable');
  if (leaf.type !== 'file') throw refuse('not-a-file');

  let fd;
  try {
    fd = fs.openSync(p, constants.O_RDONLY | safeFlags(constants));
  } catch (err) {
    throw refuse(err && err.code === 'ELOOP' ? 'symlink' : 'unreadable');
  }
  try {
    const opened = fs.fstatSync(fd, { bigint: true });
    let current;
    try {
      current = fs.lstatSync(p, { bigint: true });
    } catch (_err) {
      throw refuse('replaced');
    }
    if (!opened.isFile() || opened.dev !== current.dev || opened.ino !== current.ino) throw refuse('replaced');
    if (foreignOwner(opened)) throw refuse('not-owned');
    return fs.readFileSync(fd, 'utf8');
  } finally {
    fs.closeSync(fd);
  }
}

// An fd on `p` opened with `flags` plus no-follow and non-blocking, mode 0o600 when it creates the file.
// A file another user owns is closed and refused (`not-owned`) before the caller writes or truncates it,
// so a caller passes no O_TRUNC and truncates through the fd. The caller closes the fd.
function openOwned(p, flags, { constants = fs.constants, refuse = defaultRefuse(p) } = {}) {
  const fd = fs.openSync(p, flags | safeFlags(constants), 0o600);
  let owned = false;
  try {
    owned = !foreignOwner(fs.fstatSync(fd));
  } finally {
    if (!owned) fs.closeSync(fd);
  }
  if (!owned) throw refuse('not-owned');
  return fd;
}

module.exports = { SESSION_ID_RE, SessionFileError, foreignOwner, readOwnedText, openOwned };
