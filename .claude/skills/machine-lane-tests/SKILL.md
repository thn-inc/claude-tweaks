---
name: machine-lane-tests
description: Use when writing or changing a test for the machine lane - plugin/bin/lib/lane/, plugin/bin/lib/hooks/lane.js, plugin/bin/lane-watcher.js or the ct-lane CLI - especially one that turns the lane on, starts a real watcher, reads a CPU figure or lists real processes. Covers isolating both lane folders, the ambient variables that switch the lane off, stopping every process a test starts, CPU-time rather than wall-time burns, and the sandbox that refuses /bin/ps. Keywords - lane, CT_LANE_HOME, CT_LANE_TMP, effectiveMode, CI, CLAUDE_CODE_REMOTE, watcher, call marker, cpuMs, /bin/ps, sandbox-refused-suites.
---

# Machine lane tests

The lane keeps state in two machine-wide folders and starts detached processes that outlive the call that started them, so a test that leaks writes into the live lane every session on this machine reads, and a test that leaks a process leaves it running. The design is in `docs/superpowers/specs/2026-12-07-extend-the-machine-wide-suite-slot-plugin-bin-lib/design.md`; the hook side's contract is `docs/hooks.md`'s "Machine lane" bullet.

## Rules

1. **Point both folders at the test's own scratch.** `plugin/bin/lib/lane/paths.js` reads `CT_LANE_HOME` (else `$HOME/.claude-tweaks/lane`: mode, weights tables, day log) and `CT_LANE_TMP` (else `<tmpdir>/ct-lane`: entries, claims, F4 call markers). Set both in the env the code sees; a test that sets only one writes the other into the machine's live lane.
2. **Blank the variables that switch the lane off.** `lib/lane/mode.js`'s `effectiveMode` is off on win32, under any non-empty `CI` and under `CLAUDE_CODE_REMOTE`. A lane-on test passes `CI: ''` and `CLAUDE_CODE_REMOTE: ''` beside `CT_LANE_HOME`, or it passes locally and fails only in GitHub CI (`0351b4c`). A test of the off reasons sets each one and asserts the reason.
3. **Hand env in, never read `process.env`.** Hook-side lane code takes `env` as an argument (`lib/lane/table.js`'s `nominate`), and `plugin/bin/lib/hooks/lane.js` is in `tests/hooks-event-env-conformance.test.js`'s module list; follow `hook-event-in-process-tests` for an event test.
4. **Stop every process the test starts by what the test holds.** A real watcher ends its shell search when its call marker (`{CT_LANE_TMP}/calls/{tool_use_id}`) is removed, so a test stops it by unlinking the marker; a stand-in session is stopped by the pid the test captured, in a `finally` (`tests/hooks-lane-recording.macos.test.js`). Never stop by name: `pkill` and `killall` reach every session's processes.
5. **Burn CPU time, not wall time, when asserting a CPU figure.** A busy loop on `Date.now()` gets less CPU on a loaded machine, so `tests/bin-lib/lane/watcher.macos.test.js`'s AC13.1/AC13.2 miss their `cpuMs >= 1500` floor under load. Loop on `process.cpuUsage()` until the target CPU time is spent, as `tests/hooks-lane-recording.macos.test.js`'s `BURN` does, so load lengthens the call instead of starving the figure.
6. **A test that runs the real `/bin/ps` is refused in the engine's Test sandbox** (`spawnSync /bin/ps EPERM`, #6933). Inject the process list where the code takes one (`listProcesses`); a test whose spawned child must find a lane-held call holds it under the child's own pid with `laneFixture`'s `runHeld`, so the ancestor walk stops at the child and lists nothing (`suite-slot-test-env`). A case that must keep the real `ps` (the ancestor climb over a real listing, a real `claimShell`) goes in its own `*-real-ps.test.js` suite, listed in `tests/sandbox-refused-suites.txt` under a `# refused: setuid ps — …` comment; `tests/engine-refused-list.test.js`'s `CAUSES` proves the suite really reaches `ps`, so a new way of reaching it extends `CAUSES` (`watcher-real-ps.test.js`, `queue-real-ps.test.js`, #6945).
7. **A change to command naming is a change to the weights table's contract.** `lib/lane/names.js`'s names are the table's stored keys, so a naming change goes by expand-contract and keeps every learned row readable under its old name.

## Reference

- Code: `plugin/bin/lib/lane/` (`paths.js`, `mode.js`, `watcher.js`, `table.js`, `names.js`), `plugin/bin/lib/hooks/lane.js`, `plugin/bin/lane-watcher.js`
- Tests: `tests/bin-lib/lane/`, `tests/bin-lib/hooks/lane.test.js`, `tests/hooks-lane-recording.test.js`, `tests/hooks-lane-recording.macos.test.js`
- Docs: `docs/hooks.md` ("Machine lane"), `docs/reference/heavy-run-lane-probes.md`, `docs/journeys/let-sessions-record-heavy-runs-6858.md`
- Related skills: `hook-event-in-process-tests`, `suite-slot-test-env`, `lock-race-test-seam`, `shell-scanner-bash-differential`
