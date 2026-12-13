'use strict';
// A failing base (#7000, AC5 and AC6): no step starts in the repository, nothing is posted, and only a stop on a held item and an accept or a stop at Accept are carried out.
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const LIB = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib');
const baseState = require(path.join(LIB, 'engine', 'base-state'));
const checkpoint = require(path.join(LIB, 'engine', 'checkpoint'));
const merge = require(path.join(LIB, 'engine', 'merge'));
const { world, cardText, SLUG } = require('./engine-world');
const { go, edit, kinds, waitingEvents, failedOut } = require('./run-item-harness');
const { readText } = require('../../helpers/read-skill');
const { asked, AFTER } = require('./accept-fixture');
const shapes = require(path.join(LIB, 'engine', 'shapes'));
const { LABELS } = require(path.join(LIB, 'issues', 'record-vocabulary'));

const TEXT = `waits for the failing base of ${SLUG}: see engine status`;
const fail = (w, repo = SLUG) => baseState.recordFailing(w.dir, repo, { base: 'abc1234def0', failure: 'tests', tests: ['not ok 1 - x'], changed: 'cannot-tell' });
const stopAt = (name) => (s, cp) => (name === 'merge' ? (merge.phaseOfMerge(cp) === 'open' ? { end: 'stopped-here' } : null) : (checkpoint.phaseOf(cp) === name && !merge.phaseOfMerge(cp) ? { end: 'stopped-here' } : null));
const held = async (t) => {
  const w = world(t);
  w.permissions.boss = 'admin';
  w.queue.push(edit('p', cardText('partial')), edit('p', cardText('partial')));
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['held', 'ceiling']);
  return w;
};
const posted = (w) => w.comments.filter((c) => !c.body.includes('agent-claim')).length; // the claim at admission is the run's own, before the step
const say = (w, body) => { const c = { number: 7, id: ++w.commentIds, login: 'boss', type: 'User', body }; w.comments.push(c); return c; };

test('AC5.1: a failing repository: an item at Build, Test and Merge starts no worker, no test run, no comment and no event', async (t) => {
  for (const phase of ['implement', 'test', 'merge']) {
    const w = world(t, { untilMerge: false });
    w.queue.push(edit('v1'));
    if (phase !== 'implement') {
      const r = await go(w, { deps: { beforeStep: stopAt(phase) } });
      assert.strictEqual(r.end, 'stopped-here', phase);
    }
    const launches = w.launches.length;
    const comments = posted(w);
    const events = w.events().length;
    const tests = w.testRuns ? w.testRuns.length : 0;
    fail(w);
    const cpOf = () => { try { return JSON.stringify(w.cp()); } catch { return null; } };
    const cpBefore = cpOf();
    const r = await go(w);
    assert.deepStrictEqual([r.end, r.reason, r.cause, r.text, r.taken], ['waiting', 'setup', 'base-failed', TEXT, true], phase);
    assert.strictEqual(w.launches.length, launches, phase);
    assert.strictEqual(posted(w), comments, phase);
    assert.deepStrictEqual(w.events().slice(events).map((e) => e.kind).filter((k) => k !== 'admitted' && k !== 'claimed' && k !== 'planned'), [], phase); // no step, held or waiting event
    assert.strictEqual(w.testRuns ? w.testRuns.length : 0, tests, phase);
    if (cpBefore !== null) assert.strictEqual(cpOf(), cpBefore, phase);
    else assert.deepStrictEqual([w.cp().last.station, w.cp().starts], ['schedule', 0], phase); // admission's own checkpoint, no step written
    assert.ok(w.lines.some((l) => l.includes(`waiting (setup): ${TEXT}`)), w.lines.join(' | '));
    assert.ok(!waitingEvents(w).some((e) => e.text === TEXT));
  }
});

test('AC5: a step already running when the failing state starts runs to its end and its result is kept; the next step does not start', async (t) => {
  const w = world(t, { untilMerge: false });
  w.queue.push(edit('v1'));
  let written = false;
  // the state is written once Build's worker has run: the gate of the step after it is the first to read it
  const r = await go(w, { deps: { beforeStep: () => { if (!written && w.launches.length === 1) { written = true; fail(w); } return null; } } });
  assert.deepStrictEqual([r.end, r.reason, r.cause, r.text], ['waiting', 'setup', 'base-failed', TEXT]);
  assert.strictEqual(w.launches.length, 1, 'Build ran to its end');
  assert.notStrictEqual(checkpoint.phaseOf(w.cp()), 'implement', 'Build\'s result is kept: the item is past it');
  assert.strictEqual(w.testRuns ? w.testRuns.length : 0, 0, 'the Test did not start');
});

test('AC5.2: an item of another repository goes on as before', async (t) => {
  const w = world(t);
  fail(w, 'acme/other');
  w.queue.push(edit('v1'));
  const r = await go(w, { deps: { beforeStep: stopAt('test') } });
  assert.strictEqual(r.end, 'stopped-here');
  assert.strictEqual(w.launches.length, 1);
});

test('AC6.1: an /answer stop on a held item is carried out with no worker; a held item otherwise stays as it is', async (t) => {
  const w = await held(t);
  const launches = w.launches.length;
  fail(w);
  const comments = w.comments.length;
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['held', 'ceiling']);
  assert.strictEqual(w.comments.length, comments);
  say(w, '/answer stop');
  const out = await go(w);
  assert.strictEqual(out.end, 'stopped');
  assert.strictEqual(w.launches.length, launches);
});

test('AC6.2 AC6.3: a change and a merge are left unread, with no reply; they are carried out in the first cycle after a base passes', async (t) => {
  const w = await held(t);
  fail(w);
  const last = w.cp().lastAnswer || null;
  say(w, '/answer change read the top part');
  say(w, '/answer merge');
  say(w, 'not an answer');
  w.comments.push({ number: 7, id: ++w.commentIds, login: 'stranger', type: 'User', body: '/answer run-again' });
  const comments = w.comments.length;
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['held', 'ceiling']);
  assert.strictEqual(w.comments.length, comments, 'no reply, not even to the stranger');
  assert.strictEqual(w.cp().lastAnswer || null, last);
  assert.ok(!kinds(w).includes('decided'));
  baseState.clearFailing(w.dir, SLUG);
  w.queue.push(edit('after'));
  await go(w);
  assert.ok(kinds(w).includes('decided'), 'the change is carried out once a base passes');
});

test('AC6.1 (Review Focus 2): a change then a stop: the stop is carried out and the change gets no reply', async (t) => {
  const w = await held(t);
  fail(w);
  const change = say(w, '/answer change read the top part');
  const stop = say(w, '/answer stop');
  const out = await go(w);
  assert.strictEqual(out.end, 'stopped');
  // a reply is keyed to the comment it answers by that comment's id (c{id})
  assert.ok(!w.comments.some((c) => c.id > stop.id && c.body.includes(`c${change.id}`)), 'no reply keyed to the change');
  assert.ok(!w.comments.some((c) => c.id > stop.id && /superseded|replaced/i.test(c.body)), w.comments.map((c) => c.body.split('\n').pop()).join(' | '));
});

test('#7015: an admin\'s set-aside on a held item admitted behind the line is carried out as a stop while the base is failing; with the line absent it is not', async (t) => {
  for (const wider of [true, false]) {
    const w = await held(t);
    checkpoint.writeAdmit(w.itemDir, { ...checkpoint.readAdmit(w.itemDir), wider });
    const launches = w.launches.length;
    fail(w);
    w.events_.push({ id: ++w.eventIds, event: 'labeled', label: { name: LABELS.SET_ASIDE }, actor: { login: 'boss', type: 'User' }, created_at: '2026-12-20T09:00:00Z', number: 7 });
    const r = await go(w);
    if (wider) assert.strictEqual(r.end, 'stopped');
    else assert.deepStrictEqual([r.end, r.reason], ['held', 'ceiling']);
    assert.strictEqual(w.launches.length, launches);
  }
});

test('AC6.1: at Accept an /answer accept is carried out with no worker; a change waits unread; no held event is written', async (t) => {
  const { w } = await asked(t);
  fail(w);
  const launches = w.launches.length;
  const heldEvents = w.events().filter((e) => e.kind === 'held').length;
  say(w, '/answer change fix the thing');
  const comments = w.comments.length;
  const waiting = await go(w);
  assert.deepStrictEqual([waiting.end, waiting.reason], ['held', 'accept']);
  assert.strictEqual(w.comments.length, comments, 'no reply to the change');
  const accept = say(w, '/answer accept');
  const out = await go(w);
  assert.strictEqual(out.end, 'accepted');
  assert.strictEqual(w.launches.length, launches);
  assert.strictEqual(w.cp().lastAnswer, accept.id, 'lastAnswer is past the accept');
  assert.strictEqual(w.events().filter((e) => e.kind === 'held').length, heldEvents, 'no held event');
});

test('AC6.1: stop-then-change on a held item: the newest answer is a change, so nothing is carried out and nothing is replied to; once a base passes the change is carried out as today', async (t) => {
  const w = await held(t);
  fail(w);
  say(w, '/answer stop');
  say(w, '/answer change read the top part');
  const comments = w.comments.length;
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['held', 'ceiling']);
  assert.strictEqual(w.comments.length, comments, 'no reply');
  baseState.clearFailing(w.dir, SLUG);
  w.queue.push(edit('after'));
  await go(w);
  assert.ok(kinds(w).includes('decided') && !kinds(w).includes('stopped'), kinds(w).join(','));
});

test('AC6.1: accept-then-change at Accept: the newest answer is a change, so nothing is carried out; once a base passes the change is carried out as today', async (t) => {
  const { w } = await asked(t);
  fail(w);
  say(w, '/answer accept');
  say(w, '/answer change fix the thing');
  const comments = w.comments.length;
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['held', 'accept']);
  assert.strictEqual(w.comments.length, comments, 'no reply');
  assert.ok(!w.cp().verdict && !w.cp().afterAccept, 'not accepted');
  baseState.clearFailing(w.dir, SLUG);
  w.queue.push(edit('after'));
  await go(w);
  assert.ok(w.events().some((e) => e.kind === 'decided' && e.decision === 'change'), kinds(w).join(','));
});

test('AC6.2: at Accept an /answer stop is no Accept word: left unread with no reply, as it is with no failing base', async (t) => {
  const { w } = await asked(t);
  fail(w);
  say(w, '/answer stop');
  const comments = w.comments.length;
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['held', 'accept']);
  assert.strictEqual(w.comments.length, comments);
  assert.ok(w.cp().question, 'still asked');
});

test('AC6.2: at Accept with accept:approved on by an admin and accept:pending off, and accept-then-change as the newest answer: no label verdict is carried out, no label is put back, nothing is posted', async (t) => {
  const { w } = await asked(t);
  fail(w);
  w.permissions.boss = 'admin';
  w.issues.get(7).labels = [...w.issues.get(7).labels.filter((l) => l !== LABELS.ACCEPT_PENDING && l !== LABELS.ACCEPT_APPROVED), LABELS.ACCEPT_APPROVED];
  w.events_.push({ id: ++w.eventIds, event: 'labeled', label: { name: LABELS.ACCEPT_APPROVED }, actor: { login: 'boss', type: 'User' }, created_at: AFTER });
  say(w, '/answer accept');
  say(w, '/answer change fix the thing');
  const [labels, comments, writes] = [w.labels.length, w.comments.length, w.writes.length];
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['held', 'accept']);
  assert.ok(!w.cp().verdict && !w.cp().afterAccept && w.cp().question, 'no verdict carried out');
  assert.strictEqual(w.labels.length, labels, 'no label written: accept:pending is not put back, accept:approved is not taken as the verdict');
  assert.ok(!w.issues.get(7).labels.includes(LABELS.ACCEPT_PENDING));
  assert.strictEqual(w.comments.length, comments, 'nothing posted');
  assert.strictEqual(w.writes.length, writes, 'no write at all');
  baseState.clearFailing(w.dir, SLUG);
  w.queue.push(edit('after'));
  await go(w);
  assert.ok(w.events().some((e) => e.kind === 'decided' && e.decision === 'change'), `once a base passes the pass reads the answers as today: ${kinds(w).join(',')}`);
});

test('AC2.1: a bases.json holding {failure: tests, tests: []} loads and syncs without throwing, as one NO_TEST_LINE', (t) => {
  const w = world(t);
  baseState.recordFailing(w.dir, SLUG, { base: 'a'.repeat(40), failure: 'tests', tests: [], changed: 'cannot-tell', lastPassed: null });
  const sync = () => baseState.syncWaits({ dir: w.dir, now: new Date(w.now), account: 'engine-bot' });
  assert.deepStrictEqual(sync(), [SLUG]);
  assert.deepStrictEqual(sync(), []); // the next start writes nothing new
  assert.deepStrictEqual(baseState.failingOf(w.dir, SLUG).tests, [baseState.NO_TEST_LINE]);
  const waits = waitingEvents(w).filter((e) => e.cause === 'base-failed');
  assert.strictEqual(waits.length, 1);
  assert.strictEqual(waits[0].failingTests, 1);
  assert.deepStrictEqual(shapes.validateEvent(waits[0]).errors || [], []);
});

test('a saved tests failure whose tests field is missing or not an array reads as one NO_TEST_LINE; an install failure keeps tests []', (t) => {
  const w = world(t);
  baseState.recordFailing(w.dir, SLUG, { base: 'a'.repeat(40), failure: 'tests', changed: 'cannot-tell', lastPassed: null });
  baseState.recordFailing(w.dir, 'acme/other', { base: 'b'.repeat(40), failure: 'install', tests: [], changed: 'cannot-tell', lastPassed: null });
  assert.deepStrictEqual(baseState.failingOf(w.dir, SLUG).tests, [baseState.NO_TEST_LINE]);
  assert.deepStrictEqual(baseState.failingOf(w.dir, 'acme/other').tests, []);
  assert.deepStrictEqual(baseState.syncWaits({ dir: w.dir, now: new Date(w.now), account: 'engine-bot' }).sort(), [SLUG, 'acme/other'].sort());
  const waits = waitingEvents(w).filter((e) => e.cause === 'base-failed');
  assert.deepStrictEqual(waits.map((e) => [e.repo, e.failure, e.failingTests]), [[SLUG, 'tests', 1], ['acme/other', 'install', 0]]);
  for (const e of waits) assert.deepStrictEqual(shapes.validateEvent(e).errors || [], []);
  // a later update writes load()'s repair back: the file on disk holds the one NO_TEST_LINE
  baseState.recordPass(w.dir, SLUG, { base: 'c'.repeat(40), endedAt: w.now, command: 'npm test', install: null, machine: null });
  assert.deepStrictEqual(JSON.parse(readText(path.join(w.dir, 'bases.json'))).repos[SLUG].failing.tests, [baseState.NO_TEST_LINE]);
  // a hand-edited file whose tests is not an array reads the same way
  baseState.recordFailing(w.dir, 'acme/third', { base: 'd'.repeat(40), failure: 'tests', tests: 'not ok 1 - x', changed: 'cannot-tell', lastPassed: null });
  assert.deepStrictEqual(baseState.failingOf(w.dir, 'acme/third').tests, [baseState.NO_TEST_LINE]);
});

test('AC1.1 AC1.2: a red base whose output names no failing test enters the failing state with one NO_TEST_LINE and a valid waiting event; the engine starts again', async (t) => {
  const w = world(t);
  w.queue.push(edit('v1'));
  w.testQueue.push(failedOut('not ok 1 - x\n'));
  w.baseQueue.push(failedOut('Error: Cannot find module ./setup\n'));
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['waiting', 'setup']);
  const saved = JSON.parse(readText(path.join(w.dir, 'bases.json'))).repos[SLUG].failing; // on disk, not through load()
  assert.deepStrictEqual([saved.failure, saved.tests], ['tests', [baseState.NO_TEST_LINE]]);
  const waits = waitingEvents(w).filter((e) => e.cause === 'base-failed');
  assert.strictEqual(waits.length, 1);
  assert.strictEqual(waits[0].failingTests, 1);
  assert.deepStrictEqual(shapes.validateEvent(waits[0]).errors || [], []);
  // the engine's start: syncWaits neither throws nor writes again
  assert.deepStrictEqual(baseState.syncWaits({ dir: w.dir, now: new Date(w.now), account: 'engine-bot' }), []);
  // AC1.2: the next cycle re-runs the base, gets the same empty output, and reads it as the same verdict
  const waitsBefore = waitingEvents(w).length;
  w.tick(baseState.BASE_RETRY_MS);
  w.baseQueue.push(failedOut('Error: Cannot find module ./setup\n'));
  const ctx = { dir: w.dir, github: w.github, exec: w.exec, proc: shapes.loadProcess(), now: () => w.now, scrub: (x) => x, account: 'engine-bot', runTestCommand: w.testRunner, runInstallCommand: async () => { throw new Error('no install expected'); }, openPackages: (outDir) => ({ store: outDir, home: outDir, close: () => null }) };
  const card = checkpoint.readAdmit(w.itemDir).projectCard;
  assert.strictEqual(await baseState.retryFailing(ctx, { repo: SLUG, card }), 'same');
  assert.strictEqual(waitingEvents(w).length, waitsBefore);
});
