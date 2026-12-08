'use strict';
// The stand-in "Clean accepts" (#6813): rule 1, the decision, the day's count and the texts.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const LIB = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib');
const checkpoint = require(path.join(LIB, 'engine', 'checkpoint'));
const standIn = require(path.join(LIB, 'engine', 'stand-in'));
const { HELD_EVENT_MAX } = require(path.join(LIB, 'engine', 'item-state'));

const SLUG = 'thn-inc/claude-tweaks';
const NOW = new Date('2026-12-08T12:00:00.000Z');
const TODAY = '2026-12-08';
const dirs = [];
test.after(() => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });
const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'stand-in-')); dirs.push(d); return d; };

const ON = { on: true, rule: 1, limit: 20 };

test('AC1.1: decide answers for settings on rule 1, a clean mark and nothing used', () => {
  assert.deepStrictEqual(standIn.decide({ settings: ON, needsReading: false, used: 0 }), { answer: true, rule: 1, count: 1 });
  assert.deepStrictEqual(standIn.decide({ settings: ON, needsReading: false, used: 19 }), { answer: true, rule: 1, count: 20 });
});

test('AC1.2: decide gives the first matching why, in the order of WHY', () => {
  assert.deepStrictEqual([...standIn.WHY], ['error', 'off', 'older-rule', 'needs-reading', 'over-limit']);
  const why = (args) => standIn.decide({ needsReading: false, used: 0, ...args });
  assert.deepStrictEqual(why({ settings: { unreadable: 'x' } }), { answer: false, why: 'error' });
  assert.deepStrictEqual(why({ settings: { ...ON, on: false } }), { answer: false, why: 'off' });
  assert.deepStrictEqual(why({ settings: { ...ON, rule: 2 } }), { answer: false, why: 'older-rule', handed: 2, runs: 1 });
  assert.deepStrictEqual(why({ settings: ON, needsReading: true }), { answer: false, why: 'needs-reading' });
  assert.deepStrictEqual(why({ settings: ON, used: 20 }), { answer: false, why: 'over-limit' });
  assert.deepStrictEqual(why({ settings: { ...ON, limit: 0 } }), { answer: false, why: 'over-limit' });
});

test('AC1.3: decide checks needs-reading before the limit, off before the limit, and takes another rule', () => {
  assert.strictEqual(standIn.decide({ settings: ON, needsReading: true, used: 20 }).why, 'needs-reading');
  assert.strictEqual(standIn.decide({ settings: { ...ON, on: false }, needsReading: false, used: 20 }).why, 'off');
  assert.strictEqual(standIn.decide({ settings: { ...ON, rule: 2 }, needsReading: true, used: 20 }).why, 'older-rule');
  const two = { ...standIn.RULE, number: 2 };
  assert.deepStrictEqual(standIn.decide({ settings: { ...ON, rule: 2 }, needsReading: false, used: 0, rule: two }), { answer: true, rule: 2, count: 1 });
  assert.deepStrictEqual(standIn.decide({ settings: ON, needsReading: false, used: 0, rule: two }), { answer: false, why: 'older-rule', handed: 1, runs: 2 });
});

test('AC1.2: settings that are not an object, or whose limit is not an integer, are error and never answer', () => {
  for (const settings of [null, undefined, 'on', { ...ON, limit: '20' }, { ...ON, limit: undefined }, { ...ON, limit: 2.5 }, { ...ON, limit: NaN }]) {
    assert.deepStrictEqual(standIn.decide({ settings, needsReading: false, used: 0 }), { answer: false, why: 'error' }, JSON.stringify(settings));
  }
});

test('AC1: RULE is the frozen rule 1 descriptor', () => {
  assert.ok(Object.isFrozen(standIn.RULE));
  assert.deepStrictEqual({ ...standIn.RULE, text: undefined }, { name: 'clean-accepts', number: 1, answers: 'accept', reads: 'the mark needs no reading', text: undefined });
  assert.strictEqual(standIn.RULE.text, 'it accepts when review left no note, the reviewer\'s verdict is "nothing sensitive", no guarded file or screen path was touched or you answered the item\'s merge yourself, the item was not changed after its merge, and the deputy answered no hold of it.');
});

// A world: events.jsonl lines and item checkpoints written through the real checkpoint writer.
const decided = (over = {}) => ({ kind: 'decided', repo: SLUG, item: 90, station: 'accept', step: 'ask', decision: 'accept', by: 'clean-accepts', at: `${TODAY}T08:00:00.000Z`, ...over });
function putItem(dir, number, patch = {}, repo = 'claude-tweaks') {
  const i = checkpoint.itemDir(dir, repo, number);
  fs.mkdirSync(i, { recursive: true });
  const base = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', '..', 'plugin', 'engine', 'examples', 'checkpoint.json'), 'utf8'));
  checkpoint.writeCheckpoint(i, { ...base, item: `${SLUG}#${number}`, ...patch }, () => NOW);
}
const world = (events) => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, 'events.jsonl'), events.map((e) => JSON.stringify(e)).join('\n') + '\n');
  return dir;
};
const standInKey = { by: 'clean-accepts', answer: true, rule: 1, day: TODAY, count: 1 };

test('AC2.1: usedToday counts today\'s stand-in events of the repository, and the open decisions of other items', () => {
  const dir = world([
    decided({ at: '2026-12-07T23:59:59.000Z' }),
    decided({ repo: 'thn-inc/other' }),
    decided({ by: 'maintainer' }),
    decided({ item: 12 }),                                       // item 12's own event: counted through it
    decided({ at: `${TODAY}T00:00:00.000Z` }),
  ]);
  putItem(dir, 11, { standIn: standInKey });                   // decided, no verdict yet: counts
  putItem(dir, 12, { standIn: standInKey, verdict: 'accept' });  // verdict, event written: the event counts
  putItem(dir, 13, { standIn: standInKey });                   // the current item's own: not counted
  assert.strictEqual(standIn.usedToday({ dir, slug: SLUG, number: 13, now: NOW }), 3);
});

test('AC2.1: an open decision in a checkpoint of another repository is not counted', () => {
  const dir = world([]);
  putItem(dir, 11, { standIn: standInKey });
  putItem(dir, 14, { item: 'thn-inc/other#14', standIn: standInKey }, 'other');
  assert.strictEqual(standIn.usedToday({ dir, slug: SLUG, number: 99, now: NOW }), 1);
});

test('AC2.2: a checkpoint with a verdict and a pending event by clean-accepts counts', () => {
  const dir = world([]);
  putItem(dir, 11, { standIn: standInKey, verdict: 'accept', pending: { key: 'k11', kind: 'decided', repo: SLUG, item: 11, station: 'accept', step: 'ask', decision: 'accept', by: 'clean-accepts' } });
  putItem(dir, 12, { standIn: standInKey, verdict: 'accept', pending: { key: 'k12', kind: 'decided', repo: SLUG, item: 12, station: 'accept', step: 'ask', decision: 'accept', by: 'maintainer' } });
  assert.strictEqual(standIn.usedToday({ dir, slug: SLUG, number: 99, now: NOW }), 1);
});

test('AC2.3: usedToday ignores yesterday\'s and unanswered decisions, and takes what the caller read', () => {
  const dir = world([]);
  putItem(dir, 11, { standIn: { ...standInKey, day: '2026-12-07' } });
  putItem(dir, 12, { standIn: { by: 'clean-accepts', answer: false, why: 'off' } });
  assert.strictEqual(standIn.usedToday({ dir, slug: SLUG, number: 99, now: NOW }), 0);
  const cp = (n, s) => ({ item: `${SLUG}#${n}`, standIn: s });
  assert.strictEqual(standIn.usedToday({ dir, slug: SLUG, number: 99, now: NOW, checkpoints: [cp(5, standInKey), cp(99, standInKey), { item: 'bad' }], events: [decided(), decided({ repo: 'x/y' })] }), 2);
  assert.strictEqual(standIn.usedToday({ dir: tmp(), slug: SLUG, number: 1, now: NOW }), 0);
});

test('AC2.3: an event whose at does not parse is skipped, and a standIn.day that is not a string is not counted', () => {
  assert.strictEqual(standIn.dayOf('not a time'), null);
  assert.strictEqual(standIn.dayOf(undefined), null);
  const cp = (n, day) => ({ item: `${SLUG}#${n}`, standIn: { ...standInKey, day } });
  const events = [decided({ at: 'garbage' }), decided({ at: undefined }), decided({ at: 12 }), decided()];
  assert.strictEqual(standIn.usedToday({ dir: tmp(), slug: SLUG, number: 99, now: NOW, events, checkpoints: [cp(1, 20261208), cp(2, null), cp(3, undefined), cp(4, TODAY)] }), 2);
});

test('AC2: helpers dayOf, markerLine and noticeMarker are literal', () => {
  assert.strictEqual(standIn.dayOf('2026-12-07T23:59:59.000Z'), '2026-12-07');
  assert.strictEqual(standIn.dayOf('2026-12-08T00:00:00.000Z'), '2026-12-08');
  assert.strictEqual(standIn.markerLine('claude-tweaks', 7, 2), '<!-- engine-accept claude-tweaks#7 q2 clean-accepts -->');
  assert.strictEqual(standIn.noticeMarker(1, 2), '<!-- engine-notice clean-accepts rule 1 to 2 -->');
});

test('AC2: answerText runs from the title to the marker, with the facts between', () => {
  const lines = standIn.answerText({ repoName: 'claude-tweaks', number: 7, ask: 1, pr: 12, mergeCommit: 'abcdef0123456789', markText: 'review left no note', facts: ['Route: x', 'Review: no note left as is.'] }).split('\n');
  assert.deepStrictEqual(lines, [
    'Accepted for you · claude-tweaks #7 · by the stand-in "Clean accepts"',
    '  Already on main: pull request #12, merged as abcdef0',
    '  Needs reading: no (review left no note)',
    'Route: x',
    'Review: no note left as is.',
    'To overrule within 7 days, as the first line of a comment on this issue:',
    '  /answer change <note>',
    '  /answer take-out <note>',
    '<!-- engine-accept claude-tweaks#7 q1 clean-accepts -->',
  ]);
});

test('AC2: noticeText names both rule numbers, the rule text and the switch-on line, and ends in the marker', () => {
  const lines = standIn.noticeText({ repoName: 'claude-tweaks', handed: 1, runs: 2 }).split('\n');
  assert.strictEqual(lines[0], '"Clean accepts" is off in claude-tweaks: you handed over rule 1; this engine runs rule 2.');
  assert.strictEqual(lines[1], `Rule 2: ${standIn.RULE.text}`);
  assert.strictEqual(lines[2], 'To switch it on: /set clean-accepts on rule 2');
  assert.strictEqual(lines[lines.length - 1], '<!-- engine-notice clean-accepts rule 1 to 2 -->');
});

test('AC2: standInEvent is a decided event by the stand-in, its text cut at a whole line', () => {
  const where = { station: 'accept', step: 'ask' };
  assert.deepStrictEqual(standIn.standInEvent(where, { rule: 1, count: 3, comment: 44, text: 'short' }),
    { kind: 'decided', station: 'accept', step: 'ask', decision: 'accept', by: 'clean-accepts', rule: 1, count: 3, comment: 44, text: 'short' });
  const long = Array.from({ length: 400 }, (_, i) => `line ${i} of the comment text`).join('\n');
  const ev = standIn.standInEvent(where, { rule: 1, count: 1, comment: 1, text: long });
  assert.ok(ev.text.length <= HELD_EVENT_MAX && ev.text.length < long.length);
  assert.ok(long.startsWith(ev.text) && long[ev.text.length] === '\n', 'cut at a line end');
});
