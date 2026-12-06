// Decisions-layer excerpt scan linearity budget (record #6749) — deliberately NOT part of `npm test`.
//
// Run with: npm run test:perf
//
// excerptOf (plugin/bin/lib/design-decisions/index.js) scans a project's DESIGN.md and scoped decision
// files, which nobody bounds: a generated file can carry one multi-megabyte line or hundreds of thousands
// of headings, and the scan runs inside design-wrapper review. Four shapes, each timed with its verdict:
//   1. the ATX heading regex on a long line. The text group is `\S.*` trimmed afterwards; a trailing
//      `[ \t]*$` group (`(\S.*?)[ \t]*$`) is quadratic on a space run that `$` then fails after. A line
//      cannot end in a non-`.` character once split on '\n' and stripped of '\r', so the fixture ends its
//      space run in U+2028, which `.` does not match. The 1,000,000-space run before the text is linear
//      under both shapes; the 50,000-space run after it is what the trailing group backtracks over.
//   2. outline growth over 200,000 one-line headings.
//   3. the basename-stem scan over a 1 MB line repeating the stem with a word character after every
//      occurrence (no boundary hit): an indexOf loop, never a regex built from the stem.
// Measured on 2026-12-06 (darwin, Node 22): (1) 3-160 ms, (2) 380-480 ms, (3) 75-80 ms. With the
// quadratic shapes restored, cases 1 and 3 went red: (1) `(\S.*?)[ \t]*$` took 17.2 s; (3) a regex built
// from the stem with the lookbehind `(?<![A-Za-z0-9_][^]*)` took 87.7 s (the fixed-width lookbehind
// `(?<![A-Za-z0-9_])` is linear in V8 and would not have caught it). Case 2 was not proven red through this file:
// its control is a scratch measurement of an outline grown by array spread (`outline = [...outline, e]`),
// quadratic at about 274 ms for 10k entries and 2.2 s for 20k. Budgets sit at about 5× the linear time.
//   4. section selection over 200,000 headings that all match, alternating `#` and `##` (final review
//      I1: a heading matched by its own title runs through its subtree, and a matched descendant folds
//      into it; every heading here matches by title, so the fold runs on each pair).
//      Measured 2026-12-06: 120-240 ms. Its control is a scratch measurement of a fold that searches every
//      earlier section for the one holding a heading, instead of only the last: 88 ms at 10k sections,
//      294 ms at 20k and 1.4 s at 40k — quadratic, about 8.6 s at this case's 100k.
// Lives outside tests/ for the reason the other perf/ files do: a wall-clock assertion flakes under
// sibling-suite load (tests/wall-clock-budget-conformance.test.js).
'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const { excerptOf } = require('../plugin/bin/lib/design-decisions');

function timed(fn) {
  const start = performance.now();
  const result = fn();
  return { result, ms: performance.now() - start };
}

test('excerptOf: a long line of spaces after a heading marker stays linear', () => {
  const text = `#${' '.repeat(1000000)}x${' '.repeat(50000)}\u2028\n`;
  const { result, ms } = timed(() => excerptOf(text, []));
  // Incidental to the fixture: the mandated regex's `.` does not match U+2028, so this line is no heading.
  assert.deepStrictEqual(result.outline, []);
  assert.ok(ms < 1000, `heading scan took ${ms.toFixed(0)} ms (budget 1000 ms)`);
});

test('excerptOf: 200,000 headings build the outline in linear time', () => {
  const text = '# a\n'.repeat(200000);
  const { result, ms } = timed(() => excerptOf(text, []));
  assert.strictEqual(result.outline.length, 200000);
  assert.deepStrictEqual(result.outline[199999], { level: 1, heading: 'a', start: 200000, end: 200000 });
  assert.ok(ms < 2500, `outline build took ${ms.toFixed(0)} ms (budget 2500 ms)`);
});

test('excerptOf: a 1 MB line repeating the stem with no word boundary stays linear and matches nothing', () => {
  const text = `# Panel\n${'buttonsx'.repeat(131072)}\n`;
  const { result, ms } = timed(() => excerptOf(text, ['src/Buttons.svelte']));
  assert.deepStrictEqual(result.outline, [{ level: 1, heading: 'Panel', start: 1, end: 2 }]);
  assert.deepStrictEqual(result.sections, []);
  assert.ok(ms < 500, `stem scan took ${ms.toFixed(0)} ms (budget 500 ms)`);
});

test('excerptOf: 200,000 matching headings select their subtree ranges in linear time', () => {
  const text = '# checkout\n## checkout\n'.repeat(100000);
  const { result, ms } = timed(() => excerptOf(text, ['src/checkout.svelte']));
  assert.strictEqual(result.sections.length, 100000);
  assert.deepStrictEqual(result.sections[99999], { heading: 'checkout', start: 199999, end: 200000, matchedBy: ['src/checkout.svelte'] });
  assert.ok(ms < 2500, `section selection took ${ms.toFixed(0)} ms (budget 2500 ms)`);
});
