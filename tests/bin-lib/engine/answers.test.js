'use strict';
// The answer words and the comment reader (#6386).
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const LIB = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib');
const answers = require(path.join(LIB, 'engine', 'answers'));
const shapes = require(path.join(LIB, 'engine', 'shapes'));

const { parseAnswer, takesLine, whoseWord, WORDS, NOTE_MAX } = answers;
const ALL = ['merge', 'change', 'stop'];
const RAN = ['run-again', 'change', 'stop'];
const SLUG = 'acme/widgets';
const good = (out) => ({ stdout: JSON.stringify(out), failure: null, status: null });

function fake(answer) {
  const calls = [];
  return { calls, api(args, call) { calls.push(args); return answer; } };
}

test('AC4.1: a comment whose first line does not start with /answer is no answer', () => {
  for (const body of ['Looks good', 'please /answer merge', '', '/answers merge', '/Answer merge', '/answermerge', 'ok\n/answer merge',
    '\n/answer merge', '> /answer merge', '```\n/answer merge\n```']) {
    assert.deepStrictEqual(parseAnswer(body, ALL), { kind: 'none' }, JSON.stringify(body));
  }
});

test('a leading byte-order mark is not text the maintainer typed', () => {
  assert.deepStrictEqual(parseAnswer('\uFEFF/answer merge', ALL), { kind: 'answer', word: 'merge', note: '' });
  assert.deepStrictEqual(parseAnswer('\uFEFF/answer change fix it', ALL), { kind: 'answer', word: 'change', note: 'fix it' });
});

test('each answer word parses, CRLF and LF alike', () => {
  assert.deepStrictEqual(parseAnswer('/answer merge', ALL), { kind: 'answer', word: 'merge', note: '' });
  assert.deepStrictEqual(parseAnswer('  /answer stop\r\n', ALL), { kind: 'answer', word: 'stop', note: '' });
  assert.deepStrictEqual(parseAnswer('/answer change use the second\r\nand this line', ALL),
    { kind: 'answer', word: 'change', note: 'use the second\nand this line' });
  assert.deepStrictEqual(parseAnswer('/answer change\nnote on line two', ALL),
    { kind: 'answer', word: 'change', note: 'note on line two' });
});

test('later lines of a merge or stop answer are discussion, not part of it', () => {
  for (const word of ['merge', 'stop']) {
    for (const eol of ['\n', '\r\n']) {
      assert.deepStrictEqual(parseAnswer(`/answer ${word}${eol}${eol}Thanks, looks good.${eol}More.`, ALL),
        { kind: 'answer', word, note: '' }, `${word} ${JSON.stringify(eol)}`);
    }
  }
  assert.strictEqual(parseAnswer('/answer stop now\nthanks', ALL).kind, 'unusable');
});

test('an answer that cannot be used names why', () => {
  const why = (body) => parseAnswer(body, ALL);
  assert.deepStrictEqual(why('/answer stop now'), { kind: 'unusable', why: '`stop` takes no note' });
  assert.deepStrictEqual(why('/answer merge please'), { kind: 'unusable', why: '`merge` takes no note' });
  assert.deepStrictEqual(why('/answer change'), { kind: 'unusable', why: 'change needs a note' });
  assert.deepStrictEqual(why('/answer change  \r\n  '), { kind: 'unusable', why: 'change needs a note' });
  // the comment's own word is never repeated: an @word there would notify an account from the engine's reply
  for (const body of ['/answer merg', '/answer Merge', '/answer @someone', '/answer @someone merge']) {
    assert.deepStrictEqual(why(body), { kind: 'unusable', why: 'the word after /answer is not an answer word' }, body);
  }
  assert.deepStrictEqual(why('/answer'), { kind: 'unusable', why: '/answer needs a word' });
  assert.deepStrictEqual(why(`/answer change ${'x'.repeat(2001)}`),
    { kind: 'unusable', why: 'the note is 2001 characters; the limit is 2000', length: 2001 });
  const edge = parseAnswer(`/answer change ${'x'.repeat(2000)}`, ALL);
  assert.strictEqual(edge.kind, 'answer');
  assert.strictEqual(edge.note.length, 2000);
});

test('a word the question does not offer cannot be used', () => {
  assert.deepStrictEqual(parseAnswer('/answer merge', ['change', 'stop']),
    { kind: 'unusable', why: 'this question does not take merge' });
  assert.strictEqual(parseAnswer('/answer stop', ['change', 'stop']).kind, 'answer');
  assert.deepStrictEqual(parseAnswer('/answer constructor', ALL),
    { kind: 'unusable', why: 'the word after /answer is not an answer word' });
});

test('NOTE_MAX is the process data note limit', () => {
  const step = shapes.loadProcess().stations.build.find((s) => s.step === 'implement');
  assert.strictEqual(NOTE_MAX, step.material.note);
  assert.strictEqual(NOTE_MAX, 2000);
});

test('accept and take-out parse as answer words; accept takes no note, take-out needs one', () => {
  const OFFERS = ['accept', 'change', 'take-out'];
  assert.deepStrictEqual(parseAnswer('/answer accept', OFFERS), { kind: 'answer', word: 'accept', note: '' });
  assert.deepStrictEqual(parseAnswer('/answer take-out broke the page', OFFERS), { kind: 'answer', word: 'take-out', note: 'broke the page' });
  assert.deepStrictEqual(parseAnswer('/answer take-out', OFFERS), { kind: 'unusable', why: 'take-out needs a note' });
  assert.deepStrictEqual(parseAnswer('/answer accept thanks', OFFERS), { kind: 'unusable', why: '`accept` takes no note' });
  assert.deepStrictEqual(parseAnswer('/answer merge', OFFERS), { kind: 'unusable', why: 'this question does not take merge' });
  assert.deepStrictEqual(parseAnswer(`/answer take-out ${'x'.repeat(2001)}`, OFFERS), { kind: 'unusable', why: 'the note is 2001 characters; the limit is 2000', length: 2001 });
  assert.strictEqual(takesLine(['accept', 'change', 'take-out']), 'This question takes: /answer accept, /answer change <note>, /answer take-out <note>.');
  assert.strictEqual(takesLine(['change', 'accept']), 'This question takes: /answer change <note>, /answer accept.');
});

const COPIED = 'back to Build with your note, then Test, Review and Merge again';
const NEEDS = (word) => ({ kind: 'unusable', why: `${word} needs a note` });
const TAKE_OUT_OFFERS = ['accept', 'change', 'take-out'];

test('a note that is the question\'s own description or the <note> placeholder is refused', () => {
  assert.deepStrictEqual(parseAnswer(`/answer change ${COPIED}`, ALL), NEEDS('change'));
  assert.deepStrictEqual(parseAnswer('/answer change <note>', ALL), NEEDS('change'));
  assert.deepStrictEqual(parseAnswer(`/answer change <note>    ${COPIED}`, ALL), NEEDS('change'));
  assert.deepStrictEqual(parseAnswer('/answer take-out <note>', TAKE_OUT_OFFERS), NEEDS('take-out'));
  assert.deepStrictEqual(parseAnswer(`/answer change <note>\r\n${COPIED}\r\n`, ALL), NEEDS('change'), 'CRLF, the placeholder on its own line');
  assert.deepStrictEqual(parseAnswer(`/answer change\n   ${COPIED}`, ALL), NEEDS('change'), 'the copy on the next line, indented');
  assert.deepStrictEqual(parseAnswer('/answer change <note> fix it', ALL),
    { kind: 'answer', word: 'change', note: '<note> fix it' }, 'a placeholder followed by the maintainer\'s own words is a note');
});

test('every description text of WORDS, whole or by line, as written or as the rendered page shows it, is refused as a note', () => {
  let checked = 0;
  for (const row of Object.values(WORDS)) {
    for (const [field, text] of Object.entries(row)) {
      if (field === 'usage') continue;
      for (const t of [text, ...text.split('\n')].flatMap((s) => [s, s.replace(/`/g, '')])) { // markdown drops the backticks
        assert.deepStrictEqual(parseAnswer(`/answer change ${t}`, ALL), NEEDS('change'));
        assert.deepStrictEqual(parseAnswer(`/answer take-out ${t}`, TAKE_OUT_OFFERS), NEEDS('take-out'));
        checked++;
      }
    }
  }
  assert.ok(checked >= 8, `checked ${checked} texts`);
});

test('a two-line accepting text copied with the question\'s indentation is refused', () => {
  const indented = WORDS.change.accepting.split('\n').join(`\n${' '.repeat(26)}`);
  assert.ok(indented.includes('\n   '));
  assert.deepStrictEqual(parseAnswer(`/answer change ${indented}`, ALL), NEEDS('change'));
});

test('a real note is unchanged, including one that holds a description inside longer text', () => {
  assert.deepStrictEqual(parseAnswer('/answer change fix it', ALL), { kind: 'answer', word: 'change', note: 'fix it' });
  const long = `${COPIED}, and fix the header too`;
  assert.deepStrictEqual(parseAnswer(`/answer change ${long}`, ALL), { kind: 'answer', word: 'change', note: long });
});

test('AC2.1 AC2.2 AC2.3: run-again is a word that takes no note and only where it is offered', () => {
  assert.deepStrictEqual(parseAnswer('/answer run-again', RAN), { kind: 'answer', word: 'run-again', note: '' });
  assert.deepStrictEqual(parseAnswer('/answer run-again now please', RAN), { kind: 'unusable', why: '`run-again` takes no note' });
  assert.deepStrictEqual(parseAnswer('/answer run-again', ['change', 'stop']), { kind: 'unusable', why: 'this question does not take run-again' });
});

test('AC3.1: WORDS is deeply frozen, in the order run-again, merge, change, stop, accept, take-out', () => {
  assert.deepStrictEqual(Object.keys(WORDS), ['run-again', ...ALL, 'accept', 'take-out']);
  assert.ok(Object.isFrozen(WORDS));
  for (const row of Object.values(WORDS)) assert.ok(Object.isFrozen(row));
  assert.strictEqual(WORDS.merge.withoutPr, undefined);
  assert.strictEqual(WORDS.stop.usage, '/answer stop');
});

test('takesLine lists only the offered words', () => {
  assert.strictEqual(takesLine(ALL),
    'This question takes: /answer merge, /answer change <note>, /answer stop.');
  assert.strictEqual(takesLine(['stop', 'change']), // in the offers' order (holds' offers are in WORDS order)
    'This question takes: /answer stop, /answer change <note>.');
  // an offer that is no word is left out, and a repeated one is listed once
  assert.strictEqual(takesLine(['accept', 'nonsense', 'accept', 'change']), 'This question takes: /answer accept, /answer change <note>.');
});

test('whoseWord: admin only, a bot and an unreadable permission are never admin', () => {
  const user = { login: 'maint', type: 'User' };
  assert.strictEqual(whoseWord(fake(good({ permission: 'admin' })), SLUG, user), 'admin');
  assert.strictEqual(whoseWord(fake(good({ permission: 'write' })), SLUG, user), 'not-admin');
  assert.strictEqual(whoseWord(fake(good({ permission: 'write', role_name: 'maintain' })), SLUG, user), 'not-admin');
  assert.strictEqual(whoseWord(fake({ stdout: null, failure: 'http', status: 403, error: 'HTTP 403' }), SLUG, user), 'unreadable');
  assert.strictEqual(whoseWord(fake({ stdout: 'not json', failure: null, status: null }), SLUG, user), 'unreadable');
  const bot = fake(good({ permission: 'admin' }));
  assert.strictEqual(whoseWord(bot, SLUG, { login: 'robot[bot]', type: 'Bot' }), 'not-admin');
  assert.strictEqual(whoseWord(bot, SLUG, { login: null, type: 'User' }), 'not-admin');
  assert.strictEqual(whoseWord(bot, SLUG, { login: 'gone', type: undefined }), 'not-admin');
  assert.strictEqual(whoseWord(bot, SLUG, null), 'not-admin');
  assert.strictEqual(whoseWord(bot, SLUG, undefined), 'not-admin');
  assert.deepStrictEqual(bot.calls, []);
});

// ---- carrying answers out (Task 10), over the engine world ----

const fs = require('node:fs');
const { runItem } = require(path.join(LIB, 'engine', 'run-item'));
const { LABELS } = require(path.join(LIB, 'issues', 'record-vocabulary'));
const { world, runWith, cardText } = require('./engine-world');

const GH_CAP = 2000; // a run that loops ends here (engine-world's ghCap) instead of hanging the suite
async function go(w, extra) {
  const r = await runWith(w, runItem, extra);
  assert.strictEqual(w.overCap, false, `the run looped (${JSON.stringify(r)})`);
  return r;
}
const kinds = (w, kind) => w.events().filter((e) => e.kind === kind);
const replies = (w) => w.comments.filter((c) => c.login === 'engine-bot' && c.body.includes('<!-- engine-reply')).map((c) => c.body.split('\n')[0]);
const comment = (w, body, login = 'boss', type = 'User') => { const id = ++w.commentIds; w.comments.push({ number: 7, id, login, type, body }); return id; };
const merges = (w) => w.writes.filter((x) => x.method === 'PUT' && /\/pulls\/\d+\/merge$/.test(x.path)).length;
const ghCalls = (w, re) => w.calls.filter((c) => c.file === 'gh' && c.args.some((a) => re.test(a)));
const REFUSED = 'Only an account with admin rights on this repository can answer; this /answer was not carried out.';
const ALREADY = 'This question was already answered; this /answer was not carried out.';
const SUPERSEDED = 'A later /answer to this question replaced this one; this /answer was not carried out.';
// The first lines of the engine's replies to one comment, found by its marker.
const repliesTo = (w, id) => w.comments.filter((c) => c.login === 'engine-bot' && c.body.includes(` c${id} -->`)).map((c) => c.body.split('\n')[0]);

// Held at Merge's facts step for a guarded file: Build and Test ran, Review passed, the pull request is open, CI green.
async function held(t, opts = {}) {
  const w = world(t, { ghCap: GH_CAP, autoCi: false, granted: false, ...opts });
  if (opts.hub) w.writeToken({ login: 'dispatch-hub-5098[bot]' });
  w.queue.push({ act: ({ workDir }) => { fs.mkdirSync(path.join(workDir, '.github', 'workflows'), { recursive: true }); fs.appendFileSync(path.join(workDir, '.github', 'workflows', 'test.yml'), '# the change\n'); }, card: cardText('done') });
  assert.strictEqual((await go(w)).end, 'reviewed');
  w.untilMerge = false; // on into Merge from here
  fs.writeFileSync(path.join(w.itemDir, 'checkpoint.json'), JSON.stringify({ ...w.cp(), reviewed: true, last: { station: 'review', step: 'read', try: 1 }, ends: [] }));
  fs.writeFileSync(path.join(w.itemDir, 'findings.json'), JSON.stringify({ v: 1, readings: { instruction: { yes: false, why: 'none' }, sensitive: { yes: false, why: 'none' }, asked: 'The diff changes only what the issue asks.' }, findings: [] }));
  const issue = w.issues.get(7);
  issue.labels = [...issue.labels, LABELS.AUTO_MERGE];
  w.events_.push({ id: 1, event: 'labeled', label: { name: LABELS.AUTO_MERGE }, actor: { login: 'boss', type: 'User' }, created_at: '2026-12-16T09:00:00Z' });
  w.permissions.boss = 'admin';
  assert.strictEqual((await go(w)).reason, 'ci');
  w.runs.push({ id: 4411, event: 'pull_request', status: 'completed', conclusion: 'success', headSha: w.cp().commit, workflow: 'test.yml' });
  w.jobs.set(4411, [{ id: 9001, name: 'test', status: 'completed', conclusion: 'success' }]);
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['held', 'guarded-file']);
  return w;
}

// Nothing was carried out: still held with its question, no decided event, the pull request open and unmerged.
function unchanged(w, question) {
  const cp = w.cp();
  assert.deepStrictEqual([cp.held.reason, cp.question.id], ['guarded-file', question]);
  assert.deepStrictEqual(kinds(w, 'decided'), []);
  assert.strictEqual(w.pulls.get(50).state, 'open');
}

test('AC4.1: a comment that does not start with /answer draws no reply and changes nothing', async (t) => {
  const w = await held(t);
  const { question } = w.cp();
  const id = comment(w, 'Looks fine to me, but please /answer merge yourself');
  const events = w.events().length;
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['held', 'guarded-file']);
  assert.deepStrictEqual(replies(w), []);
  assert.strictEqual(w.events().length, events, 'no event');
  unchanged(w, question.id);
  assert.strictEqual(w.cp().lastAnswer, id, 'read past it');
});

test('AC5.1: an /answer from an account without admin rights is refused in one reply and changes nothing', async (t) => {
  const w = await held(t);
  const { question } = w.cp();
  w.permissions.dev = 'write';
  comment(w, '/answer merge', 'dev');
  comment(w, '/answer stop', 'stranger'); // a permission that cannot be read (404)
  comment(w, '/answer merge', 'robot[bot]', 'Bot');
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['held', 'guarded-file']);
  assert.deepStrictEqual(replies(w), [REFUSED, REFUSED, REFUSED]);
  unchanged(w, question.id);
  assert.deepStrictEqual([kinds(w, 'stopped').length, merges(w)], [0, 0]);
  await go(w);
  assert.strictEqual(replies(w).length, 3, 'one reply each, not one per pass');
});

// On the hub path the engine's own account is the app `dispatch-hub-5098[bot]`; GitHub spells it three ways.
test('a comment by app/dispatch-hub-5098 is not an answer on the hub path', async (t) => {
  const w = await held(t, { hub: true });
  const { question } = w.cp();
  comment(w, '/answer merge', 'app/dispatch-hub-5098', 'Bot');
  comment(w, '/answer merge', 'dispatch-hub-5098', 'Bot');
  const events = w.events().length;
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['held', 'guarded-file']);
  assert.deepStrictEqual(replies(w), [], 'no reply to the engine\'s own comments');
  assert.strictEqual(w.events().length, events, 'no event');
  unchanged(w, question.id);
});

test('an issue closed by dispatch-hub-5098 is not a stop on the hub path', async (t) => {
  const w = await held(t, { hub: true });
  const { question } = w.cp();
  w.permissions['dispatch-hub-5098'] = 'admin'; // were it any other admin, its close would be a stop
  w.issues.get(7).state = 'CLOSED';
  w.events_.push({ id: 2, event: 'closed', actor: { login: 'dispatch-hub-5098', type: 'User' }, created_at: '2026-12-17T09:00:00Z' });
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['held', 'guarded-file']);
  assert.deepStrictEqual([replies(w).length, kinds(w, 'decided').length, kinds(w, 'stopped').length], [0, 0, 0]);
  unchanged(w, question.id);
});

test('an answer that cannot be used gets one reply listing what the question takes', async (t) => {
  const w = await held(t);
  const { question } = w.cp();
  comment(w, '/answer merg');
  comment(w, '/answer change');
  comment(w, '/answer @someone');
  await go(w);
  assert.deepStrictEqual(replies(w), [
    'That answer cannot be used: the word after /answer is not an answer word. This question takes: /answer merge, /answer change <note>, /answer stop.',
    'That answer cannot be used: change needs a note. This question takes: /answer merge, /answer change <note>, /answer stop.',
    'That answer cannot be used: the word after /answer is not an answer word. This question takes: /answer merge, /answer change <note>, /answer stop.',
  ]);
  const mine = w.comments.filter((c) => c.login === 'engine-bot').map((c) => c.body);
  assert.ok(mine.every((b) => !b.includes('@someone')), 'no engine comment names the account');
  unchanged(w, question.id);
  await go(w);
  assert.strictEqual(replies(w).length, 3);
});

test('a change answer that is the question\'s own description draws one reply and carries nothing out', async (t) => {
  const w = await held(t);
  const { question } = w.cp();
  comment(w, `/answer change close the pull request; ${COPIED}`);
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['held', 'guarded-file']);
  assert.deepStrictEqual(replies(w), ['That answer cannot be used: change needs a note. This question takes: /answer merge, /answer change <note>, /answer stop.']);
  unchanged(w, question.id);
  await go(w);
  assert.strictEqual(replies(w).length, 1, 'a second pass adds no reply');
  comment(w, '/answer stop');
  assert.strictEqual((await go(w)).end, 'stopped', 'the hold stays open for a real answer');
});

test('an /answer comment edited after it was posted is not carried out: one reply, and a new answer still counts', async (t) => {
  const w = await held(t);
  const { question } = w.cp();
  // an admin's comment, edited later into an answer by an account that can write but is not an admin
  const id = comment(w, '/answer merge');
  w.comments.find((c) => c.id === id).updatedAt = '2026-12-17T10:00:00Z';
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['held', 'guarded-file']);
  assert.deepStrictEqual(replies(w), ['An edited comment is not an answer; this /answer was not carried out. Post a new /answer comment. This question takes: /answer merge, /answer change <note>, /answer stop.']);
  unchanged(w, question.id);
  assert.deepStrictEqual([merges(w), w.cp().lastAnswer], [0, id], 'read past it, nothing merged');
  await go(w);
  assert.strictEqual(replies(w).length, 1, 'one reply, not one per pass');
  comment(w, '/answer stop');
  assert.strictEqual((await go(w)).end, 'stopped');
});

test('a change answer to a gap hold hands the next worker the start it was held at: tree and card together', async (t) => {
  const w = world(t, { ghCap: GH_CAP });
  const a = (workDir) => path.join(workDir, 'src', 'a.js');
  w.queue.push({ act: ({ workDir }) => fs.appendFileSync(a(workDir), '// the gap try\n'), card: cardText('gap', { open: 'Which of the two readings?', reading: 'the first' }) });
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['held', 'gap']);
  w.permissions.boss = 'admin';
  comment(w, '/answer change take the first reading');
  let seen = null;
  w.queue.push({ act: ({ workDir }) => { seen = fs.readFileSync(a(workDir), 'utf8'); fs.appendFileSync(a(workDir), '// the change\n'); }, card: cardText('done') });
  assert.strictEqual((await go(w)).end, 'reviewed'); // Build, Test and Review again
  // the held try started from the base with no card: its edits are not in the tree, so its card is not handed over
  assert.strictEqual(seen, 'module.exports = 1;\n');
  const input = w.launches[1].input;
  assert.ok(!input.includes('Which of the two readings?'), 'the gap worker\'s card describes edits not in this tree');
  assert.ok(input.includes('#7 Do a thing'), 'the issue number and title stand in for a card');
  assert.ok(input.includes('take the first reading'));
});

test('newest valid answer wins; an older one draws one superseded reply', async (t) => {
  const w = await held(t);
  comment(w, '/answer stop');
  comment(w, '/answer merge');
  const r = await go(w);
  assert.strictEqual(r.end, 'merged', JSON.stringify(r));
  assert.deepStrictEqual(replies(w), ['Carried out: /answer merge.', SUPERSEDED]);
  // the step the hold was raised at, not the item's last step (merge · ci)
  assert.deepStrictEqual(kinds(w, 'decided').map((e) => [e.decision, e.by, e.station, e.step]), [['merge', 'maintainer', 'merge', 'facts']]);
  assert.strictEqual(kinds(w, 'stopped').length, 0);
  await go(w);
  assert.deepStrictEqual([replies(w).length, kinds(w, 'decided').length], [2, 1]);
});

test('AC2.1 AC2.2 AC2.3: a merge, a plain comment and a stop in one read: the stop wins', async (t) => {
  const w = await held(t);
  comment(w, '/answer merge');
  comment(w, 'great');
  comment(w, '/answer stop');
  const r = await go(w);
  assert.strictEqual(r.end, 'stopped', JSON.stringify(r));
  assert.deepStrictEqual(replies(w), ['Carried out: /answer stop.', SUPERSEDED], 'no reply to the plain comment');
  assert.strictEqual(merges(w), 0);
});

test('AC3.1: an unusable later answer keeps its own reply, not already-answered', async (t) => {
  const w = await held(t);
  comment(w, '/answer stop');
  comment(w, '/answer frobnicate');
  const r = await go(w);
  assert.strictEqual(r.end, 'stopped', JSON.stringify(r));
  // the unusable reply is posted while the read is scanned, before the carried one
  assert.deepStrictEqual(replies(w), [
    'That answer cannot be used: the word after /answer is not an answer word. This question takes: /answer merge, /answer change <note>, /answer stop.',
    'Carried out: /answer stop.',
  ]);
});

test('AC4.1: an edited newer answer does not displace an older usable one', async (t) => {
  const w = await held(t);
  const change = comment(w, '/answer change fix it');
  const stop = comment(w, '/answer stop');
  w.comments.find((c) => c.id === stop).updatedAt = '2026-12-17T10:00:00Z';
  w.queue.push({ act: ({ workDir }) => fs.appendFileSync(path.join(workDir, 'src', 'a.js'), '// fixed\n'), card: cardText('done') });
  await go(w);
  assert.deepStrictEqual(kinds(w, 'decided').map((e) => e.decision), ['change']);
  assert.deepStrictEqual(repliesTo(w, change), ['Carried out: /answer change.']);
  assert.deepStrictEqual(repliesTo(w, stop), ['An edited comment is not an answer; this /answer was not carried out. Post a new /answer comment. This question takes: /answer merge, /answer change <note>, /answer stop.']);
  assert.ok(!replies(w).includes(SUPERSEDED), JSON.stringify(replies(w)));
});

test('AC5.1 AC5.2 AC5.3: a kill between the replies and the move of a two-answer read', async (t) => {
  const w = await held(t);
  const merge = comment(w, '/answer merge');
  const stop = comment(w, '/answer stop');
  let dead = false;
  // the clock is read first by the move's event: a throw there is a kill after both replies, before anything is written
  const now = () => {
    if (!dead && replies(w).length === 2 && kinds(w, 'decided').length === 0) { dead = true; throw new Error('killed here'); }
    return new Date(w.now);
  };
  await go(w, { ctx: { now } });
  assert.ok(dead, 'killed after the replies');
  assert.deepStrictEqual([kinds(w, 'decided').length, replies(w).length], [0, 2]);
  const r = await go(w);
  assert.strictEqual(r.end, 'stopped', JSON.stringify(r));
  assert.deepStrictEqual([kinds(w, 'decided').length, replies(w).length, merges(w)], [1, 2, 0]);
  assert.deepStrictEqual([repliesTo(w, merge), repliesTo(w, stop)], [[SUPERSEDED], ['Carried out: /answer stop.']]);
});

test('AC5.4: a kill after the carried reply, then a newer answer before the restart: the interrupted answer is carried out again', async (t) => {
  const w = await held(t);
  const stop = comment(w, '/answer stop');
  let dead = false;
  // a kill after the carried reply, before the move writes anything
  const now = () => {
    if (!dead && replies(w).length === 1 && kinds(w, 'decided').length === 0) { dead = true; throw new Error('killed here'); }
    return new Date(w.now);
  };
  await go(w, { ctx: { now } });
  assert.ok(dead, 'killed after the carried reply');
  assert.deepStrictEqual([kinds(w, 'decided').length, repliesTo(w, stop)], [0, ['Carried out: /answer stop.']]);
  const merge = comment(w, '/answer merge'); // posted before the restart
  const r = await go(w);
  assert.strictEqual(r.end, 'stopped', JSON.stringify(r));
  assert.strictEqual(merges(w), 0);
  assert.deepStrictEqual(kinds(w, 'decided').map((e) => e.decision), ['stop']);
  assert.deepStrictEqual(repliesTo(w, merge), [ALREADY]);
  assert.deepStrictEqual(repliesTo(w, stop), ['Carried out: /answer stop.']);
});

test('a restart after an answer was carried out does not carry it out twice', async (t) => {
  await t.test('the checkpoint the move wrote, put back', async (tt) => {
    const w = await held(tt);
    comment(w, '/answer merge');
    let saved = null;
    const between = () => {
      const file = path.join(w.itemDir, 'checkpoint.json');
      if (saved === null && fs.existsSync(file) && w.cp().lastAnswer && !w.cp().held) saved = fs.readFileSync(file, 'utf8');
    };
    assert.strictEqual((await go(w, { deps: { between } })).end, 'merged');
    assert.ok(saved, 'the move was seen');
    fs.writeFileSync(path.join(w.itemDir, 'checkpoint.json'), saved);
    const r = await go(w);
    assert.strictEqual(r.end, 'merged', JSON.stringify(r));
    assert.deepStrictEqual([kinds(w, 'decided').length, replies(w).length, merges(w)], [1, 1, 1]);
  });
  await t.test('a kill between the reply and the move', async (tt) => {
    const w = await held(tt);
    comment(w, '/answer merge');
    let dead = false;
    // the clock is read first by the move's event: a throw there is a kill after the reply, before anything is written
    const now = () => {
      if (!dead && replies(w).length > 0 && kinds(w, 'decided').length === 0) { dead = true; throw new Error('killed here'); }
      return new Date(w.now);
    };
    const killed = await go(w, { ctx: { now } });
    assert.ok(dead, 'killed after the reply');
    assert.notStrictEqual(killed.end, 'merged');
    assert.deepStrictEqual([kinds(w, 'decided').length, replies(w).length, w.cp().held.reason], [0, 1, 'guarded-file']);
    const r = await go(w);
    assert.strictEqual(r.end, 'merged', JSON.stringify(r));
    assert.deepStrictEqual([kinds(w, 'decided').length, replies(w).length], [1, 1]);
  });
});

test('the engine\'s own comments are never read', async (t) => {
  const w = await held(t);
  const { question } = w.cp();
  w.permissions['engine-bot'] = 'admin';
  comment(w, '/answer merge', 'engine-bot');
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['held', 'guarded-file']);
  assert.deepStrictEqual(replies(w), []);
  unchanged(w, question.id);
  assert.deepStrictEqual(ghCalls(w, /collaborators\/engine-bot\/permission/), [], 'its permission is never asked');
});

test('a paused engine carries out no answer', async (t) => {
  const w = await held(t);
  const { question } = w.cp();
  comment(w, '/answer stop');
  const reads = ghCalls(w, /\/comments$/).length;
  const r = await go(w, { ctx: { paused: true } });
  assert.deepStrictEqual([r.end, r.reason], ['held', 'guarded-file']);
  assert.strictEqual(ghCalls(w, /\/comments$/).length, reads, 'no comment is read');
  assert.deepStrictEqual(replies(w), []);
  unchanged(w, question.id);
  assert.strictEqual((await go(w)).end, 'stopped', 'carried out once the engine is not paused');
});

test('the decided and stopped events name the step the hold was raised at; a question written before it had one, the last step', async (t) => {
  const named = await held(t);
  assert.deepStrictEqual(named.cp().question.where, { station: 'merge', step: 'facts' });
  comment(named, '/answer stop');
  assert.strictEqual((await go(named)).end, 'stopped');
  assert.deepStrictEqual([...kinds(named, 'decided'), ...kinds(named, 'stopped')].map((e) => [e.kind, e.step]), [['decided', 'facts'], ['stopped', 'facts']]);
  const w = await held(t);
  const cp = w.cp();
  const { where, ...old } = cp.question; // eslint-disable-line no-unused-vars
  fs.writeFileSync(path.join(w.itemDir, 'checkpoint.json'), JSON.stringify({ ...cp, question: old }));
  comment(w, '/answer stop');
  assert.strictEqual((await go(w)).end, 'stopped');
  assert.deepStrictEqual([...kinds(w, 'decided'), ...kinds(w, 'stopped')].map((e) => [e.kind, e.step]), [['decided', 'ci'], ['stopped', 'ci']]);
});

test('a late /answer accept or take-out on a hold question that was answered is told it was answered', async (t) => {
  const w = await held(t);
  const { makeState } = require(path.join(LIB, 'engine', 'item-state'));
  const first = comment(w, '/answer merge');
  fs.writeFileSync(path.join(w.itemDir, 'checkpoint.json'), JSON.stringify({ ...w.cp(), question: null, held: null, lastAnswer: first }));
  comment(w, '/answer accept');
  const last = comment(w, '/answer take-out not this');
  answers.lateAnswers(makeState({ ctx: w.ctx(), deps: w.deps() }), w.cp());
  assert.deepStrictEqual(replies(w), [ALREADY, ALREADY]);
  assert.strictEqual(w.cp().lastAnswer, last);
});

// ---- the note limit, on a held question (#6808) ----

// The four notes the limit is pinned with, in UTF-16 code units (what `note.length` counts): the limit, one over, and the same two
// with astral characters (a smile is two units) so a count of characters instead of units would fail.
const NOTES = {
  atLimit: 'a'.repeat(NOTE_MAX),
  overLimit: 'a'.repeat(NOTE_MAX + 1),
  astralAtLimit: '\u{1F600}'.repeat(NOTE_MAX / 2),
  astralOverLimit: 'a'.repeat(NOTE_MAX - 1) + '\u{1F600}',
};
const REFUSED_NOTE = (n) => `That answer cannot be used: the note is ${n} characters; the limit is ${NOTE_MAX}. This question takes: /answer merge, /answer change <note>, /answer stop.`;
const toBuild = (s, cp) => (require(path.join(LIB, 'engine', 'checkpoint')).phaseOf(cp) === 'implement' && !cp.question ? { end: 'at-build' } : null);

test('AC11.1: a change note over the limit on a held question is refused in one reply and changes nothing; at the limit it is carried out', async (t) => {
  for (const [name, n] of [['overLimit', NOTE_MAX + 1], ['astralOverLimit', NOTE_MAX + 1]]) {
    const w = await held(t);
    const { question } = w.cp();
    comment(w, `/answer change ${NOTES[name]}`);
    const events = w.events().length;
    const r = await go(w);
    assert.deepStrictEqual([r.end, r.reason], ['held', 'guarded-file'], name);
    assert.deepStrictEqual(replies(w), [REFUSED_NOTE(n)], name);
    assert.strictEqual(w.events().length, events, `${name}: no event`);
    unchanged(w, question.id);
    await go(w);
    assert.strictEqual(replies(w).length, 1, `${name}: no second reply`);
  }
  for (const name of ['atLimit', 'astralAtLimit']) {
    const w = await held(t);
    comment(w, `/answer change ${NOTES[name]}`);
    const r = await go(w, { deps: { beforeStep: toBuild } });
    assert.strictEqual(r.end, 'at-build', `${name}: ${JSON.stringify(r)}`);
    assert.deepStrictEqual(kinds(w, 'decided').map((e) => e.decision), ['change'], name);
    assert.deepStrictEqual(replies(w), ['Carried out: /answer change.'], name);
    assert.strictEqual(require(path.join(LIB, 'engine', 'checkpoint')).readMaterial(w.itemDir).note, NOTES[name], name);
  }
});

// ---- #6809: run-again on a question that does not take it, and a word carry does not carry out ----

const checkpoint = require(path.join(LIB, 'engine', 'checkpoint'));

test('AC19.1 AC19.2: a question posted before run-again existed refuses /answer run-again and carries nothing out', async (t) => {
  const w = await held(t);
  const cp = w.cp();
  checkpoint.writeCheckpoint(w.itemDir, checkpoint.bump(cp, { question: { ...cp.question, offers: ['change', 'stop'] } }), w.ctx().now);
  const pushes = w.pushes.length;
  comment(w, '/answer run-again');
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['held', 'guarded-file']);
  assert.deepStrictEqual(replies(w), ['That answer cannot be used: this question does not take run-again. This question takes: /answer change <note>, /answer stop.']);
  assert.deepStrictEqual([kinds(w, 'decided').length, w.pushes.length], [0, pushes]);
  unchanged(w, cp.question.id);
});

test('a word in a question\'s offers that carry does not carry out is refused, never merged', async (t) => {
  const w = await held(t);
  const cp = w.cp();
  checkpoint.writeCheckpoint(w.itemDir, checkpoint.bump(cp, { question: { ...cp.question, offers: ['accept', 'change', 'stop'] } }), w.ctx().now);
  const id = comment(w, '/answer accept');
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['held', 'guarded-file']);
  assert.deepStrictEqual(replies(w), ['This /answer could not be carried out: a held question does not carry out accept. The question is still open. This question takes: /answer accept, /answer change <note>, /answer stop.']);
  assert.strictEqual(merges(w), 0);
  assert.strictEqual(w.cp().lastAnswer, id);
  unchanged(w, cp.question.id);
});

// ---- #6815: the deputy's answers through the existing moves ----

const deputy = require(path.join(LIB, 'engine', 'deputy'));
const { edit } = require('./run-item-harness');
const DEPUTY_NOTE = 'read only the top part of src/a.js; the rest is generated';
const DEPUTY_WHY = 'the card says one large file filled the context';
const TALLY = 'workers/deputy-1-3.tally.jsonl';
const TALLY_LINES = [
  { v: 1, model: 'claude-test', effort: 'default', account: 'primary' },
  { id: 'm1', model: 'claude-test', main: true, u: { input: 900, output: 40, cacheWrite: 0, cacheRead: 0 } },
  { closed: true, outcome: 'passed', reason: 'replied' },
];
const deputyDecideds = (w) => kinds(w, 'decided').filter((e) => e.by === 'deputy');

// Held at Build's ceiling, then as the deputy's commented step leaves it: its comment posted with its marker, deputyCall at
// commented, deputyAnswered set, the question's id the comment's, and the call's tally closed on disk.
async function deputyHeld(t) {
  const w = world(t, { ghCap: GH_CAP });
  w.queue.push(edit('p', cardText('partial')), edit('p', cardText('partial')));
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['held', 'ceiling']);
  const cp = w.cp();
  const text = `${deputy.commentText({ repoName: 'widgets', number: 7, station: 'build', title: 'two tries ended at a ceiling or with a partial card', answer: 'change', note: DEPUTY_NOTE, why: DEPUTY_WHY })}\n${deputy.markerLine('widgets', 7, cp.asked, 'ceiling')}`;
  const id = ++w.commentIds;
  w.comments.push({ number: 7, id, login: 'engine-bot', type: 'Bot', body: text });
  fs.writeFileSync(path.join(w.itemDir, TALLY), TALLY_LINES.map((l) => JSON.stringify(l)).join('\n') + '\n');
  const call = { ask: cp.asked, hold: 'ceiling', step: 'commented', standIn: null, answer: 'change', note: DEPUTY_NOTE, why: DEPUTY_WHY, quotes: ['STATUS: partial'], points: 0.01, tally: TALLY, failing: [], text, posted: true };
  checkpoint.writeCheckpoint(w.itemDir, checkpoint.bump(cp, { deputyCall: call, deputyAnswered: { ask: cp.asked, hold: 'ceiling', decision: 'change' }, question: { ...cp.question, id } }), w.ctx().now);
  return w;
}
// An event as written holds what was built, and the fields the log adds (time, key, repository, item).
const holdsEvent = (written, built) => { for (const [k, v] of Object.entries(built)) assert.deepStrictEqual(written[k], v, k); };

test('carryChange through changeTrip with the default event is unchanged', async (t) => {
  const w = await held(t);
  const id = comment(w, '/answer change read the top part only');
  const r = await go(w, { deps: { beforeStep: toBuild } });
  assert.strictEqual(r.end, 'at-build', JSON.stringify(r));
  const [decided] = kinds(w, 'decided');
  holdsEvent(decided, { kind: 'decided', station: 'merge', step: 'facts', decision: 'change', by: 'maintainer', answer: id });
  assert.deepStrictEqual(kinds(w, 'sent-back').map((e) => [e.reason, e.station, e.step]), [['change', 'merge', 'facts']]);
  const cp = w.cp();
  assert.deepStrictEqual([cp.question, cp.held, cp.pickup, cp.lastAnswer, cp.roundTrips, cp.pr], [null, null, null, id, 0, null]);
  assert.strictEqual(checkpoint.readMaterial(w.itemDir).note, 'read the top part only');
  assert.deepStrictEqual(replies(w), ['Carried out: /answer change.']);
});

// The deputy's commented change is carried out by the real path: deputy.resume, before anything else of the resumed item.
test('AC12.3: a kill between tripBack and the decided move writes one decided by deputy and no decided by maintainer', async (t) => {
  const w = await deputyHeld(t);
  let dead = false;
  // the kill seam: once tripBack's sent-back move is whole, the next read of ctx.now is changeTrip's decided move (state.mv,
  // its event's time), so a throw there is a kill between the two moves
  const now = () => {
    if (!dead && kinds(w, 'sent-back').length === 1 && kinds(w, 'decided').length === 0 && !w.cp().pending) { dead = true; throw new Error('killed here'); }
    return new Date(w.now);
  };
  await go(w, { ctx: { now }, deps: { beforeStep: toBuild } });
  assert.ok(dead, 'killed after the trip back');
  assert.deepStrictEqual([kinds(w, 'decided').length, kinds(w, 'sent-back').length, w.cp().held], [0, 1, null]);
  const r = await go(w, { deps: { beforeStep: toBuild } });
  assert.strictEqual(r.end, 'at-build', JSON.stringify(r));
  assert.strictEqual(kinds(w, 'decided').length, 1);
  assert.deepStrictEqual(kinds(w, 'decided').filter((e) => e.by === 'maintainer'), []);
  const [decided] = deputyDecideds(w);
  holdsEvent(decided, { decision: 'change', by: 'deputy', hold: 'ceiling', rule: deputy.RULE, comment: w.cp().lastAnswer, note: DEPUTY_NOTE, why: DEPUTY_WHY, quoted: 1, points: 0.01, failing: [] });
  assert.deepStrictEqual(decided.worker.tokens, { input: 900, output: 40, cacheWrite: 0, cacheRead: 0 });
  assert.deepStrictEqual([w.cp().question, w.cp().pickup], [null, null]);
});

test('AC12.4: after the carry move no second decided or sent-back event is written', async (t) => {
  const w = await deputyHeld(t);
  assert.strictEqual((await go(w, { deps: { beforeStep: toBuild } })).end, 'at-build');
  const counts = () => [kinds(w, 'decided').length, kinds(w, 'sent-back').length];
  assert.deepStrictEqual(counts(), [1, 1]);
  holdsEvent(deputyDecideds(w)[0], { decision: 'change', by: 'deputy', hold: 'ceiling', note: DEPUTY_NOTE, why: DEPUTY_WHY });
  // the deputy's note reaches the next Build worker as material, under its own heading; no pickup is written
  assert.deepStrictEqual(checkpoint.readMaterial(w.itemDir).note, [{ read: deputy.NOTE_HEADING, text: DEPUTY_NOTE }]);
  assert.deepStrictEqual([w.cp().question, w.cp().held, w.cp().pickup, w.cp().roundTrips], [null, null, null, 0]);
  assert.strictEqual((await go(w, { deps: { beforeStep: toBuild } })).end, 'at-build');
  assert.strictEqual((await go(w, { deps: { beforeStep: toBuild } })).end, 'at-build');
  assert.deepStrictEqual(counts(), [1, 1]);
});

test('carryRunAgain with opts.event writes that event', async (t) => {
  const w = world(t, { ghCap: GH_CAP });
  w.queue.push(edit());
  w.testQueue.push({ result: { outcome: 'failed', output: 'not ok 1 - adds\n' } });
  // two trips already made: Test's failure is the third trip back, held with run-again offered
  const twoTrips = (s, cp) => { if (cp.roundTrips !== 2 && !cp.held) checkpoint.writeCheckpoint(w.itemDir, checkpoint.bump(cp, { roundTrips: 2 }), w.ctx().now); return null; };
  const r = await go(w, { deps: { beforeStep: twoTrips } });
  assert.deepStrictEqual([r.end, r.reason], ['held', 'third-trip-back'], JSON.stringify(r));
  const seen = [];
  const carryRun = (s, cp) => {
    if (!cp.held) return { end: 'carried' };
    const event = deputy.answerEvent(cp.question.where, { answer: 'run-again', hold: 'third-trip-back', why: 'a flaky test', quotes: ['not ok 1 - adds'], points: 0.01, failing: ['not ok 1 - adds'] }, cp.question.id, 'the deputy answered', s.scrub);
    seen.push(event);
    answers.carryRunAgain(s, cp, { id: cp.question.id, self: cp.question.id, where: cp.question.where, replied: () => {}, refuse: () => assert.fail('refused'), event });
    return { end: 'carried' };
  };
  assert.strictEqual((await go(w, { deps: { beforeStep: carryRun } })).end, 'carried');
  const decideds = kinds(w, 'decided');
  assert.strictEqual(decideds.length, 1);
  holdsEvent(decideds[0], seen[0]);
  assert.deepStrictEqual([decideds[0].by, decideds[0].decision, decideds[0].station], ['deputy', 'run-again', 'test']);
  assert.deepStrictEqual([w.cp().held, w.cp().question, w.cp().roundTrips], [null, null, 2]);
  // and at CI: the merge facts hold turned into a no-ci-run hold at merge · ci, its pull request open
  const m = await held(t);
  const cp = m.cp();
  const where = { station: 'merge', step: 'ci' };
  checkpoint.writeCheckpoint(m.itemDir, checkpoint.bump(cp, { last: { station: 'merge', step: 'ci', try: 1 }, held: { reason: 'no-ci-run', text: 'no CI run started' }, question: { ...cp.question, kind: 'no-ci-run', offers: RAN, where } }), m.ctx().now);
  const ciSeen = [];
  const carryCi = (s, c) => {
    if (!c.held) return { end: 'carried' };
    const event = deputy.answerEvent(where, { answer: 'run-again', hold: 'no-ci-run', why: 'no run started', quotes: ['no CI run started'], points: 0.01, failing: [] }, c.question.id, 'the deputy answered', s.scrub);
    ciSeen.push(event);
    answers.carryRunAgain(s, c, { id: c.question.id, self: c.question.id, where, replied: () => {}, refuse: () => assert.fail('refused'), event });
    return { end: 'carried' };
  };
  assert.strictEqual((await go(m, { deps: { beforeStep: carryCi } })).end, 'carried');
  assert.strictEqual(kinds(m, 'decided').length, 1);
  holdsEvent(kinds(m, 'decided')[0], ciSeen[0]);
  assert.deepStrictEqual([m.cp().held, m.cp().pr, m.pulls.get(50).state], [null, null, 'closed']);
});

test('carry and answerWaits read no answer for a question whose id is null', async (t) => {
  const w = await held(t);
  const cp = w.cp();
  comment(w, '/answer stop');
  assert.strictEqual(answers.answerWaits(w.github, SLUG, 7, cp), true, 'the same answer is read under a posted question');
  const call = { ask: cp.asked, hold: 'guarded-file', step: 'decided', standIn: null, answer: 'change', note: 'n', why: 'w', quotes: [], points: 0 };
  checkpoint.writeCheckpoint(w.itemDir, checkpoint.bump(cp, { deputyCall: call, question: { ...cp.question, id: null } }), w.ctx().now);
  const pending = w.cp();
  assert.strictEqual(answers.answerWaits(w.github, SLUG, 7, pending), false);
  // a run resumes a decided call (deputy.resume) before drive could carry it, so carry's own guard is asked directly here
  const { makeState } = require(path.join(LIB, 'engine', 'item-state'));
  const r = await answers.carry(makeState({ ctx: w.ctx(), deps: w.deps() }), pending, { tripBack: () => assert.fail('no trip back'), materialOf: () => ({}) });
  assert.deepStrictEqual([r.end, r.reason], ['held', 'guarded-file'], JSON.stringify(r));
  assert.deepStrictEqual([replies(w), kinds(w, 'decided'), w.cp().lastAnswer, w.cp().question.id], [[], [], pending.lastAnswer, null]);
  assert.strictEqual(w.pulls.get(50).state, 'open');
});

// ---- #6956: what the maintainer did with the deputy's draft (draftUse) ----

const DRAFT_NOTE = 'read only the top part of src/a.js; the rest is generated';
// Held at Build's ceiling with the deputy's draft recorded as Task 5 leaves it: the question posted, deputyCall at drafted.
async function draftedHeld(t, answer = 'change') {
  const w = world(t, { ghCap: GH_CAP });
  w.queue.push(edit('p', cardText('partial')), edit('p', cardText('partial')));
  assert.deepStrictEqual((await go(w)).reason, 'ceiling');
  const cp = w.cp();
  const call = { ask: cp.asked, hold: 'ceiling', step: 'drafted', standIn: 'drafted', cause: 'drafted', answer, ...(answer === 'change' ? { note: DRAFT_NOTE } : {}), quotes: ['STATUS: partial'], points: 0.01, reading: null, failing: [], posted: true };
  checkpoint.writeCheckpoint(w.itemDir, checkpoint.bump(cp, { deputyCall: call, deputyDrafted: { ask: cp.asked, hold: 'ceiling', answer } }), w.ctx().now);
  return w;
}
const decidedBy = (w) => kinds(w, 'decided').filter((e) => e.by === 'maintainer');

test('#6956 AC13.1 AC13.2 AC13.4 AC13.5 AC15.3: the draft note sent, with its white space changed, is as-written; another note is edited; both owe an outcome', async (t) => {
  for (const [note, use] of [[DRAFT_NOTE, 'as-written'], [`  ${DRAFT_NOTE.replace(/ /g, '   ')}\n`, 'as-written'], ['read the whole file', 'edited']]) {
    const w = await draftedHeld(t);
    const id = comment(w, `/answer change ${note}`);
    assert.strictEqual((await go(w, { deps: { beforeStep: toBuild } })).end, 'at-build');
    const [d] = decidedBy(w);
    assert.deepStrictEqual([d.decision, d.draftUse, d.answer, d.by], ['change', use, id, 'maintainer'], use);
    assert.deepStrictEqual([w.cp().draftSent, w.cp().pickup], [true, null]);
    assert.ok(!w.comments.filter((c) => c.login === 'boss').some((c) => c.body.includes('<!--')), 'his comment carries no marker');
  }
});

test('#6956 AC13.3 AC15.2: any other word is not-used and owes no outcome', async (t) => {
  const w = await draftedHeld(t);
  comment(w, '/answer stop');
  await go(w);
  assert.deepStrictEqual(decidedBy(w).map((e) => [e.decision, e.draftUse]), [['stop', 'not-used']]);
  assert.ok(!w.events().some((e) => 'draftOutcome' in e));
});

test('#6956 AC13.1: run-again is as-written by its word; draftUseOf is the closed rule', () => {
  const cp = (answer, note) => ({ asked: 3, held: { reason: 'no-ci-run', text: '' }, question: { id: 9, kind: 'no-ci-run', offers: ['run-again', 'change', 'stop'] },
    deputyDrafted: { ask: 3, hold: 'no-ci-run', answer }, deputyCall: { ask: 3, hold: 'no-ci-run', step: 'drafted', answer, ...(note ? { note } : {}) } });
  assert.deepStrictEqual(answers.draftUseOf(cp('run-again'), 'run-again', ''), { draftUse: 'as-written' });
  assert.deepStrictEqual(answers.draftUseOf(cp('run-again'), 'change', 'x'), { draftUse: 'not-used' });
  assert.deepStrictEqual(answers.draftUseOf(cp('change', 'a  b'), 'change', ' a b '), { draftUse: 'as-written' });
  assert.deepStrictEqual(answers.draftUseOf(cp('change', 'a b'), 'change', 'a c'), { draftUse: 'edited' });
});

test('#6956 AC13.2: a note copied from the rendered page, visibly equal but byte-different from the stored draft, is edited; the stored bytes are as-written', () => {
  const cp = (note) => ({ asked: 3, held: { reason: 'ceiling', text: '' }, question: { id: 9, kind: 'ceiling', offers: ['change', 'stop'] },
    deputyDrafted: { ask: 3, hold: 'ceiling', answer: 'change' }, deputyCall: { ask: 3, hold: 'ceiling', step: 'drafted', answer: 'change', note } });
  const stored = 'ask @\u200Bsomeone about &lt;b> first'; // what modelText stored: U+200B after @, &lt; for <
  assert.deepStrictEqual(answers.draftUseOf(cp(stored), 'change', 'ask @someone about <b> first'), { draftUse: 'edited' }, 'as the page renders it');
  assert.deepStrictEqual(answers.draftUseOf(cp(stored), 'change', stored), { draftUse: 'as-written' }, 'as the hub sends it back');
});

test('#6956 AC13.1 AC13.6: the classification matches the draft by step and hold, not by deputyCall.ask', () => {
  // after a withdrawn post the question is asked again as q4: deputyDrafted.ask follows it, deputyCall.ask stays 3
  const cp = { asked: 4, held: { reason: 'ceiling', text: '' }, question: { id: 9, kind: 'ceiling', offers: ['change', 'stop'] },
    deputyDrafted: { ask: 4, hold: 'ceiling', answer: 'change' }, deputyCall: { ask: 3, hold: 'ceiling', step: 'drafted', answer: 'change', note: 'read less' } };
  assert.deepStrictEqual(answers.draftUseOf(cp, 'change', 'read less'), { draftUse: 'as-written' });
  assert.deepStrictEqual(answers.draftUseOf({ ...cp, deputyCall: { ...cp.deputyCall, hold: 'no-valid-card' } }, 'change', 'read less'), { draftUse: 'edited' }, 'another hold call is not this draft');
});

test('#6956 AC13.6 AC13.7: an answer to an earlier question of the item, or to a question with no draft, is never classified', () => {
  const base = { asked: 4, held: { reason: 'ceiling', text: '' }, question: { id: 9, kind: 'ceiling', offers: ['change', 'stop'] }, deputyCall: { ask: 3, hold: 'ceiling', step: 'drafted', answer: 'change', note: 'n' } };
  assert.deepStrictEqual(answers.draftUseOf({ ...base, deputyDrafted: { ask: 3, hold: 'ceiling', answer: 'change' } }, 'change', 'n'), {});
  assert.deepStrictEqual(answers.draftUseOf({ ...base, deputyDrafted: null }, 'change', 'n'), {});
});

test('#6956 AC24.1: a non-admin /answer change with the draft note is not carried out and not classified', async (t) => {
  const w = await draftedHeld(t);
  comment(w, `/answer change ${DRAFT_NOTE}`, 'writer');
  await go(w);
  assert.deepStrictEqual([kinds(w, 'decided').length, w.cp().draftSent, Boolean(w.cp().held)], [0, undefined, true]);
  assert.deepStrictEqual(replies(w), [REFUSED]);
});

test('#6956 AC15.3 AC15.4: a kill between the trip back and the decided move writes the decided event with draftUse once, and draftSent with it', async (t) => {
  const w = await draftedHeld(t);
  const id = comment(w, `/answer change ${DRAFT_NOTE}`);
  let dead = false;
  // AC12.3's kill seam: once tripBack's sent-back move is whole, the next read of ctx.now is changeTrip's decided move
  const now = () => {
    if (!dead && kinds(w, 'sent-back').length === 1 && kinds(w, 'decided').length === 0 && !w.cp().pending) { dead = true; throw new Error('killed here'); }
    return new Date(w.now);
  };
  await go(w, { ctx: { now }, deps: { beforeStep: toBuild } });
  assert.ok(dead, 'killed after the trip back');
  const killed = w.cp();
  assert.deepStrictEqual([kinds(w, 'decided').length, killed.held, killed.draftSent, killed.pickup.draftUse], [0, null, undefined, 'as-written'], 'the pickup holds the classification; draftSent waits for the decided move');
  assert.strictEqual((await go(w, { deps: { beforeStep: toBuild } })).end, 'at-build');
  const decideds = kinds(w, 'decided');
  assert.deepStrictEqual(decideds.map((e) => [e.decision, e.by, e.draftUse, e.answer]), [['change', 'maintainer', 'as-written', id]]);
  assert.deepStrictEqual([w.cp().draftSent, w.cp().pickup, w.cp().question], [true, null, null]);
  // a later pass writes no second decided event and keeps draftSent
  assert.strictEqual((await go(w, { deps: { beforeStep: toBuild } })).end, 'at-build');
  assert.deepStrictEqual([kinds(w, 'decided').length, w.cp().draftSent], [1, true]);
  // while its outcome is owed, an interrupted Build and the resumed pass after it keep draftSent
  const ctl = new AbortController();
  w.queue.push({ outcome: 'interrupted', reason: 'engine-restart', card: null, act: () => ctl.abort('engine-restart') });
  assert.strictEqual((await go(w, { signal: ctl.signal })).end, 'interrupted');
  assert.deepStrictEqual([kinds(w, 'interrupted').length, w.cp().draftSent], [1, true], 'interrupted');
  assert.strictEqual((await go(w, { deps: { beforeStep: toBuild } })).end, 'at-build');
  assert.deepStrictEqual([kinds(w, 'decided').length, w.cp().draftSent], [1, true], 'resumed');
});

test('#6956 AC13.3: a hand close of the issue on a drafted question is a stop that did not use the draft', async (t) => {
  const w = await draftedHeld(t);
  w.issues.get(7).state = 'CLOSED';
  w.events_.push({ id: 2, event: 'closed', actor: { login: 'boss', type: 'User' }, created_at: '2026-12-17T09:00:00Z' });
  await go(w);
  assert.deepStrictEqual(decidedBy(w).map((e) => [e.decision, e.draftUse]), [['stop', 'not-used']]);
  assert.strictEqual(kinds(w, 'stopped').length, 1);
});

// The drafted question's item with a pull request recorded and the account of the hand action an admin.
async function draftedWithPull(t, pull) {
  const w = await draftedHeld(t);
  w.permissions.boss = 'admin';
  w.pulls.set(50, { number: 50, ...pull });
  checkpoint.writeCheckpoint(w.itemDir, checkpoint.bump(w.cp(), { pr: 50 }), w.ctx().now);
  return w;
}

test('#6956 AC13.3 AC15.2: a hand merge of the pull request on a drafted, unsent question is a merge that did not use the draft, with no outcome owed', async (t) => {
  const w = await draftedWithPull(t, { state: 'closed', merged: true, mergedBy: { login: 'boss', type: 'User' }, mergeCommit: 'd'.repeat(40) });
  await go(w);
  assert.deepStrictEqual(decidedBy(w).map((e) => [e.decision, e.draftUse]), [['merge', 'not-used']]);
  assert.ok(!w.events().some((e) => 'draftOutcome' in e), 'no outcome is owed for a draft that was not sent');
  assert.deepStrictEqual([w.cp().mergeCommit, w.cp().draftSent ?? null], ['d'.repeat(40), null]);
});

test('#6956 AC13.3 AC15.2: a hand close of the pull request on a drafted question is a stop that did not use the draft', async (t) => {
  const w = await draftedWithPull(t, { state: 'closed', merged: false });
  w.prEvents.set(50, [{ id: 2, event: 'closed', actor: { login: 'boss', type: 'User' }, created_at: '2026-12-17T09:00:00Z' }]);
  await go(w);
  assert.deepStrictEqual(decidedBy(w).map((e) => [e.decision, e.draftUse]), [['stop', 'not-used']]);
  assert.strictEqual(kinds(w, 'stopped').length, 1);
  assert.ok(!w.events().some((e) => 'draftOutcome' in e), 'no outcome is owed');
});

// A drafted run-again recorded as Task 5 leaves it on the item's current hold: deputyCall at drafted, deputyDrafted at the question's ask.
const draftRunAgain = (w, hold) => {
  const cp = w.cp();
  const call = { ask: cp.asked, hold, step: 'drafted', standIn: 'drafted', cause: 'drafted', answer: 'run-again', quotes: ['q'], points: 0.01, reading: null, failing: [], posted: true };
  checkpoint.writeCheckpoint(w.itemDir, checkpoint.bump(cp, { deputyCall: call, deputyDrafted: { ask: cp.asked, hold, answer: 'run-again' } }), w.ctx().now);
};
const carried = (s, cp) => (!cp.held && !cp.question ? { end: 'carried' } : null);

test('#6956 AC13.1 AC15.3: a drafted run-again sent back at Test is as-written, and its move writes draftSent', async (t) => {
  const w = world(t, { ghCap: GH_CAP });
  w.queue.push(edit());
  w.testQueue.push({ result: { outcome: 'failed', output: 'not ok 1 - adds\n' } });
  // two trips already made: Test's failure is the third trip back, held with run-again offered
  const twoTrips = (s, cp) => { if (cp.roundTrips !== 2 && !cp.held) checkpoint.writeCheckpoint(w.itemDir, checkpoint.bump(cp, { roundTrips: 2 }), w.ctx().now); return null; };
  const r = await go(w, { deps: { beforeStep: twoTrips } });
  assert.deepStrictEqual([r.end, r.reason], ['held', 'third-trip-back'], JSON.stringify(r));
  draftRunAgain(w, 'third-trip-back');
  const id = comment(w, '/answer run-again');
  assert.strictEqual((await go(w, { deps: { beforeStep: carried } })).end, 'carried');
  assert.deepStrictEqual(decidedBy(w).map((e) => [e.decision, e.station, e.draftUse, e.answer]), [['run-again', 'test', 'as-written', id]]);
  assert.deepStrictEqual([w.cp().held, w.cp().question, w.cp().draftSent], [null, null, true]);
});

test('#6956 AC13.1 AC15.3: a drafted run-again sent back on a no-ci-run hold is as-written, and its move writes draftSent', async (t) => {
  const w = await held(t);
  const cp = w.cp();
  const where = { station: 'merge', step: 'ci' };
  checkpoint.writeCheckpoint(w.itemDir, checkpoint.bump(cp, { last: { station: 'merge', step: 'ci', try: 1 }, held: { reason: 'no-ci-run', text: 'no CI run started' }, question: { ...cp.question, kind: 'no-ci-run', offers: RAN, where } }), w.ctx().now);
  draftRunAgain(w, 'no-ci-run');
  const id = comment(w, '/answer run-again');
  assert.strictEqual((await go(w, { deps: { beforeStep: carried } })).end, 'carried');
  assert.deepStrictEqual(decidedBy(w).map((e) => [e.decision, e.station, e.draftUse, e.answer]), [['run-again', 'merge', 'as-written', id]]);
  assert.deepStrictEqual([w.cp().held, w.cp().pr, w.cp().draftSent], [null, null, true]);
});

// #7015: an admin's set-aside on an item admitted with the setting line on is a stop that keeps ready, taken on the held item's own turn.
const SET_ASIDE_REPLY = require(path.join(LIB, 'engine', 'end')).SET_ASIDE_REPLY;
const asideReplies = (w) => w.comments.filter((c) => c.body === SET_ASIDE_REPLY);
const claimReleased = (w) => JSON.parse(w.blobs.get('claims/issue-7.json').content).released === true;
const readyRemovals = (w) => w.labels.filter((l) => l.method === 'DELETE' && l.label === LABELS.READY);
let asideClock = 0; // noticeNotCounted says a change once per process: each test's changes carry their own time
const asideEvent = (w, event, login, type = 'User') => w.events_.push({ id: ++w.eventIds, event, label: { name: LABELS.SET_ASIDE }, actor: { login, type }, created_at: new Date(Date.UTC(2026, 11, 20, 9, 0, ++asideClock)).toISOString(), number: 7 });
async function heldAside(t, { wider = true } = {}) {
  const w = await held(t);
  checkpoint.writeAdmit(w.itemDir, { ...checkpoint.readAdmit(w.itemDir), wider });
  return w;
}

test('#7015 AC11: an admin\'s set-aside on a held item is a stop that keeps ready, on the item\'s own turn', async (t) => {
  const w = await heldAside(t);
  const branch = w.cp().branch;
  assert.notStrictEqual(w.remoteBranch(branch), null);
  asideEvent(w, 'labeled', 'boss');
  const r = await go(w);
  assert.strictEqual(r.end, 'stopped');
  const decided = kinds(w, 'decided');
  assert.deepStrictEqual(decided.map((e) => e.decision), ['stop']);
  assert.strictEqual(kinds(w, 'stopped').length, 1);
  assert.strictEqual(w.pulls.get(50).state, 'closed');
  assert.strictEqual(w.remoteBranch(branch), null);
  assert.strictEqual(claimReleased(w), true);
  assert.deepStrictEqual(readyRemovals(w), []);
  assert.ok(!w.comments.some((c) => c.body.includes('engine-given-back')));
  assert.strictEqual(asideReplies(w).length, 1);
  assert.deepStrictEqual(replies(w), [], 'no hand-action reply of the answers file: the end\'s closing comment is the one reply');
  assert.ok(w.lines.some((l) => l.includes('set-aside was put on by an admin: taken as a stop that keeps ready')), w.lines.join('\n'));
  assert.strictEqual(fs.existsSync(w.itemDir), false);
});

test('#7015 AC12.2: once the label is taken off, the next admission starts from main with a new checkpoint', async (t) => {
  const w = await heldAside(t);
  const stoppedBranch = w.cp().branch;
  asideEvent(w, 'labeled', 'boss');
  assert.strictEqual((await go(w)).end, 'stopped');
  asideEvent(w, 'unlabeled', 'boss');
  const planned = kinds(w, 'planned').length;
  w.queue.push({ act: ({ workDir }) => { fs.appendFileSync(path.join(workDir, 'fresh.txt'), 'a new visit\n'); }, card: cardText('done') });
  await go(w);
  assert.strictEqual(kinds(w, 'planned').length, planned + 1, 'a second planned event');
  assert.notStrictEqual(w.cp().branch, stoppedBranch);
});

test('#7015 AC13.1: a non-admin\'s set-aside on a held item changes nothing and is said once', async (t) => {
  const w = await heldAside(t);
  const { question } = w.cp();
  w.permissions.dev = 'write';
  asideEvent(w, 'labeled', 'dev');
  const before = [kinds(w, 'decided').length, kinds(w, 'stopped').length];
  for (let i = 0; i < 2; i++) assert.deepStrictEqual([(await go(w)).end, w.cp().question.id], ['held', question.id]);
  assert.deepStrictEqual([kinds(w, 'decided').length, kinds(w, 'stopped').length], before);
  assert.strictEqual(w.lines.filter((l) => /set-aside was put on by dev, who has no admin rights: not counted/.test(l)).length, 1, w.lines.join('\n'));
  assert.ok(!w.lines.some((l) => /#7\s+#7/.test(l)), `the notice names the item once: ${w.lines.join('\n')}`);
  assert.strictEqual(w.pulls.get(50).state, 'open');
  assert.deepStrictEqual([asideReplies(w).length, readyRemovals(w).length], [0, 0]);
});

test('#7015: an item admitted with the line absent ignores set-aside while held: no label history is read', async (t) => {
  const w = await heldAside(t, { wider: false });
  const { question } = w.cp();
  w.permissions.boss = 'admin';
  asideEvent(w, 'labeled', 'stranger'); // a labeler whose permission cannot be read: reading the label would throw
  const r = await go(w);
  assert.deepStrictEqual([r.end, w.cp().question.id], ['held', question.id]);
  assert.deepStrictEqual([kinds(w, 'decided').length, kinds(w, 'stopped').length, w.pulls.get(50).state], [0, 0, 'open']);
  asideEvent(w, 'labeled', 'boss');
  assert.strictEqual((await go(w)).end, 'held');
  assert.strictEqual(kinds(w, 'stopped').length, 0);
});

test('#7015: a garbled admit file on a held turn counts as the line off, as the question\'s text does: nothing throws, nothing is stopped', async (t) => {
  const w = await heldAside(t);
  const { question } = w.cp();
  fs.writeFileSync(path.join(w.itemDir, 'admit.json'), '{ not json');
  asideEvent(w, 'labeled', 'boss');
  const r = await go(w);
  assert.deepStrictEqual([r.end, w.cp().question.id, kinds(w, 'stopped').length, w.pulls.get(50).state], ['held', question.id, 0, 'open']);
});

test('#7015: with the line on, a set-aside whose labeler\'s permission cannot be read is a fault naming the label, and stops nothing', async (t) => {
  const w = await heldAside(t);
  asideEvent(w, 'labeled', 'stranger'); // no permission can be read for this account (404)
  let failure = null;
  let r = null;
  try { r = await go(w); } catch (err) { failure = err; }
  const said = failure ? failure.message : JSON.stringify(r) + w.lines.join('\n');
  assert.match(said, /set-aside label/);
  assert.match(said, /permission could not be read/);
  assert.deepStrictEqual([kinds(w, 'decided').length, kinds(w, 'stopped').length, w.pulls.get(50).state], [0, 0, 'open']);
});

// A merge-phase item the engine holds without a question (waiting on CI) behind the line: handAction runs before every merge step up to land.
test('#7015: an admin\'s set-aside on an item waiting on CI behind the line is the same stop that keeps ready', async (t) => {
  const w = world(t, { ghCap: GH_CAP, autoCi: false, granted: false });
  w.queue.push({ act: ({ workDir }) => { fs.mkdirSync(path.join(workDir, '.github', 'workflows'), { recursive: true }); fs.appendFileSync(path.join(workDir, '.github', 'workflows', 'test.yml'), '# the change\n'); }, card: cardText('done') });
  assert.strictEqual((await go(w)).end, 'reviewed');
  w.untilMerge = false;
  fs.writeFileSync(path.join(w.itemDir, 'checkpoint.json'), JSON.stringify({ ...w.cp(), reviewed: true, last: { station: 'review', step: 'read', try: 1 }, ends: [] }));
  fs.writeFileSync(path.join(w.itemDir, 'findings.json'), JSON.stringify({ v: 1, readings: { instruction: { yes: false, why: 'none' }, sensitive: { yes: false, why: 'none' }, asked: 'The diff changes only what the issue asks.' }, findings: [] }));
  w.issues.get(7).labels = [...w.issues.get(7).labels, LABELS.AUTO_MERGE];
  w.events_.push({ id: 1, event: 'labeled', label: { name: LABELS.AUTO_MERGE }, actor: { login: 'boss', type: 'User' }, created_at: '2026-12-16T09:00:00Z' });
  w.permissions.boss = 'admin';
  const waiting = await go(w);
  assert.deepStrictEqual([waiting.end, waiting.reason], ['waiting', 'ci'], 'waiting on CI, no question');
  checkpoint.writeAdmit(w.itemDir, { ...checkpoint.readAdmit(w.itemDir), wider: true });
  const branch = w.cp().branch;
  asideEvent(w, 'labeled', 'boss');
  assert.strictEqual((await go(w)).end, 'stopped');
  assert.deepStrictEqual(kinds(w, 'decided').map((e) => e.decision), ['stop']);
  assert.strictEqual(kinds(w, 'stopped').length, 1);
  assert.strictEqual(w.pulls.get(50).state, 'closed');
  assert.strictEqual(w.remoteBranch(branch), null);
  assert.strictEqual(claimReleased(w), true);
  assert.deepStrictEqual(readyRemovals(w), []);
  assert.strictEqual(asideReplies(w).length, 1);
  assert.ok(!w.comments.some((c) => c.body.includes('engine-given-back')));
});

test('#7015: an admin\'s set-aside on an item whose pull request is merged on GitHub (no mergeCommit yet) is no stop: Merge\'s recovery records it', async (t) => {
  const w = await heldAside(t);
  w.permissions.dev = 'write';
  Object.assign(w.pulls.get(50), { state: 'closed', merged: true, mergedBy: { login: 'dev', type: 'User' }, mergeCommit: 'a'.repeat(40) });
  asideEvent(w, 'labeled', 'boss');
  await go(w).catch(() => null);
  assert.deepStrictEqual([kinds(w, 'stopped').length, asideReplies(w).length, readyRemovals(w).length], [0, 0, 0], w.lines.join('\n'));
  assert.ok(!w.lines.some((l) => l.includes('taken as a stop that keeps ready')), w.lines.join('\n'));
});

test('#7015: set-aside put on and taken off by an admin before the held turn stops nothing', async (t) => {
  const w = await heldAside(t);
  const { question } = w.cp();
  asideEvent(w, 'labeled', 'boss');
  asideEvent(w, 'unlabeled', 'boss');
  assert.deepStrictEqual([(await go(w)).end, w.cp().question.id], ['held', question.id]);
  assert.deepStrictEqual([kinds(w, 'decided').length, kinds(w, 'stopped').length, w.pulls.get(50).state], [0, 0, 'open']);
});

test('AC7.1 AC3.1: REPLY.editsLeft says how many edits are left for the maintainer and that the issue stays open', () => {
  assert.strictEqual(answers.REPLY.editsLeft(1), 'Carried out: /answer accept. One edit is left for you; this issue stays open until you close it.');
  assert.strictEqual(answers.REPLY.editsLeft(2), 'Carried out: /answer accept. 2 edits are left for you; this issue stays open until you close it.');
  assert.ok(answers.REPLY.editsLeft(3).startsWith(`${answers.REPLY.carried('accept')} `));
});
