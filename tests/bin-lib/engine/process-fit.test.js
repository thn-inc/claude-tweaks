'use strict';
// The engine's process data (#6382): its validator and the fit rule (AC6.1, AC2.1).
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const { readText } = require(path.join(__dirname, '..', '..', 'helpers', 'read-skill'));
const LIB = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib');
const {
  validateProcess, loadProcess, checkFit, tokensFor, workerSteps, knownSteps, BRIEFS_DIR, BRIEF_FRAGMENTS, routeSteps, routeWorkerSteps, LIMIT_KEYS, PROCESS_REQUIRED, WORKER_STEP_REQUIRED,
} = require(path.join(LIB, 'engine', 'shapes'));
const { sizeVisit } = require(path.join(LIB, 'engine', 'visit-size'));

const copy = (value) => JSON.parse(JSON.stringify(value));

function assertFits(proc, opts) {
  for (const e of checkFit(proc, opts)) {
    assert.ok(e.ok, `${e.step}: ${e.sum} tokens is not under ${e.limit}`);
  }
}

test('AC6.1: the shipped process data validates', () => {
  assert.deepStrictEqual(validateProcess(loadProcess()), { ok: true, errors: [] });
});

test('AC6.1: a step that is by both or neither fails', () => {
  const both = copy(loadProcess());
  both.stations.build[0].by = 'both';
  const r1 = validateProcess(both);
  assert.strictEqual(r1.ok, false);
  assert.ok(r1.errors.some((e) => e.includes('build.implement')));
  const neither = copy(loadProcess());
  delete neither.stations.build[0].by;
  const r2 = validateProcess(neither);
  assert.strictEqual(r2.ok, false);
  assert.ok(r2.errors.some((e) => e.includes('build.implement')));
});

test('AC6.1: a worker step missing any of brief, tier, tools, turns, context, tries, due fails', () => {
  for (const key of ['brief', 'tier', 'tools', 'turns', 'context', 'tries', 'due']) {
    const p = copy(loadProcess());
    delete p.stations.review[0][key];
    const r = validateProcess(p);
    assert.strictEqual(r.ok, false, key);
    assert.ok(r.errors.some((e) => e.includes(key)), key);
  }
});

test('AC6.1: a code step carrying a worker-only key fails', () => {
  const p = copy(loadProcess());
  p.stations.schedule[0].tier = 'standard';
  const r = validateProcess(p);
  assert.strictEqual(r.ok, false);
  assert.ok(r.errors.some((e) => e.includes('schedule.admit') && e.includes('tier')));
});

test('AC6.1: two steps with one name in one station fail, naming the step', () => {
  const p = copy(loadProcess());
  p.stations.build.push(copy(p.stations.build[0]));
  const r = validateProcess(p);
  assert.strictEqual(r.ok, false);
  assert.ok(r.errors.some((e) => e.includes('build.implement') && e.includes('duplicate')));
});

test('checkFit throws a clear error for a worker step whose brief has no pinned size', () => {
  const p = copy(loadProcess());
  delete p.fit.briefs.implement;
  assert.throws(() => checkFit(p), /build\.implement.*implement.*fit\.briefs/);
});

test('workerSteps, knownSteps and checkFit throw on a duplicate step key instead of dropping one', () => {
  const p = copy(loadProcess());
  p.stations.build.push(copy(p.stations.build[0]));
  for (const fn of [workerSteps, knownSteps, checkFit]) {
    assert.throws(() => fn(p), /duplicate step.*build\.implement/);
  }
});

test('AC6.1: back-to and route stations must name a station', () => {
  const a = copy(loadProcess());
  a.stations.test[0]['back-to'] = 'nowhere';
  const ra = validateProcess(a);
  assert.strictEqual(ra.ok, false);
  assert.ok(ra.errors.some((e) => e.includes('test.affected') && e.includes('nowhere')));
  const b = copy(loadProcess());
  b.routes.small.push('nowhere');
  const rb = validateProcess(b);
  assert.strictEqual(rb.ok, false);
  assert.ok(rb.errors.some((e) => e.includes('routes.small') && e.includes('nowhere')));
});

test('AC6.1: a missing or non-integer version fails, a larger one passes', () => {
  for (const v of [undefined, '1', 1.5, 0]) {
    const p = copy(loadProcess());
    if (v === undefined) delete p.version; else p.version = v;
    assert.strictEqual(validateProcess(p).ok, false, String(v));
  }
  const p = copy(loadProcess());
  p.version = 7;
  assert.strictEqual(validateProcess(p).ok, true);
});

test('checkFit rounds each character count up separately', () => {
  // Two 1-character materials cost 1 token each (2 in all); rounding their summed 2 characters once would cost 1.
  const proc = {
    fit: { fixedLoad: 10, charsPerToken: 3, briefs: { b: 5 } },
    handoffCard: 7,
    stations: { s: [{ step: 'w', by: 'worker', brief: 'b', context: 100, material: { a: 1, c: 1 } }] },
  };
  assert.deepStrictEqual(checkFit(proc), [{ step: 's.w', sum: 20, limit: 50, ok: true }]);
});

test('AC2.1: the shipped numbers fit under half of every worker step\'s context', () => {
  const proc = loadProcess();
  assertFits(proc);
  assert.deepStrictEqual(checkFit(proc).map((e) => e.step), ['plan.write', 'plan.split', 'build.implement', 'build.task', 'review.read']);
});

test('AC2.1: raising one material limit past half the context ceiling goes red', () => {
  const p = copy(loadProcess());
  p.stations.build[0].material['failing-output'] = 200000;
  assert.throws(() => assertFits(p), /build\.implement: \d+ tokens is not under 60000/);
});

test('pinned brief sizes are never smaller than a written brief', () => {
  const proc = loadProcess();
  const briefNames = [...workerSteps(proc).values()].map((s) => s.brief);
  assert.ok(briefNames.length > 0);
  for (const brief of briefNames) {
    const file = path.join(BRIEFS_DIR, brief + '.md');
    const pinned = proc.fit.briefs[brief];
    let text = null;
    try {
      text = readText(file);
    } catch (err) {
      // The briefs are written by a later part; until a brief exists only its pin's shape is checked.
      if (err.code !== 'ENOENT') throw err;
    }
    if (text !== null) {
      assert.ok(pinned >= tokensFor(text.length, proc.fit.charsPerToken), brief);
    } else {
      assert.ok(Number.isInteger(pinned) && pinned > 0, brief);
    }
  }
  for (const fragments of Object.values(BRIEF_FRAGMENTS)) {
    for (const f of fragments) {
      assert.ok(proc.fit.briefs[f] >= tokensFor(readText(path.join(BRIEFS_DIR, f + '.md')).length, proc.fit.charsPerToken), f);
    }
  }
});

test('checkFit counts the fragment for the builder step', () => {
  const raised = copy(loadProcess());
  raised.fit.briefs.needs += 50000;
  const entries = checkFit(raised);
  assert.strictEqual(entries.find((e) => e.step === 'build.implement').ok, false);
  const base = checkFit(loadProcess());
  assert.strictEqual(entries.find((e) => e.step === 'review.read').sum, base.find((e) => e.step === 'review.read').sum);
  assert.strictEqual(checkFit(loadProcess(), { measuredBriefs: { needs: 50000 } }).find((e) => e.step === 'build.implement').ok, false);
  const missing = copy(loadProcess());
  delete missing.fit.briefs.needs;
  assert.throws(() => checkFit(missing), /needs/);
});

test('the pinned-brief check goes red on a brief larger than its pin', () => {
  const entries = checkFit(copy(loadProcess()), { measuredBriefs: { implement: 50000 } });
  assert.strictEqual(entries.find((e) => e.step === 'build.implement').ok, false);
  assert.throws(() => assertFits(loadProcess(), { measuredBriefs: { implement: 50000 } }), /build\.implement: \d+ tokens is not under 60000/);
});

test('loadProcess names the file it could not parse', () => {
  const notJson = path.join(LIB, 'engine', 'shapes.js');
  assert.throws(() => loadProcess(notJson), (err) => err instanceof SyntaxError && err.message.startsWith('shapes.js: '));
});

test('the fixed load is measured: not the pictured 9,800', () => {
  assert.notStrictEqual(loadProcess().fit.fixedLoad, 9800);
});

test('fit.trialRewrittenShare: 0 and 1 pass, -0.1, 1.1, NaN and a string fail, absent passes', () => {
  const withShare = (value) => {
    const p = copy(loadProcess());
    p.fit.trialRewrittenShare = value;
    return validateProcess(p);
  };
  for (const ok of [0, 1, 0.25]) assert.strictEqual(withShare(ok).ok, true, String(ok));
  for (const bad of [-0.1, 1.1, NaN, '0.5']) {
    const r = withShare(bad);
    assert.strictEqual(r.ok, false, String(bad));
    assert.ok(r.errors.some((e) => e.includes('fit.trialRewrittenShare')), String(bad));
  }
  const absent = copy(loadProcess());
  delete absent.fit.trialRewrittenShare;
  assert.strictEqual(validateProcess(absent).ok, true);
});

// ---- route tags and limits (#7014) ----
const VALID_LIMITS = () => ({ sendShare: 0.5, tasks: 8, tripsPerTask: 2, tripsPerItem: 6, splits: 2, reviewReads: 1, fixReads: 1, plan: 16000, card: 4000, keyFileWhole: 3000, keyFileOutline: 3000 });
// the shipped data carries the medium route, so a medium copy is a copy of it
const errorsOf = (p) => validateProcess(p).errors;

test('route tags and limits: a valid medium copy validates', () => {
  assert.deepStrictEqual(validateProcess(copy(loadProcess())), { ok: true, errors: [] });
});

test('route tags and limits: a copy with no limits key still validates, and the required lists are unchanged', () => {
  const p = copy(loadProcess());
  delete p.limits;
  assert.deepStrictEqual(validateProcess(p), { ok: true, errors: [] });
  assert.deepStrictEqual([...PROCESS_REQUIRED], ['process', 'version', 'routes', 'roundTrips', 'waitingForYou', 'worker', 'stations', 'handoffCard', 'fit']);
  assert.deepStrictEqual([...WORKER_STEP_REQUIRED], ['brief', 'tier', 'tools', 'turns', 'context', 'tries', 'due']);
  assert.deepStrictEqual([...LIMIT_KEYS], ['sendShare', 'tasks', 'tripsPerTask', 'tripsPerItem', 'splits', 'reviewReads', 'fixReads', 'plan', 'card', 'keyFileWhole', 'keyFileOutline']);
});

const rejects = (name, mutate, expected) => test(`route tags and limits: ${name}`, () => {
  const p = copy(loadProcess());
  mutate(p);
  assert.ok(errorsOf(p).includes(expected), `${expected} not in ${JSON.stringify(errorsOf(p))}`);
});
const task = (p) => p.stations.build.find((s) => s.step === 'task');
rejects('AC5.1 an unknown route in a tag', (p) => { task(p).routes = ['large']; }, 'build.task: routes names unknown route "large"');
rejects('AC5.2 a tag for a route whose list lacks the station', (p) => {
  p.routes.medium = p.routes.medium.filter((s) => s !== 'test');
  p.stations.test[0].routes = ['medium'];
}, 'test.affected: routes names medium, whose list does not name station test');
rejects('AC5.3 a route station left with no step for it', (p) => {
  p.stations.build[0].routes = ['medium'];
  p.stations.build.find((s) => s.step === 'commit').routes = ['medium'];
}, 'routes.small: station build has no step for this route');
rejects('AC5.4 a limits key that is not a route', (p) => { p.limits.large = VALID_LIMITS(); }, 'limits.large: not a route');
rejects('AC5.5 a missing key', (p) => { delete p.limits.medium.tasks; }, 'limits.medium: missing key tasks');
rejects('AC5.6 an unknown key', (p) => { p.limits.medium.extra = 1; }, 'limits.medium: unknown key extra');
rejects('AC5.7 charsPerToken is not a limit', (p) => { p.limits.medium.charsPerToken = 3; }, 'limits.medium: unknown key charsPerToken');
rejects('a missing keyFileWhole', (p) => { delete p.limits.medium.keyFileWhole; }, 'limits.medium: missing key keyFileWhole');
rejects('keyFileOutline 0', (p) => { p.limits.medium.keyFileOutline = 0; }, 'limits.medium.keyFileOutline must be a positive integer');
rejects('AC5.8 tasks 0', (p) => { p.limits.medium.tasks = 0; }, 'limits.medium.tasks must be a positive integer');
for (const bad of [0, 1.5, '0.5', NaN, -0.2]) {
  rejects(`AC5.9 sendShare ${String(bad)}`, (p) => { p.limits.medium.sendShare = bad; }, 'limits.medium.sendShare must be a number greater than 0 and at most 1');
}
for (const bad of ['small', [], [3], [''], {}]) {
  rejects(`RF1 routes ${JSON.stringify(bad)}`, (p) => { p.stations.build[0].routes = bad; }, 'build.implement: routes must be a non-empty array of route names');
}
rejects('limits not an object', (p) => { p.limits = []; }, 'limits must be an object');
rejects('a limits block not an object', (p) => { p.limits.medium = 3; }, 'limits.medium must be an object');
rejects('#7024 reviewReads above 1: the change is read once', (p) => { p.limits.medium.reviewReads = 2; }, 'limits.medium.reviewReads must be 1: the engine reads the change once and routes each later read as a fix read');
test('route tags and limits: sendShare 1 and a small share pass', () => {
  for (const ok of [1, 0.01]) {
    const p = copy(loadProcess());
    p.limits.medium.sendShare = ok;
    assert.deepStrictEqual(validateProcess(p), { ok: true, errors: [] }, String(ok));
  }
});

test('routeSteps / routeWorkerSteps over a medium copy', () => {
  const p = copy(loadProcess());
  assert.deepStrictEqual([...routeSteps(p, 'small').keys()], ['schedule.admit', 'schedule.claim', 'schedule.workspace', 'build.implement', 'build.commit', 'test.affected', 'review.read', 'merge.open', 'merge.ci', 'merge.facts', 'merge.land', 'merge.clean-up', 'accept.ask']);
  assert.deepStrictEqual([...routeSteps(p, 'medium').keys()].filter((k) => k.startsWith('build.')), ['build.task', 'build.commit']);
  assert.deepStrictEqual([...routeSteps(p, 'medium').keys()].filter((k) => k.startsWith('plan.')), ['plan.write', 'plan.check', 'plan.split']);
  assert.deepStrictEqual([...routeWorkerSteps(p, 'small').keys()], ['build.implement', 'review.read']);
  assert.deepStrictEqual([...routeWorkerSteps(p, 'medium').keys()], ['plan.write', 'plan.split', 'build.task', 'review.read']);
});

test('RF2b: routeSteps throws when a route is not a list of stations', () => {
  const p = copy(loadProcess());
  p.routes.small = 'build';
  assert.throws(() => routeSteps(p, 'small'), /routes\.small is not a list of stations/);
});

test('RF2: routeSteps throws naming an unknown route', () => {
  assert.throws(() => routeSteps(loadProcess(), 'large'), /unknown route "large"/);
  assert.throws(() => routeWorkerSteps(loadProcess(), 'toString'), /unknown route "toString"/);
});

test('checkFit takes the share of a step from the limits of the routes that run it', () => {
  const p = copy(loadProcess());
  delete task(p).send;
  task(p).context = 120000;
  p.limits.medium.sendShare = 0.4;
  const byStep = new Map(checkFit(p).map((e) => [e.step, e]));
  assert.strictEqual(byStep.get('build.task').ok, false);
  assert.strictEqual(byStep.get('build.task').sum, 57768);
  assert.strictEqual(byStep.get('build.task').limit, 48000);
  assert.strictEqual(byStep.get('build.implement').ok, true);
  assert.strictEqual(byStep.get('build.implement').limit, loadProcess().stations.build[0].context / 2);
});

test('a step\'s send ceiling replaces the route share', () => {
  const p = copy(loadProcess());
  p.limits.medium.sendShare = 0.4;
  const byStep = new Map(checkFit(p).map((e) => [e.step, e]));
  assert.strictEqual(byStep.get('build.task').limit, 60000);
  assert.strictEqual(sizeVisit({ proc: p, route: 'medium', step: 'build.task', parts: [] }).may, 60000);
  assert.strictEqual(byStep.get('plan.write').limit, 48000);
});

test('AC1.1: build.task holds 160000 and a medium task visit may be sent 60000', () => {
  const r = sizeVisit({ proc: loadProcess(), route: 'medium', step: 'build.task', parts: [] });
  assert.strictEqual(r.holds, 160000);
  assert.strictEqual(r.may, 60000);
});

test('AC1.2: every other step\'s send cap is its value before #7222', () => {
  const proc = loadProcess();
  assert.deepStrictEqual(checkFit(proc).map((e) => [e.step, e.limit]),
    [['plan.write', 60000], ['plan.split', 60000], ['build.implement', 60000], ['build.task', 60000], ['review.read', 40000]]);
  const may = (step) => sizeVisit({ proc, route: 'medium', step, parts: [] }).may;
  assert.deepStrictEqual(['plan.write', 'plan.split', 'review.read'].map(may), [60000, 60000, 40000]);
});

for (const bad of [0, 1.5, '60000', 200000]) {
  rejects(`send ${JSON.stringify(bad)}`, (p) => { task(p).send = bad; }, 'build.task: send must be a positive integer no more than context');
}
rejects('a code step carrying send', (p) => { p.stations.schedule[0].send = 1; }, 'schedule.admit: a code step must not carry send');

// ---- the shipped medium route (#7014) ----

const SMALL_KEYS = ['schedule.admit', 'schedule.claim', 'schedule.workspace', 'build.implement', 'build.commit', 'test.affected', 'review.read', 'merge.open', 'merge.ci', 'merge.facts', 'merge.land', 'merge.clean-up', 'accept.ask'];
const MEDIUM_KEYS = ['schedule.admit', 'schedule.claim', 'schedule.workspace', 'plan.write', 'plan.check', 'plan.split', 'build.task', 'build.commit', 'test.affected', 'review.read', 'merge.open', 'merge.ci', 'merge.facts', 'merge.land', 'merge.clean-up', 'accept.ask'];

test('AC1.1: the shipped process data validates and names the medium route', () => {
  assert.deepStrictEqual(validateProcess(loadProcess()), { ok: true, errors: [] });
  assert.deepStrictEqual(loadProcess().routes.medium, ['schedule', 'plan', 'build', 'test', 'review', 'merge', 'accept']);
});

test('AC8.1/AC8.2: routeSteps of the shipped data', () => {
  assert.deepStrictEqual([...routeSteps(loadProcess(), 'small').keys()], SMALL_KEYS);
  assert.deepStrictEqual([...routeSteps(loadProcess(), 'medium').keys()], MEDIUM_KEYS);
});

test('AC9.1/AC9.2: routeWorkerSteps of the shipped data', () => {
  assert.deepStrictEqual([...routeWorkerSteps(loadProcess(), 'small').keys()], ['build.implement', 'review.read']);
  assert.deepStrictEqual([...routeWorkerSteps(loadProcess(), 'medium').keys()], ['plan.write', 'plan.split', 'build.task', 'review.read']);
});

test('AC13.1 (shipped half): limits.medium holds no charsPerToken; fit.charsPerToken is 3', () => {
  assert.ok(!('charsPerToken' in loadProcess().limits.medium));
  assert.strictEqual(loadProcess().fit.charsPerToken, 3);
});

test('limits.medium values', () => assert.deepStrictEqual(loadProcess().limits.medium,
  { sendShare: 0.5, tasks: 10, tripsPerTask: 2, tripsPerItem: 8, splits: 2, reviewReads: 1, fixReads: 1, plan: 16000, card: 4000, keyFileWhole: 3000, keyFileOutline: 3000 }));
