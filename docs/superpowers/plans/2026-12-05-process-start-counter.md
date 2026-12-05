# Process-start counter Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Count the processes a test run starts, per run and per test file, through the environment alone, and put the counts in the cost line's `processStarts` and `perFile` fields.

**Architecture:** A `--require` preload appends one JSON line per node process at exit and marks test-file processes; git starts are counted as files in `GIT_TRACE2_EVENT` directories. `process-starts.js` builds the environment and the run folder, and sums after the command ends. `measure.js` (from #6627) wraps the command with it.

**Tech Stack:** Node 18+ (`fs`, `path` only in the preload), `node --test`.

**Spec:** record #6628 (body at the build's spec file); design: `docs/superpowers/specs/2026-12-05-local-machine-cost-in-every-repository/design.md`, "What is measured".

## Global Constraints

- Prerequisite #6627 must be merged: `plugin/bin/lib/test-cost/measure.js` does not exist at this checkout (aeab601cb5), and `verify.js`'s cost-line writer is the one #6627 adds. If absent at build, stop `NEEDS_CONTEXT`.
- The preload loads no module beyond `fs` and `path`, does no work before exit except one decision per process and, for a file process only, one `fs.mkdirSync(..., { recursive: true })` of its own git folder inside the try (the one write allowed before exit), never throws into the host, runs on the main thread only.
- Everything travels through the environment; no declaration key. Counts are a floor (a child started with a replaced env drops the preload): say so in the `process-starts.js` header, as `tools/count-node-procs.js` does.
- Do not add `GIT_CONFIG_*` slots (`tools/run-tests.js`'s `gitFixtureConfigEnv` numbers its own).
- `--require` path is quoted where the plugin path holds a space (`windows-checkout-test-parity` for the Windows form); `plugin/bin` code uses `plugin/bin/lib/path-guard` (`lstatType`, `resolveWithin`) not bare `fs.existsSync`/`realpathSync` (`tests/path-guard-conformance.test.js`).
- Governing skills, quoted: `windows-checkout-test-parity` — "taking `platform`/`env` as parameters, exact-string pins, CRLF inputs built from the LF text, `toPosix` at the display-ID producer"; `regex-scan-linearity` — any parse of trace text must be linear, and here no trace text is parsed (files are counted); `bin-source-scan-conformance` applies to any new source-scan test (none planned).
- Counter on/off is one constant, `COUNTER_ENABLED`, exported from `plugin/bin/lib/test-cost/process-starts.js`; every function takes `{ enabled = COUNTER_ENABLED }` so tests force it on.

## Settled at planning (red-team items)

- Line schema (one JSON object per line, appended with one `fs.appendFileSync` to `{runDir}/nodes.jsonl`, under PIPE_BUF so appends do not interleave): `{"pid":int,"ppid":int,"cpuMs":int,"file":string|null}`. `cpuMs` = `Math.round((u+s)/1000)` of `process.cpuUsage()` taken in the `exit` handler (self-reported; excludes time after exit hooks). `file` = absolute path of the test file the process belongs to (own script or inherited marker), else null.
- Environment variables: `CT_COST_DIR` (run folder; also the nesting guard: already set means the counter adds nothing and the outer run counts), `CT_COST_ROOT_PID` (pid of the measured command's shell), `CT_COST_FILE` (inherited marker), `CT_COST_FILES` (path of `{runDir}/files.json`, the absolute declared test files), `CT_COST_GIT` (`1` when git counting is on: `startRun` sets it to `1` only when the git probe passes and the user has no `GIT_TRACE2_EVENT`, otherwise leaves it unset; the preload exports `GIT_TRACE2_EVENT` only when it is `1`), `GIT_TRACE2_EVENT` (a directory).
- Root process: pid or ppid equals `CT_COST_ROOT_PID`. The `node --test` runner (`process.execArgv` includes `--test`) is never a file process either, because its `argv[1]` is its first test operand (probed 2026-12-05 on Node 26: runner `argv[1]` is the relative operand `a.test.js`, each child's is the absolute path). Task 1 Step 0 re-probes `execArgv` on both before any code is written; if children also carry `--test`, use the runner/child distinction the probe shows.
- Fields: counter result is `{ nodeStarts, gitStarts, processStarts, perFile }`. `processStarts` = `nodeStarts + gitStarts`, and `null` whenever either is unknown (counter off, preload produced no lines and the run started no git, git probe failed, or the user's `GIT_TRACE2_EVENT` is set). With the user's own `GIT_TRACE2_EVENT` set, `processStarts` is `null` at run level and in every `perFile` entry; a node-only count is never reported as `processStarts`. `gitStarts` is carried beside it on the cost line (additive). A run with a non-node runner that starts git reports `nodeStarts` 0 only when `nodes.jsonl` is absent AND the git probe passed; then `processStarts` = `gitStarts`.
- Git: minimum git 2.22 for directory-mode `GIT_TRACE2_EVENT` (one file per process). Per run the counter probes once: run `git --version` with `GIT_TRACE2_EVENT` pointing at a scratch subfolder of the run folder; zero files written means `gitStarts` null. Git writes one file per process only when the `GIT_TRACE2_EVENT` target already exists as a directory (otherwise it appends every event to one file), so both folders must exist before git runs: `startRun` creates `{runDir}/git-run` and `{runDir}/git-files`, and a file process creates its own `{runDir}/git-files/{pid}` with `fs.mkdirSync(..., { recursive: true })` inside the preload's try, before exporting the variable. Attribution: a file process sets `GIT_TRACE2_EVENT` to `{runDir}/git-files/{pid}` (its own folder); every other process inherits the run-wide `{runDir}/git-run`. `gitStarts` = files in `git-run` plus all `git-files/*`. A child of a file process inherits that file process's folder (git starts under node children are counted for that file); a file's `processStarts` = node lines with that `file` + files in its folder(s). The runner's own process counts in `nodeStarts` and in no file.
- User `GIT_TRACE2_EVENT` set: counter and preload leave it alone everywhere (the preload only exports it when `CT_COST_GIT` is `1`), `gitStarts` null, node counts and `perFile` still emitted, `processStarts` null at run level and in every `perFile` entry.
- `perFile` predicate: runner started one process per file when at least two distinct `file` values each have a process of their own (the line records `own:true` when `file` came from the process's own script; add `own` to the line schema). Otherwise `perFile` is `null`. `perFile` = 10 files with highest `cpuMs` (sum of lines with that file), entries `{file (repo-relative, posix), cpuMs, processStarts}` (`processStarts` null per the user-`GIT_TRACE2_EVENT` rule above).
- Handled signals (nested-run cleanup): SIGINT and SIGTERM, as #6627's `measure.js` handles them (its handler must reach `finishRun`; an exit from the handler that skips `finally` leaves the folder, so Task 3 tests it through `measure.js`); SIGKILL leaves the folder, named `ct-cost-{pid}-{rand}` under `os.tmpdir()`, and `startRun` first removes sibling `ct-cost-*` folders older than 24 h.
- Ship rule: the overhead is `(median of three with-counter CPU − median of three without) / median without`, interleaved arms (without, with, without, ...), CPU = the same user+sys tree CPU `measure.js` returns, discarding the first run per arm as warm-up only if recorded; the constant is a build-time decision, not per machine. If the dispatch repository is unavailable at build, record it in the PR, measure claude-tweaks only, and ship `COUNTER_ENABLED = false`.

## Review Focus

- Test file started directly (`node tests/a.test.js`) as the root: no `perFile` entry, children unmarked (AC8).
- Runner whose `argv[1]` is a test operand under a non-root parent (`run-tests.js` → `node --test`): must not become a file process.
- Path with a space in the plugin checkout in `--require`.
- User-set `GIT_TRACE2_EVENT` (AC2) and git older than 2.22 / directory mode unsupported: git count `null`, no crash.
- Nested run: counter not applied twice.

### Task 1: Preload

**Review risk:** high
**Role:** integration

**Files:**
- Create: `plugin/bin/lib/test-cost/preload.js`
- Test: `tests/bin-lib/test-cost/preload.test.js`

**Interfaces:**
- Produces: a CommonJS script, side-effect only. Reads `CT_COST_DIR`, `CT_COST_ROOT_PID`, `CT_COST_FILE`, `CT_COST_FILES`, `CT_COST_GIT`. Appends the line schema above on `process.on('exit')`. Exports nothing except, for tests, `module.exports = { decide }` where `decide({argv1, execArgv, pid, ppid, env, files}) -> { file: string|null, isFileProcess: boolean }` (pure).

- [ ] **Step 0: Probe the premise before any code** (also read `tools/run-tests.js` to confirm its `gitFixtureConfigEnv` numbering and `CT_TEST_SUITE_SLOT_HELD` handling) in a scratch directory outside the repo: a two-file fixture run through `node --test` with a preload that appends `process.execArgv` and `process.argv[1]` to a file; record that each test-file child has the absolute path in `argv[1]` and that the runner's `argv[1]` is the relative first operand, and whether `execArgv` differs between them (in particular whether test-file children also carry `--test`). If children carry `--test`, change `decide`'s runner rule in this task to the distinction the probe shows before writing Step 1's tests. Record the output in the PR.
- [ ] **Step 1: Write failing tests**, names citing clauses:
  - `AC6.1: an unwritable run folder leaves exit code and stdout unchanged` — spawn `node --require <preload> -e "console.log('ok');process.exitCode=3"` with `CT_COST_DIR` set to a path under a regular file; assert status 3, stdout `ok\n`, empty stderr.
  - `AC5.1 (preload half): does nothing when CT_COST_DIR is unset` — no file created, same exit.
  - `decide: script in files, no marker, not root, not runner -> file process` and three discriminating cases each alone deciding: inherited `CT_COST_FILE` set (file = marker, not file process); `ppid === rootPid` (null); `execArgv` contains `--test` (null).
  - `AC8.1: a root whose script is a declared test file writes file:null and its child inherits no CT_COST_FILE` — spawn with `CT_COST_ROOT_PID` = the spawning test's pid.
  - `file process marks its children and points GIT_TRACE2_EVENT at its own folder`: the script prints `process.env.CT_COST_FILE` and `GIT_TRACE2_EVENT` from a child.
  - `worker thread writes no line` (`require('worker_threads').isMainThread`).
  - `a user GIT_TRACE2_EVENT is not overwritten`.
  - `a file process creates its own git folder before exporting GIT_TRACE2_EVENT` — with `CT_COST_GIT=1`, the process's `{runDir}/git-files/{pid}` exists as a directory before its first child starts, and nothing is created when `CT_COST_GIT` is unset.
- [ ] **Step 2: Run** `node tools/run-tests.js tests/bin-lib/test-cost/preload.test.js`; Expected: FAIL (module not found).
- [ ] **Step 3: Implement** per the spec: whole body in `try {}`; `fs.readFileSync(CT_COST_FILES)` once, only when `CT_COST_FILE` is unset; compare `fs.realpathSync` of `argv[1]` inside try (the preload is in `plugin/bin/lib`, but the path-guard scan covers `plugin/bin`: route through `plugin/bin/lib/path-guard` only if the scan flags it; the preload may not require beyond `fs`/`path`, so if the scan flags `realpathSync`, add the file to the scan's documented exemptions with this reason, never widen requires). Mutating `process.env` happens only for file processes.
- [ ] **Step 4: Run** the same command; Expected: PASS. Mutation proof: delete each guard in `decide` once and confirm exactly its test goes red.
- [ ] **Step 5: Commit** `git add` both files; message `Add test-cost preload — per-process exit line and test-file marker (#6628)`.

### Task 2: Counter module

**Review risk:** high
**Role:** integration

**Files:**
- Create: `plugin/bin/lib/test-cost/process-starts.js`
- Test: `tests/bin-lib/test-cost/process-starts.test.js`
- Waived `tools/count-node-procs.js`: header wording copied for the floor note, Step 4 reads it.

**Interfaces:**
- Produces: `COUNTER_ENABLED: boolean`; `startRun({ env, enabled, files, rootPid, tmpdir }) -> { env, runDir, active } | { env, active:false }` (`env` is the child environment: `NODE_OPTIONS` with the quoted `--require` appended once, keeping prior content in order, plus the vars above, with `CT_COST_GIT=1` set only when the git probe passes and the env has no user `GIT_TRACE2_EVENT`; creates `{runDir}/git-run` and `{runDir}/git-files`; returns the input env untouched when `enabled` is false or `CT_COST_DIR` already set); `finishRun(run) -> { nodeStarts, gitStarts, processStarts, perFile }` and removes `runDir` (also on error, in `finally`); `OFF_RESULT = { nodeStarts:null, gitStarts:null, processStarts:null }` (no `perFile` key).
- Consumes: Task 1's line schema.

- [ ] **Step 1: Confirm the probe result** recorded in Task 1 Step 0 still holds for the `decide` rule as built (re-read its PR record; no new probe).
- [ ] **Step 2: Failing tests** (fixture runner = a node script that spawns one `node <file>` child per fixture test file, with `CT_COST_ROOT_PID` = the shell; fixtures live in the test's temp dir):
  - `AC1.1: one node process per test file, three git and two node children for one file` — assert `processStarts` equals the count of processes the fixture started (computed independently by the fixture writing its own pid log), and `perFile` has the file entry with `processStarts` 1+2+3 = 6.
  - `git starts of a file process land one file each in its own folder`: a file process starts two git processes; its `{runDir}/git-files/{pid}` holds 2 files (not 1) and `gitStarts` counts both.
  - `CT_COST_GIT is 1 when the git probe passes and no user GIT_TRACE2_EVENT is set; unset when the probe fails; unset when the user's GIT_TRACE2_EVENT is set` (one assertion per value).
  - `AC2.1: a user GIT_TRACE2_EVENT is left unchanged and git starts are null` — child prints its `GIT_TRACE2_EVENT`; assert equal; `gitStarts` null, `processStarts` null at run level and in every `perFile` entry (a node-only count never appears as `processStarts`), `perFile` still present with its `cpuMs`.
  - `AC3.1: an existing --require keeps its order and the counter's is added once` — `NODE_OPTIONS='--require /a.js'` -> `--require /a.js --require "<preload>"`. Include a plugin path with a space.
  - `AC3.2: a nested run does not add the counter twice` — a second `startRun` on the returned env returns it unchanged (nesting via `CT_COST_DIR`), `active:false`.
  - `AC4.1: the run folder is deleted after pass, fail and SIGTERM/SIGINT` — `finishRun` in `finally`; assert `fs.existsSync` false for each.
  - `AC5.1: enabled false adds no --require, makes no folder, result has no perFile key and processStarts null`.
  - `AC8.1: root whose script is a test file reports no perFile entry`.
  - `perFile is omitted when only one file had a process of its own` (negative for the predicate) and `git probe failure gives gitStarts null`.
  - `stale ct-cost-* folders older than 24 h are removed by startRun`.
- [ ] **Step 3: Run** `node tools/run-tests.js tests/bin-lib/test-cost/process-starts.test.js`; Expected: FAIL.
- [ ] **Step 4: Implement** the signatures above (header carries the floor note). Counting files uses `fs.readdirSync`, no parsing. Run folder via `fs.mkdtempSync(path.join(tmpdir, 'ct-cost-'))`; `files.json` is the absolute declared test files (from `files`, resolved by the caller; realpath'd through `plugin/bin/lib/path-guard`).
- [ ] **Step 5: Run**; Expected: PASS. Mutate: drop the root rule, the nesting guard, the user-var guard, the `finally` cleanup in turn; each must turn exactly its test red.
- [ ] **Step 6: Commit** `Add process-start counter — run folder, environment, sums (#6628)`.

### Task 3: Wire into measure.js and verify.js

**Review risk:** high
**Role:** integration

**Files:**
- Modify: `plugin/bin/verify.js` (cost-line writer; locate by grep for `cpuMs`/the cost-line builder, which #6627 adds)
- Waived `plugin/bin/lib/test-cost/measure.js`: modified by this task, but the file is created by prerequisite #6627 and absent at aeab601cb5, so Check A cannot list it as `Modify:`; the Global Constraints stop (`NEEDS_CONTEXT`) applies if it is still absent at build.
- Test: `tests/bin-lib/test-cost/process-starts.test.js` (extend) and #6627's measure test file
- Waived `plugin/bin/lib/verify/`: read for consumers of the cost line shape.

**Interfaces:**
- Consumes: `startRun`, `finishRun`, `OFF_RESULT`. Produces: `measure(...)` result gains `processStarts`, `gitStarts`, `perFile`; cost lines carry them (`perFile` absent when off).

- [ ] **Step 1: Enumerate consumers before widening** (return-shape check): `git grep -n -e 'cpuMs' -e 'processStarts' -e 'perFile' -- tests plugin docs`, and assert-style greps for `deepEqual` over the measure result and cost line; list each hit in the PR and update any deepEqual that this widens. Record the output in the decision log per the build's evidence rule.
- [ ] **Step 2: Failing test** `AC1.1 (end to end): measure returns processStarts and perFile for the fixture runner` and `AC5.1: measure with enabled false returns processStarts null`; `AC3.2 (nested measure): a measure inside a measured command leaves CT_COST_ROOT_PID unchanged (the inner command prints it, equal to the outer shell's pid) and the outer run counts`; `AC4.1 (signal path): SIGTERM sent to a running measure leaves no ct-cost-* run folder` (spawn `measure` on a long-sleeping command, send SIGTERM, wait for exit, assert the folder named by the test's captured `CT_COST_DIR` is gone; same for SIGINT).
- [ ] **Step 3: Implement**: `measure` calls `startRun` before spawning. The shell's pid is unknown before spawn, so `CT_COST_ROOT_PID` cannot go through the environment; the command string gets a prelude `export CT_COST_ROOT_PID=$$; ` (no `exec`, so the shell stays the root) only when `startRun` returned `active:true`; a nested measure (`active:false`) adds no prelude, so the outer run's root pid survives. `startRun` is passed no `rootPid`. The SIGINT/SIGTERM handler must run `finishRun` (or reach the `finally`) before exiting. `measure` calls `finishRun` in `finally` after the CPU is read.
- [ ] **Step 4: Run** `node tools/run-tests.js tests/bin-lib/test-cost` plus the verify test file the grep named; Expected: PASS.
- [ ] **Step 5: Real-input probe**: run the counter around a real `node tools/run-tests.js tests/bin-lib/test-cost/preload.test.js` and compare `nodeStarts` with an independent count (`wc -l` and `sort -u` on pids over `nodes.jsonl`, read from a copy taken by the test's own preload, a test-owned module loaded into the measure process that wraps `finishRun` to copy the file before the real one runs; no shipped debug variable). Record both numbers.
- [ ] **Step 6: Commit** `Run the process-start counter around measured commands (#6628)`.

### Task 4: Overhead measurement and ship decision

**Files:**
- Modify: `plugin/bin/lib/test-cost/process-starts.js` (`COUNTER_ENABLED` value only)

- [ ] **Step 1: Measure** (no code): claude-tweaks whole suite and dispatch's `core` suite, three runs each with and without the counter, arms interleaved, through `measure.js` with `enabled` true/false, each run via the repository's own runner (`node tools/run-tests.js`; dispatch's own documented `core` command, found in its package.json). Compute the two medians and ratios as defined above.
- [ ] **Step 2: Set** `COUNTER_ENABLED = true` only when both ratios are under 2%; otherwise leave `false`.
- [ ] **Step 3: Record and verify (AC7.1)** the six timings per repository, the two medians and the constant's value in the PR body (`AC7.1`); add to the build's decision log with the evidence file path.
- [ ] **Step 4: Run** `node tools/run-tests.js tests/bin-lib/test-cost` again with the constant at its shipped value; Expected: PASS (tests force `enabled` explicitly).
- [ ] **Step 5: Commit** `Set the process-start counter's shipped state from the overhead measurement (#6628)`.

### Task 5: Sweeps

**Files:**
- Modify as hits dictate; Test: `tests/` suites named by the greps.

- [ ] **Step 1: Source-scan check**: confirm `tests/path-guard-conformance.test.js` and `tests/windows-hide-spawn-conformance.test.js` pass on the new files (`node tools/run-tests.js tests/path-guard-conformance.test.js tests/windows-hide-spawn-conformance.test.js`); fix with the sanctioned form (`windowsHide: true` on spawns, path-guard helpers).
- [ ] **Step 2: Doc sweep**: `git grep -n -i -e 'processStarts' -e 'perFile' -e 'GIT_TRACE2_EVENT' -- docs plugin tests` ; classify each hit, and add the counter and its env vars to `docs/plugin-structure.md` if `test-cost/` is listed there.
- [ ] **Step 3: Full suite** `npm test -- --full > scratch file`, compare failing files to the baseline on main; Expected: no new failing file.
- [ ] **Step 4: Commit** only if a file changed.

## Spec coverage map

AC1.1 Task 2/3; AC2.1 Task 2; AC3.1 Task 2; AC3.2 Tasks 2-3 (3: nested measure leaves `CT_COST_ROOT_PID`); AC4.1 Tasks 2-3 (3: SIGTERM through `measure`); AC5.1 Tasks 1-3; AC6.1 Task 1; AC7.1 Task 4; AC8.1 Tasks 1-2. Gotchas: replaced-env floor note (Task 2 header), GIT_CONFIG slots (Constraint), main-thread (Task 1), argv[1] premise (Task 1 step 0, confirmed), minimal loads (Task 1), quoting (Task 2 AC3.1), trace parsing avoided (file counting).
