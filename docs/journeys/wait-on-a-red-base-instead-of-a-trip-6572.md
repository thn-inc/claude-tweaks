---
files:
  - .claude-tweaks/project-card.yml
  - plugin/bin/lib/engine/base-test.js
  - plugin/bin/lib/engine/run-item.js
  - plugin/bin/lib/engine/step-start.js
  - plugin/bin/lib/engine/item-state.js
  - plugin/bin/lib/engine/limits.js
  - plugin/engine/limits.json
  - docs/engine-files.md
---

# Wait on a Red Base Instead of a Trip

**Persona:** a claude-tweaks maintainer whose factory engine builds items in this repository on their Mac, and who reads the engine's printed lines, `engine status` and the hub to see why an item is not moving.
**Goal:** when an item's Test step fails for a reason main also has on this machine, the item waits on the setup and is never charged a trip back to Build for it; once main is mended, the item picks the fix up and goes on by itself.
**Entry point:** `.claude-tweaks/project-card.yml`'s `tests.baseline` line, and the engine's `test · affected` line for an item whose tests fail.
**Success state:** a failure main shows too ends as a setup wait at `test · affected` that names the base's short sha, says the failure is the setup's and not the item's, and quotes up to three failing lines, with `roundTrips` unchanged. A failure main does not show trips back to Build exactly as before. After main moves, the next pass prints `main moved: … brought up to date at …; tested again, no trip counted` and tests the merge.

## Steps

### 1. Set the base command on the project card
- **URL:** `.claude-tweaks/project-card.yml`, the `tests:` block
- **Action:** set `tests.baseline` to a command that runs the suite whole, such as this repository's `npm test -- --full --exclude-from tests/loopback-suites.txt --exclude-from tests/sandbox-refused-suites.txt`.
- **Should feel:** like one line that tells the engine how to judge main, not a new setup step.
- **Should understand:**
  - `tests.baseline` is optional. Without it the base runs `tests.affected`. An impact-selecting `tests.affected` selects nothing on the base, so set `tests.baseline` when `tests.affected` picks tests by the change (`docs/engine-files.md`'s project-card paragraph).
  - It follows `tests.affected`'s character rule. A value that breaks it is a setup wait at admit with the text `tests.baseline may hold only letters, digits and ._/:=-, in words one space apart`.
- **Red flags:**
  - An item admitted although its card's `tests.baseline` holds a character outside the rule.

### 2. See a refused test go back before any base run
- **URL:** the item's events and `engine status`
- **Action:** let an item change a test file whose test the sandbox refuses (for example one that runs `ps`), so its Test output holds `ps: operation not permitted` in that file's failure block.
- **Should feel:** like the engine knowing a limit of its own sandbox and saying so, instead of asking the maintainer or running a base it does not need.
- **Should understand:**
  - The check comes first, before the base comparison below. It reads the refusals the limits table (`plugin/engine/limits.json`, `sandbox` line) names, as plain substrings of the output.
  - A failure block whose file is a test file the item changed, and which holds a table refusal, sends the item back to Build as `tests-failed` with the table's own note as material kind `limit-note` (`A test you changed needs ps, which the test sandbox refuses: write the test without it.` with the table's own backticks). The `sent-back` event carries `note` naming the refusal (`ps`). It counts as an ordinary trip, and no base is run.
  - A block of a file the item did not change, or a block with no file, takes today's path: the base comparison in step 3. After the trips are used the item is held as before.
  - The note is for the next Build visit only; the maintainer's `/answer change` note is never overwritten.
- **Red flags:**
  - A base run for an item whose changed test file holds the refusal.
  - A `sent-back` event with a `note` for a block of an unchanged file.
  - The `limit-note` still in the material of a later trip.

### 3. Read an item's failed Test whose base is red too
- **URL:** the engine's printed line for the item, `engine status`, and the hub's waiting item
- **Action:** let an item's Test fail on a cause this machine has on main too (for example a sandbox or path fault).
- **Should feel:** like the engine saying "this is your machine, not the item", with the evidence on the line.
- **Should understand:**
  - The engine ran the base command on the item's base commit in the same working copy, then put the copy back on the item's branch, commit and tree.
  - The printed line reads `#{n} waiting (setup): the base {sha7} fails on this machine too, so the failure is the setup's, not the item's; no trip was counted · the base's output: {item folder}/base-test.out · its verdict is kept in {engine folder}/base-tests.json; remove that entry to test the base again · failing: {up to three not ok / ✖ lines}`. Inside a failing line the engine folder is written `<engine folder>` and the home `~`, because those lines are scrubbed before they are cut to 160 characters. The paths come before the failing lines, so the 300-character cut on the printed line shortens failing lines, never the paths.
  - The waiting event (what `engine status` and the hub show) carries the same text with the engine folder written `<engine folder>`, and keeps every failing line whole.
  - The full base output is in the item's folder as `base-test.out`.
- **Red flags:**
  - A `sent-back` event with reason `tests-failed` for a failure the base shows too.
  - A line whose failing lines push out the `base-test.out` or `base-tests.json` path.

### 4. See a later failure on the same base answered from the cache
- **URL:** the engine's printed line for a second failure on the same base
- **Action:** let the item, or another item of the same repository on the same base, fail Test again before main moves.
- **Should feel:** quick. No second base run.
- **Should understand:**
  - The verdict is looked up in `base-tests.json` by repository, base commit, command and engine version. The line then reads `… no trip was counted · this verdict came from {engine folder}/base-tests.json; remove that entry to test the base again · failing: …`, with no `base-test.out`, because the base did not run for this item.
  - Removing that entry from `base-tests.json` makes the next failure run the base again.
- **Red flags:**
  - A cached verdict line that points at a `base-test.out` this item never wrote.

### 5. Let main's fix reach the waiting item
- **URL:** the engine's `test · affected` line on the next pass
- **Action:** mend the cause on main (merge the fix), then let the engine run the item again.
- **Should feel:** hands-off. The item catches up with main on its own.
- **Should understand:**
  - While the checkpoint holds `baseRed`, Test first merges the default branch into the item branch and pushes the merge. The line reads `test · affected      main moved: {branch} brought up to date at {sha7}; tested again, no trip counted`, and Test runs on the merge in the same pass.
  - When main has not moved, Test runs again on the same commit; a second red base waits again, answered from the cache.
  - A merge that conflicts takes the conflict trip back to Build, as every conflict does.
  - The update moves the item's base to the merge's second parent, the main the branch now holds, so a later failure is compared with that main. A `merge` answer at Merge that brings the branch up to date does the same: both go through one update step.
  - Before any merge, the engine reads the branch's head on GitHub. A branch moved there by someone else waits with `the branch {branch} moved on GitHub while the engine brought it up to date, and not by the engine`, and nothing is merged or pushed. That holds whether or not an update was under way. A branch deleted on GitHub ends the item faulted, because GitHub could not be read, and it is not pushed again.
  - A push of the update that GitHub refuses waits with the push's own reason and ` See docs/engine-setup.md, "A push GitHub refuses".`
  - The item has one setup wait at `test · affected` at a time. When a pass ends in a different one (a red base on a new base sha, the cached verdict's line after a run's, a refused push, the moved-on-GitHub wait), the open wait is ended and the new one takes its place, so `engine status` and the hub show the latest reason. The same wait again writes nothing new.
  - A red-base wait ends the Test as a pass does: the step's restart and silence counts start again, so passes days apart are never counted together toward the engine pausing itself.
- **Red flags:**
  - Two merge commits on the item branch after one update (a kill between the push and its record should take the pushed merge on, not merge again).
  - A working copy left detached at the base after a restart.
  - A branch someone else pushed to, or deleted, on GitHub, overwritten or recreated by the engine's update.
  - `engine status` or the hub still showing an earlier base sha or the red-base text after a later pass ended in a different wait.
  - The engine pausing itself for two restarts or two silences in `test · affected` that a red-base wait separated.

### 6. See a failure main does not have trip back as before
- **URL:** the item's events and `engine status`
- **Action:** let an item's Test fail on a cause the item introduced.
- **Should feel:** unchanged from before this feature.
- **Should understand:** the base run passes, so the engine writes one `sent-back` event with reason `tests-failed`, counts the trip, and sends the item's own failing output to Build.
- **Red flags:**
  - A setup wait for a failure only the item has.

## Origin
- Created during the build of #6572 (run `2026-12-04T164418-spec-6572`). #4271 was held four times by Test failures that were the environment's (#6453, #6564, #6570); the engine charged each one to the item.
- Related: `keep-loopback-suites-out-of-the-engines-test-step-6453.md` (the card's `tests.affected`, which `tests.baseline` mirrors), `run-one-named-item-with-engine-once-6384.md` (the `test · affected` line) and `pause-resume-and-read-the-engine-6388.md` (`engine status`).
- Updated during the build of #7016 (run `2026-12-12T194326-spec-7016`): step 2 is the sandbox-refusal trip, which comes before the base comparison; steps 3 to 6 are the former 2 to 5.
- Updated during the build of #6614 (run `2026-12-05T022645-record-6614`): step 5 says the update moves the base, that a `merge` answer shares the same update, and that a hand push or deletion on GitHub is never overwritten.
