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

const T = Date.parse('2026-12-20T10:00:00Z');
const iso = (ms) => new Date(ms).toISOString();
const ent = (id, state, weight, cmd, repository, worktree, secs) => ({ id, state, weight, commands: [cmd], repository, worktree, [state === 'running' ? 'startedAt' : 'askedAt']: iso(T - secs * 1000) });
function fixture() {
  return {
    state: {
      machine: 'thomas-mbp', capacity: 12, mode: 'holding', running: 12, waiting: 6, waitingWeight: 15, demandLastMinute: 24.5, congested: true,
      entries: [
        ent('w6', 'waiting', 1, '. \u00b7 pnpm --filter web exec tsc --noEmit', 'dispatch', 'flow-record-825', 3),
        ent('r2', 'running', 1, '. \u00b7 pnpm --filter hub exec tsc --noEmit', 'dispatch', 'flow-record-816', 19),
        ent('w2', 'waiting', 4, 'apps/web \u00b7 pnpm vitest run', 'dispatch', 'flow-record-822', 45),
        ent('r1', 'running', 4, 'apps/web \u00b7 pnpm vitest run', 'dispatch', 'flow-record-812', 41),
        ent('w5', 'waiting', 2, '. \u00b7 npm test', 'claude-tweaks', 'flow-record-4790', 12),
        ent('w1', 'waiting', 4, 'apps/web \u00b7 pnpm vitest run', 'dispatch', 'flow-record-820', 70),
        ent('r3', 'running', 1, '. \u00b7 pnpm --filter web exec tsc --noEmit', 'dispatch', 'flow-record-815', 6),
        ent('w4', 'waiting', 2, '. \u00b7 pnpm --filter hub build', 'dispatch', 'flow-record-824', 31),
        ent('w3', 'waiting', 2, '. \u00b7 pnpm --filter web build', 'dispatch', 'flow-record-823', 40),
      ],
    },
    holders: [{ weight: 6, startedAt: iso(T - 90000), command: 'npm test', repository: 'claude-tweaks', worktree: 'dispatch-record-4786' }],
    today: { heavyRuns: 1912, medianWaitMs: 0, p90WaitMs: 21000, startedWithoutRoom: 3, claimsHeld: 4, claimMedianMs: 120000 },
    now: T,
  };
}
const withState = (over) => { const v = fixture(); Object.assign(v.state, over.state || {}); if (over.today) Object.assign(v.today, over.today); if (over.holders) v.holders = over.holders; if (over.entries) v.state.entries = over.entries; return v; };
const emptyToday = { heavyRuns: 0, medianWaitMs: null, p90WaitMs: null, startedWithoutRoom: 0, claimsHeld: 0, claimMedianMs: null };

test('AC1.1 AC12.2: the summary line', () => {
  const s = V.summaryLine(fixture());
  assert.equal(s, 'thomas-mbp \u00b7 12 cores \u00b7 holding \u00b7 congested (demand 24.5 of 12 over the last minute) \u00b7 4 running, 6 waiting \u00b7 today: 1,912 heavy runs, p90 wait 21 s, 3 started without room, 4 claims held');
  assert.ok(!s.includes('\n'));
});

test('AC1.2: not congested', () => {
  const s = V.summaryLine(withState({ state: { demandLastMinute: 3, congested: false } }));
  assert.ok(s.includes(' \u00b7 not congested (demand 3 of 12 over the last minute) \u00b7 '));
});

test('AC2.1 AC2.3 AC2.4 AC2.5 AC2.6 AC2.7 AC2.8 AC12.1 AC12.3: the --all text', () => {
  assert.equal(V.allLists(fixture()), [
    'thomas-mbp \u00b7 12 cores \u00b7 holding \u00b7 congested (demand 24.5 of 12 cores over the last minute)',
    '',
    'running (12 of 12 cores)',
    '  6  npm test                                 claude-tweaks  dispatch-record-4786  1 min 30 s  (slot holder outside the lane, counted at its worker bound)',
    '  4  apps/web \u00b7 pnpm vitest run               dispatch       flow-record-812       41 s',
    '  1  . \u00b7 pnpm --filter hub exec tsc --noEmit  dispatch       flow-record-816       19 s',
    '  1  . \u00b7 pnpm --filter web exec tsc --noEmit  dispatch       flow-record-815       6 s',
    '',
    'waiting for the machine (6 calls, 15 cores)',
    '  4  apps/web \u00b7 pnpm vitest run               dispatch       flow-record-820       1 min 10 s',
    '  4  apps/web \u00b7 pnpm vitest run               dispatch       flow-record-822       45 s',
    '  2  . \u00b7 pnpm --filter web build              dispatch       flow-record-823       40 s',
    '  2  . \u00b7 pnpm --filter hub build              dispatch       flow-record-824       31 s',
    '  2  . \u00b7 npm test                             claude-tweaks  flow-record-4790      12 s',
    '  1  . \u00b7 pnpm --filter web exec tsc --noEmit  dispatch       flow-record-825       3 s',
    '',
    'today: 1,912 heavy runs \u00b7 median wait 0 s \u00b7 p90 wait 21 s \u00b7 3 started without room \u00b7 4 claims held (median 2 min)',
  ].join('\n'));
});

test('AC3.1: every holder is listed with its note', () => {
  const h = (w) => ({ weight: 3, startedAt: iso(T - 5000), command: 'npm test', repository: 'r', worktree: w });
  const rows = V.allLists(withState({ holders: [h('a'), h('b')] })).split('\n').filter((l) => l.endsWith('  (slot holder outside the lane, counted at its worker bound)'));
  assert.equal(rows.length, 2);
});

test('AC13.1 AC13.2 AC13.3: no heavy run today', () => {
  assert.ok(V.summaryLine(withState({ today: emptyToday })).endsWith('\u00b7 today: 0 heavy runs, 0 claims held'));
  assert.ok(V.allLists(withState({ today: emptyToday })).endsWith('\ntoday: 0 heavy runs \u00b7 0 claims held'));
  const two = { ...emptyToday, claimsHeld: 2, claimMedianMs: 120000 };
  assert.ok(V.summaryLine(withState({ today: two })).endsWith('today: 0 heavy runs, 2 claims held'));
  assert.ok(V.allLists(withState({ today: two })).endsWith('\ntoday: 0 heavy runs \u00b7 2 claims held (median 2 min)'));
  const one = { heavyRuns: 1, medianWaitMs: 0, p90WaitMs: 0, startedWithoutRoom: 0, claimsHeld: 1, claimMedianMs: 1000 };
  assert.ok(V.summaryLine(withState({ today: one })).includes('1 heavy run, '));
  assert.ok(V.summaryLine(withState({ today: one })).endsWith('1 claim held'));
  assert.ok(V.allLists(withState({ state: { waiting: 1 }, today: one })).includes('waiting for the machine (1 call, '));
});

test('lists: an empty list prints none', () => {
  const out = V.allLists(withState({ state: { running: 0, waiting: 0, waitingWeight: 0 }, entries: [], holders: [] })).split('\n');
  assert.deepEqual(out.slice(2, 4), ['running (0 of 12 cores)', '  none']);
  assert.deepEqual(out.slice(5, 7), ['waiting for the machine (0 calls, 0 cores)', '  none']);
});

test('lists: a missing repository or worktree prints a dash', () => {
  const e = { ...ent('x', 'running', 2, 'a \u00b7 x', null, undefined, 5) };
  const row = V.allLists(withState({ entries: [e], holders: [] })).split('\n')[3];
  assert.equal(row, '  2  a \u00b7 x  \u2014  \u2014  5 s');
});

test('lists: running ties by start time, commands joined by +', () => {
  const a = ent('a', 'running', 2, 'a \u00b7 x', 'r', 'late', 5);
  const b = ent('b', 'running', 2, 'b \u00b7 y', 'r', 'early', 50);
  b.commands = ['a \u00b7 x', 'b \u00b7 y'];
  const rows = V.allLists(withState({ entries: [a, b], holders: [] })).split('\n').slice(3, 5);
  assert.ok(rows[0].includes('early') && rows[0].includes('a \u00b7 x + b \u00b7 y'));
  assert.ok(rows[1].includes('late'));
});
