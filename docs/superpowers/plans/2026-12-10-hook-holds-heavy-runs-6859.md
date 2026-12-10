# Hook Holds Heavy Runs Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** In holding mode, the PreToolUse Bash hook waits (bounded) for room on the machine lane before a heavy call starts, hands the weight to the call's watcher, and lets the call start; the watcher also keeps its run when its entry is briefly missing (order #6852 row F5).

**Architecture:** `plugin/bin/lib/hooks/lane.js`'s synchronous `beforeCall` gains a holding branch that builds one waiting entry and calls `waitForRoom` (`plugin/bin/lib/lane/queue.js`, #6856) once, then calls `startWatcher` with `waitedMs`, `startedWithoutRoom` and `entryId` from its return. Both hook paths already call `beforeCall` after the outcome is decided and before the process prints/exits, so the wait sits there with no new call site. The PreToolUse Bash registration gains `"timeout": 360`. Separately, `plugin/bin/lib/lane/watcher.js` writes its entry again (same id, with `shellPid`) when the `shellPid` update meets ENOENT, as its takeover already does.

**Tech Stack:** Node 18+ CommonJS, `node:test`, no new dependencies.

**Spec:** `.claude-tweaks/pipelines/2026-12-10T072641-spec-6859/work/6859-spec.md` (record #6859) plus order #6852's Cross-Spec Promises row F5 (owner #6859).

**Scope keywords:** beforeCall, waitForRoom, startWatcher, takesLaneItself, MAX_HOOK_HOLD_MS, NO_FIT_WAIT_MS

## Global Constraints

- The lane ships switched off; only a person changes its mode. Build nothing that writes `mode.json` or calls `writeMode` outside tests.
- The wait must never print: no `systemMessage`, no `additionalContext`, nothing on stdout or stderr from the lane. The outcome the hook returns after a wait is exactly the one it would return with no wait.
- No call is refused or rewritten by the lane; any lane fault starts the call (fail open).
- Never hold the lane lock while sleeping; the hook takes no lock of its own (`waitForRoom` owns polling and locking).
- The entry has no `waitedMs` or `startedWithoutRoom` field; those travel only in the watcher spec. Use Lane files and mode's entry field names exactly; add no second store.
- Hook modules never read `process.env` or `process.cwd()` (`tests/hooks-event-env-conformance.test.js` scans `plugin/bin/lib/hooks/lane.js`): pass `env`, `homedir` (`ctx.homeDir()`) and `tmpdir` (a string) into `waitForRoom`'s `deps` explicitly, since `laneDeps` (`plugin/bin/lib/lane/weight.js:95`) defaults `env` to `process.env` and `homedir`/`tmpdir` to `os` calls.
- Governing project skill `machine-lane-tests` (quoted verbatim): "1. **Point both folders at the test's own scratch.** `plugin/bin/lib/lane/paths.js` reads `CT_LANE_HOME` (else `$HOME/.claude-tweaks/lane`: mode, weights tables, day log) and `CT_LANE_TMP` (else `<tmpdir>/ct-lane`: entries, claims, F4 call markers). Set both in the env the code sees; a test that sets only one writes the other into the machine's live lane." / "2. **Blank the variables that switch the lane off.** … A lane-on test passes `CI: ''` and `CLAUDE_CODE_REMOTE: ''` beside `CT_LANE_HOME`, or it passes locally and fails only in GitHub CI (`0351b4c`)." / "4. **Stop every process the test starts by what the test holds.** … a stand-in session is stopped by the pid the test captured, in a `finally` … Never stop by name: `pkill` and `killall` reach every session's processes." / "6. **A test that runs the real `/bin/ps` is refused in the engine's Test sandbox** (`spawnSync /bin/ps EPERM`, #6933). Inject the process list where the code takes one (`listProcesses`)…"
- Governing project skill `hook-event-in-process-tests` (quoted verbatim): "1. **Call the event through `runHookCli`, never `runCli` or `spawnCli`.**" and "| Testing a hook feature that switches itself off under an ambient variable with that variable inherited | … Blank both in the overrides: `hookEnv({ CI: '', CLAUDE_CODE_REMOTE: '' })` (`tests/hooks-lane-recording.test.js`, `0351b4c`) |"
- Governing project skill `lock-race-test-seam` (quoted verbatim): "Delete the `withLock` wrapper (or the lock acquisition) and run the seam test … A race test not run against the lock-removed code has not been shown to test the lock." and "**Mutate at load, not in the tree.** … A `--require` preload that rewrites the target module's source as Node loads it leaves the shared tree untouched". Applied here to the F5 guard: the go-red proof reverts the new ENOENT branch.
- Slot isolation: in-process lane tests also set `CT_TEST_SUITE_SLOT_DIR` to a scratch folder (as `tests/bin-lib/lane/queue.test.js`'s `lane()` does) so the machine's live suite-slot holders never count as outside weight.

## Review Focus

1. A hook killed mid-wait (the person pressed Esc) must leave only a dead waiting entry that the next reader removes with no line (AC7) — no marker or spec file left that a watcher could adopt. The F4 call marker is therefore written after the wait, immediately before `startWatcher`, never before `waitForRoom`.
2. A measuring-only or not-heavy call in holding mode must not wait (Deliverable 1): pinned in Task 2's "never waits" test.
3. An entry missing for an instant at the watcher's `shellPid` update (F5) must not lose the run: pinned in Task 1 with an interleave seam and a go-red revert.
4. `waitForRoom` must receive `env`/`homedir`/`tmpdir` from the hook's context, never the process's: pinned by running Task 2's tests through the env tripwire (Task 3 calls `run()` via `runHookCli` once) and by asserting the waiting entry lands under the fixture's `CT_LANE_TMP`.
5. A wait past 60 s must not be cut by Claude Code's default hook timeout: `"timeout": 360` on exactly one registration (Task 4), and the 300 s hold measured live (Spec ASSUMPTION, see Task 0 note).

**Task 0 note (ASSUMPTION — verify at build):** the spec's Gotcha that a 300 s PreToolUse hold under `"timeout": 360` lets the call run in top-level, subagent and headless sessions is being probed live by the controller before dispatch of Task 4's docs; its result is logged to `decisions.md`. If any initiator fails, `waitForRoom` is not shortened; the finding goes to the maintainer and the lane stays recording (the spec's fallback) — no plan change.

---

### Task 1: The watcher keeps its run when its entry is missing for an instant (F5)

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/lane/watcher.js` (the `own()` closure and the "Found: record the shell" block, lines ~76–96 and ~199–216)
- Test: `tests/bin-lib/lane/watcher.test.js` (replace the test at line ~1496 "an entry lost at updateEntry means no closing line"; add one race test)

**Interfaces:**
- Consumes: `deps.updateEntry(file, patch) -> entry` (returns the merged entry), `deps.writeEntry(dir, entry) -> path`, `restoreEntry(file, entry) -> boolean` and `takeForRemoval(file) -> entry|null` from `plugin/bin/lib/lane/entries.js`.
- Produces: no new export. Behavior: on ENOENT from the `shellPid` update, the watcher writes `{ ...lastKnownEntry, pid: deps.pid, shellPid }` with the same id via `deps.writeEntry(dir, …)` and continues to sample and write the closing line.

- [ ] **Step 1: Write the failing tests** in `tests/bin-lib/lane/watcher.test.js` using the file's `watchWorld`, `specOf`, `procs`:
  - Replace "an entry lost at updateEntry means no closing line" with `test('F5: an entry gone at the shellPid update is written again with the same id and the run is measured', …)`: same listing (unlink every entry at `e === 0`), then assert `w.entries()` is empty after the run (the watcher removed its own entry at the end), `w.lines().length === 1` with `ended: 'done'`, and `w.measurements.length === 1`; and capture, from inside a wrapped `deps.updateEntry`/`deps.writeEntry`, that the rewritten entry has the original id, `pid: WATCHER` and `shellPid: SH`.
  - Add `test('F5 race: a reap that takes and puts back the entry around the shellPid update keeps one entry, the watcher\'s, with its shell', …)` for holding mode (`specOf({ mode: 'holding', entryId: 'E5' })`, an `E5` running entry written before the run as AC15.1 does): wrap `w.deps.updateEntry` so that on the call whose patch has `shellPid` it first does `taken = entriesMod.takeForRemoval(file)` (the reaper's take), then delegates (which throws ENOENT). Cover both orders of the reaper's put-back, one test each: (a) **put-back after the rewrite** (F5's order) — wrap `w.deps.writeEntry` so that, after delegating on the rewrite call, it runs `restored = entriesMod.restoreEntry(file, taken)`; assert `restored === false` (the watcher's rewrite already held the path); (b) **put-back before the rewrite** — the `updateEntry` wrapper calls `restoreEntry(file, taken)` in a `finally` (returns `true`), and the watcher's rewrite then replaces the restored copy. In both, assert each wrapper fired once, the entry read back mid-run (capture inside the listing after the update) has `id: 'E5'`, `pid: WATCHER`, `shellPid: SH`, and the run ends with one `done` line.

- [ ] **Step 2: Run to verify they fail**

Run: `node --test --test-name-pattern "F5" tests/bin-lib/lane/watcher.test.js`
Expected: FAIL (the watcher stops as a lost entry: no line, no measurement).

- [ ] **Step 3: Implement in `plugin/bin/lib/lane/watcher.js`**: keep the last entry the watcher owns (`ownedEntry`): set it from `deps.updateEntry`'s return in the takeover (fall back to `runningEntry(spec.entryId, spec.askedAt, startedAt)` when the return is not an object), from the entry passed to `deps.writeEntry` in the ENOENT-takeover and fresh-entry branches, and from the late-start entry. In the Found block, on ENOENT from `deps.updateEntry(entryPath, { shellPid })`, set `entryPath = deps.writeEntry(dir, { ...ownedEntry, pid: deps.pid, shellPid })` instead of `lost = true`; delete the `lost` flag and its early return. Update the header comment and the "An entry lost here…" comment to say the entry is written again, as the takeover does (#6852 F5: a reap's take-and-put-back leaves the path empty for an instant).

- [ ] **Step 4: Run to verify they pass, then the whole file**

Run: `node --test tests/bin-lib/lane/watcher.test.js`
Expected: PASS, all tests.

- [ ] **Step 5: Go-red proof** — revert only the new ENOENT branch (restore `lost = true; entryPath = null;` and the early return) with a `--require` load-time mutation preload in the session scratch directory (never edit the tree), run `node --require <preload> --test --test-name-pattern "F5" tests/bin-lib/lane/watcher.test.js` and confirm both F5 tests fail; quote the output in the report.

- [ ] **Step 6: Commit**

```bash
git add plugin/bin/lib/lane/watcher.js tests/bin-lib/lane/watcher.test.js
git commit -m "Keep a watcher's run when its entry is briefly missing — #6852 F5"
```

### Task 2: beforeCall waits in holding mode, skips takesLaneItself, fails open, hands off

**Role:** judgment
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/hooks/lane.js` (`beforeCall`, header comment)
- Create: `tests/bin-lib/hooks/lane-hold.test.js`

**Interfaces:**
- Consumes: `lookupCall(table, commands) -> { heavy, weight, usualRunMs, waitBoundMs, takesLaneItself, heavyNames, measuringNames, unknownNames }` (`plugin/bin/lib/lane/table.js:87`); `waitForRoom({ entry, deps }) -> { startedWithoutRoom, waitedMs, entryId, unavailable? }` (`plugin/bin/lib/lane/queue.js`); `newEntryId({ now, pid }) -> '<ms>-<pid>-<hex>'` (`plugin/bin/lib/lane/entries.js`); `startWatcher(spec, overrides) -> { started, pid } | { started: false, reason }` (`plugin/bin/lane-watcher.js`).
- Produces: `beforeCall(ctx, deps)` stays synchronous, returns `undefined`. New `deps` keys: `sleep(ms)` (default: `waitForRoom`'s own `Atomics.wait`, i.e. omit the key), `pid` (default `process.pid`), `isAlive`, `osImpl`, `listProcesses`, plus existing `now`, `tmpdir`, `platform`; overridable `deps.lane.waitForRoom`. Task 3 passes these through from `pre-tool-use.js` as `deps.laneDeps`.

Behavior to implement (in order, inside the existing try):
1. After `lookupCall`: if `placed.takesLaneItself` → return (no wait, no marker, no watcher) in recording and holding. Then the existing `sessionPid` resolution and its early return run **before** step 2, so a call that can have no watcher never joins the queue (test: `holding: a call with no valid session pid never waits` — `CLAUDE_PID` unset and `deps.parentPid: 0`; the `waitForRoom` spy is not called).
2. If `state.mode === 'holding' && placed.heavy`: build the waiting entry exactly `{ v: 1, id: newEntryId({ now: askedAtMs, pid }), kind: 'call', state: 'waiting', pid, shellPid: null, callId, sessionId, asker, agentId, repositoryKey: repo.key, repository: repo.repository, worktree: repo.worktree, commands: <names of heavy and measuring commands, in call order>, weight: placed.weight, waitBoundMs: placed.waitBoundMs, askedAt, startedAt: null, mode: 'holding' }` (`askedAt` = the hook's start, the same `now` read already taken), and call `waitForRoom` once with `deps: { env, homedir: ctx.homeDir(), tmpdir: <the tmpdir string laneOn used>, platform, now, sleep?, isAlive?, osImpl?, listProcesses? }` (only keys present in the hook's deps besides env/homedir/tmpdir/platform/now). A throw from it ends the step: no marker, no watcher.
3. `waitedMs/startedWithoutRoom/entryId`: from the return when it has no `unavailable`; when `unavailable` is set → `entryId: null`, `startedWithoutRoom: false`, `waitedMs: now() - askedAtMs` on the hook's clock.
4. Only then write the F4 marker (moved below the wait for every mode — Review Focus 1) and call `startWatcher` once with the spec #6858 builds plus those three fields. On `started: false`, leave the running entry as it is (the grace rule removes it).
5. Recording mode, measuring-only, not-heavy and unknown calls: unchanged from today (no `waitForRoom` call).

Fixture (reuse `tests/bin-lib/hooks/lane.test.js`'s `fixture` shape, copied into the new file, plus): mode `holding` in `mode.json`; table rows by name via `commandsOf` (Scene 3's row `apps/web · pnpm vitest run`: `{ state: 'heavy', weight: 4, usualRunMs: 41000 }`); env `{ CT_LANE_HOME, CT_LANE_TMP, CT_TEST_SUITE_SLOT_DIR: <scratch>, CLAUDE_PID: '4242' }`; deps `{ now: () => t, sleep: (ms) => { t += ms; onSleep?.(); }, pid: 4343001, isAlive: (pid) => livePids.has(pid), osImpl: { availableParallelism: () => 12 }, listProcesses: () => [], startWatcher spy via deps.lane.startWatcher }`; occupying entries written with `writeEntry(ensureEntriesDir(tmp), { …, state: 'running', pid: <alive>, weight })`.

- [ ] **Step 1: Write the failing tests** in `tests/bin-lib/hooks/lane-hold.test.js` (one `test(...)` per line; title starts with the clause ids):
  - `AC1.1 AC1.2: recording mode on a full lane returns at once; waitForRoom is not called and the watcher spec has waitedMs 0, startedWithoutRoom false, entryId null`
  - `AC2.1: holding, 12 cores, nothing in use: cd apps/web && pnpm vitest run (weight 4) returns at once with waitedMs 0`
  - `AC3.1 AC3.2: holding, 12 of 12 in use by live entries, usual run 41 s: waits 82 s; spec waitedMs 82000, startedWithoutRoom true` — clock advanced only by `sleep`.
  - `AC4.1 AC4.2 AC4.3 AC4.4 AC4.5 AC4.6 AC4.7: the bound on a full lane by usual run` — table-driven: 9000→20000, null→20000, 41000→82000, 150000→120000, 250000→20000, 360000→240000; each returns with `startedWithoutRoom: true`.
  - `AC5.1 AC5.2: a later weight-2 call passes an earlier weight-4 waiter under 60 s, not after` — 10 of 12 in use, a waiting entry of weight 4 with `askedAt` 30 s ago → later call admitted at once (`waitedMs 0`); same with `askedAt` 60 s ago → later call waits (`waitedMs > 0`).
  - `AC6.1: weight 16 on 12 cores waits while any weight is in use and starts once nothing else is` — `onSleep` removes the occupying entry after the 3rd sleep; `startedWithoutRoom: false`, `waitedMs 3000`.
  - `AC8.1: two heavy commands (8 s weight 1, 41 s weight 4) wait as weight 4 with bound waitBoundMs(49000) = 98000` — assert the waiting entry's `weight` and `waitBoundMs` (captured from a wrapped `deps.lane.waitForRoom` that delegates to the real one) and `waitedMs 98000`.
  - `AC9.1: takesLaneItself returns at once and starts no watcher, in holding and in recording`
  - `AC10.1 AC10.2: the live-entries folder made unwritable during the wait fails open` — `onSleep` (2nd sleep) removes the occupier then `chmod 0o500` the entries dir (restore in `finally`); assert return `undefined`, spec `entryId: null`, `startedWithoutRoom: false`, `waitedMs` = clock elapsed before the fault (2000). Gate it with `chmodDenialSkip('root bypasses directory modes')` from `tests/helpers/root.js` (as `tests/hooks-launcher.test.js:565` does), plus the win32 skip.
  - `AC13.1 AC13.2: the hand-off keeps one entry` — after admission with room: exactly one entry file, id = the waiting entry's id, `state: 'running'`, `startedAt` set, spec `entryId` equal to it; then with the hook pid reported dead and `now` = startedAt + 10 s, `readState({ deps })` (from `plugin/bin/lib/lane/state.js`) reports `running` equal to the call's weight exactly once.
  - `AC14.1: readTable or waitForRoom throwing fails open: returns undefined, no watcher, no marker` (two sub-cases).
  - `holding: a measuring-only call and a not-heavy call never wait` (Review Focus 2) — `waitForRoom` spy not called.
  - `holding: no call marker exists while the hook waits` (Review Focus 1) — from `onSleep`, assert `{tmp}/calls/toolu_01` is absent.
  - `holding: the waiting entry carries exactly the spec's fields and lands under CT_LANE_TMP` — capture the entry from the wrapped `waitForRoom`; `deepStrictEqual` its key set against the field list above; `commands` are the heavy+measuring names in call order.

- [ ] **Step 2: Run to verify they fail**

Run: `node --test tests/bin-lib/hooks/lane-hold.test.js`
Expected: FAIL (no wait today; `waitedMs` always 0).

- [ ] **Step 3: Implement** the five behaviors above in `beforeCall`; update the module header's `beforeCall` line to name the holding wait and the takesLaneItself skip.

- [ ] **Step 4: Run to verify they pass, plus the neighbours**

Run: `node --test tests/bin-lib/hooks/lane-hold.test.js tests/bin-lib/hooks/lane.test.js tests/hooks-lane-recording.test.js tests/hooks-event-env-conformance.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add plugin/bin/lib/hooks/lane.js tests/bin-lib/hooks/lane-hold.test.js
git commit -m "Make the lane hook wait for room in holding mode — #6859"
```

### Task 3: The wait runs only after the gates decided, on both paths

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/hooks/pre-tool-use.js` (`laneBefore`, line ~2725: pass `{ spawn: ctx.spawn, ...(deps && deps.laneDeps) }`; comment names `deps.laneDeps` as the test seam for the wait's clock)
- Modify: `plugin/bin/hooks.js` (lines ~43–47: the skip-path comment states the lane's call may wait, synchronously, before `process.exit(0)`; no code change)
- Test: `tests/bin-lib/hooks/lane-hold.test.js`

**Interfaces:**
- Consumes: Task 2's `beforeCall` deps keys.
- Produces: `preToolUseHook.run(ctx, { laneDeps })` forwards `laneDeps` to `beforeCall`.

- [ ] **Step 1: Write the failing tests** (in `lane-hold.test.js`):
  - `AC11.1: a call another gate denies is denied without waiting` — `preToolUseHook.run(ctx, { laneDeps: { now, sleep, … }, testRoute: { routeBash: () => ({ action: 'refuse', message: 'no' }) } })` on a full holding lane: `permissionDecision === 'deny'`, the injected clock unchanged, no entry file written.
  - `AC3.3: the outcome after a wait equals the outcome with no wait` — same ctx run twice through `run()` with `testRoute: { routeBash: () => null }`: once on a full holding lane (clock advances 82 s), once with mode `off`; `deepStrictEqual` the two returned outcomes, and assert neither has `json.systemMessage`, `json.hookSpecificOutput.permissionDecision` or `additionalContext`.
  - `AC3: the event path through runHookCli under the env tripwire` — one `runHookCli(['pre-tool-use'], …)` call with `hookEnv({ CT_LANE_HOME, CT_LANE_TMP, CT_TEST_SUITE_SLOT_DIR, CI: '', CLAUDE_CODE_REMOTE: '' })` on an empty holding lane with the heavy row; exit 0, stdout carries no lane text (Review Focus 4).

- [ ] **Step 2: Run to verify the first two fail**

Run: `node --test --test-name-pattern "AC11|AC3.3" tests/bin-lib/hooks/lane-hold.test.js`
Expected: FAIL (`laneDeps` not forwarded: the real clock and sleep are used).

- [ ] **Step 3: Implement** the `laneBefore` forwarding and the two comments.

- [ ] **Step 4: Run**

Run: `node --test tests/bin-lib/hooks/lane-hold.test.js tests/hooks-lane-recording.test.js tests/hooks-dispatcher.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add plugin/bin/lib/hooks/pre-tool-use.js plugin/bin/hooks.js tests/bin-lib/hooks/lane-hold.test.js
git commit -m "Run the lane's wait after the gates decide, on both hook paths — #6859"
```

### Task 4: The PreToolUse Bash hook gets a 360 s timeout; docs

**Role:** integration

**Files:**
- Modify: `plugin/hooks/hooks.json` (PreToolUse `Bash` group only: `{ "type": "command", "command": "node", "args": ["${CLAUDE_PLUGIN_ROOT}/bin/hooks.js", "pre-tool-use"], "timeout": 360 }`)
- Modify: `tests/hooks-launcher.test.js` (`expectedHook(event, matcher)` adds `timeout: 360` for `PreToolUse`/`Bash` only; `assertRegistrationForm` passes `group.matcher`)
- Modify: `docs/hooks.md` (Machine lane bullet line 27–33: a new "**Hold tier, holding (#6859):**" sub-bullet — the wait via `waitForRoom`, its bound (`lookupCall`'s `waitBoundMs`; 20 s with no usual run; at most `NO_FIT_WAIT_MS` 240 s), the hand-off (`waitedMs`/`startedWithoutRoom`/`entryId` to the watcher; one entry file from join to closing line; `HANDOVER_GRACE_MS`), `takesLaneItself` calls left alone, fail open, the registered `timeout` of 360 s, and that nothing is shown; the "Log tier, recording" sub-bullet's sentence about the marker notes it is written after any wait; one clause that the watcher writes its entry again when it meets ENOENT at its takeover or its shell update (#6852 F5). Line 193, the gh read gate bullet: replace "No other hook holds a call." with a sentence naming the machine lane's wait (holding mode only, up to 240 s) as the other hold, and that the 360 s registered timeout covers both.)
- Test: `tests/hooks-launcher.test.js`

**Interfaces:**
- Consumes: `MAX_HOOK_HOLD_MS` (`plugin/bin/lib/hooks/gh-read-gate.js`), `NO_FIT_WAIT_MS` (`plugin/bin/lib/lane/wait-bound.js`).

- [ ] **Step 1: Write the failing test** `AC15.1 AC15.2: the PreToolUse Bash timeout covers the gh read gate hold plus the lane's longest wait plus 60 s, and no other registration carries a timeout` — `timeout * 1000 >= MAX_HOOK_HOLD_MS + NO_FIT_WAIT_MS + 60000` (= 360000) for that group, and every other group's hook object has no `timeout` key. Update `expectedHook` as above so AC1.1–AC1.3's form test expects the field on that one group.

- [ ] **Step 2: Run to verify it fails**

Run: `node --test --test-name-pattern "AC15" tests/hooks-launcher.test.js`
Expected: FAIL after Step 1 (no timeout registered).

- [ ] **Step 3: Edit `hooks.json` and `docs/hooks.md`** as listed. Then sweep prose that states no hook holds a call or that describes the PreToolUse registration as timeout-free: `git grep -n -i -e 'No other hook holds' -e 'no .timeout. key' -e 'has no .timeout' -e 'default command-hook timeout' -- docs plugin ':!docs/superpowers' ':!.claude-tweaks/pipelines'`; update each hit or note it as no-change in the report. Do not touch `docs/plugin-structure.md` (#6863 edits it in parallel); if its `hooks.json` line must change, report it instead.

- [ ] **Step 4: Run**

Run: `node --test tests/hooks-launcher.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add plugin/hooks/hooks.json tests/hooks-launcher.test.js docs/hooks.md
git commit -m "Give the PreToolUse Bash hook a 360 s timeout and document the lane's wait — #6859"
```

### Task 5: Real-process tests: the killed waiter and the end-to-end held call

**Role:** integration
**Review risk:** high

**Files:**
- Create: `tests/hooks-lane-holding.test.js` (AC7; runs on Linux and macOS, skipped on win32)
- Create: `tests/hooks-lane-holding.macos.test.js` (AC12; darwin only, following `tests/hooks-lane-recording.macos.test.js`'s pattern — the spec names one file, the macOS-only case follows the repo's `*.macos.test.js` convention for a real watcher)

**Interfaces:**
- Consumes: `node plugin/bin/hooks.js pre-tool-use` (real process, `HOOKS` from `tests/helpers/hook-event.js`), `node plugin/bin/lane.js state` (one JSON line), `writeMode`, `writeEntry`/`ensureEntriesDir`, `tableFile`/`repositoryOf`, `commandsOf`, `readLines`.

- [ ] **Step 1: Write the test `AC7.1 AC7.2: while the hook waits ct-lane state counts its entry; once the hook is killed the next state call shows none`** — `gitRepo()` cwd; holding mode; a heavy row (weight 4, no usual run → 20 s bound); one occupying running entry of weight `os.availableParallelism()` owned by the test's own pid; env `hookEnv({ CT_LANE_HOME, CT_LANE_TMP, CT_TEST_SUITE_SLOT_DIR, HOME: laneHome, CI: '', CLAUDE_CODE_REMOTE: '' })`. Spawn (async `spawn`) the real hook with the payload on stdin; poll `lane.js state` (poll count, not clock) until `waiting === 1`, then assert `waitingWeight === 4` and `demand === running + 4`; `SIGKILL` the hook by its captured pid; poll until it has exited; run `lane.js state` again: `waiting === 0` and no entry whose `pid` is the hook's. Remove the occupier in `finally`.

- [ ] **Step 2: Write the test `AC12.1 AC12.2: a held call end to end on macOS`** — as `hooks-lane-recording.macos.test.js`: stand-in session as `CLAUDE_PID`, lane full with one live entry of weight = core count owned by the test process, a heavy row with no usual run time; time the real `hooks.js pre-tool-use` process and assert it exits 0 within 23000 ms and at least 19000 ms; then write the go-file so the session runs `bash -c '<call text>'`; poll the log until one `run` line for the call exists with `startedWithoutRoom: true`. Stop the session by pid and remove the call marker in `finally`.

- [ ] **Step 3: Run**

Run: `node --test tests/hooks-lane-holding.test.js tests/hooks-lane-holding.macos.test.js`
Expected: PASS on macOS (both), PASS/skip-macOS on Linux.

- [ ] **Step 4: Go-red check** for AC7: temporarily (preload mutation, not a tree edit) make `beforeCall` skip the wait; the AC7 test must fail at `waiting === 1`. Quote the output.

- [ ] **Step 5: Commit**

```bash
git add tests/hooks-lane-holding.test.js tests/hooks-lane-holding.macos.test.js
git commit -m "Test the lane's wait with real hook processes — #6859"
```

## After merge (not a task)

Mark order #6852's Cross-Spec Promises row F5 `SATISFIED (commit <merge sha>, PR #6940)` by editing #6852's body (re-read the body first; sibling sessions edit it).
