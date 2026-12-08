# Questions carry their answers and the mark — Implementation Plan (#6808)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every question the engine asks (a hold, the Accept question, the question asked again after a take-out) says which answers it takes, what each does, the usual answer, whether it needs reading, and why no stand-in answered, in its comment and in one new optional `question` block on the existing `held` event.

**Architecture:** One pure module `plugin/bin/lib/engine/question.js` works out the mark, the usual answer, the stand-in reason, the answer rows, the block and the comment lines. The three posting sites each call it once, print its lines, and pass the block into the `held` event of the same move. `shapes.js` validates the block; a new checkpoint key `screenTouched` feeds the screen half of the mark's third condition.

**Tech Stack:** Node 18+, `node --test`, no new dependencies.

**Spec:** the body of record #6808 ("Questions carry their answers and the mark"), slice 3 of the design folder.

**Execution:** per-task (tasks share `shapes.js`, `accept.js` and docs; do not batch).

## Global Constraints

- The block holds only the engine's own words: never a reading, a card line, a finding text or a path (AC15). Comment text still passes `s.scrub` / `holds.quiet` as today (`.claude/skills/engine-output-path-scrubbing`: "events leave the machine, so a `held` event holds no path of this machine").
- `noteMax` is read from `NOTE_MAX` in `plugin/bin/lib/engine/answers.js`; no new literal `2000` outside tests. It counts UTF-16 code units (`note.length`).
- The note-limit line, exactly: `A note is at most 2,000 characters; a longer one is not carried out and the question stays open.` (number from `noteMax` via `toLocaleString('en-US')`).
- No new event kind: `shapes.EVENT_KINDS` is unchanged. `held` still requires only `text`; `question` is optional.
- Do not change `holds.offersFor`, `accept.ACCEPT_OFFERS`, `take-out.AGAIN_OFFERS`, or any `WORDS` text (`parseAnswer`'s `DESCRIPTIONS` depends on them). Do not add the `instruction` reading to the mark.
- Each Accept-comment new line goes above the blank line before `Your verdict, …`, so `ANSWER_BLOCK` in `tests/bin-lib/engine/accept.test.js` stays byte for byte.
- Code under `plugin/bin/` that touches the filesystem routes through `plugin/bin/lib/path-guard`; `question.js` is pure and touches none.
- `docs/engine-files.md` and `shapes.js` change in the same task (`engine-files-doc.test.js` pins them).
- Commit style: `{Verb} {what} — {detail}`, refs #6808.
- Governing project skills read for the touched files: `engine-output-path-scrubbing` (quoted above), `single-source-constant-guard` (constants stay single-sourced: `NOTE_MAX`). `engine-github-call-naming`, `engine-crash-and-signal-tests` and `lib-module-split` do not apply: no new GitHub call, no new kill-window, no file split.

## Premise probes (spec Gotchas, resolved at plan time)

- Reversed: `tests/bin-lib/engine/holds.test.js:47` and `tests/bin-lib/engine/accept.test.js:56` are NOT the only tests pinning question text. `tests/bin-lib/engine/accept-take-out.test.js` pins the asked-again offer lines right after the first line with `assert.deepStrictEqual(lines.slice(1, 3), AGAIN_LINES)` at lines 130, 302, 344, 410, 471 (`AGAIN_LINES` at 273). Inserting two lines after the first line (AC9) turns all five red; Task 6 re-points them to the new offset. Unaffected (checked by reading): `accept.test.js:113-128` (`slice(0,6)` of the lines above the insert), `holds.test.js:105-114` (equality of two outputs and per-line `includes`), `accept-take-out.test.js:359-366` (first line / `endsWith`), `run-item.test.js` and `merge.test.js` (`includes`/first-line checks).
- Also found, not in the spec: `guardedTouched` is cleared in a third place, `plugin/bin/lib/engine/answers.js:269` (a `merge` answer's land move), beside `merge.js:340,351` and `accept.js:329`. `screenTouched` must be cleared there too.
- Neither `changedAfterMerge` (#6810) nor `deputyAnswered` (#6815) exists in the checkout; both are read off `cp` as absent (`changedAfterMerge` absent reads as 0, `deputyAnswered != null` is false). Re-check the sibling names against main when building (spec Gotcha).

## Review Focus

- A hold raised with `extra.reasons` missing and a reason outside `guarded-file`/`screen-path` (e.g. `gap`): `why` must be `['not-the-acceptance']`, never `[]`.
- A checkpoint written before this release (no `screenTouched`): the Accept question must read `screen-not-recorded`, never "needs no reading".
- An item merged by hand (`guardedTouched` and `screenTouched` both `null`): `guarded-not-recorded` and `screen-not-recorded`, in `MARK_REASONS` order.
- A note of exactly 2,000 code units, 1,000 astral characters (2,000 units) and 1,999 ASCII + 1 astral (2,001 units) at every question kind.
- A question found already posted by its marker (restart after a kill): the block must be built from the same facts as the comment found, and the `held` event text is the found comment; the block must still be written.
- An effect text with `\n` (Accept's `accepting` rows): the comment keeps the newline and the block has a space.

## Task 1: Shapes — the `question` block, its validator, the two lists, the doc and the example

**Files:**
- Modify: `plugin/bin/lib/engine/shapes.js` (near `HELD_REASONS` 258-262, `FIELD_TYPES.event` 275-281, `validateEvent` 426-449, exports)
- Modify: `docs/engine-files.md` (Required fields `:101-126`, vocabulary lines near `:95`, checkpoint paragraph `:131`, Versions and change `:205-221`)
- Modify: `plugin/engine/examples/events.jsonl` (the `held` line, line 8)
- Test: `tests/bin-lib/engine/shapes.test.js`
- Test: `tests/bin-lib/engine/engine-files-doc.test.js`

**Interfaces:**
- Produces (exported from `shapes.js`): `MARK_REASONS`, `STAND_IN_REASONS`, `QUESTION_REQUIRED`, `QUESTION_ANSWER_REQUIRED`, `validateQuestion(q: any, reason: string|undefined) -> string[]` (error list), and `FIELD_TYPES.event.question = ['object']`. List values and `QUESTION_REQUIRED` order exactly as the spec's Data / API Surface section.

- [ ] **Step 1: Write the failing tests** in `shapes.test.js`: use the spec's example `held` event (reason `accept`, `usual: 'accept'`, `standIn: 'off'`) as `EXAMPLE`. Tests: `AC12.1: a held event without question is valid` (every line of `plugin/engine/examples/events.jsonl` that is a held event minus its `question` still validates); `AC12.2: a missing QUESTION_REQUIRED field is rejected` (one case per field); `AC12.3: standIn outside STAND_IN_REASONS`; `AC12.4: a why code outside MARK_REASONS`; `AC12.5: an answer lacking word, usage or effect` (one per field); `AC12.6: usual non-null when needsReading is true`, and `usual non-null when reason is not accept`; `AC12.7: usual neither null nor 'accept'`; `AC12.8: usualWhy non-null while usual is non-null`; `AC12.9: needsReading false with a non-empty why` and `needsReading true with an empty why`; `AC14.1: EVENT_KINDS deep-equals a literal copy of today's list`. Each rejection test mutates a deep copy of `EXAMPLE` and asserts `validateEvent(...).ok === false` and the error names the field. Guard discrimination: each rejection test changes exactly one input from `EXAMPLE`, so deleting that one check turns only that test red.
- [ ] **Step 2: Run** `node --test tests/bin-lib/engine/shapes.test.js`. Expected: FAIL (`validateQuestion` undefined / events accepted).
- [ ] **Step 3: Implement** the lists, `validateQuestion(q, reason)` and the call from `validateEvent` when `event.kind === 'held' && 'question' in event`, per the spec's validator bullets (non-empty strings for `rule`, `markText`, `standInText`, answer `usage`/`effect`; non-empty `answers`; `usual`/`usualWhy`/`needsReading`/`why`/`standIn`/`noteMax` rules). Add `question: ['object']` to `FIELD_TYPES.event`.
- [ ] **Step 4: Run** the same file. Expected: PASS.
- [ ] **Step 5: Doc, example and doc test.** In `docs/engine-files.md` add the `question` and `question answer` Required-fields rows, the lines `Mark reasons:` and `Stand-in reasons:` (same format as `Held reasons:`), `screenTouched` in the checkpoint key list and a sentence next to `guardedTouched` (`null` or the pull request's files that matched the card's screen paths, read at `land` before the merge call; a `change` answer or a moved head clears it; absent in checkpoints from before, read as not recorded), one paragraph on the block (the engine's own words only; `answers` equal the comment's `/answer` lines; `noteMax` counts UTF-16 code units so a reader counts a note the same way; a reader that meets a `standIn` code it does not know draws `standInText`), and the rule that both lists are add-only, a new code being a contract change with a release note. Extend `SHAPE_ROWS` and the vocabulary pins in `engine-files-doc.test.js`; add a go-red case that a value added to either list without the doc fails the same assertion function (factor the assertion into one function both the positive test and the control call; the control mutates the doc text and expects a throw). Update `events.jsonl` line 8 with a `question` block that validates (a `guarded-file` hold: `usual: null`, `needsReading: true`, `why: ['guarded-file']`, `standIn: 'not-handed-over'`, `answers` copied from that line's own `/answer` lines).
- [ ] **Step 6: Run** `node --test tests/bin-lib/engine/shapes.test.js tests/bin-lib/engine/engine-files-doc.test.js` and the examples test that validates `events.jsonl` (`grep -ln "examples" tests/bin-lib/engine/*.test.js` to find it, run it too). Expected: PASS (AC13, AC12, AC14).
- [ ] **Step 7: Commit** `Add the question block to the held event — shape, doc and example (#6808)`.

## Task 2: `question.js` — the mark, the rows, the block and the lines

**Review risk:** high

**Files:**
- Create: `plugin/bin/lib/engine/question.js`
- Test: `tests/bin-lib/engine/question.test.js`

**Interfaces:**
- Consumes: `shapes.MARK_REASONS`, `shapes.STAND_IN_REASONS`; `WORDS`, `NOTE_MAX` from `./answers`.
- Produces (spec's Data / API Surface, exact names): `MARK_TEXT`, `STAND_IN_TEXT`, `markOf(inputs) -> { needsReading: boolean, why: string[] }`, `markText(mark, { guardedAllowed, screenAllowed }) -> string`, `standInLine(code, { repoName }) -> string`, `answerRows(offers: string[], effectOf: (word) => string) -> { word, usage, effect }[]`, `block({ rule, rows, mark, usual, usualWhy, standIn, standInText, noteMax, markText }) -> object` (the event's `question`), `lines(block, { accepting }) -> string[]`.

- [ ] **Step 1: Write the failing tests.** `AC1.1: the all-clear case` (inputs: `accepting: true, heldReasons: [], notes: 0, readings: {instruction:false, sensitive:false, asked:'x'}, guardedTouched: [], screenTouched: [], allowedReasons: [], changedAfterMerge: false, deputyAnswered: false` returns `{ needsReading: false, why: [] }`) and a table flipping each input alone, in order: notes 1 → `review-note`; `sensitive: true` → `sensitive`; `readings: null` → `not-read`; `guardedTouched: ['a']` → `guarded-file`; `guardedTouched: null` → `guarded-not-recorded`; `screenTouched: ['b']` → `screen-path`; `null` → `screen-not-recorded`; `changedAfterMerge: true` → `changed-after-merge`; `null` → `history-unread`; `deputyAnswered: true` → `deputy-answered`; each asserts `needsReading: true` and `why` equal to that one code (AC1). `AC2.1`: calling `markOf` nine times, each with one input deleted (`undefined`), throws `TypeError` whose message names the input. `AC3.1`: with `guardedTouched: ['a'], screenTouched: ['b'], allowedReasons: ['guarded-file']` → `['screen-path']`; with both reasons allowed → `[]`. `AC4.1`: the three non-accept rows (`['screen-path','no-merge-grant','guarded-file']` → `['guarded-file','screen-path']`; `['no-merge-grant']` and `[]` → `['not-the-acceptance']`), and a case showing a non-accept call with a "failing" fact passes unchanged result. `AC7.1` / `AC8.1`: `STAND_IN_TEXT` keys equal `STAND_IN_REASONS`, `standInLine('off', {repoName:'claude-tweaks'})` equals the spec's text. `AC6.1`: `answerRows(['accept','change'], w => WORDS[w].accepting)` returns `WORDS` key order filtered to offers, with each newline in `effect` a space. `AC9.1`: `lines(block, {accepting:false})` is `[Needs reading line, note-limit line]`; with `accepting: true` it is four lines in the order Needs reading, usual-answer (`The usual answer: accept.` or `No usual answer: {usualWhy}.`), `It came to you because {standInText}.`, note-limit. `AC10.1`: the note-limit line's number comes from `noteMax` (call with `noteMax: 1234` → `1,234`). `markText` cases: mark no (plain, and the "you answered its merge yourself" middle when either list is touched and allowed) and mark yes (`why` texts joined with ` · `). `AC15.1`: no string in a block built from fixture facts contains the fixture's reading/card text (blocks take no such inputs; assert by building with a poisoned `rule`-free input set and scanning).
- [ ] **Step 2: Run** `node --test tests/bin-lib/engine/question.test.js`. Expected: FAIL (module missing).
- [ ] **Step 3: Implement `question.js`** with the signatures above and the spec's text constants (`MARK_TEXT`, `STAND_IN_TEXT` verbatim). `markOf` fails closed: conditions are evaluated in `MARK_REASONS` order and every failing one contributes its code; for `accepting: false` it reads only `heldReasons`. `usual`/`usualWhy`/`standIn` are decided by the caller (Tasks 4-6) except that `block` is a plain builder; a helper `acceptVerdict(mark, repoName)` returning `{ usual, usualWhy, standIn, standInText }` (usual `'accept'` when no reading needed, else `null` with `usualWhy = MARK_TEXT[why[0]]`; standIn `off` or `needs-reading`) lives here so the Accept site and its test share it. No `fs`.
- [ ] **Step 4: Run** the same file. Expected: PASS.
- [ ] **Step 5: Go-red check.** Temporarily delete the `deputyAnswered` condition, the `screenTouched` null case and the `Array.isArray` guard in turn; the matching table row must go red each time (record the three red runs in the build notes), then restore.
- [ ] **Step 6: Commit** `Add the question module — mark, answer rows, block and comment lines (#6808)`.

## Task 3: `screenTouched` — the checkpoint key, `landStep`, every clearing site

**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/checkpoint.js:74` (next to `guardedTouched`)
- Modify: `plugin/bin/lib/engine/merge.js` (`guardedOf` 300-320 area, `landStep` 330-358)
- Modify: `plugin/bin/lib/engine/accept.js:329` (`carryChange` patch)
- Modify: `plugin/bin/lib/engine/answers.js:269` (a `merge` answer's land move)
- Test: `tests/bin-lib/engine/checkpoint.test.js`
- Test: `tests/bin-lib/engine/merge.test.js`
- Test: `tests/bin-lib/engine/accept.test.js`

**Interfaces:**
- Produces: checkpoint key `screenTouched: null | string[]`, written by `landStep` in the same `put`/`mv` as `guardedTouched`; the pull request's files matching `card.screens`.

- [ ] **Step 1: Write the failing tests.** `AC16.1` checkpoint: accepts `['a.js']` and `null`, refuses `'a.js'` (extend the loops at checkpoint.test.js 335-339). `AC16.2` merge: mirror the tests at merge.test.js 663-733 for `screenTouched` (recorded as the files matching the card's `screens`, in the same write as `guardedTouched`; `[]` on a clean diff; judged by the card before the merge so a change editing the screens list is not judged by its own edit); `AC16.3`: cleared to `null` when the head moved (both `put` sites) and `null` for a pull request merged by hand (mirror line 939). `AC16.4`: a `change` answer clears it (mirror accept.test.js:541), and a `merge` answer's land move clears it (read what asserts `guardedTouched: null` for the answers.js:269 path; if none exists add one beside the nearest `merge`-answer test).
- [ ] **Step 2: Run** the three files by name. Expected: FAIL (key unknown / not written).
- [ ] **Step 3: Implement.** `checkpoint.js`: `screenTouched` with the same validator and message as `guardedTouched`. `merge.js`: generalise `guardedOf` into a helper that returns both lists from one card read and one `pullFiles` read (`{ guarded, screens }`, each `string[] | null`, `null` on the same two failure paths and with the same `say` line), so both lists come from the same read; `landStep` keeps `let screenTouched = Array.isArray(cp.screenTouched) ? cp.screenTouched : null`, includes it in both `put(s, { last: …, guardedTouched: null })` sites, the pre-merge `put`, and the final `mv`. `accept.js:329` and `answers.js:269`: add `screenTouched: null` beside `guardedTouched: null`. Use `pathGlobs.matching(paths, card.screens || [])` exactly as the guarded list does (`.claude/skills/engine-output-path-scrubbing` applies to nothing here: no event text).
- [ ] **Step 4: Run** the three files. Expected: PASS.
- [ ] **Step 5: Sole-site proof.** Run `git grep -n -F 'guardedTouched' -- plugin/bin` and confirm every writer site (`merge.js` x4, `accept.js:329`, `answers.js:269`) now has a `screenTouched` twin; paste the output into the build notes (control: the same grep on `HEAD~1` shows the same writer sites without twins).
- [ ] **Step 6: Commit** `Record the screen paths a merge touched — screenTouched beside guardedTouched (#6808)`.

## Task 4: Holds — the comment lines and the block on the `held` event

**Files:**
- Modify: `plugin/bin/lib/engine/holds.js` (`questionText` 83-102, `ask` 106-120)
- Modify: `plugin/bin/lib/engine/item-state.js` (`hold` 242-267)
- Test: `tests/bin-lib/engine/holds.test.js`

**Interfaces:**
- Consumes: `question.markOf`, `question.answerRows`, `question.block`, `question.lines`, `question.markText`, `question.standInLine`.
- Produces: `holds.questionText({ …existing, rule?, mark })` where `rule` defaults to the row's rule and `mark` is the `{needsReading, why}` result (the question lines it prints come from `question.lines`); `holds.ask(s, cp, desc)` returns `{ ok, id, text, offers, ask, question }` with `question` the block; `desc` accepts an optional `rule` (spec: #6809 passes `ranRule` for `third-trip-back`) and `extra.reasons`.

- [ ] **Step 1: Write the failing tests.** Update the pinned guarded-file text at holds.test.js:47-70 to the new text: the two new lines (`Needs reading: yes (a guarded file)` and the note-limit line) right after `The rule for this kind of hold: …` and before the blank line (`AC9.1`). `AC5.1`: for every reason in `holds.HOLDS`, raise a hold through `item-state.hold` (use the helpers the nearby tests at holds.test.js 127-250 use) and assert the `held` event carries `question.needsReading === true` and `why` as AC4 gives (`extra.reasons` passed → its intersection; absent → `[reason]`; `gap`/`ceiling`/… → `['not-the-acceptance']`; facts-step with `reasons: ['screen-path','no-merge-grant','guarded-file']` → `['guarded-file','screen-path']`). `AC6.1`: a hold without `rule` and a `third-trip-back` hold with a passed `rule`: each event's `question.rule` equals the `The rule for this kind of hold:` text of the posted comment. `AC6.2`: parse the posted comment's `/answer` lines (usage column and effect, joining wrapped lines) and compare with `question.answers` one by one; check one hold with a pull request open and one without, so `withPr`/`withoutPr` both appear. `AC7.2` / `AC8.2`: every hold carries `usual: null, usualWhy: null, standIn: 'not-handed-over'`, `standInText` equal to `STAND_IN_TEXT['not-handed-over']`, and its comment has no `It came to you because` line and no usual-answer line. `AC10.2`: `question.noteMax === NOTE_MAX`. `AC15.2`: no string in the block contains the fixture's `reading`, `found` or `checked` text. A byte test: the posted comment's `/answer` rows keep their column width (`USAGE_WIDTH`) as today.
- [ ] **Step 2: Run** `node --test tests/bin-lib/engine/holds.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement.** In `holds.js`: factor the row selection in `questionText` into `answerRows(offers, effectOf)` using `effectOf = (w) => (withPr || !WORDS[w].withoutPr ? WORDS[w].withPr : WORDS[w].withoutPr)` and print each `/answer` line from the same rows (`usage.padEnd(USAGE_WIDTH)`, a space, the effect with its original newline). `ask` computes `mark = question.markOf({ accepting: false, heldReasons: desc.extra?.reasons ?? [reason], <the other seven inputs as explicit neutral values: notes 0, readings null, guardedTouched null, screenTouched null, allowedReasons [], changedAfterMerge false, deputyAnswered false> })` (every input explicit because `markOf` throws on `undefined`), builds the block with `usual: null, usualWhy: null, standIn: 'not-handed-over'`, and returns it. `item-state.hold` writes `question: asked.question` onto the `held` event beside `text` (still cut at `HELD_EVENT_MAX`, the block never cut). A question found already posted by marker returns the same block (built from the same desc).
- [ ] **Step 4: Run** `node --test tests/bin-lib/engine/holds.test.js`. Expected: PASS.
- [ ] **Step 5: Caller enumeration.** `git grep -n -e 'holds\.ask' -e 'questionText(' -- plugin/bin tests` lists `item-state.js:249` (the only `holds.ask` caller), `holds.test.js` and `run-item.test.js:148` (builds `holdsMod.questionText({...})` without `mark`: pass-through test must still work; give `questionText` a default for `mark` only if that test needs it, else update that fixture to pass the mark). Run `node --test tests/bin-lib/engine/run-item.test.js tests/bin-lib/engine/merge.test.js tests/bin-lib/engine/review.test.js`; expected PASS (they use `includes`/first-line checks).
- [ ] **Step 6: Commit** `Make every hold say its answers and its mark — comment lines and the question block (#6808)`.

## Task 5: The Accept question — `gather` reads rule 1, the lines and the block

**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/accept.js` (`gather` 142-166, `questionText` 95-131, `askAccept` 172-191; new constant `ACCEPT_RULE`)
- Test: `tests/bin-lib/engine/accept.test.js`
- Test: `tests/bin-lib/engine/accept-fixture.js`

**Interfaces:**
- Consumes: Task 2's module and `acceptVerdict`; Task 3's `cp.screenTouched`.
- Produces: `gather(s, cp, ask)` additionally returns `mark: {needsReading, why}`, `markLine` inputs (`guardedAllowed`, `screenAllowed`) and `question` facts; `ACCEPT_RULE` = `accept, when the change on main is what you asked for; change or take out, with a note, when it is not.`

- [ ] **Step 1: Write the failing tests.** `AC17.1`: `accept.gather(s, cp, n).mark` equals the `markOf` result that the posted comment's `Needs reading:` line and its event block show (build the world with the nearest existing Accept fixture). `AC7.3`: mark no → block `usual: 'accept', usualWhy: null` and comment line `The usual answer: accept.`; mark yes (e.g. `screenTouched` absent in the checkpoint → `screen-not-recorded`) → `usual: null, usualWhy: MARK_TEXT['screen-not-recorded']` and `No usual answer: …`. `AC8.3`: marked yes → `standIn: 'needs-reading'`; marked no → `standIn: 'off'` with `standInText` naming the repo (`claude-tweaks`-style fixture repo `widgets`); the comment carries one `It came to you because {standInText}.` line. `AC9.2`: the four lines sit after the `Guarded files:` line and before the blank line, in order; the existing `the answer block is storyboard 9's` test (accept.test.js:56) passes unchanged, and `questionText` unit test at 113 still sees its first six lines. `AC1.5` unshowable note: one listed inside finding whose text `modelLine` turns to `null` (a text of only references) makes `gather`'s `mark.why` contain `review-note` and the posted `Review:` line say one note was left as is whose text cannot be shown, asserting both lines in one test. `AC4.5` precedence: a checkpoint with `changedAfterMerge: 1` and an events file holding no `planned` event for the item gives `changedAfterMerge === true` and `why` containing `changed-after-merge`, not `history-unread`; the same events with the count absent give `history-unread`. `AC4.2`/`AC1.2` through `gather`: condition 4 is the union (checkpoint `changedAfterMerge` integer above 0, or a `decided` event at `accept · ask` with decision `change` in the item's events), `history-unread` when `itemEvents` holds no `planned` event; condition 5 reads `cp.deputyAnswered != null`; `allowedReasons` is `cp.allowed.reasons` or `[]`. `AC6.3`: block `answers` equal the comment's `/answer` lines (effect from `accepting`, newline in the comment, space in the block), `question.rule === ACCEPT_RULE` and equals what the comment prints for the rule where it prints one (the comment prints no rule line on Accept: assert only the block). `AC10.3`: `noteMax`. `AC15.3`: no model text in the block (use the existing fixture with a reviewer reading and a finding). Restart case: a question found posted by marker still writes the block.
- [ ] **Step 2: Run** `node --test tests/bin-lib/engine/accept.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement.** `gather`: derive `screenTouched` like `guardedTouched` (array → collapsed paths for display is not needed; the mark reads only emptiness), compute `guardedAllowed`/`screenAllowed` from `allowed.reasons` and non-empty lists, `changedAfterMerge` from the two sources under the precedence stated below (`itemEvents` returns the whole list when no `planned` event exists, so detect that case with `events.some((e) => e.kind === 'planned')`; an empty or unreadable log has none), and `mark = question.markOf({ accepting: true, heldReasons: [], notes: notes.length, readings: said ? { instruction, sensitive } : null, … })`. `notes` (the mark's input) counts every finding that is `inside` and `listed`, without the null-text filter that `gather` applies today (fail closed). Keep the shown-note list for the text, but change the Review line so each such finding whose text `modelLine` turns to `null` still appears as a note left as is whose text cannot be shown (for example `1 note left as is: a note whose text cannot be shown`), so the Review line's count and the mark's `notes` never disagree. `changedAfterMerge` precedence: a checkpoint count above 0 gives `true` whatever the events hold (a known change, `changed-after-merge`); otherwise a `decided` event at `accept · ask` with decision `change` gives `true`; otherwise `null` (`history-unread`) only when the count is 0 or absent and the item's events hold no `planned` event; otherwise `false`. `questionText` inserts `question.lines(block, { accepting: true })` right after `guardedLine` and before `''`. `askAccept` builds the block (`rule: ACCEPT_RULE`, rows from `accepting`, `acceptVerdict(mark, repoName)`) from the same `gather` result and passes `question` on the `held` event. Where #6810/#6815 have merged under other names, use the merged names (Check at build).
- [ ] **Step 4: Run** `node --test tests/bin-lib/engine/accept.test.js`. Expected: PASS.
- [ ] **Step 5: Real-writer fixture.** At least one test produces its checkpoint through the real `landStep` (Task 3), not `writeCp`, so `screenTouched: []` flows to a "needs no reading" Accept question end to end (`accept.test.js` `toAccept` already runs Merge for real: assert the clean path gives `Needs reading: no`; the `writeCp` cases give the yes paths).
- [ ] **Step 6: Commit** `Make the Accept question say its mark, its usual answer and why no stand-in answered (#6808)`.

## Task 6: The question asked again, and the note-limit refusal pinned for every question

**Files:**
- Modify: `plugin/bin/lib/engine/take-out.js` (`againText` 47-59, `askAgain` 103-121; new constant `AGAIN_RULE`)
- Test: `tests/bin-lib/engine/accept-take-out.test.js`
- Test: `tests/bin-lib/engine/answers.test.js`
- Test: `tests/bin-lib/engine/accept.test.js`

**Interfaces:**
- Consumes: `question.*`; `AGAIN_RULE` = `change, with a note, to have a build undo it; accept, to leave it in.`
- Produces: asked-again comment lines `Needs reading: yes (not the acceptance question)` and the note-limit line right after the first line and before the first offer line; block with `standIn: 'not-handed-over'`, `usual: null`, rows from `again`.

- [ ] **Step 1: Write the failing tests / re-point the pins.** Re-point the five pins `assert.deepStrictEqual(lines.slice(1, 3), AGAIN_LINES)` to `lines.slice(3, 5)` and add, beside each first one, `assert.deepStrictEqual(lines.slice(1, 3), [needsReadingLine, noteLimitLine])` (`AC9.3`; define the two expected strings once next to `AGAIN_LINES`). `AC6.4`: the block's `answers` equal the posted offer lines; `rule === AGAIN_RULE`. `AC8.4` and `AC3`-style: `standIn: 'not-handed-over'`, no `It came to you because` and no usual-answer line (`AC7.4`). Refusal pins (`AC11.1`-`AC11.3`): `/answer change ` plus a 2,001-code-unit note by an admin gets the refusal reply, changes nothing (checkpoint `question` unchanged, no `decided` event, question stays open) on (a) a held item through `answers.carry` (answers.test.js, mirroring how the nearest existing `carry` test builds its world), (b) an Accept question through `accept.runAccept`, (c) the asked-again question through `accept.runAccept` with `takeOut.step` `red`; and on the same three a 2,000-code-unit note is carried out; plus 1,000 astral characters (`'😀'.repeat(1000)`, 2,000 units) carried out and 1,999 ASCII + one astral (2,001 units) refused. Build the note strings from `NOTE_MAX` (`'a'.repeat(NOTE_MAX)`, `NOTE_MAX + 1`) so no new literal drifts from `process.json`.
- [ ] **Step 2: Run** `node --test tests/bin-lib/engine/accept-take-out.test.js tests/bin-lib/engine/answers.test.js tests/bin-lib/engine/accept.test.js`. Expected: the re-pointed/new asked-again tests FAIL; the refusal pins may already pass (the engine already refuses) — those are pins, so prove each can fail: temporarily change `note.length > NOTE_MAX` in `answers.js:81` to `>= NOTE_MAX + 1000` and see all three refusal tests go red, then restore.
- [ ] **Step 3: Implement.** `againText` takes `mark`/block lines and inserts `question.lines(block, { accepting: false })` after `first` and before `offers`, joined into the one string that `holds.quiet` already wraps; `askAgain` builds the block (rows with `effectOf = (w) => WORDS[w].again`, `mark = markOf({ accepting: false, heldReasons: [], … })` giving `['not-the-acceptance']`) and passes `question` on the `held` event. Compose the lines before `s.scrub` so the text and the block come from the same call.
- [ ] **Step 4: Run** `node --test tests/bin-lib/engine/accept-take-out.test.js tests/bin-lib/engine/answers.test.js tests/bin-lib/engine/accept.test.js`. Expected: PASS.
- [ ] **Step 5: Whole engine suite scoped to the touched area.** Run `node --test tests/bin-lib/engine/*.test.js`, redirected to a file in the session scratchpad, and read the tail; expected: 0 failures. Final proof is PR CI (the whole suite, including `engine-files-doc` and the skill/prose conformance tests).
- [ ] **Step 6: Commit** `Say the note limit on every question and pin its refusal — asked-again block included (#6808)`.

## Task 7 (conditional): the word event's list of what the engine knows

**Files:** whichever file the sibling part "An engine says its version and what it knows" fixed (spec Gotcha); none if it is not on main.

- [ ] **Step 1: Check at build** (`git fetch`, then `git grep -n -i -e 'knows' -e 'capabilities' -- plugin/bin/lib/engine docs/engine-files.md plugin/engine`). If that list exists on main, add the entry "questions carry their answers, the mark and the usual answer" in the form the list uses and extend its test; if not (true in this checkout), write nothing about the word event and say so in the build notes.

## Spec coverage

| Spec item | Task |
|---|---|
| AC1, AC2, AC3, AC4 (mark) | 2 (pure), 5 (through `gather`), 4 (non-accept) |
| AC5 (hold event) | 4 |
| AC6 (rule, answers = comment) | 4, 5, 6 |
| AC7, AC8 (usual, stand-in) | 2, 4, 5, 6 |
| AC9 (line positions, pins) | 4, 5, 6 |
| AC10 (`noteMax`, line text) | 2, 4, 5, 6 |
| AC11 (note refusal) | 6 |
| AC12, AC14, AC13 (validator, kinds, doc test) | 1 |
| AC15 (no model text) | 2, 4, 5 |
| AC16 (`screenTouched`) | 3 |
| AC17 (gather mark equals comment and block) | 5 |
| Deliverable: events example | 1 |
| Deliverable: word event entry | 7 |

## Acceptance-clause coverage (by id)

Clause ids follow the spec's Acceptance Criteria split on sentence ends (`AC{item}.{clause}`); the test names in each task cite the item, and this table maps each clause to the task whose tests assert it.

| Clause | Task |
|---|---|
| AC1.1 | 2 |
| AC1.2 | 2 |
| AC1.3 | 2 |
| AC1.4 | 2 |
| AC2.1 | 2 |
| AC2.2 | 2 |
| AC3.1 | 2 |
| AC3.2 | 2 |
| AC4.1 | 2, 4 |
| AC4.2 | 2, 4 |
| AC4.3 | 2, 4 |
| AC4.4 | 2, 4 |
| AC5.1 | 4 |
| AC5.2 | 4 |
| AC6.1 | 2, 4 |
| AC6.2 | 4 |
| AC6.3 | 4, 5 |
| AC6.4 | 6 |
| AC6.5 | 4 |
| AC6.6 | 4, 5, 6 |
| AC7.1 | 2 |
| AC7.2 | 4 |
| AC7.3 | 5 |
| AC7.4 | 6 |
| AC8.1 | 2 |
| AC8.2 | 4 |
| AC8.3 | 5 |
| AC8.4 | 6 |
| AC9.1 | 2, 4 |
| AC9.2 | 5 |
| AC9.3 | 6 |
| AC9.4 | 5 |
| AC9.5 | 4 |
| AC10.1 | 2 |
| AC10.2 | 4, 5, 6 |
| AC11.1 | 6 |
| AC11.2 | 6 |
| AC11.3 | 6 |
| AC11.4 | 6 |
| AC11.5 | 6 |
| AC11.6 | 6 |
| AC12.1 | 1 |
| AC12.2 | 1 |
| AC13.1 | 1 |
| AC13.2 | 1 |
| AC14.1 | 1 |
| AC15.1 | 2 |
| AC15.2 | 4 |
| AC15.3 | 5 |
| AC16.1 | 3 |
| AC16.2 | 3 |
| AC16.3 | 3 |
| AC16.4 | 3 |
| AC17.1 | 5 |

## Checks run against this plan

- Return-shape widening: `held` event gains an optional field and comments gain lines. Greps of `tests/` for whole-text and `deepStrictEqual` pins found `holds.test.js:47-70`, `accept.test.js:21-65`, and the five `AGAIN_LINES` pins (Task 6). No test asserts `held` events by whole-object `deepStrictEqual` with kind `held` in the engine suites (`git grep -n "kind: 'held'" -- tests` hits only station-events and event-append tests that build their own events). `GUARDED` checkpoint tests at `merge.test.js:663-733` are mirrored, not widened.
- Consumer enumeration: `holds.ask` has one caller (`item-state.js:249`); `holds.questionText` callers are `ask` and tests (`holds.test.js`, `run-item.test.js:148`); `accept.gather` has one caller (`askAccept`); `againText` has one caller (`askAgain`, nine `askAgain` call sites in `take-out.js` all pass through it).
- Behavioral claims: "a question found posted by marker still writes the block" is produced by the block being rebuilt from the same inputs in `ask`/`askAccept`/`askAgain`; "the engine already refuses a note over 2,000" is `answers.js:81-82` (`parseAnswer`), `REPLY.unusable` (hold path) and `REPLY_ACCEPT.noteTooLong` (`accept.js:358`), proven by Task 6's mutation step.
- Source-scan lint: no new `fs` use in `plugin/bin/`. Skill prose is not touched (byte-pin check: no `plugin/skills/**` file changes).
- Waived (verify-then-maybe-change): `Waived plugin/bin/lib/engine/answers.js:44-52 (read only): Task 6 reads NOTE_MAX and DESCRIPTIONS and changes neither`; `Waived plugin/engine/process.json (read only): the material.note value NOTE_MAX is read from`; `Waived plugin/bin/lib/engine/events.js (read only): confirms the log is append-only, Task 5 step 3 reads it through itemEvents`; `Waived AC1.* edge clauses on instruction readings: spec says the instruction reading is not a condition`.
