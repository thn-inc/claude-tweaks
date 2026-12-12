'use strict';
// The give-back act's comment (#7017): the three forms the engine posts when it gives an item back to the session lane,
// the marker line that ends each, and the reader of both.
//
//   GIVE_BACK_NEEDS, NEED_LABELS                 the closed list of needs (NEEDS_WORDS without 'other', plus 'large') and their labels
//   givenBackMarker(repoName, number, need)      the marker line
//   givenBackComment({ where, need, words, built, points, repoName, number, release, scrub })
//                                                the comment: where 'plan' | 'build'; need 'large' is the proved-large form
//   markerNeed(line, repoName, number)           the need when the line is exactly this issue's marker, else null
//   readGivenBack(body)                          { station, need, words, points } read from a comment, or null
//
// The comment is public and permanent: worker words take Accept's text path (scrub, redact or withhold, one line, cut).

const files = require('./files');
const holds = require('./holds');
const { NEEDS_WORDS } = require('./shapes');
const { redactOrWithhold } = require('../walkthrough/redact');

const GIVE_BACK_NEEDS = Object.freeze([...NEEDS_WORDS.filter((w) => w !== 'other'), 'large']);
const NEED_LABELS = Object.freeze({
  network: 'the network',
  tool: 'a tool that is not there',
  sandbox: 'what the test sandbox refuses',
  protected: 'a path no worker may write',
  remove: 'a file removed',
  rename: 'a file renamed',
  github: 'an edit on GitHub',
});

const givenBackMarker = (repoName, number, need) => `<!-- engine-given-back ${repoName}#${number} ${need} -->`;

// A worker's text as the comment shows it: a line, or null when nothing of it is left to read.
function wordsOf(scrub, text) {
  if (typeof text !== 'string') return null;
  const words = holds.modelWords(redactOrWithhold(scrub(text)).text);
  return words === null ? null : holds.quiet(files.collapse(words, 200));
}

function givenBackComment({ where, need, words, built, points, repoName, number, release, scrub = (t) => t }) {
  if (!GIVE_BACK_NEEDS.includes(need)) throw new Error(`not a give-back need: ${need}`);
  const large = need === 'large';
  if (!large && where !== 'plan' && where !== 'build') throw new Error(`not a station to give back at: ${where}`);
  const shown = (text) => { const w = wordsOf(scrub, text); return w === null ? `(${holds.NO_READING})` : w; };
  const spent = points.toFixed(2);
  const builtLine = built === null || built === undefined ? 'Nothing was built.' : `Built, in the builder's words: ${shown(built)}.`;
  const lastSentence = where === 'plan' && !large
    ? 'Otherwise the planner gives\n  it back again, for the price of another plan.'
    : 'Otherwise a builder gives\n  it back again, for the price of another plan and build.';
  let head;
  if (large) {
    head = [
      'The engine gives this item back: a build visit ended at the ceiling and the planner has no split left.',
      built === null || built === undefined ? '  Nothing was built.' : `  Built, in the builder's words and not checked: ${shown(built)}`,
      `  Spent ${spent} points. The engine has released its claim.`,
    ];
  } else {
    const plan = where === 'plan';
    head = [
      `The engine gives this item back at ${plan ? 'Plan' : 'Build'}: the work needs something no engine worker may do.`,
      `  Needs, in the ${plan ? "planner's" : "builder's"} words and not checked: ${NEED_LABELS[need]}, ${shown(words)}`,
      plan
        ? `  Spent ${spent} points. Nothing was built. The engine has released its claim.`
        : `  Spent ${spent} points. ${builtLine} The engine has released its claim.`,
    ];
  }
  return [
    ...head,
    `  The item keeps \`ready\` and its grant. The session lane's queue takes it at its next pull, from plugin ${release} on.`,
    `  The engine starts no session. A pull is yours to start, or your routine's; \`/claude-tweaks:dispatch #${number}\``,
    '  builds this item at once.',
    '  The engine does not take it again while this comment stands. Deleting the comment helps only before a session',
    `  claims the item, and only if you have edited the issue so that the need is gone. ${lastSentence}`,
    givenBackMarker(repoName, number, need),
  ].join('\n');
}

// The marker line, as a whole line: repository name, issue number, need word.
const MARKER_RE = /^<!-- engine-given-back (\S+)#(\d+) (\S+) -->$/;

function markerNeed(line, repoName, number) {
  if (typeof line !== 'string') return null;
  const t = line.trim();
  const m = MARKER_RE.exec(t);
  if (!m || m[1] !== repoName || m[2] !== String(number)) return null;
  return GIVE_BACK_NEEDS.includes(m[3]) ? m[3] : null;
}

function readGivenBack(body) {
  if (typeof body !== 'string') return null;
  const lines = body.split(/\r?\n/).map((l) => l.trimEnd());
  while (lines.length && lines[lines.length - 1].trim() === '') lines.pop();
  const marker = MARKER_RE.exec((lines[lines.length - 1] || '').trim());
  if (!marker || !GIVE_BACK_NEEDS.includes(marker[3])) return null;
  const need = marker[3];
  const first = /^The engine gives this item back(?: at (Plan|Build))?: /.exec(lines[0] || '');
  if (!first) return null;
  const large = need === 'large';
  if (large !== (first[1] === undefined)) return null;
  const spent = lines.map((l) => /^ {2}Spent (\d+\.\d+) points\./.exec(l)).find(Boolean);
  if (!spent) return null;
  if (large) return { station: 'Build', need, words: null, points: spent[1] };
  const prefix = `not checked: ${NEED_LABELS[need]}, `;
  const needs = lines.find((l) => /^ {2}Needs, in the (?:planner's|builder's) words and not checked: /.test(l));
  if (!needs || !needs.includes(prefix)) return null;
  return { station: first[1], need, words: needs.slice(needs.indexOf(prefix) + prefix.length), points: spent[1] };
}

module.exports = { GIVE_BACK_NEEDS, NEED_LABELS, givenBackMarker, givenBackComment, markerNeed, readGivenBack };
