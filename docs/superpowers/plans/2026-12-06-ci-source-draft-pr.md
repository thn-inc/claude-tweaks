# verify.js CI source: draft PRs and skipped jobs (#5173) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A skipped CI job never hides a finished run of the same workflow at HEAD; a cancelled post-ready run and a draft PR get named reasons with their remedy; an opt-in top-level `"draftPr": "mark-ready"` marks a draft PR ready (or re-runs a cancelled ready run) once per `verify.js` invocation to get a CI verdict.

**Architecture:** `plugin/bin/lib/verify/ci-source.js`'s `fetchCiVerdict` stops deciding on the newest run by id alone: it scans every run at HEAD, and classifies a skip only when no run ran the job. Side effects (`gh pr ready`, `gh run rerun`) go through the same injectable `runner` seam and a once-per-invocation guard (`createCiOnce()`) that `verify.js` creates and passes in. One exported helper, `describeFallback(ci)`, owns the human text for every fallback line `verify.js` prints. `declaration.js` validates the new key; init's CI workflow review and `init-verify-scope.js --apply` learn it.

**Tech Stack:** Node 18+ CommonJS, `node --test`, `gh` CLI through the injectable runner.

**Spec:** `.claude-tweaks/pipelines/2026-12-06T221812-record-5173/work/5173-spec.md`

**Scope keywords:** draftPr, ci-job-skipped-on-draft, draft-skip-with-ci-source, ci-ready-run-cancelled

## Global Constraints

- New fallback reason strings, exactly: `ci-ready-run-cancelled`, `ci-mark-ready-failed: …`, `ci-rerun-failed: …` (the `…` is `errText(err)`, the first stderr line). Existing reasons keep their exact strings: `ci-job-skipped-on-draft`, `ci-job-skipped`, `ci-job-skipped-before-ready`, `ci-run-cancelled`, `ci-job-not-found`.
- Draft remedy text, exactly: `PR #{n} is a draft and CI skips drafts — mark it ready (gh pr ready {n}) for a CI verdict, or declare "draftPr": "mark-ready"`.
- Mark-ready stdout line, exactly: `CI: PR #{n} was a draft — marked it ready for a CI verdict (undo: gh pr ready {n} --undo)`.
- `draftPr` is a **top-level** key in `.claude-tweaks/verify-scope.json` (never inside the `ci` block): the only value is `"mark-ready"`; the key without a `ci` block is an error; every error text starts with `draftPr:`; the parsed declaration always carries `draftPr` (`null` when absent).
- `ci-job-skipped-on-draft` stays a fallback even under `ciSkipped`: a draft-time skip is never a verdict (#6607).
- `runs/{id}/jobs` returns the latest attempt's jobs: after a rerun, poll the **same** run id; never expect a new id.
- Never infer "draft-time run" from run id or creation order: a run counts as post-ready only when created at or after the last `ready_for_review` event (`createdAfterLastReady`).
- Marking ready and re-running are opt-in only (`draftPr: "mark-ready"`); without the key, no `gh pr ready` / `gh run rerun` call is ever made.
- Governing skill `gh-api-module-pattern` (quoted): "The module takes `runner(args)`, invoked as if `gh ${args.join(' ')}`, returning stdout; a throw is a failed call." and "Every `gh` spawn wraps its options in `plugin/bin/lib/repo-resolve.js`'s `ghOptions(args, …)`." — the new `gh pr ready` / `gh run rerun` calls go through the existing `runner` (whose `defaultRunner` already wraps `ghOptions`); add no new spawn.
- Governing skill `gh-api-module-pattern` / `batching-failure-posture.md` (quoted): "A listing keyed on something broader than its subject returns rows that are not about the subject — check each row's own discriminator before applying a fact about the subject to it." — `actions/workflows/{wf}/runs?head_sha=` returns push runs too: the ready-event and cancelled-ready-run checks apply only to runs whose `event` is `pull_request` or `pull_request_target`.
- Governing skill `verify-scope-rule-kind` § Adding a top-level behavior key (quoted): "`declaration.js` validates the value and any key it depends on. `localRuns` accepts only `"on-request"` and is an error without a `ci` block; the parsed declaration always carries the key (`null` when absent), pinned in `tests/bin-lib/verify/declaration.test.js`. A top-level key needs no compatibility value, since an older reader ignores it." and "the `ci` subset, `ciEventEntries`, is hand-listed the same way, so a new CI entry field also touches `tests/bin-lib/verify/ci-cli.test.js`'s event `deepStrictEqual` pins and `impact-cli.test.js`'s `report.ci` pin". This plan adds no field to `ciEventEntries` (the verify event), and adds `draft`/`markedReady`/`rerunOf`/`cancelledRunId` to the report's `ci` entry **only** on the draft/cancelled/mark-ready paths, so no existing `report.ci` pin changes.
- Governing project CLAUDE.md (quoted): "Commit tests only where the task asks for them or the repo already keeps tests for this kind of change, sized like the neighboring test files; scratch checks stay scratch. Touch only what the task requires — a pre-existing bug you notice is a follow-up to report, not a fix to fold in, unless the task cannot work without it. Don't reformat or "improve" adjacent code; edit in place rather than rewrite when the result is the same."
- `project-maturity: established`: for any task modifying pre-existing behavior, write a full characterization test covering edge cases before changing it — published or external consumers may depend on them.
- Test commands: run only the named test files (`node --test {file}`); never `npm test -- --full`.
- Commit messages: `{Verb} {what} — {detail}` style, ending `refs #5173` (never "closes"/"fixes").

## Review Focus

1. A run list containing a `push` run that ran the job `success` and a newer PR run that skipped it: the push run's verdict is used (same workflow, same HEAD sha — the tree CI saw). Pinned in Task 2.
2. After a mark-ready, a pre-ready run (created before the new ready event) that skipped the job must never decide — the loop waits for a post-ready run until the budget ends (`ci-run-incomplete-within-wait` / `no-ci-run-within-wait`). Pinned in Task 3.
3. After a rerun, the same run id read before the new attempt registers (old `run_attempt`, job still `cancelled`) must not end the wait as `ci-run-cancelled`. Pinned in Task 3.
4. A non-draft PR with a cancelled **push** run at HEAD and a skipped PR-run job: not `ci-ready-run-cancelled` (push runs are not ready runs). Pinned in Task 2.
5. `draftPr` declared while the PR is already ready and nothing was cancelled: no `gh pr ready` / `gh run rerun` call and today's outcome unchanged. Pinned in Task 3.

---

### Task 1: `draftPr` in the declaration

**Role:** integration

**Files:**
- Modify: `plugin/bin/lib/verify/declaration.js` (beside `ciSkipped`, ~lines 227-237, and the returned `decl` at ~line 491)
- Test: `tests/bin-lib/verify/declaration.test.js` (new cases after the `ciSkipped` AC9 cases ~line 503; the parsed-key-set pin ~line 710)

**Interfaces:**
- Produces: parsed `decl.draftPr` — `'mark-ready' | null`.

- [ ] **Step 1: Write the failing tests** (copy the `ciSkipped` AC9.1-AC9.3 shapes):
  - `AC7.1: draftPr "mark-ready" beside a ci block parses` → `readJson({ ...EXAMPLE, ci: LOCAL_RUNS_CI, draftPr: 'mark-ready' }).decl.draftPr === 'mark-ready'`, `ok: true`.
  - `AC7.2: any other draftPr value fails naming the key` → for `['ready', true, 1, null, '']`: `errors` deepEquals `[\`draftPr: must be "mark-ready" when present, got ${JSON.stringify(bad)}\`]`.
  - `AC7.2: draftPr without a ci block fails naming the key` → errors deepEqual `['draftPr: needs a ci block — "mark-ready" marks a draft PR ready for a CI verdict, and no suite declares a ci source']`.
  - `AC7.1: an absent draftPr parses to null`.
  - `AC7.3: draftPr inside a ci source is an unknown key` → `ci.tests: unknown key(s) "draftPr"` prefix (mirror the existing ciSkipped-in-ci case).
  - Add `'draftPr'` after `'ciSkipped'` in the parsed-key-set pin (#6626), `AC7.3`.
- [ ] **Step 2:** `node --test tests/bin-lib/verify/declaration.test.js` → the new cases FAIL.
- [ ] **Step 3:** Implement in `declaration.js`, the same shape as `ciSkipped` (comment cites #5173; same expand-contract note: top-level, so older readers ignore it). Add `draftPr` to the returned `decl` after `ciSkipped`.
- [ ] **Step 4:** Re-run → PASS.
- [ ] **Step 5: Run the previous release's reader over a declaration carrying the new key** (the proof below) — `git show v6.190.0:plugin/bin/lib/verify/declaration.js` into a temp copy beside its relative requires (or use the helper `tests/verify-scope-declaration.test.js` uses to materialize the release reader) and parse `{...this repo's .claude-tweaks/verify-scope.json, ci: {tests: {workflow: 'ci.yml', job: 'test'}}, draftPr: 'mark-ready'}`; expected `ok: true` (an installed build older than this change ignores the top-level key). Record the command and result in the task report. Scratch check — do not commit it.
Proof(public-contract): the v6.190.0 release's declaration.js parses a declaration carrying top-level "draftPr": "mark-ready" with ok: true, and report.json's existing ci entry fields and the verify event's ciEventEntries keep their exact shape (Task 4 Step 4's unchanged ci-cli.test.js and impact-cli.test.js pins).

- [ ] **Step 6: Commit** `Add draftPr to the verify-scope declaration — validated top-level key, mark-ready only; refs #5173`.

### Task 2: Run choice across runs at HEAD, the cancelled-ready-run reason, and fallback text

**Role:** judgment
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/verify/ci-source.js` (`fetchCiVerdict` polling loop and skip classification; new export `describeFallback`)
- Test: `tests/bin-lib/verify/ci-source.test.js` (append; existing cases stay unchanged, AC9)

**Interfaces:**
- Produces: `describeFallback(ci) -> string` — the human text for `ci.fallback`: for `ci-job-skipped-on-draft` → `\`ci-job-skipped-on-draft — ${DRAFT_REMEDY(n)}\`` (the Global Constraints draft remedy text; when `ci.prNumber` is null, the reason alone); for `ci-ready-run-cancelled` → `\`ci-ready-run-cancelled — run ${id} was cancelled after PR #${n} became ready; re-run it: gh run rerun ${id}\``; every other reason → the reason unchanged.
- Produces on the returned `ci`: `cancelledRunId` (number) on `ci-ready-run-cancelled`; `draft` (`true`/`false`/`null` from `pr.draft`) set only on the `ci-job-skipped-on-draft` and `ci-ready-run-cancelled` paths (absent otherwise, so no existing `report.ci` pin changes).

- [ ] **Step 1: Write the failing tests** (use the file's `fakeGh`, `clock`, `PULLS_READY`, `PULLS_DRAFT`, `PR`; a two-run `RUNS` route and per-run `jobs` routes; runs carry `event: 'pull_request'`, `status`, `conclusion`, `created_at`):
  - `AC1.1, AC1.2: a skipped job in the newest run does not hide a success in an older run at HEAD` — runs 52 (newer: job `skipped`, run `completed`/`success`) and 51 (job `success`, run completed); log route for 51's job. Assert `v.used === true`, `v.result.exitCode === 0`, `v.ci.runId === 51`.
  - `AC2.1: an older run's failure is the verdict` — as above with 51's job `failure` → `used: true`, `exitCode: 1`, `runId: 51`.
  - `AC3.1, AC3.2, AC3.3: a cancelled post-ready run is ci-ready-run-cancelled, with no state-changing call` — PR not draft (`PULLS_READY`), run 52 skipped the job (completed/success, created 21:00:27Z), run 51 `completed`/`cancelled` created 21:00:27Z, timeline route answering `2026-12-06T21:00:25Z`; no `draftPr`. Assert `used: false`, `v.ci.fallback === 'ci-ready-run-cancelled'`, `v.ci.cancelledRunId === 51`, `describeFallback(v.ci)` includes `51` and `gh run rerun 51`, and the runner's call log has no entry starting `pr ready` or `run rerun` (assert on `calls`).
  - `AC4.1, AC4.2: a draft skip names the PR and the remedy` — `PULLS_DRAFT`, job skipped → `fallback === 'ci-job-skipped-on-draft'`, `v.ci.prNumber === 7`, `v.ci.draft === true`, `describeFallback(v.ci)` includes `PR #7 is a draft` and `gh pr ready 7`.
  - Review Focus 1: `a push run that ran the job answers for a newer PR run that skipped it` → `used: true`, `runId` = the push run.
  - Review Focus 4: `a cancelled push run is not a cancelled ready run` → fallback `ci-job-skipped` (not `ci-ready-run-cancelled`).
  - `a pending declared job in the newest run is still waited on` — newest run in progress with the job `in_progress` and an older run `success`: the first poll does not decide (characterization of "keeps waiting as today").
  - `a pending declared job in an older run keeps the wait going` — newest run completed with the job skipped, older run in progress with the job `in_progress` on the first poll and `success` on the second → `used: true` from the older run (spec `## Planning Decisions`).
  - `a cancelled post-ready run with the higher id is ci-ready-run-cancelled` — run 52 (newer) `completed`/`cancelled` with job `cancelled`, run 51 skipped the job, both post-ready → `ci-ready-run-cancelled`, `cancelledRunId === 52`.
  - `without any cancelled run no ready-event request is made` — non-draft, job skipped, no cancelled run, no `ciSkipped`: no call contains `/timeline` (keeps today's AC8.1 behavior).
- [ ] **Step 2:** `node --test tests/bin-lib/verify/ci-source.test.js` → new cases FAIL.
- [ ] **Step 3: Implement in `fetchCiVerdict`.** In the loop, sort `list` by id descending; the newest run decides while its declared job is pending (today's rule, including the `verdictPossible` wait for a skip in a run still in progress). When the newest run's declared job completed `skipped` and no wait applies, scan `list.slice(1)` newest-first: read each run's jobs (`runs/{id}/jobs?per_page=100`), take the first whose job named exactly `source.job` is `completed` with conclusion `success` or `failure`; that run and job decide (fall through to today's log-read path). If any older run's declared job is still queued or in progress, keep waiting (sleep and re-poll, bounded by `deadline` → `ci-run-incomplete-within-wait`) instead of classifying (spec `## Planning Decisions`). The same scan runs when the newest run's declared job concluded `cancelled` (the cancelled run may carry the higher id — spec Gotchas: never infer from id order): an older run's success/failure decides; else, when another run's job was skipped, classify as below with the newest run as the cancelled candidate; else today's `ci-run-cancelled`. Only when none does, classify the skip (today's `job.conclusion === 'skipped'` block) with this order:
  1. `pr.draft === true` → `ci.draft = true`; `ci-job-skipped-on-draft`.
  2. A **pull-request** run in `list` other than the skipping run, `status === 'completed'` and `conclusion === 'cancelled'`: only then read the timeline (the existing `issues/{n}/timeline` call, `GH_BATCH_TIMEOUT_MS`); if the cancelled run is `createdAfterLastReady(timeline, r.created_at)` → `ci.draft = pr.draft ?? null`, `ci.cancelledRunId = r.id`, fallback `ci-ready-run-cancelled`. A failed timeline read here skips this rule (never a verdict). This rule runs before the `ciSkipped` not-needed verdict.
  3. Today's `ciSkipped` path, unchanged.
  Add `describeFallback` and export it. Keep the `ci` object's initial field set unchanged.
- [ ] **Step 4:** Re-run the file → PASS, and every pre-existing case passes unchanged (AC9.1).
- [ ] **Step 5: Commit** `Take a CI verdict from any run at HEAD that ran the job — skipped newest run no longer decides; ci-ready-run-cancelled; refs #5173`.

### Task 3: Opt-in `draftPr: "mark-ready"` — mark ready, re-run, once per invocation

**Role:** judgment
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/verify/ci-source.js`
- Test: `tests/bin-lib/verify/ci-source.test.js` (extend `fakeGh` with a second route table for non-`api` argv — `pr ready`, `run rerun` — without loosening its `api` assertion for the existing routes)

**Interfaces:**
- Consumes: Task 2's loop, `describeFallback`, `ci.cancelledRunId`.
- Produces: `createCiOnce() -> { markReady: Map, rerun: Map }` (exported); `fetchCiVerdict` gains params `draftPr = null`, `once = createCiOnce()`, `onNotice = () => {}`. On the returned `ci`: `markedReady: true` when this invocation marked the PR ready (also on a later suite reusing the guard's result), `rerunOf: {id}` when it re-ran that run; `draft` set on these paths too.

- [ ] **Step 1: Write the failing tests:**
  - `AC5.1, AC5.2, AC5.3: a draft PR under draftPr is marked ready once, then only post-ready runs decide` — `PULLS_DRAFT`, `draftPr: 'mark-ready'`; `pr ready 7` route succeeds; timeline answers the new ready stamp; runs: 51 (created before the stamp, job skipped) and, from the second poll on, 52 (created after, job `success`). Assert the call log has exactly one `pr ready 7`, it precedes the first `actions/workflows/` call, `v.used === true`, `v.ci.runId === 52`, `v.ci.markedReady === true`, and `onNotice` received exactly `CI: PR #7 was a draft — marked it ready for a CI verdict (undo: gh pr ready 7 --undo)`.
  - `AC5.2: a run created before the ready event never decides` — only run 51 ever listed → ends `ci-run-incomplete-within-wait` or `no-ci-run-within-wait` (never `ci-job-skipped-on-draft`, never `used: true`) (Review Focus 2).
  - `AC5.4: two suites sharing one guard make one gh pr ready call` — two `fetchCiVerdict` calls with the same `once` and runner (different `suite` names) → one `pr ready` call; both verdicts carry `markedReady: true`; `onNotice` called once.
  - `AC6.1, AC6.2: a cancelled ready run is re-run once and its new attempt decides` — AC3's fixture plus `draftPr: 'mark-ready'`; `run rerun 51` succeeds; from then 51 lists `run_attempt: 2` (first poll after the rerun still `run_attempt: 1` with job `cancelled` — Review Focus 3), then `completed` with job `success`. Assert one `run rerun 51` call, `used: true`, `v.ci.runId === 51`, `v.ci.rerunOf === 51`.
  - `a post-ready run that still skips after mark-ready is not ci-job-skipped-on-draft` — draft PR marked ready, post-ready run completed skipping the job → fallback `ci-job-skipped`, `markedReady: true`.
  - `two suites sharing one guard make one gh run rerun call and both wait for the new attempt` — second call starts after the first rerun (51 lists `run_attempt: 2`, job `success`) → one `run rerun 51` call, both `used: true`, both `rerunOf === 51`.
  - `AC6.3: a rerun that throws is ci-rerun-failed` → `v.ci.fallback` starts `ci-rerun-failed: ` and carries the error's first line.
  - `AC6.4: a gh pr ready that throws is ci-mark-ready-failed` → starts `ci-mark-ready-failed: `; no runs read after it.
  - Review Focus 5: `draftPr on a ready PR with nothing cancelled changes nothing` — no `pr ready`/`run rerun` call; outcome equals the same fixture without the key.
- [ ] **Step 2:** Run the file → new cases FAIL.
- [ ] **Step 3: Implement.** After the PR read and before the runs loop: when `pr.draft === true && draftPr === 'mark-ready'`, look up `once.markReady.get(pr.number)`; if absent, call `runner(['pr', 'ready', String(pr.number)], { cwd, timeout: GH_TIMEOUT_MS })` once (no retry — a state change), then read the timeline once; store `{ ok, timeline | error }` in the map; call `onNotice` only on the call that performed the mark. A failed mark → `ci-mark-ready-failed: {errText}`; a failed timeline read after a successful mark → `ci-mark-ready-failed: ready event unreadable: {errText}`. While marked, the loop considers only pull-request runs with `createdAfterLastReady(timeline, r.created_at)`, and the PR is treated as not a draft from then on (a local `isDraft = false` used by both the skip classification and `verdictPossible`), so a post-ready run that still skips the job is classified as on a ready PR (`ci-job-skipped`, or the `ciSkipped` verdict) — never `ci-job-skipped-on-draft`. Where Task 2 would return `ci-ready-run-cancelled` under `draftPr`: `once.rerun` guards the run id the same way (`runner(['run', 'rerun', String(id)], …)`, no retry; failure → `ci-rerun-failed: {errText}`) and stores `{ ok, attemptBefore, error }` where `attemptBefore` is the run's `run_attempt` (default 1) read **before** the rerun call; on success set `ci.rerunOf = id` and keep polling within the remaining `deadline`: only that run id decides, and only once its `run_attempt` exceeds the stored `attemptBefore` (every suite reading the guard uses the stored value, never its own later read); a second skip/cancel of it falls back by today's rules (no second rerun).
- [ ] **Step 4:** Re-run the file → PASS (all old cases unchanged).
- [ ] **Step 5: Commit** `Add draftPr mark-ready to the CI source — mark a draft PR ready or re-run a cancelled ready run, once per invocation; refs #5173`.

### Task 4: verify.js — pass the key and guard, name the PR and remedy

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `plugin/bin/verify.js` (CI attempt loop ~1119-1168; stderr fallback line ~1204; `noVerdictLines` ~319-333; stdout `CI: … ran locally (…)` line ~1811)
- Test: `tests/bin-lib/verify/ci-cli.test.js` (its PATH-shim `fakeGhEnv` harness; add a `draft` mode answering a draft PR with the job skipped, if not present)

**Interfaces:**
- Consumes: `createCiOnce`, `describeFallback`, `fetchCiVerdict({ ..., draftPr, once, onNotice })` from Tasks 2-3; `decl.draftPr` from Task 1.

- [ ] **Step 1: Write the failing CLI tests:**
  - `AC4.1: a draft skip prints the PR and the remedy on stderr and stdout` — stderr has `verify.js: CI could not answer check "tests" (ci-job-skipped-on-draft — PR #{n} is a draft and CI skips drafts — mark it ready (gh pr ready {n}) for a CI verdict, or declare "draftPr": "mark-ready") — running it on this machine`; stdout has `CI: tests — ran locally (ci-job-skipped-on-draft — PR #{n} is a draft …)`; `report.json`'s `ci[0]` has `prNumber` and `draft: true`.
  - `AC4.1: under localRuns on-request the no-verdict line carries the same text`.
- [ ] **Step 2:** `node --test tests/bin-lib/verify/ci-cli.test.js` → FAIL.
- [ ] **Step 3: Implement:** one `const ciOnce = createCiOnce()` per invocation before the suite loop; pass `draftPr: decl.draftPr, once: ciOnce, onNotice: (line) => process.stdout.write(\`${line}\n\`)` to `fetchCiVerdict`; replace `${a.fallback}` with `${describeFallback(a)}` in the three printed lines (`HEAD_NOT_PUSHED` text unchanged). Update the #5800/#4347 comment block to mention #5173.
- [ ] **Step 4:** Re-run `ci-cli.test.js`, `impact-cli.test.js`, `ci-source.test.js` → PASS; existing `ran locally (no-open-pr-at-head)` / `(local-requested)` pins unchanged.
- [ ] **Step 5: Commit** `Name the draft PR and its remedy in verify.js's CI fallback lines — pass draftPr and a once-per-invocation guard; refs #5173`.

### Task 5: Init — review and --apply learn draftPr

**Role:** integration

**Files:**
- Modify: `plugin/bin/lib/init/ci-workflow-review.js` (`checkCiSource`, `reviewWorkflows`, `readCiSources`)
- Modify: `plugin/bin/ci-workflow-review.js` (~line 137: pass `draftPr: decl.draftPr`)
- Modify: `plugin/bin/lib/init/declaration-apply.js` (`CI_DEPENDENT_KEYS`, `KEY_VALUES`, header comment)
- Modify: `plugin/bin/init-verify-scope.js` (`APPLY_KEYS`, `USAGE`, header comment, `computeCi`, `ciBlock`, starter `apply`)
- Modify: `plugin/bin/lib/init/ci-source-proposal.js` (`proposeCiSources` takes `draftPr` and `draftSkipWithCiSource`, returns `draftPr: boolean`)
- Modify: `plugin/bin/lib/init/verify-scope-starter.js` (~line 278: `if (apply.draftPr) starter.draftPr = 'mark-ready';`)
- Test: `tests/bin-lib/init/ci-workflow-review.test.js`, `tests/bin-lib/init/declaration-apply.test.js`, `tests/bin-lib/init/init-verify-scope-cli.test.js`, `tests/bin-lib/init/ci-source-proposal.test.js`, `tests/bin-lib/init/ci-workflow-review-cli.test.js`

**Interfaces:**
- Produces: `reviewWorkflows({ workflows, ciSources, ciSkipped = null, draftPr = null })`; `readCiSources` → `{ ok, ciSources, ciSkipped, draftPr }` (widened return shape: update the four `deepEqual` pins at ~633-642); `proposeCiSources` result gains `draftPr: boolean` (true only when the basis has a ci source, declares no `draftPr`, and `draftSkipWithCiSource` is true).

- [ ] **Step 1: Write the failing tests:**
  - `AC8.1: a draft-skipping workflow named by a ci source reports draft-skip-with-ci-source without draftPr, and its detail names the key` — detail ends `; declare "draftPr": "mark-ready" to mark the PR ready for a CI verdict`.
  - `AC8.2: with draftPr declared draft-skip-with-ci-source is not reported`.
  - `readCiSources carries draftPr` (the four pins plus a `draftPr: 'mark-ready'` case).
  - `AC8.3, AC8.4: --apply draftPr writes the key only next to a ci block` — existing file with `ci` → `added draftPr: "mark-ready"`, exit 0; without `ci` → stderr `init-verify-scope.js: --apply draftPr: needs a ci block — nothing written`, exit 1, file unchanged (mirror the `ciSkipped` CLI cases).
  - `declaration-apply`: `keysNeedingCi(new Set(['draftPr']), false)` → `['draftPr']`; `mergeIntoExisting` adds `draftPr` after `ciSkipped` only when absent.
  - `the CI sources block offers draftPr only when the review finds draft-skip-with-ci-source` — proposal over a draft-skipping workflow with a ci source → line `  draftPr: CI skips draft PRs in a workflow a ci source names — apply with --apply draftPr`; a non-draft-skipping workflow → no such line; already declared → no line.
- [ ] **Step 2:** Run the five test files → new cases FAIL.
- [ ] **Step 3: Implement.** `checkCiSource` returns null when `draftPr === 'mark-ready'` (thread `draftPr` through `ctx`). `computeCi` runs `reviewWorkflows({ workflows: set.workflows, ciSources: [...declared ci entries, ...proposed rows as {suite, workflow, job}], ciSkipped: decl.ciSkipped, draftPr: decl.draftPr })` only when `set.ok`, and passes `draftSkipWithCiSource = findings.some((f) => f.check === 'draft-skip-with-ci-source')` and `draftPr: decl.draftPr` to `proposeCiSources`. The CLI never applies `draftPr` unless `--apply` names it.
- [ ] **Step 4:** Re-run the five files plus `tests/init-ci-workflow-review-conformance.test.js` → PASS (update any pinned `draft-skip-with-ci-source` detail string to the new text).
- [ ] **Step 5: Commit** `Teach init's CI workflow review and --apply the draftPr key — no draft-skip-with-ci-source finding under it; refs #5173`.

### Task 6: Docs and journey

**Role:** integration

**Files:**
- Modify: `plugin/skills/test/ci-source.md` (fallback-reason rows for `ci-ready-run-cancelled`, `ci-mark-ready-failed`, `ci-rerun-failed`; a `draftPr` section; a third shape in § CI that skips draft PRs; the run-choice rule: a skipped job in the newest run no longer hides a finished run at HEAD)
- Modify: `plugin/skills/_shared/ci-skips-drafts.md` (§ Coexistence with the `ci` verification source: the third shape; the combination is a misconfiguration only without the key)
- Modify: `plugin/skills/init/bootstrap/step-22-ci-workflow-review.md` (the `draft-skip-with-ci-source` row notes `draftPr` suppresses it)
- Modify: `plugin/skills/init/bootstrap/step-06-6-verify-scope.md` (a `draftPr` question after `ciSkipped`: `header` `"Draft PRs"`, options `Declare draftPr` / `Leave it out`, no recommended option, text names the outward-facing state change and the undo; `auto` mode never writes it — log `SKIP {time} — Step 6.6: draftPr not written; apply with: node "${CLAUDE_PLUGIN_ROOT}/bin/init-verify-scope.js" --root . --apply draftPr`; add "writes `draftPr` without a yes" to the Don'ts line)
- Modify: `docs/journeys/skip-ci-on-draft-prs-5153.md` (step 2's misconfiguration statement gains the opt-in shape)
- Test: `tests/ci-skips-drafts-conformance.test.js`, `tests/local-run-reasons-conformance.test.js`, `tests/verify-local-runs-docs-conformance.test.js`, `tests/init-ci-workflow-review-conformance.test.js`

- [ ] **Step 1: Write the failing pins** in `tests/ci-skips-drafts-conformance.test.js`: § Coexistence states the third shape with `"draftPr": "mark-ready"` and that the combination is a misconfiguration only without it; `test/ci-source.md` lists `ci-ready-run-cancelled`, `ci-mark-ready-failed`, `ci-rerun-failed`, and has a `draftPr` section naming `gh pr ready {n} --undo`. Each new pattern goes red against the pre-change text (`assertEachPatternGoesRed`).
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Write the prose. Sweep first: `git grep -n -i -e 'draft-skip-with-ci-source' -e 'ci-job-skipped-on-draft' -e 'misconfiguration' -- plugin/skills docs .claude/skills` and update every site that calls "CI skips drafts plus a ci declaration" a misconfiguration without qualification, or classify it no-change in the task report. Keep the `## Why a run is local` table's seven reasons unchanged (`tests/local-run-reasons-conformance.test.js` pins them).
- [ ] **Step 4:** Run the four conformance files → PASS.
- [ ] **Step 5: Commit** `Document draftPr and the new CI fallback reasons — ci-source.md, ci-skips-drafts.md, init steps, journey; refs #5173`.

### Task 7: AC10 discrimination proof

**Role:** integration

**Files:**
- Waived plugin/bin/lib/verify/ci-source.js: read and temporarily reverted only; no committed change.
- Waived _shared/pr-first-merge.md: read only — its Step 2 already reads isDraft before undrafting (spec Gotchas), so a PR verify marked ready needs no change; Task 6 Step 3's sweep re-reads it.
- Waived _shared/github-pr-scan.md: read only — draft-as-in-flight readers are why draftPr is opt-in (spec Gotchas); no behavior change; Task 6 Step 3's sweep re-reads it.

Waived AC10.1: a process check, not a committed test — Step 1 below performs it and Step 2 records the evidence.

- [ ] **Step 1: AC10.1:** for each production change in Tasks 1-5, revert it in a scratch copy (`git show {pre-task sha}:{path}` over the file, in a temporary WIP commit or an archive extract — never `git stash`), run that task's test file, confirm its new tests FAIL, restore. Record each `{task, reverted file, failing test names}` line in the task report.
- [ ] **Step 2:** Log the result: write the per-task lines to `"$PIPELINE_RUN_DIR/evidence/ac10-revert.txt"` (after `mkdir -p`, plain Bash redirect) and one `log-decision.js --section "/build" --status AUTO --step "AC evidence" --text-file {file}` entry naming AC10, the command shape, and the counts.
