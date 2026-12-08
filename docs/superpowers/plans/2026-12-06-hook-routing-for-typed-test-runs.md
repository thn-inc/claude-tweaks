# Hook routing for typed test runs (#6630) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The plugin's Bash PreToolUse hook rewrites a typed, declared test command to `ct-test-run -- <command>`, refuses the shapes it cannot route, logs every test call it leaves alone, and switches routing off for a session where the routed command cannot run.

**Architecture:** One decision module, `plugin/bin/lib/hooks/test-route.js`, exports a pure `decide(payload, deps)` over the shared shell walk (`forEachShellSegment` in `git-command.js`) plus the session file helpers and a glue function `routeBash(ctx, deps)` that reads/writes the session file and the cost log. `pre-tool-use.js` calls it lazily after every other gate; `bash-prefilter.js` sends a call that may start a test to the full handler; `post-tool-use-failure.js` and a new `permission-denied.js` event switch routing off.

**Tech Stack:** Node 18+ CommonJS, `node --test`, the existing hook dispatcher (`plugin/bin/hooks.js`), `plugin/bin/lib/test-runs/declared.js`, `plugin/bin/lib/test-cost/log.js`.

**Spec:** `.claude-tweaks/pipelines/2026-12-06T041713-record-6630/work/6630-spec.md` (record #6630). Design: `docs/superpowers/specs/2026-12-05-local-machine-cost-in-every-repository/design.md` ("The hook", "The cost log"); refusal texts: `storyboard.md` Scene 2.

Scope keywords: test-route, CT_TEST_RUN_DIRECT, claude-tweaks-test-route

**Dependencies between tasks** (counted as edges; the deepest chain is three: Task 1 → Task 7 → Task 8 → Task 11): Task 1 none; Tasks 2, 3, 4, 5, 6, 7 depend on Task 1; Task 8 on Task 7; Task 9 on Tasks 3 and 4; Task 10 on none in code (names are fixed by this plan; run it after Task 8); Task 11 on Tasks 3, 6 and 8.

## Global Constraints

- Verbatim from the spec: "The decision module's exports: `decide(payload, deps)` returns `{ action: "route" | "refuse" | "bypass" | "leave", command?, reason?, spelling? }`, and `sessionFilePath(sessionId, env)` returns the session file's path under `envTmpdir(env)`. claude-tweaks' repository hook calls `decide`, so these names and the four `action` values are a contract from this part on." This plan adds three optional fields (`message`, `worktree`, `declared`) beside them; it never renames or removes one.
- Session file `claude-tweaks-test-route-<session id>.json` in `envTmpdir(env)`: `{ v: 1, pluginRoot, build, routing: "on" | "off", reason?, deniedReason?, declaredWords }` (the spec's `{ pluginRoot, build, routing, reason? }` plus the cache field settled below).
- Cost-log lines go through `appendRunLine(commonDir, { tool: 'hook', event, reason, spelling }, { worktree })` from `plugin/bin/lib/test-cost/log.js`: `event` is `"unrouted"`, `"refused"` or `"bypass"`; `worktree` is the checkout the command runs in, or the session's checkout when that could not be worked out. `commonDir` comes from `commonDirFor(worktree)` in `plugin/bin/lib/test-cost/totals.js`. #6631's not-routed lines read `event`, `worktree`, `at`, `spelling`; keep those names.
- The permission rule is the exact string `Bash(ct-test-run:*)`.
- The rewrite never carries `permissionDecision`. No new process: no `git`, no child of any kind, in any hook path this plan touches.
- `test-route.js`'s top level requires only `fs`, `path`, `./git-command` and `../session-tmp`; every other module (`../test-runs/declared`, `../test-cost/log`, `../test-cost/totals`, `../path-guard`, `../shared-primitives`, `../atomic-write`, `../plugin-version`) is required inside the function that needs it, because `bash-prefilter.js` loads this module on every Bash call.
- Source-scan lint (`tests/path-guard-conformance.test.js`): no bare `fs.existsSync`/`fs.realpathSync` under `plugin/bin/`; use `lstatType`, `canonicalRealpath`, `resolveLeaf` from `plugin/bin/lib/path-guard`, and containment through `isPathContained(candidate, root, { orEqual: true })` from `plugin/bin/lib/shared-primitives.js`.
- Event modules and helpers only events reach take `env` with no default (`ctxLib.assertEnvObject`), never read `process.env`, `process.cwd()`, `os.tmpdir()` or `os.homedir()`.
- Tests are targeted `node --test <file>` runs per task. Never the full suite locally; the full-suite verdict comes from PR CI.

Governing project skills, quoted verbatim:

- `pretooluse-updatedinput-normalizer`: "`guardRewriteOutput` builds `{ hookEventName: 'PreToolUse', updatedInput: { ...toolInput, command } }` and nothing else. An `allow` beside it would skip the permission prompt for text the user never saw, and the guard re-checks the rewrite anyway, so the rewrite needs no permission decision to take effect. Spread `toolInput` so the call's other fields (`description`, `timeout`, `run_in_background`) survive."
- `pretooluse-updatedinput-normalizer`: "A rule returns a rewritten string only when it can prove the result means the same thing under both shells the Bash tool runs, bash and zsh. On any doubt it returns `null`, and `rewriteForGuard` returns `null` on any throw."
- `pretooluse-updatedinput-normalizer`: "Both `require('./guard-rewrite')` inside a `try`, so a load fault costs only the rewrite, never the module carrying every deny gate. `withGuardRewrite` returns the outcome untouched when it already holds a `hookSpecificOutput` (today only a deny does), so a deny always wins over a rewrite."
- `pretooluse-updatedinput-normalizer` anti-pattern: "A new gate emitting a non-deny `hookSpecificOutput` (`ask`, `additionalContext`) | `withGuardRewrite` treats any existing `hookSpecificOutput` as a decision and skips the rewrite, so the gate silently disables normalization for every call it answers"
- `pre-tool-use-gate-exemptions`: "**A deny on a call that skill prose prescribes fails OPEN on every unprovable answer, and the same change sweeps every prose route into that call.**"
- `pre-tool-use-gate-exemptions`: "**A gate that reads the shell scanner's targets decides what a `lost` target means for its own concern, and records that choice where the others are stated.** … Pin the choice with a case past the cap, and add the gate's reading to `_shared/policy-schema-coverage.md`'s "Where a relative target resolves" paragraph, the one place a gate's reading is recorded."
- `hook-event-in-process-tests` rule 1: "**Call the event through `runHookCli`, never `runCli` or `spawnCli`.** `runHookCli(['pre-tool-use'], { input: JSON.stringify(payload), cwd, env: hookEnv({ PIPELINE_RUN_DIR: runDir }) })` from `tests/helpers/hook-event.js`."
- `hook-event-in-process-tests` rule 2: "A function only hook events reach takes `env` with no default and throws `TypeError` without it: `ctxLib.assertEnvObject` (`plugin/bin/lib/hooks/context.js`) in the hook modules"
- `hook-event-in-process-tests` rule 5: "Point `TMPDIR` (`TEMP` on Windows) and `HOME` in the passed env at directories in the test's fixture and assert where each file landed"
- `hook-event-in-process-tests` rule 7: "**Keep both guards green by fixing, never by widening.** `tests/hooks-event-env-conformance.test.js` scans each module in `EVENT_MODULES` for `process.env` and `process.cwd()` (Scan A)"
- `shell-scanner-bash-differential`: "Run every case you add or change under `/bin/bash` (3.2, macOS) and a bash 5 (`/opt/homebrew/bin/bash` here)." and "Never derive an expected target from the scanner's own output or from memory of the bash manual."
- `shell-scanner-bash-differential`: "Before the final review, replay the recorded Bash commands from the local transcript store (`$CLAUDE_CONFIG_DIR/projects`, else `~/.claude/projects`, the store `tools/guard-refusals.js` reads) through the consumer's throwing inner function (`judgeOrThrow`), never its catching wrapper, which turns a throw into a silent allow."
- `shell-scanner-bash-differential` Project Conventions: "A new guarded program word or parser needs its own line in the differential corpus in `tests/hooks-bash-prefilter.test.js` (`docs/hooks.md`, #3092)."
- `regex-scan-linearity`: "Wall-clock budgets live in `perf/{name}-linearity.test.js`, run by `npm run test:perf`, never by `npm test`." and "Assert the verdict as well as the time".
- `hooks-js-verb-registration`: does not apply. `permission-denied` is a hook event (`EVENTS`/`EVENT_MODULES`), not a `VERBS` entry.

## Planning Decisions

Carried from the spec:

- Criterion 11's skip-path assertion uses `ls -la` and `echo hi`; `git status` stays on the full path for the git guards.
- No `permission_mode`, or a value not in the modes constant: the call is left as typed and logged `unrouted` with reason `unknown-mode` (maintainer-delegated decision, 2026-12-05). Release one's acceptance check records whether the field is present in each mode.

Settled here (each spec "Red-team … settle at planning" item):

1. **Declared-words cache.** Field `declaredWords` in the session file: an object keyed by the canonical checkout root (`canonicalRealpath`), each value `{ decl: "<root>/.claude-tweaks/verify-scope.json", mtimeMs: number|null, size: number|null, words: string[] }` (`words` = the first word of every declared `run`; `[]` when the declaration is absent, declined or invalid; `mtimeMs`/`size` null when the file is missing). Filled and refreshed only by `routeBash` after `decide` read that checkout's declaration (`decide` returns the entry as `declared`), written only when it differs. Session start writes `declaredWords: {}` and never clears an existing map. **Prefilter reading:** it sends the call to the full handler (a cache miss) when the payload has no `session_id`, the session file is missing or not JSON or has no `declaredWords`, no key equals `checkoutRoot(cwd)` (the nearest `.git` ancestor of the payload `cwd`, canonical — an ancestor key further up, such as the main checkout's entry over a linked worktree nested under `<main>/.claude/worktrees/`, is a miss), that entry's `decl` `lstat` gives a different `mtimeMs` or `size` (or appeared/disappeared), or the command holds a `cd` or `pushd` word (a checkout reached by `cd` may be uncached). (Amended at plan review.) On a hit it tests the command's words against the known trigger words plus the union of every entry's `words`. The differential test covers each miss row.
2. **Combined behaviour with `tools/direct-test-run-guard.js` until it stands down.** Both hooks see the typed call; neither sees the other's answer. A deny from either blocks the call (the harness applies deny over any rewrite), so a multi-file `node --test` the repo hook denies stays denied even when this hook routes it. In claude-tweaks no `testRuns` key exists until #6634, so in release one this hook only logs `unrouted` lines there (step 8), including for calls the repo hook denies: that over-count is accepted and named in `docs/hooks.md`. #6634 ("claude-tweaks declares its test runs") teaches the repo hook to call `decide` and stand down on `route`/`refuse`/`bypass`; #6640 deletes it. Changing or removing that interim, or the `decide` contract it reads, is a contract change (expand-contract).
3. **Step 4 insertion point.** `decide` runs its steps as an ordered array `STEPS` (bypass, checkout, scan, wrapper refusal, script refusal, route, notice). Release two inserts the `ct-whole-suite` refusal between scan and wrapper refusal; it acts only on a segment whose program is `ct-whole-suite` and can preempt steps 5–8 only for that segment (no declared command is `ct-whole-suite`). Today a `ct-whole-suite` line is left alone with no log, pinned by a test, so the insertion changes no other call's outcome.
4. **Non-literal `cd`.** The checkout is unknown (reason `checkout-unknown`) when a segment holding a declared or runner command is reached after: `cd "$VAR"` / `cd $X`, `cd $(…)` or backticks, `cd -`, a bare `cd`, `cd ~…`, a glob target, any `pushd`/`popd`, a target that does not resolve to an existing directory, a walk that visits the segment under cwds in two different checkouts (`&&`/`||` branches, a `case`, the `CWD_SET_CAP` collapse), or an `effCwd` of `null`. A literal path through a symlink is resolved with `canonicalRealpath` and counts as known.
5. **Script path resolution.** The script word is resolved against the segment's effective cwd (after `cd`), then `canonicalRealpath`; "outside the checkout" is `!isPathContained(real, checkoutRootReal, { orEqual: true })`. Interpreter set (first non-option operand is the script): `sh`, `bash`, `zsh`, `dash`, `node`, `python`, `python3`, `source`, `.`; `node -e/-p` and `<shell> -c` have no script operand. A program word holding `/` is the script itself: with a `.sh/.bash/.zsh/.js/.mjs/.cjs/.py` extension it is read; without one its first 256 bytes must start `#!`, else it is not read. At most 262144 bytes (stat first); unreadable, missing, larger or not a regular file: allowed, nothing logged. A nested `source`, `cd` or `exec` inside the script is not followed. Match rule: some declared `run`'s words appear whole-word, separated by spaces/tabs, starting after a line start, whitespace, `'`, `"`, `` ` ``, `(`, `;`, `&` or `|`, and not directly preceded (spaces/tabs skipped) by `ct-test-run --`. Scan with `indexOf`, linear in the text.
6. **Unknown/absent `permission_mode`:** leave + `unrouted`, reason `unknown-mode` (spec decision, above).
7. **PermissionDenied.** Channel and text: `{ systemMessage: DENIED_LINE, hookSpecificOutput: { hookEventName: 'PermissionDenied', retry: true } }`, `DENIED_LINE` = `claude-tweaks: auto mode denied a routed test run (ct-test-run), so test runs are not routed in this session. Type the command again.` A denial is a routed call's when `tool_name` is `Bash` and the command holds `ct-test-run -- ` or `decide` on the same payload returns `route` — evaluated with `permission_mode` defaulted to `auto` when the payload carries none (the event fires only in auto mode; amended at plan review, so an absent field never reads as `unknown-mode` here). **Negative case:** a denial of any other command (not routed, refused, bypass or leave) changes nothing and prints nothing; tested as planning criterion P1. Off is permanent for the session: nothing sets `on` again, and session start (also on resume/compact) keeps an existing `off`. The line prints only on the on → off transition. No session file: the handler writes one with `routing: "off"`; no `session_id`: it prints nothing and returns `{}`. The payload's `reason` is kept as `deniedReason` (cut at 200 characters).
8. **PATH fallback.** No absolute-path fallback: an absolute `ct-test-run` path would not match `Bash(ct-test-run:*)` and would prompt in every mode that asks. At run time the failure hook turns routing off on `command not found` and the agent retypes. If release one's check (Task 11) finds the name unresolved in a foreground, background or subagent shell, the build stops `BLOCKED` and does not merge.
9. **Multi-hook `updatedInput`.** The plugin emits one `updatedInput` per call: the route rewrite first, then `guardRewriteOutput` applied to the routed command (one combined `command`). How the harness merges `updatedInput` from several hooks is not in hand: Task 3 Step 1 reads code.claude.com/docs/en/hooks for it and records what it says in `docs/hooks.md`; Task 11 runs the double-hook case live (a deny beside a rewrite, and two rewrites) and records which answer applied (planning criterion P2). Downgrade flagged: until Task 11 runs, the merge rule is documentation-only.
10. **Rewrite placement.** The walker gives tokens, not offsets, so `decide` finds each routed segment's program word in the typed text with a quote-aware lexer that marks command-position word starts, maps them in order to the walker's non-repeat segments with that program word, and requires equal counts. It then re-walks the rewritten line and accepts it only when every segment's tokens equal the original's with `ct-test-run`, `--` inserted before each routed command and nothing else changed. Any mismatch, a throw, a token with a stray (`x`) span kind, an unterminated heredoc or a line over 65536 characters: leave + `unrouted`, reason `unread-line` (scan) or `rewrite-unverified` (placement).
11. **Settings files.** The checkout the command runs in: `<root>/.claude/settings.json`, `<root>/.claude/settings.local.json`; the user's: `<CLAUDE_CONFIG_DIR>/settings.json` when set, else `<homeDir()>/.claude/settings.json`. "Holds the rule" = `Array.isArray(json.permissions.allow) && json.permissions.allow.includes('Bash(ct-test-run:*)')`; missing or non-JSON = no rule. Residual: a rule only in another checkout's settings may leave the harness to deny a routed call; the PermissionDenied recovery (Decision 7) turns routing off.
12. **Reasons vocabulary** (exported `REASONS`): unrouted `unread-line`, `checkout-unknown`, `routing-off`, `no-permission-rule`, `unknown-mode`, `not-declared`, `rewrite-unverified`, `invalid-declaration` (amended at plan review: `readTestRuns` returned `invalid` — a declared-looking or runner call is left as typed and logged with this reason, never routed or refused); refused `wrapper`, `script`; bypass `bypass`. **Spelling:** declared command → its `run`; runner notice → the words from the program word through the runner word, plus one following word matching `^[a-z][a-z:-]*$`; bypass → the command after `CT_TEST_RUN_DIRECT=1 `; every spelling cut at 80 characters.
13. **Session file races.** Every write is read-modify-write through `writeFileAtomic` and never turns `off` into `on`; a lost `off` (two writers within one rename) costs one more failed routed call, after which the failure hook writes `off` again.

Planning criteria added (red-team): **P1** a `PermissionDenied` payload for a command that is not routed leaves `routing: "on"` and prints nothing; **P2** the double-hook case is run and recorded in Task 11.

## Waivers

- Waived tools/direct-test-run-guard.js: not changed by this part (spec Non-Goal); #6634 teaches it to stand down.
- Waived .claude/settings.json: read by `holdsRule` at run time in the checkout a command runs in, never edited here.
- Waived .claude/settings.local.json: read by `holdsRule` at run time, never edited here.
- Waived x.sh: an example script name in the spec's red-team text, not a file.
- Waived docs/superpowers/specs/2026-12-05-local-machine-cost-in-every-repository/design.md: the order's design, read as the source of the rules; not edited.
- Waived docs/superpowers/specs/2026-12-05-local-machine-cost-in-every-repository/storyboard.md: source of the refusal texts; not edited.
- Waived docs/superpowers/specs/2026-12-05-local-machine-cost-in-every-repository/notes-round-1.md: design review notes; not edited.
- Waived docs/superpowers/specs/2026-12-05-local-machine-cost-in-every-repository/notes-round-2.md: design review notes; not edited.
- Waived docs/superpowers/specs/2026-12-05-local-machine-cost-in-every-repository/notes-round-4.md: design review notes; not edited.

## Review Focus

- A routed call inside a linked worktree: both rewrites apply to one command (`cd <cwd> && npm test` → `ct-test-run -- npm test`) — Task 3 test "routed call gets the guard rewrite too".
- A declared word that is only an argument (`git commit -m "fix npm test"`, `grep -rn "npm test" docs/`, `echo npm test`) is never rewritten or logged — Task 1 test "argument words are untouched".
- Re-routing an already routed line is a no-op (`ct-test-run -- npm test` stays as typed, no log) — Task 1 test "idempotent".
- A refusal's printed command, typed back, is routed or bypassed, never refused again — Task 2 test "printed commands pass".
- zsh reads the rewritten line the same as bash — Task 2 Step 5 bash 3.2 / bash 5 / zsh equivalence over every rewrite row.

---

### Task 1: Decision core — session file, modes, rule, route, leave, bypass, notice

**Role:** judgment
**Review risk:** high

**Files:**
- Create: `plugin/bin/lib/hooks/test-route.js`
- Test: `tests/bin-lib/hooks/test-route.test.js`
- Modify: `tests/hooks-event-env-conformance.test.js` (add `plugin/bin/lib/hooks/test-route.js` to `EVENT_MODULES` with all-zero `FLOORS`)

**Interfaces:**
- Consumes: `forEachShellSegment(command, cwd, handler, opts)` (`git-command.js`); `readTestRuns(root)`, `matchCommand(commands, words)`, `splitWords` (`declared.js`); `envTmpdir(env)` (`session-tmp.js`); `canonicalRealpath`, `lstatType` (`path-guard`); `isPathContained` (`shared-primitives.js`); `writeFileAtomic` (`atomic-write.js`).
- Produces:
  - `sessionFilePath(sessionId: string, env: object) -> string|null` — `null` for an empty or invalid id (`resolveSessionId`).
  - `readSession(sessionId, env) -> object|null` (missing/bad JSON → `null`); `writeSession(sessionId, env, patch: object) -> boolean` (read-modify-write, never `off`→`on`, `false` on any failure).
  - `PERMISSION_MODES` — frozen `{ default: { routes: 'always', known: 'docs' }, acceptEdits: { routes: 'always', known: 'docs' }, plan: { routes: 'always', known: 'docs' }, bypassPermissions: { routes: 'always', known: 'observed' }, auto: { routes: 'with-rule', known: 'docs' }, dontAsk: { routes: 'with-rule', known: 'docs' } }`.
  - `RULE = 'Bash(ct-test-run:*)'`; `holdsRule(root: string, { env, homeDir, readFile }) -> boolean`.
  - `REASONS` (Planning Decision 12); `TRIGGER_WORDS` — frozen array: `vitest jest mocha pytest node cargo go npx npm pnpm yarn bunx ct-test-run CT_TEST_RUN_DIRECT sh bash zsh dash python python3 source .`.
  - `decide(payload, deps) -> { action, command?, reason?, spelling?, message?, worktree?, declared? }`; `deps = { env (required), homeDir: () => string, session: object|null, readTestRuns?, readFile?(abs, maxBytes) -> string|null, realpath?, checkoutRoot?(dir) -> string|null, pathImpl? }`. `checkoutRoot` default: fs-only walk up to the nearest `.git` entry (file or directory), any non-ENOENT error → `null`.

- [ ] **Step 1: Write the failing tests** in `tests/bin-lib/hooks/test-route.test.js`. Fixtures: a temp checkout with a `.git` directory and `.claude-tweaks/verify-scope.json` declaring `testRuns: { commands: [{ run: 'npm test' }], files: ['tests/**/*.test.js'], ignore: ['npx vitest --version'] }`, a `sub/` folder, `env = { TMPDIR: <fixture tmp>, HOME: <fixture home> }`, payload `{ tool_name: 'Bash', tool_input: { command, description: 'd', timeout: 5000 }, cwd: root, session_id: 's1', permission_mode: 'default' }`. Tests (names carry the ids):
  - `AC1.1: npm test tests/a.test.js routes to ct-test-run -- npm test tests/a.test.js` — `decide` returns `{ action: 'route', command: 'ct-test-run -- npm test tests/a.test.js' }` and no `permissionDecision` key anywhere in the result.
  - `AC2.1: cd sub && npm test x; echo done routes only the test command` — `command === 'cd sub && ct-test-run -- npm test x; echo done'`.
  - `AC2.2: a declared command in a for body and in a subshell is routed in place` — `for f in a b; do npm test $f; done` → `for f in a b; do ct-test-run -- npm test $f; done`; `(npm test a)` → `(ct-test-run -- npm test a)`; `CI=1 npm test -- a` → `CI=1 ct-test-run -- npm test -- a`.
  - `AC3.1: CT_TEST_RUN_DIRECT=1 npm test is a bypass` — `{ action: 'bypass', reason: 'bypass', spelling: 'npm test' }`.
  - `AC6.1: auto mode with no rule leaves the call and reports no-permission-rule` — `{ action: 'leave', reason: 'no-permission-rule', spelling: 'npm test' }`; same for `dontAsk`.
  - `AC6.2: the rule in any one of the three files routes in auto mode` — three cases, rule in repo `settings.json`, repo `settings.local.json`, user file.
  - `AC6.3: default mode routes with and without the rule` — and `acceptEdits`, `plan`, `bypassPermissions` route without it.
  - `unknown or absent permission_mode leaves the call with unknown-mode` — `permission_mode` deleted, and `'yolo'`.
  - `AC7.1: npx vitest run is noticed with its spelling` — `{ action: 'leave', reason: 'not-declared', spelling: 'npx vitest run' }`.
  - `AC7.2: a spelling matching an ignore entry logs nothing` — `npx vitest --version` → `{ action: 'leave' }` with no `reason`.
  - `AC7.3: testRuns false logs nothing` — declined declaration, `npx vitest run` and `npm test` → `{ action: 'leave' }`, no `reason`.
  - `AC8.1: a verify declaration with no testRuns key notices a runner and never routes` — `npm test` and `node --test a.test.js` → `leave` with `not-declared`; no `route`, no `refuse`.
  - `AC10.1: a line the scanner cannot read to its end is left and reported unread-line` — `npm test "unterminated`, a line of 65537 characters → `{ action: 'leave', reason: 'unread-line' }`.
  - `AC14.1: the exact allow string counts in each file`; `AC14.2: Bash(ct-test-run *), Bash(*) and the string under deny do not count`; `AC14.3: CLAUDE_CONFIG_DIR moves the user file` — `holdsRule` direct cases, plus a malformed-JSON file → `false`.
  - `routing off leaves a declared call with routing-off` — `session: { routing: 'off' }`.
  - `an invalid declaration leaves a runner call with invalid-declaration` — fixture `verify-scope.json` holding bad JSON, and one failing validation; `npm test` and `npx vitest run` → `{ action: 'leave', reason: 'invalid-declaration' }`; `ls -la` → `{ action: 'leave' }`, no `reason`.
  - `non-literal cd leaves the call with checkout-unknown` — one row per Planning Decision 4 shape (`cd "$D" && npm test`, `cd $(pwd) && npm test`, `cd - && npm test`, `cd && npm test`, `cd ~/x && npm test`, `cd su* && npm test`, `pushd sub && npm test`, `cd nope && npm test`).
  - `argument words are untouched` — `git commit -m "fix npm test"`, `grep -rn "npm test" docs/`, `echo npm test` → `{ action: 'leave' }`, no `reason`.
  - `idempotent: a routed line is left as typed` — `decide` on every `route` output above returns `leave` with no `reason`.
  - `a ct-whole-suite line is left alone (step 4 is release two)` — `ct-whole-suite -- npm test` → `leave`, no `reason`.
  - `decide reads no process.env` — `deps.env` missing → throws `TypeError`.
  - `the session file lives under envTmpdir and off is sticky` — `sessionFilePath('s1', env)` equals `path.join(env.TMPDIR, 'claude-tweaks-test-route-s1.json')`; `writeSession` with `{ routing: 'off' }` then `{ routing: 'on' }` reads back `off`.
  - `declared returns the cache entry` — after a declared read, `result.declared` is `{ root, decl, mtimeMs, size, words: ['npm'] }` with `root` canonical.
  - `the modes constant lists six modes and marks bypassPermissions observed` — `Object.keys(PERMISSION_MODES).sort()` and `PERMISSION_MODES.bypassPermissions.known === 'observed'`.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test tests/bin-lib/hooks/test-route.test.js`
Expected: FAIL with `Cannot find module '../../../plugin/bin/lib/hooks/test-route'`.

- [ ] **Step 3: Implement `test-route.js`** with the Interfaces above, the `STEPS` array of Planning Decision 3, the placement-and-re-walk proof of Decision 10, the cd rules of Decision 4 and the settings rule of Decision 11. Module header states: the decline-on-doubt rule, that `decide` never emits a permission decision, the modes' provenance (`bypassPermissions` observed in `docs/reference/pretooluse-agent-tool-probe.md`; the others from Claude Code's documentation; release one's acceptance check moves a mode it finds wrong), and the `lost`-cwd reading (Decision 4). Add the module to `EVENT_MODULES` and `FLOORS` (all five call names `0`) in `tests/hooks-event-env-conformance.test.js`.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `node --test tests/bin-lib/hooks/test-route.test.js tests/hooks-event-env-conformance.test.js`
Expected: PASS.

- [ ] **Step 5: Revert check.** In a scratch copy, delete the re-walk comparison and confirm `idempotent` or a placement row goes red; restore. Delete the `ignore` filter and confirm `AC7.2` goes red; restore.

- [ ] **Step 6: Commit** `git -C "<worktree>" add plugin/bin/lib/hooks/test-route.js tests/bin-lib/hooks/test-route.test.js tests/hooks-event-env-conformance.test.js` then `git -C "<worktree>" commit -m "Add the test-route decision — route, leave, bypass and notice typed test calls (refs #6630)"`.

### Task 2: Refusals — wrappers and scripts, and the repository hook's shapes

**Role:** judgment
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/hooks/test-route.js`
- Test: `tests/bin-lib/hooks/test-route.test.js`
- Create: `tests/bin-lib/hooks/test-route-repo-shapes.test.js`

**Interfaces:**
- Consumes: Task 1's `decide` and its `deps`.
- Produces: `decide` returns `{ action: 'refuse', reason: 'wrapper' | 'script', spelling: <declared run>, message: <deny text> }`. `WRAPPER_TEXT(run, wrapper, typed)` and `SCRIPT_TEXT(scriptPath, run)` build the storyboard texts below.

Deny texts (storyboard Scene 2, display wraps joined with spaces, at most 200 characters of the typed command reprinted):

```
claude-tweaks: this call starts the declared test command `<run>` from inside `<wrapper>`, where it cannot be routed. Type the test command on its own:

<the wrapped command as typed>
```

```
claude-tweaks: <script path> starts the declared test command `<run>` itself, where it takes no test slot and nothing records what it costs. Start each run through the entry inside the script:

ct-test-run -- <run> <file>

Not a test run? Start the call with CT_TEST_RUN_DIRECT=1. The call then runs as typed and is written to the cost log as a bypass.
```

- [ ] **Step 1: Write the failing tests** in `tests/bin-lib/hooks/test-route.test.js`:
  - `AC4.1: timeout, bash -c and xargs around a declared command are refused with the command to type` — `timeout 60 npm test`, `bash -c "npm test"`, `xargs npm test` each → `{ action: 'refuse', reason: 'wrapper', spelling: 'npm test' }` and `message` ends with `\n\nnpm test`; `sh -c`, `time`, `nice -n 5`, `env FOO=1` likewise.
  - `AC5.1: a script outside the checkout that starts npm test is refused with the line to use inside it` — script in a second temp dir, called as `bash <abs>`, `node <abs>.js`, `<abs>.sh`, `cd <dir> && bash ./s.sh`; `message` contains `ct-test-run -- npm test <file>` and `CT_TEST_RUN_DIRECT=1`.
  - `AC5.2: the same script holding ct-test-run -- npm test is allowed` — `{ action: 'leave' }`, no `reason`.
  - `AC5.3: a script over 256 KB or unreadable is allowed` — 262145 bytes; a missing path; a directory; an extensionless file with no `#!` → `leave`, no `reason`.
  - `a script inside the checkout is never read` — `bash scripts/s.sh` holding `npm test` → `leave`.
  - `printed commands pass` — each refusal's printed command fed back through `decide` returns `route` (wrapper) or, prefixed with `CT_TEST_RUN_DIRECT=1 `, `bypass` (script).
  - `a nested source in a script is not followed` — script A sources script B that holds `npm test` → `leave`.
- In `tests/bin-lib/hooks/test-route-repo-shapes.test.js`: `AC12.1: every repo-hook shape naming a declared command is routed, refused or left as the design says` — a table of rows copied from `tests/direct-test-run-guard.test.js` (its classifier rows `ALLOW_ROWS` and the deny rows above them, the `DENIED_PREFIXES` rows, the script-scan rows `SCAN_RULE_ROWS`/`JS_ROWS` whose text holds `node --test`, the `evals/` exemption rows at lines 223 and 535, and the win32 rows at 382 and 412 run with `pathImpl: path.win32`), against a fixture declaring `run: 'node --test'`. Each row's expected `action` is written from the design's steps, not from `decide`'s output: plain or looped run → `route` (the `evals/` rows route too: the design has no `evals` exemption, `ct-test-run` judges the files); behind `timeout`/`time`/`nice`/`env`/`xargs`/`bash -c`/`sh -c` → `refuse`; behind `sudo`/`nohup`/`parallel`/`find -exec` → `leave`; a script outside the checkout → `refuse`; inside → `leave`. Assert the row count is at least 40 so the table cannot silently shrink.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test tests/bin-lib/hooks/test-route.test.js tests/bin-lib/hooks/test-route-repo-shapes.test.js`
Expected: FAIL — `AC4.1` and `AC5.1` get `action: 'leave'` (Task 1 has no wrapper or script step).

- [ ] **Step 3: Implement the wrapper and script steps** in `STEPS` (Planning Decision 5 for paths and the match rule; option skipping for `timeout` / `nice` / `env` as in `tools/direct-test-run-guard.js`'s `PREFIX_OPTIONS`, `bash -c`/`sh -c` text walked with the same scanner to depth 3). Script reads go through `deps.readFile(abs, 262144)`.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `node --test tests/bin-lib/hooks/test-route.test.js tests/bin-lib/hooks/test-route-repo-shapes.test.js`
Expected: PASS.

- [ ] **Step 5: Verify every rewrite under real shells.** A scratchpad node script runs each `route` row of both test files, original and rewritten, under `/bin/bash`, `/opt/homebrew/bin/bash` and `zsh` through the `shell-scanner-bash-differential` skill's Bounded bash verdict driver, with `npm`, `node` and `ct-test-run` as logging stubs (`ct-test-run` stub runs `"$@"` after `--`) in a stub dir that is the whole `PATH`; the stub logs must be equal. Write the output to `$PIPELINE_RUN_DIR/evidence/test-route-shells.txt` (`mkdir -p` first) and log one `decisions.md` entry via `node "${CLAUDE_PLUGIN_ROOT}/bin/log-decision.js" --run "$PIPELINE_RUN_DIR" --section "/build" --status AUTO --step "AC evidence" --text-file <file>` naming AC1.1/AC2.1/AC2.2, the command and the counts.

- [ ] **Step 6: Replay recorded commands.** A scratchpad script reads every Bash command in `$CLAUDE_CONFIG_DIR/projects` (else `~/.claude/projects`) and runs `decide` with a throwing wrapper removed (call the inner step functions so a throw counts), against a fixture declaring `npm test`, `npx vitest run` and `node --test`. Record counts of route/refuse/leave/throws, an independent regex count of lines holding those words, and 20 sampled `refuse` and `route` outputs; every `route` output is re-fed and must be `leave`. Evidence to `$PIPELINE_RUN_DIR/evidence/test-route-replay.txt` and one `decisions.md` entry as in Step 5. Any throw or false refuse is fixed and pinned as a row before continuing.

- [ ] **Step 7: Commit** the three files: `git -C "<worktree>" commit -m "Refuse wrapped and scripted test commands in test-route (refs #6630)"`.

### Task 3: Wire routing into the Bash PreToolUse handler

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/hooks/pre-tool-use.js` (`run()` and `withGuardRewrite`, lines 2658-2706; the `deps` comment above `run`)
- Modify: `plugin/bin/lib/hooks/test-route.js` (add `routeBash`)
- Create: `tests/bin-lib/hooks/test-route-hook.test.js`

**Interfaces:**
- Consumes: Task 1 `decide`, `readSession`, `writeSession`; `appendRunLine` (`log.js`); `commonDirFor` (`totals.js`); `resolvePluginVersion(env)` (`plugin-version.js`); `guardRewriteOutput(input, rewrite)` (`guard-rewrite.js`).
- Produces: `routeBash(ctx, deps?) -> decideResult|null` — reads the session by `ctx.input.session_id`, writes `{ v: 1, pluginRoot: env.CLAUDE_PLUGIN_ROOT, build, routing: 'on', declaredWords: {} }` when none exists, calls `decide` (or `deps.decide`), merges `result.declared` into `declaredWords` when changed, appends the cost line for `bypass`, `refuse` and a `leave` that carries a `reason`, and returns the result; `null` on any throw. `pre-tool-use.js`'s `run(ctx, deps)` accepts `deps.testRoute` (`{ decide?, routeBash? }`).

- [ ] **Step 1: Write the failing tests** in `tests/bin-lib/hooks/test-route-hook.test.js`, all through `runHookCli(['pre-tool-use'], { input, cwd, env: hookEnv({ TMPDIR, HOME, CLAUDE_PLUGIN_ROOT }) })`, fixture checkout as in Task 1 (with a `.git` directory so `commonDirFor` resolves), the cost log read with `readLines`:
  - `AC1.1 end to end: the hook prints updatedInput with every other field kept and no permissionDecision` — `JSON.parse(stdout).hookSpecificOutput` deep-equals `{ hookEventName: 'PreToolUse', updatedInput: { command: 'ct-test-run -- npm test tests/a.test.js', description: 'd', timeout: 5000 } }`.
  - `AC3.1 end to end: a bypass writes one bypass line` — one cost line `{ v: 1, tool: 'hook', event: 'bypass', reason: 'bypass', spelling: 'npm test', worktree: <canonical root> }`; stdout has no `updatedInput`.
  - `AC7.1 end to end: an unrouted line carries reason, spelling and worktree` — `npx vitest run` writes `event: 'unrouted'`, `reason: 'not-declared'`, `spelling: 'npx vitest run'`.
  - `a refusal is a deny with the message and one refused line` — `deps.testRoute.decide` stub returns `{ action: 'refuse', reason: 'wrapper', spelling: 'npm test', message: 'M', worktree: root }`; stdout `permissionDecision: 'deny'`, `permissionDecisionReason: 'M'`; one `refused` line.
  - `a deny from another gate wins over a rewrite and logs nothing` — `worktree-always` fixture (`policy.yml`) from the main checkout with `npm test > out.txt`: stdout is the existing deny, no `updatedInput`, no cost line.
  - `routed call gets the guard rewrite too` — linked worktree fixture, `cd <wt> && npm test` → `updatedInput.command === 'ct-test-run -- npm test'`.
  - `the hook writes the session file when a session has none` — file at `<TMPDIR>/claude-tweaks-test-route-s1.json` with `routing: 'on'`, `pluginRoot`, `build`, and `declaredWords[<root>].words` deep-equal `['npm']`.
  - `AC10.2: the hook exits 0 on garbage stdin` — input `'%%%'` and `'{"tool_name":"Bash","tool_input":{"command":7}}'`: code 0, stdout empty or JSON.
  - `a load fault in test-route costs only routing` — `deps.testRoute.routeBash` throws: the existing deny for a `worktree-always` write still prints.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test tests/bin-lib/hooks/test-route-hook.test.js`
Expected: FAIL — stdout has no `updatedInput` for `npm test` (no routing wired).

- [ ] **Step 3: Premise read.** Read code.claude.com/docs/en/hooks for (a) how several hooks' `updatedInput` on one call combine, (b) `PostToolUseFailure` output fields, (c) the `PermissionDenied` payload and output fields (`retry`, `systemMessage`). Write the three answers, with the doc's wording, into `$PIPELINE_RUN_DIR/evidence/hook-docs.txt` and one `decisions.md` entry. If (b) or (c) contradicts Planning Decision 7's channel, change the channel in Tasks 6 and 7 and say so in the entry.

- [ ] **Step 4: Implement.** In `pre-tool-use.js`, replace the two `withGuardRewrite(ctx, …)` returns in `run()` with `withRouting(ctx, out, deps)`: an outcome holding `hookSpecificOutput` is returned unchanged; otherwise `require('./test-route')` inside a `try` (a fault falls back to `withGuardRewrite`), call `routeBash`; `refuse` → `denyResult(message)` merged into `out.json` (systemMessage notes kept); `route` → `guardRewriteOutput({ ...ctx.input, tool_input: { ...toolInput, command: routed } })` or, when it returns `null`, `{ hookEventName: 'PreToolUse', updatedInput: { ...toolInput, command: routed } }`; else `withGuardRewrite(ctx, out)`. Implement `routeBash` in `test-route.js`.

Proof(auth): test "AC1.1 end to end" in tests/bin-lib/hooks/test-route-hook.test.js deep-equals hookSpecificOutput to exactly { hookEventName, updatedInput } with no permissionDecision key, and Task 1's "AC14.2" proves only the exact string Bash(ct-test-run:*) under permissions.allow counts as the rule (Bash(ct-test-run *), Bash(*) and a deny entry do not), so auto mode without that exact rule never gets a rewrite.
Proof(public-contract): Task 1 tests assert module.exports of plugin/bin/lib/hooks/test-route.js holds decide and sessionFilePath, that decide's action is one of route/refuse/bypass/leave in every row, and "AC3.1 end to end" plus "AC7.1 end to end" assert the cost-log line fields v, at, tool: 'hook', event, worktree, reason, spelling that #6631's totals.js and notice.js read.

- [ ] **Step 5: Run the tests to verify they pass**

Run: `node --test tests/bin-lib/hooks/test-route-hook.test.js tests/hooks-pre-tool-use.test.js tests/bin-lib/hooks/guard-rewrite.test.js`
Expected: PASS.

- [ ] **Step 6: Commit** the three files: `git -C "<worktree>" commit -m "Route declared test commands from the Bash PreToolUse handler (refs #6630)"`.

### Task 4: Widen the prefilter for test calls, with the declared-words cache

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/hooks/bash-prefilter.js` (`shouldRunFull`, `earlyGate` gains `deps.env`, default `process.env`, used only for `envTmpdir`)
- Modify: `plugin/bin/lib/hooks/test-route.js` (export `mayStartTest(input, { env, lstat }) -> boolean`)
- Test: `tests/hooks-bash-prefilter.test.js`

**Interfaces:**
- Consumes: Task 1 `TRIGGER_WORDS`, `readSession`; `commandWords` (`bash-prefilter.js`).
- Produces: `mayStartTest(input, { env, lstat? }) -> boolean` — true on any trigger word, a `cd`/`pushd` word, a segment program word holding `/` (split the command on `;`, `&`, `|`, `(`, `)`, newline and backtick, skip assignments and the reserved words `! if then else elif while until do time {`), a cached declared word, or any cache miss (Planning Decision 1). `shouldRunFull('pre-tool-use', input)` ORs it in.

- [ ] **Step 1: Write the failing tests** in `tests/hooks-bash-prefilter.test.js`:
  - `AC11.1: every command decide acts on or logs takes the full path` — a `TEST_ROUTE_CORPUS` (every command of Task 1 and Task 2's tests plus `make test` under a fixture declaring `run: 'make test'`, `./scratch.sh`, `/tmp/x.sh`, `source /tmp/x.sh`) run through `decide`; for each where `action !== 'leave'` or a `reason` is set, `shouldRunFull('pre-tool-use', …)` with the matching session file is `true`.
  - `AC11.1: a call that starts no test takes the skip path` — `ls -la`, `echo hi` with a fresh cache hit → `false`.
  - `the cache is read and each miss sends the call full` — `make test`: cached `words: ['make']` → `true`; no `session_id`, no file, bad JSON, `cwd` outside every key, `cwd` in a linked worktree nested under a cached main checkout (`<main>/.claude/worktrees/w` with its own `.git` file; only the main root cached) → `true`, declaration mtime changed, declaration created after an absent entry, `cd sub && make test` → `true`; `make build` with `words: []` and a hit → `false`.
  - `every trigger word is the sole trigger of some corpus command` — for each `TRIGGER_WORDS` entry a corpus line whose only trigger is that word.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test tests/hooks-bash-prefilter.test.js`
Expected: FAIL — `npm test tests/a.test.js` returns `false` from `shouldRunFull`.

- [ ] **Step 3: Implement** `mayStartTest` and the `shouldRunFull` OR. Keep the existing word scan and redirect check untouched.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `node --test tests/hooks-bash-prefilter.test.js tests/bin-lib/hooks/test-route.test.js`
Expected: PASS.

- [ ] **Step 5: Revert check.** Remove the `cd` miss rule in a scratch copy: `cd sub && make test` goes red; restore.

- [ ] **Step 6: Commit** the three files: `git -C "<worktree>" commit -m "Send possible test calls past the Bash prefilter (refs #6630)"`.

### Task 5: Session start writes the session file

**Role:** integration

**Files:**
- Modify: `plugin/bin/lib/hooks/session-start.js` (one `try { } catch { /* best-effort */ }` block after #6631's not-routed block near line 267; keep that block)
- Create: `tests/hooks-session-start-test-route.test.js`

**Interfaces:**
- Consumes: Task 1 `writeSession`, `readSession`; `resolvePluginVersion(env)`.
- Produces: the session file `{ v: 1, pluginRoot, build, routing: 'on', declaredWords: {} }` for a new session; an existing file keeps `routing`, `reason` and `declaredWords` and gets the current `pluginRoot`/`build`.

- [ ] **Step 1: Write the failing tests** via `runHookCli(['session-start'], { input, cwd, env: hookEnv({ TMPDIR, HOME, CLAUDE_PLUGIN_ROOT }), deps: { spawn: fakeSpawn } })`: `session start writes routing on with the plugin folder and build`; `a resumed session keeps routing off`; `a write failure leaves the rest of session-start's output intact` (TMPDIR points at a file).

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test tests/hooks-session-start-test-route.test.js`
Expected: FAIL — no file at `<TMPDIR>/claude-tweaks-test-route-<id>.json`.

- [ ] **Step 3: Implement** the block with `ctx.env` and `ctx.input.session_id`.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `node --test tests/hooks-session-start-test-route.test.js tests/hooks-session-start-not-routed.test.js`
Expected: PASS.

- [ ] **Step 5: Commit** the two files: `git -C "<worktree>" commit -m "Write the test-route session file at session start (refs #6630)"`.

### Task 6: Routing off when ct-test-run is not found

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/hooks/post-tool-use-failure.js` (and its header: it now surfaces one line)
- Modify: `plugin/bin/lib/hooks/bash-prefilter.js` (`earlyGate`'s failure branch)
- Test: `tests/hooks-post-tool-use-failure.test.js`
- Test: `tests/hooks-bash-prefilter.test.js`

**Interfaces:**
- Consumes: Task 1 `readSession`, `writeSession`, `decide`.
- Produces: `TEST_RUN_NOT_FOUND_RE = /(?:^|[\s:])ct-test-run: (?:command )?not found|command not found: ct-test-run(?:\s|$)/` and `NOT_FOUND_LINE = "claude-tweaks: ct-test-run was not found on this session's PATH, so test runs are not routed in this session. Type the command again."` exported from `post-tool-use-failure.js`; on a match it writes `{ routing: 'off', reason: 'not-found' }` and, only on the on → off transition, returns `{ exit: 0, json: { hookSpecificOutput: { hookEventName: 'PostToolUseFailure', additionalContext: NOT_FOUND_LINE } } }`. `failureCarriesRefusal(input) || failureIsMissingTestRun(input)` decides the early gate.

- [ ] **Step 1: Write the failing tests.** In `tests/hooks-post-tool-use-failure.test.js`: `AC9.1: command not found for ct-test-run turns routing off and prints the one line` (bash `bash: ct-test-run: command not found`, zsh `zsh: command not found: ct-test-run`, dash `sh: 1: ct-test-run: not found`; session file reads `routing: 'off'`; a second identical failure returns `{}`); `AC9.2: the next declared test call in that session is left and reported routing-off` (`decide` with the written session → `{ action: 'leave', reason: 'routing-off' }`); `an ordinary failure leaves routing on`. In `tests/hooks-bash-prefilter.test.js`: `earlyGate lets a ct-test-run not-found failure through` (`skip: false`) and an ordinary failure still skips.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test tests/hooks-post-tool-use-failure.test.js tests/hooks-bash-prefilter.test.js`
Expected: FAIL — `earlyGate` returns `skip: true` for the not-found error and the session file is never written.

- [ ] **Step 3: Implement** the matcher, the write and the early-gate OR; the existing refusal logging is unchanged and still returns `{}`.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `node --test tests/hooks-post-tool-use-failure.test.js tests/hooks-bash-prefilter.test.js tests/hooks-event-env.test.js`
Expected: PASS.

- [ ] **Step 5: Commit** the four files: `git -C "<worktree>" commit -m "Turn routing off when ct-test-run is not found (refs #6630)"`.

### Task 7: The PermissionDenied handler

**Role:** integration
**Review risk:** high

**Files:**
- Create: `plugin/bin/lib/hooks/permission-denied.js`
- Create: `tests/bin-lib/hooks/permission-denied.test.js`
- Modify: `tests/hooks-event-env-conformance.test.js` (add the module to `EVENT_MODULES` and all-zero `FLOORS`)

**Interfaces:**
- Consumes: Task 1 `readSession`, `writeSession`, `decide`; `ctxLib.requireEnv`.
- Produces: `run(ctx, deps?) -> {} | { exit: 0, json: { systemMessage: DENIED_LINE, hookSpecificOutput: { hookEventName: 'PermissionDenied', retry: true } } }`; exports `run`, `DENIED_LINE` (Planning Decision 7 text). `deps.decide` is a test seam.

- [ ] **Step 1: Write the failing tests** in `tests/bin-lib/hooks/permission-denied.test.js` (direct `run(ctx)` with `env: { TMPDIR, HOME }`): `a denial of a command holding ct-test-run -- turns routing off and prints the line`; `a denial whose decision is route does the same` (`deps.decide` stub returns `route`); `P1: a denial of a command that is not routed leaves routing on and prints nothing` (`ls -la`, and `npm test` with `deps.decide` returning `leave`); `a denial with no permission_mode and the typed tool_input matches as routed` (real `decide`, no stub: fixture checkout declaring `npm test`, the user settings file holding `Bash(ct-test-run:*)`, payload with no `permission_mode` and `tool_input.command: 'npm test'` → routing off and the line prints); `a second denial prints nothing`; `no session file: the handler writes one with routing off`; `no session_id: nothing is written or printed`; `a non-Bash denial is ignored`; `deniedReason keeps the payload reason cut at 200 characters`; `garbage input returns {}` (`ctx.input = {}`).

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test tests/bin-lib/hooks/permission-denied.test.js`
Expected: FAIL with `Cannot find module '../../../plugin/bin/lib/hooks/permission-denied'`.

- [ ] **Step 3: Implement** the handler; wrap the body in `try { } catch { }` returning `{}` (never break a session).

- [ ] **Step 4: Run the tests to verify they pass**

Run: `node --test tests/bin-lib/hooks/permission-denied.test.js tests/hooks-event-env-conformance.test.js`
Expected: PASS.

- [ ] **Step 5: Commit** the three files: `git -C "<worktree>" commit -m "Add the PermissionDenied handler that turns routing off (refs #6630)"`.

### Task 8: Register the PermissionDenied event

**Role:** integration

**Files:**
- Modify: `plugin/hooks/hooks.json` (a `PermissionDenied` group, matcher `Bash`, after `PostToolUseFailure`)
- Modify: `plugin/bin/hooks.js` (`EVENTS`: `'permission-denied'` after `'post-tool-use-failure'`; `EVENT_MODULES`: `'permission-denied': () => require('./lib/hooks/permission-denied')`)
- Test: `tests/hooks-launcher.test.js` (`HOOKS_JSON_ROWS` row `['PermissionDenied', 'Bash', 'permission-denied']` after the `PostToolUseFailure` row; add `permission-denied` to the "no node: the five other events are silent" loop)
- Test: `tests/hooks-help-guard.test.js` (the usage line's event list)

**Interfaces:**
- Consumes: Task 7 `permission-denied.js`.
- Produces: `hooks.js permission-denied` runs the handler with the event tail's `ctx`.

- [ ] **Step 1: Write the failing tests.** Update `HOOKS_JSON_ROWS`, the silent-events loop and the help-guard expected string (`…, post-tool-use-failure, permission-denied, subagent-stop, …`). Add to `tests/hooks-launcher.test.js`: `AC9.3: a PermissionDenied payload for a routed command turns routing off end to end` — `runHookCli(['permission-denied'], …)` with `tool_input.command: 'npm test'`, `permission_mode: 'auto'` and the rule in the fixture's settings (so the real `decide` returns `route`), then the session file reads `routing: 'off'` and stdout's `systemMessage` equals `DENIED_LINE`.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test tests/hooks-launcher.test.js tests/hooks-help-guard.test.js`
Expected: FAIL — `hooks.sh AC1.1` rows differ (no `PermissionDenied` group) and `permission-denied` is an unrecognized subcommand.

- [ ] **Step 3: Implement** the registration.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `node --test tests/hooks-launcher.test.js tests/hooks-help-guard.test.js tests/hooks-event-env-conformance.test.js tests/hooks-dispatcher.test.js`
Expected: PASS.

- [ ] **Step 5: Commit** the four files: `git -C "<worktree>" commit -m "Register the PermissionDenied hook event (refs #6630)"`.

### Task 9: Timing budgets — routed call and scan linearity

**Role:** integration

**Files:**
- Modify: `perf/hooks-prefilter.test.js`
- Create: `perf/test-route-linearity.test.js`

**Interfaces:**
- Consumes: Task 3 wiring, Task 4 prefilter, Task 1/2 `decide`.
- Produces: none.

- [ ] **Step 1: Write the timing tests.** In `perf/hooks-prefilter.test.js`: `AC11.2: a routed call through the launcher stays under the full path's absolute ceiling` — time `npm test a.test.js` in a declaring fixture (verdict asserted: stdout holds `ct-test-run -- npm test a.test.js`) beside the existing skip and full timings; keep `skipCost < fullCost / 2` with `ls -la` as the skip probe. In `perf/test-route-linearity.test.js` (header per `regex-scan-linearity`: record, not part of `npm test`, `Run with: npm run test:perf`): `decide` on `'npm test; '.repeat(20000)`, `'"'.repeat(200000)`, `'cd a && '.repeat(5000) + 'npm test'`, and a 262144-byte script of `npm tes` repeats, each with its verdict asserted and a budget of 2000 ms.

- [ ] **Step 2: Run the timing tests to verify they fail**

Run: `node --test perf/test-route-linearity.test.js`
Expected: FAIL only if a shape is super-linear; if it passes first time, revert check instead: in a scratch copy make the script matcher rescan from the start for every hit and confirm the 256 KB row goes over budget. Record which in the commit message.

- [ ] **Step 3: Fix** any super-linear shape found (cap or single scan position).

- [ ] **Step 4: Run the timing tests to verify they pass**

Run: `node --test perf/hooks-prefilter.test.js perf/test-route-linearity.test.js`
Expected: PASS.

- [ ] **Step 5: Commit** the two files: `git -C "<worktree>" commit -m "Add routed-call and test-route linearity budgets (refs #6630)"`.

### Task 10: Docs and the two skill lines

**Role:** integration

**Files:**
- Modify: `docs/hooks.md` (a "Test routing" bullet: steps, reasons, the session file, the combined behaviour with `tools/direct-test-run-guard.js`, the `updatedInput` merge rule read in Task 3; the Bash-prefilter bullet: the trigger words and cache; the Node launcher bullet's silent-events list gains `permission-denied`)
- Modify: `tests/hooks-launcher.test.js` (the `silent events` regex at line 903 follows the bullet)
- Modify: `plugin/skills/test/verification.md`
- Modify: `plugin/skills/build/SKILL.md`
- Modify: `plugin/skills/_shared/policy-schema-coverage.md` ("Where a relative target resolves" gets one sentence: test-route reads no `lost` marker; a segment visited under cwds in two checkouts, or an unknown cwd, leaves the call unrouted with `checkout-unknown`)

**Interfaces:**
- Consumes: names fixed in Tasks 1-8.
- Produces: none.

**Byte rail.** `plugin/skills/test/verification.md` is 52,500 bytes (`wc -c`), exactly `RAIL_BYTES` (52,500, `plugin/bin/lib/skill-audit/budgets.js`), and it holds no pointer to `test-runs.md`, so the rule goes in `verification.md` paid for by a cut of restatement in the same file. Insert, as its own paragraph directly after the **Foreground rule.** paragraph, the line `**Type a test command on its own**, not inside \`timeout\`, \`bash -c\` or a script, so the hook routes it through \`ct-test-run\`.` (127 bytes with its blank line). Cut from the Foreground rule paragraph ` — and a second attempt never starts while the first runs` (59 bytes; restates the paragraph's opening "never start a second attempt while one is running") and `; this repo's full \`npm test\` takes ~16 minutes on a Windows checkout` (69 bytes; this repository's timing evidence, no instruction). Net −1 byte: 52,499. Neither cut phrase is pinned (`git grep -n -F` over `tests` and `plugin`); `tests/pipelines-push-first-local-runs-conformance.test.js`'s Foreground pins are kept. `plugin/skills/build/SKILL.md` is 50,513 bytes, 1,987 under the rail (within 10%): the clause `, and type a test command on its own, not inside \`timeout\`, \`bash -c\` or a script` (about 85 bytes) is appended to the Working Directory Discipline sentence's "one plain command per Bash call" clause, leaving about 1,900 bytes of headroom; if a merge from main leaves it over the rail, cut restatement inside that blockquote, never the clause.

- [ ] **Step 1: Write the failing test** — update the `silent events` regex in `tests/hooks-launcher.test.js` to `` /`session-end`, `pre-compact`, `post-tool-use`, `post-tool-use-failure`, `permission-denied` and `subagent-stop` print nothing/ ``.

- [ ] **Step 2: Run the test to verify it fails**

Run: `node --test tests/hooks-launcher.test.js`
Expected: FAIL on the `silent events` pin.

- [ ] **Step 3: Edit** the five files as above.

- [ ] **Step 4: Verify** — `wc -c plugin/skills/test/verification.md plugin/skills/build/SKILL.md plugin/skills/_shared/policy-schema-coverage.md` prints at most 52500 for each, then run:

Run: `node --test tests/hooks-launcher.test.js tests/pipelines-push-first-local-runs-conformance.test.js tests/no-cd-prefix-instruction-conformance.test.js tests/skill-size-single-source.test.js tests/bin-lib/skill-audit/context-cost.test.js`
Expected: PASS.

- [ ] **Step 5: Commit** the five files: `git -C "<worktree>" commit -m "Document test routing and add the type-it-alone rule to test and build (refs #6630)"`.

### Task 11: Record release-one acceptance checks (by hand, at PR time)

**Role:** judgment

**Files:**
- Modify: `plugin/bin/lib/hooks/test-route.js` (only if a mode is found wrong: move it in `PERMISSION_MODES` and update its `known` note to `observed`)

**Interfaces:**
- Consumes: the built plugin (`claude --plugin-dir ./plugin` from the worktree), a scratch checkout declaring `testRuns: { commands: [{ run: 'npm test' }], files: ['*.test.js'] }` with `package.json` `"test": "node --test"` and one `a.test.js`.
- Produces: the PR's "Release-one acceptance checks" section.

- [ ] **Step 1: Set up.** Create the scratch checkout above outside every repository, start `claude --plugin-dir "<worktree>/plugin"` in it, and add a scratch PreToolUse probe hook that appends each payload to a scratch file.

- [ ] **Step 2: Verify PATH resolution.** In that session run the same command as a foreground call, as a `run_in_background` call, and inside a dispatched subagent's Bash call:

Run: `command -v ct-test-run`
Expected: each of the three prints a path ending in `/bin/ct-test-run` under the built plugin. An empty result in any one is the failure this step exists to catch: the build stops `BLOCKED` (Planning Decision 8). Record the three printed paths.

- [ ] **Step 3: Verify routing per mode.** Type `npm test a.test.js` in the main session, a subagent and a headless `claude -p` run, in each of `default`, `acceptEdits`, `plan`, `bypassPermissions`, `auto` and `dontAsk`, with `Bash(ct-test-run:*)` in the scratch `.claude/settings.json`. Record per cell: whether a prompt appeared, whether the routed call ran, and whether `permission_mode` was in the PreToolUse payload (from the Step 1 probe file). Force one `auto` denial (remove the rule) and record the `PermissionDenied` payload's `tool_input` verbatim and whether `DENIED_LINE` was visible. A mode found wrong is moved in `PERMISSION_MODES`, with `node --test tests/bin-lib/hooks/test-route.test.js` re-run after the edit.

- [ ] **Step 4: Verify the double-hook case (P2).** Add a project PreToolUse hook in the scratch checkout that denies `npm test`, then one that returns its own `updatedInput`; type `npm test a.test.js` with each and record what ran.

- [ ] **Step 5: Verify and record — AC13.1.** Write the results of Steps 2-4 as a table in the PR body under "Release-one acceptance checks" and log one `decisions.md` entry (AC evidence) citing it. AC13.1 is met when both checks and P2 appear there with observed results.
