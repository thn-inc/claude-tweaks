'use strict';
// A kill during and after the base comparison (#6572): every write and process start, resumed into a repeated Test.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const LIB = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib');
const files = require(path.join(LIB, 'engine', 'files'));
const events = require(path.join(LIB, 'engine', 'events'));
const baseState = require(path.join(LIB, 'engine', 'base-state'));
const { world, SLUG } = require('./engine-world');
const { go, edit, seq, kinds, secondEngine, failedOut, waitingEvents, trunkCommit, goTest, redBaseWait } = require('./run-item-harness');

// What the working copy was on when a test command started in it: the commit, the branch ('DETACHED' when none) and the tree.
function copyState(w, opts) {
  const head = w.sh(opts.workingCopy, 'rev-parse', 'HEAD');
  let ref;
  try { ref = w.sh(opts.workingCopy, 'symbolic-ref', 'HEAD'); } catch { ref = 'DETACHED'; }
  return { head, ref, tree: w.sh(opts.workingCopy, 'write-tree') };
}

test('a kill during the base run repeats Test on the item\'s commit', async (t) => {
  const w = world(t);
  w.queue.push(edit('v1'));
  w.testQueue.push(failedOut('not ok 1 - x\n'));
  await new Promise((resolve) => {
    w.baseQueue.push({ hang: true, onHang: () => resolve() });
    go(w); // never settles
  });
  const before = w.cp();
  assert.notStrictEqual(w.sh(w.workDir, 'rev-parse', 'HEAD'), before.commit, 'the kill left the copy at the base');
  secondEngine(w);
  let seen = null;
  w.testQueue.push({ act: ({ opts }) => { seen = copyState(w, opts); } });
  const r = await go(w);
  assert.strictEqual(r.end, 'reviewed', JSON.stringify(r));
  const cp = w.cp();
  assert.deepStrictEqual([seen.head, seen.ref], [cp.commit, `refs/heads/${cp.branch}`]);
  assert.strictEqual(seen.tree, w.sh(w.workDir, 'rev-parse', `${cp.commit}^{tree}`));
  assert.deepStrictEqual(seq(w).filter((e) => e.startsWith('interrupted')), ['interrupted:test.affected#1:engine-restart']);
  assert.ok(!kinds(w).includes('sent-back'), seq(w).join('\n'));
  assert.strictEqual(cp.roundTrips, 0);
});

// Every crash point of a path, numbered by wrapping the seams the engine writes and starts processes through: `exec`, the test
// command, the `files.js` atomic writes and the events append. The point `killAt` is the kill: a sync seam throws there and every
// later seam throws too (so nothing the engine does on a throw writes); the test command never settles.
function crashSeams(w, { killAt = Infinity, armed = false, disarmAtTest = false } = {}) {
  const st = { armed, n: 0, names: [], dead: false, died: null };
  const diedHang = new Promise((resolve) => { st.died = resolve; });
  const point = (name) => {
    if (st.dead) throw new Error('killed here (already dead)');
    if (!st.armed) return false;
    st.n += 1;
    st.names.push(`${st.n}. ${name}`);
    if (st.n === killAt) { st.dead = true; return true; }
    return false;
  };
  const kill = () => { throw new Error('killed here'); };
  const exec = (file, args, o) => {
    const words = args.filter((a) => typeof a === 'string' && !a.startsWith('-') && !a.includes('/') && !a.includes('='));
    if (point(`${file} ${words.slice(0, 2).join(' ')}`)) kill();
    return w.exec(file, args, o);
  };
  const runTestCommand = async (o) => {
    if (st.dead) { st.died(); await new Promise(() => {}); }
    const base = copyState(w, o).ref === 'DETACHED';
    if (point(`test command (${base ? 'base' : 'item'} run)`)) { st.died(); await new Promise(() => {}); }
    if (disarmAtTest) st.armed = false;
    const before = w.testRuns.length;
    const r = await w.testRunner(o);
    if (!armed && !disarmAtTest && w.testRuns.length > before) st.armed = true; // the item's failed run has ended: the comparison starts
    return r;
  };
  const real = { writeAtomic: files.writeAtomic, writeJsonAtomic: files.writeJsonAtomic, appendFileSync: fs.appendFileSync };
  files.writeAtomic = (f, text) => { if (point(`write ${path.basename(f)}`)) kill(); return real.writeAtomic(f, text); };
  files.writeJsonAtomic = (f, v) => { if (point(`write ${path.basename(f)}`)) kill(); return real.writeJsonAtomic(f, v); };
  fs.appendFileSync = (f, ...rest) => {
    if (typeof f === 'string' && path.basename(f) === 'events.jsonl' && f.startsWith(w.dir) && point('append events.jsonl')) kill();
    return real.appendFileSync(f, ...rest);
  };
  const restore = () => { files.writeAtomic = real.writeAtomic; files.writeJsonAtomic = real.writeJsonAtomic; fs.appendFileSync = real.appendFileSync; };
  return { st, diedHang, deps: { exec, runTestCommand }, restore };
}

// Run a scenario once, to the end, counting its crash points; then once per point, killed there, and resume on a second engine.
async function enumerateKills(t, scenario, assertResumed) {
  const counting = await scenario.setup(t);
  const seams = crashSeams(counting.w, scenario.seams);
  try { await scenario.run(counting.w, seams.deps); } finally { seams.restore(); }
  const names = seams.st.names;
  assert.ok(names.length >= scenario.floor, `the path has crash points: ${names.join(' | ')}`);
  t.diagnostic(`${names.length} crash points: ${names.join(' | ')}`);
  for (let k = 1; k <= names.length; k++) {
    const { w } = await scenario.setup(t);
    const killed = crashSeams(w, { ...scenario.seams, killAt: k });
    try {
      const run = scenario.run(w, killed.deps).then(() => {}, () => {});
      await Promise.race([run, killed.diedHang]);
    } finally { killed.restore(); }
    assert.ok(killed.st.dead, `point ${names[k - 1]} was reached`);
    secondEngine(w);
    w.testQueue.length = 0;
    w.baseQueue.length = 0;
    let seen = null;
    w.testQueue.push({ act: ({ opts }) => { seen = copyState(w, opts); } });
    const r = await scenario.resume(w);
    await assertResumed(w, r, seen, `killed at ${names[k - 1]}`);
  }
  return names;
}

function assertRepeatedTest(w, r, seen, where) {
  assert.deepStrictEqual([r.end, r.reason], ['tested', null], `${where}: ${JSON.stringify(r)}`);
  assert.ok(seen, `${where}: Test ran again`);
  const cp = w.cp();
  assert.strictEqual(seen.head, cp.commit, `${where}: Test ran on the committed head`);
  assert.strictEqual(seen.head, w.remoteBranch(cp.branch), `${where}: that is the remote branch's head`);
  assert.strictEqual(seen.ref, `refs/heads/${cp.branch}`, `${where}: on the item branch, not detached`);
  assert.strictEqual(seen.tree, w.sh(w.workDir, 'rev-parse', `${cp.commit}^{tree}`), `${where}: the tree is the commit's`);
  assert.strictEqual(cp.roundTrips, 0, where);
  assert.ok(!kinds(w).includes('sent-back'), `${where}: ${seq(w).join('\n')}`);
  assert.ok(waitingEvents(w).filter((e) => e.station === 'test' && e.step === 'affected').length <= 1, `${where}: one wait per started wait`);
}

test('AC10: a kill at each write and process start of the comparison resumes into a repeated Test with no trip', async (t) => {
  const scenario = {
    seams: {},
    floor: 8,
    async setup(tt) {
      const w = world(tt);
      w.queue.push(edit('v1'));
      w.testQueue.push(failedOut('not ok 1 - x\n'));
      w.baseQueue.push(failedOut('not ok 1 - x\n'));
      return { w };
    },
    run: (w, deps) => go(w, { deps }),
    // a kill after the repository's failing state was written: the state holds the item back (#7000) until the engine's retry ends it
    resume: (w) => { baseState.clearFailing(w.dir, SLUG); return goTest(w); },
  };
  const names = await enumerateKills(t, scenario, assertRepeatedTest);
  assert.ok(names.some((n) => n.includes('test command (base run)')), names.join(' | '));
  assert.ok(names.some((n) => n.includes('write base-tests.json')) && names.some((n) => n.includes('write base-test.out')), names.join(' | '));
});

test('AC10: a kill at each write and process start of the update resumes into a Test on the branch\'s committed head, with one merge', async (t) => {
  const scenario = {
    seams: { armed: true, disarmAtTest: true },
    floor: 8,
    async setup(tt) {
      const w = await redBaseWait(tt);
      trunkCommit(w, 't.txt', 'from main\n');
      w.testQueue.push({});
      return { w };
    },
    run: (w, deps) => goTest(w, { deps }),
    resume: (w) => goTest(w),
  };
  const names = await enumerateKills(t, scenario, async (w, r, seen, where) => {
    assertRepeatedTest(w, r, seen, where);
    const cp = w.cp();
    assert.strictEqual(w.sh(w.bare, 'rev-list', '--merges', '--count', `refs/heads/${cp.branch}`), '1', `${where}: one merge commit on the remote branch`);
  });
  assert.ok(names.some((n) => n.includes('push')), names.join(' | '));
});

