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
  - tools/engine-sandbox-proof.js
  - docs/engine-setup.md
---

# Give the Engine's Test Step a Repository's Dependencies

**Persona:** a maintainer switching the factory engine on for a repository whose tests need installed packages: a pnpm workspace tested with Vitest, such as Dispatch. Its card stays `engine: off` until the Test step can run those tests.
**Goal:** a Test step that installs the repository's locked dependencies from the npm registry alone, inside a sandbox, and then passes or fails on the item's own tests.
**Entry point:** the repository's project card, its `tests` section, where `tests.affected` already names the affected-test command.
**Success state:** an item whose affected unit tests pass gets a passing `test · affected` line, and one whose affected tests fail gets a failing line with the test runner's own assertion. An install that cannot run waits as a setup wait with one line, never as a test failure. `docs/engine-setup.md`'s "A repository's dependencies" section says what the repository must do, and the sandbox proof's `--real-only` run on the repository shows the same pass and fail.

## Steps

### 1. Set `tests.install` on the card
- **URL:** the project card's `tests` section (`plugin/engine/examples/project-card.yml` shows the commented line)
- **Action:** add `install: pnpm install --frozen-lockfile`, or `install: pnpm -C hub install --frozen-lockfile` for a workspace in a subdirectory. Pin the package manager in the repository's `package.json` (`packageManager`), and keep its packages on the npm registry.
- **Should feel:** like one more line under `affected`, checked the same way.
- **Should understand:**
  - The key is optional. A card without it runs the Test step exactly as before: no install, no proxy, the same sandbox profile.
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

### 3. Read the Test step for an item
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

### 4. When the install does not pass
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
- Related: `prove-the-engine-sandbox-again-6383.md` (the proof's install and with-home legs), `keep-loopback-suites-out-of-the-engines-test-step-6453.md` (what `tests.affected` leaves out) and `set-up-the-engines-first-repository-6389.md`.
