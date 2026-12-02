# Finished-Run Ledger Removal Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A finished run's `docs/plans/*-ledger.md` never stays on the integration branch, whichever step merges its PR, and open rows are never lost.

**Architecture:** `hooks.js delete-ledger` becomes the one deletion point: with open rows it moves the ledger to `{run-dir}/ledger.md` (the location `resolveLedgerPath` already reads first) instead of leaving it on the PR branch, and it writes exactly one item-2 decision line. The reconcile `ledger-residue` check is the backstop for merges that beat wrap-up: a ledger with open rows becomes removable once every attributed run dir is archived with no unacknowledged console item. tidy reads that check's verdict instead of restating the rule, and every merge path's reconcile call runs the check.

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
- Design choice on record (spec Deliverable 2 offers two forms): the removal rule, not a write-back to the merged file, and "archived" alone is not settlement — `scan-procedures.md`'s existing rule says archival is decoupled from settlement, and `archive/2026-11-13T005701-spec-5290` is archived with an unacknowledged item — so an unacknowledged console item keeps the ledger.

## Review Focus

- Open rows with an explicit `--ledger` while `{run-dir}/ledger.md` already exists: refuse, never overwrite (Task 1).
- A ledger with rows `deferred` but unstaged (`deferredUnstaged`) counts as open (Task 1).
- Two archived attempts for one record, one with unacknowledged items: the ledger is kept (Task 2).
- An archived `console.json` that cannot be parsed keeps the ledger (Task 2).
- A second `delete-ledger` in the same run writes no second item-2 line (Task 1).

---

### Task 1: delete-ledger moves a ledger with open rows and logs one item-2 line

**Files:**
- Create: `plugin/bin/lib/wrap-up/ledger-delete.js`
- Modify: `plugin/bin/hooks.js` (`runDeleteLedger`)
- Test: `tests/delete-ledger-verb.test.js`

**Interfaces:**
- Produces: `ledger-delete.js` exports `blockingRows(text) -> number` (parseLedger `open` + `deferredUnstaged`; a text without the table counts 0), `ITEM2_STEP = 'Cleanup item 2'`, `hasItem2Line(decisionsText) -> boolean` (a line whose step begins `Cleanup item 2`).
- stdout reports (exact): existing ones unchanged; new `claude-tweaks: relocated ledger {from} to {dest} — {n} open row(s)`; `claude-tweaks: ledger kept {path} — {n} open row(s)` when the resolved ledger already is the run dir's `ledger.md`; `claude-tweaks: delete-ledger: failed to relocate {from} ({reason})`.

- [ ] **Step 1: Write the failing tests** in `tests/delete-ledger-verb.test.js`

  Fixture ledger text: heading `# Open Items — #9001`, the five-column header, one `open` row. Tests:
  - `AC5.1: a docs/plans ledger with an open row is relocated to {run-dir}/ledger.md, one AUTO item-2 line` — asserts the stdout line, the source gone, `{run-dir}/ledger.md` byte-identical to the source, and `decisions.md` has exactly one line matching `/Cleanup item 2/`, an `AUTO` one naming `relocated` and `1 open row(s)`.
  - `AC5.1: deleted logs one AUTO item-2 line` and `AC5.1: not found logs one SKIP item-2 line`.
  - `AC5.1: a second call in the same run logs no second item-2 line` — delete, then not found: still one line.
  - `an existing {run-dir}/ledger.md is never overwritten` — explicit `--ledger` on a docs/plans ledger with open rows: `failed to relocate`, both files intact, one SKIP line.
  - `a run-dir ledger with open rows is kept` — `ledger kept`, file intact, one SKIP line.
  - `a deferred row naming no staged path or record counts as open`.
  - Change the existing pins that state the old behavior, naming each in the commit: `characterization: deleted and not found … write no decisions.md`, `AC3.1: a failed delete logs the SKIP line; deleted and not found log nothing` (the `deleted`/`not found` halves), `decisionsText(clean) === null` assertions. Every other characterization stays byte-identical. A run dir that is not anchored still logs nothing.

- [ ] **Step 2: Run the tests**

Run: `node --test tests/delete-ledger-verb.test.js`
Expected: FAIL after Step 1

- [ ] **Step 3: Implement.** `runDeleteLedger` reads the resolved ledger's text, calls `blockingRows`; `0` → unlink as today. `>0` and the path is the run dir's own `ledger.md` → `ledger kept`. `>0` otherwise → write the text to `{run-dir}/ledger.md` with flag `wx`, then unlink the source; an `EEXIST` or any throw → `failed to relocate`, source kept (and a half-written destination this call created is removed). Every outcome with a resolved, anchored run dir appends one line through the existing `logLeftOnDisk` path generalized to `logItem2({status, text})`, skipped when `hasItem2Line` is already true. Keep the four existing SKIP texts byte-identical; new texts: `deleted ledger {path}`, `relocated ledger {from} to {dest} — {n} open row(s) kept in the run directory`, `condition: no ledger found for this run → fallback: nothing deleted`, `condition: {n} open row(s) in the run directory's own ledger → fallback: ledger kept`.

- [ ] **Step 4: Run the tests**

Run: `node --test tests/delete-ledger-verb.test.js tests/resolve-ledger-verb.test.js tests/hooks-js-flag-strict.test.js`
Expected: PASS

- [ ] **Step 5: Commit** `Move a ledger with open rows to the run directory — delete-ledger leaves nothing on the PR branch (#5637)`

### Task 2: ledger-residue removes a merged and archived run's ledger

**Files:**
- Modify: `plugin/bin/lib/reconcile/ledger-residue.js`
- Test: `tests/bin-lib/reconcile/ledger-residue.test.js`

**Interfaces:**
- Consumes: `readRunResidue(dir)` from `plugin/bin/lib/console/residue.js` (`consoles[].acknowledged`, `unreadable`).
- Produces: `attributedRunDirs(ledgerPath, text, names) -> string[]` (all matches; `attributedRunDir` keeps returning the first); `defaultListArchivedRunDirs(root) -> string[] | null`; `runConsoleSettled(root, name) -> boolean`; `classifyLedgerCandidate` takes two more optional inputs `archivedRunDirNames` and `consoleSettled(name)`; `ledgerResidue` takes injectable `listArchivedRunDirs` and `consoleSettled`.

**Review risk:** high

- [ ] **Step 1: Write the failing tests** (reuse the file's `ledgerText`, `makeRepo`, `noRuns` helpers)
  - `AC2.1: an open-row ledger is removable once every attributed run is archived and settled` — names `['2026-10-25T143627-spec-9001']`, settled true → `null`.
  - Kept as `ledger-has-open-rows`: no archived attribution; `archivedRunDirNames` null or omitted; one of two archived attempts unsettled; a live run dir also attributed.
  - `runConsoleSettled` over a real temp run dir written by the real writer shape: no `console.json` → true; a pending item, unacknowledged → false; the same with `residueAcknowledgedAt` → true; a `spec-1/console.json` pending → false; unparseable `console.json` → false. Write each `console.json` with the exported writer in `plugin/bin/lib/console/` that `console-resolve.js` uses, not hand JSON; if no such writer is importable, say so in the report and use a captured archived `console.json` copied into the test fixture.
  - `AC2.1: end to end — an open-row ledger on the tip whose run was archived by the reconciler gets a removal PR whose branch has no ledger, and the PR body names its open-row count` (as `spec-3946-3949-3816-3950`: no `console.json`, archived, 15 rows).
  - `AC1.1: a ledger a parked PR carried to the tip (item 2 skipped by an earlier release) is gone from the removal branch after the close-out reconcile` and `AC1.2: with the settled-archive branch removed the same fixture reports ledger-has-open-rows` (assert through the same helper, with `consoleSettled: () => false`).
  - Existing `ledger-has-open-rows` tests stay byte-identical and green.
  - Independent count (real input): in the report, print `ledgerResidue({ cwd, integration: 'main', dryRun: true })` over this repo with the main checkout as `cwd`, next to a count of open-row ledgers from a separate script; reconcile every ledger to one reason.

- [ ] **Step 2: Run the tests**

Run: `node --test tests/bin-lib/reconcile/ledger-residue.test.js`
Expected: FAIL after Step 1

- [ ] **Step 3: Implement.** In `classifyLedgerCandidate`, `parsed.open > 0` falls through to the later checks only when the attributed archived set is non-empty, no live dir is attributed, and `consoleSettled` is true for every one; otherwise it returns `ledger-has-open-rows` as before. Archived names come from `{root}/.claude-tweaks/pipelines/archive/`, read once per pass, only when a candidate has open rows; an unreadable listing is null and keeps. `prBody` gains an ` — {n} open row(s)` suffix per path that has any and the sentence `Open rows stay in the run's archived directory and in git history.` Update the module header comment to the new rule.

- [ ] **Step 4: Run the tests**

Run: `node --test tests/bin-lib/reconcile/ledger-residue.test.js tests/reconcile.test.js`
Expected: PASS

- [ ] **Step 5: Commit** `Remove a merged and archived run's ledger once its console items are settled — ledger-residue (#5637)`

### Task 3: wrap-up and flow item-2 prose uses the one deletion point

**Files:**
- Modify: `plugin/skills/wrap-up/cleanup-procedures.md`
- Modify: `plugin/skills/wrap-up/review-console.md` (step 13)
- Modify: `plugin/skills/wrap-up/auto-merge-short-circuit.md` (Ledger deletion)
- Modify: `plugin/skills/wrap-up/standalone-fast-path.md`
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

- [ ] **Step 3: Implement the prose.** Item 2 always runs `delete-ledger` (not only when zero rows are open, and not only when a ledger exists — `not found` is how the line gets written). Open rows no longer keep the ledger: the verb moves it to `{run-dir}/ledger.md`, where `finish-console`, `ledger-row` and the resolve gate already read first; the rows stay open and the gate still reports them. On `deleted` or `relocated`, commit the tracked removal exactly as today. Remove every hand-logged item-2 line (`auto-merge-short-circuit.md`'s `AUTO … deleted resolved ledger`, the multi-spec `SKIP`/`AUTO`), keeping the hand-log fallback for the no-run-dir and exception cases. Multi-spec deferred specs log one `SKIP`. `ledger/SKILL.md` and `ledger-format.md` state the relocation and that Create puts every record as `#N` in the heading (so attribution works). `multispec-review-console.md` must not grow.

- [ ] **Step 4: Run the tests**

Run: `node --test tests/wrap-up-ledger-delete-before-merge.test.js tests/multispec-ledger-deletion-order.test.js tests/ledger-reader-ownership-conformance.test.js tests/ledger-row-writer-conformance.test.js tests/phase-exit-call-sites-conformance.test.js tests/wrap-up-branch-finish-after-execution.test.js tests/archive-run-header-ordering.test.js`
Expected: PASS

- [ ] **Step 5: Commit** `Run cleanup item 2 whatever the ledger holds — wrap-up and flow prose (#5637)`

### Task 4: merge paths and tidy share the check's verdict; docs

**Files:**
- Modify: `plugin/skills/dispatch/close-out.md` (step 7)
- Modify: `plugin/skills/_shared/pr-first-merge-post-merge.md` (Step 4.2)
- Modify: `plugin/skills/dispatch/SKILL.md` (drain-end reconcile)
- Modify: `plugin/skills/tidy/scan-procedures.md`
- Modify: `plugin/skills/tidy/step-6-auto.md` (Residue-ledger row and the orphaned-ledger Delete row)
- Modify: `docs/decisions/0026-ledger-residue-converges-in-reconcile.md` (dated amendment)
- Modify: `docs/reconcile-checks.md`
- Modify: `docs/journeys/residue-ledger-removal-pr.md`
- Modify: `docs/journeys/reap-merged-worktrees-at-drain-end-3026.md`
- Modify: `docs/journeys/archive-a-merged-run-only-after-main-catches-up-4387.md`
- Modify: `docs/journeys/session-start-fast-background-reconcile.md`
- Modify: `docs/journeys/close-out-only-this-runs-ledger-3566.md`
- Modify: `docs/journeys/tidy-standalone-auto-report.md`
- Modify: `docs/hooks.md`
- Modify: `docs/plugin-structure.md`
- Modify: `plugin/bin/lib/wrap-up/ledger-write.js` (header comment only, when it states delete semantics)
- Test: `tests/dispatch-drain-close-run-reconcile.test.js`
- Test: `tests/ledger-residue-tidy-parity.test.js`

- [ ] **Step 1: Write the failing tests**
  - Create `tests/ledger-residue-tidy-parity.test.js`: `AC3.1: tidy's ledger rule reads the ledger-residue verdict` — the `docs/plans/*-ledger.md` section of `scan-procedures.md` names `ledgerResidue` entries from the Step 4.5 reconcile JSON as the classification, and no longer contains `Any row's \`Status\` column reads \`open\``. `AC3.2: the verdict map covers every reason the check can emit` — the set of `reason` values in the module's `classifyLedgerCandidate`/`partitionByRemovalPrs`/`decideLedgerResidue` sources each appears in tidy's map, derived by importing the module and running each branch (not by retyping the list), with a go-red control removing one map row.
  - `tests/dispatch-drain-close-run-reconcile.test.js`: the drain-end call reads `--checks mirror,release,archive,reap,ledger-residue`.
  - `AC1.1: close-out step 7 and post-merge Step 4.2 run the ledger-residue check after archive` — order pinned in both files, with a permutation control per adjacent pair.

- [ ] **Step 2: Run the tests**

Run: `node --test tests/ledger-residue-tidy-parity.test.js tests/dispatch-drain-close-run-reconcile.test.js`
Expected: FAIL after Step 1

- [ ] **Step 3: Implement.** close-out step 7, after Section E and Section B, runs `node "${CLAUDE_PLUGIN_ROOT}/bin/hooks.js" reconcile --checks mirror,archive,ledger-residue`; Step 4.2 becomes `--checks mirror,release,archive,ledger-residue` (its prose about what the scoped sweep omits drops `ledger-residue`); drain-end becomes `--checks mirror,release,archive,reap,ledger-residue`. All three report the removal PR it opened by number; none merges it (ADR 0026). tidy's ledger paragraph maps the check's reasons to Keep / Delete / Delete-plus-Close (`referenced-by-open-record` keeps its Close rows using the entry's `records`; `removal-pr-opened`/`removal-pr-open` is "already proposed, PR #{n}"; a pass with no parseable JSON keeps every ledger). Both tidy files must not grow. ADR amendment dated 2026-12-02 records the archived-and-settled rule and why archival alone was not enough. The journeys, `docs/hooks.md`, `docs/plugin-structure.md` and the `ledger-write.js` header change only where a sentence states the old rule (open rows keep the ledger; delete-ledger leaves open rows in place) — grep each for `open row`, `delete-ledger` and `ledger-residue`, and report each hit as edited or no change. No change expected in `docs/journeys/find-this-runs-ledger-outside-wrap-up-3687.md`, `docs/journeys/find-where-a-reconcile-call-spent-its-time-4032.md`, `docs/journeys/notice-a-crashed-hooks-js-verb-4932.md`, `plugin/skills/routine-kickoff/SKILL.md`, `tests/ledger-reader-ownership-conformance.test.js` and `tests/bin-lib/driver/fixtures/merge-check-verdicts.json`; `CHANGELOG.md` is release-please's. `reconcile-checks.md` adds the row and drops the "any row open keeps it" wording.

- [ ] **Step 4: Run the tests**

Run: `node --test tests/ledger-residue-tidy-parity.test.js tests/dispatch-drain-close-run-reconcile.test.js tests/bin-lib/reconcile/ledger-residue.test.js`
Expected: PASS

- [ ] **Step 5: Commit** `Run ledger-residue on every merge path and give tidy its verdict (#5637)`

### Task 5: Clear the existing residue

**Files:**
- Modify: `docs/plans/` (removals only)

- [ ] **Step 1: List.** `git ls-files 'docs/plans/*-ledger.md'` minus this run's own `docs/plans/2026-12-02-finished-run-ledger-removal-ledger.md`. For each, call `referencingRecords` (exported by `ledger-residue.js`) over the open records (`gh issue list --state open --limit 10000 --json number,body,labels`), excluding #5637, which names them only to ask for their removal. Keep a ledger with a hit; list it with its record numbers.
- [ ] **Step 2: Preserve.** Before removing anything, write every open row (file, number, phase, item, resolution) to `/Users/thomasholknielsen/Code Workspaces/claude-tweaks/.claude-tweaks/pipelines/2026-12-02T180940-spec-5637/evidence/removed-ledger-open-rows.md` (create `evidence/` with `mkdir -p`; plain Bash redirect from a scratch script).
- [ ] **Step 3: Remove** each remaining ledger with `git rm`, one path list in one plain call.
- [ ] **Step 4: Verify.** `AC4.1`: `git ls-files 'docs/plans/*-ledger.md'` prints only this run's ledger plus the kept ones; control — `git ls-tree -r --name-only 6baac841c docs/plans/` lists 48 ledgers. Record the command, the counts and the kept list in `evidence/ac4-ledgers.txt`.
- [ ] **Step 5: Commit** `Delete finished-run ledgers from docs/plans — #5637 residue` and report the removed count, the kept list with record numbers, and the open-row count preserved.

Waived AC4: the kept list is also named in the PR body by the controller at wrap-up, not by a committed test.
