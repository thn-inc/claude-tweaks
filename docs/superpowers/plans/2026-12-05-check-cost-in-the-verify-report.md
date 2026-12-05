# Check cost in the verify report Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Measure the CPU each locally run verify check uses, record it as `cost` in `report.json` and in a per-day cost log beside the git data, and show it in the printed table.

**Architecture:** A new `plugin/bin/lib/test-cost/` module pair. `measure.js` wraps a check's command so the check's own `/bin/sh` (the shell `spawn(..., {shell:true})` already uses) runs it in a subshell, then prints `times` to a sidecar file; the parent reads the children's line. `log.js` appends one JSON line per check to `<git-common-dir>/claude-tweaks-test-costs/<UTC day>.jsonl`. `run.js` takes an optional injected `measure` seam (absent in existing tests, so their fake-spawn command strings stay byte-identical); `verify.js` injects the real one, sums retries, writes the log and the column.

**Tech Stack:** Node 18+, `node --test`, POSIX `times`. No dependencies.

**Spec:** record #6627, materialized at `.claude-tweaks/pipelines/2026-12-05T094456-record-6627/work/6627-spec.md` (worktree copy); order design `docs/superpowers/specs/2026-12-05-local-machine-cost-in-every-repository/design.md` ("What is measured", "The cost log", "The report, the totals and the budget").

## Global Constraints

- `Surface: backend`; `Risk-flags: public-contract` — `report.json` is read by other tools; the change is additive only, existing keys and values stay byte-identical for an unmeasured check.
- The cost figure is a lower bound: only descendants the command waited for. A check ended by its timeout has `cost: { "unavailable": "killed" }`, as does a check whose shell was itself killed before it wrote the times file; a check whose own command died by a signal keeps the re-raised `exitCode: null` and the figure from the times file the wrapper wrote first. No partial figure.
- Signals: the wrapper re-raises a signal death of the check's command on the shell itself after `times`, so the measured run keeps `exitCode: null` exactly like the unmeasured run (a lone simple command is exec'd by `sh -c` and dies by signal today); it never turns a signal death into a numeric exit code. A POSIX shell reports a signal death and a numeric `exit 128+n` as the same status, so the re-raise is limited to an allowlist of terminating signals numbered the same on Linux and macOS — HUP 1, INT 2, QUIT 3, ILL 4, TRAP 5, ABRT 6, FPE 8, KILL 9, SEGV 11, PIPE 13, ALRM 14, TERM 15 (statuses 129-134, 136, 137, 139, 141-143). Every other status, stop/continue/child signals included, exits numerically and unchanged, so the shell can never stop itself. Known, fail-closed divergence: whenever the unmeasured shell would have ended with one of those twelve statuses as a number, the measured run reports `exitCode: null` (still a failure; never adjudicated) — an explicit numeric `exit` with one of them, and, where `/bin/sh` is bash (macOS, Fedora/RHEL), a compound command (`a && b`, `cd x; b`) whose final child dies by one of those signals, since bash does not exec it (dash, the ubuntu `/bin/sh`, does, so there both runs end by the signal). The divergence is stated in `test-cost.md`.
- Cost-log line: `{ v:1, at, tool:"verify", event:"run", worktree, check, command (cut at 300 chars), wallMs, cpuUserMs, cpuSystemMs, processStarts:null, exitCode }`, under 4 KB, file `<git-common-dir>/claude-tweaks-test-costs/<UTC day>.jsonl`, retention 30 days.
- Windows: the check is never rewrapped and cost is `{ "unavailable": "no POSIX shell" }`, even when Git Bash is present (`shell:true` there is cmd.exe; a POSIX wrapper would change the dialect).
- `windows-checkout-test-parity` (quoted): "Take `platform` and `env` as parameters, never stub `process.platform`" — `plugin/bin/lib/verify/run.js`'s `platform = process.platform` option is the pattern; `measure.js` takes `platform` the same way.
- `bin-source-scan-conformance` (quoted): "every `child_process` call passes `windowsHide`"; "no bare `realpathSync`/`existsSync` outside the per-file allowlist" (route through `plugin/bin/lib/path-guard`: `lstatType`, `resolveWithin`, `canonicalRealpath`); an entry point "never calls `process.exit(`". `measure.js` and `log.js` spawn nothing and must not use bare `existsSync`/`realpathSync`.
- `suite-slot-test-env` (quoted): "Build the child env with `slotEnv(dir, extra)` from `tests/helpers/suite-slot-env.js`"; a helper that spawns `verify.js` with no env defaults to `{ ...process.env, CT_TEST_SUITE_SLOT_HELD: '1' }`, never bare `process.env`.
- Stated assumption (red-team): the log's "whole lines interleave" holds for one `appendFileSync` (O_APPEND) of under 4096 bytes on a local POSIX filesystem; Windows and network filesystems are best effort, so the reader skips any unparseable line.
- No new `plugin/skills/**` file may exceed `RAIL_BYTES` 52,500 B. `plugin/skills/test/verification.md` is 52,207 B today (293 B headroom): it gets one pointer sentence of under 250 B, nothing more.
- `report.json` is additive: readers of it ignore unknown keys. Cost-log readers skip unparseable lines, ignore unknown `event` values and unknown fields, skip lines whose `v` is greater than 1, and `v` is bumped only on a breaking change.
- Commit style `{Verb} {what} — {detail}`; every commit body ends with the attribution lines the session supplies.

## Premise corrections (probed at planning)

- The spec's "verify report's fields are documented in `plugin/skills/test/verification.md`" is reversed: `grep -rn slotWaitedMs plugin/skills docs` matches only `docs/journeys/*5119*.md` (the verify event, not the report). Report fields are scattered: `verification.md` "Reading the result" (line 70) and table sourcing (line 249), `suite-slots.md` line 63 (`slot`, `retrySlot`), `impact-selection.md` line 79 (`scope.impact`), `ci-source.md`. With 293 B of headroom in `verification.md`, the docs go in a new lazy sub-file `plugin/skills/test/test-cost.md`, a pointer in `verification.md`, and the `docs/plugin-structure.md` test row.
- `plugin/bin/lib/verify/declaration.js` does not know `testRuns` today (the sibling part "Test-runs declaration" is unbuilt); `plugin/bin/lib/test-runs/` does not exist.
- Probe 2 (signal re-raise, run at planning on macOS `/bin/sh`, read-only): `sh -c '( node -e "process.kill(process.pid,\"SIGKILL\")" ); __ct_s=$?; times > /dev/null; if [ $__ct_s -gt 128 ]; then kill -$((__ct_s-128)) $$; fi; exit $__ct_s'` and the bare `sh -c 'node -e "process.kill(process.pid,\"SIGKILL\")"'` both ended by SIGKILL (the invoking shell reported 137 for each); `( exit 3 )` through the same wrapper exited 3. The measured form also prints a `Killed: 9` job line on the shell's stderr that the bare form does not, so Task 3's signal test compares `exitCode`, never the log text. Not probed: dash on the ubuntu CI image; Task 3's real-process test runs there.
- Probe (Verbatim-command run-once check, read-only, run at planning on macOS `/bin/sh`): `sh -c '( node -e "const e=Date.now()+700;while(Date.now()<e);" ); s=$?; times; exit $s'` printed `0m0.002s 0m0.003s` / `0m0.140s 0m0.012s` with exit 0; `sh -c '( exit 3 ); s=$?; times >&2; exit $s'` exited 3. Line 1 is the shell's own time, line 2 is its waited-for children. Shape-only: dash (`/bin/dash`) prints two decimals; `parseTimes` handles `XmY.ZZZs` with any decimals. Not probed: `/bin/sh` on the ubuntu CI image (dash) — Task 1's tests inject the text, and Task 3 runs a real `sh`.

## Review Focus

- A check command ending in a `# comment` or a heredoc must still run correctly inside the wrapper (the wrapper puts the closing `)` on its own line); Task 1 pins it.
- A check that `exit`s with a code or runs `exec` inside the command keeps its exit code through the wrapper; Task 1/3 pin the exit code.
- A check killed by a signal outside the timeout path (OOM kill, SIGSEGV, SIGABRT, SIGKILL) keeps `exitCode: null` through the wrapper, never a numeric 128+n; Task 3 pins it against a real process.
- Two checks finishing in the same millisecond, or two verify processes, appending to one day file: lines never merge; Task 2 pins whole lines and a torn line is skipped by the reader.
- UTC midnight mid-run: each line's day comes from its own `at`, never from the run's start; Task 2 pins it.
- A command or worktree path so long the line passes 4096 bytes: the line is shrunk (command dropped), never written oversized or dropped; Task 2 pins it.

## File Structure

- Create `plugin/bin/lib/test-cost/measure.js` — the `times` wrapper and parser.
- Create `plugin/bin/lib/test-cost/log.js` — cost-log writer, reader, retention.
- Modify `plugin/bin/lib/verify/run.js` — optional `measure` seam in `runOne`; `cost` on the result.
- Modify `plugin/bin/lib/verify/flaky.js` — retry attempts carry cost; `applyRetryResults` sums it into the check.
- Modify `plugin/bin/lib/verify/report.js` — `cost` per check, `testRuns` object.
- Modify `plugin/bin/verify.js` — inject measure, cost-log write, CPU column, raw `testRuns` read.
- Create `plugin/skills/test/test-cost.md`; modify `plugin/skills/test/verification.md` (pointer), `docs/plugin-structure.md` (sub-file row and module row).
- Tests: create `tests/bin-lib/test-cost/measure.test.js`, `tests/bin-lib/test-cost/log.test.js`, `tests/bin-lib/verify/cost-cli.test.js`, `tests/test-cost-docs-conformance.test.js`; modify `tests/bin-lib/verify/run.test.js`, `report.test.js`, `flaky.test.js`.

## Decisions settled at planning (red-team items)

- Retries: a retried check's `cost` is the sum of its first run and every local retry attempt; the log gets one line per check with that summed cost and `wallMs` = the check's `durationMs` plus its attempts' `durationMs`. If any part is `unavailable`, the sum is that `unavailable` object (first one wins). A CI-answered check (`check.ci` set) keeps `cost: null` in `report.json` (AC2), even if a local retry ran. When local retries did run for it, their summed cost is appended to the cost log as one `run` line (`check` = its name, `wallMs` = the attempts' `durationMs` summed, `exitCode` = the last attempt's, cpu fields from the attempts' sum): the log loop keys on "had local attempts", not on `!check.ci`. A CI-answered check with no local attempt writes no line.
- Measured check = anything `runChecks` ran plus its retry attempts. Baseline adjudication reruns (verify.js `runOne: (args) => (adjHold ? trackedRunOne(args) : runOne(args))`) are not measured: no `measure` is passed, so nothing changes there.
- Retention: age comes from the filename date, never mtime. A day file or notice file named `<YYYY-MM-DD>.jsonl` / `<YYYY-MM-DD>.notice` whose date is more than 30 days before today (UTC) is deleted; 30 days old is kept, 31 deleted, 29 kept. Notice files are owned by later parts and live in the same directory; this part only prunes them. Deletion tolerates ENOENT (a sibling pruned it first). Pruning runs only when this call created the day's file (`flag: 'wx'` succeeded).
- `uncoveredChecks` match rule: trim the command, split on whitespace, drop leading `NAME=value` tokens, and drop leading `cd <dir> &&` token triples (repeatable); a declared `run` matches when its whitespace-split tokens equal the command's first N tokens. `uncoveredChecks` is `[]` when `declared` is `false` or `null`.
- Raw `testRuns` fallback shape (pinned here, replaced by `plugin/bin/lib/test-runs/declared.js` by whichever part builds second, whose own test must pin both paths agree). The order's declaration is an object, `"testRuns": { "commands": [{ "run": "<words>", ... }], "files": [...], "ignore": [...] }` (storyboard.md Scene 1): key absent -> `declared: null`; value `false` -> `declared: false`; any other present value -> `declared: true`, with runs taken from `testRuns.commands[].run` when `commands` is an array (entries that are not objects with a string `run` are ignored; other keys such as `suite`, `picksFiles`, `via` are ignored); a present value with no usable `commands` yields no runs, so every `checks.tests` check is uncovered.
- "Killed": a timed-out check, or a check whose exit code is `null` with no spawn error and no readable times file, has `{ unavailable: "killed" }`; a check whose exit code is `null` but whose times file is readable (its own command died by a signal and the wrapper re-raised it) has the numbers from that file; a numeric exit with an unreadable or empty times file has `{ unavailable: "unreadable" }`; a spawn error has `{ unavailable: "spawn failed" }`. In the log, any `unavailable` cost is `cpuUserMs: null, cpuSystemMs: null`; a timed-out check's log `exitCode` is `null`.

### AC coverage map

| Clause | Task | Test name prefix |
|---|---|---|
| AC1.1, AC1.2 | 3 | `AC1.1:` / `AC1.2:` |
| AC2.1 | 4 | `AC2.1:` |
| AC3.1 | 3 | `AC3.1:` |
| AC4.1, AC4.2 | 5 | `AC4.1:` / `AC4.2:` |
| AC5.1 | 2 | `AC5.1:` |
| AC6.1 | 5 | `AC6.1:` |
| AC7.1 | 4 | `AC7.1:` |
| AC8.1 | 5 | `AC8.1:` |
| AC9.1 | 3 | `AC9.1:` |

---

### Task 1: Measurement module

**Review risk:** high

**Files:**
- Create: `plugin/bin/lib/test-cost/measure.js`
- Test: `tests/bin-lib/test-cost/measure.test.js`

**Interfaces:**
- Produces:
  - `findPosixShell({ platform = process.platform, exists = defaultExists } = {}): string | null` — `'/bin/sh'` when `platform !== 'win32'` and it exists, else `null`. `defaultExists` goes through `plugin/bin/lib/path-guard`'s `lstatType`, never bare `existsSync`.
  - `prepare(command: string, { timesFile: string, platform?, findShell? }): { command: string, timesFile: string } | { unavailable: 'no POSIX shell' }` — the wrapped command is `( ${command}\n); __ct_s=$?; times > '${timesFile}'; case $__ct_s in 129|130|131|132|133|134|136|137|139|141|142|143) kill -$((__ct_s-128)) $$;; esac; exit $__ct_s` with `'` in `timesFile` escaped as `'\''` (the re-raise allowlist is Global Constraints' "Signals" line; export it as `RERAISE_STATUSES` so the test and the doc read one list).
  - `parseTimes(text: string): { cpuUserMs: number, cpuSystemMs: number } | null` — reads line 2 (children), `XmY.ZZZs` pairs, rounds to ms.
  - `collect(prepared, { exitCode, timedOut, spawnError, readFile }): { cpuUserMs, cpuSystemMs } | { unavailable: string }` — rules in "Decisions settled"; it reads the times file whenever it is not `timedOut` and not `spawnError`, including when `exitCode` is `null`.
  - `sumCosts(costs: Array<cost | null | undefined>): cost | null` — sums two numeric fields; the first `unavailable` wins; `[]` -> `null`.

- [ ] **Step 1: Write the failing tests** in `measure.test.js`: `parseTimes` over `'0m0.002s 0m0.003s\n1m2.345s 0m0.012s\n'` equals `{ cpuUserMs: 62345, cpuSystemMs: 12 }`, over a dash two-decimal sample, over `''` and `'garbage'` -> `null`. `prepare` with `findShell: () => null` returns `{ unavailable: 'no POSIX shell' }`; with `platform: 'win32'` and a `findShell` that finds one still returns unavailable (never rewrapped on Windows). `prepare` exact string for a command `echo hi # c` pins the closing `)` on its own line and the `case … kill -$((__ct_s-128)) $$` re-raise clause with exactly the twelve allowlisted statuses (no 145-150, no `-gt 128`), and for a `timesFile` containing `'`. `collect`: `timedOut` -> `{ unavailable: 'killed' }`; `exitCode: null` with `readFile` throwing or returning `''` -> killed; `exitCode: null` with good times text -> the numbers; `spawnError` -> `'spawn failed'`; numeric exit with `readFile` returning `''` -> `'unreadable'`; good text -> numbers. `sumCosts([a, b])` sums, `sumCosts([a, {unavailable:'killed'}])` returns the unavailable object, `sumCosts([])` and `[null]` return `null`.
- [ ] **Step 2: Run** `node --test tests/bin-lib/test-cost/measure.test.js` — Expected: FAIL (module not found).
- [ ] **Step 3: Implement** the four functions above in `plugin/bin/lib/test-cost/measure.js` (CommonJS, `'use strict'`, header comment citing #6627 and the lower-bound caveat). `parseTimes` is a small linear parse (split on `\n`, one anchored regex per token); no backtracking-prone patterns.
- [ ] **Step 4: Run** the same command — Expected: PASS.
- [ ] **Step 5: Go-red check** — revert the `\n` before `)` in `prepare`, confirm the comment test fails, restore; delete the re-raise clause, confirm the exact-string test fails, restore.
- [ ] **Step 6: Commit** `Add test-cost measurement module — POSIX times wrapper and parser (refs #6627)`.

### Task 2: Cost log

**Review risk:** high

**Files:**
- Create: `plugin/bin/lib/test-cost/log.js`
- Test: `tests/bin-lib/test-cost/log.test.js`

**Interfaces:**
- Consumes: nothing from Task 1.
- Produces:
  - `LOG_DIR = 'claude-tweaks-test-costs'`, `RETENTION_DAYS = 30`, `MAX_LINE_BYTES = 4096`.
  - `appendRunLine(commonDir: string | null, entry: object, { now?: () => number, fsImpl?, worktree: string }): { written: boolean, reason?: string }` — never throws. `entry` carries `tool, event, check, command, wallMs, cpuUserMs, cpuSystemMs, processStarts, exitCode`; the function adds `v:1`, `at` (ISO from `now()`), `worktree`, cuts `command` at 300 chars, and when the serialized line (with `\n`) exceeds 4096 bytes sets `command` to `null`, and if it is still over returns `{ written: false, reason: 'oversize' }` without writing. `commonDir === null` returns `{ written: false, reason: 'no-common-dir' }`.
  - `readLines(commonDir, { from: 'YYYY-MM-DD', to: 'YYYY-MM-DD', fsImpl? }): object[]` — lines of every day file in the inclusive range, in file then line order; skips unparseable lines, lines whose `v` is not `1`, and files that vanish mid-read; unknown events/fields pass through.
  - `dayOf(isoString): string` (the UTC `YYYY-MM-DD`), `pruneOld(dir, todayUtc, fsImpl): void`.

- [ ] **Step 1: Write the failing tests** (each name starts with its AC clause id where one applies): `AC5.1: starting a new day's file deletes a day file dated 31 days earlier and keeps one dated 29 days earlier` (pre-create `2026-11-04.jsonl`, `2026-11-06.jsonl`, and `2026-11-04.notice`, call `appendRunLine` with `now` at 2026-12-05T10:00Z; 31-day-old `.jsonl` and `.notice` gone, 29-day kept; a file dated exactly 30 days earlier kept). Retention does not run when the day file already existed (pre-create today's file and an old file; old file survives). Retention tolerates ENOENT (an injected `fsImpl.unlinkSync` throwing `{code:'ENOENT'}` does not throw out). A non-matching name in the dir (`README`) is never deleted. The line parses as JSON and carries `v, at, tool, event, worktree`. A 10,000-char `command` is cut to 300 chars and the line is under 4096 bytes. A `worktree` path long enough to push past 4096 even with `command: null` returns `{written:false, reason:'oversize'}` and appends nothing. `commonDir: null` writes nothing and does not throw. Two `appendRunLine` calls with `now` straddling 23:59:59.999Z / 00:00:00.000Z land in two day files, by each line's own `at`. Real-writer fixture: the `readLines` tests build their input only through `appendRunLine`, plus one hand-appended torn line, one `v:2` line and one `event:"future"` line (the torn and `v:2` lines are skipped, the unknown event is returned).
- [ ] **Step 2: Run** `node --test tests/bin-lib/test-cost/log.test.js` — Expected: FAIL.
- [ ] **Step 3: Implement** the functions above in `plugin/bin/lib/test-cost/log.js`. Approach: `mkdirSync(dir, {recursive:true})`; create the day file with `writeFileSync(file, '', {flag:'wx'})` (EEXIST means not new); prune only when it created the file; then one `appendFileSync(file, line)`. Whole body in try/catch returning `{written:false, reason}`. No bare `existsSync`/`realpathSync`; the caller passes `worktree` already resolved. Add a one-line header comment stating the atomicity assumption from Global Constraints.
- [ ] **Step 4: Run** the same command — Expected: PASS.
- [ ] **Step 5: Go-red check** — change retention's `>` to `>=` (30-day file deleted) and confirm the "exactly 30 kept" test fails; restore.
- [ ] **Step 6: Commit** `Add test-cost log — append-only day files with 30-day retention (refs #6627)`.

### Task 3: Run each check through the measurement; retries

**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/verify/run.js` (`runOne`, `runChecks`, `runOrSkip` ctx), `plugin/bin/lib/verify/flaky.js` (`runRetries` attempt record, `applyRetryResults`)
- Test: `tests/bin-lib/verify/run.test.js`, `tests/bin-lib/verify/flaky.test.js`

**Interfaces:**
- Consumes: `prepare`, `collect`, `sumCosts` from Task 1.
- Produces: `runOne({ ..., measure = null })` where `measure` is `{ platform?, findShell?, readFile? }` or `null`; when non-null the resolved result gains `cost` (cost object) and the spawned command is `prepared.command` with the sidecar at `path.join(logDir, `${name}.times`)`; when `null` nothing changes (spawn gets the original command string, no `cost` key). `runChecks({ ..., measure = null })` forwards it in `ctx`. `runRetries` attempt records gain `cost: r.cost` (key present only when `r.cost !== undefined`) and its `runOne` call passes `measure` through a new `measure` parameter; `applyRetryResults(check, attempts)` sets `cost: sumCosts([check.cost, ...attempts.map(a => a.cost)])` on the returned check when any of them is defined (`wallMs` is derived later in verify.js from `durationMs` plus attempts' `durationMs`).

- [ ] **Step 1: Write the failing tests.**
  - `run.test.js` (fake spawn): `AC3.1: with no POSIX shell the check still runs unwrapped, passes or fails as before, and cost is { unavailable: "no POSIX shell" }` (`measure: { findShell: () => null }`; `spawned[0]` equals the original command; exit 0 and exit 1 variants). A `measure: null` run records the original command and the result has no `cost` key (existing tests stay green). `AC9.1: a check ended by its timeout has cost { unavailable: "killed" } and the same verdict as without measurement` (`timeout: 5`, `manual: true` child, with the injected `platform: 'linux'`; result `timedOut: true`, `exitCode: null`, cost killed). `measure` with `platform: 'win32'` leaves the command unwrapped even when `findShell` finds one.
  - A real-process test (POSIX-only, skipped on win32): `AC1.1: a busy child process reports cost.cpuUserMs > 0 and at most wall time times os.cpus().length` — a real `spawn`, command `node -e "const e=Date.now()+300;while(Date.now()<e);"`, `measure: {}`; assert `cost.cpuUserMs > 0` and `cost.cpuUserMs + cost.cpuSystemMs <= durationMs * os.cpus().length`. `AC1.2: exit code and log output are the same with and without measurement` — run `echo out; echo err 1>&2; exit 3` once with `measure: null`, once with `measure: {}`; equal `exitCode` (3) and equal log file text. A command ending in `# comment` and one using a heredoc run correctly measured. A command that fails to parse (`if`) fails measured and unmeasured with the same non-zero code. `A check killed by a signal outside the timeout keeps exitCode null: the same exitCode with and without measurement` — a real `spawn` of `node -e "process.kill(process.pid,'SIGKILL')"` once with `measure: null` and once with `measure: {}`; both results have `exitCode: null` and `timedOut: false`, the measured one with a numeric `cost`; compare `exitCode` only (the measured shell prints an extra job line on stderr). `A numeric exit outside the re-raise allowlist keeps its code measured and never stops the shell` — real `spawn`, `timeout: 10000`, commands `exit 150` (SIGTTOU/SIGSTOP range on Linux/macOS) and `exit 200`, each measured and unmeasured: equal numeric `exitCode` (150, 200), `timedOut: false`.
  - `flaky.test.js`: `applyRetryResults` sums `cost` of the check and attempts; one `unavailable` part makes the sum that object; no cost anywhere leaves the check without a `cost` key (existing shape tests unchanged).
- [ ] **Step 2: Run** `node --test tests/bin-lib/verify/run.test.js tests/bin-lib/verify/flaky.test.js` — Expected: new tests FAIL.
- [ ] **Step 3: Implement** the seam. In `runOne`, when `measure` is non-null: call `prepare(command, { timesFile, platform, findShell })`; on `unavailable`, spawn the original command and attach that cost; otherwise spawn `prepared.command`. The `detached`/`killTree` logic is untouched: the wrapper runs inside the same `shell:true` shell, which stays the group leader, so a timeout's `kill(-pid)` still ends the whole group (pin with the timeout test above). In `finish`, compute `cost = collect(prepared, { exitCode, timedOut, spawnError, readFile })` before resolving (the sidecar is read and removed before the promise resolves), and remove the sidecar (best effort). Keep the `stdio` option untouched (the sidecar is a file the shell writes by name, not a descriptor). The result's logged `command` stays the original, never the wrapped string.
- [ ] **Step 4: Run** the same command — Expected: PASS.
- [ ] **Step 5: Sole-site grep** (record the output in the build notes): `git grep -n -e 'runOne(' -e 'runChecks(' -- plugin/bin` — confirm the call sites are `verify.js` (`trackedRunOne`, retry `runRetries` call, adjudication `runOne`) and `flaky.js`; only the retry call and `runChecks` get `measure`.
- [ ] **Step 6: Commit** `Measure each verify check's CPU through an injected seam — runOne, retries (refs #6627)`.

### Task 4: Report fields

**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/verify/report.js` (`entryFor`, `composeReport`, new `testRunsFor`)
- Test: `tests/bin-lib/verify/report.test.js`

**Interfaces:**
- Consumes: the `cost` key on a check result (Task 3).
- Produces: `entryFor` adds `cost` to every non-skipped entry: `check.ci` set -> `null`; otherwise `check.cost === undefined ? null : check.cost` (explicit `null`, never absent). A skipped entry stays `{ command, skipped }`. `testRunsFor(rawTestRuns: unknown, checksTests: string | object | undefined): { declared: boolean | null, uncoveredChecks: string[] }` implements "Decisions settled". `composeReport({ ..., testRuns = { declared: null, uncoveredChecks: [] } })` always sets top-level `testRuns`.

- [ ] **Step 1: Return-shape widening check** (record the output): `git grep -n -e 'deepStrictEqual(report.checks' -e 'checks\.\(tests\|types\|lint\)' -- tests plugin/bin | head -60` and `git grep -n -e 'durationMs' -- tests/bin-lib/verify/cli*.test.js`; every test pinning a whole check entry or the whole report is listed under this task and updated to carry `cost: null` / `testRuns`. Also grep prose for a literal count of report keys: `git grep -n -i -e 'report.json' -e 'per-check fields' -- plugin/skills/test`.
- [ ] **Step 2: Write the failing tests** in `report.test.js`: update the existing pinned `PASSING` entry assertions with `cost: null` (a result with no cost). `a measured check carries cost { cpuUserMs, cpuSystemMs }`. `AC2.1: a check whose verdict came from CI has cost: null and a skipped check's entry is unchanged` (a result with `ci` and a `cost` set still yields `null`; skipped deepStrictEqual `{ command, skipped }`). `AC7.1: testRuns.declared is true, false or null for a declared, declined or absent testRuns key, and uncoveredChecks lists a checks.tests check whose command no declared run starts` — cases: absent -> `{declared:null, uncoveredChecks:[]}`; `false` -> `{declared:false, uncoveredChecks:[]}`; `{ commands: [{run:'node --test'}] }` with `checks.tests` map `{ unit: 'node --test tests/a', e2e: 'FOO=1 cd web && npx playwright test' }` -> `declared:true, uncoveredChecks:['e2e']`; a declared `run: 'npx playwright'` with `FOO=1 cd web && npx playwright test` -> covered (assignment and `cd` prefix dropped); `'node --testing'` is not matched by run `'node --test'` (token-wise, not substring); string `checks.tests` -> check name `tests`; a present value with no usable `commands` (`{ files: [...] }`, `true`, an array) -> `declared:true` with no runs, so every check uncovered; a `commands` entry `{ run: 'npx playwright', suite: 'tests' }` is read for its `run` only. `composeReport` output always has `testRuns`. Guard discrimination: the `cd` prefix test fails if the `cd` stripping is removed, the substring test fails if matching becomes `startsWith` on the string.
- [ ] **Step 3: Run** `node --test tests/bin-lib/verify/report.test.js` — Expected: new tests FAIL.
- [ ] **Step 4: Implement** `testRunsFor` (token-wise prefix match per the rule) and the two edits. A retried check's cost is already summed by `applyRetryResults`; `entryFor` does not copy per-attempt `cost` into `retryAttempts` (the explicit field copy there stays as it is).
- [ ] **Step 5: Run** the same command — Expected: PASS.
- [ ] **Step 6: Commit** `Report check cost and testRuns coverage in report.json — additive fields (refs #6627)`.

### Task 5: Wire verify.js — measure, log, column, testRuns

**Review risk:** high

**Files:**
- Modify: `plugin/bin/verify.js` (the `runChecks` call ~line 1130, `retryHook` ~line 988, table ~line 1684, `composeReport` call ~line 1428)
- Read (no change): `plugin/bin/lib/verify/git-reads.js` (`reads.locations(cwd).commonDir` / `.toplevel`), `plugin/bin/lib/verify/declaration.js` (`scopePath` is the declaration file the raw `testRuns` is read from)
- Test: `tests/bin-lib/verify/cost-cli.test.js`, existing CLI tests that pin the table header or whole report shape (from Task 4's grep)

**Interfaces:**
- Consumes: `measure`/`runChecks`/`runRetries` seam (Task 3), `appendRunLine` (Task 2), `testRunsFor` (Task 4).
- Produces: `report.json` per-check `cost` and top-level `testRuns`; table header `| Check | Status | Duration | CPU | Summary |` with a `CPU` cell `${((user+system)/1000).toFixed(1)}` core-seconds, `—` for `null`, `unavailable` and skipped; one cost-log line per non-skipped check that ran locally: every non-CI check, plus a CI-answered check that had local retry attempts (its line carries the attempts' summed cost, `wallMs` = the attempts' `durationMs` summed, `exitCode` = the last attempt's); `check` = its name, `wallMs` for a non-CI check = `durationMs` plus its `retryAttempts`' `durationMs`, `exitCode` = the final exit code (`null` when timed out or ended by a signal), cpu fields `null` when `cost` is `unavailable`. The report keeps `cost: null` for every CI-answered check.

- [ ] **Step 1: Write the failing tests** in `cost-cli.test.js`, spawning `verify.js` through the existing helpers (`runCli` in `cli-helpers.js`; env via `slotEnv` per Global Constraints) in a scratch git repo (`git init` in a temp dir, one commit):
  - `AC4.1: each locally run check appends exactly one line to the day's cost-log file` — two `--cmd` checks (`types=node -e 0`, `tests=node -e 0`) -> exactly two lines in `<git-common-dir>/claude-tweaks-test-costs/<today UTC>.jsonl`, each parses and carries `v, at, tool:'verify', event:'run', worktree, check, command, wallMs, cpuUserMs, cpuSystemMs, processStarts:null, exitCode`.
  - `AC4.2: the line parses as JSON and is under 4 KB with a 10,000-character command` — a check whose command is `node -e 0 #` plus 10,000 `x`; line bytes < 4096 and `command.length === 300`.
  - `AC6.1: outside a git repository the check runs, the report carries cost, and no log line is written and nothing throws` — scratch dir with no `.git`, `--git-dir` unset; `report.json` entry has `cost` (an object), no `claude-tweaks-test-costs` directory anywhere under the temp dir, exit 0.
  - `AC8.1: the printed table shows the CPU column for a run with two checks, one measured and one CI-answered` — reuse `ci-cli.test.js`'s fake-`gh` setup (`fakeGhEnv`) to answer one suite from CI; stdout contains the new header, a measured row with a `\d+\.\d` CPU cell, and `—` in the CI row; report `cost: null` for the CI check.
  - A retry test (reuse `cli-flaky-preexisting.test.js`'s fixture shape): a failing suite retried to a pass writes one log line whose `wallMs` equals the check's `durationMs` plus the attempt's, and `report.checks.<suite>.cost.cpuUserMs` equals the log line's `cpuUserMs` (both are the one summed figure); the unit-level sum itself is pinned by Task 3's `applyRetryResults` test.
  - `A CI-answered check with one local retry writes one cost-log line while report cost stays null` and `a CI-answered check with no local retry writes no cost-log line` — reuse `fakeGhEnv` to answer one suite from CI and force a retry attempt for it (the first through the `cli-flaky-preexisting.test.js` fixture shape); assert one line carrying the attempt's cpu figures and `report.checks.<suite>.cost === null`, then the no-retry variant has no line for that suite.
  - `testRuns`: a scratch `.claude-tweaks/verify-scope.json` with `checks.tests` map and `"testRuns": { "commands": [{ "run": "node --test" }] }` -> `report.testRuns` is `{ declared: true, uncoveredChecks: [...] }`; without the key -> `declared: null`.
  - Existing CLI tests whose header or whole-report assertions break are updated (not loosened) to the new header / `cost: null` / `testRuns` shape.
- [ ] **Step 2: Run** `node --test tests/bin-lib/verify/cost-cli.test.js` — Expected: FAIL.
- [ ] **Step 3: Implement** in `verify.js`: pass `measure: {}` to the `runChecks` call and through `retryHook`'s `runRetries` call (not to the adjudication `runOne`); read the raw `testRuns` with a small JSON read of `scopePath` (absent file or parse failure -> `undefined`, never throws) and pass `testRunsFor(raw, scopeDecl-or-raw checks.tests)` to `composeReport`; after results are final and before `writeReportAtomic`, loop the results (keying on "had local attempts or not CI-answered", not on `!check.ci`) and call `appendRunLine` with `commonDir` from `reads.locations(cwd)` and `worktree` from `canonicalRealpath(locations.toplevel)` (path-guard), wrapped so a log failure never changes the run's verdict or exit code. Add the CPU column and a `cpuCell(check)` helper beside `duration`.
- [ ] **Step 4: Run** `node --test tests/bin-lib/verify/cost-cli.test.js` and then each updated CLI test file in isolation (`node --test tests/bin-lib/verify/cli.test.js tests/bin-lib/verify/ci-cli.test.js tests/bin-lib/verify/cli-flaky-preexisting.test.js`) — Expected: PASS.
- [ ] **Step 5: Public-contract proof.** Run the diff against a second scratch clone at the build's merge base `753cdc067a` (no stash; never a linked worktree) and record the empty remainder.

Proof(public-contract): report.json stays additive — a real verify.js run in a scratch repo is diffed against the pre-change output with only the new cost and testRuns keys removed, and the updated pins in report.test.js and the CLI suites change only by those two additions.
- [ ] **Step 6: Source-scan check** — `node --test tests/path-guard-conformance.test.js tests/windows-hide-spawn-conformance.test.js tests/bin-lib/exit-code-conformance.test.js tests/bin-lib/cli-entry-conformance.test.js` — Expected: PASS (the new modules use `lstatType`/`canonicalRealpath`, spawn nothing).
- [ ] **Step 7: Commit** `Wire verify.js to measure, log and show check cost (refs #6627)`.

### Task 6: Documentation

**Files:**
- Create: `plugin/skills/test/test-cost.md`
- Modify: `plugin/skills/test/verification.md` (one sentence of under 250 B in "Reading the result", after the line-70 paragraph's end or beside the `suite-slots.md` pointer at line 50), `docs/plugin-structure.md` (the `test` row at line 209: add `test-cost.md` to the sub-file list with a one-line purpose; and the `plugin/bin/lib/verify/` and a new `plugin/bin/lib/test-cost/` module entry)
- Test: `tests/test-cost-docs-conformance.test.js`

**Interfaces:** Produces the doc text the conformance test pins.

- [ ] **Step 1: Prose-pin discovery** (Moved-prose and Prose-held pin checks; record the output): `git grep -n -F -e 'suite-slots.md' -- tests plugin docs` and `grep -ln 'plugin-structure' tests/*.test.js tests/bin-lib/*.test.js`; every suite that reads the `test` row or enumerates `plugin/skills/test/*.md` is run in Step 5. Byte check: `wc -c plugin/skills/test/verification.md` before and after — Expected: after <= 52,500 (RAIL_BYTES, `plugin/bin/lib/skill-audit/budgets.js`), headroom recorded.
- [ ] **Step 2: Write the failing test** (`test-cost-docs-conformance.test.js`, modeled on `tests/verify-local-runs-docs-conformance.test.js` using `missingFactsOf` / `assertEachPatternGoesRed`): `test-cost.md` states `cost`, `cpuUserMs`, `cpuSystemMs`, the `unavailable` values (`no POSIX shell`, `killed`), the lower-bound caveat, the numeric-exit re-raise divergence (an explicit `exit` of an allowlisted 128+n status, or on a bash `/bin/sh` a compound command whose final child dies by an allowlisted signal, reads as a signal death), `claude-tweaks-test-costs`, the 30-day retention, the retry-sum rule, `testRuns`, `uncoveredChecks`, the CPU column; `verification.md` names `test-cost.md`; `docs/plugin-structure.md`'s test row lists `test-cost.md`. Each fact's pattern goes red when mutated in memory.
- [ ] **Step 3: Run** `node --test tests/test-cost-docs-conformance.test.js` — Expected: FAIL.
- [ ] **Step 4: Write** `test-cost.md` (frontmatter-free sub-file like `suite-slots.md`: a one-sentence "Read when" lead, then the report fields, the log line and its reader rules, the retention rule, the lower-bound and Windows caveats) and the two small edits.
- [ ] **Step 5: Run** the new test, then `node --test tests/verify-local-runs-docs-conformance.test.js tests/bin-lib/verify/snippet-conformance.test.js` and the skill-audit suites for a changed skill directory (`tests/bin-lib/skill-audit/house-structure.test.js tests/bin-lib/skill-audit/context-cost.test.js`) — Expected: PASS.
- [ ] **Step 6: Retirement-style sweep of descriptive prose** (Behavior-change sweep): `git grep -n -i -e 'one table row per check' -e 'Duration from durationMs' -e '| Check | Status | Duration' -- plugin docs tests` — each hit is updated for the CPU column or classified no-change in the build notes.
- [ ] **Step 7: Commit** `Document check cost in the verify report and the cost log (refs #6627)`.

## Final verification (after Task 6)

- [ ] Run the impact-selected suite via `npm test > scratch-file 2>&1` (redirect to a file), then re-run any failing file alone; CI runs the whole suite.
- [ ] Report any step not run, with the reason; do not report a pass from an unrun suite.

## Re-validation at build (2026-12-05, base 753cdc067a)

- Call sites re-checked: `verify.js` `trackedRunOne` line 949, `runRetries` line 988, `runChecks` line 1130, adjudication `runOne` line 1208, `composeReport` line 1428, table header line 1684; `run.js` `runOne` line 119, `runChecks` line 255; `flaky.js` `applyRetryResults` line 51, `runRetries` line 61. `baseline.js` lines 571/634 call `runOne` for adjudication reruns and get no `measure`.
- `path-guard/index.js` exports `lstatType` and `canonicalRealpath`; `git-reads.js` exports `createGitReads`.
- `verification.md` is 52,207 B (293 B headroom); `docs/plugin-structure.md` test row is line 209.

## Self-review notes

- Spec coverage: Deliverables 1-6 map to Tasks 1, 2, 5, 4, 5, 6; AC clauses per the map above. Red-team items are settled in "Decisions settled".
- Non-Goals untouched: `processStarts` is written `null`; no `timing.json` change; no typed-run measurement.
