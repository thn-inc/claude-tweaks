# Test-cost readout Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add `plugin/bin/test-cost.js readout --from <YYYY-MM-DD> [--to <YYYY-MM-DD>] [--rule-from <version>]`, which prints one JSON object of a repository's local test cost over a window of pipeline runs.

**Architecture:** `plugin/bin/lib/test-cost/readout.js` holds the window, the reads and the statistics as pure functions over injected readers. `plugin/bin/test-cost.js` is the thin CLI wrapper (`run(argv, deps)`, exported `realDeps`, exit-code family named in the header). Run folders are enumerated with the existing `listPipelineRunDirs` and deduplicated by run id. The cost log and wait log are read through injected readers wired to #6627's reader and #5761's writer's files.

**Tech Stack:** Node 18+, CommonJS, `node --test`. No dependencies.

**Spec:** `/var/folders/3_/yhpy3n5s7lqbrwkb0t0k57pw0000gn/T/ct-session-0f670f24-7029-4240-bc3f-f8818db362f3/specify-plan-body-6633.md`; the order's rules are in `docs/superpowers/specs/2026-12-05-local-machine-cost-in-every-repository/design.md`, "The sweep and the readout" (that file is in the maintainer's design worktree, not this commit; read it there).

## Global Constraints

- Plugin payload only: new files under `plugin/` ship; `tests/` and `docs/` do not. No dependencies, no `tools/` imports (nothing under `tools/` ships).
- Medians, not means. Percentiles are nearest-rank, and the median is the nearest-rank 50th percentile even for an even count.
- Window rules from the spec, verbatim: starts at `--from`, lasts 7 days, "runs on day by day until it holds 100 pipeline runs that have a `timing.json`, or reaches today"; the output says whether the window is complete. An optional `--to <YYYY-MM-DD>` caps the window instead (see the settled decisions).
- Read-only status verb: exits 0 in every data state; an incomplete window is data, not a failure. `--help` exits 0; a malformed `--from` or `--to`, or a `--to` before `--from`, exits with the usage error code and prints the usage.
- Wait figures are `null`, not zero, where the wait log does not exist.
- Governing skill `.claude/skills/gh-api-module-pattern/cli-wrapper-contract.md`, quoted verbatim:
  - "Logic lives in an exported `run(argv, deps)`; every side effect (`runner`, `ghAvailable`, `remoteUrl`, `stdout`, `stderr`) goes through `deps` so tests inject fakes. **Every** `deps` call that can throw (e.g. `remoteUrl` outside a git repo) is try/caught into the documented exit-code contract — an un-wrapped deps call is where #610's one post-review high landed."
  - "`require.main === module` guard sets `process.exitCode = run(...)` (never `process.exit`, which can truncate piped stdout). `--help` short-circuits before any availability probe."
  - "It exports `run` and `realDeps`; `argv` is `process.argv.slice(2)`, and `run` returns an integer exit code or a Promise of one. The script entry is the file's last statement: `if (require.main === module) process.exitCode = run(process.argv.slice(2), realDeps);`" and the standard io keys are `stdout(text)`, `stderr(text)`, `cwd()`, `env`, `stdin()`, `homeDir()`.
  - "Passing `tests/bin-lib/cli-entry-conformance.test.js` is not meeting the entry contract": the CLI's own test must prove `realDeps` is exported and carries its keys, and that a relative path resolves against `deps.cwd()`, not `path.resolve`.
  - Exit-code family: Combined-2 (`link-records.js`) — 0 success, 1 unused (state that in the header), 2 malformed invocation or the main checkout cannot be resolved. Name it in the file header comment and in `USAGE`.
- Source-scan lint (`tests/path-guard-conformance.test.js`, `tests/windows-hide-spawn-conformance.test.js` walk `plugin/bin/`): no bare `fs.existsSync` or `fs.realpathSync`; use `fs.readdirSync`/`fs.readFileSync` in try/catch, or `lstatType` from `plugin/bin/lib/path-guard`. No child processes are spawned.
- Consumer portability: no literal for this repo's branch, remote or slug. The only literals are the plugin-defined `.claude-tweaks/pipelines` layout.

## Decisions settled at planning (the spec's red-team notes)

- **Day and time zone.** A run's day is the `YYYY-MM-DD` prefix of its run-folder name (`RUN_ID_RE` in `plugin/bin/lib/hooks/run-dir-resolve.js` is `^\d{4}-\d{2}-\d{2}T`), read as UTC. A cost-log or wait-log line's day is the UTC day of its `at`. "Today" is UTC today from `deps.now()`. A folder whose name has no such prefix (the repo's archive holds names like `20260817T082334-…`) is not a run folder: it cannot be placed in a window and is counted nowhere (not in `unreadable`, not in `withoutTestData`, not in `pipelineRuns`). Task 1 states this in the module header.
- **Window boundary.** Whole days. `to` is inclusive: the last day in the window. The window is `from` through `from + 6`; while the window's count (next bullet) is below 100 and `to` is before today, `to` advances one whole day. It therefore stops at the end of the day that reaches 100 and may hold more than 100. `complete` is `true` when the count is at least 100, else `false`. **With `--to`**: the window is `from` through the given day inclusive, the 100-run rule does not apply, and `complete` is `true` once that day has passed (`--to` before today, UTC), else `false`. A `--to` after today is accepted (`complete` false). A malformed `--to` (same strict `isIsoDay`) or one before `--from` is the usage error. A `--from` after today gives an empty window with `to` = `from`, `complete` false, exit 0.
- **A pipeline run with data** is a top-level `timing.json` whose `totals.testRuns` is a finite number of at least 0; `totals.testRuns: 0` is a run with data. A folder with no `timing.json`, an unparseable one, or one with no `totals.testRuns` key is not a run with data and contributes no zero (AC4). Unparseable ones go to `unreadable`; the rest (no `timing.json`, or no `totals.testRuns`) to `withoutTestData`. Both counts cover only folders placed in the window.
- **The window's count of 100** counts every deduplicated top-level pipeline run folder in the window that has a `timing.json`, with or without `totals.testRuns` (an unparseable one included: the file exists). The statistics below still use only runs with data.
- **Twin dedupe.** `listPipelineRunDirs(root)` does not dedupe. The readout dedupes by folder basename, and reads the archived copy for a twin (the archive is the closed, final one).
- **Which runs feed the statistics.** `pipelineRuns` counts runs with data that pass `--rule-from`. `runsWithNoRoutedTestRun` counts those with `testRuns: 0`. `coreSecondsPerRun` and `testRunsPerPipelineRun` are computed over every one of those `pipelineRuns`: a run whose `totals.testRuns` is 0 enters both as 0 (it is a run that cost nothing, not a missing value); `wouldFlag` counts over the same set.
- **`--rule-from`.** The value must match `^\d+\.\d+\.\d+$`, else a usage error. Comparison uses `compareVersions` from `plugin/bin/lib/changelog.js` (already used by `lib/release/precheck.js`). A run with `testRuns > 0` counts only when `testBuilds` is a non-empty array whose every entry is `>=` the value; one with `testBuilds` absent or empty, or any older entry, is not counted and adds to `notCounted`. A run with `testRuns: 0` passes (no test run went through any build). Without `--rule-from`, `notCounted` is 0.
- **Percentile** `p` over `n` sorted values: the value at 1-based rank `ceil(p/100*n)`; `null` for `n = 0`. Median is `p = 50`.
- **`wouldFlag`.** A candidate ceiling is `Math.ceil(value)` of the 90th percentile (`atP90`) and of the maximum (`atMax`); `runs` is the count of statistic-set runs strictly greater than the ceiling. With no runs in the set both are `{ "ceiling": null, "runs": 0 }`.
- **Share.** `refusedAndBypassShare` is (cost-log lines in the window with `event` `refused` or `bypass`) divided by all cost-log lines in the window; `null` when the window holds none.
- **Not-yet-built producers (unverified until the build base has them).** #6627 and #6631 are not in this checkout (`git ls-files | grep -c "test-cost"` printed 0 on 2026-12-05; no `testRuns` key in any `timing.json`). Event names `refused`, `bypass`, `answer`, `run`, `unrouted` come from the design's "The cost log"; the wait-log field that marks a wait queued and never granted a slot comes from #5761's writer and is **unverified**. Task 1 Step 1 reads both producers on the build's base and records the mapping in the module's header comment; if a name differs, the producer wins and the mapping is updated, not the producer.
- **Wait log absent vs empty.** The injected wait reader returns `null` when the wait log's folder does not exist, and `[]` when it exists with no line in the window. `waits` and `turns.endedWhileWaiting` are `null` for `null`, else counts (`waits.medianMs` is `null` for zero waits). `turns.refused` and `turns.wholeSuiteAnswers` come from the cost log and are `null` only when the cost reader returns `null` (no cost-log folder), else counts.

## Review Focus

- A run folder that exists both live and archived is counted once (AC3), and the archived copy is the one read.
- A `timing.json` with `totals.testRuns: 0` is a run with data and enters `coreSecondsPerRun` and `testRunsPerPipelineRun` as 0; only a run with no `timing.json` or no `totals.testRuns` key stays out.
- `--to` caps the window without the 100-run rule; `complete` is true only once that day has passed; a malformed `--to` or one before `--from` is a usage error.
- The window's count of 100 counts folders with a `timing.json` whether or not `totals.testRuns` is present.
- A malformed `--rule-from` (`6.2`, `v6.2.0`) is a usage error, like a malformed `--from` (`2026-13-40`, `2026-1-5`).
- A `--from` that is a real-looking but impossible date (`2026-02-30`) is rejected, not rolled over.
- A run folder name with no ISO day prefix is not a run folder and is counted nowhere.
- Nested `spec-N/timing.json` is never read as a pipeline run.

## File Structure

- Create `plugin/bin/lib/test-cost/readout.js` — window, reads, statistics; pure over injected readers.
- Create `plugin/bin/test-cost.js` — CLI; verb `readout`; wiring of real readers.
- Create `tests/bin-lib/test-cost/readout.test.js`, `tests/bin-lib/test-cost/test-cost-cli.test.js`.
- Modify `docs/plugin-structure.md` — list the CLI (after the `closing-tally.js` line, ~371) and the lib directory (near line 66).

## Task 1: Statistics, window and reads in `readout.js`

**Role:** integration
**Review risk:** high

**Files:**
- Create: `plugin/bin/lib/test-cost/readout.js`
- Test: `tests/bin-lib/test-cost/readout.test.js`
- Read (not modified): `plugin/bin/lib/harness-health/override-bypass.js` (`listPipelineRunDirs`), `plugin/bin/lib/changelog.js` (`compareVersions`), `plugin/bin/lib/test-cost/log.js` (#6627, on the build's base), #5761's wait-log writer.
- `enumerateRuns` in `plugin/bin/lib/console/backfill.js` was weighed and not used: it walks only closed runs and skips unclosed live ones, which the readout must read. Record that in the module header.

**Interfaces:**
- Produces: `nearestRank(sortedValues: number[], p: number) -> number | null`; `ceilingOf(value: number | null) -> number | null`; `buildReadout(opts) -> object` where `opts = { from: 'YYYY-MM-DD', to: 'YYYY-MM-DD' | null, ruleFrom: string | null, today: 'YYYY-MM-DD', listRunDirs: () => string[], readTiming: (runDir) => ({ state: 'ok', json } | { state: 'absent' } | { state: 'unreadable' }), readCostLines: (day) => object[] | null, readWaitLines: (day) => object[] | null }` returning the object under "Data / API Surface" in the spec plus `unreadable` and `withoutTestData` counts. `isIsoDay(s: string) -> boolean` (strict, rejects `2026-02-30`).
- Consumes: `compareVersions(a, b) -> -1|0|1` from `plugin/bin/lib/changelog.js` (throws on a non-semver value; the caller validates first).

- [ ] **Step 1: Read the producers on the build's base.** Read #6627's `plugin/bin/lib/test-cost/log.js` reader and #5761's wait-log writer; write the mapping (event names, the field that marks a queued wait never granted a slot, day-file naming) in `readout.js`'s header comment. If the base lacks either file, stop and report NEEDS_CONTEXT (both are prerequisites). Run: `git ls-files plugin/bin/lib/test-cost plugin/bin/lib/timing/run-timing.js` — expect `log.js` listed.

- [ ] **Step 2: Write the failing tests** in `tests/bin-lib/test-cost/readout.test.js`, each name starting with its clause id so `plan-audit.js` finds it:
  - `AC7.1: nearestRank pins a 5-value fixture` — `nearestRank([1,2,3,4,5], 50) === 3`, `…90 === 5`; the 100-value fixture, same clause — values 1..100: p50 is 50, p90 is 90; `AC7.3: even count median is the nearest-rank 50th` — `nearestRank([1,2,3,4], 50) === 2`; empty input is `null`.
  - `AC1.1: window ends on the day the count reaches 100` — 120 run folders (`2026-12-01T…` style names, 12 per day over 10 days from `2026-12-01`), `today` `2026-12-20`; assert `window.to` is the day on which the cumulative count first reaches 100 (day 9, count 108, since 12 per day: 96 after day 8), `complete === true`, and `pipelineRuns` equals the 108 in the window, not 120. the same test gives the day-10 runs a huge `testCoreSeconds` and asserts the median and `max` exclude it.
  - `AC2.1: 30 runs and none after → window runs to today, complete false` — `from` 2026-12-01, `today` 2026-12-12, 30 runs in the first 7 days; `window.to === '2026-12-12'`, `complete === false`.
  - `AC3.1: a run present live and archived is counted once` — the same basename returned twice from `listRunDirs` (one under `…/pipelines/`, one under `…/pipelines/archive/`) with different `testCoreSeconds`; `pipelineRuns === 1` and the archived value is used.
  - `AC4.1: a folder with no timing.json is not a run with data`, `AC4.2: a timing.json with no totals.testRuns is not counted and never a zero` — assert `withoutTestData` counts both and the median of `[100, 300]` plus those two folders is 100 (nearest-rank), not 0-influenced.
  - `a timing.json with totals.testRuns 0 enters the median as 0` (beyond the AC, pins the zero-run decision) — runs with core seconds `[0 (testRuns 0), 100, 300, 500]`: `coreSecondsPerRun.median === 100` (it is 300 if the zero is left out), `testRunsPerPipelineRun` includes a 0, `pipelineRuns === 4`, `runsWithNoRoutedTestRun === 1`.
  - `the window's count of 100 counts runs with a timing.json even when totals.testRuns is absent` — 60 runs with data and 60 with a `timing.json` lacking `totals.testRuns`, 12 per day alternating over 10 days: the window ends on the day the combined count reaches 100, while `pipelineRuns` counts only runs with data.
  - `AC5.1: --rule-from 6.200.0 leaves out testBuilds ["6.200.0","6.199.0"] and counts it in notCounted`; `AC5.2: ["6.200.1"] is counted` (the clause after the semicolon); and, beyond the AC, three cases pinning the planning decisions: absent `testBuilds` with `testRuns > 0` is not counted; `testRuns: 0` with empty `testBuilds` is counted.
  - `AC6.1: share is refused+bypass lines over all lines in the window` — cost lines: 3 `run`, 1 `refused`, 1 `bypass`, 1 `answer` in the window and 4 `refused` outside it; share is `2/6`. the null case in the same test.
  - Pinning tests for the figures the spec leaves to the producers: `waits and endedWhileWaiting are null when readWaitLines returns null, and 0 when it returns []`; `turns.refused and wholeSuiteAnswers count the cost-log events in the window only`; `wouldFlag: atP90 ceiling is ceil(p90) and runs counts values strictly greater; atMax.runs is 0`; `a run folder name with no ISO day prefix is counted in none of pipelineRuns, withoutTestData and unreadable`; `a nested spec-N timing.json is never offered` (the enumerator passes only top-level run dirs; assert `readTiming` is never called with a path containing `spec-`).
  - Guard discrimination: `isIsoDay('2026-02-30') === false` and `isIsoDay('2026-1-5') === false` (a regex-only check passes the first; deleting the calendar check turns this red).

- [ ] **Step 3: Run to confirm red.** Run: `node --test tests/bin-lib/test-cost/readout.test.js` — expect FAIL, module not found.

- [ ] **Step 4: Implement** the signatures above in `plugin/bin/lib/test-cost/readout.js`. Approach: build the list of `{ id: basename, dir }` from `listRunDirs()` keeping the archive copy on a twin (a dir whose parent basename is `archive` wins); derive each run's day from the id; sort days; accumulate day by day from `from` using the rules in "Decisions settled at planning"; apply `--rule-from` after the window is fixed; compute statistics with `nearestRank`. The module takes `today` as a parameter and reads no clock, environment or cwd. Use the existing `listPipelineRunDirs` as the production `listRunDirs` default in the CLI wiring (Task 2), not in this module.

- [ ] **Step 5: Run to confirm green.** Run: `node --test tests/bin-lib/test-cost/readout.test.js` — expect all pass.

- [ ] **Step 6: The `--to` cap.** Tests first, in `readout.test.js`, named without an AC id (the spec has no clause for the flag): `--to caps the window at that day and the 100-run rule does not apply` (120 runs over 10 days, `--to` day 3: `window.to` is day 3, only days 1 to 3 count); `--to before today leaves complete true even with fewer than 100 runs`; `--to today or later leaves complete false`; `--to equal to --from is a one-day window`. Run: `node --test tests/bin-lib/test-cost/readout.test.js` — expect the four FAIL. Then add the `to` branch to `buildReadout` (when `opts.to` is set: window `from..to`, no day-by-day advance, `complete = to < today`) and re-run — expect pass. The usage-error cases (`--to` malformed or before `--from`) live in Task 2's CLI tests, which own argument validation.

- [ ] **Step 7: Go-red proof.** Revert each guard once and see the named test fail: the archive-wins preference, the zero-run entry into the statistics (leave zero-run folders out of the set), the `--to` branch (ignore `opts.to`), the strict-greater comparison in `wouldFlag`, the calendar check in `isIsoDay`, the `ruleFrom` empty-`testBuilds` branch. Record which test went red for each in the build handoff.

- [ ] **Step 8: Commit.** `git add plugin/bin/lib/test-cost/readout.js tests/bin-lib/test-cost/readout.test.js` and commit `Add test-cost readout module — window, reads and nearest-rank statistics (#6633)`.

## Task 2: The CLI and its documentation

**Role:** integration

**Files:**
- Create: `plugin/bin/test-cost.js`
- Test: `tests/bin-lib/test-cost/test-cost-cli.test.js`
- Modify: `docs/plugin-structure.md` (the CLI list near line 371 and the `plugin/bin/lib/` directory list near line 66)
Waived .claude/skills/gh-api-module-pattern/cli-wrapper-contract.md: read in Task 2 Step 3 (its rules are quoted in Global Constraints).
Waived tools/efficiency-report.js: never read or imported; the Global Constraints forbid `tools/` imports.
Waived _shared/issue-claims.md: its deliverable-name check ran at plan time (`git ls-files | grep -c "test-cost"` printed 0).
- Read (not modified): `plugin/bin/closing-tally.js` and `plugin/bin/console-residue.js` (CLI shape), `tests/helpers/run-cli.js` (`runCli`, `runCliSync`), `plugin/bin/lib/hooks/worktree-detect.js` (`mainCheckoutRoot`).

**Interfaces:**
- Consumes: `buildReadout`, `isIsoDay` from Task 1; `mainCheckoutRoot(p: string) -> string | null`; `listPipelineRunDirs(root: string) -> string[]`.
- Produces: exported `run(argv: string[], deps) -> number`, `realDeps` (keys `stdout`, `stderr`, `cwd`, `now`, `listRunDirs`, `readTiming`, `readCostLines`, `readWaitLines`, `mainRoot`), `USAGE`. Verbs: `readout` and `--help`.

- [ ] **Step 1: Write the failing tests** in `tests/bin-lib/test-cost/test-cost-cli.test.js` with `deps` fakes (in-process; no spawn except the last):
  - `AC8.1: a malformed --from exits 2 and prints the usage` (the same test, named AC8.1) (`--from 2026-13-40`, `--from 2026-1-5`, a missing `--from`); `a malformed --to exits 2` (`2026-13-40`, `2026-1-5`) and `a --to before --from exits 2`; `--to is passed through to buildReadout as opts.to, absent as null`; `a malformed --rule-from exits 2` (`6.2`, `v6.2.0`); `AC8.2: --help exits 0 and prints USAGE with the exit-code family named`; an unknown verb and an unknown flag exit 2.
  - `AC9.1: from a linked worktree the readout reads the main checkout's run folders` — fake `mainRoot` returns `/main`, fake `cwd()` returns `/main/.claude/worktrees/x`; assert `listRunDirs` is called with `/main`, never the cwd.
  - `a main checkout that cannot be resolved exits 2 with a stderr line, and a throwing deps call is caught into the exit-code contract`.
  - `an incomplete window exits 0` and `stdout is exactly one JSON object followed by a newline`.
  - `realDeps carries every key the CLI uses` and `a relative path argument resolves against deps.cwd()` (a counting fake `cwd`, per the wrapper contract).
  - One real-process case using `runCliSync` in a temp git fixture with two run folders each carrying a `timing.json` written the way the real writer writes it (`writeTimingFile` from `plugin/bin/lib/timing/run-timing.js`, with `totals.testRuns` etc. as #6631 produces them), asserting the printed `pipelineRuns`. This is the real-writer fixture: it fails if #6631's key names differ from the ones the reader uses.

- [ ] **Step 2: Run to confirm red.** `node --test tests/bin-lib/test-cost/test-cost-cli.test.js` — expect FAIL, module not found.

- [ ] **Step 3: Implement `run(argv, deps) -> number` and `realDeps` in `plugin/bin/test-cost.js`.** Header comment names the Combined-2 family (0 success, 1 unused, 2 malformed invocation or the main checkout cannot be resolved) and `USAGE` repeats it. `USAGE` lists `readout --from <YYYY-MM-DD> [--to <YYYY-MM-DD>] [--rule-from <version>]`. Argument errors, bad dates (`isIsoDay`, for `--from` and `--to`), a `--to` before `--from` and a bad `--rule-from` print `USAGE` to stderr and return 2. Resolve the main checkout with `mainCheckoutRoot(deps.cwd())`. Real readers: `readTiming` reads `<runDir>/timing.json` with `fs.readFileSync` in try/catch (ENOENT is `absent`, anything else `unreadable`); the cost and wait readers adapt #6627's `log.js` and #5761's wait-log files per Task 1 Step 1's mapping, returning `null` when the log folder is absent. The file's last statement is the `require.main` guard. No `process.exit`.

- [ ] **Step 4: Run to confirm green.** `node --test tests/bin-lib/test-cost/test-cost-cli.test.js` — expect all pass; then `node --test tests/bin-lib/cli-entry-conformance.test.js tests/bin-lib/exit-code-conformance.test.js tests/path-guard-conformance.test.js tests/windows-hide-spawn-conformance.test.js` — expect pass (they scan the new file automatically).

- [ ] **Step 5: Docs.** Add the CLI to `docs/plugin-structure.md` beside `closing-tally.js` (usage line, what it prints, exit codes) and the lib directory beside the others. Verify with the three forms: `git grep -n -e 'test-cost.js' -e 'lib/test-cost' -e 'test-cost' -- docs/plugin-structure.md` must list both new entries. The sweep verb is a later part's; the docs row says `readout` only.

- [ ] **Step 6: Real-input probe, early.** Run `node plugin/bin/test-cost.js readout --from 2000-01-01 --to $(date -u +%F)` in this repository's main checkout (the `--to` cap lifts the 100-run stop so the window reaches every run) and record the output in the build handoff. Expected at plan time: this repository's archive holds timing files that predate `totals.testRuns`, so `pipelineRuns` is 0 and `withoutTestData` is large. Independent count to reconcile against, over the same input and not computed by the reader — every deduplicated run folder, with or without a `timing.json`, that carries an ISO timestamp name (measured 2026-12-05: 1100 archived and 38 live top-level `timing.json` files before dedupe; folders without one are in addition): `cd .claude-tweaks/pipelines && { ls -d */ | grep -v '^archive/$'; ls -d archive/*/; } | sed -e 's#^archive/##' -e 's#/$##' | grep -E '^[0-9]{4}-[0-9]{2}-[0-9]{2}T' | sort -u | wc -l`. The reader's `pipelineRuns + withoutTestData + unreadable` (run without `--rule-from`, so `notCounted` is 0) must equal that figure exactly; a folder whose name has no ISO timestamp prefix is not a run folder and is in neither number. If they disagree, fix the reader and re-run. Then run the same probe once under `--rule-from 6.186.0` to see the output shape with the flag.

- [ ] **Step 7: Commit.** `git add plugin/bin/test-cost.js tests/bin-lib/test-cost/test-cost-cli.test.js docs/plugin-structure.md` and commit `Add test-cost readout CLI (#6633)`.

## Plan-authoring checks recorded

- **Sole-site / producer check:** the readout is a reader; its producers are #6627 (cost log), #6631 (`timing.json` totals) and #5761 (wait log). Task 1 Step 1 reads them on the base, and Task 2's real-writer fixture calls `writeTimingFile`. Enumeration grep run at plan time: `git ls-files | grep -c "test-cost"` printed 0, and `plugin/bin/lib/test-cost/` and `tests/bin-lib/test-cost/` do not exist in the checkout.
- **Return-shape widening:** no existing function's return shape grows; the only new shapes are new files. Nothing to grep.
- **Dependency-caller enumeration:** nothing existing gains a dependency; `listPipelineRunDirs` and `mainCheckoutRoot` are called, not changed.
- **Behavioral claims** carried from the spec are tied to a mechanism or marked unverified: the "ended while waiting" and "whole-suite answer" mappings (unverified until Task 1 Step 1), the 100-run window rule (Task 1 AC1 tests), nearest-rank (AC7 tests).
- **Byte-pin:** no `plugin/skills/**/*.md` file is touched. **Consumer portability:** no branch, remote or slug literal; the CLI test runs from a temp repo with a non-default name.
- **Verify-then-maybe-change:** Gotchas sentences: "Follow the CLI wrapper contract" (Task 2 Step 3, the contract file is quoted above); "Read only each run's top-level `timing.json`" (Task 1's nested-folder test); "the wait figures are `null`, not zero" (Task 1's wait tests); "`tools/` ... cannot import them" (Global Constraints); "deliverable-name check" (the grep above, 0 hits).
- **AC clause ids:** AC1 to AC9 above are cited by id in the test names; `AC8` also covers the malformed `--rule-from` the red-team asked for. The zero-run entry, the window-count rule and the `--to` cap are settled decisions beyond the ACs and carry tests named without an AC id.
- **Review markers:** Task 1 (window and eligibility decided on computed state) is `Review risk: high`, `Role: integration`; Task 2 is `Role: integration`.

## Spec coverage

| Clause | Test |
|---|---|
| AC1.1 | `AC1.1: window ends on the day the count reaches 100` (Task 1) |
| AC2.1 | `AC2.1: 30 runs and none after → window runs to today, complete false` (Task 1) |
| AC3.1 | `AC3.1: a run present live and archived is counted once` (Task 1) |
| AC4.1 | `AC4.1` and `AC4.2` (Task 1) |
| AC5.1 | `AC5.1: --rule-from 6.200.0 leaves out ...` (Task 1) |
| AC5.2 | `AC5.2: ["6.200.1"] is counted` (Task 1) |
| AC6.1 | `AC6.1: share is refused+bypass lines over all lines in the window`, null case included (Task 1) |
| AC7.1 | `AC7.1` 5-value and 100-value fixtures plus an even-count case (Task 1) |
| AC8.1 | `AC8.1: a malformed --from exits 2 and prints the usage` (Task 2) |
| AC8.2 | `AC8.2: --help exits 0 ...` (Task 2) |
| AC9.1 | `AC9.1: from a linked worktree ...` (Task 2) |
| Beyond the ACs: `totals.testRuns: 0` enters the statistics as 0 | `a timing.json with totals.testRuns 0 enters the median as 0` (Task 1) |
| Beyond the ACs: the window's 100 counts every run with a `timing.json` | `the window's count of 100 counts runs with a timing.json even when totals.testRuns is absent` (Task 1) |
| Beyond the ACs: `--to` caps the window | the four `--to` tests (Task 1 Step 6) and the `--to` usage-error and pass-through tests (Task 2 Step 1) |
