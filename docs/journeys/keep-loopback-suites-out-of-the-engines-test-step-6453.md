---
files:
  - .claude-tweaks/project-card.yml
  - tests/loopback-suites.txt
  - tests/engine-loopback-list.test.js
  - tools/run-tests.js
  - plugin/bin/lib/engine/sandbox.js
  - docs/engine-setup-measurements.md
---

# Keep Loopback Suites Out of the Engine's Test Step

**Persona:** a claude-tweaks maintainer whose factory engine builds items in this repository on their Mac. The engine's Test step runs the project card's `tests.affected` command inside the sandbox, which keeps loopback closed.
**Goal:** a Test step whose failures are about the item, never about a suite that needs to open a local port, and a list of left-out suites that cannot quietly grow.
**Entry point:** `.claude-tweaks/project-card.yml`'s `tests.affected` line, `npm test -- --exclude-from tests/loopback-suites.txt --exclude-from tests/sandbox-refused-suites.txt`, as the engine runs it for an item.
**Success state:** the engine's `test · affected` line reflects the item's own tests. Each of the 8 loopback suites is named in `tests/loopback-suites.txt` with the reason it listens, and `tests/engine-loopback-list.test.js` goes red for an entry that does not open loopback.

## Steps

### 1. Read the engine's Test step for an item
- **URL:** the engine's `test · affected` line, and the item's folder `workers/test-{tag}/` while it runs
- **Action:** let the engine run an item through Test, or run the card's command yourself with `npm test -- --exclude-from tests/loopback-suites.txt --exclude-from tests/sandbox-refused-suites.txt`.
- **Should feel:** like the item's own result. A run with nothing left after exclusion ends with `— nothing left to run` and exit 0, not an error.
- **Should understand:**
  - The test command runs with `HOME` set to `home` under its private temp dir, and with git's global and system config off (`GIT_CONFIG_GLOBAL=/dev/null`, `GIT_CONFIG_NOSYSTEM=1`). A test that runs `git init` in its temp dir no longer reads `~/.gitconfig`, which the sandbox denies.
  - The listed suites are left out after the run picks its files, whichever way it picked them: impact selection, `--full`, `--files-from` or explicit operands.
  - Some failures remain under the sandbox on a whole-suite run. `docs/engine-setup-measurements.md`'s "The real `npm test`" names each remaining file and why it fails.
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

### 3. Run an excluding run in other shapes
- **URL:** `node tools/run-tests.js --exclude-from <list> …` and its stderr
- **Action:** combine `--exclude-from` (or `--exclude-from=<list>`) with `--full`, `--files-from` or explicit operands.
- **Should feel:** predictable. The runner says what it left out, or refuses in one line.
- **Should understand:**
  - `--record-durations` with `--exclude-from` exits 1, because a durations file must come from the whole suite.
  - A listed suite is left out however the run names it: a `./tests/…` operand or an absolute path is compared to the list by its repo-relative form.
  - On Windows, a whole-suite excluding run exits 1 and names the reason: `node --test` globs cannot leave a file out, and the engine runs test commands only on macOS.
- **Red flags:**
  - An excluding run that silently runs the whole suite.
  - A `run-tests.js:` line inside the TAP stream.

## Origin
- Created during the build of #6453 (run `2026-12-01T184228-spec-6453`). The engine's sandboxed whole-suite run had 229 failures in #6390's measurement. Giving the test command its own `HOME` and git config, and leaving out the loopback suites, brought it to 30, measured at `abc8107ed7`.
- Decided in the record: loopback stays closed in the sandbox, and `tests.affected` gets narrower instead.
- Related: `prove-the-engine-sandbox-again-6383.md` (the proof that also runs the real `npm test` in the sandbox), `run-one-named-item-with-engine-once-6384.md` (the `test · affected` line) and `run-several-test-files-through-the-runner-5547.md` (the runner's subset lane).
