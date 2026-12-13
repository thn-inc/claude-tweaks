# Giving back on a Needs line Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Where the admitted plan's `wider` is on, a Build card's `Needs:` line of the give-back set gives a small item back at Build through `giveBack`. The report counts given-back items by need and by where.

**Architecture:** The decision "does this Build end give the item back?" is one pure function in `judge-try.js`, so the engine (`run-item.js` `afterWorker`) and the replay harness (`score-item.js` `buildTries`) judge it alike. `afterWorker` asks it before the try is judged: it closes the worker with its `finished` event, then ends the turn with `giveBack`'s result. The report gains a standalone `givenBackCounts(events)` and two lines under the heading `the door · same period`.

**Tech Stack:** Node 20 CommonJS, `node --test`, the engine's in-process test world (`tests/bin-lib/engine/engine-world.js`).

**Spec:** `.claude-tweaks/pipelines/2026-12-13T183436-spec-7018/work/7018-spec.md` (record #7018). Design: `docs/superpowers/specs/2026-12-10-factory-v7-slice-4-the-full-route/storyboard.md`, walks 3b, 3c and 5.

Scope keywords: givenBackCounts, givesBackAtBuild, spentOf

## Global Constraints

- The setting line is the admitted plan's `wider` (`checkpoint.readAdmit(s.itemDir).wider === true`, written by `admit.js`). Where it is not `true`, a `Needs:` line changes nothing: no give-back, no `given-back` event, no comment.
- The needs that give back at Build: `network`, `tool`, `remove`, `rename`, `protected`, `sandbox`, and `github` only with `doneWhen === true`. `other` and `github` with `doneWhen === false` give nothing back. The need passed on is the card's word as written.
- A `Needs:` line is the worker's word and is not checked. Do not add a check of the worker's words.
- The give-back at Build is decided before the try is judged, whatever the card's `STATUS:` (`done`, `partial` or `gap`): no second try, no `gap` hold, no commit, no Test, no Review after it.
- Report columns, in order, every one printed, `0` included: `network`, `tool`, `sandbox`, `large`, `remove or rename` (the two words counted together), `protected`, `github`. The count is read from `given-back` events only, with no GitHub call (`report.js`'s header).
- The report's two lines print under the heading line `the door · same period`. The sibling part "Report by route and for the door" places its own lines around them later.
- Points come only from `baseline.pointsOf`. No file but `report.js`, `baseline.js` and `deputy-day.js` may name `pointsOf`, and no file but `report.js`, `shapes.js` and `deputy-day.js` may name `validateWeights` (`tests/bin-lib/engine/report.test.js`'s AC5.1 and AC14.1 scans). Spend in `give-back.js` goes through `deputy-day.js`'s `readWeights` and `blockPoints`.
- Quoted from `.claude/skills/engine-replay-harness/SKILL.md` (`run-item.js`'s `implementPhase`, `judge-try.js`):
  > - A decision the harness must take as the engine does (what a try's end means, which documents a trip hands over) goes into a shared engine module that both call.
  > - A change to the order (a new trip reason, a new phase between Build and Test, a different round-trip limit) is made in the matching mirror in the same change.
  > - Add a case to `PARITY` in `tests/engine-replay-score/score-item.test.js`. It records every `judge-try.js` call from `runItem` over `tests/bin-lib/engine/engine-world.js` and from the harness for the same worker ends, and asserts that the two lists are equal and that the engine's matches a literal list.
  >
  > A Build the engine would hold (a gap card; on the last try a ceiling, a partial card or no valid card; a trip back past the process's `roundTrips`) is scored on the tree it left, with `held` naming why.

  `score-item.js` is not a scored file (the stamp hashes `process.json`, briefs and `docs/workers/`), so no scoring run is owed.
- Quoted from `.claude/skills/engine-crash-and-signal-tests/SKILL.md` (a new move in the step machine):
  > A new move goes through `mv`, never a checkpoint write followed by its own event append.
  >
  > - no second worker once a pass is on disk; before that, at most one repeat of Build;
  > - each worker's tokens in exactly one event (`eventTokens` equals `tallyTokens` in `tests/bin-lib/engine/run-item.test.js`).
- `.claude/skills/engine-output-path-scrubbing/SKILL.md`: the comment text is `give-back.js`'s and already scrubbed there. This plan adds no new printed worker text, so no rule of it applies beyond what `giveBack` already does.
- Shared files: rebase on main before merge and keep sibling parts' additions. A pinned count or listing (the report fixture) takes main's value plus this part's own.

## Review Focus

1. A `STATUS: done` card with a give-back need must not be staged or committed. `judge` stages a done tree, so the give-back check must come before `judge` is called. Pinned by Task 2's AC4.1 test asserting no commit.
2. A kill between the worker's `finished` move and `giveBack`'s move must cost at most one repeat of Build, with tokens counted once. Pinned by Task 2's crash test.
3. A `Needs:` line on an invalid card (wrong word, or two lines) is no need. `cardResult` already makes such a card `invalid`; `givesBackAtBuild` reads only `done`/`partial`/`gap` cards. Pinned by Task 1's invalid-card case.
4. A worker that died or was interrupted while its card carried a need does not give back (`launchEnd` or the died/silence path decides first). Pinned by Task 1's outcome cases.
5. The report's period window: a `given-back` event outside the period is not counted. Pinned by Task 4's window test.

---

### Task 1: The shared decision `givesBackAtBuild`

**Role:** integration

**Files:**
- Modify: `plugin/bin/lib/engine/judge-try.js` (new export)
- Test: `tests/bin-lib/engine/judge-try.test.js` (create)

**Interfaces:**
- Consumes: a launch result `r` as `build.runBuild` returns it: `r.outcome` (`ended`, `ceiling`, `died`, `interrupted`) and `r.card` (`{ status, text, need }` from `build.cardResult`, `need` being `{ need, words, doneWhen } | null`).
- Produces: `givesBackAtBuild(r, { wider }) -> { need: string, words: string, built: string | null } | null`.

- [ ] **Step 1: Write the failing tests** in `tests/bin-lib/engine/judge-try.test.js`. Build cards with `build.cardResult({ kind: 'text', text }, 4000)` over a card text holding the six labels plus a `Needs:` line between `Open:` and `STATUS:`, so the `need` field comes from the real parser:
  - `AC1.1-wider: a partial card with Needs: network gives back with the word, the words and the built text`: `givesBackAtBuild({ outcome: 'ended', card }, { wider: true })` deep-equals `{ need: 'network', words: 'to add the package yaml', built: <Did and Changed text> }`.
  - Each of `network`, `tool`, `remove`, `rename`, `protected`, `sandbox`, with each of `STATUS: done`, `partial` and `gap` (a gap card with its question in `Open:`), returns `need` equal to that word.
  - `AC5.1: Needs: github ...; done-when: no gives nothing back` → `null`. `Needs: github ...; done-when: yes` → `need: 'github'`, `words` without the done-when tail.
  - `AC3.1: Needs: other gives nothing back` → `null`.
  - `wider` `false`, `undefined`, or the string `'true'` → `null`.
  - `r.outcome` `died` or `interrupted` → `null`. `ceiling` with a valid card → gives back.
  - `card.status` `invalid`, `none` or `too-long` → `null`. A card with no `Needs:` line → `null`.
  - `built`: the card's `Did:` section, then ` Changed: ` and the `Changed:` section, each section being the label line's rest plus continuation lines up to the next card label or `Needs:` line, whitespace collapsed to single spaces. `null` when both are empty. For `engine-world`'s `cardText` that is `'a change. Changed: src/a.js (1 line)'`.

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/bin-lib/engine/judge-try.test.js`
Expected: FAIL, `givesBackAtBuild is not a function`.

- [ ] **Step 3: Implement `givesBackAtBuild(r, { wider } = {})` in `judge-try.js`** and export it. It is pure: it reads `r.card.need` (never re-parses `Needs:`) and `r.card.text` for `built` (labels from `shapes.CARD_LABELS`). Name the give-back needs once as a frozen list in this file, deriving them from `shapes.GIVEN_BACK_NEEDS` minus `large` and `github`, with `github` admitted only when `doneWhen === true`. Extend the header comment to name the new function and its second caller.

- [ ] **Step 4: Run** the same command. Expected: PASS.

- [ ] **Step 5: Commit** `git add plugin/bin/lib/engine/judge-try.js tests/bin-lib/engine/judge-try.test.js && git commit -m "Add givesBackAtBuild to judge-try — the shared Build give-back decision (#7018)"`

### Task 2: The engine gives back at Build

**Role:** judgment
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/run-item.js` (`afterWorker`, around line 480; header comment, lines 2-21)
- Modify: `plugin/bin/lib/engine/give-back.js` (new export `spentOf`)
- Modify: `docs/engine-files.md` (the `Needs:` paragraph, line 354: one sentence saying a give-back need under `wider` gives the item back at Build, `other` and `github` with `done-when: no` do not)
- Test: `tests/bin-lib/engine/run-item-give-back.test.js` (create; a sibling suite of `run-item.test.js` on `run-item-harness.js`, as `run-item-base-compare` is)
- Waived `tests/bin-lib/engine/run-item.test.js`: the new tests go in the sibling suite `run-item-give-back.test.js` on the same `run-item-harness.js`; Step 4 runs `run-item.test.js` to show it stays green.
- Waived `plugin/bin/lib/engine/build.js`: only read; `cardResult` already carries `need` (Task 1 consumes it).

**Interfaces:**
- Consumes: `judgeTry.givesBackAtBuild` (Task 1); `giveBack.giveBack(s, cp, { where, need, words, spent, built }) -> { end: 'given-back', need, text, done? }`.
- Produces: `spentOf(s) -> number` in `give-back.js`: the points of every worker block on events of this item (`repo === s.slug && item === s.number`) after its newest `planned` event (every step's blocks: earlier Build visits, and Test and Review after a trip back, included — plan review's Reading A), from `deputyDay.readEvents(s.dir)`, `deputyDay.readWeights(s.dir)` and `deputyDay.blockPoints`. It is `0` when the weights are missing or invalid. `runItem` returns `{ end: 'given-back', need, text, taken: true }` for the item.

- [ ] **Step 1: Write the failing tests** in `run-item-give-back.test.js`. Turn the setting line on the way `run-item.test.js`'s #7016 test does (`deps.onTaken` rewriting the admit file with `wider: true`). Write each card as `cardText`'s lines with a `Needs:` line inserted before `STATUS:`. The world's repository is `widgets` and the item is `7`.
  - `AC1.1: with the line on, Needs: network ... STATUS: partial ends the item given back at Build`: `r.end === 'given-back'` and `r.need === 'network'`. Exactly one `given-back` event with `where: 'build'`, `need: 'network'` and a numeric `points`. Exactly one comment whose last line is `<!-- engine-given-back widgets#7 network -->`. No `held` event. One `finished` event at `build.implement`, and only one worker launched. The item folder is removed, the claim is released, and the issue keeps `ready`. The branch: assert `cp.branchRemoved` or the remote branch is absent, whichever the world exposes.
  - `AC1.2: the same card with the line absent ends as today`: two Build tries, then `r.end === 'held'`, `r.reason === 'ceiling'`, with no `given-back` event and no given-back comment.
  - `AC2.1/AC2.2/AC2.3: the comment's first three lines and marker`: line 1 is `The engine gives this item back at Build: the work needs something no engine worker may do.`. Line 2 starts `  Needs, in the builder's words and not checked: `. Line 3 contains `Built, in the builder's words: a change. Changed: src/a.js (1 line).` and not `Nothing was built.`. The last line is the marker.
  - `AC3.1: Needs: other jq is not on this machine goes on to Test`: `STATUS: done`, Test passes, the run reaches Review (end at `afterTest` via `goTest`), with no `given-back` event.
  - `AC4.1: STATUS: done with Needs: tool jq is given back and not committed`: `r.end === 'given-back'`. No commit beyond the base on the item's branch, and no `build.commit` step in the events.
  - `AC4.2: STATUS: gap with Needs: network to add yaml is given back, no gap hold`: no `held` event, one `given-back` event.
  - `AC5.1: Needs: github mark the digest entry #1426 as done; done-when: no gives nothing back`: the run reaches Test, with no `given-back` event.
  - `AC8.1: with the line absent, Needs: network writes no given-back event and posts no comment`: `STATUS: done`, so the item goes on to Test. Zero `given-back` events, and no comment containing `engine-given-back`.
  - `spentOf`: with the example `weights.json` written into `w.dir`, the `given-back` event's `points` equals the sum of `deputyDay.blockPoints` over the item's worker blocks after its `planned` event (> 0). With no `weights.json` it is `0`.
  - Crash window (Review Focus 2): wrap the world so the engine stops right after the `finished` event at `build.implement` is appended and before the `given-back` move. Use the kill seam the world's existing kill tests use (`tests/bin-lib/engine/give-back.test.js` lines 238-260 show one). A second engine over the same folder, its worker queue holding the same Needs card, ends `given-back`. Assert: one `given-back` event, one comment, at most two Build launches, and `eventTokens` equal to `tallyTokens` (copy the two helpers' rule from `run-item.test.js` line 40).

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/bin-lib/engine/run-item-give-back.test.js`
Expected: FAIL. The line-on cases end `held` or reach Test, and `spentOf` is not a function.

- [ ] **Step 3: Implement.**
  - `give-back.js`: `spentOf(s)` as in Interfaces. Add it to the header's list and to `module.exports`. It must not name `pointsOf` or `validateWeights`.
  - `run-item.js` `afterWorker`: for Build only (`!review`), when `ended && block`, and inside the existing `try` (a throw stays a fault), compute `judgeTry.givesBackAtBuild(r, { wider: (checkpoint.readAdmit(s.itemDir) || {}).wider === true })` before `judge`. On a non-null result:
    1. close the worker with `mv(s, over, closer)`, the same `finished` closer as today, with `last`, `ends` and `restarts` unchanged;
    2. say one line through `stepColumn(where)`;
    3. return `giveBack.giveBack(s, checkpoint.readCheckpoint(s.itemDir), { where: 'build', need, words, built, spent: giveBack.spentOf(s) })`.

    `drive` returns any non-null phase result as the item's end, so no change is needed there. Confirm `engine.js`'s `settles` list (line 394) does not exclude `given-back`. Extend the header comment's step table with `last build·implement, a card whose Needs line gives back (wider) -> the give-back act (give-back.js), before the try is judged`.
  - `docs/engine-files.md` line 354: add the sentence from the Files block.

- [ ] **Step 4: Run** `node --test tests/bin-lib/engine/run-item-give-back.test.js tests/bin-lib/engine/run-item.test.js tests/bin-lib/engine/give-back.test.js tests/bin-lib/engine/report.test.js`. Expected: PASS (`report.test.js` for the pointsOf/validateWeights scans).

- [ ] **Step 5: Commit** the four files with `Give an item back at Build on a Needs line — afterWorker asks givesBackAtBuild before the try is judged (#7018)`.

### Task 3: The replay harness mirrors the give-back

**Role:** integration

**Files:**
- Modify: `tools/engine-replay-score/score-item.js` (`buildTries`, around lines 116-210)
- Modify: `tests/engine-replay-score/score-item.test.js` (`recordJudging`, line 991; a new parity test after the auth parity test, line 1059)
- Modify: `.claude/skills/engine-replay-harness/SKILL.md` (the "A Build the engine would hold (...)" list)
- Modify: `docs/journeys/score-the-briefs-on-the-replay-set-6390.md` (line 48's list)

**Interfaces:**
- Consumes: `judgeTry.givesBackAtBuild` (Task 1). The harness's `ctx.wider` (`score-item.js` line 343).
- Produces: a scoring line whose `held` is `given back at Build: needs {need}` (or `... (no change)` when the tree is unchanged, through `heldOr`).

- [ ] **Step 1: Write the failing tests.** In `recordJudging`, record `givesBackAtBuild` as `gives-back {need|null}`. That changes the literal `want` lists of the existing `PARITY` cases (each Build try now records `gives-back null` after `launch null`). Update them to the new order, which the engine and the harness must share. Add `test('parity: a Needs card under wider is a give-back to the engine and a held Build to the harness alike', ...)`:
  - engine: the world with `wider: true` admitted and one Build end whose card is `partial` with `Needs: network to add yaml` gives `r.end === 'given-back'`;
  - harness: `score({ launcher: endsLauncher({ card: () => <same card>, build: () => ({}), review: () => ({}) }), wider: true })` gives `r.held === 'given back at Build: needs network'` and `r.notRun === undefined`;
  - `engine.seen` deep-equals `['launch null', 'gives-back network']`, and `harness.seen` deep-equals `engine.seen`;
  - the same card without `wider` records `gives-back null` in both.

  `endsLauncher`'s `card(n)` takes a status word today. Pass a whole card text if `fakeLauncher` accepts one, or extend `fakeLauncher` minimally to accept it.

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/engine-replay-score/score-item.test.js`
Expected: FAIL after Step 1 on the new parity test and the updated `want` lists.

- [ ] **Step 3: Implement** in `buildTries`, in the order `afterWorker` now uses: after `launchEnd` finds neither a fault nor a stop, and before `judgeTry.buildEnd`, call `judgeTry.givesBackAtBuild(built, { wider: ctx.wider === true })`. A non-null result returns `heldOr` with `held` `given back at Build: needs {need}`, `empty` the same text plus ` (no change)`, and `notRun`, with `notRun` shaped like the gap card's. The mirror's comment names `afterWorker`. Update the skill's and the journey's held lists with "a card whose `Needs:` line gives the item back (under `--wider`)".

- [ ] **Step 4: Run** `node --test tests/engine-replay-score/score-item.test.js tests/bin-lib/engine/scored-stamp.test.js`. Expected: PASS. The stamp test stays green because no scored file changed.

- [ ] **Step 5: Commit** the four files with `Mirror the Build give-back in the replay harness — buildTries asks givesBackAtBuild as afterWorker does (#7018)`.

### Task 4: The report counts given-back items

**Role:** integration

**Files:**
- Modify: `plugin/bin/lib/engine/report.js` (new standalone `givenBackCounts`; `figures`, line 564; `render`, line 638)
- Modify: `tests/bin-lib/engine/fixtures/report-expected.txt`
- Modify: `docs/journeys/read-whether-the-engine-is-worth-it-6394.md` (the report's sections: add the door block's two lines)
- Test: `tests/bin-lib/engine/report.test.js`

**Interfaces:**
- Produces: `givenBackCounts(events) -> { byNeed: { network, tool, sandbox, large, 'remove or rename', protected, github }, plan: number, build: number, points: number }`, exported. `byNeed`'s keys are the printed columns in order, every one present (0 included). `points` is the sum of the events' `points`. Only `kind === 'given-back'` events count. `figures` gains `door: givenBackCounts(<the period's events>)`, using the same window the other period figures use (`input.inWindow`), with none when there is no period.

- [ ] **Step 1: Write the failing tests** in `report.test.js`:
  - `AC6.1: the door block prints the given-back counts by need and by where`: events with two `given-back` at `plan` (`network`, `network`, points 0.10 each) and three at `build` (`tool`, `sandbox`, `large`, points 0.08 each), inside a period, rendered through `runOnce` on an engine folder. The output contains the lines:
    ```
    the door · same period
      given back, by need                   network 2 · tool 1 · sandbox 1 · large 1 · remove or rename 0 · protected 0 · github 0
        at Plan 2 · at Build 3              spent 0.44 on them
    ```
    The label column is 40 characters, the storyboard's. Points print with two decimals.
  - `AC6.2: remove and rename are counted together`: one `remove` and one `rename` give `'remove or rename': 2`.
  - `AC7.1: plan + build equals the number of given-back events, and so does the sum of byNeed`, over the AC6.1 events, over the example `events.jsonl`, and over `[]`.
  - Window (Review Focus 5): a `given-back` event dated after the period's end is not counted.
  - `AC9.1`: `AC1.1`'s checked-in output is regenerated (Step 3) and passes.

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/bin-lib/engine/report.test.js`
Expected: FAIL after Step 1. `givenBackCounts` is missing and the lines are absent.

- [ ] **Step 3: Implement.**
  - `givenBackCounts` near `draftTally`.
  - `figures` adds `door`.
  - `render` pushes the heading and the two lines, then a blank line, right after `deputyLines(...)` and before the `small items merged in the period, by lane` row. Use a local 40-column pad: the block takes the storyboard's column, not `LABEL`.
  - Regenerate `report-expected.txt` by running the AC1.1 path once and writing its text. The diff must be exactly these lines, whose counts come from the example `events.jsonl`'s one `given-back` event (plan, network, 0.08):
    ```
    the door · same period
      given back, by need                   network 1 · tool 0 · sandbox 0 · large 0 · remove or rename 0 · protected 0 · github 0
        at Plan 1 · at Build 0              spent 0.08 on them

    ```
    Verify with `git diff tests/bin-lib/engine/fixtures/report-expected.txt` that nothing else changed.
  - Add the door block to the journey's description of the report.

- [ ] **Step 4: Run** `node --test tests/bin-lib/engine/report.test.js`. Expected: PASS.

- [ ] **Step 5: Commit** the four files with `Count given-back items in the report — givenBackCounts and the door block's two lines (#7018)`.

## Spec coverage

| Spec item | Task |
|---|---|
| Deliverable 1, AC1, AC2, AC4 | Tasks 1, 2 |
| Deliverable 2 (github done-when), AC5 | Tasks 1, 2 |
| Deliverable 3 (other), AC3 | Tasks 1, 2 |
| Deliverable 4 (line absent), AC8 | Tasks 1, 2 |
| Deliverable 5 (givenBackCounts and its lines), AC6, AC7, AC9 | Task 4 |
| Harness mirror (engine-replay-harness skill) | Task 3 |

Settled gaps, recorded for the pull request body:
- How `spent` is computed was not stated in the record. Plan review asked it (hub item 1497); the order's orchestrator answered, final: Reading A. `spent` is every worker block of the item since its newest `planned` event (earlier Build visits, and Test and Review after a trip back, included), weighed with `weights.json`: the engine's whole spend on an item it then gave back, which is what the report's guard counts. 0 without valid weights (`spentOf`). The record's Technical Approach was corrected to say so.
- The record's second line ends after `spent {points} on them` with two decimals, as the storyboard and the comment print.
- The tests go in a sibling suite, `run-item-give-back.test.js`, instead of the 2,492-line `run-item.test.js`.
