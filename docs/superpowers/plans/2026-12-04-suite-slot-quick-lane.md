# Suite-Slot Quick Lane Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Short test runs (at most 4 test files, or a declared small suite) queue in their own `quick/` lane of the machine-wide suite slot, so a seconds-long run never waits behind a long one; a wait log and a maintainer summary tool measure the effect.

**Architecture:** The quick lane is a third directory under the slot base (`<base>/quick/`), using the unchanged lock/ticket/reclaim protocol of `plugin/bin/lib/suite-slot.js`. Each caller classifies its run once, before the ticket is written: `tools/run-tests.js` by resolved file count, `plugin/bin/verify.js` by its local checks. The library appends `queued`/`acquired`/`released` lines to `<base>/waits/<YYYY-MM-DD>.jsonl`; `tools/slot-waits.js` reads them and replays a before figure.

**Tech Stack:** Node 18+ CommonJS, `node --test` via `tools/run-tests.js`.

**Spec:** `.claude-tweaks/pipelines/2026-12-04T212323-spec-5761/work/5761-spec.md` (record #5761, risk flag `public-contract`).

## Global Constraints

Spec values (verbatim):

- `QUICK_MAX_FILES = 4`, exported from `plugin/bin/lib/suite-slot.js` and read by both callers.
- `CT_TEST_QUICK_SLOTS`: positive integer, default 2, runner only. `verify.js` ignores it, as it ignores the other `CT_TEST_*` count knobs.
- Lane names: `full`, `subset`, `quick`. `report.json`'s `slot.lane` and `retrySlot.lane` gain the value `quick`.
- Wait log lines, one JSON object per line, appended with a single write per line:
  - `{"v":1,"event":"queued","at":"<ISO time>","queuedAt":"<ISO time>","lane":"full|subset|quick","limit":<slots limit>,"files":<count or null>,"pattern":<true|false>,"tool":"<run-tests.js|verify.js|null>","pid":<pid>,"cwd":"<cwd>"}`
  - `{"v":1,"event":"acquired","at":"<ISO time>","queuedAt":"<ISO time>","waitedMs":<ms>,"lane":"…","index":<slot index>,"pid":<pid>}`
  - `{"v":1,"event":"released","at":"<ISO time>","queuedAt":"<ISO time>","lane":"…","index":<slot index>,"pid":<pid>,"heldMs":<ms>}`
- "One run is the lines that share a `pid` and a `queuedAt`. A pid alone is not a key, because pids are reused. Field names are stable; a later version may add fields, and a reader ignores fields it does not know."
- Do not change the lock directory, `slot-<i>.lock`, `slot-<i>.reclaim`, `ticket-<seq>.json`, `subset/` or the ticket JSON `{ pid, startedAt, cwd, slots? }`. No new fields in lock or ticket JSON (Non-Goals). Do not rename `subsetLaneSuites`.
- Log retention: 14 days; only `YYYY-MM-DD.jsonl` names dated more than 14 days before the newly created day file are removed; never any other name. A failed log write never fails or delays the run; one stderr line per process starting `suite-slot: wait log unavailable`.
- Record #6607 is in progress on `plugin/bin/verify.js` (the CI-source code paths). Keep every `verify.js` change confined to the lane choice around `chooseLane`, `holdFor` and the retry hold (expect a catch-up merge).
- Test commands use `node tools/run-tests.js <files>` (a direct multi-file `node --test` is refused by `tools/direct-test-run-guard.js`). The whole suite (`npm test -- --full`) is never a per-task step; CI runs it on the PR. Every new test name starts `#5761 ` so `--test-name-pattern "#5761"` selects exactly this record's tests.
- `tools/slot-waits.js` starts no child process (a `tools/` script that starts `node --test` is refused by the direct-test-run guard).
- Project maturity `established`: a task that changes pre-existing behavior first re-points the characterization tests that pin the old behavior (named in its Step 1), then adds the new ones.

Governing project skills (quoted verbatim; only the applicable rules):

- `suite-slot-test-env` (governs every test that spawns `tools/run-tests.js`/`verify.js` or calls `holdSlot`):
  - "Build the child env with `slotEnv(dir, extra)` from `tests/helpers/suite-slot-env.js`."
  - "An in-process `holdSlot` test passes an explicit `env` object, never `process.env` (`hold` in `tests/bin-lib/verify/slot.test.js`). `withSandbox` in `tests/run-tests-isolation.test.js` predates the helper and strips the same keys inline for `tools/run-tests.js` children."
  - "A test that waits on a slot-holding child bounds it with the spawn's own `timeout` and `killSignal: 'SIGKILL'` (`spawnVerifyWithScript` in `cli.test.js`), so a stuck child becomes a failed assertion, never a stuck suite. Never assert a wall-clock budget to catch a hang: under bounded test concurrency and sibling sessions, elapsed time tracks machine load, not the code."
  - "A test of that path strips both: `withSandbox` (or `slotEnv`) for HELD, plus `delete env.CI` (neither helper removes it), as AC3.7 in `tests/run-tests-isolation.test.js` does."
- `gh-api-module-pattern` / `cli-wrapper-contract.md` (governs `tools/slot-waits.js` and `plugin/bin/lib/suite-slot.js`):
  - "**The entry contract covers `plugin/bin/` CLIs that tests call in-process. It does not cover the maintainer CLIs under `tools/`.** Those are not shipped (`docs/decisions/0015-*`), so they follow their siblings' vocabulary instead. Exit 0 means done, 1 a failure or missing input, and 2 a usage error. `--help` or `-h` prints the usage line and exits 0. They need no `realDeps` or `deps.cwd()`. `tools/engine-measure.js` is the model."
  - "An existence or type check goes through `plugin/bin/lib/path-guard`'s `lstatType`, never a bare `fs.existsSync` — `tests/path-guard-conformance.test.js` (AC3.1) flags the token in any new `plugin/bin/lib/` file. A file the CLI is about to read is read directly with `ENOENT`/`ENOTDIR` caught as "absent", never checked for existence first (`docs/donts.md` `[IL-146]` …)."
- `bin-source-scan-conformance` (governs the AC19.4 test that reads `plugin/bin/lib/suite-slot.js` as text, and every new `plugin/bin` code line):
  - "If the suite reads a source file as text, read it through `readText` from `tests/helpers/read-skill.js`, not a raw `fs.readFileSync`: `raw-markdown-read` flags the raw read."
  - "Before a task that adds a `plugin/bin` module is called done, run the impact-selected set (`npm test`), not only the module's suites, and read the PR's CI: a scan of the whole tree may lie outside the selection too."
- `skill-prose-conformance-tests` (governs the AC19 prose tests over `plugin/skills/test/suite-slots.md` and `docs/plugin-structure.md`):
  - "Read governed markdown through `tests/helpers/read-skill.js`'s `readText()`, never a private `fs.readFileSync(p, 'utf8')`."
  - "Prove each assertion on a mutated copy of the live text instead: delete or alter only the pinned clause, then assert the shared assertion helper throws **with that assertion's own message**"
  - "When the assertion and the prose it pins are authored in the same change … copy the pinned literal out of the edit's own replacement text, never from memory of what that edit says."
  - "Before adding text to a file other suites pin, grep `tests/` for the file and each suite's slice anchors; keep the new text outside the slice, or re-prove that suite's go-red controls on the edited slice."
- `windows-checkout-test-parity`:
  - "A test reads a tracked text file through `tests/helpers/read-skill.js`'s `readText`, never a raw `fs.readFileSync(p, 'utf8')`"
  - Expected lock paths in every test are built with `path.join`, never a `/`-joined literal. The "Code parses text read from a tracked file" row does not apply to `tools/slot-waits.js` (the log is untracked runtime data written by our own writer with `\n`), but the reader still splits on `/\r?\n/`.

Skills read and not applicable: `lock-race-test-seam` (its own description scopes it to `plugin/bin/lib/file-lock.js`, and `suite-slot-test-env` calls that "a different lock"); `single-source-constant-guard` (guards skill-size numbers in `budgets.js`; `QUICK_MAX_FILES` is a single exported constant with no scatter guard asked for); `node-test-output-evidence` (no code here reads `node --test` output as evidence for a verdict; the runner tests only match the `tests N` summary line as before).

Source-scan sanctioned forms for `plugin/bin/` (checked against `tests/path-guard-conformance.test.js`, `tests/windows-hide-spawn-conformance.test.js`, `tests/path-containment-conformance.test.js`, `tests/bin-lib/exit-code-conformance.test.js`): `plugin/bin/lib/suite-slot.js`, `plugin/bin/lib/verify/slot.js` and `plugin/bin/verify.js` must gain no `existsSync`/`realpathSync` token (none is allowlisted for them) — create `waits/` with the module's own `ensureOwnDir`, list it with `fs.readdirSync`, and read the lock's `startedAt` with a direct `readFileSync` catching `ENOENT`; no new `child_process` call; no `startsWith(… path.sep)`; no `process.exit(`.

## Review Focus

1. A failed or racing log write (a `waits` path that is a file, a full disk, two writers creating the same day file) must never fail, delay or double-warn a run — Task 3's AC15 runner test and Task 2's concurrent-creator retention guard pin it.
2. A pre-existing day file must not trigger retention (only the writer that creates the day file prunes) — Task 2 adds "retention runs only when the day file is created" with an old file that must survive.
3. A run that never queued (nested `CT_TEST_SUITE_SLOT_HELD=1`, `verify.js` with no local check) must write no log line and create no `waits/` — Task 5 re-points `cli-slot-queue.test.js`'s nested-runner test to assert `waits` absent from the slot dir for the nested child (the parent's lines only) and Task 5's no-local-check test keeps `fs.existsSync(dir) === false`.
4. A `--files-from` or impact subset that falls back to the full suite on win32 (#4134) must take the full lane, never quick — Task 3 re-asserts in the existing `#4134 AC2.1` test that neither `quick/` nor `subset/` exists.
5. A `waits/` entry named like a day file but not a regular file (a directory `2026-11-01.jsonl`) must not crash retention — Task 2's retention test plants one and asserts the run still acquires.

---

### Task 1: Quick lane, lane table and count fallback in the slot library

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/suite-slot.js` (`resolveSlots` lines 33-39, `slotLane` lines 44-48, exports lines 346-348)
- Modify: `tools/run-tests.js` (line 1055 call site only: `slotLane(slotBase, roots === null)` → `slotLane(slotBase, roots === null ? 'subset' : 'full')`; lane choice proper is Task 3)
- Modify: `plugin/bin/lib/verify/slot.js` (line 82 call site only: `slotLane(base, lane === 'subset')` → `slotLane(base, lane)`)
- Test: `tests/bin-lib/suite-slot/suite-slot.test.js`
- Test: `tests/run-tests-isolation.test.js` (characterization re-points: lines 76-79 `slotLane` table test, line 613 `slotLane(dir, true)`)

**Interfaces:**
- Produces: `QUICK_MAX_FILES` (number, 4); `LANE_NAMES` (`['full', 'subset', 'quick']`); `slotLane(baseDir, lane)` where `lane` is `'full' | 'subset' | 'quick'` → `{ dir, slotsVar, defaultSlots }` (`full`: `{ dir: baseDir, slotsVar: 'CT_TEST_SUITE_SLOTS', defaultSlots: 1 }`; `subset`: `{ dir: <base>/subset, slotsVar: 'CT_TEST_SUBSET_SLOTS', defaultSlots: 1 }`; `quick`: `{ dir: <base>/quick, slotsVar: 'CT_TEST_QUICK_SLOTS', defaultSlots: 2 }`), throwing `TypeError` on any other value (a boolean included); `resolveSlots(env, log, key = 'CT_TEST_SUITE_SLOTS', label = 'suite-slot', fallback = 1)` → positive integer, whose invalid-value line is `` `${label}: ignoring invalid ${key}=${JSON.stringify(raw)} (want a positive integer) — using ${fallback} slot${fallback === 1 ? '' : 's'}.` `` and whose unset value returns `fallback`.
- Return-shape widening (checked): `slotLane` gains `defaultSlots`; the only `deepStrictEqual` over it is `tests/run-tests-isolation.test.js:76-79`, re-pointed here. Its two code callers are the two one-line edits above.

- [ ] **Step 1: Re-point the characterization tests, then write the failing tests**

In `tests/run-tests-isolation.test.js`: lines 77-78 become
```js
assert.deepStrictEqual(slotLane('/slots', 'subset'), { dir: path.join('/slots', 'subset'), slotsVar: 'CT_TEST_SUBSET_SLOTS', defaultSlots: 1 });
assert.deepStrictEqual(slotLane('/slots', 'full'), { dir: '/slots', slotsVar: 'CT_TEST_SUITE_SLOTS', defaultSlots: 1 });
```
and line 613 becomes `slotLane(dir, 'subset')`.

Append to `tests/bin-lib/suite-slot/suite-slot.test.js` (in-process; holders are fake pid `424242` reported live by `isAlive: (p) => p === 424242`, the acquirer is `pid: 111`; temp dirs from `tests/helpers/tmp-dir.js`'s `scratchDir`; a helper `held(dir, i)` writes `slot-<i>.lock` naming 424242, creating `dir` with `{ recursive: true, mode: 0o700 }`; `noSleep` throws `'sleep must not be called'`):

```js
test('#5761 slotLane: quick lane, its knob and default; unknown lanes throw', () => {
  assert.deepStrictEqual(mod.slotLane('/s', 'quick'), { dir: path.join('/s', 'quick'), slotsVar: 'CT_TEST_QUICK_SLOTS', defaultSlots: 2 });
  assert.strictEqual(mod.QUICK_MAX_FILES, 4);
  assert.deepStrictEqual(mod.LANE_NAMES, ['full', 'subset', 'quick']);
  for (const bad of [true, false, 'fast', undefined]) assert.throws(() => mod.slotLane('/s', bad), TypeError);
});
test('#5761 resolveSlots: unset returns the fallback; invalid names the fallback actually used', () => {
  assert.strictEqual(mod.resolveSlots({}, () => {}, 'CT_TEST_QUICK_SLOTS', 'x', 2), 2);
  const lines = [];
  assert.strictEqual(mod.resolveSlots({ CT_TEST_QUICK_SLOTS: 'x' }, (l) => lines.push(l), 'CT_TEST_QUICK_SLOTS', 'run-tests.js', 2), 2);
  assert.deepStrictEqual(lines, ['run-tests.js: ignoring invalid CT_TEST_QUICK_SLOTS="x" (want a positive integer) — using 2 slots.']);
});
test('#5761 AC1.1: with the full and subset slots held live, a quick acquire returns quick/slot-0.lock without sleeping', ...);
  // held(base, 0); held(subset, 0); acquireSlot({ dir: quick, slots: 2, sleep: noSleep, ... }) === path.join(base, 'quick', 'slot-0.lock')
test('#5761 AC2.1: with every quick slot held live, a subset acquire returns subset/slot-0.lock without sleeping', ...);
  // held(quick, 0); held(quick, 1); subset acquire, slots 1, noSleep
test('#5761 AC20.1: quick/slot-0 held — a limit-1 acquire waits, a limit-2 acquire returns quick/slot-1.lock', ...);
  // limit 1: sleep throws new Error('WAITED') → assert.throws(/WAITED/); lines logged name path.join(quick, 'slot-0.lock'); no ticket left naming 111
  // limit 2 (fresh call): returns path.join(quick, 'slot-1.lock') with noSleep
test('#5761 AC20.2: only quick/slot-1 held — a limit-1 acquire returns quick/slot-0.lock', ...);
test('#5761 AC5.1: with quick/ and waits/ present in the slot base, a full-lane acquire returns <base>/slot-0.lock', ...);
  // mkdir base/quick (holding a live slot-0.lock and ticket-1.json), base/waits (holding 2026-12-04.jsonl); acquireSlot({ dir: base, slots: 1, sleep: noSleep }) === path.join(base, 'slot-0.lock')
```
Proof(public-contract): the `#5761 AC5.1` test above shows an old-reader-shaped full-lane acquire over a slot base that already holds live `quick/` lock and ticket files and a `waits/` day file still returns `<base>/slot-0.lock` without sleeping, and the pre-existing tests in `tests/bin-lib/suite-slot/suite-slot.test.js` run unchanged in Step 4 (AC5's second half); Task 6 documents `report.json`'s `lane` as an open set a reader must accept unknown values of.

AC3 (arrival order inside the quick lane) is a real-process test in the same file, modelled on `WAITER` in `tests/run-tests-isolation.test.js:1005-1021` (its own local copy, requiring `plugin/bin/lib/suite-slot.js` by absolute path):

```js
test('#5761 AC3.1: with both quick slots held and two quick waiters queued, the earlier ticket acquires first', async () => {
  // held by this live test process: quick/slot-0.lock and quick/slot-1.lock (pid: process.pid)
  // start waiter A (slots 2, pollMs 20); wait for 'waiting A'; start B; wait for 'waiting B'
  // unlink quick/slot-0.lock → wait for 'acquired A'; assert no 'acquired B'
  // unlink quick/slot-1.lock → wait for 'acquired B'
  // every waiter is spawned with { timeout: 60000, killSignal: 'SIGKILL' } and SIGKILLed in finally
});
```

- [ ] **Step 2: Run the tests to see them fail**

Run: `node tools/run-tests.js --test-name-pattern "#5761" tests/bin-lib/suite-slot/suite-slot.test.js`
Expected: FAIL after Step 1 (`mod.slotLane('/s', 'quick')` returns the base lane; `QUICK_MAX_FILES` is undefined)

- [ ] **Step 3: Implement in `plugin/bin/lib/suite-slot.js`**

A frozen `LANES` table `{ full: { sub: null, slotsVar, defaultSlots }, subset: …, quick: … }` drives `slotLane`; `resolveSlots` takes `fallback`; export `QUICK_MAX_FILES`, `LANE_NAMES`. Update `POSITIVE_INT`'s comment to name `CT_TEST_QUICK_SLOTS`. Make the two one-line call-site edits in `tools/run-tests.js` and `plugin/bin/lib/verify/slot.js`.

- [ ] **Step 4: Run the tests to see them pass**

Run: `node tools/run-tests.js tests/bin-lib/suite-slot/suite-slot.test.js tests/run-tests-isolation.test.js tests/bin-lib/verify/slot.test.js`
Expected: PASS (every pre-existing test unchanged in `suite-slot.test.js`)

- [ ] **Step 5: Commit**

```bash
git add plugin/bin/lib/suite-slot.js tools/run-tests.js plugin/bin/lib/verify/slot.js tests/bin-lib/suite-slot/suite-slot.test.js tests/run-tests-isolation.test.js
git commit -m "Add the quick lane to the suite-slot library — lane table, QUICK_MAX_FILES, per-lane count fallback (refs #5761)"
```

---

### Task 2: Wait log writer and retention in the slot library

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/suite-slot.js` (`acquireSlot` lines 277-320, `releaseSlot` lines 325-331, header lines 3-16)
- Test: `tests/bin-lib/suite-slot/suite-slot.test.js`

**Interfaces:**
- Consumes: `slotIndexOf`, `ensureOwnDir`, `unlinkQuiet` (same file).
- Produces: `acquireSlot({ …existing, waitLog })` where `waitLog` is optional `{ dir, lane, files = null, pattern = false, tool = null, warn }` (`dir` = `<slot base>/waits`; `warn(line)` defaults to writing `line + '\n'` to `process.stderr`); `releaseSlot(lockPath, pid, { waitLog, now = Date.now } = {})`; exported `WAIT_LOG_RETENTION_DAYS = 14`. Without `waitLog` neither function writes anything (existing in-process tests unaffected).
- Behavior: `acquireSlot` writes `queued` right after `takeTicket` (before the first slot try, so an abandoned wait leaves it); writes `acquired` (`waitedMs = now() - queuedMs`, `index = slotIndexOf(lockPath)`) immediately before each `return lockPath`; records `queuedAt` in a module-level `Map` keyed by the returned lock path. `releaseSlot` reads the lock's `startedAt` before unlinking (direct read, `ENOENT` = nothing to log), writes `released` with `heldMs = now() - Date.parse(startedAt)` only when it removed the lock, and deletes the map entry. Each line is one `fs.appendFileSync` call. The day file is `<dir>/<UTC YYYY-MM-DD of at>.jsonl`; the writer first tries the append with `{ flag: 'ax' }` (exclusive create) and on `EEXIST` appends with `'a'`; only the `'ax'` winner runs retention: `readdirSync(dir)`, and for each name matching `/^(\d{4})-(\d{2})-(\d{2})\.jsonl$/` whose date is more than `WAIT_LOG_RETENTION_DAYS` days before the new day, `unlinkSync` inside its own try/catch. `dir` is made with `ensureOwnDir(dir)`. Every write path is wrapped so any throw becomes one `warn('suite-slot: wait log unavailable — {message}; the run continues without it')` per process (a module-level flag) and never propagates.
- Header: add `quick/` and `waits/` to the list of names that must stay stable; say the log's field names are stable and new fields may be added; name `waitLog.warn`'s default as the one more place the module reads `process` state.

- [ ] **Step 1: Write the failing tests** (append to `tests/bin-lib/suite-slot/suite-slot.test.js`; `now` injected as a fixed clock `Date.parse('2026-12-04T10:00:00.000Z')`; `readLog(dir)` parses every line of every `*.jsonl` file in `dir`)

```js
test('#5761 a waitLog acquire and release write queued, acquired, released with the spec fields', () => {
  // acquire on quick (slots 2) with waitLog { dir: <base>/waits, lane: 'quick', files: 3, pattern: true, tool: 'run-tests.js' }, then releaseSlot(lock, 111, { waitLog, now })
  // lines for pid 111: events ['queued','acquired','released']; queued: { v: 1, lane: 'quick', limit: 2, files: 3, pattern: true, tool: 'run-tests.js', pid: 111, cwd: '/work/a' }
  // acquired: waitedMs 0, index 0; released: index 0, heldMs a number >= 0; all three share queuedAt === '2026-12-04T10:00:00.000Z'
  // the day file is waits/2026-12-04.jsonl
});
test('#5761 without waitLog nothing is written and no waits/ is created', ...);
test('#5761 AC16.1: creating a new day file removes only the 15-day-old dated file', () => {
  // waits/ holds 2026-11-19.jsonl (15 days before), 2026-11-20.jsonl (14 days), notes.txt, and a DIRECTORY named 2026-11-01.jsonl
  // acquire with waitLog → remaining names: ['2026-11-01.jsonl', '2026-11-20.jsonl', '2026-12-04.jsonl', 'notes.txt'] (sorted); the acquire returned its lock
});
test('#5761 retention runs only when the writer creates the day file', ...);
  // waits/2026-12-04.jsonl already exists, 2026-11-19.jsonl present → after acquire+release it is still present
test('#5761 AC19.4: the library header lists quick/ and waits/ as stable names and says log fields are stable', () => {
  // readText('plugin/bin/lib/suite-slot.js'); slice from the top to the first `const fs = require` line
  // assert the slice includes '`quick/`', '`waits/`' and matches /field names are stable/; go-red: the same assertion helper throws on the slice with '`waits/`' removed, with its own message
});
```

AC14 (process-level, same file):

```js
test('#5761 AC14.1: a waiter killed with SIGKILL while queued leaves a queued line and no acquired line', async () => {
  // quick/slot-0 and quick/slot-1 held by this live test process; spawn a `node -e` waiter
  // (acquireSlot on quick, slots 2, real Atomics sleep, waitLog { dir: waits, lane: 'quick', tool: null })
  // with { timeout: 60000, killSignal: 'SIGKILL' }; poll until readLog(waits) has a queued line for child.pid; child.kill('SIGKILL'); await exit
  // events for child.pid === ['queued']
});
```

- [ ] **Step 2: Run the tests to see them fail**

Run: `node tools/run-tests.js --test-name-pattern "#5761" tests/bin-lib/suite-slot/suite-slot.test.js`
Expected: FAIL after Step 1 (no `waits/` file is written)

- [ ] **Step 3: Implement per the Interfaces block**

Keep `acquireSlot`'s polling loop as is; route its two `return lockPath` sites through one local `acquired(lockPath)` that writes the line and records the map entry.

- [ ] **Step 4: Run the tests to see them pass**

Run: `node tools/run-tests.js tests/bin-lib/suite-slot/suite-slot.test.js tests/run-tests-isolation.test.js tests/path-guard-conformance.test.js tests/windows-hide-spawn-conformance.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add plugin/bin/lib/suite-slot.js tests/bin-lib/suite-slot/suite-slot.test.js
git commit -m "Add the suite-slot wait log — queued, acquired and released lines with 14-day retention (refs #5761)"
```

---

### Task 3: Runner classification, `CT_TEST_QUICK_SLOTS` and wait-log wiring

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `tools/run-tests.js` (header lines 19-32 and 83-91; acquire block lines 1048-1068; `cleanup` lines 1097-1100; exports near line 824)
- Create: `tests/fixtures/run-tests/stub-verify/declaration.js`, `tests/fixtures/run-tests/stub-verify/changed-files.js`, `tests/fixtures/run-tests/stub-verify/impact.js`, `tests/fixtures/run-tests/stub-verify/scope.js`
- Test: `tests/run-tests-isolation.test.js` (re-points: `withSandbox` lines 711-745 also deletes `CT_TEST_QUICK_SLOTS`; line 942 and line 1558 `SLOT_LOCKS(path.join(sb.slotDir, 'subset'))` become `SLOT_LOCKS(path.join(sb.slotDir, 'quick'))` — those runs name 1-2 files, so they now take the quick lane; the test title at line 1540 says "on the quick lane"; the `#4134 AC2.1` test at line 1238 also asserts `!fs.existsSync(path.join(sb.slotDir, 'quick'))`)

**Interfaces:**
- Consumes: Task 1's `slotLane(base, lane)`, `resolveSlots(…, fallback)`, `QUICK_MAX_FILES`; Task 2's `waitLog` options.
- Produces: exported pure `runLane({ roots, fileCount })` → `'full'` when `roots !== null`, else `'quick'` when `fileCount <= QUICK_MAX_FILES`, else `'subset'`; exported pure `hasNamePattern(nodeFlags)` → true when any flag starts with `--test-name-pattern` (it does not change the lane). The acquire uses `lane = slotLane(slotBase, runLane({ roots, fileCount: files.length }))`, `slots: resolveSlots(process.env, console.error, lane.slotsVar, LABEL, lane.defaultSlots)`, `slotsVar: lane.slotsVar` (so the wait line says `set CT_TEST_QUICK_SLOTS to raise the limit`), and `waitLog: { dir: path.join(slotBase, 'waits'), lane: <name>, files: files.length, pattern: hasNamePattern(parsed.nodeFlags), tool: LABEL }`; `cleanup` passes the same `waitLog` to `releaseSlot`. `roots` and `files` are read after the win32 fallback (lines 1027-1036), so a fallen-back run is `full`.
- Stub-verify fixture: copied by tests into `<copied checkout>/plugin/bin/lib/verify/`, it makes `selectChangedTests`' lazy requires (`tools/run-tests.js:655-660`) return a selection: `readDeclaration` → `{ ok: true, decl: { impact: { suite: 'tests' } } }`; `resolveBase` → `'a'.repeat(40)`; `changedFiles` → `{ files: [], statuses: null }`; `gitLocations`, `loadImpactContext`, `runImpactFetch` no-ops and `checkoutImpactContext` → `{}`; `selectScope` → `{ impact: { files: JSON.parse(process.env.CT_STUB_IMPACT_FILES) }, suites: ['tests'] }`.

- [ ] **Step 1: Re-point the characterization tests (listed under Files), then write the failing tests** (all in `tests/run-tests-isolation.test.js`, inside `withSandbox`; a helper `quickLayout(sb, n, { failLast })` copies the runner beside `plugin/bin/lib/suite-slot.js` (as `copyRunner`), writes `tests/f1.test.js`…`tests/f<n>.test.js` from `tmpdir-probe.fixture.js` (the last from `fail-probe.fixture.js` when `failLast`), and the stub-verify modules; `holdLane(sb, lane, i)` writes `<slotDir>/<lane>/slot-<i>.lock` naming `process.pid`; `waitLines(sb, pid)` parses every `<slotDir>/waits/*.jsonl` line for `pid`; every `spawnSync` passes `timeout` and `killSignal: 'SIGKILL'`; a waiting child is a `spawn` watched with `until(…)` for `waiting for a test-suite slot` and SIGKILLed in `finally`)

```js
test('#5761 runLane and hasNamePattern', () => {
  assert.strictEqual(runLane({ roots: null, fileCount: 4 }), 'quick');
  assert.strictEqual(runLane({ roots: null, fileCount: 5 }), 'subset');
  assert.strictEqual(runLane({ roots: ['tests'], fileCount: 1 }), 'full');
  assert.strictEqual(hasNamePattern(['--test-name-pattern=x']), true);
  assert.strictEqual(hasNamePattern(['--test-reporter=tap']), false);
});
test('#5761 AC6.1: with the subset slot held live, 4 file operands, a --files-from list of 4 and a bare run selecting 4 start without waiting and exit with their tests\' code', ...);
  // quickLayout(sb, 4, { failLast: true }); holdLane(sb, 'subset', 0)
  // operands: ['tests/f1.test.js', …, 'tests/f4.test.js']; list file of the same 4; bare: no args, env { ...sb.env, CT_STUB_IMPACT_FILES: JSON.stringify([...4 paths]) } with delete env.CI
  // each: status === 1, stdout matches TESTS_RAN(4), stderr doesNotMatch /waiting for a test-suite slot/
test('#5761 AC7.1: with the subset slot held live, the same three forms with 5 files wait naming the subset lock', ...);
  // each form spawned; stderr includes 'waiting for a test-suite slot' and path.join(sb.slotDir, 'subset', 'slot-0.lock'); probe never ran
test('#5761 AC8.1 AC8.2: --test-name-pattern x with one operand starts at once; with 5 operands it waits', ...);
  // also: waitLines(sb, result.pid) queued line has pattern === true, lane 'quick'
test('#5761 AC9.1: --full and a root-argument run take the full lane with 4 or fewer files', ...);
  // quickLayout(sb, 2); runs ['--full'] and ['tests']; queued line lane === 'full'; !fs.existsSync(path.join(sb.slotDir, 'quick')) and same for 'subset'
test('#5761 AC4.1: CT_TEST_QUICK_SLOTS unset, quick/slot-0 held live — a one-file run starts without the wait line on quick/slot-1', ...);
  // acquired line for result.pid: { lane: 'quick', index: 1 }
test('#5761 AC4.2: both quick slots held live — the run prints the wait line naming a quick-lane lock', ...);
  // stderr includes path.join(sb.slotDir, 'quick', 'slot-') and 'set CT_TEST_QUICK_SLOTS to raise the limit'
test('#5761 AC4.3: CT_TEST_QUICK_SLOTS=x prints one line naming the value and 2 slots, and uses 2', ...);
  // holdLane(sb, 'quick', 0); env CT_TEST_QUICK_SLOTS: 'x'; stderr lines containing 'ignoring invalid CT_TEST_QUICK_SLOTS="x"' — exactly one, and it includes 'using 2 slots'; acquired index === 1
test('#5761 AC13.1 AC13.2: one runner run leaves exactly queued, acquired, released for its pid, sharing queuedAt, files = run file count', ...);
  // quickLayout(sb, 3); operands f1..f3; waitLines(sb, result.pid).map(l => l.event) deepEqual ['queued','acquired','released']; each has the spec's fields; queued.files === 3; queued.tool === 'run-tests.js'
test('#5761 AC15.1: with <slot base>/waits a regular file the run still locks and releases, and warns exactly once', ...);
  // fs.writeFileSync(path.join(sb.slotDir, 'waits'), ''); status 0; stderr lines starting 'suite-slot: wait log unavailable' length === 1; SLOT_LOCKS(path.join(sb.slotDir, 'quick')) deepEqual []
```

- [ ] **Step 2: Run the tests to see them fail**

Run: `node tools/run-tests.js --test-name-pattern "#5761" tests/run-tests-isolation.test.js`
Expected: FAIL after Step 1 (`runLane` is not exported; a 4-file run waits behind the held subset slot until the spawn timeout)

- [ ] **Step 3: Implement per the Interfaces block; rewrite the header**

Header (lines 19-32 and 83-91): three lanes — full (`CT_TEST_SUITE_SLOTS`, default 1) for whole-suite, root, `--full`, `--shard`, `--record-durations` and win32-fallback runs; subset (`CT_TEST_SUBSET_SLOTS`, default 1) for a subset of 5 or more files; quick (`CT_TEST_QUICK_SLOTS`, default 2) for a subset (file operands, `--files-from`, impact selection) of at most `QUICK_MAX_FILES` files, a name pattern not changing the class; every acquire and release appends to `<slot dir>/waits/`. Replace "(the same lane, slot and environment as `--files-from`)" at line 21 with wording true for both lanes.

- [ ] **Step 4: Run the tests to see them pass**

Run: `node tools/run-tests.js tests/run-tests-isolation.test.js tests/run-tests-exclude.test.js tests/run-tests-shard.test.js tests/run-tests-default-run.test.js tests/tmp-dir-cleanup-conformance.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add tools/run-tests.js tests/run-tests-isolation.test.js tests/fixtures/run-tests/stub-verify
git commit -m "Send runs of at most four test files to the quick lane in run-tests.js — CT_TEST_QUICK_SLOTS, wait log (refs #5761)"
```

---

### Task 4: `tools/slot-waits.js` summary and replay, with a real-input probe

**Role:** judgment

**Files:**
- Create: `tools/slot-waits.js`
- Test: `tests/slot-waits.test.js`

**Interfaces:**
- Consumes: the log line shapes (Global Constraints); `defaultSlotBase` from `plugin/bin/lib/suite-slot.js`.
- Produces: `run(argv, deps = {})` → exit code (0 done, 1 an unreadable `waits/` other than absent, 2 usage; `--help`/`-h` prints usage, exit 0); `deps`: `{ stdout, stderr, isAlive = isPidAlive, now = Date.now, env = process.env, tmpdir = os.tmpdir(), readdir = fs.readdirSync, readFile = fs.readFileSync }`. Flags: `--dir <slot base>` (default `defaultSlotBase(env, tmpdir)`), `--since <ISO time>` (default `now - 7 days`), `--slots <n>` (positive integer; default the highest `limit` on a subset-lane `queued` line in the window, else 1), `--json`. Pure exports `readLog(waitsDir, { since, readdir, readFile })` → `{ runs, skippedLines }` (a run keyed by `pid` + `queuedAt`, holding its `queued`/`acquired`/`released` lines; a day file whose name date is before `since`'s day is skipped; a vanished file — `ENOENT` on read — is skipped silently; a non-JSON line, or JSON lacking `event`/`pid`/`queuedAt`, increments `skippedLines`; unknown fields are ignored) and `summarize(runs, { slots, isAlive, since, skippedLines })` → the spec's JSON object (`since`, `skippedLines`, `replaySlots`, `lanes`, `quickReplay`). Lines split on `/\r?\n/`. The script entry is `if (require.main === module) process.exitCode = run(process.argv.slice(2), { stdout: (t) => process.stdout.write(t), stderr: (t) => process.stderr.write(t) });`.
- Counting rules (spec, verbatim in effect): a lane's `runs` = its runs with an `acquired` line, wait figures over their `waitedMs`; a `queued` with no `acquired` is `abandoned` when `isAlive(pid)` is false, `waiting` when true; an `acquired` with no `released` is left out of the replay and counted in `quickReplay.leftOut`; percentiles are nearest-rank (`sorted[ceil(p × n) - 1]`, median = p 0.5), all zeros for an empty list.
- Replay: every subset- and quick-lane run with both `acquired` and `released`, sorted by `queuedAt`, served through one arrival-order queue of `replaySlots` slots (start = max(arrival, earliest free slot), hold = `heldMs`); a quick run's replay wait is its before figure, its `waitedMs` its after figure. `quickReplay.limits` holds exactly two sentences, also printed in the text output: `Runs from checkouts or plugin builds without the wait log are missing, so the before figure is a lower bound.` and `The replay keeps each run's logged arrival time and hold time; it estimates the old rule on the same workload and is not a rerun.`
- Text output (no `--json`): one line per lane `{lane}: {runs} runs, wait median {s}s, p90 {s}s, max {s}s, total {s}s, {abandoned} abandoned, {waiting} waiting`, then `quick replay ({replaySlots} slot(s)): {runs} runs — after median …, before median …, total {after}s → {before}s; {leftOut} left out`, then the two limit sentences, then `{skippedLines} unreadable line(s) skipped` when non-zero.

- [ ] **Step 1: Write the failing tests** (`tests/slot-waits.test.js`; fixture logs written into a `scratchDir` slot base as `waits/2026-12-04.jsonl` by a helper `line(obj)` = `JSON.stringify(obj)`; `run` called in-process with collected `stdout`/`stderr` and an injected `isAlive`)

```js
test('#5761 AC17.1: the replay serves quick runs behind the logged subset run', () => {
  // subset run: queued/acquired at 2026-12-04T20:20:00.000Z (queuedAt the same, waitedMs 0, limit 1), released heldMs 420000
  // quick runs queuedAt 20:21:00Z, 20:24:26Z, 20:25:19Z, waitedMs 0, heldMs 5000, 3000, 4000, limit 2
  // run(['--dir', base, '--since', '2026-12-01T00:00:00Z', '--json']) === 0
  // out.replaySlots === 1; out.lanes.quick.runs === 3; out.quickReplay.after.totalMs === 0
  // out.quickReplay.before.waitsMs deepEqual [360000, 159000, 109000]
  // before: { medianMs: 159000, p90Ms: 360000, maxMs: 360000, totalMs: 628000 }
});
test('#5761 AC18.1 AC18.3: dead pids — 1 abandoned, the unreleased run left out, and the limits stated', ...);
  // quick lane: pid 901 queued only; pid 902 queued + acquired, no released; isAlive: () => false
  // lanes.quick.abandoned === 1, waiting === 0, runs === 1; quickReplay.leftOut === 1; quickReplay.runs === 0
  // quickReplay.limits deepEqual the two sentences; the text-mode run's stdout includes both sentences
test('#5761 AC18.2: the same pids alive — 1 waiting, 0 abandoned', ...);
test('#5761 AC21.1 AC21.2: a non-JSON line is skipped and counted; an unknown field is read normally', ...);
  // file holds 'not json', and a quick run whose lines carry extra: { future: 1 } → skippedLines === 1, lanes.quick.runs === 1
test('#5761 AC21.3: a day file removed while the tool runs does not fail it', ...);
  // deps.readdir returns the real names plus '2026-12-03.jsonl' that does not exist → exit 0, lanes computed from the real file
test('#5761 usage: --slots must be a positive integer; an unknown flag exits 2; --help exits 0', ...);
```

- [ ] **Step 2: Run the tests to see them fail**

Run: `node tools/run-tests.js tests/slot-waits.test.js`
Expected: FAIL (`Cannot find module '../tools/slot-waits'`)

- [ ] **Step 3: Implement `tools/slot-waits.js` per the Interfaces block**

Header comment: what it reads, the counting and replay rules, the flags, the exit codes, and that it starts no child process.

- [ ] **Step 4: Run the tests to see them pass**

Run: `node tools/run-tests.js tests/slot-waits.test.js tests/raw-markdown-read-conformance.test.js tests/direct-test-run-guard.test.js`
Expected: PASS

- [ ] **Step 5: Real-input probe (stated risk: no real log exists yet; every earlier input is a hand-built fixture)**

Produce a real log with the real runner in a private slot dir under the run directory, then read it with the tool and count it independently:

```bash
mkdir -p "$PIPELINE_RUN_DIR/evidence/slots"
CT_TEST_SUITE_SLOT_DIR="$PIPELINE_RUN_DIR/evidence/slots" node tools/run-tests.js tests/bin-lib/verify/slot.test.js
CT_TEST_SUITE_SLOT_DIR="$PIPELINE_RUN_DIR/evidence/slots" node tools/run-tests.js tests/bin-lib/suite-slot/suite-slot.test.js tests/bin-lib/verify/slot.test.js tests/slot-waits.test.js tests/bin-lib/verify/declaration.test.js tests/helpers-strip-comments.test.js
node tools/slot-waits.js --dir "$PIPELINE_RUN_DIR/evidence/slots" --json > "$PIPELINE_RUN_DIR/evidence/slot-waits-probe.txt"
wc -l "$PIPELINE_RUN_DIR"/evidence/slots/waits/*.jsonl >> "$PIPELINE_RUN_DIR/evidence/slot-waits-probe.txt"
```
Expected: `wc -l` reports 6 lines (3 per run); the tool reports `lanes.quick.runs` 1, `lanes.subset.runs` 1, `skippedLines` 0, `quickReplay.runs` 1, `leftOut` 0. Reconcile the two counts; any mismatch is a defect fixed in this task before Task 5 starts. Record one `decisions.md` entry via `node "${CLAUDE_PLUGIN_ROOT}/bin/log-decision.js" --run "$PIPELINE_RUN_DIR" --section "/build" --status AUTO --step "AC evidence" --text-file "{text-file}"` whose one line names the probe (real-input probe for AC13/AC17), the command shape, the printed counts and the evidence path.

- [ ] **Step 6: Commit**

```bash
git add tools/slot-waits.js tests/slot-waits.test.js
git commit -m "Add tools/slot-waits.js — per-lane queue waits and a replayed before figure for quick runs (refs #5761)"
```

---

### Task 5: Verify classification — quick holds for listed suites, small impact subsets and small retries

**Role:** judgment
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/verify/slot.js` (header lines 1-4, `chooseLane` lines 41-49, `holdSlot` lines 56-133, exports)
- Modify: `plugin/bin/verify.js` (`holdFor` lines 937-943, retry hold line 981, checks hold lines 1105-1121 only — #6607 is editing the CI-source paths of this file)
- Modify: `plugin/bin/lib/verify/declaration.js` (comment lines 201-202 only: a listed suite runs in the quick lane)
- Test: `tests/bin-lib/verify/slot.test.js`
- Test: `tests/bin-lib/verify/impact-cli.test.js` (re-points: line 183 `AC4.1` test — a 1-file impact subset now reports `{ lane: 'quick', … }`; line 201 `AC2.1` test — now `quick`)
- Test: `tests/bin-lib/verify/ci-cli.test.js` (re-points: line 295 retry test — `retrySlot` `{ lane: 'quick', … }`, `readdirSync(path.join(dir, 'quick'))` `[]`, `readdirSync(dir).sort()` `['quick', 'waits']`; line 329 `AC1.1` — `quick` and `['quick', 'waits']`; line 425 — `path.join(dir, 'quick')`)
- Test: `tests/bin-lib/verify/cli-slot.test.js` (re-point line 47: `readdirSync(dir)` `['waits']`)
- Test: `tests/bin-lib/verify/cli-slot-queue.test.js` (re-point line 218: `readdirSync(dir)` `['waits']`, and the nested child wrote no line: every `waits/*.jsonl` line has `tool === 'verify.js'`)

**Interfaces:**
- Consumes: Task 1's `slotLane(base, lane)`, `QUICK_MAX_FILES`; Task 2's `waitLog`.
- Produces: `chooseLane({ localCheckCount, fullSuiteRuns, quick = false })` → `null` | `'quick'` (when `quick` and no full suite) | `'full'` | `'subset'`; `holdSlot({ …existing, files = null })` takes `lane` in `'full' | 'subset' | 'quick'`, acquires in `slotLane(base, lane).dir`, labels `verify.js [${lane} lane]`, passes `waitLog: { dir: path.join(base, 'waits'), lane, files, pattern: false, tool: 'verify.js', warn: log }` to `acquireSlot` and the same `waitLog` to `releaseSlot` in `release`; returns the same shape as today. In `verify.js`: `holdFor(lane, files = null)`; checks hold: `quick = localCmds.length > 0 && localCmds.every((c) => isListed(c) || (isImpact(c) && impactSubset.files.length <= QUICK_MAX_FILES))` where `isListed(c) = subsetLaneNames.has(c.name) && !cmdNames.has(c.name)` and `isImpact(c) = impactSubset && c.command === impactSubset.command`; `files` = `impactSubset.files.length` when the only local check is the impact subset, else `null`; retry hold: `holdFor(plan.files.length <= QUICK_MAX_FILES ? 'quick' : 'subset', plan.files.length)`. `--baseline`'s `holdFor('full')` and the slot count (`slots` from `resolveSuiteSlots`) are unchanged.

- [ ] **Step 1: Re-point the characterization tests (listed under Files), then write the failing tests**

`tests/bin-lib/verify/slot.test.js` (in-process, explicit `env` objects via the existing `hold` helper):
```js
test('#5761 chooseLane: quick when every local check is quick and no full suite runs', () => {
  assert.strictEqual(chooseLane({ localCheckCount: 1, fullSuiteRuns: false, quick: true }), 'quick');
  assert.strictEqual(chooseLane({ localCheckCount: 2, fullSuiteRuns: true, quick: true }), 'full');
  assert.strictEqual(chooseLane({ localCheckCount: 0, fullSuiteRuns: false, quick: true }), null);
});
test('#5761 holdSlot: a quick hold locks under quick/ and logs queued/acquired/released with tool verify.js', ...);
  // hold(dir, { lane: 'quick', files: 4 }); path.join(dir, 'quick', 'slot-0.lock') exists; release; waits lines: queued { lane: 'quick', files: 4, pattern: false, tool: 'verify.js', limit: 1 }
test('#5761 AC12.1: a quick-lane wait prints "verify.js [quick lane]: waiting for a test-suite slot"', ...);
  // quick/slot-0.lock held by fake pid 424242 (isAlive: (p) => p === 424242); sleep unlinks it; the one logged line startsWith('verify.js [quick lane]: waiting for a test-suite slot')
```

`tests/bin-lib/verify/impact-cli.test.js` (`impactRepo` + `writeMap` with a map naming the needed test files; child env `slotEnv(slotDir)`; `report().slot.lane`):
```js
test('#5761 AC10.1: a run whose only local check is a listed suite\'s declared command reports quick', ...);  // change only docs/n.md; queued line files === null
test('#5761 AC10.2: an impact subset of 4 files reports quick', ...);  // queued line files === 4, tool 'verify.js'
test('#5761 AC10.3: a listed suite plus a 4-file impact subset reports quick', ...);  // queued line files === null
test('#5761 AC11.1: an impact subset of 5 files reports subset', ...);
test('#5761 AC11.4: a listed suite beside a 5-file impact subset reports subset', ...);
```
`tests/bin-lib/verify/ci-cli.test.js` (`repoWith`, `fakeGhEnv`, `withSlots`):
```js
test('#5761 AC10.4: a CI-answered suite\'s retry of 4 files reports retrySlot.lane quick', ...);  // 4 flaky failing files in the CI log
test('#5761 AC11.5: a retry of 5 files reports retrySlot.lane subset', ...);
test('#5761 AC11.3: a listed suite beside a types check reports subset', ...);  // LISTED_ARGS(r, ['--cmd', `types=${nodeCmd('0')}`])
```
`tests/bin-lib/verify/cli-slot.test.js` (`slotEnv(dir)`):
```js
test('#5761 AC11.2: a types-only run reports subset', ...);  // ['--cmd', `types=${nodeCmd('0')}`]
test('#5761 AC11.6: a full-suite command still reports full with quick/ and waits/ present in the slot base', ...);
  // pre-create dir/quick (live slot-0.lock naming process.pid) and dir/waits; ['--cmd', 'tests=node -e 0'] → withoutWait(slot) deepEqual { lane: 'full', index: 0, slots: 1, source: 'default' }
  // the --cmd-under-a-listed-name half of AC11.6 is the existing ci-cli 'AC4.1: --cmd under a listed name takes the full lane (#5368)' test, run unchanged in Step 4
```

- [ ] **Step 2: Run the tests to see them fail**

Run: `node tools/run-tests.js --test-name-pattern "#5761" tests/bin-lib/verify/slot.test.js tests/bin-lib/verify/impact-cli.test.js tests/bin-lib/verify/ci-cli.test.js tests/bin-lib/verify/cli-slot.test.js`
Expected: FAIL after Step 1 (`chooseLane` never returns `quick`; a listed-suite run reports `subset`)

- [ ] **Step 3: Implement per the Interfaces block**

Update `chooseLane`'s and `holdSlot`'s comments and the file header for three lanes. Import `QUICK_MAX_FILES` in `verify.js` from `./lib/suite-slot`.

- [ ] **Step 4: Run the tests to see them pass**

Run: `node tools/run-tests.js tests/bin-lib/verify/slot.test.js tests/bin-lib/verify/impact-cli.test.js tests/bin-lib/verify/ci-cli.test.js tests/bin-lib/verify/cli-slot.test.js tests/bin-lib/verify/cli-slot-queue.test.js tests/bin-lib/verify/cli-slot-signals.test.js tests/bin-lib/verify/declaration.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add plugin/bin/lib/verify/slot.js plugin/bin/verify.js plugin/bin/lib/verify/declaration.js tests/bin-lib/verify
git commit -m "Take the quick lane in verify.js for listed suites, small impact subsets and small retries (refs #5761)"
```

---

### Task 6: Contract texts — suite-slots.md, plugin-structure.md, the test helper and its skill

**Role:** integration

**Files:**
- Modify: `plugin/skills/test/suite-slots.md` (line 1 description, `## Lanes` table and bullets lines 7-18, `## How many slots` lines 22 and 36, `## The lock` line 40, report paragraph line 63). Byte headroom: 9,276 B today against `RAIL_BYTES` 52,500 (`wc -c`), so 43,224 B of headroom; this task adds roughly 1.5 KB.
- Modify: `docs/plugin-structure.md` (line 108 verify/slot.js entry, line 172 suite-slot.js entry, line 176 run-tests.js entry, line 366 verify.js line; new `slot-waits.js (#5761 — …)` entry in the `tools/` list after `wait-polls.js`)
- Modify: `tests/helpers/suite-slot-env.js` (strip `CT_TEST_QUICK_SLOTS`; comment)
- Modify: `.claude/skills/suite-slot-test-env/SKILL.md` (the `slotEnv` bullet names `CT_TEST_QUICK_SLOTS`; a sentence that a runner child takes the quick lane for at most 4 files and the subset lane otherwise, and that slot-dir listings now include `waits/`)
- Test: `tests/bin-lib/suite-slot/suite-slot.test.js`
- Pinning tests that read the changed text (Moved-prose / Prose-held pin checks; grep of `tests/` and `plugin/` for "applied to both", "A run queues in it when", "impact-subset or tool-scoped", "suite-slots.md", "own slot lane", "full or subset", "subset slot lane"): `tests/verify-local-runs-docs-conformance.test.js` (`LANE_FACTS`: the `localRuns` bullet in `## Lanes` — keep that bullet byte-identical; `VERIFY_LINE_FACTS` on the verify.js line — keep those clauses), `tests/bin-lib/verify/snippet-conformance.test.js` (`slotsFacts` over the concurrency paragraphs — keep them unchanged). No `plugin/` file restates the lanes table (grep hit only `suite-slots.md` itself).

**Interfaces:**
- Consumes: the names fixed in Tasks 1-5.
- Produces: the texts AC19 pins.

- [ ] **Step 1: Write the failing tests** (append to `tests/bin-lib/suite-slot/suite-slot.test.js`; prose read with `readText`; each list of facts asserted with `tests/helpers/conformance-asserts.js`'s `missingFactsOf` and proven with `assertEachPatternGoesRed`; the literals copied from the edit text written in Step 3)

```js
test('#5761 AC19.1: suite-slots.md has a quick lanes row, a three-lane slot count, and lane as an open set', () => {
  const lanes = sectionOf(readText(SUITE_SLOTS), '## Lanes');
  // facts over lanes: /^\| quick \|/m ; /`subsetLaneSuites`[^\n]*quick lane[^\n]*no file limit/ ; /at most 4 test files/
  // facts over sectionOf(…, '## How many slots'): /applied to all three lanes/ ; /`CT_TEST_QUICK_SLOTS`/
  // facts over the whole file: /`lane` is an open set: a reader must accept a lane name it does not know/
});
test('#5761 AC19.2: plugin-structure.md has a slot-waits.js entry in tools/', ...);  // readText(docs/plugin-structure.md) matches /slot-waits\.js \(#5761 — /
test('#5761 AC19.3: slotEnv removes CT_TEST_QUICK_SLOTS', () => {
  assert.ok(!('CT_TEST_QUICK_SLOTS' in slotEnv('/d', {}, { CT_TEST_QUICK_SLOTS: '3' })));
});
```

- [ ] **Step 2: Run the tests to see them fail**

Run: `node tools/run-tests.js --test-name-pattern "#5761 AC19" tests/bin-lib/suite-slot/suite-slot.test.js`
Expected: FAIL after Step 1 (no `| quick |` row; `slotEnv` keeps `CT_TEST_QUICK_SLOTS`)

- [ ] **Step 3: Edit the texts**

`suite-slots.md` must state: the three lanes and when each is taken (quick: every local check is a `subsetLaneSuites` suite running its declared command or the impact-subset command with at most 4 test files; full and subset as before, an impact subset of 5 or more files in subset); a listed suite now takes the quick lane and is trusted to be small on the project's declaration, with no file limit; a CI-answered suite's retry takes a quick-lane slot when it names at most 4 files, else a subset-lane slot; the slot count is "applied to all three lanes" (verify uses the project's count in the quick lane too); `verify.js` ignores `CT_TEST_SUITE_SLOTS`, `CT_TEST_SUBSET_SLOTS` and `CT_TEST_QUICK_SLOTS`; the lock section names `quick/` and the `waits/<YYYY-MM-DD>.jsonl` wait log (14 days); the report paragraph says `lane` is `full`, `subset` or `quick` and "`lane` is an open set: a reader must accept a lane name it does not know". `plugin-structure.md`'s four entries say the same in their own terms (`runLane`, `QUICK_MAX_FILES`, `CT_TEST_QUICK_SLOTS` default 2, the wait log and retention), and the new `slot-waits.js` entry gives flags, JSON output, exit codes and tests file.

- [ ] **Step 4: Run the tests to see them pass**

Run: `node tools/run-tests.js tests/bin-lib/suite-slot/suite-slot.test.js tests/verify-local-runs-docs-conformance.test.js tests/bin-lib/verify/snippet-conformance.test.js tests/direct-test-run-guard.test.js tests/raw-markdown-read-conformance.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add plugin/skills/test/suite-slots.md docs/plugin-structure.md tests/helpers/suite-slot-env.js .claude/skills/suite-slot-test-env/SKILL.md tests/bin-lib/suite-slot/suite-slot.test.js
git commit -m "Document the quick lane and the wait log in suite-slots.md and plugin-structure.md (refs #5761)"
```

---

### Task 7: Journeys, getting-started and the behavior-change prose sweep

**Role:** integration

**Files:**
- Modify: `docs/journeys/run-several-test-files-through-the-runner-5547.md` (line 51: a run of at most 4 operands takes the quick lane, more takes the subset lane)
- Modify: `docs/journeys/run-the-suite-alongside-sibling-sessions-3969.md` (three lanes, `CT_TEST_QUICK_SLOTS`)
- Modify: `docs/journeys/queue-verify-runs-behind-a-machine-wide-slot-5119.md` (three lanes; section 6 lines 93-111: a listed suite's run reports `slot.lane` `quick`)
- Modify: `docs/journeys/verify-only-the-tests-a-change-can-affect-4024.md` (a small impact subset takes the quick lane; line 81)
- Modify: `docs/journeys/run-a-plain-npm-test-on-the-impact-subset-5319.md` (line 26: an impact subset of at most 4 files takes the quick lane, a larger one the subset lane)
- Modify: `docs/journeys/keep-loopback-suites-out-of-the-engines-test-step-6453.md` (line 73: "the runner's subset lane" → its subset and quick lanes)
- Modify: `docs/getting-started.md` (line 11: listed suites take the quick lane)
- Test: `tests/direct-test-run-guard.test.js` (its AC12.1 test reads every journey's documented test commands; add none the guard denies)

Sweep (grep run: `git grep -n -i -e "two lanes" -e "both lanes" -e "applied to both" -e "subset lane" -e "subset-lane" -e "slot lane" -e "CT_TEST_SUBSET_SLOTS" -e "subsetLaneSuites" -- . ':!docs/superpowers/plans' ':!.claude-tweaks/pipelines' ':!docs/plans/*-ledger.md' ':!CHANGELOG.md'`), each hit classified:
- Modify (this task or an earlier one): every file listed above and in Tasks 1-6.
- No-change: `docs/incident-log.md:959` ("applied to both ways the bound can be unusable" — unrelated); `plugin/bin/lib/console/backfill-apply.js:79` (unrelated "applied to both"); `tests/bin-lib/express/queue.test.js:156` (express-lane "both lanes", unrelated); `.claude-tweaks/verify-scope.json:15` (the key stays, Non-Goals); `plugin/bin/lib/verify/declaration.js` error strings (the `subsetLaneSuites` key name stays); `docs/superpowers/specs/**` (dated design records, history); `.claude/skills/windows-checkout-test-parity/SKILL.md:110` (the win32 fallback still takes the full-suite lane — still true); `tests/bin-lib/verify/cli-slot-queue.test.js:62,196` (tool-scoped and types/lint runs still take subset — still true).

No-change `tools/direct-test-run-guard.js`: its `SAFEGUARDS_TEXT` says a direct run skips "the machine-wide suite slot", which stays true — a quick-lane run still takes a slot (the original request's Deliverable 2 is superseded by the absorbed design).
No-change `tools/test-durations.json`: read-only evidence in the spec's Current State; nothing reads or writes it here.
No-change `.claude-tweaks/verify-scope.json`: the `subsetLaneSuites` key and its `journeys` entry stay as they are (Non-Goals).
Waived quick/slot-0.lock: a runtime lock path under the slot base, not a repository file; Tasks 1, 3 and 5 assert on it under each test's private slot dir.

- [ ] **Step 1: Write the failing check** — a scratch absence grep that must go to zero hits for the old two-lane description in the edited docs:

Control run first (per the Absence-grep control check; the pattern matches today's text): `git grep -n -F -e "the subset slot lane" -e "take the subset lane when they run their own command" -e "The subset takes the subset slot lane" -- docs` prints three hits today (5547 line 51, getting-started line 11, 5319 line 26).

- [ ] **Step 2: Run it to see it fail**

Run: `! git grep -n -F -e "the subset slot lane" -e "take the subset lane when they run their own command" -e "The subset takes the subset slot lane" -- docs ':!docs/superpowers/plans' ':!docs/plans/*-ledger.md'` (exclusions added per #4579: the plan quotes the pattern)
Expected: FAIL — exit 1, the three old-wording matches printed

- [ ] **Step 3: Edit the seven docs as listed under Files**

- [ ] **Step 4: Verify**

Run: `! git grep -n -F -e "the subset slot lane" -e "take the subset lane when they run their own command" -e "The subset takes the subset slot lane" -- docs ':!docs/superpowers/plans' ':!docs/plans/*-ledger.md'` → no output, exit 0.
Run: `node tools/run-tests.js tests/direct-test-run-guard.test.js tests/pipelines-push-first-local-runs-conformance.test.js`
Expected: PASS
Run: `npm test` (the impact-selected set for the whole branch, per `bin-source-scan-conformance`; never `--full` here — CI runs the whole suite on the PR)
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add docs/journeys docs/getting-started.md
git commit -m "Describe three slot lanes in the journeys and getting-started (refs #5761)"
```

---

## Spec coverage map

| Deliverable | Task |
|---|---|
| Quick lane in the library | 1 |
| Runner classification | 3 |
| Verify classification | 5 |
| Wait log | 2 (writer), 3 and 5 (callers pass `waitLog`) |
| Summary tool | 4 |
| Texts | 2 (library header), 3 (runner header), 5 (verify/slot header), 6, 7 |
| Tests | every task |

Gotcha "The measurement after release" (read `node tools/slot-waits.js` one week after the release and report on the record) is a post-release action outside this build; it is carried to the wrap-up as a follow-up, not a task.
