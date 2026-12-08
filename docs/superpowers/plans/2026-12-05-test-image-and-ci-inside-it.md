# The test image and CI inside it — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a pinned Linux test image, `node tools/test-container.js run`, and move CI's shard jobs into that image on ARM runners (#6645).

**Architecture:** `tools/test-container/` is the image's whole content (Dockerfile, `entry.js`, `image.js`), compared by content hash. `tools/test-container.js` holds the commands (only `run` here) over an injectable Docker runner. `run` builds a per-process-tagged image, starts a throwaway `docker run --rm -i --init` container with the main checkout mounted read-only at its own path, and passes output through. CI builds the image once, caches `docker save` under `contentHash`, and each shard runs `run -- --shard i/4`.

**Tech Stack:** Node 20 (`node --test`, no npm deps), Docker, GitHub Actions (`ubuntu-24.04-arm`, `actions/cache`).

**Spec:** `.claude-tweaks/pipelines/2026-12-05T192059-spec-6645/work/6645-spec.md` (record #6645; design `docs/superpowers/specs/2026-12-04-issue-6606/storyboard.md`, scenes 8, 9, 10 step 2).

## Global Constraints

- The image: official Node 20 on Debian slim pinned by `@sha256:` digest; `procps`, `jq`, `gawk`, `zsh`, locale `en_US.UTF-8` installed from a package snapshot pinned by date; git at the exact version Task 0 (d) records, built from the upstream source archive with its checksum (Debian's 2.39.5 is a cause of the 114 failures); a non-root user for the tests.
- No runtime or dev dependencies: the image installs none and holds no `node_modules` (`package.json` has neither).
- Docker is the only runtime. No change to what `test-impact-map.yml`, `windows-regression.yml` or `macos-release-check.yml` run, to `test-impact-map.yml`'s x86 run, to `npm test`, or to `tools/run-tests.js`. The one edit outside `test.yml` is two comment lines in `test-impact-map.yml` that this change would leave false (Task 5); no step, trigger or job of that file changes.
- Image tag for `run`: `ct-tests-run:{contentHash}-{pid}`. Environment marker `CT_TEST_IN_CONTAINER=1` for the runner. Entry's last stderr line, verbatim shape: `ct-test-entry: {"cpu_s":8.4,"exit":1}`.
- `run` prints exactly `image      built from this worktree's tools/test-container/ ({hash}), {time}` before and `image      {hash} removed` after, both on standard error (settled at plan review, spec `## Planning Decisions`): `test.yml` tees `run`'s standard output into the shard log, and `tools/merge-shard-logs.js` needs that log to end in the runner's TAP summary, so standard output carries the container's output and nothing else.
- The image also holds the GitHub CLI `gh`, at the version the ARM runner has, pinned by checksum (settled at plan review, spec `## Planning Decisions`): every workflow that runs the tests gives them `GH_TOKEN`, and the tests call the real `gh` with it (`plugin/bin/lib/reconcile/preflight.js` reads a missing `gh` as `gh-absent`, a different path from the one CI takes today). Outside the main checkout it prints `test-container.js: this checkout is outside the repository's main checkout — nothing run` and exits 2. Exit code otherwise: the run's; 2 for a usage error.
- Settled at planning (spec `## Planning Decisions`): when an image tagged `ct-tests-ci:{contentHash}` (the tag CI's build job gives it, `ciTag(hash)` in `image.js`) is already loaded, `run` uses it without building, prints its first `image` line as `image      {hash} loaded, not built` and does not remove it (no second `image` line is printed for it); with no such image `run` builds and removes as above. Acceptance criterion 2 holds as written. This is decided and tested in Task 4 (the task that writes `run`), consumed by Task 5, and not left to Task 7.
- `run` hands the Docker client a standard-input pipe of its own that it holds open and never writes to (never the caller's standard input), so a caller with a closed standard input (GitHub Actions, an agent's shell, `< /dev/null`) does not end the run at once and a `SIGKILL` of `run` closes the pipe and so ends the container. `cpu_s` is the entry process's own tree (waited-for children from `/proc/self/stat`), never the container's cgroup file.
- Keep the shard jobs' names, their artifact names (`shard-tap-{i}`), and the `test` job's name and shape: `tools/merge-shard-logs.js` and `.claude-tweaks/verify-scope.json`'s `ci` source (`"workflow": "test.yml", "job": "test"`) read them. Keep the diff to the jobs this part changes (#4237 edits action versions in the same file).
- Pass the CI env into the container by name (`GIT_AUTHOR_NAME`, `GIT_AUTHOR_EMAIL`, `GIT_COMMITTER_NAME`, `GIT_COMMITTER_EMAIL`, `GH_TOKEN`, `CI`); never the runner's `HOME`, `PATH` or temp-dir variables.
- Release note (PR body): "Changed internal test infrastructure only: CI now runs the test suite inside a pinned Linux image; the installed plugin is unchanged." Name #4768 (zsh in CI) as covered in the PR description.
- Nothing here lands under `plugin/` (decision 0015: only `plugin/` ships). No `plugin/skills/**/*.md` file changes, so the byte-pin check does not apply; no skill is added, so the new-skill suite set does not apply.
- Governing project skills: for the files this plan creates or modifies none of `.claude/skills/*` names `tools/test-container*`, `Dockerfile` or `test.yml`. The ones that touch the neighbours were checked and no rule bears on this work: `suite-slot-test-env` governs tests that spawn `tools/run-tests.js` or `verify.js` or take the slot in-process, and `run` takes that same slot on a Mac, so its two rules apply to Task 4's tests as written there: "An in-process `holdSlot` test passes an explicit `env` object, never `process.env`", and a spawn helper "given no env defaults the child to `{ ...process.env, CT_TEST_SUITE_SLOT_HELD: '1' }`, never bare `process.env`" (a direct `node --test` of the file would otherwise queue on the real machine-wide lock); `windows-checkout-test-parity` and `git-ground-truth-test-env` apply only in spirit: tests here build expected paths with `path.join` and read no git ground truth. Repo rules that do apply: tests clean up their directories through `tests/helpers/tmp-dir.js` `scratchDir` (`tests/tmp-dir-cleanup-conformance.test.js`), and no `GIT_CONFIG_GLOBAL`/`GIT_CONFIG_SYSTEM` is set to `os.devNull` (`tests/git-config-null-device-conformance.test.js` walks `tests/` and `tools/`).

## Review Focus

1. `run` called from a path with a space (`/Users/.../Code Workspaces/...` is this maintainer's main checkout): the mount must survive it (Task 4 uses `--mount` argv elements, never a joined string; test pins it).
2. `run` called with no operands, with `--` and no flags, or with an unknown first word: a usage error, exit 2, no image built (Task 4).
3. A killed `run` (SIGKILL) leaves an image tagged with a dead pid; the next `run` removes it, and never removes one whose pid is alive (Task 4).
4. A runner that exits by itself versus one cut off: the `ct-test-entry:` line appears only in the first case and `run` never leaks it into the output it passes through (Tasks 3, 4).
5. `contentHash` on file names that differ only in path separators or order of listing, and on an empty directory (Task 1).
6. `run` started with standard input from `/dev/null` completes, and a `SIGKILL` of `run` (not of the Docker client) ends the container within 10 seconds (Task 4).
7. A loaded `ct-tests-ci:{hash}` image: `run` builds nothing and never removes it (Task 4).
8. Two entries running at once in one container each report only their own `cpu_s` (Task 3).

## File Structure

- Create `tools/test-container/Dockerfile` — the pinned image.
- Create `tools/test-container/entry.js` — in-container process: temp dir, process group, stdin-close rule, trailing line. Exports `main(opts)`; runs it when `require.main === module`.
- Create `tools/test-container/image.js` — `contentHash(dir)`, `build(dir, tag, deps)`.
- Create `tools/test-container.js` — CLI and `run`; exports `run(argv, deps)`.
- Create `tests/test-container-image.test.js` — hash and Dockerfile pins.
- Create `tests/test-container-run.test.js` — `run` over a fake Docker runner; entry rules including real child processes.
- Modify `.github/workflows/test.yml`, `tests/verify-scope-declaration.test.js` (pins the shard run line, see Task 5).
- Create `docs/test-container.md`; modify `docs/plugin-structure.md` (the `tools/` listing near `merge-shard-logs.js`).

## Premise corrections from the checkout (first at `4c3c85f4`, re-checked at `9f2b62c124`)

- The spec's two "ASSUMPTION — verify at build" bullets are build-time CI proofs (Task 7); a grep for arch-specific code (`x64`, `x86_64`, `amd64`, `process.arch`, `uname -m` over `tests tools plugin/bin`) found none, so nothing in the repo contradicts the ARM premise.
- `tests/verify-scope-declaration.test.js` pins the shard step's exact text (`SHARD_FACTS['each shard runs npm test on its slice...']`, regex over `run: npm test --silent -- --shard ...| tee ...`) and `AC6.1` requires a `test.yml` line matching `SUITE_RUN = /\bnpm test\b(?!:)|\bnode\s+\S*run-tests\.js/` with `--shard`. Changing the shard command to `node tools/test-container.js run -- --shard ...` turns both red, so Task 5 edits that test (not in the spec's Key Files).
- `.claude-tweaks/verify-scope.json` keeps `checks.tests.tests: "node tools/run-tests.js --full"`; `tests/verify-scope-declaration.test.js` asserts it. Untouched.
- `tests/bin-lib/ci-audit/real-shapes.test.js` builds its own inline `test.yml` text (it does not read the file): no change. `tests/bin-lib/engine/project-card.test.js` reads `test.yml` and needs `^  test:\s*$`, an `on:` block and `pull_request:`: kept.
- This checkout's common git directory is `/Users/thomasholknielsen/Code Workspaces/claude-tweaks/.git` (a path with a space; `git rev-parse --path-format=absolute --git-common-dir` printed it), so the main checkout is its parent; `--show-toplevel` printed the symlink-resolved `/private/var/...` form on macOS, so compare checkouts after `fs.realpathSync`.
- Plugin-side helpers already exist for the slot: `acquireSlot`, `releaseSlot`, `slotLane`, `resolveSlots`, `defaultSlotBase`, `ensureOwnDir`, `isPidAlive`, `SLOT_DIR_VAR` in `plugin/bin/lib/suite-slot.js`; `tools/run-tests.js` lines 1203-1256 show the call. The lane is a name, not a boolean: `tools/run-tests.js` exports `runLane({ roots, fileCount })`, which returns `'full'` when `roots !== null` and otherwise `'quick'` for at most 4 files (`QUICK_MAX_FILES`) or `'subset'` for more; `slotLane(base, laneName)` throws on anything else. `tools/test-container.js` imports these; it re-implements none.
- #6643 (merged) added a rule: a test that skips itself when the platform is not `darwin` must live in a `*.macos.test.js` file (`tests/macos-only-tests-conformance.test.js` scans every ordinary `*.test.js` that mentions `darwin`, in the five forms of `tests/helpers/macos-only-forms.js`). The tests here skip on Windows or when `/proc/self/stat` is unreadable, never "unless darwin", so they stay in ordinary files; the slot tests pass `platform` as a parameter and assert on every platform.
- Prose this change makes false, found with `grep -rn -E "npm test (--silent )?-- --shard|test\.yml.*ubuntu|apt-get install.*zsh|Same step as test.yml"` over `docs plugin tests tools .github CLAUDE.md .claude/skills`: `test.yml`'s own header comment (lines 7-8, the shard command) and `test-impact-map.yml` line 78 ("Same step as test.yml.") with line 17 ("for the same reason test.yml does"); Task 5 rewrites them. `.claude/skills/windows-checkout-test-parity/SKILL.md` lines 10 and 132 also describe `test.yml` as `npm test` on `ubuntu-latest` with a zsh install step: project skills are curated at wrap-up, so the build reports it and does not edit it. `tests/bin-lib/ci-audit/real-shapes.test.js` keeps its inline copy of the old shard step (a captured shape, not a read of the file).
- A workflow that exists only on a scratch branch cannot be started with `gh workflow run` (`workflow_dispatch` needs the file on the default branch); Task 0's probe workflow therefore triggers on `push` to its own branch.

---

### Task 0: Four environment checks, results to `docs/test-container.md`

**Files:**
- Create: `docs/test-container.md` (the "Task 0 results" section only; Task 6 completes the file)
- Waived `.github/workflows/test.yml`: the throwaway probe workflow (`probe-6645.yml`) lives on a scratch branch pushed from a throwaway clone and is never merged; Task 5 edits the real file.

**Interfaces:**
- Produces, as fixed-format lines in `docs/test-container.md` under `## Task 0 results` (Task 6 keeps them verbatim; Task 2's `assertPinned` and Task 5 read them): `runner-arch: {uname -m} / {docker Server.Arch}` and `runner-node: {major.minor.patch}` (check a); `git-version: {x.y.z}` and `git-sha256: {64 hex}` of `git-{x.y.z}.tar.xz` from the upstream mirror (check d); `gh-version: {x.y.z}`, `gh-sha256-arm64: {64 hex}` and `gh-sha256-amd64: {64 hex}` (the runner's `gh --version`, and the two lines of `https://github.com/cli/cli/releases/download/v{x.y.z}/gh_{x.y.z}_checksums.txt` for `gh_{x.y.z}_linux_arm64.tar.gz` and `gh_{x.y.z}_linux_amd64.tar.gz`; also check d); `ownership-mac: ok|dubious` and `ownership-runner: ok|dubious` (check b); `stdin-eof: client-kill ok|fail, parent-kill ok|fail` (check c). The `safe.directory` choice (Task 2) follows the two ownership lines.

These cannot be unit tested; they are live probes on this Mac's Docker and a GitHub ARM runner. Record each command and its printed output in the doc.

- [ ] **Step 1: (a), (b) on the runner, and (d).** From a throwaway clone under the scratch directory you are given (never from this worktree: its branch is the pull request's), cut the branch `probe/6645-arm-runner` from `origin/main` and add one throwaway workflow file, `.github/workflows/probe-6645.yml` (`on: push` limited to `branches: [probe/6645-arm-runner]`, `runs-on: ubuntu-24.04-arm`, `timeout-minutes: 10`; a `workflow_dispatch` trigger cannot be used, because a workflow that is not on the default branch cannot be dispatched) whose steps print `uname -m`, `docker version --format '{{.Server.Arch}}'`, `node --version`, `git --version` and `gh --version` (then download that `gh` release's `gh_{version}_checksums.txt` and print its `linux_arm64.tar.gz` and `linux_amd64.tar.gz` lines; stop and report NEEDS_CONTEXT if the release has no such file); then compute `v=$(git --version | awk '{print $3}')`, download `https://mirrors.edge.kernel.org/pub/software/scm/git/git-$v.tar.xz` and print its `sha256sum` (stop and report NEEDS_CONTEXT if that archive does not exist); then check (b) on the runner: after `actions/checkout`, add a linked worktree (`git worktree add ../wt`), mount the checkout read-only into a container as a uid other than the checkout's owner (`docker run --rm --user 12345:12345 --entrypoint git --mount type=bind,src=$PWD,dst=$PWD,readonly -w ../wt alpine/git status`, then `log -1` and `rev-parse --show-toplevel`) and print whether git answered or said "dubious ownership". Pushing the branch starts the run; read it with `gh run list --repo thn-inc/claude-tweaks --branch probe/6645-arm-runner` and `gh run view {id} --log`. Expected: `aarch64`, `arm64`, a node version, a git version, a 64-hex checksum, and the ownership result. If the runner does not start for this repository within 10 minutes, stop and report BLOCKED: the order's premise fails. Delete the remote branch afterwards (`gh api -X DELETE repos/thn-inc/claude-tweaks/git/refs/heads/probe/6645-arm-runner`) and the throwaway clone; the probe workflow never reaches the pull request's branch.
- [ ] **Step 2: (b) git through the read-only mount on the Mac, from a linked worktree.** On this Mac, from a linked worktree under the main checkout, run the same container as a non-root uid other than the files' owner with `--mount type=bind,src={main},dst={main},readonly`, workdir the worktree, and run `git status`, `git log -1`, `git rev-parse --show-toplevel`. Docker Desktop maps ownership to the container's user, the Linux runner does not, so the two hosts can differ: record both results. If git refuses on ownership ("dubious ownership") on either host, Task 2 adds the system `safe.directory`; since the path differs per machine, use `safe.directory '*'` in the image's system config and say why in the doc. If neither refuses, Task 2 adds none.
- [ ] **Step 3: (c) stdin EOF after a SIGKILL.** Start `docker run --rm -i --init {node image} node -e "process.stdin.on('end',()=>{require('fs').writeFileSync('/tmp/eof','1');process.exit(0)});process.stdin.resume()"` as a child of a small node script that gives the client a pipe it holds open and never writes to (`stdio: ['pipe', 'inherit', 'inherit']`, the shape Task 4 uses). Two variants: kill the client with `SIGKILL`; and kill the script that holds the pipe with `SIGKILL`, leaving the client alive (the case Task 4 relies on, since `run` is what dies). Check within 10 seconds that `docker ps` shows no container. Repeat with `docker exec -i`. Expected: the container is gone in every variant. If it is not, stop and report NEEDS_CONTEXT: Acceptance criterion 6 and the next part's lifecycle need a different liveness design.
- [ ] **Step 4: Write the results** into `docs/test-container.md` under `## Task 0 results`: command, output, date, plus the fixed-format lines above. Commit: `Record the test image's four environment checks — #6645`.

### Task 1: `contentHash` and `build` (`tools/test-container/image.js`)

**Files:**
- Create: `tools/test-container/image.js`
- Create: `tests/test-container-image.test.js`

**Interfaces:**
- Produces: `contentHash(dir: string) -> string` (hex sha256); `build(dir: string, tag: string, deps?: { docker: (args: string[], opts?: object) => { status: number, stdout: string, stderr: string } }) -> void` (throws `Error` carrying docker's stderr on non-zero status); `defaultDocker` (the real `spawnSync('docker', …, { windowsHide: true })` wrapper, exported for Task 4); `ciTag(hash: string) -> string` (`ct-tests-ci:{hash}`, the one spelling of the tag CI's build job saves and `run` looks for: Tasks 4 and 5 both use it, Task 5 through a `node -e` call).

- [ ] **Step 1: Write the failing tests** in `tests/test-container-image.test.js`, using `scratchDir` from `tests/helpers/tmp-dir.js`:
  - `AC7.1: two copies of the directory hash the same` (copy a three-file tree with a subdirectory into two scratch dirs, equal hex strings of 64 chars).
  - `AC7.2: one changed byte in any file changes the hash` (loop over each file).
  - `AC7.3: an added file changes the hash`; `AC7.4: a removed file changes the hash`.
  - Discrimination: `a rename with the same bytes changes the hash` and `contentHash of an empty directory is a stable 64-char hex` (Review Focus 5).
  - `build calls docker build with the directory and tag` over a fake `docker` recording args: expects `['build','-t',tag,dir]`; and `build throws with docker's stderr on a non-zero status`; `ciTag returns ct-tests-ci:{hash}`.
- [ ] **Step 2: Run** `node tools/run-tests.js tests/test-container-image.test.js`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement** `contentHash`: walk files recursively in sorted order by posix-relative path, hash `relative path`, a NUL, the byte length, a NUL, then the bytes (so renames and moves between files change it). Use `fs.readdirSync` / `readFileSync` directly (not under `plugin/bin`, so the path-guard source scan does not apply). `build` shells to `docker build -t {tag} {dir}`.
- [ ] **Step 4: Run** the same command. Expected: PASS. The tests marked AC7 are the go-red proofs: temporarily make the hash ignore file bytes and confirm AC7.2 goes red, then revert.
- [ ] **Step 5: Commit** `Add the test image's content hash and build — #6645`.

### Task 2: The Dockerfile and its pin test

**Files:**
- Create: `tools/test-container/Dockerfile`
- Modify: `tests/test-container-image.test.js`

**Interfaces:**
- Consumes: Task 0's `git-version:` and `git-sha256:` lines (the Dockerfile's version and tarball checksum must equal them, which `assertPinned` checks) and its `ownership-mac:` / `ownership-runner:` lines (the `safe.directory` decision: `'*'` in the system config when either line says `dubious`, none when both say `ok`).
- Produces: an image whose `ps`, `git`, `locale`, `id`, `jq`, `gawk`, `zsh` meet AC9; entry runs from the mounted checkout, so the image holds no code of its own.

- [ ] **Step 1: Write the failing tests** (read the Dockerfile as text, build expected failures by mutating the text and running the same assertion function, per the go-red control rule):
  - one function `assertPinned(text)` that throws unless: the first `FROM` line contains `@sha256:` followed by 64 hex chars; every `apt-get install` (and `apt install`) appears in a file whose apt sources point at a dated `snapshot.debian.org` archive URL (a `RUN` that writes `/etc/apt/sources.list.d/*` with `snapshot.debian.org/archive/debian/{YYYYMMDD}T{HHMMSS}Z`) and no install occurs before that line; the git source archive's `sha256sum -c` line is present; the checksum and the git version string equal the `git-sha256:` and `git-version:` lines of `docs/test-container.md`'s Task 0 results; the `gh` release archive is downloaded for the image's own architecture, its `sha256sum -c` line is present, and its version and its two checksums equal the doc's `gh-version:`, `gh-sha256-arm64:` and `gh-sha256-amd64:` lines; when either `ownership-*:` line there says `dubious`, a `safe.directory '*'` system-config line is present, and when neither does, it is absent.
  - `AC8.1: the Dockerfile passes assertPinned`; `AC8.2: a FROM line without a digest fails`; `AC8.3: an apt install before the snapshot line fails`; `AC8.4: a git version differing from the doc fails`; `a checksum differing from the doc fails`; `a gh version or gh checksum differing from the doc fails` (one mutation each for the version, the arm64 checksum and the amd64 checksum); `a gh download with no sha256sum -c line fails`; `a missing safe.directory line fails when the doc records a dubious ownership result`. Each mutation test calls `assert.throws(() => assertPinned(mutated))`.
- [ ] **Step 2: Run** the file. Expected: FAIL, no Dockerfile.
- [ ] **Step 3: Write the Dockerfile.** Base: the official `node:20-bookworm-slim` pinned by digest (look the digest up with `docker buildx imagetools inspect node:20-bookworm-slim` for the `linux/arm64` and multi-arch index digest; pin the multi-arch index so a Mac and an ARM runner agree). Snapshot sources, then `procps jq gawk zsh locales ca-certificates curl build-essential libcurl4-openssl-dev libssl-dev zlib1g-dev gettext` (build deps removed after the git build), `en_US.UTF-8` generated and `ENV LANG=en_US.UTF-8`, git `{git-version: from Task 0}` built from `https://mirrors.edge.kernel.org/pub/software/scm/git/git-{version}.tar.xz` with the `git-sha256:` from Task 0 verified by `sha256sum -c`, installed to `/usr/local`. `gh` `{gh-version: from Task 0}` from `https://github.com/cli/cli/releases/download/v{version}/gh_{version}_linux_{arch}.tar.gz`, `{arch}` from `dpkg --print-architecture` (`arm64` or `amd64`; any other value fails the build), verified by `sha256sum -c` against that architecture's Task 0 checksum, its `bin/gh` installed to `/usr/local/bin`; no apt repository is added for it, so every apt install still comes from the snapshot. `ENV GIT_AUTHOR_NAME=ci GIT_AUTHOR_EMAIL=ci@invalid.example GIT_COMMITTER_NAME=ci GIT_COMMITTER_EMAIL=ci@invalid.example` (defaults for local runs; CI's by-name values override). A `tester` user with a home directory; `USER tester`; no `ENTRYPOINT`. If either Task 0 (b) ownership line says `dubious`: `git config --system safe.directory '*'` (the path differs per machine, and the Mac and the Linux runner map ownership differently, so one host's pass does not clear the other).
- [ ] **Step 4: Build and inspect once on the Mac** (a live proof, not a test): `docker build -t ct-tests-probe tools/test-container` then `docker run --rm ct-tests-probe sh -c 'ps >/dev/null && git --version && gh --version && locale -a | grep -i en_US.utf8 && id -u && command -v jq gawk zsh'`. Expected: every command succeeds, `id -u` is not 0, `git --version` and `gh --version` equal the pinned versions (AC9.1: `ps`, the git version, the locale, a non-zero uid, and the three tools). Also, from a linked worktree, run the built image as a uid other than the files' owner (`--user 12345:12345`) with the main checkout mounted read-only and run `git status` in the worktree, confirming the `safe.directory` choice holds on this host (the runner's case is proved by this pull request's own CI run). Record the output in `docs/test-container.md`; `docker rmi ct-tests-probe`.
- [ ] **Step 5: Run** the test file. Expected: PASS. Commit `Add the pinned Linux test image — #6645`.

### Task 3: The entry process (`tools/test-container/entry.js`)

**Review risk:** high
**Role:** integration

**Files:**
- Create: `tools/test-container/entry.js`
- Create: `tests/test-container-run.test.js` (entry section first; Task 4 adds the run section)

**Interfaces:**
- Produces: `main(argv: string[], deps?: { cwd, env, stdin, stderr, childTicks (reads `cutime + cstime` from `/proc/self/stat`, returns `null` when unreadable), tmpRoot }) -> Promise<number>` (resolves to the exit code); CLI behavior when run as a script: `process.exitCode = await main(process.argv.slice(2))`. Contract line on stderr: `ct-test-entry: {"cpu_s":<n>,"exit":<n>}` printed last, only when the runner exited by itself.
- Consumed by Task 4 (`run` starts it) and by the routing part.

Behavior (each is a test):
1. runs `node {cwd}/tools/run-tests.js {argv}` in `cwd`, with `CT_TEST_IN_CONTAINER=1` and a private `TMPDIR` made by `fs.mkdtempSync(path.join(tmpRoot, 'ct-run-' + process.pid + '-'))` (so the name is `ct-run-{pid}-{random}`, the form the sweep parses), removed when the run ends; `tmpRoot` is `deps.tmpRoot`, else the environment variable `CT_TEST_ENTRY_TMP_ROOT` (a test seam for real-child tests), else `/tmp`;
2. sweeps `{tmpRoot}/ct-run-*` directories whose embedded pid (name `ct-run-{pid}-{random}`) is not alive (reuse `isPidAlive` from `plugin/bin/lib/suite-slot.js`, loaded through the mounted checkout relative to `__dirname`) before it starts;
3. starts the runner `detached: true` as its own process group; when `stdin` ends or closes, sends `SIGKILL` to the whole group (`process.kill(-pid, 'SIGKILL')`), removes its temp dir, and exits without the trailing line (the run did not end by itself);
4. when the runner exits by itself: prints the trailing line, `cpu_s` = this run's own process tree: the delta of `cutime + cstime` (fields 16 and 17 of `/proc/self/stat`, the CPU of the entry process's waited-for children, which the runner includes for the grandchildren it waited for) between before the runner starts and after it exits, in clock ticks divided by 100 (`USER_HZ`, fixed at 100 on Linux arm64 and x86) and rounded to 0.1; `null` when `/proc/self/stat` is unreadable (a visible gap, not a made-up 0). Never the container-wide `/sys/fs/cgroup/cpu.stat`: the routed container is entered by several runs at once, and that file counts them all. Orphans reaped by the init process (`--init`) are not counted; the doc says so. Exit code = runner's.

- [ ] **Step 1: Write the failing tests** with a scratch checkout-shaped directory (`scratchDir`) containing only a fixture `tools/run-tests.js` (a script printing its argv and `process.env.CT_TEST_IN_CONTAINER`, `process.env.TMPDIR`, then exiting with a code from an env var). The child is the repository's own file, never a copy: `node {repo}/tools/test-container/entry.js {args}` spawned with `cwd` set to the fixture directory and `CT_TEST_ENTRY_TMP_ROOT` naming a second scratch directory, so entry's `require` of `plugin/bin/lib/suite-slot.js` relative to its own `__dirname` resolves in the real checkout, and no test writes under the shared `/tmp`. The real-writer rule applies: assert on the output of that real child, not on a hand-written line.
  - `entry passes arguments, sets the marker and a private TMPDIR, and removes that directory after the run`;
  - `entry's temp directory is named ct-run-{its own pid}-{random} under the temp root` (the fixture runner prints `TMPDIR`; its basename parses back to the child's pid);
  - `entry prints the trailing line last, with the runner's exit code and a numeric or null cpu_s` (parse the last stderr line with the exact regexp `^ct-test-entry: \{"cpu_s":(null|\d+(\.\d)?),"exit":(\d+)\}$`);
  - `entry exits with the runner's exit code`;
  - `AC6.1: closing entry's stdin kills a runner that ignores SIGTERM and spawns a grandchild, and no pid of either is alive within 5 seconds` (fixture runner spawns `sleep 600` and traps TERM; assert with `process.kill(pid,0)` ESRCH);
  - `a stdin close prints no trailing line`;
  - `entry sweeps a dead run's temp directory and keeps a live one's` (create `ct-run-{deadpid}-x` and `ct-run-{process.pid}-x` under the injected `tmpRoot`);
  - `two entries running at once each report only their own cpu_s` (two real `node entry.js` children started together in one process group of the test, fixture runner A busy-loops about 1 second, fixture runner B sleeps 1 second; parse each child's trailing line; assert B's `cpu_s` is below 0.3 and A's is at least 0.5; skips with a stated reason when `/proc/self/stat` is unreadable, as on macOS and Windows, so the proof runs on the Linux runner and inside the image. It goes red against a cgroup-file reading, which counts both).
  Guard-discrimination: the dead-vs-live sweep test must go red when the `isPidAlive` check is deleted (run once with the check removed and record it).
- [ ] **Step 2: Run** `node tools/run-tests.js tests/test-container-run.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement `main`** to the four behaviors; `spawn` with `windowsHide: true`; signals `SIGINT`/`SIGTERM` to entry also stop the group and clean the temp dir.
- [ ] **Step 4: Run** the file. Expected: PASS (on a Windows runner the group-kill tests skip with a stated reason: the entry runs only in Linux containers).
- [ ] **Step 5: Commit** `Add the in-container entry process — #6645`.

### Task 4: `tools/test-container.js run`

**Review risk:** high
**Role:** integration

**Files:**
- Create: `tools/test-container.js`
- Modify: `tests/test-container-run.test.js` (run section)
- Waived `.github/workflows/macos-release-check.yml`: read only; its git-identity step (line 129) is the model for the image's `GIT_*` defaults in Task 2.

**Interfaces:**
- Consumes: `contentHash`, `build`, `defaultDocker`, `ciTag` from `tools/test-container/image.js`; `acquireSlot`, `releaseSlot`, `slotLane`, `resolveSlots`, `defaultSlotBase`, `ensureOwnDir`, `isPidAlive`, `SLOT_DIR_VAR` from `plugin/bin/lib/suite-slot.js`; `runLane({ roots, fileCount }) -> 'full' | 'subset' | 'quick'` from `tools/run-tests.js` (requiring that file runs nothing: its CLI is behind `require.main === module`, and `tests/macos-only-tests-conformance.test.js` already requires it).
- Produces: `run(argv: string[], deps?: { docker, git, cwd, env, platform, pid, now, isAlive, stdout, stderr, spawnRun, slot }) -> Promise<number>`; the CLI at the bottom calls it with `process.argv.slice(2)` (first word must be `run`).

Behavior:
- Parse: `run files…` or `run -- {flags}`; mixed forms, no operands, or an unknown first word is a usage error (exit 2, message to stderr, nothing built).
- Resolve the main checkout (`git rev-parse --path-format=absolute --git-common-dir` → parent) and the caller's root (`--show-toplevel`); `fs.realpathSync` both; the root must equal or sit under the main checkout, else the outside-the-main-checkout line and exit 2 (no docker call).
- Remove stale images: `docker images --format {{.Repository}}:{{.Tag}} ct-tests-run`, tag `ct-tests-run:{hash}-{pid}`, `docker rmi` those whose pid is not alive.
- On `darwin`, take the slot before building and release it in `finally`. The lane is the one a host run of the same operands would take: `slotLane(slotBase, runLane({ roots, fileCount }))`, with `roots: null` and `fileCount` = the number of file operands for `run files…` (so `quick` for at most 4 files, `subset` for more), and `roots: []` for `run -- {flags}` (so `full`). Call `acquireSlot` with the same fields `tools/run-tests.js` passes at lines 1213-1224 (label `test-container.js`, `cwd` the calling root) and, like it, take no slot when `env.CT_TEST_SUITE_SLOT_HELD === '1'`. Elsewhere (CI) take none: each shard is a fresh machine.
- Loaded image (decided here, not later): after `contentHash`, `docker image inspect {ciTag(hash)}`; when it succeeds, `run` uses that image as the tag to run, builds nothing, prints `image      {hash} loaded, not built` as its first `image` line, and in `finally` neither removes it nor prints the second `image` line. The stale-image sweep only matches `ct-tests-run:*`, so it never touches it. When it fails (no such image, or Docker answers with an error), `run` takes the build path below. A loaded image carries no build cache, so building over it would rebuild every layer; that is why this branch exists, and acceptance criterion 2 (no build in a cache-hit shard) holds as written.
- Every `image` line (built, loaded and removed) and every message of `run`'s own goes to standard error; `run` itself writes nothing to standard output.
- Print the first `image` line (`{time}` = build seconds with one decimal and `s`), build with the worktree's own `tools/test-container/` (the calling root, not the main checkout), start `docker run --rm -i --init --mount type=bind,src={main},dst={main},readonly -w {root} -e CT_TEST_IN_CONTAINER=1 [-e NAME for each of GIT_AUTHOR_NAME, GIT_AUTHOR_EMAIL, GIT_COMMITTER_NAME, GIT_COMMITTER_EMAIL, GH_TOKEN, CI that is set] {tag} node {root}/tools/test-container/entry.js {operands}` (argv elements, never a joined string, so a space in a path survives); standard input is `'pipe'`: `run` spawns the client with `stdio: ['pipe', 'inherit', 'pipe']`, keeps the write end open for its whole life, never writes to it and never calls `end()` on it, and never passes the caller's standard input (a caller's closed standard input, as GitHub Actions and an agent's shell hand over, would end the entry at once; an inherited terminal stays open after `run` is killed and would leave the container alive). The pipe closes only when `run` dies, which the Docker client forwards to the entry as end-of-input (Task 0 (c), second variant). Standard output is inherited; stderr piped and forwarded line by line, dropping the one `^ct-test-entry: \{.*\}$` line. Exit with docker's exit code. In `finally`: `docker rmi {tag}` then print `image      {hash} removed`; the removal also runs when SIGINT/SIGTERM arrives (forward the signal to the docker client first).
- `entry.js` runs from the mounted checkout, so a run uses the calling worktree's entry even when the image was cached.

- [ ] **Step 1: Write the failing tests** over a fake `docker`/`git`/`spawnRun` that record calls (no real Docker). Every in-process `run` call passes an explicit `env` object and, for the slot tests, a private slot directory made with `scratchDir` and named by `CT_TEST_SUITE_SLOT_DIR` in that `env` (never `process.env`, never the shared `<tmpdir>/ct-test-suite-slots`); the real-process pair at the end spawns its child with `{ ...process.env, CT_TEST_SUITE_SLOT_HELD: '1', PATH: fakeDockerDir + path.delimiter + process.env.PATH }`, since it proves the standard-input pipe, not the slot:
  - `AC3.1: run prints the two image lines in order on standard error and exits with the container's exit code`; `run writes nothing of its own to standard output` (with a fake `spawnRun` that writes nothing, `deps.stdout` stays empty on the build path and on the loaded-image path, so a shard log that tees standard output still ends in the runner's summary);
  - `AC3.2: run removes its image after the container exits, also when the container fails` (the recorded calls end with `rmi ct-tests-run:{hash}-{pid}`);
  - `AC3.3: run leaves no container behind because it starts none without --rm` (assert `--rm`, `-i`, `--init` in the args);
  - `the mount is a --mount argv element with readonly and survives a space in the path` (main checkout `/Users/x/Code Workspaces/repo`);
  - `the working directory is the calling checkout's root; a linked worktree under the main checkout is accepted`;
  - `a checkout outside the main checkout prints the one-line refusal, exits 2, and calls no docker`;
  - `usage errors exit 2 and build nothing` (no operands; `run --` with nothing; `bogus`);
  - `AC6.2: an image tagged with a dead pid is removed before the build; one with a live pid is kept` (discriminates the `isAlive` check);
  - `the ct-test-entry line is dropped from forwarded stderr and other lines are kept`;
  - `the slot is taken on darwin before the build and released after, and not taken elsewhere` (the test passes `platform` in `deps` and asserts on every platform, so it is not a macOS-only test); `one file operand takes the quick lane, five take the subset lane, flags take the full lane`; `a run that already holds a slot (CT_TEST_SUITE_SLOT_HELD=1) takes none`;
  - `env names are passed by name only when set, and HOME, PATH and TMPDIR are never passed`;
  - `a loaded ct-tests-ci:{hash} image is used without a build call, prints the loaded first image line, runs that tag, is not removed, and prints no second image line`; `with no loaded image the build path runs and the run's own tag is removed` (the inspect call's failure discriminates the branch; deleting the inspect check turns the first red);
  - `the Docker client gets a stdin pipe of its own: stdio[0] is 'pipe', nothing is written to it and it is never ended, and the caller's stdin is never passed` (fake `spawnRun` records the options and the stream);
  - a real-process pair over a fake `docker` executable (a script in a scratch directory put first on `PATH`; it answers `images`, `image inspect` (fail), `build` and `rmi`, and for `run` records its pid in a file and exits 0 when its standard input reaches end-of-input or after 15 seconds, recording which; skips on Windows): `a run started with standard input from /dev/null completes with exit 0 and the fake client saw no end-of-input` and `AC6.3: a SIGKILL of run ends the fake client's standard input within 5 seconds (it exits by end-of-input, not by its timeout) and no stale process of it stays` (the kill is of `run`, not of the client; switching the spawn to an inherited standard input turns the first red, since `/dev/null` ends at once).
- [ ] **Step 2: Run** the file. Expected: the run section FAILS.
- [ ] **Step 3: Implement `run`** per the behavior list; spawns pass `windowsHide: true`. Pure helpers (`parseArgs`, `dockerRunArgs`) are exported for the tests.
- [ ] **Step 4: Run** the file. Expected: PASS.
- [ ] **Step 5: Live proofs on this Mac, from a linked worktree** (read-only observations, outputs into `docs/test-container.md` later in Task 6):
  - AC3: `node tools/test-container.js run tests/statusline.test.js` exits 0 and prints the two `image` lines; then `docker images ct-tests-run` and `docker ps -a` list nothing from the run.
  - AC5.1: a scratch test file that does `fs.writeFileSync(path.join(__dirname, 'x'), '1')` fails under `run` with `EROFS` and passes under `node --test` directly (keep it scratch, under the scratchpad, not committed; copy it into the worktree's `tests/` only for the probe and delete it).
  - AC6 (kill `run`, never the Docker client, so the proof exercises the pipe `run` holds): start `run -- --full`, `kill -9` the `run` process, then within 10 seconds `docker ps` shows no container and `ps` shows no `run-tests.js` of that run.
- [ ] **Step 6: Commit** `Add test-container run — #6645`.

### Task 5: CI inside the image

**Review risk:** high
**Role:** integration

**Files:**
- Modify: `.github/workflows/test.yml`
- Modify: `tests/verify-scope-declaration.test.js` (`SHARD_FACTS`, `SUITE_RUN`)
- Modify: `.github/workflows/test-impact-map.yml` (two comment lines only, lines 16-17 and 78)
- Waived `tools/merge-shard-logs.js`: read only; it reads the shard logs by name (`shard-<i>.tap`), and Step 4's run of `tests/merge-shard-logs.test.js` is the step that reads it.

**Interfaces:**
- Consumes: `contentHash` via a one-line `node -e` in the workflow; `tools/test-container.js run`.
- Produces: jobs `build-image` (new), `shard` (same name `shard ${{ matrix.shard }}/${{ strategy.job-total }}`, now `ubuntu-24.04-arm`, `needs: build-image`), `test` (unchanged name and shape).

- [ ] **Step 1: Update the pinning test first (red).** In `SHARD_FACTS`, change the key `each shard runs npm test on its slice, keeping the exit code through tee` to `each shard runs its slice inside the image, keeping the exit code through tee` with a regexp over `run: node tools/test-container.js run -- --shard ${{ matrix.shard }}/${{ strategy.job-total }} | tee "$RUNNER_TEMP/shard-${{ matrix.shard }}.tap"` (the `--silent` flag disappears: that was `npm`'s). In `AC6.1`'s scan, widen `SUITE_RUN` to also match `\bnode\s+\S*test-container\.js\s+run\b` so the `test.yml` shard line is still found, and keep `WHOLE_SUITE_FLAG` (`--shard` is present). Add `AC10.1: the changed workflow is still test.yml with a job keyed test and no name: override` by asserting the existing `'a job keyed test…'` fact and `.claude-tweaks/verify-scope.json`'s `ci.tests` object. Add facts: `the shard jobs run on ubuntu-24.04-arm` and `the shards need build-image`. Add runtime facts for the cache steps: the build job's restore step is `actions/cache/restore@v6` with `lookup-only: true` and a key containing `test-image-${{ steps.hash.outputs.hash }}`; the build job has an explicit `actions/cache/save@v6` step under the same key, guarded by the restore step's miss (`steps.cache.outputs.cache-hit != 'true'`) and ordered after the `docker save`; no step of the job uses the combined `actions/cache@` (which cannot both look up and save); the shard job's restore uses `actions/cache/restore@v6` and the key `test-image-${{ needs.build-image.outputs.hash }}`. Each fact fails on the workflow text with the step removed (one `assert.throws` over a shared `assertCacheSteps(text)` function, and a mutated copy per fact).
- [ ] **Step 2: Run** `node tools/run-tests.js tests/verify-scope-declaration.test.js`. Expected: FAIL on the new facts.
- [ ] **Step 3: Edit the workflow.**
  - Action references are written the way this file writes its others: `- uses: owner/name@v{major}` on one line, a major tag, no commit sha (`actions/checkout@v7`, `actions/upload-artifact@v7`); the cache action's current major is `v6` (read with `gh api repos/actions/cache/releases/latest --jq .tag_name`, which printed `v6.1.0`, and `restore/action.yml` and `save/action.yml` both exist at `v6` with `lookup-only` an input of `restore`).
  - `build-image` job on `ubuntu-24.04-arm`, with `outputs: hash`: checkout (sparse: `tools`); a step `id: hash` running `hash=$(node -e "console.log(require('./tools/test-container/image.js').contentHash('tools/test-container'))")` written to `$GITHUB_OUTPUT`; a step `id: cache` using `actions/cache/restore@v6` with `path: image.tar`, `key: test-image-${{ steps.hash.outputs.hash }}` and `lookup-only: true` (it learns whether the entry exists and downloads nothing); on a miss (`if: steps.cache.outputs.cache-hit != 'true'`) steps that build and save, in this order: `docker build -t "$(node -e "console.log(require('./tools/test-container/image.js').ciTag(process.argv[1]))" "${{ steps.hash.outputs.hash }}")" tools/test-container`, `docker save` of that tag into `image.tar`, and an explicit `actions/cache/save@v6` step with the same `path` and the same `key`. The combined `actions/cache@` action is not used: with `lookup-only` its post-step saves nothing, so a miss would never be saved.
  - `shard` job: `needs: build-image`, `runs-on: ubuntu-24.04-arm`; remove the `apt-get install zsh` step (the image holds zsh; this covers #4768) and the `actions/setup-node` step (the host's own Node runs `tools/test-container.js`; keep one `setup-node` only if the `runner-node:` line of Task 0 (a) is older than Node 18); restore the image with `actions/cache/restore@v6` (same `path`, key `test-image-${{ needs.build-image.outputs.hash }}`) and, only on `cache-hit == 'true'`, `docker load -i image.tar`, which gives the image the tag `ct-tests-ci:{hash}`. `run` then finds that tag and builds nothing (Task 4's loaded-image branch); a shard that misses the cache loads nothing and `run` builds the image itself, under its own tag, and removes it. The step `run: node tools/test-container.js run -- --shard ${{ matrix.shard }}/${{ strategy.job-total }} | tee "$RUNNER_TEMP/shard-${{ matrix.shard }}.tap"` keeps `shell: bash`; the `env:` block (git identity, `GH_TOKEN`) stays so they are passed by name. `fetch-depth: 0`, the upload step and artifact names stay unchanged.
  - `test` job: byte-for-byte unchanged.
  - Comments that the change would leave false, rewritten in the same commit: `test.yml`'s header (lines 1-13) says each shard runs `npm test -- --shard <i>/<n>`; say instead that each shard runs `node tools/test-container.js run -- --shard <i>/<n>` inside the image built from `tools/test-container/` on an ARM runner, and that `build-image` builds that image once per run and caches it by content hash. In `test-impact-map.yml`, lines 16-17 ("It installs zsh for the same reason test.yml does") and line 78 ("Same step as test.yml.") name a step `test.yml` no longer has: reword both to say this workflow installs zsh on the runner so the zsh cases run, and that `test.yml` gets zsh from the test image. Change no step, trigger, job or key of `test-impact-map.yml`; before committing, `git diff -- .github/workflows/test-impact-map.yml` must show only lines that start with `#` after their indentation, and `grep -rn -F "Same step as test.yml" tests` must print nothing (no test pins the old sentence; it printed nothing when this plan was written).
- [ ] **Step 4: Run** `node tools/run-tests.js tests/verify-scope-declaration.test.js tests/merge-shard-logs.test.js tests/bin-lib/engine/project-card.test.js tests/bin-lib/ci-audit/real-shapes.test.js tests/test-impact-cli.test.js` (the last one reads `test-impact-map.yml`). Expected: PASS. A loaded image carries no build cache, which is why Task 4's `run` uses a loaded `ct-tests-ci:{hash}` image without building; nothing about it is left to Task 7. The `docker save` size and restore-time assumption is still a build-time CI proof (Task 7 Step 3).
- [ ] **Step 5: Commit** `Run CI's test shards inside the test image — #6645`.

### Task 6: Docs

**Files:**
- Modify: `docs/test-container.md`
- Modify: `docs/plugin-structure.md`

- [ ] **Step 1:** Complete `docs/test-container.md`: what the image holds and why (each package against the cause it fixes: init for reaping, `ps`, git version, locale, non-root, `jq`/`gawk`/`zsh`, and `gh`, which the tests call with `GH_TOKEN`: on a Mac the caller sets `GH_TOKEN` for a run whose tests reach GitHub, because the container cannot read the host's `gh` login), `run` (usage, the two `image` lines and that they go to standard error, exit codes, the slot on a Mac), the read-only checkout (why tests that write beside themselves fail under it), the entry process contract (including the trailing line, the `null` `cpu_s` case, why `cpu_s` is the entry's own waited-for children and not the cgroup, and that init-reaped orphans are not counted), the loaded-image branch of `run` and the standard-input pipe `run` holds (and why), the Task 0 fixed-format lines kept verbatim (Task 2's `assertPinned` reads them), the accepted risk (no x86 Linux run before merge; `test-impact-map.yml` still runs it on every push to main), the Task 0 and Task 4 live results.
- [ ] **Step 2:** In `docs/plugin-structure.md`, add `tools/test-container.js` and `tools/test-container/` beside the `merge-shard-logs.js` entry (the `tools/` description paragraph around line 180). Before editing, run `git grep -n -F 'merge-shard-logs' -- docs tests` and open every hit that a test reads (`tests/docs-health-doc-path-prose.test.js`, `tests/verify-local-runs-docs-conformance.test.js` read this doc's prose).
- [ ] **Step 3:** Run `node tools/run-tests.js tests/docs-health-doc-path-prose.test.js tests/verify-local-runs-docs-conformance.test.js`. Expected: PASS. Commit `Document the test image and run — #6645`.

### Task 7: Whole-suite proof

**Files:**
- Waived `tools/run-tests.js`: read only; the runner is not changed, and `CT_TEST_IN_CONTAINER` is read by the routing part.

- [ ] **Step 1: Mac proof (AC4.1, AC4.2).** From a linked worktree: `node tools/test-container.js run -- --full > {scratch}/full.txt 2>&1`, started with `GH_TOKEN` set in that command's environment from `gh auth token` (CI gives the tests `GH_TOKEN`; on the Mac the host's `gh` login lives in the keychain, which the container cannot read; `run` passes the variable by name, so the value never appears in an argument list or in the output file). Expected: exit 0 and a summary with `# fail 0`. Any test failing only there is fixed in the image or the test (never excluded); record the final counts (total, pass, fail, skipped) in `docs/test-container.md` and write the check's result per `_shared/auto-decision-log.md` (AC evidence entry with the exact command shape and counts, full output at `$PIPELINE_RUN_DIR/evidence/test-container-full.txt`).
- [ ] **Step 2: Push the PR; read CI (AC1.1, AC2.1).** `gh pr checks` on the branch, then `gh run view --log` for each shard job. AC1: the `test` job's merged log ends with one summary whose counts are the shards' sums (compare with the sum of the four shard summaries by `grep '^# tests'`). AC2: on a second push that changes nothing under `tools/test-container/`, the shard logs show the image restored from the cache, the first `image` line reading `loaded, not built`, and no `docker build` layer step; and the `build-image` job's log on that second push shows a cache hit and no save (the first push's shows a miss and a save step that ran, which proves the miss is saved).
- [ ] **Step 3: Settle the two spec assumptions.** The whole suite on Node 20 on ARM in the image passes via this PR's own run (a failure is fixed in image or test). `docker save` output fits the cache (10 GB per repository) and restores faster than a build: compare the restore step's seconds with the build step's in the first two runs; if not faster, the shards build from Docker's layer cache and AC2 is reworded to "no layer is rebuilt" in the PR and the doc.
- [ ] **Step 4: AC10.** `node tools/run-tests.js tests/verify-scope-declaration.test.js` passes, and `gh run view {id} --json jobs` lists a job named exactly `test` in `test.yml`.
- [ ] **Step 5:** In the PR description name #4768 as covered and carry the accepted-risk note.

## Spec-coverage map

| Spec item | Where |
|---|---|
| Task 0 (a)-(d) | Task 0 |
| Dockerfile | Task 2 (AC8, AC9) |
| entry.js | Task 3 (AC6.1) |
| image.js | Task 1 (AC7) |
| `run` | Task 4 (AC3, AC5, AC6) |
| test.yml | Task 5 (AC10), Task 7 (AC1, AC2, AC4) |
| docs | Task 6 |

Waived AC1.1: proved by this pull request's own CI run, read in Task 7 Step 2; no unit test can run a GitHub job.
Waived AC2.1: proved by the second push's shard logs, Task 7 Step 2.
Waived AC4.1: a live whole-suite run on the Mac, Task 7 Step 1.
Waived AC4.2: the fix loop of Task 7 Step 1 (an image or test change, never an exclusion).
Waived AC5.1: a live probe with a scratch fixture on the Mac, Task 4 Step 5, because the read-only error comes from Docker's mount.
Waived AC9.1: a live probe inside the built image, Task 2 Step 4; the Dockerfile's pins are unit-tested as AC8.

Acceptance clauses covered by test names: AC3.1-AC3.3, AC6.1-AC6.2, AC7.1-AC7.4, AC8.1-AC8.4, AC10.1 are test names; AC1, AC2, AC4, AC5, AC9 and the criterion-3 `docker images`/`docker ps -a` checks are live proofs in Tasks 4, 7.
