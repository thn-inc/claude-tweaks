# ps-dependent tests under the engine's test sandbox Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the whole suite pass on macOS under the engine's Seatbelt test profile, where `/bin/ps` is refused with EPERM, without touching the profile.

**Architecture:** Every lane-held child test currently holds the lane under the *test runner's* pid (`holdCall({ shellPid: process.pid })`), so the child can find the hold only through the ancestor walk, which needs `ps`. `findHoldingEntry` already puts the looking pid itself in the chain, so a hold that names the child's own pid needs no process listing. A new `runHeld` method on the lane fixture spawns the child, holds its pid at once and collects the result; the lane-held tests use it. The one test whose point is the real `ps` read moves, unchanged, to its own `*-real-ps.test.js` file listed in `tests/sandbox-refused-suites.txt` (the repo's #6489/#6752 convention), so the card's command leaves it out and CI still runs it.

**Tech Stack:** Node 20+ `node:test`, `child_process.spawn`.

**Spec:** `.claude-tweaks/pipelines/2026-12-10T223804-spec-6945/work/6945-spec.md` (record #6945)

Scope keywords: holdCall({ shellPid: process.pid

## Global Constraints

- Never change `plugin/bin/lib/engine/sandbox.js` (AC4), and no production module under `plugin/bin/` changes behavior (AC5): this is a tests-only change.
- The engine's command is the card's, not `npm test`: `tests.affected` = `npm test -- --exclude-from tests/loopback-suites.txt --exclude-from tests/sandbox-refused-suites.txt`; `tests.baseline` = `npm test -- --full --exclude-from tests/loopback-suites.txt --exclude-from tests/sandbox-refused-suites.txt` (`.claude-tweaks/project-card.yml`).
- Engine harness for any check "as the engine's Test step runs it": `node /var/folders/3_/yhpy3n5s7lqbrwkb0t0k57pw0000gn/T/ct-session-764135f8-012b-4e86-9457-85ca0c156d55/engine-harness.js <label> worktree-record-6945 '<command>'`. It clones the *committed* branch into a 117-char engine-shaped item folder and runs `plugin/bin/lib/engine/worker.js` `runTestCommand` under the Seatbelt test profile, printing `totals` and `not ok` lines as JSON. Commit before running it. Use a label of your own (`t1`, `t2`, …); never `base` or `final`, which the controller uses.
- Quoted from `.claude/skills/machine-lane-tests/SKILL.md`, verbatim:
  - "4. **Stop every process the test starts by what the test holds.** A real watcher ends its shell search when its call marker (`{CT_LANE_TMP}/calls/{tool_use_id}`) is removed, so a test stops it by unlinking the marker; a stand-in session is stopped by the pid the test captured, in a `finally` (`tests/hooks-lane-recording.macos.test.js`). Never stop by name: `pkill` and `killall` reach every session's processes."
  - "6. **A test that runs the real `/bin/ps` is refused in the engine's Test sandbox** (`spawnSync /bin/ps EPERM`, #6933). Inject the process list where the code takes one (`listProcesses`), and list a suite that must keep the real `ps` in `tests/sandbox-refused-suites.txt`."
- Quoted from `.claude/skills/suite-slot-test-env/SKILL.md`, verbatim: "Pass `lane.env` in `slotEnv`'s `extra` so it wins over the never-created defaults, and wrap the result in `laneChildEnv`, which deletes `CI` and `CLAUDE_CODE_REMOTE` (either forces the lane off, `plugin/bin/lib/lane/mode.js`): `laneChildEnv(slotEnv(dir, { ...lane.env, ...extra }))`"
- Project scope rule: "Commit tests only where the task asks for them or the repo already keeps tests for this kind of change, sized like the neighboring test files; scratch checks stay scratch. Touch only what the task requires — a pre-existing bug you notice is a follow-up to report, not a fix to fold in, unless the task cannot work without it. Don't reformat or "improve" adjacent code; edit in place rather than rewrite when the result is the same."
- Tests keep their existing names (they carry #6860's AC ids). This plan's own AC coverage is in the map below.

## Spec coverage map

| Spec AC | Covered by |
|---|---|
| AC1.1 (whole suite passes under the profile, via runTestCommand) | Task 4 (controller's engine harness run, logged as AC evidence) |
| AC1.2 (totals quoted in the PR body, fail 0) | Task 4 |
| AC2.1 (a test that needs a real process list says so: stated reason when ps is refused) | Task 3, the `# refused: setuid ps — …` entry and `tests/engine-refused-list.test.js` |
| AC2.2 (runs as today where ps works; CI runs it) | Task 3 (CI names no exclusion list, pinned by engine-refused-list's AC8.1) |
| AC3.1 (lane-held tests prove the path without host ps) | Tasks 1 and 2 |
| AC3.2 (run and pass under the profile, none skipped) | Tasks 1, 2 and 4 |
| AC4.1 (sandbox.js unchanged) | Task 4 (`git diff origin/main...HEAD -- plugin/bin/lib/engine/sandbox.js` empty) |
| AC5.1 (no production behavior change) | Task 4 (`git diff --stat origin/main...HEAD -- plugin/` empty) |
| AC1.3 (a plain npm test does not count) | Task 4 Step 3 (runTestCommand harness only) |
| AC1.4 (totals quoted in the PR body, fail 0) | Task 4 Step 4 |
| AC2.3 (runs as today where ps works) | Task 3 Step 5 (the moved case runs locally, unsandboxed) |
| AC2.4 (CI runs it, not skipped) | Task 3 (engine-refused-list's AC8.1: CI names no exclusion list) |
| AC3.3 (none of the lane-held tests is skipped) | Tasks 1 and 2 (no skip added; harness `skipped` count unchanged) |
| AC5.2 (ancestor walk and its fail-open unchanged) | Task 4 Step 2 (no `plugin/` diff) |

## Review Focus

1. A hold written after the child's 1 s look window closes: the child takes a slot and the test fails only under load. `runHeld` must hold synchronously right after `spawn()` returns, before any `await`.
2. A child that hangs: `runHeld` must honor `timeout` + `killSignal` the way `spawnSync`/`execFile` did, and every child is killed by its captured pid in a `finally` (machine-lane-tests rule 4).
3. Exit status shape: `execFile`'s `err.code` and `spawnSync`'s `status` both become `code` (number, or null with `signal` set). Callers assert `code === 0` exactly as before.
4. Output collection: stdout/stderr are complete at `close`, not `exit`. Resolve on `close`.
5. The refused-list cause check must not accept a suite that injects `listProcesses` (that suite never reaches `ps`): add a go-red self-test for it.

---

### Task 1: `runHeld` on the lane fixture; run-tests-lane and test-runs path use it

**Role:** integration

**Files:**
- Modify: `tests/helpers/lane-fixture.js`
- Modify: `tests/run-tests-lane.test.js` (`run()`)
- Modify: `tests/bin-lib/test-runs/path.test.js` (`enterLane` caller at AC2.1 ~line 659; `twoLaneHeldCalls` ~line 776)

**Interfaces:**
- Produces: `laneFixture()` returns `{ home, tmp, env, holdCall, runHeld }`. `runHeld(file: string, args: string[], { cwd, env, timeout = 60000, killSignal = 'SIGKILL', hold = { } }) -> Promise<{ code: number|null, signal: string|null, stdout: string, stderr: string, pid: number }>`: spawns `file` with `args` (`stdio: ['ignore','pipe','pipe']`, `windowsHide: true`), calls `holdCall({ shellPid: child.pid, ...hold })` synchronously before returning control, kills the child with `killSignal` after `timeout` ms, and resolves on `close`.

- [ ] **Step 1: Run the five failing tests through the engine harness on the unchanged branch and record the red** — `node …/engine-harness.js t1red worktree-record-6945 'npm test -- tests/run-tests-lane.test.js tests/bin-lib/test-runs/path.test.js'`. Expected: `not ok` for the three AC12.1 tests, AC2.1 "no limit, holding, an ancestor entry" and AC14.1.
- [ ] **Step 2: Add `runHeld` to `tests/helpers/lane-fixture.js`** per the Interfaces block.
- [ ] **Step 3: `tests/run-tests-lane.test.js`'s `run()` becomes async and uses `lane.runHeld(process.execPath, [runner, 'tests/one.test.js'], { cwd: root, env, timeout: 60000 })`** in place of `holdCall({ shellPid: process.pid })` + `spawnSync`. Callers `await run(…)` and read `result.code` where they read `result.status`. Every test in the file goes through `run()` so all keep working; the mode-off and limit-set tests still take a slot.
- [ ] **Step 4: path.test.js AC2.1** uses `lane.runHeld(process.execPath, [TEST_RUN, '--', 'node', 'runner.js', 'tests/a.test.js'], { cwd: fx.root, env: laneChildEnv(envFor(fx, lane.env)), timeout: 20000 })` instead of `holdCall({ shellPid: process.pid })` + `enterLane`; the test becomes async; its assertions are unchanged (`r.status` → `r.code`). Leave `enterLane`'s other callers alone unless the harness shows them failing.
- [ ] **Step 5: path.test.js `twoLaneHeldCalls`** spawns `process.execPath` with `[TEST_RUN, '--', 'node', 'runner.js', 'tests/a.test.js']` directly (no `/bin/sh -c` wrapper) and keeps `lane.holdCall({ shellPid: child.pid })` right after spawn, so the hold names the looking process itself. AC14.1 and AC14.2 keep their assertions.
- [ ] **Step 6: Run locally** — `node --test tests/run-tests-lane.test.js tests/bin-lib/test-runs/path.test.js > "$TMPDIR/t1-local.txt" 2>&1`. Expected: `ℹ fail 0`.
- [ ] **Step 7: Commit** — `git add tests/helpers/lane-fixture.js tests/run-tests-lane.test.js tests/bin-lib/test-runs/path.test.js`, `git commit -m "Hold the lane under the child's own pid in the run-tests and test-run lane tests — no ps needed (#6945)"`.
- [ ] **Step 8: Engine harness green** — `node …/engine-harness.js t1 worktree-record-6945 'npm test -- tests/run-tests-lane.test.js tests/bin-lib/test-runs/path.test.js'`. Expected: `notOkCount: 0` and `ℹ fail 0`. Quote the JSON verbatim in your report.

### Task 2: The verify lane-held tests use `runHeld`

**Role:** integration

**Files:**
- Modify: `tests/bin-lib/verify/cli-slot-lane.test.js` (`laneHeld()`, the AC9.1/AC9.3 tests at ~33, ~42, and the SIGTERM test ~96)
- Modify: `tests/bin-lib/verify/ci-cli.test.js` (AC9.1 ~327)
- Modify: `tests/bin-lib/verify/cli-baseline.test.js` (AC9.1 ~245)
- Waived `tests/bin-lib/verify/cli-helpers.js`: `runCli` stays as is; the lane-held calls use `lane.runHeld(process.execPath, [CLI, ...args], …)` instead.

**Interfaces:**
- Consumes: `laneFixture().runHeld` from Task 1.

- [ ] **Step 1: Red through the engine harness** — `node …/engine-harness.js t2red worktree-record-6945 'npm test -- tests/bin-lib/verify/cli-slot-lane.test.js tests/bin-lib/verify/ci-cli.test.js tests/bin-lib/verify/cli-baseline.test.js'`. Expected: `not ok` for cli-slot-lane AC9.1 (no limit), AC9.3 (unset + --default-suite-slots 1), the SIGTERM test, ci-cli AC9.1 and cli-baseline AC9.1.
- [ ] **Step 2: cli-slot-lane** — `laneHeld()` stops calling `holdCall`; each lane-held test calls `lane.runHeld(process.execPath, [CLI, ...args], { cwd: r.repo, env, timeout: 60000 })` (shape `{ code, stdout, stderr }` as `runCli` gave). The SIGTERM test keeps its own `spawn` and holds `child.pid` right after it. Tests that expect a slot (a set limit, mode off) may use either; keep them on `runCli` with no hold, or `runHeld`, whichever leaves the assertion unchanged.
- [ ] **Step 3: ci-cli AC9.1 (~327) and cli-baseline AC9.1 (~245)** use `lane.runHeld` the same way in place of `holdCall({ shellPid: process.pid })` + `runCli`. ci-cli's other `holdCall({ shellPid: process.pid })` site (~364): leave it unless the Step 1 harness shows it failing; if it does, convert it the same way.
- [ ] **Step 4: Run locally** — `node --test tests/bin-lib/verify/cli-slot-lane.test.js tests/bin-lib/verify/ci-cli.test.js tests/bin-lib/verify/cli-baseline.test.js > "$TMPDIR/t2-local.txt" 2>&1`. Expected: `ℹ fail 0`.
- [ ] **Step 5: Commit** — the three files, `git commit -m "Hold the lane under the child's own pid in the verify lane tests — no ps needed (#6945)"`.
- [ ] **Step 6: Engine harness green** — the Step 1 command with label `t2`. Expected: `notOkCount: 0`. Quote the JSON verbatim.

### Task 3: The watcher's real-ps case moves to its own listed file

**Role:** integration

**Files:**
- Create: `tests/bin-lib/lane/watcher-real-ps.test.js`
- Modify: `tests/bin-lib/lane/watcher.test.js` (remove the case "claimShell without listProcesses reads the real process list, never the caller's snapshot", ~line 764, and any helper only it used)
- Modify: `tests/sandbox-refused-suites.txt`
- Modify: `tests/engine-refused-list.test.js`
- Modify: `docs/journeys/keep-loopback-suites-out-of-the-engines-test-step-6453.md` ("The three suites that need the real `ps`" → four)

- [ ] **Step 1: Red for the cause check** — add to `tests/sandbox-refused-suites.txt`, under a comment `# refused: setuid ps — the claimShell real-list case calls claimShell and acquireShell with no listProcesses, so shell-claim lists processes through proc-read's /bin/ps, and the sandbox refuses to start the setuid-root ps`, the entry `tests/bin-lib/lane/watcher-real-ps.test.js`; create that file with the moved case (unchanged body, its `world`/`seed`/`claimPath`/`NOW`/`POSIX_ONLY` dependencies copied or required, plus a header comment in the shape of `tests/test-container-setup-real-ps.test.js`'s naming #6945 and #6933). Run `node --test tests/engine-refused-list.test.js`. Expected: FAIL — AC7.1's exact-list pin and AC7.1/AC7.2's `does not reach setuid ps`.
- [ ] **Step 2: Extend `CAUSES['setuid ps']`** in `tests/engine-refused-list.test.js` to also accept a suite that requires `lane/shell-claim` and calls `claimShell(` or `acquireShell(` with a single-level object literal naming no `listProcesses` key (shell-claim's `freshListing` fallback runs `proc-read`'s `/bin/ps`). Update AC7.1's exact list to the four files.
- [ ] **Step 3: Self-tests** in `tests/engine-refused-list.test.js`, beside the #6751 one: `test('#6945: a suite that calls claimShell or acquireShell with no listProcesses passes; one that injects listProcesses, or names it only in a comment, does not', …)` with `only("require('../lane/shell-claim'); claimShell({ claimsDir, shellPid: 1 });\n")` → `[]`; `only("require('../lane/shell-claim'); acquireShell({ sessionPid: 1, processes });\n")` → `[]`; `only("require('../lane/shell-claim'); claimShell({ claimsDir, listProcesses: () => [] });\n").length` → 1; `only("// claimShell({ claimsDir })\n").length` → 1; `only("claimShell({ claimsDir });\n").length` (no require) → 1.
- [ ] **Step 4: Remove the moved case from `watcher.test.js`**, and update the journey's count to four.
- [ ] **Step 5: Run** — `node --test tests/engine-refused-list.test.js tests/bin-lib/lane/watcher.test.js tests/bin-lib/lane/watcher-real-ps.test.js > "$TMPDIR/t3-local.txt" 2>&1`. Expected: `ℹ fail 0`, and the moved case runs (not skipped) in watcher-real-ps.test.js.
- [ ] **Step 6: Commit** — the five files, `git commit -m "Move the watcher's real-ps case to its own file, left out of the engine's Test step — the sandbox refuses the setuid ps (#6945)"`.
- [ ] **Step 7: Engine harness green** — `node …/engine-harness.js t3 worktree-record-6945 'npm test -- --exclude-from tests/loopback-suites.txt --exclude-from tests/sandbox-refused-suites.txt tests/bin-lib/lane/watcher.test.js tests/engine-refused-list.test.js'`. Expected: `notOkCount: 0`. Quote the JSON verbatim.

### Task 4: Whole-suite proof under the engine's profile (controller)

**Role:** judgment

**Files:**
- Waived `plugin/bin/lib/engine/sandbox.js`: read-only, checked unchanged by Step 2.
- Waived `plugin/bin/lib/engine/worker.js`: read-only, the harness's `runTestCommand`.
- Waived `plugin/bin/lib/lane/queue.js`: read-only, `findHoldingEntry` (its chain starts at the looking pid) is what Tasks 1-2 rely on.
- Waived `tests/bin-lib/test-runs/lane.test.js`: its `holdCall({ shellPid: process.pid })` (~line 125) is looked up in-process with `pid: process.pid`, the looking pid itself, so it needs no `ps`.
- Waived `tests/helpers/process-list.js`: not created; the spec's run-time skip helper was replaced by the `tests/sandbox-refused-suites.txt` convention (premise reversed, logged at Spec Step 3).

- [ ] **Step 1: Any failure the controller's `base` harness run (`tests.baseline` on this branch before Tasks 1-3) shows beyond the eleven named in the spec gets the same treatment** — hold the looking process's own pid, or move the real-ps case to a listed `*-real-ps.test.js` — as an added task, before Step 2.
- [ ] **Step 2: AC4.1/AC5.1** — `git diff --stat origin/main...HEAD -- plugin/` prints nothing.
- [ ] **Step 3: AC1.1** — `node …/engine-harness.js final worktree-record-6945 'npm test -- --full --exclude-from tests/loopback-suites.txt --exclude-from tests/sandbox-refused-suites.txt'`. Expected: `outcome: passed`, `ℹ fail 0`.
- [ ] **Step 4: AC evidence** — copy the harness output to `$PIPELINE_RUN_DIR/evidence/engine-full-suite.txt` and log one `AC evidence` entry via `log-decision.js --text-file` naming AC1, the command shape and the totals; quote the totals in the PR body (AC1.2).
