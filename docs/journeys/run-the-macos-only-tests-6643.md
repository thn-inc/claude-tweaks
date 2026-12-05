---
files:
  - tools/run-tests.js
  - .claude-tweaks/verify-scope.json
  - package.json
  - tests/macos-only-tests-conformance.test.js
  - tests/helpers/macos-only-forms.js
---

# Run the macOS-only Tests as Their Own Suite

**Persona:** The claude-tweaks maintainer on their Mac, about to move local test runs into a Linux container (#6606). They need every test that only means something on macOS to be separable by file name, so no run of the ordinary suite ever depends on the host being a Mac.
**Goal:** Run the macOS-only tests on purpose, see every other run leave them out and say so, and be stopped when a new macOS-only test is written in an ordinary file.
**Entry point:** `npm run test:macos` (that is, `node tools/run-tests.js --macos`).
**Success state:** On the Mac, `npm run test:macos` runs exactly the `*.macos.test.js` files (today `tests/lib.macos.test.js` and `tests/bin-lib/engine/worker.macos.test.js`, 10 tests) and exits with their code; elsewhere it prints `run-tests.js: the macos suite runs only on macOS — nothing to run` and exits 0.

## Steps

### 1. Run the macos suite — terminal
- **Action:** Run `npm run test:macos`. Node test flags pass through (`npm run test:macos -- --test-name-pattern=sandbox`).
- **Expect:** On macOS the runner lists the `*.macos.test.js` files under the test roots and runs them with an explicit list. On any other platform it starts no test process, prints the nothing-to-run line and exits 0. On macOS with no such file it refuses with exit 1 (`found zero *.macos.test.js files`) rather than running nothing quietly. Combining `--macos` with `--full`, `--shard`, `--record-durations`, `--exclude-from` or any file, root or `--files-from` operand is a one-line usage error.
- **Should feel:** One deliberate command with a short, honest answer on every platform.
- **Red flags:** `node --test` started with no files; a Linux run that executes a macOS test; an ordinary test file in the run.

### 2. Run anything else — terminal
- **Action:** Run `npm test -- --full`, a bare `npm test`, a `--files-from` list, or name an ordinary file beside a macOS-only one.
- **Expect:** The macOS-only files are left out and one line says so: `` run-tests.js: left out {n} macOS-only file{s} — `npm run test:macos` runs the macos suite ``. A `--files-from` list that held only macOS-only files prints that line and exits 0 without starting a test process. A bare run whose impact selection held a macOS-only file names `macos` among the suites it selected but does not run. Naming only macOS-only files runs them on macOS (nothing-to-run elsewhere). On win32 the root globs use `!(*.macos).test.js`.
- **Should feel:** Quiet and predictable — the left-out count is visible, nothing disappears without a line.
- **Red flags:** A macOS-only file in a `--full` run's TAP output; the left-out line printed twice or with a wrong count; the zero-files error on a list that held only macOS-only files.

### 3. Let verify run it — pipeline
- **Action:** Change a `*.macos.test.js` file (or `tools/run-tests.js`) and let a pipeline's `verify.js` run.
- **Expect:** `report.json` lists `macos` as its own check beside `tests` (and `journeys` when selected), with its own verdict. Off macOS that check passes with the nothing-to-run line in its log and no test output. A `plugin/**`-only change does not select `macos` today (impact rules select only the `tests` suite; deferred in the #6643 build's ruling R15), so the macOS release check is the net for those.
- **Should feel:** The suite is a first-class check, not a hidden skip.
- **Red flags:** The `tests` check running a `*.macos.test.js` file; `macos` run twice in one verify.

### 4. Write a new macOS-only test — editor
- **Action:** Add a test with `{ skip: process.platform !== 'darwin' }` (or a `DARWIN` constant, `t.skip` / an early return at the top of the body under that condition, a `describe`/`suite`-level skip) to an ordinary `*.test.js` file.
- **Expect:** `tests/macos-only-tests-conformance.test.js` fails naming `{file}:{line}`, the form, and the `*.macos.test.js` file to move it to. A test that only branches on the platform and still asserts everywhere is not flagged.
- **Should feel:** A precise pointer, not a lecture: move the test, done.
- **Red flags:** A platform-branching test flagged; a skip that runs only on macOS (`!== 'darwin' ? false : '…'`) flagged.

## Origin
- Created during the build of #6643 (order #6606, scene 4 and scene 10 step 1 of its storyboard).
