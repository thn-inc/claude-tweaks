# Plan Check and the Planner Split Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Check a medium item's plan by code before any build visit (#7022): pass it, split a task whose visit does not fit, ask the planner again for what is missing, or give the item back at Plan.

**Architecture:** A pure `checkPlan` in a new `plugin/bin/lib/engine/plan-check.js` returns one verdict of a closed set; `run-item.js` only makes the moves (a `planCheckPhase` for phase `plan-check` and a `splitPhase` for the new phase `split`). The split visit's input, size and launch sit in `plan.js` beside the plan visit's; the split reply's parsing and splicing sit in `plan-check.js`. The replay score tool mirrors the new phases on `--route medium`.

**Tech Stack:** Node 18+ CommonJS, `node --test`, no new dependencies.

**Spec:** `.claude-tweaks/pipelines/2026-12-14T082322-spec-7022/work/7022-spec.md` (record #7022). The design folder is `docs/superpowers/specs/2026-12-10-factory-v7-slice-4-the-full-route/` (walk 1 and walk 3b of `storyboard.md`).

## Global Constraints

- The limits are process data, never constants: `proc.limits.medium.tasks` (8), `proc.limits.medium.splits` (2), `proc.limits.medium.sendShare` (0.5, applied inside `sizeVisit`), `plan.write` and `plan.split` `tries` (2).
- Read the `Needs:` words from `NEEDS_WORDS` in `shapes.js`; never spell the closed list again. `other` is in the list and never gives back.
- Apply the door's path reasons only through `door.js`'s `pathReason(paths, { card, release })` (`card` = admit.json's `projectCard`, `release` = `release.js`'s `loadRelease({ process })`). This part adds no path reason.
- A split reply is model text: pass the changed plan through `plan.js`'s `scrubPlan(plan, s.scrub)` before it is written to `plan.json`.
- Nothing in a plan check posts a question or puts a hold on the item for the maintainer. The one `held` event allowed is the `no-valid-card` hold, after a replan with no `plan.write` try left or after two `plan.split` tries with no valid reply.
- Shared files (`checkpoint.js`, `run-item.js`, `score-item.js`) are changed by sibling parts too: keep additions local, and wherever a test or doc pins a count or a whole list, take main's value and add this part's own.
- Governing skill `engine-replay-harness`, quoted: "A change to the order (a new trip reason, a new phase between Build and Test, a different round-trip limit) is made in the matching mirror in the same change." and "Planning a change to a phase `score-item.js` mirrors ... with no task for its mirror | A record's Key Files name the engine module, not the harness, so the plan leaves the mirror out ... Put the mirror's task, with its case in `tests/engine-replay-score/score-item.test.js`, in the plan beside the engine task".
- Governing skill `engine-replay-harness`, quoted: "the medium route has no stamp until its briefs land. A change to `process.json` that touches a route's part stales that route's stamp, so score that route." The `plan.md` and `process.json` edits below touch only medium-route steps (`plan.write`, `plan.split`). Task 2 and Task 5 run `tests/bin-lib/engine/scored-stamp.test.js` to prove the small stamp stays green.
- Governing skill `engine-crash-and-signal-tests`, quoted: "A new move goes through `mv`, never a checkpoint write followed by its own event append." and "A new worker step uses both functions [`startWorker`, `afterWorker`] and adds its own crash points to the enumeration: a kill after its `started` move must restart that step."
- Engine text that reaches GitHub (the give-back words) passes the act's own path (`holds.publicWords` inside `give-back.js`); pass raw words, never pre-scrubbed ones.

## Review Focus

- A plan whose `needs` entry has word `github` and a non-empty `doneWhen` gives back, but with an empty `doneWhen` it passes. Inverting this condition is the likeliest bug (AC5 pins both).
- A split reply that renumbers wrongly or leaves an `after` pointing at a removed task must be refused by `validatePlan` over the whole changed plan, never written. Task 2 adds the test "a reply whose after names the replaced task's old number past the split is renumbered".
- A kill after the `plan.split` started move must restart the split, not Build or the planner. Task 6 adds the test "a kill during the split worker repeats plan · split".
- A give-back at Plan of a large plan must not post the Build sentence ("a build visit ended at the ceiling"). Task 4 pins the Plan-large form.
- A replan after a split counts against `plan.write`'s tries, not `plan.split`'s. Task 5 adds the test "a replan after a split uses the plan visit's ends kept from before the split".

## Settled gaps in the record (also stated in the PR body)

1. **AC4's "card's `guarded` list"** (plan review decision 1, final: Reading B). The door's `pathReason` refuses `release.protectedNames` (`sandbox.PROTECTED_NAMES`, "a path no worker may write") and scored files, never the project card's `guarded` list, which is the Merge hold's. The Technical Approach and the Gotchas require one rule shared with the door. AC4 therefore reads: a file under a protected name, or a scored file, returns `give-back-path` with the door's reason for it. The record body is corrected to match.
2. **The `replan` outcome.** The Deliverables list only `passed`, `split` and `given-back` as outcomes of the `plan.check` event, but `replan` is a verdict of the closed rule and a check of its own. Its event is `finished` at `plan.check` with outcome `replan`. The `outcome` field has no closed vocabulary, so it validates.
3. **The large give-back at Plan.** `give-back.js`'s large form prints only the Build reason. The record hands the act the Plan causes as `words`, so the act's large form prints `words` as its reason when `where` is `plan` (Task 4). Its first line keeps no " at Plan", so `given-back-marker.js`'s `readGivenBack` still reads it as large.
4. **What a replan is sent.** "Sent what is missing" needs a material kind. `plan.write` gains `missing` (2000 characters) in `process.json`, rendered under `## What the last plan missed`.
5. **The need of a path give-back** (plan review decision 2, final: Reading A). A path give-back at Plan calls the act with `need: 'protected'` for every path reason (screen path, protected name, scored file), with `words` `'{file}: {the door's reason}'`, so the comment names the file and the door's actual reason.
6. **No split left at Plan** (plan review decision 3, final: Reading B). At Plan the large cause `no-split-left` reads "a task does not fit a visit and the planner has no split left"; the Build sentence ("a build visit ended at the ceiling and the planner has no split left") stays for One task a visit's call of `splitTask`.

Decisions 1-3 were asked at plan review and answered by the orchestrating session that runs this order for the owner (hub item 1503); the answers are final.

---

### Task 1: `checkPlan`, the closed verdict

**Role:** judgment
**Review risk:** high

**Files:**
- Create: `plugin/bin/lib/engine/plan-check.js`
- Test: `tests/bin-lib/engine/plan-check.test.js`

**Interfaces:**
- Consumes: `shapes.NEEDS_WORDS`, `visit-size.js`'s `sizeVisit`, `plan.js`'s `keyFileTexts(workDir, paths)`, `paths.js`'s `conventionsFor(files, cardConventions)`, `door.js`'s `pathReason` and `REASON_WORDS`.
- Produces:
  - `checkPlan({ proc, plan, doneWhen, card, planState, pathReason, sizeOfTask, release })` -> exactly one of:
    - `{ kind: 'passed' }`
    - `{ kind: 'split', tasks: number[] }`
    - `{ kind: 'give-back-large', cause: 'over-tasks'|'plan-ceiling'|'plan-too-large'|'no-split-left' }`
    - `{ kind: 'give-back-path', task, file, reason }`, where `reason` is the door's code (`screen-path`|`no-write-path`|`scored-file`) and `words` is `REASON_WORDS[reason]`
    - `{ kind: 'give-back-need', task, word, words }`
    - `{ kind: 'replan', missing: { doneWhen: number[], noFiles: number[] } }`
    - `plan` may be `null` when `planState` is not `'written'`. `pathReason` is called as `pathReason(task.files, { card, release })`. `sizeOfTask(task, plan)` returns `sizeVisit`'s `{ tokens, byPart, holds, may, fits }`, and only `fits` is read.
  - `LARGE_WORDS`: `{ 'over-tasks': 'the plan needs more than 8 tasks', 'plan-ceiling': 'the plan visit ended at the ceiling', 'plan-too-large': 'the plan visit is too large to start', 'no-split-left': 'a task does not fit a visit and the planner has no split left' }`. The 8 is rendered from `proc.limits.medium.tasks`, so export `largeWords(cause, proc, where = 'plan')` instead of a frozen string. `no-split-left` has two sentences (plan review decision 3): at `where: 'plan'` (the plan check's third split) it is 'a task does not fit a visit and the planner has no split left'; at `where: 'build'` (One task a visit calling `splitTask` after a build visit ended at the ceiling) it is the Build sentence 'a build visit ended at the ceiling and the planner has no split left'. The other causes are Plan causes and ignore `where`.
  - `taskVisitParts({ proc, plan, task, issue, card, workDir })` -> `parts` for `sizeVisit` on `build.task`. The shared part, in this order: `convention` (the texts, read from `workDir`, of `conventionsFor(task.files, card.conventions)`), `issue` (the item's body), `plan` (`JSON.stringify(plan)`); the plan comes last in the shared part (storyboard walk 1). The task's own part: `task` (`JSON.stringify(task)`), then one `key-file` part per file (its text from `workDir`, 0 characters when absent).
  - `sizeOfTaskFor({ proc, issue, card, workDir })` -> `(task, plan) => sizeVisit({ proc, route: 'medium', step: 'build.task', parts: taskVisitParts(...) })`.

- [ ] **Step 1: Write the failing tests** in `tests/bin-lib/engine/plan-check.test.js`. Use `shapes.loadProcess()`, a plan builder `aTask(n, over)` as in `run-item-plan.test.js`, a `fits = () => ({ fits: true })` sizer and a `noPath = () => null` path reason. Each test name carries its clause id:
  - `AC1.1: 9 tasks give back large, over-tasks`: `deepStrictEqual(checkPlan({...9 tasks}), { kind: 'give-back-large', cause: 'over-tasks' })`. `AC1.2: 8 tasks do not`: the kind is not `give-back-large`.
  - `AC2.1: planState ceiling gives back large, plan-ceiling` (with `plan: null`), and the same for `too-large` -> `plan-too-large`.
  - `AC3.1: done-when line 3 held by no task is a replan naming it`: tasks hold lines [1], [2], [4] of 4 -> `{ kind: 'replan', missing: { doneWhen: [3], noFiles: [] } }`. `AC3.2: a task with files [] is a replan naming the task` -> `noFiles: [2]`.
  - `AC4.1: a screen path gives back with the reason a screen path`: use the real `door.pathReason`, `card = { screens: ['src/ui/**'], conventions: [] }` and `release = { protectedNames: ['.github/workflows'], stamps: { ok: false } }`. Expect `kind: 'give-back-path'`, `file`, `reason: 'screen-path'` and `words: 'a screen path'`.
  - `AC4.2: a protected name or a scored file gives back with the door's reason`: a task file `.github/workflows/ci.yml` -> `no-write-path` / `'a path no worker may write'`; with `stamps: { ok: true, routes: { small: { scored: ['plugin/engine/briefs/plan.md'] } } }`, a task naming that file -> `scored-file` / `'a scored file'`.
  - `largeWords: no-split-left names the Plan sentence at plan and the Build sentence at build; over-tasks renders limits.medium.tasks` (plan review decision 3).
  - `AC5.1: needs network gives back` -> `{ kind: 'give-back-need', task: 1, word: 'network', words: 'to add the package yaml' }`.
  - `AC5.2: needs github with empty doneWhen passes`.
  - `AC5.3: github with doneWhen [2] gives back`.
  - `AC5.4: needs other passes`.
  - `AC6.1: task 2 at 71000 tokens against may 60000 is a split naming 2`: `sizeOfTask = (t) => (t.n === 2 ? { tokens: 71000, may: 60000, fits: false } : { tokens: 1, may: 60000, fits: true })` -> `{ kind: 'split', tasks: [2] }`.
  - `AC9.1: tasks 2 and 4 on screen paths give back for task 2 and its first refused file`: task 2 names `['src/ok.js', 'src/ui/a.tsx', 'src/ui/b.tsx']` -> `file: 'src/ui/a.tsx'`. `AC9.2: tasks 2 and 4 that do not fit split naming 2 and 4` -> `tasks: [2, 4]`.
  - `the order: large before replan before path before need before split`: one plan that breaks every rule gets each verdict in turn as the earlier breaks are removed.
  - `taskVisitParts: the shared part is convention, issue, plan; the task's own is task then its files`: assert the `kind` sequence and that an absent file is a `key-file` of 0 chars.
  - `AC12.1 (pure): checkPlan reads no file and calls only its injected functions`: a `sizeOfTask` that counts its calls is called once per task on a plan that reaches the split rule.

- [ ] **Step 2: Run the tests and see them fail**

Run: `node --test tests/bin-lib/engine/plan-check.test.js`
Expected: FAIL, `Cannot find module '../../../plugin/bin/lib/engine/plan-check'`.

- [ ] **Step 3: Implement `checkPlan`, `largeWords`, `taskVisitParts` and `sizeOfTaskFor` in `plugin/bin/lib/engine/plan-check.js`.** The first match decides, in this order: `planState` `too-large`/`ceiling`; `plan.tasks.length > proc.limits.medium.tasks`; replan (every `doneWhen` number no task's `doneWhen` holds, every task with `files.length === 0`, both lists in ascending order); per task in number order, `pathReason(task.files, { card, release })` (the first non-null decides); per task, then per need in order, a need with `word !== 'other'` and not (`word === 'github'` with an empty `doneWhen`); `sizeOfTask` over every task, collecting the ones that do not fit; else `passed`. Put a header comment listing the verdicts as the closed set. Any state outside them throws `new Error('checkPlan: {state} is not a state the plan check knows; add it to the closed set')`, the one-line refusal the record asks for.

- [ ] **Step 4: Run the tests and see them pass**

Run: `node --test tests/bin-lib/engine/plan-check.test.js`
Expected: PASS, 0 failures.

- [ ] **Step 5: Commit**

```bash
git add plugin/bin/lib/engine/plan-check.js tests/bin-lib/engine/plan-check.test.js
git commit -m "Add the plan check's closed verdict — checkPlan over the plan, done-when lines, path reasons, needs and task sizes (#7022)"
```

### Task 2: The split visit and its reply

**Role:** integration

**Files:**
- Modify: `plugin/bin/lib/engine/plan.js`: `splitInput`, `splitVisit`, `runSplit`, `splitEnd`, plus a `missing` part in `planInput`/`planVisit`
- Modify: `plugin/bin/lib/engine/plan-check.js`: `parseSplit`
- Modify: `plugin/engine/briefs/plan.md`: a "Splitting a task" section
- Modify: `plugin/engine/process.json`: `plan.write` material gains `"missing": 2000`
- Test: `tests/bin-lib/engine/plan.test.js`, `tests/bin-lib/engine/plan-check.test.js`

**Interfaces:**
- Consumes: Task 1's module. From `plan.js`: `planStep`, `keyFileTexts`, `launchReadOnly`, `launchResult` and `replyText` (from `review.js`), `judgeTry.launchEnd`.
- Produces:
  - `SPLIT_STEP = 'plan.split'` and `splitStep(proc)`.
  - `splitInput({ proc, brief, plan, n, doneWhen, files })` -> `{ text, parts, sha256 }`. `files` are `keyFileTexts` output for task `n`'s files. The parts, in order: `brief` (the plan brief, filled as `planInput` fills it), `done-when`, `plan` (`## The plan\n` + JSON), `task` (`## The task to split\nTask {n}`), then `key-file` parts as in `planInput`. `checkLimits` covers only `plan` against `plan.split`'s material, and over the limit it throws `PLAN_MATERIAL_OVER`. Key files are not refused here, as in `planInput` (plan.js: "the issue and the key files are not refused here, the visit's size says whether they fit"): a task that does not fit a build visit because of its files would otherwise always throw, and `splitVisit`'s size decides instead (plan review, cross-task contract).
  - `splitVisit({ proc, plan, n, doneWhen, workDir })` -> `{ input, fits, size }`, sized with `sizeVisit({ proc, route: 'medium', step: 'plan.split', parts })`, with `size` shaped as `sizePlanVisit`'s.
  - `runSplit({ ctx, try, input, plan, n, doneWhen, signal })`: as `runPlan`, but for `splitStep`, prefix `split`, and a reply parsed by `parseSplit`.
  - `splitEnd(r)`: the same shape as `planEnd`.
  - `planInput`/`planVisit` accept an optional `missing` string. When it is non-empty, a part `{ kind: 'missing' }` follows the note, with heading `## What the last plan missed`. `checkLimits` includes `missing`.
  - `parseSplit(text, { plan, n, doneWhen, limits })` -> `{ ok: true, plan }` | `{ ok: false, why }`. The reply is bare JSON `{ "v": 1, "tasks": [...] }`: the tasks that replace task `n`, numbered from `n` up, with `after` in the changed plan's numbers. Splice them in place of task `n`. A later task with old number `m > n` becomes `m + k - 1`. In a later task's `after`, an `x < n` stays, `x === n` becomes every replacement number `n..n+k-1`, and `x > n` becomes `x + k - 1`. Then run `validatePlan` over the whole changed plan with `planLimit: limits.medium.plan`. Not JSON, not valid, or `tasks: []` -> `ok: false`, with `why` naming which.

- [ ] **Step 1: Write the failing tests.**
  - In `plan-check.test.js`:
    - `parseSplit: two tasks replace task 2 of 4, giving 5 tasks with later numbers and after lines moved`: the old task 3 has `after: [2]`, and the changed task 4 has `after: [2, 3]`.
    - `parseSplit: not JSON, an invalid plan, and an empty tasks list are refused, each naming why`.
    - `a reply whose after names the replaced task's old number past the split is renumbered`, which pins the Review Focus line.
  - In `plan.test.js`:
    - `splitInput: parts are brief, done-when, plan, task, then key files; sizes add up to the text`.
    - `splitVisit: a visit over plan.split's share does not fit`.
    - `planInput: a missing text adds a missing part under its heading; none adds nothing`.

- [ ] **Step 2: Run them and see them fail**

Run: `node --test tests/bin-lib/engine/plan-check.test.js tests/bin-lib/engine/plan.test.js`
Expected: FAIL after Step 1, `parseSplit is not a function` / `splitInput is not a function`.

- [ ] **Step 3: Implement** the interfaces above. Make `runPlan`'s body a shared `runReadOnlyPlan({ ctx, step, prefix, try, input, parse, signal })`, so `runPlan` and `runSplit` are thin and judged the same way. In `plan.md`, after "Your reply", add a section of at most about 600 characters, "When you are sent a plan and one task to split", in the brief's voice: "Reply with only the tasks that replace that task, numbered from its number up, smaller so each is built in a visit of its own. Keep every other task as it is; do not repeat them. `after` uses the numbers of the changed plan." In `process.json`, add `"missing": 2000` to `plan.write`'s `material`.

- [ ] **Step 4: Run them and the fit and stamp tests**

Run: `node --test tests/bin-lib/engine/plan-check.test.js tests/bin-lib/engine/plan.test.js tests/bin-lib/engine/process-fit.test.js tests/bin-lib/engine/scored-stamp.test.js tests/bin-lib/engine/shapes.test.js`
Expected: PASS. A process-fit pin that lists `plan.write`'s material kinds, or a measured `plan` brief over its 900-token pin, is updated to the new value in the same commit. A red `scored-stamp` means the edit reached the small route's part: stop and report it.

- [ ] **Step 5: Commit**

```bash
git add plugin/bin/lib/engine/plan.js plugin/bin/lib/engine/plan-check.js plugin/engine/briefs/plan.md plugin/engine/process.json tests/bin-lib/engine/plan.test.js tests/bin-lib/engine/plan-check.test.js
git commit -m "Add the planner split visit and its reply — splitInput, runSplit, parseSplit, and the replan's missing material (#7022)"
```

### Task 3: Checkpoint keys and the phases after the plan

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/checkpoint.js`: the additive keys `splits`, `splitting` and `planEnds`; `phaseOf` for `plan.check` and `plan.split`; the header comment
- Modify: `plugin/bin/lib/engine/answer-read.js`: `STATION` gains `split: 'Plan'` and `task: 'Build'`
- Modify: `docs/engine-files.md`: the plan station's checkpoint keys paragraph (line ~294)
- Test: `tests/bin-lib/engine/checkpoint.test.js`

**Interfaces:**
- Produces:
  - Checkpoint keys:
    - `splits`: a non-negative integer, the splits used.
    - `splitting`: an integer of 1 or more, the task the running split replaces.
    - `planEnds`: an array of end entries, the `plan.write` visit's ends kept while a split runs.
  - `phaseOf`:
    - `last` at `plan.check` -> `'task'`, the medium route's first build phase (One task a visit adds what follows it).
    - `last` at `plan.split` with `try > ends.length` -> `'plan-check'`.
    - `last` at `plan.split` with `try <= ends.length` -> `'split'`.

- [ ] **Step 1: Write the failing tests** in `checkpoint.test.js`:
  - `AC8.2 phaseOf: plan.check leads to task`.
  - `phaseOf: plan.split at try 0 or a used try leads to split, a passed split back to plan-check`.
  - `splits, splitting and planEnds validate when present and are refused when malformed` (`splits: -1`, `splitting: 0`, `planEnds: 'x'`).

- [ ] **Step 2: Run them and see them fail**

Run: `node --test tests/bin-lib/engine/checkpoint.test.js`
Expected: FAIL after Step 1. `phaseOf` returns `'unknown'`, and the malformed keys pass.

- [ ] **Step 3: Implement** the keys in the additive-key table beside `planState`/`planSize`, reusing the `ends` row's entry check for `planEnds`. Implement the `phaseOf` branches and the `answer-read.js` map entries. Extend the `docs/engine-files.md` paragraph that names `planState`, `planInput` and `planSize` with the three new keys, one clause each.

- [ ] **Step 4: Run them and their neighbours**

Run: `node --test tests/bin-lib/engine/checkpoint.test.js tests/bin-lib/engine/answer-read.test.js tests/bin-lib/engine/engine-files-doc.test.js tests/bin-lib/engine/status.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add plugin/bin/lib/engine/checkpoint.js plugin/bin/lib/engine/answer-read.js docs/engine-files.md tests/bin-lib/engine/checkpoint.test.js
git commit -m "Add the plan check's checkpoint keys and phases — splits, splitting, planEnds, plan.check to task, plan.split to split (#7022)"
```

### Task 4: The give-back act's large form at Plan

**Role:** integration

**Files:**
- Modify: `plugin/bin/lib/engine/give-back.js`: `givenBackComment`
- Test: `tests/bin-lib/engine/give-back.test.js`

**Interfaces:**
- Produces: `givenBackComment({ where: 'plan', need: 'large', words })`.
  - The first line is `The engine gives this item back: {words}.`, with `{words}` shown through the act's own `wordsOf`.
  - The second line is `  Nothing was built.`
  - The last sentence is the Plan one: "Otherwise the planner gives\n  it back again, for the price of another plan."
  - `where: 'build'` large keeps today's text, byte for byte.
  - `lineOfResult(where, need)` names the station for a large give-back too: `'given back at Plan: large'` when `where` is `plan`, today's `'given back at Build: proved large'` when it is `build` (plan review, undecided behaviour: AC8's run result must not name Build for a Plan give-back).

- [ ] **Step 1: Write the failing tests**
  - `the Plan large form names its cause, keeps the Build large form, and reads back as large`: assert the first line for `words: 'the plan needs more than 8 tasks'`. Assert that `readGivenBack(comment).need === 'large'`. Assert that the Build large comment is unchanged against its existing pinned text.
  - `a large give-back at Plan ends the run with given back at Plan: large; at Build it stays given back at Build: proved large`.

- [ ] **Step 2: Run it and see it fail**

Run: `node --test tests/bin-lib/engine/give-back.test.js`
Expected: FAIL after Step 1. The first line is the Build reason.

- [ ] **Step 3: Implement** the branch in `givenBackComment`'s `large` head and in `lastSentence`.

- [ ] **Step 4: Run it and the readers**

Run: `node --test tests/bin-lib/engine/give-back.test.js tests/bin-lib/engine/run-item-give-back.test.js tests/bin-lib/engine/door.test.js tests/bin-lib/engine/status.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add plugin/bin/lib/engine/give-back.js tests/bin-lib/engine/give-back.test.js
git commit -m "Name the Plan cause in the give-back act's large form — a plan given back as large no longer prints the Build reason (#7022)"
```

### Task 5: The plan check phase in the step machine

**Role:** judgment
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/run-item.js`:
  - Add `planCheckPhase`, called for phase `plan-check` (it replaces the `writtenPlan`-then-fault branch in `drive`).
  - Pass `missing` from `material.json` to `planVisit` in `planPhase`.
  - Make `judgePlan`'s pass drop `missing` from `material.json`.
  - Update the header comment's step table.
- Modify: `plugin/bin/lib/engine/plan-check.js`: `startSplit(s, cp, n, { event })` and `splitTask(s, cp, n)`
- Test: `tests/bin-lib/engine/run-item-plan.test.js`

**Interfaces:**
- Consumes: Tasks 1-4. From `run-item.js` / `item-state.js`: `mv`, `put`, `hold`, `writtenPlan(s)` and `admittedForPlan(s)`. Also `giveBack.giveBack(s, cp, { where: 'plan', need, words, spent: giveBack.spentOf(s), built: null, route })`.
- Produces:
  - `planCheckPhase(s, cp)` (internal to `run-item.js`).
    - `card` is `admitted.projectCard` and `release` is `s.deps.release || loadRelease({ process: s.proc })`.
    - `sizeOfTask` is `sizeOfTaskFor({ proc: s.proc, issue: admitted.issue.body, card, workDir: s.workDir })`. Call `ensureCopy(s, cp)` first, since the files are read from the working copy.
    - The move for each verdict, where `F(outcome)` is the event `{ kind: 'finished', station: 'plan', step: 'check', try: 1, outcome, ms }`:

| Verdict | Move | Then |
|---|---|---|
| `passed` | `mv(s, { last: { station: 'plan', step: 'check', try: 1 }, planEnds: undefined }, F('passed'))` | `null`. The next phase is `task`, still unknown to this engine, so the loop's checkpoint fault for it stays until One task a visit. |
| `split` | if `(cp.splits \|\| 0) >= limits.medium.splits`, as give-back-large `no-split-left`; else `startSplit(s, cp, tasks[0], { event: F('split') })` | `null` |
| `give-back-large` | `mv(s, {}, F('given-back'))` | `giveBack(... need: 'large', words: largeWords(cause, s.proc, 'plan'))` |
| `give-back-path` | `mv(s, {}, F('given-back'))` | `giveBack(... need: 'protected', words: \`${file}: ${words}\`)` |
| `give-back-need` | `mv(s, {}, F('given-back'))` | `giveBack(... need: word, words: \`${words} (task ${task})\`)` |
| `replan` | write `material.json` `{ ...readMaterial, missing }`, then `mv(s, { ends: [...prior, { outcome: 'ended', reason: 'replan', card: 'invalid' }], last: { ...PLAN_WRITE, try: prior.length + 1 }, planState: undefined, planInput: undefined, planSize: undefined, planEnds: undefined }, F('replan'))` | `null`. `planPhase` then runs the next try, or the `no-valid-card` hold. |

    - For `replan`, `prior` is `cp.ends` when `last` is `plan.write`, else `cp.planEnds || []`.
    - The `missing` text is one line per gap: "The last plan left done-when line {n} to no task." and "Task {n} names no files."
  - `startSplit(s, cp, n, { event })`: one move (`mv` with `event`, or `put` when `event` is absent) to `{ last: { ...PLAN_SPLIT, try: 0 }, ends: [], splitting: n, planEnds: <cp.ends when last is plan.write, else cp.planEnds>, restarts: without(cp.restarts, ['plan.split', 'silences']) }`.
  - `splitTask(s, cp, n)` -> `{ kind: 'give-back-large', cause: 'no-split-left' }` when `(cp.splits || 0) >= s.proc.limits.medium.splits`, with no move and no launch; else `startSplit(s, cp, n)` and `null`. Its caller (One task a visit, at Build) words the give-back with `largeWords('no-split-left', proc, 'build')`, the Build sentence; the plan check's own third split uses the Plan sentence (plan review decision 3).

- [ ] **Step 1: Write the failing tests** in `run-item-plan.test.js`. Use its `mediumAt`, `reply` and `go` and a `w.deps.release` stub `{ protectedNames: ['.github/workflows'], stamps: { ok: false } }`. Change the existing tests' `unknownStep` helper to accept the step named by the new phase (`plan · check`) wherever a plan now passes the check. Note any expected-text edit in the commit message.
  - `AC1.1 run: a 9-task plan gives the item back as large at Plan, with one finished plan.check event and no build.task visit`.
  - `AC2.2: a plan visit at the ceiling gives back as large with one plan launch in all`.
  - `AC3.1 run: a replan sends the planner what is missing and the second plan passes the check`: assert that the second launch's input contains `## What the last plan missed` and "done-when line 3".
  - `AC11.1: a replan with the plan.write tries used holds the item no-valid-card at plan · write`: the first try invalid, the second passes with a gap, then the hold.
  - `a replan after a split uses the plan visit's ends kept from before the split` (Review Focus).
  - `AC8.1: a give-back at Plan calls giveBack once with where plan; the run ends with the act's result and no build.task visit starts`: wrap `giveBack.giveBack` on the module export.
  - `AC12.1 run: every event the plan check writes validates`: run `shapes.validateEvent` over every plan-station event of the runs above.
  - `AC13.1: no plan check posts a question; the only held event is no-valid-card`: over the runs above, `held` events filtered to reason != `no-valid-card` is empty, and no question comment is posted.
  - `AC14.1: with the real act and a fake GitHub, a network need posts the drawn comment`. Turn the setting on (admit.json `wider: true`). Use task 2's `needs: [{ word: 'network', words: 'to add the package yaml', doneWhen: [] }]`. Assert one comment whose lines 1-2 equal "The engine gives this item back at Plan: the work needs something no engine worker may do." and "  Needs, in the planner's words and not checked: the network, to add the package yaml (task 2)". Assert that it ends with the marker `<!-- engine-given-back {repo}#{n} network -->`.

- [ ] **Step 2: Run them and see them fail**

Run: `node --test tests/bin-lib/engine/run-item-plan.test.js`
Expected: FAIL after Step 1. The new tests reach the "not one this engine knows" fault at `plan · write`.

- [ ] **Step 3: Implement** the table above.

- [ ] **Step 4: Run them and the engine's run-item suites**

Write the list `tests/bin-lib/engine/run-item-plan.test.js`, `tests/bin-lib/engine/run-item.test.js`, `tests/bin-lib/engine/run-item-give-back.test.js`, `tests/bin-lib/engine/process-fit.test.js` and `tests/bin-lib/engine/scored-stamp.test.js` to a scratch file with the Write tool. Then run `node tools/run-tests.js --files-from {scratch}/list.txt`.
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add plugin/bin/lib/engine/run-item.js plugin/bin/lib/engine/plan-check.js tests/bin-lib/engine/run-item-plan.test.js
git commit -m "Run the plan check in the step machine — pass, split, replan or give back at Plan, no question asked (#7022)"
```

### Task 6: The split phase in the step machine

**Role:** judgment
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/run-item.js`:
  - Add `splitPhase` for phase `split`, and `judgeSplit`.
  - In `afterWorker`: `where === PLAN_SPLIT` takes the split step's `tries` and `judgeSplit`, and `end.givesBack.where` is used when it is set (default `'build'`).
  - In `silenceFault`: a `PLAN_SPLIT` rewind, like `PLAN_WRITE`'s.
  - In the restart step map (line ~1087): add `plan.split`.
- Test: `tests/bin-lib/engine/run-item-plan.test.js`

**Interfaces:**
- Consumes:
  - Task 2's `splitVisit`, `runSplit` and `splitEnd`.
  - Task 5's `startSplit` and `planCheckPhase`.
  - `startWorker(s, cp, PLAN_SPLIT, { prefix: 'split', tryNo, step, extra: { ends } })` and `afterWorker`.
- Produces: `splitPhase(s, cp)`:
  - `tries.afterEnds` over `cp.ends` with `plan.split`'s `tries`. A `hold` verdict gives `hold(s, { reason: 'no-valid-card', where: PLAN_SPLIT, ... })`, and a fault verdict gives `silenceFault`.
  - Then `splitVisit` over `writtenPlan(s)`, `cp.splitting` and the task's files. A visit that does not fit gives back as large at once, `words: 'the split visit is too large to start'`, with no launch.
  - Otherwise `pickGate`, `accountFor`, `startWorker`, `runSplit` and `afterWorker(where: PLAN_SPLIT)`.
- Produces: `judgeSplit(s, cp, r, ends)`:
  - `early`: as in `judgePlan`.
  - `ceiling` -> `{ givesBack: { where: 'plan', need: 'large', words: 'the split visit ended at the ceiling', built: null, route } }`.
  - `passed` -> write `scrubPlan(changed, s.scrub)` to `plan.json` and return `{ passed: true, patch: { splits: (cp.splits || 0) + 1, splitting: undefined }, closing: { outcome: 'passed', tasks: changed.tasks.length } }`.
  - Anything else -> an `{ entry, patch }` as `judgePlan`'s, at `PLAN_SPLIT`.
  - A split reply that leaves the task unchanged still passes and still uses its split.

- [ ] **Step 1: Write the failing tests** in `run-item-plan.test.js`. Use a `w.deps` seam or a module-export wrap of `planCheck.sizeOfTaskFor` that makes task 2 not fit until the plan has 5 tasks.
  - `AC6.1 AC6.2 run: task 2 does not fit, one split of two smaller tasks, the plan is checked again and passes: splits 1, 5 tasks`: assert the plan-station event sequence:
    - `started:write#1`, `finished:write#1`
    - `finished:check#1=split`
    - `started:split#1`, `finished:split#1=passed`
    - `finished:check#1=passed`
  - `AC7.1: splitTask with splits at 2 returns give-back-large no-split-left and launches no planner`: call `splitTask` directly on a checkpoint with `splits: 2`.
  - `AC7.2: a third split asked by the check gives the item back as large, no-split-left`.
  - `AC9.3: tasks 2 and 4 that do not fit split task 2 first`: the first split launch's input names "Task 2".
  - `AC10.1: a split reply that is not JSON, then one that is: two plan.split launches and the plan is checked again`.
  - `AC10.2: two invalid split replies hold the item no-valid-card at plan · split and no build.task visit starts`.
  - `a split visit at the ceiling gives back as large at once`.
  - `a split visit too large to start gives back as large with no launch`.
  - `a kill during the split worker repeats plan · split` (Review Focus; `hang: true` on the fake worker, then a second engine): the second run launches `split-*`, not `plan-*`.

- [ ] **Step 2: Run them and see them fail**

Run: `node --test tests/bin-lib/engine/run-item-plan.test.js`
Expected: FAIL after Step 1. Phase `split` reaches the unknown-step fault.

- [ ] **Step 3: Implement** the interfaces above.

- [ ] **Step 4: Run them and the run-item suites** with the `--files-from` list from Task 5.
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add plugin/bin/lib/engine/run-item.js tests/bin-lib/engine/run-item-plan.test.js
git commit -m "Run the planner split in the step machine — up to two splits an item, a ceiling or no valid reply ends it (#7022)"
```

### Task 7: The replay score tool runs the plan check on the medium route

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `tools/engine-replay-score/score-item.js`: a `planCheckTries` that mirrors `planCheckPhase` and `splitPhase`, called after `planTries` writes a plan
- Test: `tests/engine-replay-score/score-item.test.js`
- Modify: `.claude/skills/engine-replay-harness/SKILL.md`: add `planCheckTries` to the mirror list ("`planCheckTries` follows `planCheckPhase` and `splitPhase`")

**Interfaces:**
- Consumes:
  - `checkPlan`, `sizeOfTaskFor`, `parseSplit` and `largeWords` (plan-check.js).
  - `splitVisit`, `runSplit` and `splitEnd` (plan.js).
  - `door.pathReason` with `release = loadRelease({ process: proc })` and `card = projectCard`.
- Produces: `planCheckTries({ ctx, itemDir, workDir, issue, proc, projectCard, signal, scrub, planned })` -> `{ verdict: 'passed' | 'given-back' | 'held', need?, splits, tokens }`.
  - It runs `checkPlan` and up to `limits.medium.splits` splits, each with up to `plan.split`'s `tries`.
  - A replan re-runs `planTries` with `missing` and counts against `plan.write`'s tries.
  - A give-back ends the item: the line carries `givenBack` (the need) and `failed: given back`, and no Build runs.
  - `passed` goes on to Build as today.
  - The split's tokens join the plan's in `tokens` and `points` (the write model).

- [ ] **Step 1: Write the failing tests** with the file's `planLauncher`, extended so a `split-` worker replies with a scripted split:
  - `AC15.1: a medium run whose scripted plan has a task that does not fit runs the plan check and one split for that item`. The fake plan has one task whose `build.task` visit does not fit while its `plan.split` visit does: the build visit also carries the conventions the files map to and the issue, the split visit does not. Give the fixture a convention mapped to the task's files and several medium files (for example three files of 55000 characters and a 20000-character convention), and assert both preconditions in the test with `sizeOfTaskFor(...)` (`fits: false`) and `splitVisit(...)` (`fits: true`) before asserting the launch. Assert one `split-` launch, `r.line.planState === 'written'`, and that Build ran.
  - `AC15.2: a run without --route medium does not`: no `split-` launch and no check.
  - `a medium plan naming a network need is given back at Plan: givenBack network, failed given back, no Build`.

- [ ] **Step 2: Run them and see them fail**

Run: `node --test tests/engine-replay-score/score-item.test.js`
Expected: FAIL after Step 1. No `split-` launch.

- [ ] **Step 3: Implement `planCheckTries`** in `score()`'s step 4a, right after a written plan. Put a comment naming `planCheckPhase` and `splitPhase` as what it follows.

- [ ] **Step 4: Run it and the CLI test**

Run: `node --test tests/engine-replay-score/score-item.test.js tests/engine-replay-score/cli.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add tools/engine-replay-score/score-item.js tests/engine-replay-score/score-item.test.js .claude/skills/engine-replay-harness/SKILL.md
git commit -m "Replay the plan check and the planner split on the medium route — the score tool mirrors planCheckPhase and splitPhase (#7022)"
```
