# Perspective notes — round 3
Status: done

## 3.1 — user — serious
> NOTE: serious
> WHERE: Storyboard screens 1 and 3, against Goal 1 ("answers every engine question from the hub, in one action, with the usual answer already shown") and the Measure's three kinds of question
> NOTE-TEXT: The storyboard draws only a guarded-file merge, a clean acceptance and an acceptance with a note. It never draws a Build-side hold (ceiling, third trip back, no valid card) or a merge whose grant is older than the card's start, so their buttons, usual answer and reading are unsaid. A hold such as "no valid card" may not be answerable by a button at all.
> WHY: By the frame's own count these are two thirds of today's questions and most of what is left once the stand-in takes clean acceptances. If the maintainer still ends up on the issue for them, the promise fails on the questions he will see most.
Outcome: changed — storyboard screen 3 (new): a Build, Test or Review hold and an old-grant merge are drawn as cards, each with the engine's own rule for the hold, the answers it offers and the worker's card text

## 3.2 — user — minor
> NOTE: minor
> WHERE: Screen 4 "Answered for you" and the board's line "Answered for you, last 7 days: 6 · none overruled"
> NOTE-TEXT: A stand-in answer does not notify him, and the board's rolling seven-day count does not show which answers are new since he last looked. Nothing warns him when an answer's "open to you until" date is about to pass.
> WHY: He must remember to open the list and re-scan it, and an acceptance he would have overruled can leave its window unseen. "None overruled" then reads as approval when it may mean he never looked.
Outcome: changed — storyboard screens 1 and 5: the board line and the list say how many answers are new since he last opened the list; no notice per answer and no warning before a window closes, since those would bring back the interruptions the stand-in removes

## 3.3 — user — minor
> NOTE: minor
> WHERE: Screen 6, the line and the item's card, after he grants, changes priority or sets aside
> NOTE-TEXT: Screen 2 shows "picked up by the engine" for an answer, but nothing equivalent is drawn here. The line is "as the engine last saw it", so after he presses "high" the item can still sit at its old place, with no word on when the engine publishes again. An item with no priority label has no stated place in the order or pressed button, and an item in work shows where it is but no control to stop it.
> WHY: He cannot tell whether his grant or priority worked or was lost, so he checks the labels on GitHub, which is the trip Goal 4 removes. To stop an item mid-build he has to know, untold, that he must take the build grant away.
Outcome: changed — storyboard screen 7: the card shows when the engine saw each label, an item with no priority label counts as medium and says so, and an item in work shows the way to stop it

## 3.4 — user — minor
> NOTE: minor
> WHERE: Screen 6 "Waiting for a grant" rows, and the board header in screen 1
> NOTE-TEXT: A grant is decided from a number, a size and a title. Unlike every answer button, "Grant build and merge" has no line saying what it hands over (for instance that a guarded-file merge still comes back to him), and inside the passkey window it appears to act on one tap, next to "Grant build". The board shows no count of items waiting for a grant and no link to the line.
> WHY: He either opens the issue on GitHub to learn what he is granting or grants blind, and one stray tap on a phone can grant merge. Items can wait for a grant unnoticed, which is waiting-for-him time the board never shows.
Outcome: changed — storyboard screens 1 and 7: each grant button says what it hands over, a grant takes a Submit like an answer, the row opens the item's text, and the board counts the items waiting for a grant

## 3.5 — user — minor
> NOTE: minor
> WHERE: Screen 1, the guarded-file merge card ("Read the diff first: nobody has judged it for you · open the diff ↗")
> NOTE-TEXT: The one question the card tells him to read before answering sends him out to GitHub for a diff of +3 −2 in 2 files, then back to the hub to press Merge and Submit and perhaps touch the passkey. The frame expects more of these now that skill and agent prose is guarded.
> WHY: For the kind of question that is growing, the round trip to GitHub remains, and on a phone it is the slowest part of answering. The friction the frame set out to cut moves from typing to reading.
Outcome: changed — storyboard screen 1: a diff of up to 200 changed lines is shown on the card, folded by file; a larger one keeps the link

## 3.6 — user — minor
> NOTE: minor
> WHERE: Screen 1's pre-pressed Accept with one Submit, and Screen 5's "22 marked 'needs no reading', and you accepted all 22 unchanged"
> NOTE-TEXT: The storyboard says Submit is separate "so that one stray tap on a phone answers nothing". On a pre-pressed card inside the 10-minute passkey window, one tap on Submit is the whole answer. Those one-tap acceptances then become the figure shown to him as the reason to switch the stand-in on.
> WHY: He may read "you accepted all 22 unchanged" as 22 judgments when many were the default going through, and hand the stand-in more trust than the number supports.
Outcome: changed — storyboard screens 1 and 6: no button is pressed in advance, so every acceptance the Stand-ins page counts is a choice he pressed himself

## 3.7 — smallest — minor
> NOTE: minor
> WHERE: Screen 6 and step 4 of "How it arrives": the published line and "the engine takes priority first"
> NOTE-TEXT: Goal 4 is about where he acts (grant, hold and prioritise from the hub instead of on GitHub labels), and the item's card with its three controls plus the "Waiting for a grant" list already meets it. The smallest version drops the engine's new take order (high before medium before low, "6 items moved") and the ordered "In line" list the engine must publish. Dropping them loses his view of where an item stands and any effect of priority on what the engine takes next, an effect it does not have today either.
> WHY: Nothing in the problem or the measure asks for a scheduling change, and no reported number shows whether it worked. It arrives inside the 30-item count and can push old low-priority grants behind newer items, so the backlog the measure says "ends by itself" drains on a different schedule than the first period's.
Outcome: declined — the line and the order stay, as decided for 2.8: a priority button that changes nothing would be a false control. The order is now a switch he turns on (3.24), and the report names the day it changed

## 3.8 — smallest — minor
> NOTE: minor
> WHERE: Screen 5, last paragraphs: the engine writes one line per stand-in answer on the "Engine settings" issue, and the day's count is those lines
> NOTE-TEXT: Each stand-in answer is already a bot comment on the item's issue and an engine event that the hub lists, so this is a third record of the same answer. The smallest version keeps the settings issue for his on/off and limit lines only, and counts the day's answers from the engine's own events. Dropping the per-answer line loses a limit that holds across machines, and the frame does not say there is more than one engine machine per repository.
> WHY: The issue that holds his setting gains a line for every answer, up to 20 a day, so finding "his newest line" means reading past a growing pile of engine lines. A second list of stand-in answers can also disagree with the one on screen 4.
Outcome: changed — storyboard screen 6 and "Who owns what": the engine no longer writes a line per answer on the "Engine settings" issue; each engine counts its day's answers from its own events, so the limit is per engine machine

## 3.9 — smallest — minor
> NOTE: minor
> WHERE: Screen 4: "For 7 days after an acceptance, whoever gave it... His own acceptances show the same two on the item's card"
> NOTE-TEXT: Goal 2 needs him to overrule the stand-in's answers; nothing in the goals needs a 7-day Change and Take out window on acceptances he gave himself. The smallest version offers the window only on stand-in acceptances. Dropping it for his own loses a way to change his mind from the hub, and the storyboard does not say whether he has that today.
> WHY: Every accepted item, not only the stand-in's, becomes "done but still answerable" for a week. That is more engine state to build and test than the stand-in requires, added to the 4 of 15 acceptances he already read.
Outcome: declined — the 7-day window stays on his own acceptances, as he decided for 2.9: one rule instead of two, and his way back after a mistaken tap

## 3.10 — smallest — minor
> NOTE: minor
> WHERE: Screen 5: "Switch on · answers 3 waiting now" and "Switching it on also answers the marked questions already waiting, up to the day's limit"
> NOTE-TEXT: The smallest version has the stand-in answer only questions asked after it is switched on. The few already waiting sit on the board with Accept pressed, one Submit each. Dropping the catch-up loses those few presses, once per repository.
> WHY: It is a second path through the stand-in (old questions, the limit applied to a batch, a live count on the button) for a one-time saving. It also puts answers into the first day's numbers for questions that had already reached him.
Outcome: changed — storyboard screen 6: the stand-in decides when a question is asked; switching it on answers nothing that already waits, and the page says how many such questions stay his

## 3.11 — smallest — minor
> NOTE: minor
> WHERE: Screen 1: the already-pressed button on questions marked "needs no reading", and the rule "A button is already pressed only on..."
> NOTE-TEXT: Once the stand-in is on, marked questions no longer reach him, so the pressed state shows only between steps 2 and 3 and when the stand-in is off, over its limit or in error. The smallest version shows the usual answer as text on every card with nothing pressed. Dropping the pressed state loses one press on that shrinking set of questions.
> WHY: The only one-press path is built for the questions goal 2 removes. The questions that still reach him (guarded merges, open notes, Build-side holds) take a choice and then Submit, so the pressed state does not deliver goal 1's "one action" where it will be used.
Outcome: changed — storyboard screens 1 and 4: the pressed state is dropped; every card states the usual answer as text and nothing is pressed

## 3.12 — ownership — serious
> NOTE: serious
> WHERE: Screens 4 and 5 and the table rows "The stand-in's conditions and its answers" and "The stand-in's count for the day"
> NOTE-TEXT: One stand-in answer is written in three places: the bot's comment on the item's issue, the engine's line on the "Engine settings" issue, and the engine event the hub lists on "Answered for you". No part is named as the one that counts, and no order of writing is given. Rule 1 says an answer is a comment written as the maintainer that the engine reads, so it is also unsaid whether the engine acts on its own decision or on the bot's comment.
> WHY: A crash or a hub outage between the writes leaves an acceptance carried out but missing from the day's count or from the list. That breaks "no answer given for him goes unlisted" and the limit. If the engine obeys bot comments, anything else that posts under the same bot login can give a stand-in answer.
Outcome: changed — storyboard rules, screens 5 and 6 and "Who owns what": the stand-in's answer is one comment on the item's issue, written first and the one that counts; the engine acts on its own rule and never on a bot comment it reads; after a crash it applies the rule again and finds its comment by its marker; the hub's list is a view of the engine's events, sent again when the hub is back

## 3.13 — ownership — minor
> NOTE: minor
> WHERE: The Measure, screen 1 ("A new engine question notifies him"), the board header "6 · none overruled", and screen 5's "30 asked · 22 marked"
> NOTE-TEXT: The engine's report owns "questions reaching the maintainer" and "overruled", but the hub owns the notification and shows tallies with no owner row in the table. The storyboard does not say whether the stand-in answers in the same step that asks the question or on a later pass. It also does not say whether a change typed on the issue counts as an overrule, or how the "answers 3 waiting now" questions are counted.
> WHY: He can be notified of a question the report counts as never reaching him. The hub's overruled figure can also differ from the report's, so the measure and his experience disagree.
Outcome: changed — frame Measure and storyboard screens 1, 5 and 6: a question the stand-in answers is never asked of him and never notifies him; the tallies on the board and the Stand-ins page are the engine's; a Change or Take out by him on an item the stand-in accepted is an overrule wherever he types it

## 3.14 — ownership — minor
> NOTE: minor
> WHERE: Table row "The guarded and screen path lists" and screen 5's "Only when" conditions
> NOTE-TEXT: The lists are said to change "only through a pull request he merges", but the engine itself merges granted pull requests without a question when no guarded file is touched. Nothing says the project card is on its own guarded list, so no part owns enforcing that claim.
> WHY: A granted small item could shorten the guarded list and merge unasked. That widens what the stand-in may accept without him handing it over.
Outcome: changed — storyboard "Who owns what": the project card is guarded by the engine's code, whatever its own list says, so a change to the guarded or screen path lists always comes to him at Merge

## 3.15 — ownership — minor
> NOTE: minor
> WHERE: Screen 6 and the table row "Grant, priority, set aside"
> NOTE-TEXT: The labels own the grant, and GitHub records who put each on, but the engine is only said to "read them"; only the hub's card shows the actor. The rule that set aside applies only to an item still in line is enforced by which buttons the hub offers, from a line that is "as the engine last saw it".
> WHY: A grant label counts whoever put it on, while an answer must be under his login. A set-aside label that lands on an item the engine has just taken, or is put on directly on GitHub, has no stated effect.
Outcome: changed — storyboard screen 7 and "Who owns what": the engine counts a grant or a set-aside label only when GitHub records an admin as the one who put it on; the engine, not the hub, applies "set aside only while in line" and says on the card when the label came too late

## 3.16 — ownership — minor
> NOTE: minor
> WHERE: Screen 5, the "Engine settings" issue, and screen 6's "The line · claude-tweaks"
> NOTE-TEXT: The settings issue is opened by the engine on its first run and found by its label, and the limit is said to hold "across machines". Nothing owns there being exactly one such issue per repository. With more than one machine, nothing says which engine owns a repository's line, a given question's stand-in answer, or the confirmation that a setting was picked up.
> WHY: Two labelled issues make "his newest line there is the setting" ambiguous. Two engines can also both answer or both count toward the limit, and the page can show "on" while an engine reads "off".
Outcome: changed — storyboard screen 6: the oldest issue carrying the settings label is the one, and the page names it; each engine answers only the questions it asks itself; the page shows for each machine when it last read the setting

## 3.17 — ownership — minor
> NOTE: minor
> WHERE: Table row "A question: its facts, its usual answer, the mark", against the buttons on screens 1, 3 and 4
> NOTE-TEXT: The row gives the engine the facts, the usual answer and the mark. It does not give it the set of answers a question allows, or the consequence text under each button ("merges it now; its acceptance follows", "reverts it through a pull request of its own"). The overrule form's two choices are likewise drawn by the hub.
> WHY: If the hub keeps its own table of buttons per station, it can offer an answer the engine does not take, or describe an effect the engine no longer has. That matters most across the engine versions the storyboard expects.
Outcome: changed — storyboard rules and "Who owns what": each question carries the answers it takes and one line on the effect of each, from the engine; the hub draws exactly those and keeps no table of its own

## 3.18 — token-cost — minor
> NOTE: minor
> WHERE: Frame, anti-goal "No speed bought with spend" and the Measure; storyboard screens 1 and 6
> NOTE-TEXT: Spend is bounded only per merged item, but the design removes the two things that throttle how many items run: the wait for answers (57% of the loop's time) and the effort of granting (now one tap, "Grant build and merge"). Nothing in the frame or storyboard caps or reports total spend per day or week, and a general limits form is a non-goal.
> WHY: Spend per item can stay at 0.049 while spend per day doubles or more, and the measure would report success with no number showing the rise.
Outcome: changed — frame Measure: the engine's total spend per day is reported beside the measure; a cap stays out, since a general limits form is a non-goal

## 3.19 — token-cost — minor
> NOTE: minor
> WHERE: Storyboard screens 1, 3 and 4, the Change answer ("one more trip") and "use the reviewer's note"
> NOTE-TEXT: Change is the one answer that costs model tokens, a full Build, Test, Review and Merge trip, and the design makes it one tap with a prefilled note, open for 7 days after every acceptance. The card shows neither how many trips the item has used nor what a trip costs, and it is unsaid whether a Change after acceptance counts toward the existing third-trip hold or toward which item's spend.
> WHY: The costliest action becomes as cheap to press as Accept, and trips on already-merged items may fall outside both the trip bound and the per-item spend figure.
Outcome: changed — storyboard screens 1, 3, 4 and 5: every Change shows the trips the item has used and its spend so far; a Change after an acceptance opens a new visit of the same item, with its own two trips and its spend counted on that item

## 3.20 — token-cost — minor
> NOTE: minor
> WHERE: Frame, Measure: "the report's total spend per merged item (0.049 ... not above 0.054), read at 10, 20 and 30 items"
> NOTE-TEXT: The ceiling is only read, with no stated consequence when it is crossed. The storyboard says no model call is added, so the 10% allowance has no named source. Change trips after an overrule and items a stand-in accepted that are later taken out are not split out from the total.
> WHY: If the figure rises, nothing tells him whether this order caused it or the item mix did, and the stand-in keeps answering either way.
Outcome: changed — frame Measure and storyboard screen 6: spend on trips after an overrule or a take-out is shown apart, and a reading above 0.054 is shown on the Stand-ins page with that split

## 3.21 — token-cost — minor
> NOTE: minor
> WHERE: Frame, anti-goal "costs no model tokens, unless he has set a token limit for it", against storyboard screen 5 ("Uses no model call of its own", "Limit 20 answers a day")
> NOTE-TEXT: The frame allows a stand-in that spends tokens under a token limit, but the storyboard has no such stand-in and no token limit setting; its only limit counts answers. The exception has nothing behind it: what a model-backed stand-in would load per question, and what would bound it, is not drawn.
> WHY: A later stand-in kind could arrive under this anti-goal with a per-answer model call, while the only limit on the page caps answers, not tokens.
Outcome: declined — the clause stays until step 5, which weighs a stand-in that is a model with a token limit; it is removed from the frame then if that way is not chosen

## 3.22 — token-cost — minor
> NOTE: minor
> WHERE: Storyboard screen 5 (the "Engine settings" issue) and screen 7 ("read an issue's title and body, not its comments")
> NOTE-TEXT: The settings issue gains a line for every stand-in answer and every setting change, and nothing prunes it. The design does not say it is kept out of what model steps pick up, such as Shape or any backlog pass that lists open issues. The "comments are not loaded" claim is a description of today's workers and Shape on item issues, not one of the four rules or a row in the ownership table.
> WHY: If any model-driven step treats the settings issue as an item, or a later reader loads comments, the cost grows with every answer ever given and nothing in the design stops it.
Outcome: changed — storyboard screens 6 and 8 and "Who owns what": with 3.8 the settings issue holds only his setting lines; it is never an item (it carries no ready label and the engine and Shape skip its label); what a worker and Shape read is a row in the table

## 3.23 — introduction — serious
> NOTE: serious
> WHERE: Storyboard screen 6 (set aside, priority) and "How it arrives" step 4
> NOTE-TEXT: The storyboard covers an older engine only for display ("this engine does not publish its line yet") and for the stand-in ("Switch on" greyed out). It does not say what Set aside and Priority do on a machine whose engine predates step 4. The hub can move the new set-aside label as him, but an older engine does not know that label and still takes the item, and still orders by grant age.
> WHY: During the switch, an item he set aside is built, and merged if it is granted to merge, while the card shows it as set aside. The line's sentence "the engine takes high before medium before low" is also false for that machine.
Outcome: changed — storyboard screen 7: Set aside and the order switch are offered only when every engine of the repository knows them; otherwise they are greyed out with the reason and the machine named

## 3.24 — introduction — minor
> NOTE: minor
> WHERE: Storyboard screen 6, "From the day this part arrives it takes priority first … the line says so once"
> NOTE-TEXT: The new order takes effect when the release arrives, not when he chooses, unlike the stand-in, which starts off. The priority labels already on items were put on when they did not affect the engine's order. The only notice is one line on the line page, shown once, after the items have moved.
> WHY: Old labels he never meant as build order start steering the engine. He can miss the notice entirely if he does not open that page that day, and there is no stated way to review or undo the move.
Outcome: changed — storyboard screen 7 and "How it arrives": taking priority first is a switch he turns on per repository, off at the start, with the line shown as it would become; nothing changes on the day the release arrives

## 3.25 — introduction — minor
> NOTE: minor
> WHERE: Storyboard screen 0 step 3 ("To answer from the hub: nothing to do") against screen 2 and "How it arrives" step 1
> NOTE-TEXT: The half-minute pickup and the "picked up by the engine" line come from the step 1 engine. Screen 0 tells him no engine change is needed, and unlike the stand-in and line pages nothing shows whether each machine has it. What screen 2 shows for a live but older engine that reads answers only between jobs is unsaid.
> WHY: On the first day he answers from the hub, sees "not picked up after 2 minutes" for an engine that is merely busy, and presses "Answer again". The first impression of the "takes effect within about a minute" goal is that it does not work.
Outcome: changed — storyboard screens 0 and 2: the setup page says for each machine whether its engine reads answers while working; for one that does not, the card says "reads answers between jobs" with the item it is on, and does not say "not picked up"

## 3.26 — introduction — minor
> NOTE: minor
> WHERE: Storyboard "How it arrives" steps 2 and 3, with screen 1 (pre-pressed Accept) and screen 5 ("you accepted all 22 unchanged")
> NOTE-TEXT: The pre-pressed answer arrives at step 2 with no evidence yet that the mark is right. The stand-in at step 3 is then justified by how often he accepted marked questions unchanged. Those acceptances were given with Accept already pressed and "needs no reading" on the card.
> WHY: The evidence offered for switching the stand-in on is partly produced by the new one-press habit itself. The switch-on decision rests on a weaker record than the page suggests.
Outcome: changed — storyboard screens 1 and 6: with 3.11 nothing is pressed in advance, so the record he switches the stand-in on from is made of his own choices

## 3.27 — introduction — minor
> NOTE: minor
> WHERE: Storyboard screen 1 ("notifies him the way a session's question does today"), screens 4, 5 and 7 (every answer and every stand-in count line is an issue comment)
> NOTE-TEXT: Nothing says what happens to the GitHub notifications he gets today for engine questions. They keep running beside the hub's, and they gain a comment for each hub answer, each stand-in answer and each count line on the "Engine settings" issue.
> WHY: The channel he is meant to stop visiting gets louder during and after the switch. He either keeps reading it or mutes it, and muting it removes the fallback the frame relies on when the hub is down.
Outcome: changed — storyboard screens 5 and 8: when the stand-in answers, the question and its answer are one comment, so the issue gets fewer comments than today; the storyboard says which GitHub notifications remain and that they are the way in when the hub is down

## 3.28 — introduction — minor
> NOTE: minor
> WHERE: Storyboard screen 0 ("Until step 2 is done, an engine question shows 'answer on the issue', as today") and "How it arrives"
> NOTE-TEXT: How he reaches screen 0 is unsaid. Until he connects GitHub, the row looks exactly as it does today, with no pointer to setup. Step 1 changes behavior with nothing visible, and how a machine gets the newer engine is not stated for any step.
> WHY: Each part can arrive without him noticing. He keeps answering on the issue, and a machine stays on an older engine with no stated way to bring it forward.
Outcome: changed — storyboard screens 0 and 1 and "How it arrives": the question row links to the setup until GitHub is connected; each arrival is announced once on the board; the pages name the engine version a machine needs and how it gets it
