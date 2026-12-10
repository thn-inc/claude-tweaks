'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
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

// --- weightsTable ---
const T0 = '2026-12-09T10:00:00Z';
const wrow = (over) => ({ state: 'heavy', source: 'learned', nominatedAt: T0, judgedAt: T0, reason: null, weight: 1, usualRunMs: 8000, costMedianMs: 11000, startsDocker: false, takesLaneItself: false, runs: [], ...over });
const cpu = (n, x) => Array.from({ length: n }, () => ({ at: T0, wallMs: 1000, cpuMs: x }));
const W_OPTS = { machine: 'thomas-mbp', cores: 12, repository: 'dispatch', now: Date.parse('2026-12-10T00:00:00Z') };
const item = (name, over, runCount = 0) => ({ name, row: wrow(over), runCount });
const heavyItems = (n) => Array.from({ length: n }, (_, i) => item('h' + String(i).padStart(2, '0'), { runs: cpu(1, 100000 - i) }));
const fixtureRows = () => [
  item('. \u00b7 pnpm --filter web exec tsc --noEmit', { weight: 1, usualRunMs: 8000, costMedianMs: 11000, runs: cpu(1, 400) }, 301),
  item('apps/web \u00b7 pnpm vitest run', { weight: 4, usualRunMs: 41000, costMedianMs: 96000, runs: cpu(1, 300) }, 988),
  item('. \u00b7 pnpm --filter hub exec tsc --noEmit', { weight: 1, usualRunMs: 22000, costMedianMs: 27000, runs: cpu(1, 200) }, 111),
  item('apps/web \u00b7 pnpm vitest run <files>', { weight: 1, usualRunMs: 9000, costMedianMs: 9000, runs: cpu(1, 100) }, 2310),
  item('m1', { state: 'measuring', runs: cpu(1, 10) }),
  ...['n1', 'n2', 'n3', 'n4'].map((n) => item(n, { state: 'not-heavy', reason: 'under-cost' })),
];
const lastCol = (out, name) => out.split('\n').find((l) => l.startsWith(name + ' ') || l.startsWith(name + '  ')).split(/ {2,}/).pop();

test('AC6.1 AC6.2 AC6.3: header, column line and heavy rows', () => {
  const out = V.weightsTable(fixtureRows(), W_OPTS);
  assert.equal(out, [
    'thomas-mbp (12 cores) \u00b7 dispatch \u00b7 4 heavy commands (--all shows 5 more: 1 being measured, 4 not heavy)',
    'command                                  weight  usual run  cost per run   runs  how it got here',
    '. \u00b7 pnpm --filter web exec tsc --noEmit       1        8 s     11 core-s    301  learned',
    'apps/web \u00b7 pnpm vitest run                    4       41 s     96 core-s    988  learned',
    '. \u00b7 pnpm --filter hub exec tsc --noEmit       1       22 s     27 core-s    111  learned',
    'apps/web \u00b7 pnpm vitest run <files>            1        9 s      9 core-s  2,310  learned',
  ].join('\n'));
});

const mixedRows = () => [...heavyItems(25), item('m1', { state: 'measuring' }), ...['n1', 'n2', 'n3', 'n4'].map((n) => item(n, { state: 'not-heavy', reason: 'idles' }))];

test('AC6.4 AC17.2: 25 heavy rows cut to 20', () => {
  const rows = mixedRows();
  const lines = V.weightsTable(rows, W_OPTS).split('\n');
  assert.equal(lines[0], 'thomas-mbp (12 cores) \u00b7 dispatch \u00b7 25 heavy commands (--all shows 10 more: 5 heavy, 1 being measured, 4 not heavy)');
  assert.equal(lines.length, 1 + 1 + 20);
});

test('AC17.1: --all lifts the cut', () => {
  const rows = mixedRows();
  const lines = V.weightsTable(rows, { ...W_OPTS, all: true }).split('\n');
  assert.equal(lines[0], 'thomas-mbp (12 cores) \u00b7 dispatch \u00b7 25 heavy commands, 1 being measured, 4 not heavy');
  assert.equal(lines.length, 2 + 30);
});

test('AC17.3 AC17.4 AC17.5: only heavy rows; empty table', () => {
  const h = 'thomas-mbp (12 cores) \u00b7 dispatch \u00b7 3 heavy commands';
  assert.equal(V.weightsTable(heavyItems(3), W_OPTS).split('\n')[0], h);
  assert.equal(V.weightsTable(heavyItems(3), { ...W_OPTS, all: true }).split('\n')[0], h);
  assert.equal(V.weightsTable([], W_OPTS), 'thomas-mbp (12 cores) \u00b7 dispatch \u00b7 0 heavy commands');
  assert.equal(V.weightsTable([heavyItems(1)[0]], W_OPTS).split('\n')[0], 'thomas-mbp (12 cores) \u00b7 dispatch \u00b7 1 heavy command');
});

test('AC7.1 AC7.2 AC7.3 AC7.4 AC7.5: reason forms', () => withTZ('UTC', () => {
  const out = V.weightsTable([
    item('a-meas', { state: 'measuring', runs: cpu(1, 10) }),
    item('b-under', { state: 'not-heavy', reason: 'under-cost', judgedAt: '2026-12-10T12:00:00Z' }),
    item('c-idle', { state: 'not-heavy', reason: 'idles' }),
    item('d-dock', { state: 'not-heavy', reason: 'under-cost', startsDocker: true }),
    item('e-heavy', { startsDocker: true }),
  ], { ...W_OPTS, all: true });
  assert.equal(lastCol(out, 'a-meas'), 'being measured: 1 of 3 runs, outside the lane');
  assert.equal(lastCol(out, 'b-under'), 'not heavy: under 5 core-s; looked at again from 12-17');
  assert.equal(lastCol(out, 'c-idle'), 'not heavy: it idles (under half a core on a machine with room)');
  assert.equal(lastCol(out, 'd-dock'), 'not heavy as measured, but it starts Docker: its work runs where the lane cannot measure it');
  assert.equal(lastCol(out, 'e-heavy'), 'learned; it starts Docker: its work runs where the lane cannot measure it');
}));

test('AC18.1 AC18.2 AC18.3: more row forms', () => {
  const out = V.weightsTable([
    item('a-meas', { state: 'measuring', startsDocker: true, runs: cpu(1, 10) }),
    item('b-unk', { state: 'unknown', reason: 'idles' }),
    item('c-decl', { source: 'declared' }),
    item('d-gate', { source: 'gate', startsDocker: true }),
  ], { ...W_OPTS, all: true });
  assert.equal(lastCol(out, 'a-meas'), 'being measured: 1 of 3 runs, outside the lane; it starts Docker: its work runs where the lane cannot measure it');
  assert.equal(lastCol(out, 'b-unk'), 'not heavy: it idles (under half a core on a machine with room)');
  assert.equal(lastCol(out, 'c-decl'), 'declared test command');
  assert.equal(lastCol(out, 'd-gate'), 'gate; it starts Docker: its work runs where the lane cannot measure it');
  assert.ok(out.split('\n')[0].endsWith('2 heavy commands, 1 being measured, 1 not heavy'));
});

test('AC18.4 AC18.5: looked-at-again date is local', () => {
  const rows = [item('x', { state: 'not-heavy', reason: 'under-cost', judgedAt: '2026-12-10T23:30:00Z' })];
  const o = { ...W_OPTS, all: true };
  assert.ok(withTZ('UTC', () => V.weightsTable(rows, o)).endsWith('looked at again from 12-17'));
  assert.ok(withTZ('Asia/Tokyo', () => V.weightsTable(rows, o)).endsWith('looked at again from 12-18'));
});

test('AC18.4 AC18.5: the looked-at-again date adds calendar days across a daylight-saving change', () => {
  const at = (judgedAt) => [item('x', { state: 'not-heavy', reason: 'under-cost', judgedAt })];
  const o = { ...W_OPTS, all: true };
  assert.ok(withTZ('America/Los_Angeles', () => V.weightsTable(at('2026-03-07T23:30:00-08:00'), o)).endsWith('looked at again from 03-14'));
  assert.ok(withTZ('America/Los_Angeles', () => V.weightsTable(at('2026-10-31T00:30:00-07:00'), o)).endsWith('looked at again from 11-07'));
});

test('a not-heavy row without a judgedAt or with an unknown reason prints no date', () => {
  const out = V.weightsTable([
    item('a-nodate', { state: 'not-heavy', reason: 'under-cost', judgedAt: undefined }),
    item('b-odd', { state: 'not-heavy', reason: 'something-new' }),
  ], { ...W_OPTS, all: true });
  assert.equal(lastCol(out, 'a-nodate'), 'not heavy: under 5 core-s');
  assert.equal(lastCol(out, 'b-odd'), 'not heavy');
});

test('todayFigures: no lines, unmeasured and no-room runs, later lines, non-numeric waits', () => withTZ('UTC', () => {
  const now = Date.parse('2026-12-20T10:00:00Z');
  assert.deepEqual(V.todayFigures([], now), { heavyRuns: 0, medianWaitMs: null, p90WaitMs: null, startedWithoutRoom: 0, claimsHeld: 0, claimMedianMs: null });
  const f = V.todayFigures([
    run('2026-12-20T08:00:00Z', 1000, { measuring: true, startedWithoutRoom: true }),
    run('2026-12-20T08:00:00Z', 2000, { startedWithoutRoom: true }),
    run('2026-12-20T12:00:00Z', 4000),
    run('2026-12-20T09:00:00Z', 'x'),
    { event: 'claim-held', at: '2026-12-20T09:00:00Z', waitedMs: null },
    { event: 'claim-held', at: '2026-12-20T09:30:00Z', waitedMs: 6000 },
  ], now);
  assert.deepEqual(f, { heavyRuns: 3, medianWaitMs: 3000, p90WaitMs: 4000, startedWithoutRoom: 1, claimsHeld: 2, claimMedianMs: 6000 });
}));

test('thousands separators in the summary counts and the waiting heading', () => {
  const v = withState({ state: { running: 1200, waiting: 1500, waitingWeight: 3000 } });
  assert.ok(V.summaryLine(v).includes(' 1,500 waiting'));
  assert.ok(V.allLists(v).includes('waiting for the machine (1,500 calls, 3,000 cores)'));
  assert.ok(V.allLists(withState({ state: { running: 1234, capacity: 2048 } })).includes('running (1,234 of 2,048 cores)'));
});

test('lists: an unparseable start sorts last; the waiting list keeps the queue\'s own order', () => {
  const { orderWaiting } = require('../../../plugin/bin/lib/lane/queue');
  const entries = [
    { ...ent('r1', 'running', 2, 'rbad', 'dispatch', 'wa', 5), startedAt: 'garbage' },
    ent('r2', 'running', 2, 'rgood', 'dispatch', 'wb', 9),
    { ...ent('w1', 'waiting', 1, 'wbad', 'dispatch', 'wc', 5), askedAt: 'garbage' },
    ent('w2', 'waiting', 1, 'wgood', 'dispatch', 'wd', 9),
  ];
  const v = withState({ entries, holders: [{ weight: 2, startedAt: 'garbage', command: 'hbad', repository: 'r', worktree: 'w' }] });
  const text = V.allLists(v);
  const lines = text.split('\n');
  const at = (s) => lines.findIndex((l) => l.includes(s));
  assert.ok(at('rgood') >= 0 && at('rgood') < at('rbad'));
  assert.ok(at('rgood') < at('hbad'));
  assert.ok(!text.includes('NaN'));
  const queue = orderWaiting(entries).map((e) => at(e.commands[0]));
  assert.ok(queue.every((i) => i >= 0));
  assert.deepEqual(queue, [...queue].sort((a, b) => a - b));
});

test('weights: a malformed row is left out, not a crash', () => {
  const out = V.weightsTable([item('ok', {}), { name: 'null-row', row: null, runCount: 0 }, { name: 'list-row', row: [], runCount: 0 }, item('odd-runs', { runs: 5 })], W_OPTS);
  assert.ok(!out.includes('null-row') && !out.includes('list-row'), out);
  assert.match(out, /^odd-runs .* 0  learned$/m);
  assert.ok(out.includes(' \u00b7 2 heavy commands'), out);
});

test('every off cause the mode module returns names its reason in the off line', () => {
  const M = require('../../../plugin/bin/lib/lane/mode');
  const { modeFile } = require('../../../plugin/bin/lib/lane/paths');
  const { scratchDir } = require('../../helpers/tmp-dir');
  const home = scratchDir('lane-views-offcause-');
  fs.mkdirSync(path.dirname(modeFile(home)), { recursive: true });
  fs.writeFileSync(modeFile(home), '{');
  const causes = [
    M.envOffCause({ env: { CI: '1' }, platform: 'darwin' }),
    M.envOffCause({ env: { CLAUDE_CODE_REMOTE: '1' }, platform: 'darwin' }),
    M.platformOffCause('win32'),
    M.platformOffCause('linux', { linuxAllowed: false }),
    M.envOffCause({ env: {}, platform: 'darwin', replSession: true }, { replModeOff: true }),
    M.effectiveMode({ home, env: {}, platform: 'darwin' }).offBecause,
  ];
  assert.equal(new Set(causes).size, causes.length, causes.join(', '));
  for (const cause of causes) assert.match(V.offLine('m', 4, cause), /^m \u00b7 4 cores \u00b7 off \(.+\)\. Nothing is recorded/, String(cause));
});

test('AC20.1 AC20.2: the runs column is the larger count', () => {
  const out = V.weightsTable([item('big', { runs: cpu(20, 10) }, 2310), item('decl', { source: 'declared', runs: cpu(3, 10) }, 0)], W_OPTS);
  assert.match(out, /big .* 2,310  learned/);
  assert.match(out, /decl .* 3  declared test command/);
});

test('weights: groups and order', () => {
  const rows = [
    item('z-not', { state: 'not-heavy', reason: 'idles' }), item('a-not', { state: 'unknown', reason: 'idles' }),
    item('m-b', { state: 'measuring' }), item('m-a', { state: 'measuring' }),
    item('h-low', { runs: cpu(2, 10) }), item('h-b', { runs: cpu(1, 500) }), item('h-a', { runs: cpu(1, 500) }), item('h-top', { runs: [{ at: T0, wallMs: 1, cpuMs: 900 }, { at: T0, wallMs: 1 }] }),
  ];
  const names = V.weightsTable(rows, { ...W_OPTS, all: true }).split('\n').slice(2).map((l) => l.split(' ')[0]);
  assert.deepEqual(names, ['h-top', 'h-a', 'h-b', 'h-low', 'm-a', 'm-b', 'a-not', 'z-not']);
});

test('weights: missing figures print a dash', () => {
  const out = V.weightsTable([item('r', { weight: null, usualRunMs: null, costMedianMs: undefined })], W_OPTS);
  assert.ok(!out.includes('NaN'));
  assert.equal(out.split('\n')[2].split(/ {2,}/).join('|'), 'r|\u2014|\u2014|\u2014|0|learned');
});
