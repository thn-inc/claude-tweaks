---
files:
  - plugin/bin/lib/engine/sandbox-check.js
  - plugin/bin/engine.js
  - plugin/bin/lib/engine/worker.js
  - plugin/bin/lib/verify/extract.js
  - tools/engine-test-step-ci.js
---

# Check a Change Under the Engine Sandbox Before Merging

**Persona:** the maintainer of a repository the engine builds in, or another repository's workflow author, on a Mac with a checkout whose change is committed and about to merge.
**Goal:** know, before the merge, whether the change still passes the engine's Test step under the engine's test sandbox, and which tests would stop it.
**Entry point:** a terminal at the checkout root, running `node plugin/bin/engine.js sandbox`, with `--last-green {release}` when the last green run's engine release is known.
**Success state:** the verdict line reads `engine sandbox (macOS) · engine {release} - passed` and the command exits 0, with no guard-miss line printed.

## Steps

### 1. Run the command — `engine sandbox`
- **URL:** `node plugin/bin/engine.js sandbox [--last-green {release}] [--command {cmd}] [--log {file}]` from the checkout root; needs no engine folder, hub or GitHub call
- **Action:** commit the change, then run the command. It clones HEAD standalone into a temporary folder as long as an engine item's and runs the project card's `tests.baseline` (or `--command`) through the engine's Test step, using the same runners the engine's worker runs.
- **Should feel:** like running the engine's own Test step on demand: the whole test set runs and nothing in the checkout is written. Nothing is printed until the run and any reruns end; the verdict line comes first, and the test command's own output is kept only in the `--log` file.
- **Should understand:** uncommitted edits are not tested; run from a folder under the checkout root, it still clones the whole checkout (the top folder git names); paths in the output read `<clone>`, `<checkout>` and `~`; the temporary folder is gone when the command ends.
- **Red flags:** `usage: engine sandbox [--last-green <release>] [--command <cmd>] [--log <file>]` (exit 2) for a mistyped flag; `engine sandbox: the project card cannot be read: …` (exit 2) even with `--command`.

### 2. Read the verdict and release lines
- **Action:** read the first two printed lines.
- **Should feel:** settled in two lines. The first reads `engine sandbox (macOS) · engine {release} - passed` or `- failed`; the second is one of `{branch} has no earlier green run of this check`, `…last green run of this check used engine {release}, the same release`, or `…used engine {release}: the release changed since, and may be the cause`.
- **Should understand:** the release line is information only and never changes the exit code; a changed release is a lead when a failure looks unrelated to the change.
- **Red flags:** a `failed` verdict with only guard-miss lines under it (every test passed; the miss alone failed the run); `the command passed but its output reports failing tests` under a `failed` verdict means the test command hid its own failures.

### 3. On failure, read the lists
- **Action:** read the lists under the release line. When the output is `node --test` output (TAP or spec) the failing tests are named, at most ten to a list, each as file, test name and first failure line; `--log {file}` keeps the full output.
- **Should feel:** like the failure is already sorted. When the card's `tests.affected` takes files, each failing file was run once more outside the sandbox, so every test sits under exactly one heading: `N tests pass in the ordinary test job and fail under the engine's test sandbox:` (the sandbox is the cause), `N tests fail outside the sandbox too:` (the change is the cause), or `N tests could not be run again outside the sandbox:`. When it takes none, they sit under one heading, `N tests fail under the engine's test sandbox:`.
- **Should understand:** other output is not named; the command prints its last twenty lines after `the command's output is not node --test output`, and after `the engine cannot name the failing tests in the command's node --test output` when the output is `node --test` output but names no failing test. A file name with a glob character is never run again; a test whose rerun failed shows why after its failure line, as `(rerun failed: …)`.
- **Red flags:** every failing test under `could not be run again`; `(the output was cut)`; a list with `... N more`.

### 4. Act on the hint and the guard lines
- **Action:** read the hint under the lists, `Merged, this change would stop the engine's Test step in this repository.`, and any guard-miss lines: `{path} is not in merge-sensitive-paths: a change to it would merge unread`, `{path} is not on the project card's guarded list: …`, or `{path} is not in the checkout: …`.
- **Should feel:** actionable. The hint names the guarded list file that holds the suites the sandbox cannot run, and says the maintainer reads a change to it before it merges; each guard-miss line names one path and the list it is missing from.
- **Should understand:** a guard miss fails the run even when every test passed, because an unguarded exclusion list could be edited to skip tests unread.
- **Red flags:** a hint that names no file (the card's test commands name no `--exclude-from` list, so the fix is in the test).

### 5. Read the exit code
- **Action:** check `echo $?`, or read the CI step the wrapper `tools/engine-test-step-ci.js` runs, which prints `engine-test-step: running engine sandbox in {working copy}` and then the command's output unchanged.
- **Should feel:** unambiguous. 0 means the tests passed and the guard check held; 1 means a test failed, a signal interrupted the run (`engine sandbox: the run was interrupted: {reason}`), or a guard check missed; 2 means nothing was verdict-worthy.
- **Should understand:** exit 2 lines are `engine sandbox: the engine's test sandbox exists on macOS only`, `engine sandbox: the test sandbox could not start on this machine: …`, `engine sandbox: the tests could not be run: …`, and `the log file could not be written` or `the temporary tree could not be removed` after a pass; none says the change is bad or good.
- **Red flags:** exit 2 on a Mac whose sandbox should start (the launch detail names why); an interrupted run read as a pass.

## Origin

- Created during the build of #7003 (run `2026-12-12T194010-spec-7003`), which added the `engine sandbox` command, moving the check out of `tools/engine-test-step-ci.js` (#6946) into `plugin/bin/lib/engine/sandbox-check.js`.
