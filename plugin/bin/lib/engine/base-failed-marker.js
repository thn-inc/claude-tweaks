'use strict';
// The failing-base marker: the single definition of the marker's text. Issue for a failing
// base writes it with markerLine; the door reads it with hasBaseFailedMarker.
//
// Trust boundary: the marker moves a record only out of the `engine-small` exclusion. It is
// never evidence of who wrote the issue or that it may be built: the queue still takes only open
// records that carry the grant (`auto:build`, `plugin/skills/dispatch/SKILL.md`'s queue rule) and
// pass its other passes, so the grant, which the maintainer gives, stays the trust boundary.
//
// Extension rule: the set of `changed` values is closed (`main`, `machine`, `cannot-tell`), and a
// reader refuses a value it does not know, so a mistyped marker is not read. A new value is added
// to `hasBaseFailedMarker` in a release before any writer emits it (expand, then use).
//
// `cannot-tell` is the engine's issue filed when no base has passed on its machine yet and it
// cannot tell main from the machine.

const CHANGED = Object.freeze(['main', 'machine', 'cannot-tell']);
const REPO = /^[A-Za-z0-9_.-]+$/;
const SHA = /^[0-9a-f]{7,40}$/;
// built from the same fragments, so a value added to CHANGED is read as well as written
const LINE = new RegExp(`^<!-- engine-base-failed ${REPO.source.slice(1, -1)} ${SHA.source.slice(1, -1)} (${CHANGED.join('|')}) -->$`);

function markerLine(repoName, sha, changed) {
  if (!CHANGED.includes(changed)) throw new TypeError(`markerLine: changed must be one of ${CHANGED.join(', ')}, got ${String(changed)}`);
  if (typeof repoName !== 'string' || !REPO.test(repoName)) throw new TypeError(`markerLine: bad repository name ${String(repoName)}`);
  if (typeof sha !== 'string' || !SHA.test(sha)) throw new TypeError(`markerLine: bad sha ${String(sha)}`);
  return `<!-- engine-base-failed ${repoName} ${sha.slice(0, 7)} ${changed} -->`;
}

function hasBaseFailedMarker(body) {
  return typeof body === 'string' && body.split(/\r?\n/).some((line) => LINE.test(line.trim()));
}

module.exports = { markerLine, hasBaseFailedMarker, CHANGED };
