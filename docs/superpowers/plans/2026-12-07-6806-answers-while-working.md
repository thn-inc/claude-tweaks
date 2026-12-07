# Read answers while a worker runs — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The engine reads `/answer` comments every 30 seconds, also while a worker or test command runs another item, carries out what needs no worker at once, and records the pickup in optional fields of the `decided` event.

**Architecture:** A new module `plugin/bin/lib/engine/answer-read.js` is a short second flow driven by an unref'd interval inside `workLoop`. It asks `answerWaits`, then runs `runItem` for the item with a `beforeStep` that stops the turn outside `checkpoint.READ_PHASES`. `workLoop` owns `current` and awaits `read.settle()` so the main flow and the read never run the same item. The `decided` event gains `answer`, `answeredAt`, `behind`, `mainMoved`.

**Tech Stack:** Node 18+ CommonJS, `node --test`.

**Spec:** record #6806 (spec body composed for the record; its Acceptance Criteria are cited below as AC1-AC19).

## Global Constraints

- `ANSWER_READ_MS = 30 * 1000`, `READ_BUDGET_MS = 10 * 1000`; `workLoop` uses `deps.answerReadMs` when given.
- `READ_PHASES` is exactly `['route', 'open', 'ci', 'facts', 'land', 'clean-up', 'accept']`, a frozen array exported by `plugin/bin/lib/engine/checkpoint.js`. Any other `phaseOf` value, including `unknown` and any added later, stops the read's turn.
- No new event kind; `docs/engine-files.md` keeps "twelve event kinds".
- The read never starts a worker or a test command, never writes `current`, never asks `loop.cooling`, never changes `plugin/bin/lib/engine/worker.js`, and the one-minute sleep in `plugin/bin/engine.js` stays.
- Read nothing while the pause file exists.
- The read keeps no list of words; every word in `WORDS` that the question offers is carried out.
- Only when `plugin/bin/lib/engine/word.js` (#6807) exists on main at build time is anything of it touched (Task 5).
- Commit message style: `{Verb} {what} — {detail}`; every commit says `refs #6806`.

## Review Focus

1. A tick that fires while the main flow is between `settle()` and `runItem` for the same item (AC14a). Test in Task 4.
2. A comment whose `createdAt` is null: `answer` without `answeredAt` (AC9). Test in Task 2.
3. A 403/429 read: back-off of 1, 2, 4, 8 ticks, ended by the first fully successful tick (AC16). Test in Task 3.
4. A throw that is not `GithubError`/`NoCredentialError` ends the read for the rest of that `workLoop` while the main flow goes on (AC16). Test in Task 3.
5. A phase added to `phaseOf` later is outside `READ_PHASES` (AC12). Test in Task 1.

## Probed premise

The spec's assumption that the fake worker in `tests/bin-lib/engine/engine-world.js` can be held open is confirmed: `w.launch` awaits `b.act(...)` of a queued behavior, so a queued `{ act: () => promise }` holds a worker until the test resolves the promise (and `hang: true` holds it forever). No extra launcher is needed; `pausingLauncher` in `tests/bin-lib/engine/pause.test.js` is only a precedent for handing in a custom `launchWorker`. For AC3 queue an `act` that awaits a real child process.

## Plan-authoring checks run

- Return-shape widening: `decidedEvent` (`plugin/bin/lib/engine/answers.js`) gains an optional third argument and `FIELD_TYPES.event` gains four optional keys. Grep hits for hard-coded `decided` literals: `tests/bin-lib/engine/accept-take-out.test.js` (one literal near line 691), `tests/bin-lib/engine/accept-keep-streams.test.js` (one near line 43) and `tests/bin-lib/station-events/emit.test.js`. All three build events by hand and do not call the widened function, so none is defanged. Task 2 Step 5 still greps `tests/bin-lib/engine` for `deepStrictEqual` on engine-written `decided` events and updates any that now carry `answer`. No prose cites a count of `decided` fields.
- The prose-only checks (text reorders, verbatim `gh`/`jq` commands, skill-prose ordering) do not apply: no task reorders skill text or dictates such a command.

## File Structure

- Create `plugin/bin/lib/engine/answer-read.js` — the read: selection, gate, turn, back-off, results.
- Modify `plugin/bin/lib/engine/checkpoint.js` (export `READ_PHASES`), `plugin/bin/lib/engine/shapes.js`, `plugin/bin/lib/engine/answers.js`, `plugin/bin/lib/engine/accept.js`, `plugin/bin/lib/engine/take-out.js`, `plugin/bin/engine.js`.
- Modify docs: `docs/engine-files.md`, `docs/plugin-structure.md`.
- Tests: create `tests/bin-lib/engine/answer-read.test.js`, `tests/bin-lib/engine/read-phases.test.js` and `tests/bin-lib/engine/decided-pickup.test.js`; the new tests live in files their task creates, so each task's Step 2 command fails on the base commit (a new test added to an existing file would not fail a whole-file run on a tree where the test does not exist yet). Existing test files are touched only where a changed assertion needs it.

---

### Task 1: `READ_PHASES`

**Files:**
- Modify: `plugin/bin/lib/engine/checkpoint.js` (beside `phaseOf`, near lines 204-222)
- Test: `tests/bin-lib/engine/read-phases.test.js` (create)
- Waived `tests/bin-lib/engine/checkpoint.test.js`: the spec asks for its additions, but Step 1's tests go in the new `read-phases.test.js` so that Step 2 fails before `READ_PHASES` exists; Step 4 runs `checkpoint.test.js` to prove no existing `phaseOf` assertion moved.

**Interfaces:**
- Produces: `checkpoint.READ_PHASES: readonly string[]`.

- [ ] **Step 1: Write the failing tests.** `test('AC12.1: READ_PHASES is exactly the phases that start no worker', …)`: `assert.deepStrictEqual([...READ_PHASES], ['route','open','ci','facts','land','clean-up','accept'])` and `assert.ok(Object.isFrozen(READ_PHASES))`. `test('AC12.2: every phaseOf value outside READ_PHASES is a known worker phase', …)`: for every step in `shapes.STEPS`, build a checkpoint with `try` at and above the count of `ends`, and with `reviewed` true and false at `review · read`, and assert every `phaseOf` value outside `READ_PHASES` is one of `workspace`, `implement`, `checks`, `test`, `review`, `unknown`.
- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/bin-lib/engine/read-phases.test.js`
Expected: FAIL (the new file imports `READ_PHASES`, which `checkpoint.js` does not export yet; every test in it fails).
- [ ] **Step 3: Export `READ_PHASES`** as `Object.freeze([...])` from `checkpoint.js` next to `phaseOf`.
- [ ] **Step 4: Run** the same command and `node --test tests/bin-lib/engine/checkpoint.test.js` — expected PASS. If the test finds a `phaseOf` value outside both lists, stop and report it; do not widen the allowlist.
- [ ] **Step 5: Commit** `Add READ_PHASES — the phases the half-minute read may run (refs #6806)`.

### Task 2: The pickup fields on `decided`

**Files:**
- Modify: `plugin/bin/lib/engine/shapes.js` (`FIELD_TYPES.event`, `validateEvent`; the checkpoint's optional `pickup` key and its validation)
- Modify: `plugin/bin/lib/engine/answers.js` (`finishDecided` line 367; `decidedEvent` line 192; `carry` stop at 249/418; `carryMerge` 302-342; `carryChange` 344-362; `handAction` 257-294)
- Modify: `plugin/bin/lib/engine/accept.js` (lines 272, 333)
- Modify: `plugin/bin/lib/engine/take-out.js` (`cutRevert`, lines 160-202)
- Modify: `docs/engine-files.md` (event list near lines 56-70; the checkpoint's additive keys and `takeOut` at line 131)
- Test: `tests/bin-lib/engine/decided-pickup.test.js` (create; holds every new test of this task, built on the fixtures `shapes.test.js`, `answers.test.js` and `accept-take-out.test.js` already use)
- Modify: `tests/bin-lib/engine/answers.test.js` (Step 5 only: an existing assertion on an engine-written `decided` event that now carries `answer`/`answeredAt`)
- Modify: `tests/bin-lib/engine/accept-take-out.test.js` (Step 5 only: the same, for Accept and take-out)
- Waived `tests/bin-lib/engine/shapes.test.js`: the `validateEvent` cases go in `decided-pickup.test.js`; nothing in `shapes.test.js` changes unless Step 5 finds an assertion on the event field list.

**Interfaces:**
- Produces: `decidedEvent(where, decision, extra = {})` returning `{ kind: 'decided', ...where, decision, by: 'maintainer', ...extra }`; `answers.pickupOf(s, c) -> { answer: c.id, answeredAt?: c.createdAt }` (`answeredAt` only when `createdAt` is a string); `checkpoint.takeOut.answeredAt?: string`; checkpoint key `pickup?: { answer: integer, answeredAt?: string }`, additive and optional like `takeOut`, validated in `shapes.js`.
- `pickup` key: `carryChange` (both files) adds `pickup: pickupOf(s, c)` to the `tripBack` patch (beside `lastAnswer`), before the trip back, so a kill between the trip and the `decided` move loses nothing; `answers.finishDecided(s, cp)` spreads `cp.pickup` onto the `decided` event it writes after a kill, and the `decided` move clears `pickup` together with `question`. So every `decided` event written for an `/answer` comment carries `answer`/`answeredAt`, the post-kill one included.
- `behind`: put on the event when `s.deps.behind` is set and, for the checkpoint read after `tripBack` (`{ ...checkpoint.readCheckpoint(s.itemDir), question: null }`, or the checkpoint `tripBack` returns), the item is not held and its `phaseOf` is outside `READ_PHASES`. The `cp` that `carryChange` was given is stale at that point (still `held` in `answers.js`, still at `accept` in `accept.js`) and must not be used. Applied in `carryChange` of `answers.js` (move at line 361) and of `accept.js` (line 333); not in `carryMerge`'s conflict move.
- `mainMoved: true` on the two `carryMerge` moves that follow `bringUpToDate` (lines 333 and 339), never on line 311.

- [ ] **Step 1: Write failing tests**, each named by its clause id:
  - in `decided-pickup.test.js`, the `validateEvent` cases: `AC11.1: validateEvent accepts a decided event with answer 42, answeredAt '2026-12-07T21:14:05Z', behind 'o/r#7' and mainMoved true`; `AC11.2: validateEvent rejects answer '42', answeredAt 'yesterday', behind 7 and mainMoved 'yes', one error each`; `AC11.3: a decided event without the four fields validates exactly as before`.
  - in the same file, the `answers.js` cases: `AC9.1: carry's stop, change and merge write answer equal to the comment id and answeredAt equal to its createdAt`; `AC9.2: a comment whose createdAt is null gives answer and no answeredAt`; `AC9.3 (handAction): a hand action writes neither answer nor answeredAt`; `AC10.1: a merge answer after bringUpToDate, on the update path and on the conflict path, writes mainMoved true`; `AC10.2: a merge answer with main not moved writes no mainMoved`; `AC8.1: a change carried with no deps.behind writes no behind`; `carryChange with deps.behind set writes behind '{owner}/{repo}#{N}' on the decided event once the trip back has written a Build checkpoint` (run for both `answers.js` and `accept.js`); `AC9.1 (after a kill): with a checkpoint that has question set, no hold and the pickup key, finishDecided writes a decided event carrying answer and answeredAt`.
  - in the same file, the Accept and take-out cases: `AC9.1 (accept side): waitingPass's accept and change and cutRevert's take-out carry answer and answeredAt, take-out through takeOut.answeredAt copied to the event`; `AC9.3 (carryVerdict): carryVerdict with byLabel true carries neither field`.
- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/bin-lib/engine/decided-pickup.test.js`
Expected: FAIL (the new tests assert fields and exports that do not exist yet).
- [ ] **Step 3: Implement** the signatures above. `FIELD_TYPES.event` gains `answer: ['integer']`, `answeredAt: ['string']`, `behind: ['string']`, `mainMoved: ['boolean']`; `validateEvent` adds `timeErrors(event, ['answeredAt'])`. Export `pickupOf` from `answers.js`. Both `carryChange` functions record `pickup` in the trip-back patch and compute `behind` from the checkpoint read after `tripBack`, as the Interfaces block says; `finishDecided` copies `cp.pickup`.
- [ ] **Step 4: Document** in `docs/engine-files.md`: the four optional `decided` fields; that `answer` absent means a hand action, a verdict label or an older engine; that `at` is the time the answer took effect (for take-out, the revert pull request's opening); that `behind` is a fact about the moment of pickup only; `takeOut.answeredAt`, and the checkpoint's `pickup` key (kept until the `decided` move writes the event, so a kill loses neither field). Do not change "twelve event kinds".
- [ ] **Step 5: Run** `node --test tests/bin-lib/engine/decided-pickup.test.js`, then grep `tests/bin-lib/engine` for `'decided'` and run each file that asserts on an engine-written `decided`; update any `deepStrictEqual` that now sees `answer`/`answeredAt`. Expected PASS.
- [ ] **Step 6: Commit** `Record the pickup on the decided event — answer, answeredAt, behind, mainMoved (refs #6806)`.

### Task 3: `answer-read.js`

**Review risk:** high — concurrency and retries (a read in flight, a 1/2/4/8 tick back-off) and decision logic (the phase gate on computed checkpoint state).

**Files:**
- Create: `plugin/bin/lib/engine/answer-read.js`
- Test: `tests/bin-lib/engine/answer-read.test.js` (unit-level cases: AC1.1, AC12.3, AC14.5, AC16.1-AC16.4, AC17.1, the gate and the selection; engine-level cases are Task 4)
- Waived `plugin/bin/lib/engine/loop.js`: read only, by Step 3, which calls the turn's `loop.may(repo)` gate and never `loop.cooling`; the loop's `POLL_MS` nap and `runLoop` stay as they are.
- Waived `plugin/bin/lib/engine/merge.js`: read only, by Step 3's gate, which relies on the Merge station starting no worker (its header comment); nothing in it changes.
- Waived `plugin/bin/lib/engine/worker.js`: not changed; the silence limit and child supervision stay as they are, per Global Constraints.

**Interfaces:**
- Consumes: `checkpoint.READ_PHASES`, `checkpoint.phaseOf`, `answers.answerWaits(github, slug, number, cp)`, `pause.readPause(dir)`, `GithubError` (`plugin/bin/lib/engine/claim.js`), `NoCredentialError`.
- Produces: `ANSWER_READ_MS`, `READ_BUDGET_MS`, `makeAnswerRead({ dir, deps, out, signal, loop, githubFor, runItemFor, getCurrent, settled, beforeStep }) -> { tick(): void, settle(): Promise<Array<{ item, result }>> }`. `settle()` resolves when the read in flight (if any) has returned, giving each result once.

- [ ] **Step 1: Write failing tests** (fake `githubFor`, fake clock `deps.now`, fake `runItemFor`), each named by its clause id:
  - `AC1.1: answer-read exports ANSWER_READ_MS 30000 and READ_BUDGET_MS 10000` (the `deps.answerReadMs` half is proved in Task 4 by every engine-world test passing `answerReadMs: 20`).
  - `AC17.1: with a clock moving 6 seconds per item read and five held items, one tick reads two and the next starts at the third`; order is folder-name order, starting after the last item read.
  - Selection skips items in `settled`, equal to `getCurrent()`, not held-or-Accept with a pending `question`, or in a repository `loop.may` refuses; nothing is read while the pause file exists.
  - `AC14.5: a tick that comes while a read is in flight starts no second read`.
  - `AC16.1: a GithubError 403 then 500 on B's comment read writes no event, comment or checkpoint, prints one line for B naming the failure once while its text stays the same, and reads the next item in the same tick only for a status other than 403 and 429`.
  - `AC16.2: after a tick that ended on 403 or 429 the next tick is skipped, then two, then four, up to eight`.
  - `AC16.3: the first tick whose reads all succeed ends the back-off`.
  - `AC16.4: a throw that is not GithubError or NoCredentialError is printed once and ends the read for the rest of that workLoop`.
  - AC16.5 is the engine-level case in Task 4: the main flow goes on and reads answers between jobs as today.
  - `AC12.3: the read's gate stops a turn on a checkpoint whose phase is unknown`. The turn's `beforeStep` asks the main one first, then goes on only when the checkpoint is held, has an `ending`, or `phaseOf` is in `READ_PHASES`; otherwise returns `{ end: 'behind', behind, text }`, writes no event, and prints `{slug}#{n}: answer carried out; waits for {Station} behind {key}` once (the AC6.4 test matches `waits for Build behind` and the other item's key against this line) (`{Station}`: Build for `workspace`/`implement`/`checks`, Test for `test`, Review for `review`/`unknown`).
- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/bin-lib/engine/answer-read.test.js`
Expected: FAIL (module missing).
- [ ] **Step 3: Implement `makeAnswerRead`.** Call `answerWaits` before `runItemFor`; the turn's deps are the main flow's except no `between`, `quietWaits: true`, `behind: getCurrent()` and the stopping `beforeStep`. The budget is measured by `deps.now` from the tick's start. Do not ask `loop.cooling`.
- [ ] **Step 4: Run** the file — expected PASS. Add one case: a `runItemFor` that throws is caught inside the read (printed once, read turned off, as AC16.4 says), and one that returns a fault result has it handed out by `settle()` for Task 4 to book.
- [ ] **Step 5: Commit** `Add the half-minute answer read (refs #6806)`.

### Task 4: Wire into `workLoop` and prove it in the engine world

**Review risk:** high — concurrency (shared mutable state `current`; async ordering of `settle()`, booking, `nextItem()` and `runItem` with no await between; the interval cleared on every return).

**Files:**
- Modify: `plugin/bin/engine.js` (`workLoop`, header comment at lines 22-26)
- Test: `tests/bin-lib/engine/answer-read-engine.test.js` (create; the engine-level cases, so Step 2 fails until `workLoop` is wired even though Task 3's file passes)
- Waived `tests/bin-lib/engine/engine-world.js`: read only, by Step 1, for its fake worker (`w.launch`'s queued `act` hook) and fake GitHub; the held-open launcher needs no change to it.
- Waived `tests/bin-lib/engine/pause.test.js`: read only, by Step 1, as the precedent for a `pausePollMs`-style test seam and a custom `launchWorker`; nothing in it changes.

**Interfaces:**
- Consumes: `makeAnswerRead` from Task 3.
- Produces: `workLoop` starts one `setInterval(read.tick, deps.answerReadMs || ANSWER_READ_MS)`, unref'd, cleared on every return; owns `current`; awaits `read.settle()` before every return.

- [ ] **Step 1: Write failing tests** in the engine world (hold A's worker with a queued `{ act: () => promise }`; `answerReadMs: 20`), each named by its clause id:
  - `AC2.1: through engine.run(['once', '#A']) A's fake Build worker stays running until the test releases it`; `AC2.2: B is held at Merge (no-merge-grant) with an admin's /answer merge on its issue`; `AC2.3: B's decided merge event and B's land (mergeCommit set) are written before A's worker is released, and launchWorker was called once (A's)`.
  - `AC3.1: with A's launchWorker awaiting a real child process (spawn of node -e "setTimeout(() => {}, 2000)"), B's decided event is written before the child exits`.
  - `AC4.1: under runLoop, with the fixtures loop.test.js uses, an /answer merge on held B is carried out before A's Build worker ends`; `AC4.2: with the gate holding B's repository back, B's comments are not read and nothing is carried out for B`.
  - `AC5.1: B held with /answer stop writes decided (stop) and stopped`; `AC5.2: B at Accept with /answer accept writes decided (accept) and its folder is removed`; `AC5.3: B at Accept with /answer take-out <note> opens the revert pull request and writes decided (take-out)`; `AC5.4: each happens before A's worker is released and none calls launchWorker or runTestCommand for B`.
  - `AC6.1: B held at Build with /answer change <note> writes decided (change) before A's worker is released, carrying behind '{owner}/{repo}#{A}'`; `AC6.2: launchWorker is not called for B until A's runItem has returned`; `AC6.3: B's Build worker then starts in the same engine once run`; `AC6.4: the terminal shows exactly one line for B containing 'waits for Build behind' and A's key`.
  - `AC7.1: B held at Merge with /answer merge, main moved and a conflicting branch, writes decided (merge, mainMoved true, no behind) and sent-back (conflict)`; `AC7.2: the read's turn on B stops at Build`; `AC7.3: launchWorker is not called for B until A's runItem has returned`.
  - `AC13.1: with the pause file present while A's worker runs, the fake GitHub records no comment read for B and nothing is carried out for B until the pause ends`.
  - `AC14.1: the exclusion rule holds` (the group of the next three); `AC14.2: with B's carry made slow by the fake GitHub, A's runItem returning in the middle of it leads to no main-flow runItem for B until the read's turn on B has returned`; `AC14.3: with A waiting for CI (engine once sleeping its minute) and B held with /answer merge, a tick reads B during the sleep`; `AC14.4: when the sleep ends, runItem is called for B exactly once in the whole run and B has exactly one decided event`.
  - `a read turn that faults: B's turn ends faulted, B goes to settled, workLoop's failed is true, and the main flow goes on with A`.
  - `AC15.1: with no answer on any held item, a worker run of A lasting five answerReadMs periods leads to at least two comment reads of B and to no new comment, event or checkpoint write for B`.
  - `AC16.5: after the read is turned off by a non-GithubError throw, the main flow goes on and reads answers between jobs as today`.
- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/bin-lib/engine/answer-read-engine.test.js`
Expected: FAIL (no read runs while A's worker is held, so every decided-before-release assertion fails).
- [ ] **Step 3: Implement in `workLoop`.** Per pass, in this order and with no `await` between the first and the last: `await read.settle()`, book each result as `workLoop` books the main flow's (`merged`, `stopped`, `accepted` to `settled`; `waiting` with a reason in `STAY_UP` to `waiting`; `held` to `asked`; `behind` adds nothing; a result with `stop` handled as the main flow handles its own; and every other `runItem` end of the read's turn: `faulted` and `refused` go to `settled` with `failed = true`, `paused` and `interrupted` add nothing (the main flow's own pause check returns on its next pass), `waiting` with reason `queued` goes to `queued`), `nextItem()`, set `current` to the item's key, call `runItem`; set `current = null` right after it returns. Await `settle()` before each return. Update the header to say answers are read every half minute, also while a worker runs.
- [ ] **Step 4: Run** `node --test tests/bin-lib/engine/answer-read-engine.test.js` and `node --test tests/bin-lib/engine/once.test.js tests/bin-lib/engine/loop.test.js tests/bin-lib/engine/pause.test.js` — expected PASS.
- [ ] **Step 5: Commit** `Read answers every half minute while a worker runs (refs #6806)`.

### Task 5: Docs and the word

**Files:**
- Modify: `docs/plugin-structure.md` (list `answer-read.js` under `plugin/bin/lib/engine/`; in the `engine once` line change "once a minute while the process stays up for another item" to "every half minute, also while a worker runs")
- Waived `plugin/bin/lib/engine/word.js`: absent from main at plan time (#6807 adds it); when it exists at build time, Step 2 below edits it (`KNOWS` entry `{ name: 'answers-while-working' }`, or the pinned list of names).
- Waived `tests/bin-lib/engine/word.test.js`: absent from main at plan time (#6807 adds it); when it exists at build time, Step 2 below edits it (`KNOWS` entry `{ name: 'answers-while-working' }`, or the pinned list of names).
- Modify: `plugin/bin/engine.js` (only when `plugin/bin/lib/engine/word.js` exists at build time: under `engine run` only, each tick calls `sayWord({ dir, now, account, first: false })` before it reads any item)
- Test: `tests/bin-lib/engine/answer-read.test.js`

- [ ] **Step 1: Write the failing checks**, named by clause id. `AC18.1`: `git grep -F "once a minute while the process is up for another item" -- plugin/bin/engine.js` and `git grep -F "once a minute while the process stays up for another item" -- docs/plugin-structure.md` print nothing. When `word.js` exists: `AC19.1: under engine run with a fake clock, a worker turn of A lasting 150 s with the default ANSWER_READ_MS leaves at least two word events, and KNOWS holds { name: 'answers-while-working' }`; `AC19.2: under engine once no tick calls sayWord`. When it does not exist: `Waived AC19.1: conditional on word.js (#6807) being on main; #6807 adds both` and `Waived AC19.2: same reason`.
- [ ] **Step 2: Edit** the docs (and the word wiring when `word.js` exists; otherwise leave it to #6807, which adds both).
- [ ] **Step 3: Run** the AC18 greps (no output) and `node --test tests/bin-lib/engine/answer-read.test.js` (plus `word.test.js` when present) — expected PASS.
- [ ] **Step 4: Prove the new tests go red:** in a scratch copy, not the worktree, revert one source change at a time and confirm a test fails for each of Tasks 1-4.
- [ ] **Step 5: Run the affected engine suites** `node --test tests/bin-lib/engine/*.test.js`, redirected to a scratch file, and read its tail; the full-suite verdict comes from PR CI.
- [ ] **Step 6: Commit** `Document the half-minute read (refs #6806)`.

## Spec coverage

| Clauses | Task |
|---|---|
| AC1.1, AC12.3, AC14.5, AC16.1-AC16.4, AC17.1 | Task 3 |
| AC2.1-AC2.3, AC3.1, AC4.1-AC4.2, AC5.1-AC5.4, AC6.1-AC6.4, AC7.1-AC7.3, AC13.1, AC14.1-AC14.4, AC15.1, AC16.5 | Task 4 |
| AC8.1, AC9.1-AC9.3, AC10.1-AC10.2, AC11.1-AC11.3 | Task 2 |
| AC12.1, AC12.2 | Task 1 |
| AC18.1, AC19.1, AC19.2 | Task 5 |

Each deliverable of the spec lands in the task named for it: `READ_PHASES` Task 1, the `decided` fields with `shapes.js` and `docs/engine-files.md` Task 2, `answer-read.js` Task 3, `workLoop` Task 4, the header text, `docs/plugin-structure.md` and the word Task 5.
