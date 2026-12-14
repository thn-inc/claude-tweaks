'use strict';

// The single definition of the engine's failing-base marker: a one-line HTML
// comment in the issue body. The engine's filing code writes it with
// markerLine; the door (engine/door.js) reads it with hasBaseFailedMarker
// (#6999, #7013).
//
// Requires nothing but Node built-ins, so engine/door.js can load it at load
// time without the engine's dependency tree.
//
// Trust: the marker only moves a record out of the engine-small exclusion. It
// is never evidence of who wrote the issue or that it may be built - the queue
// still takes only open records carrying the maintainer's auto:build grant,
// which stays the trust boundary.
//
// Extension rule: the set of changed values is closed (main, machine,
// cannot-tell) and a reader refuses a value it does not know, so a mistyped
// marker is not read. A new value is added to hasBaseFailedMarker in a release
// before any writer emits it (expand, then use).

const CHANGED_VALUES = Object.freeze(['main', 'machine', 'cannot-tell']);

const REPO_RE = /^[A-Za-z0-9_.-]+$/;
const SHA_RE = /^[0-9a-f]{7,40}$/;
// Built from CHANGED_VALUES so the reader and the writer cannot drift apart.
// The values contain no regex metacharacters ('-' is literal outside a class).
const MARKER_RE = new RegExp(
  '^<!-- engine-base-failed ([A-Za-z0-9_.-]+) ([0-9a-f]{7,40}) (' + CHANGED_VALUES.join('|') + ') -->$'
);

function markerLine(repoName, sha, changed) {
  if (typeof repoName !== 'string' || !REPO_RE.test(repoName)) {
    throw new TypeError('markerLine: repoName must match [A-Za-z0-9_.-]+');
  }
  if (typeof sha !== 'string' || !SHA_RE.test(sha)) {
    throw new TypeError('markerLine: sha must be 7 to 40 lowercase hex characters');
  }
  if (typeof changed !== 'string' || !CHANGED_VALUES.includes(changed)) {
    throw new TypeError('markerLine: changed must be one of ' + CHANGED_VALUES.join(', '));
  }
  return '<!-- engine-base-failed ' + repoName + ' ' + sha.slice(0, 7) + ' ' + changed + ' -->';
}

// The marker's three fields from one line, or null for anything MARKER_RE
// refuses. The line is trimmed, so a CRLF ending is tolerated as in
// hasBaseFailedMarker.
function parseBaseFailedMarker(line) {
  if (typeof line !== 'string') return null;
  const m = MARKER_RE.exec(line.trim());
  return m ? { repoName: m[1], sha: m[2], changed: m[3] } : null;
}

function hasBaseFailedMarker(body) {
  if (typeof body !== 'string') return false;
  return body.replace(/\r\n/g, '\n').split('\n').some((line) => MARKER_RE.test(line.trim()));
}

module.exports = { CHANGED_VALUES, markerLine, hasBaseFailedMarker, parseBaseFailedMarker };
