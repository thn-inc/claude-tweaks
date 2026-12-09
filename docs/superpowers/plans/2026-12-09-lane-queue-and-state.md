# Lane Queue and State Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the heavy-run lane's queue (`plugin/bin/lib/lane/queue.js`) and state (`plugin/bin/lib/lane/state.js`), a read-only `listSlotHolders` in `suite-slot.js`, and the `ct-lane state` subcommand.

**Architecture:** Pure functions over a snapshot (live entries, slot holders, a process listing, log lines, a clock) plus two thin loops (`waitForRoom`, `readState`) that read the snapshot through injected deps, the way `suite-slot.js` takes `isAlive`/`now`/`sleep`. `state.js` requires `queue.js` at load; `queue.js` requires `./state` lazily inside `waitForRoom` and `findHoldingEntry` only (a top-level require both ways would hand one side an empty exports object).

**Tech Stack:** Node 18+ CommonJS, `node --test`, no dependencies.

**Spec:** `.claude-tweaks/pipelines/2026-12-09T062901-spec-6856/work/6856-spec.md` (record #6856)

Scope keywords: listSlotHolders, waitForRoom, findHoldingEntry, appendClaimHeld

## Global Constraints

- Lane files and mode's field names are used exactly: an entry is `{ v, id, kind: "call"|"self", state: "waiting"|"running", pid, shellPid, callId, sessionId, asker, agentId, repositoryKey, repository, worktree, commands, weight, waitBoundMs, askedAt, startedAt, mode }`; `pid` is the owner. No new entry, lock-file or log field is added (no `owner`, `waitedMs`, `startedWithoutRoom` or start-time field on the entry; no field in the slot lock JSON).
- Prerequisite APIs (read, do not change): `entries.js` `readEntries(dir, { isPidAlive }) -> [{ path, entry, alive }]`, `writeEntry(dir, entry) -> file`, `updateEntry(file, patch)`, `takeForRemoval(file) -> entry|null`; `paths.js` `laneHome(env, homedir)`, `laneTmp(env, tmpdir)`, `entriesDir(tmp)`, `ensureEntriesDir(tmp)`, `logDir(home)`, `machine({ hostname, cores }).name`, `repositoryOf(cwd) -> { key, repository, worktree, worktreeRoot } | null`; `log.js` `appendLine(home, line, { now }) -> { written, reason? }`, `readLines(home, { from, to })` (days as `YYYY-MM-DD`, throws a TypeError on a bad day); `lock.js` `withLaneLock(home, fn, { waitMs, env })` (fail-closed, throws `LOCK_TIMEOUT`); `mode.js` `effectiveMode({ home, env, platform }) -> { mode, offBecause }`; `wait-bound.js` `waitBoundMs(null) === 20000`; `verify/slot.js` `workerCap(cores, slots)`.
- Constants: `PASS_LIMIT_MS = 60000`, `POLL_MS = 1000`, `HANDOVER_GRACE_MS = 30000`, `HEAVY_REPOSITORY_CORE_MS = 300000`, `HEAVY_WINDOW_MS = 7 * 86400000`, `DEMAND_WINDOW_MS = 60000`.
- `waitForRoom` never writes to stdout or stderr on any path; `readState` and `waitForRoom` never throw.
- Every `execFileSync`/`spawn` passes `windowsHide: true` (`tests/windows-hide-spawn-conformance.test.js`). No bare `fs.existsSync`/`fs.realpathSync` under `plugin/bin/` (`tests/path-guard-conformance.test.js`; use `plugin/bin/lib/path-guard`'s `lstatType` if a type probe is needed).
- Log writes go only through `appendLine` (one `appendFileSync` per line).
- Governing skill `suite-slot-test-env`, quoted: "points `CT_TEST_SUITE_SLOT_DIR` at the test's own temp `dir`, never the shared `<tmpdir>/ct-test-suite-slots`;" and "A test that waits on a slot-holding child bounds it with the spawn's own `timeout` and `killSignal: 'SIGKILL'` ..., so a stuck child becomes a failed assertion, never a stuck suite. Never assert a wall-clock budget to catch a hang". Every test here also sets `CT_LANE_HOME`/`CT_LANE_TMP` to a `scratchDir` (`tests/helpers/tmp-dir.js`).
- Governing skill `lock-race-test-seam`, quoted: "A two-process \"concurrent append\" test stays green with the lock deleted." and "Keep the two-child test too when the spec's AC names it: it proves the CLI path end to end, not the lock." and "Delete the `withLock` wrapper (or the lock acquisition) and run the seam test: the interleaved append must succeed, the assertion on `LOCK_TIMEOUT` must fail."
- Governing skill `gh-api-module-pattern/cli-wrapper-contract.md`, quoted: "Logic lives in an exported `run(argv, deps)`; every side effect ... goes through `deps` so tests inject fakes." and "`require.main === module` guard sets `process.exitCode = run(...)` (never `process.exit`, which can truncate piped stdout)." and "**A value-taking flag given as the last argv element reads `undefined`, and a `!== null` presence check treats that as supplied.**" and "Exit codes are a documented contract ... spell it out in the file's header comment and `USAGE`". `lane.js` already meets the entry contract; `state` keeps it.
- Governing skills `git-ground-truth-test-env`, `lib-module-split`: their lane mentions concern other modules (`driver/lane-bounds.js`); none of their rules apply here.

## Review Focus

1. A waiting entry whose owner died while another live waiter is behind it — the live waiter must not wait for the dead one's 60 s pass limit (AC18; Task 4 test).
2. The lane temp folder replaced by a file, or unreadable — every reader fails open: `readState` returns `{ unavailable }`, `waitForRoom` returns at once, the CLI exits 1 with no JSON (AC14, AC17; Tasks 3-5).
3. A slot lock whose `startedAt` is not a date (`'unknown'` or garbage) — `demandLastMinute` counts that holder over the whole window instead of throwing or yielding NaN (Task 3 test "an outside holder with an unreadable startedAt counts over the whole window").
4. An own entry removed from under `waitForRoom` (a sibling's `takeForRemoval`) — admission's `updateEntry` fails and `waitForRoom` returns `unavailable` rather than throwing (Task 4 test "a vanished own entry returns unavailable").
5. `ps` failing or absent — the listing is null, holders count at their worker bound (the high side), never a throw (Task 2 test "a null process listing counts every holder").

---

### Task 1: `listSlotHolders` in suite-slot.js

**Role:** integration

**Files:**
- Modify: `plugin/bin/lib/suite-slot.js` (add the function beside `readHolder`; add it to `module.exports`)
- Test: `tests/bin-lib/suite-slot/suite-slot.test.js`

**Interfaces:**
- Produces: `listSlotHolders(baseDir, { isAlive = isPidAlive } = {}) -> Array<{ lane: 'full'|'subset'|'quick', index: number, pid: number, cwd: string, startedAt: string }>`, ordered by lane (`LANE_NAMES` order) then index.

- [ ] **Step 1: Write the failing tests** in `tests/bin-lib/suite-slot/suite-slot.test.js` (temp base from `fs.mkdtempSync`, fake pids 424242 alive / 424243 dead):
  - `AC7.1: listSlotHolders lists live holders in the full, subset and quick directories` — write `slot-0.lock` (pid 424242) in the base, `subset/slot-1.lock` (424242), `quick/slot-0.lock` (424242), `slot-1.lock` (dead 424243), `slot-2.lock` holding `not json`, plus `ticket-0.json`, `slot-0.reclaim`, `waits/`; `isAlive: (p) => p === 424242`; assert `deepStrictEqual` to exactly the three live holders with their `lane`, `index`, `pid`, `cwd`, `startedAt`.
  - `AC7.1 AC7.2: listSlotHolders never creates, removes or rewrites a file` — snapshot every file's path, bytes and mtimeMs recursively before and after; assert equal (the dead and unparseable locks are still there).
  - `AC7.1: listSlotHolders on a missing base returns []` — a path that does not exist; also assert it still does not exist afterwards.

- [ ] **Step 2: Run to verify it fails**

Run: `node --test tests/bin-lib/suite-slot/suite-slot.test.js`
Expected: FAIL (`listSlotHolders is not a function`)

- [ ] **Step 3: Implement `listSlotHolders`** — for each lane in `LANE_NAMES`, the lane directory is `slotLane(baseDir, lane)`'s directory computed WITHOUT creating it (read `slotLane`: if it creates the directory, compute the path from `LANES[lane].sub` instead); `fs.readdirSync` (any error → skip that lane), keep names matching `/^slot-(\d+)\.lock$/`, read with `fs.readFileSync` only, keep a parsed object whose `pid` is a positive integer and `isAlive(pid)`. Never call `readHolder` (it stats for reclaim) or any unlink/rename/open-for-write.

- [ ] **Step 4: Run to verify it passes** — same command; Expected: PASS.

- [ ] **Step 5: Commit** — `git add plugin/bin/lib/suite-slot.js tests/bin-lib/suite-slot/suite-slot.test.js` then `git commit -m "Add listSlotHolders to suite-slot.js — read-only list of live slot holders (#6856)"`

### Task 2: queue.js — capacity, room, weight in use, order rule, holding entry

**Role:** integration
**Review risk:** high

**Files:**
- Create: `plugin/bin/lib/lane/queue.js`
- Test: `tests/bin-lib/lane/queue.test.js`

**Interfaces:**
- Consumes: Task 1's `listSlotHolders`; `workerCap` from `plugin/bin/lib/verify/slot.js`.
- Produces (all exported):
  - `laneCapacity({ osImpl = os } = {}) -> number`
  - `hasRoom({ inUse, weight, capacity }) -> boolean`
  - `outsideWeight(capacity) -> number` = `workerCap(capacity, 1)`
  - `weightInUse({ entries, holders, processes, capacity }) -> { inUse, outsideHolders: Array<{ lane, index, pid, cwd, startedAt, weight }> }` — `entries` are entry objects (live), `holders` from `listSlotHolders`, `processes` is `Array<{ pid, ppid }> | null`
  - `needsProcesses({ entries, holders }) -> boolean` — true when there is at least one holder and at least one running entry with a non-null `shellPid` or of `kind: 'self'`
  - `orderWaiting(entries) -> entries` (waiting ones, by `Date.parse(askedAt)` then `id`)
  - `mayAdmit({ entry, waiting, inUse, capacity, now }) -> boolean`
  - `listProcesses({ env = process.env, exec = execFileSync } = {}) -> Array<{ pid, ppid }> | null` — `exec('ps', ['-axo', 'pid=,ppid='], { encoding: 'utf8', windowsHide: true, maxBuffer: 16 * 1024 * 1024, env: { ...env, LC_ALL: 'C' } })`; null on any throw
  - `ancestorsOf(pid, processes) -> number[]` — `pid` itself first, then each `ppid` upward, stopping at pid 1, a pid absent from the listing, or a repeat
  - `laneDeps(deps = {}) -> deps` — fills defaults: `now: Date.now, sleep: (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms), isAlive: isPidAlive, listProcesses, osImpl: os, env: process.env, tmpdir: os.tmpdir(), homedir: os.homedir(), hostname: os.hostname(), platform: process.platform, fs` (each default computed only when the key is absent)
  - constants `PASS_LIMIT_MS`, `POLL_MS`

Rules the tests pin: an outside holder is one whose `ancestorsOf(holder.pid)` meets no running entry's non-null `shellPid` and no running `kind: 'self'` entry's `pid`; with `processes === null` the ancestry is `[holder.pid]` only. `inUse` = sum of running entries' `weight` + `outsideWeight(capacity)` per outside holder. `mayAdmit` is true when `hasRoom({ inUse, weight: entry.weight, capacity })` and no waiting entry ordered before `entry` has room too or has waited (`now - Date.parse(askedAt)`) `>= PASS_LIMIT_MS`.

- [ ] **Step 1: Write the failing tests** in `tests/bin-lib/lane/queue.test.js` (an `mk(over)` entry builder like `tests/bin-lib/lane/entries.test.js`'s):
  - `AC1.1 AC1.2: laneCapacity reads availableParallelism, else cpus().length` — `{ availableParallelism: () => 12 }` → 12; `{ cpus: () => new Array(18).fill({}) }` (no `availableParallelism`) → 18; `{ availableParallelism: 5, cpus: () => [1,2] }` → 2.
  - `AC2.1 AC2.2: hasRoom` — `(8,4,12)` true, `(9,4,12)` false, `(0,14,12)` true, `(1,14,12)` false.
  - `AC3.1: a lighter later call passes a heavier earlier one until it has waited 60 s` — capacity 12, inUse 8, earlier weight 6 asked at T, later weight 2 asked at T+1 s; `mayAdmit` for later at `now = T + 59000` true, at `T + 60000` false.
  - `AC3.2: of two waiting calls that both fit, the earlier is admitted first` — inUse 0, weights 2 and 2: earlier true, later false; equal `askedAt` → ordered by `id`.
  - `AC6.1 AC6.3 AC6.4: a live slot holder outside the lane adds floor(capacity/2); a stale lock adds 0; subset and quick holders count the same` — temp slot base passed to `listSlotHolders` (no env read: pass the base explicitly) with live `slot-0.lock`, live `subset/slot-0.lock`, live `quick/slot-0.lock` and a dead `slot-1.lock`; no running entries; `weightInUse(...).inUse === 18` on capacity 12; `outsideHolders` length 3 each with `weight: 6`.
  - `AC6.2: a holder under a running entry's recorded shell adds 0` — holder pid 500, fake listing `[{pid:500,ppid:400},{pid:400,ppid:300},{pid:300,ppid:1}]`, running `kind: 'call'` entry `shellPid: 300`, `weight: 4` → `inUse === 4`, `outsideHolders` empty; same with `shellPid: 999` → `inUse === 10`.
  - `AC19.1: a slot holder that is, or descends from, a running self entry's owner adds 0` — running `kind: 'self'` entry `pid: 500` with holder pid 500 → 0 extra; holder 501 with `{pid:501,ppid:500}` → 0 extra; a waiting self entry does not cover.
  - `AC20.1: the outside holder's weight is workerCap(capacity, 1)` — for capacities 1, 2, 12, 18, one outside holder: `weightInUse(...).inUse === workerCap(c, 1)` (import `workerCap` from `plugin/bin/lib/verify/slot.js`).
  - `AC8.1 AC8.2: findHoldingEntry` is tested in Task 4 (it reaps through `state.js`); here test `ancestorsOf`: chain stops at pid 1, at an unknown pid, and on a cycle `[{pid:7,ppid:8},{pid:8,ppid:7}]` → `[7, 8]`.
  - `a null process listing counts every holder` (Review Focus 5) — running entry `shellPid: 300`, holder 500, `processes: null` → holder counted.
  - `needsProcesses`: false with no holders; false with holders and only waiting entries; true with a running self entry.
  - `listProcesses parses ps output and returns null when ps throws` — fake `exec` returning `'  1     0\n 42     1\n'` → `[{pid:1,ppid:0},{pid:42,ppid:1}]`, and asserting the call's options include `windowsHide: true` and `env.LC_ALL === 'C'`; a throwing `exec` → null.

- [ ] **Step 2: Run to verify it fails**

Run: `node --test tests/bin-lib/lane/queue.test.js`
Expected: FAIL (`Cannot find module '../../../plugin/bin/lib/lane/queue'`)

- [ ] **Step 3: Implement the Produces list in `plugin/bin/lib/lane/queue.js`** with a header comment naming the order rule, the outside-holder rule and the fail-open posture. `laneCapacity`: `typeof osImpl.availableParallelism === 'function' ? osImpl.availableParallelism() : osImpl.cpus().length`.

- [ ] **Step 4: Run to verify it passes** — same command; Expected: PASS.

- [ ] **Step 5: Commit** — `git add plugin/bin/lib/lane/queue.js tests/bin-lib/lane/queue.test.js`; `git commit -m "Add lane queue rules — capacity, room, outside slot holders, order rule (#6856)"`

### Task 3: state.js — reaping, demand, repository heavy, hold, claim-held

**Role:** judgment
**Review risk:** high

**Files:**
- Create: `plugin/bin/lib/lane/state.js`
- Test: `tests/bin-lib/lane/state.test.js`
- Waived plugin/bin/lib/test-cost/log.js: read only — the one-appendFileSync-per-line pattern it shows is already `appendLine`'s, which Step 3 calls; no change

**Interfaces:**
- Consumes: Task 2's `laneCapacity`, `weightInUse`, `needsProcesses`, `laneDeps`; Task 1's `listSlotHolders` with `defaultSlotBase(env, tmpdir)`.
- Produces (exported):
  - `probeLane({ home, tmp, fs }) -> void` — `fs.readdirSync` of `entriesDir(tmp)` and of `logDir(home)`; ENOENT is fine, any other error is rethrown
  - `reapGone({ now, deps }) -> { removed: number }` (`now` in ms)
  - `closingLine(entry, { now, machine }) -> object` — the watcher-gone `run` line
  - `demandLastMinute({ entries, lines, outsideHolders, now }) -> number`
  - `repositoryHeavy({ lines, repositoryKey, repository, now }) -> boolean`
  - `readState({ repositoryKey, repository, now, deps }) -> { v: 1, machine, at, mode, capacity, running, waiting, waitingWeight, demand, demandLastMinute, congested, repositoryHeavy, hold, entries, outsideHolders } | { unavailable: string }` — `unavailable` is `${err.code || 'ERROR'}: ${err.message}`
  - `appendClaimHeld({ repository, repositoryKey, waitedMs, cleared, deps }) -> { written, reason? }`
  - `liveRows(rows, now) -> rows` — the `readEntries` rows that count as live: every `alive` row, plus a row in its handover grace (running, `kind: 'call'`, `shellPid == null`, `now - Date.parse(startedAt) < HANDOVER_GRACE_MS`), which `reapGone` keeps and whose weight still counts (spec: "The weight in use is the sum of the weights of running entries")
  - constants `HANDOVER_GRACE_MS`, `HEAVY_REPOSITORY_CORE_MS`, `HEAVY_WINDOW_MS`, `DEMAND_WINDOW_MS`
- Home and tmp everywhere: `laneHome(deps.env, deps.homedir)`, `laneTmp(deps.env, deps.tmpdir)`.

Rules (from the spec's Technical Approach, pinned by the tests below):
- `reapGone`: for every `readEntries` row with `alive: false`: a running `kind: 'call'` entry with `shellPid == null` and `now - Date.parse(startedAt) < HANDOVER_GRACE_MS` is left alone; otherwise `takeForRemoval(path)`; only when that returns an entry that is running, `kind: 'call'` and has a non-null `shellPid` does it `appendLine(home, closingLine(...), { now: () => now })`. `closingLine` = `{ event: 'run', askedAt, machine, mode, repository, repositoryKey, worktree, asker, commands, weight, waitedMs: Date.parse(startedAt) - Date.parse(askedAt), wallMs: now - Date.parse(startedAt), cpuMs: null, perCommand: [], withRoom: false, startsDocker: false, ended: 'watcher-gone' }` (no `startedWithoutRoom`).
- `demandLastMinute`: window `[now - 60000, now]`; integrate weight × overlap of (a) each live entry from `Date.parse(askedAt)` to `now`, (b) each `event === 'run'` line without `measuring` from `askedAt` to `askedAt + waitedMs + wallMs` (a non-finite `waitedMs`/`wallMs` counts as 0), (c) each outside holder at its `weight` from `Date.parse(startedAt)` (non-finite → the window start); divide by 60000. Every other event adds nothing.
- `repositoryHeavy`: neither key nor name → false. Keep `event === 'run'` lines without `measuring`, `askedAt` in `[now - HEAVY_WINDOW_MS, now]`, matching `repositoryKey` when given else `repository`, `worktree` a non-empty string; sum `weight * wallMs` per `worktree`; median (mean of the two middle values for an even count); none → false; true when the median `>= HEAVY_REPOSITORY_CORE_MS` (300000 core-ms = 5 core-minutes).
- `readState`: all inside one try/catch → `{ unavailable }`. `now = Number.isFinite(now) ? now : d.now()` (callers may omit it; Task 4's test and Task 5's CLI do). Order: `probeLane`, `reapGone`, `readEntries` then `liveRows(rows, now)`, holders, `processes = needsProcesses(...) ? deps.listProcesses({ env }) : null`, `weightInUse`; `running = inUse`; `waiting` = count of waiting entries; `waitingWeight` their weight sum; `demand = running + waitingWeight`; the log lines are read once, `readLines(home, { from: day(now - HEAVY_WINDOW_MS), to: day(now) })`, and feed both `demandLastMinute` (a run filed under an earlier UTC day by its `askedAt` can still overlap the last minute — the spec counts every run line whose span overlaps it) and `repositoryHeavy` (which is false with neither key nor name); `congested = demandLastMinute > capacity`; `mode = effectiveMode({ home, env, platform }).mode`; `hold = mode === 'holding' && congested && repositoryHeavy`; `machine = machine({ hostname, cores: capacity }).name`; `at = new Date(now).toISOString()`. Takes no lock.
- `appendClaimHeld`: `appendLine(home, { event: 'claim-held', at, machine, repository, repositoryKey, waitedMs, cleared }, { now: deps.now })` with `at = new Date(deps.now()).toISOString()`.

- [ ] **Step 1: Write the failing tests** in `tests/bin-lib/lane/state.test.js`. Fixtures are produced by the real writers (`writeEntry` into `ensureEntriesDir(tmp)`, `appendLine` for log lines, `writeMode` under `withLaneLock` for the mode), never hand-written JSON files. deps: `{ env: { CT_LANE_HOME: home, CT_LANE_TMP: tmp, CT_TEST_SUITE_SLOT_DIR: slots }, tmpdir, homedir, isAlive, listProcesses: () => [...], osImpl: { availableParallelism: () => 12 }, hostname: 'mac.local', platform: 'darwin', now }` with `CI` absent.
  - `AC9.1: a waiting entry whose owner is dead is removed with no log line`
  - `AC9.2: a running call entry with a recorded shellPid and a dead owner is removed and gets exactly one watcher-gone run line` — assert the one line's `ended === 'watcher-gone'`, `cpuMs === null`, `waitedMs`, `wallMs`, `perCommand: []`, `withRoom: false`, `startsDocker: false` and no `startedWithoutRoom` key.
  - `AC9.3: a running entry with a null shellPid, or of kind self, is removed with no line` (the null-shell case with `startedAt` 31 s old).
  - `AC9.4: two readers reaping the same entry at once write exactly one line` — two child processes (`spawn(process.execPath, ['-e', script])` with `timeout: 20000`, `killSignal: 'SIGKILL'`, `windowsHide: true`) each calling `reapGone` with an `isAlive` that says the owner is dead; a start barrier file both poll for; assert the log has exactly one `run` line. Keep this test as the spec names it; the one-winner property it shows is `takeForRemoval`'s.
  - `AC24.1: a running call entry with a dead owner and a null shellPid is kept under 30 s and removed with no line after` — fake `now` 29999 ms after `startedAt` → kept; 30000 → removed, no line.
  - `AC10.1: demand counts running, waiting and their weight` — running entries of weight 12 (e.g. 8 + 4), waiting entries of weight 15 (e.g. 10 + 5), live owner pids: `running: 12, waiting: 2, waitingWeight: 15, demand: 27`.
  - `AC10.2 AC10.3 AC10.4: demandLastMinute is 24 and congested when 24 weight was asked for the whole minute` — live entries totalling 24 with `askedAt` 2 min ago → `demandLastMinute === 24`, `congested === true`.
  - `AC10.3 AC10.4: 24 weight ended 30 s ago and nothing live gives 12, not congested` — run lines (via `appendLine`) whose span ends at `now - 30000` → 12, `congested === false`.
  - `AC10.3: exactly capacity is not congested` — live weight 12 for the whole minute → `demandLastMinute === 12`, `congested === false`.
  - `AC21.1: measuring, claim-held, mode and outside-load lines add nothing; a watcher-gone line counts over its span` (pure `demandLastMinute` call).
  - `an outside holder with an unreadable startedAt counts over the whole window` (Review Focus 3) — `startedAt: 'unknown'`, `weight: 6` → 6.
  - `a run asked before UTC midnight whose span overlaps the last minute counts` — `appendLine` a run with `askedAt` 23:59:30Z the previous day, `waitedMs: 0`, `wallMs: 120000`, weight 12; `now` = 00:01:00Z → `readState(...).demandLastMinute === 12`.
  - `a running call entry in its handover grace counts in running and demand` — dead owner, `shellPid: null`, `startedAt` 10 s ago, weight 6 → `readState` gives `running: 6` and the entry file still exists.
  - `readState without a top-level now uses deps.now` — call `readState({ deps })`; result is not `unavailable` and `at` equals `new Date(deps.now()).toISOString()`.
  - `AC11.1 AC11.2 AC11.3: worktrees holding 4, 6 and 7 core-minutes make the repository heavy`; `AC11.1: 4, 4 and 9 do not`; `AC11.1: a run 8 days old is not counted`; `AC11.1: an empty log gives false` (pure `repositoryHeavy`; one core-minute = 60000 core-ms, e.g. weight 1 × wallMs 240000 for 4).
  - `AC21.2 AC21.3: one worktree of 5 core-minutes is heavy; 4 and 6 are heavy (median 5); a measuring line of any size adds nothing; a worktree with only measuring lines is not in the median`.
  - `AC12.1 AC12.2: hold is true only when holding, congested and heavy` — through `readState` with a holding mode, 24 live weight, heavy log: `hold === true`; then each of mode recording, demand 12, light log → `hold === false`; and `env.CI = '1'` with everything else holding → `mode === 'off'`, `hold === false`.
  - `AC16.1 AC16.2: appendClaimHeld appends one claim-held line that readState does not count` — read back with `readLines` and assert the parsed line `deepStrictEqual` `{ v: 1, event: 'claim-held', at, machine: 'mac', repository: 'r', repositoryKey: '/r/.git', waitedMs: 5000, cleared: true }` and the raw line's key order is `v,event,at,machine,repository,repositoryKey,waitedMs,cleared`; then `readState`'s `demandLastMinute === 0`.
  - `AC17.1: readState returns { unavailable } and does not throw on an fs that throws EACCES` — deps `fs` whose `readdirSync` throws `Object.assign(new Error('denied'), { code: 'EACCES' })` → `{ unavailable: 'EACCES: denied' }`; and with `CT_LANE_TMP` pointing at a regular file → an `unavailable` string starting `ENOTDIR`.

- [ ] **Step 2: Run to verify it fails**

Run: `node --test tests/bin-lib/lane/state.test.js`
Expected: FAIL (`Cannot find module '../../../plugin/bin/lib/lane/state'`)

- [ ] **Step 3: Implement the Produces list in `plugin/bin/lib/lane/state.js`** per the rules above; a `day(ms)` helper is `new Date(ms).toISOString().slice(0, 10)`.

- [ ] **Step 4: Run to verify it passes** — same command; Expected: PASS. Then mutate: delete the grace check (`HANDOVER_GRACE_MS` comparison) and confirm AC24.1 goes red; restore.

- [ ] **Step 5: Commit** — `git add plugin/bin/lib/lane/state.js tests/bin-lib/lane/state.test.js`; `git commit -m "Add lane state — reaping, demand, repository heavy, hold, claim-held (#6856)"`

### Task 4: queue.js — `waitForRoom` and `findHoldingEntry`

**Role:** judgment
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/lane/queue.js`
- Test: `tests/bin-lib/lane/queue.test.js`
- Waived plugin/bin/lib/lane/wait-bound.js: read only — Step 3 imports `waitBoundMs` for a null bound; no change

**Interfaces:**
- Consumes: Task 3's `reapGone`, `probeLane`, `liveRows` (lazy `require('./state')` inside each function); `withLaneLock`, `writeEntry`, `ensureEntriesDir`, `readEntries`, `updateEntry`; `waitBoundMs` from `./wait-bound`.
- Produces:
  - `waitForRoom({ entry, deps }) -> { startedWithoutRoom: boolean, waitedMs: number, entryId: string|null, unavailable?: string }`
  - `findHoldingEntry({ pid, deps }) -> entry | null`

Algorithm for `waitForRoom` (all inside one try/catch; any throw → `{ startedWithoutRoom: false, waitedMs: 0, entryId: null, unavailable: `${code || 'ERROR'}: ${message}` }`; when the throw comes after `writeEntry`, first `takeForRemoval(file)` in its own try/catch so no waiting entry is left behind to block later waiters; no stdout/stderr anywhere). A busy lane lock is not an unreadable lane (spec `## Planning Decisions`): a `withLaneLock` throw whose `code === 'LOCK_TIMEOUT'` skips that poll and keeps waiting; once `waited >= bound` with the lock still busy, the caller marks its own entry running with `updateEntry` outside the lock (safe: only the owner updates its own entry) and returns `{ startedWithoutRoom: true, waitedMs: waited, entryId }`. `withLaneLock` is called with `{ env: d.env }` so `CLAUDE_TWEAKS_LOCK_WAIT_MS` comes from deps.

```
d = laneDeps(deps); home, tmp from d; bound = Number.isFinite(entry.waitBoundMs) ? entry.waitBoundMs : waitBoundMs(null)
probeLane({ home, tmp, fs: d.fs }); start = d.now(); file = writeEntry(ensureEntriesDir(tmp), entry)
loop:
  decided = withLaneLock(home, () => {
    reapGone({ now: d.now(), deps: d })
    live = liveRows(readEntries(entriesDir(tmp), { isPidAlive: d.isAlive }), d.now()).map(entry)
    holders = listSlotHolders(defaultSlotBase(d.env, d.tmpdir), { isAlive: d.isAlive })
    processes = needsProcesses({ entries: live, holders }) ? d.listProcesses({ env: d.env }) : null
    capacity = laneCapacity({ osImpl: d.osImpl }); { inUse } = weightInUse({ entries: live, holders, processes, capacity })
    me = live.find(id === entry.id)   // missing -> throw (own entry vanished)
    now = d.now(); waited = now - start
    room = mayAdmit({ entry: me, waiting: orderWaiting(live), inUse, capacity, now })
    if (room || waited >= bound) { updateEntry(file, { state: 'running', startedAt: new Date(now).toISOString() }); return { startedWithoutRoom: !room, waitedMs: waited, entryId: entry.id } }
    return null
  })
  (a LOCK_TIMEOUT from withLaneLock: decided = null, or the at-bound start above when d.now() - start >= bound)
  if decided return decided
  d.sleep(Math.max(0, Math.min(POLL_MS, bound - (d.now() - start))))
```

`findHoldingEntry`: `reapGone`, then the alive running entries with a non-null `shellPid`; `ancestorsOf(pid, d.listProcesses({ env: d.env }) || [])`; return the first entry whose `shellPid` is among them, else null. No lock.

- [ ] **Step 1: Write the failing tests** in `tests/bin-lib/lane/queue.test.js` (fake clock: `let t = T0; now: () => t, sleep: (ms) => { t += ms }`; temp `CT_LANE_HOME`/`CT_LANE_TMP`/`CT_TEST_SUITE_SLOT_DIR`; `osImpl: { availableParallelism: () => 12 }`):
  - `AC4.1 AC4.2: a call that never gets room returns after its entry's waitBoundMs, marked running` — a live other running entry of weight 12 (owner `process.pid`), caller weight 4, `waitBoundMs: 20000` (the value `lookupCall` gives a heavy command with no usual run time — assert `waitBoundMs(null) === 20000` beside it) → `{ startedWithoutRoom: true, waitedMs: 20000, entryId }`; the entry file reads `state: 'running'` with `startedAt` set.
  - `AC4.2: an entry whose waitBoundMs is null waits waitBoundMs(null), 20 s` — same, `waitBoundMs: null` → `waitedMs: 20000`.
  - `AC4.3: a call that gets room after 38 s returns startedWithoutRoom false and waitedMs 38000` — the blocking entry's owner pid is alive until the fake clock passes `T0 + 38000` (an `isAlive` that reads `t`), bound 60000.
  - `AC4.4: while waiting, the caller's entry is a waiting entry with its own pid and counts in demand` — from inside the fake `sleep` (first call only), read the entries dir: one entry with `state: 'waiting'`, `pid: process.pid`; and `readState({ deps })` there shows `waiting: 1`, `waitingWeight: 4`.
  - `AC5.1 AC5.2 AC5.3: two waitForRoom callers in two processes are never both running` — two children (`spawn` with `timeout: 30000`, `killSignal: 'SIGKILL'`, `windowsHide: true`), one temp lane folder, each weight 7, capacity 12 (`osImpl` fake inside the child script), `waitBoundMs: 60000`, real clock and sleep; the admitted child keeps its entry running 2 s then removes it with `takeForRemoval`; the parent samples the entries dir every 50 ms; assert no sample has two `state: 'running'` entries, and the second child's printed result has `startedWithoutRoom: false`.
  - `admission runs under the lane lock` (lock seam, per `lock-race-test-seam`) — an `isAlive` that, on its first call made after the entry was written, runs `withLaneLock(home, () => {}, { waitMs: 0 })` in try/catch and records the error code; assert the recorded code is `'LOCK_TIMEOUT'` and that the seam fired. Prove red: delete the `withLaneLock` wrapper in `waitForRoom` and confirm this test fails; restore.
  - `AC18.1 AC18.2: a dead waiter never blocks the queue` — running entry weight 8 (live), an earlier waiting entry weight 6 whose owner is dead and `askedAt` 90 s ago, caller weight 2: returns with `waitedMs: 0`, `startedWithoutRoom: false` at the first poll (no sleep called), and the dead entry's file is gone.
  - `AC17.2: waitForRoom returns unavailable at once on an fs that throws EACCES` — deps `fs` with a throwing `readdirSync` → `{ startedWithoutRoom: false, waitedMs: 0, entryId: null, unavailable: 'EACCES: denied' }`, `sleep` never called.
  - `a busy lane lock skips the poll and keeps waiting` (spec `## Planning Decisions`) — the lane lock is held by another holder (hand-made the way `file-lock.js` writes it, or a child holding `withLaneLock`; `CLAUDE_TWEAKS_LOCK_WAIT_MS: '0'` in `deps.env`) for the first two polls and released from the fake `sleep`; room exists → returns `{ startedWithoutRoom: false }`, never `unavailable`.
  - `a lane lock still busy at the bound starts at the bound` — the lock is never released; bound 20000 → `{ startedWithoutRoom: true, waitedMs: 20000 }` and the entry file reads `state: 'running'`.
  - `an error after the entry is written removes the entry` — `deps.osImpl.availableParallelism` throws on its second call → an `unavailable` result and the entries dir holds no entry file.
  - `a vanished own entry returns unavailable` (Review Focus 4) — the first fake `sleep` deletes the caller's entry file; the next poll returns an `unavailable` result, no throw.
  - `AC22.1: waitForRoom writes nothing to stdout or stderr` — replace `process.stdout.write`/`process.stderr.write` with recorders (restore in `finally`) around an admission, a bound run-out and the unavailable path; assert neither recorder was called.
  - `AC8.1 AC8.2 AC8.3: findHoldingEntry returns the running entry whose shell pid is an ancestor, or null` — fake listing `[{pid:500,ppid:400},{pid:400,ppid:1}]`: entry with `shellPid: 400` → that entry for pid 500; pid 999 → null; an entry with `shellPid: null` → null.

- [ ] **Step 2: Run to verify the new tests fail**

Run: `node --test tests/bin-lib/lane/queue.test.js`
Expected: FAIL (`waitForRoom is not a function`)

- [ ] **Step 3: Implement `waitForRoom` and `findHoldingEntry` in `plugin/bin/lib/lane/queue.js`** per the algorithm above.

- [ ] **Step 4: Run to verify it passes** — `node --test tests/bin-lib/lane/queue.test.js tests/bin-lib/lane/state.test.js`; Expected: PASS. Run the lock-seam red proof from Step 1.

- [ ] **Step 5: Commit** — `git add plugin/bin/lib/lane/queue.js tests/bin-lib/lane/queue.test.js`; `git commit -m "Add waitForRoom and findHoldingEntry — admission under the lane lock (#6856)"`

### Task 5: `ct-lane state` and docs

**Role:** integration

**Files:**
- Modify: `plugin/bin/lane.js` (header comment: two subcommands and the `state` exit codes; `MODE_USAGE` = today's `USAGE` string, printed by `mode`'s own usage errors and `mode --help`; `STATE_USAGE = 'usage: ct-lane state [--repository <name>]'`; `USAGE = MODE_USAGE + '\n' + STATE_USAGE.replace('usage: ', '       ')`, printed for bare `ct-lane`, an unknown subcommand and `--help`/`-h`; `state --help` prints `STATE_USAGE`; add `state` to `SUBCOMMANDS`; `realDeps` gains `cwd: () => process.cwd()`, `isAlive: isPidAlive`, `listProcesses` from queue.js and `osImpl: os`; export `MODE_USAGE`, `STATE_USAGE`)
- Modify: `tests/bin-lib/lane/cli-mode.test.js` (AC11.1: bare `ct-lane`, `lanes`, `--help`, `-h` now expect the two-line `USAGE`; mode errors and `mode --help` keep the one mode line)
- Modify: `docs/plugin-structure.md` (line ~101 `plugin/bin/lib/lane/` entry gains `queue.js` (laneCapacity, hasRoom, weightInUse with outside slot holders at workerCap(capacity, 1), the order rule mayAdmit with PASS_LIMIT_MS 60 s, waitForRoom under withLaneLock, findHoldingEntry, listProcesses) and `state.js` (reapGone with the watcher-gone closing line and the 30 s handover grace, readState, demandLastMinute, repositoryHeavy at 5 core-minutes over 7 days, hold, appendClaimHeld); line ~176 `suite-slot.js` entry gains `listSlotHolders` (read-only, #6856); Commands block line ~487 gains `plugin/bin/ct-lane state [--repository <name>]` with its exits 0 / 1 / 2)
- Test: `tests/bin-lib/lane/cli-state.test.js`
- Waived tests/windows-hide-spawn-conformance.test.js: read only — run in Step 4 to prove every new spawn site passes `windowsHide: true`; no change
- Waived `docs/journeys/switch-the-machine-lane-mode-6854.md`: its line 70 describes a `mode` typo, which still prints the mode usage line; read in this task's Step 3 to confirm.

**Interfaces:**
- Consumes: Task 3's `readState`; `repositoryOf`.
- Produces: `state(args, deps) -> 0|1|2`. Args: `[]` → `repositoryOf(deps.cwd())` (null → neither key nor name); `['--repository', name]` with `name` a non-empty string not starting `--` → `{ repository: name }`; anything else → `STATE_USAGE` on stderr, exit 2. Lib deps from the CLI deps: `{ env, tmpdir: deps.tmpdir(), homedir: <homeOf's fallback>, now: deps.now, isAlive, listProcesses, osImpl, hostname: deps.hostname(), platform }`. Result `unavailable` → stdout `ct-lane: the machine lane is unavailable (${unavailable}).\n`, exit 1. Else stdout is `JSON.stringify` of exactly `v, machine, at, mode, capacity, running, waiting, waitingWeight, demand, demandLastMinute, congested, repositoryHeavy, hold` in that order, one line, exit 0.

- [ ] **Step 1: Write the failing tests** in `tests/bin-lib/lane/cli-state.test.js` (in-process via `runCliSync(LANE, argv, { env, deps })` from `tests/helpers/run-cli.js`, like `cli-mode.test.js`; fixtures via the real writers; `env` carries temp `CT_LANE_HOME`, `CT_LANE_TMP`, `CT_TEST_SUITE_SLOT_DIR`, and a child's env is `{ ...process.env }` with `CI`, `CLAUDE_CODE_REMOTE` and `CT_LANE_*` deleted before the temp values are added, because `effectiveMode` resolves `off` under `CI` or a cloud session; in-process tests pass `platform: 'darwin'` in deps):
  - `AC13.1 AC13.2: ct-lane state --repository dispatch prints one JSON line with exactly the state keys and exits 0` — assert `Object.keys(JSON.parse(stdout))` deep-equals the 13 keys in order, `v === 1`, stdout ends with one `\n` and holds no other newline, stderr empty.
  - `AC14.1: a reader in another process sees congested and hold` — `{ skip: process.platform === 'win32' && 'the lane is off on Windows' }`; real child (`spawnSync(process.execPath, [LANE, 'state', '--repository', 'dispatch'], { env, timeout: 20000, killSignal: 'SIGKILL', windowsHide: true })`): holding mode via `writeMode` under `withLaneLock`; live entries owned by the test's own pid giving 24 for the last 30 s plus a `run` line of weight 25 ending 30 s ago (`(24*30000 + 25*30000)/60000 = 24.5`); seven days of `run` lines for `repository: 'dispatch'` making it heavy. The child cannot fake cores, so capacity comes from the machine: size the weights from `laneCapacity()` read in the test (e.g. `2 * capacity` live) and assert `congested: true`, `hold: true`; separately, in-process with `osImpl` 12 cores, the exact fixture asserts `demandLastMinute === 24.5`.
  - `AC14.2: an unreadable lane prints the unavailable line on stdout, no JSON, exit 1` — `CT_LANE_TMP` set to a regular file, real child: `status === 1`, stdout matches `/^ct-lane: the machine lane is unavailable \([A-Z]+: .+\)\.\n$/`, no `{` in stdout.
  - `AC15.1: without --repository, outside a git repository, repositoryHeavy and hold are false` — `deps.cwd` returns a `scratchDir` (outside any repository; assert `repositoryOf(dir) === null` first), holding + congested fixture → `repositoryHeavy: false, hold: false`.
  - `AC15.2: an unknown flag or a missing value exits 2 with the usage line on stderr` — `['state', '--repo', 'x']`, `['state', '--repository']`, `['state', '--repository', '']`, `['state', '--repository', '--x']`, `['state', 'extra']` → `{ code: 2, stdout: '', stderr: STATE_USAGE + '\n' }`; `['state', '--help']` → stdout `STATE_USAGE + '\n'`, exit 0.
  - `AC23.1 AC23.2 AC23.3: --repository matches the shown name; no flag matches repositoryKey from repositoryOf(cwd)` — one log fixture with heavy runs for `{ repository: 'dispatch', repositoryKey: '/a/dispatch/.git' }` and light runs for `{ repository: 'other', repositoryKey: K }` where `K = repositoryOf(cwdRepo).key` for a `git init` fixture (`tests/helpers/git-fixtures.js`, run with `windowsHide: true`); `--repository dispatch` → heavy true; no flag with `deps.cwd` = `cwdRepo` → heavy false; then make K's runs heavy → true.
- Update `tests/bin-lib/lane/cli-mode.test.js` AC11.1 as in Files.

- [ ] **Step 2: Run to verify it fails**

Run: `node --test tests/bin-lib/lane/cli-state.test.js`
Expected: FAIL (usage exit 2 for `state`)

- [ ] **Step 3: Implement `state` in `plugin/bin/lane.js` and the docs entries** per Files and Interfaces.

- [ ] **Step 4: Run to verify it passes** — `node --test tests/bin-lib/lane/ tests/bin-lib/suite-slot/suite-slot.test.js tests/bin-lib/cli-entry-conformance.test.js tests/bin-lib/exit-code-conformance.test.js tests/windows-hide-spawn-conformance.test.js tests/path-guard-conformance.test.js`; Expected: PASS.

- [ ] **Step 5: Real-writer probe** — no lane folder exists on this machine (`~/.claude-tweaks/lane` absent, checked 2026-12-09), so there is no recorded lane to read. Instead run the CLI end to end against a lane produced by the real writers: `CT_LANE_HOME=<tmp>/home CT_LANE_TMP=<tmp>/tmp node plugin/bin/lane.js mode recording` then `... node plugin/bin/lane.js state` from the worktree, and record the printed line with `log-decision.js --step "AC evidence"` (AC13), its full output in `$PIPELINE_RUN_DIR/evidence/ct-lane-state.txt`. Independent count: `capacity` in the output equals `node -e "console.log(require('os').availableParallelism())"`, and `running` equals the number of live slot holders under the real `<tmpdir>/ct-test-suite-slots` times `floor(capacity/2)` (list them with `ls` — read only).

- [ ] **Step 6: Commit** — `git add plugin/bin/lane.js tests/bin-lib/lane/cli-state.test.js tests/bin-lib/lane/cli-mode.test.js docs/plugin-structure.md`; `git commit -m "Add ct-lane state — the lane's congestion and hold as one JSON line (#6856)"`
