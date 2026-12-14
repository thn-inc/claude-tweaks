---
files:
  - plugin/bin/engine.js
  - plugin/bin/lib/engine/report.js
  - plugin/bin/lib/engine/report-route.js
  - tests/bin-lib/engine/fixtures/route-walk5.js
  - tests/bin-lib/engine/fixtures/route-walk5-expected.txt
  - plugin/bin/lib/engine/baseline.js
  - plugin/bin/lib/engine/period.js
  - tests/bin-lib/engine/report.test.js
  - tests/bin-lib/engine/fixtures/report-expected.txt
  - plugin/bin/lib/engine/measure.js
---

# Read Whether the Engine Is Worth It With `engine report`

**Persona:** the maintainer at the end of the engine's trial period, about to answer keep, another period or stop. They are at a terminal on the machine the engine runs on, with `weights.json` written from the token measurement and `baseline.json` written once at setup.
**Goal:** see the engine's cost per merged small item against one fifth of what v6's session lane cost, and read the guards beside it, so a good median over a few easy items is not taken for a win.
**Entry point:** `node plugin/bin/engine.js report` (no arguments).
**Success state:** one page of text ending in `points are worked out here only, …`, exit 0, with nothing written to GitHub or to the engine's folder.

## Steps

### 1. Run it and read the header
- **URL:** `node plugin/bin/engine.js report`, its first five lines
- **Action:** type it anywhere on the machine. The engine's folder comes from `CLAUDE_TWEAKS_ENGINE_DIR`, else `~/.claude-tweaks/engine`. The first line reads `items the loop took since its first on {date} · {n} of 20 · day {d} of 28`. Below it come one line per repository, the merged, waiting, held, stopped and taken-out counts, the models per step, and `weights of {date}`.
- **Should feel:** settled. These are counts the events already hold, not judgments.
- **Should understand:**
  - The period starts at the first item the loop took by itself. Items the maintainer named with `engine once #N` never count toward the 20.
  - After an `engine period another` answer, the items count from the first loop item after that answer.
  - With no loop item yet, the first line is `the loop has taken no item yet`, the header's counts are left out, and the median reads `—`. The baseline and the bar still print when `baseline.json` is there.
- **Red flags:**
  - Any argument other than none: it prints `usage: engine report` and exits 2.
  - A change in the folder's files after the run.

### 2. Read the measure against the bar
- **URL:** the lines `median weekly points per merged item`, `baseline: v6 session lane, small records`, `counting rule: …`, `the bar: at most one fifth of the baseline`
- **Action:** compare the median with the bar. The verdict reads `met so far` or `missed so far` only when every input is readable.
- **Should feel:** careful, not triumphant. The baseline is always printed with how it was got: its record count, its date and its counting rule.
- **Should understand:** when any of these holds, the bar line reads `not read` in place of the verdict, and the reason is printed on a line of its own. When too few items is the only reason, the bar line itself reads `too few items to read the bar`.
  - `baseline: no baseline.json yet; the bar is not readable`: no `baseline.json` in the engine's folder.
  - `baseline: baseline.json is not valid ({error}); the bar is not readable`: a `baseline.json` that fails its check.
  - `too few items to read the bar`: fewer than ten merged loop items.
  - `the baseline is thin: {n} records; the bar is not readable`: fewer than ten baseline records.
  - `no weights file: tokens only`: no `weights.json`. The figures are then tokens, not points.
  - `weights.json is not valid ({error}): tokens only`: a `weights.json` that fails its check.
  - `the baseline was weighed with other weights (…)`: `baseline.json` was computed with a different `weights.json` date.
- **Red flags:**
  - `met so far` beside any of those notices.
  - A median that moved when a held or stopped item was added.

### 3. Read the guards beside it
- **URL:** the block under `guards · read these with the bar; none of them is in the median`
- **Action:** read each line against the bar. Each one asks a question:
  - Total spend ÷ merged items: did unmerged work cost a lot?
  - Questions asked of you per merged item: what did it cost the maintainer?
  - Refused at admit, by reason: how much did the engine refuse?
  - The loop's time: where did the time go (working, waiting for you, waiting for tokens, paused, nothing to take)?
  - Dearest item and dearest single step, worker starts per merged item, trips back by reason.
  - Points by kind of token, context written again, first turn of a worker.
  - Accepted without a change, held for a gap.
  - Old merge check: `not run yet: it is run once, when the period ends` until the period ends. Afterwards it shows `{h} of {n} would have gone to you` (with `· {k} not judged` when any verdict is missing), followed by `of those, not raised by Review` listing the items Review's readings did not raise, or `none`.
  - The driver stays: shown only when the recorded admission comparison names items the engine would not take.
- **Should feel:** sober. A guard has no pass line of its own. It is read with the bar.
- **Should understand:**
  - Total spend counts every worker and every try, held and stopped items included, and names their spend when there is any.
  - The time split counts every moment once, in the first class that holds: paused, working, waiting for tokens, waiting for you, nothing to take.
  - Accepted without a change counts only your own acceptances, and questions asked of you per merged item drops as a stand-in answers in your place. Right below the guards, two lines give the branch figures: `visits that started behind main: {b} of {v}` and, when any visit was brought up to date, conflicted or failed, the count of each (journey `keep-engine-branches-up-to-date-with-main-6957`). The answers the stand-ins gave are listed after them, under `answered for you · last 7 days`: one heading per stand-in and rule number (`"Clean accepts", rule 1: …`, `"the deputy", rule 1: …`), one line per answer, newest first (an acceptance with its count of the day, or the deputy's decision and the hold it answered), or `"Clean accepts": none` (journeys `let-the-stand-in-accept-a-clean-item-6813` and `let-the-deputy-steer-a-held-item-6815`). After that block, one `stand-ins measure · {repo}` block per repository compares the questions and spend per merged item after the switch-on with the 30 items before (journey `read-whether-the-stand-ins-cut-your-questions-6814`). Then the `deputy · last 7 days` block shows what the deputy answered and passed on, by kind of hold and by first failing line, its points today, and each repository's limit (journey `let-the-deputy-steer-a-held-item-6815`).
  - Below the deputy block, `the door · same period` counts the items the engine gave back, in two lines: `given back, by need` (network, tool, sandbox, large, remove or rename, protected, github, every one printed, 0 included) and `at Plan {p} · at Build {b}` with `spent {points} on them`, the engine's whole spend on those items (record #7018). The counts cover the same period as the figures above. With no loop item yet there is no period, and the door block is not printed.
  - The deputy's own calls count in total spend and in the dearest item, but in no step's figures: the dearest step and the points by kind of token leave them out.
- **Red flags:**
  - An invalid `merge-check-verdicts.json`, `admission-comparison.json` or `period.json` that is not named as `… is not valid (…)`.
  - A time split that hides a long `paused` stretch under `working`.
  - Trips back named by event reason codes (`tests-failed`) instead of the report's words (`tests failed`).

### 4. Read the lanes, the named items and the footer
- **URL:** `small items merged in the period, by lane`, `named by the maintainer, not counted above`, the `credential waits …` line, and the `events read …` footer
- **Action:** read how many small items each lane merged, and the named items' own count and median. Read the credential line: the waits for a GitHub token with the hub reachable and unreachable, over the items the loop took under the hub's identity (`credential waits: not measured` when it took none). Then check the footer for malformed lines and events of an unknown kind. Each one is named by its line number.
- **Should feel:** complete. Nothing in the event file was dropped without a trace.
- **Should understand:**
  - The v6 lane's count comes from one read-only list call per repository: closed `size:low` issues the engine did not merge.
  - When GitHub cannot be read, the line says `v6 session lane not read ({reason})`, and the report still exits 0.
  - A weight missing for a model prints `no weight for {model}/{kind}`, and those tokens add no points.
  - Between the credential line and the footer, the report prints one line per change of a repository's order, read from its `line` events: `{owner/repo}: the line takes priority first since {date}`, or `{owner/repo}: the line takes the oldest grant first again since {date}`. A repository whose order never changed prints none; see `set-an-item-aside-and-take-priority-first-6816.md`.
- **Red flags:**
  - A malformed line that is not listed.
  - A GitHub call that writes.
  - `v6 session lane not read` with no reason.

### 5. Read the route window's blocks
- **URL:** the lines after `credential waits`, from `by route · since the setting was merged in …` to the `"engine sandbox" check` row
- **Action:** read the small and medium columns side by side, then the scoring and all-in rows, the door and the failing-base rows.
- **Should feel:** that the door's cost is on the page: what the engine gave back, what the session lane then cost, and what is waiting on you now.
- **Should understand:**
  - The window has its own dates, printed in its heading: it starts when the setting line is merged in the second repository. With the line in one repository only the report prints the one line `the wider route is on in {repository} since {date}; the window opens when it is merged in the second repository`, with it in none `the wider route is not on in any repository`.
  - Each guard row ends in `met` or `not met`; the bar and all-in rows print no verdict when the medium baseline is missing or refused.
  - A row whose source cannot be read prints `not read ({reason})` and the others still print.
- **Red flags:**
  - A guard row that reads `not met` and is read as `met`.
  - A `points not recorded` that should carry a number: the fix runs of `bases.json` hold no `points`.

## Origin
- Created during the build of #6394 (run `2026-12-01T054216-record-6394`). It added `engine report`, the one place the engine's points are worked out.
- Updated during the build of #6395 (run `2026-12-02T063053-spec-6395`). The old merge check's verdicts, the admission comparison and the new period after `another` now show in the report.
- Updated at wrap-up of #6813 (run `2026-12-08T064704-spec-6813`): step 3 says the acceptance guard counts only your own acceptances and the report lists the stand-in's answers under `answered for you · last 7 days`.
- Updated at wrap-up of #6816 (run `2026-12-08T064654-spec-6816`): step 4 says the report prints a line per change of a repository's order above the footer.
- Updated during the build of #6814 (run `2026-12-08T124653-spec-6814`): step 3 says the stand-ins measure block follows the "answered for you" block.
- Updated at wrap-up of #6815 (run `2026-12-08T154436-spec-6815`): step 3 says the "answered for you" block lists the deputy's answers, the `deputy · last 7 days` block follows the stand-ins measure blocks, and the deputy's calls stay out of the step figures.
- Updated at wrap-up of #6957 (run `2026-12-11T081511-spec-6957`): step 3 says the report's two branch-figure lines sit between the guards and the "answered for you" block.
- Updated during the build of #7029 (run `2026-12-14T124128-spec-7029`): step 5 says the report prints the route window's blocks, the door and the failing-base rows after the credential line.
