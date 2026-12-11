# The Deputy's Drafts Level Implementation Plan

> **For agentic workers:** steps use checkbox (`- [ ]`) syntax for tracking. Execute task by task, in order.

**Goal:** Give the deputy a middle level, `drafts`: the same call on the same four kinds of hold, carried out nowhere, written into the question and onto the `held` event; then record what the maintainer did with each draft (`draftUse`) and what became of a sent one (`draftOutcome`), with the tally in `engine report`.

**Architecture:** The level is a new key `level` beside `on`/`rule` in `values.deputy` (`settings.js`). `deputy.run` (`deputy.js`) shares everything up to the checked reply; at `drafts` it records a `drafted` step on `deputyCall` and `deputyDrafted` on the checkpoint instead of `carryOn`, and `item-state.js`'s `hold`/`postHold` post the question with the draft lines and a draft marker. The classification is made once, in `answers.carry`'s `pick` (and `handAction`), which every word path already spreads into its `decided` event; the outcome is written by the move that settles the item (`merge.js` land, `answers.js` `handAction`'s hand merge, `item-state.js` `postHold`, `end.js` `endWithoutMerge`) and cleared from the checkpoint (`draftSent`) in that same move.

**Tech Stack:** Node 18+ CommonJS, `node --test` (built in, no dependencies).

**Spec:** `.claude-tweaks/pipelines/2026-12-11T081140-spec-6956/work/6956-spec.md` (record #6956). Design background: `docs/superpowers/specs/2026-12-10-one-click-answering-from-the-hub/design.md` and `storyboard.md`.

## Premise notes

Where the spec's Current State or Key Files disagree with the code, the code wins:

1. **"held again" lives in `item-state.js`, not `run-item.js`.** Every non-Accept `held` event is written by `postHold` (`plugin/bin/lib/engine/item-state.js:306-331`); `run-item.js` writes none. `draftOutcome: 'held-again'` goes in `postHold`'s move (Task 8). `run-item.js` changes only for the admission seed (Task 6).
2. **The `drafted` stand-in text goes in `question.js` only.** The deputy's own texts are `STAND_IN_TEXT` in `deputy.js` (`deputy.js:158-164`), but `question.test.js:82` and `stand-in-shapes.test.js:88` pin `Object.keys(question.STAND_IN_TEXT)` equal to `shapes.STAND_IN_REASONS`, and `deputy.standInText` falls back to `question.standInLine` for any code its own table lacks (`deputy.js:181`). So one entry in `question.STAND_IN_TEXT` serves both.
3. **"Classify in the one place the decided event is built."** `answers.decidedEvent(where, decision, extra)` (`answers.js:209`) is pure and sees no checkpoint. The one place the answer's word and note meet the checkpoint is `carry` (`answers.js:463-519`); `answer-read.js` reaches it only through `runItemFor` → `runItem` → `carry`, so both read paths share it. `carry` already builds `pick = pickupOf(c)` and every word path spreads `pick` into its `decided` event (`stopItem` :277, `changeTrip` :445 and its `cp.pickup` for `finishDecided` :458, `carryRunAgain` :410/:420, `carryMerge` :339/:361/:367). `draftUse` rides in `pick`. Hand actions (`handAction`, :285-320) build their `decided` events outside `carry`; they get `draftUse: 'not-used'` too, or a hand-closed drafted question would stay "waiting" in the tally forever.
4. **The stored note is `s.scrub(holds.modelText(raw)).trim()`, as the spec says.** `modelText` runs the driver's `neutralize`, which already puts U+200B after every `@` (probed on this tree: `holds.modelText("read @someone's note on #123")` gives `read @\u200Bsomeone's note on`), so the question body's `quiet` (`holds.js:152`) leaves the stored note unchanged and the event's, the question's and the checkpoint's note are one string (AC7). `neutralize` turns a note made only of references (`#123 #456`) into `""`, which the `.trim()` check reads as empty.
5. **AC23's "equal before and after the repeat".** A kill between the call and the posted question leaves no event carrying the call's worker block (the `held` move never ran), so the check compares a killed-and-repeated run with an unkilled run, as the existing kill tests do (`deputy.test.js:943-962`).
6. **AC1.3's "exactly as today".** The value of `on rule {n}` and `off` gains `level` (the spec's Data / API Surface requires it); kind, setting and text are as today. Existing pins that deep-equal the value change with it: `settings.test.js:54-55`, `:105`, `:243`, `:260`, `:266`.
7. **`day` must be recorded on `deputyCall`.** The kill tests at `deputy.test.js:943-962` deep-equal a repeated `held` event's `deputy` object with the unkilled one; `repeated` (`deputy.js:331-334`) rebuilds it from `deputyCall`, so `day` goes into the call's `base` (`deputy.js:374`) and `checkpoint.js`'s `isDeputyCall` validates it.
8. **No "withdrawing event" exists.** The Data / API Surface names "the `stopped` or withdrawing event"; `withdrawAsking` (`item-state.js:335-340`) writes no event (AC14 says so). Only `stopped` carries `draftUse` for an unanswered drafted question.
9. **Where the draft's note is kept.** AC21 fixes `deputyDrafted: { ask, hold, answer }`. The note the engine compares with is `cp.deputyCall.note` at step `drafted` (one draft per item, and no later call can replace `deputyCall` once `deputyDrafted` is set). No second copy of the note.
10. **`checkpoint.js` is not in Key Files but must change**: `STEPS_DEPUTY`, `isDeputyCall`, `pickup` and two new additive keys (`checkpoint.js:57-111`).
11. **Pins outside Key Files that go red by design**: `stand-in-shapes.test.js:87`, `shapes.test.js:982` and `:1214` (closed lists gain `drafted`), `word.test.js:106` and `:114` (`KNOWS` gains an entry), `settings.test.js:294,303,329` (a literal line count of 8).
12. **A pull request merged by hand writes no land event; its `decided` event carries the outcome.** `handAction`'s merged-by-hand path (`answers.js:294-300`) moves straight to `LAND` with a `decided` event only, so `report.isLand` never matches it and `landStep` never runs for it. Settled by the spec's Plan Review Clarifications: when a sent draft's outcome is owed (`cp.draftSent === true`), that `decided` event carries `draftOutcome: 'merged'` and its move clears `draftSent`; it is the item's one `draftOutcome` event, and the tally counts it merged (it landed on main). Task 8 owns it.

## Global Constraints

Project conventions for every implementer:

- Tests use `node --test` (built in, no dependencies). Run one file with `node --test tests/bin-lib/engine/<file>.test.js`; one test with `--test-name-pattern`. Every new test name starts with `#6956 ` and cites the AC clause ids it covers (`test('#6956 AC5.2: ...')`).
- Commit messages are `{Verb} {what} — {detail}`, imperative, no conventional-commit prefix. Stage the task's own files by name; never `git add -A` or `git add .`. Never `git reset`, `git stash` or force-push. Do not push.
- `shapes.js` vocabularies are add-only: append, never rename or drop. `release-1/` and the literals in `release-compat.test.js` are never edited.
- The deputy's rule number stays 1: `RULE`, `ALLOWED`, `ruleText` and `plugin/engine/deputy.md` are not touched (`deputy.js` header: a change to any of them is a new number).
- Every new behavior's test is proven able to fail: revert the implementing hunk (or mutate the one line named in the step), run the test, see it red, restore. Record the red line in the task's report.
- Wording the maintainer reads is the spec's, word for word: `The deputy (a model) suggests: {answer}`, `  Its note: "{note}"`, `  It quotes: "{line}"`, `the deputy drafted an answer; sending it is yours`, `the engine writes its answer into the question; you send it`, `To move from answers to drafts while an older engine still runs here, post /set deputy off first.`, `at most {x} points of drafts and answers a day for each machine (0 to 10, three decimals)`, the two report lines of AC20.
- Names the hub pins (spec Gotchas): `level`, `drafted`, `deputy.draft` (`answer`, `note`, `quotes`), `deputy.day` (`date`, `used`, `limit`), `draftUse` (`as-written`, `edited`, `not-used`), `draftOutcome` (`merged`, `held-again`, `stopped`), `deputy-drafts`, `<!-- engine-deputy-draft {repo}#{n} q{ask} {hold} -->`. Write them exactly.
- Code under `plugin/bin/` uses no bare `fs.existsSync`/`fs.realpathSync` (path-guard conformance); nothing in this plan needs either.
- Final verification is `npm test` (impact-selected) plus the files each task names; the whole-suite verdict comes from PR CI, never a local `--full` run.

Governing project skills, quoted verbatim (`.claude/skills/`):

**versioned-contract-release-fixture** (`shapes.js`, `plugin/engine/examples/events.jsonl`, `docs/engine-files.md`, `release-compat.test.js`):

> - Every validator accepts unknown extra fields (`shapes.js` header), which is what makes adding a field safe for a copied older validator.
>
> - `tests/bin-lib/engine/engine-files-doc.test.js` pins `docs/engine-files.md`'s tables and lines to the same exports, so a shape change updates the doc in the same commit.
>
> These pins check one direction: today's validators accept every frozen release's files. A validator copied into another repository from an earlier release reading today's files is a different direction. The release-note rule in `docs/engine-files.md` covers it (a new kind is rejected by an older copy until it re-copies), not this test. A dropped required field, a new value or a new event kind passes the pins but can still break such a copy (#6807's `word` kind), so a change like that needs a release note. A new kind is also a contract change: it updates `docs/engine-files.md`'s kind count in both places it is stated, which `engine-files-doc.test.js` pins.

| `release-compat.test.js` goes red on | Do |
|---|---|
| `gained required field X` | Make X optional: add it to `FIELD_TYPES` and leave the required list alone |
| `{SET} lost value V` | Keep V and add the new value beside it |

| Pattern | Why It Fails in This Project |
|---|---|
| Editing `release-1/` or widening `REQUIRED_1`, `FIELD_TYPES_1` or `VALUE_SETS_1` to make the test pass | It erases the record of what other repositories already copied (`docs/journeys/change-an-engine-file-shape-6382.md`) |

**engine-output-path-scrubbing** (`deputy.js`, `holds.js`, `item-state.js`, `end.js`, `merge.js`: event fields and a posted comment that carry a model's words):

| Scrubber | Replaces | Used for |
|---|---|---|
| `s.scrub` | the engine folder with `<engine folder>`, the home with `~` (longest root first; real and given forms; a root cut by an earlier `...` is dropped) | every event's `text`, and any other field written into an event (`question` on a gap hold) |

> `neutralize` alone still lets a model's words render: a markdown link or image (`[text](url)`, `![x](url)`) and a raw
> HTML tag (`<img>`, `<a>`) both pass through it. #6815's review found both in the deputy's note and reason, which are
> posted in a public comment. `holds.modelText` now adds a space between `]` and `(`, and turns every `<` into
> `&lt;` (`4309f061e1`, `16f36d4497`). A new comment that carries a model's words goes through `holds.modelText` (or
> `modelWords` when it needs a fallback for text that was only references), not `neutralize` alone.
>
> A line the engine cuts itself before it reaches an event is scrubbed first, then cut: `base-test.js`'s `failingLines(output, max, scrub)` takes the scrubber so a long engine folder path cannot be cut mid-root, which `uncut` then drops with the file name (#6925: the deputy's lines and the red base's). A new caller of it passes `s.scrub`.

| Pattern | Why It Fails in This Project |
|---|---|
| Publishing a model's text with only the path scrub | A secret or a long text in the model's words reaches a public issue or the events file |

**engine-crash-and-signal-tests** (every new checkpoint write and move: the `drafted` put, `deputyDrafted`, `draftSent`, the `held`, land and `stopped` moves):

> A crash point is every atomic write and every process start (`git`, `gh`, the worker, the test command). For a new or changed move, number them by wrapping the injected seams (`exec`, `launchWorker`, `runTestCommand`, and the `fs` write, rename and link calls under `files.js`), run once to count, then run once per number: stop there, start a second engine over the same folder, and assert
>
> `checkpoint.move` writes the checkpoint with `pending`, appends the event by its key, then clears `pending`; `replayPending` completes it. A new move goes through `mv`, never a checkpoint write followed by its own event append. Every path that starts an engine replays the pending event of every item, the held and tested ones too (`e0b2307af0`).
>
> An event field worked out from the checkpoint reads the state its move writes, not the one on disk. `mv` writes the patch and the event together, so while the event is being built the file still holds the state before the patch. #6809's run-again at Test clears `held` in the same move whose `decided` event carries `behind`, and `behindOf` in `plugin/bin/lib/engine/answers.js` asks whether the item is still held: read from disk alone, it saw the hold and left `behind` out. It now takes the move's patch and lays it over what it read (`behindOf(s, patch)`).
>
> - **Write the intent first.** `hold` in `item-state.js` puts `asking` before `holds.ask` posts the question; the next pass withdraws a posted question that has no hold (`withdrawAsking`). `bringUpToDate` in `step-start.js`, the one update-from-main the merge and run-again answers (`answers.js`) and the red-base Test call share, puts `updating` (through `workspace.updateFromBase`'s `beforePush`) before the push, so a branch head equal to it is the engine's own push and not a hand change. A caller's own write that must happen only once a merge of main is about to be pushed goes in through `bringUpToDate`'s `beforePush` option, which runs just before that push, so an update that conflicts or finds the branch current never reaches it. #6809's run-again at CI closes the pull request there, so a refused conflict leaves it open, and a kill between the close and the push merges again on the next pass with one close. Pin: `tests/bin-lib/engine/merge-run-again.test.js` ("AC15.4: main moved and a kill right after the close, before the push ..."). `end.js` sets `ending.commented` before the closing comment, so a repeat never posts it twice; a kill between them loses the comment instead, and a failed post writes it back false.
>
> - **Read the remote state back.** `holds.ask` and `fileFinding` look for their marker line among the engine's own comments or issues before they post, and a repeat of a Merge trip reads the pull request's state rather than closing or opening it again.
>
> The same dedup swallows a post whose key a counter in the checkpoint numbers, once the issue outlives the checkpoint. A checkpoint does not outlive its admission, but the issue's marker comments do, so a counter that starts again at each admission repeats a key an earlier admission already posted, and the read-back finds that old comment and posts nothing. #6574's hold questions (`q{n}` in `<!-- engine-question {repo}#{n} q{ask} ... -->`) went silent this way on an item admitted again. `admitPath` in `plugin/bin/lib/engine/run-item.js` now seeds `asked` from `holds.highestAsk`, the highest number among the engine's own question, accept and withdrawn markers, and it reads the comments before its first write, so a failed read leaves the open wait as it is and claims nothing. A new marker key numbered from the checkpoint starts from what the issue already holds. Pins: `tests/bin-lib/engine/holds.test.js` (the `highestAsk` cases build each marker with its real formatter, and "ask posts once" repeats at a seeded count), `tests/bin-lib/engine/run-item.test.js`.
>
> For a new state, list every `drive` predicate over the fields the state writes or clears. Then either satisfy each one (a stand-in) or gate it out, and pin both with a kill test. Pins: `tests/bin-lib/engine/accept-window.test.js` ("AC6.1: a kill between the trip back and the decided event of a change (window) ..."), `tests/bin-lib/engine/accept-take-out.test.js` ("AC7.3: a window take-out starts no worker ...").

**engine-github-call-naming** (`holds.deputyDrafted` reads the engine's own comments; no new GitHub call is added, so no `CALL_PERMISSIONS` row and no proof roster change):

> - a loop over comments, events or pull requests: `const isMine = pulls.engineMatcher(github, slug)` once before the loop, then `isMine(actor)`. The matcher reads the login and identity source on its first use and keeps them; `isEngine` reads them on every comparison (`holds.js`, `accept.js`, `take-out.js`).
>
> 2. **The name as a string literal at the call site.** `github.api(args, 'read a pull request')`, `pulls.must(github, what, args, 'read a pull request')`, `s.github.gitEnv({ remote: true, call: 'git fetch' })`. `tests/bin-lib/engine/call-permissions.test.js` scans `engine.js` and `lib/engine/*.js` for `api`, `must`, `apiJson`, period.js's `readJson` and `gitEnv` calls, and a call passes only when one top-level argument is a literal the table holds. A name held in a variable is an offender. `gitEnv({ remote: false })` reaches no remote and needs no name.

**prose-code-twin-pin** (`docs/engine-files.md` restates `STAND_IN_REASONS`, `DEPUTY_OUTCOMES`, `DRAFT_USES`, `DRAFT_OUTCOMES`):

> 2. **If a twin exists, does a conformance test pin the two equal?** Grep `tests/**/*.js` for a test
>    that asserts full equality between the two sides — either two imported constants
>    (`assert.deepEqual(Object.keys(A).sort(), B.slice().sort())`) when both sides are code, or the
>    prose table parsed row-for-row against the imported constant when the vocabulary's canonical
>    form lives in the prose itself. Either shape is a real pin; a test only asserting that
>    individual literal strings are *present* somewhere is not — a citation sweep proves nothing
>    about the fourth case someone adds later.

**regex-scan-linearity** (`deputyRule.draftMarkerPattern` is a new regex over comment lines): the pattern is anchored at both ends and has no nested or lazy group, the same shape as `markerPattern` (`deputy-rule.js:20`); probe it once anyway:

> Feed the function a long run of characters its pattern accepts, without the terminator that ends a match, and time it. The inputs that exposed the four records:

Skills checked and not applicable: **engine-label-reads** (no new label read; the grant-removed end already reads `auto:build` through `admin-labels.js` and is not changed), **engine-replay-harness** (no change to Build's or Review's tries, visits or trips back; the deputy's call is not a scored step), **hook-event-in-process-tests** (no `plugin/bin/hooks.js` event is touched).

## Review Focus

1. **A note with `@`, `#123`, a markdown link, `<tag>` or a path of this machine**: the event's `deputy.draft.note`, the question's `Its note:` line and `cp.deputyCall.note` are one string, with no live mention, reference or tag and no machine path (Task 5, `#6956 AC7.1 AC7.2`).
2. **The maintainer re-types the draft's note with different line breaks or a trailing space**: still `as-written` (whitespace collapsed); a note copied from the rendered page whose bytes differ from the stored one (a dropped U+200B after `@`, `<` for `&lt;`) reads `edited`, as the spec's Plan Review Clarifications settle it (Task 7's `#6956 AC13.2: a note copied from the rendered page ...` asserts both directions).
3. **A kill at every new write** (`drafted` put, the question post, the `held` move, the trip back before a sent draft's `decided` move): one call, one question, one `held` event, one `draftUse`, one `draftOutcome` (Tasks 5, 7).
4. **An item admitted again after a drafted question was stopped**: no second call at either level, the question numbers continue, and Accept does not mark it `deputy-answered` (Task 6).
5. **A sibling part's `held` fields or `knows` entry merged beside these**: `draftOutcome` and `deputy.draft` sit beside the question block, never inside it; `KNOWS` appends (Tasks 5, 10).

---

### Task 1: The new words in the vocabularies and their checks

**Role:** integration
**Review risk:** high (public contract: closed lists the hub and other repositories copy)

**Files:**
- Modify: `plugin/bin/lib/engine/shapes.js:274-278` (`STAND_IN_REASONS`, `DEPUTY_OUTCOMES`), `:314-337` (`FIELD_TYPES.event`), `:552-564` (`deputyErrors`), `:566-663` (`validateEvent`), `:1116-1118` (exports)
- Modify: `plugin/bin/lib/engine/question.js:21-29` (`STAND_IN_TEXT`)
- Modify: `docs/engine-files.md:145` (the `Stand-in reasons:` line) and `:111` (the deputy paragraph's outcome list)
- Test: `tests/bin-lib/engine/shapes.test.js` (new tests; update the pins at `:982` and `:1214`)
- Test: `tests/bin-lib/engine/stand-in-shapes.test.js` (update the pin at `:87`)

Waived `tests/bin-lib/engine/release-compat.test.js`: read and run unchanged in Task 1 Step 4 and Task 10 Step 4; its release-1 literals are frozen and never edited.

**Interfaces:**
- Produces: `shapes.DEPUTY_OUTCOMES` = `['not-called', 'passed', 'failed', 'refused', 'drafted']`; `shapes.STAND_IN_REASONS` ends `..., 'not-sure', 'drafted'`; `shapes.DRAFT_USES = Object.freeze(['as-written', 'edited', 'not-used'])`; `shapes.DRAFT_OUTCOMES = Object.freeze(['merged', 'held-again', 'stopped'])`; `FIELD_TYPES.event.draftUse = ['string']`, `FIELD_TYPES.event.draftOutcome = ['string']`; `question.STAND_IN_TEXT.drafted = 'the deputy drafted an answer; sending it is yours'`.

- [ ] **Step 1: Write the failing tests**

In `tests/bin-lib/engine/shapes.test.js`, beside `DEPUTY_BASE`/`DEPUTY_OBJ` (`:1184-1188`), add a held base `HELD_BASE = { ...DEPUTY_BASE, kind: 'held', text: 't' }` minus `decision`/`by`, and:

```js
const DRAFT = { answer: 'change', note: 'read only the top part of src/a.js', quotes: ['STATUS: partial'] };
const DRAFTED = { rule: 1, outcome: 'drafted', cause: 'drafted', reading: null, points: 0.02, failing: [], draft: DRAFT };
const DAY = { date: '2026-12-11', used: 0.04, limit: 0.1 };
const held = (deputy, extra = {}) => Q.validateEvent({ ...HELD_BASE, deputy, ...extra });

test('#6956 AC17.1: validateEvent accepts a drafted deputy object, a day, draftUse and draftOutcome, and refuses each bad shape', () => {
  assert.deepStrictEqual(held(DRAFTED).errors, []);
  assert.deepStrictEqual(held({ ...DRAFTED, draft: { answer: 'run-again', quotes: ['FAIL tests/a.test.js'] } }).errors, []);
  assert.deepStrictEqual(held({ ...DEPUTY_OBJ, day: DAY }).errors, []);
  for (const w of Q.DRAFT_USES) assert.deepStrictEqual(Q.validateEvent({ ...DEPUTY_BASE, by: 'maintainer', draftUse: w }).errors, []);
  for (const o of Q.DRAFT_OUTCOMES) assert.deepStrictEqual(Q.validateEvent({ ...DEPUTY_BASE, kind: 'stopped', draftOutcome: o }).errors, []);
  const refused = [
    ['draft not an object', { ...DRAFTED, draft: 'x' }],
    ['answer outside change and run-again', { ...DRAFTED, draft: { ...DRAFT, answer: 'merge' } }],
    ['change with no note', { ...DRAFTED, draft: { answer: 'change', quotes: ['STATUS: partial'] } }],
    ['quotes empty', { ...DRAFTED, draft: { ...DRAFT, quotes: [] } }],
    ['quotes not strings', { ...DRAFTED, draft: { ...DRAFT, quotes: [3] } }],
    ['draft beside passed', { ...DEPUTY_OBJ, draft: DRAFT }],
    ['drafted without draft', { ...DRAFTED, draft: undefined }],
    ['day date not YYYY-MM-DD', { ...DEPUTY_OBJ, day: { ...DAY, date: '2026-12-1' } }],
    ['day used negative', { ...DEPUTY_OBJ, day: { ...DAY, used: -0.1 } }],
    ['day limit not finite', { ...DEPUTY_OBJ, day: { ...DAY, limit: Infinity } }],
  ];
  for (const [name, d] of refused) assert.strictEqual(held(d).ok, false, name);
  assert.strictEqual(Q.validateEvent({ ...DEPUTY_BASE, draftUse: 'kept' }).ok, false);
  assert.strictEqual(Q.validateEvent({ ...DEPUTY_BASE, kind: 'stopped', draftOutcome: 'landed' }).ok, false);
});

test('#6956 AC6.2: the drafted stand-in code and its text', () => {
  assert.deepStrictEqual(Q.DRAFT_USES, ['as-written', 'edited', 'not-used']);
  assert.deepStrictEqual(Q.DRAFT_OUTCOMES, ['merged', 'held-again', 'stopped']);
  assert.ok(Q.STAND_IN_REASONS.includes('drafted') && Q.DEPUTY_OUTCOMES.includes('drafted'));
  assert.strictEqual(require(path.join(LIB, 'engine', 'question')).STAND_IN_TEXT.drafted, 'the deputy drafted an answer; sending it is yours');
});
```

(`'drafted without draft'` spreads `draft: undefined`: delete the key instead, so the object has no `draft`.) Update the existing pins: `shapes.test.js:982` and `stand-in-shapes.test.js:87` gain `'drafted'` at the end; `shapes.test.js:1214` becomes `['not-called', 'passed', 'failed', 'refused', 'drafted']`.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test --test-name-pattern "#6956|STAND_IN_REASONS|three new reasons" tests/bin-lib/engine/shapes.test.js tests/bin-lib/engine/stand-in-shapes.test.js`
Expected: FAIL after Step 1 — `Q.DRAFT_USES` is undefined and the updated list pins do not hold.

- [ ] **Step 3: Implement**

- `shapes.js`: append `'drafted'` to `STAND_IN_REASONS` and `DEPUTY_OUTCOMES`; add `DRAFT_USES` and `DRAFT_OUTCOMES` (comment: add-only, as the lists above) and export both; add `draftUse: ['string'], draftOutcome: ['string']` to `FIELD_TYPES.event` under a `// #6956` comment.
- `deputyErrors(d)` gains, after the `failing` check: `draft` is present exactly when `outcome === 'drafted'` (`deputy.draft must be present exactly when outcome is drafted`); when present it is a plain object (`deputy.draft must be an object`), `answer` is `change` or `run-again`, `note` is a non-empty string when `answer` is `change` and absent otherwise, `quotes` is a non-empty array of strings. `day`, when present, is an object whose `date` matches `/^\d{4}-\d\d-\d\d$/` and whose `used` and `limit` are finite numbers of 0 or more. Each message names the field (`deputy.draft.answer`, `deputy.day.used`, ...).
- `validateEvent`: beside the `hold` check (`:658`), `draftUse` (when a string) must be in `DRAFT_USES` and `draftOutcome` in `DRAFT_OUTCOMES`, any kind.
- `question.js`: append `drafted: 'the deputy drafted an answer; sending it is yours'` to `STAND_IN_TEXT` (last, so its keys stay in `STAND_IN_REASONS`' order).
- `docs/engine-files.md`: append `, `drafted`` to the `Stand-in reasons:` line; in the deputy paragraph (`:111`) the `outcome` list reads `not-called`, `passed`, `failed`, `refused`, `drafted`.

- [ ] **Step 4: Run the tests to verify they pass, and prove they can fail**

Run: `node --test tests/bin-lib/engine/shapes.test.js tests/bin-lib/engine/stand-in-shapes.test.js tests/bin-lib/engine/question.test.js tests/bin-lib/engine/engine-files-doc.test.js tests/bin-lib/engine/release-compat.test.js`
Expected: PASS, every file (release-compat unchanged: a value added, no type changed, no field required).
Revert-to-red: drop the `day.used >= 0` check, rerun `#6956 AC17.1`, see `day used negative` fail; restore.

- [ ] **Step 5: Commit**

```bash
git add plugin/bin/lib/engine/shapes.js plugin/bin/lib/engine/question.js docs/engine-files.md tests/bin-lib/engine/shapes.test.js tests/bin-lib/engine/stand-in-shapes.test.js
git commit -m "Add the deputy's drafted words to the engine's vocabularies — drafted outcome and stand-in reason, draftUse and draftOutcome, and their checks"
```

### Task 2: The `drafts rule {n}` line and the level

**Role:** integration
**Review risk:** high (auth: who may set the level)

**Files:**
- Modify: `plugin/bin/lib/engine/settings.js:24-30` (`DEFAULTS`), `:47-58` (`standIn`), `:181-214` (`LINES`, `renderText`), `:375-378` (exports)
- Test: `tests/bin-lib/engine/settings.test.js` (new tests; update `:54-55`, `:105`, `:243`, `:260`, `:266`, `:294`, `:303`, `:329`)

**Interfaces:**
- Consumes: nothing new.
- Produces: `values.deputy` is `{ on, rule, level }`: `off` → `{ on: false, rule: null, level: 'off' }`; `on rule n` → `{ on: true, rule: n, level: 'answers' }`; `drafts rule n` → `{ on: false, rule: n, level: 'drafts' }` with `text` `drafts rule n`. `settings.deputyLevel(value) -> 'off' | 'drafts' | 'answers'`: `value.level` when it is one of the three, else `'answers'` when `value.on === true`, else `'off'` (a value built without `level` — a test's mock, an older writer — still reads). `settings.LINES` exported, frozen.

- [ ] **Step 1: Write the failing tests**

In `tests/bin-lib/engine/settings.test.js`:

```js
test('#6956 AC1.1 AC1.2 AC1.3: drafts rule {n} sets the level; its broken forms name the form; on, off and points parse as today', () => {
  assert.deepStrictEqual(parseSetLine('/set deputy drafts rule 1'), { kind: 'set', setting: 'deputy', value: { on: false, rule: 1, level: 'drafts' }, text: 'drafts rule 1' });
  for (const body of ['/set deputy drafts', '/set deputy drafts rule', '/set deputy drafts rule 0', '/set deputy drafts rule 1 now']) {
    const r = parseSetLine(body);
    assert.strictEqual(r.kind, 'unusable', body);
    assert.ok(r.why.includes('drafts rule {n}'), r.why);
  }
  assert.deepStrictEqual(parseSetLine('/set deputy on rule 1'), { kind: 'set', setting: 'deputy', value: { on: true, rule: 1, level: 'answers' }, text: 'on rule 1' });
  assert.deepStrictEqual(parseSetLine('/set deputy off'), { kind: 'set', setting: 'deputy', value: { on: false, rule: null, level: 'off' }, text: 'off' });
  assert.deepStrictEqual(parseSetLine('/set deputy points 0.10'), { kind: 'set', setting: 'deputy-points', value: 0.1, text: '0.10' });
  assert.deepStrictEqual(parseSetLine('/set clean-accepts on rule 1').value, { on: true, rule: 1 }, 'Clean accepts has no level');
  assert.strictEqual(parseSetLine('/set clean-accepts drafts rule 1').kind, 'unusable');
  const levels = [DEFAULTS.deputy, { on: true, rule: 1 }, { on: false, rule: 1, level: 'drafts' }, { on: true, rule: 1, level: 'answers' }, undefined].map(settings.deputyLevel);
  assert.deepStrictEqual(levels, ['off', 'answers', 'drafts', 'answers', 'off']);
});

test('#6956 AC2.1 AC2.2: the set event carries drafts rule 1; a repository on rule 1 reads answers and publishes nothing new', (t) => {
  const w = GOOD_ISSUE([comment(21, '/set deputy drafts rule 1')]);
  const s = setup(t, w);
  s.run();
  assert.deepStrictEqual(s.decided().map((e) => [e.setting, e.value]), [['deputy', 'drafts rule 1']]);
  const on = GOOD_ISSUE([comment(22, '/set deputy on rule 1')]);
  const u = setup(t, on);
  assert.strictEqual(u.run().published, 1);
  assert.strictEqual(readSettings(on, SLUG).values.deputy.level, 'answers');
  assert.strictEqual(u.run().published, 0, 'a second upkeep, as after the upgrade, publishes nothing');
});

test('#6956 AC3.1 AC3.2: a drafts line from a commenter who is not an admin changes nothing and is replied to once', (t) => {
  const w = GOOD_ISSUE([comment(1, '/set deputy on rule 1'), comment(2, '/set deputy drafts rule 1', { login: 'writer' })]);
  assert.deepStrictEqual(readSettings(w, SLUG).values.deputy, { on: true, rule: 1, level: 'answers' });
  const s = setup(t, w);
  assert.strictEqual(s.run().replied, 1);
  assert.strictEqual(s.run().replied, 0);
  const replies = repliesOf(w);
  assert.strictEqual(replies.length, 1);
  assert.ok(replies[0].body.startsWith('Only an admin of this repository can change a setting, so this line changed nothing.'), replies[0].body);
});

test('#6956 AC19.1: the settings text lists the drafts line, its older-engine sentence, the on line as today and the points line', () => {
  const lines = renderText({ slug: SLUG, version: '6.195.0' }).split('\n');
  const at = lines.indexOf('- `/set deputy drafts rule 1`: the engine writes its answer into the question; you send it');
  assert.ok(at > 0, lines.join('\n'));
  assert.strictEqual(lines[at + 1], '  To move from answers to drafts while an older engine still runs here, post /set deputy off first.');
  assert.ok(lines.includes('- `/set deputy on rule 1`: the engine answers a question for you, by rule 1'));
  assert.ok(lines.includes('- `/set deputy points {x}`: at most {x} points of drafts and answers a day for each machine (0 to 10, three decimals)'));
});
```

Update the existing pins: the value rows at `:54-55` and the `DEFAULTS` row at `:105` gain `level`; `:243`, `:260`, `:266` expect `level` too; the literal `8` at `:294`, `:303`, `:329` becomes `settings.LINES.length` (the spec's Gotcha: a count is never a literal another part's line would break), and `:529`'s reply list gains `'/set deputy drafts rule {n}'`.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test --test-name-pattern "#6956" tests/bin-lib/engine/settings.test.js`
Expected: FAIL after Step 1 — `drafts` is unusable today (`deputy takes on rule {n} or off`) and `settings.deputyLevel` is not a function.

- [ ] **Step 3: Implement**

- `standIn(setting, rest)`: for `deputy` only, `rest[0] === 'drafts'` follows the `on` branch's shape with its own reasons, each naming the form: `drafts needs a rule: drafts rule {n}`, `drafts rule needs a rule number from 1 to 999: drafts rule {n}`, `the rule is a whole number from 1 to 999: drafts rule {n}`, `nothing may follow the rule number: drafts rule {n}`. The deputy's values carry `level`; `clean-accepts`' do not. The fall-through reason for `deputy` becomes `deputy takes on rule {n}, drafts rule {n} or off`; `clean-accepts` keeps `clean-accepts takes on rule {n} or off`.
- `DEFAULTS.deputy` = `Object.freeze({ on: false, rule: null, level: 'off' })`.
- `deputyLevel(value)` as in Interfaces; export it.
- `LINES`: insert after `/set deputy on rule {n}` the row `['/set deputy drafts rule {n}', 'deputy', 'the engine writes its answer into the question; you send it', 'To move from answers to drafts while an older engine still runs here, post /set deputy off first.']`; the points row's text becomes `at most {x} points of drafts and answers a day for each machine (0 to 10, three decimals)`. Freeze and export `LINES`.
- `renderText`: a row's rule number is filled for any line matching `/ rule \{n\}/` (today only `on rule`); a row's optional fourth element renders as its own line `  {text}` directly after the row. Update the "Always the eight lines" comment to "Always every row of LINES".

Proof(auth): `#6956 AC3.1 AC3.2` in `settings.test.js` — a `/set deputy drafts rule 1` comment by `writer` (permission `write`) leaves `values.deputy` at the admin's `on rule 1` value and gets exactly one `REPLY_NOT_ADMIN` reply across two upkeeps; the judging (`judge` → `answers.whoseWord`) is unchanged, so the level cannot be set by anyone but an admin.

- [ ] **Step 4: Run the tests to verify they pass, and prove they can fail**

Run: `node --test tests/bin-lib/engine/settings.test.js tests/bin-lib/engine/deputy.test.js`
Expected: PASS (`deputy.test.js` unchanged: its `useDeputy` mock still hands `{ on: true, rule }`).
Revert-to-red: make `judge` return `'taken'` for a `not-admin` verdict; `#6956 AC3.1 AC3.2` goes red; restore.

- [ ] **Step 5: Commit**

```bash
git add plugin/bin/lib/engine/settings.js tests/bin-lib/engine/settings.test.js
git commit -m "Read /set deputy drafts rule {n} into the deputy's level — level beside on and rule, its line and the older-engine sentence in the settings text"
```

### Task 3: The draft's marker, its lines in the question, and its checkpoint fields

**Role:** integration
**Review risk:** high (decision logic: the predicate that decides whether an answer is classified)

**Files:**
- Modify: `plugin/bin/lib/engine/deputy-rule.js:18-23` (`draftMarkerLine`, `draftMarkerPattern`)
- Modify: `plugin/bin/lib/engine/holds.js:134-153` (`questionText`), `:157-176` (`ask`), `:76-90` (a `deputyDrafted` reader beside `deputyAnswered`), `:192` (exports)
- Modify: `plugin/bin/lib/engine/checkpoint.js:57-67` (`STEPS_DEPUTY`, `isDeputyCall`), `:99` (`pickup`), `:109-111` (two new keys), exports (`draftAsked`)
- Test: `tests/bin-lib/engine/holds.test.js`
- Test: `tests/bin-lib/engine/checkpoint.test.js`

**Interfaces:**
- Consumes: `shapes.DRAFT_USES` (Task 1).
- Produces:
  - `deputyRule.draftMarkerLine(repoName, number, ask, hold) -> '<!-- engine-deputy-draft {repoName}#{number} q{ask} {hold} -->'`; `deputyRule.draftMarkerPattern(repoName, number) -> RegExp` matching a whole line, groups `[, ask, hold]`, the repository name escaped as `markerPattern` escapes it.
  - `holds.questionText({ ..., draft = null })` where `draft` is `{ answer: 'change' | 'run-again', note?: string, quotes: string[] }`; `holds.ask(s, cp, desc)` passes `desc.draft` on.
  - `holds.deputyDrafted(comments, isMine, repoName, number) -> { ask, hold, answer } | null`: the newest draft marker line among the engine's own comments, `answer` = `deputyRule.ALLOWED[hold]`, a hold `ALLOWED` lacks is skipped.
  - Checkpoint: `deputyCall.step` may be `drafted`; `deputyCall.day` optional `{ date, used, limit }`; `deputyDrafted` = `null | { ask, hold, answer }` (ask ≥ 1, a held reason, `run-again` or `change`); `draftSent` = `null | true`; `pickup.draftUse` optional, one of `DRAFT_USES`.
  - `checkpoint.draftAsked(cp) -> boolean`: true exactly when `cp.deputyDrafted`, `cp.question` and `cp.held` are set, `cp.deputyDrafted.ask === cp.asked` and `cp.held.reason === cp.deputyDrafted.hold` (the pending question is the drafted one).

- [ ] **Step 1: Write the failing tests**

In `tests/bin-lib/engine/holds.test.js` (reuse `input`, `cmt`, `qn`, `mineLogin`):

```js
const deputyRule = require(path.join(LIB, 'engine', 'deputy-rule'));
const DRAFT = { answer: 'change', note: 'read only the top part of src/a.js', quotes: ['STATUS: partial', 'Changed: src/a.js (1 line)'] };
const drafted = (reason, ask, draft = DRAFT) => questionText({ ...input(reason), ask, draft });

test('#6956 AC6.1: the draft lines sit after the found, checked and reading lines and before the rule line', () => {
  const lines = drafted('ceiling', 2).split('\n');
  const at = lines.indexOf('The deputy (a model) suggests: change');
  assert.ok(at > 0, lines.join('\n'));
  assert.deepStrictEqual(lines.slice(at, at + 5), [
    'The deputy (a model) suggests: change', '  Its note: "read only the top part of src/a.js"',
    '  It quotes: "STATUS: partial"', '  It quotes: "Changed: src/a.js (1 line)"', `The rule for this kind of hold: ${RULES.ceiling}`,
  ]);
  const again = drafted('no-ci-run', 2, { answer: 'run-again', quotes: ['no run started for the head commit'] }).split('\n');
  assert.ok(again.includes('The deputy (a model) suggests: run-again') && !again.some((l) => l.startsWith('  Its note:')));
  assert.strictEqual(questionText({ ...input('ceiling'), ask: 2 }), questionText({ ...input('ceiling'), ask: 2, draft: null }), 'no draft: the question as today');
});

test('#6956 AC21.1 AC21.2 AC21.3: the draft marker sits directly before the question marker; only its own reader reads it', () => {
  const lines = drafted('ceiling', 3).split('\n');
  assert.strictEqual(lines[lines.length - 1], '<!-- engine-question widgets#7 q3 ceiling -->');
  assert.strictEqual(lines[lines.length - 2], '<!-- engine-deputy-draft widgets#7 q3 ceiling -->');
  assert.strictEqual(lines[lines.length - 2], deputyRule.draftMarkerLine('widgets', 7, 3, 'ceiling'));
  assert.deepStrictEqual(deputyRule.draftMarkerPattern('widgets', 7).exec(lines[lines.length - 2]).slice(1), ['3', 'ceiling']);
  assert.strictEqual(deputyRule.markerPattern('widgets', 7).exec(lines[lines.length - 2]), null);
  assert.strictEqual(deputyRule.draftMarkerPattern('widgets', 7).exec(deputyRule.markerLine('widgets', 7, 3, 'ceiling')), null);
  assert.strictEqual(deputyRule.draftMarkerPattern('my.repo', 7).exec('<!-- engine-deputy-draft myXrepo#7 q3 ceiling -->'), null);
});

test('#6956 AC22.2: highestAsk reads the same number with and without the draft marker', () => {
  const { highestAsk } = require(path.join(LIB, 'engine', 'holds'));
  const withDraft = [cmt(qn('gap', 1)), cmt(drafted('ceiling', 2))];
  const without = [cmt(qn('gap', 1)), cmt(qn('ceiling', 2))];
  assert.strictEqual(highestAsk(withDraft, mineLogin, 'widgets', 7), highestAsk(without, mineLogin, 'widgets', 7));
  assert.strictEqual(highestAsk([cmt(deputyRule.draftMarkerLine('widgets', 7, 9, 'ceiling'))], mineLogin, 'widgets', 7), 0);
});

test('#6956 AC21.4: deputyDrafted reads the newest draft marker of the engine own comments only', () => {
  const { deputyDrafted } = require(path.join(LIB, 'engine', 'holds'));
  assert.strictEqual(deputyDrafted([cmt(qn('ceiling', 1))], mineLogin, 'widgets', 7), null);
  assert.deepStrictEqual(deputyDrafted([cmt(drafted('ceiling', 2))], mineLogin, 'widgets', 7), { ask: 2, hold: 'ceiling', answer: 'change' });
  assert.strictEqual(deputyDrafted([cmt(drafted('ceiling', 2), 'someone')], mineLogin, 'widgets', 7), null);
  assert.strictEqual(deputyDrafted([cmt('<!-- engine-deputy-draft widgets#7 q2 gap -->')], mineLogin, 'widgets', 7), null, 'a hold rule 1 does not take');
});
```

In `tests/bin-lib/engine/checkpoint.test.js`, beside the deputyCall test (`:475-490`): `#6956 AC21.4: deputyDrafted, draftSent, a drafted deputyCall with day, and pickup.draftUse validate; wrong shapes fail` — round-trips `{ deputyDrafted: { ask: 2, hold: 'ceiling', answer: 'change' }, draftSent: true }`, `deputyCall: { ...call, step: 'drafted', standIn: 'drafted', cause: 'drafted', answer: 'change', note: 'n', quotes: ['q'], day: { date: '2026-12-11', used: 0, limit: 0.1 } }` and `pickup: { answer: 5, draftUse: 'edited' }`; refuses `deputyDrafted` `{ ask: 0, ... }`, `{ ..., answer: 'merge' }`, `draftSent: false`, `pickup: { answer: 5, draftUse: 'kept' }`, `deputyCall.day.used: -1`. And `#6956 AC14.1: draftAsked is true only while the drafted question is the pending one` over `{ asked: 2, held: { reason: 'ceiling', text: '' }, question: {...}, deputyDrafted: { ask: 2, hold: 'ceiling', answer: 'change' } }` (true), with `asked: 3`, `held: null`, `question: null`, another hold, or no `deputyDrafted` (each false).

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test --test-name-pattern "#6956" tests/bin-lib/engine/holds.test.js tests/bin-lib/engine/checkpoint.test.js`
Expected: FAIL after Step 1 — no draft lines, no draft marker, `deputyDrafted`/`draftAsked` undefined, the new checkpoint keys refused as unknown shapes.

- [ ] **Step 3: Implement**

- `deputy-rule.js`: the two functions beside `markerLine`/`markerPattern`, same escaping; update the header's name list and export them.
- `holds.js` `questionText`: after the reading line and before `The rule for this kind of hold:`, when `draft` is set, push `The deputy (a model) suggests: {answer}`, then for `change` `  Its note: "{note}"` (the note as given: Task 5 hands in the stored, already neutralized note), then one `  It quotes: "{modelText(q)}"` per quote. It returns the quieted body, then, when `draft` is set, `deputyRule.draftMarkerLine(repoName, number, ask, reason)` on its own line, then the question's own `markerLine`, which stays the last line. When the sibling part "Held questions carry the worker's card and the item's title" has landed, its worker's-account lines come before the draft lines. `ask` reads `draft` from `desc` and passes it to `questionText`. `highestAsk` is not changed (its pattern names `question|accept|withdrawn` and `deputyRule.markerPattern` needs `engine-deputy `: neither reads `engine-deputy-draft`).
- `holds.deputyDrafted` mirrors `deputyAnswered` (`:79-90`) over `draftMarkerPattern`, returning `{ ask, hold, answer }`.
- `checkpoint.js`: `STEPS_DEPUTY` gains `'drafted'`; `isDeputyCall` gains `optional(isDay, v.day)` with `isDay = (d) => isObject(d) && /^\d{4}-\d\d-\d\d$/.test(d.date) && [d.used, d.limit].every((n) => typeof n === 'number' && Number.isFinite(n) && n >= 0)`; `pickup`'s check gains `(v.draftUse === undefined || DRAFT_USES.includes(v.draftUse))`; `ADDITIVE` gains `deputyDrafted` and `draftSent` with descriptions in the file's style; the header's key list names both; `draftAsked(cp)` exported. Update the `deputyCall` description string's step list.

- [ ] **Step 4: Run the tests to verify they pass, and prove they can fail**

Run: `node --test tests/bin-lib/engine/holds.test.js tests/bin-lib/engine/checkpoint.test.js tests/bin-lib/engine/deputy.test.js tests/bin-lib/engine/deputy-load-order.test.js`
Expected: PASS.
Revert-to-red: change `draftMarkerLine`'s prefix to `engine-deputy `; `#6956 AC21.1 AC21.2 AC21.3` goes red on the `markerPattern` assertion; restore. Probe `draftMarkerPattern('a'.repeat(200000), 7)` against `'<!-- engine-deputy-draft ' + 'a'.repeat(200000)` once in a scratch script: milliseconds, not seconds (record the time in the report).

- [ ] **Step 5: Commit**

```bash
git add plugin/bin/lib/engine/deputy-rule.js plugin/bin/lib/engine/holds.js plugin/bin/lib/engine/checkpoint.js tests/bin-lib/engine/holds.test.js tests/bin-lib/engine/checkpoint.test.js
git commit -m "Write the deputy's draft into the question it belongs to — its lines before the rule line, its own marker, and the checkpoint fields that remember it"
```

### Task 4: The answers level pinned as it is, and the day's use on the deputy object

**Role:** integration
**Review risk:** high (a new field on every deputy object the hub reads)

**Files:**
- Create: `tests/fixtures/engine/deputy-answers-level.json`
- Modify: `plugin/bin/lib/engine/deputy.js:284-316` (`consider`), `:321-334` (`noAnswer`, `repeated`), `:361-405` (`run`'s `base` and its no-answer path), `:476-482` (`askRefused`)
- Modify: `plugin/bin/lib/engine/item-state.js:283-302` (`hold`)
- Test: `tests/bin-lib/engine/deputy.test.js`

**Interfaces:**
- Consumes: `checkpoint`'s `deputyCall.day` (Task 3); `shapes`' `deputy.day` check (Task 1).
- Produces: `consider`'s results carry `day: { date, used, limit }` once it has read the points (`over-limit`, `nothing-to-quote`, `no-account` and `call: true`); `noAnswer(s, { ..., day })` returns `day` when given; `deputyCall` carries `day` from `calling` on; the `held` event's `deputy` object carries `day` when the result does.

- [ ] **Step 1: Capture the answers level, then write the failing tests**

First, before any code of this task changes, check the modules that decide the answers level are as on the base: `git diff --quiet 6fdc107e53 -- plugin/bin/lib/engine/deputy.js plugin/bin/lib/engine/item-state.js plugin/bin/lib/engine/answers.js` (exit 0), and `node --test tests/bin-lib/engine/deputy.test.js tests/bin-lib/engine/holds.test.js` passes (Task 3's `questionText` change is additive and its no-draft equality is pinned there).

Add to `tests/bin-lib/engine/deputy.test.js` (after `ceilingHeld`):

```js
const GOLDEN = path.join(__dirname, '..', '..', 'fixtures', 'engine', 'deputy-answers-level.json');
// events of item 7 without their per-run fields and without deputy.day; comment bodies of the engine
const levelOf = (w) => ({
  events: w.events().filter((e) => e.item === 7).map(strip).map((e) => (e.deputy ? { ...e, deputy: (({ day, ...rest }) => rest)(e.deputy) } : e)),
  comments: mine(w).map((c) => c.body),
});

test('#6956 AC16.1: at answers a fixture hold and reply write the events and post the comments pinned before this change, deputy.day aside', async (t) => {
  const answered = levelOf((await answeredCeiling(t)).w);
  t.mock.restoreAll();
  const passed = levelOf((await ceilingHeld(t, 'ANSWER: pass\nREASON: not sure')).w);
  const got = { answered, passed };
  if (process.env.DEPUTY_ANSWERS_LEVEL_WRITE === '1') fs.writeFileSync(GOLDEN, JSON.stringify(got, null, 2) + '\n');
  assert.deepStrictEqual(got, JSON.parse(readText(GOLDEN)));
});
```

(`readText` from `tests/helpers/read-skill.js`, so a CRLF checkout reads LF.) Run `DEPUTY_ANSWERS_LEVEL_WRITE=1 node --test --test-name-pattern "#6956 AC16.1" tests/bin-lib/engine/deputy.test.js` once to write the fixture, then run it twice without the variable: both PASS (the fixture is deterministic; if a field differs between runs, such as a duration, drop it in `levelOf` and say so in the report). Inspect the fixture: no absolute path of this machine.

Then add the day tests:

```js
test('#6956 AC12.1: a hold the day was read for carries day: the UTC date, the points used before this call, the limit in force', async (t) => {
  useDeputy(t);
  const { w, launch } = ceilingWorld(t, { replies: ['ANSWER: pass\nREASON: not sure'] });
  spentToday(w, 0.04);
  await goWith(w, launch);
  const { day } = kinds(w, 'held')[0].deputy;
  assert.deepStrictEqual([day.date, day.limit], [new Date(w.now).toISOString().slice(0, 10), 0.1]);
  assert.ok(Math.abs(day.used - 0.04) < 1e-9, String(day.used));
  t.mock.restoreAll();
  useDeputy(t);
  const over = ceilingWorld(t);
  spentToday(over.w, 0.10);
  await goWith(over.w, over.launch);
  const o = kinds(over.w, 'held')[0].deputy;
  assert.deepStrictEqual([o.cause, o.day.limit], ['over-limit', 0.1]);
  assert.ok(o.day.used >= o.day.limit);
});

test('#6956 AC12.2: a hold the day was not read for carries no day: off, settings unread, no weights, not the deputy kind', async (t) => {
  for (const [cause, deputyOn] of [['off', { on: false }], ['settings-unread', { read: () => ({ ok: false, why: 'x' }) }]]) {
    const { held } = await ceilingHeld(t, undefined, { deputyOn });
    assert.deepStrictEqual([held.deputy.cause, 'day' in held.deputy], [cause, false]);
    t.mock.restoreAll();
  }
  useDeputy(t);
  const none = ceilingWorld(t, { weightsText: null });
  await goWith(none.w, none.launch);
  assert.deepStrictEqual([kinds(none.w, 'held')[0].deputy.cause, 'day' in kinds(none.w, 'held')[0].deputy], ['no-weights', false]);
  t.mock.restoreAll();
  useDeputy(t);
  const g = world(t, { ghCap: 2000 });
  weights(g);
  g.queue.push(edit('g', cardText('gap', { open: 'which file?' })));
  await goWith(g, deputyLaunch(g, []));
  assert.deepStrictEqual([kinds(g, 'held')[0].deputy.cause, 'day' in kinds(g, 'held')[0].deputy], ['not-handed-over', false]);
});
```

Any existing assertion that deep-equals a whole `deputy` object of a hold the day was read for gains `day` (the gap object at `:626` does not: the day is not read there).

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test --test-name-pattern "#6956 AC12" tests/bin-lib/engine/deputy.test.js`
Expected: FAIL after Step 1 — `held.deputy.day` is undefined (`#6956 AC16.1` passes: it pins today's answers level).

- [ ] **Step 3: Implement**

- `consider`: `const day = { date: dayOf(files.isoOf(s.ctx.now)), used: total, limit }` right after `pointsToday` (`:306`), the same `today` it already computes; pass `{ day }` on `no('over-limit', { limit, day })`, `no('nothing-to-quote', { day })`, `no('no-account', { day })` and the `call: true` result. A `call-failed` from the `catch` read no day.
- `noAnswer(s, { ..., day })`: `...(day ? { day } : {})` on its result. `run`: `base` gains `...(c.day ? { day: c.day } : {})` (so `endCall`, `repeated` and `askRefused` find it on the checkpoint); its no-answer call passes `day: c.day`. `repeated` passes `day: call.day`. `askRefused`'s `deputy` object gains `...(call.day ? { day: call.day } : {})`.
- `item-state.js` `hold`: the `deputy` object gains `...(got.day ? { day: got.day } : {})` after `failing`.

- [ ] **Step 4: Run the tests to verify they pass, and prove they can fail**

Run: `node --test tests/bin-lib/engine/deputy.test.js tests/bin-lib/engine/deputy-day.test.js tests/bin-lib/engine/holds.test.js tests/bin-lib/engine/run-item.test.js`
Expected: PASS, including `#6956 AC16.1` and the existing kill tests at `deputy.test.js:943-962` (the repeated `deputy` object carries the same `day`).
Revert-to-red: drop `day` from `base`; the passed-kill test at `:943` goes red (repeat lacks `day`); restore. Mutate `commentText`'s `Its acceptance comes to you.` to `Its acceptance comes to him.`; `#6956 AC16.1` goes red; restore.

- [ ] **Step 5: Commit**

```bash
git add tests/fixtures/engine/deputy-answers-level.json plugin/bin/lib/engine/deputy.js plugin/bin/lib/engine/item-state.js tests/bin-lib/engine/deputy.test.js
git commit -m "Put the day's use of the points on the deputy object — date, used and limit wherever consider read them, and the answers level pinned as it was"
```

### Task 5: The deputy writes a draft at `drafts`

**Role:** judgment
**Review risk:** high (a model's text reaches a public comment and, at one press, a worker)

**Files:**
- Modify: `plugin/bin/lib/engine/deputy.js:29` (require and re-export the two draft-marker names), `:149-155` (`STAND_IN_FOR`), `:248-257` (`DONE_STEPS`, `alreadyAsked`), `:286-316` (`consider`), `:321-334` (`noAnswer`, `repeated`), `:361-423` (`run`), `:538-542` (exports)
- Modify: `plugin/bin/lib/engine/item-state.js:283-331` (`hold`, `postHold`)
- Test: `tests/bin-lib/engine/deputy.test.js`

**Interfaces:**
- Consumes: `settings.deputyLevel` (Task 2); `holds.questionText`/`ask` with `draft`, `deputyRule.draftMarkerLine` (Task 3); `deputyCall.step 'drafted'`, `deputyDrafted` (Task 3); `day` on `base` (Task 4).
- Produces:
  - `consider(s, cp, desc)`: `'off'` when `deputyLevel(read.values.deputy) === 'off'`; the `older-rule` check applies to `drafts` as to `answers`; a drafted call recorded for this very hold and not yet followed by its `held` move (`cp.deputyCall.step === 'drafted' && alreadyAsked(cp, desc.reason)`) returns `already-asked` before anything else but the kind; then `cp.deputyAnswered || cp.deputyDrafted` returns `already-answered`; the `call: true` result carries `level`.
  - `run(s, cp, desc)` at `drafts`, for a reply that passes `decide` and `checkQuotes`: `{ answered: false, outcome: 'drafted', cause: 'drafted', standIn: 'drafted', standInText: 'the deputy drafted an answer; sending it is yours', block, reading: null, points, failing, day, draft }` with `draft = { answer, note?, quotes }`. Nothing is carried out.
  - The checkpoint after a draft: `deputyCall = { ...base, step: 'drafted', standIn: 'drafted', cause: 'drafted', answer, note? (the stored note), quotes, points, reading: null }` and `deputyDrafted = { ask, hold, answer }`, written in one `state.put` before the question is posted; `postHold`'s move rewrites `deputyDrafted.ask` to the number the question was posted under and leaves `deputyCall.ask` as recorded (after a withdrawn post the two differ; readers of the draft match `deputyCall` to `deputyDrafted` by `step === 'drafted'` and `hold`, never by `ask` — Task 7's `draftUseOf`).
  - The stored note: `s.scrub(holds.modelText(reply.note)).trim()` (`modelText`'s `neutralize` already puts U+200B after every `@`, so the question's `quiet` leaves it as it is); a stored note that is empty or longer than `answers.NOTE_MAX` makes the reply a pass (`cause: 'passed'`, `reading` the reply's `why`), as an over-long note is today. The event's `draft.quotes`: `reply.quotes.map((q) => s.scrub(q))`.

Failure paths of the new step:

| Call | Failure | Next move | Line / record |
|---|---|---|---|
| the `drafted` `state.put` | throws (disk) | the error leaves `hold`; its guard clears `engine` (`item-state.js:290-295`); the next pass's call is `calling`→ cut off as today | none new |
| `holds.ask` posting the drafted question | post fails | `postHold`'s `SetupFault` at the hold's step, as today; the next pass finds `drafted` + not posted → `already-asked` → same draft, no call | today's setup wait |
| kill after the post, before the `held` move | — | `withdrawAsking` withdraws it; the hold is asked again with the same recorded draft under the next number | `question N (...) was withdrawn` |

- [ ] **Step 1: Write the failing tests**

In `tests/bin-lib/engine/deputy.test.js`, give `useDeputy` a `level` option (absent: today's `{ on: true, rule }` value, which `deputyLevel` reads as `answers`; `'drafts'`: `{ on: false, rule, level: 'drafts' }`; `'answers'`: `{ on: true, rule, level: 'answers' }`) and `ceilingHeld` passes `deputyOn` through as today. Then:

```js
const DRAFT_NOTE = 'read only the top part of src/a.js';
const drafts = (t, over = {}) => useDeputy(t, { level: 'drafts', ...over });
const questionOf = (w) => questionComments(w).pop().body;

test('#6956 AC5.1 AC5.2 AC5.3: at drafts an allowed, quoted reply is drafted, not carried out; the held event carries the draft', async (t) => {
  drafts(t);
  const { w, launch } = ceilingWorld(t, { replies: [CHANGE] });
  const r = await goWith(w, launch);
  assert.deepStrictEqual([r.end, r.reason, launch.calls.length], ['held', 'ceiling', 1]);
  assert.deepStrictEqual([deputyDecided(w).length, deputyComments(w).length, kinds(w, 'sent-back').filter((e) => e.reason === 'change').length, w.launches.length], [0, 0, 0, 2]);
  const held = kinds(w, 'held')[0];
  const { day, ...d } = held.deputy;
  assert.deepStrictEqual({ ...d, points: typeof d.points }, { rule: 1, outcome: 'drafted', cause: 'drafted', reading: null, points: 'number', failing: [], draft: { answer: 'change', note: DRAFT_NOTE, quotes: [CARD_LINE] } });
  assert.ok(day && held.worker, 'the day and the call worker block');
  assert.deepStrictEqual(shapes.validateEvent(held).errors, []);
  assert.deepStrictEqual(w.cp().deputyDrafted, { ask: w.cp().asked, hold: 'ceiling', answer: 'change' });
  assert.strictEqual(w.cp().deputyAnswered, null);
  // run-again: a third trip back for failing tests (AC4.1's world) at drafts: draft.answer run-again, no note, nothing carried out
});

test('#6956 AC6.1 AC6.2: the posted question holds the draft lines before the rule line, standIn drafted and its text', async (t) => {
  drafts(t);
  const { w, launch } = ceilingWorld(t, { replies: [CHANGE] });
  await goWith(w, launch);
  const lines = questionOf(w).split('\n');
  const at = lines.indexOf('The deputy (a model) suggests: change');
  assert.deepStrictEqual(lines.slice(at, at + 4), ['The deputy (a model) suggests: change', `  Its note: "${DRAFT_NOTE}"`, `  It quotes: "${CARD_LINE}"`, `The rule for this kind of hold: ${holds.ruleFor('ceiling')}`]);
  assert.strictEqual(lines[lines.length - 2], `<!-- engine-deputy-draft widgets#7 q${w.cp().asked} ceiling -->`);
  const q = kinds(w, 'held')[0].question;
  assert.deepStrictEqual([q.standIn, q.standInText], ['drafted', 'the deputy drafted an answer; sending it is yours']);
  assert.ok(!w.lines.some((l) => l.includes('engine-deputy-draft')), 'the marker is not printed');
});

test('#6956 AC7.1 AC7.2 AC7.3: the note is one neutralized text on the event, in the question and on the checkpoint; empty or over the limit after it is a pass', async (t) => {
  drafts(t);
  const box = { dir: '' };
  const raw = () => ['ANSWER: change', `NOTE: read @someone's note on #123 and [x](https://e.example) <b>this</b> in ${box.dir}/src/a.js`, 'then the rest', 'REASON: the card says so', `QUOTE: ${CARD_LINE}`].join('\n');
  const { w, launch } = ceilingWorld(t, { replies: [raw] });
  box.dir = w.dir;
  await goWith(w, launch);
  const note = kinds(w, 'held')[0].deputy.draft.note;
  assert.strictEqual(questionOf(w).split('\n').find((l) => l.startsWith('  Its note: "')), `  Its note: "${note}"`);
  assert.strictEqual(w.cp().deputyCall.note, note);
  assert.ok(!note.includes('\n') && !/@(?=[^\s​])/.test(note) && !note.includes('#123') && !note.includes('](') && !note.includes('<b>') && !note.includes(w.dir), note);
  assert.ok(note.length <= require(path.join(LIB, 'engine', 'answers')).NOTE_MAX);
  t.mock.restoreAll();
  for (const bad of ['#123 #456', '<'.repeat(2000)]) {
    drafts(t);
    const p = ceilingWorld(t, { replies: [['ANSWER: change', `NOTE: ${bad}`, 'REASON: r', `QUOTE: ${CARD_LINE}`].join('\n')] });
    await goWith(p.w, p.launch);
    const d = kinds(p.w, 'held')[0].deputy;
    assert.deepStrictEqual([d.outcome, d.cause, 'draft' in d, p.w.cp().deputyDrafted], ['passed', 'passed', false, null], bad.slice(0, 8));
    t.mock.restoreAll();
  }
});

test('#6956 AC4.1: drafts rule 2 on an engine that runs rule 1 is older-rule with its notice', async (t) => {
  const { launch, held } = await ceilingHeld(t, undefined, { deputyOn: { level: 'drafts', rule: 2 } });
  assert.deepStrictEqual([launch.calls.length, held.deputy.cause, held.question.standIn], [0, 'older-rule', 'older-rule']);
});

test('#6956 AC8.1 AC8.2 AC8.4: a draft uses the item one answer; a later hold of the same admission is already-answered; a pass does not', async (t) => {
  drafts(t);
  const { w, launch } = ceilingWorld(t, { replies: [CHANGE] });
  await goWith(w, launch);
  w.comments.push({ number: 7, id: ++w.commentIds, login: 'boss', type: 'User', body: '/answer change read less' });
  w.queue.push({ ...edit('n1'), card: null }, { ...edit('n2'), card: null });
  const again = deputyLaunch(w, ['ANSWER: pass\nREASON: no card']);
  await goWith(w, again);
  assert.deepStrictEqual([again.calls.length, kinds(w, 'held').pop().deputy.outcome, kinds(w, 'held').pop().deputy.cause], [0, 'not-called', 'already-answered']);
  // AC8.4 stays as AC11.2 (deputy.test.js:797) pins it: run that test at level drafts too (a pass, then a later different hold is called)
});

test('#6956 AC8.3: an item answered at answers earns no draft; one drafted for earns no answer after a move to answers', async (t) => {
  for (const [level, seed] of [['drafts', { deputyAnswered: { ask: 1, hold: 'no-ci-run', decision: 'run-again' } }], ['answers', { deputyDrafted: { ask: 1, hold: 'no-ci-run', answer: 'run-again' } }]]) {
    useDeputy(t, { level });
    const { w, launch } = ceilingWorld(t, { replies: [CHANGE] });
    const seeded = (s, cp) => { if (!cp.held && !cp.deputyAnswered && !cp.deputyDrafted) checkpoint.writeCheckpoint(w.itemDir, checkpoint.bump(cp, seed), w.ctx().now); return null; };
    await goWith(w, launch, { deps: { beforeStep: seeded } });
    assert.deepStrictEqual([launch.calls.length, kinds(w, 'held')[0].deputy.cause], [0, 'already-answered'], level);
    t.mock.restoreAll();
  }
});

// One scenario at one level: the held event's deputy object and question block, and the question's body.
async function scenarioAt(t, level, { reply, deputyOn = {}, weightsText, spent, kill = false } = {}) {
  useDeputy(t, { level, ...deputyOn });
  const { w, launch } = ceilingWorld(t, { replies: reply === undefined ? [] : [reply], ...(weightsText === undefined ? {} : { weightsText }) });
  if (spent) spentToday(w, spent);
  if (kill) { const k = killedAt(w, isQuestionPost, { before: true }); await goWith(w, launch, { ctx: { github: k.github } }); }
  await goWith(w, launch);
  const held = kinds(w, 'held')[0];
  t.mock.restoreAll();
  return { deputy: held.deputy, question: held.question, body: questionOf(w) };
}
const NO_DRAFT = {
  passed: { reply: 'ANSWER: pass\nREASON: not sure' },
  'no-quote': { reply: ['ANSWER: change', 'NOTE: n', 'REASON: r', 'QUOTE: an invented line of text'].join('\n') },
  'not-allowed': { reply: ['ANSWER: run-again', 'REASON: r', `QUOTE: ${CARD_LINE}`].join('\n') },
  'call-failed': { reply: { reply: '', outcome: 'died', reason: 'exit' } },
  'no-weights': { weightsText: null },
  'over-limit': { spent: 0.10 },
  'older-rule': { deputyOn: { rule: 2 } },
  'settings-unread': { deputyOn: { read: () => ({ ok: false, why: 'x' }) } },
  'already-asked': { reply: 'ANSWER: pass\nREASON: not sure', kill: true },
};

test('#6956 AC10.1: at drafts every no-draft outcome writes the same deputy object and question as answers', async (t) => {
  for (const [cause, opts] of Object.entries(NO_DRAFT)) {
    const a = await scenarioAt(t, 'answers', opts);
    const d = await scenarioAt(t, 'drafts', opts);
    assert.strictEqual(a.deputy.cause, cause === 'already-asked' ? 'passed' : cause, cause);
    assert.deepStrictEqual(d, a, cause);
  }
});

test('#6956 AC11.1: a day at the limit stops a draft with over-limit as it stops an answer', async (t) => {
  drafts(t);
  const { w, launch } = ceilingWorld(t, { replies: [CHANGE] });
  spentToday(w, 0.10);
  await goWith(w, launch);
  assert.deepStrictEqual([launch.calls.length, kinds(w, 'held')[0].deputy.cause], [0, 'over-limit']);
});

test('#6956 AC23.1: a kill after the drafted put and before the question post posts the same draft with no second call and the points once', async (t) => {
  const want = await (async () => { drafts(t); const u = ceilingWorld(t, { replies: [CHANGE] }); await goWith(u.w, u.launch); t.mock.restoreAll(); return u.w; })();
  drafts(t);
  const { w, launch } = ceilingWorld(t, { replies: [CHANGE] });
  const k = killedAt(w, isQuestionPost, { before: true });
  await goWith(w, launch, { ctx: { github: k.github } });
  assert.deepStrictEqual([k.state.kills, w.cp().deputyCall.step, kinds(w, 'held').length], [1, 'drafted', 0]);
  await goWith(w, launch);
  assert.strictEqual(launch.calls.length, 1, 'called once');
  assert.deepStrictEqual(kinds(w, 'held')[0].deputy, kinds(want, 'held')[0].deputy);
  const pts = (x) => require(path.join(LIB, 'engine', 'deputy-day')).pointsToday({ events: x.events(), weights: JSON.parse(WEIGHTS_TEXT), today: new Date(x.now).toISOString().slice(0, 10) }).own;
  assert.strictEqual(pts(w), pts(want));
});

test('#6956 AC14.2: a kill after the drafted question was posted and before its held move: withdrawn, asked again under the next number with the same draft', async (t) => {
  drafts(t);
  const { w, launch } = ceilingWorld(t, { replies: [CHANGE] });
  const k = killedAt(w, isQuestionPost, { before: false });
  await goWith(w, launch, { ctx: { github: k.github } });
  await goWith(w, launch);
  assert.strictEqual(launch.calls.length, 1);
  assert.strictEqual(w.comments.filter((c) => c.body.includes('<!-- engine-withdrawn')).length, 1);
  const helds = kinds(w, 'held');
  assert.strictEqual(helds.length, 1);
  assert.strictEqual(helds[0].deputy.draft.note, DRAFT_NOTE);
  assert.deepStrictEqual(w.cp().deputyDrafted, { ask: w.cp().asked, hold: 'ceiling', answer: 'change' });
  assert.ok(questionOf(w).includes(`<!-- engine-deputy-draft widgets#7 q${w.cp().asked} ceiling -->`));
});
```

Write out the two commented parts in the same style: `AC5.3`'s run-again case uses the world of `AC4.1` (`deputy.test.js:574`) with `useDeputy(t, { level: 'drafts' })` and asserts `'note' in held.deputy.draft === false`, `deputyDecided(w).length === 0` and no `started` event after the hold; `AC10.1` adds, compared the same way at both levels, `nothing-to-quote` (the `readCard` mock of `deputy.test.js:752`), `no-account` (`AC11.1`'s stale allowance, `:783-794`), `not-handed-over` (`deputy.run` on a gap hold, as `AC5.2` calls it) and `off` (`useDeputy(t, { on: false })`).

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test --test-name-pattern "#6956 AC(4|5|6|7|8|10|11|14|23)" tests/bin-lib/engine/deputy.test.js`
Expected: FAIL after Step 1 — at `drafts` the deputy is `off` today (`on.on !== true`, `deputy.js:295`).

- [ ] **Step 3: Implement**

- `deputy.js`: `STAND_IN_FOR` gains `drafted: 'drafted'` (no `STAND_IN_TEXT` entry: `standInText` falls back to `question.STAND_IN_TEXT.drafted`). `DONE_STEPS` gains `'drafted'`. `consider` as in Interfaces (`settings.deputyLevel` read at call time). `noAnswer` passes `draft` through (`...(draft ? { draft } : {})`); `repeated(s, call)` adds, for `call.step === 'drafted'`, `draft: { answer: call.answer, ...(call.answer === 'change' ? { note: call.note } : {}), quotes: call.quotes }` and `outcome: 'drafted'` (its `cause` is `drafted`).
- `run`: after the reply passes `decide` and `checkQuotes`, at `c.level === 'drafts'` make the stored note (Interfaces); empty or over `answers.NOTE_MAX` turns `verdict` into `{ cause: 'passed', reading: reply.why }` before the existing no-answer block, so a pass is written exactly as today. Otherwise one `state.put` with the `drafted` `deputyCall`, `deputyDrafted`, `worker: null, engine: null`, then `return noAnswer(s, { outcome: 'drafted', cause: 'drafted', block, reading: null, points, failing: c.failing, day: c.day, draft })`. The `answers` path below is untouched: no `decided` event, no `engine-deputy` comment, no trip and no run-again ever start from a draft (spec Gotcha: a `decided` event by `deputy` would make the sent draft's trip the deputy's in `measure.js`).
- Re-export `draftMarkerLine` and `draftMarkerPattern` from `deputy-rule.js`, as `deputy.js`' header says every name there is.
- `item-state.js` `hold`: pass `draft: got.draft` into the `desc` handed to `postHold` and `...(got.draft ? { draft: got.draft } : {})` into the `deputy` object (after `day`). `postHold`: when `desc.draft` is set, the move's patch gains `deputyDrafted: { ask: asked.ask, hold: reason, answer: desc.draft.answer }`; the printed lines skip the draft marker line as they skip the question marker (`lines.slice(0, -1)` → also drop a line that starts with `<!-- engine-deputy-draft `).

- [ ] **Step 4: Run the tests to verify they pass, and prove they can fail**

Run: `node --test tests/bin-lib/engine/deputy.test.js tests/bin-lib/engine/deputy-load-order.test.js tests/bin-lib/engine/holds.test.js tests/bin-lib/engine/run-item.test.js tests/bin-lib/engine/stand-in-shapes.test.js`
Expected: PASS, `#6956 AC16.1` included (the answers level is unchanged).
Revert-to-red: (a) drop the `drafted`-first check in `consider` → `#6956 AC23.1` goes red (`already-answered` replaces the repeat); (b) store `reply.note` without `holds.modelText` → `#6956 AC7.1 AC7.2 AC7.3` goes red; (c) drop `cp.deputyDrafted` from the `already-answered` check → `#6956 AC8.1 AC8.2 AC8.4` goes red. Restore each.

- [ ] **Step 5: Commit**

```bash
git add plugin/bin/lib/engine/deputy.js plugin/bin/lib/engine/item-state.js tests/bin-lib/engine/deputy.test.js
git commit -m "Let the deputy draft at the drafts level — the same checked reply written into the question and the held event, carried out nowhere, once per item"
```

### Task 6: The draft is the item's one answer across admissions

**Role:** integration
**Review risk:** high (decision logic: once-per-item eligibility across admissions)

**Files:**
- Modify: `plugin/bin/lib/engine/run-item.js:76` (require `deputyDrafted`), `:204-230` (`admitPath`'s seed)
- Test: `tests/bin-lib/engine/run-item.test.js`
- Test: `tests/bin-lib/engine/accept.test.js`
- Test: `tests/bin-lib/engine/deputy.test.js`

**Interfaces:**
- Consumes: `holds.deputyDrafted` (Task 3), `consider`'s `already-answered` on `cp.deputyDrafted` (Task 5).
- Produces: an admission's first checkpoint carries `deputyDrafted: holds.deputyDrafted(comments, isMine, repoName, s.number)` beside `deputyAnswered`, read from the same `comments` before the claim.

The three consumers of `cp.deputyAnswered` each get a draft twin of the answer test that already pins them (AC22.4): the Accept mark (answer: `accept.test.js:1503` "AC10.3"), `deputy.consider` (answer: `deputy.test.js:764` "AC10.1"), the admission seed (answer: `run-item.test.js:2182` "AC10.2").

- [ ] **Step 1: Write the failing tests**

`tests/bin-lib/engine/run-item.test.js` (after `:2207`):

```js
test('#6956 AC21.4 AC22.1 AC22.2 AC22.4: an admission after an earlier admission drafted holds deputyDrafted from the draft marker, the same asked, and deputyAnswered null', async (t) => {
  const holdsMod = require(path.join(LIB, 'engine', 'holds'));
  const w = world(t);
  w.permissions.boss = 'admin';
  // the drafted question an earlier admission posted: the real questionText with a draft, so both markers are real
  const body = holdsMod.questionText({ reason: 'ceiling', station: 'build', repoName: 'widgets', number: 7, ask: 1, found: ['x'], checked: 'y', offers: ['change', 'stop'], draft: { answer: 'change', note: 'read the top part', quotes: ['STATUS: partial'] } });
  w.comments.push({ number: 7, id: 10, login: 'engine-bot', type: 'Bot', body });
  let first;
  w.queue.push(edit('p', cardText('partial')), edit('p', cardText('partial')));
  await go(w, { deps: { onTaken: () => { first = JSON.parse(readText(path.join(w.itemDir, 'checkpoint.json'))); } } });
  assert.deepStrictEqual([first.deputyDrafted, first.deputyAnswered, first.asked], [{ ask: 1, hold: 'ceiling', answer: 'change' }, null, 1]);
});

test('#6956 AC21.4: an admission with no draft marker of the engine seeds deputyDrafted null', async (t) => {
  const w = world(t);
  w.comments.push({ number: 7, id: 10, login: 'someone', type: 'User', body: '<!-- engine-deputy-draft widgets#7 q1 ceiling -->' });
  let first;
  w.queue.push(edit('p', cardText('partial')), edit('p', cardText('partial')));
  await go(w, { deps: { onTaken: () => { first = JSON.parse(readText(path.join(w.itemDir, 'checkpoint.json'))); } } });
  assert.deepStrictEqual([first.deputyDrafted, first.asked], [null, 0]);
});
```

`tests/bin-lib/engine/deputy.test.js` (after `:772`):

```js
test('#6956 AC8.2 AC22.1 AC22.4: a hold of an item seeded with deputyDrafted calls zero times with already-answered, at either level', async (t) => {
  for (const level of ['drafts', 'answers']) {
    const box = useDeputy(t, { level });
    const { w, launch } = ceilingWorld(t, { replies: [CHANGE] });
    const seeded = (s, cp) => { if (!cp.deputyDrafted && !cp.held) checkpoint.writeCheckpoint(w.itemDir, checkpoint.bump(cp, { deputyDrafted: { ask: 1, hold: 'ceiling', answer: 'change' } }), w.ctx().now); return null; };
    await goWith(w, launch, { deps: { beforeStep: seeded } });
    const held = kinds(w, 'held')[0];
    assert.deepStrictEqual([launch.calls.length, held.deputy.cause, held.question.standIn, box.reads], [0, 'already-answered', 'not-handed-over', 0], level);
    t.mock.restoreAll();
  }
});
```

`tests/bin-lib/engine/accept.test.js` (after `:1514`):

```js
test('#6956 AC9.1 AC22.3 AC22.4: an item with a draft, sent or seeded, is not marked deputy-answered: the mark input is false and the mark is as if typed', async (t) => {
  const question = require(path.join(LIB, 'engine', 'question'));
  const holdsMod = require(path.join(LIB, 'engine', 'holds'));
  const body = holdsMod.questionText({ reason: 'ceiling', station: 'build', repoName: 'widgets', number: 7, ask: 1, found: ['x'], checked: 'y', offers: ['change', 'stop'], draft: { answer: 'change', note: 'read the top part', quotes: ['STATUS: partial'] } });
  const { w } = await toAccept(t, { comments: [{ number: 7, id: 10, login: 'engine-bot', type: 'Bot', body }] });
  assert.deepStrictEqual(w.cp().deputyDrafted, { ask: 1, hold: 'ceiling', answer: 'change' });
  const seen = [];
  const real = question.markOf;
  t.mock.method(question, 'markOf', (inputs) => { seen.push(inputs.deputyAnswered); return real(inputs); });
  const s = stateOf(w);
  const typed = accept.gather(s, { ...w.cp(), deputyDrafted: null }, 1).mark;
  const drafted = accept.gather(s, { ...w.cp(), draftSent: null }, 1).mark;
  assert.deepStrictEqual(drafted, typed);
  assert.ok(seen.length >= 2 && seen.every((v) => v === false), JSON.stringify(seen));
  assert.ok(!drafted.why.includes('deputy-answered'));
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test --test-name-pattern "#6956" tests/bin-lib/engine/run-item.test.js tests/bin-lib/engine/accept.test.js`
Expected: FAIL after Step 1 — the admission seeds no `deputyDrafted` (`undefined`, not the marker's value).

- [ ] **Step 3: Implement `admitPath`'s seed in `plugin/bin/lib/engine/run-item.js`**

`const draftedBefore = deputyDrafted(comments, isMine, repoName, s.number);` beside `answeredBefore` (`:210`), before `endWaits` (a failed read still leaves nothing written), and `deputyDrafted: draftedBefore` on `first` (`:229`). Extend the comment above it: the deputy's one answer or draft.

- [ ] **Step 4: Run the tests to verify they pass, and prove they can fail**

Run: `node --test tests/bin-lib/engine/run-item.test.js tests/bin-lib/engine/accept.test.js tests/bin-lib/engine/deputy.test.js`
Expected: PASS.
Revert-to-red: seed `deputyDrafted: null` in `first`; `#6956 AC21.4 AC22.1 AC22.2 AC22.4` and `#6956 AC9.1 AC22.3 AC22.4`'s first assertion go red; restore. In `accept.js` (not changed) temporarily pass `deputyAnswered: cp.deputyAnswered != null || cp.deputyDrafted != null`; `#6956 AC9.1 AC22.3 AC22.4` goes red; restore.

- [ ] **Step 5: Commit**

```bash
git add plugin/bin/lib/engine/run-item.js tests/bin-lib/engine/run-item.test.js tests/bin-lib/engine/accept.test.js tests/bin-lib/engine/deputy.test.js
git commit -m "Seed the deputy's draft at admission beside its answer — a new grant earns no second call, and Accept never reads a draft as the deputy's answer"
```

### Task 7: What he did with the draft (`draftUse`)

**Role:** judgment
**Review risk:** high (auth: only an admin's answer is read; the closed rule decides one of three words)

**Files:**
- Modify: `plugin/bin/lib/engine/answers.js:209-211` (a `draftUseOf` beside `pickupOf`), `:285-320` (`handAction`), `:381-423` (`carryRunAgain`), `:428-447` (`changeTrip`), `:456-459` (`finishDecided`), `:463-519` (`carry`), `:542` (exports)
- Test: `tests/bin-lib/engine/answers.test.js`
- Test: `tests/bin-lib/engine/deputy-day.test.js`
- Test: `tests/bin-lib/engine/deputy.test.js` (the withdraw-and-ask-again seam of Task 5's `#6956 AC14.2` lives there)

**Interfaces:**
- Consumes: `checkpoint.draftAsked(cp)` (Task 3); `cp.deputyCall.note` at step `drafted`, and `deputyDrafted.ask` rewritten by `postHold` while `deputyCall.ask` is not (Task 5).
- Produces: `answers.draftUseOf(cp, word, note) -> { draftUse } | {}` — `{}` unless `checkpoint.draftAsked(cp)`; `not-used` when `word !== cp.deputyDrafted.answer`; `as-written` for `run-again` by its word; for `change`, `as-written` when `collapseWs(note) === collapseWs(drafted)` (`drafted` = `cp.deputyCall.note` when `cp.deputyCall.step === 'drafted'` and `cp.deputyCall.hold === cp.deputyDrafted.hold`; never keyed on `cp.deputyCall.ask`, which `postHold` does not rewrite when a withdrawn question is asked again under the next number — only `cp.deputyDrafted.ask` follows it, and `checkpoint.draftAsked(cp)` already ties that to `cp.asked`), else `edited`. His note is compared as written, after white-space collapse only: no `holds.modelText`, `neutralize`, `quiet` or `s.scrub` pass runs on his side (spec Plan Review Clarifications), so a note copied from the rendered page whose bytes differ from the stored one (a dropped U+200B after `@`, `<` for the stored `&lt;`, `](` for `] (`) reads `edited`, and the hub's byte-for-byte `draft.note` reads `as-written`. `draftSentOf(pick) -> { draftSent: true } | {}` for `as-written`/`edited`. The pick carried into every word path is `{ ...pickupOf(c), ...draftUseOf(cp, parsed.word, parsed.note) }`; `cp.pickup` (written by `changeTrip`'s trip back) may hold `draftUse`, so `finishDecided` writes it after a kill.

- [ ] **Step 1: Write the failing tests**

`tests/bin-lib/engine/answers.test.js` — a drafted ceiling hold, as `deputyHeld` (`:616-629`) builds the deputy's commented one:

```js
const DRAFT_NOTE = 'read only the top part of src/a.js; the rest is generated';
// Held at Build's ceiling with the deputy's draft recorded as Task 5 leaves it: the question posted, deputyCall at drafted.
async function draftedHeld(t, answer = 'change') {
  const w = world(t, { ghCap: GH_CAP });
  w.queue.push(edit('p', cardText('partial')), edit('p', cardText('partial')));
  assert.deepStrictEqual((await go(w)).reason, 'ceiling');
  const cp = w.cp();
  const call = { ask: cp.asked, hold: 'ceiling', step: 'drafted', standIn: 'drafted', cause: 'drafted', answer, ...(answer === 'change' ? { note: DRAFT_NOTE } : {}), quotes: ['STATUS: partial'], points: 0.01, reading: null, failing: [], posted: true };
  checkpoint.writeCheckpoint(w.itemDir, checkpoint.bump(cp, { deputyCall: call, deputyDrafted: { ask: cp.asked, hold: 'ceiling', answer } }), w.ctx().now);
  return w;
}
const decidedBy = (w) => kinds(w, 'decided').filter((e) => e.by === 'maintainer');

test('#6956 AC13.1 AC13.2 AC13.4 AC13.5 AC15.3: the draft note sent, with its white space changed, is as-written; another note is edited; both owe an outcome', async (t) => {
  for (const [note, use] of [[DRAFT_NOTE, 'as-written'], [`  ${DRAFT_NOTE.replace(/ /g, '   ')}\n`, 'as-written'], ['read the whole file', 'edited']]) {
    const w = await draftedHeld(t);
    const id = comment(w, `/answer change ${note}`);
    assert.strictEqual((await go(w, { deps: { beforeStep: toBuild } })).end, 'at-build');
    const [d] = decidedBy(w);
    assert.deepStrictEqual([d.decision, d.draftUse, d.answer, d.by], ['change', use, id, 'maintainer'], use);
    assert.deepStrictEqual([w.cp().draftSent, w.cp().pickup], [true, null]);
    assert.ok(!w.comments.filter((c) => c.login === 'boss').some((c) => c.body.includes('<!--')), 'his comment carries no marker');
  }
});

test('#6956 AC13.3 AC15.2: any other word is not-used and owes no outcome', async (t) => {
  const w = await draftedHeld(t);
  comment(w, '/answer stop');
  await go(w);
  assert.deepStrictEqual(decidedBy(w).map((e) => [e.decision, e.draftUse]), [['stop', 'not-used']]);
  assert.ok(!w.events().some((e) => 'draftOutcome' in e));
});

test('#6956 AC13.1: run-again is as-written by its word; draftUseOf is the closed rule', () => {
  const cp = (answer, note) => ({ asked: 3, held: { reason: 'no-ci-run', text: '' }, question: { id: 9, kind: 'no-ci-run', offers: ['run-again', 'change', 'stop'] },
    deputyDrafted: { ask: 3, hold: 'no-ci-run', answer }, deputyCall: { ask: 3, hold: 'no-ci-run', step: 'drafted', answer, ...(note ? { note } : {}) } });
  assert.deepStrictEqual(answersMod.draftUseOf(cp('run-again'), 'run-again', ''), { draftUse: 'as-written' });
  assert.deepStrictEqual(answersMod.draftUseOf(cp('run-again'), 'change', 'x'), { draftUse: 'not-used' });
  assert.deepStrictEqual(answersMod.draftUseOf(cp('change', 'a  b'), 'change', ' a b '), { draftUse: 'as-written' });
  assert.deepStrictEqual(answersMod.draftUseOf(cp('change', 'a b'), 'change', 'a c'), { draftUse: 'edited' });
});

test('#6956 AC13.2: a note copied from the rendered page, visibly equal but byte-different from the stored draft, is edited; the stored bytes are as-written', () => {
  const cp = (note) => ({ asked: 3, held: { reason: 'ceiling', text: '' }, question: { id: 9, kind: 'ceiling', offers: ['change', 'stop'] },
    deputyDrafted: { ask: 3, hold: 'ceiling', answer: 'change' }, deputyCall: { ask: 3, hold: 'ceiling', step: 'drafted', answer: 'change', note } });
  const stored = 'ask @\u200Bsomeone about &lt;b> first'; // what modelText stored: U+200B after @, &lt; for <
  assert.deepStrictEqual(answersMod.draftUseOf(cp(stored), 'change', 'ask @someone about <b> first'), { draftUse: 'edited' }, 'as the page renders it');
  assert.deepStrictEqual(answersMod.draftUseOf(cp(stored), 'change', stored), { draftUse: 'as-written' }, 'as the hub sends it back');
});

test('#6956 AC13.1 AC13.6: the classification matches the draft by step and hold, not by deputyCall.ask', () => {
  // after a withdrawn post the question is asked again as q4: deputyDrafted.ask follows it, deputyCall.ask stays 3
  const cp = { asked: 4, held: { reason: 'ceiling', text: '' }, question: { id: 9, kind: 'ceiling', offers: ['change', 'stop'] },
    deputyDrafted: { ask: 4, hold: 'ceiling', answer: 'change' }, deputyCall: { ask: 3, hold: 'ceiling', step: 'drafted', answer: 'change', note: 'read less' } };
  assert.deepStrictEqual(answersMod.draftUseOf(cp, 'change', 'read less'), { draftUse: 'as-written' });
  assert.deepStrictEqual(answersMod.draftUseOf({ ...cp, deputyCall: { ...cp.deputyCall, hold: 'no-valid-card' } }, 'change', 'read less'), { draftUse: 'edited' }, 'another hold call is not this draft');
});

test('#6956 AC13.6 AC13.7: an answer to an earlier question of the item, or to a question with no draft, is never classified', () => {
  const base = { asked: 4, held: { reason: 'ceiling', text: '' }, question: { id: 9, kind: 'ceiling', offers: ['change', 'stop'] }, deputyCall: { ask: 3, hold: 'ceiling', step: 'drafted', answer: 'change', note: 'n' } };
  assert.deepStrictEqual(answersMod.draftUseOf({ ...base, deputyDrafted: { ask: 3, hold: 'ceiling', answer: 'change' } }, 'change', 'n'), {});
  assert.deepStrictEqual(answersMod.draftUseOf({ ...base, deputyDrafted: null }, 'change', 'n'), {});
});

test('#6956 AC24.1: a non-admin /answer change with the draft note is not carried out and not classified', async (t) => {
  const w = await draftedHeld(t);
  comment(w, `/answer change ${DRAFT_NOTE}`, 'writer');
  await go(w);
  assert.deepStrictEqual([kinds(w, 'decided').length, w.cp().draftSent, Boolean(w.cp().held)], [0, undefined, true]);
  assert.deepStrictEqual(replies(w), [REFUSED]);
});

test('#6956 AC15.3 AC15.4: a kill between the trip back and the decided move writes the decided event with draftUse once, and draftSent with it', async (t) => {
  // AC12.3's kill seam (answers.test.js:648-669) over draftedHeld + '/answer change ' + DRAFT_NOTE: after the restart,
  // one decided by maintainer with draftUse as-written, cp.draftSent true, cp.pickup null; and a waiting or interrupted pass in between keeps draftSent
});

test('#6956 AC13.3: a hand close of the issue on a drafted question is a stop that did not use the draft', async (t) => {
  // the issue closed by boss (answers.test.js's hand-action tests: w.issues.get(7).state = 'CLOSED' + a closed issue event by boss):
  // decided stop by maintainer with draftUse not-used
});
```

(`answersMod`: `require(path.join(LIB, 'engine', 'answers'))`; `REFUSED`, `replies`, `comment`, `toBuild` are the file's own.) Write the two commented tests out in full from the seams they name.

`tests/bin-lib/engine/deputy-day.test.js`:

```js
const draftedHeld = (item, at, w) => held(item, at, { outcome: 'drafted', cause: 'drafted', reading: null, draft: { answer: 'change', note: 'n', quotes: ['q'] } }, w);
const sent = (item, at) => check({ ...base(item, at), kind: 'decided', station: 'build', decision: 'change', by: 'maintainer', draftUse: 'as-written' });

test('#6956 AC11.1 AC11.2 AC23.2: a draft call counts in the own calls; the trip a sent draft starts is not the deputy one', () => {
  const out = pts([draftedHeld(1, D('08', '10'), worker(0.5)), sent(1, D('08', '11')), finished(1, D('08', '12'), 2)]);
  near(out.own, 0.5);
  near(out.trips, 0);
  assert.strictEqual(day.isCall(sent(2, D('08', '11'))), false);
  assert.strictEqual(day.isCall(draftedHeld(3, D('08', '10'), worker(0.1))), true);
});
```

`tests/bin-lib/engine/deputy.test.js` (after Task 5's `#6956 AC14.2`, reusing its `drafts`, `ceilingWorld`, `killedAt`, `isQuestionPost`, `DRAFT_NOTE`):

```js
test('#6956 AC14.2 AC13.1: withdrawn and asked again under the next number, the draft note sent back reads as-written', async (t) => {
  drafts(t);
  const { w, launch } = ceilingWorld(t, { replies: [CHANGE] });
  const k = killedAt(w, isQuestionPost, { before: false });
  await goWith(w, launch, { ctx: { github: k.github } });
  await goWith(w, launch);
  assert.strictEqual(w.cp().deputyDrafted.ask, w.cp().deputyCall.ask + 1, 'asked again under the next number; deputyCall.ask is as recorded');
  w.comments.push({ number: 7, id: ++w.commentIds, login: 'boss', type: 'User', body: `/answer change ${DRAFT_NOTE}` });
  const toBuild = (s, cp) => (checkpoint.phaseOf(cp) === 'implement' && !cp.question ? { end: 'at-build' } : null);
  assert.strictEqual((await goWith(w, deputyLaunch(w, []), { deps: { beforeStep: toBuild } })).end, 'at-build');
  const sent = kinds(w, 'decided').filter((e) => e.by === 'maintainer');
  assert.deepStrictEqual(sent.map((e) => [e.decision, e.draftUse]), [['change', 'as-written']]);
  assert.strictEqual(w.cp().draftSent, true);
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test --test-name-pattern "#6956" tests/bin-lib/engine/answers.test.js tests/bin-lib/engine/deputy-day.test.js tests/bin-lib/engine/deputy.test.js`
Expected: FAIL after Step 1 — `answersMod.draftUseOf` is not a function and no `decided` event carries `draftUse`.

- [ ] **Step 3: Implement**

- `draftUseOf` and `draftSentOf` as in Interfaces, beside `pickupOf`; `collapseWs` (`:54`) is the white-space rule and the only change made to his note before the comparison (no `modelText`, `neutralize`, `quiet` or scrub on his side). The draft's note is `cp.deputyCall.note` when `cp.deputyCall.step === 'drafted' && cp.deputyCall.hold === cp.deputyDrafted.hold`; do not compare `cp.deputyCall.ask`. `checkpoint` comes from `lazy()` (`answers.js` loads before `checkpoint.js` can be required at the top).
- `carry`: `const pick = { ...pickupOf(c), ...draftUseOf(cp, parsed.word, parsed.note) }` (`:508`). Nothing else in `carry` changes: the refused, unusable, edited and non-admin comments never reach `pick`.
- `changeTrip`: the `decided` move's patch becomes `{ question: null, pickup: null, ...draftSentOf(pick) }`. `finishDecided`: `{ question: null, pickup: null, ...draftSentOf(cp.pickup) }` (its maintainer event already spreads `cp.pickup`). `carryRunAgain`: both moves' patches gain `...draftSentOf(pick)` (at Test, inside `patch` before `behindOf(s, patch)`).
- `handAction`: the merged-by-hand `decidedEvent(where, 'merge', draftUseOf(cp, 'merge', ''))`; both hand-close `stopItem(s, where, {}, draftUseOf(cp, 'stop', ''))` calls.
- Do not touch `decidedEvent` itself, `accept.js` or `deputy.carryOn`: an Accept answer is never a drafted question's, and a draft is never carried out by the deputy.

Behavioral claims and their mechanism: "his trip is `change-at-hold`" is `measure.js`'s cause keyed on the newest `decided` event's `by`, which stays `maintainer` (no change there); "the answer-read path classifies too" is `answer-read.js:118` → `runItemFor` → `runItem` → `answers.carry` (no change there).

- [ ] **Step 4: Run the tests to verify they pass, and prove they can fail**

Run: `node --test tests/bin-lib/engine/answers.test.js tests/bin-lib/engine/deputy-day.test.js tests/bin-lib/engine/deputy.test.js tests/bin-lib/engine/decided-pickup.test.js tests/bin-lib/engine/answer-read-engine.test.js tests/bin-lib/engine/merge-run-again.test.js`
Expected: PASS.
Revert-to-red: (a) compare the notes without `collapseWs` → the white-space case of `#6956 AC13.1 AC13.2 AC13.4 AC13.5 AC15.3` goes red; (b) drop the `ask` check from `draftAsked`'s use (classify whenever `deputyDrafted` is set) → `#6956 AC13.6 AC13.7` goes red; (c) drop `draftSentOf(cp.pickup)` from `finishDecided` → `#6956 AC15.3 AC15.4` goes red; (d) make `deputyDay.isCall` true for a `decided` event by `maintainer` that carries `draftUse` → `#6956 AC11.1 AC11.2 AC23.2` goes red (the deputy-day test pins today's `isCall`, which this task must not change); (e) require `cp.deputyCall.ask === cp.deputyDrafted.ask` in `draftUseOf` → `#6956 AC13.1 AC13.6` and `#6956 AC14.2 AC13.1` go red (`edited` instead of `as-written`); (f) pass his note through `holds.modelText` before the comparison → `#6956 AC13.2: a note copied from the rendered page ...` goes red. Restore each.

- [ ] **Step 5: Commit**

```bash
git add plugin/bin/lib/engine/answers.js tests/bin-lib/engine/answers.test.js tests/bin-lib/engine/deputy-day.test.js tests/bin-lib/engine/deputy.test.js
git commit -m "Record what the maintainer did with a draft — as-written, edited or not-used on his decided event, and the outcome owed after a sent one"
```

### Task 8: What became of a sent draft (`draftOutcome`), and a drafted question stopped unanswered

**Role:** integration
**Review risk:** high (four moves gain a field and a checkpoint clear)

**Files:**
- Modify: `plugin/bin/lib/engine/merge.js:338-376` (`landStep`'s move)
- Modify: `plugin/bin/lib/engine/answers.js:292-300` (`handAction`'s merged-by-hand move)
- Modify: `plugin/bin/lib/engine/item-state.js:306-331` (`postHold`'s move)
- Modify: `plugin/bin/lib/engine/end.js:127-139` (`endWithoutMerge`'s first move)
- Test: `tests/bin-lib/engine/end.test.js`
- Test: `tests/bin-lib/engine/merge.test.js`
- Test: `tests/bin-lib/engine/holds.test.js`

**Interfaces:**
- Consumes: `cp.draftSent` (set by Task 7's moves), `checkpoint.draftAsked(cp)` (Task 3).
- Produces: the land event (`finished` at `merge · land`, `outcome: 'passed'`, the one `report.isLand` matches) carries `draftOutcome: 'merged'` when `cp.draftSent === true`, and that move writes `draftSent: null`; `postHold`'s `held` event for a reason other than `accept` carries `draftOutcome: 'held-again'` under the same condition, its move writing `draftSent: null`; `endWithoutMerge`'s `stopped` event carries `draftOutcome: 'stopped'` (and clears `draftSent`) when a draft is owed, else `draftUse: 'not-used'` when `checkpoint.draftAsked(cp)` (the drafted question still pending), else neither. `handAction`'s merged-by-hand `decided` event (`decision: 'merge'`, `by: 'maintainer'`, its move straight to `LAND`) carries `draftOutcome: 'merged'` when `cp.draftSent === true`, its move writing `draftSent: null`, and nothing new when no outcome is owed; `landStep` then never runs for that item, so it is the one `draftOutcome` event. Accept's own `held` events (`accept.js:375`, `take-out.js:130`) are not touched.

The `drive` predicates (`run-item.js`) read neither new field, so no resume path needs a stand-in; a pass that waits, is interrupted or resumes writes no `draftSent` (AC15.4).

- [ ] **Step 1: Write the failing tests**

`tests/bin-lib/engine/end.test.js` (reuse `seeded`, `stoppedEvents`, `WHY`):

```js
const DRAFTED_Q = { asked: 2, held: { reason: 'ceiling', text: '' }, question: { id: 3, kind: 'ceiling', offers: ['change', 'stop'], where: WHERE }, deputyDrafted: { ask: 2, hold: 'ceiling', answer: 'change' } };

test('#6956 AC14.1: a drafted question whose grant is removed before he answers writes draftUse not-used on the stopped event', (t) => {
  const { w, s } = seeded(t, { extra: DRAFTED_Q });
  endFor(s, 'grant-removed');
  assert.deepStrictEqual(stoppedEvents(w).map((e) => [e.reason, e.draftUse, 'draftOutcome' in e]), [['grant-removed', 'not-used', false]]);
});

test('#6956 AC15.1 AC15.5: a sent draft owed its outcome is stopped on the stopped event, once', (t) => {
  const { w, s } = seeded(t, { extra: { draftSent: true } });
  endFor(s, 'grant-removed');
  assert.deepStrictEqual(stoppedEvents(w).map((e) => [e.draftOutcome, 'draftUse' in e]), [['stopped', false]]);
});

test('#6956 AC15.2: an end with no draft, or after his stop answered the drafted question, carries neither field', (t) => {
  const plain = seeded(t);
  endFor(plain.s, 'stop');
  const answered = seeded(t, { extra: { ...DRAFTED_Q, held: null, ending: { reason: 'stop', commented: false, eventDue: true } } });
  endFor(answered.s, 'stop');
  for (const w of [plain.w, answered.w]) assert.ok(stoppedEvents(w).every((e) => !('draftUse' in e) && !('draftOutcome' in e)));
});
```

`tests/bin-lib/engine/merge.test.js` (beside `AC1.1`, `:209-225`):

```js
test('#6956 AC15.1 AC15.3 AC20.4: a sent draft owed its outcome lands with draftOutcome merged on the land event; the Accept question carries none', async (t) => {
  const checkpoint = require(path.join(LIB, 'engine', 'checkpoint'));
  const w = await opened(t);
  checkpoint.writeCheckpoint(w.itemDir, checkpoint.bump(w.cp(), { draftSent: true }), new Date(w.now));
  ciRun(w);
  assert.strictEqual((await go(w)).end, 'merged');
  const marked = w.events().filter((e) => 'draftOutcome' in e);
  assert.deepStrictEqual(marked.map((e) => [e.kind, e.station, e.step, e.outcome, e.draftOutcome]), [['finished', 'merge', 'land', 'passed', 'merged']]);
  assert.strictEqual(w.cp().draftSent, null);
});

test('#6956 AC15.2: a land with no draft owed carries no draftOutcome', async (t) => {
  const w = await opened(t);
  ciRun(w);
  await go(w);
  assert.ok(!w.events().some((e) => 'draftOutcome' in e));
});

test('#6956 AC15.1: a hand merge after a sent draft carries draftOutcome merged on its decided event, and no land event carries a second one', async (t) => {
  const checkpoint = require(path.join(LIB, 'engine', 'checkpoint'));
  const w = await opened(t);
  ciRun(w);
  checkpoint.writeCheckpoint(w.itemDir, checkpoint.bump(w.cp(), { draftSent: true }), new Date(w.now));
  Object.assign(w.pulls.get(PR), { state: 'closed', merged: true, mergedBy: BOSS, mergeCommit: 'd'.repeat(40) });
  assert.strictEqual((await go(w)).end, 'merged');
  await go(w); // a later pass: clean-up and Accept write no second outcome
  const marked = w.events().filter((e) => 'draftOutcome' in e);
  assert.deepStrictEqual(marked.map((e) => [e.kind, e.decision, e.by, e.draftOutcome]), [['decided', 'merge', 'maintainer', 'merged']]);
  assert.strictEqual(w.cp().draftSent, null);
});

test('#6956 AC15.2: a hand merge with no draft owed writes no draftOutcome', async (t) => {
  const w = await opened(t);
  ciRun(w);
  Object.assign(w.pulls.get(PR), { state: 'closed', merged: true, mergedBy: BOSS, mergeCommit: 'd'.repeat(40) });
  await go(w);
  assert.ok(!w.events().some((e) => 'draftOutcome' in e));
});
```

`tests/bin-lib/engine/holds.test.js` (reuse `seeded`, `desc`):

```js
test('#6956 AC15.1 AC15.3 AC15.4 AC15.5: the next hold after a sent draft is held-again, once; a wait before it keeps the owed outcome', async (t) => {
  const { w, s } = seeded(t, { draftSent: true, last: { station: 'build', step: 'implement', try: 1 } });
  const state = require(path.join(LIB, 'engine', 'item-state'));
  state.waitFor(s, 'tokens', 'no room', { scope: 'item', where: shapes.STEPS.IMPLEMENT });
  assert.strictEqual(w.cp().draftSent, true, 'a wait keeps it');
  await hold(s, { ...desc(), where: shapes.STEPS.IMPLEMENT });
  const helds = w.events().filter((e) => e.kind === 'held');
  assert.deepStrictEqual(helds.map((e) => e.draftOutcome), ['held-again']);
  assert.strictEqual(w.cp().draftSent, null);
});
```

(If `seeded`'s example checkpoint holds a `held` or `question`, clear them in the patch so `hold` asks a fresh question. The two hand-merge tests use `merge.test.js`'s own hand-merge seam, as "a pull request merged by hand by an admin before facts is taken as merge" (`merge.test.js:1104-1113`) sets it: `opened`, `ciRun`, then the pull request marked merged by `BOSS`.)

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test --test-name-pattern "#6956" tests/bin-lib/engine/end.test.js tests/bin-lib/engine/merge.test.js tests/bin-lib/engine/holds.test.js`
Expected: FAIL after Step 1 — no event carries `draftOutcome` or `draftUse`.

- [ ] **Step 3: Implement**

- `merge.js` `landStep`: `const owed = cp.draftSent === true;` the move becomes `mv(s, { mergeCommit, guardedTouched, screenTouched, squashedByEngine, last: { ...LAND, try: 1 }, ...(owed ? { draftSent: null } : {}) }, { ...finished(s, LAND, began), ...(owed ? { draftOutcome: 'merged' } : {}) })`. The 409, moved-head and refused-merge returns above it write nothing new.
- `answers.js` `handAction`: the merged-by-hand move becomes `state.mv(s, { held: null, question: null, mergeCommit: pr.mergeCommit, guardedTouched: null, screenTouched: null, squashedByEngine: false, last: { ...shapes.STEPS.LAND, try: 1 }, ...(cp.draftSent === true ? { draftSent: null } : {}) }, decidedEvent(where, 'merge', { ...draftUseOf(cp, 'merge', ''), ...(cp.draftSent === true ? { draftOutcome: 'merged' } : {}) }))` (`draftUseOf` from Task 7). The hand-close paths owe no `merged`: their `stopItem` leads to `endWithoutMerge`, which writes `stopped` as below.
- `item-state.js` `postHold`: `const owed = cp.draftSent === true && reason !== 'accept';` the move's patch gains `...(owed ? { draftSent: null } : {})` and its event `...(owed ? { draftOutcome: 'held-again' } : {})` beside `deputy`/`worker`/`notice`.
- `end.js` `endWithoutMerge`: inside the `if (cp && (!cp.ending || cp.ending.eventDue === true))` block (the one move that writes `stopped`), `const draft = cp.draftSent === true ? { draftOutcome: 'stopped' } : checkpoint.draftAsked(cp) ? { draftUse: 'not-used' } : {};` spread into the event; the patch gains `...(cp.draftSent === true ? { draftSent: null } : {})`. `endUnheldClaim` has no checkpoint and writes neither.

- [ ] **Step 4: Run the tests to verify they pass, and prove they can fail**

Run: `node --test tests/bin-lib/engine/end.test.js tests/bin-lib/engine/merge.test.js tests/bin-lib/engine/holds.test.js tests/bin-lib/engine/answers.test.js tests/bin-lib/engine/accept.test.js tests/bin-lib/engine/deputy.test.js`
Expected: PASS.
Revert-to-red: (a) drop `draftSent: null` from `postHold`'s patch, add a second `hold` call to the held-again test locally → two `held-again` events, red; (b) drop the `draftAsked` branch in `end.js` → `#6956 AC14.1` goes red; (c) drop the `draftOutcome` spread from `handAction`'s merged-by-hand event → `#6956 AC15.1: a hand merge after a sent draft ...` goes red. Restore each.

- [ ] **Step 5: Commit**

```bash
git add plugin/bin/lib/engine/merge.js plugin/bin/lib/engine/answers.js plugin/bin/lib/engine/item-state.js plugin/bin/lib/engine/end.js tests/bin-lib/engine/end.test.js tests/bin-lib/engine/merge.test.js tests/bin-lib/engine/holds.test.js
git commit -m "Write what became of a sent draft — merged on the land event or a hand merge, held again on the next hold, stopped on the end, each once"
```

### Task 9: The drafts tally in `engine report`

**Role:** integration

**Files:**
- Modify: `plugin/bin/lib/engine/report.js:497-512` (`deputyFigures`), `:724-744` (`deputyLines`), `:917` (exports)
- Test: `tests/bin-lib/engine/report-stand-in.test.js`

**Interfaces:**
- Consumes: the event fields of Tasks 5, 7, 8.
- Produces: `report.draftTally(events) -> [{ repo, drafts, asWritten, edited, notUsed, waiting, merged, heldAgain, stopped, open }]` sorted by `repo`, only repositories with `drafts > 0`: `drafts` counts `held` events whose `deputy.outcome === 'drafted'`; `asWritten`/`edited`/`notUsed` count `draftUse` values on any event; `merged`/`heldAgain`/`stopped` count `draftOutcome` values; `waiting = drafts - (asWritten + edited + notUsed)` and `open = (asWritten + edited) - (merged + heldAgain + stopped)`, each at least 0. Every event of the file counts, not only the report's period or the 7 days. `deputyFigures` returns `drafts: draftTally(facts.events)`.

- [ ] **Step 1: Write the failing tests**

In `tests/bin-lib/engine/report-stand-in.test.js`:

```js
const DRAFT_OBJ = { rule: 1, outcome: 'drafted', cause: 'drafted', reading: null, points: 0.01, failing: [], draft: { answer: 'change', note: 'n', quotes: ['q'] } };
const draftedHold = (item, minutes, repo) => ev('held', { item, station: 'build', step: 'implement', reason: 'ceiling', text: 't', deputy: DRAFT_OBJ, at: at(minutes), ...(repo ? { repo } : {}) });
const used = (item, minutes, draftUse, decision = 'change') => ev('decided', { item, station: 'build', step: 'implement', decision, by: 'maintainer', draftUse, at: at(minutes) });
const outcome = (e, draftOutcome) => ({ ...e, draftOutcome });
const deputySection = (list) => {
  const { read, fig } = figures(list);
  const lines = report.render({ figures: fig, readResult: read, lanes: { v6: 0 } }).split('\n');
  const i = lines.indexOf('deputy · last 7 days');
  return lines.slice(i, lines.indexOf('', i)).map((l) => l.trim());
};

test('#6956 AC20.1 AC20.3 AC20.4: the drafts tally covers every event of the repository, landed on main counting as merged', () => {
  const old = (e) => ({ ...e, at: iso(T0 - 30 * DAY) });
  const lines = deputySection([
    old(draftedHold(1, 0)), old(used(1, 1, 'as-written')), old(outcome(land(1), 'merged')),
    draftedHold(2, 0), used(2, 1, 'edited'), outcome(ev('held', { item: 2, station: 'build', step: 'implement', reason: 'ceiling', text: 't', at: at(5) }), 'held-again'),
    draftedHold(3, 0), used(3, 1, 'as-written'), outcome(ev('stopped', { item: 3, reason: 'grant-removed', at: at(6) }), 'stopped'),
    draftedHold(4, 0), used(4, 1, 'as-written'),
    draftedHold(5, 0), used(5, 1, 'not-used', 'stop'),
    draftedHold(6, 0),
  ]);
  assert.ok(lines.includes('drafts in claude-tweaks'), lines.join('\n'));
  assert.ok(lines.includes('drafts: 6 · sent as written 3 · edited 1 · not used 1 · waiting 1'), lines.join('\n'));
  assert.ok(lines.includes('of the 4 sent: 1 merged · 1 held again · 1 stopped · 1 open'), lines.join('\n'));
});

test('#6956 AC20.2: a repository with no draft prints neither line', () => {
  const lines = deputySection([planned(1), land(1), byMaintainer(1, 4)]);
  assert.ok(!lines.some((l) => l.startsWith('drafts') || l.startsWith('of the ')), lines.join('\n'));
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test --test-name-pattern "#6956" tests/bin-lib/engine/report-stand-in.test.js`
Expected: FAIL after Step 1 — the deputy section prints no drafts lines.

- [ ] **Step 3: Implement**

`draftTally` in `report.js` (Interfaces), counted per `e.repo` over `facts.events`. `deputyLines`, after the `limit in` rows and before `tokens only`: for each entry, `  drafts in {short repo}` (the same `short`/`full` naming as the limit rows), `    drafts: {drafts} · sent as written {asWritten} · edited {edited} · not used {notUsed} · waiting {waiting}` and `    of the {asWritten + edited} sent: {merged} merged · {heldAgain} held again · {stopped} stopped · {open} open`. Texts read from events go through `safe`.

- [ ] **Step 4: Run the tests to verify they pass, and prove they can fail**

Run: `node --test tests/bin-lib/engine/report-stand-in.test.js tests/bin-lib/engine/report.test.js tests/bin-lib/engine/engine-cli.test.js`
Expected: PASS.
Revert-to-red: count only events inside the 7 days (`dateOf(Date.parse(e.at)) >= since`) → `#6956 AC20.1 AC20.3 AC20.4` goes red (item 1 is 30 days old); restore.

- [ ] **Step 5: Commit**

```bash
git add plugin/bin/lib/engine/report.js tests/bin-lib/engine/report-stand-in.test.js
git commit -m "Print the drafts tally in engine report — what he did with each draft and what became of the sent ones, over the whole file"
```

### Task 10: The capability, the contract document and the examples

**Role:** integration
**Review risk:** high (public contract: the names the hub pins)

**Files:**
- Modify: `plugin/bin/lib/engine/word.js:17` (`KNOWS`)
- Modify: `docs/engine-files.md:85-94` (the `knows` names), `:111` (the deputy paragraph), `:131-145` (the vocabulary lines), `:222-233` (the settings table), `:269` (the checkpoint paragraph)
- Modify: `plugin/engine/examples/events.jsonl` (two lines appended)
- Test: `tests/bin-lib/engine/word.test.js` (new test; update `:106` and `:114`)
- Test: `tests/bin-lib/engine/engine-files-doc.test.js`

**Interfaces:**
- Consumes: every name of Tasks 1-9.
- Produces: `KNOWS` ends `..., { name: 'set-aside' }, { name: 'priority-first' }, { name: 'deputy-drafts' }` (no `rule`: the rule number stays on the `deputy` entry).

- [ ] **Step 1: Write the failing tests**

`tests/bin-lib/engine/word.test.js`:

```js
test('#6956 AC18.1: KNOWS lists deputy-drafts with no rule and keeps deputy with rule 1; a word carrying it validates', () => {
  assert.deepStrictEqual(KNOWS.find((e) => e.name === 'deputy-drafts'), { name: 'deputy-drafts' });
  assert.deepStrictEqual(KNOWS.find((e) => e.name === 'deputy'), { name: 'deputy', rule: 1 });
  const event = { v: 2, key: 'a'.repeat(16), at: new Date(T0).toISOString(), order: null, account: 'x', kind: 'word', repo: null, item: null, version: '6.195.0', knows: [...KNOWS] };
  assert.deepStrictEqual(shapes.validateEvent(event), { ok: true, errors: [] });
});
```

Update `:114`'s pinned list to end `'priority-first', 'deputy-drafts'`, and `:106` to assert `set-aside` then `priority-first` are adjacent and in that order (`names.indexOf('priority-first') === names.indexOf('set-aside') + 1`) instead of being the last two.

`tests/bin-lib/engine/engine-files-doc.test.js`: in `assertDocMatchesCode`, `lineNames(text, 'Event kinds', 'Draft uses:')` equals `S.DRAFT_USES` and `'Draft outcomes:'` equals `S.DRAFT_OUTCOMES`; and a new test:

```js
test('#6956 AC18.1: the doc names deputy-drafts, the draft, day, draftUse, draftOutcome, the draft marker, the level line and the new checkpoint keys', () => {
  const text = docText();
  assert.ok(section(text, 'Event kinds').join('\n').includes('- `deputy-drafts`, added by'));
  const deputy = section(text, 'Event kinds').join('\n').split(/\n\n/).find((x) => x.includes('A `decided` event by the deputy'));
  for (const w of ['`drafted`', '`draft`', '`day`', '`draftUse`', '`draftOutcome`', 'engine-deputy-draft']) assert.ok(deputy.includes(w), w);
  assert.ok(text.includes('| `/set deputy drafts rule {n}` | `deputy` |'));
  const checkpoint = section(text, 'Required fields').join('\n').split(/\n\n/).find((x) => x.includes('`deputyCall` is'));
  for (const w of ['`deputyDrafted`', '`draftSent`', '`drafted`']) assert.ok(checkpoint.includes(w), w);
});
```

and two `mutations` entries: `'a draft use dropped': text.replace(', `not-used`', '')` and `'a draft outcome added': text.replace('Draft outcomes: `merged`', 'Draft outcomes: `merged`, `landed`')`.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test tests/bin-lib/engine/word.test.js tests/bin-lib/engine/engine-files-doc.test.js`
Expected: FAIL — `deputy-drafts` is not in `KNOWS`; the doc has no `Draft uses:` line.

- [ ] **Step 3: Implement**

- `word.js`: append `Object.freeze({ name: 'deputy-drafts' })` to `KNOWS`.
- `docs/engine-files.md`:
  - `knows` names: `- `deputy-drafts`, added by The deputy's drafts level (#6956); the hub offers the level `drafts` only where every running engine names it`.
  - The deputy paragraph: at `drafts` a `held` event's `deputy` object has `outcome` and `cause` `drafted`, `reading` `null`, and `draft` (`{answer, note?, quotes}`: `answer` `change` or `run-again`, `note` for `change` one line of at most `noteMax` characters after the engine neutralized and scrubbed it, the same text as in the question; `quotes` the lines it quoted); `draft` is present exactly when `outcome` is `drafted`. `day`, when the day's points were read for the hold, is `{date, used, limit}`: the UTC date, the points used that day on this machine before the call, and `deputy-points` in force. The drafted question carries `<!-- engine-deputy-draft {repo}#{n} q{ask} {hold} -->` directly before its own marker. A `decided` event by `maintainer` answering a drafted question carries `draftUse`; the `stopped` event of a drafted question nobody answered carries `draftUse` `not-used`; after `as-written` or `edited`, exactly one later event of the item carries `draftOutcome`: the land event (or, for a pull request merged by hand, the `decided` event of that hand merge), the next non-Accept `held` event, or the `stopped` event, whichever comes first.
  - Lines `Draft uses: `as-written`, `edited`, `not-used`` and `Draft outcomes: `merged`, `held-again`, `stopped`` after `Stand-in reasons:`.
  - Settings table: a row `| `/set deputy drafts rule {n}` | `deputy` | drafts, with rule `n`, a whole number 1 to 999: the deputy writes its answer into the question |`; the `on rule` row's value reads "answers, with rule `n` ..."; a sentence under the table: the `set` event's `value` is the line's words after the name (`drafts rule 1`), `values.deputy` carries `level` (`off`, `drafts`, `answers`) beside `on` and `rule`, `on` being `true` only at `answers`; and the older-engine sentence of the spec's first Gotcha, with `To move from answers to drafts while an older engine still runs here, post /set deputy off first.`
  - Checkpoint paragraph: the key list gains `deputyDrafted` and `draftSent`; `deputyCall`'s steps gain `drafted` and its fields `day?`; `pickup` gains `draftUse?`; `deputyDrafted` is `null` or `{ask, hold, answer}`, the item's one draft, seeded at admission from the engine's own `engine-deputy-draft` markers beside `deputyAnswered` and never read as an answer; `draftSent` is `null` or `true`, set by the move that writes `draftUse` `as-written` or `edited` and cleared by the move that writes `draftOutcome`.
- `plugin/engine/examples/events.jsonl`: append two lines produced by the real writers, not typed: the `held` event a `#6956 AC5.1` run writes (copy it from a scratch run of that test's world, then set `repo` to `thn-inc/claude-tweaks`, `item` to `7008`, `key`/`at` in the file's style), and the `decided` event by `maintainer` with `draftUse: 'as-written'` that `#6956 AC13.1`'s first case writes, with the same item and a later `at`. Neither item has a `planned` line, so no report guard moves.

Proof(public-contract): `release-compat.test.js` passes unchanged (no required list gained a field, no `FIELD_TYPES` entry changed type, no value set lost a value — `drafted`, `draftUse`, `draftOutcome`, `deputy.draft` and `deputy.day` are all additive); `shapes.test.js`'s `#6956 AC17.1` refuses every malformed new shape; `engine-files-doc.test.js` pins `Draft uses:`, `Draft outcomes:` and `Stand-in reasons:` to the exports with go-red mutations; `word.test.js` pins `deputy-drafts` beside `deputy` rule 1; the two new `events.jsonl` lines validate through `EXAMPLE_TABLE`; an older engine reads `/set deputy drafts rule N` as an unusable line (the settings text and the release note say to post `/set deputy off` first).

- [ ] **Step 4: Run the tests to verify they pass, and prove they can fail**

Run: `node --test tests/bin-lib/engine/word.test.js tests/bin-lib/engine/engine-files-doc.test.js tests/bin-lib/engine/shapes.test.js tests/bin-lib/engine/release-compat.test.js tests/bin-lib/engine/measured-kind.test.js tests/bin-lib/engine/report.test.js tests/bin-lib/engine/accept.test.js tests/bin-lib/engine/engine-cli.test.js`
Expected: PASS.
Revert-to-red: remove the `deputy-drafts` bullet from the doc → the new doc test goes red; remove `Object.freeze({ name: 'deputy-drafts' })` → `#6956 AC18.1` goes red. Restore each.
Then run `npm test` (impact-selected) and `git diff --no-index --stat plugin/engine/examples tests/fixtures/engine/release-1` (only `events.jsonl` and the `AFTER_RELEASE_1` examples differ). The whole-suite verdict comes from PR CI.

- [ ] **Step 5: Commit**

```bash
git add plugin/bin/lib/engine/word.js docs/engine-files.md plugin/engine/examples/events.jsonl tests/bin-lib/engine/word.test.js tests/bin-lib/engine/engine-files-doc.test.js
git commit -m "Name the deputy's drafts level in the engine's word and its file contract — deputy-drafts, the draft, day, draftUse, draftOutcome and the checkpoint keys"
```

The release note (spec `## Release Note`) goes in the pull request body, with one sentence more: "To move a repository from answers to drafts while an older engine still runs there, post /set deputy off first."
