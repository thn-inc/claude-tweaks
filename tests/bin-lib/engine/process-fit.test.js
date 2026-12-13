'use strict';
// The engine's process data (#6382): its validator and the fit rule (AC6.1, AC2.1).
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const { readText } = require(path.join(__dirname, '..', '..', 'helpers', 'read-skill'));
const LIB = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib');
const {
  validateProcess, loadProcess, checkFit, tokensFor, workerSteps, knownSteps, BRIEFS_DIR, BRIEF_FRAGMENTS,
} = require(path.join(LIB, 'engine', 'shapes'));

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
  assert.deepStrictEqual(checkFit(proc).map((e) => e.step), ['build.implement', 'review.read']);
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
