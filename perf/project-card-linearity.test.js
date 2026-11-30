// The engine's project-card reader linearity budget (#6382) — deliberately NOT part of `npm test`.
//
// Run with: npm run test:perf
//
// parseProjectCard reads `.claude-tweaks/project-card.yml` from a repository the engine may not own, and nothing
// bounds a line's length. One shape was found in the #6382 review:
//   - the trailing-blank trim `.replace(/[ \t]+$/, '')` on a bare value restarted at every character of a long blank
//     run and failed at its end (`k: a`, n spaces, `b`: 59 ms at 10k, 239 ms at 20k, 922 ms at 40k, about 24 s at
//     200k). Fixed by shapes.js's trimSpaceTabEnd, a hand walk back over spaces and tabs.
// Lives outside tests/ for the same reason the other perf/ files do: a wall-clock assertion flakes under sibling-suite
// load (tests/wall-clock-budget-conformance.test.js). The verdict is asserted next to every clock.
'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const { parseProjectCard } = require('../plugin/bin/lib/engine/shapes');

const BUDGET_MS = 2000;
const timed = (fn) => {
  const start = performance.now();
  const value = fn();
  return { value, ms: performance.now() - start };
};

const N = 200000;
const BLANKS = ' '.repeat(N);
const TABS = '\t'.repeat(N);

// [label, card text, the value read for key k]
const CASES = [
  ['200k spaces inside a bare value', `k: a${BLANKS}b\n`, `a${BLANKS}b`],
  ['200k trailing spaces after a bare value', `k: a${BLANKS}\n`, 'a'],
  ['200k tabs inside a bare value', `k: a${TABS}b\n`, `a${TABS}b`],
  ['200k spaces before a comment', `k: a${BLANKS} # note\n`, 'a'],
];

for (const [label, text, expected] of CASES) {
  test(`parseProjectCard: ${label} stays linear`, () => {
    const { value, ms } = timed(() => parseProjectCard(text));
    // assert.ok, not strictEqual: a failing strictEqual would print 200k characters.
    assert.ok(value.k === expected, `wrong value (${String(value.k).length} chars, expected ${expected.length})`);
    assert.ok(ms < BUDGET_MS, `took ${ms.toFixed(0)} ms`);
  });
}
