'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const V = require('../../../plugin/bin/lib/lane/views');

function withTZ(tz, fn) {
  const prev = process.env.TZ;
  process.env.TZ = tz;
  try { return fn(); } finally { if (prev === undefined) delete process.env.TZ; else process.env.TZ = prev; }
}
const run = (askedAt, waitedMs, extra) => ({ event: 'run', askedAt, waitedMs, ...extra });

test('formats: duration, count, demand', () => {
  assert.equal(V.formatDuration(41000), '41 s');
  assert.equal(V.formatDuration(90000), '1 min 30 s');
  assert.equal(V.formatDuration(120000), '2 min');
  assert.equal(V.formatDuration(4500000), '75 min');
  assert.equal(V.formatDuration(400), '0 s');
  assert.equal(V.formatDuration(NaN), '\u2014');
  assert.equal(V.formatCount(2310), '2,310');
  assert.equal(V.formatCount(1912), '1,912');
  assert.equal(V.formatCount(999), '999');
  assert.equal(V.formatCount(1234567), '1,234,567');
  assert.equal(V.formatDemand(24.5), '24.5');
  assert.equal(V.formatDemand(3), '3');
  assert.equal(V.formatDemand(3.04), '3');
  assert.equal(V.formatDemand(24.46), '24.5');
});

test('plural and layout', () => {
  assert.equal(V.plural(1, 'call'), '1 call');
  assert.equal(V.plural(6, 'call'), '6 calls');
  assert.equal(V.plural(2, 'claim held'), '2 claims held');
  assert.deepEqual(V.layout([['a', '1'], ['bcd', '22']], { indent: '  ', right: new Set([1]) }), ['  a     1', '  bcd  22']);
});

test('AC14.1: today over the 4 runs', () => withTZ('UTC', () => {
  const now = Date.parse('2026-12-20T10:00:00Z');
  const lines = [0, 10000, 20000, 30000].map((w, i) => run('2026-12-20T0' + (i + 1) + ':00:00Z', w)),
    all = [...lines, run('2026-12-20T05:00:00Z', 90000, { measuring: true }), run('2026-12-19T12:00:00Z', 5000)];
  assert.deepEqual(V.todayFigures(all, now), { heavyRuns: 4, medianWaitMs: 15000, p90WaitMs: 30000, startedWithoutRoom: 0, claimsHeld: 0, claimMedianMs: null });
}));

test('AC14.2: a run asked today UTC but yesterday local is left out', () => {
  const now = Date.parse('2026-12-20T10:00:00Z');
  withTZ('America/Los_Angeles', () => {
    const f = V.todayFigures([run('2026-12-20T07:30:00Z', 1), run('2026-12-20T08:30:00Z', 1)], now);
    assert.equal(f.heavyRuns, 1);
    assert.deepEqual(V.todayDays(now), { from: '2026-12-20', to: '2026-12-20' });
  });
  withTZ('Asia/Tokyo', () => {
    assert.equal(V.todayFigures([run('2026-12-19T16:00:00Z', 1)], now).heavyRuns, 1);
    assert.deepEqual(V.todayDays(now), { from: '2026-12-19', to: '2026-12-20' });
  });
});

test('AC13.4: started without room and claims held', () => withTZ('UTC', () => {
  const now = Date.parse('2026-12-20T10:00:00Z');
  const lines = [
    run('2026-12-20T01:00:00Z', 1, { startedWithoutRoom: true }),
    run('2026-12-20T02:00:00Z', 1, { ended: 'watcher-gone' }),
    { event: 'claim-held', at: '2026-12-20T03:00:00Z', waitedMs: 60000 },
    { event: 'claim-held', at: '2026-12-20T04:00:00Z', waitedMs: 180000 },
  ];
  const f = V.todayFigures(lines, now);
  assert.equal(f.heavyRuns, 2);
  assert.equal(f.startedWithoutRoom, 1);
  assert.equal(f.claimsHeld, 2);
  assert.equal(f.claimMedianMs, 120000);
}));

test('AC4.1 AC15.1 AC15.3 AC15.4 AC15.5: the off line for every offBecause', () => {
  const tail = '. Nothing is recorded and nothing waits. To record: ct-lane mode recording';
  const want = { ci: ' (CI is set)', cloud: ' (in a cloud sandbox)', windows: ' (on Windows)', unreadable: ' (the mode file is unreadable)', repl: ' (in a REPL-mode session)', linux: ' (on Linux)' };
  assert.equal(V.offLine('studio', 18, null), 'studio \u00b7 18 cores \u00b7 off' + tail);
  for (const [k, v] of Object.entries(want)) assert.equal(V.offLine('studio', 18, k), 'studio \u00b7 18 cores \u00b7 off' + v + tail);
});

test('AC5.1: the unavailable line', () => {
  assert.equal(V.unavailableLine('thomas-mbp', 'EACCES: permission denied'), 'thomas-mbp \u00b7 the machine lane is unavailable (EACCES: permission denied). Heavy runs start without it and nothing is recorded.');
});
