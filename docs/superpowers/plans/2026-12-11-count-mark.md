# The count's mark in the engine Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add the setting line `/set count-mark here`, a new `counted` event the engine loop publishes with its stand-ins readings, the `count-mark` capability in the engine's word, and the count's two lines in `engine report`.

**Architecture:** The mark is a sixth setting through the existing settings door (`settings.js`: grammar, judge, fold, upkeep); its `decided` set event gains `markedAt` (the comment's `createdAt`). The count is worked out from `events.jsonl` alone by new pure functions in `measure.js` built on `recordOf`/`questionsOf`; `report.js` exposes `countedEventsOf` (beside `measuredEventsOf`, which stays byte-for-byte the same) and prints the count; `loop.js`' `publishMeasures` publishes it under the same ten-minute, text-changed rule.

**Tech Stack:** Node 18+ CommonJS, `node --test` (run single files with `node --test <file>`).

**Spec:** `.claude-tweaks/pipelines/2026-12-11T081515-spec-6953/work/6953-spec.md` (record #6953). Read it with this plan; every quoted word the maintainer reads is the spec's, verbatim.

## Global Constraints

- Names are the contract the hub pins: setting `count-mark`, line `/set count-mark here`, event field `markedAt`, event kind `counted` with fields `markedAt`, `settingsComment`, `merged`, `questions`, capability `count-mark` (no `rule`). Write them exactly.
- `counted` body: `{ kind: 'counted', repo, item: null, markedAt, settingsComment, merged, questions }`; `questions` holds only keys with a count above zero, keyed by `measure.kindOf`'s kind keys. No machine field.
- No change to the `measured` event, its readings, or the spend bound (AC10).
- Every vocabulary in `shapes.js` is add-only: add `counted` to `EVENT_KINDS` and `count-mark` to `SETTING_NAMES` at the end; never edit `tests/fixtures/engine/release-1/` or the literals in `release-compat.test.js`.
- A new event kind needs a release note: the PR's Release-Note must say `counted` is a new event kind readers that check kinds need to accept (mirrors #6814's note for `measured`).
- Refusal reason for an unknown setting name, worded without a count: `the setting name is not one the engine knows` (shared with two sibling parts).
- Scope and edit discipline: "Commit tests only where the task asks for them or the repo already keeps tests for this kind of change, sized like the neighboring test files; scratch checks stay scratch. Touch only what the task requires — a pre-existing bug you notice is a follow-up to report, not a fix to fold in, unless the task cannot work without it. Don't reformat or "improve" adjacent code; edit in place rather than rewrite when the result is the same."
- Test names cite acceptance-criterion clauses as `AC{item}.{clause}`.

Governing project skills, quoted verbatim:

- `versioned-contract-release-fixture` (shapes.js, examples): "| Required lists (`assertListsOnlyShrink`) | drop a required field | add a required field: a release-1 file lacks it |" · "| `FIELD_TYPES` (`assertTypesUnchanged`) | add a new field | change a known field's types, or drop a shape |" · "| Event kinds (`assertKindsKept`) | add a kind | drop a kind a release-1 file may hold |" · "A new kind is also a contract change: it updates `docs/engine-files.md`'s kind count in both places it is stated, which `engine-files-doc.test.js` pins." · "| A new kind's own test pinning the whole kind list or its count (`BASE_KINDS + 1`, a literal of main's kinds, `EVENT_KINDS.length === 15`) | The next kind any branch adds turns that feature's test red as well (#6814's `measured-kind.test.js`), one more site beside the count pin that already exists. The count is pinned once, in `shapes.test.js`, `engine-files-doc.test.js` holds the doc to `EVENT_KINDS.length`, and `release-compat.test.js` pins the kinds no change may drop; a kind's own test asserts only that its kind is present |"
- `engine-output-path-scrubbing` (loop.js publisher): "A helper that has no item state but knows the engine folder defaults its scrubber to `pathScrubber(dir, { engineFolder: false })` instead of the identity, so a caller that leaves it out still prints the home as `~`: `publishMeasures` in `plugin/bin/lib/engine/loop.js` (#6814), whose fault lines (the stand-ins measure could not be worked out, a reading could not be written) have no event beside them". The `counted` body carries no text a model wrote and no path (repo slug, an ISO time, integers), so it needs no `s.scrub`; its fault lines go through the publisher's existing `text(err)` (the `scrub` parameter), like the measured ones.
- No other `.claude/skills/` skill names these files' behavior touched here (engine-replay-harness, station-event-producer-addition, engine-label-reads, engine-crash-and-signal-tests, driver-step-addition cover other paths).


## Review Focus

1. A `counted` event (the engine's own publication) must not move anything the report or measure derives from time: `itemFacts`' `now`, `timeSplit`' waits, `readings`' `perDay` newest, nor add its repository to the stand-ins block's repo set — owned by Task 3 (test: AC10.1 fixture with counted events appended).
2. A mark whose comment was edited, then a fresh mark comment: the fresh one counts and publishes; the voided one never resurfaces as the mark in force — Task 2 (AC4) and Task 3 (AC14 with a `value: 'none'` event after a `here` event).
3. Two repositories, each with its own mark, in one events file: each `counted` body counts only its own repo's items — Task 3 test "two repositories each count their own items".
4. A mark `set` event with a missing or non-ISO `markedAt` in the file (hand edit, older reader): no mark, no throw — Task 3 test in `measure.test.js`.
5. The counted read failing must not stop the measured readings from publishing, and vice versa — Task 4 test.

---

### Task 1: The `counted` event kind and the `markedAt` field

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/shapes.js` (`EVENT_KINDS`, `EVENT_KIND_REQUIRED`, `FIELD_TYPES.event`, `validateEvent`)
- Modify: `plugin/engine/examples/events.jsonl` (append one `counted` line)
- Modify: `docs/engine-files.md` (kind table row, "The closed set of sixteen kinds.", new "## The counted event" section after "## The measured event", Versions sentence)
- Test: `tests/bin-lib/engine/shapes.test.js`
- Test: `tests/bin-lib/engine/measured-kind.test.js`
- Test: `tests/bin-lib/engine/engine-files-doc.test.js`
- Read only: `tests/bin-lib/engine/example-table.js` — it registers no kind, it runs `validateEvent` over `events.jsonl` (verified at Spec Step 3); the new example line just has to validate.
- Waived `tests/bin-lib/engine/release-compat.test.js`: run, never edited (Step 4).

**Interfaces:**
- Produces: `shapes.EVENT_KINDS` ending `'measured', 'counted'`; `EVENT_KIND_REQUIRED.counted = ['markedAt', 'settingsComment', 'merged', 'questions']`; `FIELD_TYPES.event.markedAt = ['string']`.

Proof(public-contract): Task 1's shapes tests pin `counted`'s required fields and refusals, `engine-files-doc.test.js` pins the new "The counted event" table to `EVENT_KIND_REQUIRED.counted` and the sixteen-kind sentences, `release-compat.test.js` stays green unedited, and Task 6's word test pins the `count-mark` name.

- [ ] **Step 1: Write the failing tests** in `shapes.test.js` (change the one count pin at line ~161 to `assert.strictEqual(EVENT_KINDS.length, 16)`) and add:

```js
test('AC7.1: validateEvent accepts a counted event', () => {
  const ok = { v: 2, key: 'k'.repeat(16), at: '2026-12-11T10:00:00.000Z', repo: 'o/r', item: null, order: null, account: 'a', kind: 'counted',
    markedAt: '2026-12-10T09:00:00.000Z', settingsComment: 55, merged: 2, questions: { hold: 1 } };
  assert.deepStrictEqual(validateEvent(ok), { ok: true, errors: [] });
  assert.deepStrictEqual(validateEvent({ ...ok, merged: 0, questions: {} }), { ok: true, errors: [] }); // AC6.2
});
test('AC7.2: validateEvent refuses a malformed counted event', () => {
  // each case: (mutated event, substring of one error)
  // repo null -> 'counted event requires a non-null repo and a null item'; item 7 -> same message;
  // delete markedAt / settingsComment / merged / questions -> 'counted event requires {field}';
  // markedAt 'yesterday' -> 'markedAt'; merged -1 -> 'merged must not be negative'
});
```

In `measured-kind.test.js`, per the governing skill: AC16.1 becomes `assert.ok(EVENT_KINDS.includes('measured'))` only (drop `BASE_KINDS`, `MAIN_KINDS`); AC16.3 keeps the measured row check and drops the four literal count-sentence assertions; delete AC16.4. In `engine-files-doc.test.js` add to `assertDocMatchesCode`: the "The counted event" table's required rows (Required column `yes`) equal `S.EVENT_KIND_REQUIRED.counted`, and add a mutation `'markedAt removed from the counted row'` to the go-red table.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test tests/bin-lib/engine/shapes.test.js tests/bin-lib/engine/engine-files-doc.test.js`
Expected: FAIL after Step 1 (length 15; `counted` unknown kind; no "The counted event" section).

- [ ] **Step 3: Implement.** In `shapes.js` append `'counted'` to `EVENT_KINDS`, add the required list, add `markedAt: ['string']` to `FIELD_TYPES.event` with a comment naming #6953, and in `validateEvent`: run `timeErrors(event, ['markedAt'])` whenever `markedAt` is a string (any kind), and a `counted` block mirroring `measured`'s: non-null repo and null item (`'counted event requires a non-null repo and a null item'`), `merged` not negative. Append to `events.jsonl` one valid `counted` line for `thn-inc/claude-tweaks` (copy the line shape of the `measured` example: `v`, `key`, `at`, `order: null`, `account`). In `docs/engine-files.md`: add the row `| `counted` | `markedAt`, `settingsComment`, `merged`, `questions` |`; "fifteen" → "sixteen" in both sentences; the Versions sentence lists "`word`, `line`, `measured` or `counted`"; the new section restates the spec's Data / API Surface table verbatim (fields, Required, Type, Meaning, Across machines), the identity sentence ("A count is identified by the machine whose events file carried it, with `repo` and `markedAt`; the newest `counted` event by `at` replaces every earlier one of that identity."), and that the mark in force is the newest item-less `decided` set event for `count-mark` (`value: 'none'` is no mark), an item counts by when it merged, a question is one `held` event, and a machine whose `word` lacks `count-mark` writes no `counted` event.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `node --test tests/bin-lib/engine/shapes.test.js tests/bin-lib/engine/measured-kind.test.js tests/bin-lib/engine/engine-files-doc.test.js tests/bin-lib/engine/release-compat.test.js tests/bin-lib/engine/events.test.js`
Expected: PASS.

- [ ] **Step 5: Commit** `Add the counted event kind — #6953 count from a mark`.

### Task 2: The `count-mark` setting

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/shapes.js` (`SETTING_NAMES` += `'count-mark'`, its comment "The settings the engine's settings issue carries")
- Modify: `plugin/bin/lib/engine/settings.js` (header comment, `DEFAULTS`, `parseSetLine`, `DEFAULT_WORDS`, `LINES`, `renderText` defaults sentence and "eight lines" comment, `fold`, `upkeep`)
- Modify: `plugin/engine/examples/events.jsonl` (append one mark `decided` `set` line with `markedAt`)
- Modify: `docs/engine-files.md` (Setting names line, settings table row, defaults sentence, "## The Engine settings issue" sentence that the mark's value is the comment's time and its set event carries `markedAt`)
- Test: `tests/bin-lib/engine/settings.test.js`, `tests/bin-lib/engine/shapes.test.js`

**Interfaces:**
- Consumes: Task 1's `markedAt` field.
- Produces: `settings.DEFAULTS['count-mark'] = { at: null }` (frozen); `readSettings(...).values['count-mark']` is `{ at: string | null }`; `defaultWords('count-mark') === 'none'`; the published event `{ kind: 'decided', repo, item: null, decision: 'set', by: 'maintainer', setting: 'count-mark', value: 'here' | 'none', markedAt?, settingsIssue, settingsComment }`.

- [ ] **Step 1: Write the failing tests** in `settings.test.js`, reusing its existing fake-world helpers for admins, edits and replies:
  - `AC1.1`: `assert.deepStrictEqual(parseSetLine('/set count-mark here'), { kind: 'set', setting: 'count-mark', value: { at: null }, text: 'here' })`.
  - `AC1.2`: each of `'/set count-mark'`, `'/set count-mark now'`, `'/set count-mark here again'` → `{ kind: 'unusable', why: 'count-mark takes here' }`; and `'/set sleep on'` → why `'the setting name is not one the engine knows'`.
  - `AC2.1`: an admin's unedited comment (createdAt `'2026-12-10T09:00:00Z'` = updatedAt) → `upkeep` publishes exactly one event deep-equal (minus `v`, `key`, `at`, `order`, `account`) to `{ kind: 'decided', repo, item: null, decision: 'set', by: 'maintainer', setting: 'count-mark', value: 'here', markedAt: '2026-12-10T09:00:00Z', settingsIssue, settingsComment }`; `AC2.2`: a second `upkeep` publishes 0; `AC2.3`: a later admin comment publishes a second event with the later `markedAt` and `readSettings(...).values['count-mark']` is `{ at: <later createdAt> }`.
  Proof(auth): AC3's test in Task 2 posts `/set count-mark here` from a commenter whose permission reads `write` (not admin) and asserts `upkeep` publishes no event, `readSettings` gives `{ at: null }`, and exactly one reply carrying the existing not-an-admin text is posted.
  - `AC3.1`/`AC3.2`/`AC3.3` (the auth proof): non-admin commenter → no event, `values['count-mark']` is `{ at: null }`, one reply whose text starts with `'Only an admin of this repository can change a setting'`.
  - Plan review: an admin's unedited mark comment whose `createdAt` is `null` → `upkeep` publishes one `value: 'here'` event with no `markedAt` key and does not throw; a second `upkeep` publishes none and does not throw.
  - `AC4.1`: admin mark comment with updatedAt ≠ createdAt → `values['count-mark']` is `{ at: null }`, the published event has `value: 'none'` and no `markedAt` key, one reply with the existing edited-line text.
  - `AC12.1`: `renderText` contains the line ``- `/set count-mark here`: the engine counts your questions and the merged items from this comment's time; a new mark restarts the count`` and the defaults sentence ends `priority-first off, count-mark none.`; update the existing "eight lines" tests to nine, and `SETTING_NAMES.map(defaultWords)` to end with `'none'`.
  - In `shapes.test.js`: the `SETTING_NAMES` literal gains `'count-mark'` last; `AC7.3`: a `decided` `set` event with `setting: 'count-mark'` validates with `markedAt` and without it.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test tests/bin-lib/engine/settings.test.js tests/bin-lib/engine/shapes.test.js`
Expected: FAIL after Step 1 (unusable for count-mark; SETTING_NAMES lacks it).

- [ ] **Step 3: Implement.** `parseSetLine`: `name === 'count-mark'` → `rest.length === 1 && rest[0] === 'here'` ? `set('count-mark', { at: null }, 'here')` : `unusable('count-mark takes here')`. `DEFAULTS['count-mark'] = Object.freeze({ at: null })`, `DEFAULT_WORDS['count-mark'] = 'none'`, the `LINES` row `['/set count-mark here', 'count-mark', "the engine counts your questions and the merged items from this comment's time; a new mark restarts the count"]`, the defaults sentence. `fold`: a `taken` `count-mark` line's value is `{ at: comment.createdAt }` (an edited one gets the default, never the previous mark). `upkeep`'s pending event adds `markedAt: values['count-mark'].at` when `setting === 'count-mark' && !voided[setting]` and that value passes `shapes.isIsoTime` (a comment whose `createdAt` `pulls.comments` gave as `null` publishes the set event without `markedAt`, which AC7 accepts and `markOf` reads as no mark — never an invalid event that would jam `mine.pending`) (take `values` from the same `fold(judged)` call). Keep the key as `eventKey` builds it (per comment) — do not key by setting name alone. Doc: the four `engine-files.md` edits listed under Files.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `node --test tests/bin-lib/engine/settings.test.js tests/bin-lib/engine/shapes.test.js tests/bin-lib/engine/engine-files-doc.test.js tests/bin-lib/engine/release-compat.test.js tests/bin-lib/engine/loop.test.js`
Expected: PASS.

- [ ] **Step 5: Commit** `Add the count-mark setting line — #6953 the mark is the comment's time`.

### Task 3: The count from the mark in force

**Role:** judgment
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/measure.js` (new `markOf`, `countSince`, `countedEvent`; `readings`' `perDay` newest skips `counted` as it skips `measured`)
- Modify: `plugin/bin/lib/engine/report.js` (new `countedEventsOf`; `itemFacts`' `now` and `timeSplit`'s `nextAfter` predicate skip `counted` as they skip `measured`; `figures`' stand-ins repo set ignores `counted` events)
- Test: `tests/bin-lib/engine/measure.test.js`, `tests/bin-lib/engine/report-measure.test.js`

**Interfaces:**
- Consumes: Task 2's mark set event shape.
- Produces (`measure.js`, exported):
  - `markOf(events, repo) -> { markedAt: string, settingsComment: number } | null` — the newest (by `at`, ties by array order, as `switchOnOf` sorts) item-less `decided` `set` event with `setting === 'count-mark'` and `repo`; `null` when there is none, its value is not `'here'`, or its `markedAt` is not an ISO time (`shapes.isIsoTime`).
  - `countSince({ facts, repo, mark, isLand }) -> { merged: number, questions: object }` — over `facts.items` with `mode === 'loop'`, `takenAt !== null`, `repo` equal; records via `recordOf(fact, { isLand, isCall: () => false, valueOf: () => null })`; kept when `land !== null && land >= Date.parse(mark.markedAt)`; `questions = questionsOf(kept)`.
  - `countedEvent(repo, mark, count) -> { kind: 'counted', repo, item: null, markedAt, settingsComment, merged, questions }`.
- Produces (`report.js`, exported): `countedEventsOf(dir, { now } = {}) -> body[]` — reads the folder like `measuredEventsOf`, one body per repository (sorted by slug) that has a mark in force; `[]` with none. Does not depend on Clean accepts ever being switched on.

- [ ] **Step 1: Write the failing tests.** In `measure.test.js` build a fixture with mark at T = `'2026-12-10T12:00:00.000Z'`:
  - item A (loop) merged at T−1 h with two `held` events; item B (loop) with a `held` `hold` question before T, merged after T, and its `held` `accept` question (`needsReading: true`) after the merge; item C (loop) held after T, not merged; item D (loop) stopped after T; item E (`mode: 'named'`, i.e. `engine once`) merged after T.
  - `AC5.1`–`AC5.6` (one test over the five-item fixture, AC5.2 item A, AC5.3 item B, AC5.4 item C, AC5.5 item D, AC5.6 item E): `countSince(...)` → `{ merged: 1, questions: { 'accept-unmarked': 1, hold: 1 } }`; `AC6.1`: `countedEvent` returns exactly the seven keys; `AC6.2`: a mark after every land → `{ merged: 0, questions: {} }`.
  - `AC14.1`/`AC14.2`: `markOf` picks the newest of two `here` events from the events alone (no GitHub read); `AC14.3`: returns `null` when the newest is `value: 'none'`; ignores another repo's mark and an item-bearing event; returns `null` for a `here` event lacking `markedAt` or with `markedAt: 'soon'` (Review Focus 4).
  - `AC15.1`, `AC15.2`, `AC15.3`, `AC15.4`, `AC15.5` (one fixture with both cases; the land `at` is the engine's clock and `markedAt` GitHub's, compared as written, no tolerance): an item whose land `at` equals `markedAt` to the ms counts; one at `markedAt − 1 ms` does not.
  - `AC9.1`: with a second mark after B's land, the count is `{ merged: 0, questions: {} }` and `markOf` returns the second `markedAt`.
  - Review Focus 3: two repos, each with its own mark and one merged item → each count is `merged: 1`.
  In `report-measure.test.js`:
  - `AC10.1`: on a seeded folder with a Clean accepts switch-on and ten accepted items (reuse its scenario helper), `report.measuredEventsOf(dir, { now })` is deep-equal to the same call after appending a mark set event's `counted` events at later times (Review Focus 1); `report.figures`' `stands` repo list is unchanged by a `counted` event for another repo.
  - `AC14.4`: `countedEventsOf` and `figures(...).stands[].count` (Task 5) both take the mark from `markOf` over the read events, like `switchOnOf`. `AC14.5`: an admin mark comment with no published `set` event yet (folder holds none) → `countedEventsOf` returns `[]`.
  - `AC8.4` (report half): `countedEventsOf` returns one body for a repo with a mark and no Clean accepts set event; `AC8.5`: `[]` with no mark.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test tests/bin-lib/engine/measure.test.js tests/bin-lib/engine/report-measure.test.js`
Expected: FAIL after Step 1 (`markOf` is not a function).

- [ ] **Step 3: Implement** the three `measure.js` functions and `report.countedEventsOf` per Interfaces (`countedEventsOf`: `readInputs` → `readEvents` → `itemFacts(read.events)` → repos from `count-mark` set events → `markOf` → `countSince({ facts, repo, mark, isLand })` → `countedEvent`). Add `counted` beside every `'measured'` self-publication skip: `measure.js` `newest` (line ~286), `report.js` `itemFacts` (line ~62) and `timeSplit` (line ~218); exclude `counted` events from the repo set `figures` builds (line ~521). Verify the set with `git grep -n "'measured'" -- plugin/bin/lib/engine` — each hit is a validator, the event builder, or now paired with `counted`.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `node --test tests/bin-lib/engine/measure.test.js tests/bin-lib/engine/report-measure.test.js tests/bin-lib/engine/report.test.js tests/bin-lib/engine/report-stand-in.test.js`
Expected: PASS (`report-expected.txt` unchanged).

- [ ] **Step 5: Commit** `Count questions and merged items from the mark — #6953 counted bodies from the events`.

### Task 4: Publish the count with the readings

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/loop.js` (`publishMeasures` gains `readCounted = report.countedEventsOf`; `runLoop`'s call at line ~747 passes `readCounted: deps.countedEventsOf || report.countedEventsOf`)
- Test: `tests/bin-lib/engine/loop-measure.test.js`

**Interfaces:**
- Consumes: `report.countedEventsOf(dir, { now })` from Task 3.
- Produces: `publishMeasures({ ..., readCounted })` still returns `{ worked, appended }`, `appended` counting both kinds. Memory key for a count: `` `counted ${body.repo} ${body.markedAt}` `` in the same `state.last` map.

- [ ] **Step 1: Write the failing tests** (reuse the file's `seed`/`rig` helpers; add a mark set event to a scenario):
  - `AC8.1`: first pass appends one `counted` event; a pass under ten minutes later appends nothing; `AC8.2`: a pass ten minutes later with no change appends nothing, after a new merged item appends one; `AC8.3`: a fresh `state` (new engine process) appends the unchanged count once more; `AC8.4`: a repo with a mark and no Clean accepts switch-on gets its `counted` event; `AC8.5`: no mark → no `counted` event.
  - `AC9.2`: after a second mark event, the next pass's `counted` carries the second `markedAt`, and no event written after it carries the first.
  - Review Focus 5: `readCounted` throwing → the measured reading still appends and one line `the count from your mark could not be worked out: …` is said; `read` throwing → the count still appends.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test tests/bin-lib/engine/loop-measure.test.js`
Expected: FAIL after Step 1 (no counted events written).

- [ ] **Step 3: Implement** a second read in its own `try` (fault line `the count from your mark could not be worked out: ${text(err)}`), appended with the same refused-or-fs-fault handling (line `a count from your mark could not be written: ${text(err)}`) and the same text-changed memory. A failed measured read now skips only the measured bodies (same fault line, ` the stand-ins measure could not be worked out: …`); the counted read and its appends still run in that pass, and a failed counted read leaves the measured appends untouched. The measured lines and keys are otherwise unchanged. #6879 is still open, so the publisher's rule as it stands applies.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `node --test tests/bin-lib/engine/loop-measure.test.js tests/bin-lib/engine/loop.test.js`
Expected: PASS.

- [ ] **Step 5: Commit** `Publish the count from the mark with the readings — #6953 loop`.

### Task 5: The count in `engine report`

**Role:** integration

**Files:**
- Modify: `plugin/bin/lib/engine/report.js` (`figures`' stand-ins repo set also takes every repository with a mark in force, and each `stands` entry gains `count`; `standLines` prints the count inside that repository's block)
- Test: `tests/bin-lib/engine/report-measure.test.js`

**Interfaces:**
- Consumes: `measure.markOf`, `measure.countSince`, `measure.kindsLargestFirst`, `measure.KIND_LABEL`.
- Produces: each `figures(...).stands` entry gains `count: { mark, count } | null` — `null` with no mark in force; the stand-ins repo set is the period's repositories plus every repository in `facts.events` with a mark in force (sorted by slug, as today). The count is worked out when the report runs, never read from a `counted` event. No new heading words (plan review, decided by the user: Reading A).

- [ ] **Step 1: Write the failing tests** (render through `runReport` as the file already does):
  - `AC13.1`: with the Task 3 fixture's mark, the repository's `stand-ins measure · r` block holds, after its own lines and before its blank line, the two lines
    ```
      since your mark (2026-12-10T12:00:00.000Z): 2 questions · 1 merged items
      by kind: acceptances, needs reading: 1 · holds on the way to Merge: 1
    ```
    (`markedAt` through `safe`; no other new line). A marked repository where Clean accepts was never switched on prints its existing `stand-ins measure · r: Clean accepts was never switched on here` line followed by the two count lines; a marked repository outside the period gets that block too. `AC13.2`: kinds largest first, ties in `KIND_ORDER` order. `AC13.3`: no mark → neither line, and the report output is byte-identical to today's (`fixtures/report-expected.txt` unchanged). `AC13.4`: a stale `counted` event in the file with other figures does not change the printed numbers. `AC13.5`: a mark with no item merged since prints `since your mark (…): 0 questions · 0 merged items` and no `by kind:` line.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test tests/bin-lib/engine/report-measure.test.js`
Expected: FAIL after Step 1.

- [ ] **Step 3: Implement** the repo-set union and `count` in `figures`/`standsFigures`, and print the two lines from `standLines` (both its never-switched-on branch and its full branch), before the block's blank line.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `node --test tests/bin-lib/engine/report-measure.test.js tests/bin-lib/engine/report.test.js`
Expected: PASS.

- [ ] **Step 5: Commit** `Print the count from your mark in engine report — #6953`.

### Task 6: The `count-mark` capability

**Role:** transcription

**Files:**
- Modify: `plugin/bin/lib/engine/word.js` (append `Object.freeze({ name: 'count-mark' })` to `KNOWS`)
- Modify: `docs/engine-files.md` (knows list: ``- `count-mark`, added by The count's mark in the engine (#6953); the hub draws the Count from now control``)
- Test: `tests/bin-lib/engine/word.test.js`

- [ ] **Step 1: Write the failing test** `AC11.1`: `assert.deepStrictEqual(KNOWS.find((e) => e.name === 'count-mark'), { name: 'count-mark' })`; append `'count-mark'` to AC13.1's pinned name list; change the "Deliverable 7" test from `names.slice(-2)` to asserting `names.indexOf('priority-first') === names.indexOf('set-aside') + 1` (it pinned the list's tail, which an appended name breaks).
- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test tests/bin-lib/engine/word.test.js`
Expected: FAIL after Step 1.
- [ ] **Step 3: Implement** the entry and the doc line.
- [ ] **Step 4: Run the tests to verify they pass**

Run: `node --test tests/bin-lib/engine/word.test.js tests/bin-lib/engine/engine-files-doc.test.js`
Expected: PASS.
- [ ] **Step 5: Commit** `Name count-mark in the engine's word — #6953`.
