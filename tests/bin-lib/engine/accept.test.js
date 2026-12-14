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
const settings = require(path.join(LIB, 'engine', 'settings'));
const workspace = require(path.join(LIB, 'engine', 'workspace'));
const { LABELS } = require(path.join(LIB, 'issues', 'record-vocabulary'));
const { runWith, cardText, goodIssue } = require('./engine-world');
const { failedOut, trunkCommit } = require('./run-item-harness');

const { edit: workerEdit, questions, ACCEPTED_END, AFTER, sentBacks, killedAfter, isReplyPost, accepted, untilOf, watchCp, turned, PR, MARK, helds, decideds, replies, SUPERSEDED, isClaimWrite, isReopen, isRevertDelete, runOn, toBuild, runOut, isMergeCall, closings, stoppeds, askedTakeOut, againQuestions, takeOutAt, writeCp, run, answer, toAccept, asked, LIMIT_NOTES, NOTE_REFUSAL } = require('./accept-fixture');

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
  assert.strictEqual(lines[4], 'Left open, in the worker\'s words: "nothing."');
  assert.strictEqual(lines[5], 'The worker\'s status: done');
  assert.strictEqual(lines[6], 'Decided along the way: the smallest one.');
  // `#12` is no reference and `@someone` no mention: the driver's neutralize, then quiet over the whole question
  assert.strictEqual(lines[7], 'Review: 1 note left as is: the name could say more, as asks; ask @​someone. 1 defect found outside this item, filed as #44.');
  assert.ok(lines.includes('Guarded files: `.github/workflows/test.yml`, allowed by your answer at Merge.'), lines.join('\n'));
});

test('about is left off whole when the held event line would pass 60,000 bytes (#6954)', async (t) => {
  const { w } = await toAccept(t);
  // a control character is six bytes in a JSON line, and each card text is cut at the card limit on its own: the three texts
  // and the open notes alone pass the bound
  const big = '\u0001'.repeat(4000);
  checkpoint.writeCard(w.itemDir, ['CARD 1', 'Item: acme/widgets#7', `Did: ${big}`, 'Changed: src/a.js (1 line)', `Decided: ${big}`, 'For the next step: nothing.', `Open: ${big}`, 'STATUS: done', ''].join('\n'));
  const readings = { instruction: { yes: false, why: 'none' }, sensitive: { yes: false, why: 'none' }, asked: 'what the item asked for' };
  const notes = [1, 2].map((n) => ({ id: `f${n}`, inside: true, ship: true, where: 'src/a.js:1', text: `${n}${'\u0001'.repeat(1000)}`, state: 'listed' }));
  fs.writeFileSync(path.join(w.itemDir, 'findings.json'), JSON.stringify({ v: 1, readings, findings: notes }));
  await run(w);
  assert.strictEqual(helds(w).length, 1);
  const line = fs.readFileSync(path.join(w.dir, 'events.jsonl'), 'utf8').split('\n').find((l) => l.includes('"kind":"held"'));
  assert.ok(!('about' in JSON.parse(line)), 'about is left off');
  assert.ok(Buffer.byteLength(line) < 60000, String(Buffer.byteLength(line)));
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

test('AC4.2: a guarded file of the engine\'s own list, allowed at Merge, is named in the question', () => {
  const base = { repoName: 'widgets', number: 7, ask: 2, host: 'github.test', slug: 'acme/widgets', pr: 50, mergeCommit: 'abcdef0123', routeLine: 'Small route', yes: [], readings: null, card: null, notes: [], filed: [] };
  const lines = accept.questionText({ ...base, guarded: { touched: ['plugin/engine/process.json'], allowed: true } }).split('\n');
  assert.ok(lines.includes('Guarded files: `plugin/engine/process.json`, allowed by your answer at Merge.'), lines.join('\n'));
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

test('routeLine leaves out a sent-back to plan (a change at a Plan hold restarts the plan visit, no trip back), as the report does', () => {
  const planned = { kind: 'planned', route: 'medium', stations: ['schedule', 'plan', 'build', 'test', 'review', 'merge', 'accept'] };
  const restart = { kind: 'sent-back', station: 'plan', step: 'write', to: 'plan', reason: 'change' };
  assert.strictEqual(accept.routeLine([planned, restart]), 'Medium route · 6 stations, 0 tasks, no trip back, no restart · 0 workers\n  · points not known');
  assert.strictEqual(accept.routeLine([planned, restart, { kind: 'sent-back', to: 'build', reason: 'finding' }]), 'Medium route · 6 stations, 0 tasks, 1 trip back (a finding), no restart · 0 workers\n  · points not known');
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
  assert.strictEqual(cp.screenTouched, null, 'the earlier cycle\'s screen list does not survive the change');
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

const isLabelWrite = (method, label) => (x) => x.method === method && (method === 'POST' ? x.fields['labels[]'] === label : x.path.endsWith(`/labels/${encodeURIComponent(label)}`));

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

// #6812: the grant counts only from an account that holds admin rights
function grantEvents(w, by, permission) {
  w.issues.get(7).labels = w.issues.get(7).labels.filter((l) => l !== LABELS.AUTO_BUILD);
  w.events_.push(
    { id: 3, number: 7, event: 'labeled', label: { name: LABELS.AUTO_BUILD }, actor: { login: 'build-admin', type: 'User' }, created_at: '2026-12-01T09:00:00Z' },
    { id: 4, number: 7, event: 'unlabeled', label: { name: LABELS.AUTO_BUILD }, actor: { login: by, type: 'User' }, created_at: '2026-12-02T09:00:00Z' },
  );
  if (permission !== undefined) w.permissions[by] = permission;
}

test('AC11.1: a change answer is carried out when an admin put auto:build on and a non-admin took it off', async (t) => {
  const { w } = await askedChange(t);
  grantEvents(w, 'drive-by', 'read');
  answer(w, '/answer change handle the empty list too');
  w.lines.length = 0;
  assert.strictEqual((await runOn(w)).end, 'at-build');
  assert.deepStrictEqual(replies(w).map((x) => x.body.split('\n')[0]), ['Carried out: /answer change.']);
  assert.strictEqual(w.cp().branch, 'item/7-2');
  assert.deepStrictEqual(w.lines.filter((l) => l.includes('not counted')), ['#7  auto:build was taken off by drive-by, who has no admin rights: not counted']);
});

test('AC11.2: a change answer is refused as before when an admin took auto:build off', async (t) => {
  const { w } = await askedChange(t);
  grantEvents(w, 'build-admin');
  answer(w, '/answer change handle the empty list too');
  assert.strictEqual((await runOn(w)).end, 'held');
  assert.deepStrictEqual(replies(w).map((x) => x.body.split('\n')[0]), [`${NOT_CARRIED} the issue has no ${LABELS.AUTO_BUILD} grant, so the engine does not build it again. The question is still open. This question takes: /answer accept, /answer change <note>, /answer take-out <note>.`]);
  assert.ok(!w.writes.some(isClaimWrite), 'no claim');
});

test('AC12.1: a change answer whose labeler\'s permission cannot be read throws before any write', async (t) => {
  const { w } = await askedChange(t);
  grantEvents(w, 'ghost');
  answer(w, '/answer change handle the empty list too');
  const r = await runOn(w);
  assert.strictEqual(r.end, 'faulted', JSON.stringify(r));
  assert.deepStrictEqual(w.writes.filter((x) => isClaimWrite(x) || isReopen(x)), []);
  assert.deepStrictEqual(replies(w), []);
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

// ---- #6808: the Accept question says its mark, its usual answer and why no stand-in answered ----

const { NOTE_MAX } = require(path.join(LIB, 'engine', 'answers'));
const questionMod = require(path.join(LIB, 'engine', 'question'));
const stateOf = (w) => makeState({ ctx: w.ctx(), deps: w.deps() });
const listedNote = (text) => ({ id: 'f1', inside: true, ship: true, where: 'src/a.js:1', text, state: 'listed' });
const readingsNo = { instruction: { yes: false, why: 'none' }, sensitive: { yes: false, why: 'none' }, asked: 'what the item asked for' };
const putFindings = (w, list) => fs.writeFileSync(path.join(w.itemDir, 'findings.json'), JSON.stringify({ v: 1, readings: readingsNo, findings: list }));

test('AC17.1 AC7.3 AC8.3 AC9.2 AC6.3 AC10.3: a clean accept through the real Merge says needs reading no, the usual answer, and why no stand-in answered', async (t) => {
  const { w } = await toAccept(t);
  const cp = w.cp();
  assert.deepStrictEqual(cp.screenTouched, [], 'the real landStep recorded the screen paths');
  const g = accept.gather(stateOf(w), cp, 1);
  assert.deepStrictEqual(g.mark, { needsReading: false, why: [] });
  await run(w);
  const body = questions(w)[0].body;
  const lines = body.split('\n');
  const at = lines.indexOf('Guarded files: none touched.');
  assert.ok(at > 0, body);
  assert.deepStrictEqual(lines.slice(at + 1, at + 6), [
    'Needs reading: no (review left no note · no guarded file or screen path touched · the reviewer\'s verdict is "nothing sensitive" (a model\'s))',
    'The usual answer: accept.',
    'It came to you because the stand-in "Clean accepts" is off in widgets.',
    'A note is at most 2,000 characters; a longer one is not carried out and the question stays open.',
    '',
  ]);
  const q = helds(w)[0].question;
  assert.strictEqual(q.needsReading, g.mark.needsReading);
  assert.deepStrictEqual(q.why, g.mark.why);
  assert.strictEqual(q.usual, 'accept');
  assert.strictEqual(q.usualWhy, null);
  assert.strictEqual(q.standIn, 'off');
  assert.strictEqual(q.standInText, 'the stand-in "Clean accepts" is off in widgets');
  assert.strictEqual(q.rule, accept.ACCEPT_RULE);
  assert.strictEqual(q.rule, 'accept, when the change on main is what you asked for; change or take out, with a note, when it is not.');
  assert.strictEqual(q.noteMax, NOTE_MAX);
  assert.strictEqual(q.noteMax, 2000);
  assert.deepStrictEqual(q.answers.map((r) => r.word), ['accept', 'change', 'take-out']);
  for (const r of q.answers) assert.ok(!r.effect.includes('\n'), r.word);
});

test('AC6.3: the block\'s answers are the comment\'s /answer lines, effect for effect', async (t) => {
  const { w } = await toAccept(t);
  await run(w);
  const q = helds(w)[0].question;
  const body = questions(w)[0].body;
  const all = body.split('\n');
  const rows = [];
  for (const line of all.slice(all.indexOf(ANSWER_BLOCK[0]) + 1)) {
    if (line === ANSWER_BLOCK[ANSWER_BLOCK.length - 1]) break;
    const m = /^  (\/answer \S+(?: <note>)?)\s+(.*)$/.exec(line);
    if (m) rows.push({ word: m[1].replace('/answer ', '').replace(' <note>', ''), usage: m[1], effect: m[2] });
    else rows[rows.length - 1].effect += ` ${line.trim()}`;
  }
  assert.strictEqual(q.answers.length, 3);
  assert.deepStrictEqual(rows, q.answers);
});

test('AC7.3 AC8.3: a checkpoint from before screenTouched is marked yes: no usual answer, needs reading is why', async (t) => {
  const { w } = await toAccept(t);
  // the stand-in is on, so the reason the question came to him is the mark's (with it off, "off" comes first)
  t.mock.method(settings, 'readSettings', () => ({ ok: true, issue: 7, values: { 'clean-accepts': { on: true, rule: 1 }, 'clean-accepts-limit': 20 }, from: {} }));
  writeCp(w, { screenTouched: undefined });
  await run(w);
  const body = questions(w)[0].body;
  const q = helds(w)[0].question;
  assert.deepStrictEqual(q.why, ['screen-not-recorded']);
  assert.strictEqual(q.needsReading, true);
  assert.strictEqual(q.usual, null);
  assert.strictEqual(q.usualWhy, questionMod.MARK_TEXT['screen-not-recorded']);
  assert.strictEqual(q.standIn, 'needs-reading');
  assert.strictEqual(q.standInText, 'it needs reading');
  const lines = body.split('\n');
  assert.ok(lines.includes(`No usual answer: ${questionMod.MARK_TEXT['screen-not-recorded']}.`), body);
  assert.ok(lines.includes('It came to you because it needs reading.'), body);
  assert.ok(lines.includes('Needs reading: yes (the screen paths were not recorded at Merge)'), body);
  assert.strictEqual(lines.filter((l) => l.startsWith('It came to you because')).length, 1);
});

test('a hand-merged item (both lists null) is marked in MARK_REASONS order', async (t) => {
  const { w } = await toAccept(t);
  writeCp(w, { guardedTouched: null, screenTouched: null });
  assert.deepStrictEqual(accept.gather(stateOf(w), w.cp(), 1).mark.why, ['guarded-not-recorded', 'screen-not-recorded']);
});

test('AC1.5: a findings file that cannot be read fails the mark closed: review-note, needs reading', async (t) => {
  const { w } = await toAccept(t);
  assert.ok(fs.existsSync(path.join(w.itemDir, 'findings.json')), 'the real Review wrote the findings file');
  fs.rmSync(path.join(w.itemDir, 'findings.json'));
  const g = accept.gather(stateOf(w), w.cp(), 1);
  assert.deepStrictEqual(g.mark, { needsReading: true, why: ['review-note'] });
  await run(w);
  const q = helds(w)[0].question;
  assert.strictEqual(q.needsReading, true);
  assert.ok(q.why.includes('review-note'), JSON.stringify(q));
});

test('AC9.2: questionText without a block keeps its first six lines, then a blank line and the verdict prompt', () => {
  const base = {
    repoName: 'widgets', number: 7, ask: 2, host: 'github.test', slug: 'acme/widgets', pr: 50, mergeCommit: 'abcdef0123', routeLine: 'Small route · 5 stations, no trip back, no restart · 2 workers',
    yes: [], readings: null, card: null, notes: [], filed: [], guarded: { touched: [], allowed: false },
  };
  assert.deepStrictEqual(accept.questionText(base).split('\n').slice(6, 8), ['', 'Your verdict, as the first line of a comment on this issue:']);
});

test('AC1.5: a listed note whose text cannot be shown counts as a note, and the Review line says so', async (t) => {
  const { w } = await toAccept(t);
  putFindings(w, [listedNote('#12')]);
  const g = accept.gather(stateOf(w), w.cp(), 1);
  assert.ok(g.mark.why.includes('review-note'), JSON.stringify(g.mark));
  await run(w);
  const lines = questions(w)[0].body.split('\n');
  assert.ok(lines.some((l) => l.startsWith('Review: 1 note left as is: a note whose text cannot be shown.')), lines.join('\n'));
  assert.ok(lines.some((l) => /^Needs reading: yes \(a note was left open/.test(l)), lines.join('\n'));
});

test('AC4.5 AC4.2 AC1.2: changed after merge reads the checkpoint count and the decided change; no planned event is history-unread', async (t) => {
  const { w } = await toAccept(t);
  const s = stateOf(w);
  assert.deepStrictEqual(accept.gather(s, w.cp(), 1).mark.why, []);
  const events = path.join(w.dir, 'events.jsonl');
  const saved = fs.readFileSync(events, 'utf8');
  // no planned event: unknown, and a checkpoint count still says changed
  fs.writeFileSync(events, '');
  // (the reviewer's verdict is read from the same log, so it is `not-read` here too)
  assert.deepStrictEqual(accept.gather(s, w.cp(), 1).mark.why, ['not-read', 'history-unread']);
  assert.deepStrictEqual(accept.gather(s, { ...w.cp(), changedAfterMerge: 0 }, 1).mark.why, ['not-read', 'history-unread']);
  assert.deepStrictEqual(accept.gather(s, { ...w.cp(), changedAfterMerge: 1 }, 1).mark.why, ['not-read', 'changed-after-merge']);
  fs.writeFileSync(events, saved);
  assert.deepStrictEqual(accept.gather(s, { ...w.cp(), changedAfterMerge: 2 }, 1).mark.why, ['changed-after-merge']);
  assert.deepStrictEqual(accept.gather(s, { ...w.cp(), changedAfterMerge: 0 }, 1).mark.why, []);
  const decided = { v: 2, key: 'decided0000000001', at: '2026-11-30T10:05:00.000Z', repo: 'acme/widgets', item: 7, order: null, account: 'primary', kind: 'decided', station: 'accept', step: 'ask', try: 1, decision: 'change' };
  fs.appendFileSync(events, `${JSON.stringify(decided)}\n`);
  assert.deepStrictEqual(accept.gather(s, w.cp(), 1).mark.why, ['changed-after-merge']);
  // only a `change` decided at accept · ask counts: another decision, station or step is no change after the merge
  fs.writeFileSync(events, saved);
  const lines = (...over) => fs.writeFileSync(events, `${saved}${over.map((o) => `${JSON.stringify({ ...decided, ...o })}\n`).join('')}`);
  lines({ decision: 'accept' });
  assert.deepStrictEqual(accept.gather(s, w.cp(), 1).mark.why, [], 'decided accept');
  lines({ station: 'merge' });
  assert.deepStrictEqual(accept.gather(s, w.cp(), 1).mark.why, [], 'decided change at another station');
  lines({ step: 'clean-up' });
  assert.deepStrictEqual(accept.gather(s, w.cp(), 1).mark.why, [], 'decided change at another step');
});

test('AC1.2: the deputy having answered a hold, and the allowed reasons, are read off the checkpoint', async (t) => {
  const { w } = await toAccept(t);
  const s = stateOf(w);
  assert.deepStrictEqual(accept.gather(s, { ...w.cp(), deputyAnswered: { at: 'x' } }, 1).mark.why, ['deputy-answered']);
  const g = accept.gather(s, { ...w.cp(), guardedTouched: ['CLAUDE.md'], screenTouched: ['app/x.tsx'], allowed: { reasons: ['guarded-file', 'screen-path'], hashes: {} } }, 1);
  assert.deepStrictEqual(g.mark.why, []);
  assert.deepStrictEqual([g.guardedAllowed, g.screenAllowed], [true, true]);
  assert.ok(g.block.markText.includes('a guarded file or screen path was touched, and you answered its merge yourself'), g.block.markText);
  const no = accept.gather(s, { ...w.cp(), guardedTouched: ['CLAUDE.md'], screenTouched: [], allowed: { reasons: [], hashes: {} } }, 1);
  assert.deepStrictEqual(no.mark.why, ['guarded-file']);
});

test('AC15.3: the block holds no reading, card line, finding text or path', async (t) => {
  const reviewReply = JSON.stringify({
    readings: { instruction: { yes: false, why: 'none seen' }, sensitive: { yes: true, why: 'the retry now holds the claim lock across the network call.' }, asked: 'what the item asked for' },
    findings: [], verdicts: {},
  });
  const { w } = await toAccept(t, { reviewReply });
  putFindings(w, [listedNote('the name could say more about the retry.')]);
  writeCp(w, { guardedTouched: ['.github/workflows/test.yml'] });
  await run(w);
  const strings = [];
  const walk = (v) => { if (typeof v === 'string') strings.push(v); else if (Array.isArray(v)) v.forEach(walk); else if (v && typeof v === 'object') Object.values(v).forEach(walk); };
  walk(helds(w)[0].question);
  const secrets = ['claim lock', 'the name could say more', 'a change.', 'the smallest one', '.github/workflows', 'src/a.js', w.dir];
  for (const str of strings) for (const x of secrets) assert.ok(!str.includes(x), `${str} holds ${x}`);
});

test('a question found posted by its marker (restart) still writes the block, built from the same facts', async (t) => {
  const { w } = await toAccept(t);
  const killed = {
    ...w.github,
    api: (args, call) => {
      if (args.includes('POST') && args.some((a) => /\/issues\/7\/labels$/.test(a))) throw new Error('killed at the label write');
      return w.github.api(args, call);
    },
  };
  await assert.rejects(run(w, { ctx: { github: killed } }), /killed at the label write/);
  const r = await run(w);
  assert.strictEqual(r.end, 'merged');
  assert.strictEqual(helds(w).length, 1);
  const q = helds(w)[0].question;
  assert.ok(q && q.rule === accept.ACCEPT_RULE, JSON.stringify(q));
  assert.deepStrictEqual(q.why, []);
  assert.strictEqual(helds(w)[0].text, questions(w)[0].body);
});

// ---- the note limit, on the Accept question (#6808) ----

test('AC11.2: a change note over the limit on the Accept question is refused in one reply and changes nothing; at the limit it is carried out', async (t) => {
  for (const name of ['overLimit', 'astralOverLimit']) {
    const { w } = await askedChange(t);
    const question = w.cp().question;
    const events = w.events().length;
    answer(w, `/answer change ${LIMIT_NOTES[name]}`);
    assert.strictEqual((await runOn(w)).end, 'held', name);
    assert.deepStrictEqual(replies(w).map((x) => x.body.split('\n')[0]), [NOTE_REFUSAL], name);
    assert.deepStrictEqual(w.cp().question, question, `${name}: the question is unchanged`);
    assert.strictEqual(decideds(w).length, 0, `${name}: no decided event`);
    assert.strictEqual(w.events().length, events, `${name}: no event`);
    assert.ok(!w.writes.some(isReopen), `${name}: no reopen`);
  }
  for (const name of ['atLimit', 'astralAtLimit']) {
    const { w } = await askedChange(t);
    answer(w, `/answer change ${LIMIT_NOTES[name]}`);
    assert.strictEqual((await runOn(w)).end, 'at-build', name);
    assert.deepStrictEqual(decideds(w).map((e) => e.decision), ['change'], name);
    assert.strictEqual(checkpoint.readMaterial(w.itemDir).note, LIMIT_NOTES[name], name);
  }
});

test('AC10.3: the Accept question of an item seeded with deputyAnswered needs reading with deputy-answered in why', async (t) => {
  const deputy = require(path.join(LIB, 'engine', 'deputy'));
  const text = deputy.commentText({ repoName: 'widgets', number: 7, station: 'build', title: 'two tries ended at a ceiling or with a partial card', answer: 'change', note: 'read the top part', why: 'the card says so' });
  // an earlier admission's deputy answer: the real admission seeds the checkpoint from its marker
  const { w } = await toAccept(t, { comments: [{ number: 7, id: 10, login: 'engine-bot', type: 'Bot', body: `${text}\n${deputy.markerLine('widgets', 7, 1, 'ceiling')}` }] });
  assert.deepStrictEqual(w.cp().deputyAnswered, { ask: 1, hold: 'ceiling', decision: 'change' });
  await run(w);
  const q = helds(w)[0].question;
  assert.strictEqual(q.needsReading, true);
  assert.deepStrictEqual(q.why, ['deputy-answered']);
  assert.ok(questions(w)[0].body.includes('Needs reading: yes'), questions(w)[0].body);
});

test('#6956 AC9.1 AC22.3 AC22.4: an item with a draft, sent or seeded, is not marked deputy-answered: the mark input is false and the mark is as if typed', async (t) => {
  const question = require(path.join(LIB, 'engine', 'question'));
  const holdsMod = require(path.join(LIB, 'engine', 'holds'));
  const body = holdsMod.questionText({ reason: 'ceiling', station: 'build', repoName: 'widgets', number: 7, ask: 1, found: ['x'], checked: 'y', offers: ['change', 'stop'], draft: { answer: 'change', note: 'read the top part', quotes: ['STATUS: partial'] } });
  const { w } = await toAccept(t, { comments: [{ number: 7, id: 10, login: 'engine-bot', type: 'Bot', body }] });
  assert.deepStrictEqual(w.cp().deputyDrafted, { ask: 1, hold: 'ceiling', answer: 'change' });
  const seen = [];
  const real = question.markOf;
  t.mock.method(question, 'markOf', (inputs) => { seen.push(inputs.deputyAnswered); return real(inputs); });
  const s = stateOf(w);
  const typed = accept.gather(s, { ...w.cp(), deputyDrafted: null }, 1).mark;
  const drafted = accept.gather(s, { ...w.cp(), draftSent: true }, 1).mark;
  assert.deepStrictEqual(drafted, typed);
  assert.ok(seen.length >= 2 && seen.every((v) => v === false), JSON.stringify(seen));
  assert.ok(!drafted.why.includes('deputy-answered'));
});

test('AC10.6: the acceptance question\'s held event carries behindVisits and resets the count', async (t) => {
  const { w } = await toAccept(t);
  const zero = { behind: 0, updated: false, conflictFiles: null };
  writeCp(w, { branchVisits: { ...zero, behind: 2 }, branchVisit: { visit: 2, fields: { branchState: 'behind' } } });
  await run(w);
  assert.strictEqual(helds(w).pop().behindVisits, 2);
  const cp = w.cp();
  assert.deepStrictEqual(cp.branchVisits, zero);
  assert.strictEqual(cp.branchVisit, null);
});

// #6957: the acceptance question is the next question after an update the setting pushed, so it says so.
const SETTINGS_ISSUE = 11;
// A first Build visit whose tests fail and whose base passes (a trip back), main moved, and "Branches up to date" on rule 1:
// the second visit's branch is brought up to date before it starts.
async function updatedAtSecondVisit(w) {
  w.issues.set(SETTINGS_ISSUE, goodIssue({ number: SETTINGS_ISSUE, title: 'Engine settings', body: 'text', labels: ['engine-settings'] }));
  w.permissions.boss = 'admin';
  w.comments.push({ number: SETTINGS_ISSUE, id: ++w.commentIds, login: 'boss', type: 'User', body: '/set branches-up-to-date on rule 1' });
  w.queue.push(workerEdit());
  w.testQueue.push(failedOut('not ok 1 - x\n'));
  w.baseQueue.push({});
  const r = await runWith(w, runItem, { deps: { beforeStep: (s, cp) => (checkpoint.phaseOf(cp) === 'implement' && (cp.visit || 1) === 2 ? { end: 'at-second-visit' } : null) } });
  assert.strictEqual(r.end, 'at-second-visit', JSON.stringify(r));
  trunkCommit(w, 't.txt', 'from main\n');
}

test('the acceptance question says the branch was brought up to date before a later visit, and the held move resets it', async (t) => {
  const { w } = await toAccept(t, { prelude: updatedAtSecondVisit });
  const starts = w.events().filter((e) => e.kind === 'started' && e.station === 'build' && e.step === 'implement');
  assert.strictEqual(starts.pop().branchState, 'brought-up-to-date', 'the setting acted before the second visit');
  assert.strictEqual(w.cp().branchVisits.updated, true);
  await run(w);
  const lines = questions(w)[0].body.split('\n');
  assert.ok(lines.includes('its branch was brought up to date with main before this visit'), lines.join('\n'));
  assert.strictEqual(helds(w).pop().text, questions(w)[0].body);
  assert.deepStrictEqual(w.cp().branchVisits, { behind: 0, updated: false, conflictFiles: null });
});

test('the acceptance question names a conflict its last visit found, and says nothing of the branch when no visit did', async (t) => {
  const { w } = await toAccept(t);
  writeCp(w, { branchVisits: { behind: 1, updated: false, conflictFiles: 2 } });
  await run(w);
  const lines = questions(w)[0].body.split('\n');
  assert.ok(lines.includes('its branch conflicts with main in 2 files'), lines.join('\n'));
  assert.ok(!lines.some((l) => l.includes('brought up to date')), lines.join('\n'));
  const { w: plain } = await toAccept(t);
  await run(plain);
  assert.ok(!questions(plain)[0].body.includes('its branch'), questions(plain)[0].body);
});

// ---- the worker's account on the acceptance question (#6954) ----

const CARD_BASE = {
  repoName: 'widgets', number: 7, ask: 1, host: 'github.test', slug: 'acme/widgets', pr: 50, mergeCommit: 'abcdef0123', routeLine: 'Small route · 5 stations, no trip back, no restart · 2 workers',
  yes: [], readings: null, notes: [], filed: [], guarded: { touched: [], allowed: false },
};
const cardLines = (card) => accept.questionText({ ...CARD_BASE, card }).split('\n');

test('AC13.1 AC13.2 AC13.3: the acceptance question gains the Open and Status lines after What changed', () => {
  const card = { did: 'a change.', changed: 'src/a.js', decided: 'the smallest one.', open: 'the pager is untested. #12 stays open.', status: 'partial' };
  const withCard = cardLines(card);
  const at = withCard.findIndex((l) => l.startsWith('What changed:'));
  assert.deepStrictEqual(withCard.slice(at, at + 4), [
    'What changed: a change. (src/a.js)',
    'Left open, in the worker\'s words: "the pager is untested. #12 stays open."',
    'The worker\'s status: partial',
    'Decided along the way: the smallest one.',
  ]);
  // every line of today's question for the same facts is still there, in order
  const today = cardLines({ ...card, open: null, status: null });
  assert.deepStrictEqual(withCard.filter((l) => !l.startsWith('Left open, in the worker') && !l.startsWith('The worker\'s status:')), today);
  assert.deepStrictEqual(cardLines({ ...card, open: null }).filter((l) => l.startsWith('Left open')), []);
  assert.strictEqual(cardLines({ ...card, open: null }).filter((l) => l.startsWith('The worker\'s status:')).length, 1);
  assert.deepStrictEqual(cardLines(null).filter((l) => /^(Left open|The worker's status)/.test(l)), []);
});

test('AC13.3: an {open} naming #12 is neutralized like Did, through the real question', async (t) => {
  const { w } = await toAccept(t);
  const planted = 'Fixes #12 @someone.';
  fs.writeFileSync(path.join(w.itemDir, 'handoff-card.txt'), cardText('done', { open: planted }));
  await run(w);
  const line = questions(w)[0].body.split('\n').find((l) => l.startsWith('Left open, in the worker'));
  assert.ok(line && !/#12/.test(line) && !/@someone/.test(line) && !/fixes/i.test(line), line);
  // the Open text is what the Did text becomes for the same words
  fs.rmSync(path.join(w.itemDir, 'handoff-card.txt'));
  const same = await toAccept(t);
  fs.writeFileSync(path.join(same.w.itemDir, 'handoff-card.txt'), cardText('done').replace('Did: a change.', `Did: ${planted}`));
  await run(same.w);
  const did = questions(same.w)[0].body.split('\n').find((l) => l.startsWith('What changed: '));
  assert.strictEqual(line, `Left open, in the worker's words: "${did.slice('What changed: '.length).replace(/ \(src\/a\.js \(1 line\)\)$/, '')}"`);
});

test('the stand-in\'s comment is unchanged by the card\'s Open and Status', async (t) => {
  const { w } = await toAccept(t);
  const s = makeState({ ctx: w.ctx(), deps: w.deps() });
  const facts = accept.gather(s, w.cp(), 1);
  assert.ok(facts.card.open && facts.card.status, JSON.stringify(facts.card));
  const bare = { ...facts, card: { ...facts.card, open: null, status: null } };
  assert.strictEqual(accept.standInComment(s, facts, 1, 'x'), accept.standInComment(s, bare, 1, 'x'));
});

test('AC1.1: the acceptance held event carries about with the title and the card', async (t) => {
  const { w } = await toAccept(t);
  await run(w);
  const [ev] = helds(w);
  assert.deepStrictEqual(ev.about, { title: 'Do a thing', card: { did: 'a change.', decided: 'the smallest one.', open: 'nothing.', status: 'done' } });
});

test('AC4.1 AC4.2: an acceptance with open notes writes reviewerNote and openNotes; with none, neither key', async (t) => {
  const { w } = await toAccept(t);
  putFindings(w, [listedNote('a'), listedNote('b'), { ...listedNote('fixed since.'), state: 'fixed' }]);
  await run(w);
  const [ev] = helds(w);
  assert.strictEqual(ev.about.reviewerNote, 'a\nb');
  assert.strictEqual(ev.about.openNotes, 2);
  const none = await toAccept(t);
  putFindings(none.w, []);
  await run(none.w);
  const about = helds(none.w)[0].about;
  assert.ok(!('reviewerNote' in about) && !('openNotes' in about), JSON.stringify(about));
});

test('AC15.1: a question found posted after a kill writes about built again from the folder, as without the kill', async (t) => {
  const clean = await toAccept(t);
  await run(clean.w);
  const { w } = await toAccept(t);
  const k = killedAfter(w, (x) => x.method === 'POST' && /\/issues\/7\/comments$/.test(x.path));
  await run(w, { ctx: { github: k.github } }).catch(() => null);
  assert.strictEqual(k.state.kills, 1, 'the kill happened');
  assert.strictEqual(helds(w).length, 0, 'killed before the move');
  await run(w);
  assert.strictEqual(questions(w).length, 1, 'found by its marker, not posted again');
  assert.deepStrictEqual(helds(w)[0].about, helds(clean.w)[0].about);
});

// ---- the medium route's Review line (#7024, AC4.2 AC8.1 AC10.1) ----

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
