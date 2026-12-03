'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { spreadOf, compareSpreads, MIN_RUNS } = require('../../tools/review-replay/spread');

test('AC1.1 spreadOf sorts a copy and reports runs, lowest, highest, median', () => {
  const input = [0.5, 1, 0.75];
  assert.deepEqual(spreadOf(input), { runs: 3, lowest: 0.5, highest: 1, median: 0.75 });
  assert.deepEqual(input, [0.5, 1, 0.75]);
});

test('AC1.1 spreadOf median of an even count is the mean of the middle two', () => {
  assert.equal(spreadOf([0.25, 1, 0.5, 0.75]).median, 0.625);
});

test('AC1.1 spreadOf of an empty array is null', () => {
  assert.equal(spreadOf([]), null);
});

test('AC1.1 MIN_RUNS is 3', () => {
  assert.equal(MIN_RUNS, 3);
});

test('AC1.1 better when the gap exceeds the wider range', () => {
  const r = compareSpreads(spreadOf([0.75, 1, 1]), spreadOf([0.25, 0.5, 0.5]));
  assert.deepEqual(r, { gap: 0.5, verdict: 'better' });
});

test('AC1.1 worse when swapped', () => {
  const r = compareSpreads(spreadOf([0.25, 0.5, 0.5]), spreadOf([0.75, 1, 1]));
  assert.deepEqual(r, { gap: -0.5, verdict: 'worse' });
});

test('AC1.1 no difference when the gap is inside the range', () => {
  const r = compareSpreads(spreadOf([0.5, 0.75, 1]), spreadOf([0.25, 0.5, 0.75]));
  assert.deepEqual(r, { gap: 0.25, verdict: 'no difference' });
});

test('AC1.1 boundary: gap equal to the wider range is no difference', () => {
  const r = compareSpreads(spreadOf([1, 1, 1]), spreadOf([0, 0.5, 0.5]));
  assert.deepEqual(r, { gap: 0.5, verdict: 'no difference' });
});

test('AC1.1 a candidate range wider than the reference range sets the width', () => {
  const r = compareSpreads(spreadOf([0.2, 1, 1]), spreadOf([0.4, 0.4, 0.4]));
  assert.deepEqual(r, { gap: 0.6, verdict: 'no difference' });
});

test('AC1.1 boundary in tenths tolerates floating point error', () => {
  const r = compareSpreads(spreadOf([0.9, 0.9, 0.9]), spreadOf([0.3, 0.6, 0.6]));
  assert.equal(r.verdict, 'no difference');
});

test('AC1.1 fewer than 3 runs gives no verdict', () => {
  const r = compareSpreads(spreadOf([1, 1]), spreadOf([0, 0, 0]));
  assert.equal(r.verdict, null);
  assert.equal(r.reason, 'fewer than 3 runs');
  assert.equal(typeof r.gap, 'number');
  assert.deepEqual(compareSpreads(null, spreadOf([1, 1, 1])), {
    gap: null,
    verdict: null,
    reason: 'fewer than 3 runs',
  });
});

test('AC1.1 fewer than 3 runs on the reference side gives no verdict', () => {
  const r = compareSpreads(spreadOf([0, 0, 0]), spreadOf([1, 1]));
  assert.equal(r.verdict, null);
  assert.equal(r.reason, 'fewer than 3 runs');
  assert.equal(typeof r.gap, 'number');
  assert.deepEqual(compareSpreads(spreadOf([1, 1, 1]), null), {
    gap: null,
    verdict: null,
    reason: 'fewer than 3 runs',
  });
});
