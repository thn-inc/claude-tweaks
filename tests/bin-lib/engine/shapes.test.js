'use strict';
// The engine's file shapes (#6382): event lines and the checkpoint (AC1.1, AC3, AC4.1).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const LIB = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib');
const {
  EXAMPLES_DIR, VERSIONS, EVENT_KINDS, EVENT_REQUIRED, EVENT_KIND_REQUIRED, CHECKPOINT_REQUIRED, FIELD_TYPES, typeErrors,
  validateEvent, validateCheckpoint, parseEventLines,
} = require(path.join(LIB, 'engine', 'shapes'));

const copy = (value) => JSON.parse(JSON.stringify(value));
const eventsText = fs.readFileSync(path.join(EXAMPLES_DIR, 'events.jsonl'), 'utf8');
const EVENTS = parseEventLines(eventsText).map((e) => e.event);
const CHECKPOINT = JSON.parse(fs.readFileSync(path.join(EXAMPLES_DIR, 'checkpoint.json'), 'utf8'));
const lineOf = (kind, station, step) => EVENTS.find((e) => e.kind === kind && (!station || (e.station === station && e.step === step)));

test('AC1.1: every event line in the example validates', () => {
  const parsed = parseEventLines(eventsText);
  assert.strictEqual(parsed.length, 10);
  for (const p of parsed) {
    assert.strictEqual(p.error, undefined, `line ${p.line}`);
    assert.deepStrictEqual(validateEvent(p.event), { ok: true, errors: [] }, `line ${p.line}`);
  }
  assert.deepStrictEqual([...new Set(EVENTS.map((e) => e.kind))].sort(), [...EVENT_KINDS].sort());
  assert.strictEqual(EVENTS.filter((e) => e.kind === 'finished' && e.step === 'read').length, 1);
});

test('AC1.1: the example checkpoint validates', () => {
  assert.deepStrictEqual(validateCheckpoint(CHECKPOINT), { ok: true, errors: [] });
});

test('AC3.1: an event and a checkpoint with an unknown extra field still validate', () => {
  for (const e of EVENTS) {
    assert.strictEqual(validateEvent({ ...copy(e), extra: { anything: true } }).ok, true, e.kind);
  }
  assert.strictEqual(validateCheckpoint({ ...copy(CHECKPOINT), extra: { anything: true } }).ok, true);
});

test('AC3.2: an event or checkpoint missing a required field fails', () => {
  for (const e of EVENTS) {
    for (const field of [...EVENT_REQUIRED, ...EVENT_KIND_REQUIRED[e.kind]]) {
      const c = copy(e);
      delete c[field];
      const r = validateEvent(c);
      assert.strictEqual(r.ok, false, `${e.kind} without ${field}`);
      assert.ok(r.errors.some((m) => m === `${field} is required` || m === `${e.kind} event requires ${field}`), `${e.kind} without ${field}: ${r.errors}`);
    }
  }
  for (const field of CHECKPOINT_REQUIRED) {
    const c = copy(CHECKPOINT);
    delete c[field];
    const r = validateCheckpoint(c);
    assert.strictEqual(r.ok, false, field);
    assert.ok(r.errors.includes(`${field} is required`), `${field}: ${r.errors}`);
  }
  for (const field of ['station', 'step', 'try']) {
    const c = copy(CHECKPOINT);
    delete c.last[field];
    const r = validateCheckpoint(c);
    assert.strictEqual(r.ok, false, `last.${field}`);
    assert.ok(r.errors.includes(`last.${field} is required`), `last.${field}: ${r.errors}`);
  }
});

test('AC4.1: every example event and the checkpoint carry their version, and a missing or non-integer one fails', () => {
  for (const e of EVENTS) {
    assert.strictEqual(e.v, VERSIONS.event);
    for (const v of [undefined, '2', 2.5, 0]) {
      const c = copy(e);
      if (v === undefined) delete c.v; else c.v = v;
      assert.strictEqual(validateEvent(c).ok, false, `${e.kind} v=${String(v)}`);
    }
    assert.strictEqual(validateEvent({ ...copy(e), v: 3 }).ok, true, e.kind);
  }
  assert.strictEqual(CHECKPOINT.v, VERSIONS.checkpoint);
  for (const v of [undefined, '1', 1.5, 0]) {
    const c = copy(CHECKPOINT);
    if (v === undefined) delete c.v; else c.v = v;
    assert.strictEqual(validateCheckpoint(c).ok, false, String(v));
  }
  assert.strictEqual(validateCheckpoint({ ...copy(CHECKPOINT), v: 3 }).ok, true);
});

test('an unknown event kind fails', () => {
  const r = validateEvent({ ...copy(EVENTS[0]), kind: 'paused' });
  assert.strictEqual(r.ok, false);
  assert.ok(r.errors.some((m) => m.includes('paused')));
});

test('a worker step\'s finished event needs its worker block', () => {
  const impl = lineOf('finished', 'build', 'implement');
  const noWorker = copy(impl);
  delete noWorker.worker;
  const r1 = validateEvent(noWorker);
  assert.strictEqual(r1.ok, false);
  assert.ok(r1.errors.some((m) => m.includes('worker')));

  const code = { ...copy(impl), station: 'schedule', step: 'workspace' };
  delete code.worker;
  assert.strictEqual(validateEvent(code).ok, true);

  const unknown = { ...copy(impl), station: 'nowhere', step: 'nothing' };
  const r2 = validateEvent(unknown);
  assert.strictEqual(r2.ok, false);
  assert.ok(r2.errors.some((m) => m.includes('nowhere.nothing')));

  for (const drop of [(w) => delete w.rewritten, (w) => delete w.tokens.cacheRead]) {
    const c = copy(impl);
    drop(c.worker);
    assert.strictEqual(validateEvent(c).ok, false);
  }

  const interrupted = lineOf('interrupted');
  assert.strictEqual(interrupted.worker.rewritten, undefined);
  assert.strictEqual(validateEvent(interrupted).ok, true);
  const noTokens = copy(interrupted);
  delete noTokens.worker.tokens;
  assert.strictEqual(validateEvent(noTokens).ok, false);
  const badToken = copy(interrupted);
  badToken.worker.tokens.input = -1;
  assert.strictEqual(validateEvent(badToken).ok, false);
});

test('a worker block\'s other fields are typed when present', () => {
  const impl = lineOf('finished', 'build', 'implement');
  for (const [key, bad] of [['model', 3], ['effort', 3], ['turns', 'x'], ['firstTurn', -1], ['rewritten', 1.5]]) {
    const c = copy(impl);
    c.worker[key] = bad;
    const r = validateEvent(c);
    assert.strictEqual(r.ok, false, key);
    assert.ok(r.errors.some((m) => m.startsWith(`worker.${key} must be`)), key);
  }
  const zero = copy(impl);
  zero.worker.turns = 0;
  zero.worker.rewritten = 0;
  assert.strictEqual(validateEvent(zero).ok, true);
});

test('validateEvent takes an explicit process over the shipped one', () => {
  const impl = lineOf('finished', 'build', 'implement');
  const other = validateEvent(impl, { process: { stations: { build: [{ step: 'other', by: 'code' }] } } });
  assert.strictEqual(other.ok, false);
  assert.ok(other.errors.includes('finished event names unknown step build.implement'), other.errors.join('; '));
  assert.strictEqual(validateEvent(impl).ok, true);
});

test('the Review step\'s readings are checked when present', () => {
  const review = EVENTS.find((e) => e.readings);
  assert.ok(review);
  assert.strictEqual(validateEvent(review).ok, true);
  const bad = copy(review);
  bad.readings.sensitive.yes = 'no';
  assert.strictEqual(validateEvent(bad).ok, false);
  const noAsked = copy(review);
  delete noAsked.readings.asked;
  const r = validateEvent(noAsked);
  assert.strictEqual(r.ok, false);
  assert.ok(r.errors.some((m) => m.includes('asked')));
  const none = copy(review);
  delete none.readings;
  assert.strictEqual(validateEvent(none).ok, true);
});

test('a changed field type fails', () => {
  assert.strictEqual(validateEvent({ ...copy(EVENTS[0]), item: '7001' }).ok, false);
  assert.strictEqual(validateCheckpoint({ ...copy(CHECKPOINT), pushed: 'yes' }).ok, false);
  assert.strictEqual(validateEvent({ ...copy(EVENTS[0]), order: 12 }).ok, true);
});

test('every example field has the frozen type', () => {
  const check = (shape, obj, label) => {
    assert.deepStrictEqual(typeErrors(shape, obj), [], label);
    for (const field of Object.keys(obj)) {
      assert.ok(field in FIELD_TYPES[shape], `${label}: ${field} is not pinned in FIELD_TYPES.${shape}`);
    }
  };
  for (const e of EVENTS) check('event', e, e.kind);
  check('checkpoint', CHECKPOINT, 'checkpoint');
});

test('parseEventLines skips blank lines and names a malformed line', () => {
  const out = parseEventLines('{"a":1}\n\n{bad\n');
  assert.strictEqual(out.length, 2);
  assert.deepStrictEqual(out[0], { line: 1, event: { a: 1 } });
  assert.strictEqual(out[1].line, 3);
  assert.match(out[1].error, /line 3/);
});

test('events and the checkpoint validate with CRLF line endings', () => {
  const crlf = parseEventLines(eventsText.replace(/\n/g, '\r\n'));
  assert.deepStrictEqual(crlf, parseEventLines(eventsText));
  for (const p of crlf) assert.strictEqual(validateEvent(p.event).ok, true);
  // Discriminates because JSON.parse quotes the offending line in its error, so a stray \r would show (Node 20 and 26).
  const bad = parseEventLines('{"a":1}\r\n\r\nnope\r\n');
  assert.deepStrictEqual(bad, parseEventLines('{"a":1}\n\nnope\n'));
  assert.doesNotMatch(bad[1].error, /\r/);
  const cp = JSON.parse(fs.readFileSync(path.join(EXAMPLES_DIR, 'checkpoint.json'), 'utf8').replace(/\n/g, '\r\n'));
  assert.deepStrictEqual(cp, CHECKPOINT);
});
