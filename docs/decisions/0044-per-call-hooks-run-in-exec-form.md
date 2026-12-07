# 0044. Per-call hooks run in exec form, the launcher keeps only the session events

- **Status:** accepted
- **Date:** 2026-12-06
- **Context:** #6700

## Context

Decision 0033 (#5392) registered every hook as `sh "${CLAUDE_PLUGIN_ROOT}/bin/hooks.sh" <event>`, so each firing paid an extra shell process before `hooks.sh` exec'd node. On Windows that is two Git-Bash (MSYS) hops. On some managed Windows 11 machines each child process an MSYS parent creates leaks one kernel Token object (about 6 KB of paged pool, freed only on reboot), which adds up to 2-3 GB/day across several busy sessions, and the plugin's hooks are the largest single contributor. On macOS, one machine running 25-35 sessions makes about 1,100-1,200 process starts per second at about 3 ms of CPU each (0.7 ms on Linux). A Bash tool call fires both pre-tool-use and post-tool-use.

Claude Code's exec form (`"command": "node", "args": [...]`) starts node directly, with no shell (code.claude.com/docs/en/hooks.md, "Exec form and shell form"). `${CLAUDE_PLUGIN_ROOT}` is substituted into each `args` element, and a `command` that fails to start is a non-blocking error.

`hooks.sh` did two jobs exec form cannot: resolve node when PATH has none, and run a no-node branch that warned at session start and on every prompt and denied Bash, Edit, Write and NotebookEdit under `worktree-always`. That deny rested on shell copies of `resolveWorktreeAlways`/`parseFlatLines` (`policy_verdict`) and `mainCheckoutRoot` (`main_root`), plus `tool_class`.

## Decision

Every registration whose event is not SessionStart, SessionEnd or PreCompact is exec form: `{ "type": "command", "command": "node", "args": ["${CLAUDE_PLUGIN_ROOT}/bin/hooks.js", "<event>"] }`. SessionStart, SessionEnd and PreCompact keep `sh "${CLAUDE_PLUGIN_ROOT}/bin/hooks.sh" <event>`, so node resolution and the no-node warning stay where they run once per session.

When `hooks.sh` execs a node it found off PATH (the saved-path or well-known-list rung), it exports `CLAUDE_TWEAKS_NODE_OFF_PATH=1` into that exec only. `session-start` reads it and warns that every per-call guard is off for the session, and, in a `worktree-always` project, tells the model to stop making repository edits. With no node at all, the launcher prints that warning only at session start and nothing for any other event. `policy_verdict`, `main_root` and `tool_class` are deleted, and with them the shell copy of the policy parser.

## Alternatives considered

- **`onFailure: "block"` on pre-tool-use.** It would turn a missing node into a hard stop. Rejected because it blocks every project user-wide, which breaks `docs/hooks.md`'s rule that a project is warned, never blocked.
- **Keep pre-tool-use on the launcher.** It would keep the no-node deny. Rejected because it saves only about half the process starts: pre-tool-use fires on every tool call, so the shell hop stays on the hottest event.
- **Drop `hooks.sh` entirely.** Every event would run in exec form. Rejected because nothing would then warn that node is missing, and the saved node path and well-known rungs would stop serving the session events.

## Consequences

- Accepted regressions: a session whose PATH lacks node, which under 0033 still found node through the saved path or the well-known list, loses every per-call gate for the whole session and is told so once, at session start. The `worktree-always` no-node deny becomes advisory session-start text. The per-prompt no-node warning goes away.
- Minimum Claude Code version is 2.1.139, where exec form (`args`) arrived. On 2.1.138 the `args` field is ignored, so bare `node` evaluates the hook's stdin JSON as a script, fails with `SyntaxError` and exit 1 on every firing, and that is a non-blocking error: every per-call gate is off. Such a client still runs the shell-form session events, and Claude Code exports its version to a SessionStart hook as `AI_AGENT=claude-code_2-1-138_harness` (probe doc section (d)), so `session-start` warns once that the per-call guards are off and Claude Code must be upgraded. README's Dependencies table states the minimum. Source: `docs/reference/exec-form-hooks-probe.md` (changelog entry plus a probe on both versions).
- Windows: the per-call events no longer need Git Bash. Only the three session events go through `sh`, so a Windows install without Git Bash keeps every per-call gate whenever node is on PATH and loses only the session-start, session-end and pre-compact hooks, including the off-PATH warning. The Windows evidence for a bare `node` in exec form is the reporter's verification on Claude Code 2.1.337, recorded in the probe doc; no Windows hook firing was available to re-run it.
- `tests/hooks-launcher.test.js` loses the `hooks.sh AC9` policy differential and its root-parity rows, and `plugin/skills/_shared/policy-deprecations.md`'s `worktree.always` entry loses the launcher as a reader. Only `session-start.js` reads that policy on the no-node path.
- Decision 0033's Status is `superseded in part by 0044`: its launcher, its node resolution and its Git Bash requirement for the session events stand.
- Revisit if Claude Code makes a missing exec-form `command` visible to the model, which would let the off-PATH warning cover the per-call events too.
