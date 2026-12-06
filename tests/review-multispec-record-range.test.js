'use strict';
// #4741 — a multi-spec record's review scopes to its own commits: Step 2 resolves
// {base} from the record's materialize commit under $MULTISPEC_PARENT_DIR.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { readText } = require('./helpers/read-skill');

const root = path.join(__dirname, '..', 'plugin', 'skills');
const STEPS = readText(path.join(root, 'review', 'code-mode-steps.md'));
const FLOW = readText(path.join(root, 'flow', 'multi-spec.md'));
const step2 = STEPS.slice(STEPS.indexOf('## Step 2: Identify What Changed'), STEPS.indexOf('### Merge-Provenance Check'));

test('Step 2 names the per-record base under $MULTISPEC_PARENT_DIR', () => {
  assert.match(step2, /Per-record range under `\$MULTISPEC_PARENT_DIR`/);
  assert.match(step2, /--diff-filter=A[^\n]*spec-\{N\}\/work\/\{N\}-spec\.md/);
  assert.doesNotMatch(step2, /--grep="\^Materialize spec/);
  assert.match(step2, /`\{branch\}` is `HEAD`/);
  assert.match(step2, /first \(oldest\)/);
});

test('Step 2 keeps the integration-branch base for a single-spec review', () => {
  assert.match(step2, /single-spec review[^.]*keeps the integration-branch `\{base\}`/);
});

test('flow multi-spec.md leaves the range to review Step 2', () => {
  assert.match(FLOW, /Per-record review range \(#4741\)/);
  assert.match(FLOW, /spec-\{N\}\/work\/\{N\}-spec\.md/);
});
