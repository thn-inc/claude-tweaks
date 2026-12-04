// Failing-output collector linearity budget (#6582) — deliberately NOT part of `npm test`.
//
// Run with: npm run test:perf
//
// A test run's output is unbounded text: the collector in `plugin/bin/lib/engine/failing-output.js` reads every line of it.
// Opening a block looked up the largest kept block with no file by walking every kept block, so many small failures cost
// failures x kept blocks: 100k `not ok` lines at limit 50000 took about 2.8 s (440 to 670 ms on these inputs with the walk
// restored, against 100 to 140 ms now). The largest such block is now kept up to date
// where blocks are added, replaced or removed, so each open is constant time. Lives outside tests/ for the reason the other
// perf/ files do: a wall-clock assertion flakes under sibling-suite load (tests/wall-clock-budget-conformance.test.js).
// The verdict is asserted next to every clock.
'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const { createFailureCollector, leadWithFailures } = require('../plugin/bin/lib/engine/failing-output');

const BUDGET_MS = 300;
const LIMIT = 50000;
const N = 100000;

// Distinct blocks, so dedup does not collapse them: one per number.
const many = (make) => Array.from({ length: N }, (_, i) => make(i)).join('');
const CASES = [
  ['100k small TAP failures with no location', many((i) => `not ok ${i} - x${i}\n`)],
  ['100k small spec failures with a body', many((i) => `✖ f${i} (1ms)\n  Error: x\n`)],
  ['100k small TAP failures, each with a one-line body', many((i) => `not ok ${i} - x${i}\n  ---\n`)],
];

for (const [label, text] of CASES) {
  test(`the collector reads ${label} in linear time`, () => {
    const start = performance.now();
    const c = createFailureCollector({ limit: LIMIT });
    c.feed(text);
    const got = c.result();
    const ms = performance.now() - start;
    assert.ok(got.blocks.length > 100, `${label}: ${got.blocks.length} blocks kept`);
    assert.ok(got.blocks.length + got.more === N, `${label}: ${got.blocks.length} kept + ${got.more} more is not ${N}`);
    assert.ok(ms < BUDGET_MS, `${label}: ${text.length} chars took ${ms.toFixed(1)} ms (budget ${BUDGET_MS} ms)`);
  });
}

test('leadWithFailures leads 100k small failures in linear time and stays within the limit', () => {
  const text = many((i) => `not ok ${i} - x${i}\n`);
  const start = performance.now();
  const out = leadWithFailures(text, LIMIT);
  const ms = performance.now() - start;
  assert.ok(out !== null && out.length <= LIMIT, `length ${out && out.length}`);
  assert.ok(out.startsWith('[failing tests: '), 'the header leads');
  assert.ok(ms < BUDGET_MS, `${text.length} chars took ${ms.toFixed(1)} ms (budget ${BUDGET_MS} ms)`);
});
