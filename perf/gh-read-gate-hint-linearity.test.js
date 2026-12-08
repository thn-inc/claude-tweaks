// gh-read-gate hint text test linearity budget (#6729) — deliberately NOT part of `npm test`.
//
// Run with: npm run test:perf
//
// The hook's hint asks whether a `pr` word comes before a `checks` word in every Bash command
// that carries a session id, before it decides anything else. prThenChecks finds the first `pr`
// and searches for `checks` after it. The regex it replaced, /\bpr\b[\s\S]*\bchecks\b/i, rescanned
// to the end from every `pr`: 2267 ms on 'pr '.repeat(40000) (budget 500). Each case asserts the
// verdict, a 500 ms budget at the full size N, and growth: the best of three runs at N must stay
// under 8x the best of three at N/4 (+50 ms slack) — linear is about 4x, quadratic about 16x.
// Lives outside tests/ because a wall-clock assertion flakes under sibling-suite load.
'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const { prThenChecks } = require('../plugin/bin/lib/hooks/gh-read-gate');

const BUDGET_MS = 500;
const RUNS = 3;

function best(text) {
  let min = Infinity;
  let verdict;
  for (let i = 0; i < RUNS; i++) {
    const start = performance.now();
    verdict = prThenChecks(text);
    min = Math.min(min, performance.now() - start);
  }
  return { verdict, ms: min };
}

const CASES = [
  { name: "a run of 'pr' words with no 'checks'", build: (n) => 'pr '.repeat(n), expect: false },
  { name: "a run of 'pr' words ending in 'checks'", build: (n) => 'pr '.repeat(n) + 'checks', expect: true },
  { name: "'checks' words before any 'pr'", build: (n) => 'checks '.repeat(n) + 'pr', expect: false },
];

for (const c of CASES) {
  test(`prThenChecks is linear: ${c.name}`, () => {
    const n = 40000;
    const full = best(c.build(n));
    const quarter = best(c.build(n / 4));
    assert.strictEqual(full.verdict, c.expect);
    assert.ok(full.ms < BUDGET_MS, `${full.ms.toFixed(1)} ms at N over the ${BUDGET_MS} ms budget`);
    assert.ok(full.ms < quarter.ms * 8 + 50, `growth ${full.ms.toFixed(1)} ms at N vs ${quarter.ms.toFixed(1)} ms at N/4`);
  });
}
