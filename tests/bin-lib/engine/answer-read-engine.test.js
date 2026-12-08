'use strict';
// The half-minute read, wired into workLoop (#6806): while the main flow waits on a worker, a test command or a sleep, a held
// item's /answer is carried out. Item B is held (or at Accept) in the engine's folder; the engine works item A, whose Build
// worker the test holds open. Through engine.run, over the engine world (real git, fake GitHub, a fake worker).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const LIB = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib');
const engine = require(path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'engine.js'));
const { runItem } = require(path.join(LIB, 'engine', 'run-item'));
const paths = require(path.join(LIB, 'engine', 'paths'));
const checkpoint = require(path.join(LIB, 'engine', 'checkpoint'));
const pauseModule = require(path.join(LIB, 'engine', 'pause'));
const { world, runWith, cliDeps, cardText, goodIssue, SLUG } = require('./engine-world');
const { asked } = require('./accept-fixture');
const { failedOut } = require('./run-item-harness');
const { KNOWS } = require(path.join(LIB, 'engine', 'word'));
const ENGINE_VERSION = require(path.join(LIB, 'engine', 'files')).engineVersion();
const { ANSWER_READ_MS } = require(path.join(LIB, 'engine', 'answer-read'));
const { makePicker } = require(path.join(LIB, 'engine', 'loop'));

const GH_CAP = 4000;
const WHEN = '2026-12-16T10:00:00Z';
const B = 7;
const A = 8;
const KEY_A = `${SLUG}#${A}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const edit = (text = 'the change') => ({
  act: ({ workDir }) => { fs.appendFileSync(path.join(workDir, 'src', 'a.js'), `// ${text}\n`); },
  card: cardText('done'),
});
async function until(what, fn, ms = 6000) {
  const began = Date.now();
  for (;;) {
    const v = fn();
    if (v) return v;
    if (Date.now() - began > ms) assert.fail(`timed out waiting for: ${what}`);
    await sleep(5);
  }
}
const eventsOf = (w, item, kind) => w.events().filter((e) => e.item === item && (!kind || e.kind === kind));
const commentReads = (w, n) => w.calls.filter((c) => c.file === 'gh' && !c.args.includes('--method') && c.args.some((a) => new RegExp(`^repos/acme/widgets/issues/${n}/comments`).test(a))).length;
const comment = (w, body, number = B) => { const id = ++w.commentIds; w.comments.push({ number, id, login: 'boss', type: 'User', body, createdAt: WHEN }); return id; };

// B (#7): taken through Build, Test and Review and held at Merge (`no-merge-grant`) with its question asked and no answer yet.
// A (#8): an open issue the engine is asked to work. The world's pull requests all get a green CI run.
async function twoItems(t, opts = {}) {
  const w = world(t, { ghCap: GH_CAP, autoCi: true, granted: false, untilMerge: false, labelsTrack: true, ...opts });
  w.queue.push(edit());
  const r = await runWith(w, runItem);
  assert.deepStrictEqual([r.end, r.reason], ['held', 'no-merge-grant'], JSON.stringify(r));
  w.permissions.boss = 'admin';
  w.issues.set(A, goodIssue({ number: A, title: 'Another thing' }));
  w.lines.length = 0;
  return w;
}
// A's Build worker, held open until `release()`: `started` resolves when the worker is running.
function holdA(w, { then = () => {} } = {}) {
  let release;
  let started;
  const gate = new Promise((r) => { release = r; });
  const begun = new Promise((r) => { started = r; });
  w.queue.push({ act: async ({ workDir }) => { fs.appendFileSync(path.join(workDir, 'src', 'a.js'), '// A\n'); started(); await gate; then(); }, card: cardText('done') });
  return { release, started: begun };
}
// The exit code of a started engine; an engine that does not end (a read that never ran leaves A's worker held) fails the test
// instead of hanging the suite.
const within = (p, ms = 20000) => Promise.race([p, sleep(ms).then(() => { throw new Error('timed out: the engine did not get there'); })]);
const ended = (e) => within(e.run);
// `engine once #A` over the world; `run` is the promise of its exit code, `state` says whether it has ended.
function startEngine(w, extra = {}) {
  const c = cliDeps(w, { answerReadMs: 20, ...extra });
  const state = { ended: false, code: null };
  const run = engine.run(['once', `#${A}`], c.deps).then((code) => { state.ended = true; state.code = code; return code; });
  return { ...c, run, state };
}

test("AC2: B's decided merge and land are written while A's worker still runs, and launchWorker was called once (A's)", async (t) => {
  const w = await twoItems(t);
  const base = w.launchCount;
  const a = holdA(w);
  const e = startEngine(w);
  await within(a.started);
  // AC2.1: A's worker stays running until the test releases it
  await sleep(80);
  assert.strictEqual(e.state.ended, false, "AC2.1: A's worker is still running, so the engine has not ended");
  // AC2.2: B is held at Merge (no-merge-grant) with an admin's /answer merge on its issue
  assert.strictEqual(w.cp().held.reason, 'no-merge-grant');
  comment(w, '/answer merge');
  // AC2.3: decided merge and the land (mergeCommit) before A's worker is released
  await until("B's decided merge", () => eventsOf(w, B, 'decided').some((x) => x.decision === 'merge'));
  await until("B's land", () => w.cp().mergeCommit);
  assert.strictEqual(e.state.ended, false);
  assert.strictEqual(w.launchCount - base, 1, "launchWorker was called once: A's");
  a.release();
  await ended(e);
  assert.strictEqual(w.launchCount - base, 1, "B needed no worker");
  assert.strictEqual(eventsOf(w, B, 'decided').length, 1);
});

test("AC3.1: with A's launchWorker awaiting a real child process, B's decided event is written before the child exits", async (t) => {
  const w = await twoItems(t);
  let child = null;
  let exited = false;
  t.after(() => { if (child) child.kill(); });
  const launchWorker = async (o) => {
    child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 2000)'], { stdio: 'ignore', windowsHide: true });
    await new Promise((resolve) => child.on('exit', () => { exited = true; resolve(); }));
    return w.launch(o);
  };
  w.queue.push(edit('A'));
  const e = startEngine(w, { launchWorker });
  await until("A's child", () => child);
  comment(w, '/answer merge');
  try {
    await until("B's decided event", () => eventsOf(w, B, 'decided').length === 1);
    assert.strictEqual(exited, false, 'the child is still running');
  } finally { child.kill(); }
  await ended(e);
});

test("AC4.1: under runLoop, an /answer merge on held B is carried out before A's Build worker ends", async (t) => {
  const w = await twoItems(t);
  w.permissions['engine-bot'] = 'write';
  paths.addRepository(w.dir, SLUG);
  const a = holdA(w);
  const readsToken = (o) => /head -c 1|find-generic-password/.test(o.command);
  let slept = 0;
  const c = cliDeps(w, {
    answerReadMs: 20,
    installedVersion: () => '6.182.0',
    every: () => () => {},
    runTestCommand: async (o) => (readsToken(o) ? { outcome: 'failed', reason: null, code: 44, signal: null, output: 'Operation not permitted', cut: false, detail: null } : w.testRunner(o)),
    sleep: async () => { if (++slept > 1) throw new Error('slept too often'); c.state.handler('SIGINT'); },
  });
  let over = false;
  const run = engine.run(['run'], c.deps).then((code) => { over = true; return code; });
  await within(a.started);
  comment(w, '/answer merge');
  await until("B's decided merge", () => eventsOf(w, B, 'decided').some((x) => x.decision === 'merge'));
  assert.strictEqual(over, false, "A's worker has not ended");
  a.release();
  assert.strictEqual(await within(run), 130, c.out.join(''));
  assert.strictEqual(eventsOf(w, B, 'decided').length, 1);
});

test("AC4.2: with the gate holding B's repository back, B's comments are not read and nothing is carried out for B", async (t) => {
  const w = await twoItems(t);
  const a = holdA(w);
  const c = cliDeps(w, { answerReadMs: 20 });
  const loop = { may: () => false, cooling: () => false, quiet: () => false, halt: () => false, ended() {}, pick: () => null };
  const main = engine.engineMain({ deps: c.deps, out: (l) => c.out.push(l), dir: w.dir, slug: SLUG, host: 'github.com', numbers: [A], boot: null, said: true, loop });
  await within(a.started);
  comment(w, '/answer merge');
  const reads = commentReads(w, B);
  const writes = w.writes.length;
  await sleep(150);
  assert.strictEqual(commentReads(w, B), reads, "B's comments are not read");
  assert.strictEqual(eventsOf(w, B, 'decided').length, 0);
  assert.strictEqual(w.writes.length, writes, 'nothing is written');
  a.release();
  await within(main);
  assert.strictEqual(eventsOf(w, B, 'decided').length, 0);
});

// AC4.2, literally: under runLoop, B is held in a second repository the gate holds back (the engine's login has admin there), while A's
// repository is let through. `looked`: whether the gate lets the second repository through too (the control run).
async function gatedRun(t, looked) {
  const w = await twoItems(t);
  const OTHER = 'acme/gadgets';
  w.permissions['engine-bot'] = 'write';
  w.issues.get(B).state = 'CLOSED';
  const from = w.itemDir;
  const to = path.join(w.dir, 'items', 'gadgets-7');
  fs.renameSync(from, to);
  checkpoint.writeCheckpoint(to, { ...checkpoint.readCheckpoint(to), item: `${OTHER}#${B}` }, new Date(w.now));
  paths.addRepository(w.dir, SLUG);
  paths.addRepository(w.dir, OTHER);
  // the engine's own login has write in SLUG; in OTHER, write (the control) or admin (the gate refuses a repository it has admin in)
  wrapExec(w, (file, args) => (file === 'gh' && args.includes(`repos/${OTHER}/collaborators/engine-bot/permission`)
    ? { code: 0, signal: null, stdout: JSON.stringify({ permission: looked ? 'write' : 'admin', role_name: looked ? 'write' : 'admin' }), stderr: '', error: null }
    : undefined));
  const a = holdA(w);
  const readsToken = (o) => /head -c 1|find-generic-password/.test(o.command);
  let slept = 0;
  const c = cliDeps(w, {
    answerReadMs: 20,
    installedVersion: () => '6.182.0',
    every: () => () => {},
    runTestCommand: async (o) => (readsToken(o) ? { outcome: 'failed', reason: null, code: 44, signal: null, output: 'Operation not permitted', cut: false, detail: null } : w.testRunner(o)),
    sleep: async () => { if (++slept > 1) throw new Error('slept too often'); c.state.handler('SIGINT'); },
  });
  const run = engine.run(['run'], c.deps);
  await within(a.started);
  const otherReads = () => w.calls.filter((x) => x.file === 'gh' && x.args.some((s) => new RegExp(`^repos/${OTHER}/issues/${B}/comments`).test(s))).length;
  await sleep(150);
  const seen = otherReads();
  const writes = w.writes.filter((x) => x.path.includes(OTHER)).length;
  a.release();
  await within(run);
  return { seen, writes, w, out: c.out.join('') };
}

test("AC4.2: under runLoop, with B in a repository the gate holds back while A's repository is let through, B's comments are not read and nothing is carried out for B", async (t) => {
  const control = await gatedRun(t, true);
  assert.ok(control.seen > 0, `control: the read looks at B when its repository is let through: ${control.out}`);
  const held = await gatedRun(t, false);
  assert.strictEqual(held.seen, 0, "B's comments are not read");
  assert.strictEqual(held.writes, 0, 'nothing is written for B');
  assert.strictEqual(eventsOf(held.w, B, 'decided').length, 0);
});

test("a pause that comes while B's read turn is in flight: the main flow's return on it settles that turn and books its fault, so the run fails", async (t) => {
  const { w } = await asked(t);
  w.issues.set(A, goodIssue({ number: A, title: 'Another thing' }));
  // B's folder is put aside (a hidden name) until A's worker runs: the main flow's own first pass never meets B, so its fault is
  // booked only by the read's result being given to the main flow
  const aside = path.join(w.dir, 'items', '.aside');
  fs.renameSync(w.itemDir, aside);
  const a = holdA(w);
  let armed = false;
  let reads = 0;
  // B's turn meets a GitHub fault on its first read; at that moment the pause file is written and A's worker is released, so
  // the main flow returns on the pause (its `paused` end) while the read still holds B's result
  wrapExec(w, (file, args) => {
    if (armed && isCommentRead(file, args) && ++reads === 2) {
      pauseModule.createPause(w.dir, { by: 'maintainer', now: false, at: new Date(w.now).toISOString() });
      a.release();
      return { code: 1, signal: null, stdout: '', stderr: 'gh: Server Error (HTTP 502)', error: 'exited with 1' };
    }
    return undefined;
  });
  const e = startEngine(w);
  await within(a.started);
  fs.renameSync(aside, w.itemDir);
  armed = true;
  comment(w, '/answer accept');
  const code = await ended(e);
  const text = e.out.join('');
  assert.ok(text.includes('#7 GitHub could not be read'), text);
  assert.ok(text.includes('paused by you'), `the main flow returned on the pause: ${text}`);
  assert.strictEqual(code, 1, "B's faulted result was booked by the return: failed is true");
});

// The intervals of `ms` that workLoop starts (the read's), each with whether it was unref'd and whether it was cleared.
function trackIntervals(t, ms) {
  const made = [];
  const { setInterval: setIt, clearInterval: clearIt } = globalThis;
  globalThis.setInterval = (fn, delay, ...rest) => {
    const h = setIt(fn, delay, ...rest);
    if (delay !== ms) return h;
    const rec = { unref: false, cleared: false };
    const unref = h.unref.bind(h);
    h.unref = () => { rec.unref = true; return unref(); };
    made.push({ h, rec });
    return h;
  };
  globalThis.clearInterval = (h) => { for (const m of made) if (m.h === h) m.rec.cleared = true; return clearIt(h); };
  const restore = () => { globalThis.setInterval = setIt; globalThis.clearInterval = clearIt; };
  t.after(restore);
  return { made, restore };
}

// A's Build worker is held open while `during` runs; then A is released and the engine runs to its end.
async function whileA(w, during, extra = {}) {
  const base = { launches: w.launchCount, tests: w.testRuns.length };
  const a = holdA(w);
  const e = startEngine(w, extra);
  try {
    await within(a.started);
    await during({ a, e, base });
  } finally { a.release(); }
  await ended(e);
  return { a, e, base };
}
const noBWork = (w, base, what) => {
  assert.strictEqual(w.launchCount - base.launches, 1, `${what}: launchWorker was called once (A's)`);
  assert.strictEqual(w.testRuns.length, base.tests, `${what}: no test command ran`);
};

test('AC5.1: B held with /answer stop writes decided (stop) and stopped before A is released, with no worker and no test command', async (t) => {
  const w = await twoItems(t);
  await whileA(w, async ({ base }) => {
    comment(w, '/answer stop');
    await until("B's decided stop", () => eventsOf(w, B, 'decided').some((x) => x.decision === 'stop'));
    await until("B's stopped", () => eventsOf(w, B, 'stopped').length === 1);
    noBWork(w, base, 'AC5.4 (stop)');
  });
});

test('AC5.2: B at Accept with /answer accept writes decided (accept) and opens its window (the folder stays, #6810), with no worker and no test command', async (t) => {
  const { w } = await asked(t);
  assert.ok(w.cp().question, 'the Accept question is asked');
  w.issues.set(A, goodIssue({ number: A, title: 'Another thing' }));
  await whileA(w, async ({ base }) => {
    comment(w, '/answer accept');
    await until("B's decided accept", () => eventsOf(w, B, 'decided').some((x) => x.decision === 'accept'));
    await until("B's window open", () => { const cp = w.cp(); return cp.verdict === 'accept' && cp.afterAccept !== null && typeof cp.afterAccept === 'object'; });
    noBWork(w, base, 'AC5.4 (accept)');
  });
});

test('AC5.3: B at Accept with /answer take-out <note> opens the revert pull request and writes decided (take-out), with no worker and no test command', async (t) => {
  const { w } = await asked(t);
  assert.ok(w.cp().question, 'the Accept question is asked');
  w.issues.set(A, goodIssue({ number: A, title: 'Another thing' }));
  await whileA(w, async ({ base }) => {
    comment(w, '/answer take-out it broke the empty list');
    await until("B's decided take-out", () => eventsOf(w, B, 'decided').some((x) => x.decision === 'take-out'));
    assert.ok([...w.pulls.values()].some((p) => p.head === 'revert/7-1'), 'the revert pull request is open');
    noBWork(w, base, 'AC5.4 (take-out)');
  });
});

test("AC6: B held with /answer change <note> writes decided (change) behind A before A is released; B's Build starts after A's runItem returned", async (t) => {
  const w = await twoItems(t);
  // the queue is A's worker (held), then B's Build worker after the answer
  const base = { launches: w.launchCount };
  const a = holdA(w);
  w.queue.push(edit('redone'));
  const e = startEngine(w);
  await within(a.started);
  comment(w, '/answer change redo it');
  await until("B's decided change", () => eventsOf(w, B, 'decided').some((x) => x.decision === 'change'));
  const [decided] = eventsOf(w, B, 'decided');
  assert.strictEqual(decided.behind, KEY_A, "AC6.1: decided carries behind '{owner}/{repo}#{A}'");
  assert.strictEqual(w.launchCount - base.launches, 1, "AC6.2: no worker for B while A's worker runs");
  await sleep(100);
  assert.strictEqual(w.launchCount - base.launches, 1, 'AC6.2: still none');
  a.release();
  await ended(e);
  assert.strictEqual(w.launchCount - base.launches, 2, "AC6.3: B's Build worker started in the same engine once run");
  const waits = e.out.join('').split('\n').filter((l) => l.includes('waits for Build behind'));
  assert.strictEqual(waits.length, 1, `AC6.4: one line: ${e.out.join('')}`);
  assert.ok(waits[0].includes(KEY_A) && waits[0].includes(`${SLUG}#${B}`), waits[0]);
});

// ---- #6809: /answer run-again carried out by the half-minute read ----

const runAgainOpts = { ghCap: GH_CAP, autoCi: true, granted: false, untilMerge: false, labelsTrack: true };
const atStep = (phase) => (s, cp) => (checkpoint.phaseOf(cp) === phase ? { end: `at-${phase}`, reason: null } : null);
// B held at Test (third-trip-back, two trips used): its tests fail while its base passes. A is an open issue to work.
async function heldAtTestB(t) {
  const w = world(t, runAgainOpts);
  w.queue.push(edit());
  assert.strictEqual((await runWith(w, runItem, { deps: { beforeStep: atStep('test') } })).end, 'at-test');
  checkpoint.writeCheckpoint(w.itemDir, checkpoint.bump(w.cp(), { roundTrips: 2 }), w.ctx().now);
  w.testQueue.push(failedOut('not ok 1 - x\n'));
  w.baseQueue.push({});
  const r = await runWith(w, runItem);
  assert.deepStrictEqual([r.end, r.reason], ['held', 'third-trip-back'], JSON.stringify(r));
  assert.ok(w.cp().question.offers.includes('run-again'), JSON.stringify(w.cp().question));
  w.permissions.boss = 'admin';
  w.issues.set(A, goodIssue({ number: A, title: 'Another thing' }));
  w.lines.length = 0;
  return w;
}
// B held at Merge's CI step (third-trip-back, two trips used) by a red run; its pull request closed by the hold.
async function heldRedCiB(t) {
  const w = world(t, { ...runAgainOpts, autoCi: false });
  w.queue.push(edit());
  const first = await runWith(w, runItem);
  assert.deepStrictEqual([first.end, first.reason], ['waiting', 'ci'], JSON.stringify(first));
  checkpoint.writeCheckpoint(w.itemDir, checkpoint.bump(w.cp(), { roundTrips: 2 }), w.ctx().now);
  w.runs.push({ id: 4411, event: 'pull_request', status: 'completed', conclusion: 'failure', headSha: w.cp().commit, workflow: 'test.yml' });
  w.jobs.set(4411, [{ id: 9001, name: 'test', status: 'completed', conclusion: 'failure' }]);
  const r = await runWith(w, runItem);
  assert.deepStrictEqual([r.end, r.reason], ['held', 'third-trip-back'], JSON.stringify(r));
  assert.deepStrictEqual(w.cp().question.offers, ['run-again', 'change', 'stop']);
  w.autoCi = true;
  w.permissions.boss = 'admin';
  w.issues.set(A, goodIssue({ number: A, title: 'Another thing' }));
  w.lines.length = 0;
  return w;
}

test("run-again on B held at Test is carried out while A's worker runs, and B waits for Test behind A with no test command for B", async (t) => {
  const w = await heldAtTestB(t);
  const branch = w.cp().branch;
  await whileA(w, async ({ e, base }) => {
    const id = comment(w, '/answer run-again');
    await until("B's decided run-again", () => eventsOf(w, B, 'decided').some((x) => x.decision === 'run-again'));
    await until('the waits line', () => e.out.join('').includes('waits for Test behind'));
    const [d] = eventsOf(w, B, 'decided');
    assert.deepStrictEqual([d.station, d.step, d.answer, d.answeredAt, d.behind], ['test', 'affected', id, WHEN, KEY_A]);
    const cp = w.cp();
    assert.deepStrictEqual([cp.held, cp.question, cp.roundTrips], [null, null, 2]);
    assert.ok(e.out.join('').includes(`answer carried out: run-again; Test runs again on ${branch}`), e.out.join(''));
    const waits = e.out.join('').split('\n').filter((l) => l.includes('waits for Test behind'));
    assert.strictEqual(waits.length, 1, e.out.join(''));
    assert.ok(waits[0].includes(`${SLUG}#${B}`) && waits[0].includes(KEY_A), waits[0]);
    noBWork(w, base, 'run-again at Test');
  });
  assert.strictEqual(eventsOf(w, B, 'decided').length, 1, "the main flow's turn did not decide again");
});

test("run-again on B held at CI is carried out by the half-minute read while A's worker runs: B's pull request closed and a new one opened", async (t) => {
  const w = await heldRedCiB(t);
  const before = w.cp();
  const pullsOfB = () => [...w.pulls.values()].filter((p) => p.head === before.branch);
  assert.deepStrictEqual(pullsOfB().map((p) => p.state), ['closed']);
  await whileA(w, async ({ base }) => {
    const id = comment(w, '/answer run-again');
    await until("B's decided run-again", () => eventsOf(w, B, 'decided').some((x) => x.decision === 'run-again'));
    const [d] = eventsOf(w, B, 'decided');
    assert.deepStrictEqual([d.station, d.step, d.answer, d.answeredAt, 'behind' in d], ['merge', 'ci', id, WHEN, false]);
    await until("B's new pull request", () => pullsOfB().length === 2);
    assert.deepStrictEqual(pullsOfB().map((p) => p.state), ['closed', 'open']);
    assert.strictEqual(w.cp().roundTrips, 2, 'no trip');
    noBWork(w, base, 'run-again at CI');
  });
});

test("a cooled B whose answer the read carries out behind A is not left cooling: B's Build starts in the same run once A's turn ends", async (t) => {
  const w = await twoItems(t);
  const base = { launches: w.launchCount };
  const a = holdA(w);
  w.queue.push(edit('redone'));
  const forB = [];
  const launchWorker = async (o) => { if (String(o.workingCopy).includes('widgets-7')) forB.push(o.name); return w.launch(o); };
  const c = cliDeps(w, { answerReadMs: 20, launchWorker });
  // B's earlier turn faulted: the loop's own picker keeps it cooling for thirty minutes
  const cooldown = new Map([[`${SLUG}#${B}`, c.deps.now().getTime() + 30 * 60 * 1000]]);
  const waited = new Set([`${SLUG}#${B}`]);
  const picker = makePicker({ items: [], cooldown, waited, now: c.deps.now });
  assert.strictEqual(picker.cooling(`${SLUG}#${B}`), true, 'B starts cooling');
  const loop = { may: () => true, cooling: picker.cooling, quiet: picker.quiet, halt: () => false, ended: picker.ended, pick: picker.pick };
  const main = engine.engineMain({ deps: c.deps, out: (l) => c.out.push(l), dir: w.dir, slug: SLUG, host: 'github.com', numbers: [A], boot: null, said: true, loop });
  await within(a.started);
  comment(w, '/answer change redo it');
  await until("B's decided change", () => eventsOf(w, B, 'decided').some((x) => x.decision === 'change'));
  assert.strictEqual(forB.length, 0, "no worker for B while A's worker runs");
  a.release();
  await within(main);
  assert.strictEqual(w.launchCount - base.launches, 2, `B's Build worker started in the same run, not after the cooldown: ${c.out.join('')}`);
  assert.strictEqual(picker.cooling(`${SLUG}#${B}`), false, "the read's behind end cleared B's cooldown");
});

test('AC7: B held with /answer merge, main moved and a conflicting branch: decided (merge, mainMoved) and sent-back (conflict); the turn stops at Build', async (t) => {
  const w = await twoItems(t);
  fs.writeFileSync(path.join(w.seed, 'src', 'a.js'), 'module.exports = 2;\n// elsewhere\n');
  w.sh(w.seed, 'commit', '-am', 'elsewhere');
  w.sh(w.seed, 'push', 'origin', 'trunk');
  const base = { launches: w.launchCount };
  const a = holdA(w);
  w.queue.push(edit('redone'));
  const e = startEngine(w);
  await within(a.started);
  comment(w, '/answer merge');
  await until("B's sent-back", () => eventsOf(w, B, 'sent-back').length === 1);
  const [decided] = eventsOf(w, B, 'decided');
  assert.deepStrictEqual([decided.decision, decided.mainMoved, 'behind' in decided], ['merge', true, false], 'AC7.1');
  assert.strictEqual(eventsOf(w, B, 'sent-back')[0].reason, 'conflict');
  assert.strictEqual(checkpoint.phaseOf(w.cp()), 'implement', 'AC7.2: the read stopped at Build');
  await sleep(100);
  assert.strictEqual(w.launchCount - base.launches, 1, "AC7.3: no worker for B while A's runItem runs");
  a.release();
  await ended(e);
  assert.strictEqual(w.launchCount - base.launches, 2, "AC7.3: B's Build runs after A's runItem returned");
});

// `hook(file, args)` sees every process the world runs; a result it returns replaces the world's.
function wrapExec(w, hook) {
  const orig = w.exec;
  w.exec = (file, args, o) => { const r = hook(file, args, o); return r === undefined ? orig(file, args, o) : r; };
  w.github = w.makeGithub();
}
const ghPath = (file, args) => (file === 'gh' ? args.find((a) => a.startsWith('repos/')) || '' : '');
const isCommentRead = (file, args, n = B) => file === 'gh' && !args.includes('--method') && new RegExp(`^repos/acme/widgets/issues/${n}/comments`).test(ghPath(file, args));
const greenCiFor = (w, prefix) => {
  const pr = [...w.pulls.values()].find((p) => p.head && p.head.startsWith(prefix));
  assert.ok(pr, `a pull request from ${prefix}`);
  w.runs.push({ id: 9100, event: 'pull_request', status: 'completed', conclusion: 'success', headSha: w.remoteBranch(pr.head), workflow: 'test.yml' });
  w.jobs.set(9100, [{ id: 9101, name: 'test', status: 'completed', conclusion: 'success' }]);
};

test('AC13.1: with the pause file present while A\'s worker runs, no comment of B is read and nothing is carried out for B until the pause ends', async (t) => {
  const w = await twoItems(t);
  const tracked = trackIntervals(t, 20);
  await whileA(w, async () => {
    pauseModule.createPause(w.dir, { by: 'maintainer', now: false, at: new Date(w.now).toISOString() });
    comment(w, '/answer merge');
    const reads = commentReads(w, B);
    const writes = w.writes.length;
    await sleep(150);
    assert.strictEqual(commentReads(w, B), reads, "no comment read for B");
    assert.strictEqual(w.writes.length, writes, 'nothing written');
    assert.strictEqual(eventsOf(w, B, 'decided').length, 0);
  });
  assert.strictEqual(eventsOf(w, B, 'decided').length, 0, 'nothing carried out while paused');
  tracked.restore();
  assert.deepStrictEqual(tracked.made.map((m) => m.rec), [{ unref: true, cleared: true }], "the read's interval is unref'd and cleared on the pause's return");
  pauseModule.clearPause(w.dir);
  const again = cliDeps(w, { answerReadMs: 20 });
  await engine.run(['once', `#${A}`], again.deps);
  assert.strictEqual(eventsOf(w, B, 'decided').length, 1, 'once the pause has ended the answer is carried out');
});

test("AC14.1/14.2: A's runItem returning in the middle of B's carry leads to no main-flow turn on B until the read's turn has returned", async (t) => {
  const w = await twoItems(t);
  const base = { launches: w.launchCount };
  const a = holdA(w);
  w.queue.push(edit('redone'));
  let released = false;
  // B's change closes its pull request: there A's worker is released, in the middle of the read's turn on B
  wrapExec(w, (file, args) => {
    if (!released && file === 'gh' && args.includes('PATCH') && ghPath(file, args) === 'repos/acme/widgets/pulls/50') { released = true; a.release(); }
    return undefined;
  });
  const seen = [];
  const launchWorker = async (o) => { seen.push({ name: o.name, forB: String(o.workingCopy).includes('widgets-7'), decided: eventsOf(w, B, 'decided').length }); return w.launch(o); };
  const e = startEngine(w, { launchWorker });
  await within(a.started);
  comment(w, '/answer change redo it');
  await ended(e);
  assert.strictEqual(released, true, "A was released in the middle of B's carry");
  assert.strictEqual(eventsOf(w, B, 'decided').length, 1, 'one decided event for B');
  const forB = seen.filter((s) => s.forB);
  assert.ok(forB.length >= 1, `B's Build worker started in the same engine: ${JSON.stringify(seen)}`);
  for (const s of forB) assert.strictEqual(s.decided, 1, `the worker ${s.name} started after B's decided event was written`);
});

// The exclusion rule's ordering, observed itself: a sequence counter stamps A's release (in the middle of the read's turn on B), the
// last line the read's turn on B prints, and the start of B's Build worker, which only the main flow's turn on B launches.
test("AC14.2: every main-flow step of B comes after the read's turn on B has returned", async (t) => {
  const w = await twoItems(t);
  const a = holdA(w);
  w.queue.push(edit('redone'));
  let seq = 0;
  const line = [];
  let released = false;
  wrapExec(w, (file, args) => {
    if (!released && file === 'gh' && args.includes('PATCH') && ghPath(file, args) === 'repos/acme/widgets/pulls/50') { released = true; line.push({ at: ++seq, what: 'release' }); a.release(); }
    return undefined;
  });
  const launchWorker = async (o) => { if (String(o.workingCopy).includes('widgets-7')) line.push({ at: ++seq, what: 'launch-B', name: o.name }); return w.launch(o); };
  const c = cliDeps(w, { answerReadMs: 20, launchWorker });
  const push = c.out.push.bind(c.out);
  c.out.push = (...l) => { for (const s of l) if (String(s).includes('waits for Build behind')) line.push({ at: ++seq, what: 'read-returned' }); return push(...l); };
  const run = engine.run(['once', `#${A}`], c.deps);
  await within(a.started);
  comment(w, '/answer change redo it');
  await within(run);
  const at = (what) => line.filter((x) => x.what === what).map((x) => x.at);
  assert.strictEqual(at('release').length, 1, "A was released in the middle of B's carry");
  assert.strictEqual(at('read-returned').length, 1, "the read's turn on B returned once");
  assert.ok(at('launch-B').length >= 1, "the main flow's turn on B launched a worker");
  assert.strictEqual(line.filter((x) => x.what === 'launch-B' && /^build/.test(x.name)).length, 1, `B's Build worker was launched exactly once: ${JSON.stringify(line)}`);
  for (const l of at('launch-B')) assert.ok(at('read-returned')[0] < l && at('release')[0] < l, `every worker of B started after the read's turn returned: ${JSON.stringify(line)}`);
  assert.strictEqual(eventsOf(w, B, 'decided').length, 1, "the main flow's turn did not decide again");
});

// A waits for its pull request's CI run, so the engine sleeps its minute (the fake sleep is `during`, then A's CI run is there).
async function sleepingEngine(t, during, { setup = () => {}, extra = {} } = {}) {
  const w = await twoItems(t);
  w.autoCi = false;
  setup(w);
  w.queue.push(edit('A'));
  let slept = 0;
  const e = startEngine(w, {
    sleep: async () => {
      if (++slept > 2) throw new Error('slept too often');
      if (slept === 1) await during(w);
      greenCiFor(w, 'item/8-');
    },
    ...extra,
  });
  const code = await ended(e);
  return { w, e, code, slept };
}

test("AC14.3/14.4: with A waiting for CI and B held with /answer merge, a tick reads B during the sleep, and B is run once in the whole run", async (t) => {
  let carriedInSleep = false;
  const { w, slept } = await sleepingEngine(t, async (w) => {
    comment(w, '/answer merge');
    await until("B's decided merge during the sleep", () => eventsOf(w, B, 'decided').some((x) => x.decision === 'merge'));
    carriedInSleep = true;
  });
  assert.strictEqual(carriedInSleep, true, 'AC14.3');
  assert.strictEqual(slept >= 1, true);
  assert.strictEqual(eventsOf(w, B, 'decided').length, 1, 'AC14.4: exactly one decided event for B');
  assert.strictEqual(w.writes.filter((x) => x.method === 'PUT' && x.path === 'repos/acme/widgets/pulls/50/merge').length, 1, 'AC14.4: B was merged once');
});

test("AC16.5: after the read is turned off by a throw that is no GithubError, the main flow goes on and reads B's answer between jobs", async (t) => {
  let armed = false;
  let thrown = 0;
  const { w, e } = await sleepingEngine(t, async (w) => {
    armed = true;
    comment(w, '/answer merge');
    await until('the read threw', () => thrown === 1);
    await sleep(100); // more ticks: the read is off
    assert.strictEqual(eventsOf(w, B, 'decided').length, 0, 'nothing carried out by the read');
  }, {
    setup: (w) => wrapExec(w, (file, args) => {
      if (armed && thrown === 0 && isCommentRead(file, args)) { thrown++; throw new Error('boom'); }
      return undefined;
    }),
  });
  assert.strictEqual(e.out.join('').split('the half-minute read of answers stopped (boom').length, 2, `said once: ${e.out.join('')}`);
  assert.strictEqual(eventsOf(w, B, 'decided').length, 1, "the main flow's own pass carried it out");
});

test("a read turn that faults: B's turn ends faulted, B goes to settled, workLoop's failed is true, and the main flow goes on with A", async (t) => {
  const w = await twoItems(t);
  let armed = false;
  let reads = 0;
  // the read's own look at B's comments passes; the turn's first read of them is a GitHub fault
  wrapExec(w, (file, args) => {
    if (armed && isCommentRead(file, args) && ++reads === 2) return { code: 1, signal: null, stdout: '', stderr: 'gh: Server Error (HTTP 502)', error: 'exited with 1' };
    return undefined;
  });
  let readsAfter;
  const { e } = await whileA(w, async () => {
    armed = true;
    comment(w, '/answer merge');
    await until("B's turn fault", () => reads >= 2);
    await sleep(100);
    readsAfter = commentReads(w, B);
  });
  const text = e.out.join('');
  assert.ok(text.includes('#7') && text.includes('GitHub could not be read'), text);
  assert.strictEqual(e.state.code, 1, 'failed is true: the exit code is 1');
  assert.strictEqual(commentReads(w, B), readsAfter, 'B is settled: not read again by the read or the main flow');
  assert.strictEqual(eventsOf(w, A, 'held').length, 1, 'the main flow went on with A, through to its hold');
});

test('AC15.1: with no answer on any held item, a worker run of five read periods leads to at least two comment reads of B and to no write for B', async (t) => {
  const w = await twoItems(t);
  await whileA(w, async () => {
    const reads = commentReads(w, B);
    const writes = w.writes.length;
    const events = w.events().length;
    const cpText = fs.readFileSync(path.join(w.itemDir, 'checkpoint.json'), 'utf8');
    const comments = w.comments.length;
    await sleep(5 * 20);
    await until('two reads of B', () => commentReads(w, B) - reads >= 2);
    assert.strictEqual(w.writes.length, writes, 'no write');
    assert.strictEqual(w.comments.length, comments, 'no new comment');
    assert.strictEqual(w.events().length, events, 'no new event');
    assert.strictEqual(fs.readFileSync(path.join(w.itemDir, 'checkpoint.json'), 'utf8'), cpText, 'the checkpoint is untouched');
  });
});

test('an item the host rule refuses is not worked by the read: its line is said once, B is settled and the run fails', async (t) => {
  const w = await twoItems(t);
  const { e } = await whileA(w, async ({ e }) => {
    // B was fine for the main flow's first pass; it is now named on another host than the one this engine works
    paths.addNamed(w.dir, [{ repo: SLUG, number: B, host: 'ghe.example.test' }]);
    const before = w.writes.filter((x) => /issues\/7|pulls\/50/.test(x.path)).length;
    comment(w, '/answer merge');
    await until('the refusal line', () => e.out.join('').includes('named on ghe.example.test'));
    await sleep(100);
    assert.strictEqual(eventsOf(w, B, 'decided').length, 0, 'no turn ran on B');
    assert.strictEqual(w.writes.filter((x) => /issues\/7|pulls\/50/.test(x.path)).length, before, 'nothing written for B');
  });
  assert.strictEqual(e.out.join('').split('named on ghe.example.test').length, 2, 'said once');
  assert.strictEqual(e.state.code, 1, 'refused: the run fails');
  assert.strictEqual(eventsOf(w, B, 'decided').length, 0);
});

test("the read's interval is unref'd and cleared when the run ends", async (t) => {
  const w = await twoItems(t);
  w.queue.push(edit('A'));
  const tracked = trackIntervals(t, 20);
  await ended(startEngine(w));
  tracked.restore();
  assert.deepStrictEqual(tracked.made.map((m) => m.rec), [{ unref: true, cleared: true }]);
});

test("the main flow's own gate rules the read's turn too: with the loop's halt up, no answer is carried out for B", async (t) => {
  const w = await twoItems(t);
  const a = holdA(w);
  const c = cliDeps(w, { answerReadMs: 20 });
  let halted = false;
  const loop = { may: () => true, cooling: () => false, quiet: () => false, halt: () => halted, ended() {}, pick: () => null };
  const main = engine.engineMain({ deps: c.deps, out: (l) => c.out.push(l), dir: w.dir, slug: SLUG, host: 'github.com', numbers: [A], boot: null, said: true, loop });
  try {
    await within(a.started);
    halted = true;
    comment(w, '/answer merge');
    await sleep(150);
    assert.strictEqual(eventsOf(w, B, 'decided').length, 0, 'the halt ended the read\'s turn at its first step');
  } finally { a.release(); }
  await within(main);
  assert.strictEqual(eventsOf(w, B, 'decided').length, 0);
});

// The word during the half-minute read (#6806 with #6807): the interval the read's timer is given is caught, so a test drives its ticks
// by the world's clock instead of waiting thirty real seconds.
function catchTicks(t, ms) {
  const caught = [];
  const { setInterval: setIt } = globalThis;
  globalThis.setInterval = (fn, delay, ...rest) => {
    if (delay === ms) caught.push(fn);
    return setIt(delay === ms ? () => {} : fn, delay, ...rest);
  };
  t.after(() => { globalThis.setInterval = setIt; });
  return caught;
}
const wordsOf = (w) => w.events().filter((e) => e.kind === 'word');
async function ticksDuringA(t, argv, wordsAt) {
  const w = await twoItems(t);
  const caught = catchTicks(t, ANSWER_READ_MS);
  const a = holdA(w);
  const readsToken = (o) => /head -c 1|find-generic-password/.test(o.command);
  const c = cliDeps(w, {
    installedVersion: () => '6.182.0',
    runTestCommand: async (o) => (readsToken(o) ? { outcome: 'failed', reason: null, code: 44, signal: null, output: 'Operation not permitted', cut: false, detail: null } : w.testRunner(o)),
    sleep: async () => { c.state.handler('SIGINT'); },
  });
  if (argv[0] === 'run') w.permissions['engine-bot'] = 'write';
  if (argv[0] === 'run') paths.addRepository(w.dir, SLUG);
  const run = engine.run(argv, c.deps);
  await within(a.started);
  await until("the read's timer", () => caught.length === 1);
  assert.strictEqual(caught.length, 1, 'one thirty-second timer, no other');
  const before = wordsOf(w).length;
  // a worker turn of A lasting 150 s: five ticks, each thirty seconds on
  for (let i = 0; i < 5; i++) { w.tick(ANSWER_READ_MS); caught[0](); await sleep(20); }
  const during = wordsOf(w).length - before;
  a.release();
  await within(run);
  return { during, words: wordsOf(w) };
}

test("AC19.1: under engine run, a worker turn of A lasting 150 s with the default read period leaves at least two word events, and KNOWS holds answers-while-working", async (t) => {
  assert.ok(KNOWS.some((e) => e.name === 'answers-while-working'), 'KNOWS holds answers-while-working');
  const { during, words } = await ticksDuringA(t, ['run']);
  assert.ok(during >= 2, `word events written by the ticks: ${during}`);
  assert.ok(words.every((e) => e.version === ENGINE_VERSION && JSON.stringify(e.knows) === JSON.stringify(KNOWS)));
});

test('AC19.2: under engine once, no tick says the word', async (t) => {
  const { during, words } = await ticksDuringA(t, ['once', `#${A}`]);
  assert.strictEqual(during, 0);
  assert.strictEqual(words.length, 0);
});

test("AC19.1: a throw from the word stops neither the read nor the main flow", async (t) => {
  const w = await twoItems(t);
  const caught = catchTicks(t, ANSWER_READ_MS);
  const a = holdA(w);
  const wordModule = require(path.join(LIB, 'engine', 'word'));
  const real = wordModule.sayWord;
  t.after(() => { wordModule.sayWord = real; });
  let sayCalls = 0;
  wordModule.sayWord = () => { sayCalls += 1; throw new Error('boom'); };
  const c = cliDeps(w);
  const loop = { may: () => true, cooling: () => false, quiet: () => false, halt: () => false, ended() {}, pick: () => null };
  const main = engine.engineMain({ deps: c.deps, out: (l) => c.out.push(l), dir: w.dir, slug: SLUG, host: 'github.com', numbers: [A], boot: null, said: true, loop });
  await within(a.started);
  await until("the read's timer", () => caught.length === 1);
  assert.strictEqual(caught.length, 1, 'one thirty-second timer, no other');
  comment(w, '/answer merge');
  caught[0]();
  await until("B's decided merge", () => eventsOf(w, B, 'decided').some((x) => x.decision === 'merge'));
  a.release();
  await within(main);
  assert.ok(sayCalls >= 1, 'the throwing sayWord was called');
});
