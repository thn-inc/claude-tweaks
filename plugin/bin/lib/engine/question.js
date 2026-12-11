'use strict';
// What a question is, worked out from facts its caller gathers (#6808): the mark ("needs reading"), the answer rows,
// the block the `held` event carries, and the comment lines. Pure: no I/O, and the block holds only the engine's own
// words, never a reading, a card line, a finding text or a path.
const { MARK_REASONS } = require('./shapes');

const MARK_TEXT = Object.freeze({
  'review-note': 'a note was left open',
  sensitive: 'the reviewer\'s verdict is "touches something sensitive" (a model\'s)',
  'not-read': 'the reviewer\'s verdict was not recorded',
  'guarded-file': 'a guarded file',
  'guarded-not-recorded': 'the guarded files were not recorded at Merge',
  'screen-path': 'a screen path',
  'screen-not-recorded': 'the screen paths were not recorded at Merge',
  'changed-after-merge': 'changed after its merge',
  'history-unread': 'the item\'s history could not be read',
  'deputy-answered': 'the deputy answered a hold of it',
  'not-the-acceptance': 'not the acceptance question',
});

const STAND_IN_TEXT = Object.freeze({
  'needs-reading': 'it needs reading',
  off: 'the stand-in "Clean accepts" is off in {repoName}',
  'not-handed-over': 'no stand-in answers this kind of question',
  error: 'the engine could not read the settings, so "Clean accepts" did not answer',
  'older-rule': 'you handed over rule {handed} of "Clean accepts"; this engine runs rule {runs}',
  'over-limit': '"Clean accepts" used its {limit} answers for today on this machine',
  'not-sure': 'the stand-in was not sure',
  drafted: 'the deputy drafted an answer; sending it is yours',
});

const INPUTS = Object.freeze(['accepting', 'heldReasons', 'notes', 'readings', 'guardedTouched', 'screenTouched',
  'allowedReasons', 'changedAfterMerge', 'deputyAnswered']);

// A touched list is satisfied when it is a real, empty array, or when the checkpoint's allowed reasons hold its reason.
// Anything that is not an array (null, or a shape nobody wrote) is unrecorded and fails closed.
const pathCode = (touched, allowed, reason, unrecorded) => {
  if (!Array.isArray(touched)) return unrecorded;
  return touched.length === 0 || (Array.isArray(allowed) && allowed.includes(reason)) ? null : reason;
};

// The reviewer's "sensitive" reading is a boolean in `gather`'s readings; `{ yes: true }` is the review step's own shape.
const isSensitive = (v) => v === true || (v !== null && typeof v === 'object' && v.yes === true);

// true is a known change, false a known none; anything else is a history nobody could read.
function changeCode(changedAfterMerge) {
  if (changedAfterMerge === true) return 'changed-after-merge';
  return changedAfterMerge === false ? null : 'history-unread';
}

function markOf(inputs) {
  const given = inputs === null || typeof inputs !== 'object' ? {} : inputs;
  for (const key of INPUTS) {
    if (given[key] === undefined) throw new TypeError(`markOf: the input ${key} is required and was undefined`);
  }
  const { accepting, heldReasons, notes, readings, guardedTouched, screenTouched, allowedReasons, changedAfterMerge, deputyAnswered } = given;
  let failing;
  if (accepting !== true) {
    // Not the acceptance question (AC4): only heldReasons is read here; a non-boolean `accepting` counts as not it (fail closed).
    const held = Array.isArray(heldReasons) ? heldReasons : [];
    failing = ['guarded-file', 'screen-path'].filter((c) => held.includes(c));
    if (failing.length === 0) failing = ['not-the-acceptance'];
  } else {
    const readObject = readings !== null && typeof readings === 'object';
    failing = [
      notes !== 0 ? 'review-note' : null,
      readObject && isSensitive(readings.sensitive) ? 'sensitive' : null,
      readObject ? null : 'not-read',
      pathCode(guardedTouched, allowedReasons, 'guarded-file', 'guarded-not-recorded'),
      pathCode(screenTouched, allowedReasons, 'screen-path', 'screen-not-recorded'),
      changeCode(changedAfterMerge),
      deputyAnswered === false ? null : 'deputy-answered',
    ];
  }
  const why = MARK_REASONS.filter((code) => failing.includes(code));
  return { needsReading: why.length > 0, why };
}

const CLEAR_TEXT = {
  notes: 'review left no note',
  paths: 'no guarded file or screen path touched',
  allowedPaths: 'a guarded file or screen path was touched, and you answered its merge yourself',
  sensitive: 'the reviewer\'s verdict is "nothing sensitive" (a model\'s)',
};

// guardedAllowed / screenAllowed: that list was touched and the checkpoint allows it (he answered the merge himself).
function markText(mark, { guardedAllowed = false, screenAllowed = false } = {}) {
  if (mark.needsReading) return mark.why.map((code) => MARK_TEXT[code]).join(' · ');
  return [CLEAR_TEXT.notes, guardedAllowed || screenAllowed ? CLEAR_TEXT.allowedPaths : CLEAR_TEXT.paths, CLEAR_TEXT.sensitive].join(' · ');
}

// The marker line of a stand-in's notice on the settings issue; `standIn` is the stand-in's name in it (clean-accepts, deputy).
const noticeMarker = (standIn, handed, runs) => `<!-- engine-notice ${standIn} rule ${handed} to ${runs} -->`;

// A stand-in's line: `table`'s text for `code` with each placeholder of `keys` filled from `values`; one with no value stays as
// written. The deputy passes its own table and keys (deputy.js' standInText).
const STAND_IN_KEYS = Object.freeze(['repoName', 'handed', 'runs', 'limit']);
const standInLine = (code, values, { table = STAND_IN_TEXT, keys = STAND_IN_KEYS } = {}) => table[code]
  .replace(/\{(\w+)\}/g, (m, k) => (keys.includes(k) && values[k] !== undefined ? String(values[k]) : m));

// `WORDS` is read when the rows are built: answers.js may come to require this module, and a top-level require would cycle.
function answerRows(offers, effectOf) {
  const { WORDS } = require('./answers');
  return Object.keys(WORDS).filter((word) => offers.includes(word))
    .map((word) => ({ word, usage: WORDS[word].usage, effect: String(effectOf(word)).replace(/\n/g, ' ') }));
}

// The Accept question's usual answer and the reason no stand-in answered, from its mark.
// `standIn`: the checkpoint's decision (#6813); one that did not answer names the reason, with the numbers it carries.
function acceptVerdict(mark, repoName, standIn = null) {
  if (standIn && standIn.answer === false) {
    const { why, handed, runs, limit } = standIn;
    return {
      usual: mark.needsReading ? null : 'accept', usualWhy: mark.needsReading ? MARK_TEXT[mark.why[0]] : null,
      standIn: why, standInText: standInLine(why, { repoName, handed, runs, limit }),
    };
  }
  if (mark.needsReading) {
    return { usual: null, usualWhy: MARK_TEXT[mark.why[0]], standIn: 'needs-reading', standInText: standInLine('needs-reading', { repoName }) };
  }
  // no decision on the checkpoint (a question composed before the stand-in decided): "Clean accepts" is off
  return { usual: 'accept', usualWhy: null, standIn: 'off', standInText: standInLine('off', { repoName }) };
}

// The mark of a question that is not the acceptance one (a hold, the take-out's second question). `accepting` is false, so
// markOf reads only heldReasons (AC4): the other inputs are neutral placeholders that are never looked at.
const notAcceptanceMark = (heldReasons) => markOf({
  accepting: false, heldReasons, notes: 0, readings: null, guardedTouched: null, screenTouched: null,
  allowedReasons: [], changedAfterMerge: null, deputyAnswered: false,
});

// No stand-in answers a hold or the question asked again (spec table, AC8): every one of them uses this verdict.
const heldVerdict = () => ({ usual: null, usualWhy: null, standIn: 'not-handed-over', standInText: standInLine('not-handed-over', {}) });

function block({ rule, rows, mark, usual, usualWhy, standIn, standInText, noteMax, markText: markLine }) {
  return {
    rule, answers: rows, usual, usualWhy, needsReading: mark.needsReading, why: [...mark.why],
    markText: markLine, standIn, standInText, noteMax,
  };
}

function lines(b, { accepting }) {
  return [
    `Needs reading: ${b.needsReading ? 'yes' : 'no'} (${b.markText})`,
    ...(accepting ? [
      b.usual === 'accept' ? 'The usual answer: accept.' : `No usual answer: ${b.usualWhy}.`,
      `It came to you because ${b.standInText}.`,
    ] : []),
    `A note is at most ${b.noteMax.toLocaleString('en-US')} characters; a longer one is not carried out and the question stays open.`,
  ];
}

module.exports = { MARK_TEXT, STAND_IN_TEXT, STAND_IN_KEYS, markOf, markText, standInLine, noticeMarker, answerRows, acceptVerdict, notAcceptanceMark, heldVerdict, block, lines };
