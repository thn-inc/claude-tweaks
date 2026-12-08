# The stand-in "Clean accepts" Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** At the moment the engine would ask an Accept question, accept for the maintainer under rule 1 of "Clean accepts" when the question's mark says it needs no reading, the stand-in is on for this engine's rule number, and the day's limit is not used up.

**Architecture:** A new module `plugin/bin/lib/engine/stand-in.js` holds the rule, the decision, the day's count and the comment texts. `askAccept` decides first, writes the decision into the checkpoint (`standIn`), then follows a fixed order (comment, label, one move carrying `verdict` and a stand-in `decided` event) through `carryVerdict`, which gains optional `patch` and `event`. The report lists the answers.

**Tech Stack:** Node 18+, `node --test`, CommonJS modules under `plugin/bin/lib/engine/`.

**Spec:** record #6813 (part "The stand-in Clean accepts" of the slice-3 order), materialized at `.claude-tweaks/pipelines/2026-12-08T064704-spec-6813/work/6813-spec.md`

**Re-planned** on 2026-12-08 from the plan reviewed at specify (stored commit 5655221d), against main at 71b71734 after #6806, #6807, #6808, #6809, #6810, #6811 and #6812 merged. The stored plan's decisions stand; its names are now checked against the merged code (section "Merged-code facts").

## Global Constraints

- Rule 1 is a frozen descriptor `{ name: 'clean-accepts', number: 1, answers: 'accept', reads: 'the mark needs no reading', text }`; `text` is screen 8's rule 1 text: `it accepts when review left no note, the reviewer's verdict is "nothing sensitive", no guarded file or screen path was touched or you answered the item's merge yourself, the item was not changed after its merge, and the deputy answered no hold of it.`
- `WHY` order: `error`, `off`, `older-rule`, `needs-reading`, `over-limit`.
- Comment first line: `Accepted for you · {repo} #{n} · by the stand-in "Clean accepts"`; last line (marker): `<!-- engine-accept {repo}#{n} q{ask} clean-accepts -->`. Notice marker: `<!-- engine-notice clean-accepts rule {handed} to {runs} -->`.
- Stand-in comments are found only among comments whose login `pulls.engineMatcher(s.github, s.slug)` accepts; posted text passes `holds.quiet` and `s.scrub` as every posted text does (`plugin/bin/lib/engine/accept.js:20-22`).
- Day = UTC date of an event's `at`; count and limit are per repository and per machine. No model call, no process start: `stand-in.js` must not require `worker.js` or a launcher module.
- `decided.by` becomes the closed add-only list `DECIDED_BY = ['maintainer', 'clean-accepts']`; no new event kind; no line added to `plugin/engine/examples/events.jsonl`.
- A stand-in answers only at Accept, only `accept`; never in `waitingPass`, `askAgain`, or a hold at Build/Test/Review/Merge.
- Code under `plugin/bin/` that touches the filesystem routes path checks through `plugin/bin/lib/path-guard` (no bare `fs.existsSync`/`fs.realpathSync`).
- Governing project skills under `.claude/skills/`; each task's implementer reads the `SKILL.md` of every one that names a file the task touches, before the task, and follows it: `engine-crash-and-signal-tests` (Tasks 4 and 6: kills at each write, how to fake a kill in-process), `engine-github-call-naming` (Tasks 4 and 6: every GitHub call the engine makes is named in the call table; a new call site needs its entry), `engine-output-path-scrubbing` (Tasks 4 and 6: posted text and event text), `station-event-producer-addition` (Tasks 2 and 4: a new event field on an existing kind), `engine-replay-harness` (read only if Task 4 touches a scored file; `askAccept` is not one at plan time), `node-test-output-evidence` (every task: quote raw test output). None conflicts with this plan.

## Review Focus

- Settings flip to `off` between the decision and the move: the pass must still accept (decision is in the checkpoint). Pinned in Task 4 (AC4.1).
- Someone other than the engine typing the stand-in's marker line: never taken for the engine's comment. Task 4 (AC10).
- Two stand-in answers racing through #6806's half-minute read: counted once. Task 4 (AC16).
- A `change` after a stand-in acceptance: `standIn` cleared so the next Accept question decides afresh. Task 5 (AC13).
- A notice comment posted before a crash with no event yet: the next item's `held` names it once. Task 6 (AC9).

## Merged-code facts (checked at 71b71734)

Each name below was read in the merged code; a task that finds one moved re-reads it and follows the code.

- `accept.js` `gather(s, cp, ask)` (`accept.js:159-215`) already works out the mark with `question.markOf` (`:193-201`) and builds the question's block with `question.acceptVerdict(mark, repoName)` (`:202`), which returns `standIn: 'off'` for a clean mark and `'needs-reading'` otherwise (`question.js:96-103`, its comment: "#6813 replaces this branch when it lands"). `gather` returns `mark`, `guardedAllowed`, `screenAllowed`, `block`, `offers` among its fields.
- `askAccept(s, cp)` is `accept.js:221-245`; it finds its question with `pulls.engineMatcher(s.github, s.slug)` and the marker (`:226-228`).
- `carryVerdict(s, cp, { verdict, byLabel, replied, lastAnswer, newest, pick = {} })` is `accept.js:318-341`. Its accept branch computes `past = Math.max(cp.lastAnswer || 0, cp.question.id, lastAnswer || 0, newest || 0)` (`:333`): `cp.question` is `null` on the stand-in path, so that read must tolerate a null question. Its accept move is `mv(s, { question: null, verdict, afterAccept: { until, offers }, takeOut: null, lastAnswer: past }, { ...decidedEvent(ASK, verdict, pick), openUntil: until, openTo: offers })` (`:334`), then `workspace.removeCopy` and `acceptedEnd()`: the checkpoint stays for the window (#6810).
- Sole-site proof for `carryVerdict`, re-run at build: `git grep -n -F "carryVerdict(" -- plugin tests` printed the definition (`accept.js:318`) and two callers (`accept.js:470`, `accept.js:494`); neither passes `patch` or `event`.
- `carryChange` (Accept) is `accept.js:353`; its `tripBack(s, cp, {...})` call is `accept.js:396`; the window's change (`inWindow`) goes through the same call.
- `decidedEvent(where, decision, extra = {})` is `answers.js:208` and sets `by: 'maintainer'`. Every other `by` on a `decided` event is `maintainer` too (`settings.js:327`, `decision: 'set'`).
- `question.js`: `STAND_IN_TEXT` (`:21-25`, codes `needs-reading`, `off`, `not-handed-over`), `standInLine(code, { repoName })` (`:87`, fills only `{repoName}`), `acceptVerdict` (`:96-103`), `markOf` with the nine inputs in `INPUTS` (`:27-28`), `markText` (`:82`).
- `shapes.js`: `STAND_IN_REASONS` (`:272`), `EVENT_VOCABULARY` (`:280`), `FIELD_TYPES` (`:300`, `by: ['string']` at `:305`), a question's `standIn` checked against `STAND_IN_REASONS` (`:470`).
- `checkpoint.js`: `ADDITIVE` (`:50-88`), header key list (`:19-20`), `READ_PHASES` holds `accept` (`:241`); the half-minute read is `answer-read.js` (its engine tests: `tests/bin-lib/engine/answer-read-engine.test.js`).
- `settings.js`: `readSettings(github, slug)` → `{ ok: true, issue, values, from }` or `{ ok: false, why }` (`:153-169`; `issue` is `null` when no settings issue exists); defaults `'clean-accepts': { on: false, rule: null }`, `'clean-accepts-limit': 20` (`:22-23`); `RULE_TEXTS = []` "filled by the stand-in parts" (`:29-30`); `renderText` prints each rule paragraph as `Rule ${r.number} (${r.standIn}): ${r.text}` (`:192`).
- `word.js`: `KNOWS` (`:15`) is the list the `word` event carries; `docs/engine-files.md:89` already fixes this part's entry: `clean-accepts` with `rule`.
- `report.js`: the "accepted without a change" count (`:407-416`), the questions guard (`:422`, counts `held`), the guard rows (`:560-595`), the lane line (`:598`).
- `docs/engine-files.md`: `decided` row (`:69`), the `knows` names (`:83-92`), `Stand-in reasons:` (`:135`), the additive checkpoint keys (`:194`).

## Sibling duties (parts built side by side)

- #6807 ("An engine says its version and what it knows") is on main, so the duty it gives the part built second is this part's: add `{ name: 'clean-accepts', rule: RULE.number }` to `word.js` `KNOWS` (Task 7). `word.js` is outside this record's Key Files; the change is the one the record's Prerequisites assign.
- #6809, #6810, #6811 and #6812 are on main; #6816 may land while this branch is open. Before the merge, bring the branch up to date with main, keep both sides' changes, and put this part's change on top where both changed one function. The report fixture's `events read` line and any count "relative to main" are read against main at that moment.

## Spec gap settled at re-planning

- AC15 says the settings issue's paragraph "starts `Rule 1 of "Clean accepts":`"; #6811 shipped `renderText` printing `Rule 1 (clean-accepts): …`. Reading taken: the storyboard's form (storyboard screen "Engine settings", lines 629 and 633: `Rule 1 of "Clean accepts": …`, `Rule 1 of the deputy: …`). `renderText` prints `Rule {number} of {title}: {text}`, the title from a map in `settings.js`: `'clean-accepts'` → `"Clean accepts"` (with the quotes), `deputy` → `the deputy` (Task 7).

### Task 1: Rule, decision, count and texts (`stand-in.js`)

**Review risk:** high

**Files:**
- Create: `plugin/bin/lib/engine/stand-in.js`
- Test: `tests/bin-lib/engine/stand-in.test.js`

**Interfaces:**
- Produces: `RULE`, `WHY`, `decide({ settings, needsReading, used, rule = RULE })`, `usedToday({ dir, slug, number, now, checkpoints = null, events = null })`, `dayOf(at)`, `answerText({ repoName, number, ask, pr, mergeCommit, markText, facts })`, `markerLine(repoName, number, ask)`, `noticeText({ repoName, handed, runs })`, `noticeMarker(handed, runs)`, `standInEvent(where, { rule, count, comment, text })`.
- Consumes: `checkpoint.itemOf`, the engine's existing readers of `events.jsonl` and checkpoints (read how `report.js` and `loop.js` read them and reuse), `cutAtLine` and `HELD_EVENT_MAX` from `item-state.js`.

- [ ] **Step 1: Write failing tests** in `stand-in.test.js`, each name starting with its clause id:
  - `AC1.1`: `decide({ settings: { on: true, rule: 1, limit: 20 }, needsReading: false, used: 0 })` deepEquals `{ answer: true, rule: 1, count: 1 }`.
  - `AC1.2`: one assertion per why code: `{ unreadable: 'x' }` gives `error`; `on: false` gives `off`; on with rule 2 gives `older-rule` plus `handed: 2, runs: 1`; `needsReading: true` gives `needs-reading`; `used: 20, limit: 20` and `used: 0, limit: 0` give `over-limit`. Order cases: needs-reading at the limit gives `needs-reading`; off at the limit gives `off`.
  - `AC2`: one event at `23:59:59.000Z` the day before, one of another repository, one `by: 'maintainer'`, two of today, one checkpoint without a verdict (`standIn: { answer: true, day: today }`), one checkpoint with a verdict and no `pending`, and the current item's own checkpoint: `usedToday` returns exactly 3. Build the checkpoints through the real checkpoint writer, not hand-written JSON. A further case: a checkpoint with a verdict and a `pending` event by `clean-accepts` counts.
  - `AC1/AC2 helpers`: `dayOf`, `markerLine`, `noticeMarker` literals; `answerText` first and last line; `standInEvent` shape with `text` cut at `HELD_EVENT_MAX`.
  Clauses covered by these tests: AC1.1 AC1.2 AC1.3 AC2.1 AC2.2 AC2.3.
- [ ] **Step 2: Run the new tests to see them fail**

Run: `node --test tests/bin-lib/engine/stand-in.test.js`
Expected: FAIL (module missing)
- [ ] **Step 3: Implement** the exports in `stand-in.js` with the signatures above. `decide` is pure and returns the first matching `WHY` in order; `older-rule` fires when `settings.on` and `settings.rule !== rule.number`. `usedToday` counts per AC2: event rows by `repo`, `by`, `dayOf(at)`, plus checkpoint rows (item repo equals `slug`, number differs, `standIn.answer === true`, `standIn.day` equals the date, and no `verdict` or a `pending` event by `clean-accepts`). `answerText` lines: the title, `  Already on main: pull request #{pr}, merged as {sha7}`, `  Needs reading: no ({markText})`, the question's fact lines, `To overrule within 7 days, as the first line of a comment on this issue:`, `  /answer change <note>`, `  /answer take-out <note>`, the marker.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `Add the Clean accepts rule, decision and day count — stand-in.js (#6813)`.

### Task 2: Shapes, checkpoint key, reasons and the doc

**Files:**
- Modify: `plugin/bin/lib/engine/shapes.js`
- Modify: `plugin/bin/lib/engine/checkpoint.js`
- Modify: `plugin/bin/lib/engine/question.js` (`STAND_IN_TEXT` entries; `standInLine(code, { repoName, handed, runs, limit })` fills every placeholder it is given)
- Modify: `docs/engine-files.md`
- Test: `tests/bin-lib/engine/stand-in-shapes.test.js` (new: the `AC12.1`-`AC12.3` tests for `shapes` and `checkpoint`, and the `standInLine` placeholder test; the existing `shapes.test.js`, `checkpoint.test.js` and `question.test.js` gain only a line each if a count or list they assert changes)
- Test: `tests/bin-lib/engine/question.test.js`
- Test: `tests/bin-lib/engine/shapes.test.js`
- Test: `tests/bin-lib/engine/checkpoint.test.js`
- Test: `tests/bin-lib/engine/engine-files-doc.test.js`

**Interfaces:**
- Produces: exported `shapes.DECIDED_BY`; `EVENT_VOCABULARY.decided = { by: DECIDED_BY }`; optional event fields `rule`, `count`, `comment` (`['integer']`) and `notice` (`['object']`); `error`, `older-rule`, `over-limit` appended to `shapes.STAND_IN_REASONS`; matching `question.STAND_IN_TEXT` entries (`over-limit`: `"Clean accepts" used its {limit} answers for today on this machine`; `error`: `the engine could not read the settings, so "Clean accepts" did not answer`; `older-rule`: `you handed over rule {handed} of "Clean accepts"; this engine runs rule {runs}`); checkpoint `ADDITIVE.standIn` accepting `null`, `{ by, answer: true, rule, day, count, comment? }`, `{ by, answer: false, why, handed?, runs?, limit? }` (`limit` an integer, written only when `why` is `over-limit`).

- [ ] **Step 1: Write failing tests**: `AC12.1` `validateEvent` accepts `decided` with `by: 'clean-accepts', rule: 1, count: 3, comment: 12`; `AC12.2` it rejects `by: 'robot'` and `rule: '1'`; `AC12.3` `readCheckpoint` rejects `standIn: { answer: 'yes' }` and a `why` outside `STAND_IN_REASONS`, accepts `{ by: 'clean-accepts', answer: false, why: 'over-limit', limit: 20 }` and rejects a `limit` of `'20'`; `standInLine('over-limit', { repoName: 'r', limit: 20 })` contains `used its 20 answers`, and `standInLine('older-rule', { repoName: 'r', handed: 1, runs: 2 })` contains `rule 1` and `runs rule 2`; `AC12.4` the doc test gains a `Decided by:` line pinned equal to `DECIDED_BY`, and a go-red case beside the existing ones (near `engine-files-doc.test.js:186`) that removes `clean-accepts` from the line and runs the same assertion function the positive test runs, expecting it to throw.
  Clauses covered by these tests: AC12.1 AC12.2 AC12.3.
- [ ] **Step 2: Run the new tests to see them fail**

Run: `node --test tests/bin-lib/engine/stand-in-shapes.test.js`
Expected: FAIL
- [ ] **Step 3: Implement** shapes, key and texts. In `docs/engine-files.md` add the `Decided by:` line with the sentence "The list only gains values; a reader that meets a `by` it does not know shows the answer under that name.", a paragraph on `rule`/`count`/`comment`/`text` and `notice`, `standIn` in the additive-key list (the stand-in's decision, written before the comment, cleared by a `change` at Accept), the three codes on the `Stand-in reasons:` line, and the `limit` field of a "no" `standIn` on the `standIn` line. Update `checkpoint.js`'s header key list.
- [ ] **Step 4: Run** the three files. Expected: PASS. Then run the return-shape check: `git grep -n -e STAND_IN_REASONS -e notDeepEqual -- tests plugin` and fix any hit that asserts the old list or a count of it.
- [ ] **Step 5: Commit** `Add the stand-in's event fields, checkpoint key and reasons (#6813)`.

### Task 3: `carryVerdict` takes `patch` and `event`

**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/accept.js` (`carryVerdict`, `accept.js:260-274`)
- Test: `tests/bin-lib/engine/accept-carry-verdict.test.js` (new, on `accept-fixture.js`)
- Test: `tests/bin-lib/engine/accept.test.js`

**Interfaces:**
- Produces: `carryVerdict(s, cp, { verdict, byLabel, replied, lastAnswer, newest, pick = {}, patch = {}, event = null })` (`accept.js:318`). `patch` is spread into both verdict moves before their own keys (`question`, `verdict`, `afterAccept`, `takeOut`, `lastAnswer`), so it never overrides them; `event` replaces `decidedEvent(ASK, verdict, pick)` as the base of the move's event, and #6810's `openUntil`/`openTo` are added to whichever base is used; the `past` computation reads `cp.question ? cp.question.id : 0` so a call with no question (the stand-in's) does not throw.
- Sole-site proof: see "Merged-code facts" (definition `accept.js:318`, callers `:470` and `:494`, neither passing `patch` or `event`); re-run the grep at build and record its output in the task report.

- [ ] **Step 1: Write failing test** `carryVerdict patch and event`: on a checkpoint with `question: null`, a call with `verdict: 'accept'`, `patch: { asked: 3, standIn: {...}, verdict: 'x', afterAccept: null }` and a custom `event` writes `asked` and `standIn`, keeps `verdict: 'accept'` and the window's `afterAccept`, and appends the custom event once, carrying `openUntil` and `openTo`. The existing `accept.test.js` and `accept-window.test.js` pass unchanged.
- [ ] **Step 2: Run the new test to see it fail**

Run: `node --test tests/bin-lib/engine/accept-carry-verdict.test.js`
Expected: FAIL
- [ ] **Step 3: Implement** the two optional parameters as described.
- [ ] **Step 4: Run** the whole file. Expected: PASS.
- [ ] **Step 5: Commit** `Let carryVerdict take a caller's patch and event (#6813)`.

### Task 4: Decide and answer in `askAccept`, with crash recovery

**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/accept.js` (`askAccept`, `accept.js:173-196`)
- Test: `tests/bin-lib/engine/accept-stand-in.test.js` (new), built on `tests/bin-lib/engine/accept-fixture.js`; follow `accept.test.js` for shape.

**Interfaces:**
- Seam: `askAccept` takes the rule from `s.standInRule`, defaulting to `RULE` from `stand-in.js`, and passes it to `decide({ ..., rule })`, to the notice text and marker (Task 6) and to `standInEvent`. A test sets `s.standInRule` to a rule copy with another `number` and never mutates the frozen `RULE`.
- The question's reason comes from the decision: `question.acceptVerdict(mark, repoName, standIn = null)` (`question.js:96`) keeps its `usual`/`usualWhy` from the mark, and when given a `standIn` with `answer: false` returns `standIn: standIn.why` and `standInText: standInLine(standIn.why, { repoName, handed, runs, limit })` from the checkpoint's `standIn` (Task 2's `standInLine`); with no `standIn` it returns what it returns today. `gather(s, cp, ask)` passes `cp.standIn || null` to it, so a question composed after a crash shows the reason and limit that decided. At step 1 the decision writes `limit` into `standIn` when `why` is `over-limit`.
- The stand-in comment's fact lines are the ones `questionText` (`accept.js:109`) composes from `gather`'s facts (route, what changed, review, readings, guarded files), without its answer rows and question block; if `questionText` has no seam for that, factor the fact lines into a helper both use, leaving the question's text byte-for-byte as today (the existing `accept.test.js` assertions on question text stay green).
- Consumes: `stand-in.js` (Task 1), `readSettings(s.github, s.slug)` and `values['clean-accepts']` / `values['clean-accepts-limit']` (#6811), `gather(...).mark` and `question.markText` (#6808), `carryVerdict` (Task 3), `put` from `item-state.js`.
- Produces `askAccept` flow: (1) no `standIn` in the checkpoint: read settings (`{ ok: false }` or a throw is `{ unreadable }`), call `gather(s, cp, n)` and take its `mark`; `usedToday`, `decide`, then `put` `standIn` with no event; no `await` between `usedToday` and the `put`. A mark that cannot be worked out never stops the question: `gather` computes the mark through a small helper that catches a throw from `question.markOf` (or from reading the mark's inputs) and returns the fail-closed mark `{ needsReading: true, why: ['not-read'] }`, and `askAccept` treats a missing `mark` or a non-boolean `needsReading` as `needsReading: true`. The ask path (2) calls `gather` again after the `put` so its block carries the decision; with the helper, a mark failure there composes the question as "needs reading" instead of faulting. (2) `answer: false`: ask as today, the question's `standIn` field set to `standIn.why`. (3) `answer: true`: `n = (cp.asked || 0) + 1`, find the marker among `isMine` comments else post (failure is a `SetupFault` at `accept · ask`), then `carryVerdict` with a no-op `replied`, `newest: id` (the stand-in comment's id, so the window that opens reads only comments after the acceptance, as on the maintainer path), `patch: { asked: n, standIn: { ...standIn, comment: id } }` and `event: standInEvent(...)`. On a resume pass with `standIn.answer: true` already recorded, step 1 never runs again: a comment found by its marker gives the event its own body as `text` (as `askAccept` does with a found question, `accept.js:233`); when no comment is found and composing it fails, or the mark now reads "needs reading", the comment is still composed from what `gather` gives (the decision stands, the comment's `Needs reading:` line shows the mark's text as read) and a throw while composing is a `SetupFault` at `accept · ask` that keeps `standIn` for the next pass. `runAccept` needs no new branch.

- [ ] **Step 1: Write failing tests**, each name starting with its clause id:
  - `AC6.3` (crash case): 20 used of 20, kill after the decision `put` and before the question's move, then the settings' limit changes to 30: the next pass asks with `standIn.limit` still 20 in the checkpoint and the question text naming 20, not 30.
  - `AC3`: one pass posts exactly one comment (first and last lines per Global Constraints); no `held` event; exactly one `decided` with `station: 'accept', decision: 'accept', by: 'clean-accepts', rule: 1, count: 1, comment: <id>` (assert only those fields); `accept:approved` on; `accept:pending` never on; checkpoint `verdict: 'accept'`; no `Accepted. #{n} is done.` reply.
  - `AC4.1`: `postComment` failing gives a setup fault, `standIn` written (`answer: true`, `day`, `count`), no label, no event; then with settings `off` the next pass still accepts and posts one comment. `AC4.2`: kill after post before label: the next pass finds the comment by marker, posts none, labels, one `decided`. `AC4.3`: kill after label before move: no comment, label again, one `decided` with the recorded `count`. `AC4.4`: kill inside the move after the checkpoint with `pending`: `replayPending` appends once, the next pass posts nothing and appends nothing. `AC4.5`: `usedToday` for the next item counts the answer once at each crash point.
  - `AC5`: off gives one `held` at Accept, `accept:pending` on, `question.standIn === 'off'`, checkpoint `standIn: { by: 'clean-accepts', answer: false, why: 'off' }`; after switching to `on rule 1` the same item is never accepted and gets no stand-in comment. A case: an item whose checkpoint already has `question` is never accepted by the stand-in after switch-on.
  - `AC6`: 20 used of 20: asked, `over-limit` in the checkpoint and the `held` event's `question.standIn`; with 19 used, two marked items in sequence: the first accepted with `count: 20`, the second asked `over-limit`.
  - `AC7`: `gather` throwing, no `mark`, and a non-boolean `needsReading` each give asked with `why: 'needs-reading'`; `readSettings` returning `{ ok: false, why }` and throwing each give asked with `error` and no notice comment. One case per guard.
  - `AC10`: the marker line in a comment by a login other than the engine's, with `standIn.answer: true`: the pass posts the engine's own comment and records its id in `decided`.
  - `AC7` (every call): a `markOf` stub that throws on every call, not only the first: the item is asked (one `held` event, `standIn.why === 'needs-reading'`), never a setup fault.
  - `AC3` (window floor): an admin's `/answer change` comment posted before the stand-in's comment is not carried out by the window that the acceptance opens; the checkpoint's `lastAnswer` is at least the stand-in comment's id.
  - `AC4` (found body, compose fault): on a resume with `standIn.answer: true` and the comment found by its marker, the `decided` event's `text` is the found comment's body; with no comment found and the comment's composition throwing, the pass ends in a setup fault with `standIn` unchanged, and the next pass (composition fixed) accepts without deciding again.
  - `AC16`: stand-in on, worker running for item A, #6806's half-minute read carries out `/answer merge` on B, B reaches Accept inside that read marked "needs no reading": one `standIn`, one comment, one `decided` for B; when B is picked later nothing is decided or posted again; `usedToday` counts B once during and after the read.
  Clauses covered by these tests: AC3.1 AC3.2 AC3.3 AC3.4 AC3.5 AC3.6 AC3.7 AC4.1 AC4.2 AC4.3 AC4.4 AC4.5 AC4.6 AC5.1 AC5.2 AC6.1 AC6.2 AC7.1 AC7.2 AC10.1 AC16.1 AC16.2 AC16.3 AC16.4.
- [ ] **Step 1b: Stop check for AC16.** The `AC16` test needs #6806's half-minute read (`READ_PHASES` containing `accept`). If it is not on the branch, stop and report NEEDS_CONTEXT instead of stubbing it.
- [ ] **Step 2: Run the new tests to see them fail**

Run: `node --test tests/bin-lib/engine/accept-stand-in.test.js`
Expected: FAIL
- [ ] **Step 3: Implement** the flow above; keep today's question path unchanged for the `answer: false` branch apart from the `standIn` field.
- [ ] **Step 4: Run** the new file and `accept.test.js`. Expected: PASS. Then mutate once each and confirm red: remove the "`standIn` already set" skip (AC4.1 red), remove the engine-login filter (AC10 red); restore.
- Proof(auth): the stand-in answers only when the newest admin-typed unedited `/set clean-accepts on rule {n}` line read by #6811's reader names this engine's rule, never when the mark needs reading or the mark or settings are unreadable, and finds its comment only under the engine's login; proven by the AC5, AC7, AC9, AC10 and AC14 tests.
- [ ] **Step 5: Commit** `Decide and answer Accept questions for the maintainer under rule 1 (#6813)`.

### Task 5: A `change` at Accept clears `standIn`, and overrule check

**Files:**
- Modify: `plugin/bin/lib/engine/accept.js` (`carryChange`'s `tripBack` patch, `accept.js:396`)
- Test: `tests/bin-lib/engine/accept-stand-in.test.js`

- [ ] **Step 1: Write failing tests**: `AC13`: after a `change` answer at Accept on an item whose checkpoint holds `standIn`, the trip-back checkpoint has `standIn: null`. `AC14`: after a stand-in acceptance, an admin's `/answer change <note>` and, separately, `/answer take-out <note>` inside the window (before `afterAccept.until`) are carried out through #6810's paths, and the events hold the stand-in's `decided` followed by exactly one `decided` by `maintainer` with decision `change` or `take-out`.
  Clauses covered by these tests: AC13.1 AC14.1 AC14.2.
- [ ] **Step 2: Run the new tests to see them fail**

Run: `node --test tests/bin-lib/engine/accept-stand-in.test.js`
Expected: FAIL (AC13)
- [ ] **Step 3: Implement** `standIn: null` in the `patch` of `carryChange`'s `tripBack` call.
- [ ] **Step 4: Run** the file. Expected: PASS. AC14 depends on #6810; if it is not merged, stop and report NEEDS_CONTEXT instead of stubbing it.
- [ ] **Step 5: Commit** `Clear the stand-in's decision on a change at Accept (#6813)`.

### Task 6: The notice on the "Engine settings" issue

**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/stand-in.js` (a notice-writing helper over `noticeText`/`noticeMarker`)
- Modify: `plugin/bin/lib/engine/accept.js` (call in `askAccept` step 1)
- Test: `tests/bin-lib/engine/accept-stand-in.test.js`

**Interfaces:**
- Produces: when `decide` returns `older-rule`, look among engine-login comments on `readSettings`'s `issue` for `noticeMarker(handed, runs)` and post only if absent; the `held` event carries `notice: { standIn: 'clean-accepts', handed, runs, comment }` when this pass posted it, or found it and no event in `events.jsonl` names that comment id; a failed notice post is said once in the engine's log and does not stop the question; no notice when settings are unreadable or have no issue. The rule number comes from Task 4's `s.standInRule` seam, so the test sets it to a rule copy with `number: 2` and never mutates the frozen `RULE`.

- [ ] **Step 1: Write failing tests**: `AC9`: settings `on rule 1`, engine rule 2 (`s.standInRule`): the first marked item posts exactly one comment on the settings issue ending in `<!-- engine-notice clean-accepts rule 1 to 2 -->`, its `held` carries `notice` and `question.standIn: 'older-rule'`; a second item posts no notice and its `held` has no `notice`. A crash case: notice posted, no event yet, the next item's `held` names it once.
  Clauses covered by these tests: AC9.1 AC9.2.
- [ ] **Step 2: Run the new tests to see them fail**

Run: `node --test tests/bin-lib/engine/accept-stand-in.test.js`
Expected: FAIL
- [ ] **Step 3: Implement.** Notice text: `"Clean accepts" is off in {repo}: you handed over rule {handed}; this engine runs rule {runs}.`, then `Rule {runs}: {RULE.text}`, then `To switch it on: /set clean-accepts on rule {runs}`, then the marker.
- [ ] **Step 4: Run** the file. Expected: PASS.
- [ ] **Step 5: Commit** `Tell the maintainer once when he handed over another rule number (#6813)`.

### Task 7: Rule pin and the rule text in the settings issue

**Files:**
- Modify: `plugin/bin/lib/engine/settings.js` (`RULE_TEXTS` gains `{ standIn: 'clean-accepts', number: RULE.number, text: RULE.text }`, taken from `stand-in.js`; `renderText`'s paragraph becomes `Rule {number} of {title}: {text}` with the title map in "Spec gap settled at re-planning"; check for a require cycle: `stand-in.js` must not require `settings.js`)
- Modify: `plugin/bin/lib/engine/word.js` (`KNOWS` gains `{ name: 'clean-accepts', rule: RULE.number }`, the #6807 duty)
- Test: `tests/bin-lib/engine/stand-in-rule.test.js` (new)
- Test: `tests/bin-lib/engine/settings.test.js` (extend; update any assertion on the old `Rule 1 (…):` paragraph form)
- Test: `tests/bin-lib/engine/word.test.js` (extend; update any assertion on the `KNOWS` list or its count)

- [ ] **Step 1: Write failing tests**: `AC15.1`: `settings.renderText` over the shipped `RULE_TEXTS` prints a paragraph starting `Rule 1 of "Clean accepts":` that holds `RULE.text`; a `deputy` entry renders `Rule 1 of the deputy:`. `word.KNOWS` holds `{ name: 'clean-accepts', rule: 1 }`, and a `word` event carrying it passes `shapes.validateEvent`. `AC8`: in `stand-in-rule.test.js` one pin function asserts the frozen `RULE` descriptor (number and exact text), the decision table of `decide`, the Accept rows of #6808's `markOf` (all nine inputs `accepting, heldReasons, notes, readings, guardedTouched, screenTouched, allowedReasons, changedAfterMerge, deputyAnswered`, one row per condition), and the notice marker string, all keyed by rule number so a new rule adds a new entry beside the old. Four go-red cases call that same function against: a `RULE` copy with one character of `text` changed and the same number; a `decide` returning `answer: true` for `needsReading: true`; a `markOf` returning `needsReading: false` for an Accept question with an open review note; a notice marker one character different. Each expects a throw.
  Clauses covered by these tests: AC8.1 AC8.2 AC8.3 AC8.4 AC15.1.
- [ ] **Step 2: Run the new tests to see them fail**

Run: `node --test tests/bin-lib/engine/stand-in-rule.test.js`
Expected: FAIL (module missing; the settings and word cases are added to their existing files and fail there until Step 3)
- [ ] **Step 3: Implement** the `RULE_TEXTS` entry, the paragraph form and the `KNOWS` entry. Grep `git grep -n -e "Rule 1 (" -e "(clean-accepts):" -- plugin tests docs` and update every hit that pins the old paragraph form.
- [ ] **Step 4: Run** `node --test tests/bin-lib/engine/stand-in-rule.test.js tests/bin-lib/engine/settings.test.js tests/bin-lib/engine/word.test.js`. Expected: PASS.
- [ ] **Step 5: Commit** `Pin rule 1 of Clean accepts to its number, show its text and say it in the word event (#6813)`.

### Task 8: The engine report

**Files:**
- Modify: `plugin/bin/lib/engine/report.js` (`standInAnswers(events, now)`, the block in `render`, the "accepted without a change" count at `report.js:407-416`)
- Test: `tests/bin-lib/engine/report-stand-in.test.js` (new: the `AC11` tests)
- Test: `tests/bin-lib/engine/report.test.js` (only if an existing assertion shifts with the new block)
- Modify: `tests/bin-lib/engine/fixtures/report-expected.txt`

**Interfaces:**
- Produces: `standInAnswers(events, now)` returns the `decided` events with `by !== 'maintainer'` from the last 7 days, newest first. `render` prints, after the last guard row (`report.js:592-595`) and its blank line, and before the lane line (`report.js:598`): `answered for you · last 7 days`, then `  "Clean accepts", rule 1: N answers` and one line per answer (`{YYYY-MM-DD HH:MM}  {repo name} #{n}  accept · answer {count} of the day`), or `  "Clean accepts": none`. The guard "accepted without a change" counts only items whose Accept `decided` has `by: 'maintainer'`. The questions guard (`report.js:420`, counts `held`) is unchanged.
- Consumer classification: run `git grep -n -e "'decided'" -- plugin/bin/lib/engine` and record each hit as maintainer-only or any-giver in the task notes; a hit that ends a question for any giver stays as it is.

- [ ] **Step 1: Write failing tests**: `AC11`: two merged items, one accepted by the maintainer after a `held` and one by the stand-in, give 0.5 questions per merged item (two maintainer acceptances give 1); the "accepted without a change" guard reads `1 of 1 answered`; the block lists one line per answer in the window and `"Clean accepts": none` when empty; an answer 8 days old is omitted. Update `fixtures/report-expected.txt`. Run the finished reader once against `plugin/engine/examples/events.jsonl` (read only), record the printed block, and reconcile its answer count with `jq -c 'select(.kind=="decided" and .by!="maintainer")' plugin/engine/examples/events.jsonl | wc -l`.
  Clauses covered by these tests: AC11.1 AC11.2 AC11.3.
- [ ] **Step 2: Run the new tests to see them fail**

Run: `node --test tests/bin-lib/engine/report-stand-in.test.js`
Expected: FAIL
- [ ] **Step 3: Implement** the three report changes.
- [ ] **Step 4: Run** the file. Expected: PASS.
- [ ] **Step 5: Commit** `List the stand-in's answers in the engine report (#6813)`.

## Final verification

- [ ] Run each touched suite on its own (`stand-in`, `stand-in-rule`, `accept-stand-in`, `accept`, `shapes`, `checkpoint`, `engine-files-doc`, `report`, `settings`), output redirected to a file, and quote the raw output. The whole-suite verdict is PR CI, including its Windows leg for path-asserting tests; do not run a local `--full`.
- [ ] `node plugin/bin/plan-audit.js {this plan} --spec {spec file}` reports no `checkE.uncovered` or `checkF.unlisted`; add `Waived AC{item}.{clause}: {reason}` lines for any it lists.

## Spec-coverage map

| Spec item | Task |
|---|---|
| Stand-in module; AC1, AC2 | 1 |
| Shapes, checkpoint key, reasons, doc; AC12 | 2 |
| `carryVerdict` `patch` and `event` | 3 |
| Decide before ask, fixed order, crash recovery; AC3-AC7, AC10, AC16 | 4 |
| `change` clears `standIn`; AC13, AC14 | 5 |
| Notice; AC9 | 6 |
| Rule pin, `RULE_TEXTS`; AC8, AC15 | 7 |
| Report and guard; AC11 | 8 |

Clause ids by task (every clause of the spec's criteria):
- Task 1: AC1.1 AC1.2 AC1.3 AC2.1 AC2.2 AC2.3
- Task 2: AC12.1 AC12.2 AC12.3
- Task 4: AC3.1 AC3.2 AC3.3 AC3.4 AC3.5 AC3.6 AC3.7 AC4.1 AC4.2 AC4.3 AC4.4 AC4.5 AC4.6 AC5.1 AC5.2 AC6.1 AC6.2 AC7.1 AC7.2 AC10.1 AC16.1 AC16.2 AC16.3 AC16.4
- Task 5: AC13.1 AC14.1 AC14.2
- Task 6: AC9.1 AC9.2
- Task 7: AC8.1 AC8.2 AC8.3 AC8.4 AC15.1
- Task 8: AC11.1 AC11.2 AC11.3

Waived plugin/engine/examples/events.jsonl: read only, Task 8 Step 1 runs the reader against it and no line is added (spec Gotchas).

## Stated risks

- Tasks 4-8 depend on #6808, #6810 and #6811 being merged; their names are unverified against code until then (see Prerequisites). A stated risk, not a downgraded verification task.
- The claim that the count stays serialized is produced by `askAccept` having no `await` between `usedToday` and the `put`; AC16 and a read of that span cover it.
