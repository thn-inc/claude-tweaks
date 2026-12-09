---
files:
  - plugin/bin/ct-lane
  - plugin/bin/lane.js
  - plugin/bin/lib/lane/views.js
  - plugin/bin/lib/lane/state.js
  - plugin/bin/lib/lane/table.js
  - plugin/bin/lib/lane/log.js
---

# Read the Machine Lane at a Glance

**Persona:** The developer who owns this Mac and runs several Claude Code sessions on it at once. They have switched the heavy-run lane to recording or holding and want to know, without leaving the session they are in, whether the machine is crowded, what is running and waiting, and which of a repository's commands the lane treats as heavy.
**Goal:** See the lane in one line, then expand to the lists or to a repository's weights table when the line raises a question.
**Entry point:** `! ct-lane` typed into any Claude Code session (or `ct-lane` in a terminal); by full path `sh "{plugin}/bin/ct-lane"` when the launcher is not on PATH.
**Success state:** A single summary line, exit 0, that names the machine, its cores, the mode, whether the lane is congested, what is running and waiting, and today's figures. `--all` adds the running and waiting lists, and `weights` shows a repository's heavy commands with the reason each one got there. Nothing in the lane is written.

## Steps

### 1. Glance at the lane from a session
- **URL:** any session, the prompt: `! ct-lane`.
- **Action:** Type it and read the one line that comes back into the session.
- **Should feel:** Cheap and calm: one line, no wait, nothing switched. It is fine to type it in the middle of other work.
- **Should understand:**
  - A line such as `thomas-mbp · 12 cores · holding · congested (demand 24.5 of 12 over the last minute) · 4 running, 6 waiting · today: 1,912 heavy runs, p90 wait 21 s, 3 started without room, 4 claims held`.
  - "Running" counts the lane's running calls plus test-suite slot holders outside the lane. "Today" is the machine's local calendar day.
  - With nothing run today the line ends `today: 0 heavy runs, 0 claims held`.
- **Red flags:**
  - More than one line.
  - A count over 999 printed without its `,`.
  - A run from late last night, local time, counted as today.

### 2. See what is running and waiting
- **URL:** the terminal or a session: `ct-lane --all`.
- **Action:** Run it when the summary says congested, or when a call seems to wait.
- **Should feel:** Like reading a queue board. Biggest weights first, and each command named in full with its folder, so you can tell which worktree is responsible.
- **Should understand:**
  - The header repeats the first four parts of the summary, ending `(demand … of 12 cores over the last minute)`.
  - `running (12 of 12 cores)` lists weight, command, repository, worktree and time running, largest weight first.
  - A test-suite slot holder outside the lane shows its process's own command (`npm test`) and `(slot holder outside the lane, counted at its worker bound)`.
  - `waiting for the machine (6 calls, 15 cores)` lists waiting calls in queue order with how long each has waited.
  - The last line, `today: … · median wait … · p90 wait … · … claims held (median …)`, gives today's figures.
  - An empty list prints `none`.
- **Red flags:**
  - Columns that do not line up across the two lists.
  - A slot holder listed twice when it sits under a call the lane already holds for.
  - A command shortened or pooled.

### 3. See why a repository's commands are heavy
- **URL:** inside a checkout of the repository: `ct-lane weights`, or from anywhere `ct-lane weights --repository dispatch`. Add `--all` for the rest.
- **Action:** Read the table, then rerun it with `--all` to see the commands being measured and those judged not heavy.
- **Should feel:** Explained. Every row says how it got there, so a surprising heavy command can be traced to `learned`, `declared test command` or `gate`.
- **Should understand:**
  - The header is `thomas-mbp (12 cores) · dispatch · 4 heavy commands (--all shows 5 more: 1 being measured, 4 not heavy)`, and at most 20 heavy rows show without `--all`.
  - The columns are `command`, `weight`, `usual run` (90th percentile of recent runs), `cost per run` (median core-seconds), `runs` and `how it got here`.
  - Reasons read like `being measured: 1 of 3 runs, outside the lane`, `not heavy: under 5 core-s; looked at again from 12-17` or `not heavy: it idles (under half a core on a machine with room)`. A command that starts Docker says its work runs where the lane cannot measure it.
  - Run from a linked worktree, it shows the main repository's table.
- **Red flags:**
  - A `looked at again` date one day off around a daylight-saving change.
  - A table taken from the wrong repository when two share a folder name. That should be refused, listing both keys.

### 4. Read the lane when it is off, unusable, or the call is mistyped
- **URL:** the terminal: `ct-lane` on a lane never switched on, with `CI` set, with the lane's folders unreadable, or `ct-lane --bogus`.
- **Action:** Run each.
- **Should feel:** Told plainly what is going on and what to do next, never a stack trace.
- **Should understand:**
  - Off prints `studio · 18 cores · off. Nothing is recorded and nothing waits. To record: ct-lane mode recording`, with the reason in parentheses when one applies (`off (CI is set).`). Every view prints the same line.
  - An unreadable lane prints `thomas-mbp · the machine lane is unavailable (<CODE>: <message>). Heavy runs start without it and nothing is recorded.`, exit 0.
  - A malformed call prints `usage: ct-lane [--all] | ct-lane weights [--repository <name>] [--all]` on stderr, exit 2. `ct-lane --help` lists every subcommand.
  - `ct-lane weights` outside a repository says `ct-lane: name a repository with --repository <name>`, exit 1. An unknown name lists the repositories that have a table.
- **Red flags:**
  - A view that creates the lane's folders, or changes any lane file.
  - An unreadable weights folder reported as "none".

## Origin
- Created during the build of #6862 (Lane views, part of the heavy-run lane order #6852, `docs/superpowers/specs/2026-12-07-extend-the-machine-wide-suite-slot-plugin-bin-lib/`).
- Related: `check-whether-the-machine-lane-is-congested-6856.md` (the JSON state these views render) and `switch-the-machine-lane-mode-6854.md` (the mode the off line points to).
