# Test path and ct-test-run Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One path every test run takes (`ct-test-run -- <command>`, and `verify.js` for gate checks): classify, take a slot in the run's lane, bound workers, start, append a cost line.

**Architecture:** `plugin/bin/lib/test-runs/path.js` owns the eight steps; `classify.js` is pure; `test-run.js` and the `ct-test-run` launcher are thin entries; `verify.js` calls the same path function inside the slot it holds. The slot library gains a wait limit; #5761's wait log gains an `unslotted` event.

**Tech Stack:** Node 18+ CommonJS, POSIX sh launcher, `node --test`.

**Spec:** record #6629 (`/var/folders/3_/yhpy3n5s7lqbrwkb0t0k57pw0000gn/T/ct-session-0f670f24-7029-4240-bc3f-f8818db362f3/specify-plan-body-6629.md`) and the order's `docs/superpowers/specs/2026-12-05-local-machine-cost-in-every-repository/design.md` ("The commands and the path", "The classifier"), `storyboard.md` for exact answer text.

## Global Constraints

- Lock-file names and the ticket JSON shape in `plugin/bin/lib/suite-slot.js` are frozen (`slot-<i>.lock`, `slot-<i>.reclaim`, `ticket-<seq>.json`, `subset/`, `{ pid, startedAt, cwd, slots? }`); a run in flight on the previous release reads them.
- `CT_TEST_SUITE_SLOT_HELD=1` is trusted as inherited, as `holdSlot` trusts it; the path adds no holder check.
- The path prints nothing after the runner; the cost line is written, never printed.
- No self-ended wait for a non-quick run: it waits until it has a slot (Claude Code backgrounds a timed-out foreground call and the run keeps its queue place).
- Quick wait limit is 20 seconds; not-declared exit code is 2; mode of `plugin/bin/ct-test-run` is 100755, LF.
- `suite-slot-test-env` skill (verbatim rule): slot tests that inherit `process.env` prove nothing, because `tools/run-tests.js` sets `CT_TEST_SUITE_SLOT_HELD=1` for its children — "build every child environment with `slotEnv(dir, extra)`", bound a hang with the spawn's `timeout` and `SIGKILL`, never assert elapsed time.
- `gh-api-module-pattern` CLI wrapper contract (verbatim): "Logic lives in an exported `run(argv, deps)`; every side effect ... goes through `deps` so tests inject fakes." `run` returns an integer exit code or a Promise of one; the script entry is the file's last statement `if (require.main === module) process.exitCode = run(process.argv.slice(2), realDeps);`; no `process.exit()`, `process.chdir()` or write to `process.env` above the guard or in anything `run` calls; relative paths resolve against `deps.cwd()`.
- `bin-source-scan-conformance` / Source-scan lint: under `plugin/bin/` use `plugin/bin/lib/path-guard` (`lstatType`, `resolveWithin`) instead of bare `fs.existsSync`/`fs.realpathSync`; every `spawn`/`execFile` call carries `windowsHide: true` (`tests/windows-hide-spawn-conformance.test.js`).
- `windows-checkout-test-parity`: take `platform`/`env` as parameters; pin exact strings; the launcher test is POSIX-only (`{ skip: process.platform === 'win32' }`); display paths go through `toPosix`.
- Byte-pin: `plugin/skills/test/test-runs.md` does not exist in this checkout (#6626 creates it). Before editing, `wc -c` it against `RAIL_BYTES` in `plugin/bin/lib/skill-audit/budgets.js` and record the headroom in the commit message; the addition is about 1.5 KB.
- Expand-contract: `CT_TEST_RUN_ENTRY` and the `run`/`answer` cost-line fields are new contracts; nothing existing is renamed or removed, so no removal condition is owed.

## Assumed interfaces (read these first — none exists at aeab601cb)

#6626, #6627 and #5761 have not landed in this checkout. Task 4 step 1 reads the landed modules and fixes any name below that differs; a name that differs is renamed in this plan's call sites, never wrapped.

| Assumed | From | Shape |
|---|---|---|
| `readDeclaration(root)` | `plugin/bin/lib/test-runs/declared.js` (#6626) | returns `{ commands, files, workerEnv, ignore, ... }` or `null` when the key is absent/false |
| `matchCommand(declaration, words)` | same | longest declared `run` that is a token-boundary prefix of `words` (`npm test` does not match `npm test:perf`); returns `{ entry, rest }` or `null` |
| `declaredTestFiles(root, declaration)` | same | root-relative POSIX paths matching the `files` globs |
| `appendCostLine(line, deps)`, `readCostLines({ sinceMs }, deps)` | `plugin/bin/lib/test-cost/log.js` (#6627) | append-only writer; reader returns parsed lines, throws or returns `[]` on an unreadable log |
| `measureRun({ argv, env, cwd, spawn })` | `plugin/bin/lib/test-cost/measure.js` (#6627) | starts the command with inherited stdio; resolves `{ exitCode, wallMs, cpuUserMs, cpuSystemMs, processStarts, perFile }` |
| wait-log writer | #5761, `plugin/bin/lib/suite-slot.js` | writes `queued`/`acquired`/`released` v1 lines to `<slot base>/waits/<UTC day>.jsonl` with fields `v,event,at,queuedAt,lane,limit,files,pattern,tool,pid,cwd`. **Probed: it emits a fixed event set, it does NOT take a caller-supplied event name** (record #5761, "Wait log" deliverable and Data / API Surface). `unslotted` is therefore added to it by Task 1. |

## Decisions that close the spec's open points

- **Unslotted quick run** (after the 20 s limit): starts with no slot; still sets `CT_TEST_SUITE_SLOT_HELD=1` (so nested runner calls never wait on a slot this run does not hold), `CT_TEST_RUN_ENTRY=test-run`, and the worker bound `workerCap(cores, slots)`; its cost line records `lane: "quick"` (the lane it asked for; the wait log's `unslotted` line is the record that no slot was held).
- **Red-team point settled at planning (environment of an unslotted quick run)**: the environment is exactly the one stated under "Unslotted quick run" above: `CT_TEST_SUITE_SLOT_HELD=1` is set, so the worker bound comes from `workerCap(cores, slots)` with the repository's configured slot count, not from a held slot. Task 4's `a unslotted quick run still sets HELD, entry and workers and logs lane quick` test asserts all three variables in the child.
- **Wait-limit option**: `acquireSlot({ ..., maxWaitMs })`, milliseconds, default unset (unbounded). On expiry it removes its own ticket (the existing `finally`) and returns `null`. `holdSlot({ ..., maxWaitMs })` then returns `{ timedOut: true, waitedMs, release() {} }`; only the path passes `maxWaitMs`, so `verify.js`'s `if (hold)` logic is unchanged. If #5168 has landed with its own bounded-wait option, reuse its name and unit instead and do not add a second.
- **Whole suite** classification takes the `full` lane and runs; only the step-4 answer and hint are release two.
- **Lane map**: `quick` scope -> `quick` lane; `subset` and `unknown` -> `subset`; `whole` -> `full`.
- **Cost-line `scope` values**: `quick`, `subset`, `whole`, `unknown`.
- **Classifier option rule**: an argument starting with `-` is an option; a bare word immediately after an option without `=` is that option's possible value and names nothing, unless it is an existing file or directory (which names its test files "wherever it stands"); any other bare word names every declared test file whose root-relative path contains it. When nothing is named: no arguments or options only is `whole`, except a `picksFiles` command, which is `unknown`; any bare word present is `unknown`. Existing-path arguments resolve against the command's `from` folder (root-relative) or the call's folder.
- **Slow-file data source**: cost-log lines with `tool: "test-run"`, `event: "run"`, `scope: "quick"`, `fileCount: 1`, `files[0]` equal to the file, `at` within the last two days, last five by `at`, median of `wallMs` (even count: mean of the two middle values), over 30000 ms. Fewer than one line, or an unreadable log, fails open to quick. Any one slow file among the named files demotes the whole run to `subset` and yields the reason line.
- **Gate owns the line for gated checks** through the shared path function (`runDeclaredCheck`), with `CT_TEST_RUN_ENTRY=verify`; the check's generic cost column (#6627) is not written a second time for that check.
- **Launcher reachability**: called by full path or through a `PATH` the hook part sets; this part does neither.

## Review Focus

- A declared command typed with a trailing option and no file (`--bail`) must be `whole`, and `picksFiles` with options only `unknown`, never a silent quick.
- `ct-test-run` run from a subdirectory or a worktree: the declaration read is that checkout's, root found through git, not the process cwd.
- A cost-log line from a killed or signalled child: the slot is released and one `run` line still appears with the signal's exit code.
- A test file path containing spaces or glob characters passes through `via` argv unsplit.
- A stale `CT_TEST_SUITE_SLOT_HELD=1` in the shell makes the run start as typed with no line (accepted contract; pinned by AC3).

---

### Task 1: Wait limit and the `unslotted` wait-log event

**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/suite-slot.js` (`acquireSlot`, header stable-name list, the #5761 wait-log writer)
- Modify: `plugin/bin/lib/verify/slot.js` (`holdSlot`, plus a lane `'quick'` pass-through if #5761 did not already accept it)
- Test: `tests/bin-lib/verify/slot.test.js`, `tests/bin-lib/suite-slot-wait-limit.test.js` (new)

**Interfaces:**
- Produces: `acquireSlot({ ..., maxWaitMs? }) -> lockPath | null`; `holdSlot({ ..., maxWaitMs? }) -> hold | { timedOut: true, waitedMs: number, release(): void } | null`; wait-log function `appendUnslotted({ base, lane, limit, files, pattern, tool, pid, cwd, queuedAt, waitedMs })` writing `{"v":1,"event":"unslotted","at":...,"queuedAt":...,"waitedMs":...,"lane":...,"limit":...,"files":...,"pattern":...,"tool":...,"pid":...,"cwd":...}` through #5761's single-append, never-throws path.

- [ ] **Step 1: Read the landed #5761 writer** (`git grep -n "waits" plugin/bin/lib/suite-slot.js`). Record the writer's real export name and whether `quick` is an accepted lane; adjust the interface above to it. If #5761 has not landed, stop with NEEDS_CONTEXT.
- [ ] **Step 2: Write failing tests** in `tests/bin-lib/suite-slot-wait-limit.test.js`, using fake `now`/`sleep`/`isAlive` as `tests/bin-lib/verify/slot.test.js` does: `test('acquireSlot returns null after maxWaitMs and removes its ticket')` (hold the lock with a live fake pid; assert `null`, no `ticket-*.json` left, holder's lock untouched); `test('acquireSlot without maxWaitMs keeps waiting')` (a fake `sleep` that releases the holder on the third poll gets the lock); `test('holdSlot returns timedOut with a no-op release and leaves the env untouched')` (assert `env.CT_TEST_SUITE_SLOT_HELD` still undefined); `test('appendUnslotted writes one v1 line with event unslotted and the fields above')`; `test('a failed unslotted write never throws')` (make `waits` a regular file). Each guard has an isolating input: the ticket-removal test fails if the `finally` is bypassed on timeout; deleting the `maxWaitMs` check turns the first test red.
- [ ] **Step 3: Run test to verify it fails**

Run: `node --test tests/bin-lib/suite-slot-wait-limit.test.js`
Expected: FAIL (`maxWaitMs` ignored / `appendUnslotted` undefined).
- [ ] **Step 4: Implement** `maxWaitMs` in `acquireSlot` (compare `now() - startMs` after each poll sleep; return `null` from inside the `try` so the ticket `finally` runs) and in `holdSlot` (pass through; on `null` return the timed-out object); add `appendUnslotted` beside the #5761 writer and list `unslotted` among its documented events. No change to lock or ticket files.
- [ ] **Step 5: Run** the new file plus `node --test tests/bin-lib/verify/slot.test.js tests/bin-lib/verify/cli-slot.test.js tests/bin-lib/verify/cli-slot-queue.test.js tests/bin-lib/verify/cli-slot-signals.test.js` — expect PASS. Also `git grep -n -F "holdSlot(" -- tests plugin tools` and list every caller (verify.js, `tools/run-tests.js` if it uses `acquireSlot`): none passes `maxWaitMs`, so none changes.
- [ ] **Step 6: Commit** `Add a wait limit to the suite-slot queue and an unslotted wait-log event — for the quick run of #6629`

### Task 2: The classifier

**Files:**
- Create: `plugin/bin/lib/test-runs/classify.js`
- Test: `tests/bin-lib/test-runs/classify.test.js`

**Interfaces:**
- Produces: `classify({ words: string[], entry: { run, picksFiles?, from? }, testFiles: string[], exists: (p: string) => 'file'|'dir'|null }) -> { scope: 'quick'|'subset'|'whole'|'unknown', files: string[], reason: string|null }`; `laneOf(scope) -> 'quick'|'subset'|'full'`. `words` are the arguments after the declared `run`. `reason` is non-null only when something was named and the run is not quick (the one line the path prints).

- [ ] **Step 1: Write failing tests**, one per AC5 case, named with clause ids: `test('AC5.1: one named file is quick')`, `test('AC5.2: four named files is quick')`, `test('AC5.3: five of ten is subset')`, `test('AC5.4: all files is whole')`, `test('AC5.5: -t pattern a.test.js is quick, the pattern after an option names nothing')`, `test('AC5.6: a bare picksFiles command is unknown')`, `test('AC5.7: a bare other command is whole')`, `test('AC5.8: a word naming no declared test file is unknown')`, `test('AC5.9: a directory names the files under it')`, and extra cases: `--opt=val a.test.js` is quick, boolean `--bail` then an existing file names that file (quick), `picksFiles` with options only is unknown, options-only other command is whole, a substring word names every file containing it, `from` folder resolution. Add `test('laneOf maps scopes to lanes')`. Deleting the option-value guard turns `-t pattern a.test.js` red (the word would match zero files and flip to unknown only if it names nothing — pin with a pattern that is a substring of two other files, expect quick on one file).
- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/bin-lib/test-runs/classify.test.js`
Expected: FAIL (module missing).
- [ ] **Step 3: Implement** `classify` and `laneOf` by the "Classifier option rule" decision; pure, no fs (`exists` injected), POSIX paths.
- [ ] **Step 4: Run** the file — expect PASS.
- [ ] **Step 5: Commit** `Add the test-run classifier — quick, subset, whole suite or unknown`

### Task 3: The slow-file rule

**Files:**
- Modify: `plugin/bin/lib/test-runs/classify.js` (export `demoteSlow`)
- Test: `tests/bin-lib/test-runs/classify.test.js`

**Interfaces:**
- Consumes: `readCostLines` shape from the assumed-interfaces table.
- Produces: `demoteSlow({ result, lines, nowMs }) -> result` — a `quick` result becomes `{ scope: 'subset', reason }` when any named file's median is over 30000 ms; other scopes pass through; `lines` of `null`/`undefined` (unreadable log) returns `result` unchanged.

- [ ] **Step 1: Write failing tests** with real-writer lines: build the lines by calling the real `appendCostLine` into a temp cost-log dir and reading them back with `readCostLines` (never hand-written JSON). `test('AC6.1: runs of 40, 45 and 50 s demote to subset and give a reason')`, `test('AC6.2: runs of 5, 6 and 50 s stay quick')`, plus: lines older than two days are ignored, only the last five count, a line with `fileCount: 2` is ignored, an unreadable log (`null`) stays quick, an even count uses the mean of the middle two. Deleting the `fileCount === 1` filter turns the `fileCount: 2` test red.
- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/bin-lib/test-runs/classify.test.js`
Expected: FAIL (`demoteSlow` undefined).
- [ ] **Step 3: Implement** `demoteSlow`.
- [ ] **Step 4: Run test to verify it passes**

Run: `node --test tests/bin-lib/test-runs/classify.test.js`
Expected: PASS.
- [ ] **Step 5: Real-input probe**: after #6627 has written real cost lines on this machine, run `demoteSlow` over `readCostLines` of the real `<git-common-dir>/claude-tweaks-test-costs/` and record the printed scope and count; pair it with `jq -s '[.[]|select(.tool=="test-run" and .event=="run" and .scope=="quick" and .fileCount==1)]|length' <day>.jsonl` and reconcile the two counts. If the log is empty, record that the probe was shape-only.
- [ ] **Step 6: Commit** `Add the slow-file rule — a quick run of a slow file takes the subset lane`

### Task 4: The path and its entry

**Review risk:** high

**Files:**
- Create: `plugin/bin/lib/test-runs/path.js`
- Create: `plugin/bin/test-run.js`
- Test: `tests/bin-lib/test-runs/path.test.js`

**Interfaces:**
- Consumes: Task 1 (`holdSlot` with `maxWaitMs`, `appendUnslotted`), Tasks 2-3, the assumed #6626/#6627 interfaces.
- Produces: `runTestPath({ words, root, cwd, env, entry: 'test-run'|'verify', slotsHeld?: boolean, deps }) -> Promise<number>` (the command's exit code; 2 when not declared); `runDeclaredCheck({ command, root, cwd, env, deps }) -> Promise<{ exitCode, scope, lane, costLine }>` for the gate, which never takes a slot; `run(argv, deps)` and `realDeps` in `test-run.js` (argv `['--', ...command]`; exit 2 and the not-declared answer on an undeclared command; usage error exit 64 without `--`).

- [ ] **Step 1: Read the landed #6626/#6627/#5761 modules**; correct the assumed names. Resolve `root` with `git rev-parse --show-toplevel` from `deps.cwd()`, through the injectable runner.
- [ ] **Step 2: Write failing tests** against a fixture repository in a temp dir with a declaration and fake test files, spawning the real entry with `slotEnv(dir, extra)`; command is a small `node -e` script that prints args and env. Tests: `test('AC1.1: runs the command, passes exit code and output, appends one run line scope quick fileCount 1')` (also assert nothing printed after the command's output); `test('AC2.1: undeclared command starts no process, prints not-declared, exits 2, appends one answer line')`; `test('AC3.1: held slot runs as typed with no slot dir, no worker variables, no cost line')`; `test('AC4.1: a quick run behind a held lane starts unslotted after the injected limit and logs one unslotted line')` (limit injected through `deps.quickWaitMs`; hold the lane with a live pid; bound hangs with spawn `timeout` and `SIGKILL`); `test('AC4.2: a subset run behind a held lane is still waiting after the limit and printed exactly one wait line')` (kill after a deadline; assert stderr count of `waiting for a test-suite slot`); `test('AC7.1: via is started with {workers} filled and typed args after it, workerEnv set to the same bound')`; `test('AC8.1: child sees CT_TEST_RUN_ENTRY=test-run')`; `test('AC9.1: runDeclaredCheck appends one line with the classifier scope and takes no second slot')` (env `CT_TEST_SUITE_SLOT_HELD=1`, entry `verify`, assert `CT_TEST_RUN_ENTRY=verify` in child and slot dir untouched); `test('a caller-set worker variable wins')`; `test('a unslotted quick run still sets HELD, entry and workers and logs lane quick')`; `test('AC4.3: a real SIGTERM to the entry forwards to the child, appends one run line with exit code 143, and leaves no slot-*.lock')` (real process: spawn the entry with `slotEnv(dir, extra)` and a long-sleeping `node -e` child, wait for the child's start marker, send SIGTERM to the entry, bound with spawn `timeout` and `SIGKILL`; assert exit code 143, one `run` line, lock gone; deleting the path's own signal listener turns it red, because `holdSlot`'s handler then exits before the line is written); `test('a throwing readCostLines fails open to quick')` (inject a `readCostLines` that throws, as an unreadable cost log does; assert the run starts as `quick` and a `run` line is still written; deleting the try/catch turns it red because the throw aborts the run). AC4.1's guard is isolated by a quick run; deleting `maxWaitMs` turns it into a hang that the `SIGKILL` timeout turns red.
- [ ] **Step 3: Run test to verify it fails**

Run: `node --test tests/bin-lib/test-runs/path.test.js`
Expected: FAIL.
- [ ] **Step 4: Implement** `runTestPath` in the spec's step order: declaration -> not-declared answer (exit 2, `answer` line with `answer: "not-declared"`) -> `HELD=1` bypass -> `classify` + `demoteSlow` (read the log with `readCostLines` inside try/catch and map a throw to `null`, which `demoteSlow` treats as an unreadable log and keeps quick; never let the throw abort the run) + print the reason line -> `holdSlot` in `laneOf(scope)` with the repository's slot count (`resolveSuiteSlots`, same sources as `verify.js`), `maxWaitMs: 20000` only for `quick` -> on `timedOut` call `appendUnslotted` -> set env per the decisions (`workerCap(cores, slots)`; fill `{workers}` in `via`; `workerEnv` variables only when the caller has not set them) -> `measureRun` with inherited stdio -> release -> append the `run` line with the fields in the spec's step 8 (`build` from the plugin version, `command` cut at 300) -> return the exit code. **Signalled run:** it still writes its `run` line. `holdSlot` (read at `plugin/bin/lib/verify/slot.js`) offers a `beforeRelease(signal)` seam, but it is synchronous and, when `holdSlot`'s own handler is the last listener for the signal, `holdSlot` releases the slot and calls `proc.exit(128+n)` straight after it, before `measureRun` returns, so the seam cannot wait for the child. The path therefore registers its own SIGINT/SIGTERM/SIGHUP listener before calling `holdSlot` (so `holdSlot`'s handler is never the last listener and does not exit) and removes it after release. The listener only forwards the signal to the child (captured by wrapping `deps.spawn`) and records `128+n`; `measureRun` resolves when the child exits, and the one normal path then appends the `run` line with exit code `128+n` and releases the slot (`hold.release()`, which also removes `holdSlot`'s handlers, so the process ends naturally with that exit code and no `process.exit()` call). One release path only. `runDeclaredCheck` runs steps 3 and 6-8 without a slot, using `CT_TEST_RUN_ENTRY=verify`. Use `path-guard` for fs checks.
- [ ] **Step 5: Run** the file — expect PASS. Run `node --test tests/path-guard-conformance.test.js tests/windows-hide-spawn-conformance.test.js` (and the CLI-wrapper conformance suite found by `git grep -l "cli-wrapper" tests`) — expect PASS.
- [ ] **Step 6: Commit** `Add the test path and its entry — classify, slot, bound, run, record`

### Task 5: The launcher

**Files:**
- Create: `plugin/bin/ct-test-run` (mode 100755)
- Modify: `plugin/.gitattributes` (add `bin/ct-test-run text eol=lf`)
- Test: `tests/bin-lib/test-runs/ct-test-run-launcher.test.js`

**Interfaces:**
- Produces: `ct-test-run [args...]` finds node (`command -v node`, then the first line of `$HOME/.claude-tweaks/node-path`, then the same well-known installs as `plugin/bin/hooks.sh` in its order) and `exec`s `test-run.js` with the arguments; with no node it prints `ct-test-run: node was not found — nothing ran.` to stdout and exits 127.

- [ ] **Step 1: Write failing tests** (POSIX only): `test('AC10.1: the launcher is tracked as mode 100755')` (`git ls-files -s plugin/bin/ct-test-run` in the repo root via the injectable runner; skip when not in a git checkout); `test('AC10.2: with a PATH holding no node and no saved node path it exits non-zero with the nothing-ran line')` (`PATH` set to an empty temp dir, `HOME` to an empty temp dir, `CLAUDE_TWEAKS_NODE_CANDIDATES` set empty as `hooks.sh` allows — copy that seam); `test('the launcher passes arguments and the exit code through')`. Use a launcher that reads the candidates list the same way `hooks.sh` does.
- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/bin-lib/test-runs/ct-test-run-launcher.test.js`
Expected: FAIL (launcher missing).
- [ ] **Step 3: Implement** the launcher by copying `hooks.sh`'s node-finding rungs (POSIX sh, no `[[`, no arrays, no `local`) with its no-node branch replaced by the printed line and `exit 127`. **Step 4:** `chmod 755 plugin/bin/ct-test-run` and `git add --chmod=+x` at commit time.
- [ ] **Step 5: Run** the file — expect PASS; then `git ls-files -s plugin/bin/ct-test-run` prints `100755`.
- [ ] **Step 6: Premise record**: the plugin's packaging keeps the executable bit — confirmed at planning: the installed marketplace cache (`~/.claude/plugins/cache/claude-tweaks-marketplace/claude-tweaks/6.186.0/bin/`) lists `-rwxr-xr-x` for the ten 100755 `.js` files and `-rw-r--r--` for `hooks.sh` (100644); the mirror is a `git-subdir` source at a sha, so git modes survive. At build, re-run `ls -l` on `bin/ct-test-run` in an installed copy once released.
- [ ] **Step 7: Commit** `Add the ct-test-run launcher — finds node as the hook launcher does`

### Task 6: The gate's second entry

**Files:**
- Modify: `plugin/bin/verify.js` (the check spawn path around `holdFor`, line ~942, and the checks hold, line ~1128)
- Test: `tests/bin-lib/verify/cli-test-path.test.js` (new); existing `tests/bin-lib/verify/cli-slot*.test.js` re-run

**Interfaces:**
- Consumes: `runDeclaredCheck`, `matchCommand`. A check is gated through the path when its command's leading words are a token-boundary match of a declared `run`; every other check is untouched.

- [ ] **Step 1: Read** `plugin/bin/verify.js` around the check spawn (`runChecks`/`runOne`) and the #6627 cost column code; list where a check's command is started and where its cost is recorded, so the declared case replaces the spawn without a second cost write. Modify only those sites.
- [ ] **Step 2: Write failing test** `test('AC9.2: a gated declared check appends one cost line with the classifier scope and no second slot is taken')` using `slotEnv`, a fixture repository with a declaration, and the real writer; plus `test('a check with a non-declared command takes today's path')` and `test('npm test:perf is not a prefix match of the declared npm test')`.
- [ ] **Step 3: Run test to verify it fails**

Run: `node --test tests/bin-lib/verify/cli-test-path.test.js`
Expected: FAIL.
- [ ] **Step 4: Implement** the declared-check branch with `CT_TEST_RUN_ENTRY=verify`, inside the slot already held (the path function never calls `holdSlot` for this entry).
- [ ] **Step 5: Run** the new file and `node --test tests/bin-lib/verify/cli-slot.test.js tests/bin-lib/verify/cli-slot-queue.test.js tests/bin-lib/verify/cli-slot-signals.test.js tests/bin-lib/verify/slot.test.js` — expect PASS. Dependency-caller check: `git grep -l "verify.js" -- tests` and run each listed file that spawns `verify.js` with a declared fixture.
- [ ] **Step 6: Commit** `Route declared verify checks through the test path — same via, worker bound, classifier and cost line`

### Task 7: The command's reference and the whole-branch proof

**Files:**
- Create: `plugin/skills/test/test-runs.md` (absent at aeab601cb; #6626 creates it. If #6626 has landed it by build time, add the `ct-test-run` section to the landed file instead of creating one. Content: what `ct-test-run` does, exit codes 2 and non-zero, `CT_TEST_SUITE_SLOT_HELD` and `CT_TEST_RUN_ENTRY` for a repository's own runner)
- Modify: `docs/plugin-structure.md` (the one-line entries for `test-run.js`, `ct-test-run`, `lib/test-runs/`)

- [ ] **Step 1:** write the reference text; `wc -c plugin/skills/test/test-runs.md` before and after, against `RAIL_BYTES`; record the headroom.
- [ ] **Step 2: Prose-pin check**: `git grep -n -F -e "test-runs.md" -e "CT_TEST_RUN_ENTRY" -- tests plugin docs` and list every hit; re-point any conformance test whose pinned phrase moved.
- [ ] **Step 3: Public-contract proof** (written into the commit body):

Proof(public-contract): the launcher's mode is asserted by AC10.1 (git ls-files -s shows 100755) and the node-less launcher run exits non-zero with the nothing-ran line; CT_TEST_RUN_ENTRY and the run/answer cost-line fields are additive and read by no shipped reader, and lock-file names and ticket JSON are unchanged (Task 1's tests leave slot-*.lock and ticket-*.json handling alone).
- [ ] **Step 4: Sweep**: `git grep -n -i -e 'unbounded wait' -e 'CT_TEST_RUN_ENTRY' -e 'ct-test-run' -- plugin docs tests` — list each hit as changed or no-change.
- [ ] **Step 5: Full suite**: `npm test -- --full > "$SCRATCH/full.txt" 2>&1` (redirect to a file), then read the failing files; re-run any failure in isolation before concluding.
- [ ] **Step 6: Commit** `Document ct-test-run and the test path`

## Spec coverage

AC1.1 Task 4; AC2.1 Task 4; AC3.1 Task 4; AC4.1 and AC4.2 Task 4 (limit mechanism Task 1); AC5.1 Task 2; AC6.1 and AC6.2 Task 3; AC7.1 Task 4; AC8.1 Task 4 and Task 6; AC9.1 Task 4; AC9.2 Task 6; AC10.1 and AC10.2 Task 5.
Waived tools/run-tests.js: read by Task 1 step 5 as an `acquireSlot` caller; the spec's Non-Goals exclude editing it.
Waived .claude/skills/gh-api-module-pattern/cli-wrapper-contract.md: read by Task 4 step 4 for the entry contract; quoted under Global Constraints.
