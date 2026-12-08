'use strict';
// The `measured` event kind (#6814): the closed kind list, the example line, the doc and the validator's rules.
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const ROOT = path.join(__dirname, '..', '..', '..');
const { EVENT_KINDS, validateEvent, parseEventLines, isIsoTime } = require(path.join(ROOT, 'plugin', 'bin', 'lib', 'engine', 'shapes'));
const { readText } = require(path.join(ROOT, 'tests', 'helpers', 'read-skill'));

const BASE_KINDS = 14;
const MAIN_KINDS = [
  'planned', 'started', 'finished', 'sent-back', 'interrupted', 'waiting', 'held', 'decided', 'stopped',
  'refused', 'paused', 'resumed', 'word', 'line',
];
const eventsText = readText(path.join(ROOT, 'plugin', 'engine', 'examples', 'events.jsonl'));
const docText = readText(path.join(ROOT, 'docs', 'engine-files.md'));
const lines = eventsText.split('\n').filter((l) => l.trim() !== '').map((l) => JSON.parse(l));
const measuredLines = lines.filter((e) => e.kind === 'measured');

test('AC16.1: EVENT_KINDS holds exactly one kind more than main, and it is measured', () => {
  assert.strictEqual(EVENT_KINDS.length, BASE_KINDS + 1);
  assert.ok(EVENT_KINDS.includes('measured'));
  assert.deepStrictEqual(EVENT_KINDS.filter((k) => k !== 'measured'), MAIN_KINDS);
});

test('AC16.2: the example file gains exactly one measured line, which validates', () => {
  assert.strictEqual(measuredLines.length, 1);
  assert.deepStrictEqual(validateEvent(measuredLines[0]), { ok: true, errors: [] });
  assert.strictEqual(measuredLines[0].item, null);
  assert.strictEqual(typeof measuredLines[0].repo, 'string');
  assert.strictEqual(parseEventLines(eventsText).length, lines.length);
});

test('AC16.3: docs/engine-files.md names measured with its required fields and both count sentences say fifteen', () => {
  const row = docText.split('\n').find((l) => l.startsWith('| `measured` |'));
  assert.ok(row, 'a kinds-table row for measured');
  const cell = row.split('|')[2];
  for (const f of ['reading', 'final', 'merged']) assert.ok(cell.includes('`' + f + '`'), f);
  assert.ok(docText.includes('The closed set of fifteen kinds.'));
  assert.ok(docText.includes('a closed set of fifteen kinds'));
  assert.ok(!docText.includes('fourteen kinds'));
  assert.ok(!docText.includes('closed set of fourteen'));
});

test('AC16.4: the count pins (shapes.test.js, engine-files-doc.test.js) rely on fifteen kinds', () => {
  assert.strictEqual(EVENT_KINDS.length, 15);
});

test('AC20.1: release-compat precondition: measured is in EVENT_KINDS beside the release-1 kinds', () => {
  assert.ok(EVENT_KINDS.includes('measured'));
});

test('a measured event validates and its rules are enforced', () => {
  const ok = measuredLines[0];
  assert.ok(ok, 'the example line');
  assert.deepStrictEqual(validateEvent({ ...ok, somethingLater: 1 }), { ok: true, errors: [] });
  const without = { ...ok };
  delete without.reading;
  const cases = [
    [without, 'measured event requires reading'],
    [{ ...ok, reading: 15 }, 'reading must be 10, 20 or 30'],
    [{ ...ok, reading: '10' }, 'reading'],
    [{ ...ok, final: 'no' }, 'final'],
    [{ ...ok, merged: -1 }, 'merged must not be negative'],
    [{ ...ok, merged: ok.reading + 1 }, 'merged must equal reading'],
    [{ ...ok, overruled: -1 }, 'overruled must not be negative'],
    [{ ...ok, leftOut: -1 }, 'leftOut must not be negative'],
    [{ ...ok, unit: 'euros' }, 'unit'],
    [{ ...ok, repo: null }, 'measured event requires a non-null repo and a null item'],
    [{ ...ok, item: 7 }, 'measured event requires a non-null repo and a null item'],
  ];
  for (const [event, message] of cases) {
    const r = validateEvent(event);
    assert.strictEqual(r.ok, false, message);
    assert.ok(r.errors.some((m) => m.includes(message)), message + ' in ' + JSON.stringify(r.errors));
  }
});

test('the example decided line carries answer and answeredAt', () => {
  const d = lines.find((e) => e.kind === 'decided' && e.decision === 'accept');
  assert.ok(Number.isInteger(d.answer));
  assert.ok(isIsoTime(d.answeredAt));
});
