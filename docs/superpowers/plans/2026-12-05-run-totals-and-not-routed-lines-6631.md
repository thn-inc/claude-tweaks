# Run totals and not-routed lines Implementation Plan (#6631)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A closed pipeline run's `timing.json` carries five test-cost totals summed from the cost log, and the run's closing lines and one session a day say when test calls went around the test path.

**Architecture:** `plugin/bin/lib/test-cost/totals.js` sums the log for one worktree and time window and is called from `at-close.js` (not from `derivePhaseTiming`, see Corrected facts). `plugin/bin/lib/test-cost/notice.js` owns the day's `notice-<UTC day>.json`. `phase-timing.js --check-budgets` and `session-start.js` each read it and print one line.

**Tech Stack:** Node 18+ CommonJS, `node --test`.

**Spec:** the record #6631 body (`specify-plan-body-6631.md`); design `docs/superpowers/specs/2026-12-05-local-machine-cost-in-every-repository/design.md`, sections "The cost log", "The report, the totals and the budget", "The notices".

## Corrected facts (probed against aeab601; the spec's Technical Approach is superseded where they differ)

- **Totals go in `at-close.js`, not `derivePhaseTiming`.** `tests/bin-lib/timing/golden.test.js` AC6.1 and AC8.1 compare the CLI's whole `timing.json` byte-for-byte with `tests/fixtures/timing/record-1535-golden-timing.json` and `subagents-golden-timing.json`; both run `derivePhaseTiming` over a bare temp run dir. Five keys added there turn both red. `phase-timing.js` keeps writing `timing.json` without them; every close fills them.
- **The kept path writes today.** `prepare()` returns `kept` when `timing.json` already holds token totals, and `tests/bin-lib/timing/at-close.test.js` "AC3.1" pins that file byte-identical. This record's AC6 contradicts that test, so it changes: the existing keys, key order and `budget` stay byte-equal and the five keys are appended only when absent.
- **`plugin/bin/lib/test-cost/` does not exist yet.** #6627 (blocker) creates `log.js` and `verify.js` writers. Its reader signature, its day-directory resolver and the field that marks a `verify` line as a `checks.tests` check are read from the merged code in Task 1, not guessed here.
- `runWindow(runDir, events, runState)` returns `{ start, end }` in epoch ms (`-Infinity`/`Infinity` for a side nothing bounds), inclusive, or `null` when nothing bounds the run.

## Global Constraints

- Five keys, exactly: `testRuns`, `testCoreSeconds`, `testProcessStarts`, `unroutedTestCalls`, `testBuilds`. No log or no repository: `0`, `0`, `null`, `0`, `[]`.
- Counted lines: `run` lines of `test-run` and `whole-suite`, and `verify` lines for checks under `checks.tests`; `worktree` equal to the run's (by `canonicalRealpath`), `at` between the run's start and close, inclusive.
- `derivePhases`' totals keep exactly `minutes, verifyRuns, verifyMinutes, verifyModes`.
- Day file `notice-<UTC day>.json` beside the cost log, created exclusively, shape `{ "v": 1, "at": "...", "notRouted": { "count": N, "spellings": [...] } }`; an object so the over-thresholds part adds a field.
- Never break a session or a close: session start uses a `try { } catch { /* best-effort */ }` block; the close path never throws (`at-close.js` header: "Nothing here throws").
- Governing skill rules, quoted from `.claude/skills/hook-event-in-process-tests/SKILL.md`: "**Call the event through `runHookCli`, never `runCli` or `spawnCli`.**" and "**Inventory the live reads by running the tests, not by grepping.**" and "**Keep both guards green by fixing, never by widening.** `tests/hooks-event-env-conformance.test.js` scans each module in `EVENT_MODULES` for `process.env` and `process.cwd()` (Scan A) and for a `repoInfo(`, `runGit(`, `writeRunState(`, `resolveIntegrationBranch(` or `preferRemoteTrackingRef(` call that does not name `env` in its own parentheses (Scan B), with a floor per call name per module". Applies to Task 5. `timing-procedure-read-counting` (transcript read counting), `windows-checkout-test-parity`, `bin-source-scan-conformance` and `gh-api-module-pattern`: no transcript counting or `gh` is touched; the new `plugin/bin` code uses no bare `fs.existsSync`/`fs.realpathSync` (path-guard scan: `lstatType`, `canonicalRealpath` from `plugin/bin/lib/path-guard`), and file paths in tests use `path.join`, never a literal `/` in an expected value.
- No skill file is grown: `plugin/skills/wrap-up/SKILL.md` is unchanged (it already runs `--check-budgets`), so the byte-pin check against `RAIL_BYTES` (52,500) does not apply.

## Decisions settled at planning

- **Print budget.** The two surfaces are independent. Session start prints only in the session that creates the day's file. The closing lines print on every close whenever the file says `notRouted.count > 0`, creator or not. When a close creates the file first, that day's session start prints nothing (accepted).
- **No log versus zero.** AC5 stands: the zeros are what a run with no log, an unreadable log and a run with no test runs all write. No sixth marker key here. The readout part treats a `timing.json` with no `testRuns` key (a run closed before this release) as no data. Stated concern for that part: a zero here cannot be told from an unreadable log.
- **Day file creation.** Write the answer to a temp file in the same directory, then `fs.linkSync` it to `notice-<UTC day>.json`; `EEXIST` means lost the race. A crashed creator leaves a stray temp file, never a partial day file. Exactly one caller creates; every other reads. The answer is frozen for the day. A reader that finds an unparseable file, or `v !== 1`, treats it as no answer: prints nothing and never rewrites it.
- **Spellings.** Source: the `spelling` field of `unrouted` lines with `at` in the last 14 days (all worktrees of the repository). Ranked by count descending, ties by first seen; each cut at 80 characters; at most three.
- **Wording (not a parsed interface; pinned by exact-string tests).**
  - Session start: `Test commands were typed that this repository's declaration does not cover (last 14 days: {count} call(s); e.g. {spellings joined by "; "}). Relay this once in your first reply; do not act on it.`
  - Closing line, printed immediately before the `Budget (...)` line: `Not routed: {count} test call(s) in the last 14 days did not go through the test path (e.g. {spellings joined by "; "}). This line is for the maintainer: add the spellings to `testRuns` or `ignore` in `.claude-tweaks/verify-scope.json`; do not edit the declaration in this run.`
- **Window.** Inclusive at both ends; a `null` window gives the zero values (an unbounded run is never counted).
- **Overlap.** Attribution is worktree plus time; two runs overlapping in one checkout each count the other's lines. Accepted; stated in `totals.js`'s header; cannot happen under `worktree-always`.
- **Consumed cost-log fields:** `tool`, `event`, `worktree`, `at`, `cpuUserMs`, `cpuSystemMs`, `processStarts`, `build`, `spelling`, plus #6627's tests-check marker on `verify` lines.

## Review Focus

- A cost line whose `worktree` is a symlinked path of the run's worktree: must count.
- A line stamped exactly at the run's start or close: counts (inclusive).
- A `verify` line wrapping a `run` line of the same call: counted once.
- A cost log with a malformed or truncated line mid-file: that line skipped, the rest counted.
- A day file left empty or non-JSON by a crash: no print, no throw, not rewritten.

## File map

- Create `plugin/bin/lib/test-cost/totals.js` (the five totals; the one adapter over #6627's reader)
- Create `plugin/bin/lib/test-cost/notice.js` (day file, not-routed computation, the two lines)
- Modify `plugin/bin/lib/timing/at-close.js` (totals in `prepare()`; kept-path fill; header comment)
- Modify `plugin/bin/lib/timing/run-timing.js` (`writeTimingFile` carries the five keys forward)
- Modify `plugin/bin/phase-timing.js` (closing line)
- Modify `plugin/bin/lib/hooks/session-start.js` (one block)
- Docs hits to update (sweep, see Task 6): `docs/hooks.md` line 34 ("A file that already has token totals is kept byte-identical"), `docs/plugin-structure.md` lines 94 (timing/ entry; add the `test-cost/` entry beside it) and 298 (`timing-at-close.js` "kept byte-identical").
- Read only: `tests/bin-lib/timing/golden.test.js`, `plugin/bin/lib/run-state-worktree.js`, `plugin/bin/lib/hooks/session-residue.js`.

---

### Task 1: The totals module

**Files:**
- Create: `plugin/bin/lib/test-cost/totals.js`
- Test: `tests/bin-lib/test-cost/totals.test.js`
- Waived `plugin/bin/lib/run-state-worktree.js`: read only; Task 2 calls `priorWorktree`.

**Interfaces:**
- Consumes: #6627's `plugin/bin/lib/test-cost/log.js` reader and day-directory resolver; `canonicalRealpath` from `plugin/bin/lib/path-guard`.
- Produces: `TOTAL_KEYS` (the five names, in order); `zeroTotals(): Totals`; `readCostLines(worktree: string, { fromMs: number, toMs: number }): object[] | null` (the only function that touches `log.js`; `null` when no log or not a repository); `deriveTestTotals({ worktree, window, readLines = readCostLines }): Totals`; `addTestTotals(timing, { runState, events, runDir }): void` (sets the five keys on `timing.totals`, calls `priorWorktree(runState)` and `runWindow(runDir, events, runState)`, never throws; any failure leaves `zeroTotals()`). `derivePhaseTiming` returns `{ ok, timing, out, events, runState }` with no `runDir`, so every caller passes `{ ...base, runDir }`; a missing `runDir` is a caller bug the tests catch, never something `addTestTotals` papers over. `Totals` = `{ testRuns: number, testCoreSeconds: number, testProcessStarts: number|null, unroutedTestCalls: number, testBuilds: string[] }`.

- [ ] **Step 1: Read the merged #6627 code** (`log.js`, `verify.js`, their tests) and write the exact reader signature, the day-directory resolver name, and the `verify` line's tests-check marker field into `totals.js`'s header comment, with the overlap statement from Decisions. If #6627 is not merged, stop: this task is blocked.
- [ ] **Step 2: Write failing tests**, each named by clause id, using lines written by #6627's real writer into a temp git repo (Real-writer fixture check; no hand-typed JSON lines except the malformed-line case):
  - `AC1.1: three test-run, one whole-suite and one tests-check verify line give testRuns 5 and testCoreSeconds equal to the sum of cpuUserMs+cpuSystemMs over the five, in seconds`
  - `AC2.1: another worktree's lines, a line before the start and a line after the close are not counted; a line exactly at start and exactly at close is` (also a symlinked alias of the worktree counts)
  - `AC3.1: testProcessStarts sums the numeric lines and is null when every counted line carries null`
  - `AC4.1: unroutedTestCalls counts the window's unrouted lines for the worktree; testBuilds lists each distinct build once`
  - `addTestTotals resolves the window from runDir: a run dir whose events bound a window holding two counted lines gives testRuns 2, not 0, when called as addTestTotals(timing, { ...derived, runDir })` (goes red if runDir is dropped: the window then resolves to zeros)
  - `AC5.1: no cost log, no repository, null window and a throwing reader each give 0, 0, null, 0, [] and do not throw`
  - `a verify line wrapping a counted run line is counted once` and `a malformed line is skipped and the rest counted`
  - `field-pin: totals.js reads only the cost-log fields listed in its header` (if #6627 exports a schema constant, assert the reads are a subset of it; else assert against the literal list in Decisions).
- [ ] **Step 3: Run** `node --test tests/bin-lib/test-cost/totals.test.js`. Expected: FAIL (module not found).
- [ ] **Step 4: Implement** the signatures above. `deriveTestTotals` filters by `canonicalRealpath(line.worktree) === canonicalRealpath(worktree)` (fall back to `path.resolve` when `canonicalRealpath` returns null) and `fromMs <= Date.parse(line.at) <= toMs`; core seconds = (user + system ms) / 1000, rounded to one decimal at the end only; dedupe a `verify` line against a counted `run` line by the marker/field #6627 provides (Step 1).
- [ ] **Step 5: Run the file again.** Expected: PASS.
- [ ] **Step 6: Revert check.** Remove the worktree filter, rerun: AC2.1 goes red; restore. Remove the dedupe: the wrapping-verify test goes red; restore.
- [ ] **Step 7: Commit** `Add test-cost totals module — sums the cost log per run window (#6631)`.

### Task 2: Wire the totals into the close, kept path included

**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/timing/at-close.js` (`prepare()` after `derivePhaseTiming`; both kept branches in `writeTimingAtClose` and `writePhaseTimingSync`; the header paragraph "A timing.json that already has token totals is kept byte-identical")
- Modify: `tests/bin-lib/timing/at-close.test.js` ("AC3.1" test)
- Modify: `plugin/bin/lib/timing/run-timing.js` (`writeTimingFile` only, to carry the five keys forward; the spec's "add the totals in `derivePhaseTiming`" is superseded, see Corrected facts, and `derivePhaseTiming` stays byte-for-byte as is)
- Modify: `tests/bin-lib/timing/run-timing.test.js` (two `writeTimingFile` tests added; the existing tests pin `derivePhaseTiming`'s output and stay green unchanged)
- Waived `tests/bin-lib/timing/golden.test.js`: read only, must stay green unchanged; Task 2 Step 6 runs it. Names `derivePhases`' four keys.

**Interfaces:**
- Consumes: Task 1's `addTestTotals`.
- Produces: `writeTimingFile(runDir, timing)` carries `testRuns`, `testCoreSeconds`, `testProcessStarts`, `unroutedTestCalls` and `testBuilds` forward from the file's existing `totals` when it holds them and the new `timing.totals` does not, as it already carries `budget`. Reason: `phase-timing.js --run <dir> --check-budgets` rewrites `timing.json` after the close, and without the carry-forward that rewrite drops the five keys for good. A `timing.json` that never held them is written byte for byte as today.
- Produces: `fillKeptTestTotals(dir: string): void` in `at-close.js`: under `underTimingLock`, re-reads `timing.json`, and when `totals.testRuns` is absent adds the five keys via `addTestTotals(fresh.timing, { ...fresh, runDir: dir })` over a fresh `fresh = derivePhaseTiming(dir)` and writes with `writeTimingFile`; present keys are never recomputed (idempotent); never throws; a spec-N child is skipped by the existing `isSpecChildDir` gate.

- [ ] **Step 1: Write failing tests** in `at-close.test.js` using the real `closeRunState`/run-dir helpers the neighbouring tests use and cost lines from #6627's writer (the closed run's `worktree` is null, so `worktreeAtClose` is what matches):
  - `AC1.1: a closed run's timing.json totals carry the five keys summed from the log` (through `writeTimingAtClose` with `tokens: false` and with tokens)
  - `AC5.1: no cost log closes with 0, 0, null, 0, [] and no SKIP`
  - `AC6.1: a timing.json already holding token totals ends with the five keys, its other keys and budget byte-equal` (replaces the byte-identity assertion of "AC3.1": compare the file with the five keys removed, and assert a second close leaves the file byte-identical)
  - `AC7.1: derivePhases keeps exactly its four totals keys` (cite the existing golden characterization test; no new test, `Waived AC7.1: golden.test.js's characterization test already pins it and is run in Step 6`)
  - `a spec-N child gets no totals` and `a lines-after-close entry is not counted`
  - `AC1.2: the close's window resolves: a close over a log holding counted lines writes testRuns above 0, never zeros from an unresolved window` (once through `writeTimingAtClose`, once through the kept path so `fillKeptTestTotals` is covered; each goes red if its call drops `runDir`)
  - in `run-timing.test.js`: `a rewrite after the close keeps the five keys` (close a run, rewrite with a fresh derivation lacking the keys, assert the five survive) and `a timing.json that never held the five keys is rewritten without them` (byte-equal to today's output).
- [ ] **Step 2: Run** `node --test tests/bin-lib/timing/at-close.test.js`. Expected: the new tests FAIL.
- [ ] **Step 3: Implement.** In `prepare()` call `addTestTotals(base.timing, { ...base, runDir })` before returning `{ base }` (so the sync writer, the token writer and the catch-path fallback all carry the keys); call `fillKeptTestTotals(dir)` in both `kept` branches next to the existing manifest fill; add the five-key carry-forward to `writeTimingFile` beside the `budget` one. Update the header comment to say a kept file gains the five keys only when absent.
- [ ] **Step 4: Run** the file again. Expected: PASS.
- [ ] **Step 5: Public-contract proof.** The line below is the plan's proof for the kept risk flag.

Proof(public-contract): tests "AC1.1", "AC5.1" and "AC6.1" in tests/bin-lib/timing/at-close.test.js assert timing.json totals holds exactly testRuns, testCoreSeconds, testProcessStarts, unroutedTestCalls, testBuilds on a written close, a no-log close and a kept close, with existing keys and key order untouched, and golden.test.js stays green unchanged.

- [ ] **Step 6: Run** `node --test tests/bin-lib/timing/` (golden, run-timing, at-close, cli, at-close-cli). Expected: all PASS, goldens unchanged (a file that never held the keys is written byte for byte as today; recheck both goldens). Return-shape sweep (`git grep -l -E 'deepEqual\(.*totals|totals\)?, \{|Object\.keys\(.*totals' -- tests`, probed against aeab601) also hit `tests/bin-lib/reconcile/archive-merged.test.js`, `tests/pipeline-cost-report/reviews.test.js`, `tests/review-replay/extract.test.js` and `tests/review-replay/reviews-extract.test.js`: run each alone here; none is edited unless it goes red on the five appended keys.
- [ ] **Step 7: Revert check.** Drop the `fillKeptTestTotals` calls: AC6.1 red; restore. Pass `base` without `runDir` in each of the two calls: AC1.2 red; restore. Drop the carry-forward: the rewrite-after-close test red; restore.
- [ ] **Step 8: Commit** `Write test-cost totals at every close — kept path fills the five keys (#6631)`.

### Task 3: The notice module

**Review risk:** high

**Files:**
- Create: `plugin/bin/lib/test-cost/notice.js`
- Test: `tests/bin-lib/test-cost/notice.test.js`

**Interfaces:**
- Consumes: Task 1's `readCostLines` pattern (a `readLines(worktree, { fromMs, toMs })` seam) and #6627's day-directory resolver.
- Produces: `computeNotRouted(lines: object[], nowMs: number): { count: number, spellings: string[] }`; `ensureDayNotice({ worktree, now = new Date(), readLines, readDeclaration }): { created: boolean, answer: { v: 1, at: string, notRouted: { count, spellings } } | null }` (creates exclusively via temp file plus `fs.linkSync`; reads when it exists; `answer` is `null` for an unreadable, unparseable or `v !== 1` file or any failure; never throws); `sessionStartLine(answer): string | null` and `closingLine(answer): string | null` (`null` when `count` is 0 or the answer is `null`; wording exactly as in Decisions). `readDeclaration(worktree): { testRuns: false | undefined, ignore: string[] } | null` is a seam over the checkout's `.claude-tweaks/verify-scope.json` (top-level `testRuns`, and the `ignore` list of leading words; the reader #6626 ships if it exposes one, else a small JSON read through `path-guard` here), `null` when unreadable. `ensureDayNotice` applies it before counting and ranking: `testRuns: false` gives `notRouted.count` 0 and no spellings; a spelling whose leading words match an `ignore` entry is dropped; `null` changes nothing (the log alone decides).

- [ ] **Step 1: Write failing tests:**
  - `AC8.1: two ensureDayNotice calls started together leave one notice file` (run N=8 concurrent children via `child_process.fork` of a scratch script under `os.tmpdir()`, or `Promise.all` over processes; in-process calls cannot race `linkSync` meaningfully)
  - `AC8.2: exactly one of them reports created: true`
  - `AC9.1: with unrouted lines in the last 14 days the creator's answer has the count and at most three spellings, ranked by count then first seen, each cut at 80 characters`
  - `AC9.2: a second call the same day returns created: false with the same answer, and a line older than 14 days is not counted`
  - `a zero-byte day file and a v:2 file give answer null, are not rewritten`; `a creator that dies after the temp write leaves no notice file`
  - `AC9.3: a declaration with testRuns false gives count 0 and no not-routed line although the log holds unrouted lines`
  - `AC9.4: spellings matching an ignore entry are dropped before counting and ranking, so the count and the top three exclude them`
  - `AC9.5: an unreadable declaration changes nothing: the log alone decides` (goes red if a null declaration is treated as a decline)
  - `sessionStartLine and closingLine equal the literal strings in the plan` (exact-string assertions with count 4 and spellings ["npx vitest run", "pytest -x"]; `null` for count 0).
- [ ] **Step 2: Run** `node --test tests/bin-lib/test-cost/notice.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement** the signatures. UTC day from `now.toISOString().slice(0, 10)`. Use `lstatType` from path-guard for existence checks.
- [ ] **Step 4: Run** the file. Expected: PASS.
- [ ] **Step 5: Revert check.** Replace `linkSync` with a plain `writeFileSync`: AC8.2 or the crash test goes red; restore. Remove the 14-day filter: AC9.2 red; restore. Drop the `testRuns: false` check: AC9.3 red; drop the `ignore` filter: AC9.4 red; treat a null declaration as a decline: AC9.5 red; restore each.
- [ ] **Step 6: Commit** `Add the day's not-routed notice file (#6631)`.

### Task 4: The closing line

**Files:**
- Modify: `plugin/bin/phase-timing.js` (the `--check-budgets` branch near line 309 and the final `if (budgetLine && !o.json)` output)
- Test: `tests/bin-lib/timing/cli.test.js` (add cases; it already drives this CLI with `runCli`)

**Interfaces:**
- Consumes: Task 3's `ensureDayNotice`, `closingLine`; `priorWorktree(base.runState)` for the worktree, else `cwd()`.
- Produces: under `--check-budgets` and not `--json`, `stdout(closingLine + '\n')` immediately before the `Budget (...)` line, on every close whenever the day's file says so (creator or not); any failure prints nothing.

- [ ] **Step 1: Write failing tests:** `AC10.1: --check-budgets prints the same not-routed line the day's file holds, before the Budget line, and nothing when the file says count 0` and `a close that creates the day file still prints, and --json prints no line`; also `without --check-budgets nothing about it is printed` (keeps the goldens' command shape untouched).
- [ ] **Step 2: Run** `node --test tests/bin-lib/timing/cli.test.js`. Expected: the new cases FAIL.
- [ ] **Step 3: Implement** in the `if (o.checkBudgets)` block inside a `try/catch` that swallows; keep `budgetLine` last.
- [ ] **Step 4: Run** `node --test tests/bin-lib/timing/`. Expected: PASS, goldens green.
- [ ] **Step 5: Commit** `Print the not-routed line in a run's closing lines (#6631)`.

### Task 5: The session-start line

**Files:**
- Modify: `plugin/bin/lib/hooks/session-start.js` (one new `try { } catch { /* best-effort */ }` block after the residue blocks near line 265; pass `env`/`ctx.cwd`, no `process.env` read; the part built second keeps both calls if #6632's block already landed)
- Test: `tests/hooks-session-start-not-routed.test.js` (new), via `runHookCli` and `hookEnv` from `tests/helpers/hook-event.js`
- Waived `plugin/bin/lib/hooks/session-residue.js`: read only; its `MAX_REPORTED = 3` cap is not reused, the spelling cap here is Task 3's.

**Interfaces:**
- Consumes: Task 3's `ensureDayNotice`, `sessionStartLine`.
- Produces: pushes `sessionStartLine(answer)` onto `parts` only when `created === true`.

- [ ] **Step 1: Write failing tests:** `AC9.1: the session that creates the day's file prints the not-routed line with at most three spellings`; `AC9.2: a second session start the same day prints nothing about it`; `a throwing notice call leaves the other session-start output intact`. A repo fixture with unrouted lines written by #6627's writer; `deps: { spawn: fakeSpawn }`.
- [ ] **Step 2: Run** `node --test tests/hooks-session-start-not-routed.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement** the block.
- [ ] **Step 4: Run** the new file, then `node --test tests/hooks-event-env-conformance.test.js tests/hooks-event-process-ceiling.test.js`. Expected: PASS. Run the new test once under `npx -y node@20 --test` as well (CI runs Node 20).
- [ ] **Step 5: Revert check.** Print unconditionally (drop the `created` gate): AC9.2 red; restore.
- [ ] **Step 6: Commit** `Print the once-a-day not-routed line at session start (#6631)`.

### Task 6: Real-input probe, docs sweep and full check

**Files:**
- Modify: `docs/hooks.md` (line 34), `docs/plugin-structure.md` (lines 94, 298; add the `plugin/bin/lib/test-cost/` totals.js and notice.js entry)

- [ ] **Step 1: Real-input probe.** With a cost log written by #6627's real writer (a few `ct-test-run` calls, one typed unrouted call), close a scratch pipeline run and run `phase-timing.js --run <dir> --check-budgets`. Read the five keys from `timing.json` after the `--check-budgets` rewrite, not from the CLI's printout alone: they must still be there. Record in the PR the printed totals and line, and an independent count: `jq -s '[.[] | select(.event=="run")] | length' <log>` and `jq -s '[.[]|select(.event=="unrouted")]|length' <log>` reconciled with `testRuns`/`unroutedTestCalls`.
- [ ] **Step 2: Docs sweep.** `git grep -n -i -e 'byte-identical' -e 'kept byte' -e 'totals.guard' -- docs plugin` ; update each hit that describes the kept path to say it gains the five keys only when absent, and classify the rest as no-change. Three forms for the new directory: the path `test-cost/`, `testRuns`, and "five totals".
- [ ] **Step 3: Full check.** `npm test -- --full > scratch-file 2>&1`; read the file's summary, not a pasted count. Expected: no failures (re-run any failing file alone before judging).
- [ ] **Step 4: Commit** `Document the test-cost totals and the kept-path fill (#6631)`.

## Spec coverage

AC1.1 Task 1, 2; AC2.1 Task 1; AC3.1 Task 1; AC4.1 Task 1; AC5.1 Task 1, 2; AC6.1 Task 2; AC7.1 waived (Task 2); AC8.1, AC8.2 Task 3; AC9.1 Task 3, 5; AC9.2 Task 3, 5; AC9.3, AC9.4, AC9.5 Task 3; AC1.2 Task 2; AC10.1 Task 4. Deliverables: totals module Task 1; timing.json keys Task 2; notice module Task 3; closing lines Task 4; session start Task 5.
