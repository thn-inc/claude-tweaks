'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const cp = require('child_process');
const { scratchDir } = require('../../helpers/tmp-dir');
const T = require('../../../plugin/bin/lib/lane/table');
const N = require('../../../plugin/bin/lib/lane/names');
const { tableFile } = require('../../../plugin/bin/lib/lane/paths');
const { withLaneLock } = require('../../../plugin/bin/lib/lane/lock');

const KEY = '/r/.git';
const DAY = 86400000;
const NOW = Date.parse('2026-12-08T10:00:00.000Z');
const iso = (ms) => new Date(ms).toISOString();
const home = () => scratchDir('ct-lane-tbl-');
const put = (h, t) => { fs.mkdirSync(path.dirname(tableFile(h, KEY)), { recursive: true }); fs.writeFileSync(tableFile(h, KEY), typeof t === 'string' ? t : JSON.stringify(t)); };
const disk = (h) => fs.readFileSync(tableFile(h, KEY), 'utf8');
const row = (over) => ({ state: 'heavy', source: 'learned', nominatedAt: iso(NOW), judgedAt: iso(NOW), reason: null, weight: 1, usualRunMs: null, costMedianMs: null, startsDocker: false, takesLaneItself: false, runs: [], ...over });
const table = (rows) => ({ v: 1, repositoryKey: KEY, repository: 'dispatch', rows });
const ROOT = path.resolve('/wt');
const cmds = (call) => N.commandsOf(call, { cwd: ROOT, worktreeRoot: ROOT, exists: () => false });
const BUILD = '. · pnpm --filter web build';
const EMPTY = { v: 1, repositoryKey: KEY, repository: null, rows: {} };

test('AC9.1: nominate adds a measuring learned row with nominatedAt now and no runs', () => {
  const h = home();
  const want = { state: 'measuring', source: 'learned', nominatedAt: iso(NOW), judgedAt: null, reason: null, weight: null, usualRunMs: null, costMedianMs: null, startsDocker: false, takesLaneItself: false, runs: [] };
  assert.deepEqual(T.nominate(h, KEY, 'dispatch', [BUILD], { now: NOW }), { [BUILD]: want });
  assert.deepEqual(JSON.parse(disk(h)), { v: 1, repositoryKey: KEY, repository: 'dispatch', rows: { [BUILD]: want } });
});
test('AC9.2: a second nominate of the same name changes nothing', () => {
  const h = home();
  T.nominate(h, KEY, 'dispatch', [BUILD], { now: NOW });
  const before = disk(h);
  assert.equal(T.nominate(h, KEY, 'dispatch', [BUILD], { now: NOW + 1000 }), null);
  assert.equal(disk(h), before);
});
test('AC9.3: lookupCall reports a nominated command under measuring and the call as not heavy', () => {
  const h = home();
  T.nominate(h, KEY, 'dispatch', [BUILD], { now: NOW });
  assert.deepEqual(T.lookupCall(T.readTable(h, KEY, { now: NOW }), [{ name: BUILD }]),
    { heavy: false, weight: null, usualRunMs: null, waitBoundMs: null, takesLaneItself: false, heavyNames: [], measuringNames: [BUILD], unknownNames: [] });
});

test('AC11.2: a not-heavy row judged more than 7 days ago reads as unknown, and nominate replaces it whole', () => {
  const h = home();
  const name = '. · pnpm eslint <files>';
  put(h, table({ [name]: row({ state: 'not-heavy', reason: 'under-cost', runs: [{ at: iso(NOW), wallMs: 4000, cpuMs: 3000, withRoom: true, startsDocker: false, workers: null, exitCode: 0 }] }) }));
  const later = NOW + 7 * DAY + 1000;
  assert.equal(T.readTable(h, KEY, { now: NOW + 7 * DAY }).rows[name].state, 'not-heavy');
  assert.equal(T.readTable(h, KEY, { now: later }).rows[name].state, 'unknown');
  assert.deepEqual(T.lookupCall(T.readTable(h, KEY, { now: later }), [{ name }]).unknownNames, [name]);
  const out = T.nominate(h, KEY, 'dispatch', [name], { now: later });
  assert.deepEqual([out[name].state, out[name].runs, out[name].nominatedAt, out[name].judgedAt], ['measuring', [], iso(later), null]);
});

test('AC16.2: readTable takes no lock, and a missing or unreadable table reads as empty', () => {
  const h = home();
  assert.deepEqual(T.readTable(h, KEY, { now: NOW }), EMPTY);
  put(h, table({ x: row() }));
  withLaneLock(h, () => assert.equal(T.readTable(h, KEY, { now: NOW }).rows.x.state, 'heavy'));
  const d = home();
  fs.mkdirSync(tableFile(d, KEY), { recursive: true }); // EISDIR
  assert.deepEqual(T.readTable(d, KEY, { now: NOW }), EMPTY);
});

const SCENE3 = table({
  '. · pnpm --filter web exec tsc --noEmit': row({ weight: 1, usualRunMs: 8000, costMedianMs: 11000 }),
  '. · pnpm --filter hub exec tsc --noEmit': row({ weight: 1, usualRunMs: 22000, costMedianMs: 27000 }),
  'apps/web · pnpm vitest run': row({ weight: 4, usualRunMs: 41000, costMedianMs: 96000 }),
  'apps/web · pnpm vitest run <files>': row({ weight: 1, usualRunMs: 9000, costMedianMs: 9000 }),
  [BUILD]: row({ state: 'measuring', judgedAt: null, weight: null }),
  '. · pnpm eslint <files>': row({ state: 'not-heavy', reason: 'under-cost', weight: null, usualRunMs: 4000, costMedianMs: 3000 }),
  '. · pnpm --filter web dev': row({ state: 'not-heavy', reason: 'idles', weight: null, costMedianMs: 40000 }),
  '. · gh pr checks <n> --watch': row({ state: 'not-heavy', reason: 'under-cost', weight: null, usualRunMs: 90000, costMedianMs: 0 }),
  '. · docker compose run web-e2e': row({ state: 'not-heavy', reason: 'under-cost', weight: null, usualRunMs: 180000, costMedianMs: 2000, startsDocker: true }),
});

test('AC17.1: on Scene 3, the Scene 2 call is heavy, weight 4, wait bound 82 s', () => {
  assert.deepEqual(T.lookupCall(SCENE3, cmds('cd apps/web && pnpm vitest run 2>&1 | tail -3')), {
    heavy: true, weight: 4, usualRunMs: 41000, waitBoundMs: 82000, takesLaneItself: false,
    heavyNames: ['apps/web · pnpm vitest run'], measuringNames: [], unknownNames: ['apps/web · tail -<n>'] });
});
test('AC17.2: two heavy commands take the heavier weight and the summed usual run', () => {
  const t = table({ '. · pnpm exec tsc --noEmit': row({ weight: 1, usualRunMs: 8000 }), '. · pnpm vitest run': row({ weight: 4, usualRunMs: 41000 }) });
  const out = T.lookupCall(t, cmds('pnpm exec tsc --noEmit && pnpm vitest run'));
  assert.deepEqual([out.heavy, out.weight, out.usualRunMs, out.waitBoundMs], [true, 4, 49000, 98000]);
  const none = T.lookupCall(table({ '. · pnpm vitest run': row({ weight: 4, usualRunMs: null }) }), cmds('pnpm vitest run'));
  assert.deepEqual([none.usualRunMs, none.waitBoundMs], [null, 20000]);
});
test('AC17.3: a heavy row with takesLaneItself makes the call takesLaneItself; a not-heavy command adds nothing', () => {
  const t = table({ '. · npm test': row({ source: 'declared', weight: 6, takesLaneItself: true, nominatedAt: null }) });
  assert.equal(T.lookupCall(t, cmds('npm test')).takesLaneItself, true);
  assert.deepEqual(T.lookupCall(SCENE3, cmds('pnpm --filter web dev')), {
    heavy: false, weight: null, usualRunMs: null, waitBoundMs: null, takesLaneItself: false, heavyNames: [], measuringNames: [], unknownNames: [] });
});

test('AC25.1: a writer drops a measuring row whose latest activity is more than 7 days old', () => {
  const h = home();
  put(h, table({
    old: row({ state: 'measuring', judgedAt: null, weight: null, nominatedAt: iso(NOW - 8 * DAY) }),
    active: row({ state: 'measuring', judgedAt: null, weight: null, nominatedAt: iso(NOW - 8 * DAY), runs: [{ at: iso(NOW - 2 * DAY), wallMs: 1, cpuMs: 1, withRoom: false, startsDocker: false, workers: null, exitCode: 0 }] }),
  }));
  T.nominate(h, KEY, 'dispatch', ['new'], { now: NOW });
  assert.deepEqual(Object.keys(JSON.parse(disk(h)).rows).sort(), ['active', 'new']);
});
test('AC25.2: heavy, not-heavy and declared rows are never dropped, however old', () => {
  const h = home();
  const old = iso(NOW - 400 * DAY);
  put(h, table({ a: row({ nominatedAt: old, judgedAt: old }), b: row({ state: 'not-heavy', reason: 'under-cost', nominatedAt: old, judgedAt: old }), c: row({ source: 'declared', nominatedAt: null, judgedAt: old }) }));
  T.nominate(h, KEY, 'dispatch', ['new'], { now: NOW });
  assert.deepEqual(Object.keys(JSON.parse(disk(h)).rows).sort(), ['a', 'b', 'c', 'new']);
});

test('AC26.1: nominate replaces an unparseable table, starting from an empty one', () => {
  const h = home();
  put(h, '{');
  T.nominate(h, KEY, 'dispatch', [BUILD], { now: NOW });
  assert.deepEqual(Object.keys(JSON.parse(disk(h)).rows), [BUILD]);
});
test('AC26.2: nominate leaves a table whose v is not 1 untouched and returns null', () => {
  const h = home();
  put(h, '{"v":2,"rows":{}}');
  assert.equal(T.nominate(h, KEY, 'dispatch', [BUILD], { now: NOW }), null);
  assert.equal(disk(h), '{"v":2,"rows":{}}');
});
test('AC26.3: readTable reads an unparseable table and a v-not-1 table as empty', () => {
  for (const text of ['{', '{"v":2,"rows":{"x":{}}}']) {
    const h = home();
    put(h, text);
    assert.deepEqual(T.readTable(h, KEY, { now: NOW }), EMPTY, text);
  }
});

test('readTable, lookupCall and commandsOf start no process', () => {
  const h = home();
  put(h, SCENE3);
  const names = ['spawn', 'spawnSync', 'execFileSync', 'execFile', 'execSync', 'exec', 'fork'];
  const saved = names.map((n) => cp[n]);
  for (const n of names) cp[n] = () => { throw new Error('process started: ' + n); };
  try {
    assert.equal(T.lookupCall(T.readTable(h, KEY, { now: NOW }), cmds('cd apps/web && pnpm vitest run')).weight, 4);
  } finally {
    names.forEach((n, i) => { cp[n] = saved[i]; });
  }
});

// Review Focus 3
test('a v:1 table of the wrong shape never throws on the hook path', () => {
  for (const text of ['{"v":1,"rows":null}', '{"v":1,"rows":[]}', '{"v":1}']) {
    const h = home();
    put(h, text);
    assert.deepEqual(T.readTable(h, KEY, { now: NOW }).rows, {}, text);
  }
  const t = table({ '. · npm test': null, '. · ls': { state: 'heavy' } });
  assert.deepEqual(T.lookupCall(t, cmds('npm test')).unknownNames, ['. · npm test']);
  assert.equal(T.lookupCall(t, cmds('ls')).weight, 1);
});
// Plan review: invalid numbers
test('lookupCall reads a NaN, Infinity or negative weight as 1 and a non-finite usualRunMs as none', () => {
  for (const bad of [NaN, Infinity, -2]) {
    const out = T.lookupCall(table({ '. · npm test': row({ weight: bad, usualRunMs: bad }) }), cmds('npm test'));
    assert.deepEqual([out.heavy, out.weight, out.usualRunMs, out.waitBoundMs], [true, 1, null, 20000], String(bad));
  }
});
// Review Focus 4
test('now that is NaN or null throws a TypeError; a stored date that does not parse is never dropped or read as unknown', () => {
  const h = home();
  for (const now of [NaN, null]) {
    assert.throws(() => T.readTable(h, KEY, { now }), TypeError);
    assert.throws(() => T.nominate(h, KEY, 'dispatch', [BUILD], { now }), TypeError);
  }
  put(h, table({ m: row({ state: 'measuring', judgedAt: null, weight: null, nominatedAt: 'garbage' }), n: row({ state: 'not-heavy', reason: 'under-cost', judgedAt: 'garbage' }) }));
  assert.equal(T.readTable(h, KEY, { now: NOW }).rows.n.state, 'not-heavy');
  T.nominate(h, KEY, 'dispatch', ['new'], { now: NOW });
  assert.deepEqual(Object.keys(JSON.parse(disk(h)).rows).sort(), ['m', 'n', 'new']);
});
// Review Focus 5
test('a writer throws on a table path it cannot read (EISDIR) and leaves it alone', () => {
  const h = home();
  fs.mkdirSync(tableFile(h, KEY), { recursive: true });
  assert.throws(() => T.nominate(h, KEY, 'dispatch', [BUILD], { now: NOW }), { code: 'EISDIR' });
  assert.ok(fs.statSync(tableFile(h, KEY)).isDirectory());
});
test('nominate creates the weights directory 0700 and writes the table 0600 (names can carry secrets)', { skip: process.platform === 'win32' && 'POSIX modes only' }, () => {
  const h = home();
  T.nominate(h, KEY, 'dispatch', [BUILD], { now: NOW });
  assert.equal(fs.statSync(path.dirname(tableFile(h, KEY))).mode & 0o777, 0o700);
  assert.equal(fs.statSync(tableFile(h, KEY)).mode & 0o777, 0o600);
});

test('a measuring row whose runs hold null or a primitive neither throws nor blocks the write, and is dropped when stale', () => {
  for (const runs of [[null], [42]]) {
    const h = home();
    put(h, table({ bad: row({ state: 'measuring', judgedAt: null, weight: null, nominatedAt: iso(NOW - 8 * DAY), runs }) }));
    T.nominate(h, KEY, 'dispatch', ['new'], { now: NOW });
    assert.deepEqual(Object.keys(JSON.parse(disk(h)).rows), ['new']);
  }
});
test('readTable falls back to the key when a v:1 file lacks repositoryKey', () => {
  const h = home();
  put(h, '{"v":1,"rows":{}}');
  assert.equal(T.readTable(h, KEY, { now: NOW }).repositoryKey, KEY);
});

const run = (cpuMs, wallMs, withRoom, over = {}) => ({ at: iso(NOW), wallMs, cpuMs, withRoom, startsDocker: false, ...over });
const learn = (h, name, runs, t0 = NOW) => {
  T.nominate(h, KEY, 'dispatch', [name], { now: t0 });
  let out = null;
  runs.forEach((r, i) => { out = T.recordMeasurement(h, KEY, name, r, { now: t0 + (i + 1) * 1000 }); });
  return out;
};
const three = (cpuMs, wallMs, withRoom) => [1, 2, 3].map(() => run(cpuMs, wallMs, withRoom));

test('AC10.1: three runs of 11 300 cpu-ms over 8 200 wall-ms with room judge heavy, weight 1, usualRunMs 8200', () => {
  const r = learn(home(), BUILD, three(11300, 8200, true));
  assert.deepEqual([r.state, r.weight, r.usualRunMs, r.costMedianMs, r.reason, r.judgedAt], ['heavy', 1, 8200, 11300, null, iso(NOW + 3000)]);
  assert.equal(learn(home(), BUILD, three(11300, 8200, true).slice(0, 2)).state, 'measuring');
});
test('AC10.2: three of 96 000 cpu-ms over 41 000 wall-ms with room judge heavy, weight 2', () => {
  assert.equal(learn(home(), BUILD, three(96000, 41000, true)).weight, 2);
});
test('AC10.3: with only two of the three runs having room it is heavy with weight 1', () => {
  const r = learn(home(), BUILD, [run(96000, 41000, true), run(96000, 41000, true), run(96000, 41000, false)]);
  assert.deepEqual([r.state, r.weight], ['heavy', 1]);
});

test('AC11.1: three runs of 3 000 cpu-ms judge not-heavy, under-cost, judgedAt set', () => {
  const r = learn(home(), BUILD, three(3000, 4000, true));
  assert.deepEqual([r.state, r.reason, r.judgedAt], ['not-heavy', 'under-cost', iso(NOW + 3000)]);
});
test('AC11.2: through the real writers, that row reads as unknown 7 days and one second later, and nominate resets it', () => {
  const h = home();
  learn(h, BUILD, three(3000, 4000, true));
  const later = NOW + 3000 + 7 * DAY + 1000;
  assert.equal(T.readTable(h, KEY, { now: later }).rows[BUILD].state, 'unknown');
  assert.equal(T.nominate(h, KEY, 'dispatch', [BUILD], { now: later })[BUILD].state, 'measuring');
});

test('AC12.1: 40 000 cpu-ms over 300 000 wall-ms with room (0.13 cores) judge not-heavy, idles', () => {
  const r = learn(home(), BUILD, three(40000, 300000, true));
  assert.deepEqual([r.state, r.reason], ['not-heavy', 'idles']);
});
test('AC12.2: the same three with no room judge heavy, weight 1', () => {
  const r = learn(home(), BUILD, three(40000, 300000, false));
  assert.deepEqual([r.state, r.weight, r.reason], ['heavy', 1, null]);
});

test('AC13.1: a heavy row becomes not-heavy, under-cost, at the write that takes its recent median under 5 000', () => {
  const h = home();
  learn(h, BUILD, three(11300, 8200, true));
  let r;
  for (let i = 0; i < 3; i++) r = T.recordMeasurement(h, KEY, BUILD, run(1000, 8200, true), { now: NOW + 10000 + i });
  assert.equal(r.state, 'heavy'); // median (1000 + 11300) / 2 = 6150
  r = T.recordMeasurement(h, KEY, BUILD, run(1000, 8200, true), { now: NOW + 20000 });
  assert.deepEqual([r.state, r.reason, r.judgedAt, r.weight], ['not-heavy', 'under-cost', iso(NOW + 20000), null]);
});
test('table.js exports no writer frame or judgement internals', () => {
  for (const name of ['updateTable', 'recompute', 'median', 'isUnknown']) assert.equal(Object.hasOwn(T, name), false, name);
});
test('a heavy row judged not-heavy, idles, drops its weight', () => {
  const h = home();
  assert.equal(learn(h, BUILD, three(96000, 41000, true)).weight, 2);
  let r;
  for (let i = 0; i < 4; i++) r = T.recordMeasurement(h, KEY, BUILD, run(40000, 300000, true), { now: NOW + 10000 + i });
  assert.deepEqual([r.state, r.reason, r.weight], ['not-heavy', 'idles', null]);
});
test('AC13.2: a cpuMs: null run counts for the usual run time but not for cost or weight', () => {
  const h = home();
  learn(h, BUILD, three(96000, 41000, true));
  const r = T.recordMeasurement(h, KEY, BUILD, run(null, 60000, true), { now: NOW + 9000 });
  assert.deepEqual([r.usualRunMs, r.costMedianMs, r.weight, r.runs.length], [60000, 96000, 2, 4]);
});

test('AC14.1: startsDocker holds while any of the last 20 runs has it', () => {
  const h = home();
  let r = learn(h, BUILD, [run(1000, 1000, true, { startsDocker: true })]);
  assert.equal(r.startsDocker, true);
  for (let i = 0; i < 19; i++) r = T.recordMeasurement(h, KEY, BUILD, run(1000, 1000, true), { now: NOW + 5000 + i });
  assert.equal(r.startsDocker, true);
  r = T.recordMeasurement(h, KEY, BUILD, run(1000, 1000, true), { now: NOW + 6000 });
  assert.deepEqual([r.startsDocker, r.runs.length], [false, 20]);
});

test('AC21.1: a measuring row whose three runs all have cpuMs null stays measuring', () => {
  assert.equal(learn(home(), BUILD, three(null, 5000, true)).state, 'measuring');
});
test('AC21.2: a heavy row whose recent runs all have cpuMs null keeps its state and weight', () => {
  const h = home();
  const nulls = [1, 2, 3].map(() => ({ ...run(null, 41000, true), workers: null, exitCode: 0 }));
  put(h, table({ [BUILD]: row({ weight: 2, usualRunMs: 41000, runs: nulls }) }));
  const r = T.recordMeasurement(h, KEY, BUILD, run(null, 41000, true), { now: NOW + 1000 }); // a later now, so a rewritten judgedAt shows
  assert.deepEqual([r.state, r.weight, r.costMedianMs, r.judgedAt], ['heavy', 2, null, iso(NOW)]);
});

test('AC22.1: an even count takes the mean of the two middle values (4 000, 4 000, 6 000 plus 6 000 is 5 000: stays heavy)', () => {
  const h = home();
  const runs = [4000, 4000, 6000].map((c) => ({ ...run(c, 5000, false), workers: null, exitCode: 0 }));
  put(h, table({ [BUILD]: row({ weight: 1, runs }) }));
  const r = T.recordMeasurement(h, KEY, BUILD, run(6000, 5000, false), { now: NOW });
  assert.deepEqual([r.state, r.costMedianMs], ['heavy', 5000]);
});

test('AC23.1: on a declared or gate row recordMeasurement leaves the file byte-identical and returns null', () => {
  for (const source of ['declared', 'gate']) {
    const h = home();
    put(h, table({ [BUILD]: row({ source, weight: 6, nominatedAt: null }) }));
    const before = disk(h);
    assert.equal(T.recordMeasurement(h, KEY, BUILD, run(1000, 1000, true), { now: NOW }), null);
    assert.equal(disk(h), before);
  }
});
test('AC23.2: on a not-heavy row inside its 7 days it appends and recomputes, keeping state, reason and judgedAt', () => {
  const h = home();
  learn(h, BUILD, three(3000, 4000, true));
  const r = T.recordMeasurement(h, KEY, BUILD, run(3000, 90000, true, { startsDocker: true }), { now: NOW + DAY });
  assert.deepEqual([r.state, r.reason, r.judgedAt, r.runs.length, r.usualRunMs, r.costMedianMs, r.startsDocker],
    ['not-heavy', 'under-cost', iso(NOW + 3000), 4, 90000, 3000, true]);
});
test('AC23.3: for a name the table does not hold it writes nothing and returns null', () => {
  const h = home();
  assert.equal(T.recordMeasurement(h, KEY, BUILD, run(1000, 1000, true), { now: NOW }), null);
  assert.equal(fs.existsSync(tableFile(h, KEY)), false);
  T.nominate(h, KEY, 'dispatch', ['other'], { now: NOW });
  const before = disk(h);
  assert.equal(T.recordMeasurement(h, KEY, BUILD, run(1000, 1000, true), { now: NOW }), null);
  assert.equal(disk(h), before);
});
// Plan review: invalid numbers
test('a NaN, Infinity or negative cpuMs is stored as null and judged as no reading; a non-finite or negative wallMs throws', () => {
  for (const bad of [NaN, Infinity, -1]) {
    const h = home();
    T.nominate(h, KEY, 'dispatch', [BUILD], { now: NOW });
    let r;
    for (let i = 0; i < 3; i++) r = T.recordMeasurement(h, KEY, BUILD, run(bad, 8200, true), { now: NOW + i });
    assert.deepEqual([r.state, r.costMedianMs, r.runs.map((x) => x.cpuMs)], ['measuring', null, [null, null, null]], String(bad));
    assert.throws(() => T.recordMeasurement(h, KEY, BUILD, run(1000, bad, true), { now: NOW + 9 }), TypeError, String(bad));
  }
  assert.throws(() => T.recordMeasurement(home(), KEY, BUILD, run(1000, undefined, true), { now: NOW }), TypeError);
});
test('a stored null or primitive run is dropped on the next measurement, on a measuring and on a heavy row', () => {
  for (const state of ['measuring', 'heavy']) {
    const h = home();
    put(h, table({ [BUILD]: row({ state, runs: [null, 5] }) }));
    const r = T.recordMeasurement(h, KEY, BUILD, run(11300, 8200, true), { now: NOW });
    assert.deepEqual([r.runs.length, r.usualRunMs, r.costMedianMs], [1, 8200, 11300], state);
  }
});
test('a missing or unparseable run.at is stored as now', () => {
  for (const at of [undefined, 'not a date']) {
    const h = home();
    T.nominate(h, KEY, 'dispatch', [BUILD], { now: NOW });
    assert.equal(T.recordMeasurement(h, KEY, BUILD, run(1000, 1000, true, { at }), { now: NOW + 5 }).runs[0].at, iso(NOW + 5), String(at));
  }
});

const TABLE_JS = path.resolve(__dirname, '../../../plugin/bin/lib/lane/table.js');
const TEST = '. · npm test';
const declared = (over = {}) => ({ source: 'declared', workers: 6, wallMs: 30000, cpuMs: 90000, exitCode: 0, takesLaneItself: true, ...over });

test('AC15.1: writeDeclared makes a heavy row from its first call with weight 6 and takesLaneItself', () => {
  const r = T.writeDeclared(home(), KEY, 'dispatch', TEST, declared(), { now: NOW });
  assert.deepEqual([r.state, r.source, r.weight, r.takesLaneItself, r.reason, r.nominatedAt, r.judgedAt, r.usualRunMs, r.costMedianMs],
    ['heavy', 'declared', 6, true, null, null, iso(NOW), 30000, 90000]);
  assert.deepEqual(r.runs, [{ at: iso(NOW), wallMs: 30000, cpuMs: 90000, withRoom: false, startsDocker: false, workers: 6, exitCode: 0 }]);
});
test('AC15.2: a later call with workers 4 sets weight 4', () => {
  const h = home();
  T.writeDeclared(h, KEY, 'dispatch', TEST, declared(), { now: NOW });
  const r = T.writeDeclared(h, KEY, 'dispatch', TEST, declared({ workers: 4 }), { now: NOW + 1000 });
  assert.deepEqual([r.weight, r.judgedAt, r.runs.length], [4, iso(NOW), 2]);
});
test('AC15.3: source gate works the same way with the weight the gate passes', () => {
  const r = T.writeDeclared(home(), KEY, 'dispatch', '. · npm run gate', declared({ source: 'gate', workers: 3, takesLaneItself: false }), { now: NOW });
  assert.deepEqual([r.state, r.source, r.weight, r.takesLaneItself], ['heavy', 'gate', 3, false]);
});
test('AC24.1: writeDeclared turns a learned row into a heavy row of the given source, keeping its runs', () => {
  const h = home();
  learn(h, TEST, three(3000, 4000, true));
  const r = T.writeDeclared(h, KEY, 'dispatch', TEST, declared(), { now: NOW + DAY });
  assert.deepEqual([r.state, r.source, r.reason, r.weight, r.runs.length, r.judgedAt], ['heavy', 'declared', null, 6, 4, iso(NOW + DAY)]);
});
test('AC24.2: a later writeDeclared with the other source sets that source', () => {
  const h = home();
  T.writeDeclared(h, KEY, 'dispatch', TEST, declared(), { now: NOW });
  assert.equal(T.writeDeclared(h, KEY, 'dispatch', TEST, declared({ source: 'gate' }), { now: NOW + 1 }).source, 'gate');
});
test('AC24.3: a run with a non-zero exitCode counts in usualRunMs and costMedianMs', () => {
  const h = home();
  T.writeDeclared(h, KEY, 'dispatch', TEST, declared({ wallMs: 1000, cpuMs: 1000 }), { now: NOW });
  const r = T.writeDeclared(h, KEY, 'dispatch', TEST, declared({ wallMs: 9000, cpuMs: 9000, exitCode: 1 }), { now: NOW + 1 });
  assert.deepEqual([r.usualRunMs, r.costMedianMs], [9000, 5000]);
});

test('AC26.1: every writer that changes a row replaces an unparseable table, starting from an empty one; one that changes none leaves it byte-identical', () => {
  const h = home();
  put(h, '{');
  assert.equal(T.recordMeasurement(h, KEY, BUILD, run(1, 1, true), { now: NOW }), null);
  assert.equal(disk(h), '{');
  put(h, '{');
  T.writeDeclared(h, KEY, 'dispatch', TEST, declared(), { now: NOW });
  assert.deepEqual(Object.keys(JSON.parse(disk(h)).rows), [TEST]);
});
test('AC26.2: every writer leaves a table whose v is not 1 untouched and returns null', () => {
  const h = home();
  put(h, '{"v":2,"rows":{}}');
  assert.equal(T.recordMeasurement(h, KEY, BUILD, run(1, 1, true), { now: NOW }), null);
  assert.equal(T.writeDeclared(h, KEY, 'dispatch', TEST, declared(), { now: NOW }), null);
  assert.equal(disk(h), '{"v":2,"rows":{}}');
});
test('writeDeclared throws TypeError for workers that is not an integer of at least 1 and for a wallMs that is not a count', () => {
  for (const workers of [0, -1, 1.5, NaN, Infinity, undefined]) {
    assert.throws(() => T.writeDeclared(home(), KEY, 'dispatch', TEST, declared({ workers }), { now: NOW }), TypeError, String(workers));
  }
  for (const wallMs of [NaN, -1, Infinity]) {
    assert.throws(() => T.writeDeclared(home(), KEY, 'dispatch', TEST, declared({ wallMs }), { now: NOW }), TypeError, String(wallMs));
  }
  const r = T.writeDeclared(home(), KEY, 'dispatch', TEST, declared({ cpuMs: NaN }), { now: NOW });
  assert.equal(r.runs[0].cpuMs, null);
});

test("AC16.1: a second writer attempted between the first writer's read and its write is refused with LOCK_TIMEOUT", () => {
  const h = home();
  T.nominate(h, KEY, 'dispatch', [BUILD], { now: NOW });
  let inner = null;
  // The writers take no reader option, so the seam wraps fs.readFileSync for the first table read only.
  const realRead = fs.readFileSync;
  let fired = false;
  fs.readFileSync = function seam(file, ...rest) {
    const text = realRead.call(fs, file, ...rest);
    if (!fired && file === tableFile(h, KEY)) {
      fired = true;
      try { T.recordMeasurement(h, KEY, BUILD, run(2, 2, true), { now: NOW + 2, waitMs: 0 }); } catch (err) { inner = err; }
    }
    return text;
  };
  let first;
  try { first = T.recordMeasurement(h, KEY, BUILD, run(1, 1, true), { now: NOW + 1 }); } finally { fs.readFileSync = realRead; }
  assert.ok(fired, 'the seam saw the table read');
  assert.equal(inner && inner.code, 'LOCK_TIMEOUT');
  assert.equal(first.runs.length, 1);
  assert.equal(JSON.parse(disk(h)).rows[BUILD].runs.length, 1);
  assert.equal(T.recordMeasurement(h, KEY, BUILD, run(2, 2, true), { now: NOW + 2 }).runs.length, 2);
});

const child = (args, script) => new Promise((resolve, reject) => {
  const c = cp.spawn(process.execPath, ['-e', script, ...args], { windowsHide: true, timeout: 60000, killSignal: 'SIGKILL' });
  let out = '';
  let err = '';
  c.stdout.on('data', (b) => { out += b; });
  c.stderr.on('data', (b) => { err += b; });
  c.on('error', reject);
  c.on('close', (code) => (code === 0 ? resolve(out) : reject(new Error('child exit ' + code + ': ' + err))));
});
const WRITER = 'const T=require(process.argv[1]);const [h,k,n,t,goAt]=process.argv.slice(2);while(Date.now()<Number(goAt)){}'
  + 'const now=Number(t);T.recordMeasurement(h,k,n,{at:new Date(now).toISOString(),wallMs:1000,cpuMs:1000,withRoom:false,startsDocker:false},{now,waitMs:30000});';
const READER = 'const fs=require("fs");let reads=0,failures=0;'
  + 'while(!fs.existsSync(process.argv[2])){try{JSON.parse(fs.readFileSync(process.argv[1],"utf8"));reads++;}catch(e){failures++;}}'
  + 'process.stdout.write(JSON.stringify({reads,failures}));';

test('AC16.1: 10 child processes each recording once on the same row leave exactly 10 runs; AC27.1: a reader parsing in a loop never fails', async () => {
  const h = home();
  T.nominate(h, KEY, 'dispatch', [BUILD], { now: NOW });
  const stop = path.join(h, 'stop');
  const reader = child([tableFile(h, KEY), stop], READER);
  const goAt = String(Date.now() + 1500);
  try {
    await Promise.all(Array.from({ length: 10 }, (_, i) => child([TABLE_JS, h, KEY, BUILD, String(NOW + i + 1), goAt], WRITER)));
  } finally {
    fs.writeFileSync(stop, ''); // a failed writer still stops the reader instead of leaving it to its kill timeout
  }
  const seen = JSON.parse(await reader);
  const runs = JSON.parse(disk(h)).rows[BUILD].runs;
  assert.equal(runs.length, 10);
  assert.equal(new Set(runs.map((r) => r.at)).size, 10);
  assert.equal(seen.failures, 0);
  assert.ok(seen.reads > 0);
});

test('writeDeclared throws TypeError for a source that is not declared or gate', () => {
  for (const source of [undefined, 'declard', 'learned']) {
    assert.throws(() => T.writeDeclared(home(), KEY, 'dispatch', TEST, declared({ source }), { now: NOW }), TypeError, String(source));
  }
});
test('writeDeclared stores exitCode as an integer or null and takesLaneItself as a boolean', () => {
  const r = T.writeDeclared(home(), KEY, 'dispatch', TEST, declared({ exitCode: '1', takesLaneItself: 'yes' }), { now: NOW });
  assert.deepEqual([r.runs[0].exitCode, r.takesLaneItself], [null, false]);
  assert.equal(T.writeDeclared(home(), KEY, 'dispatch', TEST, declared({ exitCode: 2 }), { now: NOW }).runs[0].exitCode, 2);
});
test('writeDeclared on a learned row that is already heavy keeps judgedAt', () => {
  const h = home();
  const learned = learn(h, TEST, three(6000, 4000, false));
  assert.equal(learned.state, 'heavy');
  const r = T.writeDeclared(h, KEY, 'dispatch', TEST, declared(), { now: NOW + DAY });
  assert.deepEqual([r.state, r.source, r.judgedAt], ['heavy', 'declared', learned.judgedAt]);
});
