---
files:
  - tools/lane-readout.js
  - tests/lane-readout.test.js
  - plugin/bin/lib/lane/log.js
  - plugin/bin/lib/lane/table.js
  - plugin/bin/lib/lane/names.js
---

# Read the Machine Lane Experiment

**Persona:** The claude-tweaks maintainer who switched the first machine's lane to recording by hand and now has to decide, from numbers alone, when the replay can run, whether to switch to holding, and whether holding earned its keep — without trusting the lane's own view of itself.
**Goal:** Know each day whether that day counts, which sessions to restart, what the next step is and by when; then, after both phases, get one verdict line and the cross-checks behind it.
**Entry point:** A terminal on the machine whose lane is recording or holding: `node tools/lane-readout.js --coverage`.
**Success state:** The maintainer knows how many recording (or holding) days count out of 7, the exact next command to run, and the last date to decide by; after 7 counted days in each phase, `node tools/lane-readout.js` prints a verdict line saying whether holding stays on, and the lane's mode, tables and log are byte-for-byte untouched.

## Steps

### 1. Check where the count stands — `--coverage`
- **URL:** `node tools/lane-readout.js --coverage` (or `--coverage --day <YYYY-MM-DD>` for one day)
- **Action:** Run it any day after recording starts. It prints one row per UTC day from recording start to yesterday: long-call time from the transcripts, the share the lane saw (rounded down), and whether the day counts (90% or more). Today never counts.
- **Should feel:** Like reading a gauge, not a report: a glance tells whether yesterday counted. With no recording day yet it answers `no recording yet: the lane's log has no recording day.` at once (exit 3), without reading any transcript.
- **Should understand:** Coverage is measured on the transcripts alone, so a lane that misses calls cannot flatter itself; REPL-mode sessions log their shell calls as virtual lines with no duration and are outside the count.
- **Red flags:** A printed `90%` that does not count; a day row for today; a run that takes minutes just to say there is no recording yet.

### 2. Act on the not-seen line
- **URL:** the `not seen on <MM-DD>:` line under the rows
- **Action:** Read which part of the last day's long-call time the lane did not see: sessions started before the build (named, most not-seen time first, with the lowest build version that has the lane) and commands still being measured (with a count of distinct names). Restart the named sessions.
- **Should feel:** Actionable — the names are the sessions to restart, not a statistic to puzzle over.
- **Should understand:** A session whose plugin version cannot be read from its transcripts counts as started before the build; the two parts add up exactly to the unseen time (printed shares may differ by rounding).
- **Red flags:** Two sessions with the same custom title collapsed into one; the line naming sessions that are clearly current.

### 3. Follow the Next line
- **URL:** the `recording days counted: <n> of 7.` line
- **Action:** Read the next step: wait (`Next: the replay, when 7 days count.`), run the replay command it prints (`Next: the replay: node tools/lane-replay.js --day <D> --pass today`, D being the counted day with the most lane weight), or, once holding has started, wait for 7 holding days. Every form ends `Decide by <date> at the latest.` — 30 days after recording started.
- **Should feel:** Like a checklist that tells you the one thing to do next and the deadline.
- **Should understand:** The script never changes the lane's mode; switching is the maintainer's own `ct-lane mode …` command.
- **Red flags:** A replay command with no day; a deadline that moves.

### 4. Read the verdict after both phases
- **URL:** `node tools/lane-readout.js` (add `--by-command` for per-command medians)
- **Action:** With 7 counted days in each phase it prints the phase table, the two conditions (median time to verdict in 5-minute windows with 10+ runs in flight; subagent calls over 5 minutes per 100 heavy runs), the equal-demand table, the eight cross-checks, the largest not-heavy commands, the commands whose run cost changed between phases, and the verdict line. Too few days, or no qualifying window, prints a `no verdict:` line and exits 3.
- **Should feel:** Decisive: one line says whether holding stays on, and if not, the exact command to switch it off.
- **Should understand:** Neither the equal-demand table nor the cross-checks are conditions; commands whose run cost changed between the phases are left out of the first condition's pooled median.
- **Red flags:** A verdict printed on fewer than 7 counted days in either phase; `NaN` anywhere; a lane file changed after the run.

## Origin
- Created during build of #6865 (Lane readout script), part of the heavy-run lane order #6852
- Steps 1-4 built in this session
- Related specs: #6854 (Lane files and mode), #6855 (Command names and the weights table), #6864 (Lane replay script), #6866 (Recording and the switch to holding), #6867 (Holding verdict)
