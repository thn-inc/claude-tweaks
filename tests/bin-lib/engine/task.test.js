'use strict';
// task.js (#7023): a task visit's input (a shared part byte-identical for every task, then the task's own), its size on
// build.task, and its launch through build.js' launch.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { readText } = require('../../helpers/read-skill');
const LIB = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib');
const task = require(path.join(LIB, 'engine', 'task'));
const { loadProcess, BRIEFS_DIR } = require(path.join(LIB, 'engine', 'shapes'));
const { keyFileBound, keyFileEntry } = require(path.join(LIB, 'engine', 'visit-size'));
const { writeCheckpoint, readCheckpoint } = require(path.join(LIB, 'engine', 'checkpoint'));

const PROC = loadProcess();
const BRIEF = readText(path.join(BRIEFS_DIR, 'task.md'));
const PROJECT = { tests: { affected: 'npm test' }, conventions: [{ paths: 'src/**', read: 'docs/src.md' }] };
const CONVENTIONS = [{ read: 'docs/src.md', text: 'the src convention' }];
const ISSUE = '#7 Widgets\n\nThe body of the item.';

const taskOf = (n, title = `task ${n}`) => ({ n, title, files: [`src/t${n}.js`, `src/shared.js`], doneWhen: [1], tests: [], after: [], needs: [] });
const planOf = (tasks) => `${JSON.stringify({ v: 1, tasks }, null, 2)}\n`;
const FIVE = [1, 2, 3, 4, 5].map((n) => taskOf(n));
const sharedOf = (planText) => task.sharedPart({ proc: PROC, brief: BRIEF, projectCard: PROJECT, conventions: CONVENTIONS, issue: ISSUE, planText });
const keyFiles = (t) => t.files.map((p) => ({ path: p, text: `text of ${p}` }));

test('AC2.1: the text up to the end of the plan\'s JSON is byte-identical across 5 task inputs', () => {
  const planText = planOf(FIVE);
  const shared = sharedOf(planText);
  assert.ok(shared.endsWith(`${planText}\n\n`), 'the plan is last in the shared part, then one blank line');
  const texts = FIVE.map((t, i) => task.taskInput({ proc: PROC, shared, task: t, material: { card: i ? `card ${i}` : '', note: 'n'.repeat(i), 'key-file': keyFiles(t) } }).text);
  for (const text of texts) assert.strictEqual(text.slice(0, shared.length), shared);
  assert.strictEqual(new Set(texts).size, 5, 'each task has its own part');
});

test('the shared part opens with the filled brief and its convention map, then the conventions, the item and the plan', () => {
  const planText = planOf(FIVE);
  const shared = sharedOf(planText);
  const at = (s) => shared.indexOf(s);
  assert.ok(!/\{(turns|test|card)\}/.test(shared), 'the brief is filled');
  assert.ok(at('- src/**: read docs/src.md') > 0 && at('- src/**: read docs/src.md') < at('## Conventions'));
  assert.ok(at('## Conventions') < at('the src convention') && at('the src convention') < at('## The item'));
  assert.ok(at('## The item') < at(ISSUE) && at(ISSUE) < at('## The plan') && at('## The plan') < at(planText));
});

test('AC7.3 (prefix): a changed plan changes only the end of the shared part', () => {
  const planA = planOf(FIVE);
  const split = [taskOf(1), taskOf(2), { ...taskOf(3), title: 'task 3a' }, { ...taskOf(4), title: 'task 3b' }, ...[5, 6].map((n) => taskOf(n))];
  const planB = planOf(split);
  const a = sharedOf(planA);
  const b = sharedOf(planB);
  const end = a.indexOf(planA);
  assert.ok(end > 0);
  assert.strictEqual(b.slice(0, end), a.slice(0, end));
  assert.notStrictEqual(a, b);
});

test('AC3.2 (input order): on a trip the failing output and the card come before the first file', () => {
  const shared = sharedOf(planOf(FIVE));
  const card = 'CARD 1\nItem: #7 Widgets\nSTATUS: partial';
  const t = FIVE[2];
  const { text } = task.taskInput({ proc: PROC, shared, task: t, material: { card, 'failing-output': 'failing-output section: 1 failed', 'key-file': keyFiles(t) } });
  const firstFile = text.indexOf('text of src/t3.js');
  assert.ok(firstFile > 0);
  assert.ok(text.indexOf('failing-output section') > shared.length && text.indexOf('failing-output section') < firstFile);
  assert.ok(text.indexOf(card) > shared.length && text.indexOf(card) < firstFile);
  assert.ok(text.indexOf('## Your task') < text.indexOf('## Task so far'));
});

test('the task\'s own material is in its order; key files follow the plan\'s file order; a missing one is named', () => {
  const shared = sharedOf(planOf(FIVE));
  const t = FIVE[0];
  const material = {
    finding: 'FINDING', 'earlier-try': 'EARLIER', 'limit-note': 'LIMIT', note: 'NOTE', 'failing-output': 'FAILING',
    'key-file': [{ path: 'src/shared.js', text: 'SHARED-FILE' }],
  };
  const r = task.taskInput({ proc: PROC, shared, task: t, material });
  const own = r.text.slice(shared.length);
  const order = ['FAILING', 'NOTE', 'LIMIT', 'EARLIER', 'FINDING', '### key-file src/t1.js\n(not in the working copy)', '### key-file src/shared.js\nSHARED-FILE'].map((s) => own.indexOf(s));
  assert.ok(order.every((x) => x >= 0), JSON.stringify(order));
  assert.deepStrictEqual([...order].sort((x, y) => x - y), order);
  assert.deepStrictEqual(r.parts.map((p) => p.kind), ['shared', 'task', 'card', 'failing-output', 'note', 'limit-note', 'earlier-try', 'finding', 'key-file', 'key-file']);
  assert.strictEqual(r.parts.reduce((n, p) => n + p.chars, 0), r.text.length, 'the parts add up to the text');
  assert.ok(r.text.endsWith('SHARED-FILE\n'));
});

test('a convention beyond admit\'s goes in the task\'s part', () => {
  const planText = planOf(FIVE);
  const shared = sharedOf(planText);
  const t = FIVE[1];
  const { text } = task.taskInput({ proc: PROC, shared, task: t, material: { convention: [{ read: 'docs/extra.md', text: 'EXTRA-CONVENTION' }], 'key-file': keyFiles(t) } });
  const at = text.indexOf('EXTRA-CONVENTION');
  assert.ok(at > text.indexOf('## Your task'));
  assert.ok(at > text.indexOf(planText) + planText.length);
  assert.ok(at < text.indexOf('text of src/t2.js'));
});

test('a kind over build.task\'s limit throws; a key file is sized, never refused', () => {
  const shared = sharedOf(planOf(FIVE));
  const lim = PROC.stations.build.find((s) => s.step === 'task').material;
  assert.throws(() => task.taskInput({ proc: PROC, shared, task: FIVE[0], material: { finding: 'f'.repeat(lim.finding + 1) } }), new RegExp(`finding is \\d+ characters; the limit is ${lim.finding}$`));
  const big = [{ path: 'src/t1.js', text: 'x'.repeat(lim['key-file'] + 1) }];
  assert.doesNotThrow(() => task.taskInput({ proc: PROC, shared, task: FIVE[0], material: { 'key-file': big } }));
});

test('sizeTaskVisit over may does not fit', () => {
  const shared = sharedOf(planOf(FIVE));
  const fitting = task.taskInput({ proc: PROC, shared, task: FIVE[0], material: { 'key-file': keyFiles(FIVE[0]) } });
  const ok = task.sizeTaskVisit({ proc: PROC, input: fitting });
  assert.strictEqual(ok.fits, true);
  const over = task.sizeTaskVisit({ proc: PROC, input: task.taskInput({ proc: PROC, shared: 'S'.repeat((ok.may + 1) * PROC.fit.charsPerToken), task: FIVE[0], material: { 'key-file': keyFiles(FIVE[0]) } }) });
  assert.strictEqual(over.fits, false);
  assert.strictEqual(over.may, ok.may);
  assert.deepStrictEqual(over.byPart.map((p) => p.kind), ['shared', 'task', 'card', 'key-file-list']);
});

test('AC3.1: a task visit over build.task with whole key files lists the largest by path and size, and fits', () => {
  const shared = sharedOf(planOf(FIVE));
  const r = task.taskInput({ proc: PROC, shared, task: FIVE[0], material: { 'key-file': [{ path: 'src/t1.js', text: 'x'.repeat(300000) }, { path: 'src/shared.js', text: 'SHARED-FILE' }] } });
  assert.ok(r.text.endsWith('### key-file src/shared.js\nSHARED-FILE\n\n### Key files listed by path and size\n- src/t1.js: 300000 characters\n'));
  assert.ok(!r.text.includes('### key-file src/t1.js'));
  assert.deepStrictEqual(r.parts.map((p) => p.kind).slice(-2), ['key-file', 'key-file-list']);
  assert.strictEqual(task.sizeTaskVisit({ proc: PROC, input: r }).fits, true);
  assert.strictEqual(r.parts.reduce((n, p) => n + p.chars, 0), r.text.length, 'the parts add up to the text');
  assert.strictEqual(r.sizes.material['key-file-list'], '- src/t1.js: 300000 characters'.length);
  assert.strictEqual(r.sizes.material['key-file'], 'SHARED-FILE'.length);
});

test('AC3.1: a missing key file keeps its section in plan order, before the list section', () => {
  const shared = sharedOf(planOf(FIVE));
  const r = task.taskInput({ proc: PROC, shared, task: FIVE[0], material: { 'key-file': [{ path: 'src/shared.js', text: 'x'.repeat(300000) }] } });
  assert.ok(r.text.endsWith('### key-file src/t1.js\n(not in the working copy)\n\n### Key files listed by path and size\n- src/shared.js: 300000 characters\n'), r.text.slice(-250));
});

test('AC3.1: a task visit that fits with every file whole is byte-identical to before', () => {
  const shared = sharedOf(planOf(FIVE));
  const r = task.taskInput({ proc: PROC, shared, task: FIVE[0], material: { 'key-file': [{ path: 'src/t1.js', text: 'ONE' }, { path: 'src/shared.js', text: 'TWO' }] } });
  assert.strictEqual(r.text.slice(shared.length), `## Your task\n${JSON.stringify(FIVE[0])}\n\n## Task so far\n\n\n### key-file src/t1.js\nONE\n\n### key-file src/shared.js\nTWO\n`);
  assert.strictEqual(r.sizes.material['key-file-list'], undefined);
});

test('a large key file goes as an outline under its own heading, and the visit fits', () => {
  const shared = sharedOf(planOf(FIVE));
  const r = task.taskInput({ proc: PROC, shared, task: FIVE[0], material: { 'key-file': [{ path: 'src/t1.js', text: 'x'.repeat(300000) }, { path: 'src/shared.js', text: 'SHARED-FILE' }] } });
  assert.ok(r.text.includes('### key-file src/t1.js\n300000 characters,'));
  assert.ok(r.text.endsWith('### key-file src/shared.js\nSHARED-FILE\n'));
  assert.deepStrictEqual(r.parts.map((p) => p.kind).slice(-2), ['key-file', 'key-file']);
  assert.strictEqual(task.sizeTaskVisit({ proc: PROC, input: r }).fits, true);
  assert.strictEqual(r.parts.reduce((n, p) => n + p.chars, 0), r.text.length, 'the parts add up to the text');
  assert.strictEqual(r.sizes.material['key-file'], keyFileEntry({ limits: PROC.limits.medium, path: 'src/t1.js', text: 'x'.repeat(300000) }).body.length + 'SHARED-FILE'.length);
  assert.ok(r.parts[r.parts.length - 2].chars <= keyFileBound({ limits: PROC.limits.medium, path: 'src/t1.js', chars: 300000 }));
});

test('a missing key file keeps its section in plan order beside an outlined one', () => {
  const shared = sharedOf(planOf(FIVE));
  const r = task.taskInput({ proc: PROC, shared, task: FIVE[0], material: { 'key-file': [{ path: 'src/shared.js', text: 'x'.repeat(300000) }] } });
  assert.ok(r.text.includes('### key-file src/t1.js\n(not in the working copy)\n\n### key-file src/shared.js\n300000 characters,'), r.text.slice(-250));
});

test('AC3.1: a task visit that fits with every file whole is byte-identical to before', () => {
  const shared = sharedOf(planOf(FIVE));
  const r = task.taskInput({ proc: PROC, shared, task: FIVE[0], material: { 'key-file': [{ path: 'src/t1.js', text: 'ONE' }, { path: 'src/shared.js', text: 'TWO' }] } });
  assert.strictEqual(r.text.slice(shared.length), `## Your task\n${JSON.stringify(FIVE[0])}\n\n## Task so far\n\n\n### key-file src/t1.js\nONE\n\n### key-file src/shared.js\nTWO\n`);
});

test('Review Focus 4: the plan title is in the input as written', () => {
  const titled = [taskOf(1, 'Fix @someone #12 in /engine/items/x'), ...FIVE.slice(1)];
  const planText = planOf(titled);
  const shared = sharedOf(planText);
  const { text } = task.taskInput({ proc: PROC, shared, task: titled[0] });
  assert.ok(text.includes(planText));
  assert.ok(text.includes(JSON.stringify(titled[0])));
});

// ---- the launch ----

const roots = [];
test.after(() => roots.forEach((d) => fs.rmSync(d, { recursive: true, force: true })));

function launchWorld() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'engine-task-')));
  roots.push(root);
  const itemDir = path.join(root, 'items', 'widgets-7');
  const workDir = path.join(itemDir, 'work');
  fs.mkdirSync(workDir, { recursive: true });
  writeCheckpoint(itemDir, { ...JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', '..', 'plugin', 'engine', 'examples', 'checkpoint.json'), 'utf8')), starts: 4 });
  const seen = [];
  const launchWorker = async (opts) => {
    seen.push({ ...opts, startsOnDisk: readCheckpoint(itemDir).starts });
    fs.writeFileSync(path.join(workDir, 'HANDOFF-CARD.txt'), 'CARD 1\nItem: #7 Widgets\nDid: x\nChanged: a\nDecided: b\nFor the next step: c\nOpen: none\nSTATUS: done\n');
    return { outcome: 'ended', reason: null, detail: null, block: null, outputFile: path.join(itemDir, 'out.jsonl'), tallyFile: path.join(itemDir, 't.jsonl') };
  };
  const ctx = {
    proc: PROC, projectCard: PROJECT, itemDir, workDir, settingsDir: root, number: 7, title: 'Widgets', account: 'acct', model: 'm',
    exec: () => ({ code: 0, stdout: '', stderr: '' }), github: { gitEnv: () => ({}), scrub: String }, launchWorker,
  };
  return { ctx, seen, itemDir, workDir };
}

test('runTask launches build.task with the given input, named task-{item}-{task}-{starts} from the start it counts before the launch', async () => {
  const w = launchWorld();
  const input = { text: 'THE INPUT', parts: [] };
  const r = await task.runTask({ ctx: w.ctx, input, task: 3 });
  assert.strictEqual(w.seen.length, 1);
  const o = w.seen[0];
  assert.strictEqual(o.input, 'THE INPUT');
  assert.strictEqual(o.name, 'task-7-3-5');
  assert.strictEqual(o.step.step, 'task');
  assert.deepStrictEqual(o.step.tools, ['Read', 'Grep', 'Write', 'Edit', 'Bash']);
  assert.strictEqual(o.startsOnDisk, 5);
  assert.strictEqual(o.testCommand, 'npm test');
  assert.strictEqual(r.name, 'task-7-3-5');
  assert.strictEqual(r.starts, 5);
  assert.strictEqual(r.card.status, 'done');
  assert.ok(!fs.existsSync(path.join(w.workDir, 'HANDOFF-CARD.txt')), 'the card file is gone from the working copy');
  assert.ok(fs.readFileSync(path.join(w.itemDir, 'handoff-card.txt'), 'utf8').includes('STATUS: done'));
});

test('runTask under an aborted signal starts nothing and counts nothing', async () => {
  const w = launchWorld();
  const ac = new AbortController();
  ac.abort('pause');
  const r = await task.runTask({ ctx: w.ctx, input: { text: 'x', parts: [] }, task: 1, signal: ac.signal });
  assert.strictEqual(r.outcome, 'interrupted');
  assert.strictEqual(r.reason, 'pause');
  assert.strictEqual(w.seen.length, 0);
  assert.strictEqual(readCheckpoint(w.itemDir).starts, 4);
});
