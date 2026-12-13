# Held questions carry the worker's card and the item's title — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every `held` event carries an `about` object (the item's title, the worker's card lines Did/Decided/Open/Status, a gap hold's reading, an acceptance's open review notes), and the question the engine posts carries the same words, neutralized.

**Architecture:** One new module, `plugin/bin/lib/engine/about.js`, reads the item's folder and builds `about` (event form: path-scrubbed, as written) and the posted passage (one line per text, through `holds.modelText`). `postHold` (every hold), `askAccept` and the take-out's `askAgain` put `about` beside the question block, dropping it whole when the event line would pass 60,000 bytes. `holds.questionText` gains an optional `passage` input that only `postHold`'s path passes, so the deputy's input is byte-unchanged.

**Tech Stack:** Node 18+ CommonJS, `node --test`.

**Spec:** `.claude-tweaks/pipelines/archive/2026-12-11T080715-spec-6954/work/6954-spec.md` (record #6954)

Scope keywords: questionText, cardFields, HELD_EVENT_MAX, questions-carry-card

## Global Constraints

- The `held` event's new field is named `about` (object). Its keys, exactly: `title` (always, string, at most 256 characters, one line), `card` (always, null or object), `card.did`, `card.decided`, `card.open` (string, when the card has the label), `card.status` (`done`, `partial` or `gap`, when the card has the label), `reading` (gap hold with a reading, string, at most 2,000 characters), `reviewerNote` (acceptance with an open note, string, at most 2,000 characters), `openNotes` (with `reviewerNote`, integer >= 1). Never write an empty string for `reading` or `reviewerNote`: leave the key out.
- The capability name is `questions-carry-card` (no `rule`), appended to `KNOWS` in `plugin/bin/lib/engine/word.js`.
- The posted question's new lines, exactly: `What the worker left (its own words, not checked):`, `  Did: …`, `  Decided: …`, `  Open: …`, `  Status: …`, `  The worker's reading: …`, and `The worker left no card.` Placed after the `Checked by code:` line and the reviewer's reading line, before `The rule for this kind of hold:`.
- The acceptance question's new lines, directly after its `What changed:` line: `Left open, in the worker's words: "{open}"` and `The worker's status: {status}`, each left out when the card has no such text.
- The event's line in `events.jsonl` stays under 60,000 bytes (UTF-8, after JSON escaping); when it would not, `about` is left out whole.
- `about` is never put on any wire allow-list and is never a top-level `card`/`reading`/`note`/`title`/`account` field. Say why in a comment where `about` is built and in `docs/engine-files.md`.
- The question block (`question` on the event) and the deputy's input do not change. Do not widen `cardResult`'s cuts in `build.js`.
- The engine derives no answer, rule, mark or action from `about` or the passage.

Governing project skills (quoted verbatim, from `.claude/skills/`):

- `versioned-contract-release-fixture`: "| `FIELD_TYPES` (`assertTypesUnchanged`) | add a new field | change a known field's types, or drop a shape |" — "Every validator accepts unknown extra fields (`shapes.js` header), which is what makes adding a field safe for a copied older validator." — "`tests/bin-lib/engine/engine-files-doc.test.js` pins `docs/engine-files.md`'s tables and lines to the same exports, so a shape change updates the doc in the same commit." — "Editing `release-1/` or widening `REQUIRED_1`, `FIELD_TYPES_1` or `VALUE_SETS_1` to make the test pass | It erases the record of what other repositories already copied".
- `engine-output-path-scrubbing`: "The `waiting` or `held` event leaves the machine (other repositories and readers copy the events files), so it holds no path of this machine." — "Text a model wrote that is published (an outside defect filed as a public issue) or written to an event (the reviewer's readings on a `finished` event) goes through three steps in order: the path scrub, then `redactOrWithhold` from `plugin/bin/lib/walkthrough/redact.js`, then a cut" — "A new comment that carries a model's words goes through `holds.modelText` (or `modelWords` when it needs a fallback for text that was only references), not `neutralize` alone." — "Build the expected event text with `path.join('<engine folder>', 'allowance.json')` ..., never a literal `/`".
  Applied here: the event's texts go `s.scrub` then `redactOrWithhold` (a non-secret text comes back as written, so AC8 holds), then the cuts this spec names.
- `windows-checkout-test-parity`: the card reader splits on `\r?\n` and keeps `\n` between kept lines; a CRLF card test builds its input from the LF text.

## Review Focus

1. A card label line inside another label's wrapped text (e.g. a line starting `Did:` inside Open's wrap) — the validated card forbids a repeated label, so the reader takes the first occurrence of each label and the section runs to the next `CARD_LABELS` line; pinned in Task 1.
2. A card read that throws (permissions) must not be reported as "no card": `about` is left out of the event (a reader treats the account as unknown, as for an older engine) and the question's passage is the one line `The worker's card could not be read.`; pinned in Task 1 (`aboutOf` returns `{ unreadable: true }`) and Task 3. Settled at plan review, see the spec's Plan Review Clarifications.
3. A planted `/answer merge` card line must not change the answers or the item's state; pinned in Task 3.
4. A CRLF card: texts keep `\n` line breaks, no stray `\r`; pinned in Task 1.
5. A note or title holding a newline: the title becomes one line; each note becomes one line so `reviewerNote`'s line count matches the notes kept; pinned in Task 1.

---

### Task 1: The `about` reader

**Role:** integration
**Review risk:** high

**Files:**
- Create: `plugin/bin/lib/engine/about.js`
- Test: `tests/bin-lib/engine/about.test.js`

**Interfaces:**
- Produces (all exported from `about.js`):
  - `TITLE_MAX = 256`, `TEXT_MAX = 2000`, `LINE_MAX = 60000`
  - `cardSections(text: string) -> { did?, changed?, decided?, open?, status? }` — each key present only when the card carries the label. A label's text is the rest of its line plus every following line up to the next line starting with any `shapes.CARD_LABELS` entry, trimmed, `\n` between lines (split on `\r?\n`, BOM stripped). `status` is the text after the LAST `STATUS:` line, trimmed, as `cardResult` reads it.
  - `cardReading(text: string) -> string | null` — the text after `Reading:` (case-insensitive, as `cardResult`'s `/^\s*Reading:/i`) inside the `Open:` section and the lines after it up to `STATUS:`, joined by single spaces (`/\s+/g` → `' '`, trimmed), cut at `TEXT_MAX`; null when there is no Reading line or nothing is left.
  - `aboutOf(s, { gap = false, notes = null } = {}) -> object` — reads `checkpoint.readAdmit(s.itemDir)` and `checkpoint.readCard(s.itemDir)`. When the card read throws it returns `{ unreadable: true }` (a marker object, never written to an event). A null admit (no `admit.json`), an admit read that throws, or an admit with no `issue.title` gives `title: ''` and the card is still read. `title`: one line (whitespace runs → one space), scrubbed, cut at `TITLE_MAX`. `card`: null when the folder holds no card; else `{did, decided, open, status}` from `cardSections` (no `changed`), each text through `ev(s, t)` = `redactOrWithhold(s.scrub(t)).text` cut at the card limit (`s.proc.handoffCard`, else 4000; `makeState` puts the process at `s.proc`); `status` kept only when in `shapes.CARD_STATUSES`; an empty text is left out. `gap: true` adds `reading` = `cardReading` of the saved card through `ev`, cut at `TEXT_MAX`, only when non-empty. `notes` (array of raw note texts, non-empty) adds `reviewerNote` and `openNotes` per AC4: each note through `ev` and made one line; join whole notes with `\n` while the total stays <= `TEXT_MAX`; a first note alone over `TEXT_MAX` is cut at `TEXT_MAX` and is the only one; `openNotes = notes.length`.
  - `passageLines(about: object) -> string[]` — `['The worker\'s card could not be read.']` for `{ unreadable: true }`; `['The worker left no card.']` for `card: null`; else the heading `What the worker left (its own words, not checked):` then `  Did: `, `  Decided: `, `  Open: `, `  Status: ` (present keys only, that order) each followed by `holds.modelText(text)`, then `  The worker's reading: {holds.modelText(reading)}` when `reading` is present.
  - `withAbout(event: object, about: object | null) -> object` — `event` unchanged when `about.unreadable` is true or when `Buffer.byteLength(JSON.stringify({ ...event, about })) + ENVELOPE_ROOM > LINE_MAX`; else `{ ...event, about }`. `ENVELOPE_ROOM = 1024` covers the fields `checkpoint.move` adds (`v`, `key`, `at`, `repo`, `item`, `order`, `account`); before choosing it, read `checkpoint.move` and `item-state.js`'s `ev` and write in a comment each envelope field's largest form (a repository name is at most 140 characters, `owner/name`) and that their sum with JSON punctuation stays under 1024. A test builds the largest envelope those bounds allow and asserts its bytes are under `ENVELOPE_ROOM`.
- The module header comment says `about` is untrusted display text, never on the hub's wire allow-list (`ENGINE_WIRE_STRINGS` in thn-inc/dispatch), and why it sits beside the question block rather than in it.
- `about.js` requires `./checkpoint`, `./shapes`, `./holds` and `../walkthrough/redact`; no engine module that requires `about.js` is required by these (check: `holds.js` does not require `item-state`).

- [ ] **Step 1: Write the failing tests** in `tests/bin-lib/engine/about.test.js` (build `s` as `{ itemDir, scrub, proc: { handoffCard: 4000 } }` over a temp item folder written with `checkpoint.writeAdmit`/`checkpoint.writeCard`; look at `tests/bin-lib/engine/accept.test.js` for the existing fixture helpers):
  - `AC1.1 AC1.2 AC1.3: cardSections reads each label's text to the next label, line breaks kept` — a card with `Did: one` + a wrapped line `  two`, `Open: a` + `b`: `did === 'one\n  two'.trim()`-style exact strings, `status === 'partial'`.
  - `AC1.4: a label the card does not carry is left out of card` — a card with no `Decided:` line (hand-built text, not via validateHandoffCard): `!('decided' in card)`.
  - `AC1.1: aboutOf after a valid card holds the admitted title and the four texts` — deepStrictEqual `{ title, card: { did, decided, open, status } }`.
  - `AC2.1: no card writes card: null`.
  - `AC3.1 AC3.2 AC3.3: a gap card's reading is read whole from the saved card, joined by single spaces and cut at 2,000` — a 2,500-char reading over three lines: `about.reading.length === 2000`, no `\n`; a gap card with no Reading line: `!('reading' in about)`; `gap: false`: no `reading` key.
  - `AC4.1 AC4.2 AC4.3 AC4.4: notes fit whole, openNotes counts every note, a first note over 2,000 is cut alone, no notes no keys`.
  - `AC8.1 AC8.2: the event's texts are path-scrubbed and otherwise as written` — a Did line `Fixes #12 @someone <!-- [x](http://e.example) ${'$'}{dir}/f` keeps `#12`, `@someone`, and the dir is replaced by the scrubber's form (`path.join` expectation).
  - `AC11.1 AC11.2 AC11.3 AC11.4 AC11.5: withAbout leaves about out when the line would pass 60,000 bytes` — texts at their limits (title 256, card 4000 total, reading 2000, reviewerNote 2000, event `text` 4000) made of `'\u0001'` (escapes to six bytes): `!('about' in out)` and `Buffer.byteLength(JSON.stringify(out)) < 60000`; the same limits with plain `'a'`: `'about' in out`. Title over 256 is cut to 256.
  - `AC6.1 AC6.2 AC6.3: passageLines orders Did, Decided, Open, Status, drops a missing one, says no card, ends with the reading` — exact arrays.
  - Review Focus 1, 2, 4, 5: a repeated label line inside Open's wrap ends Open there; `aboutOf` returns `{ unreadable: true }` when `readCard` throws (stub `checkpoint.readCard` via `t.mock.method`) and `passageLines` of it is `['The worker\'s card could not be read.']`; a folder with a card but no `admit.json` gives `title: ''` and the card; a CRLF card (built from the LF text with `.replace(/\n/g, '\r\n')`) gives the LF texts; a title with `\n` becomes one line and a note with `\n` one line.
- [ ] **Step 2: Run to verify it fails** — `node --test tests/bin-lib/engine/about.test.js` → FAIL (Cannot find module).
- [ ] **Step 3: Implement `plugin/bin/lib/engine/about.js`** per the Interfaces block.
- [ ] **Step 4: Run to verify it passes** — same command → all pass.
- [ ] **Step 5: Commit** — `git add plugin/bin/lib/engine/about.js tests/bin-lib/engine/about.test.js && git commit -m "Add the about reader for held events (#6954) — title, card lines, reading, notes"` (two separate Bash calls if the worktree guard refuses `&&`).

### Task 2: The contract — shape, capability, doc, example

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/shapes.js` (`FIELD_TYPES.event` gains `about: ['object']`; `validateEvent` calls a new `aboutErrors` beside `deputyErrors`)
- Modify: `plugin/bin/lib/engine/word.js` (append `Object.freeze({ name: 'questions-carry-card' })` to `KNOWS`)
- Modify: `docs/engine-files.md` (a paragraph on `about` after the `question` block paragraph in Event kinds; a `knows` bullet)
- Modify: `plugin/engine/examples/events.jsonl` (one `held` line with `about`)
- Test: `tests/bin-lib/engine/shapes.test.js`
- Test: `tests/bin-lib/engine/word.test.js`
- Test: `tests/bin-lib/engine/engine-files-doc.test.js`
- Waived tests/bin-lib/engine/release-compat.test.js: run in Step 4 to prove the change is additive; never edited.
- Waived hub/packages/core/src/engineEventWire.ts: thn-inc/dispatch's file, the source of the 60,000-byte bound; read for the bound only, changed by thn-inc/dispatch#3917.
- Waived `tests/fixtures/engine/release-1/`: frozen; `release-compat.test.js` is only run, never edited.

**Interfaces:**
- Produces: `shapes.ABOUT_KEYS` (exported, frozen: `['title', 'card', 'reading', 'reviewerNote', 'openNotes']`) and `shapes.ABOUT_CARD_KEYS` (`['did', 'decided', 'open', 'status']`); `shapes.aboutErrors(about) -> string[]` (exported); `KNOWS` ending in `questions-carry-card`.

Proof(public-contract): the new field `about` is additive only — `release-compat.test.js` passes unchanged against the frozen `tests/fixtures/engine/release-1/` (no required list grows, no known field's types change), a `held` event with no `about` still validates (AC10.1), and `engine-files-doc.test.js` pins the doc's `about` keys to `ABOUT_KEYS` so a later rename goes red.

- [ ] **Step 1: Write the failing tests.**
  - `shapes.test.js`: `AC10.1 AC10.2 AC10.3: validateEvent takes a held event with or without about and refuses each bad about` — accepted: no `about`; `about` with all keys; `about` with an unknown key `extra`; `card: null`. Refused (one case each, asserting the error names the field): `about: 'x'`, `title: 3`, `card: 'x'`, `card: { did: 4 }`, `card: { status: 'done-ish' }`, `reading: 1`, `reviewerNote: null`, `openNotes: 0`, `openNotes: 1.5`.
  - `word.test.js`: `AC12.1: KNOWS lists questions-carry-card with no rule`; update the pinned list in `AC13.1` by appending `'questions-carry-card'` (the `slice(-2)` test for set-aside/priority-first moves to asserting their relative order, since the new name is now last).
  - `engine-files-doc.test.js`: `the document names every KNOWS entry and every about key` — each `word.KNOWS` name appears as a backticked bullet in the "Names a part adds to `knows`" list, and each of `shapes.ABOUT_KEYS` and each `card.{k}` for `shapes.ABOUT_CARD_KEYS` appears backticked in the `about` paragraph (read from the exports, not a literal list); add one go-red mutation to the file's mutation table ("the about paragraph's reading key removed"). If an equivalent pin already exists for `knows` names, extend it instead of adding a second.
- [ ] **Step 2: Run to verify they fail** — `node --test tests/bin-lib/engine/shapes.test.js tests/bin-lib/engine/word.test.js tests/bin-lib/engine/engine-files-doc.test.js` → the new cases FAIL.
- [ ] **Step 3: Implement.** `aboutErrors`: only the checks AC10 lists; keys it does not know pass. Doc paragraph: the table of the spec's Data / API Surface (field, present, type, meaning), the 60,000-byte rule and its source (the hub stores no line over 65,536 bytes), "an event with no `about` is from an engine that does not know this part, one whose line would have passed the bound, or one whose card could not be read — a reader treats the worker's account as unknown in all three; `card: null` is the known fact that the worker left no card", that the texts are the worker's and reviewer's words, path-scrubbed and otherwise as written, and that `about` is on no wire allow-list so it stays on the node. `knows` bullet: "`questions-carry-card`, added by Held questions carry the worker's card and the item's title (#6954); the hub draws the worker's account on the answer card; absent, today's card". Example line: a `gap` hold at `build` `implement` with `about` holding all of `title`, `card`, `reading`, written in the style of the two existing `held` lines (copy their envelope keys, a fresh `key`).
- [ ] **Step 4: Run to verify they pass** — the Step 2 command plus `node --test tests/bin-lib/engine/release-compat.test.js` → all pass.
- [ ] **Step 5: Commit** — the five modified files plus the three tests, message `Add the about field and questions-carry-card to the engine's contract (#6954)`.

### Task 3: Holds post the worker's passage and carry `about`

**Role:** judgment
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/holds.js` (`questionText` gains `passage = []`; `ask` passes `desc.passage`)
- Modify: `plugin/bin/lib/engine/item-state.js` (`postHold`)
- Test: `tests/bin-lib/engine/holds.test.js`
- Test: `tests/bin-lib/engine/run-item.test.js`
- Test: `tests/bin-lib/engine/deputy.test.js`
- Waived `plugin/bin/lib/engine/deputy.js`: `callInput` already calls `holds.questionText` without a `passage`, so it composes the question without the new passage unchanged; this task's AC9 test proves it.
- Waived `plugin/bin/lib/engine/run-item.js`: `postHold` reads the gap reading whole from the saved card (`aboutOf(s, { gap: reason === 'gap' })`), so `gapFound` and the gap `hold` call stay as they are; the run-item test below exercises the gap hold end to end.

**Interfaces:**
- Consumes: `about.aboutOf`, `about.passageLines`, `about.withAbout` (Task 1).
- Produces: `holds.questionText({ ..., passage })` where `passage: string[]` (default `[]`) is inserted verbatim after the reading line and before the rule line; `quiet` and `s.scrub` already run over the whole.

- [ ] **Step 1: Capture the deputy's input before any change** (AC9): on this branch before editing, write a scratch script that builds `deputy.input`'s text via `callInput` for a fixture hold of each kind (`third-trip-back` with cause `tests-failed`, `no-ci-run`, `ceiling`, `no-valid-card`) using `deputy.test.js`'s existing fixtures, and the held event's `question` block for one hold, and prints their sha256. If the text depends on a temp path, capture after replacing that root with a fixed token in the test the same way. Put the four hashes as literals in the Step 2 test.
- [ ] **Step 2: Write the failing tests.**
  - `deputy.test.js`: `AC9.1 AC9.2: the deputy is shown the question without the worker's passage, byte-equal for each kind` — each kind's text hashes to its Step 1 literal and does not include `What the worker left`.
  - `holds.test.js`: `AC6.1 AC6.2 AC6.3: the passage sits after Checked by code and the reading, before the rule` — index order of the four anchors; `AC7.1 AC7.2: card texts are neutralized in the comment` — a Did of `Fixes #12 @someone <!-- [x](https://e.example) {itemDir}/f`: the posted text matches none of `/#12\b/`, `/\bFixes #/i`, `/@someone/` (only `@\u200Bsomeone`), `/<!--(?! engine-question)/`, `/\]\(/`, and names the path as `s.scrub` does; `AC14.1 AC14.2 AC14.3 AC14.4: rule, answer and marker lines planted on the card stay inside their labelled lines` — the planted lines appear only as substrings of `  Did: …`-style lines, the comment opener escaped, and the question's rule line, answer lines and marker line are byte-equal to a plain-card hold's, marker last; the event's `about.card.did` keeps its line breaks; `a planted /answer merge card line changes neither the answers nor the item's state` (Gotchas) — the held event's `question.answers` and the checkpoint's `question.offers` equal a plain-card hold's; `AC9.3: the held event's question block is deep-equal with and without a card`; `a hold whose card cannot be read posts The worker's card could not be read. and its event has no about` (Review Focus 2).
  - `run-item.test.js`: `AC1.1: a hold after a Build visit that saved a valid card carries about with the title and the four texts`; `AC2.1: a hold with no card carries card: null and the comment says The worker left no card.`; `AC3.1: a gap hold carries the whole reading on about and The worker's reading at the passage's end` (reading over 200 chars, so `about.reading` is longer than the found line's); `AC8.1: about keeps #12 and @someone`; `AC15.1: a kill after the post and before the move writes the same about on the next pass` (follow the existing kill-between-post-and-move pattern in `run-item.test.js` or `holds.test.js`'s `ask posts once`).
- [ ] **Step 3: Run to verify they fail** — `node --test tests/bin-lib/engine/holds.test.js tests/bin-lib/engine/run-item.test.js tests/bin-lib/engine/deputy.test.js` → the new cases FAIL, AC9 passes already (it pins today's bytes).
- [ ] **Step 4: Implement.** In `postHold`: `const told = about.aboutOf(s, { gap: reason === 'gap' })`; `holds.ask(s, cp, { ...desc, passage: about.passageLines(told) })`; the event becomes `about.withAbout({ kind: 'held', ...where, reason, text, question, ...deputy/worker/notice }, told)` with `about` placed after `question`. Comment at the build site: why `about` is beside the block and never on the wire allow-list. `about.withAbout` already drops an `{ unreadable: true }` marker.
- [ ] **Step 5: Run to verify they pass** — the Step 3 command → all pass; then `node --test tests/bin-lib/engine/` → all pass.
- [ ] **Step 6: Commit** — `Post the worker's account in a hold's question and carry about on its event (#6954)`.

### Task 4: The acceptance and take-out questions carry `about`

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/accept.js` (`gather`, `questionText`, `askAccept`)
- Modify: `plugin/bin/lib/engine/take-out.js` (`askAgain`)
- Test: `tests/bin-lib/engine/accept.test.js`
- Test: `tests/bin-lib/engine/accept-take-out.test.js`
- Test (run only): `tests/bin-lib/engine/accept-stand-in.test.js`
- Test (run only): `tests/bin-lib/engine/stand-in.test.js`

**Interfaces:**
- Consumes: `about.aboutOf`, `about.cardSections`, `about.withAbout` (Task 1).
- `cardFields` keeps its exact return for Did, Changed and Decided (the first line after each label); the Open and Status texts come from `about.cardSections`. `gather`'s `card` gains `open: modelLine(s, sections.open)` and `status` (the card's status when in `shapes.CARD_STATUSES`, else null). `factLines` is NOT changed (the stand-in's comment shares it and keeps its bytes); `questionText` inserts the two lines directly after the `tail` line that starts `What changed:`.

- [ ] **Step 1: Write the failing tests.**
  - `accept.test.js`: `AC13.1 AC13.2 AC13.3: the acceptance question gains the Open and Status lines after What changed` — exact two lines in place; every line of today's question for the same facts is still present in order; a card with an empty Open (or no card) has neither line; `{open}` with `#12` is neutralized like Did. `AC4.1 AC4.2: an acceptance with open notes writes reviewerNote and openNotes` — two listed inside findings: `about.reviewerNote === 'a\nb'`, `openNotes === 2`; no listed note: neither key. `AC1.1: the acceptance held event carries about with title and card`. `AC15.1: a question found posted after a kill writes about built again from the folder`. `the stand-in's comment is unchanged` — its text for a card with Open/STATUS equals the text with those labels absent (factLines untouched).
  - `accept-take-out.test.js`: `AC5.1: the take-out's second question writes about with the title and the card, or card: null`.
- [ ] **Step 2: Run to verify they fail** — `node --test tests/bin-lib/engine/accept.test.js tests/bin-lib/engine/accept-take-out.test.js` → new cases FAIL.
- [ ] **Step 3: Implement.** `askAccept`: `about.aboutOf(s, { notes })` where `notes` are the raw `text` of findings with `inside && state === 'listed'`, in the findings' order (a non-string text becomes `NO_TEXT`), passed only when non-empty; event through `about.withAbout`. `askAgain`: `about.withAbout(event, about.aboutOf(s))` (an unreadable card leaves `about` out there too). A findings read that throws leaves `notes` out (the mark already fails closed).
- [ ] **Step 4: Run to verify they pass** — Step 2 command, then `node --test tests/bin-lib/engine/` → all pass.
- [ ] **Step 5: Commit** — `Carry about on the acceptance and take-out questions, with the card's Open and Status lines (#6954)`.

### Task 5: Scope sweep — the scope keywords' other hits

**Role:** integration

Added by Common Step 1.5 (scope-creep `add-to-plan`): the plan's scope keywords match these files outside Tasks 1-4. Each is expected to need no change; this task confirms it against the finished branch and changes a file only where the keyword hit describes behavior this branch changed.

**Files:**
- Modify: `docs/reference/step-yield.md`
- Modify: `docs/superpowers/plans/2026-12-01-merge-station-6386.md`
- Modify: `docs/superpowers/specs/2026-12-10-one-click-answering-from-the-hub/design.md`
- Modify: `plugin/bin/lib/engine/deputy.js`
- Modify: `plugin/bin/lib/engine/stand-in.js`
- Modify: `plugin/bin/lib/timing/step-yield.js`
- Modify: `tests/bin-lib/engine/accept-stand-in.test.js`
- Modify: `tests/bin-lib/engine/deputy-load-order.test.js`
- Modify: `tests/bin-lib/engine/stand-in.test.js`
- Modify: `tests/bin-lib/timing/step-yield.test.js`

- [ ] **Step 1: List each file's keyword hits** — `git grep -n -E 'questionText|cardFields|HELD_EVENT_MAX|questions-carry-card' -- docs/reference/step-yield.md docs/superpowers/plans/2026-12-01-merge-station-6386.md docs/superpowers/specs/2026-12-10-one-click-answering-from-the-hub/design.md plugin/bin/lib/engine/deputy.js plugin/bin/lib/engine/stand-in.js plugin/bin/lib/timing/step-yield.js tests/bin-lib/engine/accept-stand-in.test.js tests/bin-lib/engine/deputy-load-order.test.js tests/bin-lib/engine/stand-in.test.js tests/bin-lib/timing/step-yield.test.js`.
- [ ] **Step 2: Classify each hit** as no-change (a different function of the same name, history or design prose, a load-order pin) or stale (prose or code describing the held event's fields, the posted question's lines, or the acceptance question's lines in a way this branch made untrue). Expected: every hit no-change — `stand-in.js` shares `factLines`, which Task 4 leaves untouched; `deputy.js`'s `callInput` is unchanged by design (AC9); `step-yield` is the timing module's own `questionText`-free code.
- [ ] **Step 3: Run** — `node --test tests/bin-lib/engine/accept-stand-in.test.js tests/bin-lib/engine/stand-in.test.js tests/bin-lib/engine/deputy-load-order.test.js tests/bin-lib/timing/step-yield.test.js` → all pass.
- [ ] **Step 4: Commit** only a stale hit's fix, if any; otherwise report "no change" with the Step 1 output.

## Spec coverage map

| Deliverable | Task |
|---|---|
| One function that builds `about` | 1 |
| Every `held` event carries `about` | 3 (holds), 4 (accept, take-out) |
| A hold's posted question carries the worker's account | 3 |
| Acceptance text carries Open and Status | 4 |
| Shape of `about` in `validateEvent` | 2 |
| Capability `questions-carry-card` | 2 |
| `docs/engine-files.md` describes `about` | 2 |
