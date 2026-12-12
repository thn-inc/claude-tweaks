# Failing Base Detection and No Visit Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make a failing base a state of the repository on the engine's machine: judged once (main changed, machine changed, or cannot tell), no visit in that repository while it holds, retested after every merge to main and every hour, cleared by itself when a base passes.

**Architecture:** A new module `plugin/bin/lib/engine/base-state.js` owns `bases.json` (per-repository `lastPass` and `failing`), the verdict, base runs in a repository-level working copy (`bases/{owner}-{name}/work/`), the repository's `base:{repo}` wait, and the status block. The item runner's Test step starts the state; the loop owns retries and admits nothing there; `drive` ends every item's pass in that repository with no move, except the two answers still carried out (`stop` on a held item, `accept`/`stop` at Accept).

**Tech Stack:** Node 20+, CommonJS, `node --test`.

**Spec:** `.claude-tweaks/pipelines/2026-12-12T193720-spec-7000/work/7000-spec.md` (record #7000). Design: `docs/superpowers/specs/2026-12-10-factory-v7-slice-4-the-full-route/storyboard.md`, walk 4b.

Scope keywords: base-tests.json, compareWithBase, baseRed, remove that entry, base-failed

## Record corrections (settled at plan time, stated in the PR body)

1. **Event field.** The record's Deliverable lists the event as `{..., lastPassed, failing, text}`, but it also says the event shape is "Event example for a failing base"'s, and that part (#6998, merged) fixed it as `failingTests` (a count; `shapes.js` `BASE_FAILED_FIELDS`, `plugin/engine/examples/events.jsonl` lines 34-38). The event carries `failingTests: n` (0 for an install failure); AC3's "`failing: 0`" is read as `failingTests: 0`.
2. **Schema keys.** `failing` gains two keys the record's own rules need and its schema leaves out: `lastPassedRun: { tests: number, same: boolean } | null` (how the rerun of the last pass failed its tests, for "fails the same 11 now" / "fails {n} now") and `rejudge: boolean` (an interrupted judgment is run again next cycle).
3. **Repository working copy.** The record's ASSUMPTION is half reversed (logged in decisions.md): `detachAt`/`restoreTree` take any `workDir`, but `create`/`cloneInto` refuse a folder not under `items/` and need an item number, so `workspace.js` gains `baseCopyAt` beside `create` (the record's own fallback). `answers.js` and `accept.js` change too (the answer filter); neither is in the record's Key Files.
4. **Where a pass is recorded.** `base-test.js` returns `endedAt` and the full failing list; `run-item.js` records the pass (a `base-test` -> `base-state` require would be circular: `base-state` uses `failingLines`).

## Global Constraints

- Values in code, not in `plugin/engine/process.json` (a scored file): `BASE_RETRY_MS = 3_600_000` exported from `base-state.js`.
- Only `worker.js` loads `child_process` (`tests/bin-lib/engine/spawn-scan.test.js`). Git goes through workspace.js's hardened git; `git --version` through `plugin/bin/lib/engine-exec/exec.js` `run`; the system through `os.release()` (major.minor, e.g. `27.2`); node through `process.version` without the `v`.
- `bases.json`: `{ v: 1, repos: { "owner/name": { lastPass, failing } } }`; `lastPass = { base, at, command, install, machine: { git, system, node } } | null`; `failing = { since, base, changed, failure, lastPassed, tests: string[], machineThen, machineNow, mainTestedAt, mainHead, triedAt, lastPassedRun, rejudge } | null`. Written with `files.writeJsonAtomic`. A file that does not parse, or whose `v` is not 1, reads as empty, is never written over (every write first re-reads and refuses: say once), and is said once per process.
- `changed` is exactly `'main' | 'machine' | 'cannot-tell'` (`base-failed-marker.js` `CHANGED_VALUES`); `failure` is `'tests' | 'install'`.
- The wait scope is `base:{owner/name}`. The waiting event: `{ kind: 'waiting', repo, item: null, reason: 'setup', cause: 'base-failed', changed, failure, base, lastPassed, failingTests, text }`; the cleared event: `{ kind: 'cleared', repo, item: null, reason: 'setup', cause: 'base-failed', base, text }`. Texts, exactly (from the example file): waiting = `{first line without 'setup · {repo}: '}; {second line trimmed}` e.g. `main at a0f99e6 fails 11 tests on this machine; the last base that passed here, f3c2d10, still passes: main changed`; cleared = `main at {sha7} passes on this machine: the engine goes on in this repository`. Every event validates with `shapes.validateEvent`.
- The item's wait text: `waits for the failing base of {repo}: see engine status`. The text "remove that entry" is printed nowhere after this change.
- `base-tests.json` and the checkpoint's `baseRed: { base, command }` keep their shape and meaning (mixed releases).
- From the project skill `engine-output-path-scrubbing` (read it whole before touching a printed line or event): "One engine text often has two renderings. The `waiting` or `held` event leaves the machine (other repositories and readers copy the events files), so it holds no path of this machine." and "A loop-level gate in `plugin/bin/lib/engine/loop.js` writes `waiting` events with no item state, so it has no `s.scrub` or `s.sayScrub`. ... A new gate whose text can hold a path does the same." Failing test lines are kept only in `bases.json` (local); they are scrubbed with `pathScrubber(dir)` before the cut (`failingLines(output, max, scrub)`: "A new caller of it passes `s.scrub`").
- From the project skill `engine-crash-and-signal-tests` (read it whole): "**Cache after the write.** A verdict is cached only once its `startWait`/`endWait` calls return, so a failed write leaves nothing cached and the next ask reads again."; "**Let `startWait`'s `written` decide the line.**"; "**End the open wait when its words change.**"; "A phase that can throw after its `running` write clears `engine` first"; "Ask `await stopped(signal)` ... before anything is called a fault of the setup."
- Tests follow the neighbouring files' size and style; reuse `tests/bin-lib/engine/run-item-harness.js`, `engine-world.js`, `cut-text.js`. Every test's name starts with the AC clause id it covers.
- Shared files with sibling parts: bring the branch up to date with main before merge and keep both parts' additions; take a pinned count or listing from main and add this part's own.

## Review Focus

1. A crash between writing `bases.json` and the event (or between clearing and the cleared event): the next cycle's `syncWaits` writes exactly the missing event, never a second one. Task 5 pins both.
2. A held item in a failing repository carrying `/answer change` beside a later `/answer stop`: the stop is carried out; the change is neither replied to nor consumed. Task 7 pins it.
3. `pulls.branchHead` failing every cycle: said once, the hourly retry still runs. Task 8 pins it.
4. A repository removed from `repositories.json` while failing: its `bases/` folder is removed; its failing entry stays (no event) until it is listed again. Task 8 pins the folder removal.
5. A `bases.json` from a newer release (`v: 2`): read as empty, never overwritten, said once. Task 4 pins it.

---

### Task 1: endWait can append an ending event
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/events.js`
- Test: `tests/bin-lib/engine/events.test.js`

**Interfaces:**
- Produces: `endWait({ dir, scope, now, account, validate, event })`. With `event` given: the open wait is settled as today, then the event is completed once (`completeEvent`), validated, stored on the record as `ending` (one write), appended (by key), and only then the scope removed. A record already holding `ending` appends that stored event (same key) instead of a new one. Without `event` the behaviour is today's. Returns `true` when a wait was ended.

- [ ] **Step 1: Write the failing tests** — "endWait with an event appends it once before the scope goes"; "a record left with ending (a kill after the write) appends the stored event, same key, on the next endWait"; "an ending event that fails validateEvent throws and leaves the wait open".
- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/bin-lib/engine/events.test.js`
Expected: FAIL after Step 1 (no `event` option)
- [ ] **Step 3: Implement** in `endWait`.
- [ ] **Step 4: Run** the same — Expected: PASS.
- [ ] **Step 5: Commit** `git add plugin/bin/lib/engine/events.js tests/bin-lib/engine/events.test.js` then `git commit -m "Let endWait append an ending event — the cleared event of a failing base"`.

### Task 2: Tell an install fault apart; keep every failing line

**Files:**
- Modify: `plugin/bin/lib/engine/test-step.js`
- Modify: `plugin/bin/lib/engine/base-test.js`
- Test: `tests/bin-lib/engine/test-step.test.js`
- Test: `tests/bin-lib/engine/base-test.test.js`

**Interfaces:**
- Produces: `runTest`'s result gains `faultStep: 'install' | 'test' | null`: `'install'` on every fault `installFirst` returns, `'test'` on the test command's own setup faults (launch-error, tree moved, restore failure, no usable outcome, the pre-run checks), `null` when `setupFault` is false. `installStep`'s `stopped` carries it too.
- Produces: `compareWithBase` returns `faultStep` on its `setup` verdict, and on every verdict `all: string[]` (every failing line, `failingLines(r.output, Infinity, s.scrub)`; a cached verdict's `all` is its cached `lines`) and `endedAt` (`s.now()` ms after the run; `null` when it did not run). The cache entry, `lines` and the rest stay as today.
- Plan-authoring check (return-shape widening): grep `tests/` for `deepStrictEqual` over `runTest`/`compareWithBase` results and widen each expected object; never weaken an assertion to `partial`.

- [ ] **Step 1: Write the failing tests** — "AC14.1: a failing install is faultStep install; a test command launch-error is faultStep test; a passed run is faultStep null"; in base-test.test.js "compareWithBase carries faultStep on a setup verdict", "all holds every failing line past the first 3, scrubbed before the cut", "endedAt is the clock after the run; a cached verdict has endedAt null and all equal to its lines".
- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/bin-lib/engine/test-step.test.js tests/bin-lib/engine/base-test.test.js`
Expected: FAIL after Step 1
- [ ] **Step 3: Implement** the fields (set `faultStep` where `installFirst` builds its faults and in `installedAndTested`/`runTest`; never by reading `detail`). Update the stale comment in `compareWithBase` that names "remove an entry".
- [ ] **Step 4: Run** the same — Expected: PASS.
- [ ] **Step 5: Commit** — "Mark which step a Test fault came from and keep every failing base line".

### Task 3: A repository working copy for base runs
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/workspace.js` (new function beside `create`, exported)
- Test: `tests/bin-lib/engine/workspace.test.js` (or the file that tests `create`; follow its git fixture)

**Interfaces:**
- Produces: `baseCopyAt({ exec, github, slug, baseDir, baseRef, commit }) -> { workDir, tree }`. `baseDir` must be `{engine dir}/bases/{owner}-{name}` (assert the parent folder is named `bases`, as `assertItemFolder` does for `items`). It clones `baseRef` into `baseDir/work` with the same hardened clone as `cloneInto` (refactor `cloneInto` to take the asserted folder from its caller rather than copy it) when `work/` is missing or not intact; else fetches `baseRef` (`fetchBase`). Then `detachAt(commit)` and `restoreTree(headTree)`. A copy that cannot be put at `commit` for a reason other than a missing commit is removed (`rmTree`) and cloned again once. A commit not in the repository throws `WorkspaceError('lost', ...)`.

- [ ] **Step 1: Write the failing tests** — "baseCopyAt clones once and reuses the copy, detached at the asked commit with a clean tree"; "a copy left mid-run (an untracked file, an index.lock) is put back by the next call"; "a copy whose .git is broken is removed and cloned again"; "a commit not in the repository throws lost"; "a baseDir not under bases/ is refused".
- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/bin-lib/engine/workspace.test.js`
Expected: FAIL after Step 1
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same — Expected: PASS.
- [ ] **Step 5: Commit** — "Add a repository-level working copy for base runs".

### Task 4: bases.json, the machine facts, the verdict key and the status block

**Files:**
- Create: `plugin/bin/lib/engine/base-state.js`
- Test: `tests/bin-lib/engine/base-state.test.js`

**Interfaces:**
- Produces (pure or file-only; no git, no runs):
  - `readBases(dir, { say }) -> { v: 1, repos }` (empty on missing, unparseable or `v !== 1`; `say` once per process for the latter two).
  - `recordPass(dir, repo, { base, endedAt, command, install, machine })` — writes `lastPass` only when `endedAt` is later than the recorded `at`, or the recorded pass is not comparable.
  - `comparablePass(entry, { command, install })` — the recorded `lastPass` when its `command` and `install` (null for none) equal the card's, else null.
  - `recordFailing(dir, repo, failing)`, `clearFailing(dir, repo)` (sets `failing: null`), `failingOf(dir, repo) -> failing | null`.
  - `machineFacts({ run }) -> { git, system, node }` — `git` parsed from `git --version` (`run('git', ['--version'])`), `null` when unreadable.
  - `testIdOf(line) -> string` — the line up to its failure text: strip a leading `not ok N - ` or `✖ `, a trailing `(12.3ms)` and a trailing `# ...` directive, trim.
  - `verdictKey(failure, lines) -> string` — `failure` plus the sorted, deduplicated `testIdOf` set; `failingCount(lines)` is that set's size.
  - `itemsHeld(dir, repo) -> number` — item folders whose checkpoint reads, names `repo`, and has no `ending` (working, held, waiting or at Accept).
  - `failingBlock(repo, failing, held) -> string[]` and `waitingText(failing)`, `clearedText(base)` (exact lines below).
  - `BASE_RETRY_MS`, `BASES_FILE = 'bases.json'`, `baseDirOf(dir, repo)` (`bases/{owner}-{name}`).
- The block (sha7 = first 7 of the sha; n = `failing.tests` count; held from `itemsHeld`; "1 item keeps its place" in the singular):
  - line 1: `setup · {repo}: main at {sha7} fails {n} tests on this machine`, or for `failure: 'install'` `setup · {repo}: main at {sha7} fails its install step on this machine`.
  - main: `  the last base that passed here, {lp7}, still passes: main changed` / `  the engine starts no visit in this repository · {k} items keep their place, with no question` / `  it tests main again after every merge, and every hour`.
  - machine: `  the last base that passed here, {lp7}, fails the same {n} now: this machine changed, not main` (or `fails {m} now`, m = `lastPassedRun.tests`, when `lastPassedRun.same` is false) / `  differs from the last pass, on {YYYY-MM-DD of lastPass.at}: git A → B · the system X → Y · node V → W` naming only facts that differ, in that order, or `  no recorded fact differs from the last pass, on {date}` / `  the engine starts no visit in this repository until a base passes here · it tries again every hour`.
  - cannot-tell with `lastPassed: null`: `  no base has passed on this machine yet: the engine cannot tell whether main or this machine changed`; with `lastPassed` kept: `  the last base that passed here, {lp7}, could not be run again: the engine cannot tell whether main or this machine changed`; then the main form's last two lines.

- [ ] **Step 1: Write the failing tests** — "AC9.1: the main block prints exactly the four lines" (use the spec's example: repo thn-inc/claude-tweaks, a0f99e6, 11 tests, f3c2d10, 7 items); "AC10.1: the machine block, git and the system differ"; "AC10.2: node shows as node 22.1.0 → 22.2.0 after the system"; "AC10.3: no fact differs"; "AC10.4: fails {n} now without the same"; "AC10.5: with no recorded pass the block is exactly the four lines"; "AC11.1: the install first line"; "AC12.1: itemsHeld counts working, held, waiting and at-Accept checkpoints and not ended or removed ones"; "AC15.1: a pass that ended earlier than the recorded lastPass does not replace it"; "a pass made with another command or install command is not comparable"; "verdictKey ignores order, duplicates and durations"; "Review Focus 5: a v 2 file reads as empty, is not written over, and is said once"; "an unparseable file reads as empty and is said once"; "AC17.1: machineFacts reads git through the run seam and the system as os.release major.minor".
- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/bin-lib/engine/base-state.test.js`
Expected: FAIL (module missing)
- [ ] **Step 3: Implement** these functions.
- [ ] **Step 4: Run** the same and `node --test tests/bin-lib/engine/spawn-scan.test.js` — Expected: PASS.
- [ ] **Step 5: Commit** — "Add bases.json, the machine facts and the failing-base block".

### Task 5: Base runs, the verdict, the wait and the retry
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/base-state.js`
- Test: `tests/bin-lib/engine/base-state.test.js`

**Interfaces:**
- Consumes: Task 1 `endWait({ event })`; Task 2 `runTest` `faultStep`, `failingLines`; Task 3 `baseCopyAt`; Task 4 store and texts.
- Produces:
  - `runBaseAt(ctx, { repo, commit, card }) -> { outcome: 'passed'|'failed'|'interrupted'|'unrunnable', failure: 'tests'|'install'|null, tests: string[], detail, endedAt }`. `ctx = { dir, github, exec, proc, signal, now, scrub, runTestCommand, runInstallCommand, openPackages }`. Puts the repository copy at `commit` (`baseCopyAt`, `baseRef = github.defaultBranch(repo)`), runs `runTest` with `command = baseTest.baselineCommand(card)` and `ctx.itemDir = ctx.outDir = baseDirOf(dir, repo)`. A run failing with `faultStep: 'install'` is `failed`/`install`; any other setup fault, a `WorkspaceError` (lost commit, clone failure) is `unrunnable`; tests use `failingLines(output, Infinity, scrub)`.
  - `judgeFailingBase(ctx, { repo, card, failure, tests }) -> { changed, lastPassed, lastPassedRun, machineThen, machineNow, rejudge }`: no comparable `lastPass` -> cannot-tell, `lastPassed: null`, no run; else `runBaseAt(lastPass.base)`: passed -> main; failed with `failure: 'tests'` -> machine (with `lastPassedRun`, `same` when its `verdictKey` equals main's); failed with `failure: 'install'` or unrunnable -> cannot-tell, `lastPassed` kept (Planning Decisions: a base that passed here and now fails its install fails for a reason other than its own code); interrupted -> cannot-tell, `rejudge: true`. A passing rerun also records `lastPass` (its `endedAt`).
  - `enterFailing(ctx, { repo, card, base, failure, tests, say, sayOnce }) -> { started: boolean }`: `mainHead` is main's head read now (`pulls.branchHead(github, repo, github.defaultBranch(repo))`; a throw is `sayOnce`d and `base` is stored instead). When the repository already fails with the same `verdictKey`, update `base`/`mainHead` only, `started: false`; else judge, `recordFailing` (writes `since`, `mainTestedAt`, `triedAt` = now), then `syncWaits`; when it wrote a new event, `say` each line of `failingBlock`.
  - `syncWaits({ dir, now, account, say })`: for every failing repository, `startWait` at `base:{repo}` with the waiting event; an open wait whose `changed`, `failure` or `failingTests`/test key differs is ended (no event) and the new one started; every open `base:` scope whose repository has no `failing` is ended with the cleared event (`base = lastPass.base`). Returns the repositories whose waiting event was written.
  - `retryFailing(ctx, { repo, card, say, sayOnce }) -> 'idle'|'cleared'|'same'|'changed'|'interrupted'|'unrunnable'`: due when `pulls.branchHead(github, repo, defaultBranch)` is not `failing.mainHead`, or `now - triedAt >= BASE_RETRY_MS`, or `failing.rejudge` (rejudge only, no main run); a `branchHead` throw is `sayOnce`d and the hourly rule decides. Runs main at the head read (or `mainHead`): passed -> `recordPass`, `clearFailing`, `syncWaits` (the cleared event); failed with the same key -> update `base`, `mainHead`, `mainTestedAt`, `triedAt`, keep `changed`; failed otherwise -> judge again, `recordFailing`, `syncWaits`; interrupted -> nothing written; unrunnable -> `triedAt` updated, said once.
  - `sweepCopies(dir, repos)`: removes `bases/{owner}-{name}` of every repository not in `repos`.
- Write order (crash safety): `bases.json` first, then the event, both directions; `syncWaits` repairs either half.

Failure-path table:

| Call | Failure | Next move | Line |
|---|---|---|---|
| `baseCopyAt` | clone/fetch fails, commit lost | `unrunnable` | said once: `{repo}: the base {sha7} could not be run on this machine ({detail})` |
| `runTest` | interrupted (signal) | nothing written; next cycle | none |
| `pulls.branchHead` | GitHub read fails | hourly retry only | said once: `{repo}: main's head could not be read; the base is tried again every hour` |
| `startWait`/`endWait` | write throws | propagate; nothing cached, next cycle repairs | none |

- [ ] **Step 1: Write the failing tests** (fake `runTestCommand`/`runInstallCommand`, a local bare repository as in Task 3's tests): "AC1.1: a rerun of lastPass that passes is changed main, failure tests, lastPassed the recorded pass, every failing line kept"; "AC2.1: a rerun that fails is changed machine"; "AC2.2: no recorded lastPass is cannot-tell with lastPassed null"; "AC3.1: an install failure whose lastPass installs is main, failure install, failingTests 0"; "AC4.1 AC4.2: one waiting event per repository however many enterFailing and same-key retries, and it validates"; "AC7.1: with main unchanged a retry less than an hour after triedAt runs nothing"; "AC7.2: an hour later it runs once"; "AC7.3: after main's head changes it runs once, at the new head"; "AC8.1: a run that passes removes failing, records lastPass at the new base and writes one cleared event that validates"; "AC13.1: an interrupted rerun leaves cannot-tell and rejudge, and the next retry judges again"; "AC13.2: a lastPass commit that cannot be checked out is cannot-tell"; "a rerun of lastPass whose install fails is cannot-tell with lastPassed kept"; "enterFailing sets mainHead to main's head read then; a failed read stores the failing base and is said once"; "a retry failing other tests ends the open wait and writes a new one"; "Review Focus 1: a kill after bases.json and before the event: syncWaits writes it once; a kill after clearFailing and before the cleared event: syncWaits writes cleared once"; "Review Focus 3: branchHead throwing every cycle is said once and the hourly rule still runs"; "AC16.1: a base run leaves an item's working copy branch, commit and tree unchanged".
- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/bin-lib/engine/base-state.test.js`
Expected: FAIL
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same — Expected: PASS.
- [ ] **Step 5: Commit** — "Judge a failing base, keep its wait and retry it after merges and hourly".

### Task 6: The item path starts the repository's state
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/run-item.js` (`testPhase`)
- Test: `tests/bin-lib/engine/run-item-base-compare.test.js`

**Interfaces:**
- Consumes: Task 2 (`c.faultStep`, `c.all`, `c.endedAt`), Task 4 `recordPass`, `machineFacts`, Task 5 `enterFailing`.
- Behaviour: `c.verdict === 'green' && c.ran` -> `recordPass` (base `cp.base`, `endedAt`, the card's baseline command and `tests.install`, `machineFacts({ run: s.exec })`), then the trip as today. `red`, or `setup` with `faultStep === 'install'` -> `put(s, { engine: null, baseRed: { base: cp.base, command }, restarts: ... })` as today, then `enterFailing` (failure `tests` with `c.all`, or `install` with `[]`; `say: s.say`). A `red` read from the cache (`c.cached`) holds at most 3 lines, so first run the base fresh in the repository copy (`runBaseAt` at `cp.base`): failed -> `enterFailing` with its failure and full list; passed -> `recordPass` and the trip (the base passes now, so the failure is the item's); interrupted -> `interruptedMove`; unrunnable -> `waitSetup(s, detail, AFFECTED)`, then `waitSetup(s, 'waits for the failing base of {repo}: see engine status', AFFECTED, { replace: true })` with no suffix. A throw from `enterFailing` clears `engine` first (it is already cleared by the `put`; keep the order). `setup` with any other `faultStep` keeps today's `waitSetup(s, c.detail, AFFECTED)` and starts no state. No `base-tests.json` remove instruction is printed anywhere.

- [ ] **Step 1: Write the failing tests** (update the existing red-base tests that pin the old suffix): "AC1.2: an item whose tests fail on a failing base with a passing lastPass rerun: roundTrips unchanged, no sent-back event, bases.json failing main"; "AC2.3: the same with a failing rerun is machine; with no lastPass cannot-tell"; "AC3.2: a base whose install fails starts the state with failure install"; "AC14.2: a setup verdict whose faultStep is test keeps the per-item wait and bases.json has no failing entry"; "the item's wait text is the failing-base text and no printed line says remove that entry"; "a green base run records lastPass"; "a cached red starts the state with every failing line from a fresh run in the repository copy"; "a cached red whose fresh run passes takes the trip and records lastPass"; "a throw out of enterFailing clears engine, so the next process counts no restart".
- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/bin-lib/engine/run-item-base-compare.test.js`
Expected: FAIL after Step 1
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same plus `node --test tests/bin-lib/engine/run-item-update-from-main.test.js tests/bin-lib/engine/run-item-base-kills.test.js` — Expected: PASS.
- [ ] **Step 5: Commit** — "Start the repository's failing-base state from the Test step".

### Task 7: No step while the base fails; only stop and accept are carried out
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/run-item.js` (`drive`)
- Modify: `plugin/bin/lib/engine/answers.js` (`carry`)
- Modify: `plugin/bin/lib/engine/accept.js` (its answer read)
- Modify: `plugin/bin/engine.js` (`once`)
- Test: `tests/bin-lib/engine/run-item.test.js`
- Test: `tests/bin-lib/engine/engine-cli.test.js`
- Test: the accept test file for the Accept case (`tests/bin-lib/engine/accept*.test.js`, whichever tests the Accept answer read)

**Interfaces:**
- Consumes: Task 4 `failingOf`.
- Behaviour in `drive`, right after `beforeStep` (pause, grant, an unfinished `ending`), when `failingOf(s.dir, s.slug)` is set: a held item -> `answers.carry(s, cp, { ..., only: ['stop'] })`; an item at Accept (`merge.phaseOfMerge(cp) === 'accept'`) -> its Accept step with `only: ['accept', 'stop']`; anything else (no deputy resume, no withdraw, no hand action, no phase) -> `{ end: 'waiting', reason: 'setup', cause: 'base-failed', text, taken: true }` with `s.say("waiting (setup): " + text)` unless `s.deps.quietWaits`, and no event, no checkpoint write. A step already running finishes as today (the check is at step entry).
- `only` in `carry`/Accept: the newest answer whose word is in `only` is carried out as today, its replies included; with none, return as with no answer, post no reply (not even not-admin/edited/unusable ones) and leave `lastAnswer` unchanged, so the waiting words are read once a base passes.
- `engine once #N`: when `numbers.length` and `failingOf(dir, slug)`, print `engine once: the base of {slug} fails on this machine (main at {sha7}); the engine starts no visit there until a base passes · see engine status` and return 0 before the lock or the hand-over.

- [ ] **Step 1: Write the failing tests**: "AC5.1: a failing repository: no worker launched, no Test run, no comment posted, no held event, for an item at Build, at Test, at Merge and at Accept"; "AC5.2: an item of another repository goes on as before"; "AC6.1: an /answer accept at Accept and an /answer stop on a held item are carried out with no worker and no test run"; "AC6.2: an /answer change and an /answer merge are left in their comments and the item does not move"; "AC6.3: they are carried out in the first cycle after a base passes"; "Review Focus 2: a change then a stop: the stop is carried out, the change gets no reply"; "engine once #N in a failing repository prints the line and does nothing".
- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/bin-lib/engine/run-item.test.js tests/bin-lib/engine/engine-cli.test.js`
Expected: FAIL after Step 1
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same — Expected: PASS.
- [ ] **Step 5: Commit** — "Start no step in a repository whose base fails; carry out only stop and accept".

### Task 8: The loop admits nothing there, retries the base and prints the block once
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/loop.js` (`runLoop`)
- Test: `tests/bin-lib/engine/loop.test.js`

**Interfaces:**
- Consumes: Task 5 `retryFailing`, `syncWaits`, `sweepCopies`; Task 4 `failingOf`, `failingBlock`, `itemsHeld`.
- Behaviour, each unpaused cycle after `listPass`: `sweepCopies(dir, list.repos)` when `list.repos` is read; `syncWaits` (print `failingBlock` once for each repository it wrote a waiting event for, through `sayScrub`); for each failing repository on `list.repos` not in this pass's `skip` (no usable token), whatever `gateMay` says (a base run is not a visit; Planning Decisions), read its card (`check.readCard`; a refusal is said once and skips the retry) and `await retryFailing` with a signal wired as `askOldCheck` wires one (a signal returns its code). The picker gets `may: (repo) => mayTake(repo) && !failingOf(dir, repo)` (no admit); `engineMain`'s `loop.may` stays `mayTake`, so held items still get their turn for `stop`/`accept` (Task 7).

- [ ] **Step 1: Write the failing tests**: "AC5.3: a cycle over a failing repository admits no item and launches nothing"; "AC7.4: the loop runs the base once after a merge to main and once after an hour, and not between"; "AC8.2: once a base passes, the next cycle moves the held items on (an item with baseRed brings main in through updateFromMain)"; "the block is printed once when the state starts, not every cycle"; "Review Focus 4: a repository taken off repositories.json loses its bases/ folder"; "a failing repository the take gate refuses is still retried; no repository is retried while the engine is paused"; "a signal during the base retry returns its code and releases the lock".
- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/bin-lib/engine/loop.test.js`
Expected: FAIL after Step 1
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same — Expected: PASS.
- [ ] **Step 5: Commit** — "Retry a failing base from the loop and admit nothing in its repository".

### Task 9: engine status prints the block

**Files:**
- Modify: `plugin/bin/lib/engine/status.js` (`statusLines`)
- Test: `tests/bin-lib/engine/status.test.js`

**Interfaces:**
- Consumes: Task 4 `readBases`, `failingBlock`, `itemsHeld`.
- Behaviour: in the floor, a `waiting.json` entry whose scope starts `base:` is not printed as a `setup:` line; instead each failing repository of `bases.json` prints its `failingBlock` lines in its place (sorted by repository). Reads only; writes nothing.

- [ ] **Step 1: Write the failing tests**: "AC9.2: engine status with a failing state where main changed prints exactly the walk 4b lines"; "AC10.6: where the machine changed it prints the machine block"; "AC11.2: the install first line"; "AC12.2: the count is the items held in that repository, not ended or removed ones"; "status writes nothing".
- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/bin-lib/engine/status.test.js`
Expected: FAIL after Step 1
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same — Expected: PASS.
- [ ] **Step 5: Commit** — "Show the failing-base block in engine status".

### Task 10: Documents, and the whole engine suite

**Files:**
- Modify: `docs/engine-files.md`
- Modify: `docs/journeys/wait-on-a-red-base-instead-of-a-trip-6572.md`

What changes: `docs/engine-files.md` gets rows for `bases.json` and `bases/{owner}-{name}/work/`; the `base-tests.json` and `waiting.json` rows lose any "remove that entry" wording and name the `base:` scope); the journey is rewritten to the repository-level wait, the new item text, and no remove instruction.

- Test: `tests/bin-lib/engine/engine-files-doc.test.js`

Waived plugin/engine/process.json: a scored file; this part changes no value in it (the hour is `BASE_RETRY_MS` in code), Global Constraints.
Waived plugin/bin/lib/engine/sandbox.js: read only, for the macOS-only fact behind `os.release()` (Task 4's machineFacts).

Reviewed by the scope-keyword sweep, no change: `plugin/bin/lib/engine/shapes.js`, `plugin/engine/examples/events.jsonl`, `plugin/bin/lib/engine/base-failed-marker.js`, `plugin/bin/lib/dispatch/engine-small.js`, `plugin/skills/dispatch/queue-pull-notes.md` and their tests (#6998/#6999's event shape and marker, consumed as they are); `plugin/bin/lib/engine/door.js`, `checkpoint.js`, `merge.js`, `tools/engine-replay-score/score-item.js` and their tests (they name `baseRed` or the base cache, whose meaning is unchanged); `docs/journeys/answer-the-end-of-the-engine-period-6395.md`, `change-an-engine-file-shape-6382.md`, `run-one-named-item-with-engine-once-6384.md`, `docs/plugin-structure.md`, `docs/skill-graph.md`, the slice-4 storyboard and the door plan (historical or descriptive; Step 2's sweep re-checks any that says "remove that entry").

- [ ] **Step 1:** Add the rows; run `node --test tests/bin-lib/engine/engine-files-doc.test.js` — Expected: PASS (extend the test when it pins a listing).
- [ ] **Step 2: Sweep** — `git grep -n -i -e 'remove that entry' -e 'base-tests.json' -- plugin docs tests`: every hit either describes the cache as kept or is changed; list each in the commit message.
- [ ] **Step 3: Run the whole engine suite** — run `npm test -- tests/bin-lib/engine` redirected to a file; Expected: exit 0. "AC17.2: spawn-scan.test.js stays green" is part of it.
Waived AC18.1: not a test of its own; Task 10 Step 3 runs the whole engine suite and its exit code is the evidence.

- [ ] **Step 4: Commit** — "Document bases.json and the repository-level wait".
