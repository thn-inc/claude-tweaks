# One task a visit (#7023) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a checked plan on the engine's medium route one task a visit: a fresh `build.task` worker per task, a per-task Test, per-task and per-item trips back, a split (or a give-back as large) instead of a second launch after a context ceiling, a medium-route hold at Test, a `stop` that removes the engine's branch, a task line in `engine status`, and the same station replayed by the score tool under `--route medium`.

**Architecture:** `task.js` (new) assembles a task visit's input with a byte-identical shared prefix (brief, admit's conventions, the item's body, the raw bytes of `plan.json`) followed by the task's own part, sizes it on `build.task` and launches it. `run-item.js` gains the medium build phases (`task`, `task-checks`, `task-test`, `whole-test`) that reuse Build's machinery (`startWorker`, `afterWorker`, `establish`, `checksPhase`'s checks, `commit`, `runTest`) and keep their state in an additive checkpoint key `tasks`. Holds reuse `item-state.hold` and `holds.ask`, which gain an optional title and per-answer effect text.

**Tech Stack:** Node 18+ CommonJS, `node --test`; no new dependencies.

**Spec:** `.claude-tweaks/pipelines/2026-12-14T100426-spec-7023/work/7023-spec.md` (record #7023). Storyboard: `docs/superpowers/specs/2026-12-10-factory-v7-slice-4-the-full-route/storyboard.md`, walk 1.

**Stacked on #7022 (PR #7149, branch `worktree-flow-record-7022`).** That part provides `plugin/bin/lib/engine/plan-check.js`: `splitTask(s, cp, n)` returns `{ kind: 'give-back-large', cause: 'no-split-left' }` with no move and no launch, or `null` after it has begun a split (`last: plan.split try 0`, `splitting: n`). Its own split phase then writes the changed `plan.json`, runs the plan check again, and leaves `last: plan.check`. It also gives `largeWords(cause, proc, where)`, and `checkpoint.phaseOf` returns `'task'` for `last: plan.check`. Code against those names. Until #7022 has merged into this branch, `plan-check.js` may be absent: `run-item.js` reaches `splitTask` through `s.deps.splitTask || require('./plan-check').splitTask` (a lazy require, inside the medium split path only), and every test injects `deps.splitTask`.

## Global Constraints

- `plugin/bin/lib/engine/**` and `plugin/engine/**` are guarded: the PR stops at Merge for the maintainer.
- The small route is unchanged: `tests/bin-lib/engine/run-item.test.js` and `tests/bin-lib/engine/holds.test.js` pass **without an edit to their expected values** (AC18). Every medium branch is gated on `cp.route === 'medium'`.
- Limits come from process data, never constants: `limits.medium.tripsPerTask` (2), `limits.medium.tripsPerItem` (6), `limits.medium.sendShare` (0.5, applied inside `sizeVisit`); the step is `build.task` (`shapes.STEPS.TASK`).
- Only `report.js`, `baseline.js` and `deputy-day.js` name `pointsOf`; only `report.js`, `shapes.js` and `deputy-day.js` read the weights (`tests/bin-lib/engine/report.test.js` "AC14.1"). `task.js`, `holds.js` and `run-item.js` never call `pointsOf`; points go through the new `report.itemPoints`.
- No price may assume a read from cache: nothing computes a cache discount.
- The marker line keeps today's grammar `<!-- engine-question {repo}#{n} q{ask} {reason} -->` with today's held reason (`third-trip-back` for the Test hold); `holds.highestAsk` and `answers.js` read it unchanged.
- The hold at Test keeps today's offers: `holds.offersFor('third-trip-back', { cause: 'tests-failed' })` (run-again first, then change, stop) and today's usage text.
- The shared part is the same bytes for every task of an item: the plan's JSON is the text of `plan.json` as it is on disk, never re-stringified; it comes last in the shared part.
- Shared files with sibling parts (`run-item.js`, `checkpoint.js`, `holds.js`, `build.js`, `status.js`, `report.js`, `score-item.js`, `end.js`): bring the branch up to date with main before merge and keep both parts' additions; a pinned count or listing takes main's value plus this part's own.
- Commit style: `{Verb} {what} — {detail} (#7023)`, imperative, no conventional-commit prefix.

Rules quoted verbatim from the project skills that govern these files:

- engine-replay-harness: "A change to the order (a new trip reason, a new phase between Build and Test, a different round-trip limit) is made in the matching mirror in the same change."
- engine-replay-harness: "A new brief (a later station's worker step) is unscored until the harness runs that step. The stamp test names it (`{name} is scored by no route: add it to a route's row in tools/engine-replay-score/stamp.js`); extend `score` in `score-item.js` to run the step, and add the file to its route's row, before writing a stamp over it."
- engine-replay-harness: "Never edit `scored.json` or its hash by hand, and never weaken `stamp.js` or the stamp test to get green: both are on the project card's guarded list and in `merge-sensitive-paths`."
- engine-crash-and-signal-tests: "A new move goes through `mv`, never a checkpoint write followed by its own event append."
- engine-crash-and-signal-tests: "An event field worked out from the checkpoint reads the state its move writes, not the one on disk."
- engine-crash-and-signal-tests: "A crash point is every atomic write and every process start (`git`, `gh`, the worker, the test command)." — and the asserts after a kill: "one `planned`, one `finished` and one commit per thing that happened once, and no event without its move; no second worker once a pass is on disk; before that, at most one repeat of Build; `restarts`, `ends` and `roundTrips` in the checkpoint, not only the run's result; each worker's tokens in exactly one event".
- engine-output-path-scrubbing: "`waitFor` scrubs twice from the same input ... A new caller of `waitFor` or `waitSetup` does the same" (hand it the unscrubbed text).
- headless-worker-launch: `runTask` launches with `build.task`'s own tools (`Read, Write, Edit, Bash`) and turns exactly as `runBuild` does for `build.implement`; no tool, allow rule or sandbox key is added, so no new probe is owed. If an implementer finds a launch flag that differs, stop and report rather than widen.

## Settled readings (the record is corrected to match; the PR body says so)

1. **Shared conventions.** Deliverable 2 says both "the conventions the plan's files map to, in the plan's file order" and "the documents admit kept in `admit.json` for the item's key files, fixed for the run and never recomputed from the plan". The second, with Gotchas ("build it once per item from `plan.json` and `admit.json`") and AC7's byte-identical prefix after a split, decides: the shared part's conventions are `admit.json`'s `conventions` in their stored order; a document a task's own files map to beyond those goes in the task's own part.
2. **"Ended at the ceiling"** is the launcher's `ceiling` outcome with reason `context`. A `ceiling` with reason `turns`, or an `ended` worker with a partial or no valid card, is "its turns ran out / unfinished for another reason": one more try of the task, then today's hold at Build (AC10, AC12).
3. **Trips line when the item's limit is reached.** The storyboard draws only the task's limit. When the task's own limit is reached (`trips[n] >= tripsPerTask`), the line is the storyboard's task line, whether or not the item's limit is reached too; only when the task still has trips left and the item's limit is reached does the line read `{itemTrips} trips back for this item, of at most {tripsPerItem}` (`scope: 'item'`). Settled at plan review under the order's delegation (AC5, AC17).
4. **`removeBranch`** already exists in `give-back.js` (Give-back act merged first); this part calls it and adds nothing there.
5. **Test file.** The run-item tests go in a new `tests/bin-lib/engine/run-item-task.test.js` (not `run-item-plan.test.js`, which #7022 is editing heavily), so the two parts do not conflict on one test file.

Waived tests/bin-lib/engine/run-item-plan.test.js: the run-item tests go in run-item-task.test.js (settled reading 5); Task 6 Step 4 runs run-item-plan.test.js and it must still pass.
Waived tests/bin-lib/engine/holds.test.js: must pass unedited (AC18); Task 5 Step 4 runs it.
Waived tests/bin-lib/engine/build.test.js: must pass unchanged after the build.js refactor; Task 2 Step 4 runs it.
Waived plugin/bin/lib/engine/give-back.js: read only — removeBranch already exists (settled reading 4); Task 7 calls giveBack/spentOf and Task 9 calls removeBranch.

## The medium build state (every task below reads this)

Checkpoint key `tasks` (additive, validated in `checkpoint.js`): `{ current: n | null, built: [n, ...], trips: { "n": count }, itemTrips: count, from: commit | null, split: { n, of } | undefined }`. `tasksOf(cp)` returns `{ current: null, built: [], trips: {}, itemTrips: 0, from: null }` for a medium checkpoint with no `tasks`. `cp.roundTrips` is not read on the medium route.

`checkpoint.phaseOf` on `cp.route === 'medium'` (the small route's branches are untouched):

| `last` | phase |
|---|---|
| `plan.check` | `task` (same line as #7022's) |
| `build.task`, `try > ends.length` | `task-checks` |
| `build.task`, `try <= ends.length` | `task` |
| `build.commit` | `task-test` |
| `test.affected`, `try === 0` | `whole-test` |
| `test.affected`, `try >= 1` | `review` (unchanged) |

Moves: a task visit starts at `last: build.task try 0` with `ends: []`; a per-task Test pass marks the task built and moves to the next unbuilt task (`build.task try 0`) or, when none is left, to `test.affected try 0`; the whole-change Test's pass is today's `test.affected try 1` move, so Review follows as today.

## Review Focus

1. **A kill between a task's per-task Test pass and its move** must not mark the task built twice or skip the next task: the pass's move writes `built` and the next `last` together (Task 6 kill test).
2. **A split that leaves fewer tasks after a built one** (task 2 of 3 split into 1): `built`/`trips` renumber by a shift of 0 or a negative shift — never a task number above `of` (Task 3 table test with shift 0).
3. **A medium checkpoint written before `tasks` existed** (resumed from an earlier pass at `plan.check`) reads as nothing built and nothing spent (Task 3).
4. **Worker words in the hold** (a plan title or a failing test name with `@`, `#123`, or a path under the engine folder) go through `modelWords`/`s.scrub` like every model text in a question (Task 5 test with a title holding `@someone #12`).
5. **The whole-change Test fails only on a file no task names**: the trip goes to the last task, not task 1 or none (Task 8).

---

### Task 1: The task worker's brief

**Role:** integration

**Files:**
- Create: `plugin/engine/briefs/task.md`
- Modify: `tools/engine-replay-score/stamp.js` (add `plugin/engine/briefs/task.md` to the medium route's row, beside `plan.md`)
- Test: the existing brief-fit and stamp-coverage suites (find them with `git grep -n "briefs" tests/`); add no new test file

**Interfaces:**
- Produces: `plugin/engine/briefs/task.md`, filled by the same `fillBrief` values as `implement.md` (`{turns}`, `{test}`, `{card}`), within `process.json`'s `fit.briefs.task` (900 tokens).

- [ ] **Step 1:** Read `plugin/engine/briefs/implement.md` and `needs.md`. Write `task.md`: it says the worker builds **one task of a plan**; it names the shared part (the conventions, the item, the plan) and the task's own part (its plan entry, the handoff card); it keeps implement.md's rules on Bash, the test command (`{test}`) and the card (`{card}`) word for word where they apply; and it says "a failure in a file your task does not touch is no reason for a partial card". It names no task number (the brief is in the shared prefix).
- [ ] **Step 2:** Add the brief to the medium row in `stamp.js`. Run `node --test tests/bin-lib/engine/scored-stamp.test.js tests/engine-replay-score/stamp-routes.test.js` and the fit suite. Expected: PASS, with no line "task.md is scored by no route". The medium route has no stamp yet; do not write one.
- [ ] **Step 3: Commit** `git commit -m "Add the task worker's brief — one task of a checked plan a visit (#7023)"`

### Task 2: `task.js` — the visit's input, its size and its launch

**Role:** judgment
**Review risk:** high

**Files:**
- Create: `plugin/bin/lib/engine/task.js`
- Modify: `plugin/bin/lib/engine/build.js` (export the brief fill shared by `buildInput` and `taskInput`, `briefHead`, and let `checkLimits`/`materialSections` take a step's limits; `buildInput`'s output stays byte-identical)
- Test: `tests/bin-lib/engine/task.test.js` (new); `tests/bin-lib/engine/build.test.js` must pass unchanged

**Interfaces:**
- Consumes: `build.js`'s `fillBrief`, `conventionMap`, `materialSections`, `checkLimits`; `visit-size.sizeVisit`; `shapes.STEPS.TASK`.
- Produces:
  - `build.briefHead({ proc, step, brief, projectCard, needs }) -> string`: the filled brief, needs fragment and convention map, exactly as `buildInput` composes them today (`buildInput` calls it).
  - `taskStep(proc) -> step`: `build.task`'s worker step from `process.json`.
  - `sharedPart({ proc, brief, projectCard, needs, conventions, issue, planText }) -> string`: `briefHead`, then `## Conventions` (each `{ read, text }` of `conventions` = `admit.json`'s list, in its stored order), then `## The item` (`issue`), then `## The plan` with `planText` (the bytes of `plan.json`) as the **last** thing in the part, followed by exactly one `\n\n`.
  - `taskInput({ proc, shared, task, material }) -> { text, sizes, parts }` (the brief is inside `shared`): `shared` is `sharedPart`'s string; then `## Your task` (the task's plan entry, `JSON.stringify(task)`), `## Task so far` (`material.card`, the handoff card of the task's earlier try or trip; empty when none), then, in this order, `failing-output`, `note`, `limit-note`, `earlier-try`, `finding` when present, then `convention` (the task's own extra documents), then one `key-file` section per file of the task in the plan's order (`{ path, text }`; a missing file is `(not in the working copy)`). `parts` is `[{ kind, chars }]` for `sizeVisit`, one per section, the shared part as kind `shared`. Material limits are `build.task`'s (`checkLimits(material, taskStep(proc).material)`); over a limit throws as `buildInput` does.
  - `sizeTaskVisit({ proc, input }) -> sizeVisit result` = `sizeVisit({ proc, route: 'medium', step: 'build.task', parts: input.parts })`.
  - `runTask({ ctx, input, task, signal }) -> launcher result`: launches exactly as `build.runBuild` does (card file written from `material.card`, the same tools, turns, model fields and stream/tally names) but with `build.task`'s step; it names the worker itself, `task-{ctx.number}-{task}-{starts}`, from the `starts` it writes before the launch (as `runBuild` names `build-{n}-{starts}`). Read `runBuild` and share its launch code (extract a helper in `build.js` if needed) rather than copy it.

- [ ] **Step 1: Write the failing tests** in `task.test.js` with `shapes.loadProcess()` and a 5-task plan written as text:
  - `AC2.1: the text up to the end of the plan's JSON is byte-identical across 5 task inputs`: build `shared` once, build `taskInput` for tasks 1..5 with different material; assert every `text.slice(0, shared.length)` equals `shared` and `shared.endsWith(planText + '\n\n')`.
  - `AC7.3 (prefix): a changed plan changes only the end of the shared part`: `sharedPart` over plan A and over plan B (one task split in two) share the same text up to `indexOf(planTextA)`.
  - `AC3.2 (input order): on a trip the failing output and the card come before the first file`: `indexOf('failing-output section')` and `indexOf(card)` are both less than `indexOf(firstFileText)`.
  - `a convention beyond admit's goes in the task's part`: an extra `convention` in material appears after `## Your task`, never before the plan.
  - `sizeTaskVisit over may does not fit`: a key-file of `(may + 1) * charsPerToken` chars returns `fits: false`.
  - `Review Focus 4: the plan title is in the input as written` (no scrub here; holds scrub).
- [ ] **Step 2:** `node --test tests/bin-lib/engine/task.test.js` → FAIL (module missing).
- [ ] **Step 3:** Implement the interfaces above; refactor `build.js` only as far as sharing needs.
- [ ] **Step 4:** `node --test tests/bin-lib/engine/task.test.js tests/bin-lib/engine/build.test.js` → PASS.
- [ ] **Step 5: Commit** `git commit -m "Assemble a task visit with a shared prefix — conventions, item, then plan (#7023)"`

### Task 3: The checkpoint's `tasks` and the medium phases

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/checkpoint.js` (`tasks` additive key validation; `phaseOf` per the table above; `tasksOf`; `renumberAfterSplit`)
- Modify: `docs/engine-files.md` (the checkpoint keys: `tasks`), if it lists checkpoint keys (`git grep -n "planState" docs/engine-files.md`)
- Test: `tests/bin-lib/engine/checkpoint.test.js`

**Interfaces:**
- Produces:
  - `tasksOf(cp) -> { current, built, trips, itemTrips, from, split? }` (defaults above; never mutates `cp`).
  - `renumberAfterSplit(tasks, { n, of, newOf }) -> tasks`: `shift = newOf - of`; `built`: m < n kept, m > n becomes m + shift, n dropped; `trips`: key n dropped, keys > n shifted; `itemTrips` kept; `current: null`; `split` removed.
  - `phaseOf` returns `task`, `task-checks`, `task-test`, `whole-test` on the medium route as tabled.

- [ ] **Step 1: Write the failing tests**: `tasksOf` of a medium checkpoint with no `tasks` (Review Focus 3); the six `phaseOf` rows, and the same `last` values on a small checkpoint giving today's phases; `renumberAfterSplit` for task 2 of 5 split into 2 with task 1 built (AC7.1: `built [1]`, `of` 6 next), task 3 of 5 with 4 built (4 → 5) and trips `{4: 1}` (→ `{5: 1}`), and a shift of 0 (Review Focus 2); a `tasks` value of the wrong shape is refused by the checkpoint validator.
- [ ] **Step 2:** `node --test tests/bin-lib/engine/checkpoint.test.js` → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** → PASS, and `node --test tests/bin-lib/engine/run-item.test.js` still passes.
- [ ] **Step 5: Commit** `git commit -m "Keep the medium route's tasks on the checkpoint — built, trips, the phase after each (#7023)"`

### Task 4: `report.itemPoints`

**Role:** integration

**Files:**
- Modify: `plugin/bin/lib/engine/report.js`
- Test: `tests/bin-lib/engine/report.test.js`

**Interfaces:**
- Produces: `itemPoints({ dir, events }) -> number | null`: reads `{dir}/weights.json` through `readJson(readText(...), shapes.validateWeights)`; `null` when missing or invalid; else the sum of `weigh(events, weights).perEvent` points over `events`.

- [ ] **Step 1: Write the failing tests**: `AC15.1: itemPoints equals weigh's sum over the same events` (two worker events, a weights file); `null with no weights file`; `null with an invalid weights file`. Leave "AC14.1" untouched; it must still pass.
- [ ] **Step 2:** `node --test tests/bin-lib/engine/report.test.js` → FAIL. **Step 3:** Implement. **Step 4:** → PASS (AC14.1 included).
- [ ] **Step 5: Commit** `git commit -m "Export itemPoints from the report — one item's points through its weights (#7023)"`

### Task 5: The medium hold's text

**Role:** judgment
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/holds.js`
- Test: `tests/bin-lib/engine/holds-task.test.js` (new; `holds.test.js` must pass unedited)

**Interfaces:**
- Produces:
  - `ask(s, cp, desc)` and `questionText(...)` accept two optional fields, used only when given: `title` (replaces `rowOf(reason).title` on the first line) and `effects` (`{ word: text }`, replacing `effectFor`'s text for those words in both the comment's answer lines and the block's rows; a text may hold a newline and its continuation's indentation, as the storyboard's stop line does).
  - `taskLine({ n, of, title }) -> 'task {n} of {of}, from the plan: "{title}"'` (title through `modelWords`; `(NO_READING)` when nothing is left).
  - `testHoldFound({ n, of, title, doneWhenLine, trips, limit, scope, failing, built, workers, points }) -> string[]` — the four found lines, exactly:
    - `task {n} of {of}, from the plan: "{title}" · done-when line {doneWhenLine}`
    - `{trips} trips back for this task, of at most {limit} · failing: {file} › {name}` (`scope: 'item'` → `... for this item, of at most {limit}`; no failing block → `· failing: (not named)`)
    - built: none → `no task is built yet`; one → `task 1 is built and its tests pass`; more → `tasks 1 and 2 are built and their tests pass` / `tasks 1, 2 and 4 are built and their tests pass`
    - `so far: {workers} workers · {points.toFixed(2)} points` (`points === null` → `so far: {workers} workers · points not known`)
  - `TEST_HOLD`: `{ title: 'the tests still fail after the trips back the route allows', rule: 'change with a note when you can see what the builder missed; stop when the item is wrong.' }` and `testHoldEffects({ n, built })` → `change: 'task {n} is tried again with your note; tasks 1 and 2 are kept.'` (built list in words; none built → `no task is built yet.`), `stop: 'remove `ready`: the item returns to Shape. The engine removes its branch;\n                           the cards of tasks 1 and 2 stay on this issue.'`

- [ ] **Step 1: Write the failing tests** in `holds-task.test.js` using the fake `s`/GitHub pattern of `holds.test.js`:
  - `AC17.1: the hold for task 3 reads as walk 1 draws it`: `ask` with `reason: 'third-trip-back'`, `cause: 'tests-failed'`, `where: { station: 'test', step: 'affected' }`, `title`/`rule` from `TEST_HOLD`, `found: testHoldFound({ n: 3, of: 5, title: 'the summary line', doneWhenLine: 4, trips: 2, limit: 2, scope: 'task', failing: { file: 'tests/report-summary.test.js', name: 'a week with no items' }, built: [1, 2], workers: 8, points: 0.41 })`, `checked: "the engine's Test step, 3 runs for task 3"`, `effects: testHoldEffects(...)`, admitted `wider: true`. Assert the posted text, line by line, equals the storyboard block with the `+` signs removed, with today's `/answer run-again` line first among the answers and today's "Your answer is carried out ..." line kept, and the marker `<!-- engine-question claude-tweaks#5120 q1 third-trip-back -->` last.
  - `AC17.2: the set-aside lines follow the answers, before the marker`.
  - `AC14.1 (marker): highestAsk finds the medium hold's marker` and `answers.parseAnswer` reads `/answer change fix the fixture` under it.
  - `item scope reads of at most 6 for this item`; `points null reads points not known`; `Review Focus 4: a title holding @someone #12 is quieted and its reference removed`.
  - `a hold with no title or effects is today's text` (one small-route reason, byte-equal to before).
- [ ] **Step 2:** `node --test tests/bin-lib/engine/holds-task.test.js` → FAIL. **Step 3:** Implement. **Step 4:** → PASS, and `node --test tests/bin-lib/engine/holds.test.js` passes unedited (AC18.1).
- [ ] **Step 5: Commit** `git commit -m "Word the medium route's hold at Test — the task, its trips, what is built (#7023)"`

### Task 6: The task loop in the step machine

**Role:** judgment
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/run-item.js`
- Test: `tests/bin-lib/engine/run-item-task.test.js` (new; reuse `run-item-plan.test.js`'s fake world and fake launcher helpers, starting the item from a checkpoint at `last: plan.check` with a checked `plan.json` and `route: 'medium'`)

**Interfaces:**
- Consumes: Task 2's `sharedPart`, `taskInput`, `sizeTaskVisit`, `runTask`; Task 3's `tasksOf` and phases; Task 4's `itemPoints`; Task 5's `TEST_HOLD`, `testHoldFound`, `testHoldEffects`, `taskLine`; `planMod.readPlan`; `failing-output.js`'s collector for the first failure block.
- Produces (in `run-item.js`):
  - `taskPhase(s, cp)`: picks `n` = `tasks.current` when set, else the first task in plan order not in `built` whose `after` tasks are all built; writes `tasks.current` with `put` when it picks a task, and `tasks.from` (`cp.commit || cp.base`) **only when a task first becomes current** (never on a second try, a trip back, a `change` answer, or a `run-again`), so a task's per-task Test always covers every file the task changed since it began; `tries.afterEnds` with `build.task`'s tries; builds `taskInput`, sizes it (Task 7 owns the not-fit and ceiling paths: call `splitPath(s, cp, n)` and return), `pickGate`, `accountFor`, `establish`, `buildInstall`, then `startWorker(s, cp, TASK, { prefix: 'task', fields: { task: { n, of } } })` (extend `startWorker` so its record's worker name for `TASK` is `task-${s.number}-${n}-${(cp.starts || 0) + 1}`, the same name `runTask` gives the worker from the `starts` it writes), `runTask({ ctx, input, task: n, signal })`, `afterWorker(..., { where: TASK })`.
  - `afterWorker` with `where === TASK`: tries from `build.task`; `judge` (Build's) for the end; the closing `finished`/`interrupted` event carries `task: { n, of }`; `silenceFault` and the restart map treat `build.task` as `build.implement` is treated (`ends` rewind, `recoverRestart` key).
  - `task-checks` → `checksPhase` (shared) with streams `task-{item}-{n}-*` on the medium route; its convention trip goes through `taskTrip` with reason `convention-not-read`; `commit` as today.
  - `task-test` → `testPhase` on the medium route runs `test.affected` over the files changed between `tasks.from` and HEAD (pass that range into `runTest`; read `test-step.js` for its changed-files input). Pass: one move `{ tasks: { ...built + n, current: null }, last: next unbuilt ? { ...TASK, try: 0 } : { ...AFFECTED, try: 0 }, ends: [] }` with the `finished` event at `test.affected` carrying `task: { n, of }`. Failure: today's sandbox and base comparison, then `taskTrip`.
  - `taskTrip(s, cp, { n, reason, where, tryNo, startTree, material, resetTrips, note })`: when not `resetTrips` and `trips[n] >= tripsPerTask` or `itemTrips >= tripsPerItem`, the Test hold (below) and no move; else one move: `visit + 1`, `ends: []`, `last: { ...TASK, try: 0 }`, `tasks: { current: n, trips[n] + 1 (0 on reset), itemTrips + 1 (0 on reset) }`, `startTree`, `startCard`, material written first as `tripBack` does, and a `sent-back` event with `reason` and `task: { n, of }`.
  - `tripBack` on `cp.route === 'medium'` with reason `tests-failed`, `convention-not-read` or `change` delegates to `taskTrip` with `n = tasksOf(cp).current` (so `answers.changeTrip` resets that task's and the item's trips and keeps `built`). Other reasons on the medium route are left as they are (Review read sized by code owns them).
  - The Test hold: `hold(s, { reason: 'third-trip-back', cause: 'tests-failed', where: AFFECTED, title: TEST_HOLD.title, rule: TEST_HOLD.rule, effects: testHoldEffects(...), found: testHoldFound(...), checked: `the engine's Test step, ${runs} runs for task ${n}`, failingOutput })`. `workers` and `runs` come from the item's events since its newest `planned` event (`deputyDay.readEvents(s.dir)`, filtered as `give-back.spentOf` filters): `workers` = events with a worker block; `runs` = `test.affected` events with `task.n === n`, plus 1 for the run being held. `points` = `report.itemPoints({ dir: s.dir, events })`. `doneWhenLine` = the first number in the task's `doneWhen`.
  - `drive` dispatches `task`, `task-checks`, `task-test` (and Task 8's `whole-test`); `closeBuildPackages` keeps a medium visit's packages across `task`/`task-checks` as it does for `implement`.

- [ ] **Step 1: Write the failing tests** in `run-item-task.test.js`:
  - `AC1.1: 5 tasks run 5 build.task visits in plan order, each a new worker name; started events carry task.n 1..5 and task.of 5`.
  - `AC2.1 (engine): the 5 launches' inputs share the text up to the end of the plan's JSON` (capture inputs in the fake launcher).
  - `a trip's per-task Test still runs the test that failed before, when the fix leaves that test file untouched` (`tasks.from` is the task's first start, not the trip's).
  - `AC3.1: a test that fails once then passes writes one sent-back with task.n and reason tests-failed` and `AC3.2: the second visit's input has the failing output and the card before the first file's text`.
  - `AC4.1: task 3 failing three times — two trips, then held at Test with the medium text, no fourth visit for task 3`.
  - `AC5.1: six trips spread over tasks with none past 2 — the sixth is the item's last` and `AC5.2: the seventh failure holds at Test` (`for this item, of at most 6`, the failing task having a trip left).
  - `a task at 2 trips when the item is also at 6 reads the task line` (settled reading 3).
  - `AC15.1 (engine): the hold's points equal itemPoints over the same events`.
  - `AC18.1: a small item's run is unchanged` — run `node --test tests/bin-lib/engine/run-item.test.js tests/bin-lib/engine/holds.test.js` with no edit to their expected values.
  - `Review Focus 1: a kill after the per-task Test's pass event and before its move clears pending: replay leaves task n built once and the next launch is task n+1` (the `checkpoint.move` kill seam the crash-tests skill names).
  - `every event the loop writes validates with shapes.validateEvent`.
- [ ] **Step 2:** `node --test tests/bin-lib/engine/run-item-task.test.js` → FAIL (phase `task` is the unknown-step fault).
- [ ] **Step 3:** Implement the interfaces above.
- [ ] **Step 4:** `node --test tests/bin-lib/engine/run-item-task.test.js tests/bin-lib/engine/run-item.test.js tests/bin-lib/engine/run-item-plan.test.js tests/bin-lib/engine/holds.test.js` → PASS.
- [ ] **Step 5: Commit** `git commit -m "Build a medium item one task a visit — a fresh worker, a Test and trips per task (#7023)"`

### Task 7: A visit at the ceiling, a visit too large, a visit whose turns ran out

**Role:** judgment
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/run-item.js`
- Test: `tests/bin-lib/engine/run-item-task.test.js`

**Interfaces:**
- Consumes: `splitTask(s, cp, n)` (#7022, through `s.deps.splitTask || require('./plan-check').splitTask`), `largeWords('no-split-left', s.proc, 'build')` (#7022; when `plan-check.js` is absent the literal is `'a build visit ended at the ceiling and the planner has no split left'`), `giveBack.giveBack`, `giveBack.spentOf`, Task 3's `renumberAfterSplit`.
- Produces:
  - `splitPath(s, cp, n)`: `put(s, { tasks: { ...tasksOf(cp), split: { n, of } } })`, then `splitTask`. `null` → return `null` (the split runs at `plan.split`, then `plan.check`). A `give-back-large` verdict → `giveBack(s, cp, { where: 'build', need: 'large', words: <the Build sentence>, spent: spentOf(s), built: <null when nothing is built, else the built tasks as "task {n} (\"{title}\")" joined by "; ">, route: 'medium' })`; no hold.
  - At `taskPhase`'s start, a `tasks.split` present → one `put` of `renumberAfterSplit(tasks, { n, of, newOf: plan.tasks.length })` before anything else (no event; idempotent because `split` is cleared in that write).
  - Before launch, `sizeTaskVisit(...).fits === false` → `splitPath`, no launch.
  - After a try (`afterWorker`, `where === TASK`): an end with `outcome: 'ceiling'`, `reason: 'context'` → record the end (its `finished` event carries the worker block), then `splitPath`; never a second launch on that input. Any other unfinished end (`ceiling`/`turns`, a partial card, no valid card) uses today's `tries.afterEnds`: one more try (continued from the card for the ceiling family), then today's `ceiling` or `no-valid-card` hold at `build · task` with today's title and rule, its `found` lines followed by `taskLine({ n, of, title })`.
  - Counts: a try is not a trip; a split is not a trip (it uses one of the item's splits, counted by #7022); `itemTrips` carries across a split.

- [ ] **Step 1: Write the failing tests**:
  - `AC10.1: a build.task launch that ends at the context ceiling has no second launch with the same input`, `AC10.2: splitTask is called once for that task`, `AC10.3: give-back-large from splitTask calls giveBack with where build, need large and the Build sentence, and writes no hold` (fake `deps.splitTask`, a `deps` wrap of `giveBack` or a fake GitHub that records the comment).
  - `AC11.1: a task visit that sizes over may starts no launch and calls splitTask`.
  - `AC7.1: task 2 of 5 at the ceiling, split into two with task 1 built`: the fake `splitTask` writes a 6-task `plan.json` and moves `last` to `plan.check`; assert `plan.json` has 6 tasks, task 1 still built, the next launch is task 2 with `task.of` 6, and `itemTrips` unchanged; `AC7.2: the first input's text up to the start of the plan's JSON is byte-identical to the inputs before the split`.
  - `AC8.1: a task that ran out of turns, was tried again, then failed its test spends one trip, not two`.
  - `AC12.1: a partial card after its turns ran out — one more try of the same task, then held at Build naming the task` (the hold's text holds `task 2 of 5, from the plan:`).
- [ ] **Step 2:** → FAIL. **Step 3:** Implement. **Step 4:** the Task 6 command → PASS.
- [ ] **Step 5: Commit** `git commit -m "Split a task after a ceiling instead of running it again — or give the item back as large (#7023)"`

### Task 8: The whole-change Test and a `change` answer on a medium hold

**Role:** judgment
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/run-item.js` (and `plugin/bin/lib/engine/answers.js` only if `changeTrip` cannot reach `taskTrip` through `tripBack`)
- Test: `tests/bin-lib/engine/run-item-task.test.js`

**Interfaces:**
- Produces:
  - `whole-test` → `testPhase` over every file changed since `cp.base` (today's affected set). Pass: today's `test.affected try 1` move, so Review follows. Failure (after today's sandbox and base checks): `n` = the highest-numbered task whose `tests` or `files` name a failing block's file (compare repo-relative, as `limits.sandboxRefusal` matches `workDir`), else the last task; first one `put` of `tasks: { ...tasks, current: n, built: built without n }` (so the hold, and a later `change` or `run-again` through `tripBack`, read `current === n`, and the next per-task pass of `n` adds it to `built` once), then `taskTrip(... n ...)`; with `n` at its limit, the Test hold naming `n`. `tasks.from` for `n` is left as it was.
  - A `change <note>` on a medium hold tries the named task again with the note, keeps `built`, and resets that task's and the item's trips to 0 (through `tripBack` → `taskTrip` with `resetTrips`).

- [ ] **Step 1: Write the failing tests**:
  - `AC9.1: the whole-change Test failing on a test file named in the tests of tasks 2 and 4 trips task 4` and `AC9.2: with task 4 at 2 trips the item is held at Test naming task 4`.
  - `Review Focus 5: a failing file no task names trips the last task`.
  - `AC6.1: a held medium item answered change <note>, whose task then fails once more, takes one trip back, not a new hold`.
  - `a whole-change hold naming task 4, answered change, launches task 4` (the next `build.task` started event has `task.n` 4, and `built` holds 4 once after its pass).
  - `AC16.1: the task named in the hold is tried again with the note` (the note is in that launch's input) and `AC16.2: the tasks already built are not built again` (no launch for them).
- [ ] **Step 2:** → FAIL. **Step 3:** Implement. **Step 4:** the Task 6 command plus `node --test tests/bin-lib/engine/answers.test.js` → PASS.
- [ ] **Step 5: Commit** `git commit -m "Test the whole change once all tasks are built — a failure goes back to the task that names it (#7023)"`

### Task 9: A `stop` on a medium item removes its branch

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/end.js`
- Test: `tests/bin-lib/engine/end.test.js`

**Interfaces:**
- Consumes: `give-back.js`'s `removeBranch(s, cp)` (required lazily inside the step, as the set-aside path does: end.js and give-back.js never require each other at load).
- Produces: in `endWithoutMerge`, a `stop` (not set aside) on `cp.route === 'medium'` removes the branch in the same act that removes `ready` (after the pull request is closed, as today; a branch never pushed or already gone is no work); a failure is said and the claim and folder are kept, as the set-aside path does. The closing comment's branch line on a medium stop says the branch was removed (`Its branch \\`{branch}\\` was removed.`) instead of "is kept". A small item's stop is unchanged.

- [ ] **Step 1: Write the failing tests**: `AC13.1: a held medium item answered stop deletes the engine's branch on GitHub and in the working copy, and removes ready`; `AC13.2: with the branch already gone the stop completes with no error`; `AC13.3: a small item answered stop keeps its branch`.
- [ ] **Step 2:** `node --test tests/bin-lib/engine/end.test.js` → FAIL. **Step 3:** Implement. **Step 4:** → PASS.
- [ ] **Step 5: Commit** `git commit -m "Remove the engine's branch when a medium item is stopped — a session starts from main (#7023)"`

### Task 10: `engine status` names the task

**Role:** integration

**Files:**
- Modify: `plugin/bin/lib/engine/status.js`
- Modify: `plugin/bin/lib/engine/answer-read.js` (its `STATION` table: `task`, `task-checks` → Build; `task-test`, `whole-test` → Test, so a medium item's wait line names the right station; found at Task 3's review)
- Test: `tests/bin-lib/engine/status.test.js`, and `answer-read`'s test file for the four phases

**Interfaces:**
- Produces: a medium item at phase `task`, `task-checks` or `task-test` shows `build · task {n} of {of}` (`n` = `tasks.current`, else the next unbuilt task; `of` from `plan.json`; an unreadable plan shows `build · task`); `whole-test` shows `test · affected`. `NEXT_STEP` gains the four phases.

- [ ] **Step 1: Write the failing test**: `a medium item at Build shows build · task 2 of 5`; a small item's status line unchanged.
- [ ] **Step 2:** → FAIL. **Step 3:** Implement. **Step 4:** `node --test tests/bin-lib/engine/status.test.js` → PASS.
- [ ] **Step 5: Commit** `git commit -m "Show the task in engine status — build · task n of m (#7023)"`

### Task 11: The score tool replays one task a visit

**Role:** judgment
**Review risk:** high

**Files:**
- Modify: `tools/engine-replay-score/score-item.js` (a `taskBuilds` that mirrors `taskPhase`, `task-checks`, `task-test`, `taskTrip` and `whole-test`, called on `route === 'medium'` after a written (and, when #7022's `planCheckTries` is present, checked) plan, in place of `buildVisits`)
- Modify: `.claude/skills/engine-replay-harness/SKILL.md` (the mirror list: "`taskBuilds` follows `taskPhase`, `task-checks`, `task-test`, `taskTrip` and `whole-test`")
- Test: `tests/engine-replay-score/score-item.test.js`

**Interfaces:**
- Consumes: Task 2's `sharedPart`, `taskInput`, `sizeTaskVisit`, `runTask`; `judgeTry.buildEnd`/`launchEnd`; `build.afterBuild`; `testStep.runTest`; `limits.medium`.
- Produces: `taskBuilds({ ctx, itemDir, workDir, github, base, proc, projectCard, plan, planText, issue, conventions, signal, streams, deps }) -> { blocks, trips, ceilings, held?, givenBack? }`, the same shape `buildVisits` gives `score()`, so the line, the points (Build's tokens under the implement model's family) and `passOf` are unchanged. A context ceiling or a visit that does not fit ends the item as `held: 'a task needs a split'` when no split is available in the harness (a measurement, never a not-run).

- [ ] **Step 1: Write the failing tests**: `AC19.1: --route medium over a one-item set with a fake launcher runs one build visit for each task of the plan` (fake launcher scripts a 3-task plan; count `build.task` launches = 3); `AC19.2: a run without --route medium does not` (no `task-*` launch).
- [ ] **Step 2:** `node --test tests/engine-replay-score/score-item.test.js` → FAIL. **Step 3:** Implement; update the skill's mirror list. **Step 4:** → PASS, and `node --test tests/engine-replay-score/` passes.
- [ ] **Step 5: Commit** `git commit -m "Replay one task a visit in the score tool on the medium route (#7023)"`
