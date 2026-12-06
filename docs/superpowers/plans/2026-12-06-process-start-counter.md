# Process-start counter Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Count the processes a test run starts, per run and per test file, through the environment alone, and put the counts in the cost line's `processStarts` and `perFile` fields.

**Architecture:** A `--require` preload appends one JSON line per node process at exit and marks test-file processes; git starts are counted as files in `GIT_TRACE2_EVENT` directories. `process-starts.js` builds the environment and the run folder and sums after the command ends. `measure.js`'s existing `prepare`/`collect` pair (from #6627) starts and finishes the counter, so both of its callers — `lib/verify/run.js`'s `runOne` and `lib/test-runs/path.js`'s `runTestPath` — get the counts on the `cost` object they already read.

**Tech Stack:** Node 18+ (`fs`, `path` only in the preload), `node --test`.

**Spec:** record #6628, materialized at `.claude-tweaks/pipelines/2026-12-06T004652-record-6628/work/6628-spec.md`; design: `docs/superpowers/specs/2026-12-05-local-machine-cost-in-every-repository/design.md`, "What is measured". Adapted from the plan reviewed at specify (`refs/claude-tweaks/plans/6628`, written before #6627 merged); Task 3 is rewritten for the shipped `prepare`/`collect` shape.

Scope keywords: processStarts, perFile

## Global Constraints

- The preload loads no module beyond `fs` and `path`, plus `node:worker_threads` for its `isMainThread` flag only (a core module, no I/O; stated in the header as the one exception); does no work before exit except one decision per process and, for a file process only, one `fs.mkdirSync(..., { recursive: true })` of its own git folder inside the try; never throws into the host; does nothing on a worker thread.
- Everything travels through the environment; no declaration key. Counts are a floor (a child started with a replaced env drops the preload): say so in the `process-starts.js` header, as `tools/count-node-procs.js` does.
- Do not add `GIT_CONFIG_*` slots (`tools/run-tests.js`'s `gitFixtureConfigEnv` numbers its own).
- The `--require` path is double-quoted inside `NODE_OPTIONS` (this checkout's path holds a space). The counter is POSIX-only in practice: `measure.prepare` returns `{ unavailable }` on win32 and the counter is never started there.
- `plugin/bin` code must pass `tests/path-guard-conformance.test.js` (no `realpathSync`/`existsSync` tokens — use `plugin/bin/lib/path-guard`'s `lstatType` — except the preload's one allowlisted `realpathSync`, below) and `tests/windows-hide-spawn-conformance.test.js` (`windowsHide: true` on every spawn).
- Counter on/off is one constant, `COUNTER_ENABLED`, exported from `plugin/bin/lib/test-cost/process-starts.js`; every entry point takes `enabled` (default `COUNTER_ENABLED`) so tests force it either way.
- **Test isolation from an enclosing counted run:** the repo's own suite may itself run inside a counted run (the gate's `npm test` once `COUNTER_ENABLED` is `true`). Every test env in Tasks 1-3 starts from `process.env` with `CT_COST_DIR`, `CT_COST_FILES`, `CT_COST_FILE`, `CT_COST_SEEN`, `CT_COST_GIT` and `GIT_TRACE2_EVENT` deleted (one shared helper in each test file), except where a test sets them on purpose.
- Governing skills, quoted: `regex-scan-linearity` — any parse of trace text must be linear; here no trace text is parsed (trace files are counted). `windows-checkout-test-parity` — "taking `platform`/`env` as parameters"; tests that spawn `/bin/sh` skip on win32 the way `tests/bin-lib/test-cost/measure.test.js` does. `bin-source-scan-conformance` — no new source-scan test is planned.

## Settled at planning

- **Line schema** (one JSON object per line, one `fs.appendFileSync` to `{runDir}/nodes.jsonl`, under PIPE_BUF): `{"pid":int,"ppid":int,"cpuMs":int,"file":string|null,"own":bool}`. `cpuMs` = `Math.round((user+system)/1000)` of `process.cpuUsage()` in the `exit` handler (self-reported). `file` = absolute path of the test file the process belongs to (its own script, or the inherited marker), else null; `own` is true only when `file` came from the process's own script.
- **Environment variables:** `CT_COST_DIR` (run folder; also the nesting guard — already set means `startRun` adds nothing and the outer run counts), `CT_COST_FILES` (path of `{runDir}/files.json`, the absolute declared test files), `CT_COST_FILE` (inherited file marker), `CT_COST_SEEN` (set to `1` by the first node process of the run for its children), `CT_COST_GIT` (`1` only when the git probe passed and the input env had no `GIT_TRACE2_EVENT`), `GIT_TRACE2_EVENT` (a directory).
- **Root process (deviation from the spec's root-pid wording, same behavior):** the measured command's shell pid is not knowable before spawn and a `( … )` subshell may or may not exec its last command, so `ppid === rootPid` misattributes. Instead the root is the first node process of the run: a process that sees `CT_COST_SEEN` unset is the root, sets `CT_COST_SEEN=1` for its children, and is never a file process. A one-file run started as `node tests/a.test.js` is therefore attributed by the run's own cost line only (AC8). The `node --test` runner (`process.execArgv` contains exactly the flag `--test`; probed on Node 26.13.1: runner `execArgv` is `["--test"]` and `argv[1]` the relative first operand, each file child has the absolute path in `argv[1]` and only `--test-*` flags) is never a file process either, which matters when the runner is not the root (`npm test` → `tools/run-tests.js` → `node --test`).
- **File process:** `CT_COST_SEEN` set, no `CT_COST_FILE` inherited, not the runner, and `process.argv[1]` resolved to an absolute real path (`fs.realpathSync`, called only in this branch, inside the try; a throw means "not a file process") is in `files.json` (absolute paths joined from the canonical toplevel). The preload's one `realpathSync` token gets an entry, with this reason, in `tests/path-guard-conformance.test.js`'s allowlist (the preload may not load `path-guard`).
- **Spec deviation — `node:worker_threads`:** the preload loads it for `isMainThread` only, beyond the spec Gotcha's "no module beyond `fs` and `path`": it is a core module with no I/O, and without it a worker thread's exit would write a second line for the same pid. Stated in the preload's header. It sets `CT_COST_FILE` to its file for its children and, when `CT_COST_GIT` is `1`, creates `{runDir}/git-files/{pid}` and sets `GIT_TRACE2_EVENT` to it.
- **Git:** directory-mode `GIT_TRACE2_EVENT` (git 2.22+) writes one file per process only into an existing directory. `startRun` creates `{runDir}/git-run` and `{runDir}/git-files`, probes once (`git --version` with `GIT_TRACE2_EVENT` = `{runDir}/git-probe`, an existing empty dir; zero files written → git counting off), and sets `GIT_TRACE2_EVENT={runDir}/git-run` plus `CT_COST_GIT=1` only on a passing probe with no user value. `gitStarts` = files in `git-run` + files in every `git-files/*` folder, minus nothing (the probe folder is separate).
- **Fields:** `finishRun` returns `{ nodeStarts, gitStarts, processStarts, perFile }`. `nodeStarts` = lines in `nodes.jsonl` (0 when absent). `processStarts` = `nodeStarts + gitStarts`, and `null` when `gitStarts` is null (probe failed, or the user's `GIT_TRACE2_EVENT` was set — planning decision in the spec: then `processStarts` is null at run level and in every `perFile` entry). A file's entry: `cpuMs` = sum of its node lines' `cpuMs` (git CPU not included), `processStarts` = its node lines + files in its `git-files/{pid}` folders (null under the same rule).
- **`perFile` predicate:** at least two distinct `file` values each have a line with `own:true`; otherwise `perFile` is `null`. Entries: the 10 with the highest `cpuMs`, `{ file (repo-relative, posix), cpuMs, processStarts }`.
- **Cleanup:** the run folder is `fs.mkdtempSync(path.join(tmpdir, 'ct-cost-'))`; `finishRun` removes it in `finally`; `startRun` first removes sibling `ct-cost-*` folders older than 24 h (SIGKILL leftovers). "A signal the measurement handles" (AC4) = a check whose command dies by one of `measure.js`'s `RERAISE_STATUSES` signals: `collect` still runs and so does `finishRun`.
- **Off:** `enabled` false → `prepare` adds no `--require`, makes no folder, and `collect`'s cost carries `processStarts: null` and no `perFile` key.
- **Ship rule (Task 4):** overhead = `(median of three with-counter CPU − median of three without) / median without`, arms interleaved (without, with, without, with, …), CPU = the user+system figure `measure.js` returns. Build-time decision, not per machine. If dispatch is unavailable, measure claude-tweaks only, record that, and ship `false`.

## Review Focus

- Test file started directly (`node tests/a.test.js`) as the measured command: no `perFile` entry, children carry no `CT_COST_FILE` (AC8) — Task 1 and Task 2 tests.
- `node --test` runner below the root (`npm test` → `run-tests.js` → `node --test`): the runner must not become a file process even when its relative operand resolves to a declared file — Task 1 `decide` test.
- Plugin path holding a space inside `NODE_OPTIONS` — Task 2 AC3 test.
- User-set `GIT_TRACE2_EVENT` and a failing git probe: git count null, no crash, value untouched — Task 2 tests.
- Nested measurement (a measured command that runs `verify.js` or `ct-test-run`): counter not applied twice — Task 2 AC3.2 test.

---

### Task 1: Preload

**Review risk:** high
**Role:** integration

**Files:**
- Create: `plugin/bin/lib/test-cost/preload.js`
- Test: `tests/bin-lib/test-cost/preload.test.js`
- Modify: `tests/path-guard-conformance.test.js` (one allowlist entry, `realpathSync: 1`, for the preload)

**Interfaces:**
- Produces: a CommonJS script, side-effect only on load. Reads the env variables above; appends the line schema on `process.on('exit')`. Exports, for tests, `decide({ argv1, execArgv, env, files }) -> { file: string|null, own: boolean, isRoot: boolean }` (pure; `files` is a `Set` of absolute paths).

- [ ] **Step 1: Write failing tests** (spawns use `windowsHide: true`; skip on win32 like `measure.test.js`):
  - `AC6.1: an unwritable run folder leaves exit code and output unchanged` — `node --require <preload> -e "console.log('ok');process.exitCode=3"` with `CT_COST_DIR` = a path under a regular file: status 3, stdout `ok\n`, stderr empty.
  - `AC5.1 (preload half): does nothing when CT_COST_DIR is unset` — no file created, same exit and output.
  - `decide`: one positive case (`CT_COST_SEEN=1`, no marker, `argv1` in files, `execArgv` `[]` → `{ file, own: true }`) and three cases each alone flipping it: inherited `CT_COST_FILE` (→ file = marker, `own:false`); `CT_COST_SEEN` unset (→ `isRoot:true`, file null); `execArgv` `['--test']` (→ file null). Plus: `execArgv` `['--test-timeout=0']` alone does not make a runner.
  - `AC8.1: a root whose script is a declared test file writes file:null and its child inherits no CT_COST_FILE` — spawn the fixture test file directly with `CT_COST_SEEN` unset; read `nodes.jsonl`.
  - `a file process marks its children and points GIT_TRACE2_EVENT at its own folder` — with `CT_COST_SEEN=1`, `CT_COST_GIT=1`, the script spawns a child that prints `CT_COST_FILE` and `GIT_TRACE2_EVENT`; the folder `{runDir}/git-files/{pid}` exists; with `CT_COST_GIT` unset nothing is created and `GIT_TRACE2_EVENT` is untouched.
  - `a worker thread writes no line` — the script starts one `Worker` that exits; `nodes.jsonl` has exactly one line.
  - `a test file reached through a symlinked directory is still its file's process` — files.json lists the real path; the script is run through a symlinked dir; its line has `own:true` and the real path.
- [ ] **Step 2: Run** `node --test tests/bin-lib/test-cost/preload.test.js` — Expected: FAIL (module not found).
- [ ] **Step 3: Implement.** Whole body in `try {}`; return at once when `CT_COST_DIR` is unset or `require('node:worker_threads').isMainThread` is false; read `files.json` only when the process could be a file process (`CT_COST_SEEN` set, no marker, not runner); the root sets `CT_COST_SEEN=1`; the exit handler does one `appendFileSync` inside its own try.
- [ ] **Step 4: Run** the same command — Expected: PASS. Mutation proof: delete each guard in `decide` once (seen, marker, runner, membership) and confirm exactly its test goes red; record in the task report.
- [ ] **Step 5: Commit** both files: `Add test-cost preload — per-process exit line and test-file marker (refs #6628)`.

### Task 2: Counter module

**Review risk:** high
**Role:** integration

**Files:**
- Create: `plugin/bin/lib/test-cost/process-starts.js`
- Test: `tests/bin-lib/test-cost/process-starts.test.js`
- Waived `tools/count-node-procs.js`: read only, for the floor-note header wording and the `NODE_OPTIONS` append pattern.

**Interfaces:**
- Consumes: Task 1's line schema and env variables.
- Produces: `COUNTER_ENABLED: boolean`; `PRELOAD_PATH: string`; `startRun({ env, files, root, enabled = COUNTER_ENABLED, tmpdir = os.tmpdir(), git = 'git', nowMs = Date.now() }) -> { active: true, env, runDir, root } | { active: false, env }` — `env` is a new object: `NODE_OPTIONS` with ` --require "<PRELOAD_PATH>"` appended once (prior content kept, in order), plus `CT_COST_DIR`, `CT_COST_FILES`, and on a passing probe with no user value `GIT_TRACE2_EVENT`/`CT_COST_GIT`; the input env is returned unchanged when disabled or `CT_COST_DIR` is already set; any setup failure returns `{ active:false, env }` with the folder removed. `finishRun(run) -> { nodeStarts, gitStarts, processStarts, perFile }` (removes `runDir` in `finally`; an inactive run, `undefined` or `null` returns `OFF_RESULT`). `OFF_RESULT = Object.freeze({ nodeStarts: null, gitStarts: null, processStarts: null })` (no `perFile` key).

- [ ] **Step 1: Failing tests** (fixture runner = a node script, the run's root, that spawns one `node <file>` child per fixture test file with the inherited env; fixtures in a temp dir; skip on win32):
  - `AC1.1: one node process per test file, three git and two node children for one file` — fixture file A starts three `git --version` and two `node -e ''`; file B starts nothing. Assert `processStarts` equals the count the fixture computes itself (each process appends its pid to a fixture log; git count known = 3) and `perFile` has A with `processStarts` 1 + 2 + 3 = 6 and B with 1.
  - `AC2.1: a user GIT_TRACE2_EVENT is left unchanged and git starts are null` — child prints its `GIT_TRACE2_EVENT`, equal to the input; `gitStarts` null, `processStarts` null at run level and in every `perFile` entry, `perFile` still present with `cpuMs`.
  - `CT_COST_GIT is 1 on a passing probe; unset when the probe fails (git = a path that does not exist); unset when the user's GIT_TRACE2_EVENT is set` — one assertion per case; a failed probe gives `gitStarts` null.
  - `AC3.1: an existing --require keeps its order and the counter's is added once` — `NODE_OPTIONS='--require /a.js'` → `--require /a.js --require "<PRELOAD_PATH>"`; and with a `PRELOAD_PATH` override holding a space, the run still counts (spawned child loads it).
  - `AC3.2: a nested run does not add the counter twice` — `startRun` on the returned env returns it unchanged with `active:false`.
  - `AC4.1: the run folder is deleted after a passing run and a failing run` (signal path is covered through `measure` in Task 3).
  - `AC5.1: enabled false adds no --require, makes no folder` — env deep-equals input, no `ct-cost-*` folder created; `finishRun` of it, of `undefined` and of `null` returns `OFF_RESULT` with no `perFile` key.
  - `AC1.1 inside an enclosing counted run` — the parent test env carries `CT_COST_DIR`/`CT_COST_FILE` of an outer run; the test's scrub helper removes them and the AC1.1 counts are unchanged.
  - `AC8.1: a root whose script is a test file reports no perFile entry`.
  - `perFile is null when only one file had a process of its own` and `perFile keeps the 10 highest cpuMs` (12 synthetic lines written directly into a run folder — `finishRun` is a pure reader over the folder).
  - `stale ct-cost-* folders older than 24 h are removed by startRun; a fresh one is kept`.
- [ ] **Step 2: Run** `node --test tests/bin-lib/test-cost/process-starts.test.js` — Expected: FAIL.
- [ ] **Step 3: Implement** the signatures above. Header carries the floor note. Counting git uses `fs.readdirSync`, no parsing. `files.json` holds `files` as given (absolute; the caller joins them on the canonical toplevel); `perFile` names are `path.relative(root, file)` in posix form. The git probe spawns with `windowsHide: true` and the run's env plus `GIT_TRACE2_EVENT`.
- [ ] **Step 4: Run** — Expected: PASS. Mutation proof: drop the nesting guard, the user-variable guard, the `finally` cleanup, the two-file predicate, in turn; each turns exactly its test red.
- [ ] **Step 5: Commit** `Add process-start counter — run folder, environment, sums (refs #6628)`.

### Task 3: Run the counter inside measure.js and carry it on the cost lines

**Review risk:** high
**Role:** integration

**Files:**
- Modify: `plugin/bin/lib/test-cost/measure.js` (`prepare`, `collect`, `sumCosts`)
- Modify: `plugin/bin/lib/verify/run.js` (`runOne`: compute `env` before `prepare`, spawn with `prepared.env`)
- Modify: `plugin/bin/lib/test-runs/path.js` (`runTestPath`: pass env/files to `prepare`, spawn with `prepared.env`, write `processStarts`/`perFile`)
- Modify: `plugin/bin/lib/test-cost/log.js` (`runEntryFor`: `processStarts` from the cost, `perFile` only when present)
- Modify: `plugin/bin/verify.js` (`routeGateChecks` also returns the absolute declared test files and the root on every return; both `measure: {}` sites pass `{ files, root }`)
- Modify: `plugin/skills/test/test-cost.md`, `plugin/skills/test/test-runs.md`, `docs/plugin-structure.md` (the `processStarts: null` wording becomes the counted value / null rule)
- Test: `tests/bin-lib/test-cost/measure.test.js`, `tests/bin-lib/test-cost/log.test.js` (extend)
- Test (run; update only where a pinned shape or prose phrase this task changes is asserted): `tests/bin-lib/verify/run.test.js`
- Test: `tests/bin-lib/verify/cost-cli.test.js`
- Test: `tests/bin-lib/verify/cli-test-path.test.js`
- Test: `tests/bin-lib/test-runs/path.test.js`
- Test: `tests/test-cost-docs-conformance.test.js`
- Test: `tests/test-runs-docs-conformance.test.js`
- Waived `plugin/bin/lib/verify/flaky.js`: consumes `sumCosts`, whose widening is in `measure.js`; no edit expected.
- Waived `plugin/bin/lib/test-cost/totals.js`, `plugin/bin/lib/timing/at-close.js`, `plugin/bin/lib/timing/run-timing.js`: readers that already sum numeric `processStarts` and treat null as not counted (#6631); no edit.

**Interfaces:**
- Consumes: `startRun`, `finishRun`, `OFF_RESULT` (Task 2).
- Produces: `prepare(command, { timesFile, platform, findShell, env, files, root, enabled }) -> { command, timesFile, env, run } | { unavailable }` — `env`/`run` from `startRun` (when `env` is omitted, `startRun` is not called and `env` is absent, keeping today's callers' behavior); `collect(prepared, …)` returns the CPU fields plus `processStarts` and, when non-null, `perFile`, and always calls `finishRun(prepared.run)` (also on `unavailable`/spawn error/timeout, in `finally`). `sumCosts` sums `processStarts` when every summed cost has a number, else null; drops `perFile`.

- [ ] **Step 1: Enumerate consumers before widening** (return-shape check): `git grep -n -e 'cpuUserMs' -e 'processStarts' -e 'perFile' -e 'deepEqual' -- tests/bin-lib/test-cost tests/bin-lib/verify tests/bin-lib/test-runs tests/verify*.test.js`; list each hit that asserts the exact cost/line shape in the task report and update those this widens.
- [ ] **Step 2: Failing tests** in `measure.test.js` (POSIX only):
  - `AC1.1 (end to end): prepare/collect returns processStarts and perFile for the fixture runner` — run the prepared command with `/bin/sh -c` via `spawnSync` and the prepared env; reuse Task 2's fixture.
  - `AC5.1: enabled false — collect returns processStarts null and no perFile key, and the prepared env equals the input`.
  - `AC4.1 (signal path): a command killed by SIGTERM leaves no ct-cost-* run folder` — prepared command `kill -TERM $$`-style self-kill inside the subshell; after `collect` the `prepared.run.runDir` is gone; same for SIGINT.
  - `prepare without env starts no counter` (today's callers' shape).
  - `sumCosts sums processStarts only when every cost has one`.
  - In `log.test.js`: `runEntryFor carries the cost's processStarts and perFile; omits perFile when the cost has none`.
  - In `path.test.js`: `AC5.1 (test-run line): with the counter off the run line carries processStarts null and no perFile key`.
- [ ] **Step 3: Run** `node --test tests/bin-lib/test-cost/measure.test.js tests/bin-lib/test-cost/log.test.js` — Expected: FAIL.
- [ ] **Step 4: Implement.** `run.js`: move the `inherited`/`env` computation above `prepare` and pass `env`, `files: measure.files || []`, `root: measure.root`; spawn with `prepared && prepared.env ? prepared.env : env`. `path.js`: pass `env: childEnv(...)`, `files` = `inputs.testFiles` joined on `root` (empty when null), `root`; write `processStarts: usable ? usable.processStarts ?? null : null` and spread `perFile` only when `usable && usable.perFile` (as `runEntryFor` does — no `perFile: null` key). `verify.js`: every return of `routeGateChecks` (early returns, `catch`, success) carries `files` (absolute, from `inputs.testFiles`; `[]` when not declared or on failure) and `root` (`null` on failure); hoist them into variables declared before `retryHook` (as `routedEnvs` is, `verify.js:664`), assigned where `routed` is computed (the `nestedRun` branch leaves them `[]`/`null`), and pass `measure: { files, root }` at both sites.
- [ ] **Step 5: Run** `node --test tests/bin-lib/test-cost tests/bin-lib/verify tests/bin-lib/test-runs` plus every file Step 1 named — Expected: PASS.
- [ ] **Step 6: Real-input probe with an independent count:** run `node plugin/bin/verify.js` (or `ct-test-run`) once on `tests/bin-lib/test-cost/preload.test.js` with the counter forced on, read the appended cost line's `processStarts`, and compare with an independent count taken by a test-owned copy of `nodes.jsonl` plus git trace files (e.g. a scratch wrapper that copies the run folder before `finishRun`). Record both numbers in the task report; no shipped debug variable.
- [ ] **Step 7: Prose sweep:** update `test-cost.md`'s and `test-runs.md`'s `processStarts: null` statements (and `test-runs.md:61`'s `perFile: null`) and `docs/plugin-structure.md`'s `test-cost/` row to name `process-starts.js`/`preload.js` and the null rule. Run `node --test tests/` suites that pin those files (grep `tests/` for `processStarts: null`).
- [ ] **Step 8: Commit** `Run the process-start counter around measured commands (refs #6628)`.

### Task 4: Overhead measurement and ship decision

**Files:**
- Modify: `plugin/bin/lib/test-cost/process-starts.js` (`COUNTER_ENABLED` value only)

- [ ] **Step 1: Measure** (no committed code; scratch script in the session scratchpad): claude-tweaks' whole suite (`node tools/run-tests.js` full) and dispatch's `core` suite (`/Users/thomasholknielsen/Code Workspaces/dispatch/hub/packages/core`, its `test:unit` script), three runs each with and without the counter, arms interleaved, each through `measure.prepare`/`collect` with `enabled` true/false, CPU = `cpuUserMs + cpuSystemMs`. Compute both medians and the ratio per repository.
- [ ] **Step 2: Set** `COUNTER_ENABLED = true` only when both ratios are under 2%; otherwise `false`.
- [ ] **Step 3: Record and verify `AC7.1: the PR records six timings per repository, two medians, and a constant matching the under-2% rule`** — the six timings per repository, the two medians, the ratios and the constant's value in a file under the run's pipeline folder, append that table to the draft PR's body as an `## Overhead measurement` section (`gh pr view --json body`, append, `gh pr edit --body-file`), read it back with `gh pr view` to verify AC7.1, and log one `decisions.md` line naming it.
- [ ] **Step 4: Run** `node --test tests/bin-lib/test-cost` with the shipped value — Expected: PASS (tests force `enabled`).
- [ ] **Step 5: Commit** `Set the process-start counter's shipped state from the overhead measurement (refs #6628)`.

## Spec coverage map

AC1.1 Tasks 2-3; AC2.1 Task 2; AC3.1 Task 2; AC3.2 Task 2; AC4.1 Tasks 2-3; AC5.1 Tasks 1-3; AC6.1 Task 1; AC7.1 Task 4; AC8.1 Tasks 1-2. Gotchas: replaced-env floor note (Task 2 header), `GIT_CONFIG_*` (constraint), main thread (Task 1), argv premise (probed at planning), minimal loads (Task 1), quoting (Task 2 AC3.1), trace parsing avoided (file counting).
