'use strict';

// #6658 AC3.1: the skill text no longer asks for a fresh `gh issue view` of the run's own record
// where the run already holds it. Each claim is proved twice [IL-105]: it matches the live prose and
// does NOT match the frozen pre-change text, so a green result shows the pattern can go red.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const { readText } = require('./helpers/read-skill');
const { lineStartingWith } = require('./helpers/conformance-asserts');

const SKILLS = path.join(__dirname, '..', 'plugin', 'skills');
const EXPRESS_LANE = readText(path.join(SKILLS, '_shared', 'express-lane.md'));
const DERIVATION = readText(path.join(SKILLS, 'review', 'review-effort-derivation.md'));
const MATERIALIZE = readText(path.join(SKILLS, 'flow', 'materialize.md'));

// Pre-change text, frozen as literals (the live files have since been edited).
const PRE_CHANGE_EDIT_LINE = '2. **Edit.** Read the record (`gh issue view {n} --json number,title,body,labels`), then edit only its `### Key Files` and test files.';
const PRE_CHANGE_STEP_2_HEAD = '2. **Record risk/size labels.** Applies only when Input resolution resolved a spec/record number (rules 1-2) — file-path and no-argument reviews (rules 3, 7) have no record to read and go straight to step 3 below. Fetch the record\'s `risk:*`/`size:*` labels with a fresh, minimal read — independent of whether Step 1 ran (Step 1 is skipped under `ceremony-profile: fast-lane`, so this cannot assume a Step 1 fetch happened), per `work-backend`:';
const PRE_CHANGE_RISK_ROW = '| `risk` | Audit snapshot (preserved in the committed file; no active mechanical reader today) |';

function assertClaimPinned(text, pre, pattern, message) {
  assert.match(text, pattern, message);
  assert.doesNotMatch(pre, pattern, 'pattern must NOT match the pre-change text (proves it can go red)');
}

const editLine = lineStartingWith(EXPRESS_LANE, '2. **Edit.**');

test('AC3.1: express-lane step 2 reads the entry\'s own record read, fresh read only as fallback', () => {
  assert.ok(editLine, 'step 2 Edit line must exist');
  assertClaimPinned(editLine, PRE_CHANGE_EDIT_LINE, /Step 1's Resolution/, 'names /flow Step 1 Resolution read');
  assertClaimPinned(editLine, PRE_CHANGE_EDIT_LINE, /Task brief's record body/, 'names /dispatch Task brief record body');
  assertClaimPinned(editLine, PRE_CHANGE_EDIT_LINE, /`gh issue view \{n\} --json number,title,body` is only for an entry that holds neither/, 'fresh read is the fallback');
  assert.doesNotMatch(editLine, /Read the record \(`gh issue view/, 'unconditional fresh read must be gone');
});

test('AC3.1: review effort step 2 names the run spec header ahead of the gh issue view block', () => {
  const start = DERIVATION.indexOf('2. **Record risk/size labels.**');
  const ghAt = DERIVATION.indexOf('gh issue view {n} --json labels');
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
