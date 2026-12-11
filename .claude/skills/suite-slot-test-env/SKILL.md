---
name: suite-slot-test-env
description: Use when writing or reviewing a test that spawns `plugin/bin/verify.js` or `tools/run-tests.js` as a child, or calls `holdSlot` in-process, and especially one that claims a run takes, waits for, skips or releases the machine-wide suite slot. Covers why the suite's own runner makes such a test prove nothing by default, building the child env with `tests/helpers/suite-slot-env.js`, the HELD=1 default every other spawn helper owes, and bounding a hang with the spawn timeout. Keywords - suite slot, slotEnv, CT_TEST_SUITE_SLOT_HELD, CT_TEST_SUITE_SLOT_DIR, CT_TEST_WORKERS, NODE_TEST_CONTEXT, run-tests.js, verify.js child, machine-wide lock, nested run, holdSlot.
---

# Suite slot test env

`tools/run-tests.js` holds a machine-wide suite slot for the whole `npm test` run and spawns its `node --test` child with `CT_TEST_SUITE_SLOT_HELD: '1'`. `verify.js` reads that as "a parent already holds a slot" and takes none (`holdSlot` in `plugin/bin/lib/verify/slot.js` returns `null`; `nestedRun` in `plugin/bin/verify.js`). A test that spawns `verify.js` with `process.env` therefore inherits HELD=1, and an assertion that the run took, waited for or released a slot is checked against a run that never touched the lock. Strip only HELD and the child contends on the real lock dir under the real tmpdir, queued behind every other session's suite on the machine (#5119).

## Tests that exercise the slot

Build the child env with `slotEnv(dir, extra)` from `tests/helpers/suite-slot-env.js`. It:

- deletes `CT_TEST_SUITE_SLOT_HELD`; `CT_TEST_WORKERS` (set when the suite itself runs under a slot-holding `verify.js`, and a value already set wins over the cap `holdSlot` computes); the slot-count knobs `CT_TEST_SUITE_SLOTS`, `CT_TEST_SUBSET_SLOTS` and `CT_TEST_QUICK_SLOTS` that `tools/run-tests.js` reads; and `NODE_TEST_CONTEXT`, which makes a nested `node --test` run its files as a worker;
- points `CT_TEST_SUITE_SLOT_DIR` at the test's own temp `dir`, never the shared `<tmpdir>/ct-test-suite-slots`;
- points `CT_LANE_HOME` and `CT_LANE_TMP` at `<dir>/lane-home` and `<dir>/lane-tmp`, which are never created (#6860), so the heavy-run lane (`plugin/bin/lib/lane/`) reads as mode off and a child on a machine whose real lane is holding still takes its slot; mode off creates nothing, so a test's `readdirSync(dir)` is unchanged;
- applies `extra` last, so a test of the nested-run path passes `slotEnv(dir, { CT_TEST_SUITE_SLOT_HELD: '1' })` and still gets a private lock dir.

The `#5119` tests in `tests/bin-lib/verify/cli-slot.test.js`, `cli-slot-queue.test.js` and `cli-slot-signals.test.js` are the worked example; `ci-cli.test.js` and `impact-cli.test.js` use the same helper. An in-process `holdSlot` test passes an explicit `env` object, never `process.env` (`hold` in `tests/bin-lib/verify/slot.test.js`). `withSandbox` in `tests/run-tests-isolation.test.js` predates the helper and strips the same keys inline for `tools/run-tests.js` children.

A `tools/run-tests.js` child that names at most 4 test files (file operands, `--files-from`, impact selection) takes the quick lane (`<dir>/quick`); a larger subset takes the subset lane (`<dir>/subset`), and a whole-suite run the full lane (`<dir>`). A test that lists the slot dir sees `quick/`, `subset/` and `waits/` (the wait log, `waits/<YYYY-MM-DD>.jsonl`) beside the lock files, so an assertion that the dir is empty or holds only `slot-*.lock` files must allow for them. To assert which lane a runner child took, read the `lane` field of its wait-log line, or name the lane's lock directory in an explicit `fs.existsSync` assertion; an empty-directory `readdirSync` check proves the lane only by throwing on a missing directory, which reviewers misread as asserting nothing.

A `verify.js` child picks its lane from the checks it runs, not from a file count alone: `full` when any local check runs a full-suite command, `quick` when every local check is a declared suite listed in `subsetLaneSuites` (running its declared command) or the impact subset of at most 4 files, `subset` otherwise (`chooseLane` in `plugin/bin/lib/verify/slot.js`; a flaky retry of a CI-answered suite holds its own slot, quick for at most 4 files, recorded as the retried check's `retrySlot`). It holds the same slot count in every lane and ignores the `CT_TEST_*_SLOTS` knobs. Assert the lane through the report's `slot.lane` (`withoutWait` in `tests/bin-lib/verify/cli-helpers.js` drops `waitedMs` for a whole-object compare) or the `lane` field of its wait-log line, as `impact-cli.test.js` and `ci-cli.test.js` do.

## Tests that exercise the heavy-run lane

Since #6860 `verify.js`, `plugin/bin/test-run.js` (`ct-test-run`) and `tools/run-tests.js` join the machine-wide heavy-run lane, so a test that spawns one of them must isolate the lane home as well as the suite slot; otherwise its child reads the machine's real lane, and the test either proves nothing or waits behind, and writes run lines into, the real one. `slotEnv`'s default covers every test that is not about the lane (lane off, above). A test whose child must meet a lane (holding, a held call, a declared limit) builds a private one with `laneFixture({ mode })` from `tests/helpers/lane-fixture.js`: a scratch home and tmp, the mode file written by the real writer, and `holdCall({ shellPid, weight, repository })` to hold a call the way the lane's watcher does. Pass `lane.env` in `slotEnv`'s `extra` so it wins over the never-created defaults, and wrap the result in `laneChildEnv`, which deletes `CI` and `CLAUDE_CODE_REMOTE` (either forces the lane off, `plugin/bin/lib/lane/mode.js`): `laneChildEnv(slotEnv(dir, { ...lane.env, ...extra }))`, as `tests/bin-lib/verify/cli-slot-lane.test.js`, `tests/run-tests-lane.test.js` and the AC17.1 test in `tests/bin-lib/test-runs/lane.test.js` do. `withSandbox` in `tests/run-tests-isolation.test.js` sets the same two variables under its sandbox for its `tools/run-tests.js` children.

A test whose child must find a lane-held call spawns it with the fixture's `runHeld(file, args, { cwd, env, timeout, killSignal })`, not `holdCall({ shellPid: process.pid })`. It spawns the child and then holds the call with the child's own pid as `shellPid`, so the child's ancestor walk finds the hold at its own pid and never lists processes, which the engine's Test sandbox refuses (`spawnSync /bin/ps EPERM`, #6945). `env` is required (it throws without one, since a child on `process.env` reads the machine's lane): pass `laneChildEnv(slotEnv(dir, { ...lane.env, ...extra }))`. It resolves on close with `{ code, signal, stdout, stderr, pid, entry }`, `entry` being the hold's file, and kills the child with `killSignal` (default `SIGKILL`) past `timeout` (default 60000). `laneHeld` in `tests/bin-lib/verify/cli-slot-lane.test.js`, `tests/run-tests-lane.test.js` and the AC2.1 test in `tests/bin-lib/test-runs/path.test.js` use it. A `shellPid: process.pid` hold is found by the child only through an ancestor climb over the real process list, so keep it to tests where the child never looks the hold up (a declared limit or an inherited HELD=1 returns first, as in `laneHeldOwn`), or put the case in a suite listed in `tests/sandbox-refused-suites.txt` (`machine-lane-tests` rule 6).

## Every other spawn helper defaults to HELD=1

A helper that spawns `verify.js` and is given no env defaults the child to `{ ...process.env, CT_TEST_SUITE_SLOT_HELD: '1' }`, never bare `process.env` (`runCli` in `cli.test.js` and `impact-cli.test.js`, `fakeGhEnv` in `ci-cli.test.js`, `nestedRunEnv` in `cli.test.js`; commit `7a0dd1776`). Under `npm test` the two are the same. A direct `node --test <file>` has no runner and no HELD, so a bare `process.env` default sends every run in that file through the real machine-wide slot. Only tests that exercise acquisition opt back in, through `slotEnv`.

## A hang fails through the spawn timeout

A test that waits on a slot-holding child bounds it with the spawn's own `timeout` and `killSignal: 'SIGKILL'` (`spawnVerifyWithScript` in `cli.test.js`), so a stuck child becomes a failed assertion, never a stuck suite. Never assert a wall-clock budget to catch a hang: under bounded test concurrency and sibling sessions, elapsed time tracks machine load, not the code.

## A fake-clock world bounds its fake time

A test that drives a slot- or queue-waiting loop in-process, with a fake `now` and a `sleep` that advances the clock and resolves at once, has no spawn timeout to fall back on: the loop never yields to the event loop, so no timer (the runner's per-test timeout included) can end it, and a stop path that ignores its halt spins until V8 runs out of memory instead of failing. Give the fake `sleep` a ceiling: throw once the target time passes the longest the code under test can legitimately run, plus a margin, so the bug fails on an assertion. `fakeWorld` in `tests/lane-replay.test.js` throws past the replay window's end plus one hour (#6864).

## A slot-holding `--baseline` child writes under its own temp dir

A `verify.js --baseline` child that holds a slot checks the base out at `<os tmpdir>/ct-verify-base/<repo-key>/slot-<index>/wt`, keyed by the repository and the slot's lock dir, and the `slot-<index>/` directory outlives the run (`slotScratchPath` and `addWorktree` in `plugin/bin/lib/verify/baseline.js`, #5150). `slotEnv` leaves the child's temp dir alone. Under `tools/run-tests.js` every test file in the run shares one `TMPDIR`, so a test that asserts the scratch path, or that the temp dir holds no `ct-verify-base-*` path, passes a private one in `extra`: `slotEnv(dir, { TMPDIR: t, TMP: t, TEMP: t })` (`os.tmpdir()` reads `TEMP`/`TMP` on Windows), as the AC5.1 `--baseline` test in `cli.test.js` does. Without it, a direct `node --test` of the file also leaves a `ct-verify-base/<repo-key>/` directory in the real temp dir on every run.

## A bare `tools/run-tests.js` child runs the whole set under the runner

Since #5319 a bare `tools/run-tests.js` (no arguments) selects test files by impact, except when `resolveRunMode` sees `CI` set to any non-empty value or `CT_TEST_SUITE_SLOT_HELD=1`; then it runs the whole set. A test child inherits HELD=1 from `npm test` and `CI` from a CI job, so it never reaches the selection path by default. A test of that path strips both: `withSandbox` (or `slotEnv`) for HELD, plus `delete env.CI` (neither helper removes it), as AC3.7 in `tests/run-tests-isolation.test.js` does. A caller that wants the whole set passes `--full` rather than relying on the inherited variable: `tools/test-impact.js trace` spawns `run-tests.js --full` (`tests/test-impact-cli.test.js`).

## A fixture tree for a `tools/run-tests.js` child lives under the temp dir

`tools/run-tests.js` resolves its roots and the `node --test` cwd against a fixed repository root, so a fixture of test files placed outside the checkout used to be unreachable, and tests wrote it into the checkout instead, where an interrupted run leaves it behind. Since #6644 the child env takes `CT_RUN_TESTS_REPO_ROOT`, which replaces that root. Make the fixture root with `scratchDir(prefix, { realpath: true })`, put the fixture directories under it, pass `CT_RUN_TESTS_REPO_ROOT: fixtureRoot` in `slotEnv`'s `extra`, and spawn with `cwd: fixtureRoot` so relative operands resolve there too (`run` in `tests/run-tests-exclude.test.js`). The variable is a test seam only; nothing outside a test sets it.

## A `tools/run-tests.js` child's macOS decision reads `CT_RUN_TESTS_PLATFORM`

Since #6643 the runner leaves `*.macos.test.js` files out of every run but `--macos`, and decides what `--macos` (or a named macOS-only file) does by `CT_RUN_TESTS_PLATFORM`, else `process.platform` (`MACOS_PLATFORM` in `tools/run-tests.js`). A test proves the off-darwin path on any host by passing `CT_RUN_TESTS_PLATFORM: 'linux'` in `extra`. `slotEnv` does not strip it, so a value exported in the caller's shell flips every darwin-arm case: delete it from the env unless the test sets it, as `run` in `tests/run-tests-macos.test.js` does. A fixture tree for these tests is a `CT_RUN_TESTS_REPO_ROOT` tree (above) whose `tests/` holds both kinds of file, and a `marker` file a fixture writes when it runs proves a left-out file never started.

## Anti-patterns

| Pattern | Why it fails |
|---|---|
| Spawning `verify.js` with `process.env` in a test that asserts slot behavior | Under `npm test` the child inherits HELD=1 and takes no slot, so the assertion measures a run that never touched the lock |
| Deleting only `CT_TEST_SUITE_SLOT_HELD` | The child uses the real machine-wide lock dir, an inherited `CT_TEST_WORKERS` overrides the computed cap, and an inherited `NODE_TEST_CONTEXT` changes how a nested `node --test` runs |
| A spawn helper whose no-env default is bare `process.env` | A direct `node --test` of that file queues every run on the real lock |
| Asserting elapsed time to catch a hang | Load-sensitive; the spawn timeout turns the hang into a failure instead |
| Passing a `laneFixture` env without `laneChildEnv` | In a CI job or a cloud session `CI` or `CLAUDE_CODE_REMOTE` forces the lane off, so the test passes against the lane-off path while claiming lane behavior |
| Holding the lane under the test's own pid (`holdCall({ shellPid: process.pid })`) for a child that must find the hold | The child finds it only by climbing its ancestors through `/bin/ps`, which the engine's Test sandbox refuses, so the suite fails there; use `runHeld` |

## Reference

- Code: `plugin/bin/lib/suite-slot.js` (the lock), `plugin/bin/lib/verify/slot.js` (`holdSlot`), `tools/run-tests.js` (sets HELD=1 for its child)
- The typed-run entry (`plugin/bin/test-run.js`, the `ct-test-run` command, #6629) takes a slot the same way, so its tests (`tests/bin-lib/test-runs/path.test.js`, `tests/bin-lib/verify/cli-test-path.test.js`) build every child env with `slotEnv(dir, extra)` and bound a wait with the spawn's `timeout` and `SIGKILL`, exactly as above
- Helper: `tests/helpers/suite-slot-env.js`
- Contract: `plugin/skills/test/suite-slots.md`
- Related skills: `lock-race-test-seam` (proving the read-modify-write lock in `plugin/bin/lib/file-lock.js`, a different lock)
