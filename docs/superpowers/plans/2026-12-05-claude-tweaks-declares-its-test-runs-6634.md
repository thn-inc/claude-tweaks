# claude-tweaks declares its test runs Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn the plugin's test-run path on for this repository: declare `testRuns`, allow `ct-test-run`, let a routed bare run pick files by impact, and make the repository hook stand down where the session's plugin build handles the call.

**Architecture:** Data edits to two committed JSON files, one pure-function change in `tools/run-tests.js`, and a stand-down plus acted-note plus `--acted` mode inside `tools/direct-test-run-guard.js`. The hook loads the decision module from the plugin folder named in the session's route file, never from this checkout.

**Tech Stack:** Node 18+, `node --test`, plain CommonJS.

**Spec:** record #6634 body (`specify-plan-body-6634.md`); design `docs/superpowers/specs/2026-12-05-local-machine-cost-in-every-repository/design.md`, sections "The three declarations" and "claude-tweaks' own hook".

## Global Constraints

- Nothing under `plugin/` changes. The hook entry text in `.claude/settings.json` stays byte for byte as is (the `HOOK_COMMAND_TEXT` pin, `tests/direct-test-run-guard.test.js` AC11.1).
- `main()` in the guard never calls `process.exit`; the note append is synchronous (`fs.appendFileSync`) and runs before the deny is written. Exit status stays 0 on every hook path.
- `git`/`gh` writes: none by the executor except the normal task commits. Note-file tests use a temp directory, never this repository's git common dir.
- Governing project skill `verify-scope-rule-kind` (quoted): "**The committed declaration stays readable by the previous release.** The installed plugin build reads this repo's committed `.claude-tweaks/verify-scope.json` with older code." and "Prove it by running the previous reader over the file: `git show {base}:plugin/bin/lib/verify/declaration.js`. Since #4135 `tests/verify-scope-declaration.test.js` runs that check itself". The committed-file check is therefore that existing suite; `declaration.js` line ~157 states a reader that predates a key ignores unknown top-level keys, so `testRuns` needs no old-reader shim. Skills `pre-tool-use-gate-exemptions`, `hooks-js-verb-registration` and `shell-scanner-bash-differential` govern the plugin hook and the shared shell scanner; none applies, because this plan edits the repository-local guard's `main()` and does not touch `plugin/bin/lib/hooks/`, `hooks.js` verbs or the scanner.

## Premise probes (checkout aeab601c)

No Gotchas bullet carries the "ASSUMPTION — verify at build:" prefix, so there are none to fold. Facts verified while planning:

- `CT_TEST_WORKERS` appears only in `plugin/bin/lib/verify/slot.js` (lines 60, 90, 92); `tools/run-tests.js` reads `CT_TEST_CONCURRENCY` (`resolveConcurrency`, line 224). The slot sets `CT_TEST_WORKERS` for its child; the runner ignores it. So `workerEnv: ["CT_TEST_CONCURRENCY"]` stands, and slot accounting and the runner do not agree on a variable name (flagged in Review Focus, not changed: `plugin/` is out of scope).
- `plugin/bin/lib/hooks/test-route.js` and `plugin/bin/lib/test-runs/path.js` do not exist in this checkout: #6629 and #6630 have not landed. Task 4's real-module test (AC9) is gated on them.
- `plugin/bin/lib/session-tmp.js` exports `envTmpdir(env, platform)`; `resolveSessionId` and `sessionTmpPath` exist alongside.
- `.claude-tweaks/verify-scope.json` top-level keys today: `checks, retry, flaky, ci, localRuns, subsetLaneSuites, impact, rules`.

## Decisions settled at planning (the red-team items)

- **`build` field:** `plugin.json` `version` read from `<pluginRoot>/.claude-plugin/plugin.json` (`pluginRoot` from the session file); `"unknown"` when unreadable.
- **What "acts" means:** the guard returned a `deny` verdict while the session file named a loadable decision module whose answer was `leave`. A deny on an older build (no file, or no module) is intentionally not logged: it is today's behaviour and says nothing about the plugin hook. A note write failure never changes the deny (try/catch, deny still prints).
- **Note location:** `path.join(git common dir, 'claude-tweaks-test-costs', 'repo-hook-acted.jsonl')`, the guard may not require `child_process` (AC10.4 pins that), so the git common dir is resolved by reading `.git`: climb from the payload `cwd` to the first `.git`; a `.git` directory is the common dir, a `.git` file holding `gitdir: X` points at `X`, whose `commondir` file (relative path) names the common dir. Create the folder with `fs.mkdirSync(..., { recursive: true })`.
- **`--acted`:** `--days` missing means 14; `--days` not a positive integer, a missing value, or any other unknown argument exits 2 with a stderr line; an unreadable (not missing) note file exits 2; a missing or empty file exits 0 silently; a malformed line, or one without a parseable `at`, is skipped. Exit 0 therefore only ever means a verified empty result. `--acted` is read only when `require.main === module` and runs before the stdin hook path, outside the swallowing `uncaughtException` handler's reach (the branch sets `process.exitCode` itself and wraps its own body in try/catch that maps a fault to exit 2).
- **Does the module's presence imply a live plugin hook?** No. The stand-down trusts the session file the plugin's SessionStart-side code writes for the same session id, which exists only when the plugin's hook is registered in that session; this is accepted as the contract owned by #6630 and is stated in `docs/hooks.md`. Stand-downs are not logged here (the spec scopes the note to acts); the deletion condition is "no lines in 14 days across sessions that had the module", and the doc says silence is meaningful only alongside the plugin's own cost log showing routed runs.
- **`resolveRunMode` precedence:** `CI` non-empty still returns `'whole'` (that branch is above); `CT_TEST_RUN_ENTRY === 'test-run'` overrides only the held-slot branch and only for a bare run (no `--files-from`, no rest, no `--full`, no shard, no recording).

## Review Focus

- A `session_id` containing path separators or `..` must not escape the temp folder when building the route file name: treat it as no file.
- A route file whose `pluginRoot` is relative, missing or not a string: guard works as today.
- A session file with `routing: "off"` or no `routing` key: the guard does not stand down (AC3.4).
- A decision module whose `decide` returns a non-object or an unknown `action`: treated as `leave`.
- `CT_TEST_RUN_ENTRY=test-run` set by something other than `ct-test-run` in a held slot narrows the whole-suite guarantee; only `ct-test-run` sets it, documented at the site and pinned against `path.js` once #6629 lands.
- Slot accounting (`CT_TEST_WORKERS`) and the runner (`CT_TEST_CONCURRENCY`) disagree on the worker-count variable; this plan only pins what `resolveConcurrency` reads.

---

### Task 1: Declaration and permission rule

**Files:**
- Modify: `.claude-tweaks/verify-scope.json`
- Modify: `.claude/settings.json`
- Test: `tests/verify-scope-declaration.test.js` (existing; add one assertion), `tests/direct-test-run-guard.test.js` (existing pin must still pass)
Waived plugin/bin/lib/verify/slot.js: read-only evidence for the Premise probes section (it sets `CT_TEST_WORKERS`, the runner reads `CT_TEST_CONCURRENCY`); Step 3's `workerEnv` value follows from that read and no edit to `plugin/` is allowed.

**Interfaces:**
- Produces: `testRuns` declaration object exactly as in the spec's first deliverable; `Bash(ct-test-run:*)` as the second entry of `permissions.allow`.

- [ ] **Step 1: Write the failing test** in `tests/verify-scope-declaration.test.js`: `test('AC1.1: the committed declaration carries testRuns with CT_TEST_CONCURRENCY as its workerEnv and still parses ok:true', ...)` reading the committed file through the suite's existing parse helper and asserting `ok === true`, `commands.length === 5`, `workerEnv` deep-equals `['CT_TEST_CONCURRENCY']`. Add to `tests/direct-test-run-guard.test.js` a `test('AC8.1: settings.json allows Bash(ct-test-run:*) and keeps the hook entry', ...)` asserting `permissions.allow` includes `Bash(ct-test-run:*)` (the existing AC11.1 keeps pinning the entry text).
- [ ] **Step 2:** Run `node --test tests/verify-scope-declaration.test.js tests/direct-test-run-guard.test.js`. Expected: the two new tests FAIL.
- [ ] **Step 3:** Add the `testRuns` key after `rules` in the declaration (copy the spec's JSON verbatim) and the allow rule after `Read(node_modules/**)`. Do not touch the `hooks` block.
- [ ] **Step 4:** Re-run the same command. Expected: PASS, including AC1 (previous-release reader check, which skips with a stated reason only in a tag-less clone; record the skip reason if it skips) and AC11.1.
- [ ] **Step 5: Commit** `Declare claude-tweaks' test runs — testRuns key and ct-test-run permission (#6634)`.

Covers AC1.1, AC1.2 (the previous-reader run is the existing suite), AC8.1.

### Task 2: `resolveRunMode` honours `CT_TEST_RUN_ENTRY=test-run`

**Review risk:** high

**Files:**
- Modify: `tools/run-tests.js:604-616` (`resolveRunMode` and its comment)
- Test: `tests/run-tests-default-run.test.js` (the `resolveRunMode` table, line ~54)

**Interfaces:**
- Produces: unchanged signature `resolveRunMode({ rest, shard, recordDurations, full, env }) -> 'listed'|'whole'|'select'`.

- [ ] **Step 1: Write the failing test** `AC2.1: resolveRunMode with a held slot` adding rows: `{ CT_TEST_SUITE_SLOT_HELD:'1', CT_TEST_RUN_ENTRY:'test-run' }` -> `'select'`; `{ ..., CT_TEST_RUN_ENTRY:'verify' }` -> `'whole'`; `{ CT_TEST_SUITE_SLOT_HELD:'1' }` -> `'whole'`; plus the precedence rows `{ CI:'true', CT_TEST_SUITE_SLOT_HELD:'1', CT_TEST_RUN_ENTRY:'test-run' }` -> `'whole'` and `rest:['perf']` with the entry set -> `'whole'`. Name each row's AC id (`AC2.1`, `AC2.2`, `AC2.3` for the three spec rows).
- [ ] **Step 2:** `node --test tests/run-tests-default-run.test.js`. Expected: FAIL on the first row (returns `'whole'`).
- [ ] **Step 3:** In `resolveRunMode`, change the held-slot line to `if (env.CT_TEST_SUITE_SLOT_HELD === '1' && env.CT_TEST_RUN_ENTRY !== 'test-run') return 'whole';`. Extend the comment: only `ct-test-run` sets `CT_TEST_RUN_ENTRY=test-run` (`plugin/bin/lib/test-runs/path.js`); the removal condition is the same as the declaration's.
- [ ] **Step 4:** Re-run. Expected: PASS. Mutation check: revert the one-line change and see red.
- [ ] **Step 5: Commit** `Select by impact for a routed bare run — resolveRunMode reads CT_TEST_RUN_ENTRY (#6634)`.

The conformance test pinning the literal `test-run` against `path.js` is added in Task 4's gated step, since the file does not exist yet.

### Task 3: Repository hook stand-down, acted note, `--acted`

**Review risk:** high

**Files:**
- Modify: `tools/direct-test-run-guard.js` (`main()` at line 1217, new helpers above it, exports)
- Test: `tests/direct-test-run-guard.test.js`
Waived plugin/bin/lib/session-tmp.js: read-only by Step 3, which mirrors `envTmpdir`'s temp-folder rule inside the guard because the guard cannot load it before it knows the plugin folder.

**Interfaces:**
- Produces, exported for tests: `routeFilePath(sessionId, env) -> string|null` (null for a non-string id or one containing `/`, `\` or `..`); `standDown(payload, deps) -> { handled: boolean, build: string|null }` where `deps = { env, readFile, requireModule, readVersion }`. It stands down only when the session file parses and holds `routing === "on"`; any other value, a missing key, or `"off"` means `handled: false` and the guard works as today. When it calls the module's `decide(payload, decideDeps)`, `decideDeps` is an object whose cost-log writers and session-file writer are no-ops, so the guard never logs a run or rewrites the session file (the plugin's own hook does that for the same call); `commonDir(startDir, deps) -> string|null`; `appendActed({ at, build, command }, cwd, deps)`; `actedReport({ file, days, now }) -> { lines: string[], status: 0|1|2, error?: string }`.
- Consumes: `envTmpdir` semantics mirrored (not required) from `plugin/bin/lib/session-tmp.js`: on POSIX `TMPDIR || TMP || TEMP || '/tmp'`, trailing separator trimmed; win32 `TEMP || TMP || SystemRoot\temp`. Route file name `claude-tweaks-test-route-<session id>.json` directly under that folder.
- Contract with #6630: `require(<pluginRoot>/bin/lib/hooks/test-route.js).decide(payload, deps)` returns `{ action }` in `route|refuse|bypass|leave`.

- [ ] **Step 1: Write the failing tests** (each name carries its AC clause id):
  - `AC3.1: a route answer from the session's plugin folder ends the guard with no output, exit 0` — a real child-process run (the file's existing pattern) of a multi-file `node --test` payload with `TMPDIR` pointing at a temp dir holding `claude-tweaks-test-route-S1.json` `{ "pluginRoot": <fixture>, "routing": "on" }` whose `bin/lib/hooks/test-route.js` exports `decide() { return { action: 'route' } }`; assert empty stdout and status 0. Repeat for `refuse` and `bypass`.
  - `AC3.4: routing off -> today's deny` — same child-process setup as AC3.1, the session file holding `{ "pluginRoot": <fixture>, "routing": "off" }` and the fixture module answering `route`; assert today's deny on stdout and status 0. Also a file without a `routing` key (module answering `route`) -> today's deny. The AC3.1 files carry `"routing": "on"`. Deleting the `routing === "on"` check turns AC3.4 red.
  - `AC3.2: no session file -> today's deny`; `AC3.3: a file naming a folder without the module -> today's deny`.
  - `AC4.1: a leave answer is judged as today and a deny appends exactly one line` with keys `at`, `build` (from the fixture's `.claude-plugin/plugin.json`) and `command` cut at 200 characters (use a 300-character command; assert length 200); a git-less temp checkout fixture holding a `.git` directory gives the common dir. The same test then feeds the file the real `appendActed` wrote (not hand-written JSON) to `actedReport` and asserts one line comes back, so the writer and reader agree on the line shape.
  - `AC4.2: a failing note write does not change the deny` (note folder is a regular file).
  - `AC5.1: --acted --days 14 over one 3-day-old and one 20-day-old line prints the first only and exits 1`; `AC5.2: an empty or missing file prints nothing and exits 0`; `AC5.3: a malformed line is skipped; --days abc, --days with no value, an unknown flag, and an unreadable file exit 2`. These run the CLI as a child with an env var `CT_ACTED_FILE` override?  No: the file path comes from the same common-dir resolution run in the child's cwd, so tests run the child with `cwd` at a temp fixture `.git` directory.
  - `AC6.1: a decision module that throws, and a session file that is not JSON, leave the guard working as today with exit 0`.
  - `AC4.3: the guard still requires no child_process` is the existing AC10.4 (must stay green).
- [ ] **Step 2:** `node --test tests/direct-test-run-guard.test.js`. Expected: the new tests FAIL.
- [ ] **Step 3: Implement** the helpers and wire `main()`: parse the payload; `standDown` (all inside try; any fault -> `handled:false`); on `handled` return with no output; else `judge`; on `deny`, when `standDown` loaded a module (build non-null), call `appendActed` inside its own try/catch, then print the deny. `--acted` is handled at the top of the file's entry block (`if (require.main === module) { if (process.argv.includes('--acted')) runActed(); else main(); }`) with `runActed` setting `process.exitCode` and writing with `process.stdout.write`, never `process.exit`. Keep `require.main === module` guards so the exports stay importable.
- [ ] **Step 4:** Re-run the file. Expected: PASS, with AC11.1 and AC10.4 still green. Then revert the stand-down wiring and see AC3.1 red.
- [ ] **Step 5: Commit** `Stand the repository hook down where the plugin handles the call (#6634)`.

Proof(auth): the stand-down is the only code that skips a deny, so AC3.2, AC3.3 and AC6.1 run the real guard as a child with no file, a module-less folder, a non-JSON file and a throwing module, and each must print today's deny or nothing with exit 0; a `session_id` of `../x` in the Review Focus case must resolve to no file.

### Task 4: Real-module pin, documentation, hand check

**Files:**
- Modify: `docs/hooks.md` (paragraph at line 63)
- Test: `tests/direct-test-run-guard.test.js`
Waived plugin/bin/lib/test-runs/path.js: read-only by Step 1's AC2.4 test, which pins the `test-run` literal once #6629 lands.
Waived .claude-tweaks/policy.yml: not read or edited by any step; named only because it is a merge-sensitive path, which Step 4 notes when the PR takes the guarded merge path.

- [ ] **Step 1: Write the test** `AC9.1: this checkout's test-route.js answers route for a declared command through the stand-down` — session file `{ "pluginRoot": "<ROOT>/plugin", "routing": "on" }`, payload typing a declared command that today's guard denies (a multi-file `node --test tests/policy.test.js tests/hooks.test.js`, declared through the declaration's `via`; first confirm it with a control run of the same payload and no session file, expecting the deny on stdout, so empty stdout can only mean the stand-down handled it, never a module fault falling back to `judge`, and never a command the guard allows anyway). Assert empty stdout and status 0, and assert `standDown(payload, deps)` called directly through the export returns `{ handled: true }` (a renamed export or `action` value turns either red). Also in this test, against the real module: snapshot the cost log file and the session file bytes before the guard's call and assert both are unchanged after it (the guard's no-op `decideDeps` pin; no double logging). Add `AC2.4: path.js sets the literal test-run` reading `plugin/bin/lib/test-runs/path.js` and asserting it contains `CT_TEST_RUN_ENTRY` with `test-run`. Both start with a `t.skip` when the file is absent (#6629/#6630 not in this build) and print the skip reason; they must not silently pass.
- [ ] **Step 2:** Run once on a build holding both parts; expected PASS. On today's checkout expected: reported skips, which the executor states in the pull request instead of calling the check satisfied.
- [ ] **Step 3: Edit** the `docs/hooks.md` paragraph: stand-down rule (session file, plugin folder from the file, decision answers that end the guard), the acted note (path, line shape, 200-character cut, older-build denies not logged), `--acted --days N` exit codes 0/1/2, and the statement that the note, not silence in general, is the deletion proof. Record the `CT_TEST_CONCURRENCY` departure from `CT_TEST_WORKERS` as a Decisions line in the order's design doc (the one named in the Spec header). That folder lives on the design branch and is absent from checkout aeab601c (`test -f` it first): when it is present on the branch being built, add the line there in this commit; when absent, put the same line in the PR body under "Design decision to carry" so the design branch's owner can fold it in, and say so in the report instead of calling it done.
- [ ] **Step 4:** Run `node --test tests/direct-test-run-guard.test.js tests/run-tests-default-run.test.js tests/verify-scope-declaration.test.js` and the docs-conformance suites that read `docs/hooks.md`: `git grep -l -F 'hooks.md' -- tests`, then run each hit. Expected: PASS. Then `npm test` once through the PR's CI (full suite; docs and `.claude/**` are impact-sensitive paths here and take the guarded merge path).
- [ ] **Step 5:** AC7.1 by hand once, in a session on a build with both parts: `npm test tests/policy.test.js` runs as `ct-test-run -- npm test tests/policy.test.js` and the cost log gains one `run` line with `scope: "quick"`; record the output in the PR body. If the build is not available, say so in the PR body (unverified), do not mark it done.
- [ ] **Step 6: Commit** `Document the repository hook's stand-down and acted note (#6634)`.

## Plan-authoring check notes

- **Return-shape widening:** `resolveRunMode` keeps its return set; `git grep -n -F resolveRunMode -- tests tools` lists only `tests/run-tests-default-run.test.js` and `tools/run-tests.js`. The guard's `judge` return is unchanged; `main()` has no return value.
- **Sole-site and producer-side:** the claim that `main()` is the only hook entry is carried by `grep -n 'main()' tools/direct-test-run-guard.js` (lines 1217 and 1235 only).
- **Blocking-verification downgrade:** AC7 and AC9 verify a live contract that does not exist in this checkout; named above as skipped or unverified until #6629 and #6630 ship, never downgraded silently.
- **Verbatim-command run-once:** no command is dictated verbatim for the executor beyond test runs; `--acted` is verified by its own tests. The route-file-path rule is shape-only until the plugin's real file exists (Derived-value probe: shape-only).
- **Verify-then-maybe-change:** the Gotchas sentence on the previous release reading the declaration is carried by Task 1's Step 4 (existing suite, `Modify:` none unless red). The old-reader fixture check: if AC1.2's suite reports a skip, the tag to use is the newest reachable `v*` (`v6.186.0` per plugin.json).
- **Behavior-change prose sweep:** the old rule "a held slot always runs whole" is described in `tools/run-tests.js` comments (lines 42, 604-616, 1048) and `docs/`: `git grep -n -i -e 'held slot' -e 'CT_TEST_SUITE_SLOT_HELD' -- tools docs tests` hits are classified in Task 2 Step 3 (comments at 42 and 604 edited; 1048 is the nested-run branch, no change) and any `docs/` hit is edited in Task 4.
- **Behavioral claim:** "the plugin's hook handles the call when the module answers route/refuse/bypass" is the #6630 contract and is marked unverified here; no code in this checkout produces it.
- **Mirror/Moved-prose pins:** no `plugin/skills/**` prose is edited.

Every AC clause above is cited by id in a Task test name (AC1.1-1.2, AC2.1-2.4, AC3.1-3.4, AC4.1-4.3, AC5.1-5.3, AC6.1, AC8.1, AC9.1) and AC7.1 by Task 4 Step 5.
