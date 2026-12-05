'use strict';
// Bringing the branch up to date after a red base (#6572): the update from main, its stops and the kills around its push.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { readText } = require('../../helpers/read-skill');
const LIB = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib');
const checkpoint = require(path.join(LIB, 'engine', 'checkpoint'));
const events = require(path.join(LIB, 'engine', 'events'));
const { world } = require('./engine-world');
const { go, edit, seq, kinds, secondEngine, SETUP_SCOPE, failedOut, waitingEvents, trunkCommit, goTest, redBaseWait } = require('./run-item-harness');

const itemPushes = (w, branch) => w.pushes.filter((p) => p.args.some((a) => typeof a === 'string' && a.includes(`refs/heads/${branch}`)));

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

test('AC7: main not moved — tested again on the same commit; a second red waits with no base run', async (t) => {
  const w = await redBaseWait(t);
  const before = w.cp();
  w.testQueue.push(failedOut('not ok 1 - x\n'));
  const r = await goTest(w);
  assert.deepStrictEqual([r.end, r.reason], ['waiting', 'setup'], JSON.stringify(r));
  const cp = w.cp();
  assert.strictEqual(cp.commit, before.commit);
  assert.strictEqual(cp.updating, null);
  assert.strictEqual(w.baseRuns.length, 1);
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
});

