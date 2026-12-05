# CI Verdict Gates Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Stop gate-level verification from starting local runs CI can answer: conflict resolutions push and read CI, `types`/`lint` can take a `ci` source, every rule-driven local run states why, and transient CI-read failures retry before any local run.

**Architecture:** `plugin/bin/lib/verify/declaration.js` widens the `ci` block's keys from test suites to every declared check; `plugin/bin/verify.js`'s CI loop shares one fetch per workflow/job across checks; `plugin/bin/lib/verify/ci-source.js` gains rate-limit-aware retry and a no-run grace window. Skill prose (`dispatch/close-out-update.md`, `wrap-up/merge-mode.md`) reorders conflict resolution to push-then-verify, and a closed reason vocabulary in `test/ci-source.md` is enforced over every rule-driven `--local` by a conformance test. A maintainer tool counts local runs from `events.jsonl` for the PR's before/after numbers.

**Tech Stack:** Node 18+ CommonJS, `node --test`, markdown skill files.

**Spec:** `.claude-tweaks/pipelines/2026-12-05T103748-spec-6656/work/6656-spec.md`

Scope keywords: `--local`, `/claude-tweaks:test full`, `ci-job-not-found`, `no-ci-run-within-wait`, `gh-error`, `GH_MAX_ATTEMPTS`, `runs the full suite`, `CI_KEYS`

## Global Constraints

- Release path stays with #5838, typed inner-loop runs with #6636, `pr-conflicted` with #5353 — do not change `release/SKILL.md`'s whole-suite run, the inner-loop rule, or the `pr-conflicted` fallback.
- `plugin/skills/test/verification.md` is 52,207 B of the 52,500 B rail (`RAIL_BYTES`, `plugin/bin/lib/skill-audit/budgets.js`). Any edit there is byte-neutral or shrinks it, and leaves ≥ 200 B headroom (the #6630 build adds a line). Every other touched `plugin/skills/**/*.md` stays under the rail; record `wc -c` before and after in the commit message body.
- The committed `.claude-tweaks/verify-scope.json` is NOT changed (this repo declares no `types`/`lint`): the previous release's reader must keep reading it (`verify-scope-rule-kind` skill, check 2).
- `pr-first-merge.md`'s Conflict path is touched only if a sentence there restates the local run; its stop-at-markers bullet for unattended callers is unchanged.
- From `.claude/skills/verify-scope-rule-kind/SKILL.md` (quoted): "**Every site that reads the declaration knows the new shape.** `declaration.js` (validation and the parsed rule shape), `scope.js` (selection and mode), `plugin/bin/verify.js` (orchestration, the `report.json` fields, the stdout line, and the `verify` event's hand-listed `impact` subset … the `ci` subset, `ciEventEntries`, is hand-listed the same way, so a new CI entry field also touches `tests/bin-lib/verify/ci-cli.test.js`'s event `deepStrictEqual` pins and `impact-cli.test.js`'s `report.ci` pin)" and "**Every unreadable or unprovable input falls back to the full command with a named reason.** Add the reason to the `fallback` vocabulary and to the doc's reason table in the same change." This plan adds NO new `ci` entry field and NO new fallback reason.
- From `.claude/skills/gh-api-module-pattern/SKILL.md`: every `gh` call in `ci-source.js` goes through the injectable `runner(args, opts)` seam; tests use a fake runner, never the network.
- From `.claude/skills/skill-prose-conformance-tests/SKILL.md`: a prose conformance test proves each assertion can go red (plant the violation in a fixture string and assert it is caught — `tests/helpers/conformance-asserts.js`'s `assertEachPatternGoesRed`).
- Commit style: `{Verb} {what} — {detail}`, trailer `Claude-Session: https://claude.ai/code/session_017vXcAf6ruiNQndUxZTiuq4`, `refs #6656`.

## Review Focus

1. A `ci` source for `types` when `checks.types` is not declared — must be a validation error naming the declared checks, not a silent no-op (Task 1 test).
2. Two checks sharing one job where the job is red — both checks fail with the same CI log, neither runs locally (Task 2 test).
3. A rate-limit reset time already in the past, or unparseable — must not sleep negative/NaN; falls to the bounded backoff (Task 3 test).
4. A conflict resolution in a repo with no `ci` block — keeps today's local whole suite before push and says why (Task 4 prose + test).
5. A `--local` belonging to another CLI (`recheck-followups.js --local` under `work-backend: local-files`) — the D3 scanner must not flag it (Task 5 test).

---

### Task 1: `ci` sources for any declared check

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/verify/declaration.js` (the `ci` block parse, ~L155-188)
- Modify: `plugin/skills/test/ci-source.md` (Declaration table `key` row; "`types`, `lint` and every suite without a `ci` source run locally as usual" sentence)
- Modify: `plugin/skills/test/stamp-composition.md` (the chunk sentence "a chunk of `types`, `lint` or a suite with no `ci` source is unaffected" → "a chunk naming no CI-declared check is unaffected")
- Modify: `tests/verify-local-runs-docs-conformance.test.js` (its `CHUNK_FACTS` pin for that sentence)
- Modify: `docs/plugin-structure.md` (the `ci-source.js` entry and verify.js synopsis, where they say `ci` keys are suites), `docs/journeys/take-the-full-suite-verdict-from-ci-4347.md` and `docs/journeys/keep-ci-declared-suites-off-this-machine-5369.md` (where they say `types`/`lint` always run locally)
- No change (classified): `CHANGELOG.md`, `docs/decisions/0032-*`, `docs/superpowers/specs/**`, `docs/releasing.md`, `docs/getting-started.md`, other journeys — historical records or unaffected by these rules
- Test: `tests/bin-lib/verify/declaration.test.js`

**Interfaces:**
- Produces: `decl.ci` keyed by any of `decl.suites` ∪ {`types` when `checks.types` is a string} ∪ {`lint` when `checks.lint` is a string}; value shape unchanged `{workflow, job, waitSeconds, pollSeconds}`.

- [ ] **Step 1: Write failing tests** in `declaration.test.js`:
  - `AC2.1: ci.types and ci.lint are valid beside checks.types/checks.lint` — decl with `checks: {types: 'tsc --noEmit', lint: 'pnpm --filter web lint', tests: 'npm test'}`, `ci: {types: {workflow: 'ci.yml', job: 'static'}, lint: {workflow: 'ci.yml', job: 'static'}}` → `ok: true`, `decl.ci.types` deep-equals `{workflow: 'ci.yml', job: 'static', waitSeconds: 900, pollSeconds: 20}`.
  - `ci.types without checks.types is an unknown check` → `ok: false`, errors include exactly `ci.types: unknown check (declared: tests)`.
  - `a tool-scoped tests command still refuses ci.tests but accepts ci.types` (checks.tests `'jest --changedSince={base}'`, ci.types valid, ci.tests error unchanged).
- [ ] **Step 2:** `node --test tests/bin-lib/verify/declaration.test.js` → the new tests FAIL (`unknown suite`).
- [ ] **Step 3: Implement.** In the `ci` loop, the declared set is `declared ∪ static checks present`; the unknown message becomes `${where}: unknown check (declared: {suites + present static checks, comma-joined, or none})`; the tool-scoped refusal applies only when `name` is a test suite. Update the code comment (#4347 → "a declared check"). Update existing tests asserting the old `unknown suite` text for `ci.` keys (grep `ci\.[a-z]*: unknown suite` in tests).
- [ ] **Step 4: Docs.** ci-source.md Declaration: key = "A declared check: a test suite, or `types`/`lint` when declared. A tool-scoped `checks.tests` (`{base}`) cannot take one; `types`/`lint` beside it can." Replace the "run locally as usual" sentence with "A check with no `ci` source runs locally as usual. One job may answer several checks (`static` answering both `types` and `lint`); the runner reads it once." Update stamp-composition.md sentence and its pin.
- [ ] **Step 5:** `node --test tests/bin-lib/verify/declaration.test.js tests/verify-local-runs-docs-conformance.test.js tests/verify-scope-declaration.test.js` → PASS.
- [ ] **Step 5b: Init proposal text (spec D2, coordinate with #6452).** Today init never mentions a `ci` source; #6452 (PR #6623, session init-ci-source, notified via hub) adds the CI-source proposal (`plugin/bin/lib/init/ci-source-proposal.js`). Run `gh pr view 6623 --json state --jq .state`. `MERGED` (fetch and merge `origin/main` first): extend that module so a step whose first line equals `checks.types`/`checks.lint` proposes a `ci.types`/`ci.lint` source, with a unit test beside its own tests. Not merged: change no init file (its files are #6452's in-flight work) and record one ledger row, phase `build`, status `deferred`, `Defer-reason: blocked-dependency` (#6623 not merged), naming the follow-up for wrap-up to file against #6452's module.
- [ ] **Step 6: Commit** `Accept a ci source for types, lint and any declared check — refs #6656`.

### Task 2: One CI job answers several checks

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `plugin/bin/verify.js` (CI loop ~L1023-1060)
- Modify: `plugin/bin/lib/verify/ci-source.js` (export a reuse helper)
- Test: `tests/bin-lib/verify/ci-cli.test.js`, `tests/bin-lib/verify/ci-source.test.js`

**Interfaces:**
- Consumes: Task 1's `decl.ci` keys.
- Produces: `reuseCiVerdict(verdict, suite, logDir) -> verdict` in `ci-source.js`: returns a verdict of the same shape with `ci.suite = suite` and, when `verdict.used`, `result.name = suite`, `result.logPath = path.join(logDir, suite + '.log')` (the source log file copied there). A `used: false` verdict is returned with only `ci.suite` changed.

- [ ] **Step 1: Failing unit test** in `ci-source.test.js`: `reuseCiVerdict copies the log and renames the suite` — build a used verdict whose log file holds `'L\n'`, call with `'lint'`, assert the new log file exists with `'L\n'`, `ci.suite === 'lint'`, `result.name === 'lint'`, and the original object is unchanged.
- [ ] **Step 2: Failing CLI test** in `ci-cli.test.js` (`{ skip: SKIP }`): `AC2.2, AC2.3: one CI job answers types and lint — report records used: true for each, neither runs here, the job is read once`. `repoWith({ declExtra: { checks: { tests: 'npm test', types: localMarkerCmd('types-ran'), lint: localMarkerCmd('lint-ran') }, ci: { tests: {…as repoWith}, types: { workflow: 'test.yml', job: 'static', waitSeconds: 5, pollSeconds: 1 }, lint: { workflow: 'test.yml', job: 'static', waitSeconds: 5, pollSeconds: 1 } } } })` with `fakeGhEnv('green', …, { FAKE_GH_JOBS: 'test,static', FAKE_GH_GREEN: 'test,static' })` (read the fake gh script in the file for the exact env names it honours; extend it if a second green job name is unsupported). Assert: exit 0; `report.ci` entries for `types` and `lint` have `used: true`; the marker files do not exist; the recorded gh calls contain exactly one `actions/runs/{id}/jobs` request per distinct workflow run read for `static`… precisely: count calls matching `/actions/jobs/\d+/logs` for the static job id === 1; stdout has `CI: types — taken from test.yml / static` and `CI: lint — taken from test.yml / static`.
- [ ] **Step 3:** run both files → new tests FAIL.
- [ ] **Step 4: Implement.** In verify.js's loop keep `const shared = new Map()` keyed `${source.workflow}\u0000${source.job}\u0000${source.waitSeconds}\u0000${source.pollSeconds}`; first occurrence awaits `fetchCiVerdict`, later ones use `reuseCiVerdict(prev, suite, logDir)`. Everything after (`dirtyExempt`, push to `ciAttempts`, retry, `stopped`) is unchanged per check. A red static check has no `retry.{name}` template, so `retryHook` leaves it as is — confirm with the existing retry code path, no change expected.
- [ ] **Step 5:** `node --test tests/bin-lib/verify/ci-source.test.js tests/bin-lib/verify/ci-cli.test.js tests/bin-lib/verify/impact-cli.test.js` → PASS.
- [ ] **Step 6: Commit** `Share one CI job read across the checks it answers — refs #6656`.

### Task 3: Transient CI-read failures retry before any local run

**Role:** judgment
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/verify/ci-source.js`
- Modify: `plugin/skills/test/ci-source.md` (Fallback reasons rows `no-ci-run-within-wait` and `gh-unavailable / gh-error`), `docs/plugin-structure.md` (the `ci-source.js` entry, if it states the retry count)
- Modify: `tests/bin-lib/verify/cli.test.js` only if it pins the 3-attempt count (grep `GH_MAX_ATTEMPTS`/`after 3 attempts`)
- Test: `tests/bin-lib/verify/ci-source.test.js`

**Interfaces:**
- Produces (exported): `GH_MAX_ATTEMPTS = 5`, `GH_RETRY_BACKOFF_MS = [1000, 2000, 5000, 15000]`, `RATE_LIMIT_MAX_WAIT_MS = 600000`, `RATE_LIMIT_BACKOFF_MS = [30000, 60000]`, `NO_RUN_GRACE_MAX_SECONDS = 300`, `isRateLimited(err) -> boolean`.

Rules (exact):
- Timeout (`isTimeout`): retried up to `GH_MAX_ATTEMPTS` attempts with `GH_RETRY_BACKOFF_MS[attempt-1]` between.
- Rate limit: `isRateLimited(err)` is true when the error text matches `/API rate limit exceeded|secondary rate limit|HTTP 429\b/i`. On one, read the reset with `runner(['api', 'rate_limit', '--jq', '.resources.core.reset'], …)` (the `rate_limit` endpoint does not count against the limit). A parsed integer epoch `r` with `wait = r*1000 - now() + 1000` in `(0, min(RATE_LIMIT_MAX_WAIT_MS, deadlineRemaining)]` → sleep `wait`, retry. Otherwise (unreadable, past, beyond the cap) → sleep the next `RATE_LIMIT_BACKOFF_MS` entry while it fits the same cap, retry; when none is left, fall back. At most 3 rate-limit retries per `gh()` call. `deadlineRemaining` is `startedMs + source.waitSeconds*1000 - now()`.
- Fallback reason text is unchanged in form: `gh-error after {k} attempts: {first stderr line}` (`ghErrorReason`).
- No run within the wait: when the deadline passes with no run for HEAD, poll once more per `max(pollSeconds, 30)` seconds for up to `min(waitSeconds, NO_RUN_GRACE_MAX_SECONDS)` further seconds; a run that appears continues the normal loop (with its own incomplete-within-wait bound measured from the grace end). Still none → `no-ci-run-within-wait`. A run that existed but is incomplete at the deadline gets no grace (`ci-run-incomplete-within-wait` unchanged).

- [ ] **Step 1: Failing tests** (fake runner + `clock()`/`recSleep()` already in the file):
  - `AC4.1: a rate-limited read waits until the reported reset, then succeeds` — runner throws `Object.assign(new Error('x'), { stderr: 'gh: API rate limit exceeded for user ID 1. (HTTP 403)' })` on the first `commits/…/pulls` call, answers `rate_limit` with `String(Math.floor((now+120000)/1000))`, then the green route set; assert `v.used === true` and the sleeps include one value in `[120000, 122000]`.
  - `AC4.2: a reset beyond the cap backs off 30s then 60s and falls back naming the attempts` — reset 3600 s ahead, every pulls call rate-limited; sleeps === `[30000, 60000]`, `v.ci.fallback` starts `gh-error after 3 attempts:`.
  - `an unreadable or past reset never sleeps negative or NaN` — `rate_limit` throws / returns `'0'`; every recorded sleep is a finite positive number.
  - `AC4.3: a timeout is retried up to 5 attempts with 1s, 2s, 5s, 15s backoff` — replaces the #5437 expectation of 3 attempts (update that test's expected count/backoff to the new constants, reading them from the exports).
  - `AC4.4: no run within the wait gets one grace window before falling back` — waitSeconds 60, runs list empty until a call made after `now >= start+60000+30000`, then a green run; assert `used: true`. A second variant with no run ever: fallback `no-ci-run-within-wait`, total waited `≈ (60 + 60) * 1000` (grace = min(60, 300) s).
  - `isRateLimited` true for `HTTP 429`, `secondary rate limit`, false for `HTTP 404` and a timeout.
- [ ] **Step 2:** `node --test tests/bin-lib/verify/ci-source.test.js` → new tests FAIL.
- [ ] **Step 3: Implement** inside `fetchCiVerdict`'s `gh` helper and polling loop per the rules above; keep `CiFallback`/`gh-unavailable` behaviour unchanged.
- [ ] **Step 4:** `node --test tests/bin-lib/verify/ci-source.test.js tests/bin-lib/verify/ci-cli.test.js` → PASS. Run `npm run test:perf` only if a regex was added over unbounded text (the `isRateLimited` pattern reads one stderr string; state the linearity reasoning in the commit body per `regex-scan-linearity`).
- [ ] **Step 5: Docs.** ci-source.md Declaration table `waitSeconds` row gains: "a run that has not appeared by then gets one grace window of `min(waitSeconds, 300)` s more, so the worst case is about twice `waitSeconds`". Fallback rows: `no-ci-run-within-wait` → "…within `waitSeconds`, nor within one grace window after it (`min(waitSeconds, 300)` s)…"; `gh-error` → "A timed-out read is retried up to 5 attempts (1, 2, 5, 15 s backoff); a rate-limited read waits until the limit's reset when `gh api rate_limit` reports one within 10 minutes and the wait budget, else backs off 30 s then 60 s; the reason then reads `gh-error after {k} attempts: …`."
- [ ] **Step 6: Commit** `Retry rate-limited and timed-out CI reads before any local run — refs #6656`.

### Task 4: Conflict resolutions push, then take CI's verdict

**Role:** judgment
**Review risk:** high

**Files:**
- Modify: `plugin/skills/wrap-up/merge-mode.md` (`## Conflict`, bullets 3-5)
- Modify: `plugin/skills/dispatch/close-out-update.md` (step 1's offer text "runs the full suite"; steps 4-6; the marker sentence if it names a local full-suite verify)
- Modify (only if it restates the local run): `plugin/skills/_shared/pr-first-merge.md` Conflict path, `plugin/skills/dispatch/close-out-confirmation.md`
- Modify (behavior-change sweep, journeys describing the old order): `docs/journeys/update-a-conflicting-parked-pr-at-close-out-4273.md`, `docs/journeys/merge-a-parked-unattended-pr-3784.md`
- Modify: `tests/wrap-up-merge-mode-conformance.test.js`, `tests/close-out-pr-state-contract-conformance.test.js`, any other test pinning the edited sentences (grep `runs the full suite`, `--local`, `scope\` is \`full` in tests/)
- Create: `tests/conflict-resolution-ci-verdict-conformance.test.js`

New behaviour (both files):
- **With a `ci` block in `.claude-tweaks/verify-scope.json` naming the suite:** commit the resolution, push it (the PR stays unmerged behind its gate; close-out writes the pending marker before the push, as today), then run the scoped invocation from the resolved checkout: `node "${CLAUDE_PLUGIN_ROOT}/bin/verify.js" --scope .claude-tweaks/verify-scope.json --integration-branch {base}` (merge mode adds `--cwd "{worktree-path}"` as today and `--run "$PIPELINE_RUN_DIR"`). No local whole-suite run. A suite CI cannot answer follows `test/verification.md`'s Push first paragraph (exit 3 → one re-run with `--local`, the reason logged/reported). The resolution is unverified until CI's verdict on that head is read; the merge question still waits for it.
- **Without one** (no declaration, no `ci` block, or no source for the suite): today's path — the local whole suite (`--local`) on the staged/committed resolution before the push — with the reason stated inline (`no ci source`).
- **Red after the push:** merge mode reports `pending-review`, reason `red-suite`, naming the failing suites; nothing is reset or force-pushed. Close-out stops (`stopped: update failed — verification`) with the pending marker left, as today.
- **Close-out `BEHIND` on the ci path:** `gh pr update-branch` already put the update on GitHub, so nothing is pushed: step 4 runs the same scoped invocation on the server-updated head (pinned per step 2) and gates the same way. Without a `ci` source `BEHIND` keeps today's local whole suite.
- **Close-out gate:** continue when `--stamp-status` reads `verifiedHead: true` and its `sha` equals `git -C {wt} rev-parse HEAD` (the pushed head) — the `scope is full` requirement applies only on the no-ci-source path. Keep step numbers 1-8 stable (close-out.md, close-out-confirmation.md and tests cite them): step 4 on the ci path runs step 5's marker-then-push first, then verifies; step 5 is then a no-op ("already pushed at step 4").

- [ ] **Step 1: Failing conformance test** `tests/conflict-resolution-ci-verdict-conformance.test.js` using `readText`, `sectionOf`, `missingFactsOf`, `assertEachPatternGoesRed`:
  - `AC1.1: merge mode's Conflict section pushes before the scoped verify and starts no local whole suite when a ci source exists` — facts: the push command precedes the `--scope .claude-tweaks/verify-scope.json` invocation in the section; on the ci path the only `--local` is the exit-3 re-run, and its sentence states the CI-cannot-answer reason; the no-ci-source path's `--local` sentence states `no ci source`; the old sentence "the resolved merge is not pushed, so the PR's CI cannot answer for it" is absent. (Task 5 later tags these paragraphs `local-run: ci-no-answer` / `local-run: no-ci-source`; the facts here match the prose words, not the markers.)
  - `AC1.2: close-out update's Verify step pushes first and gates on verifiedHead at the pushed head` — same shape over steps 4-5 of close-out-update.md, plus the `BEHIND` ci-path sentence (scoped verify on the server-updated head, nothing pushed); step 1's offer text no longer says it "runs the full suite" unconditionally.
  - go-red: each fact pattern, planted as a violation in a copy of the section text, is caught.
- [ ] **Step 1b: Behavioural test** in `tests/bin-lib/verify/ci-cli.test.js` (`{ skip: SKIP }`): `AC1.1: a pushed conflict-resolution merge head that is the PR head takes the CI verdict and starts no local suite` — `repoWith()` with the tests command a `localMarkerCmd('suite-ran')`; on `feature`, create a conflicting change on the base branch and on `feature`, `git merge` the base, resolve by writing both sides, commit the merge (HEAD now has two parents); run the scoped invocation with `fakeGhEnv('green', ciLogOf(r, ['tests/ok.test.js']))` (the fake treats HEAD as the open PR's head). Assert: exit 0; `report.ci[0].used === true`; the marker file does not exist; the verify event (with `--run`) has `local: false`. This runs today's code; it pins that the skill text's new order relies on a supported verify.js path, so it may pass at Step 2 — note that in the commit body instead of forcing a red.
- [ ] **Step 2:** run it → FAIL.
- [ ] **Step 3: Edit the prose** per "New behaviour". Measure bytes before/after.
- [ ] **Step 4:** update the existing pins the edit breaks; run `node --test tests/conflict-resolution-ci-verdict-conformance.test.js tests/wrap-up-merge-mode-conformance.test.js tests/close-out-pr-state-contract-conformance.test.js tests/bin-lib/dispatch/close-out-marker.test.js` plus every other test file the grep in Files found → PASS.
- [ ] **Step 5: Commit** `Push conflict resolutions and take the suite verdict from CI — refs #6656`.

### Task 5: Every rule-driven local run states why

**Role:** judgment

**Files:**
- Modify: `plugin/skills/test/ci-source.md` (new `## Why a run is local` section: the vocabulary table)
- Modify (each flagged paragraph; the scanner's list is authoritative):
  - `plugin/skills/test/SKILL.md`
  - `plugin/skills/test/verification.md`
  - `plugin/skills/test/impact-selection.md`
  - `plugin/skills/test/suite-slots.md`
  - `plugin/skills/test/stamp-composition.md`
  - `plugin/skills/test/flake-handling.md`
  - `plugin/skills/test/fix-mode.md`
  - `plugin/skills/build/dispatch.md`
  - `plugin/skills/_shared/express-lane.md`
  - `plugin/skills/_shared/ci-skips-drafts.md`
  - `plugin/skills/wrap-up/merge-mode.md`
  - `plugin/skills/dispatch/close-out-update.md`
  - `plugin/skills/release/SKILL.md` (marker only — the run itself is #5838's)
  - `plugin/skills/help/reference-card.md`
- No change (classified): `plugin/bin/lib/driver/steps.js` (its comment already states the pre-push reason), `plugin/bin/recheck-followups.js` and `wrap-up/followup-recheck.md`/`wrap-up/proposal-bundling.md` (their `--local` is the local-files backend flag, not verify.js)
- Create: `tests/local-run-reasons-conformance.test.js`

Vocabulary (single source: the ci-source.md table, which the test parses):

| Reason | When |
|---|---|
| `unpushed` | The tree holds commits or edits CI never saw (pre-push runs). |
| `by-name` | A person asked for the whole suite here (`/claude-tweaks:test full`, the release run). |
| `ci-no-answer` | CI could not answer after a push and one re-run (a reason in the table above). |
| `no-ci-source` | The check has no `ci` source. |
| `targeted` | A deliberately partial check set that never stamps. |
| `platform` | A platform-specific risk CI's ubuntu/Node 20 job does not cover. |
| `defines` | The paragraph defines the flag itself; it sends no run. |

Marker: `<!-- local-run: {reason} -->` once per flagged paragraph (append at the paragraph's end), and the paragraph's prose already states the reason in words (add a short clause where it does not).

Scanner (in the test): split each `plugin/skills/**/*.md` into paragraphs (blank-line separated, fenced blocks kept with their paragraph). A paragraph is flagged when it contains `/claude-tweaks:test full`, or contains `--local` as a whole token (`/(?<![\w-])--local(?![\w-])/`) AND mentions `verify.js` or `/claude-tweaks:test`. A flagged paragraph needs a marker whose reason is in the vocabulary.

- [ ] **Step 1: Failing test** `tests/local-run-reasons-conformance.test.js`:
  - `AC3.1: every rule-driven --local or /test full paragraph carries a local-run reason from the vocabulary` — lists `{file, paragraph first 80 chars}` for each offender; asserts the list is empty.
  - `AC3.2: the scanner flags a new unexplained one` — fixture paragraphs: one with `verify.js --local` and no marker → flagged; one with marker `local-run: whim` → flagged (unknown reason); one with `recheck-followups.js … --local` and no `verify.js` → not flagged; one with `--local-merged` → not flagged.
  - floor: the live scan matched ≥ 15 paragraphs (a matcher broken to zero fails).
  - the vocabulary parsed from ci-source.md equals the seven reasons above.
- [ ] **Step 2:** run → AC3.1 FAILS listing the current paragraphs.
- [ ] **Step 3: Add the section and markers.** Where a rule can route through CI instead (a post-push site still sending `--local`), change it to the scoped form; the research found none beyond Task 4's — record each paragraph's reason in the commit body. **verification.md stays byte-neutral or shrinks**: offset each marker by trimming restatement in the same paragraph (never the clause telling the reader what to do).
- [ ] **Step 4:** `node --test tests/local-run-reasons-conformance.test.js tests/verify-local-runs-docs-conformance.test.js tests/pipelines-push-first-local-runs-conformance.test.js tests/test-skill-affected-conformance.test.js` → PASS; `wc -c plugin/skills/test/verification.md` ≤ 52,207.
- [ ] **Step 5: Commit** `State why each rule-driven local run cannot take CI's verdict — refs #6656`.

### Task 6: Count local runs per pipeline run (measurement)

**Role:** integration

**Files:**
- Create: `tools/local-run-counts.js`
- Create: `tests/tools/local-run-counts.test.js` (or the repo's existing tools test location — check `tools/*/tests` and `tests/tools/`)

**Interfaces:**
- Produces: CLI `node tools/local-run-counts.js --root <repo> [--root <repo> …] --since <ISO date>` printing JSON `{roots: [{root, runs, verifyEvents, localWholeSuite, localStatic, perRun: {localWholeSuite, localStatic}, byFallback: {reason: n}}]}`; pure function `countLocalRuns(events, {since}) -> same per-root shape` exported for tests.

Definitions (from the verify event fields `mode`, `suitesRun`, `ci[]` (`suite`, `used`, `fallback`), `local`, `ts`, and the impact fields `impactEventFields` writes — read verify.js for their names):
- A verify event's local static runs = count of `types`/`lint` in `suitesRun`.
- A local whole-suite run = the event ran at least one non-static suite locally (in `suitesRun` and not a `ci[]` entry with `used: true`) with its full command (not an impact subset).
- A pipeline run = one run dir (`.claude-tweaks/pipelines/**/events.jsonl`, archive included, `spec-*` children counted under their parent).

- [ ] **Step 1: Failing unit tests** for `countLocalRuns` over fixture events: a CI-answered event with `suitesRun: ['types','lint','core']` and `ci: [{suite:'core',used:true}]` → localStatic 2, localWholeSuite 0; a `local-requested` full event → localWholeSuite 1; events before `since` ignored.
- [ ] **Step 2:** run → FAIL. **Step 3:** implement. **Step 4:** PASS.
- [ ] **Step 5: Real-input probe (right after Step 4):** run against `/Users/thomasholknielsen/Code Workspaces/claude-tweaks` and `/Users/thomasholknielsen/Code Workspaces/dispatch` with `--since 2026-12-02`; save the JSON to the run dir as `local-run-counts-before.json` and quote the per-run numbers in the commit body. Then compute the projected after-counts by re-classifying the same events under the new rules (local static runs → 0 for a repo once its `ci` covers `types`/`lint`; `local-requested` whole-suite runs from conflict resolutions → 0; `gh-error`/`no-ci-run-within-wait` fallbacks → counted separately as "retried first") and state each assumption next to its number. Both numbers go in the PR body's Measure section at wrap-up, the after-count labelled **projected**. Wrap-up also files a follow-up record: 3 days after release, re-run this tool with `--since {release date}` and append the measured after-counts to PR #6657's body (Planning Decisions, AC5).
- [ ] **Step 6: Commit** `Add a local-run counter for the before and after numbers — refs #6656`.

## Spec coverage map

| AC clause | Task / test |
|---|---|
| AC1.1, AC1.2 (push-then-CI, no local whole suite, a test) | Task 4 |
| AC2.1-AC2.3 (declare `ci` for types/lint; scoped verify reads it; one job two checks) | Tasks 1-2 |
| AC3.1-AC3.2 (reasons; conformance test) | Task 5 |
| AC4.1-AC4.2 (rate limit/timeout/no-run retry; reset test) | Task 3 |
| AC5.1 (before/after counts in PR) | Task 6 + wrap-up PR body |

Follow-up outside this repo (wrap-up files it as a dispatch record): dispatch's `verify-scope.json` gains `ci.types`/`ci.lint` → ci.yml `static`, and `localRuns: on-request` once #6607 has landed. #6452 (init-ci-source session, notified via hub) owns the init proposal of `types`/`lint` sources.
