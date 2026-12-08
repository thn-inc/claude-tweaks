'use strict';

// #6658 AC3.1: the skill text no longer asks for a fresh `gh issue view` of the run's own record
// where the run already holds it (review's effort tier, via the materialized spec header).
// The express lane is out of scope: it holds no snapshot (no spec is materialized, no body is passed),
// so express-lane.md step 2's fresh `gh issue view` stays on purpose. Each claim is proved twice [IL-105]: it matches the live prose and
// does NOT match the frozen pre-change text, so a green result shows the pattern can go red.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const { readText } = require('./helpers/read-skill');
const { lineStartingWith } = require('./helpers/conformance-asserts');

const SKILLS = path.join(__dirname, '..', 'plugin', 'skills');
const DERIVATION = readText(path.join(SKILLS, 'review', 'review-effort-derivation.md'));
const MATERIALIZE = readText(path.join(SKILLS, 'flow', 'materialize.md'));

// Pre-change text, frozen as literals (the live files have since been edited).
const PRE_CHANGE_STEP_2_HEAD = '2. **Record risk/size labels.** Applies only when Input resolution resolved a spec/record number (rules 1-2) — file-path and no-argument reviews (rules 3, 7) have no record to read and go straight to step 3 below. Fetch the record\'s `risk:*`/`size:*` labels with a fresh, minimal read — independent of whether Step 1 ran (Step 1 is skipped under `ceremony-profile: fast-lane`, so this cannot assume a Step 1 fetch happened), per `work-backend`:';
const PRE_CHANGE_RISK_ROW = '| `risk` | Audit snapshot (preserved in the committed file; no active mechanical reader today) |';

function assertClaimPinned(text, pre, pattern, message) {
  assert.match(text, pattern, message);
  assert.doesNotMatch(pre, pattern, 'pattern must NOT match the pre-change text (proves it can go red)');
}

test('AC3.1: review effort step 2 names the run spec header ahead of the gh issue view block', () => {
  const start = DERIVATION.indexOf('2. **Record risk/size labels.**');
  const ghAt = DERIVATION.indexOf('gh-read.js" issue {n} --json labels');
  assert.ok(start > -1 && ghAt > start, 'step 2 and its gh read must both exist, in order');
  const head = DERIVATION.slice(start, ghAt);
  const pre = PRE_CHANGE_STEP_2_HEAD;
  assertClaimPinned(head, pre, /`\$PIPELINE_RUN_DIR`/, 'names the run dir');
  assertClaimPinned(head, pre, /`\{run-dir\}\/work\/\{n\}-spec\.md`/, 'names the materialized spec');
  assertClaimPinned(head, pre, /`risk:`\/`size:` lines/, 'names the header lines');
  assertClaimPinned(head, pre, /standalone `\/review #N`/, 'fresh read stays for standalone review');
});

test('AC3.1: materialize.md risk row names review\'s effort tier as its reader', () => {
  const row = lineStartingWith(MATERIALIZE, '| `risk` |');
  assert.ok(row, 'risk row must exist');
  assertClaimPinned(row, PRE_CHANGE_RISK_ROW, /review-effort-derivation\.md/, 'names the reader');
  assert.doesNotMatch(row, /no active mechanical reader/, 'stale "no reader" claim must be gone');
});
