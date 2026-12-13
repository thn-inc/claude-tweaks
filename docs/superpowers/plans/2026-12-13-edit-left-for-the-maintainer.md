# Edit left for the maintainer Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Where the item was admitted with `engine-takes-wider: on`, an edit on GitHub that the builder named with `Needs: github ...; done-when: no` is listed at Accept, and after the accept the engine labels the issue `edit-left`, opens it again, releases its claim and replies once; the door then has it wait, and `engine status` lists it under "yours to do".

**Architecture:** One label reader for the engine's own label (`admin-labels.engineLabelState`) serves the door's mark 3 and `engine status`. Accept collects the edits from the card kept with the checkpoint (the parsed need of #7016), prints them in the question, and after an accept runs four recorded steps (`editLeft.step`: labelled, reopened, released, replied), each safe to repeat, before the window it already opens. The contracts that change are add-only: a refused reason, a checkpoint key, an event field and a reply text.

**Tech Stack:** Node 18+ CommonJS, `node --test`, the engine's fake worlds (`tests/bin-lib/engine/engine-world.js`, `tests/bin-lib/engine/door-world.js`).

**Spec:** `.claude-tweaks/pipelines/2026-12-13T054459-spec-7019/work/7019-spec.md`

Scope keywords: edit-left, editLeft, EDIT_LEFT, editsLeft, EDIT_LEFT_STEPS, engineLabelState, leftForYouLines, leftForYouOf, collectEdits, editsLeftOf, yours to do

## Record corrections

1. Line numbers in Current State are four to sixteen lines behind the code after #7016: `factLines` is at 117, `questionText` 141, `gather` 185, `decideStandIn` 262, `askAccept` 367, `finish` 450, `carryVerdict` 470 (`merge.js`'s `Closes #${s.number}.` is still line 86). The plan names functions, never line numbers.
2. "An item whose cards carry two different `github` edits" (AC3) cannot happen end to end in this release: an item keeps one card (`handoff-card.txt`, the last worker's), `validateHandoffCard` refuses a second `Needs:` line, and the plan's tasks with `needs` are not written until "Planner visit and its plan" merges (the Technical Approach says to read only the cards before then). AC3.1 is therefore covered by the collector over a list of card texts (`collectEdits`) and the composer (`leftForYouLines`), and its reply clause by an accept whose `editLeft.edits` holds two edits.
3. `plan.wider` exists, as the spec says: `admit.js` writes `wider: door.facts.setting.wider` into the plan, which run-item keeps as `admit.json` (`checkpoint.readAdmit`). The setting line is read by `door.js`'s `settingOf` from `.claude-tweaks/policy.yml`; `settings.js` (the Engine settings issue) is not involved.
4. The reply's marker key is `q{asked}-accept-edit-left`, not the bare `accept-edit-left`: a bare key would be swallowed by the marker of an earlier admission's edit-left reply on the same issue (engine-crash-and-signal-tests, "The same dedup swallows a post whose key a counter in the checkpoint numbers"); `asked` is seeded across admissions from `holds.highestAsk`. The marker still ends `accept-edit-left`.
5. With an edit left, the accept's usual reply (`Accepted. #N is done.`, or the label's `… taken as /answer accept. #N is done.`) is not posted: AC7 says the engine "posts once" the `Carried out: /answer accept. One edit is left for you; …` reply and AC3 calls it "the reply", and "#N is done" would contradict "stays open". The stand-in's own comment is unchanged (AC7) and, since Deliverable 2 runs the four steps after an accept "by the maintainer or a stand-in", the edit-left reply follows it too.
6. Merge already releases the claim at `merge · clean-up` (`merge.js`, `releaseClaim(... reason: 'merged' ...)`), so step (3) normally finds a tombstone and only takes `bot:in-progress` off; the step is kept as the spec orders it, and it is safe to repeat.
7. Step (2) "reopened if the merge closed it": Accept never reads the issue's state (`accept.js`'s header), so the step reads the issue's history (`pulls.issueEvents`, `pulls.lastClosed`) before it writes, per engine-crash-and-signal-tests' "Read the remote back at every step": it reopens only when the latest `closed` event was made by the engine's own login or carries the item's merge commit (`cp.mergeCommit`: a pull request merged by hand closes the issue under that person's login, with the merge commit on the event). An issue the maintainer closed by hand between passes is not reopened; the step is still recorded, and the release and the reply (text unchanged) still run.
8. Every accept's `decided` event carries `editsLeft` as an integer, 0 included (Planning Decision 3); the validator allows integers of at least 0, and a `decided` event an older engine wrote has none (the field stays optional for readers). The live example's accept line (`plugin/engine/examples/events.jsonl`) gains `"editsLeft":0`; the frozen `tests/fixtures/engine/release-1/` copy is never edited.
9. "`engine status` prints, per repository, the storyboard's section": the storyboard's heading carries no repository, so the section is printed directly after each repository's `not with the engine · {repo}` block.
10. Adding the reason `edit-left` to the door also adds it to `shapes.REFUSED_REASONS` (admit turns a `waits` verdict into a `refused` event, which the report validates) and to `docs/engine-files.md`'s "Refused reasons" line; the spec's Key Files do not name these sites.
11. No change to the design documents that name `edit-left` and "yours to do": `docs/superpowers/specs/2026-12-10-factory-v7-slice-4-the-full-route/storyboard.md`, `design.md` and `notes-round-4.md` (the order's design, which this part implements), and `docs/journeys/name-a-need-on-the-builders-card-7016.md` (its line 75 lists this part as outside #7016, which stays true). They are the scope-keyword hits outside the Files blocks.
12. The Left-for-you words keep their issue references (Planning Decision 1): the model-text path (`holds.modelWords`, the driver's `neutralize`) removes every bare `#N`, so `#1426` would not print. The words go through a variant that keeps bare `#N` references and does everything else `neutralize` does (the `@` mentions made inert, the other reference forms, URLs and closing keywords removed, backticks and the comment opener escaped, one line), after `s.scrub` and `redactOrWithhold` as before: `neutralize(text, { keepBareRefs: true })` in `plugin/bin/lib/driver/events.js` (the default unchanged) and `holds.modelWordsKeepingRefs`.
13. A window `change` or `take-out` after an edit-left accept takes the engine's own `edit-left` off and clears `editLeft` before it goes on (Planning Decision 2). A change does it once its claim and reopen stand (the issue is the engine's then, so no lane can take it in between). A take-out finds the issue open and unclaimed: `take-out.js`'s `merged` step takes `ready` off "while the issue is still closed: an open issue never carries `ready` with no claim, which a v6 queue pull could take", which cannot hold here, so the take-out takes `ready` off first, then `edit-left`, then clears `editLeft` and cuts the revert; its later `merged` step finds `ready` gone (a 404 is off). A refused change (no grant, another run's claim, a failed reopen) leaves the label and `editLeft` as they were.
14. The accept carries out the edits the question showed, not a fresh read: the question's move writes them as the checkpoint key `askedEdits` (a list, empty when none or when the read failed), the stand-in path writes the same key before its comment is posted, and `carryVerdict` reads only `askedEdits`. A failed read at ask time shows no Left-for-you lines, records `[]` and fails the mark closed (the question says it needs reading, so the stand-in does not answer); the accept then carries out no edit-left step. A `change`'s trip back clears `askedEdits`, so the rebuilt item's question records its own.

## Global Constraints

From the spec:

- Keep the closing line `Closes #${s.number}.` in `plugin/bin/lib/engine/merge.js` untouched; the comment beside the reopen in `accept.js` names "Parts of an order" as reading the merge's close.
- Do not remove `ready` from the reopened issue: mark 2 would then decide before mark 3 and the door would no longer say "waits".
- No new kind of question and no new answer word: the accept is today's.
- Keeping the issue open is the engine's own act, whoever gave the accept, a stand-in included.
- The words of the edits are never on an event; `editsLeft` is an integer on every accept's `decided` event, 0 included.
- Planning Decisions (spec): the Left-for-you words keep their issue references (`#N`) and otherwise pass the same scrub, redact and neutralizing as other model text (mentions still neutralized); a window `change` or `take-out` after an edit-left accept takes the engine's own `edit-left` off and clears `editLeft` before it goes on; every accept's `decided` event carries `editsLeft` as an integer, 0 included (the validator allows integers of at least 0).
- The accept carries out the edits the question showed (`askedEdits`), never a fresh read.
- The moment that counts is the admission: read `wider` from the admitted plan (`checkpoint.readAdmit(s.itemDir).wider`), never the setting line now.
- Mark 3 is read whatever the setting says, and before any lane's verdict.
- Shared files (`accept.js`, `door.js`, `status.js`, `docs/engine-files.md`, `shapes.js`'s `REFUSED_REASONS`, `door.js`'s `REASONS`): other parts of this order change them too. Bring the branch up to date with main before the merge and keep both parts' additions in the order of the marks table. Where a test or a document pins a count or a whole listing (the refused reasons, a status block, the reasons' words), take main's current value and add this part's own to it; a value written in this plan is the value before any sibling part merged.
- The engine files are guarded (`plugin/bin/lib/engine/**`): the pull request stops at Merge for the maintainer.
- Run only named files with `node --test <file> ...`; never the whole suite locally.

Governing project skills, quoted verbatim:

engine-label-reads (`admin-labels.js`, `door.js`, `status.js`, `grant-reads.test.js`):

> A grant label counts only as the last change an account with admin rights today made to it (#6812). Its presence on the issue says nothing: anyone with triage rights can put it on. `plugin/bin/lib/engine/admin-labels.js` is the one place that turns an issue's label history into a state, so Merge (`facts.grant`), Admit and the loop cannot disagree about who may grant. The engine's own code and the project card are always guarded at Merge, and the guarded list is likewise built in one place.

> Its header names its recall limits (a label reached through another local, a computed member, a wrapper other than `hasLabel(`): the scan is a floor, not a proof, so a review still reads a new label read. Making another label count means widening `GRANT_TOKEN` there, adding a planted row to its go-red self-test, and reading the label through `grantStates`'s `labels`.

> `ready` is not a grant: its presence is the fact. But any `lib/engine/*.js` whose raw text holds `LABELS.READY` (comments included), even only to list issues, is a hit of `tests/ready-gate-callers-conformance.test.js`'s grep, and that file's `READY_PATH_ROSTER` must classify it (`'not a ready path: reads the label …'`, as `door.js`, `status.js`, `check.js` and `loop.js` are). The check runs both ways: a read moved out of a file leaves that file's row stale, which fails too, so moving a read edits two rows (#7012 dropped `admit.js`'s row, added `door.js` and `status.js`, and met the scan twice, the second time only on CI). How to classify a hit is `blocker-surface-parity` item 7.

> | Running only the touched module's suites | The tree-walking scans (grant-reads, ready-gate callers) are not selected; #6812's build met two such failures (3dce39c77f) |

> `tests/bin-lib/engine/engine-world.js` gives every issue that carries `auto:build` one `labeled` event by `build-admin` (who reads `admin`) in both its REST events and its GraphQL label events, unless the test gives that label history of its own (`w.events_` rows or `w.grants[number]`, `event: 'unlabeled'` for a removal). A test of an ungranted or unreadable case must therefore write its own history for the label; adding the label alone yields a granted issue.

This part reads one issue's `edit-left` from `pulls.issueEvents` rows handed to `admin-labels.js` (as `issueLabelState` does), not through `grantStates`: the label counts as the engine's own last change, not an admin's.

engine-github-call-naming (`door.js` and `status.js` start comparing actors with the engine; no new GitHub call is added: `addLabel`, `reopenIssue`, `issueEvents`, `comments`, `listOpenIssues` and `releaseClaim` already carry their names):

> Every call the engine makes to GitHub carries a name, a key of `CALL_PERMISSIONS` in `plugin/bin/lib/engine/claim.js`. The name says which of the hub token's six permissions the call needs and at what level. A 403 with all six held turns into the defect line, which names the call and what GitHub says it needs, and the identity proof (`tools/engine-identity-proof.js`) makes every named call once against a scratch repository (#6459). A call with no name, or a name the table does not hold, throws `CallNameError` before anything starts. A new call therefore lands in several places at once, and a test fails for each one it misses.

> - a loop over comments, events or pull requests: `const isMine = pulls.engineMatcher(github, slug)` once before the loop, then `isMine(actor)`. The matcher reads the login and identity source on its first use and keeps them; `isEngine` reads them on every comparison (`holds.js`, `accept.js`, `take-out.js`).

> - switching a reader from `isEngine` to `engineMatcher`: give every client fake that defines `isEngine` an `engineMatcher` mirroring it (`git grep -l isEngine -- tests`) and run those suites too — `pulls.engineMatcher` throws for a client without one, so a scoped test run that skips those suites stays green while they go red.

> The "no file of the engine compares an actor with the engine's login by itself" test fails on `=== me`, `=== viewerLogin(...)` or `=== github.login()` on either side of the operator in any engine file but claim.js.

engine-output-path-scrubbing (the edit's words are a model's text that reaches the question, the checkpoint, and `engine status`):

> | `s.scrub` | the engine folder with `<engine folder>`, the home with `~` (longest root first; real and given forms; a root cut by an earlier `...` is dropped) | every event's `text`, and any other field written into an event (`question` on a gap hold) |

> A line the engine cuts itself before it reaches an event is scrubbed first, then cut: `base-test.js`'s `failingLines(output, max, scrub)` takes the scrubber so a long engine folder path cannot be cut mid-root, which `uncut` then drops with the file name (#6925: the deputy's lines and the red base's). A new caller of it passes `s.scrub`. The same holds for a helper that extracts model or issue text for an event: it returns the text whole, and the caller cuts after `s.scrub` and `redactOrWithhold` (`about.cardReading`, #6954). Pin: `about.test.js`, "a path the scrubber rewrites across character 2,000 of a gap reading leaves no raw prefix".

engine-crash-and-signal-tests (the four steps after an accept, the reply's marker, the new checkpoint key):

> #6387's take-out (`plugin/bin/lib/engine/take-out.js`) is several GitHub and git effects in a row: push the revert branch, open its pull request, wait for its CI run, merge it, take `ready` off, open the issue again, reply. Each effect is recorded on the checkpoint as a named step (`takeOut.step`) before the next starts, so a restart goes on from the step it reached. Two rules beyond the single-move case above:

> - **Read the remote back at every step, not only the one that writes.** A human can act between any two passes: a revert pull request merged by hand while the take-out waits at `opened`, or after a red run's second question, must be noticed there (`pull().merged`), not only at the merge step. Each step's repeat reads its own remote state (`branchHead`, `findOpenPull`, `pull().merged`) before it writes.

> Add one kill test per step that asserts each effect happened exactly once. Pins: `tests/bin-lib/engine/accept-take-out.test.js` ("take-out resumes from each recorded step and repeats none", the "kill between the revert's ... call and its record" cases), `tests/bin-lib/engine/accept.test.js` ("T8: a take-out killed ... ends once").

> The reply marker (`<!-- engine-reply {repo}#{n} {key} -->`) holds one reply per key, and the replier skips a key that already has one. So a second reply the engine owes the same comment after a kill takes its own key, or the dedup swallows it. A resumed carry that is then refused posts its refusal under `c{id}-refused` (`refusalKey` in `answers.js`), beside the `Carried out` reply under `c{id}`. Under the shared key the refusal was dropped, and the thread kept a false `Carried out`. The kill test for such a window asserts both replies, not only the first. Pins: `tests/bin-lib/engine/merge.test.js` ("ruling: an interrupted merge refused on its re-run ..."), `tests/bin-lib/engine/accept.test.js` ("ruling: an interrupted change refused on its re-run ...").

> The same dedup swallows a post whose key a counter in the checkpoint numbers, once the issue outlives the checkpoint. A checkpoint does not outlive its admission, but the issue's marker comments do, so a counter that starts again at each admission repeats a key an earlier admission already posted, and the read-back finds that old comment and posts nothing. #6574's hold questions (`q{n}` in `<!-- engine-question {repo}#{n} q{ask} ... -->`) went silent this way on an item admitted again. `admitPath` in `plugin/bin/lib/engine/run-item.js` now seeds `asked` from `holds.highestAsk`, the highest number among the engine's own question, accept and withdrawn markers, and it reads the comments before its first write, so a failed read leaves the open wait as it is and claims nothing. A new marker key numbered from the checkpoint starts from what the issue already holds. Pins: `tests/bin-lib/engine/holds.test.js` (the `highestAsk` cases build each marker with its real formatter, and "ask posts once" repeats at a seeded count), `tests/bin-lib/engine/run-item.test.js`.

> `drive` in `plugin/bin/lib/engine/run-item.js` decides what a pass owes from checkpoint fields, not from the event log: `cp.question` at Build try 0 means a change whose `decided` event a kill took (`answers.finishDecided`), and `cp.lastAnswer && !cp.question` means any newer `/answer` gets the already-answered reply (`answers.lateAnswers`). A new state that reaches an old move breaks these predicates when it leaves a field null or set where the old states did not. #6810's window after an acceptance has no `question`, so a window `change` killed between the trip back and its `decided` move lost that event. `carryChange` now writes a stand-in question in the trip-back patch for the window (the next move clears it). Its window take-out left `lastAnswer` behind the answer while the revert ran, so `lateAnswers` replied to the take-out answer as a late one. `cutRevert`'s put now moves `lastAnswer` itself, and `drive` skips `lateAnswers` while `afterAccept` is set (`ffa3222025`). For a new state, list every `drive` predicate over the fields the state writes or clears. Then either satisfy each one (a stand-in) or gate it out, and pin both with a kill test. Pins: `tests/bin-lib/engine/accept-window.test.js` ("AC6.1: a kill between the trip back and the decided event of a change (window) ..."), `tests/bin-lib/engine/accept-take-out.test.js` ("AC7.3: a window take-out starts no worker ...").

> An event field worked out from the checkpoint reads the state its move writes, not the one on disk. `mv` writes the patch and the event together, so while the event is being built the file still holds the state before the patch. #6809's run-again at Test clears `held` in the same move whose `decided` event carries `behind`, and `behindOf` in `plugin/bin/lib/engine/answers.js` asks whether the item is still held: read from disk alone, it saw the hold and left `behind` out. It now takes the move's patch and lays it over what it read (`behindOf(s, patch)`). A `change` answer's `decided` event goes in a later move than its trip back, so its `behindOf(s)` already reads the trip back's checkpoint. Pin: `tests/bin-lib/engine/answer-read-engine.test.js` ("run-again on B held at Test is carried out while A's worker runs ...", which asserts `behind` on the decided event).

single-source-constant-guard (the word `github` is one of `NEEDS_WORDS`):

> A closed vocabulary needs the same one-source rule, but no taint scanner fits it. `tests/bin-lib/engine/needs-list-scan.test.js` (#7020) keeps `NEEDS_WORDS` spelled only in `plugin/bin/lib/engine/shapes.js`:

Read the word through `shapes.NEED_GITHUB` and the parsed card through `shapes.cardNeed`; never spell a list of need words.

versioned-contract-release-fixture (`REFUSED_REASONS` gains a value, `FIELD_TYPES.event` gains `editsLeft`):

> | `FIELD_TYPES` (`assertTypesUnchanged`) | add a new field, under a name the shape's map does not already hold: the event map is one map for every kind, so a name another kind uses with a different type cannot be reused (#6998 renamed its `failing` count to `failingTests`, beside the deputy's `failing` list) | change a known field's types, or drop a shape |

> | Closed value sets (`assertValueSetsKept`) | add a value | drop a value a release-1 file may hold |

> - `tests/bin-lib/engine/engine-files-doc.test.js` pins `docs/engine-files.md`'s tables and lines to the same exports, so a shape change updates the doc in the same commit.

> These pins check one direction: today's validators accept every frozen release's files. A validator copied into another repository from an earlier release reading today's files is a different direction. The release-note rule in `docs/engine-files.md` covers it (a new kind is rejected by an older copy until it re-copies), not this test. A dropped required field, a new value or a new event kind passes the pins but can still break such a copy (#6807's `word` kind), so a change like that needs a release note. A new kind is also a contract change: it updates `docs/engine-files.md`'s kind count in both places it is stated, which `engine-files-doc.test.js` pins. Two more sites move with a new kind and no test pins them: the count in `docs/journeys/change-an-engine-file-shape-6382.md`'s "Should understand" line, and the Versions-and-change bullet's list of kinds a validator copy made before them rejects (`word`, `line`, …). #6998's journey still said sixteen until review caught it.

node-test-output-evidence: no rule applies. Nothing in this part reads `node --test` output as evidence or runs it on a path it does not control.

## Review Focus

1. A claim another run wrote on the reopened issue (an older session took it): the release step must not report it released; it faults at `accept · ask`, replies nothing, keeps `editLeft.step` at `reopened` (test in Task 5).
2. A kill after the edit-left reply was posted and before `replied` was recorded: the rerun finds the reply by its marker and posts no second one (test in Task 5).
3. A builder's words that hold a path of this machine: the question, the checkpoint and `engine status` show `<engine folder>`, never the path (test in Task 4).
4. An issue accepted by the stand-in whose folder is gone (after the 7-day window): no checkpoint and no "Left for you" line exist, so its row says `its words were not kept` rather than vanishing (test in Task 6).
5. A label-events read that fails for one issue under `engine status`: the section says `(could not be read: …)`, the code is 1, and the next repository's section still prints (test in Task 6).
6. An issue the maintainer closed by hand between the label step and the reopen step: it stays closed, and the release and the reply still run (test in Task 5).
7. A window take-out after an edit-left accept: `ready` comes off before `edit-left`, so the open, unclaimed issue never carries `ready` without the door's wait (test in Task 5).

## File Structure

| File | Change | Responsibility |
|---|---|---|
| `plugin/bin/lib/issues/record-vocabulary.js` | Modify | `LABELS.EDIT_LEFT` |
| `plugin/bin/lib/engine/admin-labels.js` | Modify | `engineLabelState(events, label, isEngine)`: the engine's own label from its history |
| `plugin/bin/lib/engine/door.js` | Modify | `facts.editLeft`, mark 3, reason `edit-left` |
| `plugin/bin/lib/engine/shapes.js` | Modify | `REFUSED_REASONS` + `edit-left`; `FIELD_TYPES.event.editsLeft` and its rule |
| `plugin/bin/lib/engine/checkpoint.js` | Modify | `EDIT_LEFT_STEPS`, `ADDITIVE.editLeft`, `ADDITIVE.askedEdits` |
| `plugin/bin/lib/engine/answers.js` | Modify | `REPLY.editsLeft(n)` |
| `plugin/bin/lib/engine/accept.js` | Modify | the Left-for-you lines, `askedEdits` at ask time, the four steps, `editsLeft` on `decided`, the window answers dropping `edit-left` |
| `plugin/bin/lib/driver/events.js` | Modify | `neutralize(text, { keepBareRefs })`: the variant that keeps bare `#N` |
| `plugin/bin/lib/engine/holds.js` | Modify | `modelWordsKeepingRefs(text)` |
| `plugin/engine/examples/events.jsonl` | Modify | the accept line gains `"editsLeft":0` |
| `plugin/bin/lib/engine/status.js` | Modify | "yours to do" |
| `docs/engine-files.md` | Modify | the reason, the label, `editsLeft`, `editLeft` |
| `tests/bin-lib/engine/accept-fixture.js` | Modify | `toAccept`'s `card` option; `needsCard`, `toAcceptWithEdit` |
| `tests/bin-lib/engine/accept-edit-left.test.js` | Create | the Accept flow of this part |
| the other `tests/**` files below | Modify | pins and new cases beside their neighbours |

## Coverage map

| AC clause | Task | Test |
|---|---|---|
| AC1.1 | 4 | `AC1.1: ... the question carries the two lines after the Review line` |
| AC2.1 | 4 | `AC2.1: ... today's question, byte for byte` |
| AC3.1 | 4, 5 | `AC3.1: two different github edits ...`, `AC3.1: an accept whose recorded edits are two ...` |
| AC4.1, AC4.2, AC4.3 | 5 | `AC4.1 ...`, `AC4.2 ...`, `AC4.3 ...` |
| AC5.1, AC5.2 | 2 | `AC5.1 ...`, `AC5.2 ...` |
| AC6.1, AC6.2 | 5 | `AC6.1 AC6.2 ...`, `AC7.1 AC6.1 ...` |
| AC7.1, AC7.2 | 5 | `AC7.1 AC6.1 ...`, `AC7.2 ...` |
| AC8.1, AC8.2 | 2 | `AC8.1 ...` (pure and read from GitHub), `AC8.2 ...` |
| AC9.1 | 2 | `AC9.1 ...` |
| AC10.1, AC10.2 | 6 | `AC10.1 ...`, `AC10.2 ...` |
| AC11.1 | 6 | `AC11.1 ...` |

The spec's Planning Decisions, by test: 1 (words keep references) Task 4's `#7019 neutralize keepBareRefs ...`, `#7019 modelWordsKeepingRefs ...` and `the Left-for-you words keep their issue references ...`; 2 (window answers drop the label) Task 5's three `Planning Decision 2: ...` tests; 3 (editsLeft always present) Task 3's shapes test and Task 5's `Planning Decision 3: ...`; 4 (carry out what was asked) Task 4's `a failed read of the edits at ask time ...` and Task 5's two `Planning Decision 4: ...` tests and the AC7.2 `askedEdits` assertion; 6 (guarded reopen) Task 5's two `Planning Decision 6: ...` tests.

---

### Task 1: The label and the engine's own label reader

**Role:** integration
**Review risk:** high — whose label change counts (risk flag auth)

**Files:**
- Modify: `plugin/bin/lib/issues/record-vocabulary.js`
- Modify: `plugin/bin/lib/engine/admin-labels.js`
- Test: `tests/bin-lib/engine/admin-labels.test.js`
- Test: `tests/accept-label-reader-conformance.test.js`
- Modify: `tests/bin-lib/engine/grant-reads.test.js`

**Interfaces:**
- Consumes: nothing new.
- Produces: `LABELS.EDIT_LEFT === 'edit-left'` (record-vocabulary.js); `engineLabelState(events, label, isEngine) -> { on: boolean, at: string | null }` exported from admin-labels.js, where `events` are `pulls.issueEvents` rows (`{ id, event, label, actor: { login, type } | null, createdAt }`, any order) and `isEngine(login) -> boolean` is a `pulls.engineMatcher` predicate. `on` is true exactly when the newest `labeled`/`unlabeled` row of `label` (sorted as `labelState` sorts: by `createdAt`, then `id`, then given order) is a `labeled` whose `actor.login` the predicate accepts; `at` is that row's `createdAt` when on, else null.

- [ ] **Step 1: Write the failing tests**

Append to `tests/bin-lib/engine/admin-labels.test.js` (it already has `row(event, at, actor, label, id)`, `user(login)` and `T(n)`):

```js
const ENGINE_LOGIN = 'engine-bot';
const bot = { login: ENGINE_LOGIN, type: 'Bot' };
const isEngine = (login) => login === ENGINE_LOGIN;

test('#7019 engineLabelState: on when the newest change of the label is a labeled by the engine, with its time', () => {
  assert.deepEqual(adminLabels.engineLabelState([row('labeled', T(1), bot, 'edit-left', 1)], 'edit-left', isEngine), { on: true, at: T(1) });
});

test('#7019 engineLabelState: an unlabeled by anyone after it turns it off, and a person who puts it back does not turn it on', () => {
  const off = [row('labeled', T(1), bot, 'edit-left', 1), row('unlabeled', T(2), user('boss'), 'edit-left', 2)];
  assert.deepEqual(adminLabels.engineLabelState(off, 'edit-left', isEngine), { on: false, at: null });
  assert.deepEqual(adminLabels.engineLabelState([...off, row('labeled', T(3), user('boss'), 'edit-left', 3)], 'edit-left', isEngine), { on: false, at: null });
  assert.deepEqual(adminLabels.engineLabelState([row('labeled', T(1), user('boss'), 'edit-left', 1)], 'edit-left', isEngine), { on: false, at: null });
  // the engine put it back after a person took it off
  assert.deepEqual(adminLabels.engineLabelState([...off, row('labeled', T(4), bot, 'edit-left', 4)], 'edit-left', isEngine), { on: true, at: T(4) });
});

test('#7019 engineLabelState: rows in any order are read oldest first; another label, no rows and no actor are off', () => {
  assert.deepEqual(adminLabels.engineLabelState([row('labeled', T(3), bot, 'edit-left', 3), row('unlabeled', T(2), user('boss'), 'edit-left', 2)], 'edit-left', isEngine), { on: true, at: T(3) });
  assert.deepEqual(adminLabels.engineLabelState([row('labeled', T(1), bot, 'set-aside', 1)], 'edit-left', isEngine), { on: false, at: null });
  assert.deepEqual(adminLabels.engineLabelState([], 'edit-left', isEngine), { on: false, at: null });
  assert.deepEqual(adminLabels.engineLabelState(undefined, 'edit-left', isEngine), { on: false, at: null });
  assert.deepEqual(adminLabels.engineLabelState([row('labeled', T(1), null, 'edit-left', 1)], 'edit-left', isEngine), { on: false, at: null });
});
```

Append to `tests/accept-label-reader-conformance.test.js` (`acceptanceOf` is already required at its top):

```js
test('#7019: the engine\'s edit-left label is spelled edit-left and is no acceptance state: acceptanceOf reads every set the same with it', () => {
  const { LABELS } = require('../plugin/bin/lib/issues/record-vocabulary');
  assert.equal(LABELS.EDIT_LEFT, 'edit-left');
  for (const labels of [[], ['accept:pending'], ['accept:approved'], ['accept:changes-requested'], ['demo:approved']]) {
    assert.equal(acceptanceOf([...labels, LABELS.EDIT_LEFT]), acceptanceOf(labels), labels.join(','));
  }
});
```

In `tests/bin-lib/engine/grant-reads.test.js`, inside 'the scan goes red for a planted grant read and a planted .guarded read (go-red self-test)', after the `set-aside` loop, add:

```js
  // the engine's own edit-left counts as its last change (#7019): a presence read of it is an offender too
  for (const arg of ['LABELS.EDIT_LEFT', 'EDIT_LEFT', "'edit-left'", '"edit-left"', '`edit-left`']) {
    assert.equal(offendersOf('x.js', `const a = labels.includes(${arg});`).length, 1, arg);
  }
  assert.equal(offendersOf('status.js', "hasLabel(issue, 'edit-left')").length, 1);
  assert.deepEqual(offendersOf('admin-labels.js', 'labels.includes(LABELS.EDIT_LEFT)'), []);
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test tests/bin-lib/engine/admin-labels.test.js tests/accept-label-reader-conformance.test.js tests/bin-lib/engine/grant-reads.test.js`
Expected: FAIL — `adminLabels.engineLabelState is not a function`; `undefined !== 'edit-left'`; the go-red rows count `0`, not `1`.

- [ ] **Step 3: Implement**

- `record-vocabulary.js`: add `EDIT_LEFT: 'edit-left',` to `LABELS` directly after `ENGINE_SETTINGS`, with the comment `// The engine's own (#7019): an accepted issue with an edit on GitHub left for the maintainer. Counted only as the engine's last change (engine/admin-labels.js engineLabelState), never by presence.`
- `admin-labels.js`: move the sort in `labelState` into `const orderedChanges = (events, label) => ...` (same filter and comparator) and call it from both; add `engineLabelState(events, label, isEngine)` as specified under Interfaces (reads no permission, makes no GitHub call); add its row to the header's list of exports, and export it.
- `grant-reads.test.js`: widen `GRANT_TOKEN` to the value below and add ", and, #7019, EDIT_LEFT and 'edit-left'" to the header's offender bullet:

```js
const GRANT_TOKEN = /\b(?:LABELS\s*\.\s*)?(?:AUTO_(?:BUILD|MERGE)|SET_ASIDE|EDIT_LEFT)\b|(['"`])auto:(?:build|merge)\1|(['"`])set-aside\2|(['"`])priority:(?:high|medium|low)\3|(['"`])edit-left\4/;
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `node --test tests/bin-lib/engine/admin-labels.test.js tests/accept-label-reader-conformance.test.js tests/bin-lib/engine/grant-reads.test.js`
Expected: PASS (every test, 0 failures).

- [ ] **Step 5: Commit**

```bash
git add plugin/bin/lib/issues/record-vocabulary.js plugin/bin/lib/engine/admin-labels.js tests/bin-lib/engine/admin-labels.test.js tests/accept-label-reader-conformance.test.js tests/bin-lib/engine/grant-reads.test.js
git commit -m "Add the edit-left label and its reader — the engine's own last change counts, never the label's presence"
```


### Task 2: The door's mark 3

**Role:** integration
**Review risk:** high — who may park an item at the door (risk flag auth)

**Files:**
- Modify: `plugin/bin/lib/engine/door.js`
- Modify: `plugin/bin/lib/engine/shapes.js`
- Modify: `docs/engine-files.md`
- Test: `tests/bin-lib/engine/door.test.js`
- Test: `tests/bin-lib/engine/admit.test.js`
- Test: `tests/bin-lib/engine/shapes.test.js`
- Test: `tests/bin-lib/engine/engine-files-doc.test.js`
- Test: `tests/bin-lib/engine/release-compat.test.js`

**Interfaces:**
- Consumes: `engineLabelState` and `LABELS.EDIT_LEFT` (Task 1).
- Produces: `facts.editLeft: boolean` from `gatherDoor`/`readDoorFacts` (false when the issue is not open and ready, whose events are not read); `verdict(facts, release)` returns `{ verdict: 'waits', reason: 'edit-left', text }` for it, after the claim and the not-in-line marks and before `blocked`; `'edit-left'` in `door.REASONS` (directly before `'blocked'`, the reading order), `door.REASON_WORDS['edit-left'] === 'an edit left at Accept'`, and `'edit-left'` appended to `shapes.REFUSED_REASONS`.

- [ ] **Step 1: Write the failing tests**

Append to `tests/bin-lib/engine/door.test.js`, after the reader tests (it already has `read`, `withIssue`, `policyFile`, `said`, `base`, `issue`, `MEDIUM`, `MARKER`, `GithubError`, `world`, `goodIssue`):

```js
const ENGINE_LOGIN = 'engine-bot';
const EDIT_TEXT = "acme/widgets#7 carries the engine's edit-left: an edit on GitHub is left for the maintainer, who closes the issue once it is made";
const WIDER = 'engine-takes-small: on\nengine-takes-wider: on\n';
const editLeftRow = (id, event, login, at) => ({ id, number: 7, event, label: { name: 'edit-left' }, actor: { login, type: login === ENGINE_LOGIN ? 'Bot' : 'User' }, created_at: at });
// The issue open, ready, small, granted and carrying edit-left, with the given rows as the label's history and the engine known by its login.
function editLeftWorld(rows) {
  const w = withIssue(world({ events: rows, permissions: { 'build-admin': 'admin', boss: 'admin' } }), { labels: ['ready', 'size:low', 'auto:build', 'edit-left'] });
  w.github.engineMatcher = () => (login) => login === ENGINE_LOGIN;
  return w;
}

test('AC8.1: an open, ready, granted issue whose edit-left the engine put on waits with reason edit-left, with the setting line on and absent', () => {
  for (const setting of [{ small: false, wider: false }, { small: true, wider: true }]) {
    assert.deepStrictEqual(verdict(base({ editLeft: true, setting }), RELEASE), { verdict: 'waits', reason: 'edit-left', text: EDIT_TEXT });
  }
});

test('AC9.1: edit-left and an open blocker wait with reason edit-left (mark 3 before mark 4); a claim and the not-in-line marks still come first', () => {
  assert.deepStrictEqual(said(verdict(base({ editLeft: true, blockedBy: ['#5'] }), RELEASE)), ['waits', 'edit-left']);
  assert.deepStrictEqual(said(verdict(issue({ labels: MEDIUM, body: `A body.\n${MARKER}\n` }, { editLeft: true }), RELEASE)), ['waits', 'edit-left']);
  assert.deepStrictEqual(said(verdict(base({ editLeft: true, claim: 'foreign', claimDetail: 'x' }), RELEASE)), ['outside', 'claimed']);
  for (const f of [issue({ state: 'CLOSED' }, { editLeft: true }), issue({ labels: ['size:low', 'auto:build'] }, { editLeft: true }), base({ granted: false, editLeft: true })]) {
    assert.deepStrictEqual(said(verdict(f, RELEASE)), ['outside', 'not-in-line']);
  }
});

test('AC8.1: read from GitHub, an edit-left the engine put on waits, with the setting line on and with it absent (removed after the label was put on)', () => {
  for (const text of [WIDER, null]) {
    const w = editLeftWorld([editLeftRow(20, 'labeled', ENGINE_LOGIN, '2026-12-10T09:00:00Z')]);
    if (text) policyFile(w, text);
    const f = read(w);
    assert.strictEqual(f.editLeft, true, String(text));
    assert.deepStrictEqual(said(verdict(f, RELEASE)), ['waits', 'edit-left'], String(text));
  }
});

test('AC8.2: an edit-left put on by another login, an admin included, is no match: the verdict is the one without it', () => {
  const f = read(editLeftWorld([editLeftRow(20, 'labeled', 'boss', '2026-12-10T09:00:00Z')]));
  assert.strictEqual(f.editLeft, false);
  assert.deepStrictEqual(verdict(f, RELEASE), { verdict: 'engine', route: 'small' });
});

test('AC5.1: an edit-left the engine put on, a person then took off and put back, does not wait on mark 3', () => {
  const f = read(editLeftWorld([
    editLeftRow(20, 'labeled', ENGINE_LOGIN, '2026-12-10T09:00:00Z'),
    editLeftRow(21, 'unlabeled', 'boss', '2026-12-11T09:00:00Z'),
    editLeftRow(22, 'labeled', 'boss', '2026-12-12T09:00:00Z'),
  ]));
  assert.strictEqual(f.editLeft, false);
  assert.deepStrictEqual(said(verdict(f, RELEASE)), ['engine', 'small']);
});

test('AC5.2: with no label events readable the reader throws GithubError', () => {
  const w = editLeftWorld([editLeftRow(20, 'labeled', ENGINE_LOGIN, '2026-12-10T09:00:00Z')]);
  const api = w.github.api;
  w.github.api = (args, call) => (/\/issues\/7\/events$/.test(args[0]) ? { stdout: null, failure: 'network-failure', status: null } : api(args, call));
  assert.throws(() => read(w), (e) => e instanceof GithubError && /events of acme\/widgets#7/.test(e.message));
});

test('a closed issue carrying edit-left reads no events and is not in line: mark 2 decides before mark 3', () => {
  const w = editLeftWorld([editLeftRow(20, 'labeled', ENGINE_LOGIN, '2026-12-10T09:00:00Z')]);
  w.issues.set(7, goodIssue({ state: 'CLOSED', labels: ['ready', 'size:low', 'auto:build', 'edit-left'] }));
  const f = read(w);
  assert.strictEqual(f.editLeft, false);
  assert.ok(!w.apiCalls.some((a) => /\/events$/.test(a[0])), JSON.stringify(w.apiCalls));
  assert.deepStrictEqual(said(verdict(f, RELEASE)), ['outside', 'not-in-line']);
});
```

Append to `tests/bin-lib/engine/admit.test.js` (it has `run`, `world`, `goodIssue`):

```js
test('#7019: an issue whose edit-left the engine put on is refused with reason edit-left, whatever the setting says', () => {
  for (const extra of [{}, { policy: { 'engine-takes-small': 'on', 'engine-takes-wider': 'on' } }]) {
    const w = world({ events: [{ id: 20, number: 7, event: 'labeled', label: { name: 'edit-left' }, actor: { login: 'engine-bot', type: 'Bot' }, created_at: '2026-12-10T09:00:00Z' }] });
    w.issues.set(7, goodIssue({ labels: [...goodIssue().labels, 'edit-left'] }));
    w.github.engineMatcher = () => (login) => login === 'engine-bot';
    const r = run(w, extra);
    assert.deepStrictEqual([r.ok, r.refused, r.event.kind, r.event.reason], [false, 'edit-left', 'refused', 'edit-left'], JSON.stringify(extra));
  }
});
```

In `tests/bin-lib/engine/shapes.test.js`, 'the closed reason and by vocabularies are enforced': take main's current `REFUSED_REASONS` literal and append `'edit-left'` (today it then ends `'not-ready', 'not-granted', 'set-aside', 'failing-base', 'edit-left',`). Its loop then validates a `refused` line with the new reason.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test tests/bin-lib/engine/door.test.js tests/bin-lib/engine/admit.test.js tests/bin-lib/engine/shapes.test.js`
Expected: FAIL — the pure AC8.1 gets `{ verdict: 'engine', route: 'small' }`; `f.editLeft` is `undefined`; admit's `r.ok` is `true` (the item is admitted); the `REFUSED_REASONS` deep-equal lacks `'edit-left'`.

- [ ] **Step 3: Implement**

- `door.js` `early(facts, release)`: directly after the `not-granted` check and before `facts.blockedBy.length`, with no read of `facts.setting` (the label exists only where the line was once on, and a line removed later must not send an accepted, reopened issue back into the line):

```js
  if (facts.editLeft) return { verdict: 'waits', reason: 'edit-left', text: `${where} carries the engine's ${LABELS.EDIT_LEFT}: an edit on GitHub is left for the maintainer, who closes the issue once it is made` };
```

- `REASONS`: insert `'edit-left'` before `'blocked'`; `REASON_WORDS`: `'edit-left': 'an edit left at Accept'`.
- `lib()`: add `engineLabelState: labels.engineLabelState` and `engineMatcher: require('./pulls').engineMatcher` (lazy, so requiring door.js still loads neither admin-labels.js nor pulls.js: door.test.js 'AC9.1 AC9.2' keeps that).
- `gatherDoor`: `let editLeft = false;` beside `grant`/`aside`; inside `if (inLine)`, from the same `events` (one read serves the grant, set-aside and edit-left): `editLeft = engineLabelState(events, LABELS.EDIT_LEFT, engineMatcher(github, slug)).on;`; add `editLeft` to `facts` beside `setAside`.
- The header comment: the return-shape line gains `{ verdict: 'waits', reason: 'edit-left', text }`; the reading-order bullet becomes "a foreign claim (outside), closed / not ready / not granted (outside), the engine's edit-left (waits, read whatever the setting says), blocked (waits), the failing-base marker, ..."; the facts bullet names `editLeft` (false, with no events read, for an issue that is not OPEN or not ready).
- `shapes.js`: append `'edit-left'` to `REFUSED_REASONS` (last; add-only).
- `docs/engine-files.md`: at the end of the `Refused reasons:` line (after main's last value) add a comma, a space and edit-left in backticks. In "Versions and change", end the bullet that starts "Refused reasons are add-only." with this sentence:

> `edit-left` (#7019) is added the same way: an accepted issue with an edit on GitHub left for the maintainer, which the door has wait whatever its size or the setting line, so an older report lists such a line under "malformed" too.

Proof(auth): the door reads `edit-left` only through `admin-labels.engineLabelState` over `pulls.issueEvents` rows and the `pulls.engineMatcher` predicate, so the label counts only as the engine login's last change; door.test.js 'AC8.2' gives the issue `edit-left` with its only `labeled` row by `boss` (permission `admin`) and asserts `editLeft === false` and the verdict `{ verdict: 'engine', route: 'small' }`, 'AC5.1' gives engine `labeled`, then `boss` `unlabeled`, then `boss` `labeled` and asserts no wait, and grant-reads.test.js (Task 1) fails any `.includes(` or `hasLabel(` presence read of `EDIT_LEFT` or `'edit-left'` outside admin-labels.js, so nobody can park an item at the door by adding the label by hand.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `node --test tests/bin-lib/engine/door.test.js tests/bin-lib/engine/admit.test.js tests/bin-lib/engine/shapes.test.js tests/bin-lib/engine/engine-files-doc.test.js tests/bin-lib/engine/release-compat.test.js tests/bin-lib/engine/grant-reads.test.js tests/bin-lib/engine/call-permissions.test.js tests/ready-gate-callers-conformance.test.js`
Expected: PASS. `engine-files-doc.test.js`'s 'refused reasons' pin compares the doc line to `REFUSED_REASONS` (both gained `edit-left`); `release-compat.test.js` allows a value added to a closed set; door.test.js 'the texts are admit's today ...' requires `REASON_WORDS` to name every reason; call-permissions' comparison scan stays green because the actor is compared through `engineMatcher`.

- [ ] **Step 5: Commit**

```bash
git add plugin/bin/lib/engine/door.js plugin/bin/lib/engine/shapes.js docs/engine-files.md tests/bin-lib/engine/door.test.js tests/bin-lib/engine/admit.test.js tests/bin-lib/engine/shapes.test.js
git commit -m "Read edit-left at the door — mark 3 waits before any lane, whatever the setting says"
```


### Task 3: The add-only contracts — the reply, the checkpoint key, the event field and the document

**Role:** integration

**Files:**
- Modify: `plugin/bin/lib/engine/answers.js`
- Modify: `plugin/bin/lib/engine/checkpoint.js`
- Modify: `plugin/bin/lib/engine/shapes.js`
- Modify: `docs/engine-files.md`
- Modify: `plugin/engine/examples/events.jsonl`
- Test: `tests/bin-lib/engine/answers.test.js`
- Test: `tests/bin-lib/engine/checkpoint.test.js`
- Test: `tests/bin-lib/engine/shapes.test.js`
- Test: `tests/bin-lib/engine/engine-files-doc.test.js`
- Test: `tests/bin-lib/engine/release-compat.test.js`
- Test: `tests/bin-lib/engine/report.test.js`

**Interfaces:**
- Consumes: nothing from earlier tasks.
- Produces: `REPLY.editsLeft(n: integer >= 1) -> string` (answers.js); `checkpoint.EDIT_LEFT_STEPS = Object.freeze(['labelled', 'reopened', 'released', 'replied'])` and the additive key `editLeft: null | { edits: string[] (non-empty), step: null | one of EDIT_LEFT_STEPS }`; the additive key `askedEdits: null | string[]` (the edits the acceptance question showed, `[]` for none; Tasks 4 and 5 write it); the event field `editsLeft: ['integer']` in `shapes.FIELD_TYPES.event`, allowed only on a `decided` event whose `decision` is `accept`, at least 0 (every accept's event carries it from this release; an older event has none); the example accept line in `plugin/engine/examples/events.jsonl` carries `"editsLeft":0`.

- [ ] **Step 1: Write the failing tests**

Append to `tests/bin-lib/engine/answers.test.js`:

```js
test('AC7.1 AC3.1: REPLY.editsLeft says how many edits are left for the maintainer and that the issue stays open', () => {
  assert.strictEqual(answers.REPLY.editsLeft(1), 'Carried out: /answer accept. One edit is left for you; this issue stays open until you close it.');
  assert.strictEqual(answers.REPLY.editsLeft(2), 'Carried out: /answer accept. 2 edits are left for you; this issue stays open until you close it.');
  assert.ok(answers.REPLY.editsLeft(3).startsWith(`${answers.REPLY.carried('accept')} `));
});
```

Append to `tests/bin-lib/engine/checkpoint.test.js` (after the `refuses` helper, which it uses; `item`, `cp`, `EXAMPLE` and `NOW` are the file's own):

```js
test('#7019: editLeft round-trips with each step and with step null; a wrong shape is refused with the key named', () => {
  assert.deepStrictEqual(cp.EDIT_LEFT_STEPS, ['labelled', 'reopened', 'released', 'replied']);
  const { i } = item();
  for (const step of [null, ...cp.EDIT_LEFT_STEPS]) {
    const editLeft = { edits: ['mark the digest entry #1426 as done by this item'], step };
    cp.writeCheckpoint(i, cp.bump(EXAMPLE, { editLeft }), NOW);
    assert.deepStrictEqual(cp.readCheckpoint(i).editLeft, editLeft, String(step));
  }
  cp.writeCheckpoint(i, cp.bump(EXAMPLE, { editLeft: null }), NOW);
  assert.strictEqual(cp.readCheckpoint(i).editLeft, null);
  for (const bad of [{ edits: [], step: null }, { edits: ['x'], step: 'closed' }, { edits: [5], step: null }, { edits: ['x'] }, 'x']) refuses('editLeft', bad);
});

test('#7019: askedEdits round-trips as a list of strings, empty included, and null; anything else is refused with the key named', () => {
  const { i } = item();
  for (const askedEdits of [[], ['close #13 as done'], null]) {
    cp.writeCheckpoint(i, cp.bump(EXAMPLE, { askedEdits }), NOW);
    assert.deepStrictEqual(cp.readCheckpoint(i).askedEdits, askedEdits);
  }
  for (const bad of ['x', [5], {}]) refuses('askedEdits', bad);
});
```

Append to `tests/bin-lib/engine/shapes.test.js` (`copy`, `lineOf` and `validateEvent` are the file's own, as AC13.8 uses them):

```js
test('#7019: a decided accept may carry editsLeft, an integer of at least 0; on any other event, or below 0, it is refused; the example accept line carries 0', () => {
  const accept = { ...copy(lineOf('decided')), decision: 'accept' };
  for (const n of [0, 2]) assert.strictEqual(validateEvent({ ...accept, editsLeft: n }).ok, true, String(n));
  assert.strictEqual(lineOf('decided').editsLeft, 0, 'the shipped example shows the field');
  assert.deepStrictEqual(validateEvent({ ...accept, editsLeft: -1 }).errors, ['editsLeft must be an integer of at least 0']);
  assert.strictEqual(validateEvent({ ...accept, editsLeft: '1' }).ok, false);
  assert.deepStrictEqual(validateEvent({ ...accept, decision: 'change', editsLeft: 1 }).errors, ['editsLeft is allowed only on a decided event with decision accept']);
});
```

Append to `tests/bin-lib/engine/engine-files-doc.test.js`:

```js
test('#7019: the doc names the label edit-left and its door verdict, the decided field editsLeft and the checkpoint key editLeft with its steps', () => {
  const CP = require(path.join(ROOT, 'plugin', 'bin', 'lib', 'engine', 'checkpoint'));
  const text = docText();
  const kinds = section(text, 'Event kinds').join('\n');
  for (const s of ['`editsLeft` (#7019)', 'the engine puts its own label `edit-left` on the issue', 'reason `edit-left`, whatever the setting line says']) assert.ok(kinds.includes(s), s);
  const fields = section(text, 'Required fields').join('\n');
  assert.ok(fields.includes('`editLeft` is `null` or `{edits, step}` (#7019)'), 'the editLeft sentence');
  assert.ok(fields.includes('`branchVisit`, `editLeft`, `askedEdits`. `base` is'), 'askedEdits in the additive keys');
  assert.ok(fields.includes('`askedEdits` is `null` or a list of strings (#7019)'), 'the askedEdits sentence');
  for (const step of CP.EDIT_LEFT_STEPS) assert.ok(fields.includes('`' + step + '`'), step);
  assert.ok(section(text, 'Versions and change').join('\n').includes('`edit-left` (#7019) is added the same way'), 'the add-only note (Task 2)');
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test tests/bin-lib/engine/answers.test.js tests/bin-lib/engine/checkpoint.test.js tests/bin-lib/engine/shapes.test.js tests/bin-lib/engine/engine-files-doc.test.js`
Expected: FAIL — `answers.REPLY.editsLeft is not a function`; `cp.EDIT_LEFT_STEPS` is `undefined`; `askedEdits: 'x'` is not refused; `editsLeft: -1` validates with no error and the example's accept line has no `editsLeft`; the doc has no `editsLeft` paragraph.

- [ ] **Step 3: Implement**

- `answers.js` `REPLY`: add, built from the same words as `carried('accept')` (a test pins the prefix):

```js
  editsLeft: (n) => `Carried out: /answer accept. ${n === 1 ? 'One edit is' : `${n} edits are`} left for you; this issue stays open until you close it.`,
```

- `checkpoint.js`: `const EDIT_LEFT_STEPS = Object.freeze(['labelled', 'reopened', 'released', 'replied']);` beside `TAKE_OUT_STEPS`; `ADDITIVE.editLeft: [orNull((v) => isObject(v) && Array.isArray(v.edits) && v.edits.length >= 1 && v.edits.every(isStr) && (v.step === null || EDIT_LEFT_STEPS.includes(v.step))), 'null or {edits, step} with a non-empty list of string edits and a step of null, labelled, reopened, released or replied']`; `ADDITIVE.askedEdits: [orNull((v) => Array.isArray(v) && v.every(isStr)), 'null or a list of strings']`; name both keys in the header's list of additive keys; export `EDIT_LEFT_STEPS`.
- `shapes.js`: `editsLeft: ['integer']` in `FIELD_TYPES.event` beside `openUntil`/`openTo` (a name the map does not hold yet); in the event checks, beside the `tasks` rule:

```js
  if ('editsLeft' in event) {
    if (!(event.kind === 'decided' && event.decision === 'accept')) errors.push('editsLeft is allowed only on a decided event with decision accept');
    if (isInt(event.editsLeft) && event.editsLeft < 0) errors.push('editsLeft must be an integer of at least 0');
  }
```

- `docs/engine-files.md`, section "Event kinds": after the paragraph that starts "A `decided` event with `decision` `accept` may also carry two optional fields", a new paragraph:

> A `decided` event with `decision` `accept` carries `editsLeft` (#7019), an integer of at least 0: how many edits on GitHub were left for the maintainer, the distinct words of the item's card's `Needs: github ...; done-when: no` line as the acceptance question showed them, where the item was admitted with the setting line `engine-takes-wider` on; 0 when none was left. An accept an older engine wrote has no `editsLeft`, which a reader takes as not recorded. The words are never on the event, so the report counts edits left without reading GitHub. After such an accept, by the maintainer or a stand-in, the engine puts its own label `edit-left` on the issue, opens the issue again (its pull request's `Closes #N.` closed it at the merge), releases its claim and replies once; it opens the issue only when the latest `closed` event was the engine's own or carries the merge commit, so an issue the maintainer closed by hand stays closed. A window `change` or `take-out` takes `edit-left` off again before it goes on. The door reads the label only when its latest `labeled` event was made by the engine's login and no `unlabeled` event for it came later; its verdict is then `waits` with reason `edit-left`, whatever the setting line says, before any lane's verdict. The maintainer clears it by closing the issue or by taking the label off.

- `docs/engine-files.md`, section "Required fields", the checkpoint paragraph: in its list of additive keys add `editLeft` and `askedEdits`, each in backticks after a comma, directly after `branchVisit` (the test's needle shows the result), and end the paragraph (after "cleared by a hold.") with:

> `editLeft` is `null` or `{edits, step}` (#7019): the edits an accept left for the maintainer, `edits` the non-empty list of the worker's words as the question showed them, and `step` `null` or the last of `labelled`, `reopened`, `released`, `replied` done, each recorded before the next starts, so a repeat goes on from the step after it; the accept's move writes it with `step` `null`, only an accept that left an edit writes it, and a window `change` or `take-out` clears it once it has taken `edit-left` off. `askedEdits` is `null` or a list of strings (#7019): the edits the acceptance question showed (the stand-in's comment, which asks none, records them the same way before it is posted), empty when none was left or the read failed; the accept carries out these and never reads the card again, and a `change`'s trip back clears it.

- `plugin/engine/examples/events.jsonl`: the accept line (the one with `"kind":"decided"`, `"decision":"accept"`, `"by":"maintainer"`) gains `"editsLeft":0` after `"by":"maintainer"`; the line count is unchanged, and the frozen `tests/fixtures/engine/release-1/events.jsonl` is never edited (versioned-contract-release-fixture). The release note names the changed example. Take main's version of the line and add only the field.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `node --test tests/bin-lib/engine/answers.test.js tests/bin-lib/engine/checkpoint.test.js tests/bin-lib/engine/shapes.test.js tests/bin-lib/engine/engine-files-doc.test.js tests/bin-lib/engine/release-compat.test.js tests/bin-lib/engine/report.test.js tests/bin-lib/engine/accept.test.js`
Expected: PASS (release-compat allows a new `FIELD_TYPES.event` field and still validates the frozen files; report.test.js and accept.test.js read the shipped example events, whose line count is unchanged).

- [ ] **Step 5: Commit**

```bash
git add plugin/bin/lib/engine/answers.js plugin/bin/lib/engine/checkpoint.js plugin/bin/lib/engine/shapes.js docs/engine-files.md plugin/engine/examples/events.jsonl tests/bin-lib/engine/answers.test.js tests/bin-lib/engine/checkpoint.test.js tests/bin-lib/engine/shapes.test.js tests/bin-lib/engine/engine-files-doc.test.js
git commit -m "Add the edit-left reply, checkpoint key and decided field — add-only, documented in engine-files.md"
```


### Task 4: The Left-for-you lines in the acceptance question

**Role:** integration
**Review risk:** high — which edits are eligible to be left for the maintainer, and what of the builder's words reaches the issue

**Files:**
- Modify: `plugin/bin/lib/engine/accept.js`
- Modify: `plugin/bin/lib/driver/events.js`
- Modify: `plugin/bin/lib/engine/holds.js`
- Modify: `tests/bin-lib/engine/accept-fixture.js`
- Test: `tests/bin-lib/driver/run.test.js`
- Test: `tests/bin-lib/engine/holds.test.js`
- Create: `tests/bin-lib/engine/accept-edit-left.test.js`
- Test: `tests/bin-lib/engine/accept.test.js`

**Interfaces:**
- Consumes: `LABELS.EDIT_LEFT` (Task 1); the `askedEdits` checkpoint key (Task 3); `shapes.cardNeed(text) -> { need, words, doneWhen } | null` and `shapes.NEED_GITHUB` (#7016, already on main).
- Produces, in the driver and the holds module:
  - `neutralize(text, { keepBareRefs = false } = {})` in `plugin/bin/lib/driver/events.js`: with `keepBareRefs` true, the `BARE_REF` replacements (in the first pass and in `removeReferencesToFixedPoint`, which takes the same option) are skipped and everything else is as today: the closing keyword before a reference, `URL_REF`, `GH_REF`, `QUALIFIED_REF` and `PATH_REF` removed, backticks made `'`, `@` followed by `​`, the comment opener escaped, one line. The default call is byte-identical to today's (a `.map(neutralize)` caller, `driver/steps.js`, passes an index there, and a number destructures to the default). The file's header names the option.
  - `holds.modelWordsKeepingRefs(text) -> string | null`: `modelWords` with `neutralize(String(text), { keepBareRefs: true })` (the same `] (` and `<` escapes after it); exported beside `modelWords`, with a comment saying why the Left-for-you words keep `#N` (Planning Decision 1: the maintainer needs the issue the edit is on).
- Produces, all exported from accept.js:
  - `LEFT_FOR_YOU = 'Left for you, which no worker may do: '` and `EDIT_ON_GITHUB = ' (an edit on GitHub).'`
  - `collectEdits(cardTexts: Array<string | null>) -> string[]` — pure: every card's parsed need whose `need === shapes.NEED_GITHUB` and `doneWhen === false`, its `words`, identical words collapsed, first seen first. A comment at it names the contract: the parsed shape `{ need, words, doneWhen }` of "Limits table and the Needs line" (#7016); the plan's tasks (`{ word, words, doneWhen: [] }`) join the list once "Planner visit and its plan" writes them, not before.
  - `leftForYouLines(edits: string[]) -> string[]` — `[]` for none; else one `LEFT_FOR_YOU + words + EDIT_ON_GITHUB` line per edit, then once the explanation line, the test's `EXPLAIN` below, character for character (the label name through `LABELS.EDIT_LEFT`).
  - `leftForYouOf(body: string) -> string[]` — the words of every line of `body` (split on `\r?\n`) that starts with `LEFT_FOR_YOU` and ends with `EDIT_ON_GITHUB`; Task 6 reads it.
  - `editsLeftOf(s) -> string[]` — `[]` unless `checkpoint.readAdmit(s.itemDir)` has `wider === true`; else `collectEdits([checkpoint.readCard(s.itemDir)])`, each passed through `editWords(s, words)`, a new private helper beside `modelLine`: `holds.modelWordsKeepingRefs(redactOrWithhold(s.scrub(words)).text)`, then `files.collapse(…, 200)` (scrub, redact, the reference-keeping neutralize, cut at 200), `'an edit whose words cannot be shown'` when that leaves nothing. A failed read throws (its callers decide).
  - `gather(s, cp, ask)` returns `edits` beside its other facts (read through its `readOr(..., [], 'edits')`: a failed read fails the mark closed, as every other read there does); `questionText({ ..., edits = [] })` prints `leftForYouLines(edits)` directly after the line that starts `Review:` (factLines always emits one). `factLines` and `standInComment` are unchanged: the stand-in's comment carries no such line.
  - `askAccept`'s question move adds `askedEdits: facts.edits` to its patch (so a failed read records `[]`); Task 5's `carryVerdict` reads only that record.
- In accept-fixture.js: `toAccept(t, { card })` — the last Build worker leaves `card` (default `cardText('done')`), so the real Build copies it to `handoff-card.txt`; exported `EDIT_WORDS = 'mark the digest entry #1426 as done by this item'`, `needsCard(words, doneWhen = 'no')` and `toAcceptWithEdit(t, { words = EDIT_WORDS, wider = true } = {})`, which also records the merge's `closed` event on the issue (by `engine-bot`, carrying the merge commit), as GitHub does; engine-world writes that event only under `realReads`, and Task 5's reopen step reads it.

- [ ] **Step 1: Write the fixture helpers and the failing tests**

In `tests/bin-lib/engine/accept-fixture.js`: take `card` out of `toAccept`'s options beside `reviewReply` and push `card === undefined ? edit() : { ...edit(), card }`; then add and export:

```js
const EDIT_WORDS = 'mark the digest entry #1426 as done by this item';
const POLICY = '.claude-tweaks/policy.yml';
// A valid done card whose one Needs line names an edit on GitHub (#7016's grammar).
const needsCard = (words, doneWhen = 'no') => cardText('done').replace('\nSTATUS: done', `\nNeeds: github ${words}; done-when: ${doneWhen}\nSTATUS: done`);
// An item taken to Accept through the real admission and Build: the setting line on at the head of main when it is admitted (the
// admitted plan's wider), and the builder's card naming the edit.
async function toAcceptWithEdit(t, { words = EDIT_WORDS, wider = true } = {}) {
  const prelude = (w) => { if (wider) w.files.set(POLICY, { text: 'engine-takes-small: on\nengine-takes-wider: on\n', sha7: 'abcdef0' }); };
  const got = await toAccept(t, { card: needsCard(words), prelude });
  assert.strictEqual(checkpoint.readAdmit(got.w.itemDir).wider, wider, 'the admission recorded the setting line');
  assert.match(checkpoint.readCard(got.w.itemDir), /^Needs: github /m, 'Build kept the card with its Needs line');
  // the merge's closed event, as GitHub records it: by the engine, carrying the merge commit (engine-world writes it only under realReads)
  got.w.events_.push({ id: ++got.w.eventIds, event: 'closed', actor: { login: 'engine-bot', type: 'Bot' }, created_at: new Date(got.w.now).toISOString(), commit_id: got.mergeCommit, number: 7 });
  return got;
}
```

Append to `tests/bin-lib/driver/run.test.js` (it already requires `neutralize` and pins its default):

```js
test('#7019 neutralize keepBareRefs: a bare #N stays; every other reference, the closing keyword and the @ are treated as by default', () => {
  const text = 'Fixes #12 and closes owner/repo#3, see https://github.com/a/b/issues/4 and GH-5\n@alice';
  const kept = neutralize(text, { keepBareRefs: true });
  assert.ok(kept.includes('#12'), kept);
  for (const gone of ['owner/repo#3', 'github.com/a/b/issues/4', 'GH-5', 'Fixes']) assert.ok(!kept.includes(gone), `${gone}: ${kept}`);
  assert.ok(kept.includes('@​alice') && !kept.includes('@alice'), kept);
  assert.ok(!kept.includes('\n'));
  assert.strictEqual(neutralize(text, {}), neutralize(text), 'no option is the default');
  assert.ok(!neutralize(text).includes('#12'), 'the default still removes a bare #N');
});
```

Append to `tests/bin-lib/engine/holds.test.js` (its header destructures `holds`' exports; the test requires the module whole):

```js
test('#7019 modelWordsKeepingRefs keeps a bare #N, makes an @ mention inert and escapes <; null when nothing readable is left', () => {
  const holds = require(path.join(LIB, 'engine', 'holds'));
  const words = holds.modelWordsKeepingRefs('mark the digest entry #1426 as done, ask @someone, <b>');
  assert.ok(words.includes('#1426'), words);
  assert.ok(words.includes('@​someone') && !words.includes('@someone'), words);
  assert.ok(words.includes('&lt;b>') && !words.includes('<b>'), words);
  assert.ok(!holds.modelWords('entry #1426').includes('#1426'), 'modelWords itself still removes it');
  assert.strictEqual(holds.modelWordsKeepingRefs('!! ...'), null);
});
```

Create `tests/bin-lib/engine/accept-edit-left.test.js`:

```js
'use strict';
// Edit left for the maintainer (#7019): the Left-for-you lines at Accept, and the steps after an accept, over the engine world
// (real git, fake GitHub).
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const LIB = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib');
const checkpoint = require(path.join(LIB, 'engine', 'checkpoint'));
const accept = require(path.join(LIB, 'engine', 'accept'));
const { cardText } = require('./engine-world');
const { toAccept, toAcceptWithEdit, needsCard, EDIT_WORDS, run, questions, helds } = require('./accept-fixture');

const EXPLAIN = '  No done-when line depends on it. After accept this issue stays open, labelled `edit-left`, until you close it.';

test('AC1.1: with the setting line on at admission and a card naming a github edit no done-when line depends on, the question carries the two lines after the Review line', async (t) => {
  const { w } = await toAcceptWithEdit(t);
  await run(w);
  const lines = questions(w)[0].body.split('\n');
  const review = lines.findIndex((l) => l.startsWith('Review: '));
  assert.ok(review > 0, lines.join('\n'));
  assert.deepStrictEqual(lines.slice(review + 1, review + 3), [
    'Left for you, which no worker may do: mark the digest entry #1426 as done by this item (an edit on GitHub).',
    EXPLAIN,
  ]);
  assert.deepStrictEqual(w.cp().askedEdits, [EDIT_WORDS], 'the question records the edits it showed');
  assert.ok(!w.cp().editLeft, 'nothing is carried out before the accept');
});

test('AC2.1: the same item with the setting line absent at admission gets today\'s question, byte for byte', async (t) => {
  const plain = await toAccept(t);
  await run(plain.w);
  const off = await toAcceptWithEdit(t, { wider: false });
  await run(off.w);
  // the two worlds differ only in the merge commit their own git made
  const body = (got) => questions(got.w)[0].body.split(got.sha7).join('<sha>');
  assert.strictEqual(body(off), body(plain));
  assert.ok(!body(off).includes('Left for you'));
  assert.deepStrictEqual(off.w.cp().askedEdits, []);
});

test('the Left-for-you words keep their issue references and make an @ mention inert, in the question and in the record', async (t) => {
  const { w } = await toAcceptWithEdit(t, { words: 'tell @someone that #1426 is done' });
  await run(w);
  const line = questions(w)[0].body.split('\n').find((l) => l.startsWith('Left for you'));
  assert.ok(line.includes('#1426'), line);
  assert.ok(line.includes('@​someone') && !line.includes('@someone'), line);
  // the record is the helper's own output (holds.quiet only runs over the posted question)
  assert.ok(w.cp().askedEdits[0].includes('#1426') && w.cp().askedEdits[0].includes('@​someone'), JSON.stringify(w.cp().askedEdits));
});

test('a failed read of the edits at ask time shows no Left-for-you line, records none and marks the question as needing a reading', async (t) => {
  const { w } = await toAcceptWithEdit(t);
  // editsLeftOf's first read; the question's other reads of admit.json (about.js) already tolerate a throw, so only the edits read fails
  const m = t.mock.method(checkpoint, 'readAdmit', () => { throw new Error('unreadable'); });
  await run(w);
  m.mock.restore();
  const body = questions(w)[0].body;
  assert.ok(!body.includes('Left for you'), body);
  assert.deepStrictEqual(w.cp().askedEdits, []);
  assert.strictEqual(helds(w).pop().question.needsReading, true);
});

test('AC3.1: two different github edits, one named twice, give two Left-for-you lines and one explanation line; other needs give none', () => {
  const a = needsCard('add the label docs to #12');
  const b = needsCard('close #13 as done');
  const edits = accept.collectEdits([a, b, a, cardText('done'), needsCard('label #14', 'yes'), null]);
  assert.deepStrictEqual(edits, ['add the label docs to #12', 'close #13 as done']);
  assert.deepStrictEqual(accept.leftForYouLines(edits), [
    'Left for you, which no worker may do: add the label docs to #12 (an edit on GitHub).',
    'Left for you, which no worker may do: close #13 as done (an edit on GitHub).',
    EXPLAIN,
  ]);
  assert.deepStrictEqual(accept.leftForYouLines([]), []);
  const network = cardText('done').replace('\nSTATUS: done', '\nNeeds: network to add the package `yaml`\nSTATUS: done');
  assert.deepStrictEqual(accept.collectEdits([network]), []);
  assert.deepStrictEqual(accept.leftForYouOf(['x', ...accept.leftForYouLines(edits), 'Left for you, which no worker may do: no tail'].join('\r\n')), edits);
});

test('the edit\'s words pass the model-words path: a path of the engine folder shows as <engine folder>, never the path', async (t) => {
  const { w } = await toAcceptWithEdit(t);
  checkpoint.writeCard(w.itemDir, needsCard(`attach ${path.join(w.dir, 'allowance.json')} to #9`));
  await run(w);
  const line = questions(w)[0].body.split('\n').find((l) => l.startsWith('Left for you'));
  assert.ok(line.includes('engine folder'), line); // the scrubber's <engine folder>, its < escaped as every < of a model's text
  assert.ok(!line.includes(w.dir), line);
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test tests/bin-lib/engine/accept-edit-left.test.js tests/bin-lib/driver/run.test.js tests/bin-lib/engine/holds.test.js`
Expected: FAIL after Step 1 — `neutralize` keeps no `#12` with the option; `holds.modelWordsKeepingRefs is not a function`; `accept.collectEdits is not a function`; AC1.1's lines after `Review:` are the reviewer's readings line and the guarded-files line, not the Left-for-you lines.

- [ ] **Step 3: Implement in `plugin/bin/lib/engine/accept.js`**

The driver option and the holds helper as given under Interfaces, then in accept.js the constants, the four functions and `editWords` (beside the existing `modelLine`); `gather` adds `edits: readOr(() => editsLeftOf(s), [], 'edits')` to what it returns (the read sits beside the other `readOr` reads, before `markOfFailClosed`, so a failure marks the question as needing a reading); `questionText` takes `edits = []` and, after its `workerLines` splice, does `tail.splice(tail.findIndex((l) => l.startsWith('Review:')) + 1, 0, ...leftForYouLines(edits))`. Add the four functions and two constants to `module.exports`. `askAccept`'s move patch gains `askedEdits: facts.edits`. With `edits` empty nothing changes in the text: the question is byte for byte today's.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `node --test tests/bin-lib/engine/accept-edit-left.test.js tests/bin-lib/driver/run.test.js tests/bin-lib/engine/holds.test.js tests/bin-lib/driver/review.test.js tests/bin-lib/engine/accept.test.js tests/bin-lib/engine/accept-stand-in.test.js tests/bin-lib/engine/accept-take-out.test.js tests/bin-lib/engine/accept-keep-streams.test.js`
Expected: PASS — the new tests, and the existing suites unchanged (their items are admitted with the setting line absent, and `neutralize`'s default is byte-identical; review.test.js is another caller of it).

- [ ] **Step 5: Commit**

```bash
git add plugin/bin/lib/engine/accept.js plugin/bin/lib/driver/events.js plugin/bin/lib/engine/holds.js tests/bin-lib/engine/accept-fixture.js tests/bin-lib/engine/accept-edit-left.test.js tests/bin-lib/driver/run.test.js tests/bin-lib/engine/holds.test.js
git commit -m "List the edit left for the maintainer at Accept — the card's github need with done-when no, where wider was on at admission"
```


### Task 5: After the accept — label, reopen, release, reply

**Role:** judgment
**Review risk:** high — GitHub writes after a recorded verdict, kill windows between them, who may park an issue (risk flag auth), whose close the reopen undoes, and the window answers that take the label off

**Files:**
- Modify: `plugin/bin/lib/engine/accept.js`
- Test: `tests/bin-lib/engine/accept-edit-left.test.js`
- Test: `tests/bin-lib/engine/accept-stand-in.test.js`
- Test: `tests/bin-lib/engine/accept.test.js`
- Test: `tests/bin-lib/engine/accept-window.test.js`
- Test: `tests/bin-lib/engine/accept-carry-verdict.test.js`

**Interfaces:**
- Consumes: `editsLeftOf(s)` and the `askedEdits` record the question's move writes (Task 4); `REPLY.editsLeft(n)`, `checkpoint.EDIT_LEFT_STEPS`, the `editLeft` and `askedEdits` keys and the `editsLeft` field (Task 3); `LABELS.EDIT_LEFT` (Task 1); existing `pulls.addLabel`, `pulls.removeLabel`, `pulls.reopenIssue`, `pulls.issueEvents`, `pulls.lastClosed`, `pulls.engineMatcher`, `pulls.comments`, `claim.releaseClaim`, `replier`, `engineOf`, `LABELS.READY`.
- Produces:
  - `carryVerdict(s, cp, {...})`: for `verdict === 'accept'`, `edits = Array.isArray(cp.askedEdits) ? cp.askedEdits : []`: the edits the question showed (or the stand-in recorded), never a fresh read, so nothing new can fail here and a failed read at ask time (recorded as `[]`) carries out no edit-left step (Planning Decision 4; an item asked by an older engine has no `askedEdits` and is carried out as today). It calls `replied(edits.length > 0)` (a `quiet` flag: with an edit left the caller posts no "done" reply, but still tells superseded and later answers); it stays synchronous (accept-carry-verdict.test.js and decided-pickup.test.js call it directly); its accept move adds `editLeft: { edits, step: null }` to the patch only when `edits.length > 0`, and `editsLeft: edits.length` to the event on every accept, 0 included (Planning Decision 3): it is laid on `event || decidedEvent(ASK, verdict, pick)`, so the maintainer's, the label's and the stand-in's events all carry it. After the move, the working copy's removal and its `sayColumns` line, it returns `editLeftSteps(s)` when there are edits, else `acceptedEnd()` as today.
  - `answerForMaintainer(s, cp, standIn)`: before its comment is found or posted, when `cp.askedEdits` is not a list, `edits` is `editsLeftOf(s)` (a throw gives `[]`; the stand-in only answers when `gather`'s own read of the edits succeeded, so a throw here is a read failing between the two) and `put(s, { askedEdits: edits })` records it first; a kill after the put finds the record on the next pass and keeps it. It hands `carryVerdict` `{ ...cp, askedEdits }`.
  - `dropEditLeft(s)` (not exported): `pulls.removeLabel(…, EDIT_LEFT)` (a 404 is off; any other failure is `SetupFault('the label edit-left could not be taken off: …', ASK)`), then `put(s, { editLeft: null })`. Planning Decision 2's one helper for both window answers:
    - `carryChange`, with `inWindow && cp.editLeft`: called right after `accept:approved` comes off (the claim and the reopen stand, so the issue is the engine's while the label goes); the trip-back patch also sets `editLeft: null` and, on every change, `askedEdits: null` (the rebuilt item's question records its own). A refused change (no grant, another run's claim, a failed reopen) returns before it: the label and `editLeft` stay.
    - `carryAnswer`'s take-out, with `inWindow && cp.editLeft`: after `accept:approved` comes off, `pulls.removeLabel(…, READY)` (a failure is `SetupFault('the label ready could not be taken off: …', ASK)`), then `dropEditLeft(s)`, then `cutRevert` handed the checkpoint read again. Read take-out.js's own ordering note first: its `merged` step takes `ready` and `accept:pending` off "while the issue is still closed: an open issue never carries `ready` with no claim, which a v6 queue pull could take". After an edit-left accept the issue is already open and unclaimed, so that order cannot hold: `ready` comes off before `edit-left` does, and the issue is never open with `ready` and neither a claim nor `edit-left` (the door's wait). The take-out's own steps then run unchanged: `merged` finds `ready` and `accept:pending` gone (each DELETE answers 404, read as off), and `unready`'s reopen of an open issue is a PATCH to the state it has (no change). A take-out that asks again (a red, refused or closed revert) asks on an open issue with neither label.
  - `editLeftSteps(s) -> Promise<result>` (not exported): reads the checkpoint on disk and runs, from the step after `cp.editLeft.step`, `labelled` → `reopened` → `released` → `replied`, each recorded with `put(s, { editLeft: { ...cp.editLeft, step } })` before the next starts; returns `acceptedEnd()`. The `reopened` step reads the issue's events first (`pulls.lastClosed(pulls.issueEvents(…))`) and reopens only when the latest `closed` event is the merge's: made by the engine's own login (`pulls.engineMatcher`), or carrying `cp.mergeCommit` (Record correction 7). An issue the maintainer closed by hand between passes is not reopened: the step says so, is recorded, and the release and the reply (text unchanged) still run (Planning Decision 6).
  - `runAccept`: after `if (cp.question) return waitingPass(s, cp, opts);` and before the window: `if (cp.verdict === 'accept' && cp.editLeft && cp.editLeft.step !== 'replied') return editLeftSteps(s);`.
  - The reply's key: `q${cp.asked || 0}-accept-edit-left`, so its marker is `<!-- engine-reply {repoName}#{n} q{asked}-accept-edit-left -->`.

Failure paths of `editLeftSteps` (each is before its step's record, so the next pass starts again at that step; nothing after a failed step runs):

| Call | Failure mode | Next move | Line |
|---|---|---|---|
| `pulls.addLabel(…, LABELS.EDIT_LEFT)` | `{ ok: false }` (a 403, a 5xx) | `throw new SetupFault(…, ASK)`; the issue stays closed and unlabelled; next pass retries | `the label edit-left could not be put on: {detail}` |
| `pulls.issueEvents` (before the reopen) | `GithubError` | propagates as every read's error does; next pass resumes at `labelled` | the read's own error |
| the latest `closed` event | made by another login and carrying no `cp.mergeCommit` (closed by hand), or none | no reopen; record `reopened`; go on to the release and the reply | printed with `s.say`: the issue was closed by hand after the merge, so it is not opened again |
| `pulls.reopenIssue` | `{ ok: false }` | `SetupFault` at `ASK`; next pass resumes at `labelled` | `the issue could not be opened again: {detail}` |
| `claim.releaseClaim` | `{ ok: false }` (another run's claim, a failed read or write) | `SetupFault` at `ASK`; next pass resumes at `reopened`; never recorded as released | `the claim could not be released: {detail}` |
| `claim.releaseClaim` | `{ ok: true, labelFailed }` | go on, record `released` | printed with `s.say`, scrubbed: the claim is released; {labelFailed} |
| `pulls.comments` / the replier's post | `GithubError` / post refused | the read's error propagates, the replier's own `SetupFault` otherwise; next pass resumes at `released` and the marker keeps it to one reply | the replier's `the reply could not be posted: {detail}` |
| any call | `NoCredentialError` | passes through (a credential wait), as everywhere in the engine | — |

- [ ] **Step 1: Write the failing tests**

Append to `tests/bin-lib/engine/accept-edit-left.test.js` (extend its requires with `claim`, `readText`, `fs` and the fixture's `answer`, `writeCp`, `replies`, `decideds`, `isReopen`, `killedAfter`, `isReplyPost`, `ACCEPTED_END`, `runOn`, `sentBacks`, `isClaimWrite`, and `SLUG`, `MACHINE`, `MACHINE_ID` from `./engine-world`):

```js
const claim = require(path.join(LIB, 'engine', 'claim'));
const { readText } = require('../../helpers/read-skill');
const { SLUG, MACHINE, MACHINE_ID } = require('./engine-world');
const fs = require('node:fs');
const { answer, writeCp, replies, decideds, isReopen, killedAfter, isReplyPost, ACCEPTED_END, runOn, sentBacks, isClaimWrite } = require('./accept-fixture');

const ONE = 'Carried out: /answer accept. One edit is left for you; this issue stays open until you close it.';
const MARK = '<!-- engine-reply widgets#7 q1-accept-edit-left -->';
const isEditLeftPost = (x) => x.method === 'POST' && /\/issues\/7\/labels$/.test(x.path) && x.fields['labels[]'] === 'edit-left';
const claimState = (w) => claim.readClaim({ github: w.github, slug: SLUG, number: 7, host: MACHINE, machine: MACHINE_ID, now: () => new Date(w.now) }).state;
// The world's GitHub with only the edit-left label refused: a 403, as GitHub answers a token without the permission.
const refuseEditLeft = (w) => ({ ...w.github, api: (args, call) => (args.includes('labels[]=edit-left') ? { stdout: '', failure: 'http', status: 403, error: 'HTTP 403' } : w.github.api(args, call)) });
// A kill right after the checkpoint write that records `step`: the write lands, then the run dies.
function killAfterStep(t, step) {
  const real = checkpoint.writeCheckpoint;
  const state = { kills: 0 };
  const m = t.mock.method(checkpoint, 'writeCheckpoint', (item, value, now) => {
    const out = real(item, value, now);
    if (state.kills === 0 && value && value.editLeft && value.editLeft.step === step) { state.kills += 1; throw new Error('killed here'); }
    return out;
  });
  state.restore = () => m.mock.restore();
  return state;
}
async function askedWithEdit(t) {
  const got = await toAcceptWithEdit(t);
  await run(got.w);
  answer(got.w, '/answer accept');
  return got;
}

test('AC7.1 AC6.1: after /answer accept the engine posts its one reply; the issue is open, keeps ready, carries edit-left, and no live claim stands on it', async (t) => {
  const { w } = await askedWithEdit(t);
  assert.deepStrictEqual(await run(w), ACCEPTED_END);
  assert.deepStrictEqual(replies(w).map((c) => c.body), [`${ONE}\n${MARK}`]);
  assert.ok(!w.comments.some((c) => c.body.startsWith('Accepted. #7 is done.')), 'no "done" reply beside it');
  const issue = w.issues.get(7);
  assert.strictEqual(issue.state, 'OPEN');
  assert.ok(issue.labels.includes('edit-left') && issue.labels.includes('ready'), issue.labels.join(', '));
  assert.strictEqual(claimState(w), 'absent');
  assert.deepStrictEqual(w.cp().editLeft, { edits: [EDIT_WORDS], step: 'replied' });
  assert.strictEqual(w.cp().verdict, 'accept');
  const d = decideds(w).filter((e) => e.decision === 'accept');
  assert.strictEqual(d.length, 1);
  assert.strictEqual(d[0].editsLeft, 1);
  assert.ok(!JSON.stringify(d[0]).includes(EDIT_WORDS), 'the words are not on the event');
  await run(w); // a pass in the window posts and writes nothing more
  assert.strictEqual(replies(w).length, 1);
  assert.strictEqual(w.writes.filter(isEditLeftPost).length, 1);
});

test('AC3.1: an accept whose recorded edits are two replies that 2 edits are left', async (t) => {
  const { w } = await askedWithEdit(t);
  writeCp(w, { askedEdits: ['add the label docs to #12', 'close #13 as done'] });
  assert.deepStrictEqual(await run(w), ACCEPTED_END);
  assert.deepStrictEqual(replies(w).map((c) => c.body.split('\n')[0]), ['Carried out: /answer accept. 2 edits are left for you; this issue stays open until you close it.']);
  assert.deepStrictEqual(w.cp().editLeft.edits, ['add the label docs to #12', 'close #13 as done']);
});

test('Planning Decision 4: the accept carries out the edits the question showed, not the card as it is at the accept', async (t) => {
  const { w } = await askedWithEdit(t);
  fs.writeFileSync(path.join(w.itemDir, 'handoff-card.txt'), needsCard('close #99 as done'));
  assert.deepStrictEqual(await run(w), ACCEPTED_END);
  assert.deepStrictEqual(w.cp().editLeft.edits, [EDIT_WORDS]);
});

test('Planning Decision 4: a failed read of the edits at ask time carries out no edit-left step: the issue stays closed and the reply is today\'s', async (t) => {
  const { w } = await toAcceptWithEdit(t);
  const m = t.mock.method(checkpoint, 'readAdmit', () => { throw new Error('unreadable'); });
  await run(w);
  m.mock.restore();
  assert.deepStrictEqual(w.cp().askedEdits, []);
  answer(w, '/answer accept');
  assert.deepStrictEqual(await run(w), ACCEPTED_END);
  assert.strictEqual(w.issues.get(7).state, 'CLOSED');
  assert.deepStrictEqual([w.writes.filter(isEditLeftPost).length, w.writes.filter(isReopen).length], [0, 0]);
  assert.deepStrictEqual(replies(w).map((c) => c.body.split('\n')[0]), ['Accepted. #7 is done.']);
  assert.ok(!w.cp().editLeft);
  assert.strictEqual(decideds(w).find((e) => e.decision === 'accept').editsLeft, 0);
});

test('Planning Decision 3: a plain accept\'s decided event carries editsLeft 0', async (t) => {
  const { w } = await toAccept(t);
  await run(w);
  assert.deepStrictEqual(w.cp().askedEdits, []);
  answer(w, '/answer accept');
  assert.deepStrictEqual(await run(w), ACCEPTED_END);
  assert.strictEqual(decideds(w).find((e) => e.decision === 'accept').editsLeft, 0);
  assert.ok(!w.cp().editLeft);
});

test('AC4.3: a failed label add leaves the issue closed, records no step and replies nothing; the next pass labels, reopens, releases and replies once', async (t) => {
  const { w } = await askedWithEdit(t);
  await assert.rejects(run(w, { ctx: { github: refuseEditLeft(w) } }), (err) => err.where && err.where.station === 'accept' && err.where.step === 'ask' && /edit-left could not be put on/.test(err.message));
  assert.strictEqual(w.issues.get(7).state, 'CLOSED');
  assert.ok(!w.issues.get(7).labels.includes('edit-left'));
  assert.deepStrictEqual(w.cp().editLeft, { edits: [EDIT_WORDS], step: null });
  assert.deepStrictEqual([replies(w).length, w.writes.filter(isReopen).length], [0, 0]);
  assert.deepStrictEqual(await run(w), ACCEPTED_END);
  assert.deepStrictEqual([w.issues.get(7).state, w.cp().editLeft.step, replies(w).length], ['OPEN', 'replied', 1]);
  assert.strictEqual(decideds(w).filter((e) => e.decision === 'accept').length, 1, 'the accept is carried out once');
});

test('AC4.1: a kill after the label step: the rerun reopens the issue, releases the claim and replies once', async (t) => {
  const { w } = await askedWithEdit(t);
  const kill = killAfterStep(t, 'labelled');
  await run(w).catch(() => null);
  kill.restore();
  assert.strictEqual(kill.kills, 1, 'the kill happened');
  assert.deepStrictEqual([w.cp().editLeft.step, w.issues.get(7).state], ['labelled', 'CLOSED']);
  assert.deepStrictEqual(await run(w), ACCEPTED_END);
  assert.deepStrictEqual([w.writes.filter(isEditLeftPost).length, w.writes.filter(isReopen).length, replies(w).length], [1, 1, 1]);
  assert.deepStrictEqual([w.cp().editLeft.step, w.issues.get(7).state, claimState(w)], ['replied', 'OPEN', 'absent']);
});

test('AC4.2: a kill after the reopen step: the rerun releases and replies once', async (t) => {
  const { w } = await askedWithEdit(t);
  const kill = killAfterStep(t, 'reopened');
  await run(w).catch(() => null);
  kill.restore();
  assert.strictEqual(kill.kills, 1, 'the kill happened');
  assert.deepStrictEqual([w.cp().editLeft.step, w.issues.get(7).state, replies(w).length], ['reopened', 'OPEN', 0]);
  assert.deepStrictEqual(await run(w), ACCEPTED_END);
  assert.deepStrictEqual([w.writes.filter(isReopen).length, replies(w).length, claimState(w), w.cp().editLeft.step], [1, 1, 'absent', 'replied']);
});

test('a kill right after the label write, before its record: the rerun puts it on again harmlessly and reopens and replies once', async (t) => {
  const { w } = await askedWithEdit(t);
  const k = killedAfter(w, isEditLeftPost);
  await run(w, { ctx: { github: k.github } }).catch(() => null);
  assert.strictEqual(k.state.kills, 1, 'the kill happened');
  assert.strictEqual(w.cp().editLeft.step, null);
  assert.deepStrictEqual(await run(w), ACCEPTED_END);
  assert.deepStrictEqual([w.writes.filter(isReopen).length, replies(w).length], [1, 1]);
});

test('a kill after the reply was posted and before its record: the rerun finds it by its marker and posts no second one', async (t) => {
  const { w } = await askedWithEdit(t);
  const k = killedAfter(w, isReplyPost(ONE));
  await run(w, { ctx: { github: k.github } }).catch(() => null);
  assert.strictEqual(k.state.kills, 1, 'the kill happened');
  assert.strictEqual(w.cp().editLeft.step, 'released');
  assert.deepStrictEqual(await run(w), ACCEPTED_END);
  assert.deepStrictEqual([replies(w).length, w.cp().editLeft.step], [1, 'replied']);
});

test('a claim another run wrote on the reopened issue stops the release step: a fault at accept · ask, nothing replied, the step kept at reopened', async (t) => {
  const { w } = await askedWithEdit(t);
  const kill = killAfterStep(t, 'reopened');
  await run(w).catch(() => null);
  kill.restore();
  const other = claim.claimIssue({ github: w.github, slug: SLUG, number: 7, runId: '2026-12-13T090000-session-7', now: () => new Date(w.now), host: 'other-host', machine: 'other-machine' });
  assert.ok(other.ok, JSON.stringify(other));
  await assert.rejects(run(w), (err) => err.where && err.where.station === 'accept' && err.where.step === 'ask' && /claim could not be released/.test(err.message));
  assert.deepStrictEqual([w.cp().editLeft.step, replies(w).length], ['reopened', 0]);
});

test('Planning Decision 6: an issue the maintainer closed by hand after the label step is not opened again; the release and the reply still run', async (t) => {
  const { w } = await askedWithEdit(t);
  const kill = killAfterStep(t, 'labelled');
  await run(w).catch(() => null);
  kill.restore();
  assert.strictEqual(kill.kills, 1, 'the kill happened');
  // the merge's close, then the maintainer reopened it and closed it again by hand: the latest closed event is his, with no commit
  w.events_.push({ id: ++w.eventIds, event: 'reopened', actor: { login: 'boss', type: 'User' }, created_at: new Date(w.now).toISOString(), number: 7 });
  w.events_.push({ id: ++w.eventIds, event: 'closed', actor: { login: 'boss', type: 'User' }, created_at: new Date(w.now).toISOString(), number: 7 });
  assert.deepStrictEqual(await run(w), ACCEPTED_END);
  assert.strictEqual(w.writes.filter(isReopen).length, 0, 'no reopen');
  assert.strictEqual(w.issues.get(7).state, 'CLOSED');
  assert.deepStrictEqual(replies(w).map((c) => c.body), [`${ONE}\n${MARK}`], 'the reply text is unchanged');
  assert.deepStrictEqual([claimState(w), w.cp().editLeft.step], ['absent', 'replied']);
});

test('Planning Decision 6: a pull request merged by hand closed the issue under the person\'s login with the merge commit: the issue is opened again', async (t) => {
  const got = await toAcceptWithEdit(t);
  const { w } = got;
  const merge = w.events_.filter((e) => e.event === 'closed' && e.number === 7).pop();
  merge.actor = { login: 'boss', type: 'User' };
  await run(w);
  answer(w, '/answer accept');
  assert.deepStrictEqual(await run(w), ACCEPTED_END);
  assert.deepStrictEqual([w.writes.filter(isReopen).length, w.issues.get(7).state], [1, 'OPEN']);
});

test('Planning Decision 2: a window change after an edit-left accept takes edit-left off and clears editLeft once its claim and reopen stand', async (t) => {
  const { w } = await askedWithEdit(t);
  await run(w);
  answer(w, '/answer change handle the empty list too');
  assert.strictEqual((await runOn(w)).end, 'at-build');
  const claimAt = w.writes.findIndex(isClaimWrite);
  const offAt = w.labels.findIndex((l) => l.method === 'DELETE' && l.label === 'edit-left');
  assert.ok(claimAt >= 0 && offAt >= 0, `claim ${claimAt}, label off ${offAt}`);
  assert.ok(!w.issues.get(7).labels.includes('edit-left'));
  assert.deepStrictEqual([w.cp().editLeft ?? null, w.cp().askedEdits ?? null], [null, null]);
  assert.strictEqual(sentBacks(w).length, 1);
});

test('Planning Decision 2: a refused window change (no auto:build grant) leaves edit-left and editLeft as they were', async (t) => {
  const { w } = await askedWithEdit(t);
  await run(w);
  w.issues.get(7).labels = w.issues.get(7).labels.filter((l) => l !== 'auto:build');
  answer(w, '/answer change handle the empty list too');
  await runOn(w);
  assert.ok(w.issues.get(7).labels.includes('edit-left'));
  assert.deepStrictEqual(w.cp().editLeft, { edits: [EDIT_WORDS], step: 'replied' });
  assert.ok(!w.labels.some((l) => l.method === 'DELETE' && l.label === 'edit-left'));
});

test('Planning Decision 2: a window take-out after an edit-left accept takes ready off before edit-left, clears editLeft, then cuts the revert', async (t) => {
  const { w } = await askedWithEdit(t);
  await run(w);
  answer(w, '/answer take-out it broke the empty list');
  await run(w).catch(() => null); // the revert's own steps may wait on CI here; this test reads only what came before them
  const readyAt = w.labels.findIndex((l) => l.method === 'DELETE' && l.label === 'ready');
  const offAt = w.labels.findIndex((l) => l.method === 'DELETE' && l.label === 'edit-left');
  assert.ok(readyAt >= 0 && offAt > readyAt, `ready off (${readyAt}) before edit-left off (${offAt})`);
  const labels = w.issues.get(7).labels;
  assert.ok(!labels.includes('edit-left') && !labels.includes('ready'), labels.join(', '));
  assert.strictEqual(w.cp().editLeft ?? null, null);
  assert.ok(w.cp().takeOut, 'the take-out is cut');
});

test('AC6.1 AC6.2: merge.js still opens its pull request with Closes #{n}.; the reopen in accept.js names "Parts of an order" beside it', () => {
  assert.ok(readText(path.join(LIB, 'engine', 'merge.js')).includes('Closes #${s.number}.\\n\\nOpened by the engine at Merge'), 'the closing line is kept');
  const src = readText(path.join(LIB, 'engine', 'accept.js')).split('\n');
  const start = src.findIndex((l) => /^(async )?function editLeftSteps\(/.test(l));
  assert.ok(start > 0, 'editLeftSteps is defined');
  const at = src.findIndex((l, i) => i > start && l.includes('pulls.reopenIssue('));
  assert.ok(at > start, 'editLeftSteps reopens the issue');
  assert.ok(src.slice(Math.max(start, at - 4), at).some((l) => l.trim().startsWith('//') && l.includes('Parts of an order')), src.slice(at - 4, at + 1).join('\n'));
});
```

Append to `tests/bin-lib/engine/accept-stand-in.test.js` (it has `useSettings`, `standIns`, `FIRST_LINE`; add `toAcceptWithEdit` to its fixture require):

```js
test('AC7.2: when "Clean accepts" gives the accept, its own comment is unchanged and the engine\'s label, reopen, release and reply follow', async (t) => {
  useSettings(t);
  const plain = await toAccept(t);
  await run(plain.w);
  const { w, sha7 } = await toAcceptWithEdit(t);
  assert.deepStrictEqual(await run(w), ACCEPTED_END);
  const body = (world, s7) => standIns(world)[0].body.split(s7).join('<sha>');
  assert.strictEqual(body(w, sha7), body(plain.w, plain.sha7), 'the stand-in comment is today\'s');
  assert.strictEqual(standIns(w)[0].body.split('\n')[0], FIRST_LINE);
  const issue = w.issues.get(7);
  assert.strictEqual(issue.state, 'OPEN');
  assert.ok(issue.labels.includes('edit-left') && issue.labels.includes('ready'), issue.labels.join(', '));
  assert.deepStrictEqual(replies(w).map((c) => c.body.split('\n')[0]), ['Carried out: /answer accept. One edit is left for you; this issue stays open until you close it.']);
  assert.strictEqual(decideds(w).filter((e) => e.by === 'clean-accepts')[0].editsLeft, 1);
  assert.deepStrictEqual(w.cp().askedEdits, [EDIT_WORDS], 'recorded before the comment');
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test tests/bin-lib/engine/accept-edit-left.test.js tests/bin-lib/engine/accept-stand-in.test.js`
Expected: FAIL after Step 1 — after the accept the issue is `CLOSED` with no `edit-left`, the reply is `Accepted. #7 is done.`, `w.cp().editLeft` is `undefined`, a plain accept's event has no `editsLeft`, the window change and take-out leave `edit-left` on, and `editLeftSteps is defined` fails.

- [ ] **Step 3: Implement in `plugin/bin/lib/engine/accept.js`**

`carryVerdict`, `answerForMaintainer`, `dropEditLeft` and its two callers, `carryChange`'s trip-back patch, `runAccept` and the callers' `replied` as given under Interfaces. In `carryAnswer`:

```js
  const replied = (quiet = false) => {
    if (!quiet) reply(`c${c.id}`, parsed.word === 'accept' ? REPLY_ACCEPT.accepted(s.number) : REPLY.carried(parsed.word));
    superseded();
    already();
  };
```

In `waitingPass`'s label path, the same `quiet` parameter around today's `reply(...)` call (same key, same text); `answerForMaintainer`'s `() => {}` stays. Update `carryVerdict`'s comment (the edits read first, the quiet reply, the four steps after the move) and the file header's "a verdict" / "an accept, open" rows (an accept that left an edit first finishes its `editLeft` steps). The steps, in order (the order is the contract; the bodies follow the table above):

```js
async function editLeftSteps(s) {
  if (await stopped(s.signal)) return interruptedEnd(s);
  let cp = checkpoint.readCheckpoint(s.itemDir);
  const done = (step) => cp.editLeft.step !== null && checkpoint.EDIT_LEFT_STEPS.indexOf(cp.editLeft.step) >= checkpoint.EDIT_LEFT_STEPS.indexOf(step);
  const record = (step) => { put(s, { editLeft: { ...cp.editLeft, step } }); cp = checkpoint.readCheckpoint(s.itemDir); };
  if (!done('labelled')) { /* pulls.addLabel(…, EDIT_LEFT); a refusal: SetupFault */ record('labelled'); }
  if (!done('reopened')) {
    // opened again only when the merge closed it: the latest closed event is the engine's own, or carries the merge commit (a hand
    // merge); an issue the maintainer closed by hand between passes stays closed, and the release and the reply still run
    const isMine = pulls.engineMatcher(s.github, s.slug);
    const last = pulls.lastClosed(pulls.issueEvents(s.github, s.slug, s.number));
    const byMerge = last !== null && ((last.actor !== null && isMine(last.actor.login)) || (Boolean(cp.mergeCommit) && last.commitId === cp.mergeCommit));
    // The engine's pull request closed the issue at its merge (merge.js, "Closes #N."). That line stays: "Parts of an order" reads
    // "merged" from a pull request GitHub lists as closing the issue, and the hub and v6 read the close; so the issue is opened again here.
    const opened = byMerge ? pulls.reopenIssue(s.github, s.slug, s.number) : { ok: true };
    /* a refusal: SetupFault; !byMerge: s.say the hand close */ record('reopened');
  }
  if (!done('released')) { /* claim.releaseClaim({ github, slug, number, runId: s.ctx.runId, reason: 'edit-left', now: s.ctx.now, host: s.machine, machine: s.machineId }) */ record('released'); }
  if (!done('replied')) { /* replier(s, pulls.comments(…), engineOf(…), ASK)(`q${cp.asked || 0}-accept-edit-left`, REPLY.editsLeft(cp.editLeft.edits.length)) */ record('replied'); }
  sayColumns(s, `${'accept'.padEnd(21)}${counted(cp.editLeft.edits.length, 'edit')} left for you: the issue is open again, labelled ${EDIT_LEFT}`);
  return acceptedEnd();
}
```

The new state's `drive` predicates (engine-crash-and-signal-tests): `editLeft` is written only beside `verdict: 'accept'` and `afterAccept`, with `question: null`; `drive`'s `cp.question` at Build try 0 (`finishDecided`) is not met, and `lateAnswers` is skipped while `afterAccept` is set (`run-item.js`: `if (cp.lastAnswer && !cp.question && !cp.afterAccept)`). Check both with `git grep -n "finishDecided\|lateAnswers" -- plugin/bin/lib/engine/run-item.js` before writing; a window `change` or `take-out` clears `verdict`/`afterAccept` and (`dropEditLeft`) `editLeft`, so `runAccept`'s `editLeft` line no longer fires for it. `runAccept` routes to `editLeftSteps` before the window is read, so a window answer is only carried out once the four steps are recorded.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `node --test tests/bin-lib/engine/accept-edit-left.test.js tests/bin-lib/engine/accept-stand-in.test.js tests/bin-lib/engine/accept.test.js tests/bin-lib/engine/accept-window.test.js tests/bin-lib/engine/accept-carry-verdict.test.js tests/bin-lib/engine/accept-take-out.test.js tests/bin-lib/engine/accept-keep-streams.test.js tests/bin-lib/engine/answer-read-engine.test.js tests/bin-lib/engine/decided-pickup.test.js tests/bin-lib/engine/call-permissions.test.js`
Expected: PASS — the existing accept suites carry no edit, so their replies and moves are unchanged and their accept events gain only `editsLeft: 0` (no test deep-compares a whole accept `decided` event; the shapes validator accepts 0).

- [ ] **Step 5: Commit**

```bash
git add plugin/bin/lib/engine/accept.js tests/bin-lib/engine/accept-edit-left.test.js tests/bin-lib/engine/accept-stand-in.test.js
git commit -m "Keep an accepted issue open for its edit left — label, reopen, release and reply, each recorded before the next"
```


### Task 6: "yours to do" in `engine status`

**Role:** integration
**Review risk:** high — the fallback chain of words behind engineLabelState, and who may put an issue on the list

**Files:**
- Modify: `plugin/bin/lib/engine/status.js`
- Test: `tests/bin-lib/engine/status.test.js`
- Test: `tests/ready-gate-callers-conformance.test.js`

**Interfaces:**
- Consumes: `engineLabelState`, `LABELS.EDIT_LEFT` (Task 1); `leftForYouOf` (Task 4); the `editLeft` checkpoint key (Task 3); existing `issues.listOpenIssues`, `pulls.issueEvents`, `pulls.comments`, `pulls.engineMatcher`, `accept.ageText`.
- Produces: after each repository's `not with the engine · {repo}` block, `statusLines` prints `''`, `'yours to do · none of these is a question'`, then one row per open issue of that repository whose `edit-left` counts by `engineLabelState` (issue number order), or `'  an edit left at Accept                     none'`. A row is `'  an edit left at Accept'.padEnd(COUNT_LEAD.length)` (45 characters) followed by `#{n}  {words} · open {ageText(now - at)}`, where `{words}` are the item's kept checkpoint's `editLeft.edits` joined with `'; '`, else the words `leftForYouOf` finds in the newest engine comment on the issue that holds Left-for-you lines, else `its words were not kept`, cut with `collapse(…, 200)`; the age part is left out when `at` does not read. A read that fails (`GithubError`, `NoCredentialError`) makes the section `  (could not be read: {message cut at 200})` and the code 1; anything else propagates. A list that stopped at its cap adds today's `MORE_LINE`. No repository with no token is read. The section is printed whatever the setting line says.

- [ ] **Step 1: Write the failing tests**

In `tests/bin-lib/engine/status.test.js`, update the pin of 'the working, waiting-for-tokens and waiting-for-you sections show each item at its step': take main's current `r.sections` list and append this part's three lines after its last line (today, after the session lane's `none` count line):

```js
    '', 'yours to do · none of these is a question', '  an edit left at Accept                     none',
```

Then append:

```js
const pulls = require(path.join(LIB, 'engine', 'pulls'));
const YOURS = 'yours to do · none of these is a question';
const EDIT_LEAD = '  an edit left at Accept                     ';
const yoursOf = (lines) => { const i = lines.indexOf(YOURS); if (i < 0) return null; const end = lines.indexOf('', i); return lines.slice(i, end < 0 ? undefined : end); };
const DAY = 24 * 60 * 60 * 1000;
// Issue n open, ready and granted, carrying edit-left, with one labeled row for it by the given login, the given number of days ago.
function editLeftIssue(w, n, { login = 'engine-bot', days = 2 } = {}) {
  if (!w.issues.has(n)) w.issues.set(n, goodIssue({ number: n, title: `Thing ${n}` }));
  w.issues.get(n).labels = [...w.issues.get(n).labels, 'edit-left'];
  w.events_.push({ id: ++w.eventIds, number: n, event: 'labeled', label: { name: 'edit-left' }, actor: { login, type: login === 'engine-bot' ? 'Bot' : 'User' }, created_at: new Date(w.now - days * DAY).toISOString() });
}
const acceptComment = (w, n, words) => w.comments.push({ number: n, id: ++w.commentIds, login: 'engine-bot', type: 'Bot', body: ['Built by the engine and already on main: pull request #50, merged as abc1234', ...words.map((x) => `Left for you, which no worker may do: ${x} (an edit on GitHub).`), `<!-- engine-accept widgets#${n} q1 -->`].join('\n') });

test('AC10.1: engine status prints the yours-to-do section: an issue whose edit-left the engine put on, its words from the acceptance comment and its age', (t) => {
  const w = world(t);
  paths_add(w);
  assert.strictEqual(pulls.engineMatcher(w.github, SLUG)('engine-bot'), true, 'the world knows the engine by this login');
  editLeftIssue(w, 12);
  acceptComment(w, 12, ['mark the digest entry #1426 as done by this item']);
  const r = ask(w);
  assert.deepStrictEqual(yoursOf(r.lines), [YOURS, `${EDIT_LEAD}#12  mark the digest entry #1426 as done by this item · open 2 days`]);
  assert.strictEqual(r.code, 0);
  // the door has it wait, so the session lane's count does not hold it
  assert.ok(!blockOf(r.lines, SLUG).some((l) => l.includes('#12')));
});

test('AC10.1: while the folder is kept the words come from the checkpoint\'s editLeft.edits', async (t) => {
  const w = world(t);
  await killMidBuild(w, 7);
  const cp = w.cp();
  checkpoint.writeCheckpoint(w.itemDir, { ...cp, worker: null, engine: null, ...WINDOWED, editLeft: { edits: ['close #13 as done', 'label #14 docs'], step: 'replied' } }, now(w));
  editLeftIssue(w, 7);
  assert.deepStrictEqual(yoursOf(ask(w).lines), [YOURS, `${EDIT_LEAD}#7  close #13 as done; label #14 docs · open 2 days`]);
});

test('AC10.2: with no such issue the row reads none, whatever the setting line says', (t) => {
  for (const policy of [null, 'engine-takes-small: on\nengine-takes-wider: on\n']) {
    const w = world(t);
    paths_add(w);
    if (policy) w.files.set('.claude-tweaks/policy.yml', { text: policy, sha7: 'abcdef0' });
    assert.deepStrictEqual(yoursOf(ask(w).lines), [YOURS, `${EDIT_LEAD}none`], String(policy));
  }
});

test('AC11.1: closing the issue by hand removes it from yours to do on the next engine status', (t) => {
  const w = world(t);
  paths_add(w);
  editLeftIssue(w, 12);
  acceptComment(w, 12, ['close #13 as done']);
  assert.deepStrictEqual(yoursOf(ask(w).lines), [YOURS, `${EDIT_LEAD}#12  close #13 as done · open 2 days`]);
  w.issues.get(12).state = 'CLOSED';
  assert.deepStrictEqual(yoursOf(ask(w).lines), [YOURS, `${EDIT_LEAD}none`]);
});

test('an edit-left a person put on is not listed: nobody parks an item by hand', (t) => {
  const w = world(t);
  paths_add(w);
  editLeftIssue(w, 12, { login: 'boss' });
  assert.deepStrictEqual(yoursOf(ask(w).lines), [YOURS, `${EDIT_LEAD}none`]);
});

test('an issue with no kept checkpoint and no Left-for-you line (a stand-in accept after its window) says its words were not kept', (t) => {
  const w = world(t);
  paths_add(w);
  editLeftIssue(w, 12, { days: 3 });
  assert.deepStrictEqual(yoursOf(ask(w).lines), [YOURS, `${EDIT_LEAD}#12  its words were not kept · open 3 days`]);
});

test('a label-events read that fails says could not be read in the section and the code is 1; another repository\'s section still prints', (t) => {
  const w = world(t);
  const repos = require(path.join(LIB, 'engine', 'paths'));
  repos.addRepository(w.dir, SLUG);
  repos.addRepository(w.dir, 'acme/gadgets');
  editLeftIssue(w, 12);
  const f = fake(w);
  const empty = { stdout: JSON.stringify({ data: { repository: { issues: { totalCount: 0, pageInfo: { hasNextPage: false, endCursor: null }, nodes: [] } } } }), failure: null, status: null };
  const github = { ...f.github, api: (args, call) => {
    if (/\/issues\/12\/events$/.test(String(args[0]))) return { stdout: null, failure: 'network-failure', status: null, error: 'boom' };
    if (args[0] === 'graphql' && args.includes('name=gadgets')) return empty;
    return f.github.api(args, call);
  } };
  const r = ask(w, { github });
  assert.strictEqual(r.code, 1);
  const split = r.lines.indexOf('not with the engine · acme/gadgets');
  const rows = yoursOf(r.lines.slice(0, split));
  assert.strictEqual(rows.length, 2);
  assert.ok(rows[1].startsWith('  (could not be read: events of acme/widgets#12'), rows[1]);
  assert.deepStrictEqual(yoursOf(r.lines.slice(split)), [YOURS, `${EDIT_LEAD}none`]);
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test tests/bin-lib/engine/status.test.js`
Expected: FAIL — `yoursOf(...)` is `null` (no such section), and the updated pin's three appended lines are missing.

- [ ] **Step 3: Implement in `plugin/bin/lib/engine/status.js`**

- Require `pulls` (`./pulls`), `{ engineLabelState }` (`./admin-labels`), and `leftForYouOf` beside `pendingAccepts, ageText` from `./accept`.
- Constants: `YOURS_TITLE = 'yours to do · none of these is a question'`, `EDIT_LEAD = '  an edit left at Accept'.padEnd(COUNT_LEAD.length)`, `WORDS_NOT_KEPT = 'its words were not kept'`.
- `yoursRows({ github, repos, now, checkpoints }) -> Array<{ repo, rows: string[], more } | { repo, error }>`: per repository, `issues.listOpenIssues(github, repo, { labels: [LABELS.EDIT_LEFT], limit: FETCH_LIMIT })` (no `.includes(` of the label: the list asks for it, the history decides), one `const isMine = pulls.engineMatcher(github, repo)` before the loop, then per issue in number order `engineLabelState(pulls.issueEvents(github, repo, n), LABELS.EDIT_LEFT, isMine)`; skip it unless `on`; the words as specified under Interfaces: the checkpoint is the one of `checkpoints` whose `item` is `{repo}#{n}`, and the comments are read only when it holds no `editLeft`, only the engine's own (`isMine(c.login)`), newest first; the same `READ_FAULTS` catch as `doorRows`.
- `statusLines`: compute `yoursRows` over `readable` with `cps` beside `doorBlocks`; set `code = 1` when a block has an `error`; in the loop that pushes each repository's door block, push right after it `''`, `YOURS_TITLE` and its rows (or `EDIT_LEAD + 'none'`, or the could-not-be-read line, then `MORE_LINE` when `more`).
- Add a line to the file's header: "yours to do" lists the open issues whose `edit-left` the engine put on (#7019), read from GitHub whatever the setting says.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `node --test tests/bin-lib/engine/status.test.js tests/ready-gate-callers-conformance.test.js tests/bin-lib/engine/grant-reads.test.js tests/bin-lib/engine/call-permissions.test.js tests/bin-lib/engine/engine-cli.test.js`
Expected: PASS — status.js already has its `READY_PATH_ROSTER` row and gains no new `LABELS.READY` text; grant-reads finds no presence read of `EDIT_LEFT`; call-permissions finds no new unnamed call and no hand comparison with the engine's login.

- [ ] **Step 5: Commit**

```bash
git add plugin/bin/lib/engine/status.js tests/bin-lib/engine/status.test.js
git commit -m "Show yours to do in engine status — each open issue the engine left an edit on, with its words and age"
```

## Before the merge

- [ ] Bring the branch up to date with main. For every shared listing this part touched (`REFUSED_REASONS` in shapes.js and its pin in shapes.test.js, `door.REASONS` and `REASON_WORDS`, the doc's `Refused reasons:` line, the status pin updated in Task 6, `GRANT_TOKEN`), keep main's values and this part's additions, in the order of the marks table; a sibling's door reason keeps its own place.
- [ ] Run the tree-walking scans and the touched suites once more after the update: `node --test tests/bin-lib/engine/grant-reads.test.js tests/ready-gate-callers-conformance.test.js tests/bin-lib/engine/call-permissions.test.js tests/bin-lib/engine/engine-files-doc.test.js tests/bin-lib/engine/shapes.test.js tests/bin-lib/engine/release-compat.test.js tests/bin-lib/engine/door.test.js tests/bin-lib/engine/status.test.js tests/bin-lib/engine/accept-edit-left.test.js`. The whole-suite verdict comes from the pull request's CI.
