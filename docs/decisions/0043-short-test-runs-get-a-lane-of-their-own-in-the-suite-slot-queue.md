# 0043. Short test runs get a lane of their own in the suite-slot queue

- **Status:** accepted
- **Date:** 2026-12-05
- **Context:** #5761 (the quick lane, the wait log and `tools/slot-waits.js`); builds on #5119 (the machine-wide suite slot) and #5368 (`subsetLaneSuites`); replaces the 2026-11-16 ruling on #5761 that small runs skip the slot

## Context

The machine-wide suite slot serves waiters in arrival order. Until #5761 a run of one test file
shared the subset lane with a run of fifty. Measured on 2026-12-04 on a 12-core machine with 20 to
24 sessions: the subset lane's one slot was held by a 55-file run, and a one-file rerun waited about
six minutes behind it. In the stored verify events, 33 short runs had waited more than 60 seconds,
with a median of 13.7 minutes and 742 minutes in total.

Two constraints shaped the answer. The slot directory, the lock and ticket file names and the
ticket JSON are read at the same time by every checkout and every installed plugin version on the
machine, so nothing there may change meaning. And the maintainer ruled out capping, reducing or
rescheduling agents' test runs: the problem is the order of runs and the time spent waiting, not
how much runs.

## Decision

A run known to be short when it joins the queue waits in a third lane, `<slot base>/quick/`, and
long runs never enter it. In `tools/run-tests.js` short means a subset run of at most 4 test files.
In `verify.js` it means every local check is a suite the project listed in `subsetLaneSuites`, or
the impact subset of at most 4 files; a retry of at most 4 files is short too. The lane is two
slots wide for the runner (`CT_TEST_QUICK_SLOTS`); `verify.js` uses the project's slot count there,
as it does in the other lanes. The slot library also writes a wait log under `<slot base>/waits/`,
and `tools/slot-waits.js` reports the wait per lane from it.

A suite listed in `subsetLaneSuites` counts as short with no file limit. Without that, `verify.js`
would almost never use the lane: from 2026-11-26 to 2026-12-04 every short verify run on this
machine ran the journeys suite alone, which is 11 files.

## Alternatives considered

- **Small runs skip the slot** (the 2026-11-16 ruling on #5761). Rejected: it gives zero wait, but
  nothing then bounds how many small runs execute at once across 20 or more sessions, which is the
  load the slot exists to bound.
- **Shortest-first in the existing queue, with aging.** Rejected: it adds no room, so a short run
  still waits for whatever long run holds the slot. In the measured case the short run was already
  first in line. It also needs a starvation rule that older checkouts would not follow.
- **A name pattern makes a run short.** Rejected: `--test-name-pattern` does not change which files
  load, so the file count stays the rule.

## Consequences

- Short and long runs never wait on each other, and simultaneous short runs stay bounded by the
  lane's width.
- `quick/` and `waits/` join the names that must stay stable. No existing name or field changes
  meaning, so older checkouts and installed versions keep working beside new ones; they keep
  queueing their short runs in the subset lane until they update. Removing the lane later means
  expand-contract across installed versions.
- The machine can run more test processes at once than before: one more lane's worth.
- A listed suite is trusted to be small on the project's declaration. A project that lists a slow
  suite makes the quick lane slow for every session on the machine.
- Nothing evicts a slow run from the quick lane; it holds its slot until it ends.
- `lane` in `report.json` is an open set: a reader must accept a lane name it does not know.
- Revisit if the wait log shows quick-lane waits above a minute at the 90th percentile (the first
  reading is due one week after the release that carries #5761), or if a project needs a rule keyed
  on something other than the file count.
