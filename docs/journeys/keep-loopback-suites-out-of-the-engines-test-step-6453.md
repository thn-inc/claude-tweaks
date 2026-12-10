---
files:
  - .claude-tweaks/project-card.yml
  - tests/loopback-suites.txt
  - tests/engine-loopback-list.test.js
  - tests/sandbox-refused-suites.txt
  - tests/engine-refused-list.test.js
  - tests/helpers/lane-fixture.js
  - tools/run-tests.js
  - plugin/bin/lib/engine/sandbox.js
  - docs/engine-setup-measurements.md
---

# Keep Loopback Suites Out of the Engine's Test Step

**Persona:** a claude-tweaks maintainer whose factory engine builds items in this repository on their Mac. The engine's Test step runs the project card's `tests.affected` command inside the sandbox, which keeps loopback closed.
**Goal:** a Test step whose failures are about the item, never about a suite that needs to open a local port or the real `ps`, and lists of left-out suites that cannot quietly grow.
**Entry point:** `.claude-tweaks/project-card.yml`'s `tests.affected` line, `npm test -- --exclude-from tests/loopback-suites.txt --exclude-from tests/sandbox-refused-suites.txt`, as the engine runs it for an item.
**Success state:** the engine's `test · affected` line reflects the item's own tests. Each of the 9 loopback suites is named in `tests/loopback-suites.txt` with the reason it listens, and `tests/engine-loopback-list.test.js` goes red for an entry that does not open loopback. The five suites that need the real `ps` are named in `tests/sandbox-refused-suites.txt`, checked by `tests/engine-refused-list.test.js`. On a commit with no item change the command passes, as `docs/engine-setup-measurements.md` records.

## Steps

### 1. Read the engine's Test step for an item
- **URL:** the engine's `test · affected` line, and the item's folder `workers/test-{tag}/` while it runs
- **Action:** let the engine run an item through Test, or run the card's command yourself with `npm test -- --exclude-from tests/loopback-suites.txt --exclude-from tests/sandbox-refused-suites.txt`.
- **Should feel:** like the item's own result. A run with nothing left after exclusion ends with `— nothing left to run` and exit 0, not an error.
- **Should understand:**
  - The test command runs with `HOME` set to `home` under its private temp dir, and with git's global and system config off (`GIT_CONFIG_GLOBAL=/dev/null`, `GIT_CONFIG_NOSYSTEM=1`). A test that runs `git init` in its temp dir no longer reads `~/.gitconfig`, which the sandbox denies.
  - The listed suites are left out after the run picks its files, whichever way it picked them: impact selection, `--full`, `--files-from` or explicit operands.
  - A whole-suite run passes under the sandbox. `docs/engine-setup-measurements.md`'s "The real `npm test`" records the counts and, for each file that once failed, its traced cause and what became of it.
- **Red flags:**
  - A Test step failure from `EPERM` on `listen` or `connect` to `127.0.0.1`: a loopback suite is missing from the list.
  - `unable to access '…/.gitconfig': Operation not permitted` in a test's output.

### 2. Add a suite that listens on a port
- **URL:** `tests/loopback-suites.txt`
- **Action:** add the file's repo path on its own line, under a `# listens via {module}` comment naming the module that opens the port.
- **Should feel:** small and checked. One line plus its reason.
- **Should understand:**
  - `tests/engine-loopback-list.test.js` accepts an entry only when it opens loopback. The call can be in the test file itself, in a helper it requires, or in the module the comment names. That module counts only when the test mentions it by its repo path or by its file name with extension.
  - The same test fails when the project card stops naming the list.
- **Red flags:**
  - An entry added to get a failing non-loopback suite out of the way. The list check should refuse it.
  - A blank or misspelled path. The runner exits 1 naming the bad line rather than running everything.

### 3. Add a suite that needs what the sandbox refuses to start
- **URL:** `tests/sandbox-refused-suites.txt`
- **Action:** after tracing the failure to the sandbox refusing a program on purpose (today: the setuid-root `ps`), add the file's repo path on its own line, under a `# refused: setuid ps — {which test, and what the sandbox refuses}` comment.
- **Should feel:** earned, not easy. A test bug is fixed; only a traced refusal is listed.
- **Should understand:**
  - `tests/engine-refused-list.test.js` accepts an entry only when the file exists, the comment right above it names a known cause, and the suite's code calls `pidStartTime(process.pid)` from the process probe, starts `ps` itself, calls the lane's `claimShell`/`acquireShell` with no `listProcesses`, or calls the lane's `findHoldingEntry` with no `listProcesses`; either falls back to the real process list.
  - The same test pins the list to its five entries, so a sixth one is a deliberate edit to the test too.
  - A lane test that only needs a call to be held does not belong here: it holds the lane under the child's own pid (`laneFixture().runHeld`), which the child finds with no process list.
- **Red flags:**
  - An entry whose suite fails for any other reason, or whose cause was not traced.
  - A suite that runs nowhere: CI must run every listed suite.

### 4. Run an excluding run in other shapes
- **URL:** `node tools/run-tests.js --exclude-from <list> …` and its stderr
- **Action:** combine `--exclude-from` (or `--exclude-from=<list>`, given once or more than once) with `--full`, `--files-from` or explicit operands.
- **Should feel:** predictable. The runner says what it left out, or refuses in one line.
- **Should understand:**
  - Each list is read and checked on its own: a broken one exits 1 and is named. The one stderr line names every list, joined by `, `.
  - `--record-durations` with `--exclude-from` exits 1, because a durations file must come from the whole suite.
  - A listed suite is left out however the run names it: a `./tests/…` operand or an absolute path is compared to the list by its repo-relative form.
  - On Windows, a whole-suite excluding run exits 1 and names the reason: `node --test` globs cannot leave a file out, and the engine runs test commands only on macOS.
- **Red flags:**
  - An excluding run that silently runs the whole suite.
  - A `run-tests.js:` line inside the TAP stream.

## Origin
- Created during the build of #6453 (run `2026-12-01T184228-spec-6453`). The engine's sandboxed whole-suite run had 229 failures in #6390's measurement. Giving the test command its own `HOME` and git config, and leaving out the loopback suites, brought it to 30, measured at `abc8107ed7`.
- Decided in the record: loopback stays closed in the sandbox, and `tests.affected` gets narrower instead.
- Updated during the build of #6489: the refused-suites list and step 3 were added, `--exclude-from` became repeatable, and the remaining failures were fixed at their causes or left out by name. The measured command passes at `b467b0c5c`.
- Updated at wrap-up of #6478 (run `2026-12-04T184907-spec-6478`), which added the registry proxy's suite to the loopback list: the success state now counts 9 suites.
- Updated during the build of #6945 (run `2026-12-10T223804-spec-6945`): the lane watcher's real-ps case moved to `tests/bin-lib/lane/watcher-real-ps.test.js` and joined the refused list as its fourth entry, and the lane-held tests stopped needing `ps`; the review added `tests/bin-lib/lane/queue-real-ps.test.js` as the fifth, to keep the lane's real-ps ancestor climb covered in CI.
- Related: `prove-the-engine-sandbox-again-6383.md` (the proof that, with `--real`, also runs the card's `tests.affected` in the sandbox), `run-one-named-item-with-engine-once-6384.md` (the `test · affected` line) and `run-several-test-files-through-the-runner-5547.md` (the runner's subset and quick lanes).
