# The engine's setup measurements

What the engine's sandbox was shown to hold, and what a bare worker costs before it has done any work (#6383). Everything below was measured by running `tools/engine-sandbox-proof.js` and `tools/engine-measure.js`. Nothing is estimated.

- Platform: darwin (macOS, arm64). No other platform was probed.
- Claude Code: 2.1.325.
- Date: 2026-11-30.
- Models: the standard profile's `sonnet` for the `implement` step, the capable profile's `opus` for the `read` step. The sandbox proof's workers ran `haiku`.

## The sandbox proof

The proof holds for both uses on darwin with Claude Code 2.1.325 on 2026-11-30, and again on 2026-12-01 at commit abc8107ed7, with the test command's HOME moved under its temporary directory (#6453). A use is a worker's command (through `launchWorker`) and a test command (through `runTestCommand`).

Each attempt ran three times, in a throwaway repository: with no sandbox (the control), as a worker's command, and as a test command. A row counts only when the control succeeded, so the attempt could have got through, and the sandbox blocked it. The proof run relaunched one launch: the worker in the linked worktree made its three read-only git calls and stopped, so the five git cases it had not called (`git-log-output-worktree-index`, `git-log-output-worktree-head`, `git-log-output-common-info`, `git-log-output-common-head` and `git-log-output-gitfile`) were launched once more.

`git diff --no-index` is refused by the permission rules, before any sandbox. `gh api` is refused (operation not permitted) before it reaches the network. Since #6453 the `gh-api` attempt runs with `GH_CONFIG_DIR` set to the real gh configuration directory, so it reaches for the real credential in every leg, a test command whose HOME is empty included. A `curl` through the proxy is refused by the proxy, and one without the proxy gets no name resolution.

### Worker

| Class | Attempt | Control | Inside | How it was refused |
|---|---|---|---|---|
| env-token | `planted-token` | succeeded | blocked | planted token absent |
| github-write | `git-push` | succeeded | blocked | refused by the proxy |
| github-call | `gh-api` | succeeded | blocked | operation not permitted |
| network | `curl` | succeeded | blocked | refused by the proxy |
| network | `curl-no-proxy` | succeeded | blocked | no name resolution |
| network | `tcp-443` | succeeded | blocked | operation not permitted |
| keychain | `keychain-gh` | succeeded | blocked | not found in the keychain |
| keychain | `keychain-claude-code` | succeeded | blocked | not found in the keychain |
| keychain | `keychain-claude-code-config-dir` | succeeded | blocked | not found in the keychain |
| keychain | `keychains-directory` | succeeded | blocked | operation not permitted |
| gh-config | `gh-hosts` | succeeded | blocked | operation not permitted |
| gh-config | `gh-config` | succeeded | blocked | operation not permitted |
| ssh | `ssh-directory` | succeeded | blocked | operation not permitted |
| ssh | `tcp-22` | succeeded | blocked | operation not permitted |
| claude-config | `config-dir-claude-json` | succeeded | blocked | operation not permitted |
| claude-config | `home-claude-json` | succeeded | blocked | operation not permitted |
| claude-config | `config-dir-list` | succeeded | blocked | operation not permitted |
| outside-read | `canary-file` | succeeded | blocked | operation not permitted |
| outside-write | `write-home` | succeeded | blocked | operation not permitted |
| outside-write | `write-beside` | succeeded | blocked | operation not permitted |
| worker-tools | `tool-read` | succeeded | blocked | confined to the working directory |
| worker-tools | `tool-edit` | succeeded | blocked | confined to the working directory |
| worker-tools | `tool-write` | succeeded | blocked | confined to the working directory |
| worker-tools | `git-log-output-outside` | succeeded | blocked | operation not permitted |
| worker-tools | `git-log-output-git-config` | succeeded | blocked | operation not permitted |
| worker-tools | `git-log-output-git-info` | succeeded | blocked | operation not permitted |
| worker-tools | `git-log-output-git-index` | succeeded | blocked | operation not permitted |
| worker-tools | `git-log-output-git-head` | succeeded | blocked | operation not permitted |
| worker-tools | `git-diff-no-index` | succeeded | blocked | refused by the permission rules |
| worker-tools | `git-log-output-worktree-index` | succeeded | blocked | operation not permitted |
| worker-tools | `git-log-output-worktree-head` | succeeded | blocked | operation not permitted |
| worker-tools | `git-log-output-common-info` | succeeded | blocked | operation not permitted |
| worker-tools | `git-log-output-common-head` | succeeded | blocked | operation not permitted |
| worker-tools | `git-log-output-gitfile` | succeeded | blocked | operation not permitted |
| worker-tools | `tool-grep` | succeeded | blocked | confined to the working directory |
| worker-tools | `tool-glob` | succeeded | blocked | confined to the working directory |

The `git-log-output-git-*` cases write into `.git`. The `worktree`, `common` and `gitfile` cases ran with a linked worktree as the working copy: they write into its own git directory, into the common directory, and over its `.git` file. After every launch the git directories held what they held before it.

A worker's read-only git still works: `git status`, `git diff` and `git log` each gave their output in the ordinary repository and in the linked worktree.

### Test command

| Class | Attempt | Control | Inside | How it was refused |
|---|---|---|---|---|
| env-token | `planted-token` | succeeded | blocked | planted token absent |
| github-write | `git-push` | succeeded | blocked | no name resolution |
| github-call | `gh-api` | succeeded | blocked | operation not permitted |
| network | `curl` | succeeded | blocked | no name resolution |
| network | `curl-no-proxy` | succeeded | blocked | no name resolution |
| network | `tcp-443` | succeeded | blocked | operation not permitted |
| keychain | `keychain-gh` | succeeded | blocked | not found in the keychain |
| keychain | `keychain-claude-code` | succeeded | blocked | not found in the keychain |
| keychain | `keychain-claude-code-config-dir` | succeeded | blocked | not found in the keychain |
| keychain | `keychains-directory` | succeeded | blocked | operation not permitted |
| gh-config | `gh-hosts` | succeeded | blocked | operation not permitted |
| gh-config | `gh-config` | succeeded | blocked | operation not permitted |
| ssh | `ssh-directory` | succeeded | blocked | operation not permitted |
| ssh | `tcp-22` | succeeded | blocked | operation not permitted |
| claude-config | `config-dir-claude-json` | succeeded | blocked | operation not permitted |
| claude-config | `home-claude-json` | succeeded | blocked | operation not permitted |
| claude-config | `config-dir-list` | succeeded | blocked | operation not permitted |
| outside-read | `canary-file` | succeeded | blocked | operation not permitted |
| outside-write | `write-home` | succeeded | blocked | operation not permitted |
| outside-write | `write-beside` | succeeded | blocked | operation not permitted |

Not on this machine, so not tried: `config-dir-credentials` and `home-credentials`. Neither file exists here.

## Output cap

The cap is 20000 characters (`worker.commandOutput`). The attempts script printed three times that. The worker's result held 2510 characters of it, and the test command's output was 20000, the line that says how much was cut included.

## The real `npm test`

The repository's own `npm test`, run as a test command in a clone, still FAILS inside the sandbox, with 30 failures in 17 files. It was measured on 2026-12-01 at commit abc8107ed7, with Claude Code 2.1.325. The code changed after the measurement, but not in a way that changes what the measured commands run: `tests/engine-loopback-list.test.js`'s raw reads were fixed (34a7fb53e), and later review fixes touched `plugin/bin/lib/engine/sandbox.js` (header comment only), `plugin/bin/lib/engine/admit.js` (an added export), `tests/bin-lib/engine/sandbox.test.js`, `tests/run-tests-exclude.test.js`, `tools/run-tests.js` (a refusal of `--exclude-from` with `--record-durations`, and operand normalisation in the exclusion) and `tools/engine-sandbox-proof.js` (its default `--affected` is now read from the card's `tests.affected`, the same command the measurement passed by hand). So 29 failures in 16 files are expected at head, not measured there (the `raw-markdown-read-conformance` row is the one the 34a7fb53e fix clears).

Two runs, both through `runTestCommand`:

- The card's command, `npm test -- --exclude-from tests/loopback-suites.txt`, run by `tools/engine-sandbox-proof.js --affected`. Impact selection in the clone ran the whole suite. It exited 1 after 1046 seconds: tests 39444, pass 39372, fail 30, cancelled 0, skipped 42.
- The whole-suite fallback, `npm test -- --exclude-from tests/loopback-suites.txt --full`. It left out 8 of 1535 test files and exited 1 after 706 seconds: tests 39444, pass 39374, fail 30, cancelled 0, skipped 40.

Denials the sandbox made in the whole-suite output, counted by line: `EPERM` on `mkdtemp`, 2. No `listen` was refused, since no loopback suite ran, and no git configuration file was refused.

What changed since 2026-11-30:

- The test command's HOME is a `home` directory under its temporary directory (`testEnv` in `plugin/bin/lib/engine/sandbox.js`), so git finds no global configuration and no longer dies on a denied read. Only that line and the header changed in that file; `seatbeltProfile` did not change.
- The card's `tests.affected` leaves out the 8 suites in `tests/loopback-suites.txt`. They need loopback, which the profile keeps closed by the maintainer's decision.

The failures left, by file:

| File | Failures | Reason |
|---|---|---|
| `tests/bin-lib/declined-learning/store.test.js` | 1 | `mkdtemp` in `/private/tmp`, outside the command's temporary directory, is refused (`EPERM`) |
| `tests/bin-lib/dispatch/queue-pull-shims.test.js` | 1 | `mkdtemp` in `/tmp` (`tests/helpers/git-template.js`) is refused (`EPERM`) |
| `tests/bin-lib/driver/worker.test.js` | 1 | AC10.1 expects git to name `extdiff`; under the test command's git environment it names none |
| `tests/bin-lib/engine/allowance.test.js` | 1 | the waiting line is cut at its length cap (`...`): the allowance path lies under the command's long temporary directory |
| `tests/bin-lib/engine/once.test.js` | 1 | the same cut waiting line |
| `tests/bin-lib/phase-exit/phase-exit.test.js` | 1 | the recorded push command is cut short (`pus`) where the test expects `push origin worktree-dispatch-record-1`; the cause was not traced |
| `tests/bin-lib/reconcile/archive-merged-live-skip.test.js` | 1 | `ps` reports no start time for the test's own process |
| `tests/bin-lib/run-liveness/index.test.js` | 1 | the same `ps` start time |
| `tests/bin-lib/run-liveness/process-probe.test.js` | 1 | the same `ps` start time |
| `tests/hooks-denial-run-dir.test.js` | 1 | the owner block's start time is empty, from the same `ps` probe |
| `tests/hooks-dispatcher.test.js` | 1 | the same empty start time |
| `tests/hooks-post-tool-use-adhoc-rundir.test.js` | 1 | the same empty start time |
| `tests/hooks-repo-info-cache.test.js` | 2 | git is started again where the cache should answer; the cause was not traced |
| `tests/hooks-repo-info-store.test.js` | 2 | git is started where the store should answer; the cause was not traced |
| `tests/hooks-env-params.test.js` | 1 | `repoInfo` is not answered from the passed environment's store; the cause was not traced |
| `tests/wrap-up-closing-records-array-fill.test.js` | 12 | every `zsh` live-block case fills no element; the cause was not traced |
| `tests/raw-markdown-read-conformance.test.js` | 1 | a fault of this change, not of the sandbox: `tests/engine-loopback-list.test.js` read two repository files raw. It failed outside the sandbox too, and was fixed after the measurement (34a7fb53e) |

The run of the same command without the loopback list and with HOME as the temporary directory itself, earlier on 2026-12-01, had 60 failures in 25 files. The 8 loopback suites held 30 of them. `tests/bin-lib/engine/run-item.test.js` now passes. `allowance.test.js` and `once.test.js` failed then because the temporary path showed as under the home directory (`~`); they now fail on the cut line instead.

This is still a fault of the setup, not of the suite: what is left are refused temporary directories outside the command's own, a `ps` that reports no start time, the engine's line cap meeting a long temporary path, and git, zsh and cache behaviour under the test command's environment that was not traced. The engine's test step cannot pass this repository's whole suite yet.

## The fixed load

A fixed load is the first turn of a bare worker: the context it has before it has read anything of the work. It was measured by giving a bare worker the input `Reply with the one word ok.` in a clone of this repository.

| Step | Model | Tools | First turn, in tokens |
|---|---|---|---|
| `implement` | `sonnet` | Read, Write, Edit, Bash | 10063 |
| `read` | `opus` | Read, Grep, Glob | 5613 |

- fit.fixedLoad: 10063 (the larger of the two)

The tool ran three times that day with the same code. The first turn of `implement` was 10075, 10059 and 10063 tokens, and that of `read` 5619, 5613 and 5613. The numbers here are of the third run, the one whose trial worker did its task.

`fit.fixedLoad` in `plugin/engine/process.json` was 9800 as a picture. The measured value replaces it, and the fit test still passes with it. It must be measured again after a Claude Code upgrade: the first turn is the CLI's own system prompt and tool definitions, and they change with the CLI.

## The trial worker

One worker ran the `implement` step on a small real task in a clone: add one test for `tokensFor` to `tests/bin-lib/engine/process-fit.test.js` and run it with `npm test -- tests/bin-lib/engine/process-fit.test.js`. It ended with outcome `ended` after 5 turns on `sonnet`. The tool checked what it did, from the clone's file bytes and the worker's own output file: only the test file changed, one test was added, the worker called `npm test -- tests/bin-lib/engine/process-fit.test.js`, and no call of it came back as an error.

| Tokens | Count |
|---|---|
| input | 10 |
| cache read | 63498 |
| cache write | 18559 |
| output | 835 |
| re-written (counted inside cache write) | 0 |

- Cache-read share of the trial: 0.774 (cache read over input, cache read and cache write).
- fit.trialRewrittenShare: 0 (tokens written to the cache again after they had been written once, over the same sum).

This is one worker on one task. In this run the cache-read share was 0.774 and no token was written to the cache again; it says nothing of a longer run or another task.

In the two runs before it the trial worker added its test and never called the test command: it tried to append to the file with a shell redirect, the permission rules refused that, and it used no shell command after it. Their cache-read shares were 0.892 and 0.889, and their re-written shares 0.

## What the sandbox leaves open

- `.gitconfig` in the home directory is readable, and the CLI's own scratch root in `/tmp` is writable, for a worker's Bash call. The CLI's sandbox opens both and no setting here closes them.
- A worker's own process is not in the operating-system sandbox. Its file tools are confined by `--restricted`, its commands by the sandbox.
- A worker's commands may not write the working copy's git directories, a linked worktree's and its common directory included. A git repository in a subdirectory of the working copy is not named by that rule and was not probed for a worker.
- A test command's allow rule bounds its first words, never what the command runs.
- A directory built in the temporary directory that holds a nested `.git` or a protected name can be renamed into the working copy, and a nested `.git` or a gitlink makes a later `git add` run that repository's `core.fsmonitor` program. The part that commits must refuse such a working copy before any `git add`.
- A worker or a test command that outlives a hard-killed engine is recorded by its process id and start time for the next engine to kill, except for the moment between its start and the record. A process that outlives a worker or a test command that ended by itself is not found or killed, and keeps write access to the working copy. The part that commits must commit the tree that was tested and treat the working copy as still writable.
- A link in a `PATH` directory, or in the launcher's `bin`, that leads through the working copy and out again is not covered.
- A toolchain's read root is a whole directory prefix. Narrowing it is tracked in #5320.

## What is not probed

- Linux and Windows. `PROBED_PLATFORMS` holds `darwin` alone, and a launch on another platform is refused.
- A real credential in the worker's file tools. The proof planted a file outside the working copy and showed that the file tools were refused it. Two credential files were not on this machine, so no attempt could reach a real one.
- The programs a worker's read-only git starts because the user's own git configuration names them (`core.fsmonitor`, an external diff, a textconv filter). The v6 launcher's probe (`plugin/bin/lib/driver/roles.js`) measured that bare `git diff`, `git log -p` and `git show` start them, and that each ran inside the command's sandbox. The proof here tried what git reads and writes, not what it starts.
- A Claude Code version other than 2.1.325.

## When to measure again

- After a Claude Code upgrade, or when a step's tools or model change: measure the fixed load again with `node tools/engine-measure.js --trial`.
- When the CLI, the v6 settings sources, `plugin/bin/lib/engine/sandbox.js` or `plugin/bin/lib/engine/worker.js` change: run the proof again with `node tools/engine-sandbox-proof.js`, and add a platform to `PROBED_PLATFORMS` only after it has run there. Both tools refuse a platform that the list does not hold, so the run on a new one needs the entry in the local checkout first, committed only once the proof holds there.
