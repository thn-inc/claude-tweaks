'use strict';
// Rule 1 of "Clean accepts" pinned in one place (#6813, AC8): its number and text, what decide does with it, the Accept rows
// of the mark it reads and the notice marker. A rule is a number: a change to any of these is a new number, added as a new
// entry beside the old one in PINS, never an edit of it.
const test = require('node:test');
const assert = require('node:assert');
const standIn = require('../../../plugin/bin/lib/engine/stand-in');
const question = require('../../../plugin/bin/lib/engine/question');
const deputy = require('../../../plugin/bin/lib/engine/deputy');
const crypto = require('node:crypto');

const CLEAR = Object.freeze({
  accepting: true, heldReasons: [], notes: 0, readings: { sensitive: false }, guardedTouched: [], screenTouched: [],
  allowedReasons: [], changedAfterMerge: false, deputyAnswered: false,
});
const ON = Object.freeze({ on: true, rule: 1, limit: 20 });

const PINS = {
  1: {
    rule: {
      name: 'clean-accepts', number: 1, answers: 'accept', reads: 'the mark needs no reading',
      text: 'it accepts when review left no note, the reviewer\'s verdict is "nothing sensitive", no guarded file or screen path was touched or you answered the item\'s merge yourself, the item was not changed after its merge, and the deputy answered no hold of it.',
    },
    decisions: [
      [{ settings: ON, needsReading: false, used: 0 }, { answer: true, rule: 1, count: 1 }],
      [{ settings: ON, needsReading: false, used: 19 }, { answer: true, rule: 1, count: 20 }],
      [{ settings: ON, needsReading: true, used: 0 }, { answer: false, why: 'needs-reading' }],
      [{ settings: ON, needsReading: false, used: 20 }, { answer: false, why: 'over-limit' }],
      [{ settings: { on: false, rule: null, limit: 20 }, needsReading: false, used: 0 }, { answer: false, why: 'off' }],
      [{ settings: { on: true, rule: 2, limit: 20 }, needsReading: false, used: 0 }, { answer: false, why: 'older-rule', handed: 2, runs: 1 }],
      [{ settings: { unreadable: true }, needsReading: false, used: 0 }, { answer: false, why: 'error' }],
    ],
    // one row per condition: the input that changes, and the mark's reason code it must give
    marks: [
      [{}, { needsReading: false, why: [] }],
      [{ notes: 1 }, { needsReading: true, why: ['review-note'] }],
      [{ readings: { sensitive: true } }, { needsReading: true, why: ['sensitive'] }],
      [{ readings: null }, { needsReading: true, why: ['not-read'] }],
      [{ guardedTouched: ['a.js'] }, { needsReading: true, why: ['guarded-file'] }],
      [{ guardedTouched: ['a.js'], allowedReasons: ['guarded-file'] }, { needsReading: false, why: [] }],
      [{ screenTouched: ['a.css'] }, { needsReading: true, why: ['screen-path'] }],
      [{ screenTouched: ['a.css'], allowedReasons: ['screen-path'] }, { needsReading: false, why: [] }],
      [{ changedAfterMerge: true }, { needsReading: true, why: ['changed-after-merge'] }],
      [{ deputyAnswered: true }, { needsReading: true, why: ['deputy-answered'] }],
    ],
    marker: [[2, 3, '<!-- engine-notice clean-accepts rule 2 to 3 -->']],
  },
};

// impl: { RULE, decide, markOf, noticeMarker }. Throws on the first difference from the pin of the number it runs. The entry of the
// running number must exist; old entries stay beside it, and only their notice-marker rows are still checked (that format is frozen).
function pinRules(impl, pins = PINS) {
  const number = String(impl.RULE.number);
  const pin = pins[number];
  assert.ok(pin, 'rule ' + number + ': no pinned entry for the running number');
  assert.deepStrictEqual({ ...impl.RULE }, pin.rule, 'rule ' + number + ': the descriptor');
  for (const [input, want] of pin.decisions) {
    assert.deepStrictEqual(impl.decide({ ...input, rule: impl.RULE }), want, 'rule ' + number + ': decide ' + JSON.stringify(input));
  }
  for (const [change, want] of pin.marks) {
    assert.deepStrictEqual(impl.markOf({ ...CLEAR, ...change }), want, 'rule ' + number + ': mark ' + JSON.stringify(change));
  }
  for (const [n, entry] of Object.entries(pins)) {
    for (const [handed, runs, want] of entry.marker) assert.strictEqual(impl.noticeMarker(handed, runs), want, 'rule ' + n + ': the marker');
  }
}

const shipped = { RULE: standIn.RULE, decide: standIn.decide, markOf: question.markOf, noticeMarker: standIn.noticeMarker };

test('AC8.1: the shipped rule 1 matches its pin: descriptor, decisions, Accept marks and notice marker', () => {
  pinRules(shipped);
  assert.ok(Object.isFrozen(standIn.RULE));
});

test('AC8.2: go-red: a rule text one character different under the same number fails the pin', () => {
  const text = standIn.RULE.text.replace('review left no note', 'review left no notes');
  assert.throws(() => pinRules({ ...shipped, RULE: Object.freeze({ ...standIn.RULE, text }) }), /rule 1: the descriptor/);
});

test('AC8.3: go-red: a decide that answers when the mark needs reading fails the pin', () => {
  const decide = (input) => (input.needsReading ? { answer: true, rule: 1, count: input.used + 1 } : standIn.decide(input));
  assert.throws(() => pinRules({ ...shipped, decide }), /rule 1: decide/);
});

test('AC8.3: go-red: a markOf that clears an Accept question with an open review note fails the pin', () => {
  const markOf = (inputs) => (inputs.notes !== 0 ? { needsReading: false, why: [] } : question.markOf(inputs));
  assert.throws(() => pinRules({ ...shipped, markOf }), /rule 1: mark/);
});

test('AC8.4: go-red: a notice marker one character different fails the pin', () => {
  const noticeMarker = (handed, runs) => standIn.noticeMarker(handed, runs).replace('rule', 'rules');
  assert.throws(() => pinRules({ ...shipped, noticeMarker }), /rule 1: the marker/);
});

test('AC8: a pin for a new rule number sits beside rule 1: the running number is checked against its own entry, the old entry stays', () => {
  const rule2 = Object.freeze({ ...standIn.RULE, number: 2, text: 'a later rule.' });
  const pin2 = {
    rule: { ...PINS[1].rule, number: 2, text: 'a later rule.' },
    decisions: [[{ settings: { on: true, rule: 2, limit: 20 }, needsReading: false, used: 0 }, { answer: true, rule: 2, count: 1 }]],
    marks: PINS[1].marks,
    marker: PINS[1].marker,
  };
  assert.doesNotThrow(() => pinRules({ ...shipped, RULE: rule2 }, { 1: PINS[1], 2: pin2 }));
  assert.doesNotThrow(() => pinRules(shipped, { 1: PINS[1], 2: pin2 }));
  assert.throws(() => pinRules({ ...shipped, RULE: rule2 }, { 1: PINS[1] }), /no pinned entry/);
  assert.throws(() => pinRules({ ...shipped, RULE: Object.freeze({ ...standIn.RULE, text: 'changed.' }) }, { 1: PINS[1], 2: pin2 }), /rule 1: the descriptor/);
});

// ---- rule 1 of the deputy (#6815, AC16): the instructions file, the four tables and the rule text, pinned to the number 1 ----

const DEPUTY_PINS = {
  1: {
    instructionsSha256: '6e9cfdf4fe9cbd7017381112eb9372eb600bf74e3e934598c10cc7f3ad922f47',
    allowed: { 'third-trip-back': 'run-again', 'no-ci-run': 'run-again', ceiling: 'change', 'no-valid-card': 'change' },
    shown: { 'third-trip-back': 'output', 'no-ci-run': 'found', ceiling: 'card', 'no-valid-card': 'card' },
    inputLimits: { question: 4000, card: 4000, 'failing-output': 8000, issue: 12000 },
    step: { tools: [], turns: 2, context: 40000, tries: 1, due: 300 },
    ruleText: 'where Test or CI failed three times or no CI run started it answers "run again"; where two tries ended at a ceiling or without a valid card it answers "change" with a note. Once per item, and only when it can quote the cause from what it was shown. Every other hold is passed on to you. It never merges, accepts, takes out or stops.',
  },
};

// impl: { RULE, ALLOWED, SHOWN, INPUT_LIMITS, STEP, ruleText, instructions }. Throws on the first difference from the pin of the
// number it runs; a change to what the deputy reads, answers or says is a new number with a new entry beside this one.
function pinDeputy(impl, pins = DEPUTY_PINS) {
  const number = String(impl.RULE);
  const pin = pins[number];
  assert.ok(pin, 'deputy rule ' + number + ': no pinned entry for the running number');
  assert.strictEqual(crypto.createHash('sha256').update(impl.instructions(), 'utf8').digest('hex'), pin.instructionsSha256, 'deputy rule ' + number + ': plugin/engine/deputy.md');
  assert.deepStrictEqual({ ...impl.ALLOWED }, pin.allowed, 'deputy rule ' + number + ': ALLOWED');
  assert.deepStrictEqual({ ...impl.SHOWN }, pin.shown, 'deputy rule ' + number + ': SHOWN');
  assert.deepStrictEqual({ ...impl.INPUT_LIMITS }, pin.inputLimits, 'deputy rule ' + number + ': INPUT_LIMITS');
  assert.deepStrictEqual({ ...impl.STEP }, pin.step, 'deputy rule ' + number + ': STEP');
  assert.strictEqual(impl.ruleText(), pin.ruleText, 'deputy rule ' + number + ': the rule text');
}

const deputyShipped = { RULE: deputy.RULE, ALLOWED: deputy.ALLOWED, SHOWN: deputy.SHOWN, INPUT_LIMITS: deputy.INPUT_LIMITS, STEP: deputy.STEP, ruleText: deputy.ruleText, instructions: deputy.instructions };

test('AC16.1: the deputy rule 1 pin holds: deputy.md, ALLOWED, SHOWN, INPUT_LIMITS and STEP equal their pinned values while RULE is 1', () => {
  assert.strictEqual(deputy.RULE, 1);
  pinDeputy(deputyShipped);
});

test('AC16.2: go-red: deputy.md with one character changed fails the pin', () => {
  assert.throws(() => pinDeputy({ ...deputyShipped, instructions: () => deputy.instructions().replace('Answer pass when not sure', 'Answer pass when unsure') }), /deputy.md/);
});

for (const [table, change] of [
  ['ALLOWED', (t) => ({ ...t, ceiling: 'run-again' })],
  ['SHOWN', (t) => ({ ...t, ceiling: 'output' })],
  ['INPUT_LIMITS', (t) => ({ ...t, card: 4001 })],
  ['STEP', (t) => ({ ...t, turns: 3 })],
]) {
  test('AC16.2: go-red: one value of ' + table + ' changed fails the pin', () => {
    assert.throws(() => pinDeputy({ ...deputyShipped, [table]: Object.freeze(change(deputy[table])) }), new RegExp(table));
  });
}

test('AC16.2: go-red: a rule text one character different under the same number fails the pin', () => {
  assert.throws(() => pinDeputy({ ...deputyShipped, ruleText: () => deputy.ruleText().replace('Once per item', 'Once per items') }), /rule text/);
});

test('AC16: a pin for a new deputy rule number sits beside rule 1, and the running number needs its own entry', () => {
  assert.throws(() => pinDeputy({ ...deputyShipped, RULE: 2 }), /no pinned entry/);
  assert.doesNotThrow(() => pinDeputy({ ...deputyShipped, RULE: 2 }, { 1: DEPUTY_PINS[1], 2: DEPUTY_PINS[1] }));
});
