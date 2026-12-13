---
files:
  - plugin/engine/limits.json
  - plugin/bin/lib/engine/limits.js
  - plugin/engine/briefs/needs.md
  - plugin/engine/process.json
  - plugin/bin/lib/engine/build.js
  - plugin/bin/lib/engine/shapes.js
  - plugin/bin/lib/engine/run-item.js
  - plugin/bin/lib/engine/holds.js
  - plugin/engine/examples/handoff-card-needs.txt
  - plugin/bin/lib/engine/judge-try.js
---

# Name a Need on the Builder's Card

**Persona:** the maintainer who runs the factory engine on their Mac with the setting line `engine-takes-wider: on`, and who reads the engine's printed lines, the hub and the hold questions to see why an item is not moving.
**Goal:** a builder that hits a limit of its environment names it on one `Needs:` line of its card, instead of the limit coming back to the maintainer as a question.
**Entry point:** the setting line `engine-takes-wider: on`, then the next item the engine builds.
**Success state:** a builder's card carries `Needs: {word} {words}` between `Open:` and `STATUS:`; a changed test the sandbox refuses goes back to Build with the engine's own note; a hold raised after a `Needs: other` card shows the builder's words, marked as not checked.

## Steps

### 1. Turn the setting on and see the builder's brief carry the Needs lines
- **URL:** the setting line `engine-takes-wider: on`, and the brief the Build step hands the builder
- **Action:** set the line, then let the engine admit an item. The door reads it as on, so the admitted plan's `wider` is true.
- **Should feel:** like a switch with no side effects beyond the one it names: the builder is told about the line, nothing else changes.
- **Should understand:**
  - With the line on, `plugin/engine/briefs/needs.md` is appended to the filled builder's brief, after the card's form. It lists the eight words and what each means, says at most one `Needs:` line, and that nothing checks it against the sandbox. A worker never reads `limits.json`; the fragment is the only place it reads the list.
  - With the line absent or off, the brief is byte for byte what it was before this part (a committed fixture pins it).
  - The fragment's size is pinned in `fit.briefs.needs`, so the brief cannot grow with the table.
  - The door reads the line from `.claude-tweaks/policy.yml` at the head of the default branch, never from a checkout, and turns `wider` on only when `engine-takes-small` reads `on` too. With `engine-takes-small` off or unset, or a policy file the door cannot read, the brief is as with the line off.
- **Red flags:**
  - A builder's brief with the line off that differs from the previous release's.
  - The Needs lines in a brief for an item whose door did not read the line as on.

### 2. Read a card that names a need
- **URL:** the item's `HANDOFF-CARD.txt`, as kept on the checkpoint
- **Action:** let a builder meet a limit it cannot work around, such as a package it cannot install, and end its card.
- **Should feel:** plain. One line says what the item needs, in the builder's own words.
- **Should understand:**
  - The line is `Needs: {word} {words}`, between `Open:` and `STATUS:`. The word is one of `github`, `sandbox`, `protected`, `network`, `tool`, `remove`, `rename`, `other`, lowercase, and the words are not empty. A `github` line ends `; done-when: yes` or `; done-when: no`.
  - At most one such line. Any line starting `Needs:` in that place is read as the Needs line, so one that does not parse makes the card invalid, even when meant as `Open:` text. The engine never guesses a need.
  - The card's result keeps `need: { need, words, doneWhen }`, and the checkpoint's cards keep it. The line is the worker's word and is not checked against anything.
  - The card form's version is unchanged, so an older engine's validator also accepts the card.
- **Red flags:**
  - A card with `Needs: Network x` or a `github` line without `done-when` accepted as valid.
  - A card with two `Needs:` lines accepted as valid.

### 3. Get the engine's own note when a changed test needs what the sandbox refuses
- **URL:** the item's events and the next Build visit's material
- **Action:** let a builder change a test file whose test runs something the test sandbox refuses, so the Test output holds the refusal the limits table names (`ps: operation not permitted`).
- **Should feel:** like the engine already knowing this limit, with no question asked of the maintainer.
- **Should understand:**
  - The item goes back to Build with the table's fixed note, in its own material kind `limit-note`, before any base comparison. The `sent-back` event has reason `tests-failed` and `note: ps`, and it counts one ordinary trip.
  - The note is chosen by code from the output, never by a model, and is read from `plugin/engine/limits.json`; it reaches only the next visit.
  - A block of an unchanged file, or a block with no file, takes the usual trip with no note.
- **Red flags:**
  - A note on a `sent-back` event for a test file the item did not change.
  - The note written in code instead of read from the table.

### 4. Read a hold that follows a `Needs: other` card
- **URL:** the hold's question comment, above its rule line
- **Action:** let a builder end with `` Needs: other needs `jq`, which is not on this machine `` and the item then be held.
- **Should feel:** that the engine is passing on the builder's words and saying whose they are.
- **Should understand:**
  - The hold shows `The builder says, not checked: needs 'jq', which is not on this machine` above the rule line. The words go through the model-words path, so backticks show as single quotes, newlines become spaces, and the line is cut at 200 characters.
  - The hold reads the need from the last card kept on the checkpoint and adds the line to any hold raised while that card carries `Needs: other`. A card with any other word adds nothing.
- **Red flags:**
  - The builder's words shown without the `not checked` marking.
  - A hold after a card with no Needs line carrying the line.

### 5. See a give-back need end the item at Build
- **URL:** the item's events and the issue's comments
- **Action:** with the line on, let a small item's builder end its card with `Needs: network to add the package yaml` (any `STATUS:`).
- **Should feel:** final and quiet: the item leaves the engine at once, with no trip back and no question.
- **Should understand:**
  - `network`, `tool`, `remove`, `rename`, `protected` and `sandbox` give the item back at Build, and so does `github … ; done-when: yes`. `other`, and `github … ; done-when: no`, give nothing back: the item goes on as before.
  - The check runs before the try is judged, so a `STATUS: done` card is not committed, a `gap` card raises no hold, and no second Build try runs.
  - With the line off, a `Needs:` line changes nothing: no `given-back` event, no comment.
  - What happens next is the give-back itself: `read-an-item-the-engine-gave-back-7017.md`.
- **Red flags:**
  - A commit, a Test run or a second Build try after a give-back need.
  - A give-back with the line off, or on `Needs: other`.

## Not in this journey

- Listing a `Needs: github` edit at Accept's edit list and the label `edit-left` (the "Edit left for the maintainer" part).
- The planner writing the same line on a task, and the plan check reading it.

## Origin

Built by record #7016 (factory v7 slice 4, walk 3c's limits table and walk 3b's closed list). Step 5 added by record #7018 (giving back on a Needs line). The score of the small route with the brief in both forms is in `score-the-briefs-on-the-replay-set-6390.md`.
