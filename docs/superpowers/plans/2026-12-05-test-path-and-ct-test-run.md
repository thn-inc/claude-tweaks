# Test path and ct-test-run Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One path every test run takes (`ct-test-run -- <command>`, and `verify.js` for gate checks): classify, take a slot in the run's lane, bound workers, start, append a cost line.

**Architecture:** `plugin/bin/lib/test-runs/path.js` owns the steps; `classify.js` is pure; `test-run.js` and the `ct-test-run` launcher are thin entries; `verify.js` uses the path's shared planning function for a declared check, inside the slot it already holds. The slot library gains a wait limit and an exported `unslotted` wait-log writer; the cost log's writer gains pass-through extra fields.

**Tech Stack:** Node 18+ CommonJS, POSIX sh launcher, `node --test`.

**Spec:** `.claude-tweaks/pipelines/2026-12-05T180631-record-6629/work/6629-spec.md` (record #6629) and the order's `docs/superpowers/specs/2026-12-05-local-machine-cost-in-every-repository/design.md` ("The commands and the path", "The classifier", "The cost log"), `storyboard.md` Scene 2-3 for exact answer text. Adapted from the specify-time plan at `refs/claude-tweaks/plans/6629`, whose assumed interfaces were written before #6626/#6627/#5761 landed; this plan uses the landed names.

## Global Constraints

- Lock-file names and the ticket JSON shape in `plugin/bin/lib/suite-slot.js` are frozen (`slot-<i>.lock`, `slot-<i>.reclaim`, `ticket-<seq>.json`, `subset/`, `quick/`, `waits/`, `{ pid, startedAt, cwd, slots? }`); wait-log field names stay stable, new fields/events may be added.
- `CT_TEST_SUITE_SLOT_HELD=1` is trusted as inherited, as `holdSlot` trusts it; the path adds no holder check.
- The path prints nothing after the runner; the cost line is written, never printed. Its own lines (reason, wait, unslotted) go to stderr before the runner starts; a not-started answer goes to stdout and ends with `test-run: nothing ran (exit 2).`
- No self-ended wait for a non-quick run. Quick wait limit: 20 seconds (20000 ms). Not-declared exit code: 2. `plugin/bin/ct-test-run` is mode 100755, LF.
- `suite-slot-test-env` skill: slot tests that inherit `process.env` prove nothing (`tools/run-tests.js` sets `CT_TEST_SUITE_SLOT_HELD=1` for its children) — build every child environment with `slotEnv(dir, extra)` from `tests/helpers/suite-slot-env.js`, bound a hang with the spawn's `timeout` and `SIGKILL`, never assert elapsed time.
- `gh-api-module-pattern` CLI wrapper contract (`.claude/skills/gh-api-module-pattern/cli-wrapper-contract.md`): logic in an exported `run(argv, deps)`; every side effect through `deps`; `run` returns an integer exit code or a Promise of one; the entry's last statement is `if (require.main === module) …run(process.argv.slice(2), realDeps)…` setting `process.exitCode`; no `process.exit()`, `process.chdir()` or `process.env` write in anything `run` calls; relative paths resolve against `deps.cwd()`. Read the contract file before writing `test-run.js`.
- `bin-source-scan-conformance` / source-scan lint: under `plugin/bin/` use `plugin/bin/lib/path-guard` (`lstatType`, `resolveWithin`) instead of bare `fs.existsSync`/`fs.realpathSync`; every `spawn`/`execFile`/`execFileSync` carries `windowsHide: true` (`tests/windows-hide-spawn-conformance.test.js`, `tests/path-guard-conformance.test.js`).
- `windows-checkout-test-parity`: take `platform`/`env` as parameters; pin exact strings; POSIX-only tests use `{ skip: process.platform === 'win32' }`; display paths through `toPosix`.
- Expand-contract: `CT_TEST_RUN_ENTRY`, the `run`/`answer` cost-line fields, `holdSlot`'s `maxWaitMs`/`tool` options and `acquireSlot`'s `maxWaitMs` are additive; nothing existing is renamed or removed.
- Scope discipline (verbatim): "Commit tests only where the task asks for them or the repo already keeps tests for this kind of change, sized like the neighboring test files; scratch checks stay scratch. Touch only what the task requires — a pre-existing bug you notice is a follow-up to report, not a fix to fold in, unless the task cannot work without it. Don't reformat or "improve" adjacent code; edit in place rather than rewrite when the result is the same."
- Maturity `established`: for any task modifying pre-existing behavior (`appendRunLine`, `acquireSlot`, `holdSlot`, `verify.js`), write a characterization test covering the unchanged default path before changing it.

## Landed interfaces this plan consumes

| Name | File | Shape |
|---|---|---|
| `readTestRuns(root, { fs })` | `plugin/bin/lib/test-runs/declared.js` | never throws; `{status:'no-declaration'|'absent'|'declined'}`, `{status:'invalid', errors}`, `{status:'declared', commands, files, workerEnv, ignore}`; each command `{ run, via (null), picksFiles (false), from (null), suite }` |
| `matchCommand(commands, words)`, `splitWords(text)` | same | longest whole-word leading match → the command entry, or `null` |
| `globToRegExp(glob)` | `plugin/bin/lib/issues/blast-radius.js` | the `rules[].match` dialect; `files` globs use it |
| `appendRunLine(commonDir, entry, { worktree, now, fsImpl })`, `readLines(commonDir, { from, to })`, `runEntryFor(check)`, `COMMAND_CUT` 300 internal | `plugin/bin/lib/test-cost/log.js` | writer builds a FIXED field list today (`v,at,tool,event,worktree,check,command,wallMs,cpuUserMs,cpuSystemMs,processStarts,exitCode`) — Task 1 widens it |
| `prepare(command, { timesFile, platform })`, `collect(prepared, { exitCode, timedOut, spawnError, readFile })` | `plugin/bin/lib/test-cost/measure.js` | wraps a shell command to write `times`; `collect` → `{cpuUserMs, cpuSystemMs}` or `{unavailable}` |
| `holdSlot({ lane, slots, source, files, beforeRelease, env, … })`, `workerCap(cores, slots)`, `resolveSuiteSlots({declared, flag})` | `plugin/bin/lib/verify/slot.js` | lanes `full`/`subset`/`quick`; returns null when HELD=1 or lane null |
| `acquireSlot({…, waitLog})`, internal `appendWaitLine(waitLog, atMs, entry)` | `plugin/bin/lib/suite-slot.js` | wait log `<base>/waits/<UTC day>.jsonl`; `appendWaitLine` is NOT exported (probed at build: the premise that #5761's writer takes a caller event name is reversed — Task 2 adds an export) |
| `readDeclaration(path, fs)`, `resolveScopePath`, `DECLARATION_PATH` | `plugin/bin/lib/verify/declaration.js` | `decl.concurrency.suiteSlots` (positive int or null) |
| `resolvePolicy({ keys }, callerDeps({ cwd }))` | `plugin/bin/resolve-policy.js` | `.result['verify-suite-slots'].value` (schema default 1) |
| `resolvePluginVersion(env)` | `plugin/bin/lib/plugin-version.js` | `build` field |

## Decisions that close the spec's open points

- **Root:** `git rev-parse --show-toplevel` from `deps.cwd()` (injectable runner). No git toplevel → not declared (exit 2).
- **Not declared:** `readTestRuns` status other than `declared`, or `matchCommand` null. stdout: ``test-run: `<typed command, cut at 200>` is not a declared test command in <root> (testRuns in its verify-scope.json).`` then `test-run: nothing ran (exit 2).`; status `invalid` prints `test-run: testRuns in <root>'s verify-scope.json is invalid — <first error>.` as its first line instead. Writes one cost line `{tool:'test-run', event:'answer', answer:'not-declared', command}` (no line when there is no git common dir). Usage error (no `--` or empty command): stderr `test-run: usage: ct-test-run -- <command...>`, stdout nothing-ran line, exit 2, no cost line.
- **Test files:** `git ls-files --cached --others --exclude-standard -z` at root, filtered by any `files` glob through `globToRegExp`; root-relative POSIX paths.
- **Classifier option rule:** an argument starting with `-` is an option; a bare word immediately after an option without `=` is that option's possible value and names nothing, unless it is an existing file or directory (which names its test files wherever it stands). An existing path resolves against the command's `from` folder (root-relative) when set, else the call's folder (`deps.cwd()`), and names the declared test files equal to it or under it. Any other bare word names every declared test file whose root-relative path contains it. A bare word naming no file is "unmatched". Union of named files, de-duplicated. Count: 1-4 → `quick`; ≥5 and < all → `subset`; all → `whole`. Nothing named: no arguments or options only → `whole`, except `picksFiles` → `unknown`; any other argument present → `unknown`.
- **Lane map:** `quick`→`quick`; `subset`,`unknown`→`subset`; `whole`→`full`. Whole takes the full lane and runs (step 4 answer is release two).
- **Reason line** (stderr, only when the run named something — at least one non-option argument or option value — and is not quick), first matching rule wins:
  - an unmatched bare word that is not an option value: `test-run: subset lane: <word> is not a test file of this repository (testRuns.files).`
  - only option values left unmatched: `test-run: subset lane: <option> <value> names no test file. Name the test file as well for the quick lane.` (the first such pair, option and value joined by one space, value as typed)
  - subset by count: `test-run: subset lane: the arguments name <N> test files, more than 4 for the quick lane.`
  - slow file: `test-run: subset lane: <file> runs <S> s, too long for the quick lane.` (`S` = median seconds, rounded)
  - `whole` and bare `picksFiles` print nothing.
- **Slow-file rule:** `readLines(commonDir, { from: <UTC day of now-2d>, to: <UTC day of now> })`; keep lines with `tool:'test-run'`, `event:'run'`, `scope:'quick'`, `fileCount:1`, `files[0] === file`, `Date.parse(at) >= now - 172800000`; last five by `at`; median `wallMs` (even count: mean of the two middle); `> 30000` is slow. Zero lines → not slow. A throw from `readLines` → treated as no lines (fail open to quick). Any one slow file among a quick run's files demotes the whole run to `subset`.
- **Slot count:** declaration `concurrency.suiteSlots` (via `readDeclaration`), else policy `verify-suite-slots`, through `resolveSuiteSlots({ declared, flag })`. A policy read failure → flag null (default 1).
- **Wait limit:** `acquireSlot({ …, maxWaitMs })` in ms, default `null` (unbounded); checked after each poll sleep; on expiry returns `null` from inside the `try` so the ticket `finally` runs. `holdSlot({ …, maxWaitMs, tool = 'verify.js' })` passes it; `null` from `acquireSlot` → returns `{ timedOut: true, lane, waitedMs, release() {} }` and leaves `env` untouched. `tool` sets both the wait line's label prefix (`${tool} [${lane} lane]`) and the wait log's `tool`. Only the path passes either; verify.js is unchanged.
- **Unslotted quick run:** after the 20 s limit: stderr `test-run: quick lane full, started without a slot after 20 s.`; `appendUnslotted` writes the wait-log line; the child still gets `CT_TEST_SUITE_SLOT_HELD=1`, `CT_TEST_RUN_ENTRY=test-run` and the worker bound `workerCap(cores, slots)`; the cost line records `lane: 'quick'`.
- **Child environment** (typed run): copy of the caller's env plus `CT_TEST_SUITE_SLOT_HELD=1`, `CT_TEST_RUN_ENTRY=test-run`, `CT_TEST_WORKERS` and every `workerEnv` name set to the bound — each only when the caller's env does not already define it (a caller value wins). Bound = `workerCap(cores, slots)`; the slotted case uses the same value `holdSlot` set.
- **Command line:** with `via`: `via.replaceAll('{workers}', String(bound))` + the typed words after the declared `run`, each POSIX-quoted; without `via`: every typed word POSIX-quoted. POSIX quoting: a word matching `/^[A-Za-z0-9_\/.=:,+@%^-]+$/` stays bare, else `'…'` with `'` → `'\''`. Spawned with `shell: true`, `stdio: 'inherit'`, `cwd: deps.cwd()`, `windowsHide: true`, wrapped by `prepare()` for the CPU figure.
- **Signals:** while waiting for a slot the path registers no listener of its own, so a signal during the synchronous wait ends the process by the default action (no child, no `run` line; the ticket is reaped later by pid liveness, as `suite-slot.js` already documents). Right after `holdSlot` returns (or times out) and before the child starts, the path registers its own SIGINT/SIGTERM/SIGHUP listeners (so `holdSlot`'s handler is never the last listener and never exits), forwarding the signal to the child and recording `128 + n`. When the child exits, the one normal path appends the `run` line (exit code `128+n` for a forwarded signal; for a child that died by a signal on its own, `128 + os.constants.signals[sig]`), releases the hold, removes its listeners, and returns the code.
- **Run cost line:** `{ tool:'test-run', event:'run', build, command (cut at 300 by the writer), scope, fileCount, files (quick only, else omitted), lane, workers, wallMs, cpuUserMs, cpuSystemMs, processStarts: null, exitCode, perFile: null }`. `processStarts`/`perFile` are `null`: the process-start counter is not part of this record (the design ships it only after its <2% overhead measurement; #6627's gate lines already write `processStarts: null`).
- **Cost-log writer widening:** `appendRunLine` keeps its fixed fields in their order and appends every other own key of `entry` after `exitCode`, in the entry's order. Oversize fallback: first `command: null`; then also drop `files` and `perFile`; then `{written:false, reason:'oversize'}`.
- **Gate (verify.js):** for each local check whose `splitWords(command)` matches a declared `run` (declaration read from the checkout `verify.js` runs in), the check runs `planDeclared(...)`'s command line and env (`CT_TEST_RUN_ENTRY=verify`, `workerEnv` names to the bound, caller/`--cmd-env` values win), inside the slot verify already holds — the path never calls `holdSlot` for the gate. Its one cost line is the existing `logCheckCosts` line (`tool:'verify'`) widened with `scope`, `fileCount`, `files` (quick only), `lane`, `workers`, `build` — the gate owns the line; nothing writes a second. `lane` there is the lane the gate's hold actually took (`null` when the gate held none); the classifier's verdict is `scope` (Settled at planning — see the spec's Planning Decisions). A nested gate (`CT_TEST_SUITE_SLOT_HELD=1` already set before verify started) leaves checks untouched.
- **Launcher reachability:** called by full path or through a `PATH` the hook part sets; this part does neither.

## Review Focus

- A declared command typed with a trailing option and no file (`--bail`) must be `whole`, and `picksFiles` with options only `unknown`, never a silent quick. (Task 3 tests.)
- `ct-test-run` started from a subdirectory: the declaration read is the checkout's (git toplevel), file arguments resolve from the call's folder. (Task 5 test `runs from a subdirectory`.)
- A signalled run: the slot is released and one `run` line still appears with exit code 143. (Task 5 `AC4.3`.)
- A test file path containing spaces passes through `via` unsplit. (Task 5 `quotes a path with a space`.)
- A stale `CT_TEST_SUITE_SLOT_HELD=1` makes the run start as typed with no line (accepted contract; AC3).

---

### Task 1: Cost-log writer carries extra fields

**Review risk:** medium

**Files:**
- Modify: `plugin/bin/lib/test-cost/log.js` (`appendRunLine`, `runEntryFor`)
- Test: `tests/bin-lib/test-cost/log.test.js`

**Interfaces:**
- Produces: `appendRunLine(commonDir, entry, opts)` writes fixed fields then every extra own key of `entry`; `runEntryFor(check, extra = null)` spreads `extra` (an object) after its fixed fields.

- [ ] **Step 1: Characterization + failing tests** in `log.test.js`: `test('a fixed-field entry writes exactly today\'s keys in today\'s order')` (characterization, passes before the change); `test('extra keys are written after exitCode in entry order')` (entry with `scope:'quick', fileCount:1, files:['a.test.js'], lane:'quick'` → `Object.keys` of the parsed line equals the fixed list followed by those four); `test('an oversize line drops command, then files and perFile')` (a `files` array of long strings that oversizes even with `command:null` → written without `files`); `test('runEntryFor spreads extra fields')`.
- [ ] **Step 2: Run** `node --test tests/bin-lib/test-cost/log.test.js` — expect the new tests to FAIL, the characterization test to PASS.
- [ ] **Step 3: Implement** per the "Cost-log writer widening" decision.
- [ ] **Step 4: Run** the file and `git grep -l -e appendRunLine -e runEntryFor -- tests plugin` — every listed test file PASSES.
- [ ] **Step 5: Commit** `Let the cost-log writer carry a run line's extra fields — refs #6629`

### Task 2: Wait limit and the `unslotted` wait-log event

**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/suite-slot.js` (`acquireSlot` `maxWaitMs`; export `appendUnslotted`; header comment names `unslotted` among the wait-log events)
- Modify: `plugin/bin/lib/verify/slot.js` (`holdSlot` `maxWaitMs`, `tool`)
- Test: `tests/bin-lib/suite-slot-wait-limit.test.js` (new), `tests/bin-lib/verify/slot.test.js`

**Interfaces:**
- Produces: `acquireSlot({ …, maxWaitMs = null }) -> lockPath | null`; `holdSlot({ …, maxWaitMs = null, tool = 'verify.js' }) -> hold | { timedOut: true, lane, waitedMs, release() } | null`; `appendUnslotted({ dir, lane, limit, files, pattern, tool, pid, cwd, queuedAtMs, waitedMs, now, warn })` writing `{"v":1,"event":"unslotted","at","queuedAt","waitedMs","lane","limit","files","pattern","tool","pid","cwd"}` through `appendWaitLine` (never throws).

- [ ] **Step 1: Failing tests** (fake `now`/`sleep`/`isAlive` as `tests/bin-lib/verify/slot.test.js` does; slot dirs under a temp dir): `test('acquireSlot returns null after maxWaitMs and removes its ticket')` (holder lock with a live fake pid; assert `null`, no `ticket-*.json`, holder lock untouched); `test('acquireSlot without maxWaitMs keeps waiting')` (fake `sleep` frees the holder on the third poll → gets the lock); `test('holdSlot returns timedOut with a no-op release and leaves the env untouched')` (`env.CT_TEST_SUITE_SLOT_HELD` and `CT_TEST_WORKERS` still undefined); `test('holdSlot tool names the wait line and the wait log')` (`tool:'test-run'` → logged line starts `test-run [subset lane]: waiting`, `queued` line has `tool:'test-run'`); `test('appendUnslotted writes one v1 unslotted line')`; `test('a failed unslotted write never throws')` (make `waits` a regular file). Characterization: existing `slot.test.js` passes unchanged. Deleting the `maxWaitMs` check turns the first test into a hang — bound it by making the fake `sleep` throw after 50 calls.
- [ ] **Step 2: Run** `node --test tests/bin-lib/suite-slot-wait-limit.test.js` — expect FAIL.
- [ ] **Step 3: Implement** per the "Wait limit" decision. No change to lock or ticket files.
- [ ] **Step 4: Run** the new file plus `node --test tests/bin-lib/verify/slot.test.js tests/bin-lib/verify/cli-slot.test.js tests/bin-lib/verify/cli-slot-queue.test.js tests/bin-lib/verify/cli-slot-signals.test.js` — PASS. `git grep -n -e "holdSlot(" -e "acquireSlot(" -- plugin tools tests` — list callers; none passes `maxWaitMs`.
- [ ] **Step 5: Commit** `Add a wait limit to the suite-slot queue and an unslotted wait-log event — refs #6629`

### Task 3: The classifier and the slow-file rule

**Review risk:** high

**Files:**
- Create: `plugin/bin/lib/test-runs/classify.js`
- Test: `tests/bin-lib/test-runs/classify.test.js`

**Interfaces:**
- Produces: `classify({ words, entry, testFiles, exists, cwdRel }) -> { scope: 'quick'|'subset'|'whole'|'unknown', files: string[], reason: string|null }` — `words` are the arguments after the declared `run`; `entry` the declared command (`picksFiles`, `from`); `testFiles` root-relative POSIX paths; `exists(rootRelPath) -> 'file'|'dir'|null`; `cwdRel` the call's folder relative to root (`''` at root). `laneOf(scope) -> 'quick'|'subset'|'full'`. `demoteSlow({ result, lines, nowMs }) -> result` (a `quick` result becomes `{ scope:'subset', files, reason }` with the slow-file reason; `lines` null → unchanged). `slowFileMs(file, lines, nowMs) -> number|null` (the median, or null when no lines).

- [ ] **Step 1: Failing tests**, clause ids in names: `AC5.1: one named file is quick`; `AC5.2: four named files is quick`; `AC5.3: five of ten is subset`; `AC5.4: all files is whole`; `AC5.5: a filter option with its value beside one file is quick` (`['-t','pattern','a.test.js']` where `pattern` is a substring of two other test files — expect quick, files `['a.test.js']`); `AC5.6: a bare picksFiles command is unknown`; `AC5.7: a bare other command is whole`; `AC5.8: a word naming no declared test file is unknown` (and its reason line, exact text); `AC5.9: a directory names the files under it`; extras: `--opt=val a.test.js` is quick; boolean `--bail` then an existing file is quick; `picksFiles` with options only is unknown; options-only other command is whole; a substring word names every file containing it; `from` folder resolution; `-t "adds tax"` alone is unknown with the option-value reason (exact text); subset-by-count reason (exact text); `laneOf maps scopes to lanes`. Slow rule, with lines produced by the real `appendRunLine` into a temp common dir and read back with `readLines` (never hand-written JSON): `AC6.1: runs of 40, 45 and 50 s demote to subset and give the reason` (exact text, `45 s`); `AC6.2: runs of 5, 6 and 50 s stay quick`; lines older than two days ignored; only the last five count; a `fileCount: 2` line ignored (deleting that filter turns it red); `null` lines stay quick; even count uses the mean of the middle two.
- [ ] **Step 2: Run** `node --test tests/bin-lib/test-runs/classify.test.js` — FAIL (module missing).
- [ ] **Step 3: Implement** per the "Classifier option rule", "Reason line" and "Slow-file rule" decisions; pure, no fs (`exists` injected).
- [ ] **Step 4: Run** the file — PASS.
- [ ] **Step 5: Real-input probe:** run `demoteSlow`'s reader over this machine's real cost log (`<git rev-parse --git-common-dir>/claude-tweaks-test-costs/`) and print the count of qualifying lines; pair it with `jq -s '[.[]|select(.tool=="test-run" and .event=="run" and .scope=="quick" and .fileCount==1)]|length' <day>.jsonl` over the same days; reconcile. An empty or missing log → record "shape-only probe" in the commit body.
- [ ] **Step 6: Commit** `Add the test-run classifier and the slow-file rule — refs #6629`

### Task 4: The launcher

**Files:**
- Create: `plugin/bin/ct-test-run` (mode 100755)
- Modify: `plugin/.gitattributes` (add `bin/ct-test-run text eol=lf`)
- Test: `tests/bin-lib/test-runs/ct-test-run-launcher.test.js`

**Interfaces:**
- Produces: `ct-test-run [args...]` finds node exactly as `plugin/bin/hooks.sh` does (`command -v node`; the first line of `$HOME/.claude-tweaks/node-path` when a file and executable; then the well-known candidates, with the `CLAUDE_TWEAKS_NODE_CANDIDATES` test seam replacing them when set, empty included) and `exec`s `"$dir/test-run.js" "$@"`; with no node it prints `test-run: node was not found — nothing ran.` to stdout and exits 127.

- [ ] **Step 1: Failing tests** (POSIX only, `{ skip: process.platform === 'win32' }`): `AC10.1: the launcher is tracked as mode 100755` (`git ls-files -s plugin/bin/ct-test-run` from the repo root, `windowsHide: true`); `AC10.2: with no node on PATH and no saved node path it exits non-zero with the nothing-ran line` (`PATH` an empty temp dir plus `/bin:/usr/bin` only if node is not there — else an empty dir with `sh` invoked by absolute path `/bin/sh`; `HOME` an empty temp dir; `CLAUDE_TWEAKS_NODE_CANDIDATES=''`). (The pass-through test lives in Task 5, which creates `test-run.js`.)
- [ ] **Step 2: Run** `node --test tests/bin-lib/test-runs/ct-test-run-launcher.test.js` — FAIL.
- [ ] **Step 3: Implement** by copying `hooks.sh`'s node-finding rungs (POSIX sh: no `[[`, arrays or `local`), its no-node branch replaced by the printed line and `exit 127`. `chmod 755`, stage with `git add --chmod=+x plugin/bin/ct-test-run`.
- [ ] **Step 4: Run** the file — AC10.1/AC10.2 PASS. Packaging premise: probed at planning — the installed 6.188.0 build's `bin/` lists `-rwx` for exactly the 10 files `git ls-files -s plugin/bin` shows as 100755, so the marketplace copy keeps git modes (logged in the run's `decisions.md`, under the main checkout's `.claude-tweaks/pipelines/2026-12-05T180631-record-6629/`). Fallback if a later build loses the bit: the launcher still runs as `sh ct-test-run`, as `hooks.sh` is called; the reference text (Task 7) names that form.
- [ ] **Step 5: Commit** `Add the ct-test-run launcher — finds node as the hook launcher does — refs #6629`

### Task 5: The path and its entry

**Review risk:** high

**Files:**
- Create: `plugin/bin/lib/test-runs/path.js`
- Create: `plugin/bin/test-run.js`
- Test: `tests/bin-lib/test-runs/path.test.js`

**Interfaces:**
- Consumes: Task 1 (`appendRunLine` extras), Task 2 (`holdSlot` `maxWaitMs`/`tool`, `appendUnslotted`), Task 3, the landed interfaces table.
- Produces:
  - `planDeclared({ words, root, cwd, testRuns, testFiles, exists, costLines, nowMs }) -> { entry, rest, scope, files, reason, lane } | null` (null when not declared) — shared with Task 6.
  - `gatherInputs({ root, git, fs, commonDir, nowMs, readLines }) -> { testRuns, testFiles, exists, costLines }` — the declaration read, the `git ls-files` list filtered through `globToRegExp`, the path-guard `exists(rootRelPath)`, and the two-day cost-log window (`null` on a `readLines` throw) — shared with Task 6 so verify.js derives nothing itself.
  - `commandLine(entry, rest, bound) -> string` and `quoteWord(word) -> string`.
  - `childEnv(baseEnv, { entryName, bound, workerEnv }) -> object` (a new object; caller values win).
  - `runTestPath({ words, deps }) -> Promise<number>`; `deps` = `{ cwd(), env, git(args) , spawn, stdout, stderr, now, cores, quickWaitMs (default 20000), holdSlot, appendUnslotted, appendRunLine, readLines, resolveSlots, proc }`.
  - `test-run.js`: `run(argv, deps)` (argv `['--', ...command]`) and `realDeps`.

- [ ] **Step 1: Failing tests** against a fixture repository in a temp dir (`git init`, a `.claude-tweaks/verify-scope.json` declaring `testRuns` with `{ run: 'node runner.js' }`, `{ run: 'node via-runner.js', via: 'node runner.js --workers {workers}' }`, `workerEnv: ['FAKE_MAX_WORKERS']`, `files: ['tests/**/*.test.js']`, ten fake test files; `runner.js` prints its argv and the env vars `CT_TEST_SUITE_SLOT_HELD`, `CT_TEST_RUN_ENTRY`, `CT_TEST_WORKERS`, `FAKE_MAX_WORKERS` as JSON and exits with `process.env.FAKE_EXIT || 0`). Spawn the real `plugin/bin/test-run.js` with `slotEnv(dir, extra)` (slot dir under the temp dir; `GIT_*` neutral); cost lines read with `readLines` from the fixture's common dir. Tests: `AC1.1: runs the command, passes exit code and output, appends one run line scope quick fileCount 1` (exit code from `FAKE_EXIT=3`; stdout ends with the runner's JSON line — nothing after it; one `run` line with `scope:'quick'`, `fileCount:1`, `files:['tests/a.test.js']`); `AC2.1: undeclared command starts no process, prints not-declared, exits 2, appends one answer line` (exact two stdout lines; a marker file the command would create is absent); `AC3.1: held slot runs as typed with no slot dir, no worker variables, no cost line` (env `CT_TEST_SUITE_SLOT_HELD=1`; slot dir does not exist afterward; child JSON shows `CT_TEST_RUN_ENTRY` unset and `FAKE_MAX_WORKERS` unset; no new cost line); `AC4.1: a quick run behind a held quick lane starts unslotted after the injected limit and logs one unslotted line` (hold both quick slots with lock files naming a live pid — the test's own long-lived child; limit injected via env `CT_TEST_RUN_QUICK_WAIT_MS=200` read by `realDeps` only — document it in the module header as a test seam; spawn `timeout` 20000 + `SIGKILL`); `AC4.2: a subset run behind a held subset lane is still waiting after the limit and printed exactly one wait line` (kill after 3 s; count stderr lines matching `waiting for a test-suite slot` === 1; no `run` line); `AC7.1: via is started with {workers} filled and typed args after it, workerEnv set to the same bound`; `AC8.1: the child sees CT_TEST_RUN_ENTRY=test-run`; `a caller-set worker variable wins` (`FAKE_MAX_WORKERS=7` in the caller's env → child sees 7); `an unslotted quick run still sets HELD, entry and workers and logs lane quick`; `AC4.3: a SIGTERM to the entry forwards to the child, appends one run line with exit code 143, and leaves no slot-*.lock` (wait for the child's start marker file, then `process.kill(entry.pid, 'SIGTERM')`); `a throwing readLines fails open to quick` (in-process `runTestPath` with an injected `readLines` that throws); `runs from a subdirectory` (cwd `tests/`, argument `a.test.js` → quick on `tests/a.test.js`); `quotes a path with a space` (a test file `tests/sp ace.test.js` → the child's argv holds it as one element); `the reason line precedes the runner output` (a non-test-file word → stderr starts with the exact reason line); `a SIGTERM during a subset wait ends the entry promptly with no run line` (hold the subset lane with a live pid, wait for the one wait line on stderr, send SIGTERM; the entry exits by signal within the spawn timeout, the runner's start marker is absent, no `run` line); `the launcher passes arguments through to test-run.js` (POSIX only: spawn `/bin/sh plugin/bin/ct-test-run` with no `--` → exit 2 and the usage line).
- [ ] **Step 2: Run** `node --test tests/bin-lib/test-runs/path.test.js` — FAIL.
- [ ] **Step 3: Implement** `path.js` and `test-run.js` in the spec's step order (declaration → not-declared answer → HELD bypass (spawn the typed words as typed, inherit stdio, return its code; no slot, no bound, no line) → `planDeclared` with `demoteSlow` and the reason line → `holdSlot({ lane, slots, source, files: fileCount, tool: 'test-run', maxWaitMs: lane === 'quick' ? quickWaitMs : null, env: <a private copy>, beforeRelease: () => {} })` → on `timedOut`: line + `appendUnslotted` → `childEnv` → spawn `prepare(commandLine(...))` with `stdio:'inherit'` → `collect` → append the `run` line (`worktree` = toplevel realpath) → release → return code) and the "Signals" decision. `holdSlot` must not mutate `process.env`: pass a private env object. Use `path-guard` for fs checks; `windowsHide: true` on every spawn.
- [ ] **Step 4: Run** the file and the launcher test — PASS. Run `node --test tests/path-guard-conformance.test.js tests/windows-hide-spawn-conformance.test.js` and every suite found by `git grep -l "cli-wrapper" tests` — PASS.
- [ ] **Step 5: Commit** `Add the test path and its entry — classify, slot, bound, run, record — refs #6629`

### Task 6: The gate's second entry

**Review risk:** high

**Files:**
- Modify: `plugin/bin/verify.js` (map local checks through `planDeclared` before `runChecks`; attach the check's test-run fields in `logCheckCosts`)
- Test: `tests/bin-lib/verify/cli-test-path.test.js` (new)

**Interfaces:**
- Consumes: `gatherInputs`, `planDeclared`, `commandLine`, `childEnv` (Task 5), `runEntryFor(check, extra)` (Task 1).

- [ ] **Step 1: Read** `plugin/bin/verify.js` around the checks hold (`holdFor`, `runChecks` call ~line 1165) and `logCheckCosts` (~line 134); confirm the check entries are `{ name, command, env }` and that results carry `name`. Modify only those sites; keep a `Map<checkName, testRunFields>` for the cost line.
- [ ] **Step 2: Failing tests** (spawn `verify.js` with `slotEnv(dir, extra)` against a fixture repo whose declaration has `checks.tests` = `node runner.js tests/a.test.js` and `testRuns` declaring `node runner.js` with `workerEnv: ['FAKE_MAX_WORKERS']`): `AC9.1: a gated declared check appends one cost line with the classifier scope and takes no second slot` (exactly one cost line for the check, `tool:'verify'`, `scope:'quick'`, `lane` equal to the lane the gate's own hold took — the wait log's one `queued` line's `lane`; that `queued` line is the only one — no second slot); `AC8.2: a gate check's child sees CT_TEST_RUN_ENTRY=verify and FAKE_MAX_WORKERS equal to CT_TEST_WORKERS`; `a check whose command is not declared takes today's path` (no `CT_TEST_RUN_ENTRY`, cost line without `scope`); `npm test:perf is not a prefix match of a declared npm test` (in-process `matchCommand` + `planDeclared` → null); `a repository with no testRuns key is unchanged`.
- [ ] **Step 3: Run** `node --test tests/bin-lib/verify/cli-test-path.test.js` — FAIL.
- [ ] **Step 4: Implement** per the "Gate" decision.
- [ ] **Step 5: Run** the new file and `node --test tests/bin-lib/verify/cli-slot.test.js tests/bin-lib/verify/cli-slot-queue.test.js tests/bin-lib/verify/cli-slot-signals.test.js tests/bin-lib/verify/slot.test.js tests/bin-lib/test-cost/log.test.js` — PASS. Dependency-caller check: `git grep -l "verify.js" -- tests/bin-lib/verify` — run each listed file; PASS.
- [ ] **Step 6: Commit** `Route declared verify checks through the test path — same via, worker bound, classifier and cost line — refs #6629`

### Task 7: The command's reference

**Files:**
- Modify: `plugin/skills/test/test-runs.md` (3,949 B today; add a `# ct-test-run` section of about 1.5 KB — far below `RAIL_BYTES`)
- Modify: `plugin/skills/test/test-runs.md` line 5 ("Nothing reads it for behavior yet beyond the report's `testRuns` coverage block") — now false: rewrite to name `ct-test-run` and the gate as readers.
- Modify: `docs/plugin-structure.md` (one-line entries for `test-run.js`, `ct-test-run`, `lib/test-runs/path.js`, `lib/test-runs/classify.js`, beside the existing `declared.js` entry)

- [ ] **Step 1:** write the section: what `ct-test-run -- <command>` does (the steps in one list), its exit codes (the command's own; 2 not declared or usage, nothing ran; 127 no node, nothing ran), the two variables a repository's runner may read (`CT_TEST_SUITE_SLOT_HELD`, `CT_TEST_RUN_ENTRY` = `test-run` | `verify`), the cost-line fields, and the wait-log `unslotted` event, and that it can also be started as `sh "{plugin}/bin/ct-test-run" -- <command>`. `wc -c` before and after; record both in the commit body.
- [ ] **Step 2: Prose-pin check:** `git grep -n -F -e "Nothing reads it for behavior yet" -e "test-runs.md" -e "CT_TEST_RUN_ENTRY" -- tests plugin docs` — list every hit; re-point any test pinning the rewritten sentence.
- [ ] **Step 3: Public-contract proof** (commit body):

Proof(public-contract): the launcher's mode is pinned by AC10.1 (git ls-files -s shows 100755) and the node-less launcher run exits 127 with the nothing-ran line (AC10.2); CT_TEST_RUN_ENTRY, the run/answer cost-line fields, holdSlot's maxWaitMs/tool and the unslotted wait-log event are additive and default-off for every existing caller, and lock-file names and ticket JSON are unchanged (Task 2's tests leave slot-*.lock and ticket-*.json handling alone).
- [ ] **Step 4: Sweep:** `git grep -n -i -e 'ct-test-run' -e 'CT_TEST_RUN_ENTRY' -e 'unslotted' -- plugin docs tests` — list each hit as changed or no-change.
- [ ] **Step 5: Commit** `Document ct-test-run and the test path — refs #6629`

## Spec coverage

AC1 Task 5; AC2 Task 5; AC3 Task 5; AC4 Task 5 (mechanism Task 2); AC5 Task 3; AC6 Task 3; AC7 Task 5; AC8 Tasks 5 and 6; AC9 Task 6; AC10 Task 4. Deliverables: launcher Task 4; entry and path Task 5; classifier and slow-file rule Task 3; reason line Tasks 3/5; verify.js Task 6; test-runs.md Task 7. Gotchas: slot-test env (Global Constraints); frozen lock names (Task 2); no self-ended wait (Global Constraints); caller worker value wins (Task 5 test); nothing printed after the runner (AC1.1); #5168 not landed (`git grep maxWaitMs` empty at base) so this plan adds `maxWaitMs`; CLI wrapper contract (Task 5); both ASSUMPTIONs probed (the run's `decisions.md` in the main checkout's run directory; Task 4 Step 4 restates the packaging probe and its fallback). Not changed: `tools/run-tests.js` (Non-Goals).
