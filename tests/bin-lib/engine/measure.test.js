'use strict';
// The stand-ins measure (#6814): readings, kinds, spend causes and finality, from event fixtures.
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const ROOT = path.join(__dirname, '..', '..', '..');
const LIB = path.join(ROOT, 'plugin', 'bin', 'lib');
const report = require(path.join(LIB, 'engine', 'report'));
const events = require(path.join(LIB, 'engine', 'events'));
const shapes = require(path.join(LIB, 'engine', 'shapes'));
const measure = require(path.join(LIB, 'engine', 'measure'));
const deputyDay = require(path.join(LIB, 'engine', 'deputy-day'));
const { readText } = require('../../helpers/read-skill');
const EXAMPLE_WEIGHTS = JSON.parse(readText(path.join(ROOT, 'plugin', 'engine', 'examples', 'weights.json')));

const T0 = Date.parse('2026-12-01T10:00:00.000Z');
const MIN = 60000;
const DAY = 86400000;
const M = 1e6;
const iso = (t) => new Date(t).toISOString();
const at = (minutes) => iso(T0 + minutes * MIN);
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} is not ${b}`);

let count = 0;
const KIND_FIELDS = {
  planned: { process: 'build-an-item@1', route: 'small', stations: ['schedule', 'build'], card: 'c1', models: {}, mode: 'loop' },
  held: { station: 'merge', text: 'held' },
  decided: { station: 'merge', decision: 'merge', by: 'maintainer' },
  stopped: {},
  finished: { station: 'merge', step: 'land', try: 1, outcome: 'passed' },
};
const ev = (kind, fields = {}) => ({
  v: 2, key: `k${++count}`, at: iso(T0), repo: 'o/r', item: 1, order: null, account: 'a1', kind, ...KIND_FIELDS[kind], ...fields,
});
const planned = (item, minutes) => ev('planned', { item, at: at(minutes) });
const worker = (fields) => ({ model: 'sonnet', effort: 'medium', turns: 1, firstTurn: 1, tokens: { input: 0, output: 0, cacheWrite: 0, cacheRead: 0 }, ...fields });
// A worker event of `points` weekly points: sonnet output weighs 0.8 per million tokens.
const work = (item, points, minutes) => ev('finished', {
  item, station: 'build', step: 'implement', at: at(minutes),
  worker: worker({ tokens: { input: 0, output: Math.round((points / 0.8) * M), cacheWrite: 0, cacheRead: 0 }, rewritten: 0 }),
});
const land = (item, minutes) => ev('finished', { item, at: at(minutes) });
const dec = (item, minutes, decision, by = 'maintainer', fields = {}) => ev('decided', { item, at: at(minutes), decision, by, ...fields });
const held = (item, minutes, fields = {}) => ev('held', { item, at: at(minutes), ...fields });
const heldAccept = (item, minutes, question) => held(item, minutes, { station: 'accept', reason: 'accept', ...(question === undefined ? {} : { question }) });
const setOn = (minutes = 0, value = 'on rule 1', fields = {}) => ev('decided', {
  item: null, at: at(minutes), decision: 'set', setting: 'clean-accepts', value, by: 'maintainer', ...fields,
});

// A merged item after switch-on: planned, one worker, land at `landMin`, and its Accept question.
const after = (item, landMin, { points = 0.1, question = { needsReading: false, standIn: 'off' }, asked = true } = {}) => [
  planned(item, landMin - 5), work(item, points, landMin - 3), land(item, landMin),
  ...(asked ? [heldAccept(item, landMin + 1, question)] : []),
];
const beforeItem = (item, landMin, points = 0.1) => [planned(item, landMin - 5), work(item, points, landMin - 3), land(item, landMin)];
// Switch-on at minute 0; item 100+k lands at 10 + 10k; before items 1..beforeN land at minutes -1000 + i.
const base = ({ items = 10, points = 0.1, beforeN = 0, beforePoints = 0.1, extra = [] } = {}) => {
  const list = [setOn(0)];
  for (let i = 1; i <= beforeN; i++) list.push(...beforeItem(i, -1000 + i, beforePoints));
  for (let k = 1; k <= items; k++) list.push(...after(100 + k, 10 + 10 * k, { points }));
  list.push(...extra);
  return list;
};
const NOW = Date.parse('2027-01-01T00:00:00.000Z');
const run = (list, { now = NOW, weights = EXAMPLE_WEIGHTS, timeSplit = () => ({ waitingForYou: null }), patchFacts = null } = {}) => {
  const sorted = list.map((e, i) => ({ e, i })).sort((a, b) => (Date.parse(a.e.at) - Date.parse(b.e.at)) || (a.i - b.i)).map(({ e }) => e);
  const facts = report.itemFacts(sorted);
  if (patchFacts) patchFacts(facts);
  return measure.readings({
    facts, weighed: report.weigh(sorted, weights), repo: 'o/r', switchOn: measure.switchOnOf(sorted, 'o/r'),
    now, isLand: report.isLand, isCall: deputyDay.isCall, timeSplit,
  });
};
const first = (list, opts) => run(list, opts).readings[0];

test('AC1.1: 35 merged before T and 12 after give a reading at 10 only', () => {
  const out = run(base({ items: 12, beforeN: 35 }));
  assert.deepStrictEqual(out.readings.map((r) => r.reading), [10]);
});

test('AC1.2: that reading has merged 10, and its before has merged 30 and counts the 30 items that landed last before T', () => {
  const list = base({ items: 12, beforeN: 35, beforePoints: 0.1 });
  list.splice(1, 0, ...[1, 2, 3, 4, 5].flatMap((i) => beforeItem(900 + i, -2000 - i, 9)));
  const r = first(list);
  assert.strictEqual(r.merged, 10);
  assert.strictEqual(r.before.merged, 30);
  near(r.before.spend.rest, 3);
});

test('AC2.1: 22 merged after give readings at 10 and 20', () => {
  assert.deepStrictEqual(run(base({ items: 22 })).readings.map((r) => r.reading), [10, 20]);
});

test('AC2.2: items 11 and 12 count in the 20 reading and not in the 10 reading, ordered by land at', () => {
  const list = [setOn(0)];
  const renumbered = { 11: 150, 12: 149 };
  for (let k = 1; k <= 22; k++) {
    list.push(...after(renumbered[k] ?? 100 + k, 10 + 10 * k, { points: k in renumbered ? 5 : 0.1 }));
  }
  const out = run(list);
  near(out.readings[0].spendTotal, 1);
  near(out.readings[1].spendTotal, 0.1 * 18 + 5 * 2);
});

const withHeld = (fields) => first(base({ extra: [held(101, 25, fields)] })).questions;
test('AC3.1: an accept question with needsReading false counts as accept-marked', () => {
  assert.strictEqual(first(base()).questions['accept-marked'], 10);
  assert.strictEqual(withHeld({ station: 'accept', reason: 'accept', question: { needsReading: false } })['accept-marked'], 11);
});
test('AC3.2: with needsReading true, accept-unmarked', () => {
  assert.strictEqual(withHeld({ station: 'accept', reason: 'accept', question: { needsReading: true } })['accept-unmarked'], 1);
});
test('AC3.3: with no question block, accept-no-mark', () => {
  assert.strictEqual(withHeld({ station: 'accept', reason: 'accept' })['accept-no-mark'], 1);
});
test('AC3.4: no-merge-grant is merge-no-grant, guarded-file and screen-path are merge-guarded', () => {
  assert.strictEqual(withHeld({ reason: 'no-merge-grant' })['merge-no-grant'], 1);
  assert.strictEqual(withHeld({ reason: 'guarded-file' })['merge-guarded'], 1);
  assert.strictEqual(withHeld({ reason: 'screen-path' })['merge-guarded'], 1);
});
test('AC3.5: each of findings-over-limit, third-trip-back, gap, ceiling, no-valid-card, diff-too-large and no-ci-run counts as hold', () => {
  for (const reason of ['findings-over-limit', 'third-trip-back', 'gap', 'ceiling', 'no-valid-card', 'diff-too-large', 'no-ci-run']) {
    assert.strictEqual(withHeld({ reason }).hold, 1, reason);
  }
});
test('AC3.6: a held event with no reason counts as unknown', () => {
  assert.strictEqual(withHeld({ reason: undefined }).unknown, 1);
  assert.strictEqual(withHeld({ reason: 'zz-new' }).unknown, 1);
  assert.strictEqual(withHeld({ reason: 'constructor' }).unknown, 1);
});
test('AC3.7: the kinds are ordered largest first', () => {
  assert.deepStrictEqual(measure.kindsLargestFirst({ hold: 2, 'accept-unmarked': 2, 'merge-guarded': 5, unknown: 0 }), ['merge-guarded', 'accept-unmarked', 'hold']);
});
test('questions per merged item: perItem is the sum over every kind divided by the reading\'s merged items', () => {
  const r = first(base({ extra: [held(101, 25, { reason: 'gap' }), held(102, 35, { reason: 'gap' })] }));
  near(r.perItem, (10 + 2) / 10);
});

const assertKindOfCovers = (reasons, table) => {
  assert.strictEqual(table.accept, 'accept');
  for (const reason of reasons) assert.ok(Object.hasOwn(table, reason), `KIND_OF has no row for the held reason ${reason}`);
  for (const [reason, kind] of Object.entries(table)) if (reason !== 'accept') assert.ok(measure.KIND_ORDER.includes(kind), `${reason} -> ${kind}`);
};
test('AC3.8: a test fails when shapes.HELD_REASONS holds a reason KIND_OF has no row for', () => {
  assertKindOfCovers(shapes.HELD_REASONS, measure.KIND_OF);
});
test('AC3.9: a part that adds a held reason must place it in the table', () => {
  assert.throws(() => assertKindOfCovers([...shapes.HELD_REASONS, 'zz-new'], measure.KIND_OF), /zz-new/);
});

test('AC4.1: answers by who', () => {
  const r = first(base({ extra: [dec(101, 25, 'accept'), dec(102, 35, 'accept', 'clean-accepts')] }));
  assert.deepStrictEqual(r.answers, { maintainer: 1, 'clean-accepts': 1 });
});
test('AC4.2: by maintainer counts under you and by clean-accepts under Clean accepts', () => {
  assert.strictEqual(measure.ANSWER_BY.maintainer, 'you');
  assert.strictEqual(measure.ANSWER_BY['clean-accepts'], 'Clean accepts');
});
test('AC4.3: a decided event with item null is never counted as an answer', () => {
  assert.deepStrictEqual(first(base()).answers, {});
  // a null-item decided event that reached an item's events (itemFacts keeps none out of a real folder) is still no answer
  const patchFacts = (facts) => facts.items.values().next().value.events.push(dec(null, 5, 'accept'));
  assert.deepStrictEqual(first(base(), { patchFacts }).answers, {});
});
test('AC4.5: a by value the table does not name is kept under its own name', () => {
  assert.deepStrictEqual(first(base({ extra: [dec(101, 25, 'merge', 'tidy-up')] })).answers, { 'tidy-up': 1 });
});

test('AC5.1: overrules', () => {
  const r = first(base({ extra: [dec(101, 25, 'accept', 'clean-accepts'), dec(101, 26, 'change')] }));
  assert.strictEqual(r.overruled, 1);
});
test('AC5.2: one overrule however many maintainer change or take-out answers follow a stand-in accept', () => {
  const r = first(base({ extra: [dec(101, 25, 'accept', 'clean-accepts'), dec(101, 26, 'change'), dec(101, 27, 'change'), dec(101, 28, 'take-out')] }));
  assert.strictEqual(r.overruled, 1);
});
test('AC5.3: an accept by maintainer after the stand-in\'s acceptance adds none', () => {
  const r = first(base({ extra: [dec(101, 25, 'accept', 'clean-accepts'), dec(101, 26, 'accept')] }));
  assert.strictEqual(r.overruled, 0);
});

const markedOf = (extra) => first(base({ extra })).marked;
test('AC6.1: acceptances asked and marked are tallied per reading', () => {
  assert.deepStrictEqual(markedOf([]), { asked: 10, marked: 10, acceptedClean: 0, notMarked: 0 });
});
test('AC6.2: asked counts the Accept questions that carry a question block', () => {
  assert.strictEqual(markedOf([heldAccept(101, 25, { needsReading: true })]).asked, 11);
});
test('AC6.3: marked counts needsReading false', () => {
  assert.strictEqual(markedOf([heldAccept(101, 25, { needsReading: true })]).marked, 10);
});
test('AC6.4: acceptedClean counts the marked ones he accepted with no change before', () => {
  const m = markedOf([dec(101, 25, 'accept'), dec(102, 35, 'change'), dec(102, 36, 'accept')]);
  assert.strictEqual(m.acceptedClean, 1);
});
test('AC6.5: notMarked counts needsReading true', () => {
  assert.strictEqual(markedOf([heldAccept(101, 25, { needsReading: true })]).notMarked, 1);
});
test('AC6.6: an Accept question with no question block is in none of the four', () => {
  assert.deepStrictEqual(markedOf([heldAccept(101, 25)]), { asked: 10, marked: 10, acceptedClean: 0, notMarked: 0 });
});

// item 101 lands at 20, 102 at 30, 103 at 40, 104 at 50, 105 at 60
const spendWith = (extra) => first(base({ extra })).spend;
test('AC7.1: spend takes its cause from the newest decided before it', () => {
  const spend = spendWith([dec(101, 21, 'change'), work(101, 0.2, 22), dec(101, 23, 'merge'), work(101, 0.3, 24)]);
  near(spend['change-at-hold'], 0.2);
  near(spend.rest, 1 + 0.3);
});
test('AC7.2: a change by maintainer at a hold is change-at-hold', () => {
  const spend = spendWith([dec(101, 21, 'change'), work(101, 0.2, 22), dec(102, 31, 'change', 'tidy-up'), work(102, 0.4, 32)]);
  near(spend['change-at-hold'], 0.2);
  near(spend['after-acceptance'], 0);
});
test('AC7.3: a change by maintainer after a stand-in\'s accept is after-acceptance', () => {
  const spend = spendWith([dec(101, 23, 'accept', 'clean-accepts'), dec(101, 24, 'change'), work(101, 0.3, 25)]);
  near(spend['after-acceptance'], 0.3);
  near(spend['change-at-hold'], 0);
});
test('AC7.4: a take-out after his own accept is after-acceptance', () => {
  const spend = spendWith([dec(102, 31, 'accept'), dec(102, 32, 'take-out'), work(102, 0.4, 33)]);
  near(spend['after-acceptance'], 0.4);
  near(spend['change-at-hold'], 0);
});
const causes = () => spendWith([
  dec(101, 21, 'change'), work(101, 0.2, 22), dec(101, 23, 'accept', 'clean-accepts'), dec(101, 24, 'change'), work(101, 0.3, 25),
  dec(102, 31, 'accept'), dec(102, 32, 'take-out'), work(102, 0.4, 33),
  dec(103, 41, 'merge'), work(103, 0.5, 42), dec(103, 43, 'stop'), work(103, 0.6, 44),
  dec(104, 51, 'change', 'tidy-up'), work(104, 0.7, 52),
  dec(105, 61, 'take-out'), work(105, 0.8, 62),
]);
test('AC7.5: a merge answer, a stop answer, and worker events with no decided before them are rest', () => {
  near(causes().rest, 1 + 0.5 + 0.6 + 0.7 + 0.8);
});
test('AC7.6: the keys of spend add up to the reading\'s total within 1e-9', () => {
  const list = base({ extra: [dec(101, 21, 'change'), work(101, 0.2, 22), dec(102, 31, 'accept'), dec(102, 32, 'take-out'), work(102, 0.4, 33)] });
  const r = first(list);
  near(Object.values(r.spend).reduce((a, b) => a + b, 0), r.spendTotal);
  assert.deepStrictEqual(Object.keys(r.spend), [...measure.CAUSES]);
});

// the 10th item lands at minute 110
const stoppedItem = (stopMin, endKind = 'stopped') => [
  planned(201, 15), work(201, 0.04, 50),
  endKind === 'stopped' ? ev('stopped', { item: 201, at: at(stopMin) }) : dec(201, stopMin, 'take-out'),
];
test('AC8.1: span and stopped items', () => {
  const plain = first(base());
  const stopped = first(base({ extra: stoppedItem(55) }));
  near(stopped.spendTotal - plain.spendTotal, 0.04);
});
test('AC8.2: the total is the full spend of the merged items plus every loop item whose stopped event or decided take-out is inside the span', () => {
  near(first(base()).spendTotal, 1);
  near(first(base({ extra: stoppedItem(55) })).spendTotal, 1.04);
  near(first(base({ extra: stoppedItem(55, 'take-out') })).spendTotal, 1.04);
});
test('AC8.3: spend per merged item is the total divided by the merged count', () => {
  const r = first(base({ extra: stoppedItem(55) }));
  near(r.perMerged, r.spendTotal / 10);
});
test('AC8.4: a loop item stopped inside the after span with 0.04 points of workers raises the 10-item reading\'s spend per merged item by exactly 0.004', () => {
  near(first(base({ extra: stoppedItem(55) })).perMerged - first(base()).perMerged, 0.004);
});
test('AC8.5: the same item stopped 1 ms after the Nth item\'s land does not change it', () => {
  const late = stoppedItem(110);
  late[2].at = iso(T0 + 110 * MIN + 1);
  near(first(base({ extra: late })).perMerged, first(base()).perMerged);
  near(first(base({ extra: stoppedItem(110) })).spendTotal, 1.04);
});

test('AC9.1: the bound is the before spend per merged item times 1.1', () => {
  const over = first(base({ beforeN: 30, beforePoints: 1, points: 1.2 }));
  near(over.bound, over.before.perMerged * 1.1);
  assert.strictEqual(over.overBound, true);
  const under = first(base({ beforeN: 30, beforePoints: 1, points: 1.0999 }));
  assert.strictEqual(under.overBound, false);
  assert.strictEqual(first(base({ beforeN: 30, beforePoints: 1, points: 1 })).overBound, false);
});

const withAccepts = (skip = null) => base({ extra: Array.from({ length: 10 }, (_, k) => 101 + k).filter((i) => i !== skip).map((i) => dec(i, 10 + 10 * (i - 100) + 2, 'accept')) });
const latestAcceptAt = T0 + 112 * MIN;
test('AC10.1: finality', () => {
  assert.strictEqual(first(withAccepts()).final, true);
});
test('AC10.2: a reading whose items all have a decided accept, by any by, is final once 7 days have passed since the latest of them', () => {
  const day7 = latestAcceptAt + 7 * DAY;
  const r = first(withAccepts(), { now: day7 });
  assert.strictEqual(r.final, true);
  assert.strictEqual(r.finalOn, iso(day7).slice(0, 10));
  const early = first(withAccepts(), { now: day7 - 1 });
  assert.strictEqual(early.final, false);
  assert.strictEqual(early.finalOn, iso(day7).slice(0, 10));
  const anyBy = base({ extra: Array.from({ length: 10 }, (_, k) => dec(101 + k, 10 + 10 * (k + 1) + 2, 'accept', k % 2 ? 'clean-accepts' : 'maintainer')) });
  assert.strictEqual(first(anyBy, { now: day7 }).final, true);
});
test('AC10.3: before that it is not final and carries finalOn', () => {
  const r = first(withAccepts(), { now: latestAcceptAt + DAY });
  assert.strictEqual(r.final, false);
  assert.ok(r.finalOn);
  assert.strictEqual(r.notAccepted, 0);
});
test('AC10.4: a reading with an item not accepted yet has notAccepted n and no finalOn', () => {
  const r = first(withAccepts(103), { now: latestAcceptAt + 30 * DAY });
  assert.strictEqual(r.final, false);
  assert.strictEqual(r.notAccepted, 1);
  assert.ok(!('finalOn' in r));
});

const gaps = (extra = []) => run(base({ extra: [
  dec(101, 25, 'accept', 'maintainer', { answeredAt: at(25 - 10 / 60) }),
  dec(102, 35, 'accept', 'maintainer', { answeredAt: at(35 - 40 / 60) }),
  dec(103, 45, 'accept', 'maintainer', { answeredAt: at(45 - 70 / 60) }),
  dec(104, 55, 'accept', 'maintainer'),
  dec(105, 65, 'accept', 'clean-accepts', { answeredAt: at(60) }),
  ...extra,
] })).answerToEffect;
test('AC11.1: the time from an answer to its effect is the median and the largest over the window\'s maintainer answers with an item', () => {
  assert.deepStrictEqual(gaps([setOn(1, 'off', { answeredAt: at(-30) })]), { count: 3, medianMs: 40000, mostMs: 70000 });
});
test('AC11.2: a decided event with no answeredAt is left out of both and of the count', () => {
  assert.strictEqual(gaps().count, 3);
  assert.deepStrictEqual(run(base()).answerToEffect, { count: 0, medianMs: null, mostMs: null });
});

test('AC11.3: an even count takes the mean of the two middle gaps', () => {
  assert.deepStrictEqual(run(base({ extra: [
    dec(101, 25, 'accept', 'maintainer', { answeredAt: at(25 - 10 / 60) }),
    dec(102, 35, 'accept', 'maintainer', { answeredAt: at(35 - 40 / 60) }),
  ] })).answerToEffect, { count: 2, medianMs: 25000, mostMs: 40000 });
});
test('AC11.4: an answer on a named item stays out of the time from an answer to its effect', () => {
  const named = [ev('planned', { item: 7, at: at(20), mode: 'named' }), dec(7, 25, 'merge', 'maintainer', { answeredAt: at(25 - 90 / 60) })];
  assert.deepStrictEqual(gaps(named), { count: 3, medianMs: 40000, mostMs: 70000 });
});

test('AC13.1: left out', () => {
  assert.strictEqual(run(base()).leftOut, 0);
});
test('AC13.2: after switch-on, a merged item is left out of every reading when its Accept question carries no standIn and no clean-accepts accept exists', () => {
  const list = base({ extra: after(150, 300, { question: { needsReading: true } }) });
  const out = run(list);
  assert.strictEqual(out.leftOut, 1);
  assert.strictEqual(out.merged, 10);
  const via = base({ items: 9, extra: [...after(150, 300, { asked: false }), dec(150, 302, 'accept', 'clean-accepts')] });
  const kept = run(via);
  assert.strictEqual(kept.merged, 10);
  assert.strictEqual(kept.leftOut, 0);
  assert.strictEqual(kept.readings.length, 1);
});
test('a merged item whose Accept question has not been asked yet is pending', () => {
  const eleventh = after(150, 300, { asked: false });
  let out = run(base({ extra: eleventh }));
  assert.deepStrictEqual([out.pending, out.leftOut, out.merged], [1, 0, 10]);
  out = run(base({ extra: [...eleventh, heldAccept(150, 301, { needsReading: false, standIn: 'off' })] }));
  assert.deepStrictEqual([out.pending, out.leftOut, out.merged], [0, 0, 11]);
  out = run(base({ extra: [...eleventh, heldAccept(150, 301)] }));
  assert.deepStrictEqual([out.pending, out.leftOut, out.merged], [0, 1, 10]);
});

test('AC14.1: perDay covers the last 7 UTC dates ending on the date of the newest event', () => {
  const plain = run(base()).perDay;
  assert.strictEqual(plain.length, 7);
  assert.strictEqual(plain[6].date, '2026-12-01');
  assert.strictEqual(plain[0].date, '2026-11-25');
  const later = run(base({ extra: [ev('waiting', { repo: null, item: null, reason: 'tokens', at: at(2 * 24 * 60 + 5) })] })).perDay;
  assert.strictEqual(later[6].date, '2026-12-03');
  // the engine's own `measured` event is no newer event: it never moves the 7 dates
  const own = run(base({ extra: [ev('measured', { item: null, at: at(2 * 24 * 60 + 5) })] })).perDay;
  assert.strictEqual(own[6].date, '2026-12-01');
});
test('AC14.2: each date has that date\'s worker points and that date\'s land count', () => {
  const day = run(base()).perDay[6];
  near(day.spend, 1);
  assert.strictEqual(day.merged, 10);
  assert.strictEqual(run(base()).perDay[5].merged, 0);
});

test('measuredEvent: bodies share the result fields, differ per reading and validate', () => {
  const list = base({ items: 20 });
  const out = run(list);
  const switchOn = measure.switchOnOf(list, 'o/r');
  const [a, b] = out.readings.map((r) => measure.measuredEvent('o/r', out, r, switchOn));
  for (const k of ['unit', 'answerToEffect', 'perDay', 'leftOut', 'switchedOn']) assert.deepStrictEqual(a[k], b[k], k);
  assert.notStrictEqual(a.reading, b.reading);
  assert.notStrictEqual(a.merged, b.merged);
  assert.ok(!('finalOn' in a));
  assert.ok(!('waitingForYou' in a));
  assert.ok(!('medianMs' in a.answerToEffect));
  for (const body of [a, b]) {
    const full = events.completeEvent({ event: body, now: T0, account: 'a1' });
    assert.deepStrictEqual(shapes.validateEvent(full).errors || [], []);
  }
  const again = run(list);
  assert.strictEqual(JSON.stringify(measure.measuredEvent('o/r', again, again.readings[0], switchOn)), JSON.stringify(a));
});
test('measuredEvent carries finalOn and waitingForYou when set', () => {
  const list = withAccepts();
  const out = run(list, { timeSplit: () => ({ waitingForYou: 42 }) });
  const body = measure.measuredEvent('o/r', out, out.readings[0], measure.switchOnOf(list, 'o/r'));
  assert.strictEqual(body.waitingForYou, 42);
  assert.ok(body.finalOn);
  assert.deepStrictEqual(Object.keys(body).slice(0, 4), ['kind', 'repo', 'item', 'reading']);
});

test('KIND_LABEL and CAUSE_LABEL hold the spec\'s labels', () => {
  assert.deepStrictEqual(measure.KIND_LABEL, {
    'accept-marked': 'acceptances, needs no reading', 'accept-unmarked': 'acceptances, needs reading',
    'accept-no-mark': 'acceptances, not marked', 'merge-no-grant': 'merges with no or an old grant',
    'merge-guarded': 'merges of a guarded file or screen path', hold: 'holds on the way to Merge', unknown: 'questions of no recorded kind',
  });
  assert.deepStrictEqual(measure.CAUSE_LABEL, {
    'change-at-hold': 'trips after a Change of yours at a hold', 'after-acceptance': 'trips after an overrule or a take-out', 'deputy-calls': "the deputy's own calls",
    'deputy-trips': "trips the deputy's answers started", rest: 'the rest',
  });
  assert.deepStrictEqual(Object.keys(measure.KIND_LABEL), [...measure.KIND_ORDER]);
});

test('readings hands timeSplit all of the machine\'s events and each span\'s bounds', () => {
  const calls = [];
  const timeSplit = (list, start, end) => { calls.push({ list, start, end }); return { waitingForYou: 42 }; };
  const list = base({ beforeN: 3, extra: [ev('planned', { repo: 'o/x', item: 7, at: at(5) }), ev('paused', { repo: null, item: null, at: at(6) })] });
  const sorted = list.slice().sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  const facts = report.itemFacts(sorted);
  const switchOn = measure.switchOnOf(sorted, 'o/r');
  const out = measure.readings({ facts, weighed: report.weigh(sorted, EXAMPLE_WEIGHTS), repo: 'o/r', switchOn, now: NOW, isLand: report.isLand, timeSplit });
  assert.ok(calls.length >= 2);
  for (const c of calls) assert.strictEqual(c.list, facts.events);
  assert.ok(calls.some((c) => c.start === Date.parse(switchOn.at) && c.end === T0 + 110 * MIN));
  assert.ok(calls.some((c) => c.start === T0 + (-1000 + 1) * MIN && c.end === Date.parse(switchOn.at)));
  assert.strictEqual(out.readings[0].waitingForYou, 42);
  assert.strictEqual(out.readings[0].before.waitingForYou, 42);
});

test('AC9.4: a zero before spend per merged item gives a bound of 0, and any spend after is over it', () => {
  const r = first(base({ beforeN: 3, beforePoints: 0 }));
  assert.strictEqual(r.before.perMerged, 0);
  assert.strictEqual(r.bound, 0);
  assert.strictEqual(r.overBound, true);
});

test('AC8.3: a before item taken out after the switch-on keeps its spend in the before span only', () => {
  const plain = first(base({ beforeN: 3 }));
  const taken = first(base({ beforeN: 3, extra: [dec(1, 50, 'take-out')] }));
  near(taken.spendTotal, plain.spendTotal);
  near(taken.before.perMerged, plain.before.perMerged);
});

test('readings count only this repository\'s loop items', () => {
  const other = [
    ev('planned', { repo: 'o/x', item: 7, at: at(45) }), ev('finished', { repo: 'o/x', item: 7, at: at(50) }),
    ev('held', { repo: 'o/x', item: 7, at: at(51), station: 'accept', reason: 'accept', question: { needsReading: false, standIn: 'off' } }),
    ev('planned', { item: 8, at: at(45), mode: 'named' }), land(8, 52),
    held(8, 53, { station: 'accept', reason: 'accept', question: { needsReading: false } }),
  ];
  const plain = run(base());
  const out = run(base({ extra: other }));
  assert.deepStrictEqual([out.merged, out.pending, out.leftOut], [plain.merged, plain.pending, plain.leftOut]);
  near(out.readings[0].spendTotal, plain.readings[0].spendTotal);
});

test('boundaries: no merged item after switch-on gives no readings; an empty before gives no bound', () => {
  const none = run([setOn(0), ...beforeItem(1, -50)]);
  assert.deepStrictEqual(none.readings, []);
  const r = first(base());
  assert.strictEqual(r.bound, null);
  assert.strictEqual(r.overBound, false);
  assert.strictEqual(r.before.merged, 0);
});
test('boundaries: the unit is tokens when no row carries points', () => {
  assert.strictEqual(run(base(), { weights: null }).unit, 'tokens');
  assert.strictEqual(run(base()).unit, 'points');
});
test('boundaries: a malformed on rule value is still the switch-on, with rule null', () => {
  assert.deepStrictEqual(measure.switchOnOf([setOn(5, 'on rule x'), setOn(9, 'on rule 2')], 'o/r'), {
    at: at(5), rule: null, changes: [{ at: at(9), value: 'on rule 2' }],
  });
  assert.strictEqual(measure.switchOnOf([setOn(5, 'on rule ')], 'o/r').rule, null);
});
test('boundaries: switchOnOf', () => {
  const list = [
    setOn(30, 'on rule 2'), setOn(10, 'on rule 01'), setOn(5, 'on rule 3', { repo: 'o/other' }), setOn(8, 'on rule 4', { setting: 'other' }),
    setOn(20, 'off'), ev('decided', { item: 3, at: at(1), decision: 'accept' }),
  ];
  assert.deepStrictEqual(measure.switchOnOf(list, 'o/r'), {
    at: at(10), rule: 1, changes: [{ at: at(20), value: 'off' }, { at: at(30), value: 'on rule 2' }],
  });
  assert.strictEqual(measure.switchOnOf([setOn(1, 'off')], 'o/r'), null);
  assert.strictEqual(measure.switchOnOf([], 'o/r'), null);
});

// ---- #6815: the deputy's rows ----
const DEPUTY_OBJ = { rule: 1, outcome: 'passed', cause: 'no-quote', reading: null, points: 0.05, failing: [] };
const spendWorker = (points) => worker({ tokens: { input: 0, output: Math.round((points / 0.8) * M), cacheWrite: 0, cacheRead: 0 } });
// Item 101 (lands at minute 20): a held pass with a worker block (0.05), the deputy's answer with a worker block (0.03) and a
// Build worker event after it (0.2); the item's own earlier worker event (0.1) stays in rest.
const deputyItem = () => base({ extra: [
  held(101, 16, { station: 'build', step: 'implement', reason: 'ceiling', deputy: DEPUTY_OBJ, worker: spendWorker(0.05) }),
  dec(101, 18, 'change', 'deputy', { station: 'build', step: 'implement', hold: 'ceiling', worker: spendWorker(0.03) }),
  work(101, 0.2, 19),
] });

test('AC20.1: spend deputy-calls and deputy-trips equal those events points, rest holds neither, and the keys of spend add up to the total', () => {
  const r = first(deputyItem());
  near(r.spend['deputy-calls'], 0.05 + 0.03);
  near(r.spend['deputy-trips'], 0.2);
  near(r.spend.rest, 1);
  near(Object.values(r.spend).reduce((a, b) => a + b, 0), r.spendTotal);
  assert.deepStrictEqual(Object.keys(r.spend), [...measure.CAUSES]);
  assert.deepStrictEqual([...measure.CAUSES].slice(-3), ['deputy-calls', 'deputy-trips', 'rest']);
});

test('AC20.2: the answers by who show the deputy decided event under the deputy', () => {
  const r = first(deputyItem());
  assert.strictEqual(r.answers.deputy, 1);
  assert.strictEqual(measure.ANSWER_BY.deputy, 'the deputy');
});

test('an interrupted event at deputy · call with a worker block is deputy-calls; one at another step is rest', () => {
  const list = base({ extra: [
    ev('interrupted', { item: 101, at: at(16), station: 'deputy', step: 'call', reason: 'engine-restart', worker: spendWorker(0.07) }),
    ev('interrupted', { item: 102, at: at(26), station: 'review', step: 'read', reason: 'engine-restart', worker: spendWorker(0.09) }),
  ] });
  const r = first(list);
  near(r.spend['deputy-calls'], 0.07);
  near(r.spend.rest, 1 + 0.09);
});

test('a worker event after a later maintainer decided is not the deputy trip; a deputy trip ends at the next decided', () => {
  const list = base({ extra: [
    dec(101, 16, 'change', 'deputy', { station: 'build', step: 'implement', worker: spendWorker(0.03) }),
    work(101, 0.2, 17),
    dec(101, 18, 'change'),
    work(101, 0.4, 19),
  ] });
  const r = first(list);
  near(r.spend['deputy-trips'], 0.1 + 0.2); // the item's own worker event at minute 17 follows the deputy's answer too
  near(r.spend['change-at-hold'], 0.4);
});

// ---- the count from the mark (#6953) ----
const MARK = '2026-12-10T12:00:00.000Z';
const TM = Date.parse(MARK);
const H = 3600000;
const atMs = (t) => iso(t);
const mark = (t, fields = {}) => ev('decided', {
  item: null, at: iso(t), decision: 'set', setting: 'count-mark', value: 'here', by: 'maintainer', markedAt: iso(t),
  settingsIssue: 1, settingsComment: 7, ...fields,
});
const countFacts = (list) => report.itemFacts(list);
const loopPlanned = (item, t, repo = 'o/r', mode = 'loop') => ev('planned', { item, repo, at: atMs(t), mode });
const landAt = (item, t, repo = 'o/r') => ev('finished', { item, repo, at: atMs(t) });
const heldAt = (item, t, fields = {}) => ev('held', { item, at: atMs(t), reason: 'gap', ...fields });
const countOf = (list, repo = 'o/r', m = { markedAt: MARK, settingsComment: 7 }) => measure.countSince({ facts: countFacts(list), repo, mark: m, isLand: report.isLand });
const fiveItems = () => [
  // A: merged an hour before the mark, two holds
  loopPlanned(1, TM - 3 * H), heldAt(1, TM - 2 * H), heldAt(1, TM - 2 * H + 1), landAt(1, TM - H),
  // B: a hold before the mark, merged after it, its Accept question after the merge
  loopPlanned(2, TM - 2 * H), heldAt(2, TM - H), landAt(2, TM + H),
  heldAt(2, TM + 2 * H, { station: 'accept', reason: 'accept', question: { needsReading: true } }),
  // C: held after the mark, not merged
  loopPlanned(3, TM + H), heldAt(3, TM + 2 * H),
  // D: stopped after the mark
  loopPlanned(4, TM + H), ev('stopped', { item: 4, at: atMs(TM + 2 * H) }),
  // E: an engine-once item merged after the mark
  loopPlanned(5, TM + H, 'o/r', 'named'), heldAt(5, TM + 2 * H), landAt(5, TM + 3 * H),
];

test('AC5.1-AC5.6: countSince counts loop items merged at or after the mark and all their questions', () => {
  assert.deepStrictEqual(countOf(fiveItems()), { merged: 1, questions: { 'accept-unmarked': 1, hold: 1 } });
});

test('AC6.1: countedEvent carries exactly the seven keys', () => {
  const body = measure.countedEvent('o/r', { markedAt: MARK, settingsComment: 7 }, { merged: 1, questions: { hold: 1 } });
  assert.deepStrictEqual(body, { kind: 'counted', repo: 'o/r', item: null, markedAt: MARK, settingsComment: 7, merged: 1, questions: { hold: 1 } });
});

test('AC6.2: a mark after every land counts nothing', () => {
  assert.deepStrictEqual(countOf(fiveItems(), 'o/r', { markedAt: iso(TM + 10 * H), settingsComment: 7 }), { merged: 0, questions: {} });
});

test('AC14.1-AC14.3: markOf takes the newest count-mark set event from the events alone', () => {
  const second = TM + H;
  assert.deepStrictEqual(measure.markOf([mark(second, { settingsComment: 8 }), mark(TM)], 'o/r'), { markedAt: iso(second), settingsComment: 8 });
  assert.strictEqual(measure.markOf([mark(TM), mark(second, { value: 'none', markedAt: undefined })], 'o/r'), null);
  assert.strictEqual(measure.markOf([mark(TM, { repo: 'x/y' })], 'o/r'), null);
  assert.strictEqual(measure.markOf([mark(TM, { item: 3 })], 'o/r'), null);
  const { markedAt, ...noTime } = mark(TM);
  assert.strictEqual(measure.markOf([noTime], 'o/r'), null);
  assert.strictEqual(measure.markOf([mark(TM, { markedAt: 'soon' })], 'o/r'), null);
  assert.strictEqual(measure.markOf([mark(TM, { settingsComment: '7' })], 'o/r'), null);
  assert.strictEqual(measure.markOf([mark(TM, { settingsComment: undefined })], 'o/r'), null);
  // ties by array order: the later one wins
  assert.strictEqual(measure.markOf([mark(TM, { settingsComment: 1 }), mark(TM, { settingsComment: 2 })], 'o/r').settingsComment, 2);
});

test('AC15.1-AC15.5: a land at the mark to the ms counts, one ms before does not', () => {
  const list = [loopPlanned(1, TM - H), landAt(1, TM), loopPlanned(2, TM - H), landAt(2, TM - 1)];
  assert.deepStrictEqual(countOf(list), { merged: 1, questions: {} });
});

test('AC9.1: a second mark after the land moves the count', () => {
  const list = [mark(TM), ...fiveItems(), mark(TM + 5 * H, { settingsComment: 9 })];
  const m = measure.markOf(list, 'o/r');
  assert.deepStrictEqual(m, { markedAt: iso(TM + 5 * H), settingsComment: 9 });
  assert.deepStrictEqual(countOf(list, 'o/r', m), { merged: 0, questions: {} });
});

test('each repository counts from its own mark', () => {
  const list = [
    mark(TM), mark(TM + H, { repo: 'x/y' }),
    loopPlanned(1, TM - H), landAt(1, TM + 2 * H), loopPlanned(1, TM - H, 'x/y'), landAt(1, TM + 2 * H, 'x/y'),
  ];
  for (const repo of ['o/r', 'x/y']) assert.strictEqual(countOf(list, repo, measure.markOf(list, repo)).merged, 1);
});
