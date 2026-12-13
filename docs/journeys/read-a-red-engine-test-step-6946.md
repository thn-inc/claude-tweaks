---
files:
  - tools/engine-test-step-ci.js
  - plugin/bin/lib/engine/sandbox-check.js
  - .github/workflows/engine-test-step.yml
  - .claude-tweaks/project-card.yml
  - plugin/bin/lib/engine/worker.js
  - plugin/bin/lib/engine/sandbox.js
---

# Read a Red engine-test-step Check and Reproduce It

**Persona:** a maintainer whose pull request went green in `test.yml` but shows `engine-test-step` red, and who must decide whether the change breaks the engine's Test step before merging it.
**Goal:** know which tests fail only under the engine's sandbox at the engine's path length, reproduce them on a Mac, and push a fix that turns the check green.
**Entry point:** the pull request's checks list, the `engine Test step (macos-latest)` job of the `engine-test-step` workflow.
**Success state:** `engine-test-step` is green on the pull request's final head, and after the tool's one line, `engine-test-step: running engine sandbox in {working copy}`, the job log's verdict line reads `engine sandbox (macOS) · engine {release} - passed`.

## Steps

### 1. Open the red job's log — `engine-test-step` on the pull request
- **URL:** the pull request's Checks tab, job `engine Test step (macos-latest)`, step running `node tools/engine-test-step-ci.js --log "$RUNNER_TEMP/engine-test-step.log"`
- **Action:** read the top of the step's output, then its last lines.
- **Should feel:** like the verdict is already named. The tool's one line (`engine-test-step: running engine sandbox in {working copy}`, printed once the clone exists and before the run) is followed by the command's verdict line, `engine sandbox (macOS) · engine {release} - failed`, the release line, and the failing tests sorted into lists: `N tests pass in the ordinary test job and fail under the engine's test sandbox:` names the tests that fail only under the sandbox, `N tests fail outside the sandbox too:` the ones the change breaks anywhere. The test output itself is in the log artifact.
- **Should understand:**
  - The verdict line names the engine release the check ran; the release line under it compares that release with the default branch's last green run.
  - Exit 1 is a test verdict: the command failed, was interrupted, passed while its totals line reported failures, or a guard-check line names a path missing from `merge-sensitive-paths` or the card's guarded list. Exit 2 is a setup fault: no sandbox, a launch error, a clone that failed, a card that is missing or invalid, or an unwritable log or temp tree after a pass. Its reason is the `engine sandbox: …` line.
  - The loopback and setuid-`ps` suites the card excludes are not run here; `test.yml` runs them.
- **Red flags:** a failed verdict with no named tests under it, only `the tests fail under the engine's test sandbox` and the output's last 20 lines (the output named no failing test; read the log artifact); the working copy in the tool's line is not under `/tmp` (the temp root fell back to `os.tmpdir()`, so the item folder is longer than the engine's 71); a log that ends at the `running` line (the step was cancelled or timed out before the command ended, and nothing else is printed until it ends).

### 2. Download the full log — the `engine-test-step-log` artifact
- **URL:** the workflow run's Artifacts section, `engine-test-step-log`
- **Action:** download it when the step output was cut, and search it for the failing test's name.
- **Should feel:** complete. The artifact is uploaded whatever the outcome, cancelled runs aside.
- **Should understand:** every push to the pull request cancels the run in progress, so read the run on the final head.
- **Red flags:** no artifact on a run that reached the test step.

### 3. Reproduce on a Mac — `tools/engine-test-step-ci.js`
- **URL:** `node tools/engine-test-step-ci.js --log {file}` from the checkout, or `--command "node --test {test-file}"` to run one file
- **Action:** commit the change first, then run the tool. It clones the checkout's HEAD standalone into an engine-length item folder under `/tmp` and runs the card's `tests.baseline` (or the given command) through the engine's Test step, the module `engine sandbox` runs.
- **Should feel:** like running the engine's own Test step on demand: the same profile, the same reduced environment, the same folder length.
- **Should understand:** uncommitted edits are not tested (the clone is detached at the checkout's HEAD); a linked worktree is never used, because its gitfile points outside the profile.
- **Red flags:** exit 2 with `engine sandbox: the engine's test sandbox exists on macOS only` or `engine sandbox: the test sandbox could not start on this machine: …`; a reproduction that passes while CI failed (compare the commit each run cloned and the working copy paths).

### 4. Fix and push — the pull request's branch
- **URL:** the pull request after the push
- **Action:** fix the test or the code, push, and wait for `engine-test-step` on the new head.
- **Should feel:** settled. The check that caught it now passes for the same reason the engine will.
- **Red flags:** a fix that only skips the failing test under the sandbox without saying why.

## Origin

- Created during the build of #6946 (run `2026-12-12T111955-spec-6946`), which added `tools/engine-test-step-ci.js` and the `engine-test-step` workflow. A local run at `e973733` (item folder 114 characters) failed on #6988's four `end.test.js` tests, two path-length tests in `tests/bin-lib/test-runs/path.test.js` and one conformance test; the temp root then moved under `/tmp` so the folder is the engine's 71.
