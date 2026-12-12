# Perspective notes — round 1
Status: done

## 1.1 — user — serious
> NOTE: serious
> WHERE: Storyboard 0, the switch and the `engine status` warning; frame, the one-click answering order's count
> NOTE-TEXT: The frame says the wider route is switched on in a repository only after that repository's count has been read, but the example shows it switched on at 22 of 30 with a warning that a medium item "is counted in it". The warning appears in `engine status` only after he has merged the settings pull request, and it does not say what he should do next.
> WHY: He can spoil the count the anti-goal protects with one ordinary merge, learns it afterwards, and is left guessing whether to switch back off or whether the count is already unreadable.
Outcome: changed — storyboard section 0: the engine itself does not start the wider route in a repository while that repository's count is open, and `engine status` says when it will; the example no longer shows a switch-on inside the count. Frame, Measure: the same rule

## 1.2 — user — serious
> NOTE: serious
> WHERE: Storyboard 1, "Holdout scenarios, written at Shape and never shown to a builder"; Who owns what, the Shape row; frame, the 93 medium items already ready
> NOTE-TEXT: The medium items waiting in the queue passed Shape before holdout scenarios and lenses existed, and nothing says what the route does with an item that has none. It could run without the step, be refused at the door, or have to go back through Shape, and the acceptance comment for that case is not shown.
> WHY: Either he must re-shape up to 93 items before the engine takes them, which nobody told him, or the first 20 measured items run a route that differs from the one he read the score for.
Outcome: changed — holdout scenarios leave this order (1.7), so the route that is switched on needs nothing from Shape that the waiting items lack; frame non-goals and storyboard walk 1

## 1.3 — user — serious
> NOTE: serious
> WHERE: Storyboard 0, the replay score table
> NOTE-TEXT: The lens step is marked "on: more than the spread", but it gains one item (8 to 9) and the stated spread is one item. Holdouts also gain one, and document gains none at a higher price yet stays on as "light". Nothing says who sets on and off, by what rule, or what score the whole route needs before he may switch it on.
> WHY: The table is the quality gate he reads before the switch, and as drawn he cannot tell a step that won from one inside the noise. He either trusts labels the numbers do not support or has to invent the bar himself.
Outcome: changed — storyboard section 0 prints the rules with the score: the route's bar is fixed before the first score (9 of the 12 medium items in both runs), and a candidate step is on only if it gains more than the spread in both runs; frame goal 6 and Measure carry the bar

## 1.4 — user — serious
> NOTE: serious
> WHERE: Storyboard 3a and 3b, the notices; The order it arrives in, steps 4 and 12
> NOTE-TEXT: Every refusal becomes a notice on the issue from step 4, so the medium items and parts get a "does not take this item" notice that stops being true at switch-on. Only the given-back notice says how it ends (delete the comment); nothing says what happens to a door notice when the setting changes or he edits the item's key files.
> WHY: He reads a notice saying the engine does not take an item it is building, and the session lane, which reads the same notices, may take that item too. Landing step 4 also puts a comment on about 111 issues at once.
Outcome: changed — storyboard walk 3: no notice is posted for an item the engine does not take; a refusal stays an event and is listed in `engine status`; only a given-back item gets a comment

## 1.5 — user — minor
> NOTE: minor
> WHERE: Storyboard 1, the table "What can still stop a medium item for him"; anti-goal "No added step stops for the maintainer"
> NOTE-TEXT: A hold on a medium item is described as "held, as today" but never drawn. He is not shown whether it names the task, the plan or what was tried, nor what stop or a change note means at task 3 of 5 when the engine may no longer ask for a session. A holdout that fails is sent "back to Build, as a failed test is", which today ends in "Held at Test", while the anti-goal says it never stops for him.
> WHY: Build-side holds are the questions the guard counts. He would be answering about a plan he sees only in the acceptance comment, and possibly about a scenario he was told would never reach him.
Outcome: changed — storyboard walk 1 draws a hold on a medium item: it names the task, the plan line and what was tried, and says what `change` and `stop` do; the failed-holdout case is gone with holdouts (1.7), and the anti-goal no longer names it

## 1.6 — user — minor
> NOTE: minor
> WHERE: Storyboard 4b, "When the setup itself fails, so that no test can run"
> NOTE-TEXT: This is the 10 December case, and it gets the quietest signal in the storyboard. The `engine status` example covers only the partial failure, and for a total failure the record is refused at the door with a notice that takes no answer, apparently after he has granted it, while every item waits with no question.
> WHY: The whole floor can stand still until he happens to look, and he learns the fix is his only after a grant that led nowhere.
Outcome: changed — storyboard walk 4b draws the case where the setup itself fails: the record's first lines say, before the grant, which lane can build it, and the hub shows one board row and notifies as it does for an engine question

## 1.7 — smallest — serious
> NOTE: serious
> WHERE: Storyboard section 0 (the four candidate steps), arrival step 8, and the Shape row of "Who owns what"
> NOTE-TEXT: The smallest version is the plan plus one task a visit, with all four candidates (lenses, holdout scenarios, a finding needs a failing test, document) left to a later order; the goals themselves say these are "candidates scored this way, not goals". On the storyboard's own example figures, dropping them loses 2 of 12 passes (8 to 10) and saves 0.09 points per item. Each kept step gains exactly 1 item, which equals the stated spread of 1 item, yet lenses are marked "on: more than the spread".
> WHY: Each candidate must be fully built before it can be scored, including the additions to what Shape writes. A 12-item set with a 1-item spread cannot show a single step beating the route without it, so the work is either wasted or switched on against the sixth goal.
Outcome: changed — frame goal 6 and non-goals, storyboard sections 0 and 1 and the order of arrival: the route that is switched on and measured is the plan, one task a visit and a review sized by code. Holdout scenarios, a finding that needs a failing test and Document leave this order for the next, with racing builders. One candidate stays, scored after the switch-on as a part of its own: the plan read by a lens

## 1.8 — smallest — minor
> NOTE: minor
> WHERE: Arrival steps 1 and 11 (the shared events as example files, the hub's parts) and the hub row of "Who owns what"
> NOTE-TEXT: No goal and no part of the measure needs the hub to draw the new stations, the tasks, the notice on a card or the board row. Every walk is already carried by the issue comment and `engine status`, and the shared example files in step 1 appear to exist mainly to serve the hub. Dropping both loses only the floor view of a medium item's tasks and of a failing base.
> WHY: A second repository's display work and a cross-repository event contract sit in front of the switch-on, though the measure reads none of it.
Outcome: changed — storyboard owner table and order of arrival: the hub's parts shrink to two, labelling the new station and task on the floor and one board row when main fails in the engine. Declined in part: the shared example files stay, because an event change without them breaks the hub's floor for every item

## 1.9 — smallest — minor
> NOTE: minor
> WHERE: Walk 4b ("3 items go on: their tests do not include those 11", the engine taking the record as an item, the list of merged pull requests, the comment for a later base)
> NOTE-TEXT: The goal asks for one record naming the failing tests, routed to a lane that can fix it, in place of a hold per item. The smallest version files that record and lets every item wait with no question until the base passes. It drops the per-item prediction of which tests an item will run, the engine building its own base fix, and the bookkeeping for a later base. Dropping these loses the throughput of the unaffected items for the hours of the outage (3 h 10 min in the example).
> WHY: With the required check of 4a in place this is the rare residue. Predicting an item's tests before it is built is the dearest mechanism in the walk, and a wrong prediction sends an item into the very failure the record exists to absorb.
Outcome: changed — storyboard walk 4b: no prediction of an item's tests. An item waits at its Test step, with no question, until the base passes; items before Test go on. Kept: the engine may build the fix record itself, since its own Test step does not wait for the base

## 1.10 — smallest — minor
> NOTE: minor
> WHERE: Walk 2, the comment the engine keeps and replaces on the order's parent
> NOTE-TEXT: The second goal needs only that the door takes a part once its blocking parts are merged and that the builder gets the part's body and the order's body. The replaced parent comment and its closing line are a status surface no goal asks for. Dropping it loses the one place that shows which part each waiting part waits for; that reason would instead sit on each part or in `engine status`.
> WHY: It is one more comment kind to keep correct across every part's movement, for an order the engine does not close and the measure does not count.
Outcome: changed — storyboard walk 2: the comment on the order's parent is dropped; `engine status` says which part each waiting part waits for

## 1.11 — smallest — minor
> NOTE: minor
> WHERE: Walk 3c, the first row of the limits table (delete, rename, make executable, done by the engine at its commit step) and the matching `Needs:` values
> NOTE-TEXT: The frame's known limits are no git write, no `.claude/**`, a missing tool and a test the sandbox refuses; it never says a worker cannot delete, rename or mark a file executable. The smallest version would give such items back like any other `Needs:`. On the example report that sends 14 acts' worth of items to the session lane, so the row may well earn its place, but the frame does not show it.
> WHY: This is the only row where the engine acts on a worker's unchecked word inside the working copy, and it is built on a limit the frame's evidence does not name.
Outcome: changed — storyboard walk 3c: the row for delete, rename and executable is removed, and the limits table is rebuilt from the week's change notes (how Bash may be used, what a worker need not prove, edits on GitHub). A worker that needs a delete or rename names it under `Needs:` and the item is given back; the report counts it

## 1.12 — ownership — serious
> NOTE: serious
> WHERE: Who owns what, the session lane's queue row; section 0, the switch in `.claude-tweaks/policy.yml`
> NOTE-TEXT: Whether an item is the engine's is decided at the engine's door, but the session lane must "leave what the engine takes" before any notice exists. So it either repeats the door's reasons from the setting (size, blocked parts, screen path, protected path, body length) or treats "no notice" as the engine's. The setting is owned by the repository, while the engine runs on one Mac.
> WHY: Two copies of the door's verdict will drift, so the session lane takes items the engine can take. Or an item with no notice belongs to nobody wherever no engine is running, which includes a Windows or Linux user of a repository whose settings file says the engine takes medium items.
Outcome: changed — storyboard walk 3 and owner table: one door, one code. The session lane's queue calls the engine's own door function from the same plugin release, so there is one verdict and no notice to read. The drain prints how many items it left for the engine, and naming an item still builds it where no engine runs

## 1.13 — ownership — serious
> NOTE: serious
> WHERE: Section 4a, the "engine sandbox" check and `tests/sandbox-refused-suites.txt`
> NOTE-TEXT: The check is owned by CI in each repository, but what it must equal is owned by the engine's code as installed on the engine's machine: the sandbox's rules and the tests its Test step selects. Nothing owns keeping the two the same, least of all in dispatch. The refused-suites file is shown with one reader, the check; the storyboard does not say the engine's Test step reads it too.
> WHY: A suite listed in that file, or a sandbox rule changed in the engine but not in the check, gives a green required check and a main the engine cannot build. That is the 10 December case the goal says cannot happen.
Outcome: changed — storyboard walk 4a and owner table: the check is one engine command that runs the Test step's own base test, with the same sandbox rules, test selection and refused-suites file; CI only calls it. The check prints the engine version it ran, and `engine status` warns when the machine's engine differs

## 1.14 — ownership — serious
> NOTE: serious
> WHERE: Section 3c, the limits table, the rows for `Needs:` and "the look back adds a line"
> NOTE-TEXT: The engine deletes, renames and makes files executable on a worker's unchecked `Needs:` line, with a right the worker does not hold. Nothing owns checking that the target is inside the task's files and not a guarded file or a test. A new line, including which of the three outcomes it gets, is added by the look back, which has no row in the owner table and no named step with a probe.
> WHY: The worker in effect decides an act it may not do, and a look back can add "the engine does it" for a new limit. Both are the anti-goal of removing a question by widening a right. An unchecked `Needs: network` also lets a worker move an item to the session lane, though its row says it decides nothing about the route.
Outcome: changed — storyboard walk 3c and owner table: the engine no longer acts for a worker (1.11); the limits table is guarded data of the engine, so a new line is a change the maintainer reads at Merge, and a line that would make the engine act carries its probe. That an unchecked `Needs:` can send an item to the session lane stays a named risk, counted in the report by need

## 1.15 — ownership — minor
> NOTE: minor
> WHERE: Section 3a and 3b, the not-taken and given-back notices and the kept branch
> NOTE-TEXT: The notices are the state that says which lane has the item, but only the given-back one has a release: he deletes the comment, an act missing from the maintainer's row. Nothing owns withdrawing a not-taken notice after the item is cut as the notice advises. Nothing owns the kept branch `item/5302-1` once the session lane takes the item.
> WHY: An item the engine could now take stays with the session lane on a stale notice. Kept branches pile up or get built on by a lane that did not make them, and a given-back comment still stands on an item the session lane has merged.
Outcome: changed — storyboard walk 3 and owner table: only the given-back comment exists; the maintainer ends it by deleting it (now in his row), and the engine removes the comment and the kept branch when the issue closes

## 1.16 — ownership — minor
> NOTE: minor
> WHERE: Section 4b, the record for a failing base
> NOTE-TEXT: The engine files a record that goes straight to his grant and then to the door. The door needs a size and key files to choose a route, and those belong to Shape, which this record never passes. When the door does not take it, the fix is owned by "the session lane or he", two owners with no rule between them.
> WHY: The record that unblocks the waiting items can itself sit unrouted or be refused for its shape. With two possible fixers, the items wait with no question and nobody is told the fix is theirs.
Outcome: changed — storyboard walk 4b: the engine files the record in ready shape (its key files are the failing test files, its size follows from their count); after the maintainer's grant it is an ordinary item and the door's verdict picks the lane

## 1.17 — ownership — minor
> NOTE: minor
> WHERE: Section 1, "Holdout scenarios, written at Shape and never shown to a builder"; Who owns what, the Shape row
> NOTE-TEXT: Shape owns writing the scenarios, but the 93 medium items already ready and granted have passed Shape, and nothing owns writing theirs or those of the 12 medium replay items. Nothing owns where a scenario is kept so that the Test step reads it while a builder, who is given the item's body, never does.
> WHY: The step is scored and then run on items that have no scenarios, or the scenarios sit in the body the builder reads and stop being holdouts. Either way the "5 of 5 pass" line in the acceptance comment means nothing.
Outcome: changed — holdout scenarios leave this order (1.7); frame non-goals

## 1.18 — token-cost — serious
> NOTE: serious
> WHERE: Storyboard walk 1, the table "What can still stop a medium item"; non-goals ("budgets stay in slice 5")
> NOTE-TEXT: Every bound on a medium item is counted in trips or ceilings per task, and the number of tasks is itself unbounded because the planner may split. Nothing stops an item in points: two test trips and two ceiling visits per task, plus review and holdout trips whose limit is not stated, plus a restart, all multiply. Budgets are explicitly left to slice 5.
> WHY: One bad medium item can spend more than the bar, or more than the session lane's price, before any hold. The measure only shows this afterwards as a worse average, and a stopped item is then paid for again on the session lane.
Outcome: changed — storyboard walk 1: the process data caps the tasks of an item after splits and the trips of an item; the plan check prints the plan's worst-case points, and a plan over the cap means the item is large and is not built. No new kind of question

## 1.19 — token-cost — serious
> NOTE: serious
> WHERE: Storyboard walk 1, the lines at 08:58 to 09:14 (test, review, document) and the goal "no worker visit ends at the context ceiling because of the item's size"
> NOTE-TEXT: The plan check sizes only build tasks, but the review by two lenses, the fix after a review note or a failed holdout, and the document step each read the whole change. Their cost grows with the item's size and repeats on every trip back (two lenses read again). The report counts ceilings only as "1 of 84 tasks".
> WHY: The largest reads on the route are the ones with no size check and no split. A medium item can reach the ceiling at Review or in a whole-change fix, burning full context windows where the report does not show it.
Outcome: changed — storyboard walk 1: every visit is sized by code before it starts. A review read is split along the plan's tasks when the whole diff does not fit, a fix is a task that names its files, and the report counts ceilings for every kind of visit

## 1.20 — token-cost — serious
> NOTE: serious
> WHERE: Storyboard section 0, the replay score rows "+ the plan read by lenses" and "+ holdout scenarios at Test"; the owner table row for Shape
> NOTE-TEXT: Holdout scenarios and lenses are written at Shape (`/claude-tweaks:specify`), outside the engine. Neither the score's "points per item" nor the measure says it includes that writing cost, on which lane and at which price it is paid, or whether it is paid for every shaped item or only those the engine later builds.
> WHY: A step can be switched on by a score that leaves out its dearest half. If Shape runs at session prices, the added cost per item could be larger than the 0.03 to 0.06 the score shows and would never appear in the engine's spend per merged item.
Outcome: changed — the steps written at Shape leave this order (1.7); storyboard section 0 states the rule for any later candidate: its score includes what it costs outside the engine

## 1.21 — token-cost — minor
> NOTE: minor
> WHERE: Storyboard section 0, the replay score ("29 items, each route scored twice"), and arrival steps 6 to 8
> NOTE-TEXT: The replay's own token cost is not stated, bounded or counted in the measure. On the example numbers, 12 medium items times 2 runs times 6 route rows is about 80 points, against a saving of about 4.5 points per merged medium item. It is paid again each time a step or the route changes.
> WHY: The scoring can consume roughly the saving of the first 18 of the 20 measured medium items without appearing anywhere. With no rule for when a re-score is due or how many rows it runs, the cost grows with every candidate step added later.
Outcome: changed — storyboard section 0: before the switch-on only the medium route is scored (12 items, twice); the row for medium items on the small route is dropped; the score's own cost is printed with it and in the report; a new score is due only when a scored file changes

## 1.22 — token-cost — minor
> NOTE: minor
> WHERE: Storyboard 3b (given back during Build) and the limits table row "the same limit a second time on one item"
> NOTE-TEXT: A limit found in the work is paid for up to that point, and the item is then built on the session lane at full price. Nothing says the planner must declare `Needs:` at the plan step before any build visit, or that the session lane starts from the kept branch.
> WHY: On a medium item a need that shows at task 4 of 5 costs most of the engine's route plus the whole session-lane price. The measure counts only the engine's share, so the true cost of a given-back item is the highest of any path and is invisible.
Outcome: changed — storyboard walk 3: needs are asked first at the plan step, so most give-backs cost the plan only, and the report shows the spend on given-back items. Declined in part: the session lane does not start from the kept branch, because it would inherit work nobody reviewed

## 1.23 — token-cost — minor
> NOTE: minor
> WHERE: Anti-goal "a small item costs no more than today"; arrival step 4; limits table (3c); the report's small column
> NOTE-TEXT: The limits changes land on small items before the replay set exists and are not scored. They add the limits to the first lines of every worker's brief (a table the look back keeps growing, with no stated cap) and a new trip-back for sandbox refusals. The report prints spend divided by merged, not the median the anti-goal is stated in.
> WHY: The brief is paid on every visit, about 12 times for a medium item, so each line added to the table is a recurring cost. The 0.025 median cannot be checked from the report, so the anti-goal can be broken without anyone seeing it.
Outcome: changed — storyboard walk 3c, order of arrival and report: the brief's limit lines have a fixed size in the process data, the small route is scored again on its 17 items before the limits part lands, and the report keeps the median per route

## 1.24 — introduction — serious
> NOTE: serious
> WHERE: "The order it arrives in", steps 4 and 5 against steps 10 and 11; walks 3a, 3b and 4b
> NOTE-TEXT: The limits table, the door's notices and giving back change small items "from the day it lands" at step 4, and every such notice says "the session lane takes it". The session lane's queue only learns to read notices at step 10, and the hub only shows them at step 11. In between, a small item that today would raise a Build hold gets a notice that takes no answer and that nothing reads.
> WHY: During the weeks between those steps, a given-back or not-taken small item can sit in the line with spend and a kept branch. The engine will not retake it, the session lane still treats it as the engine's, and the maintainer is no longer asked, so the item is stranded where today it is at least a question.
Outcome: changed — storyboard order of arrival: give-back and the queue's reading of it ship as one part, and no notice is posted that nothing reads (1.4)

## 1.25 — introduction — serious
> NOTE: serious
> WHERE: Walk 4a and step 3, the required "engine sandbox" check ("Useful from the day it lands; it has no switch")
> NOTE-TEXT: Nothing says what state main and the open pull requests are in on the day the check becomes required. Tests that already fail under the sandbox, pull requests opened before the check existed, and runs in flight on both lanes all meet a required macOS check with no advisory period and no stated initial content for `tests/sandbox-refused-suites.txt`. The only escape named is a guarded file the maintainer must read.
> WHY: If main is not already clean under the sandbox when the check lands, every pull request in the repository goes red at once, including the one that would fix it. Each way out is a guarded-file hold for the maintainer, which is a burst of the stops this order exists to remove.
Outcome: changed — storyboard walk 4a: the check lands not required; the pull request that adds it fixes or lists what fails on main; it becomes required after 20 merges in a row are green under it; an open pull request gets it when it is next brought up to date

## 1.26 — introduction — serious
> NOTE: serious
> WHERE: Walk 3a ("every refusal is a notice on the issue, one per item and reason, and the session lane reads it"), the door's reasons table, and step 12
> NOTE-TEXT: Notices are standing state, but only the given-back notice says how it is withdrawn. From step 4 until switch-on the engine still refuses medium items and parts, so on the frame's own count about 111 issues may get a notice on the first day. Nothing says what happens to "not small" or "part of an order" notices when the switch flips, or to screen-path notices when slice 5 lands.
> WHY: The first day could be a flood of comments and notifications across two repositories. At switch-on the session lane, which takes what a notice says the engine did not take, may be reading stale notices on exactly the medium items the engine now takes, so the lanes compete and the reach guard reads low for a reason unrelated to the route.
Outcome: changed — as 1.4: no notice for an item the engine does not take, so there is no standing notice to withdraw at the switch-on

## 1.27 — introduction — minor
> NOTE: minor
> WHERE: Walk 0, the switch line (`engine-takes: small, medium, parts`, "before: engine-takes-small: on, which keeps meaning small"); owner row "The session lane's queue"
> NOTE-TEXT: The session lane's queue ships in a plugin whose sessions run mixed versions, and the frame keeps that lane alive for Windows and Linux users. A session on the previous release does not know the new key or the notices, and the storyboard does not say whether the old key stays in the file, which key wins when both are present, or what an older reader concludes.
> WHY: For as long as older sessions run, they either keep taking medium items the engine now takes, at the session lane's price and against the goal that the lane "takes nothing the engine can take", or they read the engine as off and take small items too.
Outcome: changed — storyboard section 0: the old key stays in the file with its meaning; a session on an older release leaves small items and takes medium ones at the session price until it updates, and a claim prevents a double build

## 1.28 — introduction — minor
> NOTE: minor
> WHERE: Walk 0 and step 12, the switch; walk 2, the order comment
> NOTE-TEXT: The switch is shown only going on and only for items that start fresh. Unsaid: what happens to a medium item or part the session lane already holds a claim or draft pull request on at switch-on; to an order whose first parts were built by sessions; and to items mid-route (task 3 of 5, parts waiting behind a building part) if he switches it off again.
> WHY: The first day after the switch is when both lanes hold work on the same 93 medium items. Without a stated rule for in-flight work and for switching off, the maintainer cannot back out of a bad first week without stranded branches, half-built orders and an order comment that no longer reflects who is building.
Outcome: changed — storyboard section 0: a claim decides. An item stays with the lane that claimed it to its end; switched off, the engine finishes what it holds and takes no new medium item or part

## 1.29 — introduction — minor
> NOTE: minor
> WHERE: Walk 3b ("Delete this comment to let the engine take it again"), the rule "No new kind of question", and the report's door block
> NOTE-TEXT: The habit this replaces is typing a change note on a hold. Its replacement is a new control act, deleting an engine comment, that he learns only from the notice text on each issue. `engine status` as drawn lists what the engine takes and the base failure, but not the items currently given back or not taken, and the report shows them only as counts.
> WHY: He has no single place to see which items left the engine and still wait. A given-back item is found only if he opens that issue or the session lane picks it up, and the retake act sits outside the `/answer` vocabulary he already uses.
Outcome: changed — storyboard walk 3 and section 0: `engine status` lists the given-back items with their need and spend and says how to hand one back, and lists the items not taken by reason
