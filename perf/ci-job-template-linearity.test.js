// CI job-template match linearity budget (#6607) — deliberately NOT part of `npm test`.
//
// Run with: npm run test:perf
//
// matchesJobTemplate() compares a job name CI listed (a template such as `Test (${{ matrix.package }})`)
// with the name a suite declares. Both names are text a workflow author wrote, and the match has no
// length cap: its middle-part search is Knuth-Morris-Pratt, so the whole call is worst-case linear in
// the two names' lengths. The shapes below are the ones a non-linear search is slow on. The one that
// tells KMP from String.prototype.indexOf is a part whose mismatch sits in its middle,
// `'a'.repeat(k) + 'b' + 'a'.repeat(k)` searched in `'a'.repeat(n)`: measured on V8 (2026-12-05), indexOf
// took about 4 s at k=16000, n=400000 and this matcher about 10 ms. A part that mismatches on its first
// character (`'b' + 'a'.repeat(k)`) is fast with indexOf too, so it pins the verdict but not the search.
// Lives outside tests/ for the same reason the other perf/ files do: a wall-clock assertion flakes
// under sibling-suite load.
'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const { matchesJobTemplate } = require('../plugin/bin/lib/verify/ci-source');

function timed(template, declared) {
  const start = performance.now();
  const value = matchesJobTemplate(template, declared);
  return { value, elapsed: performance.now() - start };
}

test('matchesJobTemplate: a middle part that nearly matches everywhere stays linear', () => {
  for (const k of [100000, 200000, 400000]) {
    const { value, elapsed } = timed(`P\${{x}}b${'a'.repeat(k)}\${{y}}S`, `P${'a'.repeat(2 * k)}S`);
    assert.strictEqual(value, false, `verdict changed at k=${k}`);
    assert.ok(elapsed < 1000, `took ${elapsed.toFixed(0)}ms at k=${k}`);
  }
});

test('matchesJobTemplate: a middle part whose mismatch sits in its middle stays linear', () => {
  for (const k of [16000, 32000]) {
    const part = `${'a'.repeat(k)}b${'a'.repeat(k)}`;
    const { value, elapsed } = timed(`P\${{x}}${part}\${{y}}S`, `P${'a'.repeat(400000)}S`);
    assert.strictEqual(value, false, `verdict changed at k=${k}`);
    assert.ok(elapsed < 1000, `took ${elapsed.toFixed(0)}ms at k=${k}`);
  }
});

test('matchesJobTemplate: many repeated literal parts and many adjacent expressions stay linear', () => {
  const shapes = {
    'repeated literal parts': { template: `${'a${{x}}'.repeat(50000)}z`, declared: `${'a'.repeat(200000)}z` },
    'adjacent expressions': { template: `${'${{x}}'.repeat(100000)}z`, declared: `${'a'.repeat(100000)}z` },
  };
  for (const [name, { template, declared }] of Object.entries(shapes)) {
    const { value, elapsed } = timed(template, declared);
    assert.strictEqual(value, true, `verdict changed on ${name}`);
    assert.ok(elapsed < 1000, `took ${elapsed.toFixed(0)}ms on ${name}`);
  }
});
