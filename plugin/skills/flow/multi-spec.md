# Multi-Spec Sequential Flow

When multiple records are provided (e.g., `#42,#45,#48`), flow runs each one's pipeline **sequentially** in one terminal (except under the opt-in `parallel` token, step 4b) — see `SKILL.md`'s Input resolution for how each form resolves. Everything below is keyed by `{N}`, a record id.

## Validation

Before starting, validate the list:

1. **Parse** — split on commas, resolve each to a record (`materialize.md`)
2. **Prerequisites** — check that each target's `blocked-by:` dependency (`materialize.md`'s Populating the header — sourced from `record.js`'s `parseDependencies`, `facets.blockedBy`, or the native dependency API depending on driver/`work-links`) is satisfied. A qualified `owner/name#N` entry is another repository's issue — never an in-run edge and never this repository's `#N`; its verdict is Validation step 3's cross-repository `--blocker-landing` entry under either `work-links` value, whether it was linked natively or declared by a `Blocked by owner/name#N` body line (`multispec-dependency-ordering.md`). Reject any target with unmet prerequisites.

> A record-reference target's dependency data (`blocked-by:`) is read via `materialize.md`'s Resolution step — read-only, safe before any run dir or worktree exists — or the materialized header once composed; see Steps 3-4 below. Cross-spec conflict detection (Step 5) reads the record body's `### Key Files` subsection, via the same `groupByFileOverlap` primitive `/claude-tweaks:help`'s and `/claude-tweaks:specify`'s own conflict detection already use — see "Cross-spec conflict detection" below.

> **Parallel execution:** frontmatter/record reads across N targets (step 3) are independent — run concurrently.

3. **Pre-flight** — collect each target's set from `materialize.md`'s Resolution (facets + body, read-only): `blocked-by:` dependencies, `surface:`/`design-intent:` via the lift rule, and key files from the body's `### Key Files` subsection. These feed the ordering check, Pipeline Preview, conflict detection (Step 5), and Step 4a's merge-state gate. `bin/preflight-records.js {targets in run order} [--work-links native|body-text] [--repo [host/]owner/name] --merge-gate --blocker-landing --integration-branch "$INTEGRATION_BRANCH"` mechanizes this step — and Step 5's conflict detection, Step 4a's gate and the out-of-run blockers' landing verdicts (`multispec-dependency-ordering.md`), in one call, never a second invocation (the gh-absent `--blocker-states-json` re-run aside; on a resume whose step list has neither `build` nor `test`, the build has run, so leave `--blocker-landing` off, as `validation.md`'s 2.7b skips) — printing `{records, overlapGroups, directOverlaps, workLinks, mergeGate}` with `blockerLanding` on each record (exit 0 success, 1 any fetch failed with every failing record named or the blocker-landing query failed, 2 malformed or a `--waves` dependency cycle); `$INTEGRATION_BRANCH` resolves per `_shared/integration-branch.md`; see its `--help` for details. On a non-zero exit, or with no `gh`, follow `multispec-preflight-failure.md` in this skill's directory.
4. **Dependency-aware ordering** — Exit-0 envelope only — see "Dependency-aware ordering" below. Topologically sort and reconcile with the user's order.
4a. **Merge-state gate** — a target demanding an in-run prerequisite already be merged to the integration branch is split out before claiming, never asked; see `multispec-merge-gate.md` in this skill's directory.
4b. **Parallel waves (`parallel` only)** — add `--waves` to step 3's call and plan independent-record waves from this DAG; see `multispec-parallel-waves.md`.
5. **Conflict detection** — Exit-0 envelope only — see "Cross-spec conflict detection" below. Warn on overlapping key files (`### Key Files` in each record body).

## Dependency-aware ordering

A target may declare prerequisite records — `blocked-by:` on the record (materialized header, or live via `materialize.md`'s Resolution) — and the user's order on `$ARGUMENTS` (`/flow #157,#159,#160`) may not match the dependency graph. Read `multispec-dependency-ordering.md` in this skill's directory for the full procedure: the DAG build, cycle hard-fail, topological sort, the `AskUserQuestion` reconciliation (with its `auto`-mode default), and the check for a dependency on a target not in the run.

## Cross-spec conflict detection

When two specs in the run declare overlapping files, sequential execution can compound (spec 159 builds on spec 157's changes, possibly conflicting with what its spec assumed) and future parallel execution would conflict outright. Read `multispec-conflict-detection.md` in this skill's directory for the procedure (the `groupByFileOverlap` primitive and the Key-Files-absence warning), the Pipeline Preview footer presentation, and the anti-patterns (never hard-fail, never suppress the footer, never auto-reorder to dodge a conflict).

## Run directory layout

Multi-record runs use a parent run directory with per-spec subdirectories so the consolidated end-of-run Review Console can read every record's outputs. `{N}` in the subdirectory pattern `spec-{N}/` is the record id (`materialize.md`'s Multi-record layout).

The parent directory is created under `$RUN_ROOT`, not the current directory — same anchoring
requirement as the single-spec case (`manifesto.md`'s Path conventions, `_shared/pipeline-run-dir.md`'s
Anchoring section). A bundle dispatched by `/claude-tweaks:dispatch` runs this creation step from
inside that group's worktree, so skipping anchoring here would trap the whole run (parent dir, every
`spec-{N}/` subdirectory, and their `decisions.md`/`staged/`) inside a worktree a later cleanup could
destroy.

```
$RUN_ROOT/.claude-tweaks/pipelines/{ISO-timestamp}-spec-{N1}-{N2}-{N3}/
├── config.yml          ← Manifesto answers (one for the whole run)
├── manifest.yml        ← Multi-record metadata (record/spec IDs, order, statuses)
├── decisions.md        ← Run-level audit log (freeform-issue translations log here)
├── staged/             ← Run-level staged items (translation-{issue}.md) — read by the consolidated console
└── spec-{N}/           ← Per-record subdirectory (one per record; `work/{N}-spec.md` holds the materialized file — see `materialize.md`)
    ├── config.yml      ← Copy of the parent's, written by the per-spec scaffolding step below ("Scaffold the per-spec subdirectory")
    ├── decisions.md
    └── staged/
```

The slug convention, the per-spec `config.yml` copy, and `manifest.yml`'s field-by-field description — including the `phase`/`phases[]` transition log `spec-status` writes (#1928) — are in `multispec-run-dir-layout.md` in this skill's directory.

## Execution

A `record-steps=` resume follows `steps-and-gates.md`'s Per-record resume over this section: no Pre-flight Verify Sweep, no re-scaffold of a record that has a `spec-{N}/config.yml`, and each record runs its own list, not the full pipeline.

**Create `manifest.yml` once, before spec 1's first `spec-status` call** (parent dir and Manifesto `config.yml` exist): `node "${CLAUDE_PLUGIN_ROOT}/bin/hooks.js" manifest-init --run "{parent}" --specs {N1},{N2},{N3}` — a resume re-run keeps every spec's status and `phases[]` (#3035).

### Pre-flight Verify Sweep (once, before spec 1)

Before spec 1's pipeline begins, run `test/verification.md` Steps 1-2 **once** against the unmodified base and record any failures to the **parent** run directory's ledger — read `multispec-preflight-sweep.md` in this skill's directory for the procedure, the silent-on-clean rule, and how later specs cite it.

Run each spec's full pipeline in order. Each spec completes its pipeline (build → test → review → wrap-up) before the next begins.

**Spec-N verification is scoped** (`test/verification.md`'s table, #1801): a bookkeeping-only delta (ledger rows, `work/*-spec.md`) resolves to `none`, logging `still-verified: bookkeeping-only delta ({paths})`.

**Boundary freshness check (spec 2 onward)** — before each spec's per-spec scaffold below, read `multispec-freshness.md` in this skill's directory and run its per-boundary check: trivial drift merges automatically with a parent-`decisions.md` entry; a merge conflict, or a clean merge whose incoming diff overlaps run-modified paths or the remaining specs' Key Files, escalates as a run-level HARD-GATE (fires in `auto`; `MULTISPEC_KEEP_GOING` does not bypass it). Spec 1 needs no check — the creation-time catch-up (Shared-worktree Step 1) just ran.

**Scaffold the per-spec subdirectory before exporting its `PIPELINE_RUN_DIR`** — read `multispec-config-scaffold.md` in this skill's directory for the concrete `mkdir`/`cp`/`touch` step, its ordering rule, and why the parent-level Manifesto (Step 3) does not itself perform this copy (`#678`; `#925`).

For each per-spec invocation, `/flow` exports these environment variables (the last is conditional on the caller, not always set):

| Variable | Value | Purpose |
|---|---|---|
| `PIPELINE_RUN_DIR` | `{parent}/spec-{N}/` | Per-spec namespaced dir — skills write `decisions.md` and `staged/` items here |
| `MULTISPEC_REVIEW_DEFER` | `1` | Signals `/wrap-up`'s Phase 4 to skip the per-spec Review Console — the consolidated end-of-run console handles all approvals |
| `MULTISPEC_PARENT_DIR` | `{parent}/` | Pointer to the parent run dir — read by the consolidated console at end-of-run |
| `MULTISPEC_KEEP_GOING` | `1` (when `keep-going` arg set) | Signals per-spec pipelines to continue the multi-spec run after this spec's HARD-GATE failure |
| `MULTISPEC_SHARED_WORKTREE` | `1` (when `worktree` strategy resolved) | Signals per-spec `/build` Common Step 1 to skip worktree creation — the run's single shared worktree already exists and the pipeline is running inside it |
| `MULTISPEC_PARALLEL_WAVE` | `1` (a `parallel` wave member only) | Signals the member's `/build` and `/test` to skip the restamp, draft PR and phase-exit pushes, and to write their ledger to `{PIPELINE_RUN_DIR}/ledger.md` — `multispec-parallel-waves.md` |
| `MULTISPEC_CURATION_DEFER` | `1` (same condition as `MULTISPEC_REVIEW_DEFER` — multi-spec run, `auto`/`hybrid` mode) | Signals `/wrap-up`'s Phase 1 Reflect and Phase 2 Run the engine to skip their per-spec passes — the consolidated end-of-run batch pass (`multispec-batch-curation.md`) covers the full multi-spec diff once instead of once per spec |

**Per-record review range (#4741).** `/flow` never computes or carries a base sha for a record's `/claude-tweaks:review`: with `MULTISPEC_PARENT_DIR` exported, review Step 2 resolves `{base}` as the parent of the record's oldest materialize commit (the one adding `spec-{N}/work/{N}-spec.md`, found by path) and `{branch}` as `HEAD`, so the controller passes no range and builds the review context once, from that base.

Note on claim ownership for a dispatched bundle: each spec's own `PIPELINE_RUN_DIR` above is the per-spec `{parent}/spec-{N}/` subdirectory, but the claim `/claude-tweaks:dispatch` wrote (Step 4) is keyed to the **parent** directory's basename — the identity dispatch minted for the whole group. Per-spec `/wrap-up` Section E claim release is deferred under `MULTISPEC_REVIEW_DEFER=1` for exactly this reason (see `wrap-up/cleanup-procedures.md`'s Multi-spec defer behavior); the actual release happens once, at end-of-run, in `multispec-review-console.md`'s "Shared teardown," which resolves the ownership check against `basename($MULTISPEC_PARENT_DIR)`, not any per-spec `$PIPELINE_RUN_DIR`.

### Phase-progress banner and per-spec completion summary (#690)

For every phase of every spec, `/flow`'s Step 4 "Announce" bullet writes `manifest.yml`'s status transition and prints the progress banner as a side effect — read `multispec-progress-banner.md` in this skill's directory for the full mechanism (the `spec-status` call shape, the per-spec completion summary, and why the deferred outcome is always the literal word `deferred`).

### Shared worktree (sequential multi-record/multi-spec)

When `worktree` is specified, a sequential run uses **one shared worktree for the whole run — NOT one per record.** All records build and commit into the same worktree on a single feature branch, and the branch is finished **once** at the end of the run.

1. **Create once, up front** — before calling `EnterWorktree(name=...)`, run
   `_shared/worktree-setup.md`'s "Adopt-or-create" gate (an interactive session under this
   project's `worktree-always` policy is always already isolated by the time `/flow` runs, so
   this call would otherwise refuse every time). **Adopted** (already isolated, clean tree, branch not merged): the
   branch is whichever branch the session was already on — recorded as-is, not renamed to match
   the convention below. **Created** (not isolated, dirty, or on a merged branch): `/flow` creates a single worktree
   from the current local HEAD
   following `skills/build/worktree-setup.md` (including its Step 4 unconditional catch-up with
   the integration branch). The branch covers the whole run: `flow/spec-{N1}-{N2}-{N3}` (for runs
   longer than 3, use `flow/spec-{N1}-…-{Nlast}`; the manifest holds the full list) — `{N}` is the
   record id, the same keying as the run directory layout above. This branch slug is exactly the
   kind `build/worktree-setup.md`'s "Worktree name derivation" section requires sanitizing before
   it reaches `EnterWorktree` — pass it through that section's `sanitizeWorktreeName()`
   (`bin/lib/worktree/name.js`), not the raw `flow/spec-{N1}-…` string: `/` is a valid segment
   delimiter in `EnterWorktree`'s accepted charset, but the characters within each segment still
   need sanitizing (#814). Either way, `/flow` ends this step `cd`'d into the worktree — adopted
   or created.

   **Create the open-items ledger here (#3036)** — right after the worktree exists (adopted or
   created), before any record's build: one ledger for the whole run, at the run-level scope (the
   parent run dir `{parent}/`, exported later as `$MULTISPEC_PARENT_DIR`; never a per-spec
   `spec-{N}/` dir), via `/claude-tweaks:ledger`'s create operation — `{feature}` is the shared
   spec-slug (`spec-{N1}-{N2}…`, the same key `wrap-up/cleanup-procedures.md`'s multi-spec ledger
   caveat uses) — logged to `{parent}/decisions.md` as
   `AUTO {time} — flow: created open-items ledger {path}. Reversibility: n/a.` — then follow
   `/claude-tweaks:ledger` Create's "At a post-worktree creation point" paragraph (resume no-op,
   held Step 2 notes appended, ledger committed by explicit path). This is the
   multi-spec run's single creation point — `build/worktree-setup.md` Step 4.6 skips under
   `MULTISPEC_SHARED_WORKTREE=1` for that reason.
2. **Per-record builds skip creation** — `/flow` exports `MULTISPEC_SHARED_WORKTREE=1` and runs every record's pipeline inside the shared worktree. Each per-record `/build` Common Step 1 detects it is already inside an isolated worktree (superpowers Step 0: `GIT_DIR != GIT_COMMON`, reinforced by `MULTISPEC_SHARED_WORKTREE`) and **skips worktree creation**, committing into the shared branch. Every record — the first included — materializes as part of its own build step, writing `{parent}/spec-{N}/work/{N}-spec.md` directly into the already-existing shared worktree. This is just `materialize.md`'s worktree-first ordering applied once at the run level instead of once per record: the worktree exists before any materialization, so no record is a special case. It does NOT call `/superpowers:finishing-a-development-branch` between records.
3. **Finish once at the end** — after the last record's pipeline and the consolidated Review Console, `/flow` finishes the single feature branch via `/superpowers:finishing-a-development-branch` (merge / PR / discard). Re-check `main` divergence immediately before this step, not just at the Step 2.5 pre-flight (a point-in-time check at pipeline *start*) — a long-running multi-record run has a real window for `main` to move again while records 2..N build. If it has, rebase onto the new tip inside the worktree first (checking for real file overlap, not just presence in the diff — see the git-diff-merge-base gotcha in CLAUDE.md's Don'ts) so the branch stays fast-forward-mergeable, then proceed with the finish.

   **Sequence merge-then-suite, never the reverse.** Never start a background full-suite run while a catch-up merge is pending — a merge landing mid-run invalidates the suite (one observed run discarded two ~5-minute runs this way). Merge/rebase first; verify once quiescent.

Why shared, not per-record: sequential records in one run are one logical unit of work on one base. Per-record worktrees would each branch from that base and need N separate merges unable to see each other's commits — the divergence/stale-base problem worktrees exist to avoid. One branch accumulates the records in dependency order and merges back as a single reconciled changeset.

> Separate-terminal parallel runs (`/flow #42 worktree` in each terminal) are different — those are N independent single-record runs and each correctly gets its own worktree. See `worktree-merge.md`.

> The opt-in `parallel` token (#2677) is the one in-run exception: a wave's independent records build and test in per-spec worktrees, then merge back into the shared branch before their review — `multispec-parallel-waves.md`.

## Context cap (sequential runs)

The sequential loop gauges after each passing gate of each record (the same boundary units as `context-handoff.md`), with a step left in the run, under `auto`/`confirm`/`hybrid`, never under the `parallel` token or as a `MULTISPEC_PARALLEL_WAVE=1` wave member. One Bash call, with `{parent}` the literal parent run dir, never `spec-{N}/`, because the gauge exits 2 on a `spec-` basename:

`node "${CLAUDE_PLUGIN_ROOT}/bin/context-gauge.js" --run "{parent}" --record-steps "{value}" [--keep-going] [--no-stories]`

`--keep-going` only under the `keep-going` token, `--no-stories` only under the `no-stories` token: both live only in `$ARGUMENTS`, so a resume would lose them, and a later record's list can still hold `build`.

Everywhere the handoff procedure reads the run, a multi-spec run uses the parent, because `$PIPELINE_RUN_DIR` is the per-spec `{parent}/spec-{N}/`, which holds no `run-state.json`: `{run}` and `handoff.json` are the parent's.

Compose `{value}` in run order: a record past its list, failed under `keep-going`, or `not-run` is `none`; the current record takes its remaining steps; a later record takes its full list with `test` written out before `review`, since the auto-insert is not applied on resume. A session not launched as a dispatch Task call (`context-handoff.md`'s branch rule) leaves `wrap-up` off every list, and skips the gauge when only `wrap-up` steps remain. Result handling is `context-handoff.md`'s.

"Remaining" means after the gate that just passed, and a record's "full list" is its entry in the `record-steps=` value this agent was resumed with, else Step 1's resolved step list. Worked example, a dispatched first call (`build,test`) over #12, #34, #56, gauged after #34's `build` passed, #12 complete and #56 not started: `#12:none;#34:test;#56:build,test`. The gauge refuses a value that gives a `complete`, `failed` or `not-run` record a step (`handoff: null`, so continue in place), because the resume would re-run a finished step. Exit 2 means the gauge refused `{value}` itself (stderr names why, and the CLI writes no trace for it): correct it and re-run once, and if it refuses again log one `SKIP` per `_shared/auto-decision-log.md`'s degrade-trace rule naming stderr's first line before continuing in this agent, so the console shows why this run never handed off.

## PR phase-checklist convention (shared PR)

A multi-spec run shares one PR (`_shared/pr-early-run-lifecycle.md`); its checklist rows are **cumulative and run-level, never reset per spec**. The `polish` row in particular is decided at the run level, not from the first spec alone — present from PR creation (#3319), checked by whichever spec first runs it for real, removed only if the whole run never ran polish (#1712). Read `multispec-pr-checklist.md` in this skill's directory for the rationale and the per-spec status source.

## Failure handling (default vs `keep-going`)

Default mode stops the remaining specs on a HARD-GATE failure (compounding-risk default). `keep-going` inverts that — opt-in, for genuinely independent specs, so the consolidated console can surface every outcome together instead of stopping at the first failure. Read `multispec-failure-handling.md` in this skill's directory for the full behavior: the default-vs-`keep-going` console output shapes, the dependency-conflict warning, and the shared-worktree interaction (a failed spec's commits stay in the shared branch either way; only whether later specs keep building atop them differs).

## Mixed execution (a spec built outside /flow)

A multi-spec run in `auto` or `hybrid` mode can have a spec B implemented outside the pipeline — `superpowers:subagent-driven-development` run directly against a plan file, say — while its siblings run inside it, with B's commits on the run's shared branch. (`interactive` mode has no consolidated pass, so none of this applies there.) B rejoins with existing mechanics only, in this order, from inside the shared worktree:

1. **B's tail run, stopping before wrap-up.** `PIPELINE_RUN_DIR="{parent-run-dir}" /claude-tweaks:flow #{B} test,review,polish` — the explicit-subset form of `steps-and-gates.md`'s Step Arguments, rejoining at `test`. Both halves are load-bearing. Without `PIPELINE_RUN_DIR`, Step 2.8 (`claim-targets.md`) mints a fresh run directory and contests B's claim while the parent's claim is still live, so the call stops before Step 3. With it, Step 2.8's self-owned skip-guard passes and Step 3 adopts the parent directory (`steps-and-gates.md`'s adoption case 1) for a single-spec pipeline with no `MULTISPEC_*` variable set — a `wrap-up` there would `close-run` and archive the parent directory in its own cleanup, forfeiting step 3 below. Leaving `wrap-up` out also leaves B's merge decision open: the tail never reaches one.
2. **Record B `not-run`** through the manifest's only writer: `node "${CLAUDE_PLUGIN_ROOT}/bin/hooks.js" spec-status --run "{parent-run-dir}" --spec {B} --status not-run --phase build`, so the consolidated console's Not run / Failed footer names it. A `not-run` spec stays off the merge's issue list and its claim releases `never-started:` with its grants kept (`multispec-review-console.md`'s Shared teardown), and its `Fixes` line is rewritten to `Refs` (`_shared/pr-checklist-refresh.md`) — B's commits ship in the merge, but B's record does not close on it. Remove B's `auto:build` grant before the pass, so no `/claude-tweaks:dispatch` firing selects it once the claim releases, and close it by hand once the merge lands.
3. **The parent's consolidated pass is the run's single merge** — the parent `/claude-tweaks:flow` session continuing to `multispec-batch-curation.md`, then `multispec-review-console.md`, whose terminal decision is the merge: "Approve all + merge" under `integration-model: pr-first` (`_shared/integration-model.md`), or "Approve all, leave PR open" to hand it to a human. The batch pass scopes its diff from the merge-base with the integration branch, so B's changed files fall inside it and curation sees them once, here — the second reason the tail stops before `wrap-up`, whose own Reflect and curation would cover them again. B's own `/claude-tweaks:review` Key Learnings are not seeded into it, since the pass seeds only from completed specs. If the parent session has already ended, re-enter the pass with `PIPELINE_RUN_DIR="{parent-run-dir}" /claude-tweaks:flow #{A},#{B} review-console` (`multispec-review-console.md`'s "Re-entry after the parent session ended") — the same pass, not a second path.
4. **`close-run` on the parent comes last** — normally by the pass itself: on a merge the console's Shared teardown runs it, and under "leave PR open" the reconciler completes cleanup once the PR merges. Never run it by hand ahead of the pass.

**Never close the parent first.** Every spec that ran under `MULTISPEC_CURATION_DEFER=1` and `MULTISPEC_REVIEW_DEFER=1` skipped its per-spec Reflect, curation engine and Review Console (`wrap-up/SKILL.md`'s Multi-spec defer branches), and nothing but the consolidated pass performs them. `close-run` on the parent before that pass forfeits all three for every such spec, and nothing in `close-run` checks whether the pass ran.

**Already closed?** Only for a run whose branch has landed, or whose run dir was archived or closed: nothing re-runs the pass then. Fall back to `/claude-tweaks:wrap-up #{n}` once per record — it is record-scoped, so it recovers each record's own Reflect, curation and Review Console, never the run-level batch pass.

## Artifact-overwrite completion check (#786)

`journeys/SKILL.md` and `stories/SKILL.md` namespace their generated artifact filenames by spec
id inside a multi-spec shared worktree, so two specs can't silently overwrite each other's
journey/story file. Read `multispec-artifact-namespacing.md` in this skill's directory for the
namespacing rule's cross-reference and the completion-time check (a `git log --name-status`
walk over the run's own commit range) that verifies no overwrite happened, run before the
Consolidated Review Console renders and HARD-GATE on a detected collision.

## Consolidated Review Console (end of run)

After every spec's pipeline reaches `/wrap-up`'s Phase 4 execution step (or the run aborts at a HARD-GATE failure), `/flow` runs **one consolidated Review Console** in `auto` or `hybrid` mode, replacing the N per-spec consoles that would otherwise interrupt the user between specs. For the full procedure, template, run-directory layout, approval/override/stop semantics, and the not-run footer for aborted runs, read `multispec-review-console.md` in this skill's directory.

In interactive mode, per-spec consoles run inline as today — no consolidation step.

## Multi-Spec Summary

Read `multispec-summary.md` in this skill's directory when rendering — the template and outcome-column vocabulary live there.
