---
files:
  - plugin/bin/lib/engine/settings.js
  - plugin/bin/lib/engine/deputy.js
  - plugin/bin/lib/engine/holds.js
  - plugin/bin/lib/engine/answers.js
  - plugin/bin/lib/engine/report.js
  - plugin/bin/lib/engine/question.js
---

# Preview the Deputy With Drafts

**Persona:** the maintainer, an admin of a repository the engine works in, who has not yet let the deputy answer for him and wants to see what it would answer before he does. He works from the GitHub issue pages and the engine report, not the terminal.
**Goal:** switch the deputy to `drafts`, read what it would answer on real holds, send, edit or ignore each draft, and read the tally of what he did with the drafts and what became of the items, as evidence for moving the deputy to `answers`.
**Entry point:** the repository's "Engine settings" issue, whose body lists `/set deputy drafts rule 1` beside `/set deputy on rule 1`.
**Success state:** a hold of one of the deputy's four kinds is asked as a question that carries the deputy's suggested answer, and nothing is carried out until he answers; his answer is recorded as sent as written, edited or not used; `engine report` prints the two drafts lines that say how many of each and what became of the sent ones.

## Steps

### 1. Switch the deputy to drafts
- **URL:** the Engine settings issue
- **Action:** read the line `/set deputy drafts rule 1` with its words `the engine writes its answer into the question; you send it`, then post `/set deputy drafts rule 1` as a comment.
- **Should feel:** safe to try: the line says the engine only writes, and the sending stays his.
- **Should understand:**
  - `/set deputy on rule 1` keeps its meaning (`the engine answers a question for you, by rule 1`); `drafts` is the level between off and on. The rule is the same rule 1: the same four kinds of hold, the same answers, the same limits.
  - Under the `drafts` line the text says `To move from answers to drafts while an older engine still runs here, post /set deputy off first.` An engine older than this one cannot read `drafts` and keeps the line before it in force, so an earlier `on` line would keep answering there.
  - The points line reads `at most {x} points of drafts and answers a day for each machine (0 to 10, three decimals)`: drafts and answers share the one limit.
  - Only an admin's line counts. Another commenter's `drafts` line changes nothing and gets one reply.
  - The published `set` event reads `drafts rule 1`. A repository already on `on rule 1` stays at answers, and no new event is published for it.
  - A form the engine cannot read (`/set deputy drafts`, `/set deputy drafts rule 0`, `/set deputy drafts rule 1 now`) changes nothing; the reply names the form `drafts rule {n}`.
- **Red flags:**
  - A hold answered by the deputy after `drafts` was set.
  - A `drafts` line from a non-admin taken.
  - A repository on `on rule 1` changed by the upgrade.

### 2. Read a draft in a held item's question
- **URL:** the held item's issue
- **Action:** read the question the engine posted for a hold. It holds the lines `The deputy (a model) suggests: {answer}`, for a change `Its note: "{note}"`, and `It quotes: "{line}"` once per quoted line, then the reason line `It came to you because the deputy drafted an answer; sending it is yours`.
- **Should feel:** a suggestion beside the evidence, not a decision: he can see what it would say and why before he does anything.
- **Should understand:**
  - A draft exists only where rule 1 would have answered: a change with a note, or a run-again with no note. Every quote is a line the engine found in what it showed the deputy.
  - The note is one line, with mentions and references stripped, so the question pings nobody and links nothing.
  - Where the deputy would have passed, or is off, over its points, or has nothing to quote, the question is asked as at `answers`, with the usual reason.
  - Nothing was carried out: no answer comment by the deputy, no trip, no run-again.
  - The item is not marked as answered by the deputy, so acceptance is asked as if he had typed the answer.
- **Red flags:**
  - A `drafts` question that already ran a trip or a run-again.
  - A draft quoting a line the engine never showed.
  - A drafted item marked as needing reading at its acceptance.

### 3. Send the draft, edit it, or answer otherwise
- **URL:** a new comment on the held item's issue
- **Action:** post `/answer change {note}` with the note as written (or `/answer run-again` for a run-again draft), or post it with the note edited, or post another answer the question offers.
- **Should feel:** the same as any answer he gives: one comment, read by the engine as his.
- **Should understand:**
  - The answer is his in every respect: `decided` with `by: 'maintainer'`, and the trip it starts is his own, not counted as the deputy's.
  - The engine compares the answer with the draft: the same word and the same note (white space collapsed, ends trimmed) is `as-written`; the same word with another note is `edited`; any other word is `not-used`. The event carries it as `draftUse`. A note copied from the rendered issue that differs in bytes reads as `edited`.
  - If the grant is taken off before he answers, the `stopped` event carries `draftUse: 'not-used'`.
  - An answer from a commenter who is not an admin is not carried out and not classified.
- **Red flags:**
  - A `decided` event by `deputy` for a draft.
  - A sent-as-written answer recorded as `edited`, or the reverse.
  - An answer to an earlier question of the item classified as this draft's.

### 4. The draft uses the item's one deputy call
- **URL:** the item's issue, and `events.jsonl`
- **Action:** wait for the item's next hold (or a new grant) and read its question and its `held` event.
- **Should feel:** predictable: one call, one draft, and no second suggestion arriving after he has answered.
- **Should understand:**
  - A draft counts as the deputy's one answer for the item, across admissions: a later hold's `deputy` object says `not-called` with cause `already-answered`.
  - An item the deputy answered at `answers` earns no draft; an item drafted for earns no answer after a move to `answers`.
  - A pass does not use the call: a later, different hold is called again.
  - A restart between the call and the posted question posts the same draft with no second call and no extra points.
  - Each `deputy` object that read the day carries `day: { date, used, limit }`: the UTC date, the points used before that call, and the limit in force.
- **Red flags:**
  - A second draft for the same item.
  - Points counted twice after a restart.
  - A draft after the deputy answered the item at `answers`.

### 5. Read the drafts lines in engine report
- **URL:** the engine report, at the terminal on the engine's machine
- **Action:** read the two lines `drafts: {n} · sent as written {a} · edited {b} · not used {c} · waiting {w}` and `of the {a+b} sent: {x} merged · {y} held again · {z} stopped · {o} open`.
- **Should feel:** an honest tally: the sent drafts are never shown without the unused and waiting ones beside them.
- **Should understand:**
  - Both lines cover every event the file holds for the repository, not the report's period. With no draft neither line prints.
  - `merged` means the item landed on main, not that he accepted it. An item held again and merged later counts as held again; a sent draft whose outcome is not yet written is `open`.
  - It shows what he did with the drafts he was shown and what happened next. It does not show whether a note was right, nor what a draft he did not send would have done.
  - When the tally shows he sends most drafts as written and the items merge, that is the evidence for `/set deputy on rule 1` (journey `let-the-deputy-steer-a-held-item-6815`).
- **Red flags:**
  - A draft counted in both `as written` and `not used`.
  - The lines printed for a repository with no draft.
  - A sent draft with two outcomes.

## Origin
- Created during the build of #6956 (run `2026-12-11T081140-spec-6956`): the deputy's `drafts` level, the draft in the held question, `draftUse` and `draftOutcome`, and the report's drafts lines.
