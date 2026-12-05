'use strict';
// Pins #6697 — init Step 9 compares the local branch with the owner's default branch before creating
// the repo — a prose test per skill-prose-conformance-tests: each clause is a [pattern, fact] pair,
// and assertEachPatternGoesRed proves each pin turns red when its own clause is removed.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { readText } = require('./helpers/read-skill');
const { missingFactsOf, assertEachPatternGoesRed } = require('./helpers/conformance-asserts');

const read = (relPath) => readText(path.join(__dirname, '..', relPath));

function slice(text, startMarker, endMarker) {
  const start = text.indexOf(startMarker);
  const end = endMarker === undefined ? text.length : text.indexOf(endMarker);
  assert.notEqual(start, -1, `marker not found: ${startMarker}`);
  assert.notEqual(end, -1, `marker not found: ${endMarker}`);
  assert.ok(start < end, `${startMarker} must come before ${endMarker}`);
  return text.slice(start, end);
}

const STEP = read('plugin/skills/init/bootstrap/step-09-establish-github-remote.md');
const SKILL = read('plugin/skills/init/SKILL.md');

const SUB_5A = slice(STEP, '**5a. Align the branch name.**', '**6. Final confirmation.**');
const SUB_6 = slice(STEP, '**6. Final confirmation.**', '**7. Execute.**');
const SUB_7 = slice(STEP, '**7. Execute.**', '**8. Downstream effect.**');
const FAILURE_TABLE = slice(STEP, '**Failure handling summary:**');
const STEP9_SUMMARY = slice(SKILL, '### Step 9: Establish GitHub Remote (Optional)', '### Step 10');

const SUB_5A_FACTS = [
  [/gh api orgs\/\{owner\} --jq '\.default_repository_branch \/\/ empty'/, 'AC1.1: org default lookup'],
  [/personal account, or an org call that fails or prints nothing, uses `main`/, 'AC1.1: main fallback for a personal account or unreadable org default'],
  [/Rename to '\{default\}' \(Recommended\)[\s\S]*?Keep '\{current\}'/, 'AC2.1: rename option first and Recommended'],
  [/"The new repo's default branch will be '\{current\}'\."/, 'AC2.2: keep option'],
  [/When `\{current\}` equals `\{default\}`, ask nothing/, 'AC3.1: no question when names match'],
  [/`git symbolic-ref --short HEAD`; a non-zero exit \(detached HEAD\) skips this sub-step silently/, 'AC3.1: detached HEAD skips 5a'],
  [/`git show-ref --verify --quiet refs\/heads\/\{default\}`[^\n]*A local branch '\{default\}' already exists, so '\{current\}' stays the branch to push\./, 'AC3.2: existing default branch prints notice'],
  [/The rename is held, not acted on: sub-step 7 runs it/, 'AC4.1: rename deferred to sub-step 7'],
  [/Cancel at sub-step 6 leaves the branch untouched/, 'AC4.2: Cancel changes nothing'],
  [/only letters, digits, `\.`, `_`, `\/` and `-`, and no leading `-`\. A name that fails skips this sub-step with no question/, 'review 3b: branch names are checked before any command'],
  [/A create that fails after the rename \(sub-step 7's return to sub-step 3 or 4\) keeps it/, 'review 3c: a failed create keeps the rename'],
];
const SUB_6_FACTS = [
  [/", pushing branch '\{branch\}'"/, 'AC7.1: confirmation names the branch'],
  [/on a detached HEAD \(5a skipped\)[^\n]*", pushing the current commit"/, 'AC7.1: detached HEAD push clause'],
];
const SUB_7_FACTS = [
  [/^git symbolic-ref HEAD refs\/heads\/\{default\}$/m, 'AC5.1: unborn branch uses symbolic-ref'],
  [/Any other exit \(an unborn branch, where `git branch -m` is unreliable\)/, 'AC5.1: non-zero rev-parse HEAD routes to symbolic-ref'],
  [/A failed rename reports its stderr, ends Step 9, and creates no repo/, 'AC6.1: failed rename ends Step 9 with no repo'],
  [/re-runs sub-step 5a for the new owner against the branch's current name/, 'AC8.1: returning to sub-step 3 re-runs 5a'],
];
const FAILURE_FACTS = [
  [/^\| Detached HEAD[^\n]*$/m, 'AC9.1: detached HEAD row'],
  [/^\| Owner default branch unreadable[^\n]*$/m, 'AC9.1: owner default unreadable row'],
  [/^\| Branch rename fails[^\n]*$/m, 'AC9.1: rename fails row'],
  [/^\| Branch name fails the character check[^\n]*$/m, 'review 3b: character-check failure row'],
];
const SUMMARY_FACTS = [
  [/first offering to rename a local branch that differs from the owner's default/, 'AC10.1: Step 9 summary mentions the branch-name offer'],
];

function pinsHold(text, facts) {
  const missing = missingFactsOf(facts);
  assert.deepEqual(missing(text), []);
  assertEachPatternGoesRed(text, facts, missing);
}

test('AC1-AC4: sub-step 5a states each clause once, and each pin goes red alone', () => pinsHold(SUB_5A, SUB_5A_FACTS));
test('AC7.1: sub-step 6 names the branch it pushes', () => pinsHold(SUB_6, SUB_6_FACTS));
test('AC5.1, AC6.1, AC8.1: sub-step 7 clauses', () => pinsHold(SUB_7, SUB_7_FACTS));
test('AC9.1: the failure table has a row per new condition', () => pinsHold(FAILURE_TABLE, FAILURE_FACTS));
test('AC10.1: the init SKILL.md Step 9 paragraph mentions the branch-name offer', () => pinsHold(STEP9_SUMMARY, SUMMARY_FACTS));

function assertOneQuestion(sub5a) {
  assert.equal(sub5a.split('AskUserQuestion').length - 1, 1, '5a must ask exactly one AskUserQuestion');
}

test('AC2.1: sub-step 5a asks exactly one question', () => {
  assertOneQuestion(SUB_5A);
});

test('AC2.1: the one-question check goes red when 5a gains a second AskUserQuestion', () => {
  const mutated = `${SUB_5A}\nThen call \`AskUserQuestion\` again.\n`;
  assert.notEqual(mutated, SUB_5A);
  assert.throws(() => assertOneQuestion(mutated), /5a must ask exactly one AskUserQuestion/);
});

const RENAME_FENCE = '```bash\ngit branch -m {current} {default}\n```';
function assertRenameBeforeCreate(sub7) {
  const rename = sub7.indexOf('git branch -m {current} {default}');
  const create = sub7.indexOf('gh repo create "{owner}');
  assert.ok(rename !== -1 && create !== -1 && rename < create, 'rename must precede gh repo create');
}

test('AC4.1: the rename runs before gh repo create', () => {
  assertRenameBeforeCreate(SUB_7);
});

test('AC4.1: the ordering check goes red when the rename moves after gh repo create', () => {
  assert.ok(SUB_7.includes(RENAME_FENCE), 'rename fence must be its own plain command');
  const mutated = `${SUB_7.replace(RENAME_FENCE, '')}\n${RENAME_FENCE}\n`;
  assert.notEqual(mutated, SUB_7);
  assert.throws(() => assertRenameBeforeCreate(mutated), { message: 'rename must precede gh repo create' });
});
