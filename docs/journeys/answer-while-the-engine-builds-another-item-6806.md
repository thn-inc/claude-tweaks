---
files:
  - plugin/bin/engine.js
  - plugin/bin/lib/engine/answer-read.js
  - plugin/bin/lib/engine/checkpoint.js
  - plugin/bin/lib/engine/answers.js
  - plugin/bin/lib/engine/accept.js
  - plugin/bin/lib/engine/take-out.js
  - plugin/bin/lib/engine/shapes.js
  - tests/bin-lib/engine/answer-read.test.js
  - tests/bin-lib/engine/answer-read-engine.test.js
  - tests/bin-lib/engine/decided-pickup.test.js
---

# Answer a Question While the Engine Builds Another Item

**Persona:** the maintainer of a repository on the engine's list. They answer engine questions from a phone or a browser while the machine's one worker spends many minutes building or testing a different item.
**Goal:** have an answer take effect within about a minute, without waiting for the running worker to finish, and be able to see that the engine picked it up.
**Entry point:** an `/answer` comment on a held item's issue (or an item at Accept) while `engine once` or `engine run` is in another item's Build or Test step.
**Success state:** within half a minute the engine replies `Carried out` on the issue, and the item's `decided` event records when the answer was written and which comment it was. A merge has landed, an acceptance has removed the item's folder, a stop has ended the item, a take-out has opened its revert pull request, or a run-again at CI has closed the pull request and opened a new one, all while the other item's worker is still running. A change has been carried out up to its Build, and a run-again at Test up to its Test, each then waiting its turn behind the running item.

## Steps

### 1. Post the answer while another item is being built
- **URL:** the item's issue on GitHub, under the engine's question comment
- **Action:** the **maintainer**, with admin rights, posts `/answer merge`, `/answer stop`, `/answer accept`, `/answer take-out <note>`, `/answer run-again` or `/answer change <note>`, whichever words the question offers.
- **Should feel:** the same as answering an idle engine. Nothing tells the maintainer to wait for the other item first.
- **Should understand:**
  - The engine reads held items' and Accept items' answers every half minute for its whole turn, including while a worker or a test command runs and while `engine once` sleeps on an item waiting for CI.
  - A paused engine reads nothing. Answers wait until the pause ends.
  - Under `engine run`, an item in a repository the turn's gate holds back is not read at all (for example a repository where the engine's own login has admin rights).
- **Red flags:**
  - An answer that waits for the running worker to finish before anything happens.
  - Comments read while the pause file is there.

### 2. See it carried out at once
- **URL:** the `Carried out` reply on the issue, and the terminal
- **Action:** read the reply. Merge, Accept, Stop, Take out and Run again at CI need no worker, so they finish right then: the merge's facts, land, clean-up and Accept question, the acceptance's folder removal, the stop's end, the take-out's revert pull request, or the run-again's closed pull request and the new one whose CI run is read.
- **Should feel:** prompt. The answer lands inside a minute, while the other item's Build is still going.
- **Should understand:**
  - A merge answer after main moved brings the branch up to date and runs CI once more. Its `decided` event says `mainMoved: true`. If the branch conflicts with main, it goes back to Build instead.
  - No second worker or test command is ever started. The machine still runs one at a time.
- **Red flags:**
  - A second worker or test command started for the answered item while the other one runs.
  - The same item carried out twice, or by both the half-minute read and the main flow.

### 3. A change waits for Build behind the running item
- **URL:** the terminal line `{owner}/{repo}#{n}: answer carried out; waits for Build behind {owner}/{repo}#{m}`
- **Action:** read it. The change is carried out (reply, pull request closed, back to Build), and its Build starts as soon as the running item's turn ends, in the same `engine once` run.
- **Should feel:** honest about the queue. One line says exactly what the answer is waiting for.
- **Should understand:**
  - The item's `decided` event carries `behind: '{owner}/{repo}#{m}'`. That is a fact about the moment of pickup only. The next `started` event says when its Build began.
  - A run-again on a hold at Test goes the same way: it is carried out (reply, hold cleared, branch brought up to date with main), and the line says `waits for Test behind {owner}/{repo}#{m}`; its `decided` event carries `behind` too. A run-again at CI carries none, since the item is left at a step the read runs.
  - On the medium route a change to an item held at Plan (the planner's `no-valid-card` hold at `plan · write`, or at `plan · split` since #7022) goes back to Plan, never Build: the planner runs again with the note, and the line reads `waits for Plan behind {owner}/{repo}#{m}`.
  - A step that needs a worker or a test command (Plan, Build, Test, Review) always waits for the main flow. The half-minute read only runs the steps in `READ_PHASES`: route, open, ci, facts, land, clean-up and accept.
- **Red flags:**
  - More than one `waits for Build behind` line for the item.
  - A Build for the changed item starting before the running item's turn ends.

### 4. Read the pickup on the event
- **URL:** the item's `decided` event in the engine's events, or the hub that reads them
- **Action:** compare `answeredAt` (when the comment was written) with the event's `at` (when the answer took effect).
- **Should feel:** measurable. The time from answer to effect can be read straight off one event.
- **Should understand:**
  - `answer` is the comment's id. Without it, the decision came from a hand action, a verdict label or an older engine.
  - `answeredAt` is missing when GitHub gave no time for the comment.
  - For a take-out, `at` is when the revert pull request opened.
- **Red flags:**
  - A `decided` event for an `/answer` comment without `answer`.
  - `answer` or `answeredAt` on a hand action or a verdict label.

### 5. GitHub refuses a read
- **URL:** the terminal
- **Action:** none. A failed read of an item's comments prints one line naming the failure and writes nothing. After a 403 or 429 (a GitHub limit), the engine skips the next 1, 2, 4, then up to 8 ticks, until a tick's reads all succeed.
- **Should feel:** quiet and safe. The engine does not keep hitting a limited GitHub, and it does not repeat the same line.
- **Should understand:** an unexpected fault in the read turns the half-minute read off for the rest of that turn. Answers are then read between jobs, as before.
- **Red flags:**
  - The same failure line printed on every tick.
  - Reads continuing every half minute after a 429.

## Origin
- Created during the build of #6806 (run `2026-12-07T150639-spec-6806`), which added the half-minute read (`answer-read.js`), `READ_PHASES`, and the pickup fields on `decided`.
- Updated at wrap-up of #7022 (run `2026-12-14T082322-spec-7022`): step 3 says a change to an item held at Plan waits for Plan, not Build, and counts Plan among the steps that wait for the main flow.
- Related: #6386 (the Merge station and `/answer`), #6387 (the acceptance question), #6807 (the engine's word), #6809 (the run-again answer, carried out by the half-minute read too).
