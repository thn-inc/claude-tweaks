'use strict';
// #4184: refine 5a validates each story at its resolved_url, citing qa-prompts.md's rewrite step, never the raw story.url.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { readText } = require('./helpers/read-skill');

const QA_PROMPTS = 'plugin/skills/test/qa-prompts.md';
const REFINE = 'plugin/skills/stories/refine.md';
const REWRITE_STEP = "Resolve each story's dispatch URL against `APP_URL`";
const QA_CITE = "`qa-prompts.md` in the `/claude-tweaks:test` skill's directory";

function read(rel) {
  return readText(path.join(__dirname, '..', rel));
}

function between(text, startLiteral, endLiteral) {
  const start = text.indexOf(startLiteral);
  if (start === -1) throw new Error(`start literal not found: ${startLiteral}`);
  const end = text.indexOf(endLiteral, start + startLiteral.length);
  if (end === -1) throw new Error(`end literal not found after start: ${endLiteral}`);
  return text.slice(start, end);
}

// Each mutation must fail the one assertion it targets (matched by its message), not any assertion.
function expectRed(assertFn, original, mutated, message) {
  assert.notEqual(mutated, original, `mutation is not a no-op: ${message}`);
  assert.throws(() => assertFn(mutated), { message }, `reverting did not fail "${message}"`);
}

const without = (text, literal) => text.split(literal).join('');

function assertQaPromptsSource(text) {
  assert.ok(text.includes(REWRITE_STEP), 'qa-prompts.md names the rewrite step');
  assert.match(text, /compute `resolved_url`/, 'qa-prompts.md computes resolved_url');
}

function assertRefine5a(section) {
  assert.ok(!section.includes('<story.url>'), 'refine 5a never uses a raw <story.url>');
  assert.ok(section.includes(REWRITE_STEP), 'refine 5a cites the qa-prompts rewrite step by name');
  assert.ok(section.includes(QA_CITE), 'refine 5a names qa-prompts.md');
  assert.ok(section.includes('`resolved_url`'), 'refine 5a names resolved_url');
  assert.ok(section.includes('open <resolved_url>'), 'refine 5a opens resolved_url');
  assert.ok(section.includes('goto <resolved_url>'), 'refine 5a re-navigates to resolved_url');
}

function assertRefine5b(section) {
  assert.ok(section.includes("Re-open the story's `resolved_url`"), 'refine 5b re-opens resolved_url');
  assert.ok(!section.includes("Re-open the story's URL"), 'refine 5b never re-opens the raw story URL');
}

// #4229: navigate steps follow qa-prompts.md, and a skipped story is not validated.
const NAVIGATE_STEP = "Resolve every `navigate` step's URL the same way";
const NOT_VALIDATED = '`unresolved-secondary-origin` is **not validated**, neither a pass nor a fail';
const NO_LOCATOR = '**`navigate` step:** no locator check.';
const GOTO_TARGET = 'goto <resolved target>';
const GOTO_FAILED = 'If the `goto` fails, record: `{ storyId, stepIndex, issue: "action_failed", action, error }`';
const FRESH_SNAPSHOT = 'Then take a fresh snapshot.';
const VERIFY_AFTER = 'then the verify assertion';
const SKIP_LOG = 'Refinement: {N} stories not validated (unresolved-secondary-origin): {ids}';
const COUNT_RULE = '{N} counts only stories actually validated';
const KEEPS_TAG = 'A story not validated (step 2) keeps its existing `needs-review` tag';

function assertQaPromptsNavigate(text) {
  assert.ok(text.includes(NAVIGATE_STEP), 'qa-prompts.md names the navigate section');
}

function assertRefineNavigate(section) {
  assert.ok(section.includes(NAVIGATE_STEP), 'refine 5a cites the qa-prompts navigate section by name');
  assert.ok(!/loopback/i.test(section), 'refine 5a does not restate the navigate classification');
  assert.ok(section.includes(NO_LOCATOR), 'refine 5a skips the locator check on navigate');
  assert.ok(section.includes(GOTO_TARGET), 'refine 5a runs goto at the resolved target');
  assert.ok(section.includes(GOTO_FAILED), 'refine 5a records a failed goto as action_failed');
  assert.ok(section.includes(FRESH_SNAPSHOT), 'refine 5a snapshots after goto');
  assert.ok(section.includes(VERIFY_AFTER), 'refine 5a evaluates verify on a navigate step');
  assert.ok(section.includes(NOT_VALIDATED), 'refine 5a marks a secondary-origin story not validated');
  assert.ok(section.includes('open no session for it'), 'refine 5a opens no session for a skipped story');
  assert.ok(section.includes('add nothing to FAILURES'), 'refine 5a keeps a skipped story out of FAILURES');
  assert.ok(section.includes('no step 5b correction'), 'refine 5a gives a skipped story no correction');
  assert.ok(section.includes('no `needs-review` tag'), 'refine 5a gives a skipped story no needs-review tag');
  assert.ok(section.includes(SKIP_LOG), 'refine 5a logs the skip count, reason and ids');
}

function assertRefineCount(section) {
  assert.ok(section.includes(COUNT_RULE), 'refine 5b counts only validated stories');
}

function assertRefine7a(section) {
  assert.ok(section.includes(KEEPS_TAG), 'refine 7a keeps the tag on a story not validated');
}

// Matches single-quoted messages only, so an assertion message containing an apostrophe is skipped here;
// the coverage deepEqual below then fails loudly on the mismatch, so keep messages apostrophe-free.
function declaredMessages() {
  const source = readText(__filename);
  return [...source.matchAll(/^\s+assert\.(?:ok|match)\(.*, '([^']+)'\);$/gm)].map((m) => m[1]);
}

test('AC1, AC2: refine 5a and 5b cite the qa-prompts.md resolved_url rewrite by name and open resolved_url', () => {
  const refine = read(REFINE);
  assertQaPromptsSource(read(QA_PROMPTS));
  assertRefine5a(between(refine, '## 5a.', '## 5b.'));
  assertRefine5b(between(refine, '## 5b.', '## 5c.'));
});

test('#4229: refine follows navigate steps and leaves a secondary-origin story not validated', () => {
  const refine = read(REFINE);
  assertQaPromptsNavigate(read(QA_PROMPTS));
  assertRefineNavigate(between(refine, '## 5a.', '## 5b.'));
  assertRefineCount(between(refine, '## 5b.', '## 5c.'));
  assertRefine7a(between(refine, '7a. **Tag self-heal:**', '\n8. '));
});

test('AC3: every refine and qa-prompts assertion goes red on its own prose, matched by its own message', () => {
  const qa = read(QA_PROMPTS);
  const refine = read(REFINE);
  const s5a = between(refine, '## 5a.', '## 5b.');
  const s5b = between(refine, '## 5b.', '## 5c.');
  const s7a = between(refine, '7a. **Tag self-heal:**', '\n8. ');
  const table = [
    ['qa-prompts.md names the navigate section', assertQaPromptsNavigate, qa, (t) => without(t, NAVIGATE_STEP)],
    ['refine 5a cites the qa-prompts navigate section by name', assertRefineNavigate, s5a, (t) => without(t, NAVIGATE_STEP)],
    ['refine 5a does not restate the navigate classification', assertRefineNavigate, s5a, (t) => `${t}\nOther loopback origin, worktree run.\n`],
    ['refine 5a skips the locator check on navigate', assertRefineNavigate, s5a, (t) => without(t, NO_LOCATOR)],
    ['refine 5a runs goto at the resolved target', assertRefineNavigate, s5a, (t) => without(t, GOTO_TARGET)],
    ['refine 5a records a failed goto as action_failed', assertRefineNavigate, s5a, (t) => without(t, GOTO_FAILED)],
    ['refine 5a snapshots after goto', assertRefineNavigate, s5a, (t) => without(t, FRESH_SNAPSHOT)],
    ['refine 5a evaluates verify on a navigate step', assertRefineNavigate, s5a, (t) => without(t, VERIFY_AFTER)],
    ['refine 5a marks a secondary-origin story not validated', assertRefineNavigate, s5a, (t) => without(t, NOT_VALIDATED)],
    ['refine 5a opens no session for a skipped story', assertRefineNavigate, s5a, (t) => without(t, 'open no session for it')],
    ['refine 5a keeps a skipped story out of FAILURES', assertRefineNavigate, s5a, (t) => without(t, 'add nothing to FAILURES')],
    ['refine 5a gives a skipped story no correction', assertRefineNavigate, s5a, (t) => without(t, 'no step 5b correction')],
    ['refine 5a gives a skipped story no needs-review tag', assertRefineNavigate, s5a, (t) => without(t, 'no `needs-review` tag')],
    ['refine 5a logs the skip count, reason and ids', assertRefineNavigate, s5a, (t) => without(t, SKIP_LOG)],
    ['refine 5b counts only validated stories', assertRefineCount, s5b, (t) => without(t, COUNT_RULE)],
    ['refine 7a keeps the tag on a story not validated', assertRefine7a, s7a, (t) => without(t, KEEPS_TAG)],
    ['qa-prompts.md names the rewrite step', assertQaPromptsSource, qa, (t) => without(t, REWRITE_STEP)],
    ['qa-prompts.md computes resolved_url', assertQaPromptsSource, qa, (t) => without(t, 'compute `resolved_url`')],
    ['refine 5a never uses a raw <story.url>', assertRefine5a, s5a, (t) => `${t}\n\`playwright-cli open <story.url>\`\n`],
    ['refine 5a cites the qa-prompts rewrite step by name', assertRefine5a, s5a, (t) => without(t, REWRITE_STEP)],
    ['refine 5a names qa-prompts.md', assertRefine5a, s5a, (t) => without(t, QA_CITE)],
    ['refine 5a names resolved_url', assertRefine5a, s5a, (t) => without(t, '`resolved_url`')],
    ['refine 5a opens resolved_url', assertRefine5a, s5a, (t) => without(t, 'open <resolved_url>')],
    ['refine 5a re-navigates to resolved_url', assertRefine5a, s5a, (t) => without(t, 'goto <resolved_url>')],
    ['refine 5b re-opens resolved_url', assertRefine5b, s5b, (t) => without(t, "Re-open the story's `resolved_url`")],
    ['refine 5b never re-opens the raw story URL', assertRefine5b, s5b, (t) => `${t}\nRe-open the story's URL in a fresh session.\n`],
  ];
  const asserted = [...new Set(table.map(([message]) => message))];
  assert.deepEqual(asserted.sort(), [...new Set(declaredMessages())].sort(), 'the table covers exactly the assertions the helpers declare');
  for (const [message, assertFn, original, mutate] of table) {
    expectRed(assertFn, original, mutate(original), message);
  }
});
