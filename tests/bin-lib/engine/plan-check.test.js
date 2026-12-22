'use strict';
// The plan check (#7022): checkPlan's closed verdict over a written plan, and the task visit's parts it sizes a task by.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const LIB = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib');
const shapes = require(path.join(LIB, 'engine', 'shapes'));
const door = require(path.join(LIB, 'engine', 'door'));
const { checkPlan, largeWords, splitWords, LARGE_CAUSES, taskVisitParts, sizeOfTaskFor, replanOf, givingBack, noSplitLeft } = require('../../../plugin/bin/lib/engine/plan-check');
const { parseSplit } = require('../../../plugin/bin/lib/engine/plan');
const { taskInput } = require('../../../plugin/bin/lib/engine/task');
const { keyFileEntry } = require('../../../plugin/bin/lib/engine/visit-size');

const proc = shapes.loadProcess();
const aTask = (n, over = {}) => ({ n, title: `task ${n}`, files: ['src/a.js'], doneWhen: [n], tests: [], after: [], needs: [], ...over });
const aPlan = (count = 4, over = {}) => ({ v: 1, tasks: Array.from({ length: count }, (_, i) => aTask(i + 1, over[i + 1])) });
const lines = (count) => Array.from({ length: count }, (_, i) => ({ n: i + 1, text: `line ${i + 1}` }));
const fits = () => ({ fits: true });
const noPath = () => null;
const card = { screens: ['src/ui/**'], conventions: [] };
const release = { protectedNames: ['.github/workflows'], stamps: { ok: false } };
const check = (over = {}) => checkPlan({ proc, plan: aPlan(4), doneWhen: lines(4), card, planState: 'written', pathReason: noPath, sizeOfTask: fits, release, ...over });

const LIMIT = proc.limits.medium.tasks;

test('#7222 AC2.1: limits.medium.tasks is 10', () => {
  assert.strictEqual(proc.limits.medium.tasks, 10);
});

test('#7222 AC2.2: a plan of 10 tasks passes the plan check', () => {
  assert.deepStrictEqual(check({ plan: aPlan(10), doneWhen: lines(10) }), { kind: 'passed' });
});

test('#7222 AC2.2: 11 tasks are given back as large, over-tasks', () => {
  assert.deepStrictEqual(check({ plan: aPlan(11), doneWhen: lines(11) }), { kind: 'give-back-large', cause: 'over-tasks' });
});

test('AC1.1: one task past limits.medium.tasks gives back large, over-tasks', () => {
  assert.deepStrictEqual(check({ plan: aPlan(LIMIT + 1), doneWhen: lines(LIMIT + 1) }), { kind: 'give-back-large', cause: 'over-tasks' });
});

test('AC1.2: limits.medium.tasks tasks do not', () => {
  assert.notStrictEqual(check({ plan: aPlan(LIMIT), doneWhen: lines(LIMIT) }).kind, 'give-back-large');
});

test('#7024: the review notes\' tasks are not counted against the task limit; the planner\'s own task past it still is', () => {
  // the limit's planner tasks and 2 tasks review notes made (a split of a note's task included)
  assert.deepStrictEqual(check({ plan: aPlan(LIMIT + 2), doneWhen: lines(LIMIT + 2), noteTasks: [LIMIT + 1, LIMIT + 2] }), { kind: 'passed' });
  assert.deepStrictEqual(check({ plan: aPlan(LIMIT + 2), doneWhen: lines(LIMIT + 2), noteTasks: [LIMIT + 2] }), { kind: 'give-back-large', cause: 'over-tasks' });
});

test('AC2.1: planState ceiling gives back large, plan-ceiling', () => {
  assert.deepStrictEqual(check({ plan: null, planState: 'ceiling' }), { kind: 'give-back-large', cause: 'plan-ceiling' });
  assert.deepStrictEqual(check({ plan: null, planState: 'too-large' }), { kind: 'give-back-large', cause: 'plan-too-large' });
});

test('a planState outside the closed set is refused in one line', () => {
  assert.throws(() => check({ planState: 'half-written' }), { message: 'checkPlan: half-written is not a state the plan check knows; add it to the closed set' });
});

test('AC3.1: done-when line 3 held by no task is a replan naming it', () => {
  const plan = { v: 1, tasks: [aTask(1, { doneWhen: [1] }), aTask(2, { doneWhen: [2] }), aTask(3, { doneWhen: [4] })] };
  assert.deepStrictEqual(check({ plan }), { kind: 'replan', missing: { doneWhen: [3], noFiles: [] } });
});

test('AC3.2: a task with files [] is a replan naming the task', () => {
  assert.deepStrictEqual(check({ plan: aPlan(4, { 2: { files: [] } }) }), { kind: 'replan', missing: { doneWhen: [], noFiles: [2] } });
});

test('AC4.1: a screen path gives back with the reason a screen path', () => {
  const v = check({ plan: aPlan(4, { 3: { files: ['src/a.js', 'src/ui/page.tsx'] } }), pathReason: door.pathReason });
  assert.deepStrictEqual(v, { kind: 'give-back-path', task: 3, file: 'src/ui/page.tsx', reason: 'screen-path', words: 'a screen path' });
});

test("AC4.2: a protected name or a scored file gives back with the door's reason", () => {
  const ci = check({ plan: aPlan(4, { 1: { files: ['.github/workflows/ci.yml'] } }), pathReason: door.pathReason });
  assert.deepStrictEqual(ci, { kind: 'give-back-path', task: 1, file: '.github/workflows/ci.yml', reason: 'no-write-path', words: 'a path no worker may write' });
  const scoredRelease = { protectedNames: ['.github/workflows'], stamps: { ok: true, routes: { small: { scored: ['plugin/engine/briefs/plan.md'] } } } };
  const scored = check({ plan: aPlan(4, { 2: { files: ['plugin/engine/briefs/plan.md'] } }), pathReason: door.pathReason, release: scoredRelease });
  assert.deepStrictEqual(scored, { kind: 'give-back-path', task: 2, file: 'plugin/engine/briefs/plan.md', reason: 'scored-file', words: 'a scored file' });
});

test("a file is put in the door's comparison form first: './', '//' and '/./' forms of a scored file and a protected name are refused, named canonical", () => {
  const scoredRelease = { protectedNames: ['.github/workflows'], stamps: { ok: true, routes: { small: { scored: ['plugin/engine/briefs/plan.md'] } } } };
  for (const file of ['./plugin/engine/briefs/plan.md', 'plugin//engine/briefs/plan.md', 'plugin/engine/./briefs/plan.md']) {
    const v = check({ plan: aPlan(4, { 2: { files: ['src/a.js', file] } }), pathReason: door.pathReason, release: scoredRelease });
    assert.deepStrictEqual(v, { kind: 'give-back-path', task: 2, file: 'plugin/engine/briefs/plan.md', reason: 'scored-file', words: 'a scored file' }, file);
  }
  for (const file of ['./.github/workflows/ci.yml', '.github//workflows/ci.yml', '.github/./workflows/ci.yml']) {
    const v = check({ plan: aPlan(4, { 1: { files: [file] } }), pathReason: door.pathReason });
    assert.deepStrictEqual(v, { kind: 'give-back-path', task: 1, file: '.github/workflows/ci.yml', reason: 'no-write-path', words: 'a path no worker may write' }, file);
  }
});

test('a file whose comparison form names the repository root is refused as a path no worker may write (fail closed)', () => {
  for (const file of ['.', './', 'src/..']) {
    const v = check({ plan: aPlan(4, { 3: { files: ['src/a.js', file] } }), pathReason: door.pathReason });
    assert.deepStrictEqual(v, { kind: 'give-back-path', task: 3, file, reason: 'no-write-path', words: 'a path no worker may write' }, file);
  }
});

test("a reason the door names that has no words is refused, never given back with words undefined", () => {
  const unknown = () => ({ path: 'src/a.js', reason: 'mystery' });
  assert.throws(() => check({ pathReason: unknown }), { message: 'checkPlan: mystery is not a state the plan check knows; add it to the closed set' });
});

test('givingBack: the three give-back verdicts as the engine and the replay harness both word them', () => {
  assert.deepStrictEqual(givingBack({ kind: 'give-back-large', cause: 'over-tasks' }, proc), { need: 'large', words: `the plan needs more than ${proc.limits.medium.tasks} tasks` });
  assert.deepStrictEqual(givingBack({ kind: 'give-back-large', cause: 'no-split-left' }, proc), { need: 'large', words: 'a task does not fit a visit and the planner has no split left' });
  assert.deepStrictEqual(givingBack({ kind: 'give-back-path', task: 2, file: '.github/workflows/ci.yml', reason: 'protected-name', words: 'a protected name' }, proc), { need: 'protected', words: '.github/workflows/ci.yml: a protected name' });
  assert.deepStrictEqual(givingBack({ kind: 'give-back-need', task: 3, word: 'network', words: 'to add the package yaml' }, proc), { need: 'network', words: 'to add the package yaml (task 3)' });
  for (const kind of ['passed', 'split', 'replan']) assert.throws(() => givingBack({ kind }, proc), { message: `givingBack: ${kind} is not a state the plan check knows; add it to the closed set` });
});

test('noSplitLeft: true once the item has used limits.medium.splits splits; none used reads as 0', () => {
  const limit = proc.limits.medium.splits;
  assert.strictEqual(noSplitLeft(undefined, proc), false);
  assert.strictEqual(noSplitLeft(limit - 1, proc), false);
  assert.strictEqual(noSplitLeft(limit, proc), true);
  assert.strictEqual(noSplitLeft(limit + 1, proc), true);
});

test('largeWords: no-split-left names the Plan sentence at plan and the Build sentence at build; over-tasks renders limits.medium.tasks', () => {
  assert.strictEqual(largeWords('no-split-left', proc), 'a task does not fit a visit and the planner has no split left');
  assert.strictEqual(largeWords('no-split-left', proc, 'plan'), 'a task does not fit a visit and the planner has no split left');
  assert.strictEqual(largeWords('no-split-left', proc, 'build'), 'a build visit ended at the ceiling and the planner has no split left');
  assert.strictEqual(largeWords('over-tasks', proc), `the plan needs more than ${proc.limits.medium.tasks} tasks`);
  const three = { ...proc, limits: { ...proc.limits, medium: { ...proc.limits.medium, tasks: 3 } } };
  assert.strictEqual(largeWords('over-tasks', three, 'build'), 'the plan needs more than 3 tasks');
  assert.strictEqual(largeWords('plan-ceiling', proc, 'build'), 'the plan visit ended at the ceiling');
  assert.strictEqual(largeWords('plan-too-large', proc), 'the plan visit is too large to start');
  assert.deepStrictEqual(Object.fromEntries(LARGE_CAUSES.map((c) => [c, largeWords(c, proc, c === 'no-renumber' ? 'build' : 'plan')])), {
    'over-tasks': 'the plan needs more than 10 tasks', 'plan-ceiling': 'the plan visit ended at the ceiling',
    'plan-too-large': 'the plan visit is too large to start', 'no-split-left': 'a task does not fit a visit and the planner has no split left',
    'no-renumber': 'the plan would change around the tasks already built',
    'split-ceiling': 'the split visit ended at the ceiling', 'split-too-large': 'the split visit is too large to start',
  });
  assert.throws(() => largeWords('huge', proc), { message: 'largeWords: huge is not a state the plan check knows; add it to the closed set' });
  assert.throws(() => largeWords('no-split-left', proc, 'merge'), { message: 'largeWords: merge is not a state the plan check knows; add it to the closed set' });
});

test('splitWords: a ceiling trigger takes the Build sentence, a fit or partial trigger the Plan sentence; other causes read the same', () => {
  assert.strictEqual(splitWords('no-split-left', proc, 'ceiling'), 'a build visit ended at the ceiling and the planner has no split left');
  assert.strictEqual(splitWords('no-split-left', proc, 'fit'), 'a task does not fit a visit and the planner has no split left');
  assert.strictEqual(splitWords('no-split-left', proc, 'partial'), 'a task does not fit a visit and the planner has no split left');
  for (const trigger of ['ceiling', 'fit', 'partial']) assert.strictEqual(splitWords('over-tasks', proc, trigger), 'the plan needs more than 10 tasks');
});

test('AC3.1: largeWords no-renumber names the built tasks, never no split left', () => {
  assert.strictEqual(largeWords('no-renumber', proc, 'build'), 'the plan would change around the tasks already built');
  assert.doesNotMatch(largeWords('no-renumber', proc, 'build'), /no split left/);
  assert.ok(LARGE_CAUSES.includes('no-renumber'));
  assert.throws(() => largeWords('no-renumber', proc, 'plan'), { message: 'largeWords: plan is not a state the plan check knows; add it to the closed set' });
  assert.throws(() => largeWords('no-renumber', proc), { message: 'largeWords: plan is not a state the plan check knows; add it to the closed set' });
  // the split visit's own ends read the same whatever station gives the item back
  for (const where of [undefined, 'plan', 'build']) {
    assert.strictEqual(largeWords('split-ceiling', proc, where), 'the split visit ended at the ceiling');
    assert.strictEqual(largeWords('split-too-large', proc, where), 'the split visit is too large to start');
  }
});

test('AC5.1: needs network gives back', () => {
  const v = check({ plan: aPlan(4, { 1: { needs: [{ word: 'network', words: 'to add the package yaml', doneWhen: [] }] } }) });
  assert.deepStrictEqual(v, { kind: 'give-back-need', task: 1, word: 'network', words: 'to add the package yaml' });
});

test('AC5.2: needs github with empty doneWhen passes', () => {
  assert.deepStrictEqual(check({ plan: aPlan(4, { 1: { needs: [{ word: 'github', words: 'mark the digest entry as done', doneWhen: [] }] } }) }), { kind: 'passed' });
});

test('AC5.3: github with doneWhen [2] gives back', () => {
  const v = check({ plan: aPlan(4, { 1: { needs: [{ word: 'github', words: 'mark the digest entry as done', doneWhen: [2] }] } }) });
  assert.deepStrictEqual(v, { kind: 'give-back-need', task: 1, word: 'github', words: 'mark the digest entry as done' });
});

test('AC5.4: needs other passes', () => {
  assert.deepStrictEqual(check({ plan: aPlan(4, { 3: { needs: [{ word: 'other', words: 'a judgment call', doneWhen: [3] }] } }) }), { kind: 'passed' });
});

test('AC6.1: task 2 at 71000 tokens against may 60000 is a split naming 2', () => {
  const sizeOfTask = (t) => (t.n === 2 ? { tokens: 71000, may: 60000, fits: false } : { tokens: 1, may: 60000, fits: true });
  assert.deepStrictEqual(check({ sizeOfTask }), { kind: 'split', tasks: [2] });
});

test('AC9.1: tasks 2 and 4 on screen paths give back for task 2 and its first refused file', () => {
  const plan = aPlan(4, { 2: { files: ['src/ok.js', 'src/ui/a.tsx', 'src/ui/b.tsx'] }, 4: { files: ['src/ui/c.tsx'] } });
  const v = check({ plan, pathReason: door.pathReason });
  assert.deepStrictEqual(v, { kind: 'give-back-path', task: 2, file: 'src/ui/a.tsx', reason: 'screen-path', words: 'a screen path' });
});

test('AC9.2: tasks 2 and 4 that do not fit split naming 2 and 4', () => {
  const sizeOfTask = (t) => ({ fits: t.n !== 2 && t.n !== 4 });
  assert.deepStrictEqual(check({ sizeOfTask }), { kind: 'split', tasks: [2, 4] });
});

test('the order: large before replan before path before need before split', () => {
  const sizeOfTask = (t) => ({ fits: t.n !== 1 });
  const broken = (count, { doneWhen = true, files = true, screen = true, need = true } = {}) => {
    const plan = aPlan(count, { 1: { files: screen ? ['src/ui/x.tsx'] : ['src/a.js'], needs: need ? [{ word: 'tool', words: 'a new tool', doneWhen: [] }] : [] }, 2: files ? { files: [] } : {}, 3: doneWhen ? { doneWhen: [2] } : {} });
    return check({ plan, doneWhen: lines(count), pathReason: door.pathReason, sizeOfTask });
  };
  assert.deepStrictEqual(broken(proc.limits.medium.tasks + 1), { kind: 'give-back-large', cause: 'over-tasks' });
  assert.deepStrictEqual(broken(4), { kind: 'replan', missing: { doneWhen: [3], noFiles: [2] } });
  assert.deepStrictEqual(broken(4, { doneWhen: false, files: false }), { kind: 'give-back-path', task: 1, file: 'src/ui/x.tsx', reason: 'screen-path', words: 'a screen path' });
  assert.deepStrictEqual(broken(4, { doneWhen: false, files: false, screen: false }), { kind: 'give-back-need', task: 1, word: 'tool', words: 'a new tool' });
  assert.deepStrictEqual(broken(4, { doneWhen: false, files: false, screen: false, need: false }), { kind: 'split', tasks: [1] });
});

test("taskVisitParts: the shared part is convention, issue, plan; the task's own is task then its files", (t) => {
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'plan-check-'));
  t.after(() => fs.rmSync(workDir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(workDir, 'src'), { recursive: true });
  fs.mkdirSync(path.join(workDir, 'docs'), { recursive: true });
  fs.writeFileSync(path.join(workDir, 'src', 'a.js'), 'const a = 1;\n');
  fs.writeFileSync(path.join(workDir, 'docs', 'style.md'), 'Write it plainly.\n');
  const plan = aPlan(2, { 1: { files: ['src/a.js', 'src/gone.js'] } });
  const task = plan.tasks[0];
  const withConv = { screens: [], conventions: [{ paths: ['src/**'], read: 'docs/style.md' }] };
  const issue = 'A medium thing.';
  const parts = taskVisitParts({ proc, plan, task, issue, card: withConv, workDir });
  assert.deepStrictEqual(parts.map((p) => p.kind), ['convention', 'issue', 'plan', 'task', 'key-file', 'key-file']);
  assert.deepStrictEqual(parts.map((p) => p.chars), ['Write it plainly.\n'.length, issue.length, JSON.stringify(plan).length, JSON.stringify(task).length, 'const a = 1;\n'.length, 0]);
  const size = sizeOfTaskFor({ proc, issue, card: withConv, workDir })(task, plan);
  assert.strictEqual(size.fits, true);
  assert.deepStrictEqual(size.byPart.map((p) => p.kind), parts.map((p) => p.kind));
});

test('taskVisitParts: a key file too large for a build visit is a key-file part sized as its outline, and sizeOfTaskFor fits', (t) => {
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'plan-check-'));
  t.after(() => fs.rmSync(workDir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(workDir, 'src'), { recursive: true });
  fs.mkdirSync(path.join(workDir, 'docs'), { recursive: true });
  fs.writeFileSync(path.join(workDir, 'src', 'a.js'), 'const a = 1;\n');
  fs.writeFileSync(path.join(workDir, 'src', 'big.js'), 'x'.repeat(300000));
  fs.writeFileSync(path.join(workDir, 'docs', 'style.md'), 'Write it plainly.\n');
  const plan = aPlan(2, { 1: { files: ['src/a.js', 'src/big.js'] } });
  const task = plan.tasks[0];
  const withConv = { screens: [], conventions: [{ paths: ['src/**'], read: 'docs/style.md' }] };
  const issue = 'A medium thing.';
  const parts = taskVisitParts({ proc, plan, task, issue, card: withConv, workDir });
  assert.deepStrictEqual(parts.map((p) => p.kind), ['convention', 'issue', 'plan', 'task', 'key-file', 'key-file']);
  assert.strictEqual(parts[5].chars, keyFileEntry({ limits: proc.limits.medium, path: 'src/big.js', text: 'x'.repeat(300000) }).body.length);
  const sent = taskInput({ proc, shared: 'S', task: { files: ['src/big.js'] }, material: { 'key-file': [{ path: 'src/big.js', text: 'x'.repeat(300000) }] } });
  assert.strictEqual(parts[5].chars, sent.sizes.material['key-file'], 'the plan check sizes the file as taskInput sends it');
  assert.strictEqual(sizeOfTaskFor({ proc, issue, card: withConv, workDir })(task, plan).fits, true);
});

test('taskVisitParts: a missing file keeps its 0-character key-file part beside an outlined one, in the plan\'s order', (t) => {
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'plan-check-'));
  t.after(() => fs.rmSync(workDir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(workDir, 'src'), { recursive: true });
  fs.writeFileSync(path.join(workDir, 'src', 'a.js'), 'const a = 1;\n');
  fs.writeFileSync(path.join(workDir, 'src', 'big.js'), 'x'.repeat(300000));
  const plan = aPlan(2, { 1: { files: ['src/a.js', 'src/gone.js', 'src/big.js'] } });
  const task = plan.tasks[0];
  const card = { screens: [], conventions: [] };
  const parts = taskVisitParts({ proc, plan, task, issue: 'A medium thing.', card, workDir });
  assert.deepStrictEqual(parts.map((p) => p.kind), ['issue', 'plan', 'task', 'key-file', 'key-file', 'key-file']);
  assert.deepStrictEqual(parts.slice(3).map((p) => p.chars), ['const a = 1;\n'.length, 0, keyFileEntry({ limits: proc.limits.medium, path: 'src/big.js', text: 'x'.repeat(300000) }).body.length]);
});

test('AC12.1 (pure): checkPlan reads no file and calls only its injected functions', (t) => {
  const reads = ['readFileSync', 'statSync', 'existsSync', 'openSync'].map((m) => t.mock.method(fs, m));
  let sized = 0;
  let pathed = 0;
  const v = check({ sizeOfTask: () => { sized += 1; return { fits: true }; }, pathReason: () => { pathed += 1; return null; } });
  assert.deepStrictEqual(v, { kind: 'passed' });
  assert.strictEqual(sized, 4);
  assert.strictEqual(pathed, 4);
  for (const r of reads) assert.strictEqual(r.mock.callCount(), 0);
});

const splitOf = (reply, over = {}) => parseSplit(JSON.stringify(reply), { plan: SPLIT_PLAN, n: 2, doneWhen: lines(4), limits: proc.limits, ...over });
const SPLIT_PLAN = { v: 1, tasks: [aTask(1), aTask(2, { after: [1] }), aTask(3, { after: [2] }), aTask(4, { after: [1, 3] })] };

test('parseSplit: two tasks replace task 2 of 4, giving 5 tasks with later numbers and after lines moved', () => {
  const r = splitOf({ v: 1, tasks: [aTask(2, { after: [1], doneWhen: [2] }), aTask(3, { after: [2], doneWhen: [2] })] });
  assert.strictEqual(r.ok, true, r.why);
  assert.deepStrictEqual(r.plan.tasks.map((t) => t.n), [1, 2, 3, 4, 5]);
  assert.deepStrictEqual(r.plan.tasks[3].after, [2, 3]); // old task 3 (after [2]) is now 4, after both halves
  assert.deepStrictEqual(r.plan.tasks[4].after, [1, 4]); // old task 4 (after [1, 3]) is now 5
  assert.strictEqual(r.plan.tasks[3].title, 'task 3');
});

test('parseSplit: not JSON, an invalid plan, and an empty tasks list are refused, each naming why', () => {
  assert.match(splitOf('x', {}).why, /not an object/); // valid JSON, not a reply
  const notJson = parseSplit('no json', { plan: SPLIT_PLAN, n: 2, doneWhen: lines(4), limits: proc.limits });
  assert.strictEqual(notJson.ok, false);
  assert.match(notJson.why, /not JSON/);
  const invalid = splitOf({ v: 1, tasks: [aTask(2, { after: [1], files: ['/abs/path'] })] });
  assert.strictEqual(invalid.ok, false);
  assert.match(invalid.why, /not valid.*repository-relative/);
  const empty = splitOf({ v: 1, tasks: [] });
  assert.strictEqual(empty.ok, false);
  assert.match(empty.why, /no tasks/);
  assert.strictEqual(splitOf({ v: 1, tasks: [aTask(2)] }, { n: 9 }).ok, false);
});

test("a reply whose after names the replaced task's old number past the split is renumbered", () => {
  // three tasks replace task 2: a later task after [2] now follows all three, and one after [4] follows old 4 as 6
  const r = splitOf({ v: 1, tasks: [aTask(2, { after: [1] }), aTask(3, { after: [2] }), aTask(4, { after: [3] })] });
  assert.strictEqual(r.ok, true, r.why);
  assert.deepStrictEqual(r.plan.tasks[4].after, [2, 3, 4]);
  assert.deepStrictEqual(r.plan.tasks[5].after, [1, 5]);
  assert.deepStrictEqual(r.plan.tasks[0], SPLIT_PLAN.tasks[0]); // earlier tasks are untouched
});

test("replanOf: the replan's missing text names each done-when line, then each task with no file, and its plan end", () => {
  assert.deepStrictEqual(replanOf({ doneWhen: [3, 5], noFiles: [2] }, proc), {
    text: 'The last plan left done-when line 3 to no task.\nThe last plan left done-when line 5 to no task.\nTask 2 names no files.',
    end: { outcome: 'ended', reason: 'replan', card: 'invalid' },
  });
});

test("replanOf: a text over plan.write's missing material limit names lines up to the limit, then how many more", () => {
  const limit = proc.stations.plan[0].material.missing;
  const many = { doneWhen: Array.from({ length: 200 }, (_, i) => i + 1), noFiles: [1, 2] };
  const { text } = replanOf(many, proc);
  assert.ok(text.length <= limit, `${text.length} > ${limit}`);
  const lines = text.split('\n');
  assert.strictEqual(lines[0], 'The last plan left done-when line 1 to no task.');
  const named = lines.length - 1;
  assert.strictEqual(lines[named], `And ${202 - named} more.`);
  // the limit is the process data's: a smaller one names fewer lines
  const small = { ...proc, stations: { ...proc.stations, plan: proc.stations.plan.map((s, i) => (i === 0 ? { ...s, material: { ...s.material, missing: 120 } } : s)) } };
  assert.deepStrictEqual(replanOf(many, small).text.split('\n'), ['The last plan left done-when line 1 to no task.', 'The last plan left done-when line 2 to no task.', 'And 200 more.']);
  // a text that fits is never cut
  const exact = replanOf({ doneWhen: [1, 2], noFiles: [] }, proc).text;
  assert.strictEqual(replanOf({ doneWhen: [1, 2], noFiles: [] }, { ...small, stations: { ...small.stations, plan: small.stations.plan.map((s, i) => (i === 0 ? { ...s, material: { ...s.material, missing: exact.length } } : s)) } }).text, exact);
});
