'use strict';
// The table of holds and the one question every hold asks on the issue (#6386, Task 5; storyboard 11).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { readText } = require('../../helpers/read-skill');
const { chmodDenialSkip } = require('../../helpers/root');
const LIB = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib');
const ENGINE = path.join(__dirname, '..', '..', '..', 'plugin', 'engine');
const { HOLDS, offersFor, questionText, ruleFor, RAN_RULE, SET_ASIDE_LINES } = require(path.join(LIB, 'engine', 'holds'));
const { makeState, hold, SetupFault } = require(path.join(LIB, 'engine', 'item-state'));
const checkpoint = require(path.join(LIB, 'engine', 'checkpoint'));
const shapes = require(path.join(LIB, 'engine', 'shapes'));
const { WORDS } = require(path.join(LIB, 'engine', 'answers'));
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
Needs reading: yes (a guarded file)
A note is at most 2,000 characters; a longer one is not carried out and the question stays open.

Answer as the first line of a comment on this issue:
  /answer merge            merge it. If main has moved since CI ran, the branch is brought up to date and CI runs once more first.
  /answer change <note>    close the pull request; back to Build with your note, then Test, Review and Merge again
  /answer stop             close the pull request and remove \`ready\`: the item returns to Shape. The branch is kept.
Your answer is carried out when the engine next runs on the machine. It replies here when it has.
<!-- engine-question widgets#7 q1 guarded-file -->`);
});

// References GitHub would link, and add a backlink to the issue they name: a bare #N, owner/repo#N, an issue URL.
const LINKING = ['#123', 'acme/widgets#4', 'https://github.com/acme/widgets/issues/5'];

test('the reviewer\'s reading posts with no reference that can link; the rule text and the /answer lines are as without it', () => {
  const reading = `It fixes ${LINKING[0]}, like ${LINKING[1]} (see ${LINKING[2]}) and @someone said.`;
  const facts = { reason: 'guarded-file', offers: offersFor('guarded-file', { atFacts: true }), pr: { number: 52, open: true }, station: 'merge' };
  const text = questionText(input('guarded-file', { ...facts, reading }));
  const line = text.split('\n').find((l) => l.startsWith("The reviewer's reading"));
  for (const ref of LINKING) assert.ok(!line.includes(ref), `${ref} is left in: ${line}`);
  assert.ok(!/#\d|issues\/\d|https?:/.test(line), line);
  assert.ok(line.includes('@​someone') && !line.includes('@​​'), 'quiet runs once over the whole question');
  // every other line is the same as the question's with a plain reading
  const plain = questionText(input('guarded-file', { ...facts, reading: 'plain' })).split('\n');
  const others = (lines) => lines.filter((l) => !l.startsWith("The reviewer's reading"));
  assert.deepStrictEqual(others(text.split('\n')), others(plain));
  assert.ok(text.includes(`The rule for this kind of hold: ${RULES['guarded-file']}`));
  assert.ok(text.includes('  /answer change <note>    close the pull request;'));
});

test('a reviewer\'s reading made only of references says so instead of an empty quote', () => {
  const facts = { offers: offersFor('guarded-file', { atFacts: true }), pr: { number: 52, open: true }, station: 'merge' };
  const line = (reading) => questionText(input('guarded-file', { ...facts, reading })).split('\n').find((l) => l.startsWith("The reviewer's reading"));
  assert.strictEqual(line(`${LINKING[0]}? ${LINKING[2]}.`), "The reviewer's reading, a model's and not a check: (it held only references to issues or pull requests, which are not shown)");
  assert.strictEqual(line('See #12 for it.'), "The reviewer's reading, a model's and not a check: \"See for it.\"", 'words left: the reading is shown');
});

test('merge is offered only at the facts step, for the three facts that hold', () => {
  for (const reason of Object.keys(HOLDS)) {
    const fact = ['guarded-file', 'no-merge-grant', 'screen-path'].includes(reason);
    const unmerged = reason === 'no-ci-run' ? ['run-again', 'change', 'stop'] : ['change', 'stop'];
    assert.deepStrictEqual(offersFor(reason, { atFacts: true }), fact ? ['merge', 'change', 'stop'] : unmerged, reason);
    assert.deepStrictEqual(offersFor(reason, { atFacts: false }), unmerged, reason);
  }
  assert.throws(() => offersFor('accept', { atFacts: true }), /no row/);
});

test('a hold at the plan station says change runs the planner again with the note; a Build hold keeps its text', () => {
  const plan = questionText(input('no-valid-card', { station: 'plan' })).split('\n');
  assert.strictEqual(plan[0], 'Held at Plan · widgets #7 · two tries ended without a valid card');
  assert.ok(plan.includes('  /answer change <note>    back to Plan: the planner runs again with your note, then Build, Test, Review and Merge'), plan.join('\n'));
  assert.ok(!plan.join('\n').includes('back to Build'), plan.join('\n'));
  const build = questionText(input('no-valid-card')).split('\n');
  assert.ok(build.includes('  /answer change <note>    back to Build with your note, then Test, Review and Merge again'), build.join('\n'));
  assert.deepStrictEqual(build.filter((l, i) => l !== plan[i]).length, 2, 'only the heading and the change line differ');
});

test('a question without a pull request offers change and stop with their no-pull-request texts', () => {
  const text = questionText(input('third-trip-back', { station: 'test' }));
  const lines = text.split('\n');
  assert.strictEqual(lines[0], 'Held at Test · widgets #7 · a third trip back to Build would be needed');
  assert.ok(!text.includes('/answer merge'));
  assert.ok(lines.includes('  /answer change <note>    back to Build with your note, then Test, Review and Merge again'), text);
  assert.ok(lines.includes('  /answer stop             remove `ready`: the item returns to Shape. A branch the engine pushed is kept.'), text);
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
  // a count seeded above zero (an item admitted again) repeats the same way: the repeat finds q2, not q1
  const d = holds.ask(s, { ...cp, asked: 1 }, { ...desc(), where: shapes.STEPS.IMPLEMENT });
  assert.strictEqual(d.id, c.id);
  assert.strictEqual(questions(w).length, 3);
});

// Nothing was held: no event, no question, no count, and the engine that ran the step is cleared.
function heldNothing(w) {
  assert.ok(!w.events().some((e) => e.kind === 'held'));
  const cp = w.cp();
  assert.deepStrictEqual([cp.held, cp.question, cp.asked, cp.engine], [undefined, undefined, undefined, null]);
  assert.deepStrictEqual(questions(w), []);
}
const RUNNING = { engine: { pid: 4242, bootId: 'boot-A' } };

test('a question that cannot be posted holds nothing', async (t) => {
  const { w, s } = seeded(t, RUNNING);
  w.commentsDown = true;
  await assert.rejects(() => hold(s, desc()), (err) => err instanceof SetupFault && /the question could not be posted: comment: /.test(err.message) && err.where === shapes.STEPS.IMPLEMENT);
  heldNothing(w);
});

test('a post that reports no comment id is not asked', (t) => {
  const { w, s } = seeded(t);
  w.commentNoId = true;
  const holds = require(path.join(LIB, 'engine', 'holds'));
  const r = holds.ask(s, checkpoint.readCheckpoint(w.itemDir), { ...desc(), where: shapes.STEPS.IMPLEMENT });
  assert.deepStrictEqual(r, { ok: false, detail: 'GitHub reported no comment id' });
});

test('a failing clear of the engine does not mask the error that ended the question', chmodDenialSkip('permission bits do not stop this user'), async (t) => {
  const { w, s } = seeded(t, RUNNING);
  w.commentReadsDown = true;
  // the folder turns read-only at the comments read: `asking` was written before it, the clear after it is refused
  const real = s.github;
  s.github = { ...real, api: (args, call) => { if (args.some((a) => /\/comments$/.test(a))) fs.chmodSync(w.itemDir, 0o500); return real.api(args, call); } };
  try {
    await assert.rejects(() => hold(s, desc()), (err) => err.name === 'GithubError');
  } finally { fs.chmodSync(w.itemDir, 0o700); }
});

test('a question line printed to the terminal is cut at 300 characters, keeping its spaces', async (t) => {
  const { w, s } = seeded(t);
  await hold(s, desc({ found: ['the worker met a gap it cannot settle: which?', `long  ${'y'.repeat(400)}`] }));
  const long = w.lines.find((l) => l.includes('long  yyy'));
  assert.ok(long, w.lines.join('\n'));
  assert.strictEqual(long.length, 300);
  assert.ok(long.endsWith('...') && long.includes('long  y'));
});

test('a question whose comments or own login cannot be read holds nothing: the read\'s GitHub error is thrown', async (t) => {
  for (const down of ['commentReadsDown', 'userDown']) {
    const { w, s } = seeded(t, RUNNING);
    w[down] = true;
    // the own login is read when a comment is compared with it, so one comment is there to be compared
    w.comments.push({ number: 7, id: ++w.commentIds, login: 'someone', type: 'User', body: 'hello' });
    await assert.rejects(() => hold(s, desc()), (err) => err.name === 'GithubError', down);
    heldNothing(w);
  }
});

test('an event text over 4,000 characters is cut at a whole line, and the event validates', async (t) => {
  const { w, s } = seeded(t);
  const found = Array.from({ length: 30 }, (_, i) => `${String(i).padStart(2, '0')} ${'x'.repeat(196)}`);
  await hold(s, desc({ found }));
  const held = w.events().find((e) => e.kind === 'held');
  const posted = questions(w)[0].body;
  assert.ok(posted.length > 4000 && held.text.length <= 4000 && held.text.length > 3500, `${posted.length} ${held.text.length}`);
  assert.ok(posted.startsWith(`${held.text}\n`), 'the event is the question up to a whole line');
  assert.ok(posted.split('\n').includes(held.text.split('\n').pop()), 'its last line is whole');
  assert.strictEqual(shapes.validateEvent(held).ok, true);
});

test('the terminal shows the question with its columns, and not its marker', async (t) => {
  const { w, s } = seeded(t);
  await hold(s, desc());
  assert.ok(w.lines.includes('#7    /answer change <note>    back to Build with your note, then Test, Review and Merge again'), w.lines.join('\n'));
  assert.ok(w.lines.includes('#7  Held at Build · widgets #7 · the worker met a gap it cannot settle'), w.lines.join('\n'));
  assert.ok(!w.lines.some((l) => l.includes('engine-question')), w.lines.join('\n'));
});

test('the question names no local path', async (t) => {
  const { w, s } = seeded(t);
  const r = await hold(s, desc({ found: [`the worker met a gap it cannot settle: is ${w.dir}/x right?`] }));
  const held = w.events().find((e) => e.kind === 'held');
  for (const text of [held.text, questions(w)[0].body, r.text, w.cp().held.text]) {
    assert.ok(text.includes('<engine folder>/x') && !text.includes(w.dir), text);
  }
});

test('a second hold of the same reason in the same visit posts a new question', async (t) => {
  const { w, s } = seeded(t);
  const r = await hold(s, desc());
  assert.deepStrictEqual([r.end, r.reason, r.text], ['held', 'gap', 'the worker met a gap it cannot settle: which?']);
  assert.strictEqual(w.cp().asked, 1);
  const firstId = w.cp().question.id;
  await hold(s, desc());
  assert.strictEqual(w.cp().asked, 2);
  const posted = questions(w);
  assert.deepStrictEqual(posted.map((c) => c.body.split('\n').pop()), ['<!-- engine-question widgets#7 q1 gap -->', '<!-- engine-question widgets#7 q2 gap -->']);
  assert.deepStrictEqual([w.cp().question, posted[1].id !== firstId], [{ id: posted[1].id, kind: 'gap', offers: ['change', 'stop'], where: { station: 'build', step: 'implement' } }, true]);
  const held = w.events().filter((e) => e.kind === 'held');
  assert.deepStrictEqual(held.map((e) => e.text), posted.map((c) => c.body), 'each held event carries its posted question');
  assert.ok(w.lines.some((l) => l === '#7  The rule for this kind of hold: change, with the worker\'s own suggested reading as the note, named as the worker\'s.'), w.lines.join('\n'));
});

// Every @ that could start a mention: one followed by a character other than a space or the zero-width space. Whether
// GitHub would pair backticks around it does not matter: none is left.
const live = (text) => [...String(text).matchAll(/@(?=[^\s\u200B])/g)].map((m) => m.index);

test('quiet leaves no @ that could start a mention, whatever the backticks, lines or other @s around it', () => {
  const { quiet } = require(path.join(LIB, 'engine', 'holds'));
  const Z = '\u200B';
  const cases = [
    ['ask @someone first', `ask @${Z}someone first`], // outside backticks
    ['see `git blame @someone` here', `see \`git blame @${Z}someone\` here`], // inside a code span: quieted too
    ['@a@b', `@${Z}a@${Z}b`], // chained: the second @ follows a letter, and is quieted too
    ['ping @alice@mastodon.social', `ping @${Z}alice@${Z}mastodon.social`],
    ['a ` b @someone', `a \` b @${Z}someone`], // an unbalanced backtick
    ['a `x\n\nask @x `c', `a \`x\n\nask @${Z}x \`c`], // backticks around a blank line
    ['as @org/team said', `as @${Z}org/team said`],
    ['@_x @-y @9', `@${Z}_x @${Z}-y @${Z}9`],
    ['mail a@b.example', `mail a@${Z}b.example`], // an address gets one too
    ['an @ alone, and @ at the end @', 'an @ alone, and @ at the end @'],
  ];
  for (const [input, want] of cases) {
    const got = quiet(input);
    assert.strictEqual(got, want, JSON.stringify(input));
    assert.deepStrictEqual(live(got), [], JSON.stringify(got));
    assert.strictEqual(quiet(got), got, 'quiet twice is quiet once');
  }
  // the checker itself sees the live ones
  assert.deepStrictEqual(live('ask @someone, `@other`, a@b'), [4, 15, 25]);
});

test('a model\'s text posted in a question notifies no one: every @ is quieted, once, over the joined lines', async (t) => {
  const Z = '\u200B';
  // found lines whose backticks pair across the join: quieting each piece apart left `@x` live here
  const joined = questionText({ ...input('gap'), found: ['a ` b', 'ask @x `c'], reading: '@a@b; `@kept`; mail a@b.example' });
  assert.deepStrictEqual(live(joined), [], joined);
  // the reading is a model's text, so it went through neutralize first: its backticks are plain quotes
  assert.ok(joined.includes(`  ask @${Z}x \`c`) && joined.includes(`"@${Z}a@${Z}b; '@${Z}kept'; mail a@${Z}b.example"`), joined);
  assert.ok(joined.endsWith('\n<!-- engine-question widgets#7 q1 gap -->'), 'the marker line stays byte-exact');
  const { w, s } = seeded(t);
  await hold(s, desc({
    found: ['the worker met a gap it cannot settle: ask @someone first?', "the worker's own suggested reading: as @org/team said"],
    reading: 'ping @alice@mastodon.social',
  }));
  const body = questions(w)[0].body;
  assert.deepStrictEqual(live(body), [], body);
  assert.ok(body.includes(`ask @${Z}someone first?`) && body.includes(`as @${Z}org/team said`) && body.includes(`ping @${Z}alice@${Z}mastodon.social`), body);
});

const mineLogin = (login) => login === 'engine-bot';
const cmt = (body, login = 'engine-bot') => ({ login, body });
const qn = (reason, ask) => questionText({ ...input(reason), ask }); // ends in the real marker line

test('AC1.1, AC1.2: highestAsk takes the highest number across question, accept and withdrawn markers', () => {
  const { highestAsk, withdrawnLine, WITHDRAWN } = require(path.join(LIB, 'engine', 'holds'));
  // every marker is built by the formatter that writes it, so a format change there fails here
  const { markerLine: acceptLine } = require(path.join(LIB, 'engine', 'take-out'));
  const three = [cmt(qn('ceiling', 1)), cmt(qn('third-trip-back', 2)), cmt(`Did this land?\n${acceptLine('widgets', 7, 3)}`)];
  assert.strictEqual(highestAsk(three, mineLogin, 'widgets', 7), 3);
  assert.strictEqual(highestAsk([...three, cmt(`${WITHDRAWN}\n${withdrawnLine('widgets', 7, 4)}`)], mineLogin, 'widgets', 7), 4);
  assert.strictEqual(highestAsk([], mineLogin, 'widgets', 7), 0);
  // numbers compare as numbers: q10 is above q9
  assert.strictEqual(highestAsk([cmt(qn('gap', 10)), cmt(qn('ceiling', 9))], mineLogin, 'widgets', 7), 10);
});

test('AC2.1: highestAsk ignores another issue, another repository and a comment not by the engine', () => {
  const { highestAsk } = require(path.join(LIB, 'engine', 'holds'));
  const base = [cmt(qn('gap', 2))];
  assert.strictEqual(highestAsk([...base, cmt('<!-- engine-question widgets#8 q9 gap -->')], mineLogin, 'widgets', 7), 2);
  assert.strictEqual(highestAsk([...base, cmt('<!-- engine-question widgets#70 q9 gap -->')], mineLogin, 'widgets', 7), 2);
  assert.strictEqual(highestAsk([...base, cmt('<!-- engine-question other#7 q9 gap -->')], mineLogin, 'widgets', 7), 2);
  assert.strictEqual(highestAsk([...base, cmt('<!-- engine-question widgets#7 q9 gap -->', 'someone')], mineLogin, 'widgets', 7), 2);
  assert.strictEqual(highestAsk([cmt('<!-- engine-question widgets#7 q9 gap -->', 'someone')], mineLogin, 'widgets', 7), 0);
});

test('highestAsk: a marker counts only as a whole line, and the repository name is matched literally', () => {
  const { highestAsk } = require(path.join(LIB, 'engine', 'holds'));
  assert.strictEqual(highestAsk([cmt('see <!-- engine-question widgets#7 q9 gap --> above')], mineLogin, 'widgets', 7), 0);
  assert.strictEqual(highestAsk([cmt('<!-- engine-question myXrepo#7 q9 gap -->')], mineLogin, 'my.repo', 7), 0);
  assert.strictEqual(highestAsk([cmt('<!-- engine-question my.repo#7 q5 gap -->')], mineLogin, 'my.repo', 7), 5);
  assert.strictEqual(highestAsk([cmt('<!-- engine-accept widgets#7 q6 -->\r\nmore')], mineLogin, 'widgets', 7), 6);
});

// #6808: every hold says its mark and its answers, and its `held` event carries the block.
const answerRowsOf = (body) => {
  const all = body.split('\n');
  const rows = [];
  for (const line of all.slice(all.indexOf('Answer as the first line of a comment on this issue:') + 1)) {
    if (line.startsWith('Your answer is carried out')) break;
    const m = /^  (\/answer \S+(?: <note>)?)\s+(.*)$/.exec(line);
    if (m) rows.push({ word: m[1].replace('/answer ', '').replace(' <note>', ''), usage: m[1], effect: m[2] });
    else rows[rows.length - 1].effect += ` ${line.trim()}`;
  }
  return rows;
};
const heldOf = (w) => w.events().filter((e) => e.kind === 'held').pop();
const NOTE_LINE = 'A note is at most 2,000 characters; a longer one is not carried out and the question stays open.';

test('AC5.1: every hold reason raises a held event whose block needs reading, with the why AC4 gives', async (t) => {
  const { NOTE_MAX } = require(path.join(LIB, 'engine', 'answers'));
  for (const reason of Object.keys(HOLDS)) {
    const { w, s } = seeded(t);
    await hold(s, desc({ reason }));
    const q = heldOf(w).question;
    assert.strictEqual(q.needsReading, true, reason);
    assert.deepStrictEqual(q.why, ['guarded-file', 'screen-path'].includes(reason) ? [reason] : ['not-the-acceptance'], reason);
    assert.strictEqual(q.noteMax, NOTE_MAX, reason);
    assert.strictEqual(shapes.validateEvent(heldOf(w)).ok, true, reason);
  }
  const { w, s } = seeded(t);
  await hold(s, desc({ reason: 'no-merge-grant', atFacts: true, extra: { reasons: ['screen-path', 'no-merge-grant', 'guarded-file'] } }));
  assert.deepStrictEqual(heldOf(w).question.why, ['guarded-file', 'screen-path']);
  const lines = questions(w)[0].body.split('\n');
  assert.ok(lines.includes('Needs reading: yes (a guarded file · a screen path)'), lines.join('\n'));
});

test('AC6.1: question.rule is the rule the comment prints, from the table or from a passed rule', async (t) => {
  const { w, s } = seeded(t);
  await hold(s, desc({ reason: 'gap' }));
  await hold(s, desc({ reason: 'third-trip-back', rule: 'the rule this run passed.' }));
  const posted = questions(w).map((c) => c.body);
  const ruleLine = (body) => body.split('\n').find((l) => l.startsWith('The rule for this kind of hold: ')).slice('The rule for this kind of hold: '.length);
  const events = w.events().filter((e) => e.kind === 'held');
  assert.strictEqual(events[0].question.rule, ruleLine(posted[0]));
  assert.strictEqual(events[0].question.rule, RULES.gap);
  assert.strictEqual(events[1].question.rule, 'the rule this run passed.');
  assert.strictEqual(events[1].question.rule, ruleLine(posted[1]));
});

test('AC6.1: a passed rule holding a machine path reaches question.rule scrubbed, equal to the comment\'s rule line', async (t) => {
  const { w, s } = seeded(t);
  await hold(s, desc({ reason: 'third-trip-back', rule: `stop, and read ${w.dir}/notes first.` }));
  const posted = questions(w)[0].body;
  const line = posted.split('\n').find((l) => l.startsWith('The rule for this kind of hold: ')).slice('The rule for this kind of hold: '.length);
  const q = w.events().find((e) => e.kind === 'held').question;
  assert.ok(line.includes('<engine folder>/notes') && !line.includes(w.dir), line);
  assert.strictEqual(q.rule, line);
});

test('AC6.2: question.answers are the comment\'s /answer rows, with and without a pull request', async (t) => {
  for (const pr of [null, { number: 52, open: true }]) {
    const { w, s } = seeded(t);
    await hold(s, desc({ reason: 'guarded-file', atFacts: true, pr }));
    assert.deepStrictEqual(heldOf(w).question.answers, answerRowsOf(questions(w)[0].body));
    assert.strictEqual(heldOf(w).question.answers.length, 3);
  }
  const withPr = seeded(t); await hold(withPr.s, desc({ pr: { number: 52, open: true } }));
  const without = seeded(t); await hold(without.s, desc());
  const stop = (x) => heldOf(x.w).question.answers.find((r) => r.word === 'stop').effect;
  assert.notStrictEqual(stop(withPr), stop(without));
});

test('AC7.2, AC8.2, AC10.2: a hold has no usual answer, no stand-in, and the note limit under its rule', async (t) => {
  const { STAND_IN_TEXT } = require(path.join(LIB, 'engine', 'question'));
  const { w, s } = seeded(t);
  await hold(s, desc());
  const q = heldOf(w).question;
  assert.deepStrictEqual([q.usual, q.usualWhy, q.standIn, q.standInText], [null, null, 'not-handed-over', STAND_IN_TEXT['not-handed-over']]);
  const body = questions(w)[0].body;
  assert.ok(!body.includes('It came to you because') && !/usual answer/i.test(body));
  const lines = body.split('\n');
  const at = lines.indexOf(`The rule for this kind of hold: ${RULES.gap}`);
  assert.strictEqual(lines[at + 1], 'Needs reading: yes (not the acceptance question)');
  assert.strictEqual(lines[at + 2], NOTE_LINE);
  assert.strictEqual(lines[at + 3], '');
  assert.ok(lines.includes('  /answer change <note>    back to Build with your note, then Test, Review and Merge again'), 'column width kept');
});

test('AC15.2: the block holds no reading, found or checked text', async (t) => {
  const { w, s } = seeded(t);
  await hold(s, desc({ found: ['FOUNDMARK line'], checked: 'CHECKEDMARK', reading: 'READINGMARK' }));
  const strings = [];
  JSON.stringify(heldOf(w).question, (k, v) => { if (typeof v === 'string') strings.push(v); return v; });
  assert.ok(strings.length > 5);
  for (const text of strings) assert.ok(!/FOUNDMARK|CHECKEDMARK|READINGMARK/.test(text), text);
});

test('a question found already posted still returns its block', (t) => {
  const { w, s } = seeded(t);
  const holdsMod = require(path.join(LIB, 'engine', 'holds'));
  const cp = checkpoint.readCheckpoint(w.itemDir);
  const a = holdsMod.ask(s, cp, { ...desc(), where: shapes.STEPS.IMPLEMENT });
  const b = holdsMod.ask(s, cp, { ...desc(), where: shapes.STEPS.IMPLEMENT });
  assert.strictEqual(b.id, a.id);
  assert.ok(b.question && b.question.needsReading === true);
  assert.deepStrictEqual(b.question, a.question);
});

// ---- #6809: run-again ----
const RAN = ['run-again', 'change', 'stop'];
const RAN_LINE = 'The rule for this kind of hold: stop, unless the failures are not the change\'s own; then run again once their cause is gone.';

test('AC1.1 AC1.2 AC1.3: run-again is offered by cause', () => {
  for (const cause of ['tests-failed', 'ci-red']) assert.deepStrictEqual(offersFor('third-trip-back', { cause }), RAN, cause);
  assert.deepStrictEqual(offersFor('no-ci-run'), RAN);
  assert.deepStrictEqual(offersFor('third-trip-back'), ['change', 'stop']);
  for (const cause of ['finding', 'conflict', 'convention-not-read']) assert.deepStrictEqual(offersFor('third-trip-back', { cause }), ['change', 'stop'], cause);
});

test('AC3.2: no offer set holds both merge and run-again', () => {
  for (const reason of Object.keys(HOLDS)) {
    for (const cause of [null, 'tests-failed', 'ci-red', 'finding', 'conflict', 'convention-not-read']) {
      for (const atFacts of [false, true]) {
        const offers = offersFor(reason, { atFacts, cause });
        assert.ok(!(offers.includes('merge') && offers.includes('run-again')), `${reason} ${cause} ${atFacts}`);
      }
    }
  }
});

test('AC4.1 AC4.2 AC4.3: the run-again line names the step it runs again, before change, under the run rule', () => {
  const at = (station, cause) => questionText(input('third-trip-back', { station, cause, offers: offersFor('third-trip-back', { cause }) })).split('\n');
  const test_ = at('test', 'tests-failed');
  const i = test_.findIndex((l) => l.startsWith('  /answer run-again'));
  assert.ok(i >= 0 && test_[i].endsWith(WORDS['run-again'].test), test_.join('\n'));
  assert.ok(i < test_.findIndex((l) => l.startsWith('  /answer change')));
  assert.ok(test_.includes(RAN_LINE));
  const ci = at('merge', 'ci-red');
  assert.ok(ci.find((l) => l.startsWith('  /answer run-again')).endsWith(WORDS['run-again'].ci));
  const finding = at('review', 'finding');
  assert.ok(!finding.some((l) => l.includes('/answer run-again')));
  assert.ok(finding.includes('The rule for this kind of hold: stop.'));
  assert.strictEqual(ruleFor('third-trip-back', 'finding'), 'stop.');
  assert.strictEqual(ruleFor('no-ci-run'), 'stop.');
  assert.strictEqual(ruleFor('third-trip-back', 'ci-red'), RAN_RULE);
  assert.ok(!RAN_RULE.includes('@'));
  assert.strictEqual(RAN_LINE, `The rule for this kind of hold: ${RAN_RULE}`);
});

// ---- #6815: the deputy's marker ----

const deputyMod = require(path.join(LIB, 'engine', 'deputy'));
// A deputy answer's comment as the engine posts it: the text, then the real marker line.
const deputyComment = (ask, hold = 'ceiling', login = 'engine-bot', number = 7) => cmt(`Answered for you · widgets #${number} · by the deputy (a model)\n${deputyMod.markerLine('widgets', number, ask, hold)}`, login);

test('AC13.1: highestAsk returns the q of an engine-deputy marker when it is the highest', () => {
  const { highestAsk } = require(path.join(LIB, 'engine', 'holds'));
  assert.strictEqual(highestAsk([cmt(qn('ceiling', 1)), deputyComment(2)], mineLogin, 'widgets', 7), 2);
  assert.strictEqual(highestAsk([deputyComment(4, 'no-ci-run')], mineLogin, 'widgets', 7), 4);
  // a deputy marker below a question's does not lower it; another issue's, or one not by the engine, is not counted
  assert.strictEqual(highestAsk([deputyComment(1), cmt(qn('gap', 3))], mineLogin, 'widgets', 7), 3);
  assert.strictEqual(highestAsk([cmt(qn('ceiling', 1)), deputyComment(5, 'ceiling', 'someone'), deputyComment(6, 'ceiling', 'engine-bot', 8)], mineLogin, 'widgets', 7), 1);
});

test('AC13.2: a question asked after a deputy answer takes the next number', (t) => {
  const { w, s } = seeded(t);
  const holds = require(path.join(LIB, 'engine', 'holds'));
  w.comments.push({ number: 7, id: 5, type: 'Bot', ...deputyComment(2) });
  const asked = holds.highestAsk(w.comments, mineLogin, 'widgets', 7);
  assert.strictEqual(asked, 2);
  const cp = checkpoint.readCheckpoint(w.itemDir);
  const a = holds.ask(s, { ...cp, asked }, { ...desc(), where: shapes.STEPS.IMPLEMENT });
  assert.strictEqual(a.ask, 3);
  assert.ok(a.text.endsWith('<!-- engine-question widgets#7 q3 gap -->'), a.text);
});

test('deputyAnswered reads the newest engine-deputy marker of the engine own comments only', () => {
  const { deputyAnswered } = require(path.join(LIB, 'engine', 'holds'));
  assert.strictEqual(deputyAnswered([], mineLogin, 'widgets', 7), null);
  assert.strictEqual(deputyAnswered([cmt(qn('ceiling', 1))], mineLogin, 'widgets', 7), null);
  assert.deepStrictEqual(deputyAnswered([deputyComment(1)], mineLogin, 'widgets', 7), { ask: 1, hold: 'ceiling', decision: 'change' });
  // the newest of the engine's own, its decision the one rule 1 allows the hold; another login's and another issue's are not read
  const list = [deputyComment(1), deputyComment(2, 'no-ci-run'), deputyComment(3, 'no-valid-card', 'someone'), deputyComment(4, 'ceiling', 'engine-bot', 8)];
  assert.deepStrictEqual(deputyAnswered(list, mineLogin, 'widgets', 7), { ask: 2, hold: 'no-ci-run', decision: 'run-again' });
  assert.strictEqual(deputyAnswered([deputyComment(3, 'no-valid-card', 'someone')], mineLogin, 'widgets', 7), null);
  // a marker counts only as a whole line
  assert.strictEqual(deputyAnswered([cmt(`see ${deputyMod.markerLine('widgets', 7, 1, 'ceiling')} above`)], mineLogin, 'widgets', 7), null);
});

// #6956 Task 3: the deputy's draft in the question.
const deputyRule = require(path.join(LIB, 'engine', 'deputy-rule'));
const DRAFT = { answer: 'change', note: 'read only the top part of src/a.js', quotes: ['STATUS: partial', 'Changed: src/a.js (1 line)'] };
const drafted = (reason, ask, draft = DRAFT) => questionText({ ...input(reason), ask, draft });

// The question with no draft, derived from the code at the task's base (0bcfc32) and written out, so a change to it goes red here.
const NO_DRAFT_CEILING_Q2 = 'Held at Build · widgets #7 · two tries ended at a ceiling or with a partial card\n'
  + '  one thing found\n'
  + 'Checked by code: a check\n'
  + 'The rule for this kind of hold: stop to split it, when the change itself is large; when one large file filled the context, change with a note naming the part to read.\n'
  + 'Needs reading: yes (not the acceptance question)\n'
  + 'A note is at most 2,000 characters; a longer one is not carried out and the question stays open.\n'
  + '\n'
  + 'Answer as the first line of a comment on this issue:\n'
  + '  /answer change <note>    back to Build with your note, then Test, Review and Merge again\n'
  + '  /answer stop             remove `ready`: the item returns to Shape. A branch the engine pushed is kept.\n'
  + 'Your answer is carried out when the engine next runs on the machine. It replies here when it has.\n'
  + '<!-- engine-question widgets#7 q2 ceiling -->';

test('#6956 AC6.1: the draft lines sit after the found, checked and reading lines and before the rule line', () => {
  const lines = drafted('ceiling', 2).split('\n');
  const at = lines.indexOf('The deputy (a model) suggests: change');
  assert.ok(at > 0, lines.join('\n'));
  assert.deepStrictEqual(lines.slice(at, at + 5), [
    'The deputy (a model) suggests: change', '  Its note: "read only the top part of src/a.js"',
    '  It quotes: "STATUS: partial"', '  It quotes: "Changed: src/a.js (1 line)"', `The rule for this kind of hold: ${RULES.ceiling}`,
  ]);
  assert.ok(lines.indexOf('Checked by code: a check') < at);
  const again = drafted('no-ci-run', 2, { answer: 'run-again', quotes: ['no run started for the head commit'] }).split('\n');
  assert.ok(again.includes('The deputy (a model) suggests: run-again') && !again.some((l) => l.startsWith('  Its note:')));
  assert.ok(again.includes('  It quotes: "no run started for the head commit"'));
});

test('#6956 AC6.1: with no draft the question is the one written out above, and draft null is the same', () => {
  assert.strictEqual(questionText({ ...input('ceiling'), ask: 2 }), NO_DRAFT_CEILING_Q2);
  assert.strictEqual(questionText({ ...input('ceiling'), ask: 2, draft: null }), NO_DRAFT_CEILING_Q2);
});

test('#6956 AC6.1: a quote goes through modelText: a reference and a markdown link are made inert', () => {
  const text = drafted('ceiling', 2, { answer: 'change', note: 'n', quotes: ['see #123 and [x](http://e.example)'] });
  const line = text.split('\n').find((l) => l.startsWith('  It quotes:'));
  assert.ok(!line.includes('#123') && line.includes('] ('), line);
});

test('#6956 AC21.1 AC21.2 AC21.3: the draft marker sits directly before the question marker; only its own reader reads it', () => {
  const lines = drafted('ceiling', 3).split('\n');
  assert.strictEqual(lines[lines.length - 1], '<!-- engine-question widgets#7 q3 ceiling -->');
  assert.strictEqual(lines[lines.length - 2], '<!-- engine-deputy-draft widgets#7 q3 ceiling -->');
  assert.strictEqual(lines[lines.length - 2], deputyRule.draftMarkerLine('widgets', 7, 3, 'ceiling'));
  assert.deepStrictEqual(deputyRule.draftMarkerPattern('widgets', 7).exec(lines[lines.length - 2]).slice(1), ['3', 'ceiling']);
  assert.strictEqual(deputyRule.markerPattern('widgets', 7).exec(lines[lines.length - 2]), null);
  assert.strictEqual(deputyRule.draftMarkerPattern('widgets', 7).exec(deputyRule.markerLine('widgets', 7, 3, 'ceiling')), null);
  assert.strictEqual(deputyRule.draftMarkerPattern('my.repo', 7).exec('<!-- engine-deputy-draft myXrepo#7 q3 ceiling -->'), null);
  assert.ok(!questionText({ ...input('ceiling'), ask: 3 }).includes('engine-deputy-draft'), 'no draft: no draft marker');
});

test('#6956 AC22.2: highestAsk reads the same number with and without the draft marker', () => {
  const { highestAsk } = require(path.join(LIB, 'engine', 'holds'));
  const withDraft = [cmt(qn('gap', 1)), cmt(drafted('ceiling', 2))];
  const without = [cmt(qn('gap', 1)), cmt(qn('ceiling', 2))];
  assert.strictEqual(highestAsk(withDraft, mineLogin, 'widgets', 7), highestAsk(without, mineLogin, 'widgets', 7));
  assert.strictEqual(highestAsk([cmt(deputyRule.draftMarkerLine('widgets', 7, 9, 'ceiling'))], mineLogin, 'widgets', 7), 0);
});

test('#6956 AC21.4: deputyDrafted reads the newest draft marker of the engine own comments only', () => {
  const { deputyDrafted } = require(path.join(LIB, 'engine', 'holds'));
  assert.strictEqual(deputyDrafted([cmt(qn('ceiling', 1))], mineLogin, 'widgets', 7), null);
  assert.deepStrictEqual(deputyDrafted([cmt(drafted('ceiling', 2))], mineLogin, 'widgets', 7), { ask: 2, hold: 'ceiling', answer: 'change' });
  assert.strictEqual(deputyDrafted([cmt(drafted('ceiling', 2), 'someone')], mineLogin, 'widgets', 7), null);
  assert.strictEqual(deputyDrafted([cmt('<!-- engine-deputy-draft widgets#7 q2 gap -->')], mineLogin, 'widgets', 7), null, 'a hold rule 1 does not take');
  const two = [cmt(drafted('ceiling', 2)), cmt(drafted('no-ci-run', 4, { answer: 'run-again', quotes: ['q'] }))];
  assert.deepStrictEqual(deputyDrafted(two, mineLogin, 'widgets', 7), { ask: 4, hold: 'no-ci-run', answer: 'run-again' });
});

test('#6956 AC15.1 AC15.3 AC15.4 AC15.5: the next hold after a sent draft is held-again, once; a wait before it keeps the owed outcome', async (t) => {
  const { w, s } = seeded(t, { draftSent: true, held: null, question: null, last: { station: 'build', step: 'implement', try: 1 } });
  const state = require(path.join(LIB, 'engine', 'item-state'));
  state.waitFor(s, 'tokens', 'no room', { scope: 'item', where: shapes.STEPS.IMPLEMENT });
  assert.strictEqual(w.cp().draftSent, true, 'a wait keeps it');
  await hold(s, { ...desc(), where: shapes.STEPS.IMPLEMENT });
  const helds = w.events().filter((e) => e.kind === 'held');
  assert.deepStrictEqual(helds.map((e) => e.draftOutcome), ['held-again']);
  assert.strictEqual(w.cp().draftSent, null);
  // a second, later hold: the outcome was written once and is not owed again
  const writeCp = require(path.join(LIB, 'engine', 'checkpoint'));
  writeCp.writeCheckpoint(w.itemDir, writeCp.bump(w.cp(), { held: null, question: null }), w.ctx().now);
  await hold(s, { ...desc(), where: shapes.STEPS.IMPLEMENT });
  const both = w.events().filter((e) => e.kind === 'held');
  assert.strictEqual(both.length, 2, 'the second hold wrote its own held event');
  assert.deepStrictEqual(both.map((e) => e.draftOutcome), ['held-again', undefined]);
});

// ---- the count of visits that started behind main, and the lines a question carries (#6957) ----
const BV = (patch) => ({ branchVisits: { behind: 0, updated: false, conflictFiles: null, ...patch } });
const CONFLICT_PREFIX = 'its branch conflicts with main in ';
const UPDATED = 'its branch was brought up to date with main before this visit';

test('AC10.2: every held event carries behindVisits, 0 when none', async (t) => {
  const { w, s } = seeded(t, BV({}));
  await hold(s, desc());
  assert.strictEqual(heldOf(w).behindVisits, 0);
  assert.strictEqual(shapes.validateEvent(heldOf(w)).ok, true);
});

test('AC10.3: behindVisits counts the visits since the previous held event and the move resets the count', async (t) => {
  const { w, s } = seeded(t, { ...BV({ behind: 2 }), branchVisit: { visit: 2, fields: { branchState: 'behind' } } });
  await hold(s, desc());
  assert.strictEqual(heldOf(w).behindVisits, 2);
  const after = checkpoint.readCheckpoint(w.itemDir);
  assert.deepStrictEqual(after.branchVisits, { behind: 0, updated: false, conflictFiles: null });
  // a hold inside a visit keeps cp.visit: the remembered fields must not repeat on its next started event
  assert.strictEqual(after.branchVisit, null);
});

test('AC10.3: a hold leaves a remembered update alone: a hold is no visit', async (t) => {
  const { w, s } = seeded(t, { ...BV({ behind: 1 }), branchUpdate: { commit: 'a'.repeat(40) } });
  const before = checkpoint.readCheckpoint(w.itemDir).branchUpdate;
  await hold(s, desc());
  assert.deepStrictEqual(checkpoint.readCheckpoint(w.itemDir).branchUpdate, before);
});

test('AC10.4: a checkpoint without branchVisits gives behindVisits 0', async (t) => {
  const { w, s } = seeded(t);
  const cp = checkpoint.readCheckpoint(w.itemDir);
  assert.strictEqual(cp.branchVisits, undefined);
  await hold(s, desc());
  assert.strictEqual(heldOf(w).behindVisits, 0);
});

test('AC11.1: a question after an update holds the brought-up-to-date line, whatever later visits found', async (t) => {
  const { w, s } = seeded(t, BV({ behind: 3, updated: true }));
  await hold(s, desc());
  const lines = questions(w)[0].body.split('\n');
  assert.ok(lines.includes(`  ${UPDATED}`), lines.join('\n'));
  assert.ok(!lines.some((l) => l.includes('conflicts with main')));
});

test('AC11.2: a question after a conflict holds the conflict line', async (t) => {
  for (const [n, text] of [[3, '3 files'], [1, '1 file']]) {
    const { w, s } = seeded(t, BV({ conflictFiles: n }));
    await hold(s, desc());
    const lines = questions(w)[0].body.split('\n');
    assert.ok(lines.includes(`  ${CONFLICT_PREFIX}${text}`), lines.join('\n'));
    assert.ok(!lines.some((l) => l.includes('brought up to date')));
  }
});

test('AC11.2: the conflict line comes before the brought-up-to-date line, after the hold\'s own found lines', async (t) => {
  const { w, s } = seeded(t, BV({ conflictFiles: 2, updated: true }));
  await hold(s, desc());
  const lines = questions(w)[0].body.split('\n');
  const at = (x) => lines.indexOf(`  ${x}`);
  assert.ok(at(desc().found[0]) >= 0 && at(desc().found[0]) < at('its branch conflicts with main in 2 files'));
  assert.strictEqual(at(UPDATED), at('its branch conflicts with main in 2 files') + 1);
});

test('AC11.3: a question with neither has neither line', async (t) => {
  const { w, s } = seeded(t, BV({ behind: 2 }));
  await hold(s, desc());
  const body = questions(w)[0].body;
  assert.ok(!body.includes('conflicts with main') && !body.includes('brought up to date'), body);
});

test('a third-trip hold from Review after a Test conflict keeps the conflict line', async (t) => {
  const { w, s } = seeded(t, BV({ behind: 1, conflictFiles: 2 }));
  await hold(s, desc({ reason: 'third-trip-back', where: { station: 'review', step: 'review' } }));
  const lines = questions(w)[0].body.split('\n');
  assert.ok(lines.includes('  its branch conflicts with main in 2 files'), lines.join('\n'));
  assert.strictEqual(heldOf(w).behindVisits, 1);
  assert.deepStrictEqual(checkpoint.readCheckpoint(w.itemDir).branchVisits, { behind: 0, updated: false, conflictFiles: null });
});

test('branchLines: conflict first, then updated; none when neither', () => {
  const { branchLines } = require(path.join(LIB, 'engine', 'holds'));
  assert.deepStrictEqual(branchLines({ updated: true, conflictFiles: 1 }), ['its branch conflicts with main in 1 file', UPDATED]);
  assert.deepStrictEqual(branchLines({ updated: false, conflictFiles: null }), []);
});

// ---- #6954: the worker's passage ----

const PASSAGE_HEAD = 'What the worker left (its own words, not checked):';
const RULE_PREFIX = 'The rule for this kind of hold: ';
// A card in the item's folder as Build saves it, and the admitted title.
function withCard(w, { did = 'a change.', decided = 'the smallest one.', open = 'which one?', reading = null, status = 'gap', title = 'Do a thing' } = {}) {
  checkpoint.writeAdmit(w.itemDir, { issue: { title } });
  const lines = ['CARD 1', 'Item: widgets#7', `Did: ${did}`, 'Changed: src/a.js (1 line)', `Decided: ${decided}`, 'For the next step: nothing.', `Open: ${open}`];
  if (reading !== null) lines.push(`Reading: ${reading}`);
  lines.push(`STATUS: ${status}`);
  checkpoint.writeCard(w.itemDir, `${lines.join('\n')}\n`);
}
// From the rule line to the marker: the engine's own lines after the passage.
const fromRule = (body) => body.slice(body.indexOf(`\n${RULE_PREFIX}`));

test('AC6.1 AC6.2 AC6.3: the passage sits after Checked by code and the reading, before the rule', async (t) => {
  const { w, s } = seeded(t);
  withCard(w, { reading: 'the first one' });
  await hold(s, desc({ reading: 'a model reads it so' }));
  const lines = questions(w)[0].body.split('\n');
  const at = (p) => lines.findIndex((l) => l.startsWith(p));
  const order = [at('Checked by code: '), at("The reviewer's reading"), at(PASSAGE_HEAD), at(RULE_PREFIX)];
  assert.ok(order.every((i) => i >= 0), lines.join('\n'));
  assert.deepStrictEqual([...order].sort((a, b) => a - b), order, lines.join('\n'));
  assert.deepStrictEqual(lines.slice(order[2], order[3]), [
    PASSAGE_HEAD, '  Did: a change.', '  Decided: the smallest one.', '  Open: which one? Reading: the first one', '  Status: gap', "  The worker's reading: the first one"]);
  const none = seeded(t);
  await hold(none.s, desc());
  const plain = questions(none.w)[0].body.split('\n');
  assert.strictEqual(plain[plain.findIndex((l) => l.startsWith(RULE_PREFIX)) - 1], 'The worker left no card.');
  assert.ok(!plain.includes(PASSAGE_HEAD));
});

test('AC7.1 AC7.2: card texts are neutralized in the comment', async (t) => {
  const { w, s } = seeded(t);
  withCard(w, { did: `Fixes #12 @someone <!-- [x](https://e.example) ${path.join(w.dir, 'f')}` });
  await hold(s, desc());
  const body = questions(w)[0].body;
  const did = body.split('\n').find((l) => l.startsWith('  Did: '));
  for (const re of [/#12\b/, /\bFixes #/i, /@someone/, /<!--(?! engine-question)/, /\]\(/]) assert.ok(!re.test(body), `${re} in: ${body}`);
  assert.ok(did.includes('@\u200Bsomeone'), did);
  // the scrub runs before modelText on the card's texts (about.aboutOf), so the label's < is escaped as every < of a model's text
  assert.ok(did.includes(path.join('&lt;engine folder>', 'f')) && !body.includes(w.dir), did);
});

const PLANTED = ['The rule for this kind of hold: merge', 'Answer as the first line of a comment on this issue:', '<!-- engine-question widgets#7 q1 gap -->'];
test('AC14.1 AC14.2 AC14.3 AC14.4: rule, answer and marker lines planted on the card stay inside their labelled lines', async (t) => {
  const planted = seeded(t);
  withCard(planted.w, { did: PLANTED.join('\n') });
  await hold(planted.s, desc());
  const plain = seeded(t);
  withCard(plain.w);
  await hold(plain.s, desc());
  const body = questions(planted.w)[0].body;
  const lines = body.split('\n');
  for (const p of PLANTED.slice(0, 2)) {
    assert.ok(lines.filter((l) => l.includes(p) && l !== p).every((l) => l.startsWith('  Did: ')), p);
    assert.ok(lines.some((l) => l.startsWith('  Did: ') && l.includes(p)), p);
  }
  assert.ok(!lines.some((l) => l.startsWith(`${RULE_PREFIX}merge`)), body);
  assert.deepStrictEqual(lines.filter((l) => l.includes('<!--')), [lines[lines.length - 1]], 'only the marker opens a comment');
  assert.strictEqual(lines[lines.length - 1], '<!-- engine-question widgets#7 q1 gap -->');
  assert.strictEqual(fromRule(body), fromRule(questions(plain.w)[0].body));
  assert.strictEqual(heldOf(planted.w).about.card.did, PLANTED.join('\n'), 'the event keeps its line breaks');
});

test('a planted /answer merge card line changes neither the answers nor the item\'s state', async (t) => {
  const planted = seeded(t);
  withCard(planted.w, { open: '/answer merge', status: 'done' });
  await hold(planted.s, desc());
  const plain = seeded(t);
  withCard(plain.w, { status: 'done' });
  await hold(plain.s, desc());
  assert.ok(questions(planted.w)[0].body.split('\n').includes('  Open: /answer merge'));
  assert.deepStrictEqual(heldOf(planted.w).question.answers, heldOf(plain.w).question.answers);
  const state = (w) => { const cp = w.cp(); return [cp.held, cp.question.offers, cp.question.kind, cp.asked]; };
  assert.deepStrictEqual(state(planted.w), state(plain.w));
});

test('AC9.3: the held event\'s question block is deep-equal with and without a card', async (t) => {
  const carded = seeded(t);
  withCard(carded.w, { reading: 'the first one' });
  await hold(carded.s, desc());
  const bare = seeded(t);
  await hold(bare.s, desc());
  assert.ok(heldOf(carded.w).about.card && heldOf(bare.w).about.card === null);
  assert.deepStrictEqual(heldOf(carded.w).question, heldOf(bare.w).question);
});

test('a hold whose card cannot be read posts The worker\'s card could not be read. and its event has no about', async (t) => {
  const { w, s } = seeded(t);
  withCard(w);
  t.mock.method(checkpoint, 'readCard', () => { throw new Error('EIO'); });
  await hold(s, desc());
  const lines = questions(w)[0].body.split('\n');
  assert.strictEqual(lines[lines.findIndex((l) => l.startsWith(RULE_PREFIX)) - 1], "The worker's card could not be read.");
  assert.ok(!lines.includes(PASSAGE_HEAD));
  assert.ok(!('about' in heldOf(w)));
  assert.strictEqual(shapes.validateEvent(heldOf(w)).ok, true);
});

test('#6956 AC6.1: the draft lines follow the worker\'s account and precede the rule line', async (t) => {
  const { w, s } = seeded(t);
  withCard(w, { reading: 'the first one' });
  t.mock.method(deputyMod, 'run', async () => ({ answered: false, ended: false, outcome: 'drafted', cause: 'drafted', reading: null, points: 0, failing: [], draft: DRAFT, standIn: 'drafted', standInText: 'the deputy drafted an answer; sending it is yours', block: null, notice: null }));
  await hold(s, desc());
  const lines = questions(w)[0].body.split('\n');
  const at = (p) => lines.findIndex((l) => l.startsWith(p));
  const order = [at(PASSAGE_HEAD), at("  The worker's reading: "), at('The deputy (a model) suggests: '), at('  Its note: '), at('  It quotes: '), at(RULE_PREFIX)];
  assert.ok(order.every((i) => i >= 0), lines.join('\n'));
  assert.deepStrictEqual([...order].sort((a, b) => a - b), order, lines.join('\n'));
  assert.deepStrictEqual(lines.slice(order[1], order[5] + 1), [
    "  The worker's reading: the first one",
    'The deputy (a model) suggests: change',
    '  Its note: "' + DRAFT.note + '"',
    ...DRAFT.quotes.map((q) => '  It quotes: "' + q + '"'),
    RULE_PREFIX + ruleFor('gap'),
  ]);
  assert.strictEqual(lines[lines.length - 2], deputyRule.draftMarkerLine('widgets', 7, 1, 'gap'));
  assert.strictEqual(lines[lines.length - 1], '<!-- engine-question widgets#7 q1 gap -->');
});

// ---- #7016: the builder's words after Needs: other ----

const BUILDER_PREFIX = 'The builder says, not checked: ';
// A valid card with a Needs line in the item's folder.
function withNeedsCard(w, needs) {
  const lines = ['CARD 1', 'Item: widgets#7', 'Did: a change.', 'Changed: src/a.js (1 line)', 'Decided: the smallest one.', 'For the next step: nothing.', 'Open: which one?', ...(needs === null ? [] : [`Needs: ${needs}`]), 'STATUS: gap'];
  checkpoint.writeCard(w.itemDir, `${lines.join('\n')}\n`);
}

test('a hold after a Needs: other card shows the builder\'s words above the rule line', async (t) => {
  const { w, s } = seeded(t);
  withNeedsCard(w, 'other needs `jq`, which is not on this machine');
  await hold(s, desc());
  const lines = questions(w)[0].body.split('\n');
  const at = lines.indexOf(`${BUILDER_PREFIX}needs 'jq', which is not on this machine`); // the model-words path turns a backtick into a quote
  assert.ok(at >= 0, lines.join('\n'));
  assert.ok(at > lines.findIndex((l) => l.startsWith('Checked by code: ')), lines.join('\n'));
  assert.ok(at < lines.findIndex((l) => l.startsWith(RULE_PREFIX)), lines.join('\n'));
});

test('no builder line for another need, no card, or a card without a Needs line', async (t) => {
  for (const needs of ['tool jq', null, undefined]) {
    const { w, s } = seeded(t);
    if (needs !== undefined) withNeedsCard(w, needs);
    await hold(s, desc());
    assert.ok(!questions(w)[0].body.includes('The builder says'), `${needs}`);
  }
});

test("the builder's words take the model-words path", async (t) => {
  const long = seeded(t);
  withNeedsCard(long.w, `other ${'x'.repeat(300)}`);
  await hold(long.s, desc());
  assert.ok(questions(long.w)[0].body.split('\n').includes(`${BUILDER_PREFIX}${'x'.repeat(200)}`));
  const refs = seeded(t);
  withNeedsCard(refs.w, 'other #12 and @someone');
  await hold(refs.s, desc());
  const line = questions(refs.w)[0].body.split('\n').find((l) => l.startsWith(BUILDER_PREFIX));
  assert.ok(line && !line.includes('#12') && line.includes('@\u200Bsomeone'), line);
  const only = seeded(t);
  withNeedsCard(only.w, 'other #12');
  await hold(only.s, desc());
  assert.ok(!questions(only.w)[0].body.includes('The builder says'));
});

test("a secret-shaped value in the builder's words never reaches the hold line", async (t) => {
  const secret = `ghp_${'a1B2c3D4e5'.repeat(4)}`;
  const { w, s } = seeded(t);
  withNeedsCard(w, `other needs ${secret} to run`);
  await hold(s, desc());
  assert.ok(!questions(w)[0].body.includes(secret), questions(w)[0].body);
});

test('the 200-character cut keeps a code point and an escape whole', async (t) => {
  const emoji = seeded(t);
  withNeedsCard(emoji.w, `other ${'x'.repeat(199)}\u{1F600}\u{1F600}`);
  await hold(emoji.s, desc());
  assert.ok(questions(emoji.w)[0].body.split('\n').includes(`${BUILDER_PREFIX}${'x'.repeat(199)}\u{1F600}`));
  const lt = seeded(t);
  withNeedsCard(lt.w, `other ${'x'.repeat(199)}<b>`);
  await hold(lt.s, desc());
  assert.ok(questions(lt.w)[0].body.split('\n').includes(`${BUILDER_PREFIX}${'x'.repeat(199)}`));
});

// #7015 Task 10: the way to a session on every hold, behind the setting line only.
test('#7015 AC14: behind the line every hold\'s question ends with the three set-aside lines before its marker', () => {
  assert.strictEqual(SET_ASIDE_LINES.split('\n').length, 3);
  for (const reason of Object.keys(HOLDS)) {
    const lines = questionText(input(reason, { wider: true })).split('\n');
    assert.deepStrictEqual(lines.slice(-4, -1), SET_ASIDE_LINES.split('\n'), reason);
    assert.match(lines.at(-1), /^<!-- engine-question /);
    assert.strictEqual(lines.at(-5), 'Your answer is carried out when the engine next runs on the machine. It replies here when it has.', reason);
  }
});

test('#7015 AC14: with the line absent no hold\'s question carries the set-aside lines (the guarded-file and ceiling goldens above pin today\'s text)', () => {
  for (const reason of Object.keys(HOLDS)) assert.ok(!questionText(input(reason)).includes('set-aside'), reason);
});

test('#7015 AC14: with a deputy draft the three lines sit before the draft marker', () => {
  const lines = questionText({ ...input('ceiling'), ask: 2, draft: DRAFT, wider: true }).split('\n');
  assert.deepStrictEqual(lines.slice(-5, -2), SET_ASIDE_LINES.split('\n'));
  assert.match(lines.at(-2), /^<!-- engine-deputy-draft /);
  assert.match(lines.at(-1), /^<!-- engine-question /);
});

test('#7015: ask reads the line from the admit file; an unreadable or absent one counts as off', (t) => {
  const holds = require(path.join(LIB, 'engine', 'holds'));
  const askWith = (admit) => {
    const { w, s } = seeded(t);
    if (admit === 'garbled') fs.writeFileSync(path.join(w.itemDir, 'admit.json'), '{ not json');
    else if (admit) checkpoint.writeAdmit(w.itemDir, admit);
    return holds.ask(s, checkpoint.readCheckpoint(w.itemDir), { ...desc(), where: shapes.STEPS.IMPLEMENT }).text;
  };
  assert.ok(askWith({ wider: true }).includes(SET_ASIDE_LINES));
  assert.ok(!askWith({ wider: false }).includes(SET_ASIDE_LINES));
  assert.ok(!askWith({}).includes(SET_ASIDE_LINES));
  assert.ok(!askWith(null).includes(SET_ASIDE_LINES));
  assert.ok(!askWith('garbled').includes(SET_ASIDE_LINES));
});

test('#7019 modelWordsKeepingRefs keeps a bare #N, makes an @ mention inert and escapes <; null when nothing readable is left', () => {
  const holds = require(path.join(LIB, 'engine', 'holds'));
  const words = holds.modelWordsKeepingRefs('mark the digest entry #1426 as done, ask @someone, <b>');
  assert.ok(words.includes('#1426'), words);
  assert.ok(words.includes('@\u200Bsomeone') && !words.includes('@someone'), words);
  assert.ok(words.includes('&lt;b>') && !words.includes('<b>'), words);
  assert.ok(!holds.modelWords('entry #1426').includes('#1426'), 'modelWords itself still removes it');
  assert.strictEqual(holds.modelWordsKeepingRefs('!! ...'), null);
});
