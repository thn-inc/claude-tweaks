'use strict';
// The table of holds and the one question every hold asks on the issue (#6386, Task 5; storyboard 11).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { readText } = require('../../helpers/read-skill');
const LIB = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib');
const ENGINE = path.join(__dirname, '..', '..', '..', 'plugin', 'engine');
const { HOLDS, offersFor, questionText } = require(path.join(LIB, 'engine', 'holds'));
const { makeState, hold, SetupFault } = require(path.join(LIB, 'engine', 'item-state'));
const checkpoint = require(path.join(LIB, 'engine', 'checkpoint'));
const shapes = require(path.join(LIB, 'engine', 'shapes'));
const { world, SLUG } = require('./engine-world');

// The fixed rule texts, written out here so a change to the table is a change to this test.
const RULES = {
  'guarded-file': 'merge, if the diff is what you asked for. Nobody has judged that for you.',
  'no-merge-grant': 'none: CI is green and the pull request is open; merge it?',
  'screen-path': 'stop: there is no screen route yet.',
  'findings-over-limit': 'stop, to split it.',
  'third-trip-back': 'stop.',
  gap: "change, with the worker's own suggested reading as the note, named as the worker's.",
  ceiling: 'stop to split it, when the change itself is large; when one large file filled the context, change with a note naming the part to read.',
  'no-valid-card': 'stop.',
  'diff-too-large': 'stop, to split it.',
  'no-ci-run': 'stop.',
};

const input = (reason, extra = {}) => ({
  reason, station: 'build', repoName: 'widgets', number: 7, ask: 1, found: ['one thing found'], checked: 'a check',
  reading: null, offers: offersFor(reason, { atFacts: false }), pr: null, ...extra,
});

test('AC6.1: each row of the holds table produces its fixed rule text, identical on every run', () => {
  assert.deepStrictEqual(Object.keys(HOLDS).sort(), shapes.HELD_REASONS.filter((r) => r !== 'accept').sort());
  assert.ok(Object.isFrozen(HOLDS) && Object.values(HOLDS).every(Object.isFrozen));
  for (const [reason, rule] of Object.entries(RULES)) {
    assert.strictEqual(HOLDS[reason].rule, rule, reason);
    const once = questionText(input(reason));
    assert.strictEqual(questionText(input(reason)), once, reason);
    assert.ok(once.split('\n').includes(`The rule for this kind of hold: ${rule}`), reason);
  }
});

test('AC2.1: the guarded-file question is the storyboard 11 question', () => {
  const text = questionText({
    reason: 'guarded-file', station: 'merge', repoName: 'widgets', number: 7, ask: 1,
    found: ['.github/workflows/test.yml  (+1 −1)        pull request #52, open'],
    checked: 'tests passed · CI green · no conflict · this is the only guarded file in the diff',
    reading: 'The diff changes only node-version, as the issue asks.',
    offers: offersFor('guarded-file', { atFacts: true }), pr: { number: 52, open: true },
  });
  assert.strictEqual(text, `Held at Merge · widgets #7 · a granted item changed a guarded file
  .github/workflows/test.yml  (+1 −1)        pull request #52, open
Checked by code: tests passed · CI green · no conflict · this is the only guarded file in the diff
The reviewer's reading, a model's and not a check: "The diff changes only node-version, as the issue asks."
The rule for this kind of hold: merge, if the diff is what you asked for. Nobody has judged that for you.

Answer as the first line of a comment on this issue:
  /answer merge            merge it. If main has moved since CI ran, the branch is brought up to date and CI runs once more first.
  /answer change <note>    close the pull request; back to Build with your note, then Test, Review and Merge again
  /answer stop             close the pull request and remove \`ready\`: the item returns to Shape. The branch is kept.
Your answer is carried out when the engine next runs on the machine. It replies here when it has.
<!-- engine-question widgets#7 q1 guarded-file -->`);
});

test('merge is offered only at the facts step, for the three facts that hold', () => {
  for (const reason of Object.keys(HOLDS)) {
    const fact = ['guarded-file', 'no-merge-grant', 'screen-path'].includes(reason);
    assert.deepStrictEqual(offersFor(reason, { atFacts: true }), fact ? ['merge', 'change', 'stop'] : ['change', 'stop'], reason);
    assert.deepStrictEqual(offersFor(reason, { atFacts: false }), ['change', 'stop'], reason);
  }
  assert.throws(() => offersFor('accept', { atFacts: true }), /no row/);
});

test('a question without a pull request offers change and stop with their no-pull-request texts', () => {
  const text = questionText(input('third-trip-back', { station: 'test' }));
  const lines = text.split('\n');
  assert.strictEqual(lines[0], 'Held at Test · widgets #7 · a third trip back to Build would be needed');
  assert.ok(!text.includes('/answer merge'));
  assert.ok(lines.includes('  /answer change <note>    back to Build with your note, then Test, Review and Merge again'), text);
  assert.ok(lines.includes('  /answer stop             remove `ready`: the item returns to Shape. The branch is kept.'), text);
  assert.ok(!text.includes('close the pull request'));
  assert.ok(!text.includes("The reviewer's reading"), 'no reading line without a reading');
  // a closed pull request is no open one
  assert.strictEqual(questionText(input('third-trip-back', { pr: { number: 52, open: false } })), questionText(input('third-trip-back')));
});

// An item's checkpoint in the fake world, and the step machine's state over it.
function seeded(t, patch = {}) {
  const w = world(t);
  const example = JSON.parse(readText(path.join(ENGINE, 'examples', 'checkpoint.json')));
  fs.mkdirSync(w.itemDir, { recursive: true });
  checkpoint.writeCheckpoint(w.itemDir, { ...example, item: `${SLUG}#7`, ...patch }, new Date(w.now));
  const s = makeState({ ctx: w.ctx(), deps: w.deps() });
  return { w, s };
}
const desc = (extra = {}) => ({ reason: 'gap', found: ['the worker met a gap it cannot settle: which?'], checked: "the worker's card says STATUS: gap", ...extra });
const questions = (w) => w.comments.filter((c) => c.body.includes('<!-- engine-question'));

test('ask posts once: a repeat finds its own marked comment', (t) => {
  const { w, s } = seeded(t);
  const holds = require(path.join(LIB, 'engine', 'holds'));
  const cp = checkpoint.readCheckpoint(w.itemDir);
  // a comment by another login carrying the same marker is not the engine's
  const first = holds.questionText({ ...input('gap'), found: desc().found, checked: desc().checked, station: 'build' });
  w.comments.push({ number: 7, body: first, id: 5, login: 'someone', type: 'User' });
  const a = holds.ask(s, cp, { ...desc(), where: shapes.STEPS.IMPLEMENT });
  assert.strictEqual(a.text, first);
  assert.notStrictEqual(a.id, 5);
  assert.strictEqual(questions(w).length, 2);
  // the repeat after a crash (the checkpoint not moved yet) posts nothing and takes the first id
  const b = holds.ask(s, cp, { ...desc(), where: shapes.STEPS.IMPLEMENT });
  assert.strictEqual(b.id, a.id);
  assert.strictEqual(questions(w).length, 2);
  // the next question of the item has the next marker, so it is posted
  const c = holds.ask(s, { ...cp, asked: 1 }, { ...desc(), where: shapes.STEPS.IMPLEMENT });
  assert.notStrictEqual(c.id, a.id);
  assert.ok(c.text.endsWith('<!-- engine-question widgets#7 q2 gap -->'));
});

test('a question that cannot be posted holds nothing', (t) => {
  const { w, s } = seeded(t);
  w.commentsDown = true;
  const before = readText(path.join(w.itemDir, 'checkpoint.json'));
  assert.throws(() => hold(s, desc()), (err) => err instanceof SetupFault && /the question could not be posted: comment: /.test(err.message) && err.where === shapes.STEPS.IMPLEMENT);
  assert.ok(!w.events().some((e) => e.kind === 'held'));
  assert.strictEqual(readText(path.join(w.itemDir, 'checkpoint.json')), before);
  assert.deepStrictEqual(questions(w), []);
});

test('the question names no local path', (t) => {
  const { w, s } = seeded(t);
  const r = hold(s, desc({ found: [`the worker met a gap it cannot settle: is ${w.dir}/x right?`] }));
  const held = w.events().find((e) => e.kind === 'held');
  for (const text of [held.text, questions(w)[0].body, r.text, w.cp().held.text]) {
    assert.ok(text.includes('<engine folder>/x') && !text.includes(w.dir), text);
  }
});

test('a second hold of the same reason in the same visit posts a new question', (t) => {
  const { w, s } = seeded(t);
  const r = hold(s, desc());
  assert.deepStrictEqual([r.end, r.reason, r.text], ['held', 'gap', 'the worker met a gap it cannot settle: which?']);
  assert.strictEqual(w.cp().asked, 1);
  const firstId = w.cp().question.id;
  hold(s, desc());
  assert.strictEqual(w.cp().asked, 2);
  const posted = questions(w);
  assert.deepStrictEqual(posted.map((c) => c.body.split('\n').pop()), ['<!-- engine-question widgets#7 q1 gap -->', '<!-- engine-question widgets#7 q2 gap -->']);
  assert.deepStrictEqual([w.cp().question, posted[1].id !== firstId], [{ id: posted[1].id, kind: 'gap', offers: ['change', 'stop'] }, true]);
  const held = w.events().filter((e) => e.kind === 'held');
  assert.deepStrictEqual(held.map((e) => e.text), posted.map((c) => c.body), 'each held event carries its posted question');
  assert.ok(w.lines.some((l) => l === '#7 The rule for this kind of hold: change, with the worker\'s own suggested reading as the note, named as the worker\'s.'), w.lines.join('\n'));
});
