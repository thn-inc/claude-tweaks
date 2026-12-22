'use strict';
// One stamp for each route (#7009): each route's own part of the process data and its own files, the runs kept on them,
// the frozen comparison run and the attempt rule. Fixture process data and fixture runs only: nothing here scores.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { readText } = require('../helpers/read-skill');
const { scratchDir } = require('../helpers/tmp-dir');
const { readStamps, readBar, routeVerdict } = require('../../plugin/bin/lib/engine/stamps.js');
const {
  STAMP_PATH, ROUTE_ROWS, routeState, checkStamp, readStampFile, writeStampFile, recordRun, attemptRefusal,
} = require('../../tools/engine-replay-score/stamp.js');

const REPO = path.join(__dirname, '..', '..');
const BAR = readBar(readText(path.join(REPO, 'plugin/engine/bar.json'))).bar;
const ROWS = { small: ROUTE_ROWS.small, medium: { files: ['plugin/engine/briefs/plan.md'], dirs: [] } };
const REFUSAL = 'The medium route has had its 3 scored attempts and met its bar in neither. Medium items stay with the session lane in this order.';

const PROCESS = {
  version: 1,
  roundTrips: 2,
  routes: { small: ['build', 'review'], medium: ['plan', 'build', 'review'] },
  stations: {
    plan: [{ step: 'split', by: 'worker', brief: 'plan' }],
    build: [{ step: 'implement', by: 'worker', turns: 60 }, { step: 'slice', by: 'worker', routes: ['medium'], turns: 10 }],
    review: [{ step: 'read', by: 'worker' }],
  },
  limits: { small: { visit: 100 }, medium: { visit: 200 } },
};

function fixtureRoot() {
  const root = scratchDir('stamp-routes-');
  const files = {
    'plugin/engine/process.json': `${JSON.stringify(PROCESS, null, 2)}\n`,
    'plugin/engine/bar.json': readText(path.join(REPO, 'plugin/engine/bar.json')),
    'plugin/engine/briefs/implement.md': 'implement\n',
    'plugin/engine/briefs/review.md': 'review\n',
    'plugin/engine/briefs/plan.md': 'plan\n',
    'docs/workers/hooks.md': 'hooks\n',
  };
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.join(root, path.dirname(rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), text);
  }
  return root;
}

const editProcess = (root, fn) => {
  const file = path.join(root, 'plugin/engine/process.json');
  const proc = JSON.parse(fs.readFileSync(file, 'utf8'));
  fn(proc);
  fs.writeFileSync(file, JSON.stringify(proc, null, 2));
};
const appendTo = (root, rel) => fs.appendFileSync(path.join(root, rel), 'an edit\n');
const state = (root, route) => routeState(root, route, { rows: ROWS });
const errorsOf = (root) => checkStamp(root, { rows: ROWS }).errors;
const stale = (root, route) => errorsOf(root).some((l) => l.startsWith('scored-stamp · ') && l.endsWith(`of the ${route} route`));

const run = (passes, over = {}) => ({ date: '2026-12-12', items: 'medium', of: 12, passes, points: 6.1, ...over });
const smallOnMedium = (over = {}) => run(3, { date: '2026-12-11', points: 3.7, median: 0.31, ceilings: 9, ...over });
const record = (stamps, route, r, st) => recordRun(stamps, { route, run: r, state: st, bar: BAR });
// The verdict as a reader of the written file gets it.
const verdictOf = (stamps, route = 'medium') => routeVerdict(readStamps(JSON.stringify(stamps)), BAR, route).verdict;

// A small entry with a small run and a small run on the medium items, then a met medium entry (runs 10 and 9 vs 3).
function stampBoth(root, { medium = true } = {}) {
  let s = record(null, 'small', run(3, { items: 'small', of: 3, points: 0.4 }), state(root, 'small'));
  s = record(s, 'small', smallOnMedium(), state(root, 'small'));
  if (medium) {
    s = record(s, 'medium', run(10, { points: 6.3 }), state(root, 'medium'));
    s = record(s, 'medium', run(9, { points: 6.1 }), state(root, 'medium'));
  }
  writeStampFile(root, s);
  return s;
}

test('both routes stamped on unchanged files: the check holds', () => {
  const root = fixtureRoot();
  stampBoth(root);
  assert.deepEqual(errorsOf(root), []);
});

test('AC6.1: changing implement.md fails the small route\'s check and not the medium route\'s', () => {
  const root = fixtureRoot();
  stampBoth(root);
  appendTo(root, 'plugin/engine/briefs/implement.md');
  assert.equal(stale(root, 'small'), true);
  assert.equal(stale(root, 'medium'), false);
});

test('AC6.2: changing the medium route\'s own stations fails the medium check and not the small', () => {
  const root = fixtureRoot();
  stampBoth(root);
  editProcess(root, (p) => { p.stations.plan[0].brief = 'plan-2'; });
  assert.equal(stale(root, 'medium'), true);
  assert.equal(stale(root, 'small'), false);
  assert.equal(errorsOf(root)[0], 'scored-stamp · plugin/engine/process.json changed after the last score of the medium route');
});

test('AC6.3: with no medium entry, changing a medium scored file fails nothing', () => {
  const root = fixtureRoot();
  stampBoth(root, { medium: false });
  appendTo(root, 'plugin/engine/briefs/plan.md');
  editProcess(root, (p) => { p.stations.plan[0].brief = 'plan-2'; });
  assert.deepEqual(errorsOf(root), []);
});

test('AC12.1: editing an untagged step at a station both routes name stales both', () => {
  const root = fixtureRoot();
  stampBoth(root);
  editProcess(root, (p) => { p.stations.build[0].turns = 61; });
  assert.equal(stale(root, 'small'), true);
  assert.equal(stale(root, 'medium'), true);
});

test('AC12.2: editing a step tagged medium, routes.medium or limits.medium stales only medium', () => {
  const edits = [
    (p) => { p.stations.build[1].turns = 11; },
    (p) => { p.routes.medium.push('accept'); },
    (p) => { p.limits.medium.visit = 201; },
  ];
  for (const edit of edits) {
    const root = fixtureRoot();
    stampBoth(root);
    editProcess(root, edit);
    assert.equal(stale(root, 'medium'), true);
    assert.equal(stale(root, 'small'), false);
  }
});

test('AC12.3: editing roundTrips stales both', () => {
  const root = fixtureRoot();
  stampBoth(root);
  editProcess(root, (p) => { p.roundTrips = 3; });
  assert.equal(stale(root, 'small'), true);
  assert.equal(stale(root, 'medium'), true);
});

test('AC7.1: the failure for a changed medium file is exactly four lines', () => {
  const root = fixtureRoot();
  const s = stampBoth(root);
  assert.deepEqual(s.history.medium, []);
  appendTo(root, 'plugin/engine/briefs/plan.md');
  assert.deepEqual(errorsOf(root), [
    'scored-stamp · plugin/engine/briefs/plan.md changed after the last score of the medium route',
    "  A score is the maintainer's to start:  node tools/engine-replay-score.js <the replay set> --route medium",
    '  The last stamp of this route met its bar: one run, about 6 points.',
    '  The tool writes plugin/engine/scored.json. Commit it to this pull request. No worker can make this test pass.',
  ]);
});

test('AC7.2: the parenthesis is not printed', () => {
  const root = fixtureRoot();
  stampBoth(root);
  appendTo(root, 'plugin/engine/briefs/plan.md');
  assert.equal(errorsOf(root)[2], '  The last stamp of this route met its bar: one run, about 6 points.');
});

test('AC7.3: under its bar the third line says two runs', () => {
  const root = fixtureRoot();
  let s = stampBoth(root, { medium: false });
  s = record(s, 'medium', run(10, { points: 6.3 }), state(root, 'medium'));
  const incomplete = s;
  writeStampFile(root, record(s, 'medium', run(8, { points: 6.4 }), state(root, 'medium')));
  appendTo(root, 'plugin/engine/briefs/plan.md');
  assert.equal(errorsOf(root)[2], '  The last stamp of this route is under its bar: two runs, about 13 points.');
  const other = fixtureRoot();
  writeStampFile(other, incomplete);
  appendTo(other, 'plugin/engine/briefs/plan.md');
  assert.equal(errorsOf(other)[2], '  The last stamp of this route has not met its bar yet: two runs, about 13 points.');
});

test('a changed file and the process part are named together, sorted', () => {
  const root = fixtureRoot();
  stampBoth(root);
  appendTo(root, 'plugin/engine/briefs/plan.md');
  editProcess(root, (p) => { p.limits.medium.visit = 201; });
  assert.equal(errorsOf(root)[0], 'scored-stamp · plugin/engine/briefs/plan.md, plugin/engine/process.json changed after the last score of the medium route');
});

test('the route state keys its process part and each row file by repository path', () => {
  const root = fixtureRoot();
  const st = state(root, 'medium');
  assert.deepEqual(Object.keys(st.files).sort(), ['plugin/engine/briefs/plan.md', 'process.json#medium']);
  assert.deepEqual(st.scored, ['plugin/engine/briefs/plan.md', 'plugin/engine/process.json']);
  assert.match(st.hash, /^[0-9a-f]{64}$/);
});

test('a process.json that does not parse throws naming the file', () => {
  const root = fixtureRoot();
  fs.writeFileSync(path.join(root, 'plugin/engine/process.json'), '{ not json');
  let message = null;
  try { JSON.parse('{ not json'); } catch (err) { message = err.message; }
  assert.throws(() => state(root, 'small'), { message: `plugin/engine/process.json does not parse: ${message}` });
});

test('a step with no name at a route\'s station throws instead of hiding an edit', () => {
  const root = fixtureRoot();
  editProcess(root, (p) => { p.stations.build.push({ by: 'worker' }); });
  assert.throws(() => state(root, 'small'), { message: 'plugin/engine/process.json: station build has a step with no name' });
});

test('a step name repeated at a route\'s station throws instead of hiding an edit', () => {
  const root = fixtureRoot();
  editProcess(root, (p) => { p.stations.build.push({ step: 'implement', by: 'worker', turns: 1 }); });
  assert.throws(() => state(root, 'small'), { message: 'plugin/engine/process.json: station build repeats the step name implement' });
  // The same name under a tag for another route is not a collision for this route.
  const other = fixtureRoot();
  editProcess(other, (p) => { p.stations.build.push({ step: 'implement', by: 'worker', routes: ['medium'] }); });
  assert.doesNotThrow(() => state(other, 'small'));
  assert.throws(() => state(other, 'medium'), /repeats the step name implement/);
});

test('AC1.2: a run on unchanged files adds a run and replaces none', () => {
  const root = fixtureRoot();
  let s = null;
  for (const p of [10, 9, 8]) s = record(s, 'medium', run(p), state(root, 'medium'));
  assert.equal(s.routes.medium.runs.length, 3);
  assert.equal(s.history.medium.length, 0);
  assert.equal(s.v, 2);
});

test('a run on changed files starts a new entry and moves the old one to the history', () => {
  const root = fixtureRoot();
  let s = record(null, 'medium', run(10), state(root, 'medium'));
  assert.equal(s.routes.medium.attempt, 1);
  const first = s.routes.medium;
  appendTo(root, 'plugin/engine/briefs/plan.md');
  s = record(s, 'medium', run(9), state(root, 'medium'));
  assert.deepEqual(s.history.medium, [first]);
  assert.deepEqual(s.routes.medium.runs, [run(9)]);
  assert.equal(s.routes.medium.attempt, 2);

  // Once an entry met its bar, a new entry carries no attempt.
  const met = fixtureRoot();
  let m = stampBoth(met);
  assert.equal(verdictOf(m), 'met');
  appendTo(met, 'plugin/engine/briefs/plan.md');
  m = record(m, 'medium', run(10), state(met, 'medium'));
  assert.equal(m.history.medium.length, 1);
  assert.equal('attempt' in m.routes.medium, false);
});

test('AC15.1: a small run on the medium items made after a medium stamp started leaves its against and verdict unchanged', () => {
  const root = fixtureRoot();
  const s = stampBoth(root);
  const before = s.routes.medium;
  assert.equal(before.verdict, 'met');
  const after = record(s, 'small', smallOnMedium({ passes: 9, points: 5.2, date: '2026-12-13' }), state(root, 'small'));
  assert.equal(after.routes.small.runs.length, 3);
  assert.deepEqual(after.routes.medium.against, before.against);
  assert.equal(after.routes.medium.verdict, 'met');
  assert.equal(verdictOf(after), 'met');
});

test('a new medium stamp freezes against from the latest small run on the medium items with of equal to the bar\'s of', () => {
  const root = fixtureRoot();
  let s = record(null, 'small', smallOnMedium(), state(root, 'small'));
  s = record(s, 'small', smallOnMedium({ passes: 4, of: 11, points: 9.9 }), state(root, 'small'));
  s = record(s, 'medium', run(10), state(root, 'medium'));
  const r = smallOnMedium();
  const frozen = { route: 'small', hash: state(root, 'small').hash, passes: r.passes, date: r.date, of: r.of, points: r.points, median: r.median, ceilings: r.ceilings };
  assert.deepEqual(s.routes.medium.against, frozen);
  s = record(s, 'small', smallOnMedium({ passes: 5, points: 4.4, median: 0.5, ceilings: 2, date: '2026-12-14' }), state(root, 'small'));
  assert.deepEqual(s.routes.medium.against, frozen);
});

test('a medium stamp with no small run on the medium items freezes against null and counts as an attempt', () => {
  const root = fixtureRoot();
  const s = record(null, 'medium', run(10), state(root, 'medium'));
  assert.equal(s.routes.medium.against, null);
  assert.equal(s.routes.medium.attempt, 1);
  assert.equal(s.routes.medium.verdict, 'under its bar');
});

test('AC4.1: bar.json medium.attempts is 3 and the bar is otherwise unchanged', () => {
  assert.deepEqual(BAR.medium, { passes: 9, of: 12, fixed: '2026-12-11', beats: 'small', attempts: 3 });
});

test('AC4.2: a third medium attempt on changed files is accepted', () => {
  const root = fixtureRoot();
  let s = record(null, 'medium', run(10), state(root, 'medium'));
  s = record(s, 'medium', run(8), state(root, 'medium'));
  appendTo(root, 'plugin/engine/briefs/plan.md');
  const second = state(root, 'medium');
  s = record(s, 'medium', run(10), second);
  s = record(s, 'medium', run(8), second);
  assert.equal(s.history.medium.length, 1);
  assert.equal(s.history.medium[0].attempt, 1);
  assert.equal(s.routes.medium.attempt, 2);
  assert.equal(verdictOf(s), 'under its bar');
  assert.equal(attemptRefusal(s, { route: 'medium', state: second, bar: BAR }), null);
  appendTo(root, 'plugin/engine/briefs/plan.md');
  const third = state(root, 'medium');
  assert.equal(attemptRefusal(s, { route: 'medium', state: third, bar: BAR }), null);
  s = record(s, 'medium', run(10), third);
  assert.equal(s.routes.medium.attempt, 3);
  assert.equal(s.history.medium.length, 2);
});

test('AC4.3: a fourth attempt after three misses is refused', () => {
  const root = fixtureRoot();
  const st = state(root, 'medium');
  const under = (attempt) => ({ hash: 'c'.repeat(64), scored: [], files: {}, runs: [run(10), run(8)], attempt, against: { route: 'small', hash: 'a'.repeat(64), passes: 3 } });
  const stamps = { v: 2, routes: {}, history: { medium: [under(1), under(2), under(3)] } };
  assert.equal(attemptRefusal(stamps, { route: 'medium', state: st, bar: BAR }), REFUSAL);
  const real = { v: 2, routes: { medium: under(3) }, history: { medium: [under(1), under(2)] } };
  assert.equal(attemptRefusal(real, { route: 'medium', state: st, bar: BAR }), REFUSAL);
  const current = { ...stamps, routes: { medium: { hash: st.hash, scored: st.scored, files: st.files, runs: [run(10)] } } };
  assert.equal(attemptRefusal(current, { route: 'medium', state: st, bar: BAR }), null);
  const met = { ...stamps, history: { medium: [under(1), under(2), { ...under(3), runs: [run(10), run(9)] }] } };
  assert.equal(attemptRefusal(met, { route: 'medium', state: st, bar: BAR }), null);
  assert.equal(attemptRefusal(stamps, { route: 'small', state: state(root, 'small'), bar: BAR }), null);
  assert.equal(attemptRefusal(null, { route: 'medium', state: st, bar: BAR }), null);
});

test('a v1 stamp is read as the small route\'s entry and the next small run writes v2', () => {
  const root = fixtureRoot();
  const v1 = { note: 'n', hash: 'd'.repeat(64), scored: ['plugin/engine/process.json'], items: 17, date: '2026-12-12' };
  fs.writeFileSync(path.join(root, STAMP_PATH), JSON.stringify(v1));
  const read = readStampFile(root);
  assert.equal(read.ok, true);
  const s = record(read.stamps, 'small', run(3, { items: 'small', of: 3 }), state(root, 'small'));
  assert.equal(s.v, 2);
  assert.equal(s.history.small.length, 1);
  assert.equal(s.history.small[0].legacy, true);
  assert.equal(s.history.small[0].hash, v1.hash);
  assert.deepEqual(s.routes.small.runs, [run(3, { items: 'small', of: 3 })]);
  writeStampFile(root, s);
  const back = readStamps(fs.readFileSync(path.join(root, STAMP_PATH), 'utf8'));
  assert.equal(back.ok, true);
  assert.equal(back.v, 2);
  assert.deepEqual(errorsOf(root), []);
});

test('a small entry holding only a comparison run on the medium items fails the small route\'s check', () => {
  const root = fixtureRoot();
  writeStampFile(root, record(null, 'small', smallOnMedium(), state(root, 'small')));
  assert.deepEqual(errorsOf(root), [
    'scored-stamp · the stamp of the small route holds no run on its own small items',
    "  A score is the maintainer's to start:  node tools/engine-replay-score.js <the replay set> --route small",
    '  This route has no bar: one run on its small items.',
    '  The tool writes plugin/engine/scored.json. Commit it to this pull request. No worker can make this test pass.',
  ]);
  // A run on the small items on the same files clears it, and the comparison run stays kept.
  const read = readStampFile(root);
  const s = record(read.stamps, 'small', run(3, { items: 'small', of: 3, points: 0.4 }), state(root, 'small'));
  assert.equal(s.routes.small.runs.length, 2);
  writeStampFile(root, s);
  assert.deepEqual(errorsOf(root), []);
});

test('a comparison run on changed small files starts an entry that fails until the small items are scored', () => {
  const root = fixtureRoot();
  const s = stampBoth(root, { medium: false });
  appendTo(root, 'plugin/engine/briefs/implement.md');
  const next = record(s, 'small', smallOnMedium(), state(root, 'small'));
  assert.equal(next.history.small.length, 1);
  writeStampFile(root, next);
  assert.equal(errorsOf(root)[0], 'scored-stamp · the stamp of the small route holds no run on its own small items');
});

test('a route with earlier stamps in its history but no current stamp fails with a named line', () => {
  const root = fixtureRoot();
  const s = stampBoth(root, { medium: false });
  writeStampFile(root, { routes: {}, history: { small: [s.routes.small] } });
  assert.deepEqual(errorsOf(root), [
    'scored-stamp · the small route has earlier stamps in its history but no current stamp: restore it from git (git checkout -- plugin/engine/scored.json), or score it:  node tools/engine-replay-score.js <the replay set> --route small',
  ]);
});

test('readStampFile gives null stamps when the file is absent and an error when it does not parse', () => {
  const root = fixtureRoot();
  assert.deepEqual(readStampFile(root), { ok: true, stamps: null });
  fs.writeFileSync(path.join(root, STAMP_PATH), '{ nope');
  assert.equal(readStampFile(root).ok, false);
  assert.match(readStampFile(root).error, /^plugin\/engine\/scored\.json: does not parse: /);
});

test('readStampFile names the file and the code when the file is there but cannot be read', () => {
  const root = fixtureRoot();
  fs.mkdirSync(path.join(root, STAMP_PATH));
  let read;
  assert.doesNotThrow(() => { read = readStampFile(root); });
  assert.equal(read.ok, false);
  assert.match(read.error, /^plugin\/engine\/scored\.json: cannot be read \(E[A-Z]+\)$/);
});
