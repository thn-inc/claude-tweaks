'use strict';
// The plan station's visit in the step machine (#7021): a medium item at schedule · workspace goes to the planner, a read-only
// worker whose valid reply is written as plan.json before the move that records it. Built on engine-world.js: real git, the
// engine's GitHub module over an in-memory gh, a fake worker whose result line carries the planner's reply.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const LIB = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib');
const shapes = require(path.join(LIB, 'engine', 'shapes'));
const checkpointMod = require(path.join(LIB, 'engine', 'checkpoint'));
const { modelsFor } = require(path.join(LIB, 'engine', 'admit'));
const { tokensFor } = shapes;
const { keyFileEntry } = require(path.join(LIB, 'engine', 'visit-size'));
const planMod = require(path.join(LIB, 'engine', 'plan'));
const giveBackMod = require(path.join(LIB, 'engine', 'give-back'));
const { world } = require('./engine-world');
const { go, seq, secondEngine } = require('./run-item-harness');

const proc = shapes.loadProcess();
const BODY = 'A medium thing.\n\n## Acceptance Criteria\n\n- one\n- two\n- three\n- four\n\n### Key Files\n\n- `src/a.js`\n';
const aTask = (n, over = {}) => ({ n, title: `task ${n}`, files: ['src/a.js'], doneWhen: [n], tests: [], after: [], needs: [], ...over });
const aPlan = (count = 4) => ({ v: 1, tasks: Array.from({ length: count }, (_, i) => aTask(i + 1)) });
const RESULT = { type: 'result', subtype: 'success', is_error: false };
const atWorkspace = (s, cp) => (cp.last.station === 'schedule' && cp.last.step === 'workspace' ? { end: 'at-workspace', reason: null } : null);
const planEvents = (w) => w.events().filter((e) => e.station === 'plan');
const writeEvents = (w) => planEvents(w).filter((e) => e.step === 'write');
const planFile = (w) => path.join(w.itemDir, 'plan.json');

// A medium item at schedule · workspace: admitted as the world admits, then its checkpoint takes the medium route and its
// models, and admit.json a body with four done-when lines. The fake worker's result line carries `reply` when a queued
// behaviour names one.
async function mediumAt(t, { keyFiles = ['src/a.js'], patch = {}, wider = false } = {}) {
  const w = world(t);
  const r = await go(w, { deps: { beforeStep: atWorkspace } });
  assert.strictEqual(r.end, 'at-workspace');
  const admit = checkpointMod.readAdmit(w.itemDir);
  checkpointMod.writeAdmit(w.itemDir, { ...admit, issue: { ...admit.issue, body: BODY }, keyFiles, ...(wider ? { wider: true } : {}) });
  const cp = checkpointMod.readCheckpoint(w.itemDir);
  checkpointMod.writeCheckpoint(w.itemDir, checkpointMod.bump(cp, { route: 'medium', models: modelsFor(proc, {}, 'medium'), ...patch }), new Date(w.now));
  // the plan check's release: one protected name, no scored files (the door's pathReason reads it)
  const baseDeps = w.deps;
  w.deps = (extra = {}) => baseDeps({ release: RELEASE, ...extra, beforeStep: stopAtTask(extra.beforeStep) });
  const base = w.launch;
  w.launch = async (o) => {
    const b = w.queue[0] || {};
    const out = await base(o);
    if (b.reply !== undefined) fs.appendFileSync(out.outputFile, `${JSON.stringify({ ...RESULT, result: b.reply })}\n`);
    return out;
  };
  return w;
}
const reply = (plan = aPlan()) => ({ reply: JSON.stringify(plan) });
// A plan that passes the check leaves the item at plan · check, whose next phase is One task a visit's (#7023): every run here
// stops as the task phase is reached, after a test's own beforeStep
const stopAtTask = (own) => (s, cp) => (own && own(s, cp)) || (checkpointMod.phaseOf(cp) === 'task' ? { end: 'at-task', reason: null } : null);
// The run ended as the task phase was reached (stopAtTask's end)
const endedAtTask = (r) => {
  assert.deepStrictEqual([r.end, r.reason], ['at-task', null]);
};
// A run stopped as the plan check is reached: the planner's own record, before the check gives the item back
const atCheck = { deps: { beforeStep: (s, cp) => (checkpointMod.phaseOf(cp) === 'plan-check' ? { end: 'at-check', reason: null } : null) } };
const RELEASE = { protectedNames: ['.github/workflows'], stamps: { ok: false } };

test('AC3: a valid 4-task reply is written as plan.json, the checkpoint records it, one started and one finished event at plan · write', async (t) => {
  const w = await mediumAt(t);
  w.queue.push(reply());
  const r = await go(w);
  endedAtTask(r);
  const written = JSON.parse(fs.readFileSync(planFile(w), 'utf8'));
  assert.deepStrictEqual(shapes.validatePlan(written, { doneWhenCount: 4, planLimit: proc.limits.medium.plan }), { ok: true, errors: [] });
  const cp = w.cp();
  assert.deepStrictEqual(cp.last, { station: 'plan', step: 'check', try: 1 }, 'the plan passed the check');
  assert.strictEqual(cp.planState, 'written');
  assert.match(cp.planInput, /^[0-9a-f]{64}$/);
  assert.ok(cp.planSize.tokens > 0);
  assert.strictEqual(cp.worker, null);
  assert.strictEqual(cp.engine, null);
  const at = writeEvents(w);
  assert.deepStrictEqual(at.map((e) => `${e.kind}:${e.step}#${e.try}`), ['started:write#1', 'finished:write#1']);
  for (const e of at) assert.deepStrictEqual(shapes.validateEvent(e), { ok: true, errors: [] }, JSON.stringify(e));
  assert.strictEqual(at[1].outcome, 'passed');
  assert.strictEqual(at[1].tasks, 4);
  assert.ok(at[1].worker && at[1].worker.tokens, 'the worker block rides on the finished event');
});

test('AC4: the planner is launched with Read, Grep and Glob and no test command', async (t) => {
  const w = await mediumAt(t);
  w.queue.push(reply());
  await go(w);
  assert.strictEqual(w.launches.length, 1);
  assert.strictEqual(w.launches[0].name, 'plan-7-1');
  assert.deepStrictEqual(w.launches[0].opts.step.tools, ['Read', 'Grep', 'Glob']);
  assert.strictEqual(w.launches[0].opts.testCommand, null);
  assert.ok(w.launches[0].input.includes('## Done-when lines\n1. one\n2. two\n3. three\n4. four'), w.launches[0].input);
});

const longTitle = 'x'.repeat(150);
const longTitled = () => { const p = aPlan(); p.tasks[0] = aTask(1, { title: longTitle }); return p; };

test('AC4.1 AC4.3: a refused plan reply\'s reasons reach the second plan try; the first try has none', async (t) => {
  const w = await mediumAt(t);
  const bad = aPlan();
  bad.tasks[0] = aTask(1, { title: longTitle, doneWhen: [9] });
  w.queue.push(reply(bad), reply());
  endedAtTask(await go(w));
  assert.deepStrictEqual(w.launches.map((l) => l.name.split('-')[0]), ['plan', 'plan']);
  assert.ok(!w.launches[0].input.includes('## Why your last reply was refused'));
  const second = w.launches[1].input;
  assert.ok(second.includes('## Why your last reply was refused'), second);
  assert.ok(second.includes('tasks[0].title must be'), second);
  assert.ok(second.includes('tasks[0].doneWhen'), second);
  // AC5.1: the passed plan leaves no refused key
  const material = checkpointMod.readMaterial(w.itemDir);
  assert.ok(material !== null && !('refused' in material), JSON.stringify(material));
});

test('a silent try after a refused one leaves the refused reasons in material.json', async (t) => {
  const w = await mediumAt(t);
  const bad = aPlan();
  bad.tasks[0] = aTask(1, { doneWhen: [9] });
  w.queue.push(reply(bad), { outcome: 'interrupted', reason: 'silence' }, reply());
  await go(w);
  assert.strictEqual(w.launches.length, 2);
  assert.ok(w.launches[1].input.includes('## Why your last reply was refused'), w.launches[1].input.slice(-300));
  assert.deepStrictEqual(w.cp().ends.map((e) => e.reason), [null, 'silence']);
  const material = checkpointMod.readMaterial(w.itemDir);
  assert.strictEqual(material && material.refused, 'tasks[0].doneWhen[0] must be an integer from 1 to 4', JSON.stringify(material));
});

test('AC1.1 run: a reply whose only fault is a long title is written on the first try, the full title kept', async (t) => {
  const w = await mediumAt(t);
  w.queue.push(reply(longTitled()));
  endedAtTask(await go(w));
  assert.strictEqual(w.launches.length, 1);
  const task = JSON.parse(fs.readFileSync(planFile(w), 'utf8')).tasks[0];
  assert.ok(task.title.length <= 120, task.title.length);
  assert.strictEqual(task.titleFull, longTitle);
  assert.ok(task.title.endsWith('…'), task.title);
});

test('AC5: an invalid reply uses a try and the second try writes the plan; two invalid replies hold the item with no-valid-card at plan', async (t) => {
  const w = await mediumAt(t);
  w.queue.push({ reply: 'not json' }, reply());
  const r = await go(w);
  endedAtTask(r);
  assert.strictEqual(w.launches.length, 2);
  assert.ok(fs.existsSync(planFile(w)));
  assert.deepStrictEqual(w.cp().last, { station: 'plan', step: 'check', try: 1 });
  assert.deepStrictEqual(writeEvents(w).map((e) => `${e.kind}#${e.try}${e.outcome ? `=${e.outcome}` : ''}`), ['started#1', 'finished#1=ended', 'started#2', 'finished#2=passed']);

  const w2 = await mediumAt(t);
  w2.queue.push({ reply: 'not json' }, { reply: '```json\n{}\n```' });
  const r2 = await go(w2);
  assert.strictEqual(r2.end, 'held');
  assert.strictEqual(w2.launches.length, 2);
  const held = w2.events().find((e) => e.kind === 'held');
  assert.deepStrictEqual([held.reason, held.station, held.step], ['no-valid-card', 'plan', 'write']);
  assert.deepStrictEqual(shapes.validateEvent(held), { ok: true, errors: [] });
  assert.ok(!fs.existsSync(planFile(w2)));
  assert.strictEqual(w2.cp().planState, undefined);
});

test('AC6: a ceiling ends the visit at once: one launch, no plan.json, planState ceiling', async (t) => {
  const w = await mediumAt(t);
  w.queue.push({ outcome: 'ceiling', reason: 'turns' });
  const r = await go(w, atCheck);
  assert.strictEqual(r.end, 'at-check');
  assert.strictEqual(w.launches.length, 1);
  assert.ok(!fs.existsSync(planFile(w)));
  const cp = w.cp();
  assert.strictEqual(cp.planState, 'ceiling');
  assert.deepStrictEqual(cp.last, { station: 'plan', step: 'write', try: 1 });
  const finished = planEvents(w).find((e) => e.kind === 'finished');
  assert.strictEqual(finished.outcome, 'ceiling');
  assert.strictEqual(finished.tasks, undefined);
  assert.deepStrictEqual(shapes.validateEvent(finished), { ok: true, errors: [] });
});

// An issue body padded past what any visit may send, so the visit stays too large with its large key file listed (#7195)
const padIssue = (w) => {
  const admit = checkpointMod.readAdmit(w.itemDir);
  checkpointMod.writeAdmit(w.itemDir, { ...admit, issue: { ...admit.issue, body: `${admit.issue.body}\n\n## Notes\n${'y'.repeat(300000)}` } });
};

test('AC7: a visit too large to send starts no worker and writes no event: planState too-large, planSize naming the large part', async (t) => {
  const w = await mediumAt(t, { keyFiles: ['src/a.js', 'src/big.js'] });
  fs.writeFileSync(path.join(w.workDir, 'src', 'big.js'), 'x'.repeat(300000));
  padIssue(w);
  const before = w.events().length;
  w.lines.length = 0;
  const r = await go(w, atCheck);
  assert.strictEqual(r.end, 'at-check');
  assert.strictEqual(w.launches.length, 0);
  assert.strictEqual(w.events().length, before, 'no event of any kind');
  const cp = w.cp();
  assert.strictEqual(cp.planState, 'too-large');
  assert.deepStrictEqual(cp.last, { station: 'plan', step: 'write', try: 0 });
  assert.match(cp.planInput, /^[0-9a-f]{64}$/);
  assert.ok(cp.planSize.tokens > cp.planSize.may);
  assert.ok(cp.planSize.parts.some((p) => p.kind === 'issue' && p.tokens > cp.planSize.may), JSON.stringify(cp.planSize.parts));
  const bigPart = cp.planSize.parts.find((p) => p.name === 'src/big.js');
  assert.ok(bigPart, JSON.stringify(cp.planSize.parts));
  const bigText = fs.readFileSync(path.join(w.workDir, 'src', 'big.js'), 'utf8');
  assert.strictEqual(bigPart.tokens, tokensFor(('\n\n#### src/big.js\n'.length + keyFileEntry({ limits: proc.limits.medium, path: 'src/big.js', text: bigText }).body.length), proc.fit.charsPerToken));
  assert.ok(w.lines.some((l) => l.includes('plan · write') && l.includes('too large to send')), w.lines.join(' | '));
});

test('a convention over its limit is a setup wait at plan · write, no try and no launch', async (t) => {
  const w = await mediumAt(t);
  const admit = checkpointMod.readAdmit(w.itemDir);
  checkpointMod.writeAdmit(w.itemDir, { ...admit, conventions: [{ read: 'docs/x.md', text: 'c'.repeat(proc.stations.plan[0].material.convention + 1) }] });
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['waiting', 'setup']);
  assert.strictEqual(w.launches.length, 0);
  const waiting = w.events().find((e) => e.kind === 'waiting');
  assert.deepStrictEqual([waiting.station, waiting.step], ['plan', 'write']);
  assert.match(waiting.text, /convention is \d+ characters; the limit is \d+/);
  assert.deepStrictEqual(w.cp().last, { station: 'schedule', step: 'workspace', try: 1 });
});

test('any other throw while the visit is built is a fault line, not a setup wait', async (t) => {
  const w = await mediumAt(t);
  t.mock.method(planMod, 'planVisit', () => { throw new TypeError('a bug in the input'); });
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['faulted', 'error']);
  assert.ok(r.text.includes('a bug in the input'), r.text);
  assert.strictEqual(w.launches.length, 0);
  assert.ok(!w.events().some((e) => e.kind === 'waiting'));
  assert.deepStrictEqual(w.cp().last, { station: 'schedule', step: 'workspace', try: 1 });
});

test('a missing admit.json at the plan station is a damaged checkpoint, and changes nothing', async (t) => {
  const w = await mediumAt(t);
  fs.rmSync(path.join(w.itemDir, 'admit.json'));
  const before = w.events().length;
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['faulted', 'checkpoint-damaged']);
  assert.ok(r.text.includes('admit.json is missing'), r.text);
  assert.strictEqual(w.launches.length, 0);
  assert.strictEqual(w.events().length, before);
  assert.deepStrictEqual(w.cp().last, { station: 'schedule', step: 'workspace', try: 1 });
});

for (const state of ['ceiling', 'too-large']) {
  test(`AC10: a checkpoint at plan · write with planState ${state} starts no worker when run again`, async (t) => {
    const w = await mediumAt(t, { patch: { last: { station: 'plan', step: 'write', try: state === 'ceiling' ? 1 : 0 }, planState: state } });
    const r = await go(w, atCheck);
    assert.strictEqual(r.end, 'at-check');
    assert.strictEqual(w.launches.length, 0);
    assert.strictEqual(planEvents(w).length, 0);
    assert.strictEqual(w.cp().planState, state);
  });
}

test('AC11: planState written with a plan.json that is not a valid plan, or none, is a damaged checkpoint and changes nothing', async (t) => {
  const written = { last: { station: 'plan', step: 'write', try: 1 }, planState: 'written' };
  const w = await mediumAt(t, { patch: written });
  fs.writeFileSync(planFile(w), JSON.stringify({ v: 2 }));
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['faulted', 'checkpoint-damaged']);
  assert.strictEqual(w.cp().planState, 'written');
  assert.strictEqual(w.launches.length, 0);

  const w2 = await mediumAt(t, { patch: written });
  const r2 = await go(w2);
  assert.deepStrictEqual([r2.end, r2.reason], ['faulted', 'checkpoint-damaged']);
  assert.ok(r2.text.includes('plan.json is missing'), r2.text);
  assert.strictEqual(w2.cp().planState, 'written');
});

test('a written planState with admit.json removed is a damaged checkpoint, and changes nothing', async (t) => {
  const w = await mediumAt(t, { patch: { last: { station: 'plan', step: 'write', try: 1 }, planState: 'written' } });
  planMod.writePlan(w.itemDir, aPlan());
  fs.rmSync(path.join(w.itemDir, 'admit.json'));
  const before = w.events().length;
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['faulted', 'checkpoint-damaged']);
  assert.ok(r.text.includes('admit.json is missing'), r.text);
  assert.strictEqual(w.events().length, before);
  assert.strictEqual(w.cp().planState, 'written');
  assert.strictEqual(w.launches.length, 0);
});

test('AC11: planState written with a valid plan.json reaches the unknown-step fault', async (t) => {
  const w = await mediumAt(t, { patch: { last: { station: 'plan', step: 'write', try: 1 }, planState: 'written' } });
  planMod.writePlan(w.itemDir, aPlan());
  endedAtTask(await go(w));
});

test('a plan that passes the check leaves no plan end and no plan restart count for the task phase', async (t) => {
  const restarts = { 'plan.write': 1, 'plan.split': 1, silences: 1, 'build.implement': 1 };
  const ends = [{ outcome: 'ended', reason: 'invalid', card: 'invalid' }];
  const w = await mediumAt(t, { patch: { last: { station: 'plan', step: 'write', try: 2 }, planState: 'written', ends, restarts } });
  planMod.writePlan(w.itemDir, aPlan());
  endedAtTask(await go(w));
  const cp = w.cp();
  assert.deepStrictEqual(cp.last, { station: 'plan', step: 'check', try: 1 });
  assert.deepStrictEqual(cp.ends, []);
  assert.deepStrictEqual(cp.restarts, { 'build.implement': 1 });
});

test('AC12: the plan is written scrubbed: a home path reads ~, a withheld title reads as a text that cannot be shown', async (t) => {
  const w = await mediumAt(t);
  const plan = aPlan(2);
  // The home path rides in a need's words (300 characters), not a title (120): the engine's Test step runs this suite with
  // HOME under its temporary folder, long enough to push a title past validatePlan's limit and refuse the reply.
  plan.tasks[0].needs = [{ word: 'other', words: `edit ${path.join(os.homedir(), 'notes', 'x.md')}`, doneWhen: [1] }];
  plan.tasks[1].title = 'password="two words';
  plan.tasks[1].doneWhen = [2, 3, 4]; // every done-when line held, so the check passes the plan
  w.queue.push(reply(plan));
  await go(w);
  assert.strictEqual(w.launches.length, 1);
  assert.strictEqual(w.cp().planState, 'written');
  const written = JSON.parse(fs.readFileSync(planFile(w), 'utf8'));
  assert.strictEqual(written.tasks[0].needs[0].words, `edit ${path.join('~', 'notes', 'x.md')}`);
  assert.strictEqual(written.tasks[1].title, 'a text that cannot be shown');
});

test('a reply just under the plan limit whose scrub lengthens it is still read at the Plan check', async (t) => {
  const w = await mediumAt(t);
  const plan = aPlan(1);
  plan.tasks[0].doneWhen = [1, 2, 3, 4]; // every done-when line held, so the check passes the plan
  plan.tasks[0].title = 'password="two words';
  plan.tasks[0].tests = ['x'.repeat(proc.limits.medium.plan - JSON.stringify(plan).length - 3)];
  assert.strictEqual(JSON.stringify(plan).length, proc.limits.medium.plan - 1);
  w.queue.push(reply(plan));
  const r = await go(w);
  assert.strictEqual(w.cp().planState, 'written');
  assert.ok(fs.readFileSync(planFile(w), 'utf8').length > proc.limits.medium.plan);
  endedAtTask(r);
});

test('AC14: an engine restart during the planner repeats the visit: one interrupted event at plan · write, no try used', async (t) => {
  const w = await mediumAt(t);
  await new Promise((resolve, reject) => {
    w.queue.push({ hang: true, onHang: () => resolve() });
    go(w).then(() => resolve(), reject); // never settles once the planner hangs: the engine is killed there
  });
  assert.strictEqual(w.cp().worker.step, 'plan.write');
  const endsBefore = w.cp().ends;
  secondEngine(w);
  w.queue.push(reply());
  const r = await go(w);
  endedAtTask(r);
  const interrupted = w.events().filter((e) => e.kind === 'interrupted');
  assert.strictEqual(interrupted.length, 1);
  assert.deepStrictEqual([interrupted[0].station, interrupted[0].step, interrupted[0].try, interrupted[0].reason], ['plan', 'write', 1, 'engine-restart']);
  assert.deepStrictEqual(writeEvents(w).map((e) => `${e.kind}#${e.try}`), ['started#1', 'interrupted#1', 'started#1', 'finished#1']);
  const cp = w.cp();
  assert.deepStrictEqual(endsBefore, []);
  assert.deepStrictEqual(cp.ends, []);
  assert.strictEqual(cp.restarts['plan.write'], undefined, 'the pass clears the step\'s restart count, as Build\'s does');
  assert.strictEqual(cp.planState, 'written');
  assert.strictEqual(w.launches.length, 2);
});

test('Review Focus 3: a plan.json on disk with planState unset (a kill before the move) repeats the visit and overwrites it', async (t) => {
  const w = await mediumAt(t);
  planMod.writePlan(w.itemDir, aPlan(1));
  w.queue.push(reply({ v: 1, tasks: [aTask(1), aTask(2), aTask(3, { doneWhen: [3, 4] })] }));
  endedAtTask(await go(w));
  assert.strictEqual(w.launches.length, 1);
  assert.strictEqual(JSON.parse(fs.readFileSync(planFile(w), 'utf8')).tasks.length, 3);
  assert.strictEqual(writeEvents(w).filter((e) => e.kind === 'finished').length, 1);
});

// The controller's ruling on a change answer at a Plan hold (#7021): the plan visit starts again with the note, never Build.
const NO_VALID_QUESTION = { id: 1, kind: 'no-valid-card', offers: ['change', 'stop'], where: { station: 'plan', step: 'write' } };

test('a change answer to the no-valid-card hold at plan · write starts the plan visit again with the note, and never reaches Build', async (t) => {
  const w = await mediumAt(t);
  w.queue.push({ reply: 'not json' }, { reply: 'not json' });
  assert.strictEqual((await go(w)).end, 'held');
  w.permissions.boss = 'admin';
  w.comments.push({ number: 7, id: 9000, login: 'boss', type: 'User', body: '/answer change plan the parser first' });
  // the held checkpoint holds the plan station's record (planInput and planSize ride on each started move; planState seeded)
  const held = w.cp();
  assert.ok(held.planInput && held.planSize);
  checkpointMod.writeCheckpoint(w.itemDir, checkpointMod.bump(held, { planState: 'ceiling' }), new Date(w.now));
  w.queue.push(reply());
  let restarted = null; // the checkpoint the restart move left, read before the next started move
  const r = await go(w, { deps: { beforeStep: (s, cp) => { if (!restarted && cp.last.step === 'write' && cp.last.try === 0) restarted = cp; return null; } } });
  endedAtTask(r);
  assert.ok(restarted, 'the loop passed the restart move');
  for (const k of ['planState', 'planInput', 'planSize']) assert.strictEqual(restarted[k], undefined, k);
  assert.deepStrictEqual(restarted.ends, []);
  assert.strictEqual(w.launches.length, 3);
  assert.deepStrictEqual(w.launches.map((l) => l.name), ['plan-7-1', 'plan-7-2', 'plan-7-3']);
  // the refused part is last, after the note: the hold's last refusal still rides into the visit the change answer starts
  assert.ok(w.launches[2].input.includes("\n\n## The maintainer's note\nplan the parser first\n\n## Why your last reply was refused\n"), w.launches[2].input);
  assert.ok(!w.launches[0].input.includes("## The maintainer's note"));
  assert.ok(!w.events().some((e) => e.station === 'build'), 'no event at Build');
  const sent = w.events().filter((e) => e.kind === 'sent-back');
  assert.deepStrictEqual(sent.map((e) => [e.station, e.step, e.to, e.reason]), [['plan', 'write', 'plan', 'change']]);
  const decided = w.events().filter((e) => e.kind === 'decided');
  assert.deepStrictEqual(decided.map((e) => [e.station, e.step, e.decision, e.by]), [['plan', 'write', 'change', 'maintainer']]);
  for (const e of [...sent, ...decided]) assert.deepStrictEqual(shapes.validateEvent(e), { ok: true, errors: [] }, JSON.stringify(e));
  assert.deepStrictEqual(planEvents(w).filter((e) => e.kind === 'started').map((e) => e.try), [1, 2, 1], 'the new visit starts at try 1');
  const cp = w.cp();
  assert.strictEqual(cp.planState, 'written');
  assert.deepStrictEqual(cp.last, { station: 'plan', step: 'check', try: 1 });
  assert.strictEqual(cp.held, null);
  assert.strictEqual(cp.question, null);
  assert.strictEqual(cp.roundTrips, 0);
  assert.strictEqual(checkpointMod.readMaterial(w.itemDir).note, 'plan the parser first');
});

test('a change at a Plan hold whose decided event a kill took writes it before the planner starts again', async (t) => {
  // the state the plan restart's move leaves: the hold cleared, the question kept until the decided move
  const w = await mediumAt(t, { patch: { last: { station: 'plan', step: 'write', try: 0 }, ends: [], held: null, question: NO_VALID_QUESTION, lastAnswer: 9000 } });
  w.queue.push(reply());
  const r = await go(w);
  endedAtTask(r);
  const decided = w.events().filter((e) => e.kind === 'decided');
  assert.deepStrictEqual(decided.map((e) => [e.station, e.step, e.decision]), [['plan', 'write', 'change']]);
  assert.strictEqual(w.cp().question, null);
  assert.strictEqual(w.launches.length, 1);
  assert.strictEqual(w.cp().planState, 'written');
});

test('a silent planner uses a try; two silences in a row rewind plan · write to its non-silent ends and stop the engine', async (t) => {
  const w = await mediumAt(t);
  w.queue.push({ outcome: 'interrupted', reason: 'silence' }, { outcome: 'interrupted', reason: 'silence' });
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason, r.stop], ['faulted', 'silences', true]);
  assert.strictEqual(w.launches.length, 2);
  const cp = w.cp();
  assert.deepStrictEqual(cp.ends, []);
  assert.deepStrictEqual(cp.last, { station: 'plan', step: 'write', try: 0 });
  assert.strictEqual(cp.restarts.silences, undefined);
  assert.ok(w.lines.some((l) => l.includes('plan · write')), w.lines.join(' | '));
});

test('Review Focus 5: a medium item whose process version changed resolves the medium route\'s models again', async (t) => {
  const w = await mediumAt(t, { patch: { last: { station: 'build', step: 'implement', try: 0 }, process: 'build-an-item@0' } });
  let calls = 0;
  const r = await go(w, { deps: { beforeStep: () => (++calls === 2 ? { end: 'gated', reason: null } : null) } });
  assert.strictEqual(r.end, 'gated');
  assert.strictEqual(w.launches.length, 0);
  const cp = w.cp();
  assert.strictEqual(cp.process, `${proc.process}@${proc.version}`);
  assert.deepStrictEqual(Object.keys(cp.models).sort(), ['read', 'split', 'task', 'write']);
});

// ---- the plan check (#7022) ----

const checkEvents = (w) => w.events().filter((e) => e.station === 'plan' && e.step === 'check');
const givenComments = (w) => w.comments.filter((c) => c.number === 7 && c.body.includes('engine-given-back'));
const noBuildTask = (w) => assert.ok(!w.events().some((e) => e.station === 'build' && e.step === 'task'), 'no build.task visit');
// a plan of `count` tasks over the four done-when lines (each line held by some task)
const spread = (count) => ({ v: 1, tasks: Array.from({ length: count }, (_, i) => aTask(i + 1, { doneWhen: [(i % 4) + 1] })) });
// a plan whose tasks hold done-when lines 1, 2 and 4: line 3 is held by no task
const gapPlan = () => ({ v: 1, tasks: [aTask(1), aTask(2), aTask(3, { doneWhen: [4] })] });
const withTask2 = (over) => { const p = aPlan(); p.tasks[1] = aTask(2, over); return p; };

// The runs AC12.1 and AC13.1 read: every verdict of the plan check, each in its own world. `fake` replaces the act.
const RUNS = [
  { name: 'passed', replies: [reply()] },
  { name: 'over-tasks', wider: true, replies: [reply(spread(proc.limits.medium.tasks + 1))] },
  { name: 'ceiling', wider: true, replies: [{ outcome: 'ceiling', reason: 'turns' }] },
  { name: 'replan then passed', replies: [reply(gapPlan()), reply()] },
  { name: 'replan with no try left', replies: [{ reply: 'not json' }, reply(gapPlan())] },
  { name: 'path', wider: true, replies: [reply(withTask2({ files: ['.github/workflows/ci.yml'] }))] },
  { name: 'need', wider: true, replies: [reply(withTask2({ needs: [{ word: 'network', words: 'to add the package yaml', doneWhen: [] }] }))] },
  // task 2's file is too large for a build visit (100000 tokens); the split visit lists it, fits, and its two tasks pass
  { name: 'split', big: true, replies: [reply(withTask2({ files: ['src/big.js'] })), reply({ v: 1, tasks: [aTask(2, { title: 'task 2a' }), aTask(3, { title: 'task 2b', doneWhen: [2] })] })] },
];
async function runOf(t, run) {
  const w = await mediumAt(t, { wider: run.wider === true });
  if (run.big) fs.writeFileSync(path.join(w.workDir, 'src', 'big.js'), 'x'.repeat(300000));
  w.queue.push(...run.replies);
  const r = await go(w);
  return { w, r };
}

test('AC1.1 run: a plan one task past limits.medium.tasks gives the item back as large at Plan, with one finished plan.check event and no build.task visit', async (t) => {
  const w = await mediumAt(t, { wider: true });
  w.queue.push(reply(spread(proc.limits.medium.tasks + 1)));
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.need], ['given-back', 'large']);
  const checks = checkEvents(w);
  assert.deepStrictEqual(checks.map((e) => `${e.kind}#${e.try}=${e.outcome}`), ['finished#1=given-back']);
  const given = w.events().filter((e) => e.kind === 'given-back');
  assert.deepStrictEqual(given.map((e) => [e.where, e.need]), [['plan', 'large']]);
  assert.strictEqual(givenComments(w).length, 1);
  assert.strictEqual(givenComments(w)[0].body.split('\n')[0], `The engine gives this item back: the plan needs more than ${proc.limits.medium.tasks} tasks.`);
  assert.strictEqual(w.launches.length, 1);
  noBuildTask(w);
});

test('AC2.2: a plan visit at the ceiling gives back as large with one plan launch in all', async (t) => {
  const w = await mediumAt(t, { wider: true });
  w.queue.push({ outcome: 'ceiling', reason: 'turns' });
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.need], ['given-back', 'large']);
  assert.strictEqual(w.launches.length, 1);
  assert.strictEqual(givenComments(w)[0].body.split('\n')[0], 'The engine gives this item back: the plan visit ended at the ceiling.');
  assert.deepStrictEqual(checkEvents(w).map((e) => e.outcome), ['given-back']);
  noBuildTask(w);
});

test('a plan visit too large to start gives the item back as large at Plan: giveBack once, no launch, no build.task visit', async (t) => {
  const w = await mediumAt(t, { wider: true, keyFiles: ['src/a.js', 'src/big.js'] });
  fs.writeFileSync(path.join(w.workDir, 'src', 'big.js'), 'x'.repeat(300000));
  padIssue(w);
  const act = t.mock.method(giveBackMod, 'giveBack', () => ({ end: 'given-back', need: 'large', text: 'fake' }));
  const r = await go(w);
  assert.strictEqual(r.end, 'given-back');
  assert.strictEqual(act.mock.callCount(), 1);
  const [, , args] = act.mock.calls[0].arguments;
  assert.deepStrictEqual([args.where, args.need, args.words, args.built], ['plan', 'large', 'the plan visit is too large to start', null]);
  assert.strictEqual(w.launches.length, 0);
  assert.deepStrictEqual(checkEvents(w).map((e) => `${e.kind}#${e.try}=${e.outcome}`), ['finished#1=given-back']);
  noBuildTask(w);
});

test('AC3.1 run: a replan sends the planner what is missing and the second plan passes the check', async (t) => {
  const w = await mediumAt(t);
  w.queue.push(reply(gapPlan()), reply());
  const r = await go(w);
  endedAtTask(r);
  assert.strictEqual(w.launches.length, 2);
  const second = w.launches[1].input;
  assert.ok(second.includes('## What the last plan missed'), second);
  assert.ok(second.includes('The last plan left done-when line 3 to no task.'), second);
  assert.ok(!w.launches[0].input.includes('## What the last plan missed'));
  assert.deepStrictEqual(checkEvents(w).map((e) => e.outcome), ['replan', 'passed']);
  assert.deepStrictEqual(planEvents(w).filter((e) => e.step === 'write').map((e) => `${e.kind}#${e.try}`), ['started#1', 'finished#1', 'started#2', 'finished#2']);
  const cp = w.cp();
  assert.deepStrictEqual(cp.last, { station: 'plan', step: 'check', try: 1 });
  assert.strictEqual(cp.planEnds, undefined);
  assert.deepStrictEqual(cp.ends, [], 'the plan that passed on try 2 leaves no plan end for the task phase');
  assert.strictEqual(checkpointMod.readMaterial(w.itemDir).missing, undefined, 'a passed plan drops what the last one missed');
});

test('AC11.1: a replan with the plan.write tries used holds the item no-valid-card at plan · write', async (t) => {
  const w = await mediumAt(t);
  w.queue.push({ reply: 'not json' }, reply(gapPlan()));
  const r = await go(w);
  assert.strictEqual(r.end, 'held');
  assert.strictEqual(w.launches.length, 2);
  const held = w.events().filter((e) => e.kind === 'held');
  assert.deepStrictEqual(held.map((e) => [e.reason, e.station, e.step]), [['no-valid-card', 'plan', 'write']]);
  assert.deepStrictEqual(checkEvents(w).map((e) => e.outcome), ['replan']);
  assert.deepStrictEqual(w.cp().ends, [{ outcome: 'ended', reason: null, card: 'invalid' }, { outcome: 'ended', reason: 'replan', card: 'invalid' }]);
  noBuildTask(w);
});

test('a replan after a split uses the plan visit\'s ends kept from before the split', async (t) => {
  // the split's own try 1 ended and its try 2 passed: its ends are the split's, never the plan visit's
  const splitEnds = [{ outcome: 'ended', reason: 'invalid', card: 'invalid' }];
  const afterSplit = (planEnds) => ({ last: { station: 'plan', step: 'split', try: 2 }, ends: splitEnds, planEnds, splits: 1, planState: 'written' });
  const w = await mediumAt(t, { patch: afterSplit([]) });
  planMod.writePlan(w.itemDir, gapPlan());
  w.queue.push(reply());
  const r = await go(w);
  endedAtTask(r);
  assert.strictEqual(w.launches.length, 1);
  // the replan is the plan visit's second try: only the replan end counts
  assert.deepStrictEqual(planEvents(w).filter((e) => e.kind === 'started').map((e) => `${e.step}#${e.try}`), ['write#2']);
  assert.deepStrictEqual(checkEvents(w).map((e) => e.outcome), ['replan', 'passed']);

  // one plan end kept from before the split, and the replan's: plan · write's two tries are used, and the item is held
  const w2 = await mediumAt(t, { patch: afterSplit([{ outcome: 'ended', reason: 'invalid', card: 'invalid' }]) });
  planMod.writePlan(w2.itemDir, gapPlan());
  const r2 = await go(w2);
  assert.strictEqual(r2.end, 'held');
  assert.strictEqual(w2.launches.length, 0);
  assert.deepStrictEqual(w2.events().filter((e) => e.kind === 'held').map((e) => [e.reason, e.station, e.step]), [['no-valid-card', 'plan', 'write']]);
});

test('AC8.1: a give-back at Plan calls giveBack once with where plan; the run ends with the act\'s result and no build.task visit starts', async (t) => {
  const w = await mediumAt(t);
  const fake = { end: 'given-back', need: 'large', text: 'given back at Plan: large (fake)' };
  const act = t.mock.method(giveBackMod, 'giveBack', () => fake);
  w.queue.push(reply(spread(proc.limits.medium.tasks + 1)));
  const r = await go(w);
  assert.strictEqual(act.mock.callCount(), 1);
  const [, , args] = act.mock.calls[0].arguments;
  assert.deepStrictEqual([args.where, args.need, args.words, args.built], ['plan', 'large', `the plan needs more than ${proc.limits.medium.tasks} tasks`, null]);
  assert.deepStrictEqual([r.end, r.need, r.text], [fake.end, fake.need, fake.text]);
  noBuildTask(w);
});

test('AC12.1 run: every event the plan check writes validates', async (t) => {
  for (const run of RUNS) {
    const { w } = await runOf(t, run);
    const at = planEvents(w);
    assert.ok(at.some((e) => e.step === 'check' || e.step === 'split'), run.name);
    for (const e of at) assert.deepStrictEqual(shapes.validateEvent(e), { ok: true, errors: [] }, `${run.name}: ${JSON.stringify(e)}`);
  }
});

test('AC13.1: no plan check posts a question; the only held event is no-valid-card', async (t) => {
  for (const run of RUNS) {
    const { w } = await runOf(t, run);
    assert.deepStrictEqual(w.events().filter((e) => e.kind === 'held' && e.reason !== 'no-valid-card'), [], run.name);
    const others = w.comments.filter((c) => c.number === 7 && !c.body.includes('engine-given-back') && !c.body.includes('<!-- agent-claim'));
    if (run.name !== 'replan with no try left') assert.deepStrictEqual(others.map((c) => c.body), [], `${run.name}: no question comment`);
  }
});

test('AC14.1: with the real act and a fake GitHub, a network need posts the drawn comment', async (t) => {
  const w = await mediumAt(t, { wider: true });
  w.queue.push(reply(withTask2({ needs: [{ word: 'network', words: 'to add the package yaml', doneWhen: [] }] })));
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.need], ['given-back', 'network']);
  const comments = givenComments(w);
  assert.strictEqual(comments.length, 1);
  const lines = comments[0].body.split('\n');
  assert.deepStrictEqual(lines.slice(0, 2), [
    'The engine gives this item back at Plan: the work needs something no engine worker may do.',
    "  Needs, in the planner's words and not checked: the network, to add the package yaml (task 2)",
  ]);
  assert.strictEqual(lines[lines.length - 1], '<!-- engine-given-back widgets#7 network -->');
  noBuildTask(w);
});

test('the give-back words come from plan-check.js givingBack, the one mapping the replay harness uses too', async (t) => {
  const w = await mediumAt(t, { wider: true });
  const mapping = t.mock.method(planCheckMod, 'givingBack');
  const act = t.mock.method(giveBackMod, 'giveBack', () => ({ end: 'given-back', need: 'network', text: 'fake' }));
  w.queue.push(reply(withTask2({ needs: [{ word: 'network', words: 'to add the package yaml', doneWhen: [] }] })));
  await go(w);
  assert.strictEqual(mapping.mock.callCount(), 1);
  assert.strictEqual(mapping.mock.calls[0].arguments[0].kind, 'give-back-need');
  const [, , args] = act.mock.calls[0].arguments;
  assert.deepStrictEqual({ need: args.need, words: args.words }, mapping.mock.calls[0].result);
});

// ---- the planner split (#7022) ----

const planCheckMod = require(path.join(LIB, 'engine', 'plan-check'));
const splitEvents = (w) => planEvents(w).filter((e) => e.step === 'split');
// task `n`s that do not fit a build visit until the plan holds `until` tasks (checkPlan reads only `fits`)
const tooBigUntil = (t, ns, until = 5) => t.mock.method(planCheckMod, 'sizeOfTaskFor', () => (task, plan) => ({ fits: !(ns.includes(task.n) && plan.tasks.length < until) }));
// a split reply of two smaller tasks in place of task 2 (done-when line 2 each), and one that leaves task 2 as it was
const twoOf2 = () => reply({ v: 1, tasks: [aTask(2, { title: 'task 2a' }), aTask(3, { title: 'task 2b', doneWhen: [2] })] });
const sameTask2 = () => reply({ v: 1, tasks: [aTask(2)] });
// every plan-station event a run wrote, and its given-back event, validate
const validatesAll = (w) => {
  for (const e of [...planEvents(w), ...w.events().filter((x) => x.kind === 'given-back')]) assert.deepStrictEqual(shapes.validateEvent(e), { ok: true, errors: [] }, JSON.stringify(e));
};
const stationLine = (e) => `${e.kind}:${e.step}#${e.try}${e.outcome && e.step !== 'write' ? `=${e.outcome}` : ''}`;

test('AC6.1 AC6.2 run: task 2 does not fit, one split of two smaller tasks, the plan is checked again and passes: splits 1, 5 tasks', async (t) => {
  tooBigUntil(t, [2]);
  const w = await mediumAt(t);
  w.queue.push(reply(), twoOf2());
  const r = await go(w);
  endedAtTask(r);
  assert.deepStrictEqual(planEvents(w).map(stationLine), [
    'started:write#1', 'finished:write#1',
    'finished:check#1=split',
    'started:split#1', 'finished:split#1=passed',
    'finished:check#1=passed',
  ]);
  for (const e of planEvents(w)) assert.deepStrictEqual(shapes.validateEvent(e), { ok: true, errors: [] }, JSON.stringify(e));
  assert.strictEqual(splitEvents(w)[1].tasks, 5);
  assert.deepStrictEqual(w.launches.map((l) => l.name.split('-')[0]), ['plan', 'split']);
  const cp = w.cp();
  assert.strictEqual(cp.splits, 1);
  assert.strictEqual(cp.splitting, undefined);
  assert.deepStrictEqual(cp.last, { station: 'plan', step: 'check', try: 1 });
  assert.deepStrictEqual(cp.ends, []);
  const written = JSON.parse(fs.readFileSync(planFile(w), 'utf8'));
  assert.deepStrictEqual(written.tasks.map((x) => x.title), ['task 1', 'task 2a', 'task 2b', 'task 3', 'task 4']);
  assert.deepStrictEqual(written.tasks.map((x) => x.n), [1, 2, 3, 4, 5]);
});

test('AC7.1: splitTask with splits at 2 returns give-back-large no-split-left and launches no planner', async (t) => {
  const w = await mediumAt(t, { patch: { last: { station: 'plan', step: 'check', try: 1 }, planState: 'written', splits: 2 } });
  const before = w.cp();
  const s = { proc, itemDir: w.itemDir }; // no move is made: none would reach a state with no engine
  assert.deepStrictEqual(planCheckMod.splitTask(s, before, 2), { kind: 'give-back-large', cause: 'no-split-left' });
  assert.deepStrictEqual(w.cp(), before);
  assert.strictEqual(w.launches.length, 0);
});

test('AC7.2: a third split asked by the check gives the item back as large, no-split-left', async (t) => {
  tooBigUntil(t, [2], Infinity); // task 2 never fits: each split leaves it as it was, and still uses a split
  const w = await mediumAt(t, { wider: true });
  w.queue.push(reply(), sameTask2(), sameTask2());
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.need], ['given-back', 'large']);
  assert.deepStrictEqual(w.launches.map((l) => l.name.split('-')[0]), ['plan', 'split', 'split']);
  assert.deepStrictEqual(checkEvents(w).map((e) => e.outcome), ['split', 'split', 'given-back']);
  assert.deepStrictEqual(splitEvents(w).filter((e) => e.kind === 'finished').map((e) => e.outcome), ['passed', 'passed']);
  assert.strictEqual(givenComments(w)[0].body.split('\n')[0], `The engine gives this item back: ${planCheckMod.largeWords('no-split-left', proc, 'plan')}.`);
  validatesAll(w);
  noBuildTask(w);
});

test('AC9.3: tasks 2 and 4 that do not fit split task 2 first', async (t) => {
  tooBigUntil(t, [2, 4]);
  const w = await mediumAt(t);
  w.queue.push(reply(), twoOf2());
  endedAtTask(await go(w));
  assert.strictEqual(w.launches[1].name.split('-')[0], 'split');
  assert.ok(w.launches[1].input.includes('## The task to split\nTask 2'), w.launches[1].input);
});

test('AC10.1: a split reply that is not JSON, then one that is: two plan.split launches and the plan is checked again', async (t) => {
  tooBigUntil(t, [2]);
  const w = await mediumAt(t);
  w.queue.push(reply(), { reply: 'not json' }, twoOf2());
  endedAtTask(await go(w));
  assert.deepStrictEqual(w.launches.map((l) => l.name.split('-')[0]), ['plan', 'split', 'split']);
  assert.deepStrictEqual(splitEvents(w).map(stationLine), ['started:split#1', 'finished:split#1=ended', 'started:split#2', 'finished:split#2=passed']);
  assert.deepStrictEqual(checkEvents(w).map((e) => e.outcome), ['split', 'passed']);
  assert.strictEqual(w.cp().splits, 1);
  assert.deepStrictEqual(w.cp().ends, [], "the split's failed try is not carried into the task phase");
});

test('AC4.2 AC4.3 AC5.2: a refused split reply\'s reasons reach the second split try, never a plan try, and a passed split leaves no splitRefused', async (t) => {
  tooBigUntil(t, [2]);
  const w = await mediumAt(t);
  w.queue.push(reply(), { reply: 'not json' }, twoOf2());
  endedAtTask(await go(w));
  const names = w.launches.map((l) => l.name.split('-')[0]);
  assert.deepStrictEqual(names, ['plan', 'split', 'split']);
  assert.ok(!w.launches[1].input.includes('## Why your last reply was refused'), 'the first split try has nothing refused yet');
  assert.ok(w.launches[2].input.includes('## Why your last reply was refused'), w.launches[2].input);
  assert.ok(w.launches[2].input.split('## Why your last reply was refused')[1].trim().length > 0, 'the heading is followed by the reason');
  assert.ok(!w.launches[0].input.includes('## Why your last reply was refused'), 'a plan try never holds a split reason');
  const material = checkpointMod.readMaterial(w.itemDir);
  assert.ok(material !== null && !('splitRefused' in material), JSON.stringify(material));
});

test('AC10.2: two invalid split replies hold the item no-valid-card at plan · split and no build.task visit starts', async (t) => {
  tooBigUntil(t, [2]);
  const w = await mediumAt(t);
  w.queue.push(reply(), { reply: 'not json' }, { reply: '{"v":1,"tasks":[]}' });
  const r = await go(w);
  assert.strictEqual(r.end, 'held');
  assert.deepStrictEqual(w.launches.map((l) => l.name.split('-')[0]), ['plan', 'split', 'split']);
  const held = w.events().filter((e) => e.kind === 'held');
  assert.deepStrictEqual(held.map((e) => [e.reason, e.station, e.step]), [['no-valid-card', 'plan', 'split']]);
  assert.deepStrictEqual(shapes.validateEvent(held[0]), { ok: true, errors: [] });
  assert.strictEqual(w.cp().splits, undefined, 'no split was used');
  noBuildTask(w);
});

test('a split visit at the ceiling gives back as large at once', async (t) => {
  tooBigUntil(t, [2]);
  const w = await mediumAt(t, { wider: true });
  w.queue.push(reply(), { outcome: 'ceiling', reason: 'turns' });
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.need], ['given-back', 'large']);
  assert.deepStrictEqual(w.launches.map((l) => l.name.split('-')[0]), ['plan', 'split']);
  assert.strictEqual(givenComments(w)[0].body.split('\n')[0], 'The engine gives this item back: the split visit ended at the ceiling.');
  const given = w.events().filter((e) => e.kind === 'given-back');
  assert.deepStrictEqual(given.map((e) => [e.where, e.need]), [['plan', 'large']]);
  assert.deepStrictEqual(splitEvents(w).map(stationLine), ['started:split#1', 'finished:split#1=ceiling']);
  validatesAll(w);
  noBuildTask(w);
});

test('a split visit too large to start gives back as large with no launch', async (t) => {
  const w = await mediumAt(t, { wider: true, patch: { last: { station: 'plan', step: 'split', try: 0 }, ends: [], splitting: 2, planState: 'written', planEnds: [] } });
  planMod.writePlan(w.itemDir, aPlan());
  // the split visit lists the task's files, never their text: a done-when line long enough is what makes it too large
  const admit = checkpointMod.readAdmit(w.itemDir);
  checkpointMod.writeAdmit(w.itemDir, { ...admit, issue: { ...admit.issue, body: BODY.replace('- four', `- ${'w'.repeat(200000)}`) } });
  const act = t.mock.method(giveBackMod, 'giveBack', () => ({ end: 'given-back', need: 'large', text: 'fake' }));
  const r = await go(w);
  assert.strictEqual(r.end, 'given-back');
  assert.strictEqual(act.mock.callCount(), 1);
  const [, , args] = act.mock.calls[0].arguments;
  assert.deepStrictEqual([args.where, args.need, args.words, args.built], ['plan', 'large', 'the split visit is too large to start', null]);
  assert.strictEqual(w.launches.length, 0);
  assert.deepStrictEqual(splitEvents(w), []);
});

test("AC6 at real sizes: a task whose convention document makes its build visit too large even with its file listed is split, the split visit listing the file, never its text", async (t) => {
  const w = await mediumAt(t);
  fs.writeFileSync(path.join(w.workDir, 'src', 'big.js'), 'x'.repeat(200000)); // too large for a build visit to send whole: it is listed (#7195)
  // a convention only this task's file falls under, over what any build visit may send, so the visit stays too large with that file listed
  fs.mkdirSync(path.join(w.workDir, 'docs'), { recursive: true });
  fs.writeFileSync(path.join(w.workDir, 'docs', 'huge.md'), 'y'.repeat(200000));
  const was = checkpointMod.readAdmit(w.itemDir);
  checkpointMod.writeAdmit(w.itemDir, { ...was, projectCard: { ...was.projectCard, conventions: [...(was.projectCard.conventions || []), { paths: ['src/big.js'], read: 'docs/huge.md' }] } });
  const thePlan = withTask2({ files: ['src/big.js'] });
  const admitted = checkpointMod.readAdmit(w.itemDir);
  const sizeOf = planCheckMod.sizeOfTaskFor({ proc, issue: admitted.issue.body, card: admitted.projectCard, workDir: w.workDir });
  const size = sizeOf(thePlan.tasks[1], thePlan);
  assert.ok(!size.fits && size.tokens > size.may, JSON.stringify(size));
  w.queue.push(reply(thePlan), twoOf2());
  endedAtTask(await go(w));
  assert.deepStrictEqual(w.launches.map((l) => l.name.split('-')[0]), ['plan', 'split']);
  assert.ok(w.launches[1].input.endsWith("## The task's files\n- src/big.js: 200000 characters"), w.launches[1].input.slice(-200));
  assert.ok(!w.launches[1].input.includes('x'.repeat(100)), "the file's text is not sent");
  assert.deepStrictEqual(checkEvents(w).map((e) => e.outcome), ['split', 'passed']);
  assert.strictEqual(w.cp().splits, 1);
  assert.strictEqual(JSON.parse(fs.readFileSync(planFile(w), 'utf8')).tasks.length, 5);
});

test('a kill during the split worker repeats plan · split', async (t) => {
  tooBigUntil(t, [2]);
  const w = await mediumAt(t);
  await new Promise((resolve, reject) => {
    w.queue.push(reply(), { hang: true, onHang: () => resolve() });
    go(w).then(() => resolve(), reject); // never settles once the split worker hangs: the engine is killed there
  });
  assert.strictEqual(w.cp().worker.step, 'plan.split');
  secondEngine(w);
  w.queue.push(twoOf2());
  endedAtTask(await go(w));
  assert.deepStrictEqual(w.launches.map((l) => l.name.split('-')[0]), ['plan', 'split', 'split']);
  const interrupted = w.events().filter((e) => e.kind === 'interrupted');
  assert.deepStrictEqual(interrupted.map((e) => [e.station, e.step, e.try, e.reason]), [['plan', 'split', 1, 'engine-restart']]);
  assert.deepStrictEqual(splitEvents(w).map(stationLine), ['started:split#1', 'interrupted:split#1', 'started:split#1', 'finished:split#1=passed']);
  const cp = w.cp();
  assert.strictEqual(cp.splits, 1);
  assert.strictEqual(cp.restarts['plan.split'], undefined);
});

test('a kill between the split\'s plan write and its closing move does not split again: the move is finished, its tokens counted once', async (t) => {
  tooBigUntil(t, [2]);
  const w = await mediumAt(t);
  w.queue.push(reply(), twoOf2());
  // the kill: the first clock read after the changed plan (task 2a) is on disk, which is the closing move's
  const changed = () => { try { return fs.readFileSync(planFile(w), 'utf8').includes('task 2a'); } catch { return false; } };
  const now = () => { if (changed()) throw new Error('killed here'); return new Date(w.now); };
  const r1 = await go(w, { ctx: { now } });
  assert.strictEqual(r1.end, 'faulted');
  const killed = w.cp();
  assert.strictEqual(killed.worker.step, 'plan.split', 'the split worker was still open');
  assert.strictEqual(killed.splitting, 2);
  assert.match(killed.splitFrom, /^[0-9a-f]{64}$/);
  // a kill before judgeSplit's material write as well leaves the last split try's reasons: finishing the split drops them
  checkpointMod.writeMaterial(w.itemDir, { ...checkpointMod.readMaterial(w.itemDir), splitRefused: 'an earlier split try was refused' });
  secondEngine(w);
  endedAtTask(await go(w));
  assert.ok(!('splitRefused' in checkpointMod.readMaterial(w.itemDir)), 'a finished split leaves no splitRefused');
  assert.deepStrictEqual(w.launches.map((l) => l.name.split('-')[0]), ['plan', 'split'], 'no second split');
  assert.deepStrictEqual(splitEvents(w).map(stationLine), ['started:split#1', 'finished:split#1=passed']);
  assert.strictEqual(splitEvents(w)[1].tasks, 5);
  assert.ok(splitEvents(w)[1].worker, 'the split worker\'s tokens ride on its finished event');
  assert.deepStrictEqual(checkEvents(w).map((e) => e.outcome), ['split', 'passed']);
  const cp = w.cp();
  assert.strictEqual(cp.splits, 1);
  assert.strictEqual(cp.splitting, undefined);
  assert.strictEqual(cp.splitFrom, undefined);
  assert.strictEqual(cp.restarts['plan.split'], undefined);
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(planFile(w), 'utf8')).tasks.map((x) => x.title), ['task 1', 'task 2a', 'task 2b', 'task 3', 'task 4']);
  validatesAll(w);
});

test('a plan over plan.split\'s plan material gives back as large with no launch', async (t) => {
  const w = await mediumAt(t, { wider: true, patch: { last: { station: 'plan', step: 'split', try: 0 }, ends: [], splitting: 2, planState: 'written', planEnds: [] } });
  const plan = aPlan();
  plan.tasks[0].tests = ['t'.repeat(proc.stations.plan.find((x) => x.step === 'split').material.plan)]; // read back whole: readPlan does not measure it
  planMod.writePlan(w.itemDir, plan);
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.need], ['given-back', 'large']);
  assert.strictEqual(w.launches.length, 0);
  assert.strictEqual(givenComments(w)[0].body.split('\n')[0], 'The engine gives this item back: the split visit is too large to start.');
  assert.ok(w.lines.some((l) => l.includes('plan · split') && /too large to start · plan is \d+ characters; the limit is \d+/.test(l)), w.lines.join(' | '));
  assert.deepStrictEqual(splitEvents(w), []);
  validatesAll(w);
});

test('a change answer to the no-valid-card hold at plan · split runs the planner again, never Build, and writes the decided event', async (t) => {
  // task 2 titled 'big' does not fit; the new plan's tasks all do
  t.mock.method(planCheckMod, 'sizeOfTaskFor', () => (task) => ({ fits: task.title !== 'big' }));
  const w = await mediumAt(t);
  w.queue.push(reply(withTask2({ title: 'big' })), { reply: 'not json' }, { reply: 'not json' });
  assert.strictEqual((await go(w)).end, 'held');
  w.permissions.boss = 'admin';
  w.comments.push({ number: 7, id: 9000, login: 'boss', type: 'User', body: '/answer change make task 2 smaller' });
  w.queue.push(reply());
  endedAtTask(await go(w));
  assert.deepStrictEqual(w.launches.map((l) => l.name.split('-')[0]), ['plan', 'split', 'split', 'plan']);
  assert.ok(!w.events().some((e) => e.station === 'build'), 'no build step');
  const sent = w.events().filter((e) => e.kind === 'sent-back');
  assert.deepStrictEqual(sent.map((e) => [e.station, e.step, e.to, e.reason]), [['plan', 'split', 'plan', 'change']]);
  const decided = w.events().filter((e) => e.kind === 'decided');
  assert.deepStrictEqual(decided.map((e) => [e.station, e.step, e.decision]), [['plan', 'split', 'change']]);
  for (const e of [...sent, ...decided]) assert.deepStrictEqual(shapes.validateEvent(e), { ok: true, errors: [] }, JSON.stringify(e));
  assert.ok(w.launches[3].input.includes('make task 2 smaller'), 'the planner is handed the note');
  assert.ok(!w.launches[3].input.includes('## Why your last reply was refused'), 'a split reason never reaches a plan · write visit');
  // AC5.1 AC5.2: no refusal key reaches Build, and the run reached the task phase
  const material = checkpointMod.readMaterial(w.itemDir);
  assert.ok(material !== null && !('refused' in material || 'splitRefused' in material), JSON.stringify(material));
  const cp = w.cp();
  assert.deepStrictEqual(cp.last, { station: 'plan', step: 'check', try: 1 });
  assert.deepStrictEqual([cp.splitting, cp.planEnds, cp.held, cp.question, cp.roundTrips], [undefined, undefined, null, null, 0]);
});

test('a work-left kept by a partial-card split held at plan · split is dropped by the plan a change answer then passes', async (t) => {
  t.mock.method(planCheckMod, 'sizeOfTaskFor', () => (task) => ({ fits: task.title !== 'big' }));
  const w = await mediumAt(t);
  w.queue.push(reply(withTask2({ title: 'big' })), { reply: 'not json' }, { reply: 'not json' });
  assert.strictEqual((await go(w)).end, 'held');
  // what splitPath wrote for a partial card before the split visits that were refused twice
  checkpointMod.writeMaterial(w.itemDir, { ...checkpointMod.readMaterial(w.itemDir), 'work-left': 'tests for AC3 left' });
  w.permissions.boss = 'admin';
  w.comments.push({ number: 7, id: 9000, login: 'boss', type: 'User', body: '/answer change make task 2 smaller' });
  w.queue.push(reply());
  endedAtTask(await go(w));
  const material = checkpointMod.readMaterial(w.itemDir);
  assert.ok(material !== null && !('work-left' in material), JSON.stringify(material));
});

test('a change at a plan · split hold whose decided event a kill took writes it before the planner starts again', async (t) => {
  const question = { id: 1, kind: 'no-valid-card', offers: ['change', 'stop'], where: { station: 'plan', step: 'split' } };
  // the state planAgain leaves: plan · write at try 0, the hold cleared, the question kept until the decided move
  const w = await mediumAt(t, { patch: { last: { station: 'plan', step: 'write', try: 0 }, ends: [], held: null, question, lastAnswer: 9000, splits: 1 } });
  w.queue.push(reply());
  endedAtTask(await go(w));
  const decided = w.events().filter((e) => e.kind === 'decided');
  assert.deepStrictEqual(decided.map((e) => [e.station, e.step, e.decision]), [['plan', 'split', 'change']]);
  assert.deepStrictEqual(shapes.validateEvent(decided[0]), { ok: true, errors: [] });
  assert.strictEqual(w.cp().question, null);
  assert.deepStrictEqual(w.launches.map((l) => l.name.split('-')[0]), ['plan']);
});

test('a checkpoint whose last step this engine does not know faults at the checkpoint, naming the step', async (t) => {
  // build · task is a step of the medium route alone: on a checkpoint off that route no phase reads it
  const w = await mediumAt(t, { patch: { route: 'small', last: { station: 'build', step: 'task', try: 0 }, ends: [] } });
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.reason], ['faulted', 'checkpoint']);
  assert.ok(r.text.endsWith("its checkpoint's last step build · task is not one this engine knows"), r.text);
  assert.strictEqual(w.launches.length, 0);
});

test('a change answer to a plan hold during a Build-time split with a task built gives the item back as large at Build, naming it, and starts no planner (#7023)', async (t) => {
  const question = { id: 1, kind: 'no-valid-card', offers: ['change', 'stop'], where: { station: 'plan', step: 'split' } };
  // the state planAgain leaves for a change answer while task 2 of 4 is split at Build, task 1 built: plan · write at try 0,
  // the hold cleared, the question kept until the decided move
  const tasks = { current: 2, built: [1], trips: {}, itemTrips: 0, from: null, split: { n: 2, of: 4 } };
  const w = await mediumAt(t, { wider: true, patch: { last: { station: 'plan', step: 'write', try: 0 }, ends: [], held: null, question, lastAnswer: 9000, splits: 1, planState: undefined, tasks } });
  planMod.writePlan(w.itemDir, aPlan());
  w.queue.push(reply());
  const r = await go(w);
  assert.deepStrictEqual([r.end, r.need], ['given-back', 'large'], JSON.stringify(r));
  assert.strictEqual(w.launches.length, 0, 'no planner is started: the plan the built task is numbered by is not rewritten');
  const decided = w.events().filter((e) => e.kind === 'decided');
  assert.deepStrictEqual(decided.map((e) => [e.station, e.step, e.decision]), [['plan', 'split', 'change']]);
  assert.deepStrictEqual(w.events().filter((e) => e.kind === 'given-back').map((e) => [e.where, e.need]), [['build', 'large']]);
  const body = givenComments(w)[0].body;
  assert.ok(body.includes('task 1 ("task 1")') && !body.includes('Nothing was built.'), body);
  assert.strictEqual(body.split('\n')[0], `The engine gives this item back: ${planCheckMod.largeWords('no-renumber', proc, 'build')}.`);
});
