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
const { makeState } = require(path.join(LIB, 'engine', 'item-state'));
const accept = require(path.join(LIB, 'engine', 'accept'));
const workspace = require(path.join(LIB, 'engine', 'workspace'));
const { LABELS } = require(path.join(LIB, 'issues', 'record-vocabulary'));
const { runWith, cardText } = require('./engine-world');

const { accepted, untilOf, watchCp, turned, PR, MARK, helds, decideds, replies, SUPERSEDED, isClaimWrite, isReopen, isRevertDelete, runOn, toBuild, runOut, isMergeCall, closings, stoppeds, askedTakeOut, againQuestions, takeOutAt, writeCp, run, answer, toAccept, asked } = require('./accept-fixture');
const questions = (w) => w.comments.filter((c) => c.body.includes(MARK));
// what a pass that ends with the item accepted returns
const ACCEPTED_END = Object.freeze({ end: 'accepted', reason: 'accept', text: 'accepted: the item is done' });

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
  assert.deepStrictEqual(r, ACCEPTED_END);
  assert.deepStrictEqual(labelWrites(w, from), [['POST', LABELS.ACCEPT_APPROVED], ['DELETE', LABELS.ACCEPT_PENDING]]);
  assert.deepStrictEqual(w.issues.get(7).labels.filter((l) => l.startsWith('accept:')), [LABELS.ACCEPT_APPROVED]);
  assert.deepStrictEqual(replies(w).map((c) => c.body.split('\n')[0]), ['Accepted. #7 is done.']);
  const d = decideds(w);
  assert.strictEqual(d.length, 1);
  assert.deepStrictEqual([d[0].station, d[0].step, d[0].decision, d[0].by], ['accept', 'ask', 'accept', 'maintainer']);
  assert.strictEqual(fs.existsSync(w.workDir), false, 'the working copy is gone');
  assert.ok(fs.existsSync(path.join(w.itemDir, 'checkpoint.json')), 'the checkpoint stays for the window');
  assert.ok(w.lines.includes('#7  accept               accepted: the item is done'), w.lines.join('\n'));
  // a later run: the checkpoint stays for the window, and nothing of Accept is done again
  const comments = w.comments.length;
  const labels = w.labels.length;
  await runWith(w, runItem, {});
  assert.strictEqual(decideds(w).length, 1);
  assert.strictEqual(w.comments.length, comments);
  assert.strictEqual(w.labels.length, labels);
});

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
  assert.deepStrictEqual(await run(w), ACCEPTED_END);
  assert.deepStrictEqual(labelWrites(w, from), [['DELETE', LABELS.ACCEPT_PENDING]], 'no accept:approved put on by the engine');
  assert.deepStrictEqual(replies(w).map((c) => c.body.split('\n')[0]), ['accept:approved was put on by an account with admin rights: taken as /answer accept. #7 is done.']);
  assert.deepStrictEqual(decideds(w).map((e) => [e.station, e.step, e.decision, e.by]), [['accept', 'ask', 'accept', 'maintainer']]);
  assert.strictEqual(fs.existsSync(w.workDir), false);
  assert.ok(fs.existsSync(path.join(w.itemDir, 'checkpoint.json')));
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

const DAY = 24 * 60 * 60 * 1000;
const windowOf = (w) => ({ until: new Date(w.now + 7 * DAY).toISOString() });
const withSpy = (t, fn) => t.mock.method(workspace, 'removeCopy', fn);

test('AC5.1: /answer accept writes verdict accept and the window, seven days from now, offering Change and Take out', async (t) => {
  const { w } = await asked(t);
  answer(w, '/answer accept');
  await run(w);
  const cp = w.cp();
  assert.strictEqual(cp.verdict, 'accept');
  assert.deepStrictEqual(cp.afterAccept, { until: windowOf(w).until, offers: ['change', 'take-out'] });
  assert.strictEqual(cp.question, null);
});

test('AC5.2: an item changed once offers only Take out in the window', async (t) => {
  const { w } = await asked(t);
  writeCp(w, { changedAfterMerge: 1 });
  answer(w, '/answer accept');
  await run(w);
  assert.deepStrictEqual(w.cp().afterAccept.offers, ['take-out']);
});

test('AC14.3: at changedAfterMerge 2 an accept opens a window offering only Take out', async (t) => {
  const { w } = await asked(t);
  writeCp(w, { changedAfterMerge: 2 });
  answer(w, '/answer accept');
  await run(w);
  assert.deepStrictEqual(w.cp().afterAccept.offers, ['take-out']);
});

test('AC5.3: the decided event carries openUntil and openTo equal to the window', async (t) => {
  const { w } = await asked(t);
  answer(w, '/answer accept');
  await run(w);
  const [d] = decideds(w);
  assert.strictEqual(d.openUntil, w.cp().afterAccept.until);
  assert.deepStrictEqual(d.openTo, w.cp().afterAccept.offers);
});

test('AC5.4: the working copy is gone, the checkpoint stays, the reply is the accepted line and the turn ends accepted', async (t) => {
  const { w } = await asked(t);
  fs.mkdirSync(w.workDir, { recursive: true });
  answer(w, '/answer accept');
  const r = await run(w);
  assert.strictEqual(fs.existsSync(w.workDir), false);
  assert.ok(fs.existsSync(path.join(w.itemDir, 'checkpoint.json')));
  assert.deepStrictEqual(r, ACCEPTED_END);
  assert.deepStrictEqual(replies(w).map((c) => c.body.split('\n')[0]), ['Accepted. #7 is done.']);
});

test('AC17.2: the window is recorded before the working copy is removed', async (t) => {
  const { w } = await asked(t);
  answer(w, '/answer accept');
  const seen = [];
  const real = workspace.removeCopy;
  withSpy(t, (dir) => { seen.push(w.cp()); return real(dir); });
  await run(w);
  assert.strictEqual(seen.length, 1);
  assert.strictEqual(seen[0].verdict, 'accept');
  assert.ok(seen[0].afterAccept && seen[0].afterAccept.offers.length > 0);
});

test('AC17.3: a kill at the working copy\'s removal leaves the window open and the folder; the next pass removes it with no second event or reply', async (t) => {
  const { w } = await asked(t);
  fs.mkdirSync(w.workDir, { recursive: true });
  answer(w, '/answer accept');
  const rename = fs.renameSync;
  let kills = 0;
  t.mock.method(fs, 'renameSync', (from, to) => {
    if (from === w.workDir && kills++ === 0) throw Object.assign(new Error('killed at the working copy\'s removal'), { code: 'EKILL' });
    return rename(from, to);
  });
  await assert.rejects(run(w), /could not be moved aside/);
  assert.strictEqual(w.cp().verdict, 'accept');
  assert.ok(w.cp().afterAccept);
  assert.ok(fs.existsSync(w.workDir));
  assert.strictEqual(decideds(w).length, 1);
  assert.strictEqual(replies(w).length, 1);
  assert.deepStrictEqual(await run(w), ACCEPTED_END);
  assert.strictEqual(fs.existsSync(w.workDir), false);
  assert.strictEqual(decideds(w).length, 1);
  assert.strictEqual(replies(w).length, 1);
});

test('AC17.5: a kill before the move posts no second reply on the next pass and carries the same accept once', async (t) => {
  const { w } = await asked(t);
  answer(w, '/answer accept');
  const kill = t.mock.method(checkpoint, 'move', () => { throw new Error('killed before the move'); }, { times: 1 });
  await assert.rejects(run(w), /killed before the move/);
  kill.mock.restore();
  assert.strictEqual(w.cp().verdict, undefined);
  assert.strictEqual(replies(w).length, 1);
  assert.strictEqual((await run(w)).end, 'accepted');
  assert.strictEqual(replies(w).length, 1);
  assert.strictEqual(decideds(w).length, 1);
  assert.strictEqual(w.cp().verdict, 'accept');
});

test('AC11.1: a checkpoint with verdict accept and no window has its folder removed on the next pass with no event and no reply', async (t) => {
  const { w } = await asked(t);
  writeCp(w, { verdict: 'accept', question: null });
  assert.deepStrictEqual(await run(w), ACCEPTED_END);
  assert.strictEqual(fs.existsSync(w.itemDir), false);
  assert.strictEqual(decideds(w).length, 0);
  assert.strictEqual(replies(w).length, 0);
});

test('AC11.2: a changes-requested verdict by label removes the folder in the same turn', async (t) => {
  const { w } = await asked(t);
  labelled(w, LABELS.ACCEPT_CHANGES_REQUESTED);
  const r = await run(w);
  assert.strictEqual(r.reason, 'changes-requested');
  assert.strictEqual(fs.existsSync(w.itemDir), false);
});

test('a label-carried accept moves lastAnswer past the newest comment of the read, so a window pass reads nothing from before it', async (t) => {
  const { w } = await toAccept(t);
  const older = answer(w, '/answer frobnicate'); // an answer from before the question: a pass reading from 0 would reply to it
  await run(w);
  const q = w.cp().question.id;
  assert.ok(older.id < q);
  const skipped = answer(w, 'a comment between');
  labelled(w, LABELS.ACCEPT_APPROVED);
  const newest = Math.max(...w.comments.map((c) => c.id));
  assert.ok(skipped.id > q);
  assert.strictEqual((await run(w)).reason, 'accept');
  assert.strictEqual(w.cp().lastAnswer, newest);
  const before = { replies: replies(w).length, cp: w.cp() };
  assert.strictEqual((await run(w)).end, 'accepted');
  assert.strictEqual(replies(w).length, before.replies);
  assert.deepStrictEqual(w.cp(), before.cp);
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

const sentBacks = (w) => w.events().filter((e) => e.kind === 'sent-back');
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
  const refusalOf = (c) => replies(w).filter((x) => x.body.includes(`c${c.id}-refused -->`)).map((x) => x.body.split('\n')[0]);
  assert.deepStrictEqual(by(accept), ['Accepted. #7 is done.']);
  assert.deepStrictEqual(by(change), ['Carried out: /answer change.']);
  // the re-run was refused, and its refusal is posted beside the carried reply rather than swallowed by its marker
  assert.strictEqual(refusalOf(change).length, 1, JSON.stringify(replies(w).map((x) => x.body)));
  assert.ok(refusalOf(change)[0].startsWith(NOT_CARRIED), refusalOf(change)[0]);
  assert.deepStrictEqual(decideds(w).filter((e) => e.decision === 'change'), [], 'the change was never carried out');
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
    // an accept keeps the checkpoint for its window; a changes-requested verdict ends the item and removes the folder
    assert.strictEqual(fs.existsSync(w.itemDir), name.includes('changes-requested') ? false : true);
    if (name.includes('approved')) assert.deepStrictEqual(w.issues.get(7).labels.filter((l) => l.startsWith('accept:')), [LABELS.ACCEPT_APPROVED]);
  });
}

test('T6: after a 403 on taking off accept:pending, the healthy next pass carries the answer once', async (t) => {
  const { w } = await asked(t);
  answer(w, '/answer accept');
  const refused = { ...w.github, api: (args, call) => (args.includes('DELETE') && args.some((a) => /\/labels\//.test(a)) ? { stdout: '', failure: 'http', status: 403, error: 'HTTP 403' } : w.github.api(args, call)) };
  await assert.rejects(run(w, { ctx: { github: refused } }), (err) => err.where && err.where.station === 'accept');
  assert.deepStrictEqual(await run(w), ACCEPTED_END);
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

// ---- the one change after the merge (#6810) ----

const CHANGED_ONCE_LINE = 'Changed once after its merge. A further change is a new item.';
const CHANGED_ONCE_TAKES = 'This question takes: /answer accept, /answer take-out <note>.';
const changedOnceReply = `This item was changed once after its merge. A further change is a new item. ${CHANGED_ONCE_TAKES}`;
// The question asked again after one change: the count on disk is 1, so its offers are accept and take-out.
async function askedAfterChange(t) {
  const got = await toAccept(t);
  writeCp(got.w, { changedAfterMerge: 1 });
  await run(got.w);
  assert.ok(got.w.cp().question, 'the question is asked');
  return got;
}

test('AC1.1: a change at the question of an item with no key writes changedAfterMerge: 1 with the trip back', async (t) => {
  const { w } = await asked(t);
  assert.strictEqual(w.cp().changedAfterMerge, undefined);
  const snaps = watchCp(t, w);
  answer(w, '/answer change fix it');
  assert.strictEqual((await runOn(w)).end, 'at-build');
  const cp = w.cp();
  assert.strictEqual(cp.changedAfterMerge, 1);
  // one write: the count first appears in the write that carries the trip back, and no write has the count with the old position
  const counted = turned(snaps, (c) => c.changedAfterMerge === 1);
  assert.strictEqual(counted.length, 1);
  assert.deepStrictEqual(counted[0].cp.last, { station: 'build', step: 'implement', try: 0 });
  assert.ok(snaps.every((x) => x.cp.changedAfterMerge !== 1 || x.cp.last.station === 'build'));
  assert.deepStrictEqual(cp.last, { station: 'build', step: 'implement', try: 0 }, 'the trip back is in the same checkpoint');
});

test('AC1.2: that change writes one sent-back (reason change) and one decided (decision change)', async (t) => {
  const { w } = await asked(t);
  answer(w, '/answer change fix it');
  assert.strictEqual((await runOn(w)).end, 'at-build');
  assert.deepStrictEqual(sentBacks(w).map((e) => e.reason), ['change']);
  assert.deepStrictEqual(decideds(w).map((e) => e.decision), ['change']);
});

test('AC2.1: the next question records offers accept and take-out', async (t) => {
  const { w } = await askedAfterChange(t);
  assert.deepStrictEqual(w.cp().question.offers, ['accept', 'take-out']);
});

test('AC2.2: its text holds accept and take-out, no change, and the changed-once line above the verdict line', async (t) => {
  const { w } = await askedAfterChange(t);
  const lines = questions(w)[0].body.split('\n');
  const verdict = lines.indexOf('Your verdict, as the first line of a comment on this issue:');
  assert.ok(verdict > 1, lines.join('\n'));
  assert.strictEqual(lines[verdict - 1], CHANGED_ONCE_LINE);
  const block = lines.slice(verdict);
  assert.ok(block.some((l) => l.startsWith('  /answer accept')));
  assert.ok(block.some((l) => l.startsWith('  /answer take-out <note>')));
  assert.ok(!block.some((l) => l.includes('/answer change')), block.join('\n'));
});

test('AC3.1: at count 0 the question has no changed-once line and keeps all three offers', async (t) => {
  const { w } = await asked(t);
  assert.ok(!questions(w)[0].body.includes('Changed once'));
  assert.deepStrictEqual(w.cp().question.offers, ['accept', 'change', 'take-out']);
});

test('AC4.1: an admin\'s change at the count-1 question gets exactly one changed-once reply', async (t) => {
  const { w } = await askedAfterChange(t);
  answer(w, '/answer change fix it');
  assert.deepStrictEqual(await run(w), WAITING_OUT);
  assert.deepStrictEqual(replies(w).map((c) => c.body.split('\n')[0]), [changedOnceReply]);
  assert.deepStrictEqual(await run(w), WAITING_OUT);
  assert.strictEqual(replies(w).length, 1, 'replied once');
});

test('AC4.2: that comment writes no sent-back and no decided, leaves the question and moves lastAnswer', async (t) => {
  const { w } = await askedAfterChange(t);
  const question = w.cp().question;
  const c = answer(w, '/answer change fix it');
  await run(w);
  assert.strictEqual(sentBacks(w).length, 0);
  assert.strictEqual(decideds(w).length, 0);
  assert.deepStrictEqual(w.cp().question, question);
  assert.strictEqual(w.cp().lastAnswer, c.id);
  assert.strictEqual(w.cp().changedAfterMerge, 1);
});

test('AC8.3: at count 1 a non-admin\'s change gets notAdmin and an admin\'s edited one gets edited', async (t) => {
  const { w } = await askedAfterChange(t);
  w.permissions.dev = 'write';
  answer(w, '/answer change fix it', { login: 'dev' });
  answer(w, '/answer change fix it', { createdAt: ASKED_AT, updatedAt: AFTER });
  assert.deepStrictEqual(await run(w), WAITING_OUT);
  assert.deepStrictEqual(replies(w).map((c) => c.body.split('\n')[0]), [
    'Only an account with admin rights on this repository can answer; this /answer was not carried out.',
    `An edited comment is not an answer; this /answer was not carried out. Post a new /answer comment. ${CHANGED_ONCE_TAKES}`,
  ]);
});

test('AC8.4: only an admin\'s unedited change gets the changed-once reply', async (t) => {
  const { w } = await askedAfterChange(t);
  w.permissions.dev = 'write';
  answer(w, '/answer change fix it', { login: 'dev' });
  answer(w, '/answer change fix it', { createdAt: ASKED_AT, updatedAt: AFTER });
  await run(w);
  assert.ok(replies(w).every((c) => !c.body.includes('changed once')), 'the two refusals carry no changed-once text');
  answer(w, '/answer change fix it');
  await run(w);
  assert.strictEqual(replies(w).filter((c) => c.body.includes('changed once')).length, 1);
});

// ---- the window after an acceptance: Change, the clock and the closing pass (#6810) ----

const NOT_ADMIN = 'Only an account with admin rights on this repository can answer; this /answer was not carried out.';
const TAKE_OUT_ONLY = 'This question takes: /answer take-out <note>.';
const CHANGED_ONCE_WINDOW = `This item was changed once after its merge. A further change is a new item. ${TAKE_OUT_ONLY}`;
const CLOSED_TEXT = 'Change and Take out were open until';
const firstLines = (list) => list.map((c) => c.body.split('\n')[0]);
// The engine's replies after the acceptance's own.
const windowReplies = (w) => firstLines(replies(w).filter((c) => !c.body.startsWith('Accepted. #7')));
const isReplyTo = (c) => (x) => x.body.includes(`c${c.id} -->`);
// A comment of the engine's own that is not a reply (`windowClosed` is one: it is found by its text).
const closedReplies = (w) => replies(w).filter((c) => c.body.startsWith(CLOSED_TEXT));
const isoAt = (w, ms) => new Date(untilOf(w) + ms).toISOString();
// The clock of the engine set to `ms` past the window's end.
const tickTo = (w, ms) => { w.now = untilOf(w) + ms; };
// A change answer carried out from the window, through runItem: the one trip back, and what it wrote.
const changeAnswered = async (t, opts = {}) => {
  const got = await accepted(t, opts);
  const snaps = watchCp(t, got.w);
  const c = answer(got.w, '/answer change handle the empty list too');
  assert.strictEqual((await runOn(got.w)).end, 'at-build');
  return { ...got, snaps, c };
};

test('AC6.1: a window change claims the item before it opens the issue again, takes accept:approved off and goes back to Build with the note, in one write', async (t) => {
  const { w, snaps, c } = await changeAnswered(t);
  const claimAt = w.writes.findIndex(isClaimWrite);
  const reopenAt = w.writes.findIndex(isReopen);
  assert.ok(claimAt >= 0 && reopenAt > claimAt, `the claim (${claimAt}) before the reopen (${reopenAt})`);
  assert.ok(w.labels.some((l) => l.method === 'DELETE' && l.label === LABELS.ACCEPT_APPROVED), 'accept:approved taken off');
  assert.ok(!w.issues.get(7).labels.includes(LABELS.ACCEPT_APPROVED));
  const cp = w.cp();
  assert.strictEqual(cp.branch, 'item/7-2');
  assert.strictEqual(cp.base, w.sh(w.bare, 'rev-parse', 'refs/heads/trunk'), 'from main\'s head');
  assert.strictEqual(checkpoint.readMaterial(w.itemDir).note, 'handle the empty list too');
  assert.strictEqual(cp.changedAfterMerge, 1);
  assert.strictEqual(cp.lastAnswer, c.id);
  const writes = turned(snaps, (x) => x.changedAfterMerge === 1);
  assert.strictEqual(writes.length, 1, 'one write raises the count');
  assert.deepStrictEqual([writes[0].cp.verdict, writes[0].cp.afterAccept], [null, null], 'and clears the window in that write');
  assert.strictEqual(writes[0].cp.branch, 'item/7-2');
  assert.strictEqual(snaps[0].cp.verdict, 'accept', 'the window was open before it');
});

test('AC6.2: a window change writes one sent-back (reason change) and one decided (decision change)', async (t) => {
  const { w } = await changeAnswered(t);
  assert.deepStrictEqual(sentBacks(w).map((e) => [e.station, e.step, e.to, e.reason]), [['accept', 'ask', 'build', 'change']]);
  assert.deepStrictEqual(decideds(w).filter((e) => e.decision === 'change').map((e) => [e.station, e.step, e.by]), [['accept', 'ask', 'maintainer']]);
  assert.deepStrictEqual(windowReplies(w), ['Carried out: /answer change.']);
});

test('AC8.1: at count 1 an admin\'s unedited window change gets the changed-once reply naming take-out', async (t) => {
  const { w } = await accepted(t, { changed: 1 });
  answer(w, '/answer change fix it');
  assert.deepStrictEqual(await run(w), ACCEPTED_END);
  assert.deepStrictEqual(windowReplies(w), [CHANGED_ONCE_WINDOW]);
  await run(w);
  assert.strictEqual(windowReplies(w).length, 1, 'replied once');
});

test('AC8.2: that comment writes only lastAnswer, no event and no label', async (t) => {
  const { w } = await accepted(t, { changed: 1 });
  const before = w.cp();
  const events = w.events().length;
  const labels = w.labels.length;
  const c = answer(w, '/answer change fix it');
  await run(w);
  const { lastAnswer, at, ...after } = w.cp();
  const { lastAnswer: was, at: wasAt, ...rest } = before;
  assert.deepStrictEqual(after, rest);
  assert.strictEqual(lastAnswer, c.id);
  assert.strictEqual(w.events().length, events);
  assert.strictEqual(w.labels.length, labels);
  assert.strictEqual(w.issues.get(7).state, 'CLOSED');
});

test('AC8.3: in the window at count 1 a non-admin\'s change gets notAdmin and an admin\'s edited one gets edited', async (t) => {
  const { w } = await accepted(t, { changed: 1 });
  w.permissions.dev = 'write';
  answer(w, '/answer change fix it', { login: 'dev' });
  answer(w, '/answer change fix it', { createdAt: AFTER, updatedAt: '2026-12-17T11:00:00Z' });
  await run(w);
  assert.deepStrictEqual(windowReplies(w), [NOT_ADMIN, `An edited comment is not an answer; this /answer was not carried out. Post a new /answer comment. ${TAKE_OUT_ONLY}`]);
});

test('AC8.4: in the window only an admin\'s unedited change carries changed-once text', async (t) => {
  const { w } = await accepted(t, { changed: 1 });
  w.permissions.dev = 'write';
  answer(w, '/answer change fix it', { login: 'dev' });
  answer(w, '/answer change fix it', { createdAt: AFTER, updatedAt: '2026-12-17T11:00:00Z' });
  await run(w);
  assert.ok(replies(w).every((c) => !c.body.includes('changed once')));
  answer(w, '/answer change fix it');
  await run(w);
  assert.strictEqual(replies(w).filter((c) => c.body.includes('changed once')).length, 1);
});

test('AC9.1: a non-admin\'s window take-out gets notAdmin and is not carried out', async (t) => {
  const { w } = await accepted(t);
  w.permissions.dev = 'write';
  answer(w, '/answer take-out undo it', { login: 'dev' });
  await run(w);
  assert.deepStrictEqual(windowReplies(w), [NOT_ADMIN]);
  assert.strictEqual(w.cp().takeOut ?? null, null);
  assert.strictEqual(w.cp().verdict, 'accept');
  assert.strictEqual(w.pushes.length, 0);
  assert.ok(w.issues.get(7).labels.includes(LABELS.ACCEPT_APPROVED));
});

test('AC9.2: a window pass that reads no answer writes nothing, posts nothing and ends accepted', async (t) => {
  const { w } = await accepted(t);
  const before = { cp: w.cp(), comments: w.comments.length, events: w.events().length };
  assert.deepStrictEqual(await run(w), ACCEPTED_END);
  assert.deepStrictEqual(w.cp(), before.cp);
  assert.strictEqual(w.comments.length, before.comments);
  assert.strictEqual(w.events().length, before.events);
  assert.deepStrictEqual(w.writes, []);
  assert.strictEqual(w.cp().question ?? null, null, 'no question is asked');
  assert.ok(fs.existsSync(w.itemDir));
});

// ---- the closing pass ----

test('AC10.1: the closing pass runs with the clock at and after until, the window pass before it', async (t) => {
  for (const [ms, closes] of [[-1, false], [0, true], [1, true]]) {
    const { w } = await accepted(t);
    tickTo(w, ms);
    assert.deepStrictEqual(await run(w), ACCEPTED_END, String(ms));
    assert.strictEqual(fs.existsSync(w.itemDir), !closes, `folder at ${ms}`);
  }
});

test('AC10.2: the closing pass reads the comments past lastAnswer that are not the engine\'s and splits the answers by createdAt', async (t) => {
  const { w } = await asked(t);
  // an answer older than the acceptance, created after the window's end, is no business of the closing pass
  const old = answer(w, '/answer change old', { createdAt: '2027-01-01T00:00:00Z' });
  answer(w, '/answer accept');
  await run(w);
  const onTime = answer(w, '/answer change on time', { createdAt: isoAt(w, -1000) });
  const late = answer(w, '/answer change nope', { createdAt: isoAt(w, 1000) });
  tickTo(w, 5000);
  assert.strictEqual((await runOn(w)).end, 'at-build');
  assert.deepStrictEqual(firstLines(replies(w).filter(isReplyTo(onTime))), ['Carried out: /answer change.']);
  assert.strictEqual(closedReplies(w).filter(isReplyTo(late)).length, 1);
  assert.deepStrictEqual(firstLines(replies(w).filter(isReplyTo(old))), [SUPERSEDED], 'the older answer was told it was replaced, nothing more');
});

test('AC10.3: a comment created strictly before until is on time', async (t) => {
  const { w } = await accepted(t);
  const c = answer(w, '/answer change on time', { createdAt: isoAt(w, -1) });
  tickTo(w, 10);
  assert.strictEqual((await runOn(w)).end, 'at-build');
  assert.deepStrictEqual(firstLines(replies(w).filter(isReplyTo(c))), ['Carried out: /answer change.']);
  assert.strictEqual(closedReplies(w).length, 0);
});

test('AC10.4: a comment created at or after until is late', async (t) => {
  const { w } = await accepted(t);
  const c = answer(w, '/answer change too late', { createdAt: isoAt(w, 0) });
  tickTo(w, 10);
  assert.deepStrictEqual(await run(w), ACCEPTED_END);
  assert.strictEqual(closedReplies(w).filter(isReplyTo(c)).length, 1);
  assert.strictEqual(sentBacks(w).length, 0);
});

test('AC10.5: the on-time comments are read as a window pass reads them: replies, the newest answer carried out, older ones told it replaced them', async (t) => {
  const { w } = await accepted(t);
  w.permissions.dev = 'write';
  const first = answer(w, '/answer change first', { createdAt: isoAt(w, -3000) });
  const nope = answer(w, '/answer change nope', { login: 'dev', createdAt: isoAt(w, -2000) });
  const second = answer(w, '/answer change second', { createdAt: isoAt(w, -1000) });
  tickTo(w, 5);
  assert.strictEqual((await runOn(w)).end, 'at-build');
  const on = (c) => firstLines(replies(w).filter(isReplyTo(c)));
  assert.deepStrictEqual(on(first), [SUPERSEDED]);
  assert.deepStrictEqual(on(nope), [NOT_ADMIN]);
  assert.deepStrictEqual(on(second), ['Carried out: /answer change.']);
  assert.strictEqual(checkpoint.readMaterial(w.itemDir).note, 'second');
  assert.strictEqual(sentBacks(w).length, 1);
});

test('AC10.5: a kill after a carried closing-pass reply and before its move carries that answer again once', async (t) => {
  const { w } = await accepted(t);
  const c = answer(w, '/answer change fix it', { createdAt: isoAt(w, -1000) });
  tickTo(w, 5);
  const k = killedAfter(w, isReplyPost('Carried out: /answer change.'));
  await runOn(w, { ctx: { github: k.github } }).catch(() => null);
  assert.strictEqual(k.state.kills, 1, 'the kill happened');
  assert.deepStrictEqual([decideds(w).filter((e) => e.decision === 'change').length, sentBacks(w).length], [0, 0]);
  assert.strictEqual((await runOn(w)).end, 'at-build');
  assert.deepStrictEqual(firstLines(replies(w).filter(isReplyTo(c))), ['Carried out: /answer change.']);
  assert.strictEqual(sentBacks(w).length, 1);
  assert.strictEqual(w.cp().changedAfterMerge, 1);
});

test('AC10.6: every late answer, whoever wrote it and whatever its word, gets exactly one windowClosed reply', async (t) => {
  const { w } = await accepted(t);
  w.permissions.dev = 'write';
  const late = [
    answer(w, '/answer change nope', { createdAt: isoAt(w, 1000) }),
    answer(w, '/answer take-out nope', { login: 'dev', createdAt: isoAt(w, 2000) }),
    answer(w, '/answer accept', { createdAt: isoAt(w, 3000) }),
    answer(w, '/answer frobnicate', { createdAt: isoAt(w, 4000) }),
  ];
  const chatter = answer(w, 'thanks, all good', { createdAt: isoAt(w, 5000) });
  const until = w.cp().afterAccept.until;
  tickTo(w, 10000);
  await run(w);
  for (const c of late) assert.deepStrictEqual(replies(w).filter(isReplyTo(c)).map((x) => x.body.split('\n')[0]), [accept.REPLY_ACCEPT.windowClosed(until)], String(c.id));
  assert.strictEqual(replies(w).filter(isReplyTo(chatter)).length, 0, 'a comment that is no /answer gets no reply');
  const text = replies(w).filter(isReplyTo(late[0]))[0].body;
  assert.ok(text.includes(CLOSED_TEXT) && text.includes('A further change is a new item.'), text);
});

test('AC10.7: late answers are never carried out, and each gets the reply even when an on-time answer is carried out in the same pass', async (t) => {
  const { w } = await accepted(t);
  const ok = answer(w, '/answer change on time', { createdAt: isoAt(w, -1000) });
  const lateTakeOut = answer(w, '/answer take-out late', { createdAt: isoAt(w, 1000) });
  const lateChange = answer(w, '/answer change late', { createdAt: isoAt(w, 2000) });
  tickTo(w, 10000);
  assert.strictEqual((await runOn(w)).end, 'at-build');
  assert.deepStrictEqual(firstLines(replies(w).filter(isReplyTo(ok))), ['Carried out: /answer change.']);
  assert.strictEqual(closedReplies(w).filter(isReplyTo(lateTakeOut)).length, 1);
  assert.strictEqual(closedReplies(w).filter(isReplyTo(lateChange)).length, 1);
  assert.strictEqual(sentBacks(w).length, 1);
  assert.strictEqual(checkpoint.readMaterial(w.itemDir).note, 'on time');
  assert.strictEqual(w.cp().takeOut ?? null, null);
  // one more pass adds no reply to any of the three comments
  const total = replies(w).length;
  await runOn(w);
  assert.strictEqual(replies(w).length, total);
  for (const c of [ok, lateTakeOut, lateChange]) assert.strictEqual(replies(w).filter(isReplyTo(c)).length, 1, String(c.id));
});

test('AC10.8: with nothing carried out lastAnswer moves past the newest comment read, and the item\'s folder is removed', async (t) => {
  const { w } = await accepted(t);
  const late = answer(w, '/answer change late', { createdAt: isoAt(w, 1000) });
  const chatter = answer(w, 'thanks', { createdAt: isoAt(w, 2000) });
  const snaps = watchCp(t, w);
  tickTo(w, 10000);
  assert.deepStrictEqual(await run(w), ACCEPTED_END);
  assert.strictEqual(snaps[snaps.length - 1].cp.lastAnswer, chatter.id);
  assert.ok(chatter.id > late.id);
  assert.strictEqual(fs.existsSync(w.itemDir), false);
});

test('AC10.9: the closing pass writes no event', async (t) => {
  const { w } = await accepted(t);
  answer(w, '/answer change late', { createdAt: isoAt(w, 1000) });
  const events = w.events().length;
  tickTo(w, 10000);
  await run(w);
  assert.strictEqual(w.events().length, events);
});

test('AC10.10: a comment 1 ms before until is carried out', async (t) => {
  const { w } = await accepted(t);
  answer(w, '/answer change edge', { createdAt: isoAt(w, -1) });
  tickTo(w, 0);
  assert.strictEqual((await runOn(w)).end, 'at-build');
  assert.strictEqual(w.cp().changedAfterMerge, 1);
});

test('AC10.11: a comment created exactly at until gets windowClosed', async (t) => {
  const { w } = await accepted(t);
  const c = answer(w, '/answer change edge', { createdAt: isoAt(w, 0) });
  tickTo(w, 0);
  await run(w);
  assert.strictEqual(closedReplies(w).filter(isReplyTo(c)).length, 1);
  assert.strictEqual(sentBacks(w).length, 0);
});

test('AC10.12: a kill between the windowClosed reply and the folder\'s removal posts no second reply on the next pass', async (t) => {
  const { w } = await accepted(t);
  const c = answer(w, '/answer change late', { createdAt: isoAt(w, 1000) });
  tickTo(w, 10000);
  const rename = fs.renameSync;
  let kills = 0;
  t.mock.method(fs, 'renameSync', (from, to) => {
    if (from === w.itemDir && kills++ === 0) throw Object.assign(new Error('killed at the folder\'s removal'), { code: 'EKILL' });
    return rename(from, to);
  });
  await assert.rejects(run(w), /could not be moved aside/);
  assert.strictEqual(closedReplies(w).filter(isReplyTo(c)).length, 1);
  assert.ok(fs.existsSync(w.itemDir));
  assert.deepStrictEqual(await run(w), ACCEPTED_END);
  assert.strictEqual(closedReplies(w).filter(isReplyTo(c)).length, 1);
  assert.strictEqual(fs.existsSync(w.itemDir), false);
});

// ---- a stand-in's acceptance, the working copy and the kills ----

// What the passes wrote and said, with who gave the acceptance stripped: the same for the maintainer and a stand-in.
async function windowSummary(t, by, scenario) {
  const { w } = await accepted(t, { changed: scenario === 'once' ? 1 : 0, by });
  const before = { events: w.events().length, comments: w.comments.length };
  if (scenario === 'change') { answer(w, '/answer change fix it'); await runOn(w); }
  if (scenario === 'once') { answer(w, '/answer change fix it'); await run(w); }
  if (scenario === 'closed') { answer(w, '/answer change late', { createdAt: isoAt(w, 1000) }); tickTo(w, 10000); await run(w); }
  const strip = ({ key, at, ...e }) => e;
  const cp = fs.existsSync(path.join(w.itemDir, 'checkpoint.json')) ? (({ at, pending, ...rest }) => rest)(w.cp()) : null;
  return {
    cp: cp && Object.fromEntries(['branch', 'changedAfterMerge', 'verdict', 'afterAccept', 'lastAnswer', 'question', 'takeOut'].map((k) => [k, cp[k]])),
    replies: windowReplies(w),
    events: w.events().slice(before.events).map(strip),
    writes: w.writes.map((x) => [x.method, x.path]),
  };
}

test('AC16.1: a checkpoint whose last decided event has by clean-accepts has the window open', async (t) => {
  const { w } = await accepted(t, { by: 'clean-accepts' });
  assert.strictEqual(w.cp().verdict, 'accept');
  assert.ok(w.cp().afterAccept);
  assert.deepStrictEqual(decideds(w).map((e) => e.by), ['clean-accepts']);
});

test('AC16.2: a window pass reads the same on that checkpoint: nothing without an answer, a change with one', async (t) => {
  const { w } = await accepted(t, { by: 'clean-accepts' });
  assert.deepStrictEqual(await run(w), ACCEPTED_END);
  assert.deepStrictEqual(w.writes, []);
  answer(w, '/answer change fix it');
  assert.strictEqual((await runOn(w)).end, 'at-build');
  assert.strictEqual(w.cp().changedAfterMerge, 1);
});

test('AC16.3: a change, a changed-once reply and a closing pass give the same writes, replies and events for either acceptance', async (t) => {
  for (const scenario of ['change', 'once', 'closed']) {
    const a = await windowSummary(t, 'maintainer', scenario);
    const b = await windowSummary(t, 'clean-accepts', scenario);
    assert.deepStrictEqual(b, a, scenario);
  }
});

test('AC17.4: after a kill at the working copy\'s removal the next pass is a window pass: it removes work, writes no event, posts no reply and asks no question', async (t) => {
  const { w } = await asked(t);
  fs.mkdirSync(w.workDir, { recursive: true });
  answer(w, '/answer accept');
  const rename = fs.renameSync;
  let kills = 0;
  t.mock.method(fs, 'renameSync', (from, to) => {
    if (from === w.workDir && kills++ === 0) throw Object.assign(new Error('killed at the working copy\'s removal'), { code: 'EKILL' });
    return rename(from, to);
  });
  await assert.rejects(run(w), /could not be moved aside/);
  const before = { events: w.events().length, replies: replies(w).length, questions: questions(w).length, cp: w.cp() };
  assert.ok(fs.existsSync(w.workDir));
  assert.deepStrictEqual(await run(w), ACCEPTED_END);
  assert.strictEqual(fs.existsSync(w.workDir), false);
  assert.strictEqual(w.events().length, before.events);
  assert.strictEqual(replies(w).length, before.replies);
  assert.strictEqual(questions(w).length, before.questions, 'no Accept question is asked');
  assert.strictEqual(w.cp().question, null);
  assert.deepStrictEqual(w.cp(), before.cp);
});

test('AC17.6: the closing pass removes a leftover work folder with the rest of the item\'s folder', async (t) => {
  const { w } = await accepted(t);
  fs.mkdirSync(path.join(w.workDir, 'src'), { recursive: true });
  tickTo(w, 0);
  assert.deepStrictEqual(await run(w), ACCEPTED_END);
  assert.strictEqual(fs.existsSync(w.workDir), false);
  assert.strictEqual(fs.existsSync(w.itemDir), false);
});

test('AC18.1: a kill after the issue is opened again and before the trip-back write leaves the window and its answer in place', async (t) => {
  const { w } = await accepted(t);
  answer(w, '/answer change handle the empty list too');
  const k = killedAfter(w, isReopen);
  await runOn(w, { ctx: { github: k.github } }).catch(() => null);
  assert.strictEqual(k.state.kills, 1, 'the kill happened');
  assert.strictEqual(w.issues.get(7).state, 'OPEN');
  assert.strictEqual(w.cp().verdict, 'accept');
  assert.ok(w.cp().afterAccept);
  assert.strictEqual(w.cp().changedAfterMerge ?? 0, 0);
  assert.strictEqual(sentBacks(w).length, 0);
});

test('AC18.2: the kill left the claim written once and no reply', async (t) => {
  const { w } = await accepted(t);
  answer(w, '/answer change handle the empty list too');
  const k = killedAfter(w, isReopen);
  await runOn(w, { ctx: { github: k.github } }).catch(() => null);
  assert.strictEqual(w.writes.filter(isClaimWrite).length, 1);
  assert.strictEqual(windowReplies(w).length, 0);
});

test('AC18.3: the next pass reads the same comment again, adopts the claim and carries the change once', async (t) => {
  const { w } = await accepted(t);
  answer(w, '/answer change handle the empty list too');
  const k = killedAfter(w, isReopen);
  await runOn(w, { ctx: { github: k.github } }).catch(() => null);
  assert.strictEqual((await runOn(w)).end, 'at-build');
  assert.strictEqual(w.writes.filter(isClaimWrite).length, 1, 'no second claim write');
  assert.deepStrictEqual(windowReplies(w), ['Carried out: /answer change.']);
  assert.strictEqual(sentBacks(w).length, 1);
  assert.strictEqual(decideds(w).filter((e) => e.decision === 'change').length, 1);
  assert.strictEqual(w.cp().changedAfterMerge, 1);
  assert.strictEqual(w.cp().branch, 'item/7-2');
});

test('AC18.4: the trip-back write moves lastAnswer to the newest comment of the read', async (t) => {
  const { w } = await accepted(t);
  answer(w, '/answer change handle the empty list too');
  const chatter = answer(w, 'thanks');
  assert.strictEqual((await runOn(w)).end, 'at-build');
  assert.strictEqual(w.cp().lastAnswer, chatter.id);
});
