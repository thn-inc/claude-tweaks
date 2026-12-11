---
files:
  - plugin/bin/lib/engine/measure.js
  - plugin/bin/lib/engine/report.js
  - plugin/bin/lib/engine/loop.js
  - plugin/bin/lib/engine/shapes.js
  - tests/bin-lib/engine/report-measure.test.js
  - tests/bin-lib/engine/measure.test.js
  - tests/bin-lib/engine/loop-measure.test.js
---

# Read Whether the Stand-ins Cut Your Questions With `engine report`

**Persona:** the maintainer of a repository the engine works in, who switched the stand-in "Clean accepts" on (journey `let-the-stand-in-accept-a-clean-item-6813`) and wants to know whether it took questions off him without costing more. He reads the report at a terminal on the engine's machine, before the hub's Stand-ins page exists.
**Goal:** compare the questions that still reach him per merged item, kind by kind, and the spend per merged item, over the first 10, 20 and 30 items merged after the switch-on against the 30 merged items before it.
**Entry point:** `node plugin/bin/engine.js report` (no arguments).
**Success state:** one `stand-ins measure · {repo}` block per repository the period's events name, after the `answered for you · last 7 days` block, each reading marked `final` or `not final until {date}`; exit 0 and nothing written to GitHub or the engine's folder.

## Steps

### 1. Find the block for the repository
- **URL:** the `stand-ins measure · {repo}` lines of `engine report`
- **Action:** run the report and find the repository's block, after the "answered for you" block and before the lane line.
- **Should feel:** factual. The heading says when "Clean accepts" was switched on and under which rule, and every later change (`· off on {date}`, `· on rule {n} on {date}`).
- **Should understand:**
  - A repository where it was never switched on reads `stand-ins measure · {repo}: Clean accepts was never switched on here` and nothing more.
  - Before 10 items merged after the switch-on, the block reads `no reading yet: {n} of 10 merged items since it was switched on` and still prints the 30 items before.
  - The switch-on time is the first `/set clean-accepts on rule {n}` this machine took, whatever the rule; a later off or rule change does not restart the count.
  - Two repositories with the same name under different owners print their full `owner/name`.
  - A repository with a count mark in force also prints `since your mark (…): {q} questions · {m} merged items` (and `by kind:`) in its block, even outside the period or with Clean accepts never switched on (journey `count-your-questions-from-a-mark-6953`).
- **Red flags:**
  - A block that starts again after an off-and-on.
  - The block moving the period lines above it (the period day, the time split, the 7-day "answered for you" window).

### 2. Read what still reaches you, kind by kind
- **URL:** `reaching you per merged item, at {10|20|30} items` and its indented kinds, then `the {b} merged items before`
- **Action:** compare each reading's questions per merged item with the 30 items before, and read the kinds largest first: acceptances needing reading or not marked, merges with no or an old grant, merges of a guarded file or screen path, holds on the way to Merge.
- **Should feel:** read kind by kind, not as one number. A fall in "merges with no or an old grant" is the backlog ending, not the stand-in's work.
- **Should understand:**
  - Only loop items count; items named with `engine once #N` stay apart, as in the rest of the report.
  - A merged item whose Accept question was not asked yet is not counted until it is.
  - No aim is printed: "under 1" or "near 1" is the maintainer's reading of the number.
- **Red flags:**
  - A reading counted from items an engine without stand-ins took.
  - `none` in the before line when items merged before the switch-on.

### 3. Read who answered, the overrules and the waiting
- **URL:** `answers per merged item, by who`, `stand-in answers overruled`, `acceptances asked since marking began`, `time from an answer to its effect`, `the loop's time waiting for you`
- **Action:** read the newest reading's answers by `you`, `Clean accepts` and `the deputy`, how many stand-in acceptances he overruled with Change or Take out, the acceptances marked "needs no reading" that he accepted with nothing changed, the median and longest time from an answer comment to its effect, and the waiting share against before.
- **Should feel:** a check on trust. An overrule count above zero is a reason to read the rule again.
- **Should understand:**
  - An answer the deputy gave counts under `the deputy` in the answers by who. It is not a Clean accepts answer, and the deputy is not what switches the block on.
  - The waiting share is machine-wide: it is the whole loop's time on this machine, not this repository's alone.
  - The time from an answer to its effect counts only answers read from a comment, on this repository's loop items.
- **Red flags:**
  - An overrule counted against your own acceptance.

### 4. Read the spend against the bound
- **URL:** `spend per merged item, at {n} items` with its three causes, and `spend per day, last 7 days`
- **Action:** compare each reading's spend per merged item with the 30 items before; the bound is a tenth above that figure.
- **Should feel:** sober. A reading above the bound reads `over the bound {b}: before {x}` in place of `before {x} · bound {b}`.
- **Should understand:**
  - The split always follows: trips after a Change of yours at a hold, trips after an overrule or a take-out, the deputy's own calls, trips the deputy's answers started, and the rest. A trip belongs to the newest answer before it, so a trip after a deputy answer is the deputy's until you answer.
  - The 7 days end on the date of the newest event other than the engine's own `measured` events.
  - A before item taken out or stopped after the switch-on counts in the before figure only.
  - A zero spend per item before gives a bound of 0: any spend after reads over it.
  - Without a weights file the figures are tokens and the block says `spend in tokens: no weights file`.
- **Red flags:**
  - A spend line with no split under it.
  - The deputy's calls or trips left in the rest.
  - A tokens figure labelled points.

### 5. Know when a reading is final and what was left out
- **URL:** the third column of each `reaching you` line, `not counted yet: {n} merged items …`, and `left out: {n} items …`
- **Action:** treat a reading as settled only when it reads `final`: 7 days after the last of its items was accepted. Until then it reads `not final until {date}`, or `not final: {n} not accepted yet`.
- **Should feel:** patient. The 7 days are the window in which any acceptance can still be overruled.
- **Should understand:**
  - `not counted yet` counts merged items not asked the Accept question yet; each joins a reading or `left out` once it is asked.
  - `left out` counts the items this machine took with an engine that does not read stand-ins; the hub adds up the other machines.
  - The engine loop publishes each reading as a `measured` event (`docs/engine-files.md`), at most once every 10 minutes and only when it changed, so the hub can show the same numbers; a fault in working them out prints one line and the loop keeps building.
- **Red flags:**
  - `final` while an item of the reading is not accepted.
  - The report writing a `machine-id` file or any event.

## Origin
- Created during the build of #6814 (run `2026-12-08T124653-spec-6814`): the stand-ins measure block in `engine report`, `measure.js`, and the `measured` event the loop publishes.
- Updated during the build of #6815 (run `2026-12-08T154436-spec-6815`): step 3 adds the deputy to the answers by who, step 4 adds its two spend causes (see `let-the-deputy-steer-a-held-item-6815`).
- Updated during the build of #6953 (run `2026-12-11T081515-spec-6953`): step 1 notes the count-from-your-mark lines a marked repository's block carries.
