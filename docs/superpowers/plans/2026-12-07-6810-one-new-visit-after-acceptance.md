# One New Visit After an Acceptance Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An engine item gets exactly one change after its merge, and an accepted item stays open to Change and Take out for 7 days, whoever accepted it.

**Architecture:** Two additive checkpoint keys carry everything: `changedAfterMerge` (count, raised in the trip-back write) and `afterAccept` (`{until, offers}`, the 7-day window the verdict's move opens). `plugin/bin/lib/engine/accept.js` gains a window pass and a closing pass inside `runAccept`; a change goes through the existing `carryChange`, a take-out through the existing `cutRevert`. No new event kind; `decided` gains two optional fields.

**Tech Stack:** Node 18+, CommonJS, `node --test`.

**Spec:** record #6810 (the spec body is the brief for this plan; its criteria are cited below as `AC{n}`).

## Global Constraints

- Window length: `OPEN_MS = 7 * 24 * 60 * 60 * 1000`; `until` is `s.now()` plus `OPEN_MS`, stored as an ISO string (`toISOString()`).
- Changed-once line, verbatim: `Changed once after its merge. A further change is a new item.`
- Reply `REPLY_ACCEPT.changedOnce(takes)`: `This item was changed once after its merge. A further change is a new item. {takes}` where `takes` is `takesLine(offers)`.
- Reply `REPLY_ACCEPT.windowClosed(until)`: `Change and Take out were open until {date}. A further change is a new item.`
- `REPLY_ACCEPT.accepted` stays word for word (`interruptedCarry` finds a carried answer by its text).
- Every reply goes through `replier` under key `c{id}`; `lastAnswer` moves in the same write as the outcome.
- `FIELD_TYPES` may gain fields, never change a type (`tests/bin-lib/engine/release-compat.test.js`). New checkpoint keys are additive and optional (expand-contract: an older engine ignores them).
- Window-pass result when it reads no answer: `{ end: 'accepted', reason: 'accept', text: 'accepted: the item is done' }`, never `held`.
- A late answer is judged by the comment's `createdAt` against `afterAccept.until`; strictly before is on time.
- No second GitHub read (labels, timeline) in the window pass: one comment read per cycle.
- Source-scan lint: add no `fs.*` calls under `plugin/bin/` (path-guard scan); this plan needs none. No GitHub call is added, so no `CALL_PERMISSIONS` row (`engine-github-call-naming`): the window reuses `pulls.removeLabel`, `pulls.reopenIssue`, `replier` and claim calls already named.
- Governing project skills (`.claude/skills/`), quoted for the files this plan edits:
  - `engine-crash-and-signal-tests`: "A new move goes through `mv`, never a checkpoint write followed by its own event append."
  - `engine-crash-and-signal-tests`: "So a second reply the engine owes the same comment after a kill takes its own key, or the dedup swallows it ... The kill test for such a window asserts both replies, not only the first."
  - `engine-crash-and-signal-tests`: "Add one kill test per step that asserts each effect happened exactly once." (multi-step remote sequences, `take-out.js`)
  - `engine-crash-and-signal-tests`: "Ask `await stopped(signal)` ... before each phase, before each launch, and before anything is called a fault of the setup."
  - `engine-output-path-scrubbing`: "Text filed on GitHub also passes through the driver's `neutralize` ... Reuse it." Both new replies carry only the engine's own words and a date, no model text; `replier` scrubs with `s.scrub`.
  - `engine-github-call-naming`: the "no file of the engine compares an actor with the engine's login by itself" test fails on `=== me` and similar. Use `engineOf` / `mine(c.login)` only.

## Review Focus

1. A late `/answer` from a non-admin or with an unknown word at the closing pass: gets `windowClosed` once, never carried out (AC10).
2. A comment created at exactly `until`: late (AC10 boundary).
3. A kill between the verdict's move and the working copy's removal, and between the `windowClosed` reply and the folder's removal (AC17, AC10 kill test).
4. A pre-window checkpoint (`verdict: 'accept'`, no `afterAccept`) left by an older engine: folder removed, no reply or event (AC11).
5. A count of 2 from a red take-out's change behaves as 1 (AC14).

---

## Probed premises

The spec carries no "ASSUMPTION — verify at build" bullet. Its Gotchas "If that test fails, the fix is in `nextItem` / `siblings`" sentences are verify-then-maybe-change items: Task 5 owns them and lists `plugin/bin/engine.js` and `plugin/bin/lib/engine/admit.js` as `Modify (only if its test is red)`.

Facts read from the checkout and relied on by the tasks:
- `ACCEPT_OFFERS` is at `plugin/bin/lib/engine/accept.js:42`; `questionText` builds `answerLines` from it; `askAccept` records `offers: [...ACCEPT_OFFERS]`.
- `carryChange` reads `cp.question.offers` for `takes` and passes `resetTrips: true` and `patch: {..., lastAnswer: id, takeOut: null}` to `tripBack` (`plugin/bin/lib/engine/run-item.js`), whose `mv` merges `patch` into the same write as the `sent-back` event.
- `runAccept` today: `cp.verdict` then `finish`; `cp.takeOut` red then `redRevertMerged`; `cp.takeOut` other then `takeOutStep`; no question then `askAccept`; else `waitingPass`.
- `readComment` returns `unusable` for an admin's unedited `/answer change` when `change` is not in `offers` (`parseAnswer` checks `offers.includes(word)` after `isWord`); `not-admin`, `unreadable` and `edited` come first. `parseAnswer(body, offers).kind === 'none'` is independent of `offers`: it is the "is this an /answer comment" test for the closing pass.
- `checkpoint.js`: `atAccept` and `waitsForYou` already exclude a checkpoint with `verdict`; the `question` check allows `offers` `['accept','take-out']`.
- `status.js`'s loop already skips `reviewed: true` items not at a Merge step, but only through that coincidence; Task 1 adds the explicit guard.
- `answers.parseAnswer` has about 40 `deepStrictEqual` assertions in `tests/bin-lib/engine/answers.test.js`: do NOT widen its return shape. Detect the "change not offered" case in `accept.js` instead (Task 2).

Sole-site and reader greps to run in Task 1 Step 1 and record in the build's AC-evidence entry:
- `grep -rnE "\.verdict\b|verdict:" plugin/bin/engine.js plugin/bin/lib/engine` : readers of the checkpoint's `verdict` are `accept.js`, `checkpoint.js` (`atAccept`) and `status.js:258` (`takingOut && !verdict`). All pick-one; no change beyond Task 1's guard.
- `grep -rnE "readItems|readAll\(" plugin/bin` : `check.js`, `pause.js` (two loops), `status.js`, `accept.js` (`pendingAccepts`). `pause.js`'s `answersWaiting` skips a checkpoint with no `question`; `check.js` only collects item names. No change.
- `grep -rn "carryChange(" plugin/bin` : `waitingPass` is the one caller today; the window pass adds the second.

## File Structure

| File | Responsibility |
|---|---|
| `plugin/bin/lib/engine/checkpoint.js` | `ADDITIVE` gains `changedAfterMerge`, `afterAccept`; header list updated |
| `plugin/bin/lib/engine/shapes.js` | `FIELD_TYPES.event` gains `openUntil` (string), `openTo` (array) |
| `plugin/bin/lib/engine/status.js` | explicit skip of a windowed item |
| `plugin/bin/lib/engine/accept.js` | offers by count, changed-once line and reply, window opening, window and closing passes |
| `plugin/bin/lib/engine/take-out.js` | `cutRevert`'s `takeOut` write and `askAgain`'s move clear `verdict` and `afterAccept` |
| `docs/engine-files.md` | the two checkpoint keys and two `decided` fields (pinned by `engine-files-doc.test.js`) |

Built beside other parts that touch `docs/engine-files.md`, `accept.js`, `shapes.js`, `take-out.js` and their tests (the spec's Prerequisites): whichever part builds second updates from main, keeps both sides, and puts its own change on top where one function changed twice.

---

### Task 1: Checkpoint keys, event fields, status guard, doc

**Files:**
- Modify: `plugin/bin/lib/engine/checkpoint.js` (`ADDITIVE`, header comment)
- Modify: `plugin/bin/lib/engine/shapes.js` (`FIELD_TYPES.event`)
- Modify: `plugin/bin/lib/engine/status.js` (the `for (const cp of cps)` loop)
- Modify: `docs/engine-files.md` (checkpoint paragraph; `decided` row under Event kinds)
- Test: `tests/bin-lib/engine/checkpoint.test.js`
- Test: `tests/bin-lib/engine/shapes.test.js`
- Test: `tests/bin-lib/engine/status.test.js`
- Waived `tests/bin-lib/engine/engine-files-doc.test.js`: Step 5 runs it unchanged; it pins `docs/engine-files.md` to `shapes.js`, so it goes red if the doc edit and the `FIELD_TYPES` edit disagree.
- Waived `tests/bin-lib/engine/release-compat.test.js`: Step 5 runs it unchanged; it proves `FIELD_TYPES` only gained fields.

**Interfaces:**
- Produces: checkpoint keys `changedAfterMerge` (non-negative integer, absent = 0) and `afterAccept` (`null` or `{ until: string, offers: string[] }`); `decided` event optional fields `openUntil` (string), `openTo` (array).

- [ ] **Step 1: Record the reader and widening greps** (commands in "Probed premises"). Also grep `tests/` for hard-coded key lists or counts over `ADDITIVE` and `FIELD_TYPES` (return-shape widening check): `tests/bin-lib/engine/checkpoint.test.js:64` round-trips additive keys; `release-compat.test.js` compares `FIELD_TYPES`. List hits in the build's AC-evidence entry.
- [ ] **Step 2: Write failing tests**
  - `checkpoint.test.js`, one test per line, each refusal naming the key, so deleting any one check turns exactly one red:
    - `AC13.1: round-trips changedAfterMerge 2 and afterAccept` (`{ until: '2026-12-14T10:00:00.000Z', offers: ['take-out'] }`)
    - `AC13.2: refuses changedAfterMerge: -1`
    - `AC13.3: refuses afterAccept with until: 5`
    - `AC13.4: refuses afterAccept with until: 'not a time'`
    - `AC13.5: refuses afterAccept with offers: []` (until `'2026-12-14T10:00:00.000Z'`)
    - `AC13.6: refuses afterAccept with offers: ['accept']`
    - `AC13.7: refuses afterAccept with offers: ['take-out', 'take-out']`
  - `shapes.test.js`: `AC13.8: validateEvent accepts a decided event with openUntil as a string and openTo as an array, and refuses openUntil: 5`.
  - `status.test.js`: `AC12.1: an item with verdict accept and a future afterAccept prints no row under working or waiting on you`, with `reviewed: false` and `held: null` so only the new guard, not the `reviewed` skip, keeps it out; `AC12.2: checkpoint.waitsForYou(cp) is false for it`.
- [ ] **Step 3: Run** `node --test tests/bin-lib/engine/checkpoint.test.js tests/bin-lib/engine/shapes.test.js tests/bin-lib/engine/status.test.js`. Expected: the new tests FAIL.
- [ ] **Step 4: Implement.** `ADDITIVE.changedAfterMerge = [isCount, 'a non-negative integer']`. `ADDITIVE.afterAccept = [orNull(v => isObject(v) && isStr(v.until) && Number.isFinite(Date.parse(v.until)) && Array.isArray(v.offers) && v.offers.length > 0 && new Set(v.offers).size === v.offers.length && v.offers.every(o => o === 'change' || o === 'take-out')), description naming each rule]`. Add both to the header's additive list. `FIELD_TYPES.event.openUntil = ['string']`, `.openTo = ['array']` (types are new, none changed). In `status.js`, first statement of the loop body after `name`: `if (cp.verdict === 'accept' && cp.afterAccept) continue;`. In `docs/engine-files.md`, add the two checkpoint keys (wording of the spec's Data / API Surface tables) and the optional `openUntil`, `openTo` to the `decided` row.
- [ ] **Step 5: Run** the three suites plus `node --test tests/bin-lib/engine/engine-files-doc.test.js tests/bin-lib/engine/release-compat.test.js`. Expected: PASS. Go-red proof: remove the `Date.parse` clause and confirm only `AC13.4` fails; remove the `status.js` guard and confirm `AC12.1` fails.
- [ ] **Step 6: Commit** `Add the window's checkpoint keys and decided fields — changedAfterMerge, afterAccept (#6810)`.

### Task 2: The count and the Accept question's offers

**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/accept.js` (`questionText`, `askAccept`, `carryChange`, `waitingPass`, `REPLY_ACCEPT`)
- Test: `tests/bin-lib/engine/accept.test.js`
- Test: `tests/bin-lib/engine/accept-take-out.test.js`
- Waived `plugin/bin/lib/engine/answers.js`: read only (`parseAnswer`, `readComment`, `takesLine`, `replier`); the plan deliberately does not widen `parseAnswer`'s return shape (about 40 `deepStrictEqual` assertions in `tests/bin-lib/engine/answers.test.js` pin it), and Step 3's `changeNotOffered` reads the comment body in `accept.js` instead.

**Interfaces:**
- Produces: `questionText({ ..., offers = ACCEPT_OFFERS, changedOnce = false })`; `REPLY_ACCEPT.changedOnce(takes: string): string`; `carryChange(s, cp, { id, self, note, tripBack, materialOf, replied, refuse, offers, inWindow })` where `offers` replaces `cp.question.offers` and `inWindow` (boolean) also takes `accept:approved` off and clears `verdict` and `afterAccept` in the trip-back patch.
- Internal helper `changeNotOffered(c, offers): boolean`: `!offers.includes('change')` and the comment's first line (leading whitespace removed) matches `/^\/answer\s+change(\s|$)/`. Used only after `readComment` returned `unusable`, so the author and edit checks have already passed.

- [ ] **Step 1: Failing tests** (`accept-fixture.js`)
  - `AC1.1`: `/answer change fix it` at the question of an item with no key writes `changedAfterMerge: 1` in the same checkpoint write as the trip back.
  - `AC1.2`: that change writes one `sent-back` (reason `change`) and one `decided` (decision `change`).
  - `AC2.1`: the next question records `question.offers` deep-equal `['accept','take-out']`.
  - `AC2.2`: its text holds `/answer accept` and `/answer take-out <note>`, no `/answer change`, and the changed-once line above `Your verdict, as the first line of a comment on this issue:`.
  - `AC3.1`: the existing answer-block test (`accept.test.js:56`) passes unchanged.
  - `AC4.1`: an admin's `/answer change fix it` to the `AC2.1` question gets exactly one reply containing `A further change is a new item.` and `This question takes: /answer accept, /answer take-out <note>.`
  - `AC4.2`: that comment writes no `sent-back` and no `decided`, leaves `question` as it was, and moves `lastAnswer` to its id.
  - `AC8.3` (question half): at count 1 a non-admin's `/answer change` gets `REPLY.notAdmin`, and an admin's edited one gets `REPLY.edited(takes)`.
  - `AC8.4` (question half): only an admin's unedited `/answer change` gets the changed-once reply (assert the two refusals above carry no changed-once text).
  - In `accept-take-out.test.js`: `AC14.1`: a red take-out's question on an item at count 1 still records `['change','accept']`. `AC14.2`: a change carried out from it closes the revert PR and deletes its branch before the trip back, and raises `changedAfterMerge` to 2. `AC14.3` (question half): at count 2 the next Accept question offers `['accept','take-out']` with the changed-once line, and `/answer change` gets the changed-once reply.
- [ ] **Step 2: Run** `node --test tests/bin-lib/engine/accept.test.js tests/bin-lib/engine/accept-take-out.test.js`. Expected: the new tests FAIL.
- [ ] **Step 3: Implement.**
  - `questionText` takes `offers` and `changedOnce`; `answerLines` from `offers`; when `changedOnce`, the changed-once line goes immediately before the `Your verdict, ...` line. At count 0 the output equals today's text byte for byte.
  - `askAccept`: `offers = (cp.changedAfterMerge || 0) >= 1 ? ['accept','take-out'] : [...ACCEPT_OFFERS]`; pass `offers` and `changedOnce` into `questionText` beside `gather(...)`'s object, and record the same `offers` in `question`.
  - `carryChange`: use the `offers` argument for `takes`; the `tripBack` patch gains `changedAfterMerge: (cp.changedAfterMerge || 0) + 1`, and with `inWindow`, `verdict: null, afterAccept: null`; with `inWindow`, after the `ACCEPT_PENDING` removal also remove `ACCEPT_APPROVED` (`SetupFault` at `ASK` on failure, as the pending one). `waitingPass` passes `offers: cp.question.offers, inWindow: false`.
  - `REPLY_ACCEPT.changedOnce`; in `waitingPass`'s `unusable` branch, before the generic reply: when `changeNotOffered(c, offers)` and the on-disk `changedAfterMerge` is 1 or more, `reply('c' + c.id, REPLY_ACCEPT.changedOnce(takesLine(offers)))`.
- [ ] **Step 4: Run** both suites. Expected: PASS. Go-red: make offers always `ACCEPT_OFFERS` (`AC2.1` red); drop the count from the patch (`AC1.1` red); drop the `changeNotOffered` branch (`AC4.1` red, the generic reply lacks the changed-once text).
- [ ] **Step 5: Commit** `Count a change after the merge and offer Accept and Take out after it (#6810)`.

### Task 3: Open the window at acceptance

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/accept.js` (`carryVerdict`, `runAccept`, `OPEN_MS`, exports)
- Test: `tests/bin-lib/engine/accept.test.js` (rewrite the kill-after-verdict test at about lines 429-449)
- Waived `plugin/bin/lib/engine/workspace.js`: read only; `workspace.removeCopy` (line 632) is called, unchanged, and a missing `work` folder is left as is, so a repeat is safe.
- Waived `plugin/bin/lib/engine/item-state.js`: read only; `mv`, `put`, `stopped` and `s.now()` are used unchanged.

**Interfaces:**
- Produces: `OPEN_MS`; `carryVerdict` for `accept` writes `{ question: null, verdict: 'accept', afterAccept: { until, offers }, takeOut: null, lastAnswer }`, where `lastAnswer` is always written as `max(cp.lastAnswer || 0, cp.question.id, the passed lastAnswer || 0, the newest comment id among the comments the pass read)`, with `decidedEvent(ASK, 'accept')` plus `openUntil` and `openTo`, then calls `workspace.removeCopy(s.itemDir)`, then returns `{ end: 'accepted', reason: 'accept', text: ENDED.accept }` without `finish`. A `changes-requested` verdict still calls `finish`.
- Window offers: `(cp.changedAfterMerge || 0) >= 1 ? ['take-out'] : ['change','take-out']`; `until = new Date(s.now() + OPEN_MS).toISOString()`.

- [ ] **Step 1: Failing tests**
  - `AC5.1`: `/answer accept` with a pinned clock `T` writes `verdict: 'accept'` and `afterAccept: { until: T + 7 days (ISO), offers: ['change','take-out'] }` in the verdict's move.
  - `AC5.2`: with `changedAfterMerge: 1` the offers are `['take-out']`.
  - `AC5.3`: the `decided` event carries `openUntil === afterAccept.until` and `openTo` deep-equal `afterAccept.offers`.
  - `AC5.4`: `work` is gone, `checkpoint.json` is still there, the reply is exactly `Accepted. #N is done.`, and the turn returns `{ end: 'accepted', reason: 'accept', text: 'accepted: the item is done' }`.
  - `AC17.2`: a spy on `workspace.removeCopy` reads the checkpoint when called and asserts the window is already recorded (the verdict's move comes first, the removal after it). `AC17.1` (crash order of opening the window) is this test.
  - `AC17.3`: rewrite the old kill-after-verdict test (about lines 429-449) to kill at the working copy's removal after the move; expect the checkpoint with the window open and a `work` folder (its next-pass half is `AC17.4`, Task 4).
  - `AC17.5`: a kill before the move posts no second reply on the next pass (the reply is found by its marker) and carries the same accept once.
  - `AC11.1`: a checkpoint with `verdict: 'accept'` and no `afterAccept`: the next pass removes the folder, no event, no reply. `AC11.2`: a `changes-requested` verdict (by label) removes the folder in the same turn.
  - `AC14.3` (accept half): at `changedAfterMerge: 2` an accept opens a window with offers `['take-out']`.
  - Label-carried accept (`lastAnswer` floor): an `accept:approved` label verdict, with an older comment before `question.id` and a skipped comment between, writes `lastAnswer` equal to the newest comment id of the read; a following window pass reads nothing from before the acceptance (no reply, no write; `AC9.2` shape). Go-red: pass `lastAnswer` through unchanged and confirm it fails.
- [ ] **Step 2: Run** `node --test tests/bin-lib/engine/accept.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement** `carryVerdict` as in Interfaces (both `waitingPass` call sites pass `newest: Math.max(0, ...all.map(c => c.id))` from the comments they already read, so a label-carried accept, which passes no `lastAnswer`, still moves `lastAnswer` past everything seen); add and export `OPEN_MS`. New `runAccept` order, `stopped` check first as today: (1) a red `takeOut` with `redRevertMerged` returns null; (2) a non-red `takeOut` goes to `takeOutStep`; (3) a pending `question` goes to `waitingPass`; (4) `verdict: 'accept'` with `afterAccept` goes to `windowPass` before `until` and `closingPass` at or after it (this task writes both as stubs: `removeCopy`, then return the accepted result, so Task 4 fills the bodies); (5) any other `verdict` goes to `finish`; (6) `askAccept`. `verdict` is no longer checked first, because a take-out begun in the window and a red take-out's question would otherwise be cut short by `finish`.
- [ ] **Step 4: Run** the suite. Expected: PASS. Go-red: move `removeCopy` before the move and confirm the spy assertion fails.
- [ ] **Step 5: Commit** `Keep an accepted item's folder open for 7 days (#6810)`.

### Task 4: The window pass, the closing pass, the take-out clearing

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/accept.js` (`windowPass`, `closingPass`)
- Modify: `plugin/bin/lib/engine/take-out.js` (`cutRevert`'s `put`, `askAgain`'s `mv`)
- Test: `tests/bin-lib/engine/accept.test.js`
- Test: `tests/bin-lib/engine/accept-take-out.test.js`
- Waived `plugin/bin/lib/engine/answers.js`: read only (`readComment`, `replier`, `interruptedCarry`, `otherReplies`, `refusalKey`, `parseAnswer`); not changed.
- Waived `plugin/bin/lib/engine/run-item.js`: read only; `tripBack` merges the caller's `patch` into the trip's own write, so `changedAfterMerge`, `verdict` and `afterAccept` ride in the existing write.
- Waived `plugin/bin/lib/engine/pulls.js`: read only; `removeLabel` treats a label not on the issue as removed (404 is ok), which the window's `accept:approved` removal relies on.

**Interfaces:**
- Consumes: `carryChange` (Task 2) with `offers: cp.afterAccept.offers, inWindow: true`; `cutRevert(s, cp, { answer, note, others })`; `readComment`, `engineOf`, `replier`, `interruptedCarry`, `otherReplies`, `refusalKey`. `answerBatch` reads `cp.question.id`, which is null in the window, so read the batch inline: comments with `id > (cp.lastAnswer || 0)` that are not the engine's.
- Produces: `windowPass(s, cp, opts)` and `closingPass(s, cp, opts)`, async, returning a result object; `REPLY_ACCEPT.windowClosed(until)`.
- `cutRevert`'s `put` becomes `put(s, { takeOut: {...}, verdict: null, afterAccept: null })`; `askAgain`'s `mv` patch adds `verdict: null, afterAccept: null`. Both are no-ops at the Accept question.

- [ ] **Step 1: Failing tests** (clause id in each name)
  - `AC6.1` (`accept.test.js`): a window `/answer change <note>` takes the claim before the issue is opened again, takes `accept:approved` off, and sends the item back to Build on `item/{N}-{run+1}` from main with the note in its material; one checkpoint write sets `changedAfterMerge: 1`, `verdict: null` and `afterAccept: null`.
  - `AC6.2`: that change writes one `sent-back` (reason `change`) and one `decided` (decision `change`).
  - `AC7.1` (`accept-take-out.test.js`): a window `/answer take-out <note>` removes `accept:approved` (label gone on the fake issue) before the write that records `takeOut` at `pushing`, and that write also sets `verdict: null` and `afterAccept: null`.
  - `AC7.2`: later passes go on from `takeOut.step`: a revert PR of its own, its CI run, its merge.
  - `AC7.3`: the fake launcher is never called and the item's end is today's take-out end.
  - `AC8.1` (window half): at count 1 an admin's unedited `/answer change <note>` gets the changed-once reply naming `/answer take-out <note>`.
  - `AC8.2`: the only write is `lastAnswer` moved to that comment's id.
  - `AC8.3` (window half): a non-admin's `/answer change` gets `REPLY.notAdmin`, an admin's edited one `REPLY.edited(takes)`. `AC8.4` (window half): only the unedited admin one carries changed-once text.
  - `AC9.1`: a non-admin's `/answer take-out <note>` gets `REPLY.notAdmin` and is not carried out. `AC9.2`: a pass that reads no answer (clock before `until`) writes nothing, posts nothing, and returns `{ end: 'accepted', reason: 'accept', ... }`.
  - `AC10.1`: the closing pass runs with the clock at or after `until` (clock at exactly `until` and at `until + 1`).
  - `AC10.2`: it reads the comments past `lastAnswer` that are not the engine's and splits the `/answer` comments by `createdAt`.
  - `AC10.3`: a comment created strictly before `until` is on time. `AC10.4`: one created at or after `until` is late.
  - `AC10.5`: the on-time comments are read as a window pass reads its batch: replies by the waiting pass's rules, the newest usable answer carried out as in `AC6.1` and `AC7.1`, older ones told a later answer replaced them; a kill after a carried window reply and before its move carries that answer again once (`interruptedCarry`).
  - `AC10.6`: every late `/answer` comment, whoever wrote it and whatever its word, gets exactly one reply under `c{id}`: `REPLY_ACCEPT.windowClosed(until)`, containing `Change and Take out were open until` and `A further change is a new item.`
  - `AC10.7`: late comments are never carried out, and each gets that reply whether or not an on-time answer was carried out in the same pass.
  - `AC10.8`: with nothing carried out, `lastAnswer` moves past the newest comment read, the Build streams are kept and the folder is removed.
  - `AC10.9`: that pass writes no event.
  - `AC10.10`: a comment with `createdAt` 1 ms before `until` is carried out.
  - `AC10.11`: one with `createdAt` equal to `until` gets `windowClosed`.
  - `AC10.12`: a kill between the `windowClosed` reply and the folder's removal posts no second reply on the next pass (found by its marker).
  - `AC16.1`, `AC16.2`: a checkpoint with `verdict: 'accept'` and an `afterAccept` whose item's last `decided` event has `by: 'clean-accepts'`. `AC16.3`: `AC6.1`, `AC7.1`, `AC8.2` and `AC10.6` give the same writes, replies and events as with `by: 'maintainer'` (the passes never read `by`).
  - `AC17.4`: after the kill of `AC17.3`, the next pass (a window pass) removes `work`, writes no event, posts no reply and asks no Accept question. `AC17.6`: the closing pass removes a leftover `work` folder with the rest of the item's folder.
  - `AC18.1`, `AC18.2`: kill after the issue is opened again and before the trip-back write. `AC18.3`: the next pass reads the same comment again, adopts the claim and carries the change once: one reply, one `sent-back`, one `decided`, `changedAfterMerge: 1`. `AC18.4`: the trip-back write moves `lastAnswer` to the newest comment of the read.
  - `AC19.1`, `AC19.2` (`accept-take-out.test.js`): kill before the write that records `takeOut`. `AC19.3`: the next pass reads the same comment again and cuts the revert once (one revert PR), and `verdict` and `afterAccept` are cleared only by that write.
  - `AC20.1`, `AC20.2` (`accept-take-out.test.js`): a window take-out whose revert conflicts asks once more (`askAgain` with `{ kind: 'unclean' }`, offers `['change','accept']`); the same move clears `verdict` and `afterAccept`, and `accept:approved` is already gone before the question is posted. `AC20.3`: an `empty` state asks the same way.
  - Reachability: the AC10 tests set the clock at `until` and past it, the AC9.2 and AC6 to AC8 tests before it, so each branch is reached on its own.
- [ ] **Step 2: Run** both suites. Expected: the new tests FAIL.
- [ ] **Step 3: Implement.**
  - `windowPass`: `await stopped(s.signal)` first (return `interruptedEnd(s)`); `workspace.removeCopy(s.itemDir)`; read `all`, `mine`, `batch`; loop as `waitingPass`'s loop does with `offers = cp.afterAccept.offers` (not-admin, edited, `noteTooLong`, `changedOnce`, generic `unusable` replies); the newest `answer` is carried out, using `interruptedCarry(s, all, mine, found.map(f => f.c), [])`; a `take-out` first removes `accept:approved` (`pulls.removeLabel`, a 404 counts as removed; `SetupFault` at `ASK` on failure, repeated harmlessly after a kill) and then goes to `cutRevert`, so the label is gone before the `takeOut` write and before `askAgain`'s move; a `change` goes to `carryChange(s, checkpoint.readCheckpoint(s.itemDir), { ..., offers, inWindow: true })`. Replies with nothing carried: `put(s, { lastAnswer: seen })`. Nothing read: return the accepted result of Task 3.
  - `closingPass`: same read; split `/answer` comments (`parseAnswer(c.body, []).kind !== 'none'`, imported from `answers`) by `Date.parse(c.createdAt) < Date.parse(until)`. On-time ones go through the window loop; every late one gets `reply('c' + c.id, REPLY_ACCEPT.windowClosed(until))`. If an on-time answer is carried out, return its result; otherwise `put(s, { lastAnswer: newest id read })` and `finish(s, 'accept')`, which keeps the Build streams and removes the whole folder, a leftover `work` included.
  - `take-out.js`: add `verdict: null, afterAccept: null` to the two writes in Interfaces.
- [ ] **Step 4: Run** both suites. Expected: PASS. Go-red: delete the two nulls from `cutRevert`'s `put` (`AC7.1`, `AC19.1` red) and from `askAgain` (`AC20.1` red alone); change `<` to `<=` in the split (`AC10.3` red); delete the late-reply branch (`AC10.6` red); delete the label removal before `cutRevert` (`AC7.1` and `AC20.2` red).
- [ ] **Step 5: Commit** `Read answers inside the 7-day window and close it with one reply per late answer (#6810)`.

### Task 5: Loop and admission pins, whole-feature run

**Files:**
- Modify: `plugin/bin/engine.js` (`nextItem`; only if AC21.3 is red, otherwise left unchanged)
- Modify: `plugin/bin/lib/engine/admit.js` (`siblings`; only if AC22.2 is red, otherwise left unchanged)
- Test: `tests/bin-lib/engine/engine-cli.test.js`
- Test: `tests/bin-lib/engine/admit.test.js`
- Waived `plugin/bin/lib/engine/loop.js`: read only; `engine run` starts a new run every 30 seconds (line 56), which is what re-reads a windowed item, and an issue the engine closed is no candidate (line 115). No change.

- [ ] **Step 1: Pinning tests.**
  - `AC21.1` (`nextItem` hands out an item in its window) and `AC21.2` in `engine-cli.test.js`: `engine once` over an item folder whose checkpoint is exactly what Task 3's move writes (`verdict: 'accept'`, future `afterAccept`, `question: null`, `reviewed: true`), produced by running the real acceptance path through the fixture, not by hand-written JSON. `AC21.3`: the turn runs the window pass for that item and the picker is not handed the item as a new candidate.
  - `AC22.1` and `AC22.2` in `admit.test.js`: admitting another item of the same repository is neither queued behind the windowed item ("is being worked") nor counts it among the questions that wait for the maintainer.
- [ ] **Step 2: Run** `node --test tests/bin-lib/engine/engine-cli.test.js tests/bin-lib/engine/admit.test.js`. If green, no source change (the spec's Gotchas expect that: `idle` and `reviewed` already do it). If `AC21.3` is red, make an item whose checkpoint has `afterAccept` take the Accept branch in `nextItem` whatever `idle` is; if `AC22.2` is red, skip a checkpoint with `verdict` in `siblings`; add that file to this part's changes and say so in the PR.
- [ ] **Step 3: Whole-feature run (`AC15.1`)**: `node --test tests/bin-lib/engine/accept.test.js tests/bin-lib/engine/accept-take-out.test.js tests/bin-lib/engine/checkpoint.test.js tests/bin-lib/engine/shapes.test.js tests/bin-lib/engine/status.test.js tests/bin-lib/engine/admit.test.js tests/bin-lib/engine/engine-cli.test.js tests/bin-lib/engine/engine-files-doc.test.js tests/bin-lib/engine/release-compat.test.js`, output redirected to a file. Expected: every file passes. The full-suite verdict comes from the pull request's CI, not a local full run.
- [ ] **Step 4: Behavior-change prose sweep.** `grep -rn -i -e "removes the item's whole folder" -e "folder removed" -e "a verdict .* finish" plugin/bin/lib/engine docs/engine-files.md`: fix descriptive comments that say an accept removes the folder at once (the `accept.js` header's "a verdict -> finish" line, `finish`'s and `carryVerdict`'s comments, any `docs/engine-files.md` sentence), and list each hit as changed or no-change in the PR body.
- [ ] **Step 5: Commit** `Pin the loop and admission over an item in its window (#6810)`.

---


## Acceptance clause coverage

Every clause id below is the prefix of a test line in the named task step; one id appears in one row.

| Clause | Task, step, file | Test line |
|---|---|---|
| AC1.1, AC1.2 | Task 2 Step 1, `accept.test.js` | `AC1.1`, `AC1.2` |
| AC2.1, AC2.2, AC3.1 | Task 2 Step 1, `accept.test.js` | `AC2.1`, `AC2.2`, `AC3.1` |
| AC4.1, AC4.2 | Task 2 Step 1, `accept.test.js` | `AC4.1`, `AC4.2` |
| AC5.1, AC5.2, AC5.3, AC5.4 | Task 3 Step 1, `accept.test.js` | `AC5.1` to `AC5.4` |
| AC6.1, AC6.2 | Task 4 Step 1, `accept.test.js` | `AC6.1`, `AC6.2` |
| AC7.1, AC7.2, AC7.3 | Task 4 Step 1, `accept-take-out.test.js` | `AC7.1` to `AC7.3` |
| AC8.1, AC8.2, AC8.3, AC8.4 | Task 4 Step 1, `accept.test.js` (question halves of `AC8.3`, `AC8.4` in Task 2 Step 1) | `AC8.1` to `AC8.4` |
| AC9.1, AC9.2 | Task 4 Step 1, `accept.test.js` | `AC9.1`, `AC9.2` |
| AC10.1 to AC10.12 | Task 4 Step 1, `accept.test.js` | `AC10.1` to `AC10.12`, one line each |
| AC11.1, AC11.2 | Task 3 Step 1, `accept.test.js` | `AC11.1`, `AC11.2` |
| AC12.1, AC12.2 | Task 1 Step 2, `status.test.js` | `AC12.1`, `AC12.2` |
| AC13.1 to AC13.7 | Task 1 Step 2, `checkpoint.test.js` | `AC13.1` to `AC13.7`, one test each |
| AC13.8 | Task 1 Step 2, `shapes.test.js` | `AC13.8` |
| AC14.1, AC14.2 | Task 2 Step 1, `accept-take-out.test.js` | `AC14.1`, `AC14.2` |
| AC14.3 | Task 2 Step 1 (question half) and Task 3 Step 1 (accept half) | `AC14.3` |
| AC15.1 | Task 5 Step 3 | the nine-file `node --test` command |
| AC16.1, AC16.2, AC16.3 | Task 4 Step 1, `accept.test.js` | `AC16.1` to `AC16.3` |
| AC17.1, AC17.2, AC17.3, AC17.5 | Task 3 Step 1, `accept.test.js` | `AC17.1` to `AC17.3`, `AC17.5` |
| AC17.4, AC17.6 | Task 4 Step 1, `accept.test.js` | `AC17.4`, `AC17.6` |
| AC18.1, AC18.2, AC18.3, AC18.4 | Task 4 Step 1, `accept.test.js` | `AC18.1` to `AC18.4` |
| AC19.1, AC19.2, AC19.3 | Task 4 Step 1, `accept-take-out.test.js` | `AC19.1` to `AC19.3` |
| AC20.1, AC20.2, AC20.3 | Task 4 Step 1, `accept-take-out.test.js` | `AC20.1` to `AC20.3` |
| AC21.1, AC21.2, AC21.3 | Task 5 Step 1, `engine-cli.test.js` | `AC21.1` to `AC21.3` |
| AC22.1, AC22.2 | Task 5 Step 1, `admit.test.js` | `AC22.1`, `AC22.2` |

Waived: none. Evidence persistence: the scratch searches of Task 1 Step 1 and the Task 5 sweep are recorded as `AC evidence` decision entries, with their raw output under the run directory's `evidence/` folder.
