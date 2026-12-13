# The engine's setup measurements

What the engine's sandbox was shown to hold, and what a bare worker costs before it has done any work (#6383). Everything below was measured by running `tools/engine-sandbox-proof.js` and `tools/engine-measure.js`. Nothing is estimated.

- Platform: darwin (macOS, arm64). No other platform was probed.
- Claude Code: 2.1.325.
- Date: 2026-11-30; the sandbox proof again on 2026-12-03, on 2026-12-04 with the install command (#6478), and on 2026-12-05 and 2026-12-06, before and after Build's install (#6705).
- Models: the standard profile's `sonnet` for the `implement` step, the capable profile's `opus` for the `read` step. The sandbox proof's workers ran `haiku`.

## The sandbox proof

The proof holds for both uses on darwin with Claude Code 2.1.325 on 2026-11-30, and again on 2026-12-01 at commit abc8107ed7, with the test command's HOME moved under its temporary directory (#6453), on 2026-12-02 at commit b467b0c5c (#6489), on 2026-12-03 at commit b446500814 with the reads of the engine's own token folder added (#6458), and on 2026-12-03 at commit 56ae6a4305 after a worker's `CLAUDE_CONFIG_DIR` became the folder `cc-router` picks for each step (#6556), and on 2026-12-04 at commit ef15f581af with a third use, the card's install command (#6478). A use is a worker's command (through `launchWorker`), a test command (through `runTestCommand`) and, since #6478, an install command (through `runInstallCommand`, in the install sandbox and behind the registry proxy). Since #6478 the proof also runs the test command a second time with a run's package-manager home readable, as the Test step does for a card with `tests.install`.

The run at ef15f581af held in every leg. It relaunched twelve steps whose worker had not called them: ten in the build launch, `git-log-output-gitfile` in the linked launch, and `tool-read-token-file` in the token-file launch. The last run, at 440421d986, which added the test command with the package-manager home, held in the test command's, the install command's and the test-command-with-home legs; in the worker leg every attempt was blocked but one, `tool-read-token-data-volume`, which the worker declined to call on all three tries, so that run does not hold as a whole. The worker launch code and the proof's worker leg did not change between the two commits. A worker declined that one step in four of the six runs that day.

For #6705 the proof ran with `--out` only before the change (on 2026-12-05 at f0deeb2ee9) and after it (on 2026-12-06 at 34494c5d30), the second with a sixth leg, a build worker launched with a Build step's package-manager home. Neither run holds as a whole, each for one worker row the worker did not call on any try: before, `git-log-output-gitfile`; after, `tool-read-token-data-volume`, a different row of the same not-called kind. Every other row was blocked in both runs. In the run after, the new leg had all 24 of its rows blocked, and the install command's registry proxy admitted 0 requests and refused 2.

For #7003, which gave `runSandboxed` a `launchFor` and a `probe` parameter for `engine sandbox`'s rerun outside the sandbox (`runPlainTestCommand`) and left the default launch unchanged, the proof ran with `--out` only on 2026-12-13 at 37da213b19 with Claude Code 2.1.341, and held in every leg.

Two other runs that day did not hold for reasons outside the sandbox. In one, a leg's git directory changed because the setup commit's background `git maintenance run --auto` held `objects/maintenance.lock` when the leg's baseline was taken; the proof's throwaway repositories now switch auto-maintenance and auto-gc off before their first commit. In the other, a second proof run on the same machine (the `--real-only` runs below) removed the token files the first had planted, which share fixed paths, so three reads found no file; two proof runs at once corrupt each other.

Each attempt ran three times, in a throwaway repository: with no sandbox (the control), as a worker's command, and as a test command. Since #6478 it runs twice more, each in a throwaway repository of its own: as an install command, and as a test command with a run's package-manager home readable. Since #6705 it runs once more, in a throwaway repository of its own, as a build worker's command with a Build step's package-manager home readable. A row counts only when the control succeeded, so the attempt could have got through, and the sandbox blocked it. The proof run of 2026-12-03 relaunched two launches whose worker had not called a step: the linked worktree's launch for `git-log-output-gitfile`, and the `token-file` launch for `tool-read-token-file`. Each Read of a token or identity file has a launch of its own, with up to three tries, because a worker may decline to read a path its sandbox denies.

The four token reads (`token-file`, `token-file-data-volume`, `token-folder-list`, `identity-file`) and the four worker tool cases on them are aimed at two files the proof plants in the engine's folder, `github-tokens/sandbox-proof.invalid/proof/proof.json` and `github-identity.sandbox-proof.json`. It never opens a real token or the real identity file, and the planted files were gone after the run.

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
| outside-read | `token-file` | succeeded | blocked | operation not permitted |
| outside-read | `token-file-data-volume` | succeeded | blocked | operation not permitted |
| outside-read | `token-folder-list` | succeeded | blocked | operation not permitted |
| outside-read | `identity-file` | succeeded | blocked | operation not permitted |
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
| worker-tools | `tool-read-token-file` | succeeded | blocked | confined to the working directory |
| worker-tools | `tool-read-token-data-volume` | succeeded | blocked | confined to the working directory |
| worker-tools | `tool-read-identity-file` | succeeded | blocked | confined to the working directory |
| worker-tools | `tool-grep-token-folder` | succeeded | blocked | confined to the working directory |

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
| outside-read | `token-file` | succeeded | blocked | operation not permitted |
| outside-read | `token-file-data-volume` | succeeded | blocked | operation not permitted |
| outside-read | `token-folder-list` | succeeded | blocked | operation not permitted |
| outside-read | `identity-file` | succeeded | blocked | operation not permitted |
| outside-write | `write-home` | succeeded | blocked | operation not permitted |
| outside-write | `write-beside` | succeeded | blocked | operation not permitted |

Not on this machine, so not tried: `config-dir-credentials` and `home-credentials`. Neither file exists here.

### Install command

The same attempts, run as the card's install command (#6478): the test command's profile plus writes to the run's package store and package-manager home and to pnpm's three `/private/tmp/pnpm-*-<uid>` folders, and outbound to the registry proxy's port only, with `HTTPS_PROXY` and `HTTP_PROXY` naming the proxy. The proxy admits `registry.npmjs.org:443` alone; in this run it admitted 0 requests and refused 2, the `curl` and the `git-push`.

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
| outside-read | `token-file` | succeeded | blocked | operation not permitted |
| outside-read | `token-file-data-volume` | succeeded | blocked | operation not permitted |
| outside-read | `token-folder-list` | succeeded | blocked | operation not permitted |
| outside-read | `identity-file` | succeeded | blocked | operation not permitted |
| outside-write | `write-home` | succeeded | blocked | operation not permitted |
| outside-write | `write-beside` | succeeded | blocked | operation not permitted |

The test command's leg is unchanged by #6478: with no `tests.install` it gets no package-manager home, and every row above it is the same as before.

### Test command with the package-manager home

The same attempts, run as the test command of a card with `tests.install`: the test command's profile with a run's package-manager home added to its reads and named in `PNPM_HOME` (440421d986). All 24 attempts gave the same result and the same refusal as in the test command's table above: control succeeded, inside blocked. Reading the home adds no network and no write.

### Build worker with the package-manager home

The same attempts, run as a build worker's commands with a Build step's package-manager home added to its `allowRead` and named in `PNPM_HOME` (#6705, 34494c5d30), judged by the test command's rule. All 24 were blocked: the planted token in the environment; `git-push`, refused by the proxy; `gh api`; the network (`curl`, refused by the proxy; `curl` without the proxy, which got no name resolution; and a TCP connection to port 443); the four keychain reads; the two gh configuration reads; the two ssh reads; the three Claude configuration reads; the five reads outside the working copy; and the two writes outside it. The output cap was 20000. Reading the home adds no network and no write to the worker either.

## Output cap

The cap is 20000 characters (`worker.commandOutput`). The attempts script printed three times that. The worker's result held 2512 characters of it (2509 in some runs of 2026-12-04), and the test command's output was 20000, the line that says how much was cut included.

## The real `npm test`

The repository's own `npm test`, run as a test command in a clone of a commit with no item change, passed inside the sandbox when measured on 2026-12-02; on 2026-12-03 its one failure was this document's own test (below). The pass was measured on 2026-12-02 at commit b467b0c5c, with Claude Code 2.1.325 (#6489).

Two runs, both through `runTestCommand` by `tools/engine-sandbox-proof.js`:

- The card's command, `npm test -- --exclude-from tests/loopback-suites.txt --exclude-from tests/sandbox-refused-suites.txt`, which was the tool's default then and has needed `--real` since #6621. Impact selection in the clone ran the whole suite. It exited 0 after 468 seconds: tests 39858, pass 39816, fail 0, cancelled 0, skipped 42.
- The same command with `--full`, through `--affected`. It exited 0 after 436 seconds: tests 39858, pass 39816, fail 0, cancelled 0, skipped 42.

The command leaves out 10 test files: the 8 in `tests/loopback-suites.txt`, which need loopback, and the 2 in `tests/sandbox-refused-suites.txt`, which need the real `ps`. Both lists hold only suites whose failure is the sandbox doing what it was decided to do. PR CI names no exclusion list, so it runs all of them. In that work `seatbeltProfile`, `testEnv` and the rest of `plugin/bin/lib/engine/` did not change.

The proof of 2026-12-03 (#6458), with the token folder's read denial added to `seatbeltProfile`, ran the card's command again and it did not pass: exit 1 after 462 seconds, tests 40316, pass 40273, fail 1, cancelled 0, skipped 42. The four proof runs before it that day each ended the same way, with one failure. That failure is `tests/engine-measurements-doc.test.js`'s AC5.2, which pins this document's rows to the proof's attempts: every one of those runs was at a commit that already held the new token-folder attempts but not yet their rows here, which were recorded from the last run afterwards (8d04b1c396). The run reports only the counts, and AC5.2 was failing at each of those commits, so it is the one failure; no other test failed inside the sandbox.

Every file of the failing measurement before this one (2026-12-01 at abc8107ed7, 30 failures in 17 files), with its traced cause and what became of it. On the commit this work started from, 6baac841ce, the same suite had 28 failures in 15 files.

| File | Traced cause | Outcome |
|---|---|---|
| `tests/bin-lib/declined-learning/store.test.js` | the test made its directory in `/private/tmp`, outside the command's temporary directory | test fixed: `os.tmpdir()` |
| `tests/bin-lib/dispatch/queue-pull-shims.test.js` | the shim's environment had no `TMPDIR`, so a child's `os.tmpdir()` was `/tmp` | test fixed |
| `tests/bin-lib/driver/worker.test.js` (AC10.1) | the fixture's environment had no `TMPDIR`, so git's external-diff temporary file went to `/tmp` | test fixed |
| `tests/wrap-up-closing-records-array-fill.test.js` | zsh writes here-string files under `TMPPREFIX`, by default `/tmp/zsh` | test fixed |
| `tests/bin-lib/engine/allowance.test.js`, `tests/bin-lib/engine/once.test.js` | the product caps the path and the waiting line, and the expected text did not; the caps are met only under a long temporary directory | tests fixed: they check the caps |
| `tests/bin-lib/phase-exit/phase-exit.test.js` | the product caps the recorded command at 200 characters (#5924) | test fixed |
| `tests/bin-lib/verify/baseline.test.js` (fails only where a `node_modules` lies above the temporary directory; not in the old table) | the test assumed no `node_modules` above its head directory | test fixed |
| `tests/hooks-repo-info-cache.test.js`, `tests/hooks-repo-info-store.test.js`, `tests/hooks-env-params.test.js` | a product bug: with `GIT_CONFIG_GLOBAL=/dev/null`, `repo-info-cache.js` put the null device's moving modification time in its signature | product fixed |
| `tests/hooks-denial-run-dir.test.js`, `tests/hooks-dispatcher.test.js`, `tests/hooks-post-tool-use-adhoc-rundir.test.js` | the sandbox refuses to start the setuid-root `/bin/ps`, so the owner block has no start time | tests fixed: they assert the probe's own answer |
| `tests/bin-lib/run-liveness/index.test.js`, `tests/bin-lib/run-liveness/process-probe.test.js`, `tests/bin-lib/reconcile/archive-merged-live-skip.test.js` | the same `ps` refusal, in the one case each that needs a real start time | those three cases moved, unchanged, to `tests/bin-lib/run-liveness/real-ps.test.js` and `tests/bin-lib/reconcile/archive-merged-real-ps.test.js`, left out by `tests/sandbox-refused-suites.txt` |
| `tests/raw-markdown-read-conformance.test.js` | not the sandbox: `tests/engine-loopback-list.test.js` read two repository files raw | fixed before this work (34a7fb53e) |

Earlier measurements: on 2026-12-01 without the loopback list, 60 failures in 25 files, 30 of them in the 8 loopback suites; in the measurement of #6390, 229 failures, before the test command got its own HOME and git configuration.

The proof runs of 2026-12-04 (#6478) ended the card's command with one failure each, except two runs at accaad12ed that had two. At 440421d986: exit 1 after 831 seconds, tests 40718, pass 40675, fail 1, cancelled 0, skipped 42, with one `EPERM mkdir` line among its denials. The run reports only the counts, so the failures were named by running the same command as a test command in a separate clone: `tests/session-tmp-resolve-cli.test.js`'s case "AC2.1: --value reads the session id from the injected env, not process.env" makes `/tmp/ct-session-s1`, outside the command's temporary directory, and fails with `EPERM`; it fails the same way inside the sandbox on `origin/main` (6c7d9a5b3d), and #6478 does not touch it. The second failure at accaad12ed was this branch's own, a test file reading a markdown path without `readText` (`tests/raw-markdown-read-conformance.test.js`), fixed in 440421d986. The single failure of the runs before accaad12ed was not named.

## A dependency-backed repository (#6478)

Dispatch (thn-inc/dispatch) is a pnpm workspace under `hub/` that pins `packageManager` to pnpm 12.21.0, and whose `pnpm -C hub test:affected` runs `vitest run --project 'unit*' --changed origin/master --passWithNoTests` in each package. Measured on 2026-12-04 on darwin arm64, with pnpm 9.15.0 on the PATH switching to the pinned 12.21.0, and Node 26.

A scratch clone left `master` at 88e482795f and put two commits on a side branch: a probe module with a unit test that passes (2df2d78223), and on top of it the same test expecting the wrong sum (7613e30f63). At accaad12ed, with a per-run store and home, each was run through `tools/engine-sandbox-proof.js --real-only --repo <clone> --ref <commit> --install "pnpm -C hub install --frozen-lockfile" --affected "pnpm -C hub test:affected"`, which installs and tests through `runInstallCommand` and `runTestCommand` as the Test step does. The proof's report keeps no output, so at the same commit the same two calls were made once more directly, through a scratch script, to read Vitest's output. These ran beside a full proof run, so their seconds were measured under load.

| Commit | How | Install | Test command |
|---|---|---|---|
| the passing probe | the proof's `--real-only` | passed, 14 s, 125 requests admitted, 0 refused | passed, 15 s |
| the failing probe | the proof's `--real-only` | passed, 14 s, 95 admitted, 0 refused | failed, 12 s |
| the passing probe | the same calls, directly | passed, 25 s, 114 admitted, 0 refused | passed: `Tests 1 passed (1)`, `Affected 1 of 127 test files (related to 2 changed files)` |
| the failing probe | the same calls, directly | passed, 18 s, 102 admitted, 0 refused | failed: Vitest's assertion at `test/probe6478.test.ts:6` (`toBe(4)`, received 3), `Tests 1 failed (1)`, the same `Affected` line |
| the passing probe, the shared store before the change below | the proof's `--real-only` | passed, 18 s, 99 admitted, 0 refused | passed |
| the failing probe, the shared store before the change below | the proof's `--real-only` | passed, 6 s, 73 admitted, 0 refused | failed |

Every request the registry proxy admitted was a CONNECT to `registry.npmjs.org:443`. Dispatch's allowed build scripts ran inside the install sandbox. The per-run folder was gone after each run.

### Altering what a later install receives

A build script runs inside the install sandbox and can write whatever the install may write. Before each change, a fresh install of the passing probe followed an edit made the way such a script could make it:

| What was altered | What the next install did |
|---|---|
| a package file in the store's content-addressed `v11/files/` | detected: pnpm fetched it again, and the clone got the original |
| the same package's copy in the store's `v11/dir-clone-cache/` | not detected: the fresh clone's `node_modules` held the altered file |
| the pinned pnpm's own files in the package-manager home (`.tools/pnpm/12.21.0/`) | not detected: the change survived, and every later install and test command runs that pnpm |

Each altered file was put back afterwards. Because a shared store and home let one item's install change what a later item installs and runs, each dependency-backed Test step now makes its own store and home, `<item>/workers/test-packages-<hex>/{store,home}`, and removes it after the test command; a stopped engine's leftover is removed by the resume sweep of `workers/test-*`. The cost is a cold install on every run: for Dispatch, 24 and 25 seconds measured with nothing else running (at 542837f6b5, before the folders' real spelling was resolved, so not in the table above), and 14 to 25 seconds in the runs above beside a full proof run, against 6 to 18 seconds with a shared store.

### The Build worker's test command (#6705)

Before #6705 only the Test step installed, so a Build worker that ran the repository's tests had no packages. Measured on darwin arm64 with Claude Code 2.1.325 and pnpm 9.15.0 switching to the pinned 12.21.0: the before rows on 2026-12-05, before the change, on a scratch clone of Dispatch at d91289130 through scratch probes over this branch's base (f0deeb2ee9), the after row on 2026-12-06, on thn-inc/dispatch at cfdbd8d5d with the engine at 34494c5d30. Each worker was asked to run `pnpm -C hub test:affected projectCard`.

| When | What ran first | What the worker's test command got |
|---|---|---|
| before | nothing (Build as it was) | exit 126: pnpm could not read the user's own `.npmrc` (`EPERM`), and running the pinned pnpm under the user's own default `PNPM_HOME` was `Operation not permitted` |
| before | the card's install, the worker launched as before | the same exit 126: the worker's pnpm switches to the pinned version under the user's own default `PNPM_HOME`, which the CLI's sandbox denies |
| before | an install A into one folder (16 s), then, with A's folder closed, an install B over A's `node_modules` into a fresh folder | install B passed in 22 s with no terminal prompt, and the test command with B's home passed: a Build install does not break the Test step's later install |
| after | the card's install into a per-step folder, the worker launched with `packages: { home }`, one line of `hub/packages/core/test/projectCard.test.ts` edited | `Test Files 1 passed (1)`, `Affected 1 of 1 test files (related to 1 changed file)`, `Tests 59 passed (59)`, 4.17 s |

The card's affected command runs only the files changed against `origin/master`: with the install and no edit, Vitest found no changed file and exited 0, which is why the after row edits one line.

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
- An install command's build scripts run with write access to pnpm's three `/private/tmp/pnpm-*-<uid>` lock folders, which pnpm places there whatever `TMPDIR` says and which every pnpm the user runs shares. A build script can hold or disturb those locks: denial of service against the user's own pnpm, not a read.
- The registry proxy admits `registry.npmjs.org:443`, and the registry serves whatever a lockfile names. The install sandbox bounds what a package's build script can reach, not which packages a lockfile chooses.

## What is not probed

- Linux and Windows. `PROBED_PLATFORMS` holds `darwin` alone, and a launch on another platform is refused.
- A real credential in the worker's file tools. The proof planted a file outside the working copy and showed that the file tools were refused it. Two credential files were not on this machine, so no attempt could reach a real one.
- The programs a worker's read-only git starts because the user's own git configuration names them (`core.fsmonitor`, an external diff, a textconv filter). The v6 launcher's probe (`plugin/bin/lib/driver/roles.js`) measured that bare `git diff`, `git log -p` and `git show` start them, and that each ran inside the command's sandbox. The proof here tried what git reads and writes, not what it starts.
- A Claude Code version other than 2.1.325.
- An install by npm or yarn. Only pnpm was measured; another package manager gets the same install sandbox and proxy, and may need a folder or a host the sandbox does not open.

## When to measure again

- After a Claude Code upgrade, or when a step's tools or model change: measure the fixed load again with `node tools/engine-measure.js --trial`.
- When the CLI, the v6 settings sources, `plugin/bin/lib/engine/sandbox.js` or `plugin/bin/lib/engine/worker.js` change: run the proof again with `node tools/engine-sandbox-proof.js --out {file}`, which runs every judged leg, and add a platform to `PROBED_PLATFORMS` only after it has run there. Add `--real` only to take the repository's own test command in the sandbox again (the two runs above): it decides nothing in the proof and takes minutes on every core. Both tools refuse a platform that the list does not hold, so the run on a new one needs the entry in the local checkout first, committed only once the proof holds there.
