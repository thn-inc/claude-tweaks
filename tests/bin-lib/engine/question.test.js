'use strict';
// The question module: the mark, the answer rows, the event block and the comment lines (#6808, Task 2).
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const LIB = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib', 'engine');
const q = require(path.join(LIB, 'question'));
const shapes = require(path.join(LIB, 'shapes'));
const { WORDS, NOTE_MAX } = require(path.join(LIB, 'answers'));

const CLEAR = Object.freeze({
  accepting: true, heldReasons: [], notes: 0, readings: { instruction: false, sensitive: false, asked: 'x' },
  guardedTouched: [], screenTouched: [], allowedReasons: [], changedAfterMerge: false, deputyAnswered: false,
});
const INPUTS = Object.keys(CLEAR);

test('AC1.1: the all-clear case needs no reading', () => {
  assert.deepStrictEqual(q.markOf({ ...CLEAR }), { needsReading: false, why: [] });
});

const FLIPS = [
  ['notes 1', { notes: 1 }, 'review-note'],
  ['sensitive', { readings: { instruction: false, sensitive: true, asked: 'x' } }, 'sensitive'],
  ['sensitive as { yes: true }', { readings: { sensitive: { yes: true } } }, 'sensitive'],
  ['readings null', { readings: null }, 'not-read'],
  ['guarded touched', { guardedTouched: ['a'] }, 'guarded-file'],
  ['guarded null', { guardedTouched: null }, 'guarded-not-recorded'],
  ['screen touched', { screenTouched: ['b'] }, 'screen-path'],
  ['screen null', { screenTouched: null }, 'screen-not-recorded'],
  ['guarded null though allowed', { guardedTouched: null, allowedReasons: ['guarded-file'] }, 'guarded-not-recorded'],
  ['screen null though allowed', { screenTouched: null, allowedReasons: ['screen-path'] }, 'screen-not-recorded'],
  ['changed after merge', { changedAfterMerge: true }, 'changed-after-merge'],
  ['history unread', { changedAfterMerge: null }, 'history-unread'],
  ['deputy answered', { deputyAnswered: true }, 'deputy-answered'],
];
for (const [name, flip, code] of FLIPS) {
  test(`AC1.2: ${name} gives ${code} alone`, () => {
    assert.deepStrictEqual(q.markOf({ ...CLEAR, ...flip }), { needsReading: true, why: [code] });
  });
}

test('AC1.4: a touched list that is not an array fails closed as not recorded', () => {
  for (const bad of ['a', {}, 0, false]) {
    assert.deepStrictEqual(q.markOf({ ...CLEAR, guardedTouched: bad }).why, ['guarded-not-recorded']);
    assert.deepStrictEqual(q.markOf({ ...CLEAR, screenTouched: bad }).why, ['screen-not-recorded']);
  }
});

test('AC1.3: several failing inputs come back in MARK_REASONS order', () => {
  const m = q.markOf({ ...CLEAR, deputyAnswered: true, screenTouched: null, notes: 2, guardedTouched: ['a'] });
  assert.deepStrictEqual(m.why, ['review-note', 'guarded-file', 'screen-not-recorded', 'deputy-answered']);
  assert.deepStrictEqual(m.why, shapes.MARK_REASONS.filter((c) => m.why.includes(c)));
});

for (const accepting of [true, false]) {
  for (const key of INPUTS) {
    test(`AC2.1: markOf throws a TypeError naming ${key} when it is undefined (accepting ${accepting})`, () => {
      const inputs = { ...CLEAR, accepting };
      delete inputs[key];
      assert.throws(() => q.markOf(inputs), (err) => err instanceof TypeError && err.message.includes(key));
      assert.throws(() => q.markOf({ ...inputs, [key]: undefined }), TypeError);
    });
  }
}

test('AC3.1: guarded and screen paths are judged apart', () => {
  const base = { ...CLEAR, guardedTouched: ['a'], screenTouched: ['b'] };
  assert.deepStrictEqual(q.markOf({ ...base, allowedReasons: ['guarded-file'] }).why, ['screen-path']);
  assert.deepStrictEqual(q.markOf({ ...base, allowedReasons: ['guarded-file', 'screen-path'] }), { needsReading: false, why: [] });
});

test('AC4.1: a question that is not the Accept question reads only heldReasons', () => {
  const held = (heldReasons, rest = {}) => q.markOf({ ...CLEAR, accepting: false, heldReasons, ...rest });
  assert.deepStrictEqual(held(['screen-path', 'no-merge-grant', 'guarded-file']), { needsReading: true, why: ['guarded-file', 'screen-path'] });
  assert.deepStrictEqual(held(['no-merge-grant']), { needsReading: true, why: ['not-the-acceptance'] });
  assert.deepStrictEqual(held([]), { needsReading: true, why: ['not-the-acceptance'] });
  const failing = { notes: 3, readings: null, guardedTouched: null, screenTouched: null, changedAfterMerge: null, deputyAnswered: true };
  assert.deepStrictEqual(held(['guarded-file'], failing), held(['guarded-file']));
});

test('AC7.1/AC8.1: the stand-in texts', () => {
  assert.deepStrictEqual(Object.keys(q.STAND_IN_TEXT), [...shapes.STAND_IN_REASONS]);
  assert.strictEqual(q.standInLine('off', { repoName: 'claude-tweaks' }), 'the stand-in "Clean accepts" is off in claude-tweaks');
  assert.strictEqual(q.standInLine('needs-reading', { repoName: 'x' }), 'it needs reading');
  assert.strictEqual(q.standInLine('not-handed-over', { repoName: 'x' }), 'no stand-in answers this kind of question');
});

test('the mark texts: one per code, in MARK_REASONS order', () => {
  assert.deepStrictEqual(Object.keys(q.MARK_TEXT), [...shapes.MARK_REASONS]);
  assert.strictEqual(q.MARK_TEXT['guarded-file'], 'a guarded file');
  assert.strictEqual(q.MARK_TEXT['not-the-acceptance'], 'not the acceptance question');
});

test('AC6.1: answerRows keeps WORDS order, filtered to the offers, with newlines made spaces', () => {
  const rows = q.answerRows(['take-out', 'accept', 'change'], (w) => WORDS[w].accepting);
  assert.deepStrictEqual(rows.map((r) => r.word), Object.keys(WORDS).filter((w) => ['take-out', 'accept', 'change'].includes(w)));
  for (const r of rows) {
    assert.strictEqual(r.usage, WORDS[r.word].usage);
    assert.strictEqual(r.effect, WORDS[r.word].accepting.replace(/\n/g, ' '));
    assert.ok(!r.effect.includes('\n'));
  }
  assert.deepStrictEqual(q.answerRows(['accept', 'change'], (w) => WORDS[w].accepting).map((r) => r.word), ['change', 'accept']);
  assert.deepStrictEqual(q.answerRows(['nonsense'], () => 'x'), []);
});

test('markText: mark no, plain and with an allowed path', () => {
  const no = { needsReading: false, why: [] };
  assert.strictEqual(q.markText(no, { guardedAllowed: false, screenAllowed: false }),
    'review left no note · no guarded file or screen path touched · the reviewer\'s verdict is "nothing sensitive" (a model\'s)');
  for (const allowed of [{ guardedAllowed: true, screenAllowed: false }, { guardedAllowed: false, screenAllowed: true }]) {
    assert.strictEqual(q.markText(no, allowed),
      'review left no note · a guarded file or screen path was touched, and you answered its merge yourself · the reviewer\'s verdict is "nothing sensitive" (a model\'s)');
  }
});

test('markText: mark yes joins the why texts with a middle dot', () => {
  assert.strictEqual(q.markText({ needsReading: true, why: ['guarded-file', 'screen-path'] }, { guardedAllowed: false, screenAllowed: false }),
    'a guarded file · a screen path');
  assert.strictEqual(q.markText({ needsReading: true, why: ['not-the-acceptance'] }, {}), 'not the acceptance question');
});

const rows = q.answerRows(['accept', 'change'], (w) => WORDS[w].accepting);
const build = (over = {}) => q.block({
  rule: 'the rule', rows, mark: { needsReading: false, why: [] }, usual: 'accept', usualWhy: null,
  standIn: 'off', standInText: 'the stand-in off', noteMax: NOTE_MAX, markText: 'all clear', ...over,
});

test('block: a plain builder that passes shapes.validateQuestion', () => {
  const b = build();
  assert.deepStrictEqual(Object.keys(b).sort(), [...shapes.QUESTION_REQUIRED].sort());
  assert.deepStrictEqual(shapes.validateQuestion(b, 'accept'), []);
  const yes = build({ mark: { needsReading: true, why: ['review-note'] }, usual: null, usualWhy: 'a note was left open', standIn: 'needs-reading' });
  assert.deepStrictEqual(shapes.validateQuestion(yes, 'accept'), []);
  assert.strictEqual(yes.needsReading, true);
  assert.deepStrictEqual(yes.why, ['review-note']);
});

test('AC9.1: lines for a non-accept question', () => {
  const b = build({ mark: { needsReading: true, why: ['not-the-acceptance'] }, usual: null, usualWhy: null, markText: 'not the acceptance question', standIn: 'not-handed-over', standInText: 'no stand-in' });
  assert.deepStrictEqual(q.lines(b, { accepting: false }), [
    'Needs reading: yes (not the acceptance question)',
    'A note is at most 2,000 characters; a longer one is not carried out and the question stays open.',
  ]);
});

test('AC9.1: lines for the Accept question, usual answer and no usual answer', () => {
  assert.deepStrictEqual(q.lines(build(), { accepting: true }), [
    'Needs reading: no (all clear)',
    'The usual answer: accept.',
    'It came to you because the stand-in off.',
    'A note is at most 2,000 characters; a longer one is not carried out and the question stays open.',
  ]);
  const yes = build({ mark: { needsReading: true, why: ['review-note'] }, usual: null, usualWhy: 'a note was left open', markText: 'a note was left open', standIn: 'needs-reading', standInText: 'it needs reading' });
  assert.deepStrictEqual(q.lines(yes, { accepting: true }), [
    'Needs reading: yes (a note was left open)',
    'No usual answer: a note was left open.',
    'It came to you because it needs reading.',
    'A note is at most 2,000 characters; a longer one is not carried out and the question stays open.',
  ]);
});

test('AC10.1: the note-limit number comes from noteMax', () => {
  assert.strictEqual(build().noteMax, NOTE_MAX);
  const last = (b) => q.lines(b, { accepting: false }).pop();
  assert.strictEqual(last(build({ noteMax: 1234 })), 'A note is at most 1,234 characters; a longer one is not carried out and the question stays open.');
  assert.strictEqual(last(build()), `A note is at most ${NOTE_MAX.toLocaleString('en-US')} characters; a longer one is not carried out and the question stays open.`);
});

test('acceptVerdict: the usual answer and the stand-in reason', () => {
  assert.deepStrictEqual(q.acceptVerdict({ needsReading: false, why: [] }, 'claude-tweaks'), {
    usual: 'accept', usualWhy: null, standIn: 'off', standInText: 'the stand-in "Clean accepts" is off in claude-tweaks',
  });
  assert.deepStrictEqual(q.acceptVerdict({ needsReading: true, why: ['deputy-answered', 'review-note'] }, 'r'), {
    usual: null, usualWhy: 'the deputy answered a hold of it', standIn: 'needs-reading', standInText: 'it needs reading',
  });
});

test('notAcceptanceMark: reads only the reasons it is given, as a hold or the question asked again', () => {
  assert.deepStrictEqual(q.notAcceptanceMark(['screen-path', 'no-merge-grant', 'guarded-file']), { needsReading: true, why: ['guarded-file', 'screen-path'] });
  assert.deepStrictEqual(q.notAcceptanceMark(['gap']), { needsReading: true, why: ['not-the-acceptance'] });
  assert.deepStrictEqual(q.notAcceptanceMark([]), { needsReading: true, why: ['not-the-acceptance'] });
});

test('heldVerdict: no usual answer and no stand-in, in the same words wherever the repository is', () => {
  assert.deepStrictEqual(q.heldVerdict(), {
    usual: null, usualWhy: null, standIn: 'not-handed-over', standInText: 'no stand-in answers this kind of question',
  });
  assert.strictEqual(q.heldVerdict().standInText, q.STAND_IN_TEXT['not-handed-over']);
});

test('AC15.1: the block holds only the engine\'s own words, never a reading, a card line or a path', () => {
  const POISON = 'POISON-/Users/someone/secret.txt reading text';
  const facts = { readings: { instruction: false, sensitive: false, asked: POISON }, guardedTouched: [POISON], screenTouched: [], allowedReasons: ['guarded-file'] };
  const mark = q.markOf({ ...CLEAR, ...facts });
  const verdict = q.acceptVerdict(mark, 'repo');
  const b = q.block({
    rule: 'the rule', rows, mark, ...verdict, noteMax: NOTE_MAX,
    markText: q.markText(mark, { guardedAllowed: true, screenAllowed: false }),
  });
  const everything = JSON.stringify(b) + q.lines(b, { accepting: true }).join('\n');
  assert.ok(!everything.includes('POISON'));
  assert.ok(!everything.includes('/Users/'));
});

test('STAND_IN_TEXT[not-sure] is the generic text', () => {
  assert.strictEqual(q.STAND_IN_TEXT['not-sure'], 'the stand-in was not sure');
  assert.strictEqual(q.standInLine('not-sure', {}), 'the stand-in was not sure');
  assert.strictEqual(Object.keys(q.STAND_IN_TEXT).pop(), 'not-sure');
});
