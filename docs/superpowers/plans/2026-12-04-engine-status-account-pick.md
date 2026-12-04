# Engine Status Account-Pick Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `engine status` and `engine check #N` report how the *running* engine picks accounts (recorded in its lock file), not how their own terminal's `PATH` would.

**Architecture:** The process that takes the engine lock writes `accounts: { picked, ccRouter? }` into the lock JSON. `liveness.engineRunning` hands it back as a separate `accounts` field, never inside `owner`. `status.statusLines` and `engine.js` `checkVerb` use the running engine's recorded value, and fall back to their own picker when no running engine recorded one. Status also says when it fell back.

**Tech Stack:** Node 18+ CommonJS, `node:test`, no dependencies.

**Spec:** `.claude-tweaks/pipelines/2026-12-04T170457-spec-6561/work/6561-spec.md` (record #6561)

## Global Constraints

- Return-shape widening (`engineRunning` gains `accounts`): its other consumers read only `.running` and `.owner.since` (`identity.js:255-256`, `pause.js:130,137,142,194-196`). No test deep-equals its whole return (`loop.test.js:117-125` reads `.silentSince` and `.running`). Nothing else changes.
- The lock file is the record. No new event kind, and no `accounts` key in any event, `waiting.json`, or printed line.
- `ownerView` (lock.js) and `engineRunning`'s `owner` stay exactly `{ pid, bootId, since }`.
- A lock written without `accounts` (an older engine, or a caller passing none) must be byte-identical to today's JSON: `{"pid":…,"bootId":…,"since":…,"nonce":…}`.
- Fallback note text, verbatim, appended to the end of the header's account segment: ` (no running engine has recorded how it picks accounts; judged by this terminal's PATH)`.
- Governing skill `engine-output-path-scrubbing`, quoted: "One engine text often has two renderings. The `waiting` or `held` event leaves the machine (other repositories and readers copy the events files), so it holds no path of this machine." The recorded `ccRouter` path is in neither rendering. It is never printed or written to an event.
- Governing skill `engine-crash-and-signal-tests`, quoted: "A crash point is every atomic write and every process start". This change adds no write and no process start. It changes only the text of the existing lock write (`createExclusive` / `takeOver`'s rename of `mine`), so no new kill-at-each-write sweep is owed. Waived: the crash-window set is unchanged.
- Governing skill `bin-source-scan-conformance`: no new `fs`/`child_process` API is introduced. If a step adds one, route it per that skill.
- Out of scope (spec Gotchas): the terminal's account *name* differing from the loop's. Do not widen.

## Review Focus

1. **A malformed `accounts` in a lock** (hand-edited, `picked: "yes"`, `ccRouter: 5`): status must treat it as unrecorded (fallback note), never throw. Pinned in Task 1 (`engineRunning` returns `accounts: null`).
2. **A stale lock (dead pid, or another boot) that recorded `picked: true`**: status must not trust it. `live.running` is false, so it falls back. Pinned in Task 2.
3. **`acquire` losing the race (`held: false`)**: the returned owner carries no `accounts`. Pinned in Task 1.
4. **A test fake picker with no `ccRouter`**: the record is `{ picked: true }` without `ccRouter`, still well formed. Pinned in Task 1 (`accountsOf`).
5. **`engine check #N` with no engine running**: today's behaviour unchanged (its own picker decides). Pinned in Task 2.

---

### Task 1: Record and read back the account-pick choice

**Files:**
- Modify: `plugin/bin/lib/engine/account-pick.js` (`makePicker`, new `accountsOf`, exports)
- Modify: `plugin/bin/lib/engine/lock.js` (`acquire`, new `validAccounts`, exports)
- Modify: `plugin/bin/lib/engine/liveness.js` (`engineRunning`)
- Test: `tests/bin-lib/engine/lock.test.js`
- Test: `tests/bin-lib/engine/account-pick.test.js`

**Interfaces:**
- Produces: `makePicker(...)` returns `{ pick, ccRouter: string }` (the absolute path `ccRouterPath` resolved at creation), or `null` as today.
- Produces: `accountsOf(picker) -> { picked: false } | { picked: true } | { picked: true, ccRouter: string }`. Rules: a `null`/`undefined` picker gives `{ picked: false }`. Any other picker gives `{ picked: true }`, plus `ccRouter` when `picker.ccRouter` is a non-empty string.
- Produces: `lock.validAccounts(v) -> boolean`: true iff `v` is a plain object, `typeof v.picked === 'boolean'`, and `v.ccRouter` is either absent or a non-empty string, and `ccRouter` is present only when `picked` is true.
- Produces: `lock.acquire({ dir, pid, bootId, alive, now, accounts })`: `accounts` is optional. When `validAccounts(accounts)`, the lock JSON is `{pid, bootId, since, nonce, accounts}` (keys in that order); otherwise today's JSON exactly. `takeOver`'s rename writes the same `mine` text, so it needs no change of its own. The `held: false` return keeps `owner` from `ownerView` (no `accounts`).
- Produces: `liveness.engineRunning(...)` returns `{ running, owner, silentSince, accounts }`, where `accounts` is the lock's `accounts` when `lock.validAccounts` accepts it, else `null`. `owner` is unchanged.

- [ ] **Step 1: Write the failing tests**

In `lock.test.js` (require `liveness` beside `lock`):
- `test('AC6.1: a lock carrying accounts round-trips through acquire, parseOwner, takeover and release', …)`: `take(dir, 100, { accounts: { picked: true, ccRouter: '/opt/bin/cc-router' } })`. Assert the lock JSON's `accounts` deep-equals the input, `lock.parseOwner(text)` is non-null, and `lock.release({ dir, pid: 100, bootId: BOOT, nonce: r.nonce })` returns `true`. Then plant a dead owner carrying `accounts` and assert `take(dir, 200, { accounts: { picked: false } })` is held and the new lock's `accounts` is `{ picked: false }`.
- `test('acquire without accounts writes today\'s exact lock text', …)`: the JSON's keys are exactly `['pid','bootId','since','nonce']`.
- `test('acquire drops a malformed accounts rather than writing it', …)`: for each of `{ picked: 'yes' }`, `{ picked: false, ccRouter: '/x' }`, `{ picked: true, ccRouter: '' }`, `{ picked: true, ccRouter: 5 }`, `[]` and `null`, the written lock has no `accounts` key. Each input is one only `validAccounts` rejects (guard discrimination: deleting any single clause of `validAccounts` turns one of these red).
- `test('AC3.2: the owner acquire reports on held: false carries no accounts', …)`: holder 100 with accounts, contender 200. `r.owner` deep-equals `{ pid: 100, bootId: BOOT, since: '2026-12-01T10:00:00.000Z' }`.
- `test('AC3.2: engineRunning returns the recorded accounts beside an owner without them', …)`: after `take(dir, 100, { accounts: { picked: true, ccRouter: '/opt/bin/cc-router' } })`, `liveness.engineRunning({ dir, bootId: BOOT, alive })` has `running: true`, `accounts` deep-equal to the input, and `owner` with exactly the keys `pid, bootId, since`.
- `test('engineRunning reads no accounts from an older lock or a malformed one', …)`: plant `{pid:100,bootId:BOOT}` gives `accounts: null`. Plant `{pid:100,bootId:BOOT,accounts:{picked:'yes'}}` gives `accounts: null`, and `running` still `true`.

In `account-pick.test.js`:
- `test('makePicker exposes the cc-router it resolved; accountsOf records the choice', …)`: with a temp dir holding an executable `cc-router` on `PATH` (follow this file's existing on-PATH fixture pattern, or `findOnPath`'s test fixture), `makePicker({ env: { PATH: tmp }, exec })` returns an object whose `ccRouter` equals the resolved path. Then `accountsOf(null)` is `{ picked: false }`, `accountsOf({ pick() {} })` is `{ picked: true }`, and `accountsOf({ pick() {}, ccRouter: '/p' })` is `{ picked: true, ccRouter: '/p' }`.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test tests/bin-lib/engine/lock.test.js tests/bin-lib/engine/account-pick.test.js`
Expected: FAIL after Step 1 (`accounts` absent from the lock and the `engineRunning` result, `accountsOf` and `validAccounts` not functions).

- [ ] **Step 3: Implement**

`account-pick.js`: keep `ccRouterPath(env, platform)`'s result in `makePicker` and return it as `ccRouter`. Add and export `accountsOf`. `lock.js`: add and export `validAccounts`. In `acquire`, build `mine` with `accounts` appended only when valid. `liveness.js`: read `o.accounts` through `lock.validAccounts` into the new `accounts` field, `null` on the no-lock path.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `node --test tests/bin-lib/engine/lock.test.js tests/bin-lib/engine/account-pick.test.js tests/bin-lib/engine/loop.test.js`
Expected: PASS (loop.test.js covers `engineRunning`'s existing fields).

- [ ] **Step 5: Commit**

```bash
git add plugin/bin/lib/engine/account-pick.js plugin/bin/lib/engine/lock.js plugin/bin/lib/engine/liveness.js tests/bin-lib/engine/lock.test.js tests/bin-lib/engine/account-pick.test.js
git commit -m "Record the engine's account-pick choice in its lock — engineRunning reads it back beside the owner (#6561)"
```

### Task 2: Write the record at both lock takers; status and check follow it; docs

**Files:**
- Modify: `plugin/bin/engine.js` (`once`'s `take` around line 170, `checkVerb` around line 543)
- Modify: `plugin/bin/lib/engine/loop.js` (`runLoop`'s `lock.acquire`, line 278)
- Modify: `plugin/bin/lib/engine/status.js` (`statusLines`)
- Modify: `docs/engine-setup.md` (the `engine status` paragraph, line 194)
- Test: `tests/bin-lib/engine/account-pick-engine.test.js`
- Test: `tests/bin-lib/engine/status.test.js` (fixture `quiet` plus the not-running exact header)

Waived `plugin/bin/lib/engine/check.js`: `checkItem`'s `checkAllowance` signature is unchanged. `checkVerb` (engine.js) computes the value it passes. It is read only, by this task's AC5 test through `engine.run(['check', '#7'])`.

**Interfaces:**
- Consumes: `accountsOf`, `lock.acquire({ …, accounts })`, `engineRunning(...).accounts` from Task 1.
- Produces: `statusLines({ …, picked })`: `picked` stays the status command's own verdict. Inside, `const recorded = live.running ? live.accounts : null; const usePicked = recorded ? recorded.picked : picked;`. `usePicked` replaces `picked` in its three uses (allowance read, header account segment, floor `waitingText`). When `recorded` is null, the Global Constraints' fallback note is appended to the last element of the account segment.

- [ ] **Step 1: Write the failing tests**

In `account-pick-engine.test.js`, status section. Add a helper that plants a running engine whose lock records a given `accounts` (`lock.acquire({ …, accounts })` with `alive: () => false`, then `w.alivePids.add(777)`):
- `test('AC1.1: a loop started without cc-router: status with a picker of its own does not say picked per step', …)`: lock `{ picked: false }`, `ask(w, { picked: true })`. The header does not include `account picked per step`, and does include `account primary` and `room above your reserve:`.
- `test('AC2.1: a loop started with cc-router: status says picked per step whatever its own PATH', …)`: lock `{ picked: true, ccRouter: '/opt/bin/cc-router' }`. For both `ask(w, { picked: false })` and `ask(w, { picked: true })`, the header includes `account picked per step`. With `allowance: false`, no floor line matches `/allowance|room/` (allowance.json not read). Also through the CLI: `engine.run(['status'], deps)` with no `makePicker` prints `account picked per step`.
- `test('AC3.1: the recorded cc-router path reaches no status line', …)`: lock `{ picked: true, ccRouter: '/opt/bin/unique-cc-router-path' }`. No line of `ask(...)` and no line of the CLI output contains `unique-cc-router-path`.
- `test('AC4.1: no running engine: status keeps its own PATH\'s verdict and says it was not recorded', …)`: no lock, then a lock with a dead pid recording `{ picked: true }` (Review Focus 2), then a running lock with no `accounts`. In each case `ask(w, { picked: false })`'s header contains `account primary` and ends its account segment with the exact fallback note, and `ask(w, { picked: true })`'s contains `account picked per step` plus the note.
- `test('AC5.1: engine check #N follows the running engine\'s recorded choice', …)`: reuse the `engine check #N` fixture shape from `check.test.js`'s "with a picker the allowance is not read" test (`fixture`, `w.allowance({ weeklyLeft: 5 })`, `runCli`). Lock running with `{ picked: true }` and no `picker` in deps prints exactly `${SLUG} #7: would be taken`. Lock running with `{ picked: false }` and `picker` in deps matches `/would be taken · it waits for room/`. If that fixture lives only in `check.test.js`, put this test there instead and list that file. The constraint is unchanged.
- `test('AC5.1: engine check #N with no engine running keeps its own picker\'s verdict', …)`: today's two outcomes, with no lock (Review Focus 5).
- `test('engine once and engine run write the process\'s choice into the lock', …)`: `engine.run(['once', '#7'], deps)` with `makePicker: () => ({ pick, ccRouter: '/opt/bin/cc-router' })`. A `lock.acquire` spy, or reading the lock text from inside the fake launch while the item runs, shows `accounts` `{ picked: true, ccRouter: '/opt/bin/cc-router' }`. With no `makePicker`, `{ picked: false }`. For `runLoop`, assert the same through the loop test seam this file already uses for `engine run`, or through `loop.test.js`'s seam if that is where `runLoop` is driven. List whichever file is touched.

In `status.test.js`: `quiet(w)` passes `accounts: { picked: false }` to its `acquire`, so every running-engine `HEADER` assertion stays exact. The fresh-machine test's first expected line becomes `` `engine ${VERSION} · not running · account primary · room above your reserve: unknown (no running engine has recorded how it picks accounts; judged by this terminal's PATH)` ``.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test tests/bin-lib/engine/account-pick-engine.test.js tests/bin-lib/engine/status.test.js`
Expected: FAIL after Step 1 (AC1.1, AC2.1, AC4.1, AC5.1, the lock-write test, and the fresh-machine header).

- [ ] **Step 3: Implement**

`engine.js` `once`: `take` passes `accounts: accountsOf(deps.picker)`. `loop.js` `runLoop`: its `acquire` passes `accounts: accountsOf(deps.picker)`. `status.js`: as in the Interfaces block. `engine.js` `checkVerb`: `const live = liveness.engineRunning({ dir, bootId: bootOrNull(deps), alive: deps.alive }); const recorded = live.running ? live.accounts : null;` then `checkAllowance: !(recorded ? recorded.picked : Boolean(deps.picker))`. `docs/engine-setup.md` line 194 becomes:

> `engine status` says `account picked per step · last step: {account}` when the running engine picks accounts per step. The engine records how it picks accounts in its lock file when it starts, and `engine status` and `engine check #N` follow that record, whatever their own `PATH` holds. When no engine is running, or the running one recorded nothing (an older engine), they judge by `cc-router` on their own `PATH`, and `engine status` adds `(no running engine has recorded how it picks accounts; judged by this terminal's PATH)`. The account is the one the newest `started` event in `events.jsonl` carries, or `none yet` when no step has started.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `node --test tests/bin-lib/engine/account-pick-engine.test.js tests/bin-lib/engine/status.test.js tests/bin-lib/engine/check.test.js tests/bin-lib/engine/loop.test.js tests/bin-lib/engine/once.test.js tests/bin-lib/engine/lock.test.js`
Expected: PASS

AC7.1 (docs) is verified by `git grep -n "no running engine has recorded how it picks accounts" docs/engine-setup.md` printing one line. It is a docs change with no test file.

- [ ] **Step 5: Commit**

```bash
git add plugin/bin/engine.js plugin/bin/lib/engine/loop.js plugin/bin/lib/engine/status.js docs/engine-setup.md tests/bin-lib/engine/account-pick-engine.test.js tests/bin-lib/engine/status.test.js
git commit -m "Make engine status and engine check follow the running engine's recorded account pick (#6561)"
```

## Spec coverage

| Spec item | Task |
|---|---|
| Deliverable 1 (record in the lock, both writers, picker exposes path) | 1, 2 |
| Deliverable 2 (engineRunning reads it, owner unchanged) | 1 |
| Deliverable 3 (status) | 2 |
| Deliverable 4 (check) | 2 |
| Deliverable 5 (docs) | 2 |
| AC1.1 | Task 2 test AC1.1 |
| AC2.1 | Task 2 test AC2.1 |
| AC3.1, AC3.2 | Task 2 test AC3.1; Task 1 tests AC3.2 |
| AC4.1 | Task 2 test AC4.1 |
| AC5.1 | Task 2 tests AC5.1 |
| AC6.1 | Task 1 test AC6.1 |
| AC7.1 | Task 2 Step 4's grep |

Waived AC3.3: a pointer to the governing skill's events rule, not a behaviour of its own. AC3.1's test and the Global Constraints quote carry it.
