---
files:
  - plugin/bin/lib/engine/end.js
  - plugin/bin/lib/engine/pulls.js
  - plugin/bin/lib/engine/holds.js
  - plugin/bin/lib/engine/workspace.js
  - tests/bin-lib/engine/end.test.js
---

# Pick Up a Stopped Item From Its Issue

**Persona:** the next owner of an item the engine stopped: the maintainer at the GitHub issue page on a phone or browser, or a Claude Code session they point at the issue to finish the work. The worker that built it met something it may not do, wrote so in its handoff card's `Open:` line, and the maintainer answered `/answer stop` (or took `auto:build` off) so that a person or a session could finish it.
**Goal:** know, from the issue alone, what the last worker did, what it decided and what it left open, without access to the engine's machine.
**Entry point:** the item's issue, after the engine's closing comment `The engine has stopped this item: …`.
**Success state:** one comment of the engine's on the issue carries the last card a worker handed on, line by line, ending in `<!-- engine-card {repo}#{n} -->`; the next owner starts from its `Open:` line, and a second stop of the same issue leaves the same comment holding the newer card.

## Steps

### 1. Stop the item — `/answer stop` on the issue, or `auto:build` taken off
- **URL:** the item's GitHub issue
- **Action:** the **maintainer** posts `/answer stop` on the held item's question (or takes `auto:build` off with admin rights). The engine ends the item without a merge (`merge-an-item-and-answer-its-question-6386.md`, step 5).
- **Should feel:** like handing the item on, not throwing the worker's work away.
- **Should understand:** the closing comment comes first; the card comment follows once the engine has kept the unpushed work and the card on its machine.
- **Red flags:** the card comment posted on an issue another run has claimed since (a superseded end must post nothing).

### 2. Read the card on the issue — the engine's card comment
- **URL:** the item's GitHub issue, the engine's comment after the closing comment
- **Action:** the **next owner** reads the comment: its first line `The last card a worker handed on before this item was stopped (the worker's own words, not checked by the engine):`, then the card's lines (`CARD {n}`, `Item:`, `Did:`, `Changed:`, `Decided:`, `For the next step:`, `Open:`, a `Needs:` line when the worker wrote one, `STATUS:`), then the marker line.
- **Should feel:** like reading a colleague's handover note, clearly marked as the worker's own words and not the engine's verdict.
- **Should understand:** the text is neutralized. A `Fixes #12` or `closes owner/repo#3` in the card links and closes nothing, an `@name` notifies no one, a link or image renders as plain text, a secret reads `[redacted]` (a line the credential screen still flags reads `(text withheld: credential-shaped)` whole), and a path of the engine's machine reads `~/…` (one inside the engine's folder reads `<engine folder>/…`). A `/answer` or `/set` line in the card does nothing: the engine never reads its own comments as answers or settings.
- **Red flags:** a live issue link, a notification sent to someone named in the card, a token in the comment, or a card line that opens a code fence and swallows the marker.

### 3. Finish the item — a person or a session works from the `Open:` line
- **URL:** the item's branch (kept, named in the closing comment; a medium item's `stop` removes it, and the closing comment says `Its branch {branch} was removed.`, #7023) and the issue
- **Action:** the **next owner** (or a **Claude Code session** they start on the issue) picks up from the card's `Open:` line, and its `Needs:` line when it has one (what the item needs that the engine's working copy did not let the worker do, in the worker's own words, #7016), and the kept branch, when there is one; the unpushed work, when there was any, is on the engine's machine in `kept-streams/` (with a medium item's task streams, which hold what each task did: only the last worker's card reaches the issue).
- **Should feel:** like resuming, not restarting: the decisions the worker took are on the page.
- **Should understand:** the card is the last one a worker of this admission handed on; its age is not checked. A worker stopped before it wrote a card leaves the earlier card, or none, and with none no card comment is posted.
- **Red flags:** a card comment holding a card from an earlier admission presented as the newest (only the folder's card at the stop is posted).

### 4. Stop it again later — the same comment, edited
- **URL:** the item's GitHub issue after a second admission and a second stop
- **Action:** the item is admitted again, a new worker hands on a new card, and the item is stopped again. The engine finds its own comment whose last line is the marker and edits it to hold the new card.
- **Should feel:** tidy: one card comment per issue, always the newest.
- **Should understand:** when GitHub refuses the edit, the engine posts a new card comment and its line says `the worker's card could not be edited in place on the issue (…); a new comment is posted instead`; a comment with the marker that someone else wrote is never edited. When the comment cannot be read or posted at all, the engine's line names the kept folder that holds the card, and the end still releases the claim and removes the item's folder. The folder is the part of that line to act on, so it is kept whole: when the line cannot hold both, GitHub's refusal detail is shortened first, down to `...`, and only a folder too long for the line on its own is cut.
- **Red flags:** two card comments with no line explaining the second, an edit of a comment another account wrote, a stop that keeps the claim because the card could not be posted, or a could-not-be-posted line whose kept folder is cut while the refusal detail is shown whole.

## Origin
- Created during the build of #6955 (run `2026-12-11T081512-spec-6955`), part of the order "One-click answering from the hub": an end without a merge posts the worker's card on the issue as one engine comment, edited in place on a later stop.
- Steps 1-4 built in this session.
- Related specs: #6898 (keeps the card and unpushed work on the engine's machine), #6386 (the end without a merge).
- Updated during the build of #6988 (run `2026-12-12T095807-spec-6988`): step 4's could-not-be-posted line keeps the kept folder whole and shortens the refusal detail first.
- Updated at wrap-up of #7016 (run `2026-12-12T194326-spec-7016`): steps 2 and 3 name the card's optional `Needs:` line, which the card comment carries like any other line.
