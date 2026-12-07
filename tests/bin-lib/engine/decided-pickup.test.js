'use strict';
// The pickup fields of a `decided` event (#6806): answer, answeredAt, behind and mainMoved. The validators, then every
// path that writes the event for an /answer comment, over the engine world (real git, fake GitHub).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const LIB = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib');
const { runItem } = require(path.join(LIB, 'engine', 'run-item'));
const shapes = require(path.join(LIB, 'engine', 'shapes'));
const checkpoint = require(path.join(LIB, 'engine', 'checkpoint'));
const answers = require(path.join(LIB, 'engine', 'answers'));
const { LABELS } = require(path.join(LIB, 'issues', 'record-vocabulary'));
const { world, runWith, cardText } = require('./engine-world');
const { asked, accepted, untilOf, answer, runOn, runOut, decideds } = require('./accept-fixture');

// ---- the validators ----

const DECIDED = { v: 1, key: 'k-1', at: '2026-12-07T21:20:00Z', repo: 'acme/widgets', item: 7, order: null, account: 'me', kind: 'decided', station: 'merge', step: 'facts', decision: 'merge', by: 'maintainer' };
const FOUR = { answer: 42, answeredAt: '2026-12-07T21:14:05Z', behind: 'acme/widgets#7', mainMoved: true };

test("AC11.1: validateEvent accepts a decided event with answer 42, answeredAt '2026-12-07T21:14:05Z', behind 'o/r#7' and mainMoved true", () => {
  const r = shapes.validateEvent({ ...DECIDED, ...FOUR, behind: 'o/r#7' });
  assert.deepStrictEqual(r.errors, []);
  assert.strictEqual(r.ok, true);
});

test("AC11.2: validateEvent rejects answer '42', answeredAt 'yesterday', behind 7 and mainMoved 'yes', one error each", () => {
  const one = (patch) => shapes.validateEvent({ ...DECIDED, ...FOUR, ...patch }).errors;
  assert.deepStrictEqual(one({ answer: '42' }), ['answer must be integer']);
  assert.deepStrictEqual(one({ answeredAt: 'yesterday' }), ['answeredAt must be an ISO 8601 time with a time zone']);
  assert.deepStrictEqual(one({ behind: 7 }), ['behind must be string']);
  assert.deepStrictEqual(one({ mainMoved: 'yes' }), ['mainMoved must be boolean']);
  assert.deepStrictEqual(one({ answeredAt: 7 }), ['answeredAt must be string']);
});

test('AC11.3: a decided event without the four fields validates exactly as before', () => {
  assert.deepStrictEqual(shapes.validateEvent(DECIDED), { ok: true, errors: [] });
  assert.strictEqual(shapes.validateEvent({ ...DECIDED, decision: 'nonsense' }).ok, true, 'decision stays free text here');
});

test('the checkpoint accepts a pickup and a take-out with answeredAt, and rejects a malformed pickup', () => {
  const base = { v: 1, item: 'acme/widgets#7', process: 'p', route: 'r', card: 'c', branch: 'item/7-1', commit: 'x', at: '2026-12-07T21:20:00Z', models: {}, pushed: false, last: { station: 'build', step: 'implement', try: 0 }, roundTrips: 0, restarts: {}, worker: null, pr: null };
  const errs = (patch) => checkpoint.checkpointErrors({ ...base, ...patch });
  assert.deepStrictEqual(errs({ pickup: { answer: 5, answeredAt: '2026-12-07T21:14:05Z' } }), []);
  assert.deepStrictEqual(errs({ pickup: null }), []);
  assert.strictEqual(errs({ pickup: { answer: '5' } }).length, 1);
  assert.strictEqual(errs({ pickup: { answer: 5, answeredAt: 3 } }).length, 1);
  const takeOut = { step: 'pushing', branch: 'revert/7-1', commit: 'abc', answer: 5 };
  assert.deepStrictEqual(errs({ takeOut: { ...takeOut, answeredAt: '2026-12-07T21:14:05Z' } }), []);
  assert.strictEqual(errs({ takeOut: { ...takeOut, answeredAt: 3 } }).length, 1);
});

test('AC9.2: a comment whose createdAt is null gives answer and no answeredAt', () => {
  assert.deepStrictEqual(answers.pickupOf({ id: 5, createdAt: null }), { answer: 5 });
  assert.deepStrictEqual(answers.pickupOf({ id: 5 }), { answer: 5 });
  assert.deepStrictEqual(answers.pickupOf({ id: 5, createdAt: '2026-12-07T21:14:05Z' }), { answer: 5, answeredAt: '2026-12-07T21:14:05Z' });
});

// ---- a held item (Merge's facts step, a guarded file), over the engine world ----

const GH_CAP = 2000;
const GUARDED = '.github/workflows/test.yml';
const RUN = 4411;
const JOB = 9001;
const WHEN = '2026-12-16T10:00:00Z';
const afterTest = (s, cp) => (checkpoint.phaseOf(cp) === 'review' ? { end: 'tested', reason: null } : null);
async function go(w, extra = {}) {
  const r = await runWith(w, runItem, { ...extra, deps: { beforeStep: afterTest, ...(extra.deps || {}) } });
  assert.strictEqual(w.overCap, false, 'the run looped');
  return r;
}
const edit = (file = 'src/a.js', text = 'the change') => ({
  act: ({ workDir }) => { fs.mkdirSync(path.dirname(path.join(workDir, file)), { recursive: true }); fs.appendFileSync(path.join(workDir, file), `// ${text}\n`); },
  card: cardText('done'),
});
const kinds = (w, kind) => w.events().filter((e) => e.kind === kind);
const comment = (w, body, createdAt = WHEN) => { const id = ++w.commentIds; w.comments.push({ number: 7, id, login: 'boss', type: 'User', body, createdAt }); return id; };
function trunkCommit(w, file = null, text = 'elsewhere\n') {
  if (file) { fs.mkdirSync(path.dirname(path.join(w.seed, file)), { recursive: true }); fs.writeFileSync(path.join(w.seed, file), text); w.sh(w.seed, 'add', '-A'); }
  w.sh(w.seed, 'commit', '--allow-empty', '-m', 'elsewhere');
  w.sh(w.seed, 'push', 'origin', 'trunk');
}
async function heldGuarded(t) {
  const w = world(t, { ghCap: GH_CAP, autoCi: false, granted: false, untilMerge: false });
  w.queue.push(edit(GUARDED));
  assert.strictEqual((await go(w)).end, 'tested');
  fs.writeFileSync(path.join(w.itemDir, 'checkpoint.json'), JSON.stringify({ ...w.cp(), reviewed: true, last: { station: 'review', step: 'read', try: 1 }, ends: [] }));
  fs.writeFileSync(path.join(w.itemDir, 'findings.json'), JSON.stringify({ v: 1, readings: { instruction: { yes: false, why: 'none' }, sensitive: { yes: false, why: 'none' }, asked: 'The diff changes only what the issue asks.' }, findings: [] }));
  const issue = w.issues.get(7);
  issue.labels = [...issue.labels, LABELS.AUTO_MERGE];
  w.events_.push({ id: 1, event: 'labeled', label: { name: LABELS.AUTO_MERGE }, actor: { login: 'boss', type: 'User' }, created_at: '2026-12-16T09:00:00Z' });
  w.permissions.boss = 'admin';
  assert.strictEqual((await go(w)).reason, 'ci');
  w.runs.push({ id: RUN, event: 'pull_request', status: 'completed', conclusion: 'success', headSha: w.cp().commit, workflow: 'test.yml' });
  w.jobs.set(RUN, [{ id: JOB, name: 'test', status: 'completed', conclusion: 'success' }]);
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['held', 'guarded-file']);
  return w;
}

test('AC9.1: carry\'s stop, change and merge write answer equal to the comment id and answeredAt equal to its createdAt', async (t) => {
  const stopW = await heldGuarded(t);
  const stop = comment(stopW, '/answer stop');
  await go(stopW);
  const changeW = await heldGuarded(t);
  changeW.queue.push(edit('src/a.js', 'redone'));
  const change = comment(changeW, '/answer change redo it');
  await go(changeW);
  const mergeW = await heldGuarded(t);
  assert.ok(!changeW.cp().pickup, 'the decided move clears pickup');
  const merge = comment(mergeW, '/answer merge');
  await go(mergeW);
  for (const [w, id, decision] of [[stopW, stop, 'stop'], [changeW, change, 'change'], [mergeW, merge, 'merge']]) {
    const [e] = kinds(w, 'decided');
    assert.deepStrictEqual([e.decision, e.answer, e.answeredAt], [decision, id, WHEN]);
  }
});

test('AC9.3 (handAction): a hand action writes neither answer nor answeredAt', async (t) => {
  const w = await heldGuarded(t);
  // the pull request is closed by an admin, not by the engine: taken as stop
  w.pulls.get(50).state = 'closed';
  w.prEvents.set(50, [{ id: 2, event: 'closed', actor: { login: 'boss', type: 'User' }, created_at: '2026-12-17T09:00:00Z' }]);
  await go(w);
  const decided = kinds(w, 'decided');
  assert.deepStrictEqual(decided.map((e) => e.decision), ['stop']);
  assert.deepStrictEqual(['answer' in decided[0], 'answeredAt' in decided[0]], [false, false]);
});

test('AC10.1: a merge answer after bringUpToDate, on the update path and on the conflict path, writes mainMoved true', async (t) => {
  const update = await heldGuarded(t);
  trunkCommit(update);
  comment(update, '/answer merge');
  await go(update);
  assert.deepStrictEqual(kinds(update, 'decided').map((e) => [e.decision, e.mainMoved]), [['merge', true]]);
  const conflict = await heldGuarded(t);
  trunkCommit(conflict, GUARDED, 'name: other\n');
  comment(conflict, '/answer merge');
  conflict.queue.push(edit('src/a.js', 'redone'));
  await go(conflict);
  assert.deepStrictEqual(kinds(conflict, 'decided').map((e) => [e.decision, e.mainMoved]), [['merge', true]]);
});

test('AC10.2: a merge answer with main not moved writes no mainMoved', async (t) => {
  const w = await heldGuarded(t);
  comment(w, '/answer merge');
  await go(w);
  const [e] = kinds(w, 'decided');
  assert.deepStrictEqual([e.decision, 'mainMoved' in e], ['merge', false]);
});

test('AC8.1: a change carried with no deps.behind writes no behind', async (t) => {
  const w = await heldGuarded(t);
  w.queue.push(edit('src/a.js', 'redone'));
  comment(w, '/answer change redo it');
  await go(w);
  assert.strictEqual('behind' in kinds(w, 'decided')[0], false);
});

test("a change answer carried out during another item's turn records that item as behind on the decided event once the item is back at Build", async (t) => {
  const w = await heldGuarded(t);
  w.queue.push(edit('src/a.js', 'redone'));
  comment(w, '/answer change redo it');
  await go(w, { deps: { behind: 'acme/widgets#7' } });
  assert.strictEqual(kinds(w, 'decided')[0].behind, 'acme/widgets#7');
});

test('behind is recorded only when the item is left at a step that needs a worker, never when it is held or at a step that runs none', () => {
  const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'pickup-'));
  const cp = (patch) => ({ last: { station: 'build', step: 'implement', try: 0 }, ends: [], ...patch });
  const at = (c, deps) => { fs.writeFileSync(path.join(dir, 'checkpoint.json'), JSON.stringify(c)); return answers.behindOf({ itemDir: dir, deps }); };
  const orig = checkpoint.readCheckpoint;
  checkpoint.readCheckpoint = () => JSON.parse(fs.readFileSync(path.join(dir, 'checkpoint.json'), 'utf8'));
  try {
    assert.deepStrictEqual(at(cp(), { behind: 'o/r#1' }), { behind: 'o/r#1' });
    assert.deepStrictEqual(at(cp(), {}), {});
    assert.deepStrictEqual(at(cp({ held: { reason: 'gap', text: 't' } }), { behind: 'o/r#1' }), {});
    assert.deepStrictEqual(at(cp({ last: { station: 'merge', step: 'facts', try: 1 } }), { behind: 'o/r#1' }), {});
  } finally { checkpoint.readCheckpoint = orig; fs.rmSync(dir, { recursive: true, force: true }); }
});

test('AC9.1 (after a kill): with a checkpoint that has question set, no hold and the pickup key, finishDecided writes a decided event carrying answer and answeredAt', async (t) => {
  const w = await heldGuarded(t);
  const id = comment(w, '/answer change redo it');
  w.queue.push(edit('src/a.js', 'redone'));
  let dead = false;
  // the clock is read first by the decided move: a throw there is a kill after the trip back, before the event
  const now = () => {
    const cp = w.cp();
    if (!dead && cp.question && !cp.held && cp.last.step === 'implement' && cp.last.try === 0 && kinds(w, 'decided').length === 0) { dead = true; throw new Error('killed here'); }
    return new Date(w.now);
  };
  await go(w, { ctx: { now } });
  assert.ok(dead, 'killed between the trip back and the decided event');
  assert.deepStrictEqual(w.cp().pickup, { answer: id, answeredAt: WHEN });
  assert.strictEqual((await go(w)).end, 'tested');
  const [e] = kinds(w, 'decided');
  assert.deepStrictEqual([e.decision, e.answer, e.answeredAt], ['change', id, WHEN]);
  assert.strictEqual('pickup' in w.cp() && w.cp().pickup !== null, false, 'the decided move clears pickup');
});

// ---- Accept and take-out ----

test('AC9.1 (accept side): waitingPass\'s accept and change and cutRevert\'s take-out carry answer and answeredAt, take-out through takeOut.answeredAt copied to the event', async (t) => {
  const acc = await asked(t);
  const accId = answer(acc.w, '/answer accept', { createdAt: WHEN }).id;
  await runOut(acc.w);
  const chg = await asked(t);
  chg.w.queue.push(edit('src/a.js', 'redone'));
  const chgId = answer(chg.w, '/answer change redo it', { createdAt: WHEN }).id;
  await runOn(chg.w);
  const out = await asked(t);
  const outId = answer(out.w, '/answer take-out it broke', { createdAt: WHEN }).id;
  await runOut(out.w);
  for (const [w, id, decision] of [[acc.w, accId, 'accept'], [chg.w, chgId, 'change'], [out.w, outId, 'take-out']]) {
    const [e] = decideds(w);
    assert.deepStrictEqual([e.decision, e.answer, e.answeredAt], [decision, id, WHEN]);
  }
});

test('carryChange of Accept with deps.behind set writes behind on the decided event', async (t) => {
  const { w } = await asked(t);
  w.queue.push(edit('src/a.js', 'redone'));
  answer(w, '/answer change redo it', { createdAt: WHEN });
  await runOn(w, { deps: { behind: 'acme/widgets#7' } });
  assert.strictEqual(decideds(w)[0].behind, 'acme/widgets#7');
});

test('AC9.3 (carryVerdict): carryVerdict with byLabel true carries neither field', async (t) => {
  const { w } = await asked(t);
  w.issues.get(7).labels = [...w.issues.get(7).labels, LABELS.ACCEPT_APPROVED];
  w.events_.push({ id: ++w.eventIds, event: 'labeled', label: { name: LABELS.ACCEPT_APPROVED }, actor: { login: 'boss', type: 'User' }, created_at: '2099-01-01T00:00:00Z' });
  await runOut(w);
  const [e] = decideds(w);
  assert.deepStrictEqual([e.decision, 'answer' in e, 'answeredAt' in e], ['accept', false, false]);
});

test('an answer carried out in the accept window carries its pickup: a change and a take-out write answer and answeredAt', async (t) => {
  const stamp = (w) => new Date(untilOf(w) - 60000).toISOString();
  const chg = await accepted(t);
  const chgAt = stamp(chg.w);
  const chgId = answer(chg.w, '/answer change handle the empty list too', { createdAt: chgAt }).id;
  assert.strictEqual((await runOn(chg.w)).end, 'at-build');
  const out = await accepted(t);
  const outAt = stamp(out.w);
  const outId = answer(out.w, '/answer take-out it broke', { createdAt: outAt }).id;
  await runOut(out.w);
  for (const [w, id, at, decision] of [[chg.w, chgId, chgAt, 'change'], [out.w, outId, outAt, 'take-out']]) {
    const e = decideds(w).find((x) => x.decision === decision);
    assert.ok(e, `a decided ${decision} event`);
    assert.deepStrictEqual([e.answer, e.answeredAt], [id, at], decision);
  }
});
