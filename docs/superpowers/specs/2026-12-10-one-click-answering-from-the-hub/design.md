# one-click answering from the hub — design

## Frame
Status: done

Problem: Two problems, count and cost. Count: too many engine questions reach Thomas. The stand-ins that would answer for him are off, because their page does not show what switching one on would do, and some holds reach him that only another lane could clear. Cost: each question that does reach him costs too much to answer. The card shows the engine's rule but not what the worker did or what is missing; a `change` answer needs a note he writes from nothing; and each answer asks for a passkey touch, because his answers come more than 10 minutes apart.
Why now: Slice 3's hub parts shipped on 8 and 9 December, and his first evening of use showed the friction. The 30-item count that judges slice 3 waits for this order: counted now, it would measure the friction instead of the design. Until it lands, every engine question in both repositories is his to answer by hand.
Goals:
- Context: a question's card says what the worker did, what it decided and what is still open, so he can answer without opening the issue or the pull request.
- Notes: the answer the card suggests arrives with its note drafted, and the card names who drafted it: the deputy, the worker or the reviewer. He accepts or edits it. Where nothing is suggested, he writes the note with the worker's open line and the reviewer's note above it.
- Passkey: which acts ask for a fresh passkey touch is his setting, and each barrier is stated with the threat it stops. An ordinary answer rides for hours on one touch, once he has set it so.
- Stand-ins: before he switches a stand-in on, its page states the rule in plain words and shows what it would have answered on recent questions.
- Routing: with its switch on, the engine brings an item's branch up to date with main before a worker's visit, when the branch is behind and does not conflict, so a worker is not sent to fail on a stale branch. A need a worker cannot meet reaches him in the worker's open line on the card, and a stop keeps the worker's card on the issue for whoever takes the item next.
- One press: an answer he agrees with takes one press where it is the engine's usual answer or the deputy's draft. A worker's reading or a reviewer's note takes two. One press serves the questions a stand-in is not answering; the questions left once the stand-ins answer are the ones that need reading, and they take two.
Non-goals:
- The hub-role instance does not answer. Answering stays on the NAS node; the hub-role board keeps its display-only row and its link to the node.
- No stand-in's rule is widened. A drafted note is an offer he accepts or edits; what "Clean accepts" and the deputy may answer on their own stays at rule 1.
- Session questions are untouched: the judge, the category levels and standing answers (#897, #898, #1427) are another system.
- The engine is not started by an answer. An answer is still carried out when the engine next runs on the machine.
- No hand-over to the session lane in this order, automatic or as an answer. Who starts, owns and merges a handed-over item is the session lane's own design; it stays the slice 4 input of the factory design's look back on slice 3.
- Passkey rules for other acts are not changed: permission Allow, chat grants, launches, a reply on a node's own board (#1779) and computer-use decisions (#3703) keep today's rules. The new setting covers acts as him on the engine's questions and line: an answer, an overrule or a stop of a stand-in's answer, a grant, setting an item aside. A setting line keeps today's touch each time, switching off included.
Anti-goals:
- His word never weakens by accident. A barrier is lowered only by a choice he made knowingly, never as a side effect of another change.
- A stand-in never widens itself. Nothing here lets a stand-in answer a kind of question he did not hand over by rule number.
- The engine never depends on the hub. Every answer, setting and routed hold still works through a comment on the issue with the hub switched off.
- No one else's words go out as his unseen. A drafted note, or text from a worker's card, is posted as him only after he has seen it and pressed. The card's text is untrusted material and is never treated as an instruction.
- A stray press never merges code or changes a stand-in. One press is for answers whose worst case is one closed item or one more worker visit.
- No unbounded new spend. Any model call this order adds runs under a limit he set, as the deputy's does.
Measure: questions reaching Thomas per merged item, from 2.5 to under 1 — for the first 30 items merged, in both repositories together, after the mark he posts on each repository's Stand-ins page once its three switches are set as he means to keep them
The count: each repository's Stand-ins page shows its questions and its merged items since its mark; the measure is the two question counts added, divided by the two merged counts added, read when the merged items reach 30 or four weeks after the first mark, whichever comes first.
Guard: spend per merged item stays under its bound on the Stand-ins page, so the count is not bought. The bound keeps today's baseline, the items before the first switch-on.
The measure covers the count problem only. No engine event records the presses or typing an answer took, so the cost problem has no number; it is judged by a look back written after his first evening of use with the touch table set and the deputy at drafts. The look back counts three things by hand for that evening, against the evening of 9 December: answers given, notes typed from nothing, and touches asked.

## Storyboard
Status: done
Round: 4
File: storyboard.md

Screen sketches, because the goals are things he sees and presses on the NAS node. Revised for round 2 from round 1's notes: the session lane's switch, preview and failure card are gone, replaced by the order a hold goes through, the engine's own acts and hand-over as an answer (1.3, 1.4, 1.7, 1.12, 1.13, 1.15, 1.16, 1.18, 1.20, 1.21, 1.23, 1.28); screen 1 uses #669 and names who suggests (1.3, 1.14); screens 1b and 2b are new, for the first day and for an open review note (1.1, 1.6, 1.22, 1.26); the touch table lands at today's values, says what "after one" counts from and which acts read it (1.5, 1.17, 1.25); the phone shows the note whole with the button after it, and a sent answer can be changed (1.2); a question asked before the update keeps today's card (1.27). Revised for round 3 from round 2's notes: hand-over and the comment act are gone, the engine's own acts are two, each on a fact its code checks, behind a third switch (2.2, 2.8, 2.12 to 2.15, 2.20, 2.21, 2.24, 2.27); "Rules that hold on every card" says nothing arrives picked and screen 3 is redrawn so (2.1); screen 1's note uses only the card's words, the deputy's reading and its one call per item are stated, and its limit shows what a point buys (2.6, 2.18, 2.22, 2.29); one press rests on its worst case, with "Change my answer" offered at once (2.3); screen 1c draws the worker's reading (2.10); the touch table's cells say what they mean and show today's value on every row (2.5, 2.13, 2.28); screen 5 draws the existing Spend lines and takes the rule's words from the engine (2.16, 2.19); a "Landing" section covers order, version skew and the count's start (2.25, 2.26); "What is new" says which parts lower the count (2.7). Revised for round 4 from round 3's notes: the engine's own act is one, "Branches up to date", with a daily limit, and screen 6 draws the question when it is not met, where "change" brings the branch up to date first (3.1, 3.7, 3.13, 3.18, 3.27); the count runs from a mark he posts with "Count from now", which also sets the spend bound (3.6, 3.14, 3.19, 3.22, 3.23, 3.28); rule 2 of "Clean accepts", "Change my answer" at once, engine-sent rule words and the wider-permission value are taken back (3.3, 3.8, 3.10 to 3.12, 3.15); every Submit has its own touch line, the route decides the row and falls to the stricter one, and "end now" ends a ride (3.4, 3.5, 3.17); the table and the one-press table say only what the act itself does (3.16); an engine that does not know a level greys it with the reason, the already-on case and a thin replay are drawn (3.24 to 3.26); the deputy's call is said to be unchanged (3.21); checking the branch before a visit is left to the approach (3.20). Revised once more after round 4's notes, with no reader round after it: the engine brings a branch up to date before a visit, with no worker line, limit or screen for it (4.2, 4.7, 4.11, 4.13, 4.18, 4.19, 4.22, 4.23); "The two states" says where one press applies and where the count is judged (4.1); the touch table is three rows, shows each row's own "until", and "End now" ends the rides and the approval window together (4.3, 4.9, 4.12, 4.26, 4.28); the count is shown as counts, adds both repositories by a written rule, and the spend bound keeps today's baseline (4.5, 4.15, 4.17, 4.25); card headers carry the item's title, and the remaining wordings say where they are read from (4.6, 4.10, 4.14, 4.16, 4.20, 4.21, 4.24, 4.27). Changed after the pre-mortem: the count is shown by kind and read at 30 items or four weeks; change and overrule moved to the touch table's middle row, and the 12-hour ride opens only from a touch for one of the table's acts; the deputy's tally says what became of each sent draft; "Branches up to date" shows how many behind-main items later reached him.

## Perspectives
Status: done
- Round 1: notes-round-1.md — 15 serious, 13 minor
- Round 2: notes-round-2.md — 10 serious, 19 minor
- Round 3: notes-round-3.md — 6 serious, 22 minor
- Round 4: notes-round-4.md — 5 serious, 23 minor

## Approaches
Status: done

### A. The engine carries it
Everything new on the card is something the engine wrote: the worker's account, the item's title, the deputy's draft, the worker's reading and the reviewer's note are fields on the `held` event, beside the question block, and the same words go into the question the engine posts on the issue. The deputy's `drafts` level, "Branches up to date" and the count's mark are engine settings, switched by setting lines as the stand-ins are today. The hub draws what the events carry, gates each act by its row of the touch table, and posts his answer as a comment. The ride after a touch is a row of its own per browser, read only by the four routes that act as him and ended together with the approval window.
Gives up: every card change needs an engine release before the hub part that reads it, in two repositories; and a draft exists only for the deputy's four kinds of hold, under the deputy's rule.

The design under A, as the storyboard (`storyboard.md`, round 4) draws it. Everything is on the NAS node; the hub-role instance is unchanged.

**The answer card (hub), from new fields on the engine's `held` event beside its `question` block.**
- The header names the item: repository, number and title.
- "What the worker left (its own words, not checked)": the handoff card's Did, Decided, Open and Status lines, as text, never as markup or instruction. It comes before the engine's rule. The held text moves into a closed fold.
- A suggested answer is one primary button, labelled with who suggests: `The usual answer` (the block's `usual`, as today) or `The deputy (a model) suggests` with its note shown whole, editable, and the line of the worker's card it quotes. The deputy only ever suggests `change` or `run-again`.
- A gap hold shows the worker's reading with `use the worker's reading`; an acceptance with an open review note shows the note with `use the reviewer's note`. Each copies the text into the note field. Neither is a primary button.
- Under a suggested answer, "Another answer" holds the other answers, a note field and Submit. With no suggestion, the card is today's pick, note and Submit.
- Nothing arrives picked. Every send button and every Submit has its own touch line: `pick an answer` until a pick, then what the act's row of the touch table says, with `end now` beside a ride and the link `change when a touch is asked`.
- With no draft on a hold of the deputy's kinds, one line says why, read from the `deputy` fields the held event carries today: the deputy is off (with the link `Switch drafts on for later holds`), it has used today's points, it passed (with its reason), it was already called for this item, or the kind is not the deputy's. An acceptance that reached him because "Clean accepts" is off links `Switch it on for later questions`.
- A held event without the new fields, or a hub that does not know them, draws today's card.
- At 390px the card has every part in the same order; nothing is cut and nothing is pinned.

**Presses.** One press: `accept` when it is the usual answer; `run-again` or `change` when the deputy suggests it, with its note as shown or as edited. Two presses (a pick, then Submit): `merge`, `stop`, `take-out`, and any answer nobody suggested. After a press the card reads as it does today.

**The engine (claude-tweaks).**
- The `held` event carries, beside the question block: the item's title, the worker's card lines, the worker's reading on a gap hold, the reviewer's open note on an acceptance, and the deputy's draft (answer and note). The same words go into the question the engine posts on the issue.
- The deputy's setting has three levels: `off`, `drafts` (it writes its answer on the event and the question; he sends it) and `answers` (as `on` today). Its call is unchanged: no tools, the four pieces it reads today, one call per item (a pass uses it), under the `deputy-points` limit, which drafts and answers share. An engine that does not know a level treats the deputy as off.
- When the engine reads his answer on a drafted hold it records whether the draft was sent as written, edited or not used, and later what became of the item: merged, held again or stopped. A sent draft is his answer in every respect; "Clean accepts" stays at rule 1.
- Every stop posts the worker's card on the issue as the engine's own comment, marked as the worker's words, one per issue, replaced at a later stop. Since 6.194.0 a stop keeps the card and the unpushed work in a private folder on the engine's machine (claude-tweaks #6898); that stays.
- "Branches up to date" is a third setting, off by default, switched by a setting line as the stand-ins are. On, the engine brings an item's branch up to date with main before a worker's visit when it is behind and does not conflict; it adds no visit. A branch that conflicts is left, and the item's next question says so; a later hold of an item whose branch was brought up to date says that. Off or on, the engine counts the visits that started behind main, and how many of those items later reached him as a question.
- The count's mark is a setting line per repository. From it the engine counts the questions that reached him, by kind, and the merged items; an item counts by when it merged. A new mark restarts that repository's count. The spend bound keeps today's baseline.
- The engine's `word` says which of these it knows, as it does today.

**When a touch is asked (hub).** A new section on Settings, GitHub, Answering: three rows, each with what a touch each time stops and a recommended value shown as words.
- Ordinary answers: accept, run-again, stop, stop an item a stand-in steered, set an item aside or put it back, a priority change. Choices: each time, unless one in the last 10 minutes, unless one in the last 12 hours. Recommended: 12 hours.
- Work for a worker, and code on or off main: change, overrule a stand-in's answer, merge with no guarded file, take-out. Choices: each time, or 10 minutes. Recommended: 10 minutes.
- Rules and grants: merge of a guarded file, grant an item to build or to merge. Choices: each time, or 10 minutes. Recommended: each time.
- Every row lands at today's value, 10 minutes, and changes only when he saves the table, which always asks for a touch. A setting line (a switch on or off, a level, a limit, the order of the line, the count's mark) keeps today's touch each time.
- The 10-minute choice counts any passkey touch in that browser, as today. The 12-hour ride opens only from a touch made for an act of the three rows. Each browser has its own.
- The four routes that act as him today read their row: the engine question's answer, the engine labels route, and the Answered for you overrule and stop routes. The route decides the row from the stored held event and the answer, never from the request. A merge falls under the middle row only when the question block's `why` is `no-merge-grant` alone; any other merge, a question with no readable block, and any answer word the hub does not know fall under "Rules and grants".
- A ride is a cookie in the browser and a stored row holding its hash, as the approval window is, with what the last touch was for. The table is one per instance, not per repository.
- `End now`, on the section and beside each card's touch line, ends the rides and the approval windows in every browser on this hub and asks for no touch; the approval window's own `end now` does the same. A permission Allow, a chat approval and a launch keep the approval window's rules.

**The Stand-ins page (hub).**
- "Clean accepts" keeps its rule lines and gains a replay: of the acceptance questions since the engine began marking them, how many it marked as needing no reading with his answers to them, and the ones it marked as needing reading, listed with the reason and his answer. Fewer than five reads as too few to judge.
- The deputy's block offers the three levels, says what a point is, shows today's use of the limit and what its last calls cost, and shows the tally of drafts with what became of the sent ones. A limit not yet set reads `default: no line of yours yet`.
- A third block, "Branches up to date", states what it does, shows its counts and its switch.
- "Reaching you per merged item" shows, since the mark, the questions, the merged items and the ratio, with the questions by kind, and `Count from now`; with no mark it says so and counts from the first switch-on, as today. The Spend lines stay as built.
- A level or a switch that a repository's running engine does not say it knows is greyed, with the machine and its engine version named and a link to Engines, as the page does today for a rule no engine runs.
- Answered for you lists each "brought the branch up to date" as an act by the engine.

**Landing.** Nothing is switched on or lowered by landing. Engine parts land before the hub parts that read them. The "Clean accepts" replay and the count's mark can land and be used first. The switches and the mark are per repository, in dispatch and in claude-tweaks.

**Settled at the builder check.**
- Names and shapes on the wire: the engine part that adds a field or a capability names it, and lands first. The hub part that reads it pins the shape from an event captured from that engine, as slice 3's parts did, and never from a fixture written ahead. The deputy's draft carries its answer, its note and the lines it quotes, as its reply does today. Lengths: the worker's card 4,000 characters in all, any note or reading 2,000, as today.
- Setting lines, in the grammar the settings issue has today: `/set deputy drafts rule N` is the new level; `/set deputy on rule N` keeps meaning answers, so no line is posted again and no deputy that is on today goes off; `/set branches-up-to-date on rule N` and `/set branches-up-to-date off`; `/set count-mark here`, whose mark is the comment's own time. An engine that cannot read a line does nothing with it, as today.
- Whether a draft was sent as written: the engine compares the note of the answer it reads with its own draft, white space collapsed. Equal is "as written"; another note on the same answer is "edited"; any other answer is "not used". The answer comment carries no marker, so a comment typed on the issue is classified the same way.
- Bringing a branch up to date uses the step the engine already has for `run-again` and for a merge when main has moved; it is not a new method. It runs before each Build visit of an item that already has a branch and before each Test run. A failure that is not a conflict leaves the branch as it was, is counted with its cause, and the visit goes on.
- The replay is the hub's alone: it counts stored `held` events at Accept by their question block's `needsReading`, and his answer from the next `decided` event by the maintainer, as the page's counts do today. Every other new figure (the questions by kind and the merged items since the mark, the behind-main counts, what became of a sent draft) is written by the engine on its events, and the hub draws it.
- What counts: a question is one `held` event that reached him, so a second hold of an item is a second question, and an item that merged after the mark counts with every question it raised, as the engine's measure counts today. The kinds are the engine's own. The behind-main counts cover the page's existing 30-day window.
- The two repositories are added by hand in the look back, by the frame's rule. Each page shows its own repository; the hub builds no combined figure and stores no first-mark date.
- The words a builder must not invent are in `storyboard.md`: screen 4's sentence for what a touch each time stops, per row, and screen 5's sentence for what a point is. Each stand-in's rule lines stay the ones the page has today.

### B. The hub's judge answers engine questions
An engine question is routed like a session question: the hub's existing judge reads the held text and the worker's account, names a category, and by the levels on Question settings holds it, proposes an answer with a note, or answers it. The proposed answer is the card's one-press button. The engine's deputy keeps no `drafts` level, and the Stand-ins page gains the judge's levels for engine questions.
Gives up: the engine working with the hub off, since with no hub there are no drafts and no judge's answers; one owner for what may be answered for him, since the engine's rule numbers and the hub's levels would both decide; and one spend limit, since the judge's calls sit outside the deputy's points. A model on the hub would also pick among answers that can merge code, from text the frame calls untrusted.

### C. The text carries it
The engine writes the worker's account and the deputy's draft into the question's text, and nothing else changes on the wire: the card shows that text as it does today, and so does the issue. The hub adds one press only where the question block already names a usual answer, which is accept, and adds the touch table and the replay. A drafted note is read in the text and typed or pasted into the note field.
Gives up: one press for a drafted `change` and the "accepts or edits" of the Notes goal, because the hub never reads an answer or a note out of the held text; the worker's account as labelled lines, the title in the header and the "use the reviewer's note" button. It keeps the smallest surface in both repositories.

Chosen: A — what may be answered for him is decided in one place, by rule number, with one spend limit, and it keeps working with the hub off. Choosing it changed the storyboard in two places: "What the engine does differently" now says the same words go into the question on the issue, and the brief's "Left to the approach" is replaced by how the ride is stored.

## Pre-mortem
Status: done

### 1. The count does not fall below 1: the deputy stays at drafts in a repository, and merges, gaps and open review notes keep arriving
Likelihood: high — a drafted question is still a question in the count; the 2.5 is not broken down by kind of hold; gaps, open review notes and guarded-file merges all stay his
Disposition: changed — the storyboard's screen 5 shows the count by kind of question, so he sees which kind is left and which lever fits it. Also accepted as a risk by the maintainer: the count may settle near 1.4 and not under 1, because merge questions stay his whatever is switched on; the target stays "under 1" and the result is read by kind.

### 2. Most of what was built cannot be shown to have helped: the cost parts have no number, and one press applies only in the state the design tries to leave
Likelihood: high — four of the seven new things do not lower the count; the questions left once the stand-ins answer take two presses
Disposition: changed — the frame's look back counts three things by hand against the evening of 9 December: answers given, notes typed from nothing, and touches asked. Also accepted as a risk by the maintainer: the one-press parts serve a state the stand-ins are meant to end; they pay off during the trial, and for as long as a repository is kept at drafts.

### 3. The measure is never read: parts land late across two repositories and the count keeps restarting
Likelihood: medium — every card change needs an engine release before the hub part that reads it; a new mark restarts a repository's count
Disposition: changed — the frame and the storyboard read the count when the merged items reach 30 or four weeks after the first mark, whichever comes first.

### 4. The 12-hour ride lets something else answer as him, or a habitual press sends a model's note that steers a worker toward a merge
Likelihood: medium — screen 4 names the threat itself and recommended 12 hours for change; any touch, whatever it was for, opened the ride
Disposition: changed — on the storyboard's screen 4, change and overrule move to the middle row ("Work for a worker, and code on or off main"), which can never be set to 12 hours; and the 12-hour ride opens only from a touch made for one of the table's acts, never from a touch for a permission Allow, a chat approval, a launch or a setting line.

### 5. The deputy is moved to answers on a tally that measures his agreement, not whether its notes were right
Likelihood: medium — the only evidence for the deputy is how many drafts he sent as written, and the card makes that the one-press path
Disposition: changed — the storyboard's tally also says what became of each sent draft: merged, held again or stopped.

### 6. "Branches up to date" lowers nothing, or an update breaks a build and causes new holds
Likelihood: medium — its preview counts visits, not questions caused; an update without a conflict can still break a build
Disposition: changed — the storyboard's block also says how many of the behind-main items later reached him as a question, and a later hold's question says when its branch was brought up to date before the visit; frame goal 5 drops "once". Also accepted as a risk by the maintainer: bringing branches up to date may not lower the count; it stays off until its own figures show that it would.

## Builder check
Status: done

- The wire names and shapes of the new held fields, the capability names, where the quoted line comes from, and the length caps — answered in Approaches, A, "Settled at the builder check" — by: model
- The literal setting-line words, and whether a deputy that is on today must be posted again — answered in Approaches, A, "Settled at the builder check" — by: model
- How the engine decides a draft was sent as written, edited or not used — answered in Approaches, A, "Settled at the builder check" — by: conversation
- How a branch is brought up to date, before which visits, and what a failure other than a conflict does — answered in Approaches, A, "Settled at the builder check" — by: model
- Whether the engine already marks acceptance questions, and how its new figures reach the hub — answered in Approaches, A, "Settled at the builder check" — by: model
- The kinds, what counts as one question, and the window of the behind-main counts — answered in Approaches, A, "Settled at the builder check" — by: model
- Whether anything in the product adds the two repositories' counts — answered in Approaches, A, "Settled at the builder check" — by: conversation
- The wording left to storyboard.md — answered in Approaches, A, "Settled at the builder check" — by: conversation
- How the route tells a merge of a guarded file from another merge, which row is the stricter one, and where an unnamed answer falls — answered in Approaches, A, "When a touch is asked (hub)" — by: maintainer
- How the ride is stored and keyed, whether the table is per instance or per repository, and what End now reaches — answered in Approaches, A, "When a touch is asked (hub)" — by: maintainer

## Parts
Status: done

| # | Part | Size | Repository | Waits for | Issue |
|---|---|---|---|---|---|
| 1 | The Clean accepts replay | size:medium | thn-inc/dispatch | — | thn-inc/dispatch#3914 |
| 2 | The count's mark in the engine | size:medium | thn-inc/claude-tweaks | — | thn-inc/claude-tweaks#6953 |
| 3 | Count from now on the Stand-ins page | size:low | thn-inc/dispatch | The count's mark in the engine | thn-inc/dispatch#3915 |
| 4 | Held questions carry the worker's card and the item's title | size:medium | thn-inc/claude-tweaks | — | thn-inc/claude-tweaks#6954 |
| 5 | A stop posts the worker's card on the issue | size:low | thn-inc/claude-tweaks | — | thn-inc/claude-tweaks#6955 |
| 6 | The deputy's drafts level | size:high | thn-inc/claude-tweaks | — | thn-inc/claude-tweaks#6956 |
| 7 | Branches up to date in the engine | size:medium | thn-inc/claude-tweaks | — | thn-inc/claude-tweaks#6957 |
| 8 | When a passkey touch is asked | size:high | thn-inc/dispatch | — | thn-inc/dispatch#3916 |
| 9 | The worker's account on the answer card | size:medium | thn-inc/dispatch | Held questions carry the worker's card and the item's title | thn-inc/dispatch#3917 |
| 10 | The deputy's levels on the Stand-ins page | size:medium | thn-inc/dispatch | The deputy's drafts level | thn-inc/dispatch#3918 |
| 11 | Branches up to date on the Stand-ins page | size:low | thn-inc/dispatch | Branches up to date in the engine | thn-inc/dispatch#3919 |
| 12 | Answer in one press | size:high | thn-inc/dispatch | The deputy's drafts level, When a passkey touch is asked, The worker's account on the answer card | thn-inc/dispatch#3920 |

Estimate: 12 parts — 3 size:low, 6 size:medium, 3 size:high. Tokens: not estimated — v6 records no per-size token use in its timing or model-profile data.
Longest chain: 3 parts — 0 size:low, 2 size:medium, 1 size:high: Held questions carry the worker's card and the item's title → The worker's account on the answer card → Answer in one press
Waves: 3 waves of 7, 4, 1 parts

Every pair of parts that depend on each other or change the same files has a row below. A hub part that waits for an engine part waits until that engine is installed on the machine that runs it, not only merged.

| Part | Other part | Kind | Blocks | Why | Needs |
|---|---|---|---|---|---|
| Count from now on the Stand-ins page | The count's mark in the engine | interface | yes | it draws the counts the engine writes from the mark, and pins their shape from an event captured from that engine | — |
| Count from now on the Stand-ins page | The Clean accepts replay | overlap | no | — | Both add lines to the Stand-ins page (`hub/apps/web/components/StandIns.tsx`, `hub/apps/web/lib/standInsView.ts`, `hub/packages/core/src/engineStandInsLoad.ts`, `docs/design/stand-ins-page.md`, `docs/reference/factory-floor/stand-ins.md`). The edits only add; the part built second brings its branch up to date with main and keeps both blocks, in the storyboard's order. |
| Held questions carry the worker's card and the item's title | The count's mark in the engine | overlap | no | — | Both add an entry to the engine's `knows` list (`plugin/bin/lib/engine/word.js`), a shape in `plugin/bin/lib/engine/shapes.js` and a row in `docs/engine-files.md`. The edits only add; the part built second brings its branch up to date with main and keeps both entries. |
| The deputy's drafts level | The count's mark in the engine | overlap | no | — | Both add an entry to the engine's `knows` list (`plugin/bin/lib/engine/word.js`), a shape in `plugin/bin/lib/engine/shapes.js` and a row in `docs/engine-files.md`. The edits only add; the part built second brings its branch up to date with main and keeps both entries. Both also add a line to the settings grammar (`plugin/bin/lib/engine/settings.js`); the part built second keeps both lines. |
| The deputy's drafts level | Held questions carry the worker's card and the item's title | overlap | no | — | Both add fields to the `held` event beside its question block and words to the question the engine posts (`plugin/bin/lib/engine/holds.js`, `question.js`, `shapes.js`). The edits only add; the part built second keeps both sets of fields and both passages of the question, the worker's account before the draft. |
| Branches up to date in the engine | The count's mark in the engine | overlap | no | — | Both add an entry to the engine's `knows` list (`plugin/bin/lib/engine/word.js`), a shape in `plugin/bin/lib/engine/shapes.js` and a row in `docs/engine-files.md`. The edits only add; the part built second brings its branch up to date with main and keeps both entries. Both also add a line to the settings grammar (`plugin/bin/lib/engine/settings.js`); the part built second keeps both lines. |
| Branches up to date in the engine | Held questions carry the worker's card and the item's title | overlap | no | — | Both add an entry to the engine's `knows` list (`plugin/bin/lib/engine/word.js`), a shape in `plugin/bin/lib/engine/shapes.js` and a row in `docs/engine-files.md`. The edits only add; the part built second brings its branch up to date with main and keeps both entries. |
| Branches up to date in the engine | The deputy's drafts level | overlap | no | — | Both add an entry to the engine's `knows` list (`plugin/bin/lib/engine/word.js`), a shape in `plugin/bin/lib/engine/shapes.js` and a row in `docs/engine-files.md`. The edits only add; the part built second brings its branch up to date with main and keeps both entries. Both also add a line to the settings grammar (`plugin/bin/lib/engine/settings.js`); the part built second keeps both lines. |
| The worker's account on the answer card | Held questions carry the worker's card and the item's title | interface | yes | it draws the fields that part writes on the `held` event, and pins their shape from an event captured from that engine | — |
| The worker's account on the answer card | When a passkey touch is asked | overlap | no | — | Both edit the answer card (`hub/apps/web/components/EngineAnswerCard.tsx`, `EngineAnswerForm.tsx`, `docs/design/engine-questions-on-the-board.md`): this part adds the header, the account and the fold above the form; the touch part changes the touch line inside it. The part built second brings its branch up to date with main and keeps both. |
| The deputy's levels on the Stand-ins page | The deputy's drafts level | interface | yes | it posts the `drafts` line and draws the tally that part writes, and offers the level only where an engine says it knows it | — |
| The deputy's levels on the Stand-ins page | The Clean accepts replay | overlap | no | — | Both add lines to the Stand-ins page (`hub/apps/web/components/StandIns.tsx`, `hub/apps/web/lib/standInsView.ts`, `hub/packages/core/src/engineStandInsLoad.ts`, `docs/design/stand-ins-page.md`, `docs/reference/factory-floor/stand-ins.md`). The edits only add; the part built second brings its branch up to date with main and keeps both blocks, in the storyboard's order. |
| The deputy's levels on the Stand-ins page | Count from now on the Stand-ins page | overlap | no | — | Both add lines to the Stand-ins page (`hub/apps/web/components/StandIns.tsx`, `hub/apps/web/lib/standInsView.ts`, `hub/packages/core/src/engineStandInsLoad.ts`, `docs/design/stand-ins-page.md`, `docs/reference/factory-floor/stand-ins.md`). The edits only add; the part built second brings its branch up to date with main and keeps both blocks, in the storyboard's order. |
| Branches up to date on the Stand-ins page | Branches up to date in the engine | interface | yes | it posts that part's setting line and draws its counts and its event, pinned from an event captured from that engine | — |
| Branches up to date on the Stand-ins page | The Clean accepts replay | overlap | no | — | Both add lines to the Stand-ins page (`hub/apps/web/components/StandIns.tsx`, `hub/apps/web/lib/standInsView.ts`, `hub/packages/core/src/engineStandInsLoad.ts`, `docs/design/stand-ins-page.md`, `docs/reference/factory-floor/stand-ins.md`). The edits only add; the part built second brings its branch up to date with main and keeps both blocks, in the storyboard's order. |
| Branches up to date on the Stand-ins page | Count from now on the Stand-ins page | overlap | no | — | Both add lines to the Stand-ins page (`hub/apps/web/components/StandIns.tsx`, `hub/apps/web/lib/standInsView.ts`, `hub/packages/core/src/engineStandInsLoad.ts`, `docs/design/stand-ins-page.md`, `docs/reference/factory-floor/stand-ins.md`). The edits only add; the part built second brings its branch up to date with main and keeps both blocks, in the storyboard's order. |
| Branches up to date on the Stand-ins page | The deputy's levels on the Stand-ins page | overlap | no | — | Both add lines to the Stand-ins page (`hub/apps/web/components/StandIns.tsx`, `hub/apps/web/lib/standInsView.ts`, `hub/packages/core/src/engineStandInsLoad.ts`, `docs/design/stand-ins-page.md`, `docs/reference/factory-floor/stand-ins.md`). The edits only add; the part built second brings its branch up to date with main and keeps both blocks, in the storyboard's order. |
| Answer in one press | The deputy's drafts level | interface | yes | its one-press button sends the draft that part writes on the `held` event, pinned from an event captured from that engine | — |
| Answer in one press | When a passkey touch is asked | code | yes | each send button and each Submit reads its own row through the touch part's line and routes | — |
| Answer in one press | The worker's account on the answer card | code | yes | it rebuilds the card that part reorders: the primary button sits under the worker's account, and "Another answer" holds the form | — |

## Approval
Status: done
Approved: 2026-12-11 — digest sha256:be4da86f9e8986a11b0fe273f8c6f9210230dbb13513bc7aa63de33f6029c40b

## Filing
Status: done
Parent: thn-inc/dispatch#3913
Parent: thn-inc/claude-tweaks#6952
Blockers check: 9 rows checked, 7 flagged — kept
Part check: not run — readers used
Plan at specify: off
Blockers check: 6 rows checked, 6 flagged — kept
Part check: not run — readers used
Plan at specify: off

## Decisions

- 2026-12-10 — The problem is named as two problems, count (questions reaching him) and cost (what each answer takes), and both are in this order — by: maintainer
- 2026-12-10 — Why now is as written in the frame: slice 3's count waits for this order — by: maintainer
- 2026-12-10 — The six goals are approved as written — by: maintainer
- 2026-12-10 — Goal 6 (one press) reverses slice 3's "an answer is two presses" as the default; which answers stay two presses is settled in the approach — by: maintainer
- 2026-12-10 — Routing holds no worker can pass (the brief's optional slice 4 input) is pulled forward into this order — by: maintainer
- 2026-12-10 — The five non-goals are approved; the passkey setting covers only acts as him on GitHub, not the hub's other acts — by: maintainer
- 2026-12-10 — The six anti-goals are approved: slice 3's three, plus no one else's words going out as his unseen, no stray press merging code or changing a stand-in, and no unbounded new spend — by: maintainer
- 2026-12-10 — The one measure is questions reaching him per merged item (2.5 to under 1, over the first 30 items merged after the last part lands); the cost problem has no number and is judged by a written look back after his first evening of use — by: maintainer
- 2026-12-10 — The whole frame is confirmed as written — by: maintainer
- 2026-12-10 — storyboard form: screen sketches — by: maintainer
- 2026-12-10 — The round 1 storyboard (seven screens) is confirmed for the readers, with screen 4's recommended touch levels as drawn — by: maintainer
- 2026-12-10 — One press covers accept (as the usual answer), run-again (when recommended) and change with the note shown; merge, stop and take-out stay two presses — by: maintainer
- 2026-12-10 — The deputy gains a middle level, drafts, which is also its preview; routing is a third switch, the session lane, off until switched on and limited per day — by: maintainer
- 2026-12-10 — A drafted note exists only where the engine recommends an answer that takes one; a change picked against the recommendation is written by him — by: maintainer
- 2026-12-10 — The storyboard was written from the confirmed frame without the shape command's discovery interview, whose questions the frame already answers — by: model
- 2026-12-10 — round 1 notes: 1.9 and 1.11 declined; the other 26 changed (1.1 to 1.8, 1.10, 1.12 to 1.28) — by: maintainer
- 2026-12-10 — Frame change: goal 5 (routing) is the engine's own acts plus hand-over as a suggested answer; the automatic session lane is a non-goal of this order — by: maintainer
- 2026-12-10 — Frame change: goal 2 (notes) covers the suggested answer's note, with its drafter named — by: maintainer
- 2026-12-10 — Frame change: the measure starts once the count-lowering parts have landed and he has set each switch, with spend per merged item as a guard — by: maintainer
- 2026-12-10 — The round 2 storyboard is confirmed for the readers — by: maintainer
- 2026-12-10 — round 2 notes: 2.9 and 2.11 declined; the other 27 changed (2.1 to 2.8, 2.10, 2.12 to 2.29) — by: maintainer
- 2026-12-10 — Frame change: goal 5 (routing) is two engine acts behind a switch, each on a fact its code checks; no hand-over to a session in this order, which stays the slice 4 input — by: maintainer
- 2026-12-10 — Frame change: goal 3 drops "the window his sign-in touch opened" for "rides for hours on one touch, once he has set it so" — by: maintainer
- 2026-12-10 — Frame change: anti-goal 5 rests one press on its worst case (one closed item or one more worker visit), not on taking it back — by: maintainer
- 2026-12-10 — Frame change: the measure starts when he says the three switches are set in both repositories as he means to keep them — by: maintainer
- 2026-12-10 — The round 3 storyboard is confirmed for the readers, including "Clean accepts" rule 2 (rule 1, plus no drafted item) — by: maintainer
- 2026-12-10 — round 3 notes: 3.9 declined; the other 27 changed (3.1 to 3.8, 3.10 to 3.28) — by: maintainer
- 2026-12-10 — Frame change: goal 5 (routing) is one engine act, bringing a branch up to date, behind a switch and a daily limit; the install act is dropped — by: maintainer
- 2026-12-10 — Frame change: goal 6 (one press) covers the engine's usual answer and the deputy's draft; a worker's reading or a reviewer's note takes two presses — by: maintainer
- 2026-12-10 — Frame change: the measure counts from a mark he posts per repository; the cost look back follows his first evening with the table set and drafts on — by: maintainer
- 2026-12-10 — Taken back: rule 2 of "Clean accepts" (a sent draft is his answer in every respect), "Change my answer" at once, the rule's words travelling from the engine, and the typed value wider-permission — by: maintainer
- 2026-12-10 — The round 4 storyboard is confirmed for the readers — by: maintainer
- 2026-12-10 — round 4 notes: all 28 changed (4.1 to 4.28); 4.9 reverses the declines of 1.9, 2.9 and 3.9 — by: maintainer
- 2026-12-10 — Frame change: goal 5 (routing) is the engine bringing a branch up to date before a worker's visit, behind its switch; the worker's typed line and the daily limit are dropped — by: maintainer
- 2026-12-10 — Frame change: the passkey setting covers acts on the engine's questions and line; a setting line keeps today's touch each time, switching off included — by: maintainer
- 2026-12-10 — Frame change: the measure adds both repositories' counts by a written rule, and the spend bound keeps today's baseline — by: maintainer
- 2026-12-10 — The touch table is three rows, and only ordinary answers can be set to ride 12 hours — by: maintainer
- 2026-12-10 — continued past round 4 with open serious notes 4.1, 4.7, 4.11, 4.12, 4.17, each changed in the frame or the storyboard — by: maintainer
- 2026-12-10 — Approach A is chosen, the engine carries it: one owner for what is answered for him, one spend limit, and it works with the hub off — by: maintainer
- 2026-12-11 — pre-mortem: six failures, each answered by a change (1 to 6); three also carry a named risk — by: maintainer
- 2026-12-11 — accepted risk: the count may settle near 1.4 and not under 1, because merge questions stay his whatever is switched on; the target stays under 1 and the result is read by kind — by: maintainer
- 2026-12-11 — accepted risk: the one-press parts serve a state the stand-ins are meant to end; they pay off during the trial and wherever a repository is kept at drafts — by: maintainer
- 2026-12-11 — accepted risk: bringing branches up to date may not lower the count; it stays off until its own figures show that it would — by: maintainer
- 2026-12-11 — The touch table: change and overrule sit in the middle row, which never rides 12 hours, and the 12-hour ride opens only from a touch made for one of the table's acts — by: maintainer
- 2026-12-11 — builder check, settled as small: the engine part names each new field and capability and the hub pins it from a captured event; the setting lines (`/set deputy drafts rule N`, `/set branches-up-to-date on rule N`, `/set count-mark here`; `on` keeps meaning answers); a branch is brought up to date by the engine's existing step, before each Build visit with a branch and each Test run; the replay is the hub's from stored events and every other figure is the engine's; a question is one held event that reached him — by: model
- 2026-12-11 — builder check: a merge rides the middle row only when its question's one reason is no-merge-grant; any other merge and any unknown answer fall under "Rules and grants"; priority and put-back are ordinary answers — by: maintainer
- 2026-12-11 — builder check: a ride is a cookie and a stored row per browser, the table is one per instance, and End now ends the rides and approval windows in every browser on this hub — by: maintainer
- 2026-12-11 — The 12 parts and their 20 blocker rows are right as shown: 5 engine parts and 7 hub parts, "Answer in one press" last, the 3-part chain left uncut — by: maintainer
- 2026-12-11 — The design, its 12 parts, their blockers and the estimate are approved for filing — by: maintainer
- 2026-12-11 — File without planning: plan-at-specify stays off for this filing, because five of the seven hub parts read shapes their engine parts have not written yet — by: maintainer
- 2026-12-11 — part check not run at filing in thn-inc/dispatch: the folder's 22 readers are used — by: model
- 2026-12-11 — blockers check at filing in thn-inc/dispatch: 9 rows checked, 7 flagged (six collide, one beside a high-risk part); the blockers are kept as approved, and each body names the extra shared files — by: maintainer
- 2026-12-11 — open records that name the same files as parts 8, 9, 10 and 12 add no wait: the parts are kept as approved, and each body names the related records — by: maintainer
- 2026-12-11 — risk flags kept at filing: migrations and auth on "When a passkey touch is asked"; auth on the three parts that post a setting line; irreversible-side-effect on "Answer in one press" — by: maintainer
- 2026-12-11 — each browser has its own touches: the 10-minute choice reads a touch time stored per browser, in place of the passkey's own last-used time, which a synced passkey stamps from any device; this departs from "as today" in Approaches A and in screen 4's "Which touch counts", and only tightens — by: maintainer
- 2026-12-11 — filed in thn-inc/dispatch: parent #3913 and parts #3914 (The Clean accepts replay), #3915 (Count from now on the Stand-ins page), #3916 (When a passkey touch is asked), #3917 (The worker's account on the answer card), #3918 (The deputy's levels on the Stand-ins page), #3919 (Branches up to date on the Stand-ins page), #3920 (Answer in one press); five parts left for thn-inc/claude-tweaks; plan at specify off — by: model
- 2026-12-11 — the filing's red-team left 25 open points in the seven bodies; each was settled in the body on the stricter or the design's own reading, none changing a part's name, size or blockers — by: model
- 2026-12-11 — settled in #3916: a ride is stamped only while "Ordinary answers" is set to 12 hours and only by a touch for an act of the three rows; saving the table ends every ride; a ride needs no open approval window but is refused whenever approval windows are off; the migration fills each window's touch time from its passkey's last use, so landing gives no window a fresh touch — by: model
- 2026-12-11 — settled in #3919, departing from the storyboard: the behind-main line reads "In the last 30 days:" in place of "Since it landed:", as the builder check's 30-day window says; the storyboard's screen 5 is corrected — by: model
- 2026-12-11 — settled in #3920: no one-press button when the card has both a usual accept and a draft, a worker's reading or a reviewer's open note; the accept button needs the question marked as needing no reading; the one-press change reads the "Work for a worker" row, which cannot ride longer than 10 minutes; a note a model drafted from a worker's or reviewer's words is an accepted risk bounded by his reading it whole before the press — by: model
- 2026-12-11 — settled in #3918 and #3915: "drafts" is offered only when every running engine of the repository knows it, and the setting route refuses the line otherwise; "Count from now" is offered when at least one running engine knows the mark — by: model
- 2026-12-11 — File without planning at filing in thn-inc/claude-tweaks: plan-at-specify stays off for this filing, the answer passed on by the session that orchestrates the order under the owner's 2026-12-11 grant — by: maintainer
- 2026-12-11 — part check not run at filing in thn-inc/claude-tweaks: the folder's 22 readers are used — by: model
- 2026-12-11 — blockers check at filing in thn-inc/claude-tweaks: 6 rows checked, 6 flagged (six collide on files the rows do not name, five beside a high-risk part), and one pair no row carries ("A stop posts the worker's card on the issue" and "The deputy's drafts level" both edit end.js); the blockers are kept as approved, the pair gets no link, and each body names the extra shared files — by: maintainer
- 2026-12-11 — open records in thn-inc/claude-tweaks that name the same engine files as the five parts (#6930, #6891, #6880, #6879, #6848, #6793, #6744, #6694, #6618, #6499, #6466) add no wait: the parts are kept as approved, and each body names the related records — by: maintainer
- 2026-12-11 — risk flags kept at filing in thn-inc/claude-tweaks: auth and public-contract on "The count's mark in the engine" and "The deputy's drafts level"; public-contract on "Held questions carry the worker's card and the item's title"; auth and irreversible-side-effect on "A stop posts the worker's card on the issue"; auth, public-contract and irreversible-side-effect on "Branches up to date in the engine" — by: maintainer
- 2026-12-11 — names the engine parts fix for the hub parts: capabilities count-mark, questions-carry-card, deputy-drafts and branches-up-to-date (rule 1); the mark's set event carries markedAt and its counts travel on a new event kind, counted; a held event carries the worker's account as the object about (title, card, reading, reviewerNote, openNotes); a draft is deputy.draft with outcome drafted, the day's use is deputy.day, and the tally is draftUse and draftOutcome on later events; a visit's started event carries branchState and a held event behindVisits — by: model
- 2026-12-11 — filed in thn-inc/claude-tweaks: parent #6952 and parts #6953 (The count's mark in the engine), #6954 (Held questions carry the worker's card and the item's title), #6955 (A stop posts the worker's card on the issue), #6956 (The deputy's drafts level), #6957 (Branches up to date in the engine); the symbolic blocker lines of thn-inc/dispatch #3915, #3917, #3918, #3919 and #3920 now name them, and each got ready back; plan at specify off — by: model
- 2026-12-11 — the filing's red-team left 48 open points in the five engine bodies; each was settled in the body on the stricter or the design's own reading, none changing a part's name, size or blockers — by: model
- 2026-12-11 — settled in #6953: the counts travel on a new event kind, counted, because a measured event is a reading at 10, 20 or 30 items; the mark in force is read from the engine's own set events; an item whose land time equals the mark's counts; a later mark always replaces the earlier one, and an edited mark comment ends the count — by: model
- 2026-12-11 — settled in #6954: the worker's reading is read again from the saved card, because the engine cuts it to 200 characters when it reads the card; the object about is left out whole when the event's line would pass 60,000 bytes; the deputy is shown the question without the new passage — by: model
- 2026-12-11 — settled in #6955: the comment's heading says it is the last card a worker handed on, its age is not checked; an edit GitHub refuses falls back to a new comment, and a card failure never keeps the claim or the folder — by: model
- 2026-12-11 — settled in #6956, departing from Approaches A and the storyboard's "one call per item, which a pass uses": the deputy's call stays as the code has it, where a pass does not stop a call on a later, different hold of the item, and a draft uses the item's one answer as an answer does; the storyboard's sentence is corrected — by: model
- 2026-12-11 — settled in #6956, departing from "an engine that does not know a level treats the deputy as off": an engine older than the part cannot read the drafts line, so a deputy line posted before it stays in force there; the part cannot change a released engine, so the settings issue's text and the release note say to post /set deputy off first, and the hub offers drafts only where every running engine knows it — by: model
- 2026-12-11 — settled in #6957: a Test run's branch state rides on its finished event, since the Test step writes no started event; an open pull request on the checkpoint means the update is not attempted; a question keeps the brought-up-to-date line for every update since the item's previous question; the report counts Test runs that failed right after an update — by: model
