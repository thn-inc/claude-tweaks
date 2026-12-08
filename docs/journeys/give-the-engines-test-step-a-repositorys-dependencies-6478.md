---
files:
  - plugin/engine/examples/project-card.yml
  - plugin/bin/lib/engine/shapes.js
  - plugin/bin/lib/engine/admit.js
  - plugin/bin/lib/engine/test-step.js
  - plugin/bin/lib/engine/worker.js
  - plugin/bin/lib/engine/registry-proxy.js
  - plugin/bin/lib/engine/sandbox.js
  - plugin/bin/lib/engine/run-item.js
  - plugin/bin/lib/engine/step-start.js
  - plugin/bin/lib/engine/resume.js
  - plugin/bin/lib/engine/build.js
  - tools/engine-sandbox-proof.js
  - tools/engine-replay-score/score-item.js
  - docs/engine-setup.md
  - docs/engine-files.md
---

# Give the Engine's Test Step a Repository's Dependencies

**Persona:** a maintainer switching the factory engine on for a repository whose tests need installed packages: a pnpm workspace tested with Vitest, such as Dispatch. Its card stays `engine: off` until the Test step can run those tests.
**Goal:** a Test step that installs the repository's locked dependencies from the npm registry alone, inside a sandbox, and then passes or fails on the item's own tests.
**Entry point:** the repository's project card, its `tests` section, where `tests.affected` already names the affected-test command.
**Success state:** the Build worker can run `tests.affected` on the tests it writes, and an item whose affected unit tests pass gets a passing `test · affected` line, and one whose affected tests fail gets a failing line with the test runner's own assertion. An install that cannot run waits as a setup wait with one line, never as a test failure. `docs/engine-setup.md`'s "A repository's dependencies" section says what the repository must do, and the sandbox proof's `--real-only` run on the repository shows the same pass and fail.

## Steps

### 1. Set `tests.install` on the card
- **URL:** the project card's `tests` section (`plugin/engine/examples/project-card.yml` shows the commented line)
- **Action:** add `install: pnpm install --frozen-lockfile`, or `install: pnpm -C hub install --frozen-lockfile` for a workspace in a subdirectory. Pin the package manager in the repository's `package.json` (`packageManager`), and keep its packages on the npm registry.
- **Should feel:** like one more line under `affected`, checked the same way.
- **Should understand:**
  - The key is optional. A card without it runs Build and Test exactly as before: no install, no proxy, the same sandbox profiles, no `PNPM_HOME` for the Build worker.
  - It takes `tests.affected`'s character rule. Admit refuses anything else with the setup wait `tests.install may hold only letters, digits and ._/:=-, in words one space apart`, so quotes, `&&` and globs never reach `/bin/sh -c`.
  - Only pnpm was measured. npm and yarn get the same sandbox and proxy but are unmeasured.
- **Red flags:**
  - A card with `tests.install` that admit lets through with a quote or `&&` in it.
  - An install that reaches a host other than `registry.npmjs.org`: packages from a git URL or another registry cannot install.

### 2. Prove it on the repository before switching the engine on
- **URL:** `node tools/engine-sandbox-proof.js --real-only --repo {clone} --ref {commit} --install "{tests.install}" --affected "{tests.affected}"` and its last lines
- **Action:** run it on a commit whose affected tests pass, and again on one whose affected tests fail.
- **Should feel:** like the Test step itself, run by hand. The install and the test command go through the same `runInstallCommand` and `runTestCommand` the engine uses.
- **Should understand:**
  - The run prints `install (the given command): {outcome}, exit {n}, {s} s, {admitted} admitted, {refused} refused` and `real test command (the given command): {outcome}, exit {n}, {s} s`.
  - `refused 0` with every admitted request to the registry is the expected install. The report keeps no output, so read a failure's assertion from the engine's own Test step.
  - `--repo` needs `--affected`, and `--ref` defaults to the clone's HEAD.
- **Red flags:**
  - A failing commit that passes because the affected-test command found no changed files.
  - A refused request in an install the lockfile fully describes.

### 3. Read the Build step for an item
- **URL:** the engine's `build · implement` lines, the worker's own tool results in its output, and the item's `workers/` folder while Build runs
- **Action:** let the engine build an item whose criteria need a test the worker writes and runs.
- **Should feel:** like Build on a repository with no dependencies, with the install's time (about 16 to 25 seconds for Dispatch) before the first worker starts.
- **Should understand:**
  - Before the first worker of a Build visit, the engine runs the same card install, in the same install sandbox and proxy, into Build's own `workers/test-packages-{hex}/{store,home}`.
  - Both tries of the visit share that folder. It is removed when the item leaves Build, when a new visit begins (a trip back, a process change), when the working copy is cloned again, and when the engine's pass over the item returns. So a wait between the tries, or a later engine run, installs again.
  - The worker's sandbox reads that home and sets `PNPM_HOME` to it. Its allow list is unchanged, and the user's own `PNPM_HOME` never reaches it.
  - The worker's `<tests.affected> <test file>` runs the file. On Dispatch it gave `Test Files 1 passed (1)`, where before this it exited 126 under the user's own pnpm home. A card whose affected command runs only changed files (`--changed origin/master`) runs nothing until the worker has changed a file.
  - A failed install is a setup wait at `build · implement` with the install's line, and no try is used. An install the runner stops for silence counts as a silence; the second in a row is the silence fault.
- **Red flags:**
  - A Build worker whose test command exits 126 or reads `~/.npmrc` on a card that names `tests.install`.
  - A second try that installs again in the same engine pass, or a `test-packages-*` folder left after Build ends.
  - A failed Build install that uses a try.

### 4. Read the Test step for an item
- **URL:** the engine's `test · affected` line, and the item's `workers/` folder while it runs
- **Action:** let the engine run an item through Test.
- **Should feel:** slower than a test-only step (a cold install every run, 24 to 25 seconds for Dispatch), and otherwise the same.
- **Should understand:**
  - The install runs on the committed tree, in an install sandbox: the test command's sandbox plus writes to the run's own package store and package-manager home and to pnpm's lock folders under `/private/tmp`, and outbound only to an in-process proxy that admits `registry.npmjs.org:443` alone.
  - Each Test step gets its own `workers/test-packages-{hex}/{store,home}`, removed after the test command. A build script cannot leave an altered package or package manager for a later item.
  - After the install, the engine puts the committed tree back, then runs `tests.affected` with only the package-manager home added to its reads (`PNPM_HOME`).
- **Red flags:**
  - A `test-packages-*` folder left in `workers/` after a step that ended normally.
  - A test command that can reach the network or the registry.

### 5. When the install does not pass
- **URL:** the engine's waiting line, `waiting (setup): …`, and the item's event log
- **Action:** read the line, fix the cause (a lockfile out of date, a package off the registry), and let the engine try again.
- **Should feel:** like a setup problem, not a failed item.
- **Should understand:**
  - An install that exits non-zero or cannot start is a setup wait with one line: `the install command failed ({exit n | signal s | launch error}): {its last output line}`. It is never reported as a test failure.
  - A stopped install is interrupted.
  - The quoted output line is redacted before it reaches the waiting event, and withheld whole when a credential is still left in it after redaction.
  - When the working copy cannot be put back at the committed tree after a stopped install, the stop's detail says so. The stop is still a stop, not a setup wait.
  - An install that moves HEAD or the index is a `tree-moved` fault, and the item stays at its checkpoint.
- **Red flags:**
  - An install failure that sends the item back to Build.
  - A waiting line that shows a path on this machine in the event (the event hides the engine folder; the line for the person may show it).

## Origin
- Created during the build of #6478 (run `2026-12-04T184907-spec-6478`). The measured choice was to install as an engine step in its own sandbox (candidate A), not to open a read-only shared store to the test command (candidate B, refused: pnpm 12 writes its store's `index.db` and lock folders).
- The store-tampering check found that pnpm does not detect an altered package in its store's `dir-clone-cache/`, nor an altered pinned pnpm in its home, so both are per Test step.
- Extended during the build of #6705 (run `2026-12-05T222247-spec-6705`): Build runs the same install before its first worker, and the worker's sandbox reads the home with `PNPM_HOME` set (step 3). The sandbox proof gained a `workerWithHome` leg; its 24 rows were all blocked.
- Related: `prove-the-engine-sandbox-again-6383.md` (the proof's install and with-home legs), `keep-loopback-suites-out-of-the-engines-test-step-6453.md` (what `tests.affected` leaves out) and `set-up-the-engines-first-repository-6389.md`.
