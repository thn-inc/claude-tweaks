'use strict';
// The medium route's lines in the acceptance comment (#7025): the route line with tasks and points, and the plan lines.
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const { routeLine, planLines } = require(path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib', 'engine', 'accept'));

const ev = (kind, f = {}) => ({ kind, repo: 'acme/widgets', item: 7, ...f });
const worker = (f = {}) => ev('finished', { station: 'build', step: 'task', worker: { model: 'sonnet', tokens: {} }, ...f });
const planned = (route, stations) => ev('planned', { route, stations });
const mediumEvents = () => [
  planned('medium', ['plan', 'build', 'test', 'review', 'merge', 'land', 'accept']),
  ...Array.from({ length: 9 }, () => worker()),
  worker({ task: { n: 5, of: 5 } }),
  ev('sent-back', { to: 'build', reason: 'tests-failed' }),
  ev('sent-back', { to: 'build', reason: 'finding' }),
];

test('medium route line: stations, tasks, trips with "a finding", workers, points', () => {
  assert.strictEqual(routeLine(mediumEvents(), 'medium', { points: 0.58 }),
    'Medium route · 6 stations, 5 tasks, 2 trips back (tests failed, a finding), no restart · 10 workers\n  · 0.58 points');
});

test('medium route line: points null reads "points not known"', () => {
  assert.strictEqual(routeLine(mediumEvents(), 'medium', { points: null }).split('\n')[1], '  · points not known');
  assert.strictEqual(routeLine(mediumEvents(), 'medium', {}).split('\n')[1], '  · points not known');
});

test('AC4.1: a medium item with one tests-failed trip reads "1 trip back (tests failed)"', () => {
  const events = [planned('medium', ['plan', 'build', 'accept']), worker(), ev('sent-back', { to: 'build', reason: 'tests-failed' })];
  assert.ok(routeLine(events, 'medium', { points: 1 }).includes('1 trip back (tests failed)'));
});

test('medium route line: T is the latest task.of, a note\'s task included', () => {
  const events = [planned('medium', ['plan', 'accept']), worker({ task: { n: 1, of: 5 } }), ev('note', { task: { n: 1, of: 6 } })];
  assert.ok(routeLine(events, 'medium', { points: 1 }).includes(' 6 tasks,'));
  assert.ok(routeLine([planned('medium', ['plan', 'accept'])], 'medium', { points: 1 }).includes(' 0 tasks,'));
});

test('small route line is unchanged and ignores points', () => {
  const events = [planned('small', ['build', 'test', 'review', 'merge', 'land', 'accept']), worker(), worker(), worker(), ev('sent-back', { to: 'build', reason: 'finding' })];
  const want = 'Small route · 5 stations, 1 trip back (finding), no restart · 3 workers';
  assert.strictEqual(routeLine(events, 'small', { points: 1 }), want);
  assert.strictEqual(routeLine(events, 'small'), want);
});

test("plan lines: walk 1's five titles wrap as drawn", () => {
  assert.deepStrictEqual(planLines(["the filter's parser", 'the report reads it', 'the summary line', "the journey document's example", 'the tests for a bad date']), [
    "The plan: 1 the filter's parser · 2 the report reads it · 3 the summary line · 4 the journey document's",
    '  example · 5 the tests for a bad date',
  ]);
});

test('plan lines: 12 titles print every title, no line over 110, no line ending in "·"', () => {
  const titles = Array.from({ length: 12 }, (_, i) => `title number ${i + 1} about a fairly long thing to do`);
  const lines = planLines(titles);
  const text = lines.join(' ');
  for (let n = 1; n <= 12; n++) assert.ok(text.includes(`${n} title number ${n} `), String(n));
  assert.ok(lines.every((l) => l.length <= 110));
  assert.ok(lines.every((l) => !l.endsWith('·')));
  assert.ok(lines.slice(1).every((l) => l.startsWith('  ')));
});

test('plan lines: none for null or no tasks', () => {
  assert.deepStrictEqual(planLines(null), []);
  assert.deepStrictEqual(planLines([]), []);
});
