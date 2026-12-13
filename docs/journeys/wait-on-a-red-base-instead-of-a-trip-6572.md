---
files:
  - .claude-tweaks/project-card.yml
  - plugin/bin/lib/engine/base-test.js
  - plugin/bin/lib/engine/run-item.js
  - plugin/bin/lib/engine/step-start.js
  - plugin/bin/lib/engine/item-state.js
  - plugin/bin/lib/engine/base-state.js
  - plugin/bin/lib/engine/limits.js
  - plugin/engine/limits.json
  - docs/engine-files.md
---

# Wait on a Failing Base Instead of a Trip

**Persona:** a claude-tweaks maintainer whose factory engine builds items in this repository on their Mac, and who reads the engine's printed lines, `engine status` and the hub to see why an item is not moving.
**Goal:** when an item's Test step fails for a reason main also has on this machine, the repository waits on its failing base and the item is never charged a trip back to Build for it; once main is mended, the engine sees the base pass, ends the wait, and the item goes on by itself.
**Entry point:** `.claude-tweaks/project-card.yml`'s `tests.baseline` line, and `engine status` for a repository whose base fails.
**Success state:** a failure main shows too starts one failing-base state for the repository (in `bases.json`) and one wait with scope `base:{owner/name}`; the item waits at `test · affected` with the text `waits for the failing base of {repo}: see engine status`, and `roundTrips` is unchanged. A failure main does not show trips back to Build exactly as before. When the base passes, the wait ends with one `cleared` event and the next pass tests the item again.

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
- **Should feel:** like the engine saying "this is your machine, not the item", with the evidence in `engine status`.
- **Should understand:**
  - The engine ran the base command on the item's base commit in the same working copy, then put the copy back on the item's branch, commit and tree. A base whose verdict was cached as red (`base-tests.json`) is run again fresh in the repository's own working copy (`bases/{owner}-{name}/work/`) before a failing state starts; if it passes now, the failure is the item's and it trips back to Build.
  - The state is kept per repository in `bases.json`: what changed (main, the machine, or cannot tell), how the base fails (the tests, or the install), the last base that passed and the machine facts then and now. `engine status` prints the repository's block, and the item's own line is only `waits for the failing base of {repo}: see engine status`. No line tells the maintainer to remove anything by hand.
  - The waiting event (what the hub shows) carries cause `base-failed`, and the wait's scope is `base:{owner/name}`: every item of the repository waits on the same wait, so there is one `waiting` event for the repository, not one per item.
  - The full base output is in the item's folder as `base-test.out`.
  - A base whose command fails without naming a failing test (no `not ok ` or `✖ ` line: a runner that exits before any test, or a jest, vitest or pytest project) counts as one failing test, `not ok - the test command failed and named no failing test`. The block reads `fails 1 tests`, the waiting event carries `failingTests: 1`, and the engine starts and cycles as for any other red base. A `bases.json` an earlier engine wrote with `failure: 'tests'` and no tests reads the same way, so the engine starts again with no hand edit.
- **Red flags:**
  - A `sent-back` event with reason `tests-failed` for a failure the base shows too.
  - `engine run` stopping on every start with `failure tests requires failingTests of at least 1` after a base that named no failing test.
  - An item line that tells the maintainer to remove an entry by hand.
  - Two open `base:` waits for one repository.

### 4. See a later failure on the same base answered from the cache
- **URL:** `engine status` for the repository, and `bases.json`
- **Action:** let the item, or another item of the same repository on the same base, fail Test again before main moves.
- **Should feel:** quick. No second wait and no second base run.
- **Should understand:**
  - `base-tests.json` is kept: the verdict is looked up by repository, base commit, command and engine version. A cached red is not trusted as it stands; it is run again fresh before a failing state starts, and while a failing state is open the engine tests main again on its own each hour instead of on each item's failure.
  - The repository's wait ends when a test of main passes (`lastPass` is recorded), until then the wait stays, and a repository leaving `repositories.json` removes only its working copy, not the failing state or the wait.
  - While the state is open the engine starts no visit in the repository: the loop admits no new item there, and every item it holds keeps its place with no step run, no comment and no question (its line reads `waiting (setup): waits for the failing base of {repo}: see engine status`). Only a `stop` answer on a held item and an `accept` answer at Accept are carried out. `engine once #N` for an item of that repository prints `engine once: the base of {owner/name} fails on this machine (main at {sha7}); the engine starts no visit there until a base passes · see engine status` and exits 0, claiming nothing.
  - The engine tests main again in the repository's own working copy when main's head moves (after every merge) and every hour, whatever else the loop is doing. The `engine status` block says so: `setup · {owner/name}: main at {sha7} fails {N} tests on this machine` (or `fails its install step`), then what changed, then `the engine starts no visit in this repository` with the count of items that keep their place, and `it tests main again after every merge, and every hour`.
  - Once the engine has filed the repository's failing-base issue, the block also names it (`issue #N is filed · …`); acting on that issue is `act-on-the-failing-base-issue-7001.md`.
- **Red flags:**
  - A cached red verdict that starts a failing state without a fresh run.
  - A new item admitted, or a Build, Test or Review step started, in a repository whose base fails.
  - A failing state still open after main's head moved to a commit whose base passes on this machine.

### 5. Let main's fix reach the waiting item
- **URL:** the engine's `test · affected` line on the next pass
- **Action:** mend the cause on main (merge the fix), then let the engine run the item again.
- **Should feel:** hands-off. The item catches up with main on its own.
- **Should understand:**
  - While the checkpoint holds `baseRed`, Test first merges the default branch into the item branch and pushes the merge. The line reads `test · affected      main moved: {branch} brought up to date at {sha7}; tested again, no trip counted`, and Test runs on the merge in the same pass.
  - When main has not moved, Test runs again on the same commit; a failing base stays one wait for the repository, tested again each hour.
  - A merge that conflicts takes the conflict trip back to Build, as every conflict does.
  - The update moves the item's base to the merge's second parent, the main the branch now holds, so a later failure is compared with that main. A `merge` answer at Merge that brings the branch up to date does the same: both go through one update step.
  - Before any merge, the engine reads the branch's head on GitHub. A branch moved there by someone else waits with `the branch {branch} moved on GitHub while the engine brought it up to date, and not by the engine`, and nothing is merged or pushed. That holds whether or not an update was under way. A branch deleted on GitHub ends the item faulted, because GitHub could not be read, and it is not pushed again.
  - A push of the update that GitHub refuses waits with the push's own reason and ` See docs/engine-setup.md, "A push GitHub refuses".`
  - The item has one setup wait at `test · affected` at a time. When a pass ends in a different one (the failing base of its repository, a base that cannot be run or whose state `bases.json` may not keep, a refused push, the moved-on-GitHub wait), the open wait is ended and the new one takes its place, so `engine status` and the hub show the latest reason. The same wait again writes nothing new.
  - A red-base wait ends the Test as a pass does: the step's restart and silence counts start again, so passes days apart are never counted together toward the engine pausing itself.
- **Red flags:**
  - Two merge commits on the item branch after one update (a kill between the push and its record should take the pushed merge on, not merge again).
  - A working copy left detached at the base after a restart.
  - A branch someone else pushed to, or deleted, on GitHub, overwritten or recreated by the engine's update.
  - `engine status` or the hub still showing the failing-base wait after a later pass ended in a different wait, or after the base passed.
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
- Rewritten during the build of #7000 (run `2026-12-12T193720-spec-7000`): the wait is the repository's (`base:{owner/name}`, `bases.json`), the item's text points at `engine status`, and nothing is removed by hand. Wrap-up added to step 4 that no visit starts in a failing repository (`engine once #N` included), the retry after a merge or each hour, and the `engine status` block's lines.
- Updated during the build of #7016 (run `2026-12-12T194326-spec-7016`): step 2 is the sandbox-refusal trip, which comes before the base comparison; steps 3 to 6 are the former 2 to 5.
- Updated during the build of #7101 (run `2026-12-13T093048-spec-7101`): step 3 says a base that names no failing test counts as one, and that a `bases.json` holding none starts again.
- Updated during the build of #6614 (run `2026-12-05T022645-record-6614`): step 5 says the update moves the base, that a `merge` answer shares the same update, and that a hand push or deletion on GitHub is never overwritten.
- Updated during the build of #7001 (run `2026-12-13T091129-spec-7001`): step 4 notes the block's issue line and points at the journey that acts on the issue.
