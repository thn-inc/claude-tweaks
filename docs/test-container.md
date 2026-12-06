# Test container

The test container is a pinned Linux image (`tools/test-container/`) plus a command that runs this repository's tests inside it (`tools/test-container.js run`). CI runs its test shards in the same image, so a run on a maintainer's Mac gives the verdict CI gives. The motivation is in #6606 (the same tests cost two to four times more CPU on macOS than in a Linux container on the same Mac); the order this belongs to is #6642, whose part #6645 added the image and `run`. Its part #6646 adds a long-lived container on a Mac and the `on`, `off`, `setup` and `status` commands that manage it; see "The routed container on a Mac" below. Everything here is maintainer tooling: nothing under `tools/` ships with the plugin (`docs/decisions/0015-*`).

## Running tests in the image

Prerequisite: Docker, running. Run from the repository's main checkout or from any linked worktree under it.

```
node tools/test-container.js run tests/statusline.test.js
node tools/test-container.js run tests/a.test.js tests/b.test.js
node tools/test-container.js run -- --full
node tools/test-container.js run -- --shard 2/4
```

Operands are either test files, or runner flags after a leading `--` (they go to `tools/run-tests.js` unchanged). The two forms cannot be mixed: a flag among files, or a `--` anywhere but first, is a usage error. A first word that is not `run` or one of the four lifecycle commands (`on`, `off`, `setup`, `status`, described under "The routed container on a Mac") is also a usage error (`unknown command ...` or `no command`), as is `run` with no files and `run --` with no flags. A usage error prints `test-container.js: {reason}` and the usage lines (one per form of the tool), and exits 2.

Tests that reach GitHub call the real `gh` with `GH_TOKEN`, and the container cannot read the host's `gh` login. On a Mac, set `GH_TOKEN` in the environment of the command for such a run, for example:

```
GH_TOKEN="$(gh auth token)" node tools/test-container.js run -- --full
```

`run` passes `GH_TOKEN` into the container by name (`-e GH_TOKEN`, no value on the command line), and only when it is set in the caller's environment. The same holds for `GIT_AUTHOR_NAME`, `GIT_AUTHOR_EMAIL`, `GIT_COMMITTER_NAME`, `GIT_COMMITTER_EMAIL` and `CI`. No other host variable is passed: not `HOME`, `PATH` or a temporary-directory variable. Never write a token value into a command, a file or this document.

### What `run` does

1. Parses the arguments, then resolves the calling checkout and the repository's main checkout (the parent of the common git directory, links resolved). A checkout it cannot resolve, or one outside the main checkout, ends the run before Docker is used: `test-container.js: cannot resolve this git checkout ({reason}) — nothing run`, or `test-container.js: this checkout is outside the repository's main checkout — nothing run`; both exit 2.
2. Lists images tagged `ct-tests-run` (the first Docker call). Without Docker it prints `test-container.js: docker is not installed or not on PATH — nothing run` and exits 1. This comes before the suite slot below, so a machine without Docker does not wait in the slot queue to learn that. If the listing fails for another reason (usually Docker is installed but its daemon is not running) it prints `test-container.js: docker cannot list images ({reason}) — nothing run` and exits 1, also before the slot. Otherwise it removes each `ct-tests-run:{hash}-{pid}` image whose pid is no longer alive (an image a killed `run` left behind); a removal that fails prints `test-container.js: could not remove stale image {tag} ({reason})`.
3. On macOS only, and unless `CT_TEST_SUITE_SLOT_HELD=1` is already set, takes a suite slot like any local test run (`plugin/bin/lib/suite-slot.js`): the lane a host run of the same operands would take (a few files, or a full run). It releases the slot when it ends. Linux runs take no slot.
4. Computes the content hash of `tools/test-container/` in the calling checkout (below). If an image tagged `ct-tests-ci:{hash}` is already loaded, it uses that image, builds nothing, prints `image      {hash} loaded, not built` and does not remove the image afterwards (CI's shards load this image from the cache, see below). Otherwise it builds `ct-tests-run:{hash}-{pid}` from this worktree's `tools/test-container/` and prints `image      built from this worktree's tools/test-container/ ({hash}), {seconds}s`. The `{hash}` is the full 64-character hash. A build that fails prints `test-container.js: docker build failed (status {n}): {last 4 KB of Docker's stderr}` and exits 1; Docker's build output streams to standard error as it happens.
5. Starts one throwaway container: `docker run --rm -i --init`, the main checkout mounted read-only at its own path, the calling checkout's root as the working directory, `CT_TEST_IN_CONTAINER=1` set, running `node {root}/tools/test-container/entry.js {operands}`. Arguments go to Docker as separate elements, never through a shell string, so a space in the checkout's path is safe; a comma or double quote in the path is CSV-quoted for `--mount`.
6. Passes the container's standard output through unchanged and its standard error line by line, dropping the entry process's one `ct-test-entry: {...}` line. Exits with the container's exit code.
7. Removes the image it built and prints `image      {hash} removed` (or `image      {hash} could not be removed: {reason}`).

The two `image` lines go to standard error, never standard output. CI tees `run`'s standard output into each shard's log and `tools/merge-shard-logs.js` needs that log to end in the runner's TAP summary; a line printed after the summary would make it refuse the log. Standard output therefore carries the container's output and nothing else.

Exit codes: the run's own (the runner's code, passed through the entry process) in the normal case; 2 for a usage error, an unresolvable checkout, or a checkout outside the main checkout; 1 for a missing Docker, a Docker that cannot list images, a failed build, or a Docker client that could not start (`test-container.js: could not start docker: {reason}`); 130 or 143 when a stop signal ended it (next section); 1 also for an error `run` did not expect, which prints `test-container.js: {message}`.

### Standard input

`run` gives the Docker client a standard-input pipe of its own that it holds open and never writes to, never the caller's standard input. A caller with a closed standard input (a GitHub Actions step, an agent's shell, `< /dev/null`) would otherwise end the run at once, because the entry process stops its run when its standard input closes. The reasoning behind the design (not a recorded check): an inherited terminal would do the opposite, staying open after `run` is killed, so the container would live on. With the private pipe, killing `run` (even with `SIGKILL`, which no handler can catch) closes the pipe, the client forwards the end of input, and the entry process stops its run.

### Stop signals

Handlers for `SIGINT` and `SIGTERM` are installed after the stale-image sweep (step 2) and, on macOS, once the slot is held (Linux takes none). Before that (while it lists images or waits in the slot queue) nothing is held, so the signal keeps its default action and the process dies by it.

- During the build: the build call is synchronous, so a signal sent only to `run`'s process is read after the build returns, not during it. `run` then starts no container, removes the image it built (it also tries the removal when the build itself failed after a signal; if Docker answers `No such image` there, because the build never tagged one, nothing is printed, and any other failed removal prints the failed-removal line as on every other path), releases the slot, and exits 130 (`SIGINT`) or 143 (`SIGTERM`).
- While the container runs: the signal is forwarded to the Docker client, which by default passes it on to the container's process (not separately exercised in this build). The entry process's own `SIGINT` and `SIGTERM` handlers stop the runner's process group (below), and `run` exits 130 or 143 whatever code the client reported, after removing its image and releasing the slot.
- `SIGKILL` of `run`: nothing runs. During the build, the process that runs `docker build` for `run` checks once a second whether its parent is still there; when it is not, it kills `docker build` and exits, so the build does not run on (covered by a test with a stand-in `docker`, not exercised against a real build). While the container runs, the container ends because its standard input closes (previous section); the image stays tagged `ct-tests-run:{hash}-{pid}` until the next `run` removes it as a stale image (step 2). Recorded live below.

### The read-only checkout

The repository's main checkout is bind-mounted read-only at the same absolute path it has on the host, and the working directory is the calling checkout's root inside it. A linked worktree under the main checkout (this repository keeps them in `.claude/worktrees/`) is inside the mount with its files and its git directory, so the tests read the worktree's files from disk, uncommitted changes included, and git resolves the worktree.

Because the mount is read-only, a test that writes a file beside itself (into the checkout) fails under `run` with `EROFS: read-only file system` and passes in a host run. That is the intended difference: such a test must write to the temporary directory instead (checked live below). Each run gets a private temporary directory inside the container (`TMPDIR` of the runner), removed when the run ends.

The image holds no repository code and no `node_modules` (the repository declares no runtime or development dependencies); what the tests run is the checkout's own code through the mount.

## What the image holds, and why

Defined in `tools/test-container/Dockerfile`; `tests/test-container-image.test.js` reads it and fails if a pin below is broken.

| Part | Why |
|---|---|
| `node:20-bookworm-slim`, pinned by index digest (`FROM ...@sha256:`) | Node 20 is the version CI's suite targets. The digest makes a rebuild start from the same base. |
| Debian packages `procps` (`ps`), `gawk`, `zsh`, `locales`, `ca-certificates`, `curl`, `libcurl4`, installed from a dated snapshot of the Debian archives (`snapshot.debian.org`, `20261201T000000Z`) | The tests that use `ps`, `jq`, `gawk` and `zsh` skip or fail without them (#6606 measured 15 skips from missing `jq` and `gawk`; `jq` itself has its own row below; zsh covers #4768, the zsh-only regression cases CI skipped). The snapshot makes every `apt-get` call resolve the same packages on every rebuild; no package is installed outside it. |
| Locale `en_US.UTF-8`, `LANG` set | A cause of the failures in the earlier `hub-worker:latest` image (#6606). |
| git `2.56.1`, built from the upstream source archive (`mirrors.edge.kernel.org`) and checked against its sha256, installed under `/usr` (`/usr/bin/git`) | The version a current `ubuntu-24.04-arm` runner has (check (a) below). Debian's packaged git 2.39.5 is one cause of the failures in `hub-worker:latest` (#6606). The build tools are purged in the same layer. The build passes `NO_RUST=1`, `NO_TCLTK=1` and `NO_EXPAT=1` (git 2.56 builds Rust code by default and the image has no cargo), and `make strip` before `install` (the git layer fell from 150 MB to 38 MB). The prefix is `/usr`, not `/usr/local`: a test that gives its child an environment with no `PATH` (`tests/bin-lib/engine/claim.test.js`, through the engine's `workspace.js`) finds a program only in libc's default path (`/bin:/usr/bin`), so git has to be under `/usr` (where Ubuntu keeps its git was not measured: the runner probe recorded only the version); at `/usr/local/bin` those tests failed with `ENOENT`, and so did the tests that ask git which worktrees are live. |
| GitHub CLI `gh` `2.106.0`, from its release archive for the image's own architecture (`dpkg --print-architecture`), checked against a per-architecture sha256 | Every workflow that runs the tests gives them `GH_TOKEN`, and the tests call the real `gh` (`plugin/bin/lib/reconcile/preflight.js` reads a missing `gh` as `gh-absent`, a different path from the one CI takes). The version is the one the ARM runner has. |
| GitHub CLI `gh` installed at `/usr/bin/gh` | Same reason as git's prefix: a child started with no `PATH` finds only `/bin:/usr/bin`. |
| jq `1.7.1`, the upstream release binary for the image's own architecture, checked against a per-architecture sha256, at `/usr/bin/jq` (not the Debian package) | Debian bookworm's jq is 1.6, which lacks `--raw-output0`; `tests/issue-branch-tracking.test.js` runs the generated workflow step that uses it (three tests failed on 1.6); `--raw-output0` arrived in jq 1.7. 1.7.1 is the version Ubuntu 24.04 packages; it was not measured on the runner. The version and both checksums are pinned in the fixed-format block below. |
| `git config --system --add safe.directory '*'` | A Linux runner reports the read-only mounted checkout as owned by another user (`ownership-runner: dubious` below), so git refuses it. On the Mac git did not refuse the same mount (`ownership-mac: ok`), which fits Docker Desktop mapping file ownership to the container's user; that mapping itself was not measured (see check (b)). The checkout's path differs per machine, so no fixed path can be named. The case is covered by check (b) (run as uid 12345), not by CI: the image's `tester` user has uid 1001 (the `node` base image already uses 1000; the live check printed `1001`) and the runner's checkout is owned by `runner`, also uid 1001 (check (b)), so in CI git does not meet foreign ownership. |
| Default `GIT_AUTHOR_*` and `GIT_COMMITTER_*` (`ci`, `ci@invalid.example`) | Several suites build git fixtures that commit, and a container has no git identity. These are defaults for local runs; the by-name values `run` passes override them. |
| User `tester` (not root) | As root, the permission-denial tests skip (about 80 in #6606). |

Not in the image: an init process. `docker run --init` supplies one (an init process reaps killed grandchildren, another cause in #6606), and `run` always passes it.

The image is about 556 MB (555,882,020 bytes by `docker image inspect --format '{{.Size}}'`, measured on arm64 on the final image).

### The content hash

`contentHash(dir)` in `tools/test-container/image.js` names an image by what is in `tools/test-container/`: a sha256 over every file's relative path, its owner-executable bit, its byte length and its bytes (a symlink contributes its target string, never the target's content). Renaming, adding or removing a file, retargeting a symlink, `chmod +x` and one changed byte each change it. The unit of identity is the directory on disk, never a commit.

Every file in the directory counts, including a stray untracked one such as `.DS_Store` that an editor or Finder leaves: it changes the hash by design, so such a file makes `run` build an image the cache does not hold. Delete it.

## The entry process

`tools/test-container/entry.js` is the one process a run starts inside the container. It:

- creates a private directory `ct-run-{pid}-*` under `/tmp` and gives the runner `TMPDIR` pointing at it; first it removes such directories left by dead processes; its own is removed when the run ends (a removal that fails prints `ct-test-entry: could not remove {path}: {code}`, never decides the exit code and never replaces the trailing line);
- starts `node tools/run-tests.js {operands}` in the working directory, with `CT_TEST_IN_CONTAINER=1` set, in its own process group and with standard input closed for the runner;
- stops that whole group with `SIGKILL` when its standard input closes (it exits 137), and on `SIGINT` (exit 130) or `SIGTERM` (exit 143);
- exits 127 with `ct-test-entry: cannot start the runner: {reason}` when the runner cannot start;
- exits 1 with `ct-test-entry: cannot create a temp directory under {root}: {reason}` when it cannot create its private directory, and starts no runner.

When the runner ends by itself it stops any process still in the group, cleans up, and prints the trailing line as the last thing on standard error:

```
ct-test-entry: {"cpu_s":8.4,"exit":1}
```

`exit` is the runner's exit code, or 128 plus the signal number when a signal outside the entry's own stop ended it. `run` removes this line from the output it passes through; a routing caller reads it as proof the run ended by itself. A 137, 130 or 143 without the line means the run was stopped or cut off, not that it ran to the end; when standard input closes in the same turn of the event loop in which the runner exits, the entry reports 137 rather than the runner's code.

`cpu_s` is the CPU seconds of this run's own process tree: the clock ticks the entry's waited-for children used (`cutime` plus `cstime` from `/proc/self/stat`, at 100 ticks per second), taken before and after the run. It is never the container's cgroup file, because in a long-lived container several runs share one cgroup and that file counts them all. `null` means `/proc/self/stat` could not be read (a visible gap, not a made-up 0). Orphans the init process reaped are not counted.

## How CI uses the image

`.github/workflows/test.yml` (pull requests only) has three kinds of job:

- `build-image` (`ubuntu-24.04-arm`) computes the content hash and looks `test-image-{hash}` up in the Actions cache. On a miss it builds the image, saves it with `docker save` and stores the tarball in the cache under that key.
- `shard` (four jobs, `ubuntu-24.04-arm`, `needs: build-image`) restores that cache entry, runs `docker load` on a hit (which gives the image the tag `ct-tests-ci:{hash}`, so `run` builds nothing), and runs `node tools/test-container.js run -- --shard {i}/4`, teeing standard output into `shard-{i}.tap`, uploaded as the artifact `shard-tap-{i}`. A shard that misses the cache builds the image itself.
- `test` (the job name `verify.js`'s `ci` source reads) prints the shard logs as one log with one summed summary through `tools/merge-shard-logs.js`.

The shard step runs under `shell: bash` so that the suite's exit code survives the `tee`. The runner's own Node (not the image's) runs `tools/test-container.js`; the image's Node 20 runs the tests.

### Where the cache entry comes from

The build and cache steps live once, in the composite action `.github/actions/test-image/action.yml`, and two workflows use it:

- `test.yml`'s `build-image` job, on a pull request.
- `.github/workflows/test-image.yml`, on every push to main (and `workflow_dispatch`).

Two places save the entry because of how GitHub Actions scopes caches: an entry saved by a pull request's run is readable only by that pull request, while an entry saved on main is readable by every pull request based on main. Without `test-image.yml`, every new pull request would build the image before its shards could start. With it, a pull request that does not change `tools/test-container/` has the same hash as main, finds main's entry in `build-image`, and builds nothing. A pull request that does change `tools/test-container/` has a new hash, misses, and builds and saves its own image in its own `build-image` job.

`test-image.yml` has no path filter on purpose (on a hit it looks the entry up and ends, and after a cache eviction the next push to main saves the image again) and never cancels a build in progress, because a cancelled build saves nothing. It triggers only on main, so before the change that adds it was merged it was run on a throwaway branch instead (see "`test-image.yml` on a runner, before the merge" under Live checks): a miss, a build and a save, then a hit on the next push. What that could not show is a pull request reading the entry saved on main; until main holds one, a pull request's `build-image` builds and saves under its own ref. The check after the merge: the first run on main shows a cache miss and a save, and the next new pull request's `build-image` shows a hit and no build.

Unchanged by this work: `test-impact-map.yml` still runs the whole suite on x86 Ubuntu on every push to main, and `windows-regression.yml` and `macos-release-check.yml` are as they were.

## The routed container on a Mac

`run` starts a throwaway container for every call. On a Mac, #6646 adds a second way to use the same image: one long-lived container, `ct-tests`, that stays up between runs, so a run pays no container start and no image build. Four commands manage it. **No run is routed into the container yet**: the part that sends `tools/run-tests.js` runs there is #6648, so for now `on` proves the container and records that routing is on, and nothing reads that record. The `baseline` and `report` lines of the design's `on` and `status` output belong to the report part (#6647) and are not printed.

```
node tools/test-container.js on
node tools/test-container.js off
node tools/test-container.js setup
node tools/test-container.js status
```

Each takes no operands (`on 3` is a usage error, exit 2). Messages: a refusal is `test-container.js: {text}` on standard error; the result lines below go to standard output. Every line quoted here is printed as quoted.

### `on`

Run by a person at a terminal: `on` changes how every session's runs behave on this Mac. It checks, in this order, and the first check that fails prints its line on standard error, builds nothing and exits 1 (every line starts with `test-container.js: `):

1. Standard input and standard output are both terminals; otherwise ``test-container.js: `on` and `off` change every session's runs on this Mac, so only a person at a terminal runs them — nothing changed``.
2. The platform is macOS; otherwise `test-container.js: the container saves CPU only on macOS — nothing changed`.
3. `state.json` is readable; otherwise `test-container.js: state.json has a format this checkout does not know — nothing changed` (the file is not valid JSON, is not an object, or has another `v`) or `test-container.js: state.json could not be read ({error code}) — nothing changed` (it exists but cannot be read, for example `EACCES`). Nothing is written.
4. Routing is not already on. If it is, `on` prints `this Mac already runs its test suite in the Linux test container (since {date})` on standard output and exits 0.
5. Docker answers; otherwise `test-container.js: Docker is not running — nothing changed`.
6. The calling checkout can be resolved and is inside the main checkout; otherwise `test-container.js: cannot resolve this git checkout ({reason}) — nothing changed` or `test-container.js: this checkout is outside the repository's main checkout — nothing changed`.
7. An `origin/main` ref exists; otherwise `test-container.js: no origin/main to build the test image from — nothing changed`.
8. The checkout's `tools/test-container/` holds what `origin/main` holds (compared by hash); otherwise `test-container.js: this checkout's tools/test-container/ is not what origin/main holds — nothing changed`.

Then `on`:

1. Runs the set-up step (below) with the 24-hour retry rule off, so a failed build is tried again. Its ends that stop `on` all exit 1 with a line on standard error: the lock is held, `test-container.js: the set-up lock is held by process {pid} — nothing changed`, or, when that process is alive but is not a test-container process (a crashed step's pid, reused; read as `off` reads an owner, from its command line), `test-container.js: the set-up lock names process {pid}, which is not a test-container process — remove {path to setup.lock} and run on again`; no `origin/main` ref, the line of check 7; this checkout's `tools/test-container/` not what `origin/main` holds, the line of check 8; a failed build, the last 10 lines of the build output followed by `test-container.js: main's test image did not build — nothing changed`; a container that did not start, `test-container.js: the test container did not start ({reason}) — nothing changed`; Docker not answering, the Docker line of check 5; `state.json` turned unreadable, the line of check 3; any other result the step ends with (a guard, so an unknown result never reaches the proof), `test-container.js: the set-up step ended with {result} — nothing changed`. A Ctrl-C during the step ends `on` with no line (exit 130, see Exit codes).
2. Prints what it made:
   - `image      built from tools/test-container/ as on origin/main ({hash7}), {duration}`, or `image      {hash7}, tools/test-container/ as on origin/main, already built`
   - `container  ct-tests started, {main checkout} mounted read-only`, or `container  ct-tests already running, {main checkout} mounted read-only`
   - `docker     {n} CPUs and {m} GB for the VM`, the Docker VM's size as Docker reports it (if Docker stops answering here, the Docker line of check 5 and exit 1).
3. Runs the whole suite once inside the container (`docker exec` of the entry process with `--full`, the same way `run` does, through the same suite slot a full host run takes), with the output passing through. This is the proof. While `on` waits for the suite slot, Ctrl-C ends it at once, as it does for `run`; the container and image it made stay, and the next `on` reuses them.
4. Takes the set-up lock and asks Docker again before it changes anything (a lock held by another process: the lock line above, exit 1; a Ctrl-C during that wait ends `on` with no line, exit 130). If the proof passed and the container is still the one `on` started, it prints `proof      the whole suite passed in the container, read through the mount, {duration}`, writes routing on with today's date and the VM's size into `state.json`, and prints `this Mac now runs its test suite in the Linux test container`. Exit 0.

The proof passes only when the Docker client exits 0 and the suite's own `# fail 0` summary was read. The client exits 0 when it is stopped by a signal (the Live checks section records it), so an exit 0 with no summary is a failed proof. A proof that fails prints `test-container.js: {n} tests failed in the container on this Mac — nothing changed`, or `test-container.js: the proof run ended with exit {code} although its summary shows no failed test — nothing changed` (a non-zero exit with `# fail 0`), or `test-container.js: the proof run ended without a summary (exit {code}) — nothing changed` when the runner left no `# fail` line, for example Docker killed it for memory, or the client was stopped by a signal and exited 0. It removes the container and image this `on` made (not ones that were already there) and exits 1 with routing unchanged. After a failed proof `state.json` forgets the mount only when the container's removal succeeded, and the image only when the image's removal succeeded, so it never says something is gone that is still there. If the container was replaced or removed while the proof ran, `on` prints `test-container.js: the test container changed during the proof — nothing changed` and removes nothing. If Docker does not answer when `on` returns to it after the proof, it prints `test-container.js: Docker is not running — nothing changed` and removes nothing. If `state.json` became unreadable during the proof (either line of check 3), it prints that line and leaves the file alone. All of these exit 1; a Ctrl-C during the proof ends `on` with no line (exit 130) and changes nothing.

### `off`

Also terminal-only: without a terminal on standard input and output it prints the first line of `on`'s checks and exits 1. A `state.json` it cannot read prints `test-container.js: state.json has a format this checkout does not know — nothing changed` or, when the file exists but cannot be read, `test-container.js: state.json could not be read ({error code}) — nothing changed`, and exits 1 (the same two lines are printed if it turns unreadable before the lock is taken). `off` does not check the platform. Under the set-up lock, `off`:

1. Writes routing off first, before it waits for anything, so no new run enters a container that is about to be removed. A Ctrl-C after that leaves routing off and the container in place for the next `off`.
2. If Docker does not answer, stops there: `this Mac runs every test on macOS again; Docker is not running, so the container and its image were not removed — run off again when it is`, exit 0.
3. Waits for the runs inside the container (the same wait the set-up step uses, up to 10 minutes), printing `waiting for {n} run{s} inside the container ({worktrees}) …` and then ` done` or ` still inside after 10 minutes`. After 10 minutes it removes the container anyway.
4. Removes the container and every `ct-tests:` image, writes the mount, VM and image out of `state.json`, and prints `this Mac runs every test on macOS again; the container and its image are removed`.

A container or image that cannot be removed is reported on standard error (`test-container.js: could not remove {what} ({reason}) — routing is off; run off again to remove it`) and `off` still exits 0 with routing off; `status` shows what is left, and a second `off` removes it. If another process holds the lock, `off` stops a set-up step under way: it sends SIGTERM to the lock owner, but only when that process is node running `test-container.js` (its command line has a `node` word, and the first `.js` word after it is `test-container.js`; a command that only mentions the file, such as an editor or a grep, does not count). An owner that is not a test-container process is never signalled: `off` prints `test-container.js: the set-up lock names process {pid}, which is not a test-container process — remove {path to setup.lock} and run off again` and exits 1. An owner whose command cannot be read is not signalled either: `test-container.js: the set-up lock is held by process {pid}, whose command could not be read — nothing changed; run off again` (exit 1). A signal that fails for a reason other than the owner having ended prints `test-container.js: could not signal the set-up step (process {pid}): {reason} — nothing changed` (exit 1), and an owner that stays after the wait (60 seconds) gets `test-container.js: the set-up step (process {pid}) did not stop — nothing changed` (exit 1). A Ctrl-C while `off` waits for the lock or for the runs ends it with no line (exit 130).

### `setup`

The set-up step on its own, run by hand today; it does its work only while routing is on. It prints a line only for a failed build (`test-container.js: main's test image did not build — see {path to setup.log}`) or a container that did not start (`test-container.js: the test container did not start ({reason})`), both to standard error and both exit 0, since the step ran and recorded what happened. A `state.json` that exists but cannot be read prints `test-container.js: state.json could not be read ({error code}) — nothing changed` and exits 1; nothing is written.

### `status`

Reads `state.json`, the set-up lock and Docker, and prints four lines, each label padded to 11 columns (two when `state.json` is unreadable; after a failed build the `set-up` line is followed by up to 10 lines of build output and a `full output:` line). It takes no lock, writes nothing (not even the state folder), needs no terminal, runs on any platform, and exits 0 whatever it finds.

| Line | Says |
|---|---|
| `routing    on since {date}` or `routing    off` | The state; a missing file reads as off. |
| `routing    unknown: state.json has a format this checkout does not know — update this checkout` | The file is not valid JSON, is not an object, or has another `v`. Only this line and the `docker` line are printed. |
| `image      none` | No image recorded. |
| `image      {hash7}, tools/test-container/ as on origin/main — {container}` | The image is the one `origin/main` (as last fetched) holds. |
| `image      {hash7}, older than origin/main's tools/test-container/ ({hash7 of origin}) — {container}` | `origin/main` has moved on. |
| `image      {hash7} — {container}` | No `origin/main` ref, or the checkout cannot be resolved, so nothing to compare with. |
| `docker     {n} CPUs and {m} GB for the VM, as when routing was switched on` | The VM matches what `on` recorded. |
| `docker     {live} for the VM now; {recorded} when routing was switched on` | The VM was resized. |
| `docker     {live} for the VM` | Nothing recorded. |
| `docker     Docker is not running — start Docker Desktop` | Docker does not answer. |
| `docker     running; its CPUs and memory could not be read` | Docker answers but its CPU and memory output does not parse. |
| `routing    unknown: state.json could not be read ({error code})` | `state.json` exists but cannot be read (for example `EACCES`). Only this line and the `docker` line are printed. |
| `set-up     never run` | No result recorded and no step running. A `setup.lock` that cannot be read counts as no live owner. |
| `set-up     last run {YYYY-MM-DD HH:MM}, built and started` or `, nothing to do` | The last written result, in local time. |
| `set-up     last run {YYYY-MM-DD HH:MM}, {result}` | A recorded result outside the three this checkout writes (for example one a newer checkout wrote), printed as it is. |
| `set-up     last run {…}, main's test image did not build — fix tools/test-container/ on main, or run on again` | The last result was a failed build. It is followed by at most the last 10 lines of `setup.log`, each indented 11 spaces, then `           full output: {path to setup.log}`. |
| `set-up     running now, waiting for {n} run{s} inside the container ({worktrees})` | A step holds the lock while the running container still serves an older image, main's new image exists, and runs are inside the old container. |
| `set-up     running now (process {pid})` | A step holds the lock otherwise (also when the owner's command line could not be read). This replaces the `last run` line. |
| `set-up     lock held by process {pid}, which is not a test-container process — remove {path to setup.lock}` | The lock's owner is alive but is not node running `test-container.js` (read as `off` reads an owner): a crashed step's pid, reused. Every background `setup` finds the lock held until the file is removed. |

`{container}` is `container running`, `container not running` (it exists, stopped), `no container`, or `container state unknown` (Docker does not answer).

### The state folder

`~/.claude-tweaks/test-container/`, or the folder named by `CT_TEST_CONTAINER_STATE_DIR` (every test sets it to a scratch directory; none touches the real one).

| File | Holds | Written by |
|---|---|---|
| `state.json` | `v` (1), `routing` (`on`, `since`), `mount` (the main checkout bound into the container), `image` (`hash`, `builtAt`), `docker` (`cpus`, `memBytes`, as when routing was switched on), `setup` (`at`, `result`, `error`, `hash`) | `on`, `off` and `setup`, only while they hold `setup.lock`, as a temporary file in the folder followed by a rename. `status` and every other reader take no lock and see the old file or the new one. |
| `setup.lock` | `{ "pid", "at" }` of the process that holds the set-up lock | Whoever takes the lock; removed when it is released. |
| `setup.log` | The last image build's output, both streams | The set-up step, truncated at each build. |

`setup.hash` is the content hash the last recorded result was about; it is what the 24-hour retry rule compares. A `state.json` that cannot be read is never overwritten: `on` and `off` refuse, `setup` does nothing (exit 0 for an unknown format, exit 1 for a file that exists but cannot be read), `status` says so.

### The set-up step

`tools/test-container/setup.js` decides whether main's test image and the `ct-tests` container need building or starting, does it, and records the result. Rules:

- **One lock.** Everything from reading `state.json` on happens under `setup.lock`. A second step finds the lock held and ends without doing anything (`setup`: exit 0; `on`: refusal, exit 1). A lock whose owner is dead is taken over.
- **Main's content only.** It builds from `origin/main` as last fetched (nothing fetches), and only when the calling checkout's `tools/test-container/` is identical to it. From a checkout that differs, `setup` does nothing and exits 0. With no `origin/main` ref it writes nothing and exits 1, whatever routing says.
- **Routing must be on**, except for `on`, which forces the step.
- **The old container serves while the image builds.** The image is built first, with the old container untouched. Only then does it wait for the runs inside the old container to end, for at most 10 minutes (it polls every 5 seconds; a `docker top` that fails while the container is still running counts as "not known yet", not as "no run inside", so the wait goes on), remove it and start `ct-tests` from the new image (`docker run -d --name ct-tests --init --restart unless-stopped`, the main checkout mounted read-only at its own path). Other `ct-tests:` images are removed afterwards; a removal that fails is left for the next step.
- **Three written results.** `built-and-started`, `build-failed` and `nothing-to-do` are the only results it records. Any other end (killed, a signal, an aborted wait, a lost lock, a container that did not start) writes nothing, and the next step reads the world again instead of trusting a last result. A Docker that is not answering, before the step or after a failed build, records nothing, so a Docker crash is never remembered as a failed build.
- **24-hour retry.** After a recorded `build-failed` for the same content hash, `setup` does not try again for 24 hours; `on` always tries.
- **How `off` stops it.** `off` sends SIGTERM to a lock owner that is a test-container process. The build client is killed, nothing is written, and the lock is released, so `off` can take it.

### Exit codes

Per command:

- `on`: 0 when routing is switched on, or was already on. 1 for every refusal and failure above (not a terminal, not macOS, an unreadable `state.json`, Docker down, a checkout that cannot be resolved or is outside main, no `origin/main`, a checkout that is not main's, a held lock, a failed build, a container that did not start, a failed proof, a changed container).
- `off`: 0 when it finishes, including with Docker not answering and with a container or image it could not remove (routing is off either way). 1 for no terminal, an unreadable `state.json`, a lock it could not take (a foreign owner, an unreadable owner, a failed signal, an owner that did not stop).
- `setup`: 0 when it ends having done its work or having had nothing to do (routing off, the 24-hour rule, the lock held, a checkout that is not main's, an unknown `state.json` format), and also after a failed build or a container that did not start, which it records and reports; also 0, silently, when Docker does not answer (nothing is written). 1 when there is no `origin/main` ref, when `state.json` exists but cannot be read (`test-container.js: state.json could not be read ({error code}) — nothing changed`), and when an unexpected error leaves the tool's entry point (`test-container.js: {message}`; the two known ones are the lock lost mid-step, `setup.lock no longer names this process`, and git missing). 2 in a directory that is not a checkout or is outside the main checkout.
- `status`: always 0.
- Any command: 2 for a usage error; 130 (SIGINT, Ctrl-C) or 143 (SIGTERM) when a signal ended `setup`, `on` or `off`, with no line printed.

### Two contracts for an editor of `tools/test-container/`

1. **Everything in the directory is hashed into the image's identity.** That includes `setup.js`, so an edit to it, a comment included, is a new image, and only a checkout whose `tools/test-container/` matches `origin/main` runs the set-up step. After such a change merges, no Mac routes until a worktree that matches the new `origin/main` has run the step.
2. **A run inside the container is recognised by `ENTRY_MARKER`.** `entry.js` exports `ENTRY_MARKER` (`tools/test-container/entry.js`), and `setup.js` finds runs by looking for it in the command line of each process `docker top` lists. A change to the entry process's path or command line breaks that. It is pinned by the test "a process started through the entry process is found by the marker" in `tests/test-container-setup-real-ps.test.js`, which needs the real `ps` and so is left out of the engine's Test step by `tests/sandbox-refused-suites.txt`; CI runs it.

## Limits and accepted risks

- **A run can end without a verdict at the swap.** A run that enters the old container after the set-up step's last look at it, and before the step removes it, is ended by the removal and reports no verdict.
- **A reused pid in `setup.lock` needs the file removed by hand.** If the process that held the lock died and its pid now belongs to an unrelated process, the lock looks live. `off` never signals a process that is not a test-container process; it prints the path of `setup.lock` and exits 1, and the file has to be removed by hand before `off` can run.
- **Process groups.** The entry's stop kills the runner's process group. A process a test starts in its own process group survives that kill, and in a long-lived container it would outlive the run. In `run`'s throwaway container this does not matter: the container ends with its init process. Such processes are also not counted in `cpu_s`.
- **No x86 Linux run before a merge.** Once the shards are on ARM, Linux on x86 has no run before a merge; `test-impact-map.yml` still runs the suite there on every push to main, so a difference shows after the merge, not before.
- **The amd64 `gh` and `jq` paths are unrun.** The Dockerfile pins `gh`'s amd64 archive and `jq`'s amd64 binary by checksum (the values in `gh-sha256-amd64` and `jq-sha256-amd64`), but no build here took that path: every image build so far ran on arm64 (the Mac and the ARM runner). The arm64 path ran, and its checksum matched.
- **Stray files change the hash** (above), so a `.DS_Store` in `tools/test-container/` means an unneeded image build.
- **Image size.** About 556 MB; it was not trimmed further.
- **The runner's Node differs from the image's.** The runner has Node 22 (`runner-node` below) and only runs `tools/test-container.js`; the tests run on the image's Node 20.
- **GitHub login on a Mac.** The container cannot read the host's `gh` login; tests that reach GitHub need `GH_TOKEN` in the caller's environment (above).
- **Shard time limit.** A shard that misses the cache builds git from source inside its 15-minute job limit.

## Recorded environment checks

Date: 2026-12-05. Four live environment checks for #6645. Probe workflow `probe-6645.yml` ran on `ubuntu-24.04-arm` from the scratch branch `probe/6645-arm-runner` (deleted afterwards; branch lookup returns 404). The first run (https://github.com/thn-inc/claude-tweaks/actions/runs/47562203059) failed at the worktree step: `git worktree add .claude/worktrees/probe` could not create branch `probe` because `probe/6645-arm-runner` exists (a ref-name clash). The probe was changed to `git worktree add --detach`, and the second run (https://github.com/thn-inc/claude-tweaks/actions/runs/47562388473) passed; its output is below. The `a` and `d` values were identical in both runs.

### (a) Runner architecture and tool versions

Commands (run on the runner): `uname -m`, `docker version --format '{{.Server.Arch}}'`, `node --version`, `git --version`, `gh --version`.

```
+ uname -m
aarch64
+ docker version --format '{{.Server.Arch}}'
arm64
+ node --version
v22.23.5
+ git --version
git version 2.56.1
+ gh --version
gh version 2.106.0 (2026-11-25)
https://github.com/cli/cli/releases/tag/v2.106.0
```

### (d) Checksums

gh: `curl -fsSL -o /tmp/gh_checksums.txt https://github.com/cli/cli/releases/download/v2.106.0/gh_2.106.0_checksums.txt`, then `grep -E 'gh_2.106.0_linux_(arm64|amd64)\.tar\.gz$'`:

```
a476449fa9625413c54a3734eded62e9e480e49f421ff08e7f3b3879c059a033  gh_2.106.0_linux_amd64.tar.gz
5e8a0c51e1a8345f36bd0b8bb88604b6a5388df16f3ab3e3b9b6d794fa223a67  gh_2.106.0_linux_arm64.tar.gz
```

git: `curl -fsSL -o /tmp/git.tar.xz https://mirrors.edge.kernel.org/pub/software/scm/git/git-2.56.1.tar.xz`, then `sha256sum /tmp/git.tar.xz`:

```
f0b0bf89264b9bd2e1c640363e7529643989da76281600473c50745cd34a607f  /tmp/git.tar.xz
```

### (b) git through a read-only mount, as a uid other than the owner, from a linked worktree

Runner: the checkout (owner `runner`, uid 1001) holds a linked worktree at `.claude/worktrees/probe` (`git worktree add --detach`). Command shape, for each of `status`, `log -1`, `rev-parse --show-toplevel`:

`docker run --rm --user 12345:12345 --entrypoint git --mount type=bind,src=$PWD,dst=$PWD,readonly -w $PWD/.claude/worktrees/probe alpine/git <git args>` (image digest `sha256:27279f417b0d0f6267fe22468fb12ecc2dd84783e6b44a6642d1c31f61e174b7`)

Plain, all three commands, exit 128:

```
fatal: detected dubious ownership in repository at '/home/runner/work/claude-tweaks/claude-tweaks/.claude/worktrees/probe'
To add an exception for this directory, call:

	git config --global --add safe.directory /home/runner/work/claude-tweaks/claude-tweaks/.claude/worktrees/probe
```

With `-c safe.directory='*'` before the git subcommand:

```
Not currently on any branch.
nothing to commit, working tree clean
commit ad1161c7b134b5613ce5c2e9c44b13b78fd1d022
Author: <author name> <author email>
Date:   Sat Dec 5 20:55:42 2026 +0100

    Probe: detach the worktree
/home/runner/work/claude-tweaks/claude-tweaks/.claude/worktrees/probe
```

Mac (Docker Desktop, arm64): the main checkout (`<main checkout>`) mounted read-only at its own path, working directory this linked worktree (`<worktree>`, under `<main checkout>/.claude/worktrees/`), same image and `--user 12345:12345`. The plain run answered for all three commands (exit 0), with no ownership refusal:

```
=== git status
On branch worktree-flow-record-6645
nothing to commit, working tree clean
=== git log -1
commit 3f73de942f530e2a7b4599f7ee988cc881302099
Author: <author name> <author email>
Date:   Sat Dec 5 20:49:06 2026 +0100

    Amend #6645's plan and spec after the plan review — five findings, refs #6645
=== git rev-parse --show-toplevel
<worktree>
```

The same three with `-c safe.directory='*'` gave identical output. No file-ownership listing (such as `ls -ln` of the mounted files from inside the container) was captured on the Mac: that the mount does not report foreign ownership there is inferred from git not refusing, not observed directly. The Mac does not refuse and the Linux runner does, which fits Docker Desktop mapping ownership to the container's user (an explanation, not something measured): the image's system config needs `safe.directory '*'` (the checkout path differs per machine, so a fixed path cannot be named).

### (c) stdin EOF after SIGKILL

Question: does a process inside a container see its standard input close when the `docker run -i` or `docker exec -i` client is killed with `SIGKILL`, or when the process that holds the client's standard-input pipe is killed with `SIGKILL`? Run on the Mac (Docker Desktop, arm64), image `node:20-bookworm-slim`, with the script below saved as a file and started with `node`. The client is spawned with `stdio: ['pipe', 'inherit', 'inherit']`, a pipe the parent holds open and never writes to. For `docker exec -i`, a `sleep 60` container is started first and the exec'd node process is checked instead of the container. Variants: SIGKILL the docker client (`client-kill`); SIGKILL the script that holds the pipe, the client left alone (`parent-kill`). Checked within 10 seconds.

```js
// Probe (c): container exit after SIGKILL of docker client or of the pipe holder.
const { spawn, spawnSync } = require('child_process');
const JS = "process.stdin.on('end',()=>{require('fs').writeFileSync('/tmp/eof','1');process.exit(0)});process.stdin.resume()";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const docker = (a) => spawnSync('docker', a, { encoding: 'utf8', windowsHide: true });
const running = (name) => docker(['ps', '-q', '--filter', 'name=^' + name + '$']).stdout.trim();

async function waitUp(name) {
  for (let i = 0; i < 50; i++) { if (running(name)) return true; await sleep(200); }
  return false;
}
async function waitGone(name, ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (!running(name)) return true; await sleep(250); }
  return !running(name);
}
// For exec the container stays (sleep); check the exec'd node process vanished instead.
async function execGone(name) {
  const end = Date.now() + 10000;
  while (Date.now() < end) {
    const r = docker(['exec', name, 'sh', '-c', "ls /proc | grep -E '^[0-9]+$' | while read p; do tr '\\0' ' ' < /proc/$p/cmdline 2>/dev/null; echo; done | grep -c 'process.stdin.o[n]'"]);
    if (r.stdout.trim() === '0') return true;
    await sleep(500);
  }
  return false;
}

async function clientKill(mode, n) {
  const name = 'ct-probe-6645-' + n;
  const args = mode === 'run'
    ? ['run', '--rm', '-i', '--init', '--name', name, 'node:20-bookworm-slim', 'node', '-e', JS]
    : ['exec', '-i', name, 'node', '-e', JS];
  if (mode === 'exec') docker(['run', '-d', '--rm', '--init', '--name', name, 'node:20-bookworm-slim', 'sleep', '60']);
  const child = spawn('docker', args, { stdio: ['pipe', 'inherit', 'inherit'], windowsHide: true });
  if (mode === 'run') { if (!(await waitUp(name))) return 'container never started'; } else { await sleep(1500); }
  child.kill('SIGKILL');
  const gone = mode === 'run' ? await waitGone(name, 10000) : await execGone(name);
  docker(['rm', '-f', name]);
  return gone;
}

async function parentKill(mode, n) {
  const name = 'ct-probe-6645-' + n;
  if (mode === 'exec') docker(['run', '-d', '--rm', '--init', '--name', name, 'node:20-bookworm-slim', 'sleep', '60']);
  // holder: spawns the client with a held-open pipe, prints the client's pid, then is SIGKILLed.
  const holder = `
    const { spawn } = require('child_process');
    const args = ${JSON.stringify(mode === 'run'
      ? ['run', '--rm', '-i', '--init', '--name', name, 'node:20-bookworm-slim', 'node', '-e', JS]
      : ['exec', '-i', name, 'node', '-e', JS])};
    const c = spawn('docker', args, { stdio: ['pipe', 'inherit', 'inherit'], windowsHide: true });
    console.log('CLIENT_PID=' + c.pid);
    setInterval(() => {}, 1000);`;
  const h = spawn(process.execPath, ['-e', holder], { stdio: ['ignore', 'pipe', 'inherit'], windowsHide: true });
  let out = '';
  h.stdout.on('data', (d) => (out += d));
  if (mode === 'run') { if (!(await waitUp(name))) return 'container never started'; } else await sleep(1500);
  const clientPid = Number(/CLIENT_PID=(\d+)/.exec(out)[1]);
  h.kill('SIGKILL');
  await sleep(500);
  let clientAlive = false;
  try { process.kill(clientPid, 0); clientAlive = true; } catch (_) {}
  const gone = mode === 'run' ? await waitGone(name, 10000) : await execGone(name);
  if (clientAlive) { try { process.kill(clientPid, 'SIGKILL'); } catch (_) {} }
  docker(['rm', '-f', name]);
  return { gone, clientAliveAfterHolderKill: clientAlive };
}

(async () => {
  console.log('run  client-kill   gone<=10s:', await clientKill('run', 1));
  console.log('run  parent-kill   :', JSON.stringify(await parentKill('run', 2)));
  console.log('exec client-kill   gone<=10s:', await clientKill('exec', 3));
  console.log('exec parent-kill   :', JSON.stringify(await parentKill('exec', 4)));
  console.log('left over:', JSON.stringify(docker(['ps', '-a', '-q', '--filter', 'name=ct-probe-6645']).stdout.trim()));
})();
```

Output:

```
run  client-kill   gone<=10s: true
run  parent-kill   : {"gone":true,"clientAliveAfterHolderKill":false}
exec client-kill   gone<=10s: true
exec parent-kill   : {"gone":true,"clientAliveAfterHolderKill":false}
left over: ""
```

In both `parent-kill` variants, 500 ms after the holder was killed with `SIGKILL`, the Docker client's process no longer existed (`process.kill(clientPid, 0)` threw), and within 10 seconds the container (or, for `exec`, the exec'd node process) was gone. The check did not observe the order in which the client exited and the end of input reached the container, so it does not show which of the two happened first. In every variant the container (or exec'd process) was gone.

### Fixed-format results

runner-arch: aarch64 / arm64
runner-node: 22.23.5
git-version: 2.56.1
git-sha256: f0b0bf89264b9bd2e1c640363e7529643989da76281600473c50745cd34a607f
gh-version: 2.106.0
gh-sha256-arm64: 5e8a0c51e1a8345f36bd0b8bb88604b6a5388df16f3ab3e3b9b6d794fa223a67
gh-sha256-amd64: a476449fa9625413c54a3734eded62e9e480e49f421ff08e7f3b3879c059a033
jq-version: 1.7.1
jq-sha256-arm64: 4dd2d8a0661df0b22f1bb9a1f9830f06b6f3b8f7d91211a1ef5d7c4f06a8b4a5
jq-sha256-amd64: 5942c9b0934e510ee61eb3e30273f1b3fe2590df93933a93d7c58b81d19c8ff5
ownership-mac: ok
ownership-runner: dubious
stdin-eof: client-kill ok, parent-kill ok

## Live checks

Date: 2026-12-05, Docker Desktop on the arm64 Mac. Pins looked up live: base index digest from `docker buildx imagetools inspect node:20-bookworm-slim` (top-level `Digest:` `sha256:2cf067cfed83d5ea958367df9f966191a942351a2df77d6f0193e162b5febfc0`); snapshot timestamp `20261201T000000Z`, checked with `curl -sIL https://snapshot.debian.org/archive/debian/20261201T000000Z/dists/bookworm/Release` (302, then 200).

Build: `docker build -t ct-tests-probe tools/test-container`. Attempt 1 failed in the git build: git 2.56 compiles Rust by default (`cargo: not found`), so the build passes `NO_RUST=1` (also `NO_TCLTK=1 NO_EXPAT=1`). Attempt 2 passed; attempt 3 added `make strip` before `install` (the git layer fell from 150MB to 38MB) and passed, the git layer taking 106 s. That build predates the final image (git and gh moved to `/usr/bin`, jq 1.7.1 added); the probe below was re-run on the final image, built at commit `1cb732abed` as `docker build -t ct-fixwave-probe:1 tools/test-container`. Its size is 555,882,020 bytes (`docker image inspect ct-fixwave-probe:1 --format '{{.Size}}'`; `docker image ls` showed 556MB).

Inside the final image, `docker run --rm ct-fixwave-probe:1 sh -c 'ps >/dev/null && git --version && gh --version && locale -a | grep -i en_US.utf8 && id -u && command -v jq gawk zsh'` (the container shell's `command -v` answers only for its first name, so git, gh, jq, gawk, zsh and ps were checked one at a time as well):

```
git version 2.56.1
gh version 2.106.0 (2026-11-25)
https://github.com/cli/cli/releases/tag/v2.106.0
en_US.utf8
1001
/usr/bin/jq
```

One at a time: `jq --version` printed `jq-1.7.1`; `command -v` printed `/usr/bin/git`, `/usr/bin/gh`, `/usr/bin/jq`, `/usr/bin/gawk`, `/usr/bin/zsh`, `/usr/bin/ps`; `id -u` printed `1001`. `LANG=en_US.UTF-8`, `git config --system --get-all safe.directory` printed `*`, and node is `v20.20.2`.

Linked worktree as uid 12345, main checkout `<main checkout>` mounted read-only at its own path, working directory `<worktree>`: `docker run --rm --user 12345:12345 --mount type=bind,src=<main checkout>,dst=<main checkout>,readonly -w <worktree> ct-fixwave-probe:1 git <args>`. All three exit 0:

```
git status      -> On branch worktree-flow-record-6645 / nothing to commit, working tree clean (no ownership refusal)
git log -1      -> 1cb732abed Say what CI does and does not prove about file ownership and correct four doc statements — final review fixes, refs #6645
git rev-parse --show-toplevel -> <worktree>
```

The dubious-ownership case is covered by check (b), not by CI: the image's `tester` user is uid 1001 and the runner's checkout is owned by `runner`, also uid 1001, so in CI the uids match and git never meets foreign ownership (the probe saw `dubious` only because it ran as uid 12345). Cleanup: `docker rmi ct-tests-probe` (untagged and deleted).

Cleanup of the final-image probe: `docker rmi ct-fixwave-probe:1` (untagged and deleted).

### Whole suite inside the container, on the Mac

Made at commit `1cb732abed`, from a linked worktree on macOS with Docker Desktop (arm64), once: `GH_TOKEN="$(gh auth token)" node tools/test-container.js run -- --full` (the token was passed by name and never written down). It exited 0, and printed:

```
image      built from this worktree's tools/test-container/ (ac2698f4963664b2c792a2371fc2cb1eb73164cf89cf5220a98945cd623fb1d9), 4.8s
# tests 41926
# pass 41900
# fail 0
# cancelled 0
# skipped 26
# duration_ms 761032.359307
image      ac2698f4963664b2c792a2371fc2cb1eb73164cf89cf5220a98945cd623fb1d9 removed
```

That is 41,926 tests, 41,900 passed, 0 failed, 26 skipped, in about 761 s. The image hash is the one after the build's comment-only Dockerfile edits. The review later added one more Dockerfile comment (the reason for the `Check-Valid-Until` option), which changes the hash to `7bb9811d…` and nothing the image holds.

### `run` on the Mac

From a linked worktree, Docker Desktop on arm64, Docker client forwarding standard input as described above:

- `node tools/test-container.js run tests/statusline.test.js` exited 0 (211 pass, 0 fail inside the container) and printed the two `image` lines on standard error (`image      built from this worktree's tools/test-container/ ({hash}), 5.6s`, then `image      {hash} removed`). Straight afterwards `docker images ct-tests-run` listed nothing and `docker ps -a` showed no container of the run.
- A fixture test that writes a file beside itself failed under `run` (exit 1) with `EROFS: read-only file system, open '<worktree>/tests/zz-probe-6645-x'`, and passed in a direct host run (`node --test`). The fixture was deleted afterwards.
- `SIGKILL` of the `run` process during a run (the Docker client was never signalled): the container was gone 751 ms later, and no `run-tests.js` process was left on the host. The image tagged `ct-tests-run:{hash}-{pid}` stayed until the next `run`, which removed it in its stale-image step. (Host `ps` cannot see container processes on Docker Desktop, so the container's disappearance is the evidence, not the host process list.)

### CI inside the image, on this change

Pull request #6687, workflow `test.yml`, all on `ubuntu-24.04-arm`:

- Run 47582146618 (first green run, a cold cache for a changed image): `build-image` built and saved the image in 91 s; the four shards and `test` passed.
- Run 47583745049 (a push that changed nothing under `tools/test-container/`): `build-image` printed `Cache hit for: test-image-66fb8e4a…` and built nothing (3 s). Every shard printed `Cache restored from key: test-image-66fb8e4a…`, `Loaded image: ct-tests-ci:66fb8e4a…` and `image      66fb8e4a… loaded, not built`. In one shard the restore took 2 s, `docker load` 10 s and the tests 89 s. The `test` job's merged log ended with one summary, `# tests 41924`, `# pass 41897`, `# fail 0`, `# skipped 27`, equal to the sum of the four shard summaries (11310 + 10942 + 9452 + 10220 tests).
- Run 47586097822 (the image at `ac2698f4…`, after the build's comment-only Dockerfile edits): `build-image` printed `Cache not found` for `test-image-ac2698f4…`, built, and printed `Cache saved`; every shard printed `loaded, not built`; `test` ended `# tests 41926`, `# pass 41899`, `# fail 0`, `# skipped 27`.

The saved image is about 116 MB in the cache (the repository limit is 10 GB), and restoring and loading it (about 12 s) is faster than building it (91 s).

### `test-image.yml` on a runner, before the merge

`test-image.yml` triggers only on a push to main, and GitHub dispatches only workflows that already exist on the default branch, so it was run from a throwaway branch (`ci-probe/6645-clean`, since deleted) whose tip differed from this change only by `ci-probe/**` added to the workflow's `push.branches`. The probe commits were made on a temporary index, so the feature branch never carried the widened trigger.

- Run 47587129738 (first push): success in 2 min 16 s. `Cache not found for input keys: test-image-ac2698f4…`, although the pull request's own ref held an entry under the same key at that moment, which is the ref scoping described above; then the build, and `Cache saved with key: test-image-ac2698f4…`.
- Run 47587373194 (a second, empty commit pushed to the same branch): success in 6 s. `Cache hit for: test-image-ac2698f4…`; no build and no save.

Not shown by the probe: a pull request reading the entry that a run on main saved. The probe branch's cache entry was deleted with the branch.

### The routed container, on the Mac

Made at commit `5e820baf46` on 2026-12-06 (Docker 29.9.3, Docker Desktop on arm64), in a scratch clone of the branch with `refs/remotes/origin/main` set to its `HEAD`, and with `CT_TEST_CONTAINER_STATE_DIR` naming a scratch folder whose `state.json` said routing on. The real state folder was never touched. `on`, `off` and a restart of Docker Desktop need a person at a terminal and were not run here.

- `node tools/test-container.js setup` exited 0 in 10.9 s (the image's layers were in the build cache) and recorded `built-and-started`. `status` then printed:

  ```
  routing    on since 2026-12-06
  image      0f2a1a8, tools/test-container/ as on origin/main — container running
  docker     8 CPUs and 25 GB for the VM
  set-up     last run 2026-12-06 10:09, built and started
  ```

- `docker inspect ct-tests` showed one bind mount of the clone at its own path with `"RW":false`, and `init=true restart=unless-stopped nanoCpus=0 memory=0 running=true`.
- A replace with a run inside. A test that sleeps 45 s was started with `docker exec -i -w <clone> ct-tests node <clone>/tools/test-container/entry.js tests/zz-live-sleep.test.js`. A comment line was then appended to the clone's `tools/test-container/Dockerfile` and committed, `origin/main` was moved to that commit, and `setup` was run. While it waited, `status` printed `image      0f2a1a8, older than origin/main's tools/test-container/ (0a1461c) — container running` and `set-up     running now, waiting for 1 run inside the container (ct-live-clone)`. The run inside ended 46.1 s after its start with `# pass 1`, `# fail 0`, exit 0 and `ct-test-entry: {"cpu_s":0.4,"exit":0}`. The container was replaced 52.1 s after that start (a new container id, on `ct-tests:0a1461c…`), `setup` exited 0, and `docker images ct-tests` listed only the new tag.
- `SIGTERM` to `setup` during a build. With `RUN sleep 90` appended to the clone's Dockerfile, `setup` was signalled 15 s in, when `setup.log` ended at `#13 [10/10] RUN sleep 90`. It exited 143, `setup.lock` was gone, `state.json` was byte-identical, and no new `ct-tests` tag appeared in 12 listings over the next 120 s: the daemon's build stopped with its client.
- `SIGTERM` to the `docker exec -i` client of a run inside. At the first `docker top ct-tests` after the signal, the entry process and the test were gone. The client itself exited 0.
- Cleanup: `docker rm -f ct-tests`, then `docker rmi` of the remaining tag. `docker ps -a --filter name=ct-tests` and `docker images ct-tests` then listed nothing.

CI on this change (pull request #6721, run 47638851751, the first push that carried the new `setup.js` and so a new image hash): `build-image` printed `Cache not found for input keys: test-image-f068c7d8…`, built, and printed `Cache saved` (1 min 50 s for the job); each of the four shards printed `image      f068c7d8… loaded, not built`; `test` ended `# tests 42237`, `# pass 42210`, `# fail 0`, `# skipped 27`.
