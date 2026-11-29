'use strict';
// The engine's process data (#6382): its validator and the fit rule (AC6.1, AC2.1).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const LIB = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib');
const {
  validateProcess, loadProcess, checkFit, tokensFor, BRIEFS_DIR,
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
  assert.ok(r.errors.some((e) => e.includes('schedule.admit')));
});

test('AC6.1: back-to and route stations must name a station', () => {
  const a = copy(loadProcess());
  a.stations.test[0]['back-to'] = 'nowhere';
  assert.strictEqual(validateProcess(a).ok, false);
  const b = copy(loadProcess());
  b.routes.small.push('nowhere');
  assert.strictEqual(validateProcess(b).ok, false);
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
  const proc = {
    fit: { fixedLoad: 10, charsPerToken: 3, briefs: { b: 5 } },
    handoffCard: 7,
    stations: { s: [{ step: 'w', by: 'worker', brief: 'b', context: 100, material: { a: 4, c: 3 } }] },
  };
  assert.deepStrictEqual(checkFit(proc), [{ step: 's.w', sum: 21, limit: 50, ok: true }]);
});

test('AC2.1: the shipped numbers fit under half of every worker step\'s context', () => {
  const proc = loadProcess();
  assertFits(proc);
  assert.deepStrictEqual(checkFit(proc).map((e) => e.step), ['build.implement', 'review.read']);
});

test('AC2.1: raising one material limit past half the context ceiling goes red', () => {
  const p = copy(loadProcess());
  p.stations.build[0].material['failing-output'] = 200000;
  assert.throws(() => assertFits(p));
});

test('pinned brief sizes are never smaller than a written brief', () => {
  const proc = loadProcess();
  for (const step of ['implement', 'review']) {
    const file = path.join(BRIEFS_DIR, step + '.md');
    const pinned = proc.fit.briefs[step];
    if (fs.existsSync(file)) {
      const text = fs.readFileSync(file, 'utf8');
      assert.ok(pinned >= tokensFor(text.length, 3), step);
    } else {
      assert.ok(Number.isInteger(pinned) && pinned > 0, step);
    }
  }
});

test('the pinned-brief check goes red on a brief larger than its pin', () => {
  const entries = checkFit(copy(loadProcess()), { measuredBriefs: { implement: 50000 } });
  assert.strictEqual(entries.find((e) => e.step === 'build.implement').ok, false);
  assert.throws(() => assertFits(loadProcess(), { measuredBriefs: { implement: 50000 } }));
});
