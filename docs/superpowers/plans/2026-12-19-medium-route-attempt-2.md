# Medium Route Attempt 2 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** On the medium route, a task whose tries end on a repeated partial card goes to the planner's split, handed the card's `Open:` text. The plan brief says what a need is and which paths no worker writes, the task brief says a handed partial card's `Open:` lines are the worker's work, and `limits.medium.tripsPerItem` goes from 6 to 8.

**Architecture:** `judge-try.js` (shared by the engine and the replay harness) records a partial card's `Open:` text on the try's end entry and owns the one decision "is this a hold that should split instead" (`partialSplitEnd`). `run-item.js`'s `taskPhase` and the harness's `buildTries`/`taskBuilds` both ask it. When a split is left they route to the existing split path, which writes the text into a new `work-left` material kind that `plan.js`'s `splitVisit` sends under its own heading. The briefs and the limit are data edits.

**Tech Stack:** Node 18+ CommonJS, `node --test`.

**Spec:** `.claude-tweaks/pipelines/2026-12-19T192149-spec-7216/work/7216-spec.md` (record #7216)

**Scope keywords:** partialSplitEnd, work-left, tripsPerItem, WORK_LEFT_MAX

## Global Constraints

- Change nothing the small route's stamp hashes: `plugin/engine/briefs/implement.md`, `plugin/engine/briefs/needs.md`, `plugin/engine/briefs/review.md`, `docs/workers/**`, and every top-level key of `plugin/engine/process.json` other than `routes`/`stations`/`limits` (so never touch `fit`, `roundTrips`, `worker`, `handoffCard`). Only `stations.plan`'s `split` step, the `limits.medium` block, `briefs/plan.md` and `briefs/task.md` change among scored files.
- Never write `plugin/engine/scored.json` and never run `tools/engine-replay-score.js`. `tests/bin-lib/engine/scored-stamp.test.js` AC10.1 goes red for the **medium** route only. That is expected; its error list must not name the small route. Never weaken `stamp.js` or the stamp test.
- `tries.afterEnds` is not changed (the small route's `implementPhase`, the plan station and Review share it).
- Brief pins stay: `fit.briefs.task` and `fit.briefs.plan` are 900 tokens at 3 characters, so each brief stays at or under 2,700 characters.
- `WORK_LEFT_MAX` = 2000 characters, the same number as `plan.split.material['work-left']` in `process.json`.
- Worker-facing text written by code: the split visit heading is exactly `## What the build visits left undone`.
- Run tests with `node --test <file>` only (one file or a few). Never `npm test -- --full`.

## Review Focus

1. A partial card with no `Open:` line, or an empty one. The split still happens and no `work-left` part is sent: test in Task 2 (`splitInput` without `workLeft`) and Task 3 (split with an empty `open`).
2. `Open:` text longer than 2,000 characters. It is cut to `WORK_LEFT_MAX` and never refused as material over its limit: test in Task 1.
3. A silent last try after a partial one. The decision reads the last non-silence end, as `afterEnds`' hold does: test in Task 1.
4. An engine killed between writing `work-left` and `splitTask`'s move. The rerun splits once with the same text: test in Task 3.
5. A passed split leaves no `work-left` in material.json, so a later unrelated split never inherits stale text: test in Task 3.

---

### Task 1: The shared decision in judge-try.js

**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/judge-try.js` (`buildEnd`, new `partialSplitEnd`, `WORK_LEFT_MAX`, exports)
- Test: `tests/bin-lib/engine/judge-try.test.js`

**Interfaces:**
- Produces: `WORK_LEFT_MAX = 2000`. `buildEnd(r, stage, opts)` returns, for an ended try with a `partial` card, `{ entry: { outcome: 'ended', reason: null, card: 'partial', open } }`, where `open` is the card's `Open:` section (`shapes.cardOpenReading` over `r.card.text` split on `\n` after `\r\n` normalisation, lines joined with `\n`, trimmed, cut to `WORK_LEFT_MAX` characters). The key is present only when that text is non-empty. Every other entry is unchanged.
- Produces: `partialSplitEnd(ends: object[]) -> object | null`. The deciding end is the last end whose `tries.familyOf` is not `silence`, else the last end. Returns that end when `outcome === 'ended' && card === 'partial'`, else `null`. An empty `ends` returns `null`.

- [ ] **Step 1: Write the failing tests** in `judge-try.test.js`:
  - `buildEnd keeps a partial card's Open: text on its entry`: an ended `r` whose card text is `cardWith({ status: 'partial', open: 'AC2 merge variant untested.\nAC14 a/b not tested.', needs: '' })` (use the file's existing helper; drop the Needs line). Assert `entry.open === 'AC2 merge variant untested.\nAC14 a/b not tested.'` (or the section exactly as `cardOpenReading` returns it, trimmed).
  - `buildEnd cuts the Open: text at WORK_LEFT_MAX`: Open text of 5,000 `x`. Assert `entry.open.length === judgeTry.WORK_LEFT_MAX` and `WORK_LEFT_MAX === 2000`.
  - `a partial card with no Open text gets no open key`: assert `!('open' in entry)`.
  - `partialSplitEnd`:
    - `[ceilingTurns, partial]` gives the partial end.
    - `[partial, partial]` gives the second.
    - `[partial, ceilingTurns]` gives null.
    - `[partial, {outcome:'ended',card:'none'}]` gives null.
    - `[partial, silenceEnd]` gives the partial (silence skipped).
    - `[]` gives null.
    - `[{outcome:'died',...}, {outcome:'died'}]` gives null.
- [ ] **Step 2: Run** `node --test tests/bin-lib/engine/judge-try.test.js`. Expected: FAIL, with `partialSplitEnd` not a function and `open` undefined.
- [ ] **Step 3: Implement** in `judge-try.js`, requiring `cardOpenReading` from `./shapes`. Add `partialSplitEnd` and `WORK_LEFT_MAX` to `module.exports`, and update the header comment.
- [ ] **Step 4: Return-shape widening sweep.** Grep for literal assertions on a partial entry: `git grep -n "card: 'partial'" -- tests`. Run `node --test tests/bin-lib/engine/judge-try.test.js tests/bin-lib/engine/run-item.test.js tests/engine-replay-score/score-item.test.js tests/bin-lib/engine/checkpoint.test.js`. Fix only assertions that now see the added `open` key, by adding the expected `open` value, never by removing the field. Expected: PASS. (The `checkpoint.js` `ends` validator accepts extra keys, line ~101.)
- [ ] **Step 5: Commit** `git add plugin/bin/lib/engine/judge-try.js tests/bin-lib/engine/judge-try.test.js` (plus any test file touched in Step 4), message `Keep a partial card's Open: text on its end — judge-try partialSplitEnd (#7216)`.

### Task 2: The split visit carries the work left

**Files:**
- Modify: `plugin/bin/lib/engine/plan.js:145-191` (`splitInput`, `splitVisit`)
- Modify: `plugin/engine/process.json` (`stations.plan` split step `material`: add `"work-left": 2000`)
- Test: `tests/bin-lib/engine/plan.test.js`, `tests/bin-lib/engine/process-fit.test.js` (run only)

**Interfaces:**
- Consumes: nothing from Task 1, though the number matches `WORK_LEFT_MAX`.
- Produces: `splitInput({ proc, brief, plan, n, doneWhen, files, refused, workLeft })` and `splitVisit({ proc, plan, n, doneWhen, workDir, refused, workLeft })`.
  - When `workLeft` is a non-empty string, a part `{ kind: 'work-left', text: '\n\n## What the build visits left undone\nThe task's build tries ended twice on a partial card. Its Open: lines, a guide to where to cut; your tasks still cover the whole task:\n' + workLeft }` sits after `task-files` (or after `task` when there are no files) and before the refused pieces.
  - `checkLimits` gets `'work-left': workLeft` only when present, so an over-limit value throws `PLAN_MATERIAL_OVER` like the other kinds.
  - With `workLeft` undefined or `''`, the parts are exactly as today.
  - `splitVisit` drops `workLeft` when the visit does not fit with it, as it already drops `refused` (spec's Plan Review Clarifications). The fallback order: drop `refused` first, then `workLeft`. A visit that still does not fit is `fits: false`, as today.

- [ ] **Step 1: Write the failing tests** in `plan.test.js`:
  - `splitInput with workLeft adds a work-left part after the task's files`: parts' kinds equal `['brief','done-when','plan','task','task-files','work-left']`, and the text includes `'## What the build visits left undone'` and the workLeft string.
  - `splitInput without workLeft is unchanged`: kinds equal the existing five.
  - `a workLeft over plan.split's work-left material is refused`: `'x'.repeat(plan.splitStep(proc).material['work-left'] + 1)` throws with `code === plan.PLAN_MATERIAL_OVER`.
  - `splitVisit passes workLeft through`: `v.input.text` includes it.
  - `splitVisit sends the split without workLeft when the visit does not fit with it`: a proc copy whose `plan.split` context is lowered until the visit fits without the work-left part but not with it. Assert `v.fits === true` and `!v.input.parts.some((p) => p.kind === 'work-left')`.
- [ ] **Step 2: Run** `node --test tests/bin-lib/engine/plan.test.js`. Expected: FAIL (no work-left part; `material['work-left']` undefined).
- [ ] **Step 3: Implement** the two signatures and the `process.json` material key (2-space JSON style as in the file, key after `"task-files"`). Update `splitInput`'s header comment.
- [ ] **Step 4: Run** `node --test tests/bin-lib/engine/plan.test.js tests/bin-lib/engine/process-fit.test.js tests/bin-lib/engine/scored-stamp.test.js`. Expected: plan and process-fit pass. In scored-stamp, AC10.1 may fail for the **medium** route only. Confirm its message names `process.json` and `the medium route`, and no small-route line. Every other scored-stamp test passes.
- [ ] **Step 5: Commit** `plugin/bin/lib/engine/plan.js plugin/engine/process.json tests/bin-lib/engine/plan.test.js`, message `Send a split the work its task's tries left — work-left material (#7216)`.

### Task 3: The engine splits on a repeated partial card

**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/run-item.js`:
  - `taskPhase` (~995-1007)
  - `splitPath` (~1059-1073)
  - `splitPhase` (~480-484)
  - `judgeSplit` (~744), whose drop list gains `'work-left'`
  - `finishSplit` (~1918), whose drop list gains `'work-left'`
- Test: `tests/bin-lib/engine/run-item-task.test.js`, `tests/bin-lib/engine/run-item-plan.test.js`

**Interfaces:**
- Consumes: `judgeTry.partialSplitEnd(ends)` and `entry.open` (Task 1); `planMod.splitVisit({ ..., workLeft })` (Task 2); `planCheck.noSplitLeft(cp.splits, s.proc)`.
- Produces: `splitPath(s, cp, n, { workLeft } = {})`. When `workLeft` is a non-empty string, it writes `material['work-left'] = workLeft` (cut to `judgeTry.WORK_LEFT_MAX`) into material.json, then does what it does today: puts `tasks.split` and calls `splitTask`. Writing material first means a kill before `splitTask`'s move reruns into the same `splitPath` with the same text. `splitPhase` passes `material['work-left']` to `splitVisit` as `workLeft`. A passed split drops `work-left` along with `splitRefused`.
- `taskPhase` decision, placed in the `verdict.kind === 'hold'` branch before the existing hold:
  `if (verdict.reason === 'ceiling' && !planCheck.noSplitLeft(cp.splits, s.proc)) { const p = judgeTry.partialSplitEnd(cp.ends); if (p) { s.say(\`\${stepColumn(TASK)}partial card twice → task \${n} goes to the planner's split\`); return splitPath(s, cp, n, { workLeft: p.open }); } }`
  Otherwise the hold is exactly today's.

- [ ] **Step 1: Write the failing tests.**
  - In `run-item-task.test.js`, using the file's `mediumAtCheck`, `edit`, `cardText`, `fakeSplit`, `runToTest` helpers (and a helper that puts `Open:` text in the card: `cardText('partial')` with `'Open: nothing.'` replaced):
    - `AC1: two partial ends of a task with a split left reach splitTask once with the Open text in material, and write no hold`: queue `edit('v1')`, then two partial edits for task 2 whose Open is `'tests for AC14 left'`, then `...edits(5)`. Assert:
      - `calls` deep-equals `[{ n: 2, split: { n: 2, of: 5 } }]`;
      - no `held` event;
      - while the fake split ran, material.json's `work-left` included `'tests for AC14 left'` (capture it inside the fake: wrap `fakeSplit` to read `checkpointMod.readMaterial(w.itemDir)`);
      - `r.end === 'tested'`;
      - inside the fake split, `checkpoint.tasksOf(cp).split` deep-equals `{ n: 2, of: 5 }`; after the run, `w.cp().splits === 1`.
    - **Replace** `AC12.1` (ceiling turns, then partial). With a split left it now splits: rename it `AC2: a turns ceiling then a partial card goes to the split`, assert `calls` has one entry for task 2, and keep the original hold assertions in a new test `AC3: with no split left, a turns ceiling then a partial card holds at Build naming the task, as before`. That one writes `splits: 2` into the checkpoint before the run (`checkpointMod.bump`, as other tests do), and uses `deps.splitTask: () => assert.fail()`.
    - `AC3: two partial ends with no split left hold with reason ceiling` (same setup with `splits: 2`).
    - `AC4: a partial then a turns ceiling holds as today; two no-valid-card ends hold as today` (`splitTask` asserting fail).
    - `AC6: a kill after the work-left write and before splitTask's move`. `deps.splitTask` throws on the first engine; assert material.json holds `work-left` and `last` is still `build · task`. Then `secondEngine(w)` with `fakeSplit`: `calls` has one entry, the task is not launched again on the same input, and no hold. Model it on the existing test at ~682.
  - In `run-item-plan.test.js` (real `splitTask` and split planner, like `AC6.1 AC6.2 run` at ~648): `a task held twice on a partial card is split by the planner, whose input carries the Open text under its heading, and a passed split leaves no work-left in material.json`. Assert the split launch input includes `'## What the build visits left undone'` and the Open text, and `!('work-left' in checkpointMod.readMaterial(w.itemDir))` after the split passes.
- [ ] **Step 2: Run** `node --test tests/bin-lib/engine/run-item-task.test.js tests/bin-lib/engine/run-item-plan.test.js`. Expected: the new tests FAIL (held with reason ceiling).
- [ ] **Step 3: Implement** the four `run-item.js` changes. Update the comments over `taskPhase`'s hold and `splitPath` ("A visit that does not fit, ended at the context ceiling, or whose tries ended twice on a partial card ...").
- [ ] **Step 4: Run** `node --test tests/bin-lib/engine/run-item-task.test.js tests/bin-lib/engine/run-item-plan.test.js tests/bin-lib/engine/run-item.test.js tests/bin-lib/engine/run-item-give-back.test.js`. Expected: PASS. `run-item.test.js`'s small-route `two ends of the ceiling-or-partial family hold with reason ceiling` (~866) is the AC5 small-route pin and must pass unchanged.
- [ ] **Step 5: Commit**, message `Split a medium task whose tries end twice on a partial card — run-item taskPhase (#7216)`.

### Task 4: The replay harness mirrors the split

**Review risk:** high

**Files:**
- Modify: `tools/engine-replay-score/score-item.js`:
  - `buildTries` (~140-200, its comment block ~121-139)
  - `taskBuilds`' `launch` call site (~552) and `splitPath` (~464)
  - `splitTries` (~766-800)
- Test: `tests/engine-replay-score/score-item.test.js`

**Interfaces:**
- Consumes: `judgeTry.partialSplitEnd` (Task 1); `planMod.splitVisit({ ..., workLeft })` (Task 2).
- Produces:
  - `buildTries({ ..., launch, canSplit = null })`. When `launch` and `canSplit` are set, the verdict is `hold` with reason `ceiling`, `canSplit()` is true, and `judgeTry.partialSplitEnd(ends)` gives an end, it returns `{ split: true, start, built: last, blocks, ceilings: ceilingsOf(), workLeft: thatEnd.open }` instead of `heldOr`. (`afterEnds`' verdict object already carries `reason`.)
  - `taskBuilds` passes `canSplit: () => !planCheck.noSplitLeft(splits, proc)`, and its `if (visit.split)` calls `splitPath(n, visit.workLeft)`.
  - `splitPath(n, workLeft)` passes `workLeft` to `splitTries`, which passes it to every `splitVisit` call.
  - With no split left, `buildTries` holds exactly as today: `'no usable end in 2 tries (a partial card)'`.

- [ ] **Step 1: Write the failing tests** in `score-item.test.js`, after the `#7022`/`#7023` medium cases (use the medium fixtures there: `score({ fx, launcher, route: 'medium', models: MEDIUM_MODELS, issue, card })` and a launcher whose task worker returns a partial card with `Open: tests for AC14 left` on both tries of task 1):
  - `a medium task whose two tries end on a partial card is split by the planner, the split visit handed the Open text, as the engine does`: assert one split launch whose input includes `'## What the build visits left undone'` and `'tests for AC14 left'`, and that the line is not held `no usable end in 2 tries (a partial card)`.
  - `with no split left, two partial ends hold as before`: a proc copy with `limits.medium.splits: 0`. Assert `r.line.held === 'no usable end in 2 tries (a partial card)'` and no split launch.
  - Run both against the engine assertion in Task 3 by name, in a comment (`mirrors run-item-task.test.js AC1/AC3`).
- [ ] **Step 2: Run** `node --test tests/engine-replay-score/score-item.test.js`. Expected: the first new test FAILS (held).
- [ ] **Step 3: Implement.** Update the mirror comments: `buildTries`' header names the new `split` cause, and `taskBuilds`' `splitPath` comment names the partial-card route.
- [ ] **Step 4: Run** `node --test tests/engine-replay-score/score-item.test.js tests/engine-replay-score/cli.test.js`. Expected: PASS (`PARITY` unchanged: it drives the small route).
- [ ] **Step 5: Commit**, message `Mirror the partial-card split in the replay harness — score-item buildTries (#7216)`.

### Task 5: Briefs, the trip limit and the docs

**Files:**
- Modify: `plugin/engine/briefs/task.md`, `plugin/engine/briefs/plan.md`, `plugin/engine/process.json` (`limits.medium.tripsPerItem` 6 → 8)
- Modify: `docs/engine-files.md` (~301: the trip limit "6" → "8", and the split sentence gains "or whose tries ended twice on a partial card (its Open: text handed to the split)"); `docs/engine-setup.md` (~194: "6 for the item" → "8 for the item", and the same split clause); `docs/journeys/follow-a-medium-item-task-by-task-7023.md` (~34, ~46, ~47: "of 6"/"at most 6" → 8)
- Modify: `.claude/skills/engine-replay-harness/SKILL.md` (the `taskBuilds` sentence: "a context ceiling, a visit that does not fit, or two partial ends with a split left (`judge-try.js`'s `partialSplitEnd`) follows `splitPath`")
- Test: `tests/bin-lib/engine/task.test.js`, `tests/bin-lib/engine/plan.test.js`, `tests/bin-lib/engine/run-item-task.test.js` (AC5.1/AC5.2)

**Exact brief edits** (each replaces one whole line or sentence; verify each old string exists once):
- task.md:
  - `The shared part above is the same for every task: the map of convention documents, the item (issue number, title, body) and the plan.` → `The shared part above is the same for every task: the map of convention documents, the item and the plan.`
  - Drop the sentence ` The other tasks have their own visits.`
  - `- The whole suite is not yours to prove. Some tests fail inside your sandbox with or without your change; the Test step runs the command as the card gives it and is the judge.` → `- The whole suite is not yours to prove: some tests fail in your sandbox anyway, and the Test step is the judge.`
  - `do not run the test command again: the Test step will` → `do not run it again: the Test step will`
  - `STATUS: partial, with what is left in Open:, only for work left undone.` → `STATUS: partial, with what is left in Open:, only for work you cannot do now. Open: lines on a card you were handed are your work: do not end on partial while you can still do them. A second partial end splits the task or holds the item.` (this wording is AC8 as clarified at plan review)
  - Result: 2,696 characters (measured on this plan's draft); must be ≤ 2,700.
- plan.md:
  - `- needs: only for something no engine worker may do. An empty list when none.` → `- needs: an empty list, unless a done-when line cannot be met by a worker that edits files here and runs the tests: a need gives the whole item back. A path guarded at Merge is written by a worker and is no need.` (the rest of that line unchanged)
  - Append to the `- files:` line: ` No worker writes under .claude/skills, .claude/hooks, .claude/agents, .claude/commands or .git: leave such a file out unless a done-when line needs the edit.`
  - Result: 2,657 characters; must be ≤ 2,700.

- [ ] **Step 1: Write the failing tests:**
  - task.test.js `the task brief says a handed partial card's Open: lines are the worker's work and a second partial end splits or holds`: `BRIEF.includes('Open: lines on a card you were handed are your work')`, `BRIEF.includes('A second partial end splits the task or holds the item')`, and `BRIEF.length <= PROC.fit.briefs.task * PROC.fit.charsPerToken`.
  - plan.test.js `the plan brief says what a need is for and names the paths no worker writes`: includes `'a need gives the whole item back'` and `'A path guarded at Merge is written by a worker and is no need'`, and each of `.claude/skills`, `.claude/hooks`, `.claude/agents`, `.claude/commands`, `.git`.
  - Rewrite run-item-task.test.js AC5.1/AC5.2 to the limit:
    - AC5.1: `tripsPerItem` trips spread over tasks with none past 2, the item's last; trips on tasks `[1,1,2,2,3,3,4,4]`, `itemTrips === 8`.
    - AC5.2: the next failure holds at Test with `8 trips back for this item, of at most 8`.
    - Add `assert.strictEqual(tripsPerItem, 8)` in AC5.1 so the limit change is pinned.
    - Build the queue lengths from `tripsPerItem` rather than literals where the helper allows.
- [ ] **Step 2: Run** `node --test tests/bin-lib/engine/task.test.js tests/bin-lib/engine/plan.test.js tests/bin-lib/engine/run-item-task.test.js`. Expected: FAIL on the new assertions.
- [ ] **Step 3: Implement** the brief edits, the `process.json` limit and the docs edits.
- [ ] **Step 4: Run** `node --test tests/bin-lib/engine/task.test.js tests/bin-lib/engine/plan.test.js tests/bin-lib/engine/run-item-task.test.js tests/bin-lib/engine/process-fit.test.js tests/bin-lib/engine/run-item-review-medium.test.js tests/bin-lib/engine/holds-task.test.js tests/engine-replay-score/score-item.test.js tests/bin-lib/engine/scored-stamp.test.js`. Expected: all pass except scored-stamp AC10.1 for the medium route (expected; no small-route line). Then `git diff origin/main -- plugin/engine/scored.json plugin/engine/briefs/implement.md plugin/engine/briefs/needs.md plugin/engine/briefs/review.md docs/workers` prints nothing, and `node -e` comparing `processPart(proc,'small')` from `tools/engine-replay-score/stamp.js` before and after shows the small hash unchanged: `node -e "const s=require('./tools/engine-replay-score/stamp.js');console.log(s.routeState(process.cwd(),'small').hash)"` prints `e470ed64379c4445127c7b339a7fbd3048bb19d6f1c38b9eee3b18461c4be780`.
- [ ] **Step 5: Commit**, message `Plan and task briefs say what a need and a partial card are; eight item trips — medium route (#7216)`.
