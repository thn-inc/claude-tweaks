# Lane Views Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add the machine lane's read-only views — `ct-lane` (one summary line), `ct-lane --all` (summary plus running/waiting lists and today's line) and `ct-lane weights [--repository <name>] [--all]` (a repository's weights table) — record #6862.

**Architecture:** A new pure module `plugin/bin/lib/lane/views.js` turns a state object, today's log lines, table rows and a clock into text. `plugin/bin/lane.js` gains a default row and a `weights` row in its `SUBCOMMANDS` table; it reads the mode (`effectiveMode`), the state (`readState`), the log (`readLines`) and the table (`readTable`) through the earlier parts' modules and writes nothing itself.

**Tech Stack:** Node 18+ CommonJS, `node --test`, no dependencies.

**Spec:** `.claude-tweaks/pipelines/2026-12-09T174311-spec-6862/work/6862-spec.md` (record #6862). Every exact string below is copied from it; when this plan and the spec disagree on a string, the spec wins.

## Global Constraints

- The views never write: no view path calls `writeEntry`, `updateEntry`, `appendLine`, `appendClaimHeld`, `writeMode` or any table writer (`nominate`, `recordMeasurement`, `writeDeclared`). The only writes a view may cause are `readState`'s own reap.
- The summary is exactly one line (it is what `! ct-lane` puts into a session's context).
- A command's name is shown in full with its folder (`. · pnpm --filter web exec tsc --noEmit`); never shorten or pool names.
- Tests point the lane at scratch folders through `CT_LANE_HOME`, `CT_LANE_TMP` and the slot base through `CT_TEST_SUITE_SLOT_DIR`; never read the machine's real lane.
- Counts use `,` every three digits, built without locale calls. A count of 1 is singular (`1 heavy run`, `1 claim held`, `1 call`, `1 heavy command`).
- Durations: rounded to whole seconds; `N s` under a minute, `N min` on whole minutes, `N min M s` otherwise; no hours (`75 min`). Demand: one decimal, no trailing `.0` (`24.5`, `3`). Cost per run: `costMedianMs / 1000` rounded, then ` core-s`. Missing weight/usual run/cost prints `—`. Dates print as local `MM-DD`.
- Column rule (lists and weights table): list rows start with two spaces, weights rows with none; columns separated by two spaces; text columns left-aligned and padded to the widest value in that column across every row printed (running and waiting lists share widths; the weights table's widths include its column line); number columns right-aligned (weight in both; usual run, cost per run, runs in the weights table — their column-line labels right-align too); widths count characters (`·` is one); trailing spaces trimmed.
- Usage line (malformed view call, stderr, exit 2): `usage: ct-lane [--all] | ct-lane weights [--repository <name>] [--all]`.
- Plan departure (logged): `offBecause` can also be `'linux'` (`mode.js`'s `platformOffCause`); its parenthesis is ` (on Linux)`.
- Verified at build (logged in decisions.md): `readState`'s `entries` hold every live entry, waiting and running, after the reap; a `ct-test-run` holder shows in `ps` as `node …/test-run.js -- <command>`.

**Governing project skills, quoted verbatim** (`.claude/skills/gh-api-module-pattern/cli-wrapper-contract.md`, which governs `plugin/bin/lane.js` as an in-process-tested CLI; the other `.claude/skills/` hits on `lib/lane` — lock-race-test-seam, shell-scanner-bash-differential, driver-step-addition, station-event-producer-addition, lib-module-split — concern lane writers, locks and the shell scanner, none of which this part touches):

> - **A CLI that tests call in-process meets the entry contract** (#5374; `plugin/bin/resolve-policy.js` is the worked example). It exports `run` and `realDeps`; … Above the guard and in everything `run` calls there is no `process.exitCode`, `process.exit()`, `process.chdir()` or write to `process.env`. … Read `deps.cwd()` only where a relative path or a child process needs it … Every child process is started with a `cwd` derived from `deps.cwd()` and with `env: deps.env` … The helper fails closed: after merging `realDeps` with the test's fakes, it replaces a key named in `FAIL_CLOSED_KEYS` (`runner`, `gh`, `ghAvailable`, `runHook`, `spawn`, `runSuite`, `stationEvent`, `listSessions`, `listProcesses`) that still holds the CLI's real value with a function that throws … The list is by key name: a `realDeps` key that can start `gh` or an arbitrary command carries one of those names, and a record converting a CLI whose `realDeps` holds such a seam under another name … adds that name to `FAIL_CLOSED_KEYS` in the same change.
>
> - **A CLI that promises to write nothing pins that promise in-process, beside the spawn check, never with the spawn check alone.** A spawned run in a scratch `cwd` followed by an empty-directory assertion sees only that `cwd`, so a write to the run dir, the home directory or any absolute path passes it. `tests/deferral-route-cli.test.js`'s AC8.3 (#5930) traps the fs mutation family (each name's sync, callback and `fs.promises` form: `writeFile`, `appendFile`, `mkdir`, `rm`, `unlink`, `rename`, `copyFile`, `open`, `createWriteStream` and the rest) with a recording function that throws, calls `run()` once per verdict (each outcome, a refusal and `--help`), restores every original in a `finally`, and asserts no call was recorded …
>
> - **Changing an existing CLI's exit code is a contract change — sweep every statement of the old code before calling it done.** The code lives in more places than the branch you edit: the file's header comment, a sibling module's comment that justifies its own code by analogy, `docs/`, `_shared/` prose, and this sub-file's own summaries. … Grep the verb name together with `exit` across `plugin/`, `docs/` and `.claude/skills/` … and fix or delete each hit in the same change.

`processCommand` (new `realDeps` key, starts `ps`) is added to `FAIL_CLOSED_KEYS` in `tests/helpers/run-cli.js` beside `listProcesses` (Task 4). Bare `ct-lane` changes from exit 2 to exit 0 — the sweep is Task 4 Step 6.

## Review Focus

1. A lane entry with a missing `repository` or `worktree` (or a holder whose cwd is outside any repository) prints `—` in that column and does not throw — Task 2 test `'lists: a missing repository or worktree prints —'`.
2. An entry or table row with a non-finite `weight` / `usualRunMs` / `costMedianMs` prints `—` rather than `NaN` — Task 3 test `'weights: missing figures print —'`.
3. Today's figures near local midnight: a `run` asked yesterday local time but today UTC is left out, and one asked after local midnight but on yesterday's UTC day is kept — Task 1 (AC14.2, plus the mirror case with `TZ=America/Los_Angeles`).
4. `ps` unreadable for an outside holder (process gone between the slot read and the `ps` call) shows `suite slot`, and a command line longer than 60 characters is cut to 60 — Task 4 test `'holders: command from ps after the first -- , cut to 60, suite slot when unreadable'`.
5. A weights folder holding an unparseable or non-table JSON file is skipped when listing names and resolving `--repository` (it is not a repository on this machine) — Task 5 test `'weights: an unparseable table file is not a repository'`.

---

## File Structure

- `plugin/bin/lib/lane/views.js` — **new**, pure renderers and formatting helpers (Tasks 1–3).
- `plugin/bin/lane.js` — **modify**: default row, `weights` row, help, `processCommand` in `realDeps`, header comment (Tasks 4–5).
- `tests/bin-lib/lane/views.test.js` — **new**, exact-text renderer tests (Tasks 1–3).
- `tests/bin-lib/lane/lane-views-cli.test.js` — **new**, end-to-end CLI tests over a scratch lane (Tasks 4–5).
- `tests/bin-lib/lane/cli-mode.test.js` — **modify**: only the bare-`ct-lane` case of AC11.1 (Task 4).
- `tests/helpers/run-cli.js` — **modify**: add `processCommand` to `FAIL_CLOSED_KEYS` (Task 4).
- `docs/journeys/check-whether-the-machine-lane-is-congested-6856.md` — **modify** line 53 (bare `ct-lane` now prints the summary) (Task 4).
- `docs/plugin-structure.md` — **modify** the `plugin/bin/lib/lane/` entry and the `ct-lane` command-reference lines (Task 5).

Waived `plugin/bin/lib/lane/state.js`: read only — its `readState` entries claim was verified before planning (Global Constraints).
Waived `plugin/bin/test-run.js`: read only — its `--` argv shape was verified before planning (Global Constraints).

Real-input probe: none available. The machine's real lane has never been switched on (`~/.claude-tweaks/lane` does not exist on the build machine, checked 2026-12-09), so the only real input is the off lane; Task 4 Step 7 runs the real `plugin/bin/ct-lane` once against it and records the printed off line.

---

### Task 1: views.js — formatting helpers, today's figures, off and unavailable lines

**Role:** integration

**Files:**
- Create: `plugin/bin/lib/lane/views.js`
- Test: `tests/bin-lib/lane/views.test.js`

**Interfaces:**
- Consumes: `NOT_HEAVY_DAYS` is not used here (Task 3).
- Produces (all exported from `views.js`):
  - `formatDuration(ms: number) -> string` (`—` for non-finite)
  - `formatCount(n: number) -> string`
  - `formatDemand(x: number) -> string`
  - `todayFigures(lines: object[], now: number) -> { heavyRuns, medianWaitMs, p90WaitMs, startedWithoutRoom, claimsHeld, claimMedianMs }` (median/p90 `null` when there are no runs; `claimMedianMs` `null` with no claim)
  - `todayDays(now: number) -> { from: string, to: string }` — the UTC `YYYY-MM-DD` day of local midnight and of `now` (what `lane.js` passes to `readLines`)
  - `offLine(machine: string, cores: number, offBecause: string|null) -> string`
  - `unavailableLine(machine: string, error: string) -> string`
  - internal helpers Task 2/3 reuse: `plural(n, word)` (`'1 call'`, `'6 calls'`; `'claim held'`→`'claims held'` pluralizes the first word), `layout(rows: string[][], { indent: string, right: Set<number> }) -> string[]` (the column rule).

- [ ] **Step 1: Write the failing tests** in `tests/bin-lib/lane/views.test.js` (a `withTZ(tz, fn)` helper sets `process.env.TZ` and restores it in `finally`):
  - `'formats: duration, count, demand'`: `formatDuration(41000)==='41 s'`, `(90000)==='1 min 30 s'`, `(120000)==='2 min'`, `(4500000)==='75 min'`, `(400)==='0 s'`, `(NaN)==='—'`; `formatCount(2310)==='2,310'`, `(1912)==='1,912'`, `(999)==='999'`, `(1234567)==='1,234,567'`; `formatDemand(24.5)==='24.5'`, `(3)==='3'`, `(3.04)==='3'`, `(24.46)==='24.5'`.
  - `'AC14.1: today over the 4 runs'` (TZ=UTC, now `2026-12-20T10:00:00Z`): lines = 4 `run` lines today with `waitedMs` 0, 10000, 20000, 30000, one with `measuring:true` and `waitedMs` 90000, one asked `2026-12-19T12:00:00Z` → `{ heavyRuns:4, medianWaitMs:15000, p90WaitMs:30000, startedWithoutRoom:0, claimsHeld:0, claimMedianMs:null }`.
  - `'AC14.2: a run asked today UTC but yesterday local is left out'`: `withTZ('America/Los_Angeles')`, now `2026-12-20T10:00:00Z` (02:00 local), a run asked `2026-12-20T07:30:00Z` (23:30 local on the 19th) is not counted; one asked `2026-12-20T08:30:00Z` is. `todayDays` there returns `{ from: '2026-12-20', to: '2026-12-20' }`; with `withTZ('Asia/Tokyo')` and now `2026-12-20T10:00:00Z` it returns `{ from: '2026-12-19', to: '2026-12-20' }` and a run asked `2026-12-19T16:00:00Z` (01:00 local on the 20th) is counted.
  - `'AC13.4: started without room and claims held'`: `startedWithoutRoom:true` lines are counted; 2 `claim-held` lines today with `waitedMs` 60000 and 180000 give `claimsHeld:2, claimMedianMs:120000`; a run with `ended:'watcher-gone'` still counts.
  - `'AC4.1 AC15.1 AC15.3 AC15.4 AC15.5: the off line for every offBecause'`: `offLine('studio', 18, null) === 'studio · 18 cores · off. Nothing is recorded and nothing waits. To record: ct-lane mode recording'`; `ci`→`'studio · 18 cores · off (CI is set). Nothing …'`, `cloud`→`(in a cloud sandbox)`, `windows`→`(on Windows)`, `unreadable`→`(the mode file is unreadable)`, `repl`→`(in a REPL-mode session)`, `linux`→`(on Linux)` — each asserted as the full line.
  - `'AC5.1: the unavailable line'`: `unavailableLine('thomas-mbp', 'EACCES: permission denied') === 'thomas-mbp · the machine lane is unavailable (EACCES: permission denied). Heavy runs start without it and nothing is recorded.'`

- [ ] **Step 2: Run to verify it fails**

Run: `node --test tests/bin-lib/lane/views.test.js`
Expected: FAIL with "Cannot find module '../../../plugin/bin/lib/lane/views'"

- [ ] **Step 3: Implement the Task 1 exports in `plugin/bin/lib/lane/views.js`**

Local midnight is `new Date(now)` with `setHours(0,0,0,0)`; keep a `run` line when `Date.parse(askedAt) >= midnight && <= now` and a `claim-held` line by `at` the same way. Median: mean of the two middle values for an even count; p90: nearest rank, sorted value at index `Math.ceil(0.9 * n) - 1` (the same methods as `table.js`'s median and `usualRunMs`). `formatCount` builds groups by string slicing, no `toLocaleString`.

- [ ] **Step 4: Run to verify it passes**

Run: `node --test tests/bin-lib/lane/views.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add plugin/bin/lib/lane/views.js tests/bin-lib/lane/views.test.js
git commit -m "Add lane views' formatting helpers and today's figures — #6862"
```

### Task 2: views.js — summary line and the --all lists

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/lane/views.js`
- Test: `tests/bin-lib/lane/views.test.js`

**Interfaces:**
- Consumes: Task 1's `formatDuration`, `formatCount`, `formatDemand`, `plural`, `layout`.
- Produces:
  - `summaryLine(view) -> string` and `allLists(view) -> string` (the whole `--all` text, lines joined by `\n`, no trailing newline), where `view = { state, holders, today, now }`: `state` is `readState`'s object (fields used: `machine, capacity, mode, running, waiting, waitingWeight, demandLastMinute, congested, entries`), `holders` is `state.outsideHolders` each with `command`, `repository`, `worktree` added (strings or `null`), `today` is `todayFigures`' result, `now` is ms.

- [ ] **Step 1: Write the failing tests.** Build the AC12 fixture once (`T = Date.parse('2026-12-20T10:00:00Z')`): `state = { machine:'thomas-mbp', capacity:12, mode:'holding', running:12, waiting:6, waitingWeight:15, demandLastMinute:24.5, congested:true, entries:[…] }` with running entries `{state:'running', weight:4, commands:['apps/web · pnpm vitest run'], repository:'dispatch', worktree:'flow-record-812', startedAt:iso(T-41000)}`, weight 1 `['. · pnpm --filter hub exec tsc --noEmit']` `flow-record-816` 19 s, weight 1 `['. · pnpm --filter web exec tsc --noEmit']` `flow-record-815` 6 s; waiting entries (askedAt, ids ascending) 4 `apps/web · pnpm vitest run` `flow-record-820` 70 s, 4 same `flow-record-822` 45 s, 2 `. · pnpm --filter web build` `flow-record-823` 40 s, 2 `. · pnpm --filter hub build` `flow-record-824` 31 s, 2 `. · npm test` repository `claude-tweaks` `flow-record-4790` 12 s, 1 `. · pnpm --filter web exec tsc --noEmit` `flow-record-825` 3 s (put them in the array out of order to prove the sort); `holders = [{ weight:6, startedAt: iso(T-90000), command:'npm test', repository:'claude-tweaks', worktree:'dispatch-record-4786' }]`; `today = { heavyRuns:1912, medianWaitMs:0, p90WaitMs:21000, startedWithoutRoom:3, claimsHeld:4, claimMedianMs:120000 }`.
  - `'AC1.1 AC12.2: the summary line'`: `summaryLine(view) === 'thomas-mbp · 12 cores · holding · congested (demand 24.5 of 12 over the last minute) · 4 running, 6 waiting · today: 1,912 heavy runs, p90 wait 21 s, 3 started without room, 4 claims held'`, and it contains no `\n`.
  - `'AC1.2: not congested'`: with `demandLastMinute:3, congested:false` the line contains `' · not congested (demand 3 of 12 over the last minute) · '`.
  - `'AC2.1 AC2.3 AC2.4 AC2.5 AC2.6 AC2.7 AC2.8 AC12.1 AC12.3: the --all text'`: `allLists(view)` equals, joined by `\n`: `'thomas-mbp · 12 cores · holding · congested (demand 24.5 of 12 cores over the last minute)'`, `''`, the 13 lines of the spec's AC12 block verbatim (running header, 4 running rows, blank, waiting header, 6 waiting rows), `''`, `'today: 1,912 heavy runs · median wait 0 s · p90 wait 21 s · 3 started without room · 4 claims held (median 2 min)'`.
  - `'AC3.1: every holder is listed with its note'`: two holders → two running rows each ending `'  (slot holder outside the lane, counted at its worker bound)'`; the renderer adds no de-duplication of its own (AC3.2 is `readState`'s — covered in Task 4's CLI test).
  - `'AC13.1 AC13.2 AC13.3: no heavy run today'`: today `{heavyRuns:0, …, claimsHeld:0}` → summary ends `'· today: 0 heavy runs, 0 claims held'`, last `--all` line `'today: 0 heavy runs · 0 claims held'`; `claimsHeld:2, claimMedianMs:120000` → `'today: 0 heavy runs, 2 claims held'` and `'today: 0 heavy runs · 2 claims held (median 2 min)'`; `heavyRuns:1` → `'1 heavy run'`, `claimsHeld:1` → `'1 claim held'`, `waiting:1` → header `'waiting for the machine (1 call, …'`.
  - `'lists: an empty list prints none'`: no entries, no holders → `'running (0 of 12 cores)'` then `'  none'`, and `'waiting for the machine (0 calls, 0 cores)'` then `'  none'`.
  - `'lists: a missing repository or worktree prints —'`: an entry with `repository:null, worktree:undefined` prints `—` in both columns.
  - `'lists: running ties by start time, commands joined by +'`: two weight-2 running entries order earliest `startedAt` first; an entry with two commands shows `'a · x + b · y'`.

- [ ] **Step 2: Run to verify it fails**

Run: `node --test tests/bin-lib/lane/views.test.js`
Expected: FAIL with "summaryLine is not a function"

- [ ] **Step 3: Implement `summaryLine(view)` and `allLists(view)`.** Summary running count `R` = running entries + `holders.length`. Running rows: holders and running entries together, by weight descending, ties by start time ascending; time = `now - startedAt`. Waiting rows: `askedAt` ascending, ties by `id` (code-point); time = `now - askedAt`. Both lists go through one `layout` call (shared widths, indent two spaces, weight right-aligned); the holder note is a sixth column. Summary today part: `N heavy runs, p90 wait X, S started without room, C claims held`; `--all` today line: `N heavy runs · median wait X · p90 wait Y · S started without room · C claims held (median Z)`; with no heavy run the wait and started-without-room parts are left out; with no claim `(median Z)` is left out.

- [ ] **Step 4: Run to verify it passes**

Run: `node --test tests/bin-lib/lane/views.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add plugin/bin/lib/lane/views.js tests/bin-lib/lane/views.test.js
git commit -m "Add the lane summary line and the --all lists — #6862"
```

### Task 3: views.js — the weights table

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/lane/views.js`
- Test: `tests/bin-lib/lane/views.test.js`

**Interfaces:**
- Consumes: Task 1's helpers; `HEAVY_COST_MS`, `JUDGE_AFTER`, `NOT_HEAVY_DAYS` from `plugin/bin/lib/lane/table.js` (5000, 3, 7 — never hard-coded).
- Produces: `weightsTable(rows, { machine, cores, repository, all, now }) -> string` (lines joined by `\n`), `rows` being `[{ name: string, row: <readTable row>, runCount: number }]`. The `runs` column prints `max(runCount, row.runs.length)` (AC20); `lane.js` computes `runCount`.

- [ ] **Step 1: Write the failing tests.** A `row(over)` builder with defaults `{ state:'heavy', source:'learned', nominatedAt, judgedAt, reason:null, weight:1, usualRunMs:8000, costMedianMs:11000, startsDocker:false, takesLaneItself:false, runs:[] }`; recent runs `{ at, wallMs, cpuMs }`. The AC6 fixture's four heavy rows are the Technical Approach's example rows (names, weights 1/4/1/1, usual runs 8 s/41 s/22 s/9 s, costs 11/96/27/9 core-s, runs 301/988/111/2,310) with recent-run `cpuMs` sums chosen to give that order; plus 1 `measuring` row and 4 `not-heavy` rows.
  - `'AC6.1 AC6.2 AC6.3: header, column line and heavy rows'`: output is exactly `'thomas-mbp (12 cores) · dispatch · 4 heavy commands (--all shows 5 more: 1 being measured, 4 not heavy)'` followed by the five lines of the spec's Technical Approach block verbatim (column line + 4 rows).
  - `'AC6.4 AC17.2: 25 heavy rows cut to 20'`: 25 heavy + 1 measuring + 4 not-heavy → 20 heavy rows printed and header `'thomas-mbp (12 cores) · dispatch · 25 heavy commands (--all shows 10 more: 5 heavy, 1 being measured, 4 not heavy)'`.
  - `'AC17.1: --all lifts the cut'`: same table with `all:true` → header `'thomas-mbp (12 cores) · dispatch · 25 heavy commands, 1 being measured, 4 not heavy'` and 30 data rows.
  - `'AC17.3 AC17.4 AC17.5: only heavy rows; empty table'`: 3 heavy rows → header `'thomas-mbp (12 cores) · dispatch · 3 heavy commands'` with and without `all`; no rows → output is exactly `'thomas-mbp (12 cores) · dispatch · 0 heavy commands'`.
  - `'AC7.1 AC7.2 AC7.3 AC7.4 AC7.5: reason forms'` (TZ=UTC, `all:true`): last column of a measuring row with 1 recent run carrying a numeric `cpuMs` is `'being measured: 1 of 3 runs, outside the lane'`; `reason:'under-cost', judgedAt:'2026-12-10T12:00:00Z'` → `'not heavy: under 5 core-s; looked at again from 12-17'`; `reason:'idles'` → `'not heavy: it idles (under half a core on a machine with room)'`; a not-heavy row with `startsDocker:true` → `'not heavy as measured, but it starts Docker: its work runs where the lane cannot measure it'`; a heavy learned row with `startsDocker:true` → `'learned; it starts Docker: its work runs where the lane cannot measure it'`.
  - `'AC18.1 AC18.2 AC18.3: more row forms'`: measuring + `startsDocker` → `'being measured: 1 of 3 runs, outside the lane; it starts Docker: its work runs where the lane cannot measure it'`; a `state:'unknown', reason:'idles'` row is listed among the not-heavy rows with the idles text; `source:'declared'` → `'declared test command'`, `source:'gate'` + `startsDocker` → `'gate; it starts Docker: its work runs where the lane cannot measure it'`.
  - `'AC18.4 AC18.5: looked-at-again date is local'`: `judgedAt:'2026-12-10T23:30:00Z'` gives `'… looked at again from 12-17'` under `withTZ('UTC')` and `'… 12-18'` under `withTZ('Asia/Tokyo')`.
  - `'AC20.1 AC20.2: the runs column is the larger count'`: a row with 20 recent runs and `runCount:2310` prints `2,310`; a declared row with 3 recent runs and `runCount:0` prints `3`.
  - `'weights: groups and order'`: heavy rows by sum of recent numeric `cpuMs` descending, ties by name; then measuring, then not-heavy/unknown, each by name in code-point order.
  - `'weights: missing figures print —'`: a heavy row with `weight:null, usualRunMs:null, costMedianMs:undefined` prints `—` in each of those columns, never `NaN`.

- [ ] **Step 2: Run to verify it fails**

Run: `node --test tests/bin-lib/lane/views.test.js`
Expected: FAIL with "weightsTable is not a function"

- [ ] **Step 3: Implement `weightsTable`.** Columns `command, weight, usual run, cost per run, runs, how it got here`; indent none; columns 1–4 right-aligned. Looked-at-again date: local `MM-DD` of `Date.parse(judgedAt) + NOT_HEAVY_DAYS * 86400000`. Header parts with a count of 0 are left out; the parenthesis is left out when nothing is.

- [ ] **Step 4: Run to verify it passes**

Run: `node --test tests/bin-lib/lane/views.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add plugin/bin/lib/lane/views.js tests/bin-lib/lane/views.test.js
git commit -m "Add the lane weights table renderer — #6862"
```

### Task 4: lane.js — ct-lane and ct-lane --all

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lane.js` (header comment, `USAGE`, `SUBCOMMANDS`, `run`, `realDeps`)
- Modify: `tests/bin-lib/lane/cli-mode.test.js` (its `USAGE` constant and AC11.1's bare, `lanes`, `--help` and `-h` cases)
- Modify: `tests/helpers/run-cli.js` (`FAIL_CLOSED_KEYS` gains `'processCommand'`)
- Modify: `docs/journeys/check-whether-the-machine-lane-is-congested-6856.md:53`
- Test: `tests/bin-lib/lane/lane-views-cli.test.js`

**Interfaces:**
- Consumes: Tasks 1–2 (`summaryLine`, `allLists`, `todayFigures`, `todayDays`, `offLine`, `unavailableLine`); `effectiveMode({ home, env, platform })` (mode.js); `readState({ deps })` (state.js, called with no `repositoryKey`); `readLines(home, { from, to })` (log.js); `machine({ hostname, cores })`, `repositoryOf(cwd)`, `laneHome` (paths.js); `laneCapacity({ osImpl })` (weight.js via queue.js) for the cores in the off line, so it matches `readState`'s `capacity`.
- Produces: exported `VIEW_USAGE = 'usage: ct-lane [--all] | ct-lane weights [--repository <name>] [--all]'`; `USAGE` becomes the help block (`'usage:\n  ct-lane [--all]\n  ct-lane weights [--repository <name>] [--all]\n  ct-lane state [--repository <name>]\n  ct-lane mode [off|recording|holding [--confirm]]'`); `realDeps.processCommand(pid, env) -> string` (throws when unreadable); an internal `viewPrelude(deps) -> { code } | { home, machine, state, now }` (mode → off line; `readState` → unavailable line) that Task 5's `weights` row reuses.

Dispatch: `argv` empty or `argv[0]` starting with `-` (other than a lone `--help`/`-h`) → the default row; `argv[0]` naming `mode`, `state`, `weights` → that row; any other word → `USAGE` on stderr, exit 2 (as today). The default row accepts exactly `[]` or `['--all']`; anything else (`--bogus`, `--all --all`, `--repository a`) → `VIEW_USAGE` on stderr, exit 2, nothing on stdout, before the mode is read.

Failure paths:

| Call | Failure | Next move | Output |
|---|---|---|---|
| `effectiveMode` | mode file unreadable | its own `offBecause: 'unreadable'` | off line, exit 0 |
| `readState` | `{ unavailable }` | stop | unavailable line on stdout, exit 0 |
| `readLines` | throws | treat as no lines | today figures from `[]` |
| `processCommand` | throws / empty | fall back | `suite slot` |
| `repositoryOf(holder.cwd)` | null / throws | fall back | `—` for repository and worktree |

- [ ] **Step 1: Write the failing tests** in `tests/bin-lib/lane/lane-views-cli.test.js` (follow `cli-state.test.js`'s `setup`/`laneEnv`/`fakes` pattern; in-process calls through `runCliSync` with fakes `{ platform:'darwin', now:()=>T, hostname:()=>'thomas-mbp.local', isAlive:()=>true, listProcesses:()=>[], osImpl:{ availableParallelism:()=>12 }, processCommand:()=>'node /x/test-run.js -- npm test', cwd:()=>base }`; seed entries with `writeEntry`, the slot holder by creating a held slot under `CT_TEST_SUITE_SLOT_DIR` the way `tests/bin-lib/lane/state.test.js` does, log lines with `appendLine`, the mode with `writeMode` under `withLaneLock` — all during setup, before any hash is taken):
  - `'AC1.3 AC2.2: ct-lane and ct-lane --all end to end'`: over a holding lane with running entries 4/1/1, one outside holder, 6 waiting entries and today's log lines (2 runs, 1 claim-held), `ct-lane` prints exactly one line starting `'thomas-mbp · 12 cores · holding · '` and containing `' · 4 running, 6 waiting · today: 2 heavy runs, '`, exit 0, empty stderr; `ct-lane --all`'s stdout has the header, blank, `running (` block, blank, `waiting for the machine (6 calls, ` block, blank, `today:` line, and the holder row reads `'  6  npm test  '`… ending `'(slot holder outside the lane, counted at its worker bound)'`.
  - `'AC3.2: a slot holder under a running call is not listed twice'`: a running entry with `shellPid: 900` and a holder whose pid 901 has parent 900 in the faked `listProcesses` → no holder row in `--all`.
  - `'AC4.1 AC4.2 AC15.1 AC15.2: off'`: no mode file, hostname `studio`, 18 cores → stdout exactly `'studio · 18 cores · off. Nothing is recorded and nothing waits. To record: ct-lane mode recording\n'` for `ct-lane`, `ct-lane --all`, `ct-lane weights --all`, exit 0; with `env.CI='1'` → `'studio · 18 cores · off (CI is set). …'`; with an entries folder made unreadable (chmod 000, skipped on win32 and when `process.getuid?.() === 0`) the off line still prints (the lane is not read beyond the mode file).
  - `'AC5.1 AC5.2: unavailable'`: holding mode, entries folder chmod 000 → `ct-lane`, `ct-lane --all`, `ct-lane weights` each print exactly one line matching `/^thomas-mbp · the machine lane is unavailable \([A-Z]+: .+\)\. Heavy runs start without it and nothing is recorded\.\n$/`, exit 0.
  - `'AC8.4 AC8.5: malformed default-row calls'`: `['--bogus']`, `['--all','--all']`, `['--repository','a']` → `{ code: 2, stdout: '', stderr: VIEW_USAGE + '\n' }`, even with an unreadable mode file (refused first).
  - `'AC9.1 AC9.2 AC9.5: views write nothing'`: hash (sha256 of path + bytes, recursive) every file under home, tmp and the slot dir before and after `ct-lane`, `ct-lane --all` (and, in Task 5, `ct-lane weights --all`) → identical; and an in-process fs trap (the `tests/deferral-route-cli.test.js` AC8.3 pattern: each mutating `fs` name's sync, callback and `fs.promises` form replaced with a recorder that throws, restored in `finally`) records no call across `ct-lane`, `ct-lane --all`, `--help` and a refused call.
  - `'AC9.3 AC9.4: a dead waiting entry is the only change'`: add one waiting entry with a dead pid (fake `isAlive` returns false for it) → after `ct-lane` that entry's file is gone and every other hash is unchanged.
  - `'AC10.1 AC10.2: mode and state keep working; help lists everything'`: `ct-lane --help` stdout equals the four-line help block (contains `mode`, `state`, `weights`, `--all`, `--repository`); `ct-lane state --repository dispatch` still prints one JSON line, exit 0.
  - `'AC16.1: order of checks'`: `ct-lane weights` with cwd outside any git repository and mode off → off line, exit 0 (Task 5 adds the unreadable-lane half).
  - `'holders: command from ps after the first -- , cut to 60, suite slot when unreadable'`: `processCommand` returning `'node /x/test-run.js -- npm test'` → `npm test`; returning a 90-character line with no `--` → its first 60 characters; throwing → `suite slot`.
  - `'smoke: the script entry prints the off line'`: `spawnSync(process.execPath, [LANE], { env: childEnv(p) })` with no mode file → exit 0, stdout ends `' · off. Nothing is recorded and nothing waits. To record: ct-lane mode recording\n'`.
  In `tests/bin-lib/lane/cli-mode.test.js` (decided by the maintainer at plan review, Reading B): its local `USAGE` constant becomes the four-line help block followed by `\n`; AC11.1's `[['lanes'], USAGE]`, `[['--help'], USAGE]` and `[['-h'], USAGE]` cases keep their shape and now expect that block (an unknown word prints it on stderr with exit 2; `--help`/`-h` print it on stdout with exit 0); remove `[[], USAGE]` from the exit-2 list and add, in the same test, `lane([], setup())` returning code 0 with stdout ending `'off. Nothing is recorded and nothing waits. To record: ct-lane mode recording\n'` and `lstatType(p.home).type === 'missing'`; rename the test title's "and bare ct-lane" accordingly. Every `mode` case (`MODE_USAGE` included) is unchanged.

- [ ] **Step 2: Run to verify they fail**

Run: `node --test tests/bin-lib/lane/lane-views-cli.test.js`
Expected: FAIL (bare `ct-lane` exits 2 with the old usage)

- [ ] **Step 3: Implement the default row in `plugin/bin/lane.js`.** `views(args, deps)`: refuse per Dispatch above; `viewPrelude` (mode via `effectiveMode({ home: homeOf(deps), env: deps.env, platform: deps.platform })` with machine name `machine({ hostname: deps.hostname(), cores: laneCapacity({ osImpl: deps.osImpl }) })`; then `readState` with the same deps object `state()` builds today); holders enriched with `processCommand` (strip through the first `' -- '`, cut to 60, `suite slot` on failure) and `repositoryOf(holder.cwd)`; today from `readLines(home, todayDays(now))` → `todayFigures`; print `summaryLine` or `allLists` + newline. `realDeps.processCommand = (pid, env) => execFileSync('ps', ['-o', 'command=', '-p', String(pid)], { encoding: 'utf8', windowsHide: true, env: { ...env, LC_ALL: 'C' } }).trim()`. Update the header comment to describe the views and their exit codes (0 printed — off and unavailable included; 2 usage; `weights` 1 for its repository refusals). Add `'processCommand'` to `FAIL_CLOSED_KEYS` in `tests/helpers/run-cli.js`. Replace journey line 53 with: "Bare `ct-lane` prints the lane's one-line summary (Lane views, #6862); `ct-lane --help` lists every subcommand; `ct-lane state --help` prints the state line alone."

- [ ] **Step 4: Run to verify they pass**

Run: `node --test tests/bin-lib/lane/lane-views-cli.test.js`
Expected: PASS
Run: `node --test tests/bin-lib/lane/cli-mode.test.js`
Expected: PASS
Run: `node --test tests/bin-lib/lane/cli-state.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add plugin/bin/lane.js tests/bin-lib/lane/lane-views-cli.test.js tests/bin-lib/lane/cli-mode.test.js tests/helpers/run-cli.js docs/journeys/check-whether-the-machine-lane-is-congested-6856.md
git commit -m "Add ct-lane and ct-lane --all — #6862"
```

- [ ] **Step 6: Exit-code and behavior sweep.** Run `grep -rn 'ct-lane' plugin docs .claude/skills tests | grep -iE 'exit|usage|bare|help'`, `grep -rn "USAGE" tests/bin-lib/lane` and `grep -rln 'lane.js' tests`; every hit that states bare `ct-lane` prints usage / exits 2, or that the help is two lines, is fixed or recorded as no-change in this task's report (the design folder's notes and storyboard under `docs/superpowers/specs/2026-12-07-…/` are history — no change).

- [ ] **Step 7: Real-input probe.** Run `plugin/bin/ct-lane` and `plugin/bin/ct-lane --all` once against the machine's real (never switched on) lane; expected: the off line `'<host> · <cores> cores · off. Nothing is recorded and nothing waits. To record: ct-lane mode recording'` and exit 0 for both. Record the output in the task report.

### Task 5: lane.js — ct-lane weights, and the docs

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lane.js`
- Modify: `docs/plugin-structure.md` (line 101's `plugin/bin/lib/lane/` entry; lines 490–491's `ct-lane` command-reference lines)
- Test: `tests/bin-lib/lane/lane-views-cli.test.js`

**Interfaces:**
- Consumes: Task 3's `weightsTable`; Task 4's `viewPrelude`, `VIEW_USAGE`; `readTable(home, key, { now })`, `weightsDir(home)` (table.js / paths.js); `readLines`; `repositoryOf(cwd)`.
- Produces: the `weights` row of `SUBCOMMANDS`.

Order (AC16): parse `[--repository <name>] [--all]` in any order, each at most once, `<name>` non-empty and not starting `--`; anything else (`--repository` with no value, twice, a positional word) → `VIEW_USAGE`, exit 2. Then `viewPrelude` (off / unavailable). Then resolve the repository: list `weightsDir(home)`'s `*.json` files, keeping those that parse as `v: 1` with string `repositoryKey` and `repository` (an absent folder is no tables). With `--repository <name>`: one match → `readTable(home, match.repositoryKey, { now })`; none → stderr `ct-lane: no repository named <name> on this machine. Repositories with a weights table: <names>` (code-point order, `, `; `none` when no table), exit 1; two or more → stderr `ct-lane: <n> repositories on this machine are named <name>: <key>, <key>. Run ct-lane weights from inside the one you mean.` (keys code-point order), exit 1. Without it: `repositoryOf(deps.cwd())` (null or throw → stderr `ct-lane: name a repository with --repository <name>`, exit 1); table `readTable(home, found.key, { now })`; shown name = the table's `repository`, else `found.repository`. `runCount` per row = `run` lines from `readLines(home, { from: '1970-01-01', to: <UTC day of now> })` whose `repositoryKey` equals the table's and whose `commands` include the row's name. Print `weightsTable` with `machine` and `cores` from the state.

- [ ] **Step 1: Write the failing tests** (seed tables by writing the table JSON files directly at `tableFile(home, key)` during setup — never through `lane.js`):
  - `'AC6.5 AC7.6: weights --repository dispatch end to end'`: holding lane, AC6's table under key `/a/dispatch/.git` → stdout's first line `'thomas-mbp (12 cores) · dispatch · 4 heavy commands (--all shows 5 more: 1 being measured, 4 not heavy)'`, second line the AC6 column line, exit 0; with `--all` the not-heavy reason lines appear.
  - `'AC8.1 AC8.2 AC8.3 AC8.6: repository refusals'`: cwd a scratch dir outside git, no `--repository` → `{ code:1, stdout:'', stderr:'ct-lane: name a repository with --repository <name>\n' }`; `--repository nope` with tables `dispatch` and `claude-tweaks` → stderr `'ct-lane: no repository named nope on this machine. Repositories with a weights table: claude-tweaks, dispatch\n'`, exit 1; with no weights folder → `'… Repositories with a weights table: none\n'`.
  - `'AC8.4 AC8.5: malformed weights calls'`: `['weights','--repository']`, `['weights','--repository','a','--repository','b']`, `['weights','extra']`, `['weights','--all','--all']` → `{ code:2, stdout:'', stderr: VIEW_USAGE + '\n' }`.
  - `'AC16.2: weights with an unreadable lane'`: holding mode, entries folder chmod 000, cwd outside git → the unavailable line, exit 0.
  - `'AC19.1: from a linked worktree the main repository is shown'`: `initRepo` a scratch repo named `dispatch`, `git worktree add` a linked worktree, write a table under `repositoryOf(mainRepo).key`; `ct-lane weights` with cwd = the linked worktree prints that table's header `'thomas-mbp (12 cores) · dispatch · …'`.
  - `'AC19.2 AC19.3: two repositories share a name'`: tables `/a/dispatch/.git` and `/b/dispatch/.git`, both `repository:'dispatch'` → stderr `'ct-lane: 2 repositories on this machine are named dispatch: /a/dispatch/.git, /b/dispatch/.git. Run ct-lane weights from inside the one you mean.\n'`, exit 1.
  - `'AC20.3: runs are counted from every kept day of the log'`: a heavy row with 1 recent run and 3 matching `run` lines spread over three UTC days (plus one with another `repositoryKey` and one without the name) → its `runs` cell is `3`.
  - `'weights: an unparseable table file is not a repository'`: a `junk.json` holding `{` beside a `dispatch` table → `--repository nope` lists only `dispatch`.
  - Extend `'AC9.1 AC9.2: views write nothing'` with `ct-lane weights --repository dispatch --all` (hash check and fs trap).

- [ ] **Step 2: Run to verify they fail**

Run: `node --test tests/bin-lib/lane/lane-views-cli.test.js`
Expected: FAIL (`weights` is an unknown subcommand → usage, exit 2)

- [ ] **Step 3: Implement the `weights` row** as specified above, and update `docs/plugin-structure.md`: add to the line-101 entry "views.js (#6862: the pure renderers of `ct-lane`'s views — summaryLine, allLists, todayFigures, weightsTable, offLine, unavailableLine and the duration, count and demand formats)"; add two command-reference lines beside 490–491: `plugin/bin/ct-lane [--all]` ("the machine lane's one-line summary; --all adds the running and waiting lists and today's figures (#6862). Exit 0 printed — the off and unavailable lines included — 2 usage") and `plugin/bin/ct-lane weights [--repository <name>] [--all]` ("a repository's weights table, 20 heavy rows unless --all (#6862). Exit 0 printed, 1 no repository to show, an unknown name or a name two repositories share, 2 usage").

- [ ] **Step 4: Run to verify they pass**

Run: `node --test tests/bin-lib/lane/lane-views-cli.test.js`
Expected: PASS
Run: `node --test tests/bin-lib/lane/views.test.js`
Expected: PASS

- [ ] **Step 5: Docs check.** `grep -n 'views.js' docs/plugin-structure.md` prints the lane entry; `grep -n 'ct-lane \[--all\]' docs/plugin-structure.md` and `grep -n 'ct-lane weights \[--repository <name>\] \[--all\]' docs/plugin-structure.md` each print one line (AC11.1, AC11.2).

- [ ] **Step 6: Commit**

```bash
git add plugin/bin/lane.js tests/bin-lib/lane/lane-views-cli.test.js docs/plugin-structure.md
git commit -m "Add ct-lane weights and document the lane views — #6862"
```
