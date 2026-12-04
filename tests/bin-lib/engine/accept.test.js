'use strict';
// The Accept station (#6387): the acceptance question posted on the closed issue, and the waiting pass, over the engine world
// (real git, fake GitHub).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const LIB = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib');
const ENGINE = path.join(__dirname, '..', '..', '..', 'plugin', 'engine');
const { runItem } = require(path.join(LIB, 'engine', 'run-item'));
const checkpoint = require(path.join(LIB, 'engine', 'checkpoint'));
const { makeState, PUSH_REFUSED_SUFFIX } = require(path.join(LIB, 'engine', 'item-state'));
const accept = require(path.join(LIB, 'engine', 'accept'));
const { LABELS } = require(path.join(LIB, 'issues', 'record-vocabulary'));
const { runWith, cardText } = require('./engine-world');

const PR = 50;
const MARK = '<!-- engine-accept';
const { writeCp, run, answer, toAccept, asked } = require('./accept-fixture');
const questions = (w) => w.comments.filter((c) => c.body.includes(MARK));
const helds = (w) => w.events().filter((e) => e.kind === 'held');

const ANSWER_BLOCK = [
  'Your verdict, as the first line of a comment on this issue:',
  '  /answer accept              the item is done',
  '  /answer change <note>       the issue is opened again; back to Build with your note, on a fresh branch from main;',
  '                              a second pull request follows',
  '  /answer take-out <note>     the engine reverts the merge through a pull request, opens the issue again,',
  '                              removes `ready`, and the item returns to Shape',
  'Your answer is carried out when the engine next runs on the machine. It replies here when it has.',
];

test('AC1.1: the question names the pull request, the merge commit and the diff link, and says the change is already on main', async (t) => {
  const { w, sha7 } = await toAccept(t);
  const r = await run(w);
  assert.deepStrictEqual(r, { end: 'merged', reason: null, text: `merged as ${sha7} (pull request #${PR}); acceptance is asked on the issue` });
  const qs = questions(w);
  assert.strictEqual(qs.length, 1);
  const lines = qs[0].body.split('\n');
  assert.deepStrictEqual(lines.slice(0, 2), [
    `Built by the engine and already on main: pull request #${PR}, merged as ${sha7}`,
    `  https://github.test/acme/widgets/pull/${PR}/files`,
  ]);
  assert.strictEqual(lines[lines.length - 1], '<!-- engine-accept widgets#7 q1 -->');
  // the Merge that ran here recorded the guarded files of its diff (#6387): none (a checkpoint from before says "not recorded", below)
  assert.ok(lines.includes('Guarded files: none touched.'), qs[0].body);
  assert.ok(w.issues.get(7).labels.includes(LABELS.ACCEPT_PENDING));
  const held = helds(w);
  assert.strictEqual(held.length, 1);
  assert.deepStrictEqual([held[0].station, held[0].step, held[0].reason, held[0].text], ['accept', 'ask', 'accept', qs[0].body]);
  const cp = w.cp();
  assert.deepStrictEqual(cp.question, { id: qs[0].id, kind: 'accept', offers: ['accept', 'change', 'take-out'], where: { station: 'accept', step: 'ask' } });
  assert.strictEqual(cp.asked, 1);
  assert.ok(w.lines.includes('#7  accept               asked on https://github.test/acme/widgets/issues/7'), w.lines.join('\n'));
  assert.ok(!w.reads.includes('issue 7'), 'the issue is read through its labels and comments, never github.issue');
});

test('the answer block is storyboard 9\'s, character for character', async (t) => {
  const { w } = await toAccept(t);
  await run(w);
  const lines = questions(w)[0].body.split('\n');
  const from = lines.indexOf(ANSWER_BLOCK[0]);
  assert.ok(from > 0, lines.join('\n'));
  assert.strictEqual(lines[from - 1], '');
  assert.deepStrictEqual(lines.slice(from, from + ANSWER_BLOCK.length), ANSWER_BLOCK);
  assert.strictEqual(lines.length, from + ANSWER_BLOCK.length + 1, 'the marker line follows the block');
});

test('AC6.1: a reviewer reading of yes is the question\'s first line, labelled a model\'s reading', async (t) => {
  const reviewReply = JSON.stringify({
    readings: { instruction: { yes: false, why: 'none seen' }, sensitive: { yes: true, why: 'the retry now holds the claim lock across the network call.' }, asked: 'what the item asked for' },
    findings: [], verdicts: {},
  });
  const { w } = await toAccept(t, { reviewReply });
  await run(w);
  const lines = questions(w)[0].body.split('\n');
  assert.deepStrictEqual(lines.slice(0, 3), [
    'The reviewer reads this change as touching something sensitive: "the retry now holds the claim lock across the network call."',
    '  That is a model\'s reading and not a check. Nothing was held for it.',
    `Built by the engine and already on main: pull request #${PR}, merged as ${w.cp().mergeCommit.slice(0, 7)}`,
  ]);
  assert.ok(lines.includes('The reviewer\'s readings, a model\'s and not a check: changes no instruction an agent follows · touches something sensitive.'), lines.join('\n'));
});

test('with both readings no, the question starts with what was built', async (t) => {
  const { w } = await toAccept(t);
  await run(w);
  const lines = questions(w)[0].body.split('\n');
  assert.ok(lines[0].startsWith('Built by the engine'), lines[0]);
  assert.ok(lines.includes('The reviewer\'s readings, a model\'s and not a check: changes no instruction an agent follows · touches nothing sensitive.'));
});

test('the route, changes, decisions, review notes, filed defects and guarded files come from the events, the card, the findings and the diff', async (t) => {
  const { w } = await toAccept(t);
  const readings = { instruction: { yes: false, why: 'none' }, sensitive: { yes: false, why: 'none' }, asked: 'what the item asked for' };
  fs.writeFileSync(path.join(w.itemDir, 'findings.json'), JSON.stringify({
    v: 1, readings, findings: [
      { id: 'f1', inside: true, ship: true, where: 'src/a.js:1', text: 'the name could say more, as #12 asks; ask @someone.', state: 'listed' },
      { id: 'f2', inside: false, ship: false, where: 'src/b.js:3', text: 'an off-by-one in the pager.', state: 'filed #44' },
      { id: 'f3', inside: true, ship: false, where: 'src/a.js:1', text: 'fixed since.', state: 'fixed' },
    ],
  }));
  writeCp(w, { guardedTouched: ['.github/workflows/test.yml'], allowed: { reasons: ['guarded-file'], hashes: {} } });
  await run(w);
  const lines = questions(w)[0].body.split('\n');
  // the route from this item's own events: the world's planned stations less accept, one Build and one Review worker
  assert.strictEqual(lines[2], 'Small route · 5 stations, no trip back, no restart · 2 workers');
  assert.strictEqual(lines[3], 'What changed: a change. (src/a.js (1 line))');
  assert.strictEqual(lines[4], 'Decided along the way: the smallest one.');
  // `#12` is no reference and `@someone` no mention: the driver's neutralize, then quiet over the whole question
  assert.strictEqual(lines[5], 'Review: 1 note left as is: the name could say more, as asks; ask @​someone. 1 defect found outside this item, filed as #44.');
  assert.ok(lines.includes('Guarded files: `.github/workflows/test.yml`, allowed by your answer at Merge.'), lines.join('\n'));
});

test('questionText: guarded files, review counts and a missing card', () => {
  const base = {
    repoName: 'widgets', number: 7, ask: 2, host: 'github.test', slug: 'acme/widgets', pr: 50, mergeCommit: 'abcdef0123', routeLine: 'Small route · 5 stations, no trip back, no restart · 2 workers',
    yes: [], readings: null, card: null, notes: [], filed: [], guarded: { touched: [], allowed: false },
  };
  const lines = (over) => accept.questionText({ ...base, ...over }).split('\n');
  const plain = lines({});
  assert.deepStrictEqual(plain.slice(0, 6), [
    'Built by the engine and already on main: pull request #50, merged as abcdef0',
    '  https://github.test/acme/widgets/pull/50/files',
    'Small route · 5 stations, no trip back, no restart · 2 workers',
    'What changed: no card was kept.',
    'Review: no note left as is. No defect found outside this item.',
    'Guarded files: none touched.',
  ]);
  assert.strictEqual(plain[plain.length - 1], '<!-- engine-accept widgets#7 q2 -->');
  assert.ok(lines({ guarded: { touched: ['CLAUDE.md', '.claude/x'], allowed: false } }).includes('Guarded files: `CLAUDE.md`, `.claude/x`.'));
  // quiet runs over the whole question: an @ in a path GitHub would read as a mention starts none
  assert.ok(lines({ guarded: { touched: ['.github/@acme/x.yml'], allowed: true } }).includes('Guarded files: `.github/@​acme/x.yml`, allowed by your answer at Merge.'));
  assert.ok(lines({ guarded: { why: 'not recorded at Merge' } }).includes('Guarded files: not read (not recorded at Merge).'));
  assert.ok(lines({ notes: ['a', 'b'], filed: [44, 45] }).includes('Review: 2 notes left as is: a; b. 2 defects found outside this item, filed as #44, #45.'));
  const both = lines({ yes: [{ kind: 'sensitive', why: 's' }, { kind: 'instruction', why: 'i' }], readings: { instruction: true, sensitive: true } });
  assert.deepStrictEqual(both.slice(0, 3), [
    'The reviewer reads this change as changing an instruction an agent follows: "i"',
    'The reviewer reads this change as touching something sensitive: "s"',
    '  That is a model\'s reading and not a check. Nothing was held for it.',
  ]);
  assert.ok(both.includes('The reviewer\'s readings, a model\'s and not a check: changes an instruction an agent follows · touches something sensitive.'));
});

test('routeLine reads the shipped example events', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'accept-route-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.copyFileSync(path.join(ENGINE, 'examples', 'events.jsonl'), path.join(dir, 'events.jsonl'));
  const events = accept.itemEvents(dir, 'thn-inc/claude-tweaks', 7001);
  assert.strictEqual(events[0].kind, 'planned');
  assert.ok(events.every((e) => e.repo === 'thn-inc/claude-tweaks' && e.item === 7001));
  assert.strictEqual(accept.routeLine(events), 'Small route · 5 stations, 1 trip back (tests failed), 1 restart · 3 workers');
  assert.strictEqual(accept.routeLine(events, 'small'), 'Small route · 5 stations, 1 trip back (tests failed), 1 restart · 3 workers');
  const more = [...events, { kind: 'sent-back', reason: 'ci-red' }, { kind: 'sent-back', reason: 'tests-failed' }, { kind: 'interrupted', reason: 'engine-restart' }, { kind: 'interrupted', reason: 'pause' }];
  assert.strictEqual(accept.routeLine(more), 'Small route · 5 stations, 3 trips back (tests failed, ci red), 2 restarts · 3 workers');
  assert.deepStrictEqual(accept.itemEvents(dir, 'thn-inc/claude-tweaks', 1), []);
});

test('cardFields reads a CRLF card as an LF one', () => {
  const lf = cardText('done');
  assert.deepStrictEqual(accept.cardFields(lf), { did: 'a change.', changed: 'src/a.js (1 line)', decided: 'the smallest one.' });
  assert.deepStrictEqual(accept.cardFields(lf.replace(/\n/g, '\r\n')), accept.cardFields(lf));
  assert.deepStrictEqual(accept.cardFields('CARD 1\nDid: x\n'), { did: 'x', changed: null, decided: null });
});

test('a kill between the post and its move posts no second question', async (t) => {
  const { w } = await toAccept(t);
  const killed = {
    ...w.github,
    api: (args, call) => {
      if (args.includes('POST') && args.some((a) => /\/issues\/7\/labels$/.test(a))) throw new Error('killed at the label write');
      return w.github.api(args, call);
    },
  };
  await assert.rejects(run(w, { ctx: { github: killed } }), /killed at the label write/);
  assert.strictEqual(questions(w).length, 1);
  assert.strictEqual(helds(w).length, 0);
  assert.strictEqual(w.cp().question, undefined);
  // the restart that follows the kill is an event of the item: the question composed now would count one more restart
  fs.appendFileSync(path.join(w.dir, 'events.jsonl'), `${JSON.stringify({ v: 2, key: 'restart0000000001', at: '2026-11-30T10:05:00.000Z', repo: 'acme/widgets', item: 7, order: null, account: 'primary', kind: 'interrupted', station: 'accept', step: 'ask', try: 1, reason: 'engine-restart' })}\n`);
  const r = await run(w);
  assert.strictEqual(r.end, 'merged');
  assert.strictEqual(questions(w).length, 1);
  assert.strictEqual(helds(w).length, 1);
  // the event records the question that was asked, not one composed again after the restart
  assert.ok(questions(w)[0].body.includes('no restart'), questions(w)[0].body);
  assert.strictEqual(helds(w)[0].text, questions(w)[0].body);
  assert.strictEqual(w.cp().question.id, questions(w)[0].id);
  assert.strictEqual(w.labels.filter((l) => l.method === 'POST' && l.label === LABELS.ACCEPT_PENDING).length, 1);
});

test('a label that cannot be put on is a fault of the setup at accept · ask, and no move is made', async (t) => {
  const { w } = await toAccept(t);
  const refused = { ...w.github, api: (args, call) => (args.includes('POST') && args.some((a) => /\/labels$/.test(a)) ? { stdout: '', failure: 'http', status: 403, error: 'HTTP 403' } : w.github.api(args, call)) };
  await assert.rejects(run(w, { ctx: { github: refused } }), (err) => err.name !== 'GithubError' && err.where && err.where.station === 'accept' && err.where.step === 'ask');
  assert.strictEqual(helds(w).length, 0);
  assert.strictEqual(w.cp().question, undefined);
});

test('a stopped engine asks nothing', async (t) => {
  const { w } = await toAccept(t);
  const ac = new AbortController();
  ac.abort();
  const r = await accept.runAccept(makeState({ ctx: w.ctx(), deps: w.deps(), signal: ac.signal }), w.cp(), {});
  assert.strictEqual(r.end, 'interrupted');
  assert.strictEqual(questions(w).length, 0);
});

test('a waiting pass writes nothing; a removed accept:pending is put back once', async (t) => {
  const { w } = await toAccept(t);
  await run(w);
  const cpText = fs.readFileSync(path.join(w.itemDir, 'checkpoint.json'), 'utf8');
  const eventCount = w.events().length;
  const writes = w.writes.length;
  w.lines.length = 0;
  const waiting = { end: 'held', reason: 'accept', text: 'waiting at Accept for your answer on the issue', before: true };
  assert.deepStrictEqual(await run(w), waiting);
  assert.deepStrictEqual(w.lines, ['#7 held (accept): waiting at Accept for your answer on the issue']);
  assert.strictEqual(fs.readFileSync(path.join(w.itemDir, 'checkpoint.json'), 'utf8'), cpText);
  assert.strictEqual(w.events().length, eventCount);
  assert.strictEqual(w.writes.length, writes);
  assert.strictEqual(questions(w).length, 1);
  // quiet: the engine's minute retries say nothing
  w.lines.length = 0;
  assert.deepStrictEqual(await run(w, { deps: { quietWaits: true } }), waiting);
  assert.deepStrictEqual(w.lines, []);
  // removed by hand: still pending, put back once
  w.issues.get(7).labels = w.issues.get(7).labels.filter((l) => l !== LABELS.ACCEPT_PENDING);
  assert.deepStrictEqual(await run(w), waiting);
  assert.deepStrictEqual(w.writes.slice(writes).map((x) => [x.method, x.fields['labels[]']]), [['POST', LABELS.ACCEPT_PENDING]]);
  assert.deepStrictEqual(await run(w), waiting);
  assert.strictEqual(w.writes.length, writes + 1);
  assert.strictEqual(w.events().length, eventCount);
  assert.ok(!w.reads.includes('issue 7'));
});

// ---- the verdict: accept, and v6's own labels ----

const ASKED_AT = '2026-12-17T09:00:00Z'; // the world's createdAt of a comment it was given none for, the question's too
const AFTER = '2026-12-17T10:00:00Z';
const BEFORE = '2026-12-16T10:00:00Z';
const decideds = (w) => w.events().filter((e) => e.kind === 'decided');
const replies = (w) => w.comments.filter((c) => c.login === 'engine-bot' && c.body.includes('<!-- engine-reply'));
// A label put on by someone: on the issue, and its `labeled` row on the issue's timeline.
const labelled = (w, name, { login = 'boss', type = 'User', at = AFTER } = {}) => {
  w.issues.get(7).labels = [...w.issues.get(7).labels.filter((l) => l !== name), name];
  w.events_.push({ id: ++w.eventIds, event: 'labeled', label: { name }, actor: { login, type }, created_at: at });
};
const labelWrites = (w, from = 0) => w.labels.slice(from).map((l) => [l.method, l.label]);
const WAITING_OUT = { end: 'held', reason: 'accept', text: 'waiting at Accept for your answer on the issue', before: true };

test('AC2.1: accept sets accept:approved, replies one line and writes decided accept', async (t) => {
  const { w } = await asked(t);
  const from = w.labels.length;
  answer(w, '/answer accept');
  w.lines.length = 0;
  const r = await run(w);
  assert.deepStrictEqual(r, { end: 'accepted', reason: 'accept', text: 'accepted: the item is done' });
  assert.deepStrictEqual(labelWrites(w, from), [['POST', LABELS.ACCEPT_APPROVED], ['DELETE', LABELS.ACCEPT_PENDING]]);
  assert.deepStrictEqual(w.issues.get(7).labels.filter((l) => l.startsWith('accept:')), [LABELS.ACCEPT_APPROVED]);
  assert.deepStrictEqual(replies(w).map((c) => c.body.split('\n')[0]), ['Accepted. #7 is done.']);
  const d = decideds(w);
  assert.strictEqual(d.length, 1);
  assert.deepStrictEqual([d[0].station, d[0].step, d[0].decision, d[0].by], ['accept', 'ask', 'accept', 'maintainer']);
  assert.strictEqual(fs.existsSync(w.itemDir), false, 'the item folder is gone');
  assert.ok(w.lines.includes('#7  accept               accepted: the item is done'), w.lines.join('\n'));
  // a later run: no item on the machine, and nothing of Accept is done again
  const comments = w.comments.length;
  const labels = w.labels.length;
  await runWith(w, runItem, {});
  assert.strictEqual(decideds(w).length, 1);
  assert.strictEqual(w.comments.length, comments);
  assert.strictEqual(w.labels.length, labels);
});

const SUPERSEDED = 'A later /answer to this question replaced this one; this /answer was not carried out.';
const ALREADY = 'This question was already answered; this /answer was not carried out.';

test('the newest answer of a read wins at Accept: a take-out then an accept accepts, the take-out superseded', async (t) => {
  const { w } = await asked(t);
  const first = answer(w, '/answer take-out not this');
  const second = answer(w, '/answer accept');
  assert.strictEqual((await run(w)).end, 'accepted');
  const rs = replies(w);
  assert.strictEqual(rs.length, 2);
  const by = (c) => rs.find((r) => r.body.includes(`c${c.id} -->`));
  assert.ok(by(second).body.startsWith('Accepted. #7 is done.'), by(second).body);
  assert.strictEqual(by(first).body.split('\n')[0], SUPERSEDED);
});

test('a 403 on putting on accept:approved leaves no reply, no decided event and the question; the next pass carries it once', async (t) => {
  const { w } = await asked(t);
  const question = w.cp().question;
  answer(w, '/answer accept');
  const refused = { ...w.github, api: (args, call) => (args.includes('POST') && args.some((a) => /\/labels$/.test(a)) ? { stdout: '', failure: 'http', status: 403, error: 'HTTP 403' } : w.github.api(args, call)) };
  await assert.rejects(run(w, { ctx: { github: refused } }), (err) => err.name !== 'GithubError' && err.where && err.where.station === 'accept' && err.where.step === 'ask');
  assert.strictEqual(replies(w).length, 0);
  assert.strictEqual(decideds(w).length, 0);
  assert.deepStrictEqual(w.cp().question, question);
  assert.strictEqual(w.cp().lastAnswer ?? null, null);
  assert.ok(w.issues.get(7).labels.includes(LABELS.ACCEPT_PENDING));
  assert.strictEqual((await run(w)).end, 'accepted');
  assert.strictEqual(replies(w).length, 1);
  assert.strictEqual(decideds(w).length, 1);
});

test('a 403 on taking off accept:pending is a fault of the setup before the move', async (t) => {
  const { w } = await asked(t);
  answer(w, '/answer accept');
  const refused = { ...w.github, api: (args, call) => (args.includes('DELETE') && args.some((a) => /\/labels\//.test(a)) ? { stdout: '', failure: 'http', status: 403, error: 'HTTP 403' } : w.github.api(args, call)) };
  await assert.rejects(run(w, { ctx: { github: refused } }), (err) => err.where && err.where.station === 'accept' && err.where.step === 'ask');
  assert.strictEqual(replies(w).length, 0);
  assert.strictEqual(decideds(w).length, 0);
  assert.ok(w.cp().question);
});

test('a non-admin /answer accept gets one reply and is not carried out', async (t) => {
  const { w } = await asked(t);
  w.permissions.dev = 'write';
  const from = w.labels.length;
  answer(w, '/answer accept', { login: 'dev' });
  assert.deepStrictEqual(await run(w), WAITING_OUT);
  assert.deepStrictEqual(replies(w).map((c) => c.body.split('\n')[0]), ['Only an account with admin rights on this repository can answer; this /answer was not carried out.']);
  assert.deepStrictEqual(await run(w), WAITING_OUT);
  assert.strictEqual(replies(w).length, 1, 'replied once');
  assert.strictEqual(decideds(w).length, 0);
  assert.deepStrictEqual(labelWrites(w, from), []);
  assert.ok(w.cp().question);
});

test('an edited answer, an unusable one and an over-long note each get their one reply', async (t) => {
  const { w } = await asked(t);
  answer(w, '/answer accept', { createdAt: ASKED_AT, updatedAt: AFTER });
  answer(w, '/answer merge');
  const last = answer(w, `/answer change ${'x'.repeat(2001)}`);
  assert.deepStrictEqual(await run(w), WAITING_OUT);
  const takes = 'This question takes: /answer accept, /answer change <note>, /answer take-out <note>.';
  assert.deepStrictEqual(replies(w).map((c) => c.body.split('\n')[0]), [
    `An edited comment is not an answer; this /answer was not carried out. Post a new /answer comment. ${takes}`,
    `That answer cannot be used: this question does not take merge. ${takes}`,
    'Your note is 2,001 characters; a worker is handed at most 2,000. Put the detail in a comment of its own, which the worker is not handed, or on the issue\'s body, and answer again with a shorter note.',
  ]);
  assert.strictEqual(w.cp().lastAnswer, last.id, 'past the comments read');
  assert.deepStrictEqual(await run(w), WAITING_OUT);
  assert.strictEqual(replies(w).length, 3, 'each replied once');
  assert.strictEqual(decideds(w).length, 0);
});

test('AC7.1: accept:approved put on by an admin is taken as accept', async (t) => {
  const { w } = await asked(t);
  const from = w.labels.length;
  labelled(w, LABELS.ACCEPT_APPROVED);
  assert.deepStrictEqual(await run(w), { end: 'accepted', reason: 'accept', text: 'accepted: the item is done' });
  assert.deepStrictEqual(labelWrites(w, from), [['DELETE', LABELS.ACCEPT_PENDING]], 'no accept:approved put on by the engine');
  assert.deepStrictEqual(replies(w).map((c) => c.body.split('\n')[0]), ['accept:approved was put on by an account with admin rights: taken as /answer accept. #7 is done.']);
  assert.deepStrictEqual(decideds(w).map((e) => [e.station, e.step, e.decision, e.by]), [['accept', 'ask', 'accept', 'maintainer']]);
  assert.strictEqual(fs.existsSync(w.itemDir), false);
});

test('accept:approved swapped in for accept:pending by an admin is read before accept:pending would be put back', async (t) => {
  const { w } = await asked(t);
  w.issues.get(7).labels = w.issues.get(7).labels.filter((l) => l !== LABELS.ACCEPT_PENDING);
  const from = w.labels.length;
  labelled(w, LABELS.ACCEPT_APPROVED);
  assert.strictEqual((await run(w)).end, 'accepted');
  assert.ok(!labelWrites(w, from).some(([m, l]) => m === 'POST' && l === LABELS.ACCEPT_PENDING), 'accept:pending is not put back beside the verdict');
  assert.ok(!w.issues.get(7).labels.includes(LABELS.ACCEPT_PENDING));
});

test('accept:changes-requested put on by an admin ends the item as it stands', async (t) => {
  const { w } = await asked(t);
  const from = w.labels.length;
  const writes = w.writes.length;
  labelled(w, LABELS.ACCEPT_CHANGES_REQUESTED);
  assert.deepStrictEqual(await run(w), { end: 'accepted', reason: 'changes-requested', text: 'ended as it stands: accept:changes-requested' });
  assert.deepStrictEqual(decideds(w).map((e) => [e.station, e.step, e.decision, e.by]), [['accept', 'ask', 'changes-requested', 'maintainer']]);
  assert.deepStrictEqual(labelWrites(w, from), [], 'labels left as v6 set them');
  assert.deepStrictEqual(replies(w).map((c) => c.body.split('\n')[0]), ['accept:changes-requested was put on by an account with admin rights: the item ends as it stands, with the follow-up record v6 filed.']);
  assert.deepStrictEqual(w.writes.slice(writes).map((x) => `${x.method} ${x.path}`), ['POST repos/acme/widgets/issues/7/comments'], 'no reopen, nothing but the reply');
  assert.strictEqual(w.issues.get(7).state, 'CLOSED');
  assert.strictEqual(fs.existsSync(w.itemDir), false);
});

test('either label put on by an account without admin rights changes nothing', async (t) => {
  for (const name of [LABELS.ACCEPT_APPROVED, LABELS.ACCEPT_CHANGES_REQUESTED]) {
    const { w } = await asked(t);
    w.permissions.dev = 'write';
    const writes = w.writes.length;
    const events = w.events().length;
    labelled(w, name, { login: 'dev' });
    assert.deepStrictEqual(await run(w), WAITING_OUT, name);
    assert.strictEqual(w.writes.length, writes, name);
    assert.strictEqual(w.events().length, events, name);
    assert.ok(w.cp().question, name);
    assert.ok(w.issues.get(7).labels.includes(LABELS.ACCEPT_PENDING), name);
  }
});

test('the engine\'s own accept:approved and one put on before the question are not verdicts', async (t) => {
  const { w } = await asked(t);
  w.permissions['engine-bot'] = 'admin'; // the engine's own login, admin or not, never gives a verdict
  labelled(w, LABELS.ACCEPT_APPROVED, { login: 'engine-bot' });
  assert.deepStrictEqual(await run(w), WAITING_OUT);
  // left from an earlier cycle: an admin's, but put on before this question was posted
  w.events_.pop();
  labelled(w, LABELS.ACCEPT_APPROVED, { at: BEFORE });
  assert.deepStrictEqual(await run(w), WAITING_OUT);
  labelled(w, LABELS.ACCEPT_CHANGES_REQUESTED, { at: BEFORE });
  assert.deepStrictEqual(await run(w), WAITING_OUT);
  assert.strictEqual(decideds(w).length, 0);
  assert.strictEqual(replies(w).length, 0);
  // the same admin's label at the question's own time counts
  labelled(w, LABELS.ACCEPT_APPROVED, { at: ASKED_AT });
  assert.strictEqual((await run(w)).end, 'accepted');
});

test('both labels by admins: changes-requested wins', async (t) => {
  const { w } = await asked(t);
  w.permissions.other = 'admin';
  labelled(w, LABELS.ACCEPT_CHANGES_REQUESTED);
  labelled(w, LABELS.ACCEPT_APPROVED, { login: 'other' });
  assert.strictEqual((await run(w)).reason, 'changes-requested');
  assert.deepStrictEqual(decideds(w).map((e) => e.decision), ['changes-requested']);
});

test('an /answer is read before the labels', async (t) => {
  const { w } = await asked(t);
  labelled(w, LABELS.ACCEPT_CHANGES_REQUESTED);
  answer(w, '/answer accept');
  assert.strictEqual((await run(w)).reason, 'accept');
  assert.deepStrictEqual(decideds(w).map((e) => e.decision), ['accept']);
});

test('a kill after the verdict\'s move removes the folder on the next run with no second event or reply', async (t) => {
  const { w } = await asked(t);
  answer(w, '/answer accept');
  const rename = fs.renameSync;
  let kills = 0;
  t.mock.method(fs, 'renameSync', (from, to) => {
    if (from === w.itemDir && kills++ === 0) throw Object.assign(new Error('killed at the folder\'s removal'), { code: 'EKILL' });
    return rename(from, to);
  });
  await assert.rejects(run(w), /could not be moved aside/);
  assert.strictEqual(w.cp().verdict, 'accept');
  assert.strictEqual(w.cp().question, null);
  assert.strictEqual(decideds(w).length, 1);
  assert.strictEqual(replies(w).length, 1);
  const labels = w.labels.length;
  assert.deepStrictEqual(await run(w), { end: 'accepted', reason: 'accept', text: 'accepted: the item is done' });
  assert.strictEqual(fs.existsSync(w.itemDir), false);
  assert.strictEqual(decideds(w).length, 1);
  assert.strictEqual(replies(w).length, 1);
  assert.strictEqual(w.labels.length, labels);
});

test('a kill between the label writes and the reply carries the same answer once on the next pass', async (t) => {
  const { w } = await asked(t);
  answer(w, '/answer accept');
  const dying = { ...w.github, api: (args, call) => { if (args.includes('POST') && args.some((a) => /\/comments$/.test(a))) throw new Error('killed before the reply'); return w.github.api(args, call); } };
  await assert.rejects(run(w, { ctx: { github: dying } }), /killed before the reply/);
  assert.strictEqual(decideds(w).length, 0);
  assert.ok(w.cp().question);
  assert.strictEqual((await run(w)).end, 'accepted');
  assert.strictEqual(replies(w).length, 1);
  assert.strictEqual(decideds(w).length, 1);
});

test('accept closes a red take-out\'s revert pull request and deletes its branch', async (t) => {
  const { w, mergeCommit } = await asked(t);
  w.sh(w.seed, 'push', 'origin', 'trunk:refs/heads/revert/7-1');
  w.pulls.set(60, { number: 60, state: 'open', head: 'revert/7-1', base: 'trunk' });
  writeCp(w, { takeOut: { step: 'red', branch: 'revert/7-1', commit: mergeCommit, answer: 1, pr: 60 } });
  answer(w, '/answer accept');
  assert.strictEqual((await run(w)).end, 'accepted');
  assert.strictEqual(w.pulls.get(60).state, 'closed');
  assert.ok(w.writes.some((x) => x.method === 'DELETE' && x.path === 'repos/acme/widgets/git/refs/heads/revert/7-1'));
  assert.strictEqual(decideds(w).length, 1);
});

test('changes-requested closes a red take-out\'s revert pull request and deletes its branch too: nothing is left open', async (t) => {
  const { w, mergeCommit } = await asked(t);
  w.sh(w.seed, 'push', 'origin', 'trunk:refs/heads/revert/7-1');
  w.pulls.set(60, { number: 60, state: 'open', head: 'revert/7-1', base: 'trunk' });
  writeCp(w, { takeOut: { step: 'red', branch: 'revert/7-1', commit: mergeCommit, answer: 1, pr: 60 } });
  const from = w.labels.length;
  labelled(w, LABELS.ACCEPT_CHANGES_REQUESTED);
  assert.strictEqual((await run(w)).reason, 'changes-requested');
  assert.strictEqual(w.pulls.get(60).state, 'closed');
  assert.ok(w.writes.some((x) => x.method === 'DELETE' && x.path === 'repos/acme/widgets/git/refs/heads/revert/7-1'));
  assert.deepStrictEqual(labelWrites(w, from), [], 'labels left as v6 set them');
  assert.deepStrictEqual(decideds(w).map((e) => e.decision), ['changes-requested']);
});

test('verdictFromLabels: the latest labeled row per label, an admin\'s and not the engine\'s, at or after the question, on the issue now', () => {
  const admin = (a) => a.login === 'boss' || a.login === 'engine-bot';
  const row = (id, name, login, at = AFTER) => ({ id, event: 'labeled', label: name, actor: { login, type: 'User' }, createdAt: at });
  const base = { mine: (login) => login === 'engine-bot', since: ASKED_AT, admin };
  const A = LABELS.ACCEPT_APPROVED;
  const C = LABELS.ACCEPT_CHANGES_REQUESTED;
  const v = (over) => accept.verdictFromLabels({ ...base, ...over });
  assert.strictEqual(v({ events: [row(1, A, 'boss')], labels: [A] }), 'accept');
  assert.strictEqual(v({ events: [row(1, A, 'boss')], labels: [] }), null, 'taken off since');
  assert.strictEqual(v({ events: [row(1, A, 'engine-bot')], labels: [A] }), null);
  assert.strictEqual(v({ events: [row(1, A, 'dev')], labels: [A] }), null);
  assert.strictEqual(v({ events: [row(1, A, 'boss', BEFORE)], labels: [A] }), null);
  assert.strictEqual(v({ events: [row(1, A, 'boss'), row(2, A, 'dev')], labels: [A] }), null, 'the latest row is who put it on');
  assert.strictEqual(v({ events: [{ ...row(1, A, 'boss'), event: 'unlabeled' }], labels: [A] }), null);
  assert.strictEqual(v({ events: [row(1, A, 'boss'), row(2, C, 'boss')], labels: [A, C] }), 'changes-requested');
  assert.strictEqual(v({ since: null, events: [row(1, A, 'boss')], labels: [A] }), null, 'no question found: fail closed');
  assert.strictEqual(v({ events: [{ ...row(1, A, 'boss'), createdAt: null }], labels: [A] }), null);
  assert.strictEqual(v({ events: [{ ...row(1, A, 'boss'), actor: null }], labels: [A] }), null);
});

// ---- change ----

// Through runItem, as the engine runs it: runMerge hands run-item's tripBack and materialOf to Accept. A run ends where Build
// would start, once no question is left (a question kept on Build's start is a decided event still to write).
const toBuild = (s, cp) => (checkpoint.phaseOf(cp) === 'implement' && !cp.question ? { end: 'at-build' } : null);
const runOn = (w, { ctx, deps } = {}) => runWith(w, runItem, { ctx, deps: { beforeStep: toBuild, ...deps } });
const sentBacks = (w) => w.events().filter((e) => e.kind === 'sent-back');
const isClaimWrite = (x) => x.method === 'PUT' && /\/contents\/claims\/issue-7\.json/.test(x.path);
const isReopen = (x) => x.method === 'PATCH' && x.path === 'repos/acme/widgets/issues/7' && x.fields.state === 'open';
const NOT_CARRIED = 'This /answer could not be carried out:';
// The question asked, and the writes so far (the admit's claim among them) forgotten.
async function askedChange(t) {
  const got = await asked(t);
  got.w.writes.length = 0;
  return got;
}

test('AC2.1: change claims the item before it reopens the issue, then builds on item/7-2 from main with the note', async (t) => {
  const { w } = await askedChange(t);
  const from = w.labels.length;
  const c = answer(w, '/answer change handle the empty list too');
  assert.strictEqual((await runOn(w)).end, 'at-build');
  const claimAt = w.writes.findIndex(isClaimWrite);
  const reopenAt = w.writes.findIndex(isReopen);
  assert.ok(claimAt >= 0 && reopenAt > claimAt, `the claim (${claimAt}) before the reopen (${reopenAt})`);
  assert.strictEqual(w.issues.get(7).state, 'OPEN');
  const cp = w.cp();
  assert.strictEqual(cp.branch, 'item/7-2');
  assert.strictEqual(cp.base, w.sh(w.bare, 'rev-parse', 'refs/heads/trunk'), 'from main\'s head');
  assert.strictEqual(cp.commit, cp.base);
  assert.deepStrictEqual(cp.last, { station: 'build', step: 'implement', try: 0 });
  assert.strictEqual(checkpoint.readMaterial(w.itemDir).note, 'handle the empty list too');
  assert.deepStrictEqual(sentBacks(w).map((e) => [e.station, e.step, e.to, e.reason]), [['accept', 'ask', 'build', 'change']]);
  assert.deepStrictEqual(decideds(w).map((e) => [e.station, e.step, e.decision, e.by]), [['accept', 'ask', 'change', 'maintainer']]);
  assert.deepStrictEqual(replies(w).map((x) => x.body.split('\n')[0]), ['Carried out: /answer change.']);
  assert.ok(labelWrites(w, from).some(([m, l]) => m === 'DELETE' && l === LABELS.ACCEPT_PENDING));
  assert.ok(!w.issues.get(7).labels.includes(LABELS.ACCEPT_PENDING));
  assert.strictEqual(cp.mergeCommit, null);
  assert.strictEqual(cp.guardedTouched, null, 'the earlier cycle\'s guarded list does not survive the change');
  assert.strictEqual(cp.question, null);
  assert.strictEqual(cp.pr, null);
  assert.strictEqual(cp.pushed, false);
  assert.strictEqual(cp.lastAnswer, c.id);
  assert.strictEqual(cp.verdict ?? null, null);
  assert.ok(fs.existsSync(w.itemDir), 'the item goes on');
});

test('a change answer starts the trip count and the worker bound again', async (t) => {
  const { w } = await askedChange(t);
  const ended = { outcome: 'ended', reason: null, card: 'done' };
  writeCp(w, { roundTrips: 2, ends: [ended, ended, ended], restarts: { 'build.implement': 1 } });
  answer(w, '/answer change once more');
  assert.strictEqual((await runOn(w)).end, 'at-build');
  const cp = w.cp();
  assert.strictEqual(cp.roundTrips, 0);
  assert.deepStrictEqual(cp.ends, []);
  assert.deepStrictEqual(cp.restarts, {});
  assert.strictEqual(sentBacks(w).length, 1, 'no third-trip hold');
});

test('a reopen that fails after the claim releases the claim and says so once', async (t) => {
  const { w } = await askedChange(t);
  const question = w.cp().question;
  w.reopenDown = true;
  const c = answer(w, '/answer change handle the empty list too');
  assert.strictEqual((await runOn(w)).end, 'held');
  assert.ok(w.writes.some(isClaimWrite), 'claimed first');
  assert.strictEqual(JSON.parse(w.blobs.get('claims/issue-7.json').content).released, true);
  const rs = replies(w).map((x) => x.body.split('\n')[0]);
  assert.strictEqual(rs.length, 1, rs.join('\n'));
  assert.ok(rs[0].startsWith(`${NOT_CARRIED} the issue could not be opened again (`), rs[0]);
  assert.ok(rs[0].includes('The question is still open.'), rs[0]);
  assert.strictEqual(sentBacks(w).length, 0);
  assert.strictEqual(decideds(w).length, 0);
  assert.deepStrictEqual(w.cp().question, question);
  assert.strictEqual(w.cp().lastAnswer, c.id);
  assert.strictEqual(w.issues.get(7).state, 'CLOSED');
  const claims = w.writes.filter(isClaimWrite).length;
  assert.strictEqual((await runOn(w)).end, 'held');
  assert.strictEqual(w.writes.filter(isClaimWrite).length, claims, 'no second claim');
  assert.strictEqual(replies(w).length, 1, 'no second reply');
});

test('a change answer while another run claims the issue gets one reply, and the question stays', async (t) => {
  const { w } = await askedChange(t);
  const question = w.cp().question;
  const claimIssue = () => ({ ok: false, reason: 'claimed', detail: 'claimed by run elsewhere' });
  const c = answer(w, '/answer change handle the empty list too');
  assert.strictEqual((await runOn(w, { deps: { claimIssue } })).end, 'held');
  const rs = replies(w).map((x) => x.body.split('\n')[0]);
  assert.strictEqual(rs.length, 1);
  assert.ok(rs[0].startsWith(`${NOT_CARRIED} the issue is claimed by another run.`), rs[0]);
  assert.ok(!w.writes.some(isReopen));
  assert.deepStrictEqual(w.cp().question, question);
  assert.strictEqual(w.cp().lastAnswer, c.id);
  assert.strictEqual((await runOn(w, { deps: { claimIssue } })).end, 'held');
  assert.strictEqual(replies(w).length, 1, 'no second reply');
  assert.strictEqual(decideds(w).length, 0);
});

test('a claim that cannot be written is a fault of the setup at accept · ask, with no reply and the answer kept', async (t) => {
  const { w } = await askedChange(t);
  const claimIssue = () => ({ ok: false, reason: 'transport', detail: 'reading the claim failed (HTTP 502)' });
  answer(w, '/answer change handle the empty list too');
  const r = await runOn(w, { deps: { claimIssue } });
  assert.strictEqual(r.end, 'waiting', JSON.stringify(r));
  assert.strictEqual(replies(w).length, 0);
  assert.ok(!w.writes.some(isReopen));
  assert.ok(w.cp().question);
  assert.strictEqual(w.cp().lastAnswer ?? null, null);
  assert.strictEqual((await runOn(w)).end, 'at-build', 'the next run carries it');
  assert.deepStrictEqual(replies(w).map((x) => x.body.split('\n')[0]), ['Carried out: /answer change.']);
});

test('AC4.1: a change note of 2,001 characters gets one reply and nothing else; 2,000 is carried out', async (t) => {
  const { w } = await askedChange(t);
  const events = w.events().length;
  answer(w, `/answer change ${'x'.repeat(2001)}`);
  assert.strictEqual((await runOn(w)).end, 'held');
  assert.deepStrictEqual(replies(w).map((x) => x.body.split('\n')[0]), [
    'Your note is 2,001 characters; a worker is handed at most 2,000. Put the detail in a comment of its own, which the worker is not handed, or on the issue\'s body, and answer again with a shorter note.',
  ]);
  assert.ok(!w.writes.some(isClaimWrite), 'no claim');
  assert.ok(!w.writes.some(isReopen), 'no reopen');
  assert.strictEqual(w.events().length, events, 'no event');
  assert.strictEqual((await runOn(w)).end, 'held');
  assert.strictEqual(replies(w).length, 1, 'no second reply');
  answer(w, `/answer change ${'y'.repeat(2000)}`);
  assert.strictEqual((await runOn(w)).end, 'at-build');
  assert.strictEqual(checkpoint.readMaterial(w.itemDir).note.length, 2000);
  assert.deepStrictEqual(decideds(w).map((e) => e.decision), ['change']);
});

// A red take-out: its revert pull request #60 open on revert/7-1.
function redTakeOut(w, mergeCommit) {
  w.sh(w.seed, 'push', 'origin', 'trunk:refs/heads/revert/7-1');
  w.pulls.set(60, { number: 60, state: 'open', head: 'revert/7-1', base: 'trunk' });
  writeCp(w, { takeOut: { step: 'red', branch: 'revert/7-1', commit: mergeCommit, answer: 1, pr: 60 } });
}
const isRevertDelete = (x) => x.method === 'DELETE' && x.path === 'repos/acme/widgets/git/refs/heads/revert/7-1';

test('change closes a red take-out\'s revert pull request and deletes its branch once the issue is open again', async (t) => {
  const { w, mergeCommit } = await askedChange(t);
  redTakeOut(w, mergeCommit);
  answer(w, '/answer change handle the empty list too');
  assert.strictEqual((await runOn(w)).end, 'at-build');
  assert.strictEqual(w.pulls.get(60).state, 'closed');
  const gone = w.writes.findIndex(isRevertDelete);
  assert.ok(gone > w.writes.findIndex(isReopen), 'the revert branch deleted after the reopen');
  assert.strictEqual(w.remoteBranch('revert/7-1'), null);
  assert.strictEqual(w.cp().takeOut, null);
});

test('a change refused because the reopen fails leaves a red take-out\'s revert pull request open and its branch in place', async (t) => {
  const { w, mergeCommit } = await askedChange(t);
  redTakeOut(w, mergeCommit);
  w.reopenDown = true;
  answer(w, '/answer change handle the empty list too');
  assert.strictEqual((await runOn(w)).end, 'held');
  assert.ok(replies(w)[0].body.startsWith(`${NOT_CARRIED} the issue could not be opened again`));
  assert.strictEqual(w.pulls.get(60).state, 'open');
  assert.ok(!w.writes.some(isRevertDelete));
  assert.ok(w.remoteBranch('revert/7-1'));
  assert.strictEqual(w.cp().takeOut.step, 'red');
});

// Every crash point of carryChange before its moves: the claim PUT, the reopen PATCH, the accept:pending DELETE, a stop
// before the clone, the clone itself, and the reply. Each is killed once (the write done, then the throw; the clone and
// the stop before it run nothing), and a second engine over the same folder carries the answer once.
const CRASH_POINTS = [
  ['after the claim PUT', { api: isClaimWrite }],
  ['after the reopen PATCH', { api: isReopen }],
  ['after accept:pending is taken off', { api: (x) => x.method === 'DELETE' && x.path.endsWith(`/labels/${encodeURIComponent(LABELS.ACCEPT_PENDING)}`) }],
  ['at a stop before the clone', { abortAfter: isReopen }],
  ['at the clone', { clone: true }],
  ['after the reply is posted', { api: (x) => x.method === 'POST' && /\/issues\/7\/comments$/.test(x.path) && /Carried out/.test(x.fields.body || '') }],
];
for (const [name, at] of CRASH_POINTS) {
  test(`a kill ${name} carries the change once on the next run`, async (t) => {
    const { w, mergeCommit } = await askedChange(t);
    redTakeOut(w, mergeCommit);
    answer(w, '/answer change handle the empty list too');
    let kills = 0;
    const ac = new AbortController();
    const api = (args, call) => {
      const before = w.writes.length;
      const r = w.github.api(args, call);
      const wrote = w.writes.slice(before);
      if (at.abortAfter && wrote.some(at.abortAfter)) ac.abort();
      if (at.api && kills === 0 && wrote.some(at.api)) { kills++; throw new Error(`killed ${name}`); }
      return r;
    };
    const exec = (file, args, o) => {
      if (at.clone && file === 'git' && args.includes('clone') && kills === 0) { kills++; throw new Error('killed at the clone'); }
      return w.exec(file, args, o);
    };
    const first = await runWith(w, runItem, { ctx: { github: { ...w.github, api } }, deps: { beforeStep: toBuild, exec }, signal: ac.signal });
    if (at.abortAfter) assert.strictEqual(first.end, 'interrupted', JSON.stringify(first));
    else assert.strictEqual(kills, 1, 'the kill happened');
    assert.strictEqual(sentBacks(w).length, 0, 'no trip before the kill');
    assert.ok(w.cp().question, 'the question stands');
    assert.strictEqual(w.writes.filter(isClaimWrite).length, 1);
    assert.strictEqual((await runOn(w)).end, 'at-build');
    assert.strictEqual(w.writes.filter(isClaimWrite).length, 1, 'no second claim PUT');
    assert.deepStrictEqual(replies(w).map((x) => x.body.split('\n')[0]), ['Carried out: /answer change.']);
    assert.strictEqual(sentBacks(w).length, 1);
    assert.deepStrictEqual(decideds(w).map((e) => e.decision), ['change']);
    assert.strictEqual(w.cp().branch, 'item/7-2');
    assert.strictEqual(w.cp().question, null);
    assert.strictEqual(w.issues.get(7).state, 'OPEN');
    assert.strictEqual(w.pulls.get(60).state, 'closed');
    assert.strictEqual(w.remoteBranch('revert/7-1'), null);
  });
}

test('a kill between the trip back and its decided event writes decided change once', async (t) => {
  const { w } = await askedChange(t);
  answer(w, '/answer change handle the empty list too');
  let kills = 0;
  const print = (l) => { if (l.includes('change → back to build') && kills++ === 0) throw new Error('killed after the trip back'); w.lines.push(l); };
  await runOn(w, { deps: { print } });
  assert.strictEqual(kills, 1, 'the kill happened');
  assert.strictEqual(sentBacks(w).length, 1);
  assert.strictEqual(decideds(w).length, 0);
  assert.ok(w.cp().question, 'the question is kept on Build\'s start');
  assert.deepStrictEqual(w.cp().last, { station: 'build', step: 'implement', try: 0 });
  const claims = w.writes.filter(isClaimWrite).length;
  assert.strictEqual((await runOn(w)).end, 'at-build');
  assert.deepStrictEqual(decideds(w).map((e) => [e.station, e.step, e.decision]), [['accept', 'ask', 'change']]);
  assert.strictEqual(sentBacks(w).length, 1);
  assert.strictEqual(replies(w).length, 1);
  assert.strictEqual(w.writes.filter(isClaimWrite).length, claims, 'nothing carried again');
  assert.strictEqual(w.cp().question, null);
});

// ---- take-out <note> ----

// Through runItem with no gate: a take-out goes on step by step to its end in one run.
const runOut = (w, { ctx, deps, signal } = {}) => runWith(w, runItem, { ctx, deps, signal });
const REVERT_REF = 'refs/heads/revert/7-1:refs/heads/revert/7-1';
const revertPushes = (w) => w.pushes.filter((p) => p.args.includes(REVERT_REF));
const isPullOpen = (x) => x.method === 'POST' && x.path === 'repos/acme/widgets/pulls';
const isMergeCall = (x) => x.method === 'PUT' && /^repos\/acme\/widgets\/pulls\/\d+\/merge$/.test(x.path);
const isReadyOff = (x) => x.method === 'DELETE' && x.path === `repos/acme/widgets/issues/7/labels/${encodeURIComponent(LABELS.READY)}`;
const TAKEN_OUT = 'The engine has taken this item out at Accept:';
const closings = (w) => w.comments.filter((c) => c.login === 'engine-bot' && c.body.startsWith(TAKEN_OUT));
const stoppeds = (w) => w.events().filter((e) => e.kind === 'stopped');
// The question asked, and the writes and pushes so far forgotten.
async function askedTakeOut(t) {
  const got = await asked(t);
  got.w.writes.length = 0;
  got.w.pushes.length = 0;
  return got;
}
// What a take-out writes, counted across every run of it.
function takeOutCounts(w) {
  return {
    pushes: revertPushes(w).length, opens: w.writes.filter(isPullOpen).length, merges: w.writes.filter(isMergeCall).length,
    reopens: w.writes.filter(isReopen).length, readyOff: w.writes.filter(isReadyOff).length, closings: closings(w).length,
  };
}
const ONCE = { pushes: 1, opens: 1, merges: 1, reopens: 1, readyOff: 1, closings: 1 };

test('AC14: a take-out whose revert push GitHub refuses is a setup wait that ends with the suffix', async (t) => {
  const { w } = await askedTakeOut(t);
  answer(w, '/answer take-out it broke the empty list');
  const exec = (file, args, o) => (file === 'git' && args.includes('push') ? { code: 1, signal: null, stdout: '', stderr: 'remote: refused', error: 'exited with 1' } : w.exec(file, args, o));
  const r = await runOut(w, { deps: { exec } });
  assert.deepStrictEqual([r.end, r.reason], ['waiting', 'setup'], JSON.stringify(r));
  const ev = w.events().filter((e) => e.kind === 'waiting' && e.reason === 'setup').pop();
  assert.ok(ev.text.startsWith('the revert could not be pushed') && ev.text.endsWith(PUSH_REFUSED_SUFFIX), ev.text);
  const line = w.lines.find((l) => l.includes('waiting (setup): '));
  assert.ok(line && line.trimEnd().endsWith(PUSH_REFUSED_SUFFIX), w.lines.join(' | '));
});

test('AC2.1: take-out lands a revert, reopens the issue, removes ready and replies once', async (t) => {
  const { w, mergeCommit, sha7 } = await askedTakeOut(t);
  const comments = w.comments.length;
  answer(w, '/answer take-out it broke the empty list');
  const r = await runOut(w);
  const merges = w.writes.filter(isMergeCall);
  assert.strictEqual(merges.length, 1);
  const revert = merges[0].fields.sha;
  // the world's merge call does not move trunk, so the revert is checked as a commit: on main's head, undoing the merge
  assert.strictEqual(w.sh(w.bare, 'rev-parse', `${revert}^`), mergeCommit);
  assert.strictEqual(w.sh(w.bare, 'rev-parse', `${revert}^{tree}`), w.sh(w.bare, 'rev-parse', `${mergeCommit}^^{tree}`));
  assert.strictEqual(revertPushes(w).length, 1);
  const opened = w.writes.find(isPullOpen).fields;
  assert.deepStrictEqual([opened.head, opened.base, opened.title], ['revert/7-1', 'trunk', 'Revert: Do a thing (#7)']);
  assert.strictEqual(opened.body, `Takes #7 out: reverts ${sha7} of pull request #${PR}. Opened by the engine at Accept; the maintainer's reason:\n\nit broke the empty list`);
  const revertPr = [...w.pulls.values()].find((p) => p.head === 'revert/7-1');
  assert.deepStrictEqual([revertPr.state, revertPr.merged, revertPr.mergeTitle], ['closed', true, 'Revert: Do a thing (#7)']);
  assert.strictEqual(w.remoteBranch('revert/7-1'), null, 'the revert branch is deleted');
  const issue = w.issues.get(7);
  assert.strictEqual(issue.state, 'OPEN');
  assert.ok(!issue.labels.includes(LABELS.READY) && !issue.labels.includes(LABELS.ACCEPT_PENDING), issue.labels.join(', '));
  // the labels came off while the issue was still closed
  const reopenAt = w.writes.findIndex(isReopen);
  assert.ok(w.writes.findIndex(isReadyOff) < reopenAt, 'ready off before the reopen');
  const pendingOff = w.writes.findIndex((x) => x.method === 'DELETE' && x.path.endsWith(`/labels/${encodeURIComponent(LABELS.ACCEPT_PENDING)}`));
  assert.ok(pendingOff >= 0 && pendingOff < reopenAt, 'accept:pending off before the reopen');
  // the answer's one reply is the closing comment
  const said = w.comments.slice(comments).filter((x) => x.login === 'engine-bot');
  assert.deepStrictEqual(said.map((x) => x.body), [[
    `${TAKEN_OUT} pull request #${revertPr.number} reverted ${sha7} and was merged as ${revertPr.mergeCommit.slice(0, 7)}.`,
    '`ready` is removed: the item returns to Shape.',
    'If it is admitted again, it starts on a fresh branch from main.',
  ].join('\n')]);
  assert.deepStrictEqual(decideds(w).map((e) => [e.station, e.step, e.decision, e.by]), [['accept', 'ask', 'take-out', 'maintainer']]);
  assert.deepStrictEqual(stoppeds(w).map((e) => [e.station, e.step, e.reason]), [['accept', 'ask', 'take-out']]);
  assert.deepStrictEqual(r, { end: 'stopped', reason: 'take-out', text: `taken out: the revert of ${sha7} merged as ${revertPr.mergeCommit.slice(0, 7)}`, taken: true });
  assert.strictEqual(fs.existsSync(w.itemDir), false, 'the folder is gone');
});

// ---- what a hand merge leaves on main (I1) ----

// The item's pull request merged by hand with "Create a merge commit": main's head is a merge of a two-commit topic, recorded
// as the merge commit. -> the merge commit and its first parent.
function handMergeCommit(w) {
  const BOSS = { login: 'boss', type: 'User' };
  w.sh(w.seed, 'reset', '--hard', 'HEAD~1');
  const mainline = w.sh(w.seed, 'rev-parse', 'HEAD');
  w.sh(w.seed, 'checkout', '-b', 'topic');
  fs.appendFileSync(path.join(w.seed, 'src', 'a.js'), '// the change\n');
  w.sh(w.seed, 'commit', '-am', 'first half');
  fs.appendFileSync(path.join(w.seed, 'a.txt'), 'more\n');
  w.sh(w.seed, 'commit', '-am', 'second half');
  w.sh(w.seed, 'checkout', 'trunk');
  w.sh(w.seed, 'merge', '--no-ff', '-m', 'Merge pull request #50 from item/7-1', 'topic');
  w.sh(w.seed, 'push', '--force', 'origin', 'trunk');
  const mergeCommit = w.sh(w.seed, 'rev-parse', 'HEAD');
  writeCp(w, { mergeCommit, squashedByEngine: false });
  Object.assign(w.pulls.get(PR), { mergedBy: BOSS, commits: 2 });
  return { mergeCommit, mainline };
}

test('I1: a merge commit made by hand is reverted against its first parent, and the take-out lands', async (t) => {
  const { w } = await askedTakeOut(t);
  const { mergeCommit, mainline } = handMergeCommit(w);
  answer(w, '/answer take-out it broke the empty list');
  const r = await runOut(w);
  assert.strictEqual(r.end, 'stopped', JSON.stringify(r));
  const revert = w.writes.find(isMergeCall).fields.sha;
  assert.strictEqual(w.sh(w.bare, 'rev-parse', `${revert}^`), mergeCommit);
  assert.strictEqual(w.sh(w.bare, 'rev-parse', `${revert}^{tree}`), w.sh(w.bare, 'rev-parse', `${mainline}^{tree}`), 'the revert\'s tree is the first parent\'s');
  assert.deepStrictEqual(takeOutCounts(w), ONCE);
});

test('I1: a rebase merge by hand of two commits is never reverted in part: the second question, nothing pushed', async (t) => {
  const { w } = await askedTakeOut(t);
  // the planted merge commit stands for the last of the rebased commits: one parent, a pull request of two, merged by hand
  writeCp(w, { squashedByEngine: false });
  Object.assign(w.pulls.get(PR), { mergedBy: { login: 'boss', type: 'User' }, commits: 2 });
  answer(w, '/answer take-out it broke the empty list');
  w.writes.length = 0;
  const r = await runOut(w);
  assert.deepStrictEqual([r.end, r.reason], ['held', 'accept'], JSON.stringify(r));
  const [q, ...extra] = againQuestions(w);
  assert.strictEqual(extra.length, 0);
  const lines = q.body.split('\n');
  assert.strictEqual(lines[0], 'The merge of #7 cannot be taken out by the engine: the engine has no record of making this merge as one squash commit, so it cannot revert it cleanly.');
  assert.deepStrictEqual(lines.slice(1, 3), AGAIN_LINES);
  assert.deepStrictEqual(w.writes.map((x) => [x.method, x.path]), [['POST', 'repos/acme/widgets/issues/7/comments']], 'no write but the question');
  assert.strictEqual(w.pushes.length, 0, 'nothing pushed');
  assert.strictEqual(w.cp().takeOut, null);
  assert.deepStrictEqual(w.cp().question.offers, ['change', 'accept']);
  assert.strictEqual(fs.existsSync(path.join(w.itemDir, 'work')), false, 'the copy is removed');
  // a squash by hand of a pull request of one commit is the whole change: reverted
  const other = await askedTakeOut(t);
  writeCp(other.w, { squashedByEngine: false });
  Object.assign(other.w.pulls.get(PR), { mergedBy: { login: 'boss', type: 'User' }, commits: 1 });
  answer(other.w, '/answer take-out it broke the empty list');
  assert.strictEqual((await runOut(other.w)).end, 'stopped');
  // a checkpoint from before the key, and a merger GitHub does not report: fail closed
  const third = await askedTakeOut(t);
  writeCp(third.w, { squashedByEngine: undefined });
  Object.assign(third.w.pulls.get(PR), { mergedBy: null });
  answer(third.w, '/answer take-out it broke the empty list');
  assert.strictEqual((await runOut(third.w)).end, 'held');
  assert.strictEqual(third.w.pushes.length, 0);
});

test('AC3.2: a revert is merged only after its own green CI run', async (t) => {
  const { w } = await askedTakeOut(t);
  w.autoCi = false;
  answer(w, '/answer take-out it broke the empty list');
  let r = await runOut(w);
  assert.deepStrictEqual([r.end, r.reason], ['waiting', 'ci'], JSON.stringify(r));
  assert.strictEqual(w.writes.filter(isMergeCall).length, 0, 'no run: no merge');
  const { takeOut } = w.cp();
  assert.strictEqual(takeOut.step, 'opened');
  w.runs.push({ id: 8100, event: 'pull_request', status: 'in_progress', conclusion: null, headSha: takeOut.commit, workflow: 'test.yml' });
  r = await runOut(w);
  assert.deepStrictEqual([r.end, r.reason], ['waiting', 'ci'], JSON.stringify(r));
  assert.strictEqual(w.writes.filter(isMergeCall).length, 0, 'a pending run: no merge');
  w.runs.push({ id: 8101, event: 'pull_request', status: 'completed', conclusion: 'success', headSha: takeOut.commit, workflow: 'test.yml' });
  w.jobs.set(8101, [{ id: 8102, name: 'test', status: 'completed', conclusion: 'success' }]);
  r = await runOut(w);
  assert.strictEqual(r.end, 'stopped', JSON.stringify(r));
  assert.deepStrictEqual(w.writes.filter(isMergeCall).map((x) => x.fields.sha), [takeOut.commit]);
});

test('a revert workflow that starts on a push is the setup wait Merge gives, never a merge', async (t) => {
  const { w } = await askedTakeOut(t);
  w.autoCi = false;
  answer(w, '/answer take-out it broke the empty list');
  await runOut(w);
  const { takeOut } = w.cp();
  w.runs.push({ id: 8200, event: 'push', status: 'completed', conclusion: 'success', headSha: takeOut.commit, workflow: 'test.yml' });
  const r = await runOut(w);
  assert.deepStrictEqual([r.end, r.reason], ['waiting', 'setup'], JSON.stringify(r));
  assert.match(r.text, /starts on a push/);
  assert.strictEqual(w.writes.filter(isMergeCall).length, 0);
  assert.strictEqual(w.cp().takeOut.step, 'opened');
});

test('take-out resumes from each recorded step and repeats none', async (t) => {
  for (const step of ['pushing', 'opened', 'ci-green', 'merged', 'unready', 'reopened']) {
    await t.test(step, async (st) => {
      const { w } = await askedTakeOut(st);
      answer(w, '/answer take-out it broke the empty list');
      const gate = (s, cp) => (cp.takeOut && cp.takeOut.step === step ? { end: 'stopped-here' } : null);
      const first = await runOut(w, { deps: { beforeStep: gate } });
      assert.strictEqual(first.end, 'stopped-here', JSON.stringify(first));
      const { takeOut } = w.cp();
      assert.strictEqual(takeOut.step, step);
      // the commit recorded before the push is the one on revert/7-1 (until the merge deletes the branch)
      if (['pushing', 'opened', 'ci-green'].includes(step)) assert.strictEqual(w.remoteBranch('revert/7-1'), takeOut.commit);
      w.pid = 5252;
      const second = await runOut(w);
      assert.strictEqual(second.end, 'stopped', JSON.stringify(second));
      assert.deepStrictEqual(takeOutCounts(w), ONCE);
      assert.strictEqual(w.writes.find(isMergeCall).fields.sha, takeOut.commit, 'the merge is pinned to the pushed revert commit');
      assert.strictEqual(decideds(w).length, 1);
      assert.strictEqual(stoppeds(w).length, 1);
      assert.strictEqual(w.issues.get(7).state, 'OPEN');
      assert.strictEqual(fs.existsSync(w.itemDir), false);
    });
  }
});

for (const [name, isCall] of [['open', isPullOpen], ['merge', isMergeCall]]) {
  test(`a kill between the revert's ${name} call and its record opens and merges nothing twice`, async (t) => {
    const { w } = await askedTakeOut(t);
    answer(w, '/answer take-out it broke the empty list');
    let kills = 0;
    const api = (args, call) => {
      const before = w.writes.length;
      const r = w.github.api(args, call);
      if (kills === 0 && w.writes.slice(before).some(isCall)) { kills++; throw new Error(`killed after the ${name} call`); }
      return r;
    };
    await runOut(w, { ctx: { github: { ...w.github, api } } });
    assert.strictEqual(kills, 1, 'the kill happened');
    assert.notStrictEqual(w.cp().takeOut.step, name === 'open' ? 'opened' : 'merged', 'killed before the record');
    w.pid = 5252;
    assert.strictEqual((await runOut(w)).end, 'stopped');
    assert.deepStrictEqual(takeOutCounts(w), ONCE);
  });
}

test('a kill at the revert push redoes the revert and pushes once; a branch someone else moved is a fault naming its head', async (t) => {
  const { w } = await askedTakeOut(t);
  answer(w, '/answer take-out it broke the empty list');
  let kills = 0;
  const exec = (file, args, o) => {
    if (file === 'git' && args.includes(REVERT_REF) && kills === 0) { kills++; throw new Error('killed at the push'); }
    return w.exec(file, args, o);
  };
  await runOut(w, { deps: { exec } });
  assert.strictEqual(kills, 1);
  assert.strictEqual(w.cp().takeOut.step, 'pushing', 'the intent is recorded before the push');
  assert.strictEqual(w.remoteBranch('revert/7-1'), null);
  // someone else's commit on revert/7-1: never opened or merged
  w.sh(w.seed, 'push', 'origin', 'trunk:refs/heads/revert/7-1');
  const theirs = w.remoteBranch('revert/7-1');
  const r = await runOut(w);
  assert.deepStrictEqual([r.end, r.reason], ['waiting', 'setup'], JSON.stringify(r));
  assert.ok(r.text.includes(theirs.slice(0, 7)), r.text);
  assert.strictEqual(w.writes.filter(isPullOpen).length, 0);
  // the branch gone again: the revert is redone, pushed once, and the take-out goes on to its end
  w.sh(w.bare, 'update-ref', '-d', 'refs/heads/revert/7-1');
  assert.strictEqual((await runOut(w)).end, 'stopped');
  assert.deepStrictEqual(takeOutCounts(w), ONCE);
});

test('AC4.1: a take-out note of 2,001 characters gets one reply and nothing else', async (t) => {
  const { w } = await askedTakeOut(t);
  const events = w.events().length;
  const clones = w.cloneCount;
  answer(w, `/answer take-out ${'x'.repeat(2001)}`);
  assert.strictEqual((await runOut(w)).end, 'held');
  assert.deepStrictEqual(replies(w).map((x) => x.body.split('\n')[0]), [
    'Your note is 2,001 characters; a worker is handed at most 2,000. Put the detail in a comment of its own, which the worker is not handed, or on the issue\'s body, and answer again with a shorter note.',
  ]);
  assert.strictEqual(w.cloneCount, clones, 'no clone');
  assert.strictEqual(w.pushes.length, 0, 'no push');
  assert.deepStrictEqual(w.writes.map((x) => [x.method, x.path]), [['POST', 'repos/acme/widgets/issues/7/comments']], 'no write but the reply');
  assert.strictEqual(w.events().length, events, 'no event');
  assert.strictEqual(w.cp().takeOut ?? null, null);
});

// ---- a take-out that cannot land ----

const { MAX_AGE_MS } = require(path.join(LIB, 'engine', 'allowance'));
const againQuestions = (w) => w.comments.filter((c) => c.login === 'engine-bot' && c.body.includes(`${MARK} widgets#7 q2 -->`));
const AGAIN_LINES = [
  '  /answer change <note>       have a build undo it, with your note',
  '  /answer accept              leave it in',
];
// Trunk moves onto the line the merge added, after the merge: its revert no longer applies.
function trunkMovesOn(w, subject = 'Other change (#19)') {
  const file = path.join(w.seed, 'src', 'a.js');
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('// the change', '// another change'));
  w.sh(w.seed, 'commit', '-am', subject);
  w.sh(w.seed, 'push', 'origin', 'trunk');
}
const failRun = (w, takeOut, id = 8300) => {
  w.runs.push({ id, event: 'pull_request', status: 'completed', conclusion: 'failure', headSha: takeOut.commit, workflow: 'test.yml' });
  w.jobs.set(id, [{ id: id + 1, name: 'test', status: 'completed', conclusion: 'failure' }]);
};

test('AC3.1: an unclean take-out posts the second question and changes nothing else', async (t) => {
  const { w } = await askedTakeOut(t);
  trunkMovesOn(w);
  const events = helds(w).length;
  const labels = w.labels.length;
  answer(w, '/answer take-out it broke the empty list');
  w.writes.length = 0;
  const r = await runOut(w);
  assert.deepStrictEqual([r.end, r.reason], ['held', 'accept'], JSON.stringify(r));
  const [q, ...extra] = againQuestions(w);
  assert.strictEqual(extra.length, 0);
  const lines = q.body.split('\n');
  assert.strictEqual(lines[0], 'The merge of #7 can no longer be taken out cleanly: #19 changed the same lines since.');
  assert.deepStrictEqual(lines.slice(1, 3), AGAIN_LINES);
  assert.deepStrictEqual(w.writes.map((x) => [x.method, x.path]), [['POST', 'repos/acme/widgets/issues/7/comments']], 'no write but the question');
  assert.strictEqual(w.pushes.length, 0, 'no push');
  assert.strictEqual(w.labels.length, labels, 'no label write');
  assert.strictEqual(w.issues.get(7).state, 'CLOSED');
  assert.ok(w.issues.get(7).labels.includes(LABELS.ACCEPT_PENDING));
  const cp = w.cp();
  assert.deepStrictEqual(cp.question, { id: q.id, kind: 'accept', offers: ['change', 'accept'], where: { station: 'accept', step: 'ask' } });
  assert.strictEqual(cp.takeOut, null);
  assert.strictEqual(cp.asked, 2);
  assert.strictEqual(helds(w).length, events + 1);
  assert.strictEqual(fs.existsSync(path.join(w.itemDir, 'work')), false, 'the copy is removed');
  // a later pass waits: no second question, no new clone
  const clones = w.cloneCount;
  assert.strictEqual((await runOut(w)).end, 'held');
  assert.strictEqual(againQuestions(w).length, 1);
  assert.strictEqual(w.cloneCount, clones);
});

test('an unclean take-out names a conflicting commit whose subject has no (#N) by its sha7', async (t) => {
  const { w } = await askedTakeOut(t);
  trunkMovesOn(w, 'Tidy the list by hand');
  const sha7 = w.remoteBranch('trunk').slice(0, 7);
  answer(w, '/answer take-out it broke the empty list');
  const r = await runOut(w);
  assert.deepStrictEqual([r.end, r.reason], ['held', 'accept'], JSON.stringify(r));
  assert.strictEqual(againQuestions(w)[0].body.split('\n')[0], `The merge of #7 can no longer be taken out cleanly: ${sha7} changed the same lines since.`);
});

test('a take-out of a change main no longer carries asks once more with change and accept, and pushes nothing', async (t) => {
  const { w, mergeCommit } = await askedTakeOut(t);
  // GitHub's Revert button, or a later merge that undid it: main lacks the change already
  w.sh(w.seed, 'revert', '--no-edit', mergeCommit);
  w.sh(w.seed, 'push', 'origin', 'trunk');
  const c = answer(w, '/answer take-out it broke the empty list');
  w.writes.length = 0;
  const r = await runOut(w);
  assert.deepStrictEqual([r.end, r.reason], ['held', 'accept'], JSON.stringify(r));
  const [q, ...extra] = againQuestions(w);
  assert.strictEqual(extra.length, 0);
  const lines = q.body.split('\n');
  assert.strictEqual(lines[0], 'The merge of #7 cannot be taken out: main no longer carries this change, so a revert would change nothing.');
  assert.deepStrictEqual(lines.slice(1, 3), AGAIN_LINES);
  assert.deepStrictEqual(w.writes.map((x) => [x.method, x.path]), [['POST', 'repos/acme/widgets/issues/7/comments']], 'no write but the question');
  assert.strictEqual(w.pushes.length, 0, 'nothing pushed');
  const cp = w.cp();
  assert.strictEqual(cp.takeOut, null);
  assert.strictEqual(cp.lastAnswer, c.id, 'the answer is used up');
  assert.deepStrictEqual(cp.question.offers, ['change', 'accept']);
  assert.strictEqual(fs.existsSync(path.join(w.itemDir, 'work')), false, 'the copy is removed');
  // a later pass waits: the answer is not read again, no second question
  assert.strictEqual((await runOut(w)).end, 'held');
  assert.strictEqual(againQuestions(w).length, 1);
  assert.strictEqual(replies(w).length, 0, 'the second question is the answer\'s one reply');
});

test('the merges that changed the same lines are named #19, #19 and #23, #19, #23 and #31; none named is other changes on main', () => {
  const text = (merges) => accept.againText({ repoName: 'widgets', number: 7, ask: 2, why: { kind: 'unclean', merges } }).split('\n')[0];
  const tail = ' changed the same lines since.';
  const head = 'The merge of #7 can no longer be taken out cleanly: ';
  assert.strictEqual(text(['#19']), `${head}#19${tail}`);
  assert.strictEqual(text(['#19', '#23']), `${head}#19 and #23${tail}`);
  assert.strictEqual(text(['#19', '#23', '#31']), `${head}#19, #23 and #31${tail}`);
  assert.strictEqual(text([]), `${head}other changes on main${tail}`);
  assert.ok(accept.againText({ repoName: 'widgets', number: 7, ask: 2, why: { kind: 'unclean', merges: ['#19'] } }).endsWith('<!-- engine-accept widgets#7 q2 -->'));
});

test('a kill between the second question\'s post and its move posts no second question', async (t) => {
  const { w } = await askedTakeOut(t);
  trunkMovesOn(w);
  answer(w, '/answer take-out it broke the empty list');
  let kills = 0;
  const api = (args, call) => {
    const r = w.github.api(args, call);
    if (kills === 0 && againQuestions(w).length === 1) { kills++; throw new Error('killed after the post'); }
    return r;
  };
  const first = await runOut(w, { ctx: { github: { ...w.github, api } } });
  // the kill is a throw the step machine does not know: the run ends faulted, before the move
  assert.deepStrictEqual([first.end, first.reason], ['faulted', 'error'], JSON.stringify(first));
  assert.strictEqual(kills, 1);
  assert.strictEqual(againQuestions(w).length, 1);
  assert.strictEqual(w.cp().asked, 1, 'killed before the move');
  w.pid = 5252;
  assert.strictEqual((await runOut(w)).end, 'held');
  assert.strictEqual(againQuestions(w).length, 1, 'found by its marker, not posted again');
  assert.strictEqual(w.cp().question.id, againQuestions(w)[0].id);
  assert.strictEqual(helds(w).filter((e) => e.text.includes('can no longer be taken out')).length, 1);
});

test('a red revert run merges nothing, leaves the revert open and asks with change and accept', async (t) => {
  const redWorld = async (st) => {
    const got = await askedTakeOut(st);
    got.w.autoCi = false;
    answer(got.w, '/answer take-out it broke the empty list');
    assert.strictEqual((await runOut(got.w)).end, 'waiting');
    failRun(got.w, got.w.cp().takeOut);
    const r = await runOut(got.w);
    assert.deepStrictEqual([r.end, r.reason], ['held', 'accept'], JSON.stringify(r));
    return got;
  };
  const { w } = await redWorld(t);
  assert.strictEqual(w.writes.filter(isMergeCall).length, 0, 'no merge');
  const pr = [...w.pulls.values()].find((p) => p.head === 'revert/7-1');
  assert.strictEqual(pr.state, 'open');
  const [q] = againQuestions(w);
  const lines = q.body.split('\n');
  assert.strictEqual(lines[0], `The revert of #7's merge did not pass its CI run: pull request #${pr.number}, CI run 8300 did not pass. It is left open for reading.`);
  assert.deepStrictEqual(lines.slice(1, 3), AGAIN_LINES);
  assert.strictEqual(w.cp().takeOut.step, 'red');
  assert.deepStrictEqual(w.cp().question.offers, ['change', 'accept']);
  // the answer that started the take-out is not read again, and the question stands
  assert.strictEqual((await runOut(w)).end, 'held');
  assert.strictEqual(againQuestions(w).length, 1);
  assert.strictEqual(w.writes.filter(isMergeCall).length, 0);
  // accept closes the revert pull request, deletes its branch and accepts
  answer(w, '/answer accept');
  assert.strictEqual((await run(w)).end, 'accepted');
  assert.strictEqual(w.pulls.get(pr.number).state, 'closed');
  assert.ok(w.writes.some(isRevertDelete));
  assert.strictEqual(w.remoteBranch('revert/7-1'), null);
  // in another world, change builds on item/7-2
  const other = await redWorld(t);
  answer(other.w, '/answer change fix it');
  assert.strictEqual((await runOn(other.w)).end, 'at-build');
  assert.strictEqual(other.w.cp().branch, 'item/7-2');
  assert.strictEqual(other.w.cp().takeOut, null);
  assert.strictEqual([...other.w.pulls.values()].find((p) => p.head === 'revert/7-1').state, 'closed');
});

test('a revert with no CI run ten minutes after it was opened is asked about once more', async (t) => {
  const { w } = await askedTakeOut(t);
  w.autoCi = false;
  answer(w, '/answer take-out it broke the empty list');
  assert.strictEqual((await runOut(w)).end, 'waiting');
  assert.strictEqual(againQuestions(w).length, 0, 'not before ten minutes');
  w.tick(MAX_AGE_MS);
  const r = await runOut(w);
  assert.deepStrictEqual([r.end, r.reason], ['held', 'accept'], JSON.stringify(r));
  const pr = [...w.pulls.values()].find((p) => p.head === 'revert/7-1');
  assert.strictEqual(againQuestions(w)[0].body.split('\n')[0], `The revert of #7's merge started no CI run: pull request #${pr.number}, 10 minutes after it was opened. It is left open for reading.`);
  assert.strictEqual(w.writes.filter(isMergeCall).length, 0);
  assert.strictEqual(pr.state, 'open');
  assert.strictEqual(w.cp().takeOut.step, 'red');
});

// A revert pull request GitHub calls unmergeable (trunk moved onto its lines after it was opened).
async function unmergeable(t, { moves }) {
  const got = await askedTakeOut(t);
  got.w.autoCi = false;
  answer(got.w, '/answer take-out it broke the empty list');
  assert.strictEqual((await runOut(got.w)).end, 'waiting');
  if (moves) trunkMovesOn(got.w);
  const pr = [...got.w.pulls.values()].find((p) => p.head === 'revert/7-1');
  pr.mergeable = false;
  const pushes = got.w.pushes.length;
  assert.strictEqual((await runOut(got.w)).end, 'held');
  assert.strictEqual(got.w.pushes.length, pushes, 'no push');
  assert.strictEqual(got.w.writes.filter(isMergeCall).length, 0);
  assert.strictEqual(pr.state, 'open', 'the revert stays open');
  assert.strictEqual(got.w.cp().takeOut.step, 'red');
  assert.strictEqual(fs.existsSync(path.join(got.w.itemDir, 'work')), false, 'the probe copy is removed');
  return againQuestions(got.w)[0].body.split('\n');
}

test('a revert that no longer merges cleanly asks the unclean question, naming the merges since', async (t) => {
  const lines = await unmergeable(t, { moves: true });
  // the revert pull request main moved under is named and left open, as the red and no-run questions say theirs is
  assert.strictEqual(lines[0], `The merge of #7 can no longer be taken out cleanly: #19 changed the same lines since its revert, pull request #${PR + 1}, was cut. It is left open for reading.`);
  assert.deepStrictEqual(lines.slice(1, 3), AGAIN_LINES);
});

test('a clean probe asks no unclean question, clones once per main head, and a missing run still ends in the no-run question', async (t) => {
  const { w } = await askedTakeOut(t);
  w.autoCi = false;
  answer(w, '/answer take-out it broke the empty list');
  assert.strictEqual((await runOut(w)).end, 'waiting');
  const pr = [...w.pulls.values()].find((p) => p.head === 'revert/7-1');
  pr.mergeable = false; // GitHub's word is stale: a fresh revert on main applies
  const clones = w.cloneCount;
  let r = await runOut(w);
  assert.deepStrictEqual([r.end, r.reason], ['waiting', 'ci'], JSON.stringify(r));
  assert.strictEqual(againQuestions(w).length, 0, 'no question on a clean probe');
  assert.strictEqual(w.cloneCount, clones + 1, 'one probe');
  assert.strictEqual(w.cp().takeOut.step, 'opened');
  assert.strictEqual(w.cp().takeOut.probed, w.remoteBranch('trunk'), 'recorded against main\'s head');
  assert.strictEqual(fs.existsSync(path.join(w.itemDir, 'work')), false, 'the probe copy is removed');
  r = await runOut(w);
  assert.strictEqual(r.end, 'waiting');
  assert.strictEqual(w.cloneCount, clones + 1, 'no second clone while main has not moved');
  // main moves on, elsewhere: the flag still false, the probe runs once more, recorded against the new head
  fs.writeFileSync(path.join(w.seed, 'b.txt'), 'elsewhere\n');
  w.sh(w.seed, 'add', '-A');
  w.sh(w.seed, 'commit', '-m', 'Elsewhere (#20)');
  w.sh(w.seed, 'push', 'origin', 'trunk');
  assert.strictEqual((await runOut(w)).end, 'waiting');
  assert.strictEqual(w.cloneCount, clones + 2, 'one more probe once main moved');
  assert.strictEqual(w.cp().takeOut.probed, w.remoteBranch('trunk'));
  assert.strictEqual(againQuestions(w).length, 0);
  w.tick(MAX_AGE_MS);
  assert.deepStrictEqual([(await runOut(w)).end, againQuestions(w).length], ['held', 1]);
  assert.ok(againQuestions(w)[0].body.startsWith(`The revert of #7's merge started no CI run: pull request #${pr.number}, 10 minutes`));
});

test('T9: a probe that cannot run records nothing and asks nothing', async (t) => {
  const { w } = await askedTakeOut(t);
  w.autoCi = false;
  answer(w, '/answer take-out it broke the empty list');
  assert.strictEqual((await runOut(w)).end, 'waiting');
  [...w.pulls.values()].find((p) => p.head === 'revert/7-1').mergeable = false;
  writeCp(w, { branch: 'not-an-item-branch' });
  const clones = w.cloneCount;
  assert.strictEqual((await runOut(w)).end, 'waiting');
  assert.strictEqual(w.cloneCount, clones, 'no probe');
  assert.strictEqual(w.cp().takeOut.probed, undefined, 'nothing recorded as probed');
  assert.strictEqual(againQuestions(w).length, 0);
});

test('a probe that throws leaves no copy behind', async (t) => {
  const { w } = await askedTakeOut(t);
  w.autoCi = false;
  answer(w, '/answer take-out it broke the empty list');
  assert.strictEqual((await runOut(w)).end, 'waiting');
  [...w.pulls.values()].find((p) => p.head === 'revert/7-1').mergeable = false;
  const exec = (file, args, o) => {
    if (file === 'git' && args.includes('revert')) throw new Error('git-failed: the probe\'s revert died');
    return w.exec(file, args, o);
  };
  await runOut(w, { deps: { exec } }).catch(() => null);
  assert.strictEqual(fs.existsSync(path.join(w.itemDir, 'work')), false, 'the copy is gone after the throw');
  assert.strictEqual(againQuestions(w).length, 0);
});


test('M3: an older answer in the read of an unclean take-out is told a later answer replaced it, and is not carried out', async (t) => {
  const { w } = await askedTakeOut(t);
  trunkMovesOn(w);
  const older = answer(w, '/answer accept');
  answer(w, '/answer take-out it broke the empty list');
  assert.strictEqual((await runOut(w)).end, 'held');
  assert.strictEqual(againQuestions(w).length, 1);
  const rs = replies(w);
  assert.deepStrictEqual(rs.map((c) => c.body.split('\n')[0]), [SUPERSEDED]);
  assert.ok(rs[0].body.includes(`c${older.id} -->`), rs[0].body);
  assert.strictEqual(decideds(w).length, 0, 'the older accept is not carried out');
  assert.strictEqual((await runOut(w)).end, 'held');
  assert.strictEqual(replies(w).length, 1, 'replied once');
});

test('the second question does not take take-out', async (t) => {
  const { w } = await askedTakeOut(t);
  trunkMovesOn(w);
  answer(w, '/answer take-out it broke the empty list');
  await runOut(w);
  answer(w, '/answer take-out again');
  assert.strictEqual((await runOut(w)).end, 'held');
  const said = replies(w).map((c) => c.body.split('\n')[0]);
  assert.deepStrictEqual(said, ['That answer cannot be used: this question does not take take-out. This question takes: /answer change <note>, /answer accept.']);
  assert.strictEqual(w.cp().takeOut ?? null, null);
});

// ---- the pending list: nothing accepts by silence ----

test('AC5.1: an unanswered item stays accept:pending and pendingAccepts returns it with its age', async (t) => {
  const { w } = await asked(t);
  const at = helds(w)[0].at;
  w.tick(3 * 86400000);
  assert.strictEqual((await run(w)).end, 'held');
  assert.ok(w.issues.get(7).labels.includes(LABELS.ACCEPT_PENDING));
  assert.deepStrictEqual(accept.pendingAccepts({ dir: w.dir, now: () => new Date(w.now) }), [{ item: 'acme/widgets#7', since: at, ageMs: 3 * 86400000 }]);
});

test('ageText: minutes under an hour, hours under 48, then days', () => {
  const cases = [[0, '0 min'], [59 * 60000, '59 min'], [60 * 60000, '1 h'], [47 * 3600000, '47 h'], [48 * 3600000, '2 days'], [3 * 86400000, '3 days'], [-5, '0 min']];
  for (const [ms, text] of cases) assert.strictEqual(accept.ageText(ms), text, String(ms));
});

test('AC5.2: nothing accepts by silence: 400 days, a paused engine, a switched-off card', async (t) => {
  const { w } = await asked(t);
  const { run: engineRun } = require(path.join(LIB, '..', 'engine.js'));
  const { cliDeps } = require('./engine-world');
  const question = w.cp().question;
  const unchanged = () => {
    assert.strictEqual(decideds(w).length, 0, 'no decided event');
    assert.ok(!w.issues.get(7).labels.includes(LABELS.ACCEPT_APPROVED));
    assert.deepStrictEqual(w.cp().question, question);
  };
  w.tick(400 * 86400000);
  await run(w);
  unchanged();
  assert.strictEqual(await engineRun(['pause'], cliDeps(w).deps), 0);
  await engineRun(['once', '#7'], cliDeps(w).deps);
  unchanged();
  assert.strictEqual(await engineRun(['resume'], cliDeps(w).deps), 0);
  const card = w.files.get('.claude-tweaks/project-card.yml');
  card.text = card.text.replace('engine: on', 'engine: off');
  assert.ok(card.text.includes('engine: off'));
  await engineRun(['once', '#7'], cliDeps(w).deps);
  unchanged();
});

// ---- the revert pull request after its open: refused, closed or merged by someone else ----

// A take-out run up to `step` (the gate stops the run there) -> the world, the revert pull request and the take-out record.
async function takeOutAt(t, step, opts = {}) {
  const { w } = await askedTakeOut(t);
  Object.assign(w, opts);
  answer(w, '/answer take-out it broke the empty list');
  const gate = (s, cp) => (cp.takeOut && cp.takeOut.step === step ? { end: 'stopped-here' } : null);
  assert.strictEqual((await runOut(w, { deps: { beforeStep: gate } })).end, 'stopped-here');
  return { w, pr: [...w.pulls.values()].find((p) => p.head === 'revert/7-1'), takeOut: w.cp().takeOut };
}

test('M4: a merge GitHub refuses is asked about once more with GitHub\'s detail, not a setup wait every pass', async (t) => {
  const { w, pr } = await takeOutAt(t, 'ci-green');
  w.mergeRefused = 'At least 1 approving review is required';
  const r = await runOut(w);
  assert.deepStrictEqual([r.end, r.reason], ['held', 'accept'], JSON.stringify(r));
  assert.strictEqual(againQuestions(w)[0].body.split('\n')[0], `GitHub did not merge the revert of #7's merge: pull request #${pr.number}, merge: exited with 1 gh: At least 1 approving review is required (HTTP 405). It is left open for reading.`);
  assert.strictEqual(w.cp().takeOut.step, 'red');
  assert.strictEqual(pr.state, 'open');
  assert.deepStrictEqual(w.cp().question.offers, ['change', 'accept']);
  assert.strictEqual((await runOut(w)).end, 'held', 'no second merge call: the question stands');
  assert.strictEqual(w.writes.filter(isMergeCall).length, 1);
});

for (const step of ['opened', 'ci-green']) {
  test(`T8: a revert pull request closed without a merge at ${step} is asked about once more, never waited on`, async (t) => {
    const { w, pr } = await takeOutAt(t, step, { autoCi: step !== 'opened' });
    pr.state = 'closed';
    const r = await runOut(w);
    assert.deepStrictEqual([r.end, r.reason], ['held', 'accept'], JSON.stringify(r));
    assert.strictEqual(againQuestions(w)[0].body.split('\n')[0], `The revert of #7's merge was closed without a merge: pull request #${pr.number}. Nothing was taken out.`);
    assert.strictEqual(w.cp().takeOut.step, 'red');
    assert.strictEqual(w.writes.filter(isMergeCall).length, 0);
  });
}

test('T8: a revert merged by hand is recorded only at the engine\'s revert commit', async (t) => {
  const { w, pr, takeOut } = await takeOutAt(t, 'ci-green');
  Object.assign(pr, { state: 'closed', merged: true, mergedBy: { login: 'boss', type: 'User' }, mergeCommit: 'e'.repeat(40), headSha: 'f'.repeat(40) });
  const r = await runOut(w);
  assert.deepStrictEqual([r.end, r.reason], ['waiting', 'setup'], JSON.stringify(r));
  assert.ok(r.text.includes('fffffff') && r.text.includes(takeOut.commit.slice(0, 7)), r.text);
  assert.strictEqual(w.cp().takeOut.step, 'ci-green');
  pr.headSha = takeOut.commit;
  assert.strictEqual((await runOut(w)).end, 'stopped');
  assert.strictEqual(w.writes.filter(isMergeCall).length, 0, 'merged by hand: no merge call');
  assert.ok(closings(w)[0].body.includes('merged as eeeeeee'), closings(w)[0].body);
});

test('T8: a revert merged by hand while the engine waits on its CI run is read back at opened, never asked about as open', async (t) => {
  const { w, pr, takeOut } = await takeOutAt(t, 'opened', { autoCi: false });
  // merged at another head: the setup fault mergeRevert gives, no question
  Object.assign(pr, { state: 'closed', merged: true, mergedBy: { login: 'boss', type: 'User' }, mergeCommit: 'e'.repeat(40), headSha: 'f'.repeat(40) });
  w.tick(MAX_AGE_MS); // past the no-run question's ten minutes: a merged revert is still never asked about
  const r = await runOut(w);
  assert.deepStrictEqual([r.end, r.reason], ['waiting', 'setup'], JSON.stringify(r));
  assert.ok(r.text.includes('fffffff') && r.text.includes(takeOut.commit.slice(0, 7)), r.text);
  assert.strictEqual(w.cp().takeOut.step, 'opened');
  assert.strictEqual(againQuestions(w).length, 0);
  // merged at the engine's revert commit: recorded, and the take-out goes on to its end
  pr.headSha = takeOut.commit;
  assert.strictEqual((await runOut(w)).end, 'stopped');
  assert.strictEqual(againQuestions(w).length, 0, 'no red or no-run question');
  assert.strictEqual(w.writes.filter(isMergeCall).length, 0, 'merged by hand: no merge call');
  assert.ok(closings(w)[0].body.includes('merged as eeeeeee'), closings(w)[0].body);
  assert.strictEqual(w.issues.get(7).state, 'OPEN');
});

// A take-out whose revert run went red: held at `red` with its revert pull request open.
async function redRevert(t) {
  const got = await askedTakeOut(t);
  got.w.autoCi = false;
  answer(got.w, '/answer take-out it broke the empty list');
  assert.strictEqual((await runOut(got.w)).end, 'waiting');
  failRun(got.w, got.w.cp().takeOut);
  assert.strictEqual((await runOut(got.w)).end, 'held');
  assert.strictEqual(got.w.cp().takeOut.step, 'red');
  return { ...got, pr: [...got.w.pulls.values()].find((p) => p.head === 'revert/7-1'), takeOut: got.w.cp().takeOut };
}

for (const word of ['accept', 'change handle the empty list too']) {
  const name = word.split(' ')[0];
  test(`T8: a red revert merged by hand is read back before /answer ${name} is carried out, and the take-out goes on from merged`, async (t) => {
    const { w, pr } = await redRevert(t);
    w.writes.length = 0;
    Object.assign(pr, { state: 'closed', merged: true, mergedBy: { login: 'boss', type: 'User' }, mergeCommit: 'e'.repeat(40) });
    answer(w, `/answer ${word}`);
    const r = await runOut(w);
    assert.strictEqual(r.end, 'stopped', JSON.stringify(r));
    assert.deepStrictEqual(decideds(w).map((e) => e.decision), ['take-out'], `no decided ${name}`);
    assert.strictEqual(replies(w).length, 0, `no reply carrying out ${name}`);
    assert.ok(!w.writes.some(isClaimWrite), 'no claim');
    assert.ok(!w.issues.get(7).labels.includes(LABELS.ACCEPT_APPROVED));
    assert.strictEqual(w.writes.filter(isMergeCall).length, 0, 'merged by hand: no merge call');
    assert.deepStrictEqual(closings(w).map((c) => c.body.includes('merged as eeeeeee')), [true]);
    assert.deepStrictEqual(stoppeds(w).map((e) => e.reason), ['take-out']);
    assert.strictEqual(w.issues.get(7).state, 'OPEN');
    assert.ok(!w.issues.get(7).labels.includes(LABELS.READY));
    assert.strictEqual(fs.existsSync(w.itemDir), false);
  });
}

test('T8: a red revert merged by hand at another head is a fault of the setup, and the answer waiting is not carried out', async (t) => {
  const { w, pr, takeOut } = await redRevert(t);
  Object.assign(pr, { state: 'closed', merged: true, mergedBy: { login: 'boss', type: 'User' }, mergeCommit: 'e'.repeat(40), headSha: 'f'.repeat(40) });
  answer(w, '/answer accept');
  const r = await runOut(w);
  assert.deepStrictEqual([r.end, r.reason], ['waiting', 'setup'], JSON.stringify(r));
  assert.ok(r.text.includes('fffffff') && r.text.includes(takeOut.commit.slice(0, 7)), r.text);
  assert.strictEqual(w.cp().takeOut.step, 'red');
  assert.deepStrictEqual(decideds(w).map((e) => e.decision), ['take-out']);
  assert.strictEqual(replies(w).length, 0);
});

test('a revert merge whose 200 answer cannot be read is no refusal: a setup wait, then the merge is read back once', async (t) => {
  const { w } = await takeOutAt(t, 'ci-green');
  let garbled = 0;
  const api = (args, call) => {
    const r = w.github.api(args, call);
    if (garbled === 0 && args.includes('PUT') && args.some((a) => /\/pulls\/\d+\/merge$/.test(a))) { garbled++; return { stdout: '<html>', failure: null, status: null }; }
    return r;
  };
  const r = await runOut(w, { ctx: { github: { ...w.github, api } } });
  assert.deepStrictEqual([r.end, r.reason], ['waiting', 'setup'], JSON.stringify(r));
  assert.strictEqual(w.cp().takeOut.step, 'ci-green');
  assert.strictEqual(againQuestions(w).length, 0, 'no refused question');
  assert.strictEqual((await runOut(w)).end, 'stopped');
  assert.strictEqual(w.writes.filter(isMergeCall).length, 1, 'merged once: the next pass reads it back');
  assert.deepStrictEqual(takeOutCounts(w), ONCE);
});

test('M5: after a change, a cycle whose question is not posted yet counts from the checkpoint, not the earlier cycle\'s question', async (t) => {
  const { w } = await asked(t);
  const first = helds(w)[0].at;
  w.tick(86400000);
  const decidedAt = new Date(w.now).toISOString();
  fs.appendFileSync(path.join(w.dir, 'events.jsonl'), `${JSON.stringify({ v: 2, key: 'decided000000001', at: decidedAt, repo: 'acme/widgets', item: 7, order: null, account: 'primary', kind: 'decided', station: 'accept', step: 'ask', decision: 'change', by: 'maintainer' })}\n`);
  w.tick(3600000);
  const cpAt = new Date(w.now).toISOString();
  writeCp(w, { question: null, at: cpAt }); // Merge done again, the new question not posted yet
  w.tick(60000);
  const [p] = accept.pendingAccepts({ dir: w.dir, now: () => new Date(w.now) });
  assert.notStrictEqual(p.since, first);
  assert.deepStrictEqual(p, { item: 'acme/widgets#7', since: cpAt, ageMs: 60000 });
});

test('T10: pendingAccepts takes the checkpoints and events a caller read; a garbled time gives no age, never NaN', () => {
  const last = { station: 'merge', step: 'clean-up', try: 1 };
  const now = () => new Date('2026-12-01T12:00:00.000Z');
  const held = { kind: 'held', station: 'accept', step: 'ask', repo: 'acme/widgets', item: 7, at: '2026-12-01T11:00:00.000Z' };
  // dir names nowhere: everything comes from the inputs
  const dir = path.join(os.tmpdir(), 'no-such-engine-folder-6387');
  assert.deepStrictEqual(accept.pendingAccepts({ dir, now, checkpoints: [{ item: 'acme/widgets#7', last, at: '2026-12-01T10:00:00.000Z' }], events: [held] }),
    [{ item: 'acme/widgets#7', since: held.at, ageMs: 3600000 }]);
  assert.deepStrictEqual(accept.pendingAccepts({ dir, now, checkpoints: [{ item: 'acme/widgets#7', last, at: '2026-12-01T10:00:00.000Z' }], events: [{ ...held, at: 'garbled' }] }),
    [{ item: 'acme/widgets#7', since: '2026-12-01T10:00:00.000Z', ageMs: 7200000 }]);
  assert.deepStrictEqual(accept.pendingAccepts({ dir, now, checkpoints: [{ item: 'acme/widgets#7', last, at: 'garbled' }], events: [] }),
    [{ item: 'acme/widgets#7', since: 'garbled', ageMs: null }]);
});

// ---- a change answer the engine cannot build ----

test('T7: a change answer with the grant taken off gets one reply and no claim; the question stays', async (t) => {
  const { w } = await askedChange(t);
  const question = w.cp().question;
  w.issues.get(7).labels = w.issues.get(7).labels.filter((l) => l !== LABELS.AUTO_BUILD);
  const c = answer(w, '/answer change handle the empty list too');
  assert.strictEqual((await runOn(w)).end, 'held');
  assert.deepStrictEqual(replies(w).map((x) => x.body.split('\n')[0]), [`${NOT_CARRIED} the issue has no ${LABELS.AUTO_BUILD} grant, so the engine does not build it again. The question is still open. This question takes: /answer accept, /answer change <note>, /answer take-out <note>.`]);
  assert.ok(!w.writes.some(isClaimWrite), 'no claim');
  assert.ok(!w.writes.some(isReopen), 'no reopen');
  assert.deepStrictEqual(w.cp().question, question);
  assert.strictEqual(w.cp().lastAnswer, c.id);
  assert.strictEqual(stoppeds(w).length, 0, 'no grant-removed end');
  assert.strictEqual((await runOn(w)).end, 'held');
  assert.strictEqual(replies(w).length, 1, 'no second reply');
});

test('AC7.1 AC7.2: an accept then a change of one read: the change is carried out, the accept superseded', async (t) => {
  const { w } = await askedChange(t);
  const first = answer(w, '/answer accept');
  answer(w, '/answer change handle the empty list too');
  assert.strictEqual((await runOn(w)).end, 'at-build');
  assert.deepStrictEqual(decideds(w).map((e) => [e.station, e.step, e.decision, e.by]), [['accept', 'ask', 'change', 'maintainer']]);
  const rs = replies(w);
  assert.deepStrictEqual(rs.map((x) => x.body.split('\n')[0]), ['Carried out: /answer change.', SUPERSEDED]);
  assert.ok(rs[1].body.includes(`c${first.id} -->`), rs[1].body);
  assert.ok(!w.issues.get(7).labels.includes(LABELS.ACCEPT_APPROVED), 'accept:approved is not put on');
});

test('a change refused at Accept (no auto:build grant) still tells the older accept it was replaced', async (t) => {
  const { w } = await askedChange(t);
  w.issues.get(7).labels = w.issues.get(7).labels.filter((l) => l !== LABELS.AUTO_BUILD);
  const first = answer(w, '/answer accept');
  answer(w, '/answer change handle it');
  assert.strictEqual((await runOn(w)).end, 'held');
  const rs = replies(w);
  assert.strictEqual(rs.length, 2);
  assert.ok(rs.some((x) => x.body.startsWith(`${NOT_CARRIED} the issue has no ${LABELS.AUTO_BUILD} grant`)), rs.map((x) => x.body).join('\n'));
  const old = rs.find((x) => x.body.includes(`c${first.id} -->`));
  assert.strictEqual(old.body.split('\n')[0], SUPERSEDED);
  assert.ok(w.cp().question, 'the question stays');
  assert.strictEqual(decideds(w).length, 0);
});

test('T7: a change answer on a checkpoint whose branch names no run is a fault of the setup before any write', async (t) => {
  const { w } = await askedChange(t);
  writeCp(w, { branch: 'not-an-item-branch' });
  answer(w, '/answer change handle the empty list too');
  const r = await runOn(w);
  assert.deepStrictEqual([r.end, r.reason], ['waiting', 'setup'], JSON.stringify(r));
  assert.match(r.text, /names no run/);
  assert.ok(!w.writes.some(isClaimWrite), 'no claim');
  assert.strictEqual(replies(w).length, 0);
});

// ---- crash points of a verdict and of a take-out's last steps ----

// A GitHub whose api throws once, right after the first write `when` matches has gone through: a kill there.
function killedAfter(w, when) {
  const state = { kills: 0 };
  const api = (args, call) => {
    const before = w.writes.length;
    const r = w.github.api(args, call);
    if (state.kills === 0 && w.writes.slice(before).some(when)) { state.kills++; throw new Error('killed here'); }
    return r;
  };
  return { github: { ...w.github, api }, state };
}
const isLabelWrite = (method, label) => (x) => x.method === method && (method === 'POST' ? x.fields['labels[]'] === label : x.path.endsWith(`/labels/${encodeURIComponent(label)}`));
const isReplyPost = (text) => (x) => x.method === 'POST' && /\/issues\/7\/comments$/.test(x.path) && String(x.fields.body || '').startsWith(text);

test('an accept then a take-out whose revert is clean: the accept is superseded once the revert is cut', async (t) => {
  const { w } = await askedTakeOut(t);
  const accepted = answer(w, '/answer accept');
  const takeOut = answer(w, '/answer take-out it broke the empty list');
  const gate = (step) => (s, cp) => (cp.takeOut && cp.takeOut.step === step ? { end: 'stopped-here' } : null);
  const onAccept = () => replies(w).filter((x) => x.body.includes(`c${accepted.id} -->`));
  assert.strictEqual((await runOut(w, { deps: { beforeStep: gate('pushing') } })).end, 'stopped-here');
  assert.deepStrictEqual(onAccept().map((x) => x.body.split('\n')[0]), [SUPERSEDED]);
  assert.strictEqual((await runOut(w, { deps: { beforeStep: gate('opened') } })).end, 'stopped-here');
  assert.strictEqual(onAccept().length, 1, 'still one reply on the accept');
  assert.strictEqual(w.cp().lastAnswer, takeOut.id);
});

test('ruling: a kill after a refused change\'s reply, then a newer accept: the refusal is not an interrupted carry', async (t) => {
  const { w } = await askedChange(t);
  w.issues.get(7).labels = w.issues.get(7).labels.filter((l) => l !== LABELS.AUTO_BUILD);
  const before = w.cp();
  const change = answer(w, '/answer change handle it');
  assert.strictEqual((await runOn(w)).end, 'held');
  assert.strictEqual(replies(w).length, 1);
  // a kill between the refusal's reply and the move that records it: the checkpoint is as it was before the pass
  writeCp(w, { lastAnswer: before.lastAnswer ?? null });
  const accept = answer(w, '/answer accept');
  assert.strictEqual((await run(w)).end, 'accepted');
  const by = (c) => replies(w).filter((x) => x.body.includes(`c${c.id} -->`));
  assert.ok(by(change)[0].body.startsWith(NOT_CARRIED), by(change)[0].body);
  assert.strictEqual(by(accept).length, 1);
  assert.ok(by(accept)[0].body.startsWith('Accepted. #7 is done.'), by(accept)[0].body);
  assert.ok(!replies(w).some((x) => x.body.startsWith(ALREADY)), 'no already-answered reply');
});

test('ruling: an interrupted change refused on its re-run (auto:build taken off) leaves the newer accept unreplied, and it is carried out next', async (t) => {
  const { w } = await askedChange(t);
  const change = answer(w, '/answer change handle it');
  // a kill after the change's carried reply, before its move
  const k = killedAfter(w, isReplyPost('Carried out: /answer change.'));
  await runOn(w, { ctx: { github: k.github } }).catch(() => null);
  assert.strictEqual(k.state.kills, 1, 'the kill happened');
  assert.deepStrictEqual([decideds(w).length, sentBacks(w).length], [0, 0], 'killed before the move');
  w.issues.get(7).labels = w.issues.get(7).labels.filter((l) => l !== LABELS.AUTO_BUILD);
  const accept = answer(w, '/answer accept');
  assert.strictEqual((await runOut(w)).end, 'accepted');
  const by = (c) => replies(w).filter((x) => x.body.includes(`c${c.id} -->`)).map((x) => x.body.split('\n')[0]);
  assert.deepStrictEqual(by(accept), ['Accepted. #7 is done.']);
  assert.deepStrictEqual(by(change), ['Carried out: /answer change.']);
});

test('the interrupted carry wins at Accept: a kill after the accepted reply, then a newer change: the accept is carried out again', async (t) => {
  const { w } = await asked(t);
  const first = answer(w, '/answer accept');
  const k = killedAfter(w, isReplyPost('Accepted.'));
  await run(w, { ctx: { github: k.github } }).catch(() => null);
  assert.strictEqual(k.state.kills, 1, 'the kill happened');
  assert.strictEqual(decideds(w).length, 0, 'killed before the move');
  const newer = answer(w, '/answer change handle the empty list too');
  assert.strictEqual((await run(w)).end, 'accepted');
  const by = (c) => replies(w).filter((x) => x.body.includes(`c${c.id} -->`));
  assert.strictEqual(by(first).length, 1);
  assert.strictEqual(by(newer).length, 1);
  assert.strictEqual(by(newer)[0].body.split('\n')[0], ALREADY);
});

for (const [name, when, act] of [
  ['between putting on accept:approved and taking off accept:pending', isLabelWrite('POST', LABELS.ACCEPT_APPROVED), (w) => answer(w, '/answer accept')],
  ['between the reply and the move', isReplyPost('Accepted.'), (w) => answer(w, '/answer accept')],
  ['between the changes-requested reply and its move', isReplyPost(`${LABELS.ACCEPT_CHANGES_REQUESTED} was put on`), (w) => labelled(w, LABELS.ACCEPT_CHANGES_REQUESTED)],
]) {
  test(`T6: a kill ${name} carries the verdict once on the next pass`, async (t) => {
    const { w } = await asked(t);
    act(w);
    const k = killedAfter(w, when);
    await run(w, { ctx: { github: k.github } }).catch(() => null);
    assert.strictEqual(k.state.kills, 1, 'the kill happened');
    assert.strictEqual(decideds(w).length, 0, 'killed before the move');
    assert.ok(w.cp().question);
    assert.strictEqual((await run(w)).end, 'accepted');
    assert.strictEqual(decideds(w).length, 1);
    assert.strictEqual(replies(w).length, 1, 'one reply');
    assert.strictEqual(fs.existsSync(w.itemDir), false);
    if (name.includes('approved')) assert.deepStrictEqual(w.issues.get(7).labels.filter((l) => l.startsWith('accept:')), [LABELS.ACCEPT_APPROVED]);
  });
}

test('T6: after a 403 on taking off accept:pending, the healthy next pass carries the answer once', async (t) => {
  const { w } = await asked(t);
  answer(w, '/answer accept');
  const refused = { ...w.github, api: (args, call) => (args.includes('DELETE') && args.some((a) => /\/labels\//.test(a)) ? { stdout: '', failure: 'http', status: 403, error: 'HTTP 403' } : w.github.api(args, call)) };
  await assert.rejects(run(w, { ctx: { github: refused } }), (err) => err.where && err.where.station === 'accept');
  assert.deepStrictEqual(await run(w), { end: 'accepted', reason: 'accept', text: 'accepted: the item is done' });
  assert.deepStrictEqual(w.issues.get(7).labels.filter((l) => l.startsWith('accept:')), [LABELS.ACCEPT_APPROVED]);
  assert.strictEqual(replies(w).length, 1);
  assert.strictEqual(decideds(w).length, 1);
});

test('T6: a resume with the red take-out\'s revert pull request already closed and its branch gone accepts once', async (t) => {
  const { w, mergeCommit } = await asked(t);
  w.pulls.set(60, { number: 60, state: 'closed', head: 'revert/7-1', base: 'trunk' });
  writeCp(w, { takeOut: { step: 'red', branch: 'revert/7-1', commit: mergeCommit, answer: 1, pr: 60 } });
  answer(w, '/answer accept');
  assert.strictEqual((await run(w)).end, 'accepted');
  assert.strictEqual(w.pullPatches.filter((p) => p.number === 60).length, 0, 'a closed pull request is not closed again');
  assert.strictEqual(decideds(w).length, 1);
  assert.strictEqual(replies(w).length, 1);
});

for (const [name, when] of [
  ['between taking off accept:pending and recording unready', isLabelWrite('DELETE', LABELS.ACCEPT_PENDING)],
  ['between the reopen and recording reopened', isReopen],
]) {
  test(`T8: a take-out killed ${name} ends once, with the issue open and the labels off`, async (t) => {
    const { w } = await askedTakeOut(t);
    answer(w, '/answer take-out it broke the empty list');
    const k = killedAfter(w, when);
    await runOut(w, { ctx: { github: k.github } }).catch(() => null);
    assert.strictEqual(k.state.kills, 1, 'the kill happened');
    assert.strictEqual(stoppeds(w).length, 0, 'not ended before the kill');
    w.pid = 5252;
    assert.strictEqual((await runOut(w)).end, 'stopped');
    const issue = w.issues.get(7);
    assert.strictEqual(issue.state, 'OPEN');
    assert.ok(!issue.labels.includes(LABELS.READY) && !issue.labels.includes(LABELS.ACCEPT_PENDING), issue.labels.join(', '));
    assert.deepStrictEqual([stoppeds(w).length, closings(w).length, decideds(w).length], [1, 1, 1]);
    assert.strictEqual(w.writes.filter(isMergeCall).length, 1, 'merged once');
    assert.strictEqual(fs.existsSync(w.itemDir), false);
  });
}

// ---- targeted fix: a rate limit is no refusal (N1); who squashed is what land recorded (N2) ----

for (const [status, error] of [[429, 'HTTP 429 API rate limit exceeded'], [403, 'HTTP 403 API rate limit exceeded for installation'], [401, 'HTTP 401 Bad credentials']]) {
  test(`N1: a ${status} on the revert's merge is a setup wait at its step, retried next pass, never the second question`, async (t) => {
    const { w } = await takeOutAt(t, 'ci-green');
    let refused = 0;
    const api = (args, call) => {
      if (refused === 0 && args.includes('PUT') && args.some((a) => /\/pulls\/\d+\/merge$/.test(a))) { refused++; return { stdout: null, failure: 'http', status, error }; }
      return w.github.api(args, call);
    };
    const r = await runOut(w, { ctx: { github: { ...w.github, api } } });
    assert.deepStrictEqual([r.end, r.reason], ['waiting', 'setup'], JSON.stringify(r));
    assert.strictEqual(w.cp().takeOut.step, 'ci-green');
    assert.strictEqual(againQuestions(w).length, 0, 'no second question');
    assert.strictEqual((await runOut(w)).end, 'stopped', 'the next pass merges it');
  });
}

test('N1: a genuine refusal (422, not mergeable) still asks once more', async (t) => {
  const { w } = await takeOutAt(t, 'ci-green');
  const api = (args, call) => (args.includes('PUT') && args.some((a) => /\/pulls\/\d+\/merge$/.test(a)) ? { stdout: null, failure: 'http', status: 422, error: 'HTTP 422 Base branch was modified' } : w.github.api(args, call));
  const r = await runOut(w, { ctx: { github: { ...w.github, api } } });
  assert.deepStrictEqual([r.end, r.reason], ['held', 'accept'], JSON.stringify(r));
  assert.strictEqual(w.cp().takeOut.step, 'red');
});

test('N2: land records that the engine made the squash; a change clears it', async (t) => {
  const { w } = await asked(t);
  assert.strictEqual(w.cp().squashedByEngine, true);
  answer(w, '/answer change once more');
  assert.strictEqual((await runOn(w)).end, 'at-build');
  assert.strictEqual(w.cp().squashedByEngine, null);
});

test('N2: a checkpoint recording a hand merge fails closed even when GitHub names the engine\'s own login as the merger', async (t) => {
  const { w } = await askedTakeOut(t);
  writeCp(w, { squashedByEngine: false });
  Object.assign(w.pulls.get(PR), { mergedBy: { login: 'engine-bot', type: 'Bot' }, commits: 2 });
  answer(w, '/answer take-out it broke the empty list');
  const r = await runOut(w);
  assert.deepStrictEqual([r.end, r.reason], ['held', 'accept'], JSON.stringify(r));
  assert.ok(againQuestions(w)[0].body.startsWith('The merge of #7 cannot be taken out by the engine: the engine has no record of making this merge'));
  assert.strictEqual(w.pushes.length, 0);
  // a checkpoint written before the key falls back to GitHub's merger: the engine's own login reverts
  const old = await askedTakeOut(t);
  writeCp(old.w, { squashedByEngine: undefined });
  Object.assign(old.w.pulls.get(PR), { commits: 2 });
  answer(old.w, '/answer take-out it broke the empty list');
  assert.strictEqual((await runOut(old.w)).end, 'stopped');
});
