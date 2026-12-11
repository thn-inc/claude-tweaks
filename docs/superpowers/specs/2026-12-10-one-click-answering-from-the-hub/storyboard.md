# Storyboard — one-click answering from the hub

Round 4, revised after its notes and after the pre-mortem. Screen sketches in text. Every screen is on the NAS node (`DISPATCH_ROLE=node`); the hub-role board keeps its display-only row and its link to the node. The examples are real held items of 7 to 10 December, with their real titles. A line marked **new** shows something no engine event or hub page carries today. The card texts, counts and times in the sketches are made up to show the shape; only the items, their titles, their holds and his answers are real.

## The brief

1. **Who and when.** Thomas, alone, at the Mac or on the phone, a few seconds to a minute per question. The surface is a tool he operates: the answer card, the Stand-ins page and one settings section.
2. **What success is.** While a stand-in is not answering, he reads what the worker left, sees a suggested answer with its note written and its drafter named, and presses once. Once the stand-ins answer, fewer questions arrive, and those that do are the ones that need reading.
3. **Direction.** The existing look and parts are kept (DESIGN.md, the answer card, the Stand-ins page, Answered for you). The card's order changes so the worker's account comes before the engine's rule.
4. **How the ride is stored.** The ride after a touch is a row of its own per browser, read only by the four routes that act as him, and ended together with the approval window. It records what the touch was for, so the 12-hour ride opens only from a touch made for one of those acts.

## The two states

- **Before a stand-in answers** ("Clean accepts" off or past its day's limit; the deputy at `drafts`): the question reaches him with a one-press answer (screens 1 and 2). This is the state the cost look back judges.
- **Once the stand-ins answer** ("Clean accepts" on; the deputy at `answers`): those questions do not reach him. What still does is an acceptance that needs reading (2b), a hold the deputy passed (1b, with its reason), a gap (1c) and a merge (3). Each takes two presses, and he writes any note himself, under the worker's account. This is the state the count judges.
- **He chooses per repository** and may keep the deputy at `drafts`. A drafted question is still a question in the count.

## Rules that hold on every card

- **The header names the item**: repository, number and title (**new**: today the number only).
- **Nothing arrives picked.** A suggested answer is a button of its own. The choices under it are never picked in advance, the engine's rule included.
- **Who suggests is in the label.** `The usual answer` and `The engine's rule` are the engine's code, as today. `The deputy (a model) suggests`, `the worker's reading` and `the reviewer's note` are named as theirs. The deputy only ever suggests `change` or `run-again`, as its rule allows.
- **Their words are shown whole** before any button that sends them, at every width. A note sent on, whoever drafted it, keeps the 2,000-character limit.
- **Every send button and every Submit has its own touch line.** Until a pick is made it reads only `pick an answer`. Then it reads what that act's row of the table on screen 4 says, with `end now` beside a ride.
- **The route decides the row**, from the stored held event and the answer, never from what the card sends. When it cannot tell which row applies, the stricter one does.
- **A question asked before the update keeps today's card**, with today's sentence saying it was asked before the engine was updated. New fields sit beside the engine's question block, so an event without them, or a hub that does not know them, draws the card as built today.

## What the engine does differently

The order a hold goes through is today's. Three things are new:

- **The deputy has a middle level.** A hold of its four kinds goes by its level: `off` is a question with no draft, `drafts` a question with a draft, `answers` is answered for him. The deputy's call is as it is today: no tools; four pieces of fixed size, the worker's card among them; one answer or draft per item (a pass does not use it, as the code has it today); and only while the day's points are not used.
- **Every stop keeps the worker's card.** The engine posts it on the issue as its own comment, marked as the worker's words, one per issue, replaced at a later stop. Today a stop keeps it only in a private folder on the engine's machine (claude-tweaks #6898, in 6.194.0).
- **With "Branches up to date" switched on**, the engine brings an item's branch up to date with main before a worker's visit, when the branch is behind and does not conflict. It adds no visit and no model call. A branch that conflicts is left as it is, and the item's next question says `its branch conflicts with main in 2 files`. When an item whose branch was brought up to date is later held, its question says so: `its branch was brought up to date with main before this visit`.

**The same words go into the question on the issue.** The worker's account and any draft are written into the question the engine posts, as well as onto the event, so answering on GitHub has the same context and nothing depends on the hub.

A draft he sent is his answer in every respect: he read the note and pressed. "Clean accepts" stays at rule 1. When the engine reads his answer it records whether the draft was sent as written, edited or not used.

## Screen 1 — a hold with a drafted note (dispatch #669, held at Build, ceiling; he answered change)

```
dispatch #669 · Account selection: report token-less skips on recovery picks      new
and before an auto-resume throw
engine · nas                                                      waiting 12m
held at Build · two tries ended at a ceiling

What the worker left (its own words, not checked)                          new
  Did        the report on a recovery pick, with its test
  Decided    kept the skip reason's existing words
  Open       selection.ts filled the context twice; the report before the
             auto-resume throw is not started
  Status     partial

The deputy (a model) suggests: change                                      new
  note   Read only the auto-resume path of selection.ts and add the    [edit]
         report before its throw. Leave the recovery pick as it is.
  it quotes the worker's card: "the report before the auto-resume throw is not started"

  [ Send: change with this note ]     no passkey touch needed until 21:40 · end now
  back to Build with your note, then Test, Review and Merge again         change when a touch is asked ▸

Another answer
  ( ) stop       remove `ready`: the item returns to Shape
  [ Submit ]                          pick an answer

▸ the engine's question as posted      ▸ the diff      The item's card
```

- **One press.** `Send: change with this note` posts `/answer change <the note as shown>`. Editing the note keeps it one press.
- **After the press** the card reads as it does today: `answered: change · 9 Dec 21:03:10 · waiting for the engine`, with today's `Change my answer` after two minutes.
- **The deputy is the only model call.** The worker's reading and the reviewer's note cost no model call.

## Screen 1b — the same hold with no draft

```
What the worker left (its own words, not checked)
  Did  …   Decided  …   Open  …   Status  partial

No suggested answer: the deputy is off in dispatch.   Switch drafts on for later holds ▸   new
The engine's rule for this hold: stop to split it, when the change itself is
large; when one large file filled the context, change with a note naming the
part to read.

  ( ) change <note>      ( ) stop
  note [                                              ]
  [ Submit ]                          pick an answer
```

- The first line takes one of five wordings: `the deputy is off in dispatch` with the link, `the deputy has used today's points`, `the deputy passed: {its reason}`, `the deputy was already called for this item`, or `this kind of hold is not the deputy's`. Each is read from the `deputy` fields the engine's held event carries today.
- **The limit wins over the goal.** When the points are used, he writes the note.

## Screen 1c — a gap hold with the worker's reading (dispatch #568, held at Build, gap; he answered stop)

```
dispatch #568 · CLAUDE.md drift: CLAUDE — Commands

What the worker left (its own words, not checked)
  Open       the Commands section names `pnpm rig`, which the record does not
             list. Is it in scope?
  The worker's reading   yes: the record says every command in hub/package.json
  Status     gap

The engine's rule for this hold: change, with the worker's own reading as the note.
  ( ) change <note>                      [ use the worker's reading ]       new
  ( ) stop
  note [                                              ]
  [ Submit ]                          pick an answer
```

- **Two presses, no primary button.** `use the worker's reading` copies it into the note for him to edit.
- **A worker that met something it may not do** (dispatch #1239: an edit under `.claude/**`) says so in its open line on this same card. He picks stop, and the stop keeps the card on the issue for the session he starts, as today.

## Screen 2 — an acceptance with a usual answer (dispatch #513, accept)

```
dispatch #513 · CLAUDE.md drift: CLAUDE — Don'ts
engine · nas                                                      waiting 41m
held at Accept · merged as 9c1e2aa

What the worker left (its own words, not checked)
  Did  …   Decided  …   Open  nothing   Status  done
Review: no note left · the reviewer's reading: touches nothing sensitive
Guarded files: none touched

The usual answer: accept
  [ Accept ]                          no passkey touch needed until 21:40 · end now
  the item is done
  It came to you because "Clean accepts" is off in dispatch.  Switch it on for later questions ▸   new

Another answer
  ( ) change <note>     ( ) take-out <note>
  note [                                              ]
  [ Submit ]                          pick an answer
```

## Screen 2b — an acceptance with an open review note (dispatch #1426; he answered accept)

```
dispatch #1426 · Move orchestrator instance-kind invariants into core
(startOrchestrator, enableRepoOrchestrator)

The reviewer's note, left open (a model's)                                  new
  The refusal check used to run before getRunQueueBoss(). Now the boss is
  awaited as an argument before startOrchestrator reaches its refusal.

No usual answer: a note was left open.
  ( ) accept        the item is done
  ( ) change <note>                      [ use the reviewer's note ]        new
  ( ) take-out <note>
  note [                                              ]
  [ Submit ]                          pick an answer
```

- **Two presses, no primary button**: this question needs reading.

## Screen 3 — a merge of a guarded file (dispatch #567, held at Merge, guarded-file)

```
dispatch #567 · CLAUDE.md structure: CLAUDE — Releasing

Read the diff first: nobody has judged it for you.
▾ the diff  +41 −7 in 1 file
  ▾ CLAUDE.md  +41 −7

What the worker left (its own words, not checked)
  Did  …   Decided  …   Open  nothing   Status  done

The engine's rule for this hold: merge, if the diff is what you asked for.
  ( ) merge      merge it; CI runs once more first if main has moved
  ( ) change <note>
  ( ) stop
  [ Submit ]                          pick an answer
```

- With `merge` picked the line reads what the "Rules and grants" row of screen 4 says; with `stop` picked, what the "Ordinary answers" row says.

## Screen 4 — which acts ask for a touch (a new section on Settings ▸ GitHub ▸ Answering)

```
When a passkey touch is asked                                                new
A touch proves it is you at this browser now. Without one, anything that can
press in this browser acts as you on GitHub: a person at the unlocked Mac, a
browser extension, or an agent session that drives this browser.
Each browser has its own touches: a touch on the Mac does nothing for the phone.

Last passkey touch in this browser: 21:30, for an answer.   [ End now ]   asks for no touch
End now ends everything that rides a touch, in every browser on this hub: the
rows below and the approval window.

Acts as you                             A touch is asked                         Recommended          What a touch each time stops
Ordinary answers                        [ unless one in the last 10 minutes ▾]  the last 12 hours    an item closed or taken off the line, or one
  accept · run-again · stop · stop an     until 21:40                                                 Test or CI run repeated
  item a stand-in steered · set an
  item aside or put it back · priority
Work for a worker, and code on or       [ unless one in the last 10 minutes ▾]  the last 10 minutes  a note that is not yours reaching a Build worker,
off main                                  until 21:40                                                 whose result a merge grant can put on main;
  change · overrule a stand-in's                                                                      code put on main, or a merged change reverted
  answer · merge, no guarded file ·
  take-out
Rules and grants                        [ unless one in the last 10 minutes ▾]  each time            a change to the rules agents follow put on main;
  merge of a guarded file · grant an      until 21:40                                                 later builds or merges of an item without you
  item to build or to merge

Which touch counts:
  in the last 10 minutes   any passkey touch in this browser on this hub
  in the last 12 hours     only a touch made for an act in these three rows

Always a touch each time, as today, not a setting:
  a setting line: a switch on or off, a level, a limit, the order of the line,
  the count's mark
  changing this table

This table covers acts as you on the engine's questions and its line. It is read
by those acts only: a permission Allow, a chat approval and a launch keep the
approval window. A session's merge keeps the session lane's own check, as today.

[ Save ]   asks for a passkey touch
```

- **Nothing changes on the day it lands.** Every row shows today's value, 10 minutes, and keeps it until he picks another and saves with a touch. The recommendation is words beside the row, never a filled-in choice.
- **The choices.** "Ordinary answers" offers `each time`, `unless one in the last 10 minutes` and `unless one in the last 12 hours`. The other two rows offer only the first two, so a note to a worker, a merge or a grant can never be set to ride 12 hours.
- **The 12-hour ride is never opened by a touch for something else.** A touch for a permission Allow, a chat approval, a launch or a setting line does not open it; only a touch made for an act of this table does. For the 10-minute choice any touch in this browser counts. Today a touch of the same passkey on another device counts too; that ends, so each browser has its own touches (decided at filing, 11 December 2026).
- **`End now`** is also beside each card's touch line, and the approval window's own `end now` does the same. It reaches every browser on this hub, because the device to lock is often not the one in his hand; the other device asks for a touch next time.
- **Which merge is which.** A merge sits in the middle row only when its question's one reason is that the item is not granted to merge. Any other merge, and any answer the hub does not know, falls under "Rules and grants".
- **The table itself cannot ride.** If it did, whatever the touch is meant to stop could lower every row first.

## Screen 5 — the Stand-ins page, before switching on

```
Stand-ins · dispatch                    Nothing is switched on in dispatch

Clean accepts                                                       off
  (the rule's lines, as the page has them today)

  On your acceptance questions in dispatch since the engine began marking   new
  them (8 Dec): 17
    the engine marked 12 as needing no reading · you answered accept on all 12
    it marked 5 as needing reading; those stay yours:
      #1426  a note was left open              you: accept
      #567   a guarded file was touched        you: accept
      …3 more ▸
    Switched on, it answers exactly the questions marked as needing no
    reading, up to its limit for the day.
  [ Switch on · rule 1 ]

Deputy                                                              off
  (the rule's lines, as the page has them today)

  ( ) off      it does nothing
  ( ) drafts   it writes the answer on the card; you send it                new
  ( ) answers  it sends the answer itself; each one is on Answered for you
  limit  [ 0.10 ] points a day · default: no line of yours yet
         for drafts and answers together                                    new
  A point is the engine's unit for tokens, weighed by model: the unit of Spend
  below. Today: 0.03 of 0.10 used. Its last 10 calls cost 0.004 to 0.011 each.

  Its drafts in dispatch so far                                             new
    none yet: switch drafts on to see what it would answer
    — or, after a week of drafts —
    11 drafts · you sent 8 as written · edited 2 · did not use 1 (#669: stop)
    of the 10 you sent: 6 merged · 3 were held again · 1 was stopped
  [ Submit ]   asks for a passkey touch

Branches up to date                                                 off     new
  Before a worker's visit, the engine brings the item's branch up to date
  with main when it is behind and does not conflict. It adds no visit. A
  branch that conflicts is left as it is, and its next question says so.
  In the last 30 days: 7 of 41 visits started on a branch behind main.
  4 of those 7 items later reached you as a question.
  — or, once switched on —
  brought up to date before 5 visits · left as it was, a conflict: 1
  [ Switch on · rule 1 ]   asks for a passkey touch

Reaching you per merged item
  since your mark (12 Dec 09:00): 17 questions · 12 merged items · 1.4      new
    by kind: merge 7 · accept 4 · ceiling 3 · gap 2 · third trip back 1       new
  before it: 2.5 at 30 items
  — or, with no mark —
  no mark yet: counting from the first switch-on (9 Dec)
  [ Count from now ]   asks for a passkey touch · a new mark restarts this repository's count
Spend                                                          (as built today)
  per merged item, at 12 items: 0.048 points · the bound 0.052
  the bound is the 30 items before the first switch-on, times 1.1; spend counts
  every worker run and deputy call of the merged and the stopped items
```

- **Thin history.** With fewer than five marked acceptance questions the replay reads `4 so far: too few to judge`, and lists them.
- **An engine that does not know a level or a switch** greys it out, with the reason beside it as the page does today for a rule no engine runs: `nas runs engine 6.193.0, which does not know drafts ▸ Engines`. With several engines, the page lists those that do not.
- **Already on.** A "Clean accepts" already switched on stays on at rule 1. A deputy that is `on` today is at `answers`.
- **Previews.** "Clean accepts" has its replay. The deputy cannot be replayed, since what it would read is gone once an item is stopped; its preview is the `drafts` level. "Branches up to date" counts, while off, the visits that started behind main.
- **`Count from now`** posts the mark as a setting line, and the engine counts from it; an item counts by when it merged. The measure adds both repositories: the two question counts, divided by the two merged counts, read when the merged items reach 30 or four weeks after the first mark, whichever comes first. The line by kind shows which questions are left; the engine's figures carry the kinds today.
- **Over the bound**, the Spend line reads in the page's warning tone, as today, and the measure's guard fails while it does.

## Screen 6 — the phone (390px, screen 1's card)

The phone is where he answers away from the desk. This screen serves the one-press goal there. The phone card has every part of screen 1, in the same order; the sketch shows its lower half.

```
What the worker left
  Open   selection.ts filled the context twice;
         the report before the auto-resume
         throw is not started
  Status partial
The deputy (a model) suggests: change
  note  Read only the auto-resume path of
        selection.ts and add the report before
        its throw. Leave the recovery pick as
        it is.                          [edit]
  it quotes the worker's card: "the report
  before the auto-resume throw is not started"
[ Send: change with this note ]
asks for a passkey touch
back to Build with your note, then Test,
Review and Merge again
Another answer ▸
```

- **Nothing is cut and nothing is pinned.** The send button follows the note in the page, so he passes the note to reach it.

## What one press covers

| Answer | Presses | The worst a stray press does |
|---|---|---|
| accept, when it is the usual answer | one | closes an item whose change is already on main and was marked as needing no reading |
| run-again, when the deputy suggests it | one | one more Test or CI run, no worker |
| change, with the deputy's note shown whole | one | one more Build visit, with a note he could read; a merge grant can put its result on main, so this press never rides more than 10 minutes on a touch |
| merge | two | it puts code on main |
| stop, take-out | two | it takes the item off the line, or reverts a merge |
| any answer nobody suggested, and every answer on screens 1b, 1c, 2b and 3 | two | a pick, then Submit, as today |

## Landing

- **Nothing is switched on or lowered by landing.** The touch table holds today's values. The switches keep the state they have.
- **Three things change with no switch**: the card's new parts and order; the worker's card kept on a stopped item's issue; and the count of visits that started behind main.
- **The switches are per repository**: Clean accepts, the deputy's level and "Branches up to date", each in dispatch and in claude-tweaks. Each repository needs its own mark.
- **The replay and the count's mark can land and be used first.** The replay needs no engine part, and the mark needs only the engine to count from it.
- **Engine parts land before the hub parts that read them.** A hub ahead of its engine draws today's card and today's page, and greys what that engine does not know, saying so.
- **The engine says what it knows**, as it does today in its `word`. The hub offers `drafts`, "Branches up to date" and `Count from now` only for a repository where a running engine says it knows them.
- **An engine that does not know a level treats the stand-in as off**, as an unreadable setting behaves today.
- **The count starts at his mark**, posted once that repository's three switches are set as he means to keep them. A trial at `drafts` comes before it.

## What is new, by where it lives

| New thing | Lowers the count | Engine (claude-tweaks) | Hub (dispatch) |
|---|---|---|---|
| The Clean accepts replay | yes: it is what lets him switch on | none: past events already carry the mark | the Stand-ins page's new lines |
| The count's mark | it is how the count is read | the mark as a setting; the question and merged counts from it | `Count from now`; the counts; `no mark yet` |
| The deputy's `drafts` level and its tally | yes, as the way to `answers` | the level; the draft on the event; the tally when it reads his answer, and what became of each sent draft | the level on the page; the tally; today's use of the points |
| Branches up to date | yes | the check and the update before a visit; its switch; its counts, the items that later reached him among them; the conflict line and the brought-up-to-date line on a later question | the third block |
| The worker's account on the card | no | the card's lines and the item's title travel on the `held` event; every stop posts the card on the issue | the card draws them, marked as the worker's words |
| The suggested answer and one press | no | the worker's reading and the reviewer's note travel on the event | one primary button, labelled with who suggests; the two `use …` buttons |
| When a touch is asked | no | none | the three-row table, landing at today's values; the four routes that act as him read their row; `end now` ending both clocks; the 12-hour ride opened only by a touch for one of its acts |
