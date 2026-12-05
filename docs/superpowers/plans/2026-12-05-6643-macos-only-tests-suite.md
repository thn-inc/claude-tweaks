# macOS-only tests as their own suite Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Tests that only make sense on macOS live in `*.macos.test.js` files that form a `macos` suite (`npm run test:macos`, a `verify.js` check, a CI step), and no run of the `tests` suite ever contains them.

**Architecture:** The file-name suffix is the only marker. `tools/run-tests.js` classifies a path by suffix and applies one rule to the file set every mode produces, after selection and before exclusion lists and sharding: all macOS-only runs them (nothing-to-run off macOS), mixed drops them and prints one line, none is unchanged. On win32, where `node --test` is handed root globs, the globs themselves leave them out (`{root}/**/!(*.macos).test.js`), so acceptance criterion 4 holds there too. `--macos` is a selection like `--full`. A conformance test keeps a macOS-only test from being written anywhere else.

**Tech Stack:** Node 20+ (`node --test`), `tools/run-tests.js`, `.claude-tweaks/verify-scope.json`, GitHub Actions.

**Spec:** record #6643 (spec body at `/var/folders/3_/yhpy3n5s7lqbrwkb0t0k57pw0000gn/T/ct-session-41b40492-a1a2-420a-8af6-831aa67c48d6/specify-plan-body-6643.md`); design `docs/superpowers/specs/2026-12-04-issue-6606/storyboard.md`, scene 4 and scene 10 step 1.

**Execution:** per-task (no batching).

## Global Constraints

- Printed lines, exactly, on stderr like the runner's other `run-tests.js:` lines: `run-tests.js: the macos suite runs only on macOS — nothing to run` and `` run-tests.js: left out {n} macOS-only file{s} — `npm run test:macos` runs the macos suite `` (`file` for 1, `files` otherwise; no trailing space).
- `--macos` is refused together with `--full`, `--shard` and `--record-durations`, with a one-line usage error (exit 1).
- The scope file's `macos` suite gets command `node tools/run-tests.js --macos`, a retry entry, membership in `subsetLaneSuites`, and no `ci` entry.
- No platform exception to the leave-out rule (spec `## Planning Decisions`): on win32 a `--full` or default-roots run leaves `*.macos.test.js` files out through the root globs and prints the left-out line, as everywhere else. The proof is the Windows CI run (`windows-regression.yml`), not a local run; the local proof is the pure `buildTestArgs` test and the glob probe in Task 1.
- Moved tests keep their skip condition. A test is macOS-only only in these forms: a `skip` option whose condition is the platform not being `darwin` (inline or through a constant such as `DARWIN`); a `t.skip(...)` call or an early `return` at the top of the test body under that condition; a `describe`-level `skip` under that condition (the whole block moves). A test that branches on the platform and still asserts on every platform stays.
- No test is lost or run twice: `--full` plus `--macos` on macOS equals the old `--full`.
- Keep diffs to `tools/run-tests.js` and `.claude-tweaks/verify-scope.json` to the lines needed (#6468, #6408, #4898, #5900 and #5753, #5189 edit them).
- Governing project skill `suite-slot-test-env` (applies to every new test that spawns `tools/run-tests.js`), quoted: "A helper that spawns `verify.js` and is given no env defaults the child to `{ ...process.env, CT_TEST_SUITE_SLOT_HELD: '1' }`, never bare `process.env`" and its description: "Use when writing or reviewing a test that spawns `plugin/bin/verify.js` or `tools/run-tests.js` as a child ... building the child env with `tests/helpers/suite-slot-env.js`". Spawn tests here use `slotEnv(dir, { CT_TEST_SUITE_SLOT_HELD: '1' })` (nested path, private lock dir), as `tests/run-tests-exclude.test.js` does. `windows-checkout-test-parity` applies to the platform handling: "Take `platform` and `env` as parameters, never stub `process.platform`". No other project skill names `tools/run-tests.js` behavior this plan changes.

## Review Focus

- A win32 whole-suite run (`npm test -- --full`, as `windows-regression.yml` runs it) hands `node --test` root globs: they must leave `*.macos.test.js` out (the exclusion glob form), the run must still start, and the left-out line must print. A win32 run whose only files are macOS-only must switch to an explicit list, never run an excluding glob that matches nothing. Task 1 (glob form, probe) and Task 2 (wiring); proof is the Windows CI run.
- A bare impact-selected run whose selection is only macOS-only files on Linux: expected nothing-to-run, exit 0 before any slot is taken (Task 2).
- `--macos` on darwin with zero `*.macos.test.js` files: expected a loud refusal, never `node --test` with no files (silent discovery, exit 0) (Task 2).
- A macOS-only test in a new file written with an unconventional spelling of the condition (`!==` against a constant, `t.skip` after an `await`): the refusing test names what it covers and what it does not (Task 3).
- A `describe`-level skip: the whole block, not one test, moves (Task 3 fixture, Task 4 sweep).

## Premises probed at plan time (corrected facts)

- `DARWIN` is at `tests/bin-lib/engine/worker.test.js:2179` (not 1648); nine tests use it (lines 2229, 2243, 2260, 2282, 2303, 2317, 2329, 2341, 2375). The probe-classifier test is at `:2205` (not 1674), is not gated on `DARWIN`, and stays. `classifyProbe` (`:2183`) is used by both that test and `probeSandbox` (`:2189`), so it must be shared.
- A sweep of all 172 lines mentioning `darwin` across the 40 files under `tests/` finds exactly two files with a skip conditioned on the platform not being `darwin`: `tests/lib.test.js:147` (inline `skip`) and `tests/bin-lib/engine/worker.test.js:2179` (constant). Every other hit passes `platform: 'darwin'` as data or iterates platforms.
- Neither `tests/loopback-suites.txt` nor `tests/sandbox-refused-suites.txt` names `tests/lib.test.js` or `tests/bin-lib/engine/worker.test.js`.
- Impact selection: `plugin/bin/lib/verify/impact.js` (`untracedTests`, selected line ~141) selects every test file at HEAD absent from the map, and `.claude-tweaks/verify-scope.json`'s `impact.tests` glob `tests/**/*.test.js` matches `*.macos.test.js`. A new macOS file is selected like any new test.
- The moved code is about 9.6 KB, so `worker.test.js` (125,729 B) stays over the 100 KB floor and keeps its `tools/test-durations.json` entry; the two new files are far under it and need none. `tools/test-durations.json` needs no edit (confirm with `durationsCoverageGaps`).
- The runner has no injectable platform for its `main` block: platform is read from `process.platform` at the `argOptions` and `subsetFallbackReason` call sites. The new pure helpers (`planMacosRule`, `planMacosRun`, `buildTestArgs`) take `platform` as a parameter and the `main` block passes `process.platform`; the `--macos` decision lives in `planMacosRun`, so acceptance criterion 2's `linux` read is tested through it on every host.
- Probed at plan time (scratch dir, Node v26.13.1 on darwin, not Node 22 and not win32): `node -e "require('node:fs').globSync('tests/**/!(*.macos).test.js')"` over a tree with `a.test.js`, `b.macos.test.js`, `sub/c.test.js`, `sub/d.macos.test.js` printed `[ 'tests/a.test.js', 'tests/sub/c.test.js' ]`. The extglob form works for `fs.globSync`; whether `node --test` on Node 22 and win32 expands it the same way is unproven until the Windows CI run.
- `tests/package-json-test-script.test.js:163,170` assert `buildTestArgs`' win32 glob output literally (`'tests/**/*.test.js'`); the exclusion glob widens that return value, so Task 1 re-points them.
- `.github/workflows/windows-regression.yml` runs `npm test -- --full` on `windows-latest`, which on win32 passes root globs.

## File Structure

- `tools/run-tests.js` — suffix classifier, `--macos`, the leave-out rule, bare-run line.
- `tests/run-tests-macos.test.js` — new: the runner's rule and `--macos`.
- `tests/run-tests-macos-suite.macos.test.js` — new (Task 4): the darwin-only `--macos` spawn test.
- `tests/package-json-test-script.test.js` — modify (Task 1): the win32 glob assertions.
- `tests/macos-only-tests-conformance.test.js` — new: the refusing test, holding the list of forms.
- `tests/helpers/macos-only-forms.js` — new: the one list of forms (matchers + the file name to move to) used by the sweep and the refusing test.
- `tests/helpers/sandbox-probe.js` — new: `classifyProbe` shared by `worker.test.js` and `worker.macos.test.js`.
- `tests/lib.macos.test.js`, `tests/bin-lib/engine/worker.macos.test.js` — new: moved tests.
- `tests/lib.test.js`, `tests/bin-lib/engine/worker.test.js` — moved tests removed.
- `.claude-tweaks/verify-scope.json`, `package.json`, `.github/workflows/macos-release-check.yml`, `docs/plugin-structure.md`, `tests/verify-scope-declaration.test.js`.

---

### Task 1: Runner helpers and `--macos` flag parsing

**Files:**
- Modify: `tools/run-tests.js` (new pure helpers beside the exclusion helper; the run-flag extraction function; the run-mode resolver; `buildTestArgs`' root-glob suffix; the exports)
- Modify: `tests/package-json-test-script.test.js` (lines 163 and 170 assert the win32 root-glob output; re-point to the exclusion glob form). Find other assertions with `git grep -n -F '/**/*.test.js' -- tests tools docs .github` (the verify-scope `impact.tests` hits and `blast-radius` hits are unrelated fixtures, classified no-change).
- Test: `tests/run-tests-macos.test.js` (create)
- Modify: `tests/run-tests-exclude.test.js` (its two `deepStrictEqual`s on the run-flag extraction shape; add `macos: false` to each expected object)
- Modify: `tests/run-tests-default-run.test.js` (same shape assertion, same addition; Task 2 extends this file too). Find any other asserting test with `git grep -n -F "extractRunFlags(" -- tests`, and prose citing the shape with `git grep -n -E "excludeFrom: \[|recordDurations: null" -- tests docs`.
- Waived `tests/run-tests-shard.test.js`: read only to confirm its `extractRunFlags` asserts stay green after the shape widens (the grep above lists any that need `macos: false`).

**Interfaces:**
- Produces (exported from `tools/run-tests.js`):
  - `MACOS_SUFFIX = '.macos.test.js'`, `isMacosOnly(file: string): boolean` (suffix match, after normalising `\` to `/`).
  - `NOTHING_TO_RUN_LINE` (the exact nothing-to-run string) and `leftOutLine(n: number): string`.
  - `planMacosRule({ files: string[], platform: string }): { action: 'unchanged' | 'run' | 'nothing' | 'leave-out', files: string[], left: number }` — no `globMode` and no win32 exception: no macOS-only file → `unchanged`; all macOS-only → `run` when `platform === 'darwin'` else `nothing`; mixed → `leave-out` with the non-macOS files and `left` the count. In root-glob mode `main` still calls it on the listed file set for the verdict and the count; the globs do the leaving out (below).
  - `planMacosRun({ platform: string, files: string[] }): { action: 'nothing' | 'run' | 'refuse', files: string[] }` — the whole `--macos` decision, called by `main` with `process.platform` and the `isMacosOnly`-filtered `listTestFiles(REPO_ROOT, DEFAULT_ROOTS)`: `platform !== 'darwin'` → `nothing` (files `[]`); on darwin zero files → `refuse`; otherwise `run` with the files.
  - `buildTestArgs` win32 root-glob branch emits `{root}/**/!(*.macos).test.js` instead of `{root}/**/*.test.js` (the `!(...)` extglob keeps every file whose name before `.test.js` does not end `.macos`); the explicit-list branch is unchanged. This is the mechanism that leaves the files out on win32 without an explicit list, so the command-line limit `excludingArgsTooLong` (tools/run-tests.js:201) guards for an excluding run is not touched.
  - `extractRunFlags` returns an extra boolean `macos` (`--macos`, no value).
  - `resolveRunMode` returns `'macos'` when `macos` is set; throws `--macos cannot be combined with --full` / `--shard` / `--record-durations` (one message per flag, first match in that order), and with `--files-from`, a file operand or a root (`--macos takes no other operands`).

- [ ] **Step 1: Write the failing tests** in `tests/run-tests-macos.test.js`, names starting with the clause id: `--macos is a run flag and resolveRunMode returns 'macos'`, `--macos with --full, --shard or --record-durations throws its own usage error`, `AC3.1: planMacosRule mixed drops the macOS-only files and counts them`, `AC4.1: planMacosRule on --full-shaped input (every file plus N macOS-only) leaves none in files`, `AC5.1: planMacosRule all macOS-only on darwin is 'run' with the same files`, `AC2.1: planMacosRule all macOS-only on linux and on win32 is 'nothing'`, `leftOutLine(1) says "1 macOS-only file" and leftOutLine(3) says "3 macOS-only files"` (assert both full strings from Global Constraints), and `AC4.1: buildTestArgs on win32 with root globs emits the macOS-excluding glob form and no bare *.test.js glob` (call it with `platform: 'win32'`, `nodeMajor: 22`, `roots: ['tests', 'tools/upstream-drift/tests']`; changing the suffix back to `*.test.js` turns it red; a second assertion: the explicit-list call with `roots: null` on win32 passes the list unchanged), `AC4.1: the win32 exclusion glob selects no *.macos.test.js file` (on a scratch tree with `a.test.js`, `b.macos.test.js`, `sub/c.test.js`, `sub/d.macos.test.js`, `fs.globSync` over the glob `buildTestArgs` produced returns exactly the two ordinary files; skip when `fs.globSync` is absent, Node < 22), `AC1.1: planMacosRun on darwin with files returns run and those files`, `AC2.1: planMacosRun with platform 'linux' returns nothing with no files, on every host` (and `'win32'` likewise), and `planMacosRun on darwin with zero files returns refuse` (deleting the zero-files branch turns it red: the fixture's platform is darwin, so the platform check does not decide it). Also `isMacosOnly('tests/a.macos.test.js')` true, `'tests/a.test.js'` false, `'tests\\a.macos.test.js'` true, `'tests/macos.test.js'` false.
- [ ] **Step 2: Run to verify failure.** Run: `node tools/run-tests.js tests/run-tests-macos.test.js` Expected: FAIL (`isMacosOnly` / `planMacosRule` not exported).
- [ ] **Step 3: Implement** the interfaces above in `tools/run-tests.js`; update the grep-found existing assertions in the same step.
- [ ] **Step 4: Run** `node tools/run-tests.js tests/run-tests-macos.test.js tests/run-tests-exclude.test.js tests/run-tests-default-run.test.js tests/run-tests-shard.test.js tests/package-json-test-script.test.js`. Expected: PASS.
- [ ] **Step 5: Glob probe, shape-only locally.** Run the plan-time probe again with the glob string `buildTestArgs` now emits (`node -e "console.log(require('node:fs').globSync('tests/**/!(*.macos).test.js'))"` in a scratch tree) and record the output in the build handoff. It runs Node 22+ on a Mac, not `node --test` on win32: state it as shape-only. The win32 behavior is proved by the Windows CI run (Task 2 Step 8); if that run shows `node --test` rejecting the pattern or still running a macOS file, stop and ask for a ruling, never add a win32 exception.
- [ ] **Step 6: Commit** (`Add the macOS-only rule helpers to the test runner — --macos flag parsing`).

### Task 2: Wire `--macos`, the leave-out rule and the bare-run line into `main`

**Review risk:** high

**Files:**
- Modify: `tools/run-tests.js` (`main` block; `selectChangedTests`; `planDefaultRun`; `applyDefaultSelection`; header comment lines that describe modes)
- Test: `tests/run-tests-macos.test.js` (extend)
- Test: `tests/run-tests-default-run.test.js` (extend for the bare-run line; its `applyDefaultSelection` call at line 123 and `tests/run-tests-exclude.test.js:120` pass no `platform`, so the new argument defaults and both stay green)
- Waived `plugin/bin/lib/verify/impact.js`: read only — its `untracedTests` rule (line ~141) is why a new `*.macos.test.js` file needs no map entry; Step 6 confirms with the real selector, not by editing.
- Waived `tools/test-impact.js`: read only — `trace` runs `--full`, which now leaves macOS files out, so the map has no entry for them and impact selects them as untraced; no edit.
- Waived `.github/workflows/windows-regression.yml`: read only — it runs `npm test -- --full` on win32 (root-glob mode); Step 8 names that run as the proof of acceptance criterion 4 there.

**Interfaces:**
- Consumes: Task 1's `planMacosRule`, `planMacosRun`, `isMacosOnly`, `NOTHING_TO_RUN_LINE`, `leftOutLine`, `buildTestArgs`' exclusion globs.
- Produces: `applyDefaultSelection({ select, log, exit, platform })` — the one producer of `platform` for the bare run's line; it merges `platform` into the `planDefaultRun` input (`planDefaultRun({ ...select(), platform })`), and `main` passes `process.platform` (`platform` defaults to `process.platform` only in `main`'s call, so the existing tests that omit it keep their behaviour). `planDefaultRun({ files, reason, base, total, otherSuites, platform })` gains `platform`.
- One owner adds `macos` to the not-run suite names: `selectChangedTests` filters `macos` out of `otherSuites` unconditionally (as it already filters `decl.impact.suite`), so a `"suites": "*"` rule never names it on its own; `planDefaultRun` appends `macos` to `also` exactly when `files` holds a macOS-only file that this run will not run (mixed, or any on a non-darwin `platform`). Neither side names it conditionally on the other, so it appears once.

Behavior in `main`, each tied to its code path:
- Mode `'macos'`: before any glob, slot or `listTestFiles` call, `planMacosRun({ platform: process.platform, files })` decides. `files` is the `isMacosOnly`-filtered `listTestFiles(REPO_ROOT, DEFAULT_ROOTS)`, read only when `process.platform === 'darwin'` (pass `files: []` otherwise, so nothing is read off macOS). `nothing` prints `NOTHING_TO_RUN_LINE` and exits 0 (this precedes the win32 glob branch in `buildTestArgs`); `refuse` exits 1 with a `found zero *.macos.test.js files` refusal (same reasoning as the existing zero-files guard); `run` continues with `roots = null` (explicit list, on every platform). The child's exit code leaves through the same exit path every other mode uses, so no `--macos`-specific exit code exists to prove separately.
- All other modes: right after the file set is built (the `if (roots !== null && files.length === 0)` guard region) and before `excludeRunFiles`, call `planMacosRule({ files, platform: process.platform })`, on every platform. `nothing` prints the line and exits 0 before the slot; `leave-out` prints `leftOutLine(left)` once and continues with the kept files; `run` continues with the files and sets `roots = null` (an explicit list, so a win32 run whose files are all macOS-only does not hand `node --test` an excluding glob that matches nothing); `unchanged` continues. On win32 with `roots !== null` the kept files are not what `node --test` receives: `buildTestArgs`' exclusion globs leave the macOS-only files out, which is why acceptance criterion 4 holds there with the line printed from the same `leave-out` verdict. No branch reads `process.platform === 'win32'` to skip the rule.
- The win32 command-line fallback (the `reason` branch that re-lists `DEFAULT_ROOTS` and re-runs `buildTestArgs` with globs): the full set it reaches may hold macOS-only files the first verdict never saw; re-run `planMacosRule` on the re-listed set and print `leftOutLine` there if the earlier verdict printed none, so the line is printed exactly once per run.
- Order: the macOS rule runs before `excludeRunFiles` and before the shard slice, and `nothing` exits before the slot is taken, exactly as the exclusion's empty result does.

- [ ] **Step 1: Write failing tests** in `tests/run-tests-macos.test.js` that spawn the real runner (copy the fixture-directory `before`/`after` and `slotEnv` pattern from `tests/run-tests-exclude.test.js`, which puts two tiny test files under a directory in the checkout outside the suite roots): `AC3.1: spawned: an ordinary file plus a macOS-only file runs only the ordinary file, prints the left-out line with "1 macOS-only file", and exits with the ordinary file's code` (use a failing ordinary fixture in a second case so the exit code is the ordinary file's); `AC5.1: spawned: a macOS-only file alone runs it on darwin and prints nothing-to-run with exit 0 elsewhere` (branch the assertion on `process.platform`; the fixture records that it ran); `AC4.1: --full run is covered by planMacosRule over listTestFiles(...)` — assert `listTestFiles(ROOT, DEFAULT_ROOTS)` filtered through `planMacosRule` (any platform) holds no `isMacosOnly` file and `left` equals the count of `isMacosOnly` files in it; `AC2.1: spawned: --macos on a non-darwin host prints the nothing-to-run line, starts no node --test child and exits 0` (a real-host assertion, run only where `process.platform !== 'darwin'`; assert stdout has no TAP header `TAP version`/`# tests`; the platform-independent `linux` proof is Task 1's `planMacosRun` test). `AC1.2` (the exit code) is reached through the explicit-operand path, not `--macos`: `AC1.2: spawned: a failing macOS-only fixture named as an operand exits non-zero on darwin` (fixture outside the suite roots, never a failing file under `tests/`; skipped off darwin, where the same call exits 0 with the nothing-to-run line). Recorded choice: `--macos` takes no operands and selects only from `DEFAULT_ROOTS`, so its exit code is the shared exit path's, proved by this operand case; no root injection is added to `--macos`. The `--macos` spawn that needs the real macOS files lives in Task 4, because those files do not exist yet.
- [ ] **Step 2: Extend `tests/run-tests-default-run.test.js`:** `planDefaultRun names macos in the not-run suites when the selection holds a macOS-only file beside others, or alone on a non-darwin platform, and does not when it holds none or when the platform is darwin and the file is alone` (one table; the no-macOS row has `otherSuites: []` and an ordinary-only file list; each row passes `platform`), `applyDefaultSelection passes platform to planDefaultRun` (call it with `platform: 'linux'` and a selection holding one macOS-only file alone; the logged line names `macos`; with `platform: 'darwin'` it does not), and `selectChangedTests drops macos from otherSuites unconditionally` using `fakeDeps` with `changedFiles` returning a `plugin/` path (rule `"suites": "*"` selects `macos` once Task 5 declares it; before Task 5 the test injects a declaration copy with `macos` added to `suites`, `checks.tests`, `retry`; the result's `otherSuites` holds no `macos` whether or not the selected files hold a macOS-only one). None of these is named `AC4.1`, which is the `--full` criterion.
- [ ] **Step 3: Run to verify failure.** Run: `node tools/run-tests.js tests/run-tests-macos.test.js tests/run-tests-default-run.test.js` Expected: FAIL.
- [ ] **Step 4: Implement** the main-block wiring and the `applyDefaultSelection` / `planDefaultRun` / `selectChangedTests` changes above, with a header-comment paragraph in the style of the existing mode paragraphs naming #6643.
- [ ] **Step 5: Run** the same command. Expected: PASS. Also run `node tools/run-tests.js tests/run-tests-exclude.test.js tests/run-tests-isolation.test.js tests/run-tests-shard.test.js tests/package-json-test-script.test.js`. Expected: PASS.
- [ ] **Step 6: Real-input probe, now (not at the end):** run `node tools/run-tests.js --macos` in the checkout (no `*.macos.test.js` file exists yet on a first pass, so on darwin it must exit 1 with the zero-files refusal and on Linux print the nothing-to-run line); record the output in the build handoff. After Task 4, re-run it and record the file count. Task 2 does not expect a green `--macos` before Task 4.
- [ ] **Step 7: Mutation checks.** Delete the `planMacosRule` call from the non-`--macos` path (or the `!(*.macos)` suffix in `buildTestArgs`) and see the matching test go red; move the rule after `excludeRunFiles` and see an order test go red (add one if none exists: a spawn with an exclusion list that names the ordinary file, so a rule run after it would see a different set). Record both in the handoff.
- [ ] **Step 8: win32 proof.** Acceptance criterion 4 on win32 cannot run locally. State in the handoff that it is proved by the PR's `windows-regression.yml` run: its log must show `left out {n} macOS-only files` and no `*.macos.test.js` file in the TAP output. Until that run exists the clause is unverified on win32; there is no exception to the rule for it.
- [ ] **Step 9: Commit** (`Run macOS-only test files as their own selection — leave them out of every other run`).

### Task 3: The refusing test and the shared list of forms

**Files:**
- Create: `tests/helpers/macos-only-forms.js`
- Create: `tests/macos-only-tests-conformance.test.js`
- Test: the same file (with inline fixtures)
- Read for the pattern: `tests/permission-sim-root-skip-conformance.test.js` and `.claude/skills/bin-source-scan-conformance/SKILL.md` (comment stripper, floor on matched sites, go-red self-tests). Waived `tests/permission-sim-root-skip-conformance.test.js`: read only, a model for a `tests/**` scan with a go-red control.

**Interfaces:**
- Produces: `tests/helpers/macos-only-forms.js` exports `FORMS` (an array of `{ name, test(source: string): number[] }`, each returning the 1-based line numbers where the form occurs) covering the five forms in Global Constraints, `macosName(file: string): string` (`tests/x.test.js` → `tests/x.macos.test.js`), and `scanSource(source): { form: string, line: number }[]`.
- The refusing test walks `tests/` (and `tools/upstream-drift/tests/`, the runner's roots) for every `*.test.js` not ending `.macos.test.js` (the helper dir `tests/helpers` is skipped; fixtures under `tests/fixtures` are skipped) and fails with `{file}:{line}: macOS-only test ({form}) — move it to {macosName(file)}`.

- [ ] **Step 1: Write the tests.** Tests named `AC7.1: {form}` (five, one per form) — one fixture string per form, each asserting `scanSource(fixture)` reports that form: an inline `{ skip: process.platform !== 'darwin' }`; a constant `const DARWIN = { skip: process.platform !== 'darwin' && 'x' }` used as `test('n', DARWIN, ...)`; `t.skip()` inside a body under `if (process.platform !== 'darwin')`; an early `if (process.platform !== 'darwin') return;` at the top of a body; a `describe('x', { skip: process.platform !== 'darwin' }, ...)`. `AC7.1: a test that only branches on the platform (an assertion on every platform with a darwin-conditional extra) reports nothing`. Go-red control (shared assertion function): factor `assertNoMacosOnly(source)` which throws when `scanSource` is non-empty; the real-tree test and the control both call it, and the control calls it on a fixture and expects a throw. The real-tree test also asserts a floor: the scan visited more than 1000 files. Guard discrimination: each form's fixture contains no other form, so deleting that one matcher turns exactly its test red.
- [ ] **Step 2: Run to verify failure.** Run: `node tools/run-tests.js tests/macos-only-tests-conformance.test.js` Expected: FAIL (helper missing). After the helper exists but before Task 4, the real-tree test must name `tests/lib.test.js` and `tests/bin-lib/engine/worker.test.js` (record that output: it is the pre-move baseline, and a direct check that the scan sees the real files).
- [ ] **Step 3: Implement** `tests/helpers/macos-only-forms.js` and the test. The matchers read the platform condition as the platform not being `darwin` (`!== 'darwin'`, `!= 'darwin'`, a negated `=== 'darwin'`); strip comments first, as `bin-source-scan-conformance` requires, using the shared stripper it names.
- [ ] **Step 4: Run** `node tools/run-tests.js tests/macos-only-tests-conformance.test.js`. Expected: fixtures PASS, real-tree test FAILS naming the two files until Task 4.
- [ ] **Step 5: Commit** together with Task 4 (the suite must be green at each commit; this task's commit lands after Task 4's moves). 

### Task 4: Move the macOS-only tests

**Files:**
- Create: `tests/lib.macos.test.js`
- Create: `tests/bin-lib/engine/worker.macos.test.js`
- Create: `tests/helpers/sandbox-probe.js`
- Modify: `tests/lib.test.js` (remove the test at line 147 and its leading comment, lines 144-146)
- Create: `tests/run-tests-macos-suite.macos.test.js` (the darwin-only `--macos` spawn test, which needs the files this task creates; it is a third `*.macos.test.js` file, so the Task 7 count is 3)
- Modify: `tests/bin-lib/engine/worker.test.js` (remove the nine `DARWIN` tests, `DARWIN`, `liveReady`, `probeSandbox`, `live`; keep the classifier test and import `classifyProbe` from the helper)
- Waived `tests/loopback-suites.txt`: read only — confirmed at plan time to name neither moved file; re-read it in Step 4 and, if it now names one, add the new file name beside it.
- Waived `tests/sandbox-refused-suites.txt`: read only — confirmed at plan time to name neither moved file; re-read it in Step 4 and, if it now names one, add the new file name beside it.
- Waived `tests/run-tests-shard.test.js`: read only — its `durationsCoverageGaps` check over `tools/test-durations.json`; the moved code is 9.6 KB so `worker.test.js` stays over 100 KB (125,729 B before) and keeps its entry, and the new files are under it.
- Waived `tools/test-durations.json`: read only for the same reason; edit it only if `durationsCoverageGaps` reports a gap.

**Interfaces:**
- Produces: `tests/helpers/sandbox-probe.js` exports `classifyProbe({ status, stderr, error })` unchanged (the function at `worker.test.js:2183`); `worker.macos.test.js` defines `probeSandbox`, `liveReady`, `live` and `tempDir` locally (`tempDir` and its `dirs` cleanup are the small copy `live` needs; they are not shared with `worker.test.js`, which keeps its own).

- [ ] **Step 1: Real-input probe first.** Record the pre-move census with exact numbers: `git grep -c -F "DARWIN" -- tests/bin-lib/engine/worker.test.js` (expect 10: the constant plus nine uses) and the pre-move test-name list of both files (`node --test --test-reporter=tap tests/lib.test.js tests/bin-lib/engine/worker.test.js` output filtered to `^ok|^not ok|# SKIP`, saved to `$PIPELINE_RUN_DIR/evidence/macos-premove-names.txt` via a Bash redirect). The 10 moved tests are `deps: has() applies the /usr/bin stub rule on darwin` plus the nine `DARWIN` tests.
- [ ] **Step 2: Move** the ten tests with their helpers and `{ skip }` options intact into the two new files; keep each file's header/`require` lines to what the moved code needs (`worker.macos.test.js` needs `node:test`, `assert`, `fs`, `os`, `path`, `runTestCommand`, `SANDBOX_EXEC`, `seatbeltProfile`/`installProfile`/`installEnv`/`testEnv` only if the moved tests use them — check with the unused-name read of each test).
- [ ] **Step 3: Run** `node tools/run-tests.js tests/lib.test.js tests/lib.macos.test.js tests/bin-lib/engine/worker.test.js tests/macos-only-tests-conformance.test.js`. Expected: with the two macOS files named beside ordinary ones the runner prints the left-out line and runs the ordinary files; PASS. Then run each moved file directly: `node tools/run-tests.js tests/lib.macos.test.js` and `node tools/run-tests.js tests/bin-lib/engine/worker.macos.test.js` (macOS: runs them; elsewhere: nothing-to-run).
- [ ] **Step 4: `--macos` spawn test.** Create `tests/run-tests-macos-suite.macos.test.js` (a macOS-only test, so by Task 3's own rule it lives in a `.macos` file and keeps `{ skip: process.platform !== 'darwin' }`): `AC1.1: spawned: --macos runs exactly the *.macos.test.js files` — spawn `--macos` with the slot env, parse the TAP file names it ran and compare with `listTestFiles(ROOT, DEFAULT_ROOTS)` filtered by `isMacosOnly` (equal sets, three files today: the two moved files and this one). It cannot be written earlier: before this task `--macos` exits 1 with the zero-files refusal. Run it: Expected PASS. Re-run Task 2 Step 6 and record the file count.
- [ ] **Step 5: AC6 evidence.** On macOS: run `npm test -- --full` and `npm run test:macos` and key every result on file plus test name (TAP lines with the enclosing file, nesting kept: join as `{file}<TAB>{test path}`), so identical names in different files and nested subtests do not collide. Compare with Step 1's pre-move list (same keying, only the two source files' entries: `tests/lib.test.js` and `tests/bin-lib/engine/worker.test.js`): (a) each of the ten moved names appears exactly once across the two post-move runs, in the `--macos` output under its new file (`tests/lib.macos.test.js` or `tests/bin-lib/engine/worker.macos.test.js`), and in neither original file under `--full`; (b) every other key of the two original files' pre-move list is still present once in `--full`; (c) the counts add up: pre-move count equals the `--full` count for those two files plus the `--macos` count for the two moved files' keys (this new file's own test is not in the pre-move list and is left out of the sum). No `sort | uniq -d` over every test name in the repo. Write the full output to `$PIPELINE_RUN_DIR/evidence/macos-ac6.txt` (created with `mkdir -p`) and log one `AC evidence` entry with `bin/log-decision.js` per `_shared/auto-decision-log.md` carrying `AC6.1`, the commands, the counts. Off macOS, say so explicitly in the handoff: the macOS half is unverified there.
- [ ] **Step 6: Run** `node tools/run-tests.js tests/run-tests-shard.test.js tests/macos-only-tests-conformance.test.js tests/run-tests-macos.test.js`. Expected: PASS (coverage gaps empty, real-tree scan clean).
- [ ] **Step 7: Commit** (`Move the macOS-only tests into *.macos.test.js — refuse new ones elsewhere`), including Task 3's files.

### Task 5: The `macos` suite in the scope file, the script and the docs

**Files:**
- Modify: `.claude-tweaks/verify-scope.json`
- Modify: `package.json`
- Modify: `tests/verify-scope-declaration.test.js` (line ~54 asserts `r.decl.suites` deep-equals `['tests', 'journeys']` and pins the `journeys` retry)
- Modify: `docs/plugin-structure.md`
- Test: `tests/verify-scope-declaration.test.js`
- Waived `plugin/bin/lib/verify/declaration.js`: read only — its `subsetLaneSuites` validation (lines 213-235) must accept `macos` (declared, not the impact suite); and the `tests/bin-lib/verify/declaration.test.js`, `tests/bin-lib/verify/ci-cli.test.js`, `tests/bin-lib/verify/impact-cli.test.js` hits for `subsetLaneSuites` use fixtures, confirm by reading; they are not edited.
- Waived `tests/pipelines-push-first-local-runs-conformance.test.js`: read only — it reads the scope file's commands; Step 3's run proves it still passes.
- Waived `tests/package-json-test-script.test.js`: read only — pins the `test` script; the new `test:macos` entry must not disturb it (Step 3 runs it).

- [ ] **Step 1: Write the failing test.** In `tests/verify-scope-declaration.test.js`: update the suites assertion to `['tests', 'journeys', 'macos']`; add `AC8.1: the macos suite is declared with its own command, a retry template with {file}, subsetLaneSuites membership and no ci entry` (assert `decl.checks.tests.macos === 'node tools/run-tests.js --macos'`, `decl.retry.macos.includes('{file}')`, `decl.subsetLaneSuites` includes `'macos'`, `decl.ci.macos === undefined`, and `decl.ci.tests` still present) and `package.json test:macos is node tools/run-tests.js --macos`.
- [ ] **Step 2: Run to verify failure.** Run: `node tools/run-tests.js tests/verify-scope-declaration.test.js` Expected: FAIL.
- [ ] **Step 3: Implement.** Scope file: `checks.tests.macos`, `"retry".macos` = `node --test {file}`, `subsetLaneSuites: ["journeys", "macos"]`. `package.json`: `"test:macos": "node tools/run-tests.js --macos"`. Docs: in `docs/plugin-structure.md`'s `run-tests.js` entry (the long line starting `run-tests.js (the npm test/test:perf runner`) add `--macos`, the leave-out rule (mixed runs leave `*.macos.test.js` files out and print one line, on win32 too, where the root globs use the `!(*.macos)` form), and `npm run test:macos`; and add `npm run test:macos` to the command list next to `npm run test:perf`.
- [ ] **Step 4: Run** `node tools/run-tests.js tests/verify-scope-declaration.test.js tests/pipelines-push-first-local-runs-conformance.test.js tests/package-json-test-script.test.js tests/bin-lib/verify/declaration.test.js`. Expected: PASS.
- [ ] **Step 5: AC8 probe (real input).** Run `node plugin/bin/verify.js --scope .claude-tweaks/verify-scope.json --integration-branch main` with a change that selects every suite (for example a touched `tools/run-tests.js`, which the scope file maps to every suite), in a scratch copy, not the checkout. Read its `report.json`: `macos` must appear as a check beside `tests` and `journeys` with its own verdict; off macOS its log must hold the nothing-to-run line and no test output, and the verdict must be pass. If verify reads a zero-count pass as a problem (`countsUnparsed`, `ran no tests`), record the finding and stop for a ruling instead of adding a special case. Save the output to `$PIPELINE_RUN_DIR/evidence/macos-ac8.txt` and log one `AC evidence` entry covering `AC8.1`, `AC8.2` and `AC8.3`.
- [ ] **Step 6: Commit** (`Declare the macos suite — script, scope entry and docs`).

### Task 6: macOS release check runs the suite too

**Files:**
- Modify: `.github/workflows/macos-release-check.yml` (the `suite` job, after the `Run the whole suite` step at ~line 156-159)
- Test: none new; the workflow is proved by its own pull-request run (AC9). Waived `tests/` workflow-pinning tests: read only — `git grep -n -F "macos-release-check" -- tests` lists any that pin the file; re-point those it lists.

- [ ] **Step 1: Find pins.** Run `git grep -n -F "macos-release-check" -- tests tools docs .claude`; list every hit in the build handoff.
- [ ] **Step 2: Edit** the job: add a step `Run the macos suite` after the whole-suite step, `if: ${{ !cancelled() }}`, `shell: bash`, running `npm run test:macos --silent | tee "$RUNNER_TEMP/macos.log"`; extend the upload step's `path` to include `macos.log` (or a second `upload-artifact` named `macos-log-node-${{ matrix.node }}`). Do not add `continue-on-error`: a failed step makes the job red, and `!cancelled()` keeps the second step running after a failed first one, so either failure fails the job and both logs exist. Update the file's header comment where it says "the whole suite" so it names both.
- [ ] **Step 3: Verify** `node -e "require('node:fs').readFileSync('.github/workflows/macos-release-check.yml','utf8')"` parses as text and, if `actionlint` exists locally, run it; otherwise state it was unavailable. Run the pins found in Step 1.
- [ ] **Step 4: AC9** is proved on the pull request: the workflow's own pull_request run must pass and its log show both the whole suite and the `macos` suite. Record the run URL in the PR; this cannot be proved locally (stated as unverified until CI runs).
- [ ] **Step 5: Commit** (`Run the macos suite in the macOS release check`).

### Task 7: Whole-suite verification

**Files:** none modified (read-only: all of the above).

- [ ] **Step 1:** Run `npm test -- --full > "$RUN/full.log" 2>&1` (redirect to a file), then `grep -c "macOS-only file" "$RUN/full.log"` Expected: the left-out line printed once with the exact count of `*.macos.test.js` files (3). Run `npm run test:macos`. Expected on macOS: all three files run and pass; elsewhere the nothing-to-run line.
- [ ] **Step 2: Sweep for stale prose and counts** (Retirement-sweep and Behavior-change prose forms, one `-e` per phrasing): `git grep -n -i -e "whole suite" -e "--full" -e "npm test" -e "run-tests.js" -- docs/plugin-structure.md docs/getting-started.md plugin/skills/test .claude/skills README.md` and `git grep -n -i -e "macOS only" -e "skip.*darwin" -e "Seatbelt sandbox is macOS" -- docs plugin tests tools`; classify each hit as no-change or edit in the handoff. In particular check `docs/getting-started.md` and `plugin/skills/test/suite-slots.md` (both name `subsetLaneSuites`) for a suites list that now should include `macos`; edit only if they enumerate declared suites.
- [ ] **Step 3:** Confirm the impact selector picks a new macOS file as untraced: in a scratch clone add an empty `tests/zz-probe.macos.test.js` file, run `node tools/run-tests.js` (bare) and read the selection line: the file is counted, left out with the left-out line, and `macos` is named in the not-run suites. Delete the scratch clone.
- [ ] **Step 4:** Confirm `git status` shows only files this plan names; nothing else was written.
- [ ] **Step 5:** State in the handoff that acceptance criterion 4 on win32 is proved only by the PR's `windows-regression.yml` run (log shows the left-out line, no `*.macos.test.js` in the TAP output); it is unverified until that run exists.

## Acceptance coverage map

| Clause | Test step |
|---|---|
| AC1.1 (`--macos` runs exactly the macOS files) | Task 1 (`planMacosRun`), Task 4 Step 4 (darwin spawn test) |
| AC1.2 (exit code, through the explicit-operand path; recorded choice) | Task 2 Step 1 (darwin hosts) |
| AC2.1 (non-darwin: no child, line, exit 0; `linux` read through `planMacosRun` on every host) | Task 1 Step 1, Task 2 Step 1 |
| AC3.1 (mixed leaves out, ordinary exit code) | Task 1, Task 2 |
| AC4.1 (`--full` passes none, line count; win32 through the exclusion globs) | Task 1 (`buildTestArgs`, glob test), Task 2 Step 1, Windows CI run (Task 2 Step 8) |
| AC5.1 (macOS-only alone runs) | Task 1, Task 2 |
| AC6.1 (no test lost or doubled) | Task 4 Steps 1 and 4 (evidence entry) |
| AC7.1 (refusing test per form, and the branch-only fixture) | Task 3 |
| AC8.1, AC8.2, AC8.3 (verify lists `macos`; off macOS passes with the line; stated verdict) | Task 5 Steps 1 and 5 |
| AC9.1 (PR run of the workflow) | Task 6 Step 4 (CI only, unverified locally) |
