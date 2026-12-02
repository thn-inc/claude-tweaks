# Finished-Run Ledger Removal Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A finished run's `docs/plans/*-ledger.md` never stays on the integration branch, whichever step merges its PR, and open rows are never lost.

**Architecture:** `hooks.js delete-ledger` becomes the one deletion point: with open rows it moves the ledger to `{run-dir}/ledger.md` (the location `resolveLedgerPath` already reads first) instead of leaving it on the PR branch, and it writes exactly one item-2 decision line. Close-out takes a parked PR's ledger off its branch before merging. The reconcile `ledger-residue` check is the backstop for merges that beat wrap-up: a finished run's ledger is removable whatever its rows hold, because open rows are first saved into the run's own directory. tidy calls the same classifier, and every merge path's reconcile call runs the check and lands its removal PR under `housekeeping-auto-merge`.

**Tech Stack:** Node 20 stdlib, `node --test`, markdown skills.

**Spec:** `.claude-tweaks/pipelines/2026-12-02T180940-spec-5637/work/5637-spec.md`

Scope keywords: `delete-ledger`, `ledger-residue`, `ledger-has-open-rows`

## Global Constraints

- Read before editing: `.claude/skills/hooks-js-verb-registration/SKILL.md` (Task 1) and `.claude/skills/skill-prose-conformance-tests/SKILL.md` (Tasks 3, 4) — no new verb or flag is added, so no registration row applies; the test rules do.
- From `hooks-js-verb-registration`: "`await deps.stdout(line)`, never a bare write followed by an exit code that lets the process end early." and "output, cwd and env go only through `deps`". In-process tests call `runCli`; one `spawnCli` smoke test per verb path at most.
- From `skill-prose-conformance-tests`: "Give the guard its own message string; never match a control on text the mutation inserted." and "Derive the chain from the pinned procedure's own steps, and give each adjacent pair one permutation control."
- No skill file or composed bundle may exceed 52,500 bytes. `plugin/skills/flow/multispec-review-console.md` (52,381), `plugin/skills/tidy/scan-procedures.md` (52,447) , `plugin/skills/dispatch/SKILL.md` (52,352) and `plugin/skills/tidy/step-6-auto.md` (52,196) are at the rail: edits there must not grow the file.
- `plugin/bin/**` must not call bare `fs.existsSync`/`fs.realpathSync` where `tests/path-guard-conformance.test.js` scans; use `lib/path-guard` helpers (`lstatType`, `resolveWithin`).
- Skills name the integration branch as `{integration-branch}`, never `main`.
- Commit messages: `{Verb} {what} — {detail}`, ending `Claude-Session: https://claude.ai/code/session_01QXpjcUv7Bi3McnLvJjEaRA`.
- One plain command per Bash call in the worktree; `git -C "{worktree}"`; no `cd … &&`.
- Settled at planning (spec `## Planning Decisions`): AC1, AC2 and AC4 are kept as written — the ledger leaves the integration branch whatever the console state, and open rows are saved into the run directory before removal. A ledger with open rows whose run directory is not on this machine is kept: there is nowhere to save its rows.
- Arming never bypasses the merge-verification gate: a removal PR is landed only through `tidy/step-7-5-worktree-always.md`'s **Arm now** sequence, gated on `housekeeping-auto-merge` resolving `true`. No code in `reconcile` merges or arms a PR.

## Review Focus

- Open rows with an explicit `--ledger` while `{run-dir}/ledger.md` already exists: refuse, never overwrite (Task 1).
- A ledger with rows `deferred` but unstaged (`deferredUnstaged`) counts as open (Task 1).
- Two attempts for one record, one still live: the ledger is kept (Task 2).
- The run directory already holds a different `ledger.md`: the saved copy never overwrites it (Task 2).
- Saving the rows fails: the ledger is kept and nothing is proposed (Task 2).
- A second `delete-ledger` in the same run writes no second item-2 line (Task 1).

---

### Task 1: delete-ledger moves a ledger with open rows and logs one item-2 line

**Files:**
- Create: `plugin/bin/lib/wrap-up/ledger-delete.js`
- Modify: `plugin/bin/hooks.js` (`runDeleteLedger`)
- Test: `tests/delete-ledger-verb.test.js`

**Review risk:** high

**Interfaces:**
- Produces: `ledger-delete.js` exports `blockingRows(text) -> number` (parseLedger `open` + `deferredUnstaged` + `unrecognized`; a text without the table counts 0), `ITEM2_STEP = 'Cleanup item 2'`, `hasItem2Line(decisionsText) -> boolean` (a line whose step begins `Cleanup item 2`).
- stdout reports (exact): existing ones unchanged; new `claude-tweaks: relocated ledger {from} to {dest} — {n} open row(s)`; `claude-tweaks: ledger kept {path} — {n} open row(s)` when the resolved ledger already is the run dir's `ledger.md`; `claude-tweaks: delete-ledger: failed to relocate {from} ({reason})`.

- [ ] **Step 1: Write the failing tests** in `tests/delete-ledger-verb.test.js`

  Fixture ledger text: heading `# Open Items — #9001`, the five-column header, one `open` row. Tests:
  - `AC5.1: a docs/plans ledger with an open row is relocated to {run-dir}/ledger.md, one AUTO item-2 line` — asserts the stdout line, the source gone, `{run-dir}/ledger.md` byte-identical to the source, and `decisions.md` has exactly one line matching `/Cleanup item 2/`, an `AUTO` one naming `relocated` and `1 open row(s)`.
  - `AC5.1: deleted logs one AUTO item-2 line` and `AC5.1: not found logs one SKIP item-2 line`.
  - `AC5.1: a second call in the same run logs no second item-2 line` — delete, then not found: still one line.
  - `an existing {run-dir}/ledger.md is never overwritten` — explicit `--ledger` on a docs/plans ledger with open rows: `failed to relocate`, both files intact, one SKIP line.
  - `a run-dir ledger with open rows is kept` — `ledger kept`, file intact, one SKIP line.
  - `a deferred row naming no staged path or record counts as open`, and `a row with an unrecognized status relocates the ledger`.
  - Change the existing pins that state the old behavior, naming each in the commit: `characterization: deleted and not found … write no decisions.md`, `AC3.1: a failed delete logs the SKIP line; deleted and not found log nothing` (the `deleted`/`not found` halves), `decisionsText(clean) === null` assertions. Every other characterization stays byte-identical. A run dir that is not anchored still logs nothing.

- [ ] **Step 2: Run the tests**

Run: `node --test tests/delete-ledger-verb.test.js`
Expected: FAIL after Step 1

- [ ] **Step 3: Implement.** `runDeleteLedger` reads the resolved ledger's text, calls `blockingRows`; `0` → unlink as today. `>0` and the path is the run dir's own `ledger.md` → `ledger kept`. `>0` otherwise → write the text to `{run-dir}/ledger.md` with flag `wx`, then unlink the source; an `EEXIST` or any throw → `failed to relocate`, source kept (and a half-written destination this call created is removed). Every outcome with a resolved, anchored run dir appends one line through the existing `logLeftOnDisk` path generalized to `logItem2({status, text})`, skipped when `hasItem2Line` is already true. Keep the four existing SKIP texts byte-identical; new texts: `deleted ledger {path}`, `relocated ledger {from} to {dest} — {n} open row(s) kept in the run directory`, `condition: no ledger found for this run → fallback: nothing deleted`, `condition: {n} open row(s) in the run directory's own ledger → fallback: ledger kept`.

- [ ] **Step 4: Run the tests**

Run: `node --test tests/delete-ledger-verb.test.js tests/resolve-ledger-verb.test.js tests/hooks-js-flag-strict.test.js`
Expected: PASS

- [ ] **Step 5: Commit** `Move a ledger with open rows to the run directory — delete-ledger leaves nothing on the PR branch (#5637)`

### Task 2: ledger-residue removes a finished run's ledger and saves its open rows

**Files:**
- Modify: `plugin/bin/lib/reconcile/ledger-residue.js`
- Test: `tests/bin-lib/reconcile/ledger-residue.test.js`

**Review risk:** high

**Interfaces:**
- Consumes: `blockingRows` (Task 1); `readRunState` (`lib/hooks/context.js`); `runLiveness` (`lib/run-liveness/index.js`).
- Produces: `attributedRunDirs(ledgerPath, text, names) -> string[]` (all matches; `attributedRunDir` keeps returning the first); `defaultListArchivedRunDirs(root) -> string[] | null`; `runFinished(root, name) -> boolean`; `saveOpenRows({root, ledgerPath, text, dirs}) -> {ok, dest|reason}`; `classifyLedgerCandidate` gains `archivedRunDirNames` and `runFinished(name)` inputs (both optional, omitted = today's behaviour); `classifyLocalLedgers({root, listOpenRecords}) -> [{path, reason, records?}]` (working-tree `docs/plans/*-ledger.md`, same classifier, `reason: null` = removable; for tidy, Task 4).

- [ ] **Step 1: Write the failing tests** (reuse `ledgerText`, `makeRepo`, `noRuns`)
  - `AC2.1: an open-row ledger is removable when every attributed run is finished` — an archived dir; a non-archived dir with status `clean`; a non-archived dir with `runLiveness` verdict `dead`. Kept: `run-live` when any attributed dir is live or its verdict is unknown; `ledger-has-open-rows` when nothing is attributed, or the archived listing is null or omitted.
  - A finished non-archived dir no longer keeps a ledger with no open rows either (`run-live` means live), and the existing `run-live` fixtures keep passing: a dir with no readable `run-state.json` is not finished.
  - `runFinished` over run dirs written by the real writers (`closeRunState` for `clean`), never hand-written JSON.
  - `saveOpenRows`: writes `{dir}/ledger.md` byte-identical when absent; an existing different `ledger.md` → writes `{dir}/{ledger basename}`; identical bytes already there → ok, no write; an existing different basename copy → `{ok: false}`; an unwritable dir → `{ok: false}` and the ledger is skipped as `open-rows-not-saved`, nothing pushed. The newest attributed dir receives the copy. Under `dryRun` nothing is written.
  - `AC2.1: end to end` — `spec-3946-3949-3816-3950`'s shape (archived, no console.json, 15 open rows): rows saved to the archived dir, removal PR opened, its branch merged into the fixture's integration branch, no `docs/plans/*-ledger.md` left there.
  - `AC1.1: a parked PR that carried its ledger to the tip leaves none after the close-out reconcile and its removal merge` and `AC1.2: the same path without the classifier's finished-run branch leaves the ledger` (same helper, `runFinished: () => false`).
  - Removal PR body: carries `<!-- tidy-housekeeping-pr -->` beside the residue marker, one path per bullet with an ` — {n} open row(s) saved to {run dir name}` suffix when any, and no path-matching regression in `bodyLedgerPaths`.
  - Independent count (real input): print `ledgerResidue({ cwd: <main checkout>, integration: 'main', dryRun: true })` next to a separate script's count of ledgers and open rows; reconcile every ledger to one reason.

- [ ] **Step 2: Run the tests**

Run: `node --test tests/bin-lib/reconcile/ledger-residue.test.js`
Expected: FAIL after Step 1

- [ ] **Step 3: Implement.** A ledger with blocking rows (`blockingRows`) is kept only when a live run is attributed, nothing finished is attributed, or the save fails. Archived names are read once per pass and only when some candidate has blocking rows. Rows are saved before the push. Update the module header and `prBody`'s sentence to the new rule. The PR stays unarmed by this module.

- [ ] **Step 4: Run the tests**

Run: `node --test tests/bin-lib/reconcile/ledger-residue.test.js tests/reconcile.test.js tests/bin-lib/hooks/reconcile-background.test.js tests/hooks-session-start.test.js`
Expected: PASS

- [ ] **Step 5: Commit** `Remove a finished run's ledger and keep its open rows in the run directory — ledger-residue (#5637)`

### Task 3: wrap-up and flow item-2 prose uses the one deletion point

**Files:**
- Modify: `plugin/skills/wrap-up/cleanup-procedures.md`
- Modify: `plugin/skills/wrap-up/review-console.md` (step 13)
- Modify: `plugin/skills/wrap-up/auto-merge-short-circuit.md` (Ledger deletion)
- Modify: `plugin/skills/wrap-up/standalone-fast-path.md`
- Modify: `plugin/skills/wrap-up/review-console-interactive.md`
- Modify: `plugin/skills/wrap-up/nothing-left-behind.md`
- Modify: `plugin/skills/wrap-up/execution-and-verification.md`
- Modify: `plugin/skills/flow/multispec-review-console.md` (step 0)
- Modify: `plugin/skills/ledger/SKILL.md` (Delete)
- Modify: `plugin/skills/_shared/ledger-format.md`
- Modify: `plugin/skills/_shared/auto-decision-log.md` (self-logging list wording)
- Test: `tests/wrap-up-ledger-delete-before-merge.test.js`
- Test: `tests/multispec-ledger-deletion-order.test.js`

- [ ] **Step 1: Write the failing tests**
  - In `wrap-up-ledger-delete-before-merge.test.js`, replace the two `any \`open\` row leaves the ledger in place` assertions with ones pinning that step 13 runs `delete-ledger` whether or not rows are open, and that on `deleted` or `relocated` it commits only the tracked `docs/plans/*-ledger.md` path; keep the order chain and every go-red control, re-pointed.
  - In `multispec-ledger-deletion-order.test.js`, replace the `/zero \`open\` rows/` assertion with one pinning that step 0 commits on `deleted` or `relocated`; keep the order pins.
  - New `AC5.1: every item-2 site states the verb logs the one item-2 line` — each Modify file above (except `auto-decision-log.md`) carries the clause `the verb logs the one item-2 line`, proved with `assertEachPatternGoesRed`; and `cleanup-procedures.md` states that a `MULTISPEC_REVIEW_DEFER=1` spec logs one `SKIP` naming the parent's Shared teardown step 0.
  - New control: `git grep -n -F 'leaves the ledger in place with one \`SKIP\`' 6baac841c -- plugin/skills` matches, and returns nothing on HEAD with `':!.claude-tweaks/pipelines' ':!docs/superpowers/plans' ':!docs/plans/*-ledger.md'`.

- [ ] **Step 2: Run the tests**

Run: `node --test tests/wrap-up-ledger-delete-before-merge.test.js tests/multispec-ledger-deletion-order.test.js`
Expected: FAIL after Step 1

- [ ] **Step 3: Implement the prose.** Item 2 always runs `delete-ledger` (not only when zero rows are open, and not only when a ledger exists — `not found` is how the line gets written). Open rows no longer keep the ledger: the verb moves it to `{run-dir}/ledger.md`, where `finish-console`, `ledger-row` and the resolve gate already read first; the rows stay open and the gate still reports them. On `deleted` or `relocated`, commit the tracked removal exactly as today. Remove every hand-logged item-2 line (`auto-merge-short-circuit.md`'s `AUTO … deleted resolved ledger`, the multi-spec `SKIP`/`AUTO`), keeping the hand-log fallback for the no-run-dir and exception cases. Early exits each log exactly one item-2 `SKIP` with `log-decision.js` (step `Cleanup item 2`): a `MULTISPEC_REVIEW_DEFER=1` spec (naming the parent's Shared teardown step 0), an interactive multi-spec non-final spec, a console Stop (`review-console-interactive.md`), and a Phase 3 gate stop. A resumed wrap-up that later reaches item 2 writes nothing further: `hasItem2Line` sees the earlier line. `ledger/SKILL.md` and `ledger-format.md` state the relocation and that Create puts every record as `#N` in the heading (so attribution works). `multispec-review-console.md` must not grow.

- [ ] **Step 4: Run the tests**

Run: `node --test tests/wrap-up-ledger-delete-before-merge.test.js tests/multispec-ledger-deletion-order.test.js tests/ledger-reader-ownership-conformance.test.js tests/ledger-row-writer-conformance.test.js tests/phase-exit-call-sites-conformance.test.js tests/wrap-up-branch-finish-after-execution.test.js tests/archive-run-header-ordering.test.js`
Expected: PASS

- [ ] **Step 5: Commit** `Run cleanup item 2 whatever the ledger holds — wrap-up and flow prose (#5637)`

### Task 4: merge paths take the ledger off, tidy shares the classifier; docs

**Files:**
- Modify: `plugin/skills/dispatch/close-out.md`
- Modify: `plugin/skills/_shared/pr-first-merge-post-merge.md`
- Modify: `plugin/skills/dispatch/SKILL.md`
- Modify: `plugin/skills/tidy/scan-procedures.md`
- Modify: `plugin/skills/tidy/step-6-auto.md`
- Modify: `docs/decisions/0026-ledger-residue-converges-in-reconcile.md`
- Modify: `docs/reconcile-checks.md`
- Modify: `docs/journeys/residue-ledger-removal-pr.md`
- Modify: `docs/journeys/reap-merged-worktrees-at-drain-end-3026.md`
- Modify: `docs/journeys/archive-a-merged-run-only-after-main-catches-up-4387.md`
- Modify: `docs/journeys/session-start-fast-background-reconcile.md`
- Modify: `docs/journeys/close-out-only-this-runs-ledger-3566.md`
- Modify: `docs/journeys/tidy-standalone-auto-report.md`
- Modify: `docs/hooks.md`
- Modify: `docs/plugin-structure.md`
- Modify: `plugin/bin/lib/wrap-up/ledger-write.js` (header comment only)
- Create: `tests/ledger-residue-tidy-parity.test.js`
- Test: `tests/dispatch-drain-close-run-reconcile.test.js`

- [ ] **Step 1: Write the failing tests**
  - `AC3.1: tidy classifies ledgers with the shared classifier` — the `docs/plans/*-ledger.md` section of `scan-procedures.md` calls `classifyLocalLedgers`, and no longer contains `Any row's \`Status\` column reads \`open\``.
  - `AC3.2: classifyLocalLedgers and ledgerResidue agree` — one fixture repo, ledger committed on the tip and in the working tree, merged and archived run with rows settled after the merge, plus one fixture per keep reason: same reason from both. Derive the reason set by running the module, never by retyping it; a go-red control makes one side ignore `runFinished` and must fail.
  - `AC1.1: close-out takes the ledger off the branch before its CI re-read` and `close-out step 7, post-merge Step 4.2 and the drain-end call run ledger-residue after archive` — order pinned, a permutation control per adjacent pair; the drain-end call reads `--checks mirror,release,archive,reap,ledger-residue`.

- [ ] **Step 2: Run the tests**

Run: `node --test tests/ledger-residue-tidy-parity.test.js tests/dispatch-drain-close-run-reconcile.test.js`
Expected: FAIL after Step 1

- [ ] **Step 3: Implement.**
  - close-out step 3, before Acceptance labeling and Mark ready: when the PR's own diff adds a `docs/plans/*-ledger.md` (`gh pr diff {number} --name-only`) and the run's worktree exists, run `delete-ledger --run "{run-dir}"`, commit the tracked removal, push, and stop this candidate as `stopped: CI pending` (the push made a new head; the next `close-out #{number}` reads it). No worktree, no resolved run dir, or a report other than `deleted`/`relocated` → continue; step 7's check is the backstop.
  - close-out step 7, after Section E and Section B: `reconcile --checks mirror,archive,ledger-residue`; Step 4.2 becomes `--checks mirror,release,archive,ledger-residue` (its sentence about what the scoped sweep omits drops `ledger-residue`); drain-end becomes `--checks mirror,release,archive,reap,ledger-residue`. When one opens a removal PR and `housekeeping-auto-merge` resolves `true`, the session follows `tidy/step-7-5-worktree-always.md`'s **Arm now** on that PR, citing it; otherwise it reports the PR number.
  - tidy calls `classifyLocalLedgers` through `node -e` with `${CLAUDE_PLUGIN_ROOT}` for both integration models; `null` → Delete, `referenced-by-open-record` → Delete plus its Close rows from `records`, `run-live`/`ledger-has-open-rows`/any other reason → Keep, a failed call → Keep all. Its "Never classify by directory alone" paragraph becomes: open rows are saved into the finished run's directory first (`saveOpenRows`), which Step 7 does before `git rm`. `step-6-auto.md`'s two ledger rows follow. Neither tidy file, `dispatch/SKILL.md`, nor `multispec-review-console.md` may grow.
  - The ADR gets a dated amendment (2026-12-02): finished-run removal with saved rows, the housekeeping marker and Arm now, and what it replaces. Every other doc changes only where a sentence states the old rule; report each hit of `open row`, `delete-ledger` and `ledger-residue` as edited or no change. No change expected in `docs/journeys/find-this-runs-ledger-outside-wrap-up-3687.md`, `docs/journeys/find-where-a-reconcile-call-spent-its-time-4032.md`, `docs/journeys/notice-a-crashed-hooks-js-verb-4932.md`, `plugin/skills/routine-kickoff/SKILL.md`, `tests/ledger-reader-ownership-conformance.test.js`, `tests/bin-lib/driver/fixtures/merge-check-verdicts.json`; `CHANGELOG.md` is release-please's.

- [ ] **Step 4: Run the tests**

Run: `node --test tests/ledger-residue-tidy-parity.test.js tests/dispatch-drain-close-run-reconcile.test.js tests/bin-lib/reconcile/ledger-residue.test.js`
Expected: PASS

- [ ] **Step 5: Commit** `Run ledger-residue on every merge path and share its classifier with tidy (#5637)`

### Task 5: Clear the existing residue

**Files:**
- Modify: `docs/plans/` (removals only)

- [ ] **Step 1: List.** `git ls-files 'docs/plans/*-ledger.md'` minus this run's own `docs/plans/2026-12-02-finished-run-ledger-removal-ledger.md`. For each, call `referencingRecords` (exported by `ledger-residue.js`) over the open records (`gh issue list --state open --limit 10000 --json number,body,labels`), excluding #5637, which names them only to ask for their removal. Keep a ledger with a hit; list it with its record numbers. Five ledgers are not in the spec's 43-row table (`rebalance-test-shards`, `typed-dispatch-build-authority-5584`, `upstream-filing-ownership`, `fixture-one-process-init`, `budget-worker-stop`): prove each one's run is finished with `runFinished` from Task 2 (run from the main checkout as root), keep and list any that is live or unknown, and record the extra removals in the evidence file.
- [ ] **Step 2: Preserve.** Before removing anything, write every open row (file, number, phase, item, resolution) to `/Users/thomasholknielsen/Code Workspaces/claude-tweaks/.claude-tweaks/pipelines/2026-12-02T180940-spec-5637/evidence/removed-ledger-open-rows.md` (create `evidence/` with `mkdir -p`; plain Bash redirect from a scratch script).
- [ ] **Step 3: Remove** each remaining ledger with `git rm`, one path list in one plain call.
- [ ] **Step 4: Verify.** `AC4.1`: `git ls-files 'docs/plans/*-ledger.md'` prints only this run's ledger plus the kept ones; control — `git ls-tree -r --name-only 6baac841c docs/plans/` lists 48 ledgers. Record the command, the counts and the kept list in `evidence/ac4-ledgers.txt`.
- [ ] **Step 5: Commit** `Delete finished-run ledgers from docs/plans — #5637 residue` and report the removed count, the kept list with record numbers, and the open-row count preserved.

Waived AC4: the kept list is also named in the PR body by the controller at wrap-up, not by a committed test.
