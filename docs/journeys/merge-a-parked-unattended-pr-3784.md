---
files:
  - plugin/skills/wrap-up/merge-mode.md
  - plugin/skills/wrap-up/SKILL.md
  - plugin/skills/wrap-up/flags.md
  - plugin/skills/_shared/pr-first-merge.md
  - plugin/skills/flow/summary-template.md
  - plugin/bin/lib/hooks/run-dir-resolve.js
  - plugin/skills/_shared/pipeline-run-dir.md
  - plugin/bin/post-merge-run.js
  - plugin/bin/lib/reconcile/post-merge.js
  - plugin/bin/lib/hooks/teardown-run.js
  - plugin/bin/lib/run-liveness/index.js
  - plugin/skills/wrap-up/cleanup-procedures-execution.md
  - tests/wrap-up-merge-mode-conformance.test.js
  - plugin/skills/wrap-up/needs-human-merge-ask.md
---

# Merge a Parked Unattended PR

**Persona:** a maintainer whose repo runs at `autonomy: unattended`. A `/claude-tweaks:flow` run ended with its PR parked as `pending-review`. They read the summary and say "go ahead, merge it", in the same session, while the run's context is still loaded. Or the run was parked by another session, such as a `/claude-tweaks:dispatch` firing, and they merge it later from their own session; step 6 covers how that run is torn down.

**Goal:** the PR merges now, in this session. That means acceptance labeling, the merge-verification gate, worktree teardown, claim release, and archival, with no Review Console question and no hand-run merge procedure. If the PR has gone `DIRTY` since the run parked, the agent resolves the conflict when both sides' intent survives, and otherwise stops cleanly.

**Entry point:** the flow summary's Resume-to-merge row, which under `consoleAutoResolve` reads `/claude-tweaks:wrap-up {target} merge`.

**Success state:**
- The PR is squash-merged under a `human-approved` subject.
- The run's worktree is removed, after the containment proof, and its remote branch is deleted.
- The claim is released, and the run dir is archived last.

When it cannot merge, the outcome is `pending-review` with the PR ready and a stated reason, never a silent park.

When it merges a run another session parked while run-liveness still reads that session `live` or `unknown`, the outcome is `merged` with a `cleanup: teardown-run failed — {line}` entry, and the worktree and branches stay for that session or the reconciler.

## Steps

### 1. Pick the merge row from the summary
- **URL:** `flow/summary-template.md`'s Resume-to-merge row
- **Action:** read the row and run it, or tell the agent "go ahead" and let it run it.
- **Should feel:** like the recommended next step actually does the thing it names.
- **Should understand:** the row depends on the run's ceiling.
  - If `bookkeepingPermissions(ceiling).consoleAutoResolve` is true (`unattended`), the row is the merge-mode command.
  - At any other ceiling it stays `PIPELINE_RUN_DIR=… /claude-tweaks:flow "{target}" wrap-up`, which re-offers the console's merge question. Under `unattended` that resume would re-resolve the console with no question and re-park the PR.
  - When the park came from a needs-human merge-check and the run's own session held `AskUserQuestion`, the merge decision was already asked once (`wrap-up/needs-human-merge-ask.md`, #6911); this row is the handoff left after a `Leave PR open` answer or a headless run, and a `Merge` answer to that question enters this same merge mode.
- **Red flags:**
  - An `unattended` summary that still recommends the flow resume row.
  - The merge row rendered with the PR number in place of the record reference.

### 2. Run `/claude-tweaks:wrap-up #{n} merge`
- **URL:** `wrap-up/SKILL.md`'s Phase 1 router, then `wrap-up/merge-mode.md`
- **Action:** the command routes to merge mode, which adopts the parked run's directory.
- **Should feel:** immediate. One command, no prompts.
- **Should understand:**
  - **When it routes.** The router fires only when the arguments are nothing but `merge`, at most one record reference, and wrap-up's own tokens. Free text like "fix the merge bug" stays conversation-based work.
  - **Run adoption.** Merge mode adopts the run the way the explicit `#{n}` re-entry does. That is not `resume`: a parked run is never `interrupted`. When wrap-up already closed it, merge mode adopts it through `resolve-run-dir --archived`, read-only. That covers a run moved to `archive/`, and a `clean` run `archive-run` refused, as long as the run records a PR and no newer run of the same record is still open (#4677).
  - **Whose run it adopts.** `resolve-run-dir --spec-slug "spec-{n}"` matches the slug as a whole `-`-delimited name segment, so `spec-378` adopts `…-spec-378` (or a multi-spec `…-spec-378-379`) and never a `…-spec-3784` neighbour's run (#3865).
  - **How the run is bound to the record.** The adopted run's `config.yml` `spec:` value must equal `{n}`; a mismatch stops before any merge step and names both records. An express-lane run carries that line too (#5347), so its waiting PR merges here without a binding judged by hand.
  - **When neither lookup resolves,** it stops and names the record. It never mints a run dir.
  - **When a newer run is still open.** If a newer run for the same record is `interrupted`, or `active` but not adoptable, the `--archived` lookup refuses instead of adopting the older closed run. Its message names that newer run and says to resume or close it. The older run's PR is still `OPEN`, so the `OPEN` precondition in step 3 would not catch it, and merging it would skip the newer run.
- **Red flags:**
  - A bare `merge`, or `merge` with `cleanup-only`, `--dry-run` or `resume`, doing anything but report the tokens and stop.
  - `--dry-run` performing a real merge.
  - Merge mode for `#378` adopting a run dir whose name ends `-spec-3784` or `-spec-3784-3790` — another record's PR and claim.
  - The command the flow summary recommended stopping with "no pipeline run directory resolved" because wrap-up already archived the parked run (#4437's run, #4677).
  - The `--archived` fallback adopting a live `interrupted` run, or a run that records no PR.
  - The `--archived` fallback adopting an older closed run, and merging its PR, while a newer run of the same record is still `interrupted` or `active`.

### 3. Pass the preconditions
- **URL:** `merge-mode.md`'s Preconditions
- **Action:** the agent checks three things: `integration-model: pr-first`, a `pr` object in `run-state.json`, and the PR `OPEN` or `MERGED`.
  - An `OPEN` PR goes on to step 4.
  - A `MERGED` PR (an armed auto-merge, a merge queue, or a human merged it first) skips steps 4 and 5. It goes to `merge-mode.md`'s `## Already merged` section, which runs the post-merge closes once through `bin/post-merge-run.js` and then step 6's teardown from Step 4.1 on.
- **Should feel:** safe to re-run. A second invocation on an already-merged PR reports `already done` for each step the first one finished, and changes nothing.
- **Should understand:**
  - **Failed preconditions.** Each one is named, and none of them runs a merge step first. A `CLOSED` PR stops with no cleanup.
  - **Already merged.** The outcome is `merged`, led by an `already merged {mergedAt} by {mergedBy}` line. A post-merge close that failed gets its own `cleanup:` line, never `ran`.
  - **In flight.** If another process holds the run's post-merge claim, the line reads `in-flight`, never `ran`. For an archived run that holder can only be another merge-mode invocation, so the line also names `/claude-tweaks:wrap-up #{n} merge` again in case that holder died or stalled: a re-run takes over a dead holder's claim at once, a live holder's claim it has not refreshed for `CLAIM_MAX_IDLE_MS`, and a claim naming no holder once it is past its 10-minute stale window. When this invocation's own pass had its claim taken over by another pass after changing GitHub, the `in-flight` line also states what it changed (parents closed below the oversight floor, records reopened or closed), so it never reads as a pass that did nothing.
  - **Which step failed.** The CLI's `verdict` and `failedSteps` pick the lines. A Step 4.0 failure names the records it left unsettled, a Step 4.0b failure names each parent it could not close, and a step that ran clean is never reported failed. A CLI crash, or output that will not parse, still reports `cleanup: post-merge closes failed` and names the re-run.
  - **No retry after a recorded failure.** Once the closes ran, their marker is written, so a re-run reports `already done` and retries nothing. That failure line names `/claude-tweaks:tidy`'s `parent-gate` backstop instead of a re-run.
  - **Closes ran, marker missing.** When the marker write fails, or the CLI throws after Step 4.0b's closes ran, the entry is a `cleanup:` failure line that adds `, Step 4.0b {reason} on #{parent}` for each parent Step 4.0b left open. No marker was written, so this line does name the re-run, which tries the closes again (#4798).
  - **Nothing left to close.** A Step 4.0b skip that names no parent, such as an `invalid-risk-floor`, on a merge whose closing records were all closed after the close window, leaves no parent open. The line still reads `ran` and adds `, Step 4.0b skipped — {reason}`. The same skip on a merge with records still to close is a Step 4.0b failure (#4798).
  - **What pins this.** `tests/wrap-up-merge-mode-conformance.test.js` reads this journey and fails if this step stops naming the `## Already merged` route. It also pins the merge-mode, Conflict and summary-row prose the other steps cite.
- **Red flags:**
  - A merge or acceptance-label step on a closed or merged PR.
  - An already-merged PR that stops with no cleanup, or reports a failed post-merge close as `ran`.
  - An `in-flight` result reported as `ran`.
  - A CLI crash or unparseable output reported as anything but a `cleanup:` failure line naming the re-run.

### 4. Merge through the shared procedure
- **URL:** `_shared/pr-first-merge.md` Steps 1-3 (acceptance labeling, curation guard, mark ready, the merge-verification gate, the merge), read through the composed `merge` bundle
- **Action:** the agent runs the same procedure every merge site uses, tagged `human-approved`.
- **Should feel:** identical to an auto-merge, except that the subject credits a human.
- **Should understand:**
  - **Acceptance labeling** runs unconditionally, because merge mode never trusts that the parked run did it.
  - **Recognized signatures.** `gh pr merge --auto` failing with "Protected branch rules not configured" is branch 1's recognized signature, and it lands on the immediate `--squash`.
  - **Other errors.** Only an unrecognized error re-reads `mergeStateStatus` before accepting `pending-review`.
- **Red flags:**
  - A `"Review Console"`-headed question.
  - A run of `console-resolve.js`.
  - A merge whose subject lacks the `human-approved` tag.

### 5. Resolve a conflict, or stop cleanly
- **URL:** `pr-first-merge.md`'s Conflict path (the attended-branch pointer), then `merge-mode.md`'s `## Conflict`
- **Action:** if the PR went `DIRTY`, the agent makes the one update-from-base merge.
  - Where both sides' intent can be kept, it resolves the conflict.
  - An `IL-{N}` collision renumbers the branch's own entry and its citations.
  - With a `ci` source for the suite it commits and pushes the resolution, then runs the scoped `verify.js` invocation on that pushed head and takes the suite's verdict from CI. With no ci source it runs the full suite through `verify.js` first, then commits and pushes. Either way it then re-enters the merge-verification gate.
- **Should feel:** like a careful colleague merged main in, not like a guess.
- **Should understand:**
  - **One attempt only.** A second `DIRTY` after the push reports `pending-review` (`moving-target`).
  - **When it stops.** A conflict needing a judgment between the two intents, or a red suite before any push, runs `git merge --abort`, leaves the PR ready, and names the files. A red CI verdict after the push reports `pending-review` (`red-suite`) naming the failing suites; nothing is reset or force-pushed.
  - **Other callers.** Headless callers still stop at the first conflict marker.
  - **CI first, this machine only when CI cannot answer.** With a `ci` source the resolution is pushed before it is verified, and stays unverified until CI's verdict on that head is read; the merge question waits for it. A suite CI cannot answer (exit 3) is re-run once with `--local`, and the reason is logged. Either verify runs from the worktree after a standalone `cd "{worktree-path}"`, never through `--cwd`, which `verify.js` refuses for another checkout (#3799). With no ci source the suite runs here with `--local` before the push, since under a declaration's `"localRuns": "on-request"` an unscoped run naming a CI-declared suite exits 2 without `--local` (#5370).
- **Red flags:**
  - A resolution that drops one side's change.
  - A renumbered integration-branch incident entry.
  - A merge after a red suite.
  - A second conflict round.

### 6. Read the outcome and the cleanup
- **URL:** the closing report (`merged`, `armed`, or `pending-review`) and `{run-dir}/decisions.md`
- **Action:** on `merged`, the agent works through the cleanup in this order:
  1. The post-merge reopen pass (Step 4.0), which reopens any record the merge closed that the PR body kept open.
  2. The below-floor parent close (Step 4.0b), which closes a decomposition parent whose last sub-issue this merge closed, when no sub-issue exceeds the oversight floor.
  3. Release-carrier tracking (Step 4.1).
  4. The worktree teardown, which covers close-run, the containment proof, `ExitWorktree`, and the remote-ref delete.
  5. The claim release.
  6. Step 4.2's reconcile, last.
- **Should feel:** finished. Nothing is left for a later session to tidy, except a teardown the report names as refused because the parking session is not yet provably dead.
- **Should understand:**
  - The reconcile runs last because its archive check moves the run dir, and a `decisions.md` line written after it would recreate it.
  - **A run parked by another session.** A dispatch-parked run is recorded by the session that parked it, so a later session's `teardown-run --merged` acts on it only when run-liveness reads that owner `dead`. It then prints `owner: session {owner} is not running (run-liveness: dead) — merged teardown proceeds from this session`, unlocks the dead session's orphaned worktree lock, and removes the worktree, local branch and remote branch (#5293).
  - **A live or unknown owner.** If the owner reads `live` (for example, it died within the last 10 minutes) or `unknown`, the call removes nothing and prints `state: refused — run recorded by another session (run-liveness: {verdict}); …`. The report relays that as `cleanup: teardown-run failed — {line}`, and the outcome stays `merged`. A later `/claude-tweaks:wrap-up #{n} merge` re-run finishes once the owner reads `dead`. A persistent `unknown` leaves it to the reconciler's reap.
- **Red flags:**
  - A run dir re-created under `.claude-tweaks/pipelines/` after archival, or a worktree removed without the containment proof.
  - A later-session merge whose parking session is long dead that still ends with the worktree, local branch and remote branch in place (#5293's incident: PRs #4948 and #4963).
  - A teardown that removes anything while the owning session reads `live` or `unknown`.

## Origin
- Created during build of #3784. The record adds `wrap-up/merge-mode.md` and the `merge` routing token, an attended Conflict-path branch, and the `consoleAutoResolve` summary row. It was observed on #3712's run (PR #3749): the summary recommended a resume that would have re-parked the PR, and the human's "go ahead" had to be honored by running the merge procedure by hand.
- Updated during build of #3865: Step 2's run adoption now matches the record's spec slug as a whole name segment, not a substring, so a record never adopts a run belonging to another record whose number starts with the same digits.
- Updated during build of #4677. Step 2 now falls back to `resolve-run-dir --archived` for a parked run that wrap-up already closed and archived. On #4437's run (PR #4662), the summary's recommended `/claude-tweaks:wrap-up #4437 merge` stopped at resolution, and the run dir had to be bound by hand. The build's review then made the fallback refuse when a newer run of the same record is still open.
- Updated during build of #4692. Step 3 now finishes a PR that something else already merged: merge mode's `## Already merged` section runs the post-merge closes through `bin/post-merge-run.js`, then the teardown. Before this, such a PR stopped the command with no cleanup.
- Updated during wrap-up of #4692, after its review's fix wave. Step 3 now covers the `in-flight` result, a failure line per failed step, a CLI crash or unparseable output, and why a failure in closes that already ran is not retried.
- Updated during wrap-up of #4798 (run `2026-11-03T201056-record-4798`). Step 3 now covers a failed marker write that names the parents Step 4.0b left open, and a step-wide Step 4.0b skip with nothing left to close, which reads `ran` with a note instead of a failure.
- Updated during build of #4797 (run `2026-11-04T064811-record-4797`). Step 3's **In flight.** case now names all three takeovers a re-run makes (a dead holder at once, a live holder idle past `CLAIM_MAX_IDLE_MS`, an ownerless claim past the 10-minute stale window) and states the GitHub changes this invocation's own pass made before another pass took its claim over.
- Updated during build of #5293 (run `2026-11-13T003948-spec-5293`). Step 6 now covers a run parked by another session: `teardown-run --merged` tears it down from the later session when run-liveness reads the owner `dead`, unlocking its orphaned worktree lock first, and otherwise refuses with the verdict named. Observed on PRs #4948 and #4963, where both merges landed but each left its worktree, local branch, remote branch and run directory behind.
- Updated at wrap-up of #5370: Step 5 notes that the Conflict path's suite run passes `--local`, since the resolved merge is unpushed and a declaration's `localRuns` refuses an unscoped run without it.
- Updated during build of #6656: with a `ci` source, Step 5's Conflict path pushes the resolution and takes the suite's verdict from CI instead of running the whole suite on this machine; the local `--local` run is kept for a suite CI cannot answer and for a project with no ci source.
- Updated during build of #6911 (run `2026-12-09T171940-spec-6911`): Step 1 notes the needs-human merge question asked at the end of wrap-up, after which this row is a handoff and a `Merge` answer enters merge mode.
- Updated during build of #5347 (run `2026-11-13T085544-spec-5347`). Step 2 now states the `config.yml` `spec:` binding check, which an express-lane run passes since its `configSet` records the run's record. Observed on #5338, whose express run had no `spec:` line and was bound by hand.
