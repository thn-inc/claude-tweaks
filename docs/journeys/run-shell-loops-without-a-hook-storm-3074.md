---
files:
  - plugin/hooks/hooks.json
  - plugin/bin/hooks.js
  - plugin/bin/lib/hooks/bash-prefilter.js
  - plugin/bin/lib/hooks/git-command.js
  - plugin/bin/lib/hooks/pre-tool-use.js
---

# Run Shell Loops Without a Hook Process Storm

**Persona:** a developer on Windows running a dozen parallel Claude Code sessions against a `worktree-always` project. Their agents routinely issue Bash idioms like `for n in 1 2 3; do gh issue view $n; done` and `P=...; "$P/..."`, and their endpoint antivirus scans every process spawn.
**Goal:** a Bash tool call costs at most one claude-tweaks hook launch per hook event, whatever its shape. The worktree gate still catches every write it caught before, including writes hidden behind a same-command variable.
**Entry point:** any Bash tool call in a session with the claude-tweaks plugin enabled.
**Success state:** the call starts promptly. Exactly one `bin/hooks.js pre-tool-use` and one `post-tool-use` process were launched for it. An uninteresting command (`echo`, `ls`) exits the hook before any heavy module loads. A covered write (`git commit`, `sed -i`, `cp`, `mkdir`), however it is spelled, still meets the same gate.

## Steps

### 1. Issue a loop or `$VAR` Bash command — any session
- **URL:** a Bash tool call such as `for i in 1; do echo probe-loop-$i; done` or `mkdir -p "$TEMP/probe-dir"`
- **Action:** let the agent run it as usual.
- **Should feel:** instant. There is no multi-second pause before the command runs. On a loaded machine the call no longer contributes 250–400 OS processes; the new figure is 2 hook launches, one per event.
- **Should understand:** Claude Code cannot evaluate per-pattern `if` predicates against a `$VAR` or loop command, and it never deduplicated identical handlers. That is why `hooks.json` now registers exactly one unconditional handler per event. A `--debug-file` log shows one hook line per call even for the old layout, so only a process-level launch count (or `Win32_Process` polling) shows the difference.
- **Red flags:** more than one `hooks.js pre-tool-use` process per Bash call. A `PreToolUse`/`PostToolUse` `Bash` group in `hooks.json` with more than one entry, or with an `if` key.

### 2. Issue a plain, uninteresting command — any session
- **URL:** a Bash tool call such as `echo hi`, `ls -la`, `gh --version`
- **Action:** run it.
- **Should feel:** the same as bare `node` startup. The hook's skip path costs a few milliseconds above a `node -e ""` launch and prints nothing.
- **Should understand:** `bin/lib/hooks/bash-prefilter.js` runs at the top of `bin/hooks.js`, before its heavy requires. It runs the full handler when the command contains a covered word (git, env, mkdir, a write shape, or a process-kill word such as `kill`, `pkill` or `taskkill`, the one family matched case-insensitively, #4548) anywhere, as a shell word or path basename, or when it holds both a shell assignment and a `$NAME` reference. For `pre-tool-use` only, it also runs the full handler when the call may start a test (#6630, `test-route-gate.js`'s `mayStartTest`): a runner or interpreter word (`npm`, `npx`, `node`, `pytest`, `bash`, `python3`, …), `ct-test-run`, `CT_TEST_RUN_DIRECT`, a `cd`, `pushd` or `popd`, a program word holding `/`, one of the repository's declared test words, or any miss in the session's declared-words cache, so the first Bash call in a checkout always runs it. For `pre-tool-use` only, it also runs the full handler when the command redirects output into a real file (`>`, `>>`, `>|`, `&>`, `&>>`, `>& file`, or an fd-prefixed `2>`), since a redirect has no command word to key on (#3080, `>&` #4303); `2>&1` and `> /dev/null` still take the skip path. A `>` inside a heredoc body that an allowlisted data reader (`node`, `cat`, `python3`, …) reads (e.g. `node … <<EOF` JavaScript) is not a redirect and does not trigger it (#3989, #4149). Also for `pre-tool-use` only, a `gh` call runs the full handler when its words hold `pr` and `merge` or `ready` (#6143), or any typed-read group — `issue`, `pr`, `run`, `api`, `repo`, `label` or `release` (#6727, the GitHub read gate) — so `gh issue view 3074` meets the read gate, while `gh --version` or `gh config list` still takes the skip path. For `pre-tool-use` only, the machine lane's words `ct-lane` and `lane.js` also run the full handler, so an agent's `ct-lane mode <value>` meets the lane's mode-change refusal (#6858). Otherwise the hook exits 0 silently, except that a rewritable shape in a linked worktree (a backslash-escaped space, `node -e '…' "$A"`, …) prints the guard normalizer's `updatedInput` JSON and nothing else (#4028, `docs/hooks.md`). Before it exits, the skip path reads the machine lane's mode; with the lane off that is all, and with it switched on a heavy call starts one detached watcher (`docs/hooks.md`'s Machine lane bullet), still printing nothing (#6858). `perf/hooks-prefilter.test.js` pins this: skip cost under half of full cost, with the lane off and with it recording. A Bash call that fails fires `post-tool-use-failure` in place of `post-tool-use` (#2783); the prefilter skips that event unless its parsed `error` begins with `This session` or `This agent` and carries `Refusing to run it` or `Refusing to run there` (the harness worktree-isolation refusals' two signatures, `REFUSAL_SIGNATURES`; #3819 added the worktree-gone one; command output that merely quotes a refusal is skipped, #4523), or unless the failed call ran `ct-test-run` and `error` reports it not found (#6630: the handler turns test routing off for the session), so a failing command still costs one launch per event.
- **Red flags:** stdout or a systemMessage from the hook on a plain command (the guard normalizer's `updatedInput` JSON on a rewritable shape is the one expected output). `context.js` or `pre-tool-use.js` loaded on that path. Any non-zero hook exit.

### 3. Attempt a covered write from the main checkout, however spelled — main checkout of a `worktree-always` repo
- **URL:** a Bash tool call such as `git commit -m x`, `cd x && git commit -m y`, `/usr/bin/git commit -m x`, `env -i git commit -m x`, `G=git; $G commit -m x`, or `G=gi; ${G}t commit -m x`
- **Action:** run it from the main checkout, with no linked worktree.
- **Should feel:** consistently refused. Every spelling meets the same `worktree-always` deny with the same remediation, and none slips through because of how it was written.
- **Should understand:** the prefilter is a superset of what the full handler can act on. It treats `=` as a separator, so a same-command assignment's value (`G=git`) is seen as the word `git`. It strips quotes, so `"g"it` is seen too. A program name concatenated from pieces (`G=gi; ${G}t`, `X=it; g$X`) spells no covered word anywhere, so any command holding both an assignment and a `$NAME`/`${NAME}` reference runs the full handler. Together these cover what `git-command.js`'s `substituteVars` resolves. Path-qualified git and `env`-wrapped git are covered end to end. The known limit that remains is command substitution producing the program name (`$(echo git) push`); the handler cannot resolve it either.
- **Red flags:** a shape the parser resolves a target for (`gitTargets`, `fileWriteTargets`, `mkdirTargets`) that is allowed with empty hook stdout. That is a prefilter false skip, a silent gate bypass.

### 4. Stash from inside a linked worktree — worktree session
- **URL:** `git stash` or `git stash pop` issued from a linked worktree
- **Action:** run it.
- **Should feel:** warned, not blocked. A systemMessage explains that the stash stack is shared by every worktree of the checkout, and points at `git show <rev>:<path>` or a WIP commit instead.
- **Should understand:** this warning (`checkGitStashWarn`, #1967) existed before but had no `Bash(git stash *)` predicate, so a plain `git stash` never reached it. With the single handler and the prefilter's `git` word, it now fires as designed.
- **Red flags:** no warning for a bare `git stash` in a linked worktree. A deny instead of a warning.

## Origin
- Created during build of #3074. The per-pattern `if` layout fanned out to 28 + 18 hook launches per `$VAR`/loop Bash call on Windows. It was replaced by one unconditional handler per event and a fail-open command-word prefilter in `bin/hooks.js`. The live launch count was measured with a process-level counter: base 28/18 on loop and `$TEMP` probes, branch 1/1 on every probe. The final whole-branch review caught and closed a `G=git; $G commit` worktree-always bypass in the first prefilter cut. `/claude-tweaks:review` then caught a concatenated-name bypass (`G=gi; ${G}t commit`), closed by the assignment-plus-`$` fail-open rule.
- Updated during build of #3080. Bare shell redirection became a covered write shape, and `bash-prefilter.js`'s `hasFileRedirection` now sends a file-redirecting command to the full pre-tool-use handler even when it holds no covered word. Step 2's skip conditions now include it.
- Updated during build of #3989. The redirect check now skips heredoc bodies fed to non-shell programs (Step 2). See `run-a-heredoc-node-script-from-the-main-checkout-3989.md`.
- Updated during build of #4149. Heredoc stripping became an allowlist of data readers, so a body fed to anything else (`make -f -`, `at`, a shell) stays visible. `hasFileRedirection` now walks `forEachShellSegment`, the same walk `fileWriteTargets` uses: it reads the outer text and each kept body as its own chunk, so a redirect inside a kept body still sends the call down the full path (Step 2).
- Updated during build of #4028. A skipped pre-tool-use Bash call can now print the guard normalizer's `updatedInput` JSON (Step 2). See `docs/hooks.md`'s guard normalizer bullet.
- Updated during build of #4523. The `post-tool-use-failure` skip now reads the parsed `error`: it must begin with a refusal noun and carry a signature, so quoted refusal text in command output skips (Step 2).
- Updated during build of #3819. The post-tool-use-failure skip now passes either refusal signature, `Refusing to run it` or the worktree-gone `Refusing to run there` (Step 2).
- Updated during build of #4548. The pre-tool-use prefilter also covers the process-kill words (Step 2). See `keep-sibling-sessions-processes-alive-through-a-dispatched-build-4548.md`.
- Updated during wrap-up of #6727. The pre-tool-use prefilter also sends a `gh` call holding a typed-read group to the full handler, for the GitHub read gate, so Step 2's plain-command example is now `gh --version` (Step 2). See `serve-a-fleets-github-reads-from-the-hub-6727.md`.
- Updated during wrap-up of #6630. A pre-tool-use Bash call that may start a test now runs the full handler (the test-route hook), so `node script.js` left the Success state's skip examples, and a `ct-test-run` not-found failure now passes the post-tool-use-failure skip (Step 2). See `type-a-test-command-and-have-the-hook-route-it-6630.md`.
- Updated during wrap-up of #6858. The pre-tool-use prefilter also sends a `ct-lane` or `lane.js` call to the full handler, for the lane's mode-change refusal, and the skip path makes the machine lane's one call before it exits (Step 2). See `let-sessions-record-heavy-runs-6858.md`.
- Related journeys: `recover-from-a-bookkeeping-stamp-deny.md` (another deny the same pre-tool-use hook issues).
