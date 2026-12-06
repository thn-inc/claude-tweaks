---
name: test
description: Use when you need to run verification checks (types, lint, tests) or validate QA stories — the mechanical "does it work?" gate.
argument-hint: "[types|lint|unit|integration|e2e|affected|qa|all|full|skip-qa|<path>] [tag=<tag>] [story=<name>] [retry=<path>] [journey=<name>] [dir=<path>] [priority=<level>] [max_parallel=N] [timeout=<ms>] [headed]"
---

# Test — Verification Gate

Mechanical pass/fail gate — types, lint, tests, QA story validation. Answers "does it work?" without analytical judgment. Part of the workflow lifecycle:

Lifecycle: `/claude-tweaks:stories` → **`/claude-tweaks:test`** → `/claude-tweaks:review`

## When to Use

- After making changes and before committing — quick sanity check
- During development to verify a specific module or feature
- When `/claude-tweaks:review` is overkill — you just want to know if things pass
- After resolving merge conflicts
- Before starting `/claude-tweaks:review` to catch obvious failures early
- When CI fails and you need to reproduce locally
- When QA stories exist and you want to validate them against a running app
- After `/claude-tweaks:stories` generates or updates YAML stories
- The user says "run tests", "does it pass?", "check types", "lint this", or "run QA"

## Input

`$ARGUMENTS` controls scope and mode:

| Argument | Behavior |
|----------|----------|
| *(none)* | Standard suite — run all checks documented in CLAUDE.md (types + lint + tests); under the declaration's `localRuns`, the scoped invocation, never `full`'s unscoped run (`verification.md`) |
| `types` | Type checking only |
| `lint` | Linting only |
| `unit` | Unit tests only |
| `integration` | Integration tests only |
| `e2e` | End-to-end tests only |
| `{file or directory path}` | Run tests scoped to that path |
| `{test name pattern}` | Run tests matching the pattern |
| `affected` | Run tests affected by this run's changed-file set — `verify.js --changed-files` (committed changes since the last full pass ∪ the working tree; see `verification.md`'s scoping table) |
| `qa` | QA story validation only — run YAML stories against a running app |
| `qa tag={tag}` | QA stories filtered by tag (e.g., `qa tag=smoke`) |
| `qa story={name}` | QA — single story by name (substring match) |
| `qa retry={path}` | QA — re-run only failed stories from a previous run |
| `qa affected` | QA — run only stories whose `source_files` overlap the same `--changed-files` set |
| `qa journey={name}` | QA — run only stories with `journey: {name}` (kebab-case, case-insensitive match against the story's `journey:` field; e.g., `qa journey=profile-settings`) |
| `qa dir={path}` | QA — override the stories directory (default `stories/`) |
| `qa priority={level}` | QA — only run stories at or above the priority threshold (`high` > `medium` > `low`; stories without `priority` are treated as `medium`) |
| `qa max_parallel={N}` | QA — max concurrent agents per dependency tier (default `4`) |
| `qa headed` | QA — show the browser windows (default is headless) |
| `qa timeout={ms}` | QA — override the per-agent timeout in milliseconds (default `300000`, i.e. 5 minutes); e.g. `qa timeout=600000` for a slow staging environment, or `qa timeout=60000` for fast-fail local iteration |
| `all` | Standard suite (types + lint + tests, as with no argument) AND QA story validation |
| `full` | The whole suite here: every suite's full command on this machine (`verify.js --local`, no `--scope`), never skipped by Skip-if-recent. Under the declaration's `localRuns` it is the only way to ask for the whole suite on this machine <!-- local-run: by-name --> |
| `skip-qa` | Run types/lint/tests only. Skip QA story validation **even when stories exist**. (Step 1.5 Design CLI gate still runs — see that step for details.) |

Multiple arguments can be combined: `/claude-tweaks:test types lint` runs both type checking and linting.

## Pipeline Context Awareness

When running inside a `/claude-tweaks:flow` pipeline, `/test` reads context from previous steps:

| Variable | Source | Effect |
|----------|--------|--------|
| `VERIFICATION_PASSED` | Set by `/claude-tweaks:build` Common Step 5 | Skip types/lint/tests when `VERIFICATION_SHA` equals `HEAD` — they already passed in build. QA still runs if stories exist. |
| `VERIFICATION_SHA` | Set by `/claude-tweaks:build` Common Step 5, alongside `VERIFICATION_PASSED` | The commit build's verification ran against. Compared to current `HEAD` before honoring the skip (see `verification.md`'s "Skip-if-recent") — a mismatch means the tree changed since build passed, so the Mismatch branch runs the scoped verify (the full procedure without a scope declaration) instead of skipping. |
| `STORIES_DIR` | Set by `/claude-tweaks:stories` or auto-detected | Directory containing QA story YAML files |
| `DEV_URL` | Set by `/claude-tweaks:stories` or auto-detected | Dev server URL for QA execution |

A `VERIFICATION_PASSED=true` bullet below applies its skip only when `VERIFICATION_SHA` equals `HEAD`. On a mismatch, run `verification.md`'s Mismatch branch in place of that skip (a bookkeeping-only delta runs no suite, and the runner re-stamps `HEAD`); once it passes, the rest of the bullet (QA selection, `skip-qa`, `TEST_PASSED=true`) applies as written, except that when suites re-ran the Mismatch branch's own note ("Verification re-run — tree changed since build's pass …") replaces a "passed in build" report.

**Pipeline behavior:**

- `full` argument → none of the skips below apply: run the Whole suite here (`full`) subsection below whatever `VERIFICATION_PASSED`, `VERIFICATION_SHA` or the runner stamp says
- `VERIFICATION_PASSED=true` + no stories → skip verification, report "passed in build, no QA stories", set `TEST_PASSED=true`
- `VERIFICATION_PASSED=true` + stories exist → skip verification, then **select stories by `source_files` ∩ the changed-file set** (`node "${CLAUDE_PLUGIN_ROOT}/bin/verify.js" --changed-files --ignore-stamp --integration-branch {ref}` — `--ignore-stamp` (#3048) reads the run's whole branch diff — why: `verification.md`; exit 1 means no base resolved: never treat it as an empty set, fall back to the full story set; exact repo-relative path match; a story with no `source_files` field is always included): one or more matches → run only those; zero matches → apply `design-wrapper/frontend-detection.md`'s Layer 3 sniff to the changed-file set, read once, regardless of the record's materialized `surface:` (#2745 — a `surface: web` header does not by itself mean this diff touched a UI file; a loader/route/config-only change on a web-surface record must not skip the sniff) — any UI trigger file → run the full story set (this is also what still covers #808's original concern: a brand-new UI feature whose stories don't carry `source_files` yet always touches at least one Layer-3-recognized file, so it still runs full); none → report `QA: skipped — no affected stories ({n} stories considered, {m} changed files)`, set `TEST_PASSED=true`, and log `AUTO {time} — QA scoped: 0/{n} stories affected by {m} changed file(s); skipped — no UI trigger file in diff. Reversibility: high.`. Every selection logs `AUTO {time} — QA scoped: {k}/{n} stories affected by {m} changed file(s). Reversibility: high.` The Design CLI gate (Step 1.5) still runs on a skip. **QA pass stamp (#3003):** every story run this bullet selects — the scoped match set, the Layer-3 full set, or the exit-1 full-set fallback — first passes this check, then goes through `qa-procedures.md` (Phases 1-5.5), the only path that writes `{RUN_DIR}/report.json`, which the stamp write reads. Before dispatching a selected set (scoped or full), run `node "${CLAUDE_PLUGIN_ROOT}/bin/qa-stamp.js" --check --stories <id=file,...> [--stories-dir <dir>] [--scope .claude-tweaks/verify-scope.json]` with the selected stories' ids and source files (relative to `STORIES_DIR`); pass `--scope` only when the project has that declaration (the one the scoped verify calls pass). `skip: true` → do not dispatch: report `QA: skipped — stories already passed at {short-sha}`, set `TEST_PASSED=true`, log `AUTO {time} — QA skipped: {k} selected stories already passed at {short-sha} (QA pass stamp). Reversibility: high.`, and note the Design CLI gate (Step 1.5) still runs on this skip path too, same as the zero-match skip above. `skip: true` with `reason: "covered-bookkeeping-delta"` (every commit since the stamp is bookkeeping by the declaration) → same, but report `QA: skipped — stories already passed at {short-sha}; only bookkeeping commits since` and log `AUTO {time} — QA skipped: {k} selected stories already passed at {short-sha}, bookkeeping-only delta since (QA pass stamp). Reversibility: high.` `skip: false` → run the selection unchanged; the `reason` (`no-stamp`, `sha-mismatch`, `dirty-tree`, `story-changed: {id}`, …) needs no log line.
- `VERIFICATION_PASSED=true` + `skip-qa` argument → skip verification AND skip QA, set `TEST_PASSED=true` (used by `/flow`'s polish-phase re-verify gate)
- No `VERIFICATION_PASSED` + `skip-qa` → run types/lint/tests but skip QA story validation
- No `VERIFICATION_PASSED` (and no `skip-qa`) + runner stamp verifying `HEAD` (`verify.js --stamp-status` → `verifiedHead: true`, per `verification.md`'s Skip-if-recent artifact branch) → skip verification, report "runner stamp {sha} ({scope}) verifies HEAD", run QA if stories exist (selected and run per bullet 2's rule, including its QA pass stamp check), set `TEST_PASSED=true`
- No `VERIFICATION_PASSED` (default) → run the standard suite (`verification.md`'s scoping table) (and QA if stories exist when mode is `all`)
- **PR-check gate (#3013):** before any bullet above sets `TEST_PASSED=true`, run `_shared/pr-check-gate.md`'s read — a `red` PR check at HEAD fails the gate like a local test failure (`TEST_PASSED` stays unset); `pending`/`stale` pass with a caveat; `inherited-red` (every failing check is also failing at the integration tip) passes with a caveat naming the base sha and checks; every other state fails open with a `SKIP` trace.

## Step 0: PR-Bookkeeping Precondition Check

Runs unconditionally, before any scope resolution, regardless of `$ARGUMENTS` — this is a
defense-in-depth safety net (#2472) layered on top of `pre-tool-use.js`'s
`checkBookkeepingStampsGate` (per-tool-call enforcement during build, keyed off an ambiguously
resolved run dir) and `build/SKILL.md` Common Step 7's own bookkeeping assertion (both of which
should already have caught this — this step exists for the case where either one didn't fire).

**Skip when `$PIPELINE_RUN_DIR` is unset** — a standalone `/claude-tweaks:test` invocation with no
pipeline run has nothing to check.

Otherwise:

```bash
node "${CLAUDE_PLUGIN_ROOT}/bin/check-pr-bookkeeping.js" --run "$PIPELINE_RUN_DIR"
```

- **Exit 0** — compliant (or nothing to check yet, e.g. no materialize commit landed). Continue to
  Step 1. Stdout `check-pr-bookkeeping.js: ok (degraded-detection)` means forge detection timed out
  and its retry did not succeed, so the pr-first bookkeeping precondition was not verified: log one `SKIP`
  (`node "${CLAUDE_PLUGIN_ROOT}/bin/log-decision.js" --run "$PIPELINE_RUN_DIR" --status SKIP --text "condition: check-pr-bookkeeping.js reported degraded-detection (forge detection timed out) → fallback: pr-first bookkeeping precondition not verified this run" --reversibility n/a`)
  and continue to Step 1.
- **Exit 4** — a genuine bookkeeping-precondition violation: this pr-first run's materialize
  commit landed without a recorded worktree assignment, or (under `integration-model: pr-first`)
  without a recorded PR, a durable exemption, or a logged degrade line. **Stop the pipeline** and
  render the command's stderr verbatim as a HARD-GATE failure card — do not attempt to silently
  remediate on the test skill's own initiative; the remediation command is already named in the
  stderr message, aimed at whoever runs `/claude-tweaks:build` (or a human) to fix forward.
- **Exit 2 or 3** — a tooling/usage problem with the check itself (should not occur when
  `$PIPELINE_RUN_DIR` resolved correctly), not a bookkeeping finding. Fail open: log a `SKIP`
  entry per `_shared/auto-decision-log.md`'s degrade-trace rule (`condition: check-pr-bookkeeping.js
  exited {code} → fallback: precondition not verified this run`) and continue to Step 1 — this
  check is additive, never a reason to block on its own malfunction.

## Step 1: Resolve Scope and Execute

### Standard suite (no arguments)

Run the shared verification procedure from `verification.md` in this skill's directory. Under the declaration's `localRuns: "on-request"`, that procedure runs the scoped invocation, standalone too (`verification.md`'s Standalone rule), and never `full`'s unscoped run. A `--local` fallback whose impact selection cannot narrow still runs what selection chose, which can be the whole suite: the one named exception (`impact-selection.md`'s Whole suite on request). <!-- local-run: ci-no-answer -->

### Whole suite here (`full`)

Run `verification.md` Step 2's run command with `--local` added and no `--scope`, as the full check set: it is not a targeted scope and never passes `--no-stamp`, so it stamps. Skip-if-recent does not apply, and neither does a `VERIFICATION_PASSED=true` signal: a stamp CI wrote, or one from an impact subset, never stands in for a run here. It passes no baseline flags, with or without `$PIPELINE_RUN_DIR`: a whole suite asked for by name reports every failure, and a baseline at the same code (`origin/{integration-branch}` at the release tip) would adjudicate nothing. QA stories do not run. It never enters Step 3's fix mode: a red `full` run reports its failures and stops, and the caller decides. <!-- local-run: by-name -->

### Targeted scope (with arguments)

When `$ARGUMENTS` specifies a targeted scope, resolve commands from CLAUDE.md (see `verification.md` Step 1), then run only the requested checks, passing `--no-stamp` (a partial set must never stamp — `verification.md` Step 2) and, under a declaration that sets `localRuns`, `--local` too (`verification.md`'s "A targeted run never stamps"): <!-- local-run: targeted -->

- **By check type** (`types`, `lint`, `unit`, etc.) — run only the specified checks
- **By path** — scope test commands to the given file or directory
- **By pattern** — pass the pattern to the test runner's filter flag (e.g., `jest --testNamePattern`, `pytest -k`)
- **`affected`** — read the changed-file set with one plain command, `node "${CLAUDE_PLUGIN_ROOT}/bin/verify.js" --changed-files --integration-branch {ref}` (`{ref}` via `_shared/integration-branch.md`; the stamp's `fullSha` is the base when it is still an ancestor of HEAD and differs from it — under `--integration-branch`, an anchor equal to HEAD falls through to the integration-branch merge-base (#2486), so a just-stamped HEAD reads the whole branch diff, never an empty set; `--integration-branch` is also the fallback (with no stamp and no divergence from it, effectively the working tree alone) — an unresolvable base is exit 1, never a silent empty set: stop and report the runner's message, and offer the standard suite instead of running a narrowed set on a guess), then scope tests to those files and their dependents. Never hand-roll `git diff --name-only` — it is empty for every committed pipeline diff.

> **Parallel execution:** When running multiple check types (e.g., `/claude-tweaks:test types lint`), run them as parallel Bash calls — they are independent.

### QA mode (`qa`)

Run QA story validation only — types, lint, and tests are skipped.

1. **Discover stories:** Glob `stories/*.yaml` (or `STORIES_DIR` from pipeline context, or `dir=` argument).
2. **No stories found** — report and stop, using the canonical message from `qa-procedures.md`'s Story Check section (that file owns the wording; do not restate it separately here).
3. **Stories found:**
   a. Auto-detect the dev server URL using the shared procedure from `dev-url-detection.md` in `skills/_shared/` (or use `DEV_URL` from pipeline context).
   b. If no dev server is reachable and none can be started — stop and report: "QA validation failed — no dev server available."
   c. Run the QA procedures from `qa-procedures.md` in this skill's directory, following its orchestrator shell rule (#4990) for every Bash call (which references `qa-prompts.md` for Phase 3 dispatch and `qa-reporting.md` for Phases 4-5.5).
   d. Pass through any QA-specific arguments: `tag=`, `story=`, `retry=`, `affected`, `journey=`, etc.
   e. **Journey filter:** When `journey={name}` is present, pass it to the QA procedures. This filters stories to only those with `journey: {name}` in their YAML — enabling journey-scoped test execution.

#### Affected filtering (`qa affected`)

When the `affected` argument is present, filter stories to only those whose `source_files` overlap the changed-file set:

1. Read the changed-file set: `node "${CLAUDE_PLUGIN_ROOT}/bin/verify.js" --changed-files --integration-branch {ref}` — the same `{base, files}` the `affected` argument reads (the pipeline story filter reads the whole branch diff instead — see the pipeline bullet above). Exit 1 means no base resolved — stop and report the runner's stderr message verbatim ("`qa affected` could not resolve a base: {message}") instead of continuing; never read it as an empty set or as "No QA stories affected".
2. Read each discovered story YAML file and collect the `source_files` array from every story. Stories without a `source_files` field or with an empty array are excluded from affected runs. (This is the explicit-argument rule only: the automatic pipeline selection above always includes a story with no `source_files`, so a brand-new UI story is never dropped — #808.)
3. Filter to stories where at least one entry in `source_files` appears in the changed files list.
4. If no stories match, report: "No QA stories affected by current changes." and stop.
5. Run only the matched stories through the QA procedures.

**Composable with other filters:** `affected` can be combined with other QA arguments. For example, `/claude-tweaks:test qa affected tag=smoke` runs only affected stories that also have the `smoke` tag. Apply `affected` filtering first, then apply any additional filters (`tag=`, `story=`, etc.) on the resulting subset.

### All mode (`all`)

Run the full standard suite (types + lint + tests) AND QA story validation. Equivalent to running `/claude-tweaks:test` followed by `/claude-tweaks:test qa`.

1. Run the shared verification procedure from `verification.md` (types, lint, tests).
2. If verification passes and stories exist, run QA mode (see above).
3. If verification fails, stop — do not run QA on broken code.

### Skip-QA mode (`skip-qa`)

Run types/lint/tests only — skip QA story validation entirely, even when stories exist. Used by `/claude-tweaks:flow`'s polish-phase re-verify gate to avoid re-running browser QA after stylistic-only changes.

1. Run the shared verification procedure from `verification.md` (types, lint, tests).
2. **Do not** run QA, regardless of whether stories exist or `STORIES_DIR` is set.
3. The Design CLI gate (Step 1.5) still runs — `skip-qa` skips QA stories, not the deterministic CLI check.

**Composability:** `skip-qa` can be combined with targeted scope arguments (e.g., `/claude-tweaks:test types skip-qa` runs only type checking).

When invoked with `skip-qa` and verification passes, set `TEST_PASSED=true` and report (see Step 1.5 below for the `Design CLI:` line, which the Design CLI Gate still runs and reports on even in `skip-qa` mode):

```
Verification: passed (types + lint + tests). QA: skipped (skip-qa).
Design CLI: {pass/fail/skipped} ({N findings: Y warning, Z advisory} or {skip reason})
Set TEST_PASSED=true.
```

## Step 1.5: Design CLI Gate (Impeccable)

After types/lint/tests pass (or if they were skipped via `VERIFICATION_PASSED`), invoke the design wrapper to run the deterministic Impeccable CLI check on changed frontend files. This catches design anti-patterns (default-AI gradients, hard-coded pixel values, etc.) without LLM cost.

**Skip this step entirely when:**
- The mode is `qa` (QA-only run; design gate has no opinion on QA stories)
- The user-supplied scope was a single check type (`types`, `lint`, `unit`, `integration`, `e2e`) — these targeted runs do not include the design gate

Otherwise, read `design-gate.md` in this skill's directory for the full invocation, result-handling table, per-mode reporting variants, and the Design Findings template.

## Step 2: Report

Present results using the format from `verification.md` Step 3 for standard checks. For QA and pipeline results, render the appropriate template from `report-templates.md` in this skill's directory.

| Mode | Template in `report-templates.md` |
|------|----------------------------------|
| Standard suite (no args) | `## Standard mode result` |
| QA-only (`qa`) | `## QA mode result` (includes Actions Performed sub-table) |
| Standard suite + QA (`all`) | `## All mode result` |
| Whole suite here (`full`) | `## Standard mode result` |
| Pipeline (`VERIFICATION_PASSED=true`, no stories) | `## Pipeline result (VERIFICATION_PASSED + no stories)` |
| Pipeline (`VERIFICATION_PASSED=true`, stories exist) | `## Pipeline result (VERIFICATION_PASSED + stories)` |

Read `report-templates.md` for the full templates, the `PASS_WITH_CAVEATS` propagation rule, the Actions Performed format, and the canonical `TEST_PASSED` semantics.

**Pipeline mode:** run `_shared/pr-check-gate.md`'s read before setting `TEST_PASSED`; a `red` result means do not set it.

## Step 3: Fix Mode (Optional)

A `full` run never enters fix mode (it reports and stops); the Phase exit paragraph below still applies to it. If tests fail and the failures look straightforward (type errors, lint violations, simple test failures), read `fix-mode.md` in this skill's directory for the full procedure. Auto mode routes per `_shared/auto-mode-contract.md` — auto-fix and re-verify, or stage the fix to `staged/test-fix-{n}.patch` per `_shared/staged-patch.md`, validated per that file's Staging-time gate (`git apply --check`, then its Stacked check) before logging. Interactive mode asks via `AskUserQuestion`, with reproduce-first debugging for behavioral and QA failures.

**Phase exit (any run with a run dir, `_shared/integration-model.md`):** one call, `node "${CLAUDE_PLUGIN_ROOT}/bin/phase-exit.js" --run "$PIPELINE_RUN_DIR" --phase test --worktree "{worktree-path}" --fixes {n}[,{m}...]`, in any model or mode; it pushes only under `pr-first` in `worktree` mode — route its output per `_shared/git-discipline.md`'s Phase exit section and `_shared/pr-checklist-refresh.md`'s Phase-checklist update section. Skipped under `MULTISPEC_PARALLEL_WAVE=1` (`flow/multispec-parallel-waves.md`): do not call it; write one `SKIP` entry naming the marker.

## Next Actions

Pick the row matching the mode just completed:

| Mode + outcome | Next |
|---|---|
| Standard / All / Full / QA passed (or PASS_WITH_CAVEATS) | Genuine choice — see below |
| Verification failed (types/lint/tests) | Fix the failures, then re-run `/claude-tweaks:test` (`/claude-tweaks:test full` after a `full` run) <!-- local-run: by-name --> |
| QA failed | Investigate failures (Fix Mode option 1), then `/claude-tweaks:test qa retry={RUN_DIR}` |

**On any pass outcome** (the first row), the "plain code review" and "code + visual review" rows are not two separate situations — they're two alternative commands for the same outcome. Render as plain markdown (docs/skill-authoring.md's Skill handoffs convention), bolding whichever matches the current run's actual signal and suffixing it `(recommended)` — UI files changed AND browser available → the full-review line; otherwise → the plain-review line:

`/claude-tweaks:review {spec}` — code review quality gate (when no UI change or no browser)
`/claude-tweaks:review {spec} full` — code + visual review (when UI changed and a browser is available)

**The other two rows are not a user choice** — "Verification failed" and "QA failed" are single deterministic next steps. Leave them as plain prose instructions in the table above; they do not render as markdown command lines.

## Component-Skill Contract

`/claude-tweaks:test` is invoked by `/claude-tweaks:flow` between build and review, and by `/claude-tweaks:review` Step 1.5 as the test gate. Parent invocation is signaled by the `$PIPELINE_RUN_DIR` env var — the primary signal. `/claude-tweaks:review`'s standalone calls (Step 1.5's "No recent pass" auto-trigger, Step 3 Routing's re-verify, Step 4's re-run, and Step 6.7's `qa affected` re-run — no pipeline run dir exists yet) pass `--source review` as an explicit fallback. When `$PIPELINE_RUN_DIR` is set, omit the `## Next Actions` block — the parent owns the handoff. When invoked directly by a user, render Next Actions as documented. The skip-qa flag and qa-mode args are user-facing; parents pass `skip-qa` during the `/flow` polish re-verify gate and never invoke qa mode themselves (qa runs at its own pipeline stage) — except `/claude-tweaks:review` Step 6.7's post-fix-wave `qa affected` re-run (#3047), which also covers a Step 3 Routing fix wave (#3598).

## Anti-Patterns

| Pattern | Why It Fails |
|---------|-------------|
| Running the full suite when only types were requested | The user asked for a targeted check |
| Auto-fixing test failures without asking | They can mask deeper issues — lint/type auto-fix with re-verification is safe, tests need investigation |
| Skipping CLAUDE.md command lookup | Projects have specific test commands — don't guess |
| Running tests before type checking | Type errors cause test failures — fail fast with the cheapest check |
| Ignoring lint warnings | Warnings accumulate into noise — surface them |
| Running QA on broken code | Verification must pass first — types/lint/tests gate QA in `all` mode |
| Auto-fixing QA failures | They mean broken user-facing behavior — investigate, don't patch |
| Patching a behavioral test/QA failure without reproducing the cause | Per `_shared/reproduce-first-discipline.md`: confirm the repro, root-cause via `/superpowers:systematic-debugging`, then fix, then walk the causal-depth chain. Never loosen an assertion or selector to make red go green. |
| Skipping QA when stories exist in pipeline | If `VERIFICATION_PASSED` is set and stories exist, QA must run |
| Treating Design CLI skip as a test failure | It skips legitimately (backend project, Impeccable not installed, kill-switch disabled) — only `result: fail` is a gate failure. |
| Auto-fixing Design CLI findings | They require human judgment — surface, never auto-modify code. The Phase 1 wrapper's `test` mode is read-only; Phase 2 `polish` is its code-modifying counterpart, invoked by `/flow`. |
| Using `skip-qa` outside the re-verify context | For `/flow`'s re-verify gate, skipping browser QA after stylistic polish. Standalone use is rarely useful — prefer the default suite, which runs QA when stories exist. |
| Skipping the Design CLI gate when `skip-qa` is set | Orthogonal to QA — it must still run. See Step 1.5. |
