# Hook Records Heavy Runs Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give the plugin's one hook dispatcher the machine lane's own handler, so a machine whose lane is recording learns which commands are heavy and measures their runs. Also take in order #6852's promise F4: a watcher whose call never runs stops looking for its shell.

**Architecture:** One module, `plugin/bin/lib/hooks/lane.js`, has four entry points: `beforeCall`, `afterCall`, `sessionStartLine` and `modeChangeRefusal`. The skip path in `hooks.js` calls it right before `process.exit(0)`, and the full-path event modules call it otherwise, so the lane sees each Bash hook process exactly once. Lane modules load lazily, and only after the mode read says the lane is on.

F4 adds a per-call marker file. `beforeCall` writes the marker before it starts a watcher, and `afterCall` removes it. The watcher's search stops when the marker is gone, or after a fixed bound.

**Tech Stack:** Node 18+ CommonJS, `node --test`, no dependencies.

**Spec:** `.claude-tweaks/pipelines/2026-12-09T172134-spec-6858/work/6858-spec.md` (record #6858). F4 is row F4 of #6852's Cross-Spec Promises table.

Scope keywords: startWatcher, GUARDED_PROGRAM_WORDS

## Global Constraints

- The lane never blocks, delays, rewrites or adds output to a call. The before-call and after-call steps always return no hook output. The only lane output is the mode-change deny and the session-start line.
- Every lane entry point is synchronous, never throws, and degrades to "no lane" on any read, write or load fault.
- Hook modules read `ctx.env` / `ctx.cwd` only, never `process.env` or `process.cwd()`. `tests/hooks-event-env-conformance.test.js` scans `lane.js` too.
- Every spawn passes `windowsHide: true`. The only spawn is `startWatcher`'s, which already does.
- Mode-change deny reason, verbatim: `ct-lane: the lane's mode is a person's choice. Nothing changed. The person types: ! ct-lane mode <value>`. `<value>` is the first word after `mode`, as the call typed it.
- Session-start line, verbatim: `claude-tweaks: the machine lane is unavailable (<error message>). Heavy runs start without it. Tell the user this once, in your first reply.`
- Nominate threshold: `duration_ms` is a number `>= 5000`. A number below that, or no numeric `duration_ms`, writes nothing.
- `replSession` is always `false`, because the probes' `repl-mode` row reads `pass` and `mode.js`'s `REPL_MODE_OFF` is already `false`. Do not add a REPL detector.
- F4 search bound: `SEARCH_BOUND_MS = 10 * 60 * 1000`. A call can wait at a permission prompt, so the bound is generous. It equals the Bash tool's longest time limit.

## Probed facts (Spec Step 3, headless `claude -p`, Claude Code 2.1.339, 2026-12-09)

- A `PostToolUseFailure` payload carries `duration_ms`: `sleep 6; false` gave 6081, plus `error` and `is_interrupt`.
- With `run_in_background: true`, `PostToolUse` carries the launch's `duration_ms` (2 ms for `sleep 6; echo BG`). A background-only command is therefore never nominated by length. This needs no code; Task 8 records it in `docs/hooks.md`.
- `PostToolUse`'s `cwd` is the folder the call started in, also after `cd sub && …`. No `call-cwd` file is needed.
- A call that a PreToolUse hook denies fires neither `PostToolUse` nor `PostToolUseFailure`. That is why F4 needs the bound as well as the cancel.

## Departures from the spec (logged for Common Step 4.5)

- **Failed calls take the skip path, not a prefilter let-through.** The spec has the prefilter let a `post-tool-use-failure` payload with `duration_ms >= 5000` through to the full handler when the lane is on. Instead, `hooks.js`'s skip path calls `afterCall` for `post-tool-use-failure` too, under the same owner rule as the other two events. `post-tool-use-failure.js` calls `afterCall` when the full path runs. Results:
  - Every failed call removes its F4 marker, whatever its length.
  - A failed 5 s call does not load the full handler.
  - The prefilter needs no mode read.
  - AC 7 holds on both paths.

- **The AC 1 and AC 11 skip-path tests use `echo hi` (primed) instead of `pnpm vitest run`.** Since #6630 a call that may start a test goes to the full handler on a declared-words cache miss, so `pnpm vitest run` cannot be a skip-path payload. AC 1 still runs `pnpm vitest run` (full path), and AC 11 still proves one lane call per process on both paths.

- **F4 is this part's (user decision, 2026-12-09).** The spec's Non-Goals give the watcher's own logic to #6857. F4, from #6857's ratified SDD ruling 3 and owned by #6858 in #6852's promise table, is taken in here on the maintainer's instruction. It adds the marker file as a second before-call side effect, the after-call removal, and the bounded search in `lib/lane/watcher.js`. The spec's Plan Review Clarifications record it.

## Review Focus

1. **A `CLAUDE_PID` that is not a positive integer** (`''`, `'0'`, `'abc'`, `'12x'`) with `parentPid` 0 or absent and no positive `process.ppid` stand-in: no watcher starts, and nothing throws. Any positive integer, 1 included, is a session pid (AC 17). Covered in Task 2.
2. **A `tool_use_id` with path characters** (`../x`, an empty string, absent): no marker is written outside `<laneTmp>/calls/`, and the watcher still starts with `callMarker: null`. Covered in Task 2.
3. **A table file that is unreadable, or a lane home that is a file:** `beforeCall` starts no watcher and `afterCall` exits quietly. The call is never touched. Covered in Tasks 2 and 3.
4. **The refusal and quoting.** `ct-lane 'mode' holding` is still refused, since the tokenizer unquotes. `ct-lane modes x` is allowed. Covered in Task 1.
5. **A call that ends before its watcher finds the shell** (a fast heavy command): the watcher stops at its next search poll, writes no line, and leaves no entry or marker behind. Covered in Task 4.

## AC Coverage

| AC clause | Task |
|---|---|
| AC1.1 | Task 2 (in-process), Task 7 (skip path) |
| AC2.1 AC2.2 AC2.3 | Task 2 |
| AC3.1 | Task 2 |
| AC4.1 AC4.2 | Task 2 |
| AC5.1 AC5.2 | Task 3 |
| AC6.1 AC6.2 AC6.3 | Task 3 |
| AC7.1 | Task 6 (full path), Task 7 (skip path) |
| AC8.1 AC8.2 AC8.3 AC8.4 | Task 1 |
| AC9.1 AC9.2 AC9.3 AC9.4 AC9.5 | Task 5 |
| AC10.1 AC10.2 | Task 8 |
| AC11.1 | Task 7 |
| AC12.1 | Task 1 (corpus), Task 7 (garbage stdin, env conformance) |
| AC13.1 AC14.1 | Task 7 |
| AC15.1 AC15.2 | Task 1 |
| AC16.1 | Task 2 |
| AC16.2 | Task 6 |
| AC17.1 AC17.2 AC17.3 AC17.4 | Task 2 (before the call), Task 3 (after the call) |
| F4 (#6852) | Tasks 2, 3, 4 |

**Scope sweep (Check B):** `plugin/bin/lib/hooks/bash-prefilter.js` builds `PRE_TOOL_USE_WORDS` by flattening every `GUARDED_PROGRAM_WORDS` family, so the `lane` family reaches it with no edit there. `plugin/bin/lane-watcher.js` (`startWatcher`) is called as it is. Task 2 adds one spec field, which `run` passes through untouched. `tests/bin-lib/lane/watcher-entry.test.js` and `tests/bin-lib/lane/watcher.macos.test.js` exercise `startWatcher`/`watch` unchanged and must stay green. `docs/workers/hooks.md` states the corpus rule Task 1 follows. None of these needs an edit beyond what the tasks list.

Waived docs/reference/heavy-run-lane-probes.md: read only — its `bang-command` and `repl-mode` rows read `pass` (so the refusal ships and `replSession` stays `false`); this part changes nothing in it.
Waived plugin/bin/lib/hooks/bash-prefilter.js: no edit — failed calls reach the lane through `hooks.js`'s skip path (see Departures), and the `lane` word family reaches `PRE_TOOL_USE_WORDS` through the existing flatten.

---

### Task 1: The mode-change refusal

**Review risk:** high

**Files:**
- Create: `plugin/bin/lib/hooks/lane.js` (this task adds `modeChangeRefusal` and the module frame)
- Modify: `plugin/bin/lib/hooks/git-command.js` (`GUARDED_PROGRAM_WORDS` gains `lane: Object.freeze(['ct-lane', 'lane.js'])`)
- Modify: `plugin/bin/lib/hooks/pre-tool-use.js` (`run`: the refusal gate)
- Test: `tests/bin-lib/hooks/lane.test.js`
- Test: `tests/hooks-bash-prefilter.test.js`

**Interfaces:**
- Produces: `modeChangeRefusal(command: string, cwd: string) -> string | null`, exported from `lane.js`. `REFUSAL_PREFIX` is the reason text before the value.

- [ ] **Step 1: Write the failing tests.** In `tests/bin-lib/hooks/lane.test.js`, the test `'modeChangeRefusal: refused shapes carry their own value'` asserts that each of these returns the deny reason with its own value:
  - `FOO=1 ct-lane mode recording`
  - `env CT_LANE_HOME=/x ct-lane mode off`
  - `git status && ct-lane mode holding`
  - `ls | ct-lane mode off`
  - `/opt/x/plugin/bin/ct-lane mode holding`
  - `ct-lane mode holding --confirm`
  - `node /x/plugin/bin/lane.js mode recording`
  - `ct-lane 'mode' holding`

  For example, `assert.strictEqual(modeChangeRefusal('ls | ct-lane mode off', '/tmp'), "ct-lane: the lane's mode is a person's choice. Nothing changed. The person types: ! ct-lane mode off")`.

  The test `'modeChangeRefusal: allowed shapes return null'` asserts `null` for:
  - `bash -c "ct-lane mode holding"`
  - `echo ct-lane mode holding`
  - `ct-lane weights --all`, `ct-lane mode`, `ct-lane`, `ct-lane state`, `ct-lane modes x`
  - `node lane.js`
  - `node /x/lane.js status`

  In `tests/hooks-bash-prefilter.test.js`, add `ct-lane mode holding` as a full-path corpus line and `ls -la` as a skip-path line (keep it if it is already there), plus the witness the word-set test needs for each new `lane` word. Read lines 20-110 of that file for how witnesses are declared.
- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test tests/bin-lib/hooks/lane.test.js tests/hooks-bash-prefilter.test.js`
Expected: FAIL — `Cannot find module` for `lane.js`; the corpus line `ct-lane mode holding` takes the skip path
- [ ] **Step 3: Implement `modeChangeRefusal`** with `forEachCommandSegment(command, cwd, handler)` from `./git-command`. Read each segment once (skip it when the handler's 4th argument, `again`, is truthy) and skip heredoc bodies (5th argument). Use the segment's tokens `t` as words. Then:
  1. Drop leading `NAME=value` words (`/^[A-Za-z_][A-Za-z0-9_]*=/`).
  2. If the next word's base name is `env`, drop it and every word after it that starts with `-` or is an assignment.
  3. Refuse when the program's base name is `ct-lane` and the next two words are `mode` and a value.
  4. Refuse when the program's base name is `node`, the next word's base name is `lane.js`, and after it come `mode` and a value.

  Wrap everything in try/catch and return `null` on a throw. The file header states the shapes caught and not caught (spec Technical Approach, "The refusal's matcher").
- [ ] **Step 4: Wire the gate** at the top of `pre-tool-use.js`'s `run`, after `requireEnv`. For a Bash call with a string `tool_input.command`:
  - Require `./lane` inside a try.
  - If `modeChangeRefusal(command, ctx.cwd)` returns a reason, `return denyResult(reason)`.
  - A load or run fault allows.
  - It runs in every mode, with no mode read.

  Add the `lane` family to `GUARDED_PROGRAM_WORDS` with a comment naming the refusal.
- [ ] **Step 5: Add a dispatcher test** in `tests/hooks-lane-recording.test.js` (new): `'AC8: the mode change is denied in every mode, exit 0'`. For each mode `off`/`recording`/`holding` (written as `mode.json` under a fixture `CT_LANE_HOME` via `writeMode`), use `runHookCli(['pre-tool-use'], …)` with `hookEnv` and the fixture home:
  - `ct-lane mode holding` gives `permissionDecision: 'deny'` with the reason ending `! ct-lane mode holding` and `code 0`.
  - `ct-lane state` gives no `permissionDecision`.
- [ ] **Step 6: Run** the three test files above — Expected: PASS.
- [ ] **Step 7: Commit** — `git add` the five files, then `git commit -m "Add the lane's mode-change refusal — deny an agent's ct-lane mode <value> in every mode"`.

### Task 2: Before a call — start the watcher, write the F4 marker

**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/hooks/lane.js` (`beforeCall`, the mode gate, `callMarkerPath`)
- Test: `tests/bin-lib/hooks/lane.test.js`

**Interfaces:**
- Consumes:
  - `effectiveMode({ home, env, platform, replSession })` from `../lane/mode`
  - `laneHome(env, homedir)`, `laneTmp(env, tmpdir)`, `repositoryOf(cwd) -> { key, repository, worktree, worktreeRoot } | null` from `../lane/paths`
  - `commandsOf(text, { cwd, worktreeRoot }) -> [{ name, folder, words }]` from `../lane/names`
  - `readTable(home, key, { now })` and `lookupCall(table, commands) -> { weight, heavyNames, measuringNames, unknownNames, … }` from `../lane/table`
  - `startWatcher(spec, overrides) -> { started, pid } | { started: false, reason }` from `../../lane-watcher`
  - `claudePid(env) -> number | null` from `../run-liveness/process-probe`. Require all of these lazily, after the mode read.
- Produces:
  - `beforeCall(ctx, deps) -> undefined`, where `ctx = { input, cwd, env, homeDir, finalCommand }`. `homeDir` is a function, as in `hooks.js`'s ctx.
  - `deps = { spawn, parentPid, now, platform, tmpdir, lane }`, every key optional. `tmpdir` is a function, default `os.tmpdir`, and `now` defaults to `Date.now`. `startWatcher` gets only the defined keys. `deps.lane` overrides individual lane functions in tests.
  - `laneOn(ctx, deps) -> { on: false } | { on: true, mode, home, tmp }` (shared by every entry point).
  - `callMarkerPath(tmp, callId) -> string | null`: `path.join(tmp, 'calls', callId)` when `callId` matches `/^[A-Za-z0-9_-]{1,128}$/`, else `null`. Task 3 and Task 4 use it.
  - The watcher spec gains one field, `callMarker: string | null`.

- [ ] **Step 1: Write the failing tests** (fixture git repository via `git init` in a temp dir, fixture `CT_LANE_HOME`/`CT_LANE_TMP`, the table written with `nominate`/`recordMeasurement` or as a JSON file at `tableFile(home, key)`, an injected `spawn` that records its arguments and returns `{ pid: 99, on(){}, unref(){} }`):
  - `'AC1: mode off starts nothing and writes nothing'` — no mode file. The spawn is not called, and the fixture home and tmp hold no files afterwards (`readdirSync` recursive is empty or missing).
  - `'AC2: a heavy call starts one watcher with the spec fields'` — table row `apps/web · pnpm vitest run` `state: 'heavy', weight: 4`, cwd = repo root, typed `cd apps/web && pnpm vitest run 2>&1 | tail -3`.
    - The spawn is called once with `process.execPath`, `[<plugin>/bin/lane-watcher.js, <path under CT_LANE_TMP/watcher-specs/>]` and `{ detached: true, stdio: 'ignore', windowsHide: true }` (plus `env`).
    - The spec file holds `v: 1, weight: 4, waitedMs: 0, startedWithoutRoom: false, entryId: null, mode: 'recording', asker: 'main', callId: <tool_use_id>` and `commands` `[{ name: 'apps/web · pnpm vitest run', state: 'heavy', … }, { name: 'apps/web · tail -<n>', state: 'unknown', … }]`.
    - The spec holds `callMarker === path.join(tmp, 'calls', <tool_use_id>)`, and that file exists.
    - `beforeCall` returns `undefined`.
  - `'AC3: two heavy commands start one watcher with the heaviest weight'` — `pnpm exec tsc --noEmit && pnpm vitest run` with weights 1 and 4 gives one spawn and `weight: 4`.
  - `'AC4: measuring only starts a watcher with weight null; unknown and not-heavy start none'`.
  - `'AC16: the watcher gets finalCommand, names come from the typed text'` — typed `npm test`, `finalCommand` `ct-test-run -- npm test`, row `. · npm test` heavy gives `callText === 'ct-test-run -- npm test'` and the only command named `. · npm test`.
  - `'AC17: the session pid'` — `CLAUDE_PID=4242` gives `sessionPid 4242`; unset gives the injected `parentPid`; `CLAUDE_PID` in `['', '0', 'abc', '12x']` with `parentPid: 77` gives `sessionPid 77`; with neither a positive integer (`CLAUDE_PID` `'abc'` and `parentPid: 0`) no watcher starts, as AC 17 states (any positive integer counts, 1 included). A cwd in no repository starts nothing and writes nothing.
  - `'subagent call: asker subagent, agentId kept'`.
  - `'Review Focus 2: an unsafe tool_use_id writes no marker and still starts the watcher'` — ids `'../x'`, `''`, absent give `callMarker: null`, one spawn, and no file outside `watcher-specs/`.
  - `'Review Focus 3: an unreadable lane fails quiet'` — `deps.lane.readTable` throws, so there is no spawn, `undefined` is returned, and nothing is thrown.
- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test tests/bin-lib/hooks/lane.test.js`
Expected: FAIL after Step 1 — `beforeCall is not a function` (the file exists from Task 1)
- [ ] **Step 3: Implement.** `laneOn` reads `effectiveMode({ home: laneHome(env, homeDir()), env, platform: deps.platform ?? process.platform, replSession: false })`. `mode: 'off'` means `{ on: false }`, whatever `offBecause` is. `beforeCall` follows the spec's Deliverables "Before a call" bullet in its order.
  - `askedAt` is `new Date(deps.now()).toISOString()`. `deps.now` defaults to `Date.now`.
  - The session pid is `claudePid(env) ?? deps.parentPid ?? process.ppid`. Anything that is not a positive integer starts nothing (AC 17: any positive integer counts).
  - Before calling `startWatcher`, write the marker: `ensureOwnDir(path.join(tmp,'calls'), TMP_VAR)` (from `../suite-slot`), then `writeFileSync(marker, JSON.stringify({ v: 1, callId, sessionPid, at }), { mode: 0o600 })`.
  - Prune markers in that folder whose mtime is more than 1 h old (any error ignored). A marker write fault sets `callMarker: null` and still starts the watcher.
  - Build `startWatcher`'s overrides with only the keys whose value is defined, since `startWatcher` merges `{ ...startDeps, ...overrides }` and an explicit `spawn: undefined` would replace `cp.spawn`. Pass `env` always, and `spawn` only when `deps.spawn` is a function. `deps.tmpdir` is a function returning a string, defaulting to `os.tmpdir`. Passing `env` already places the spec folder under the same `laneTmp` (`startWatcher` resolves `laneTmp(d.env, d.tmpdir())`), so pass `tmpdir: deps.tmpdir` only when it is given. Read `startWatcher`'s `startDeps` in `plugin/bin/lane-watcher.js` before writing this.
  - If `startWatcher` returns `started: false`, remove the marker.
  - The whole body is one try whose catch returns `undefined`.
- [ ] **Step 4: Run** the same command — Expected: PASS.
- [ ] **Step 5: Commit** — `git commit -m "Add the lane's before-call step — start one watcher for a heavy or measured call"`.

### Task 3: After a call — nominate, and cancel the watcher's search

**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/hooks/lane.js` (`afterCall`)
- Test: `tests/bin-lib/hooks/lane.test.js`

**Interfaces:**
- Consumes: `laneOn`, `callMarkerPath` (Task 2); `nominate(home, key, repository, names, { now })` from `../lane/table`; `repositoryOf`, `commandsOf`.
- Produces: `afterCall(ctx, deps) -> undefined`, where `ctx = { input, cwd, env, homeDir }` and `deps` is as Task 2's.

- [ ] **Step 1: Write the failing tests:**
  - `'AC6: a 95 s call adds its command as measuring'` — `pnpm --filter web build` with `duration_ms: 95000` gives a row with `state: 'measuring'`.
  - `'AC6: a 4999 ms call leaves the table byte-identical'` (compare the file's bytes before and after).
  - `'AC6: a && b of 6 s adds only the unknown b'`.
  - `'AC5: a not-heavy row judged 8 days ago is nominated again; 6 days ago it is not'` (the `judgedAt` set relative to the injected `now`).
  - `'no numeric duration_ms writes nothing'` (`'6000'` as a string, absent).
  - `'AC17: a cwd in no repository writes nothing'`.
  - `'F4: afterCall removes the call marker whatever the duration'` — a marker at `callMarkerPath(tmp, id)` is gone after an `afterCall` with `duration_ms: 10`. A missing marker throws nothing.
  - `'F4: mode off removes no marker and writes nothing'`.
- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test tests/bin-lib/hooks/lane.test.js`
Expected: FAIL after Step 1 — `afterCall is not a function`
- [ ] **Step 3: Implement.** After `laneOn`:
  1. Unlink `callMarkerPath(tmp, input.tool_use_id)` when non-null, ignoring every error.
  2. Then, when `typeof input.duration_ms === 'number' && input.duration_ms >= 5000` and `repositoryOf(input.cwd)` is not `null`, call `nominate(home, repo.key, repo.repository, commandsOf(text, { cwd: input.cwd, worktreeRoot: repo.worktreeRoot }).map(c => c.name), { now })` once.
  
  Never restate the table's rules; `nominate` skips held rows itself. Use one try, and the catch returns `undefined`.
- [ ] **Step 4: Run** — Expected: PASS.
- [ ] **Step 5: Commit** — `git commit -m "Add the lane's after-call step — nominate long calls and end the watcher's search"`.

### Task 4: F4 — the watcher stops searching for a call that ended or never ran

**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/lane/watcher.js` (the search loop, the finally, the `SEARCH_BOUND_MS` export)
- Test: `tests/bin-lib/lane/watcher.test.js` (beside the `AC3.x` search tests, ~line 1200; use its `watchWorld`/`specOf`/`procs` helpers)

**Interfaces:**
- Consumes: `spec.callMarker: string | null` (Task 2).
- Produces: `SEARCH_BOUND_MS = 600000`, exported from `watcher.js`.

- [ ] **Step 1: Write the failing tests:**
  - `'F4: a marker removed before the shell is found ends the search with no line and no entry'` — `spec.callMarker` names a file in the test's temp dir, deleted from the `listing` callback at `e === 2000` (the shell never appears and the session lives on). The last listing is at 2000 or the next poll, and `w.lines()`, `w.entries()`, `w.measurements` are all empty.
  - `'F4: the search stops at SEARCH_BOUND_MS when the shell never appears'` — the marker is kept, the session lives to `Infinity`, and the last listing time is in `[SEARCH_BOUND_MS, SEARCH_BOUND_MS + POLL_MS]` with no lines.
  - `'F4: a shell found in the same poll the marker is gone is still measured'` — the marker is deleted and the shell appears in the same listing, giving one `done` line.
  - `'F4: the watcher removes its marker when it ends'` — after a normal measured run, the marker file is gone.
  - `'callMarker null keeps the session and bound stops only'`.
  
  The existing `AC3.2` (give back at 30 s) and `AC3.4` tests must still pass.
- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test tests/bin-lib/lane/watcher.test.js`
Expected: FAIL after Step 1 — the F4 tests fail (the search runs until the session ends)
- [ ] **Step 3: Implement.** In the search loop, after `acquireShell` returns `null` and before the give-back check:
  - If `spec.callMarker` is a string and `!deps.fsImpl.existsSync(spec.callMarker)`, then `giveBack(); return;`.
  - If `at - start >= SEARCH_BOUND_MS`, then `giveBack(); return;`.
  - In the `finally`, unlink `spec.callMarker` through `deps.fsImpl` when it is a string, ignoring errors.
  - Update the file header's watch-loop paragraph: the search ends on session gone, marker gone, or `SEARCH_BOUND_MS`, and cites #6852 F4.
- [ ] **Step 4: Run** `node --test tests/bin-lib/lane/watcher.test.js tests/bin-lib/lane/watcher-entry.test.js` — Expected: PASS.
- [ ] **Step 5: Commit** — `git commit -m "Bound the watcher's shell search — stop when the call ended or never ran (#6852 F4)"`.

### Task 5: The session-start unavailable line

**Files:**
- Modify: `plugin/bin/lib/hooks/lane.js`
- Modify: `plugin/bin/lib/hooks/session-start.js`
- Test: `tests/bin-lib/hooks/lane.test.js`
- Test: `tests/hooks-session-start.test.js`

**Interfaces:**
- Produces: `sessionStartLine(ctx, deps) -> string | null`, where `ctx = { input, cwd, env, homeDir }` and `deps.tmpdir` is as before.

- [ ] **Step 1: Write the failing tests:**
  - `'AC9: an unwritable lane folder gives the unavailable line on startup and resume'` — mode recording, and `CT_LANE_TMP` with its `entries/` made `0o500`. Skip when `process.getuid?.() === 0` or on win32. The line starts `claude-tweaks: the machine lane is unavailable (` and ends `Heavy runs start without it. Tell the user this once, in your first reply.`
  - `'AC9: compact and clear never give it; mode off never does'`.
  - `'AC9: in that state a heavy PreToolUse starts no watcher'` (`beforeCall` with the same fixture: no spawn, no throw).
  - In `tests/hooks-session-start.test.js`: `'lane unavailable line joins additionalContext'`, through the event with an injected env.
- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test tests/bin-lib/hooks/lane.test.js tests/hooks-session-start.test.js`
Expected: FAIL after Step 1 — `sessionStartLine is not a function`
- [ ] **Step 3: Implement.** The line goes out on `source` `startup`/`resume` or a non-string source, only when `laneOn` says on. The checks:
  - Open `tableFile(home, repositoryOf(cwd).key)` for reading when it exists. No repository skips this check.
  - `ensureOwnDir(entriesDir(tmp), TMP_VAR)`.
  - Write and delete one probe file in it.
  
  The first fault's `message` goes in the line. In `session-start.js`'s `run`, push the line into `parts` inside its own try, beside the superpowers notice. Because `beforeCall` writes its spec under `watcher-specs/`, AC 9's fixture makes the whole tmp lane folder unwritable (spec Gotcha).
- [ ] **Step 4: Run** — Expected: PASS.
- [ ] **Step 5: Commit** — `git commit -m "Add the lane's session-start line — report a lane that is on but unusable"`.

### Task 6: Full-path wiring

**Files:**
- Modify: `plugin/bin/lib/hooks/pre-tool-use.js`
- Modify: `plugin/bin/lib/hooks/post-tool-use.js`
- Modify: `plugin/bin/lib/hooks/post-tool-use-failure.js`
- Test: `tests/hooks-lane-recording.test.js`
- Test: `tests/hooks-post-tool-use-failure.test.js`

**Interfaces:**
- Consumes: `beforeCall`, `afterCall` (Tasks 2 and 3).
- Produces: in `pre-tool-use.js`, `laneBefore(ctx, out, deps) -> out`, applied to both of `run`'s returns. `deps.lane` is a test seam replacing the `./lane` module.

- [ ] **Step 1: Write the failing tests** (in-process `runHookCli`, which always takes the full path; mode recording; fixture repo and table):
  - `'AC16: pre-tool-use hands the routed text as finalCommand'` — `run(ctx, { lane: fake, testRoute: { routeBash: () => ({ action: 'route', command: 'ct-test-run -- npm test' }) } })` with typed `npm test` gives a fake `beforeCall` that sees `finalCommand === 'ct-test-run -- npm test'` exactly once.
  - `'a denied call never reaches beforeCall'`.
  - `'AC7: a failed 6 s call nominates; the refusal logging is unchanged'` — a `post-tool-use-failure` event with `duration_ms: 6000` and a worktree-refusal `error` (so the full path runs) adds the row. `tests/hooks-post-tool-use-failure.test.js` still passes.
  - `'post-tool-use full path nominates once'` — `git status` with `duration_ms: 6000`.
- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test tests/hooks-lane-recording.test.js tests/hooks-post-tool-use-failure.test.js`
Expected: FAIL after Step 1 — no row is nominated on the full path
- [ ] **Step 3: Implement.**
  - **`laneBefore`:** do nothing when `out.json?.hookSpecificOutput?.permissionDecision === 'deny'` or the call is not Bash. Otherwise call `beforeCall({ input: ctx.input, cwd: ctx.cwd, env: ctx.env, homeDir: ctx.homeDir, finalCommand: out.json?.hookSpecificOutput?.updatedInput?.command ?? typed }, { spawn: ctx.spawn })` inside a try, and return `out` unchanged.
  - **`post-tool-use.js`'s `run`:** call `afterCall` for a Bash call first, in its own try, before its git work.
  - **`post-tool-use-failure.js`'s `run`:** call `afterCall` for a Bash call first, in its own try.
  
  Each requires `./lane` lazily inside the try. `ctx` already carries `spawn`, `homeDir`, `env`; read `hooks.js`' event tail to confirm the field names before using them.
- [ ] **Step 4: Run** `node --test tests/hooks-lane-recording.test.js tests/hooks-post-tool-use-failure.test.js tests/hooks-pre-tool-use*.test.js` — Expected: PASS.
- [ ] **Step 5: Commit** — `git commit -m "Wire the lane into the full hook path — before-call after routing, after-call on success and failure"`.

### Task 7: Skip-path wiring, the hot-path load, and dispatcher invariants

**Review risk:** high

**Files:**
- Modify: `plugin/bin/hooks.js` (the `require.main` skip branch)
- Modify: `plugin/bin/lib/lane/mode.js` (move the `../atomic-write` and `./log` requires into `writeMode`)
- Modify: `plugin/bin/lib/lane/paths.js` (move the `../suite-slot` require into `ensureEntriesDir`). Exports stay unchanged.
- Modify: `tests/hooks-event-env-conformance.test.js`
- Modify: `plugin/bin/lib/hooks/lane.js`
- Modify: `perf/hooks-prefilter.test.js`
- Test: `tests/hooks-lane-recording.test.js`

**Interfaces:**
- Consumes: `beforeCall`, `afterCall`, `laneOn`.

- [ ] **Step 1: Write the failing tests** (child processes of `node plugin/bin/hooks.js <event>`, since only a real entry takes the skip path; env = `hookEnv` plus fixture `CT_LANE_HOME`/`CT_LANE_TMP`):
  - `'AC11: one lane call per hook process'` — a `--require` preload (written to the test's temp dir) wraps `lib/hooks/lane.js`'s `beforeCall`/`afterCall` through `Module.prototype.require` and appends one line per call to a counter file. Over `pre-tool-use` and `post-tool-use`, with payloads `pnpm vitest run` (skip path) and `git commit -m x` (full path) in a fixture repo, mode recording, there is exactly one line per process.
  - `'skip path: a failed call reaches afterCall once'` — `post-tool-use-failure` with `duration_ms: 6000` and an ordinary error gives one line, and the table gains the row (AC 7 on the skip path).
  - `'AC1: mode off prints what it prints today and writes nothing'` — `pnpm vitest run`, heavy in the table, no mode file. stdout is the same as with an empty `CT_LANE_HOME` and no table (empty), and no file appears under the fixture tmp.
  - `'skip path: a heavy call really spawns the watcher'` — with the mode recording, a heavy row for `node -e 1`, and `CLAUDE_PID` set to a stand-in `sleep 3` child's pid, a skip-path `pre-tool-use` payload leaves `<CT_LANE_TMP>/watcher-specs/` empty again within 5 s. The watcher deletes its spec file on start, so this proves a real `lane-watcher.js` started, and exits once the stand-in ends.
  - `'garbage stdin still exits 0'` for `pre-tool-use`, `post-tool-use`, `post-tool-use-failure` with mode recording. `tests/hooks-dispatcher.test.js`'s invariant must still pass.
  - `'the hot path loads only fs, path and paths for an off lane'` — in a child process, `require('plugin/bin/lib/lane/mode.js')` then print `Object.keys(require.cache)`. Only `mode.js` and `paths.js` from `plugin/` are loaded.
- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test tests/hooks-lane-recording.test.js`
Expected: FAIL after Step 1 — the skip path makes no lane call
- [ ] **Step 3: Implement.** In `hooks.js`'s skip branch, after the `EARLY.json` write and before `process.exit(0)`, one `try { … } catch {}`:
  1. Run only when the event is one of `pre-tool-use`, `post-tool-use`, `post-tool-use-failure`.
  2. Parse `EARLY.raw` and require `tool_name === 'Bash'`.
  3. Require `./lib/lane/paths` and `./lib/lane/mode`, then call `effectiveMode({ home: laneHome(process.env, os.homedir()), env: process.env, platform: process.platform })`.
  4. Only when that is not `off`, require `./lib/hooks/lane` and call `beforeCall` (finalCommand = `EARLY.json?.hookSpecificOutput?.updatedInput?.command` ?? typed) or `afterCall`. ctx is `{ input, cwd: input.cwd, env: process.env, homeDir: os.homedir }`, and deps are `{}` so `startWatcher` uses its own default spawn.
  
  The comment states the owner rule: the skip path calls the lane only because the full path will not run in this process. Make the mode/paths requires lazy as listed, and list `lane.js` in the env-conformance test.
  
  In `perf/hooks-prefilter.test.js`, add two timings under the existing skip-path budget:
  - A skip-path call with the mode recording and a table that does not hold the command (AC 13).
  - A skip-path call with no mode file (AC 14).
  
  Both pass `CT_LANE_HOME`/`CT_LANE_TMP` under `SANDBOX`.
- [ ] **Step 4: Run** `node --test tests/hooks-lane-recording.test.js tests/hooks-dispatcher.test.js tests/hooks-event-env-conformance.test.js tests/bin-lib/lane/mode.test.js tests/bin-lib/lane/paths.test.js` and `npm run test:perf` — Expected: PASS.
- [ ] **Step 5: Commit** — `git commit -m "Wire the lane into the hook skip path — one lane call per process, lazy loads on the hot path"`.

### Task 8: End to end on macOS, and the docs

**Files:**
- Create: `tests/hooks-lane-recording.macos.test.js`
- Modify: `docs/hooks.md`
- Modify: `docs/plugin-structure.md`

- [ ] **Step 1: Write the test** `'AC10: a measured call end to end'`. It is skipped unless `process.platform === 'darwin'`. In a fixture repo with the mode recording:
  1. A `post-tool-use` payload `node burn.js` with `duration_ms: 6000` nominates it. `burn.js` keeps one core busy for 6 s.
  2. A stand-in session process (`node -e` that waits for a go-file, then spawns `bash -c 'node burn.js'` as its child and waits for it) has its pid set as `CLAUDE_PID`.
  3. A `pre-tool-use` payload for `node burn.js` through a real `node plugin/bin/hooks.js pre-tool-use` starts the real watcher. Then write the go-file.
  4. Poll the lane log for up to 30 s. It holds exactly one `"event":"run"` line with `ended: 'done'`, `commands` holding the name, and `cpuMs >= 4000`.
  
  The bash `-c` text must hold the call text, so match what `findShell` looks for (`eval '<text>' <` is preferred, and a plain substring is accepted).
- [ ] **Step 2: Run the end-to-end test**

Run: `node --test tests/hooks-lane-recording.macos.test.js`
Expected: PASS on this Mac (written after the code it checks, so there is no FAIL run)
- [ ] **Step 3: Docs.** In `docs/hooks.md`, add a "Machine lane" bullet covering:
  - The log tier for recording.
  - The block tier for the mode refusal, with the shapes it catches and does not catch (spec Technical Approach).
  - The inform tier for the unavailable line.
  - That a background call's `duration_ms` is its launch's, so it is never nominated by length (probe above).
  - That failed calls go through the skip path's `afterCall`.
  - The F4 marker and bound.
  
  Also update the prefilter paragraph: the `lane` word family, and the skip path calling the lane. In `docs/plugin-structure.md`, add `lib/hooks/lane.js` to the hooks module list.
- [ ] **Step 4: Run** `node --test tests/docs-*.test.js` if such conformance files exist (`ls tests | grep -i doc`) — Expected: PASS.
- [ ] **Step 5: Commit** — `git commit -m "Test the lane end to end on macOS and document the machine lane hook"`.
