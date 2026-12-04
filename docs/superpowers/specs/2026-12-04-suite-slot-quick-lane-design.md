# Suite-slot quick lane — design

Record: #5761. Approach picked by the maintainer on 2026-12-04.

## Intent

A test run that takes seconds must start within seconds, whatever long run is ahead of it. Today it can wait minutes: the suite-slot queue serves waiters in arrival order, and a short run shares its lane with long ones.

This applies to both callers of the shared lock, `tools/run-tests.js` (this repository's test runner) and `plugin/bin/verify.js` (the verify gate every project runs).

## Evidence

Measured 2026-12-04 21:21-21:46 local time on a 12-core Mac with 20-24 sessions:

- The subset lane's one slot was held by a 55-file run (`tests/bin-lib/engine/*.test.js`).
- Behind it, a one-file `--test-name-pattern` rerun from a mutation loop waited about 6 minutes.
- A two-file conformance run and a fourth run queued behind that.

The 6-minute waiter was first in line. It waited on the run holding the slot, not on other waiters, so changing the order of waiters would not have helped it.

Stored data, from the `verify` events in archived run directories (1,007 runs, 2026-11-11 to 2026-12-04):

- 33 runs worked under 60 s but waited over 60 s. Their median wait was 13.7 minutes and their total wait 742 minutes.
- Since 2026-11-26 (after #5368 moved the `journeys` suite to the subset lane), every verify run that worked under 60 s was the same shape: CI answered `tests` and only `journeys` ran locally. There were 9; 2 waited over 60 s, the longest 805 s.
- `tools/run-tests.js` records no wait, so runs like tonight's leave no trace.

Per-file durations in `tools/test-durations.json` (1,301 files): 90% take under 1.3 s, 99% under 13.3 s, and the slowest takes 70.7 s.

## Goals

1. A run of at most 4 test files never waits for a longer run, in either caller. In `verify.js`, a suite the project declared small counts as such a run.
2. Long runs never wait for short runs.
3. The queue wait of every run is recorded, and one command reports it per lane, with a before figure for the same workload.
4. Checkouts and installed plugin versions that predate this change keep working beside ones that have it.

## Non-goals

- Changing the order of waiters inside the full or subset lane. The wait log will show whether that is worth doing later.
- Changing how many full or subset runs may run at once.
- Adding fields to the lock or ticket JSON.
- Keying slots by shared resource instead of by machine (#5169).

## Anti-goals

- Capping, reducing or rescheduling what agents run. This change only removes waiting.
- A short run that takes no slot at all. Unbounded direct runs were the load source #5509 measured.

## Constraints

- `plugin/bin/lib/suite-slot.js` is shared by both callers and by older checkouts. Its lock directory, the file names `slot-<i>.lock`, `slot-<i>.reclaim`, `ticket-<seq>.json` and `subset/`, and the ticket JSON `{ pid, startedAt, cwd, slots? }` must keep their meaning.
- `tools/run-tests.js` loads the library from its own checkout. `verify.js` loads the installed plugin's copy. So the two sides never call each other's functions across versions; only the files on disk are shared.
- The plugin copy reaches other projects after a release and each account's plugin cache update.

## Approaches

1. **Quick lane (picked).** A third lane directory for short runs. Short and long runs never wait on each other, and simultaneous short runs stay bounded.
2. **Skip the slot for small runs.** This was the 2026-11-16 ruling on #5761. It gives zero wait and is the smallest change, but nothing bounds how many small runs execute at once across 20 or more sessions.
3. **Shortest-first in the existing queue, with aging.** It adds no room, so a short run still waits for whatever long run holds the slot. It would not have fixed the measured case, and it needs a starvation rule that older checkouts would ignore.

The maintainer picked approach 1 because it is the only one that both fixes the measured case and keeps a bound.

## Design

### The quick lane

- Directory: `<slot base>/quick/`, beside `subset/`. The slot base is unchanged: `CT_TEST_SUITE_SLOT_DIR`, else `<os tmpdir>/ct-test-suite-slots`.
- It holds the same file names and the same ticket JSON as the other lanes. `acquireSlot` runs on it unchanged, so waiters in it are served in arrival order and a dead holder's slot is reclaimed as today.
- Long runs never enter it and short runs never enter the other lanes, so neither class can delay the other.

### Which runs are quick

One constant in `suite-slot.js` sets the limit: a run is quick when it names at most **4** test files. Both callers read that constant.

**`tools/run-tests.js`.** A run is quick when it is a subset run and its resolved file list has at most 4 entries. The list is already resolved before the slot is taken, for all three subset forms:

- test files named as operands
- a `--files-from` list
- the impact-selected subset of a bare run

Whole-suite runs, root arguments, `--full`, `--shard` and `--record-durations` runs are never quick.

**`plugin/bin/verify.js`.** `verify.js` cannot count the files an arbitrary command runs, so it reads size from two signals it already has. Two holds can be quick:

- The checks' hold, when every local check is one of:
  - a suite listed in `subsetLaneSuites` running its declared command. The project declared that suite small; the key's documented purpose is suites "that should not queue behind whole-suite runs".
  - the impact-subset command, with a subset list of at most 4 files.
- The retry hold of a CI-answered suite, when the retry plan names at most 4 files.

So a run where CI answers `tests` and only `journeys` runs locally is quick. That is the shape of every short verify run in the stored data since 2026-11-26.

Every other verify hold keeps its lane: full-suite commands, `types` and `lint`, a `--cmd` under a listed suite's name, tool-scoped commands, an impact subset of 5 or more files, and `--baseline` adjudication. A run that mixes a quick check with any of these takes the lane it takes today.

The key `subsetLaneSuites` keeps its name. Renaming it would break older readers of the declaration; `suite-slots.md` says what it now selects.

**Name patterns.** A `--test-name-pattern` does not change the class. A patterned run still starts one process per file, and which tests match is not known until they run. The file count stays the bound.

### How many quick runs at once

- `tools/run-tests.js`: `CT_TEST_QUICK_SLOTS`, default **2**, read with the same rules as `CT_TEST_SUBSET_SLOTS`.
- `verify.js`: the project's own slot count, resolved as today (`concurrency.suiteSlots`, then `--default-suite-slots`, then 1). The count now applies to all three lanes.

The two callers can use different limits in one lane. The existing ticket rule already handles that: each ticket records its limit, and a waiter may try `slot-<i>` only when no earlier live ticket has a limit above `i`.

The worker cap a held slot sets (`CT_TEST_WORKERS`) keeps its formula.

### What a user sees

- The wait line names the lane: `[quick lane]` for `verify.js`, and the runner's line names the quick lane's knob in its advice.
- `report.json`'s `slot.lane` and `retrySlot.lane` can now be `quick`.

### Old and new side by side

| Situation | What happens |
|---|---|
| Old checkout, short run | Queues in the subset lane as today. No gain until the checkout catches up. |
| New checkout, short run | Takes a quick-lane slot. Old and new long runs do not delay it. |
| Old or new checkout, long run | Queues in its lane as today. |
| Old code lists the slot base | It sees `quick/` and `waits/` as directories. `listTickets` only counts names of the form `ticket-<seq>.json`, so both are ignored. |

No existing file name, directory or JSON field changes meaning. The library's header comment gains `quick/` and `waits/` in its list of names that must stay stable.

### The wait log

The library writes the log, so both callers are covered.

- Location: `<slot base>/waits/<YYYY-MM-DD>.jsonl`, one file per UTC day.
- One line when a run joins the queue: the time, the lane, the caller's limit, the file count (null when unknown), whether a name pattern was given, the tool name, the pid and the cwd.
- One line when a slot is acquired: the time it queued, the time it started, the wait in ms, the lane, the slot index and the pid.
- One line when the slot is released: the time, the lane, the slot index, the pid and how long the slot was held.
- A run that is killed while it waits leaves a queue line and no acquire line. The summary tool counts these as abandoned waits. The usual cause is the calling tool's timeout, so these are the longest waits and must not go missing.
- The callers pass the file count, the pattern flag and the tool name to the library. A caller that passes none still gets a line, with nulls.
- A log write that fails prints one stderr line and never fails or delays the run.
- When the writer creates a new day's file it removes day files older than 14 days.

### The summary tool

`tools/slot-waits.js` reads the log and prints, for a time window:

- per lane: the number of runs, the median, 90th percentile and maximum wait, the total wait, and the number of abandoned waits
- the same for quick-lane runs, next to a **replayed before** figure

The replay answers "what would these runs have waited under the old rule?" It takes every subset-lane and quick-lane run in the window, with the time each queued and how long it held its slot, and serves them through one arrival-order queue with the subset lane's slot count. The wait each quick run gets in that replay is its before figure; its logged wait is the after figure.

The tool states the replay's limits in its output:

- Runs from checkouts without the log are missing, so the before figure is a lower bound.
- A run with no release line (a killed run) is left out and counted.

This tool is maintainer-side. It does not ship in the plugin.

### Texts that state the lane rule

These say what is true after the change:

- the header comments of `plugin/bin/lib/suite-slot.js`, `plugin/bin/lib/verify/slot.js` and `tools/run-tests.js`
- `plugin/skills/test/suite-slots.md` (the lanes table, the slot count section, the lock section)
- `docs/plugin-structure.md` (the `run-tests.js` entry, and a new `slot-waits.js` entry)
- the journeys `run-several-test-files-through-the-runner-5547.md`, `run-the-suite-alongside-sibling-sessions-3969.md`, `queue-verify-runs-behind-a-machine-wide-slot-5119.md` and `verify-only-the-tests-a-change-can-affect-4024.md`
- `.claude/skills/suite-slot-test-env/SKILL.md` and `tests/helpers/suite-slot-env.js`, which must also strip `CT_TEST_QUICK_SLOTS`

`SAFEGUARDS_TEXT` in `tools/direct-test-run-guard.js` stays as it is: a quick run still takes a machine-wide suite slot.

### Tests

- Library: a quick run starts while every full and subset slot is held; a long run starts while every quick slot is held; quick waiters are served in arrival order; the log lines are written on queue, acquire and release; a failing log write does not fail the acquire.
- Runner: each of the three subset forms with 4 files takes the quick lane and with 5 files takes the subset lane; a patterned 5-file run takes the subset lane.
- `verify.js`: a run of only a `subsetLaneSuites` suite, an impact subset of 4 files, and a retry of 4 files each report `lane: quick`; a 5-file subset, a `types` run, a `--cmd` under a listed suite's name, and a listed suite beside a 5-file subset each report `subset`.
- Summary tool: a fixture log of tonight's queue (a long holder, then three short runs) replays to a before wait of minutes and reports an after wait of zero; a queue line with no acquire line is counted as abandoned.
- Tests that take a slot build their environment with `slotEnv`, per the `suite-slot-test-env` skill.

## Measuring before and after

- **Before, stored:** the verify-event figures in the Evidence section.
- **Before, same workload:** the summary tool's replayed figure.
- **After:** the summary tool's logged waits, read one week after the release that carries this change. The record's acceptance includes the tool and the tests; the one-week reading is reported on the record when it is taken.

## Risks

- **More runs at once.** With defaults, the runner can now have one full, one subset and two quick runs on a machine. Each quick run starts at most 4 test processes at a time.
- **A 4-file run that is slow.** In this repository the worst measured case is about 71 s. In another project only impact-subset holds, retry holds and suites the project listed in `subsetLaneSuites` qualify.
- **A listed suite that is not small.** A project that put a long suite in `subsetLaneSuites` now runs it in the quick lane, where it delays that project's and other projects' short runs. The key's documentation already says it is for small suites.
- **Mixed versions.** Until every checkout and plugin cache catches up, some short runs still queue in the subset lane. Nothing breaks; the gain arrives per checkout.

## Left to the builder

- Function names and signatures in `suite-slot.js` and `verify/slot.js`.
- The exact field names of the log lines and the summary tool's flags and output layout.
- Whether the retention sweep lives in the writer or in a helper it calls.

## Calls made in this design, for the maintainer to check

1. A name pattern does not make a larger run quick.
2. `verify.js` uses the project's own slot count in the quick lane, not a fixed 2.
3. A suite listed in `subsetLaneSuites` counts as quick in `verify.js`, whatever its file count (`journeys` here names 11 files). The builder check raised this: without it, the verify side would almost never take the quick lane, because `journeys` runs beside every local impact subset in this repository.
4. Lock and ticket JSON gain no size field; the wait log carries the size.
5. The summary tool is maintainer-side (`tools/`), not a plugin CLI.
6. The log keeps 14 days.
7. Reordering waiters inside the long lanes is left out.
8. The log has a queue line as well as acquire and release lines, so a wait that ends in a timeout is still counted. The builder check raised this too.
