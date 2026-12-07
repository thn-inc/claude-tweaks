# The engine's word event Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `engine run` writes one `word` event (version and what it knows) at most once a minute when it has written nothing else, and once at its first pass, so the hub can read a machine's last word.

**Architecture:** A new closed event kind `word` in `shapes.js`, written through `appendEvent` by a new `word.js` (`sayWord`, `KNOWS`). The decision to write is read from the log's newest events (a new `events.js` tail reader), so it survives a restart. `runLoop` makes exactly one `sayWord` call per pass; `report.js`'s `readEvents` counts `word` events apart so no report figure, period or old-merge-check reader changes.

**Tech Stack:** Node 18+, `node --test`, markdown docs.

**Spec:** record #6807 (the spec body composed for it; its Acceptance Criteria are numbered AC1-AC13 below).

## Global Constraints

- The kind is named `word`; helpers are `sayWord` and `KNOWS`, never `WORDS` (that is `answers.js`'s).
- `WORD_EVERY_MS` is 60,000; times compared in milliseconds (`Date.parse(at)` against `files.msOf(now)`).
- `word` event: `repo` and `item` both null; `version` a non-empty string; `knows` an array of `{name, rule?}`, `name` matching `^[a-z][a-z0-9-]*$`, no name twice, `rule` an integer >= 1; the list is open (unknown names validate).
- Only `engine run` writes a word; `engine once` writes none. No dependency flag may switch the word off to keep existing tests unchanged.
- `KNOWS` holds exactly the entries of features already on main when this is built; an empty list is valid. Check each name in the spec's names table against any sibling part already merged (#6806, #6808, #6809, #6811, #6813, #6815, #6816) and keep the merged name where it differs.
- Kind count pins are written "one more than main has when this part merges", never a fixed number. Run `git fetch` and read main's `EVENT_KINDS.length` at build time (12 at plan time, so 13; #6814 and #6816 add one each the same way).
- Every path written in repo files is relative to the repository root.

## Review Focus

- A clock set back (a line dated later than `now`): skipped, one extra word at most (AC8).
- An engine restarted within the minute: no second word at its first call (AC7); restarted after 60 s: one word at once even while busy.
- A machine-level `waiting` wait with `word` events inside it: the report's time split and `now` must not move (AC12).
- A log with a cut-off last line or unparseable lines in the tail: the reader skips them (Task 1 test).
- A paused loop and a token-read idle loop both say the word, once per pass (AC9).

---

## Premise probes (done at planning time)

The spec has no `ASSUMPTION — verify at build:` bullets. Facts re-probed against the checkout and folded in as corrections:

- The count "twelve" is written in **six** places, not four: the four the spec names plus `docs/engine-files.md:58` ("The closed set of twelve kinds.") and `docs/journeys/change-an-engine-file-shape-6382.md:48` ("a closed set of twelve"). Neither is pinned by a test, so both are updated by hand in Task 2.
- `docs/engine-files.md`'s Event kinds table rows are checked by `engine-files-doc.test.js:73-77` against `EVENT_KIND_REQUIRED` in order, so the `word` row must read `` `version`, `knows` ``.
- Other engine readers of `events.jsonl` (`status.js:56-58`, `accept.js:51-53` and `:430`, `admit.js:181-183`) filter on `repo === slug && item === number` or on `kind === 'refused'`; a `word` event (repo null) never matches, so none needs a change. Only `report.js` (and through it `period.js:373` and `old-check.js:165`) reads every event of any kind.
- Existing `runLoop` tests that see the new line: `tests/bin-lib/engine/loop.test.js` "AC4.1: the loop touches the liveness file every 30 seconds" (`assert.deepStrictEqual(w.events(), [], ...)`) and "a held item in a repository the token gate leaves out is not resumed" (`w.events().length` unchanged). All other `w.events()` uses filter by kind. `engine once` tests are untouched.
- Return-shape widening (`readEvents` gains `words`): no test deep-equals the whole result (`report.test.js:34-132` and `period.test.js:35` read single fields), and the only prose citing a derived count is `report.js:602`'s "events read" line, which keeps counting every line. That count is pinned byte for byte by the golden fixture `tests/bin-lib/engine/fixtures/report-expected.txt` (line 34, `events read 16 · malformed 0 · of an unknown kind 0`), compared by `report.test.js` "AC1.1: the report computed from the example events matches the checked-in output" and also read by `baseline.test.js`. The new example line makes it 17; Task 4 updates the fixture. Between Task 1 and Task 4 that golden test is expected red (`readEvents` still puts the word, dated later than every other example line, into `events`, so `now` moves too).
- The cc-router carrier lookup `gh search code "events.jsonl" --repo thn-inc/terminal-config` runs and returns Go files under `tui/` (for example `tui/cmd/cc-router/agent_events.go`); which one carries the engine's `events.jsonl` is unverified and is Task 5's job. This is a stated risk, not a downgrade: Task 5 reads the live source.

---

### Task 1: `word` kind in the validator, the example and the tail reader

**Files:**
- Modify: `plugin/bin/lib/engine/shapes.js` (`EVENT_KINDS`, `EVENT_KIND_REQUIRED`, `FIELD_TYPES.event`, `validateEvent`)
- Modify: `plugin/bin/lib/engine/events.js`
- Modify: `plugin/engine/examples/events.jsonl`
- Test: `tests/bin-lib/engine/shapes.test.js`
- Test: `tests/bin-lib/engine/events.test.js`

**Interfaces:**
- Produces: `EVENT_KINDS` includes `'word'`; `EVENT_KIND_REQUIRED.word = ['version','knows']`; `FIELD_TYPES.event.version = ['string']`, `.knows = ['array']`.
- Produces: `events.newestEvents(dir) -> object[]`, the parsed events of the last `DEDUP_LINES` lines of `events.jsonl`, oldest first, lines that do not parse (or are not objects) skipped, `[]` when the file is absent. `recentKeys` and it share one private tail read.

- [ ] **Step 1: Write failing tests in `shapes.test.js`**, each named with its clause id:
  - a `wordEvent(over)` helper builds `{v:2,key:'k1',at:'2026-12-09T12:41:00.000Z',repo:null,item:null,order:null,account:'a1',kind:'word',version:'6.191.0',knows:[]}`.
  - `test('AC1.1: a word event validates ...')`: `validateEvent` is `{ok:true,errors:[]}` for `knows: []`; `version: 'unknown'`; `version: '6.191.0-dev+abc1234'`; `knows: [{name:'answers-while-working'},{name:'clean-accepts',rule:1}]`.
  - `test('AC1.2: a malformed word event is rejected, each error naming its field')`: `ok:false` with an error naming the field (`version`, `knows`, `knows[0]`, `knows[0].name`, `knows[1].name`, `knows[0].rule`, `repo`, `item`) for: no `version`; `version: ''`; `version: 6`; no `knows`; `knows: {}`; `knows: ['x']`; entry `{}`; `name: 'Bad_Name'`; two entries named `a`; `rule: 0`; `rule: 1.5`; `repo: 'a/b'` with `item: null`; `repo: 'a/b'` with `item: 1`; `repo: null` with `item: 1`.
  - `test('AC2.1: the list is open')`: `knows: [{name:'something-later'}]` validates.
  - `test('AC3.1: EVENT_KINDS gains exactly word')`: the set equals the previous twelve kinds plus `word`, and the length pin at line 136 becomes main's count plus one.
  - `test('AC3.2: the examples gain exactly one line, a word event, and every line validates')`: update `parsed.length` 16 to 17; the kind-set equality at line 52 stays (it needs the example line); exactly one `word` line.
- [ ] **Step 2: Write failing tests in `events.test.js`** for `newestEvents`: absent file gives `[]`; events come back oldest first; more than 200 lines returns the last 200 only; a non-JSON line and a JSON `null` or array line are skipped; a last line with no newline still parses.
- [ ] **Step 3: Run** `node --test tests/bin-lib/engine/shapes.test.js tests/bin-lib/engine/events.test.js`, with output redirected to a file in the scratchpad, never into the repo. Expected: FAIL.
- [ ] **Step 4: Implement in `shapes.js`.** Add `'word'` to `EVENT_KINDS`, `word: Object.freeze(['version','knows'])` to `EVENT_KIND_REQUIRED`, `version: ['string']` and `knows: ['array']` to `FIELD_TYPES.event`. In `validateEvent`, for `event.kind === 'word'`: error `word event requires a null repo and item` when `repo` or `item` is present and non-null; `version must not be empty` when it is an empty string; when `knows` is an array, per entry `knows[i] must be an object`, `knows[i].name must match ^[a-z][a-z0-9-]*$`, `knows[i].name {name} appears twice`, `knows[i].rule must be an integer of at least 1` (`rule` optional). Every message names the field path.
- [ ] **Step 5: Implement `newestEvents` in `events.js`.** Extract `recentKeys`'s backward chunk read into one function returning the text of the last `DEDUP_LINES` lines (plus `size`, `endsInNewline`); `recentKeys` and `newestEvents(dir)` both call it, keeping the `files.refuseLink(file) === 'file'` guard. Export `newestEvents`.
- [ ] **Step 6: Append one example line** to `plugin/engine/examples/events.jsonl`: the `word` line from the spec (`"kind":"word","version":"6.191.0","knows":[{"name":"answers-while-working"}]`, `repo` and `item` null, a key shaped like the other lines').
- [ ] **Step 7: Run** the two test files again. Expected: PASS. (`report.test.js`'s golden test is red from here until Task 4; do not run it yet.)
- [ ] **Step 8: Commit** `Add the word event kind and the newest-events reader — the engine's own word (#6807)`.

### Task 2: Docs, count pins and the release-compat pin

**Files:**
- Modify: `docs/engine-files.md`
- Modify: `docs/journeys/change-an-engine-file-shape-6382.md`
- Test: `tests/bin-lib/engine/engine-files-doc.test.js`
- Test: `tests/bin-lib/engine/release-compat.test.js`

**Interfaces:** consumes Task 1's kind. Produces the doc rows the doc test derives from `EVENT_KINDS`.

- [ ] **Step 1: Update tests first.** In `engine-files-doc.test.js`: `COUNT_WORDS` (line 129) already reaches fourteen (extend it if main's count plus one exceeds it); `test('AC3.3: the Event kinds table gains one row and Versions and change states main's count plus one')` is the existing `assertDocMatchesCode` path run on the edited doc; `test('AC3.4: the count-word mutation is main's count plus one')` changes the mutation at line 203 to replace `'are a closed set of {main's count plus one in words} kinds'` with `'nine kinds'` (the `shapes.test.js` length pin is AC3.1 in Task 1). In `release-compat.test.js` replace line 165's equality with `test('AC4.1: every release-1 kind is still in EVENT_KINDS')` using an `assertKindsKept(kinds, kinds1)` helper (message "a release-1 event kind was removed"), update the header comment (lines 3-5) from "the event kinds are unchanged" to "no event kind is removed", and add to the go-red test that `assertKindsKept` throws on `S.EVENT_KINDS` without `resumed`.
- [ ] **Step 2: Run both files. Expected: FAIL** (the doc has no `word` row and its count word is still twelve).
- [ ] **Step 3: Edit `docs/engine-files.md`.** Event kinds table: add `` | `word` | `version`, `knows` | ``. Lines 58 and 209: replace "twelve" with main's count plus one in words. After the table add the `word` rules: `repo`/`item` null; `version` a non-empty string, shown and never compared; `knows` entries `{name, rule?}` with the name pattern, no duplicate names, an open list; the spec's names table; and "What the hub can rely on" (the last word's time is the newest event of any kind; version and list are the newest `word` event's; a word at the first pass of every `engine run` process; some event at least every 90 s between turns; no word during a worker turn of an engine whose list lacks `answers-while-working`; one writer per folder). In Versions and change state that a copy of the validator rejects `word` until it re-copies, and name both readers: the hub's event intake (`thn-inc/dispatch`, takes it with "The Engines page") and cc-router's agent (`thn-inc/terminal-config`, on its next copy from a named release). The `events.jsonl` row's carrier sentence is completed in Task 5.
- [ ] **Step 4: Edit the journey doc** line 48: "closed set of twelve" to main's count plus one in words.
- [ ] **Step 5: Run** `node --test tests/bin-lib/engine/shapes.test.js tests/bin-lib/engine/engine-files-doc.test.js`. Expected: PASS (AC3.5: this command passes). Then `node --test tests/bin-lib/engine/release-compat.test.js`. Expected: PASS (AC4.1). Revert-prove AC4 once: drop `resumed` from the kinds handed to the check and see it red.
- [ ] **Step 6: Commit** `Document the word kind and loosen the release-1 kind pin — a kind may be added (#6807)`.

### Task 3: `word.js` and `KNOWS`

**Role:** integration
**Review risk:** high

**Files:**
- Create: `plugin/bin/lib/engine/word.js`
- Test: `tests/bin-lib/engine/word.test.js` (new)

**Interfaces:**
- Consumes: `events.appendEvent({dir, event, now, account})`, `events.newestEvents(dir)`, `files.engineVersion()`, `files.msOf(now)`.
- Produces: `KNOWS` (frozen array of frozen `{name, rule?}`), `WORD_EVERY_MS = 60000`, `sayWord({dir, now, account, first = false, knows = KNOWS, version = files.engineVersion()}) -> {written: boolean}`. The header comment holds the hub-reliance bullets (same text as the docs).

- [ ] **Step 1: Write `word.test.js`** with a fake clock (ms) and a temp engine folder:
  - `test('AC5.1: the first call on an empty folder writes one word')`: `first: true` writes one event: `kind 'word'`, `version === files.engineVersion()`, `knows` deep-equals `KNOWS`, `repo`/`item` null, the caller's account.
  - `test('AC6.1: 30 s after its own word writes nothing')`, `test('AC6.2: 59.999 s after writes nothing')`, `test('AC6.3: exactly 60 s after writes one more')`: `first: false`.
  - `test('AC6.4: another event 59.999 s before writes nothing')`, `test('AC6.5: another event exactly 60 s before writes one')`.
  - `test('AC7.1: first call, newest non-word 10 s old and no word under 60 s, writes one')`; `test('AC7.2: first call with a word 30 s old writes none')`; `test('AC7.3: first call with a word exactly 60 s old writes one')`.
  - `test('AC8.1: a line dated after now is skipped')`: only a `word` event dated 5 minutes after `now`, `first: false` writes one. A line with an unparseable `at` is skipped as if absent.
  - `test('AC13.1: KNOWS is frozen, its names are valid and unique, and the list is pinned')`: `Object.isFrozen(KNOWS)` and of each entry; each name matches the pattern; no name twice; `assert.deepStrictEqual(KNOWS.map((e) => e.name), [<names of features on main>])` (an empty array when none is on main; a part that adds an entry updates this pin).
- [ ] **Step 2: Run. Expected: FAIL** (module missing).
- [ ] **Step 3: Implement `sayWord`.** Read `events.newestEvents(dir)`; drop events whose `Date.parse(at)` is NaN or `> nowMs`; with `first: false` write when none is left or `nowMs - newestMs >= WORD_EVERY_MS` (newest = latest `at`); with `first: true` write unless a `word` event has `nowMs - wordMs < WORD_EVERY_MS`. The event is `{kind:'word', repo:null, item:null, version, knows}` through `appendEvent`; a throw propagates (it ends `engine run`, as every other event write does).
- [ ] **Step 4: Run. Expected: PASS** (AC5-AC8, AC13).
- [ ] **Step 5: Commit** `Add sayWord and the list of what the engine knows — the word's writer (#6807)`.

### Task 4: One `sayWord` call per pass, and the report keeps words apart

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/loop.js`
- Modify: `plugin/bin/lib/engine/report.js`
- Test: `tests/bin-lib/engine/loop.test.js`
- Test: `tests/bin-lib/engine/report.test.js`
- Test: `tests/bin-lib/engine/engine-cli.test.js`
- Modify: `tests/bin-lib/engine/fixtures/report-expected.txt` (golden output; also read by `tests/bin-lib/engine/baseline.test.js`)
- Read only: `plugin/bin/engine.js` (no change: `engine once` stays up for some waits but only `runLoop` calls `sayWord`)

**Interfaces:**
- Consumes: `word.sayWord`, called by `loop.js` as `word.sayWord(...)` through the module object so a test can wrap it.
- Produces: `readEvents(text, {process}) -> {events, words, malformed, unknown, read}`, `words` a number; a `word` line that validates is counted in `words` only, one that fails validation is `malformed` as any other.

- [ ] **Step 1: Write failing tests.**
  - `report.test.js`: `test('AC12.1: word events stay out of readEvents events')`: a file with a machine-level `waiting` `no-allowance` at 10:00, `word` events at 10:01, 10:02, 10:03 and a `started` at 10:10: the file is written in this line order: `waiting`, `started`, then the three `word` lines (`readEvents` sorts by time and stamps each event with its file `line`, so each kept event has the same `line` in both files and the deep-equal holds); `readEvents(...).events` deep-equals that of the same file without the three words, `words === 3`, `unknown` empty. `test('AC12.2: the time split, now and the unknown-kind line are unchanged')`: `runReport` over both files gives the same time split and `now`, and its text contains `of an unknown kind 0`. A `word` line with no `version` goes to `malformed`, not `words`.
  - `loop.test.js`: a `wordCalls(t)` helper wraps the `word` module's `sayWord` with a spy recording `first` and restores it in `t.after`. `test('AC9.1: four passes 30 s apart leave two words 60 s apart and four sayWord calls')`: `onSleep` does `w.tick(30000)` and returns `'stop'` at the fourth sleep (`n > 3`: `say()` runs at the top of each pass, before its nap, so passes run at t = 0, 30, 60, 90 s and no fifth), no candidates; two `word` events 60 s apart, spy calls `[true,false,false,false]`. `test('AC9.2: the same holds for a paused loop and for the token-read idle loop')`: a pause created first; and a `runTestCommand` that does not deny the token read; each stops at the fourth sleep as above. `test('AC10.1: an event the engine wrote itself counts')`: word at t = 0 (pass 1); tick 55 s; the turn at 55 s appends a non-word event through `events.appendEvent`; tick 10 s; the pass at 65 s writes no word (the word is 65 s old, so only the turn's own event, 10 s old, explains the silence). Prove it by reverting `sayWord` to count only `word` events and seeing this test red.
  - `engine-cli.test.js`: `test('AC11.1: engine once writes no word')`: `engine once #N` in the engine-world harness leaves no line with `kind === 'word'`.
- [ ] **Step 2: Update the two existing `loop.test.js` tests** that now see a word: in "AC4.1" replace `assert.deepStrictEqual(w.events(), [], ...)` with a check that the events that are not `word` are `[]` and exactly one word was written (the clock is fixed); in "a held item in a repository the token gate leaves out is not resumed" compare counts of non-word events.
- [ ] **Step 3: Run the three files. Expected: FAIL.**
- [ ] **Step 4: Implement `loop.js`.** `const word = require('./word')`. In `runLoop` declare `let saidFirst = false` and `const say = () => { const first = !saidFirst; saidFirst = true; word.sayWord({ dir, now: deps.now, account, first }); }`. Call `say()` as the first statement of each turn of the token-read idle `for (;;)` (before `halt()`) and of the main `for (;;)` (before `pause.readPause(dir)`). No other call site.
- [ ] **Step 5: Implement `report.js`.** In `readEvents` start `words: 0`; when `checked.ok`, `at` parses and `kind === 'word'`, increment `out.words` instead of pushing to `events`. `render`'s "events read" line is unchanged (it counts every line).
- [ ] **Step 5b: Update the golden fixture** `tests/bin-lib/engine/fixtures/report-expected.txt`: line 34 becomes `events read 17 · malformed 0 · of an unknown kind 0`; every other line stays unchanged once words are kept apart (a diff of the regenerated report against the file must show only that line).
- [ ] **Step 6: Run** `node --test tests/bin-lib/engine/loop.test.js tests/bin-lib/engine/report.test.js tests/bin-lib/engine/baseline.test.js tests/bin-lib/engine/engine-cli.test.js tests/bin-lib/engine/period.test.js tests/bin-lib/engine/old-check.test.js`. Expected: PASS. Revert-prove: drop the `report.js` words branch and see AC12 red.
- [ ] **Step 7: Commit** `Say the word once per pass and keep it out of the report's events — the loop's call (#6807)`.

### Task 5: The carrier read, before the pull request leaves draft

**Files:**
- Modify: `docs/engine-files.md` (the `events.jsonl` row in Paths)
- Read only: `hub/packages/core/src/engineEvents.ts` in `thn-inc/dispatch` (another repository, no change here: it checks each line on its own and keeps the machine's other lines)

- [ ] **Step 1: Find the carrier.** `gh search code "events.jsonl" --repo thn-inc/terminal-config` (read-only; lists Go files under `tui/`); open the one that carries the engine's `events.jsonl` to the hub and read what it does with a line whose `kind` it does not know: carried, dropped alone, or the rest of the file or the batch refused.
- [ ] **Step 2: Write the result** into the `events.jsonl` row of `docs/engine-files.md` in one sentence. Gate: if the agent stops carrying the rest of the file, or refuses the whole batch, over one unknown line, the part does not merge until the agent takes `word`; say so on the pull request and stop.
- [ ] **Step 3: Run** `node --test tests/bin-lib/engine/engine-files-doc.test.js`. Expected: PASS. Then read the pull request's CI for the full-suite verdict.
- [ ] **Step 4: Commit** `Record what the carrier does with an unknown kind — the word's reader (#6807)`.

Proof(public-contract): the example word line validates under validateEvent; release-compat still passes every release-1 example, required list and field type and keeps every release-1 kind; the carrier result is recorded in docs/engine-files.md.

## Spec paths no task changes

- `plugin/bin/engine.js` (Gotchas: `engine once` stays up for some waits): read only. `engine once` must write no word, which holds because only `runLoop` calls `sayWord`; AC11.1 in Task 4 pins it, and no edit to `plugin/bin/engine.js` is needed.
- `hub/packages/core/src/engineEvents.ts` (Gotchas: the hub's intake in the other repository `thn-inc/dispatch`): not in this repository, so no task here changes it; the hub takes `word` with its own part, and Task 2's docs and Task 5's carrier read name that dependency.

## Self-review

- Spec coverage: AC1-2 Task 1; AC3-4 Task 2; AC5-8 and AC13 Task 3; AC9-12 Task 4; carrier deliverable Task 5; `newestEvents` Task 1; report separation Task 4.
- Names consistent: `sayWord`, `KNOWS`, `WORD_EVERY_MS`, `newestEvents`, `words`, `saidFirst`.
