---
files:
  - plugin/bin/lib/engine/about.js
  - plugin/bin/lib/engine/holds.js
  - plugin/bin/lib/engine/item-state.js
  - plugin/bin/lib/engine/accept.js
  - plugin/bin/lib/engine/take-out.js
  - plugin/bin/lib/engine/shapes.js
  - plugin/bin/lib/engine/word.js
  - plugin/engine/examples/events.jsonl
  - docs/engine-files.md
  - tests/bin-lib/engine/about.test.js
  - tests/bin-lib/engine/holds.test.js
---

# Answer a Held Question From the Worker's Own Account

**Persona:** the maintainer of a repository the engine works in, reading the issue of a held item on a phone between meetings. They have not opened the pull request or the item's folder, and would rather not.
**Goal:** answer the engine's question from what the question itself says: what the worker did, what it decided, what it left open, its status and, on a gap, its own suggested reading. A reader of the events file (the hub) has the same words beside the question block.
**Entry point:** a question comment the engine posted on the issue (`Held at {Station} · {repo} #{N} · {title}`), or a `held` event in the engine folder's `events.jsonl`.
**Success state:** the maintainer answers with one `/answer …` line without opening the pull request, the diff or the card; the hub draws the same account from the event's `about` object.

## Steps

### 1. Read the worker's account in the hold's question
- **URL:** the issue's question comment, after `Checked by code: …` (and the reviewer's reading, when there is one), before `The rule for this kind of hold: …`
- **Action:** read the passage `What the worker left (its own words, not checked):` and its lines `  Did: …`, `  Decided: …`, `  Open: …`, `  Status: …`; on a gap hold the passage ends `  The worker's reading: …`, the worker's whole suggested reading (not the 200-character cut in the found lines).
- **Should feel:** enough to decide on. The worker's words sit apart from the engine's own rule and answers, labelled as the worker's and as not checked.
- **Should understand:**
  - Each line is the worker's text made one line, with every issue reference, closing keyword, mention, comment opener and markdown link neutralized, so the comment links, closes and notifies nothing; a path of this machine reads `<engine folder>/…`.
  - `The worker left no card.` means the item's folder holds no card, or, on a Build hold for `no-valid-card`, that the card in the folder is the one the tries started from, not one a try left; `The worker's card could not be read.` means a card exists but reading it failed. The two are different facts.
  - A card line that reads like an instruction (`/answer merge`, a rule line, an engine marker) is only ever text inside its labelled line: the answers and the rule are the engine's own and unchanged.
- **Red flags:**
  - The question's rule line, answer lines or marker differing from those of the same hold with a plain card.
  - A worker's line that links an issue, closes one, or mentions an account.
  - The reading cut at 200 characters in the passage.

### 2. Read the worker's Open and Status on the acceptance question
- **URL:** the acceptance question on the merged item's issue, directly after its `What changed:` line
- **Action:** read `Left open, in the worker's words: "…"` and `The worker's status: …`; each is absent when the card has no such text.
- **Should feel:** a last look at what the worker itself did not finish, beside what changed, before `accept`, `change` or `take-out`.
- **Should understand:**
  - Every line the acceptance question carried before is still there, in the same order.
  - The stand-in's comment (Clean accepts) does not carry these two lines.
- **Red flags:**
  - The Open line linking an issue or mentioning an account.
  - Any other line of the acceptance question moving or changing.

### 3. Read the same account on the event (the hub's side)
- **URL:** a `held` event in `events.jsonl` from an engine whose newest `word` lists `questions-carry-card`
- **Action:** read `about`: `title` (the issue's title at admission, one line, at most 256 characters), `card` (`did`, `decided`, `open`, `status` as written, line breaks kept, or `null` when the worker left no card, including a `no-valid-card` Build hold whose folder still holds the card the tries started from), and when present `reading` (a gap hold's reading, at most 2,000 characters) or `reviewerNote` and `openNotes` (an acceptance's open review notes and their count).
- **Should feel:** the same words as the comment, only not neutralized: the hub draws them as text.
- **Should understand:**
  - `about` is beside the `question` block, never inside it, and on no wire allow-list: it stays on the node.
  - An event with no `about` is from an engine that does not know this part, one whose line would have passed 60,000 bytes, or one whose card could not be read: draw today's card.
  - `openNotes` can be larger than the lines of `reviewerNote` when the notes were cut to fit 2,000 characters.
  - Every `held` event carries it: a hold's, the acceptance question's, and the take-out's second question's (title and card).
- **Red flags:**
  - `about` inside the question block, or an empty `reading` or `reviewerNote` string.
  - A path of this machine in any `about` text.
  - An event line over 60,000 bytes.

## Origin

- Created during the build of #6954 (run `2026-12-11T080715-spec-6954`), part of the order "One-click answering from the hub": held questions and `held` events carry the worker's card and the item's title.
