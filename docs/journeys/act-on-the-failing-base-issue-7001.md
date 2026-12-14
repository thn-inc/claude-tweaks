---
files:
  - plugin/bin/lib/engine/base-issue.js
  - plugin/bin/lib/engine/base-state.js
  - plugin/bin/lib/engine/base-failed-marker.js
  - plugin/bin/lib/engine/loop.js
  - plugin/bin/lib/engine/fix-run.js
  - plugin/bin/lib/engine/claim.js
  - docs/engine-files.md
---

# Act on the Failing-Base Issue the Engine Files

**Persona:** a claude-tweaks maintainer whose factory engine builds items on their Mac, who opens `engine status` or the repository's issues on the day main fails on the engine's machine, and who wants one place that says what failed and what they can do.
**Goal:** read one issue that says whether main or the machine changed (or that the engine cannot tell yet), decide what to do with it, and watch the engine keep that issue current until a base passes, without deleting any entry by hand.
**Entry point:** `engine status`'s failing-base block for the repository, and the issue it names.
**Success state:** one spec-shaped issue per repository and set of failing tests, without `ready` or a grant; the maintainer's chosen route (repair the machine, or `ready` plus the grant for the session lane) ends with a base passing, a closing comment and the issue closed by the engine. A fix's pull request carries the engine's own run of the issue's tests before it merges.

## Steps

### 1. Read the issue line in the status block
- **URL:** `engine status` (and the loop's printed block when the failing state starts)
- **Action:** look at the repository's `setup · {owner/name}: main at {sha7} fails …` block.
- **Should feel:** like the engine pointing at the one thing to read, not adding another wait to manage.
- **Should understand:**
  - Where main changed, the third line reads `issue #N is filed · add \`ready\` and the grant, and the session lane builds the fix at its next pull`.
  - Where the machine changed, the detection's third line starts `issue #N is filed · ` before the facts that differ (`git 2.47.1 → 2.48.0 · the system 27.2 → 27.3`).
  - Where the engine cannot tell, the line after the second reads `issue #N is filed · add \`ready\` and the grant, or repair the machine`.
- **Red flags:**
  - An issue line before the engine has an issue number recorded.
  - Two issue numbers for one repository.

### 2. Open the issue and choose a route
- **URL:** the issue on GitHub, labelled `size:low` and `type:bug`, never `ready` or `auto:build`
- **Action:** read the first lines ("What you can do") and pick: add `ready` and the grant so the session lane builds a fix, run `/claude-tweaks:dispatch #N` to build it at once, or repair the machine.
- **Should feel:** decided for you up to the one choice that is yours: the issue already says which side changed.
- **Should understand:**
  - `## Current State` says which side changed and why the engine thinks so: main changed names the pull requests merged since the last base that passed; the machine changed names the facts that differ; cannot tell says no base has passed here yet (or the last one could not be run again).
  - The failing list shows at most 10 lines, then `... {n} more`; the install form shows the install step's last 20 lines. Paths read `<engine folder>` and `~`, and secret-shaped values are redacted.
  - The engine never builds this issue and starts no session for it; the body's failing-base marker is what lets the session lane's queue take it whatever its size.
  - The done-when lines end with `The engine runs these tests on a pull request that closes this issue and comments the result there, before the merge.`
- **Red flags:**
  - A body that names the machine, an account or a host.
  - An issue the session lane's queue drops as not spec-shaped.

### 3. Watch the issue follow the base
- **URL:** the issue's comments
- **Action:** let the engine keep testing main (after every merge, and every hour).
- **Should feel:** quiet. One comment when something changes, nothing when it does not.
- **Should understand:**
  - Another set of failing tests gives one comment (`The base {sha7} fails other tests now: …`); a verdict that changes with the same set gives one comment (`The engine now reads this as: …`); the same set again gives nothing.
  - A fix that merged and closed the issue while the same tests still fail reopens it, comments the new output and takes `ready` off, so it is yours again. A hand-closed issue gets one comment and stays closed.
  - A closed issue is reopened only for the set of tests it was filed for: when the base now fails another set, the engine files a new issue instead. An issue deleted (or moved away) while the base still fails is filed again, after one printed line (`the failing-base issue #N cannot be read (HTTP 410); the engine no longer follows it`).
  - While a session holds a claim on the issue, the engine only comments; it does not close, reopen or relabel it.
- **Red flags:**
  - A second issue for the same repository and set of tests (after a crash, too).
  - The same comment posted twice.
  - The engine adding `ready`, `auto:build` or `auto:merge` to anything.

### 4. Read the engine's comment on the fix pull request
- **URL:** the pull request's comments, on a pull request from a branch of the repository that closes the issue (`Fixes #N`)
- **Action:** push the fix and wait for the engine's next cycle; read its comment before merging.
- **Should feel:** like a check on the machine that fails, before the merge rather than after it.
- **Should understand:**
  - The engine runs the issue's tests at the pull request's head, in its own copy of the repository, and comments once per head commit. Its first line is `On the engine's machine at {sha7}: the {n} tests pass`, or `{k} of the {n} tests still fail` followed by the failing tests (at most 10, then `... {m} more`), or `the tests could not be run` followed by the reason. An install-form issue reads `the install step and the tests pass`, `the install step still fails` or `the install step passes and the tests fail`.
  - An issue test file the run was not given (a file the card leaves out, or one missing at the head) gets a `not run here: {file}` line, and the first line then reads `{k} of the {n} tests still fail` (`0 of` when every test it was given passed), never `the {n} tests pass`.
  - A new push gets a new comment for its head; the same head is never run twice. A fork's pull request is left alone, with one printed line (`{owner/name}: pull request #N comes from a fork; the engine leaves it alone`).
- **Red flags:**
  - A fix-run comment on a fork's pull request, or a second one for the same head commit.
  - A comment that names the machine, an account or a host.

### 5. See a passing base close it
- **URL:** the issue and `engine status`
- **Action:** merge the fix once its comment says the tests pass (or repair the machine) and let a base pass.
- **Should feel:** like the loop closing itself; no entry to remove by hand.
- **Should understand:**
  - The engine comments `Main at {sha7} passes on the engine's machine. The engine goes on with the {m} items of this repository.` and closes the issue (under a claim it comments only and says so).
  - If GitHub fails at that moment, the items still go on, and the engine retries the close at most hourly until it lands (`closePending` in `bases.json`).
  - An issue deleted or no longer readable is let go with one printed line.
- **Red flags:**
  - An open failing-base issue after a base passed and GitHub answered.
  - The repository's items still held after a base passed.

## Origin
- Created during the build of #7001 (run `2026-12-13T091129-spec-7001`), walk 4b of the factory v7 slice 4 storyboard ("A day main fails in the engine").
- Updated during the build of #7002 (run `2026-12-14T063155-spec-7002`): the engine's run of the issue's tests on the fix pull request, and its comment there. Wrap-up gave that comment its own step (4) and named the done-when line in step 2.
- Related: `wait-on-a-red-base-instead-of-a-trip-6572.md` (the failing state and its block, #7000), `pause-resume-and-read-the-engine-6388.md` (`engine status`).
