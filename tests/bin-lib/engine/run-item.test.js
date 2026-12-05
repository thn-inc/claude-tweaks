'use strict';
// The engine's step machine (#6384, Task 9): one item from admit to a passed Test, and the same path after a stop.
// Real git against a bare repository, the engine's own GitHub module over an in-memory gh, a fake worker that really
// writes a tally, a fake test runner. A "kill" is an engine whose run never settles: nothing after the point it reached
// runs, as after SIGKILL. The `engine-world.js` helper holds the fakes.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { readText } = require('../../helpers/read-skill');
const LIB = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib');
const { runItem, sweepLeftovers, isRestart } = require(path.join(LIB, 'engine', 'run-item'));
const shapes = require(path.join(LIB, 'engine', 'shapes'));
const { HOLDS } = require(path.join(LIB, 'engine', 'holds'));
const { PUSH_REFUSED_SUFFIX, pathScrubber, makeState, waitFor } = require(path.join(LIB, 'engine', 'item-state'));
const baseTest = require(path.join(LIB, 'engine', 'base-test'));
const checkpoint = require(path.join(LIB, 'engine', 'checkpoint'));
const workspace = require(path.join(LIB, 'engine', 'workspace'));
const files = require(path.join(LIB, 'engine', 'files'));
const { cut } = require('./cut-text');
const { readTally } = require(path.join(LIB, 'engine', 'tally'));
const { isStale } = require(path.join(LIB, 'issues', 'claims'));
const { world, runWith, cardText, goodIssue, SLUG, HOST, MACHINE, MACHINE_ID, SKILL_DOC, HUB_TOKEN } = require('./engine-world');

const go = (w, extra) => runWith(w, runItem, extra);
const edit = (text = 'x', card = cardText('done')) => ({ act: ({ workDir }) => fs.appendFileSync(path.join(workDir, 'src', 'a.js'), `// ${text}\n`), card });
const sig = (e) => `${e.kind}:${e.station || ''}.${e.step || ''}${e.try !== undefined ? `#${e.try}` : ''}${e.reason ? `:${e.reason}` : ''}${e.outcome ? `=${e.outcome}` : ''}`;
const seq = (w) => w.events().map(sig);
const kinds = (w) => w.events().map((e) => e.kind);

// A hold is one question: the held event carries it with the row's rule, it is posted once on the issue with its marker,
// and the checkpoint names it, its held.text one line.
function assertAsked(w, reason) {
  const held = w.events().find((e) => e.kind === 'held');
  assert.ok(held.text.includes(`The rule for this kind of hold: ${HOLDS[reason].rule}`), held.text);
  const marker = `<!-- engine-question widgets#7 q1 ${reason} -->`;
  const posted = w.comments.filter((c) => c.number === 7 && c.body.includes('<!-- engine-question'));
  assert.strictEqual(posted.length, 1);
  assert.ok(posted[0].body.endsWith(marker), posted[0].body);
  assert.strictEqual(held.text, posted[0].body, 'the event carries the posted question');
  const cp = w.cp();
  assert.deepStrictEqual([cp.question.kind, cp.question.id, cp.asked], [reason, posted[0].id, 1]);
  assert.ok(!/\n/.test(cp.held.text), cp.held.text);
  return held;
}

// Every worker block of every event, summed; and the tally files' own sum (the largest value per message id).
const KINDS = ['input', 'output', 'cacheWrite', 'cacheRead'];
function eventTokens(w) {
  const sum = { input: 0, output: 0, cacheWrite: 0, cacheRead: 0 };
  for (const e of w.events()) if (e.worker) for (const k of KINDS) sum[k] += e.worker.tokens[k];
  return sum;
}
function tallyTokens(w) {
  const sum = { input: 0, output: 0, cacheWrite: 0, cacheRead: 0 };
  const dir = path.join(w.itemDir, 'workers');
  for (const f of fs.readdirSync(dir).filter((n) => n.endsWith('.tally.jsonl'))) {
    const best = new Map();
    for (const line of readText(path.join(dir, f)).split('\n').filter(Boolean)) {
      const o = JSON.parse(line);
      if (typeof o.id !== 'string') continue;
      const cur = best.get(o.id) || { input: 0, output: 0, cacheWrite: 0, cacheRead: 0 };
      for (const k of KINDS) cur[k] = Math.max(cur[k], o.u[k]);
      best.set(o.id, cur);
    }
    for (const u of best.values()) for (const k of KINDS) sum[k] += u[k];
  }
  return sum;
}

// An engine that is killed in the middle of a worker: the fake worker hangs, and the run is left where it is.
function killMidBuild(w, behavior = {}) {
  return new Promise((resolve) => {
    w.queue.push({ ...edit('partial work', cardText('partial', { tag: ' KILLED' })), ...behavior, hang: true, onHang: () => resolve() });
    go(w); // never settles
  });
}
const secondEngine = (w, pid = 5252) => { w.pid = pid; };

// ---- AC1.1, AC2.1 ----

test('AC1.1: a named small item goes from admit to a passed Test, code moving it, one fresh worker per Build visit', async (t) => {
  const w = world(t);
  w.queue.push(edit('first'), edit('second'));
  w.testQueue.push({ result: { outcome: 'failed', output: 'not ok 1 - the pinned test\n' } }, {});
  const r = await go(w);
  assert.strictEqual(r.end, 'reviewed');
  assert.strictEqual(w.launches.length, 2, 'one worker per Build visit');
  assert.deepStrictEqual(w.launches.map((l) => l.name), ['build-7-1', 'build-7-2']);
  assert.ok(!w.launches[1].input.includes(readText(path.join(w.itemDir, 'workers', 'build-7-1.out.jsonl')).slice(0, 40)), 'the second worker is handed no transcript of the first');
  assert.ok(w.launches[1].input.includes('not ok 1 - the pinned test'), 'the failing output is its material');
  assert.strictEqual(w.testRuns.length, 2);
  assert.strictEqual(w.testRuns[0].workingCopy, w.workDir);
  const cp = w.cp();
  assert.deepStrictEqual(cp.last, { station: 'review', step: 'read', try: 1 });
  assert.strictEqual(cp.reviewed, true);
  assert.strictEqual(cp.roundTrips, 1);
  assert.strictEqual(cp.pushed, true);
  assert.strictEqual(w.remoteBranch(cp.branch), cp.commit);
  // the claim exists with the engine's one-year limit, and v6's isStale does not see it as stale after 72 hours
  const blob = JSON.parse(w.blobs.get('claims/issue-7.json').content);
  assert.strictEqual(blob.ttlHours, 8760);
  assert.strictEqual(isStale(blob, w.now + 73 * 3600e3), false);
  assert.deepStrictEqual(w.labels.map((l) => [l.method, l.label]).slice(0, 1), [['POST', 'bot:in-progress']]);
  assert.strictEqual(w.github.host, 'github.test');
  assert.strictEqual(r.taken, true);
});

test('AC2.1: every event the run wrote validates against validateEvent, and every kind this part writes was written', async (t) => {
  const w = world(t);
  // planned, started, finished, sent-back, interrupted: a trip, and a worker stopped gracefully on the way
  const ctl = new AbortController();
  w.queue.push({ ...edit('a'), outcome: 'interrupted', reason: 'engine-restart', act: () => ctl.abort('engine-restart'), card: null });
  await go(w, { signal: ctl.signal });
  w.queue.push(edit('a'), edit('b'));
  w.testQueue.push({ result: { outcome: 'failed', output: 'not ok\n' } }, {});
  await go(w);
  // held: a gap card, in a second item of the same world is not possible (one at a time), so use a second world below
  const lines = readText(path.join(w.dir, 'events.jsonl')).split('\n').filter(Boolean);
  assert.ok(lines.length >= 8);
  const seen = new Set();
  for (const line of lines) {
    const e = JSON.parse(line);
    assert.deepStrictEqual(shapes.validateEvent(e), { ok: true, errors: [] }, line);
    seen.add(e.kind);
  }
  const w2 = world(t, { allowance: false });
  w2.issues.set(8, goodIssue({ number: 8, labels: ['ready', 'auto:build'] }));
  await go(w2, { ctx: { number: 8 } }); // refused: not-small
  await go(w2); // waiting: no allowance file
  w2.allowance();
  w2.queue.push({ ...edit('g'), card: cardText('gap', { open: 'Which of the two readings?', reading: 'the first' }) });
  await go(w2); // held: gap
  for (const line of readText(path.join(w2.dir, 'events.jsonl')).split('\n').filter(Boolean)) {
    const e = JSON.parse(line);
    assert.deepStrictEqual(shapes.validateEvent(e), { ok: true, errors: [] }, line);
    seen.add(e.kind);
  }
  assert.deepStrictEqual([...seen].sort(), ['finished', 'held', 'interrupted', 'planned', 'refused', 'sent-back', 'started', 'waiting']);
  assert.strictEqual(w.events().find((e) => e.kind === 'planned').mode, 'named');
});

test('admit order: the claim comes before the checkpoint, the checkpoint before the working copy, and a planned event is written once', async (t) => {
  const w = world(t);
  w.queue.push(edit());
  await go(w);
  const order = w.calls.filter((c) => c.file === 'gh' || (c.file === 'git' && c.args.includes('clone'))).map((c) => (c.file === 'git' ? 'clone' : (c.args.find((a) => a.startsWith('repos/')) || '').replace(/^repos\/[^/]+\/[^/]+\/?/, '').replace(/issue-\d+/, 'issue-N').split('?')[0]));
  assert.ok(order.indexOf('contents/claims/issue-N.json') < order.indexOf('clone'), JSON.stringify(order));
  assert.strictEqual(kinds(w).filter((k) => k === 'planned').length, 1);
  assert.strictEqual(seq(w)[0], 'planned:schedule.admit');
  assert.strictEqual(seq(w)[1], 'finished:schedule.workspace#1=passed');
  const admit = JSON.parse(readText(path.join(w.itemDir, 'admit.json')));
  assert.strictEqual(admit.issue.title, 'Do a thing');
});

const holdsMod = require(path.join(LIB, 'engine', 'holds'));
const oldQuestion = (reason, ask, id) => ({ number: 7, id, login: 'engine-bot', type: 'Bot', body: holdsMod.questionText({ reason, station: 'build', repoName: 'widgets', number: 7, ask, found: ['earlier'], checked: 'earlier', offers: holdsMod.offersFor(reason), pr: null }) });
const engineQuestions = (w) => w.comments.filter((c) => c.number === 7 && c.body.includes('<!-- engine-question'));

test('AC3.1: an issue admitted again numbers its question after the earlier admission\'s and posts it', async (t) => {
  const w = world(t);
  w.comments.push(oldQuestion('ceiling', 1, 10), oldQuestion('third-trip-back', 2, 11));
  w.queue.push(edit('p', cardText('partial')), edit('p', cardText('partial')));
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['held', 'ceiling']);
  const posted = engineQuestions(w).filter((c) => c.id !== 10 && c.id !== 11);
  assert.strictEqual(posted.length, 1);
  assert.ok(posted[0].body.endsWith('<!-- engine-question widgets#7 q3 ceiling -->'), posted[0].body);
  assert.deepStrictEqual([w.cp().question.id, w.cp().asked], [posted[0].id, 3]);
  assert.notStrictEqual(w.cp().question.id, 10);
});

test('AC4.1: an answer to the earlier admission\'s question is not carried out at the new hold', async (t) => {
  const w = world(t);
  w.permissions.boss = 'admin';
  w.comments.push(oldQuestion('ceiling', 1, 10), { number: 7, id: 12, login: 'boss', type: 'User', body: '/answer change read the top part' });
  w.queue.push(edit('p', cardText('partial')), edit('p', cardText('partial')));
  await go(w);
  // the first pass posted exactly one engine question or reply: the new question, numbered after the old q1 (the claim comment is not one)
  const added = w.comments.filter((c) => c.id !== 10 && c.id !== 12 && (c.body.includes('<!-- engine-question') || c.body.includes('<!-- engine-reply')));
  assert.strictEqual(added.length, 1, JSON.stringify(added.map((c) => c.body.split('\n').pop())));
  assert.ok(added[0].body.endsWith('<!-- engine-question widgets#7 q2 ceiling -->'), added[0].body);
  const before = w.comments.length;
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['held', 'ceiling']);
  assert.ok(!w.events().some((e) => e.kind === 'decided'));
  assert.strictEqual(w.comments.length, before, 'no reply to the old answer');
  assert.strictEqual(w.launches.length, 2, 'no trip back to Build');
});

test('AC5.1: a first admission writes asked 0 and its first hold is q1', async (t) => {
  const w = world(t);
  w.queue.push(edit('p', cardText('partial')), edit('p', cardText('partial')));
  let firstAsked;
  // onTaken runs right after admitPath's first checkpoint.move
  await go(w, { deps: { onTaken: () => { firstAsked = JSON.parse(readText(path.join(w.itemDir, 'checkpoint.json'))).asked; } } });
  assert.strictEqual(firstAsked, 0);
  assertAsked(w, 'ceiling'); // posts q1, cp.asked 1
});

test('AC6.1: a comments read that fails at admission claims nothing and creates no checkpoint', async (t) => {
  const w = world(t);
  // an open repo wait, which admission ends once its read has succeeded: the read comes first, so a failed read leaves it open
  const scope = `repo:${SLUG}`;
  events.startWait({ dir: w.dir, scope, event: { kind: 'waiting', repo: SLUG, item: null, reason: 'setup', text: 'a repo wait' }, now: new Date(w.now), account: 'primary' });
  const before = w.events().length;
  w.commentReadsDown = true;
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['faulted', 'github']);
  assert.strictEqual(w.blobs.size, 0, 'no claim');
  assert.strictEqual(fs.existsSync(path.join(w.itemDir, 'checkpoint.json')), false);
  assert.deepStrictEqual(Object.keys(events.readWaiting(w.dir)), [scope], 'the repo wait is still open: the read comes before endWaits');
  assert.strictEqual(w.events().length, before, 'nothing written by the failed admission');
});

test('a claim lost to another run is a refused event with reason claimed and no planned event; a transport failure is one line and no state', async (t) => {
  const w = world(t);
  const lost = await go(w, { deps: { claimIssue: () => ({ ok: false, reason: 'claimed', detail: 'another claim landed first' }) } });
  assert.strictEqual(lost.end, 'refused');
  assert.deepStrictEqual(seq(w), ['refused:schedule.admit:claimed']);
  await go(w, { deps: { claimIssue: () => ({ ok: false, reason: 'claimed', detail: 'another claim landed first' }) } });
  assert.strictEqual(w.events().length, 1, 'the same refusal is written once');
  assert.strictEqual(fs.existsSync(path.join(w.itemDir, 'checkpoint.json')), false);
  const w2 = world(t);
  const down = await go(w2, { deps: { claimIssue: () => ({ ok: false, reason: 'transport', detail: 'the claims branch is missing' }) } });
  assert.strictEqual(down.end, 'faulted');
  assert.deepStrictEqual(w2.events(), []);
  assert.strictEqual(fs.existsSync(w2.itemDir), false, 'nothing was created');
  assert.ok(w2.lines.some((l) => l.includes('the claims branch is missing')));
});

test('a closed or missing issue is one line, no event, nothing claimed', async (t) => {
  const w = world(t);
  w.issues.set(7, goodIssue({ state: 'CLOSED' }));
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['refused', 'gone']);
  assert.deepStrictEqual(w.events(), []);
  assert.strictEqual(w.blobs.size, 0);
  assert.ok(w.lines.some((l) => l.includes('closed')));
});

// ---- AC3.1: a kill in the middle of Build ----

test('AC3.1: killing the engine in the middle of Build and running again repeats only that step, and the dead worker\'s tokens are counted once', async (t) => {
  const w = world(t);
  await killMidBuild(w, { tokens: 777, pid: 91001 });
  const readsBefore = w.reads.filter((r) => r === 'issue 7').length;
  const clonesBefore = w.cloneCount;
  const claimsBefore = w.claimWrites;
  assert.strictEqual(w.cp().engine.pid, 4242);
  secondEngine(w);
  w.processes.push(); // the hung worker's process is still alive, with the start time its tally recorded
  w.queue.push(edit('after the kill'));
  const r = await go(w);
  assert.strictEqual(r.end, 'reviewed');
  assert.deepStrictEqual(w.kills.filter(([pid]) => pid === 91001).map(([, s]) => s)[0], 'SIGTERM', 'the recorded process was signalled');
  // only that step repeated: nothing of admit, claim or the working copy ran again
  assert.strictEqual(w.reads.filter((x) => x === 'issue 7').length, readsBefore);
  assert.strictEqual(w.cloneCount, clonesBefore);
  assert.strictEqual(w.claimWrites, claimsBefore);
  assert.strictEqual(kinds(w).filter((k) => k === 'planned').length, 1);
  assert.deepStrictEqual(seq(w), [
    'planned:schedule.admit', 'finished:schedule.workspace#1=passed',
    'started:build.implement#1', 'interrupted:build.implement#1:engine-restart',
    'started:build.implement#1', 'finished:build.implement#1=ended', 'finished:build.commit#1=passed', 'finished:test.affected#1=passed',
    'started:review.read#1', 'finished:review.read#1=ended',
  ]);
  const dead = w.events().find((e) => e.kind === 'interrupted');
  assert.deepStrictEqual(dead.worker.tokens, { input: 777, output: 10, cacheWrite: 5, cacheRead: 1 });
  // an independent count: the tally files hold what the events hold, so nothing is counted twice or lost
  assert.deepStrictEqual(eventTokens(w), tallyTokens(w));
  assert.strictEqual(readTally(path.join(w.itemDir, 'workers', 'build-7-1.tally.jsonl')).closed.reason, 'engine-restart');
  // the repeat is the same try of the same visit: no try used, no trip counted, one restart on the checkpoint's own map
  const started = w.events().filter((e) => e.kind === 'started' && e.station === 'build');
  assert.deepStrictEqual(started.map((e) => e.try), [1, 1]);
  const cp = w.cp();
  assert.strictEqual(cp.roundTrips, 0);
  assert.deepStrictEqual(cp.ends, []);
  assert.strictEqual(cp.engine, null);
  assert.strictEqual(cp.worker, null);
});

test('AC3.1 (hard kill): the dead engine wrote nothing after the kill; the repeat starts from the recorded tree, not from the dead worker\'s edits', async (t) => {
  const w = world(t);
  await killMidBuild(w);
  const before = w.events().length;
  assert.ok(w.cp().worker && w.cp().worker.name === 'build-7-1');
  assert.ok(fs.readFileSync(path.join(w.workDir, 'src', 'a.js'), 'utf8').includes('partial work'));
  secondEngine(w);
  let seenAtStart = null;
  w.queue.push({ ...edit('fresh'), act: ({ workDir }) => { seenAtStart = readText(path.join(workDir, 'src', 'a.js')); fs.appendFileSync(path.join(workDir, 'src', 'a.js'), '// fresh\n'); } });
  await go(w);
  assert.ok(w.events().length > before);
  assert.strictEqual(seenAtStart, 'module.exports = 1;\n', 'the working copy was put back at the try\'s own start tree');
  assert.ok(!fs.existsSync(path.join(w.workDir, 'HANDOFF-CARD.txt')));
});

test('AC3.1 (graceful stop): the abort signal stops the worker, its tokens are counted once, and the next run repeats the step, no restart counted', async (t) => {
  const w = world(t);
  const ctl = new AbortController();
  w.queue.push({ ...edit('half'), tokens: 300, outcome: 'interrupted', reason: 'engine-restart', card: null, act: () => ctl.abort('engine-restart') });
  const r = await go(w, { signal: ctl.signal });
  assert.strictEqual(r.end, 'interrupted');
  let cp = w.cp();
  assert.strictEqual(cp.engine, null);
  assert.strictEqual(cp.worker, null);
  assert.deepStrictEqual(cp.restarts, {});
  assert.deepStrictEqual(seq(w).slice(-2), ['started:build.implement#1', 'interrupted:build.implement#1:engine-restart']);
  w.queue.push(edit('again'));
  const r2 = await go(w);
  assert.strictEqual(r2.end, 'reviewed');
  assert.deepStrictEqual(eventTokens(w), tallyTokens(w));
  cp = w.cp();
  assert.deepStrictEqual(cp.restarts, {}, 'a graceful stop is not a restart');
  assert.strictEqual(w.events().filter((e) => e.kind === 'started' && e.station === 'build').length, 2);
});

test('Ctrl-C twice is no fault: two graceful stops in a row, then the step runs', async (t) => {
  const w = world(t);
  for (let i = 0; i < 2; i++) {
    const ctl = new AbortController();
    w.queue.push({ outcome: 'interrupted', reason: 'engine-restart', card: null, act: () => ctl.abort('engine-restart') });
    assert.strictEqual((await go(w, { signal: ctl.signal })).end, 'interrupted');
  }
  w.queue.push(edit());
  assert.strictEqual((await go(w)).end, 'reviewed');
});

// ---- AC4.1: a restart is no try and no trip ----

test('AC4.1: a restart in the middle of a step uses no try and counts no trip; a second restart in the same step stops with one line and writes no held event', async (t) => {
  const w = world(t);
  await killMidBuild(w);
  secondEngine(w, 5252);
  const stopped = new Promise((resolve) => { w.queue.push({ hang: true, onHang: resolve, card: null }); });
  go(w); // the second engine is killed in the same step
  await stopped;
  assert.strictEqual(w.cp().restarts['build.implement'], 1);
  secondEngine(w, 6363);
  w.lines.length = 0;
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['faulted', 'restarts']);
  assert.ok(!kinds(w).includes('held'));
  assert.strictEqual(w.lines.filter((l) => /restart/.test(l)).length, 1, `one line: ${w.lines.join(' | ')}`);
  assert.ok(w.lines.some((l) => l.includes('build · implement')));
  const cp = w.cp();
  assert.strictEqual(cp.held, undefined);
  assert.deepStrictEqual(cp.last, { station: 'schedule', step: 'workspace', try: 1 });
  assert.strictEqual(cp.roundTrips, 0);
  assert.deepStrictEqual(cp.ends, []);
  assert.strictEqual(cp.restarts['build.implement'] || 0, 0, 'the count is reset once the line is printed, so the next run tries the step again');
  assert.strictEqual(cp.engine, null);
  w.queue.push(edit());
  assert.strictEqual((await go(w)).end, 'reviewed');
  assert.deepStrictEqual(eventTokens(w), tallyTokens(w));
});

test('an engine entry of another live process of this boot is one line and the item is left alone', async (t) => {
  const w = world(t);
  await killMidBuild(w);
  w.alivePids.add(4242); // the first engine is still there
  secondEngine(w);
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['faulted', 'engine-running']);
  assert.ok(w.lines.some((l) => l.includes('4242')));
  assert.strictEqual(w.cp().engine.pid, 4242);
  assert.strictEqual(w.events().filter((e) => e.kind === 'interrupted').length, 0);
});

test('one restart in visit 1 and one in visit 2 is no fault: the count is per visit', async (t) => {
  const w = world(t);
  await killMidBuild(w);
  secondEngine(w, 5252);
  w.queue.push(edit('visit one'));
  w.testQueue.push({ result: { outcome: 'failed', output: 'not ok\n' } });
  const crashed = new Promise((resolve) => { w.queue.push({ hang: true, onHang: resolve }); });
  go(w); // visit 1 completes, Test fails, visit 2's worker is killed
  await crashed;
  assert.strictEqual(w.cp().visit, 2);
  secondEngine(w, 6363);
  w.queue.push(edit('visit two'));
  const r = await go(w);
  assert.strictEqual(r.end, 'reviewed');
  assert.strictEqual(w.cp().roundTrips, 1);
});

test('a second restart in Test stops the engine like one in Build: one line, the count reset, Build not run again', async (t) => {
  const w = world(t);
  w.queue.push(edit());
  for (const pid of [4242, 5252]) {
    if (pid !== 4242) secondEngine(w, pid);
    const stopped = new Promise((resolve) => { w.testQueue.push({ hang: true, onHang: resolve }); });
    go(w);
    await stopped;
  }
  secondEngine(w, 6363);
  w.lines.length = 0;
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason, r.stop], ['faulted', 'restarts', true]);
  assert.strictEqual(w.lines.filter((l) => /restart/.test(l) && l.includes('test · affected')).length, 1, w.lines.join(' | '));
  assert.strictEqual(w.cp().restarts['test.affected'] || 0, 0);
  assert.ok(!kinds(w).includes('held'));
  assert.strictEqual((await go(w)).end, 'reviewed');
  assert.strictEqual(w.launches.length, 1);
});

test('a missing credential before the claim is a wait that leaves a named item untaken; the same fault past the claim does not', async (t) => {
  const w = world(t);
  const gone = Object.assign(new Error('no credential'), { name: 'NoCredentialError' });
  const before = await go(w, { ctx: { github: { ...w.github, issue: () => { throw gone; } } } });
  assert.deepStrictEqual([before.end, before.reason, before.taken], ['waiting', 'setup', false]);
  assert.strictEqual(w.blobs.size, 0);
  w.queue.push(edit());
  const after = await go(w, { ctx: { github: { ...w.github, gitEnv: () => { throw gone; } } } });
  assert.deepStrictEqual([after.end, after.reason, after.taken], ['waiting', 'setup', true]);
});

// A printed waiting line takes two 300 cuts: waitFor cuts the scrubbed text (item-state.js), then s.say cuts the whole line.
// The product's collapse also folds the double space after `#7` to one, so the line is built with one. The cuts are literals here. A line that fits keeps the whole `shown` path; a longer one is what the product cuts it to.
function assertPrintedSetupLine(w, text, shown) {
  const scrubbed = pathScrubber(w.dir, { engineFolder: false })(text);
  const whole = `#7 waiting (setup): ${scrubbed}`;
  if (whole.length <= 300) {
    assert.ok(w.lines.some((l) => l.includes('waiting (setup): ') && l.includes(shown)), w.lines.join(' | '));
    return;
  }
  const printed = cut(`#7 waiting (setup): ${cut(scrubbed, 300)}`, 300);
  assert.ok(w.lines.includes(printed), `${printed}\n${w.lines.join(' | ')}`);
}

test('a setup fault thrown past the claim prints the real engine folder path and keeps the event text scrubbed', async (t) => {
  const w = world(t);
  w.queue.push(edit());
  const bad = Object.assign(new Error(`cannot write ${w.dir}/items/widgets-7/x`), { name: 'WorkspaceError' });
  const r = await go(w, { ctx: { github: { ...w.github, gitEnv: () => { throw bad; } } } });
  assert.deepStrictEqual([r.end, r.reason], ['waiting', 'setup']);
  assertPrintedSetupLine(w, `cannot write ${w.dir}/items/widgets-7/x`, `${w.dir}/items/widgets-7/x`);
  const ev = w.events().find((e) => e.kind === 'waiting');
  assert.ok(ev.text.includes('<engine folder>/items/widgets-7/x') && !ev.text.includes(w.dir), ev.text);
});

test('an engine fault names its kind and the line it came from, with no path of this machine', async (t) => {
  const w = world(t);
  const r = await go(w, { ctx: { github: { ...w.github, issue: () => null.labels } } });
  assert.deepStrictEqual([r.end, r.reason, r.taken], ['faulted', 'error', false]);
  assert.match(r.text, /TypeError: .*\(at run-item\.test\.js:\d+\)/);
  assert.ok(!r.text.includes(path.sep + 'tests'), r.text);
});

test('a restart in Test is counted, and Test runs again', async (t) => {
  const w = world(t);
  w.queue.push(edit());
  const stopped = new Promise((resolve) => { w.testQueue.push({ hang: true, onHang: resolve }); });
  go(w);
  await stopped;
  assert.strictEqual(w.cp().engine.pid, 4242);
  secondEngine(w);
  let counted = null;
  w.testQueue.push({ act: () => { counted = w.cp().restarts['test.affected']; } });
  const r = await go(w);
  assert.strictEqual(counted, 1);
  assert.strictEqual(r.end, 'reviewed');
  assert.deepStrictEqual(seq(w).slice(-5), ['finished:build.commit#1=passed', 'interrupted:test.affected#1:engine-restart', 'finished:test.affected#1=passed', 'started:review.read#1', 'finished:review.read#1=ended']);
  assert.strictEqual(w.launches.length, 1, 'Build did not run again');
  assert.strictEqual(w.testRuns.length, 2);
  assert.strictEqual(w.cp().roundTrips, 0);
});

test('isRestart: another process\'s engine entry is a restart; this process\'s own is not; a live other process is not one either', () => {
  const cp = { engine: { pid: 10, bootId: 'b1' } };
  assert.strictEqual(isRestart(cp, { pid: 11, bootId: 'b1', alive: () => false }), true);
  assert.strictEqual(isRestart(cp, { pid: 11, bootId: 'b2', alive: () => true }), true, 'another boot: its pid says nothing');
  assert.strictEqual(isRestart(cp, { pid: 11, bootId: null, alive: () => false }), true);
  assert.strictEqual(isRestart(cp, { pid: 10, bootId: 'b1', alive: () => true }), false);
  assert.strictEqual(isRestart({ engine: null }, { pid: 11, bootId: 'b1', alive: () => false }), false);
  assert.strictEqual(isRestart({}, { pid: 11, bootId: 'b1', alive: () => false }), false);
  assert.strictEqual(isRestart(cp, { pid: 11, bootId: 'b1', alive: () => true }), 'live');
});

// ---- AC4.2: trips ----

test('AC4.2: a third trip back holds the item; tries reset per visit; trips are counted per item across steps, a convention-not-read trip counting toward the two', async (t) => {
  const w = world(t);
  // visit 1: try 1 partial, try 2 done, the skill file edited without reading its document: trip 1 (convention-not-read)
  const skill = (extra) => ({ act: ({ workDir }) => fs.appendFileSync(path.join(workDir, 'plugin', 'skills', 'x.md'), `${extra}\n`), card: cardText('done') });
  w.queue.push({ ...edit('p', cardText('partial', { tag: ' ONE' })) }, skill('v1'));
  // visit 2: reads the document, Test fails: trip 2 (tests-failed)
  w.queue.push({ ...skill('v2'), reads: [SKILL_DOC] });
  w.testQueue.push({ result: { outcome: 'failed', output: 'not ok 2\n' } });
  // visit 3: Test fails again: the third trip back is a hold
  w.queue.push({ ...skill('v3'), reads: [SKILL_DOC] });
  w.testQueue.push({ result: { outcome: 'failed', output: 'not ok 3\n' } });
  // the convention check needs the item to touch skills: the first partial edit is src/a.js, so the second try brings the skill edit
  const r = await go(w);
  // trip 1 happened after visit 1 (convention), the worker of visit 2 was handed the document
  assert.ok(w.launches[2].input.includes('SKILL TEXT RULES'), 'the document is handed on the trip back');
  assert.deepStrictEqual(seq(w).filter((s) => /sent-back|held/.test(s)), ['sent-back:build.implement#2:convention-not-read', 'sent-back:test.affected#1:tests-failed', 'held:test.affected:third-trip-back']);
  assert.deepStrictEqual([r.end, r.reason], ['held', 'third-trip-back']);
  const held = assertAsked(w, 'third-trip-back');
  assert.ok(held.text.startsWith('Held at Test · widgets #7 · a third trip back to Build would be needed\n'), held.text);
  assert.ok(held.text.includes('Checked by code: the item has made 2 of its 2 trips back (tests-failed would be the next)'), held.text);
  const cp = w.cp();
  assert.strictEqual(cp.roundTrips, 2);
  assert.strictEqual(cp.held.reason, 'third-trip-back');
  assert.ok(fs.existsSync(path.join(w.workDir, '.git')), 'a hold keeps the working copy');
  assert.ok(w.blobs.has('claims/issue-7.json') && !JSON.parse(w.blobs.get('claims/issue-7.json').content).released, 'and the claim');
  // tries reset per visit: visit 2's first worker is try 1 again
  const starts = w.events().filter((e) => e.kind === 'started' && e.station === 'build').map((e) => e.try);
  assert.deepStrictEqual(starts, [1, 2, 1, 1]);
  // the material of visit 2 holds the document, and visit 3 still does
  assert.ok(w.launches[3].input.includes('SKILL TEXT RULES'));
  // a held item is not run again by this part
  const again = await go(w);
  assert.strictEqual(again.end, 'held');
  assert.strictEqual(w.launches.length, 4);
});

test('a third trip back whose question cannot be posted or read waits and leaves no engine behind: the next run asks once, with no restart', async (t) => {
  for (const [down, end] of [['commentsDown', ['waiting', 'setup']], ['commentReadsDown', ['faulted', 'github']]]) {
    const w = world(t);
    w.queue.push(edit('v1'), edit('v2'), edit('v3'));
    for (let i = 0; i < 3; i++) w.testQueue.push({ result: { outcome: 'failed', output: `not ok ${i}\n` } });
    // commentReadsDown is set from the moment the item is admitted: admission itself reads the issue's comments (AC6.1) and would fault on a read that is down before it; commentsDown only fails posts, so it is down before admission
    if (down === 'commentsDown') w[down] = true;
    const r = await go(w, down === 'commentReadsDown' ? { deps: { onTaken: () => { w[down] = true; } } } : undefined);
    assert.deepStrictEqual([r.end, r.reason], end, down);
    assert.strictEqual(w.cp().engine, null, 'the engine that ran Test is cleared');
    assert.ok(!kinds(w).includes('held'));
    assert.strictEqual(w.cp().question, undefined);
    w[down] = false;
    w.testQueue.push({ result: { outcome: 'failed', output: 'not ok again\n' } });
    const again = await go(w);
    assert.deepStrictEqual([again.end, again.reason], ['held', 'third-trip-back'], down);
    assert.ok(!kinds(w).includes('interrupted'), seq(w).join('\n'));
    assertAsked(w, 'third-trip-back');
  }
});

test('a trip back keeps the edits and takes a new start tree and start card; the failing output is in material.json before the event', async (t) => {
  const w = world(t);
  w.queue.push(edit('kept'), edit('more'));
  w.testQueue.push({ result: { outcome: 'failed', output: 'FAILING OUTPUT LINE\n' } });
  await go(w);
  assert.ok(readText(path.join(w.workDir, 'src', 'a.js')).includes('kept'));
  assert.ok(w.launches[1].input.includes('FAILING OUTPUT LINE'));
  const material = JSON.parse(readText(path.join(w.itemDir, 'material.json')));
  assert.strictEqual(material['failing-output'], 'FAILING OUTPUT LINE\n');
  assert.ok(material.issue.includes('A body.'));
  assert.ok(w.launches[1].input.includes('Item: acme/widgets#7'), 'the card of visit 1 is the next worker\'s card');
});

test('a hard kill during visit 2 after a convention trip resumes with the same material, the card and visit 1\'s edits', async (t) => {
  const w = world(t);
  w.queue.push({ act: ({ workDir }) => fs.appendFileSync(path.join(workDir, 'plugin', 'skills', 'x.md'), 'v1\n'), card: cardText('done', { tag: ' VISIT-ONE' }) });
  await killMidBuildAfterQueue(w);
  secondEngine(w);
  w.queue.push({ act: ({ workDir }) => fs.appendFileSync(path.join(workDir, 'plugin', 'skills', 'x.md'), 'v2\n'), card: cardText('done'), reads: [SKILL_DOC] });
  const r = await go(w);
  assert.strictEqual(r.end, 'reviewed');
  const second = w.launches[1].input;
  const third = w.launches[2].input;
  assert.ok(second.includes('SKILL TEXT RULES') && third.includes('SKILL TEXT RULES'));
  assert.ok(second.includes('VISIT-ONE') && third.includes('VISIT-ONE'), 'the card of visit 1 is the same for the repeat');
  assert.ok(readText(path.join(w.workDir, 'plugin', 'skills', 'x.md')).includes('v1'), 'visit 1\'s edits are kept');
});

function killMidBuildAfterQueue(w) {
  return new Promise((resolve) => { w.queue.push({ hang: true, onHang: resolve, card: null }); go(w); });
}

// ---- the commit window ----

test('a kill before the commit is made, after the local commit, and after the push, each end in one commit and one finished build · commit event', async (t) => {
  for (const when of ['before-commit', 'before-push', 'after-push']) {
    const w = world(t);
    w.queue.push(edit(when));
    let pushed = false;
    let killed = false;
    const exec = (file, args, o) => {
      if (file === 'git' && !killed && ((args.includes('push') && when === 'before-push') || (args.includes('commit-tree') && when === 'before-commit'))) { killed = true; throw new Error('killed'); }
      const r = w.exec(file, args, o);
      if (file === 'git' && args.includes('push')) pushed = true;
      return r;
    };
    const now = () => { if (when === 'after-push' && pushed && !killed) { killed = true; throw new Error('killed'); } return new Date(w.now); };
    const r1 = await go(w, { ctx: { now }, deps: { exec } });
    assert.strictEqual(r1.end, 'faulted', `${when}: the run stopped where it was killed`);
    assert.ok(w.cp().committing, `${when}: the intent is on the checkpoint`);
    secondEngine(w);
    const r2 = await go(w);
    assert.strictEqual(r2.end, 'reviewed', when);
    const commits = w.sh(w.bare, 'rev-list', '--count', `trunk..${w.cp().branch}`);
    assert.strictEqual(commits, '1', `${when}: one commit`);
    assert.strictEqual(w.events().filter((e) => e.kind === 'finished' && e.step === 'commit').length, 1, when);
    assert.strictEqual(w.remoteBranch(w.cp().branch), w.cp().commit);
    assert.strictEqual(w.cp().committing, null);
  }
});

// ---- leftovers and the process records ----

test('a hard kill leaves the launcher\'s leftovers and the resume removes them: the recorded processes are killed first', async (t) => {
  const w = world(t);
  await killMidBuild(w, { pid: 91001 });
  const workers = path.join(w.itemDir, 'workers');
  fs.mkdirSync(path.join(workers, 'test-aaaa'), { recursive: true });
  fs.writeFileSync(path.join(workers, 'test-aaaa', 'scratch'), 'x');
  fs.mkdirSync(path.join(workers, 'gone-bbbb'));
  fs.writeFileSync(path.join(workers, 'test-aaaa.pid.json'), JSON.stringify({ pid: 92002, started: 'started-92002' }));
  w.processes.push({ pid: 92002, ppid: 1, started: 'started-92002' });
  const settings = path.join(w.dir, 'settings');
  fs.mkdirSync(settings, { recursive: true });
  fs.writeFileSync(path.join(settings, 'worker-9999-abcdef.settings.json'), '{}');
  fs.writeFileSync(path.join(settings, 'unrelated.json'), '{}');
  fs.writeFileSync(path.join(settings, 'worker-5252-abcdef.settings.json'), '{}'); // the second engine's own worker's file
  secondEngine(w);
  const atKill = [];
  const realKill = w.workerDeps.kill;
  w.workerDeps.kill = (pid, signal) => { atKill.push([pid, fs.existsSync(path.join(workers, 'test-aaaa')), fs.existsSync(path.join(settings, 'worker-9999-abcdef.settings.json'))]); realKill(pid, signal); };
  w.queue.push(edit());
  const r = await go(w);
  assert.strictEqual(r.end, 'reviewed');
  assert.ok(atKill.length >= 2 && atKill.every(([, dir, file]) => dir && file), `killRecorded ran before any removal: ${JSON.stringify(atKill)}`);
  assert.deepStrictEqual(w.kills.map(([pid]) => pid).filter((p, i, a) => a.indexOf(p) === i).sort(), [91001, 92002]);
  for (const gone of ['test-aaaa', 'gone-bbbb', 'test-aaaa.pid.json']) assert.ok(!fs.existsSync(path.join(workers, gone)), gone);
  assert.ok(!fs.existsSync(path.join(settings, 'worker-9999-abcdef.settings.json')));
  assert.ok(fs.existsSync(path.join(settings, 'unrelated.json')), 'only a worker settings file of a dead engine is removed');
  assert.ok(fs.existsSync(path.join(settings, 'worker-5252-abcdef.settings.json')), 'the running engine\'s own is never removed');
  assert.ok(w.lines.some((l) => l.includes('92002')), 'each result is one line of the log');
});

test('a pid file whose process killRecorded reports not-killed is left in place and the step is held, no worker starting', async (t) => {
  const w = world(t);
  await killMidBuild(w, { pid: 91001 });
  const workers = path.join(w.itemDir, 'workers');
  fs.writeFileSync(path.join(workers, 'test-cccc.pid.json'), JSON.stringify({ pid: 92003, started: 'started-92003' }));
  fs.mkdirSync(path.join(workers, 'test-cccc'));
  w.processes.push({ pid: 92003, ppid: 1, started: 'started-92003' });
  w.workerDeps.kill = (pid, signal) => { w.kills.push([pid, signal]); if (pid === 91001) w.processes = w.processes.filter((p) => p.pid !== pid); }; // 92003 survives its signals
  secondEngine(w);
  w.queue.push(edit());
  const launched = w.launches.length;
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['waiting', 'setup']);
  assert.strictEqual(w.launches.length, launched);
  assert.ok(fs.existsSync(path.join(workers, 'test-cccc.pid.json')));
  assert.ok(fs.existsSync(path.join(workers, 'test-cccc')), 'nothing is removed while a process may still write there');
  assert.ok(w.lines.some((l) => l.includes('92003')), 'one line names the pid');
  assert.strictEqual(w.events().filter((e) => e.kind === 'waiting' && e.reason === 'setup').length, 1);
  assert.strictEqual(w.cp().engine.pid, 4242, 'the item stays at its checkpoint');
});

// killRecorded's result decides, not `started`
for (const [name, setup, expectHold] of [
  ['a recorded process that is gone goes on', (w) => { w.processes = []; }, false],
  ['a process with another start time is not the recorded one: it goes on', (w) => { w.processes = [{ pid: 91001, ppid: 1, started: 'someone else' }]; }, false],
  ['a recorded process without a start time, under the same boot, holds the step', (w) => { w.processes = [{ pid: 91001, ppid: 1, started: 'x' }]; w.nullStarted = true; }, true],
  ['a failed process listing holds the step', (w) => { w.workerDeps.listProcesses = () => { throw new Error('ps failed'); }; }, true],
]) {
  test(`killRecorded decides: ${name}`, async (t) => {
    const w = world(t);
    await killMidBuild(w, { pid: 91001, started: name.includes('without a start time') ? null : undefined });
    setup(w);
    secondEngine(w);
    w.queue.push(edit());
    const r = await go(w);
    if (expectHold) {
      assert.deepStrictEqual([r.end, r.reason], ['waiting', 'setup']);
      assert.ok(w.lines.some((l) => l.includes('91001')));
      assert.strictEqual(w.launches.length, 1);
    } else {
      assert.strictEqual(r.end, 'reviewed');
    }
  });
}

test('a recorded process with no start time under another boot goes on: its pid says nothing', async (t) => {
  const w = world(t);
  await killMidBuild(w, { pid: 91001, started: null });
  w.bootId = 'boot-B';
  secondEngine(w);
  w.queue.push(edit());
  assert.strictEqual((await go(w)).end, 'reviewed');
});

test('sweepLeftovers: a missing tally and no pid files remove nothing and hold nothing', async (t) => {
  const w = world(t);
  fs.mkdirSync(path.join(w.itemDir, 'workers'), { recursive: true });
  const r = await sweepLeftovers({ itemDir: w.itemDir, settingsDir: path.join(w.dir, 'settings'), cp: { engine: { pid: 1, bootId: 'boot-A' }, worker: { name: 'build-7-1', tally: 'workers/build-7-1.tally.jsonl' } }, deps: { workerDeps: w.workerDeps, pid: 4242 }, bootId: 'boot-A' });
  assert.deepStrictEqual([r.hold, r.lines], [false, []]);
});

// ---- the tries table ----

const manyReads = Array.from({ length: 120 }, (_, i) => `docs/long/a-rather-long-file-name-${String(i).padStart(4, '0')}.md`); // 3,000+ characters of paths

test('partial then done passes with the second try\'s input holding the card and an account of at most 2000 characters', async (t) => {
  const w = world(t);
  w.queue.push({ ...edit('one', cardText('partial', { tag: ' TRY-ONE-CARD' })), reads: manyReads, tokens: 50 }, edit('two'));
  const r = await go(w);
  assert.strictEqual(r.end, 'reviewed');
  assert.strictEqual(w.launches.length, 2);
  const input = w.launches[1].input;
  assert.ok(input.includes('TRY-ONE-CARD'), 'the card the first try left');
  const account = input.split('### earlier-try\n')[1].split('\n### ')[0].replace(/\n+$/, '');
  assert.ok(account.length > 500 && account.length <= 2000, `the account is ${account.length} characters`);
  assert.ok(account.includes('docs/long/a-rather-long-file-name-0000.md'));
  assert.ok(!account.startsWith('['), 'it was built to fit, not cut');
  // the edits of try 1 are kept
  assert.ok(readText(path.join(w.workDir, 'src', 'a.js')).includes('one'));
  assert.deepStrictEqual(w.events().filter((e) => e.kind === 'started' && e.station === 'build').map((e) => e.try), [1, 2]);
});

test('ceiling (turns) and ceiling (context) both start try 2 from the card', async (t) => {
  for (const reason of ['turns', 'context']) {
    const w = world(t);
    w.queue.push({ ...edit('one', cardText('partial', { tag: ` CEILING-${reason}` })), outcome: 'ceiling', reason }, edit('two'));
    const r = await go(w);
    assert.strictEqual(r.end, 'reviewed', reason);
    assert.ok(w.launches[1].input.includes(`CEILING-${reason}`), reason);
    assert.ok(w.launches[1].input.includes('### earlier-try'), reason);
    const ev = w.events().find((e) => e.kind === 'finished' && e.step === 'implement');
    assert.deepStrictEqual([ev.outcome, typeof ev.worker.rewritten], ['ceiling', 'number'], 'a ceiling is a finished worker with its own word');
  }
});

test('two ends of the ceiling-or-partial family hold with reason ceiling', async (t) => {
  for (const order of [['partial', 'ceiling'], ['ceiling', 'partial'], ['partial', 'partial']]) {
    const w = world(t);
    for (const kind of order) w.queue.push(kind === 'partial' ? edit('p', cardText('partial')) : { ...edit('c', cardText('partial')), outcome: 'ceiling', reason: 'turns' });
    const r = await go(w);
    assert.deepStrictEqual([r.end, r.reason], ['held', 'ceiling'], order.join());
    assert.strictEqual(w.launches.length, 2);
    assert.strictEqual(w.events().filter((e) => e.kind === 'held')[0].reason, 'ceiling');
    assertAsked(w, 'ceiling');
    assert.strictEqual(w.testRuns.length, 0);
  }
});

test('two ends with outcome died or card status none hold with reason no-valid-card; a worker with outcome died writes an interrupted event with its worker block and no finished event, and one that ended writes finished', async (t) => {
  const w = world(t);
  w.queue.push({ outcome: 'died', reason: 'exit', card: null, tokens: 222 }, { card: null }); // died, then ended with no card
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['held', 'no-valid-card']);
  assert.deepStrictEqual(seq(w).slice(2, 7), ['started:build.implement#1', 'interrupted:build.implement#1:exit', 'started:build.implement#2', 'finished:build.implement#2=ended', 'held:build.implement:no-valid-card']);
  assertAsked(w, 'no-valid-card');
  const died = w.events().find((e) => e.kind === 'interrupted');
  assert.strictEqual(died.worker.tokens.input, 222);
  assert.ok(!w.events().some((e) => e.kind === 'finished' && e.try === 1 && e.step === 'implement'));
  // a mix: family 1 then family 2 holds with the reason of the last end
  const w2 = world(t);
  w2.queue.push(edit('p', cardText('partial')), { card: null });
  assert.strictEqual((await go(w2)).reason, 'no-valid-card');
  const w3 = world(t);
  w3.queue.push({ card: null }, edit('p', cardText('partial')));
  assert.strictEqual((await go(w3)).reason, 'ceiling');
});

test('ended with a none card starts try 2 fresh: the same input, the working copy at the try\'s start tree, no earlier-try', async (t) => {
  const w = world(t);
  let seen = null;
  w.queue.push({ act: ({ workDir }) => fs.appendFileSync(path.join(workDir, 'src', 'a.js'), '// dropped\n'), card: null }, { ...edit('two'), act: ({ workDir }) => { seen = readText(path.join(workDir, 'src', 'a.js')); fs.appendFileSync(path.join(workDir, 'src', 'a.js'), '// two\n'); } });
  assert.strictEqual((await go(w)).end, 'reviewed');
  assert.strictEqual(seen, 'module.exports = 1;\n');
  assert.ok(!w.launches[1].input.includes('earlier-try'));
  assert.ok(w.launches[1].input.includes('#7 Do a thing'), 'the issue number and title stand in for a card');
});

test('a gap card holds at once with reason gap, naming its question', async (t) => {
  const w = world(t);
  w.queue.push({ ...edit(), card: cardText('gap', { open: 'Should   it\nwrap?', reading: 'yes, wrap' }) });
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['held', 'gap']);
  assert.strictEqual(w.launches.length, 1);
  const held = assertAsked(w, 'gap');
  assert.ok(held.text.includes('Should it wrap?'), held.text);
  assert.ok(held.text.includes("  the worker's own suggested reading: yes, wrap\n"), held.text);
  assert.ok(w.cp().held.text.includes('Should it wrap?'), 'the checkpoint\'s held.text is the found line, one line');
  assert.ok(/wrap\?/.test(w.cp().held.question), 'the gap hold keeps the worker\'s question on held');
  assert.strictEqual(w.cp().held.reason, 'gap');
  assert.strictEqual(w.testRuns.length, 0);
});

test('a gap card\'s question and reading post with no reference that can link', async (t) => {
  const w = world(t);
  const linking = ['#123', 'acme/widgets#4', 'https://github.com/acme/widgets/issues/5'];
  w.queue.push({ ...edit(), card: cardText('gap', { open: `Is ${linking[0]} the same as ${linking[1]}?`, reading: `see ${linking[2]}` }) });
  assert.deepStrictEqual([(await go(w)).reason], ['gap']);
  const posted = w.comments.find((c) => c.body.includes('<!-- engine-question')).body;
  for (const ref of linking) assert.ok(!posted.includes(ref), `${ref} is left in: ${posted}`);
  assert.ok(posted.includes('  the worker met a gap it cannot settle: Is'), posted);
  assert.ok(posted.includes("  the worker's own suggested reading: see"), posted);
});

test('silence twice stops with the fault line; each silence uses a try and writes an interrupted event; after the line the step has both tries again', async (t) => {
  const w = world(t);
  w.queue.push({ outcome: 'interrupted', reason: 'silence', card: null }, { outcome: 'interrupted', reason: 'silence', card: null });
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['faulted', 'silences']);
  assert.deepStrictEqual(seq(w).slice(-4), ['started:build.implement#1', 'interrupted:build.implement#1:silence', 'started:build.implement#2', 'interrupted:build.implement#2:silence']);
  assert.ok(!kinds(w).includes('held'));
  assert.ok(w.lines.some((l) => /silen/.test(l) && l.includes('build · implement')));
  const cp = w.cp();
  assert.deepStrictEqual(cp.ends, []);
  assert.strictEqual(cp.restarts.silences || 0, 0);
  w.queue.push(edit());
  assert.strictEqual((await go(w)).end, 'reviewed');
  assert.deepStrictEqual(w.events().filter((e) => e.kind === 'started' && e.station === 'build').map((e) => e.try), [1, 2, 1]);
});

test('one silence and one other bad end hold the item with the reason of the end that was not a silence; any other end resets the silence count', async (t) => {
  const w = world(t);
  w.queue.push({ outcome: 'interrupted', reason: 'silence', card: null }, edit('p', cardText('partial')));
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['held', 'ceiling']);
  const w2 = world(t);
  w2.queue.push({ outcome: 'interrupted', reason: 'silence', card: null }, edit());
  assert.strictEqual((await go(w2)).end, 'reviewed');
  assert.strictEqual(w2.cp().restarts.silences || 0, 0);
});

test('silences are counted in a row: one, a passed worker, a trip back and another is no fault', async (t) => {
  const w = world(t);
  const quiet = { outcome: 'interrupted', reason: 'silence', card: null };
  w.queue.push(quiet, edit('one'), quiet, edit('two'));
  w.testQueue.push({ result: { outcome: 'failed', output: 'not ok\n' } }, {});
  assert.strictEqual((await go(w)).end, 'reviewed');
  assert.strictEqual(w.cp().restarts.silences || 0, 0);
});

test('a silence, then a passed worker, then a silent Test: the passed worker reset the count, so it is one silence and no fault', async (t) => {
  const w = world(t);
  w.queue.push({ outcome: 'interrupted', reason: 'silence', card: null }, edit());
  w.testQueue.push({ result: { outcome: 'interrupted', reason: 'silence' } }, {});
  assert.strictEqual((await go(w)).end, 'reviewed');
});

test('a partial card then a silence holds with reason ceiling: the reason is the last end that was not a silence', async (t) => {
  const w = world(t);
  w.queue.push(edit('p', cardText('partial')), { outcome: 'interrupted', reason: 'silence', card: null });
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['held', 'ceiling']);
});

test('a setup wait ends when the item makes progress, so the same fault later is a new wait with its own event', async (t) => {
  const w = world(t);
  w.queue.push({ outcome: 'died', reason: 'launch-error', card: null, detail: 'first fault' }, edit());
  assert.strictEqual((await go(w)).reason, 'setup');
  w.testQueue.push({ result: { outcome: 'failed', reason: 'launch-error', detail: 'second fault' } });
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['waiting', 'setup']);
  assert.deepStrictEqual(w.events().filter((e) => e.kind === 'waiting').map((e) => e.text), ['first fault', 'second fault']);
});

test('the silence count is read from the checkpoint after an engine restart between the two silences, so the second still stops', async (t) => {
  const w = world(t);
  w.queue.push({ outcome: 'interrupted', reason: 'silence', card: null });
  await killMidBuildAfterQueue(w); // try 2 hangs and the engine dies
  assert.strictEqual(w.cp().restarts.silences, 1);
  secondEngine(w);
  w.queue.push({ outcome: 'interrupted', reason: 'silence', card: null });
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['faulted', 'silences']);
});

test('a worker with outcome died and reason launch-error is a fault of the setup, not a try: its interrupted event with the worker block, then waiting setup; the item stays', async (t) => {
  const w = world(t);
  w.queue.push({ outcome: 'died', reason: 'launch-error', card: null, detail: 'sandbox-exec refused the profile' });
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['waiting', 'setup']);
  assert.deepStrictEqual(seq(w).slice(-3), ['started:build.implement#1', 'interrupted:build.implement#1:launch-error', 'waiting:build.implement:setup']);
  assert.ok(w.events().find((e) => e.kind === 'interrupted').worker);
  assert.deepStrictEqual(w.cp().ends, []);
  assert.ok(w.events().find((e) => e.kind === 'waiting').text.includes('sandbox-exec refused the profile'));
  // the same fault again writes no second waiting event, and the next run tries the same try
  w.queue.push({ outcome: 'died', reason: 'launch-error', card: null });
  await go(w);
  assert.strictEqual(w.events().filter((e) => e.kind === 'waiting').length, 1);
  w.queue.push(edit());
  assert.strictEqual((await go(w)).end, 'reviewed');
});

test('a check after Build that cannot be made is a wait of the setup at that step: the worker\'s end is recorded, and the next run goes on from its tree with no second worker', async (t) => {
  const w = world(t);
  w.queue.push({ ...edit('checked'), tokens: 333, act: ({ workDir }) => { fs.appendFileSync(path.join(workDir, 'src', 'a.js'), '// c\n'); w.files.delete('.claude-tweaks/project-card.yml'); } });
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['waiting', 'setup']);
  assert.ok(r.text.includes('not on the default branch any more'), r.text);
  const cp = w.cp();
  assert.deepStrictEqual([cp.engine, cp.worker, cp.ends, cp.last], [null, null, [], { station: 'build', step: 'implement', try: 1 }]);
  assert.deepStrictEqual(seq(w).slice(-3), ['started:build.implement#1', 'finished:build.implement#1=ended', 'waiting:build.implement:setup']);
  assert.strictEqual(w.events().find((e) => e.step === 'implement' && e.kind === 'finished').worker.tokens.input, 333);
  w.files.set('.claude-tweaks/project-card.yml', { text: readText(path.join(__dirname, '..', '..', '..', 'plugin', 'engine', 'examples', 'project-card.yml')).replace('affected: npm test', 'affected: npm test'), sha7: '3fa9c02' });
  assert.strictEqual((await go(w)).end, 'reviewed');
  assert.strictEqual(w.launches.length, 1);
  assert.ok(!w.events().some((e) => e.reason === 'engine-restart'));
  assert.deepStrictEqual(w.cp().restarts, {});
  assert.deepStrictEqual(eventTokens(w), tallyTokens(w));
});

test('a throw from the launcher or from the test runner is waiting setup with the detail', async (t) => {
  const w = world(t);
  const r = await go(w, { deps: { launchWorker: async () => { throw new Error('the sandbox is not there'); } } });
  assert.deepStrictEqual([r.end, r.reason], ['waiting', 'setup']);
  assert.ok(w.events().find((e) => e.kind === 'waiting').text.includes('the sandbox is not there'));
  assert.deepStrictEqual(w.cp().ends, []);
  const w2 = world(t);
  w2.queue.push(edit());
  const r2 = await go(w2, { deps: { runTestCommand: async () => { throw new Error('no runner'); } } });
  assert.deepStrictEqual([r2.end, r2.reason], ['waiting', 'setup']);
  assert.strictEqual(w2.cp().engine, null);
  assert.deepStrictEqual(w2.cp().last, { station: 'build', step: 'commit', try: 1 });
});

test('a Test that fails with reason launch-error is a fault of the setup, not a trip; a test that moved HEAD stops with one line', async (t) => {
  const w = world(t);
  w.queue.push(edit());
  w.testQueue.push({ result: { outcome: 'failed', reason: 'launch-error', detail: 'sandbox-exec exit 71' } });
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['waiting', 'setup']);
  assert.strictEqual(w.cp().roundTrips, 0);
  assert.ok(!kinds(w).includes('sent-back'));
  const w2 = world(t);
  w2.queue.push(edit());
  w2.testQueue.push({ act: () => w2.sh(w2.workDir, 'commit', '--allow-empty', '-m', 'moved'), result: {} });
  const r2 = await go(w2);
  assert.deepStrictEqual([r2.end, r2.reason], ['faulted', 'tree-moved']);
  assert.ok(!kinds(w2).includes('sent-back'));
  assert.strictEqual(w2.lines.filter((l) => /moved/.test(l)).length, 1);
});

test('an interrupted Test writes an interrupted event and repeats the step with no trip', async (t) => {
  const w = world(t);
  w.queue.push(edit());
  w.testQueue.push({ result: { outcome: 'interrupted', reason: 'silence' } });
  const r = await go(w, { deps: {} });
  // a silence is a count too: the first one runs the step again in this run
  assert.strictEqual(r.end, 'reviewed');
  assert.deepStrictEqual(seq(w).slice(-5), ['finished:build.commit#1=passed', 'interrupted:test.affected#1:silence', 'finished:test.affected#1=passed', 'started:review.read#1', 'finished:review.read#1=ended']);
  assert.strictEqual(w.cp().roundTrips, 0);
  // two silences in a row in Test are the fault of the setup too: one line, and the item stays at Test, not sent anywhere
  const w2 = world(t);
  w2.queue.push(edit());
  w2.testQueue.push({ result: { outcome: 'interrupted', reason: 'silence' } }, { result: { outcome: 'interrupted', reason: 'silence' } });
  const r2 = await go(w2);
  assert.deepStrictEqual([r2.end, r2.reason], ['faulted', 'silences']);
  assert.deepStrictEqual(w2.cp().last, { station: 'build', step: 'commit', try: 1 });
  assert.strictEqual(w2.cp().restarts.silences || 0, 0);
  assert.strictEqual(w2.launches.length, 1);
  w2.queue.push(edit());
  assert.strictEqual((await go(w2)).end, 'reviewed');
});

test('a changed screens file holds the item with reason screen-path before Test runs', async (t) => {
  const w = world(t);
  w.issues.set(7, goodIssue({ body: 'B.\n\n### Key Files\n\n- `a.txt`\n' }));
  w.files.set('.claude-tweaks/project-card.yml', { text: readText(path.join(__dirname, '..', '..', '..', 'plugin', 'engine', 'examples', 'project-card.yml')).replace('screens: []', 'screens:\n  - src/**'), sha7: '3fa9c02' });
  w.queue.push(edit('screen'));
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['held', 'screen-path']);
  assert.strictEqual(w.testRuns.length, 0);
  assert.strictEqual(w.events().find((e) => e.kind === 'held').reason, 'screen-path');
  assert.ok(w.events().find((e) => e.kind === 'held').text.includes('src/a.js'));
  const held = assertAsked(w, 'screen-path');
  assert.ok(held.text.includes('  /answer change <note>    back to Build with your note') && !held.text.includes('/answer merge'), 'no merge before Merge, and the no-pull-request texts');
  assert.strictEqual(w.cp().pushed, false, 'nothing was pushed');
});

test('a gap card whose question and reading are only references posts the fallback, chosen after the references are gone', async (t) => {
  const w = world(t);
  w.queue.push({ ...edit(), card: cardText('gap', { open: '#123?', reading: 'acme/widgets#4' }) });
  assert.strictEqual((await go(w)).reason, 'gap');
  const posted = w.comments.find((c) => c.body.includes('<!-- engine-question')).body;
  assert.ok(posted.includes('\n  the worker met a gap it cannot settle: see its card\n'), posted);
  assert.ok(!posted.includes("\n  the worker's own suggested reading:"), 'a reading with nothing left is not shown');
});

test('a screen path held at Build posts its file name inside a code span: a #N in it links nothing', async (t) => {
  const w = world(t);
  w.issues.set(7, goodIssue({ body: 'B.\n\n### Key Files\n\n- `a.txt`\n' }));
  w.files.set('.claude-tweaks/project-card.yml', { text: readText(path.join(__dirname, '..', '..', '..', 'plugin', 'engine', 'examples', 'project-card.yml')).replace('screens: []', 'screens:\n  - notes/**'), sha7: '3fa9c02' });
  w.queue.push({ ...edit('screen'), act: ({ workDir }) => { fs.mkdirSync(path.join(workDir, 'notes'), { recursive: true }); fs.writeFileSync(path.join(workDir, 'notes', '#12.md'), 'x\n'); } });
  assert.strictEqual((await go(w)).reason, 'screen-path');
  const posted = w.comments.find((c) => c.body.includes('<!-- engine-question')).body;
  assert.ok(posted.includes('\n  the change touches `notes/#12.md` under a screen path of the project card\n'), posted);
});

test('a long screen-path list is cut at whole code spans within 300 characters, and says how many more it left out', async (t) => {
  const w = world(t);
  w.issues.set(7, goodIssue({ body: 'B.\n\n### Key Files\n\n- `a.txt`\n' }));
  w.files.set('.claude-tweaks/project-card.yml', { text: readText(path.join(__dirname, '..', '..', '..', 'plugin', 'engine', 'examples', 'project-card.yml')).replace('screens: []', 'screens:\n  - notes/**'), sha7: '3fa9c02' });
  // five names of 99 characters: each fits collapse's 100, and three of them joined pass 300
  const names = [1, 2, 3, 4, 5].map((i) => `notes/${String(i).repeat(90)}.md`);
  assert.ok(names.every((n) => n.length === 99));
  w.queue.push({ ...edit('screens'), act: ({ workDir }) => { fs.mkdirSync(path.join(workDir, 'notes'), { recursive: true }); for (const n of names) fs.writeFileSync(path.join(workDir, n), 'x\n'); } });
  assert.strictEqual((await go(w)).reason, 'screen-path');
  const posted = w.comments.find((c) => c.body.includes('<!-- engine-question')).body;
  const line = posted.split('\n').find((l) => l.startsWith('  the change touches '));
  const m = /^ {2}the change touches (.*?)(?: and (\d+) more)? under a screen path of the project card$/.exec(line);
  assert.ok(m, line);
  const [, list, more] = m;
  assert.ok(list.length <= 300, `the shown part is ${list.length} characters`);
  const spans = list.split(', ');
  for (const span of spans) {
    assert.match(span, /^`[^`]+`$/, `a whole, balanced code span: ${span}`);
    assert.ok(names.includes(span.slice(1, -1)), `a whole name: ${span}`);
  }
  assert.strictEqual(new Set(spans).size, spans.length);
  assert.ok(spans.length < names.length, 'the list was cut');
  assert.strictEqual(Number(more), names.length - spans.length, line);
});

test('a stream with no result line from a worker that ended is not used: the step starts again as the next try', async (t) => {
  const w = world(t);
  w.queue.push({ ...edit('cut'), noResult: true }, edit('whole'));
  const r = await go(w);
  assert.strictEqual(r.end, 'reviewed');
  assert.strictEqual(w.launches.length, 2);
  assert.deepStrictEqual(w.events().filter((e) => e.kind === 'started' && e.station === 'build').map((e) => e.try), [1, 2]);
});

test('a done card over a working copy with no change is no pass: it uses a try, and the second holds the item', async (t) => {
  const w = world(t);
  w.queue.push({ card: cardText('done') }, { card: cardText('done') });
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['held', 'no-valid-card']);
  assert.strictEqual(w.launches.length, 2);
  assert.deepStrictEqual(w.cp().ends.map((e) => [e.outcome, e.card]), [['ended', 'none'], ['ended', 'none']]);
});

test('a card of 4,000 characters passes and one of 4,001 is too long and uses a try', async (t) => {
  const pad = (n) => { const base = cardText('done'); return base.replace('Did: a change.', `Did: ${'x'.repeat(n - base.length + 'a change.'.length)}`); };
  assert.strictEqual(pad(4000).length, 4000);
  const w = world(t);
  w.queue.push(edit('ok', pad(4000)));
  assert.strictEqual((await go(w)).end, 'reviewed');
  const w2 = world(t);
  w2.queue.push(edit('long', pad(4001)), edit('ok'));
  assert.strictEqual((await go(w2)).end, 'reviewed');
  assert.strictEqual(w2.launches.length, 2);
});

// ---- the process version ----

test('a changed process version starts again at Build with no trip counted; a code-only step goes on from the checkpoint under a changed version', async (t) => {
  const w = world(t);
  w.queue.push(edit('p', cardText('partial')));
  await killMidBuildAfterQueue(w);
  const cpFile = path.join(w.itemDir, 'checkpoint.json');
  const set = (fn) => { const cp = JSON.parse(readText(cpFile)); fn(cp); fs.writeFileSync(cpFile, JSON.stringify(cp)); };
  set((cp) => { cp.process = 'build-an-item@0'; cp.models = { implement: 'old/model', read: 'old/model' }; });
  secondEngine(w);
  w.queue.push(edit('after'));
  const r = await go(w);
  assert.strictEqual(r.end, 'reviewed');
  const cp = w.cp();
  assert.strictEqual(cp.process, 'build-an-item@1');
  assert.notStrictEqual(cp.models.implement, 'old/model', 'tiers are resolved again');
  assert.strictEqual(cp.roundTrips, 0);
  assert.strictEqual(w.events().filter((e) => e.kind === 'started' && e.station === 'build').at(-1).try, 1, 'a new visit: both tries again');
  assert.ok(!kinds(w).includes('sent-back'));
  // a code-only step goes on
  const w2 = world(t);
  w2.queue.push(edit());
  const stopped = new Promise((resolve) => { w2.testQueue.push({ hang: true, onHang: resolve }); });
  go(w2);
  await stopped;
  const f2 = path.join(w2.itemDir, 'checkpoint.json');
  const cp2 = JSON.parse(readText(f2));
  cp2.process = 'build-an-item@0';
  fs.writeFileSync(f2, JSON.stringify(cp2));
  secondEngine(w2);
  w2.queue.push(edit('again'));
  assert.strictEqual((await go(w2)).end, 'reviewed');
  // Test went on under the old version with no new Build; Review, a worker step, then starts Build again (#6385)
  const after = seq(w2).slice(seq(w2).indexOf('interrupted:test.affected#1:engine-restart') + 1);
  assert.strictEqual(after[0], 'finished:test.affected#1=passed', 'no new Build before Test');
  assert.strictEqual(w2.launches.length, 2);
  assert.strictEqual(w2.cp().process, 'build-an-item@1');
});

test('a changed process version resolves the tiers again from the policy on main; a policy that cannot be read waits setup and the item stays', async (t) => {
  const POLICY = '.claude-tweaks/policy.yml';
  const w = world(t);
  w.files.set(POLICY, { text: 'model-stance: economy\n', sha7: 'abcdef0' });
  w.queue.push(edit('p', cardText('partial')));
  await killMidBuildAfterQueue(w);
  const economy = w.cp().models;
  const file = path.join(w.itemDir, 'checkpoint.json');
  const set = (fn) => { const cp = JSON.parse(readText(file)); fn(cp); fs.writeFileSync(file, JSON.stringify(cp)); };
  set((cp) => { cp.process = 'build-an-item@0'; cp.models = { implement: 'old/model', read: 'old/model' }; });
  w.files.set(POLICY, { down: true });
  secondEngine(w);
  const launched = w.launches.length;
  const r = await go(w, { deps: { fileAtMain: undefined } });
  assert.deepStrictEqual([r.end, r.reason], ['waiting', 'setup']);
  assert.ok(/policy/.test(w.events().find((e) => e.kind === 'waiting').text));
  assert.strictEqual(w.launches.length, launched, 'no worker starts');
  assert.strictEqual(w.cp().process, 'build-an-item@0', 'the item stays as it was');
  w.files.set(POLICY, { text: 'model-stance: max-rigor\n', sha7: 'abcdef1' });
  w.queue.push(edit('after'));
  assert.strictEqual((await go(w)).end, 'reviewed');
  assert.notDeepStrictEqual(w.cp().models, economy, 'the tiers follow the policy on main now');
  assert.strictEqual(w.cp().process, 'build-an-item@1');
});

// ---- the allowance ----

test('no room starts nothing and writes one waiting event with reason tokens, and a second pass writes none', async (t) => {
  const w = world(t);
  w.allowance({ weeklyLeft: 5 });
  const a = await go(w);
  assert.deepStrictEqual([a.end, a.reason], ['waiting', 'tokens']);
  const b = await go(w);
  assert.deepStrictEqual([b.end, b.reason], ['waiting', 'tokens']);
  assert.deepStrictEqual(kinds(w), ['waiting']);
  assert.strictEqual(w.launches.length, 0);
  assert.strictEqual(w.blobs.size, 0, 'nothing was claimed');
  // room again: it goes on by itself, and a later wait is a new event
  w.allowance();
  w.queue.push(edit());
  assert.strictEqual((await go(w)).end, 'reviewed');
});

test('the allowance is read before each worker step: no room in the middle of an item waits at its checkpoint', async (t) => {
  const w = world(t);
  let first = true;
  const between = () => { if (first && fs.existsSync(path.join(w.itemDir, 'checkpoint.json')) && w.cp().last.step === 'workspace') { first = false; w.allowance({ fiveHourLeft: 1 }); } };
  const r = await go(w, { deps: { between } });
  assert.deepStrictEqual([r.end, r.reason], ['waiting', 'tokens']);
  assert.strictEqual(w.launches.length, 0);
  // a long wait at the checkpoint (#6392): many passes, still one event, and no restart or silence is counted
  for (let pass = 0; pass < 30; pass++) assert.strictEqual((await go(w, { deps: { between } })).reason, 'tokens');
  assert.strictEqual(w.events().filter((e) => e.kind === 'waiting').length, 1);
  assert.ok(!w.events().some((e) => e.kind === 'paused' || e.kind === 'faulted'), kinds(w).join(','));
  assert.deepStrictEqual(Object.entries(w.cp().restarts || {}).filter(([, n]) => n > 0), []);
  assert.deepStrictEqual(w.cp().last, { station: 'schedule', step: 'workspace', try: 1 });
});

test('the allowance file is read by its own readAt: nine minutes old goes on, eleven waits with reason no-allowance; a missing file waits too', async (t) => {
  const w = world(t, { allowance: false });
  w.allowance({ readAt: new Date(w.now - 9 * 60000).toISOString() });
  w.queue.push(edit());
  assert.strictEqual((await go(w)).end, 'reviewed');
  const w2 = world(t, { allowance: false });
  w2.allowance({ readAt: new Date(w2.now - 11 * 60000).toISOString() });
  const r = await go(w2);
  assert.deepStrictEqual([r.end, r.reason], ['waiting', 'no-allowance']);
  const stale = w2.events().find((e) => e.kind === 'waiting');
  assert.deepStrictEqual([stale.repo, stale.item], [null, null], 'a wait of the machine');
  assert.ok(stale.text.includes('11 minutes old'));
  // a missing file waits, even with a stray unchecked in ctx
  const w3 = world(t, { allowance: false });
  w3.queue.push(edit());
  const r3 = await go(w3, { ctx: { unchecked: true } });
  assert.deepStrictEqual([r3.end, r3.reason], ['waiting', 'no-allowance']);
  const w4 = world(t);
  w4.allowance({ weeklyLeft: 1 });
  const r4 = await go(w4);
  assert.deepStrictEqual([r4.end, r4.reason], ['waiting', 'tokens']);
  // a file for another account waits
  const w5 = world(t);
  w5.allowance({ account: 'other' });
  assert.strictEqual((await go(w5)).reason, 'no-allowance');
});

test('admit waits: questions open in the repository wait with one event and end the item\'s run', async (t) => {
  const w = world(t);
  for (let n = 1; n <= 5; n++) {
    const dir = path.join(w.dir, 'items', `widgets-${100 + n}`);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'checkpoint.json'), JSON.stringify({ ...JSON.parse(readText(path.join(__dirname, '..', '..', '..', 'plugin', 'engine', 'examples', 'checkpoint.json'))), item: `${SLUG}#${100 + n}`, held: { reason: 'gap', text: 'q' } }));
  }
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['waiting', 'questions']);
  const ev = w.events().find((e) => e.kind === 'waiting');
  assert.deepStrictEqual([ev.repo, ev.item, ev.reason], [SLUG, null, 'questions']);
  await go(w);
  assert.strictEqual(w.events().length, 1);
});

test('the machine name reaches the claim: an own engine claim on another machine is refused as claimed', async (t) => {
  const w = world(t);
  w.blobs.set('claims/issue-7.json', { content: JSON.stringify({ runId: '2026-11-29T090000-engine-7', claimedAt: new Date(w.now - 3600e3).toISOString(), ttlHours: 8760, host: 'another-machine' }), sha: 'a'.repeat(40) });
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['refused', 'claimed']);
  assert.strictEqual(MACHINE, 'machine-a');
});

test('the machine id reaches admit and the claim: a claim of this machine under another name is adopted, one of another machine is refused', async (t) => {
  const seeded = (machine, host) => ({ content: JSON.stringify({ runId: '2026-11-29T090000-engine-7', claimedAt: '2026-11-30T09:00:00.000Z', ttlHours: 8760, host, machine }), sha: 'a'.repeat(40) });
  const w = world(t);
  w.blobs.set('claims/issue-7.json', seeded(MACHINE_ID, 'an-earlier-name'));
  w.queue.push(edit());
  assert.strictEqual((await go(w)).end, 'reviewed');
  assert.strictEqual(w.claimWrites, undefined, 'adopted, not written again');
  const w2 = world(t);
  w2.blobs.set('claims/issue-7.json', seeded('another-id', MACHINE));
  assert.deepStrictEqual([(await go(w2)).reason, w2.launches.length], ['claimed', 0]);
  const w3 = world(t);
  w3.queue.push(edit());
  await go(w3);
  const blob = JSON.parse(w3.blobs.get('claims/issue-7.json').content);
  assert.deepStrictEqual([blob.machine, blob.host], [MACHINE_ID, MACHINE]);
});

test('what the engine prints is one line each, with text from the issue collapsed', async (t) => {
  const w = world(t);
  w.issues.set(7, goodIssue({ title: 'Do a\nthing\u001b[31m' }));
  w.queue.push(edit());
  await go(w);
  assert.ok(w.lines.length >= 4);
  for (const l of w.lines) assert.ok(!/[\x00-\x1f\x7f]/.test(l), JSON.stringify(l));
});

test('a crash between the claim and the first checkpoint is the adoption case: the claim is kept, no second claim is written, planned is written once', async (t) => {
  const w = world(t);
  // the first engine got as far as the claim
  const real = require(path.join(LIB, 'engine', 'claim'));
  const c = real.claimIssue({ github: w.github, slug: SLUG, number: 7, runId: '2026-11-29T090000-engine-7', now: w.now, host: MACHINE });
  assert.strictEqual(c.ok, true);
  const writes = w.claimWrites;
  w.queue.push(edit());
  const r = await go(w);
  assert.strictEqual(r.end, 'reviewed');
  assert.strictEqual(w.claimWrites, writes, 'the claim is not written again');
  assert.strictEqual(kinds(w).filter((k) => k === 'planned').length, 1);
  assert.ok(w.labels.length >= 2, 'the label is put back (idempotent)');
});

test('convention documents that would not fit when a trip hands one over: waiting setup, no worker starts, the item stays', async (t) => {
  const w = world(t);
  w.files.set(SKILL_DOC, { text: 'x'.repeat(17000), sha7: 'bbbbbbb' });
  w.queue.push({ act: ({ workDir }) => fs.appendFileSync(path.join(workDir, 'plugin', 'skills', 'x.md'), 'v1\n'), card: cardText('done') });
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['waiting', 'setup']);
  assert.strictEqual(w.launches.length, 1);
  assert.strictEqual(w.testRuns.length, 0);
  assert.ok(w.events().find((e) => e.kind === 'waiting').text.includes('17000'));
  assert.deepStrictEqual(w.cp().last, { station: 'build', step: 'implement', try: 1 }, 'the item stays at its checkpoint');
  assert.strictEqual(w.cp().roundTrips, 0);
});

test('a damaged checkpoint is one line and the item is left as it is', async (t) => {
  const w = world(t);
  fs.mkdirSync(w.itemDir, { recursive: true });
  fs.writeFileSync(path.join(w.itemDir, 'checkpoint.json'), '{ not json');
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['faulted', 'checkpoint-damaged']);
  assert.strictEqual(w.lines.length, 1);
  assert.strictEqual(readText(path.join(w.itemDir, 'checkpoint.json')), '{ not json');
  assert.deepStrictEqual(w.events(), []);
});

test('a commit whose tree is gone starts Build again with no trip counted', async (t) => {
  const w = world(t);
  w.queue.push(edit('first'));
  const stopped = new Promise((resolve) => { w.testQueue.push({ hang: true, onHang: resolve }); });
  go(w);
  await stopped;
  const file = path.join(w.itemDir, 'checkpoint.json');
  const cp = JSON.parse(readText(file));
  Object.assign(cp, { last: { station: 'build', step: 'implement', try: 1 }, committing: { tree: 'a'.repeat(40), parent: cp.base }, engine: null });
  fs.writeFileSync(file, JSON.stringify(cp));
  secondEngine(w);
  w.queue.push(edit('again'));
  const r = await go(w);
  assert.strictEqual(r.end, 'reviewed');
  assert.strictEqual(w.launches.length, 2);
  assert.strictEqual(w.cp().roundTrips, 0);
  assert.ok(w.lines.some((l) => l.includes('build starts again')));
});

test('a resume checks the working copy is at the checkpoint\'s commit, and rebuilds it from the pushed branch when it is not or is gone', async (t) => {
  for (const [how, clones, tamper] of [
    ['another commit', 1, (w) => w.sh(w.workDir, 'reset', '--hard', w.cp().base)],
    ['gone', 2, (w) => fs.rmSync(w.workDir, { recursive: true, force: true })],
  ]) {
    const w = world(t);
    w.queue.push(edit('pushed'));
    const stopped = new Promise((resolve) => { w.testQueue.push({ hang: true, onHang: resolve }); });
    go(w);
    await stopped;
    const pushedCommit = w.cp().commit;
    tamper(w);
    secondEngine(w);
    let headWhenTested = null;
    w.testQueue.push({ act: () => { headWhenTested = w.sh(w.workDir, 'rev-parse', 'HEAD'); } });
    const r = await go(w);
    assert.strictEqual(r.end, 'reviewed', how);
    assert.strictEqual(headWhenTested, pushedCommit, `${how}: put back at the checkpoint's commit`);
    assert.strictEqual(w.cloneCount, clones, `${how}: ${clones === 1 ? 'repaired in place' : 'cloned again'}`);
    assert.strictEqual(w.launches.length, 1, `${how}: Build did not run again`);
  }
});

// ---- a kill between two writes: each leaves a state the next run reads again ----

// An exec that dies once, at the first call `when` accepts: the run throws there, and nothing the engine does on a throw writes.
const dyingExec = (w, when) => { let done = false; return (file, args, o) => { if (!done && when(file, args)) { done = true; throw new Error('killed here'); } return w.exec(file, args, o); }; };

test('a kill between the planned event and the working copy, and between the clone and its event, is read again: one planned, one workspace event, one claim', async (t) => {
  for (const [name, when] of [['clone', (f, a) => f === 'git' && a.includes('clone')], ['tree', (f, a) => f === 'git' && a.includes('HEAD^{tree}')]]) {
    const w = world(t);
    w.queue.push(edit());
    const r1 = await go(w, { deps: { exec: dyingExec(w, when) } });
    assert.strictEqual(r1.end, 'faulted', name);
    assert.deepStrictEqual(w.cp().last, { station: 'schedule', step: 'claim', try: 1 }, name);
    assert.deepStrictEqual(seq(w), ['planned:schedule.admit'], name);
    secondEngine(w);
    assert.strictEqual((await go(w)).end, 'reviewed', name);
    assert.strictEqual(kinds(w).filter((k) => k === 'planned').length, 1, name);
    assert.strictEqual(w.events().filter((e) => e.step === 'workspace').length, 1, name);
    assert.strictEqual(w.claimWrites, 1, name);
  }
});

test('a kill after the started event and before the launcher wrote anything: an interrupted event with no worker block closes it, and the step starts again', async (t) => {
  const w = world(t);
  const stopped = new Promise((resolve) => { w.queue.push({ early: true, onHang: resolve }); });
  go(w);
  await stopped;
  assert.ok(w.cp().worker && w.cp().engine);
  secondEngine(w);
  w.queue.push(edit());
  const r = await go(w);
  assert.strictEqual(r.end, 'reviewed');
  const dead = w.events().find((e) => e.kind === 'interrupted');
  assert.deepStrictEqual([dead.reason, dead.worker], ['engine-restart', undefined]);
  assert.deepStrictEqual(w.events().filter((e) => e.kind === 'started' && e.station === 'build').map((e) => e.try), [1, 1]);
  assert.deepStrictEqual(w.launches.map((l) => l.name), ['build-7-1', 'build-7-2'], 'the dead step\'s count was spent, so no tally name is used twice');
});

test('a kill after the launcher closed its tally and before the closing event: the tokens are counted once, by an interrupted event, and the step is repeated', async (t) => {
  const w = world(t);
  w.queue.push({ ...edit('lost'), tokens: 640 });
  const now = () => { if (w.launchDone) throw new Error('killed here'); return new Date(w.now); };
  const r1 = await go(w, { ctx: { now } });
  assert.strictEqual(r1.end, 'faulted');
  assert.ok(w.cp().engine, 'the worker step was still open');
  w.launchDone = false;
  secondEngine(w);
  w.queue.push(edit('again'));
  assert.strictEqual((await go(w)).end, 'reviewed');
  assert.strictEqual(w.events().find((e) => e.kind === 'interrupted').worker.tokens.input, 640);
  assert.deepStrictEqual(eventTokens(w), tallyTokens(w));
});

test('a move that stopped between its checkpoint and its event is completed first: the pending event is appended once, by its key', async (t) => {
  const w = world(t);
  w.queue.push(edit());
  const stopped = new Promise((resolve) => { w.testQueue.push({ hang: true, onHang: resolve }); });
  go(w);
  await stopped;
  const file = path.join(w.itemDir, 'checkpoint.json');
  const cp = JSON.parse(readText(file));
  const pending = { v: 2, key: 'feedfeedfeedfeed', at: new Date(w.now).toISOString(), repo: SLUG, item: 7, order: null, account: 'primary', kind: 'waiting', reason: 'tokens', text: 'room is short' };
  fs.writeFileSync(file, JSON.stringify({ ...cp, pending }));
  secondEngine(w);
  assert.strictEqual((await go(w)).end, 'reviewed');
  assert.strictEqual(w.events().filter((e) => e.key === 'feedfeedfeedfeed').length, 1);
  assert.strictEqual(w.cp().pending, undefined);
  assert.ok(seq(w).indexOf('waiting:.:tokens') < seq(w).indexOf('interrupted:test.affected#1:engine-restart'), 'before anything else of the resume');
});

test('a kill between the material and the sent-back event (a convention trip, and a failed Test) is read again: one trip, the same material', async (t) => {
  // convention trip: the second write-tree of the run is the trip's own
  const skill = (extra, reads) => ({ act: ({ workDir }) => fs.appendFileSync(path.join(workDir, 'plugin', 'skills', 'x.md'), `${extra}\n`), card: cardText('done'), ...(reads ? { reads } : {}) });
  const w = world(t);
  w.queue.push(skill('v1'));
  const onDisk = () => { try { return JSON.parse(readText(path.join(w.itemDir, 'material.json'))).convention.some((d) => d.read === SKILL_DOC); } catch { return false; } };
  const r1 = await go(w, { ctx: { now: () => { if (onDisk()) throw new Error('killed here'); return new Date(w.now); } } });
  assert.strictEqual(r1.end, 'faulted');
  assert.ok(JSON.parse(readText(path.join(w.itemDir, 'material.json'))).convention.some((d) => d.read === SKILL_DOC), 'the material is on disk');
  assert.ok(!kinds(w).includes('sent-back'));
  secondEngine(w);
  w.queue.push(skill('v2', [SKILL_DOC]));
  assert.strictEqual((await go(w)).end, 'reviewed');
  assert.strictEqual(kinds(w).filter((k) => k === 'sent-back').length, 1);
  assert.strictEqual(w.cp().roundTrips, 1);
  assert.ok(w.launches[1].input.includes('SKILL TEXT RULES'));
  // a failed Test, killed right after the material was written: what was on disk then is what the next engine finds
  const w2 = world(t);
  w2.queue.push(edit('one'), edit('two'));
  w2.testQueue.push({ result: { outcome: 'failed', output: 'FAILED BEFORE THE KILL\n' } }, {});
  const files = [path.join(w2.itemDir, 'checkpoint.json'), path.join(w2.dir, 'events.jsonl')];
  let left = null;
  const now = () => {
    if (w2.testDone === true && left === null && readText(path.join(w2.itemDir, 'material.json')).includes('FAILED BEFORE THE KILL')) left = files.map(readText);
    if (left) throw new Error('killed here');
    return new Date(w2.now);
  };
  const r2 = await go(w2, { ctx: { now } });
  assert.strictEqual(r2.end, 'faulted');
  files.forEach((f, i) => fs.writeFileSync(f, left[i]));
  assert.strictEqual(JSON.parse(readText(path.join(w2.itemDir, 'material.json')))['failing-output'], 'FAILED BEFORE THE KILL\n', 'the material is on disk');
  assert.ok(!kinds(w2).includes('sent-back'));
  assert.ok(w2.cp().engine, 'Test is still open');
  w2.testDone = false;
  secondEngine(w2);
  assert.strictEqual((await go(w2)).end, 'reviewed', 'Test runs again, and passes: the stale material is never used');
  assert.strictEqual(w2.launches.length, 1);
  assert.strictEqual(w2.cp().roundTrips, 0);
});

test('AC8.1: the test command is started only through the runner handed in, from the working copy\'s root, with the card\'s command', async (t) => {
  const w = world(t);
  w.queue.push(edit());
  await go(w);
  assert.strictEqual(w.testRuns.length, 1);
  assert.strictEqual(w.testRuns[0].command, 'npm test');
  assert.strictEqual(w.testRuns[0].workingCopy, w.workDir);
  assert.ok(/runTestCommand:\s*s\.deps\.runTestCommand/.test(readText(path.join(LIB, 'engine', 'run-item.js'))), 'the runner is the injected one, whose default is worker.js\'s');
});

test('AC14.1: a setup wait for a refused push ends with the suffix, also when the push\'s own text is long', async (t) => {
  const refusal = `remote: ${'refused because of a rule '.repeat(11).slice(0, 280)}`;
  const w = world(t);
  w.queue.push(edit());
  const exec = (file, args, o) => (file === 'git' && args.includes('push') ? { code: 1, signal: null, stdout: '', stderr: refusal, error: 'exited with 1' } : w.exec(file, args, o));
  const r = await go(w, { deps: { exec } });
  assert.deepStrictEqual([r.end, r.reason], ['waiting', 'setup'], JSON.stringify(r));
  const ev = w.events().find((e) => e.kind === 'waiting' && e.reason === 'setup');
  assert.ok(ev.text.endsWith(PUSH_REFUSED_SUFFIX), ev.text);
  assert.ok(ev.text.length <= 300, String(ev.text.length));
  const line = w.lines.find((l) => l.includes('waiting (setup): '));
  assert.ok(line, w.lines.join(' | '));
  assert.ok(line.trimEnd().endsWith(PUSH_REFUSED_SUFFIX), line);
  assert.ok(line.length - line.indexOf('waiting (setup): ') - 'waiting (setup): '.length <= 300, String(line.length));
});

test('AC14.1: a setup wait that is not a push does not end with the suffix', async (t) => {
  const w = world(t);
  w.queue.push(edit());
  const bad = Object.assign(new Error('the project card is not there'), { name: 'WorkspaceError' });
  const r = await go(w, { ctx: { github: { ...w.github, gitEnv: () => { throw bad; } } } });
  assert.deepStrictEqual([r.end, r.reason], ['waiting', 'setup']);
  assert.ok(!w.events().find((e) => e.kind === 'waiting').text.includes('engine-setup.md'));
  assert.ok(!w.lines.some((l) => l.includes('engine-setup.md')));
});

// ---- a credential wait (#6457) ----

const { NoCredentialError } = require(path.join(LIB, 'engine', 'claim'));
const events = require(path.join(LIB, 'engine', 'events'));
const paths = require(path.join(LIB, 'engine', 'paths'));
const SECOND_TOKEN = 'example-hub-token-not-real-0002';
const SETUP_SCOPE = `setup:${SLUG}#7`;
const tokenNow = (w) => JSON.parse(readText(paths.tokenFile(w.dir, HOST, SLUG)));

// A client whose issue read fails with the hub's credential fault while `state.failing`, and reads the issue otherwise;
// `state.calls` counts every call. The fault names the expiry of the token the file holds when it is thrown.
function refusingGithub(w, state) {
  return {
    ...w.github,
    issue: (slug, number) => {
      state.calls += 1;
      if (state.failing) {
        throw new NoCredentialError(null, { text: `GitHub refused the token for ${SLUG}`, agent: 'ok', failedExpiresAt: tokenNow(w).expiresAt });
      }
      return w.github.issue(slug, number);
    },
  };
}

test('a credential fault is one waiting event with reason setup, cause credential and the agent\'s word; the keychain path carries no agent', async (t) => {
  const hub = world(t, { hub: true });
  const state = { calls: 0, failing: true };
  const r = await go(hub, { ctx: { github: refusingGithub(hub, state) } });
  assert.deepStrictEqual([r.end, r.reason, r.cause, r.taken], ['waiting', 'setup', 'credential', false], JSON.stringify(r));
  const waits = hub.events().filter((e) => e.kind === 'waiting');
  assert.strictEqual(waits.length, 1);
  assert.deepStrictEqual([waits[0].reason, waits[0].cause, waits[0].agent], ['setup', 'credential', 'ok']);
  assert.ok(shapes.validateEvent(waits[0]).ok);

  const kc = world(t);
  const gone = new NoCredentialError('the keychain has no item', { noItem: true });
  const k = await go(kc, { ctx: { github: { ...kc.github, issue: () => { throw gone; } } } });
  assert.deepStrictEqual([k.end, k.reason, k.cause], ['waiting', 'setup', 'credential']);
  const ev = kc.events().filter((e) => e.kind === 'waiting');
  assert.strictEqual(ev.length, 1);
  assert.strictEqual(ev[0].cause, 'credential');
  assert.ok(!('agent' in ev[0]), JSON.stringify(ev[0]));
  assert.ok(!('failedExpiresAt' in events.readWaiting(kc.dir)[SETUP_SCOPE]));
});

test('AC7.1: an item that waited for a credential fault is not tried while the file holds the failed token (same expiresAt), and is tried on the next run once it holds another', async (t) => {
  const w = world(t, { hub: true });
  const state = { calls: 0, failing: true };
  const github = refusingGithub(w, state);
  await go(w, { ctx: { github } });
  assert.strictEqual(state.calls, 1);
  const before = w.events().length;
  w.lines.length = 0;
  const held = await go(w, { ctx: { github } });
  assert.deepStrictEqual([held.end, held.reason, held.cause, held.taken], ['waiting', 'setup', 'credential', false], JSON.stringify(held));
  assert.strictEqual(state.calls, 1, 'no read while the file holds the failed token');
  assert.strictEqual(w.events().length, before, 'no event while held');
  assert.ok(w.lines.some((l) => l.includes(`waiting (setup): GitHub refused the token for ${SLUG}`)), w.lines.join(' | '));
  const quiet = [];
  await go(w, { ctx: { github }, deps: { quietWaits: true, print: (l) => quiet.push(l) } });
  assert.deepStrictEqual(quiet, [], 'quietWaits prints nothing');

  w.tick(60 * 1000);
  w.writeToken({ token: SECOND_TOKEN, expiresAt: new Date(w.now + 60 * 60 * 1000).toISOString() });
  state.failing = false;
  w.queue.push(edit());
  await go(w, { ctx: { github } });
  assert.strictEqual(state.calls, 2, 'tried once the file holds another token');
});

test('AC19.1, AC19.2, AC19.3: the failed expiry survives a restart; a second token with the same expiresAt is not tried', async (t) => {
  const w = world(t, { hub: true });
  const state = { calls: 0, failing: true };
  const github = refusingGithub(w, state);
  const failed = tokenNow(w).expiresAt;
  await go(w, { ctx: { github } });
  const raw = readText(path.join(w.dir, 'waiting.json'));
  assert.ok(!raw.includes(HUB_TOKEN), 'the token is never written to waiting.json');
  const entry = JSON.parse(raw)[SETUP_SCOPE];
  assert.strictEqual(entry.failedExpiresAt, failed);
  assert.ok(!('token' in entry) && !('failedExpiresAt' in entry.event), JSON.stringify(entry));

  // a fresh runItem (a new process's state) reads the expiry from disk
  await go(w, { ctx: { github } });
  assert.strictEqual(state.calls, 1, 'unchanged file: not tried');
  w.writeToken({ token: SECOND_TOKEN });
  await go(w, { ctx: { github } });
  assert.strictEqual(state.calls, 1, 'another token with the same expiresAt: not tried');
  w.writeToken({ expiresAt: new Date(Date.parse(failed) + 30 * 60 * 1000).toISOString() });
  state.failing = false;
  w.queue.push(edit());
  await go(w, { ctx: { github } });
  assert.strictEqual(state.calls, 2, 'another expiry: tried');
});

test('a wait that began with no token file keeps no failed expiry and is tried once a usable token is there', async (t) => {
  const w = world(t, { hub: true });
  fs.unlinkSync(paths.tokenFile(w.dir, HOST, SLUG));
  // the world's own client: with no file, its token pick throws the hub's NoCredentialError
  let calls = 0;
  const github = { ...w.github, issue: (slug, number) => { calls += 1; return w.github.issue(slug, number); } };
  const r = await go(w, { ctx: { github } });
  assert.deepStrictEqual([r.end, r.reason, r.cause], ['waiting', 'setup', 'credential'], JSON.stringify(r));
  assert.ok(!('failedExpiresAt' in events.readWaiting(w.dir)[SETUP_SCOPE]));
  assert.deepStrictEqual([calls, w.reads], [1, []]);
  const before = w.events().length;
  await go(w, { ctx: { github } });
  assert.strictEqual(calls, 1, 'still no file: held, no read');
  assert.strictEqual(w.events().length, before, 'still no file: no event');
  w.writeToken();
  w.queue.push(edit());
  await go(w, { ctx: { github } });
  assert.ok(w.reads.includes('issue 7'), w.reads.join(' | '));
});

test('R32: a credential fault while a setup wait with no cause is open writes its own credential event and keeps its failed expiry', async (t) => {
  const w = world(t, { hub: true });
  const pushWait = { kind: 'waiting', repo: SLUG, item: 7, station: 'build', step: 'commit', reason: 'setup', text: `the branch could not be pushed.${PUSH_REFUSED_SUFFIX}` };
  assert.strictEqual(events.startWait({ dir: w.dir, scope: SETUP_SCOPE, event: pushWait, now: () => new Date(w.now), account: 'primary' }).written, true);
  const state = { calls: 0, failing: true };
  const github = refusingGithub(w, state);
  await go(w, { ctx: { github } });
  const waits = w.events().filter((e) => e.kind === 'waiting');
  assert.deepStrictEqual(waits.map((e) => e.cause), [undefined, 'credential']);
  assert.strictEqual(events.readWaiting(w.dir)[SETUP_SCOPE].failedExpiresAt, tokenNow(w).expiresAt);
  await go(w, { ctx: { github } });
  assert.strictEqual(state.calls, 1, 'credentialHold holds');
});

test('a held credential wait whose event a kill kept from the log has it appended once, and is marked appended', async (t) => {
  const w = world(t, { hub: true });
  const now = () => new Date(w.now);
  const event = events.completeEvent({ event: { kind: 'waiting', repo: SLUG, item: 7, reason: 'setup', cause: 'credential', agent: 'ok', text: `GitHub refused the token for ${SLUG}` }, now, account: 'primary' });
  // as a kill after startWait's first write leaves it: recorded, not appended
  fs.writeFileSync(path.join(w.dir, 'waiting.json'), JSON.stringify({ [SETUP_SCOPE]: { since: event.at, event, appended: false, failedExpiresAt: tokenNow(w).expiresAt } }));
  const state = { calls: 0, failing: true };
  const r = await go(w, { ctx: { github: refusingGithub(w, state) }, deps: { quietWaits: true } });
  assert.deepStrictEqual([r.end, r.cause, state.calls], ['waiting', 'credential', 0], JSON.stringify(r));
  const waits = w.events().filter((e) => e.kind === 'waiting');
  assert.deepStrictEqual(waits.map((e) => e.key), [event.key]);
  assert.strictEqual(events.readWaiting(w.dir)[SETUP_SCOPE].appended, true);
  assert.ok(w.lines.some((l) => l.includes('waiting (setup): ')), 'the repaired event is said even with quietWaits');
  await go(w, { ctx: { github: refusingGithub(w, state) } });
  assert.strictEqual(w.events().filter((e) => e.kind === 'waiting').length, 1);
});

test('a token that runs out before Review launches no reviewer: the token is picked before the started move', async (t) => {
  const w = world(t, { hub: true });
  w.queue.push(edit());
  w.testQueue.push({ act: () => w.expireToken() });
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason, r.cause], ['waiting', 'setup', 'credential'], JSON.stringify(r));
  assert.strictEqual(w.reviewLaunches.length, 0, 'no reviewer started');
  assert.deepStrictEqual(w.events().filter((e) => e.kind === 'started' && e.station === 'review'), []);
  assert.strictEqual(w.cp().worker, null);
});

test('a keychain credential wait is not held: the next run tries the step again', async (t) => {
  const w = world(t);
  let calls = 0;
  const gone = new NoCredentialError('the keychain has no item', { noItem: true });
  const github = { ...w.github, issue: () => { calls += 1; throw gone; } };
  await go(w, { ctx: { github } });
  await go(w, { ctx: { github } });
  assert.strictEqual(calls, 2);
});

test('a hub item with an open setup wait of no cause is not held: it is tried', async (t) => {
  const w = world(t, { hub: true });
  fs.unlinkSync(paths.tokenFile(w.dir, HOST, SLUG));
  const pushWait = { kind: 'waiting', repo: SLUG, item: 7, station: 'build', step: 'commit', reason: 'setup', text: `the branch could not be pushed.${PUSH_REFUSED_SUFFIX}` };
  events.startWait({ dir: w.dir, scope: SETUP_SCOPE, event: pushWait, now: () => new Date(w.now), account: 'primary' });
  let calls = 0;
  const github = { ...w.github, issue: (slug, number) => { calls += 1; return w.github.issue(slug, number); } };
  await go(w, { ctx: { github } });
  assert.strictEqual(calls, 1);
});

test('a wait that began with no token file takes the first token\'s failed expiry with no second event, and then holds on it', async (t) => {
  const w = world(t, { hub: true });
  fs.unlinkSync(paths.tokenFile(w.dir, HOST, SLUG));
  await go(w);
  assert.ok(!('failedExpiresAt' in events.readWaiting(w.dir)[SETUP_SCOPE]));
  w.writeToken();
  const y = tokenNow(w).expiresAt;
  const state = { calls: 0, failing: true };
  const github = refusingGithub(w, state);
  await go(w, { ctx: { github } });
  assert.strictEqual(state.calls, 1);
  assert.strictEqual(w.events().filter((e) => e.kind === 'waiting').length, 1, 'the same wait: no second event');
  assert.strictEqual(events.readWaiting(w.dir)[SETUP_SCOPE].failedExpiresAt, y);
  await go(w, { ctx: { github } });
  assert.strictEqual(state.calls, 1, 'held on Y');
});

test('startWait writes record keys beside the event, never in it, and an open wait of the same reason takes new record keys without a second event', (t) => {
  const w = world(t);
  const now = () => new Date(w.now);
  const event = { kind: 'waiting', repo: SLUG, item: 7, reason: 'setup', cause: 'credential', text: 'refused' };
  assert.strictEqual(events.startWait({ dir: w.dir, scope: SETUP_SCOPE, event, now, account: 'primary', record: { failedExpiresAt: 'A' } }).written, true);
  let entry = events.readWaiting(w.dir)[SETUP_SCOPE];
  assert.deepStrictEqual([entry.failedExpiresAt, 'failedExpiresAt' in entry.event, entry.appended], ['A', false, true]);
  assert.strictEqual(events.startWait({ dir: w.dir, scope: SETUP_SCOPE, event, now, account: 'primary', record: { failedExpiresAt: 'B' } }).written, false);
  entry = events.readWaiting(w.dir)[SETUP_SCOPE];
  assert.strictEqual(entry.failedExpiresAt, 'B');
  assert.strictEqual(w.events().filter((e) => e.kind === 'waiting').length, 1);
  // the same reason with another cause is another wait
  const { cause, ...plain } = event;
  assert.strictEqual(cause, 'credential');
  assert.strictEqual(events.startWait({ dir: w.dir, scope: SETUP_SCOPE, event: plain, now, account: 'primary' }).written, true);
  assert.ok(!('failedExpiresAt' in events.readWaiting(w.dir)[SETUP_SCOPE]));
});

test('a held credential wait prints the line\'s form of its text: the engine folder\'s real path, never <engine folder>', async (t) => {
  const w = world(t, { hub: true });
  const file = path.join(w.dir, 'github-tokens', 'note.json');
  const github = { ...w.github, issue: () => { throw new NoCredentialError(null, { text: `GitHub refused the token in ${file}`, agent: 'ok', failedExpiresAt: tokenNow(w).expiresAt }); } };
  await go(w, { ctx: { github } });
  assert.ok(w.events().find((e) => e.kind === 'waiting').text.includes(path.join('<engine folder>', 'github-tokens', 'note.json')), 'the event hides the folder');
  w.lines.length = 0;
  const held = await go(w, { ctx: { github } });
  assert.strictEqual(held.cause, 'credential', JSON.stringify(held));
  assertPrintedSetupLine(w, `GitHub refused the token in ${file}`, file);
  assert.ok(!w.lines.some((l) => l.includes('<engine folder>')), w.lines.join(' | '));
});

test('a same wait whose event a kill kept from the log is said when it is appended, also with quietWaits', async (t) => {
  const w = world(t);
  w.files.delete('.claude-tweaks/project-card.yml');
  const first = await go(w);
  assert.deepStrictEqual([first.end, first.reason], ['waiting', 'setup'], JSON.stringify(first));
  // as a kill after startWait's first write leaves it: recorded, not appended, the event not in the log
  const waits = events.readWaiting(w.dir);
  const [scope] = Object.keys(waits);
  waits[scope].appended = false;
  fs.writeFileSync(path.join(w.dir, 'waiting.json'), JSON.stringify(waits));
  fs.writeFileSync(path.join(w.dir, 'events.jsonl'), readText(path.join(w.dir, 'events.jsonl')).split('\n').filter((l) => l && !l.includes(waits[scope].event.key)).map((l) => `${l}\n`).join(''));
  w.lines.length = 0;
  await go(w, { deps: { quietWaits: true } });
  assert.strictEqual(w.events().filter((e) => e.kind === 'waiting').length, 1, 'appended once');
  assert.ok(w.lines.some((l) => l.includes('waiting (setup): ')), w.lines.join(' | '));
});

// ---- the base comparison after a failed Test (#6572) ----

const CARD_FILE = '.claude-tweaks/project-card.yml';
const failedOut = (output) => ({ result: { outcome: 'failed', output } });
const waitingEvents = (w) => w.events().filter((e) => e.kind === 'waiting');

test('AC1: a red base counts no trip', async (t) => {
  const w = world(t);
  w.queue.push(edit('v1'));
  w.testQueue.push(failedOut('not ok 1 - x\n'));
  w.baseQueue.push(failedOut('not ok 1 - x\n✖ y\n'));
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['waiting', 'setup']);
  assert.ok(!kinds(w).includes('sent-back'), seq(w).join('\n'));
  const cp = w.cp();
  assert.deepStrictEqual([cp.roundTrips, cp.visit, cp.last.station, cp.last.step], [0, 1, 'build', 'commit']);
  assert.strictEqual(cp.baseRed.base, cp.base);
  assert.strictEqual(cp.engine, null);
  const waits = waitingEvents(w).filter((e) => e.station === 'test' && e.step === 'affected');
  assert.strictEqual(waits.length, 1);
  assert.ok(waits[0].text.includes(cp.base.slice(0, 7)) && waits[0].text.includes('not ok 1 - x; ✖ y'), waits[0].text);
  assert.strictEqual(w.baseRuns.length, 1);
  // the base ran for this item: its output file and the cache are named, scrubbed in the event and real in the printed line (#6572 review)
  assert.ok(fs.existsSync(path.join(w.itemDir, 'base-test.out')));
  assert.ok(r.text.includes(path.join('<engine folder>', 'items', 'widgets-7', 'base-test.out')), r.text);
  assert.ok(r.text.includes(path.join('<engine folder>', 'base-tests.json')), r.text);
  assert.ok(!waits[0].text.includes(w.dir), waits[0].text);
  const printed = w.lines.find((l) => l.includes('waiting (setup)'));
  // the real path, not the label (s.say's own 300 cut can end inside a long temporary directory, so the start of it is what is checked)
  assert.ok(printed.includes(w.dir.slice(0, 30)) && !printed.includes('<engine folder>'), printed);
  // putting the copy back after a routine base run is not a recovery, and is not said as one
  assert.ok(!w.lines.some((l) => l.includes('the working copy was')), w.lines.join(' | '));
});

test('the red-base wait with this repo\'s real baseline command keeps the setup-not-item clause and all three failing lines in the event', async (t) => {
  const w = world(t);
  const realCommand = 'npm test -- --full --exclude-from tests/loopback-suites.txt --exclude-from tests/sandbox-refused-suites.txt';
  assert.ok(readText(path.join(__dirname, '..', '..', '..', '.claude-tweaks', 'project-card.yml')).includes(`baseline: ${realCommand}`), 'the literal is the repo card\'s own');
  const f = w.files.get(CARD_FILE);
  f.text = f.text.replace(/^(\s*)affected: npm test.*$/m, `$1affected: npm test\n$1baseline: ${realCommand}`);
  const lines = [
    'not ok 3 - a base run fails the same way here as it did on the item, in a long named test of its own',
    '✖ the second failing test has a long name too, so a long command never leaves it room (12ms)',
    'not ok 9 - a third failing line, as long as the others, of the same suite',
  ];
  w.queue.push(edit('v1'));
  w.testQueue.push(failedOut('not ok 1 - x\n'));
  w.baseQueue.push(failedOut(`ok 2\n${lines.join('\n')}\nnot ok 10 - a fourth\n`));
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['waiting', 'setup']);
  const wait = waitingEvents(w).find((e) => e.station === 'test' && e.step === 'affected');
  assert.ok(wait.text.includes(w.cp().base.slice(0, 7)), wait.text);
  assert.ok(wait.text.includes("so the failure is the setup's, not the item's; no trip was counted"), wait.text);
  for (const line of lines) assert.ok(wait.text.includes(line), `${line}\n${wait.text}`);
  assert.ok(!wait.text.includes('a fourth') && wait.text.includes('base-test.out'), wait.text);
  assert.strictEqual(w.cp().baseRed.command, realCommand);
  const printed = w.lines.find((l) => l.includes('waiting (setup)'));
  // the printed line's 300 cut takes the failing lines, which come last; the event above holds them all
  assert.ok(printed.includes("so the failure is the setup's, not the item's"), printed);
});

const threeLines = ['a', 'b', 'c'].map((k) => `not ok ${k} - ${k.repeat(150)}`.slice(0, 160));
// The printed line is the unscrubbed-folder text cut to 300 (s.say; the sandbox's temporary directory is long, so where the cut lands
// in the paths varies). The expected line is built in the order the product owes: the sentence, the paths, then the failing lines, so
// a failing-lines-first order cannot equal it whatever the folder length. When the head (the sentence and the paths) fits whole in
// the 300, each path is also checked to be present and to come before the first failing line.
function assertPathsBeforeFailing(w, sentence, pathsPart, shownPaths) {
  const failing = ` · failing: ${threeLines.join('; ')}`;
  const scrub = pathScrubber(w.dir, { engineFolder: false });
  const printed = w.lines.filter((l) => l.includes('waiting (setup)')).pop();
  assert.strictEqual(printed, cut(scrub(`#7 waiting (setup): ${sentence}${pathsPart}${failing}`), 300), printed);
  if (scrub(`#7 waiting (setup): ${sentence}${pathsPart}`).length + ' · failing:'.length <= 300) {
    const failingAt = printed.indexOf('failing:');
    assert.ok(failingAt !== -1, printed);
    for (const p of shownPaths) assert.ok(printed.indexOf(p) !== -1 && printed.indexOf(p) < failingAt, `${p} in ${printed}`);
  }
}
const redBaseSentence = (w) => `the base ${w.cp().baseRed.base.slice(0, 7)} fails on this machine too, so the failure is the setup's, not the item's; no trip was counted`;

test('a red-base wait with three 160-character failing lines prints the output file and cache paths before them (the 300 cut takes failing-line tails)', async (t) => {
  const w = world(t);
  w.queue.push(edit('v1'));
  w.testQueue.push(failedOut('not ok 1 - x\n'));
  w.baseQueue.push(failedOut(`${threeLines.join('\n')}\n`));
  const r = await go(w);
  const out = path.join(w.itemDir, 'base-test.out');
  const cache = path.join(w.dir, 'base-tests.json');
  assertPathsBeforeFailing(w, redBaseSentence(w), ` · the base's output: ${out} · its verdict is kept in ${cache}; remove that entry to test the base again`, [out, cache]);
  const outShown = path.join('<engine folder>', 'items', 'widgets-7', 'base-test.out');
  const cacheShown = path.join('<engine folder>', 'base-tests.json');
  assert.ok(r.text.includes(outShown) && r.text.includes(cacheShown), r.text);
  assert.ok(r.text.indexOf(outShown) < r.text.indexOf('failing:') && r.text.indexOf(cacheShown) < r.text.indexOf('failing:'), r.text);
  for (const l of threeLines) assert.ok(r.text.includes(l), r.text);
});

test('a red-base wait read from the cache prints the cache path before the failing lines and names no output file', async (t) => {
  const w = world(t);
  w.queue.push(edit('v1'));
  w.testQueue.push(failedOut('not ok 1 - x\n'));
  w.baseQueue.push(failedOut(`${threeLines.join('\n')}\n`));
  await go(w);
  w.testQueue.push(failedOut('not ok 1 - x\n'));
  const again = await go(w); // the same repo, base, command and version: the verdict comes from the cache
  assert.strictEqual(w.baseRuns.length, 1, 'the second wait came from the cache');
  const cache = path.join(w.dir, 'base-tests.json');
  assertPathsBeforeFailing(w, redBaseSentence(w), ` · this verdict came from ${cache}; remove that entry to test the base again`, [cache]);
  const cacheShown = path.join('<engine folder>', 'base-tests.json');
  assert.ok(again.text.includes(cacheShown) && !again.text.includes('base-test.out'), again.text);
  assert.ok(again.text.indexOf(cacheShown) < again.text.indexOf('failing:'), again.text);
  for (const l of threeLines) assert.ok(again.text.includes(l), again.text);
});

test('a stop asked at the Test step with no red base starts no test command and ends through interruptedEnd', async (t) => {
  const w = world(t);
  w.queue.push(edit('v1'));
  const ctl = new AbortController();
  const r = await go(w, { signal: ctl.signal, deps: { beforeStep: (s, cp) => { if (checkpoint.phaseOf(cp) === 'test') ctl.abort('engine-restart'); return null; } } });
  assert.deepStrictEqual([r.end, r.reason], ['interrupted', 'engine-restart']);
  assert.strictEqual(w.testRuns.length, 0);
  assert.strictEqual(w.baseRuns.length, 0);
  // interruptedEnd writes no event and puts no engine on the checkpoint; the move after a started run would do both
  assert.ok(!kinds(w).includes('interrupted'), seq(w).join('\n'));
  assert.strictEqual(w.cp().engine, null, JSON.stringify(w.cp().engine));
});

test('AC2: a green base trips back as today', async (t) => {
  const w = world(t);
  w.queue.push(edit('v1'), edit('v2'));
  w.testQueue.push(failedOut('FAILING OUTPUT LINE\n'));
  await go(w);
  assert.strictEqual(w.baseRuns.length, 1);
  assert.deepStrictEqual(seq(w).filter((e) => e.startsWith('sent-back')), ['sent-back:test.affected#1:tests-failed']);
  assert.strictEqual(w.cp().roundTrips, 1);
  assert.strictEqual(w.cp().baseRed, undefined);
  assert.strictEqual(JSON.parse(readText(path.join(w.itemDir, 'material.json')))['failing-output'], 'FAILING OUTPUT LINE\n');
});

test('AC3: the base runs tests.baseline when the card has it, else tests.affected', async (t) => {
  for (const baseline of [true, false]) {
    const w = world(t);
    if (baseline) {
      const f = w.files.get(CARD_FILE);
      f.text = f.text.replace(/^(\s*)affected: npm test.*$/m, '$1affected: npm test\n$1baseline: npm run base');
      assert.ok(f.text.includes('baseline: npm run base'));
    }
    w.queue.push(edit('v1'), edit('v2'));
    w.testQueue.push(failedOut('not ok 1\n'));
    await go(w);
    assert.strictEqual(w.baseRuns[0].command, baseline ? 'npm run base' : 'npm test');
    assert.strictEqual(w.testRuns[0].command, 'npm test');
  }
});

test('AC4: the working copy is back at the item\'s commit after a green, a red, a throwing and a setup-fault base run', async (t) => {
  const cases = {
    green: () => {},
    red: (w) => w.baseQueue.push(failedOut('not ok 1\n')),
    'setup fault': (w) => w.baseQueue.push({ result: { outcome: 'failed', reason: 'launch-error', detail: 'sandbox-exec exit 71' } }),
    throwing: (w) => {
      const real = w.exec;
      w.exec = (file, args, o) => (file === 'git' && args.includes('--detach') ? { code: 128, signal: null, stdout: '', stderr: 'fatal: boom', error: 'exited with 128' } : real(file, args, o));
    },
  };
  for (const [name, arrange] of Object.entries(cases)) {
    const w = world(t);
    w.queue.push(edit('v1'), edit('v2'));
    w.testQueue.push(failedOut('not ok 1\n'));
    arrange(w);
    const r = await go(w);
    const cp = w.cp();
    assert.strictEqual(w.sh(w.workDir, 'rev-parse', 'HEAD'), cp.commit, name);
    assert.strictEqual(w.sh(w.workDir, 'symbolic-ref', 'HEAD'), `refs/heads/${cp.branch}`, name);
    assert.strictEqual(w.sh(w.workDir, 'write-tree'), w.sh(w.workDir, 'rev-parse', `${cp.commit}^{tree}`), name);
    if (name === 'throwing') {
      assert.deepStrictEqual([r.end, r.reason], ['waiting', 'setup']);
      assert.strictEqual(cp.roundTrips, 0);
      assert.strictEqual(w.baseRuns.length, 0);
    }
    if (name === 'setup fault') assert.deepStrictEqual([r.end, r.reason, cp.roundTrips], ['waiting', 'setup', 0]);
  }
});

test('AC5: a second failure on the same base starts no base run', async (t) => {
  const w = world(t);
  w.queue.push(edit('v1'));
  w.testQueue.push(failedOut('not ok 1\n'));
  w.baseQueue.push(failedOut('not ok 1\n'));
  await go(w);
  w.testQueue.push(failedOut('not ok 1\n'));
  const again = await go(w);
  assert.strictEqual(w.baseRuns.length, 1);
  assert.deepStrictEqual([again.end, again.reason], ['waiting', 'setup']);
  assert.ok(!kinds(w).includes('sent-back'), seq(w).join('\n'));
  assert.strictEqual(w.cp().roundTrips, 0);
  // a verdict read from the cache names the cache, never an output file this run did not write
  assert.ok(again.text.includes(path.join('<engine folder>', 'base-tests.json')) && !again.text.includes('base-test.out'), again.text);
  assert.ok(!again.text.includes(w.dir), again.text);
  const line = w.lines.filter((l) => l.includes('waiting (setup)')).pop();
  assert.ok(line.includes(w.dir.slice(0, 30)) && !line.includes('<engine folder>') && !line.includes('base-test.out'), line);
  if (!line.endsWith('...')) assert.ok(line.includes(path.join(w.dir, 'base-tests.json')), line);
});

test('a base run that is a setup fault waits on setup and counts no trip', async (t) => {
  const w = world(t);
  w.queue.push(edit('v1'));
  w.testQueue.push(failedOut('not ok 1\n'));
  w.baseQueue.push({ result: { outcome: 'failed', reason: 'launch-error', detail: 'sandbox-exec exit 71' } });
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['waiting', 'setup']);
  assert.ok(waitingEvents(w).some((e) => e.text.includes('sandbox-exec exit 71')), JSON.stringify(waitingEvents(w)));
  assert.ok(!kinds(w).includes('sent-back'));
  assert.deepStrictEqual([w.cp().roundTrips, w.cp().engine, w.cp().baseRed], [0, null, undefined]);
});

// The comparison itself, called right after a passed Test: nothing after it (a trip's Build) has put the copy back yet.
async function compareAfterPass(t, arrange) {
  const w = world(t);
  w.queue.push(edit('v1'));
  assert.strictEqual((await go(w)).end, 'reviewed');
  const cp = w.cp();
  arrange(w);
  const s = makeState({ ctx: w.ctx(), deps: w.deps(), signal: undefined });
  const tree = workspace.headTree({ exec: w.exec, github: w.github, workDir: w.workDir });
  const admitted = checkpoint.readAdmit(s.itemDir);
  const testCtx = { exec: s.exec, github: s.github, workDir: s.workDir, dir: s.dir, itemDir: s.itemDir, outDir: s.outDir, proc: s.proc, projectCard: admitted.projectCard };
  const run = () => baseTest.compareWithBase(s, cp, { tree, command: 'npm test', version: 'v', testCtx, runTestCommand: w.testRunner });
  return { w, cp, tree, run };
}
const assertBack = (w, cp, name) => {
  assert.strictEqual(w.sh(w.workDir, 'rev-parse', 'HEAD'), cp.commit, name);
  assert.strictEqual(w.sh(w.workDir, 'symbolic-ref', 'HEAD'), `refs/heads/${cp.branch}`, name);
  assert.strictEqual(w.sh(w.workDir, 'write-tree'), w.sh(w.workDir, 'rev-parse', `${cp.commit}^{tree}`), name);
};

test('AC4 (direct): the copy is on the item\'s branch, commit and tree right after the comparison, after every kind of base run', async (t) => {
  const cases = {
    green: () => {},
    red: (w) => w.baseQueue.push(failedOut('not ok 1\n')),
    'setup fault': (w) => w.baseQueue.push({ result: { outcome: 'failed', reason: 'launch-error', detail: 'x' } }),
    interrupted: (w) => w.baseQueue.push({ result: { outcome: 'interrupted', reason: 'silence' } }),
  };
  for (const [name, arrange] of Object.entries(cases)) {
    const { w, cp, run } = await compareAfterPass(t, arrange);
    const c = await run();
    assert.strictEqual(c.ran, true, name);
    assert.strictEqual(w.baseRuns.length, 1, name);
    assertBack(w, cp, name);
    assert.ok(!w.lines.some((l) => l.includes('the working copy was')), `${name}: ${w.lines.join(' | ')}`);
  }
  const { w, cp, run } = await compareAfterPass(t, (x) => {
    const real = x.exec;
    x.exec = (file, args, o) => (file === 'git' && args.includes('--detach') ? { code: 128, signal: null, stdout: '', stderr: 'fatal: boom', error: 'exited with 128' } : real(file, args, o));
  });
  await assert.rejects(run(), /boom/);
  assertBack(w, cp, 'throwing');
});

test('a failed restore after a failed base run is said and never replaces the error that stopped the run', async (t) => {
  const { w, run } = await compareAfterPass(t, (x) => {
    const real = x.exec;
    x.exec = (file, args, o) => {
      if (file === 'git' && args.includes('--detach')) return { code: 128, signal: null, stdout: '', stderr: 'fatal: boom', error: 'exited with 128' };
      if (file === 'git' && args.includes('read-tree')) return { code: 128, signal: null, stdout: '', stderr: 'fatal: restore broke', error: 'exited with 128' };
      return real(file, args, o);
    };
  });
  await assert.rejects(run(), (err) => /boom/.test(err.message) && !/restore broke/.test(err.message));
  assert.ok(w.lines.some((l) => l.includes('could not be put back') && l.includes('restore broke')), w.lines.join(' | '));
});

test('the base run is interrupted: its silence is counted like the item run\'s, no trip, nothing recorded', async (t) => {
  const w = world(t);
  w.queue.push(edit('v1'));
  const quiet = { result: { outcome: 'interrupted', reason: 'silence' } };
  w.testQueue.push(failedOut('not ok 1\n'), failedOut('not ok 1\n'));
  w.baseQueue.push(quiet, quiet);
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['faulted', 'silences']);
  assert.strictEqual(w.baseRuns.length, 2, 'an interrupted base run is not recorded, so the second failure runs the base again');
  assert.deepStrictEqual(seq(w).filter((e) => e.startsWith('interrupted')), ['interrupted:test.affected#1:silence', 'interrupted:test.affected#1:silence']);
  assert.ok(!kinds(w).includes('sent-back') && !kinds(w).includes('waiting'), seq(w).join('\n'));
  assert.deepStrictEqual([w.cp().roundTrips, w.cp().baseRed], [0, undefined]);
});

test('a stop during the base run is the item\'s interrupted move, not a setup wait', async (t) => {
  const w = world(t);
  w.queue.push(edit('v1'));
  const ctl = new AbortController();
  w.testQueue.push(failedOut('not ok 1\n'));
  w.baseQueue.push({ act: () => ctl.abort('engine-restart'), result: { outcome: 'failed', reason: 'launch-error', detail: 'killed with the engine' } });
  const r = await go(w, { signal: ctl.signal });
  assert.deepStrictEqual([r.end, r.reason], ['interrupted', 'engine-restart']);
  assert.ok(seq(w).includes('interrupted:test.affected#1:engine-restart'), seq(w).join('\n'));
  assert.ok(!kinds(w).includes('waiting') && !kinds(w).includes('sent-back'), seq(w).join('\n'));
  assert.strictEqual(w.cp().engine, null);
  assert.strictEqual(w.cp().roundTrips, 0);
});

test('a base run that moves HEAD is the tree-moved fault the item run\'s is, and counts no trip', async (t) => {
  const w = world(t);
  w.queue.push(edit('v1'));
  w.testQueue.push(failedOut('not ok 1\n'));
  w.baseQueue.push({ act: () => w.sh(w.workDir, 'commit', '--allow-empty', '-m', 'moved'), result: {} });
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['faulted', 'tree-moved']);
  assert.ok(!kinds(w).includes('sent-back') && !kinds(w).includes('waiting'), seq(w).join('\n'));
  assert.strictEqual(w.cp().roundTrips, 0);
  assertBack(w, w.cp(), 'tree moved');
});

// An engine folder of any realistic length: the printed line's suffix holds that path twice, and the text must keep its room
// (the sentence and the first failing line) however long the path is (#6572 review).
test('a wait whose suffix names two long engine folder paths keeps the sentence and the first failing line, in the event and the line', async (t) => {
  const wide = world(t); // only for its process, clock and card
  for (const folder of [40, 120, 170, 230, 330]) {
    const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'engine-room-')));
    t.after(() => fs.rmSync(base, { recursive: true, force: true }));
    const dir = path.join(base, 'e'.repeat(Math.max(1, folder - base.length - 1)));
    fs.mkdirSync(dir, { recursive: true });
    const lines = [];
    const s = makeState({ ctx: { ...wide.ctx(), dir }, deps: { print: (l) => lines.push(l) }, signal: undefined });
    const text = "the base abc1234 fails on this machine too, so the failure is the setup's, not the item's; no trip was counted";
    const suffix = ` · the base's output: ${baseTest.outFile(s.itemDir)} · its verdict is kept in ${baseTest.cacheFile(dir)}; remove that entry to test the base again · failing: not ok 1 - first; ✖ second`;
    const r = waitFor(s, 'setup', text, { where: { station: 'test', step: 'affected' }, suffix });
    assert.ok(r.text.includes('abc1234') && r.text.includes('not ok 1 - first'), `${folder}: ${r.text}`);
    assert.ok(!r.text.includes(dir) && r.text.includes(path.join('<engine folder>', 'base-tests.json')), `${folder}: ${r.text}`);
    // the printed line keeps the sentence; its 300 cut takes the failing lines, which come after the paths
    assert.ok(lines[0].includes('abc1234'), `${folder}: ${lines[0]}`);
    assert.ok(lines[0].length <= 300, `${folder}: ${lines[0].length}`);
  }
});

// ---- bringing the branch up to date after a red base (#6572) ----

// A commit on the default branch (the same four lines merge.test.js has): what a fix that landed on main looks like.
function trunkCommit(w, file = null, text = 'elsewhere\n') {
  if (file) { fs.mkdirSync(path.dirname(path.join(w.seed, file)), { recursive: true }); fs.writeFileSync(path.join(w.seed, file), text); w.sh(w.seed, 'add', '-A'); }
  w.sh(w.seed, 'commit', '--allow-empty', '-m', 'elsewhere');
  w.sh(w.seed, 'push', 'origin', 'trunk');
  return w.remoteBranch('trunk');
}
// A run that ends where Test has passed, before Review starts.
const afterTest = (s, cp) => (checkpoint.phaseOf(cp) === 'review' ? { end: 'tested', reason: null } : null);
const goTest = (w, extra = {}) => go(w, { ...extra, deps: { beforeStep: afterTest, ...(extra.deps || {}) } });
// The item at its red-base wait (AC1).
async function redBaseWait(t) {
  const w = world(t);
  w.queue.push(edit('v1'));
  w.testQueue.push(failedOut('not ok 1 - x\n'));
  w.baseQueue.push(failedOut('not ok 1 - x\n'));
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['waiting', 'setup']);
  assert.ok(w.cp().baseRed);
  return w;
}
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

// ---- a kill during and after the base comparison (#6572) ----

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
    resume: (w) => goTest(w),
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
