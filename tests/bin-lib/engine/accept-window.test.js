'use strict';
// The window after an acceptance (#6810): Change and Take out for seven days, the clock, the closing pass, a stand-in's
// acceptance, and the kills inside it (the change's `decided` event, the closing pass's one reply).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const LIB = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib');
const { runItem } = require(path.join(LIB, 'engine', 'run-item'));
const checkpoint = require(path.join(LIB, 'engine', 'checkpoint'));
const accept = require(path.join(LIB, 'engine', 'accept'));
const { LABELS } = require(path.join(LIB, 'issues', 'record-vocabulary'));
const { questions, ACCEPTED_END, AFTER, sentBacks, killedAfter, isReplyPost, accepted, untilOf, watchCp, turned, decideds, replies, SUPERSEDED, isClaimWrite, isReopen, runOn, run, answer, asked } = require('./accept-fixture');

const changeDecideds = (w) => decideds(w).filter((e) => e.decision === 'change');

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

// ---- kills inside the window ----

// The first `decided` change move is killed: the trip back is written, its event is not.
function killAtDecided(t) {
  const real = checkpoint.move;
  const state = { kills: 0 };
  const mock = t.mock.method(checkpoint, 'move', (a) => {
    if (a.event && a.event.kind === 'decided' && a.event.decision === 'change' && state.kills++ === 0) throw new Error('killed before decided');
    return real(a);
  });
  return { state, restore: () => mock.mock.restore() };
}

for (const where of ['window', 'question']) {
  test(`AC6.1: a kill between the trip back and the decided event of a change (${where}) leaves exactly one decided event after the next run`, async (t) => {
    const { w } = where === 'window' ? await accepted(t) : await asked(t);
    answer(w, '/answer change fix it');
    const k = killAtDecided(t);
    await runOn(w).catch(() => null);
    k.restore();
    assert.strictEqual(k.state.kills, 1, 'the kill happened');
    assert.strictEqual(changeDecideds(w).length, 0);
    assert.strictEqual((await runOn(w)).end, 'at-build');
    assert.strictEqual(changeDecideds(w).length, 1);
    assert.deepStrictEqual(changeDecideds(w).map((e) => [e.station, e.step]), [['accept', 'ask']], 'recorded where the question was asked, not where the trip back left the item');
    assert.strictEqual(w.cp().question ?? null, null, 'the stand-in question is cleared with the event');
    assert.strictEqual(w.cp().changedAfterMerge, 1);
  });
}

test('AC10.13: a kill between the windowClosed reply and the write of lastAnswer posts no second reply when the next pass reads the late comment again', async (t) => {
  const { w } = await accepted(t);
  const c = answer(w, '/answer change late', { createdAt: isoAt(w, 1000) });
  w.now = untilOf(w) + 10000;
  const state = { kills: 0 };
  const real = checkpoint.writeCheckpoint;
  const posted = () => closedReplies(w).filter(isReplyTo(c)).length;
  t.mock.method(checkpoint, 'writeCheckpoint', (item, cp, now) => {
    if (cp.lastAnswer === c.id && posted() === 1 && state.kills++ === 0) throw new Error('killed before lastAnswer');
    return real(item, cp, now);
  });
  await assert.rejects(run(w), /killed before lastAnswer/);
  assert.strictEqual(state.kills, 1, 'the kill happened');
  assert.strictEqual(posted(), 1);
  assert.ok((w.cp().lastAnswer || 0) < c.id, 'the late comment is still unread');
  assert.deepStrictEqual(await run(w), { end: 'accepted', reason: 'accept', text: 'accepted: the item is done' });
  assert.strictEqual(posted(), 1);
  assert.strictEqual(fs.existsSync(w.itemDir), false);
});
