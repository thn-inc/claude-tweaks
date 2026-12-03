'use strict';
// #3595 D1: wrap-up's item 2 unlinks the run's open-items ledger but never
// commits it, so under pr-first the deletion reaches the branch only after
// gh pr merge has squashed the remote head. Item 2 (delete, commit) therefore
// runs at review-console.md's On approval step 13 — after the ledger's last
// writers (steps 7 and 11) and step 12's commit. #3813 moved the push and the
// merge out of step 13 into execution-and-verification.md's Branch finish,
// after the execution step's own commit and phase-exit push. #5637: item 2 runs delete-ledger whatever the
// ledger holds (open rows move it to the run directory), commits on deleted or relocated, and the verb logs
// the one item-2 line.
const { test } = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { readText } = require('./helpers/read-skill');
const { missingFactsOf, assertEachPatternGoesRed } = require('./helpers/conformance-asserts');

const SKILLS = path.join(__dirname, '..', 'plugin', 'skills');
const readRaw = (rel) => readText(path.join(SKILLS, rel));
const read = (rel) => readRaw(rel).replace(/\s+/g, ' ');

const ITEM2_PARA = "**Item 2 lands before item 4's merge (#3595).**";
const STEP11 = '11. Write `verify-expectations.json`';
const STEP12 = '12. Commit with a wrap-up message';
const STEP13 = '13. **Ledger close-out (`pr-first`, #3595, #3813).**';
const MERGE = "runs `_shared/pr-first-merge.md`'s procedure";
const FINISH = '**Branch finish (`worktree` mode, `integration-model: pr-first`, #3813).**';
const EXEC_COMMIT = 'Commit with a message summarizing the wrap-up actions';
const EXEC_PUSH = '**Phase exit (any run with a run dir';
const STEP14 = "14. Proceed to Phase 4's execution step, then the phase-trace report";
const COMMIT = 'on `deleted` or `relocated` commit only that tracked `docs/plans/*-ledger.md` path';
const RUNS_ALWAYS = 'whether or not rows are open';

function assertLedgerBeforeMerge(consoleText, execText) {
  const start = consoleText.indexOf('## On approval (option 1)');
  const end = consoleText.indexOf('For "On override"', start);
  assert.ok(start !== -1 && end > start, 'On approval section must exist');
  const approval = consoleText.slice(start, end);

  const step13At = approval.indexOf(STEP13);
  const step14At = approval.indexOf(STEP14);
  const step13 = step13At === -1 || step14At < step13At ? '' : approval.slice(step13At, step14At);
  const marks = [
    ['step 11', approval.indexOf(STEP11)],
    ['step 12', approval.indexOf(STEP12)],
    ['step 13', step13At],
    ['step 13 delete-ledger', step13 === '' ? -1 : step13At + step13.indexOf('delete-ledger')],
    ['step 13 commit', step13 === '' ? -1 : step13At + step13.indexOf(COMMIT)],
    ['step 14', step14At],
  ];
  for (let i = 0; i < marks.length; i++) {
    assert.ok(
      marks[i][1] !== -1 && (i === 0 || marks[i][1] > marks[i - 1][1]),
      `${marks[i][0]} must follow ${i === 0 ? 'the section start' : marks[i - 1][0]} — item 2's delete and commit follow step 12's commit`,
    );
  }

  // #3813: the push that carries step 13's commit, and the merge, run in the execution step.
  const finishAt = execText.indexOf(FINISH);
  const execMarks = [
    ['execution commit', execText.indexOf(EXEC_COMMIT)],
    ['phase-exit push', execText.indexOf(EXEC_PUSH)],
    ['Branch finish', finishAt],
    ['Branch finish merge', finishAt === -1 ? -1 : execText.indexOf(MERGE, finishAt)],
  ];
  for (let i = 0; i < execMarks.length; i++) {
    assert.ok(
      execMarks[i][1] !== -1 && (i === 0 || execMarks[i][1] > execMarks[i - 1][1]),
      `${execMarks[i][0]} must follow ${i === 0 ? 'the file start' : execMarks[i - 1][0]} — the push carrying step 13's commit precedes the pr-first merge`,
    );
  }
  assert.ok(execText.includes('never merge a remote head that lacks'), 'the Branch finish must skip the merge when the push did not land');

  assert.ok(step13.includes('when it survived the Condition filter'), 'step 13 must gate item 2 on its Condition (a non-final interactive multi-spec spec skips it)');
  assert.ok(step13.includes(RUNS_ALWAYS), 'step 13 must run delete-ledger whether or not rows are open');
  assert.ok(!step13.includes('leaves the ledger in place'), 'step 13 must not keep a ledger with open rows on the branch');
  assert.ok(step13.includes('moves to `{run-dir}/ledger.md`'), 'step 13 must say an open-row ledger moves to the run directory');
  assert.ok(!step13.includes(MERGE), 'step 13 must not run the pr-first merge — the execution step\'s Branch finish does, after its own commit and push');

  const step6 = approval.slice(approval.indexOf('6. Execute cleanup actions'), approval.indexOf('7. `Q#` queue writes'));
  assert.ok(step6.length > 0 && !step6.includes('pr-first-merge.md'), 'step 6 must not run the pr-first merge — it runs at the execution step\'s Branch finish, after the ledger\'s last writers');
}

const EXEC = () => read('wrap-up/execution-and-verification.md');

test('AC1.1: cleanup item 2 deletes at On approval step 13 under pr-first, committing only a tracked docs/plans ledger', () => {
  const raw = readRaw('wrap-up/cleanup-procedures.md');
  const text = read('wrap-up/cleanup-procedures.md');
  assert.ok(text.includes(ITEM2_PARA), 'item 2 paragraph must exist');
  assert.ok(text.includes('On approval" step 13'), 'paragraph must name On approval step 13');
  assert.ok(text.includes('only a tracked `docs/plans/*-ledger.md`'), 'commit limited to a tracked docs/plans ledger');
  assert.ok(text.includes('commit only on `deleted` or `relocated`'), 'item 2 commits on deleted or relocated');
  assert.ok(text.includes('Whatever the outcome, the verb logs the one item-2 line to the run\'s `decisions.md`'), 'the verb logs the item-2 line whatever the outcome');
  assert.ok(text.includes('only for a refused `--run` path, no run dir found, a candidate refusal (none leaves a run dir to log into), an exception exit'), 'the hand-log fallback names the cases the verb cannot log');
  assert.ok(!text.includes('only after Phase 3\'s ledger gate confirms zero open items'), 'item 2 has no zero-open-rows precondition');
  assert.match(text, /`not found` and `ledger kept` \([^)]*\) are no-ops/);
  assert.match(raw, /\| 2 \| Open items ledger \|[^\n]*?commit only the tracked `docs\/plans\/` ledger path/);
});

test('AC1.1: item 2 commits at step 13 after step 12; the push and the pr-first merge follow in the execution step', () => {
  assertLedgerBeforeMerge(read('wrap-up/review-console.md'), EXEC());
});

test('AC1.1: Section C step 3 names the Branch finish as the pr-first merge, not a console step', () => {
  const text = read('wrap-up/cleanup-procedures-execution.md');
  assert.ok(text.includes('Branch finish ran `_shared/pr-first-merge.md` directly'));
  assert.ok(!text.includes('"On approval" step 6 ran `_shared/pr-first-merge.md`'));
  assert.ok(!text.includes('"On approval" step 13 ran `_shared/pr-first-merge.md`'));
});

// The pre-fix text (59573429d): item 2 committed in step 6 ahead of the merge
// that also ran in step 6, ahead of steps 7 and 11 — the ledger's last writers.
const PRE_FIX = [
  '## On approval (option 1)',
  "6. Execute cleanup actions (items 18 onward) — Phase 4's execution step picks these up. Item 2's ledger deletion is committed and, under `pr-first`, pushed before the worktree/branch-finish row runs. Under `pr-first`, the worktree/branch-finish row routes on the Approve-all variant chosen: \"Approve all + merge\" runs `_shared/pr-first-merge.md`'s procedure — read as one composed bundle; \"leave PR open\" skips the merge, landing on `pending-review`.",
  '7. `Q#` queue writes: Approve all resolves to the pre-checked `Apply` default.',
  '11. Write `verify-expectations.json` in `$PIPELINE_RUN_DIR`.',
  '12. Commit with a wrap-up message',
  '13. Proceed to the phase-trace report',
  'For "On override" and "On stop"',
].join(' ');

test('go-red proof: the pre-fix text (merge in step 6, no step 13) fails the order pin', () => {
  assert.throws(() => assertLedgerBeforeMerge(PRE_FIX, EXEC()), /step 13 must follow step 12/);
});

test('go-red proof: step 13 without its ledger commit fails the order pin', () => {
  const live = read('wrap-up/review-console.md');
  assertLedgerBeforeMerge(live, EXEC());
  const dropped = live.replace(COMMIT, 'on `deleted` leave that tracked `docs/plans/*-ledger.md` path');
  assert.notStrictEqual(dropped, live);
  assert.throws(() => assertLedgerBeforeMerge(dropped, EXEC()), /step 13 commit must follow step 13 delete-ledger/);
});

test('go-red proof: the merge re-inserted into step 13 fails the order pin', () => {
  const live = read('wrap-up/review-console.md');
  assertLedgerBeforeMerge(live, EXEC());
  const step14At = live.indexOf(STEP14);
  const reinserted = live.slice(0, step14At) + MERGE + ' ' + live.slice(step14At);
  assert.notStrictEqual(reinserted, live);
  assert.throws(() => assertLedgerBeforeMerge(reinserted, EXEC()), /step 13 must not run the pr-first merge/);
});

test('go-red proof: the Branch finish moved ahead of the phase-exit push fails the order pin', () => {
  const exec = EXEC();
  assertLedgerBeforeMerge(read('wrap-up/review-console.md'), exec);
  const finishAt = exec.indexOf(FINISH);
  const pushAt = exec.indexOf(EXEC_PUSH);
  const leaveOpenAt = exec.indexOf('**Leave-open mergeability re-check');
  assert.ok(pushAt !== -1 && finishAt > pushAt && leaveOpenAt > finishAt);
  const moved = exec.slice(0, pushAt) + exec.slice(finishAt, leaveOpenAt) + exec.slice(pushAt, finishAt) + exec.slice(leaveOpenAt);
  assert.notStrictEqual(moved, exec);
  assert.throws(() => assertLedgerBeforeMerge(read('wrap-up/review-console.md'), moved), /Branch finish must follow phase-exit push/);
});

test('go-red proof: the merge re-inserted into step 6 (step 13 intact) fails the step-6 clause', () => {
  const live = read('wrap-up/review-console.md');
  assertLedgerBeforeMerge(live, EXEC());
  const step6At = live.indexOf('6. Execute cleanup actions');
  const step7At = live.indexOf('7. `Q#` queue writes', step6At);
  assert.ok(step6At !== -1 && step7At > step6At);
  const reinserted = live.slice(0, step7At) + MERGE + ' ' + live.slice(step7At);
  assert.notStrictEqual(reinserted, live);
  assert.throws(() => assertLedgerBeforeMerge(reinserted, EXEC()), /step 6 must not run the pr-first merge/);
});

test('go-red proof: step 13 without its run-delete-whatever-the-ledger-holds clause fails the pin', () => {
  const live = read('wrap-up/review-console.md');
  assertLedgerBeforeMerge(live, EXEC());
  const dropped = live.replace(RUNS_ALWAYS, 'only when no row is open');
  assert.notStrictEqual(dropped, live);
  assert.throws(() => assertLedgerBeforeMerge(dropped, EXEC()), /step 13 must run delete-ledger whether or not rows are open/);
});

// #5637 AC5.1: every item-2 site says who logs the one item-2 line.
const ITEM2_SITES = [
  'wrap-up/cleanup-procedures.md',
  'wrap-up/review-console.md',
  'wrap-up/auto-merge-short-circuit.md',
  'wrap-up/standalone-fast-path.md',
  'wrap-up/review-console-interactive.md',
  'wrap-up/nothing-left-behind.md',
  'wrap-up/execution-and-verification.md',
  'flow/multispec-review-console.md',
  'ledger/SKILL.md',
  '_shared/ledger-format.md',
];
const LOGS_THE_LINE = [[/the verb logs the one item-2 line/, 'the verb logs the one item-2 line']];

for (const rel of ITEM2_SITES) {
  test(`AC5.1: ${rel} states the verb logs the one item-2 line`, () => {
    const text = read(rel);
    const missing = missingFactsOf(LOGS_THE_LINE);
    assert.deepStrictEqual(missing(text), []);
    assertEachPatternGoesRed(text, LOGS_THE_LINE, missing);
  });
}

test('AC5.1: cleanup-procedures.md says a MULTISPEC_REVIEW_DEFER=1 spec logs one SKIP naming the parent\'s Shared teardown step 0', () => {
  const text = read('wrap-up/cleanup-procedures.md');
  const facts = [[/Skip item 2 on every spec, logging one `SKIP` via `log-decision\.js` \(`--step "Cleanup item 2"`\) that names the parent's Shared teardown step 0/, 'the deferred spec logs one SKIP naming Shared teardown step 0']];
  const missing = missingFactsOf(facts);
  assert.deepStrictEqual(missing(text), []);
  assertEachPatternGoesRed(text, facts, missing);
});

test('AC5.1: an interactive multi-spec non-final spec, a console stop and a Phase 3 gate stop each log one SKIP', () => {
  assert.match(read('wrap-up/cleanup-procedures.md'), /this is not the final spec — skip item 2 with the same one `SKIP` line/);
  assert.match(read('wrap-up/review-console-interactive.md'), /log one `SKIP` now via `log-decision\.js` \(`--step "Cleanup item 2"`\) naming the stop/);
  assert.match(read('wrap-up/nothing-left-behind.md'), /log one `SKIP` via `log-decision\.js` \(`--step "Cleanup item 2"`\) naming the stop/);
});

test('no skill says an open row leaves the ledger in place; the retired wording is in the release that carried it', () => {
  const RETIRED = 'leaves the ledger in place with one `SKIP`';
  const git = (args) => { try { return execFileSync('git', ['-C', path.join(__dirname, '..'), ...args], { encoding: 'utf8', windowsHide: true }); } catch (e) { if (e.status === 1) return ''; throw e; } };
  const PINNED_RELEASE = '6baac841c';
  let haveRelease = true;
  try { git(['cat-file', '-e', PINNED_RELEASE + '^{commit}']); } catch { haveRelease = false; }
  if (haveRelease) {
    assert.match(git(['grep', '-n', '-F', RETIRED, PINNED_RELEASE, '--', 'plugin/skills']), /wrap-up\/review-console\.md/, 'control: the retired wording was in the tree at the release');
  }
  const live = git(['grep', '-n', '-F', RETIRED, '--', 'plugin/skills']);
  assert.strictEqual(live, '', 'the retired wording must be gone from plugin/skills');
});

// #5637 fix round 1: the short-circuit runs the verb unconditionally, and item 2 never counts as a pending cleanup action.
test('the auto-merge short-circuit runs the item-2 verb unconditionally; the old "when one exists" conditional goes red', () => {
  const live = read('wrap-up/auto-merge-short-circuit.md');
  const facts = [
    [/and run the verb below — a run with no ledger reports `not found`, which is how its item-2 line gets written/, 'the verb runs unconditionally'],
    [/report that is neither `deleted` nor `relocated`/, 'the commit gate names both outcomes'],
  ];
  const missing = missingFactsOf(facts);
  assert.deepStrictEqual(missing(live), []);
  assertEachPatternGoesRed(live, facts, missing);
  assert.ok(!/when one exists, delete it/.test(live), 'the conditional is gone');
  const OLD = 'and, when one exists, delete it and commit that deletion **before** the merge call below';
  assert.ok(/when one exists, delete it/.test(OLD), 'control: the old wording is what the check rejects');
});

test('item 2 is unconditional bookkeeping for the empty-console fast path, and no skill cites the retired "No cleanup actions apply" report', () => {
  const consoleText = read('wrap-up/review-console.md');
  const facts = [[/the ledger verb, `cleanup-procedures\.md` item 2 \(every outcome, `not found` included\), and run-dir archival, item 8/, 'item 2 joins the exemption']];
  const missing = missingFactsOf(facts);
  assert.deepStrictEqual(missing(consoleText), []);
  assertEachPatternGoesRed(consoleText, facts, missing);
  assert.match(read('wrap-up/SKILL.md'), /\(`review-console\.md` names them: items 2 and 8\)/);
  assert.match(read('flow/multispec-review-console.md'), /unconditional-bookkeeping carve-out apply per spec/);
  assert.ok(!read('wrap-up/SKILL.md').includes('reported "No cleanup actions apply"'), 'the retired report is not cited');
});
