---
files:
  - tools/slot-waits.js
  - plugin/bin/lib/suite-slot.js
  - tests/slot-waits.test.js
  - docs/plugin-structure.md
---

# Measure Suite-Slot Queue Waits

**Persona:** A claude-tweaks maintainer who wants to know whether short test runs still wait behind long ones on a machine shared by many sessions.
**Goal:** Read, per lane, how long runs waited for a machine-wide test-suite slot, and for quick-lane runs compare that with what they would have waited under the old two-lane rule.
**Entry point:** `node tools/slot-waits.js` from a checkout of this repo (maintainer-side; it does not ship in the plugin).
**Success state:** One short report: each lane's run count and wait median, 90th percentile, maximum and total, its abandoned and still-waiting counts, and a quick-lane line with the logged "after" waits beside a replayed "before" estimate, followed by the replay's stated limits.

## Steps

### 1. Read the last week's waits
- **URL:** the terminal.
- **Action:** Run `node tools/slot-waits.js`.
- **Should feel:** Instant and read-only. It starts no process, takes no slot and changes no file.
- **Should understand:**
  - It reads `<slot base>/waits/<YYYY-MM-DD>.jsonl`, the log every slot-taking `tools/run-tests.js` and `verify.js` run appends to (`queued`, `acquired`, `released` lines). The default window is the last 7 days; the log keeps 14.
  - One line per lane (`full`, `subset`, `quick`): runs that acquired a slot, then the wait median, 90th percentile (nearest rank), maximum and total.
  - `abandoned` counts runs that queued and never acquired whose pid is gone (killed while waiting); `waiting` counts the ones still alive.
  - A quick run typed through `ct-test-run` that gave up waiting for a slot and started without one (#6629) logs an `unslotted` line instead of `acquired`; the lane line appends `, N unslotted` only when N is non-zero, and such a run counts as neither waiting nor abandoned.
  - The quick-replay line serves every logged subset and quick run through one arrival-order queue with the old subset lane's slot count (the highest subset `limit` seen, or 1) and reports what each quick run would have waited ("before") beside what it did wait ("after").
  - The two closing lines state the replay's limits: runs from checkouts or plugin builds without the wait log are missing and runs still holding a slot are left out, so "before" is a lower bound; and the replay keeps each run's logged arrival and hold time, so it is an estimate, not a rerun.
- **Red flags:**
  - A quick-lane median or maximum that is not near zero: quick runs are queuing behind each other, or behind a slow quick run, and the lane may need more than 2 slots (`CT_TEST_QUICK_SLOTS`).
  - Many `abandoned` runs in one lane: waiters hitting their caller's timeout.
  - A day's log missing entirely while runs happened that day: a write failure, reported once per process on stderr as `suite-slot: wait log unavailable`.

### 2. Narrow or script the report
- **URL:** the terminal.
- **Action:** Run `node tools/slot-waits.js --since 2026-12-01T00:00:00Z --json`, or add `--dir <slot base>` to read another slot directory, or `--slots <n>` to replay with a different old-rule slot count.
- **Should feel:** Like the same numbers in a machine-readable shape.
- **Should understand:**
  - The JSON has `since`, `skippedLines`, `replaySlots`, `lanes.{lane}.{runs, medianMs, p90Ms, maxMs, totalMs, abandoned, waiting}` and `quickReplay.{runs, after, before, leftOut, limits}`.
  - A run counts when its `queued` time is inside the window; a run queued before `--since` is dropped whole even if it acquired later.
  - Lines that are not JSON, or lack `event`, `pid` or `queuedAt`, are skipped and counted in `skippedLines`; unknown fields are ignored, so a newer writer's lines still read.
  - Exit 0 on a report (an absent `waits/` gives an empty one), 1 when the log cannot be read, 2 on a usage error.
- **Red flags:**
  - A non-zero `skippedLines` on a log only this repo's code wrote: a writer bug.
  - A `--since` that is not an ISO time accepted silently instead of exiting 2.

## Origin
- Created during build of #5761, which added the quick lane and the wait log. The spec asks for `node tools/slot-waits.js` to be read one week after the release that carries it, with the figures reported on the record. First real run, from this build's own worktree on the machine's real slot base: subset 5 runs, median 330.7 s, max 491.4 s, 1 abandoned; quick 19 runs, all 0.0 s.
- Related: `run-the-suite-alongside-sibling-sessions-3969.md` (the slot and its three lanes), `queue-verify-runs-behind-a-machine-wide-slot-5119.md` (verify.js's lane choice).
