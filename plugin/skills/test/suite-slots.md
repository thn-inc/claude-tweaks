The machine-wide suite slot a `verify.js` run takes before its checks, when it takes one (#5119) — when a run takes a slot, the three lanes, how many slots a project gets, what a held slot sets for its children, and how to size it. Read when a run prints `waiting for a test-suite slot`, a report carries `slot`, or a project wants more than one slot.

# Suite slots

Several sessions on one machine each running a full suite at once is the cost this bounds. A `verify.js` run that takes a slot takes it from a machine-wide lock before it runs a local check, holds it through the checks and their flaky retries, then releases it. Whether a run takes one depends on the machine's heavy-run lane (`ct-lane mode`) and on whether the repository set a limit, `concurrency.suiteSlots` in `.claude-tweaks/verify-scope.json` or `verify-suite-slots` in `.claude-tweaks/policy.yml` or the user-wide factory policy (`## How many slots` says what counts):

- **No slot:** a run takes no slot only when the machine's lane is in mode `holding` and holds for the call the run runs under, and the repository set no limit. That covers every hold the run takes, its CI-answered retry and its `--baseline` adjudication included. The lane bounds those runs instead (`## Under the machine lane`).
- **A limit set:** a repository that set a limit takes its slot first, in every mode, and the lane after it when the lane is in mode `holding`.
- **Every other run** takes the slot as this file describes: the lane is `off` or `recording`; the lane is unavailable (`CI` set, `CLAUDE_CODE_REMOTE` set in a cloud or Routine sandbox, a platform the lane does not run on such as Windows, a mode or lane file that cannot be read); or no lane-held call is above the run (one typed in a person's terminal, where the hook does not run; one left running in the background after its call ended; the first runs of a declared command the lane does not yet hold as heavy).

`report.json` tells them apart: a run that took no slot has no `slot` field.

## Lanes

| Lane | A run queues in it when |
|------|-------------------------|
| full | any local suite runs its full command: a `--cmd`, or a declared suite command not listed in `subsetLaneSuites` |
| subset | every local suite runs an impact-subset of 5 or more files or a tool-scoped command, or only `types`/`lint` run |
| quick | every local suite is a `subsetLaneSuites` suite running its declared command, or runs the impact-subset command with at most 4 test files |

- `subsetLaneSuites` (a top-level declaration key: an array of declared suite names, never `impact.suite`) marks small declared suites that should not queue behind whole-suite runs. A listed suite running its own command takes the quick lane and is trusted to be small on the project's declaration, with no file limit; a `--cmd` under a listed name still takes the full lane. `report.json`'s `slot.lane` reports the lane chosen. A run mixing a quick-eligible check with `types`/`lint` or a tool-scoped command queues in subset, and so does a listed suite beside an impact subset of 5 or more files.
- A CI-answered suite (`ci-source.md`) takes no slot while CI answers it. If it fails, its local flaky retry takes a quick-lane slot when it names at most 4 files, else a subset-lane slot, and only when a retry actually spawns. A run whose every suite CI answers, with no local retry, takes no slot, and neither does a run with no local check.
- Under `localRuns: "on-request"` (`ci-source.md`) a CI-declared suite runs here only with `--local`. A run that exits 3 has taken no slot. <!-- local-run: defines -->
- `--baseline` adjudication always takes its own full-lane slot, after the checks' slot is released, and only once a rerun will actually spawn: an adjudication refused before any rerun (no `--baseline-cmd` for a failing check, an unparseable log, no failing file present at base) takes none. Its reruns and its base-side full run queue behind every other full-lane holder.
- A nested `verify.js` (inheriting `CT_TEST_SUITE_SLOT_HELD=1`) takes no slot, so it never waits on its parent; neither does any other runner that honors that variable.

## How many slots

The count bounds only runs that take a slot: on a machine whose lane holds, the lane bounds the runs it holds for in a repository that set no limit. `verify-suite-slots: 1` written in `.claude-tweaks/policy.yml` is a limit, like any value there, a value the user-wide factory policy supplies (`CLAUDE_TWEAKS_FACTORY_POLICY` or `~/.claude-tweaks/factory-policy.yml`, which limits every repository on the machine), or a declared `concurrency.suiteSlots`; the `--default-suite-slots` value the skills pass is not one (an unset key is passed as `1` and still counts as no limit). The count, applied to all three lanes, is the first of:

1. `concurrency.suiteSlots` in `.claude-tweaks/verify-scope.json`
2. the `verify-suite-slots` policy key (`_shared/policy-schema.md`), passed by the caller as `--default-suite-slots {n}`
3. 1

The declaration beats the flag, the reverse of the usual flag-over-config order, because the declaration sits next to the suites the number describes. The flag's name says it is only a default.

The declaration block is `{ "concurrency": { "suiteSlots": N, "reruns": N, "timeoutPatterns": ["…"] } }`, each `N` a positive integer; `suiteSlots`, `reruns` and `timeoutPatterns` are the only allowed keys. Anything else fails validation with `concurrency: must be an object`, `concurrency: unknown key(s) "{k}" (allowed: suiteSlots, reruns, timeoutPatterns)`, `concurrency.suiteSlots: must be a positive integer`, `concurrency.reruns: must be a positive integer` or `concurrency.timeoutPatterns: must be an array of non-empty strings`. Without `--scope`, `verify.js` still reads this block from the default declaration (a nested run takes no slot, so only the slot count is ignored there; adjudication reads the block in a nested run too). A declaration that fails validation there prints `verify.js: concurrency ignored — {first error}` to stderr and counts as undeclared.

The two newer keys govern `--baseline` adjudication, not the slot lock. `reruns` is per checkout, one run's reruns, not machine-wide like `suiteSlots`; reruns run one at a time unless it is set, and declaring it above 1 is the opt-in for a test command that tolerates several runs sharing one checkout. `timeoutPatterns` are literal substrings of the project's own runner wording for a timeout; a match in a failing check's log counts as timeout evidence and forces the reruns serial (`verification.md`, Baseline adjudication).

A reader that knows the `concurrency` block but predates these keys rejects the whole declaration over either key, so every machine and cloud sandbox running the project's `verify.js` must be on a release that documents them before the project commits either key.

`verify.js` ignores the `CT_TEST_SUITE_SLOTS`, `CT_TEST_SUBSET_SLOTS` and `CT_TEST_QUICK_SLOTS` environment variables (the count knobs of the claude-tweaks repo's own maintainer test runner): its count comes only from the declaration, the flag or 1.

## The lock

The lock dir is `CT_TEST_SUITE_SLOT_DIR`, else `<os tmpdir>/ct-test-suite-slots`, one per machine: every run that takes a slot, from every project, queues in it together. The full lane is the directory itself, the subset and quick lanes its `subset/` and `quick/` subdirectories. Every run that takes a slot also appends `queued`, `acquired` and `released` lines to the wait log, `waits/<YYYY-MM-DD>.jsonl` (UTC day) under it, and day files older than 14 days are removed; `node tools/slot-waits.js` (a claude-tweaks maintainer tool) summarizes it per lane. A waiting run prints one stderr line, `verify.js [{lane} lane]: waiting for a test-suite slot — held by pid …` when a slot's holder blocks it, or `… — queued behind pid {n} (cwd …) since …` when an earlier waiter's ticket does, naming that process and ending with how to raise the limit (only `concurrency.suiteSlots` when the declaration set the count, since the policy key loses to it). A dead holder's slot is reclaimed.

The wait counts against the calling tool's timeout: with fewer slots than concurrent sessions, a run can queue behind several full suites before its checks start. `verification.md`'s Foreground rule says which timeout to set and how to read a call that comes back queued.

A lock dir `verify.js` cannot use (not a directory owned by this user, or not writable) prints `verify.js: suite slot unavailable — {message}` and exits 2 before the checks it was queuing for run. A directory another user owns (a shared `/tmp` on a multi-user host) is not this user's to remove, so the message also names the way out: set `CT_TEST_SUITE_SLOT_DIR` to a directory this user owns. At `--baseline` adjudication the same failure is recorded as not adjudicated (`adjudication error: suite slot unavailable — {message}`).

## While a slot is held

`verify.js` sets these for the checks it spawns:

- `CT_TEST_SUITE_SLOT_HELD=1`, so a nested runner skips the lock.
- `CT_TEST_WORKERS`: `max(1, floor(cores / (2 × slots)))` unless it is already set. A check's command reads it to cap its own parallelism:

```bash
node --test --test-concurrency=${CT_TEST_WORKERS:-4}
go test -p ${CT_TEST_WORKERS:-4} ./...
pytest -n ${CT_TEST_WORKERS:-4}
```

`CT_TEST_WORKERS` is set only below a `verify.js` that holds a slot or that runs where the lane holds for the call (there `max(1, floor(cores / 2))`, the one-slot value), and a nested `verify.js` there inherits it. It is unset in CI, in a direct run of the test command, and under any other parent runner that does not set it (such as the claude-tweaks repo's own maintainer test runner). So every use needs a default (4 above; the number is the project's choice). Without one, `--test-concurrency=` exits 9 and `go test -p ./...` takes `./...` as the `-p` value. Checks run through `cmd.exe` on Windows, which has no `:-` default: set it in a wrapper script the check command calls (`if not defined CT_TEST_WORKERS set CT_TEST_WORKERS=4`).

On SIGINT, SIGTERM or SIGHUP while holding a slot, `verify.js` sends that signal to each running check's process group and waits up to 5 seconds for them to exit, so a test runner's own teardown (containers, temp databases, worker shutdown) runs. The wait ends as soon as every group has exited (on Linux a group whose processes are all exited but not yet reaped counts as exited), and it prints one stderr line when it starts. A check's output, teardown output included, goes straight to its log file, never through a pipe, so no amount of it stalls the check during the wait. For the same reason a background process a check leaves running does not keep `verify.js` waiting, and whatever it writes after the check exits is not part of the run's result. `verify.js` then kills each tree still alive, frees the slot and exits 128 plus the signal number (130, 143, 129). During `--baseline` adjudication, adjudication's own handler also runs: it removes its scratch worktree and exits with the same code, and the slot is freed only after that removal. On Windows there is no signal to forward, so each tree is killed at once. While a slot is held each local check runs in its own session (setsid: its own process group and no controlling terminal), so a terminal's Ctrl-C reaches only `verify.js`, which forwards it, and a check that opens `/dev/tty` gets no terminal. Known limit: a SIGKILL sent to `verify.js`'s own process group does not reach a running check, so the orphaned check keeps running while its slot is reclaimed as a dead holder's.

`report.json` records the checks' slot as `slot`, the adjudication's as `baselineAdjudicated.slot`, and a CI-answered suite's local retry hold as that check's `checks.{suite}.retrySlot`: `{lane, index, waitedMs, slots, source}`, where `lane` is `full`, `subset` or `quick` and `source` is `declaration`, `flag` or `default`. `lane` is an open set: a reader must accept a lane name it does not know. A run that took no slot has no `slot` field, and a check whose retry took none has no `retrySlot`.

## Under the machine lane

In mode `holding`, the slot depends on whether the project set a limit (`## How many slots`):

- **No limit set:** when the lane holds the call `verify.js` runs under (it looks for up to 1 second; a miss takes the slot as above), the run takes no slot and writes no wait-log line. Its checks still see `CT_TEST_SUITE_SLOT_HELD=1` and a `CT_TEST_WORKERS` of half the cores. Whether or not the lane held its call, the first run in mode `holding` in such a repository prints a one-time notice saying its suites may now run side by side and how to set a limit, and a failing test check that overlapped another worktree's lane-held run gets a line naming that worktree and the time.
- **A limit set:** the run takes its slot as above, then its checks' hold takes the lane, so the suite also counts against the machine's heavy-run room.

`docs/journeys/run-suites-side-by-side-under-the-machine-lane-6860.md` walks both cases.

## Sizing

The right `suiteSlots` depends on what the suites share (one database server, one device, a port range, memory), not on core count. For runs that take a slot, a 30-minute suite with 9 sessions at 1 slot is a queue of about 4.5 hours, so raise the count until the shared resource, not the queue, is the limit. A repository whose suites share a database or a port sets `concurrency.suiteSlots`, so its suites keep their own limit when the machine's lane holds.
