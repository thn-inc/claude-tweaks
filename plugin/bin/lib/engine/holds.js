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
const withdrawnLine = (repoName, number, ask) => `<!-- engine-withdrawn ${repoName}#${number} q${ask} -->`;
const WITHDRAWN = 'This question was withdrawn: the item went on without an answer.';
const stationName = (station) => `${String(station).charAt(0).toUpperCase()}${String(station).slice(1)}`;

// Text a model wrote (the reviewer's reading, a worker's gap line) is posted so that GitHub notifies no one and the engine's
// comment names no account. Code spans are found as Markdown pairs them (a run of n backticks closes at the next run of
// exactly n) and left as they are. An @word outside every span goes into a code span of its own; one that touches a
// backtick, and every @word from the first backtick run that cannot be paired safely (no closing run, or a backslash
// before it) to the end, gets a zero-width space after its @ instead. No backtick is ever added next to another or after
// an unpaired one, so the spans the text had are the spans it keeps. An @ inside a word (an address) is left.
const MENTION = /(^|[^A-Za-z0-9_])@([A-Za-z0-9][A-Za-z0-9_-]*(?:\/[A-Za-z0-9_.-]+)?)/g;
const defuse = (part) => part.replace(MENTION, '$1@\u200B$2');
function quiet(text) {
  const t = String(text);
  const runs = [...t.matchAll(/`+/g)].map((m) => ({ at: m.index, len: m[0].length }));
  // the text from `from` to `to`, outside every span: it holds no backtick, and only its two ends can touch one
  const outside = (from, to) => t.slice(from, to).replace(MENTION, (all, lead, name, offset) => {
    const touches = (offset + lead.length === 0 && from > 0) || (from + offset + all.length === to && to < t.length);
    return touches ? `${lead}@\u200B${name}` : `${lead}\`@${name}\``;
  });
  let out = '';
  let pos = 0;
  for (let i = 0; i < runs.length; i++) {
    const open = runs[i];
    const j = runs.findIndex((r, k) => k > i && r.len === open.len);
    if (j < 0 || t[open.at - 1] === '\\') return out + outside(pos, open.at) + defuse(t.slice(open.at));
    out += outside(pos, open.at) + t.slice(open.at, runs[j].at + runs[j].len);
    pos = runs[j].at + runs[j].len;
    i = j;
  }
  return out + outside(pos, t.length);
}

function questionText({ reason, station, repoName, number, ask, found, checked, reading = null, offers, pr = null }) {
  const { title, rule } = rowOf(reason);
  const withPr = Boolean(pr && pr.open);
  const answerLines = Object.keys(WORDS).filter((w) => offers.includes(w)).map((w) => {
    const does = withPr || !WORDS[w].withoutPr ? WORDS[w].withPr : WORDS[w].withoutPr;
    return `  ${WORDS[w].usage.padEnd(USAGE_WIDTH)} ${does}`;
  });
  return [
    `Held at ${stationName(station)} · ${repoName} #${number} · ${title}`,
    ...found.map((f) => `  ${quiet(f)}`),
    `Checked by code: ${checked}`,
    ...(typeof reading === 'string' ? [`The reviewer's reading, a model's and not a check: "${quiet(reading)}"`] : []),
    `The rule for this kind of hold: ${rule}`,
    '',
    'Answer as the first line of a comment on this issue:',
    ...answerLines,
    'Your answer is carried out when the engine next runs on the machine. It replies here when it has.',
    markerLine(repoName, number, ask, reason),
  ].join('\n');
}

// -> { ok: true, id, text, offers, ask } | { ok: false, detail } when the post fails (item-state's hold makes that a
// fault of the setup: a question that cannot be posted holds nothing). Throws the read's GithubError.
function ask(s, cp, desc) {
  const { reason, where, found, checked, reading = null, atFacts = false, pr = null } = desc;
  const repoName = s.slug.split('/')[1];
  const n = ((cp && cp.asked) || 0) + 1;
  const offers = offersFor(reason, { atFacts });
  const text = s.scrub(questionText({ reason, station: where.station, repoName, number: s.number, ask: n, found, checked, reading, offers, pr }));
  const marker = markerLine(repoName, s.number, n, reason);
  const me = pulls.viewerLogin(s.github);
  const mine = pulls.comments(s.github, s.slug, s.number).find((c) => c.login === me && String(c.body).split(/\r?\n/).includes(marker));
  if (mine) return { ok: true, id: mine.id, text, offers, ask: n };
  const posted = pulls.postComment(s.github, s.slug, s.number, text);
  if (!posted.ok) return { ok: false, detail: posted.detail };
  if (!Number.isInteger(posted.id)) return { ok: false, detail: 'GitHub reported no comment id' };
  return { ok: true, id: posted.id, text, offers, ask: n };
}

// The question `asking` ({ask, reason}) names, withdrawn in one marked line when the engine posted it and has not withdrawn
// it yet. -> { ok: true, found, posted } | { ok: false, detail }. Throws the read's GithubError.
function withdraw(s, asking) {
  const repoName = s.slug.split('/')[1];
  const me = pulls.viewerLogin(s.github);
  const all = pulls.comments(s.github, s.slug, s.number);
  const mine = (mark) => all.some((c) => c.login === me && String(c.body).split(/\r?\n/).includes(mark));
  if (!mine(markerLine(repoName, s.number, asking.ask, asking.reason))) return { ok: true, found: false, posted: false };
  const mark = withdrawnLine(repoName, s.number, asking.ask);
  if (mine(mark)) return { ok: true, found: true, posted: false };
  const posted = pulls.postComment(s.github, s.slug, s.number, `${s.scrub(WITHDRAWN)}\n${mark}`);
  return posted.ok ? { ok: true, found: true, posted: true } : { ok: false, detail: posted.detail };
}

module.exports = { HOLDS, WITHDRAWN, offersFor, questionText, quiet, ask, withdraw };
