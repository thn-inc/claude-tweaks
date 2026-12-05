// tests/conflict-resolution-ci-verdict-conformance.test.js — #6656: a conflict resolution pushes
// first and takes the suite's verdict from CI. merge mode's `## Conflict` and close-out update's
// steps 1, 4 and 5 run the scoped invocation on the pushed head; a whole-suite `--local` run is
// kept only for the exit-3 re-run (CI cannot answer) and the no-ci-source path. Plain facts go
// through missingFactsOf / assertEachPatternGoesRed; the order, count and absence facts are
// checks, each proven red by planting its violation in a copy of the live text.
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { readText } = require('./helpers/read-skill');
const { missingFactsOf, assertEachPatternGoesRed, sectionOf } = require('./helpers/conformance-asserts');

const ROOT = path.join(__dirname, '..');
const MERGE_MODE = path.join(ROOT, 'plugin', 'skills', 'wrap-up', 'merge-mode.md');
const CLOSE_OUT_UPDATE = path.join(ROOT, 'plugin', 'skills', 'dispatch', 'close-out-update.md');

const SCOPED = '--scope .claude-tweaks/verify-scope.json';
const countOf = (text, needle) => text.split(needle).length - 1;
const lineStarting = (text, prefix) => text.split('\n').find((line) => line.startsWith(prefix)) || '';

// One numbered step of close-out-update.md, `\n{n}. **` to `\n{n+1}. **`.
function stepSpan(text, n) {
  const start = text.indexOf(`\n${n}. **`);
  assert.ok(start >= 0, `close-out-update.md step ${n} not found`);
  const end = text.indexOf(`\n${n + 1}. **`, start + 1);
  return text.slice(start, end < 0 ? undefined : end);
}

const checkFacts = (text, facts, label) => {
  const missing = missingFactsOf(facts);
  assert.deepEqual(missing(text), [], `${label} must state every fact (#6656)`);
  assertEachPatternGoesRed(text, facts, missing);
};

// Each check: [id, (text) => boolean]. Each plant: [id, from, to] — replacing `from` with `to`
// in the live text must fail exactly check `id`.
function checkPlants(text, checks, plants, label) {
  const failing = (t) => checks.filter(([, ok]) => !ok(t)).map(([id]) => id);
  assert.deepEqual(failing(text), [], `${label}: every check holds on the live text (#6656)`);
  for (const [id, from, to] of plants) {
    assert.ok(text.includes(from), `${label}: plant anchor for ${id} not found — the proof cannot discriminate`);
    assert.deepEqual(failing(text.replace(from, to)), [id], `${label}: planting the ${id} violation must fail exactly that check`);
  }
  assert.deepEqual([...new Set(plants.map(([id]) => id))].sort(), checks.map(([id]) => id).sort(), `${label}: every check has a plant`);
}

// ---- AC1.1: merge mode's Conflict section ----

const CI_BULLET = '- Stage the result. With a `ci` block';
const NO_CI_BULLET = '- With no ci source';
const OLD_SENTENCE = 'the resolved merge is not pushed, so the PR\'s CI cannot answer for it';

const MERGE_FACTS = [
  [/With a `ci` block in `\.claude-tweaks\/verify-scope\.json` naming the suite, commit and push/, 'the ci path commits and pushes'],
  [/then a standalone `cd "\{worktree-path\}"` \(never chained: `verify\.js` checks only the checkout it runs from and refuses a `--cwd` in another checkout, #3799\), then the scoped invocation: `node "\$\{CLAUDE_PLUGIN_ROOT\}\/bin\/verify\.js" --scope \.claude-tweaks\/verify-scope\.json --integration-branch \{integration-branch\} --run "\$PIPELINE_RUN_DIR"`/, 'the scoped invocation from the resolved checkout, entered by a standalone cd'],
  [/No whole suite runs on this machine/, 'no local whole suite on the ci path'],
  [/follows `test\/verification\.md`'s Push first paragraph: exit 3 re-runs it once with `--local`, logging that CI cannot answer for that suite/, 'exit 3 re-runs once with --local, reason CI cannot answer'],
  [/The resolution is unverified until CI's verdict on that head is read/, 'unverified until CI answers'],
  [/With no ci source \(no declaration, no `ci` block, or no source for the suite\)/, 'the no-ci-source path is named'],
  [/with `--local` \(no ci source answers for it, and under `localRuns` an unscoped run needs `--local`\)/, 'the no-ci-source --local states no ci source'],
  [/Red after the push \(the ci path\): report `pending-review`, reason `red-suite`, naming the failing suites, with the PR ready; nothing is reset or force-pushed/, 'red after the push reports red-suite, no reset'],
];

const MERGE_CHECKS = [
  ['push-before-scoped', (s) => {
    const bullet = lineStarting(s, CI_BULLET);
    const push = bullet.indexOf('push origin {branch}');
    return push >= 0 && bullet.indexOf(SCOPED) > push;
  }],
  ['ci-path-one-local', (s) => countOf(lineStarting(s, CI_BULLET), '--local') === 1],
  ['old-sentence-absent', (s) => !s.includes(OLD_SENTENCE)],
];
const MERGE_PLANTS = [
  ['push-before-scoped', 'commit and push (`git -C "{worktree-path}" push origin {branch}`', 'commit (`git -C "{worktree-path}" commit`'],
  ['ci-path-one-local', 'No whole suite runs on this machine.', 'Then run the whole suite with `--local`.'],
  ['old-sentence-absent', 'No whole suite runs on this machine.', `No whole suite runs on this machine; ${OLD_SENTENCE}.`],
];

test('AC1.1: merge mode\'s Conflict section pushes before the scoped verify and starts no local whole suite when a ci source exists', () => {
  const section = sectionOf(readText(MERGE_MODE), '## Conflict');
  assert.ok(lineStarting(section, CI_BULLET), 'the ci-path bullet is missing');
  assert.ok(lineStarting(section, NO_CI_BULLET), 'the no-ci-source bullet is missing');
  checkFacts(section, MERGE_FACTS, 'merge-mode.md "## Conflict"');
  checkPlants(section, MERGE_CHECKS, MERGE_PLANTS, 'merge-mode.md "## Conflict"');
});

// ---- AC1.2: close-out update's steps 1, 4 and 5 ----

const STEP4_FACTS = [
  [/\*\*With a ci source\*\* — a `ci` block in `\.claude-tweaks\/verify-scope\.json` naming the suite — the head is pushed first: on `DIRTY`, or a resume holding commits the PR lacks, run step 5's marker-then-push now/, 'the ci path runs step 5 marker-then-push first'],
  [/on `BEHIND` `gh pr update-branch` already put the update on GitHub, so nothing is pushed: run it on the server-updated head pinned at step 2/, 'BEHIND on the ci path verifies the server-updated head, nothing pushed'],
  [/`node "\$\{CLAUDE_PLUGIN_ROOT\}\/bin\/verify\.js" --scope \.claude-tweaks\/verify-scope\.json --integration-branch \{base\}`/, 'the scoped invocation'],
  [/follows `test\/verification\.md`'s Push first paragraph: exit 3 re-runs it once with `--local`, reporting that CI cannot answer for that suite/, 'exit 3 re-runs once with --local, reason CI cannot answer'],
  [/\*\*With no ci source\*\* \(no declaration, no `ci` block, or no source for the suite\)/, 'the no-ci-source path is named'],
  [/before any push \(no ci source answers for the unpushed head, and under `localRuns` an unscoped run needs `--local`\)/, 'the no-ci-source --local states no ci source'],
  [/Continue only when `verifiedHead` is true and the stamp's `sha` equals `git -C \{wt\} rev-parse HEAD` \(on the ci path, the pushed head\)/, 'the gate reads verifiedHead at the pushed head'],
  [/on the no-ci-source path only, `scope` is `full`/, 'scope is full only on the no-ci-source path'],
];

const CLOSE_OUT_CHECKS = [
  ['push-before-scoped', (t) => {
    const s = stepSpan(t, 4);
    const push = s.indexOf('run step 5\'s marker-then-push now');
    return push >= 0 && s.indexOf(SCOPED) > push;
  }],
  ['ci-path-one-local', (t) => {
    const s = stepSpan(t, 4);
    const ciPath = s.slice(s.indexOf('**With a ci source**'), s.indexOf('**With no ci source**'));
    return countOf(ciPath, '--local') === 1;
  }],
  ['step5-noop', (t) => stepSpan(t, 5).includes('On the ci path this already ran at step 4 — a no-op here (already pushed at step 4).')],
  ['offer-not-unconditional', (t) => {
    const s = stepSpan(t, 1);
    return !s.includes('merges `origin/{base}` in, runs the full suite, pushes') && s.includes('takes the suite\'s verdict from CI');
  }],
];
const CLOSE_OUT_PLANTS = [
  ['push-before-scoped', 'run step 5\'s marker-then-push now', 'run step 5\'s marker-then-push after the verify'],
  ['ci-path-one-local', 'no whole suite runs on this machine;', 'the whole suite runs with `--local` too;'],
  ['step5-noop', 'On the ci path this already ran at step 4 — a no-op here (already pushed at step 4).', ''],
  ['offer-not-unconditional', 'merges `origin/{base}` in, pushes it and takes the suite\'s verdict from CI', 'merges `origin/{base}` in, runs the full suite, pushes'],
];

test('AC1.2: close-out update\'s Verify step pushes first and gates on verifiedHead at the pushed head', () => {
  const text = readText(CLOSE_OUT_UPDATE);
  checkFacts(stepSpan(text, 4), STEP4_FACTS, 'close-out-update.md step 4');
  checkPlants(text, CLOSE_OUT_CHECKS, CLOSE_OUT_PLANTS, 'close-out-update.md');
});
