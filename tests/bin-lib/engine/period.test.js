'use strict';
// The measured period's state and its three files (#6395).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const ROOT = path.join(__dirname, '..', '..', '..');
const LIB = path.join(ROOT, 'plugin', 'bin', 'lib');
const period = require(path.join(LIB, 'engine', 'period'));
const report = require(path.join(LIB, 'engine', 'report'));
const { loadProcess } = require(path.join(LIB, 'engine', 'shapes'));

const dirs = [];
test.after(() => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });
const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'engine-period-')); dirs.push(d); return d; };
const proc = loadProcess();
const T0 = Date.parse('2026-12-01T10:00:00.000Z');
const MIN = 60000;
const DAY = report.DAY_MS;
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
const read = (list) => report.readEvents(text(list), { process: proc }).events;
const planned = (item, ms, mode = 'loop') => ev('planned', { item, mode, at: iso(T0 + ms) });
const land = (item, ms) => ev('finished', { item, at: iso(T0 + ms) });
const EMPTY = { v: 1, answers: [], phase: 0 };

test('periodState: zero loop items — the period never ends', () => {
  const s = period.periodState([], EMPTY, T0 + 400 * DAY);
  assert.strictEqual(s.period, null);
  assert.strictEqual(s.ended, false);
  assert.strictEqual(s.since, null);
  assert.deepStrictEqual(s.inPeriod, []);
  assert.deepStrictEqual(s.inFlight, []);
});

test('periodState: twenty items and four weeks fire together — one end', () => {
  const list = [];
  for (let i = 1; i <= 19; i++) list.push(planned(i, (i - 1) * DAY), land(i, (i - 1) * DAY + MIN));
  list.push(planned(20, 28 * DAY), land(20, 28 * DAY + MIN));
  const s = period.periodState(read(list), EMPTY, T0 + 28 * DAY);
  assert.strictEqual(s.ended, true);
  assert.strictEqual(s.period.end, iso(T0 + 28 * DAY));
  const merged = period.mergedInPeriod(s);
  const keys = merged.map((m) => `${m.repo}#${m.item}`);
  assert.strictEqual(new Set(keys).size, keys.length, 'each item once');
  assert.deepStrictEqual(keys, s.inPeriod.map((f) => f.key));
});

test('periodState: 19 loop items on day 27 — not ended', () => {
  const list = [];
  for (let i = 1; i <= 19; i++) list.push(planned(i, i * 60 * MIN));
  const s = period.periodState(read(list), EMPTY, T0 + 27 * DAY);
  assert.strictEqual(s.inPeriod.length, 19);
  assert.strictEqual(s.ended, false);
});

test('periodState: named items never count toward the twenty', () => {
  const list = [];
  for (let i = 1; i <= 19; i++) list.push(planned(i, i * MIN));
  for (let i = 100; i < 105; i++) list.push(planned(i, i * MIN, 'named'));
  const s = period.periodState(read(list), EMPTY, T0 + DAY);
  assert.strictEqual(s.inPeriod.length, 19);
  assert.strictEqual(s.ended, false);
});

test('periodState: an in-flight item is listed; a held one is not', () => {
  const list = [
    planned(1, 0), planned(2, MIN), planned(3, 2 * MIN), planned(4, 3 * MIN), planned(5, 4 * MIN), planned(6, 5 * MIN),
    ev('held', { item: 2, at: iso(T0 + 10 * MIN) }),
    land(3, 11 * MIN),
    ev('stopped', { item: 4, at: iso(T0 + 12 * MIN) }),
    ev('decided', { item: 5, decision: 'take-out', at: iso(T0 + 13 * MIN) }),
    ev('held', { item: 6, at: iso(T0 + 14 * MIN) }),
    ev('decided', { item: 6, at: iso(T0 + 15 * MIN) }),
  ];
  const s = period.periodState(read(list), EMPTY, T0 + DAY);
  assert.deepStrictEqual(s.inFlight, ['o/r#1', 'o/r#6']);
});

test('periodState: another answer starts a new period at the next loop item after it', () => {
  const list = [];
  for (let i = 1; i <= 20; i++) list.push(planned(i, i * MIN), land(i, i * MIN + 30000));
  const answerAt = T0 + DAY;
  for (let i = 21; i <= 23; i++) list.push(planned(i, DAY + i * MIN));
  const doc = { v: 1, phase: 0, answers: [
    { answer: 'another', at: iso(answerAt - 60 * MIN), carriedOut: true, change: '#1' },
    { answer: 'another', at: iso(answerAt), carriedOut: true, change: '#2' },
  ] };
  const s = period.periodState(read(list), doc, answerAt + 60 * MIN);
  assert.strictEqual(s.since, iso(answerAt));
  assert.strictEqual(s.period.start, iso(T0 + DAY + 21 * MIN));
  assert.deepStrictEqual(s.inPeriod.map((f) => f.number), [21, 22, 23]);
  assert.strictEqual(s.ended, false);
  const before = period.periodState(read(list), EMPTY, answerAt + 60 * MIN);
  assert.strictEqual(before.ended, true, 'without the answer the first twenty end the period');
});

test('mergedInPeriod: merge order, not taken order, first twenty', () => {
  const list = [];
  const landOrder = [7, 3, 22, 15, 1, 20, 9, 12, 2, 18, 5, 21, 11, 4, 16, 8, 19, 13, 6, 17, 10, 14];
  for (let i = 1; i <= 22; i++) list.push(planned(i, i * MIN));
  landOrder.forEach((item, k) => list.push(land(item, 60 * MIN + k * MIN)));
  const s = period.periodState(read(list), EMPTY, T0 + DAY);
  const merged = period.mergedInPeriod(s);
  assert.strictEqual(merged.length, report.PERIOD_ITEMS);
  assert.deepStrictEqual(merged.map((m) => m.item), landOrder.filter((x) => x <= 20));
  const times = merged.map((m) => Date.parse(m.landAt));
  assert.deepStrictEqual(times, [...times].sort((a, b) => a - b));
  for (const m of merged) assert.strictEqual(m.repo, 'o/r');
});

const verdict = (item, over = {}) => ({
  repo: 'o/r', item, pr: item + 100, wouldSendToHuman: true, reason: 'touches a guarded file', at: iso(T0), ...over,
});

test('appendVerdicts: appends, never overwrites', () => {
  const dir = tmp();
  assert.strictEqual(period.readVerdicts(dir), null);
  period.appendVerdicts(dir, [verdict(1)]);
  const first = JSON.stringify(period.readVerdicts(dir).entries[0]);
  period.appendVerdicts(dir, [verdict(2, { wouldSendToHuman: null, pr: null })]);
  const doc = period.readVerdicts(dir);
  assert.strictEqual(doc.v, 1);
  assert.deepStrictEqual(doc.entries.map((e) => e.item), [1, 2]);
  assert.strictEqual(JSON.stringify(doc.entries[0]), first);
  assert.throws(() => period.appendVerdicts(dir, [verdict(3, { wouldSendToHuman: 'yes' })]), /not valid/);
  assert.deepStrictEqual(period.readVerdicts(dir).entries.map((e) => e.item), [1, 2], 'a refused append writes nothing');
});

test('validatePeriod: refuses an unknown answer, a phase outside 0..2, a non-boolean carriedOut', () => {
  assert.deepStrictEqual(period.validatePeriod(EMPTY), { ok: true, errors: [] });
  const good = { answer: 'keep', at: iso(T0), carriedOut: false };
  assert.strictEqual(period.validatePeriod({ ...EMPTY, answers: [good], phase: 2, phase2Record: 7,
    phase1: { record: 6, pr: 9, url: 'https://github.com/o/r/pull/9', mergeCommit: null, release: null, sessionAt: null } }).ok, true);
  assert.strictEqual(period.validatePeriod({ ...EMPTY, phase1: null }).ok, true);
  const bad = period.validatePeriod({ v: 1, phase: 3, answers: [{ ...good, answer: 'maybe' }, { ...good, carriedOut: 'yes' }] });
  assert.strictEqual(bad.ok, false);
  assert.strictEqual(bad.errors.length, 3, bad.errors.join(' | '));
  assert.ok(bad.errors.some((e) => /answers\[0\]\.answer/.test(e)));
  assert.ok(bad.errors.some((e) => /answers\[1\]\.carriedOut/.test(e)));
  assert.ok(bad.errors.some((e) => /phase/.test(e)));
  for (const p1 of [{ pr: 'x', url: 'u' }, { pr: 9, url: 'u', mergeCommit: 5 }]) {
    assert.strictEqual(period.validatePeriod({ ...EMPTY, phase1: p1 }).ok, false, JSON.stringify(p1));
  }
});

test('validateVerdicts: wouldSendToHuman must be boolean or null; pr a number or null', () => {
  const ok = { v: 1, entries: [verdict(1), verdict(2, { pr: null, wouldSendToHuman: null }), verdict(3, { wouldSendToHuman: false })] };
  assert.deepStrictEqual(period.validateVerdicts(ok), { ok: true, errors: [] });
  const bad = period.validateVerdicts({ v: 1, entries: [verdict(1, { wouldSendToHuman: 'yes' }), verdict(2, { pr: '5' })] });
  assert.strictEqual(bad.errors.length, 2, bad.errors.join(' | '));
  assert.ok(/entries\[0\]\.wouldSendToHuman/.test(bad.errors[0]));
  assert.ok(/entries\[1\]\.pr/.test(bad.errors[1]));
});

test('comparison: written, read back, and validated', () => {
  const dir = tmp();
  assert.strictEqual(period.readComparison(dir), null);
  const doc = { v: 1, at: iso(T0), repositories: [{ repo: 'o/r', driverAdmits: [1, 2], engineWouldNotTake: [2] }] };
  period.writeComparison(dir, doc);
  assert.deepStrictEqual(period.readComparison(dir), doc);
  assert.throws(() => period.writeComparison(dir, { ...doc, repositories: [{ repo: 'o/r', driverAdmits: ['1'], engineWouldNotTake: [] }] }), /not valid/);
  assert.strictEqual(period.validateComparison({ v: 1, at: 'yesterday', repositories: [] }).ok, false);
});

test('readPeriod: missing file gives the empty doc; a link is refused', () => {
  const dir = tmp();
  assert.deepStrictEqual(period.readPeriod(dir), EMPTY);
  const doc = { v: 1, phase: 1, answers: [{ answer: 'keep', at: iso(T0), carriedOut: true }] };
  period.writePeriod(dir, doc);
  assert.deepStrictEqual(period.readPeriod(dir), doc);
  assert.throws(() => period.writePeriod(dir, { ...doc, phase: 5 }), /period\.json is not valid/);
  fs.writeFileSync(path.join(dir, period.PERIOD_FILE), '{"v":1,"answers":[],"phase":9}');
  assert.throws(() => period.readPeriod(dir), /period\.json is not valid: /);
  const linked = tmp();
  fs.symlinkSync(path.join(dir, period.PERIOD_FILE), path.join(linked, period.PERIOD_FILE));
  assert.throws(() => period.readPeriod(linked), (err) => err.code === 'ENGINE_FILE_IS_LINK');
});

test('report.itemFacts without since is unchanged', () => {
  const list = [planned(1, 0), planned(2, MIN, 'named'), planned(3, 2 * MIN), planned(4, 3 * MIN), land(3, 4 * MIN)];
  const events = read(list);
  const plain = report.itemFacts(events);
  const empty = report.itemFacts(events, {});
  assert.deepStrictEqual(empty.loop.map((f) => f.key), plain.loop.map((f) => f.key));
  assert.deepStrictEqual(empty.period, plain.period);
  assert.deepStrictEqual(plain.loop.map((f) => f.number), [1, 3, 4]);
  const since = report.itemFacts(events, { since: iso(T0 + 2 * MIN) });
  assert.deepStrictEqual(since.loop.map((f) => f.number), [3, 4]);
  assert.deepStrictEqual(since.named.map((f) => f.number), [2], 'named items keep their meaning');
  assert.strictEqual(since.items.size, plain.items.size);
  assert.strictEqual(since.period.start, iso(T0 + 2 * MIN));
});
