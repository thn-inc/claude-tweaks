# Run totals and not-routed lines Implementation Plan (#6631)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A closed pipeline run's `timing.json` carries five test-cost totals summed from the cost log, and the run's closing lines and one session a day say when test calls went around the test path.

**Architecture:** `plugin/bin/lib/test-cost/totals.js` sums the cost log for one worktree and time window and is called from `at-close.js`'s `prepare()` and its kept path (not from `derivePhaseTiming`, see Corrected facts). `plugin/bin/lib/test-cost/notice.js` owns the day's notice file beside the cost log. `phase-timing.js --check-budgets` and `session-start.js` each call it and print one line.

**Tech Stack:** Node 18+ CommonJS, `node --test`.

**Spec:** `.claude-tweaks/pipelines/2026-12-05T221025-record-6631/work/6631-spec.md` (record #6631); design `docs/superpowers/specs/2026-12-05-local-machine-cost-in-every-repository/design.md`, paragraphs "The cost log", "The report, the totals and the budget", "The notices". Derived from the plan reviewed at specify (`refs/claude-tweaks/plans/6631` 57eb19e), re-verified against 9a06209.

## Corrected facts (probed against 9a06209; these supersede the spec's Technical Approach where they differ)

- **Totals go in `at-close.js`, not `derivePhaseTiming`.** `tests/bin-lib/timing/golden.test.js` compares whole `timing.json` output byte-for-byte with `tests/fixtures/timing/*-golden-timing.json` through `derivePhaseTiming`; five keys added there turn it red. `deriveTiming` mutates `base.timing` in place, so keys added to `base.timing.totals` in `prepare()` reach the token pass's written file too.
- **The kept path writes today.** `prepare()` returns `kept` when `timing.json` already has token totals, and `tests/bin-lib/timing/at-close.test.js` "AC3.1" (line 110) pins that file byte-identical. Spec AC6 contradicts it, so that test changes: existing keys, key order and `budget` stay byte-equal and the five keys are appended only when absent.
- **#6627 is merged.** The reader is `readLines(commonDir, { from: 'YYYY-MM-DD', to: 'YYYY-MM-DD' })` in `plugin/bin/lib/test-cost/log.js` (throws `TypeError` on a malformed day; skips unparseable and `v !== 1` lines; `[]` for a null commonDir or missing dir). The real writer is `appendRunLine(commonDir, entry, { worktree, now })`. `commonDir` is `<git-common-dir>`; the log lives at `<commonDir>/claude-tweaks-test-costs/<UTC day>.jsonl`.
- **No tests-check marker on `verify` lines.** A verify line is `{ tool: 'verify', event: 'run', check: <check name>, ... }`. A line is a `checks.tests` check when its `check` is in the declaration's `suites` (`readDeclaration(resolveScopePath(DECLARATION_PATH, root, root)).decl.suites` from `plugin/bin/lib/verify/declaration.js`; `['tests']` for a string-form `checks.tests`). When the declaration is unreadable, `suites` defaults to `['tests']`.
- **No double count to dedupe.** `verify.js`'s `routeGateChecks` runs a declared test command inside the gate's own slot and writes one `verify` line, never a `test-run` line; the stored plan's dedupe step is dropped.
- **Notice file name stays the spec's `notice-<UTC day>.json`; retention is widened to prune it.** #6627's retention (`log.js` `DAY_RE`, `plugin/skills/test/test-cost.md` "Retention") deletes only `<YYYY-MM-DD>.jsonl` and `<YYYY-MM-DD>.notice` after 30 days, so Task 3 widens `DAY_RE` (additively) to also match `notice-<YYYY-MM-DD>.json` and its crash-left temp files `notice-<YYYY-MM-DD>.json.tmp-*`, and updates the "Retention" sentence (settled at plan review).
- **`ignore` is `testRuns.ignore`, not top-level.** `readTestRuns(root, { fs })` (`plugin/bin/lib/test-runs/declared.js`) returns `{ status: 'declared'|'declined'|'absent'|'no-declaration'|'invalid', ignore? }`.
- **No `unrouted` line is written yet** (the hook-routing part is unbuilt). Tests write them with the real `appendRunLine` using the design's fields: `{ tool: 'hook', event: 'unrouted', reason, spelling }`.
- **Spawn-free common dir.** `mainCheckoutRoot(p)` (`plugin/bin/lib/hooks/worktree-detect.js`) walks `.git` with fs only. `commonDir = path.join(mainCheckoutRoot(p), '.git')` when that is a directory, else `null`. Session start must not spawn git (process ceiling test), and a closed run's worktree may be reaped, so every caller resolves the common dir from the main checkout: totals from the run dir, phase-timing from the run dir, session start from `ctx.cwd`. The notice's `testRuns` declaration is the main checkout root's (the notice is per repository). The totals' suites come from the run's worktree declaration (`priorWorktree(runState)`), falling back to the main checkout root's when that worktree is gone or its declaration unreadable (settled at plan review).
- `runWindow(runDir, events, runState)` returns `{ start, end }` in epoch ms (`-Infinity`/`Infinity` for an unbounded side), or `null`.

## Global Constraints

- Five keys, exactly, in this order: `testRuns`, `testCoreSeconds`, `testProcessStarts`, `unroutedTestCalls`, `testBuilds`. No log, no repository, null window, or any failure: `0`, `0`, `null`, `0`, `[]`.
- Counted lines: `event: 'run'` with `tool` `test-run` or `whole-suite`, and `tool: 'verify'`, `event: 'run'` with `check` in the declaration's suites; `worktree` equal to the run's (`canonicalRealpath` both sides, `path.resolve` fallback); `Date.parse(at)` in `[start, end]` inclusive.
- `derivePhases`' totals keep exactly `minutes, verifyRuns, verifyMinutes, verifyModes`.
- Notice file `<commonDir>/claude-tweaks-test-costs/notice-<UTC day>.json`, created exclusively, content `{ "v": 1, "at": "<ISO>", "notRouted": { "count": N, "spellings": [...] } }`.
- Never break a session or a close: session start uses `try { } catch { /* best-effort */ }`; nothing in the close path throws.
- New `plugin/bin` code uses `lstatType`/`canonicalRealpath` from `plugin/bin/lib/path-guard`, no bare `fs.existsSync`/`fs.realpathSync`; test expected paths use `path.join`.
- Governing project skills: `hook-event-in-process-tests` for Task 5 ("Call the event through `runHookCli`"; keep `tests/hooks-event-env-conformance.test.js` and `tests/hooks-event-process-ceiling.test.js` green by fixing, never widening); `bin-source-scan-conformance` path-guard scan.
- No skill file grows: `plugin/skills/wrap-up/SKILL.md` already runs `--check-budgets`.

## Decisions settled at planning

- **Print budget.** Independent surfaces. Session start prints only in the session that creates the day's file. The closing lines print on every close whenever the file says `notRouted.count > 0`, creator or not. A close that creates the file first leaves that day's session start silent (accepted).
- **No log versus zero.** AC5 stands; no sixth key. A readout treats a `timing.json` with no `testRuns` key as no data.
- **Day file creation.** Write the answer to `notice-<day>.json.tmp-<pid>-<random>` in the same directory, `fs.linkSync` it to `notice-<day>.json`, unlink the temp either way (a crash-left temp is pruned by retention after 30 days). `EEXIST` = lost the race → read. Frozen for the day. An unparseable file or `v !== 1` → answer `null`, print nothing, never rewrite.
- **Spellings.** `spelling` field of `event: 'unrouted'` lines with `at` in the last 14 days (`from` = UTC day of now − 14 days, `to` = today; then `Date.parse(at) >= now − 14·86400000`), all worktrees of the repository. Declaration applied first: `status: 'declined'` → count 0, no spellings; `declared` → drop lines whose spelling's leading words (`splitWords`) start with any `ignore` entry's words; any other status → the log alone decides. Rank by count descending, ties by first seen; each cut to 80 characters; at most three. `count` = number of remaining lines.
- **Wording (not a parsed interface; pinned by exact-string tests).**
  - Session start: `` claude-tweaks: test commands were typed that this repository's declaration does not cover (last 14 days: {count} call(s); e.g. {spellings joined by "; "}). Relay this once in your first reply; do not act on it. ``
  - Closing line, printed immediately before the `Budget (...)` line (and printed even when no budget line follows): `` Not routed: {count} test call(s) in the last 14 days did not go through the test path (e.g. {spellings joined by "; "}). This line is for the maintainer: add the spellings to `testRuns` or `ignore` in `.claude-tweaks/verify-scope.json`; do not edit the declaration in this run. ``
- **Window.** Inclusive at both ends; a `null` window → zero values.
- **Declarations (settled at plan review).** The notice reads the main checkout root's `testRuns` (per repository); the totals read the run's worktree `checks.tests` suites, falling back to the main checkout's.
- **Overlap.** Attribution is worktree plus time; two runs overlapping in one checkout each count the other's lines. Stated in `totals.js`'s header; cannot happen under `worktree-always`.
- **Consumed cost-log fields:** `v`, `at`, `tool`, `event`, `worktree`, `check`, `cpuUserMs`, `cpuSystemMs`, `processStarts`, `build`, `spelling`.

## Review Focus

- A cost line whose `worktree` is a symlinked alias of the run's worktree: counts (Task 1 AC2.1).
- A line stamped exactly at the run's start or close: counts (Task 1 AC2.1).
- A verify line for `types`/`lint`: not counted (Task 1).
- A truncated line mid-file: skipped, rest counted (Task 1).
- A day file left empty or non-JSON by a crash: no print, no throw, not rewritten (Task 3).

## File map

- Create `plugin/bin/lib/test-cost/totals.js`, `plugin/bin/lib/test-cost/notice.js`
- Modify `plugin/bin/lib/timing/at-close.js`, `plugin/bin/lib/timing/run-timing.js` (`writeTimingFile` only), `plugin/bin/phase-timing.js`, `plugin/bin/lib/hooks/session-start.js`
- Tests: `tests/bin-lib/test-cost/totals.test.js` (new), `tests/bin-lib/test-cost/notice.test.js` (new), `tests/bin-lib/timing/at-close.test.js`, `tests/bin-lib/timing/run-timing.test.js`, `tests/bin-lib/timing/cli.test.js`, `tests/hooks-session-start-not-routed.test.js` (new)
- Docs: `docs/hooks.md`, `docs/plugin-structure.md`, `plugin/skills/test/test-cost.md` (one sentence naming the notice file's content and the totals)

---

### Task 1: The totals module

**Review risk:** high

**Files:**
- Create: `plugin/bin/lib/test-cost/totals.js`
- Test: `tests/bin-lib/test-cost/totals.test.js`

**Interfaces:**
- Consumes: `readLines`, `dayOf` from `./log`; `canonicalRealpath` from `../path-guard`; `mainCheckoutRoot` from `../hooks/worktree-detect`; `readDeclaration`, `resolveScopePath`, `DECLARATION_PATH` from `../verify/declaration`; `priorWorktree` from `../run-state-worktree`; `runWindow` from `../timing/run-timing` (required lazily inside `addTestTotals` to avoid a cycle).
- Produces:
  - `TOTAL_KEYS` = `['testRuns', 'testCoreSeconds', 'testProcessStarts', 'unroutedTestCalls', 'testBuilds']`
  - `zeroTotals(): Totals`
  - `commonDirFor(p: string): string | null` — `path.join(mainCheckoutRoot(p), '.git')` when that is a directory (`lstatType`), else `null`.
  - `testSuitesFor(roots: (string | null)[]): string[]` — the `suites` of the first root whose declaration reads `ok` (`addTestTotals` passes `[priorWorktree(runState), mainCheckoutRoot(runDir)]`), `['tests']` when none reads.
  - `deriveTestTotals({ lines: object[], worktree: string, window: { start, end } | null, suites: string[] }): Totals` — pure.
  - `addTestTotals(timing, { runDir, runState, events, readLines? }): void` — sets the five keys on `timing.totals` (appended after existing keys); never throws; any failure leaves `zeroTotals()`. Clamps the epoch-ms window first (`-Infinity` start → 30 days before end; `Infinity` end → now), then reads lines for days `dayOf(new Date(start).toISOString())`..`dayOf(new Date(end).toISOString())` — `log.js`'s `dayOf` takes an ISO string, never epoch ms, and `readLines` throws on a malformed day. `Totals` = `{ testRuns: number, testCoreSeconds: number, testProcessStarts: number|null, unroutedTestCalls: number, testBuilds: string[] }`.

- [ ] **Step 1: Write failing tests** (lines written with the real `appendRunLine` into a temp dir's `<tmp>/.git` common dir with an injected `now`, except the malformed-line case appended raw):
  - `AC1.1: three test-run, one whole-suite and one tests-check verify line give testRuns 5 and testCoreSeconds equal to the sum of cpuUserMs+cpuSystemMs over the five, in seconds` (rounded to one decimal at the end)
  - `AC2.1: another worktree's lines, a line before the start and a line after the close are not counted; a line exactly at start and exactly at close is, and a symlinked alias of the worktree counts`
  - `AC3.1: testProcessStarts sums the numeric lines and is null when every counted line carries null`
  - `AC4.1: unroutedTestCalls counts the window's unrouted lines for the worktree; testBuilds lists each distinct build once`
  - `a verify line for types or lint is not counted; a map-form checks.tests suite name is`
  - `suites come from the run's worktree declaration, and from the main checkout's when the worktree is gone`
  - `a window spanning two UTC days reads both day files` (red if epoch ms reach dayOf unconverted: totals fall to zeros)
  - `a malformed line is skipped and the rest counted`
  - `AC5.1: no cost log, a run dir outside a repository, a null window and a throwing reader each give 0, 0, null, 0, [] and do not throw`
  - `addTestTotals resolves the window from runDir: events bounding a window that holds two counted lines give testRuns 2` (red if `runDir` is dropped)
- [ ] **Step 2: Run** `node --test tests/bin-lib/test-cost/totals.test.js`. Expected: FAIL (module not found).
- [ ] **Step 3: Implement** the signatures. Header comment: consumed fields, the overlap statement, suites rule.
- [ ] **Step 4: Run** the file again. Expected: PASS.
- [ ] **Step 5: Revert check.** Remove the worktree filter → AC2.1 red; restore. Remove the suites filter → types/lint test red; restore.
- [ ] **Step 6: Commit** `Add test-cost totals module — sums the cost log per run window (refs #6631)`.

### Task 2: Wire the totals into the close, kept path included

**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/timing/at-close.js` (`prepare()`; both kept branches in `writePhaseTimingSync` and `writeTimingAtClose`; the header sentence "A timing.json that already has token totals is kept byte-identical")
- Modify: `plugin/bin/lib/timing/run-timing.js` (`writeTimingFile` only)
- Modify: `tests/bin-lib/timing/at-close.test.js` ("AC3.1" at line 110), `tests/bin-lib/timing/run-timing.test.js`
- Read only: `tests/bin-lib/timing/golden.test.js` (must stay green unchanged)

**Interfaces:**
- Consumes: Task 1's `addTestTotals`, `TOTAL_KEYS`.
- Produces: `writeTimingFile(runDir, timing)` carries the five keys forward from an existing parseable `timing.json`'s `totals` when it holds `testRuns` and `timing.totals` does not (as it carries `budget`). A file that never held them is written byte for byte as today. Reason: `phase-timing.js --check-budgets` rewrites `timing.json` after the close.
- Produces: `fillKeptTestTotals(dir: string): void` in `at-close.js` — under `underTimingLock` (cap `PHASE_LOCK_WAIT_MS`), re-reads `timing.json`; when `totals.testRuns` is absent, `fresh = derivePhaseTiming(dir)`, computes `addTestTotals(t, { ...fresh, runDir: dir })` into the existing parsed file's `totals` and writes with `writeTimingFile`; present keys are never recomputed; never throws; skipped for a spec-N child.

- [ ] **Step 1: Write failing tests** in `at-close.test.js` with the neighbouring tests' run-dir helpers and cost lines from `appendRunLine` (a closed run's `worktree` is null, `worktreeAtClose` matches):
  - `AC1.1: a closed run's timing.json totals carry the five keys summed from the log` (via `writeTimingAtClose` with `tokens: false` and with tokens)
  - `AC1.2: the close's window resolves: a log holding counted lines writes testRuns above 0` (written path and kept path; each red if its call drops `runDir`)
  - `AC5.1: no cost log closes with 0, 0, null, 0, [] and no SKIP`
  - `AC6.1: a timing.json already holding token totals ends with the five keys, its other keys, key order and budget byte-equal` (replaces "AC3.1"'s byte-identity: compare with the five keys removed; a second close leaves the file byte-identical)
  - `a spec-N child gets no totals`
  - in `run-timing.test.js`: `a rewrite after the close keeps the five keys` and `a timing.json that never held the five keys is rewritten without them`
  - AC7.1 waived: `golden.test.js` already pins `derivePhases`' four keys; run in Step 4.
- [ ] **Step 2: Run** `node --test tests/bin-lib/timing/at-close.test.js tests/bin-lib/timing/run-timing.test.js`. Expected: new tests FAIL.
- [ ] **Step 3: Implement.** In `prepare()` call `addTestTotals(base.timing, { ...base, runDir })` before returning `{ base }`; call `fillKeptTestTotals(dir)` in both `kept` branches next to the manifest fill; add the carry-forward in `writeTimingFile`; update the header sentence to say a kept file gains the five keys only when absent.
- [ ] **Step 4: Run** `node --test tests/bin-lib/timing/`. Expected: all PASS, goldens unchanged. Also run alone: `tests/bin-lib/reconcile/archive-merged.test.js`, `tests/pipeline-cost-report/reviews.test.js`, `tests/review-replay/extract.test.js`, `tests/review-replay/reviews-extract.test.js` (edit none unless red on the five appended keys).
- [ ] **Step 5: Public-contract proof.**

Proof(public-contract): tests "AC1.1", "AC5.1" and "AC6.1" in tests/bin-lib/timing/at-close.test.js assert timing.json totals holds exactly testRuns, testCoreSeconds, testProcessStarts, unroutedTestCalls, testBuilds on a written close, a no-log close and a kept close, with existing keys and key order untouched, and golden.test.js stays green unchanged.

- [ ] **Step 6: Revert check.** Drop the `fillKeptTestTotals` calls → AC6.1 red; drop `runDir` → AC1.2 red; drop the carry-forward → rewrite test red; restore each.
- [ ] **Step 7: Commit** `Write test-cost totals at every close — kept path fills the five keys (refs #6631)`.

### Task 3: The notice module

**Review risk:** high

**Files:**
- Create: `plugin/bin/lib/test-cost/notice.js`
- Modify: `plugin/bin/lib/test-cost/log.js` (`DAY_RE` only: also match `notice-<YYYY-MM-DD>.json` and `notice-<YYYY-MM-DD>.json.tmp-*`, keeping the existing two forms), `plugin/skills/test/test-cost.md` ("Retention" sentence names the notice file)
- Test: `tests/bin-lib/test-cost/notice.test.js`, `tests/bin-lib/test-cost/log.test.js` (one retention case)

**Interfaces:**
- Consumes: `readLines`, `dayOf`, `LOG_DIR` from `./log`; Task 1's `commonDirFor`; `readTestRuns`, `splitWords` from `../test-runs/declared`; `lstatType` from `../path-guard`; `mainCheckoutRoot` from `../hooks/worktree-detect`.
- Produces:
  - `NOTICE_WINDOW_DAYS = 14`
  - `computeNotRouted(lines: object[], nowMs: number, testRuns: object | null): { count: number, spellings: string[] }`
  - `ensureDayNotice({ from: string, now?: Date, readLines?, readTestRuns? }): { created: boolean, answer: { v: 1, at: string, notRouted: { count, spellings } } | null }` — `from` is any path inside the checkout; resolves `commonDir = commonDirFor(from)` and the declaration at `mainCheckoutRoot(from)`; `{ created: false, answer: null }` when no common dir; never throws.
  - `sessionStartLine(answer): string | null`, `closingLine(answer): string | null` — `null` when `answer` is `null` or `notRouted.count` is 0; wording exactly as in Decisions.

- [ ] **Step 1: Write failing tests:**
  - `AC8.1: eight ensureDayNotice calls started together in separate processes leave one notice file` (fork children of a scratch script under `os.tmpdir()`)
  - `AC8.2: exactly one of them reports created: true`
  - `AC9.1: with unrouted lines in the last 14 days the creator's answer has the count and at most three spellings, ranked by count then first seen, each cut at 80 characters`
  - `AC9.2: a second call the same day returns created: false with the same answer; a line older than 14 days is not counted`
  - `a zero-byte day file and a v:2 file give answer null and are not rewritten`; `a creator that dies after the temp write leaves no notice file`
  - `AC9.3: a declined declaration gives count 0 and no line although the log holds unrouted lines`
  - `AC9.4: spellings matching an ignore entry are dropped before counting and ranking`
  - `AC9.5: an unreadable declaration changes nothing: the log alone decides`
  - `sessionStartLine and closingLine equal the literal strings` (count 4, spellings `["npx vitest run", "pytest -x"]`; `null` for count 0 and for a null answer)
  - `the notice file is notice-<UTC day>.json beside the cost log`
  - in `log.test.js`: `retention deletes notice-<day>.json and notice-<day>.json.tmp-* files older than 30 days and keeps day 30` (red without the `DAY_RE` widening)
- [ ] **Step 2: Run** `node --test tests/bin-lib/test-cost/notice.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement.** UTC day from `now.toISOString().slice(0, 10)`; `mkdirSync(dir, { recursive: true })` before the temp write.
- [ ] **Step 4: Run** the file. Expected: PASS.
- [ ] **Step 5: Revert check.** `linkSync` → plain `writeFileSync`: AC8.2 or the crash test red; drop the 14-day filter: AC9.2 red; drop declined: AC9.3 red; drop ignore: AC9.4 red; treat unreadable as declined: AC9.5 red; restore each.
- [ ] **Step 6: Commit** `Add the day's not-routed notice file (refs #6631)`.

### Task 4: The closing line

**Files:**
- Modify: `plugin/bin/phase-timing.js` (`run()`'s `--check-budgets` block and final output)
- Test: `tests/bin-lib/timing/cli.test.js`

**Interfaces:**
- Consumes: Task 3's `ensureDayNotice({ from: runDir })`, `closingLine`.
- Produces: under `--check-budgets` and not `--json`, `deps.stdout(line + '\n')` immediately before the budget line (or alone when there is none), whenever the day's file says so; any failure prints nothing.

- [ ] **Step 1: Write failing tests:** `AC10.1: --check-budgets prints the not-routed line the day's file holds, before the Budget line, and nothing when the file says count 0`; `a close that creates the day file still prints, and --json prints no line`; `without --check-budgets nothing about it is printed`.
- [ ] **Step 2: Run** `node --test tests/bin-lib/timing/cli.test.js`. Expected: new cases FAIL.
- [ ] **Step 3: Implement** inside `if (o.checkBudgets)` in a swallowing `try/catch`.
- [ ] **Step 4: Run** `node --test tests/bin-lib/timing/`. Expected: PASS.
- [ ] **Step 5: Commit** `Print the not-routed line in a run's closing lines (refs #6631)`.

### Task 5: The session-start line

**Files:**
- Modify: `plugin/bin/lib/hooks/session-start.js` (one `try { } catch { /* best-effort */ }` block after the unresolved-consoles block ending near line 265; uses `ctx.cwd`; no `process.env`, no git spawn)
- Test: `tests/hooks-session-start-not-routed.test.js` (new), via `runHookCli` and `hookEnv` from `tests/helpers/hook-event.js`

**Interfaces:**
- Consumes: Task 3's `ensureDayNotice({ from: ctx.cwd })`, `sessionStartLine`.
- Produces: pushes `sessionStartLine(answer)` onto `parts` only when `created === true` and the line is non-null.

- [ ] **Step 1: Write failing tests:** `AC9.1: the session that creates the day's file prints the not-routed line with at most three spellings`; `AC9.2: a second session start the same day prints nothing about it`; `a notice-module throw leaves the other session-start output intact`.
- [ ] **Step 2: Run** `node --test tests/hooks-session-start-not-routed.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement** the block.
- [ ] **Step 4: Run** the new file, then `node --test tests/hooks-event-env-conformance.test.js tests/hooks-event-process-ceiling.test.js`. Expected: PASS.
- [ ] **Step 5: Revert check.** Drop the `created` gate → AC9.2 red; restore.
- [ ] **Step 6: Commit** `Print the once-a-day not-routed line at session start (refs #6631)`.

### Task 6: Docs sweep and real-input probe

**Files:**
- Modify: `docs/hooks.md`, `docs/plugin-structure.md`, `plugin/skills/test/test-cost.md`

- [ ] **Step 1: Real-input probe.** In a scratch git repo, write lines with the real `appendRunLine` (two `test-run` runs, one `unrouted`), close a scratch run dir through `writeTimingAtClose`, run `phase-timing.js --run <dir> --check-budgets`, then read `timing.json`: the five keys survive the rewrite and match an independent count of the log. Record in the PR.
- [ ] **Step 2: Docs sweep.** `git grep -n -i -e 'byte-identical' -e 'kept byte' -- docs plugin`; update hits describing the kept path; add a `plugin/bin/lib/test-cost/` entry for `totals.js`/`notice.js` in `docs/plugin-structure.md`; add to `test-cost.md` one paragraph naming the five totals and the `notice-<UTC day>.json` content.
- [ ] **Step 3: Commit** `Document the test-cost totals and the day's notice (refs #6631)`.

## Spec coverage

AC1 Task 1, 2; AC2 Task 1; AC3 Task 1; AC4 Task 1; AC5 Task 1, 2; AC6 Task 2; AC7 waived (golden, Task 2 Step 4); AC8 Task 3; AC9 Task 3, 5; AC10 Task 4. Deliverables: totals module Task 1; timing.json keys Task 2; notice module Task 3; closing lines Task 4; session start Task 5.
