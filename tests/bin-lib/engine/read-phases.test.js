'use strict';
// READ_PHASES: the phases that start no worker, where the half-minute /answer read may run (#6806).
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const LIB = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib');
const { READ_PHASES, phaseOf } = require(path.join(LIB, 'engine', 'checkpoint'));
const { STEPS } = require(path.join(LIB, 'engine', 'shapes'));

test('AC12.1: READ_PHASES is exactly the phases that start no worker', () => {
  assert.deepStrictEqual([...READ_PHASES], ['route', 'open', 'ci', 'facts', 'land', 'clean-up', 'accept']);
  assert.ok(Object.isFrozen(READ_PHASES));
});

test('AC12.2: every phaseOf value outside READ_PHASES is a known worker phase', () => {
  // plan-check starts no worker, but no question can be pending there: it stays out of READ_PHASES (#7022)
  const WORKER = ['workspace', 'plan', 'plan-check', 'task', 'split', 'implement', 'checks', 'test', 'review', 'task-checks', 'task-test', 'whole-test', 'unknown'];
  const seen = new Set();
  for (const step of Object.values(STEPS)) {
    for (const route of [undefined, 'medium']) {
      for (const ends of [[], [{}], [{}, {}]]) {
        for (const tryAt of [1, ends.length, ends.length + 1, ends.length + 2]) {
          for (const reviewed of [true, false]) {
            const phase = phaseOf({ route, last: { station: step.station, step: step.step, try: tryAt }, ends, reviewed });
            seen.add(phase);
            if (!READ_PHASES.includes(phase)) assert.ok(WORKER.includes(phase), `${step.station} · ${step.step} gives the unlisted phase ${phase}`);
          }
        }
      }
    }
  }
  for (const p of ['task', 'task-checks', 'task-test', 'whole-test']) assert.ok(seen.has(p) && !READ_PHASES.includes(p), `${p} is reached and is a worker phase`);
  assert.ok(READ_PHASES.every((p) => seen.has(p)), 'every READ_PHASES entry is reachable from phaseOf');
});
