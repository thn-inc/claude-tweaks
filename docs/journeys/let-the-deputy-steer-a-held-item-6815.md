---
files:
  - plugin/bin/lib/engine/deputy.js
  - plugin/bin/lib/engine/deputy-day.js
  - plugin/bin/lib/engine/item-state.js
  - plugin/bin/lib/engine/answers.js
  - plugin/bin/lib/engine/accept.js
  - plugin/bin/lib/engine/settings.js
  - plugin/bin/lib/engine/report.js
  - plugin/bin/lib/engine/measure.js
  - plugin/engine/deputy.md
  - tests/bin-lib/engine/deputy.test.js
  - tests/bin-lib/engine/deputy-day.test.js
  - tests/bin-lib/engine/stand-in-rule.test.js
---

# Let the Deputy Steer a Held Item

**Persona:** the maintainer of a repository the engine works in, who answers most holds on the way to Merge with the same two moves (build it again with a note, or run Test or CI again) and would rather the engine made those moves when the cause is plain. He works from the GitHub issue pages and the engine report, not the terminal.
**Goal:** hand the narrow holds to the deputy, a model the engine calls once per hold, keep a daily points limit on it, see every answer and every pass, and stop an item whose answer he disagrees with.
**Entry point:** the repository's "Engine settings" issue, whose body lists `/set deputy on rule 1` and prints the paragraph `Rule 1 of the deputy: …`.
**Success state:** a hold the deputy may answer ends with one comment, `Answered for you · {repo} #{n} · by the deputy (a model)`, and the engine carries the answer out with no question asked; every other hold is asked as before and says why the deputy did not answer; no item the deputy answered is accepted without reading; the engine report's "deputy · last 7 days" block shows what it answered, passed on and spent.

## Steps

### 1. Read rule 1 and switch the deputy on
- **URL:** the Engine settings issue
- **Action:** read the paragraph `Rule 1 of the deputy: where Test or CI failed three times or no CI run started it answers "run again"; where two tries ended at a ceiling or without a valid card it answers "change" with a note. …`, then post `/set deputy on rule 1` (and, if wanted, `/set deputy points {x}`).
- **Should feel:** like handing over two narrow moves, not a judgement call. The paragraph says what it may answer, and that it never merges, accepts, takes out or stops.
- **Should understand:**
  - The deputy starts off in every repository. Only an admin's newest, unedited line counts (the settings issue's own rules).
  - The limit is points a day for each engine machine (default 0.10), counted in UTC days. It gates the start of a call: a trip already started runs on, so one day can go a little over.
  - `/set deputy drafts rule 1` is the level between off and on: the engine writes the deputy's answer into the question and he sends it, under the same rule and the same points limit (journey `preview-the-deputy-with-drafts-6956`).
  - Switching it on answers nothing that already waits: a question already asked stays the maintainer's.
- **Red flags:**
  - A hold answered before any `on rule` line was taken.
  - A question that was already asked answered after the switch.

### 2. A hold with a plain cause is answered for you
- **URL:** the held item's issue
- **Action:** none. On the way to Merge the engine reaches a hold of one of four kinds and calls the deputy once instead of asking.
  - Two tries ended at a ceiling, or without a valid card: the deputy may answer "change", with a note for the next Build visit.
  - Test or CI failed three times, or no CI run started: the deputy may answer "run again", once, with no change.
- **Should feel:** quiet and complete: one comment instead of a question and a reply, and the item moves on.
- **Should understand:**
  - The comment's lines: `Answered for you · {repo} #{n} · by the deputy (a model)`, `Held at {Station}: {title}`, `Answer: change. Its note: "…"` or `Answer: run-again.`, `Its reason: "…"`, `Its acceptance comes to you.` and how to stop the item.
  - The note and the reason are the model's words. The engine strips mentions and references from them, so the comment pings nobody and links nothing.
  - The deputy must quote, line for line, the cause from what the engine showed it, and at least one quote must come from the source its kind names (the worker's card for a change, the failing output or the found lines for a run again). The engine checks every quote in code.
  - The engine records its decision first, then the comment, then carries the answer out, then writes one `decided` event with `by: 'deputy'`, the hold, the rule, the note, the reason, the points and the comment's id. A crash at any point goes on from the step it reached and never answers twice.
  - It answers one hold per item. Every later hold of that item comes to the maintainer, and so does a "run again" the engine could not carry out.
  - A draft at `drafts` uses that one call: an item the deputy drafted for is not answered after a switch to `on rule 1`.
- **Red flags:**
  - A second deputy comment after a restart.
  - A question posted as well as the deputy's comment.
  - An answer other than "run again" or "change", or one that quotes nothing the engine showed it, carried out.
  - A merge, an acceptance, a take-out or a stop done by the deputy.

### 3. A pass: the question comes to you with the reason
- **URL:** the item's issue
- **Action:** read the question's line `It came to you because …`.
- **Should feel:** explained. When the deputy does not answer, the question is asked as it always was, with the reason on it.
- **Should understand:**
  - Not sure: `the deputy passed this on to you`. This covers a pass, an answer the kind of hold does not allow, and a quote the engine could not find in what it showed.
  - Over the limit: `the deputy used its {limit} points for today on this machine`.
  - Off in this repository: `the deputy is off in {repo}`.
  - An older rule: you handed over a rule number this engine does not run, so the deputy is off, and the engine says so once with one comment on the Engine settings issue, with the rule's text and the line to switch it on.
  - Could not answer: `the deputy could not answer: …`, with a fixed phrase for each cause (settings unreadable, weights file missing or not valid, no account with room, nothing to quote, the call failed). Nothing waits for the deputy: a failed call sends the hold to the maintainer at once.
  - The kinds never shown to the deputy: a gap the worker cannot settle, findings over the limit, a third trip back for review findings, a diff too large to review, every Merge hold and every Accept hold.
  - The held event in `events.jsonl` carries a `deputy` object with the outcome, the cause and its reading, so a pass is traceable.
- **Red flags:**
  - A question with no reason after the deputy was switched on.
  - A deputy question that names "Clean accepts".
  - A hold of a kind outside the four answered by the deputy.

### 4. Overrule an answer by taking the build grant off
- **URL:** the item's issue
- **Action:** take the item's build grant label off the issue.
- **Should feel:** the same safety net as any engine run: one label, and the engine stops the item as it does today.
- **Should understand:**
  - There is no separate overrule answer for the deputy. Taking the grant off is the stop.
  - The deputy never acts on its own comment: it carries out what the engine recorded, so editing the comment changes nothing.
- **Red flags:**
  - An item still building after its grant was taken off.

### 5. Read the acceptance of an item the deputy answered
- **URL:** the merged item's issue, at its Accept question
- **Action:** read the item as usual and answer the acceptance question.
- **Should feel:** unchanged. The deputy only steers the way to Merge.
- **Should understand:**
  - An item the deputy answered is never marked "needs no reading", so "Clean accepts" never accepts it and the question comes to the maintainer.
  - The mark stays for the item's life: it survives a stop and a new grant.
- **Red flags:**
  - An item the deputy answered accepted by the stand-in "Clean accepts".

### 6. See what the deputy did and spent
- **URL:** the engine report
- **Action:** read the block `deputy · last 7 days`.
- **Should feel:** auditable at a glance, and honest about cost.
- **Should understand:**
  - `answered and passed, by kind of hold`: one line per kind with its item counts, over the last 7 UTC days.
  - `by first failing line`: answers and passes counted by the first failing test line, in items.
  - `points today`: its own calls, the trips its answers started, and the total, then `limit in {repo}` for each repository (the default is named as such). Without a weights file the block reads `tokens today` and `tokens only: no weights file`.
  - Two warnings may follow. `! the same failing test in 3 or more items: likely a defect in the setup, not in the items` means look at the setup before more answers. `! the same kind of hold in 3 or more items: look for one cause before more are answered` counts answers only, not passes.
  - Each answer is also listed in the `answered for you` block, with its decision and the hold it answered.
  - With a draft in the file, `drafts in {repo}` follows the limits with two lines that count every draft the file holds, not only the last 7 days (journey `preview-the-deputy-with-drafts-6956`, step 5).
- **Red flags:**
  - A pass counted toward the same-kind warning.
  - Points of a deputy trip missing from today's total.
  - An answer older than 7 days still listed.

## Origin
- Created during the build of #6815 (run `2026-12-08T154436-spec-6815`).
- Updated at wrap-up of #6956 (run `2026-12-11T081140-spec-6956`): step 1 names the `drafts` level, step 2 says a draft uses the item's one call, step 6 adds the `drafts in {repo}` lines (see `preview-the-deputy-with-drafts-6956`).
