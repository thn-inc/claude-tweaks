'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const W = require('../../../plugin/bin/lib/lane/wait-bound');

const secs = (list) => list.map((s) => ({ wallMs: s * 1000, cpuMs: null, exitCode: 0 }));

test('AC7.1: waitBoundMs is min(max(20, 2u), 270 − u) seconds up to 250 s and 240 s above', () => {
  assert.equal(W.waitBoundMs(null), 20000);
  const rows = [[8000, 20000], [9000, 20000], [41000, 82000], [150000, 120000], [250000, 20000], [250001, 240000], [360000, 240000]];
  for (const [u, want] of rows) assert.equal(W.waitBoundMs(u), want, String(u));
  assert.deepEqual([W.MIN_WAIT_MS, W.FIT_LIMIT_MS, W.FIT_MAX_RUN_MS, W.NO_FIT_WAIT_MS], [20000, 270000, 250000, 240000]);
});

test('waitBoundMs treats a non-finite usual run time as none yet', () => {
  assert.equal(W.waitBoundMs(NaN), 20000);
  assert.equal(W.waitBoundMs(undefined), 20000);
  assert.equal(W.waitBoundMs(Infinity), 20000);
});

test('AC8.1: usualRunMs is the nearest-rank 90th percentile of the last 20 runs (the 18th smallest of 20)', () => {
  const twenty = secs([7, 3, 19, 1, 12, 20, 5, 16, 9, 2, 14, 18, 6, 11, 4, 17, 8, 13, 10, 15]);
  assert.equal(W.usualRunMs(twenty), 18000);
  // an older 21st run sits outside the last 20 (counting it would give 19000)
  assert.equal(W.usualRunMs([{ wallMs: 999999 }, ...twenty]), 18000);
  assert.equal(W.usualRunMs(secs([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])), 9000);
  assert.equal(W.usualRunMs([{ wallMs: 8200 }, { wallMs: 8200 }, { wallMs: 8200 }]), 8200);
  assert.equal(W.usualRunMs([]), null);
});

test('AC8.1: every run counts, a cpuMs: null run and a non-zero exitCode included', () => {
  assert.equal(W.usualRunMs([{ wallMs: 1000, cpuMs: 5000, exitCode: 0 }, { wallMs: 60000, cpuMs: null, exitCode: 1 }]), 60000);
});

test('usualRunMs skips a run whose wallMs is NaN, Infinity, negative or missing; waitBoundMs never returns NaN', () => {
  assert.equal(W.usualRunMs([{ wallMs: NaN }, { wallMs: 8000 }]), 8000);
  assert.equal(W.usualRunMs([{ wallMs: Infinity }, { wallMs: 8000 }]), 8000);
  assert.equal(W.usualRunMs([{ wallMs: -5 }, { wallMs: 8000 }]), 8000);
  assert.equal(W.usualRunMs([{ wallMs: undefined }]), null);
  assert.equal(W.waitBoundMs(W.usualRunMs([{ wallMs: NaN }])), 20000);
});
