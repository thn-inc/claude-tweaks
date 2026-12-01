'use strict';
// The table of holds and the one question every hold asks on the issue (#6386, storyboard 11). A hold's rule text is
// fixed here, keyed by its `held` reason, and never written by a model. The question is posted under the engine's own
// identity and ends in a marker line, so a repeat after a crash finds the comment it already posted instead of posting
// a second one.
const { WORDS } = require('./answers');
const pulls = require('./pulls');

const ALL = ['merge', 'change', 'stop'];
const UNMERGED = ['change', 'stop'];

const HOLDS = Object.freeze(Object.fromEntries(Object.entries({
  'guarded-file': ['a granted item changed a guarded file', 'merge, if the diff is what you asked for. Nobody has judged that for you.', ALL],
  'no-merge-grant': ['the item is not granted to merge', 'none: CI is green and the pull request is open; merge it?', ALL],
  'screen-path': ['the change touches a screen path', 'stop: there is no screen route yet.', UNMERGED],
  'findings-over-limit': ['the open findings are over the limit a worker can be handed', 'stop, to split it.', UNMERGED],
  'third-trip-back': ['a third trip back to Build would be needed', 'stop.', UNMERGED],
  gap: ['the worker met a gap it cannot settle', "change, with the worker's own suggested reading as the note, named as the worker's.", UNMERGED],
  ceiling: ['two tries ended at a ceiling or with a partial card', 'stop to split it, when the change itself is large; when one large file filled the context, change with a note naming the part to read.', UNMERGED],
  'no-valid-card': ['two tries ended without a valid card', 'stop.', UNMERGED],
  'diff-too-large': ['the diff is too large to review', 'stop, to split it.', UNMERGED],
  'no-ci-run': ['no CI run started for the pull request', 'stop.', UNMERGED],
}).map(([reason, [title, rule, offers]]) => [reason, Object.freeze({ title, rule, offers: Object.freeze([...offers]) })])));

// The holds `merge` can answer, when they are raised at Merge's facts step (a pull request open, CI green).
const AT_FACTS = ['guarded-file', 'no-merge-grant', 'screen-path'];

function rowOf(reason) {
  if (!Object.prototype.hasOwnProperty.call(HOLDS, reason)) throw new Error(`${reason} has no row in the table of holds`);
  return HOLDS[reason];
}

function offersFor(reason, { atFacts = false } = {}) {
  rowOf(reason);
  return atFacts && AT_FACTS.includes(reason) ? [...ALL] : [...UNMERGED];
}

const USAGE_WIDTH = 24;
const markerLine = (repoName, number, ask, reason) => `<!-- engine-question ${repoName}#${number} q${ask} ${reason} -->`;
const stationName = (station) => `${String(station).charAt(0).toUpperCase()}${String(station).slice(1)}`;

function questionText({ reason, station, repoName, number, ask, found, checked, reading = null, offers, pr = null }) {
  const { title, rule } = rowOf(reason);
  const withPr = Boolean(pr && pr.open);
  const answerLines = Object.keys(WORDS).filter((w) => offers.includes(w)).map((w) => {
    const does = withPr || !WORDS[w].withoutPr ? WORDS[w].withPr : WORDS[w].withoutPr;
    return `  ${WORDS[w].usage.padEnd(USAGE_WIDTH)} ${does}`;
  });
  return [
    `Held at ${stationName(station)} · ${repoName} #${number} · ${title}`,
    ...found.map((f) => `  ${f}`),
    `Checked by code: ${checked}`,
    ...(typeof reading === 'string' ? [`The reviewer's reading, a model's and not a check: "${reading}"`] : []),
    `The rule for this kind of hold: ${rule}`,
    '',
    'Answer as the first line of a comment on this issue:',
    ...answerLines,
    'Your answer is carried out when the engine next runs on the machine. It replies here when it has.',
    markerLine(repoName, number, ask, reason),
  ].join('\n');
}

// -> { id, text, offers, ask }. Throws the read's GithubError, or a SetupFault when the post fails: a question that
// cannot be posted holds nothing, and the step is asked again by the next run.
function ask(s, cp, desc) {
  const { reason, where, found, checked, reading = null, atFacts = false, pr = null } = desc;
  const repoName = s.slug.split('/')[1];
  const n = ((cp && cp.asked) || 0) + 1;
  const offers = offersFor(reason, { atFacts });
  const text = s.scrub(questionText({ reason, station: where.station, repoName, number: s.number, ask: n, found, checked, reading, offers, pr }));
  const marker = markerLine(repoName, s.number, n, reason);
  const me = pulls.viewerLogin(s.github);
  const mine = pulls.comments(s.github, s.slug, s.number).find((c) => c.login === me && String(c.body).split(/\r?\n/).includes(marker));
  if (mine) return { id: mine.id, text, offers, ask: n };
  const posted = pulls.postComment(s.github, s.slug, s.number, text);
  if (!posted.ok || !Number.isInteger(posted.id)) {
    // loaded here: item-state.js requires this module, so a top-level require would see its exports half-built
    const { SetupFault } = require('./item-state');
    throw new SetupFault(`the question could not be posted: ${posted.ok ? 'GitHub reported no comment id' : posted.detail}`, where);
  }
  return { id: posted.id, text, offers, ask: n };
}

module.exports = { HOLDS, offersFor, questionText, ask };
