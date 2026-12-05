---
files:
  - plugin/bin/engine.js
  - plugin/bin/lib/engine/account-pick.js
  - plugin/bin/lib/engine/item-state.js
  - plugin/bin/lib/engine/run-item.js
  - plugin/bin/lib/engine/admit.js
  - plugin/bin/lib/engine/check.js
  - plugin/bin/lib/engine/old-check.js
  - plugin/bin/lib/engine/loop.js
  - plugin/bin/lib/engine/status.js
  - plugin/bin/lib/engine/lock.js
  - plugin/bin/lib/engine/liveness.js
  - tests/bin-lib/engine/account-pick-run.test.js
  - tests/bin-lib/engine/account-pick-engine.test.js
---

# Run the Engine Across Several Accounts With `cc-router`

**Persona:** a maintainer with several Claude accounts registered in cc-router who leaves the engine running on one machine and does not want it to stop while one account waits for its reset and another still has room.
**Goal:** each engine worker step starts under the account an interactive `cc` launch would pick at that moment. The engine waits only when no account has room, and nothing changes on a machine without cc-router.
**Entry point:** `node plugin/bin/engine.js run` (or `once #N`), started with `cc-router` on the engine's `PATH`.
**Success state:** each `started` event and each tally header names the account cc-router printed for that step. `engine status` says `account picked per step · last step: {account}`. No step ever waits on `allowance.json`.

## Steps

### 1. Start the engine with cc-router on its PATH
- **URL:** the engine's first line, then `engine status`
- **Action:** start the engine from a shell whose `PATH` holds `cc-router`.
- **Should feel:** unchanged. The engine starts as it always did, and nothing asks which account to use.
- **Should understand:**
  - The engine looks for `cc-router` once, when it starts. Installing it while the engine runs takes effect at the next start.
  - Without `cc-router` on that `PATH`, nothing changes. Every step runs under the account the engine was started under, and the engine reads `allowance.json` before each step as before.
  - On the cc-router path, neither admission, the steps nor `engine check #N` read `allowance.json`.
  - The engine records this choice in its lock file when it starts. `engine check #N` follows the running engine's record, whatever the terminal's own `PATH` holds, and uses its own `PATH` only when no running engine has recorded one.
- **Red flags:**
  - A `waiting (tokens)` line naming `allowance.json` on a machine with cc-router on the engine's `PATH`.
  - A prompt or a TTY opened by the pick.

### 2. Watch a step start under the picked account
- **URL:** the `started` event in `events.jsonl`, the worker's tally header, and the checkpoint's `worker` record
- **Action:** let the engine take an item. Before Build and before Review it runs `cc-router engine account --model {the step's model}`.
- **Should feel:** invisible when it works. The step starts the moment the pick answers.
- **Should understand:**
  - The worker runs with `CLAUDE_CONFIG_DIR` set to the folder cc-router printed. When cc-router answers with no folder (`configDir` null: the primary account, whose folder is the default `~/.claude`), the worker runs with `CLAUDE_CONFIG_DIR` unset, even when the engine itself runs with it set, so it reads the primary's live login. The account name is recorded on the `started` event, the step's closing event, its waits, its tally and the checkpoint's worker record. The folder itself is never recorded in an event.
  - Engine-level events (a pause, a machine wait) keep the engine's own account.
  - Each step picks again, including a step resumed after a crash or restart. Two steps of one item can therefore run under different accounts.
  - A worker that cannot log in on the picked account (signed out) uses no try: the step waits as `waiting (setup): the worker could not log in on account {account}: ...`, naming the picked account, and the loop admits no new item while that wait stands. The step picks again when it is tried again, and the wait ends once a worker logs in, on whichever account was picked (see `run-the-engine-loop-6393.md`, step 2).
- **Red flags:**
  - A config folder path in an event.
  - A login wait that names the engine's own account instead of the picked one, or a try used because a picked account could not log in.
  - A resumed step reusing the folder of the step before it.
  - The engine's own account on the `started` event of a picked step.
  - A primary-account step failing with `Failed to authenticate: OAuth session expired` while an interactive `cc` on that account works: its worker was given `CLAUDE_CONFIG_DIR` (the engine's own, or the string `null`) instead of none.

### 3. See the engine wait when no account has room
- **URL:** the line and event `waiting (tokens): no account has room: {cc-router's reason}`
- **Action:** let every account run out (cc-router exits 3 with `{"none": …}`).
- **Should feel:** calm. One line says there is no room anywhere and why. The item keeps its place.
- **Should understand:**
  - This is the item's tokens wait at that step. It is retried the way the allowance wait was, it is never a try, and it never answers anything about the item.
  - When an account has room again, the next pick starts the step under that account.
- **Red flags:**
  - A try counted for the wait.
  - The engine starting the step under its own account anyway.
  - The line printed every poll.

### 4. See the engine name a failed pick
- **URL:** the line `waiting (setup): the account for this step could not be picked: cc-router engine account {what failed}`
- **Action:** break the pick: cc-router exits 1, prints a line that is not JSON, prints a relative folder, hangs past 30 seconds, or is removed from `PATH` while the engine runs (`cc-router is no longer on the engine's PATH`).
- **Should feel:** diagnosable. The line says what failed, with cc-router's first stderr line when there is one. No local path shows in the event.
- **Should understand:** a failed pick is a setup wait. The engine never falls back to another account on its own, and no worker starts. A null or missing folder is not a failure: it is the primary account (step 2).
- **Red flags:**
  - A worker started after a failed pick.
  - An event carrying an unscrubbed path from cc-router's stderr.
  - A silent fallback to the engine's own account.

### 5. Read which account the engine used
- **URL:** `engine status`
- **Action:** type it.
- **Should feel:** clear about where the work is billed.
- **Should understand:**
  - The header reads `account picked per step · last step: {account}` (or `none yet`), where the engine's own account used to be.
  - There is no allowance room segment and no allowance floor line, because `allowance.json` is not the account in use.
  - While an engine runs, the status command follows the choice that engine recorded at start, whatever its own `PATH` holds. When no running engine has recorded one, it uses cc-router on its own `PATH`, and the header adds `(no running engine has recorded how it picks accounts; judged by this terminal's PATH)`.
- **Red flags:**
  - A `room above your reserve` segment on the cc-router path.
  - `account picked per step` shown while the loop was started without `cc-router`. That is a defect.
  - The engine's own account named as the last step's.

### 6. Let the old merge check wait for an account
- **URL:** the loop line `the old merge check waits for an account: {text}`
- **Action:** when the measured period ends with no account available, let the loop ask the old merge check.
- **Should feel:** patient. The check does not run, the line is printed once per change of text, and the loop asks again on the next cycle.
- **Should understand:**
  - An account wait is not a failed attempt, so it never uses up the check's three attempts.
  - The old merge check writes no waiting event.
  - When the check does run, its worker starts under the picked account.
- **Red flags:**
  - `attempt {k} of 3` after an account wait.
  - The account line repeated every cycle with the same text.

## Origin
- Created during the build of #6556 (run `2026-12-03T205320-spec-6556`), which starts each engine worker step under the account `cc-router engine account` picks, built against the command's stated output in thn-inc/terminal-config#544 with a fake `cc-router`.
- Updated during the build of #6561 (run `2026-12-04T170457-spec-6561`): the engine records its account-pick choice in its lock file, and `engine status` and `engine check #N` follow it. Status falls back to its own `PATH`, with a header note, when no running engine has recorded one.
- Updated at wrap-up of #6668 (run `2026-12-05T131143-spec-6668`): step 2 says a picked account that cannot log in makes the step a setup wait naming that account, with no try used, ended once a later pick logs in.
- Updated during the build of #6672 (run `2026-12-05T163327-spec-6672`): cc-router's `configDir: null` answer (thn-inc/terminal-config#563) is the primary account, and that step's worker (Build, Review, the old merge check) runs with `CLAUDE_CONFIG_DIR` unset.
