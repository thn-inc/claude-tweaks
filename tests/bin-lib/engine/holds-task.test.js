'use strict';
// The medium route's hold at Test (#7023, Task 5): the task, its trips, what is built, in today's hold form.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const LIB = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib');
const holds = require(path.join(LIB, 'engine', 'holds'));
const { makeState } = require(path.join(LIB, 'engine', 'item-state'));
const checkpoint = require(path.join(LIB, 'engine', 'checkpoint'));
const answers = require(path.join(LIB, 'engine', 'answers'));
const claimModule = require(path.join(LIB, 'engine', 'claim'));
const { world } = require('./engine-world');

const { TEST_HOLD, testHoldFound, testHoldEffects, taskLine, offersFor, questionText, SET_ASIDE_LINES } = holds;
const isMine = () => true;
const SLUG = 'thn-inc/claude-tweaks';

// The state of item claude-tweaks #5120 in the fake world, its admit file recording the setting line as `wider`.
function state(t, wider = true) {
  const w = world(t);
  const s = makeState({ ctx: w.ctx({ github: w.makeGithub(claimModule, SLUG), slug: SLUG, number: 5120 }), deps: w.deps() });
  fs.mkdirSync(s.itemDir, { recursive: true });
  checkpoint.writeAdmit(s.itemDir, { wider });
  return { w, s };
}
const FACTS = {
  n: 3, of: 5, title: 'the summary line', doneWhenLine: 4, trips: 2, limit: 2, scope: 'task',
  failing: { file: 'tests/report-summary.test.js', name: 'a week with no items' }, built: [1, 2], workers: 8, points: 0.41,
};
const desc = (facts = {}) => {
  const f = { ...FACTS, ...facts };
  return {
    reason: 'third-trip-back', cause: 'tests-failed', where: { station: 'test', step: 'affected' }, title: TEST_HOLD.title, rule: TEST_HOLD.rule,
    found: testHoldFound(f), checked: "the engine's Test step, 3 runs for task 3", effects: testHoldEffects({ n: f.n, built: f.built }),
  };
};

test('AC17.1: the hold for task 3 reads as walk 1 draws it', (t) => {
  const { s } = state(t);
  const r = holds.ask(s, { asked: 0 }, desc());
  assert.ok(r.ok, r.detail);
  assert.deepStrictEqual(r.offers, offersFor('third-trip-back', { cause: 'tests-failed' }));
  assert.deepStrictEqual(r.text.split('\n'), [
    'Held at Test · claude-tweaks #5120 · the tests still fail after the trips back the route allows',
    '  task 3 of 5, from the plan: "the summary line" · done-when line 4',
    '  2 trips back for this task, of at most 2 · failing: tests/report-summary.test.js › a week with no items',
    '  tasks 1 and 2 are built and their tests pass',
    '  so far: 8 workers · 0.41 points',
    "Checked by code: the engine's Test step, 3 runs for task 3",
    'The rule for this kind of hold: change with a note when you can see what the builder missed; stop when the item is wrong.',
    // today's hold form keeps its mark and note-length lines
    'Needs reading: yes (not the acceptance question)',
    'A note is at most 2,000 characters; a longer one is not carried out and the question stays open.',
    '',
    'Answer as the first line of a comment on this issue:',
    '  /answer run-again        runs Test again on the branch brought up to date with main: no worker, no trip. If it fails again, this question comes back',
    '  /answer change <note>    task 3 is tried again with your note; tasks 1 and 2 are kept.',
    '  /answer stop             remove `ready`: the item returns to Shape. The engine removes its branch;',
    "                           the engine's one card comment, the last worker's card, stays on this issue.",
    'Your answer is carried out when the engine next runs on the machine. It replies here when it has.',
    'For a session instead: put the label `set-aside` on this issue. The engine takes that as a stop that keeps',
    "`ready`: it closes this question, removes its branch and releases its claim. The session lane's queue takes",
    "the item at its next pull, from main. Take the label off and the item is the engine's again, from the start.",
    '<!-- engine-question claude-tweaks#5120 q1 third-trip-back -->',
  ]);
  // the block's rows carry the comment's effect texts, one line each
  assert.deepStrictEqual(r.question.answers.map((row) => [row.word, row.effect]), [
    ['run-again', answers.WORDS['run-again'].test],
    ['change', 'task 3 is tried again with your note; tasks 1 and 2 are kept.'],
    ['stop', "remove `ready`: the item returns to Shape. The engine removes its branch; the engine's one card comment, the last worker's card, stays on this issue."],
  ]);
  assert.strictEqual(r.question.rule, TEST_HOLD.rule);
});

test('a task with no done-when line has no done-when part', () => {
  const found = testHoldFound({ ...FACTS, n: 6, of: 6, title: 'The retry loop never stops on a 4xx.', doneWhenLine: undefined });
  assert.strictEqual(found[0], 'task 6 of 6, from the plan: "The retry loop never stops on a 4xx."');
  assert.strictEqual(testHoldFound(FACTS)[0], 'task 3 of 5, from the plan: "the summary line" · done-when line 4');
});

test('AC17.2: the set-aside lines follow the answers, before the marker', (t) => {
  const lines = holds.ask(state(t).s, { asked: 0 }, desc()).text.split('\n');
  assert.deepStrictEqual(lines.slice(-4, -1), SET_ASIDE_LINES.split('\n'));
  assert.match(lines.at(-5), /^Your answer is carried out/);
  assert.ok(!holds.ask(state(t, false).s, { asked: 0 }, desc()).text.includes(SET_ASIDE_LINES));
});

test('AC14.1 (marker): highestAsk finds the medium hold\'s marker', (t) => {
  const { w, s } = state(t);
  const r = holds.ask(s, { asked: 0 }, desc());
  const comments = w.comments.filter((c) => c.number === 5120).map((c) => ({ login: c.login, body: c.body }));
  assert.strictEqual(comments.length, 1);
  assert.strictEqual(holds.highestAsk(comments, isMine, 'claude-tweaks', 5120), 1);
  const reply = '/answer change fix the fixture';
  assert.deepStrictEqual(answers.parseAnswer(reply, r.offers), answers.parseAnswer(reply, offersFor('third-trip-back', { cause: 'tests-failed' })));
  const parsed = answers.parseAnswer(reply, r.offers);
  assert.strictEqual(parsed.word, 'change');
  assert.strictEqual(parsed.note, 'fix the fixture');
});

test('the found lines: item scope, no failing test, points not known, built lists in words', () => {
  const found = (f) => testHoldFound({ ...FACTS, ...f });
  assert.strictEqual(found({ trips: 6, limit: 6, scope: 'item' })[1], '6 trips back for this item, of at most 6 · failing: tests/report-summary.test.js › a week with no items');
  assert.strictEqual(found({ failing: null })[1], '2 trips back for this task, of at most 2 · failing: (not named)');
  assert.strictEqual(found({ points: null })[3], 'so far: 8 workers · points not known');
  assert.strictEqual(found({ points: 1.5 })[3], 'so far: 8 workers · 1.50 points');
  assert.strictEqual(found({ built: [] })[2], 'no task is built yet');
  assert.strictEqual(found({ built: [1] })[2], 'task 1 is built and its tests pass');
  assert.strictEqual(found({ built: [1, 2, 4] })[2], 'tasks 1, 2 and 4 are built and their tests pass');
  assert.strictEqual(found({ trips: 1 })[1], '1 trip back for this task, of at most 2 · failing: tests/report-summary.test.js › a week with no items');
  assert.strictEqual(found({}).length, 4);
  assert.strictEqual(testHoldEffects({ n: 1, built: [] }).change, 'task 1 is tried again with your note; no task is built yet.');
  // a task with no done-when line names none
  assert.strictEqual(found({ doneWhenLine: undefined })[0], 'task 3 of 5, from the plan: "the summary line"');
  // a stop keeps one card, built tasks or none
  assert.strictEqual(testHoldEffects({ n: 1, built: [] }).stop, testHoldEffects({ n: 3, built: [1, 2] }).stop);
});

test('item scope reads of at most 6 for this item', (t) => {
  const text = holds.ask(state(t).s, { asked: 0 }, desc({ trips: 6, limit: 6, scope: 'item' })).text;
  assert.ok(text.split('\n').includes('  6 trips back for this item, of at most 6 · failing: tests/report-summary.test.js › a week with no items'), text);
});

test('points null reads points not known', (t) => {
  const text = holds.ask(state(t).s, { asked: 0 }, desc({ points: null })).text;
  assert.ok(text.split('\n').includes('  so far: 8 workers · points not known'), text);
});

test('Review Focus 4: a title holding @someone #12 is quieted and its reference removed', (t) => {
  const text = holds.ask(state(t).s, { asked: 0 }, desc({ title: 'ask @someone about #12', failing: { file: 'tests/a.test.js', name: 'pings @other on #34' } })).text;
  const lines = text.split('\n');
  assert.ok(lines[1].startsWith('  task 3 of 5, from the plan: "ask @\u200bsomeone about'), lines[1]);
  assert.ok(lines[2].includes('pings @\u200bother on'), lines[2]);
  for (const l of lines.slice(1, 3)) assert.ok(!/#\d/.test(l) && !/@(?!\u200b)/.test(l), l);
  assert.strictEqual(taskLine({ n: 1, of: 2, title: '#12' }), `task 1 of 2, from the plan: (${holds.NO_READING})`);
});

test('a hold with no title or effects is today\'s text', (t) => {
  const { s } = state(t, false);
  const r = holds.ask(s, { asked: 0 }, { reason: 'gap', where: { station: 'build', step: 'implement' }, found: ['x'], checked: 'a check' });
  assert.deepStrictEqual(r.text.split('\n'), [
    'Held at Build · claude-tweaks #5120 · the worker met a gap it cannot settle',
    '  x',
    'Checked by code: a check',
    "The rule for this kind of hold: change, with the worker's own suggested reading as the note, named as the worker's.",
    'Needs reading: yes (not the acceptance question)',
    'A note is at most 2,000 characters; a longer one is not carried out and the question stays open.',
    '',
    'Answer as the first line of a comment on this issue:',
    '  /answer change <note>    back to Build with your note, then Test, Review and Merge again',
    '  /answer stop             remove `ready`: the item returns to Shape. A branch the engine pushed is kept.',
    'Your answer is carried out when the engine next runs on the machine. It replies here when it has.',
    '<!-- engine-question claude-tweaks#5120 q1 gap -->',
  ]);
  assert.deepStrictEqual(r.question.answers.map((row) => [row.word, row.effect]), [
    ['change', 'back to Build with your note, then Test, Review and Merge again'],
    ['stop', 'remove `ready`: the item returns to Shape. A branch the engine pushed is kept.'],
  ]);
});

test('a caller\'s effect text holding a path under the engine folder reaches the block and the comment scrubbed', (t) => {
  const { w, s } = state(t);
  const r = holds.ask(s, { asked: 0 }, { ...desc(), effects: { ...testHoldEffects({ n: 3, built: [1, 2] }), change: `read ${w.dir}/notes first` } });
  const row = r.question.answers.find((x) => x.word === 'change').effect;
  assert.ok(row.includes('<engine folder>/notes') && !row.includes(w.dir), row);
  assert.ok(r.text.split('\n').includes(`  /answer change <note>    ${row}`), r.text);
});

test('a medium item\'s hold other than Test says a stop removes the branch; a small item\'s keeps its text', (t) => {
  const { s } = state(t);
  const at = { reason: 'gap', where: { station: 'build', step: 'implement' }, found: ['x'], checked: 'a check' };
  const medium = holds.ask(s, { asked: 0, route: 'medium' }, at);
  const stop = medium.question.answers.find((x) => x.word === 'stop').effect;
  assert.ok(stop.includes('The engine removes its branch') && !stop.includes('is kept'), stop);
  assert.ok(medium.text.includes('/answer stop             remove `ready`: the item returns to Shape. The engine removes its branch;'), medium.text);
  const small = holds.ask(s, { asked: 0, route: 'small' }, at);
  assert.ok(small.question.answers.find((x) => x.word === 'stop').effect.includes('A branch the engine pushed is kept.'));
});
