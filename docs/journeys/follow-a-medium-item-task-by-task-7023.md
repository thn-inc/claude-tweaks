---
files:
  - plugin/bin/lib/engine/run-item.js
  - plugin/bin/lib/engine/judge-try.js
  - plugin/bin/lib/engine/status.js
  - plugin/bin/lib/engine/holds.js
  - plugin/bin/lib/engine/end.js
  - plugin/bin/lib/engine/plan-check.js
  - plugin/bin/lib/engine/give-back.js
  - plugin/bin/lib/engine/report.js
  - plugin/bin/lib/engine/review-size.js
  - plugin/bin/lib/engine/review-read.js
  - plugin/bin/lib/engine/accept.js
  - plugin/bin/lib/engine/plan.js
  - plugin/engine/briefs/plan.md
---

# Follow a Medium Item Task by Task

**Persona:** the maintainer who runs the engine and answers its holds. A granted item with a checked plan of five tasks is on the engine's medium route, and they want to know where it is, what to say when a task's tests will not pass, and what the engine does when a task is too big.
**Goal:** read which task the engine is building, answer a task-level hold with the right word, recognise a split or a give-back as large for what it is, stop an item without leaving a branch behind, read what Review read of the change and what it made of its notes, and read why a plan try was refused or a task title was shortened.
**Entry point:** `engine status`, run on the engine's machine while a medium item is at Build.
**Success state:** the item is built task by task and goes on to Review, or the maintainer has answered its hold (`change` with a note, `stop`, or the `set-aside` label), or has read the give-back as large and chosen a session lane. In every case nothing is left half-owned: a stopped medium item has no engine branch on GitHub.

## Steps

### 1. Watch the item build in `engine status`
- **URL:** the terminal, `engine status`, in the working block
- **Action:** run `engine status` while the item is at Build, and again after a task passes.
- **Should feel:** like a progress count that moves. One worker visit builds one task of the plan and is gone; the next visit is a fresh worker for the next task.
- **Should understand:**
  - A medium item at Build reads `  acme/widgets #7   build · task 2 of 5   try 1   started 10:12, due by 10:42` while its worker runs, and `  acme/widgets #7   build · task 2 of 5   at its checkpoint` between visits. The same `build · task n of m` covers the task's checks, its commit and its own Test.
  - `n` is the task in hand, or else the next task not built; `m` is the number of tasks in `plan.json`. A plan that is missing or unreadable leaves `build · task` with no count; the read writes nothing.
  - When every task is built, the whole change is tested once and the line reads `test · affected`, then Review as on any item.
  - The run's own lines say how each task went: `test · affected      task 2 of 5 passed · {minutes}` after the task's Test, and `test · affected      tests-failed → back to task 3 (trip 1 of 2 for the task, 1 of 8 for the item)` when it did not.
  - A small item is unchanged: it still reads `build · implement`.
- **Red flags:**
  - A medium item that reads `build · implement`.
  - The count going down, other than after a split (step 3).
  - A task visit with no `started` time, or a line that stays on one task and one try for far longer than the visit's due time.

### 2. Read a task-level Test hold and answer it
- **URL:** the issue's comments on GitHub (the engine's question, whose last line is `<!-- engine-question {repository name}#{n} q{ask} third-trip-back -->`)
- **Action:** read the question, then answer in a comment whose first line is `/answer change {note}` or `/answer stop`.
- **Should feel:** like a precise report, not an alarm. The hold names the one task that is stuck and what is safe, so the answer is about that task and nothing wider.
- **Should understand:**
  - The heading reads `Held at Test · {repository name} #{n} · the tests still fail after the trips back the route allows`. A task gets at most 2 trips back and the item at most 8; the hold comes past either.
  - Four lines name the case: `task 3 of 5, from the plan: "the summary line" · done-when line 4`; `2 trips back for this task, of at most 2 · failing: tests/report-summary.test.js › a week with no items`; `tasks 1 and 2 are built and their tests pass`; `so far: 8 workers · 0.41 points`. The trips line reads `8 trips back for this item, of at most 8` only when the task still had trips left and the item's limit was reached. When no weights file can be read the last line says `points not known`.
  - The checked line reads `Checked by code: the engine's Test step, 3 runs for task 3`.
  - The rule reads `change with a note when you can see what the builder missed; stop when the item is wrong.` Where the trips came from failing tests, `/answer run-again` is offered first, as on any such hold.
  - `/answer change <note>` reads `task 3 is tried again with your note; tasks 1 and 2 are kept.` The built tasks are not built again, and the task's trips and the item's start again at 0, so one more failure is a trip, not a new hold.
  - `/answer stop` reads `remove \`ready\`: the item returns to Shape. The engine removes its branch;` and then `the engine's one card comment, the last worker's card, stays on this issue.` (step 4).
  - Below the answers, three lines say how to hand the item to a session instead: `For a session instead: put the label \`set-aside\` on this issue.` The label is a stop that keeps `ready`; the engine closes the question, removes its branch and releases its claim, and the session lane takes the item from main at its next pull. Taking the label off makes the item the engine's again, from the start.
  - A hold at Build, after a task's second try ended at a turn limit or with no valid card, keeps its usual text and adds `task 4 of 5, from the plan: "{title}"` to its found lines and the same `set-aside` lines.
  - A whole-change Test that fails goes back to the highest-numbered task whose tests or files name the failing test's file, or the last task when none does; the hold names that task.
- **Red flags:**
  - A hold that names no task, or lists the built tasks wrongly.
  - A medium hold with no `set-aside` lines.
  - The `points` on the hold disagreeing with the report's weighing of the same events.
  - A `change` answer after which the engine builds an already built task again.

### 3. See a split, or a give-back as large
- **URL:** the terminal (`engine status`) and the issue's comments on GitHub
- **Action:** run `engine status` after a task's visit ended, and read the issue's newest engine comment if the item left the engine.
- **Should feel:** like the engine refusing to repeat a visit it already knows will not fit. A task that does not fit before it starts, or whose visit ended at the context ceiling, is never sent again on the same input. It costs no trip.
- **Should understand:**
  - The planner splits that task. The status line shows `plan · split` for a while, then `build · task` again with a larger count: task 2 of 5 split in two leaves task 1 built, and the next visit is `build · task 2 of 6`. The item's trips are unchanged and a split uses one of the item's splits.
  - A visit that ran out of turns, or ended with a partial card, is not a context ceiling: it gets one more try, continued from its card. When that second try also ends with a partial card and the item has a split left, the run's line reads `build · task        partial card twice → task {n} goes to the planner's split`. The planner splits that task as above, and its split visit is handed the card's `Open:` lines under `## What the build visits left undone`, as a guide to where to cut; the new tasks still cover the whole task. A last try that ran out of turns, or a partial end with no split left, holds the item at Build for that task (step 2).
  - With no split left the item is given back, with no question and no hold. The comment's first line names the cause: `The engine gives this item back: a build visit ended at the ceiling and the planner has no split left.` when the task's build visit ended at the context ceiling, or `The engine gives this item back: a task does not fit a visit and the planner has no split left.` when the visit did not fit; its second line names what was built, `Built, in the builder's words and not checked: task 1 ("{title}"); task 2 ("{title}")`, or `Nothing was built.` when no task was built; then `Spent {points} points. The engine has released its claim.`
  - `engine status` lists it as given back: `#N  at Build · proved large · {points} points`, and the run's own line reads `given back at Build: proved large`. The item keeps `ready` and its grant, and the session lane takes it from main at its next pull; `/claude-tweaks:dispatch #N` builds it at once.
  - A Build-time split whose plan check then replans, or splits a task the split did not make, while tasks are built is not renumbered: the item is given back as large at Build, its first line `The engine gives this item back: the plan would change around the tasks already built.` A Build-time split that leaves the plan with more tasks than the medium route allows is given back as large at Build too, while a split may still be left: `The engine gives this item back: the plan needs more than 10 tasks.` Give-backs during a Build-time split with tasks built always go at Build, not at Plan.
- **Red flags:**
  - A second launch of a task on the same input after a context ceiling.
  - A hold written for a context ceiling: the medium route has none.
  - A hold at Build after two partial ends while the item still has a split left.
  - A later split visit, for another task, that is still handed the earlier task's `Open:` lines.
  - A give-back as large that says `Nothing was built.` when tasks were built, or one filed `at Plan` after a Build visit.
  - A give-back whose first line says `no split left` while the item still has a split left.

### 4. Stop a held item and see its branch go
- **URL:** the issue's comments on GitHub, then the repository's branches
- **Action:** answer the hold with `/answer stop`, then read the engine's closing comment.
- **Should feel:** like a clean end. A medium item restarts from main, so the engine's commits are not kept for anyone to trip over.
- **Should understand:**
  - The closing comment opens `The engine has stopped this item: it was answered with \`stop\`, so \`ready\` is removed and it returns to Shape. Nothing was merged.` Where the engine had pushed a commit, the next line reads `Its branch \`{branch}\` was removed.` (a small item's stop still reads `is kept, at {commit}`), then `Pull request #{n} is closed.` and `If it is admitted again, it starts on a fresh branch from main.`
  - The branch is removed after `ready` is, in the same end, and a branch that was never pushed or is already gone counts as removed. If the delete itself fails, the engine says so, keeps the claim and the folder, and the next run removes the branch again; the comment's line stands until then.
  - One card stays on the issue: the engine's card comment, which holds the last worker's card. The built tasks' own cards are not posted, so what each task did goes with the branch.
  - The `set-aside` label ends the same way except that `ready` is kept and the closing comment is the set-aside one.
- **Red flags:**
  - The engine's branch still on GitHub after the end finished.
  - `ready` kept after a plain `stop`.
  - A small item's branch removed by a `stop`.

### 5. Read what Review read, and the notes it made tasks
- **URL:** the terminal (`engine status` and the run's own lines), then the acceptance question on the issue
- **Action:** watch the item through Review, and read the `Review:` line of the engine's acceptance comment.
- **Should feel:** like an honest account of one reading. The maintainer knows whether a reviewer saw the whole change, and which files nobody read, before they accept.
- **Should understand:**
  - Review is sized in tokens, like every visit. A change that fits beside the brief, the card, the plan and the open findings is read whole in one read; a change of more than 60,000 characters is no longer held for size on the medium route.
  - A change that does not fit is cut at whole files, in the diff's order, and the run says so: `review · read  2 of 3 files read in one read; not read: src/c.js`. No file is sent in part, and a file left out is not read by a later visit.
  - When not even the first file fits, no reviewer starts: the run says `no room beside the brief, card, plan and findings for the first file: 0 of 3 files read; not read: …` and the item goes on to Merge.
  - Each note the reviewer leaves becomes a task of its own, made by code from the note's text and the files it names. `engine status` then shows the plan grown by one task per note, `build · task 6 of 6`, and each note costs one trip of the item. When the item has too few trips left for all its notes, no note makes a task and the item is held at Review: `2 review notes would each need a trip back to build (finding); no note is made a task, and it takes a decision from you`, answered with `change` or `stop`.
  - Once every note task is built and tested, each note's fix is read once, on its own. A note still open after its fix's read is left as is and named at Accept; it never becomes a task again.
  - The acceptance comment's line reads `Review: the whole change in one read · 1 note made a task and fixed · no note left as is. No defect found outside this item.`, or `Review: 2 of 3 files read in one read; not read: src/c.js · …` after a cut, and adds `the fix of task 6 read in part: …` or `the fix of task 6 not read: …` when a fix's own read was cut. A small item's line is unchanged.
- **Red flags:**
  - A medium item held `diff-too-large`.
  - A cut read with no `not read:` list in the run's line or the comment.
  - A note made a task twice, or a note task whose first visit is not handed its note.
  - An item that waits at Merge's facts step after a read that read nothing.

### 6. Read why a plan try was refused, and a title the engine shortened
- **URL:** the item's folder on the engine's machine (`plan.json`, `material.json`) and the planner's visit text kept beside its worker's output
- **Action:** when an item spends a second plan · write or plan · split try, or its plan has a task title ending in `…`, open the item's folder.
- **Should feel:** like a planner that is told what went wrong, not one left to guess. A reply that was only a few characters over a title limit costs nothing, and a refused reply's second try reads the refusal.
- **Should understand:**
  - A planner reply whose only fault is a task title over 120 characters is accepted on that try. The engine cuts the title at its last word that fits, ending in `…`, and keeps the planner's whole title in the task's `titleFull`, which the builder reads with the rest of the task. A title with no space in its first half is cut at 119 characters.
  - Only the engine writes `titleFull`: a reply that carries one is refused, like any other broken limit.
  - A reply refused for any other reason, alone or beside a long title, uses a try. Its reasons, every error at once, go into `material.json` (`refused` for plan · write, `splitRefused` for plan · split), and the next try's visit ends with `## Why your last reply was refused` and those reasons, cut to 2000 characters. A plan · write reason never reaches a split visit, nor the reverse.
  - A worker that died or went silent leaves the earlier reasons as they were. A change answer at a Plan hold keeps them too, after the maintainer's note. A passed plan or split drops them, so Build never sees them.
  - When the visit with the reasons would be too large to send, it is sent without them: the try is kept, and the started event's `planSize` lists no `refused` part.
  - The replay harness (`tools/engine-replay-score.js`) sends its plan and split tries the same reasons the same way.
- **Red flags:**
  - An item held `no-valid-card` at plan · write whose two refusals were each only an over-long title.
  - A second plan · write or plan · split visit with no `## Why your last reply was refused` part after a refused reply that fit beside it.
  - A `refused` or `splitRefused` key in `material.json` once the item is at Build.
  - A plan task whose `title` is over 120 characters, or a shortened title with no `titleFull`.

## Origin

- Created during the build of #7023 (run `2026-12-14T100426-spec-7023`): the medium route builds one plan task per worker visit, with a Test after each task and one of the whole change, task-level holds, a split of a task that does not fit, a give-back as large at Build, and a stop that removes a medium item's branch.
- Step 5 added during the build of #7024 (run `2026-12-14T124118-spec-7024`): the medium route's review read sized in tokens and cut at whole files, each review note made a task, one read for each fix, and the acceptance comment's Review line.
- Step 6 added during the build of #7203 (run `2026-12-17T133426-spec-7203`): an over-long plan task title is fitted in code with `titleFull` keeping the whole title, and a refused plan or split try's reasons are handed to the next try, in the engine and the replay harness.
- Step 3 extended during the build of #7216 (run `2026-12-19T192149-spec-7216`): two partial ends of a task with a split left go to the planner's split, the card's `Open:` lines handed to the split visit, and the item allows 8 trips back.
- Updated during the build of #7222 (run `2026-12-22T070505-spec-7222`): step 3's give-back as large names its real cause on the comment's first line (the plan over the task limit after a split, the plan changing around tasks already built, a visit that does not fit or ended at the ceiling with no split left, or the split visit's own end), never "no split left" while splits remain; a task visit holds 160,000 tokens at the same 60,000-token send cap, and a plan may hold 10 tasks.
- Related specs: #7022 (Plan check and the planner split, whose `splitTask` step 3 reads), #7017 (the give-back act), #7015 (the `set-aside` label).
