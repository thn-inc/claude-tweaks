# Watcher Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the heavy-run lane's watcher (#6857): a detached process that finds a Bash call's shell, owns its lane entry, samples per-command CPU once a second, and on the shell's end writes the one closing `run` line and the weights-table measurements, plus the once-a-minute outside-load line.

**Architecture:** All logic lives in `plugin/bin/lib/lane/watcher.js` with every clock, process read, signal hook and lane write injected through `deps`; `plugin/bin/lane-watcher.js` is the thin detached entry (`run`) plus `startWatcher`, which the (not yet built) hook will call. The lane's own modules (`entries.js`, `log.js`, `table.js`, `paths.js`, all on main from #6854/#6855) are the only stores; the watcher adds three tmp folders and no second store.

**Tech Stack:** Node 18+ CommonJS, `node:test`, `ps`/`/usr/bin/osascript` on macOS, `/proc` on Linux.

**Spec:** `.claude-tweaks/pipelines/2026-12-09T062904-spec-6857/work/6857-spec.md` (record #6857). Probe results: `docs/reference/heavy-run-lane-probes.md`; the macOS rusage reader to port is `tools/lane-probes/proc-read.js` (port it, never require it — `tools/` does not ship).

## Global Constraints

- Constants (spec, Data/API Surface), exported from `watcher.js`: `FIRST_POLL_MS = 50`, `FIRST_POLL_FOR_MS = 5000`, `POLL_MS = 1000`, `GIVE_BACK_MS = 30000`, `OUTSIDE_LOAD_EVERY_MS = 60000`, `MINUTE_START_SLACK_MS = 2000`, `MARKER_KEEP_MS = 600000`; plus `CPU_TOTALS_TIMEOUT_MS = 5000` (the osascript limit).
- Folders under `laneTmp(env, tmpdir)` (`paths.js`), each created through `ensureOwnDir(dir, TMP_VAR)` (`plugin/bin/lib/suite-slot.js`): `watcher-specs/`, `claims/`, `outside-load/`. Entries live only in `entriesDir(tmp)` via `entries.js`.
- The watcher never signals, waits on, or writes to the call's processes, and writes nothing to stdout/stderr. A failure costs at most that call's measurement; `run` returns 0 on every path.
- Only the process whose `takeForRemoval` returned the entry writes the closing line; a run has exactly one closing line.
- Every `spawn`/`execFileSync` call carries a literal `windowsHide: true` key in its own options object literal (no spread). From `.claude/skills/gh-api-module-pattern/SKILL.md`, verbatim: "**Every real spawn passes `windowsHide: true` in a form `tests/windows-hide-spawn-conformance.test.js` can see.** The scan reads each `child_process` call's own argument text: it accepts a literal `windowsHide` key there, or a bare identifier as the whole options argument whose own `const X = { … }` literal names it". Also verbatim: "always an argv array, never a shell string (no injection surface, no quoting bugs)."
- CLI entry, from `.claude/skills/gh-api-module-pattern/cli-wrapper-contract.md`, verbatim: "Logic lives in an exported `run(argv, deps)`; every side effect (…) goes through `deps` so tests inject fakes." and "It exports `run` and `realDeps`; `argv` is `process.argv.slice(2)`, and `run` returns an integer exit code or a Promise of one." and "Above the guard and in everything `run` calls there is no `process.exitCode`, `process.exit()`, `process.chdir()` or write to `process.env`." and "Tests call the CLI through `tests/helpers/run-cli.js` (`runCli`, or `runCliSync` for a synchronous `run`), passing an absolute `cliPath`". The guard is the async form already used in `plugin/bin`: `if (require.main === module) run(process.argv.slice(2), realDeps).then((code) => { process.exitCode = code; });`
- macOS-only tests live in `*.macos.test.js` (`tests/macos-only-tests-conformance.test.js`), run by `node tools/run-tests.js --macos`; `tests/bin-lib/engine/worker.macos.test.js` is the pattern (`{ skip: process.platform !== 'darwin' && '…' }`).
- Source scans to keep green for new `plugin/bin` code: `tests/windows-hide-spawn-conformance.test.js`, `tests/path-guard-conformance.test.js` (no bare `fs.existsSync`/`fs.realpathSync`), `tests/bin-lib/cli-entry-conformance.test.js`, `tests/bin-lib/exit-code-conformance.test.js`, `tests/path-containment-conformance.test.js`, `tests/claude-plugin-root-require-conformance.test.js`. Each task touching `plugin/bin` runs them.
- Governing skills checked and not applying: `suite-slot-test-env` (no test spawns `verify.js`/`run-tests.js`), `lock-race-test-seam` (no `file-lock.js` lock; claims/markers are `wx` creates whose one-winner property the tests show directly), `windows-checkout-test-parity` (the lane cannot be switched on on Windows, so no watcher starts there; `platform` is still a parameter of both reads).
- Premise correction (probed 2026-12-09 on this Mac, Claude Code's Bash tool, logged in `decisions.md` as `premise reversed:`): `ps -axww -o pid=,ppid=,time=,command=` printed the call's shell as `… eval 'echo '"'"'q8marker'"'"' …' < /dev/null && pwd -P >| /tmp/claude-…-cwd` — each `'` as `'"'"'` (not `'\''`) and a newline as the four characters `\012` on one line. `findShell` therefore matches four forms (Task 2), and `listProcesses` still joins continuation lines, as the spec's Lane-probes Gotcha requires.

## Review Focus

1. A call whose shell is found and gone between two samples (a sub-second call): it still gets one closing line with `wallMs >= 0`, its CPU from the find-sample totals, and `withRoom` from the one interval. Test: Task 4 `RF1`.
2. The session process ends before any shell is found: the watcher gives its entry back with `takeForRemoval`, writes no line and returns. Test: Task 4 `RF2`.
3. A call holding the same command twice (`pnpm test && pnpm test`): figures are kept per command position, never collapsed by name, so `perCommand` has two entries and `recordMeasurement` is called twice. Test: Task 3 `RF3` and Task 4 `RF3`.
4. `readCpuTotals` failing on every sample (osascript blocked or timing out): the run ends `watcher-gone` with `cpuMs: null` and no table write, never a cost of 0. Test: Task 6 `RF4`.
5. A claim file that is unreadable or half-written (claimer died between create and write): treated as held (skipped), never deleted, so two watchers can never follow one shell; the cost is one unmeasured call. Test: Task 2 `RF5`.

---

### Task 1: Process reads

**Role:** integration

**Files:**
- Create: `plugin/bin/lib/lane/watcher.js`
- Create: `tests/bin-lib/lane/watcher.test.js`
- Waived `tools/lane-probes/proc-read.js`: read only, as the source this task ports.
- Waived `docs/reference/heavy-run-lane-probes.md`: read only, its `short-process-build` and `identical-calls` sections fix the reader per platform, the 50 ms polling and the `wx` claim this plan builds.
- Waived `plugin/bin/lib/verify/run.js`: read only, its `readProcStats` field split is the pattern.
- Waived `plugin/bin/lib/engine/worker.js`: read only, its `listProcesses`/`descendantsOf` are the pattern; not required (they read neither CPU nor command lines).
- Waived `plugin/bin/lib/run-liveness/process-probe.js`: read only, its `psEnv` (`LC_ALL=C`, `TZ=UTC`) is copied as literals.

**Interfaces:**
- Produces: `parsePsTime(text: string) -> number|null` (ms); `programsOf(command: string) -> string[]`; `listProcesses({ platform, execFileSync, fsImpl, env }) -> Array<{ pid, ppid, cpuMs, command }>`; `readCpuTotals(pids: number[], { platform, execFileSync, fsImpl, env }) -> Map<pid, { ownMs, childrenMs }>` (throws when the read as a whole fails — the sample is unreadable; a single pid it could not read is left out); `descendantsOf(pid, processes) -> process[]` (breadth-first, parent before child); the constants in Global Constraints.

- [ ] **Step 1: Write the failing tests** in `tests/bin-lib/lane/watcher.test.js` (fakes only: an `execFileSync` fake recording `(file, args, opts)` and returning canned text; an `fsImpl` fake over a `{ '/proc/12/stat': '…' }` map):
  - `parsePsTime`: `'0:01.50'→1500`, `'12:03.25'→723250`, `'1:02:03.00'→3723000`, `'2-01:00:00.00'→176400000`, `'x'→null`.
  - `programsOf`: `'node /opt/homebrew/bin/pnpm vitest run'→['node','pnpm','vitest']`; `'/usr/local/bin/jest.js --ci'→['jest','--ci']`; `'python3.11 -m x'→['python<n>.<n>','-m','x']`.
  - darwin `listProcesses`: called with `('ps', ['-axww','-o','pid=,ppid=,time=,command='], opts)` where `opts.env.LC_ALL === 'C'` and `opts.windowsHide === true`; parses `'  10     1   0:00.10 /bin/zsh -c eval \'a\n'` followed by a line `'b\' && pwd -P'` (no pid/ppid/time head) into one process whose `command` is the two lines joined by `\n`; a later normal line is its own process.
  - linux `listProcesses`: a `stat` whose comm is `(a) b (c)` splits after the last `)`; `cpuMs` = (utime+stime)/CLK_TCK×1000 with CLK_TCK read once from `getconf CLK_TCK`; `cmdline` NULs become spaces.
  - linux `readCpuTotals([12, 13])`: fields 14–17 give `{ ownMs, childrenMs }`; a pid whose stat read throws is left out of the Map.
  - darwin `readCpuTotals([12, 13])`: one call `('/usr/bin/osascript', ['-l','JavaScript','-e', <script>, '12', '13'], opts)` with `opts.timeout === 5000` and `windowsHide: true`; the fake returns `proc-read.js`'s output shape (line 1 base64 timebase `{numer:1, denom:1}`; rows `'<pid> 0 <base64 rusage_info_v1>'` built with `ri_user_time`@16, `ri_system_time`@24, `ri_child_user_time`@96, `ri_child_system_time`@104 as LE u64 nanoseconds) → exact ms; a row with rc ≠ 0 is left out; when the fake throws (timeout), `readCpuTotals` throws; `readCpuTotals([])` returns an empty Map without calling `execFileSync`.
  - `descendantsOf(1, …)` returns a tree breadth-first, parent before child.

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/bin-lib/lane/watcher.test.js`
Expected: FAIL with "Cannot find module '../../../plugin/bin/lib/lane/watcher'"

- [ ] **Step 3: Implement the reads in `plugin/bin/lib/lane/watcher.js`.** Port `PS_TIME`, `PS_LINE`, `parseProcStat`, `RUSAGE_JXA`, `decodeRusage` and the CLK_TCK cache from `tools/lane-probes/proc-read.js`, renaming the result fields to `ownMs`/`childrenMs`. Differences from the probe: the darwin `ps` env is `{ ...env, LC_ALL: 'C', TZ: 'UTC' }`; a line not matching `PS_LINE` is appended to the previous process's command with `'\n'` (dropped when there is none); the osascript call gets `timeout: CPU_TOTALS_TIMEOUT_MS` and a failure throws instead of returning an empty Map. A header comment states the module never signals or waits on a process.

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test tests/bin-lib/lane/watcher.test.js`
Expected: PASS

- [ ] **Step 5: Real-input probe (scratch, not committed).** Against this Mac: `node -e` that requires `watcher.js`, runs `listProcesses({})` and `readCpuTotals` over `[process.pid, process.ppid]`, and prints the process count and both totals. Independent count: `ps -axo pid= | wc -l` run in the same Bash call; the two counts agree within 5. Write the output to `$PIPELINE_RUN_DIR/evidence/task1-probe.txt` (absolute run-dir path, `mkdir -p` first) and log one `AC evidence` decision entry citing it (`log-decision.js --section /build --status AUTO --step "AC evidence" --text-file`).

- [ ] **Step 6: Run the source scans** `node --test tests/windows-hide-spawn-conformance.test.js tests/path-guard-conformance.test.js tests/path-containment-conformance.test.js tests/claude-plugin-root-require-conformance.test.js` — Expected: PASS.

- [ ] **Step 7: Commit** — `git add plugin/bin/lib/lane/watcher.js tests/bin-lib/lane/watcher.test.js`; message `Add the watcher's process reads — ps/proc listing and finished-children CPU totals (#6857)`.

### Task 2: Finding and claiming the shell

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/lane/watcher.js`
- Test: `tests/bin-lib/lane/watcher.test.js`

**Interfaces:**
- Consumes: Task 1's process shape.
- Produces: `callTextForms(callText) -> string[]` — in order: verbatim; each `'`→`'"'"'`; each `'`→`'\''`; then each of those three with every `\n` replaced by the four characters `\012` (duplicates removed). `findShell({ sessionPid, callText, processes, claimed: Set<pid> }) -> pid|null` — lowest pid among direct children of `sessionPid` whose `command` includes any form and that is not in `claimed`. `claimShell({ claimsDir, shellPid, watcherPid, processes, now, fsImpl }) -> boolean` — `wx` create of `<claimsDir>/shell-<shellPid>.claim` holding `{ v: 1, watcherPid, shellPid, claimedAt: <ISO of now> }`; on EEXIST reads it: stale when its `watcherPid` is absent from `processes` or that process's command does not include `lane-watcher.js` → unlink and one more `wx` try (losing it → false); unparseable → held (false, never deleted). `acquireShell({ sessionPid, callText, processes, claimsDir, watcherPid, now, fsImpl }) -> pid|null` — repeats findShell/claimShell, adding each refused pid to a per-call `claimed` set, until a claim succeeds or findShell returns null. `claimPath(claimsDir, shellPid) -> string`.

- [ ] **Step 1: Append the failing tests** (real `fs` in a `scratchDir` from `tests/helpers/tmp-dir.js`; fake listings):
  - `AC1.1: findShell returns the session child holding the call text`, and `AC1.2: it ignores a matching grandchild, a match under another session pid, and a claimed shell` (each alone returns null).
  - `findShell matches the quote-escaped and \\012 forms`: callText `echo 'x'` found in a command holding `eval 'echo '"'"'x'"'"''` and in one holding `'echo '\''x'\'''`; callText `'a\nb'` found in a command holding `a\012b` (literal backslash) and in one holding a real newline (the Lane-probes Gotcha's two-line call text, built through Task 1's continuation-line join from a fake `ps` output).
  - `AC2.1, AC2.2: two watchers claim two identical calls' shells`: one fake listing with session 100, shells 201 and 202 with the same text, and watcher processes 301/302 whose commands hold `lane-watcher.js`; `acquireShell` for 301 then 302 returns two distinct pids, and both `shell-201.claim` and `shell-202.claim` exist with `{ v: 1, watcherPid, shellPid, claimedAt }`; a third `acquireShell` returns null.
  - `AC17.1: a claim whose watcherPid is gone is deleted and claimed anew`; `AC17.2: a claim whose watcherPid runs something other than lane-watcher.js is deleted and claimed anew`; `AC17.3: a claim held by a live lane-watcher.js process is skipped` (returns false, file unchanged).
  - `RF5: an unparseable claim file is skipped and left in place`.

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test --test-name-pattern="AC1\.|AC2\.|AC17\.|RF5|012 forms" tests/bin-lib/lane/watcher.test.js`
Expected: FAIL with "findShell is not a function"

- [ ] **Step 3: Implement** the Produces list above in `watcher.js`. `fsImpl` defaults to `require('fs')`; the claim is written with `fsImpl.writeFileSync(path, json, { flag: 'wx' })`.

- [ ] **Step 4: Run test to verify it passes** — same command; Expected: PASS. Then the whole file: `node --test tests/bin-lib/lane/watcher.test.js` — PASS.

- [ ] **Step 5: Commit** — message `Find and claim the call's shell — four printed forms of the call text, one watcher per shell (#6857)`.

### Task 3: Per-command CPU and idle cores

**Role:** judgment
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/lane/watcher.js`
- Test: `tests/bin-lib/lane/watcher.test.js`

**Interfaces:**
- Consumes: `programsOf`, `descendantsOf`, the Task 1 process and totals shapes.
- Produces:
  - `commandCpu({ shellPid, commands, processes, totals, assigned }) -> { byCommand: Array<number|null>, callMs: number|null, dockerByCommand: boolean[] }` — one sample. `commands` is the spec's full list `[{ name, words, state }]` in call order; results are indexed by command position (not keyed by name, so a call holding one name twice keeps both — deliberate deviation from the spec's `Map<name, ms>`, logged at architecture alignment). `assigned` is a caller-owned `Map<childPid, number|'other'|'look-through'>` mutated in place; an assignment is never changed. `totals` is the sample's Map or `null` (unreadable) → all figures `null`; a command with no live assigned process in this sample → 0.
  - `callFigure({ shellPid, processes, totals }) -> number|null` — shell's `childrenMs` + Σ(own+children) over all the shell's live descendants; `null` when `totals` is null or lacks the shell.
  - `totalsPids(shellPid, processes) -> number[]` — `[shellPid, ...descendantsOf(shellPid)]`, the order `readCpuTotals` is given.
  - `idleCores(prevCpus, cpus) -> number` — Σ idle-delta / Σ total-delta × `cpus.length` over `os.cpus()`-shaped arrays (total = user+nice+sys+idle+irq).
- The matching rule (spec Technical Approach, Per command), restated as the decisions the code makes: a command's program is `path.basename(words[0])`; a process matches when one of `programsOf(command)` equals it. New shell children are taken in pid order within a sample; each goes to the earliest matching command with no child yet, else joins the last matching command in call order. A non-matching child whose first program equals the shell's own first program is `'look-through'` and its children are matched as the shell's (recursively); any other non-matching child is `'other'` (callMs only). A command's figure = Σ over its live assigned children and their live descendants of `ownMs + childrenMs`. `dockerByCommand[i]` is true when any live process under command `i` has `docker` among its programs. Peaks (largest per-sample value) are kept by the caller (Task 4), never per-process maxima.

- [ ] **Step 1: Append the failing tests.** Fixture helper `samples(...)` feeding successive `(processes, totals)` pairs through `commandCpu` with one `assigned` Map and taking per-index maxima of `byCommand` and of `callMs`:
  - `AC5.1, AC5.3: tsc then vitest report 11300 and 96000, call 107300` — call `pnpm exec tsc --noEmit && pnpm vitest run`; sample A: child 11 (`node /opt/homebrew/bin/pnpm exec tsc --noEmit`) subtree 11,300; sample B: 11 gone, shell `childrenMs` 11,300, child 12 (`node …/pnpm vitest run`) subtree 96,000 → byCommand `[11300, 96000]`, callMs 107,300.
  - `AC5.2, AC5.4: a subtree sum counts own plus finished children` — one live process `ownMs 200, childrenMs 9000` → 9,200.
  - `AC5.5: a child collected into its parent is counted once` — child read at 5,000 then gone while the command's process `childrenMs` rose by 5,400 → the command's peak is the parent's later sum, not 5,000 + 5,400.
  - `AC5.6: an unreadable totals sample changes no figure` — `totals: null` yields nulls; the maxima are unchanged.
  - `AC5.7: a builtin gets 0` — `cd x && echo y` with no children → `[0, 0]`.
  - `AC16.1: pnpm children go to their commands in order`; `AC16.2: a piped tail goes to its own command` (commands from `commandsOf('cd apps/web && pnpm vitest run 2>&1 | tail -3', { cwd, worktreeRoot })` of `plugin/bin/lib/lane/names.js`, giving names `apps/web · pnpm vitest run` and `apps/web · tail -<n>`); `AC16.3: a forked subshell is looked through` (child `/bin/zsh -c …` under shell `/bin/zsh -c …` matches nothing; its child `node …/pnpm vitest run` is assigned to that command); `AC16.4: an unmatched sleep adds to the call only`.
  - `a child matching a command that already has one joins the last match` (a loop of three `node …/jest` runs all go to one `jest` command).
  - `docker under a command marks that command`.
  - `RF3: two commands with one name keep separate figures`.
  - `AC6.1: idle cores from os.cpus deltas` — two 4-core readings whose deltas give exactly 1.2, 3.0, 1.0 and 0.9 idle cores.

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test --test-name-pattern="AC5\.[1-7][:,]|AC16\.|AC6\.1|RF3|docker under|joins the last" tests/bin-lib/lane/watcher.test.js`
Expected: FAIL with "commandCpu is not a function"

- [ ] **Step 3: Implement** the Produces list in `watcher.js`.

- [ ] **Step 4: Run test to verify it passes** — same command, then the whole file; Expected: PASS.

- [ ] **Step 5: Commit** — message `Attribute the call's CPU to its commands — largest per-sample subtree sum, finished children included (#6857)`.

### Task 4: The watch loop — owning the entry, the search, following, the closing line

**Role:** judgment
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/lane/watcher.js`
- Test: `tests/bin-lib/lane/watcher.test.js`
- Waived `plugin/bin/lib/lane/entries.js`, `plugin/bin/lib/lane/log.js`, `plugin/bin/lib/lane/table.js`, `plugin/bin/lib/lane/paths.js`: consumed unchanged. Spec Gotcha: "A function or field found missing at build is added in that part's module" — if one is, add it there in this task and list it here.

**Interfaces:**
- Consumes: Tasks 1–3; `entries.js`: `writeEntry(dir, entry) -> path`, `readEntries(dir, { isPidAlive }) -> [{ path, entry, alive }]`, `updateEntry(file, patch)` (throws ENOENT when gone), `takeForRemoval(file) -> entry|null`, `newEntryId({ now, pid })`; `log.js`: `appendLine(home, line, { now }) -> { written }`; `table.js`: `recordMeasurement(home, key, name, { at, wallMs, cpuMs, withRoom, startsDocker }, { now })`; `paths.js`: `entriesDir(tmp)`, `ensureEntriesDir(tmp)`, `machine({ hostname, cores }).name`, `TMP_VAR`.
- Produces: `watch({ spec, deps }) -> Promise<void>`, never rejecting. `deps`: `now() -> ms`, `sleep(ms) -> Promise`, `pid`, `home`, `tmp`, `hostname`, `cores`, `cpus() -> os.cpus()-shape`, `listProcesses() -> processes`, `readCpuTotals(pids) -> Map` (throws = unreadable), `isAlive(pid) -> boolean`, `onSignal(signal, handler) -> unsubscribe`, `writeEntry`, `readEntries`, `updateEntry`, `takeForRemoval`, `newEntryId`, `appendLine`, `recordMeasurement`, `fsImpl` (claims and markers). Tests build deps with real `entries`/`log` functions over `scratchDir` home/tmp, a fake clock whose `sleep` advances `now`, a scripted listing/totals/cpus keyed on `now`, and a fake `recordMeasurement` that records its calls.

The loop's decisions (the parts the spec leaves to the builder are marked *decided*):
1. **Own.** `spec.weight === null` (measuring only) → no entry. Else with `spec.mode === 'holding'` and `spec.entryId`: `updateEntry(<entriesDir>/<entryId>.json, { pid })`; on ENOENT `writeEntry` the running entry with that `id` (shape below, `startedAt` = now). Else `writeEntry` `{ v: 1, id: newEntryId(), kind: 'call', state: 'running', pid, shellPid: null, callId, sessionId, asker, agentId, repositoryKey, repository, worktree, commands: <heavy+measuring names in call order>, weight, waitBoundMs: null, askedAt, startedAt: <now ISO>, mode }` (fields from the spec).
2. **Search.** `acquireShell` against a fresh listing every `FIRST_POLL_MS` until `FIRST_POLL_FOR_MS` after start, then every `POLL_MS`. At `GIVE_BACK_MS` with no shell and an entry held: `takeForRemoval`, no line; the search continues. Session pid absent from the listing → give back any held entry the same way (*decided*), write nothing, return.
3. **Late start.** A shell found after give-back → `writeEntry` a new running entry (new id) whose `askedAt` and `startedAt` are the first-seen instant; the closing line then carries that `askedAt`, `waitedMs: 0` and no `startedWithoutRoom`.
4. **Found.** `updateEntry(path, { shellPid })` (ENOENT → entry lost: keep following, but this run writes no closing line and no measurement — another process owns the entry's end). First-seen sample reads totals and `cpus()`.
5. **Follow.** Every `POLL_MS`: listing; shell absent → end. Else `readCpuTotals(totalsPids(...))` (throw → counted unreadable, `totals = null`), `commandCpu` with the persistent `assigned` Map, per-index peaks and the call peak, `dockerByCommand` OR-ed, and `idleCores(prevCpus, cpus())` appended to the interval list. The gone sample also adds its interval.
6. **End.** `wallMs` = gone-sample time − first-seen time. `withRoom` = at least one interval and every one ≥ 1. Held entry → `takeForRemoval`; `null` → write nothing more. A weighted call whose entry was lost (step 4) also writes nothing. Only a non-null `takeForRemoval` result, or a measuring-only call, goes on to `appendLine` the run line: `event: 'run', askedAt, machine, mode, repository, repositoryKey, worktree, asker, commands, weight: spec.weight ?? 0, waitedMs, wallMs, cpuMs: <call peak>, perCommand: [{ name, cpuMs }] per heavy/measuring command, withRoom, startsDocker: <any command>, ended: 'done'`, `startedWithoutRoom: true` only when the spec says so and not late, `measuring: true` only when measuring only. Then per heavy/measuring command in call order, its own try/catch: `recordMeasurement(home, repositoryKey, name, { at: <gone ISO>, wallMs, cpuMs: <that command's peak>, withRoom, startsDocker: <that command's> }, { now: <gone ms> })`.
7. The claim file is removed on every path (`finally`).

- [ ] **Step 1: Append the failing tests**, each driving `watch` to completion:
  - `AC15.1, AC15.3: holding mode takes over the hook's entry` and `AC15.2: an entry already gone is written again with the same id` — both end with exactly one entry of that id whose `pid` is the watcher's (asserted from inside a scripted listing step, before the shell ends).
  - `AC4.1: the found shell pid is written to the entry` — `readEntries(entriesDir(tmp))` shows `shellPid` = the found pid.
  - `AC3.1, AC3.5: the search polls every 50 ms for 5 s, then every second` (recorded `sleep` arguments); `AC3.2: no shell in 30 s gives the weight back and writes no line`; `AC3.3: a late shell gets a running entry from first sight with waitedMs 0` (entry `askedAt === startedAt` = first-seen; line has `waitedMs: 0`, no `startedWithoutRoom` though the spec had it true); `AC3.4: the search stops when the session is gone`.
  - `AC7.1: Scene 1 closing line` — spec weight 1, waitedMs 0; shell seen at t and gone at t+8200; peak call figure 11,300 → one line `{ weight: 1, waitedMs: 0, wallMs: 8200, cpuMs: 11300, ended: 'done' }` with every field named in AC7, and no entry left. `AC7.2: an entry reaped by another process means no line` (the test calls `takeForRemoval` itself mid-run).
  - `AC5.1 via watch: the run line carries perCommand 11300/96000 and cpuMs 107300` (Task 3's AC5.1 samples through `watch`).
  - `AC6.2: a run is with room only when every sample had a core idle` — intervals 1.2, 3.0, 1.0 → `withRoom: true`; 1.2, 0.9, 3.0 → false.
  - `AC8.1, AC8.3: recordMeasurement once per heavy or measuring command` with the exact `(home, repositoryKey, name, { at, wallMs, cpuMs, withRoom, startsDocker }, { now })` arguments and per-command docker; `AC8.2: a call of only not-heavy commands writes nothing to the table` (no `recordMeasurement` call).
  - `AC9.1: a measuring-only call holds no entry` (no entry file at any step) and `AC9.2: its line carries measuring: true and weight 0`.
  - `RF1: a shell gone at the first follow sample still gets one line`; `RF2: the session ending before a shell is found gives the entry back`; `RF3: a name held twice gives two perCommand entries and two measurements`; `an entry lost at updateEntry means no closing line`.
  - `a recordMeasurement throw skips only that command`.

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test --test-name-pattern="AC3\.|AC4\.|AC5\.1 via|AC6\.2|AC7\.|AC8\.|AC9\.|AC15\.|RF1|RF2|RF3: a name|entry lost at updateEntry|skips only" tests/bin-lib/lane/watcher.test.js`
Expected: FAIL with "watch is not a function"

- [ ] **Step 3: Implement `watch`** per the numbered decisions. `ensureOwnDir` creates `claims/` and `ensureEntriesDir(tmp)` the entries folder.

- [ ] **Step 4: Run test to verify it passes** — same command, then the whole file and the source scans of Task 1 Step 6; Expected: PASS.

- [ ] **Step 5: Commit** — message `Run the watch loop — own the entry, find and follow the shell, write the one closing line and the measurements (#6857)`.

### Task 5: The outside-load line

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/lane/watcher.js`
- Test: `tests/bin-lib/lane/watcher.test.js`

**Interfaces:**
- Consumes: `idleCores`, `callFigure`, `totalsPids`, `readEntries`, `appendLine`, `machine`.
- Produces: `laneFigures({ rows, processes, totals }) -> Map<entryId, number>` — for each row with `entry.state === 'running'`, `alive` and an integer `shellPid` present in `processes`, its `callFigure` (rows whose figure is null are left out). `createOutsideLoad({ home, tmp, hostname, cores, appendLine, fsImpl })` → `{ observe({ now, cpus, figures: Map, laneWeight }) }`: at a sample in minute `m = floor(now / 60000)`, if it holds a base for `m - 1` it competes: `wx` create of `<tmp>/outside-load/<YYYY-MM-DDTHH-MM of m-1>.marker`; the winner appends `{ event: 'outside-load', at: <ISO of minute m-1 start>, machine, coresBusyOutside, laneWeight }` with `coresBusyOutside = max(0, (cores − idleCores(base.cpus, cpus)) − Σ(figure − (base.figures.get(id) ?? 0)) / (now − base.now))` rounded to 2 decimals, then deletes markers whose minute is more than `MARKER_KEEP_MS` old. Then, if it holds no base for `m` and `now − m·60000 <= MINUTE_START_SLACK_MS`, it keeps this sample as the base for `m`; a first sample later in the minute keeps no base, so that watcher does not compete next minute. `watch` calls `observe` at each once-a-second sample — the search loop's once-a-second polls included — only while it holds a running entry (spec: "Only a watcher that holds a running entry competes"), with figures from `laneFigures` over `readEntries(entriesDir(tmp), { isPidAlive: deps.isAlive })` and one extra `readCpuTotals` over every running entry's `totalsPids` (a throw → skip `observe` for that sample), and `laneWeight` the summed `weight` of those running rows. To keep the extra read off every sample, `watch` calls it only when `observe` will use the sample: the sample is in a new minute (`needsSample(now) -> boolean`, exported on the same object).

- [ ] **Step 1: Append the failing tests:**
  - `AC10.1: three watchers over one minute write one outside-load line` — three `createOutsideLoad` instances on one tmp/home observe the same base sample at `m·60000 + 500` and next-minute sample at `(m+1)·60000 + 700` → exactly one `outside-load` line (read back with `readLines`) whose `at` is minute m's start ISO.
  - `AC10.2: coresBusyOutside is busy cores minus lane cores, floored at 0` — 8 cores, idle delta giving 2.0 idle cores (6.0 busy), figures rising by 120,000 ms over 60,000 ms (2.0 lane cores) → `4`; a lane rise above busy → `0`; an entry present only at the second sample adds its whole figure; `laneWeight` is passed through.
  - `AC10.3: a watcher whose first sample came after the 2 s slack does not compete` — base at `m·60000 + 2500` → no line and no marker.
  - `AC10.4: laneFigures reads every running entry's call figure` — rows: running/alive with shellPid, running/dead, waiting, running with `shellPid: null` → only the first has a figure.
  - `markers older than 10 minutes are deleted by the winner`; `a watcher still searching for its shell competes while it holds an entry` (through `watch`, with no shell in the listing for the whole minute).

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test --test-name-pattern="AC10\.|markers older|still searching" tests/bin-lib/lane/watcher.test.js`
Expected: FAIL with "createOutsideLoad is not a function"

- [ ] **Step 3: Implement** `laneFigures`, `createOutsideLoad` and the `watch` call site; `outside-load/` is created with `ensureOwnDir`.

- [ ] **Step 4: Run test to verify it passes** — same command, then the whole file; Expected: PASS.

- [ ] **Step 5: Commit** — message `Log outside load once a minute — one marker winner across watchers (#6857)`.

### Task 6: Failures and signals

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/lane/watcher.js`
- Test: `tests/bin-lib/lane/watcher.test.js`

**Interfaces:**
- Consumes: `watch`, `deps.onSignal`.
- Produces (inside `watch`):
  - **Signals.** At start: `onSignal('SIGHUP', () => {})`, `onSignal('SIGTERM', stop)`, `onSignal('SIGINT', stop)`; `stop` removes the claim file at once and sets a flag the loop checks after every sleep and listing; on the flag `watch` returns without touching its entry or the log. Every unsubscribe runs in `finally`.
  - **Throw.** Any throw inside the loop (listing, log, table, entries): if an entry is held, `takeForRemoval`; when that returns the entry and the closing line was not yet written, `appendLine` one line with the run fields known so far, `ended: 'watcher-gone'`, `cpuMs: null`, no `perCommand`, `withRoom: false`, `wallMs` since first sight (0 if never seen). A measuring-only call holds no entry, so on a throw it writes no line (user decision at plan review, Reading A: AC 14 as written; readers treat the run as a gap). Every step of this handler is itself try/caught; nothing escapes `watch`. A throw after the closing line was written changes nothing more.
  - **Unreadable totals.** A sample counts as unreadable when `readCpuTotals` threw **or** `callFigure` came back `null` (the shell's pid missing from a returned Map); readable only when it produced a call figure. At the end, when no sample produced a call figure: end exactly as the Throw path (one `watcher-gone` line, `cpuMs: null`, no `recordMeasurement`; a measuring-only call writes nothing).

- [ ] **Step 1: Append the failing tests:**
  - `AC14.1, AC14.4: a listing throw removes the entry and writes one watcher-gone line` (entry gone; one line, `ended: 'watcher-gone'`, `cpuMs: null`; `watch` resolved); `AC14.2: an appendLine failure writes nothing and throws nothing` (fake `appendLine` throwing); `AC14.3: a table-writer throw after the closing line changes nothing more` (one `done` line only).
  - `AC18.1: SIGTERM removes the claim and leaves the entry and the log` — the injected `onSignal` records handlers; the test fires SIGTERM mid-follow: claim file gone, entry still present with `pid` = the watcher's, no line, `watch` resolved; same for SIGINT. `AC18.2: SIGHUP is ignored` — firing it changes nothing and the run ends `done`. `AC18.3: the entry left behind is reaped by its owner's death` — after the SIGTERM case, `readEntries(dir, { isPidAlive: () => false })` reports that entry with `alive: false` (the input #6856's `reapGone` acts on).
  - `RF4: totals unreadable on every sample ends watcher-gone with no measurement`; `a totals Map that leaves out the shell on every sample also ends watcher-gone`; `one readable totals sample among failures measures normally`.
  - `a measuring-only call that throws or is signalled writes no line` (user decision at plan review, Reading A).

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test --test-name-pattern="AC14\.|AC18\.|RF4|leaves out the shell|measuring-only call that throws|one readable totals" tests/bin-lib/lane/watcher.test.js`
Expected: FAIL (the SIGTERM case finds a line or no claim removal; the throw cases reject)

- [ ] **Step 3: Implement** the Produces list.

- [ ] **Step 4: Run test to verify it passes** — same command, then the whole file; Expected: PASS.

- [ ] **Step 5: Commit** — message `Fail and stop quietly — one watcher-gone line on a throw, claim-only cleanup on a signal (#6857)`.

### Task 7: The detached entry point, `startWatcher`, and the structure doc

**Role:** integration

**Files:**
- Create: `plugin/bin/lane-watcher.js`
- Create: `tests/bin-lib/lane/watcher-entry.test.js`
- Modify: `docs/plugin-structure.md` (the `plugin/bin/lib/lane/` entry gains `watcher.js`; the `plugin/bin/` listing gains `lane-watcher.js` as a detached process the hook starts, not a command a person types). Siblings #6856 and #6865 also add rows there; on a catch-up conflict keep every side's row.
- Waived `plugin/bin/lib/reconcile/background-spawn.js`: read only, the detached-spawn pattern.

**Interfaces:**
- Consumes: `watch`, `listProcesses`, `readCpuTotals` (Task 1–6), `laneHome`, `laneTmp`, `TMP_VAR` (`paths.js`), `ensureOwnDir`, `isPidAlive` (`suite-slot.js`), the entries/log/table functions.
- Produces: `run(argv, deps) -> Promise<0>`; `startWatcher(spec, deps = {}) -> { started: true, pid } | { started: false, reason }` (synchronous, never throws; it uses `{ ...startDeps, ...deps }`, so a caller may pass only the keys it overrides, e.g. `{ env }`); `startDeps` is exported; `realDeps` = `{ readFile(p), unlink(p), watch, watchDeps() }` where `watchDeps()` builds Task 4's `deps` from `process.env`, `os` and the real modules (`onSignal: (s, h) => { process.on(s, h); return () => process.off(s, h); }`); `startDeps` = `{ env, tmpdir(), now(), pid, randomHex(), ensureOwnDir, writeFile(p, text), unlink(p), spawn, execPath, script }` with `script = path.join(__dirname, 'lane-watcher.js')`.
- `run`: no `argv[0]`, unreadable file, JSON that does not parse or whose `v !== 1` → 0 with the file left as it is and `watch` not called. Otherwise `unlink` (a failure is ignored) and only then `await watch({ spec, deps: deps.watchDeps() })` inside try/catch; nothing is retried; returns 0; never writes stdout/stderr.
- `startWatcher`: path `<laneTmp(env, tmpdir())>/watcher-specs/<now>-<pid>-<randomHex>.json` (folder via `ensureOwnDir(dir, TMP_VAR)`), written `JSON.stringify(spec)`; then `spawn(execPath, [script, specPath], { detached: true, stdio: 'ignore', windowsHide: true, env })` (the literal object, `env` so `CT_LANE_HOME`/`CT_LANE_TMP` reach the child), `child.on('error', () => {})`, `child.unref()`. A throw from write or spawn, or a child with no `pid`, → `{ started: false, reason }` (reason = the error `code`, else `'spawn-failed'`), and a written spec file is unlinked.
- Guard: `if (require.main === module) run(process.argv.slice(2), realDeps).then((code) => { process.exitCode = code; });`

- [ ] **Step 1: Write the failing tests** in `tests/bin-lib/lane/watcher-entry.test.js` through `runCli` (`tests/helpers/run-cli.js`, absolute `cliPath`) with a fake `watch` and `watchDeps`:
  - `AC11.1, AC11.4: run reads the spec, deletes it, then runs the watcher` — the fake `watch` asserts the spec file is already gone and receives the parsed spec; exit 0; empty stdout and stderr.
  - `AC11.2: a malformed or missing spec exits 0 having changed nothing` — malformed file still present, `watch` not called; no argument and a missing path both exit 0.
  - `AC11.3: run and startWatcher are exported and the guard sets process.exitCode` — `typeof run`/`startWatcher` are functions; plus one `spawnCli` smoke test of the script entry with a missing spec path → exit 0, no output.
  - `AC11.5: a watcher that throws after the delete is not retried and run still returns 0` — fake `watch` rejects once; called once.
  - `AC12.1, AC12.3: startWatcher writes the spec and spawns the detached watcher` — fake `spawn` records `(execPath, [script, specPath], opts)`; asserts the path shape `/watcher-specs/<n>-<n>-<hex>.json$` under the `CT_LANE_TMP` scratch dir, the file holds the spec, `opts` has `detached: true, stdio: 'ignore', windowsHide: true`, `unref` called, return `{ started: true, pid }`.
  - `startWatcher merges partial deps over startDeps` — a call passing only `{ env, spawn }` still writes the spec file with the real writer.
  - `AC12.2: a failed write or spawn returns started false and never throws` — throwing `writeFile`; throwing `spawn` (spec file removed); a child with `pid: undefined`.

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/bin-lib/lane/watcher-entry.test.js`
Expected: FAIL with "Cannot find module"

- [ ] **Step 3: Implement `plugin/bin/lane-watcher.js`** per the Interfaces, with a shebang-free `'use strict'` header comment naming it a detached process the hook starts.

- [ ] **Step 4: Edit `docs/plugin-structure.md`.** Find the rows with `grep -n "lib/lane/\|ct-lane\|lane.js" docs/plugin-structure.md`; add `watcher.js` (one clause: finds and follows a heavy call's shell, per-command CPU, the closing `run` line, table measurements, outside-load line) to the lane entry, and a `plugin/bin/lane-watcher.js` line beside `ct-lane`: "detached watcher process started by `startWatcher` from the Bash hook (#6857); not a command a person types; `run <spec-path>` always exits 0 and prints nothing".

- [ ] **Step 5: Run tests to verify they pass** — `node --test tests/bin-lib/lane/watcher-entry.test.js tests/bin-lib/lane/watcher.test.js tests/bin-lib/cli-entry-conformance.test.js tests/bin-lib/exit-code-conformance.test.js tests/windows-hide-spawn-conformance.test.js tests/path-guard-conformance.test.js tests/path-containment-conformance.test.js tests/claude-plugin-root-require-conformance.test.js` — Expected: PASS.

- [ ] **Step 6: Commit** — message `Add lane-watcher.js and startWatcher — the detached entry the hook will launch (#6857)`.

### Task 8: One real shell followed end to end (macOS)

**Role:** integration

**Files:**
- Create: `tests/bin-lib/lane/watcher.macos.test.js`

**Interfaces:**
- Consumes: `startWatcher(spec, { env })` (Task 7; the other deps come from the merged `startDeps`) with `env = { ...process.env, CT_LANE_HOME: <scratch>, CT_LANE_TMP: <scratch> }`; `readLines` (`log.js`), `readEntries`, `entriesDir`, `commandsOf`.

The stand-in session is a `node` child (spawned with `windowsHide: true`) that waits 300 ms, spawns `/bin/sh -c '<text>'`, and exits 3 s after the shell ends. Each text ends in `; true` so `sh` cannot exec its last command in place of the shell. The watcher spec: `{ v: 1, sessionPid: <stand-in pid>, callText: <text>, mode: 'recording', entryId: null, weight: 1, waitedMs: 0, startedWithoutRoom: false, askedAt: <now ISO>, commands: commandsOf(text, { cwd, worktreeRoot }).map(c => ({ ...c, state: 'heavy' })), repositoryKey, repository, worktree, asker: 'main', agentId: null, callId: 't', sessionId: 't', cwd }`.

- [ ] **Step 1: Write the tests**, each `{ skip: process.platform !== 'darwin' && 'the watcher's real reads are macOS here', timeout: 30000 }`:
  - `AC13.1: one shell burning about 2 s of CPU gets one done line` — text `"<execPath>" -e "const e=Date.now()+2200;while(Date.now()<e){}"; true`; within 10 s of the shell's end the log has exactly one `run` line, `ended: 'done'`, `cpuMs >= 1500`, and `readEntries(entriesDir(tmp))` is empty.
  - `AC13.2: two commands of short processes are counted through finished-children CPU` — text: two `for i in 1 2 … 20; do "<execPath>" -e "const e=Date.now()+30;while(Date.now()<e){}"; done` loops joined by `;`, then `; true`; one `run` line with `cpuMs >= 1500`.

- [ ] **Step 2: Run them before the watcher can pass** — these follow Task 7, so there is no red phase from a missing module; instead prove they can fail: temporarily make the reads miss finished children (scratch edit: `childrenMs: 0` in the darwin decode), run, see AC13.2 fail, restore.

Run: `node tools/run-tests.js --macos tests/bin-lib/lane/watcher.macos.test.js`
Expected: FAIL on AC13.2 with the scratch edit in place

- [ ] **Step 3: Restore the edit** (`git diff --stat plugin/bin/lib/lane/watcher.js` shows nothing).

- [ ] **Step 4: Run test to verify it passes** — same command without the edit; Expected: PASS (2 tests). Record the printed `cpuMs` values in the commit body.

- [ ] **Step 5: Commit** — message `Follow a real shell end to end on macOS — finished-children CPU counts short processes (#6857)`.
