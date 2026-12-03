'use strict';
const { test } = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { readText } = require('./helpers/read-skill');

const ROOT = path.join(__dirname, '..');
const read = (rel) => readText(path.join(ROOT, rel));

// #2430: a bare-drain firing never closed the run directory it resolved at
// Step 1, and never re-ran reconcile once its own dispatched groups' PRs had
// merged -- both surfaced later as stale-run/orphaned-worktree notices for a
// future session to discover instead of being cleaned up by the firing that
// produced them.

test('#2430: Step 1 tracks whether $RUN_ID was minted or adopted, for the drain-termination cleanup to read', () => {
  const t = read('plugin/skills/dispatch/SKILL.md');
  const step1 = t.slice(t.indexOf('### Step 1: Resolve'), t.indexOf('### Step 2:'));
  assert.match(step1, /Note which resolution step actually fired \(#2430\)/);
  assert.match(step1, /\*\*minted\*\*/);
  assert.match(step1, /\*\*adopted\*\*/);
  assert.match(step1, /a still-running sibling session minted and still owns/);
});

test('#2430: the drain loop closes a minted run dir at termination, skips (and reports the skip for) an adopted one, and never adds an AskUserQuestion', () => {
  const t = read('plugin/skills/dispatch/SKILL.md');
  const section = t.slice(t.indexOf('At loop termination'), t.indexOf('**`next` (deprecated alias'));
  assert.match(section, /If Step 1 minted `\$RUN_ID`/);
  assert.match(section, /close-run --run "\$RUN_ID"/);
  assert.match(section, /An adopted directory is left alone and the skip is reported/);
  assert.match(section, /never an `AskUserQuestion`/);
});

test('#2430/AC5.1/AC5.2: drain termination re-runs a scoped reconcile a second time so merged-PR worktrees from this firing are reaped, not left for a future SessionStart; Step 2\'s own call stays unscoped', () => {
  const t = read('plugin/skills/dispatch/SKILL.md');
  const section = t.slice(t.indexOf('At loop termination'), t.indexOf('**`next` (deprecated alias'));
  assert.match(section, /run `node "\$\{CLAUDE_PLUGIN_ROOT\}\/bin\/hooks\.js" reconcile --checks mirror,release,archive,reap,ledger-residue` a second time/);
  assert.match(section, /same generous timeout as Step 2's call/);
  assert.match(section, /reaped now rather than left for a future session's SessionStart hook to discover/);
  // AC5.2: the pre-queue-pull reconcile call lives in Step 2 (Step 1 is run-id resolution) and
  // stays unscoped -- narrowing it risks skipping a check the queue pull needs.
  const queuePullStep = t.slice(t.indexOf('### Step 2: Pull'), t.indexOf('### Step 3:'));
  assert.match(queuePullStep, /hooks\.js" reconcile --json/);
  assert.doesNotMatch(queuePullStep, /hooks\.js" reconcile[^`]*--checks/);
  // Step 2's own first reconcile call (the queue-pull one) stays as-is -- this is additive, not a replacement.
  // Scope is Steps 1-3 (the drain-termination block lives at the end of Step 3's own text,
  // before the Step 4 heading) -- not literally "Step 1" alone.
  const throughStep3 = t.slice(t.indexOf('### Step 1: Resolve'), t.indexOf('### Step 4: Mint'));
  assert.strictEqual((throughStep3.match(/hooks\.js" reconcile/g) || []).length, 2, 'exactly two reconcile call sites in Steps 1-3: Step 2\'s own call, and drain termination');
});

// #5637: a merged run's ledger leaves the integration branch on every merge path. The orderings below are claims
// a reader executes in sequence, so each adjacent pair carries a permutation control: swapping the two spans in
// a copy must make the checker fail, or the pin only proves both phrases are present.

const closeOut = read('plugin/skills/dispatch/close-out.md');
const postMerge = read('plugin/skills/_shared/pr-first-merge-post-merge.md');
const dispatchSkill = read('plugin/skills/dispatch/SKILL.md');

const between = (text, from, to) => {
  const a = text.indexOf(from);
  const b = text.indexOf(to, a + from.length);
  assert.ok(a >= 0 && b > a, `section ${JSON.stringify(from)} .. ${JSON.stringify(to)} found`);
  return text.slice(a, b);
};
const step3 = between(closeOut, '3. **Convert draft to ready', '4. **Confirmation gate');
const step7 = between(closeOut, '7. **On `merged`', '## Reporting');
const step42 = between(postMerge, '### Step 4.2: Reconcile', '## Step 5: Delete');
const drainEnd = between(dispatchSkill, 'At loop termination', '**`next` (deprecated alias');

// The errors of a sequence claim: each span (a regex) must be present once and start after the previous one.
function sequenceErrors(text, spans) {
  const errors = [];
  let at = -1;
  for (const re of spans) {
    const m = re.exec(text);
    if (!m) { errors.push(`missing ${re}`); continue; }
    if (m.index <= at) errors.push(`${re} is not after the previous span`);
    at = Math.max(at, m.index);
  }
  return errors;
}
// A copy with two spans exchanged: the text keeps both phrases and only their order changes.
function swapSpans(text, reA, reB) {
  const a = reA.exec(text);
  const b = reB.exec(text);
  assert.ok(a && b && a.index < b.index, `${reA} precedes ${reB}`);
  return text.slice(0, a.index) + b[0] + text.slice(a.index + a[0].length, b.index) + a[0] + text.slice(b.index + b[0].length);
}
function assertSequence(text, spans) {
  assert.deepStrictEqual(sequenceErrors(text, spans), []);
  for (let i = 0; i + 1 < spans.length; i += 1) {
    const permuted = swapSpans(text, spans[i], spans[i + 1]);
    assert.notStrictEqual(permuted, text, 'the permutation changes the text');
    assert.ok(sequenceErrors(permuted, spans).length > 0, `swapping ${spans[i]} and ${spans[i + 1]} must fail the check`);
  }
}

test('AC1.1: close-out takes the ledger off the branch before its CI re-read', () => {
  // Reachable for a plain `close-out #N`: the run dir is resolved first, the worktree synced to the PR head, and the
  // removal committed, then pushed, before the candidate stops; a stop on a push that never landed is the defect.
  assertSequence(step3, [
    /Resolve the run dir/,
    /checked-out branch is/,
    /fast-forward/,
    /delete-ledger --run "\{run-dir\}"/,
    /commit only the tracked/,
    /then `git -C "\{worktree\}" push origin "HEAD:\{headRefName\}"`/,
    /Stop as `stopped: CI pending` only after a push that landed/,
    /\*\*Acceptance labeling first\*\*/,
    /Step 2 \(Mark ready\)/,
    /\*\*Re-read CI after Mark ready\.\*\*/,
  ]);
  assert.match(step3, /gh pr diff \{number\} --name-only/);
  assert.match(step3, /stopped: CI pending/);
  assert.match(step3, /step 7's check is the backstop/);
  assert.match(step3, /cleanup-procedures\.md/, 'the report handling is cited, not restated');
  assert.match(step3, /failed commit or push: continue/, 'a failed commit or push continues to step 7');
});

// Each continue-path clause is pinned by its own wording, and each pin carries a removal control: deleting the clause
// from a copy of the prose must make that pin fail, or other text in step 3 satisfies it.
const CONTINUE_CLAUSES = [
  [/unless the worktree's checked-out branch is `\{headRefName\}`, skip this action/, 'a worktree on another branch is skipped'],
  [/unless its HEAD is then the PR's `headRefOid`, skip/, 'a worktree not at the PR head is skipped'],
  [/worktree from that dir's `run-state\.json`/, 'the worktree is taken from the run dir'],
  [/nothing tracked to commit, or a failed/, 'nothing tracked to commit continues'],
];
const missingClauses = (text) => CONTINUE_CLAUSES.filter(([re]) => !re.test(text)).map(([, label]) => label);
test('AC1.1: close-out step 3 states each continue-path clause, and each pin fails without its clause', () => {
  assert.deepStrictEqual(missingClauses(step3), []);
  for (const [re, label] of CONTINUE_CLAUSES) {
    const removed = step3.replace(re, '');
    assert.notStrictEqual(removed, step3, `${label}: the removal changes the text`);
    assert.deepStrictEqual(missingClauses(removed), [label], `${label}: deleting the clause fails exactly its own pin`);
  }
});

const CHECKS_RE = /reconcile --checks ([a-z,-]+)/;
const checksList = (text) => CHECKS_RE.exec(text)[1].split(',');
// The names of a --checks list, in the order written, must keep `order` as a subsequence.
function listErrors(text, order) {
  const list = checksList(text);
  return sequenceErrors(list.join(' '), order.map((n) => new RegExp(`(?<![\\w-])${n}(?![\\w-])`)));
}
function swapListNames(text, a, b) {
  const list = checksList(text);
  const swapped = list.map((n) => (n === a ? b : n === b ? a : n));
  return text.replace(CHECKS_RE, `reconcile --checks ${swapped.join(',')}`);
}
function assertListOrder(text, order) {
  assert.deepStrictEqual(listErrors(text, order), []);
  for (let i = 0; i + 1 < order.length; i += 1) {
    const permuted = swapListNames(text, order[i], order[i + 1]);
    assert.notStrictEqual(permuted, text);
    assert.ok(listErrors(permuted, order).length > 0, `swapping ${order[i]} and ${order[i + 1]} must fail the check`);
  }
}

test('close-out step 7, post-merge Step 4.2 and the drain-end call run ledger-residue after archive', () => {
  // step 7: after Section E and Section B, the scoped reconcile
  assertSequence(step7, [
    /Section E\s+\(claim release/,
    /Section B \(run-dir archival\)/,
    /reconcile --checks mirror,archive,ledger-residue/,
  ]);
  assertListOrder(step7, ['mirror', 'archive', 'ledger-residue']);
  assertListOrder(step42, ['mirror', 'release', 'archive', 'ledger-residue']);
  assert.deepStrictEqual(checksList(drainEnd), ['mirror', 'release', 'archive', 'reap', 'ledger-residue']);
  assertListOrder(drainEnd, ['mirror', 'release', 'archive', 'reap', 'ledger-residue']);
});

test('Arm now follows the run-dir re-resolution, and takes the resolved path, in post-merge Step 4.2 and close-out step 7', () => {
  // Arm now's ci-gate-record call writes decisions.md under its `--run`: archive may already have moved the run dir,
  // so it must come after the path is resolved and name it (the archive path when archived).
  assertSequence(step42, [
    /Resolve where this run lives after the reconcile call/,
    /targets that resolved path\./,
    /`ledger-residue` runs after `archive`/,
    /\*\*Arm now\*\*/,
    /Decide whether \*\*this run\*\* is that stuck run/,
  ]);
  assert.match(step42, /\*\*Arm now\*\* on that PR, its `--run` naming the path resolved above \(the archive path when reconcile archived this run, never the moved `\$PIPELINE_RUN_DIR`\)/);
  assertSequence(step7, [
    /Section B \(run-dir archival\)/,
    /\*\*Arm now\*\* on that PR, its `--run` naming/,
    /re-resolved after that reconcile in every case/,
    /pipelines\/archive\/\{run-id\}\/` once Section B or the reconcile's `archive` check moved the run/,
  ]);
});

test('the unscoped call defers ledger-residue while the scoped sweeps name it, and the removal PR follows tidy\'s Arm now', () => {
  // The unscoped call still defers ledger-residue to the background pass (bin/hooks.js CLI_DEFERRED_CHECKS); these
  // scoped calls name it, which is what makes it run now.
  assert.match(step42, /hands[^]*ledger-residue[^]*to the background pass/);
  assert.match(drainEnd, /defers[^;]*ledger-residue/);
  for (const [label, text] of [['close-out step 7', step7], ['post-merge Step 4.2', step42], ['drain end', drainEnd]]) {
    assert.match(text, /housekeeping-auto-merge/, label);
    assert.match(text, /\*\*Arm now\*\*/, label);
    assert.match(text, /tidy\/step-7-5-worktree-always\.md/, label);
    assert.doesNotMatch(text, /reconcile[^.]*\b(?:merges|arms)\b/, `${label}: reconcile never merges or arms`);
    assert.match(text, /report[^.]*kept ledger|kept ledger[^.]*report/, `${label}: a kept ledger's reason is reported`);
  }
});
