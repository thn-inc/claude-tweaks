'use strict';
// The Accept station's take-out (#6387): the revert pull request, what a hand merge leaves on main, a take-out that cannot land and the revert
// pull request after its open, over the engine world (real git, fake GitHub). A sibling of accept.test.js (tests/run-tests-shard.test.js); the
// world set-up is accept-fixture.js.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const LIB = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib');
const { PUSH_REFUSED_SUFFIX } = require(path.join(LIB, 'engine', 'item-state'));
const accept = require(path.join(LIB, 'engine', 'accept'));
const checkpoint = require(path.join(LIB, 'engine', 'checkpoint'));
const { MAX_AGE_MS } = require(path.join(LIB, 'engine', 'allowance'));
const { WORDS, NOTE_MAX } = require(path.join(LIB, 'engine', 'answers'));
const question = require(path.join(LIB, 'engine', 'question'));
const { LABELS } = require(path.join(LIB, 'issues', 'record-vocabulary'));
const { accepted, untilOf, watchCp, turned, PR, helds, decideds, replies, SUPERSEDED, isClaimWrite, isReopen, isRevertDelete, runOn, runOut, isMergeCall, TAKEN_OUT, closings, stoppeds, askedTakeOut, againQuestions, takeOutAt, writeCp, run, answer, asked, LIMIT_NOTES, NOTE_REFUSAL } = require('./accept-fixture');

// ---- take-out <note> ----

const REVERT_REF = 'refs/heads/revert/7-1:refs/heads/revert/7-1';
const revertPushes = (w) => w.pushes.filter((p) => p.args.includes(REVERT_REF));
const isPullOpen = (x) => x.method === 'POST' && x.path === 'repos/acme/widgets/pulls';
const isReadyOff = (x) => x.method === 'DELETE' && x.path === `repos/acme/widgets/issues/7/labels/${encodeURIComponent(LABELS.READY)}`;
// What a take-out writes, counted across every run of it.
function takeOutCounts(w) {
  return {
    pushes: revertPushes(w).length, opens: w.writes.filter(isPullOpen).length, merges: w.writes.filter(isMergeCall).length,
    reopens: w.writes.filter(isReopen).length, readyOff: w.writes.filter(isReadyOff).length, closings: closings(w).length,
    // the engine's replies besides the closing comment and the acceptance's own: a take-out posts no stray one
    strays: replies(w).filter((c) => !closings(w).includes(c) && !c.body.startsWith('Accepted. #7')).length,
  };
}
const ONCE = { pushes: 1, opens: 1, merges: 1, reopens: 1, readyOff: 1, closings: 1, strays: 0 };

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
  // the answer's one reply is the closing comment; beside it the end posts the worker's card (#6955), once
  const isCard = (x) => x.body.split('\n').pop() === '<!-- engine-card widgets#7 -->';
  assert.strictEqual(w.comments.slice(comments).filter((x) => x.login === 'engine-bot' && isCard(x)).length, 1);
  const said = w.comments.slice(comments).filter((x) => x.login === 'engine-bot' && !isCard(x));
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
  assert.deepStrictEqual(lines.slice(1, 3), AGAIN_HEAD_LINES);
  assert.deepStrictEqual(lines.slice(3, 5), AGAIN_LINES);
  assertAgainBlock(w, q);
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
  assert.strictEqual(kills, 1, 'the kill happened');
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

const AGAIN_LINES = [
  '  /answer change <note>       have a build undo it, with your note',
  '  /answer accept              leave it in',
];
// The two lines storyboard 9's question carries before its offers: the mark and the note limit (#6808).
const AGAIN_HEAD_LINES = [
  'Needs reading: yes (not the acceptance question)',
  'A note is at most ' + NOTE_MAX.toLocaleString('en-US') + ' characters; a longer one is not carried out and the question stays open.',
];
// The held event of the question asked again carries the block its comment prints.
function assertAgainBlock(w, q) {
  const ev = helds(w).pop();
  assert.deepStrictEqual(ev.question, {
    rule: 'change, with a note, to have a build undo it; accept, to leave it in.',
    answers: [
      { word: 'change', usage: WORDS.change.usage, effect: WORDS.change.again },
      { word: 'accept', usage: WORDS.accept.usage, effect: WORDS.accept.again },
    ],
    usual: null, usualWhy: null, needsReading: true, why: ['not-the-acceptance'], markText: 'not the acceptance question',
    standIn: 'not-handed-over', standInText: 'no stand-in answers this kind of question', noteMax: NOTE_MAX,
  });
  const offerLines = q.body.split('\n').filter((l) => l.startsWith('  /answer '));
  assert.deepStrictEqual(ev.question.answers.map((r) => `  ${r.usage.padEnd(28)}${r.effect}`), offerLines, 'the block rows are the posted offer lines');
  assert.ok(!q.body.includes('It came to you because'), 'no stand-in line');
  assert.ok(!/usual answer/i.test(q.body), 'no usual-answer line');
}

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
  assert.deepStrictEqual(lines.slice(1, 3), AGAIN_HEAD_LINES);
  assert.deepStrictEqual(lines.slice(3, 5), AGAIN_LINES);
  assertAgainBlock(w, q);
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

test('AC5.1: the take-out\'s second question writes about with the title and the card, or card: null', async (t) => {
  for (const noCard of [false, true]) {
    const { w } = await askedTakeOut(t);
    trunkMovesOn(w);
    if (noCard) fs.rmSync(path.join(w.itemDir, 'handoff-card.txt'));
    answer(w, '/answer take-out it broke the empty list');
    await runOut(w);
    const about = helds(w).pop().about;
    assert.deepStrictEqual(about, noCard
      ? { title: 'Do a thing', card: null }
      : { title: 'Do a thing', card: { did: 'a change.', decided: 'the smallest one.', open: 'nothing.', status: 'done' } });
  }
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
  assert.deepStrictEqual(lines.slice(1, 3), AGAIN_HEAD_LINES);
  assert.deepStrictEqual(lines.slice(3, 5), AGAIN_LINES);
  assertAgainBlock(w, q);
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

const AGAIN_BLOCK = question.block({
  rule: '', rows: [], mark: { needsReading: true, why: ['not-the-acceptance'] }, usual: null, usualWhy: null, standIn: 'not-handed-over', standInText: '', noteMax: NOTE_MAX, markText: 'not the acceptance question',
});

test('the merges that changed the same lines are named #19, #19 and #23, #19, #23 and #31; none named is other changes on main', () => {
  const text = (merges) => accept.againText({ repoName: 'widgets', number: 7, ask: 2, why: { kind: 'unclean', merges }, block: AGAIN_BLOCK }).split('\n')[0];
  const tail = ' changed the same lines since.';
  const head = 'The merge of #7 can no longer be taken out cleanly: ';
  assert.strictEqual(text(['#19']), `${head}#19${tail}`);
  assert.strictEqual(text(['#19', '#23']), `${head}#19 and #23${tail}`);
  assert.strictEqual(text(['#19', '#23', '#31']), `${head}#19, #23 and #31${tail}`);
  assert.strictEqual(text([]), `${head}other changes on main${tail}`);
  assert.ok(accept.againText({ repoName: 'widgets', number: 7, ask: 2, why: { kind: 'unclean', merges: ['#19'] }, block: AGAIN_BLOCK }).endsWith('<!-- engine-accept widgets#7 q2 -->'));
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
  assert.strictEqual(kills, 1, 'the kill happened');
  assert.strictEqual(againQuestions(w).length, 1);
  assert.strictEqual(w.cp().asked, 1, 'killed before the move');
  w.pid = 5252;
  assert.strictEqual((await runOut(w)).end, 'held');
  assert.strictEqual(againQuestions(w).length, 1, 'found by its marker, not posted again');
  assert.strictEqual(w.cp().question.id, againQuestions(w)[0].id);
  assert.strictEqual(helds(w).filter((e) => e.text.includes('can no longer be taken out')).length, 1);
  assert.ok(helds(w).every((e) => e.question && e.question.standIn === 'not-handed-over' || !e.text.includes('can no longer be taken out')), 'the held event found by its marker still carries the block');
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
  assert.deepStrictEqual(lines.slice(1, 3), AGAIN_HEAD_LINES);
  assert.deepStrictEqual(lines.slice(3, 5), AGAIN_LINES);
  assertAgainBlock(w, q);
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
  assert.deepStrictEqual(lines.slice(1, 3), AGAIN_HEAD_LINES);
  assert.deepStrictEqual(lines.slice(3, 5), AGAIN_LINES);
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

// ---- the revert pull request after its open: refused, closed or merged by someone else ----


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
async function redRevert(t, patch = null) {
  const got = await askedTakeOut(t);
  if (patch) writeCp(got.w, patch);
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

// ---- a red take-out's question and the one change after the merge (#6810) ----

test('AC14.1: a red take-out\'s question on an item at count 1 still records change and accept', async (t) => {
  const { w } = await redRevert(t, { changedAfterMerge: 1 });
  assert.strictEqual(w.cp().changedAfterMerge, 1);
  assert.deepStrictEqual(w.cp().question.offers, ['change', 'accept']);
});

test('AC14.2: a change carried out from a red take-out closes the revert, deletes its branch before the trip back, and raises the count to 2', async (t) => {
  const { w, pr } = await redRevert(t, { changedAfterMerge: 1 });
  // how many GitHub writes had gone through when the trip back (the count's write) reached the checkpoint
  let writesAtTripBack = null;
  for (const name of ['move', 'writeCheckpoint']) {
    const real = checkpoint[name];
    t.mock.method(checkpoint, name, (...args) => {
      const out = real(...args);
      if (writesAtTripBack === null && w.cp().changedAfterMerge === 2) writesAtTripBack = w.writes.length;
      return out;
    });
  }
  answer(w, '/answer change handle the empty list too');
  assert.strictEqual((await runOn(w)).end, 'at-build');
  assert.strictEqual(pr.state, 'closed');
  assert.ok(w.writes.some(isRevertDelete), 'the revert branch deleted');
  assert.ok(Number.isInteger(writesAtTripBack), 'the trip back was written');
  assert.ok(w.writes.findIndex(isRevertDelete) < writesAtTripBack, 'the revert branch is deleted before the trip back');
  const closeAt = w.writes.findIndex((x) => x.method === 'PATCH' && x.path === `repos/acme/widgets/pulls/${pr.number}`);
  assert.ok(closeAt >= 0 && closeAt < w.writes.findIndex(isRevertDelete), 'the revert pull request is closed before its branch is deleted');
  assert.strictEqual(w.remoteBranch('revert/7-1'), null);
  assert.strictEqual(w.cp().takeOut, null);
  assert.strictEqual(w.cp().changedAfterMerge, 2);
  assert.deepStrictEqual(w.events().filter((e) => e.kind === 'sent-back').map((e) => e.reason), ['change']);
});

test('AC14.3: at count 2 the next Accept question offers accept and take-out with the changed-once line, and change gets the changed-once reply', async (t) => {
  const { w } = await asked(t);
  // the question of count 2 is the one the engine asks after the second change's build: here the checkpoint is put there
  writeCp(w, { changedAfterMerge: 2, question: null });
  await run(w);
  assert.deepStrictEqual(w.cp().question.offers, ['accept', 'take-out']);
  const lines = againQuestions(w)[0].body.split('\n');
  assert.strictEqual(lines[lines.indexOf('Your verdict, as the first line of a comment on this issue:') - 1], 'Changed once after its merge. A further change is a new item.');
  // the held event's question block (#6808) follows the same offers: its rule and rows carry no change
  const block = helds(w).pop().question;
  assert.strictEqual(block.rule, 'accept, when the change on main is what you asked for; take out, with a note, when it is not.');
  assert.deepStrictEqual(block.answers.map((r) => r.word), ['accept', 'take-out']);
  assert.ok(!againQuestions(w)[0].body.includes('/answer change'), 'no change row in the comment');
  answer(w, '/answer change again');
  await run(w);
  assert.deepStrictEqual(replies(w).map((c) => c.body.split('\n')[0]),
    ['This item was changed once after its merge. A further change is a new item. This question takes: /answer accept, /answer take-out <note>.']);
});

// ---- a take-out in the window after an acceptance (#6810) ----

const pushingGate = (step) => (s, cp) => (cp.takeOut && cp.takeOut.step === step ? { end: 'stopped-here' } : null);
const isApprovedOff = (x) => x.method === 'DELETE' && x.path.endsWith(`/labels/${encodeURIComponent(LABELS.ACCEPT_APPROVED)}`);
const isQuestionPost = (x) => x.method === 'POST' && /\/issues\/7\/comments$/.test(x.path) && String(x.fields.body || '').includes('q2 -->');
const WINDOW_TAKE_OUT = '/answer take-out it broke the empty list';

test('AC7.1: a window take-out takes accept:approved off before the write that records takeOut, and that write clears verdict and afterAccept', async (t) => {
  const { w } = await accepted(t);
  const snaps = watchCp(t, w);
  answer(w, WINDOW_TAKE_OUT);
  assert.strictEqual((await runOut(w, { deps: { beforeStep: pushingGate('pushing') } })).end, 'stopped-here');
  assert.ok(snaps[0].labels.includes(LABELS.ACCEPT_APPROVED), 'the label was on before');
  const recorded = turned(snaps, (cp) => cp.takeOut && cp.takeOut.step === 'pushing');
  assert.strictEqual(recorded.length, 1);
  assert.ok(!recorded[0].labels.includes(LABELS.ACCEPT_APPROVED), 'the label is off when takeOut is recorded');
  assert.ok(w.writes.some(isApprovedOff));
  assert.deepStrictEqual([recorded[0].cp.verdict, recorded[0].cp.afterAccept], [null, null]);
});

test('AC7.2: later passes go on from takeOut.step: a revert pull request of its own, its CI run, its merge', async (t) => {
  const { w } = await accepted(t);
  answer(w, WINDOW_TAKE_OUT);
  const steps = [];
  for (const step of ['pushing', 'opened', 'ci-green']) {
    assert.strictEqual((await runOut(w, { deps: { beforeStep: pushingGate(step) } })).end, 'stopped-here', step);
    steps.push(w.cp().takeOut.step);
  }
  assert.deepStrictEqual(steps, ['pushing', 'opened', 'ci-green']);
  assert.strictEqual((await runOut(w)).end, 'stopped');
  assert.deepStrictEqual(takeOutCounts(w), ONCE);
  assert.strictEqual(w.pulls.get([...w.pulls.values()].find((p) => p.head === 'revert/7-1').number).merged, true);
});

test('AC7.3: a window take-out starts no worker and ends as today\'s take-out ends', async (t) => {
  const { w, sha7 } = await accepted(t);
  const earlier = replies(w).length;
  answer(w, WINDOW_TAKE_OUT);
  const launches = w.launches.length;
  const r = await runOut(w);
  const revertPr = [...w.pulls.values()].find((p) => p.head === 'revert/7-1');
  assert.strictEqual(w.launches.length, launches, 'the launcher is never called');
  assert.deepStrictEqual(r, { end: 'stopped', reason: 'take-out', text: `taken out: the revert of ${sha7} merged as ${revertPr.mergeCommit.slice(0, 7)}`, taken: true });
  assert.strictEqual(fs.existsSync(w.itemDir), false);
  assert.deepStrictEqual(stoppeds(w).map((e) => [e.station, e.step, e.reason]), [['accept', 'ask', 'take-out']]);
  // the take-out answer is used up in the move that opens the revert: no reply but the closing comment
  const others = () => replies(w).slice(earlier).filter((c) => !closings(w).includes(c));
  assert.deepStrictEqual(others().map((c) => c.body.split('\n')[0]), []);
});

test('AC16.3: a window take-out gives the same writes, replies and end for either acceptance', async (t) => {
  const seen = [];
  for (const by of ['maintainer', 'clean-accepts']) {
    const { w } = await accepted(t, { by });
    answer(w, WINDOW_TAKE_OUT);
    const r = await runOut(w);
    seen.push({ end: [r.end, r.reason, r.taken], counts: takeOutCounts(w), writes: w.writes.map((x) => [x.method, x.path]), closing: closings(w).map((c) => c.body.split('\n').slice(1)) });
  }
  assert.deepStrictEqual(seen[1], seen[0]);
  assert.deepStrictEqual(seen[0].counts, ONCE);
});

test('AC7.4: an on-time take-out read by the closing pass is carried out as a take-out and gets no reply but the closing comment', async (t) => {
  const { w, sha7 } = await accepted(t);
  const on = answer(w, WINDOW_TAKE_OUT, { createdAt: new Date(untilOf(w) - 1000).toISOString() });
  w.now = untilOf(w) + 10000;
  const r = await runOut(w);
  const revertPr = [...w.pulls.values()].find((p) => p.head === 'revert/7-1');
  assert.deepStrictEqual(r, { end: 'stopped', reason: 'take-out', text: `taken out: the revert of ${sha7} merged as ${revertPr.mergeCommit.slice(0, 7)}`, taken: true });
  assert.deepStrictEqual(takeOutCounts(w), ONCE);
  assert.strictEqual(replies(w).filter((c) => c.body.includes(`c${on.id} -->`)).length, 0, 'no reply to the take-out comment itself');
});

test('AC19.1: a kill before the write that records takeOut leaves the window open, with accept:approved already off', async (t) => {
  const { w } = await accepted(t);
  answer(w, WINDOW_TAKE_OUT);
  const real = checkpoint.writeCheckpoint;
  let kills = 0;
  t.mock.method(checkpoint, 'writeCheckpoint', (item, cp, now) => {
    if (cp.takeOut && cp.takeOut.step === 'pushing' && kills++ === 0) throw new Error('killed before the takeOut write');
    return real(item, cp, now);
  });
  await runOut(w).catch(() => null);
  assert.strictEqual(kills, 1, 'the kill happened');
  assert.strictEqual(w.cp().verdict, 'accept');
  assert.ok(w.cp().afterAccept);
  assert.strictEqual(w.cp().takeOut ?? null, null);
  assert.ok(!w.issues.get(7).labels.includes(LABELS.ACCEPT_APPROVED));
});

test('AC19.2: nothing was pushed or opened by the killed pass', async (t) => {
  const { w } = await accepted(t);
  answer(w, WINDOW_TAKE_OUT);
  const real = checkpoint.writeCheckpoint;
  let kills = 0;
  t.mock.method(checkpoint, 'writeCheckpoint', (item, cp, now) => {
    if (cp.takeOut && cp.takeOut.step === 'pushing' && kills++ === 0) throw new Error('killed before the takeOut write');
    return real(item, cp, now);
  });
  await runOut(w).catch(() => null);
  assert.strictEqual(kills, 1, 'the kill happened');
  assert.deepStrictEqual([revertPushes(w).length, w.writes.filter(isPullOpen).length, closings(w).length], [0, 0, 0]);
});

test('AC19.3: the next pass reads the same comment again and cuts the revert once; verdict and afterAccept are cleared only by the write that records takeOut', async (t) => {
  const { w } = await accepted(t);
  answer(w, WINDOW_TAKE_OUT);
  const real = checkpoint.writeCheckpoint;
  let kills = 0;
  const kill = t.mock.method(checkpoint, 'writeCheckpoint', (item, cp, now) => {
    if (cp.takeOut && cp.takeOut.step === 'pushing' && kills++ === 0) throw new Error('killed before the takeOut write');
    return real(item, cp, now);
  });
  await runOut(w).catch(() => null);
  assert.strictEqual(kills, 1, 'the kill happened');
  kill.mock.restore();
  const snaps = watchCp(t, w);
  assert.strictEqual((await runOut(w)).end, 'stopped');
  assert.deepStrictEqual(takeOutCounts(w), ONCE);
  const recorded = turned(snaps, (cp) => cp.takeOut && cp.takeOut.step === 'pushing');
  assert.strictEqual(recorded.length, 1);
  assert.deepStrictEqual([recorded[0].cp.verdict, recorded[0].cp.afterAccept], [null, null]);
  assert.strictEqual(snaps[0].cp.verdict, 'accept', 'untouched until that write');
  assert.strictEqual(turned(snaps, (cp) => cp.verdict === null)[0].cp.takeOut.step, 'pushing');
});

test('AC20.1: a window take-out whose revert conflicts asks once more, and the same move clears verdict and afterAccept', async (t) => {
  const { w } = await accepted(t);
  trunkMovesOn(w);
  const c = answer(w, WINDOW_TAKE_OUT);
  const r = await runOut(w);
  assert.deepStrictEqual([r.end, r.reason], ['held', 'accept'], JSON.stringify(r));
  const [q, ...extra] = againQuestions(w);
  assert.strictEqual(extra.length, 0);
  assert.strictEqual(q.body.split('\n')[0], 'The merge of #7 can no longer be taken out cleanly: #19 changed the same lines since.');
  const cp = w.cp();
  assert.deepStrictEqual(cp.question.offers, ['change', 'accept']);
  assert.deepStrictEqual([cp.verdict, cp.afterAccept, cp.takeOut], [null, null, null]);
  assert.strictEqual(cp.lastAnswer, c.id);
  assert.strictEqual(fs.existsSync(path.join(w.itemDir, 'work')), false);
});

test('AC20.2: accept:approved is already off before the second question is posted', async (t) => {
  const { w } = await accepted(t);
  trunkMovesOn(w);
  answer(w, WINDOW_TAKE_OUT);
  await runOut(w);
  const off = w.writes.findIndex(isApprovedOff);
  const post = w.writes.findIndex(isQuestionPost);
  assert.ok(off >= 0 && post > off, `label off (${off}) before the question (${post})`);
  assert.ok(!w.issues.get(7).labels.includes(LABELS.ACCEPT_APPROVED));
});

test('AC20.3: a window take-out of a change main no longer carries asks once more the same way', async (t) => {
  const { w, mergeCommit } = await accepted(t);
  w.sh(w.seed, 'revert', '--no-edit', mergeCommit);
  w.sh(w.seed, 'push', 'origin', 'trunk');
  answer(w, WINDOW_TAKE_OUT);
  const r = await runOut(w);
  assert.deepStrictEqual([r.end, r.reason], ['held', 'accept'], JSON.stringify(r));
  assert.strictEqual(againQuestions(w)[0].body.split('\n')[0], 'The merge of #7 cannot be taken out: main no longer carries this change, so a revert would change nothing.');
  const cp = w.cp();
  assert.deepStrictEqual([cp.verdict, cp.afterAccept, cp.takeOut], [null, null, null]);
  assert.deepStrictEqual(cp.question.offers, ['change', 'accept']);
  assert.ok(w.writes.findIndex(isApprovedOff) < w.writes.findIndex(isQuestionPost));
});

// ---- the note limit, on the question asked again (#6808) ----

test('AC11.3: a change note over the limit on the question asked again is refused in one reply and changes nothing; at the limit it is carried out', async (t) => {
  const redWorld = async () => {
    const got = await askedTakeOut(t);
    got.w.autoCi = false;
    answer(got.w, '/answer take-out it broke the empty list');
    assert.strictEqual((await runOut(got.w)).end, 'waiting');
    failRun(got.w, got.w.cp().takeOut);
    const r = await runOut(got.w);
    assert.deepStrictEqual([r.end, r.reason], ['held', 'accept'], JSON.stringify(r));
    return got.w;
  };
  for (const name of ['overLimit', 'astralOverLimit']) {
    const w = await redWorld();
    const openQuestion = w.cp().question;
    const events = w.events().length;
    const takeOut = w.cp().takeOut;
    w.writes.length = 0;
    answer(w, `/answer change ${LIMIT_NOTES[name]}`);
    assert.strictEqual((await runOut(w)).end, 'held', name);
    assert.deepStrictEqual(replies(w).map((x) => x.body.split('\n')[0]), [NOTE_REFUSAL], name);
    assert.deepStrictEqual(w.cp().question, openQuestion, `${name}: the question is unchanged`);
    assert.deepStrictEqual(w.cp().takeOut, takeOut, `${name}: the take-out is unchanged`);
    assert.strictEqual(decideds(w).length, 1, `${name}: no decided event beyond the take-out answer`);
    assert.strictEqual(w.events().length, events, `${name}: no event`);
    assert.deepStrictEqual(w.writes.map((x) => [x.method, x.path]), [['POST', 'repos/acme/widgets/issues/7/comments']], `${name}: no write but the reply`);
  }
  for (const name of ['atLimit', 'astralAtLimit']) {
    const w = await redWorld();
    answer(w, `/answer change ${LIMIT_NOTES[name]}`);
    assert.strictEqual((await runOn(w)).end, 'at-build', name);
    assert.deepStrictEqual(decideds(w).map((e) => e.decision).pop(), 'change', name);
    assert.strictEqual(checkpoint.readMaterial(w.itemDir).note, LIMIT_NOTES[name], name);
  }
});

test('AC10.7: take-out\'s held event carries behindVisits and resets the count', async (t) => {
  const { w } = await askedTakeOut(t);
  trunkMovesOn(w); // main changes the merged lines, so the take-out is unclean and asks again (the held move under test)
  const zero = { behind: 0, updated: false, conflictFiles: null };
  writeCp(w, { branchVisits: { ...zero, behind: 3 }, branchVisit: { visit: 2, fields: { branchState: 'behind' } } });
  answer(w, '/answer take-out it broke the empty list');
  await runOut(w);
  assert.strictEqual(helds(w).pop().behindVisits, 3);
  const cp = w.cp();
  assert.deepStrictEqual(cp.branchVisits, zero);
  assert.strictEqual(cp.branchVisit, null);
});

test('the take-out\'s second question says the branch was brought up to date when a visit since the last question did', async (t) => {
  const { w } = await askedTakeOut(t);
  trunkMovesOn(w);
  writeCp(w, { branchVisits: { behind: 1, updated: true, conflictFiles: null } });
  answer(w, '/answer take-out it broke the empty list');
  await runOut(w);
  const body = againQuestions(w).pop().body;
  assert.ok(body.split('\n').includes('its branch was brought up to date with main before this visit'), body);
});
