// readWorkflowShape linearity budget (#5162) — deliberately NOT part of `npm test`.
//
// Run with: npm run test:perf
//
// init's CI workflow review runs readWorkflowShape (plugin/bin/lib/merge-verification.js) over
// every project-authored workflow file, text no caller bounds. Each probe asserts the verdict as
// well as the time:
//   - a 200 KB job-level `if:` of `a && ` repeated (the comment strip, the alias scan, the join);
//   - 40,000 blank lines between `on:` and `jobs:` (the region walk never rescans blank runs);
//   - a 40,000-line `run: |` block under one step (block-scalar content is skipped once);
//   - a 200,000-space run inside one `if:` value (no regex backtracks across the spaces);
//   - 20,000 jobs (the jobs walk keeps one persistent position; it never restarts at `jobs:`).
//     At 5,000 a per-job restart took only 2.0–3.5 s, too close to the budget to stay red on a
//     faster machine; 20,000 makes the quadratic walk about 16 times slower again.
//   - normalizeJobAnchors over 40,000 jobs, each with a `services:` alias and one alias step (the
//     normaliser's walk keeps one forward position too, and its partial-job list never rescans),
//     on a 10,000 ms budget;
//   - normalizeJobAnchors over 10,000 job-level anchors and aliases, with one draft read in a job
//     holding no anchor so its alias/draft rule runs (each step item, job and the non-jobs part is
//     judged once as the walk passes it, never a rescan per alias), on a 3,000 ms budget;
//   - normalizeJobAnchors over a 200,000-character `run:` value of `&a ` runs inside a quoted string,
//     with a `services:` alias elsewhere so the walk reads the long line (the anchor test is
//     anchored at a value start, so it never restarts inside the run).
//   The three normaliser cases were measured on 2026-12-05 (#6452), each a cold isolated run,
//   back to back with the same run on a variant that rescans the file (load average 20-37):
//     40,000 jobs: linear 407-1,174 ms (8.5-24.6x under budget); a rescan from jobs: on every
//       flagged line 21,282 ms (2.1x over).
//     10,000 anchors: linear 57-80 ms (37-52x under budget); a rescan of every line per alias
//       27,836 ms (9.3x over).
//     200,000 characters: linear 28-49 ms (41-71x under budget); no non-linear variant exists
//       on its path (the line holds no token and the file no draft read).
// Lives outside tests/ for the same reason the other perf/ files do: a wall-clock assertion
// flakes under sibling-suite load.
'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readWorkflowShape, normalizeJobAnchors } = require('../plugin/bin/lib/merge-verification');

function timed(text, read = readWorkflowShape) {
  const start = performance.now();
  const shape = read(text);
  return { shape, ms: performance.now() - start };
}

test('a 200 KB job-level if: stays linear', () => {
  const { shape, ms } = timed(`on: push\njobs:\n  a:\n    if: ${'a && '.repeat(40000)}b\n`);
  assert.ok(shape.jobs[0].if.length > 0);
  assert.deepEqual(shape.unparsed, []);
  assert.ok(ms < 2000, `took ${ms.toFixed(0)}ms`);
});

test('40,000 blank lines between on: and jobs: stay linear', () => {
  const { shape, ms } = timed(`on: push\n${'\n'.repeat(40000)}jobs:\n  a:\n    runs-on: x\n`);
  assert.equal(shape.jobs.length, 1);
  assert.deepEqual(shape.unparsed, []);
  assert.ok(ms < 2000, `took ${ms.toFixed(0)}ms`);
});

test('a 40,000-line run: block under one step stays linear', () => {
  const script = Array.from({ length: 40000 }, (_, i) => `          if [ -f f${i} ]; then echo; fi\n`).join('');
  const { shape, ms } = timed(`on: push\njobs:\n  a:\n    steps:\n      - run: |\n${script}`);
  assert.equal(shape.jobs[0].stepIfCount, 0);
  assert.deepEqual(shape.unparsed, []);
  assert.ok(ms < 2000, `took ${ms.toFixed(0)}ms`);
});

test('a 200,000-space run inside one if: value stays linear', () => {
  const { shape, ms } = timed(`on: push\njobs:\n  a:\n    if: a${' '.repeat(200000)}b\n`);
  assert.ok(shape.jobs[0].if.startsWith('a'));
  assert.deepEqual(shape.unparsed, []);
  assert.ok(ms < 2000, `took ${ms.toFixed(0)}ms`);
});

test('20,000 jobs are read in one forward pass', () => {
  const jobs = Array.from({ length: 20000 }, (_, i) => `  j${i}:\n    runs-on: x\n`).join('');
  const { shape, ms } = timed(`on: push\njobs:\n${jobs}`);
  assert.equal(shape.jobs.length, 20000);
  assert.equal(shape.jobs[19999].id, 'j19999');
  assert.deepEqual(shape.unparsed, []);
  assert.ok(ms < 2000, `took ${ms.toFixed(0)}ms`);
});

test('40,000 jobs with a services: alias are normalised in one forward pass', () => {
  const jobs = Array.from({ length: 40000 }, (_, i) => `  j${i}:\n    runs-on: x\n    services: *s\n    steps:\n      - *c\n`).join('');
  const { shape: n, ms } = timed(`on: push\njobs:\n${jobs}`, normalizeJobAnchors);
  assert.equal(n.fatal, false);
  assert.equal(n.partialStepJobs.length, 40000);
  assert.ok(ms < 10000, `took ${ms.toFixed(0)}ms`);
});

test('10,000 anchors and aliases with one draft read in a job holding no anchor are judged in one pass', () => {
  // The last job's draft read (in a job holding no anchor) keeps Rule C on; every unit is judged.
  const jobs = Array.from({ length: 10000 }, (_, i) => `  j${i}:\n    env: &e${i}\n      B: ${i === 0 ? 1 : `*e${i - 1}`}\n`).join('');
  const draft = '  z:\n    steps:\n      - run: echo ${{ github.event.pull_request.draft }}\n';
  const { shape: n, ms } = timed(`on: pull_request\njobs:\n${jobs}${draft}`, normalizeJobAnchors);
  assert.equal(n.fatal, false);
  assert.deepEqual(n.partialStepJobs, []);
  assert.ok(ms < 3000, `took ${ms.toFixed(0)}ms`);
});

test('a 200,000-character alias-free line in jobs: stays linear', () => {
  // The services: alias makes the normaliser walk the region, the long line included.
  const text = `on: push\njobs:\n  a:\n    services: *s\n    steps:\n      - run: "${'&a '.repeat(66666)}"\n`;
  const { shape: n, ms } = timed(text, normalizeJobAnchors);
  assert.deepEqual(n, { fatal: false, text: text.replace('services: *s', 'services: {}'), partialStepJobs: [] });
  assert.ok(ms < 2000, `took ${ms.toFixed(0)}ms`);
});
