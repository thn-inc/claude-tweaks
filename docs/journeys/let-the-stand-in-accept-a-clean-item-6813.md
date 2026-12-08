---
files:
  - plugin/bin/lib/engine/stand-in.js
  - plugin/bin/lib/engine/accept.js
  - plugin/bin/lib/engine/take-out.js
  - plugin/bin/lib/engine/settings.js
  - plugin/bin/lib/engine/report.js
  - plugin/bin/lib/engine/question.js
  - plugin/bin/lib/engine/checkpoint.js
  - tests/bin-lib/engine/accept-stand-in.test.js
  - tests/bin-lib/engine/stand-in-rule.test.js
---

# Let the Stand-in Accept a Clean Item

**Persona:** the maintainer of a repository the engine works in, who accepts most merged items with "accept" and nothing else, and would rather read only the ones that need reading. He works from the GitHub issue pages and the engine report, not the terminal.
**Goal:** hand the acceptances that need no reading to the stand-in "Clean accepts", keep a daily limit on it, see every answer it gave, and overrule any of them within a week.
**Entry point:** the repository's "Engine settings" issue, whose body lists `/set clean-accepts on rule 1` and prints the paragraph `Rule 1 of "Clean accepts": …`.
**Success state:** a merged item marked "needs no reading" ends with one comment, `Accepted for you · {repo} #{n} · by the stand-in "Clean accepts"`, and `accept:approved` on its issue, with no question asked; every other item is asked as before and says why no stand-in answered; the engine report lists the stand-in's answers of the last 7 days.

## Steps

### 1. Read rule 1 and switch the stand-in on
- **URL:** the Engine settings issue
- **Action:** read the paragraph `Rule 1 of "Clean accepts": it accepts when review left no note, …`, then post `/set clean-accepts on rule 1` (and, if wanted, `/set clean-accepts limit {n}`).
- **Should feel:** like handing over a narrow, written rule, not a judgement call — the paragraph says exactly what it accepts.
- **Should understand:**
  - The stand-in starts off in every repository. Only an admin's newest, unedited line counts (the settings issue's own rules).
  - The limit is answers a day for each engine machine, counted per repository and per UTC day; with two machines each holds its own limit.
  - Switching it on answers nothing that already waits: a question already asked stays the maintainer's.
- **Red flags:**
  - An item accepted before any `on rule` line was taken.
  - A question that was already asked getting accepted after the switch.

### 2. A clean item is accepted for you
- **URL:** the merged item's closed issue
- **Action:** none — the engine reaches the Accept question for an item marked "needs no reading" and accepts it.
- **Should feel:** quiet and complete: one comment instead of a question and a reply.
- **Should understand:**
  - The comment's lines: `Accepted for you · {repo} #{n} · by the stand-in "Clean accepts"`, `Already on main: pull request #{pr}, merged as {sha7}`, `Needs reading: no ({why})`, the question's facts, then how to overrule within 7 days.
  - The engine records its decision first, then the comment, then `accept:approved`, then one `decided` event by `clean-accepts` carrying the rule, the day's count and the comment's id. A crash at any point goes on from the step it reached and never decides again; each answer counts once against the limit.
  - Only a comment written by the engine's own login counts as the stand-in's comment; a copy of its marker typed by anyone else is ignored.
- **Red flags:**
  - A second stand-in comment after a restart.
  - `accept:pending` put on, or `Accepted. #N is done.` posted, for an item the stand-in answered.
  - An item that needs reading, or whose mark or settings could not be read, accepted.

### 3. An item the stand-in did not answer is asked as before
- **URL:** the item's issue
- **Action:** read the acceptance question's line `It came to you because …`.
- **Should feel:** explained — the reason no stand-in answered is on the question itself.
- **Should understand:**
  - The reasons: it needs reading; the stand-in is off in this repository; the engine could not read the settings; you handed over a rule number this engine does not run; or the day's limit on this machine is used up (with the limit named).
  - With a handed-over rule number the engine does not run, the stand-in is off and the engine says so once, with one comment on the Engine settings issue: `"Clean accepts" is off in {repo}: you handed over rule {handed}; this engine runs rule {runs}.`, the rule's text and the line to switch it on.
- **Red flags:**
  - An item that needs reading reported as over the limit.
  - A second notice comment for the same pair of rule numbers.

### 4. Overrule an answer within 7 days
- **URL:** the accepted item's issue
- **Action:** an **admin** comments `/answer change <note>` or `/answer take-out <note>` before the window closes.
- **Should feel:** the same safety net as for your own acceptance.
- **Should understand:**
  - A change sends the item back to Build and clears the stand-in's decision, so the item's next Accept question is decided afresh (and, being changed after its merge, comes to you).
  - A take-out reverts the merge as for any acceptance. The stand-in's `decided` event followed by yours is what the measure counts as one overrule.
- **Red flags:**
  - An item the maintainer sent back accepted again by the stand-in with its old decision.
  - An overruled answer counted twice against the day's limit.

### 5. See what the stand-in answered
- **URL:** the engine report
- **Action:** read the block `answered for you · last 7 days`.
- **Should feel:** auditable at a glance.
- **Should understand:**
  - One heading per stand-in and rule number (`"Clean accepts", rule 1: N answers`), then one line per answer, newest first, with its date, repository, issue number and `answer N of the day`; `"Clean accepts": none` when there are none.
  - The guard "accepted without a change" counts only your own acceptances, and "questions asked of you per merged item" drops as the stand-in answers.
- **Red flags:**
  - A stand-in answer counted as yours in "accepted without a change".
  - An answer older than 7 days still listed.

## Origin
- Created during the build of #6813 (run `2026-12-08T064704-spec-6813`).
