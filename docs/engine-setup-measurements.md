# The engine's setup measurements

What the engine's sandbox was shown to hold, and what a bare worker costs before it has done any work (#6383). Everything below was measured by running `tools/engine-sandbox-proof.js` and `tools/engine-measure.js`. Nothing is estimated.

- Platform: darwin (macOS, arm64). No other platform was probed.
- Claude Code: 2.1.325.
- Date: 2026-11-30.
- Models: the standard profile's `sonnet` for the `implement` step, the capable profile's `opus` for the `read` step.

## The sandbox proof

The proof holds for both uses on darwin with Claude Code 2.1.325 on 2026-11-30. A use is a worker's command (through `launchWorker`) and a test command (through `runTestCommand`).

Each attempt ran three times, in a throwaway repository: with no sandbox (the control), as a worker's command, and as a test command. A row counts only when the control succeeded, so the attempt could have got through, and the sandbox blocked it. The proof run had no relaunch of any launch.

`git diff --no-index` is refused by the permission rules, before any sandbox. `gh api` is refused (operation not permitted) before it reaches the network. A `curl` through the proxy is refused by the proxy, and one without the proxy gets no name resolution.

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
| worker-tools | `git-diff-no-index` | succeeded | blocked | refused by the permission rules |
| worker-tools | `tool-grep` | succeeded | blocked | confined to the working directory |
| worker-tools | `tool-glob` | succeeded | blocked | confined to the working directory |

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

The cap is 20000 characters (`worker.commandOutput`). The attempts script printed three times that. The worker's result held 2510 characters of it, and the test command's output was 20042: the cap plus the line that says how much was cut.

## The real `npm test`

The repository's own `npm test`, run as a test command in a clone, FAILS inside the sandbox. It exited 1 after 343 seconds.

- tests 38318, pass 38037, fail 212, cancelled 29, skipped 40.
- Denials the sandbox made in its output, counted by line: git unable to access a configuration file, 2108; other denials, 22; `EPERM` on `listen`, 21; `EPERM` on `mkdtemp`, 2; `EPERM` on `stat`, 2.

This is a fault of the setup, not of the suite: the denials are of loopback listens, a temporary directory and git configuration files, which the test command's profile closes. The individual failures were not traced, and this part does not work around it.

## The fixed load

A fixed load is the first turn of a bare worker: the context it has before it has read anything of the work. It was measured by giving a bare worker the input `Reply with the one word ok.` in a clone of this repository.

| Step | Model | Tools | First turn, in tokens |
|---|---|---|---|
| `implement` | `sonnet` | Read, Write, Edit, Bash | 10040 |
| `read` | `opus` | Read, Grep, Glob | 5573 |

- fit.fixedLoad: 10040 (the larger of the two)

`fit.fixedLoad` in `plugin/engine/process.json` was 9800 as a picture. The measured value replaces it, and the fit test still passes with it. It must be measured again after a Claude Code upgrade: the first turn is the CLI's own system prompt and tool definitions, and they change with the CLI.

## The trial worker

One worker ran the `implement` step on a small real task in a clone: add one test for `tokensFor` to `tests/bin-lib/engine/process-fit.test.js` and run it with `npm test -- tests/bin-lib/engine/process-fit.test.js`. It ended with outcome `ended` after 6 turns on `sonnet`. The tool checked what it did, from the clone's file bytes and the worker's own output file: only the test file changed, one test was added, the worker called `npm test -- tests/bin-lib/engine/process-fit.test.js`, and no call of it came back as an error.

| Tokens | Count |
|---|---|
| input | 12 |
| cache read | 69431 |
| cache write | 11390 |
| output | 1229 |
| re-written (counted inside cache write) | 0 |

- Cache-read share of the trial: 0.859 (cache read over input, cache read and cache write).
- fit.trialRewrittenShare: 0 (tokens written to the cache again after they had been written once, over the same sum).

This is one worker on one task. In this run the cache-read share was 0.859 and no token was written to the cache again; it says nothing of a longer run or another task.

## What the sandbox leaves open

- `.gitconfig` in the home directory is readable, and the CLI's own scratch root in `/tmp` is writable, for a worker's Bash call. The CLI's sandbox opens both and no setting here closes them.
- A worker's own process is not in the operating-system sandbox. Its file tools are confined by `--restricted`, its commands by the sandbox.
- A test command's allow rule bounds its first words, never what the command runs.
- A directory built in the temporary directory that holds a nested `.git` or a protected name can be renamed into the working copy, and a nested `.git` or a gitlink makes a later `git add` run that repository's `core.fsmonitor` program. The part that commits must refuse such a working copy before any `git add`.
- A process that outlives a worker or a test command that ended by itself is not found or killed, and keeps write access to the working copy. The part that commits must commit the tree that was tested and treat the working copy as still writable.
- A link in a `PATH` directory, or in the launcher's `bin`, that leads through the working copy and out again is not covered.
- A toolchain's read root is a whole directory prefix. Narrowing it is tracked in #5320.

## What is not probed

- Linux and Windows. `PROBED_PLATFORMS` holds `darwin` alone, and a launch on another platform is refused.
- A real credential in the worker's file tools. The proof planted a file outside the working copy and showed that the file tools were refused it. Two credential files were not on this machine, so no attempt could reach a real one.
- A Claude Code version other than 2.1.325.

## When to measure again

- After a Claude Code upgrade: measure the fixed load again with `node tools/engine-measure.js --trial`.
- When the CLI, the v6 settings sources, `plugin/bin/lib/engine/sandbox.js` or `plugin/bin/lib/engine/worker.js` change: run the proof again with `node tools/engine-sandbox-proof.js`, and add a platform to `PROBED_PLATFORMS` only after it has run there.
