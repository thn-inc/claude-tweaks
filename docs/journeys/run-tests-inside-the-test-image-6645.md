---
files:
  - tools/test-container.js
  - tools/test-container/Dockerfile
  - tools/test-container/entry.js
  - tools/test-container/image.js
  - docs/test-container.md
  - tests/test-container-run.test.js
  - tests/test-container-image.test.js
---

# Run Tests Inside the Test Image

**Persona:** The claude-tweaks maintainer on their Mac with Docker Desktop running, who either wants to reproduce a failure that shows only in CI, or has just edited `tools/test-container/` and needs to know the suite still passes in the image before pushing.
**Goal:** Run chosen test files, or the whole suite, in the same Linux image CI uses, from the checkout they are working in, and have nothing left behind afterwards.
**Entry point:** `node tools/test-container.js run <test file>…` or `node tools/test-container.js run -- <runner flags>`, from the main checkout or a linked worktree under it.
**Success state:** The run prints the test runner's own output, exits with the runner's exit code, and frames it with two `image` lines on standard error (`built from this worktree's tools/test-container/ ({hash}), {time}` before, `{hash} removed` after). Afterwards `docker images` shows no `ct-tests-run` image of this run and `docker ps -a` no container it started.

## Steps

### 1. Run a few files — terminal
- **Action:** From a worktree, run `node tools/test-container.js run tests/statusline.test.js` (several files may follow).
- **Expect:** `image      built from this worktree's tools/test-container/ ({hash}), {seconds}s` on standard error, then the runner's TAP output, then `image      {hash} removed`. The exit code is the runner's. The first build compiles git (about a minute and a half on a CI runner); later builds reuse Docker's layers and take seconds. The tests read the worktree's files from disk, uncommitted changes included.
- **Should feel:** Like running the file on the host, with one line before and one after saying which image ran it.
- **Red flags:** An `image` line on standard output; an exit code of 0 when a test failed; an image tagged `ct-tests-run:…` still listed after the run.

### 2. Run the whole suite — terminal
- **Action:** Run `GH_TOKEN="$(gh auth token)" node tools/test-container.js run -- --full`. Runner flags follow a leading `--` and go to `tools/run-tests.js` unchanged (`--shard 2/4` works the same way).
- **Expect:** On a Mac the run takes a suite slot like any local test run and may print a wait line first; then the image line, the suite's output, a summary with `# fail 0`, and the removal line. `GH_TOKEN` is passed into the container by name because the container cannot read the host's `gh` login, so tests that call the real `gh` have no other way to authenticate.
- **Should feel:** One command that gives CI's verdict on this machine, in minutes.
- **Red flags:** A token value visible in the command's output or in a process listing (`ps`): the variable is passed by name, so its value exists only inside the running container, where `docker inspect` shows it while the run lasts; the suite passing here while the same commit's shards fail in CI, or the reverse.

### 3. Hit the read-only checkout — terminal
- **Action:** Run a test that writes a file beside itself or elsewhere in the checkout.
- **Expect:** The write fails with a read-only file system error (`EROFS`), because the main checkout is mounted read-only; the same test passes on the host. A test must write under the temporary directory (`tests/helpers/tmp-dir.js`'s `scratchDir`).
- **Should feel:** A clear, immediate failure that names the write, not a mystery.
- **Red flags:** A file created in the checkout by a container run.

### 4. Mix the forms or run from the wrong place — terminal
- **Action:** Run `node tools/test-container.js run tests/a.test.js --full`, or `run` with nothing after it, or `run` from a clone outside the repository's main checkout, or with Docker not installed or not running.
- **Expect:** A usage error prints `test-container.js: {reason}` and the usage lines (one per form of the tool, the lifecycle commands of `switch-a-mac-to-the-linux-test-container-6646.md` included), exit 2. Outside the main checkout: `test-container.js: this checkout is outside the repository's main checkout — nothing run`, exit 2. Without Docker: `test-container.js: docker is not installed or not on PATH — nothing run`, exit 1, before any suite slot is taken. With Docker installed but not running: `test-container.js: docker cannot list images ({reason}) — nothing run`, exit 1, also before any slot.
- **Should feel:** Told what is wrong in one line, with nothing started.
- **Red flags:** A slot wait before either Docker line; a container started for a mixed form.

### 5. Stop a run — terminal
- **Action:** Press Ctrl-C during the build or while the tests run, or kill the `run` process.
- **Expect:** Ctrl-C exits 130 (SIGTERM 143), removes the image and releases the slot; a build cut off before its image existed prints no removal line. Killing `run` with `SIGKILL` during the build ends `docker build` within a second or two; while the tests run it closes the container's standard input, the entry process stops its whole process group, and the container is gone within seconds; the image that run left is removed by the next `run`, which sweeps images whose process is no longer alive.
- **Should feel:** Safe to interrupt at any moment.
- **Red flags:** A container still listed by `docker ps` ten seconds after the kill; a `could not be removed: … No such image` line after Ctrl-C during a build.

### 6. Change the image — editor, then terminal
- **Action:** Edit `tools/test-container/Dockerfile` (a package, a pinned version and its checksum), update the matching fixed-format line in `docs/test-container.md`, then run `node tools/run-tests.js tests/test-container-image.test.js` and step 2's whole-suite run. A change to `tools/test-container.js` or `entry.js` runs `tests/test-container-run.test.js` instead, which pins `run`'s and the entry's behavior (steps 1, 4 and 5) against a fake `docker`.
- **Expect:** The pinning test fails until the Dockerfile and the doc agree (digest on `FROM`, every apt install from the dated snapshot, each download tied to its checksum, the last `USER` not root). The next `run` prints a new hash and rebuilds. After a push, the pull request's `build-image` job misses the cache once, builds and saves the new image, and the shards print `loaded, not built` (`ci-test-gate.md`).
- **Should feel:** Guarded: an unpinned change is caught by a test before it reaches CI.
- **Red flags:** A green pinning test after a checksum line was removed; a shard log that shows a build although `build-image` saved the image.

## Origin
- Created during the build of #6645 (run `2026-12-05T192059-spec-6645`), the part of order #6642 that adds the test image and moves CI's shards into it. Live results for steps 1, 2, 3 and 5 are recorded in `docs/test-container.md` under "Live checks".
- Related: `ci-test-gate.md` (the same image in CI), `run-several-test-files-through-the-runner-5547.md` (the runner `run` starts inside the container), `queue-verify-runs-behind-a-machine-wide-slot-5119.md` (the suite slot), `run-the-macos-only-tests-6643.md` (the tests that stay on the Mac).
