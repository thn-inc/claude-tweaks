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
const planMod = require(path.join(LIB, 'engine', 'plan'));
const { world } = require('./engine-world');
const { go, seq, secondEngine } = require('./run-item-harness');

const proc = shapes.loadProcess();
const BODY = 'A medium thing.\n\n## Acceptance Criteria\n\n- one\n- two\n- three\n- four\n\n### Key Files\n\n- `src/a.js`\n';
const aTask = (n, over = {}) => ({ n, title: `task ${n}`, files: ['src/a.js'], doneWhen: [n], tests: [], after: [], needs: [], ...over });
const aPlan = (count = 4) => ({ v: 1, tasks: Array.from({ length: count }, (_, i) => aTask(i + 1)) });
const RESULT = { type: 'result', subtype: 'success', is_error: false };
const atWorkspace = (s, cp) => (cp.last.station === 'schedule' && cp.last.step === 'workspace' ? { end: 'at-workspace', reason: null } : null);
const planEvents = (w) => w.events().filter((e) => e.station === 'plan');
const planFile = (w) => path.join(w.itemDir, 'plan.json');

// A medium item at schedule · workspace: admitted as the world admits, then its checkpoint takes the medium route and its
// models, and admit.json a body with four done-when lines. The fake worker's result line carries `reply` when a queued
// behaviour names one.
async function mediumAt(t, { keyFiles = ['src/a.js'], patch = {} } = {}) {
  const w = world(t);
  const r = await go(w, { deps: { beforeStep: atWorkspace } });
  assert.strictEqual(r.end, 'at-workspace');
  const admit = checkpointMod.readAdmit(w.itemDir);
  checkpointMod.writeAdmit(w.itemDir, { ...admit, issue: { ...admit.issue, body: BODY }, keyFiles });
  const cp = checkpointMod.readCheckpoint(w.itemDir);
  checkpointMod.writeCheckpoint(w.itemDir, checkpointMod.bump(cp, { route: 'medium', models: modelsFor(proc, {}, 'medium'), ...patch }), new Date(w.now));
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
const unknownStep = (r) => {
  assert.deepStrictEqual([r.end, r.reason], ['faulted', 'checkpoint']);
  assert.ok(r.text.endsWith("its checkpoint's last step plan · write is not one this engine knows"), r.text);
};

test('AC3: a valid 4-task reply is written as plan.json, the checkpoint records it, one started and one finished event at plan · write', async (t) => {
  const w = await mediumAt(t);
  w.queue.push(reply());
  const r = await go(w);
  unknownStep(r);
  const written = JSON.parse(fs.readFileSync(planFile(w), 'utf8'));
  assert.deepStrictEqual(shapes.validatePlan(written, { doneWhenCount: 4, planLimit: proc.limits.medium.plan }), { ok: true, errors: [] });
  const cp = w.cp();
  assert.deepStrictEqual(cp.last, { station: 'plan', step: 'write', try: 1 });
  assert.strictEqual(cp.planState, 'written');
  assert.match(cp.planInput, /^[0-9a-f]{64}$/);
  assert.ok(cp.planSize.tokens > 0);
  assert.strictEqual(cp.worker, null);
  assert.strictEqual(cp.engine, null);
  const at = planEvents(w);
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

test('AC5: an invalid reply uses a try and the second try writes the plan; two invalid replies hold the item with no-valid-card at plan', async (t) => {
  const w = await mediumAt(t);
  w.queue.push({ reply: 'not json' }, reply());
  const r = await go(w);
  unknownStep(r);
  assert.strictEqual(w.launches.length, 2);
  assert.ok(fs.existsSync(planFile(w)));
  assert.deepStrictEqual(w.cp().last, { station: 'plan', step: 'write', try: 2 });
  assert.deepStrictEqual(planEvents(w).map((e) => `${e.kind}#${e.try}${e.outcome ? `=${e.outcome}` : ''}`), ['started#1', 'finished#1=ended', 'started#2', 'finished#2=passed']);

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
  const r = await go(w);
  unknownStep(r);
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

test('AC7: a visit too large to send starts no worker and writes no event: planState too-large, planSize naming the key file', async (t) => {
  const w = await mediumAt(t, { keyFiles: ['src/a.js', 'src/big.js'] });
  fs.writeFileSync(path.join(w.workDir, 'src', 'big.js'), 'x'.repeat(300000));
  const before = w.events().length;
  w.lines.length = 0;
  const r = await go(w);
  unknownStep(r);
  assert.strictEqual(w.launches.length, 0);
  assert.strictEqual(w.events().length, before, 'no event of any kind');
  const cp = w.cp();
  assert.strictEqual(cp.planState, 'too-large');
  assert.deepStrictEqual(cp.last, { station: 'plan', step: 'write', try: 0 });
  assert.match(cp.planInput, /^[0-9a-f]{64}$/);
  assert.ok(cp.planSize.tokens > cp.planSize.may);
  assert.ok(cp.planSize.parts.some((p) => p.kind === 'key-file' && p.name === 'src/big.js' && p.tokens === shapes.tokensFor('\n\n#### src/big.js\n'.length + 300000, proc.fit.charsPerToken)), JSON.stringify(cp.planSize.parts));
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
    const r = await go(w);
    unknownStep(r);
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
  unknownStep(await go(w));
});

test('AC12: the plan is written scrubbed: a home path reads ~, a withheld title reads as a text that cannot be shown', async (t) => {
  const w = await mediumAt(t);
  const plan = aPlan(2);
  // The home path rides in a need's words (300 characters), not a title (120): the engine's Test step runs this suite with
  // HOME under its temporary folder, long enough to push a title past validatePlan's limit and refuse the reply.
  plan.tasks[0].needs = [{ word: 'other', words: `edit ${path.join(os.homedir(), 'notes', 'x.md')}`, doneWhen: [1] }];
  plan.tasks[1].title = 'password="two words';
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
  plan.tasks[0].title = 'password="two words';
  plan.tasks[0].tests = ['x'.repeat(proc.limits.medium.plan - JSON.stringify(plan).length - 3)];
  assert.strictEqual(JSON.stringify(plan).length, proc.limits.medium.plan - 1);
  w.queue.push(reply(plan));
  const r = await go(w);
  assert.strictEqual(w.cp().planState, 'written');
  assert.ok(fs.readFileSync(planFile(w), 'utf8').length > proc.limits.medium.plan);
  unknownStep(r);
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
  unknownStep(r);
  const interrupted = w.events().filter((e) => e.kind === 'interrupted');
  assert.strictEqual(interrupted.length, 1);
  assert.deepStrictEqual([interrupted[0].station, interrupted[0].step, interrupted[0].try, interrupted[0].reason], ['plan', 'write', 1, 'engine-restart']);
  assert.deepStrictEqual(planEvents(w).map((e) => `${e.kind}#${e.try}`), ['started#1', 'interrupted#1', 'started#1', 'finished#1']);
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
  w.queue.push(reply(aPlan(3)));
  unknownStep(await go(w));
  assert.strictEqual(w.launches.length, 1);
  assert.strictEqual(JSON.parse(fs.readFileSync(planFile(w), 'utf8')).tasks.length, 3);
  assert.strictEqual(planEvents(w).filter((e) => e.kind === 'finished').length, 1);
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
  unknownStep(r);
  assert.ok(restarted, 'the loop passed the restart move');
  for (const k of ['planState', 'planInput', 'planSize']) assert.strictEqual(restarted[k], undefined, k);
  assert.deepStrictEqual(restarted.ends, []);
  assert.strictEqual(w.launches.length, 3);
  assert.deepStrictEqual(w.launches.map((l) => l.name), ['plan-7-1', 'plan-7-2', 'plan-7-3']);
  assert.ok(w.launches[2].input.endsWith("\n\n## The maintainer's note\nplan the parser first"), w.launches[2].input);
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
  assert.deepStrictEqual(cp.last, { station: 'plan', step: 'write', try: 1 });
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
  unknownStep(r);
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
