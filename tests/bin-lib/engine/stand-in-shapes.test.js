'use strict';
// The stand-in's event fields, checkpoint key and reason texts (#6813, Task 2).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const LIB = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib', 'engine');
const shapes = require(path.join(LIB, 'shapes'));
const cp = require(path.join(LIB, 'checkpoint'));
const q = require(path.join(LIB, 'question'));
const EXAMPLE = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', '..', 'plugin', 'engine', 'examples', 'checkpoint.json'), 'utf8'));

const dirs = [];
test.after(() => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });
const itemDir = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stand-in-shapes-'));
  dirs.push(dir);
  const i = cp.itemDir(dir, 'claude-tweaks', 7001);
  fs.mkdirSync(i, { recursive: true });
  return i;
};
const NOW = () => new Date('2026-12-01T10:00:00.000Z');

const DECIDED = {
  v: 2, key: 'k1', at: '2026-12-09T11:41:30.000Z', repo: 'thn-inc/claude-tweaks', item: 7002, order: null, account: 'a1',
  kind: 'decided', decision: 'accept', by: 'clean-accepts', rule: 1, count: 3, comment: 12, text: 'accepted by the stand-in',
};

test('AC12.1: a decided event by the stand-in, with rule, count and comment, validates', () => {
  assert.deepStrictEqual(shapes.validateEvent(DECIDED), { ok: true, errors: [] });
  assert.deepStrictEqual(shapes.DECIDED_BY, ['maintainer', 'clean-accepts', 'deputy']);
  assert.strictEqual(shapes.validateEvent({ ...DECIDED, notice: { comment: 5 } }).ok, true);
  assert.strictEqual(shapes.validateEvent({ ...DECIDED, by: 'maintainer' }).ok, true);
});

test('AC12.2: an unknown by and a string rule are rejected', () => {
  const named = (e, field) => {
    const r = shapes.validateEvent(e);
    assert.strictEqual(r.ok, false, field);
    assert.ok(r.errors.some((m) => new RegExp('\\b' + field + '\\b').test(m)), JSON.stringify(r.errors));
  };
  named({ ...DECIDED, by: 'robot' }, 'by');
  named({ ...DECIDED, rule: '1' }, 'rule');
  named({ ...DECIDED, count: '3' }, 'count');
  named({ ...DECIDED, notice: 'x' }, 'notice');
});

test('AC12.3: the standIn checkpoint key takes null, a yes and a no, and nothing else', () => {
  const i = itemDir();
  const ok = [
    null,
    { by: 'clean-accepts', answer: true, rule: 1, day: '2026-12-01', count: 3 },
    { by: 'clean-accepts', answer: true, rule: 1, day: '2026-12-01', count: 3, comment: 12 },
    { by: 'clean-accepts', answer: false, why: 'over-limit', limit: 20 },
    { by: 'clean-accepts', answer: false, why: 'older-rule', handed: 1, runs: 2 },
    { by: 'clean-accepts', answer: false, why: 'error' },
    { by: 'clean-accepts', answer: false, why: 'over-limit', limit: 0 },
  ];
  for (const standIn of ok) {
    cp.writeCheckpoint(i, { ...EXAMPLE, standIn }, NOW);
    assert.deepStrictEqual(cp.readCheckpoint(i).standIn, standIn);
  }
  const bad = [
    { answer: 'yes' },
    { by: 'clean-accepts', answer: false, why: 'sleepy' },
    { by: 'clean-accepts', answer: false, why: 'over-limit', limit: '20' },
    { by: 'robot', answer: false, why: 'off' },
    { by: 'clean-accepts', answer: true, rule: '1', day: '2026-12-01', count: 3 },
    'yes',
    { by: 'clean-accepts', answer: true, rule: -3, day: '2026-12-01', count: 3 },
    { by: 'clean-accepts', answer: true, rule: 1, day: '2026-12-01', count: 0 },
    { by: 'clean-accepts', answer: true, rule: 1, day: '2026-12-01', count: 3, comment: 0 },
    { by: 'clean-accepts', answer: false, why: 'older-rule', handed: 0, runs: 2 },
    { by: 'clean-accepts', answer: false, why: 'older-rule', handed: 1, runs: 0 },
    { by: 'clean-accepts', answer: false, why: 'over-limit', limit: -1 },
    { by: 'clean-accepts', answer: false, why: 'error', limit: 20 },
    { by: 'clean-accepts', answer: false, why: 'over-limit', handed: 1 },
    { by: 'clean-accepts', answer: false, why: 'off', runs: 2 },
  ];
  for (const standIn of bad) {
    assert.throws(() => cp.writeCheckpoint(i, { ...EXAMPLE, standIn }, NOW), /standIn must be/, JSON.stringify(standIn));
  }
});

test('the three new reasons are on STAND_IN_REASONS and each has a text, in the same order', () => {
  assert.deepStrictEqual(shapes.STAND_IN_REASONS, ['needs-reading', 'off', 'not-handed-over', 'error', 'older-rule', 'over-limit', 'not-sure', 'drafted']);
  assert.deepStrictEqual(Object.keys(q.STAND_IN_TEXT), [...shapes.STAND_IN_REASONS]);
});

test('every reason the stand-in decides with (WHY) is on STAND_IN_REASONS', () => {
  const standIn = require(path.join(LIB, 'stand-in'));
  for (const why of standIn.WHY) assert.ok(shapes.STAND_IN_REASONS.includes(why), why);
});

test('standInLine fills every placeholder it is given', () => {
  assert.ok(q.standInLine('over-limit', { repoName: 'r', limit: 20 }).includes('used its 20 answers'));
  const older = q.standInLine('older-rule', { repoName: 'r', handed: 1, runs: 2 });
  assert.ok(older.includes('rule 1') && older.includes('runs rule 2'), older);
  assert.ok(q.standInLine('off', { repoName: 'r' }).includes('in r'));
  assert.ok(!q.standInLine('error', { repoName: 'r' }).includes('{'));
});
