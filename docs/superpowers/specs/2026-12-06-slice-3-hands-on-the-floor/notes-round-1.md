# Perspective notes — round 1
Status: done

## 1.1 — user — serious
> NOTE: serious
> WHERE: Storyboard screen 1, the held-at-Merge card for claude-tweaks #4946, against screen 3 and the "Answer 2 usual" dialog
> NOTE-TEXT: Merge is already pressed on a guarded-file hold, although the same card says "Nobody has judged that for you" and the bulk dialog leaves this question unticked with "read it first". Screen 3 teaches that a question needing thought has nothing pressed, so a pressed button reads as "safe to submit" on the one kind of question the frame says stays his.
> WHY: He submits guarded skill prose unread in one press, the same reflex that gave 11 unchanged accepts out of 15. The pressed state means "checked" on the Accept card and only "most common" on the Merge card, and he cannot tell which.
Outcome: changed — storyboard screen 1: nothing is pressed on the guarded-file card, which now says "Read the diff first"; a button is pressed only on a question the engine marked "needs no reading"

## 1.2 — user — serious
> NOTE: serious
> WHERE: Storyboard screens 4 and 5 against screen 1 (the board), and the goal "each answer it gives is listed so he can see it and undo it"
> NOTE-TEXT: The board shows nothing about stand-ins: no count of answers given for him, no way in to "Answered for you" or "Stand-ins", and no sign that a stand-in switched itself off after an undo or reached its daily limit. Screen 4 shows only "today", and nothing says how long an Undo stays available.
> WHY: A stand-in can merge to main and he learns of it only if he goes looking. "0 undone" then means "not looked at", not "all correct". When a stand-in switches off, questions return to the board with no reason shown, and he does not know to switch it back on.
Outcome: changed — storyboard screen 1: the board shows "Answered for you, last 7 days" with a way in, a link to Stand-ins, and a notice when a stand-in switches itself off; screen 4 covers 7 days and says how long an answer stays open

## 1.3 — user — minor
> NOTE: minor
> WHERE: Storyboard screens 1 and 2: the answer buttons and what follows Submit
> NOTE-TEXT: His own answer has no way back once the engine picks it up (26 seconds in the example). "Withdraw the answer" appears only when the engine is absent, and Undo exists only for stand-in answers. The cards also never say what Change, Stop and Take out do next, or where the screen 2 status lines live once the question leaves the board.
> WHY: One mistaken tap on a phone, with the answer already pressed, merges or accepts with no visible remedy. He has to already know what Stop or Take out sets in motion before he can answer in one action.
Outcome: changed — storyboard screens 1, 2 and 4: each button says what it sets in motion; Submit stays a separate press; a newer answer replaces an unread one; an accepted item keeps Change and Take out for 7 days; the status lines stay on the board for the day and then on the item's card

## 1.4 — user — minor
> NOTE: minor
> WHERE: Storyboard screen 5, "Answers by rule: the conditions above, checked by code, no model"
> NOTE-TEXT: The conditions for "Clean accepts" include "the reviewer read 'nothing sensitive'", and "Old merge grants" needs "review passed". Screen 1 labels the reviewer's reading as "a model's, not a check". Screen 5 drops that distinction and presents the whole stand-in as code-checked.
> WHY: He hands over a kind of question believing no model's judgment is involved, when the deciding condition is one. He trusts the stand-in more than what he saw on screen 1 supports.
Outcome: changed — storyboard screens 1, 4 and 5: the reviewer's reading is labelled "a model's reading, from Review" wherever a stand-in's condition uses it; "Uses: no model call of its own" replaces "checked by code, no model"

## 1.5 — user — minor
> NOTE: minor
> WHERE: Storyboard screen 5, "Not handed over: these always come to you" and the button "Hand over another kind of question"
> NOTE-TEXT: The list says these kinds "always" come to him, and the button directly beneath offers to hand over another kind, so he cannot tell whether guarded file or screen path can be handed over. The act of setting up a stand-in is not drawn: which kinds he may pick, how the "Only when" conditions are chosen, and how he changes a limit on an existing one (only an on/off switch is shown).
> WHY: The frame promises a stand-in "he set up, within limits he set", but the one screen where he sets them is missing. He is stuck at the button, and the limits shown read as fixed defaults he did not choose.
Outcome: changed — storyboard screen 5: the two stand-ins are the whole list, "Hand over another kind of question" is gone, every other kind always comes to him, and the limit is an editable field

## 1.6 — user — minor
> NOTE: minor
> WHERE: Storyboard screen 6, the item's card, against the goal "He grants, holds and prioritises an item from the hub"
> NOTE-TEXT: Only one already-granted card is shown. Nothing shows how he finds items still waiting for a grant, how he sees or reaches the line of 14, or what a priority change does to "3rd of 14". Hold has no drawn way to release, and nothing says what happens to work stopped part-way.
> WHY: To find what needs a grant he still goes to GitHub, which is what the goal says he should not need. A held item may stay held because the release is not where he expects it.
Outcome: changed — storyboard screen 6: a new screen "The line" lists items waiting for a grant, the line in order and items set aside with "Put back"; the card says what a priority change does and what happens to work in progress

## 1.7 — smallest — serious
> NOTE: serious
> WHERE: Measure, against screen 5 (the two stand-ins and "Hand over another kind of question")
> NOTE-TEXT: Only the stand-ins lower the measured number, and both drawn ones answer by rule with no model, so the smallest version is two rule switches with a daily cap, a list and an undo. The frame does not say how many of the 2.5 questions each removes. A rough count from its own figures (11 of 15 accepts clean, assuming one accept per merged item) leaves about 1.7, with guarded-file merge questions explicitly kept for him. Getting under 1 therefore seems to rest on "Hand over another kind of question", the one part not drawn, and on a model-backed stand-in that only the anti-goals mention (usage limit, no confident answer).
> WHY: Either the order ships what is drawn and misses its measure, or its largest and costliest part (a builder for new kinds, possibly a model) gets built without a picture, and the smallest version cannot be sized.
Outcome: changed — frame Measure: it now says what the 2.5 is made of and that under 1 also needs fewer Build-side holds; storyboard screen 5 shows what each stand-in would have answered before it is switched on

## 1.8 — smallest — minor
> NOTE: minor
> WHERE: Screen 1, "Answer 2 usual" and its dialog
> NOTE-TEXT: No goal needs a batch answer: goal 1 asks for one action per question, and a batch-answered question still counts as one that reached him. The rows it ticks (4821 and 731, clean accepts) are the same rows screen 4 shows the "Clean accepts" stand-in already answering. Dropping it loses only a quicker clear-out when that stand-in is off, over its limit or tripped by an undo.
> WHY: A second way to answer the same clean accepts is built and maintained for a case the stand-in leaves nearly empty, and it adds nothing to the measure.
Outcome: changed — storyboard screen 1: "Answer 2 usual" and its dialog are dropped

## 1.9 — smallest — minor
> NOTE: minor
> WHERE: Screen 4, Undo on a merge (the revert pull request)
> NOTE-TEXT: Undoing a stand-in's merge is drawn as a new engine action, while screen 1 already has "Take out" at Accept for a change that is on main. The storyboard does not say these are one mechanism. The smallest version sends the Accept question of every stand-in-merged item to him, where Take out is the undo; this loses the one-press undo from the list.
> WHY: Two take-out paths may be built for the same result, and the second is the most expensive piece on screen 4.
Outcome: changed — storyboard screen 4: there is no separate Undo; overruling a stand-in is the engine's existing Take out or Change on the acceptance

## 1.10 — smallest — minor
> NOTE: minor
> WHERE: Screen 6 (the item's card) and the Measure's "after the order's last part ships"
> NOTE-TEXT: Goal 4 needs this screen, but neither the problem (questions and waiting) nor the measure touches it, and labels on GitHub keep working without it. Inside it, the queue position ("3rd of 14") and stopping an item already in work go beyond "grants, holds and prioritises". Dropping the screen loses label-free granting only.
> WHY: Because the 30-item count starts after the last part ships, a part the measure does not need delays the reading on the parts it does.
Outcome: changed — frame Measure and storyboard "How it arrives": the 30 items are counted from the day the stand-ins are switched on, and the line and item card arrive last, so they do not delay the reading; the screen stays, since goal 4 needs it

## 1.11 — smallest — minor
> NOTE: minor
> WHERE: Screen 2, "Withdraw the answer"
> NOTE-TEXT: Goal 3 needs him to see that an answer took effect, or that it has not yet; nothing in the goals needs him to retract one. Withdrawing also means an answer already written to the issue as a comment (screen 7) has to be unsaid there. Dropping it loses the ability to pull back an answer queued behind a stopped engine before it is carried out later.
> WHY: It adds a kept-but-retractable answer state to both the hub and the issue record for a case the frame never names.
Outcome: changed — storyboard screen 2: "Withdraw the answer" is dropped; to change his mind before the engine reads it he answers again, and the newest answer wins

## 1.12 — smallest — minor
> NOTE: minor
> WHERE: Screen 4 "Came to you instead" and screen 5 "Today" counts
> NOTE-TEXT: The goal asks that each answer a stand-in gives is listed with undo; it does not ask for a list of the questions it passed on. Those questions are already on the board (screen 1) with the reason shown, and screen 5 repeats the count. Dropping the list loses a single place to see why a stand-in declined, which helps when tuning its conditions.
> WHY: The same fact is shown in three places, each of which has to be kept in agreement with the others.
Outcome: changed — storyboard screens 4 and 5: the "Came to you instead" list and the "Today" counts are dropped; the card on the board says why a question came to him

## 1.13 — ownership — serious
> NOTE: serious
> WHERE: Screens 2 and 7 (answer kept on the hub, answer shown as an issue comment); anti-goals "whose word counts" and "the engine never depends on the hub"
> NOTE-TEXT: An answer has two homes, the hub's kept answer (with Withdraw) and the issue comment, and nothing says which one the engine acts on, which part writes the comment and under what identity, or which part checks the answer is provably the maintainer's when the passkey proof exists only inside the hub. Nothing owns the tie-break either, when a hub answer, an `/answer` comment and a stand-in's answer land on the same question.
> WHY: If the engine reads the hub, it depends on the hub. If the hub posts the comment, the engine trusts whatever identity the hub posts as, so his word becomes "anything that can post as the hub". Withdraw cannot retract a comment the engine may already have read, and his "change" can lose to a stand-in's "accept" given a second earlier.
Outcome: changed — storyboard rules, screens 0, 2 and 7, and "Who owns what": an answer has one home, the comment on the issue written as him; the hub posts it inside a passkey window and keeps no copy that counts; the engine checks it as today; his newest answer wins and his beats a stand-in's

## 1.14 — ownership — serious
> NOTE: serious
> WHERE: Screen 5 (Stand-ins: May answer, Only when, Limits) and the anti-goals "a stand-in never widens itself" and "never answers a kind not handed to it"
> NOTE-TEXT: The stand-in's settings are owned by the hub behind a passkey, but its answers take effect in the engine, and nothing says which part refuses a stand-in-signed answer that is outside the handed-over kinds or over the limit. Where the stand-in runs, and which part keeps the daily count and the "off after 1 undo" switch, is also unsaid.
> WHY: If the stand-in alone checks its own limits, the two anti-goals rest on the part they are meant to constrain. If the engine checks, it needs the settings, which means either a hub dependency or a second copy that can drift from what the maintainer set.
Outcome: changed — storyboard screen 5 and "Who owns what": the engine runs each stand-in, checks its conditions, keeps its count and switches it off; its settings are his line on the repository's "Engine settings" issue, which the engine reads

## 1.15 — ownership — serious
> NOTE: serious
> WHERE: Screen 4 (Undo on an accept, Undo on a merge)
> NOTE-TEXT: Undo is pressed on the hub but changes things the engine and GitHub own: reopening an accepted item, and opening and merging a revert pull request. Nothing says which part owns that revert (its CI, the grant it merges under, what happens when it conflicts or fails), whether Undo needs the passkey as his word, or where the undo is recorded.
> WHY: The revert is a merge to main that nobody granted, or it stalls with no owner and the item sits in neither state. The measure ("how many stand-in answers he undid", from the engine report) and the stand-in's self-switch-off both read a count the engine is not shown to hold.
Outcome: changed — storyboard screen 4 and "Who owns what": the revert is the engine's existing take-out (a pull request of its own, with CI; a red one comes to him as today); pressing it is his answer, with a passkey touch and a comment on the issue; the engine counts overrules for its report and for the off switch

## 1.16 — ownership — serious
> NOTE: serious
> WHERE: Screen 6 (Grant, Priority, Hold on the item's card; "the labels still move")
> NOTE-TEXT: The grant is stated twice, as the hub's passkey-proven "granted by you" and as the GitHub label that remains the record, and nothing says under whose identity the hub moves the label or what the engine checks about a grant label's author. Hold is a new state with no named record or releaser, and it shares a word with "held at {Station}", which the engine owns.
> WHY: A grant is the strongest word in the system. Either the engine comes to trust a hub identity for grants, or the hub holds a credential that can grant anything, while labels can still be moved directly on GitHub with no passkey. That is two doors with different proof for the same decision.
Outcome: changed — storyboard screen 6 and "Who owns what": a grant is the label alone, with GitHub's record of who put it on; the hub moves it as him after a passkey touch and a label put on directly on GitHub counts the same; "Hold" is renamed "Set aside", which is a label with "Put back" as its release

## 1.17 — ownership — minor
> NOTE: minor
> WHERE: Screen 1 (pre-pressed usual answer, "Answer 2 usual" ticks), screen 3 ("No usual answer") and screen 5 ("Only when")
> NOTE-TEXT: Whether a question needs thought is decided in three places (the pre-pressed button, the bulk dialog's ticks, the stand-in's conditions), and the storyboard does not say whether the engine or the hub computes the usual answer; screen 7's issue text carries none. They already disagree on claude-tweaks #4946: Merge is pre-pressed on screen 1, unticked in the dialog, and "not handed over" on screen 5.
> WHY: Three rules over facts the engine owns will drift when a hold kind or a fact changes, and the loosest of them leaves an answer one Submit away on a question the other two say must be read first.
Outcome: changed — storyboard rules and screens 1, 5 and 7: the engine alone marks a question "needs no reading"; that mark decides the pressed button and what a stand-in may answer, and the issue text carries it

## 1.18 — ownership — minor
> NOTE: minor
> WHERE: Screen 5, "Clean accepts": "Only when … the reviewer read 'nothing sensitive'" beside "Answers by rule: … checked by code, no model"
> NOTE-TEXT: One of the stand-in's conditions is the reviewer's reading, which screen 1 labels "a model's, not a check". Part of each clean accept is therefore owned by the reviewer model, though the stand-in is described as answering by code alone and the answer is signed only by the stand-in.
> WHY: An accept the maintainer believes was decided by fixed rules can turn on a model's judgment that no screen lists as having answered, so the "Answered for you" list does not show who actually decided.
Outcome: changed — storyboard screens 4 and 5: with 1.4, the stand-in's condition and each of its answers name the reviewer's reading as a model's

## 1.19 — token-cost — serious
> NOTE: serious
> WHERE: Anti-goal "No speed bought with spend", the anti-goal naming "a usage limit, an error, no confident answer", and screen 5 "Hand over another kind of question"
> NOTE-TEXT: The frame allows a stand-in that answers with a model ("by rule where a rule is enough"; "no confident answer"), but the storyboard draws only rule stand-ins. It never says what a model stand-in would read (the diff, the review, the issue thread), on which model, or how many times per question. The only limits shown are counted in answers ("20 answers a day"), not in tokens or input size.
> WHY: A model stand-in's cost grows with the size of the diff and the number of questions, and nothing caps it. An attempt that ends in "no confident answer" spends the tokens and still sends the question to the maintainer, so that item pays twice.
Outcome: changed — frame anti-goals and storyboard rules: giving an answer for him costs no model tokens unless he has set a token limit for it; the storyboard draws rule stand-ins only, from a fixed list

## 1.20 — token-cost — serious
> NOTE: serious
> WHERE: Measure, against the anti-goal "the token cost per merged item stays near the engine's level today"
> NOTE-TEXT: The measure reports questions per merged item, time from answer to effect, and undos. It does not report token cost per merged item, and the frame gives no figure for "the engine's level today" or for how far "near" stretches.
> WHY: The one promise about spend cannot be checked after shipping. The headline number (under 1 question per item) improves the same whether a rule or a model takes the questions, so it rewards exactly the spend the anti-goal forbids.
Outcome: changed — frame Measure: total spend per merged item is reported with it, 0.049 points in the first period and not above 0.054

## 1.21 — token-cost — minor
> NOTE: minor
> WHERE: Screen 1 "Reviewer's reading (a model's, not a check)" and screen 5 "Only when ... the reviewer read 'nothing sensitive'" under "Answers by rule ... no model"
> NOTE-TEXT: A stand-in described as "no model" depends on a model's reading of the change, and every Merge hold on the board shows a model-written reading. The design does not say whether these readings are already produced by today's review step or are a new model call per question.
> WHY: If they are new, every held item pays an extra model read of its diff (growing with diff size), including items a "rule" stand-in answers, and the "no model" label hides that cost.
Outcome: changed — storyboard rules and screen 1: the reviewer's reading comes from the Review step that already ran; no new model call is made for a card or a stand-in

## 1.22 — token-cost — minor
> NOTE: minor
> WHERE: Screen 4 "Undo on a merge asks the engine to take the change out (a revert pull request) and then puts the item back in front of you"; screens 1 and 3 "Change" with "use the reviewer's note"
> NOTE-TEXT: Nothing says what a revert pull request costs in the engine: a mechanical revert, or a full pass through build, test and review. Nothing says whether the item put back is then rebuilt. Change is now one press with the note pre-filled, and each Change is another full build trip.
> WHY: One undone stand-in merge could cost more tokens than the original item. "Switches itself off after 1 undo" bounds the count per stand-in, not the cost of each undo. Cheaper Change presses can raise trips per item until the "third trip back" stop.
Outcome: changed — storyboard screen 4: Take out is a revert pull request with CI and no worker; Change is one more trip through Build, Test and Review, with today's limit of two trips

## 1.23 — token-cost — minor
> NOTE: minor
> WHERE: Goal "the engine acts on it within about a minute", and screen 2 "picked up by the engine" / "not picked up after 2 minutes"
> NOTE-TEXT: The design does not say how the engine learns of a hub answer within a minute, or whether that watching is code or a model turn. The same gap applies to the stand-in checking each new question and to the "not picked up" check.
> WHY: If any of these is a model session polling every minute, the cost runs all day whether or not there are questions and grows with the number of held items, not with merged items.
Outcome: changed — storyboard screen 2 and rules: the engine's own code looks for answers every half minute, also while a worker runs; no model watches anything; Change waits for a Build worker and says so

## 1.24 — token-cost — minor
> NOTE: minor
> WHERE: Screen 4 "Every row is also a comment on the issue", screen 6 "Each change shows on the issue", screen 7 "An answer given on the hub appears here as a comment too"
> NOTE-TEXT: Each item's issue gains extra comments: the hub answer, the stand-in's answer with its reasons, undos, and grant or priority changes. The design does not say whether any model step (a later build trip, the reviewer, a model stand-in) reads the issue thread, or whether these comments are kept out of what it reads.
> WHY: If the thread is model input, the tokens loaded per trip grow with every answer and undo on the item, and items that come back several times cost the most.
Outcome: changed — storyboard screen 7: no engine worker is given the issue's comments, only its title and body, so the extra comments cost no tokens

## 1.25 — introduction — serious
> NOTE: serious
> WHERE: Storyboard screen 1 ("The first answer in a while asks for one passkey touch") and screen 6; anti-goal "An answer given on the hub counts only when it is provably the maintainer's"
> NOTE-TEXT: Every hub answer and grant rests on a passkey, but nothing says whether a passkey is already enrolled on the hub, how the first one is bound to the maintainer, whether the phone needs its own, or how each engine machine is set up to trust a hub answer. The first-day setup that the whole order depends on is not drawn.
> WHY: On day one he either cannot answer from the hub at all (goal 1 fails until an undescribed setup is done), or the enrolment step becomes the place where "whose word counts" gets weaker by accident.
Outcome: changed — storyboard screen 0: a new "First day" screen shows the passkeys already enrolled, the one-time "Connect GitHub" approval and its limits, and that the engine machines need nothing

## 1.26 — introduction — serious
> NOTE: serious
> WHERE: Storyboard screens 4 and 5 (stand-ins shown already "on" with a day's history); Measure ("first 30 merged items after the order's last part ships")
> NOTE-TEXT: The storyboard shows only the steady state. Since only the maintainer may create a stand-in, the day the last part ships there are none, and the one way in ("Hand over another kind of question") is not drawn: which kinds are offered, whether "Clean accepts" and "Old merge grants" come ready-made to switch on, or whether he writes the conditions himself.
> WHY: The measure window opens at ship with zero stand-ins. Each merged item before he sets one up counts at today's 2.5, and the handing-over step, the most sensitive action in the design, gets invented at build time.
Outcome: changed — storyboard screen 5: both stand-ins are drawn off, with a "Switch on" button and what each would have answered; the measure counts from the day he switches them on

## 1.27 — introduction — minor
> NOTE: minor
> WHERE: Frame Measure ("after the order's last part ships"); storyboard screen 2 (the "not picked up" state) and screen 7 ("Answer on the hub: https://{hub}/q/...")
> NOTE-TEXT: The order ships in parts across a hub and an engine running in two repositories, but nothing says which side goes first, what happens to questions already open on the day of the switch, or what the hub shows for an engine that is alive but predates hub answers. Screen 2 covers only "no word from the engine".
> WHY: During the switch he can submit an answer the running engine will never read while the hub promises it "is carried out when the engine runs again", or an issue can advertise a hub link that cannot answer yet.
Outcome: changed — storyboard screen 0 and "How it arrives": the order of arrival is stated; a hub answer is an ordinary comment that an engine of any version reads; questions already open get the buttons on the first day

## 1.28 — introduction — minor
> NOTE: minor
> WHERE: Storyboard screen 7 ("With the hub down, the comment is read exactly as today") against screens 1, 2 and 4
> NOTE-TEXT: The old habit of typing `/answer` on the issue keeps working with the hub up, so both run side by side indefinitely. It is unsaid what the board shows once he answers on the issue, and which answer wins when an issue comment crosses a hub answer or a stand-in's answer on the same question.
> WHY: In the first weeks he will answer in both places. A crossed pair (stand-in accepts, he types `/answer change`) has no stated outcome, and a question he already answered on the issue may stay on the board as waiting.
Outcome: changed — storyboard screens 2 and 4: the board shows "answered · by you, on the issue"; if his answer crosses a stand-in's, his is carried out and the stand-in's is listed as overruled

## 1.29 — introduction — minor
> NOTE: minor
> WHERE: Goal 4 ("without touching labels on GitHub"); storyboard screen 6 ("the labels still move", "granted by you · 6 Dec 21:20", passkey touch for a grant)
> NOTE-TEXT: It is unsaid whether a label set directly on GitHub still counts as a grant after this ships, and how grants made by label before the switch appear on the card. The hub path asks for a passkey touch that the label path never did.
> WHY: If labels still count, the stricter hub grant sits beside an unguarded old path and the card's "granted by you" may claim more than is known. If they stop counting, his existing habit and every already-granted item break silently on day one.
Outcome: changed — storyboard screen 6: a label put on directly on GitHub counts exactly as before; the card shows who put each label on and from where
