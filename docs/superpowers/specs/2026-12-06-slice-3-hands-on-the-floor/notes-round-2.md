# Perspective notes — round 2
Status: done

## 2.1 — user — serious
> NOTE: serious
> WHERE: Screen 1 (Merge card, "you are asked to accept it afterwards"), screen 5 ("Clean accepts" condition "no guarded file touched"), and the Measure
> NOTE-TEXT: A guarded-file item reaches him twice: once at Merge, where he reads the diff, and again at Accept, because the stand-in may not accept an item that touched a guarded file. The Measure's list of what still reaches him names guarded-file merges but not their acceptances, and no screen shows what that second card looks like when he has just read and merged the same diff.
> WHY: Guarded files were 4 of 9 merges and are growing, so this kind alone costs about 0.9 questions per item before any Build-side hold. "Under 1" is then out of reach, and he is asked about a diff he approved minutes earlier.
Outcome: changed — storyboard screens 4 and 5 and frame Measure: the stand-in may accept a guarded-file item when he answered its merge himself, so such an item reaches him once

## 2.2 — user — serious
> NOTE: serious
> WHERE: Screen 4, the [ Change ] and [ Take out ] buttons on each "Answered for you" row
> NOTE-TEXT: The rows have no note field and no Submit, although screen 1 says a note is needed for both answers and that Submit is separate so a stray tap answers nothing. The rows also show no item title and no link to the diff, so he cannot tell from the list what was accepted for him.
> WHY: Overruling is his only check on a stand-in, and as drawn he cannot give a Change its note. Inside the 10-minute passkey window, one stray tap on a phone would revert a change on main and switch the stand-in off.
Outcome: changed — storyboard screen 4: each row shows the item's title and a link to the diff, and one "Overrule" button opens the answer form with a note field and Submit

## 2.3 — user — minor
> NOTE: minor
> WHERE: Screen 2, the states after Submit
> NOTE-TEXT: Only success and "engine not there" are drawn. There is no state for the hub failing to post the comment (authorization lapsed, GitHub unreachable), or for the engine picking the answer up and being unable to carry it out (a conflict with main or red CI since the card was written; the card's "Checked by code" facts carry no time). "Answer again: the newest answer wins" also sits on a card described as read only, with no buttons.
> WHY: He would believe a question is answered when it is not. To change his mind he would have to go to the issue, which the first goal says he never needs to do.
Outcome: changed — storyboard screen 2: new states for "not sent" (with Connect GitHub and Try again) and for main having moved since the card was written; "Answer again" is a button; the card's checked facts carry a time

## 2.4 — user — minor
> NOTE: minor
> WHERE: Screen 4 ("It counts as overruling the stand-in, which then switches itself off") and the board banner on screen 1
> NOTE-TEXT: Any Change or Take out within 7 days switches the stand-in off, even when his reason is a later change of mind and not a wrong answer, and the buttons do not say so. It is also unsaid whether a crossing answer that agrees with the stand-in counts as overruling. The banner and the "is off" line name the stand-in without its repository, though stand-ins are set per repository.
> WHY: He either avoids pressing Change to keep the stand-in on, or loses it by surprise. He then cannot tell which repository's stand-in to switch on again, and the "overruled" count stops meaning "the stand-in was wrong".
Outcome: changed — storyboard screens 1 and 4: the stand-in no longer switches itself off, so the board notice is gone; the overrule form offers a tick to switch it off; an agreeing answer is not counted; the card names the repository

## 2.5 — user — minor
> NOTE: minor
> WHERE: Screen 1, Merge card: "Reviewer's reading … Yes." next to "Read the diff first: nobody has judged it for you."
> NOTE-TEXT: The card quotes a reviewer saying "Yes" about the change and then says nobody has judged it. On the one kind of card meant to have no usual answer, the quoted "Yes" reads like one.
> WHY: He may take the "Yes" as the judgment and press Merge on a guarded file without opening the diff, which is the exact reading this card exists to make him do.
Outcome: changed — storyboard screen 1: "Read the diff first" now stands above the reviewer's text, which is labelled "A model's summary, not a check" and no longer opens with "Yes"

## 2.6 — user — minor
> NOTE: minor
> WHERE: Frame Problem ("57% of its first period waiting for him") against screens 1 and 2
> NOTE-TEXT: Every screen starts with him already looking at the board. Nothing shows how he learns that a question has arrived, or that a stand-in switched itself off, when the hub is not open.
> WHY: Answering becomes one press, but the wait before he looks is untouched. The under-2-minutes figure measures only answer to effect, so the floor can still stand idle for hours with the measure looking good.
Outcome: changed — storyboard screen 1 and frame Measure: a new engine question notifies him as a session's question does today, and the share of the loop's time spent waiting for him is reported

## 2.7 — smallest — minor
> NOTE: minor
> WHERE: Screen 5, the stand-in "Old merge grants" (and its rows on screen 4)
> NOTE-TEXT: The frame calls this kind of question "a backlog that ends by itself", yet the storyboard gives it a permanent stand-in with its own conditions, daily limit, off switch and replay. The smallest version drops it and lets those merges be answered with one press from the board (screens 1 and 2) until the backlog runs out.
> WHY: The engine gains a second rule that has nothing left to answer once the backlog is gone. Dropping it loses roughly 14 one-press answers (the storyboard's own count over the last 30 merged items) and a lower number in the 30-item window, but no lasting reduction.
Outcome: changed — storyboard screens 4 and 5 and frame Measure: the "Old merge grants" stand-in is dropped; that backlog ends by itself and is answered from the board

## 2.8 — smallest — minor
> NOTE: minor
> WHERE: Screen 6, the line view, "The engine's order becomes: priority first, then granted to merge, then the oldest grant", and Set aside's "finishes the current step, lets the item go and keeps the branch"
> NOTE-TEXT: Goal 4 only moves where he clicks: grant, hold and prioritise without touching labels. The smallest version is three controls on the existing item's card plus the "Waiting for a grant" list, moving labels the engine already reads. The new ordering rule, the release of an item mid-work and the numbered "in line" list are engine changes that no goal asks for, and no number in the measure counts them.
> WHY: Scheduling and release changes enter the engine under a goal about the hub, with nothing reported to show they worked. Dropping them loses the view of where an item stands in line, and leaves priority and set aside with whatever effect the labels have today, which the storyboard does not state.
Outcome: changed — storyboard screen 6: Set aside is offered only on an item waiting in line, so nothing is released mid-work; the order rule and the numbered line stay, because goal 4's "prioritises" needs an effect he can see

## 2.9 — smallest — minor
> NOTE: minor
> WHERE: Screen 4, "For 7 days after an acceptance, whoever gave it, the item keeps the engine's two existing answers"
> NOTE-TEXT: Goal 2 needs a way to overrule only an answer a stand-in gave. "Whoever gave it" also reopens his own acceptances for 7 days, which no goal asks for. The smallest version keeps Change and Take out open only on stand-in acceptances.
> WHY: Every accepted item stays in a new "done but still answerable" state for a week, and the engine and hub must track that for all of them. Dropping it loses his ability to reverse his own accept from the hub.
Outcome: declined — the 7-day window stays on his own acceptances too: one rule instead of two, it is his way back after a mistaken tap, and he confirmed it on 2026-12-07

## 2.10 — smallest — minor
> NOTE: minor
> WHERE: Screen 5, "Had it been on, over the last 30 accepted items: it would have answered 22…" (both stand-ins)
> NOTE-TEXT: No goal needs this replay, and the measure starts counting only after he switches the stand-ins on. It requires applying the "needs no reading" rule to past questions that never carried the mark. The smallest version shows the rule's conditions and the limit, and leaves the frame's own figure (11 of 15 acceptances unchanged) as the evidence.
> WHY: A backward-looking calculation is built for a decision he makes once per stand-in. Dropping it loses the per-repository evidence before he switches on; the daily limit and the 7-day overrule still bound a wrong guess.
Outcome: changed — storyboard screen 5: the numbers before switching on stay, but count only questions that carried the mark when they were asked, so nothing is worked out backwards

## 2.11 — smallest — minor
> NOTE: minor
> WHERE: Screens 1, 4 and 5, "switches itself off when you overrule one" and the board banner that reports it
> NOTE-TEXT: The goals ask for limits he set and a list he can overrule; they do not ask for a stand-in that switches itself off after one overrule. The smallest version keeps the daily limit and the overrule and drops the self-off and its banner.
> WHY: Each overrule sends every question of that kind back to him until he switches the stand-in on again with a passkey touch. That works against the measure and turns a one-time setup into a recurring action. Dropping it loses the automatic brake on a rule that is misjudging, leaving only the daily limit and his own switch.
Outcome: changed — storyboard screens 1, 4 and 5: the self-switch-off and its board notice are dropped; the daily limit and his own switch remain

## 2.12 — ownership — serious
> NOTE: serious
> WHERE: Screen 5 (Stand-ins) and the table rows "A stand-in's settings" and "A stand-in's conditions, its count, its off switch"
> NOTE-TEXT: On or off has two writers: his line on the "Engine settings" issue, and the engine switching the stand-in off by itself. The storyboard does not say where the engine records its own switch-off or the day's count. It shows "engine · mac-1" and "Engine machines" in the plural, so nothing says whether that state is per machine or shared, or whether it outlasts a restart.
> WHY: If the switch-off lives only in one engine's memory, a restart or a second machine re-reads his older "on" line and the stand-in answers again without him. The daily limit also becomes a limit per machine. Both break "a stand-in never widens itself" and "until you switch it on again".
Outcome: changed — storyboard screen 5 and "Who owns what": on or off has one writer, his newest line on the "Engine settings" issue; the engine writes one line there per stand-in answer and reads the day's count from them, so it holds across restarts and machines

## 2.13 — ownership — serious
> NOTE: serious
> WHERE: Rule 1, screen 0 step 2, the last line of screen 4, and the table rows "An answer" and "The passkey"
> NOTE-TEXT: The engine checks only that a comment comes from an admin account, so the passkey touch that makes a hub answer his is visible to the hub alone. The hub also enforces the 10-minute window on itself. The hub therefore owns the proof for every answer, settings line and label it posts, which contradicts "the hub cannot make a stand-in answer anything". The storyboard also never says which account the engine writes its questions and stand-in answers as.
> WHY: The first anti-goal then rests on a part the table describes as only showing and posting. If the engine writes under his login, the issue cannot tell his word from a stand-in's by author, only by what the comment says.
Outcome: changed — storyboard rules, screen 0 and "Who owns what": the engine writes as the Dispatch app's bot and he under his own login; the design says plainly that the hub is trusted with his approval and what bounds it (two repositories, comments and labels, a passkey window, the "via Dispatch" mark, his to take back). The risk that remains, a hub that is broken into answering as him within those bounds, is accepted for this way; step 5 weighs the way where the engine checks the passkey itself

## 2.14 — ownership — minor
> NOTE: minor
> WHERE: Rule 2 ("The engine decides what needs reading"), the conditions of "Clean accepts" on screen 5, and the table row "A question"
> NOTE-TEXT: The table gives "needs no reading" to the engine, but two of its three inputs (review left no note, the reviewer read "nothing sensitive") are outputs of the Review step, a model. The third input, the guarded and screen path lists, belongs to the project card, which has no row in the table.
> WHY: Whether a question reaches him is in effect decided by Review and by whoever can edit the card. A change to either widens what a stand-in answers without touching the stand-in's settings or passing his passkey.
Outcome: changed — storyboard "Who owns what": the reviewer's summary and verdict (Review, a model) and the guarded and screen path lists (the project card, changed only through a pull request he merges) each have a row

## 2.15 — ownership — minor
> NOTE: minor
> WHERE: Screen 6, "Set aside", against the held questions of screens 1 and 4
> NOTE-TEXT: Set aside is a label and a held question is the engine's hold event, and nothing says which governs an item that has both. It is unsaid whether a stand-in or an answer already posted still acts on a set-aside item held at Merge or Accept. It is also unsaid which part keeps the station the item left, so that "Put back" knows where it resumes.
> WHY: An item he set aside could still be merged or accepted for him. Or an answer he gave could sit unexecuted with the board showing neither state.
Outcome: changed — storyboard screen 6: Set aside is not offered on an item the engine is working on or holding with a question; those are stopped as today

## 2.16 — ownership — minor
> NOTE: minor
> WHERE: Screen 6, "In line: the engine takes the top one next" and "in line: 1st of 14", and the table row "Grant, priority, set aside"
> NOTE-TEXT: The labels are the owner and the engine applies the order rule, but no part is named as owner of the line the hub shows: which items are in it, and in what order. The hub must either recompute the engine's rule from the labels or be sent the line by the engine, and the storyboard says neither.
> WHY: If the hub recomputes, the rule lives in two places. The position shown and the promise "takes the top one next" can then disagree with what the engine picks, most easily across two repositories or two machines.
Outcome: changed — storyboard screen 6 and "Who owns what": the engine owns the line and publishes it with its events; the hub shows that list with its time and never works the order out

## 2.17 — ownership — minor
> NOTE: minor
> WHERE: Screen 4, the third entry (merged by "Old merge grants", then "accepted for you at 19:58"), and "switches itself off when you overrule one" on screen 5
> NOTE-TEXT: One item can carry two stand-in answers, a merge and an acceptance, but the only overrule buttons sit on the acceptance. Nothing says which stand-in a Take out or Change there counts against. "Old merge grants" has no answer of its own that he can overrule after the fact.
> WHY: The off switch of "Old merge grants" is either unreachable or fires by an attribution rule nobody owns. The "overruled" count in the measure cannot then be split by kind of question as the frame promises.
Outcome: changed — storyboard screens 4 and 5: with one stand-in left, an item carries at most one stand-in answer, and an overrule is counted against it

## 2.18 — token-cost — serious
> NOTE: serious
> WHERE: Storyboard rule "No model runs for any of this"; the "Reviewer's reading" and "the reviewer read 'nothing sensitive'" lines on screens 1, 4 and 5; anti-goal "No speed bought with spend"
> NOTE-TEXT: The design never says the Review step already emits a plain-language reading of the change and a "nothing sensitive" verdict today. Both are a model's output, and "needs no reading" (so every pressed button and every stand-in answer) depends on the verdict. If Review has to be asked for either one, its prompt and output grow on every item, including items no stand-in ever touches.
> WHY: The zero-token claim would then be false in the one place it matters. The cost moves into Review, where it is paid on all items and shows up only later as drift in spend per merged item, with 0.005 points of headroom.
Outcome: changed — storyboard rules: the reviewer's summary and its verdict are written by the Review step today and already appear in today's questions; the rule now reads "No new model call"

## 2.19 — token-cost — minor
> NOTE: minor
> WHERE: Screen 6, "Set aside" ("it finishes the current step, lets the item go and keeps the branch") and "Put back"
> NOTE-TEXT: Finishing the current step can be most of a Build worker's spend, on an item he has just said he does not want now. The design does not say whether Put back resumes from the kept branch or starts Build again from the top.
> WHY: If Put back restarts, every set-aside of a working item pays for the same Build twice. A one-tap Set aside on a phone makes that more frequent than moving a label did.
Outcome: changed — storyboard screen 6: Set aside applies only to an item waiting in line, so no step is paid for and Put back only returns it to the line

## 2.20 — token-cost — minor
> NOTE: minor
> WHERE: Screens 1, 3 and 4, the Change button and "use the reviewer's note"; screen 7, "a worker gets the issue's title and body"
> NOTE-TEXT: Change is the only answer that spends tokens (a full trip through Build, Test and Review). The design makes it one tap with a pre-filled note and keeps it open for 7 days on every acceptance, yet no card shows that it costs a trip. The note also lives in a comment, so the design does not say how it reaches the Build worker, what bounds its length, or whether a second trip carries both notes.
> WHY: Lower friction on the costliest answer can raise trips per item. The only bounds are the existing two-trip limit and a spend figure read after 30 items.
Outcome: changed — storyboard screens 1, 3 and 4: every Change button says "one more trip"; the note is limited to 2,000 characters, the limit a Build worker's note has today

## 2.21 — token-cost — minor
> NOTE: minor
> WHERE: Measure, "total spend per merged item (0.049 points in the first period; not above 0.054)"
> NOTE-TEXT: The design does not say whether spend on items that were stopped, taken out, set aside mid-work or sent back by an overrule counts in the numerator. It also names no action if the figure passes 0.054, and no reading before the 30 items are complete.
> WHY: Wasted trips caused by faster or stand-in answers could sit outside the figure. A breach would only be seen after the whole period's tokens are spent.
Outcome: changed — frame Measure: the spend figure is the report's total spend per merged item, with stopped items and every worker counted, read at 10, 20 and 30 items

## 2.22 — token-cost — minor
> NOTE: minor
> WHERE: Screen 5, "Had it been on, over the last 30 accepted items: it would have answered 22"
> NOTE-TEXT: This figure needs the "nothing sensitive" reading and the review-note state for 30 past items. The design does not say those were recorded at the time.
> WHY: If they were not, the page either cannot show the figure he is meant to read before switching on, or a model must re-read 30 old diffs to produce it, which breaks the no-model rule.
Outcome: changed — storyboard screen 5: with 2.10, the numbers come only from questions marked when asked; no old diff is read again

## 2.23 — token-cost — minor
> NOTE: minor
> WHERE: Screen 7, "No engine worker is given the issue's comments ... so the extra comments cost no tokens"
> NOTE-TEXT: The claim covers engine workers only. Each item now gathers more comments (question, hub answer, stand-in answer, later Change or Take out), and Stop returns the item to Shape. The design does not say whether Shape, or any session on the v6 lane that opens the issue, reads its comments.
> WHY: Any model reader that loads the issue with comments pays for the added lines on every read, growing with the number of questions and trips, and nothing in the design bounds it.
Outcome: changed — storyboard screen 7: the claim is narrowed to the engine's workers and the Shape step, which read an issue's title and body and not its comments

## 2.24 — introduction — serious
> NOTE: serious
> WHERE: "How it arrives" steps 1 to 3, against screens 1, 3 and 7 (the "needs no reading" mark and the usual answer)
> NOTE-TEXT: The arrival list never says which step makes the engine start writing the "needs no reading" mark and the usual answer, though screens 1, 3, 5 and 7 all depend on them; step 1 is described as polling only. It also does not say what a card shows for a question without the mark: one already open on the first day, or one asked by an engine not yet updated. Screen 1's card already names the stand-in "Clean accepts", which only arrives in step 3.
> WHY: Step 2 could ship with no pressed button and no usual answer, missing the first goal. Or the hub fills the gap by guessing the mark itself, which breaks the rule that the engine decides what needs reading.
Outcome: changed — storyboard "How it arrives" and screen 1: the engine writes the mark in step 2, with the hub's answers; the usual answer is already in today's questions; a question with no mark shows nothing pressed, and the hub never works the mark out

## 2.25 — introduction — minor
> NOTE: minor
> WHERE: Screen 0 step 3 ("Engine machines: Nothing to do"), against screens 5 and 6 and the owner table
> NOTE-TEXT: Half-minute polling, the mark, reading the "Engine settings" issue, the stand-ins and the new line order are all engine changes. Each engine machine therefore needs a newer engine before the hub pages mean anything, and nothing drawn shows the hub knowing which engine version a machine runs. "Nothing to do" is true only for posting an answer.
> WHY: He can switch a stand-in on, or rely on the new line order, against an engine that never reads the setting. The page says "on", nothing is answered for him, and the measure's 30 items start counting from a day when no stand-in was running.
Outcome: changed — storyboard screens 0, 5 and 6: "nothing to do" now covers answering only; the Stand-ins page shows whether each machine's engine reads stand-ins and greys out "Switch on" when none does; the line says when an engine does not publish it yet

## 2.26 — introduction — minor
> NOTE: minor
> WHERE: Screen 5, "Had it been on, over the last 30 accepted items", and "He switches one on after reading what it would have answered"
> NOTE-TEXT: The preview is his only basis for switching a stand-in on, but the last 30 items were asked before the mark existed. The storyboard does not say whether the engine can work the mark out backwards from old events. That includes the reviewer's "nothing sensitive" reading, if Review does not already record it.
> WHY: On the day stand-ins arrive, the preview is either empty or rebuilt by a different rule than the one the stand-in will apply. He then switches on blind, or waits another 30 items before the order starts to pay.
Outcome: changed — storyboard screen 5 and "How it arrives": the page counts from the questions marked since step 2, so the numbers exist when the stand-in arrives and follow the rule it will apply

## 2.27 — introduction — minor
> NOTE: minor
> WHERE: Screen 5 "Old merge grants", the Measure ("a backlog that ends by itself"), and "How it arrives" step 3
> NOTE-TEXT: This stand-in targets a backlog the frame says is shrinking by itself, yet it arrives third and starts off. The storyboard also does not say whether switching a stand-in on answers the questions already waiting on the board, or only ones asked afterwards.
> WHY: By the time he may switch it on, most old-grant merges may already have been answered by hand. If waiting questions are excluded, he still clears the day-one board himself, and the measured drop reflects the backlog ending rather than the stand-in.
Outcome: changed — storyboard screen 5: "Old merge grants" is dropped; switching the stand-in on also answers the marked questions already waiting, up to the day's limit, and the button says how many

## 2.28 — introduction — minor
> NOTE: minor
> WHERE: Screen 0 step 2 ("Connect GitHub"), and screen 5 (the repository's "Engine settings" issue, the "claude-tweaks ▾" selector)
> NOTE-TEXT: Two things must exist before the first day and neither is drawn: the GitHub authorization that "Connect GitHub" approves, allowed on both repositories, and an "Engine settings" issue in each repository that the engine can find. Stand-ins are switched per repository, but the measure speaks of one day "he switches the stand-ins on".
> WHY: The two-minute setup stalls on a step with no owner, or a Switch on has nowhere to post. With two repositories and two stand-ins, the 30-item count has no single start day.
Outcome: changed — storyboard screens 0 and 5 and frame Measure: the approval is of the Dispatch app, already installed on both repositories; the engine opens the "Engine settings" issue the first time it runs in a repository; the 30 items are counted per repository from its switch-on day

## 2.29 — introduction — minor
> NOTE: minor
> WHERE: Screen 6, "The engine's order becomes: priority first, then granted to merge, then the oldest grant"
> NOTE-TEXT: This changes the line's order on the day step 4 arrives, for every item already in line and without him pressing anything. Today's order is not stated, nor which existing labels the words "priority" and "set aside" map to. Items that already carry such labels are reordered or shown as set aside from that moment.
> WHY: The engine's next pick changes on arrival day with no announcement. During the switch, an engine still on the old order takes a different item than the hub's "in line: 1st of 14" shows.
Outcome: changed — storyboard screen 6: today's order is stated, priority uses the labels the repositories have today (high, medium, low), set aside is one new label, and the line says once from which day the order changed and how many items moved
