'use strict';
// The medium route's lines in the acceptance comment (#7025): the route line with tasks and points, and the plan lines.
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const LIB = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib', 'engine');
const accept = require(path.join(LIB, 'accept'));
const report = require(path.join(LIB, 'report'));
const { CANNOT_SHOW } = require(path.join(LIB, 'plan'));
const files = require(path.join(LIB, 'files'));
const { routeLine, planLines } = accept;

const ev = (kind, f = {}) => ({ kind, repo: 'acme/widgets', item: 7, ...f });
const worker = (f = {}) => ev('finished', { station: 'build', step: 'task', worker: { model: 'sonnet', tokens: {} }, ...f });
const planned = (route, stations) => ev('planned', { route, stations });
const mediumEvents = (make = worker) => [
  planned('medium', ['plan', 'build', 'test', 'review', 'merge', 'land', 'accept']),
  ...Array.from({ length: 9 }, () => make()),
  make({ task: { n: 5, of: 5 } }),
  ev('sent-back', { to: 'build', reason: 'tests-failed' }),
  ev('sent-back', { to: 'build', reason: 'finding' }),
];

test('medium route line: stations, tasks, trips with "a finding", workers, points', () => {
  assert.strictEqual(routeLine(mediumEvents(), 'medium', { points: 0.58 }),
    'Medium route · 6 stations, 5 tasks, 2 trips back (tests failed, a finding), no restart · 10 workers\n  · 0.58 points');
});

test('medium route line: points null reads "points not known"', () => {
  assert.strictEqual(routeLine(mediumEvents(), 'medium', { points: null }).split('\n')[1], '  · points not known');
  assert.strictEqual(routeLine(mediumEvents(), 'medium', {}).split('\n')[1], '  · points not known');
});

test('AC4.1: a medium item with one tests-failed trip reads "1 trip back (tests failed)"', () => {
  const events = [planned('medium', ['plan', 'build', 'accept']), worker(), ev('sent-back', { to: 'build', reason: 'tests-failed' })];
  assert.ok(routeLine(events, 'medium', { points: 1 }).includes('1 trip back (tests failed)'));
});

test('medium route line: T is the latest task.of, a note\'s task included', () => {
  const events = [planned('medium', ['plan', 'accept']), worker({ task: { n: 1, of: 5 } }), ev('note', { task: { n: 1, of: 6 } })];
  assert.ok(routeLine(events, 'medium', { points: 1 }).includes(' 6 tasks,'));
  assert.ok(routeLine([planned('medium', ['plan', 'accept'])], 'medium', { points: 1 }).includes(' 0 tasks,'));
  const skipped = [planned('medium', ['plan', 'accept']), worker({ task: { n: 1, of: 5 } }), worker({ task: { n: 1, of: '5' } }), worker({ task: null })];
  assert.ok(routeLine(skipped, 'medium', { points: 1 }).includes(' 5 tasks,'));
});

test('small route line is unchanged and ignores points', () => {
  const events = [planned('small', ['build', 'test', 'review', 'merge', 'land', 'accept']), worker(), worker(), worker(), ev('sent-back', { to: 'build', reason: 'finding' })];
  const want = 'Small route · 5 stations, 1 trip back (finding), no restart · 3 workers';
  assert.strictEqual(routeLine(events, 'small', { points: 1 }), want);
  assert.strictEqual(routeLine(events, 'small'), want);
});

test("plan lines: walk 1's five titles wrap as drawn", () => {
  assert.deepStrictEqual(planLines(["the filter's parser", 'the report reads it', 'the summary line', "the journey document's example", 'the tests for a bad date']), [
    "The plan: 1 the filter's parser · 2 the report reads it · 3 the summary line · 4 the journey document's",
    '  example · 5 the tests for a bad date',
  ]);
});

test('plan lines: 12 titles print every title, no line over 110, no line ending in "·"', () => {
  const titles = Array.from({ length: 12 }, (_, i) => `title number ${i + 1} about a fairly long thing to do`);
  const lines = planLines(titles);
  const text = lines.join(' ');
  for (let n = 1; n <= 12; n++) assert.ok(text.includes(`${n} title number ${n} `), String(n));
  assert.ok(lines.every((l) => l.length <= 110));
  assert.ok(lines.every((l) => !l.endsWith('·')));
  assert.ok(lines.slice(1).every((l) => l.startsWith('  ')));
});

test('plan lines: a title\'s own "·" word never ends a line', () => {
  // "The plan: 1 " is 12 characters; 96 more plus " ·" fills the line to exactly 110, so the greedy fill would end it on "·"
  const lines = planLines(['x'.repeat(96) + ' · then render', 'next one']);
  assert.ok(lines.length > 1);
  assert.ok(lines.every((l) => l.length <= 110));
  assert.ok(lines.every((l) => !l.endsWith('·')));
  assert.strictEqual(lines[1], '  · then render · 2 next one');
  assert.deepStrictEqual(planLines(['parse ·']), ['The plan: 1 parse ·']);
});

test('plan lines: a title\'s trailing "·" word is glued to the next title\'s first word', () => {
  // "The plan: 1 " + 96 + " ·" fills the line to exactly 110; the old per-title glue left that "·" as a last word and ended the line on it
  const lines = planLines(['x'.repeat(96) + ' ·', 'next one']);
  assert.ok(lines.every((l) => l.length <= 110));
  assert.ok(lines.every((l) => !l.endsWith('·')));
  assert.strictEqual(lines[1], '  · · 2 next one');
});

test('plan lines: none for null or no tasks', () => {
  assert.deepStrictEqual(planLines(null), []);
  assert.deepStrictEqual(planLines([]), []);
});

test('routeLine: a non-finite points value reads "points not known"', () => {
  assert.strictEqual(routeLine(mediumEvents(), 'medium', { points: NaN }).split('\n')[1], '  · points not known');
  assert.strictEqual(routeLine(mediumEvents(), 'medium', { points: Infinity }).split('\n')[1], '  · points not known');
});

// ---- composed through gather ----
const WEIGHTS = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'plugin', 'engine', 'examples', 'weights.json'), 'utf8');
const TITLES = ["the filter's parser", 'the report reads it', 'the summary line', "the journey document's example", 'the tests for a bad date'];
const tokened = (f = {}) => worker({ worker: { model: 'sonnet', tokens: { input: 1000000, output: 100000 } }, ...f });
const made = [];
test.after(() => { for (const d of made) fs.rmSync(d, { recursive: true, force: true }); });
function fixture({ events, titles = TITLES, weights = true, plan, admit = true, scrub = (x) => x } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'accept-medium-'));
  made.push(root);
  const dir = path.join(root, 'engine');
  const itemDir = path.join(root, 'item');
  fs.mkdirSync(dir);
  fs.mkdirSync(itemDir);
  fs.writeFileSync(path.join(dir, 'events.jsonl'), events.map((e) => JSON.stringify(e)).join('\n') + '\n');
  if (weights) fs.writeFileSync(path.join(dir, 'weights.json'), WEIGHTS);
  if (admit) fs.writeFileSync(path.join(itemDir, 'admit.json'), JSON.stringify({ issue: { body: '## Acceptance Criteria\n\n- [ ] it works\n' } }));
  const doc = plan !== undefined ? plan : titles === null ? null : { v: 1, tasks: titles.map((title, i) => ({ n: i + 1, title, files: ['a.js'], doneWhen: [1], tests: [], after: [], needs: [] })) };
  if (doc !== null) fs.writeFileSync(path.join(itemDir, 'plan.json'), JSON.stringify(doc));
  const s = { dir, itemDir, slug: 'acme/widgets', number: 7, github: { host: 'github.test' }, scrub };
  const cp = { pr: 44, mergeCommit: '3fa91c2' + '0'.repeat(33), guardedTouched: [] };
  const facts = accept.gather(s, cp, 1);
  return { s, cp, facts, dir, body: accept.questionText(facts).split('\n') };
}
const full = () => mediumEvents(tokened);

test('AC1: a medium item\'s question reads as walk 1 draws it', () => {
  const f = fixture({ events: full() });
  const p = report.itemPoints({ dir: f.dir, events: accept.itemEvents(f.dir, 'acme/widgets', 7) });
  assert.ok(p > 0);
  const i = f.body.indexOf('Medium route · 6 stations, 5 tasks, 2 trips back (tests failed, a finding), no restart · 10 workers');
  assert.strictEqual(i, 2);
  assert.ok(f.body[0].startsWith('Built by the engine'));
  assert.strictEqual(f.body[i + 1], `  · ${p.toFixed(2)} points`);
  assert.deepStrictEqual(f.body.slice(i + 2, i + 4), planLines(TITLES));
  assert.ok(f.body[i + 4].startsWith('What changed:'));
  const review = f.body.findIndex((l) => l.startsWith('Review:'));
  assert.ok(review > i + 4 && review < f.body.findIndex((l) => l.startsWith('Guarded files:')));
  assert.ok(f.body.indexOf('Your verdict, as the first line of a comment on this issue:') > review);
});

test('AC2.1: with no weights file the points line reads "  · points not known"', () => {
  const f = fixture({ events: full(), weights: false });
  assert.ok(f.body.includes('  · points not known'));
});

test('AC3.1: a plan of 12 tasks prints every title, wrapped, no plan line over 110', () => {
  const titles = Array.from({ length: 12 }, (_, i) => `title number ${i + 1} about a fairly long thing to do`);
  const f = fixture({ events: full(), titles });
  const at = f.body.findIndex((l) => l.startsWith('The plan:'));
  const block = [];
  for (let k = at; k === at || f.body[k].startsWith('  '); k++) block.push(f.body[k]);
  assert.ok(block.length > 1 && block.every((l) => l.length <= 110));
  for (let n = 1; n <= 12; n++) assert.ok(block.join(' ').includes(`${n} title number ${n} `));
});

test('AC4.2: no plan.json, no plan line, the route line still shows the task count', () => {
  const f = fixture({ events: full(), titles: null });
  assert.ok(!f.body.some((l) => l.startsWith('The plan:')));
  assert.ok(f.body.some((l) => l.includes(' 5 tasks,')));
});

test('an invalid plan.json: no plan line, no throw', () => {
  const f = fixture({ events: full(), plan: { v: 2 } });
  assert.ok(!f.body.some((l) => l.startsWith('The plan:')));
  assert.ok(f.body.some((l) => l.startsWith('Medium route')));
});

test('a title withheld by redaction prints the placeholder', () => {
  const f = fixture({ events: full(), titles: ['tok%65n=abc', 'ok'] });
  assert.ok(f.body.find((l) => l.startsWith('The plan:')).includes(`1 ${CANNOT_SHOW}`));
});

test('a plan title passes the scrub before it is composed (the question text, before posting)', () => {
  const titles = ['read /Users/someone/app/a.js', 'ok'];
  const f = fixture({ events: full(), titles, scrub: (x) => x.split('/Users/someone/').join('~/') });
  const line = f.body.find((l) => l.startsWith('The plan:'));
  assert.ok(line.includes('~/app/a.js'), line);
  assert.ok(!f.body.join('\n').includes('/Users/someone/'));
});

test('a title with @someone is neutralized', () => {
  const f = fixture({ events: full(), titles: ['ask @someone now'] });
  assert.ok(f.body.join('\n').includes('@\u200Bsomeone'));
});

test('a title\'s markdown link is split by modelWords (holds.quiet leaves "](" alone)', () => {
  const f = fixture({ events: full(), titles: ['see [docs](x) now'] });
  const line = f.body.find((l) => l.startsWith('The plan:'));
  assert.ok(line.includes('[docs] (x)'));
  assert.ok(!line.includes('](x)'));
});

test('a title over 80 characters is cut', () => {
  const long = 'x'.repeat(100);
  const f = fixture({ events: full(), titles: [long] });
  assert.ok(!f.body.join('\n').includes(long));
  assert.ok(f.body.find((l) => l.startsWith('The plan:')).includes(`1 ${files.collapse(long, 80)}`));
});

test('no admit.json: no plan line, no throw, the route line still shows the task count', () => {
  const f = fixture({ events: full(), admit: false });
  assert.ok(!f.body.some((l) => l.startsWith('The plan:')));
  assert.ok(f.body.some((l) => l.includes(' 5 tasks,')));
});

test("the stand-in's comment prints the same route, points and plan lines", () => {
  const f = fixture({ events: full() });
  const c = accept.standInComment(f.s, f.facts, 1, 'mark').split('\n');
  const at = c.findIndex((l) => l.startsWith('Medium route'));
  assert.ok(at >= 0);
  assert.ok(/^ {2}· \d+\.\d\d points$/.test(c[at + 1]));
  assert.deepStrictEqual(c.slice(at + 2, at + 4), planLines(TITLES));
});

test('a small item reads no plan and no points', () => {
  const f = fixture({ events: [planned('small', ['build', 'accept']), tokened()] });
  assert.ok(!f.body.some((l) => l.startsWith('The plan:') || l.includes('points')));
});

// ---- the medium route's Review line (#7024, AC4.2 AC8.1 AC10.1), moved here from accept.test.js to keep that file under the shard
// balancer's size floor ----

const { toAccept } = require('./accept-fixture');
const { makeState } = require(path.join(LIB, 'item-state'));
const stateOf = (w) => makeState({ ctx: w.ctx(), deps: w.deps() });
const readingsNo = { instruction: { yes: false, why: 'none' }, sensitive: { yes: false, why: 'none' }, asked: 'what the item asked for' };
const putFindings = (w, list) => fs.writeFileSync(path.join(w.itemDir, 'findings.json'), JSON.stringify({ v: 1, readings: readingsNo, findings: list }));

test('#7024: the medium route\'s Review line says what one read covered and the notes made tasks; a small route\'s line is unchanged', () => {
  const base = {
    repoName: 'widgets', number: 7, ask: 2, host: 'github.test', slug: 'acme/widgets', pr: 50, mergeCommit: 'abcdef0123', routeLine: 'Medium route',
    yes: [], readings: null, card: null, notes: [], filed: [], guarded: { touched: [], allowed: false },
  };
  const review = (over) => accept.questionText({ ...base, ...over }).split('\n').find((l) => l.startsWith('Review:'));
  const tail = 'No defect found outside this item.';
  assert.strictEqual(review({ reviewRead: { of: 3, left: [], fixed: 0 } }), `Review: the whole change in one read · no note left as is. ${tail}`);
  assert.strictEqual(review({ reviewRead: { of: 3, left: [], fixed: 1 } }), `Review: the whole change in one read · 1 note made a task and fixed · no note left as is. ${tail}`);
  assert.strictEqual(review({ reviewRead: { of: 3, left: [], fixed: 2 } }), `Review: the whole change in one read · 2 notes made tasks and fixed · no note left as is. ${tail}`);
  assert.strictEqual(review({ reviewRead: { of: 3, left: [], fixed: 0 }, notes: ['Guard the empty case.'] }), `Review: the whole change in one read · 1 note left as is: Guard the empty case. ${tail}`);
  assert.strictEqual(review({ reviewRead: { of: 3, left: ['src/a.js', 'src/b.js', 'src/c.js'], fixed: 0 } }), `Review: 0 of 3 files read in one read; not read: src/a.js, src/b.js, src/c.js · no note left as is. ${tail}`);
  assert.strictEqual(review({ reviewRead: { of: 5, left: ['src/d.js'], fixed: 0 } }), `Review: 4 of 5 files read in one read; not read: src/d.js · no note left as is. ${tail}`);
  assert.strictEqual(review({ reviewRead: null }), `Review: no note left as is. ${tail}`);
  assert.strictEqual(review({}), `Review: no note left as is. ${tail}`);
});

test('#7024: a note whose fix read was cut or had no room is named after the notes part; with none, the forms are unchanged', () => {
  const base = {
    repoName: 'widgets', number: 7, ask: 2, host: 'github.test', slug: 'acme/widgets', pr: 50, mergeCommit: 'abcdef0123', routeLine: 'Medium route',
    yes: [], readings: null, card: null, notes: [], filed: [], guarded: { touched: [], allowed: false },
  };
  const review = (over) => accept.questionText({ ...base, ...over }).split('\n').find((l) => l.startsWith('Review:'));
  const tail = 'No defect found outside this item.';
  assert.strictEqual(review({ reviewRead: { of: 3, left: [], fixed: 1, fixLeft: [{ n: 6, of: 2, left: ['src/c.js'] }] } }),
    `Review: the whole change in one read · 1 note made a task and fixed · no note left as is · the fix of task 6 read in part: 1 of 2 files read; not read: src/c.js. ${tail}`);
  assert.strictEqual(review({ reviewRead: { of: 3, left: [], fixed: 0, fixLeft: [{ n: 6, of: 1, left: ['src/b.js'] }] }, notes: ['Guard the empty case.'] }),
    `Review: the whole change in one read · 1 note left as is: Guard the empty case · the fix of task 6 not read: 0 of 1 files read; not read: src/b.js. ${tail}`);
  assert.strictEqual(review({ reviewRead: { of: 3, left: [], fixed: 0, fixLeft: [{ n: 6, of: 1, left: ['src/b.js'] }, { n: 7, of: 3, left: ['src/d.js', 'src/e.js'] }] }, notes: ['a', 'b'] }),
    `Review: the whole change in one read · 2 notes left as is: a; b · the fix of task 6 not read: 0 of 1 files read; not read: src/b.js · the fix of task 7 read in part: 1 of 3 files read; not read: src/d.js, src/e.js. ${tail}`);
});

test('#7024: findings that could not be read keep the medium read part beside the words saying so; the small route\'s line is unchanged', () => {
  const base = {
    repoName: 'widgets', number: 7, ask: 2, host: 'github.test', slug: 'acme/widgets', pr: 50, mergeCommit: 'abcdef0123', routeLine: 'Medium route',
    yes: [], readings: null, card: null, notes: [], filed: [], guarded: { touched: [], allowed: false }, findingsUnread: true,
  };
  const review = (over) => accept.questionText({ ...base, ...over }).split('\n').find((l) => l.startsWith('Review:'));
  assert.strictEqual(review({ reviewRead: { of: 3, left: ['src/c.js'], fixed: 0 } }), 'Review: 2 of 3 files read in one read; not read: src/c.js · the review\'s findings could not be read.');
  assert.strictEqual(review({ reviewRead: { of: 3, left: [], fixed: 0 } }), 'Review: the whole change in one read · the review\'s findings could not be read.');
  assert.strictEqual(review({ reviewRead: { of: 3, left: [], fixed: 0, fixLeft: [{ n: 6, of: 1, left: ['src/b.js'] }] } }),
    'Review: the whole change in one read · the fix of task 6 not read: 0 of 1 files read; not read: src/b.js · the review\'s findings could not be read.');
  assert.strictEqual(review({ reviewRead: null }), 'Review: the review\'s findings could not be read.');
});

test('#7024 with #7025: a medium question reads the route, the plan lines, What changed, then the Review line, in that order', () => {
  const plan = ['The plan: 1 the parser · 2 the report reads it', '  3 the tests'];
  const lines = accept.questionText({
    repoName: 'widgets', number: 7, ask: 2, host: 'github.test', slug: 'acme/widgets', pr: 50, mergeCommit: 'abcdef0123',
    routeLine: 'Medium route · 7 stations, 3 tasks, no trip back, no restart · 3 workers', plan,
    yes: [], readings: null, card: { did: 'Parsed the filter.' }, notes: [], filed: [], guarded: { touched: [], allowed: false },
    reviewRead: { of: 4, left: ['src/d.js'], fixed: 1 },
  }).split('\n');
  const at = lines.indexOf('Medium route · 7 stations, 3 tasks, no trip back, no restart · 3 workers');
  assert.ok(at >= 0, lines.join('\n'));
  assert.deepStrictEqual(lines.slice(at, at + 5), [
    'Medium route · 7 stations, 3 tasks, no trip back, no restart · 3 workers',
    ...plan,
    'What changed: Parsed the filter.',
    'Review: 3 of 4 files read in one read; not read: src/d.js · 1 note made a task and fixed · no note left as is. No defect found outside this item.',
  ]);
});

test('#7024: gather builds the medium read from the checkpoint and counts the fixed notes; a small route has none', async (t) => {
  const { w } = await toAccept(t);
  const fixedNote = { id: 'f2', inside: true, ship: true, where: 'src/a.js:2', text: 'Made a task.', state: 'fixed' };
  putFindings(w, [fixedNote, { ...fixedNote, id: 'f3', state: 'listed' }, { ...fixedNote, id: 'f4' }]);
  assert.strictEqual(accept.gather(stateOf(w), w.cp(), 1).reviewRead, null);
  const cp = { ...w.cp(), route: 'medium', reviewFiles: 4, reviewLeft: ['src/x.js'], reviewFix: { base: 'abc', sent: 2, notes: [{ id: 'f2', n: 3 }, { id: 'f3', n: 4 }] } };
  assert.deepStrictEqual(accept.gather(stateOf(w), cp, 1).reviewRead, { of: 4, left: ['src/x.js'], fixed: 1 });
  const whole = { ...cp, reviewLeft: undefined, reviewFix: undefined };
  assert.deepStrictEqual(accept.gather(stateOf(w), whole, 1).reviewRead, { of: 4, left: [], fixed: 0 });
  // a note whose fix read left files unread: its task, the files that read covered and those it left
  const cutFix = { ...cp, reviewFix: { base: 'abc', sent: 2, notes: [{ id: 'f2', n: 3, readFiles: 2, readLeft: ['src/y.js'] }, { id: 'f3', n: 4 }] } };
  assert.deepStrictEqual(accept.gather(stateOf(w), cutFix, 1).reviewRead, { of: 4, left: ['src/x.js'], fixed: 1, fixLeft: [{ n: 3, of: 2, left: ['src/y.js'] }] });
});

test('#7024: gather scrubs and collapses the paths the change read left unread', async (t) => {
  const { w } = await toAccept(t);
  const s = stateOf(w);
  const inside = `${w.dir}/src/inside.js`;
  const long = `src/${'x'.repeat(300)}.js`;
  assert.notStrictEqual(s.scrub(inside), inside, 'the scrubber changes a path under the run folder');
  const cp = { ...w.cp(), route: 'medium', reviewFiles: 3, reviewLeft: [inside, long], reviewFix: undefined };
  const { reviewRead } = accept.gather(s, cp, 1);
  assert.deepStrictEqual(reviewRead.left, [s.scrub(inside), `${long.slice(0, 197)}...`]);
  assert.ok(!reviewRead.left[0].includes(w.dir), reviewRead.left[0]);
  assert.strictEqual(reviewRead.left[1].length, 200);
  const line = accept.questionText({ ...accept.gather(s, cp, 1), mark: undefined }).split('\n').find((l) => l.startsWith('Review:'));
  assert.ok(line.startsWith(`Review: 1 of 3 files read in one read; not read: ${s.scrub(inside)}, src/xxx`), line);
});
