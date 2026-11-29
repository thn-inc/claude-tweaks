# Perspective notes — round 1
Status: done

## 1.1 — user — serious
> NOTE: serious
> WHERE: Storyboard 11 (a hold) and 15 step 2, against the non-goals "Hub actions (priority, grant, hold, answer)" and "this order adds only the path for the engine's event file"
> NOTE-TEXT: The only way shown to answer a hold is picking an option on the hub, yet the non-goals exclude hub answers and any hub path beyond the event file. The engine's four verbs (status, check, once, run) include none to answer with. In arrival step 2 I run `engine once` by hand before the hub shows anything, so a hold there has no place to appear or be answered.
> WHY: The first guarded file, third trip back or gap I meet leaves the item held with no way for me to answer, which is the anti-goal "a hold that ends parked with nobody asked".
Outcome: changed — a hold is asked and answered on the issue, the one channel the engine obeys: the engine posts the question there and prints it, and `engine answer` writes the answer there; the hub shows the question and gets its answer button in a later order (storyboard 2 and 11, the goal on holds)

## 1.2 — user — serious
> NOTE: serious
> WHERE: Storyboard 9 (Accept) and the hub line "Accept ● waiting for you since 09:52"
> NOTE-TEXT: The storyboard stops at "It is the maintainer's turn" and never shows my turn: where I accept, what I type or click, or what "a change at Accept" is when the pull request is already squash-merged. Nothing says what happens to an item I do not accept, or one I never get to.
> WHY: The one step that is mine is the one not drawn, so items pile up at `accept:pending`, and the guard "share accepted without a change at Accept" has nothing defined to count.
Outcome: changed — Accept is drawn as the item's last question on the same channel, with three answers (accept, change, take out), never answered by silence, and the verdict becomes an event (storyboard 9, a new goal)

## 1.3 — user — serious
> NOTE: serious
> WHERE: Storyboard 2 (`engine check`: "29 touch a guarded file, by their key files"), 3 (the admit conditions) and 11 (item 7002)
> NOTE-TEXT: `engine check` counts guarded-file items among those the engine would not take, but the admit list in section 3 has no guarded-file condition. Item 7002, whose whole request is a guarded workflow file, is admitted, built and then held at Merge.
> WHY: I cannot tell whether a guarded change will be built and brought to me as a question or left untouched in the queue, so I cannot predict what granting such an item does or trust the `check` counts.
Outcome: changed — the guarded-file decision has one owner, the facts step at Merge, by the real diff; admit does not refuse such an item and `engine check` lists it as one the maintainer will be asked about (storyboard 2, 3 and 11)

## 1.4 — user — minor
> NOTE: minor
> WHERE: Storyboard 2 (the four verbs) and 6 ("resumes ... Nobody does anything"), with the non-goal on hub actions
> NOTE-TEXT: Nothing shows how I stop or pause one item, or the whole engine, when `engine status` shows it building something I no longer want. The engine restarts at login and resumes its items untold, and the only visible switch, `engine: on`, sits in a guarded file.
> WHY: My only apparent recourse is killing a process that comes back and carries on, or racing it by editing labels with an effect the storyboard does not state.
Outcome: changed — `engine pause` and `engine resume` stop and start a machine's engine and survive a login; one item stops when its grant is removed, which the engine reads before every step (storyboard 13)

## 1.5 — user — minor
> NOTE: minor
> WHERE: Storyboard 10 (the hub item card) and the goal "a dead worker is noticed"
> NOTE-TEXT: The card is drawn only from events, and an engine that has crashed or was never started after login writes none. An item stuck at "Build" would then look the same as one that is running, and nothing shows who notices a dead worker or how I am told.
> WHY: I would watch a card that looks alive while nothing moves, and find out only by running `engine status` on the right machine.
Outcome: changed — cc-router's agent restarts an engine that died or hung, and the hub card says "no word since" when a step is past the time its `started` event gave (storyboard 6 and 10)

## 1.6 — user — minor
> NOTE: minor
> WHERE: Storyboard 10, the token table's last line "v6 session lane, small records, median (from run manifests)", and the Measure
> NOTE-TEXT: The comparison I am promised (engine median at most one fifth of v6's) appears as an empty line, and its source, run manifests, reads like the "number worked out afterwards" the anti-goals forbid. No screen or command shows the running median or the three guards across the first 20 items.
> WHY: I can see one item's points but not whether the engine is meeting its bar, so the judgment the order rests on happens somewhere the storyboard does not show.
Outcome: changed — the v6 line is gone from the hub card; `engine report` prints the running median, the guards and the baseline with how it was computed (storyboard 10 and 15)

## 1.7 — smallest — serious
> NOTE: serious
> WHERE: Storyboard section 11 (the hold) and the last "Who owns what" row, against the non-goal "Hub actions (priority, grant, hold, answer)" and the goal "every hold is one question to the maintainer on the hub"
> NOTE-TEXT: The goal needs only the question to appear on the hub, and the non-goals rule out answering there. The storyboard still has the maintainer pick an option on the hub and builds a return path (hub, then cc-router's agent, then the engine). The smallest version shows the question on the hub from the `held` event and takes the answer on the issue, where the engine already writes it.
> WHY: Left as is, the order builds an answer channel its own frame excludes. Dropping it loses only answering in the same place the question is shown.
Outcome: changed — no answer travels back through the hub and the agent; the answer is read from the issue (storyboard 11)

## 1.8 — smallest — minor
> NOTE: minor
> WHERE: Storyboard section 2 (`engine status` shows two items in flight) and section 3 (admit checks "no file it would touch is being changed by another item it runs")
> NOTE-TEXT: No goal asks for more than one item at a time, and the measure is tokens per item, not throughput. The smallest version runs one item per machine, or one per repository. That drops the file-overlap check at admit, which rests on predicted key files, and leaves a single checkpoint to resume after a reboot.
> WHY: Concurrency adds a collision check and multi-item resume that the bar of 20 items or four weeks does not need. Dropping it loses throughput, mostly the time an item sits waiting on its CI run.
Outcome: changed — the engine works one item at a time in a repository and the file-overlap check at admit is gone; parallel work in one repository is a non-goal of this order (storyboard 2 and 3, a new non-goal)

## 1.9 — smallest — minor
> NOTE: minor
> WHERE: Storyboard section 12 (`allowance.json`, `reserve`, the `waiting` event) and the "room" figures in `engine status`, against the non-goal "budgets"
> NOTE-TEXT: No goal mentions account room, and the non-goals list budgets. The storyboard nonetheless adds a second file contract with cc-router's agent, a reserve rule and a waiting state. Either a goal is missing (the engine never spends the maintainer's own share) or the smallest version drops this part.
> WHY: Dropping it loses protection of the maintainer's share, and a worker that runs out mid-step would burn tries and end in a hold. Keeping it without a goal means nothing in the frame says what it must achieve or how it differs from the excluded budgets.
Outcome: changed — the frame gains the goal that the engine never spends the maintainer's own share of an account; the allowance file stays (the goals, storyboard 12)

## 1.10 — smallest — minor
> NOTE: minor
> WHERE: Project card key `conventions` (section 1) and the material line in section 4, against the goal "A project card per repository says how it is tested, which files are guarded and how careful to be"
> NOTE-TEXT: The goal names three things the card says; `conventions` is a fourth. The worked example never uses it: item 7001 matches no convention and nothing is handed over. The smallest card drops the key and the path-matching that assembles a worker's material from it.
> WHY: It is a mechanism no goal asks for and the storyboard does not show working. Dropping it loses the authoring rules for a worker changing a skill or hook file, which would probably show up as more changes at Accept or more trips back from Review.
Outcome: changed — the conventions key is kept, named in the project-card goal, and shown in use on an item that changes a skill file (the goals, storyboard 4)

## 1.11 — smallest — minor
> NOTE: minor
> WHERE: Storyboard section 2, `engine check` with no argument (the count of 790 open issues by reason)
> NOTE-TEXT: No goal needs a census of the whole queue. The frame lists sorting the open single issues as a non-goal, and the per-item form (`engine check` with an issue number) already gives the refusal reason. The smallest version keeps the per-item form and drops the counts.
> WHY: The census has to classify every open issue by size, shape, grant, guarded key files and blockers, only to print numbers no goal or guard reads. Dropping it loses the view of how much supply a grant would add.
Outcome: declined — the maintainer decided on 2026-11-28 that a standing count shows how many open single issues the engine can take and why it refuses the rest; it is one list call and no model

## 1.12 — smallest — minor
> NOTE: minor
> WHERE: Storyboard section 4, "The card travels in it, so the hub holds a copy of everything a restart needs"
> NOTE-TEXT: The restart goal is met by the checkpoint and card on the machine, as section 6 shows. The engine may not call the hub, and a second machine taking over is a non-goal, so nothing can read the hub's copy back. The smallest event carries tokens and outcome only.
> WHY: Every worker event carries up to 4,000 characters, and the hub stores them, for a recovery path the frame rules out. Dropping it loses only the hub's ability to show the card text, which no goal asks for.
Outcome: changed — the claim that the hub's copy of the card serves a restart is dropped; the card stays in the event only so the hub can show what each step did and decided (storyboard 4)

## 1.13 — ownership — serious
> NOTE: serious
> WHERE: Storyboard section 11 (the hold) and the "A hold's question and its answer in transit" row, against the non-goals "Hub actions (priority, grant, hold, answer)" and "this order adds only the path for the engine's event file"
> NOTE-TEXT: The storyboard gives the hub three duties the frame puts out of scope: turning a `held` event into a needs-you question with options, taking the maintainer's pick, and handing it back. The answer on its way back has no named file or durable owner: only `allowance.json` is shown going from the agent to the engine, and the answer is not among the example files fixed first. The first table row also lets the maintainer write the answer on GitHub, so two channels can carry it and neither is named as the one the engine obeys.
> WHY: A held item never times out and no answer is assumed, so if nobody builds or owns the answer path, every hold ends parked with a question nobody can answer, which is the anti-goal.
Outcome: changed — the issue is the answer's one durable home and only an account with admin rights on the repository can answer; the hub's part is to show the question (storyboard 11, who owns what)

## 1.14 — ownership — serious
> NOTE: serious
> WHERE: Section 1 (the project card), section 5 (Test runs `tests.affected`), section 8 (the "no guarded file" fact), and the row "The project card | the repository"
> NOTE-TEXT: The card's writer is "the repository", which is not a part. The implement worker has Write, Edit and Bash in a working copy that contains the card. The storyboard does not say whether the engine reads the card from main or from the item's branch when it runs the tests and checks the guarded list.
> WHY: If it reads the branch, an item can drop its own guard line or change its own test command and still pass all five facts, so a merge the maintainer should have been asked about lands unasked.
Outcome: changed — the engine reads the project card from main when it admits the item and the checkpoint records that commit; a change to the card is itself a guarded change (storyboard 1, 3 and 8)

## 1.15 — ownership — serious
> NOTE: serious
> WHERE: Measure, section 10 (the "weekly points" column and the "v6 session lane … (from run manifests)" line), and the row "What the floor shows | the hub, from events only"
> NOTE-TEXT: No part produces the measure. The token weights that turn tokens into points are needed by the engine's room check, the hub card and the measure, and none of them owns the weights. The v6 median comes from run manifests that no part carries, on a hub said to show events only. The maintainer's verdict at Accept and the old merge check's verdict on engine-built items are written by nothing, though two of the three guards depend on them.
> WHY: The one-fifth bar and its guards cannot be read from what the parts write, so success would be judged from a number worked out afterwards, and the Accept row on the hub has no event that ever ends "waiting for you".
Outcome: changed — the engine writes each worker's points and the weights' version into its event, `engine report` owns the measure, the Accept verdict is an event, and the old merge check runs in shadow on the first twenty items as an event of its own (storyboard 4, 7, 9 and 15)

## 1.16 — ownership — minor
> NOTE: minor
> WHERE: Section 2 (`engine check`: "29 touch a guarded file, by their key files", counted apart from "31 the engine would take now") against section 11 (item 7002 is taken, built, and held at Merge)
> NOTE-TEXT: Two steps own the guarded-file decision with different outcomes. Admit appears to refuse an item by its declared key files, while facts holds it by its real diff with a question. Item 7002's key file is the guarded workflow, yet it was admitted.
> WHY: A builder cannot tell whether a declared guarded change is refused outright or built and asked about, so the supply count and the number of holds reaching the maintainer both depend on a guess.
Outcome: changed — as 1.3: only the facts step at Merge decides on a guarded file (storyboard 3 and 8)

## 1.17 — ownership — minor
> NOTE: minor
> WHERE: Goal "a dead worker is noticed", the cast row for cc-router's agent ("starts the engine at login"), and section 6
> NOTE-TEXT: The storyboard shows no part noticing a dead worker and no event for it; it says only that one costs no try. Nothing owns the engine's own liveness between logins, because the agent starts it once and the hub shows only what the engine writes.
> WHY: An engine that dies or hangs mid-day leaves its items claimed and its last step shown as running, with no part placed to say so or restart it.
Outcome: changed — the engine owns its workers' liveness (an exit, or silence past a limit) and cc-router's agent owns the engine's (storyboard 6, who owns what)

## 1.18 — ownership — minor
> NOTE: minor
> WHERE: Section 15 step 4 ("v6's session drain leaves the items the engine would take") against section 3 (admit), "v6 is frozen", and the non-goal on changing v6's session lane
> NOTE-TEXT: Which lane takes an item is owned twice: by the engine's admit rule, and by a rule v6's drain must gain to leave the same items. The storyboard does not say where that second rule lives, or how it stays equal to admit as the project card and process data change.
> WHY: Sessions on older plugin versions, or a drain whose copy has drifted, will keep taking items the engine would take, so the expensive lane builds them and the comparison group shifts unnoticed.
Outcome: changed — as 1.25: the claim is the one owner of which lane builds an item (storyboard 3)

## 1.19 — token-cost — serious
> NOTE: serious
> WHERE: Storyboard section 4, "Code assembles its whole input from three things, and nothing else is in its context", and the example event beside it
> NOTE-TEXT: The design does not name or bound the fixed load of a headless worker: its system prompt, tool definitions, and whatever the repository and plugin make any session load at start. The storyboard's own example shows it: a 900-token brief plus an issue body gives 61,377 cache-write tokens and about 50,000 cache-read tokens per turn over 38 turns. It is also unsaid whether that fixed part counts against the `context` ceiling, or is ordered so a later worker reads it from cache.
> WHY: The frame says context per turn is the lever, and this fixed part is paid on every turn of every worker, try and trip back. If the worker is launched as a default process in the working copy, the one-fifth bar is set by a cost the design never mentions.
Outcome: changed — a worker is launched bare, its fixed starting load is measured per repository in the order's first part, and a start ceiling in the process data is checked on the first turn and counts against the context ceiling (storyboard 1 and 4)

## 1.20 — token-cost — serious
> NOTE: serious
> WHERE: Measure; storyboard section 6 (the `resumed` event) and section 10 (tokens "drawn only from the events")
> NOTE-TEXT: Tokens reach the events only on a `finished` line. A worker killed by a reboot or found dead leaves a `resumed` line with no tokens, and whether a worker stopped at a ceiling reports its tokens is unsaid. The measure also counts only merged items, so the spend on items that fail all tries, or are held and then stopped or returned to Shape, sits in no number.
> WHY: The hub's "whole item" figure and the engine median would be lower than what the account paid, and shown as fact. The comparison against v6 could pass while the weekly gauge drains faster than the measure says.
Outcome: changed — the engine tallies tokens from the worker's stream to disk, so a worker that was killed or stopped at a ceiling still ends in an event with its tokens, and the report shows total spend per merged item beside the median (storyboard 4, 6 and 15, the measure)

## 1.21 — token-cost — minor
> NOTE: minor
> WHERE: Storyboard sections 4, 5, 7 and 8 (the material for a step) and the project card's `conventions`
> NOTE-TEXT: Only the card (4,000 characters) and the local failing output (200 lines, with no line length limit) have a size limit. The issue body, the branch diff, the failing CI job's output, a review finding used as material, each convention document handed over whole, and what the worker's own Bash commands print are all unbounded. Each stays in context for every later turn, and the ceiling is checked only after the tokens are spent.
> WHY: Cost per worker grows with the size of documents and logs nobody is watching. An oversized input is found by paying for it, where a size check in code before the worker starts would cost nothing.
Outcome: changed — every kind of material has a size limit in the process data, checked by code before the worker starts, and a worker's command output is capped (storyboard 1 and 4)

## 1.22 — token-cost — minor
> NOTE: minor
> WHERE: Storyboard section 4, "that counts as a try", and `"tries": 2` in the process data
> NOTE-TEXT: What a second try starts from after `turn-ceiling` or `context-ceiling` is not said. If it gets the same brief, card and material under the same ceiling, with no card from the stopped worker, it will most likely hit the same ceiling again.
> WHY: A failure that is fixed by the input is paid for twice at the full ceiling (up to 60 turns at up to 120,000 tokens each) before the item is held, and the second payment buys nothing.
Outcome: changed — a worker stopped at a ceiling is not tried again; the item is held with the recommendation to split it (storyboard 4 and 11)

## 1.23 — token-cost — minor
> NOTE: minor
> WHERE: Process data (`turns`, `context`, `tries`, `roundTrips`), the "budgets" non-goal, the median in the Measure, and section 12, "what the step may use"
> NOTE-TEXT: Nothing bounds an item's total, only each worker. The ceilings allow about 7.2 million cache-read tokens per Build try against 1.9 million in the example, times two tries and three visits, plus Review on the capable tier each visit. How "what the step may use" is worked out from those ceilings for the allowance check is also unsaid.
> WHY: A median cannot show a tail of items that cost twenty times the typical one, though the weekly gauge pays for it in full. An allowance check based on the worst case would make items wait most of the time; one based on a guess can overrun the maintainer's reserve.
Outcome: changed — an item ceiling in points holds the item, and the room check uses the step's median from past events with a starting value in the process data (storyboard 1 and 12)

## 1.24 — token-cost — minor
> NOTE: minor
> WHERE: Measure, and the hub card line "v6 session lane, small records, median (from run manifests)"
> NOTE-TEXT: The engine side is counted from per-step events by token kind and model. The v6 side comes from run manifests, and the design does not say they count the same things, such as subagent tokens or cache reads and writes by kind and model.
> WHY: If the manifests count less or more than the events do, the one-fifth ratio compares two different quantities, and the bar can be passed or missed for that reason alone.
Outcome: changed — the baseline is computed once, before the engine's first item, from the transcripts of v6's small records by the same counting rule and weights, and the report names that method (storyboard 15)

## 1.25 — introduction — serious
> NOTE: serious
> WHERE: Storyboard 15 steps 2 and 4 ("Nothing has changed for any other session"; "v6's session drain leaves the items the engine would take"), against the non-goal "Any change to how v6's session lane builds" and the anti-goal on v6 runs in flight
> NOTE-TEXT: The switch needs v6's session drain to stop taking the items the engine would take, but nothing says how the drain learns that. A session on the previous release cannot learn it at all, and it is unsaid whether the engine's claim on the issue is one a v6 session honors. In step 2 the drain has not been told anything yet, so a session can pick the same item the maintainer is running by hand with `engine once`.
> WHY: During the side-by-side period two lanes can build the same item, giving two branches and two pull requests, and the frame's own non-goal forbids the change that would prevent it.
Outcome: changed — the engine claims an item with the claim v6 already uses, which v6's queue pull leaves alone, so no rule is added to v6 and whichever lane claims first builds it (storyboard 3 and 17)

## 1.26 — introduction — serious
> NOTE: serious
> WHERE: Storyboard 11 (a hold is asked and answered on the hub) against storyboard 15 steps 2 to 3 and the non-goal "Hub actions (priority, grant, hold, answer)"
> NOTE-TEXT: In step 2 the engine already builds real items by hand, but the event file is not carried to the hub until step 3, so a `held` event written then is read by nothing. The answer route is also listed as a non-goal, while storyboard 11 depends on the maintainer answering on the hub and the agent bringing that answer back.
> WHY: The first hold during the hand-run stage sits with nobody asked and nothing timing out, which is the anti-goal "a hold that ends parked with nobody asked", on the first day of use.
Outcome: changed — as 1.1: in the hand-run stage a hold is on the issue and in the terminal, before any event is carried (storyboard 11 and 17)

## 1.27 — introduction — serious
> NOTE: serious
> WHERE: Storyboard 2 (four verbs: status, check, once, run) and storyboard 15 step 4 (the agent starts `engine run` at login; `engine: on` in the project card)
> NOTE-TEXT: Once the agent starts the engine at login there is no stated way to pause it, stop it or back out. No verb does it, hub hold is a non-goal, and the only switch shown is `engine: on` in a committed file that the card itself lists as guarded. Whether the engine reads that card from main or a local copy is unsaid, as is what happens to items in flight when it is switched off.
> WHY: If the engine misbehaves in its first week, the maintainer has no documented off switch faster than landing a change to a guarded file, and killing the process only lasts until the next login.
Outcome: changed — as 1.4: `engine pause` is the off switch and survives a login (storyboard 13)

## 1.28 — introduction — serious
> NOTE: serious
> WHERE: Storyboard 14 and step 6 of 15 (delete the v6 driver, the `express-driver` settings and the model merge check after the first twenty items), against the goal's wording and the Measure
> NOTE-TEXT: The deletion is triggered by a count of twenty built items, not by the one-fifth bar being met or by the guard "what Review missed that the old merge check would have stopped" coming out clean; the goal names a third condition ("once the engine has taken its records"). It is also unsaid whether v6's session lane, or a session on the previous release, still reads the `express-driver` settings or uses the model merge check.
> WHY: The old merge check can be removed while its replacement is still shown to be missing things, and removing settings or a check that a previous-release session reads would break a v6 run in flight, which is an anti-goal.
Outcome: changed — the v6 driver is deleted when the bar and its guards have been read and the engine admits what the driver admitted; only the driver's own merge-check worker goes with it, and the merge check v6's session lane uses stays (storyboard 16, the goals and non-goals)

## 1.29 — introduction — minor
> NOTE: minor
> WHERE: Storyboard 12 (`allowance.json` is written by the agent, with the maintainer's reserve) against storyboard 15 step 2 (the engine used by hand before any agent step)
> NOTE-TEXT: The hand-run stage comes before any step in which the agent does something for the engine, yet admitting an item requires "the account has room", read from a file only the agent writes. What `engine once` does when that file is missing or stale is not said.
> WHY: Either the first hand runs refuse every item, or they run with no reserve and eat into the maintainer's own share during the stage meant to build trust.
Outcome: changed — with no allowance file, or a stale one, no worker starts; a hand run needs an explicit `--unchecked` (storyboard 12 and 17)

## 1.30 — introduction — minor
> NOTE: minor
> WHERE: Storyboard 2 (`engine 7.0.0 · running since 08:02`), storyboard 4 (checkpoint pins `build-an-item@1`) and storyboard 11 ("nothing times out")
> NOTE-TEXT: The engine is a long-running program started at login, and the process data and briefs ship with the plugin, but nothing says how a plugin update reaches the running engine. Nor does it say what happens to an item checkpointed or held under one process version when the next arrives.
> WHY: Every later release of the engine is introduced through this path; left unsaid, a fix may not take effect until the next login, or a held item may resume weeks later under briefs and steps it was not started with.
Outcome: changed — at admit the engine copies the process data and briefs into the item's folder and the item runs on that copy to its end; the agent restarts the engine between steps when the installed version changes (storyboard 3 and 6)
