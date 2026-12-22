'use strict';
// plan.js (#7021): the done-when lines, the plan visit's input and size, the planner's reply, and plan.json.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const LIB = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib', 'engine');
const shapes = require(path.join(LIB, 'shapes'));
const { loadProcess } = shapes;
const plan = require(path.join(LIB, 'plan'));
const { keyFileBound } = require(path.join(LIB, 'visit-size'));
const { readText } = require('../../helpers/read-skill');

const proc = loadProcess();
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'plan-test-'));
const aTask = (n) => ({ n, title: `task ${n}`, files: ['a.js'], doneWhen: [1], tests: [], after: [], needs: [] });
const aPlan = (count = 1) => ({ v: 1, tasks: Array.from({ length: count }, (_, i) => aTask(i + 1)) });

test('AC1: doneWhenLines numbers the list items of Acceptance Criteria from 1 and drops a checkbox prefix', () => {
  assert.deepStrictEqual(
    plan.doneWhenLines('## Acceptance Criteria\n\n- [ ] a\n- [x] b\n- c\n'),
    [{ n: 1, text: 'a' }, { n: 2, text: 'b' }, { n: 3, text: 'c' }],
  );
  assert.deepStrictEqual(plan.doneWhenLines('## Summary\n\n- a\n'), []);
});

test('doneWhenLines skips list-looking lines inside a fenced code block', () => {
  const body = '## Acceptance Criteria\n\n- a\n```\n- foo\n  - bar\n```\n- b\n';
  assert.deepStrictEqual(plan.doneWhenLines(body), [{ n: 1, text: 'a' }, { n: 2, text: 'b' }]);
});

test('doneWhenLines takes items indented 0 to 3 spaces, not 4 or more, and a bare checkbox gives empty text', () => {
  assert.deepStrictEqual(
    plan.doneWhenLines('## Acceptance Criteria\n\n   - [x] b\n - a\n    - nested\n- [ ]\n- [x]\n1. [ ] c\n'),
    [{ n: 1, text: 'b' }, { n: 2, text: 'a' }, { n: 3, text: '' }, { n: 4, text: '' }, { n: 5, text: 'c' }],
  );
});

test('doneWhenLines: a list item indented 4 or more before any item is code, not a done-when line', () => {
  assert.deepStrictEqual(plan.doneWhenLines('## Acceptance Criteria\n\n    - code\n- a\n'), [{ n: 1, text: 'a' }]);
});

test('doneWhenLines: a paragraph outside the list ends the item, so a later shallow list item is a done-when line again', () => {
  assert.deepStrictEqual(plan.doneWhenLines('## Acceptance Criteria\n\n- a\n\nOutside the list.\n  - b\n'), [{ n: 1, text: 'a' }, { n: 2, text: 'b' }]);
});

test('doneWhenLines: an indented or empty heading right after an item ends it, never joined as wrapped text', () => {
  for (const heading of ['   ### Sub', ' ## Other', '##']) {
    assert.deepStrictEqual(plan.doneWhenLines(`## Acceptance Criteria\n\n- a\n${heading}\nmore\n`), [{ n: 1, text: 'a' }], heading);
  }
});

test('doneWhenLines: a thematic break or setext underline right after an item ends it, never joined as wrapped text', () => {
  for (const rule of ['---', '***', '___', '===', ' - - -', '* * *']) {
    assert.deepStrictEqual(plan.doneWhenLines(`## Acceptance Criteria\n\n- a\n${rule}\n  more\n`), [{ n: 1, text: 'a' }], rule);
  }
});

test("doneWhenLines: a sub-bullet at or past its item's content column is no done-when line of its own", () => {
  const body = '## Acceptance Criteria\n\n- a\n  - a detail\n  * another\n- b\n   1. b detail\n1. c\n   - c detail\n  2. d\n- [ ] e\n      - e detail\n';
  assert.deepStrictEqual(plan.doneWhenLines(body), [{ n: 1, text: 'a' }, { n: 2, text: 'b' }, { n: 3, text: 'c' }, { n: 4, text: 'd' }, { n: 5, text: 'e' }]);
});

test('doneWhenLines: a criterion that wraps keeps its whole text, its continuation lines joined with one space', () => {
  const body = '## Acceptance Criteria\n\n- [ ] the first line\n  wraps here\nand lazily here\n- b\n  - a detail\n    that wraps\n- c\n\n  a later paragraph of c\n\nNot in the list.\nmore text\n- d\n';
  assert.deepStrictEqual(plan.doneWhenLines(body), [
    { n: 1, text: 'the first line wraps here and lazily here' }, { n: 2, text: 'b' }, { n: 3, text: 'c' }, { n: 4, text: 'd' },
  ]);
  const fenced = '## Acceptance Criteria\n\n- a\n  ```\n  code\n  ```\n  after\n';
  assert.deepStrictEqual(plan.doneWhenLines(fenced), [{ n: 1, text: 'a' }]);
});

test('AC2: planInput orders the brief, the item, the done-when lines, the key files and the conventions', () => {
  const r = plan.planInput({
    proc, brief: 'BRIEF {turns} {tasks}', issue: 'BODY',
    doneWhen: [{ n: 1, text: 'one' }, { n: 2, text: 'two' }],
    keyFiles: [{ path: 'a.js', text: 'AAA' }, { path: 'gone.js', text: null }],
    conventions: [{ read: 'docs/c.md', text: 'CONV' }],
  });
  const at = (s) => r.text.indexOf(s);
  const head = `BRIEF 30 ${proc.limits.medium.tasks}`;
  assert.ok(at(head) === 0);
  const order = [head, 'BODY', '1. one', '#### a.js', '## Conventions', '#### docs/c.md'].map(at);
  assert.deepStrictEqual(order, [...order].sort((a, b) => a - b));
  assert.ok(order.every((i) => i >= 0));
  assert.strictEqual(r.text.split('\n').filter((l) => l === 'Not in the working copy: gone.js').length, 1);
  assert.ok(!r.text.includes('#### gone.js'));
  assert.deepStrictEqual(r.parts.map((p) => p.kind), ['brief', 'issue', 'done-when', 'key-file', 'key-file', 'convention']);
  // each heading line belongs to the part it introduces; the missing-file line is a key-file part with no name
  assert.deepStrictEqual(r.parts[3], { kind: 'key-file', name: 'a.js', chars: '\n\n## Key files\n#### a.js\nAAA'.length });
  assert.deepStrictEqual(r.parts[4], { kind: 'key-file', chars: '\n\nNot in the working copy: gone.js'.length });
  assert.strictEqual(r.parts[5].chars, '\n\n## Conventions\n#### docs/c.md\nCONV'.length);
  assert.strictEqual(r.parts.reduce((n, p) => n + p.chars, 0), r.text.length);
  assert.match(r.sha256, /^[0-9a-f]{64}$/);
  assert.strictEqual(r.sha256, require('node:crypto').createHash('sha256').update(r.text).digest('hex'));
});

test('AC2: planInput leaves out the convention part and section when there is none, and refuses a convention over the limit', () => {
  const r = plan.planInput({ proc, brief: 'B', issue: 'I', doneWhen: [], keyFiles: [], conventions: [] });
  assert.deepStrictEqual(r.parts.map((p) => p.kind), ['brief', 'issue', 'done-when']);
  assert.ok(!r.text.includes('## Conventions'));
  assert.strictEqual(r.parts.reduce((n, p) => n + p.chars, 0), r.text.length);
  const onlyMissing = plan.planInput({ proc, brief: 'B', issue: 'I', doneWhen: [], keyFiles: [{ path: 'gone.js', text: null }], conventions: [] });
  assert.ok(onlyMissing.text.endsWith('\n\n## Key files\nNot in the working copy: gone.js'), onlyMissing.text);
  assert.deepStrictEqual(onlyMissing.parts[3], { kind: 'key-file', chars: '\n\n## Key files\nNot in the working copy: gone.js'.length });
  assert.strictEqual(onlyMissing.parts.reduce((n, p) => n + p.chars, 0), onlyMissing.text.length);
  assert.throws(
    () => plan.planInput({ proc, brief: 'B', issue: 'I', doneWhen: [], keyFiles: [], conventions: [{ read: 'c.md', text: 'x'.repeat(16001) }] }),
    { message: 'convention is 16001 characters; the limit is 16000', code: plan.PLAN_MATERIAL_OVER },
  );
});

test("planInput hands the maintainer's note last, as a note part sized like the others, and refuses one over its limit", () => {
  const base = { proc, brief: 'B', issue: 'I', doneWhen: [{ n: 1, text: 'one' }], keyFiles: [{ path: 'a.js', text: 'A' }], conventions: [{ read: 'c.md', text: 'C' }] };
  const r = plan.planInput({ ...base, note: 'plan the parser first' });
  assert.ok(r.text.endsWith("\n\n## The maintainer's note\nplan the parser first"), r.text);
  assert.deepStrictEqual(r.parts.at(-1), { kind: 'note', chars: "\n\n## The maintainer's note\nplan the parser first".length });
  assert.strictEqual(r.parts.reduce((n, p) => n + p.chars, 0), r.text.length);
  const deputy = plan.planInput({ ...base, note: [{ read: 'The deputy', text: 'split it' }] });
  assert.ok(deputy.text.endsWith("## The maintainer's note\n#### The deputy\nsplit it"), deputy.text);
  for (const none of [undefined, '', []]) assert.deepStrictEqual(plan.planInput({ ...base, note: none }), plan.planInput(base));
  assert.throws(() => plan.planInput({ ...base, note: 'n'.repeat(2001) }), { message: 'note is 2001 characters; the limit is 2000', code: plan.PLAN_MATERIAL_OVER });
});

test('planInput fills the brief with the limits a reply is refused for', () => {
  const r = plan.planInput({ proc, brief: '{turns} {tasks} {titleMax} {wordsMax} {planChars}', issue: 'I', doneWhen: [], keyFiles: [], conventions: [] });
  const { PLAN_TITLE_MAX, PLAN_WORDS_MAX } = require(path.join(LIB, 'shapes'));
  assert.ok(r.text.startsWith(`30 ${proc.limits.medium.tasks} ${PLAN_TITLE_MAX} ${PLAN_WORDS_MAX} ${proc.limits.medium.plan}\n`), r.text);
});

test('planInput: a missing text adds a missing part under its heading; none adds nothing', () => {
  const base = { proc, brief: 'B', issue: 'I', doneWhen: [{ n: 1, text: 'one' }], keyFiles: [{ path: 'a.js', text: 'A' }], conventions: [], note: 'N' };
  const r = plan.planInput({ ...base, missing: 'done-when line 2' });
  assert.ok(r.text.endsWith("\n\n## The maintainer's note\nN\n\n## What the last plan missed\ndone-when line 2"), r.text);
  assert.deepStrictEqual(r.parts.at(-1), { kind: 'missing', chars: '\n\n## What the last plan missed\ndone-when line 2'.length });
  assert.strictEqual(r.parts.reduce((n, p) => n + p.chars, 0), r.text.length);
  for (const none of [undefined, '', []]) assert.deepStrictEqual(plan.planInput({ ...base, missing: none }), plan.planInput(base));
  assert.throws(() => plan.planInput({ ...base, missing: 'm'.repeat(2001) }), { message: 'missing is 2001 characters; the limit is 2000', code: plan.PLAN_MATERIAL_OVER });
});

test('AC4.1: planInput with refused adds a last refused part under its heading; none adds nothing', () => {
  const base = { proc, brief: 'B', issue: 'I', doneWhen: [{ n: 1, text: 'one' }], keyFiles: [{ path: 'a.js', text: 'A' }], conventions: [], note: 'N', missing: 'M' };
  const r = plan.planInput({ ...base, refused: 'task 2 title too long' });
  const part = '\n\n## Why your last reply was refused\ntask 2 title too long';
  assert.ok(r.text.endsWith(part), r.text);
  assert.deepStrictEqual(r.parts.at(-1), { kind: 'refused', chars: part.length });
  assert.strictEqual(r.parts.reduce((n, x) => n + x.chars, 0), r.text.length);
  for (const none of [undefined, '']) {
    const q = plan.planInput({ ...base, refused: none });
    assert.ok(!q.parts.some((x) => x.kind === 'refused'));
    assert.deepStrictEqual(q, plan.planInput(base));
  }
});

test('AC4.2: splitInput with refused adds the same last part', () => {
  const base = { proc, brief: 'B', plan: aPlan(2), n: 1, doneWhen: [{ n: 1, text: 'one' }], files: [{ path: 'a.js', text: 'AAA' }] };
  const r = plan.splitInput({ ...base, refused: 'bad needs' });
  const part = '\n\n## Why your last reply was refused\nbad needs';
  assert.ok(r.text.endsWith(part), r.text);
  assert.deepStrictEqual(r.parts.at(-1), { kind: 'refused', chars: part.length });
  assert.strictEqual(r.parts.reduce((n, x) => n + x.chars, 0), r.text.length);
  assert.ok(!plan.splitInput(base).parts.some((x) => x.kind === 'refused'));
});

test('splitInput with workLeft adds a work-left part after the task\'s files; without it the parts are unchanged', () => {
  const base = { proc, brief: 'B', plan: aPlan(2), n: 1, doneWhen: [{ n: 1, text: 'one' }], files: [{ path: 'a.js', text: 'AAA' }] };
  const r = plan.splitInput({ ...base, workLeft: 'finish the parser' });
  assert.deepStrictEqual(r.parts.map((p) => p.kind), ['brief', 'done-when', 'plan', 'task', 'task-files', 'work-left']);
  assert.ok(r.text.includes('## What the build visits left undone'), r.text);
  assert.ok(r.text.endsWith('finish the parser'), r.text);
  for (const none of [undefined, '']) {
    assert.deepStrictEqual(plan.splitInput({ ...base, workLeft: none }), plan.splitInput(base));
  }
  assert.deepStrictEqual(plan.splitInput(base).parts.map((p) => p.kind), ['brief', 'done-when', 'plan', 'task', 'task-files']);
});

test("a workLeft over plan.split's work-left material is refused", () => {
  const base = { proc, brief: 'B', plan: aPlan(2), n: 1, doneWhen: [], files: [] };
  const limit = plan.splitStep(proc).material['work-left'];
  assert.strictEqual(limit, 2000);
  assert.throws(() => plan.splitInput({ ...base, workLeft: 'x'.repeat(limit + 1) }), { code: plan.PLAN_MATERIAL_OVER });
  assert.doesNotThrow(() => plan.splitInput({ ...base, workLeft: 'x'.repeat(limit) }));
});

test('refusalOf reads a refused reply\'s why cut to PLAN_REFUSED_MAX, and null for a passed reply, a dead or silent worker, or a ceiling', () => {
  assert.strictEqual(plan.PLAN_REFUSED_MAX, 2000);
  assert.strictEqual(plan.refusalOf({ outcome: 'ended', reply: { ok: false, why: 'short' } }), 'short');
  assert.strictEqual(plan.refusalOf({ outcome: 'ended', reply: { ok: false, why: 'x'.repeat(3000) } }).length, 2000);
  for (const r of [{ outcome: 'ended', reply: { ok: true, plan: aPlan() } }, { outcome: 'ended', reply: null }, { outcome: 'died', reply: null }, { outcome: 'interrupted', reply: null }, { outcome: 'ceiling' }]) {
    assert.strictEqual(plan.refusalOf(r), null);
  }
  for (const why of [undefined, '', 42]) {
    assert.strictEqual(plan.refusalOf({ outcome: 'ended', reply: { ok: false, why } }), 'the reply was refused with no reason given');
  }
});

test("splitInput: parts are brief, done-when, plan, task, then the task's files as a list of paths and sizes, never their text", () => {
  const thePlan = aPlan(3);
  const r = plan.splitInput({ proc, brief: 'BRIEF {turns}', plan: thePlan, n: 2, doneWhen: [{ n: 1, text: 'one' }], files: [{ path: 'a.js', text: 'AAA' }, { path: 'gone.js', text: null }] });
  assert.deepStrictEqual(r.parts.map((p) => p.kind), ['brief', 'done-when', 'plan', 'task', 'task-files']);
  assert.ok(r.text.startsWith('BRIEF 30\n\n## Done-when lines\n1. one'), r.text);
  const listing = "\n\n## The task's files\n- a.js: 3 characters\n- gone.js: not in the working copy";
  assert.ok(r.text.endsWith(`\n\n## The plan\n${JSON.stringify(thePlan)}\n\n## The task to split\nTask 2${listing}`), r.text);
  assert.ok(!r.text.includes('AAA'), "a file's text is never sent");
  assert.deepStrictEqual(r.parts[4], { kind: 'task-files', chars: listing.length });
  assert.strictEqual(r.parts.reduce((n, p) => n + p.chars, 0), r.text.length);
  assert.strictEqual(r.sha256, require('node:crypto').createHash('sha256').update(r.text).digest('hex'));
  const huge = { v: 1, tasks: [{ ...aTask(1), title: 't'.repeat(17000) }] };
  assert.throws(() => plan.splitInput({ proc, brief: 'B', plan: huge, n: 1, doneWhen: [], files: [] }), { code: plan.PLAN_MATERIAL_OVER });
  // a large file is one line of the list: the visit stays small
  const big = plan.splitInput({ proc, brief: 'B', plan: thePlan, n: 1, doneWhen: [], files: [{ path: 'big.js', text: 'x'.repeat(95000) }] });
  assert.ok(big.text.endsWith("## The task's files\n- big.js: 95000 characters"), big.text);
  // a list over plan.split's task-files material is refused as the plan is
  const limit = plan.splitStep(proc).material['task-files'];
  const many = Array.from({ length: Math.ceil(limit / 20) + 1 }, (_, i) => ({ path: `src/file-${String(i).padStart(4, '0')}.js`, text: 'x' }));
  assert.throws(() => plan.splitInput({ proc, brief: 'B', plan: thePlan, n: 1, doneWhen: [], files: many }), { code: plan.PLAN_MATERIAL_OVER });
});

test("splitVisit: the task's files are listed with their sizes, so a large file fits; a visit over plan.split's share does not fit", (t) => {
  const dir = tmp();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, 'a.js'), 'x'.repeat(10));
  fs.writeFileSync(path.join(dir, 'big.js'), 'x'.repeat(200000));
  const small = plan.splitVisit({ proc, plan: aPlan(2), n: 1, doneWhen: [{ n: 1, text: 'one' }], workDir: dir });
  assert.strictEqual(small.fits, true);
  assert.strictEqual(small.input.parts[0].kind, 'brief');
  assert.deepStrictEqual(Object.keys(small.size), ['tokens', 'may', 'parts']);
  const bigPlan = { v: 1, tasks: [{ ...aTask(1), files: ['big.js'] }] };
  const big = plan.splitVisit({ proc, plan: bigPlan, n: 1, doneWhen: [{ n: 1, text: 'one' }], workDir: dir });
  assert.strictEqual(big.fits, true, 'a 200000-character file is one line of the list');
  assert.ok(big.input.text.endsWith('- big.js: 200000 characters'), big.input.text);
  const longLines = plan.splitVisit({ proc, plan: aPlan(2), n: 1, doneWhen: [{ n: 1, text: 'w'.repeat(200000) }], workDir: dir });
  assert.strictEqual(longLines.fits, false);
  assert.ok(longLines.size.tokens > longLines.size.may);
  assert.throws(() => plan.splitVisit({ proc, plan: aPlan(2), n: 5, doneWhen: [], workDir: dir }), /no task 5/);
});

test('runSplit: launched read-only as split-7-1, a valid reply passes with the changed plan, splitEnd reads it as planEnd does', async (t) => {
  const w = world(t);
  const two = aPlan(2);
  const reply = { v: 1, tasks: [aTask(1), { ...aTask(2), doneWhen: [1] }] };
  const r = await plan.runSplit({ ctx: w.ctx({ launchWorker: w.launcher(result(JSON.stringify(reply))) }), try: 1, input: 'IN', plan: aPlan(1), n: 1, doneWhen: DONE_WHEN });
  assert.strictEqual(w.launches[0].opts.name, 'split-7-1');
  assert.deepStrictEqual(w.launches[0].opts.step.tools, ['Read', 'Grep', 'Glob']);
  assert.deepStrictEqual(plan.splitEnd(r), { passed: true, plan: { v: 1, tasks: reply.tasks } });
  const bad = await plan.runSplit({ ctx: w.ctx({ launchWorker: w.launcher(result('nope')) }), try: 2, input: 'IN', plan: two, n: 1, doneWhen: DONE_WHEN });
  assert.strictEqual(plan.splitEnd(bad).entry.card, 'invalid');
});

test('planStep returns the plan.write worker step and names it when the process has none', () => {
  assert.strictEqual(plan.planStep(proc).brief, 'plan');
  const noPlan = { ...proc, stations: { ...proc.stations, plan: proc.stations.plan.filter((s) => s.step !== 'write') } };
  assert.throws(() => plan.planStep(noPlan), { message: 'the process has no plan.write worker step' });
});

test('keyFileTexts returns a held file and null for every path it does not hold', (t) => {
  const work = tmp();
  const outside = tmp();
  fs.writeFileSync(path.join(work, 'held.js'), 'HELD');
  fs.mkdirSync(path.join(work, 'dir'));
  fs.writeFileSync(path.join(outside, 'secret.txt'), 'SECRET');
  let linked = true;
  try { fs.symlinkSync(path.join(outside, 'secret.txt'), path.join(work, 'link.txt')); } catch { linked = false; }
  const paths = ['held.js', '../x', path.join(outside, 'secret.txt'), 'missing.js', 'dir', 'a/../held.js'];
  if (linked) paths.push('link.txt');
  else t.diagnostic('no symlink on this host: the link-out-of-the-copy case is not run');
  const got = plan.keyFileTexts(work, paths);
  assert.deepStrictEqual(got.map((k) => k.path), paths);
  assert.strictEqual(got[0].text, 'HELD');
  for (const k of got.slice(1)) assert.strictEqual(k.text, null, k.path);
  t.after(() => { fs.rmSync(work, { recursive: true, force: true }); fs.rmSync(outside, { recursive: true, force: true }); });
});

test('planVisit builds the visit both callers send: the brief, the done-when lines, the key files read from the copy, and its size', (t) => {
  const work = tmp();
  t.after(() => fs.rmSync(work, { recursive: true, force: true }));
  fs.writeFileSync(path.join(work, 'a.js'), 'AAA');
  const issue = '## Acceptance Criteria\n\n- one\n- two\n';
  const v = plan.planVisit({ proc, issue, workDir: work, keyFiles: ['a.js', 'gone.js'], conventions: [] });
  const brief = readText(path.join(shapes.BRIEFS_DIR, 'plan.md'));
  const doneWhen = plan.doneWhenLines(issue);
  assert.deepStrictEqual(v.doneWhen, doneWhen);
  assert.deepStrictEqual(v.input, plan.planInput({ proc, brief, issue, doneWhen, keyFiles: plan.keyFileTexts(work, ['a.js', 'gone.js']), conventions: [] }));
  assert.deepStrictEqual({ fits: v.fits, size: v.size }, plan.sizePlanVisit({ proc, parts: v.input.parts }));
  assert.ok(v.input.text.includes('#### a.js\nAAA') && v.input.text.includes('Not in the working copy: gone.js'));
});

test('planVisit and splitVisit with refused size the visit with the refused part last', (t) => {
  const work = tmp();
  t.after(() => fs.rmSync(work, { recursive: true, force: true }));
  fs.writeFileSync(path.join(work, 'a.js'), 'AAA');
  const pv = plan.planVisit({ proc, issue: '## Acceptance Criteria\n\n- one\n', workDir: work, keyFiles: ['a.js'], conventions: [], refused: 'some reason' });
  assert.strictEqual(pv.input.parts.at(-1).kind, 'refused');
  assert.strictEqual(pv.size.parts.at(-1).kind, 'refused');
  assert.strictEqual(pv.size.parts.length, pv.input.parts.length);
  const sv = plan.splitVisit({ proc, plan: aPlan(2), n: 1, doneWhen: [{ n: 1, text: 'one' }], workDir: work, refused: 'some reason' });
  assert.strictEqual(sv.input.parts.at(-1).kind, 'refused');
  assert.strictEqual(sv.size.parts.at(-1).kind, 'refused');
});

// The largest done-when text that still fits without the reasons; the 2000-character reasons then push the visit over.
const edgeText = (fitsWith) => {
  let lo = 0;
  let hi = 400000;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (fitsWith('w'.repeat(mid))) lo = mid; else hi = mid - 1;
  }
  return 'w'.repeat(lo);
};

test('planVisit and splitVisit: reasons that make the visit too large are dropped and the visit is sent without them; reasons that fit stay', (t) => {
  const work = tmp();
  t.after(() => fs.rmSync(work, { recursive: true, force: true }));
  fs.writeFileSync(path.join(work, 'a.js'), 'AAA');
  const reasons = 'r'.repeat(plan.PLAN_REFUSED_MAX);
  const issueOf = (w) => `## Acceptance Criteria\n\n- ${w}\n`;
  const pw = edgeText((w) => plan.planVisit({ proc, issue: issueOf(w), workDir: work, keyFiles: ['a.js'], conventions: [] }).fits);
  const pv = plan.planVisit({ proc, issue: issueOf(pw), workDir: work, keyFiles: ['a.js'], conventions: [], refused: reasons });
  assert.strictEqual(pv.fits, true);
  assert.ok(!pv.input.parts.some((x) => x.kind === 'refused') && !pv.input.text.includes(reasons));
  assert.ok(!pv.size.parts.some((x) => x.kind === 'refused'));
  const sw = edgeText((w) => plan.splitVisit({ proc, plan: aPlan(2), n: 1, doneWhen: [{ n: 1, text: w }], workDir: work }).fits);
  const sv = plan.splitVisit({ proc, plan: aPlan(2), n: 1, doneWhen: [{ n: 1, text: sw }], workDir: work, refused: reasons });
  assert.strictEqual(sv.fits, true);
  assert.ok(!sv.input.parts.some((x) => x.kind === 'refused') && !sv.input.text.includes(reasons));
  const kept = plan.planVisit({ proc, issue: issueOf('one'), workDir: work, keyFiles: ['a.js'], conventions: [], refused: reasons });
  assert.strictEqual(kept.input.parts.at(-1).kind, 'refused');
  const keptSplit = plan.splitVisit({ proc, plan: aPlan(2), n: 1, doneWhen: [{ n: 1, text: 'one' }], workDir: work, refused: reasons });
  assert.strictEqual(keptSplit.input.parts.at(-1).kind, 'refused');
});

test('splitVisit passes workLeft through, and sends the split without it when the visit does not fit with it', (t) => {
  const work = tmp();
  t.after(() => fs.rmSync(work, { recursive: true, force: true }));
  fs.writeFileSync(path.join(work, 'a.js'), 'AAA');
  const left = 'k'.repeat(plan.splitStep(proc).material['work-left']);
  const run = (w, workLeft) => plan.splitVisit({ proc, plan: aPlan(2), n: 1, doneWhen: [{ n: 1, text: w }], workDir: work, workLeft });
  const passed = run('one', 'Open: the parser');
  assert.ok(passed.input.text.includes('Open: the parser'));
  assert.strictEqual(passed.input.parts.some((p) => p.kind === 'work-left'), true);
  const sw = edgeText((w) => run(w, undefined).fits);
  const v = run(sw, left);
  assert.strictEqual(v.fits, true);
  assert.ok(!v.input.parts.some((p) => p.kind === 'work-left') && !v.input.text.includes(left));
  const none = run(sw, undefined);
  assert.deepStrictEqual(v.input, none.input);
});

test('splitVisit drops refused before workLeft: refused alone dropped keeps the work-left part; both dropped when that is still too large', (t) => {
  const work = tmp();
  t.after(() => fs.rmSync(work, { recursive: true, force: true }));
  fs.writeFileSync(path.join(work, 'a.js'), 'AAA');
  const left = 'k'.repeat(plan.splitStep(proc).material['work-left']);
  const reasons = 'r'.repeat(plan.PLAN_REFUSED_MAX);
  const run = (w, refused, workLeft) => plan.splitVisit({ proc, plan: aPlan(2), n: 1, doneWhen: [{ n: 1, text: w }], workDir: work, refused, workLeft });
  // (a) fits with workLeft but not with refused on top: refused goes, workLeft stays
  const wa = edgeText((w) => { const r = run(w, undefined, left); return r.fits && r.input.parts.some((p) => p.kind === 'work-left'); });
  const a = run(wa, reasons, left);
  assert.strictEqual(a.fits, true);
  assert.ok(!a.input.parts.some((p) => p.kind === 'refused'));
  assert.ok(a.input.parts.some((p) => p.kind === 'work-left') && a.input.text.includes(left));
  // (b) fits only with neither: both go
  const wb = edgeText((w) => run(w, undefined, undefined).fits);
  const b = run(wb, reasons, left);
  assert.strictEqual(b.fits, true);
  assert.ok(!b.input.parts.some((p) => p.kind === 'refused' || p.kind === 'work-left'));
  assert.deepStrictEqual(b.input, run(wb, undefined, undefined).input);
});

test('planVisit and splitVisit: a visit too large even without the reasons comes back not fitting', (t) => {
  const work = tmp();
  t.after(() => fs.rmSync(work, { recursive: true, force: true }));
  fs.writeFileSync(path.join(work, 'a.js'), 'AAA');
  const reasons = 'r'.repeat(plan.PLAN_REFUSED_MAX);
  const big = 'w'.repeat(400000);
  const pv = plan.planVisit({ proc, issue: `## Acceptance Criteria\n\n- ${big}\n`, workDir: work, keyFiles: ['a.js'], conventions: [], refused: reasons });
  assert.strictEqual(pv.fits, false);
  assert.ok(!pv.input.parts.some((x) => x.kind === 'refused'));
  const sv = plan.splitVisit({ proc, plan: aPlan(2), n: 1, doneWhen: [{ n: 1, text: big }], workDir: work, refused: reasons });
  assert.strictEqual(sv.fits, false);
  assert.ok(!sv.input.parts.some((x) => x.kind === 'refused'));
});

test('sizePlanVisit names the large part and says whether the visit fits', () => {
  const big = plan.sizePlanVisit({ proc, parts: [{ kind: 'brief', chars: 3 }, { kind: 'key-file', name: 'big.js', chars: 300000 }] });
  assert.strictEqual(big.fits, false);
  assert.deepStrictEqual(big.size.parts, [{ kind: 'brief', tokens: 1 }, { kind: 'key-file', name: 'big.js', tokens: 100000 }]);
  assert.strictEqual(big.size.tokens, 100001);
  assert.strictEqual(big.size.may, 60000);
  const small = plan.sizePlanVisit({ proc, parts: [{ kind: 'brief', chars: 300 }] });
  assert.strictEqual(small.fits, true);
});

test('parsePlan takes the reply as bare JSON and checks it against the done-when lines', () => {
  const limits = proc.limits;
  const doneWhen = [{ n: 1, text: 'x' }];
  assert.strictEqual(plan.parsePlan('not json', { doneWhen, limits }).ok, false);
  assert.strictEqual(plan.parsePlan(null, { doneWhen, limits }).ok, false);
  const fenced = '```json\n' + JSON.stringify(aPlan()) + '\n```';
  assert.strictEqual(plan.parsePlan(fenced, { doneWhen, limits }).ok, false);
  const nine = plan.parsePlan(` ${JSON.stringify(aPlan(9))}\n`, { doneWhen, limits });
  assert.strictEqual(nine.ok, true);
  assert.strictEqual(nine.plan.tasks.length, 9);
  const missing = plan.parsePlan(JSON.stringify({ v: 1, tasks: [{ ...aTask(1), doneWhen: [5] }] }), { doneWhen: [1, 2, 3, 4].map((n) => ({ n, text: 'x' })), limits });
  assert.strictEqual(missing.ok, false);
  assert.match(missing.why, /doneWhen/);
});

test('AC12: scrubPlan scrubs, redacts and cuts each title and need, and leaves files and tests alone', () => {
  const scrub = (t) => t.split('/HOME').join('~');
  const p = aPlan(1);
  p.tasks[0].title = 'edit /HOME/x';
  p.tasks[0].files = ['/HOME/kept.js'];
  p.tasks[0].tests = ['node --test /HOME/t.js'];
  p.tasks[0].needs = [{ word: 'other', words: 'password="two words', doneWhen: [1] }, { word: 'other', words: 'use sk-abc123 here', doneWhen: [1] }];
  const out = plan.scrubPlan(p, scrub);
  assert.strictEqual(out.tasks[0].title, 'edit ~/x');
  assert.strictEqual(out.tasks[0].needs[0].words, plan.CANNOT_SHOW);
  assert.strictEqual(out.tasks[0].needs[1].words, 'use [redacted] here');
  assert.deepStrictEqual(out.tasks[0].files, ['/HOME/kept.js']);
  assert.deepStrictEqual(out.tasks[0].tests, ['node --test /HOME/t.js']);
  assert.strictEqual(p.tasks[0].title, 'edit /HOME/x', 'the plan handed in is not changed');
  const withheld = aPlan(1);
  withheld.tasks[0].title = 'password="two words';
  assert.strictEqual(plan.scrubPlan(withheld, (t) => t).tasks[0].title, 'a text that cannot be shown');
  const long = aPlan(1);
  long.tasks[0].title = 'y'.repeat(130);
  assert.strictEqual(plan.scrubPlan(long, (t) => t).tasks[0].title.length, 120);
});

const LONG = 'word '.repeat(30).trimEnd();
const limitsOf = () => proc.limits;
const DW1 = [{ n: 1, text: 'x' }];

test('AC1.1 AC1.2 AC1.3: parsePlan accepts a reply whose only faults are over-long titles, shortening each at a word boundary and keeping titleFull', () => {
  const p = aPlan(2);
  p.tasks[0].title = LONG;
  p.tasks[1].title = 'short';
  const r = plan.parsePlan(JSON.stringify(p), { doneWhen: DW1, limits: limitsOf() });
  assert.strictEqual(r.ok, true, r.why);
  const t = r.plan.tasks[0];
  assert.ok(t.title.length <= 120);
  assert.ok(t.title.endsWith('…'));
  const head = t.title.slice(0, -1);
  assert.strictEqual(t.title, 'word '.repeat(24).trimEnd() + '…');
  assert.ok(LONG.startsWith(head));
  assert.strictEqual(LONG[head.length], ' ');
  assert.strictEqual(t.titleFull, LONG);
  assert.ok(!('titleFull' in r.plan.tasks[1]));
});

test('Review Focus 1: a title of exactly 120 characters is kept as is, with no titleFull (guard)', () => {
  const p = aPlan(1);
  p.tasks[0].title = 'a'.repeat(120);
  const r = plan.parsePlan(JSON.stringify(p), { doneWhen: DW1, limits: limitsOf() });
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.plan.tasks[0].title, 'a'.repeat(120));
  assert.ok(!('titleFull' in r.plan.tasks[0]));
});

test('Review Focus 2: a title with no whitespace in its first half is cut hard to 119 characters and …', () => {
  for (const [title, want] of [['x'.repeat(200), 'x'.repeat(119) + '…'], ['x'.repeat(30) + ' ' + 'y'.repeat(169), 'x'.repeat(30) + '…']]) {
    const p = aPlan(1);
    p.tasks[0].title = title;
    const r = plan.parsePlan(JSON.stringify(p), { doneWhen: DW1, limits: limitsOf() });
    assert.strictEqual(r.ok, true);
    assert.strictEqual(r.plan.tasks[0].title, want);
  }
});

test('AC1.3: a reply task carrying its own titleFull is refused, by parsePlan and by parseSplit replacement tasks', () => {
  const p = aPlan(1);
  p.tasks[0].titleFull = 'planner wrote this';
  const r = plan.parsePlan(JSON.stringify(p), { doneWhen: DW1, limits: limitsOf() });
  assert.strictEqual(r.ok, false);
  assert.match(r.why, /tasks\[0\]\.titleFull is written by the engine/);
  const s = plan.parseSplit(JSON.stringify({ v: 1, tasks: [{ ...aTask(1), titleFull: 'x' }] }), { plan: aPlan(2), n: 1, doneWhen: DW1, limits: limitsOf() });
  assert.strictEqual(s.ok, false);
  assert.match(s.why, /tasks\[0\]\.titleFull is written by the engine/);
});

test('a title whose only whitespace is in its second half is cut hard to 119 characters, not at that space', () => {
  const p = aPlan(1);
  p.tasks[0].title = 'x'.repeat(100) + ' ' + 'y'.repeat(99);
  const r = plan.parsePlan(JSON.stringify(p), { doneWhen: DW1, limits: limitsOf() });
  assert.strictEqual(r.ok, true, r.why);
  assert.strictEqual(r.plan.tasks[0].title, 'x'.repeat(100) + ' ' + 'y'.repeat(18) + '…');
});

test('parseSplit numbers a replacement task carrying titleFull by its place in the changed plan, as the other errors do', () => {
  const s = plan.parseSplit(JSON.stringify({ v: 1, tasks: [{ ...aTask(3), titleFull: 'x', doneWhen: [9] }] }), { plan: aPlan(3), n: 3, doneWhen: DW1, limits: limitsOf() });
  assert.strictEqual(s.ok, false);
  assert.match(s.why, /tasks\[2\]\.titleFull is written by the engine/);
  assert.match(s.why, /tasks\[2\]\.doneWhen/);
  assert.doesNotMatch(s.why, /tasks\[0\]/);
});

test('a title with only leading whitespace in its first half is cut hard, never to a bare ellipsis', () => {
  const p = aPlan(1);
  p.tasks[0].title = ' ' + 'x'.repeat(200);
  const r = plan.parsePlan(JSON.stringify(p), { doneWhen: DW1, limits: limitsOf() });
  assert.strictEqual(r.ok, true, r.why);
  assert.strictEqual(r.plan.tasks[0].title, (' ' + 'x'.repeat(200)).slice(0, 119) + '…');
});

test('parseSplit: a plan that fits only until titleFull is added is refused and why names the plan limit', () => {
  const reply = JSON.stringify({ v: 1, tasks: [{ ...aTask(1), title: LONG }] });
  const base = plan.parseSplit(reply, { plan: aPlan(2), n: 1, doneWhen: DW1, limits: limitsOf() });
  assert.strictEqual(base.ok, true);
  const unfitted = JSON.stringify({ v: 1, tasks: [{ ...base.plan.tasks[0], title: LONG, titleFull: undefined }, base.plan.tasks[1]] }).length;
  const limits = { ...proc.limits, medium: { ...proc.limits.medium, plan: unfitted + 5 } };
  const r = plan.parseSplit(reply, { plan: aPlan(2), n: 1, doneWhen: DW1, limits });
  assert.strictEqual(r.ok, false);
  assert.match(r.why, /plan is longer than/);
  assert.match(r.why, /tasks\[0\]\.title must be/);
});

test('AC2.1: parseSplit accepts replacement tasks whose only fault is an over-long title', () => {
  const r = plan.parseSplit(JSON.stringify({ v: 1, tasks: [{ ...aTask(1), title: LONG }] }), { plan: aPlan(2), n: 1, doneWhen: DW1, limits: limitsOf() });
  assert.strictEqual(r.ok, true, r.why);
  assert.ok(r.plan.tasks[0].title.length <= 120);
  assert.strictEqual(r.plan.tasks[0].titleFull, LONG);
});

test('AC3.1 Review Focus 3: a long title beside another fault is refused and why names both (guard)', () => {
  const p = aPlan(1);
  p.tasks[0].title = LONG;
  p.tasks[0].doneWhen = [9];
  const r = plan.parsePlan(JSON.stringify(p), { doneWhen: DW1, limits: limitsOf() });
  assert.strictEqual(r.ok, false);
  assert.match(r.why, /tasks\[0\]\.title must be/);
  assert.match(r.why, /tasks\[0\]\.doneWhen/);
  const e = aPlan(1);
  e.tasks[0].title = '';
  assert.strictEqual(plan.parsePlan(JSON.stringify(e), { doneWhen: DW1, limits: limitsOf() }).ok, false);
});

test('Review Focus 4: a reply over the plan\'s character limit with a long title is refused (guard)', () => {
  const p = aPlan(1);
  p.tasks[0].title = LONG;
  const text = JSON.stringify(p);
  const limits = { ...proc.limits, medium: { ...proc.limits.medium, plan: text.length - 1 } };
  const r = plan.parsePlan(text, { doneWhen: DW1, limits });
  assert.strictEqual(r.ok, false);
  assert.match(r.why, /plan is longer than/);
});

test('AC7.1 AC7.2: validatePlan accepts a non-empty string titleFull and refuses an empty or non-string one; readPlan reads it', (t) => {
  const withFull = (v) => ({ ...aPlan(1), tasks: [{ ...aTask(1), titleFull: v }] });
  assert.strictEqual(shapes.validatePlan(withFull('full text'), { doneWhenCount: 1 }).ok, true);
  for (const bad of ['', 3]) {
    const v = shapes.validatePlan(withFull(bad), { doneWhenCount: 1 });
    assert.strictEqual(v.ok, false);
    assert.match(v.errors.join(';'), /tasks\[0\]\.titleFull/);
  }
  const dir = tmp();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  plan.writePlan(dir, withFull('full text'));
  assert.deepStrictEqual(plan.readPlan(dir, { doneWhenCount: 1 }), withFull('full text'));
});

test('AC8.1: scrubPlan scrubs and redacts titleFull and does not cut it', () => {
  const p = aPlan(1);
  p.tasks[0].titleFull = 'edit /HOME/x ' + 'z'.repeat(300);
  const out = plan.scrubPlan(p, (t) => t.split('/HOME').join('~'));
  assert.ok(out.tasks[0].titleFull.startsWith('edit ~/x '));
  assert.ok(out.tasks[0].titleFull.length > 120);
  p.tasks[0].titleFull = 'password="two words';
  assert.strictEqual(plan.scrubPlan(p, (t) => t).tasks[0].titleFull, plan.CANNOT_SHOW);
});

test('AC9.1: the plan brief says a title over its limit is shortened and any other broken limit refuses the reply', () => {
  const brief = readText(path.join(shapes.BRIEFS_DIR, 'plan.md'));
  assert.ok(brief.includes('A title over its limit is shortened'));
  assert.ok(brief.includes('any other limit is refused and uses a try'));
});

test('the plan brief says what a need is for and names the paths no worker writes', () => {
  const brief = readText(path.join(shapes.BRIEFS_DIR, 'plan.md'));
  assert.ok(brief.includes('a need gives the whole item back'));
  assert.ok(brief.includes('A path guarded at Merge is written by a worker and is no need'));
  for (const p of ['.claude/skills', '.claude/hooks', '.claude/agents', '.claude/commands', '.git']) assert.ok(brief.includes(p), p);
  assert.ok(brief.length <= proc.fit.briefs.plan * proc.fit.charsPerToken, `${brief.length} characters`);
});

test('readPlan is null when absent, refuses an invalid file, and round-trips a valid plan', (t) => {
  const dir = tmp();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const opts = { doneWhenCount: 1 };
  assert.strictEqual(plan.readPlan(dir, opts), null);
  plan.writePlan(dir, { v: 2 });
  assert.throws(() => plan.readPlan(dir, opts), (err) => err.name === 'CheckpointError' && err.code === 'CHECKPOINT_INVALID');
  plan.writePlan(dir, aPlan(2));
  assert.deepStrictEqual(plan.readPlan(dir, opts), aPlan(2));
});

test('a reply just under the plan limit stays readable after its scrub lengthens it', (t) => {
  const dir = tmp();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const limit = proc.limits.medium.plan;
  const p = aPlan(1);
  p.tasks[0].title = 'password="two words';
  p.tasks[0].tests = ['x'.repeat(limit - JSON.stringify(p).length - 3)];
  assert.strictEqual(JSON.stringify(p).length, limit - 1);
  assert.strictEqual(plan.parsePlan(JSON.stringify(p), { doneWhen: [{ n: 1, text: 'a' }], limits: proc.limits }).ok, true);
  const kept = plan.scrubPlan(p, (s) => s);
  assert.strictEqual(kept.tasks[0].title, plan.CANNOT_SHOW);
  assert.ok(JSON.stringify(kept).length > limit);
  plan.writePlan(dir, kept);
  assert.deepStrictEqual(plan.readPlan(dir, { doneWhenCount: 1 }), kept);
});

// --- runPlan and planEnd: the planner's read-only launch -----------------------------------------------------------
const checkpointLib = require(path.join(LIB, 'checkpoint'));
const tries = require(path.join(LIB, 'tries'));
const EXAMPLE = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', '..', 'plugin', 'engine', 'examples', 'checkpoint.json'), 'utf8'));

function world(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'engine-plan-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const itemDir = path.join(root, 'items', 'widgets-7');
  fs.mkdirSync(path.join(itemDir, 'work'), { recursive: true });
  checkpointLib.writeCheckpoint(itemDir, { ...EXAMPLE, item: 'acme/widgets#7', startCard: null, starts: 0 });
  const launches = [];
  const launcher = (stream, outcome = 'ended') => async (opts) => {
    launches.push({ opts, startsOnDisk: checkpointLib.readCheckpoint(itemDir).starts });
    const outputFile = path.join(opts.outDir, `${opts.name}.out.jsonl`);
    fs.writeFileSync(outputFile, stream.map((o) => `${JSON.stringify(o)}\n`).join(''));
    return { outcome, reason: null, detail: null, block: null, tallyFile: null, outputFile };
  };
  const ctx = (extra = {}) => ({
    proc, itemDir, workDir: path.join(itemDir, 'work'), settingsDir: path.join(root, 's'), number: 7, title: 'Do a thing',
    account: 'primary', model: 'sonnet', exec: null, github: null, now: () => 1, ...extra,
  });
  return { itemDir, launches, launcher, ctx };
}
const result = (text) => [{ type: 'assistant', message: {} }, { type: 'result', subtype: 'success', is_error: false, result: text }];
const DONE_WHEN = [{ n: 1, text: 'one' }];

test('AC4: the planner is launched read-only, with no test command, starts on disk before the launch, named plan-7-1', async (t) => {
  const w = world(t);
  await plan.runPlan({ ctx: w.ctx({ launchWorker: w.launcher(result('x')) }), try: 1, input: 'IN', doneWhen: DONE_WHEN });
  const { opts, startsOnDisk } = w.launches[0];
  assert.deepStrictEqual(opts.step.tools, ['Read', 'Grep', 'Glob']);
  assert.strictEqual(opts.testCommand, null);
  assert.strictEqual(opts.input, 'IN');
  assert.strictEqual(opts.name, 'plan-7-1');
  assert.strictEqual(startsOnDisk, 1);
  assert.strictEqual(checkpointLib.readCheckpoint(w.itemDir).starts, 1);
});

test('runPlan: no checkpoint is a setup fault; a launcher that throws is one too', async (t) => {
  const w = world(t);
  const bare = fs.mkdtempSync(path.join(os.tmpdir(), 'engine-plan-bare-'));
  t.after(() => fs.rmSync(bare, { recursive: true, force: true }));
  const none = await plan.runPlan({ ctx: w.ctx({ itemDir: bare, launchWorker: async () => { throw new Error('launched without a checkpoint'); } }), try: 1, input: 'IN', doneWhen: DONE_WHEN });
  assert.strictEqual(none.setupFault, true);
  assert.match(none.detail, /no checkpoint on disk/);
  const w2 = world(t);
  const threw = await plan.runPlan({ ctx: w2.ctx({ launchWorker: async () => { throw new Error('boom\nmore'); } }), try: 1, input: 'IN', doneWhen: DONE_WHEN });
  assert.deepStrictEqual(threw, { setupFault: true, detail: 'boom' });
});

test('planEnd: a valid reply passes with the plan, a bad one is an invalid card, a ceiling is final', async (t) => {
  const w = world(t);
  const ok = await plan.runPlan({ ctx: w.ctx({ launchWorker: w.launcher(result(JSON.stringify(aPlan(1)))) }), try: 1, input: 'IN', doneWhen: DONE_WHEN });
  assert.strictEqual(ok.reply.ok, true);
  assert.deepStrictEqual(plan.planEnd(ok), { passed: true, plan: aPlan(1) });
  const bad = await plan.runPlan({ ctx: w.ctx({ launchWorker: w.launcher(result('not json')) }), try: 2, input: 'IN', doneWhen: DONE_WHEN });
  assert.strictEqual(bad.reply.ok, false);
  const end = plan.planEnd(bad);
  assert.strictEqual(end.entry.card, 'invalid');
  assert.strictEqual(tries.familyOf(end.entry), 'no-valid-card');
  const ceiling = await plan.runPlan({ ctx: w.ctx({ launchWorker: w.launcher([], 'ceiling') }), try: 3, input: 'IN', doneWhen: DONE_WHEN });
  assert.strictEqual(ceiling.reply, null);
  assert.deepStrictEqual(plan.planEnd(ceiling), { ceiling: true });
});

test('planEnd: a dead process is card none, silence is silence, a fault or a stop is early', () => {
  const dead = plan.planEnd({ outcome: 'died', reason: 'exit', reply: null });
  assert.deepStrictEqual(dead, { entry: { outcome: 'died', reason: 'exit', card: 'none' } });
  assert.strictEqual(tries.familyOf(dead.entry), 'no-valid-card');
  const silent = plan.planEnd({ outcome: 'interrupted', reason: 'silence', reply: null });
  assert.strictEqual(tries.familyOf(silent.entry), 'silence');
  assert.deepStrictEqual(plan.planEnd({ setupFault: true, detail: 'x' }), { early: { fault: 'x' } });
  assert.deepStrictEqual(plan.planEnd({ outcome: 'interrupted', reason: 'stop', reply: null }), { early: { interrupted: 'stop' } });
});

test('the shipped brief fills with turns and tasks, holds only those tokens, and fits its pin', () => {
  const brief = readText(path.join(shapes.BRIEFS_DIR, 'plan.md'));
  const { fillBrief } = require(path.join(LIB, 'worker-material'));
  const filled = fillBrief(brief, { turns: 30, tasks: 8, titleMax: 120, wordsMax: 300, planChars: 16000 });
  assert.ok(filled.includes('30 turns') && filled.includes('at most 8 tasks'));
  assert.ok(filled.includes('at most 120 characters') && filled.includes('at most 300') && filled.includes('at most 16000 characters'), filled);
  assert.ok(/repository-relative|relative to the repository root/.test(filled) && /never absolute/.test(filled), filled);
  assert.ok(!/[{][A-Za-z]+[}]/.test(filled));
  for (const word of shapes.NEEDS_WORDS) assert.ok(new RegExp(`\\b${word}\\b`).test(brief), word);
  assert.ok(brief.length <= proc.fit.briefs.plan * proc.fit.charsPerToken);
});

test('#7198: large key files go as an outline, the visit fits, and each part is within the door bound', (t) => {
  const work = tmp();
  fs.mkdirSync(path.join(work, 'docs'));
  fs.mkdirSync(path.join(work, 'src'));
  const md = Array.from({ length: 20000 }, (_, i) => (i % 50 === 0 ? `# Heading ${i}` : 'text text text')).join('\n').slice(0, 600000);
  const js = Array.from({ length: 10000 }, (_, i) => `function f${i}() {}`).join('\n').slice(0, 300000);
  const files = { 'docs/big.md': md.padEnd(600000, 'x'), 'src/big.js': js.padEnd(300000, 'x') };
  for (const [p, text] of Object.entries(files)) fs.writeFileSync(path.join(work, p), text);
  t.after(() => fs.rmSync(work, { recursive: true, force: true }));
  const v = plan.planVisit({ proc, issue: '## Acceptance Criteria\n\n- one\n', workDir: work, keyFiles: ['docs/big.md', 'src/big.js'], conventions: [] });
  assert.strictEqual(v.fits, true);
  assert.ok(v.input.text.includes('#### docs/big.md\n600000 characters,'), v.input.text.slice(0, 600));
  assert.ok(v.input.text.includes('#### src/big.js\n300000 characters,'));
  const limits = proc.limits.medium;
  for (const part of v.input.parts.filter((p) => p.kind === 'key-file')) {
    const chars = files[part.name].length;
    assert.ok(part.chars <= keyFileBound({ limits, path: part.name, chars }), `${part.name} ${part.chars}`);
  }
  for (const [p, text] of Object.entries(files)) {
    const start = v.input.text.indexOf(`#### ${p}\n`) + `#### ${p}\n`.length;
    const end = v.input.text.indexOf('\n\n', start);
    const body = v.input.text.slice(start, end === -1 ? undefined : end);
    const [header, ...outline] = body.split('\n');
    assert.strictEqual(header, `${text.length} characters, ${text.split('\n').length} lines; an outline, not the text:`);
    assert.ok(outline.join('\n').length + 1 <= limits.keyFileOutline, `${p} outline ${outline.join('\n').length}`);
  }
});

test('AC1.2: a plan visit that fits with every file whole is byte-identical to before', () => {
  const brief = 'BRIEF {turns} {tasks}';
  const r = plan.planInput({
    proc, brief, issue: 'BODY', doneWhen: [{ n: 1, text: 'one' }],
    keyFiles: [{ path: 'a.js', text: 'AAA' }, { path: 'gone.js', text: null }],
    conventions: [{ read: 'docs/c.md', text: 'CONV' }],
  });
  const filled = plan.planInput({ proc, brief, issue: '', doneWhen: [], keyFiles: [], conventions: [] }).text.split('\n\n## The item')[0];
  const expected = filled + '\n\n## The item\nBODY' + '\n\n## Done-when lines\n1. one' + '\n\n## Key files\n#### a.js\nAAA' +
    '\n\nNot in the working copy: gone.js' + '\n\n## Conventions\n#### docs/c.md\nCONV';
  assert.strictEqual(r.text, expected);
  assert.deepStrictEqual(r.parts.map((p) => p.kind), ['brief', 'issue', 'done-when', 'key-file', 'key-file', 'convention']);
});

test('an oversized issue with every key file small: planVisit does not fit', (t) => {
  const work = tmp();
  t.after(() => fs.rmSync(work, { recursive: true, force: true }));
  fs.writeFileSync(path.join(work, 'k.js'), '0123456789');
  const issue = `## Acceptance Criteria\n\n- one\n\n${'y'.repeat(200000)}`;
  const v = plan.planVisit({ proc, issue, workDir: work, keyFiles: ['k.js'], conventions: [] });
  assert.strictEqual(v.fits, false);
  assert.ok(v.input.text.includes('#### k.js\n0123456789'));
});
