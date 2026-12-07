# Perspective notes — round 4
Status: done

## 4.1 — user — serious
> NOTE: serious
> WHERE: Screen 3, the Build and Test hold cards (dispatch 1239 and 1426), against the goal "answers every engine question from the hub, with the usual answer already shown"
> NOTE-TEXT: In both examples neither offered answer fits the facts on the card. On 1239 the worker says an edit was denied and a human must make it, yet the rule shown talks about a large change or a large file, and "use the worker's Open line" sends that sentence back to a Build that will be denied again. On 1426 the failures are "listen EPERM" on tests the worker did not touch, and the choice is Stop or a new visit that fails the same way; nothing says whether Change picks up a fix he makes himself, and there is no "I fixed it, go on" or "run Test again".
> WHY: The storyboard says these are most of the questions that still reach him once the stand-in is on. He either burns a trip that returns to him as another question, or stops a sound item, or leaves the hub to work out what to do.
Outcome: changed — storyboard screen 3: a new answer "Run again" on a hold that comes from a Test or CI run (a third trip back for failing tests or red CI, no CI run started). It runs the step again on the branch brought up to date, with no worker and no trip, and the rule for the third trip says when it fits. The Build example is now a real ceiling, where Change and Stop fit, and its prefill is gone. A try ended by a refused write gets a hold of its own kind in claude-tweaks #6793, outside this order

## 4.2 — user — minor
> NOTE: minor
> WHERE: Goal 1 ("in one action") against screen 1 ("he presses an answer and then Submit", "The first answer in 10 minutes asks for one passkey touch")
> NOTE-TEXT: An answer is two presses, plus a passkey touch whenever more than 10 minutes have passed since the last one. Engine questions arrive spread out, so that will be nearly every time. The card does not say a passkey prompt is coming.
> WHY: He was promised one action and meets three, most visibly on the plain accepts that needed no thought. Either the goal or the screen has to change so he knows what to expect.
Outcome: changed — frame goal 1 and storyboard screen 1: an answer is two presses, plus one passkey touch when the last was more than 10 minutes ago, and the Submit line says beforehand whether a touch is coming

## 4.3 — user — minor
> NOTE: minor
> WHERE: Screen 2, the states "not picked up after 2 minutes", "reads answers between jobs" and "waits for Build"
> NOTE-TEXT: These states appear on the board after he has answered and most likely looked away, and nothing says he is notified of them or that the item still counts as waiting on him. "Answer again · the newest answer wins" reads like a resend, which does nothing while the engine is not running, and the card does not say what he should do to get the engine going.
> WHY: He believes the item is moving while it sits. The goal "he can see that it did" holds only if he keeps watching the board.
Outcome: changed — storyboard screens 1 and 2: a board line counts his answers not yet carried out; he gets one notice per answer when the item's engine has been silent for 10 minutes, with the line to run to start it; the button reads "Change my answer"

## 4.4 — user — minor
> NOTE: minor
> WHERE: Screens 6, 7 and 8, with the anti-goal "The engine never depends on the hub"
> NOTE-TEXT: Screen 8 shows the exact line to type for an answer. Nowhere is he shown the line to type on the "Engine settings" issue to switch the stand-in off or change its limit, nor the name of the set-aside label. Screen 6 shows only "your newest line: off".
> WHY: With the hub down he can still answer, but he cannot stop a stand-in he no longer trusts or set an item aside unless he remembers a format nobody showed him.
Outcome: changed — storyboard screens 6, 7 and 8: every setting is a typed line shown in the text of the "Engine settings" issue, and the line page shows the set-aside label's name, so both work with the hub down

## 4.5 — user — minor
> NOTE: minor
> WHERE: Screen 7 "Waiting for a grant", and the board line "3 items wait for a grant ›"
> NOTE-TEXT: A row waiting for a grant offers only the two grants. There is no way shown to say "not this one", and it is unsaid whether Set aside applies to an item that is not yet in line. It is also unsaid which items count as waiting for a grant.
> WHY: Items he has chosen not to grant keep the count standing beside "engine questions are waiting on you". That line stops telling him whether anything needs him.
Outcome: changed — storyboard screen 7: the list says which items wait for a grant (small, ready, no build grant, not set aside), a row offers "Not now: set it aside", and a set-aside item leaves the count; set aside now applies to any item the engine has not taken yet

## 4.6 — user — minor
> NOTE: minor
> WHERE: Screens 2 and 5: "These lines stay on the board for the rest of the day, and on the item's card after that" and "His own acceptances show the same two on the item's card"
> NOTE-TEXT: No screen shows how he reaches the card of a finished item. The line lists only waiting items, and "Answered for you" lists only the stand-in's answers. What he can do once the 7 days have ended is also unsaid.
> WHY: To change or take out something he accepted himself a few days ago, he has to know the item number and find his own way in, or go back to the issue.
Outcome: changed — storyboard screen 7: a "Done, last 7 days" list and a find-by-number field lead to a finished item's card, which says until when Change and Take out were open

## 4.7 — smallest — minor
> NOTE: minor
> WHERE: How it arrives, steps 2 and 3, read against the Measure
> NOTE-TEXT: The stand-in is the only part that moves the main number, and it needs only the engine half of step 2 (the mark) plus his line on the "Engine settings" issue. The anti-goal that the engine never depends on the hub means it has to work that way anyway, yet it arrives third, behind the GitHub connection, the passkey window and the hub screens. The storyboard does not say whether he can type the setting line on that issue himself, which is what decides whether it can come earlier.
> WHY: Questions per merged item stays at 2.5 for as long as the hub work takes, and the 30-item count per repository cannot start until then.
Outcome: changed — storyboard "How it arrives": the stand-in's engine part arrives in step 2, off, switched by a typed line; the hub's pages follow, and until then the engine report lists its answers

## 4.8 — smallest — minor
> NOTE: minor
> WHERE: Screen 7, "Set aside" and "Put back", and the "Grant, priority, set aside" row of Who owns what
> NOTE-TEXT: Set aside adds a new label, a new engine rule ("only while waiting in line"), a "came too late" state and a version gate on every machine (6.205.0). The storyboard already has the effect: an item without a build grant is not taken, and "Take the build grant away" exists. The smallest version holds an item by removing its grant from the card; that loses the kept grant and its date (the item's place under "oldest grant") and the one-press Put back.
> WHY: The "holds" in goal 4 is met with a third counted label, its own admin check and its own version gate, to do what removing an existing label already does.
Outcome: declined — Set aside stays: it keeps the grant and the item's place, and it is the "not this one" that 4.5 asks for

## 4.9 — smallest — minor
> NOTE: minor
> WHERE: Screen 7, the numbered line, "Take priority first" and "the line as it would be: 6 items move"
> NOTE-TEXT: Goal 4 needs the grant and priority buttons and a list of items waiting for a grant; it does not need the engine to publish its whole line in order, nor a second what-if ordering for the preview. The order rule has to stay for a priority to mean anything, but the numbered line and the preview can go, at the cost of seeing an item's place and a dry run before the order changes. The switch is also an engine setting that is not the stand-in's own, which the non-goals say is the only kind that is in.
> WHY: The engine gains a published line and a hypothetical ordering that no goal and no number in the measure uses, and the frame's own non-goal is left unclear about whether the switch belongs.
Outcome: declined — the line and its preview stay, as decided for 2.8 and 3.7; the frame's non-goal now names the order switch as in, so the frame and the storyboard agree

## 4.10 — smallest — minor
> NOTE: minor
> WHERE: Screen 1 ("asked by an engine that does not describe its answers yet"), screen 0 (questions already open that day), screen 2 ("reads answers between jobs")
> NOTE-TEXT: For a question from an older engine the hub reads the answers out of the question's text, the one place it works something out, against the rule that it draws only what the question carries. The smallest version leaves those rows as "answer on the issue" and names the machine to update. That loses hub answers for questions open on the first day and for a machine not yet updated, both of which end with one plugin update on machines he owns.
> WHY: A text-reading path, with its own ways to show the wrong buttons, is built and kept for a backlog that ends by itself.
Outcome: changed — storyboard screens 0 and 1: the hub answers only a question that carries its answers; an older engine's question stays "answer on the issue" and names the machine to update. This reverses "questions already open that day get buttons"

## 4.11 — smallest — minor
> NOTE: minor
> WHERE: Screen 1, "A diff of up to 200 changed lines is shown on the card", and the "The diff shown on a card" row of Who owns what
> NOTE-TEXT: Goal 1 is about not opening the issue to answer; nothing in the goals or the measure needs the diff drawn inside the hub, and a larger diff already falls back to its size and the pull request link. The smallest version shows size and link for every diff. It loses reading in place, on a phone, for the guarded-file merges and noted acceptances, which are the questions that stay his.
> WHY: The hub takes on fetching from GitHub and drawing folded diffs, a second thing that can fail on a card, for a convenience none of the reported numbers counts.
Outcome: declined — the diff on the card stays, as he decided in round 3: reading is the work on the questions that stay his

## 4.12 — smallest — minor
> NOTE: minor
> WHERE: The "New:" line on the board; "Since the engine began marking questions" on screen 6; the "also switch Clean accepts off" box on Overrule; "use the worker's Open line" and "use the reviewer's note"
> NOTE-TEXT: No goal, anti-goal or part of the measure needs any of these four. Dropping them loses a once-only announcement, a one-step off switch at the moment of an overrule, a prefilled note, and the per-repository proof that the mark matched his own answers (22 of 22) before he switches on. That last one is the only real loss: without it he has just the frame's 11 of 15.
> WHY: Each is small, but together they add hub and engine state (what was announced, what was counted since marking began) that has to be built and kept right for nothing the frame asks for.
Outcome: changed — storyboard screen 3: the "use the worker's Open line" prefill is gone; the announcement line, the counts since marking began, the tick on the overrule form and the reviewer's-note prefill stay

## 4.13 — ownership — serious
> NOTE: serious
> WHERE: Anti-goal "A stand-in never widens itself"; screen 6 ("A new kind of stand-in is a change to the engine and arrives with a release"); table rows for the mark, "Whether the stand-in answers a question" and "That the project card itself is guarded"
> NOTE-TEXT: The frame gives creating a stand-in and changing what it may answer to the maintainer alone, but the storyboard gives both to the engine's code: the mark's meaning and the stand-in's rule. His only levers are on/off and the limit. The table makes the project card self-guarding in code, yet no row says a change to the code holding the mark, the stand-in rule or the admin test always comes to him.
> WHY: An item on the floor could loosen what "needs no reading" means, merge on a build-and-merge grant, and have its acceptance given by the stand-in. A stand-in he already switched on would then answer more than he handed over, with no line of his recording it.
Outcome: changed — storyboard screens 6 and 8 and "Who owns what": he hands over a numbered rule ("on rule 1"); a release that changes what the mark means or what the stand-in answers carries a new number and leaves the stand-in off until he hands that one over; a test pins the rule to its number; the engine's own code is guarded at Merge by the engine's code

## 4.14 — ownership — serious
> NOTE: serious
> WHERE: Table rows "The line and its order", "The tallies", "The numbers in the measure", "Which answer wins"; screens 2, 5, 6 and 7, which show mac-1 and mac-2 on one repository
> NOTE-TEXT: These rows name "the engine" as one owner, but the storyboard runs two engines on a repository, each counting from its own events. Nothing owns the single line, the per-repository tallies or the 30-item measure across machines. Nothing says which engine carries out an answer or a 7-day overrule on an item the other machine asked about or accepted.
> WHY: Either the hub combines two engines' lines and counts, which the storyboard forbids it to work out, or one machine's report is read as the repository's. An answer may be carried out twice, or wait on a machine that is off while the other runs.
Outcome: changed — storyboard rules, screens 2 and 7 and "Who owns what": an item belongs to the engine that took it until 7 days after its acceptance; that engine alone reads its answers, decides for the stand-in and carries out an overrule; each engine publishes its line and tallies, and the hub adds up numbers and orders lists by time but derives no decision

## 4.15 — ownership — minor
> NOTE: minor
> WHERE: Screen 6 and screen 7 ("His newest line there is the setting"; "The setting is one more line of his"); table row "The stand-in on or off, its limit, and 'Take priority first'"
> NOTE-TEXT: One "newest line" is named as owner of three separate settings, and the hub writes that line. It is unsaid whether a line carries one setting or all three. If all three, it is unsaid where the hub gets the two values he did not touch.
> WHY: Read literally, switching "Take priority first" replaces the stand-in's on/off and limit. If each line carries the full state, the hub writes values from its last view of the engine and can undo a line he typed on the issue.
Outcome: changed — storyboard screens 6 and 8: one line per setting, and his newest line for a setting is that setting; the hub posts only the line he changed

## 4.16 — ownership — minor
> NOTE: minor
> WHERE: Screen 7 (the admin test for labels; "Take the build grant away"; "Put back") and table row "Grant, priority, set aside"
> NOTE-TEXT: The admin test is stated only for putting a grant or set-aside label on. Nothing owns who may take one off, although taking a grant off stops an item in work and taking set aside off returns a granted item to the line. The prose applies the test to grant and set aside, while the table row also covers priority.
> WHY: Anyone able to move labels could undo his set-aside and the engine would build the item. Once "Take priority first" is on, the builder cannot tell whether a priority label from someone else reorders the line.
Outcome: changed — storyboard screen 7 and "Who owns what": the engine goes by the last change an admin made to a grant, set-aside or priority label, on or off

## 4.17 — ownership — minor
> NOTE: minor
> WHERE: Screen 5, last paragraph (comment first, then the acceptance, then the event; after a crash "applies its rule again"); rule "It never acts on a bot comment it reads"; table rows "A stand-in answer" and "The stand-in's count for the day"
> NOTE-TEXT: The bot's comment is "the answer that counts", but after a crash the engine's rule is applied again and may now say no, because he switched the stand-in off or the limit was reached. The comment and the rule then both own the same decision, and the storyboard does not say which wins. The day's count is drawn from events, which come after the comment.
> WHY: The issue could show "Accepted for you" for an acceptance that was never carried out and is now asked of him. An answer whose event was lost is not counted against the limit he set.
Outcome: changed — storyboard screen 5: the engine writes its decision and the day's count into the item's checkpoint first, then the comment, then carries it out, then publishes the event; after a crash it goes on from the checkpoint and does not decide again

## 4.18 — ownership — minor
> NOTE: minor
> WHERE: Goal 1 ("with the usual answer already shown"); rule "The engine says what a question is"; screens 1 and 4 ("The usual answer: accept", "No usual answer", "It came to you because the stand-in 'Clean accepts' is off")
> NOTE-TEXT: The list of what a question carries has the hold's rule, the answers, their effects and the mark. It does not have the usual answer or the reason the stand-in did not answer, yet the hub shows both. An engine that does not read stand-ins cannot supply that reason at all.
> WHY: The hub would have to derive the usual answer from the mark, and the reason from the setting and the engine's version. That is the working-out the storyboard says the hub never does, and it can disagree with what the engine actually decided.
Outcome: changed — storyboard rules, screens 1 and 8 and "Who owns what": the question carries its usual answer and the reason the stand-in did not answer; the hub shows neither when the question does not carry it

## 4.19 — token-cost — minor
> NOTE: minor
> WHERE: Measure (spend per merged item, the 0.054 line and its split) and the Change answer on screens 1, 3 and 4
> NOTE-TEXT: Change is the only answer that spends model tokens, and the design makes it one press with a prefilled note at every hold. The split shows only trips after an overrule or a take-out, so extra trips from Change at Build, Test, Review and Merge holds sit unseparated in the total. The 0.049 baseline also predates every small item and the guarded skill files passing through the engine.
> WHY: A reading above 0.054 cannot be traced to this design or cleared of it, and the warning lands on the Stand-ins page, pointing at the one part that spends nothing.
Outcome: changed — frame Measure and storyboard screen 6: spend per merged item is split by cause (trips after a Change of his at a hold, trips after an overrule or a take-out, the rest) and compared with the 30 merged items before he switched on

## 4.20 — token-cost — minor
> NOTE: minor
> WHERE: Screen 3, the Build hold after two tries at a ceiling ("use the worker's Open line")
> NOTE-TEXT: A Change here buys up to two more tries that can each run to the ceiling, the largest unit of spend on the floor, and the card shows only what was spent so far. The one-press prefill is the worker's Open line, not the "note naming the part to read" the engine's own rule asks for. In the example that line reports a denied write, which a retry would meet again.
> WHY: The cheapest action on the card repeats the most expensive failure, with nothing on the card saying what it will cost.
Outcome: changed — storyboard screen 3: the Change line on a Build hold says it buys up to two more tries and what the last two cost; the prefill is gone

## 4.21 — token-cost — minor
> NOTE: minor
> WHERE: Screen 5 (Change and Take out stay open for 7 days after any acceptance) and the Measure's readings at 10, 20 and 30 items
> NOTE-TEXT: Each Change after an acceptance opens a new visit with two trips of its own, counted on an item that may already sit inside a reading. Nothing says the readings are reopened or held until the 7 days have passed. Nothing bounds how many visits one item can have.
> WHY: The readings understate spend at the moment they are taken, and one item's total can grow visit by visit with only the "So far" line to show it.
Outcome: changed — frame Measure and storyboard screens 3 to 6: an item gets at most one new visit after an acceptance, and a further change is a new item; a reading is final 7 days after its last item was accepted and says "not final" until then

## 4.22 — token-cost — minor
> NOTE: minor
> WHERE: Measure ("the engine's total spend per day, read at 10, 20 and 30 items") against the Problem's 57% of loop time spent waiting
> NOTE-TEXT: The maintainer's wait is today's de facto throttle on tokens per day; this design removes it and makes granting a one-press action. Spend per day is reported but has no aim, no line and no warning, unlike spend per item.
> WHY: Daily token use can rise by a large factor while every per-item reading stays under 0.054, and nothing in the design flags or bounds it.
Outcome: changed — frame Measure and storyboard screen 6: merged items per day are shown beside spend per day; no cap, since a limits form is a non-goal

## 4.23 — token-cost — minor
> NOTE: minor
> WHERE: The note field on screens 3, 4 and 5 and "/answer change <note>" on screen 8
> NOTE-TEXT: The 2,000-character limit is stated only on screen 1's Merge card. The other note fields, the prefills from a worker's or reviewer's text, and a note typed on the issue state none.
> WHY: The note is carried into a Build worker's input on each try of the trip, so an unbounded note is paid for several times over.
Outcome: changed — storyboard rules and "Who owns what": a note is at most 2,000 characters wherever it is given, and the engine refuses a longer one typed on the issue

## 4.24 — token-cost — minor
> NOTE: minor
> WHERE: Anti-goal "costs no model tokens, unless he has set a token limit for it" against screen 6 ("Uses: no model call of its own", "Limit: 20 answers a day")
> NOTE-TEXT: The frame allows a stand-in that spends tokens under a token limit, but the storyboard draws no such setting and its only limit counts answers. Nothing says which the design means.
> WHY: A later kind of stand-in that calls a model could arrive with a release and be bounded only by answers a day, which does not bound tokens.
Outcome: declined — the clause stays until step 5, as for 3.21: the alternatives step weighs a stand-in that is a model with a token limit, and the clause is removed then if that way is not chosen

## 4.25 — introduction — serious
> NOTE: serious
> WHERE: Screen 6 ("Switch on" is greyed out only while no machine's engine reads stand-ins) against the Measure and screen 7's rule for "Set aside"
> NOTE-TEXT: The stand-in can be switched on while only one of two machines reads it, which is the state screen 6 draws (mac-1 yes, mac-2 no). The 30-item count starts at that switch for the whole repository, so it includes every acceptance mac-2 still sends him. Those questions also come from an engine that cannot write the "reason on the card" the hub is told to draw. "Set aside" and "Take priority first" already wait for every engine; the stand-in does not.
> WHY: The headline number is read during a half-updated fleet and comes out above the aim for a reason unrelated to the design. He also sees clean acceptances arrive with the stand-in on and no stated cause.
Outcome: changed — frame Measure and storyboard screen 6: "Switch on" waits until every engine of the repository reads stand-ins; a typed line is read by each engine that knows it, and the measure counts only the items of engines that read his setting

## 4.26 — introduction — minor
> NOTE: minor
> WHERE: "How it arrives" and the "Needs 6.195.0 / 6.200.0 / 6.205.0: update the plugin there and restart the engine" lines on screens 0, 6 and 7
> NOTE-TEXT: The whole order reaches him as three engine versions, each a manual plugin update and engine restart on each machine. Nothing says what a restart does to an item in work or to a question already asked, or whether a machine can skip straight to the newest version. The version that begins writing the mark is never named, though the stand-in's evidence counts from it.
> WHY: An order meant to cut his chores adds up to six update-and-restart chores with unstated risk to work in flight. A machine left behind, as mac-2 is on every screen, quietly keeps the old behaviour.
Outcome: changed — storyboard screen 9 (new) and "How it arrives": a machine can go straight to the newest version; a restart resumes each item from its checkpoint and leaves every asked question open; the page names the version and the day marking began

## 4.27 — introduction — minor
> NOTE: minor
> WHERE: Screen 1 ("A new engine question notifies him the way a session's question does today") and screen 8 ("GitHub's own notifications stay as they are")
> NOTE-TEXT: From the day the hub answers, each engine question notifies him twice, once from the hub and once from GitHub. The GitHub notification is not cleared when he answers on the hub. The storyboard does not say whether he should mute one, or how the GitHub inbox stays usable as "the way in when the hub is down".
> WHY: The GitHub inbox fills with notices for questions already answered. On the day the hub is down, he cannot tell the live questions from the stale ones.
Outcome: accepted-risk — he is notified twice for a question that reaches him, by the hub and by GitHub, and GitHub's notice stays after he answers on the hub; clearing it would widen what the hub may do as him. Screen 8 now says so

## 4.28 — introduction — minor
> NOTE: minor
> WHERE: Goal 4 and screen 7, against the non-goal "Medium and large items stay on the v6 session lane until slice 4"
> NOTE-TEXT: The line and the item card are drawn only for small items on the engine's line. The storyboard does not say what the hub shows for a medium or large item waiting for a grant, so the label habit on GitHub is replaced for one lane and kept for the other. It also does not say what the v6 lane makes of the new "set aside" label or the "Engine settings" issue; only the engine and the Shape step are told to skip it.
> WHY: During the switch he must know an item's size to know where to grant it, and "3 items wait for a grant" may undercount. A set-aside item, or the settings issue, may still be picked up or tidied by the lane that was not told about them.
Outcome: changed — storyboard screen 7 and "Who owns what": the line page says it lists small items only and how many medium and large items are ready on GitHub; the session lane's skills leave the set-aside label alone and never treat the "Engine settings" issue as work

## 4.29 — introduction — minor
> NOTE: minor
> WHERE: "How it arrives" step 1 and the "New:" line (screen 1), with screen 0's entry point
> NOTE-TEXT: Step 1 is said to be announced on the board and shown on the setup page, but both of those arrive with step 2, and the hub's own delivery and order against the engine's are not stated. The announcement is one dismissible line. The setup page is reached only from a row's link that exists "until GitHub is connected". Screen 1's card already names the stand-in "Clean accepts" as off, one step before the stand-in exists.
> WHY: The first part arrives with no announcement. After one dismissal there is no place to see which parts have arrived and which machine still needs an update. A card points him at a page that is not there yet.
Outcome: changed — storyboard screen 9 (new): an "Engines" page, reachable from the board, lists which parts have arrived and what each machine has; a card shows the stand-in's line only when the question carries it
