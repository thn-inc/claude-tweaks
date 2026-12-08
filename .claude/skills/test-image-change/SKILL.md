---
name: test-image-change
description: Use when changing the Linux test image or its runner in this repo - `tools/test-container/Dockerfile` (a base digest, a Debian snapshot date, a git, gh or jq version or checksum, a new tool a skipped test needs), `tools/test-container/image.js` or `entry.js`, `tools/test-container.js`, `.github/actions/test-image/action.yml`, or `test-image.yml`. Covers the pinned places that must move together, the content hash and what CI must show after a change, the live checks a change owes, and the streaming docker runner whose child must not outlive a killed parent. Keywords - test image, test container, Dockerfile pin, ARG, sha256, assertPinned, fixed-format results, content hash, ct-tests-ci, loaded, not built, build-image, test-image.yml, Live checks, STREAM_WRAPPER, streamToStderr, ppid.
---

# Test image change

## Overview

`test.yml`'s four shards run inside the image built from `tools/test-container/`, cached by a content hash of that directory. A version or checksum lives in several places at once, and the test that ties them together fails only when they disagree. A change that edits one place and not the others is red in `tests/test-container-image.test.js`; a change that edits all of them but skips the live checks ships an image nobody ran the suite in. Full description: `docs/test-container.md`.

## Key Patterns

### Move the pinned places together

A version or checksum change edits, in one commit:

- the `ARG` pins in `tools/test-container/Dockerfile` (`GIT_VERSION`/`GIT_SHA256`, `GH_VERSION`/`GH_SHA256_ARM64`/`GH_SHA256_AMD64`, `JQ_VERSION`/`JQ_SHA256_*`, the `FROM ...@sha256:` digest, the dated `snapshot.debian.org` URLs);
- the matching lines under `docs/test-container.md`'s "Fixed-format results" (`git-version:`, `git-sha256:`, `gh-sha256-arm64:` and the others), which `assertPinned` reads as the expected values;
- the image table in "What the image holds, and why", when the reason for a version changes.

`assertPinned` in `tests/test-container-image.test.js` checks the Dockerfile against the doc. A new pinned fact gets a check there and a test that makes exactly one mutation of the Dockerfile (`mutated(...)`) and asserts that check alone fires, so each fact is shown to be pinned rather than passing alongside another check.

### The content hash decides what CI builds

`contentHash` in `tools/test-container/image.js` hashes every file under `tools/test-container/` (path, executable bit, length, bytes), so any edit there, a comment or a stray `.DS_Store` included, is a new image. CI's `build-image` job (`.github/actions/test-image/action.yml`) misses, builds and saves once under `test-image-{hash}`; every shard then loads it. After pushing such a change, read the shard logs for `image      {hash} loaded, not built` with the new hash, not just a green check: a shard that printed `built from this worktree's tools/test-container/` built its own image and the cache did not serve it. A change outside the directory must show `Cache hit` in `build-image` and no build.

### A change owes live checks, recorded in the doc

Unit tests do not run the image. Before merge, record under `docs/test-container.md`'s "Live checks":

- the in-image probe on the final image (`docker run --rm <tag> sh -c '...'` for each tool's version, the locale, the uid), re-run after the last Dockerfile edit, since an earlier build no longer proves the final one;
- a whole-suite run inside the container, with its summary lines (`# tests`, `# pass`, `# fail`);
- the CI run ids that showed the miss-build-save and then `loaded, not built`.

`test-image.yml` triggers only on `main`; prove a change to it before merge with a `ci-probe/` branch (`post-merge-workflow-live-probe`).

### The streaming docker runner keeps a bounded tail and dies with its parent

`makeDocker` with `streamToStderr: true` runs `STREAM_WRAPPER` (`tools/test-container/image.js`) through a synchronous spawn: the wrapper streams docker's output live to standard error and prints only the last `STDERR_TAIL_BYTES` of docker's stderr on its own stdout, which `spawnSync` alone cannot do (it either captures everything or streams nothing). Cut the tail by bytes, never characters.

A child started through a synchronous spawn is not told when its parent is killed with SIGKILL: no handler runs and no pipe it holds closes. The wrapper keeps `process.ppid` at start and checks it on an unref'd one-second interval; when it changes, it kills docker with SIGKILL and exits 1. Its test is a real-process one: a driver script calls `build` with a fake `docker` on `PATH` that records its pid and stays alive, the test kills the driver with SIGKILL and asserts the fake is gone within 5 seconds (`tests/test-container-image.test.js`, "a SIGKILL of the process running a build ..."). Show it red with the watch removed before trusting it (#6645).

### Real-process tests of the CLI run in a fixture checkout

`tools/test-container.js` refuses some checkout layouts, so its real-process tests give it a scratch repository as `cwd` (`makeFixtureCheckout` in `tests/test-container-run.test.js`; `git-ground-truth-test-env`).

### Stop signals around a synchronous wait, and a client a signal ends with exit 0

`withStopSignals` in `tools/test-container.js` installs `SIGINT` and `SIGTERM` handlers that abort the command. No handler runs while the main thread is blocked: `takeSlot` waits for a suite slot with `Atomics.wait`, so in #6646 a Ctrl-C during `on`'s slot wait did nothing until a review caught it. `proofRun` therefore calls `stops.suspend()` for the wait, so the signal's default action ends the process, and `stops.resume()` after it. A synchronous wait added under these handlers does the same.

A `docker exec -i` client stopped by `SIGTERM` exits 0 (Docker 29.9.3, recorded under `docs/test-container.md`'s Live checks), so exit 0 does not show the suite ran to its end. `on`'s proof in `tools/test-container-lifecycle.js` passes only when the client's code is 0 and `failed`, read from the suite's own `# fail N` line in the last 8 KB of output, is 0; no summary is a failed proof. A new check of a run inside the container reads the summary too, never the exit code alone.

## Anti-Patterns

| Pattern | Why It Fails in This Project |
|---|---|
| Bumping an `ARG` without the fixed-format line | `assertPinned` reads the doc as the expected value and fails the pin test |
| A new pin check tested only by the whole-file pass | Nothing shows the check fires on its own fact; it may pass beside another check |
| Reading a green shard as proof the cache served the image | A shard that built its own image is also green; only `loaded, not built` with the new hash shows the cache worked |
| Recording the in-image probe from an earlier build | Later Dockerfile edits (a moved prefix, an added tool) are not covered; #6645 re-ran it on the final image |
| A plain `spawnSync('docker', ...)` for a long build | Either output is captured and invisible until the end, or streamed with no tail for the error message; a killed parent also leaves docker running |
| Reading a `docker exec` client's exit 0 as a finished run | A client stopped by a signal also exits 0; only the suite's `# fail 0` summary shows the run ended by itself |

## Reference

- Code: `tools/test-container/Dockerfile`, `tools/test-container/image.js` (`contentHash`, `makeDocker`, `STREAM_WRAPPER`, `ciTag`), `tools/test-container/entry.js`, `tools/test-container.js`
- CI: `.github/actions/test-image/action.yml`, `.github/workflows/test.yml` (`build-image`), `.github/workflows/test-image.yml`
- Tests: `tests/test-container-image.test.js` (`assertPinned`, `mutated`), `tests/test-container-run.test.js`, `tests/helpers/fake-docker.js`
- Docs: `docs/test-container.md`
- Related skills: `post-merge-workflow-live-probe`, `git-ground-truth-test-env`, `windows-checkout-test-parity`
