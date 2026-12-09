# Test path and gate take the lane Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Join claude-tweaks' own test entries (`ct-test-run`, `verify.js`, `tools/run-tests.js`) to the machine lane: skip the suite slot when the lane already holds the call in a repository that set no limit, take the lane after the slot in a repository that set one, and tell the lane what the test path and the gate cost.

**Architecture:** One new module, `plugin/bin/lib/test-runs/lane.js`, makes every lane decision for the three entries (limit set, does the lane hold this call, the call's own name, lane after slot, weights-table rows, the two notices) on top of the existing `plugin/bin/lib/lane/` modules, and never throws. `holdSlot` gains an injected `laneHolds` callback and a `limitSet` flag, so the slot lock module and its files stay untouched; each entry computes the lane answer once and passes it in.

**Tech Stack:** Node 18+ CommonJS, `node --test`, the lane modules under `plugin/bin/lib/lane/` (#6854–#6857).

**Spec:** `.claude-tweaks/pipelines/2026-12-09T174251-spec-6860/work/6860-spec.md` (record #6860, order #6852); design folder `docs/superpowers/specs/2026-12-07-extend-the-machine-wide-suite-slot-plugin-bin-lib/`; probes `docs/reference/heavy-run-lane-probes.md`.

Scope keywords: laneHeld, laneHolds, slotReport, repositorySetLimit, readPolicyEntry, readLimitSet, laneMode, laneHoldsCall, ownCallName, takeLaneAfterSlot, rowWeight, writeDeclaredRow, writeGateRow, gateWeight, firstHoldNotice, collisionNotice, FIRST_HOLD_NOTICE, notices.json

The broad identifiers this part touches (`holdSlot`, `resolveSuiteSlots`, `resolveSlots`, `CT_TEST_SUITE_SLOT_HELD`, `retrySlot`, `takeSlot`, `slotEnv`, `withSandbox`, `verify-suite-slots`, `CT_TEST_SUITE_SLOTS`, `CT_TEST_SUBSET_SLOTS`, `CT_TEST_QUICK_SLOTS`, `CT_LANE_HOME`, `CT_LANE_TMP`) are not scope keywords, because most of their hits are history and other parts' files; their sweep was run while writing this plan (`git grep -l -i -F -e <identifier>`) and every hit outside the Files blocks is classified in "Caller sweep" below.

## Global Constraints

- The lane fails open and the slot fails closed: a lane read or write error never ends a run, never changes an exit code and never prints; a slot lock directory the run cannot use still ends it with exit 2 (`SlotUnavailableError`), as today.
- Do not touch `plugin/bin/lib/suite-slot.js`, the slot lock directory, its file names (`slot-<i>.lock`, `slot-<i>.reclaim`, `ticket-<seq>.json`, `subset/`, `quick/`, `waits/`) or the ticket shape `{ pid, startedAt, cwd, slots? }`.
- "Set a limit" comes from the declaration's `concurrency.suiteSlots` and the `verify-suite-slots` entry's `source`, never its value; an unreadable policy (`null` entry) or `invalid: true` counts as a limit. `--default-suite-slots` is never read as a limit.
- Only the outermost entry takes the lane: under a lane-held call a no-limit run writes no lane entry and no lane run line (it still writes its weights-table row). A run with `CT_TEST_SUITE_SLOT_HELD=1` inherited takes nothing and writes no row, as a nested run does today.
- Output: the test path prints nothing after the runner starts; any lane line goes to stderr before the child starts. The gate's two notices are report lines on stdout. Exact texts:
  - first hold: `verify: this machine's lane now holds heavy runs, so this repository's suites no longer wait for a slot and may run side by side. If they share a database or a port, set concurrency.suiteSlots: 1 in .claude-tweaks/verify-scope.json.`
  - collision: `verify: these tests failed while another suite of this repository was running (<worktree>, <HH:MM> to <HH:MM>). This repository set no limit, so its suites run side by side on this machine. If they share a database or a port, set concurrency.suiteSlots: 1 in .claude-tweaks/verify-scope.json.`
  - runner: `run-tests.js: <VAR>[, <VAR>…] ignored: this machine's lane holds this run, so it takes no suite slot.` (the set ones of `CT_TEST_SUITE_SLOTS`, `CT_TEST_SUBSET_SLOTS`, `CT_TEST_QUICK_SLOTS`, in that order).
- Timing constants: look for the holding entry every 50 ms for up to 1,000 ms; `waitBoundMs(null)` = 20,000 ms; `waitBoundMs(41000)` = 82,000 ms.
- No lane module (`plugin/bin/lib/lane/*.js`) is changed: every function this part needs exists (see "Real lane API" below). A function found missing at build is added in its owning lane module, never as a second store in `test-runs/lane.js`.
- `plugin/bin/lib/verify/slot.js` must not require `test-runs/lane.js` (`lane/weight.js` already requires `verify/slot.js`; a reverse require is a cycle). The lane answer reaches `holdSlot` only as the injected `laneHolds` callback.
- Source-scan lint (`tests/path-guard-conformance.test.js`): no `existsSync` or `realpathSync` token in new `plugin/bin` code; read and catch `ENOENT` instead. `lane.js` starts no process itself (the lane modules it calls already pass `windowsHide: true`).
- Tests that turn the lane on delete `CI` and `CLAUDE_CODE_REMOTE` from the child env (`effectiveMode` answers `off` for both) and skip on win32 (`effectiveMode` answers `off` there). Lane state in tests is produced by the real writers (`writeMode`, `writeEntry`, `appendLine`, `writeDeclared`), never hand-written JSON.
- Commit messages: `{Verb} {what} — {detail}`, ending `(refs #6860)`.

Settled at planning (plan review, 2026-12-09):

- **Only the gate's checks' hold takes the lane in a limit repository.** In a repository that set a limit, the checks' hold takes the lane after its slot: one `kind: "self"` entry and one lane run line per gate call, at the gate row's weight. A CI-answered suite's retry hold and `--baseline` adjudication's `takeSlot` keep their slot exactly as today and take no lane entry there. In a no-limit repository under a lane-held call all three still skip the slot (AC9).
- **A lane run line's `cpuMs` is always a number.** The gate passes the sum of the ran checks' `cpuUserMs + cpuSystemMs` (an unmeasured check adds 0); the test path passes its cost line's `cpuUserMs + cpuSystemMs` with a null half read as 0 (0 when the run threw before measuring). Weights-table rows keep `cpuMs: null` for an unmeasured run, as `writeDeclared` already does.
- **One repository for the gate's lane state.** `ownCallName` is computed from `process.cwd()` (where the call was typed); the gate row (`writeGateRow`, `rowWeight`), `takesLaneItself`, the lane entry, `limitSet`, `firstHoldNotice` and `collisionNotice` all use `repositoryOf(runCwd)` (`runCwd = parsed.cwd || process.cwd()`), one key everywhere, so `collisionNotice`'s `readTable` sees the gate's own row.
- **The collision span is the failing check's own.** `runChecks` reports each check's own start and end in memory (`onSpan`, Task 8; no report.json change), and `collisionNotice` gets the failing check's `startMs`/`endMs`.
- **A failed tests-family check is `exitCode !== 0`**, `null` (timed out) included: a local check named `tests` or a declared suite.

Governing project skills, quoted (read each before its tasks):

- `.claude/skills/suite-slot-test-env/SKILL.md` (Tasks 4–9): "Build the child env with `slotEnv(dir, extra)` from `tests/helpers/suite-slot-env.js`." / "An in-process `holdSlot` test passes an explicit `env` object, never `process.env`" / "A test that waits on a slot-holding child bounds it with the spawn's own `timeout` and `killSignal: 'SIGKILL'` … Never assert a wall-clock budget to catch a hang: under bounded test concurrency and sibling sessions, elapsed time tracks machine load, not the code." / "A test that lists the slot dir sees `quick/`, `subset/` and `waits/` … beside the lock files, so an assertion that the dir is empty or holds only `slot-*.lock` files must allow for them." / "a test that asserts the scratch path, or that the temp dir holds no `ct-verify-base-*` path, passes a private one in `extra`: `slotEnv(dir, { TMPDIR: t, TMP: t, TEMP: t })`" / "Make the fixture root with `scratchDir(prefix, { realpath: true })`, put the fixture directories under it, pass `CT_RUN_TESTS_REPO_ROOT: fixtureRoot` in `slotEnv`'s `extra`, and spawn with `cwd: fixtureRoot` so relative operands resolve there too".
- `.claude/skills/lock-race-test-seam/SKILL.md` (Task 3, the notices file under `withLaneLock`): "A two-process 'concurrent append' test stays green with the lock deleted." / "Inject a read seam into the locked function … and, from inside the seam, attempt the second write in-process." / "Keep the reader out of such a writer's options and wrap `fs.readFileSync` in the test instead: fire the second writer only on the first read of the locked file, restore the real function in a `finally`, and assert the wrapper fired" / "Expose `waitMs` as an option on the locked function and give the second writer `waitMs: 0`" / "Delete the `withLock` wrapper (or the lock acquisition) and run the seam test: the interleaved append must succeed, the assertion on `LOCK_TIMEOUT` must fail."
- `.claude/skills/git-ground-truth-test-env/SKILL.md` (every task whose code takes `env`): "**A reader call in a test passes an explicit env.**" / "A fixture that needs a commit identity does not run `git config user.name` and `git config user.email` … Use `initRepo(dir, { name, email })` or `writeIdentity(dir, { name, email })` from `tests/helpers/git-fixtures.js`".
- `.claude/skills/node-test-output-evidence/SKILL.md`: does not apply — nothing in this plan reads `node --test` reporter output as evidence (AC13 reads the cost line's `exitCode` field, not a log).
- `.claude/skills/bin-source-scan-conformance/SKILL.md`: does not apply — no task adds a source scan.

## Real lane API (verified against the files on this branch)

The spec's import table holds, with these differences; the plan follows the real code:

- `appendLine(home, line, { now })` takes `now` as a **function**; `readTable(home, key, { now })` and `writeDeclared(…, { now, waitMs })` take `now` as a **number** (ms) and throw `TypeError` on a bad `now`, `workers` (integer ≥ 1) or `wallMs` — the wrappers catch.
- `readLines(home, { from, to })` takes UTC `YYYY-MM-DD` strings and throws `TypeError` on anything else.
- `withLaneLock(home, fn, { waitMs, env })` is fail-closed: a busy lock throws `code: 'LOCK_TIMEOUT'`.
- `writeEntry(dir, entry)` needs `v: 1` and an `id` (`newEntryId()` from `entries.js`) and does not create the folder: call `ensureEntriesDir(tmp)` (`paths.js`) first. It and `appendLine` do not refuse `asker: null`, so the spec's Gotcha about making `asker` nullable needs no change.
- `waitForRoom({ entry, deps })` and `findHoldingEntry({ pid, deps })` fill `deps` through `laneDeps` (`now`, `sleep`, `isAlive`, `listProcesses`, `osImpl`, `env`, `tmpdir`, `homedir`, `hostname`, `platform`, `fs`); `waitForRoom` reads the bound from `entry.waitBoundMs`.
- `writeFileAtomic` lives in `plugin/bin/lib/atomic-write.js`, not a lane module.
- The real `RunLine` (`log.js` typedef, `state.js`'s `closingLine`) carries `machine`; this part's run line adds it: `machine({ hostname, cores: laneCapacity({ osImpl }) }).name` (`paths.js`, `weight.js`).
- `effectiveMode` and every reader need `home = laneHome(env, homedir)` and `tmp = laneTmp(env, tmpdir)`, so `lane.js`'s functions take `env` and an injectable `deps` bag instead of the spec table's loose `effectiveMode`/`findHoldingEntry`/`now`/`sleep` parameters, and the notices take `mode` and `limitSet` so their gating is testable.
- `plugin/bin/lane.js`'s `readLimit` already reads the same two sources, but answers a different question (it throws so `ct-lane mode holding`'s preview can list "not checked"); it stays as is.

Probe results carried in (not re-litigated): the hook names the skills' unexpanded gate form `. · node <files> --run $PIPELINE_RUN_DIR --local` while the gate's expanded argv names `. · node <files> --run <files> --local`; per the spec's fallback, `ownCallName` is built exactly as specified and the mismatch is learned by measurement (that call takes the slot as today). The watcher-timing assumption is unprobed; a miss takes the slot as today, which is what the code does. A checkout path holding a blank (this worktree's `Code Workspaces`) makes the gate's name `node <files> Workspaces/…/verify.js …` instead of `node <files> …` (measured with the real `commandsOf` on this branch); the hook walks a quoted typed path the same way, so the two names still agree (pinned in Task 1).

Real-input probe: no recorded lane data exists on this machine (`~/.claude-tweaks/lane/` is absent — the lane ships off), so the collision reader cannot be run on a real log; its tests build every input with the real writers instead.

## Review Focus

1. A developer machine whose real lane is in `holding` while the suite runs under a lane-held call: every existing slot test that strips `CT_TEST_SUITE_SLOT_HELD` must still take its slot. `slotEnv` (Task 5) and `withSandbox` (Task 9) point `CT_LANE_HOME`/`CT_LANE_TMP` at private, never-created paths; each task pins that.
2. `CI` set in a CI job: a lane test that forgets to delete it sees mode `off` and fails only in CI. `laneChildEnv` (Task 1 helper) deletes it; Task 1 asserts the helper does.
3. A copied `tools/run-tests.js` (tests copy it beside `suite-slot.js` only): the lane require must fail open to the slot. Task 9 tests a copied runner.
4. A gate or test path whose own path holds a blank: its call name must equal what the hook gives the typed, quoted call. Task 1 pins `ownCallName` against `commandsOf` of the double-quoted typed form.
5. A lane home the run cannot write (weights folder is a file): the run's exit code and output must not change. Task 6 tests it for the test path, Task 8 for the gate.

## Caller sweep (classified)

Every tracked file that names one of the broad identifiers above and is in no Files block, by class (sweep run 2026-12-09 on this branch):

- **Code that calls a changed function, no change needed:** `tests/bin-lib/suite-slot-wait-limit.test.js` calls `holdSlot` without `limitSet`/`laneHolds`, so it takes today's path (defaults `limitSet = true`, `laneHolds = () => false`). `plugin/bin/lib/driver/steps.js` passes `--default-suite-slots` from `verify-suite-slots`; it still sets the slot count, and the gate now reads the key's source itself. `plugin/bin/lib/verify/baseline.js` and `plugin/bin/lib/verify/report.js` read a slot only when given one (`takeSlot` returning `null`, no `retrySlot`). `plugin/bin/lane.js`'s `readLimit` answers the preview's question (Real lane API).
- **Same name, different function:** `tools/test-container.js` has its own `takeSlot` and calls `suite-slot.js`'s `resolveSlots`; the test container keeps taking its slot as today (it is not one of the three entries this part joins). `plugin/bin/lib/suite-slot.js` and `tests/bin-lib/suite-slot/suite-slot.test.js` are `suite-slot.js`'s own `resolveSlots` (frozen).
- **Comment that lists the no-handler cases:** `plugin/bin/lib/test-cost/process-starts.js` lines 14–19 — updated in Task 4 (a lane-held hold installs no signal handler either).
- **`slotEnv` consumers** (`tests/bin-lib/verify/cli-slot.test.js`, `cli-slot-queue.test.js`, `cli-slot-signals.test.js`, `cli-test-path.test.js`, `cost-cli.test.js`, `impact-cli.test.js`, `tests/bin-lib/suite-slot/suite-slot.test.js`, `tests/count-node-procs.test.js`, `tests/run-tests-exclude.test.js`, `tests/run-tests-macos.test.js`, `tests/run-tests-shard.test.js`): they gain private lane paths that read as mode `off` and are never created, so their slot assertions and directory listings are unchanged; Task 5 Step 4 re-runs the verify ones.
- **Tests that set `CT_TEST_SUITE_SLOT_HELD=1`** (`tests/bin-lib/verify/cli-helpers.js`, `cli.test.js`, `cli-scope-integration.test.js`, `tests/bin-lib/engine/engine-cli.test.js`, `engine-signal.test.js`, `pause.test.js`, `tests/verify-scope-declaration.test.js`, `tests/test-container-run.test.js`, `tests/run-tests-default-run.test.js`, `tests/helpers/git-template.js`, `tests/helpers-git-template.test.js`, `tests/fixtures/run-tests/tmpdir-probe.fixture.js`): a HELD=1 run never reads the lane. **Tests that strip it without `slotEnv`** (`tests/test-impact-cli.test.js`, `tests/git-template-sample-hooks.test.js`): no slot assertion; the former runs a copied runner whose lane require fails open (Task 9).
- **Lane tests** (`tests/bin-lib/lane/*.test.js`, `plugin/bin/lib/lane/paths.js`): define or use `CT_LANE_HOME`/`CT_LANE_TMP`; untouched.
- **Skill and project-skill prose** (`plugin/skills/test/suite-slots.md`, `test-runs.md`, `verification.md`, `plugin/skills/_shared/policy-schema-coverage.md`, `.claude/skills/suite-slot-test-env/SKILL.md`, `.claude/skills/policy-key-addition/SKILL.md`, `.claude/skills/test-image-change/SKILL.md`): the slot-lane wording is the "Skill text for every mode" part's (spec Non-Goals); none of them states that `verify.js` never reads `policy.yml` (the one claim this part falsifies, fixed in Task 10). The `slotEnv` lane variables are a learned-skill update for `suite-slot-test-env` at wrap-up, not an edit here (`.claude/**` is a merge-sensitive path).
- **History and other records** (`docs/journeys/*`, `docs/decisions/0031-*`, `docs/decisions/0043-*`, `docs/getting-started.md`, `docs/test-container.md`, `docs/superpowers/plans/2026-11-30-*`, `2026-12-05-*`, `docs/superpowers/specs/*`, `tools/test-durations.json`): describe earlier builds or the order's design; unchanged.

---

## AC → task map

| AC | Task(s) | Test file(s) |
|---|---|---|
| AC1.1, AC1.2 | 1 | lane.test.js |
| AC2.1 | 4 (env and no-lock unit), 5 (end to end) | slot.test.js, path.test.js |
| AC3.1, AC3.2 | 1 (fake clock), 5 (path, byte-identical stderr) | lane.test.js, path.test.js |
| AC4.1–AC4.8 | 1 (no look, 0 ms), 5 (slot as today per case) | lane.test.js, path.test.js |
| AC5.1, AC5.3 | 6 | path.test.js |
| AC5.2 | 2 | lane.test.js |
| AC6.1, AC6.2 | 2 (unit), 6 (end to end) | lane.test.js, path.test.js |
| AC7.1–AC7.3 | 1 (name), 2 (row), 6 (end to end) | lane.test.js, path.test.js |
| AC8.1–AC8.4 | 1 (weight, name), 2 (row), 8 (end to end) | lane.test.js, cli-slot-lane.test.js |
| AC9.1, AC9.3 | 7 | cli-slot-lane.test.js, ci-cli.test.js, cli-baseline.test.js |
| AC9.2, AC9.4 | 8 | cli-slot-lane.test.js |
| AC10.1–AC10.3 | 3 (unit), 8 (end to end) | lane.test.js, cli-slot-lane.test.js |
| AC11.1, AC11.2 | 3 (exact text), 8 (end to end) | lane.test.js, cli-slot-lane.test.js |
| AC12.1, AC12.2 | 9 | run-tests-lane.test.js |
| AC13.1 | 6 (test path), 8 (gate) | path.test.js, cli-slot-lane.test.js |
| AC14.1, AC14.2 | 5 | path.test.js |
| AC15.1 | 6 | path.test.js |
| AC16.1–AC16.3 | 4 (unit), 5, 6, 8 | slot.test.js, path.test.js, cli-slot-lane.test.js |
| AC17.1 | 3 (lock seam + two children), 8 (two verify.js) | lane.test.js |
| AC18.1, AC18.2 | 3 | lane.test.js |

Waived plugin/bin/lib/verify/baseline.js: read only — Task 7 relies on its `freshWorktree` path for a `null` `takeSlot`.
Waived plugin/bin/lib/lane/paths.js: read only — imported by Tasks 1–3 (Real lane API).
Waived plugin/bin/lib/lane/mode.js: read only — `effectiveMode`, imported by Task 1.
Waived plugin/bin/lib/lane/entries.js: read only — imported by Tasks 1–3.
Waived plugin/bin/lib/lane/log.js: read only — imported by Tasks 2–3.
Waived plugin/bin/lib/lane/lock.js: read only — imported by Task 3.
Waived plugin/bin/lib/lane/names.js: read only — `commandsOf`, imported by Task 1.
Waived plugin/bin/lib/lane/table.js: read only — imported by Tasks 2–3.
Waived plugin/bin/lib/lane/wait-bound.js: read only — imported by Task 2.
Waived plugin/bin/lib/lane/queue.js: read only — `waitForRoom` and `findHoldingEntry`, imported by Tasks 1–2.

Files read but not changed: `plugin/bin/lib/suite-slot.js` (frozen, Global Constraints); `plugin/bin/lib/verify/baseline.js` (its `freshWorktree` path is what a `null` `takeSlot` reaches, read in Task 7); `plugin/bin/lib/lane/*.js` and `plugin/bin/lib/atomic-write.js` (imported, Tasks 1–3); `plugin/bin/resolve-policy.js` (imported lazily, Task 1); `plugin/bin/lib/run-liveness/process-probe.js` (the ancestry walk is `findHoldingEntry`'s; nothing here walks processes).

---

### Task 1: Lane decisions — limit, mode, the ancestry look, the call's name, the gate's weight

**Role:** integration
**Review risk:** high

**Files:**
- Create: `plugin/bin/lib/test-runs/lane.js`
- Create: `tests/helpers/lane-fixture.js`
- Test: `tests/bin-lib/test-runs/lane.test.js` (create)

**Interfaces:**
- Consumes: `effectiveMode` (mode.js), `findHoldingEntry` (queue.js), `laneHome`, `laneTmp`, `repositoryOf` (paths.js), `commandsOf` (names.js), `quoteWord` (test-runs/path.js), `resolvePolicy` and `callerDeps` (resolve-policy.js, required lazily), `readDeclaration`, `resolveScopePath`, `DECLARATION_PATH` (verify/declaration.js).
- Produces (all never throw):
  - `repositorySetLimit({ declaredSlots, policyEntry }) → boolean`
  - `readPolicyEntry({ root, env }) → { value, source, invalid? } | null` — `resolvePolicy({ keys: ['verify-suite-slots'] }, callerDeps({ cwd: root, env, stderr: () => {} }))`; `null` when `code !== 0`, no entry, or a throw.
  - `readLimitSet({ root, env }) → boolean` — declaration at `resolveScopePath(DECLARATION_PATH, root, root)` (`r.ok && r.decl ? r.decl.concurrency.suiteSlots : null`, a throw reads as null) plus `readPolicyEntry`, through `repositorySetLimit`.
  - `laneDefaults(deps = {}) → deps` — the real functions and machine reads (`effectiveMode`, `findHoldingEntry`, `waitForRoom`, `writeEntry`, `ensureEntriesDir`, `newEntryId`, `takeForRemoval`, `appendLine`, `readLines`, `readEntries`, `readTable`, `writeDeclared`, `withLaneLock`, `now: Date.now`, `sleep` via `Atomics.wait`, `homedir: os.homedir()`, `tmpdir: os.tmpdir()`, `platform: process.platform`, `hostname: os.hostname()`, `osImpl: os`, `isAlive: isPidAlive`), each overridden by a key the caller passes. An internal `queueDeps(env, d)` hands the queue and state functions `{ env, now, sleep, tmpdir, homedir, hostname, platform, osImpl, isAlive }` plus `listProcesses` when the caller passed one.
  - `laneMode({ env, deps }) → 'off' | 'recording' | 'holding'` — `effectiveMode({ home: laneHome(env, d.homedir), env, platform: d.platform }).mode`, `'off'` on a throw.
  - `laneHoldsCall({ pid, env, limitSet, mode, deps, lookMs = 1000, everyMs = 50 }) → entry | null`
  - `ownCallName({ cwd, words }) → string | null`
  - `gateWeight(checks) → integer ≥ 1` — `checks`: `[{ name, durationMs, cost: { cpuUserMs, cpuSystemMs } | null }]` as `runChecks` returns them.
  - Helper `tests/helpers/lane-fixture.js`: `laneFixture({ mode = 'holding' } = {}) → { home, tmp, env: { CT_LANE_HOME, CT_LANE_TMP }, holdCall({ shellPid, pid = process.pid, weight = 1, repositoryKey = null, worktree = null }) → entry path }` (folders from `scratchDir('ct-lane-fixture-', { realpath: true })`; mode via the real `writeMode(home, mode, Date.now(), { machine: 'test', previous: null })`, none written for `'off'`; `holdCall` writes a `kind: 'call'`, `state: 'running'` entry with `askedAt = startedAt = now` through `writeEntry(ensureEntriesDir(tmp), …)`), and `laneChildEnv(base)` → a copy of `base` without `CI` and `CLAUDE_CODE_REMOTE`.

- [ ] **Step 1: Write the failing tests** in `tests/bin-lib/test-runs/lane.test.js` (every call passes an explicit `env`; lane-on cases `{ skip: process.platform === 'win32' }`):

```js
test('AC1.1 AC1.2: repositorySetLimit — a declared count, any non-default source, invalid and unreadable are limits', () => {
  assert.equal(repositorySetLimit({ declaredSlots: 1, policyEntry: { value: 1, source: 'default' } }), true);
  for (const source of ['policy', 'factory', 'run-config']) {
    assert.equal(repositorySetLimit({ declaredSlots: null, policyEntry: { value: 1, source } }), true, source);
  }
  assert.equal(repositorySetLimit({ declaredSlots: null, policyEntry: { value: 1, source: 'default', invalid: true } }), true);
  assert.equal(repositorySetLimit({ declaredSlots: null, policyEntry: null }), true);
  assert.equal(repositorySetLimit({ declaredSlots: null, policyEntry: { value: 1, source: 'default' } }), false);
});
test('readLimitSet reads the declaration and the policy key of the folder it is given', ...);
// scratch folder (no git needed: resolvePolicy reads the cwd as the root): empty -> false;
// .claude-tweaks/policy.yml 'verify-suite-slots: 1\n' -> true;
// .claude-tweaks/verify-scope.json { checks: { tests: 'npm test' }, rules: [], concurrency: { suiteSlots: 2 } } -> true.
test('AC3.1: an entry that appears 600 ms after the first look is found', ...);
// fake clock t = 0, sleep(ms) adds ms; findHoldingEntry: () => (t >= 600 ? ENTRY : null);
// effectiveMode: () => ({ mode: 'holding' }); laneHoldsCall({ pid: 4242, env, limitSet: false, deps })
// returns ENTRY and t === 600; every findHoldingEntry call received pid 4242.
test('AC3.2: no entry by 1,000 ms answers null after exactly 1,000 fake ms', ...);
test('AC4.1 AC4.2 AC4.6 AC4.8: off, recording and a set limit never look and spend 0 ms', ...);
// spy findHoldingEntry counts calls; for mode off, mode recording, and (holding, limitSet: true):
// result null, calls === 0, t === 0.
test('AC4.3 AC4.8: CI set reads as off with a real holding mode file — no look, 0 ms', ...);
// laneFixture({ mode: 'holding' }); env = { ...fx.env, CI: '1' }; real effectiveMode; spy findHoldingEntry.
test('AC4.4: an effectiveMode or findHoldingEntry that throws answers null', ...);
test('laneChildEnv deletes CI and CLAUDE_CODE_REMOTE and keeps the rest', ...);
test('AC7.1: ownCallName names ct-test-run -- npm test at the worktree root ". · ct-test-run -- npm test"', ...);
// fixture repo (git init in a realpath scratch dir); ownCallName({ cwd: repo, words: ['ct-test-run', '--', 'npm', 'test'] }).
test('AC8.1: ownCallName names the gate ". · node <files> --local" for a script path without blanks', ...);
// words: ['node', path.join(repo, 'verify.js'), '--local'] with that file written; expect '. · node <files> --local'.
test('ownCallName equals the hook name of the typed, double-quoted call when the path holds a blank', ...);
// script at <repo>/a b/verify.js: ownCallName({ cwd: repo, words: ['node', p, '--local'] })
// === commandsOf('node "' + p + '" --local', { cwd: repo, worktreeRoot: repositoryOf(repo).worktreeRoot })[0].name.
test('ownCallName outside a repository is null', ...);
test('AC8.1: gateWeight — stage 1 sums, later checks count alone, rounded, at least 1', () => {
  const c = (name, cores) => ({ name, durationMs: 10000, cost: { cpuUserMs: cores * 10000, cpuSystemMs: 0 } });
  assert.equal(gateWeight([c('types', 3.0), c('lint', 2.0), c('tests', 4.2)]), 5);
  assert.equal(gateWeight([c('types', 1.0), c('tests', 6.6)]), 7);
  assert.equal(gateWeight([{ name: 'tests', durationMs: 0, cost: null }]), 1);
  assert.equal(gateWeight([]), 1);
});
```

- [ ] **Step 2: Run the tests to see them fail**

Run: `node --test tests/bin-lib/test-runs/lane.test.js`
Expected: FAIL — `Cannot find module '../../../plugin/bin/lib/test-runs/lane'` (neither the test file nor the module exists yet).

- [ ] **Step 3: Implement the Task 1 exports in `plugin/bin/lib/test-runs/lane.js` and the helper.**
  - `laneHoldsCall` order: `limitSet` → `null` (no read); `mode` (or `laneMode` when not given) `!== 'holding'` → `null`; then `start = d.now()`, loop: `findHoldingEntry({ pid, deps: queueDeps(env, d) })`, return it when non-null; `null` once `d.now() - start >= lookMs`; else `d.sleep(Math.min(everyMs, lookMs - elapsed))`. Any throw → `null`.
  - `ownCallName`: `repositoryOf(cwd)` (null → null); `commandsOf(words.map(quoteWord).join(' '), { cwd, worktreeRoot })`; return `out[0].name` only when exactly one command comes back, else `null`.
  - `gateWeight`: a check's cores = `(cpuUserMs + cpuSystemMs) / durationMs` (0 when cost is null or unavailable or `durationMs` ≤ 0); stage 1 = the sum over `types` and `lint`; each other check alone; `Math.max(1, Math.round(max))`.
  - File header comment: what the module decides, "never throws; a lane failure answers the slot as today", and that only this module reads or writes `<laneHome>/notices.json` (added in Task 3).

- [ ] **Step 4: Run the tests to see them pass**

Run: `node --test tests/bin-lib/test-runs/lane.test.js`
Expected: PASS (the lane-on tests skipped on win32 only).

- [ ] **Step 5: Commit**

```bash
git add plugin/bin/lib/test-runs/lane.js tests/helpers/lane-fixture.js tests/bin-lib/test-runs/lane.test.js
git commit -m "Add the test path's lane decisions — limit, ancestry look, call name, gate weight (refs #6860)"
```

---

### Task 2: Lane after the slot, and the weights-table rows

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/test-runs/lane.js`
- Test: `tests/bin-lib/test-runs/lane.test.js`

**Interfaces:**
- Consumes: Task 1's `laneDefaults`, `queueDeps`, `gateWeight`; `waitForRoom` (queue.js), `writeEntry`, `newEntryId`, `takeForRemoval` (entries.js), `ensureEntriesDir`, `entriesDir`, `machine` (paths.js), `laneCapacity` (weight.js), `appendLine` (log.js), `readTable`, `writeDeclared` (table.js), `waitBoundMs` (wait-bound.js).
- Produces:
  - `rowWeight({ cwd, name, env, deps }) → number | null` — the row's `weight` in `readTable(home, repositoryOf(cwd).key, { now: d.now() })`.
  - `takeLaneAfterSlot({ cwd, name, weight, mode, env, deps }) → { startedWithoutRoom, waitedMs, release({ wallMs, cpuMs }) }` — `cpuMs` is always a number (Settled at planning);  a no-op hold (`{ startedWithoutRoom: false, waitedMs: 0, release() {} }`) in mode `off`, outside a repository, or on any failure.
  - `writeDeclaredRow({ cwd, name, workers, costLine, takesLaneItself, mode, env, deps }) → row | null` — `costLine`: `{ wallMs, cpuUserMs, cpuSystemMs, exitCode }`; `cpuMs` = the sum when both are numbers, else null.
  - `writeGateRow({ cwd, name, checks, wallMs, exitCode, takesLaneItself, mode, env, deps }) → row | null` — `workers = gateWeight(checks)`, `cpuMs` = the sum of the checks' `cpuUserMs + cpuSystemMs` (null when none is usable).
  - Both rows: `null` and nothing written in mode `off`, with a null `name`, or when `writeDeclared` throws.

- [ ] **Step 1: Append the failing tests** to `tests/bin-lib/test-runs/lane.test.js` (fixture repo via `initRepo` from `tests/helpers/git-fixtures.js`; lane via `laneFixture`; `env = { ...fx.env, CT_TEST_SUITE_SLOT_DIR: <empty scratch dir> }`):

```js
test('AC5.2: a full lane and a 41 s usual run wait 82,000 fake ms, then start without room', ...);
// writeDeclared(home, key, repo, NAME, { source: 'declared', workers: 2, wallMs: 41000, cpuMs: 1, exitCode: 0 });
// fx.holdCall({ shellPid: 123, weight: 4 }); deps = { now, sleep (advances t), isAlive: () => true,
//   osImpl: { availableParallelism: () => 4 }, listProcesses: () => [] }.
// h = takeLaneAfterSlot({ cwd: repo, name: NAME, weight: 2, mode: 'holding', env, deps });
// assert h.waitedMs === 82000 and h.startedWithoutRoom === true; h.release({ wallMs: 5000, cpuMs: 9000 });
// the one 'run' line from readLines(home, ...) has "waitedMs":82000, "startedWithoutRoom":true, "weight":2,
// asker null, commands [NAME], wallMs 5000, cpuMs 9000, perCommand [{ name: NAME, cpuMs: 9000 }],
// withRoom false, startsDocker false, ended 'done', machine a string; the entries dir holds only the call entry.
test('AC5.2: with no row the entry waits waitBoundMs(null) = 20,000 ms', ...);
test('AC6.1: recording writes a running entry at once and one run line with "waitedMs":0 on release', ...);
// before release: one kind 'self' entry, state 'running', pid process.pid, shellPid null; after: none, one run line, waitedMs 0.
test('AC6.2: mode off writes no entry and no line', ...);
test('release writes its line once: a second release, or an entry already taken, writes nothing', ...);
test('an unavailable lane (home is a regular file) returns a no-op hold and never throws', ...);
test('AC7.1 AC7.2 AC7.3: writeDeclaredRow — source declared, heavy, weight = workers, the cost line run, the mark only with a limit', ...);
// recording: row = readTable(home, key).rows[NAME]: source 'declared', state 'heavy', weight 3,
// takesLaneItself true (limit) / false (no limit); runs.at(-1): wallMs 1200, cpuMs 700 (400 + 300), exitCode 1, workers 3.
// holding: same; off: returns null and the weights folder does not exist.
test('AC8.2 AC8.3 AC8.4: writeGateRow — one gate row per name, a second run updates it, off writes none', ...);
// checks types 3.0 / lint 2.0 / tests 4.2 cores: row weight 5, source 'gate', runs[0].cpuMs = the sum of the three;
// second call: Object.keys(rows).length === 1 and runs.length === 2; no row under 'types', 'lint' or 'tests'.
test('a row write that fails (weights folder is a file) returns null and never throws', ...);
```

- [ ] **Step 2: Run the tests to see them fail**

Run: `node --test tests/bin-lib/test-runs/lane.test.js`
Expected: FAIL after Step 1 — `takeLaneAfterSlot is not a function` (and `writeDeclaredRow`, `writeGateRow`).

- [ ] **Step 3: Implement `rowWeight`, `takeLaneAfterSlot`, `writeDeclaredRow`, `writeGateRow` in `lane.js`.**
  - The entry: `{ v: 1, id: newEntryId({ now: d.now() }), kind: 'self', state: 'waiting', pid: process.pid, shellPid: null, callId: null, sessionId: null, asker: null, agentId: null, repositoryKey, repository, worktree, commands: [name], weight, waitBoundMs: waitBoundMs(row?.usualRunMs ?? null), askedAt, startedAt: null, mode }` (`askedAt` = the ISO form of `d.now()`; `repositoryOf(cwd)` supplies the three repository fields).
  - `holding`: `waitForRoom({ entry, deps: queueDeps(env, d) })`; `unavailable` → no-op hold. `recording`: `writeEntry(ensureEntriesDir(tmp), { ...entry, state: 'running', startedAt: askedAt })`, `waitedMs: 0`.
  - `release` (once): `takeForRemoval(path.join(entriesDir(tmp), id + '.json'))`; only when it returns the entry, `appendLine(home, { event: 'run', askedAt, machine, mode, repository, repositoryKey, worktree, asker: null, commands: [name], weight, waitedMs, startedWithoutRoom: true only when true, wallMs, cpuMs, perCommand: [{ name, cpuMs }], withRoom: false, startsDocker: false, ended: 'done' }, { now: d.now })`. Every step in try/catch.

- [ ] **Step 4: Run the tests to see them pass**

Run: `node --test tests/bin-lib/test-runs/lane.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add plugin/bin/lib/test-runs/lane.js tests/bin-lib/test-runs/lane.test.js
git commit -m "Add lane-after-slot and the declared and gate rows — kind self entry, one run line, writeDeclared (refs #6860)"
```

---

### Task 3: The first-hold and collision notices

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/test-runs/lane.js`
- Test: `tests/bin-lib/test-runs/lane.test.js`

**Interfaces:**
- Consumes: `withLaneLock` (lock.js), `writeFileAtomic` (`plugin/bin/lib/atomic-write.js`), `readLines` (log.js), `readEntries`, `entriesDir`, `readTable`.
- Produces:
  - `FIRST_HOLD_NOTICE` (the exact text in Global Constraints) and `collisionText(worktree, fromMs, toMs)` (local `HH:MM`, 24-hour, zero-padded).
  - `firstHoldNotice({ repositoryKey, mode, limitSet, env, deps, waitMs }) → string | null` — `null` unless `mode === 'holding' && !limitSet && repositoryKey`. Under `withLaneLock(home, fn, { waitMs, env })`: read `<home>/notices.json` (missing, unparseable or `v !== 1` reads as `{ v: 1, firstHold: {} }`), return `null` when the key is present, else set `firstHold[key]` to the ISO time, `writeFileAtomic`, return `FIRST_HOLD_NOTICE`. Any throw (a busy lock included) → `null`.
  - `collisionNotice({ repositoryKey, worktree, startMs, endMs, mode, limitSet, env, deps }) → string | null` — `null` unless holding and no limit. Candidates: `run` lines from `readLines(home, { from: <UTC day of startMs>, to: <UTC day of endMs> })` (span `askedAt + waitedMs` to that plus `wallMs`) and live entries from `readEntries(entriesDir(tmp), { isPidAlive: d.isAlive })` with `alive` (span `startedAt`, or `askedAt` while waiting, to `d.now()`); keep the same `repositoryKey`, a `worktree` other than this one, some `commands` name whose row in `readTable(home, repositoryKey)` has `source` `'declared'` or `'gate'`, and a span overlapping `[startMs, endMs]`; name the one that started first. Any throw → `null`.

- [ ] **Step 1: Append the failing tests** (times built with the local `new Date(2026, 11, 9, 10, 2)` constructor, so the printed `HH:MM` does not depend on the time zone):

```js
test('AC10.1 AC10.2: firstHoldNotice prints once per repository key and records it', ...);
// first call returns FIRST_HOLD_NOTICE (exact text, asserted literally); second call (same key) null;
// JSON.parse(notices.json) has v 1 and firstHold with exactly [key], its value an ISO string.
test('AC10.3: never in a repository that set a limit, nor in mode recording or off', ...);
test('an unparseable notices.json or one with v 2 reads as empty, and the notice prints', ...);
test('AC17.1: a second notice attempted between the first one\'s read and its write is refused, and the key is recorded once', ...);
// lock-race seam: wrap fs.readFileSync; on the first read of <home>/notices.json call
// firstHoldNotice({ ..., waitMs: 0 }) for the same key and keep its result; restore in finally.
// assert the wrapper fired, the inner result is null (LOCK_TIMEOUT swallowed), the outer result is the notice,
// and notices.json holds the key once. Go-red: with the withLaneLock wrapper removed the inner call returns the text.
test('AC17.1: two child processes started at once print the notice exactly once between them', ...);
// two 'node -e' children each require lane.js and print firstHoldNotice(...) or '' after waiting for a start file
// the parent writes once both have started; spawn timeout 20000, killSignal SIGKILL.
test('AC11.1: collisionNotice names flow-record-907, 10:02 to 10:09, in the exact text', () => {
  // writeDeclared(... NAME, source 'declared'); appendLine(home, { event: 'run', askedAt: <10:02 local, ISO>, waitedMs: 0,
  // wallMs: 7 * 60000, repositoryKey: key, worktree: 'flow-record-907', commands: [NAME], ... }, { now });
  // the failing check spans 10:05 to 10:06 in worktree 'flow-record-1000'.
  assert.equal(text, "verify: these tests failed while another suite of this repository was running (flow-record-907, 10:02 to 10:09). This repository set no limit, so its suites run side by side on this machine. If they share a database or a port, set concurrency.suiteSlots: 1 in .claude-tweaks/verify-scope.json.");
});
test('AC11.2: nothing when no run overlapped, when the repository set a limit, or in mode off', ...);
test('AC18.1: a live entry of another worktree (waiting: from askedAt) is named', ...);
test('AC18.1: of two overlapping runs the one that started first is named', ...);
test('AC18.2: commands whose rows are learned only (a build) give null', ...);
test('AC18.2: a line from the same worktree, or from another repositoryKey, gives null', ...);
```

- [ ] **Step 2: Run the tests to see them fail**

Run: `node --test tests/bin-lib/test-runs/lane.test.js`
Expected: FAIL after Step 1 — `firstHoldNotice is not a function`.

- [ ] **Step 3: Implement `FIRST_HOLD_NOTICE`, `collisionText`, `firstHoldNotice`, `collisionNotice` in `lane.js`** as the Interfaces block states.

- [ ] **Step 4: Run the tests to see them pass**, then prove the seam test discriminates: run the read-modify-write body without `withLaneLock` once (a `--require` preload that rewrites the module source as it loads, per lock-race-test-seam's "Mutate at load, not in the tree"); the AC17.1 seam test must go red.

Run: `node --test tests/bin-lib/test-runs/lane.test.js`
Expected: PASS (and the seam test FAIL under the lock-removing preload).

- [ ] **Step 5: Commit**

```bash
git add plugin/bin/lib/test-runs/lane.js tests/bin-lib/test-runs/lane.test.js
git commit -m "Add the gate's first-hold and collision notices — notices.json under the lane lock (refs #6860)"
```

---

### Task 4: holdSlot takes no slot where the lane holds the call

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/verify/slot.js` (`holdSlot`, lines 62–153, and its comment)
- Modify: `plugin/bin/lib/test-cost/process-starts.js` (the comment at lines 14–19)
- Test: `tests/bin-lib/verify/slot.test.js`

**Interfaces:**
- Consumes: nothing new (no require of `test-runs/lane.js`).
- Produces: `holdSlot({ …, laneHolds = () => false, limitSet = true })`. After the existing `HELD === '1' || lane === null → null` check and before the slot base is touched: when `!limitSet` and `laneHolds()` is true (a throw reads as false), set `env.CT_TEST_SUITE_SLOT_HELD = '1'` and, unless set, `env.CT_TEST_WORKERS = String(workerCap(cores ?? coreCount(osImpl), 1))`, register no listener, write no wait-log line, and return `{ laneHeld: true, lane: null, waitedMs: 0, release }` whose `release()` (idempotent) restores both variables. Callers read a `laneHeld` hold as no slot. Return-shape check: the new shape appears only when a caller passes `limitSet: false`; the two callers (`verify.js`, `lib/test-runs/path.js`) are updated in Tasks 5 and 7; `lane/weight.js` imports only `workerCap`.

- [ ] **Step 1: Append the failing tests** (the file's `hold(dir, over)` helper, explicit `env`, `cores: 16`):

```js
test('AC2.1: limitSet false and a holding lane take no slot, write no wait line and set HELD and CT_TEST_WORKERS = workerCap(cores, 1)', () => {
  const dir = path.join(tmpSlotDir(), 'never-created');
  const { h, proc, env } = hold(dir, { slots: 3, limitSet: false, laneHolds: () => true });
  assert.equal(h.laneHeld, true);
  assert.equal(h.lane, null);
  assert.equal(h.waitedMs, 0);
  assert.equal(env.CT_TEST_SUITE_SLOT_HELD, '1');
  assert.equal(env.CT_TEST_WORKERS, String(workerCap(16, 1)));
  assert.equal(fs.existsSync(dir), false, 'no lock dir, no waits/');
  assert.equal(proc.listenerCount('exit'), 0);
  h.release(); h.release();
  assert.ok(!('CT_TEST_SUITE_SLOT_HELD' in env));
  assert.ok(!('CT_TEST_WORKERS' in env));
});
test('a caller-set CT_TEST_WORKERS wins under a lane-held hold and is kept on release', ...);
test('AC4.6: limitSet true never asks the lane and takes the slot as today', ...);  // spy laneHolds: 0 calls; h.index === 0
test('AC16.1: CT_TEST_SUITE_SLOT_HELD=1 returns null before asking the lane', ...);  // spy laneHolds: 0 calls
test('a laneHolds that throws takes the slot as today', ...);
test('a lane that does not hold (laneHolds false) takes the slot as today', ...);
```

- [ ] **Step 2: Run the tests to see them fail**

Run: `node --test tests/bin-lib/verify/slot.test.js`
Expected: FAIL after Step 1 — `h.laneHeld` is undefined (a slot was taken).

- [ ] **Step 3: Implement the lane skip in `holdSlot`** and extend its comment by one sentence naming `laneHolds`/`limitSet` and the `laneHeld` hold. In `process-starts.js`'s comment, "with no hold (holdSlot returned null: an inherited CT_TEST_SUITE_SLOT_HELD=1) or a bounded wait that timed out" gains "or a lane-held hold (#6860)".

- [ ] **Step 4: Run the tests to see them pass**

Run: `node --test tests/bin-lib/verify/slot.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add plugin/bin/lib/verify/slot.js plugin/bin/lib/test-cost/process-starts.js tests/bin-lib/verify/slot.test.js
git commit -m "Skip the suite slot in holdSlot where the lane holds the call — laneHolds and limitSet (refs #6860)"
```

---

### Task 5: The test path skips the slot under a lane-held call

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `plugin/bin/test-run.js` (`resolveSlots`, lines 33–53, and the header)
- Modify: `plugin/bin/lib/test-runs/path.js` (`runTestPath`, lines 277–302, and the header)
- Modify: `tests/helpers/suite-slot-env.js`
- Test: `tests/bin-lib/test-runs/path.test.js`

**Interfaces:**
- Consumes: Task 1's `readPolicyEntry`, `repositorySetLimit`, `laneMode`, `laneHoldsCall`; Task 4's `holdSlot({ laneHolds, limitSet })`.
- Produces:
  - `resolveSlots({ root, env }) → { slots, source, limitSet }` — the existing declaration read, the policy entry now from `readPolicyEntry` (its `value` still feeds `flag` when a positive integer), `limitSet = repositorySetLimit({ declaredSlots: declared, policyEntry })`.
  - `runTestPath({ words, deps })`: after the HELD bypass and the plan, `limitSet = resolved.limitSet !== false` (a `deps.resolveSlots` without the field keeps today's slot); `laneDeps = { now: deps.now, ...(deps.laneDeps || {}) }`; `mode = laneMode({ env, deps: laneDeps })`; `holding = laneHoldsCall({ pid: proc.pid, env, limitSet, mode, deps: laneDeps })`, computed before `deps.holdSlot` is called; then `deps.holdSlot({ …existing, limitSet, laneHolds: () => holding !== null })`. `deps.laneDeps` is the test seam (Task 1's `laneDefaults` keys).
  - `slotEnv(dir, extra, base)` also sets `CT_LANE_HOME: path.join(dir, 'lane-home')` and `CT_LANE_TMP: path.join(dir, 'lane-tmp')` before `extra` (never created in mode `off`, so a slot test's `readdirSync(dir)` is unchanged); its comment says why.

- [ ] **Step 1: Append the failing tests** to `path.test.js` (entry children through `enter`/`enterAsync` with `laneChildEnv` applied and the fixture's `laneFixture(...)` env in `extra`; `POSIX` skip on every lane-on test; a "limit fixture" adds `concurrency: { suiteSlots: 1 }` to the fixture's `verify-scope.json`):

```js
test('slotEnv points CT_LANE_HOME and CT_LANE_TMP under the slot dir and lets extra win', ...);
test('AC2.1: no limit, holding, an ancestor entry: runs with no wait line, no queued line, HELD=1 and CT_TEST_WORKERS = BOUND, and no lane entry or run line of its own', ...);
// lane.holdCall({ shellPid: process.pid }); enter(fx, ['node', 'runner.js', 'tests/a.test.js'], ...);
// status 0; stderr has no 'waiting for a test-suite slot'; waits/<day>.jsonl absent or holds no 'queued';
// the runner's JSON env: CT_TEST_SUITE_SLOT_HELD '1', CT_TEST_WORKERS String(BOUND);
// the entries dir holds only the fixture entry; readLines(home) has no event 'run'.
test('AC3.1: an entry that appears 600 fake ms after the first look skips the slot (in-process)', ...);
// deps = { ...realDeps, laneDeps: { effectiveMode: () => ({ mode: 'holding' }), now, sleep, findHoldingEntry: () => (t >= 600 ? E : null) } };
// fx.slots never created.
test('AC3.2: no entry by 1,000 fake ms takes the slot, and stderr is byte-identical to a lane-off run for the same slot state', ...);
// quick lane held by holder(); deps.quickWaitMs 300; run A with laneDeps mode off, run B holding with no entry;
// out(A) === out(B), and both hold the unslotted line.
test('AC4.1 AC4.2 AC4.3 AC4.4 AC4.5 AC4.6 AC4.7: off, recording, CI, an unreadable lane, no ancestor entry and a set limit each take the slot as today', ...);
// in-process, one sub-case each: code 0 (never 2), waits/ holds queued, acquired, released for lane quick,
// stderr equals the lane-off baseline. CI: real holding mode file and env CI '1'. Unreadable: laneDeps.effectiveMode throws,
// and separately findHoldingEntry throws. No ancestor: holdCall({ shellPid: holder().pid }). Limit: the limit fixture.
test('AC4.8: off, recording, CI and a set limit call findHoldingEntry 0 times and 0 fake ms pass before holdSlot', ...);
// deps.holdSlot wraps realDeps.holdSlot and records laneDeps.now() on entry; spy findHoldingEntry.
test('AC14.1: two worktrees, each under its own lane-held call, run side by side with no wait line', POSIX, ...);
// commit the fixture (initRepo identity), git worktree add <dir>/wt2; spawn each entry as
// /bin/sh -c '"$0" "$1" -- node runner.js tests/a.test.js; :' <execPath> <TEST_RUN> with RUNNER_SLEEP_MS 1500,
// RUNNER_MARKER and RUNNER_DONE per child; right after each spawn lane.holdCall({ shellPid: child.pid }).
// The 2 s start bound is asserted as overlap, with no wall-clock assertion (suite-slot-test-env):
// markerA.mtimeMs < doneB.mtimeMs && markerB.mtimeMs < doneA.mtimeMs; neither stderr has the wait line.
test('AC14.2: the same two calls with concurrency.suiteSlots: 1 run one after the other, the second printing the wait line', POSIX, ...);
// the intervals do not overlap; exactly one stderr holds 'waiting for a test-suite slot'. Spawn timeout 60000.
test('AC16.1: a child with HELD=1 inherited from a lane-held parent takes no slot and writes no lane entry or run line', ...);
```

- [ ] **Step 2: Run the tests to see them fail**

Run: `node --test tests/bin-lib/test-runs/path.test.js`
Expected: FAIL after Step 1 — AC2.1 sees the `queued` line (the slot is still taken) and `slotEnv` sets no `CT_LANE_HOME`.

- [ ] **Step 3: Implement `resolveSlots`'s `limitSet`, the lane answer in `runTestPath`, and `slotEnv`'s lane variables.** Header comments: `test-run.js` says a no-limit run takes no slot under a lane-held call; `path.js`'s order line adds "lane answer (holding, no limit: look up to 1 s)" before "suite slot".

- [ ] **Step 4: Run the tests to see them pass, with the slot suites that use `slotEnv`**

Run: `node tools/run-tests.js tests/bin-lib/test-runs/path.test.js tests/bin-lib/verify/cli-slot.test.js tests/bin-lib/verify/cli-slot-queue.test.js tests/bin-lib/verify/cli-test-path.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add plugin/bin/test-run.js plugin/bin/lib/test-runs/path.js tests/helpers/suite-slot-env.js tests/bin-lib/test-runs/path.test.js
git commit -m "Skip the test path's slot under a lane-held call — limit from the policy source, slotEnv isolates the lane (refs #6860)"
```

---

### Task 6: The test path takes the lane after the slot and writes its row

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/test-runs/path.js` (`runTestPath`, lines 302–381)
- Test: `tests/bin-lib/test-runs/path.test.js`

**Interfaces:**
- Consumes: Task 1's `ownCallName`, Task 2's `takeLaneAfterSlot` and `writeDeclaredRow`, Task 5's `mode`, `limitSet`, `laneDeps`.
- Produces, in `runTestPath`:
  - `name = ownCallName({ cwd, words: ['ct-test-run', '--', ...words] })` (`test-run.js` always passes `argv.slice(1)` after a leading `--`, so the call's words are recoverable without a new parameter).
  - After `bound` and the unslotted line, before `runChild` (so before the path's own signal listeners): when `limitSet && mode !== 'off' && held`, `laneHold = takeLaneAfterSlot({ cwd, name, weight: bound, mode, env, deps: laneDeps })`.
  - After `appendRunLine`: `writeDeclaredRow({ cwd, name, workers: bound, costLine: { wallMs, cpuUserMs, cpuSystemMs, exitCode: code }, takesLaneItself: limitSet, mode, env, deps: laneDeps })` (nothing in mode `off`).
  - In `finally`, before `held.release()`: `laneHold.release({ wallMs, cpuMs })` with values hoisted from the run: `cpuMs = (cpuUserMs ?? 0) + (cpuSystemMs ?? 0)` from the cost line, a number; `wallMs` 0 and `cpuMs` 0 when the run threw first.

- [ ] **Step 1: Append the failing tests:**

```js
test('AC5.1: in a limit repository on a holding machine the calls run holdSlot, lane wait, child start, child exit, lane entry removed, lane run line, slot release', async () => {
  // in-process; deps.resolveSlots: () => ({ slots: 1, source: 'declaration', limitSet: true });
  // deps.holdSlot fake pushes 'holdSlot' and returns { lane: 'quick', index: 0, slots: 1, waitedMs: 0, base: fx.slots, release: () => calls.push('slot release') };
  // laneDeps: effectiveMode gives holding; waitForRoom pushes 'lane wait' and returns { startedWithoutRoom: false, waitedMs: 0, entryId: 'e1' };
  // takeForRemoval pushes 'lane entry removed' and returns an entry; appendLine pushes 'lane run line';
  // the spawn fake pushes 'child start', then on setImmediate 'child exit' and emits exit(0, null).
  assert.deepEqual(calls, ['holdSlot', 'lane wait', 'child start', 'child exit', 'lane entry removed', 'lane run line', 'slot release']);
});
test('AC5.3: a SIGTERM to the entry still writes exactly one lane run line and leaves no entry', POSIX, ...);
// limit fixture, holding lane (empty: room at once); enterAsync with RUNNER_SLEEP_MS 5000; until the marker; SIGTERM;
// closed; readLines(home) has exactly 1 'run' line, its cpuMs a number; the entries dir is empty; no slot-*.lock.
test('AC6.1: recording in a limit repository: slot taken, a running entry while the child runs, one run line with "waitedMs":0', POSIX, ...);
test('AC6.2: mode off in a limit repository: no entry and no lane line', ...);
test('AC7.1 AC7.2: after a run in recording and in holding the table holds the declared row under ". · ct-test-run -- node <files>"', ...);
// readTable(home, repositoryOf(fx.root).key).rows['. · ct-test-run -- node <files>']: source 'declared', state 'heavy',
// weight BOUND; runs.at(-1): wallMs, exitCode and cpuMs equal the cost line's wallMs, exitCode and
// cpuUserMs + cpuSystemMs (null when either is null); takesLaneItself true in the limit fixture, false otherwise.
test('AC7.3: mode off writes no row', ...);  // <home>/weights absent
test('AC13.1: a declared command that exits 1 leaves a cost line with "exitCode":1', ...);
test('AC15.1: in a limit repository the ticket keeps exactly pid, startedAt, cwd (and slots) and the slot dir gains no new name', POSIX, ...);
// full lane held by holder() (slot-0.lock in fx.slots); enterAsync 'node runner.js'; until a ticket-*.json exists;
// its keys are a subset of {pid, startedAt, cwd, slots} and a superset of {pid, startedAt, cwd}; kill the holder; closed;
// every name in fx.slots matches /^(slot-\d+\.(lock|reclaim)|ticket-\d+\.json|subset|quick|waits)$/.
test('AC16.2 AC16.3: a nested ct-test-run in a limit repository on a holding machine writes no row, no entry and no lane line', ...);
test('a lane home whose weights folder is a file changes neither the exit code nor the output', ...);
```

- [ ] **Step 2: Run the tests to see them fail**

Run: `node --test tests/bin-lib/test-runs/path.test.js`
Expected: FAIL after Step 1 — AC5.1's call list lacks `'lane wait'` and AC7.1 finds no row.

- [ ] **Step 3: Implement the lane hold and the declared row in `runTestPath`** as the Interfaces block states; the header's order line adds "lane (limit set: after the slot)" and "row".

- [ ] **Step 4: Run the tests to see them pass**

Run: `node --test tests/bin-lib/test-runs/path.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add plugin/bin/lib/test-runs/path.js tests/bin-lib/test-runs/path.test.js
git commit -m "Take the lane after the slot in the test path and write its declared row — one run line, ticket unchanged (refs #6860)"
```

---

### Task 7: The gate skips its three holds under a lane-held call

**Role:** judgment
**Review risk:** high

**Files:**
- Modify: `plugin/bin/verify.js` (header lines 2–16; `resolveSuiteSlots` and `holdFor` at lines 1005–1050; the retry at 1084–1101; the checks' hold at 1241–1268; adjudication at 1320–1359; `report.slot` at 1578)
- Test: `tests/bin-lib/verify/cli-slot-lane.test.js` (create)
- Test: `tests/bin-lib/verify/ci-cli.test.js`
- Test: `tests/bin-lib/verify/cli-baseline.test.js`

**Interfaces:**
- Consumes: Task 1's `laneMode`, `laneHoldsCall`, `repositorySetLimit`, `readPolicyEntry`; Task 4's `holdSlot({ laneHolds, limitSet })`.
- Produces in `main()`:
  - `runCwd = parsed.cwd || process.cwd()`; `laneRunMode = nestedRun ? 'off' : laneMode({ env: process.env })`; `limitSet` = `true` in mode `off`, else `repositorySetLimit({ declaredSlots: decl ? decl.concurrency.suiteSlots : concurrencyOf().suiteSlots, policyEntry: readPolicyEntry({ root, env: process.env }) })` with `root` the canonical `reads.locations(runCwd).toplevel` (no toplevel → a `null` entry, a limit). `--default-suite-slots` still sets `slots` but never a limit.
  - `laneHolds`: computed once per run on first use, `laneHoldsCall({ pid: process.pid, env: process.env, limitSet, mode: laneRunMode }) !== null`; `holdFor` passes `{ limitSet, laneHolds }`.
  - `slotHeld = (h) => (h && !h.laneHeld ? h : null)` at every slot read: `retrySlot` and the retry's tracked `runOne` choice; the checks' `track` and `routeGateChecks`' `lane`; adjudication's `takeSlot` (returns `null` for a lane-held hold, so `adjudicate()` takes `baseline.js`'s fresh `ct-verify-base-*` scratch path), its `runOne` choice and `baselineAdjudicated.slot`; `report.slot`. Every hold is still released.
  - Header: replace "It never reads .claude-tweaks/policy.yml or CLAUDE.md" with: it reads only the `verify-suite-slots` key's `source` from `policy.yml` (#6860), to tell an unset key from a set one; command resolution stays caller-side.

- [ ] **Step 1: Write the failing tests.** New `cli-slot-lane.test.js` (helpers from `cli-helpers.js`; `env = laneChildEnv(slotEnv(dir, lane.env))`; `{ skip: process.platform === 'win32' }`; spawn `timeout: 60000, killSignal: 'SIGKILL'`):

```js
test('AC9.1: no limit, holding, lane-held: the checks take no slot — report.json has no slot and waits/ gains no line', ...);
// tmpGitRepo(); lane.holdCall({ shellPid: process.pid }); --cmd tests=<nodeCmd('0')>;
// !('slot' in reportAt(r)); fs.existsSync(path.join(dir, 'waits')) === false.
test('AC9.3: verify-suite-slots unset and --default-suite-slots 1 count as no limit: no slot under a lane-held call', ...);
test('AC9.3: verify-suite-slots: 1 in policy.yml with --default-suite-slots 1 takes the slot as today', ...);
// .claude-tweaks/policy.yml 'verify-suite-slots: 1\n'; withoutWait(report.slot) deepEquals { lane: 'full', index: 0, slots: 1, source: 'flag' }.
test('AC9.1: mode off takes the slot as today', ...);
```

Append to `ci-cli.test.js`, beside "a red CI suite's local flaky retry of 1 file runs under a held quick-lane slot":

```js
test('AC9.1: under a lane-held call a CI-answered suite\'s retry takes no slot — no retrySlot, waits/ absent, the retry still sees HELD=1', { skip: SKIP || process.platform === 'win32' }, ...);
```

Append to `cli-baseline.test.js`, beside "AC7.1: a nested run takes no slot…":

```js
test('AC9.1: under a lane-held call --baseline adjudication takes no slot — no baselineAdjudicated.slot, a fresh ct-verify-base-* scratch, waits/ absent', { skip: process.platform === 'win32' }, ...);
// laneChildEnv(slotEnv(dir, { TMPDIR: t, TMP: t, TEMP: t, ...lane.env })).
```

- [ ] **Step 2: Run the new file to see it fail**

Run: `node --test tests/bin-lib/verify/cli-slot-lane.test.js`
Expected: FAIL — report.json still carries `slot` (and before Step 1 the file does not exist).

- [ ] **Step 3: Implement the limit read, the lane answer computed once, `slotHeld` at every read site, and the header sentence.**

- [ ] **Step 4: Run the gate suites to see them pass**

Run: `node tools/run-tests.js tests/bin-lib/verify/cli-slot-lane.test.js tests/bin-lib/verify/ci-cli.test.js tests/bin-lib/verify/cli-baseline.test.js tests/bin-lib/verify/cli-slot.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add plugin/bin/verify.js tests/bin-lib/verify/cli-slot-lane.test.js tests/bin-lib/verify/ci-cli.test.js tests/bin-lib/verify/cli-baseline.test.js
git commit -m "Skip the gate's checks, retry and adjudication slots under a lane-held call — limit from the policy source (refs #6860)"
```

---

### Task 8: The gate takes the lane after the slot, writes its row and prints its notices

**Role:** judgment
**Review risk:** high

**Files:**
- Modify: `plugin/bin/verify.js` (the checks' hold and run at 1241–1269; the report lines before `report:` at 1923)
- Modify: `plugin/bin/lib/verify/run.js` (`runChecks`, lines 288–318: the `onSpan` option)
- Test: `tests/bin-lib/verify/cli-slot-lane.test.js`
- Test: `tests/bin-lib/test-runs/lane.test.js`
- Test: `tests/bin-lib/verify/run.test.js`

**Interfaces:**
- Consumes: Task 1's `ownCallName`; Task 2's `takeLaneAfterSlot`, `rowWeight`, `writeGateRow`; Task 3's `firstHoldNotice`, `collisionNotice`; `repositoryOf`; Task 7's `laneRunMode`, `limitSet`, `slotHeld`, `runCwd`.
- Produces in `main()`:
  - `runChecks({ …, onSpan })` (run.js): an optional `onSpan({ name, startMs, endMs })`, called once per check that ran (not for a skipped one), with `now()` read just before its `runOne` and just after its `retry` settles; a throw from `onSpan` is ignored. Its absence changes nothing.
  - `gateName = ownCallName({ cwd: process.cwd(), words: ['node', process.argv[1], ...process.argv.slice(2)] })` — the only lane value computed from `process.cwd()`. Every other lane read and write uses `runCwd` and `repo = repositoryOf(runCwd)` (Settled at planning).
  - At the checks' hold only (not in `holdFor`, so a retry's and adjudication's holds are untouched): right after `checksHold = holdFor(…)`, when `slotHeld(checksHold) && limitSet && laneRunMode !== 'off'`, `checksLane = takeLaneAfterSlot({ cwd: runCwd, name: gateName, weight: rowWeight({ cwd: runCwd, name: gateName, env: process.env }) ?? workerCap(coreCount(), slots), mode: laneRunMode, env: process.env })` and `checksLaneStartMs = Date.now()`. In the existing `finally` that releases `checksHold`, first `checksLane.release({ wallMs: Date.now() - checksLaneStartMs, cpuMs: ranChecks.reduce((n, c) => n + (c.cost && !c.cost.unavailable ? c.cost.cpuUserMs + c.cost.cpuSystemMs : 0), 0) })`, then `checksHold.release()`. A signal ends the process through `holdSlot`'s own handlers; the next lane reader removes the entry with no line, as the spec states.
  - `runChecks` is called with `onSpan: (s) => checkSpans.set(s.name, s)`; `checksStartMs`/`checksEndMs` (the first span's start, the last span's end) give the gate row's `wallMs`.
  - Before `lines.push('', 'report: …')`, only when `!nestedRun`: `writeGateRow({ cwd: runCwd, name: gateName, checks: ranChecks, wallMs: checksEndMs - checksStartMs, exitCode: effectivePass ? 0 : 1, takesLaneItself: limitSet, mode: laneRunMode, env: process.env })` when local checks ran; `firstHoldNotice({ repositoryKey: repo.key, mode: laneRunMode, limitSet, env })`; and for the first local check that is `tests` or a declared suite with `exitCode !== 0` (`null`, a timeout, included), `collisionNotice({ repositoryKey: repo.key, worktree: repo.worktree, startMs: checkSpans.get(name).startMs, endMs: checkSpans.get(name).endMs, mode: laneRunMode, limitSet, env })`; each text pushed as `lines.push('', text)`.
  - A nested gate (HELD=1 inherited) writes no row and prints no notice: it runs exactly as a nested run does today, and no suite run writes into the developer's real weights table through it.

- [ ] **Step 1: Append the failing tests** to `cli-slot-lane.test.js`:

```js
test('AC8.1 AC8.2 AC8.3: a recording run writes one gate row with the checks\' weight and cost, and a second run updates it', ...);
// --cmd types=<busy 300 ms> --cmd lint=<busy 300 ms> --cmd tests=<busy 300 ms>; rows = readTable(home, key).rows;
// Object.keys(rows) deepEquals [ownCallName({ cwd: repo, words: ['node', CLI, ...args] })]; source 'gate';
// the expected weight is computed inline from report.json's checks (cores = (cpuUserMs + cpuSystemMs) / durationMs;
// max(types + lint, tests), rounded, at least 1); runs[0].cpuMs = the sum of the three costs; second run: runs.length 2, one key.
test('AC8.4: mode off writes no row', ...);
test('AC9.2 AC9.4: with concurrency.suiteSlots: 1 the slot is in report.json and a kind self lane run line follows it', ...);
// holding, a lane-held call present; report.slot present; readLines(home) has one 'run' line with commands [gateName],
// weight workerCap(os cores, 1) (no row yet), asker null; its askedAt >= the waits/ 'acquired' line's at;
// its cpuMs is a number equal to the sum of report.json's checks' cost.cpuUserMs + cost.cpuSystemMs (an unmeasured check adds 0).
// A failing local retry or a --baseline run in the same limit repository adds no second run line (one per gate call).
// Second sub-case: policy.yml 'verify-suite-slots: 1' with --default-suite-slots 1 gives the same.
test('AC10.1 AC10.2: the first no-limit run on a holding machine prints the notice; a run in a second worktree does not', ...);
// git worktree add; the exact line asserted in the first run's stdout; absent from the second's.
test('AC10.3: no notice in a limit repository, or in recording or off', ...);
test('AC11.1: a failing tests check overlapped by another worktree\'s declared run prints the collision notice', ...);
// writeDeclared NAME (source 'declared'); appendLine a run line for worktree 'flow-record-907', the same key,
// askedAt now - 60000, wallMs 600000; --cmd tests=<exit 1>; stdout matches
// /^verify: these tests failed while another suite of this repository was running \(flow-record-907, \d\d:\d\d to \d\d:\d\d\)\. This repository set no limit, so its suites run side by side on this machine\. If they share a database or a port, set concurrency\.suiteSlots: 1 in \.claude-tweaks\/verify-scope\.json\.$/m
test('AC11.1: a timed-out tests check (exitCode null) overlapped by another worktree\'s declared run prints the collision notice', ...);
// --cmd tests=<sleep 5 s> --cmd-timeout tests=300; same overlapping run line; the same stdout match.
test('AC11.2 AC18.1: a run that overlapped only the types/lint stage, not the failing tests check, prints no notice', ...);
// --cmd types=<script that appends, through the checkout's lane log.js, a run line for worktree 'flow-record-907' with
// askedAt = its own start, waitedMs 0, wallMs 300, then sleeps 1500 ms> --cmd tests=<exit 1>: no notice in stdout.
// Control (same test): the script writing wallMs 600000 instead prints the notice, so the line is read.
test('AC11.2: no collision notice when the check passed, or in a limit repository', ...);
test('AC13.1: a failing gate check leaves its non-zero exitCode on its cost line, a timed-out one null', ...);
// readLines from plugin/bin/lib/test-cost/log.js over <repo>/.git; --cmd tests=<exit 3> gives 3;
// --cmd tests=<sleep 5 s> --cmd-timeout tests=300 gives null.
test('AC16.1: a nested gate (HELD=1) in a limit repository on a holding machine takes no slot, writes no waits line, no lane entry, no run line and no row', ...);
test('a lane home whose weights folder is a file changes neither the gate\'s exit code nor its report lines', ...);
```

Append to `tests/bin-lib/verify/run.test.js`:

```js
test('runChecks onSpan reports each run check\'s own start and end, none for a skipped check, and ignores a throwing onSpan', ...);
// fake now(); types and lint at once, then tests; a failing types skips tests: spans for types and lint only.
```

Append to `lane.test.js`:

```js
test('AC17.1: two verify.js runs in two worktrees started at once print the first-hold notice once between them', { skip: process.platform === 'win32' }, ...);
// fixture repo + git worktree add; holding, no notices.json; Promise.all of two verify.js children
// (laneChildEnv(slotEnv(dir, lane.env)), --cmd tests=node -e 0); FIRST_HOLD_NOTICE lines across both stdouts === 1;
// Object.keys(JSON.parse(notices.json).firstHold) deepEquals [repositoryOf(repo).key].
```

- [ ] **Step 2: Run the gate file to see it fail**

Run: `node --test tests/bin-lib/verify/cli-slot-lane.test.js`
Expected: FAIL after Step 1 — no gate row, no lane run line, no notice.

- [ ] **Step 3: Implement `onSpan` in `runChecks`, the lane after the checks' slot, the gate row and the two notices** as the Interfaces block states.

- [ ] **Step 4: Run both files to see them pass**

Run: `node tools/run-tests.js tests/bin-lib/verify/cli-slot-lane.test.js tests/bin-lib/test-runs/lane.test.js tests/bin-lib/verify/run.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add plugin/bin/verify.js plugin/bin/lib/verify/run.js tests/bin-lib/verify/cli-slot-lane.test.js tests/bin-lib/test-runs/lane.test.js tests/bin-lib/verify/run.test.js
git commit -m "Take the lane after the gate's checks' slot, write the gate row and print the two notices (refs #6860)"
```

---

### Task 9: The maintainer runner skips its slot under a lane-held call

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `tools/run-tests.js` (header lines 83–105; the slot block at lines 1201–1226)
- Modify: `tests/run-tests-isolation.test.js` (`withSandbox`)
- Test: `tests/run-tests-lane.test.js` (create)

**Interfaces:**
- Consumes: Task 1's `readLimitSet`, `laneHoldsCall`.
- Produces: inside `if (process.env.CT_TEST_SUITE_SLOT_HELD !== '1')`, before `ensureOwnDir(slotBase, …)`: `require(path.join(__dirname, '..', 'plugin', 'bin', 'lib', 'test-runs', 'lane'))` lazily inside try/catch (a copied runner without the module takes its slot); `laneHeld = laneHoldsCall({ pid: process.pid, env: process.env, limitSet: readLimitSet({ root: REPO_ROOT, env: process.env }) }) !== null`; when held, print the one ignored-variables line (only when at least one of the three is set) and skip `acquireSlot` (`lockPath` and `waitLog` stay null; the child still gets `CT_TEST_SUITE_SLOT_HELD=1` from `runnerChildEnv`); else today's block, unchanged. `withSandbox` sets `CT_LANE_HOME`/`CT_LANE_TMP` under its temp dir.

- [ ] **Step 1: Write the failing tests.** New `tests/run-tests-lane.test.js` (fixture root `scratchDir('run-tests-lane-', { realpath: true })` holding `tests/one.test.js` = `require('node:test')('one', () => {});`; `env = laneChildEnv(slotEnv(slotDir, { CT_RUN_TESTS_REPO_ROOT: root, ...lane.env }))`; spawn `node tools/run-tests.js tests/one.test.js` with `cwd: root`, `timeout: 60000`, `killSignal: 'SIGKILL'`; win32 skipped):

```js
test('AC12.1: CT_TEST_SUITE_SLOTS=3 under a lane-held call prints exactly one ignored line, takes no slot and writes no wait-log line', ...);
// lane.holdCall({ shellPid: process.pid }); stderr lines matching /ignored: this machine's lane/ deepEqual
// ["run-tests.js: CT_TEST_SUITE_SLOTS ignored: this machine's lane holds this run, so it takes no suite slot."];
// fs.existsSync(path.join(slotDir, 'waits')) === false; status 0.
test('AC12.1: all three variables set are named in one line, in order', ...);
// "run-tests.js: CT_TEST_SUITE_SLOTS, CT_TEST_SUBSET_SLOTS, CT_TEST_QUICK_SLOTS ignored: this machine's lane holds this run, so it takes no suite slot."
test('AC12.1: none set under a lane-held call prints no line and takes no slot', ...);
test('AC12.2: with the lane not holding the same command takes its quick-lane slot as today and prints no ignored line', ...);
// mode off; waits/<day>.jsonl holds queued and acquired lines with lane 'quick'.
test('a policy.yml verify-suite-slots: 1 in the fixture root takes the slot under a lane-held call', ...);
test('a copied runner without the lane module takes its slot as today', ...);
// copy tools/run-tests.js and plugin/bin/lib/suite-slot.js into <tmp>/tools and <tmp>/plugin/bin/lib, as copyRunner does.
```

In `run-tests-isolation.test.js`, add `CT_LANE_HOME: path.join(tmp, 'lane-home')` and `CT_LANE_TMP: path.join(tmp, 'lane-tmp')` to `withSandbox`'s env, and one test: `'withSandbox isolates the lane: both variables sit under the sandbox and neither path exists after a run'`.

- [ ] **Step 2: Run the new file to see it fail**

Run: `node --test tests/run-tests-lane.test.js`
Expected: FAIL — the runner takes its slot (a `waits/` line) and prints no ignored line (before Step 1 the file does not exist).

- [ ] **Step 3: Implement the lane check in `tools/run-tests.js`** and one header sentence: "On a machine whose lane holds (mode `holding`) a run in a repository that set no limit takes no slot when the lane already holds the call it runs under, and says so in one line when it ignores a slot-count variable."

- [ ] **Step 4: Run the runner suites to see them pass**

Run: `node tools/run-tests.js tests/run-tests-lane.test.js tests/run-tests-isolation.test.js tests/run-tests-exclude.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add tools/run-tests.js tests/run-tests-isolation.test.js tests/run-tests-lane.test.js
git commit -m "Skip the maintainer runner's slot under a lane-held call — one ignored-variables line (refs #6860)"
```

Not changed, by classification: `tests/test-impact-cli.test.js` and `tests/git-template-sample-hooks.test.js` strip `CT_TEST_SUITE_SLOT_HELD` but assert nothing about the slot, and the former runs a copied runner (its lane require fails open).

---

### Task 10: Documentation entries

**Role:** integration

**Files:**
- Modify: `docs/plugin-structure.md` (the `plugin/bin/lib/test-runs/` row, line 100; the `slot.js` clause in the `plugin/bin/lib/verify/` row, line 102; the `run-tests.js` entry, line 183; the `verify.js` command row, line 374)
- Modify: `plugin/skills/_shared/policy-schema.md` (the `verify-suite-slots` row, line 289)
- Modify: `plugin/bin/lib/policy-schema.js` (the comment at line 342)
- Test: `tests/test-runs-docs-conformance.test.js`

**Interfaces:** none (prose).

- [ ] **Step 1: Append the failing pins** to `tests/test-runs-docs-conformance.test.js`: in `'docs/plugin-structure.md lists test-runs.md and the test-runs module'`, `assert.match(moduleLine, /lane\.js/)` and `assert.match(moduleLine, /takes no slot/)`; and a new test reading `plugin/skills/_shared/policy-schema.md` whose `verify-suite-slots` row (the line starting `| ` + the backticked key) no longer matches `/verify\.js never reads/` and matches `/reads only this key's/`.

- [ ] **Step 2: Run the file to see it fail**

Run: `node --test tests/test-runs-docs-conformance.test.js`
Expected: FAIL after Step 1 — the test-runs line names no `lane.js`.

- [ ] **Step 3: Edit the four entries and the two policy-schema sites.**
  - `plugin/bin/lib/test-runs/` row: add "lane.js (#6860 — repositorySetLimit from the declaration and the verify-suite-slots source; laneHoldsCall: holding, no limit, a running entry whose shell is an ancestor, looked for every 50 ms for 1 s; ownCallName; takeLaneAfterSlot, a kind self entry after the slot in a repository that set a limit; the declared and gate rows; the first-hold and collision notices and <laneHome>/notices.json; never throws), so a no-limit run under a lane-held call takes no slot".
  - `slot.js` clause: add "holdSlot's laneHolds/limitSet: a no-limit run the lane holds takes no slot, sets CT_TEST_SUITE_SLOT_HELD=1 and CT_TEST_WORKERS = workerCap(cores, 1), and returns a laneHeld hold callers read as no slot (#6860)".
  - `run-tests.js` entry and `verify.js` command row: one clause each naming the lane skip, the runner's ignored-variables line, and the gate's lane-after-slot, gate row and two notices. Touch no other row (sibling parts #6858, #6861, #6862, #6864 edit this file at the same time).
  - `policy-schema.md`: replace "(verify.js never reads `policy.yml`)" with "(verify.js reads only this key's `source`, to tell an unset key from a set one, #6860)". Measured headroom: the file is 51,501 B against `RAIL_BYTES` 52,500 B (`plugin/bin/lib/skill-audit/budgets.js`); the edit adds about 50 B. `policy-schema.js` line 342's comment gets the same correction.

- [ ] **Step 4: Run the docs pins and the policy key suite**

Run: `node tools/run-tests.js tests/test-runs-docs-conformance.test.js tests/policy-verify-suite-slots.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add docs/plugin-structure.md plugin/skills/_shared/policy-schema.md plugin/bin/lib/policy-schema.js tests/test-runs-docs-conformance.test.js
git commit -m "Document the test path's and the gate's lane — lane.js entry, holdSlot skip, runner line, policy source read (refs #6860)"
```

---

## After the last task

The full suite's verdict is read from the PR's CI run, not a local `--full` run. A sweep for the scope keywords (`git grep -n -e holdSlot -e resolveSlots -e laneHeld -e slotReport -- plugin tools tests`) lists every caller this plan names and no other.
