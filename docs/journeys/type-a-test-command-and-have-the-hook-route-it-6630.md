---
files:
  - plugin/bin/lib/hooks/test-route.js
  - plugin/bin/lib/hooks/test-route-session.js
  - plugin/bin/lib/hooks/test-route-gate.js
  - plugin/bin/lib/hooks/pre-tool-use.js
  - plugin/bin/lib/hooks/bash-prefilter.js
  - plugin/bin/lib/hooks/post-tool-use-failure.js
  - plugin/bin/lib/hooks/permission-denied.js
  - plugin/bin/lib/hooks/session-start.js
  - plugin/hooks/hooks.json
---

# Type a Test Command and Have the Hook Route It

**Persona:** An agent in a Claude Code session with claude-tweaks installed, working in a repository whose `.claude-tweaks/verify-scope.json` declares `testRuns` (say `npm test`), that types test commands the way it always has and does not know `ct-test-run` exists.
**Goal:** Run tests by typing the plain command, and have every run go through the machine's test path (a slot, a worker bound, a cost line), with no new habit to learn.
**Entry point:** A Bash tool call whose command starts a declared test command, for example `npm test tests/cart/total.test.js`.
**Success state:** The call ran as `ct-test-run -- npm test tests/cart/total.test.js` with the same output and exit code the agent expected. The calls the hook could not route were either refused with the exact command to type instead, or left alone and recorded as unrouted. Nothing about the session stopped working.

## Steps

### 1. Type a declared test command
- **URL:** the Bash tool call `npm test tests/cart/total.test.js`.
- **Action:** Type the test command on its own, as `plugin/skills/test/verification.md` says.
- **Should feel:** Like nothing happened. The output and the exit code are the runner's own, and no permission prompt appears in a mode that prompts only when no rule allows the call.
- **Should understand:**
  - The PreToolUse hook rewrote the call to `ct-test-run -- npm test tests/cart/total.test.js`. Every other field of the tool input is unchanged, and the rewrite carries no permission decision.
  - Only the test command in a longer line is rewritten (`cd sub && npm test x; echo done`). A declared word that is only an argument (`git commit -m "fix npm test"`) is never touched.
  - In auto mode the call routes only when a settings file holds the rule `Bash(ct-test-run:*)`. Without it the call runs as typed and is logged unrouted with `no-permission-rule`.
- **Red flags:**
  - Output or an exit code that differs from the plain command's.
  - A permission prompt for text the agent never typed.
  - A rewritten argument word.

### 2. Type a test command inside a wrapper
- **URL:** the Bash tool call `timeout 60 npm test` (likewise `bash -c "npm test"` or `xargs npm test`).
- **Action:** Wrap the test command the way agents often do.
- **Should feel:** Told once, plainly, what to type instead, with the command ready to paste.
- **Should understand:** The call is denied with `claude-tweaks: this call starts the declared test command \`npm test\` from inside \`timeout\`, where it cannot be routed. Type the test command on its own:` followed by the command as typed. Typing that command back is routed, never refused again. One `refused` line goes to the cost log.
- **Red flags:** A refusal whose printed command is refused again; a refusal for a call that only mentions `npm test` as text.

### 3. Run a script that starts a test command itself
- **URL:** the Bash tool call `bash /tmp/run-tests.sh`, where the script's own lines start `npm test`.
- **Action:** Run a helper script.
- **Should feel:** Pointed at the one line to change inside the script, and at the way out when the script is not a test run.
- **Should understand:**
  - The call is denied with `claude-tweaks: /tmp/run-tests.sh starts the declared test command \`npm test\` itself, where it takes no test slot and nothing records what it costs.`, the line to use inside the script (`ct-test-run -- npm test <file>`), and the bypass.
  - Only a command position counts: a script that echoes `"Check if npm test passes"`, or holds the words in a comment, is allowed.
  - When in doubt, the hook allows the script.
- **Red flags:** A script refused for text that only mentions the command; a script that really starts the test allowed.

### 4. Run a test the direct way on purpose
- **URL:** the Bash tool call `CT_TEST_RUN_DIRECT=1 npm test`.
- **Action:** Start the call with the bypass variable.
- **Should feel:** Respected: the call runs exactly as typed.
- **Should understand:** The call is left as typed, and one `bypass` line goes to the cost log, so the run is still counted.
- **Red flags:** A bypassed call rewritten or refused; no bypass line.

### 5. Type a test call the repository did not declare
- **URL:** the Bash tool call `npx vitest run` in a repository that declares only `npm test`.
- **Action:** Use a different runner.
- **Should feel:** Unblocked: the call runs as typed.
- **Should understand:**
  - The call is logged `unrouted` with its spelling. The same goes for a call the hook cannot read to its end, a checkout it cannot work out, a line it cannot rewrite safely, and a declared command inside `$( … )`.
  - A declared command the hook reads but will not route is left as typed and logged `unrouted` too, each with its own reason: behind `sudo`, `nohup`, `exec`, `command`, `eval` or `coproc` (`prefixed`); with a path-qualified program, `/usr/local/bin/npm test` (`path-qualified`); with a redirection glued to a word, `npm test>/dev/null` (`glued-redirect`); on Windows, holding a word that needs quoting (`win32-quoting`); or in a repository whose declaration is invalid (`invalid-declaration`).
  - The run-totals notice from `see-what-a-runs-local-testing-cost-and-what-bypassed-the-test-path-6631.md` counts these lines.
- **Red flags:** An unrouted call with no log line; an undeclared call refused.

### 6. Lose the routed command
- **URL:** the Bash tool result of a routed call that failed with `ct-test-run: command not found`, or an auto-mode denial of a routed call.
- **Action:** Nothing. The session's next steps follow from the hook's line.
- **Should feel:** One clear instruction, then no more surprises for the rest of the session.
- **Should understand:**
  - The agent sees `claude-tweaks: ct-test-run was not found on this session's PATH, so test runs are not routed in this session. Type the command again.`, or, after an auto-mode denial, `claude-tweaks: auto mode denied a routed test run (ct-test-run), so test runs are not routed in this session. Type the command again.`
  - Routing stays off for the whole session, including after a resume or a compact. Later test calls run as typed and are logged `unrouted` with `routing-off`.
  - A failing command that only quotes the not-found text changes nothing.
- **Red flags:** Routing turned back on later in the same session; the line printed twice; routing turned off by a command that never ran `ct-test-run`.

## Origin
- Created during build of #6630 (hook routing for typed test runs, part of the local-machine-cost order, `docs/superpowers/specs/2026-12-05-local-machine-cost-in-every-repository/`).
- Steps 1-6 built in this session.
- Step 5 updated during wrap-up of #6630: it names the unrouted reasons for a declared command the hook reads but will not route (`prefixed`, `path-qualified`, `glued-redirect`, `win32-quoting`, `invalid-declaration`).
- Related: `run-a-test-command-through-ct-test-run-6629.md` (the entry this hook routes to), `declare-a-repositorys-test-runs-6626.md` (the declaration it reads), `see-what-a-runs-local-testing-cost-and-what-bypassed-the-test-path-6631.md` (the report that reads its unrouted lines).
