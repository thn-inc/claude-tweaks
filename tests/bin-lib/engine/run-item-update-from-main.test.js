'use strict';
// Bringing the branch up to date after a red base (#6572): the update from main, its stops and the kills around its push.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const LIB = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib');
const checkpoint = require(path.join(LIB, 'engine', 'checkpoint'));
const settings = require(path.join(LIB, 'engine', 'settings'));
const holds = require(path.join(LIB, 'engine', 'holds'));
const events = require(path.join(LIB, 'engine', 'events'));
const { world, cardText, goodIssue } = require('./engine-world');
const { go, edit, seq, kinds, secondEngine, SETUP_SCOPE, failedOut, waitingEvents, trunkCommit, goTest, redBaseWait } = require('./run-item-harness');

const itemPushes = (w, branch) => w.pushes.filter((p) => p.args.some((a) => typeof a === 'string' && a.includes(`refs/heads/${branch}`)));
// The passing Test run's finished event, the last one (#6957: it carries the run's branchState).
const passedTest = (w) => w.events().filter((e) => e.kind === 'finished' && e.station === 'test' && e.outcome === 'passed').pop();

test('AC6: after main moved, the branch is brought up to date and Test runs on the merge', async (t) => {
  const w = await redBaseWait(t);
  const before = w.cp();
  assert.ok(events.readWaiting(w.dir)[SETUP_SCOPE], 'the red-base setup wait is open');
  const trunk = trunkCommit(w, 't.txt', 'from main\n');
  const r = await goTest(w);
  assert.strictEqual(events.readWaiting(w.dir)[SETUP_SCOPE], undefined, 'the red-base setup wait has ended');
  assert.deepStrictEqual([r.end, r.reason], ['tested', null], JSON.stringify(r));
  const cp = w.cp();
  assert.strictEqual(w.remoteBranch(cp.branch), cp.commit);
  assert.notStrictEqual(cp.commit, before.commit);
  assert.strictEqual(w.sh(w.workDir, 'rev-parse', `${cp.commit}^2`), trunk);
  assert.strictEqual(cp.base, trunk);
  assert.strictEqual(cp.baseRed, null);
  assert.strictEqual(cp.updating, null);
  assert.strictEqual(cp.pushed, true);
  assert.strictEqual(cp.startTree, w.sh(w.workDir, 'rev-parse', `${cp.commit}^{tree}`));
  assert.deepStrictEqual(seq(w).filter((e) => e.startsWith('finished:test') || e.startsWith('sent-back')), ['finished:test.affected#1=passed']);
  assert.strictEqual(cp.roundTrips, 0);
  assert.strictEqual(w.testRuns.length, 2);
  assert.strictEqual(w.sh(w.workDir, 'rev-parse', 'HEAD'), cp.commit);
  assert.strictEqual(w.sh(w.workDir, 'diff', '--name-only', cp.base, cp.commit), 'src/a.js');
  assert.ok(w.lines.some((l) => l.includes('main moved') && l.includes(cp.commit.slice(0, 7)) && l.includes('no trip counted')), w.lines.join(' | '));
  assert.strictEqual(passedTest(w).branchState, 'current', 'the update before the run leaves the branch holding main (#6957)');
});

test('the update clears baseRed and updating before the tested run starts: a kill during that run finds neither', async (t) => {
  const w = await redBaseWait(t);
  const trunk = trunkCommit(w);
  await new Promise((resolve) => {
    w.testQueue.push({ hang: true, onHang: () => resolve() });
    goTest(w); // never settles
  });
  const cp = w.cp();
  assert.deepStrictEqual([cp.baseRed, cp.updating, cp.base, cp.pushed], [null, null, trunk, true]);
  assert.strictEqual(w.remoteBranch(cp.branch), cp.commit);
});

test('AC7: main not moved — tested again on the same commit; a second red waits, its cached verdict run fresh in the repository copy', async (t) => {
  const w = await redBaseWait(t);
  const before = w.cp();
  w.testQueue.push(failedOut('not ok 1 - x\n'));
  w.baseQueue.push(failedOut('not ok 1 - x\n'));
  const r = await goTest(w);
  assert.deepStrictEqual([r.end, r.reason], ['waiting', 'setup'], JSON.stringify(r));
  const cp = w.cp();
  assert.strictEqual(cp.commit, before.commit);
  assert.strictEqual(cp.updating, null);
  assert.strictEqual(w.baseRuns.length, 2);
  assert.ok(cp.baseRed);
  assert.ok(!kinds(w).includes('sent-back'), seq(w).join('\n'));
  assert.strictEqual(cp.roundTrips, 0);
  assert.strictEqual(itemPushes(w, cp.branch).length, 1, 'only the Build push');
});

test('AC8: an update that conflicts takes the conflict trip', async (t) => {
  const w = await redBaseWait(t);
  trunkCommit(w, 'src/a.js', 'the same place, another way\n');
  const r = await goTest(w);
  assert.deepStrictEqual(seq(w).filter((e) => e.startsWith('sent-back')), ['sent-back:test.affected#1:conflict'], `${JSON.stringify(r)}\n${seq(w).join('\n')}`);
  const cp = w.cp();
  assert.strictEqual(cp.baseRed, null);
  assert.strictEqual(cp.roundTrips, 1);
  assert.deepStrictEqual([cp.last.station, cp.last.step], ['build', 'implement']);
});

test('the conflict trip to a fresh branch from main forgets the old branch\'s update and conflict, and keeps its behind visits', async (t) => {
  const w = await redBaseWait(t);
  const old = w.cp();
  checkpoint.writeCheckpoint(w.itemDir, checkpoint.bump(old, {
    branchVisits: { behind: 2, updated: true, conflictFiles: 3 }, branchUpdate: { commit: old.commit }, branchVisit: { visit: old.visit || 1, fields: { branchState: 'behind' } },
  }), w.ctx().now);
  trunkCommit(w, 'src/a.js', 'the same place, another way\n');
  assert.strictEqual((await go(w, { deps: { beforeStep: atPhase('implement') } })).end, 'at-implement');
  assert.deepStrictEqual(seq(w).filter((e) => e.startsWith('sent-back')), ['sent-back:test.affected#1:conflict'], seq(w).join('\n'));
  const cp = w.cp();
  assert.notStrictEqual(cp.branch, old.branch);
  assert.deepStrictEqual([cp.branchVisits, cp.branchUpdate, cp.branchVisit], [{ behind: 2, updated: false, conflictFiles: null }, null, null]);
  assert.deepStrictEqual(holds.branchLinesOf(cp), [], 'a question on the new branch says nothing of the old one');
});

test('a stop requested while the item waits on a red base starts no fetch, merge or push, and ends interrupted', async (t) => {
  const w = await redBaseWait(t);
  trunkCommit(w, 't.txt', 'from main\n');
  const before = w.cp();
  const pushesBefore = w.pushes.length;
  const gitCalls = [];
  const real = w.exec;
  w.exec = (file, args, o) => { if (file === 'git') gitCalls.push(args); return real(file, args, o); };
  const ctl = new AbortController();
  const r = await go(w, { signal: ctl.signal, deps: { beforeStep: (s, cp) => { if (checkpoint.phaseOf(cp) === 'test') ctl.abort('pause'); return null; } } });
  assert.deepStrictEqual([r.end, r.reason], ['interrupted', 'pause'], JSON.stringify(r));
  assert.strictEqual(w.pushes.length, pushesBefore);
  assert.ok(!gitCalls.some((a) => a.includes('fetch') || a.includes('merge')), JSON.stringify(gitCalls));
  const cp = w.cp();
  assert.deepStrictEqual([cp.commit, cp.base, cp.updating], [before.commit, before.base, before.updating]);
  assert.ok(cp.baseRed);
});

test('a conflict after a red base on the last trip holds, and the hold leaves no baseRed behind', async (t) => {
  const w = await redBaseWait(t);
  const cpNow = w.cp();
  checkpoint.writeCheckpoint(w.itemDir, checkpoint.bump(cpNow, { roundTrips: 2 }), w.ctx().now);
  trunkCommit(w, 'src/a.js', 'the same place, another way\n');
  const r = await goTest(w);
  assert.deepStrictEqual([r.end, r.reason], ['held', 'third-trip-back'], JSON.stringify(r));
  assert.strictEqual(w.cp().baseRed, null);
});

test('a kill between beforePush and the push merges again and pushes once', async (t) => {
  const w = await redBaseWait(t);
  const old = w.cp().commit;
  const trunk = trunkCommit(w);
  let dead = false;
  const exec = (file, args, o) => {
    if (!dead && file === 'git' && args.includes('push')) { dead = true; throw new Error('killed here'); }
    return w.exec(file, args, o);
  };
  const pushesBefore = w.pushes.length;
  await goTest(w, { deps: { exec } });
  assert.ok(dead, 'killed before the push');
  let cp = w.cp();
  assert.strictEqual(typeof cp.updating, 'string');
  assert.strictEqual(w.remoteBranch(cp.branch), old);
  assert.strictEqual(cp.commit, old);
  secondEngine(w);
  const r = await goTest(w);
  assert.deepStrictEqual([r.end, r.reason], ['tested', null], JSON.stringify(r));
  cp = w.cp();
  assert.strictEqual(w.pushes.length - pushesBefore, 1);
  assert.strictEqual(w.remoteBranch(cp.branch), cp.commit);
  assert.strictEqual(w.sh(w.workDir, 'rev-parse', `${cp.commit}^2`), trunk);
  assert.strictEqual(w.sh(w.workDir, 'rev-list', '--merges', '--count', `${old}..${cp.commit}`), '1');
  assert.deepStrictEqual([cp.updating, cp.baseRed, cp.base], [null, null, trunk]);
});

test('a conflict after a kill between beforePush and the push carries no recorded updating into the new build', async (t) => {
  const w = await redBaseWait(t);
  trunkCommit(w);
  let dead = false;
  const exec = (file, args, o) => {
    if (!dead && file === 'git' && args.includes('push')) { dead = true; throw new Error('killed here'); }
    return w.exec(file, args, o);
  };
  await goTest(w, { deps: { exec } });
  assert.ok(dead && typeof w.cp().updating === 'string', 'killed with the merge recorded and unpushed');
  trunkCommit(w, 'src/a.js', 'the same place, another way\n');
  secondEngine(w);
  await goTest(w);
  assert.deepStrictEqual(seq(w).filter((e) => e.startsWith('sent-back')), ['sent-back:test.affected#1:conflict'], seq(w).join('\n'));
  const cp = w.cp();
  assert.deepStrictEqual([cp.updating, cp.baseRed], [null, null]);
});

test('a base run killed while baseRed is set leaves no detached copy for the update', async (t) => {
  const w = await redBaseWait(t);
  fs.rmSync(path.join(w.dir, 'base-tests.json'));
  await new Promise((resolve) => {
    w.testQueue.push(failedOut('not ok 1\n'));
    w.baseQueue.push({ hang: true, onHang: () => resolve() });
    goTest(w); // never settles
  });
  assert.notStrictEqual(w.sh(w.workDir, 'rev-parse', 'HEAD'), w.cp().commit, 'the kill left the copy at the base');
  const trunk = trunkCommit(w, 't.txt', 'from main\n');
  secondEngine(w);
  const r = await goTest(w);
  assert.deepStrictEqual([r.end, r.reason], ['tested', null], JSON.stringify(r));
  const cp = w.cp();
  assert.strictEqual(cp.base, trunk);
  assert.strictEqual(w.sh(w.workDir, 'rev-parse', `${cp.commit}^2`), trunk);
  assert.ok(!waitingEvents(w).some((e) => e.text.includes('the working copy is not on')), JSON.stringify(waitingEvents(w)));
});

test('a kill after the update push takes the pushed merge on', async (t) => {
  const w = await redBaseWait(t);
  const old = w.cp().commit;
  const trunk = trunkCommit(w);
  let dead = false;
  const exec = (file, args, o) => {
    const r = w.exec(file, args, o);
    if (!dead && file === 'git' && args.includes('push')) { dead = true; throw new Error('killed here'); }
    return r;
  };
  await goTest(w, { deps: { exec } });
  assert.ok(dead, 'killed after the push');
  let cp = w.cp();
  const pushed = w.remoteBranch(cp.branch);
  assert.notStrictEqual(pushed, old);
  assert.deepStrictEqual([cp.updating, cp.commit], [pushed, old]);
  const pushesBefore = w.pushes.length;
  secondEngine(w);
  const r = await goTest(w);
  assert.deepStrictEqual([r.end, r.reason], ['tested', null], JSON.stringify(r));
  cp = w.cp();
  assert.deepStrictEqual([cp.commit, cp.base, cp.updating, cp.baseRed, cp.pushed], [pushed, trunk, null, null, true]);
  assert.strictEqual(w.pushes.length, pushesBefore, 'no second merge, no second push');
  assert.strictEqual(w.remoteBranch(cp.branch), pushed);
});

test('a branch that moved on GitHub by another hand while updating is recorded waits on setup', async (t) => {
  const w = await redBaseWait(t);
  const branch = w.cp().branch;
  w.sh(w.seed, 'commit', '--allow-empty', '-m', 'by hand');
  const hand = w.sh(w.seed, 'rev-parse', 'HEAD');
  w.sh(w.seed, 'push', 'origin', `+HEAD:refs/heads/${branch}`);
  fs.writeFileSync(path.join(w.itemDir, 'checkpoint.json'), JSON.stringify({ ...w.cp(), updating: 'a'.repeat(40) }));
  const r = await goTest(w);
  assert.deepStrictEqual([r.end, r.reason], ['waiting', 'setup'], JSON.stringify(r));
  assert.ok(r.text.includes('moved on GitHub while the engine brought it up to date'), r.text);
  assert.strictEqual(w.remoteBranch(branch), hand);
  assert.ok(!kinds(w).includes('sent-back'));
  // the open wait says this, not the red base it replaced (#6572)
  assert.strictEqual(events.readWaiting(w.dir)[SETUP_SCOPE].event.text, r.text);
});

test('a branch that moved on GitHub by another hand with no update recorded waits on setup and merges nothing', async (t) => {
  const w = await redBaseWait(t);
  const branch = w.cp().branch;
  trunkCommit(w); // main moved too: an update that skipped the head check would merge and then have its push refused
  w.sh(w.seed, 'commit', '--allow-empty', '-m', 'by hand');
  const hand = w.sh(w.seed, 'rev-parse', 'HEAD');
  w.sh(w.seed, 'push', 'origin', `+HEAD:refs/heads/${branch}`);
  assert.strictEqual(w.cp().updating ?? null, null);
  const pushes = w.pushes.length;
  const r = await goTest(w);
  assert.deepStrictEqual([r.end, r.reason], ['waiting', 'setup'], JSON.stringify(r));
  assert.ok(r.text.includes('moved on GitHub while the engine brought it up to date'), r.text);
  assert.deepStrictEqual([w.remoteBranch(branch), w.pushes.length, w.sh(w.workDir, 'rev-list', '--merges', '--count', 'HEAD')], [hand, pushes, '0']);
  assert.ok(!kinds(w).includes('sent-back'));
});

test('a branch deleted on GitHub with no update recorded faults on the head read and is not pushed again', async (t) => {
  const w = await redBaseWait(t);
  const branch = w.cp().branch;
  trunkCommit(w);
  w.sh(w.bare, 'update-ref', '-d', `refs/heads/${branch}`);
  assert.strictEqual(w.cp().updating ?? null, null);
  const pushes = w.pushes.length;
  const r = await goTest(w);
  assert.deepStrictEqual([r.end, r.reason], ['faulted', 'github'], JSON.stringify(r));
  assert.ok(r.text.includes('GitHub could not be read'), r.text);
  assert.deepStrictEqual([w.remoteBranch(branch), w.pushes.length], [null, pushes]);
});

test('an update whose push is refused waits on setup and counts no trip', async (t) => {
  const w = await redBaseWait(t);
  trunkCommit(w);
  const exec = (file, args, o) => (file === 'git' && args.includes('push') ? { code: 1, signal: null, stdout: '', stderr: 'remote: refused', error: 'exited with 1' } : w.exec(file, args, o));
  const r = await goTest(w, { deps: { exec } });
  assert.deepStrictEqual([r.end, r.reason], ['waiting', 'setup'], JSON.stringify(r));
  assert.ok(r.text.includes('refused'), r.text);
  assert.ok(!kinds(w).includes('sent-back'));
  assert.strictEqual(w.cp().roundTrips, 0);
  // the refused push replaces the red base's open wait: waiting.json, status and the hub name the refusal (#6572)
  const open = events.readWaiting(w.dir)[SETUP_SCOPE].event;
  assert.strictEqual(open.text, r.text);
  assert.ok(!open.text.includes('fails on this machine too'), open.text);
  assert.ok(w.lines.filter((l) => l.includes('waiting (setup)')).pop().includes('refused'), w.lines.join(' | '));
});

test('a new red base after main moved keeps the item\'s wait and moves the repository state to it; the same wait again writes nothing new', async (t) => {
  const w = await redBaseWait(t);
  const first = events.readWaiting(w.dir)[SETUP_SCOPE].event;
  const oldBase = w.cp().base;
  const trunk = trunkCommit(w, 't.txt', 'from main\n');
  w.testQueue.push(failedOut('not ok 1 - x\n'));
  w.baseQueue.push(failedOut('not ok 2 - y\n'));
  const r = await goTest(w);
  assert.deepStrictEqual([r.end, r.reason], ['waiting', 'setup'], JSON.stringify(r));
  assert.strictEqual(w.baseRuns.length, 2, 'the new base was run');
  const open = events.readWaiting(w.dir)[SETUP_SCOPE].event;
  assert.strictEqual(open.key, first.key, 'the item\'s wait names no base: it is the same wait');
  assert.strictEqual(open.text, r.text);
  const failing = JSON.parse(fs.readFileSync(path.join(w.dir, 'bases.json'), 'utf8')).repos['acme/widgets'].failing;
  assert.deepStrictEqual([failing.base, failing.tests], [trunk, ['not ok 2 - y']]);
  assert.notStrictEqual(failing.base, oldBase);
  // main stays: the verdict comes from the cache and runs fresh; a pass after that with the same words writes no event
  const clearState = () => require('../../../plugin/bin/lib/engine/base-state').clearFailing(w.dir, 'acme/widgets'); // the state each Test starts holds the next step back: the engine's retry ends it
  clearState();
  w.testQueue.push(failedOut('not ok 1 - x\n'));
  w.baseQueue.push(failedOut('not ok 2 - y\n'));
  await goTest(w);
  const count = waitingEvents(w).length;
  clearState();
  w.testQueue.push(failedOut('not ok 1 - x\n'));
  w.baseQueue.push(failedOut('not ok 2 - y\n'));
  await goTest(w);
  assert.strictEqual(waitingEvents(w).length, count, JSON.stringify(waitingEvents(w)));
  assert.strictEqual(w.baseRuns.length, 4);
});

test('a red-base wait ends the Test as a pass does: its restart count and silences start again', async (t) => {
  const w = await redBaseWait(t);
  checkpoint.writeCheckpoint(w.itemDir, checkpoint.bump(w.cp(), { restarts: { 'test.affected': 1, silences: 1 } }), w.ctx().now);
  w.testQueue.push(failedOut('not ok 1 - x\n'));
  w.baseQueue.push(failedOut('not ok 1 - x\n'));
  const r = await goTest(w);
  assert.deepStrictEqual([r.end, r.reason], ['waiting', 'setup'], JSON.stringify(r));
  const { restarts } = w.cp();
  assert.ok(!('test.affected' in restarts) && !('silences' in restarts), JSON.stringify(restarts));
});

test('a Test pass while baseRed is set and main has not moved clears baseRed', async (t) => {
  const w = await redBaseWait(t);
  const before = w.cp();
  const r = await goTest(w); // the test queue is empty: the item's tests pass
  assert.deepStrictEqual([r.end, r.reason], ['tested', null], JSON.stringify(r));
  const cp = w.cp();
  assert.deepStrictEqual([cp.commit, cp.base, cp.baseRed], [before.commit, before.base, null]);
  assert.ok(seq(w).includes('finished:test.affected#1=passed'), seq(w).join('\n'));
  assert.strictEqual(passedTest(w).branchState, 'current');
  assert.strictEqual(events.readWaiting(w.dir)[SETUP_SCOPE], undefined);
});

test('a green base while baseRed is set trips the item back, and the trip clears baseRed', async (t) => {
  const w = await redBaseWait(t);
  fs.rmSync(path.join(w.dir, 'base-tests.json')); // the maintainer removed the entry: the base runs again, and passes
  w.testQueue.push(failedOut('not ok 1 - x\n'));
  const atBuild = (s, cp) => (checkpoint.phaseOf(cp) === 'implement' ? { end: 'paused', reason: null } : null);
  const r = await go(w, { deps: { beforeStep: atBuild } });
  assert.strictEqual(r.end, 'paused', JSON.stringify(r));
  assert.strictEqual(w.baseRuns.length, 2);
  assert.deepStrictEqual(seq(w).filter((e) => e.startsWith('sent-back')), ['sent-back:test.affected#1:tests-failed'], seq(w).join('\n'));
  const cp = w.cp();
  assert.deepStrictEqual([cp.baseRed, cp.roundTrips], [null, 1]);
});

// ---- #6809: /answer run-again at Test ----

const comment = (w, body, login = 'boss', type = 'User') => { const id = ++w.commentIds; w.comments.push({ number: 7, id, login, type, body }); return id; };
const replies = (w) => w.comments.filter((c) => c.login === 'engine-bot' && c.body.includes('<!-- engine-reply')).map((c) => c.body.split('\n')[0]);
const questions = (w) => w.comments.filter((c) => c.login === 'engine-bot' && c.body.includes('<!-- engine-question'));
const decided = (w) => w.events().filter((e) => e.kind === 'decided');
const RAN = ['run-again', 'change', 'stop'];
const TAKES = 'This question takes: /answer run-again, /answer change <note>, /answer stop.';

// Held at Test with 2 of 2 trips used: the item's tests fail while its base passes, so a third trip back would be needed.
async function heldAtTest(t) {
  const w = world(t);
  w.permissions.boss = 'admin';
  w.queue.push(edit('v1'));
  const atTest = (s, cp) => (checkpoint.phaseOf(cp) === 'test' ? { end: 'at-test', reason: null } : null);
  assert.strictEqual((await go(w, { deps: { beforeStep: atTest } })).end, 'at-test');
  checkpoint.writeCheckpoint(w.itemDir, checkpoint.bump(w.cp(), { roundTrips: 2 }), w.ctx().now);
  w.testQueue.push(failedOut('not ok 1 - x\n'));
  w.baseQueue.push({});
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['held', 'third-trip-back'], JSON.stringify(r));
  return w;
}

test('AC5.1 AC5.2 AC5.3 AC5.4 AC5.5 AC5.6: run-again at Test runs the tests once more with no worker and no trip', async (t) => {
  const w = await heldAtTest(t);
  assert.deepStrictEqual(w.cp().question.offers, RAN);
  const launches = w.launches.length;
  const testRuns = w.testRuns.length;
  const sentBack = kinds(w).filter((k) => k === 'sent-back').length;
  comment(w, '/answer run-again');
  const r = await goTest(w);
  assert.deepStrictEqual([r.end, r.reason], ['tested', null], JSON.stringify(r));
  assert.strictEqual(w.launches.length, launches, 'no worker');
  assert.strictEqual(kinds(w).filter((k) => k === 'sent-back').length, sentBack, 'no trip');
  const cp = w.cp();
  assert.strictEqual(cp.roundTrips, 2);
  assert.deepStrictEqual([cp.held, cp.question], [null, null]);
  const d = decided(w);
  assert.strictEqual(d.length, 1, JSON.stringify(d));
  assert.deepStrictEqual([d[0].decision, d[0].by, d[0].station, d[0].step], ['run-again', 'maintainer', 'test', 'affected']);
  assert.deepStrictEqual(replies(w), ['Carried out: /answer run-again.']);
  assert.strictEqual(w.testRuns.length, testRuns + 1);
  assert.strictEqual(passedTest(w).branchState, 'current');
});

test('AC6.1 AC6.2: run-again after main moved pushes one merge, records it before Test runs, and a pass goes on to Review', async (t) => {
  const w = await heldAtTest(t);
  const branch = w.cp().branch;
  const old = w.cp().commit;
  const trunk = trunkCommit(w, 't.txt', 'from main\n');
  const pushes = itemPushes(w, branch).length;
  let atRun = null;
  w.testQueue.push({ act: () => { atRun = w.cp(); } });
  comment(w, '/answer run-again');
  const r = await goTest(w);
  assert.deepStrictEqual([r.end, r.reason], ['tested', null], JSON.stringify(r));
  assert.strictEqual(itemPushes(w, branch).length - pushes, 1, 'one push');
  const cp = w.cp();
  assert.notStrictEqual(cp.commit, old);
  assert.strictEqual(w.remoteBranch(branch), cp.commit);
  assert.strictEqual(w.sh(w.workDir, 'rev-parse', `${cp.commit}^2`), trunk);
  assert.deepStrictEqual([atRun.commit, atRun.base, atRun.pushed, atRun.updating, atRun.baseRed], [cp.commit, trunk, true, null, null]);
  assert.strictEqual(atRun.startTree, w.sh(w.workDir, 'rev-parse', `${cp.commit}^{tree}`));
  const after = seq(w).slice(seq(w).indexOf('decided:test.affected'));
  assert.ok(after.includes('finished:test.affected#1=passed') && !after.some((e) => e.startsWith('sent-back')), seq(w).join('\n'));
  assert.ok(w.lines.some((l) => l.includes('answer carried out: run-again; Test runs again on') && l.includes(cp.commit.slice(0, 7))), w.lines.join(' | '));
  assert.strictEqual(passedTest(w).branchState, 'current', 'the answer\'s update is its own, not this path\'s: the run reads the branch current');
});

test('AC7.1 AC7.2: a run-again whose tests fail again holds the item again with a new question that offers run-again', async (t) => {
  const w = await heldAtTest(t);
  const first = w.cp();
  const asked = questions(w).length;
  w.testQueue.push(failedOut('not ok 1 - x\n'));
  comment(w, '/answer run-again');
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['held', 'third-trip-back'], JSON.stringify(r));
  const cp = w.cp();
  assert.strictEqual(cp.asked, first.asked + 1);
  assert.strictEqual(questions(w).length, asked + 1, 'a new question comment');
  assert.notStrictEqual(cp.question.id, first.question.id);
  assert.ok(cp.question.offers.includes('run-again'), JSON.stringify(cp.question));
  assert.strictEqual(cp.roundTrips, 2);
});

test('AC10.1 AC10.2 AC10.3: a run-again on a branch moved by another hand is refused once and the hold stays', async (t) => {
  const w = await heldAtTest(t);
  const before = w.cp();
  w.sh(w.seed, 'commit', '--allow-empty', '-m', 'by hand');
  w.sh(w.seed, 'push', 'origin', `+HEAD:refs/heads/${before.branch}`);
  const id = comment(w, '/answer run-again');
  const testRuns = w.testRuns.length;
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['held', 'third-trip-back'], JSON.stringify(r));
  const rs = replies(w);
  assert.strictEqual(rs.length, 1, JSON.stringify(rs));
  assert.ok(rs[0].startsWith('This /answer could not be carried out: the branch moved on GitHub since the facts were checked, and not by the engine.'), rs[0]);
  const cp = w.cp();
  assert.strictEqual(cp.lastAnswer, id);
  assert.ok(cp.held);
  assert.deepStrictEqual(cp.question, before.question);
  assert.deepStrictEqual([decided(w).length, w.testRuns.length], [0, testRuns]);
});

test('AC11.1 AC11.2 AC11.3 AC11.4: a run-again that meets a conflict with main is refused: no push, no worker, no trip', async (t) => {
  const w = await heldAtTest(t);
  const before = w.cp();
  trunkCommit(w, 'src/a.js', 'the same place, another way\n');
  const pushes = itemPushes(w, before.branch).length;
  const launches = w.launches.length;
  const sentBack = kinds(w).filter((k) => k === 'sent-back').length;
  const id = comment(w, '/answer run-again');
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['held', 'third-trip-back'], JSON.stringify(r));
  assert.strictEqual(itemPushes(w, before.branch).length, pushes, 'nothing pushed');
  assert.strictEqual(w.launches.length, launches, 'no worker');
  assert.strictEqual(kinds(w).filter((k) => k === 'sent-back').length, sentBack, 'no trip');
  assert.strictEqual(decided(w).length, 0);
  const cp = w.cp();
  assert.strictEqual(cp.roundTrips, 2);
  assert.deepStrictEqual(replies(w), [`This /answer could not be carried out: main conflicts with the branch, so the step cannot run again on it; answer change to have a build settle the conflict. The question is still open. ${TAKES}`]);
  assert.strictEqual(cp.lastAnswer, id);
  assert.ok(cp.held);
  assert.strictEqual(cp.question.id, before.question.id);
  assert.strictEqual(w.sh(w.workDir, 'rev-parse', 'HEAD'), before.commit, 'the merge was aborted');
});

test('AC12.1: a kill after the run-again reply and before its move carries it out once', async (t) => {
  const w = await heldAtTest(t);
  const branch = w.cp().branch;
  trunkCommit(w, 't.txt', 'from main\n');
  const pushes = itemPushes(w, branch).length;
  comment(w, '/answer run-again');
  // a kill after the carried reply, before the move that records it (the move's first clock read)
  let dead = false;
  const now = () => { if (!dead && replies(w).length === 1 && decided(w).length === 0) { dead = true; throw new Error('killed here'); } return new Date(w.now); };
  await goTest(w, { ctx: { now } });
  assert.ok(dead, 'killed after the reply');
  assert.ok(w.cp().held, 'the move did not run');
  secondEngine(w);
  const r = await goTest(w);
  assert.deepStrictEqual([r.end, r.reason], ['tested', null], JSON.stringify(r));
  assert.deepStrictEqual(replies(w), ['Carried out: /answer run-again.']);
  assert.strictEqual(itemPushes(w, branch).length - pushes, 1, 'one push');
  assert.strictEqual(w.cp().commit, w.remoteBranch(branch));
  assert.strictEqual(decided(w).length, 1);
  assert.strictEqual(w.cp().roundTrips, 2);
});

test('a run-again clears baseRed in its move: the Test it sets running finds none', async (t) => {
  const w = await heldAtTest(t);
  checkpoint.writeCheckpoint(w.itemDir, checkpoint.bump(w.cp(), { baseRed: { base: w.cp().base, command: 'npm test' } }), w.ctx().now);
  let atRun = null;
  w.testQueue.push({ act: () => { atRun = w.cp(); } });
  comment(w, '/answer run-again');
  const r = await goTest(w);
  assert.deepStrictEqual([r.end, r.reason], ['tested', null], JSON.stringify(r));
  assert.strictEqual(atRun.baseRed, null);
});

test('the pickup on a run-again at Test: answer and answeredAt from the comment, behind only when deps.behind is set', async (t) => {
  const WHEN = '2026-12-16T10:00:00Z';
  const pickedUp = (w) => { const id = ++w.commentIds; w.comments.push({ number: 7, id, login: 'boss', type: 'User', body: '/answer run-again', createdAt: WHEN }); return id; };
  const plain = await heldAtTest(t);
  const plainId = pickedUp(plain);
  await goTest(plain);
  const [p] = decided(plain);
  assert.deepStrictEqual([p.decision, p.answer, p.answeredAt, 'behind' in p], ['run-again', plainId, WHEN, false]);
  const behind = await heldAtTest(t);
  const behindId = pickedUp(behind);
  await goTest(behind, { deps: { behind: 'acme/widgets#8' } });
  const [b] = decided(behind);
  assert.deepStrictEqual([b.decision, b.answer, b.answeredAt, b.behind], ['run-again', behindId, WHEN, 'acme/widgets#8']);
});

// ---- #6957: the branch brought up to date before each Build visit and Test run ----

const SETTINGS_ISSUE = 11;
const CARD = '.claude-tweaks/project-card.yml';
// The settings issue holding an admin's `/set branches-up-to-date {value}` line; a later call's line is the newer one.
function setBranches(w, value) {
  if (!w.issues.has(SETTINGS_ISSUE)) w.issues.set(SETTINGS_ISSUE, goodIssue({ number: SETTINGS_ISSUE, title: 'Engine settings', body: 'text', labels: ['engine-settings'] }));
  w.permissions.boss = 'admin';
  w.comments.push({ number: SETTINGS_ISSUE, id: ++w.commentIds, login: 'boss', type: 'User', body: `/set branches-up-to-date ${value}` });
}
// A gate that ends the run before `phase` (of visit `visit`, any visit when absent).
const atPhase = (phase, visit) => (s, cp) => (checkpoint.phaseOf(cp) === phase && (visit === undefined || (cp.visit || 1) === visit) ? { end: `at-${phase}`, reason: null } : null);
const buildStarts = (w) => w.events().filter((e) => e.kind === 'started' && e.station === 'build' && e.step === 'implement');
const testFinished = (w) => w.events().filter((e) => e.kind === 'finished' && e.station === 'test');
const fieldsOf = (e) => Object.fromEntries(['branchState', 'conflictFiles', 'cause'].filter((k) => k in e).map((k) => [k, e[k]]));
// A worker that notes the HEAD, the checkpoint and the events it starts with, then edits src/a.js.
const seeing = (box, text = 'v2') => ({
  act: ({ workDir, w }) => {
    Object.assign(box, { head: w.sh(workDir, 'rev-parse', 'HEAD'), cp: w.cp(), events: w.events() });
    fs.appendFileSync(path.join(workDir, 'src', 'a.js'), `// ${text}\n`);
  },
  card: cardText('done'),
});
const merges = (w, branch) => w.sh(w.bare, 'rev-list', '--merges', '--count', w.remoteBranch(branch));
// The item at the start of its second Build visit (visit 1's tests failed and its base passed: a trip back), main not moved.
async function atSecondVisit(t, { on = false } = {}) {
  const w = world(t);
  if (on) setBranches(w, 'on rule 1');
  w.queue.push(edit('v1'));
  w.testQueue.push(failedOut('not ok 1 - x\n'));
  w.baseQueue.push({});
  const r = await go(w, { deps: { beforeStep: atPhase('implement', 2) } });
  assert.deepStrictEqual([r.end, r.reason], ['at-implement', null], JSON.stringify(r));
  return w;
}
// The item with its Build passed and pushed, before its first Test run.
async function atFirstTest(t, { on = false } = {}) {
  const w = world(t);
  if (on) setBranches(w, 'on rule 1');
  w.queue.push(edit('v1'));
  const r = await go(w, { deps: { beforeStep: atPhase('test') } });
  assert.deepStrictEqual([r.end, r.reason], ['at-test', null], JSON.stringify(r));
  return w;
}

test('AC4.5: off, a second Build visit behind main carries branchState behind and the remote is unchanged', async (t) => {
  const w = await atSecondVisit(t);
  const { branch, commit } = w.cp();
  const trunk = trunkCommit(w, 't.txt', 'from main\n');
  const box = {};
  w.queue.push(seeing(box));
  const r = await go(w);
  assert.strictEqual(r.end, 'reviewed', JSON.stringify(r));
  assert.deepStrictEqual(buildStarts(w).map(fieldsOf), [{}, { branchState: 'behind' }]);
  assert.strictEqual(box.head, commit, 'the visit starts from the branch as it was');
  assert.strictEqual(w.remoteBranch('trunk'), trunk);
  assert.strictEqual(merges(w, branch), '0', 'nothing merged');
  assert.strictEqual(w.sh(w.bare, 'rev-parse', `${w.remoteBranch(branch)}^`), commit, 'only the visit\'s own commit was pushed on top');
});

test('AC4.6: off, a Test run behind main carries behind on its finished event', async (t) => {
  const w = await atFirstTest(t);
  const { branch, commit } = w.cp();
  trunkCommit(w, 't.txt', 'from main\n');
  const r = await goTest(w);
  assert.deepStrictEqual([r.end, r.reason], ['tested', null], JSON.stringify(r));
  assert.deepStrictEqual(testFinished(w).map(fieldsOf), [{ branchState: 'behind' }]);
  assert.deepStrictEqual([w.remoteBranch(branch), w.cp().commit], [commit, commit]);
});

test('AC5.1 AC5.3 AC5.4: on, behind, no conflict: the visit starts from the merged commit, no sent-back, no try, no trip, the same number of started events as off', async (t) => {
  const runOf = async (on) => {
    const w = await atSecondVisit(t, { on });
    const trunk = trunkCommit(w, 't.txt', 'from main\n');
    const before = w.cp();
    const box = {};
    w.queue.push(seeing(box));
    const r = await go(w);
    assert.strictEqual(r.end, 'reviewed', JSON.stringify(r));
    return { w, trunk, before, box };
  };
  const off = await runOf(false);
  const on = await runOf(true);
  const startedCount = (w) => w.events().filter((e) => e.kind === 'started').length;
  assert.strictEqual(startedCount(on.w), startedCount(off.w));
  const { w, trunk, before, box } = on;
  assert.deepStrictEqual(buildStarts(w).map((e) => [e.try, fieldsOf(e)]), [[1, {}], [1, { branchState: 'brought-up-to-date' }]], 'no try used');
  assert.deepStrictEqual(seq(w).filter((e) => e.startsWith('sent-back')), ['sent-back:test.affected#1:tests-failed'], 'only visit 1\'s trip');
  assert.strictEqual(w.cp().roundTrips, before.roundTrips);
  // Proof(irreversible-side-effect): main on the origin is never pushed to
  assert.strictEqual(w.remoteBranch('trunk'), trunk);
  // the worker's launch saw HEAD at the merge of the branch and main, the merge the visit's commit is pushed on
  assert.deepStrictEqual([w.sh(w.workDir, 'rev-parse', `${box.head}^1`), w.sh(w.workDir, 'rev-parse', `${box.head}^2`)], [before.commit, trunk]);
  assert.strictEqual(w.sh(w.bare, 'rev-parse', `${w.remoteBranch(before.branch)}^`), box.head);
  assert.strictEqual(merges(w, before.branch), '1');
});

test('AC6.3: on, a conflict: the visit goes on, its started event carries conflict and conflictFiles', async (t) => {
  const w = await atSecondVisit(t, { on: true });
  trunkCommit(w, 'src/a.js', 'the same place, another way\n');
  const before = w.cp();
  const box = {};
  w.queue.push(seeing(box));
  const r = await go(w, { deps: { beforeStep: atPhase('checks') } });
  assert.strictEqual(r.end, 'at-checks', JSON.stringify(r));
  assert.deepStrictEqual(buildStarts(w).map(fieldsOf), [{}, { branchState: 'conflict', conflictFiles: 1 }]);
  assert.strictEqual(w.launches.length, 2, 'the worker was launched');
  assert.deepStrictEqual([box.head, w.remoteBranch(before.branch)], [before.commit, before.commit]);
  assert.ok(!kinds(w).includes('waiting'), seq(w).join('\n'));
});

test('AC7.5: on, the branch moved by another hand: update-failed moved and the visit goes on', async (t) => {
  const w = await atSecondVisit(t, { on: true });
  const { branch } = w.cp();
  trunkCommit(w, 't.txt', 'from main\n');
  w.sh(w.seed, 'commit', '--allow-empty', '-m', 'by hand');
  const hand = w.sh(w.seed, 'rev-parse', 'HEAD');
  w.sh(w.seed, 'push', 'origin', `+HEAD:refs/heads/${branch}`);
  w.queue.push(edit('v2'));
  const r = await go(w, { deps: { beforeStep: atPhase('checks') } });
  assert.strictEqual(r.end, 'at-checks', JSON.stringify(r));
  assert.deepStrictEqual(buildStarts(w).map(fieldsOf), [{}, { branchState: 'update-failed', cause: 'moved' }]);
  assert.strictEqual(w.launches.length, 2);
  assert.ok(!kinds(w).includes('waiting'), seq(w).join('\n'));
  assert.strictEqual(w.remoteBranch(branch), hand);
});

test('AC9.1: an item\'s first Build visit carries no branchState', async (t) => {
  for (const on of [false, true]) {
    const w = world(t);
    if (on) setBranches(w, 'on rule 1');
    w.queue.push(edit());
    assert.strictEqual((await go(w)).end, 'reviewed');
    const starts = buildStarts(w);
    assert.strictEqual(starts.length, 1);
    assert.ok(!('branchState' in starts[0]), JSON.stringify(starts[0]));
    assert.deepStrictEqual(testFinished(w).map(fieldsOf), [{ branchState: 'current' }]);
  }
});

test('AC10.1: behind grows in the same move as the visit event', async (t) => {
  const w = await atSecondVisit(t);
  assert.deepStrictEqual(checkpoint.branchVisitsOf(w.cp()), checkpoint.BRANCH_VISITS_ZERO, 'a failed Test is no visit');
  trunkCommit(w);
  const box = {};
  w.queue.push(seeing(box));
  assert.strictEqual((await go(w, { deps: { beforeStep: atPhase('checks') } })).end, 'at-checks');
  // read by the worker the started move launched: its event and the count are on disk together
  assert.strictEqual(buildStarts({ events: () => box.events }).pop().branchState, 'behind');
  assert.deepStrictEqual(box.cp.branchVisits, { behind: 1, updated: false, conflictFiles: null });
  assert.strictEqual(box.cp.branchUpdate, null);
});

test('AC15.1: the red-base Test, setting off, writes its events as before plus branchState on finished', async (t) => {
  const w = await redBaseWait(t);
  const before = w.events().length;
  trunkCommit(w, 't.txt', 'from main\n');
  assert.strictEqual((await goTest(w)).end, 'tested');
  const added = w.events().slice(before);
  assert.deepStrictEqual(added.filter((e) => 'branchState' in e).map((e) => [e.kind, fieldsOf(e)]), [['finished', { branchState: 'current' }]]);
  assert.ok(w.events().slice(0, before).every((e) => !('branchState' in e)), 'the red base\'s own run writes none');
});

test('AC17.2: a kill between the update\'s push and the started event starts the visit once, carrying brought-up-to-date', async (t) => {
  // the two crash points: after beforePush's `updating` put and before the push lands; after the merged put and before the started move.
  // A kill is sticky: from it on every process start and every clock read (each write reads the clock) throws, so nothing more is done.
  for (const point of ['before-push', 'after-merged-put']) {
    const w = await atSecondVisit(t, { on: true });
    const { branch, commit: old } = w.cp();
    trunkCommit(w, 't.txt', 'from main\n');
    let dead = false;
    const die = () => { dead = true; throw new Error('killed here'); };
    const exec = (file, args, o) => { if (dead || (point === 'before-push' && file === 'git' && args.includes('push'))) die(); return w.exec(file, args, o); };
    const now = () => {
      if (dead) die();
      if (point === 'after-merged-put' && w.cp().branchUpdate) die();
      return new Date(w.now);
    };
    w.queue.push(edit('v2'));
    await go(w, { ctx: { now }, deps: { exec } }).catch(() => null);
    assert.ok(dead, point);
    assert.strictEqual(buildStarts(w).length, 1, `${point}: visit 2 has not started`);
    if (point === 'before-push') assert.deepStrictEqual([typeof w.cp().updating, w.remoteBranch(branch)], ['string', old]);
    else assert.deepStrictEqual(w.cp().branchUpdate, { commit: w.remoteBranch(branch) });
    secondEngine(w);
    const r = await go(w);
    assert.strictEqual(r.end, 'reviewed', `${point}: ${JSON.stringify(r)}`);
    assert.deepStrictEqual(buildStarts(w).map(fieldsOf), [{}, { branchState: 'brought-up-to-date' }], point);
    assert.strictEqual(w.launches.length, 2, `${point}: one worker for visit 2`);
    assert.strictEqual(merges(w, branch), '1', `${point}: one merge commit on the branch`);
    const cp = w.cp();
    assert.deepStrictEqual([cp.updating, cp.branchUpdate, cp.branchVisits.behind], [null, null, 1], point);
  }
});

test('AC18.3 AC18.4: a Test run that ends in a setup fault or fails its tests writes no visit, and the next visit carries the pushed update', async (t) => {
  for (const ending of ['setup', 'tests-failed']) {
    const w = await atFirstTest(t, { on: true });
    trunkCommit(w, 't.txt', 'from main\n');
    if (ending === 'setup') w.testQueue.push({ result: { outcome: 'failed', reason: 'launch-error', detail: 'sandbox-exec exit 71' } });
    else { w.testQueue.push(failedOut('not ok 1 - x\n')); w.baseQueue.push({}); }
    const r = ending === 'setup' ? await goTest(w) : await go(w, { deps: { beforeStep: atPhase('implement', 2) } });
    if (ending === 'setup') assert.deepStrictEqual([r.end, r.reason], ['waiting', 'setup'], JSON.stringify(r));
    else {
      assert.strictEqual(r.end, 'at-implement', JSON.stringify(r));
      const [sent] = w.events().filter((e) => e.kind === 'sent-back');
      assert.strictEqual(sent.reason, 'tests-failed');
      assert.ok(!('branchState' in sent), JSON.stringify(sent));
    }
    let cp = w.cp();
    assert.deepStrictEqual(cp.branchUpdate, { commit: w.remoteBranch(cp.branch) }, `${ending}: the pushed update is remembered`);
    assert.deepStrictEqual(checkpoint.branchVisitsOf(cp), checkpoint.BRANCH_VISITS_ZERO, `${ending}: no visit counted`);
    assert.deepStrictEqual(w.events().filter((e) => 'branchState' in e), [], ending);
    if (ending === 'setup') assert.deepStrictEqual([(await goTest(w)).end], ['tested']);
    else { w.queue.push(edit('v2')); assert.strictEqual((await go(w, { deps: { beforeStep: atPhase('checks') } })).end, 'at-checks'); }
    assert.deepStrictEqual(w.events().filter((e) => 'branchState' in e).map((e) => [e.kind, fieldsOf(e)]), [[ending === 'setup' ? 'finished' : 'started', { branchState: 'brought-up-to-date' }]], ending);
    cp = w.cp();
    assert.deepStrictEqual([cp.branchVisits.behind, cp.branchVisits.updated, cp.branchUpdate], [1, true, null], ending);
  }
});

test('AC18.1 AC18.2: a passing Test run\'s finished event carries its branchState, a failed run\'s sent-back carries none, and no Test run writes a started event', async (t) => {
  const w = world(t);
  w.queue.push(edit('v1'), edit('v2'));
  w.testQueue.push(failedOut('not ok 1 - x\n'));
  w.baseQueue.push({});
  assert.strictEqual((await go(w)).end, 'reviewed');
  const sent = w.events().filter((e) => e.kind === 'sent-back');
  assert.strictEqual(sent.length, 1);
  assert.ok(!('branchState' in sent[0]), JSON.stringify(sent[0]));
  assert.deepStrictEqual(testFinished(w).map((e) => [e.outcome, fieldsOf(e)]), [['passed', { branchState: 'current' }]]);
  assert.strictEqual(w.events().filter((e) => e.kind === 'started' && e.station === 'test').length, 0);
  // a third-trip hold at Test carries none either
  const h = await heldAtTest(t);
  assert.ok(h.events().filter((e) => e.kind === 'held').every((e) => !('branchState' in e)));
});

test('a restarted launch and a second try in a Build visit repeat the remembered branchState and count behind once', async (t) => {
  const w = await atSecondVisit(t);
  trunkCommit(w);
  // try 1 of visit 2 is killed in its worker; a second engine repeats it, and it ends at a ceiling, so try 2 follows
  await new Promise((resolve) => { w.queue.push({ ...edit('lost'), hang: true, onHang: resolve }); go(w); });
  secondEngine(w);
  const box = {};
  w.queue.push({ outcome: 'ceiling', reason: 'turns', card: null }, seeing(box));
  assert.strictEqual((await go(w, { deps: { beforeStep: atPhase('checks') } })).end, 'at-checks');
  assert.deepStrictEqual(buildStarts(w).slice(1).map((e) => [e.try, fieldsOf(e)]), [[1, { branchState: 'behind' }], [1, { branchState: 'behind' }], [2, { branchState: 'behind' }]]);
  assert.ok(kinds(w).includes('interrupted'), 'the launch was repeated after a restart');
  assert.deepStrictEqual(box.cp.branchVisits, { behind: 1, updated: false, conflictFiles: null });
  assert.deepStrictEqual(box.cp.branchVisit, { visit: 2, fields: { branchState: 'behind' } });
});

test('a remembered update then a later visit behind again keeps the question\'s brought-up-to-date line', async (t) => {
  // the update a failed Test pushed is remembered; the next visit finds a conflict with main: its own state, and the count
  // still says the branch was brought up to date (branchVisits.updated, the source of the question's line)
  const w = await atFirstTest(t, { on: true });
  trunkCommit(w, 't.txt', 'from main\n');
  w.testQueue.push(failedOut('not ok 1 - x\n'));
  w.baseQueue.push({});
  assert.strictEqual((await go(w, { deps: { beforeStep: atPhase('implement', 2) } })).end, 'at-implement');
  assert.ok(w.cp().branchUpdate, 'the update is remembered');
  trunkCommit(w, 'src/a.js', 'the same place, another way\n');
  w.queue.push(edit('v2'));
  assert.strictEqual((await go(w, { deps: { beforeStep: atPhase('checks') } })).end, 'at-checks');
  assert.deepStrictEqual(fieldsOf(buildStarts(w).pop()), { branchState: 'conflict', conflictFiles: 1 });
  assert.deepStrictEqual(w.cp().branchVisits, { behind: 1, updated: true, conflictFiles: 1 });
  assert.strictEqual(w.cp().branchUpdate, null);
});

test('after an update, a guarded file changed only on main does not hold the item', async (t) => {
  // the file is under the engine's own guarded globs and, on the card, a screen path: the check after Build judges the change
  // against the item's base, which the update moved to main's tip
  const w = await atSecondVisit(t, { on: true });
  const card = w.files.get(CARD);
  w.files.set(CARD, { ...card, text: card.text.replace('screens: []', 'screens:\n  - plugin/engine/**') });
  const trunk = trunkCommit(w, 'plugin/engine/notes.md', 'from main\n');
  w.queue.push(edit('v2'));
  const r = await go(w);
  assert.strictEqual(r.end, 'reviewed', JSON.stringify(r));
  assert.ok(!kinds(w).includes('held'), seq(w).join('\n'));
  assert.strictEqual(fieldsOf(buildStarts(w).pop()).branchState, 'brought-up-to-date');
  assert.deepStrictEqual([w.cp().base, w.sh(w.workDir, 'rev-parse', 'refs/engine/base')], [trunk, trunk]);
});

test('a third-trip hold after a failed Test that pushed an update says the branch was brought up to date', async (t) => {
  // a failed Test run is no visit, so its pushed update lives only in cp.branchUpdate when the question is asked
  const w = await atFirstTest(t, { on: true });
  checkpoint.writeCheckpoint(w.itemDir, checkpoint.bump(w.cp(), { roundTrips: 2 }), w.ctx().now);
  trunkCommit(w, 't.txt', 'from main\n');
  w.testQueue.push(failedOut('not ok 1 - x\n'));
  w.baseQueue.push({});
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['held', 'third-trip-back'], JSON.stringify(r));
  const asked = questions(w).pop();
  assert.ok(asked.body.includes('its branch was brought up to date with main before this visit'), asked.body);
  const cp = w.cp();
  assert.deepStrictEqual(cp.branchUpdate, { commit: w.remoteBranch(cp.branch) }, 'the update still reaches the next visit event');
});

async function stopBeforeRead(t, phase, visit) {
  const w = phase === 'implement' ? await atSecondVisit(t, { on: true }) : await atFirstTest(t, { on: true });
  const { branch, commit } = w.cp();
  trunkCommit(w, 't.txt', 'from main\n');
  const started = buildStarts(w).length;
  const pushes = w.pushes.length;
  const gitCalls = [];
  const exec = (file, args, o) => { if (file === 'git') gitCalls.push(args); return w.exec(file, args, o); };
  const ctl = new AbortController();
  const r = await go(w, { signal: ctl.signal, deps: { exec, beforeStep: (s, cp) => { if (checkpoint.phaseOf(cp) === phase && (cp.visit || 1) === visit) ctl.abort('pause'); return null; } } });
  assert.deepStrictEqual([r.end, r.reason], ['interrupted', 'pause'], JSON.stringify(r));
  assert.ok(!gitCalls.some((a) => a.includes('fetch') || a.includes('merge') || a.includes('push')), JSON.stringify(gitCalls));
  assert.strictEqual(w.pushes.length, pushes);
  assert.deepStrictEqual([w.remoteBranch(branch), w.cp().commit, w.cp().branchUpdate ?? null], [commit, commit, null]);
  assert.strictEqual(buildStarts(w).length, started, 'no started event');
  assert.strictEqual(testFinished(w).length, 0);
}

test('a stop signalled before a Build visit, setting on and the branch behind, fetches, merges and pushes nothing', (t) => stopBeforeRead(t, 'implement', 2));

test('a stop signalled before a Test run, setting on and the branch behind, fetches, merges and pushes nothing', (t) => stopBeforeRead(t, 'test', 1));

// #6957: the setting is read only when the branch is behind, and a red base's update shares its fetch with the read.
async function countingSettings(fn) {
  const real = settings.branchesSetting;
  let reads = 0;
  settings.branchesSetting = (s) => { reads++; return real(s); };
  try { await fn(); } finally { settings.branchesSetting = real; }
  return reads;
}

test('a Test run on a branch that holds main reads no setting; one behind main reads it once', async (t) => {
  const w = await atFirstTest(t, { on: true });
  const current = await countingSettings(async () => {
    const r = await goTest(w);
    assert.deepStrictEqual([r.end, r.reason], ['tested', null], JSON.stringify(r));
  });
  assert.deepStrictEqual(testFinished(w).map(fieldsOf), [{ branchState: 'current' }]);
  assert.strictEqual(current, 0, 'a current branch makes no settings read');
  const behind = await atFirstTest(t, { on: true });
  trunkCommit(behind, 't.txt', 'from main\n');
  const reads = await countingSettings(async () => { await goTest(behind); });
  assert.deepStrictEqual(testFinished(behind).map(fieldsOf), [{ branchState: 'brought-up-to-date' }]);
  assert.strictEqual(reads, 1);
});

test('a red base\'s update and the run\'s branch read share one fetch of main', async (t) => {
  const w = await redBaseWait(t);
  trunkCommit(w, 't.txt', 'from main\n');
  let fetches = 0;
  const exec = (file, args, o) => { if (file === 'git' && args.includes('fetch')) fetches++; return w.exec(file, args, o); };
  const r = await goTest(w, { deps: { exec } });
  assert.deepStrictEqual([r.end, r.reason], ['tested', null], JSON.stringify(r));
  assert.strictEqual(passedTest(w).branchState, 'current');
  assert.strictEqual(fetches, 1, 'one fetch of main on the pass');
});
