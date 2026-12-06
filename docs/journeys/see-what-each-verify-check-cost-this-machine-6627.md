---
files:
  - plugin/bin/lib/test-cost/measure.js
  - plugin/bin/lib/test-cost/log.js
  - plugin/bin/lib/test-cost/process-starts.js
  - plugin/bin/lib/test-cost/preload.js
  - plugin/bin/lib/verify/run.js
  - plugin/bin/lib/verify/flaky.js
  - plugin/bin/lib/verify/report.js
  - plugin/bin/lib/test-runs/declared.js
  - plugin/bin/verify.js
  - plugin/skills/test/test-cost.md
---

# See What Each Verify Check Cost This Machine

**Persona:** A developer, or an agent running `/claude-tweaks:build` or `/claude-tweaks:test`, on a laptop shared with several sibling sessions. A check that keeps eight cores busy for a minute and a check that waits a minute on a network call used to read the same in the verify output: both showed only a duration.
**Goal:** Tell the expensive checks from the slow ones, and leave a record later reports can total.
**Entry point:** Any `verify.js` run with local checks — the verification procedure (`plugin/skills/test/verification.md`), or a direct `node plugin/bin/verify.js --cmd …`.
**Success state:** The printed table shows each check's CPU in core-seconds, `report.json` carries a `cost` per check and a `testRuns` block, and one line per locally run check lands in the repository's cost log. Nothing about the verdict, the exit code or the check's log changed.

## Steps

### 1. Run the gate and read the table
- **URL:** the runner's stdout.
- **Action:** Run the verification as usual.
- **Should feel:** One extra column, nothing else. `| Check | Status | Duration | CPU | Summary |`.
- **Should understand:**
  - The CPU cell is user plus system CPU of every process the check waited for, in core-seconds to one decimal. A 60 s check showing `412.3` kept about seven cores busy; one showing `0.4` was waiting.
  - `—` means no figure: the check was skipped, its verdict came from CI, the measurement was unavailable, or the check was killed by its timeout.
  - The figure is a lower bound: a process the check left running in the background is not counted.
- **Red flags:**
  - A different pass/fail verdict or exit code than the same run had before this change.
  - A CI-answered row showing a number (the report says `cost: null` for it).

### 2. Read the cost in report.json
- **URL:** `{log-dir}/report.json`.
- **Action:** Open the report a later tool or a reviewer reads.
- **Should feel:** Additive. Every key that was there before is unchanged.
- **Should understand:**
  - Each non-skipped check has `cost`: `{ "cpuUserMs", "cpuSystemMs", "processStarts" }` (`processStarts` is `null` when the process-start counter is off, and a `perFile` list of the costliest test files is added when the counter found them), or `{ "unavailable": "no POSIX shell" | "killed" | "unreadable" | "spawn failed" }`, or `null` for a check whose verdict came from CI. A skipped check's entry has no `cost` key.
  - A flaky-retried check's cost is the sum of its first run and every local retry.
  - The top-level `testRuns: { declared, uncoveredChecks }` says whether `.claude-tweaks/verify-scope.json` declares `testRuns` (`true`, `false` for declined, `null` for absent) and which `checks.tests` checks start with no declared `run`. Since #6626 it reads the validated declaration and judges coverage with the test-runs matcher; a malformed `testRuns` stops a `--scope` run with exit 2 before any report is written (`declare-a-repositorys-test-runs-6626.md`).
  - On Windows every check is `{ "unavailable": "no POSIX shell" }`: the check's command is never rewrapped there, because the measurement must not change which shell reads it.
- **Red flags:**
  - A `cost` key missing on a run or CI entry (it must be explicit `null`).
  - A check that passed unmeasured now failing because the measurement's side file could not be written.

### 3. Find the cost log
- **URL:** `<git-common-dir>/claude-tweaks-test-costs/<UTC day>.jsonl`.
- **Action:** Look at today's file after a run.
- **Should feel:** Quiet bookkeeping. One JSON line per locally run check, shared by every worktree of the repository.
- **Should understand:**
  - Each line carries `v: 1`, `at`, `tool: "verify"`, `event: "run"`, `worktree`, `check`, `command` (cut at 300 characters), `wallMs`, `cpuUserMs`, `cpuSystemMs`, `processStarts` (null when the process-start counter did not run) and `exitCode`. Lines stay under 4 KB.
  - A CI-answered check writes a line only when a local retry ran for it, carrying that retry's cost; its report entry stays `cost: null`.
  - Day files and notice files older than 30 days (by the date in the file name) are deleted when a new day's file starts.
  - Outside a git repository nothing is logged and nothing fails.
- **Red flags:**
  - Two lines merged into one, or a line over 4 KB.
  - A log write failure changing the run's verdict or output.

### 4. Know where the figure diverges
- **URL:** `plugin/skills/test/test-cost.md`.
- **Action:** Read the caveats before trusting an exit code on an unusual check.
- **Should feel:** Honest about the edges.
- **Should understand:**
  - A POSIX shell reports a signal death and a numeric `exit 128+n` as the same status. The wrapper re-raises only twelve terminating signals, so a check that exits with one of those numbers explicitly — or, where `/bin/sh` is bash, a compound command whose last child dies by one, or where `/bin/sh` does not exec even a lone command (the ubuntu CI dash), a lone command that dies by one — reports `exitCode: null` measured (still a failure; never adjudicated by `--baseline`).
  - Re-raising a core-dumping signal can leave a core file of `/bin/sh` when core dumps are enabled.
- **Red flags:**
  - A check stopping or hanging after a status in the 145–150 range (stop and continue signals are never re-raised).

## Origin
- Updated during build of #6628 (`cost` and the cost-log line carry `processStarts`, and `perFile` when found; the process-start counter ships switched off, so both read `null`/absent until `COUNTER_ENABLED` is flipped after a quiet-machine overhead measurement).
- Updated during build of #6626 (the report's `testRuns` block now reads the validated key).
- Created during build of #6627 (the CPU half of #5888's local-test-cost measurement; part of the local-machine-cost order, `docs/superpowers/specs/2026-12-05-local-machine-cost-in-every-repository/`).
- Related: `queue-verify-runs-behind-a-machine-wide-slot-5119.md` (the slot that limits how many suites run at once) and `run-a-deterministic-verification-check.md` (the verification procedure this column extends).
