'use strict';
// The engine report's event reader and item states (#6394).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const ROOT = path.join(__dirname, '..', '..', '..');
const LIB = path.join(ROOT, 'plugin', 'bin', 'lib');
const report = require(path.join(LIB, 'engine', 'report'));
const events = require(path.join(LIB, 'engine', 'events'));
const { loadProcess } = require(path.join(LIB, 'engine', 'shapes'));

const dirs = [];
test.after(() => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });
const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'engine-report-')); dirs.push(d); return d; };
const proc = loadProcess();
const T0 = Date.parse('2026-12-01T10:00:00.000Z');
const MIN = 60000;
const iso = (ms) => new Date(ms).toISOString();

let n = 0;
const KIND_FIELDS = {
  planned: { process: 'build-an-item@1', route: 'small', stations: ['schedule', 'build'], card: 'c1', models: {}, mode: 'loop' },
  held: { station: 'merge', text: 'held' },
  decided: { station: 'merge', decision: 'merge', by: 'maintainer' },
  stopped: {},
  finished: { station: 'merge', step: 'land', try: 1, outcome: 'passed' },
};
const ev = (kind, fields = {}) => ({
  v: 2, key: `k${++n}`, at: iso(T0), repo: 'o/r', item: 1, order: null, account: 'a1', kind, ...KIND_FIELDS[kind], ...fields,
});
const text = (list) => list.map((e) => JSON.stringify(e)).join('\n') + '\n';
const read = (list) => report.readEvents(text(list), { process: proc });
const facts = (list) => report.itemFacts(read(list).events);
const planned = (item, minutes, mode = 'loop') => ev('planned', { item, mode, at: iso(T0 + minutes * MIN) });

test('AC7.1: a malformed line is counted and named', () => {
  const bad = { ...ev('finished'), outcome: undefined };
  const out = report.readEvents(`${JSON.stringify(ev('planned'))}\nnot json\n${JSON.stringify(bad)}\n`, { process: proc });
  assert.strictEqual(out.malformed.length, 2);
  assert.deepStrictEqual(out.malformed.map((m) => m.line), [2, 3]);
  for (const m of out.malformed) assert.strictEqual(typeof m.error, 'string');
  assert.strictEqual(out.events.length, 1);
  assert.strictEqual(out.read, 3);
});

test('a non-object line is malformed, and a known kind that fails validation is not unknown', () => {
  const noOutcome = { ...ev('finished'), outcome: undefined };
  const out = report.readEvents(`42\nnull\n${JSON.stringify(noOutcome)}\n`, { process: proc });
  assert.strictEqual(out.malformed.length, 3);
  assert.deepStrictEqual(out.unknown, []);
});

test('an object with no string kind is malformed, not unknown', () => {
  const noKind = { ...ev('planned'), kind: undefined };
  const numKind = { ...ev('planned'), kind: 5 };
  const out = report.readEvents(`${JSON.stringify(noKind)}\n${JSON.stringify(numKind)}\n`, { process: proc });
  assert.strictEqual(out.malformed.length, 2);
  assert.deepStrictEqual(out.unknown, []);
});

test('an at that is not a date is malformed and cannot crash itemFacts', () => {
  const out = read([ev('planned', { at: 'not-a-date' }), planned(2, 0)]);
  assert.strictEqual(out.malformed.length, 1);
  assert.match(out.malformed[0].error, /at/);
  assert.strictEqual(out.events.length, 1);
  assert.doesNotThrow(() => report.itemFacts(out.events));
});

test('a merge hold stays held when a later accept hold follows without a decision', () => {
  const f = facts([planned(1, 0), ev('held', { at: iso(T0 + MIN) }), ev('held', { station: 'accept', at: iso(T0 + 2 * MIN) })]);
  const it = f.items.get('o/r#1');
  assert.strictEqual(it.heldNow, true);
  assert.strictEqual(it.waitingAccept, true);
});

test('the 20th and 21st loop items planned in the same millisecond: the 20th stays in the period', () => {
  const list = [];
  for (let i = 0; i < 19; i++) list.push(planned(i + 1, i));
  list.push(planned(20, 19), planned(21, 19));
  const f = facts(list);
  assert.strictEqual(f.loop[19].inPeriod, true);
  assert.strictEqual(f.loop[20].inPeriod, false);
});

test('an unknown kind is counted and named apart', () => {
  const out = report.readEvents(`${JSON.stringify({ ...ev('planned'), kind: 'nudged' })}\n`, { process: proc });
  assert.deepStrictEqual(out.unknown, [{ line: 1, kind: 'nudged' }]);
  assert.deepStrictEqual(out.malformed, []);
  assert.deepStrictEqual(out.events, []);
});

test('events are put in time order', () => {
  const newer = ev('planned', { item: 2, at: iso(T0 + MIN) });
  const older = ev('planned', { item: 1, at: iso(T0) });
  const out = read([newer, older]);
  assert.deepStrictEqual(out.events.map((e) => e.item), [1, 2]);
  assert.deepStrictEqual(out.events.map((e) => e.line), [2, 1]);
});

test('real writer: events written by appendEvent read back valid', () => {
  const dir = tmp();
  const now = () => new Date(T0);
  events.appendEvent({ dir, event: { repo: 'o/r', item: 5, kind: 'started', station: 'build', step: 'implement', try: 1, due: iso(T0 + MIN) }, now, account: 'a1' });
  events.appendEvent({ dir, event: { repo: 'o/r', item: 5, kind: 'stopped' }, now: () => new Date(T0 + MIN), account: 'a1' });
  const out = report.readEvents(fs.readFileSync(path.join(dir, 'events.jsonl'), 'utf8'), { process: proc });
  assert.deepStrictEqual(out.malformed, []);
  assert.strictEqual(out.events.length, 2);
  assert.strictEqual(report.itemFacts(out.events).now, iso(T0 + MIN));
});

test('CRLF reads as LF', () => {
  const lf = fs.readFileSync(path.join(ROOT, 'plugin', 'engine', 'examples', 'events.jsonl'), 'utf8');
  const a = report.readEvents(lf, { process: proc });
  const b = report.readEvents(lf.replace(/\n/g, '\r\n'), { process: proc });
  assert.ok(a.events.length > 0);
  assert.deepStrictEqual(b.events.map((e) => e.key), a.events.map((e) => e.key));
  assert.deepStrictEqual(b.malformed, a.malformed);
});

test('the period counts from the first loop item and named items are apart', () => {
  const f = facts([planned(10, 0, 'named'), planned(1, 5), planned(2, 6), planned(3, 7)]);
  assert.strictEqual(f.period.start, iso(T0 + 5 * MIN));
  assert.strictEqual(f.loop.length, 3);
  assert.strictEqual(f.named.length, 1);
  assert.strictEqual(f.named[0].mode, 'named');
  assert.strictEqual(f.named[0].inPeriod, false);
  assert.strictEqual(f.now, iso(T0 + 7 * MIN));
});

test('the period ends at the 21st loop item', () => {
  const list = [];
  for (let i = 0; i < 21; i++) list.push(planned(i + 1, i));
  const f = facts(list);
  assert.strictEqual(f.loop.length, 21);
  assert.strictEqual(f.loop.filter((x) => x.inPeriod).length, report.PERIOD_ITEMS);
  assert.strictEqual(f.loop[20].inPeriod, false);
  assert.ok(f.loop.slice(0, 20).every((x) => x.inPeriod));
  assert.strictEqual(f.period.end, iso(T0 + 20 * MIN));
});

test('the period ends at 28 days', () => {
  const f = facts([planned(1, 0), planned(2, 29 * 24 * 60)]);
  assert.strictEqual(f.period.end, iso(T0 + report.PERIOD_DAYS * report.DAY_MS));
  assert.strictEqual(f.loop[0].inPeriod, true);
  assert.strictEqual(f.loop[1].inPeriod, false);
});

test('item states follow the spec\'s words', () => {
  const list = [
    planned(1, 0), planned(2, 0), planned(3, 0), planned(4, 0), planned(5, 0), planned(6, 0), planned(7, 0),
    ev('finished', { item: 1, at: iso(T0 + MIN) }),
    ev('held', { item: 2, at: iso(T0 + MIN) }),
    ev('held', { item: 3, at: iso(T0 + MIN) }), ev('decided', { item: 3, at: iso(T0 + 2 * MIN) }),
    ev('held', { item: 4, station: 'accept', at: iso(T0 + MIN) }),
    ev('stopped', { item: 5, at: iso(T0 + MIN) }), ev('decided', { item: 5, decision: 'stop', at: iso(T0 + 2 * MIN) }),
    ev('decided', { item: 6, decision: 'take-out', at: iso(T0 + MIN) }),
    ev('finished', { item: 7, station: 'build', step: 'implement', at: iso(T0 + MIN) }),
  ];
  const it = facts(list).items;
  const get = (i) => it.get(`o/r#${i}`);
  assert.strictEqual(get(1).merged, true);
  assert.strictEqual(get(7).merged, false);
  assert.strictEqual(get(2).heldNow, true);
  assert.strictEqual(get(3).heldNow, false);
  assert.strictEqual(get(4).waitingAccept, true);
  assert.strictEqual(get(4).heldNow, false);
  assert.strictEqual(get(5).stopped, true);
  assert.strictEqual(get(6).takenOut, true);
  assert.strictEqual(get(6).stopped, false);
  assert.strictEqual(get(2).repo, 'o/r');
  assert.strictEqual(get(2).number, 2);
});

test('held then decided is judged in time order, not file order', () => {
  const decided = ev('decided', { at: iso(T0 + 2 * MIN) });
  const held = ev('held', { at: iso(T0 + MIN) });
  const f = facts([planned(1, 0), decided, held]);
  assert.strictEqual(f.items.get('o/r#1').heldNow, false);
});

test('an item with no planned event is not taken but keeps its events', () => {
  const f = facts([ev('held', { item: 9 })]);
  assert.strictEqual(f.loop.length + f.named.length, 0);
  assert.strictEqual(f.items.get('o/r#9').takenAt, null);
  assert.strictEqual(f.items.get('o/r#9').events.length, 1);
});

test('no loop item yet', () => {
  const f = facts([planned(10, 0, 'named')]);
  assert.strictEqual(f.period, null);
  assert.deepStrictEqual(f.loop, []);
  assert.strictEqual(f.named.length, 1);
  assert.strictEqual(report.itemFacts(read([]).events).now, null);
  assert.strictEqual(report.itemFacts([]).now, null);
});
