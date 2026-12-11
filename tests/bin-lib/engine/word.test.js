'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const events = require('../../../plugin/bin/lib/engine/events');
const shapes = require('../../../plugin/bin/lib/engine/shapes');
const standInRule = require('../../../plugin/bin/lib/engine/stand-in');
const files = require('../../../plugin/bin/lib/engine/files');
const { KNOWS, sayWord } = require('../../../plugin/bin/lib/engine/word');
const deputy = require('../../../plugin/bin/lib/engine/deputy');

const T0 = Date.parse('2026-12-07T12:00:00.000Z');
const made = [];
const folder = () => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'word-')); made.push(dir); return dir; };
test.after(() => { for (const dir of made) fs.rmSync(dir, { recursive: true, force: true }); });
const lines = (dir) => fs.readFileSync(path.join(dir, 'events.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
const put = (dir, kind, ms, version = files.engineVersion()) => fs.appendFileSync(path.join(dir, 'events.jsonl'), JSON.stringify(
  kind === 'word'
    ? { v: 2, key: 'a'.repeat(16), at: new Date(ms).toISOString(), order: null, account: 'x', kind, repo: null, item: null, version, knows: [...KNOWS] }
    : { v: 2, key: 'b'.repeat(16), at: new Date(ms).toISOString(), order: null, account: 'x', kind }) + '\n');
const say = (dir, nowMs, first = false) => sayWord({ dir, now: nowMs, account: 'acct', first });

test('AC5.1: the first call on an empty folder writes one word', () => {
  const dir = folder();
  assert.deepStrictEqual(say(dir, T0, true), { written: true });
  const [e, ...rest] = lines(dir);
  assert.strictEqual(rest.length, 0);
  assert.strictEqual(e.kind, 'word');
  assert.strictEqual(e.version, files.engineVersion());
  assert.deepStrictEqual(e.knows, KNOWS);
  assert.strictEqual(e.repo, null);
  assert.strictEqual(e.item, null);
  assert.strictEqual(e.account, 'acct');
});

for (const [id, label, ago, count] of [['AC6.1', '30 s', 30000, 1], ['AC6.2', '59.999 s', 59999, 1], ['AC6.3', 'exactly 60 s', 60000, 2]]) {
  test(`${id}: ${label} after its own word writes ${count === 1 ? 'nothing' : 'one more'}`, () => {
    const dir = folder();
    put(dir, 'word', T0 - ago);
    assert.deepStrictEqual(say(dir, T0), { written: count === 2 });
    assert.strictEqual(lines(dir).length, count);
    if (count === 2) assert.strictEqual(lines(dir)[1].kind, 'word');
  });
}

for (const [id, label, ago, count] of [['AC6.4', '59.999 s', 59999, 1], ['AC6.5', 'exactly 60 s', 60000, 2]]) {
  test(`${id}: another event ${label} before writes ${count === 1 ? 'nothing' : 'one'}`, () => {
    const dir = folder();
    put(dir, 'started', T0 - ago);
    assert.deepStrictEqual(say(dir, T0), { written: count === 2 });
    assert.strictEqual(lines(dir).length, count);
    if (count === 2) assert.strictEqual(lines(dir)[1].kind, 'word');
  });
}

test('AC7.1: first call, newest non-word 10 s old and no word under 60 s, writes one', () => {
  const dir = folder();
  put(dir, 'started', T0 - 10000);
  put(dir, 'word', T0 - 120000);
  assert.deepStrictEqual(say(dir, T0, true), { written: true });
  assert.strictEqual(lines(dir).length, 3);
});
test('AC7.2: first call with a word 30 s old writes none', () => {
  const dir = folder();
  put(dir, 'word', T0 - 30000);
  assert.deepStrictEqual(say(dir, T0, true), { written: false });
  assert.strictEqual(lines(dir).length, 1);
});
test('AC7.4: first call with a word 30 s old from other code writes one (a restart onto a new version says it at once)', () => {
  const dir = folder();
  put(dir, 'word', T0 - 30000, '0.0.0-older');
  assert.deepStrictEqual(say(dir, T0, true), { written: true });
  assert.strictEqual(lines(dir)[1].version, files.engineVersion());
});
test('AC7.3: first call with a word exactly 60 s old writes one', () => {
  const dir = folder();
  put(dir, 'word', T0 - 60000);
  assert.deepStrictEqual(say(dir, T0, true), { written: true });
  assert.strictEqual(lines(dir).length, 2);
});

test('AC8.1: a line dated after now is skipped', () => {
  const dir = folder();
  put(dir, 'word', T0 + 300000);
  assert.deepStrictEqual(say(dir, T0), { written: true });
  assert.strictEqual(lines(dir).length, 2);
});
test('AC8.1: first call with only a future-dated word writes one', () => {
  const dir = folder();
  put(dir, 'word', T0 + 300000);
  assert.deepStrictEqual(say(dir, T0, true), { written: true });
  assert.strictEqual(lines(dir).length, 2);
});
test('AC8.1: a line with an unparseable at is skipped as if absent', () => {
  const dir = folder();
  fs.appendFileSync(path.join(dir, 'events.jsonl'), JSON.stringify({ v: 2, key: 'c'.repeat(16), at: 'not a date', kind: 'started' }) + '\n');
  assert.deepStrictEqual(say(dir, T0), { written: true });
  assert.strictEqual(lines(dir).length, 2);
});

test('KNOWS holds set-aside and priority-first (Deliverable 7)', () => {
  const names = KNOWS.map((e) => e.name);
  assert.ok(names.includes('set-aside') && names.includes('priority-first'));
  assert.strictEqual(names.indexOf('priority-first'), names.indexOf('set-aside') + 1, 'set-aside then priority-first, adjacent');
  assert.strictEqual(names[names.length - 1], 'branches-up-to-date', 'appended after main\'s entries');
});

test('AC11.1: KNOWS holds count-mark with no rule', () => {
  assert.deepStrictEqual(KNOWS.find((e) => e.name === 'count-mark'), { name: 'count-mark' });
});

test('AC13.1: KNOWS is frozen, its names are valid and unique, and the list is pinned', () => {
  assert.ok(Object.isFrozen(KNOWS));
  const names = KNOWS.map((e) => e.name);
  for (const e of KNOWS) { assert.ok(Object.isFrozen(e)); assert.match(e.name, /^[a-z][a-z0-9-]*$/); }
  assert.strictEqual(new Set(names).size, names.length);
  assert.deepStrictEqual(names, ['questions-carry-answers', 'answers-while-working', 'run-again', 'settings-issue', 'clean-accepts', 'deputy', 'set-aside', 'priority-first', 'questions-carry-card', 'deputy-drafts', 'count-mark', 'branches-up-to-date']);
});

test('AC12.1: KNOWS lists questions-carry-card with no rule', () => {
  assert.deepStrictEqual(KNOWS.find((e) => e.name === 'questions-carry-card'), { name: 'questions-carry-card' });
});

test('AC13.1: the word lists branches-up-to-date with rule 1', () => {
  assert.deepStrictEqual(KNOWS.find((e) => e.name === 'branches-up-to-date'), { name: 'branches-up-to-date', rule: 1 });
});

test('AC15.1: KNOWS holds clean-accepts with the rule number, and a word event carrying it passes validateEvent', () => {
  assert.deepStrictEqual(KNOWS.find((e) => e.name === 'clean-accepts'), { name: 'clean-accepts', rule: standInRule.RULE.number });
  assert.strictEqual(KNOWS.find((e) => e.name === 'clean-accepts').rule, 1);
  const event = { v: 2, key: 'a'.repeat(16), at: new Date(T0).toISOString(), order: null, account: 'x', kind: 'word', repo: null, item: null, version: '6.192.0', knows: [...KNOWS] };
  assert.deepStrictEqual(shapes.validateEvent(event), { ok: true, errors: [] });
});

test('KNOWS holds deputy with the rule number, and a word event carrying it passes validateEvent', () => {
  assert.deepStrictEqual(KNOWS.find((e) => e.name === 'deputy'), { name: 'deputy', rule: deputy.RULE });
  assert.strictEqual(KNOWS.find((e) => e.name === 'deputy').rule, 1);
  const event = { v: 2, key: 'a'.repeat(16), at: new Date(T0).toISOString(), order: null, account: 'x', kind: 'word', repo: null, item: null, version: '6.192.0', knows: [...KNOWS] };
  assert.deepStrictEqual(shapes.validateEvent(event), { ok: true, errors: [] });
});

test('#6956 AC18.1: KNOWS lists deputy-drafts with no rule and keeps deputy with rule 1; a word carrying it validates', () => {
  assert.deepStrictEqual(KNOWS.find((e) => e.name === 'deputy-drafts'), { name: 'deputy-drafts' });
  assert.deepStrictEqual(KNOWS.find((e) => e.name === 'deputy'), { name: 'deputy', rule: 1 });
  const event = { v: 2, key: 'a'.repeat(16), at: new Date(T0).toISOString(), order: null, account: 'x', kind: 'word', repo: null, item: null, version: '6.195.0', knows: [...KNOWS] };
  assert.deepStrictEqual(shapes.validateEvent(event), { ok: true, errors: [] });
});

test('settings, word, item-state, answers, holds and deputy each load first in a fresh require cache', () => {
  const dir = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib', 'engine');
  const saved = { ...require.cache };
  try {
    for (const first of ['settings', 'word', 'item-state', 'answers', 'holds', 'deputy']) {
      for (const name of Object.keys(require.cache)) if (name.startsWith(dir)) delete require.cache[name];
      require(path.join(dir, first));
      const fresh = (name) => require(path.join(dir, name));
      assert.ok(fresh('settings').RULE_TEXTS.some((r) => r.standIn === 'deputy' && r.number === 1 && r.text === fresh('deputy').ruleText()), first);
      assert.ok(fresh('word').KNOWS.some((k) => k.name === 'deputy' && k.rule === 1), first);
    }
  } finally {
    for (const name of Object.keys(require.cache)) if (name.startsWith(dir)) delete require.cache[name];
    Object.assign(require.cache, saved);
  }
});
