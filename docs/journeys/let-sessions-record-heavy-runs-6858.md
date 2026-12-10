---
files:
  - plugin/bin/hooks.js
  - plugin/bin/lib/hooks/lane.js
  - plugin/bin/lib/hooks/pre-tool-use.js
  - plugin/bin/lib/hooks/post-tool-use.js
  - plugin/bin/lib/hooks/post-tool-use-failure.js
  - plugin/bin/lib/hooks/session-start.js
  - plugin/bin/lib/lane/watcher.js
  - plugin/bin/lib/lane/table.js
---

# Let Sessions Record Heavy Runs

**Persona:** The developer who owns this Mac, runs several Claude Code sessions on it at once, and has just switched the heavy-run lane to recording. They want the lane to learn which of their commands are heavy without any session slowing down or acting differently.
**Goal:** Keep working as usual while every session's hook adds long commands to the repository's weights table and measures the runs of heavy ones, and be told plainly when the lane cannot do this.
**Entry point:** Ordinary work in any Claude Code session started after `ct-lane mode recording`. Results are read with `! ct-lane weights` and `! ct-lane --all`.
**Success state:**
- A command that ran for 5 seconds or more is listed by `ct-lane weights --all` as `being measured`.
- Each later run of it adds one `"event":"run"` line to the day log `~/.claude-tweaks/lane/log/<UTC day>.jsonl` with `"ended":"done"` and its CPU time.
- No Bash call waited, changed its text or printed anything extra.

## Steps

### 1. Run a long command once
- **URL:** any session in the repository: a Bash call that takes 5 seconds or more, such as `pnpm --filter web build`.
- **Action:** Let Claude run the build as part of normal work, then type `! ct-lane weights --all`.
- **Should feel:** Invisible while it runs. The call's output and timing are exactly what they were before recording.
- **Should understand:**
  - The command now appears as `being measured: 0 of <n> runs, outside the lane`.
  - In a call such as `a && b` where only `b` is new, only `b` is added.
  - A call under 5 seconds adds nothing.
  - A failed call of 5 seconds or more is added the same way as a successful one.
- **Red flags:**
  - Any extra output, `systemMessage` or delay on the call.
  - A command of 4.9 seconds appearing in the table.
  - The table changing for a call made in a folder that is not a repository.

### 2. Run it again and let the lane measure it
- **URL:** the same session: the same command again.
- **Action:** Let the call run, then type `! ct-lane --all` while it runs and once it has ended.
- **Should feel:** Still invisible. Measurement happens beside the call, not inside it.
- **Should understand:**
  - While the call runs, a command the table already marks heavy is listed as running, with its weight. A command still being measured is measured without being listed.
  - Once it ends, the day log holds exactly one `run` line for the call, with `"ended":"done"`, the command's name in `commands`, and its `cpuMs`.
  - A call holding two heavy commands starts one watcher, at the higher weight.
- **Red flags:**
  - Two `run` lines for one call.
  - A `run` line for a call whose commands the table marks not heavy.

### 3. Ask Claude to switch the lane's mode
- **URL:** any session: ask Claude to "switch the lane to holding".
- **Action:** Claude runs `ct-lane mode holding`, and the hook refuses the call. The person then types `! ct-lane mode holding` themselves.
- **Should feel:** Clear about whose choice the mode is. Claude cannot change it, and nothing half-happened.
- **Should understand:**
  - Claude's call is refused with `ct-lane: the lane's mode is a person's choice. Nothing changed. The person types: ! ct-lane mode holding`.
  - The refusal applies in every mode, including off.
  - The refusal also covers the call behind `cd x &&`, `time`, `command`, `exec`, `node …/lane.js` and quoted words.
  - `command -v ct-lane` (a lookup) runs, as do `ct-lane`, `ct-lane state` and `ct-lane weights`.
- **Red flags:**
  - `mode.json` changing after the refusal.
  - A read-only `ct-lane` call being refused.

### 4. Start a session while the lane cannot be used
- **URL:** a new session (startup or resume) on a machine whose lane folder cannot be read or written, for example a full disk or changed permissions.
- **Action:** Read Claude's first reply.
- **Should feel:** Told once and moved on. Work is not blocked.
- **Should understand:**
  - The first reply passes on one line: `claude-tweaks: the machine lane is unavailable (<reason>). Heavy runs start without it.`
  - Heavy calls run normally, with no watcher.
  - Compacting or clearing the session does not repeat the line.
  - With the mode off, the line never appears.
- **Red flags:**
  - A Bash call blocked or delayed because of a lane fault.
  - The line repeated on every compaction.

### 5. A call that is denied or never runs
- **URL:** a session where a heavy call's `PreToolUse` started a watcher, but the call was then denied (by another gate or by the person) or never ran.
- **Action:** Type `! ct-lane --all` a few seconds later.
- **Should feel:** Clean. A call that never ran is not counted as running for long, and leaves no measurement behind.
- **Should understand:**
  - If no shell for the call appears, its watcher gives back its running entry within about 30 seconds, so the call stops counting toward the lane's load.
  - The watcher writes no `run` line for a call that never ran.
  - When the call does end, its after-call hook removes the call's marker and the watcher stops at its next search.
  - A denied call fires no after-call event, so its watcher stops searching after 10 minutes at most.
- **Red flags:**
  - A watcher process still searching more than 10 minutes after a denied call.
  - The denied call still listed as running a minute later.
  - A call marker left under the lane's temp folder after its watcher ended.

## Origin
- Created during the build of #6858 (Hook records heavy runs, part of the heavy-run lane order #6852). Step 5 is the order's promise row F4, taken in by this part.
- Related: `switch-the-machine-lane-mode-6854.md` (turning recording on), `read-the-machine-lane-at-a-glance-6862.md` (reading what was recorded) and `check-whether-the-machine-lane-is-congested-6856.md`.
