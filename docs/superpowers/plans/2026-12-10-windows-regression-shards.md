# Shard the Windows regression job and bound per-file reruns — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Run the post-merge Windows regression job as parallel shards with one verdict, and bound `verify.js --baseline`'s per-file reruns by their own timeout instead of the whole suite's.

**Architecture:** `verify.js` gains `--baseline-timeout <check>=<ms>`, used by `baseline.js` for each per-file base, isolated and retry run (the base full run behind `fixed` keeps the suite's `--cmd-timeout`). The workflow's base resolution moves to its own `base` job; the `windows` job becomes a 6-shard matrix, each shard running `verify.js --baseline` over `npm test -- --full --shard <i>/<n>` and uploading `verify-report-<i>`; the `file` job runs `file-issue.js --shards-dir <dir> --expect 6`, which reads every shard's report and log and reaches one verdict, one issue or comment per commit.

**Tech Stack:** Node (CommonJS, no deps), `node --test`, GitHub Actions YAML.

**Spec:** `.claude-tweaks/pipelines/2026-12-10T204539-spec-5685/work/5685-spec.md`

Scope keywords: 300-minute, 2400000, -n verify-report

## Global Constraints

- Values fixed by this plan (the spec leaves them to the build; derived from the measured suite of about 38 min on one `windows-latest` runner, run 48494704358, and the slowest file in `tools/test-durations.json`, 70.7 s on Linux): **6 shards**; per-shard suite bound `--cmd-timeout tests=1200000` (20 min); per-file bound `--baseline-timeout tests=600000` (10 min); `windows` job `timeout-minutes: 90` (suite 20 + two hung files × 3 phases × 10 = 80, plus setup).
- The shard count is written twice (the matrix and the filer's `--expect`); a test pins that they agree, as `tests/verify-scope-declaration.test.js` does for `test.yml`.
- Quoted from `.claude/skills/node-test-output-evidence/SKILL.md` (Project Conventions): "Before adding runtime to the `verify.js --baseline` path (another run per file or per check, fewer reruns at a time, a serial back-off), check its CI callers. `.github/workflows/windows-regression.yml` runs that path inside a 300-minute job, and the timeout-budget comment on its verify step does the arithmetic from a rerun concurrency. Recompute it from the concurrency the path actually runs with (`baselineAdjudicated.concurrency.used`, `plugin/skills/test/verification.md`) and update the comment, or the job budget, in the same change." — this repo declares no `concurrency.reruns`, so reruns run one at a time (#5189 tracks declaring it; not in this plan).
- Quoted from `.claude/skills/windows-checkout-test-parity/SKILL.md`: "On `windows-latest` the checkout is on `D:` and `os.tmpdir()` on `C:`. … Set `TMP`/`TEMP` to `runner.temp` so both sides share the checkout's drive." Every shard keeps the verify step's `TMP`/`TEMP` env.
- Quoted from `.claude/skills/post-merge-workflow-live-probe/SKILL.md`: "Once the workflow is on the default branch and declares `workflow_dispatch`, no probe refs are needed: `gh workflow run <file> -f <input>=<value>` runs it." — `windows-regression.yml` is on main with `workflow_dispatch`, so Task 5 dispatches it on this branch (`--ref`).
- Run scripts in the workflow never interpolate `${{ }}` (an existing test forbids it); pass values through `env:`.
- Commit-message style: `{Verb} {what} — {detail}`.

## Review Focus

1. A shard whose artifact is absent (job cancelled, runner died): the verdict is red and the issue names that shard — Task 2 tests it.
2. Every shard present and passing but one shard's report unreadable JSON: red, named, not a pass — Task 2.
3. Several shards failing on one commit: exactly one `gh issue create` (or one comment) — Task 2.
4. Closing fixed records with one shard missing: must close nothing (the failing set is unknown) — Task 2.
5. `--baseline-timeout` given without `--baseline`, or naming no `--cmd`: a usage error (exit 2), never silently ignored — Task 1.

---

### Task 1: `verify.js --baseline-timeout` — a per-file bound for baseline reruns

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/verify/args.js` (USAGE line 9, `VALUE_FLAGS` line 42, a `parseBaselineTimeout` beside `parseCmdTimeout` lines 60-71, tokenizer near line 145, attach/validate beside `attachCmdEnvAndTimeout` lines 179-217)
- Modify: `plugin/bin/verify.js` (`timeoutOf` lines 684-689 — add `fileTimeoutOf`; pass it at the `adjudicate` call near line 1414; the timed-out note at line 1957)
- Modify: `plugin/bin/lib/verify/baseline.js` (`adjudicate` signature line 445; the per-file `run` at lines 567-574 and the run at line 640 use `fileTimeoutOf`; the `-base-full` run at line 810 keeps `timeoutOf`)
- Modify: `docs/plugin-structure.md` (the verify.js CLI line 376 and its description paragraph, where `--cmd-timeout` is described)
- Test: `tests/bin-lib/verify/args.test.js`, `tests/bin-lib/verify/baseline.test.js`

**Interfaces:**
- Produces: CLI flag `--baseline-timeout <check>=<ms>` (repeatable, one per check); parsed result `parsed.baselineTimeouts: Array<{ name: string, ms: number }>`; `adjudicate({ …, timeoutOf, fileTimeoutOf })` where `fileTimeoutOf(check) => number|null` defaults to `timeoutOf` when absent.

- [ ] **Step 1: Write the failing tests**
  - `args.test.js`: `test('AC4.1: --baseline-timeout tests=600000 parses to baselineTimeouts [{name:"tests", ms:600000}]', …)`; `test('--baseline-timeout without --baseline is a usage error', …)` (message names `--baseline`); `test('--baseline-timeout naming no --cmd is a usage error', …)`; `test('duplicate --baseline-timeout for one check is a usage error', …)`; a non-integer ms (`tests=10m`) is a usage error.
  - `baseline.test.js`: `test('AC4.1: per-file base, isolated and retry runs use fileTimeoutOf, the base full run keeps timeoutOf', …)` — inject a `runOne` stub recording `timeout` per run name; `timeoutOf = () => 2400000`, `fileTimeoutOf = () => 600000`; assert every `*-base-<slug>`/isolated/retry run got 600000 and `tests-base-full` got 2400000. And `fileTimeoutOf` omitted → per-file runs get `timeoutOf`'s value (the #3063 behavior).
- [ ] **Step 2: Run them and see them fail** — Run: `node tools/run-tests.js tests/bin-lib/verify/args.test.js tests/bin-lib/verify/baseline.test.js` — Expected: the new tests FAIL.
- [ ] **Step 3: Implement.** `parseBaselineTimeout` mirrors `parseCmdTimeout`'s messages with the flag name swapped. In `verify.js`, `fileTimeoutOf(name)` returns the `--baseline-timeout` ms for that check, else `timeoutOf(name)`. The note at line 1957 reads `' (timed out — a per-file base/isolated run exceeded its bound)'`. Update the USAGE text and `docs/plugin-structure.md` in the same words: "`--baseline-timeout <name>=<ms>` (repeatable, valid only with `--baseline`) bounds each per-file base, isolated and retry run; absent, those runs take the check's `--cmd-timeout`."
- [ ] **Step 4: Run them and see them pass** — same command — Expected: PASS, and the rest of both files still pass.
- [ ] **Step 5: Commit** — `Add verify.js --baseline-timeout — a per-file bound for baseline reruns`

### Task 2: `file-issue.js --shards-dir` — one verdict from every shard

**Role:** judgment
**Review risk:** high

**Files:**
- Modify: `tools/windows-regression/file-issue.js` (header comment, `REQUIRED_FLAGS`/`OPTIONAL_FLAGS`/USAGE/`parseArgs`, `composeIssue`, `run`, `closeFixedIssues`; export the new functions)
- Test: `tests/windows-regression-file-issue.test.js`

**Interfaces:**
- Consumes: nothing from Task 1.
- Produces:
  - CLI: `--shards-dir <dir> --expect <n>` as an alternative to `--report` (exactly one of the two modes; `--log` only with `--report`). Layout read: `<dir>/verify-report-<k>/verify-report.json` and `<dir>/verify-report-<k>/verify-logs/tests.log`, k = 1..n (what `actions/download-artifact` writes for `pattern: verify-report-*` without `merge-multiple`). `--expect` is a positive integer.
  - `readShards(dir, expect, deps) => { shards: Array<{ id: number, report: object, logText?: string }>, missing: Array<{ id: number, problem: string }> }` — an unreadable, unparseable or non-object report is `missing` with its problem; an unreadable log is a stderr note only.
  - `combineShards({ shards, missing }) => { verdict: { outcome, adjudicated, attributable, reason }, report: object, notes: string[], evidence: { set, skip, flaky } }` — `outcome` is `pass` only when `missing` is empty and every shard's `classify` is `pass`; `adjudicated` only when `missing` is empty and every failing shard is adjudicated; `attributable` is the sorted union of the adjudicated failing shards' files; `report` is a merged report carrying exactly what `composeIssue` reads (`checks.tests.failingRegion` from the unadjudicated failing shards, each prefixed `# shard <k>`; `baselineAdjudicated.timedOut` and `.attributedTests` unioned); `notes` holds one line per shard without a verdict: `shard <k>/<n>: no verify report (<problem>)` or `shard <k>/<n>: not adjudicated — <reason>`; `evidence.set` is the union of every shard's `headFailingSet`, or `{ unknown }` when any shard is missing or unknown; `evidence.skip` is the first non-null `closeSkipReason`; `evidence.flaky` the union of `flakyPassedOf`.
  - `closeFixedIssues({ evidence, repo, sha, runUrl }, deps)` — takes `evidence` instead of `report`; the `--report` path builds it from the one report with the existing helpers, so its behavior is unchanged.
  - `composeIssue({ …, notes })` — when `notes` is non-empty, appends a `### Shards without a verdict` section (one bullet per note) and renders the `### Newly failing test files` section whenever `attributable` is non-empty, even when the title is the not-adjudicated form.

- [ ] **Step 1: Write the failing tests** (deps stubbed as the file's existing tests do; one fixture dir per test under `os.tmpdir()` or an in-memory `readFile` keyed by path):
  - `AC1.1/AC3.1: three shards, shard 2 has no report, shard 3 newly fails tests/a.test.js — exit 1, one issue naming "shard 2/3: no verify report" and listing tests/a.test.js`
  - `AC3.2: a shard whose suite timed out (not adjudicated: "tests exited without a numeric code") is named under Shards without a verdict, the other shards' files are still listed`
  - `AC3.3: every present shard passes but one is missing — exit 1, the issue is titled "(not adjudicated)" and names the missing shard`
  - `AC5.1: three shards each newly failing a different file — exactly one gh issue create, listing all three files; with an open issue for this sha, exactly one gh issue comment and no create`
  - `AC2.1: all shards pass — exit 0, nothing filed, on a non-main ref too`; `a non-main ref with a failing shard — exit 1, nothing filed`
  - `no shard report at all on main — the "no verify report" issue, listing each shard's problem`
  - `closing fixed records reads the union of the shards' failing sets; one missing shard closes nothing (stderr says the failing set is unknown)`
  - `--shards-dir with --report, --expect without --shards-dir, --expect 0 — usage errors, exit 2`
  - The existing single-report tests stay untouched and green.
- [ ] **Step 2: Run them and see them fail** — Run: `node tools/run-tests.js tests/windows-regression-file-issue.test.js` — Expected: the new tests FAIL (unknown argument `--shards-dir`).
- [ ] **Step 3: Implement** the Interfaces above in `file-issue.js`. `run` branches once on the mode; the shards branch: `readShards` → if every shard is missing, the existing no-report path with the problems joined; else `combineShards` → the existing pass/non-main/file flow with `combined.report`, `combined.verdict`, `notes`, and `closeFixedIssues` with `combined.evidence`. The logText handed to `composeIssue` is the shards' logs joined with `\n`. Update the header comment and USAGE to describe both modes.
- [ ] **Step 4: Run and see them pass** — same command — Expected: PASS for the whole file.
- [ ] **Step 5: Commit** — `Teach the Windows regression filer to read every shard — one verdict, one issue per commit`

### Task 3: Shard the workflow

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `.github/workflows/windows-regression.yml`
- Test: `tests/windows-regression-file-issue.test.js` (its workflow-pin tests: R7 and every `jobBlock('windows')`/base-step pin)

**Interfaces:**
- Consumes: Task 1's `--baseline-timeout`; Task 2's `--shards-dir <dir> --expect <n>`.
- Produces: jobs `base` (ubuntu-latest, `fetch-depth: 0`, the existing "Resolve the comparison base" step unchanged in behavior, output `base`), `windows` (`needs: base`, `strategy: { fail-fast: false, matrix: { shard: [1, 2, 3, 4, 5, 6] } }`, `timeout-minutes: 90`, env `BASE: ${{ needs.base.outputs.base }}`), `file` (`needs: [base, windows]`, `if: always()`, `BASE_SHA` from `needs.base.outputs.base`).

- [ ] **Step 1: Write the failing pin tests** in `tests/windows-regression-file-issue.test.js`, replacing R7:
  - `AC1.1: each windows shard verifies its slice against the push base — npm test -- --full --shard ${{ matrix.shard }}/${{ strategy.job-total }}, --baseline "$BASE"` (the matrix value reaches the command through `env:`, never inline in `run:`)
  - `AC4.1/R7: the suite bound is --cmd-timeout tests=1200000, the per-file bound --baseline-timeout tests=600000, inside timeout-minutes: 90` (and `doesNotMatch` 2400000 and `timeout-minutes: 300`)
  - `the shard count is written once in the matrix and once in --expect, and they agree; shards are numbered 1..n`
  - `AC3.1: each shard uploads verify-report-<shard> with if: always(); the file job downloads pattern verify-report-* (no merge-multiple) and runs file-issue.js --shards-dir`
  - `AC2.1: base resolution runs once, in the base job, keeping the workflow_dispatch merge-base branch and the HEAD^1 fallback`
  - `fail-fast: false`
- [ ] **Step 2: Run them and see them fail** — Run: `node tools/run-tests.js tests/windows-regression-file-issue.test.js tests/verify-scope-declaration.test.js` — Expected: the new pins FAIL.
- [ ] **Step 3: Edit the workflow** to the Interfaces above. The verify step's `--cmd` becomes `tests="npm test -- --full --shard $SHARD/$SHARDS"` with `SHARD`/`SHARDS` from `env:`; keep `--local`, `--no-baseline-fixed`, `--no-stamp`, `TMP`/`TEMP`, long paths, Node 22. Artifact name `verify-report-${{ matrix.shard }}`. Rewrite the header comment's job description (three jobs) and the budget comment with the arithmetic: per-shard suite about 7 min bounded at 20; reruns one at a time (no `concurrency.reruns` declared, #5189); each hung file costs up to 10 min in each of the base, isolated and retry phases; two hung files: 20 + 2 × 3 × 10 = 80 min inside 90.
- [ ] **Step 4: Run the pins and see them pass** — Run: `node tools/run-tests.js tests/windows-regression-file-issue.test.js tests/verify-scope-declaration.test.js` — Expected: PASS (the `WHOLE_SUITE_FLAG` scan in `verify-scope-declaration.test.js` accepts the shard line). The shard command itself is proven on a real runner in Task 5.
- [ ] **Step 5: Commit** — `Shard the post-merge Windows regression job — six slices, one base job, per-file bound`

### Task 4: Docs that state the job's shape or limits

**Role:** integration

**Files:**
- Modify: `docs/journeys/learn-of-a-windows-regression-after-merge.md` (line 28: duration, "150 minutes", "per-file baseline run at 20 (`--cmd-timeout`)"; line 29: "300-minute limit"; describe six shards, one verdict, a missing shard named in the issue)
- Modify: `docs/journeys/prove-a-windows-fix-on-a-branch-before-merge.md` (line 22 "roughly 17 minutes"; step 3: `gh run download {id} -n verify-report` becomes `-p 'verify-report-*'`, one directory per shard)
- Modify: `.claude/skills/node-test-output-evidence/SKILL.md` (line 111: "inside a 300-minute job" → the 90-minute shard job and the per-file `--baseline-timeout`)
- Read (change only if needed): `.claude/skills/windows-checkout-test-parity/SKILL.md` — its line 137 describes the comparison, not the job shape or limits; re-read it in this task and change it only if a sentence states a limit or a single job.
- Not here: `docs/plugin-structure.md` — Task 1 owns its verify.js line.

- [ ] **Step 1: Sweep** — Run: `git grep -n -i -e '300-minute' -e '300 min' -e '150 minutes' -e 'cmd-timeout tests=' -e 'about 17 minutes' -e 'roughly 17 minutes' -e '-n verify-report' -- docs .claude plugin` — every hit is edited or named in the commit message as no-change.
- [ ] **Step 2: Edit** each hit to the new shape and values (Global Constraints).
- [ ] **Step 3: Run** `node tools/run-tests.js tests/raw-markdown-read-conformance.test.js` and any doc-conformance test the sweep's files are pinned by (find with `git grep -l 'learn-of-a-windows-regression\|prove-a-windows-fix\|node-test-output-evidence' tests`) — Expected: PASS.
- [ ] **Step 4: Commit** — `Update the Windows regression docs — six shards, 90-minute limit, per-file bound`

### Task 5: Live proof on a real runner (controller, not a subagent)

**Files:** none committed.

Waived AC6.1: three consecutive post-merge runs on main can only be observed after merge (spec's Plan Review Clarifications: kept as written, checked after merge); this task measures one branch dispatch's wall time as the pre-merge proxy only, and the PR body names the post-merge check.

- [ ] **Step 1:** After the branch is pushed: `gh workflow run windows-regression.yml --ref worktree-flow-record-5685`; find the run with `gh run list --workflow windows-regression.yml --branch worktree-flow-record-5685 --limit 1 --json databaseId,status,conclusion,createdAt,updatedAt`.
- [ ] **Step 2:** Wait for it (one background poll loop). Expected: six `windows (n)` jobs ran in parallel, the `file` job concluded, the run's wall time is recorded.
- [ ] **Step 3:** `gh run download <id> -p 'verify-report-*' -D <scratch>`; run `node tools/windows-regression/file-issue.js --shards-dir <scratch> --expect 6 --ref refs/heads/worktree-flow-record-5685 --sha <sha> --repo thn-inc/claude-tweaks --run-url <url>` locally (non-main ref: files nothing) and keep its output.
- [ ] **Step 4:** Write the result to `$PIPELINE_RUN_DIR/evidence/windows-dispatch.txt` and one `AC evidence` decisions.md entry (AC1.1, AC2.1, AC6.1 proxy: run URL, wall time, per-shard job durations, verdict).
