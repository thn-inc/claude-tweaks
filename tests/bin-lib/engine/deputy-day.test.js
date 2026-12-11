'use strict';
// The deputy's day count and its two warnings (#6815).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const ROOT = path.join(__dirname, '..', '..', '..');
const LIB = path.join(ROOT, 'plugin', 'bin', 'lib', 'engine');
const deputy = require(path.join(LIB, 'deputy'));
const shapes = require(path.join(LIB, 'shapes'));
const day = require(path.join(LIB, 'deputy-day'));
const WEIGHTS = JSON.parse(fs.readFileSync(path.join(ROOT, 'plugin', 'engine', 'examples', 'weights.json'), 'utf8'));

const dirs = [];
test.after(() => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });
const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'deputy-day-')); dirs.push(d); return d; };

const M = 1e6;
// A worker block of `points` weekly points: sonnet output weighs 0.8 per million tokens.
const worker = (points) => ({ model: 'sonnet', effort: 'medium', turns: 1, firstTurn: 10, rewritten: 0, tokens: { input: 0, output: Math.round((points / 0.8) * M), cacheWrite: 0, cacheRead: 0 } });
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} is not ${b}`);
const ident = (s) => s;

let n = 0;
const base = (item, at) => ({ v: 2, key: `k${String(++n).padStart(15, '0')}`, at, repo: 'o/r', item, order: null, account: 'a1' });
const check = (e) => { const r = shapes.validateEvent(e); assert.deepStrictEqual(r.errors, [], JSON.stringify(e)); return e; };
// The deputy's answer, written by the real answerEvent.
const answered = (item, at, { hold = 'ceiling', answer = 'change', failing = [], points = 0 } = {}) => check({
  ...base(item, at),
  ...deputy.answerEvent({ repo: 'o/r', item, station: 'build', step: 'implement' }, { answer, hold, note: 'n', why: 'w', quotes: ['q'], points, failing, worker: points ? worker(points) : undefined }, 1, 't', ident),
});
const maintainer = (item, at) => check({ ...base(item, at), kind: 'decided', station: 'build', decision: 'change', by: 'maintainer', text: 't' });
const held = (item, at, deputyObj, w) => check({
  ...base(item, at), kind: 'held', station: 'build', text: 't',
  deputy: { rule: 1, outcome: 'passed', cause: 'answered', reading: 'r', points: 0.1, failing: [], ...deputyObj }, ...(w ? { worker: w } : {}),
});
const interrupted = (item, at, station, step, w) => check({ ...base(item, at), kind: 'interrupted', station, step, ...(w ? { worker: w } : {}) });
const finished = (item, at, points, extra = {}) => check({ ...base(item, at), kind: 'finished', station: 'build', step: 'implement', try: 1, outcome: 'passed', ...(points ? { worker: worker(points) } : {}), ...extra });
const D = (d, hh = '10', mm = '00') => `2026-12-${d}T${hh}:${mm}:00.000Z`;
const today = '2026-12-08';
const pts = (events, t = today) => day.pointsToday({ events, weights: WEIGHTS, today: t });

test('AC8.1: each worker event is charged to the cause of the newest decided event before it in the same item', () => {
  const events = [
    finished(1, D('08', '09'), 1),
    maintainer(1, D('08', '10')), finished(1, D('08', '11'), 2),
    answered(1, D('08', '12')), finished(1, D('08', '13'), 4),
    maintainer(1, D('08', '14')), finished(1, D('08', '15'), 8),
  ];
  const out = pts(events);
  near(out.trips, 4);
  near(out.own, 0);
  near(out.total, 4);
});

test('AC8.2: a decided by deputy starts trips; held events with a deputy object and interrupted events at deputy call are the own calls', () => {
  const calls = [
    answered(1, D('08', '10'), { points: 0.5 }),
    held(2, D('08', '11'), {}, worker(0.25)),
    interrupted(3, D('08', '12'), 'deputy', 'call', worker(0.125)),
  ];
  for (const c of calls) assert.strictEqual(day.isCall(c), true);
  const others = [maintainer(1, D('08', '10')), interrupted(3, D('08', '12'), 'build', 'implement', worker(1)), finished(1, D('08', '10'), 1), check({ ...base(1, D('08', '10')), kind: 'held', station: 'build', text: 't' })];
  for (const o of others) assert.strictEqual(day.isCall(o), false);
  const out = pts([...calls, finished(1, D('08', '13'), 2), interrupted(3, D('08', '14'), 'build', 'implement', worker(1))]);
  near(out.own, 0.875);
  near(out.trips, 2);
  near(out.total, 2.875);
});

test('AC8.3: a maintainer change and a deputy change on two items charge only the second trip', () => {
  const out = pts([
    maintainer(1, D('08', '10')), answered(2, D('08', '10', '01')),
    finished(1, D('08', '11'), 3), finished(2, D('08', '11', '01'), 5),
  ]);
  near(out.trips, 5);
  near(out.own, 0);
});

test('AC8.4: a deputy trip that ends in a merge with no later hold is charged up to the land', () => {
  const land = finished(1, D('08', '16'), 1, { station: 'merge', step: 'land' });
  const out = pts([answered(1, D('08', '10')), finished(1, D('08', '11'), 2), finished(1, D('08', '12'), 3), land]);
  near(out.trips, 6);
});

test('AC8.5: a trip that crosses midnight UTC is split between the two days', () => {
  const events = [answered(1, D('07', '22')), finished(1, D('07', '23', '50'), 2), finished(1, D('08', '00', '10'), 3)];
  near(pts(events, '2026-12-07').trips, 2);
  near(pts(events, '2026-12-08').trips, 3);
  near(pts(events, '2026-12-09').total, 0);
});

test('blockPoints is 0 for a block with no tokens and for no block', () => {
  assert.strictEqual(day.blockPoints({ model: 'sonnet' }, WEIGHTS), 0);
  assert.strictEqual(day.blockPoints(undefined, WEIGHTS), 0);
  near(day.blockPoints(worker(1.5), WEIGHTS), 1.5);
});

const ANSWERED_ON = (items, opts = {}) => items.map((i) => answered(i, D('08', '10'), opts));
const SINCE = '2026-12-02';

test('AC15.1: three change answers on ceiling in three items print the kind warning', () => {
  const out = day.answersByCause({ events: ANSWERED_ON([1, 2, 3]), since: SINCE });
  assert.deepStrictEqual(out.byKind, { ceiling: 3 });
  assert.deepStrictEqual(out.warnings, ['! the same kind of hold in 3 or more items: look for one cause before more are answered']);
});

test('AC15.2: two answers and one pass in three items print no kind warning', () => {
  const events = [...ANSWERED_ON([1, 2]), held(3, D('08', '10'), { outcome: 'passed' })];
  const out = day.answersByCause({ events, since: SINCE });
  assert.deepStrictEqual(out.byKind, { ceiling: 2 });
  assert.deepStrictEqual(out.warnings, []);
});

test('AC15.3: three calls whose failing lists share their first line in three items print the failing-test warning', () => {
  const events = [
    answered(1, D('08'), { answer: 'run-again', hold: 'no-ci-run', failing: ['not ok 1 - same', 'x'] }),
    held(2, D('08'), { outcome: 'passed', failing: ['not ok 1 - same'] }),
    held(3, D('08'), { outcome: 'passed', failing: ['not ok 1 - same'] }),
    held(4, D('08'), { outcome: 'passed', failing: ['not ok 2 - other'] }),
  ];
  const out = day.answersByCause({ events, since: SINCE });
  assert.deepStrictEqual(out.byFailing, { 'not ok 1 - same': 3, 'not ok 2 - other': 1 });
  assert.deepStrictEqual(out.warnings, ['! the same failing test in 3 or more items: likely a defect in the setup, not in the items']);
});

test('AC15.3: the same item twice counts once, so three items are needed', () => {
  const two = [1, 1, 2].map((i) => held(i, D('08'), { outcome: 'passed', failing: ['f'] }));
  assert.deepStrictEqual(day.answersByCause({ events: two, since: SINCE }).byFailing, { f: 2 });
  assert.deepStrictEqual(day.answersByCause({ events: two, since: SINCE }).warnings, []);
});

test('AC15.4: an event dated eight days ago counts toward neither warning', () => {
  const old = D('01');
  const events = [
    answered(1, old, { failing: ['f'] }), answered(2, old, { failing: ['f'] }), answered(3, D('08'), { failing: ['f'] }),
  ];
  const out = day.answersByCause({ events, since: '2026-12-02' });
  assert.deepStrictEqual(out.byKind, { ceiling: 1 });
  assert.deepStrictEqual(out.byFailing, { f: 1 });
  assert.deepStrictEqual(out.warnings, []);
  assert.deepStrictEqual(day.answersByCause({ events, since: '2026-12-01' }).warnings.length, 2);
});

test('C2: byFailing counts answered and refused deputy holds; byKind never counts a refusal, a pass or a failed call', () => {
  const events = [
    answered(1, D('08'), { answer: 'run-again', hold: 'no-ci-run', failing: ['f'] }),
    held(2, D('08'), { outcome: 'refused', failing: ['f'] }),
    held(3, D('08'), { outcome: 'failed', failing: ['f'] }),
    held(4, D('08'), { outcome: 'not-called', points: null, failing: ['f'] }),
  ];
  const out = day.answersByCause({ events, since: SINCE });
  assert.deepStrictEqual(out.byKind, { 'no-ci-run': 1 });
  assert.deepStrictEqual(out.byFailing, { f: 2 });
  const three = [...events.slice(0, 2), held(5, D('08'), { outcome: 'refused', failing: ['f'] })];
  assert.deepStrictEqual(day.answersByCause({ events: three, since: SINCE }).warnings.length, 1);
});

test('answersByCause takes a UTC date as since and refuses any other form', () => {
  for (const bad of [Date.parse(D('01')), D('01'), new Date(D('01')), undefined, '12-01']) {
    assert.throws(() => day.answersByCause({ events: [], since: bad }), /UTC date as since/, String(bad));
  }
  assert.deepStrictEqual(day.answersByCause({ events: [], since: '2026-12-01' }), { byKind: {}, passedByKind: {}, byFailing: {}, warnings: [] });
});

test('passedByKind counts the items the deputy passed on, by the hold\'s kind, once each; a pass is no answer', () => {
  const passes = (item, at) => ({ ...held(item, at, { outcome: 'passed' }), reason: 'ceiling' });
  const events = [passes(1, D('08')), passes(1, D('08', '11')), passes(2, D('08')), { ...passes(3, D('08')), reason: 'no-ci-run' }, passes(4, D('01')), ...ANSWERED_ON([5])];
  const out = day.answersByCause({ events, since: SINCE });
  assert.deepStrictEqual(out.passedByKind, { ceiling: 2, 'no-ci-run': 1 });
  assert.deepStrictEqual(out.byKind, { ceiling: 1 });
});

test('pointsToday takes a cost function for a caller with no weights, and still charges calls and trips apart', () => {
  const events = [answered(1, D('08', '10'), { points: 0.5 }), finished(1, D('08', '11'), 2)];
  const out = day.pointsToday({ events, weights: null, today, cost: () => 7 });
  assert.deepStrictEqual(out, { own: 7, trips: 7, total: 14 });
});

test('AC9.1: readWeights gives missing with no weights.json and invalid for a bad one', () => {
  const dir = tmp();
  assert.deepStrictEqual(day.readWeights(dir), { missing: true });
  fs.writeFileSync(path.join(dir, 'weights.json'), '{}');
  assert.match(day.readWeights(dir).invalid, /required/);
  fs.writeFileSync(path.join(dir, 'weights.json'), 'not json');
  assert.strictEqual(typeof day.readWeights(dir).invalid, 'string');
  fs.writeFileSync(path.join(dir, 'weights.json'), JSON.stringify(WEIGHTS));
  assert.deepStrictEqual(day.readWeights(dir), { ok: WEIGHTS });
});

test('readEvents reads this machine\'s events.jsonl, skipping lines that do not parse, and gives [] without a file', () => {
  const dir = tmp();
  assert.deepStrictEqual(day.readEvents(dir), []);
  const a = answered(1, D('08'));
  fs.writeFileSync(path.join(dir, 'events.jsonl'), `${JSON.stringify(a)}\nnot json\n\n${JSON.stringify(maintainer(2, D('08')))}\n`);
  assert.deepStrictEqual(day.readEvents(dir).map((e) => e.item), [1, 2]);
});

test('report and deputy-day load in either order', () => {
  const reportPath = require.resolve(path.join(LIB, 'report'));
  const dayPath = require.resolve(path.join(LIB, 'deputy-day'));
  const clear = () => { delete require.cache[reportPath]; delete require.cache[dayPath]; };
  try {
    clear();
    require(reportPath);
    assert.strictEqual(typeof require(dayPath).blockPoints, 'function');
    near(require(dayPath).blockPoints(worker(1), WEIGHTS), 1);
    clear();
    const fresh = require(dayPath);
    assert.strictEqual(typeof require(reportPath).blockTokens, 'function');
    near(fresh.blockPoints(worker(1), WEIGHTS), 1);
  } finally { clear(); }
});

const draftedHeld = (item, at, w) => held(item, at, { outcome: 'drafted', cause: 'drafted', reading: null, draft: { answer: 'change', note: 'n', quotes: ['q'] } }, w);
const sent = (item, at) => check({ ...base(item, at), kind: 'decided', station: 'build', decision: 'change', by: 'maintainer', draftUse: 'as-written' });

test('#6956 AC11.1 AC11.2 AC23.2: a draft call counts in the own calls; the trip a sent draft starts is not the deputy one', () => {
  const out = pts([draftedHeld(1, D('08', '10'), worker(0.5)), sent(1, D('08', '11')), finished(1, D('08', '12'), 2)]);
  near(out.own, 0.5);
  near(out.trips, 0);
  assert.strictEqual(day.isCall(sent(2, D('08', '11'))), false);
  assert.strictEqual(day.isCall(draftedHeld(3, D('08', '10'), worker(0.1))), true);
});
