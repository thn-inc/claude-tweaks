---
files:
  - plugin/bin/lib/test-runs/lane.js
  - plugin/bin/lib/test-runs/path.js
  - plugin/bin/verify.js
  - plugin/bin/lib/verify/slot.js
  - tools/run-tests.js
---

# Run Suites Side by Side Under the Machine Lane

**Persona:** A developer running claude-tweaks sessions in several worktrees of one repository on a Mac whose machine-wide lane is switched to holding. The repository's suites have not been declared to share anything finite, and the developer never set a suite limit.
**Goal:** The suites of a repository that set no limit run side by side without waiting for a slot, and when one of them fails while another overlapped it, the failure is explained instead of looking like an ordinary red test.
**Entry point:** `ct-test-run -- <declared command>`, `verify.js` (through `/claude-tweaks:test`), or `npm test` in this repository, each started from a session whose call the lane already holds.
**Success state:** Two worktrees' suites started together both start within a couple of seconds and neither prints `waiting for a test-suite slot`. A repository that set a limit still runs one suite per slot. A collision names the other worktree and the time, and says how to set a limit.

## Steps

### 1. Start suites in two worktrees of a no-limit repository
- **URL:** the terminal of each session: `ct-test-run -- npm test tests/a.test.js`, or the verification output.
- **Action:** Start the run in worktree A, then in worktree B, while A is still running.
- **Should feel:** Like nothing is in the way: B starts as quickly as A did, with no wait line.
- **Should understand:**
  - `ct-lane mode` must say `holding`. In mode off or recording, with `CI` set, or when no held call is found, the run takes the suite slot as before (`queue-verify-runs-behind-a-machine-wide-slot-5119.md`).
  - The run looks for the call it runs under in the lane for up to 1 second before it decides. A miss takes the slot, the safe side, and prints nothing new.
  - The repository counts as having set no limit when neither `concurrency.suiteSlots` in `.claude-tweaks/verify-scope.json` nor `verify-suite-slots` in `.claude-tweaks/policy.yml` was set. The default of 1 the skills pass is not a limit; a 1 written in either file is.
  - The run takes no slot, writes no wait-log line, and its children see `CT_TEST_SUITE_SLOT_HELD=1` and `CT_TEST_WORKERS` at half the cores, so nested runs take nothing either.
- **Red flags:**
  - `waiting for a test-suite slot` in a no-limit repository on a holding machine under a held call.
  - Output printed after the runner's own last line.

### 2. Read the first-hold notice
- **URL:** the gate's report, on the first `verify.js` run in the repository after the lane began holding.
- **Action:** Read the line.
- **Should feel:** Warned once, not nagged: this is a change in how this repository's suites run, not a failure.
- **Should understand:**
  - The line reads `verify: this machine's lane now holds heavy runs, so this repository's suites no longer wait for a slot and may run side by side. If they share a database or a port, set concurrency.suiteSlots: 1 in .claude-tweaks/verify-scope.json.`
  - It prints once per repository, whichever worktree runs first; two runs started at once print it once between them.
  - It never prints in a repository that set a limit, or in mode off or recording.
- **Red flags:**
  - The notice repeating on every run.
  - The notice appearing in a repository that already declared `concurrency.suiteSlots`.

### 3. A test check fails while another worktree's suite overlapped it
- **URL:** the gate's report after a failing `tests` check.
- **Action:** Read the line under the failure.
- **Should feel:** Pointed at a cause: the failure may come from two suites sharing a database or a port, and the line says so.
- **Should understand:**
  - The line reads `verify: these tests failed while another suite of this repository was running (flow-record-907, 10:02 to 10:09). This repository set no limit, so its suites run side by side on this machine. If they share a database or a port, set concurrency.suiteSlots: 1 in .claude-tweaks/verify-scope.json.` The worktree and local times come from the lane's own record of the overlapping run.
  - It names the overlapping suite that started first, and prints nothing when the check passed, when nothing overlapped, or when the repository set a limit.
  - It explains the failure; it does not say the collision caused it. The exit code and the failing output are unchanged.
- **Red flags:**
  - The line printed for a passing check or for a suite of another repository.
  - A collision with no line, so the failure reads as an ordinary red test.

### 4. Set a limit and see the slot come back
- **URL:** `.claude-tweaks/verify-scope.json`.
- **Action:** Declare `{ "concurrency": { "suiteSlots": 1 } }`, or set `verify-suite-slots: 1` in `policy.yml`, then run the suite in both worktrees again.
- **Should feel:** Like a deliberate choice taking effect: the second run waits and says what for.
- **Should understand:**
  - The repository keeps its slot exactly as before, so the second run prints the usual wait line and `report.json` carries `slot`.
  - The run then takes the lane itself, so it holds no machine weight while it waits for the slot.
  - A `verify-scope.json` that exists but cannot be read counts as a limit set, so the slot is taken.
  - A nested run under a held call takes nothing, whichever repository it belongs to.
- **Red flags:**
  - A repository with a declared limit running two suites at once.
  - The slot directory gaining files an older build in a sibling session cannot read.

### 5. Run the maintainer test runner with a slot variable set
- **URL:** the terminal: `CT_TEST_SUITE_SLOTS=3 node tools/run-tests.js <file>` in this repository.
- **Action:** Run it under a held call on a holding machine.
- **Should feel:** Told plainly that the variable did nothing, rather than silently ignored.
- **Should understand:**
  - One stderr line reads `run-tests.js: CT_TEST_SUITE_SLOTS ignored: this machine's lane holds this run, so it takes no suite slot.` It names every one of `CT_TEST_SUITE_SLOTS`, `CT_TEST_SUBSET_SLOTS` and `CT_TEST_QUICK_SLOTS` that is set, comma-separated.
  - With the lane not holding, the runner takes its slot as in `run-the-suite-alongside-sibling-sessions-3969.md` and prints no such line.
- **Red flags:**
  - The line printed when the lane does not hold, or once per variable.

## Origin
- Created during build of #6860 (Test path and gate take the lane, part of the heavy-run lane order #6852). Builds on `switch-the-machine-lane-mode-6854.md`, which switches the lane to holding.
- Related: `queue-verify-runs-behind-a-machine-wide-slot-5119.md`, `run-a-test-command-through-ct-test-run-6629.md` and `run-the-suite-alongside-sibling-sessions-3969.md`.
