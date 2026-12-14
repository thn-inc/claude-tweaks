'use strict';
// The give-back comment's marker line and the reader of the comment (#7017), one definition for the writer (give-back.js) and the
// readers (door.js's mark 6, status.js's given-back lines), the way base-failed-marker.js is for the failing base.
//
//   NEED_LABELS                                the label of each need but `large` (the keys are shapes.GIVEN_BACK_NEEDS without it)
//   givenBackMarker(repoName, number, need)    the marker line
//   lastLine(body)                             the last non-empty line of a comment body, trimmed
//   markerNeed(line, repoName, number)         the need when the line is exactly this issue's marker, else null
//   readGivenBack(body)                        { station, need, words, points } read from a comment, or null; station 'Plan' or 'Build',
//                                              a large form's read from its closing sentence
//
// Requires shapes.js alone (a leaf), so the read-only door and `engine status` load none of the act's write path.

const { GIVEN_BACK_NEEDS } = require('./shapes');

const NEED_LABELS = Object.freeze({
  github: 'an edit on GitHub',
  sandbox: 'what the test sandbox refuses',
  protected: 'a path no worker may write',
  network: 'the network',
  tool: 'a tool that is not there',
  remove: 'a file removed',
  rename: 'a file renamed',
});

const givenBackMarker = (repoName, number, need) => `<!-- engine-given-back ${repoName}#${number} ${need} -->`;

// The last non-empty line of a comment body, trimmed.
const lastLine = (body) => String(body).split(/\r?\n/).map((l) => l.trim()).filter((l) => l !== '').pop();

// The marker line, as a whole line: repository name, issue number, need word.
const MARKER_RE = /^<!-- engine-given-back (\S+)#(\d+) (\S+) -->$/;

function markerNeed(line, repoName, number) {
  if (typeof line !== 'string') return null;
  const t = line.trim();
  const m = MARKER_RE.exec(t);
  if (!m || m[1] !== repoName || m[2] !== String(number)) return null;
  return GIVEN_BACK_NEEDS.includes(m[3]) ? m[3] : null;
}

function readGivenBack(body) {
  if (typeof body !== 'string') return null;
  const lines = body.split(/\r?\n/).map((l) => l.trimEnd());
  while (lines.length && lines[lines.length - 1].trim() === '') lines.pop();
  const marker = MARKER_RE.exec((lines[lines.length - 1] || '').trim());
  if (!marker || !GIVEN_BACK_NEEDS.includes(marker[3])) return null;
  const need = marker[3];
  const first = /^The engine gives this item back(?: at (Plan|Build))?: /.exec(lines[0] || '');
  if (!first) return null;
  const large = need === 'large';
  // the proved-large form has no " at Plan" or " at Build" in its first line, every other form has one: a mismatch is no comment of ours
  if (large !== (first[1] === undefined)) return null;
  const spent = lines.map((l) => /^ {2}Spent (\d+\.\d+) points\./.exec(l)).find(Boolean);
  if (!spent) return null;
  // the two large forms share their first line's shape; the closing sentence names the station that gave it back (give-back.js's
  // lastSentence): the planner's for a plan given back with nothing built, a builder's for a build visit that ended at the ceiling
  if (large) return { station: lines.some((l) => /Otherwise the planner gives$/.test(l)) ? 'Plan' : 'Build', need, words: null, points: spent[1] };
  const prefix = `not checked: ${NEED_LABELS[need]}, `;
  const needs = lines.find((l) => /^ {2}Needs, in the (?:planner's|builder's) words and not checked: /.test(l));
  if (!needs || !needs.includes(prefix)) return null;
  return { station: first[1], need, words: needs.slice(needs.indexOf(prefix) + prefix.length), points: spent[1] };
}

module.exports = { NEED_LABELS, givenBackMarker, lastLine, markerNeed, readGivenBack };
