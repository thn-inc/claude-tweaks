# Hook routing for typed test runs Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The plugin's Bash PreToolUse hook rewrites a typed declared test command to `ct-test-run -- <command>`, refuses the shapes it cannot route, logs every test call it leaves alone, and switches routing off for a session where the routed command cannot run.

**Architecture:** A pure decision module `plugin/bin/lib/hooks/test-route.js` (`decide(payload, deps)`) built on `git-command.js`'s segment walk; `pre-tool-use.js` requires it lazily inside a try and merges its answer with the existing deny gates and guard rewrite. A per-session file in the machine temp folder holds the routing switch and the declared first words the prefilter reads. A new `PermissionDenied` event module and a widened failure-hook gate turn routing off.

**Tech Stack:** Node 18+, `node --test`, the plugin hook dispatcher (`plugin/bin/hooks.js`).

**Spec:** `/var/folders/3_/yhpy3n5s7lqbrwkb0t0k57pw0000gn/T/ct-session-0f670f24-7029-4240-bc3f-f8818db362f3/specify-plan-body-6630.md` (record #6630); the order's design is `docs/superpowers/specs/2026-12-05-local-machine-cost-in-every-repository/design.md` under "The hook" (steps 1 to 3 and 5 to 8), with refusal texts in `storyboard.md` beside it. Both live in the design worktree, not in this checkout's commit.

## Global Constraints

- The rewrite is `{ hookEventName: 'PreToolUse', updatedInput: { ...toolInput, command } }` and never carries `permissionDecision`. Governing skill `pretooluse-updatedinput-normalizer`, verbatim: "`guardRewriteOutput` builds `{ hookEventName: 'PreToolUse', updatedInput: { ...toolInput, command } }` and nothing else. An `allow` beside it would skip the permission prompt for text the user never saw ... Spread `toolInput` so the call's other fields (`description`, `timeout`, `run_in_background`) survive."
- Verbatim, same skill: "Both `require('./guard-rewrite')` inside a `try`, so a load fault costs only the rewrite, never the module carrying every deny gate. `withGuardRewrite` returns the outcome untouched when it already holds a `hookSpecificOutput` (today only a deny does), so a deny always wins over a rewrite." Verbatim anti-pattern: "A new gate emitting a non-deny `hookSpecificOutput` (`ask`, `additionalContext`) | `withGuardRewrite` treats any existing `hookSpecificOutput` as a decision and skips the rewrite". So a routed call's rewrite must be emitted so that the guard rewrite is also applied (Task 4 composes them in one function), and a refusal is a deny.
- Verbatim, `hook-event-in-process-tests` rule 5: "Point `TMPDIR` (`TEMP` on Windows) and `HOME` in the passed env at directories in the test's fixture and assert where each file landed". Rule 2: a function only hook events reach "takes `env` with no default and throws `TypeError` without it: `ctxLib.assertEnvObject`". Tests call the event through `runHookCli` with `hookEnv`, never `spawnCli`; the new event module is added to `tests/hooks-event-env-conformance.test.js`'s lists and no module reads `process.env`, `process.cwd()` or `os.tmpdir()`.
- Verbatim, `pre-tool-use-gate-exemptions`: "A deny on a call that skill prose prescribes fails OPEN on every unprovable answer". Every unprovable answer here (no declaration, unreadable script, no session id, a thrown scan) leaves the call as typed and logs it. "Absolute-path-only guard. A relative path resolves against the hook process's own cwd ... never provable, so it must fall through unchanged". Containment goes through `shared-primitives.js`'s `isPathContained(candidate, root, { orEqual })`, never a retyped `startsWith`.
- Shell scanning reuses `forEachCommandSegment` / `forEachShellSegment` from `plugin/bin/lib/hooks/git-command.js`; no second scanner. Skill `shell-scanner-bash-differential`: "Real bash is the oracle, in both versions" (bash 3.2 and 5), and each rule earns a mutant that turns a test red.
- Source-scan suites walk `plugin/bin/` (`tests/path-guard-conformance.test.js`, `tests/windows-hide-spawn-conformance.test.js`): no bare `fs.existsSync` or `fs.realpathSync` in new code; use `plugin/bin/lib/path-guard` (`lstatType`, `canonicalRealpath`, `resolveWithin`). No regex over unbounded text with nested quantifiers (`regex-scan-linearity`); cap the script read at 262144 bytes.
- Contract names fixed by the spec: `decide(payload, deps)` returns `{ action: "route" | "refuse" | "bypass" | "leave", command?, reason?, spelling? }`; `sessionFilePath(sessionId, env)`; session file `claude-tweaks-test-route-<session id>.json` under `envTmpdir(env)`; cost-log `event` values `unrouted`, `refused`, `bypass`, each with `reason`, `spelling`, `worktree`; hook event `PermissionDenied` to module `permission-denied`; the rule string `Bash(ct-test-run:*)`; the bypass variable `CT_TEST_RUN_DIRECT=1`. Every file under `plugin/` is payload; `docs/`, `tests/`, `perf/` are not.

## Review Focus

- A declared command inside `bash -c "..."` that also contains a `cd` to a non-literal path (`cd "$D" && npm test`): left as typed, logged `unrouted` with reason `checkout-unresolved`, never routed against the wrong checkout (Task 2).
- A call with `ct-test-run` already in front (`ct-test-run -- npm test`, `CT_TEST_RUN_DIRECT=1` absent): must not be wrapped twice (Task 2).
- A declaration that changes mid-session (a command added to `testRuns`, or a declaration created in a checkout cached as "no declaration"): the prefilter's cached entry must not hide it (Tasks 1, 5).
- A `cwd` in a subfolder of the checkout and a checkout with no verify declaration: both reach the skip path for `ls -la` through one `checkoutKeyFor` used by writer and reader (Tasks 1, 2, 5).
- A cache-refresh write racing a `routing: 'off'` write: routing never goes back to `on` (Tasks 1, 6).
- `decide` on a denied command must not log a second `unrouted` line: its side effects all go through `deps` (Tasks 2, 6).
- A denial in auto mode of an unrelated command: routing stays on (Task 6).
- Garbage stdin, a payload with no `session_id`, no `cwd`, or a non-string `command`: exit 0, nothing routed, nothing thrown (Tasks 2, 4, 6).

---

## Premise results (probed against the checkout and this machine)

- The user's settings file is `settings.json` under `CLAUDE_CONFIG_DIR` when set: confirmed. This session runs with `CLAUDE_CONFIG_DIR` set and that folder holds a `settings.json`; the checkout's own readers (`plugin/bin/lib/installed-plugins.js`, `plugin/bin/lib/issues/typed-command.js`) resolve the config folder as `CLAUDE_CONFIG_DIR` else `~/.claude`. Task 1 uses exactly that resolution.
- The plugin `bin` folder is on the Bash tool's `PATH`: confirmed for a foreground shell and a background shell run by a subagent in this session (the installed 6.186.0 `bin` folder is on `PATH`). `ct-test-run` itself is not in this checkout (record #6629), so the spec's first release-one check, on the built plugin, is still owed (Task 8). Fallback when it fails: the failure hook (Task 6) turns routing off on `command not found`, and the build records the failing shell kind and stops claiming that shell.

## Settled at planning (from the spec's red-team notes)

- **Step numbering.** A later step 4 (refuse `ct-whole-suite` in `bypassPermissions` and `auto`, release two) is inserted between steps 3 and 5. It may only refuse a call, never route or log one; it runs after the checkout and scan are known. Non-literal `cd` cases (`cd "$VAR"`, `cd -`, `cd` with a glob, command substitution, `pushd` without a literal, a `cd` after a `|`) all give: checkout unresolved, call left as typed, logged `unrouted`, reason `checkout-unresolved`. A symlinked literal path is realpath'd by `canonicalRealpath`; a failing resolution is also `checkout-unresolved`.
- **Prefilter cache.** The session file also holds `declared: { "<checkout root>": DeclaredEntry }` with `DeclaredEntry = { mtimeMs: number | null, words: string[], declPath: string | null, looked: Array<{ dir: string, mtimeMs: number | null }> }`, fixed in Task 1's interface and used unchanged by every task. `words` is each declared `run`'s first word (`[]` for `testRuns: false`). A declared entry carries the declaration's `declPath` and `mtimeMs`. A "no declaration" entry carries `declPath: null`, `mtimeMs: null`, `words: []` and `looked`, the stat of each folder the declaration reader looked in (a missing folder is `mtimeMs: null`), so a declaration created later changes a folder's mtime and the entry reads stale. One function, `checkoutKeyFor(cwd, deps)` (Task 1), turns a `cwd` into the key: the canonical real path of the nearest ancestor (the `cwd` itself included) that holds a `.git` entry, directory or file, or `null` when there is none. The writer (`declaredWordsFor`'s callers: `decide` and session start) and the reader (the prefilter) both call it; nothing else computes a key. The full handler fills or refreshes an entry whenever it reads a declaration, including a "no declaration" one; session start fills the session checkout's. The prefilter takes the payload's `cwd`, maps it with `checkoutKeyFor`, and skips only when an entry exists and is fresh (`declPath` stat equals `mtimeMs`, or every `looked` folder's stat is unchanged) and no test word or cached word is in the command. A missing session file, a `null` key (a `cwd` outside any checkout is unprovable, so it takes the full path), a missing entry, a changed stat or any throw sends the call to the full handler. A command text containing a `cd` or `pushd` word also goes to the full handler (the moved-to checkout is unknown to the prefilter). The prefilter needs the environment to find the session file: `shouldRunFull(event, input, ctx)` takes `ctx = { env }`, `earlyGate` passes `deps.env`, and `plugin/bin/hooks.js` (the dispatcher, line 34) passes `{ env: process.env }`; with no `ctx` the cache step is not consulted, so the existing prefilter tests keep their meaning. A new case in the prefilter differential corpus covers each.
- **Session file writes.** `writeSession` re-reads the file at write time, merges only the fields it is given, and never writes `routing: 'on'` over `routing: 'off'`; a cache-refresh write passes only `declared`. A missing `routing` reads as `on` (`readSession` normalizes it, so no consumer repeats the rule). The first write for a session with no file sets `pluginRoot`, `build` and `routing: 'on'` together with `declared`, from `realDeps(ctx)`. The residual window (a refresh that read the old file between a hook's read and rename) cannot undo `off` for more than the next failure or denial, which sets it again; it is stated, not closed.
- **Both hooks on one call.** `tools/direct-test-run-guard.js` is taught to stand down by the order's part "claude-tweaks declares its test runs" (not this record). Until then both answers apply: the harness runs the repository hook's deny if it denies, otherwise this hook's rewrite. Removing that interim is a contract change, recorded in `docs/hooks.md`. Task 4 adds a case for a routed call that the repository hook also denies; nothing here probes the harness's merge of two `updatedInput` results, and `docs/hooks.md` says so.
- **Script rule.** A script is the program word when it holds a path separator (`./x.sh`, `/abs/x.sh`), or the first non-option operand of `bash`, `sh`, `zsh`, `dash`, `node`, `python`, `python3`, `ruby`, `perl`. It resolves against the segment's moved cwd, then `canonicalRealpath`; "outside the checkout" is `!isPathContained(real, checkoutRoot)`. A script text "starts a declared command" when a line, after leading whitespace and `NAME=value` words, begins with a declared `run` and is not preceded on that line by `ct-test-run`. `source`/`.` inside the script is not followed. A script that is a directory, over 262144 bytes, unreadable, or whose realpath fails is allowed. Repo-tooling directories under a checkout are never "outside the checkout", so the repository hook's `SKIPPED_SCRIPT_DIRS` exemption is moot here; the win32 rows (a `\` in the program word) are covered by taking `pathImpl` as a parameter.
- **Absent or unknown `permission_mode`.** Treated as `default`: route (the safe direction, since an unrouted call is the same command typed). Only the literal modes `auto` and `dontAsk` need the rule.
- **PermissionDenied handler.** Acts only when the denied call's command (from `tool_input.command`, or the original typed command if the payload carries both forms) contains the literal `ct-test-run -- `, or `decide` on it returns `route`. An unrelated denial leaves routing on. Off is permanent for the session. The line, on the hook's `systemMessage`: `claude-tweaks: test routing is off for this session (<reason>); declared test commands now run as typed and are logged.` Reasons: `ct-test-run not found` and `auto mode denied a routed call`. A missing session file is created with `routing: "off"`; a payload with no `session_id` does nothing.

## File Structure

- Create `plugin/bin/lib/hooks/test-route.js`: `decide`, `sessionFilePath`, `readSession`, `writeSession`, `setRoutingOff`, `MODES`, `holdsRoutingRule`, `declaredWordsFor`, `checkoutKeyFor`. Pure over injected deps; `decide` does every side effect (cost log, session-file write) through `deps`.
- Create `plugin/bin/lib/hooks/permission-denied.js`: `run(ctx)` for the new event.
- Modify `plugin/bin/lib/hooks/pre-tool-use.js` (`run` / `withGuardRewrite` area), `bash-prefilter.js`, `post-tool-use-failure.js`, `session-start.js`, `plugin/bin/hooks.js` (the new event, and the `{ env: process.env }` handed to `earlyGate`), `plugin/hooks/hooks.json`.
- Modify `docs/hooks.md`, `plugin/skills/test/verification.md`, `plugin/skills/build/SKILL.md`.
- Tests: create `tests/bin-lib/hooks/test-route.test.js`, `tests/bin-lib/hooks/permission-denied.test.js`; modify `tests/hooks-launcher.test.js`, `tests/hooks-bash-prefilter.test.js`, `tests/hooks-post-tool-use-failure.test.js`, `tests/hooks-event-env-conformance.test.js`, `tests/hooks-help-guard.test.js`, `perf/hooks-prefilter.test.js`.

Seams from other records, read at build (not in this checkout until they merge): `plugin/bin/lib/test-runs/declared.js` (#6626) and `plugin/bin/lib/test-cost/log.js` (#6627). `decide` reaches them only through `deps.readDeclaration(checkoutRoot)` and `deps.logCost(line)`; Task 2 step 1 reads both modules, writes the two adapters (`realDeps`) against their real exports, and records the export names in the task's commit. Expected adapter shapes, used by every test: `readDeclaration(root) -> { verify: boolean, testRuns: false | null | { runs: string[], ignore: string[] }, mtimeMs: number | null, declPath: string | null, looked: string[] } | null` (`null` = unreadable; `declPath`, the declaration file read, is `null` and `mtimeMs` is `null` when there is no verify declaration; `looked` lists each folder the reader consulted) and `logCost({ event, worktree, reason, spelling }) -> void`. `realDeps(ctx)` also supplies `pluginRoot`, `build` and `writeSession` (below).

---

### Task 1: Session file, cache entry shape, modes constant and the routing-rule reader

**Review risk:** high

**Files:**
- Create: `plugin/bin/lib/hooks/test-route.js`
- Test: `tests/bin-lib/hooks/test-route.test.js`

**Interfaces:**
- Produces:
  - `sessionFilePath(sessionId: string, env: object) -> string | null` (null on an empty id; `path.join(envTmpdir(env), 'claude-tweaks-test-route-' + id + '.json')`; throws `TypeError` without `env` via `assertEnvObject`).
  - `DeclaredEntry = { mtimeMs: number | null, words: string[], declPath: string | null, looked: Array<{ dir: string, mtimeMs: number | null }> }`, the one cache-entry shape (see "Prefilter cache"); `declared` maps a key from `checkoutKeyFor` to a `DeclaredEntry`. Every task uses this shape and no other.
  - `readSession(sessionId, env) -> { pluginRoot?, build?, routing: 'on'|'off', reason?, declared?: Record<string, DeclaredEntry> } | null` (a `JSON.parse` that degrades to null). A file whose `routing` is absent or any value but `off` reads `routing: 'on'`; this is the only place the rule lives.
  - `writeSession(sessionId, env, fields) -> boolean` (re-reads the file at write time, merges only the given fields, `writeFileAtomic`, false on any throw). Sticky off: when the file holds `routing: 'off'` an incoming `routing: 'on'` is dropped. Cache refreshes pass only `declared`.
  - `setRoutingOff(sessionId, env, reason) -> boolean` (writes `routing: 'off'` and `reason`; never overwrites an existing `reason`).
  - `checkoutKeyFor(cwd, deps) -> string | null`: `deps = { canonicalRealpath, lstatType }` from `path-guard`; the canonical real path of the nearest ancestor of `cwd` (itself included) with a `.git` entry (directory or file, so a linked worktree counts), `null` when none or on a throw. The one function a `cwd` becomes a cache key through, called by `decide`, session start and the prefilter.
  - `declaredWordsFor(checkoutRoot, deps) -> DeclaredEntry | null`: reads the declaration through `deps.readDeclaration(root)` and builds the entry: declared (`declPath`, `mtimeMs`, `words` the first word of each `testRuns.runs` entry, `[]` for `testRuns: false`/`null`) or, with no verify declaration, the "no declaration" entry (`declPath: null`, `mtimeMs: null`, `words: []`, `looked` the stat of each folder in the reader's `looked` list through `deps.statMtime`); `null` when the declaration is unreadable (no entry is then written, the call is unprovable).
  - `MODES` frozen object `{ default: {...}, acceptEdits, plan, bypassPermissions, auto, dontAsk }`, each `{ routesWithoutRule: boolean, source: 'observed' | 'documented' }`; `bypassPermissions` is `observed`, the rest `documented`; `auto` and `dontAsk` have `routesWithoutRule: false`.
  - `holdsRoutingRule({ checkoutRoot, env, homeDir, readFile }) -> boolean`.

- [ ] **Step 1: Write the failing tests** in `tests/bin-lib/hooks/test-route.test.js`, each using an injected `env` with `TMPDIR` and `CLAUDE_CONFIG_DIR` pointing into a fixture dir. Names and assertions:
  - `AC14.1: Bash(ct-test-run:*) in permissions.allow counts in each of the three files`: three separate fixtures (repo `.claude/settings.json`, repo `.claude/settings.local.json`, user `settings.json`), each alone returns true.
  - `AC14.2: other spellings do not count`: `Bash(ct-test-run *)`, `Bash(*)`, the exact string under `permissions.deny` only, a non-JSON file, a missing file, `permissions.allow` not an array: all false.
  - `AC14.3: CLAUDE_CONFIG_DIR picks the user file`: with it set the file under it is read and `homeDir/.claude/settings.json` is ignored; unset, `homeDir/.claude/settings.json` is read.
  - `session file round trip under the injected TMPDIR`: `writeSession` then `readSession` returns the fields; the file exists at `sessionFilePath`, inside the fixture TMPDIR; a corrupt file reads as null; an empty session id returns null and writes nothing.
  - `MODES lists observed and documented sources`: `MODES.bypassPermissions.source === 'observed'`, `MODES.auto.routesWithoutRule === false`, `MODES.default.routesWithoutRule === true`.
  - `routing off is sticky`: a file holding `routing: 'off'` and `reason: 'x'`; `writeSession(..., { routing: 'on', declared })` returns true, the file still reads `routing: 'off'` and `declared` is updated (the merge itself works, so only the sticky guard decides the routing outcome); a second `setRoutingOff` keeps the first `reason`.
  - `a cache-refresh write carries no routing`: `writeSession(..., { declared })` over a file with `routing: 'off'` leaves `routing` and `reason` untouched; over a file with `routing: 'on'` also.
  - `a missing or unknown routing reads as on`: `{}`, `{ routing: 'maybe' }`, a file with only `declared`.
  - `checkoutKeyFor maps a cwd to its checkout root`: `cwd` at the root, two folders below it, inside a linked worktree (a `.git` file), through a symlinked `cwd` (the key is the real path), and a `cwd` with no `.git` above it returns `null`; a thrown `lstatType` returns `null`.
  - `declaredWordsFor builds one entry shape`: a declared fixture gives `{ mtimeMs, words: ['npm'], declPath, looked }`; `testRuns: false` gives `words: []` with the `declPath`; no verify declaration gives `declPath: null`, `mtimeMs: null` and a `looked` entry per folder in the reader's list, a missing folder `mtimeMs: null`; an unreadable declaration (`readDeclaration` returns `null`) returns `null`.
- [ ] **Step 2: Run** `node --test tests/bin-lib/hooks/test-route.test.js`. Expected: FAIL (module not found).
- [ ] **Step 3: Implement** the exports above in `plugin/bin/lib/hooks/test-route.js`, mirroring `contract-retries.js` (`envTmpdir`, `writeFileAtomic`, `assertEnvObject`). The module's top level requires only `fs`, `path`, `../atomic-write`, `../session-tmp`, `../path-guard`, `./context` and `./git-command`. The user settings path is `path.join(env.CLAUDE_CONFIG_DIR || path.join(homeDir, '.claude'), 'settings.json')`. Folder and file stats go through `lstatType`/`deps.statMtime` (no bare `fs.existsSync`).
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Mutant checks** (scratch copy each, record that the named test goes red, restore): change the exact-string compare to `startsWith('Bash(ct-test-run')` (`AC14.2` red); delete the sticky-off guard (`routing off is sticky` red, the only test whose outcome that guard alone decides); make `checkoutKeyFor` return the `cwd` itself (the subfolder case red); drop the `looked` stats from the "no declaration" entry (the `declaredWordsFor` no-declaration case red).
- [ ] **Step 6: Commit** `Add test-route session file and routing-rule reader — modes constant and settings checks`.

---

### Task 2: The decision core (steps 1 to 3, 7 and 8)

**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/hooks/test-route.js`
- Test: `tests/bin-lib/hooks/test-route.test.js`

**Interfaces:**
- Consumes: Task 1's `readSession`, `writeSession`, `MODES`, `holdsRoutingRule`, `checkoutKeyFor`, `declaredWordsFor`, `DeclaredEntry`; `git-command.js`'s `forEachCommandSegment(command, cwd, handler, opts)` (read its handler arguments `(tokens, effCwd, quoting, again)` and the `cd`/`pushd` cwd tracking it already does, at `git-command.js:780`).
- Produces: `decide(payload, deps) -> { action, command?, reason?, spelling? }`. `deps`: `{ env, homeDir, pluginRoot, build, readDeclaration, logCost, writeSession, readFile, canonicalRealpath, lstatType, statMtime, pathImpl }`. A `leave` answer carries `reason` and `spelling` and has already been logged through `deps.logCost`; `bypass` and `refuse` are logged by `decide` too, so the caller only applies the action. Every side effect of `decide` goes through `deps.logCost` and `deps.writeSession` (the session-file write: the `declared` cache refresh, and on a session with no file the first write of `pluginRoot`, `build`, `routing: 'on'` and `declared`); a caller that passes writers that do nothing gets a pure answer, and there is no second function for that. `realDeps(ctx)` binds `logCost` and `writeSession` to the real writers; the hook (Task 4) uses them, Task 6 and the repository hook of #6634 override both with no-ops. `decide` writes `declared[key]` (key from `checkoutKeyFor`, entry from `declaredWordsFor`) only when the entry is missing or its stat differs, and passes only `declared` (plus the three first-write fields when `readSession` returned `null`).

- [ ] **Step 0: Read** `plugin/bin/lib/test-runs/declared.js` and `plugin/bin/lib/test-cost/log.js` (merged by #6626 and #6627) and write `realDeps(ctx)` mapping them to the two shapes above (the declaration reader's `looked` list comes from the folders that module consults; `pluginRoot` and `build` come from `ctx`'s plugin root and the plugin version). If either module is absent the task stops and reports NEEDS_CONTEXT.
- [ ] **Step 1: Write the failing tests**, a fixture checkout with a verify declaration and `testRuns: { runs: ['npm test'], ignore: ['npx vitest run --version'] }`:
  - `AC1.1: npm test tests/a.test.js routes with a prefix only`: `decide` returns `{ action: 'route', command: 'ct-test-run -- npm test tests/a.test.js' }`.
  - `AC2.1: cd sub && npm test x; echo done routes only the test command`: `command === 'cd sub && ct-test-run -- npm test x; echo done'`, with `sub` a literal path and a declaration read from `<cwd>/sub`'s checkout (a nested fixture with its own `.git` entry and its own declaration, to prove the moved checkout is the one read).
  - `AC2.2: a declared command in a for body and in a subshell is routed at its position`: `for f in a b; do npm test $f; done` and `(npm test x)`.
  - `AC3.1: CT_TEST_RUN_DIRECT=1 npm test is bypassed and one bypass line is logged`: action `bypass`, command unchanged, exactly one `logCost` call with `event: 'bypass'`.
  - `AC7.1: npx vitest run is left and logged unrouted with its spelling` (declaration declares only `npm test`): `leave`, one line `{ event: 'unrouted', reason: 'known-runner', spelling: 'npx vitest run' }`.
  - `AC7.2: an ignore match logs nothing`; `AC7.3: testRuns false logs nothing and routes nothing`.
  - `AC8.1: verify declaration, no testRuns key: a known runner logs one unrouted line and nothing is routed`; a declared-looking `npm test` there also only logs.
  - `AC10.1: a line the scanner does not read to its end is left and logged unrouted`: a fixture command the walk reports as unfinished (open quote, unterminated heredoc); `reason: 'unreadable-line'`.
  - `AC10.2: garbage payloads decline`: payload `null`, `{}`, `tool_input.command` a number, no `cwd`: `leave` with no throw and no `logCost` call.
  - `non-literal cd leaves the call`: `cd "$D" && npm test`, `cd - && npm test`, `cd $(pwd) && npm test` all give `leave` / `checkout-unresolved`.
  - `already routed or ct-test-run first is not wrapped again`: `ct-test-run -- npm test` gives `leave` with no log line.
  - `routing off in the session file leaves a declared call as typed`: `reason: 'routing-off'`, one `unrouted` line.
  - `worktree field is the command's checkout, else the session's`: the logged `worktree` for `cd sub && npx vitest run` is the `sub` checkout; for the non-literal `cd`, the payload `cwd`'s checkout.
  - `declared words are cached through declaredWordsFor`: after `decide` the session file's `declared[checkoutKeyFor(cwd)]` deep-equals `declaredWordsFor(root, deps)`'s `{ mtimeMs, words: ['npm'], declPath, looked }`.
  - `a checkout with no declaration is cached as such`: `decide` on `ls -la` in a fixture with no verify declaration writes the "no declaration" entry (`declPath: null`, `looked` listing the folders checked) and logs nothing; a `cwd` two folders below the checkout root writes the entry under the root's key, not the `cwd`'s.
  - `the first decide call writes the session file`: with no file, one `decide` leaves `pluginRoot`, `build` and `routing: 'on'` (from `deps`) beside `declared`; with an existing file holding `routing: 'off'` the call leaves `off` and writes only `declared`.
  - `a decide with no-op writers is pure`: `logCost` and `writeSession` that count calls and return nothing; a known-runner call returns the same answer as with the real writers, and the real log and the session file are untouched.
- [ ] **Step 2: Run** the file. Expected: FAIL on the new tests.
- [ ] **Step 3: Implement `decide`** in order: (1) bypass when the first token after leading assignments is `CT_TEST_RUN_DIRECT=1` (any command position, via the segment walk's assignment handling); (2) checkout from the payload `cwd`, moved by the walk's `effCwd` for each segment, mapped by `checkoutKeyFor` (the nearest ancestor that is a checkout root, the same function the prefilter uses), a `null` key gives `checkout-unresolved`; (3) read the declaration once per checkout per call through `declaredWordsFor`, write its entry (declared or "no declaration") through `deps.writeSession` when missing or stale, and stop at no verify declaration or `testRuns: false` (steps 5 to 7 stop, step 8 for a known runner also stops in `testRuns: false`); (7) a segment whose command text starts with a declared `run` (token-wise, after `NAME=value` words and an `env`-free program) is routed by inserting `ct-test-run -- ` at that segment's token start offset; the offset comes from the walk's token positions, and the original text elsewhere is untouched; (8) the known-runner list from the spec and the package-manager fronts (`npx`, `npm exec`, `pnpm` with its flags then `exec`, `yarn`, `bunx`), plus `npm|pnpm|yarn|bun run test*` and `npm test*` scripts. Mode gating is Task 3; here `permission_mode` is ignored. An exception anywhere returns `{ action: 'leave', reason: 'decision-error' }` and logs it. The known-runner words are one frozen array.
- [ ] **Step 4: Run** the file. Expected: PASS.
- [ ] **Step 5: Mutant checks** (scratch copy each, record that the named test goes red, restore): drop the checkout move (`AC2.1` red); route when `routing: 'off'` (`routing off` test red); skip the double-wrap guard (`not wrapped again` red).
- [ ] **Step 6: Bash oracle** for the position rules: a table test running each routed fixture command with `ct-test-run` stubbed as a shell function printing its argv, under the installed `bash` and `zsh`, comparing the stub's argv to the original command's argv with the prefix stripped; skip on win32 and without bash (diagnostic, not a pass). Include `AC2.1`, `AC2.2` shapes.
- [ ] **Step 7: Commit** `Add the test-route decision — route, bypass and leave with a logged reason`.

---

### Task 3: Refusals (steps 5 and 6) and the permission-mode rule

**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/hooks/test-route.js`
- Test: `tests/bin-lib/hooks/test-route.test.js`

**Interfaces:**
- Consumes: Task 2's `decide` and segment walk; Task 1's `holdsRoutingRule`, `MODES`.
- Produces: `decide` answers `{ action: 'refuse', reason: <text naming the command to type on its own> }`; refusal text comes from `storyboard.md`'s wording, copied into a `REFUSAL_TEXT` frozen object keyed `wrapper` and `script`, with the command and script path substituted.

- [ ] **Step 1: Write the failing tests:**
  - `AC4.1: timeout 60 npm test, bash -c "npm test" and xargs npm test are each refused`: `refuse`, `reason` contains `npm test` and the words "on its own"; one `refused` line each with `reason: 'wrapper'`, `spelling` the typed command. Also `sh -c`, `time`, `nice`, `env FOO=1 npm test`.
  - `AC4.2: a wrapper around a non-declared command is not refused`: `timeout 60 ls`.
  - `AC5.1: a script outside the checkout whose text starts npm test is refused`: fixture script in a sibling temp dir, run as `bash ../x/run.sh` and as `/abs/x/run.sh`; the reason names the line to use inside the script (`ct-test-run -- npm test`) and `CT_TEST_RUN_DIRECT=1`.
  - `AC5.2: the same script holding ct-test-run -- npm test is allowed`; `AC5.3: a script over 262144 bytes, an unreadable one, a directory and a missing path are allowed`; `a script inside the checkout is not scanned`; `source inside the script is not followed`.
  - `AC6.1: auto mode with no rule in any of the three files is left and logged unrouted`, reason `no-permission-rule`; `AC6.2: with the rule in any one of them it routes`; `AC6.3: default mode routes both with and without the rule`; also `acceptEdits`, `plan`, `bypassPermissions` route without the rule; `dontAsk` behaves as `auto`; an absent or unknown `permission_mode` routes.
  - `refusal wins over routing in the same line`: `timeout 5 npm test; npm test` is refused as a whole, nothing is rewritten.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement** step 5 (wrapper programs `bash|sh|zsh -c`, `timeout`, `time`, `nice`, `env`, `xargs`; found by walking tokens after the program word, a declared `run` appearing as the wrapped command text including inside the `-c` string, matched on the unquoted string) and step 6 (script resolution per "Settled at planning"; file read through `deps.readFile` with a 262144-byte cap, `lstatType` first so a directory or missing path is allowed), then the mode gate before step 7: `MODES[mode]` absent means `default`; `routesWithoutRule === false` requires `holdsRoutingRule`. Refusals are decided before routing, so any refusal in the line refuses the whole call.
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Mutant checks**: delete the rule test (`AC6.1` red); delete the size cap (`AC5.3` red on the large fixture); treat an unreadable script as refused (`AC5.3` red); remove `xargs` (`AC4.1` red). Each earned by an input no neighbouring check declines first (the script fixture is outside the checkout so containment does not decline it).
- [ ] **Step 6: Commit** `Refuse wrapped and scripted test runs — and gate routing on the permission mode`.

---

### Task 4: Wire the decision into the Bash PreToolUse handler

**Files:**
- Modify: `plugin/bin/lib/hooks/pre-tool-use.js` (`run`, `withGuardRewrite`, `module.exports`)
- Test: `tests/bin-lib/hooks/test-route.test.js` (an end-to-end block through `runHookCli(['pre-tool-use'], ...)`), `tests/hooks-pre-tool-use.test.js` only if an existing case there breaks

**Interfaces:**
- Consumes: `decide`, `realDeps` from `test-route.js`; the existing `withGuardRewrite(ctx, out)`.
- Produces: `applyTestRoute(ctx, out) -> out`: new function in `pre-tool-use.js`. For a Bash call with no `hookSpecificOutput` already in `out` it requires `./test-route` lazily inside a try and calls `decide`; `refuse` returns `{ exit: 0, json: { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason } } }` (a deny from any other gate wins first); `route` yields `updatedInput` with the routed command; `bypass` and `leave` change nothing.

- [ ] **Step 1: Write the failing tests** (`runHookCli`, fixture checkout, `hookEnv`):
  - `AC1.2: the payload npm test tests/a.test.js returns updatedInput.command with every other tool_input field unchanged and no permissionDecision`: `description`, `timeout`, `run_in_background` survive; `hookSpecificOutput.permissionDecision` is undefined.
  - `routed call in a linked worktree gets both rewrites in one command`: a fixture linked worktree whose cwd makes `rewriteForGuard` produce a change (a redundant `cd <cwd> && ` prefix): the single `updatedInput.command` has the cd dropped and the `ct-test-run -- ` prefix.
  - `a deny from another gate wins over the routing rewrite`: a call a deny gate refuses and that holds a declared command yields the deny, no `updatedInput`.
  - `AC4.3: a refusal is a deny with a reason naming the command to type on its own`.
  - `a load fault in test-route.js costs only routing`: inject a require failure (`deps.requireTestRoute` seam, as `withGuardRewrite` does for tests) and assert the gates and the guard rewrite still answer.
  - `repository hook denies the same call`: documents both answers are produced independently (the plugin returns the rewrite; asserts nothing about the harness).
  - `AC10.3: the hook exits 0 on garbage stdin`.
- [ ] **Step 2: Run** `node --test tests/bin-lib/hooks/test-route.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement `applyTestRoute`** and call it inside `run` so the order is: gates, then `applyTestRoute`, then `withGuardRewrite` receiving the routed command (compose by running `rewriteForGuard` over the routed command so one `updatedInput.command` carries both). A notes/systemMessage path still merges.
- [ ] **Step 4: Run.** Expected: PASS. Then `node tools/run-tests.js tests/hooks-pre-tool-use.test.js` as a targeted regression run for the changed module.
- [ ] **Step 5: Proof lines.**
  - Proof(auth): the rewrite output holds only `hookEventName` and `updatedInput`, asserted by `AC1.2`'s no-`permissionDecision` check plus a deep-equal on the output's keys, and a mutant that adds `permissionDecision: 'allow'` goes red, so a routed call can run without a prompt only through the repository's own `Bash(ct-test-run:*)` allow rule.
  - Proof(public-contract): `decide`'s four `action` values and `sessionFilePath` are pinned by a test that asserts the exact export names and the closed set of `action` strings against the module, and by `AC12`'s table test in Task 7 calling `decide` the way the repository hook will.
- [ ] **Step 6: Commit** `Route typed test runs from the Bash PreToolUse hook — rewrite, refuse, deny wins`.

---

### Task 5: Prefilter widening and the cost budget

**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/hooks/bash-prefilter.js`
- Modify: `plugin/bin/hooks.js` (line 34: `earlyGate(process.argv[2], undefined, { env: process.env })` so the prefilter can find the session file)
- Modify: `tests/hooks-bash-prefilter.test.js`
- Modify: `tests/hooks-launcher.test.js`
- Modify: `perf/hooks-prefilter.test.js`

**Interfaces:**
- Consumes: Task 1's `readSession`, `checkoutKeyFor`, `DeclaredEntry` (required lazily inside `shouldRunFull`'s pre-tool-use branch, in a try, so the module's top-level requires stay `fs`, `path`, `git-command`, `harness-refusal`).
- Produces: `TEST_START_WORDS` frozen set exported from `bash-prefilter.js`: the known runners (`vitest`, `jest`, `mocha`, `pytest`, `cargo`, `go`), package-manager fronts (`npx`, `npm`, `pnpm`, `yarn`, `bunx`, `bun`), `ct-test-run`, `CT_TEST_RUN_DIRECT`, `cd`, `pushd`. `shouldRunFull(event, input, ctx)` gains `ctx = { env }`; `earlyGate`'s `deps.env` is passed through. `shouldRunFull` returns true for any of those words or for a word in the cached entry's `words` for `checkoutKeyFor(payload.cwd)`, and, when `ctx.env` is given, whenever no fresh entry exists for that key. A fresh entry with no such word is the skip path. With no `ctx` the cache step is not consulted (every existing prefilter test calls it that way).
- Sole-site proof, run at authoring against this checkout: `git grep -n 'shouldRunFull' -- plugin` prints `bash-prefilter.js:134` (definition), `:207` (the one call, in `earlyGate`) and `:220` (export); the other hits are `tests/hooks-bash-prefilter.test.js`, `tests/hooks-dispatcher.test.js` and `tests/hooks-gate-coverage.test.js`, which call it without `ctx`. `earlyGate`'s only caller is `plugin/bin/hooks.js:34`. All are pick-one consumers of the boolean.

- [ ] **Step 1: Write the failing tests** in `tests/hooks-bash-prefilter.test.js`:
  - `AC11.1: ls -la and echo hi keep the skip path`: with a fresh entry for the `cwd`'s checkout, `ls -la`, `echo hi` and `cat x` skip. `git` stays in the guarded words and on the full path: `git status` runs the full handler today and keeps doing so (the spec's AC11 example names `git status` as a skip-path call; the settled ruling is that it is not, and the assertion does not use it). One test asserts `shouldRunFull('pre-tool-use', bash('git status'))` is `true`, so the ruling cannot drift.
  - `AC11.2: each new word sends a call to the full handler`: `npx vitest run`, `node --test x`, `ct-test-run -- a`, `CT_TEST_RUN_DIRECT=1 x`, `pnpm -r test`, `cargo test`, `go test ./...`.
  - `cached declared word`: with a session file whose `declared[key].words` is `['make']` (`key` from `checkoutKeyFor(cwd)`), `make check` runs full and `ls` does not.
  - `cache absent, stale or unreadable falls through to full`: with `ctx.env` given, `ls -la` runs full when there is no session file, no entry for the key, a `null` key (a `cwd` outside any checkout), a declared entry whose `declPath` stat differs from its `mtimeMs`, a "no declaration" entry whose `looked` folder stat differs, and an unreadable (corrupt) session file. Pin each of the six, each by an input no neighbouring case declines first.
  - `AC11.1 outside the fixtures: no declaration`: a checkout with no verify declaration and a fresh "no declaration" entry written by `decide`'s real writer (Task 2): `ls -la` skips; after the test creates a declaration in a `looked` folder the same call runs full.
  - `AC11.1 outside the fixtures: cwd in a subfolder`: `cwd` two folders below the checkout root, with the entry written under the root's key: `ls -la` skips, `npx vitest run` runs full.
  - `hooks.js hands the environment to the prefilter`: through the launcher (`tests/hooks-launcher.test.js`) with a session file caching `make` as a declared word and a declaration running `make check`, the call `make check` is routed (`updatedInput` carries `ct-test-run -- make check`); this passes only when `hooks.js` passes `{ env }`, since no static word covers `make`.
  - `superset differential`: extend the file's differential corpus so every `{ command, cwd }` pair `decide` acts on in `test-route.test.js`'s fixtures (import their list from one exported array `ROUTE_CORPUS`, which includes the no-declaration case and the subfolder-`cwd` case) is sent to full by `shouldRunFull` given the fixture session file. An input `decide` acts on but the prefilter skips fails the test.
- [ ] **Step 2: Run** `node --test tests/hooks-bash-prefilter.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement.** In `shouldRunFull` (pre-tool-use only, only when `ctx.env` is given) after the existing checks: test words, then the cache lookup: `checkoutKeyFor(payload.cwd)`, `readSession(payload.session_id, ctx.env)`, the entry's freshness by the rule in "Prefilter cache" (`statSync` of `declPath`, or each `looked` folder), then the entry's `words`. All throws mean run full. Pass `ctx` through `earlyGate` (`deps.env`) and edit `plugin/bin/hooks.js` line 34 to pass `{ env: process.env }`.
- [ ] **Step 4: Perf.** In `perf/hooks-prefilter.test.js` add `routed-call timing`, run through the launcher with a warm session file, for four cases: a declared `npm test` call; `ls -la` in a checkout with a declaration; `ls -la` in a checkout with no declaration (a fresh "no declaration" entry); `ls -la` with `cwd` two folders below the checkout root. Assert the routed call stays under the full path's budget already pinned, and each of the three `ls -la` cases stays under half the full path's cost. The assertion values come from running the file once and are recorded in the commit message. Run `npm run test:perf -- perf/hooks-prefilter.test.js` (or the file directly, `node --test perf/hooks-prefilter.test.js`) once; expect PASS.
- [ ] **Step 5: Mutants** (scratch copy each): remove `cd` from `TEST_START_WORDS` (the superset differential goes red on `cd sub && npm test`); ignore the `looked` stats (the no-declaration stale case goes red, the only case that guard decides); compute the key as the raw `cwd` (the subfolder case goes red). Then run `git grep -n 'checkoutKeyFor' -- plugin` and confirm its callers are exactly `decide`, session start and the prefilter (plus the definition).
- [ ] **Step 6: Commit** `Widen the Bash prefilter for test commands — a cached declared-word set and a cost check`.

---

### Task 6: PermissionDenied event and the failure hook

**Review risk:** high

**Files:**
- Create: `plugin/bin/lib/hooks/permission-denied.js`
- Modify: `plugin/bin/hooks.js`
- Modify: `plugin/hooks/hooks.json`
- Modify: `plugin/bin/lib/hooks/post-tool-use-failure.js`
- Modify: `plugin/bin/lib/hooks/bash-prefilter.js`
- Test: `tests/bin-lib/hooks/permission-denied.test.js`
- Modify: `tests/hooks-post-tool-use-failure.test.js`
- Modify: `tests/hooks-launcher.test.js`
- Modify: `tests/hooks-event-env-conformance.test.js`
- Modify: `tests/hooks-help-guard.test.js`

**Interfaces:**
- Consumes: `setRoutingOff`, `readSession`, `decide`, `realDeps` from `test-route.js`. The denied-command check calls `decide` with `realDeps(ctx)` overridden by `{ logCost: noop, writeSession: noop }` (Task 2's contract: all side effects go through `deps`), so a denial of a known-runner call logs no second `unrouted` line and rewrites no cache; this is the same call shape the repository hook of #6634 uses. No second function.
- Produces: `permission-denied.js` exports `run(ctx) -> { json?: { systemMessage: string } }`; `post-tool-use-failure.js`'s `run` also acts on `command not found` for `ct-test-run`.

- [ ] **Step 1: Write the failing tests:**
  - `AC9.1: a PostToolUseFailure with error command not found for ct-test-run sets routing off and prints the one line`: session file `routing: 'off'`, `reason` set, output `systemMessage` is the exact line from "Settled at planning".
  - `AC9.2: the next declared call in that session is left as typed and logged unrouted` (a second `decide` with the session file).
  - `AC9.3: a PermissionDenied payload for a routed command does the same`: `tool_input.command` holding `ct-test-run -- npm test`; and a payload carrying only the typed `npm test` where `decide` would route it: also off.
  - `AC9.4: a denial of an unrelated command leaves routing on` (`rm -rf x`; and `npm test` in a checkout where `decide` would not route it).
  - `a missing session file is created off; a payload with no session_id does nothing; a second denial does not rewrite the file's reason`.
  - `a denied known-runner call is not logged twice`: a fixture where `npx vitest run` was already logged `unrouted` by the pre-tool-use hook (one line in the injected cost log); a `PermissionDenied` for it leaves the cost log at one line and the session file's `declared` untouched, and routing stays on (a known runner is not a routed call).
  - `a refresh cannot turn routing back on`: the hook sets routing off while a `decide` cache refresh for the same session runs next; the file ends `routing: 'off'` (Task 1's sticky guard, exercised through the two real hook entry points).
  - `AC9.5: an ordinary failure (exit 1 with another error) still skips`: `failureCarriesRefusal` false for `error: 'npm ERR!'`, true for the `ct-test-run` not-found text and for the worktree refusal (existing rows stay green).
  - `hooks.json registers PermissionDenied`: `HOOKS_JSON_ROWS` gains `sh "${CLAUDE_PLUGIN_ROOT}/bin/hooks.sh" permission-denied` for event `PermissionDenied`; `hooks.js --help` lists `permission-denied`; `EVENT_MODULES` has the key; `hooks-event-env-conformance` lists the module and its scan floors are not lowered.
- [ ] **Step 2: Run** the five test files. Expected: FAIL.
- [ ] **Step 3: Implement** the module and registrations. The event name passed to `hooks.js` is `permission-denied`; the failure gate widens only to an `error` containing both `ct-test-run` and `command not found` (a plain `includes` pair, linear). A `PermissionDenied` hook never returns a permission decision.
- [ ] **Step 4: Run** the five files. Expected: PASS.
- [ ] **Step 5: Commit** `Switch routing off for a session — PermissionDenied event and a failure-hook case`.

---

### Task 7: Session start and the repository-hook shape table

**Files:**
- Modify: `plugin/bin/lib/hooks/session-start.js` (one call near the existing `sessionId` use, line ~139 onward; the part built second keeps both calls with "Run totals and not-routed lines")
- Test: `tests/bin-lib/hooks/test-route.test.js`
- Modify: `tests/hooks-session-start.test.js`

**Interfaces:**
- Consumes: `writeSession`, `readSession`, `checkoutKeyFor`, `declaredWordsFor(checkoutRoot, deps)` (Task 1; returns a `DeclaredEntry | null`) and `realDeps` from `test-route.js`.
- Produces: at session start, `claude-tweaks-test-route-<id>.json` holding `{ pluginRoot, build, routing: 'on', declared }` with `declared[checkoutKeyFor(cwd)]` a `DeclaredEntry` (a "no declaration" one when the checkout has none), written once per session (an existing file with `routing: 'off'` is never reset: Task 1's sticky guard).

- [ ] **Step 1: Write the failing tests:**
  - `session start writes the session file`: `pluginRoot` from the context's plugin root, `build` the plugin version, `routing: 'on'`, `declared` for the session checkout; asserts the file's folder is the injected `TMPDIR`.
  - `a resumed session keeps routing off`.
  - `the hook writes the file when a session has none` (first `decide` call): the file holds `pluginRoot` and `build` from `realDeps(ctx)` and `routing: 'on'`, and a later `readSession` reads `routing: 'on'` also from a file written without the field (Task 1's rule).
  - `AC12.1: every direct-test-run-guard test shape naming a declared command is routed, refused or left as the design's steps say`: a table in `test-route.test.js` read from the committed shapes. Build the table by reading `tests/direct-test-run-guard.test.js` (classifier rows, script scan, the `evals/` exemption, the win32 path rows), extracting each command string it feeds the repository hook, and giving each its expected `action` by the steps (declared `node --test`-style runs route; `bash -c`, `timeout`, `xargs` refuse; script-outside-checkout refuses; `evals/` scripts: the script is inside the checkout so it is allowed; win32 rows run with `pathImpl: path.win32`). The real-input probe: count the rows by an independent `grep -c` over the test file for each shape family and assert the table's per-family counts equal those counts, printing both.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement** the session-start call (inside its existing try, never throwing; entry from `declaredWordsFor`, key from `checkoutKeyFor`), and the table.
- [ ] **Step 4: Run** the changed files plus `tests/hooks-launcher.test.js`. Expected: PASS.
- [ ] **Step 5: Commit** `Write the test-route session file at session start — and pin the repository hook's shapes`.

---

### Task 8: Docs, skill lines and release-one acceptance checks

**Files:**
- Modify: `docs/hooks.md`
- Modify: `plugin/skills/test/verification.md`
- Modify: `plugin/skills/build/SKILL.md`
- Test: skill conformance suites that read these files (found by phrase in step 1)
- Waived `.claude/settings.json`: read by Task 3's fixtures only as the model of the repository settings file; the build never edits it (the part "claude-tweaks declares its test runs" owns it).
- Waived `.claude/settings.local.json`: read at runtime by `holdsRoutingRule` (Task 1), never edited.
- Waived `tools/direct-test-run-guard.js`: read by Task 7's table (its shapes are the corpus) and by Task 3's script rule (`collectScript`, `MAX_SCRIPT_BYTES`); the part "claude-tweaks declares its test runs" edits it, not this build.
- Waived `x.sh`: a placeholder script name in a spec example, not a file.
- Waived AC13.1: a manual acceptance check recorded in the pull request body (step 5), not a test.

- [ ] **Step 1: Pin discovery.** Run `git grep -n -F -e 'Foreground rule' -e 'one plain command per Bash call' -- tests plugin` and for each hit outside the two files, `git grep -l '{basename}' -- tests`; list each as a file to re-point. Measure `wc -c` of both skill files against `RAIL_BYTES` (52,500) and record the headroom in the commit message.
- [ ] **Step 2: Write the lines.** One line in each skill file: type a test command on its own, not inside `timeout`, `bash -c` or a script. Cite `_shared/` for the inner-loop rule only if a convention exists (`git grep -n -i 'type a test command' -- plugin/skills/_shared`); otherwise state it plainly.
- [ ] **Step 3: `docs/hooks.md`** gains one bullet: the routing check and its steps (4 reserved for release two, between 3 and 5), the `PermissionDenied` event, the widened prefilter and its cache fields, the interim both-hooks note, the modes constant and which modes were observed versus documented, and that removing the interim is a contract change. `prose-code-twin-pin`: add a test asserting the modes listed in the doc equal `Object.keys(MODES)`.
- [ ] **Step 4: Run** `npm test -- --full` with its output redirected to a file in the session scratchpad, and read the failing-file list; re-run each failing file alone before concluding anything.
- [ ] **Step 5: Release-one acceptance checks (AC13), by hand on the built plugin** (`claude --plugin-dir ./plugin`, with #6629's `ct-test-run` present): (a) `ct-test-run --help` resolves in a foreground call, a background call and a subagent's call; (b) a routed `npm test` runs without a prompt in the main session, a subagent and a headless run, in each of `default`, `acceptEdits`, `plan`, `auto`, `dontAsk`, `bypassPermissions` that can be started on this machine, with the `PermissionDenied` payload's `tool_input` recorded for any denial. A failed (a) means routing must not ship for that shell kind: record it, keep routing's failure hook as the fallback, and stop. A mode found wrong is moved in `MODES` with its `source` changed to `observed`. Record each observed result in the pull request body; `AC13.1` is met when both checks and their results are there.
- [ ] **Step 6: Commit** `Document hook routing — skill lines, hooks.md and the modes constant`.

---

## Self-review

- Spec deliverables: decision module (Tasks 1-3), handler wiring (4), prefilter (5), session file (1, 7), routing off and the event (6), cost-log lines (2, 3), skill lines and docs (8), acceptance checks (8). Acceptance criteria 1-14 are cited by id in test names: 1 (T4), 2 (T2), 3 (T2), 4 (T3, T4), 5 (T3), 6 (T3), 7 (T2), 8 (T2), 9 (T6), 10 (T2, T4), 11 (T5), 12 (T7), 13 (T8), 14 (T1).
- Return-shape widening: `decide` is new; `earlyGate`'s return keeps its shape; `failureCarriesRefusal` stays boolean. Grep `tests/` for `failureCarriesRefusal` asserting only the refusal text (done in Task 6's file list).
- Blocking-verification-downgrade: the PATH premise is probed on this machine for an installed build only; the real `ct-test-run` check is Task 8 step 5, not downgraded.
- Absence-grep control: none of the plan's steps asserts an empty grep.
- Consumer-enumeration: readers of `shouldRunFull`'s return are `earlyGate` only in `plugin/` (`git grep -n 'shouldRunFull' -- plugin` prints definition `:134`, call `:207`, export `:220`; pick-one, and the tests call it without `ctx`); `earlyGate`'s only caller is `plugin/bin/hooks.js:34`. `decide`'s callers are `pre-tool-use.js`, `permission-denied.js` (with no-op writers) and, later, the repository hook of #6634 (the same no-op shape); all use the same four actions. The session file's `declared` readers are the prefilter and `decide`; its writers are `decide` and session start, all through `writeSession` and `declaredWordsFor`; the key is computed only by `checkoutKeyFor` (`git grep -n 'checkoutKeyFor' -- plugin` is run at the end of Task 5 and must list exactly those four callers).
- Guard discrimination: the sticky-off guard (Task 1), the `looked` stat check and the key mapping (Task 5) each have a test an input only that guard decides, and a mutant named beside it.
- Source-scan lint: script and settings reads go through `deps.readFile` with `lstatType`/`canonicalRealpath` from `path-guard`; no bare `existsSync`/`realpathSync`.
- The order's `design.md` and `storyboard.md` are read by Task 2 step 3 and Task 3 step 3 (refusal wording); they are not in this checkout's commit, so they carry no Files entry.
- Byte-pin check (measured `wc -c` against `RAIL_BYTES` 52,500 by `plan-audit.js`): `plugin/skills/test/verification.md` is 52,207 B, headroom 293 B; `plugin/skills/build/SKILL.md` is 50,513 B, headroom 1,987 B. The one-line rule must fit in 293 B in `verification.md` (about 240 characters at most); if it does not, move a lazy section out first rather than trimming the rule.
- Behavior-change prose sweep: Task 8 step 1's phrase grep also covers the old behavior's description (`git grep -n -i -e 'direct test run' -e 'one plain command' -- plugin docs`); each hit is listed or classified no-change in the commit message.
