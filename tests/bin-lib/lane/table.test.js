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
