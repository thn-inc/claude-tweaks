'use strict';
// Edit left for the maintainer (#7019): the Left-for-you lines at Accept, and the steps after an accept, over the engine world
// (real git, fake GitHub).
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const LIB = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib');
const checkpoint = require(path.join(LIB, 'engine', 'checkpoint'));
const accept = require(path.join(LIB, 'engine', 'accept'));
const claim = require(path.join(LIB, 'engine', 'claim'));
const fs = require('node:fs');
const { readText } = require('../../helpers/read-skill');
const { cardText, SLUG, MACHINE, MACHINE_ID } = require('./engine-world');
const { toAccept, toAcceptWithEdit, needsCard, EDIT_WORDS, run, questions, writeCp, answer, replies, decideds, isReopen, killedAfter, isReplyPost, ACCEPTED_END, runOn, sentBacks, isClaimWrite, untilOf } = require('./accept-fixture');

const EXPLAIN = '  No done-when line depends on it. After accept this issue stays open, labelled `edit-left`, until you close it.';

test('AC1.1: with the setting line on at admission and a card naming a github edit no done-when line depends on, the question carries the two lines after the Review line', async (t) => {
  const { w } = await toAcceptWithEdit(t);
  await run(w);
  const lines = questions(w)[0].body.split('\n');
  const review = lines.findIndex((l) => l.startsWith('Review: '));
  assert.ok(review > 0, lines.join('\n'));
  assert.deepStrictEqual(lines.slice(review + 1, review + 3), [
    'Left for you, which no worker may do: mark the digest entry #1426 as done by this item (an edit on GitHub).',
    EXPLAIN,
  ]);
  assert.deepStrictEqual(w.cp().askedEdits, [EDIT_WORDS], 'the question records the edits it showed');
  assert.ok(!w.cp().editLeft, 'nothing is carried out before the accept');
});

test('AC2.1: the same item with the setting line absent at admission gets today\'s question, byte for byte', async (t) => {
  const plain = await toAccept(t);
  await run(plain.w);
  const off = await toAcceptWithEdit(t, { wider: false });
  await run(off.w);
  // the two worlds differ only in the merge commit their own git made
  const body = (got) => questions(got.w)[0].body.split(got.sha7).join('<sha>');
  assert.strictEqual(body(off), body(plain));
  assert.ok(!body(off).includes('Left for you'));
  assert.deepStrictEqual(off.w.cp().askedEdits, []);
});

test('the Left-for-you words keep their issue references and make an @ mention inert, in the question and in the record', async (t) => {
  const { w } = await toAcceptWithEdit(t, { words: 'tell @someone that #1426 is done' });
  await run(w);
  const line = questions(w)[0].body.split('\n').find((l) => l.startsWith('Left for you'));
  assert.ok(line.includes('#1426'), line);
  assert.ok(line.includes('@\u200Bsomeone') && !line.includes('@someone'), line);
  // the record is the helper's own output (holds.quiet only runs over the posted question)
  assert.ok(w.cp().askedEdits[0].includes('#1426') && w.cp().askedEdits[0].includes('@\u200Bsomeone'), JSON.stringify(w.cp().askedEdits));
});

test('a failed read of the edits at ask time is a fault at accept · ask: nothing is posted or recorded, and the next pass asks with its Left-for-you line', async (t) => {
  const { w } = await toAcceptWithEdit(t);
  const comments = w.comments.length;
  // editsLeftOf's first read; the question's other reads of admit.json (about.js) already tolerate a throw, so only the edits read fails
  const m = t.mock.method(checkpoint, 'readAdmit', () => { throw new Error('unreadable'); });
  await assert.rejects(run(w), (err) => err.where && err.where.station === 'accept' && err.where.step === 'ask' && err.message.includes('the edits left for you could not be read, so the acceptance question is not asked yet'));
  m.mock.restore();
  assert.strictEqual(w.comments.length, comments, 'nothing is posted');
  assert.ok(!w.cp().question, 'no question is recorded');
  assert.ok(!Array.isArray(w.cp().askedEdits), 'no askedEdits is recorded');
  await run(w);
  assert.strictEqual(questions(w).length, 1);
  assert.ok(questions(w)[0].body.split('\n').includes(`Left for you, which no worker may do: ${EDIT_WORDS} (an edit on GitHub).`), questions(w)[0].body);
  assert.deepStrictEqual(w.cp().askedEdits, [EDIT_WORDS]);
});

test('AC3.1: two different github edits, one named twice, give two Left-for-you lines and one explanation line; other needs give none', () => {
  const a = needsCard('add the label docs to #12');
  const b = needsCard('close #13 as done');
  const edits = accept.collectEdits([a, b, a, cardText('done'), needsCard('label #14', 'yes'), null]);
  assert.deepStrictEqual(edits, ['add the label docs to #12', 'close #13 as done']);
  assert.deepStrictEqual(accept.leftForYouLines(edits), [
    'Left for you, which no worker may do: add the label docs to #12 (an edit on GitHub).',
    'Left for you, which no worker may do: close #13 as done (an edit on GitHub).',
    EXPLAIN,
  ]);
  assert.deepStrictEqual(accept.leftForYouLines([]), []);
  const network = cardText('done').replace('\nSTATUS: done', '\nNeeds: network to add the package `yaml`\nSTATUS: done');
  assert.deepStrictEqual(accept.collectEdits([network]), []);
  assert.deepStrictEqual(accept.leftForYouOf(['x', ...accept.leftForYouLines(edits), 'Left for you, which no worker may do: no tail'].join('\r\n')), edits);
});

test('the edit\'s words pass the model-words path: a path of the engine folder shows as <engine folder>, never the path', async (t) => {
  const { w } = await toAcceptWithEdit(t);
  checkpoint.writeCard(w.itemDir, needsCard(`attach ${path.join(w.dir, 'allowance.json')} to #9`));
  await run(w);
  const line = questions(w)[0].body.split('\n').find((l) => l.startsWith('Left for you'));
  assert.ok(line.includes('engine folder'), line); // the scrubber's <engine folder>, its < escaped as every < of a model's text
  assert.ok(!line.includes(w.dir), line);
});

test('a long edit is cut whole: an escape or an astral character at the 200 boundary is never split', async (t) => {
  const escape = await toAcceptWithEdit(t, { words: `${'a'.repeat(198)}<b>` });
  await run(escape.w);
  const [shown] = escape.w.cp().askedEdits;
  assert.ok(!/&[#\w]*$/.test(shown), shown); // no half of the &lt; escape
  const astral = await toAcceptWithEdit(t, { words: `${'a'.repeat(199)}\u{1F600}b` });
  await run(astral.w);
  const [words] = astral.w.cp().askedEdits;
  assert.ok(words.isWellFormed(), 'no lone surrogate');
  assert.ok(words.endsWith('\u{1F600}'), words.slice(-4));
});

test('a resume that finds its question posted records the edits that question shows, not a fresh read', async (t) => {
  const { w } = await toAcceptWithEdit(t);
  await run(w);
  assert.deepStrictEqual(w.cp().askedEdits, [EDIT_WORDS]);
  // a kill after the post, before the move: the checkpoint is as before the question, and the card has changed since
  writeCp(w, { question: null, asked: 0, askedEdits: null });
  checkpoint.writeCard(w.itemDir, needsCard('close #99 as done'));
  await run(w);
  assert.strictEqual(questions(w).length, 1, 'the posted question is found, not posted again');
  assert.deepStrictEqual(w.cp().askedEdits, [EDIT_WORDS]);
});

const ONE = 'Carried out: /answer accept. One edit is left for you; this issue stays open until you close it.';
const MARK = '<!-- engine-reply widgets#7 q1-accept-edit-left -->';
const isEditLeftPost = (x) => x.method === 'POST' && /\/issues\/7\/labels$/.test(x.path) && x.fields['labels[]'] === 'edit-left';
const isEditLeftOff = (x) => x.method === 'DELETE' && /\/issues\/7\/labels\/edit-left$/.test(x.path);
const isReadyOff = (x) => x.method === 'DELETE' && /\/issues\/7\/labels\/ready$/.test(x.path);
const claimState = (w) => claim.readClaim({ github: w.github, slug: SLUG, number: 7, host: MACHINE, machine: MACHINE_ID, now: () => new Date(w.now) }).state;
// The world's GitHub with only the edit-left label refused: a 403, as GitHub answers a token without the permission.
const refuseEditLeft = (w) => ({ ...w.github, api: (args, call) => (args.includes('labels[]=edit-left') ? { stdout: '', failure: 'http', status: 403, error: 'HTTP 403' } : w.github.api(args, call)) });
// A kill right after the checkpoint write that records `step`: the write lands, then the run dies.
function killAfterStep(t, step) {
  const real = checkpoint.writeCheckpoint;
  const state = { kills: 0 };
  const m = t.mock.method(checkpoint, 'writeCheckpoint', (item, value, now) => {
    const out = real(item, value, now);
    if (state.kills === 0 && value && value.editLeft && value.editLeft.step === step) { state.kills += 1; throw new Error('killed here'); }
    return out;
  });
  state.restore = () => m.mock.restore();
  return state;
}
async function askedWithEdit(t) {
  const got = await toAcceptWithEdit(t);
  await run(got.w);
  answer(got.w, '/answer accept');
  return got;
}

test('AC7.1 AC6.1: after /answer accept the engine posts its one reply; the issue is open, keeps ready, carries edit-left, and no live claim stands on it', async (t) => {
  const { w } = await askedWithEdit(t);
  assert.deepStrictEqual(await run(w), ACCEPTED_END);
  assert.deepStrictEqual(replies(w).map((c) => c.body), [`${ONE}\n${MARK}`]);
  assert.ok(!w.comments.some((c) => c.body.startsWith('Accepted. #7 is done.')), 'no "done" reply beside it');
  const issue = w.issues.get(7);
  assert.strictEqual(issue.state, 'OPEN');
  assert.ok(issue.labels.includes('edit-left') && issue.labels.includes('ready'), issue.labels.join(', '));
  assert.strictEqual(claimState(w), 'absent');
  assert.deepStrictEqual(w.cp().editLeft, { edits: [EDIT_WORDS], step: 'replied' });
  assert.strictEqual(w.cp().verdict, 'accept');
  const d = decideds(w).filter((e) => e.decision === 'accept');
  assert.strictEqual(d.length, 1);
  assert.strictEqual(d[0].editsLeft, 1);
  assert.ok(!JSON.stringify(d[0]).includes(EDIT_WORDS), 'the words are not on the event');
  await run(w); // a pass in the window posts and writes nothing more
  assert.strictEqual(replies(w).length, 1);
  assert.strictEqual(w.writes.filter(isEditLeftPost).length, 1);
});

test('AC3.1: an accept whose recorded edits are two replies that 2 edits are left', async (t) => {
  const { w } = await askedWithEdit(t);
  writeCp(w, { askedEdits: ['add the label docs to #12', 'close #13 as done'] });
  assert.deepStrictEqual(await run(w), ACCEPTED_END);
  assert.deepStrictEqual(replies(w).map((c) => c.body.split('\n')[0]), ['Carried out: /answer accept. 2 edits are left for you; this issue stays open until you close it.']);
  assert.deepStrictEqual(w.cp().editLeft.edits, ['add the label docs to #12', 'close #13 as done']);
});

test('Planning Decision 4: the accept carries out the edits the question showed, not the card as it is at the accept', async (t) => {
  const { w } = await askedWithEdit(t);
  fs.writeFileSync(path.join(w.itemDir, 'handoff-card.txt'), needsCard('close #99 as done'));
  assert.deepStrictEqual(await run(w), ACCEPTED_END);
  assert.deepStrictEqual(w.cp().editLeft.edits, [EDIT_WORDS]);
});

test('Planning Decision 4: an edits read that failed at ask time loses no edit: the question the next pass asks carries it out at the accept', async (t) => {
  const { w } = await toAcceptWithEdit(t);
  const m = t.mock.method(checkpoint, 'readAdmit', () => { throw new Error('unreadable'); });
  await run(w).catch(() => null);
  m.mock.restore();
  await run(w);
  answer(w, '/answer accept');
  assert.deepStrictEqual(await run(w), ACCEPTED_END);
  assert.strictEqual(w.issues.get(7).state, 'OPEN');
  assert.deepStrictEqual(w.cp().editLeft, { edits: [EDIT_WORDS], step: 'replied' });
  assert.strictEqual(decideds(w).find((e) => e.decision === 'accept').editsLeft, 1);
});

test('Planning Decision 3: a plain accept\'s decided event carries editsLeft 0', async (t) => {
  const { w } = await toAccept(t);
  await run(w);
  assert.deepStrictEqual(w.cp().askedEdits, []);
  answer(w, '/answer accept');
  assert.deepStrictEqual(await run(w), ACCEPTED_END);
  assert.strictEqual(decideds(w).find((e) => e.decision === 'accept').editsLeft, 0);
  assert.ok(!w.cp().editLeft);
});

test('AC4.3: a failed label add leaves the issue closed, records no step and replies nothing; the next pass labels, reopens, releases and replies once', async (t) => {
  const { w } = await askedWithEdit(t);
  await assert.rejects(run(w, { ctx: { github: refuseEditLeft(w) } }), (err) => err.where && err.where.station === 'accept' && err.where.step === 'ask' && /edit-left could not be put on/.test(err.message));
  assert.strictEqual(w.issues.get(7).state, 'CLOSED');
  assert.ok(!w.issues.get(7).labels.includes('edit-left'));
  assert.deepStrictEqual(w.cp().editLeft, { edits: [EDIT_WORDS], step: null });
  assert.deepStrictEqual([replies(w).length, w.writes.filter(isReopen).length], [0, 0]);
  assert.deepStrictEqual(await run(w), ACCEPTED_END);
  assert.deepStrictEqual([w.issues.get(7).state, w.cp().editLeft.step, replies(w).length], ['OPEN', 'replied', 1]);
  assert.strictEqual(decideds(w).filter((e) => e.decision === 'accept').length, 1, 'the accept is carried out once');
});

test('AC4.1: a kill after the label step: the rerun reopens the issue, releases the claim and replies once', async (t) => {
  const { w } = await askedWithEdit(t);
  const kill = killAfterStep(t, 'labelled');
  await run(w).catch(() => null);
  kill.restore();
  assert.strictEqual(kill.kills, 1, 'the kill happened');
  assert.deepStrictEqual([w.cp().editLeft.step, w.issues.get(7).state], ['labelled', 'CLOSED']);
  assert.deepStrictEqual(await run(w), ACCEPTED_END);
  assert.deepStrictEqual([w.writes.filter(isEditLeftPost).length, w.writes.filter(isReopen).length, replies(w).length], [1, 1, 1]);
  assert.deepStrictEqual([w.cp().editLeft.step, w.issues.get(7).state, claimState(w)], ['replied', 'OPEN', 'absent']);
});

test('AC4.2: a kill after the reopen step: the rerun releases and replies once', async (t) => {
  const { w } = await askedWithEdit(t);
  const kill = killAfterStep(t, 'reopened');
  await run(w).catch(() => null);
  kill.restore();
  assert.strictEqual(kill.kills, 1, 'the kill happened');
  assert.deepStrictEqual([w.cp().editLeft.step, w.issues.get(7).state, replies(w).length], ['reopened', 'OPEN', 0]);
  assert.deepStrictEqual(await run(w), ACCEPTED_END);
  assert.deepStrictEqual([w.writes.filter(isReopen).length, replies(w).length, claimState(w), w.cp().editLeft.step], [1, 1, 'absent', 'replied']);
});

test('a kill right after the label write, before its record: the rerun puts it on again harmlessly and reopens and replies once', async (t) => {
  const { w } = await askedWithEdit(t);
  const k = killedAfter(w, isEditLeftPost);
  await run(w, { ctx: { github: k.github } }).catch(() => null);
  assert.strictEqual(k.state.kills, 1, 'the kill happened');
  assert.strictEqual(w.cp().editLeft.step, null);
  assert.deepStrictEqual(await run(w), ACCEPTED_END);
  assert.deepStrictEqual([w.writes.filter(isReopen).length, replies(w).length], [1, 1]);
});

test('a kill after the reply was posted and before its record: the rerun finds it by its marker and posts no second one', async (t) => {
  const { w } = await askedWithEdit(t);
  const k = killedAfter(w, isReplyPost(ONE));
  await run(w, { ctx: { github: k.github } }).catch(() => null);
  assert.strictEqual(k.state.kills, 1, 'the kill happened');
  assert.strictEqual(w.cp().editLeft.step, 'released');
  assert.deepStrictEqual(await run(w), ACCEPTED_END);
  assert.deepStrictEqual([replies(w).length, w.cp().editLeft.step], [1, 'replied']);
});

test('a claim another run wrote on the reopened issue stops the release step: a fault at accept · ask, nothing replied, the step kept at reopened', async (t) => {
  const { w } = await askedWithEdit(t);
  const kill = killAfterStep(t, 'reopened');
  await run(w).catch(() => null);
  kill.restore();
  const other = claim.claimIssue({ github: w.github, slug: SLUG, number: 7, runId: '2026-12-13T090000-session-7', now: () => new Date(w.now), host: 'other-host', machine: 'other-machine' });
  assert.ok(other.ok, JSON.stringify(other));
  await assert.rejects(run(w), (err) => err.where && err.where.station === 'accept' && err.where.step === 'ask' && /claim could not be released/.test(err.message));
  assert.deepStrictEqual([w.cp().editLeft.step, replies(w).length], ['reopened', 0]);
});

test('Planning Decision 6: an issue the maintainer closed by hand after the label step is not opened again; the release and the reply still run', async (t) => {
  const { w } = await askedWithEdit(t);
  const kill = killAfterStep(t, 'labelled');
  await run(w).catch(() => null);
  kill.restore();
  assert.strictEqual(kill.kills, 1, 'the kill happened');
  // the merge's close, then the maintainer reopened it and closed it again by hand: the latest closed event is his, with no commit
  w.events_.push({ id: ++w.eventIds, event: 'reopened', actor: { login: 'boss', type: 'User' }, created_at: new Date(w.now).toISOString(), number: 7 });
  w.events_.push({ id: ++w.eventIds, event: 'closed', actor: { login: 'boss', type: 'User' }, created_at: new Date(w.now).toISOString(), number: 7 });
  assert.deepStrictEqual(await run(w), ACCEPTED_END);
  assert.strictEqual(w.writes.filter(isReopen).length, 0, 'no reopen');
  assert.strictEqual(w.issues.get(7).state, 'CLOSED');
  assert.deepStrictEqual(replies(w).map((c) => c.body), [`${ONE}\n${MARK}`], 'the reply text is unchanged');
  assert.deepStrictEqual([claimState(w), w.cp().editLeft.step], ['absent', 'replied']);
});

test('Planning Decision 6: a pull request merged by hand closed the issue under the person\'s login with the merge commit: the issue is opened again', async (t) => {
  const got = await toAcceptWithEdit(t);
  const { w } = got;
  const merge = w.events_.filter((e) => e.event === 'closed' && e.number === 7).pop();
  merge.actor = { login: 'boss', type: 'User' };
  await run(w);
  answer(w, '/answer accept');
  assert.deepStrictEqual(await run(w), ACCEPTED_END);
  assert.deepStrictEqual([w.writes.filter(isReopen).length, w.issues.get(7).state], [1, 'OPEN']);
});

test('Planning Decision 2: a window change after an edit-left accept takes edit-left off and clears editLeft once its claim and reopen stand', async (t) => {
  const { w } = await askedWithEdit(t);
  await run(w);
  w.writes.length = 0; // one ordered log of the change's writes from here: the claim, the reopen and the label removal in it
  answer(w, '/answer change handle the empty list too');
  assert.strictEqual((await runOn(w)).end, 'at-build');
  const claimAt = w.writes.findIndex(isClaimWrite);
  const reopenAt = w.writes.findIndex(isReopen);
  const offAt = w.writes.findIndex(isEditLeftOff);
  assert.ok(claimAt >= 0 && reopenAt > claimAt && offAt > reopenAt, `claim ${claimAt}, reopen ${reopenAt}, edit-left off ${offAt}`);
  assert.ok(!w.issues.get(7).labels.includes('edit-left'));
  assert.deepStrictEqual([w.cp().editLeft ?? null, w.cp().askedEdits ?? null], [null, null]);
  assert.strictEqual(sentBacks(w).length, 1);
});

test('Planning Decision 2: a refused window change (no auto:build grant) leaves edit-left and editLeft as they were', async (t) => {
  const { w } = await askedWithEdit(t);
  await run(w);
  w.issues.get(7).labels = w.issues.get(7).labels.filter((l) => l !== 'auto:build');
  answer(w, '/answer change handle the empty list too');
  await runOn(w);
  assert.ok(w.issues.get(7).labels.includes('edit-left'));
  assert.deepStrictEqual(w.cp().editLeft, { edits: [EDIT_WORDS], step: 'replied' });
  assert.ok(!w.labels.some((l) => l.method === 'DELETE' && l.label === 'edit-left'));
});

test('Planning Decision 2: a window take-out after an edit-left accept claims the issue before edit-left comes off, keeps ready, clears editLeft, then cuts the revert', async (t) => {
  const { w } = await askedWithEdit(t);
  await run(w);
  w.writes.length = 0; // one ordered log of the take-out's writes from here
  answer(w, '/answer take-out it broke the empty list');
  await run(w).catch(() => null); // the revert's own steps may wait on CI here; this test reads only what came before them
  const claimAt = w.writes.findIndex(isClaimWrite);
  const offAt = w.writes.findIndex(isEditLeftOff);
  assert.ok(claimAt >= 0 && offAt > claimAt, `claim (${claimAt}) before edit-left off (${offAt})`);
  assert.ok(!w.writes.some(isReadyOff), 'ready comes off only at the take-out\'s own merged step');
  const labels = w.issues.get(7).labels;
  assert.ok(!labels.includes('edit-left') && labels.includes('ready'), labels.join(', '));
  assert.strictEqual(claimState(w), 'own');
  assert.strictEqual(w.cp().editLeft ?? null, null);
  assert.ok(w.cp().takeOut, 'the take-out is cut');
});

test('Planning Decision 2: a kill inside the window take-out, after the claim and before edit-left comes off: the rerun adopts the claim, takes edit-left off, clears editLeft and cuts the revert', async (t) => {
  const { w } = await askedWithEdit(t);
  await run(w);
  w.writes.length = 0;
  answer(w, '/answer take-out it broke the empty list');
  const k = killedAfter(w, isClaimWrite);
  await run(w, { ctx: { github: k.github } }).catch(() => null);
  assert.strictEqual(k.state.kills, 1, 'the kill happened');
  // between the claim and the removal the issue is open, ready, still carrying edit-left and claimed: the engine's, never a queue's pick
  const between = w.issues.get(7);
  assert.strictEqual(between.state, 'OPEN');
  assert.ok(between.labels.includes('ready') && between.labels.includes('edit-left'), between.labels.join(', '));
  assert.strictEqual(claimState(w), 'own');
  assert.deepStrictEqual(w.cp().editLeft, { edits: [EDIT_WORDS], step: 'replied' });
  await run(w).catch(() => null); // the revert's own steps may wait on CI here; this test reads only what came before them
  assert.strictEqual(w.writes.filter(isClaimWrite).length, 1, 'the claim is adopted, not written again');
  const labels = w.issues.get(7).labels;
  assert.ok(!labels.includes('edit-left') && labels.includes('ready'), labels.join(', '));
  assert.strictEqual(w.cp().editLeft ?? null, null);
  assert.ok(w.cp().takeOut, 'the take-out is cut');
});

test('a window take-out after an edit-left accept whose revert cannot be cut asks once more, the issue claimed and ready kept; accept on that question puts edit-left back on and releases the claim', async (t) => {
  const { w, mergeCommit } = await askedWithEdit(t);
  await run(w);
  // main lacks the change already: the revert would change nothing, so the take-out asks once more
  w.sh(w.seed, 'revert', '--no-edit', mergeCommit);
  w.sh(w.seed, 'push', 'origin', 'trunk');
  answer(w, '/answer take-out it broke the empty list');
  const r = await run(w);
  assert.deepStrictEqual([r.end, r.reason], ['held', 'accept'], JSON.stringify(r));
  let issue = w.issues.get(7);
  assert.strictEqual(issue.state, 'OPEN');
  assert.ok(issue.labels.includes('ready') && !issue.labels.includes('edit-left'), issue.labels.join(', '));
  assert.strictEqual(claimState(w), 'own', 'the issue is the engine\'s while the second question stands');
  assert.deepStrictEqual([w.cp().editLeft ?? null, w.cp().askedEdits, w.cp().question.offers], [null, [EDIT_WORDS], ['change', 'accept']]);
  answer(w, '/answer accept');
  assert.deepStrictEqual(await run(w), ACCEPTED_END);
  issue = w.issues.get(7);
  assert.strictEqual(issue.state, 'OPEN');
  assert.ok(issue.labels.includes('edit-left') && issue.labels.includes('ready'), issue.labels.join(', '));
  assert.strictEqual(claimState(w), 'absent');
  assert.deepStrictEqual(w.cp().editLeft, { edits: [EDIT_WORDS], step: 'replied' });
  assert.deepStrictEqual(replies(w).filter((c) => c.body.endsWith('<!-- engine-reply widgets#7 q2-accept-edit-left -->')).map((c) => c.body.split('\n')[0]), [ONE]);
});

const keptLines = (w) => { const f = path.join(w.dir, 'edits-left.jsonl'); return fs.existsSync(f) ? fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []; };

test('the window\'s close keeps the edits in edits-left.jsonl before the folder goes: one line { repo, item, edits, at }', async (t) => {
  const { w } = await askedWithEdit(t);
  await run(w);
  assert.deepStrictEqual(keptLines(w), [], 'nothing is kept while the folder is');
  w.now = untilOf(w) + 1000;
  assert.deepStrictEqual(await run(w), ACCEPTED_END);
  assert.ok(!fs.existsSync(w.itemDir), 'the item\'s folder is removed');
  assert.deepStrictEqual(keptLines(w), [{ repo: SLUG, item: 7, edits: [EDIT_WORDS], at: new Date(w.now).toISOString() }]);
  assert.deepStrictEqual(accept.keptEditsLeft(w.dir, SLUG, 7), [EDIT_WORDS]);
});

test('keptEditsLeft reads edits-left.jsonl in file order: the later line for an item wins, whatever its at says', (t) => {
  const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'edits-kept-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const line = (o) => `${JSON.stringify(o)}\n`;
  fs.writeFileSync(path.join(dir, 'edits-left.jsonl'), [
    line({ repo: SLUG, item: 7, edits: ['the first words'], at: '2026-12-20T00:00:00.000Z' }),
    line({ repo: SLUG, item: 8, edits: ['another item'], at: '2026-12-10T00:00:00.000Z' }),
    line({ repo: SLUG, item: 7, edits: ['the later words'], at: '2026-12-01T00:00:00.000Z' }),
  ].join(''));
  assert.deepStrictEqual(accept.keptEditsLeft(dir, SLUG, 7), ['the later words']);
  assert.deepStrictEqual(accept.keptEditsLeft(dir, SLUG, 9), []);
  assert.deepStrictEqual([...accept.keptEditsByItem(dir)], [[`${SLUG}#7`, ['the later words']], [`${SLUG}#8`, ['another item']]]);
});

test('a plain accept\'s window close keeps no line', async (t) => {
  const { w } = await toAccept(t);
  await run(w);
  answer(w, '/answer accept');
  await run(w);
  w.now = untilOf(w) + 1000;
  assert.deepStrictEqual(await run(w), ACCEPTED_END);
  assert.deepStrictEqual(keptLines(w), []);
});

test('a failed keep is said on the terminal and the item still finishes, its folder removed', async (t) => {
  const { w } = await askedWithEdit(t);
  await run(w);
  fs.mkdirSync(path.join(w.dir, 'edits-left.jsonl')); // a directory in the file's place: the append fails
  w.now = untilOf(w) + 1000;
  assert.deepStrictEqual(await run(w), ACCEPTED_END);
  assert.ok(!fs.existsSync(w.itemDir), 'the item\'s folder is removed');
  // the line names the error's path, so under a long engine folder the terminal's cut can take its tail: only its start is asserted
  assert.ok(w.lines.some((l) => l.startsWith('#7 the edits left for you could not be kept (')), w.lines.join('\n'));
});

test('editsLeftOf: a missing admit.json is not wider: no edits, not a failed read', (t) => {
  const itemDir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'edits-left-'));
  t.after(() => fs.rmSync(itemDir, { recursive: true, force: true }));
  assert.strictEqual(checkpoint.readAdmit(itemDir), null);
  assert.deepStrictEqual(accept.editsLeftOf({ itemDir, scrub: (x) => x }), []);
});

test('AC6.1 AC6.2: merge.js still opens its pull request with Closes #{n}.; the reopen in accept.js names "Parts of an order" beside it', () => {
  assert.ok(readText(path.join(LIB, 'engine', 'merge.js')).includes('Closes #${s.number}.\\n\\nOpened by the engine at Merge'), 'the closing line is kept');
  const src = readText(path.join(LIB, 'engine', 'accept.js')).split('\n');
  const start = src.findIndex((l) => /^(async )?function editLeftSteps\(/.test(l));
  assert.ok(start > 0, 'editLeftSteps is defined');
  const at = src.findIndex((l, i) => i > start && l.includes('pulls.reopenIssue('));
  assert.ok(at > start, 'editLeftSteps reopens the issue');
  assert.ok(src.slice(Math.max(start, at - 4), at).some((l) => l.trim().startsWith('//') && l.includes('Parts of an order')), src.slice(at - 4, at + 1).join('\n'));
});

test('the label catalog carries edit-left, LABEL_BOOTSTRAP_VERSION was bumped past 14 with it, and work-record.md gives it a taxonomy row, so a repository stamped at 14 creates the label', () => {
  const { LABELS } = require(path.join(LIB, 'issues', 'record-vocabulary'));
  const shared = path.join(__dirname, '..', '..', '..', 'plugin', 'skills', '_shared');
  const bootstrap = readText(path.join(shared, 'label-bootstrap.md'));
  const fence = bootstrap.match(/## Canonical LABELS_JSON[\s\S]*?```js\n([\s\S]*?)\n```/);
  assert.ok(fence, 'the canonical LABELS_JSON fence must resolve');
  const row = JSON.parse(fence[1]).find(([name]) => name === LABELS.EDIT_LEFT);
  assert.ok(row, 'label-bootstrap.md must carry edit-left in LABELS_JSON');
  assert.ok(row[1].length <= 100, row[1]);
  const m = bootstrap.match(/current value: `(\d+)`/);
  assert.ok(m, 'LABEL_BOOTSTRAP_VERSION current-value literal not found');
  assert.ok(Number(m[1]) >= 15, `expected LABEL_BOOTSTRAP_VERSION >= 15, got ${m[1]}`);
  const taxonomy = readText(path.join(shared, 'work-record.md')).split('\n').find((l) => l.startsWith('| ') && l.includes('| `edit-left` |'));
  assert.ok(taxonomy, 'work-record.md must carry an edit-left taxonomy row');
  assert.ok(taxonomy.includes('| `' + row[2] + '` |'), 'the taxonomy row names the catalog colour');
});
