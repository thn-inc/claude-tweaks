What `verify.js` records about a check's CPU cost (#6627) — the report fields, the machine cost log and its reader rules, and the caveats on the figure. Read when reading or changing `cost` or `testRuns` in `report.json`, the CPU column, or the cost log.

# Check cost

## Report fields

`report.json` carries a `cost` per check, additive: a reader that does not know the key ignores it, and every existing key is unchanged for an unmeasured check.

| `cost` value | Meaning |
|--------------|---------|
| `{ "cpuUserMs": n, "cpuSystemMs": n, "processStarts": n \| null, "perFile": [...] }` | User and system CPU the check's command and its waited-for descendants spent. `processStarts` is the count of node and git processes the run started (a floor; `null` when the process-start counter is off or git starts could not be counted). `perFile` is present only when the counter found at least two test files with a process of their own: up to 10 `{ file, cpuMs, processStarts }` entries, highest `cpuMs` first |
| `{ "unavailable": "no POSIX shell" }` | Windows: the check is never rewrapped, even with Git Bash present, because `shell: true` there is `cmd.exe` and a POSIX wrapper would change the dialect |
| `{ "unavailable": "killed" }` | The check ended by its timeout, or its shell was killed before it wrote the times file. No partial figure |
| `{ "unavailable": "unreadable" }` | A numeric exit with an empty or unreadable times file |
| `{ "unavailable": "spawn failed" }` | The check never started |
| `null` | An unmeasured run, and `cost: null` for a CI-answered check, whose cost is not this machine's |

For a skipped check the `cost` key is absent.

The figure is a lower bound: it counts only descendants the command waited for, so a process the command left running is not in it. A check whose own command died by a signal keeps the figure the wrapper wrote first.

A retried check's `cost` is the sum of its first run and every local retry attempt; if any part is unavailable, the sum is that `unavailable` object (the first one). Baseline adjudication reruns are not measured.

The stdout table gains a **CPU** column: user plus system as core-seconds to one decimal, and `—` for a check with no figure (unavailable, skipped or CI-answered).

`report.json` also carries top-level `testRuns: { declared, uncoveredChecks }`. `declared` is `null` when the verify declaration has no `testRuns` key, `false` when it is `false`, and `true` otherwise; `uncoveredChecks` names the `checks.tests` checks whose command no declared `testRuns.commands[].run` covers, and is `[]` unless `declared` is `true`. A run covers a command when its words equal the command's first words, after dropping leading `NAME=value` words and leading `cd <dir> &&`; coverage is computed with the test-runs reader's matcher (`plugin/bin/lib/test-runs/declared.js`'s `matchCommand`), and `test-runs.md` in this directory is the key's reference.

## How the figure is measured

On a POSIX shell the runner wraps the command so the shell prints its `times` to a file after the command ends, and the wrapper's own status handling re-raises a signal death on the shell, so a measured run keeps `exitCode: null` the way the unmeasured run does. A POSIX shell reports a signal death and a numeric `exit 128+n` as the same status, so the re-raise is limited to terminating signals numbered the same on Linux and macOS: statuses 129, 130, 131, 132, 133, 134, 136, 137, 139, 141, 142, 143. Every other status exits numerically and unchanged.

Known divergence, fail closed: wherever the unmeasured shell would have ended with one of those twelve statuses as a number, the measured run reports `exitCode: null` (still a failure; never adjudicated). That is an explicit `exit` with one of them, and, where `/bin/sh` is bash (macOS, Fedora/RHEL), a compound command whose final child dies by one of those signals (`a && b`, `cd x; b`), because bash does not exec it. Whether a `/bin/sh` execs even a lone simple command varies by shell and version: where it does not (the dash on the ubuntu CI image), a lone command killed by one of those signals reports `137` unmeasured and `null` measured. A check whose child died by QUIT, ILL, TRAP, ABRT, FPE or SEGV, which dump core by default, also leaves a core of `/bin/sh` when core dumps are enabled, a side effect the unmeasured run lacks. Judge a check by its `exitCode`; the signal-death run's stderr also differs by a job line.

## The cost log

Each locally run check appends one JSON line to `<git-common-dir>/claude-tweaks-test-costs/<UTC day>.jsonl`:

`{ v: 1, at, tool: "verify", event: "run", worktree, check, command, wallMs, cpuUserMs, cpuSystemMs, processStarts, exitCode, perFile? }`

- `processStarts` is the count of node and git processes the check started, a floor (`lib/test-cost/process-starts.js` and its `preload.js`), and `null` whenever the counter did not run (switched off, no POSIX shell, a user `GIT_TRACE2_EVENT`, a failed git probe). `perFile` (the 10 costliest test files, each `{ file, cpuMs, processStarts }`) is present only for a runner that starts one node process per test file.
- One line per locally run check, never per attempt: `wallMs` is the check's `durationMs` plus its retry attempts', and the cpu fields are the summed cost. A timed-out check logs `exitCode: null`.
- A CI-answered check writes no line unless local retries ran for it; then one line carries the attempts' summed cost and the last attempt's exit code.
- An unavailable or absent cost, such as a check with no times file, logs null cpu fields.
- A line is under 4096 bytes: `command` is cut at 300 characters, and if the line is still too big `command` is dropped to `null`; one that still does not fit is not written. Whole lines interleave because each is one append on a local POSIX filesystem; Windows and network filesystems are best effort.

Reader rules: skip any line that does not parse or whose `v` is not 1, and pass unknown `event` values and unknown fields through. `v` is bumped only on a breaking change.

Retention is 30 days, by the filename date, never the mtime: when a call creates the day's file (log or notice) it deletes every `<YYYY-MM-DD>.jsonl`, `<YYYY-MM-DD>.notice`, `notice-<YYYY-MM-DD>.json` (the day's not-routed notice) and its `notice-<YYYY-MM-DD>.json.tmp-*` leftovers in that directory dated more than 30 days before today (UTC), so day 30 is kept and day 31 is deleted.

A closed run's `timing.json` `totals` carries five sums of this log for the run's worktree and time window, appended at every close (a kept file gains them when absent): `testRuns`, `testCoreSeconds`, `testProcessStarts`, `unroutedTestCalls`, `testBuilds` (no log, no repository or any failure: `0`, `0`, `null`, `0`, `[]`). The day's notice file `notice-<UTC day>.json` is `{ "v": 1, "at": "<ISO>", "notRouted": { "count": N, "spellings": [...] } }`, created once per day; `phase-timing.js --check-budgets` and session start print one not-routed line from it.
