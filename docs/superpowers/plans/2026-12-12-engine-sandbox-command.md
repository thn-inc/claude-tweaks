# Engine sandbox command Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add `engine sandbox`, which runs a checkout's whole test set through the engine's own Test step under its macOS test sandbox in a standalone engine-length clone, names what fails and why, reruns failing files outside the sandbox, compares the engine release with the default branch's last green run, and fails when a guarded file the engine depends on is not on both guarded lists.

**Architecture:** One new engine module, `plugin/bin/lib/engine/sandbox-check.js`, holds the clone-and-run moved out of `tools/engine-test-step-ci.js` (#6946), the verdict mapping, the failing lists, the rerun, the guard check and the report. It calls the real `runTest` (`test-step.js`), starts git only through `engine-exec/exec.js`'s `run`, and starts the unsandboxed rerun only through a new `worker.js` export, `runPlainTestCommand`. Failing tests are read with the repository's existing node --test parser (`plugin/bin/lib/verify/extract.js`: `sniffFamily`, `failingTestsByFile`), extended by one sibling export for each failure's first line. `engine.js` gains a `sandbox` row in `VERBS`; the tool becomes a wrapper.

**Tech Stack:** Node 20+ CommonJS, `node --test`, git.

**Spec:** `.claude-tweaks/pipelines/2026-12-12T194010-spec-7003/work/7003-spec.md` (record #7003)

Scope keywords: engine-test-step-ci, engineDirFor, ITEM_FOLDER_MIN

## Corrected premises (probed at build, logged in decisions.md)

- The record says `tools/run-tests.js` makes node --test write TAP under the engine. It passes no reporter, so Node's default applies: TAP on Node 22 (the workflow's `setup-node`) and **spec** on Node 23+ (this Mac runs v26.13.1, probed on a pipe). "node --test output" therefore means `sniffFamily(output)` is `'spec'` or `'tap'`, not "opens with `TAP version`". Node 26 printed the spec totals as `ℹ tests 12` … `ℹ fail 3` and the failing section as `test at tests/zz-probe-7003.test.js:2:1` / `✖ a live pid reads as live (0.368667ms)` / `  Error: ps: operation not permitted`.
- The record says the TAP failing file is "the top-level `not ok` subtest that holds the failure". Node 22–26 TAP wraps no per-file subtest; the file is the failing block's own `location:` key (absolute, made relative to the working copy), and a parent whose own `failureType` is `'subtestsFailed'` is inherited, not listed. Probed: `not ok 1 - a live pid reads as live` with `  location: '<checkout>/tests/zz-probe-7003.test.js:2:1'` and `  error: 'ps: operation not permitted'`; `not ok 2 - outer` with `failureType: 'subtestsFailed'`.
- `actions/checkout` setting `origin/HEAD`: unverifiable here (no workflow changes in this part); both branches are built and tested.

## Plan-review rulings (2026-12-12, recorded in the record body)

- **The tool is a thin wrapper** (answer from the orchestrating session for the owner). The command makes the clone at the engine's path length. `tools/engine-test-step-ci.js` prints one line of its own, `engine-test-step: running engine sandbox in {working copy}`, naming the clone path, before the command's output and nothing after it; it passes the command's output through unchanged and exits with the command's exit code. Its old opening and closing lines and its own stderr lines go, and the test output reaches `--log` only (the command's `--log`). There is one implementation of the Test-step run, in the command.
- **node --test output is TAP or spec output** (`sniffFamily` is `'tap'` or `'spec'`), settled from the probe in Corrected premises; the record's Deliverables 5 and 6 are corrected to match.
- **A missing or invalid card exits 2 even with `--command`**, because the guard check needs the card (Deliverable 12); AC16's "exits as before" is corrected to name that one change.

## Global Constraints

- Verb and usage line, exactly: `usage: engine sandbox [--last-green <release>] [--command <cmd>] [--log <file>]`. No engine folder, identity or GitHub token is needed.
- Constants moved verbatim from the tool into `sandbox-check.js`: `ITEM_FOLDER_MIN = 71`, `REPO_NAME = 'claude-tweaks'`, `ITEM_NUMBER = 1000`, `COMMAND_OUTPUT = 2000000`, `FAILING_TOTALS = /^\s*(?:#|ℹ) fail ([1-9]\d*)\s*$/m`, and `engineDirFor`. New: `MAX_LISTED = 10`, `LAST_LINES = 20`.
- Exit codes: 0 tests pass and guard check holds; 1 a test fails, the run was interrupted, or a guard miss; 2 usage, card missing/invalid, platform other than darwin, or a setup fault.
- Release line is information only, never changes the exit code. `--last-green` accepts `/^v?(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)$/`, compared as strings after the `v` is dropped.
- "main" in output is the source checkout's `git symbolic-ref --short refs/remotes/origin/HEAD` minus a leading `origin/`; unreadable → `the default branch`.
- Never write `plugin/engine/process.json` (scored); read it through `shapes.loadProcess()` only.
- The checkout itself is never written; the card and policy are read from the clone (HEAD).
- Governing rules, verbatim (project skills `.claude/skills/`):
  - node-test-output-evidence: "`failingTestsByFile` still lists such a parent beside its failing children; a caller that counts or names tests passes `ownOnly: true` (#3723, `baselineAdjudicated.attributedTests`), or an inherited parent inflates the count and gets quoted as a test of its own."
  - node-test-output-evidence: "Read names byte-for-byte on both the opener line (`▶ name` in spec output, `# Subtest: name` in TAP output) and the point line, and never trim them."
  - node-test-output-evidence: "A caller that runs `node --test` on a path it does not control refuses, before it spawns, every character that makes a path match anything but itself: `[ ] { } ( ) ! + @`, plus `*`, `?` and `\`."
  - node-test-output-evidence: "Reproduce a suspected parser hole with a real Node reporter log (spec and TAP) before fixing it, and keep that log's shape in the test." and "Give every reporter-specific rule its TAP twin and a TAP fixture".
  - node-test-output-evidence: "Reading a test's `✔` as proof that its body ran, when the call takes more than one options argument | `test(name, optsA, optsB, fn)` ignores the fourth argument and reports a pass … Merge the options into one object, and see each new test go red once".
  - headless-worker-launch: "`plugin/bin/lib/engine/worker.js` (the only engine module that starts a process under `lib/engine/`; `gh`, `git`, `security` and `sysctl` start through `plugin/bin/lib/engine-exec/exec.js` since #6384, pinned by `tests/bin-lib/engine/spawn-scan.test.js`)".
  - headless-worker-launch: "Build such a caller's folders with the engine's own builders (`checkpoint.js`'s `itemDir`, `lock.js`'s `engineDir`), and copy a path the engine builds inline with a comment naming where it is built."
  - headless-worker-launch: "Any step that executes worker-authored content (its tests, …) runs outside the worker's sandbox. Give that child an allow-listed environment with no forge credentials, or run it under the worker's sandbox profile, or run `check`'s bounds first. Never inherit the driver's own environment (#5218 review)."
  - headless-worker-launch: "**Rename before a recursive removal.** … `takeAway` renames to a sibling the profile does not make writable, then removes that; when the rename fails, nothing is removed."
  - headless-worker-launch: "Setting the test command's `HOME` to its temp dir, or to any ancestor of its `TMPDIR` | … Keep `HOME` a child of the temp dir (`testEnv` uses `<tmpDir>/home`, never created) so `TMPDIR` is never under `HOME`".
  - engine-output-path-scrubbing: "A tool under `tools/` that runs the engine's steps outside the engine's folder prints worker and git text naming paths `pathScrubber` does not know … Such a tool builds its own scrubber over its own roots. — Each root by its given and its real spelling, longest first, each with its own label … — Scrub once, at the edge."
  - engine-output-path-scrubbing: "A line the engine cuts itself before it reaches an event is scrubbed first, then cut".
  - engine-label-reads: "`facts.ENGINE_GUARDED` lists the engine's own files and the project card; `facts.guardedGlobs(card)` is the card's list plus those. Read the guarded list only through `guardedGlobs`." (The grant-reads scan fails any `.guarded` read in a `lib/engine` file other than `facts.js`.)
  - regex-scan-linearity: "A length cap applied to a regex's output (a slice, a truncate, a max-chars) does not bound the regex. — Cut the input before the call." and "Split on `'\n'` and match each line without `m`".
  - lib-module-split: "Moving a module to a new home and leaving its old path as a one-line re-export … Pin the re-export with a test … When the old path also defines exports of its own, the object test cannot hold: pin each re-exported function's identity instead".
  - gh-api-module-pattern: "**An argv array stops shell injection, not flag injection.** … For `git` the separator is **`--end-of-options`, not `--`**" and "Tests never touch real `gh`: fake runners branch on the `args` shape … and `throw new Error('unexpected ' + args.join(' '))` on anything unhandled".
  - gh-api-module-pattern: "**The entry contract covers `plugin/bin/` CLIs that tests call in-process. It does not cover the maintainer CLIs under `tools/`.** … Exit 0 means done, 1 a failure or missing input, and 2 a usage error."
  - bin-source-scan-conformance: "`tests/windows-hide-spawn-conformance.test.js`: every `child_process` call passes `windowsHide`." / "`tests/path-guard-conformance.test.js`: no bare `realpathSync`/`existsSync` outside the per-file allowlist." / "Before a task that adds a `plugin/bin` module is called done, run the impact-selected set (`npm test`), not only the module's suites".
  - windows-checkout-test-parity: "Behavior only a real macOS process shows (the `sandbox-exec` profile, a darwin-only tool rule) | A test in a `*.macos.test.js` file, never a darwin skip in an ordinary `*.test.js`" and "A test reads a tracked text file through `tests/helpers/read-skill.js`'s `readText`".

## Review Focus

1. A failing file whose name holds a glob character (`[`, `*` …): never handed to the rerun; it lands under "could not be run again" (Task 4 test).
2. A cut (over `COMMAND_OUTPUT`) spec output whose `✖ failing tests:` section is gone: verdict still the outcome, heading falls back to the unnamed form, `  (the output was cut)` printed (Task 4 test).
3. Ctrl-C during the rerun phase: the command exits 1 with the interrupted line, never reports the remaining files as failing (Task 4 test).
4. A failing test name containing a path inside the temp clone or the home: printed scrubbed (`<clone>`, `~`), never raw (Task 3 test on the scrubber, Task 4 on a listed line).
5. A 200k-character single-line output with no newline: the last-20-lines tail and the parser finish linearly (Task 4 test: result correct on the long input; clock budget left to perf, none added).

---

### Task 1: `runPlainTestCommand` in worker.js

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/worker.js` (add the export beside `runTestCommand`; reuse `runSandboxed`' supervision by parameterizing the launch, not by copying it)
- Test: `tests/bin-lib/engine/worker.test.js`
- Test: `tests/bin-lib/engine/spawn-scan.test.js` (must stay green unchanged; raise `ALLOWED_CALL_FLOOR` only if the matched call count in worker.js grows)

**Interfaces:**
- Produces: `runPlainTestCommand({ command, workingCopy, commandOutput, silence, signal, outDir, env = process.env }, deps) -> Promise<{ outcome: 'passed'|'failed'|'interrupted', reason, code, signal, output, cut, detail }>` — the same result shape and semantics as `runTestCommand` (passed is exit 0; `interrupted` reasons `pause`/`engine-restart`/`silence`; a start that fails is `failed` with reason `launch-error`), running `/bin/sh -c command` (absolute path) in `workingCopy` with `testEnv(env, { tmpDir })`'s environment (private 0700 TMPDIR under `outDir`, `HOME` its never-created `home` child), process record, output cap and take-away exactly as the sandboxed path — but with no `sandbox-exec`, no profile, and no `exit 0` start-up probe. `checkLaunch`' working-copy/outDir checks still apply; its sandbox-availability and platform checks do not.

- [ ] **Step 1: Write the failing tests** in `worker.test.js` (one options object per `test()` call):
  - `runPlainTestCommand: exit 0 is passed and output is kept` — command `printf hi` in a scratch working copy → `outcome === 'passed'`, `output` contains `hi`.
  - `runPlainTestCommand: exit 3 is failed with code 3` → `outcome 'failed'`, `code 3`, `reason null`.
  - `runPlainTestCommand: TMPDIR is private under outDir and HOME is its child` — command `printf '%s %s' "$TMPDIR" "$HOME"` → TMPDIR starts with `path.join(outDir, 'test-')`, HOME `=== path.join(TMPDIR, 'home')`; the TMPDIR is gone afterwards.
  - `runPlainTestCommand: no forge credential reaches the child` — env with `GH_TOKEN: 'x'`, `GITHUB_TOKEN: 'y'`; command `env` → neither name in output (testEnv's allow-list).
  - `runPlainTestCommand: an aborted signal is interrupted engine-restart` and `…: silence stops a quiet command as interrupted silence` (`silence: 1`, command `sleep 5`).
  - `runPlainTestCommand: never starts sandbox-exec` — injected `deps` spawn seam records the file started: `/bin/sh`, never the `SANDBOX_EXEC` path.
- [ ] **Step 2: Run the tests to see them fail**

  Run: `node --test tests/bin-lib/engine/worker.test.js`
  Expected: FAIL (`runPlainTestCommand is not a function`).
- [ ] **Step 3: Implement** `runPlainTestCommand` in `worker.js`: give `runSandboxed` a launch parameter (`launchFor(line) -> { file, args }`, default the sandboxed `[SANDBOX_EXEC, ['-p', profile, '/bin/sh', '-c', line]]`) and a `probe` flag (default true, the `exit 0` start-up run); the plain call passes `['/bin/sh', ['-c', line]]` and `probe: false`. Every spawn keeps a literal `windowsHide: true`. Update the header comment's process-start list to name the plain run.
- [ ] **Step 4: Run** `node --test tests/bin-lib/engine/worker.test.js tests/bin-lib/engine/spawn-scan.test.js tests/windows-hide-spawn-conformance.test.js` — Expected: PASS. Revert Step 3 once and confirm the new tests go red.
- [ ] **Step 5: Commit** `git commit -m "Add runPlainTestCommand to worker.js — the unsandboxed rerun for engine sandbox" -- plugin/bin/lib/engine/worker.js tests/bin-lib/engine/worker.test.js`

### Task 2: failing-test details in verify/extract.js

**Role:** integration

**Files:**
- Modify: `plugin/bin/lib/verify/extract.js` (new export next to `failingTestsByFile`, built on its private `specEntries` and `tapBlocks`)
- Test: `tests/bin-lib/verify/extract.test.js`

**Interfaces:**
- Consumes: `sniffFamily(text)`, `failingTestsByFile`'s file resolution (`relativize`, `tapBlockFiles`, `isRetryableFile`).
- Produces: `failingTestDetails(text, family, { cwd, exists } = {}) -> Array<{ file: string, name: string|null, line: string|null }>` — one entry per failing test in log order; `file` relativized with `/` separators exactly as `failingTestsByFile` keys them; `name` untrimmed; inherited TAP parents (own top-level `failureType: 'subtestsFailed'`) and `# SKIP`/`# TODO` points left out (the `ownOnly: true` rule); `line` is the failure's first message line: TAP — the block's own top-level `error:` key, a quoted scalar unquoted, a `|-` block's first non-empty line; spec — the first non-empty body line after the `✖ name (…)` line with a leading error-class prefix (`/^[A-Za-z_$][\w$.]*(?: \[[A-Z0-9_]+\])?: /`) removed; `null` when none. Every other family returns `[]`.

- [ ] **Step 1: Write the failing tests** with fixtures copied byte-for-byte from the probed real outputs (spec from Node 26 and TAP from `--test-reporter=tap`, paths rewritten under a fixture `cwd` built with `path.join`):
  - `failingTestDetails: spec lists each failing test with its first line` → `[{ file: 'tests/zz.test.js', name: 'a live pid reads as live', line: 'ps: operation not permitted' }, { file: 'tests/zz.test.js', name: 'inner fails', line: 'Expected values to be strictly equal:' }]`.
  - `failingTestDetails: TAP twin gives the same entries and leaves out the subtestsFailed parent` (same expected array; `outer` absent).
  - `failingTestDetails: a failure with no message line has line null` (spec and TAP).
  - `failingTestDetails: a TODO failure is not listed` (spec `# TODO`, TAP `# TODO`).
  - `failingTestDetails: an error: value quoting a not ok line invents no test` (TAP YAML block containing `not ok 9 - fake`).
  - `failingTestDetails: CRLF output gives the same entries` (fixture built with `.replace(/\n/g, '\r\n')`).
  - `failingTestDetails: vitest summary output returns []`.
- [ ] **Step 2: Run the tests to see them fail**

  Run: `node --test tests/bin-lib/verify/extract.test.js`
  Expected: FAIL (`failingTestDetails is not a function`).
- [ ] **Step 3: Implement** `failingTestDetails` in `extract.js`, matching each line without `/m` after `split('\n')`, tolerating a trailing `\r`; add it to `module.exports` and one line to the file header.
- [ ] **Step 4: Run** `node --test tests/bin-lib/verify/extract.test.js` — Expected: PASS. Then run it once on the real Node 26 spec log and the TAP log of a failing fixture (`node tools/run-tests.js <fixture>` and the same with `--test-reporter=tap`), and reconcile: entries === the log's `ℹ fail` / `# fail` minus inherited parents. Log the counts as an `AC evidence` entry (below).
- [ ] **Step 5: Commit** `git commit -m "Add failingTestDetails to verify/extract.js — each failing test's file, name and first line" -- plugin/bin/lib/verify/extract.js tests/bin-lib/verify/extract.test.js`

AC evidence for Step 4: `mkdir -p "$PIPELINE_RUN_DIR/evidence"`, the two runs' output redirected to `$PIPELINE_RUN_DIR/evidence/failing-test-details.txt`, and one `log-decision.js --section "/build" --status AUTO --step "AC evidence" --text-file {file}` entry naming the counts and that path.

### Task 3: sandbox-check.js — the run, its verdict and the header lines; the tool becomes a wrapper

**Role:** judgment
**Review risk:** high

**Files:**
- Create: `plugin/bin/lib/engine/sandbox-check.js`
- Create: `tests/bin-lib/engine/sandbox-check.test.js`
- Modify: `tools/engine-test-step-ci.js` (wrapper; re-exports `ITEM_FOLDER_MIN, REPO_NAME, ITEM_NUMBER, COMMAND_OUTPUT, engineDirFor` from the module)
- Modify: `tests/engine-test-step-ci.test.js` (the run's cases move to the module test; wrapper cases stay; workflow and doc cases unchanged)
- Modify: `docs/journeys/read-a-red-engine-test-step-6946.md` (`files:` frontmatter keeps `tools/engine-test-step-ci.js` and adds `plugin/bin/lib/engine/sandbox-check.js`; the Success state and Should-feel lines name the wrapper's one line and the command's verdict line instead of the old opening and closing lines, which no longer exist)
- Test: `.github/workflows/engine-test-step.yml` (unchanged: it runs `node tools/engine-test-step-ci.js --log …`, whose flags and exit codes the wrapper keeps; `tests/engine-test-step-ci.test.js`'s workflow cases keep reading it; changing the workflow is the next part's Non-goal)
- Waived plugin/engine/process.json: read only, through `shapes.loadProcess()` in behavior step 5; never written (scored file)
- Waived tools/run-tests.js: read at build to settle the TAP assumption (see Corrected premises); unchanged

**Interfaces:**
- Consumes: `runTest` (`test-step.js`), `baselineCommand` (`base-test.js`), `parseProjectCard`/`validateProjectCard`/`loadProcess` (`shapes.js`), `itemDir` (`checkpoint.js`), `engineDir` (`lock.js`), `engineVersion` (`files.js`), `run` (`engine-exec/exec.js`), `workspace.headTree`, worker's `runTestCommand`/`runInstallCommand`/`openPackages`.
- Produces (exports of `sandbox-check.js`):
  - constants listed in Global Constraints, plus `USAGE_SANDBOX`;
  - `engineDirFor(root, min = ITEM_FOLDER_MIN) -> { engineDir, item }` (moved verbatim);
  - `parseSandboxArgs(argv) -> { lastGreen: string|null, command: string|null, log: string|null, help: boolean } | null` (null = usage error; `--last-green` normalized, bad release → null);
  - `releaseLine({ branch: string|null, lastGreen: string|null, release: string }) -> string`;
  - `runSandboxCheck({ lastGreen, command, log }, deps) -> Promise<number>` with `deps = { source, platform, env, signal, exec, runTestCommand, runInstallCommand, openPackages, runPlainTestCommand, loadProcess, mkdtemp, rm, writeFile, stdout, engineVersion, onClone }` (`onClone(workingCopy)`, default a no-op, is called once after the clone is detached at HEAD and before `runTest`) (defaults from `defaultSandboxDeps()`);
  - `runSandboxVerb(args, deps) -> Promise<number>` — engine.js's row: parses, `source = deps.cwd()`, wires SIGINT/SIGTERM to an AbortController (abort reason `engine-restart`) through engine.js's own `deps.onSignal(handler)` (singular, one handler — `plugin/bin/engine.js`'s `onSignal`) and removes the handler on return. engine.js's deps carry `runTestCommand`, `runInstallCommand` and `openPackages` as `undefined`, so each dep falls back to `defaultSandboxDeps()`'s value only when the passed one is `undefined` — never a plain `{ ...defaults, ...deps }` merge, which would replace the real runners with `undefined`.

Behavior (`runSandboxCheck`), in order:
1. `deps.platform !== 'darwin'` → print `engine sandbox: the engine's test sandbox exists on macOS only`, exit 2, nothing cloned, no test run.
2. `mkdtemp` under `/tmp` (fallback `os.tmpdir()`), resolved through `plugin/bin/lib/path-guard` (never a bare `fs.realpathSync`); `engineDirFor(root)`; working copy `path.join(item, 'work')`, outDir `path.join(item, 'workers')` (comment: built as `makeState` in `item-state.js` builds them).
3. Clone through `exec('git', ['clone', '--quiet', '--no-hardlinks', '--end-of-options', source, workingCopy], { env })`, read `rev-parse HEAD` of the source, `checkout --quiet --detach --end-of-options <head>` in the clone; a git env from `env` with `GIT_CONFIG_GLOBAL=/dev/null` and `GIT_CONFIG_SYSTEM=/dev/null`. A failed git call → `engine sandbox: the tests could not be run: {detail}`, exit 2.
4. Read the card and `.claude-tweaks/policy.yml` from the clone. Missing card, unparseable or `validateProjectCard` errors → `engine sandbox: the project card cannot be read: {why}`, exit 2.
5. `runTest({ ctx, tree: workspace.headTree(at), command: command ?? baselineCommand(card), signal, runTestCommand: tracked, runInstallCommand, openPackages })` with `ctx = { workDir, dir: engineDir, itemDir: item, outDir, proc: loadProcess(), projectCard: card, exec, github: localGit }`, where `localGit` is a minimal non-remote stand-in (`gitEnv()` returning the git env above; read `workspace.js`' `failText`/`lineOf` for what else they read) and `tracked` wraps `runTestCommand` to remember a thrown `err.code === 'SANDBOX_UNAVAILABLE'`.
6. Map the result (exit, line):
   | `runTest` answers | Exit | Line |
   |---|---|---|
   | `setupFault` and (`reason === 'launch-error'` or a remembered SANDBOX_UNAVAILABLE) | 2 | `engine sandbox: the test sandbox could not start on this machine: {detail}` |
   | any other `setupFault` (`treeMoved` included) | 2 | `engine sandbox: the tests could not be run: {detail}` |
   | `interrupted` | 1 | `engine sandbox: the run was interrupted: {reason}` |
   | `passed`, no `FAILING_TOTALS` match | 0 (1 on a guard miss, Task 4) | header `passed` |
   | `passed` with `FAILING_TOTALS` | 1 | header `failed`, then `  the command passed but its output reports failing tests` |
   | `failed` | 1 | header `failed`, then Task 4's lists |
7. Verdict lines: `engine sandbox (macOS) · engine {release} - {passed|failed}`, then `releaseLine`: `  {branch}'s last green run of this check used engine {release}, the same release` / `  {branch}'s last green run of this check used engine {other}: the release changed since, and may be the cause` / `  {branch} has no earlier green run of this check` (branch = `the default branch` when unread).
8. `--log`: writes the test command's output, then every printed line; a write failure after an exit-0 run → exit 2.
9. `finally`: remove the temp root (rename to a sibling, then remove); a failed removal turns exit 0 into 2 with `engine sandbox: the temporary tree could not be removed: {code}`.
All printed text passes once through the module's edge scrubber: roots the temp root (given and real form) → `<clone>`, the source checkout → `<checkout>`, home → `~`, longest first.

Tool wrapper (Plan-review rulings): `tools/engine-test-step-ci.js` keeps `USAGE`, `parseArgs` (`--command`, `--log`, `--help`; usage and a usage error still print and exit as now, before the command runs) and its signal wiring, and its `run(argv, deps)` returns `runSandboxCheck({ lastGreen: null, command, log }, { ...deps, source: ROOT, onClone: (wc) => deps.stdout(`engine-test-step: running engine sandbox in ${wc}`) })` — the command's stdout passed through unchanged, its exit code returned as is, nothing printed after it. `exitCodeFor`, the card pre-read, the opening and closing lines and the tool's own stderr lines are removed. Its source holds no `clone` call and no `child_process` require.

- [ ] **Step 1: Write the failing tests** in `sandbox-check.test.js` (git fixture repo in a scratch dir from `tests/helpers/tmp-dir`; fakes for `runTestCommand`/`runInstallCommand`/`openPackages` that throw `unexpected` on unhandled input; `platform: 'darwin'` injected; card fixture with `tests.affected`/`baseline`/`guarded`; `engineVersion: () => '6.201.0'`):
  - `AC5.1 AC5.2: all pass and guards hold → exit 0, first line passed, then the release line`.
  - `AC2.1: --last-green 6.200.0 with engine 6.201.0 prints the release-changed line` (exact string) and `AC2.2: no --last-green prints main has no earlier green run`.
  - `AC8.1 AC8.2: --last-green v6.200.0 reads 6.200.0; --last-green main exits 2` (via `parseSandboxArgs` and through `runSandboxVerb`).
  - `AC15.1 AC15.2: origin/HEAD at trunk reads trunk's; none reads the default branch's` (fixture source with `git symbolic-ref refs/remotes/origin/HEAD refs/remotes/origin/trunk` set on a fake remote ref, and without).
  - `AC7.1: a launch-error exits 2 with the could-not-start line and no failing list`; `AC7.1: a runner throwing SANDBOX_UNAVAILABLE exits 2 the same way`.
  - `AC19.1: a setup fault exits 2 with the Test step's detail, never a failing list` (install fake failing; and `treeMoved`).
  - `AC11.1: passed with ℹ fail 3 exits 1 with the passed-but-failing line; passed with # fail 2 exits 1`; `AC11.2: a passed vitest output holding "fail 3" in another form exits 0` (e.g. `Tests  3 fail | 9 passed`); `AC11.3: failed with no failing line exits 1`; `AC11.4: interrupted exits 1 with the interrupted line`.
  - `AC18.1: platform linux or win32 exits 2 with the macOS-only line and starts nothing` (fakes assert never called).
  - `AC9.1: an edited tracked file is tested at HEAD and the edit stays in the checkout`.
  - `AC10.1: the working copy is a standalone clone at <item>/work` (`.git` is a directory) and `AC10.2: engineDirFor pads a short root to ITEM_FOLDER_MIN and leaves a long one` (the tool's existing three `engineDirFor` cases, moved).
  - `AC20.1: tracked, untracked, HEAD and index of the checkout are unchanged after a run`; `AC20.2: the temp tree is removed on pass, fail and a thrown error`; `AC20.3: a failed removal turns a pass into exit 2`.
  - `the edge scrubber prints the clone root as <clone> and home as ~ (given and real form)`.
  In `tests/engine-test-step-ci.test.js`: `AC16.1: the tool prints its usage on --help, exits 2 on --bogus`, `AC16.2: --command and --log reach runSandboxCheck`, `AC16.4: the tool prints exactly one line of its own, engine-test-step: running engine sandbox in {working copy}, before the command's lines and nothing after them` (fake module run calling `onClone` then printing two lines), `AC16.5: the tool exits with the command's exit code 0, 1 and 2`, `AC16.6: a missing card exits 2 even with --command` (module test, through `runSandboxCheck`), `AC16.3: the tool's source holds no clone call and no child_process require` (read with `readText`; control: the same assertion over the pre-change source text fails), `the re-exported engineDirFor and ITEM_FOLDER_MIN are the module's` (identity pin).
- [ ] **Step 2: Run the tests to see them fail**

  Run: `node --test tests/bin-lib/engine/sandbox-check.test.js tests/engine-test-step-ci.test.js`
  Expected: FAIL (module not found).
- [ ] **Step 3: Implement** the module and the wrapper as specified above.
- [ ] **Step 4: Run** the two files, then `node --test tests/bin-lib/engine/spawn-scan.test.js tests/path-guard-conformance.test.js tests/path-containment-conformance.test.js tests/windows-hide-spawn-conformance.test.js` and the grant-reads scan (`git grep -l grant-reads tests`) — Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "Add engine sandbox-check module — clone, Test step run and verdict, moved from the CI tool" -- plugin/bin/lib/engine/sandbox-check.js tests/bin-lib/engine/sandbox-check.test.js tools/engine-test-step-ci.js tests/engine-test-step-ci.test.js`

### Task 4: failing lists, the rerun outside the sandbox, the hint and the guard check

**Role:** judgment
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/sandbox-check.js`
- Test: `tests/bin-lib/engine/sandbox-check.test.js`

**Interfaces:**
- Consumes: Task 1's `runPlainTestCommand`, Task 2's `failingTestDetails` and `sniffFamily`, Task 3's `runSandboxCheck`; `facts.guardedGlobs`, `paths.matchesAny`, `policy-schema`'s `parseFlatLines`/`resolveValue`.
- Produces: `excludeLists(card) -> string[]` (paths after `--exclude-from <p>` and `--exclude-from=<p>` in `tests.affected` then `tests.baseline`, split on single spaces, deduped in order); `guardMisses({ card, policyText, exists }) -> string[]` (printed lines); `listLines(tests, { max = MAX_LISTED } = {}) -> string[]`; `hintLines(lists) -> string[]`; `rerunnable(card) -> boolean` (`/^(npm test|node)( |$)/` on `tests.affected`).

Behavior:
- Guard check, on every run that reached a verdict (exit 0 or 1): for `.claude-tweaks/policy.yml` and each `excludeLists(card)` path — absent from the clone → `  {path} is named by the project card's test commands but is not in the checkout`; else not matched by `resolveValue('merge-sensitive-paths', …)` (a missing key or policy file matches nothing) → `  {path} is not in merge-sensitive-paths: a change to it would merge unread`; not matched by `guardedGlobs(card)` → `  {path} is not on the project card's guarded list: a change to it would merge unread`. Any line → exit at least 1 and header `failed`.
- Lists (outcome `failed`, or passed with totals): with `family = sniffFamily(output)` in `spec`/`tap` and `failingTestDetails(output, family, { cwd: workingCopy })` non-empty and `rerunnable(card)`: rerun each distinct failing file once through `runPlainTestCommand({ command: ` + "`${card.tests.affected} ${file}`" + String.raw` + `, workingCopy, outDir, commandOutput: COMMAND_OUTPUT, silence, signal, env })`, refusing beforehand a file holding any of `[ ] { } ( ) ! + @ * ? \`. Buckets, matched by (file, name): rerun passed (no totals) → "pass outside"; rerun failed with node --test output listing the same (file, name) → "fail outside too"; rerun failed listing other names only → "pass outside"; rerun failed and not node --test output → "fail outside too"; refused, `launch-error`, `interrupted` by silence, or a throw → "could not be run again". A signal abort during reruns → the interrupted line, exit 1.
  - Headings: `  {n} tests pass in the ordinary test job and fail under the engine's test sandbox:`, `  {n} tests fail outside the sandbox too:`, `  {n} tests could not be run again outside the sandbox:` (each only when n > 0). No rerun possible (not rerunnable) → `  {n} tests fail under the engine's test sandbox:` with the list. None named, or not node --test output → `  the tests fail under the engine's test sandbox`; for non-node output then `  the command's output is not node --test output, so the engine cannot name the failing tests; its last 20 lines:` and those lines, each scrubbed then cut, indented four spaces (cut the input to its tail by `lastIndexOf('\n')` before any regex).
  - List line: `    {file} › {name}        {line ?? '(no failure line)'}` (eight spaces), at most `max` then `    ... {m} more`. A `cut` result adds `  (the output was cut)` after the lists.
  - Hint, after the lists whenever tests failed: `  Merged, this change would stop the engine's Test step in this repository.`; then with one list `  Write the tests without what the sandbox refuses. A suite that cannot be is listed in` + `  {list}; that file is guarded, so the maintainer reads the change before it merges.`; with several `  {a} or {b}; those files are guarded, so the maintainer reads the change before it merges.`; with none, only `  Write the tests without what the sandbox refuses.`
  - Guard-miss lines print after the hint (or after the release line when tests passed).

- [ ] **Step 1: Write the failing tests:**
  - `AC1.1: 11 sandbox-only failures print the drawn block exactly` — `listLines(…, { max: 1 })` composed through the report renderer with a rendered-report seam taking `maxListed: 1`, compared `strictEqual` to the seven drawn lines from the spec; and `AC1.1: with MAX_LISTED the same run lists 10 and ... 1 more`.
  - `AC3.1 AC3.2: a test failing inside and outside is listed under fail outside too and not counted as sandbox-only`.
  - `AC4.1 AC4.2: two lists join with " or " and say those files are guarded; one list is the drawn sentence`.
  - `AC6.1: merge-sensitive-paths without tests/sandbox-refused-suites.txt exits 1 with the miss line though tests pass`; `AC6.2: a card guarded list without .claude-tweaks/policy.yml exits 1 with the guarded-list line`; `AC6.3: an entry tests/** covers the file`.
  - `AC12.1 AC12.2: a failed vitest run (pnpm -C hub test:baseline) exits 1, prints the not-node line and its last 20 lines, makes no rerun, heading the tests fail under the engine's test sandbox`.
  - `AC13.1: node --test output with tests.affected starting yarn lists under n tests fail under the engine's test sandbox and makes no rerun`.
  - `AC14.1: a card naming no --exclude-from list passes the guard check on the settings file alone`.
  - `AC17.1: --exclude-from=tests/a.txt is found like the spaced form`.
  - `a list path missing from the checkout is a miss`; `a policy with no merge-sensitive-paths misses every path`.
  - `a failing file with a glob character is never rerun and is listed as could not be run again` (Review Focus 1); `a rerun that times out (interrupted silence) is could not be run again`.
  - `a cut spec output with no failing section exits 1 with the unnamed heading and (the output was cut)` (Review Focus 2).
  - `an abort during the reruns exits 1 with the interrupted line` (Review Focus 3).
  - `a listed name naming the clone path prints <clone>` (Review Focus 4).
  - `a 200000-character output with no newline gives its tail as one cut line` (Review Focus 5; asserts the verdict, no clock).
  - `the rerun command is tests.affected plus the one file` (fake records `npm test -- --exclude-from tests/loopback-suites.txt --exclude-from tests/sandbox-refused-suites.txt tests/x.test.js`).
- [ ] **Step 2: Run the tests to see them fail**

  Run: `node --test tests/bin-lib/engine/sandbox-check.test.js`
  Expected: FAIL on the new cases.
- [ ] **Step 3: Implement** as specified; split lines with `split('\n')`, no `/m` regex over the whole output except `FAILING_TOTALS` (moved verbatim).
- [ ] **Step 4: Run** `node --test tests/bin-lib/engine/sandbox-check.test.js` — Expected: PASS; revert each guard branch once (missing path, policy miss, card miss) and see its own test go red.
- [ ] **Step 5: Commit** `git commit -m "Add failing lists, rerun and guard check to engine sandbox — what fails and why" -- plugin/bin/lib/engine/sandbox-check.js tests/bin-lib/engine/sandbox-check.test.js`

### Task 5: the `sandbox` verb, its doc section and the structure entries

**Role:** integration

**Files:**
- Modify: `plugin/bin/engine.js` (require `./lib/engine/sandbox-check`; row `sandbox: { run: sandboxCheck.runSandboxVerb, usage: sandboxCheck.USAGE_SANDBOX }`; add `sandbox` to the header comment's verb list)
- Modify: `tests/bin-lib/engine/engine-cli.test.js`
- Modify: `docs/engine-setup.md` (new `## The sandbox check` section after `## The sandbox proof`; line 203's sentence names `engine sandbox` as what the tool now runs)
- Modify: `tests/bin-lib/engine/engine-setup-doc.test.js`
- Modify: `docs/plugin-structure.md` (the tool's entry: a wrapper over `engine sandbox`'s module; the engine lib listing gains `sandbox-check.js`)
- Modify: `docs/REGISTRY.md` (engine-setup row gains `plugin/bin/lib/engine/sandbox-check.js`)

**Interfaces:**
- Consumes: Task 3's `runSandboxVerb` and `USAGE_SANDBOX`.

- [ ] **Step 1: Write the failing tests:** `AC22.1: no verb lists usage: engine sandbox [--last-green <release>] among the usage lines` (in-process and the real file as a child); `engine sandbox --bogus prints the sandbox usage and exits 2`; `engine sandbox: a VERBS row whose usage starts with usage: engine sandbox`; `engine sandbox through run() with engine.js's real deps shape (runners undefined, onSignal) reaches the real runner defaults and registers one signal handler` (fake platform and runners injected only where engine.js's deps leave a seam); in the doc test `the setup steps describe engine sandbox: what it runs, what it prints, exit codes 0, 1 and 2` (heading `## The sandbox check` present; text holds `engine sandbox`, `--last-green`, `exits 0`, `exits 1`, `exits 2`; the AC5.1 personal-shape scan still empty).
- [ ] **Step 2: Run the tests to see them fail**

  Run: `node --test tests/bin-lib/engine/engine-cli.test.js tests/bin-lib/engine/engine-setup-doc.test.js`
  Expected: FAIL.
- [ ] **Step 3: Implement** the row, the section (what it runs: the card's `tests.baseline` through the Test step under the sandbox in an engine-length clone at HEAD; what it prints: the verdict line, the release line, the lists, the hint, guard misses; the exit codes; that "pass in the ordinary test job" means the file passes when run alone outside the sandbox on the same machine), the line-203 sentence, and the two structure docs.
- [ ] **Step 4: Run** `node --test tests/bin-lib/engine/engine-cli.test.js tests/bin-lib/engine/engine-setup-doc.test.js tests/engine-test-step-ci.test.js` then `npm test -- tests/bin-lib/engine` (AC23.1) — Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "Add the engine sandbox verb and its setup section — usage, doc and structure entries" -- plugin/bin/engine.js tests/bin-lib/engine/engine-cli.test.js docs/engine-setup.md tests/bin-lib/engine/engine-setup-doc.test.js docs/plugin-structure.md docs/REGISTRY.md`

## Spec coverage

| Spec item | Task |
|---|---|
| Verb, flags, no engine folder (Deliverable 1, AC22.1) | 3, 5 |
| Run moved into the module, git via exec.js (Deliverable 2, AC9.1, AC10.1–AC10.2, AC20.1–AC20.3, AC21.1) | 3 (AC21.1: spawn-scan run in Tasks 1 and 3, Step 4) |
| Tool wrapper (Deliverable 3, AC16.1–AC16.3) | 3 |
| Verdict table and totals (Deliverables 4, 12; AC7.1, AC11.1–AC11.4, AC19.1, AC18.1) | 3 |
| Non-node output tail (Deliverable 5, AC12.1–AC12.2) | 4 |
| Failing list with first line (Deliverable 6) | 2, 4 |
| Rerun and buckets (Deliverables 7–8, AC3.1–AC3.2, AC13.1) | 1, 4 |
| Guard check (Deliverables 9–10, AC6.1–AC6.3, AC14.1, AC17.1) | 4 |
| Default branch (Deliverable 11, AC15.1–AC15.2) | 3 |
| --last-green (Deliverable 13, AC2.1–AC2.2, AC8.1–AC8.2) | 3 |
| Output templates (Deliverable 14, AC1.1, AC4.1–AC4.2, AC5.1–AC5.2) | 3, 4 |
| Doc section (Deliverable 15) | 5 |
| `npm test -- tests/bin-lib/engine` (AC23.1) | 5 |
