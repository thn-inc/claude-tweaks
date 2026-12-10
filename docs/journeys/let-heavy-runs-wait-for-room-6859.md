---
files:
  - plugin/bin/hooks.js
  - plugin/bin/lib/hooks/lane.js
  - plugin/bin/lib/hooks/pre-tool-use.js
  - plugin/hooks/hooks.json
  - plugin/bin/lib/lane/queue.js
  - plugin/bin/lib/lane/watcher.js
  - plugin/bin/lib/lane/entries.js
---

# Let Heavy Runs Wait for Room

**Persona:** The developer who owns this Mac, runs several Claude Code sessions on it at once, and has typed `! ct-lane mode holding --confirm` after the recording week. They want heavy runs to stop piling onto a full machine, without any session seeing an error, a refusal or extra output.
**Goal:** Let a heavy call wait a bounded time for room before it starts, so the machine's cores are shared instead of oversubscribed, while every call still runs and returns what it would have returned.
**Entry point:** Ordinary work in sessions on a machine whose lane is in holding mode. While a call waits, `! ct-lane state` and `! ct-lane --all` show the lane.
**Success state:**
- On a free lane, a heavy call starts at once.
- On a full lane, it starts once room frees up, or when its wait bound runs out. The bound is twice its usual run time, at least 20 s and at most 4 min.
- Its day-log `run` line carries `waitedMs`, and `"startedWithoutRoom":true` only when the bound ran out.
- No call is refused, rewritten or annotated by the lane.

## Steps

### 1. Run a heavy command while the machine is quiet
- **URL:** any session in a repository whose weights table marks the command heavy, such as `cd apps/web && pnpm vitest run` (weight 4) on a 12-core Mac with nothing else running.
- **Action:** Let Claude run the command as part of normal work.
- **Should feel:** Exactly like before holding. No pause before the call starts.
- **Should understand:**
  - The call's `run` line shows `waitedMs` 0.
  - A call holding only measuring, not-heavy or unknown commands never waits in any mode.
- **Red flags:**
  - A noticeable delay on a quiet machine.
  - Any `systemMessage`, `additionalContext` or stderr text from the lane.

### 2. Run a heavy command while the lane is full
- **URL:** two or more sessions running heavy suites at once, so the weight in use equals the core count, then a third session's heavy call.
- **Action:** Let the third call start, and type `! ct-lane state` while it waits.
- **Should feel:** Like a slow start, nothing more. The call is never told it is waiting and is never refused.
- **Should understand:**
  - `ct-lane state` counts the waiting call in `waiting`, with its weight in `waitingWeight` and `demand`.
  - A lighter call that fits may start ahead of a heavier earlier one, but only until the earlier one has waited 60 s.
  - The call starts when room frees up, or at its bound: a 41 s run waits at most 82 s, and a run with no usual time yet waits 20 s.
  - A call heavier than the whole machine starts as soon as nothing else is in use.
  - The hook's registered `timeout` (360 s in `plugin/hooks/hooks.json`) is longer than any wait plus the gh read gate's 60 s hold, so Claude Code never cuts a wait short. The wait happens on both hook paths, the quick skip path in `plugin/bin/hooks.js` included.
  - Its `run` line carries `waitedMs`, and `"startedWithoutRoom":true` only when the bound ran out.
- **Red flags:**
  - A call that waits past 4 minutes, or a call that never starts.
  - Its output or exit code differing from a run without holding.
  - Two `run` lines, or none, for one waited call.

### 3. Stop a call while it waits
- **URL:** a session whose heavy call is waiting on a full lane.
- **Action:** Press Esc to stop the call, then type `! ct-lane state`.
- **Should feel:** Clean. Stopping a waiting call leaves nothing behind in the lane.
- **Should understand:**
  - The next `ct-lane state` shows no waiting entry for the stopped call, and no line is written for it.
  - No watcher starts and no call marker is left, because both come only after the wait.
- **Red flags:**
  - A dead waiting entry still counted a minute later.
  - A `run` line for a call that never ran.

### 4. The lane breaks during a wait
- **URL:** a heavy call waiting on a full lane when the lane's folders stop being writable (a full disk, changed permissions).
- **Action:** Let the call continue.
- **Should feel:** Unnoticed. The call starts at once, as it would without the lane.
- **Should understand:**
  - A fault reading or writing the lane ends the wait at once, and the call runs.
  - A fault before the wait means no wait and no watcher.
  - The watcher, when it starts, records the run without an entry id.
- **Red flags:**
  - A Bash call blocked, delayed or failed because of a lane fault.

### 5. Another gate denies the call
- **URL:** a heavy call that the worktree gate, test routing or another plugin gate denies.
- **Action:** Read Claude's reply.
- **Should feel:** Like the deny alone. The lane added no time.
- **Should understand:**
  - The wait runs only on a call no gate denied, after the guard rewrite and test routing have fixed the final text.
  - A command whose own entry takes the lane itself (the test path's suite run) is left alone: no wait, no watcher.
- **Red flags:**
  - A denied call that took longer than the deny itself.

### 6. The watcher's entry is put back by a reader
- **URL:** a heavy call held in holding mode, at the moment a `ct-lane` reader reaps and then puts back its running entry.
- **Action:** Let the call finish, then read the day log.
- **Should feel:** Invisible. The run is measured as usual.
- **Should understand:** A watcher that finds its entry briefly missing writes it again with the same id, so the call keeps its weight and gets its `run` line.
- **Red flags:**
  - A held call with no `run` line although its shell ran to the end.

## Origin
- Created during the build of #6859 (Hook holds heavy runs, part of the heavy-run lane order #6852). Step 6 is the order's promise row F5, taken in by this part.
- Related: `let-sessions-record-heavy-runs-6858.md` (recording), `check-whether-the-machine-lane-is-congested-6856.md` (`ct-lane state`) and `switch-the-machine-lane-mode-6854.md`.
