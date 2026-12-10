---
files:
  - plugin/bin/ct-test-run
  - plugin/bin/test-run.js
  - plugin/bin/lib/test-runs/path.js
  - plugin/bin/lib/test-runs/lane.js
  - plugin/bin/lib/test-runs/classify.js
  - plugin/bin/verify.js
  - tools/slot-waits.js
  - plugin/skills/test/test-runs.md
---

# Run a Test Command Through ct-test-run

**Persona:** An agent (or the developer at the keyboard) working in a repository whose `.claude-tweaks/verify-scope.json` declares `testRuns`, on a machine where several sessions run tests at once.
**Goal:** Run a declared test command — one file, a few, or the whole suite — so it waits its turn in the machine-wide lanes, runs at a bounded worker count, and leaves a record of what it cost, without changing what the command prints or returns.
**Entry point:** `ct-test-run -- <declared command> [arguments]` (by full path, or `sh "{plugin}/bin/ct-test-run" -- …`), and `verify.js` for a gate check whose command starts with a declared `run`.
**Success state:** The runner's own output and exit code come back unchanged with nothing printed after them, and one `run` line with the run's `scope`, `lane`, `workers` and cost lands in `<git-common-dir>/claude-tweaks-test-costs/<UTC day>.jsonl`.

## Steps

### 1. Run one test file
- **URL:** the terminal: `ct-test-run -- npm test tests/cart/total.test.js`.
- **Action:** Type the declared command with the test file you changed.
- **Should feel:** Like typing the command itself — the same output, the same exit code, a `| tail -3` still ends on the runner's summary.
- **Should understand:**
  - One to four named test files is a quick run; it waits at most 20 seconds for a quick slot, then starts without one and says `test-run: quick lane full, started without a slot after 20 s.` on stderr. Under a holding machine lane, a repository that set no limit takes no quick slot at all, so this wait and line never happen (step 4).
  - The runner sees `CT_TEST_RUN_ENTRY=test-run`, `CT_TEST_SUITE_SLOT_HELD=1`, and `CT_TEST_WORKERS` plus every declared `workerEnv` name set to the worker bound — a value the caller already set wins.
  - A declared `via` is started instead of the typed words, with `{workers}` filled in and the typed arguments after it.
- **Red flags:**
  - Any line printed after the runner's own last line.
  - An exit code that differs from the runner's.

### 2. Read why a run did not get the quick lane
- **URL:** the stderr line before the runner starts.
- **Action:** Run with an option value only (`-t "adds tax"`), a source file, five or more files, or a file whose recent one-file runs took over 30 s.
- **Should feel:** Told once, plainly, what to change to get the quick lane.
- **Should understand:**
  - `test-run: subset lane: -t "adds tax" names no test file. Name the test file as well for the quick lane.`
  - `test-run: subset lane: src/pricing.ts is not a test file of this repository (testRuns.files).`
  - `test-run: subset lane: tests/checkout.e2e.test.js runs 45 s, too long for the quick lane.`
  - A bare run, options only, or every test file is the whole suite and takes the full lane with no line.
- **Red flags:**
  - A reason line for a run that named nothing.
  - A wrong reason (an existing test file reported as "not a test file").

### 3. Type a command the repository did not declare
- **URL:** stdout of `ct-test-run -- npx vitest run a.test.ts` in a repository that declares only `npm test`.
- **Action:** Run it.
- **Should feel:** A clear refusal that says nothing ran, even through a `| tail`.
- **Should understand:** Nothing starts; stdout ends with `test-run: nothing ran (exit 2).`; one `answer: not-declared` line goes to the cost log.
- **Red flags:** The command running anyway; a zero exit.

### 4. Wait behind another session's run
- **URL:** stderr while a subset or full slot is held elsewhere.
- **Action:** Start a larger run while a sibling session holds the lane.
- **Should feel:** One wait line, then patience: the call keeps its place even when Claude Code backgrounds it at its time limit.
- **Should understand:** On a machine whose lane holds, a repository that set no limit (no `concurrency.suiteSlots`, no `verify-suite-slots` policy value) takes no slot when the lane already holds the call it runs under, so this step's wait does not happen and the run prints no wait line (`run-suites-side-by-side-under-the-machine-lane-6860.md`); a repository that set a limit still waits as below. A non-quick run waits until it has a slot; Ctrl-C during the wait ends it with no `run` line; a signal after it starts reaches the whole runner process group and the run line records `128+n`.
- **Red flags:** A runner still running after the entry exited; a second wait line.

### 5. Read the cost afterwards
- **URL:** `<git-common-dir>/claude-tweaks-test-costs/<UTC day>.jsonl`, and `node tools/slot-waits.js` for the wait log.
- **Action:** Look up the run's line, or a gate check's line.
- **Should feel:** One line per run, with nothing to reconcile.
- **Should understand:**
  - A typed run writes `tool: "test-run"`, `event: "run"`, `scope`, `fileCount`, `files` (quick runs only), `lane`, `workers`, `wallMs`, CPU, `exitCode`.
  - A gate check whose command starts with a declared `run` writes the gate's `tool: "verify"` line with the classifier's `scope` and the lane the gate's own hold took; a `via` check whose command holds shell syntax runs as typed and says so on stderr.
  - An unslotted quick run appears in the wait log as an `unslotted` line keyed to its `queued` line, and `tools/slot-waits.js` counts it per lane.
- **Red flags:** Two lines for one gate check; a gate check taking a second slot.

## Origin
- Step 4 updated by #6860: under a holding lane a no-limit repository skips the slot wait; step 1 notes the quick-lane wait is skipped the same way (wrap-up of #6860).
- Created during build of #6629 (the test path and `ct-test-run`, part of the local-machine-cost order, `docs/superpowers/specs/2026-12-05-local-machine-cost-in-every-repository/`). The hook that puts `ct-test-run -- ` before a typed command came with #6630: `type-a-test-command-and-have-the-hook-route-it-6630.md`.
- Related: `declare-a-repositorys-test-runs-6626.md` (the declaration this path reads), `see-what-each-verify-check-cost-this-machine-6627.md` (the cost log) and `measure-suite-slot-queue-waits-5761.md` (the wait log).
