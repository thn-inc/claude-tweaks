'use strict';
// The medium route's task loop in the step machine (#7023): a checked plan built one task a visit, a fresh build.task worker
// each, a per-task Test, trips back per task and per item, and the hold at Test past them. Built on engine-world.js: real git,
// the engine's GitHub module over an in-memory gh, a fake worker and a fake test runner.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const LIB = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib');
const ROOT = path.join(__dirname, '..', '..', '..');
const shapes = require(path.join(LIB, 'engine', 'shapes'));
const checkpointMod = require(path.join(LIB, 'engine', 'checkpoint'));
const { modelsFor } = require(path.join(LIB, 'engine', 'admit'));
const planMod = require(path.join(LIB, 'engine', 'plan'));
const report = require(path.join(LIB, 'engine', 'report'));
const { world, cardText, SLUG, SKILL_DOC } = require('./engine-world');
const baseState = require(path.join(LIB, 'engine', 'base-state'));
const { go, edit, secondEngine, trunkCommit } = require('./run-item-harness');
const settings = require(path.join(LIB, 'engine', 'settings'));
const { runWith } = require('./engine-world');
const { runItem } = require(path.join(LIB, 'engine', 'run-item'));
const acceptFixture = require('./accept-fixture');

const proc = shapes.loadProcess();
const { tripsPerTask, tripsPerItem } = proc.limits.medium;
const BODY = 'A medium thing.\n\n## Acceptance Criteria\n\n- one\n- two\n- three\n- four\n- five\n\n### Key Files\n\n- `src/a.js`\n';
const aTask = (n, over = {}) => ({ n, title: `the step ${n}`, files: ['src/a.js'], doneWhen: [n], tests: [], after: n > 1 ? [n - 1] : [], needs: [], ...over });
const aPlan = (count = 5) => ({ v: 1, tasks: Array.from({ length: count }, (_, i) => aTask(i + 1)) });
const AT_CHECK = { station: 'plan', step: 'check', try: 1 };
const planFile = (w) => path.join(w.itemDir, 'plan.json');
// A run ends where the whole change's Test has passed, before Review starts.
const afterTest = (s, cp) => (checkpointMod.phaseOf(cp) === 'review' ? { end: 'tested', reason: null } : null);
const runToTest = (w, extra = {}) => go(w, { ...extra, deps: { beforeStep: afterTest, ...(extra.deps || {}) } });
const taskLaunches = (w, n) => w.launches.filter((l) => new RegExp(`^task-7-${n}-\\d+$`).test(l.name));
const failed = (output) => ({ result: { outcome: 'failed', output } });
// node's spec reporter, as failing-output.js reads it: a test at line, then the failing head and a deeper line
const specFail = (file, name) => `test at ${file}:3:1\n✖ ${name} (1.2ms)\n  AssertionError: expected 1\n`;
const pass = () => ({});
const heldComment = (w) => w.comments.find((c) => /engine-question/.test(String(c.body)));

// A medium item at plan · check with a checked plan.json: admitted as the world admits, the checkpoint on the medium route
// with its models, admit.json holding a body with five done-when lines.
async function mediumAtCheck(t, { plan = aPlan(), patch = {}, wider = false, make = world } = {}) {
  const w = make(t);
  const atWorkspace = (s, cp) => (cp.last.station === 'schedule' && cp.last.step === 'workspace' ? { end: 'at-workspace', reason: null } : null);
  const r = await go(w, { deps: { beforeStep: atWorkspace } });
  assert.strictEqual(r.end, 'at-workspace');
  const admit = checkpointMod.readAdmit(w.itemDir);
  checkpointMod.writeAdmit(w.itemDir, { ...admit, issue: { ...admit.issue, body: BODY }, keyFiles: ['src/a.js'], ...(wider ? { wider: true } : {}) });
  planMod.writePlan(w.itemDir, plan);
  const cp = checkpointMod.readCheckpoint(w.itemDir);
  checkpointMod.writeCheckpoint(w.itemDir, checkpointMod.bump(cp, { route: 'medium', models: modelsFor(proc, {}, 'medium'), planState: 'written', last: AT_CHECK, ends: [], ...patch }), new Date(w.now));
  return w;
}
const edits = (count) => Array.from({ length: count }, (_, i) => edit(`v${i + 1}`));
const validAll = (w) => { for (const e of w.events()) assert.deepStrictEqual(shapes.validateEvent(e), { ok: true, errors: [] }, JSON.stringify(e)); };

test('AC1.1: 5 tasks run 5 build.task visits in plan order, each a new worker name; started events carry task.n 1..5 and task.of 5', async (t) => {
  const w = await mediumAtCheck(t);
  w.queue.push(...edits(5));
  const r = await runToTest(w);
  assert.deepStrictEqual([r.end, r.reason], ['tested', null]);
  assert.deepStrictEqual(w.launches.map((l) => l.name), ['task-7-1-1', 'task-7-2-2', 'task-7-3-3', 'task-7-4-4', 'task-7-5-5']);
  for (const l of w.launches) assert.deepStrictEqual(l.opts.step.tools, ['Read', 'Grep', 'Write', 'Edit', 'Bash']);
  const started = w.events().filter((e) => e.kind === 'started' && e.station === 'build');
  assert.deepStrictEqual(started.map((e) => [e.step, e.task.n, e.task.of]), [1, 2, 3, 4, 5].map((n) => ['task', n, 5]));
  // a task visit after the branch is pushed reads it against main, as a Build visit does (#6957); the first, which makes it, does not
  assert.deepStrictEqual(started.map((e) => typeof e.branchState === 'string'), [false, true, true, true, true]);
  const finished = w.events().filter((e) => e.kind === 'finished' && e.station === 'build' && e.step === 'task');
  assert.deepStrictEqual(finished.map((e) => e.task.n), [1, 2, 3, 4, 5]);
  // one per-task Test a task, then one of the whole change
  assert.strictEqual(w.testRuns.length, 6);
  const tests = w.events().filter((e) => e.kind === 'finished' && e.station === 'test');
  assert.deepStrictEqual(tests.map((e) => (e.task ? e.task.n : 'whole')), [1, 2, 3, 4, 5, 'whole']);
  const cp = w.cp();
  assert.deepStrictEqual(cp.tasks.built, [1, 2, 3, 4, 5]);
  assert.strictEqual(cp.tasks.current, null);
  assert.deepStrictEqual(cp.last, { station: 'test', step: 'affected', try: 1 });
  assert.strictEqual(cp.roundTrips, 0, 'the small route\'s count is untouched');
  // a commit a task
  assert.strictEqual(w.events().filter((e) => e.kind === 'finished' && e.step === 'commit').length, 5);
});

test('AC2.1 (engine): the 5 launches\' inputs share the text up to the end of the plan\'s JSON', async (t) => {
  const w = await mediumAtCheck(t);
  w.queue.push(...edits(5));
  await runToTest(w);
  assert.strictEqual(w.launches.length, 5);
  const planText = fs.readFileSync(planFile(w), 'utf8');
  const first = w.launches[0].input;
  const at = first.indexOf('## The plan\n');
  assert.ok(at > 0, first);
  const shared = first.slice(0, at + '## The plan\n'.length + planText.length);
  assert.ok(shared.endsWith(planText));
  for (const l of w.launches) assert.ok(l.input.startsWith(shared), l.name);
  // what follows is each task's own part
  w.launches.forEach((l, i) => assert.ok(l.input.slice(shared.length).includes(JSON.stringify(aTask(i + 1))), l.name));
});

test('AC3.1: a test that fails once then passes writes one sent-back with task.n and reason tests-failed', async (t) => {
  const w = await mediumAtCheck(t, { plan: aPlan(2) });
  w.queue.push(...edits(3));
  w.testQueue.push(failed(specFail('tests/a.test.js', 'one thing'))); // task 1, first visit
  const r = await runToTest(w);
  assert.strictEqual(r.end, 'tested');
  const sent = w.events().filter((e) => e.kind === 'sent-back');
  assert.deepStrictEqual(sent.map((e) => [e.station, e.step, e.to, e.reason, e.task.n, e.task.of]), [['test', 'affected', 'build', 'tests-failed', 1, 2]]);
  assert.deepStrictEqual(w.launches.map((l) => l.name), ['task-7-1-1', 'task-7-1-2', 'task-7-2-3']);
  const cp = w.cp();
  assert.deepStrictEqual(cp.tasks.trips, { 1: 1 });
  assert.strictEqual(cp.tasks.itemTrips, 1);
  assert.deepStrictEqual(cp.tasks.built, [1, 2]);
  assert.strictEqual(cp.roundTrips, 0);
});

test('AC3.2: the second visit\'s input has the failing output and the card before the first file\'s text', async (t) => {
  const w = await mediumAtCheck(t, { plan: aPlan(1) });
  const card = cardText('done', { tag: ' the first card' });
  w.queue.push(edit('v1', card), edit('v2'));
  w.testQueue.push(failed(specFail('tests/a.test.js', 'one thing')));
  await runToTest(w);
  assert.strictEqual(w.launches.length, 2);
  const second = w.launches[1].input;
  const file = second.indexOf('### key-file src/a.js');
  const failing = second.indexOf('one thing');
  const handed = second.indexOf(`## Task so far\n${card}`);
  assert.ok(file > 0 && failing > 0 && handed > 0, second);
  assert.ok(failing < file, 'the failing output comes before the file');
  assert.ok(handed < file, 'the card comes before the file');
  // the first visit had no card and no failing output
  assert.ok(w.launches[0].input.includes('## Task so far\n\n'), w.launches[0].input);
  assert.ok(!w.launches[0].input.includes('one thing'));
});

test('a trip\'s per-task Test still reads the test that failed before, when the fix leaves that test file untouched', async (t) => {
  // the test file is task 1's first visit's; the fix changes only src/a.js. The changes the per-task Test reads run from the
  // task's first start, so the sandbox refusal in that untouched file is still the task's own, and goes back with its note.
  const w = await mediumAtCheck(t, { plan: aPlan(1) });
  const addTest = { act: ({ workDir }) => { fs.mkdirSync(path.join(workDir, 'tests'), { recursive: true }); fs.writeFileSync(path.join(workDir, 'tests', 'x.test.js'), '// x\n'); fs.appendFileSync(path.join(workDir, 'src', 'a.js'), '// v1\n'); }, card: cardText('done') };
  w.queue.push(addTest, edit('v2'), edit('v3'));
  const refused = failed(`test at tests/x.test.js:3:1\n✖ needs ps (1ms)\n  Error: ps: operation not permitted\n`);
  w.testQueue.push(refused, refused);
  const before = w.cp();
  await runToTest(w);
  const sent = w.events().filter((e) => e.kind === 'sent-back');
  assert.deepStrictEqual(sent.map((e) => [e.reason, e.note, e.task.n]), [['tests-failed', 'ps', 1], ['tests-failed', 'ps', 1]]);
  assert.strictEqual(w.cp().tasks.from, before.commit, 'tasks.from is the task\'s first start, never a trip\'s');
  assert.strictEqual(w.launches.length, 3);
});

test('AC4.1: task 3 failing three times — two trips, then held at Test with the medium text, no fourth visit for task 3', async (t) => {
  const w = await mediumAtCheck(t);
  w.queue.push(...edits(5));
  const bad = failed(specFail('tests/report-summary.test.js', 'a week with no items'));
  w.testQueue.push(pass(), pass(), bad, bad, bad);
  const r = await runToTest(w);
  assert.deepStrictEqual([r.end, r.reason], ['held', 'third-trip-back']);
  assert.strictEqual(taskLaunches(w, 3).length, 3);
  assert.strictEqual(taskLaunches(w, 4).length, 0);
  const held = w.events().find((e) => e.kind === 'held');
  assert.deepStrictEqual([held.station, held.step, held.reason], ['test', 'affected', 'third-trip-back']);
  const body = String(heldComment(w).body);
  assert.ok(body.includes('the tests still fail after the trips back the route allows'), body);
  assert.ok(body.includes('task 3 of 5, from the plan: "the step 3" · done-when line 3'), body);
  assert.ok(body.includes(`2 trips back for this task, of at most ${tripsPerTask} · failing: tests/report-summary.test.js › a week with no items`), body);
  assert.ok(body.includes('tasks 1 and 2 are built and their tests pass'), body);
  assert.ok(body.includes("Checked by code: the engine's Test step, 3 runs for task 3"), body);
  assert.ok(body.includes('/answer run-again'), body);
  assert.ok(body.includes('task 3 is tried again with your note; tasks 1 and 2 are kept.'), body);
  const cp = w.cp();
  assert.strictEqual(cp.held.reason, 'third-trip-back');
  assert.deepStrictEqual(cp.tasks.trips, { 3: 2 });
  assert.strictEqual(cp.tasks.current, 3);
  assert.deepStrictEqual(cp.tasks.built, [1, 2]);
  validAll(w);
});

// The item's whole allowance over tasks 1 to 4, none past two: two trips each.
const itemTrips = (bad) => [bad, bad, pass(), bad, bad, pass(), bad, bad, pass(), bad, bad, pass()];

test('AC5.1: the item\'s trips spread over tasks with none past 2 — the eighth is the item\'s last', async (t) => {
  assert.strictEqual(tripsPerItem, 8);
  const w = await mediumAtCheck(t);
  w.queue.push(...edits(5 + tripsPerItem));
  const bad = failed(specFail('tests/a.test.js', 'one thing'));
  w.testQueue.push(...itemTrips(bad));
  const r = await runToTest(w);
  assert.strictEqual(r.end, 'tested', 'task 5 passes at once: the item ends tested');
  const sent = w.events().filter((e) => e.kind === 'sent-back');
  assert.strictEqual(sent.length, tripsPerItem);
  assert.deepStrictEqual(sent.map((e) => e.task.n), [1, 1, 2, 2, 3, 3, 4, 4]);
  const cp = w.cp();
  assert.strictEqual(cp.tasks.itemTrips, 8);
  assert.deepStrictEqual(cp.tasks.trips, { 1: 2, 2: 2, 3: 2, 4: 2 });
});

test('AC5.2: the ninth failure holds at Test (for this item, of at most 8), the failing task having a trip left', async (t) => {
  const w = await mediumAtCheck(t);
  w.queue.push(...edits(5 + tripsPerItem));
  const bad = failed(specFail('tests/a.test.js', 'one thing'));
  w.testQueue.push(...itemTrips(bad), bad);
  const r = await runToTest(w);
  assert.strictEqual(r.end, 'held');
  assert.strictEqual(w.events().filter((e) => e.kind === 'sent-back').length, tripsPerItem);
  assert.strictEqual(taskLaunches(w, 5).length, 1);
  const body = String(heldComment(w).body);
  assert.ok(body.includes('task 5 of 5, from the plan'), body);
  assert.ok(body.includes(`${tripsPerItem} trips back for this item, of at most ${tripsPerItem}`), body);
});

test('a task at its trip limit when the item is also at its limit reads the task line', async (t) => {
  const w = await mediumAtCheck(t);
  w.queue.push(...edits(4 + tripsPerItem));
  const bad = failed(specFail('tests/a.test.js', 'one thing'));
  // tasks 1 to 3 two trips each, then task 4 two trips: the item's eighth is task 4's second; its third failure holds
  w.testQueue.push(bad, bad, pass(), bad, bad, pass(), bad, bad, pass(), bad, bad, bad);
  const r = await runToTest(w);
  assert.strictEqual(r.end, 'held');
  assert.strictEqual(w.cp().tasks.itemTrips, tripsPerItem);
  const body = String(heldComment(w).body);
  assert.ok(body.includes('task 4 of 5'), body);
  assert.ok(body.includes(`2 trips back for this task, of at most ${tripsPerTask}`), body);
  assert.ok(!body.includes('for this item'), body);
});

test('AC15.1 (engine): the hold\'s points equal itemPoints over the same events', async (t) => {
  const w = await mediumAtCheck(t, { plan: aPlan(1) });
  fs.writeFileSync(path.join(w.dir, 'weights.json'), fs.readFileSync(path.join(ROOT, 'plugin', 'engine', 'examples', 'weights.json'), 'utf8'));
  w.queue.push(...edits(3));
  const bad = failed(specFail('tests/a.test.js', 'one thing'));
  w.testQueue.push(bad, bad, bad);
  assert.strictEqual((await runToTest(w)).end, 'held');
  const all = w.events();
  const before = all.slice(all.map((e) => e.kind).lastIndexOf('planned'), all.findIndex((e) => e.kind === 'held'));
  const points = report.itemPoints({ dir: w.dir, events: before });
  assert.ok(points > 0);
  const workers = before.filter((e) => e.worker).length;
  const body = String(heldComment(w).body);
  assert.ok(body.includes(`so far: ${workers} workers · ${points.toFixed(2)} points`), body);
});

test('Review Focus 1: a kill after the per-task Test\'s pass event and before its move clears pending: task n is built once and the next launch is task n+1', async (t) => {
  const w = await mediumAtCheck(t, { plan: aPlan(3) });
  w.queue.push(...edits(3));
  const real = checkpointMod.move;
  let killed = false;
  t.mock.method(checkpointMod, 'move', (args) => {
    const out = real(args);
    if (!killed && args.event.kind === 'finished' && args.event.station === 'test' && args.event.task && args.event.task.n === 1) {
      killed = true;
      // the kill: the event is appended, the checkpoint still holds it as pending
      checkpointMod.writeCheckpoint(args.itemDir, checkpointMod.bump(out.checkpoint, { pending: out.event }), args.now);
      throw new Error('killed');
    }
    return out;
  });
  const first = await runToTest(w);
  assert.strictEqual(first.end, 'faulted');
  assert.ok(killed);
  assert.ok(w.cp().pending);
  t.mock.restoreAll();
  secondEngine(w);
  const r = await runToTest(w);
  assert.strictEqual(r.end, 'tested');
  assert.deepStrictEqual(w.launches.map((l) => l.name), ['task-7-1-1', 'task-7-2-2', 'task-7-3-3']);
  const passes = w.events().filter((e) => e.kind === 'finished' && e.station === 'test' && e.task);
  assert.deepStrictEqual(passes.map((e) => e.task.n), [1, 2, 3], 'task 1\'s pass is in the events once');
  assert.deepStrictEqual(w.cp().tasks.built, [1, 2, 3]);
  assert.strictEqual(w.cp().pending, undefined);
  assert.ok(!w.events().some((e) => e.kind === 'interrupted'), 'the move\'s own patch cleared engine: no restart is counted');
});

test('every event the loop writes validates with shapes.validateEvent', async (t) => {
  const w = await mediumAtCheck(t, { plan: aPlan(3) });
  w.queue.push(...edits(4));
  w.testQueue.push(pass(), failed(specFail('tests/a.test.js', 'one thing')));
  assert.strictEqual((await runToTest(w)).end, 'tested');
  assert.ok(w.events().some((e) => e.kind === 'sent-back'));
  validAll(w);
});

test('a whole-change Test failure on a red base leaves tasks as they were; once the base passes the item reaches Review with every task built', async (t) => {
  const w = await mediumAtCheck(t, { plan: aPlan(2) });
  w.queue.push(...edits(2));
  const bad = failed(specFail('tests/a.test.js', 'one thing'));
  w.testQueue.push(pass(), pass(), bad); // tasks 1 and 2, then the whole change
  w.baseQueue.push(bad);
  const r = await runToTest(w);
  assert.deepStrictEqual([r.end, r.reason], ['waiting', 'setup']);
  let cp = w.cp();
  assert.ok(cp.baseRed);
  assert.deepStrictEqual(cp.last, { station: 'test', step: 'affected', try: 0 });
  assert.deepStrictEqual([cp.tasks.built, cp.tasks.current], [[1, 2], null], 'no trip was taken, so no task was taken out of built');
  baseState.clearFailing(w.dir, SLUG); // the base passes again
  const r2 = await runToTest(w);
  assert.strictEqual(r2.end, 'tested');
  cp = w.cp();
  assert.deepStrictEqual([cp.tasks.built, cp.tasks.current], [[1, 2], null]);
  assert.deepStrictEqual(cp.last, { station: 'test', step: 'affected', try: 1 });
  assert.strictEqual(w.launches.length, 2);
  assert.ok(!w.events().some((e) => e.kind === 'sent-back'));
});

test('the whole-change Test failing on the item sends the last task back, out of built until its own Test passes', async (t) => {
  const w = await mediumAtCheck(t, { plan: aPlan(2) });
  w.queue.push(...edits(3));
  w.testQueue.push(pass(), pass(), failed(specFail('tests/a.test.js', 'one thing')));
  const r = await runToTest(w);
  assert.strictEqual(r.end, 'tested');
  assert.deepStrictEqual(w.launches.map((l) => l.name), ['task-7-1-1', 'task-7-2-2', 'task-7-2-3']);
  const sent = w.events().filter((e) => e.kind === 'sent-back');
  assert.deepStrictEqual(sent.map((e) => [e.station, e.step, e.reason, e.task.n]), [['test', 'affected', 'tests-failed', 2]]);
  assert.deepStrictEqual(w.cp().tasks.built, [1, 2]);
  validAll(w);
});

// The whole change's Test (#7023): a failure goes back to the highest-numbered task whose tests or files name a failing file.
const namingPlan = (file) => ({ v: 1, tasks: [1, 2, 3, 4, 5].map((n) => aTask(n, n === 2 || n === 4 ? { tests: [file] } : {})) });
const SHARED_TEST = 'tests/report-summary.test.js';

test('AC9.1: the whole-change Test failing on a test file named in the tests of tasks 2 and 4 trips task 4', async (t) => {
  const w = await mediumAtCheck(t, { plan: namingPlan(SHARED_TEST) });
  w.queue.push(...edits(6));
  // the test command names the file by its path in the working copy, as node --test does
  w.testQueue.push(pass(), pass(), pass(), pass(), pass(), failed(specFail(path.join(w.workDir, SHARED_TEST), 'a week with no items')));
  const r = await runToTest(w);
  assert.strictEqual(r.end, 'tested');
  const sent = w.events().filter((e) => e.kind === 'sent-back');
  assert.deepStrictEqual(sent.map((e) => [e.station, e.step, e.reason, e.task.n, e.task.of]), [['test', 'affected', 'tests-failed', 4, 5]]);
  assert.deepStrictEqual(w.launches.map((l) => l.name), ['task-7-1-1', 'task-7-2-2', 'task-7-3-3', 'task-7-4-4', 'task-7-5-5', 'task-7-4-6']);
  const cp = w.cp();
  assert.deepStrictEqual([...cp.tasks.built].sort(), [1, 2, 3, 4, 5]);
  assert.deepStrictEqual([cp.tasks.current, cp.tasks.trips, cp.tasks.itemTrips], [null, { 4: 1 }, 1]);
  validAll(w);
});

// Tasks 1 to 3 pass, task 4 fails its own Test twice (two trips) then passes, task 5 passes, and the whole change fails on
// the test file tasks 2 and 4 name: task 4 has no trip left.
async function heldWholeOnTask4(t) {
  const w = await mediumAtCheck(t, { plan: namingPlan(SHARED_TEST) });
  w.queue.push(...edits(8)); // the last one for task 4's visit after a change answer
  const own = failed(specFail('tests/a.test.js', 'one thing'));
  w.testQueue.push(pass(), pass(), pass(), own, own, pass(), pass(), failed(specFail(SHARED_TEST, 'a week with no items')));
  const r = await runToTest(w);
  return { w, r };
}

test('a kill after the whole-change hold makes task 4 current and before the hold is asked: a second engine holds once, naming task 4, with no extra trip', async (t) => {
  const w = await mediumAtCheck(t, { plan: namingPlan(SHARED_TEST) });
  w.queue.push(...edits(7));
  const own = failed(specFail('tests/a.test.js', 'one thing'));
  const whole = failed(specFail(SHARED_TEST, 'a week with no items'));
  w.testQueue.push(pass(), pass(), pass(), own, own, pass(), pass(), whole);
  const real = checkpointMod.writeCheckpoint;
  let killed = false;
  t.mock.method(checkpointMod, 'writeCheckpoint', (dir, cp, now) => {
    const out = real(dir, cp, now);
    const atWhole = cp.last && cp.last.station === 'test' && cp.last.step === 'affected' && cp.last.try === 0;
    if (!killed && atWhole && cp.tasks && cp.tasks.current === 4 && !cp.asking) {
      killed = true; // the put is on disk; the hold's own writes never happen
      throw new Error('killed');
    }
    return out;
  });
  const first = await runToTest(w);
  assert.strictEqual(first.end, 'faulted');
  assert.ok(killed);
  assert.ok(!w.events().some((e) => e.kind === 'held'));
  assert.ok(!w.comments.some((c) => /engine-question/.test(String(c.body))));
  t.mock.restoreAll();
  const launched = w.launches.length;
  secondEngine(w);
  w.testQueue.push(whole); // the whole change's Test runs again and fails again
  const r = await runToTest(w);
  assert.deepStrictEqual([r.end, r.reason], ['held', 'third-trip-back']);
  assert.strictEqual(w.launches.length, launched, 'no worker after the kill');
  assert.strictEqual(w.events().filter((e) => e.kind === 'held').length, 1);
  assert.strictEqual(w.comments.filter((c) => /engine-question/.test(String(c.body))).length, 1);
  const sent = w.events().filter((e) => e.kind === 'sent-back');
  assert.deepStrictEqual(sent.map((e) => e.task.n), [4, 4], 'task 4\'s own two trips, none for the whole change');
  assert.ok(String(heldComment(w).body).includes('task 4 of 5, from the plan: "the step 4"'));
  const cp = w.cp();
  assert.deepStrictEqual([cp.tasks.current, cp.tasks.trips, cp.tasks.itemTrips], [4, { 4: 2 }, 2]);
  assert.deepStrictEqual([...cp.tasks.built].sort(), [1, 2, 3, 4, 5]);
  validAll(w);
});

test('AC9.2: with task 4 at 2 trips the item is held at Test naming task 4', async (t) => {
  const { w, r } = await heldWholeOnTask4(t);
  assert.deepStrictEqual([r.end, r.reason], ['held', 'third-trip-back']);
  assert.strictEqual(taskLaunches(w, 4).length, 3, 'no fourth visit for task 4');
  assert.strictEqual(w.events().filter((e) => e.kind === 'sent-back').length, 2);
  const held = w.events().find((e) => e.kind === 'held');
  assert.deepStrictEqual([held.station, held.step, held.reason], ['test', 'affected', 'third-trip-back']);
  const body = String(heldComment(w).body);
  assert.ok(body.includes('task 4 of 5, from the plan: "the step 4"'), body);
  assert.ok(body.includes(`2 trips back for this task, of at most ${tripsPerTask} · failing: ${SHARED_TEST} › a week with no items`), body);
  assert.ok(body.includes('task 4 is tried again with your note'), body);
  const cp = w.cp();
  assert.strictEqual(cp.tasks.current, 4, 'the hold names task 4, so a change answer goes to it');
  assert.deepStrictEqual(cp.tasks.trips, { 4: 2 });
  validAll(w);
});

test('Review Focus 5: a failing file no task names trips the last task', async (t) => {
  const w = await mediumAtCheck(t, { plan: { v: 1, tasks: [aTask(1, { tests: ['tests/one.test.js'] }), aTask(2), aTask(3, { tests: ['tests/three.test.js'] })] } });
  w.queue.push(...edits(4));
  w.testQueue.push(pass(), pass(), pass(), failed(specFail(path.join(w.workDir, 'tests/nobody.test.js'), 'a thing no task wrote')));
  const r = await runToTest(w);
  assert.strictEqual(r.end, 'tested');
  const sent = w.events().filter((e) => e.kind === 'sent-back');
  assert.deepStrictEqual(sent.map((e) => [e.reason, e.task.n]), [['tests-failed', 3]]);
  assert.deepStrictEqual(w.launches.map((l) => l.name), ['task-7-1-1', 'task-7-2-2', 'task-7-3-3', 'task-7-3-4']);
});

const answerChange = (w, note, id = 9000) => {
  w.permissions.boss = 'admin';
  w.comments.push({ number: 7, id, login: 'boss', type: 'User', body: `/answer change ${note}` });
};

test('AC6.1: a held medium item answered change <note>, whose task then fails once more, takes one trip back, not a new hold', async (t) => {
  const w = await mediumAtCheck(t);
  w.queue.push(...edits(9));
  const bad = failed(specFail('tests/report-summary.test.js', 'a week with no items'));
  w.testQueue.push(pass(), pass(), bad, bad, bad);
  assert.strictEqual((await runToTest(w)).end, 'held');
  answerChange(w, 'mind the empty week');
  w.testQueue.push(bad); // task 3's visit after the change fails once more; then every Test passes
  const r = await runToTest(w);
  assert.strictEqual(r.end, 'tested');
  const sent = w.events().filter((e) => e.kind === 'sent-back');
  assert.deepStrictEqual(sent.map((e) => [e.reason, e.task.n]), [['tests-failed', 3], ['tests-failed', 3], ['change', 3], ['tests-failed', 3]]);
  assert.strictEqual(w.events().filter((e) => e.kind === 'held').length, 1);
  const cp = w.cp();
  assert.deepStrictEqual([cp.tasks.trips[3], cp.tasks.itemTrips], [1, 1]);
  assert.deepStrictEqual([...cp.tasks.built].sort(), [1, 2, 3, 4, 5]);
});

test('a whole-change hold naming task 4, answered change, launches task 4', async (t) => {
  const { w } = await heldWholeOnTask4(t);
  const before = w.events().length;
  answerChange(w, 'mind the empty week');
  assert.strictEqual((await runToTest(w)).end, 'tested');
  const started = w.events().slice(before).filter((e) => e.kind === 'started' && e.station === 'build' && e.step === 'task');
  assert.strictEqual(started[0].task.n, 4);
  const cp = w.cp();
  assert.deepStrictEqual([...cp.tasks.built].sort(), [1, 2, 3, 4, 5], 'task 4 is in built once after its pass');
  assert.strictEqual(cp.tasks.current, null);
});

test('a whole-change hold naming task 4, answered run-again, whose Test then passes, reaches Review with task 4 built and none current', async (t) => {
  const { w } = await heldWholeOnTask4(t);
  const launched = w.launches.length;
  w.permissions.boss = 'admin';
  w.comments.push({ number: 7, id: 9000, login: 'boss', type: 'User', body: '/answer run-again' });
  assert.strictEqual((await runToTest(w)).end, 'tested');
  assert.strictEqual(w.launches.length, launched, 'no worker');
  const cp = w.cp();
  assert.deepStrictEqual(cp.last, { station: 'test', step: 'affected', try: 1 });
  assert.deepStrictEqual([[...cp.tasks.built].sort(), cp.tasks.current], [[1, 2, 3, 4, 5], null]);
});

test('AC16.1: the task named in the hold is tried again with the note', async (t) => {
  const { w } = await heldWholeOnTask4(t);
  const launched = w.launches.length;
  answerChange(w, 'mind the empty week');
  await runToTest(w);
  const after = w.launches.slice(launched);
  assert.ok(/^task-7-4-\d+$/.test(after[0].name), after[0].name);
  assert.ok(after[0].input.includes('mind the empty week'), after[0].input);
  const sent = w.events().filter((e) => e.kind === 'sent-back').pop();
  assert.deepStrictEqual([sent.reason, sent.task.n], ['change', 4]);
});

test('AC16.2: the tasks already built are not built again', async (t) => {
  const { w } = await heldWholeOnTask4(t);
  const launched = w.launches.length;
  answerChange(w, 'mind the empty week');
  assert.strictEqual((await runToTest(w)).end, 'tested');
  assert.deepStrictEqual(w.launches.slice(launched).map((l) => l.name.replace(/-\d+$/, '')), ['task-7-4']);
  const cp = w.cp();
  assert.deepStrictEqual([cp.tasks.trips[4], cp.tasks.itemTrips], [0, 0]);
});

test('a medium item held at Review after every task is built, answered change, launches the last task with the note', async (t) => {
  const w = await mediumAtCheck(t, { plan: aPlan(2) });
  w.queue.push(...edits(3));
  w.reviewQueue.push({ reply: 'not json' }, { reply: 'not json' });
  const r = await go(w);
  assert.strictEqual(r.end, 'held');
  assert.deepStrictEqual([w.cp().held.reason, w.cp().tasks.current, w.cp().tasks.built], ['no-valid-card', null, [1, 2]]);
  w.permissions.boss = 'admin';
  w.comments.push({ number: 7, id: 9000, login: 'boss', type: 'User', body: '/answer change mind the empty week' });
  const r2 = await go(w);
  assert.strictEqual(r2.end, 'reviewed');
  assert.deepStrictEqual(w.launches.map((l) => l.name), ['task-7-1-1', 'task-7-2-2', 'task-7-2-5']);
  assert.ok(w.launches[2].input.includes('mind the empty week'), w.launches[2].input);
  const sent = w.events().filter((e) => e.kind === 'sent-back');
  assert.deepStrictEqual(sent.map((e) => [e.station, e.step, e.reason, e.task.n]), [['review', 'read', 'change', 2]]);
  const cp = w.cp();
  assert.deepStrictEqual(cp.tasks.built, [1, 2]);
  assert.strictEqual(cp.tasks.itemTrips, 0);
  validAll(w);
});

// "Branches up to date" on: a task visit on a branch behind main merges main in first (#6957).
const branchesOn = (t) => t.mock.method(settings, 'branchesSetting', () => ({ on: true }));
const fromMain = (file) => ({ act: ({ w }) => { trunkCommit(w, file, 'from main\n'); } }); // a Test run during which main moves

test('a task visit on a branch behind main does not trip convention-not-read for a file only main changed', async (t) => {
  branchesOn(t);
  const w = await mediumAtCheck(t, { plan: aPlan(2) });
  w.queue.push(...edits(2));
  // main changes a file under the card's plugin/skills/** convention while task 1's Test runs, so task 2's visit is behind
  w.testQueue.push(fromMain('plugin/skills/y.md'));
  const r = await runToTest(w);
  assert.strictEqual(r.end, 'tested');
  const started = w.events().filter((e) => e.kind === 'started' && e.step === 'task');
  assert.deepStrictEqual(started.map((e) => [e.task.n, e.branchState]), [[1, undefined], [2, 'brought-up-to-date']]);
  assert.ok(!w.events().some((e) => e.kind === 'sent-back'), JSON.stringify(w.events().filter((e) => e.kind === 'sent-back')));
  assert.deepStrictEqual(w.launches.map((l) => l.name), ['task-7-1-1', 'task-7-2-2']);
  assert.deepStrictEqual(w.cp().tasks.built, [1, 2]);
});

test('a merge from main during a task keeps the task\'s own earlier files: a refusal in a test it added before the merge still goes back with its note', async (t) => {
  branchesOn(t);
  const w = await mediumAtCheck(t, { plan: aPlan(1) });
  const addTest = { act: ({ workDir }) => { fs.mkdirSync(path.join(workDir, 'tests'), { recursive: true }); fs.writeFileSync(path.join(workDir, 'tests', 'x.test.js'), '// x\n'); fs.appendFileSync(path.join(workDir, 'src', 'a.js'), '// v1\n'); }, card: cardText('done') };
  w.queue.push(addTest, edit('v2'), edit('v3'));
  const refused = failed(`test at tests/x.test.js:3:1\n✖ needs ps (1ms)\n  Error: ps: operation not permitted\n`);
  // main moves during the first Test, so the trip's visit brings it in before the fix
  w.testQueue.push({ ...refused, ...fromMain('t.txt') }, refused);
  const kept = new Set();
  const seeKept = (s, cp) => { for (const f of (cp.tasks && cp.tasks.kept) || []) kept.add(f); return afterTest(s, cp); };
  await go(w, { deps: { beforeStep: seeKept } });
  const sent = w.events().filter((e) => e.kind === 'sent-back');
  assert.deepStrictEqual(sent.map((e) => [e.reason, e.note, e.task.n]), [['tests-failed', 'ps', 1], ['tests-failed', 'ps', 1]]);
  const second = w.events().filter((e) => e.kind === 'started' && e.step === 'task')[1];
  assert.strictEqual(second.branchState, 'brought-up-to-date');
  assert.deepStrictEqual([...kept].sort(), ['src/a.js', 'tests/x.test.js'], 'the task\'s files before the merge, never main\'s t.txt');
  assert.deepStrictEqual(w.cp().tasks.kept, ['src/a.js', 'tests/x.test.js'], 'a built task keeps its files: a later trip back to it reads them');
});

test('a medium item\'s change after the merge at Accept starts the last task on the fresh branch, branchVisits reset, tasks.from its commit', async (t) => {
  const { w } = await acceptFixture.asked(t);
  const admit = checkpointMod.readAdmit(w.itemDir);
  checkpointMod.writeAdmit(w.itemDir, { ...admit, issue: { ...admit.issue, body: BODY } });
  planMod.writePlan(w.itemDir, aPlan(2));
  const old = w.cp();
  checkpointMod.writeCheckpoint(w.itemDir, checkpointMod.bump(old, {
    route: 'medium', models: modelsFor(proc, {}, 'medium'), tasks: { current: null, built: [1, 2], trips: {}, itemTrips: 0, from: old.base },
    branchVisits: { behind: 2, updated: true, conflictFiles: 3 }, branchUpdate: { commit: old.commit }, branchVisit: { visit: old.visit || 1, fields: { branchState: 'behind' } },
  }), new Date(w.now));
  acceptFixture.answer(w, '/answer change redo the summary');
  const atTask = (s, cp) => (checkpointMod.phaseOf(cp) === 'task' && !cp.question ? { end: 'at-task' } : null);
  const r = await runWith(w, runItem, { deps: { beforeStep: atTask } });
  assert.strictEqual(r.end, 'at-task', JSON.stringify(r));
  const cp = w.cp();
  assert.notStrictEqual(cp.branch, old.branch);
  assert.strictEqual(cp.tasks.from, cp.commit, 'the task starts again at the fresh branch\'s commit');
  assert.deepStrictEqual([cp.tasks.current, cp.tasks.built], [2, [1]]);
  assert.deepStrictEqual([cp.branchVisits, cp.branchUpdate, cp.branchVisit], [{ behind: 2, updated: false, conflictFiles: null }, null, null]);
  const sent = w.events().filter((e) => e.kind === 'sent-back');
  assert.deepStrictEqual(sent.map((e) => [e.station, e.step, e.reason, e.task.n, e.task.of]), [['accept', 'ask', 'change', 2, 2]]);
  assert.strictEqual(checkpointMod.readMaterial(w.itemDir).note, 'redo the summary');
});

test('every task built, a merge from main at the whole-change Test, then a failure: the last task\'s next visit counts neither main\'s files nor loses its own earlier ones', async (t) => {
  branchesOn(t);
  const w = await mediumAtCheck(t, { plan: aPlan(2) });
  const addTest = { act: ({ workDir }) => { fs.mkdirSync(path.join(workDir, 'tests'), { recursive: true }); fs.writeFileSync(path.join(workDir, 'tests', 'x.test.js'), '// x\n'); fs.appendFileSync(path.join(workDir, 'src', 'a.js'), '// t2\n'); }, card: cardText('done') };
  w.queue.push(edit('t1'), addTest, edit('t2 fix'), edit('t2 again'));
  const bad = failed(specFail('tests/a.test.js', 'one thing'));
  w.testQueue.push(
    fromMain('t1.txt'), // task 1's Test passes; main moves
    { ...bad, ...fromMain('t2.txt') }, // task 2's first Test fails; main moves, so its trip's visit brings main in (kept: x.test.js)
    fromMain('plugin/skills/y.md'), // task 2's Test passes, every task is built; main moves under the card's skills convention
    bad, // the whole change's Test brings main in, then fails: task 2 goes back
  );
  const keptAtVisit3 = [];
  const see = (s, cp) => {
    const tk = cp.tasks || {};
    if (checkpointMod.phaseOf(cp) === 'task' && tk.current === 2 && tk.itemTrips === 2 && keptAtVisit3.length === 0) keptAtVisit3.push([...(tk.kept || [])]);
    return afterTest(s, cp);
  };
  const r = await go(w, { deps: { beforeStep: see } });
  assert.strictEqual(r.end, 'tested');
  const sent = w.events().filter((e) => e.kind === 'sent-back');
  assert.deepStrictEqual(sent.map((e) => [e.station, e.step, e.reason, e.task.n]), [['test', 'affected', 'tests-failed', 2], ['test', 'affected', 'tests-failed', 2]], 'no convention-not-read for main\'s skills file');
  assert.deepStrictEqual(w.launches.map((l) => l.name), ['task-7-1-1', 'task-7-2-2', 'task-7-2-3', 'task-7-2-4']);
  assert.deepStrictEqual(keptAtVisit3, [['src/a.js', 'tests/x.test.js']], 'its own files from before both merges, and none of main\'s');
  assert.deepStrictEqual(w.cp().tasks.built, [1, 2]);
});

// ---- a visit at the ceiling, a visit too large, a visit whose turns ran out ----

const ceilingAt = (reason) => ({ ...edit('c', cardText('partial')), outcome: 'ceiling', reason });
// Task 2 of 5 split into two: a plan of 6, the later tasks one higher.
const splitPlan = () => ({ v: 1, tasks: [aTask(1), aTask(2, { title: 'the step 2, first half' }), aTask(3, { title: 'the step 2, second half', doneWhen: [2] }), aTask(4, { title: 'the step 3', doneWhen: [3] }), aTask(5, { title: 'the step 4', doneWhen: [4] }), aTask(6, { title: 'the step 5', doneWhen: [5] })] });
// A fake of plan-check's splitTask: the split's own visit and plan check done at once, the item left at plan · check.
function fakeSplit(w, calls) {
  return (s, cp, n) => {
    calls.push({ n, split: cp.tasks.split });
    planMod.writePlan(w.itemDir, splitPlan());
    const now = checkpointMod.readCheckpoint(w.itemDir);
    checkpointMod.writeCheckpoint(w.itemDir, checkpointMod.bump(now, { last: AT_CHECK, ends: [], splits: (now.splits || 0) + 1 }), new Date(w.now));
    return null;
  };
}
const noSplitLeft = (calls) => (s, cp, n) => { calls.push({ n }); return { kind: 'give-back-large', cause: 'no-split-left' }; };
const sharedPrefix = (input) => input.slice(0, input.indexOf('## The plan\n') + '## The plan\n'.length);

// Task 1 fails its Test once (one trip), then task 2's visit ends at the context ceiling and the fake splits it.
async function splitRun(t) {
  const w = await mediumAtCheck(t);
  w.queue.push(edit('v1'), edit('v2'), ceilingAt('context'), ...edits(5));
  w.testQueue.push(failed(specFail('tests/a.test.js', 'one thing')));
  const calls = [];
  const r = await runToTest(w, { deps: { splitTask: fakeSplit(w, calls) } });
  return { w, r, calls };
}

test('AC10.1: a build.task launch that ends at the context ceiling has no second launch with the same input', async (t) => {
  const { w, r } = await splitRun(t);
  assert.strictEqual(r.end, 'tested');
  const ceiling = w.launches[2];
  assert.strictEqual(ceiling.name, 'task-7-2-3');
  assert.strictEqual(w.launches.filter((l) => l.input === ceiling.input).length, 1);
  const ended = w.events().filter((e) => e.kind === 'finished' && e.station === 'build' && e.step === 'task' && e.outcome === 'ceiling');
  assert.strictEqual(ended.length, 1);
  assert.deepStrictEqual([ended[0].reason, ended[0].task.n, typeof ended[0].worker], ['context', 2, 'object'], 'the end is recorded, its worker counted');
});

test('AC10.2: splitTask is called once for that task', async (t) => {
  const { calls } = await splitRun(t);
  assert.deepStrictEqual(calls, [{ n: 2, split: { n: 2, of: 5 } }]);
});

// giveBack wrapped: each call's options kept, the act itself run.
function watchGiveBack(t) {
  const giveBackMod = require(path.join(LIB, 'engine', 'give-back'));
  const real = giveBackMod.giveBack;
  const seen = [];
  t.mock.method(giveBackMod, 'giveBack', (s, cp, opts) => { seen.push({ ...opts, held: cp.held || null }); return real(s, cp, opts); });
  return seen;
}

test('AC10.3: give-back-large from splitTask calls giveBack with where build, need large and the Build sentence, and writes no hold', async (t) => {
  const seen = watchGiveBack(t);
  // the give-back path needs the item admitted with wider: true (give-back.js refuses otherwise)
  const w = await mediumAtCheck(t, { wider: true });
  w.queue.push(edit('v1'), ceilingAt('context'));
  const calls = [];
  const r = await runToTest(w, { deps: { splitTask: noSplitLeft(calls) } });
  assert.deepStrictEqual([r.end, r.need], ['given-back', 'large']);
  assert.deepStrictEqual(calls, [{ n: 2 }]);
  assert.strictEqual(w.launches.length, 2);
  assert.strictEqual(w.events().filter((e) => e.kind === 'held').length, 0);
  const given = w.events().filter((e) => e.kind === 'given-back');
  assert.deepStrictEqual(given.map((e) => [e.where, e.need]), [['build', 'large']]);
  assert.strictEqual(seen.length, 1);
  const { where, need, words, built, route, held } = seen[0];
  assert.deepStrictEqual({ where, need, words, built, route, held }, { where: 'build', need: 'large', words: 'a build visit ended at the ceiling and the planner has no split left', built: 'task 1 ("the step 1")', route: 'medium', held: null });
  assert.ok(!w.comments.some((c) => /engine-question/.test(String(c.body))), 'no question is asked');
  validAll(w);
});

test('AC11.1: a task visit that sizes over may starts no launch and calls splitTask', async (t) => {
  const taskMod = require(path.join(LIB, 'engine', 'task'));
  t.mock.method(taskMod, 'sizeTaskVisit', () => ({ fits: false }));
  const seen = watchGiveBack(t);
  // the give-back path needs the item admitted with wider: true (give-back.js refuses otherwise)
  const w = await mediumAtCheck(t, { wider: true });
  w.queue.push(...edits(5));
  const calls = [];
  const r = await runToTest(w, { deps: { splitTask: noSplitLeft(calls) } });
  assert.deepStrictEqual([r.end, r.need], ['given-back', 'large']);
  assert.strictEqual(w.launches.length, 0);
  assert.deepStrictEqual(calls, [{ n: 1 }]);
  assert.deepStrictEqual(seen.map((o) => [o.where, o.need, o.built]), [['build', 'large', null]], 'nothing is built');
});

test('a kill after splitPath\'s split write and before splitTask\'s move: a second engine asks splitTask again once, never relaunches the task on the same input, and the split goes on', async (t) => {
  const w = await mediumAtCheck(t);
  w.queue.push(edit('v1'), ceilingAt('context'), ...edits(5));
  const killed = [];
  const first = await runToTest(w, { deps: { splitTask: (s, cp, n) => { killed.push(n); throw new Error('killed'); } } });
  assert.strictEqual(first.end, 'faulted');
  assert.deepStrictEqual(killed, [2]);
  const at = w.cp();
  assert.deepStrictEqual(at.tasks.split, { n: 2, of: 5 }, 'the split write is on disk');
  assert.deepStrictEqual([at.last.station, at.last.step], ['build', 'task'], 'the split has not begun');
  assert.strictEqual(w.launches.length, 2);
  const ceilingInput = w.launches[1].input;
  secondEngine(w);
  const calls = [];
  const r = await runToTest(w, { deps: { splitTask: fakeSplit(w, calls) } });
  assert.strictEqual(r.end, 'tested');
  assert.deepStrictEqual(calls, [{ n: 2, split: { n: 2, of: 5 } }]);
  assert.strictEqual(w.launches.filter((l) => l.input === ceilingInput).length, 1, 'no second launch on the same input');
  assert.deepStrictEqual(w.launches.slice(2).map((l) => l.name), ['task-7-2-3', 'task-7-3-4', 'task-7-4-5', 'task-7-5-6', 'task-7-6-7']);
  const started = w.events().filter((e) => e.kind === 'started' && e.station === 'build' && e.step === 'task');
  assert.deepStrictEqual(started.map((e) => [e.task.n, e.task.of]), [[1, 5], [2, 5], [2, 6], [3, 6], [4, 6], [5, 6], [6, 6]]);
  const cp = w.cp();
  assert.deepStrictEqual(cp.tasks.built, [1, 2, 3, 4, 5, 6]);
  assert.strictEqual(cp.tasks.split, undefined);
  assert.strictEqual(cp.tasks.itemTrips, 0);
  assert.strictEqual(w.events().filter((e) => e.kind === 'finished' && e.step === 'task' && e.outcome === 'ceiling').length, 1, 'the ceiling end counted once');
  validAll(w);
});

test('AC7.1: task 2 of 5 at the ceiling, split into two with task 1 built', async (t) => {
  const { w, r } = await splitRun(t);
  assert.strictEqual(r.end, 'tested');
  assert.strictEqual(JSON.parse(fs.readFileSync(planFile(w), 'utf8')).tasks.length, 6);
  // task 1 is not built again: its two visits are the ones before the split
  assert.deepStrictEqual(w.launches.map((l) => l.name), ['task-7-1-1', 'task-7-1-2', 'task-7-2-3', 'task-7-2-4', 'task-7-3-5', 'task-7-4-6', 'task-7-5-7', 'task-7-6-8']);
  const started = w.events().filter((e) => e.kind === 'started' && e.station === 'build' && e.step === 'task');
  assert.deepStrictEqual(started.map((e) => [e.task.n, e.task.of]), [[1, 5], [1, 5], [2, 5], [2, 6], [3, 6], [4, 6], [5, 6], [6, 6]]);
  const cp = w.cp();
  assert.deepStrictEqual(cp.tasks.built, [1, 2, 3, 4, 5, 6]);
  assert.strictEqual(cp.tasks.itemTrips, 1, 'the trip before the split is kept, the split is not a trip');
  assert.deepStrictEqual(cp.tasks.trips, { 1: 1 });
  assert.strictEqual(cp.tasks.split, undefined);
  assert.strictEqual(w.events().filter((e) => e.kind === 'sent-back').length, 1);
  validAll(w);
});

test('AC7.2: the first input\'s text up to the start of the plan\'s JSON is byte-identical to the inputs before the split', async (t) => {
  const { w } = await splitRun(t);
  const before = w.launches.slice(0, 3).map((l) => sharedPrefix(l.input));
  const after = sharedPrefix(w.launches[3].input);
  assert.ok(after.length > '## The plan\n'.length);
  for (const b of before) assert.strictEqual(after, b);
  // the plan's JSON that follows is the split plan's
  assert.ok(w.launches[3].input.slice(after.length).startsWith(fs.readFileSync(planFile(w), 'utf8')));
});

test('AC8.1: a task that ran out of turns, was tried again, then failed its test spends one trip, not two', async (t) => {
  const w = await mediumAtCheck(t, { plan: aPlan(1) });
  w.queue.push(ceilingAt('turns'), edit('v2'), edit('v3'));
  w.testQueue.push(failed(specFail('tests/a.test.js', 'one thing')));
  const r = await runToTest(w, { deps: { splitTask: () => assert.fail('a turns ceiling is not split') } });
  assert.strictEqual(r.end, 'tested');
  assert.strictEqual(w.launches.length, 3);
  assert.strictEqual(w.events().filter((e) => e.kind === 'sent-back').length, 1);
  const cp = w.cp();
  assert.deepStrictEqual(cp.tasks.trips, { 1: 1 });
  assert.strictEqual(cp.tasks.itemTrips, 1);
});

const partialOpen = (open, tag = 'p') => edit(tag, cardText('partial', { open }));
// fakeSplit that also reads what material.json held while the split ran
function watchedSplit(w, calls, seen) {
  const inner = fakeSplit(w, calls);
  return (s, cp, n) => { seen.push({ material: checkpointMod.readMaterial(w.itemDir), split: checkpointMod.tasksOf(cp).split }); return inner(s, cp, n); };
}

test('AC1: two partial ends of a task with a split left reach splitTask once with the Open text in material, and write no hold', async (t) => {
  const w = await mediumAtCheck(t);
  w.queue.push(edit('v1'), partialOpen('tests for AC14 left', 'p1'), partialOpen('tests for AC14 left', 'p2'), ...edits(5));
  const calls = [];
  const seen = [];
  const r = await runToTest(w, { deps: { splitTask: watchedSplit(w, calls, seen) } });
  assert.strictEqual(r.end, 'tested');
  assert.deepStrictEqual(calls, [{ n: 2, split: { n: 2, of: 5 } }]);
  assert.strictEqual(seen.length, 1);
  assert.ok(String(seen[0].material['work-left']).includes('tests for AC14 left'), JSON.stringify(seen[0].material));
  assert.deepStrictEqual(seen[0].split, { n: 2, of: 5 });
  assert.strictEqual(w.events().filter((e) => e.kind === 'held').length, 0);
  assert.strictEqual(heldComment(w), undefined);
  assert.strictEqual(w.cp().splits, 1);
  validAll(w);
});

test('AC2: a turns ceiling then a partial card goes to the split, the last end being the partial card', async (t) => {
  const w = await mediumAtCheck(t);
  w.queue.push(edit('v1'), ceilingAt('turns'), partialOpen('the error path is left'), ...edits(5));
  const calls = [];
  const seen = [];
  const r = await runToTest(w, { deps: { splitTask: watchedSplit(w, calls, seen) } });
  assert.strictEqual(r.end, 'tested');
  assert.deepStrictEqual(calls, [{ n: 2, split: { n: 2, of: 5 } }]);
  assert.ok(String(seen[0].material['work-left']).includes('the error path is left'));
  assert.strictEqual(w.events().filter((e) => e.kind === 'held').length, 0);
});

test('AC3: with no split left, a turns ceiling then a partial card holds at Build naming the task, as before', async (t) => {
  const w = await mediumAtCheck(t, { patch: { splits: 2 } });
  w.queue.push(edit('v1'), ceilingAt('turns'), edit('p', cardText('partial')));
  const r = await runToTest(w, { deps: { splitTask: () => assert.fail('no split is left') } });
  assert.deepStrictEqual([r.end, r.reason], ['held', 'ceiling']);
  assert.strictEqual(taskLaunches(w, 2).length, 2);
  const held = w.events().find((e) => e.kind === 'held');
  assert.deepStrictEqual([held.station, held.step, held.reason], ['build', 'task', 'ceiling']);
  const body = String(heldComment(w).body);
  assert.ok(body.includes('task 2 of 5, from the plan: "the step 2"'), body);
  validAll(w);
});

test('AC3: two partial ends with no split left hold with reason ceiling, the found lines as before', async (t) => {
  const w = await mediumAtCheck(t, { patch: { splits: 2 } });
  w.queue.push(edit('v1'), partialOpen('left over', 'p1'), partialOpen('left over', 'p2'));
  const r = await runToTest(w, { deps: { splitTask: () => assert.fail('no split is left') } });
  assert.deepStrictEqual([r.end, r.reason], ['held', 'ceiling']);
  const body = String(heldComment(w).body);
  assert.ok(body.includes('build · task used both tries, each ending at a ceiling or with a partial card'), body);
  assert.ok(body.includes('task 2 of 5, from the plan: "the step 2"'), body);
  assert.ok(!('work-left' in (checkpointMod.readMaterial(w.itemDir) || {})), 'nothing recorded for a split that was not made');
});

test('AC4: a partial then a turns ceiling holds as today; two no-valid-card ends hold as today', async (t) => {
  const a = await mediumAtCheck(t);
  a.queue.push(edit('v1'), partialOpen('left', 'p1'), ceilingAt('turns'));
  const ra = await runToTest(a, { deps: { splitTask: () => assert.fail('a last end at a turns ceiling holds') } });
  assert.deepStrictEqual([ra.end, ra.reason], ['held', 'ceiling']);
  const b = await mediumAtCheck(t);
  b.queue.push(edit('v1'), { card: 'no card at all\n' }, { card: 'still none\n' });
  const rb = await runToTest(b, { deps: { splitTask: () => assert.fail('no valid card holds') } });
  assert.deepStrictEqual([rb.end, rb.reason], ['held', 'no-valid-card']);
});

// the planner's reply for a task split into two halves
const halves = { v: 1, tasks: [aTask(2, { title: 'the step 2, first half' }), aTask(3, { title: 'the step 2, second half', doneWhen: [2], after: [2] })] };

// the real split worker's reply rides the result line, as run-item-plan.test.js's mediumAt does it
function withReplies(w) {
  const base = w.launch;
  w.launch = async (o) => {
    const b = w.queue[0] || {};
    const out = await base(o);
    if (b.reply !== undefined) fs.appendFileSync(out.outputFile, `${JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: b.reply })}\n`);
    return out;
  };
}

test('a task ended twice on a partial card is split by the planner, whose input carries the Open text under its heading, and a passed split leaves no work-left in material.json', async (t) => {
  const w = await mediumAtCheck(t);
  withReplies(w);
  w.queue.push(edit('v1'), partialOpen('tests for AC14 left', 'p1'), partialOpen('tests for AC14 left', 'p2'), { reply: JSON.stringify(halves) }, ...edits(5));
  // the material as the plan check finds it, right after the split passed: the next task's own material would hide a leftover
  let afterSplit;
  const look = (s, cp) => { if (afterSplit === undefined && cp.splits === 1 && cp.last.station === 'plan') afterSplit = checkpointMod.readMaterial(w.itemDir); return null; };
  const r = await runToTest(w, { deps: { beforeStep: (s, cp) => look(s, cp) || afterTest(s, cp) } });
  assert.strictEqual(r.end, 'tested', JSON.stringify(r));
  assert.ok(afterSplit !== undefined && !('work-left' in (afterSplit || {})), `work-left after the passed split: ${JSON.stringify(afterSplit)}`);
  const split = w.launches.find((l) => /^split-/.test(l.name));
  assert.ok(split, w.launches.map((l) => l.name).join(' '));
  assert.ok(split.input.includes('## What the build visits left undone'), split.input);
  assert.ok(split.input.includes('tests for AC14 left'), split.input);
  assert.strictEqual(w.cp().splits, 1);
  assert.strictEqual(w.events().filter((e) => e.kind === 'held').length, 0);
});

test('a split reached by a context ceiling carries no work-left: a stale one in material.json is dropped at splitPath', async (t) => {
  const w = await mediumAtCheck(t);
  const stale = { act: ({ workDir }) => { fs.appendFileSync(path.join(workDir, 'src', 'a.js'), '// c\n'); checkpointMod.writeMaterial(w.itemDir, { ...checkpointMod.readMaterial(w.itemDir), 'work-left': 'a stale text' }); }, card: cardText('partial'), outcome: 'ceiling', reason: 'context' };
  w.queue.push(edit('v1'), stale, ...edits(5));
  const calls = [];
  const seen = [];
  const r = await runToTest(w, { deps: { splitTask: watchedSplit(w, calls, seen) } });
  assert.strictEqual(r.end, 'tested');
  assert.strictEqual(seen.length, 1);
  assert.ok(!('work-left' in seen[0].material), JSON.stringify(seen[0].material));
});

test('a kill between judgeSplit\'s plan write and its closing move, after two partial ends: the finished split leaves no work-left', async (t) => {
  const w = await mediumAtCheck(t);
  withReplies(w);
  w.queue.push(edit('v1'), partialOpen('tests for AC14 left', 'p1'), partialOpen('tests for AC14 left', 'p2'), { reply: JSON.stringify(halves) }, ...edits(5));
  // the kill: the first clock read after the changed plan is on disk, which is the split's closing move's
  const changed = () => { try { return fs.readFileSync(planFile(w), 'utf8').includes('first half'); } catch { return false; } };
  const now = () => { if (changed()) throw new Error('killed here'); return new Date(w.now); };
  const first = await runToTest(w, { ctx: { now } });
  assert.strictEqual(first.end, 'faulted');
  assert.strictEqual(w.cp().worker.step, 'plan.split', 'the split worker was still open');
  // the clock kill lands after judgeSplit's drop (the closing move's clock read comes later), so the text is planted again: what a kill
  // between judgeSplit's writePlan and its dropMaterial leaves, for finishSplit to drop
  checkpointMod.writeMaterial(w.itemDir, { ...checkpointMod.readMaterial(w.itemDir), 'work-left': 'tests for AC14 left' });
  secondEngine(w);
  let afterRecovery;
  const look = (s, cp) => { if (afterRecovery === undefined && cp.splits === 1 && cp.last.station === 'plan') afterRecovery = checkpointMod.readMaterial(w.itemDir); return null; };
  const r = await runToTest(w, { deps: { beforeStep: (s, cp) => look(s, cp) || afterTest(s, cp) } });
  assert.strictEqual(r.end, 'tested', JSON.stringify(r));
  assert.strictEqual(w.launches.filter((l) => /^split-/.test(l.name)).length, 1, 'no second split');
  assert.ok(afterRecovery !== undefined && !('work-left' in afterRecovery), `work-left after the finished split: ${JSON.stringify(afterRecovery)}`);
});

test('AC6: a kill after the work-left write and before splitTask\'s move: a second engine splits once with the same text, never holds', async (t) => {
  const w = await mediumAtCheck(t);
  w.queue.push(edit('v1'), partialOpen('half of AC3 left', 'p1'), partialOpen('half of AC3 left', 'p2'), ...edits(5));
  const first = await runToTest(w, { deps: { splitTask: () => { throw new Error('killed'); } } });
  assert.strictEqual(first.end, 'faulted');
  const at = w.cp();
  assert.ok(String(checkpointMod.readMaterial(w.itemDir)['work-left']).includes('half of AC3 left'), 'the text is on disk');
  assert.deepStrictEqual([at.last.station, at.last.step], ['build', 'task'], 'the split has not begun');
  assert.strictEqual(w.events().filter((e) => e.kind === 'held').length, 0);
  const launched = w.launches.length;
  secondEngine(w);
  const calls = [];
  const seen = [];
  const r = await runToTest(w, { deps: { splitTask: watchedSplit(w, calls, seen) } });
  assert.strictEqual(r.end, 'tested');
  assert.deepStrictEqual(calls, [{ n: 2, split: { n: 2, of: 5 } }]);
  assert.ok(String(seen[0].material['work-left']).includes('half of AC3 left'));
  assert.strictEqual(w.launches.slice(launched)[0].name, 'task-7-2-4', 'task 2 is built again from the split, not tried a third time');
  assert.strictEqual(w.cp().splits, 1, 'one split');
  assert.strictEqual(w.events().filter((e) => e.kind === 'held').length, 0);
  validAll(w);
});

test('AC6: a kill between the work-left write and the put of tasks.split: a second engine splits once with the same text, never holds', async (t) => {
  const w = await mediumAtCheck(t);
  w.queue.push(edit('v1'), partialOpen('half of AC3 left', 'p1'), partialOpen('half of AC3 left', 'p2'), ...edits(5));
  // one-shot: the first checkpoint write that carries tasks.split throws, after splitPath wrote the text and before the put lands
  const real = checkpointMod.writeCheckpoint;
  let killed = false;
  t.mock.method(checkpointMod, 'writeCheckpoint', (dir, cp, at) => {
    if (!killed && cp.tasks && cp.tasks.split !== undefined) { killed = true; throw new Error('killed'); }
    return real(dir, cp, at);
  });
  const first = await runToTest(w, { deps: { splitTask: () => assert.fail('the kill is before splitTask') } });
  assert.ok(killed, 'the put of tasks.split was reached');
  assert.strictEqual(first.end, 'faulted');
  assert.ok(String(checkpointMod.readMaterial(w.itemDir)['work-left']).includes('half of AC3 left'), 'the text is on disk');
  assert.strictEqual(w.cp().tasks.split, undefined, 'the put never landed');
  assert.strictEqual(w.events().filter((e) => e.kind === 'held').length, 0);
  secondEngine(w);
  const calls = [];
  const seen = [];
  const r = await runToTest(w, { deps: { splitTask: watchedSplit(w, calls, seen) } });
  assert.strictEqual(r.end, 'tested', JSON.stringify(r));
  assert.deepStrictEqual(calls, [{ n: 2, split: { n: 2, of: 5 } }]);
  assert.strictEqual(seen.length, 1);
  assert.ok(String(seen[0].material['work-left']).includes('half of AC3 left'));
  assert.strictEqual(w.cp().splits, 1, 'one split');
  assert.strictEqual(w.events().filter((e) => e.kind === 'held').length, 0);
  validAll(w);
});

// ---- the final review's fix wave (#7023): every way back to Build on the medium route reaches a task ----

test('a changed process version at Review after every task is built runs the whole change\'s Test again, never a task', async (t) => {
  const w = await mediumAtCheck(t, { plan: aPlan(2) });
  w.queue.push(...edits(2));
  assert.strictEqual((await runToTest(w)).end, 'tested');
  checkpointMod.writeCheckpoint(w.itemDir, checkpointMod.bump(w.cp(), { process: 'build-an-item@0' }), new Date(w.now));
  const runs = w.testRuns.length;
  // ends where the whole change's Test has passed again under the installed process
  const retested = (s, cp) => (checkpointMod.phaseOf(cp) === 'review' && cp.process === s.installed ? { end: 'tested', reason: null } : null);
  const r = await go(w, { deps: { beforeStep: retested } });
  assert.strictEqual(r.end, 'tested', JSON.stringify(r));
  assert.ok(w.lines.some((l) => /the process data changed/.test(l)), w.lines.join(' | '));
  assert.strictEqual(w.launches.length, 2, 'no task is built again');
  assert.strictEqual(w.testRuns.length, runs + 1, "the whole change's Test runs once");
  const cp = w.cp();
  assert.deepStrictEqual([cp.tasks.built, cp.tasks.current, cp.last], [[1, 2], null, { station: 'test', step: 'affected', try: 1 }]);
  validAll(w);
});

const passWith = (findings, verdicts = {}) => ({ reply: JSON.stringify({ readings: { instruction: { yes: false, why: 'none' }, sensitive: { yes: false, why: 'none' }, asked: 'the item' }, findings, verdicts }) });
const INSIDE_NO = { inside: true, ship: false, where: 'src/a.js', text: 'The new line drops the error.' };

// #7024: on the medium route a Review note is made a task of its own (noteTrips), never sent back to the last task
test('a finding at Review becomes a task of its own, never build · implement, and the item reaches Review again', async (t) => {
  const w = await mediumAtCheck(t, { plan: aPlan(2) });
  w.queue.push(...edits(3));
  w.reviewQueue.push(passWith([INSIDE_NO]), passWith([], { f1: 'fixed' }));
  const r = await go(w);
  assert.strictEqual(r.end, 'reviewed', JSON.stringify(r));
  assert.deepStrictEqual(w.launches.map((l) => l.name), ['task-7-1-1', 'task-7-2-2', 'task-7-3-4'], 'the reviewer was start 3, so the note\'s own task 3 is start 4');
  assert.ok(w.launches[2].input.includes('### finding') && w.launches[2].input.includes(INSIDE_NO.text), w.launches[2].input);
  const sent = w.events().filter((e) => e.kind === 'sent-back');
  assert.deepStrictEqual(sent.map((e) => [e.station, e.step, e.to, e.reason, e.task.n, e.task.of]), [['review', 'read', 'build', 'finding', 3, 3]]);
  const cp = w.cp();
  assert.deepStrictEqual([cp.tasks.built, cp.tasks.trips, cp.tasks.itemTrips, cp.roundTrips], [[1, 2, 3], { 3: 0 }, 1, 0]);
  validAll(w);
});

// The Merge station on the medium route: an item forged at a routed Review pass with every task built, granted, its pull request open.
const { bounded, FINDINGS, RUN, JOB, PR } = require('./merge-harness');
const { LABELS } = require(path.join(LIB, 'issues', 'record-vocabulary'));
async function mediumAtCi(t) {
  const w = await mediumAtCheck(t, { plan: aPlan(2), make: bounded });
  w.queue.push(...edits(2));
  assert.strictEqual((await runToTest(w)).end, 'tested');
  fs.writeFileSync(path.join(w.itemDir, 'checkpoint.json'), JSON.stringify({ ...w.cp(), reviewed: true, last: { station: 'review', step: 'read', try: 1 }, ends: [] }));
  fs.writeFileSync(path.join(w.itemDir, 'findings.json'), JSON.stringify(FINDINGS));
  const issue = w.issues.get(7);
  issue.labels = [...issue.labels, LABELS.AUTO_MERGE];
  w.events_.push({ id: 1, event: 'labeled', label: { name: LABELS.AUTO_MERGE }, actor: { login: 'boss', type: 'User' }, created_at: '2026-12-16T09:00:00Z' });
  w.permissions.boss = 'admin';
  const r = await runToTest(w);
  assert.deepStrictEqual([r.end, r.reason], ['waiting', 'ci']);
  return w;
}
const ciRun = (w, conclusion) => {
  w.runs.push({ id: RUN, event: 'pull_request', status: 'completed', conclusion, headSha: w.cp().commit, workflow: 'test.yml' });
  w.jobs.set(RUN, [{ id: JOB, name: 'test', status: 'completed', conclusion }]);
};

test('a red CI run on a medium item goes back to the last task through taskTrip, with the failing output, and the item reaches Test again', async (t) => {
  const w = await mediumAtCi(t);
  ciRun(w, 'failure');
  w.logs.set(JOB, 'not ok 1 - the pinned test\n');
  w.queue.push(edit('mended'));
  const r = await runToTest(w);
  assert.strictEqual(r.end, 'tested', JSON.stringify(r));
  assert.strictEqual(w.pulls.get(PR).state, 'closed');
  assert.deepStrictEqual(w.launches.map((l) => l.name), ['task-7-1-1', 'task-7-2-2', 'task-7-2-3']);
  assert.ok(w.launches[2].input.includes('not ok 1 - the pinned test'), w.launches[2].input);
  const sent = w.events().filter((e) => e.kind === 'sent-back');
  assert.deepStrictEqual(sent.map((e) => [e.station, e.step, e.to, e.reason, e.task.n]), [['merge', 'ci', 'build', 'ci-red', 2]]);
  const cp = w.cp();
  assert.deepStrictEqual([cp.pr, cp.ciOnMain, cp.allowed, cp.roundTrips, cp.reviewed], [null, null, null, 0, false]);
  assert.deepStrictEqual([cp.tasks.built, cp.tasks.trips, cp.tasks.itemTrips], [[1, 2], { 2: 1 }, 1]);
  validAll(w);
});

test('a conflict at Merge builds the plan again from its first task on the fresh branch: built and task trips cleared, one item trip, from at the fresh commit', async (t) => {
  const w = await mediumAtCi(t);
  const old = w.cp();
  trunkCommit(w);
  w.pulls.get(PR).mergeable = false;
  w.pulls.get(PR).mergeableState = 'dirty';
  ciRun(w, 'success');
  w.queue.push(edit('redone 1'), edit('redone 2'));
  let first = null; // the checkpoint as the fresh branch's first task visit starts
  const see = (s, cp) => {
    if (!first && checkpointMod.phaseOf(cp) === 'task' && cp.branch !== old.branch) first = cp;
    return afterTest(s, cp);
  };
  const r = await go(w, { deps: { beforeStep: see } });
  assert.strictEqual(r.end, 'tested', JSON.stringify(r));
  assert.deepStrictEqual(w.launches.map((l) => l.name), ['task-7-1-1', 'task-7-2-2', 'task-7-1-3', 'task-7-2-4']);
  assert.ok(w.launches[2].input.includes('This change conflicts with the default branch in: src/a.js.'), w.launches[2].input);
  const sent = w.events().filter((e) => e.kind === 'sent-back');
  assert.deepStrictEqual(sent.map((e) => [e.station, e.step, e.to, e.reason, e.task.n]), [['merge', 'facts', 'build', 'conflict', 1]]);
  assert.ok(first, 'a task visit started on the fresh branch');
  assert.deepStrictEqual([first.branch, first.tasks.current, first.tasks.built, first.tasks.trips, first.tasks.itemTrips], ['item/7-2', 1, [], {}, 1]);
  assert.strictEqual(first.tasks.from, first.commit, "the task's change is read from the fresh branch's commit");
  const cp = w.cp();
  assert.deepStrictEqual([cp.tasks.built, cp.tasks.itemTrips, cp.roundTrips], [[1, 2], 1, 0]);
  assert.strictEqual(w.remoteBranch(old.branch), old.commit, 'the old branch is kept');
  validAll(w);
});

test('a conflict past the item\'s trips holds with no fresh branch made', async (t) => {
  const w = await mediumAtCi(t);
  const old = w.cp();
  checkpointMod.writeCheckpoint(w.itemDir, checkpointMod.bump(old, { tasks: { ...old.tasks, itemTrips: tripsPerItem } }), new Date(w.now));
  trunkCommit(w);
  w.pulls.get(PR).mergeable = false;
  w.pulls.get(PR).mergeableState = 'dirty';
  ciRun(w, 'success');
  const clones = w.cloneCount;
  const r = await runToTest(w);
  assert.deepStrictEqual([r.end, r.reason], ['held', 'third-trip-back']);
  const cp = w.cp();
  assert.strictEqual(cp.branch, old.branch, 'no fresh branch is cut for a trip that holds');
  assert.strictEqual(w.cloneCount, clones, 'no working copy is made for a Build that does not run');
  assert.deepStrictEqual(cp.tasks.built, [1, 2]);
  assert.strictEqual(w.launches.length, 2);
});

// A Build-time split of task 2 of 3 that passed its split visit, waiting on the plan check: tasks 1 and 3 built (task 3 before a
// whole-change trip sent task 2 back), plan.json already the split plan (task 2 in two halves, task 3 now task 4).
const AT_SPLIT = { station: 'plan', step: 'split', try: 1 };
const halvesPlan = () => ({ v: 1, tasks: [aTask(1), aTask(2, { title: 'the step 2, first half' }), aTask(3, { title: 'the step 2, second half', doneWhen: [2] }), aTask(4, { title: 'the step 3', doneWhen: [3] })] });
async function splitAtCheck(t) {
  const w = await mediumAtCheck(t, { plan: aPlan(3), wider: true });
  planMod.writePlan(w.itemDir, halvesPlan());
  const cp = w.cp();
  checkpointMod.writeCheckpoint(w.itemDir, checkpointMod.bump(cp, { last: AT_SPLIT, ends: [], splits: 1, tasks: { current: 2, built: [1, 3], trips: { 2: 1 }, itemTrips: 1, from: cp.base, split: { n: 2, of: 3 } } }), new Date(w.now));
  return w;
}
const planCheckMod = require(path.join(LIB, 'engine', 'plan-check'));
const BUILT_WORDS = 'task 1 ("the step 1"); task 4 ("the step 3")';

for (const [name, verdict] of [['a replan', { kind: 'replan', missing: { doneWhen: [], noFiles: [3] } }], ['a split of a task that split did not make', { kind: 'split', tasks: [1] }]]) {
  test(`${name} after a Build-time split with tasks built gives the item back as large at Build, naming them, and renumbers nothing`, async (t) => {
    const seen = watchGiveBack(t);
    const w = await splitAtCheck(t);
    t.mock.method(planCheckMod, 'checkPlan', () => verdict);
    const r = await runToTest(w);
    assert.deepStrictEqual([r.end, r.need], ['given-back', 'large'], JSON.stringify(r));
    assert.deepStrictEqual(seen.map(({ where, need, words, built }) => ({ where, need, words, built })), [{ where: 'build', need: 'large', words: planCheckMod.largeWords('no-renumber', proc, 'build'), built: BUILT_WORDS }]);
    const checked = w.events().filter((e) => e.kind === 'finished' && e.station === 'plan' && e.step === 'check');
    assert.deepStrictEqual(checked.map((e) => e.outcome), ['given-back']);
    assert.strictEqual(w.launches.length, 0, 'no planner and no task worker');
    validAll(w);
  });
}

test('a split of a task the Build-time split made goes on with the split, and a give-back after it goes at Build, naming the tasks built', async (t) => {
  const w = await splitAtCheck(t);
  t.mock.method(planCheckMod, 'checkPlan', () => ({ kind: 'split', tasks: [3] }));
  const atSplit = (s, cp) => (checkpointMod.phaseOf(cp) === 'split' ? { end: 'at-split', reason: null } : null);
  assert.strictEqual((await go(w, { deps: { beforeStep: atSplit } })).end, 'at-split');
  assert.deepStrictEqual([w.cp().splitting, w.cp().tasks.split], [3, { n: 2, of: 3 }]);
  planCheckMod.checkPlan.mock.restore(); // a second mock over the first would leave the first in place after the test ends
  const seen = watchGiveBack(t);
  const w2 = await splitAtCheck(t);
  t.mock.method(planCheckMod, 'checkPlan', () => ({ kind: 'give-back-need', task: 2, word: 'network', words: 'fetches a page' }));
  const r = await runToTest(w2);
  assert.deepStrictEqual([r.end, r.need], ['given-back', 'network'], JSON.stringify(r));
  assert.deepStrictEqual(seen.map(({ where, built }) => [where, built]), [['build', BUILT_WORDS]]);
});

test('a give-back-need during a Build-time split with tasks built posts a comment that names them, not "Nothing was built."', async (t) => {
  const w = await splitAtCheck(t);
  t.mock.method(planCheckMod, 'checkPlan', () => ({ kind: 'give-back-need', task: 2, word: 'network', words: 'fetches a page' }));
  const r = await runToTest(w);
  assert.deepStrictEqual([r.end, r.need], ['given-back', 'network'], JSON.stringify(r));
  const posted = w.comments.filter((c) => /engine-given-back|gives this item back/.test(String(c.body)));
  assert.strictEqual(posted.length, 1, JSON.stringify(w.comments));
  assert.match(posted[0].body, /gives this item back at Build/);
  assert.ok(posted[0].body.includes(BUILT_WORDS), posted[0].body);
  assert.ok(!/Nothing was built/.test(posted[0].body), posted[0].body);
});

const givenFirstLine = (w) => {
  const posted = w.comments.filter((c) => /engine-given-back/.test(String(c.body)));
  assert.strictEqual(posted.length, 1, JSON.stringify(w.comments));
  return String(posted[0].body).split('\n')[0];
};

test('AC3.1: a Build-time split that leaves the plan over the task limit gives back naming the task limit, not no split left', async (t) => {
  const seen = watchGiveBack(t);
  // the task limit at the plan's own count: the split of task 2 into two halves leaves one task over it
  const five = { ...proc, limits: { ...proc.limits, medium: { ...proc.limits.medium, tasks: 5 } } };
  const w = await mediumAtCheck(t, { wider: true });
  withReplies(w);
  w.queue.push(edit('v1'), ceilingAt('context'), { reply: JSON.stringify(halves) });
  let splits; // the checkpoint's count as the last step began: the give-back removes the item's folder
  const r = await runToTest(w, { ctx: { process: five }, deps: { beforeStep: (s, cp) => { splits = cp.splits; return afterTest(s, cp); } } });
  assert.deepStrictEqual([r.end, r.need], ['given-back', 'large'], JSON.stringify(r));
  const words = planCheckMod.largeWords('over-tasks', five);
  assert.deepStrictEqual(seen.map(({ where, need, words: w2, built }) => ({ where, need, words: w2, built })), [{ where: 'build', need: 'large', words, built: 'task 1 ("the step 1")' }]);
  assert.strictEqual(givenFirstLine(w), `The engine gives this item back: ${words}.`);
  assert.strictEqual(splits, 1, 'a split remains');
  assert.ok(five.limits.medium.splits > 1);
});

test('AC3.1: a Build-time split the plan check cannot renumber gives back as no-renumber', async (t) => {
  const seen = watchGiveBack(t);
  const w = await splitAtCheck(t);
  t.mock.method(planCheckMod, 'checkPlan', () => ({ kind: 'replan', missing: { doneWhen: [], noFiles: [3] } }));
  const r = await runToTest(w);
  assert.deepStrictEqual([r.end, r.need], ['given-back', 'large'], JSON.stringify(r));
  const words = planCheckMod.largeWords('no-renumber', proc, 'build');
  assert.deepStrictEqual(seen.map((o) => [o.where, o.words]), [['build', words]]);
  assert.strictEqual(givenFirstLine(w), `The engine gives this item back: ${words}.`);
  assert.doesNotMatch(givenFirstLine(w), /no split left/);
});

test('AC3.1: a plan check split with no split left during a Build-time split gives back at Build naming the fit', async (t) => {
  const seen = watchGiveBack(t);
  const w = await splitAtCheck(t);
  const one = { ...proc, limits: { ...proc.limits, medium: { ...proc.limits.medium, splits: 1 } } };
  t.mock.method(planCheckMod, 'checkPlan', () => ({ kind: 'split', tasks: [3] }));
  const r = await runToTest(w, { ctx: { process: one } });
  assert.deepStrictEqual([r.end, r.need], ['given-back', 'large'], JSON.stringify(r));
  assert.deepStrictEqual(seen.map((o) => [o.where, o.words, o.built]), [['build', planCheckMod.largeWords('no-split-left', one, 'plan'), BUILT_WORDS]]);
});

test('AC3.1: a task visit that does not fit, with no split left, gives back naming the fit, not the ceiling', async (t) => {
  const taskMod = require(path.join(LIB, 'engine', 'task'));
  t.mock.method(taskMod, 'sizeTaskVisit', () => ({ fits: false }));
  const seen = watchGiveBack(t);
  const none = { ...proc, limits: { ...proc.limits, medium: { ...proc.limits.medium, splits: 0 } } };
  const w = await mediumAtCheck(t, { wider: true });
  const r = await runToTest(w, { ctx: { process: none } });
  assert.deepStrictEqual([r.end, r.need], ['given-back', 'large'], JSON.stringify(r));
  assert.strictEqual(w.launches.length, 0);
  const words = planCheckMod.largeWords('no-split-left', none, 'plan');
  assert.deepStrictEqual(seen.map((o) => [o.where, o.words, o.built]), [['build', words, null]]);
  assert.strictEqual(givenFirstLine(w), `The engine gives this item back: ${words}.`);
});

test('a task whose done-when is already met ends done with no edit: nothing is committed and its own Test decides', async (t) => {
  const w = await mediumAtCheck(t, { plan: aPlan(2) });
  w.queue.push(edit('v1'), { act: () => {}, card: cardText('done') });
  const r = await runToTest(w);
  assert.strictEqual(r.end, 'tested', JSON.stringify(r));
  assert.deepStrictEqual(w.launches.map((l) => l.name), ['task-7-1-1', 'task-7-2-2'], 'one try: a done card with no change is no failed try');
  assert.strictEqual(w.events().filter((e) => e.kind === 'finished' && e.step === 'commit').length, 1, 'task 2 commits nothing');
  const tests = w.events().filter((e) => e.kind === 'finished' && e.station === 'test');
  assert.deepStrictEqual(tests.map((e) => [e.task ? e.task.n : 'whole', e.outcome]), [[1, 'passed'], [2, 'passed'], ['whole', 'passed']]);
  assert.ok(w.lines.some((l) => /task 2 changed nothing; nothing is committed and its Test decides/.test(l)), w.lines.join(' | '));
  assert.deepStrictEqual(w.cp().tasks.built, [1, 2]);
  validAll(w);
});

test('a kill after a no-change task\'s write and before its Test: the next engine runs that Test once and builds no task again', async (t) => {
  const w = await mediumAtCheck(t, { plan: aPlan(2) });
  w.queue.push(edit('v1'), { act: () => {}, card: cardText('done') });
  let killed = false;
  const killAt = (s, cp) => {
    if (!killed && checkpointMod.phaseOf(cp) === 'task-test' && cp.tasks.current === 2) { killed = true; return { end: 'killed', reason: null }; }
    return afterTest(s, cp);
  };
  assert.strictEqual((await go(w, { deps: { beforeStep: killAt } })).end, 'killed');
  secondEngine(w);
  const r = await runToTest(w);
  assert.strictEqual(r.end, 'tested');
  assert.strictEqual(w.launches.length, 2);
  const task2 = w.events().filter((e) => e.kind === 'finished' && e.station === 'test' && e.task && e.task.n === 2);
  assert.strictEqual(task2.length, 1);
  assert.deepStrictEqual(w.cp().tasks.built, [1, 2]);
});

test('a split after a ceiling starts the split task\'s first task from the last committed tree, not the ceiling try\'s edits', async (t) => {
  const { w, r } = await splitRun(t);
  assert.strictEqual(r.end, 'tested');
  const ceiling = w.launches[2];
  assert.strictEqual(ceiling.name, 'task-7-2-3');
  const next = w.launches[3].input;
  const file = next.slice(next.indexOf('### key-file src/a.js'));
  assert.ok(file.includes('// v2'), "task 1's committed edit is in the start");
  assert.ok(!file.includes('// c\n'), "the ceiling try's uncommitted edit is not");
  validAll(w);
});

// ---- the second review's fix wave (#7023) ----

test('a whole-change failure sent to a task other than the last starts it with no card, and its checks read only its own change', async (t) => {
  // task 1 names the failing test; task 2, built last, changed a file under the card's plugin/skills/** convention and read
  // the convention: the card on disk and that read are task 2's, never task 1's
  const plan = { v: 1, tasks: [aTask(1, { tests: ['tests/one.test.js'] }), aTask(2)] };
  const w = await mediumAtCheck(t, { plan });
  const skillEdit = { act: ({ workDir }) => fs.appendFileSync(path.join(workDir, 'plugin', 'skills', 'x.md'), 'task two\n'), card: cardText('done', { tag: ' of task two' }), reads: [SKILL_DOC] };
  w.queue.push(edit('v1'), skillEdit, edit('v3'));
  w.testQueue.push(pass(), pass(), failed(specFail(path.join(w.workDir, 'tests/one.test.js'), 'one thing')));
  const r = await runToTest(w);
  assert.strictEqual(r.end, 'tested', JSON.stringify(r));
  const sent = w.events().filter((e) => e.kind === 'sent-back');
  assert.deepStrictEqual(sent.map((e) => [e.station, e.step, e.reason, e.task.n]), [['test', 'affected', 'tests-failed', 1]], 'no convention-not-read trip for task 2\'s file');
  assert.deepStrictEqual(w.launches.map((l) => l.name), ['task-7-1-1', 'task-7-2-2', 'task-7-1-3']);
  const trip = w.launches[2].input;
  assert.ok(trip.includes('## Task so far\n\n'), trip);
  assert.ok(!trip.includes('of task two'), "task 2's card is not task 1's");
  const cp = w.cp();
  assert.deepStrictEqual([...cp.tasks.built].sort(), [1, 2]);
  validAll(w);
});

test('a task whose plan entry is over build.task\'s task limit is split as a visit that does not fit, never a setup wait', async (t) => {
  const seen = watchGiveBack(t);
  const limit = proc.stations.build.find((x) => x.step === 'task').material.task;
  // read back whole: readPlan does not measure a task's tests
  const plan = { v: 1, tasks: [aTask(1, { tests: ['t'.repeat(limit + 1)] }), ...[2, 3, 4, 5].map((n) => aTask(n))] };
  const w = await mediumAtCheck(t, { plan, wider: true });
  w.queue.push(...edits(5));
  const calls = [];
  const r = await runToTest(w, { deps: { splitTask: noSplitLeft(calls) } });
  assert.deepStrictEqual([r.end, r.need], ['given-back', 'large'], JSON.stringify(r));
  assert.strictEqual(w.launches.length, 0);
  assert.deepStrictEqual(calls, [{ n: 1 }]);
  assert.deepStrictEqual(seen.map((o) => [o.where, o.need]), [['build', 'large']]);
  assert.ok(!w.events().some((e) => e.kind === 'waiting'), 'no setup wait');
});

test('a no-valid-card hold at build · task does not post the card its tries started from', async (t) => {
  const w = await mediumAtCheck(t, { plan: aPlan(1) });
  w.queue.push(edit('v1', cardText('done', { tag: ' the first card' })), { card: null }, { card: null });
  w.testQueue.push(failed(specFail('tests/a.test.js', 'one thing')));
  const r = await runToTest(w);
  assert.deepStrictEqual([r.end, r.reason], ['held', 'no-valid-card'], JSON.stringify(r));
  assert.strictEqual(typeof w.cp().startCard, 'string', 'the trip carried the first visit\'s card as the start card');
  const held = w.events().find((e) => e.kind === 'held');
  assert.deepStrictEqual([held.station, held.step, held.about.card], ['build', 'task', null]);
  const lines = String(heldComment(w).body).split('\n');
  assert.ok(lines.includes('The worker left no card.'), lines.join('\n'));
  assert.ok(!lines.includes('What the worker left (its own words, not checked):'));
});

test('a task visit takes ctx.brief and ctx.needsBrief in place of the shipped briefs, as an implement visit does', async (t) => {
  const w = await mediumAtCheck(t, { plan: aPlan(1), wider: true });
  w.queue.push(edit('v1'));
  await runToTest(w, { ctx: { brief: 'A brief of this test.', needsBrief: 'A needs fragment of this test.' } });
  const input = w.launches[0].input;
  assert.ok(input.includes('A brief of this test.') && input.includes('A needs fragment of this test.'), input);
});
