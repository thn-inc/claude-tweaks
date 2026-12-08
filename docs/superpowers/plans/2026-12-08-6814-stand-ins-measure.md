# The Stand-ins Measure in the Engine Report Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `engine report` prints one stand-ins measure block per repository (questions reaching the maintainer by kind, answers by who, overrules, spend by cause with the bound, readings at 10, 20 and 30 merged items, finality), and the engine loop publishes each reading as a new `measured` event.

**Architecture:** A new pure module `plugin/bin/lib/engine/measure.js` works over `report.itemFacts` and `report.weigh` results. `report.js` stays the only module that reads weights and names `pointsOf`; it hands `measure.js` its own `isLand` and `timeSplit`, renders the block, and exports `measuredEventsOf`. `loop.js` calls `report.measuredEventsOf` at most every 10 minutes and appends changed readings through `events.appendEvent`. `measure.js` never requires `report.js`, so there is no cycle.

**Tech Stack:** Node 18+ CommonJS, `node --test`.

**Spec:** record #6814, "The measure in the engine report" (the run's composed spec). Sections are cited below as Deliverables, ACs, Technical Approach, Gotchas and Planning Decisions.

**Execution:** per-task (the four tasks touch shared files in sequence; do not batch).

## Global Constraints

- The plugin payload is `plugin/`; `docs/` and `tests/` are maintainer-side. Every path below is relative to the repository root.
- Planning Decisions (binding, not reopened):
  1. The report fixture's `events read` count goes up by exactly one (20 to 21, for the one `measured` example line); every other line above the new block stays as on main.
  2. Finality is judged by the real clock, through an injectable `deps.now` that `runOnce` in `tests/bin-lib/engine/report.test.js` pins for the golden test; never the newest event's time.
  3. `timeSplit` gets all of the machine's events (as the existing period figure passes them), and the block says the waiting share is machine-wide.
- A shape only gains fields; every validator accepts unknown extra fields; a known field keeps its type (`docs/engine-files.md` "Versions and change"). `FIELD_TYPES.event` is one frozen map shared by every kind: `waiting` is already `['array']` (the `line` event), `count`, `rule` and `comment` are integers. The `measured` fields below are all new names; none reuses an existing one.
- A new event kind is a contract change that needs a release note naming `measured` (Gotchas). The spec's `## Release Note` does not name it yet: see the last line of Task 1 Step 3.
- Points come only from `baseline.pointsOf` through `report.js`'s `weigh`. `measure.js` and `loop.js` name neither `pointsOf` nor `validateWeights`, and `WEIGHTS_READERS` and `POINTS_USERS` (`tests/bin-lib/engine/report.test.js:326-327`) stay as on main (AC18).
- Text read from events (a repository name, a `by` value) is printed through `files.collapse`, as `render`'s `safe` does (`plugin/bin/lib/engine/report.js:543`).
- `engine report` is read-only: it writes nothing to GitHub or the engine folder. `lock.machineId(dir)` (`plugin/bin/lib/engine/lock.js:91`) creates `machine-id` when it is absent, so the report reads `lock.readMachineId(dir)` (`lock.js:101`, never creates, `null` when absent); the existing test "AC6.2: the report writes nothing to the events file" (`report.test.js:807`) compares the folder listing before and after and would go red on `machineId`.
- Source-scan lint: new code under `plugin/bin/` uses no bare `fs.existsSync` or `fs.realpathSync`; `measure.js` does no I/O; `loop.js` appends only through `events.appendEvent`; `report.measuredEventsOf` reads through `readInputs` (which uses `files.readText`).
- Consumer portability: no repository slug, branch or remote literal in shipped code. The setting name `clean-accepts` and the value prefix `on rule ` are engine vocabulary fixed by #6811 (`plugin/bin/lib/engine/settings.js:46`, `:53`), not repository configuration.
- In `report.js` the local name `measure` is already taken (`measureFigures` returns `{ measure, verdictOf }` at `:286-311`, and `render` destructures `measure` at `:532`): require the new module as `const measureLib = require('./measure');`.
- Tests follow their neighbours: `report.test.js` helpers `ev`, `planned` (`:30-36`), `work`, `land`, `mergedItems` (`:393-403`), `fig` (`:418`), `engineFolder` (`:706`), `writtenFolder` (`:747`), `reportDeps` and `runOnce` (`:719-736`); `loop.test.js` helpers `loopWorld` (`:663`) and `loopCli` (`:693`). A new test file copies the few helper lines it needs; it never requires another test file.
- Governing project skills for the files this plan modifies, quoted verbatim:
  - `.claude/skills/versioned-contract-release-fixture/SKILL.md` (`shapes.js`, `plugin/engine/examples/events.jsonl`, `docs/engine-files.md`, `release-compat.test.js`, `engine-files-doc.test.js`):
    - "These pins check one direction: today's validators accept every frozen release's files. A validator copied into another repository from an earlier release reading today's files is a different direction. The release-note rule in `docs/engine-files.md` covers it (a new kind is rejected by an older copy until it re-copies), not this test. A dropped required field, a new value or a new event kind passes the pins but can still break such a copy (#6807's `word` kind), so a change like that needs a release note. A new kind is also a contract change: it updates `docs/engine-files.md`'s kind count in both places it is stated, which `engine-files-doc.test.js` pins."
    - "The snapshots (`REQUIRED_1`, `EVENT_KIND_REQUIRED_1`, `PROJECT_CARD_SECTIONS_1`, `EVENT_KINDS_1`, `VALUE_SETS_1`, `FIELD_TYPES_1`) are typed out in the test. Importing them from `shapes.js` would compare the code with itself."
    - "| `a release-1 event kind was removed: {kind}` | Keep the kind in `EVENT_KINDS`; a new kind goes beside it, never in its place |"
    - "| Editing `release-1/` or widening `REQUIRED_1`, `FIELD_TYPES_1` or `VALUE_SETS_1` to make the test pass | It erases the record of what other repositories already copied (`docs/journeys/change-an-engine-file-shape-6382.md`) |"
    - "`tests/bin-lib/engine/engine-files-doc.test.js` pins `docs/engine-files.md`'s tables and lines to the same exports, so a shape change updates the doc in the same commit."
  - `.claude/skills/engine-output-path-scrubbing/SKILL.md` (`loop.js`):
    - "A loop-level gate in `plugin/bin/lib/engine/loop.js` writes `waiting` events with no item state, so it has no `s.scrub` or `s.sayScrub`. #6457's token gate first wrote an unreadable identity file's absolute path into the event and `waiting.json` (review, `ff97864362`). `makeTokenGate` now builds the pair itself: `pathScrubber(dir)` for the event text and `pathScrubber(dir, { engineFolder: false })` for the printed line, each from the unscrubbed text, each cut to 300. A new gate whose text can hold a path does the same."
    - > "The terminal line keeps the path" means the engine folder stays readable, not that the text is printed raw. A line that has no event beside it, such as a failure the engine reports and carries on past, still passes its path text through `s.sayScrub`, so the home reads `~`.
    - "| Printing an error message raw in a terminal-only line, because no event carries it | The home directory reaches the terminal unshortened; every printed path goes through `sayScrub` (#6544 review) |"
    - The `measured` event carries counts, ratios, dates and a repository name, never a path of this machine, so no event scrubber applies. Task 4's two printed failure lines carry an error message that can hold a path: they go through `runLoop`'s existing `sayScrub` (`loop.js:566`) and `collapse`.
  - `.claude/skills/bin-source-scan-conformance/SKILL.md` (the AC5.1 points scan in `report.test.js` reads `plugin/bin` source as text and now also walks `measure.js`): "Covers importing the shared comment stripper, the stripper-verdict check that turns a mis-parse into an offender, matching every call shape, the floor on matched sites, and go-red self-tests for the matcher." This plan adds no scan of its own: AC18 rides the existing scan (`report.test.js:341-386`), which already strips comments, reports a `stripperVerdict` mis-parse and keeps its go-red controls; its file floor (`binFiles.length >= 740`) only rises.
  - `.claude/skills/engine-crash-and-signal-tests/SKILL.md` names `loop.js` for the step machine's moves, gates and waits; the publisher writes no checkpoint, no wait and no item move, keeps its state only in memory, and a kill between two appends is covered by AC17.4 (a new start writes every reading once again). Its gate rules ("A wait tried once at the loop's start...", "A gate that reads a wait another module writes...") do not apply: the publisher is not a gate and writes no wait.
  - `.claude/skills/engine-label-reads/SKILL.md` lists `loop.js` for label reads; this plan reads no label.

## Premise probes (the Gotchas' "Check at build", re-run at planning on the tree brought up to date with main)

Command: `git grep -n -e pickupOf -e answeredAt -e STAND_IN_REASONS -e needsReading -e "clean-accepts" -e DECIDED_BY -e "'set'" -- plugin/bin/lib/engine docs/engine-files.md`. The merged code wins over the spec's names wherever they differ:

| Name the spec takes | On main |
|---|---|
| `pickupOf` (#6806) | present, `plugin/bin/lib/engine/answers.js:210`, as `pickupOf(c)` (one argument, not the spec's `(s, c)`), exported at `:531`; used at `answers.js:497`, `accept.js:611`, `:626`, `:628` |
| `answer` / `answeredAt` on `decided` (#6806) | present: `FIELD_TYPES.event` at `shapes.js:314`, the time check at `shapes.js:546`, documented at `docs/engine-files.md:104`; checkpoint `pickup` at `checkpoint.js:88`, `takeOut.answeredAt` at `checkpoint.js:86` and `take-out.js:187`, `:215` |
| `finishDecided` writes no `answeredAt` (spec Gotcha) | differs: since #6806, `finishDecided` (`answers.js:447`) writes `answer` and `answeredAt` from the checkpoint's `pickup` (test "AC9.1 (after a kill)", `tests/bin-lib/engine/decided-pickup.test.js:183`). The measure needs no change for this: it reads `answeredAt` wherever present |
| `question.needsReading` (#6808) | present: `QUESTION_REQUIRED` at `shapes.js:276-278`, checked at `:456`; written at `question.js:128` |
| `question.standIn` (#6808) | present: `QUESTION_REQUIRED` (every question block carries it), checked against `STAND_IN_REASONS` at `shapes.js:480-481` |
| `STAND_IN_REASONS` | present, `shapes.js:273`: `needs-reading`, `off`, `not-handed-over`, `error`, `older-rule`, `over-limit` (exported `:1068`). The measure keeps no copy |
| `by: 'clean-accepts'` (#6813) | present: `DECIDED_BY` at `shapes.js:275` (closed through `EVENT_VOCABULARY.decided` at `:292`); the stand-in's event at `stand-in.js:87`: `{ kind: 'decided', ...where, decision: 'accept', by: 'clean-accepts', rule, count, comment, text }`, and no `held` event (`accept.js:374` answers before the question is asked) |
| the `decided` set event (#6811) | present, `settings.js:335`: `{ kind: 'decided', repo: slug, item: null, decision: 'set', by: 'maintainer', setting, value, settingsIssue, settingsComment }`; `value` is `on rule {n}` with `n` the comment's own word (`settings.js:53`; `ruleOf` at `:43` accepts `01`) or `off` (`:46`); `SETTING_NAMES` at `shapes.js:282` |
| `machineId` | `lock.machineId` (`lock.js:91`) creates the file; the read-only `lock.readMachineId` (`lock.js:101`) is used (Global Constraints) |
| #6813's "answered for you" block | `report.js:624-637` (heading, rows, blank line at `:637`); the lane line follows at `:639`. The measure block goes between them |
| `timeSplit`'s tokens-wait end test | `report.js:213` already skips `line` (#6816) and `decided` `set` (#6811) events; `measured` is added beside them |
| `EVENT_KINDS` | `shapes.js:230-233`, 14 kinds on main (#6807 added `word`, #6816 added `line`); this part makes it 15 |
| release-compat kinds pin | already "only grows" since #6807: `assertKindsKept` (`tests/bin-lib/engine/release-compat.test.js:127-128`), "AC4.1: every release-1 kind is still in EVENT_KINDS" (`:172-173`) and its go-red control (`:194`). No change |
| `engine-files-doc.test.js` count words | `COUNT_WORDS` (`:71-74`) already holds 15 `fifteen`. No change |

Every place main's kind count of 14 is pinned or stated: `docs/engine-files.md:59` ("The closed set of fourteen kinds."), `docs/engine-files.md:309` ("a closed set of fourteen kinds", pinned by `engine-files-doc.test.js:166-169` through `COUNT_WORDS`), `tests/bin-lib/engine/shapes.test.js:161` (`EVENT_KINDS.length, 14`), the literal lists at `shapes.test.js:1037-1042` ("AC14.1") and `:1085-1090` ("AC3.1"), and `docs/journeys/change-an-engine-file-shape-6382.md:48` ("a closed set of fourteen"). The example's line count is pinned at `shapes.test.js:47` (20), and the golden's last count line is `events read 20 · malformed 0 · of an unknown kind 0` (`tests/bin-lib/engine/fixtures/report-expected.txt`).

## Review Focus

- A repository never switched on, one switched on with fewer than 10 merged items after it, and one with fewer than 30 before it: the block prints its one line or the partial figures, never `NaN`, never a throw (Task 2 boundaries, Task 3 render tests).
- A repository slug or `by` value with control characters or very long text: printed collapsed, never raw (Task 3 test).
- Zero merged items in the "before" span, or zero "before" spend: ratios print the dash, no division by zero, and no bound (Task 2 boundary test).
- An engine restart over an `events.jsonl` that already holds an identical `measured` line: exactly one new line, not zero and not one per pass (Task 4, AC17.1 and AC17.4).
- A `measured` event written while a repository's tokens wait is open must not end that wait (Task 3, AC19).

---

### Task 1: The `measured` event kind

**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/shapes.js` (`EVENT_KINDS` `:230-233`, `EVENT_KIND_REQUIRED` `:235-250`, a new `MEASURE_UNITS` beside `LINE_ORDER_BY` `:284`, `EVENT_VOCABULARY` `:285-294`, `FIELD_TYPES.event` `:307-322`, `validateEvent` `:531-600` beside the `line` block `:571-587`, the export list `:1066-1070`)
- Modify: `plugin/engine/examples/events.jsonl` (one `measured` line; line 9's `decided` `accept` gains `answer` and `answeredAt`, so the example carries a `decided` line with `answeredAt`, which none does on main)
- Modify: `docs/engine-files.md` (`:59` and `:309` count sentences, the kinds table `:61-76`, a `## The measured event` section after `## The line event` `:148-177`, and `:309`'s list of kinds an older copy rejects)
- Modify: `docs/journeys/change-an-engine-file-shape-6382.md` (`:48` count; one Origin line after `:66`)
- Modify: `tests/bin-lib/engine/shapes.test.js` (`:47` 20 to 21; `:161` 14 to 15; the literal lists at `:1037-1042` and `:1085-1090` gain `measured`)
- Modify: `tests/bin-lib/engine/fixtures/report-expected.txt` (only `events read 20` becomes `events read 21`; Planning Decision 1)
- Create: `tests/bin-lib/engine/measured-kind.test.js`
- Test: `tests/bin-lib/engine/engine-files-doc.test.js` (run only: `COUNT_WORDS` already has 15)
- Test: `tests/bin-lib/engine/release-compat.test.js` (run only: already only-grow)
- Test: `tests/bin-lib/engine/report.test.js` (the golden test "AC1.1: the report computed from the example events matches the checked-in output", `:738`)
- Waived `plugin/bin/lib/engine/answers.js`: #6806 merged first; `pickupOf(c)` (`:210`) and `decidedEvent(where, decision, extra)` (`:208`) are on main, so this part adds no second path (Key Files: "modify, only when #6806 has not merged"). Step 1 re-reads it.
- Waived `plugin/bin/lib/engine/accept.js`: as above; its carriers spread `pickupOf(c)` on main (`:611`, `:626`, `:628`). Step 1 re-reads it.
- Waived `plugin/bin/lib/engine/take-out.js`: as above; `takeOut.answeredAt` and Take out's `answer`/`answeredAt` are on main (`:187`, `:215`). Step 1 re-reads it.
- Waived `tests/bin-lib/engine/answers.test.js`: AC12's carrier tests are #6806's own (`tests/bin-lib/engine/decided-pickup.test.js`, `:22-239`); AC12 says this part adds no second copy.
- Waived `tests/bin-lib/engine/accept.test.js`: as above (#6806's "AC9.1 (accept side)", `decided-pickup.test.js:205`).
- Waived `tests/bin-lib/engine/accept-take-out.test.js`: as above (the take-out half of `decided-pickup.test.js:205`).
- Waived `plugin/bin/lib/engine/events.js`: read in Step 4 (`completeEvent` `:28-36` gives `key` and `at`; `appendEvent` `:105-117` validates first); unchanged.
- Waived `plugin/bin/lib/engine/facts.js`: read in Step 4 (the `no-merge-grant` hold the Gotchas cite); Task 2's `KIND_OF` maps its reason; unchanged.
- Waived `hub/packages/core/src/engineEvents.ts`: in another repository; this plan writes no hub code, and the Gotcha's claim about the hub's intake is the spec's, not asserted here.

**Interfaces:**
- Produces: kind `'measured'` (15th entry of `EVENT_KINDS`, appended after `'line'`); `EVENT_KIND_REQUIRED.measured = ['reading', 'final', 'merged']`; `MEASURE_UNITS = Object.freeze(['points', 'tokens'])`, exported, with `EVENT_VOCABULARY.measured = { unit: MEASURE_UNITS }`; `FIELD_TYPES.event` gains `reading: ['integer']`, `final: ['boolean']`, `merged: ['integer']`, `switchedOn: ['string']`, `unit: ['string']`, `questions: ['object']`, `answers: ['object']`, `overruled: ['integer']`, `spend: ['object']`, `before: ['object']`, `marked: ['object']`, `answerToEffect: ['object']`, `waitingForYou: ['integer']`, `perDay: ['array']`, `leftOut: ['integer']`, `finalOn: ['string']`. `validateEvent` rejects, for a `measured` event: a null `repo` or a non-null `item` (message `measured event requires a non-null repo and a null item`), a `reading` other than 10, 20 or 30 (`reading must be 10, 20 or 30`), a negative `merged`, `overruled` or `leftOut` (`{field} must not be negative`), and a `unit` outside `MEASURE_UNITS` (the vocabulary loop's message).
- Consumed by: Tasks 2-4.

- [ ] **Step 1: Re-check the sibling names, then write the failing tests**

First re-run the Premise probes command on the branch as it is now; if any row differs from the table above, the merged code wins and the later tasks use its names (record the output, Step 5). Then write `tests/bin-lib/engine/measured-kind.test.js` (requires `shapes` and `tests/helpers/read-skill`'s `readText`; `BASE_KINDS = 14` typed as a literal, main's count when this branch was last brought up to date):

- `AC16.1: EVENT_KINDS holds exactly one kind more than main, and it is measured`: `EVENT_KINDS.length === BASE_KINDS + 1`, `EVENT_KINDS.includes('measured')`, and the list minus `measured` deep-equals main's 14 in order.
- `AC16.2: the example file gains exactly one measured line, which validates`: parse `plugin/engine/examples/events.jsonl`; exactly one `kind === 'measured'`; `validateEvent(it)` deep-equals `{ ok: true, errors: [] }`; its `item` is `null` and its `repo` a string.
- `AC16.3: docs/engine-files.md names measured with its required fields and both count sentences say fifteen`: the kinds table has a row whose first cell is `measured` and whose second cell names `reading`, `final` and `merged` (backticked, as every other row), the text contains `The closed set of fifteen kinds.` and `a closed set of fifteen kinds`, and contains neither `fourteen kinds` nor `closed set of fourteen`.
- `AC16.4: the count pins pass with the new count`: names the two pins it relies on; the assertion is the Step 4 run of `shapes.test.js` and `engine-files-doc.test.js`, and this test asserts `EVENT_KINDS.length === 15` as the same number.
- `AC20.1: release-compat passes with measured in EVENT_KINDS`: covered by running `release-compat.test.js` in Step 4 (its "AC4.1: every release-1 kind is still in EVENT_KINDS", `:172`); this file asserts the precondition `EVENT_KINDS.includes('measured')` so a red here names the cause. The "still fails when a release-1 kind is removed" half is main's go-red control at `release-compat.test.js:194`, unchanged.
- `a measured event validates and its rules are enforced`: a valid body (the example line) passes; each of these fails with the named message: `reading` absent (`measured event requires reading`), `reading: 15`, `reading: '10'`, `final: 'no'`, `merged: -1`, `unit: 'euros'`, `repo: null`, `item: 7`. A body with an unknown extra field still passes.
- `the example decided line carries answer and answeredAt`: line 9's `decided` `accept` has an integer `answer` and an `answeredAt` that `isIsoTime` accepts.

- [ ] **Step 2: Run to verify red**

Run: `node --test tests/bin-lib/engine/measured-kind.test.js`
Expected: FAIL (`measured` is not in `EVENT_KINDS`; the example has no `measured` line)

- [ ] **Step 3: Implement**

- `shapes.js`: the Interfaces' additions. The `measured` checks go in one `if (event.kind === 'measured')` block after the `line` block; `unit` is closed through `EVENT_VOCABULARY` so the existing loop at `:588-592` reports it.
- `events.jsonl`: insert, after line 18 (the `word` line) and before the `line` line, one line `{"v":2,"key":"6e0d…","at":"2026-12-09T14:06:00.000Z","repo":"thn-inc/claude-tweaks","item":null,"order":null,"account":"a1","kind":"measured","reading":10,"final":false,"merged":10,"switchedOn":"2026-12-09T08:30:00.000Z","unit":"points","questions":{"merge-guarded":5,"hold":2,"accept-unmarked":2},"answers":{"maintainer":9,"clean-accepts":10},"overruled":0,"spend":{"change-at-hold":0.04,"after-acceptance":0.02,"rest":0.44},"before":{"merged":30,"questions":{"accept-no-mark":24,"merge-no-grant":21,"merge-guarded":6,"hold":21},"spend":{"change-at-hold":0.3,"after-acceptance":0,"rest":1.11}},"marked":{"asked":10,"marked":8,"acceptedClean":8,"notMarked":2},"answerToEffect":{"count":14,"medianMs":35000,"mostMs":110000},"waitingForYou":21,"perDay":[{"date":"2026-12-03","spend":0.5,"merged":11},{"date":"2026-12-04","spend":0.6,"merged":12},{"date":"2026-12-05","spend":0.7,"merged":13},{"date":"2026-12-06","spend":0.6,"merged":12},{"date":"2026-12-07","spend":0.6,"merged":12},{"date":"2026-12-08","spend":0.6,"merged":12},{"date":"2026-12-09","spend":0.7,"merged":12}],"leftOut":3}`. Its `at` (14:06) is inside the example's span and earlier than its newest event (14:10, the `refused` of #7003), so `facts.now`, the period day and the time split above the block do not move: the `no-allowance` machine wait at 11:43 ends at the 13:20 `decided`, and the 11:40 tokens wait is item #7005's, which an `item: null` event never ends. Line 9 gains `"answer":4242001,"answeredAt":"2026-12-09T13:19:58.000Z"` after `"by":"maintainer"` (the file keeps its line count apart from the new line).
- `docs/engine-files.md`: `:59` "The closed set of fifteen kinds."; a kinds-table row for `measured` after the `line` row, its required-fields cell `reading`, `final`, `merged` backticked as the other rows; `:309` "a closed set of fifteen kinds" and "a validator copy made before `word`, `line` or `measured` that checks `kind` rejects such an event until it re-copies"; a section `## The measured event` after `## The line event`, holding: that it is about a repository (`repo` set, `item` null); the spec's Data / API Surface field table with its four columns (Field, Required, Type, Meaning) plus "Across machines" (identity, summed, summed per key, per machine), copied verbatim from the spec; the line "Measure units: `points`, `tokens`"; the identity rule "A reading is identified by the machine whose events file carried the event, together with `repo` and `reading`; for each such reading the newest `measured` event by `at` replaces every earlier one. Its `key` is a random event key and never identifies a reading."; and "Summed fields are counts and spend, which a reader may add across machines; per-machine fields are a ratio, a median, a time or a state, shown beside the machine and never added up."
- Journey doc: `:48` "a closed set of fifteen"; after `:66` add "- Updated during the build of #6814, which added the `measured` kind: the closed set now holds fifteen kinds."
- `shapes.test.js`: `:47` `21`; `:161` `15`; append `'measured'` to both literal lists (`:1040` after `'line'`, `:1088` after `'line'`) and add `, measured from #6814` to both test names.
- `report-expected.txt`: only the line `events read 20 · malformed 0 · of an unknown kind 0` becomes `events read 21 · malformed 0 · of an unknown kind 0`.
- Do not touch `tests/fixtures/engine/release-1/` or any `*_1` literal in `release-compat.test.js`.
- Release note: the spec's `## Release Note` names no event kind. Add to the PR body's release note, beside the spec's sentence: "A new event kind, `measured`, publishes each reading; a validator copied from an earlier release rejects it until it re-copies." (record the gap for wrap-up; the record body is not edited by this task).

- [ ] **Step 4: Run to verify green, then sweep the count and the readers**

Run: `node --test tests/bin-lib/engine/measured-kind.test.js tests/bin-lib/engine/shapes.test.js tests/bin-lib/engine/engine-files-doc.test.js tests/bin-lib/engine/release-compat.test.js tests/bin-lib/engine/report.test.js tests/bin-lib/engine/report-stand-in.test.js tests/bin-lib/engine/accept.test.js tests/bin-lib/engine/engine-cli.test.js`
Expected: PASS (AC16.4, AC20.1; `accept.test.js:153` and `engine-cli.test.js:709` read the example file and must still pass with the new line).

Proof(public-contract): release-compat.test.js stays green with measured added to EVENT_KINDS and its unchanged go-red control at :194 still throws when a release-1 kind is removed; the new example line validates; engine-files-doc.test.js is green with both count sentences at fifteen; and git diff --stat -- tests/fixtures/engine/release-1 tests/bin-lib/engine/release-compat.test.js prints nothing.

Count sweep in three forms (record each output, Step 5; run the absence control on the branch before Step 3), and fix every hit that states main's count outside history (`docs/superpowers/plans/`, `docs/superpowers/specs/`, `docs/incident-log.md`):
- the number: `git grep -n -e "EVENT_KINDS.length, 14" -e "14 kinds" -e "parsed.length, 20" -- tests plugin docs` (expect no hit);
- the word: `git grep -n -i -e "set of fourteen" -e "fourteen kinds" -- docs plugin tests ':!docs/superpowers' ':!docs/incident-log.md'` (expect no hit); absence control: `git show HEAD:docs/engine-files.md | grep -c "set of fourteen"` prints 2 before the change;
- the literal lists: `git grep -n -e "'word', 'line'," -- tests` (expect each hit to continue with `'measured'`).

Reader enumeration: every module that reads `events.jsonl` (`git grep -n -e "events.jsonl" -e parseEventLines -e newestEvents -e "readEvents(" -- plugin/bin/lib/engine plugin/bin/engine.js`: `accept.js:67-69`, `:300`, `:731`; `admit.js:183-185`; `loop.js:361`; `old-check.js:165`; `period.js:373`; `stand-in.js:47`; `status.js:57-58`; `word.js:21`; `events.js:96`) is read once and recorded "no change" or listed: each filters on a `kind` other than `measured`, on a non-null `item`, or (`word.js`, `events.js`) reads only `at` and `key`.

- [ ] **Step 5: Persist the evidence, then commit**

`mkdir -p "$PIPELINE_RUN_DIR/evidence"`; write each Step 1 and Step 4 probe's output with a Bash redirect to `$PIPELINE_RUN_DIR/evidence/task1-{name}.txt` (absolute, under the run directory), and log one entry per probe with `node "${CLAUDE_PLUGIN_ROOT}/bin/log-decision.js" --run "$PIPELINE_RUN_DIR" --section "/build" --status AUTO --step "AC evidence" --text-file "{text-file}"`, each text file naming its `AC16`/`AC20` id, the command shape and the counts. Commit: `Add the measured event kind — a repository's stand-ins reading (#6814)`.

---

### Task 2: `measure.js` — the pure measure

**Review risk:** high

**Files:**
- Create: `plugin/bin/lib/engine/measure.js`
- Create: `tests/bin-lib/engine/measure.test.js`

**Interfaces:**
- Consumes: the `report.itemFacts(events)` result (`facts.items`: a Map of `{ key, repo, number, mode, takenAt, merged, events }`, each item's `events` in time order; `facts.events`: every event; `facts.now`: the newest event's `at` with `measured` events skipped, Task 3), the `report.weigh(events, weights)` result (`weighed.perEvent`: Map event to `{ points, tokens }`), `shapes.HELD_REASONS` (test only). `measure.js` requires only `./files` (for `msOf`); it keeps no copy of `STAND_IN_REASONS` and reads `question.standIn` as "any string".
- Produces (exports): `KIND_OF` (frozen: held reason to kind key, the spec's kinds table, with one row per entry of main's `HELD_REASONS`; its `accept` row is the marker `'accept'`, which the question count resolves to `accept-marked`, `accept-unmarked` or `accept-no-mark` from the `held` event's `question` block), `KIND_ORDER` (`['accept-marked', 'accept-unmarked', 'accept-no-mark', 'merge-no-grant', 'merge-guarded', 'hold', 'unknown']`), `KIND_LABEL` and `CAUSE_LABEL` (the "Label in the report" columns of the spec's two tables, exactly), `CAUSES` (`['change-at-hold', 'after-acceptance', 'rest']`), `ANSWER_BY` (`{ maintainer: 'you', 'clean-accepts': 'Clean accepts' }`), `switchOnOf(events, repo) -> { at, rule, changes: [{ at, value }] } | null`, `readings({ facts, weighed, repo, switchOn, now, isLand, timeSplit }) -> result`, `measuredEvent(repo, result, reading, switchOn) -> body`.
  - `result`: `{ unit, merged, pending, before, readings, leftOut, perDay, marked, answerToEffect }`. `merged` is the count of counted "after" items; `pending` the count of merged after items whose Accept question has not been asked yet; `unit` is `'points'` when any `perEvent` row has non-null `points`, else `'tokens'`.
  - each reading: `{ reading, merged, final, finalOn, notAccepted, questions, perItem, answers, overruled, spend, spendTotal, perMerged, bound, overBound, waitingForYou, marked, before }` — `questions` (kind key to count, non-zero keys only), `answers` (`by` to count), `spend` (every `CAUSES` key to a value), `before` (`{ merged, questions, perItem, spend, perMerged, waitingForYou }`, the same for every reading).
  - `now` is a millisecond number or a `Date`, read with `files.msOf`; it is the only clock finality is judged by (Planning Decision 2).
- Consumed by: Task 3 (`report.js`), and through it Task 4.

Decisions the implementer does not re-derive (Technical Approach, with main's names from the Premise probes):
- Items: `facts.items` values with `mode === 'loop'`, `takenAt !== null` and `repo === repo` (not `facts.loop`, whose `since` filter drops items before the last `another` answer; the window must not depend on it). An item's land time is the `at` of its first event for which the injected `isLand` is true.
- `switchOnOf`: over `events` with `kind === 'decided'`, `item === null`, `repo === repo`, `decision === 'set'`, `setting === 'clean-accepts'` and a string `value`: `at` is the earliest whose `value` starts `on rule `; `rule` is `Number(value.slice(8))` of that event; `changes` lists every later such event (`off` or another `on rule {n}`) as `{ at, value }` in time order. None: `null`.
- After items: land `at >= switchOn.at`, sorted by land `at` (then file order). An after item is counted when its Accept `held` event (`reason === 'accept'`) carries a string `question.standIn`, or it has a `decided` `accept` with `by === 'clean-accepts'`. It is left out of every reading (and counted in `leftOut`) when its Accept question was asked (an Accept `held` event exists) with no `question.standIn` string and no stand-in `accept` exists. Otherwise it is pending: merged, but its Accept question has not been asked and the stand-in has not answered it; a pending item is neither in a reading nor left out until one of the two happens (decided at plan review), and `pending` counts it. Readings at 10, 20, 30, each over the first N counted items, only when that many exist.
- Before items: the 30 loop items of the repository with the latest land `at < switchOn.at` (fewer when fewer exist; `before.merged` says how many).
- Spans: a reading's after span is `[switchOn.at, land of its Nth item]`, both ends in; the before span is `[land of the earliest before item, switchOn.at)`.
- Spend of a span: the full worker spend (each `perEvent` row's `points`, or `tokens` when the unit is tokens) of its merged items, plus that of every other loop item of the repository whose end (a `stopped` event, or a `decided` `take-out`) has `at` inside the span. `perMerged = spendTotal / merged`.
- Cause of a worker event: the newest `decided` event before it in its item (by `at`, then position). `change` by `maintainer` with no earlier `decided` `accept` (any `by`) in the item gives `change-at-hold`; `change` or `take-out` by `maintainer` with an earlier `decided` `accept` gives `after-acceptance`; anything else, or no `decided` before it, gives `rest`. Every value lands in exactly one key, so the keys add up to `spendTotal`.
- Questions: the `held` events of the reading's items, at any time. `reason === 'accept'` with `question.needsReading === false` is `accept-marked`, `=== true` is `accept-unmarked`, no `question` object is `accept-no-mark`; any other reason through `KIND_OF` (`KIND_OF.accept` is the marker `'accept'` and is always resolved by the question block as above, never used as a kind key itself); no `reason`, or a reason `KIND_OF` lacks, is `unknown`. `perItem = (sum of counts) / merged`.
- Answers: `decided` events of the reading's items with a non-null `item`, keyed by `by`; a `by` outside `ANSWER_BY` is kept under its own value.
- Overrules: per item, one for each `decided` `accept` by `clean-accepts` that is followed in the item by at least one `decided` `change` or `take-out` by `maintainer`; at most one per stand-in acceptance.
- Marked tally (per reading, over its items' Accept `held` events that carry a `question` object): `asked`; `marked` (`needsReading === false`); `acceptedClean` (a marked one whose item has a `decided` `accept` by `maintainer` with no `decided` `change` before it); `notMarked` (`needsReading === true`). `result.marked` is the same tally over every counted after item ("since marking began").
- Finality: all the reading's items have a `decided` `accept` (any `by`): with `latest` the newest of those, `final = now >= latest + 7 days` and `finalOn` the `YYYY-MM-DD` of `latest + 7 days`. Otherwise `final: false`, `notAccepted` the count of items without one, and no `finalOn`.
- `answerToEffect` (window-wide): over the repository's `decided` events with `at >= switchOn.at`, `by === 'maintainer'`, a non-null `item` and a string `answeredAt`: `{ count, medianMs, mostMs }` of `Date.parse(at) - Date.parse(answeredAt)` (median rounded to a whole ms; `count: 0` gives null `medianMs` and `mostMs`).
- `perDay`: the 7 UTC dates ending on the date of the newest event of any kind in `facts.events`, `measured` events included (AC14 as written, decided at plan review; computed from `facts.events` directly, not from `facts.now`, which skips `measured` events since Task 3). A loop append that moves this date changes the next reading's content once, so it costs at most one extra `measured` append per date move (Task 4's AC17.2 tests); each `{ date, spend, merged }` over the repository's loop items (that date's worker values, that date's land count).
- `waitingForYou`: `timeSplit(facts.events, start, end).waitingForYou` for each span, with all of the machine's events (Planning Decision 3); `timeSplit` is injected, `measure.js` never requires `report.js`.
- Bound: `before.perMerged * 1.1`; `overBound = perMerged > bound`; with `before.merged === 0` or `before.perMerged` 0 or null, `bound` is null and `overBound` false.
- `measuredEvent(repo, result, reading, switchOn)` returns `{ kind: 'measured', repo, item: null, reading, final, merged, switchedOn: switchOn.at, unit, questions, answers, overruled, spend, before: { merged, questions, spend }, marked: reading.marked, answerToEffect, waitingForYou, perDay, leftOut }` plus `finalOn` only when set, in that key order; `waitingForYou` and any null-valued field of `answerToEffect` are omitted when null (`FIELD_TYPES` types them as integers). No `key`, no `at`, no machine id.

- [ ] **Step 1: Write the failing tests** (all in `tests/bin-lib/engine/measure.test.js`; each name starts with its clause id. Fixtures: copy `ev` and `planned` from `report.test.js:30-36`, and `worker`, `M`, `work` and `land` from `:267-269` and `:391-397`; load `EXAMPLE_WEIGHTS` from `plugin/engine/examples/weights.json`; build facts with `report.itemFacts` and `report.weigh` directly (no `readEvents`, so an unknown `by` reaches the measure); call `readings` with `isLand: report.isLand` and a recording stub `timeSplit: (events, start, end) => { calls.push({ events, start, end }); return { waitingForYou: 42 }; }`; the real share is Task 3's)

- `AC1.1: 35 merged before T and 12 after give a reading at 10 only` and `AC1.2: that reading has merged 10, and its before has merged 30 and counts the 30 items that landed last before T` (the 5 earliest before items are absent from `before`'s spend).
- `AC2.1: 22 merged after give readings at 10 and 20` and `AC2.2: items 11 and 12 count in the 20 reading and not in the 10 reading, ordered by land at` (land them out of number order).
- `AC3.1: an accept question with needsReading false counts as accept-marked`, `AC3.2: with needsReading true, accept-unmarked`, `AC3.3: with no question block, accept-no-mark`, `AC3.4: no-merge-grant is merge-no-grant, guarded-file and screen-path are merge-guarded`, `AC3.5: each of findings-over-limit, third-trip-back, gap, ceiling, no-valid-card, diff-too-large and no-ci-run counts as hold`, `AC3.6: a held event with no reason counts as unknown`, `AC3.7: the kinds are ordered largest first` (a helper `kindsLargestFirst(questions)` exported for Task 3: counts descending, ties by `KIND_ORDER`), `AC3.8: a test fails when shapes.HELD_REASONS holds a reason KIND_OF has no row for` (`assertKindOfCovers(shapes.HELD_REASONS, KIND_OF)`, defined in the test; it also asserts `KIND_OF.accept === 'accept'`, the marker row for main's `accept` reason, and that every other row's value is a `KIND_ORDER` key) and `AC3.9: a part that adds a held reason must place it in the table` (the go-red control: the same `assertKindOfCovers` on `[...HELD_REASONS, 'zz-new']` throws `/zz-new/`).
- `AC4.1: answers by who` / `AC4.2: by maintainer counts under you and by clean-accepts under Clean accepts` (the counts land under `maintainer` and `clean-accepts`, and `ANSWER_BY` names them `you` and `Clean accepts`); `AC4.3: a decided event with item null is never counted as an answer` (the fixture's only other `decided` is the set event, `by: 'maintainer'`, so deleting the `item` guard turns it red); `AC4.4: the per-merged-item figures equal each count divided by the reading's merged items`; `AC4.5: a by value the table does not name is kept under its own name` (`by: 'tidy-up'`).
- `AC5.1: overrules` / `AC5.2: one overrule however many maintainer change or take-out answers follow a stand-in accept` (two changes after one stand-in accept give 1); `AC5.3: an accept by maintainer after the stand-in's acceptance adds none`.
- `AC6.1: acceptances asked and marked are tallied per reading`, `AC6.2: asked counts the Accept questions that carry a question block`, `AC6.3: marked counts needsReading false`, `AC6.4: acceptedClean counts the marked ones he accepted with no change before`, `AC6.5: notMarked counts needsReading true`, `AC6.6: an Accept question with no question block is in none of the four`.
- `AC7.1: spend takes its cause from the newest decided before it`, `AC7.2: a change by maintainer at a hold is change-at-hold`, `AC7.3: a change by maintainer after a stand-in's accept is after-acceptance`, `AC7.4: a take-out after his own accept is after-acceptance`, `AC7.5: a merge answer, a stop answer, and worker events with no decided before them are rest`, `AC7.6: the keys of spend add up to the reading's total within 1e-9`.
- `AC8.1: span and stopped items` / `AC8.2: the total is the full spend of the merged items plus every loop item whose stopped event or decided take-out is inside the span` (a take-out end counts too), `AC8.3: spend per merged item is the total divided by the merged count`, `AC8.4: a loop item stopped inside the after span with 0.04 points of workers raises the 10-item reading's spend per merged item by exactly 0.004` (assert the difference within 1e-9), `AC8.5: the same item stopped 1 ms after the Nth item's land does not change it`.
- `AC9.1: the bound is the before spend per merged item times 1.1` (data: `overBound` true just above it, false at it and below; the render half is Task 3's AC9.2 and AC9.3).
- `AC10.1: finality` / `AC10.2: a reading whose items all have a decided accept, by any by, is final once 7 days have passed since the latest of them` (`now` = latest + 7 days is final, one ms less is not, and `finalOn` is that date in both); `AC10.3: before that it is not final and carries finalOn` (data half; the render is Task 3); `AC10.4: a reading with an item not accepted yet has notAccepted n and no finalOn`.
- `AC11.1: the time from an answer to its effect is the median and the largest of decided.at minus answeredAt over the window's maintainer answers with an item` (three answers, 10 s, 40 s, 70 s: median 40 000, most 70 000, count 3); `AC11.2: a decided event with no answeredAt is left out of both and of the count` (the fixture holds one with and one without).
- `AC13.1: left out` / `AC13.2: after switch-on, a merged item is left out of every reading when its Accept question carries no standIn and no clean-accepts accept exists` (and one with `question.standIn: 'off'` is kept, and one answered by `clean-accepts` with no `held` is kept; `leftOut` counts the first kind). The printed line is Task 3's `AC13.3`.
- `a merged item whose Accept question has not been asked yet is pending`: a fixture with 10 counted items and an 11th item merged (land after S) with no Accept `held` and no stand-in `accept`: it is in no reading, `leftOut` stays 0 and `pending` is 1; appending an Accept `held` with `question.standIn: 'off'` makes it counted (`pending` 0, `merged` 11); appending instead an Accept `held` with no `question` makes it left out (`leftOut` 1). Deleting the pending branch turns this red (the item would be left out at once).
- `AC14.1: perDay covers the last 7 UTC dates ending on the date of the newest event` (a `measured` event later than every other event, on the next date, moves the last date to that date: any kind counts) and `AC14.2: each date has that date's worker points and that date's land count` (the line's averages are Task 3).
- `measuredEvent`: for a result with two readings, the two bodies share `unit`, `answerToEffect`, `perDay`, `leftOut` and `switchedOn`, differ in `reading`, `merged`, `questions` and `marked`, and both validate through `shapes.validateEvent` once `v, key, at, order, account` are added (through `events.completeEvent`); a body with no `finalOn` has no such key; `JSON.stringify` of two bodies built from equal inputs is equal.
- `KIND_LABEL and CAUSE_LABEL hold the spec's labels`: exact strings for every `KIND_ORDER` and `CAUSES` key (e.g. `accept-marked` is `acceptances, needs no reading`, `change-at-hold` is `trips after a Change of yours at a hold`).
- `readings hands timeSplit all of the machine's events and each span's bounds`: with an event of another repository and a machine-scope event in the fixture, every recorded call's `events` is `facts.events` itself (Planning Decision 3), the after call's bounds are `Date.parse(switchOn.at)` and the 10th land's time, the before call's are the earliest before land and `Date.parse(switchOn.at)`, and the reading's `waitingForYou` is 42.
- Boundaries: a switch-on with no merged item after it gives no readings and no throw; an empty `before` gives `bound: null` and `overBound: false`; `switchOnOf` takes the earliest `on rule ` event, reads `on rule 01` as rule 1, ignores a set event of another repository and one of another setting, keeps `at` unchanged under a later `off` and a later `on rule 2`, and lists both in `changes`.

- [ ] **Step 2: Run to verify red**

Run: `node --test tests/bin-lib/engine/measure.test.js`
Expected: FAIL (Cannot find module `.../engine/measure`)

- [ ] **Step 3: Implement `measure.js`** to the signatures and decisions above: plain functions over arrays, no I/O, no `Date.now()` (it takes `now`), the exports exactly as listed. Approach: build one record per item once (land time, worker events with their cause, its `decided` list, its Accept `held`), then derive each reading from the first N counted after items. Header comment: what it reads, that it writes nothing, that points come in through `weighed` only.

- [ ] **Step 4: Run to verify green**

Run: `node --test tests/bin-lib/engine/measure.test.js tests/bin-lib/engine/report.test.js`
Expected: PASS (report.test.js's "AC5.1: points are computed in one function only" now walks `measure.js` too and finds neither name: AC18.2's half for `measure.js`).

- [ ] **Step 5: Commit** — `Add the stand-ins measure — readings, kinds, spend causes and finality (#6814)`.

---

### Task 3: The block in `engine report`, `measuredEventsOf`, and the tokens-wait fix

**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/report.js` (requires: `const measureLib = require('./measure');` beside `:7-13`; `timeSplit` comment `:194-196` and its end test `:213`; `itemFacts`' `now` `:57-59` skips `measured` events; a new `standsFigures` after `laneFigures` `:454-469`; `figures` `:471-478`; `render` `:531-654`, the blocks pushed after the "answered for you" block's blank line `:637` and before the lane line `:639`; `runReport` `:712-745`; a new `measuredEventsOf` after it; exports `:747`)
- Modify: `tests/bin-lib/engine/report.test.js` (`reportDeps` `:719-730`: `deps.now` pinned, Planning Decision 2)
- Modify: `tests/bin-lib/engine/fixtures/report-expected.txt` (the new block, regenerated)
- Create: `tests/bin-lib/engine/report-measure.test.js`
- Test: `tests/bin-lib/engine/report-stand-in.test.js` (calls `report.figures` and `report.render` without `now` or `machine` at `:29-33` and `:86-88`: both stay optional)
- Test: `tests/bin-lib/engine/engine-cli.test.js` (`:707-717` runs `engine report` over the example events with two repositories)
- Test: `tests/bin-lib/engine/measure.test.js`

**Interfaces:**
- Consumes: Task 2's `measureLib.switchOnOf`, `readings`, `measuredEvent`, `kindsLargestFirst`, `KIND_LABEL`, `CAUSE_LABEL`, `CAUSES`, `ANSWER_BY`; `lock.readMachineId(dir)`.
- Produces:
  - `itemFacts`: `now` is the newest event's `at` with `measured` events skipped (`if (e.kind !== 'measured' && ...)` at `:59`), so a `measured` append never moves the existing period block's now: the period day, the time split's end and the 7-day "answered for you" window (decided at plan review). `measure.js` takes its `perDay` anchor from `facts.events` itself (Task 2).
  - `standsFigures({ facts, weighed, now, repos }) -> [{ repo, switchOn, result }]`: one entry per slug of `repos`, sorted by slug; `switchOn` and `result` are null when it was never switched on. It calls `measureLib.readings({ facts, weighed, repo, switchOn, now, isLand, timeSplit })` with `facts.events` untouched inside `timeSplit` (Planning Decision 3).
  - `figures({ ..., now })`: `now` optional (`files.msOf` reads absent as the real clock); the return gains `stands`, computed with `repos` = the repositories the period's events name (Deliverables: "one measure block per repository the period's events name"): the distinct non-null `repo` of every event in `facts.events` whose time is inside the period window (`decode`'s `inWindow`, period start to `untilOf(period, now)`), sorted; with no period yet, no block. No caller deep-compares the whole return (checked: `git grep -n -e "figures(" -- plugin tests tools` lists `report.js:722`, `report.test.js:420`, `:684` and `report-stand-in.test.js:29`, each reading named fields).
  - `render({ ..., machine = null })` prints `fig.stands || []`.
  - `runReport(args, deps)`: the clock is `deps.now` when it is a function, else `() => new Date()` (`plugin/bin/engine.js:130` already passes one); `machine: lock.readMachineId(dir)`.
  - `measuredEventsOf(dir, { now }) -> body[]`: `readInputs(dir)`, `readEvents`, `itemFacts(events)` (no `since`), `weigh(events, weights.ok || null)`, `standsFigures` with `repos` = every repository that has a `decided` `set` event for `clean-accepts` (publishing is not limited to the period's repositories; a never-switched one gives no body), then `measureLib.measuredEvent(repo, result, reading, switchOn)` for every reached reading of every switched-on repository, sorted by repository then reading; `[]` when none. It never reads GitHub and writes nothing.
  - Exports gain `timeSplit`, `standsFigures`, `measuredEventsOf`.

The block, per repository (labels padded with `cols`/`row` as the guards are; numbers through `render`'s `count` (questions) and `value` (spend); every text read from an event through `safe`):
- Never switched on: the one line `stand-ins measure · {name}: Clean accepts was never switched on here`, `{name}` the slug's last segment.
- Heading: `stand-ins measure · {name} · Clean accepts on since {YYYY-MM-DD}, rule {n}`, then for each later change ` · off on {date}` or ` · on rule {n} on {date}`.
- No reading yet: `  no reading yet: {k} of 10 merged items since it was switched on`.
- Per reading: `  reaching you per merged item, at {N} items` with its `perItem` and `final`, `not final until {finalOn}` or `not final: {n} not accepted yet`; under it one `    {KIND_LABEL}` line per non-zero kind, largest first, with `count / merged`.
- `  the {b} merged items before` with `before.perItem` and the before kinds inline, largest first (`label v · label v`); `none` when `b` is 0.
- From the latest reading: `  answers per merged item, by who` (`you`, `Clean accepts`, then any other `by` under its own collapsed name, each `count / merged`); `  stand-in answers overruled` `{overruled} of {answers['clean-accepts'] or 0}`; `  acceptances asked since marking began` `{asked} · needs no reading {marked}, you accepted {acceptedClean} with nothing changed · needs reading {notMarked}` (from `result.marked`); `  time from an answer to its effect` `median {d} · most {d} · {count} answers` (durations `{s} s` under a minute, `{m} min {s} s` under an hour, else `{h} h {m} min`; the dash for none); `  the loop's time waiting for you` `{pct} · before {pct} · machine-wide` (Planning Decision 3).
- Per reading: `  spend per merged item, at {N} items` with `perMerged` and `before {v} · bound {b}`, or, over the bound, `over the bound {b}: before {v}`; under it one `    {CAUSE_LABEL}` line per `CAUSES` key with `spend / merged`.
- `  spend per day, last 7 days` `{avg} points a day · {avg} merged items a day` (`tokens a day` under tokens); with tokens only, one more line `  spend in tokens: no weights file`.
- When `leftOut >= 1`: `  left out: {n} items this machine took with an engine that does not read stand-ins (machine {first 4 characters of the id}…)`, or `(machine id not recorded)` when `readMachineId` gave null.
- One blank line after each block. The deputy's block (#6815) will go after this one.

- [ ] **Step 1: Write the failing tests** (in `tests/bin-lib/engine/report-measure.test.js`; copy `engineFolder`, `writtenFolder` and a `runOnce` whose deps carry a pinned `now` from `report.test.js:706-751`; build fixtures with the real writer `events.appendEvent` through `writtenFolder`: each counted item has `planned` (loop), a worker `finished`, a land, and a `decided` `accept` `by: 'clean-accepts'` with `rule`, `count`, `comment` and `text`; the switch-on is a `decided` set event with `settingsIssue` and `settingsComment`)

- `AC19.1: a measured event in a repository with its tokens wait open does not end the wait` and `AC19.2: waiting tokens, then measured, then started gives the same waitingForTokens share as without the measured event`: `report.timeSplit` over both lists, a repository-scope wait (`item: null`); also the same for a machine-scope wait (`repo: null`). Without the change the repository-scope case differs (the `measured` event is in that wait's scope), so the test discriminates.
- `AC15.1: with a decided set clean-accepts 'on rule 1' and a 10-item reading the report prints a block headed 'stand-ins measure · r' whose 'reaching you per merged item' line holds the reading's value` (three `held` merge holds over the ten items: the line ends in `0.3` in the value column).
- `AC15.2: with no such event it prints 'stand-ins measure · r: Clean accepts was never switched on here'`.
- `AC15.3: a later off and a later on rule 2 leave S at the first on event` (the heading's `since {date}, rule 1` is the first event's) and `AC15.4: the heading names each later change with its date` (` · off on 2026-12-03 · on rule 2 on 2026-12-04` for the fixture's dates).
- `AC15.5: the command's exit code is 0 in all three cases`.
- `AC15.6: report-expected.txt is updated with the new block`: the golden file contains the line `stand-ins measure · claude-tweaks: Clean accepts was never switched on here`, directly after the "answered for you" block's blank line and followed by a blank line and `small items merged in the period, by lane`.
- `AC15.7: every line before the new block equals main's`: the golden text with that line and its blank line removed, and `events read 21` read back as `events read 20`, has the sha256 of main's file, typed into the test as a literal (`MAIN_GOLDEN_SHA256`, computed at build time from the file at the merge base, `git show "$(git merge-base HEAD origin/main)":tests/bin-lib/engine/fixtures/report-expected.txt | shasum -a 256`, which is main as the branch was last brought up to date with it; the comment beside it says so and that a later update from main recomputes it). The `events read` line sits after the block, so the lines above the block are main's byte for byte (Planning Decision 1).
- `AC9.2: a reading above the bound renders a line that starts 'spend per merged item' and contains 'over the bound', followed by one line per cause` (the three `CAUSE_LABEL` lines in `CAUSES` order) and `AC9.3: a reading at or under it has no 'over the bound' text`.
- `AC10.3: a reading not yet final renders 'not final until {YYYY-MM-DD}', the date 7 days after the last acceptance` and `AC10.4: a reading with an item not accepted renders 'not final: 1 not accepted yet'`.
- `the report and measuredEventsOf judge final by the same injected clock (Planning Decision 2)`: the fixture's newest event is days older than the pinned clock and its 10th acceptance 8 days before it: the block prints `final` and `measuredEventsOf(dir, { now })` gives `final: true`; with the clock 1 day after the acceptance both say not final and agree on `finalOn`.
- `the waiting share is machine-wide (Planning Decision 3)`: a hold in another repository inside the after span raises the block's `the loop's time waiting for you` share, and the line ends `machine-wide`.
- `AC13.3: the block prints left out with n and this machine's id`: a folder with a `machine-id` file holding a UUID and one after item with no `standIn` and no stand-in answer prints `left out: 1 items this machine took with an engine that does not read stand-ins (machine {first 4}…)`; the folder listing is unchanged by the run, and a folder without `machine-id` prints `(machine id not recorded)` and still has none after it.
- `a block per repository the period's events name`: a fixture whose period (from its first loop item) holds events of `o/r` and `o/s`, and whose `x/y` events (a `clean-accepts` set event and a `refused` event, no loop item, so the period's start stays the first `o/r` item's) all lie before the period's start, prints blocks for `r` and `s` only, in slug order; deleting the period filter turns it red (`x/y` would get a block).
- `a measured event never moves the period's now`: `report.figures` over a fixture, with and without one extra `measured` event two days later than every other event, gives equal `header.day`, `guards.time` and `guards.standIn`; without the `itemFacts` change the day and the time split differ.
- `a tokens-only folder says so`: no `weights.json` gives `spend in tokens: no weights file`.
- `a repository name with an ESC byte prints collapsed`: no control character in any line of the block.
- `measuredEventsOf: one body per reached reading, stable, valid`: two calls give equal `JSON.stringify`; each body passes `shapes.validateEvent(events.completeEvent({ event: body, now, account: 'a1' }))`; a never-switched repository gives `[]`; a switched-on repository with 9 counted items gives `[]`.
- `AC18.1: the points scan passes with WEIGHTS_READERS and POINTS_USERS as on main` and `AC18.2: measure.js and loop.js name neither pointsOf nor validateWeights`: no new code — the existing "AC5.1: points are computed in one function only" (`report.test.js:352`) walks every `plugin/bin` file, `measure.js` and `loop.js` included, and neither is in `WEIGHTS_READERS` or `POINTS_USERS` (`:326-327`). Step 4 runs it, and Step 5 records that `git diff -- tests/bin-lib/engine/report.test.js` touches only `reportDeps`.

- [ ] **Step 2: Run to verify red**

Run: `node --test tests/bin-lib/engine/report-measure.test.js`
Expected: FAIL (`report.timeSplit` and `report.measuredEventsOf` are not functions; no measure block is printed; the golden file has no block)

- [ ] **Step 3: Implement**
  0. `itemFacts`: skip `measured` events when it works out `now` (`:59`).
  1. `timeSplit`: the end test at `:213` gains `x.kind !== 'measured'` beside `x.kind !== 'line'`, and the comment at `:194-196` says a `measured` event is skipped as well.
  2. `standsFigures`, `figures`, `render` and `measuredEventsOf` per the Interfaces and the block above.
  3. `runReport`: the clock and `machine` as in the Interfaces.
  4. `report.test.js`: `reportDeps`'s `deps` gains `now: () => new Date('2026-12-31T00:00:00.000Z')` (the golden output does not depend on it: the example's repository was never switched on).
  5. Regenerate `tests/bin-lib/engine/fixtures/report-expected.txt` by running the golden test's own call (`runOnce(exampleFolder())`) and writing its text; `git diff` on the file must show exactly two added lines (the block's one line and its blank line), between the "answered for you" block and the lane line.

- [ ] **Step 4: Run to verify green**

Run: `node --test tests/bin-lib/engine/report-measure.test.js tests/bin-lib/engine/report.test.js tests/bin-lib/engine/report-stand-in.test.js tests/bin-lib/engine/measure.test.js tests/bin-lib/engine/engine-cli.test.js tests/bin-lib/engine/old-check.test.js`
Expected: PASS (AC18.1, AC18.2; AC19.3: the existing report tests pass unchanged, `report.test.js` apart from `reportDeps`).

- [ ] **Step 5: Real-input probe, now** (not deferred to the end): run `node plugin/bin/engine.js report` against this machine's real engine folder (read-only; `CLAUDE_TWEAKS_ENGINE_DIR` unset resolves it through `lock.engineDir`) and, independently over the same `events.jsonl`, count with `jq`: the `decided` `set` events for `clean-accepts` (`select(.kind=="decided" and .decision=="set" and .setting=="clean-accepts")`), the merged loop items (`select(.kind=="finished" and .station=="merge" and .step=="land" and .outcome=="passed")`, keyed by `repo#item` with `sort -u | wc -l`) and the `held` events. Reconcile: a repository with no `on rule` event must print the never-switched line; for a switched-on one, the merged count after S (`jq` filtered by `.at >= S`) bounds the readings printed. Record the exact numbers, the block text and the reconciliation with the evidence rule of Task 1 Step 5 (`task3-real-input.txt`), naming `AC15`.

- [ ] **Step 6: Commit** — `Print the stand-ins measure in the engine report (#6814)`.

---

### Task 4: Publish the readings from the loop

**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/loop.js` (`const report = require('./report');` beside the requires `:27-55`; a `publishMeasures` function and `MEASURE_EVERY_MS` before `runLoop` `:489`; `runLoop`'s per-process state beside `lineSaid` `:544`; the call after the settings upkeep loop `:682-708` and before `makePicker` `:710`; the export list `:942-947`). `loop.js` already loads `report.js` through `old-check.js:29`, and `report.js` never requires `loop.js`, so no cycle is added.
- Create: `tests/bin-lib/engine/loop-measure.test.js`
- Modify: `tests/bin-lib/engine/loop.test.js` (one appended end-to-end test through `loopWorld` `:663` and `loopCli` `:693`)
- Test: `tests/bin-lib/engine/once.test.js`, `tests/bin-lib/engine/engine-cli.test.js` (callers of `runLoop` through the CLI)

**Interfaces:**
- Consumes: `report.measuredEventsOf(dir, { now }) -> body[]` (Task 3), `events.appendEvent({ dir, event, now, account })`, `files.msOf`, `collapse`, and `runLoop`'s `sayScrub` (`loop.js:566`).
- Produces: `MEASURE_EVERY_MS = 10 * 60 * 1000` and `publishMeasures({ dir, now, account, state, say, read = report.measuredEventsOf, append = events.appendEvent }) -> { worked: boolean, appended: number }`, both exported. `state = { next: 0, last: new Map() }` is made once per `runLoop` call (memory only, empty at every start). Behaviour: `t = msOf(now)`; when `t < state.next` return `{ worked: false, appended: 0 }` without calling `read`; else set `state.next = t + MEASURE_EVERY_MS`, call `read(dir, { now: t })`, and for each body append it when `JSON.stringify(body)` differs from the entry of `state.last` under the key made of `body.repo`, a space and `body.reading` (an absent entry differs), then store that text. `say(line)` prints a line once while it stays the same (the loop's own dedupe, as `settingsNoted` does at `:689-690`).
- Call site: `publishMeasures({ dir, now: deps.now, account, state: measuredState, read: deps.measuredEventsOf || report.measuredEventsOf, say: (l) => { if (measuredSaid !== l) { measuredSaid = l; out(l); } } })`, once per cycle that is not paused. A repository that was never switched on yields no body, so only switched-on repositories publish. `deps.measuredEventsOf` is a test seam only (the engine CLI never sets it). `publishMeasures` never throws (decided at plan review, Reading B): whatever fault it meets while working out or appending the readings, the loop's cycle goes on.

Failure paths:

| Call | Failure | Next move | Printed line |
|---|---|---|---|
| `read` (`report.measuredEventsOf`) | any fault: an fs error, or a programming fault (`TypeError`, `ReferenceError`, `RangeError`, ...) | publish nothing this time; `state.next` stays set, so the next try is the next 10-minute check; the build loop keeps going | `the stand-ins measure could not be worked out: {collapse(sayScrub(String(err && err.message || err)), 200)}` |
| `events.appendEvent` | `err.code === 'EVENT_INVALID'` or an fs error | skip that body, do not store it in `state.last` (so the next pass that reads tries it again), go on with the next body | `a stand-ins reading could not be written: {collapse(sayScrub(err.message), 200)}` |
| `events.appendEvent` or the comparison around it | a programming fault | stop this pass's remaining bodies; none of them is stored in `state.last`, so the next 10-minute check tries them again; the build loop keeps going | `the stand-ins readings could not be published: {collapse(sayScrub(String(err && err.message || err)), 200)}` |

The one-shot `engine report` command is unchanged: `runReport` keeps rethrowing programming faults as today (`report.js:691-692`); only the loop's publisher turns them into a line.

No path of the machine goes into an event; the three printed lines pass through `sayScrub` (Global Constraints, engine-output-path-scrubbing).

- [ ] **Step 1: Write the failing tests** (in `tests/bin-lib/engine/loop-measure.test.js`: a temp engine folder seeded through the real `events.appendEvent` with a `decided` set `clean-accepts` `'on rule 1'` for `o/r` and 10 merged loop items of `o/r`, each with a stand-in `decided` `accept`; no weights file, so the unit is tokens; a fake clock `let t` read by `now: () => new Date(t)`; lines read back with `shapes.parseEventLines`)

- `AC17.1: after an engine start the first pass that works out readings appends exactly one measured event with reading 10, even when events.jsonl already holds an identical one` (seed that identical body first, through `report.measuredEventsOf` and `appendEvent`).
- `AC17.2: a later pass whose reading content, leaving out key and at, equals the last one this process wrote appends none` (the clock 11 minutes later, on the same UTC date as the newest seeded event, so `perDay`'s window does not move). Its date-move case, stated: when the first append falls on a later UTC date than every seeded event, that append moves `perDay`'s last date (any kind counts, Task 2), so the next pass appends exactly one more `measured` event, and the pass after it appends none.
- `AC17.3: a pass after the content changed, the reading turned final, appends exactly one` (the clock 8 days after the last acceptance).
- `AC17.4: a second engine start over the same events appends exactly one again` (a fresh `state`).
- `AC17.5: no pass writes a measured event just because it ran` (three passes 11 minutes apart over unchanged content: one line in all).
- `AC17.6: a pass less than 10 minutes by deps.now after the last pass that worked out readings works out none`: a counting `read` wrapper is called once over two passes 9 minutes apart, and, with a `held` event appended between them so a recompute would change the content, the file gains nothing on the second pass. Deleting the gate turns this red; deleting the `state.last` comparison turns AC17.5 red.
- `a repository that was never switched on is not published`.
- Failure rows: a `read` that throws `Object.assign(new Error('EACCES: permission denied, open <home>/x'), { code: 'EACCES' })` prints one line holding `~` in place of the home and returns; a second identical failure prints nothing new; an `appendEvent` failure (a `read` that returns one body with `reading: 15`, so `validateEvent` refuses it) prints one line, appends nothing and stores nothing (the next pass tries it again); `AC17.6 (Reading B): a programming fault while working out the readings does not stop the engine`: a `read` stub that throws `new TypeError('boom at <home>/x')` makes `publishMeasures` return normally (`{ worked: true, appended: 0 }`), prints exactly one line, holding `~` in place of the home, and appends no `measured` event; a call 9 minutes later does not call `read`; a call 10 minutes after the fault with the real `report.measuredEventsOf` appends exactly one `measured` event with `reading: 10`. A `TypeError` thrown from the append side (an `append` stub that throws it) prints one line, appends nothing and stores nothing.

In `loop.test.js`, appended: `AC17.1 (engine run): a switched-on repository gets one measured line from one cycle of the loop` — `loopWorld(t, { granted: false })`, the same seeded events for `W.SLUG`, `loopCli(w, { onSleep: () => 'stop' })`; after `engineCli.run(['run'], c.deps)` exits 130, `w.events()` holds exactly one `measured` event, with `reading: 10` and `repo: W.SLUG`. Also appended: `Reading B (engine run): a throwing measure stops nothing` — the same world with `loopCli(w, { measuredEventsOf: () => { throw new TypeError('boom'); }, onSleep: (_c, n) => (n > 1 ? 'stop' : null) })`: the run reaches its second sleep (`c.state.slept.length === 2`), exits 130 by the signal, prints `the stand-ins measure could not be worked out: boom` once, and `w.events()` holds no `measured` event.

- [ ] **Step 2: Run to verify red**

Run: `node --test tests/bin-lib/engine/loop-measure.test.js`
Expected: FAIL (`publishMeasures` is not a function)

- [ ] **Step 3: Implement** `publishMeasures`, `MEASURE_EVERY_MS`, the state, the call site and the two exports per the Interfaces and the failure table.

- [ ] **Step 4: Run to verify green**

Run: `node --test tests/bin-lib/engine/loop-measure.test.js tests/bin-lib/engine/loop.test.js tests/bin-lib/engine/once.test.js tests/bin-lib/engine/engine-cli.test.js tests/bin-lib/engine/report.test.js tests/bin-lib/engine/measure.test.js`
Expected: PASS (report.test.js's AC5.1 scan now also reads the changed `loop.js`: AC18.2's half for `loop.js`).

- [ ] **Step 5: Mutation proofs, then the evidence** — on a scratch copy of the working tree (an archive extract, never the linked worktree), neutralize each rule once and confirm the named test goes red: the `measured` entry in `EVENT_KINDS` (AC16.1), `KIND_OF`'s `no-merge-grant` row (AC3.4), the `measured` skip in `timeSplit` (AC19.2), the 10-minute gate (AC17.6), the `state.last` comparison (AC17.5), the `item` guard in the answers count (AC4.3), the `measured` skip in `itemFacts`' `now` (Task 3's "a measured event never moves the period's now"), the pending branch (Task 2's pending test), the catch in `publishMeasures` (AC17.6 Reading B). Record each red and the restore with the evidence rule of Task 1 Step 5 (`task4-mutations.txt`). For the full-suite verdict, push and read the PR's CI (no local full run).

- [ ] **Step 6: Commit** — `Publish the stand-ins readings as measured events from the loop (#6814)`.

---

## Acceptance coverage map

| Spec criterion | Clause ids and where | Task |
|---|---|---|
| AC1 | AC1.1, AC1.2 (measure.test.js) | 2 |
| AC2 | AC2.1, AC2.2 | 2 |
| AC3 | AC3.1-AC3.9 (AC3.8 coverage test, AC3.9 its go-red control) | 2 |
| AC4 | AC4.1-AC4.5 | 2 |
| AC5 | AC5.1-AC5.3 (measure.test.js; distinct from report.test.js's older "AC5.1: points are computed in one function only") | 2 |
| AC6 | AC6.1-AC6.6 | 2 |
| AC7 | AC7.1-AC7.6 | 2 |
| AC8 | AC8.1-AC8.5 | 2 |
| AC9 | AC9.1 (data), AC9.2-AC9.3 (render) | 2, 3 |
| AC10 | AC10.1-AC10.2, AC10.3 and AC10.4 (data in Task 2, render in Task 3) | 2, 3 |
| AC11 | AC11.1-AC11.2 | 2 |
| AC12 | Waived (below) | — |
| AC13 | AC13.1-AC13.2 (data), AC13.3 (render) | 2, 3 |
| AC14 | AC14.1-AC14.2 | 2 |
| AC15 | AC15.1-AC15.7 (report-measure.test.js) | 3 |
| AC16 | AC16.1-AC16.4 (measured-kind.test.js and the Step 4 pin run) | 1 |
| AC17 | AC17.1-AC17.6 (loop-measure.test.js; AC17.1 also end-to-end in loop.test.js) | 4 |
| AC18 | AC18.1-AC18.2 (the existing AC5.1 scan, run in Tasks 2-4) | 3 |
| AC19 | AC19.1-AC19.2 (report-measure.test.js), AC19.3 (Task 3 Step 4 run) | 3 |
| AC20 | AC20.1 (release-compat run in Task 1 Step 4; the "still fails" half is main's control at release-compat.test.js:194) | 1 |

Waived AC12.1: #6806 merged first; `pickupOf(c)` (`answers.js:210`) is on main and AC12's last sentence says its own criteria stand and this part adds no second copy.
Waived AC12.2: as AC12.1 (#6806's "AC9.1: carry's stop, change and merge write answer ... and answeredAt", `decided-pickup.test.js:102`).
Waived AC12.3: as AC12.1 (#6806's "AC9.1 (accept side)", `decided-pickup.test.js:205`, Take out included).
Waived AC12.4: as AC12.1; on main `finishDecided` carries `answeredAt` from the checkpoint's `pickup` (`decided-pickup.test.js:183`), so the clause's premise no longer holds and the merged behaviour wins.
Waived AC12.5: as AC12.1 (#6806's "AC11.1" and "AC11.2", `decided-pickup.test.js:22`, `:28`).

## Self-review notes

- Spec coverage: the pickup Deliverable is on main (#6806), so it has no task; the module is Task 2; the switch-on time is Task 2's `switchOnOf`; the report block is Task 3; the `measured` kind is Task 1; the loop's publishing is Task 4. The Gotchas' "Check at build" is the Premise probes table, re-run in Task 1 Step 1. The risk proof is in Task 1 Step 4.
- Return-shape widening: `figures()` gains `stands` and `render` an optional `machine`; the callers found by `git grep -n -e "figures(" -- plugin tests tools` read named fields only (Task 3 Interfaces).
- Behavioural claims: "a `measured` line before the hub takes the kind in is lost without harm" is the spec's claim about the hub; this plan writes no hub code and asserts nothing about it.
- Decided here, where the spec leaves room: items come from `facts.items` (mode loop), not the `since`-filtered `facts.loop`, so an `another` answer does not move the window; the left-out line prints only when `n >= 1`; with several readings the spend line reads `spend per merged item, at {N} items`, as the reaching line does; `measuredEventsOf` publishes for every repository with a `clean-accepts` set event, not only the period's (the period rule is for the printed blocks).
- Decided at plan review (not reopened): a programming fault in the loop's publisher prints one scrubbed line and is retried at the next 10-minute check, while `engine report` keeps rethrowing (Reading B, Task 4); `perDay` ends on the date of the newest event of any kind, `measured` included, so a date move costs at most one extra append (Reading A, AC14 as written, Tasks 2 and 4); a merged item whose Accept question has not been asked is pending, neither counted nor left out (Task 2); `itemFacts`' `now` skips `measured` events (Task 3); the printed blocks are for the repositories the period's events name (Task 3); `KIND_OF.accept` is the marker `'accept'` (Task 2).
- Differences from the spec's `measure.js` / `report.js` export list (Data / API Surface), kept on purpose:
  - `readings({ facts, weighed, repo, switchOn, now })` also takes `isLand` and `timeSplit`: one definition of a land and of the time split stays in `report.js`, and `measure.js` never requires `report.js` (no cycle).
  - `readings` returns `{ unit, merged, pending, before, readings, leftOut, perDay, marked, answerToEffect }`, not only `{ before, readings, leftOut, perDay, marked }`: the block and the event need the unit and the window-wide answer-to-effect figure once, and `pending` carries the plan-review pending rule.
  - `switchOnOf` returns `{ at, rule, changes }`, not `{ at, changes }`: the heading prints the rule number of the first `on rule` event, read once here rather than re-parsed in `report.js`.
  - `measuredEvent(repo, result, reading, switchOn)`, not `measuredEvent(repo, reading)`: the window-wide fields (`unit`, `answerToEffect`, `perDay`, `leftOut`) live on `result` and `switchedOn` on `switchOn`, so both are passed rather than copied onto every reading.
  - Extra `measure.js` exports `KIND_ORDER`, `KIND_LABEL`, `CAUSE_LABEL`, `ANSWER_BY` and `kindsLargestFirst`: the render and the label tests need them, and the labels stay in one module.
  - Extra `report.js` exports `timeSplit` and `standsFigures` beside the spec's `measuredEventsOf`: AC19's test calls `timeSplit` directly, and `standsFigures` is shared by `figures` and `measuredEventsOf`.
