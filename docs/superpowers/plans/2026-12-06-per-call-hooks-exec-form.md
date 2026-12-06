# Per-call Hooks in Exec Form Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Register the per-tool-call hook events in Claude Code's exec form (`"command": "node"`, `args`) so each firing starts node directly, keep `hooks.sh` only for the three once-per-session events, and warn at session start when node was found off PATH.

**Architecture:** `plugin/hooks/hooks.json` changes form per event: SessionStart, SessionEnd and PreCompact keep `sh "${CLAUDE_PLUGIN_ROOT}/bin/hooks.sh" <event>`; every other event becomes `{ "type": "command", "command": "node", "args": ["${CLAUDE_PLUGIN_ROOT}/bin/hooks.js", "<event>"] }`. `hooks.sh` passes `CLAUDE_TWEAKS_NODE_OFF_PATH=1` into the exec on its saved-path and well-known-list rungs, and `session-start.js` turns that into one `additionalContext` warning. The launcher's no-node `pre-tool-use` deny and `user-prompt-submit` warning become unreachable, so they and the shell parser copies that served them (`policy_verdict`, `main_root`, `tool_class`) are deleted.

**Tech Stack:** POSIX sh (dash, bash 3.2), Node 18+ CommonJS, `node --test`.

**Spec:** `.claude-tweaks/pipelines/2026-12-06T214906-spec-6700/work/6700-spec.md` (record #6700)

Scope keywords: policy_verdict, tool_class, HOOKS_JSON_ROWS, launcher instead denies, CLAUDE_TWEAKS_NODE_OFF_PATH

Waived AC2.2: a quoting property of `docs/reference/exec-form-hooks-probe.md`, checked by the Task 1 reviewer reading the file against the probe's own output; no committed test can re-run a live `claude -p` probe.
Waived AC7.2: verified by Task 5 Step 5's sweep grep, logged as an `AC evidence` decisions.md entry; a committed grep test would pin the retired names into the suite it is meant to clear.
Waived AC9.1: verified from PR CI (Linux shards plus the Windows job) at review and wrap-up, never by a local run (`npm test` is impact-selected locally).
Waived tests/hooks-registration-form.test.js: the event-keyed conformance test lives in `tests/hooks-launcher.test.js` (Task 4), which already owns the hooks.json row pin; logged as a Beneficial deviation at Common Step 4.5.
Waived plugin/bin/lib/express/eligibility.js: read only — `**/hooks.sh` and `hooks/` stay protected paths (the launcher still exists); Task 4 updates only the test comment that describes it.

## Global Constraints

- Per-call events (exec form): PreToolUse, PostToolUse, PostToolUseFailure, UserPromptSubmit, SubagentStop, and any event other than SessionStart, SessionEnd, PreCompact. Exec entry shape, verbatim: `{ "type": "command", "command": "node", "args": ["${CLAUDE_PLUGIN_ROOT}/bin/hooks.js", "<event>"] }`.
- Session events (shell form, unchanged): `sh "${CLAUDE_PLUGIN_ROOT}/bin/hooks.sh" <event>` for SessionStart, SessionEnd, PreCompact.
- Never add `onFailure: "block"` (rejected by the maintainer, 2026-12-06).
- `hooks.sh` stays POSIX sh: it must run under dash (ubuntu /bin/sh) and bash 3.2 (macOS /bin/sh). No `[[`, `local`, `function`, arrays, `$'...'`, `source`, `echo -e`, `<(...)`, `${v//...}`, `==` inside `[ ]`; no `set -e`/`set -u`. LF line endings (`plugin/.gitattributes`).
- Never-break-a-session invariant: every no-node path in `hooks.sh` drains stdin and exits 0; output is fixed literals only, no input interpolated.
- Governing skill `hook-event-in-process-tests`, rule 2, verbatim: "**Who calls a helper decides how it takes `env`.** A function only hook events reach takes `env` with no default and throws `TypeError` without it". `session-start.js` reads the new variable from the context's `env` (already required via `ctxLib.requireEnv(ctx)`), never from `process.env`.
- Governing skill `hook-event-in-process-tests`, rule 7, verbatim: "**Keep both guards green by fixing, never by widening.**" — `tests/hooks-event-env-conformance.test.js` Scan A must stay green: no `process.env` read is added to `session-start.js`.
- Governing skill `transcript-payload-verification`, verbatim: "**A plugin hook's matcher is probed through a scratch plugin, not `--settings` (#4589).** … load a scratch plugin (`.claude-plugin/plugin.json`, plus `hooks/hooks.json` running a stdin logger through `${CLAUDE_PLUGIN_ROOT}`) with `claude -p --plugin-dir <scratch> --output-format stream-json --verbose --include-hook-events`." Task 1's probe follows this.
- Governing skill `shell-scanner-bash-differential` ("Shell mirror of a JS oracle"): applies to the shell copies this plan deletes; Task 5 retargets that section's `hooks.sh` example. No other `.claude/skills/` skill governs `docs/decisions/`, `README.md` or the journeys beyond the sweep in Task 5.
- Project maturity `established`: for any task modifying pre-existing behavior, write a characterization test covering edge cases before changing it.
- CI runs Node 20 (Linux container) plus a Windows job; the launcher tests run per shell through `perShell`.

## Review Focus

1. A `CLAUDE_PLUGIN_ROOT` containing spaces (this repo's checkout path, `Code Workspaces`): exec form passes `args` without a shell, so the path must arrive as one argv element. Task 1's probe uses a scratch plugin dir with a space in its path.
2. An inherited or stray `CLAUDE_TWEAKS_NODE_OFF_PATH` value other than `1` (`0`, empty): no warning. Task 3 tests `'0'` and `''`.
3. The PATH rung must not export the variable even when node is also at the saved path. Task 2 tests node on PATH plus a saved node-path file.
4. `user-prompt-submit` and `pre-tool-use` reaching `hooks.sh` with no node (a stale `hooks.json` from a mixed-version install is impossible, since both files ship in one versioned plugin directory; but a hand-run call is possible): the launcher must stay silent and exit 0. Task 2's AC8 test covers every non-session event.
5. #6630 (in flight) adds hooks.json groups: the event-keyed conformance test in Task 4 must classify an unknown future event as exec form, not fail on it. Task 4 tests a synthetic `PermissionDenied` group.

---

### Task 1: Premise probes for exec form

**Role:** judgment
**Review risk:** high

**Files:**
- Create: `docs/reference/exec-form-hooks-probe.md`

**Interfaces:**
- Consumes: nothing.
- Produces: `docs/reference/exec-form-hooks-probe.md` with three sections, `## (a) CLAUDE_PLUGIN_ROOT in args`, `## (b) Minimum Claude Code version`, `## (c) Windows`, each quoting the exact command and raw output. Task 5 cites the minimum version and the pre-`args` behavior from section (b). If section (a) shows `${CLAUDE_PLUGIN_ROOT}` arriving unexpanded, stop the build: report BLOCKED with the raw output — Tasks 2-5 depend on it.

- [ ] **Step 1: Probe (a).** In the session scratchpad, create a scratch plugin at a path containing a space (`…/scratch plugin/`) with `.claude-plugin/plugin.json` (`{"name":"exec-probe","version":"0.0.1"}`), `hooks/hooks.json` registering a `SessionStart` and a `PreToolUse` (matcher `Bash`) hook in exec form with `"command": "node", "args": ["${CLAUDE_PLUGIN_ROOT}/argv.js", "exec-form"]`, and `argv.js` appending `JSON.stringify(process.argv.slice(1))` plus a newline to `${CLAUDE_PLUGIN_ROOT}/argv.log` (its own `__dirname`), then draining stdin. Run once: `claude -p "run the shell command: echo hi" --plugin-dir "<scratch>" --output-format stream-json --verbose --include-hook-events --allowedTools Bash`. Expected: `argv.log` holds lines whose first element is the absolute expanded path ending `/argv.js` (space intact, one element) and whose second is `exec-form`, for both events. Quote the command, `claude --version`, and `argv.log` verbatim in section (a) — AC2.1, AC2.2: raw output quoted, never summarized.
- [ ] **Step 2: Probe (b).** Fetch the Claude Code changelog (`https://code.claude.com/docs/en/changelog`, falling back to `https://raw.githubusercontent.com/anthropics/claude-code/main/CHANGELOG.md`) and find the earliest entry introducing exec form / `args` for command hooks. Quote that entry and its version line verbatim. When the changelog is silent, probe successive versions with the Step 1 scratch plugin under `npx -y @anthropic-ai/claude-code@<v> -p …` (bisect between a version known to lack it and the installed one) and record the earliest that expands `args`, with each probe's raw output (spec Deliverable 1(b): "If the changelog does not state it, use the earliest version a probe shows working."). Then record what a version before it does with an `args` entry: from the changelog or docs if stated; otherwise run the Step 1 probe once under `npx -y @anthropic-ai/claude-code@<last version before it> -p …` and quote the outcome (argv.log contents, or the hook error in the stream). If neither the changelog nor a probe establishes the pre-`args` behavior (the older binary will not install or authenticate), stop: reply `STATUS: BLOCKED` quoting the failures — decided by the user at plan review, AC3 is kept as written and the registration change does not ship unverified. Never write "not measured" in its place.
- [ ] **Step 3: Probe (c).** Record the Windows evidence: the reporter's verification on Claude Code 2.1.337 as quoted in record #6700's `## Original request` ("exec form resolves a bare `node` via PATH (the Volta shim works), args arrive intact (including ones with spaces), and no bash appears in the ancestry"), cited as such, plus the docs quote "On Windows, exec form requires `command` to resolve to a real executable such as a `.exe`" from code.claude.com/docs/en/hooks.md ("Exec form and shell form").
- [ ] **Step 4: Log the evidence.** `node "/Users/thomasholknielsen/.claude/plugins/cache/claude-tweaks-marketplace/claude-tweaks/6.190.0/bin/log-decision.js" --run "/Users/thomasholknielsen/Code Workspaces/claude-tweaks/.claude-tweaks/pipelines/2026-12-06T214906-spec-6700" --section "/build" --status AUTO --step "AC evidence" --text "AC2.1/AC2.2: exec-form probe recorded in docs/reference/exec-form-hooks-probe.md — {one-line result of (a)}; AC3.1: introducing version {v} ({source})" --reversibility n/a`
- [ ] **Step 5: Commit** `docs/reference/exec-form-hooks-probe.md` (explicit path) with subject `Record exec-form hook probes for #6700`.

### Task 2: Launcher off-PATH signal and trimmed no-node branch

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `plugin/bin/hooks.sh` (rung 2 and rung 3 `exec` lines; delete `policy_verdict`, `main_root`, `tool_class`, the `deny` block and the `user-prompt-submit`/`pre-tool-use` cases; reword the `session-start` literal; update the header comment)
- Modify: `plugin/bin/lib/policy.js:47-48` (delete the hooks.sh mirror comment)
- Modify: `plugin/bin/lib/policy-schema.js:485-486` (delete the hooks.sh mirror comment)
- Modify: `plugin/bin/lib/hooks/worktree-detect.js:49-50` (delete the hooks.sh mirror comment)
- Modify: `plugin/skills/_shared/policy-deprecations.md:87` (drop the `hooks.sh` reader from the `worktree.always` entry)
- Test: `tests/hooks-launcher.test.js`

**Interfaces:**
- Consumes: nothing from earlier tasks.
- Produces: env contract `CLAUDE_TWEAKS_NODE_OFF_PATH=1` set on the exec'd node process exactly when the node came from rung 2 (`~/.claude-tweaks/node-path`) or rung 3 (well-known list / `CLAUDE_TWEAKS_NODE_CANDIDATES`); unset otherwise. Task 3 reads it.

- [ ] **Step 1: Write the failing tests** in `tests/hooks-launcher.test.js`, each via `perShell`, using a fake node that prints its env value instead of a marker (a `fakeEnvNode(dir)` writing `#!/bin/sh\nprintf '%s\\n' "off=${CLAUDE_TWEAKS_NODE_OFF_PATH-unset}"\ncat >/dev/null\n`):
  - `hooks.sh AC4.1: the saved-path rung runs hooks.js with CLAUDE_TWEAKS_NODE_OFF_PATH=1` — saved node-path names the fake; `noNodeEnv(home)`; `runLauncher(sh, ['session-start'])` stdout `=== 'off=1\n'`.
  - `hooks.sh AC4.1: the well-known-list rung runs hooks.js with CLAUDE_TWEAKS_NODE_OFF_PATH=1` — `CLAUDE_TWEAKS_NODE_CANDIDATES` names the fake; stdout `'off=1\n'`.
  - `hooks.sh AC4.2: an inherited CLAUDE_TWEAKS_NODE_OFF_PATH=1 does not reach the PATH rung` — as the next test, but with `CLAUDE_TWEAKS_NODE_OFF_PATH: '1'` in the env; stdout `'off=unset\n'`.
  - `hooks.sh AC4.2 AC4.3: the PATH rung leaves CLAUDE_TWEAKS_NODE_OFF_PATH unset` — fake named `node` in a dir first on PATH (with `sh`, `cat`), and a saved node-path naming a second fake; stdout `'off=unset\n'`.
  - `hooks.sh AC6.1: hooks.sh defines no policy_verdict, main_root or tool_class` — read `plugin/bin/hooks.sh` and assert none of `policy_verdict()`, `main_root()`, `tool_class()` appears.
  - `hooks.sh AC6.1 AC6.2: no node: user-prompt-submit and pre-tool-use are silent and exit 0` — replaces AC4.1's user-prompt-submit half, AC5.1 and AC6.1: with `noNodeEnv` and a `worktree-always: true` policy in a `gitRepo()` cwd, for `user-prompt-submit` and for `pre-tool-use` with each of `Bash`, `Edit`, `Write`, `NotebookEdit` payloads: `status === 0`, `stdout === ''`, `stderr === ''`.
- [ ] **Step 2: Run** `node --test --test-name-pattern "AC4.1: the saved-path|AC4.1: the well-known|AC4.2|AC6.2" tests/hooks-launcher.test.js`. Expected: FAIL (`off=unset` for the two rung tests; a deny JSON for AC6.2).
- [ ] **Step 3: Implement in `plugin/bin/hooks.sh`.** Before rung 1, `unset CLAUDE_TWEAKS_NODE_OFF_PATH` (POSIX), so an inherited value never reaches the PATH rung's exec. Rung 2 and the rung 3 loop become `CLAUDE_TWEAKS_NODE_OFF_PATH=1 exec "$p" "$hooks_js" "$@"` / `… exec "$c" …` (POSIX `VAR=value exec cmd`). Delete `policy_verdict`, `main_root`, `tool_class`, the `deny=` block and the `user-prompt-submit` and `pre-tool-use` `case` arms; keep `cat >/dev/null 2>&1` and `exit 0`. Reword the `session-start` literal to: `claude-tweaks: hooks cannot run in this session because no \`node\` was found: not on the PATH Claude Code started with, not at the path saved by an earlier session, not at a well-known install location. Every claude-tweaks guard is off for this session (the write gate, the commit and push checks, the worktree-always guard, run event logging). Tell the user this in your next reply, and if this project sets worktree-always, stop making repository edits. The fix is to quit and restart Claude Code from a shell where \`node\` resolves (\`command -v node\` prints a path).` (decided by the user at plan review: the stop-editing advice is scoped in the text itself, since the launcher no longer reads the policy) Update the header comment: registrations for session-start, session-end and pre-compact run this launcher; the per-call events run node in exec form (#6700); the no-node branch prints the session-start warning and nothing else.
- [ ] **Step 4: Retire the obsolete tests** in `tests/hooks-launcher.test.js`: delete AC5.1, AC6.1, `assertToolNameMatching` and both its callers, AC7.1, the payload-vs-process-cwd test, AC9 (`perShell` and `perAwk`), the AC9 go-red, `EDGE_FIXTURES`/`UNICODE_FIXTURES` tests and their ASCII and NBSP go-red tests, the `AWKS`/`awkEnv`/`perAwk` axis, `rootParityFixtures` and the three root-walk tests (cwd root, R12, unsearchable directory), plus helpers left with no caller (`writePolicy`, `policyDir`, `toolPayload`, `verdictOf`, `assertPolicyParity`, `policyOnMain`, `launcherCopy`, `rootVerdict`, `gitdirOf`, `rewriteInPlace`, `WRITE_TOOLS`, `SILENT_TOOLS`, `sharedNoNodeEnv`) and imports left unused (`mainCheckoutRoot`, `resolveWorktreeAlways`, `linkedWorktreeOf`, `harnessWorktreeOf`) — check each with a grep before deleting. Keep `writePolicy` if AC6.2 uses it. Change the existing AC4.1 test to `session-start` only and assert the new literal's `'the worktree-always guard'` and `'stop making repository edits'`; change AC8.1 (`the five other events are silent`) to every event except `session-start`. The AC2.1 table's `nonEmpty` deny row, if it depended on the launcher deny, keeps comparing hooks.sh to node hooks.js (node is on PATH there) — leave it unless it fails.
- [ ] **Step 5: Delete the mirror comments** at `plugin/bin/lib/policy.js:47-48`, `plugin/bin/lib/policy-schema.js:485-486`, `plugin/bin/lib/hooks/worktree-detect.js:49-50`, and the hooks.sh reader clause in `plugin/skills/_shared/policy-deprecations.md:87` (the entry keeps `bin/lib/policy.js`'s reader).
- [ ] **Step 6: Run** `node --test tests/hooks-launcher.test.js` and `npm test -- tests/policy-schema.test.js tests/hooks-worktree-detect.test.js` (use whichever of these exist). Expected: PASS, with dash/bash skips named.
- [ ] **Step 7: Commit** the five files and the test file by explicit path: `Pass an off-PATH signal from hooks.sh and drop its no-node deny — #6700`.

### Task 3: Session-start off-PATH warning

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/hooks/session-start.js` (new exported constant and one `parts.push` after the worktree-always block)
- Test: `tests/hooks-session-start.test.js`

**Interfaces:**
- Consumes: `CLAUDE_TWEAKS_NODE_OFF_PATH` from Task 2, read as `env.CLAUDE_TWEAKS_NODE_OFF_PATH === '1'` where `env = ctxLib.requireEnv(ctx)`.
- Produces: `NODE_OFF_PATH_WARNING` (string) and `NODE_OFF_PATH_STOP_EDITS` (string), exported from `session-start.js` alongside `run`.

- [ ] **Step 1: Write the failing tests** in `tests/hooks-session-start.test.js` using its `runSessionStart` builder with `env: { ...process.env, CLAUDE_TWEAKS_NODE_OFF_PATH: … }`:
  - `AC5.1: CLAUDE_TWEAKS_NODE_OFF_PATH=1 adds the off-PATH warning` — `additionalContext` includes `NODE_OFF_PATH_WARNING`, and the warning text contains `'not on the PATH this session started with'`, `'per-tool-call'`, `'command -v node'`.
  - `AC5.2 AC5.3: no off-PATH warning without the variable, or with 0 or empty` — three runs (unset, `'0'`, `''`), each without `NODE_OFF_PATH_WARNING`.
  - `AC5.1: a worktree-always project adds the stop-editing sentence` — a `tmpProject()` that is a git repo (`initRepo`) with `.claude-tweaks/policy.yml` `worktree-always: true\n` and the variable `1`: context includes `NODE_OFF_PATH_STOP_EDITS`; the same project with policy `false`: it does not.
- [ ] **Step 2: Run** `node --test --test-name-pattern "AC5" tests/hooks-session-start.test.js`. Expected: FAIL (`NODE_OFF_PATH_WARNING` undefined).
- [ ] **Step 3: Implement.** Constants: `NODE_OFF_PATH_WARNING = 'claude-tweaks: node is not on the PATH this session started with — the launcher found one elsewhere for the session hooks only. Every per-tool-call claude-tweaks guard (the write gate, the commit and push checks, the worktree-always guard, run event logging) is off for this session. Tell the user this in your next reply. The fix is to quit and restart Claude Code from a shell where `command -v node` prints a path.'` and `NODE_OFF_PATH_STOP_EDITS = 'claude-tweaks: this project sets worktree-always, and its guard is off this session — stop making repository edits until Claude Code is restarted from a shell where node resolves.'` In `run`, hoist `let worktreeAlwaysOn = false;` before the worktree-always `try`, set it from `policy.resolveWorktreeAlways(repoRoot).on` inside that block, and after the block push `NODE_OFF_PATH_WARNING` (and `NODE_OFF_PATH_STOP_EDITS` when `worktreeAlwaysOn`) when `env.CLAUDE_TWEAKS_NODE_OFF_PATH === '1'`. Export both constants.
- [ ] **Step 4: Run** `node --test tests/hooks-session-start.test.js tests/hooks-event-env-conformance.test.js`. Expected: PASS.
- [ ] **Step 5: Commit** both files by explicit path: `Warn at session start when node was found off PATH — #6700`.

### Task 4: Exec-form registrations and their pins

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `plugin/hooks/hooks.json` (17 per-call registrations)
- Modify: `tests/hooks-launcher.test.js:767-791` (`HOOKS_JSON_ROWS` and `hooks.sh AC1.1` become event-keyed; this is the conformance test the spec calls `tests/hooks-registration-form.test.js` — kept in its existing home instead of a new file, logged as a Beneficial deviation)
- Modify: `tests/hooks-dispatcher.test.js` (the `.command` assertions at lines 780, 790, 803, 942, 956, 973, 982, 993)
- Modify: `perf/hooks-prefilter.test.js` (the measured spawn)
- Modify: `tests/bin-lib/express/eligibility.test.js:176` (comment only)

**Interfaces:**
- Consumes: Task 1 section (a) must show expansion, and section (b) must state the minimum version and the pre-`args` behavior, each with a source (else this task does not start — spec Gotchas: "AC3 needs Deliverable 1(b)'s evidence before the registration change ships").
- Produces: `SESSION_EVENTS = ['SessionStart', 'SessionEnd', 'PreCompact']` and `expectedHook(event)` in `tests/hooks-launcher.test.js`; `verbOf(event)` = kebab-case of the event name (`PostToolUseFailure` → `post-tool-use-failure`).

- [ ] **Step 1: Rewrite the conformance test** `hooks.sh AC1.1` as `AC1.1 AC1.2 AC1.3: hooks.json registration form is keyed by event`: for every group, `hooks.length === 1`; when `SESSION_EVENTS.includes(event)`, `deepEqual(hook, { type: 'command', command: \`sh "\${CLAUDE_PLUGIN_ROOT}/bin/hooks.sh" ${verbOf(event)}\` })`; otherwise `deepEqual(hook, { type: 'command', command: 'node', args: ['${CLAUDE_PLUGIN_ROOT}/bin/hooks.js', verbOf(event)] })`. Keep a matcher list assertion (the existing row set's event/matcher pairs) so a dropped matcher still fails. Add `AC1.4: turning one per-call registration back to shell form fails the form check` — a go-red control: deep-copy the parsed JSON, replace `PreToolUse[0].hooks[0]` with the shell form, and `assert.throws` the extracted `assertRegistrationForm(json)` function. Add `Review Focus 5: an unknown event is classified as exec form` — a synthetic `{ PermissionDenied: [{ hooks: [{ type: 'command', command: 'node', args: ['${CLAUDE_PLUGIN_ROOT}/bin/hooks.js', 'permission-denied'] }] }] }` passes `assertRegistrationForm`.
- [ ] **Step 2: Run** `node --test --test-name-pattern "AC1" tests/hooks-launcher.test.js`. Expected: FAIL on the real hooks.json (per-call entries still shell form); the go-red and synthetic tests PASS.
- [ ] **Step 3: Edit `plugin/hooks/hooks.json`**: every PreToolUse, PostToolUse, PostToolUseFailure, UserPromptSubmit and SubagentStop hook becomes the exec entry from Global Constraints with its verb; SessionStart, SessionEnd, PreCompact untouched; matchers and group shapes untouched.
- [ ] **Step 4: Update `tests/hooks-dispatcher.test.js`**: each `assert.match(…command, /bin\/hooks\.sh" pre-tool-use$/)` (and the post-tool-use / user-prompt-submit variants) becomes `assert.deepStrictEqual([hook.command, hook.args], ['node', ['${CLAUDE_PLUGIN_ROOT}/bin/hooks.js', '<verb>']])`.
- [ ] **Step 5: Update `perf/hooks-prefilter.test.js`**: `runHook` spawns `node [HOOKS, 'pre-tool-use']` (what an exec-form registration spawns); drop `SH`/`LAUNCHER`/`runDirect` and the launcher wording in the header and budget comment, keeping the ratio and ceiling assertions. Fix `tests/bin-lib/express/eligibility.test.js:176`'s comment to say the session-event registrations run `bin/hooks.sh`.
- [ ] **Step 6: Run** `node --test tests/hooks-launcher.test.js tests/hooks-dispatcher.test.js tests/hooks-bash-prefilter.test.js` then `npm run test:perf`. Expected: PASS. Log AC8.1 evidence: `node "/Users/thomasholknielsen/.claude/plugins/cache/claude-tweaks-marketplace/claude-tweaks/6.190.0/bin/log-decision.js" --run "/Users/thomasholknielsen/Code Workspaces/claude-tweaks/.claude-tweaks/pipelines/2026-12-06T214906-spec-6700" --section "/build" --status AUTO --step "AC evidence" --text "AC8.1: npm run test:perf prefilter budget on the exec-form spawn — {pass/fail counts}" --reversibility n/a`.
- [ ] **Step 7: Commit** the five files by explicit path: `Register per-call hooks in exec form — #6700`.

### Task 5: Decision record, docs and retirement sweep

**Role:** integration

**Files:**
- Create: `docs/decisions/0044-per-call-hooks-run-in-exec-form.md`
- Modify: `docs/decisions/0033-hooks-launch-through-sh-so-windows-requires-git-bash.md` (Status line)
- Modify: `docs/hooks.md` (Node launcher bullet and sub-bullets)
- Modify: `tests/hooks-launcher.test.js` (`LAUNCHER_DOC_PATTERNS`)
- Modify: `README.md` (Dependencies rows)
- Modify: `docs/plugin-structure.md` (hooks.json and hooks.sh lines)
- Modify: `docs/workers/hooks.md:9`
- Modify: `CLAUDE.md` (`### Hooks` first sentence)
- Modify: `docs/journeys/keep-hooks-running-when-node-is-not-on-path-5392.md`
- Modify: `docs/journeys/resolve-a-policy-key.md` (step 5 and `files:`)
- Modify: `.claude/skills/shell-scanner-bash-differential/SKILL.md` (description and "Shell mirror of a JS oracle")
- Modify: `.claude/skills/pre-tool-use-gate-exemptions/SKILL.md:36` (new-matcher instruction)

**Interfaces:**
- Consumes: Task 1's `docs/reference/exec-form-hooks-probe.md` (minimum version, pre-`args` behavior); Tasks 2-4's shipped behavior.

- [ ] **Step 1: Write the failing tests** — rename the doc test to `hooks.sh AC3.1 AC11.1: docs/hooks.md documents the launcher, the exec-form events, the off-PATH warning and Windows`, update `LAUNCHER_DOC_PATTERNS` in `tests/hooks-launcher.test.js` to the new facts and run `node --test --test-name-pattern "AC11.1" tests/hooks-launcher.test.js` — Expected: FAIL. New/changed patterns: `` `sh "${CLAUDE_PLUGIN_ROOT}/bin/hooks.sh" <event>` `` scoped to `session-start`, `session-end` and `pre-compact`; `"command": "node"` exec form for every other event; `CLAUDE_TWEAKS_NODE_OFF_PATH=1`; the off-PATH session-start warning; `` `session-start` prints one `hookSpecificOutput.additionalContext` `` (no-node); drop the deny, deny-scope, silent-tools, process-cwd and accepted-cwd-risk patterns; Windows: Git Bash needed only for the three session events; the minimum Claude Code version string and the pre-`args` behavior from Task 1, with their source (AC3.1). Keep `assertEachPatternGoesRed`. Add `AC3.2: README's Dependencies table states the minimum Claude Code version` — reads `README.md`, asserts the Dependencies table has a Claude Code row containing Task 1's version string (Task 1 always yields one: from the changelog or the earliest version a probe shows working).
- [ ] **Step 2: Write `docs/hooks.md`'s Node launcher bullet** to match, plus a line citing `docs/reference/exec-form-hooks-probe.md` for the minimum version and pre-`args` behavior. Re-run Step 1's command — Expected: PASS.
- [ ] **Step 3: Write decision 0044** (same section shape as 0033: Status accepted, Date 2026-12-06, Context #6700; Context, Decision, Alternatives considered — `onFailure: "block"`, keeping pre-tool-use on the launcher, dropping hooks.sh entirely, each with why it lost; Consequences — the accepted regressions verbatim from the spec's Current State, the minimum Claude Code version and pre-`args` behavior with their source). Set 0033's Status to `superseded in part by 0044 (per-call events run in exec form)`.
- [ ] **Step 4: Update the remaining docs**: README Dependencies (Git Bash row: needed on Windows for the session-start/session-end/pre-compact hooks only; a Claude Code row stating the minimum version when Task 1 found one), `docs/plugin-structure.md`, `docs/workers/hooks.md:9`, CLAUDE.md's `### Hooks` sentence ("Session-start, session-end and pre-compact run `plugin/bin/hooks.sh` → `hooks.js <event>`; every other event runs `node hooks.js <event>` in exec form"), both journeys, `.claude/skills/shell-scanner-bash-differential/SKILL.md` (drop `hooks.sh`'s `policy_verdict`/`main_root` from the description; the Shell mirror section's remaining example is `tools/direct-test-run-guard.sh`'s `direct_test_run_guard_needs_node` — retarget its intro and worked example there, or to its differential test if one exists), `.claude/skills/pre-tool-use-gate-exemptions/SKILL.md:36` (a new matcher is written in exec form; drop the no-node-launcher-deny sentence).
- [ ] **Step 5: Retirement sweep (AC7.1, AC7.2).** Run `git grep -n -e 'policy_verdict' -e 'main_root' -e 'tool_class' -e 'launcher instead denies' -e 'every registration uses' -e 'every `hooks.json` registration' -e 'every .*registration.*hooks\.sh' -e 'AC9_FIXTURES' -- ':!CHANGELOG.md' ':!.claude-tweaks/pipelines' ':!docs/superpowers' ':!docs/decisions/0033-*'` (case-sensitive: `MAIN_ROOT` in `tests/hooks-gate-coverage.test.js` is unrelated). Expected: no output except decision 0044's own history sentences. Fix every other hit. Log: `node "/Users/thomasholknielsen/.claude/plugins/cache/claude-tweaks-marketplace/claude-tweaks/6.190.0/bin/log-decision.js" --run "/Users/thomasholknielsen/Code Workspaces/claude-tweaks/.claude-tweaks/pipelines/2026-12-06T214906-spec-6700" --section "/build" --status AUTO --step "AC evidence" --text "AC7.1/AC7.2: retirement sweep grep — {hit count} hits, all in decision records" --reversibility n/a`.
- [ ] **Step 6: Run** `node --test tests/hooks-launcher.test.js` plus every test file `git grep -l -e 'docs/hooks.md' -e 'plugin-structure.md' -e 'README.md' -- tests` names. Expected: PASS.
- [ ] **Step 7: Commit** every file above by explicit path: `Document exec-form hook registration and supersede 0033 in part — #6700`.

## After merge (not a build task)

Deliverable 7 (comment on #5728, #5731, #6007 that the `hooks.sh` shell copies they name were removed) needs the merged PR to cite; it is an `ops` ledger row resolved at wrap-up after the merge.
