'use strict';
// The table of holds and the one question every hold asks on the issue (#6386, storyboard 11). A hold's rule text is
// fixed here, keyed by its `held` reason, and never written by a model. The question is posted under the engine's own
// identity and ends in a marker line, so a repeat after a crash finds the comment it already posted instead of posting
// a second one.
const { WORDS, NOTE_MAX, runAgainStep } = require('./answers');
const question = require('./question');
const pulls = require('./pulls');
const deputyRule = require('./deputy-rule');
const checkpoint = require('./checkpoint');
const shapes = require('./shapes');
const { branchVisitsOf } = checkpoint;
const { neutralize } = require('../driver/events');
const { redactOrWithhold } = require('../walkthrough/redact');

const ALL = ['merge', 'change', 'stop'];
const UNMERGED = ['change', 'stop'];
const RUN_AGAIN = ['run-again', ...UNMERGED];
// What a run, not the change, can cause: a third trip back for failing tests or red CI (the cause tripBack passes), and a CI run that never started.
const RAN_CAUSES = Object.freeze(['tests-failed', 'ci-red']);
const RAN_RULE = 'stop, unless the failures are not the change\'s own; then run again once their cause is gone.'; // no @: quiet() escapes it in the comment only

const HOLDS = Object.freeze(Object.fromEntries(Object.entries({
  'guarded-file': ['a granted item changed a guarded file', 'merge, if the diff is what you asked for. Nobody has judged that for you.', ALL],
  'no-merge-grant': ['the item is not granted to merge', 'none: CI is green and the pull request is open; merge it?', ALL],
  'screen-path': ['the change touches a screen path', 'stop: there is no screen route yet.', UNMERGED],
  'findings-over-limit': ['the open findings are over the limit a worker can be handed', 'stop, to split it.', UNMERGED],
  'third-trip-back': ['a third trip back to Build would be needed', 'stop.', UNMERGED], // run-again comes by cause, through offersFor
  gap: ['the worker met a gap it cannot settle', "change, with the worker's own suggested reading as the note, named as the worker's.", UNMERGED],
  ceiling: ['two tries ended at a ceiling or with a partial card', 'stop to split it, when the change itself is large; when one large file filled the context, change with a note naming the part to read.', UNMERGED],
  'no-valid-card': ['two tries ended without a valid card', 'stop.', UNMERGED],
  'diff-too-large': ['the diff is too large to review', 'stop, to split it.', UNMERGED],
  'no-ci-run': ['no CI run started for the pull request', 'stop.', RUN_AGAIN],
}).map(([reason, [title, rule, offers]]) => [reason, Object.freeze({ title, rule, offers: Object.freeze([...offers]) })])));

// The holds `merge` can answer, when they are raised at Merge's facts step (a pull request open, CI green).
const AT_FACTS = ['guarded-file', 'no-merge-grant', 'screen-path'];

function rowOf(reason) {
  if (!Object.prototype.hasOwnProperty.call(HOLDS, reason)) throw new Error(`${reason} has no row in the table of holds`);
  return HOLDS[reason];
}

const ranBy = (reason, cause) => reason === 'no-ci-run' || (reason === 'third-trip-back' && RAN_CAUSES.includes(cause));

// The rule text of a hold: the row's, or RAN_RULE for a third trip back caused by a run.
function ruleFor(reason, cause = null) {
  return reason === 'third-trip-back' && RAN_CAUSES.includes(cause) ? RAN_RULE : rowOf(reason).rule;
}

function offersFor(reason, { atFacts = false, cause = null } = {}) {
  rowOf(reason);
  if (ranBy(reason, cause)) return [...RUN_AGAIN];
  return atFacts && AT_FACTS.includes(reason) ? [...ALL] : [...UNMERGED];
}

const USAGE_WIDTH = 24;
const markerLine = (repoName, number, ask, reason) => `<!-- engine-question ${repoName}#${number} q${ask} ${reason} -->`;
const withdrawnLine = (repoName, number, ask) => `<!-- engine-withdrawn ${repoName}#${number} q${ask} -->`;

// Question numbers continue across admissions of one issue: `asked` is seeded at admission from the issue's
// comments (run-item.js admitPath), because a checkpoint does not outlive its admission and a repeated number
// would find an earlier admission's question comment and post nothing. This reads the highest number the
// engine's own question, accept, withdrawn and deputy markers already hold; `isMine` is the engine matcher.
function highestAsk(comments, isMine, repoName, number) {
  const escaped = String(repoName).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`^<!-- engine-(?:question|accept|withdrawn) ${escaped}#${number} q(\\d+)(?: [^\\n]*)? -->$`);
  // the deputy's marker by its own reader, so its grammar lives in deputy-rule.js alone
  const deputyRe = deputyRule.markerPattern(repoName, number);
  let highest = 0;
  for (const c of comments) {
    if (!isMine(c.login)) continue;
    for (const line of String(c.body).split(/\r?\n/)) {
      const m = re.exec(line) || deputyRe.exec(line);
      if (m) highest = Math.max(highest, Number(m[1]));
    }
  }
  return highest;
}
// The newest marker of the engine's own comments that `re` (a deputy-rule marker pattern) reads and whose hold ALLOWED answers
// -> { ask, hold, decision: ALLOWED[hold] }, or null. A hold ALLOWED lacks is skipped.
function newestAllowed(comments, isMine, re) {
  let found = null;
  for (const c of comments) {
    if (!isMine(c.login)) continue;
    for (const line of String(c.body).split(/\r?\n/)) {
      const m = re.exec(line);
      if (m && Object.hasOwn(deputyRule.ALLOWED, m[2])) found = { ask: Number(m[1]), hold: m[2], decision: deputyRule.ALLOWED[m[2]] };
    }
  }
  return found;
}
// The deputy's answer an earlier admission of this issue left (#6815): the newest `engine-deputy` marker of the engine's own
// comments -> { ask, hold, decision } (the answer rule 1 allows that hold), or null when there is none. Seeded at admission beside
// `asked`, so a new grant never earns a second deputy answer.
function deputyAnswered(comments, isMine, repoName, number) {
  return newestAllowed(comments, isMine, deputyRule.markerPattern(repoName, number));
}
// The deputy's draft an earlier question of this issue carries (#6956): the newest `engine-deputy-draft` marker of the engine's own
// comments -> { ask, hold, answer } (the answer rule 1 allows that hold), or null.
function deputyDrafted(comments, isMine, repoName, number) {
  const found = newestAllowed(comments, isMine, deputyRule.draftMarkerPattern(repoName, number));
  return found && { ask: found.ask, hold: found.hold, answer: found.decision };
}
const WITHDRAWN = 'This question was withdrawn: the item went on without an answer.';
const stationName = (station) => `${String(station).charAt(0).toUpperCase()}${String(station).slice(1)}`;

// The question carries text a model wrote (the reviewer's reading, a worker's gap line); it is posted so that GitHub
// notifies no one and the engine's comment names no account. quiet puts a zero-width space right after every @ that
// is followed by a character other than a space (or a zero-width space already there): no @ then starts a mention,
// whatever backticks, lines or other @s surround it. An @ inside an address (`a@b.example`) gets one too. It runs once,
// over the whole composed question before its marker line; the engine's own texts (marker, rules, answer lines) hold no @.
const quiet = (text) => String(text).replace(/@(?=[^\s\u200B])/g, '@\u200B');
// What a model wrote, before it goes into the question: the driver's neutralize (not a list of our own), which removes
// every reference GitHub would link or backlink (#N, GH-N, owner/repo#N, an owner/repo/issues/N path, an issue or pull
// request URL, a closing keyword) and escapes a comment opener. It makes the text one line. A link or an image written in
// markdown (`[text](url)`, `![x](url)`) gets a space between its `]` and its `(`, and a `<` becomes `&lt;` (no raw HTML tag), so it renders as plain text. quiet still runs over the whole.
// The escapes after neutralize, shared by every model-text path so an escape added here reaches each of them: a markdown link's `](`
// split, and `<` to `&lt;`.
const escapeMarkup = (t) => t.replace(/\]\s*\(/g, '] (').replace(/</g, '&lt;');
// Whether a text has anything left to read: a letter or a digit.
const readable = (t) => /[\p{L}\p{N}]/u.test(t);
const modelText = (text) => escapeMarkup(neutralize(String(text)));
// modelText, or null when nothing of it is left to read (no letter or digit: a text that was only references, `#123?`):
// a caller chooses its fallback from what neutralize left, not from the raw text.
const modelWords = (text) => { const t = modelText(text); return readable(t) ? t : null; };
// modelWords, keeping a bare #N: the Left-for-you words (#7019, Planning Decision 1) name the issue an edit is on, and the maintainer needs
// it. Every other reference, the closing keyword and the mentions are treated as modelWords does.
const modelWordsKeepingRefs = (text) => { const t = escapeMarkup(neutralize(String(text), { keepBareRefs: true })); return readable(t) ? t : null; };
// Words cleaned for a GitHub comment, for a terminal (`engine status`): exactly the escapes the engine applies undone, nothing else.
// It undoes quiet's zero-width space after an @ (the driver's neutralize puts the same one in), escapeMarkup's `<` to `&lt;` (modelText's),
// and the driver's neutralize comment-opener escape (`<!--` to `<\!--`). The `](` split is not undone, and nothing escapes `&` or `>`,
// so a literal `&amp;` in the words prints as it is.
const forTerminal = (words) => String(words).replace(/@\u200B/g, '@').replace(/&lt;/g, '<').replace(/<\\!--/g, '<!--');
// A model's text as a public line shows it, through the one chain every such line takes: the path scrub, redactOrWithhold, `between`
// (a caller's own cut of the redacted text, none by default), then modelWords. null when nothing of it is left to read.
const publicWords = (scrub, text, between = (t) => t) => modelWords(between(redactOrWithhold(scrub(text)).text));
// publicWords, keeping a bare #N (modelWordsKeepingRefs): the chain the Left-for-you words take (#7019).
const publicWordsKeepingRefs = (scrub, text) => modelWordsKeepingRefs(redactOrWithhold(scrub(text)).text);

// The builder's words from a `Needs: other` line, as the model-words path leaves them: one line, cut to 200 characters. null when none is left.
const BUILDER_WORDS_MAX = 200;
// Cut on code points, and never inside an `&…;` entity the path produced (back up to before the `&`).
function cutWords(text) {
  const cut = [...text].slice(0, BUILDER_WORDS_MAX).join('');
  if (cut.length === text.length) return cut;
  const amp = cut.lastIndexOf('&');
  const entity = amp < 0 ? null : /^&[#\w]+;/.exec(text.slice(amp));
  return entity && amp + entity[0].length > cut.length ? cut.slice(0, amp) : cut;
}
// the builder-words line's lead; the report reads the line back by it (report-route.js)
const NEED_LINE = 'The builder says, not checked: ';
function builderLine(s, words) {
  const t = modelWords(redactOrWithhold(s.scrub(words)).text); // scrub, redact, then the model-words path and the cut
  return t === null ? null : `${NEED_LINE}${cutWords(t.replace(/\s*\n\s*/g, ' '))}`;
}
const NO_READING = 'it held only references to issues or pull requests, which are not shown';

const readingLine = (reading) => {
  const words = modelWords(reading);
  return `The reviewer's reading, a model's and not a check: ${words === null ? `(${NO_READING})` : `"${words}"`}`;
};

// What an answer does, as the comment prints it (its newline kept); the block's rows hold the same text with spaces.
// run-again names the step it runs again: Test's text at Test, else CI's.
// `effects` ({ word: text }, a caller's own, #7023) replaces the text for the words it names.
const effectFor = (pr, station, effects = null) => (w) => {
  if (effects && Object.prototype.hasOwnProperty.call(effects, w)) return effects[w];
  if (w === 'run-again') return WORDS[w][runAgainStep(station)];
  if (w === 'change' && station === 'plan') return WORDS[w].plan; // a change at a Plan hold runs the planner again (run-item.js planAgain)
  return (pr && pr.open) || !WORDS[w].withoutPr ? WORDS[w].withPr : WORDS[w].withoutPr;
};

// A caller may pass the hold's own rule text (the third-trip-back hold's run rule, #6809): the comment's rule line and
// `question.rule` both come from this one value (AC6).
const ruleOf = (reason, rule, cause = null) => (rule === undefined ? ruleFor(reason, cause) : rule);

// The block a hold's `held` event carries: the engine's own words only, never a reading, a found line or a path. `standIn` and
// `standInText`, when given (the deputy's, #6815), stand in place of the held verdict's.
// A text's continuation indentation is the comment's layout: the row holds the text with one space where its newline was.
function holdBlock({ rule, offers, pr, mark, station, standIn, standInText, effects = null }) {
  const effectOf = effectFor(pr, station, effects);
  return question.block({
    rule, rows: question.answerRows(offers, (w) => String(effectOf(w)).replace(/\n +/g, '\n')), mark, ...question.heldVerdict(), ...(standIn ? { standIn, standInText } : {}), noteMax: NOTE_MAX, markText: question.markText(mark, {}),
  });
}

// The way to a session that every hold's question names behind the setting line (#7015): the label stops the item and keeps `ready`.
const SET_ASIDE_LINES = [
  'For a session instead: put the label `set-aside` on this issue. The engine takes that as a stop that keeps',
  '`ready`: it closes this question, removes its branch and releases its claim. The session lane\'s queue takes',
  'the item at its next pull, from main. Take the label off and the item is the engine\'s again, from the start.',
].join('\n');

// The setting line as recorded when the item was admitted decides it; an admit file that cannot be read counts as off.
function widerAtAdmission(s) {
  try { return (checkpoint.readAdmit(s.itemDir) || {}).wider === true; } catch { return false; }
}

// `passage`: the worker's account (about.passageLines), lines already made safe one each; the deputy's call passes none (#6954 AC9).
// `title` and `effects`, when given, are a caller's own heading and answer texts (the medium route's hold at Test, #7023).
function questionText({ reason, station, repoName, number, ask, found, checked, reading = null, passage = [], builderSays = null, offers, pr = null, rule: ruleOver, cause = null, mark = question.notAcceptanceMark([reason]), block = null, draft = null, wider = false, title: titleOver, effects = null }) {
  const title = titleOver === undefined ? rowOf(reason).title : titleOver;
  const rule = ruleOf(reason, ruleOver, cause);
  const effectOf = effectFor(pr, station, effects);
  const b = block || holdBlock({ rule, offers, pr, mark, station, effects });
  const answerLines = b.answers.map((r) => `  ${r.usage.padEnd(USAGE_WIDTH)} ${effectOf(r.word)}`);
  const body = [
    `Held at ${stationName(station)} · ${repoName} #${number} · ${title}`,
    ...found.map((f) => `  ${f}`),
    `Checked by code: ${checked}`,
    ...(typeof reading === 'string' ? [readingLine(reading)] : []),
    ...passage,
    ...(typeof builderSays === 'string' ? [builderSays] : []),
    ...(draft ? [
      `The deputy (a model) suggests: ${draft.answer}`,
      ...(draft.answer === 'change' ? [`  Its note: "${draft.note}"`] : []),
      ...draft.quotes.map((q) => `  It quotes: "${modelText(q)}"`),
    ] : []),
    `The rule for this kind of hold: ${rule}`,
    ...question.lines(b, { accepting: false }),
    '',
    'Answer as the first line of a comment on this issue:',
    ...answerLines,
    'Your answer is carried out when the engine next runs on the machine. It replies here when it has.',
    ...(wider ? [SET_ASIDE_LINES] : []),
  ].join('\n');
  return `${quiet(body)}\n${draft ? `${deputyRule.draftMarkerLine(repoName, number, ask, reason)}\n` : ''}${markerLine(repoName, number, ask, reason)}`;
}

// The medium route's hold at Test (#7023): the task is held when its tests still fail after the trips back the route allows.
const TEST_HOLD = Object.freeze({
  title: 'the tests still fail after the trips back the route allows',
  rule: 'change with a note when you can see what the builder missed; stop when the item is wrong.',
});
// Task numbers in words: 1 · 1 and 2 · 1, 2 and 4.
const numbersInWords = (ns) => (ns.length === 1 ? String(ns[0]) : `${ns.slice(0, -1).join(', ')} and ${ns.at(-1)}`);
const tasksWords = (ns) => `task${ns.length === 1 ? '' : 's'} ${numbersInWords(ns)}`;
const ANSWER_INDENT = ' '.repeat(2 + USAGE_WIDTH + 1); // a continuation line starts under its answer's text

// The plan's task as the hold names it: its title is a model's text, so it goes through modelWords.
function taskLine({ n, of, title }) {
  const words = modelWords(title);
  return `task ${n} of ${of}, from the plan: ${words === null ? `(${NO_READING})` : `"${words}"`}`;
}
// The four found lines of the hold at Test. `scope` 'item' names the item's limit instead of the task's; `points` null is not known;
// a task with no done-when line (`doneWhenLine` undefined or null; a review note's task has none, #7024) names none.
function testHoldFound({ n, of, title, doneWhenLine, trips, limit, scope, failing, built, workers, points }) {
  const named = failing ? [failing.file, failing.name].map(modelWords).filter((w) => w !== null) : [];
  const ok = built.length === 0 ? 'no task is built yet'
    : `${tasksWords(built)} ${built.length === 1 ? 'is' : 'are'} built and ${built.length === 1 ? 'its' : 'their'} tests pass`;
  return [
    `${taskLine({ n, of, title })}${doneWhenLine === undefined || doneWhenLine === null ? '' : ` · done-when line ${doneWhenLine}`}`,
    `${trips} ${trips === 1 ? 'trip' : 'trips'} back for this ${scope === 'item' ? 'item' : 'task'}, of at most ${limit} · failing: ${named.length === 0 ? '(not named)' : named.join(' › ')}`,
    ok,
    `so far: ${workers} workers · ${points === null ? 'points not known' : `${points.toFixed(2)} points`}`,
  ];
}
// What change and stop do on the hold at Test, naming the task and the tasks kept. A stop keeps one card on the issue: the
// engine's card comment, the last worker's card (end.js postCard), never a card a task.
const MEDIUM_STOP = `remove \`ready\`: the item returns to Shape. The engine removes its branch;\n${ANSWER_INDENT}the engine's one card comment, the last worker's card, stays on this issue.`;
function testHoldEffects({ n, built }) {
  const none = built.length === 0;
  return {
    change: `task ${n} is tried again with your note; ${none ? 'no task is built yet.' : `${tasksWords(built)} ${built.length === 1 ? 'is' : 'are'} kept.`}`,
    stop: MEDIUM_STOP,
  };
}

// The lines a question holds about the item's branch (#6957): a conflict first, then an update. `conflictFiles` and `updated`
// are the checkpoint's branchVisits, which the held move resets.
function branchLines({ updated, conflictFiles }) {
  return [
    ...(conflictFiles === null ? [] : [`its branch conflicts with main in ${conflictFiles === 1 ? '1 file' : `${conflictFiles} files`}`]),
    ...(updated ? ['its branch was brought up to date with main before this visit'] : []),
  ];
}

// The branch lines of the question `cp`'s item is asked now: an update a failed Test pushed (`cp.branchUpdate`, remembered until a
// visit event carries it, and never cleared here) is an update too, since no visit folded it into branchVisits.
function branchLinesOf(cp) {
  const visits = branchVisitsOf(cp);
  return branchLines({ ...visits, updated: visits.updated || Boolean(cp && cp.branchUpdate) });
}

// The builder's line when the last card kept says `Needs: other`, else null; a card that cannot be read is no card.
function builderSaysOf(s) {
  let text = null;
  try { text = checkpoint.readCard(s.itemDir); } catch { return null; }
  const need = shapes.cardNeed(text);
  return need && need.need === shapes.NEED_OTHER ? builderLine(s, need.words) : null;
}

// -> { ok: true, id, text, offers, ask, question } | { ok: false, detail } when the post fails (item-state's hold makes that a
// fault of the setup: a question that cannot be posted holds nothing). Throws the read's GithubError.
function ask(s, cp, desc) {
  const { reason, where, checked, reading = null, passage = [], atFacts = false, pr = null, rule, cause = null, standIn, standInText, draft = null, title } = desc;
  // a plain stop on a medium item removes its branch (end.js removesBranch), so every hold of one says so; a caller's own text wins
  const effects = cp && cp.route === 'medium' ? { stop: MEDIUM_STOP, ...(desc.effects || {}) } : (desc.effects || null);
  const found = [...desc.found, ...branchLinesOf(cp)];
  const builderSays = builderSaysOf(s);
  const repoName = s.slug.split('/')[1];
  const n = ((cp && cp.asked) || 0) + 1;
  const offers = offersFor(reason, { atFacts, cause });
  // Merge's facts step passes every failed fact as extra.reasons; any other hold falls back to its own reason (AC5).
  const mark = question.notAcceptanceMark(desc.extra && desc.extra.reasons ? desc.extra.reasons : [reason]);
  // a caller's own rule text is scrubbed here, so the block's rule and the comment's rule line stay equal
  const scrubbedRule = rule === undefined ? undefined : s.scrub(rule);
  // and a caller's own answer texts, so the block's rows and the comment's answer lines stay equal
  const scrubbedEffects = effects === null ? null : Object.fromEntries(Object.entries(effects).map(([w, text]) => [w, s.scrub(text)]));
  const block = holdBlock({ rule: ruleOf(reason, scrubbedRule, cause), offers, pr, mark, station: where.station, standIn, standInText, effects: scrubbedEffects });
  const text = s.scrub(questionText({ reason, station: where.station, repoName, number: s.number, ask: n, found, checked, reading, passage, builderSays, offers, pr, rule: scrubbedRule, cause, mark, block, draft, wider: widerAtAdmission(s), title, effects: scrubbedEffects }));
  const marker = markerLine(repoName, s.number, n, reason);
  const isMine = pulls.engineMatcher(s.github, s.slug);
  const mine = pulls.comments(s.github, s.slug, s.number).find((c) => isMine(c.login) && String(c.body).split(/\r?\n/).includes(marker));
  if (mine) return { ok: true, id: mine.id, text, offers, ask: n, question: block };
  const posted = pulls.postComment(s.github, s.slug, s.number, text);
  if (!posted.ok) return { ok: false, detail: posted.detail };
  if (!Number.isInteger(posted.id)) return { ok: false, detail: 'GitHub reported no comment id' };
  return { ok: true, id: posted.id, text, offers, ask: n, question: block };
}

// The question `asking` ({ask, reason}) names, withdrawn in one marked line when the engine posted it and has not withdrawn
// it yet. -> { ok: true, found, posted } | { ok: false, detail }. Throws the read's GithubError.
function withdraw(s, asking) {
  const repoName = s.slug.split('/')[1];
  const all = pulls.comments(s.github, s.slug, s.number);
  const isMine = pulls.engineMatcher(s.github, s.slug);
  const mine = (mark) => all.some((c) => isMine(c.login) && String(c.body).split(/\r?\n/).includes(mark));
  if (!mine(markerLine(repoName, s.number, asking.ask, asking.reason))) return { ok: true, found: false, posted: false };
  const mark = withdrawnLine(repoName, s.number, asking.ask);
  if (mine(mark)) return { ok: true, found: true, posted: false };
  const posted = pulls.postComment(s.github, s.slug, s.number, `${s.scrub(WITHDRAWN)}\n${mark}`);
  return posted.ok ? { ok: true, found: true, posted: true } : { ok: false, detail: posted.detail };
}

module.exports = { HOLDS, TEST_HOLD, taskLine, testHoldFound, testHoldEffects, WITHDRAWN, RAN_RULE, RAN_CAUSES, ruleFor, offersFor, questionText, SET_ASIDE_LINES, quiet, modelText, modelWords, modelWordsKeepingRefs, forTerminal, publicWords, publicWordsKeepingRefs, cutWords, builderLine, NEED_LINE, ask, branchLines, branchLinesOf, withdraw, highestAsk, deputyAnswered, deputyDrafted, withdrawnLine, NO_READING };
