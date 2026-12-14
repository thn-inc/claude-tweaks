'use strict';
// The half-minute read of answers (#6806, Task 3): selection, budget, in-flight rule, failed reads and the turn's gate, with a
// fake GitHub, a fake clock and a fake runItemFor over real checkpoints in a temporary engine folder.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const LIB = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib', 'engine');
const answerRead = require(path.join(LIB, 'answer-read'));
const answers = require(path.join(LIB, 'answers'));
const checkpoint = require(path.join(LIB, 'checkpoint'));
const shapes = require(path.join(LIB, 'shapes'));
const { GithubError } = require(path.join(LIB, 'claim'));

const { makeAnswerRead, ANSWER_READ_MS, READ_BUDGET_MS } = answerRead;
const STEPS = shapes.STEPS;
const BASE = { v: 1, process: 'p', route: 'r', card: 'c', branch: 'item/7-1', commit: 'x', models: {}, pushed: false, last: { station: 'build', step: 'implement', try: 0 }, roundTrips: 0, restarts: {}, worker: null, pr: null };
const HELD = { held: { reason: 'guarded-file', text: 'waits' }, question: { id: 9, kind: 'guarded-file', offers: ['merge', 'change', 'stop'] } };

function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'answer-read-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const clock = { t: Date.parse('2026-12-07T10:00:00Z') };
  const lines = [];
  const w = { dir, clock, lines, settled: new Set(), current: null, loop: null, calls: [], turns: [], waits: () => false, runs: () => ({ end: 'held' }), gate: async () => null };
  const realWaits = answers.answerWaits;
  answers.answerWaits = (github, slug, number, cp) => { w.calls.push(`${slug}#${number}`); return w.waits(`${slug}#${number}`, github, cp); };
  t.after(() => { answers.answerWaits = realWaits; });
  w.seed = (n, patch = {}, repo = 'acme/widgets') => {
    const itemDir = path.join(dir, 'items', `${repo.split('/')[1]}-${n}`);
    fs.mkdirSync(itemDir, { recursive: true });
    checkpoint.writeCheckpoint(itemDir, { ...BASE, item: `${repo}#${n}`, ...HELD, ...patch }, new Date(w.clock.t));
  };
  w.read = () => makeAnswerRead({
    dir, deps: { now: () => new Date(clock.t) }, out: (l) => lines.push(l), signal: undefined, loop: w.loop,
    githubFor: (repo) => ({ repo }),
    runItemFor: async (item, over) => { w.turns.push({ item, over }); return w.runs(item, over); },
    getCurrent: () => w.current, settled: w.settled, beforeStep: (s, cp) => w.gate(s, cp),
  });
  return w;
}
const idle = () => new Promise((r) => setImmediate(r));

test('AC1.1: answer-read exports ANSWER_READ_MS 30000 and READ_BUDGET_MS 10000', () => {
  assert.strictEqual(ANSWER_READ_MS, 30000);
  assert.strictEqual(READ_BUDGET_MS, 10000);
});

test('AC17.1: with a clock moving 6 seconds per item read and five held items, one tick reads two and the next starts at the third', async (t) => {
  const w = setup(t);
  for (let n = 1; n <= 5; n++) w.seed(n);
  w.waits = () => { w.clock.t += 6000; return false; };
  const read = w.read();
  read.tick();
  await read.settle();
  assert.deepStrictEqual(w.calls, ['acme/widgets#1', 'acme/widgets#2']);
  read.tick();
  await read.settle();
  assert.deepStrictEqual(w.calls.slice(2), ['acme/widgets#3', 'acme/widgets#4']);
  read.tick();
  await read.settle();
  assert.deepStrictEqual(w.calls.slice(4), ['acme/widgets#5', 'acme/widgets#1']);
});

test('selection: items in settled, the running item, items without a pending question, items neither held nor at Accept and repositories the gate refuses are not read', async (t) => {
  const w = setup(t);
  w.seed(1); // read
  w.seed(2); // settled
  w.seed(3); // current
  w.seed(4, { held: null }); // a question but not held, and not at Accept
  w.seed(5, { question: null }); // held, no question
  w.seed(6, {}, 'acme/gadgets'); // refused by the gate
  w.seed(7, { held: null, last: { ...STEPS.CLEAN_UP, try: 0 }, question: { id: 9, kind: 'accept', offers: ['accept', 'change', 'take-out'] } }); // at Accept: read
  w.settled.add('acme/widgets#2');
  w.current = 'acme/widgets#3';
  w.loop = { may: (repo) => repo === 'acme/widgets' };
  const read = w.read();
  read.tick();
  await read.settle();
  assert.deepStrictEqual(w.calls, ['acme/widgets#1', 'acme/widgets#7']);
});

test('selection: nothing is read while the pause file exists', async (t) => {
  const w = setup(t);
  w.seed(1);
  fs.writeFileSync(path.join(w.dir, 'pause.json'), JSON.stringify({ by: 'maintainer', now: false, at: '2026-12-07T10:00:00.000Z' }));
  const read = w.read();
  read.tick();
  await read.settle();
  assert.deepStrictEqual(w.calls, []);
  fs.rmSync(path.join(w.dir, 'pause.json'));
  read.tick();
  await read.settle();
  assert.deepStrictEqual(w.calls, ['acme/widgets#1']);
});

test('an item whose answer waits gets a turn, with the turn deps the read sets and the key it hands out', async (t) => {
  const w = setup(t);
  w.seed(1);
  w.current = 'acme/widgets#99';
  w.waits = () => true;
  w.runs = () => ({ end: 'merged' });
  const read = w.read();
  read.tick();
  const given = await read.settle();
  assert.strictEqual(w.turns.length, 1);
  assert.deepStrictEqual(w.turns[0].item, { repo: 'acme/widgets', number: 1, key: 'acme/widgets#1' });
  assert.strictEqual(w.turns[0].over.quietWaits, true);
  assert.strictEqual(w.turns[0].over.between, null);
  assert.strictEqual(w.turns[0].over.behind, 'acme/widgets#99');
  assert.deepStrictEqual(given.map((g) => [g.item.key, g.result]), [['acme/widgets#1', { end: 'merged' }]]);
  assert.deepStrictEqual(await read.settle(), [], 'each result is given once');
});

test('AC14.5: a tick that comes while a read is in flight starts no second read', async (t) => {
  const w = setup(t);
  w.seed(1);
  w.waits = () => true;
  let release;
  w.runs = () => new Promise((r) => { release = () => r({ end: 'held' }); });
  const read = w.read();
  read.tick();
  await idle();
  read.tick();
  read.tick();
  await idle();
  assert.strictEqual(w.calls.length, 1);
  assert.strictEqual(w.turns.length, 1);
  let settled = false;
  const pending = read.settle().then((g) => { settled = true; return g; });
  await idle();
  assert.strictEqual(settled, false, 'settle waits for the read in flight');
  release();
  assert.strictEqual((await pending).length, 1);
});

const err = (status, detail = 'failed') => new GithubError('read comments', detail, { status });

test('AC16.1: a GithubError 403 then 500 on B writes nothing, prints one line for B once per text, and reads on only after a status other than 403 and 429', async (t) => {
  const w = setup(t);
  for (const n of [1, 2, 3]) w.seed(n);
  let status = 403;
  w.waits = (key) => { if (key === 'acme/widgets#2') throw err(status, `HTTP ${status}`); return false; };
  const read = w.read();
  read.tick();
  await read.settle();
  assert.deepStrictEqual(w.calls, ['acme/widgets#1', 'acme/widgets#2'], 'a 403 ends the tick: C is not read');
  assert.strictEqual(w.lines.length, 1);
  assert.match(w.lines[0], /^acme\/widgets#2: its answers could not be read \(read comments: HTTP 403\)/);
  assert.strictEqual(w.turns.length, 0);
  read.tick(); // skipped by the back-off
  await read.settle();
  assert.strictEqual(w.calls.length, 2);
  status = 500;
  read.tick();
  await read.settle();
  assert.deepStrictEqual(w.calls.slice(2, 4), ['acme/widgets#2', 'acme/widgets#3'], 'a 500 skips B and reads C in the same tick');
  assert.strictEqual(w.lines.length, 2, 'a different text is a new line');
  read.tick();
  await read.settle();
  assert.strictEqual(w.lines.length, 2, 'the same text is not printed again');
});

test('AC16.2: after a tick that ended on 403 or 429 the next tick is skipped, then two, then four, up to eight', async (t) => {
  const w = setup(t);
  w.seed(1);
  w.waits = () => { throw err(w.calls.length % 2 ? 403 : 429); };
  const read = w.read();
  const ran = [];
  for (let i = 0; i < 30; i++) {
    const before = w.calls.length;
    read.tick();
    await read.settle();
    if (w.calls.length > before) ran.push(i);
  }
  assert.deepStrictEqual(ran, [0, 2, 5, 10, 19, 28]);
  assert.strictEqual(w.turns.length, 0);
});

test('AC16.3: the first tick whose reads all succeed ends the back-off', async (t) => {
  const w = setup(t);
  w.seed(1);
  let failing = true;
  w.waits = () => { if (failing) throw err(429); return false; };
  const read = w.read();
  const tickOnce = async () => { const b = w.calls.length; read.tick(); await read.settle(); return w.calls.length > b; };
  assert.strictEqual(await tickOnce(), true); // 429: skip 1
  assert.strictEqual(await tickOnce(), false);
  assert.strictEqual(await tickOnce(), true); // 429: skip 2
  failing = false;
  assert.strictEqual(await tickOnce(), false);
  assert.strictEqual(await tickOnce(), false);
  assert.strictEqual(await tickOnce(), true); // succeeds: the back-off is over
  assert.strictEqual(await tickOnce(), true);
  assert.strictEqual(await tickOnce(), true);
  failing = true;
  assert.strictEqual(await tickOnce(), true); // 429 again: back to a skip of one
  assert.strictEqual(await tickOnce(), false);
  assert.strictEqual(await tickOnce(), true);
});

test('AC16.4: a throw that is not GithubError or NoCredentialError is printed once and ends the read for the rest of that workLoop', async (t) => {
  const w = setup(t);
  w.seed(1);
  w.waits = () => { throw new TypeError('boom'); };
  const read = w.read();
  read.tick();
  await read.settle();
  assert.strictEqual(w.lines.length, 1);
  assert.match(w.lines[0], /boom/);
  for (let i = 0; i < 3; i++) { read.tick(); await read.settle(); }
  assert.strictEqual(w.calls.length, 1);
  assert.strictEqual(w.lines.length, 1);
});

test('a failed read and a stopped read print the home as ~, never the raw path, for a GithubError and for any other error', async (t) => {
  const home = os.homedir();
  const shown = `${path.join(home, 'secret-folder', 'token.json')}`;
  const hidden = path.join('~', 'secret-folder', 'token.json');
  const failed = setup(t);
  failed.seed(1);
  failed.waits = () => { throw err(500, `cannot open ${shown}`); };
  const r1 = failed.read();
  r1.tick();
  await r1.settle();
  assert.strictEqual(failed.lines.length, 1);
  assert.ok(failed.lines[0].includes(hidden), failed.lines[0]);
  assert.ok(!failed.lines[0].includes(home), failed.lines[0]);
  const stopped = setup(t);
  stopped.seed(1);
  stopped.waits = () => { throw new TypeError(`cannot open ${shown}`); };
  const r2 = stopped.read();
  r2.tick();
  await r2.settle();
  assert.strictEqual(stopped.lines.length, 1);
  assert.ok(stopped.lines[0].startsWith('the half-minute read of answers stopped'), stopped.lines[0]);
  assert.ok(stopped.lines[0].includes(hidden), stopped.lines[0]);
  assert.ok(!stopped.lines[0].includes(home), stopped.lines[0]);
});

test('a NoCredentialError from the read is a failed read of that item, not a fault of the code', async (t) => {
  const w = setup(t);
  w.seed(1);
  w.seed(2);
  w.waits = (key) => { if (key === 'acme/widgets#1') { const e = new Error('no token'); e.name = 'NoCredentialError'; throw e; } return false; };
  const read = w.read();
  read.tick();
  await read.settle();
  assert.deepStrictEqual(w.calls, ['acme/widgets#1', 'acme/widgets#2']);
  assert.strictEqual(w.lines.length, 1);
});

test('a runItemFor that throws is caught inside the read: printed once, the read off; one that returns a fault result has it handed out', async (t) => {
  const w = setup(t);
  w.seed(1);
  w.waits = () => true;
  w.runs = () => { throw new RangeError('turn broke'); };
  const read = w.read();
  read.tick();
  assert.deepStrictEqual(await read.settle(), []);
  assert.strictEqual(w.lines.length, 1);
  assert.match(w.lines[0], /turn broke/);
  read.tick();
  await read.settle();
  assert.strictEqual(w.turns.length, 1);

  const v = setup(t);
  v.seed(1);
  v.waits = () => true;
  const fault = { end: 'faulted', reason: 'checkpoint', text: 'x', stop: true };
  v.runs = () => fault;
  const r2 = v.read();
  r2.tick();
  assert.deepStrictEqual((await r2.settle()).map((g) => g.result), [fault]);
});

test('AC12.3: the read\'s gate stops a turn on a checkpoint whose phase is unknown, and lets held, ending and READ_PHASES ones go on', async (t) => {
  const w = setup(t);
  w.seed(1);
  w.waits = () => true;
  w.current = 'acme/widgets#99';
  let verdicts = [];
  w.runs = async (item, over) => {
    const cases = [
      { ...BASE, ...HELD, item: item.key },
      { ...BASE, item: item.key, ending: { reason: 'stop', commented: true, eventDue: true } },
      ...checkpoint.READ_PHASES.map((p) => ({ ...BASE, item: item.key, ...PHASE_CP[p] })),
    ];
    verdicts = [];
    for (const [i, cp] of cases.slice(2).entries()) assert.strictEqual(checkpoint.phaseOf(cp), checkpoint.READ_PHASES[i], 'the case is built to be that phase');
    for (const cp of cases) verdicts.push(await over.beforeStep({}, cp));
    return { end: 'held' };
  };
  const PHASE_CP = {
    route: { last: { ...STEPS.READ, try: 1 } },
    open: { last: { ...STEPS.READ, try: 1 }, reviewed: true },
    ci: { last: STEPS.OPEN }, facts: { last: STEPS.CI }, land: { last: STEPS.FACTS }, 'clean-up': { last: STEPS.LAND }, accept: { last: STEPS.CLEAN_UP },
  };
  const read = w.read();
  read.tick();
  await read.settle();
  assert.deepStrictEqual(Object.keys(PHASE_CP), ['route', 'open', 'ci', 'facts', 'land', 'clean-up', 'accept'], 'every phase the read may run in has a case');
  assert.deepStrictEqual([...checkpoint.READ_PHASES], Object.keys(PHASE_CP));
  assert.strictEqual(verdicts.length, 2 + checkpoint.READ_PHASES.length);
  assert.ok(verdicts.every((v) => v === null), JSON.stringify(verdicts));
  assert.strictEqual(w.lines.length, 0);
});

test('AC12.3: a turn outside READ_PHASES ends behind with the line naming the station and the running item, once, and writes no event', async (t) => {
  const w = setup(t);
  w.seed(1);
  w.waits = () => true;
  w.current = 'acme/widgets#99';
  const stops = [];
  w.runs = async (item, over) => {
    for (const last of [STEPS.CLAIM, STEPS.WORKSPACE, STEPS.IMPLEMENT, STEPS.COMMIT, STEPS.AFFECTED, { station: 'nowhere', step: 'x', try: 0 }]) {
      stops.push(await over.beforeStep({}, { ...BASE, item: item.key, last: { ...last, try: 0 } }));
    }
    return stops[0];
  };
  w.lines.length = 0;
  const read = w.read();
  read.tick();
  const given = await read.settle();
  assert.deepStrictEqual(stops.map((s) => s.end), Array(6).fill('behind'));
  assert.deepStrictEqual(stops.map((s) => s.text.replace('acme/widgets#1: answer carried out; waits for ', '').split(' ')[0]), ['Build', 'Build', 'Build', 'Test', 'Review', 'Review']);
  assert.strictEqual(stops[0].behind, 'acme/widgets#99');
  assert.strictEqual(stops[0].text, 'acme/widgets#1: answer carried out; waits for Build behind acme/widgets#99');
  assert.strictEqual(given.length, 1);
  assert.strictEqual(w.lines[0], stops[0].text);
});

test('a turn on the medium route before Build names Plan: at the workspace, during the planner and at the Plan check (#7021)', async (t) => {
  const w = setup(t);
  w.seed(1);
  w.waits = () => true;
  w.current = 'acme/widgets#99';
  const stops = [];
  w.runs = async (item, over) => {
    for (const at of [{ last: { ...STEPS.WORKSPACE, try: 0 }, route: 'medium' }, { last: { ...STEPS.PLAN_WRITE, try: 0 }, route: 'medium' }, { last: { ...STEPS.PLAN_WRITE, try: 1 }, route: 'medium', planState: 'written' }]) {
      stops.push(await over.beforeStep({}, { ...BASE, item: item.key, ...at }));
    }
    return stops[0];
  };
  const read = w.read();
  read.tick();
  await read.settle();
  assert.deepStrictEqual(stops.map((s) => s.text.replace('acme/widgets#1: answer carried out; waits for ', '').split(' ')[0]), ['Plan', 'Plan', 'Plan']);
});

test('a turn on the medium route names Build for task and task-checks and Test for task-test and whole-test (#7023)', async (t) => {
  const w = setup(t);
  w.seed(1);
  w.waits = () => true;
  w.current = 'acme/widgets#99';
  const stops = [];
  w.runs = async (item, over) => {
    for (const at of [{ last: { ...STEPS.TASK, try: 0 } }, { last: { ...STEPS.TASK, try: 1 } }, { last: { ...STEPS.COMMIT, try: 0 } }, { last: { ...STEPS.AFFECTED, try: 0 } }]) {
      stops.push(await over.beforeStep({}, { ...BASE, item: item.key, route: 'medium', ...at }));
    }
    return stops[0];
  };
  const read = w.read();
  read.tick();
  await read.settle();
  assert.deepStrictEqual(stops.map((s) => s.text.replace('acme/widgets#1: answer carried out; waits for ', '').split(' ')[0]), ['Build', 'Build', 'Test', 'Test']);
});

test('AC12.3: a phase the station table does not know yet stops the turn behind and names Review', async (t) => {
  const w = setup(t);
  w.seed(1);
  w.waits = () => true;
  w.current = 'acme/widgets#99';
  const realPhaseOf = checkpoint.phaseOf;
  checkpoint.phaseOf = () => 'new-phase';
  t.after(() => { checkpoint.phaseOf = realPhaseOf; });
  let stop;
  w.runs = async (item, over) => { stop = await over.beforeStep({}, { ...BASE, item: item.key }); return stop; };
  const read = w.read();
  read.tick();
  await read.settle();
  assert.strictEqual(stop.end, 'behind');
  assert.strictEqual(stop.text, 'acme/widgets#1: answer carried out; waits for Review behind acme/widgets#99');
});

test('AC12.3: a checkpoint whose phase is unknown, or whose phase cannot be read, stops the turn behind and names Review', async (t) => {
  for (const phaseOf of [() => 'unknown', () => { throw new Error('unreadable checkpoint'); }]) {
    const w = setup(t);
    w.seed(1);
    w.waits = () => true;
    w.current = 'acme/widgets#99';
    const realPhaseOf = checkpoint.phaseOf;
    checkpoint.phaseOf = phaseOf;
    let stop;
    w.runs = async (item, over) => { stop = await over.beforeStep({}, { ...BASE, item: item.key }); return stop; };
    try {
      const read = w.read();
      read.tick();
      await read.settle();
    } finally { checkpoint.phaseOf = realPhaseOf; }
    assert.strictEqual(stop.end, 'behind');
    assert.strictEqual(stop.text, 'acme/widgets#1: answer carried out; waits for Review behind acme/widgets#99');
  }
});

test('AC16.3: a tick that reads nothing (paused) does not end the back-off', async (t) => {
  const w = setup(t);
  w.seed(1);
  w.waits = () => { throw err(429); };
  const read = w.read();
  const tickOnce = async () => { const b = w.calls.length; read.tick(); await read.settle(); return w.calls.length > b; };
  assert.strictEqual(await tickOnce(), true); // 429: skip 1
  assert.strictEqual(await tickOnce(), false);
  assert.strictEqual(await tickOnce(), true); // 429: skip 2
  assert.strictEqual(await tickOnce(), false);
  assert.strictEqual(await tickOnce(), false);
  const pauseFile = path.join(w.dir, 'pause.json');
  fs.writeFileSync(pauseFile, JSON.stringify({ by: 'maintainer', now: false, at: '2026-12-07T10:00:00.000Z' }));
  assert.strictEqual(await tickOnce(), false, 'a paused tick reads nothing');
  fs.rmSync(pauseFile);
  assert.strictEqual(await tickOnce(), true); // 429 again: the skip is 4, not 1
  for (let i = 1; i <= 4; i++) assert.strictEqual(await tickOnce(), false, `skip ${i} of 4`);
  assert.strictEqual(await tickOnce(), true);
});

test('the gate asks the main flow first: its stop wins and prints nothing', async (t) => {
  const w = setup(t);
  w.seed(1);
  w.waits = () => true;
  const main = { end: 'paused', reason: 'pause', text: 'paused' };
  w.gate = async () => main;
  let got;
  w.runs = async (item, over) => { got = await over.beforeStep({}, { ...BASE, item: item.key }); return got; };
  const read = w.read();
  read.tick();
  await read.settle();
  assert.strictEqual(got, main);
  assert.deepStrictEqual(w.lines, []);
});
