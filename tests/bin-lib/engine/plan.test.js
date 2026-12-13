'use strict';
// plan.js (#7021): the done-when lines, the plan visit's input and size, the planner's reply, and plan.json.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const LIB = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib', 'engine');
const { loadProcess } = require(path.join(LIB, 'shapes'));
const plan = require(path.join(LIB, 'plan'));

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

test('doneWhenLines takes items indented 0 to 3 spaces, not 4 or more, and a bare checkbox gives empty text', () => {
  assert.deepStrictEqual(
    plan.doneWhenLines('## Acceptance Criteria\n\n - a\n   - [x] b\n    - nested\n- [ ]\n- [x]\n1. [ ] c\n'),
    [{ n: 1, text: 'a' }, { n: 2, text: 'b' }, { n: 3, text: '' }, { n: 4, text: '' }, { n: 5, text: 'c' }],
  );
});

test('AC2: planInput orders the brief, the item, the done-when lines, the key files and the conventions', () => {
  const r = plan.planInput({
    proc, brief: 'BRIEF {turns} {tasks}', issue: 'BODY',
    doneWhen: [{ n: 1, text: 'one' }, { n: 2, text: 'two' }],
    keyFiles: [{ path: 'a.js', text: 'AAA' }, { path: 'gone.js', text: null }],
    conventions: [{ read: 'docs/c.md', text: 'CONV' }],
  });
  const at = (s) => r.text.indexOf(s);
  assert.ok(at('BRIEF 30 8') === 0);
  const order = ['BRIEF 30 8', 'BODY', '1. one', '#### a.js', '## Conventions', '#### docs/c.md'].map(at);
  assert.deepStrictEqual(order, [...order].sort((a, b) => a - b));
  assert.ok(order.every((i) => i >= 0));
  assert.strictEqual(r.text.split('\n').filter((l) => l === 'Not in the working copy: gone.js').length, 1);
  assert.ok(!r.text.includes('#### gone.js'));
  assert.deepStrictEqual(r.parts.map((p) => p.kind), ['brief', 'issue', 'done-when', 'key-file', 'convention']);
  assert.deepStrictEqual(r.parts.find((p) => p.kind === 'key-file'), { kind: 'key-file', name: 'a.js', chars: 3 });
  assert.strictEqual(r.parts.find((p) => p.kind === 'convention').chars, 4);
  assert.match(r.sha256, /^[0-9a-f]{64}$/);
  assert.strictEqual(r.sha256, require('node:crypto').createHash('sha256').update(r.text).digest('hex'));
});

test('AC2: planInput leaves out the convention part and section when there is none, and refuses a convention over the limit', () => {
  const r = plan.planInput({ proc, brief: 'B', issue: 'I', doneWhen: [], keyFiles: [], conventions: [] });
  assert.deepStrictEqual(r.parts.map((p) => p.kind), ['brief', 'issue', 'done-when']);
  assert.ok(!r.text.includes('## Conventions'));
  assert.throws(
    () => plan.planInput({ proc, brief: 'B', issue: 'I', doneWhen: [], keyFiles: [], conventions: [{ read: 'c.md', text: 'x'.repeat(16001) }] }),
    { message: 'convention is 16001 characters; the limit is 16000' },
  );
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
  const got = plan.keyFileTexts(work, paths);
  assert.deepStrictEqual(got.map((k) => k.path), paths);
  assert.strictEqual(got[0].text, 'HELD');
  for (const k of got.slice(1)) assert.strictEqual(k.text, null, k.path);
  t.after(() => { fs.rmSync(work, { recursive: true, force: true }); fs.rmSync(outside, { recursive: true, force: true }); });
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

test('readPlan is null when absent, refuses an invalid file, and round-trips a valid plan', (t) => {
  const dir = tmp();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const opts = { doneWhenCount: 1, planLimit: 16000 };
  assert.strictEqual(plan.readPlan(dir, opts), null);
  plan.writePlan(dir, { v: 2 });
  assert.throws(() => plan.readPlan(dir, opts), (err) => err.name === 'CheckpointError' && err.code === 'CHECKPOINT_INVALID');
  plan.writePlan(dir, aPlan(2));
  assert.deepStrictEqual(plan.readPlan(dir, opts), aPlan(2));
});
