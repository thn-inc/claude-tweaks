---
files:
  - plugin/bin/lib/engine/settings.js
  - plugin/bin/lib/engine/measure.js
  - plugin/bin/lib/engine/report.js
  - plugin/bin/lib/engine/loop.js
  - plugin/bin/lib/engine/shapes.js
  - plugin/bin/lib/engine/word.js
  - tests/bin-lib/engine/settings.test.js
  - tests/bin-lib/engine/measure.test.js
  - tests/bin-lib/engine/report-measure.test.js
  - tests/bin-lib/engine/loop-measure.test.js
---

# Count Your Questions From a Mark

**Persona:** the maintainer, an admin of a repository the engine works in, who has just set the repository's switches ("Clean accepts", the deputy, their limits) the way he means to keep them and wants to measure, from this moment on, how many questions still reach him per merged item.
**Goal:** start the count with one typed line, and read it later at the terminal or on the hub without it mixing in the friction from before the mark.
**Entry point:** the repository's open "Engine settings" issue (label `engine-settings`, journey `change-an-engine-setting-with-a-set-line-6811`).
**Success state:** the engine counts, from the mark's time, the loop items merged and every question they raised, by kind; `engine report` prints that count inside the repository's `stand-ins measure` block, and the loop publishes it as a `counted` event the hub's Stand-ins page draws.

## Steps

### 1. Post the mark
- **URL:** a new comment on the Engine settings issue
- **Action:** post a comment whose first line is `/set count-mark here`.
- **Should feel:** like pressing a stopwatch. No value to type: the mark is the comment's own time.
- **Should understand:**
  - The issue's body lists the line with its effect: "the engine counts your questions and the merged items from this comment's time; a new mark restarts the count", and the defaults sentence ends `count-mark none`.
  - Only an admin's unedited line counts, as with every setting; anyone else's line gets the not-an-admin reply and changes nothing.
  - `/set count-mark`, `/set count-mark now` and `/set count-mark here again` are not read: the reply says `count-mark takes here`.
- **Red flags:**
  - A mark taken from a non-admin's line.
  - A mark whose time is the engine's clock rather than the comment's.

### 2. See the mark taken
- **URL:** `events.jsonl` (or the hub once it reads these events)
- **Action:** find the item-less `decided` event with `setting: 'count-mark'`, `value: 'here'` and `markedAt`.
- **Should feel:** certain. One event per mark, its `markedAt` equal to the comment's time.
- **Should understand:**
  - Each repository has its own mark and its own count; a look back across several repositories adds their counts by hand.
  - The mark in force is the newest such event in this machine's `events.jsonl` — never read from the issue.
  - The engine's `word` names `count-mark`: a machine whose word lacks it counts nothing, which is not the same as a zero count.
- **Red flags:**
  - Two events for one mark after a restart.
  - A `markedAt` on a voided mark.

### 3. Read the count in `engine report`
- **URL:** the repository's `stand-ins measure · {repo}` block of `node plugin/bin/engine.js report`
- **Action:** read `since your mark ({markedAt}): {q} questions · {m} merged items` and, when any question counted, `by kind:` with each kind's label and count, largest first.
- **Should feel:** a clean slate. Only what happened after the mark, with no reading from before mixed in.
- **Should understand:**
  - An item counts by when it merged: a loop item merged at or after the mark counts with every question it raised, asked before the mark or after its merge; an item merged a millisecond before the mark does not.
  - Items named with `engine once`, held but not merged, or stopped are not counted.
  - The lines print in the repository's block even where "Clean accepts" was never switched on, after its "never switched on here" line, and for a repository outside the report's period.
  - With no item merged since the mark the line reads `0 questions · 0 merged items` and no `by kind:` line follows.
  - The report works the count out from the events when it runs; it does not read the last published count.
- **Red flags:**
  - A count that includes an item merged before the mark.
  - The count lines in a repository with no mark in force.

### 4. Let the hub draw it
- **URL:** `events.jsonl`, `counted` events (`docs/engine-files.md`, "The counted event")
- **Action:** leave the loop running; it publishes the count with the stand-ins readings.
- **Should feel:** hands-off. The count reaches the Stand-ins page without a step of his.
- **Should understand:**
  - A `counted` event carries `markedAt`, `settingsComment`, `merged` and `questions` (kind key to count, keys above zero only); it is written at most once every ten minutes and only when it changed, and once more after each engine start.
  - The newest `counted` event per machine, repository and mark is the count; a reader adds machines.
  - A fault working out the count prints one line and leaves the stand-ins readings publishing.
- **Red flags:**
  - A `counted` event written every ten minutes with nothing changed.
  - A `counted` event carrying an earlier mark after a newer one.

### 5. Restart or stop the count
- **URL:** the Engine settings issue
- **Action:** post a new `/set count-mark here` to restart the count from now, or edit the mark's comment to void it.
- **Should feel:** deliberate. A new mark always replaces the old one; an edit, even a typo fix, ends the count.
- **Should understand:**
  - The earlier mark's `set` event and its last `counted` event stay in the file for the look back.
  - A voided mark publishes `value: 'none'` with no `markedAt`, and nothing is counted until a new comment sets one.
  - Changing a switch after the mark neither restarts nor ends the count.
- **Red flags:**
  - A count continuing from the voided mark.
  - The previous mark coming back in force after a void.

## Origin

- Created during the build of #6953 (run `2026-12-11T081515-spec-6953`): the `count-mark` setting, the `counted` event, the count in `engine report`, and the `count-mark` capability.
