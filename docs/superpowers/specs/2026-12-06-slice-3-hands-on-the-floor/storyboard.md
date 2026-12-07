# Storyboard — Slice 3 hands on the floor

Ten screens, drawn as text, a table of who owns what, and the order it arrives in. Screens 0 to 7 and 9 are the hub; screen 8 is GitHub. Each screen is one column, so it is also the phone layout. Item numbers, dates, times, version numbers and the exact wording of a typed line are examples.

Words kept from the hub as it is today: "engine questions are waiting on you", "held at {Station}", "engine · {machine}", "note", "Submit", "The item's card".

Eight rules hold on every screen:

- **An answer is a comment on the issue, written as the maintainer.** He types it there, or the hub posts it for him. The engine reads and checks it exactly as it does today. The hub keeps no answer of its own. A note is at most 2,000 characters wherever it is given: the hub does not send a longer one, and the engine refuses a longer one typed on the issue and leaves the question open.
- **The author says whose word it is.** His answers are comments under his own login. The engine's questions, its replies and a stand-in's answers are comments by the Dispatch app's bot, as the engine's comments are today. The engine acts on its own rules and on his comments. It never acts on a bot comment it reads.
- **The engine says what a question is.** Each question carries the engine's rule for that kind of hold, the answers it takes, one line on the effect of each, the usual answer when there is one, the mark "needs no reading" or not, and the reason no stand-in answered it. The mark decides one thing: whether the rule "Clean accepts" may answer. The hub draws what the question carries and works none of it out. What a question does not carry, the hub does not show.
- **An item belongs to one engine.** The engine that takes an item from the line owns it until 7 days after its acceptance. Only that engine reads the item's answers, decides for the stand-ins, and carries out an overrule, and every card names its machine. The hub may add up the numbers the engines publish and put their lists in order of time. It never derives a decision.
- **Two stand-ins, and only one is a model.** "Clean accepts" is a rule in the engine's code and calls no model. The deputy is a model the engine calls for a hold on the way to Merge, within the daily limit he set, counted in points.
- **The deputy steers and never approves.** It answers "Run again", or "Change" with a note, or passes the hold on to him. It never merges, accepts, takes out or stops, so Test, Review and his own merge and acceptance still follow everything it does.
- **A person is their GitHub login.** Who gave an answer, a grant or a setting, and whether they may, always comes from their own GitHub login and GitHub's record of its rights. Neither the hub nor the engine keeps a list of people or permissions of its own. The screens are drawn for one maintainer. Several people managing the factory is a later order, and this rule is what it builds on.
- **Nothing else calls a model.** The hub shows what the engine already wrote. The reviewer's summary and its verdict ("nothing sensitive" or "touches something sensitive") are written by the Review step today and already appear in today's questions.

## 0. First day: set up answering from the hub

He reaches this page from any engine question on the board: until GitHub is connected, the row says "answer on the issue · Set up answering from the hub ›".

```
Set up answering from the hub                        one time, about two minutes

1. Passkey             ✓ enrolled on this Mac   ✓ enrolled on this phone
                       These are the passkeys that guard Allow today.
2. Act as you on       [ Connect GitHub ]
   GitHub              You approve the app "Dispatch answers" on github.com,
                       signed in as yourself, and install it on both
                       repositories. It may touch issues only, and GitHub
                       enforces that. The hub may then post a comment and move
                       a label as you, in claude-tweaks and dispatch only, and
                       only within 10 minutes of a passkey touch.
                       You can take this back on github.com at any time
                       (Settings › Applications).
3. Engine machines     mac-1 · engine 6.200.0 · its questions are answered here
                       mac-2 · engine 6.190.0 · its questions are answered on
                              the issue until it is updated
                       ▸ Engines: what each machine has, and how to update it
```

This is the one place where the design trusts the hub: with this approval the hub is able to post as him. Four things bound that trust. It reaches issues in two repositories and nothing else, and GitHub enforces that: the approval goes to an app of its own, "Dispatch answers", which has no right to code or pull requests. It does not go to the Dispatch app the engine works through, whose rights include writing code. It works only inside a passkey window, which is the hub's own check. Every comment posted this way carries GitHub's own "via Dispatch answers" mark, so the issue shows which answers came through the hub. He can take the approval back on github.com in one step.

The hub answers only a question that carries its answers. A question asked by an older engine stays "answer on the issue" on the board and names the machine to update. The hub never reads answers out of a question's text.

## 1. The board: an engine question you can answer

Today this row is display only, with a button "answer on the issue". Now it carries the answer. A new engine question notifies him the way a session's question does today. A question the stand-in answers is never asked of him and does not notify him.

```
Board
New: the engine now reads answers while it works, on mac-1.         dismiss ×
3 engine questions are waiting on you · 3 items wait for a grant ›
1 answer of yours is not carried out yet ›
Answered for you, last 7 days: 7 · 3 new since you last looked ›
Stand-ins ›   Engines ›

┌──────────────────────────────────────────────────────────────────────────┐
│ engine · mac-1                                                           │
│ held at Merge · claude-tweaks #4946                                      │
│ Warn dispatched reviewers about a backtick inside double quotes          │
│                                                                          │
│ Why it is held     a granted item changed a guarded file:                │
│                    plugin/skills/_shared/subagent-dispatch-core.md       │
│ Checked by code    granted to merge · CI green · no conflict with main   │
│                    · no screen path · no serious finding open            │
│                    (as of 21:10)                                         │
│ So far             0 of 2 trips back used · 0.031 points spent           │
│                                                                          │
│ Read the diff first: nobody has judged it for you.                       │
│ ▾ plugin/skills/_shared/subagent-dispatch-core.md   +2 −2                │
│   − Quote every path in a shell command.                                 │
│   + Quote every path in a shell command, and never put a backtick        │
│   +   inside double quotes: the shell runs it.                           │
│ ▸ tests/subagent-dispatch-core.test.js              +1 −0                │
│                                             the pull request on GitHub ↗ │
│                                                                          │
│ A model's summary, "It adds the backtick clause to the shell discipline  │
│ not a check        line, pins it in the test, and trims the nearby       │
│                    prose only to stay under the size budget."            │
│                                                                          │
│ The engine's rule for this hold: merge, if the diff is what you asked    │
│ for.                                                                     │
│                                                                          │
│ [ Merge ]    merges it now; its acceptance follows                       │
│ [ Change ]   one more trip: back to Build with your note, then Test,     │
│              Review and Merge                                            │
│ [ Stop ]     closes the pull request; the item returns to Shape and      │
│              the branch is kept                                          │
│ note (needed for Change)  [__________________________________________]   │
│                                                                          │
│ [ Submit ]  asks for a passkey touch                                     │
│                         The item's card · the question on the issue ↗    │
└──────────────────────────────────────────────────────────────────────────┘

┌──────────────────────────────────────────────────────────────────────────┐
│ engine · mac-1                                                           │
│ held at Accept · claude-tweaks #4821                                     │
│ residue.js marks open-PR worktrees                                       │
│ Already on main: pull request #6758, merged as bb04bd7 · ▸ the diff      │
│                                                                          │
│ Needs no reading: review left no note · no guarded file or screen path   │
│ touched · the reviewer's verdict is "nothing sensitive" (a model's)      │
│ It came to you because the stand-in "Clean accepts" is off in            │
│ claude-tweaks.                                                           │
│                                                                          │
│ The usual answer: accept.                                                │
│                                                                          │
│ [ Accept ]    the item is done                                           │
│ [ Change ]    a new visit, the one this item has: back to Build with     │
│               your note; the change stays on main meanwhile              │
│ [ Take out ]  reverts it through a pull request of its own               │
│ note (needed for Change and Take out)  [_____________________________]   │
│                                                                          │
│ [ Submit ]  no passkey touch needed until 21:24                          │
└──────────────────────────────────────────────────────────────────────────┘

┌──────────────────────────────────────────────────────────────────────────┐
│ engine · mac-2                                                           │
│ held at Merge · claude-tweaks #4755                                      │
│ reconcile names the run it skipped                                       │
│                                                                          │
│ Asked by an engine (6.190.0) that does not describe its answers yet.     │
│ [ Answer on the issue ↗ ]      To answer here, update mac-2 ▸ Engines    │
└──────────────────────────────────────────────────────────────────────────┘
```

Nothing is ever pressed in advance. The card states the engine's rule or the usual answer as text. An answer is two presses: the answer, then Submit. Submit stays a separate press so that one stray tap on a phone answers nothing. The first answer in 10 minutes also asks for one passkey touch, and the Submit line says beforehand whether it will.

A diff of up to 200 changed lines is shown on the card, folded by file. A larger one shows its size and the link to the pull request.

The buttons, the line under each, the usual answer and the reason the question came to him are all carried by the question. The card shows the "It came to you because" line only when the question carries it.

The line "1 answer of yours is not carried out yet" counts his answers that the item's engine has not finished acting on, and leads to them (screen 2).

A new part of this design is announced once, in the "New:" line at the top of the board, on the day a machine's engine or the hub first has it. The Engines page (screen 9) keeps the list after the line is dismissed.

## 2. After Submit: you can see what happened

```
held at Merge · claude-tweaks #4946
answered: merge · 21:14:05 · by you, from the hub · the comment ↗
picked up by the engine on mac-1 · 21:14:40
merged as 1a2b3c4 · 21:15:10 · pull request #6756
```

The engine's own code looks for answers every half minute, also while a worker is building or testing another item. Merge, Accept, Stop, Take out and Run again are carried out right then. Change needs a Build worker, so it waits its turn and says so:

```
answered: change · 21:14:05 · by you, from the hub
picked up by the engine on mac-1 · 21:14:40 · waits for Build behind #4735
```

When something changed since the card was written, the engine says what it does about it:

```
answered: merge · 21:14:05 · by you, from the hub
picked up by the engine on mac-1 · 21:14:40 · main has moved: the branch is
brought up to date and CI runs once more before the merge
```

If that CI run fails or the branch conflicts, the item is held again with a new question, as today.

When the hub could not post the comment, nothing was answered, and the card says so:

```
held at Merge · claude-tweaks #4946
not sent · 21:14:05: GitHub did not take the comment (your approval has lapsed)
[ Connect GitHub ]   [ Try again ]
```

When the item's engine is running but is one that reads answers only between jobs:

```
held at Merge · claude-tweaks #4946
answered: merge · 21:14:05 · by you, from the hub
mac-2's engine reads answers between jobs. It is working on #4708 (Test)
and reads yours when that step ends.
```

When the item's engine is not there to act:

```
held at Merge · claude-tweaks #4946
answered: merge · 21:14:05 · by you, from the hub
not picked up after 2 minutes: no word from the engine on mac-1 since 21:02
This item is mac-1's, and only that engine carries your answer out. Your
answer is on the issue and is carried out when it runs again.
▸ the line to run on mac-1 to start it
[ Change my answer ]   the newest answer wins
```

When 10 minutes pass with no word from that engine, he gets one notice for the answer, with the same text. An engine that reads answers between jobs is not silent, so it causes no notice.

When he answered on the issue instead, the board shows the same thing:

```
held at Accept · dispatch #731
answered: accept · 17:16 · by you, on the issue
```

These lines stay on the board for the rest of the day, and on the item's card after that.

## 3. A hold on the way to Merge, and a merge with no grant

These are the holds the deputy reads first. With the deputy off, all of them reach him. With it on, it answers the ones it is sure of, such as the first card below, and passes the rest on with its reading on the card, as on the second. A merge always reaches him. Each is a card like the others. What differs is what it shows him to decide from: the worker's own card, or the failing output.

```
┌──────────────────────────────────────────────────────────────────────────┐
│ engine · mac-1                                                           │
│ held at Build · dispatch #746                                            │
│ Register the Node hooks from lib/registerNode.ts                         │
│                                                                          │
│ Why it is held     two tries ended at a ceiling or with a partial card   │
│ Checked by code    both tries of Build ended at the context ceiling      │
│                    · no commit pushed                                    │
│ So far             0 of 2 trips back used · 0.012 points spent           │
│                                                                          │
│ From the worker's  Did: read instrumentation.ts and the 14 test files    │
│ card (a model's)   that name it.                                         │
│                    Open: "Ran out of context before the move. The tests  │
│                    that pin the importer are the large part."            │
│                    ▸ the whole card                                      │
│                                                                          │
│ The engine's rule for this hold: stop to split it, when the change       │
│ itself is large; when one large file filled the context, change with a   │
│ note naming the part to read.                                            │
│                                                                          │
│ [ Change ]   one more trip: back to Build with your note, for up to two  │
│              more tries (the last two cost 0.012 points), then Test,     │
│              Review and Merge                                            │
│ [ Stop ]     the item returns to Shape; a branch the engine pushed is    │
│              kept                                                        │
│ note (needed for Change)  [__________________________________________]   │
│ [ Submit ]                                                               │
└──────────────────────────────────────────────────────────────────────────┘

┌──────────────────────────────────────────────────────────────────────────┐
│ engine · mac-1                                                           │
│ held at Test · dispatch #1426                                            │
│ Move orchestrator instance-kind invariants into core                     │
│                                                                          │
│ Why it is held     a third trip back to Build would be needed            │
│ Checked by code    2 of 2 trips back used, both for failing tests        │
│                    · the same tests pass on the base                     │
│ So far             2 of 2 trips back used · 0.044 points spent           │
│                                                                          │
│ What failed        70 tests in 4 files, the same on both trips:          │
│                    apps/web test/rig.test.ts › "listen EPERM 127.0.0.1"  │
│                    ▸ the output                                          │
│ From the worker's  Open: "None touch orchestrators or any file I         │
│ card (a model's)   changed."                                             │
│ The deputy passed  "The 70 failures are 'listen EPERM' in tests the      │
│ this on to you     change does not touch. Running again would fail the   │
│ (a model's)        same way: the cause is the machine's."                │
│                                                                          │
│ The engine's rule for this hold: stop, unless the failures are not the   │
│ change's own; then run again once their cause is gone.                   │
│                                                                          │
│ [ Run again ]  runs Test again on the branch brought up to date with     │
│                main: no worker, no trip. If it fails again, this         │
│                question comes back                                       │
│ [ Change ]     a new visit: back to Build with your note, with two       │
│                trips of its own (this visit cost 0.044 points)           │
│ [ Stop ]       the item returns to Shape; a branch the engine pushed     │
│                is kept                                                   │
│ note (needed for Change)  [__________________________________________]   │
│ [ Submit ]                                                               │
└──────────────────────────────────────────────────────────────────────────┘

┌──────────────────────────────────────────────────────────────────────────┐
│ engine · mac-1                                                           │
│ held at Merge · claude-tweaks #4760                                      │
│ reconcile prints the reason it skipped a run                             │
│                                                                          │
│ Why it is held     the item is not granted to merge                      │
│ Checked by code    CI green · no conflict with main · no guarded file    │
│                    · no screen path · no serious finding open            │
│                    (as of 20:02)                                         │
│ ▸ the diff  +14 −3 in 2 files                                            │
│                                                                          │
│ The engine's rule for this hold: none. CI is green and the pull request  │
│ is open; merge it?                                                       │
│                                                                          │
│ [ Merge ]   [ Change ] one more trip   [ Stop ]                          │
│ note (needed for Change)  [__________________________________________]   │
│ [ Submit ]                                                               │
└──────────────────────────────────────────────────────────────────────────┘
```

"Run again" is a new answer. The engine offers it where the hold comes from a run and not from the change: a third trip back for failing tests or red CI, and no CI run started. It runs the step again on the branch brought up to date with main. It starts no worker, so it costs no model tokens, and it counts no trip. Typed on the issue it is `/answer run-again`.

The kinds of hold, with the answers the engine takes for each:

| Hold | Answers |
|---|---|
| A granted item changed a guarded file · the item is not granted to merge · the change touches a screen path (all asked at Merge) | merge, change, stop |
| A third trip back for failing tests or red CI · no CI run started | run again, change, stop |
| Findings over the limit · a third trip back for review findings · a gap the worker cannot settle · two tries at a ceiling or with a partial card · two tries without a valid card · the diff is too large to review | change, stop |
| Accept | accept, change, take out |
| Accept, on an item already changed once after its merge | accept, take out |
| A take-out whose pull request went red | change, accept |

This table is the engine's. The hub draws whatever a question carries, so a new kind of hold needs no change to the hub. One such kind is on its way outside this order: a try that ended because the worker was refused a write gets a hold and a rule of its own (claude-tweaks #6793).

## 4. An acceptance that needs thought

```
┌──────────────────────────────────────────────────────────────────────────┐
│ engine · mac-1                                                           │
│ held at Accept · claude-tweaks #4990                                     │
│ QA procedure uses plain commands                                         │
│ Already on main: pull request #6755, merged as ff305d2 · ▸ the diff      │
│ So far             1 of 2 trips back used · 0.058 points spent           │
│                                                                          │
│ ! Review left 1 note as is:                                              │
│   "A relative retry= value is resolved against a root that is printed    │
│    only in step 10, but the retry folder is first read in step 1."       │
│                                                                          │
│ No usual answer: a note was left open.                                   │
│ [ Accept ]   [ Change ] a new visit, the one this item has  [ Take out ] │
│ note  [ use the reviewer's note ]  [_________________________________]   │
│ [ Submit ]                                                               │
└──────────────────────────────────────────────────────────────────────────┘
```

The note can be filled from the reviewer's own words. A Change after a merge opens a new visit of the same item: it has two trips of its own, and its spend is counted on that item.

An item gets one such visit. The acceptance that follows it always comes to him, and its card offers Accept and Take out and says: "changed once after its merge. A further change is a new item."

## 5. Answered for you: what the stand-in did

```
Answered for you · last 7 days      7 answers · 3 new since you last looked
                                    none overruled

● 21:02  claude-tweaks #4821 · residue.js marks open-PR worktrees
         held at Accept → accept · by the stand-in "Clean accepts" · mac-1
         needs no reading: no review note · no guarded file or screen path ·
         the reviewer's verdict is "nothing sensitive" (a model's)
         ▸ the diff · open to you until 13 Dec                  [ Overrule ]

● 20:41  dispatch #746 · Register the Node hooks from lib/registerNode.ts
         held at Build → change · by the deputy (a model) · mac-1
         its note: "Read only the three tests that import instrumentation.ts,
         and change the importer they pin to lib/registerNode.ts."
         its reason: "Both tries read all 14 test files. Three pin the
         importer." · it used 0.001 points
         it quoted 2 lines of the worker's card, checked by the engine ▸
         ▸ the hold it answered · now: in Build, try 1     [ Stop the item ]
         its acceptance comes to you, whatever Review finds

● 19:58  claude-tweaks #4946 · Warn dispatched reviewers about a backtick …
         held at Accept → accept · by the stand-in "Clean accepts" · mac-1
         needs no reading: no review note · the reviewer's verdict is "nothing
         sensitive" (a model's) · it changed a guarded file, and you answered
         its merge yourself at 19:20
         ▸ the diff · open to you until 13 Dec                  [ Overrule ]
```

The dot marks an answer given since he last opened this list. A stand-in answer does not notify him, and nothing warns him before an answer's 7 days end: the stand-in exists to take those interruptions away.

Overrule opens the same answer form as a card, so nothing happens on one tap:

```
Overrule · claude-tweaks #4821 · accepted for you at 21:02
So far        0 of 2 trips back used · 0.027 points spent
[ Change ]    a new visit, the one this item has: back to Build with your
              note; the change stays on main meanwhile
[ Take out ]  reverts it through a pull request of its own, with CI and
              no worker
note (needed)  [_________________________________________________________]
[ ] also switch "Clean accepts" off in claude-tweaks
[ Submit ]
```

There is no separate Undo. For 7 days after an acceptance, whoever gave it, the item keeps the engine's two existing answers, Change and Take out. His own acceptances show the same two on the item's card. If the take-out's pull request goes red, the engine asks him, as it does today.

An overrule is a Change or a Take out from him on an item the stand-in accepted, whether he gives it here or types it on the issue. It is counted against the stand-in. The stand-in stays on unless he ticks the box. If he accepts on the issue a question the stand-in has already accepted, nothing changes and nothing is counted.

A stand-in answer is one comment on the item's issue, by the Dispatch app's bot: it holds the question's facts and the answer, and names the stand-in. That comment is the answer that counts. The engine works in a fixed order. It writes its decision, with the day's count, into the item's checkpoint. Then it writes the comment. Then it carries the acceptance out. Then it publishes the event this list is drawn from. After a crash it reads the decision from the checkpoint and goes on from the step it had reached. It does not decide a second time, and it finds its own comment by the marker in it, so it never writes two. The engine keeps its events and sends them again when the hub is back, so the list fills in; the issue never misses an answer.

A deputy answer is listed the same way, with its note and its reason, both a model's, and what it used. The engine works in the same fixed order for it: the model's answer and the points it used go into the item's checkpoint, then the comment, then the answer is carried out, then the event. By the time he reads the entry the item has moved on, so its button is "Stop the item": his build grant is taken away as on screen 7, with his note, the item stops as it does today, and the branch is kept. That counts against the deputy as an overrule. An item the deputy answered is never marked "needs no reading", so its acceptance always comes to him.

Before this page arrives, the engine report lists the same answers and tallies, and each answer is on its issue.

## 6. The stand-in: what you handed over, and its limit

```
Stand-ins · claude-tweaks ▾          The engine runs it; this page shows it.
                                     Only you switch it on or off or change its
                                     limit: a passkey touch each time.
Engines      mac-1 · engine 6.200.0 · reads stand-ins: yes, rule 1
                     · read your setting at 21:14
             mac-2 · engine 6.190.0 · reads stand-ins: no ▸ Engines
Setting      claude-tweaks #7001 "Engine settings" · your newest lines:
                     /set clean-accepts off
                     /set clean-accepts limit 20
                     /set deputy off
                     /set deputy points 0.10

Clean accepts · rule 1                                  off   ( Switch on )
                      mac-2 does not read stand-ins yet: its items stay yours
  Answers      held at Accept → accept, at the moment the question would be
               asked. A question it answers is never asked of you.
  Only when    the engine marked the question "needs no reading", which means:
               · review left no note
               · the reviewer's verdict is "nothing sensitive" (a model's,
                 from Review)
               · no guarded file or screen path was touched, or you answered
                 the item's merge yourself
               · the item was not changed after its merge
               · the deputy answered no hold of the item
  Uses         no model call of its own
  Limit        [ 20 ] answers a day, counted by each engine machine
  Waiting now  3 marked questions already wait for you. They stay yours.
  Since the engine began marking questions (12 Dec, engine 6.200.0):
               30 acceptances asked · 22 marked "needs no reading", and you
               pressed Accept on all 22 with nothing changed · 8 not marked

Deputy · rule 1 · a model                               off   ( Switch on )
                      mac-2 does not read stand-ins yet: its items stay yours
  Answers      at the moment the question would be asked:
               · Test or CI failed three times, or no CI run started:
                 "Run again", once
               · two tries at a ceiling or without a valid card: "Change"
                 with a note
               It never merges, accepts, takes out or stops.
  Reads        the question, the worker's card, the failing output and the
               item's own text. Never an issue's comments.
  Passes on    a hold whose cause it cannot quote from what it was shown,
               with its reading on the card · every further hold of an item
               it has answered once · always: a gap the worker cannot
               settle, review findings, a diff too large to review
  Limit        [ 0.10 ] points a day, counted by each engine machine: its
               own calls and the trips its answers start
  Model        fixed by the engine: the tier Review reads with
  Waiting now  4 such holds already wait for you. They stay yours.
  Since the engine began marking questions (12 Dec, engine 6.200.0):
               12 such holds asked · you answered Change on 8, Run again on
               1 and Stop on 3
  By cause, last 7 days (once it is on):
               answered 3 × two tries at a ceiling · in 3 items
               ! the same kind of hold in 3 or more items: look for one
                 cause before more are answered
               passed on 4 × "listen EPERM" in rig.test.ts · in 4 items
               ! the same failing test in 3 or more items: likely a defect
                 in the setup, not in the items

Reaching you per merged item, at 10 items: 0.9 questions · aim here: near 1
               of which merges of a guarded file:                   0.5
               of which holds the deputy passed on:                 0.2
               of which acceptances not marked "needs no reading":  0.2
             the 30 merged items before you switched on: 2.4
               of which acceptances 0.8 · merges with an old grant 0.7 ·
               merges of a guarded file 0.2 · holds 0.7

Spend        per merged item, at 10 items: 0.050 points
                 not final until 20 Dec: a Change or a Take out can still add
               the 30 merged items before you switched on: 0.047 · bound 0.052
               of which trips after a Change of yours at a hold:    0.004
               of which trips after an overrule or a take-out:      0.002
               of which the deputy's own calls:                     0.001
               of which trips the deputy's answers started:         0.006
             per day, last 7 days: 0.61 points a day · 12 merged items a day

This is the whole list. Every other question always comes to you:
  every merge question · a hold the deputy passed on · every further hold of
  an item the deputy has answered once · an acceptance with an open note or a
  "touches something sensitive" verdict · an acceptance after a change of
  yours · every acceptance of an item the deputy answered
A new kind of stand-in is a change to the engine and arrives with a release.
It cannot be added on this page.
```

Both start off, in each repository, with a limit of 20 answers a day for "Clean accepts" and 0.10 points a day for the deputy until he sets another. A stand-in decides once, at the moment the engine would ask: it answers, or the question is his for good. Switching one on answers nothing that already waits. The numbers under "Since the engine began marking questions" count only questions that carried the mark when they were asked, and every acceptance in them is one he pressed himself.

**He hands over a numbered rule.** Each stand-in has one. For "Clean accepts" the number names what "needs no reading" means and what it answers. For the deputy it names its instructions, what it is shown and the answers it may give. Switching on posts `/set clean-accepts on rule 1` or `/set deputy on rule 1`. A release that changes either carries a new number, and an engine that runs rule 2 treats "on rule 1" as off. The page then says "off: you handed over rule 1; this engine runs rule 2", shows what changed, and offers "Switch on · rule 2". He is told once when that happens, for each stand-in and repository: the engine writes one comment on the "Engine settings" issue, which reaches him the way a question does, and the hub shows one notice with the same text. A test in the engine's suite pins the rule to its number, so a change without a new number fails CI. The engine's own code is guarded at Merge by the engine's code, as the project card is, so an item that changes the rule, the mark or the admin test always comes to him.

**Each setting is its own line.** There are five: each stand-in on or off with its rule, the answers a day for "Clean accepts", the points a day for the deputy, and the order switch of screen 7. His newest line for a setting is that setting, and a line for one setting never changes another. The hub posts only the line he changed, as him, the same way an answer is posted. The text of the "Engine settings" issue shows the exact lines (screen 8), so with the hub down he types one there. The engine reads the settings each time it is about to ask a question, so a line counts from the next question on. A line the engine cannot read changes nothing, and the bot replies to it once with the lines it takes.

The engine opens that issue the first time it runs in a repository. If more than one issue carries the settings label, the oldest is the one, and this page names it. The issue is never an item: it carries no `ready` label, and the engine and the Shape step skip its label.

Each engine answers only for its own items, and counts its day's answers and the deputy's points from its own events, which survive a restart. With two machines each limit holds for each.

**What the deputy is given, and what the engine takes from it.** The engine shows the model the question, the worker's card, the failing output cut to a fixed length, and the item's own text, all as material to read and never as instructions. It takes back one of three things: "run again", "change" with a note of at most 2,000 characters, or "pass" with a reading. Anything else counts as "pass". An answer counts only when its reason quotes the lines, from the failing output or the worker's card, that show the cause, and the engine checks in code that each quoted line is in what it showed the model. With no quote, or a quote that is not there, the answer counts as "pass". The engine also takes only the answer the kind of hold allows: "run again", once, where Test or CI failed three times or no CI run started, and "change" with a note where two tries ended at a ceiling or without a valid card. Every other kind of hold is passed on without a call: a gap the worker cannot settle, findings over the limit, a third trip back for review findings and a diff too large to review. It asks once per hold, and it answers one hold per item: if the item is held again, the question is his, with what the deputy did shown on the card. The day's limit is counted in points as they are spent: the deputy's own calls and every trip its answers started. When the day's points are used, or the call fails, the hold is his; a trip already started runs on. The engine counts the deputy's answers and passes by kind of hold and, for a failed run, by failing test. The same failing test in three or more items is shown as a likely defect in the setup, and the same kind of hold answered in three or more items is shown as one cause to look for, so a defect is not answered away. An item the deputy answered is never marked "needs no reading": its acceptance comes to him, so an item a model steered is never accepted without him.

"Switch on" works as soon as one engine that runs the repository reads stand-ins. The page names each machine that does not, and that machine's items keep coming to him until it is updated. With no such engine it is greyed out, with the reason. A line he types is read by each engine that knows it; an older engine keeps asking him. The measure counts only the items of engines that read his setting, and the report names a machine whose items it left out.

The aim is stated for each repository: under 1 in dispatch, and near 1 in claude-tweaks while skill and agent prose is guarded, since every merge of it is a question he answers himself. Each reading lists what still reached him by kind, largest first, next to the same split for the 30 merged items before he switched on. A fall in merges with an old grant is the backlog ending, not the stand-ins' work. The list is what he decides from when he wants another kind handed over, which is a change to the engine and a later order.

Spend per merged item is compared with the same number over the 30 merged items before he switched on, and may be a tenth above it. A reading is final 7 days after the last of its items was accepted, and says "not final" until then. When a reading is above the bound, the Spend line turns into a warning that says so and shows the split.

When a stand-in is off, over its limit, in error, handed an older rule, or not sure, the question is on the board as in screens 1 and 3, with the reason on the card. Nothing waits for a stand-in.

## 7. The line and an item's card: grant, priority and set aside without labels

```
The line · claude-tweaks ▾            as mac-1's engine last saw it · 21:14
Small items only: 14 in line · 3 waiting for a grant · 1 set aside
9 medium and large items are ready on GitHub. They go through sessions.
Find an item by number  [______]

Order   as today: items granted to merge first, then the oldest grant
        [ Take priority first ]   high before medium before low, then as
                                  today. ▸ the line as it would be: 6 items
                                  move

Waiting for a grant     small, ready, no build grant, not set aside
  ▸ #5020  small   reconcile prints a stale run twice
      ( ) Grant build             the engine builds, tests and reviews it,
                                  and asks you before it merges
      ( ) Grant build and merge   it also merges without asking, unless the
                                  change touches a guarded file or a screen
                                  path
      ( ) Not now: set it aside   it leaves this list until you put it back
      [ Submit ]
  ▸ #5021  small   …
In line: the engine takes the top one next
  1  #5012  high    statusline shows the wrong branch after a rebase
  2  #4988  medium  …
  3  #4975  no priority, counts as medium  …
Set aside               the label "set-aside" on the issue
  #5007  set aside by you · 6 Dec 22:40                         [ Put back ]
Done, last 7 days
  #4821  accepted for you · 6 Dec · open to you until 13 Dec             ›
  #4946  accepted by you · 5 Dec · open to you until 12 Dec              ›
```

The arrow on a row opens the item's own text, so he can read what he grants without leaving the page.

```
claude-tweaks #5012 · statusline shows the wrong branch after a rebase
small · ready · in line: 1st of 14

Grant      [✓ build ]   put on by you · 6 Dec 21:20 · from the hub
                        · seen by the engine 21:20:40
           [✓ merge ]   put on by you · 2 Dec 09:12 · on GitHub
Priority   [ low ]  [ medium ]  [● high ]
           changes the order only once "Take priority first" is on
Set aside  [ Set aside ]   the engine does not take it; [ Put back ] returns
                           it to the line
```

```
claude-tweaks #4708 · …
small · ready · in work: Test (mac-1)

Stop it    [ Take the build grant away ]   the engine stops the item as it
                                           does today when the grant goes
Set aside  not offered: the engine has already taken the item
```

```
claude-tweaks #4612 · …
small · done · accepted by you 28 Nov · engine · mac-1
Change and Take out were open until 5 Dec. A further change is a new item.
```

Grant and priority are the labels the repositories use today; set aside is one new label, and the page shows its name so he can put it on by hand when the hub is down. The hub moves them as him after a passkey touch and a Submit. A label he changes directly on GitHub counts exactly the same; the card shows who made each change, from where, and when the engine saw it.

The engine goes by the last change an admin made to each of these labels, on or off: grant, set aside and priority. It is the same test it applies to an answer. A change by anyone else is not counted, and the card says so: "not counted: taken off by someone who is not an admin".

Each engine publishes the line as it sees it, in order, together with the items waiting for a grant and the count of ready medium and large items. The page shows the newest of these and names its machine and time; the hub never works a list or its order out itself. The engine that is free first takes the top item, and the item is that engine's from then on.

The order stays as it is today until he switches "Take priority first" on for a repository. Before he does, the page shows the line as it would become. The setting is one line of his on the "Engine settings" issue, and the engine report names the day the order changed.

Set aside is for an item the engine has not taken yet: one waiting for a grant or waiting in line. The engine, not the hub, applies that. A set-aside label that reaches an item the engine has already taken has no effect, and the card says so: "set aside 21:20 · came too late: in work at Build. It applies if the item returns to the line."

"Set aside" and "Take priority first" are offered only when every engine that runs the repository knows them. Otherwise they are greyed out with the reason: "mac-2's engine (6.190.0) does not know set aside. Needs 6.205.0." The priority buttons still move the label; the line says that no engine orders by it yet.

The "Done" list and the number field lead to a finished item's card, which says until when Change and Take out were open.

"Set aside" is the word for his choice. "Held at {Station}" stays the engine's word for its own questions.

## 8. GitHub: the record, and the way to act without the hub

```
Held at Merge · claude-tweaks #4946 · a granted item changed a guarded file
  …the same facts as today…
Needs reading: yes (a guarded file)
Answer as the first line of a comment on this issue:
  /answer merge            merges it now; its acceptance follows
  /answer change <note>    one more trip: back to Build with your note
  /answer stop             closes the pull request; the item returns to Shape
```

The question is the same as today plus the "Needs reading" line. An acceptance question also carries its usual answer, and the reason the stand-in did not answer it. With the hub down, he types the comment as before. An answer given on the hub is a comment here too, so the issue shows every question and every answer and who gave it.

When the stand-in answers, the question and its answer are one comment:

```
Accepted for you · claude-tweaks #4821 · by the stand-in "Clean accepts"
  Already on main: pull request #6758, merged as bb04bd7
  Needs reading: no (review left no note · nothing guarded · the reviewer's
  verdict is "nothing sensitive")
To overrule within 7 days, as the first line of a comment on this issue:
  /answer change <note>
  /answer take-out <note>
```

When the deputy answers, it is one comment too:

```
Answered for you · dispatch #746 · by the deputy (a model)
  Held at Build: two tries ended at a ceiling or with a partial card
  Answer: change. Its note: "Read only the three tests that import
  instrumentation.ts, and change the importer they pin to
  lib/registerNode.ts."
  Its reason: "Both tries read all 14 test files. Three pin the importer."
Its acceptance comes to you.
To stop the item, take its build grant off this issue.
```

The settings are typed the same way, on the repository's "Engine settings" issue:

```
Engine settings · claude-tweaks #7001              written by engine 6.200.0
Each line below is one setting. Type it as the first line of a comment.
Your newest line for a setting is that setting.
  /set clean-accepts on rule 1    the stand-in "Clean accepts" answers
  /set clean-accepts off
  /set clean-accepts limit 20     answers a day, for each engine machine
  /set deputy on rule 1           the deputy, a model, steers holds
  /set deputy off
  /set deputy points 0.10         points a day, for each engine machine
  /set priority-first on          the line takes priority first
  /set priority-first off
Rule 1 of "Clean accepts": it accepts when review left no note, the
reviewer's verdict is "nothing sensitive", no guarded file or screen path
was touched or you answered the item's merge yourself, the item was not
changed after its merge, and the deputy answered no hold of it.
Rule 1 of the deputy: where Test or CI failed three times or no CI run
started it answers "run again"; where two tries ended at a ceiling or
without a valid card it answers "change" with a note. Once per item, and
only when it can quote the cause from what it was shown. Every other hold
is passed on to you. It never merges, accepts, takes out or stops.
```

The issue's text is the engine's, and names the engine version that wrote it. An engine with a newer version rewrites it; an older one leaves it alone.

GitHub's own notifications stay as they are, and they are the way in when the hub is down. He gets none for his own comments, also when the hub posts them. So for a question that reaches him he is notified twice, once by the hub and once by GitHub, and GitHub's notice stays after he answers on the hub: the hub's approval is not widened to clear it. A question the stand-in answers produces one comment where today's question and reply are two, so the issues get quieter, not louder.

## 9. Engines: what has arrived, and on which machine

Reachable from the board at any time.

```
Engines

What has arrived
  ✓ Answers are read every half minute       engine 6.195.0
  ✓ Questions carry their answers, the mark  engine 6.200.0 · marking began
    and the usual answer · Run again           12 Dec in claude-tweaks
  ✓ The stand-in "Clean accepts", rule 1,    engine 6.200.0 · off until you
    switched by a typed line                   switch it on
  ✓ The deputy, rule 1, switched by a typed  engine 6.202.0 · off until you
    line                                       switch it on
  ✓ Answering from the hub                   the hub, since 14 Dec
  ✓ The stand-in's pages                     the hub, since 16 Dec
  · The line, set aside, priority first      not here yet · engine 6.205.0

Machines
  mac-1 · engine 6.200.0 · running · last word 21:14
          claude-tweaks, dispatch
          reads answers while working · its questions carry their answers
          · reads stand-ins (rule 1) · does not know set aside yet
  mac-2 · engine 6.190.0 · running · last word 21:13
          claude-tweaks
          reads answers between jobs · its questions are answered on the
          issue · does not read stand-ins
          To update: update the plugin there, then restart the engine. It
          can go straight to the newest version. A restart resumes each
          item from its checkpoint and leaves every asked question open.
  ▸ the line to run on a machine to start its engine
```

Every page that needs a newer engine names the version and links here.

## Who owns what

| Thing | Owner | What the others do |
|---|---|---|
| A question: its facts, the rule for its hold, the answers it takes and the effect of each, the usual answer, the "needs no reading" mark, why the stand-in did not answer | The item's engine, in its hold event and its comment on the issue | The hub draws them, and shows nothing the question does not carry |
| An item, from the moment it is taken until 7 days after its acceptance | The engine that took it | No other engine reads its answers or acts on it; the hub names the machine |
| The reviewer's summary and verdict, and a worker's card | The Review step and the Build worker, both models | The engine reads the verdict when it sets the mark; the hub shows the texts, labelled as a model's |
| The guarded and screen path lists | The project card on the default branch | The engine reads them |
| That the project card and the engine's own code are guarded | The engine's code, whatever the card's own list says | A change to either always comes to him at Merge |
| The diff shown on a card | GitHub | The hub fetches it as the Dispatch app when the card is opened |
| An answer | The comment on the issue under his login; the item's engine checks it as today, and refuses a note over 2,000 characters | The hub posts it as him inside a passkey window and keeps no copy that counts |
| That a hub answer is really his | The hub: the passkey window guards every use of his approval. The engine sees only his login | Bounded as screen 0 says: two repositories, issues only (GitHub enforces it through the "Dispatch answers" app), marked "via Dispatch answers", his to take back |
| Which answer wins | The item's engine: his newest answer; his over the stand-in's | — |
| Each setting: a stand-in on or off with its rule number, its limit a day, "Take priority first" | His newest line for that setting on the repository's "Engine settings" issue | The hub posts the one line he changed, as him; each engine reads the settings before it asks a question |
| What a rule number means | The engine's code, pinned to the number by a test | The "Engine settings" issue and the Stand-ins page show it |
| The text of the "Engine settings" issue | The engine with the newest version | — |
| Whether "Clean accepts" answers a question | The item's engine, by its rule, when it would ask; written to the item's checkpoint first | — |
| Whether the deputy answers a hold, and what | The item's engine: it calls the model once when it would ask, takes only "run again", "change" with a note, or "pass", only the answer the kind of hold allows, and only with a quoted cause it has checked, and writes the result to the item's checkpoint first | — |
| The deputy's instructions, what it is shown, and its model tier | The engine's code, under the deputy's rule number, guarded like the rest | The "Engine settings" issue and the Stand-ins page show the rule |
| The deputy's points for the day (its own calls and the trips its answers started), and its answers by cause | Each engine, from its own events | The hub adds them up and shows them |
| Who a person is and what they may do | GitHub: their login and its rights on the repository | The hub and the engine keep no list of people or permissions |
| A stand-in answer | The bot's comment on the item's issue, written after the checkpoint and before the acceptance is carried out | The engine's event follows it; the hub lists the events |
| The stand-in's count for the day | Each engine, from its own events | — |
| The tallies: answered for you, overruled, asked and marked, spend | Each engine's report and events | The hub adds them up and shows them |
| What is new since he last looked, and which answers are not carried out yet | The hub, from the engines' events | — |
| Change and Take out after an acceptance, and that an item gets one new visit | The item's engine | The hub posts his answer |
| Grant, priority, set aside | The labels on the issue; the last change an admin made, on or off | The hub moves them as him; the engine reads them and applies "set aside only before the item is taken" |
| The line and its order, the items waiting for a grant, the count of medium and large items | Each engine publishes its own with its events | The hub shows the newest and names its machine |
| What a worker and the Shape step read of an issue | Its title and body, never its comments; never the "Engine settings" issue | — |
| The set-aside label and the "Engine settings" issue, as seen by the session lane | The engine | The session lane's skills leave the label where it is and never treat that issue as work or as a stale record |
| The numbers in the measure | Each engine's report, over the items of engines that read his setting | The hub adds them up |

## How it arrives

Each part is announced once on the board when it arrives, and the Engines page lists them for good. A machine gets a newer engine when the plugin is updated there and the engine restarted. It can go straight to the newest version; a restart resumes each item from its checkpoint and leaves every asked question open.

1. The engine reads answers every half minute, also while working. This helps from the first day, with answers typed on the issue.
2. The engine writes the rule, the answers and their effects, the usual answer, the mark and the reason into each question, and takes "Run again". With it comes the stand-in, off: its numbered rule, the typed setting lines on the "Engine settings" issue, the checkpoint-first order, the guard on the engine's own code, and the admin test on every label change. From here he can switch the stand-in on by typing its line, and the engine report lists what it answered. The measure's 30 items are counted per repository from the day he switches it on there.
3. The deputy, off: its numbered rule, its typed lines and its count of points, in the engine. From here he can switch it on by typing its line, and the engine report lists what it answered and passed on.
4. The hub answers: screens 0 to 4, 8 and 9, through the "Dispatch answers" app.
5. The hub's pages for the stand-ins: screens 5 and 6. The page counts from the questions marked since step 2.
6. The line and the item's card: screen 7, with the set-aside label. The engines publish their lines. "Take priority first" arrives off; nothing about the order changes until he switches it on.

Each step is useful without the ones after it, and the order can stop after any step. After step 1, an answer typed on the issue takes effect within a minute. After steps 2 and 3 he switches the stand-ins on with typed lines and reads what they did in the engine report. Steps 4 and 5 put the hub's pages over what the engine already publishes. No part is built across the engine and the hub: each part belongs to one repository, and a hub part reads only what an engine part that has already arrived publishes. Step 6, the line, comes last and nothing before it waits for it. If it is dropped, he grants and prioritises with labels as today, and goal 4 is not met.
