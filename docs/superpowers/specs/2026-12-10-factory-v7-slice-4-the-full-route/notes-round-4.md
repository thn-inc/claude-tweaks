# Perspective notes — round 4
Status: done

## 4.1 — user — serious
> NOTE: serious
> WHERE: Walk 4b's issue ("What you can do: add `ready` and the grant"), walk 3b's "takes it at its next pull", and the `engine status` block "no lane has claimed these for a day"
> NOTE-TEXT: Nothing says what makes the session lane's queue pull once this order has shrunk that lane. The engine never launches or asks for a session, so the fix for a failing base, every given-back item and every item the door refuses wait for a pull that no comment, issue or status line tells him to start. The only flag for a stalled item waits a day and names an older release as the cause.
> WHY: He adds `ready` and the grant as told and the repository stays stopped, now with medium items and parts as well as small ones. Given-back items sit unbuilt while the flag sends him looking for an old session that may not exist.
Outcome: changed — Storyboard rule 6 and frame goal 5: a pull of the session lane's queue is started by the maintainer or by a routine of his, never by the engine. `engine status` (walks 0 and 3a) always lists what waits for the session lane's next pull, with the oldest item and the last claim a session wrote, and blames an older release only when that claim came from one. The given-back comment and the failing-base issue say the same and name `/claude-tweaks:dispatch #N`, and the report counts items that waited over a day

## 4.2 — user — minor
> NOTE: minor
> WHERE: Walk 0, the score under its bar ("score the changed route with two runs"), the scored-stamp test message ("One run, about 6 points") and "A run cannot be thrown away"
> NOTE-TEXT: After a score under its bar he is told two runs, while the rule for a later change and the test job's own message say one run; nothing says which the door accepts. The walk also does not show how the stamp the tool writes on his machine reaches the pull request whose test is red, or the release.
> WHY: Following the test job, he edits one brief, scores once and may switch on a route that has just failed, which is the thrown-away run the walk rules out. On every later brief change he faces a red test only he can clear, by steps nobody showed him.
Outcome: changed — Storyboard walk 0: one rule for runs. A route that has never met its bar is scored with two runs; a later change to a route whose last stamp met its bar is scored with one, and the test job's message says which applies. The maintainer commits the stamp file the tool wrote to the pull request that changed the scored files. Frame, quality gate: the same rule

## 4.3 — user — minor
> NOTE: minor
> WHERE: Walk 3c, "A refusal the table does not name is an ordinary failed test, with today's trips and today's hold", and the closed `Needs:` list
> NOTE-TEXT: A limit the table does not yet name still reaches him as today's hold, looking like any failed test or unfinished build. The hold gives him no way to say "this was the worker's environment, not the item", the walk shows no route from such a hold to a new table line, and the report does not count these holds.
> WHY: The table is one week of his notes. Each new limit he will again explain in a change note, hold after hold, with nothing telling him it recurs — the frame's second problem returning where he cannot see it.
Outcome: changed — Storyboard walks 1, 3c and 5: the `Needs:` list gets one open entry, `Needs: other`, with the worker's words. It gives nothing back and changes no route; the hold that follows shows the words as the builder's and not checked, and the report counts these holds and lists the words. The hold itself stays

## 4.4 — user — minor
> NOTE: minor
> WHERE: Walk 1, the hold's added line "For a session instead: put the label `set-aside` on this issue", and walk 3b's given-back comment reused for set-aside
> NOTE-TEXT: Handing a held item to a session is a label put on GitHub, not an answer, so it is missing from wherever he answers. The walk does not say whether the open question then still shows as waiting for him, or how he undoes a set-aside (the label, the comment, or both). The reused comment's advice ("edited the issue so that the need is gone") does not fit an item he set aside.
> WHY: About half of the Build-side holds ended in stop, so the outcome he often wants at a hold is the one he must leave the answer flow for. Afterwards he cannot tell whether the hold is settled or how to give the item back to the engine.
Outcome: changed — Storyboard walks 1, 3a and 3b: `set-aside` on a held item is taken as a stop that keeps `ready`, by the code that today takes a closed issue as a stop, so the question is closed and the engine replies. No given-back comment is posted for it; the label alone is the door's reason, and taking it off is the way back. The hold's own line says all of this

## 4.5 — user — minor
> NOTE: minor
> WHERE: Walk 0, the engine's comment on the switch pull request ("before 6.201.0: 3 claims · the last on 2026-12-30, on #5288 ... Update it before you merge")
> NOTE-TEXT: He is told to update a session but is given only a claim on an issue, not which session, account or machine wrote it. The seven-day window keeps showing the old claims after he has updated, so the comment cannot tell him he is done.
> WHY: With several accounts he has to trace a claim back to a session by hand and then merge on trust. If he misses one, medium items are still built at the session price and given-back items wait a day before anything flags them.
Outcome: changed — Storyboard walk 0: the comment on the settings pull request says how long ago the last claim from an older release was, compared with the engine's own release, and that no older session is left once that claim is from before his last update. Not changed, and named there as a risk: a claim in a public repository names no account or machine, so finding the session behind an older claim stays his

## 4.6 — user — minor
> NOTE: minor
> WHERE: The goal "The engine builds a part of an order, so the next order is built by v7", against walk 2 and the door table in walk 3a
> NOTE-TEXT: The walk shows an order whose parts all go to the engine. A part with a scored file, a path no worker may write or a screen path goes to the session lane with nothing posted, and a part that changes the engine's own code stops at Merge for him. No view shows, per order, how many parts the engine will take; `engine status` counts refusals by reason, not by order.
> WHY: An order that changes the engine, which the next order is, may be built mostly by sessions and bring a Merge hold on most of the rest. He would find that out part by part instead of when he grants the order.
Outcome: changed — Storyboard walk 2: `engine status --order N` prints the door's verdict for each part of an order (the engine's, the session lane's with its reason, which parts will stop at Merge on a guarded path), before the parts are built

## 4.7 — smallest — minor
> NOTE: minor
> WHERE: Storyboard, "The order it arrives in" steps 1, 3 and 4, and the hub row of "Who owns what"
> NOTE-TEXT: No goal needs the hub's floor to show the plan station or the task of a visit, nor the shared event example files that exist to keep it in step; `engine status` already prints both. The smallest version drops steps 1 and 3 and lets the failing-base handling land first, announced by the issue it files.
> WHY: The one fix with no switch, for the 10 December failure, waits behind two cross-repository parts and a new test arrangement. Dropping them loses only the floor's view of a medium item while it is planned and the board row with its notification.
Outcome: changed — Storyboard, the order of arrival: the event for a failing base and the hub's board row arrive first (steps 1 and 2), then the failing base (step 3). The other shared events and the hub's floor part arrive only before the medium route (step 10), so the fix with no switch waits for one small hub part. Not changed: the floor's plan station and the example files stay, for the reason given at 3.12 (the floor skips a visit at a station it does not know)

## 4.8 — smallest — minor
> NOTE: minor
> WHERE: Storyboard walk 1 (the `set-aside` line on a hold), walk 3a (the `set-aside` door row), walk 3b (the third reason to give back)
> NOTE-TEXT: The `set-aside` label is a new control for the maintainer that no goal asks for. Goal 3 is about limits never arriving as questions, and this label acts only after a question has arrived. The storyboard's own example report shows it used once at the door and never as a give-back.
> WHY: It costs a door row, a give-back reason, a line on every hold and a report column, and each use counts against the one-in-five guard. Dropping it loses a race-free way to move one held item to a session; stop, and naming the item with `/claude-tweaks:dispatch`, remain.
Outcome: declined — the label is the only way to say "this one is for a session" that is free of a race, which note 3.1 asked for and the maintainer confirmed with the round 4 storyboard. Note 4.4's outcome makes it cheaper: no given-back comment and no give-back reason, only a door row and a line on a hold

## 4.9 — smallest — minor
> NOTE: minor
> WHERE: Storyboard walk 0, "What he sees on that pull request" and "The first day, and the way back"; arrival step 8 (a claim carries its release)
> NOTE-TEXT: Writing the plugin release on every claim serves two display lines: the claims-by-release table on the setting's pull request, and the claim named under "no lane has claimed these for a day". The frame asks only for a warning while a count is open, and the age-based "no lane" flag already catches a stranded item.
> WHY: Every claim both lanes write changes shape for a hazard a simpler flag already shows. Dropping it loses the count of old-release sessions before the merge; a fixed line telling him to update his sessions first would stand in.
Outcome: declined — a fixed "update your sessions" line cannot tell the maintainer whether a session on an older release still pulls the queue, which note 3.25 asked for, and the flag by age alone cannot say why an item waits. The release on a claim is also what note 4.26's outcome compares with the engine's own release

## 4.10 — smallest — minor
> NOTE: minor
> WHERE: Storyboard walk 1, the "A review read would not fit" table row, and "pieces used" in the replay score
> NOTE-TEXT: A review split along the plan's tasks is used by 1 of the 12 scored items. The frame's own non-goals say a set of 12 cannot show a gain of one item, so this piece ships unshown by the score. The smallest version cuts an oversized change as today and says at Accept what was not read, which the storyboard already does for a single oversized task.
> WHY: A second review path is built and stamped without evidence that it beats the route without it, which goal 6 asks of every added step. Dropping it loses a full read on roughly one medium item in twelve, and he sees that at Accept.
Outcome: changed — Storyboard walks 0, 1 and 5 and the worker's row: the review split along the plan's tasks is gone. There is one review read, sized like any visit; a change that would not fit is cut as today, the acceptance comment says what was not read, and the report counts it

## 4.11 — smallest — minor
> NOTE: minor
> WHERE: Storyboard walk 2, "The engine closes the parent" and "orders the engine closed" in `engine status`
> NOTE-TEXT: Goal 2 needs the engine to build a part of an order; nothing in the goals or the measure needs it to close the order's parent issue. The storyboard's own comment admits the closure can be wrong ("Reopen it if the order is not finished").
> WHY: The engine gains a new write on an issue it never built, plus a status block, for no counted gain. Dropping it loses one click per finished order.
Outcome: declined — the maintainer decided in round 3 (note 3.5 and its decision) that the engine closes an order's parent; without it a finished order stays open with nothing showing that it is finished. The comment names every part's pull request and says how to reopen

## 4.12 — smallest — minor
> NOTE: minor
> WHERE: Storyboard walk 1 (the plan's estimate at 08:07 and in the acceptance comment) and walk 5 ("dearest item, beside its estimate", "input read from cache")
> NOTE-TEXT: The plan's estimate in points is printed in three places and, by the storyboard's own words, nothing is enforced against it and no answer raises anything. The cache-share line is likewise read by no guard or bar.
> WHY: The estimate has to be produced for every plan and carried into comments and the report without deciding anything. Dropping these loses only a by-eye comparison; spend per merged item, which the measure reads, stays.
Outcome: changed — Storyboard walks 1 and 5: the plan's estimate is gone from the timeline, the acceptance comment, the bounds paragraph and the report. The cache share stays as one line in the score and one in the report, now as the share read from another visit's cache (note 4.23)

## 4.13 — ownership — serious
> NOTE: serious
> WHERE: Walk 4b (the issue for a failing base), against walk 3a's door table, the queue's row in "Who owns what", and steps 4 and 9 of the arrival order
> NOTE-TEXT: The fix issue is filed as `size:low · bug` with test files as key files, and the door's table has no reason that makes such an item "the session lane's". The door may read only GitHub and the caller's release, so by its own rules the fix is the engine's, and the engine starts no visit. Step 4 also lands with no switch, before the door exists, when the queue's own rule leaves every small item to the engine.
> WHY: Once he adds `ready` and the grant, no lane takes the fix. Every item in the repository waits until he names the issue by hand with `/claude-tweaks:dispatch`, so the goal "the session lane builds the fix once the maintainer has made the issue ready" has no owner.
Outcome: changed — Storyboard walk 3a: a door reason with no star, "the engine's own issue for a failing base, known by the marker in its body", makes the issue the session lane's whatever its size. Order of arrival, step 3: the queue's own rule gets that one line in the same release as the handling, and step 9 moves it into the door. The issue names `/claude-tweaks:dispatch #N` for a session on an older release. Frame goal 4 and the count paragraph say the same

## 4.14 — ownership — minor
> NOTE: minor
> WHERE: Walk 1, "After accept this issue stays open, labelled, until you close it", against the door's inputs and walk 3a's table
> NOTE-TEXT: The label is not named and appears in no owner's row. No door reason covers an open, ready, granted issue whose work is already merged, and nothing says whether the engine keeps or releases its claim after the accept. The door may read nothing only the engine's machine knows, so the engine's memory of having built it cannot decide.
> WHY: Without a door row that reads that label, the item's verdict is still "the engine's" by its size, and it can be taken and built a second time while it waits for his edit.
Outcome: changed — Storyboard walks 1 and 3a: the engine's label is named `edit-left`; the engine puts it on at the accept and releases its claim. The label is a door reason with the verdict waits, so neither lane takes the issue again while it waits for the maintainer. The engine's row in the owners' table names the label

## 4.15 — ownership — minor
> NOTE: minor
> WHERE: Walk 4b, the engine closing, reopening and taking `ready` off its own issue, against the rule "A lane never takes an item the other lane holds"
> NOTE-TEXT: Three parts act on the issue's state: the engine files, reopens, removes `ready` and closes; he adds `ready` and the grant; the session lane claims it and its merge closes it. Nothing says what the engine may do while a session holds the claim. In the machine-changed case, an hourly retry that passes closes the issue under a session that is still changing the tests or the refused-suites file.
> WHY: A session keeps building a fix the engine has declared unneeded, or merges a weakened test set for a failure that was repaired on the machine, and neither side knows whose verdict stands.
Outcome: changed — Storyboard walk 4b and the engine's row: while a session holds a claim on the failing-base issue, the engine only comments on it. It does not close it, reopen it or change a label; it closes the issue by itself only when a base passes and no lane holds a claim

## 4.16 — ownership — minor
> NOTE: minor
> WHERE: The one-click answering order's row in "Who owns what", walk 3b (the worker's card at a give-back) and the `set-aside` line on a hold in walk 1
> NOTE-TEXT: The table gives the other order the worker's card "at a stop or a give-back", but a give-back first exists in this order, so neither order is said to build the card for that event. Putting `set-aside` on a held item ends a hold without an answer. Nothing says who closes the open question on the card, or how the count kept by kind reads a hold that ended this way.
> WHY: A given-back small item can reach the session lane without its card. A question can stay open on an item the engine no longer holds, and the count this order promises to leave readable gets an outcome that neither order defined.
Outcome: changed — Storyboard walk 3b and the owners' table: no card is posted at a give-back; the engine's given-back comment carries the builder's words, so the one-click answering order's card code is used only at a stop. A `set-aside` on a held item closes the question as a stop (note 4.4), and the count kept by kind reads it as a stop

## 4.17 — ownership — minor
> NOTE: minor
> WHERE: Walk 4a ("that file is guarded, so the maintainer reads the change before it merges") and the row "The two guarded lists (claude-tweaks)"
> NOTE-TEXT: The check and its `tests/sandbox-refused-suites.txt` arrive in dispatch too, but the two guarded lists and the test that keeps them equal are owned only in claude-tweaks. Nothing owns guarding the refused-suites file in dispatch.
> WHY: In dispatch a session or a worker can list a suite as refused and merge it unread. The check's message promises a read by him that no part there enforces.
Outcome: changed — Storyboard walk 4a, point 7, and the guarded lists' row: the check's own command fails when the refused-suites file or the settings file is missing from either of a repository's two guarded lists, so in dispatch too a change to either is read by the maintainer at its merge

## 4.18 — ownership — minor
> NOTE: minor
> WHERE: Walk 1, the plan after the plan visit: "the planner splits that task", "the note is a task of its own, naming 2 files", and the worker's row in "Who owns what"
> NOTE-TEXT: A worker is gone after its visit, yet the plan is changed later, by a split after a build visit hits the ceiling and by a task made from a review note. Nothing says who writes those changes (a new plan visit, the reviewer, or code), where the plan is kept between visits, whether a changed plan passes the plan check again, or which count a later planner visit draws on.
> WHY: The limits that bound an item (2 tries for the plan, 2 splits, 8 tasks) cannot be enforced on a plan whose later edits have no owner. Each amendment also changes the shared bytes that later visits are meant to read from cache.
Outcome: changed — Storyboard walk 1: the engine keeps the plan with the item's state between visits. Only a planner visit writes or splits a task; a split is a new planner visit, sized, taken from the item's 2 splits, and the changed plan is checked again by code. A review note becomes a task by code. The plan comes last in the shared part, so a changed plan changes only the end of it

## 4.19 — token-cost — serious
> NOTE: serious
> WHERE: Measure and its guards (scoring, giving back, "printed beside the measure"); walk 5, the report
> NOTE-TEXT: The bar stands on the engine's building spend alone, while scoring and the session lane's rebuild of given-back items each have their own guard and no bar stands on the three together. In the storyboard's own report the measure reads 0.71 per medium item, but building (14.2), scoring (24.1) and the given-back items on the session lane (about 16) come to about 54 points for 23 items, about 2.4 each. At the guards' limits (2.6 for building plus scoring, one give-back in five at 5.2) the total is about 3.9 per engine-merged item against a session price of 5.2, with every line reading "met".
> WHY: The order can be declared a success at "one fifth of the session lane" while the tokens actually saved on medium items are nearer a quarter, and no printed number shows that.
Outcome: changed — Frame, the scoring guard becomes an all-in guard: the engine's building, every score, and the session lane's median for each medium item given back, divided by the medium items the engine took that either lane merged, stay under half of the session lane's median. Storyboard walk 5 prints the three parts, their sum and the guard (53.9 points for 23 items, 2.34 against 2.60)

## 4.20 — token-cost — serious
> NOTE: serious
> WHERE: Anti-goal "a small item costs no more than today"; walk 3b (a small item given back at Build); guard on giving back
> NOTE-TEXT: A small item given back on an unchecked `Needs:` line goes from 0.025 points to the session lane's 1.918, about seventy-seven times, yet the give-back guard counts only medium items. The anti-goal is a median over merged small items, so it cannot see a given-back item at all. Today such a limit often arrives as a question that he answers with a change note, after which the engine finishes the item at the engine's price.
> WHY: A handful of small give-backs costs more than the engine's whole small-item spend (four at 1.918 is 7.7 points against about 1.5 for the 31 merged in the report), and the anti-goal still reads as kept.
Outcome: changed — Frame, the give-back guard also covers small items: at most one in ten of the small items the engine takes is given back. Storyboard walks 3c and 5: the report prints the share for small items and what the given-back small items then cost on the session lane

## 4.21 — token-cost — minor
> NOTE: minor
> WHERE: Section 0, the score and "a score under its bar"; guard on scoring
> NOTE-TEXT: The scoring guard divides by merged medium items, so when the bar is missed and nothing merges there is no bound at all: each "change the route and score with two runs" is another 12.4 points, with no limit on attempts. After the window every change to a plan, task or review brief or to a limit costs about 6 points, the price of about eleven medium builds, with no bar and no rule for when a change is worth its score.
> WHY: Scoring already costs more than building in the window (24.1 against 14.2), and the only brake on it afterwards, or on a route that keeps missing, is that the maintainer starts each run.
Outcome: changed — Frame, quality gate, and storyboard walk 0: the medium route gets at most two scored attempts before the first switch-on; if the second misses its bar, medium items stay with the session lane in this order. Not changed, and named as a risk in the frame and in walk 5: after the window the only brake on scoring is that the maintainer starts each score

## 4.22 — token-cost — minor
> NOTE: minor
> WHERE: Walk 1, the table "what bounds a medium item" and the line "there is no hold for a ceiling and none for spend"
> NOTE-TEXT: The counts allow over 40 visits before the first hold (2 plan tries, 2 splits, 8 tasks at 2 tries, 6 trips, up to 8 review reads, 6 fix reads) against the 10 of the walk, and that worst case is never given in points. A visit's cost also grows with its turns, since each turn reads again all the visit holds, but the design limits what is sent and the turns separately, not their product. A give-back or `set-aside` after tasks are built removes the branch, so the session lane pays its full price from main.
> WHY: The report's dearest item (1.31) already passes the bar of 1.04; a few such items in a window of 20 move the mean past the bar with nothing to stop one midway, and the late give-back is paid twice in full.
Outcome: accepted-risk — the counts allow far more visits than the walk shows and nothing stops a dear item midway; a late give-back or set-aside is paid twice. The maintainer decided against a spend cap in round 3. The storyboard now names the risk in walk 1; it shows afterwards in the measure, the all-in guard and the report's dearest item

## 4.23 — token-cost — minor
> NOTE: minor
> WHERE: Walk 1, 08:07, "the same bytes each time, so a later visit reads it from cache"; the 41% and 38% cache lines
> NOTE-TEXT: The design does not say how long a cached part lives, though visits in the walk start 6 to 14 minutes apart and a hold can last hours. It does not say whether plan, build and review visits, each with its own brief, really share their leading bytes, and a split rewrites the plan and so changes those bytes. The cache figure does not separate reads across visits from reads between turns of one visit.
> WHY: If the shared 14,000 tokens (plus an order's body for a part) are written to a cache on each visit and seldom read back, every visit pays more than a plain send, and the plan's estimate and the replay's price per item will not hold on live items that wait.
Outcome: changed — Storyboard walks 0, 1 and 5: the storyboard promises only the order of what a visit is sent (the conventions, the item, then the plan), not a read from cache. The score and the report print the share a visit read from another visit's cache, and no price in the order assumes it

## 4.24 — token-cost — minor
> NOTE: minor
> WHERE: Walk 4b, the issue for a failing base ("a session cannot run that machine... the engine is the judge after the merge")
> NOTE-TEXT: The fix is built at the session lane's price by a session that cannot run the failing tests where they fail, and in the "main changed" case the same tests pass in the check, so nothing tells it before the merge whether the fix works. A miss reopens the issue for another full session run, and the number of rounds is not bounded or counted in points in the report.
> WHY: Each blind round costs about 1.9 points or more, about seventy-seven small engine items, and the report shows only "fixed by the session lane", not what the rounds cost.
Outcome: changed — Storyboard walk 4b: when a pull request that closes the failing-base issue is opened or updated from a branch of the repository itself, the engine runs the failing tests at its head with its own Test step and comments the result there before the merge; it starts no worker and never runs a pull request from a fork. The report prints the rounds and their points

## 4.25 — introduction — serious
> NOTE: serious
> WHERE: Walk 4b (the issue for a failing base), walk 3a (the door's table), and steps 4 and 9 of "The order it arrives in"
> NOTE-TEXT: The fix issue is filed as `size:low`, and its first lines promise that adding `ready` and the grant makes the session lane's queue take it. The failing-base handling lands at step 4 with no switch, five steps before the door, and the door's table has no row that sends this issue to the session lane. A queue on step 4's own release, or on any older one, follows today's rule and leaves a small item to the engine, which starts no visit while the base fails.
> WHY: On the first failing base after step 4 ships, he makes the issue ready and nothing builds it. Every engine item in the repository waits with no question until he works out that he must name the issue by hand. No pull request carries an "update your sessions first" comment for this step.
Outcome: changed — as note 4.13: the door reason for the engine's failing-base issue lands in the same release as the handling (order of arrival, step 3), as one line in the queue's own rule until the door lands at step 9, and the issue names the command that builds it in a session on an older release

## 4.26 — introduction — minor
> NOTE: minor
> WHERE: Rule "One door, one code"; walk 0 "The first day, and the way back"; the under-bar stamp in walk 0
> NOTE-TEXT: The door's verdict depends on the caller's release (its limits and stamp), but mixed releases are treated as a one-time line at 6.201.0. Every later release that changes a limit or carries a stamp under its bar puts the engine and a not-yet-updated session on different verdicts again. The only detector is a line in `engine status` after a day, and its hint points at "a release before 6.201.0".
> WHY: After each such release, medium items can sit with no lane, or go to a session the engine could have served. He finds out only if he runs `engine status`, and the hint sends him looking for the wrong release.
Outcome: changed — Storyboard walk 0: the comment on the settings pull request and the `engine status` block compare a claim's release with the engine's own release, never with a fixed one, and the text says why (the door's verdict depends on the caller's release, at every later release too)

## 4.27 — introduction — minor
> NOTE: minor
> WHERE: Steps 3 and 4 of "The order it arrives in" ("so a failing base is never quieter than it is today"); "Who owns what", the hub row
> NOTE-TEXT: The promise rests on merge order across two repositories. What matters is the release the running hub has installed, and nothing checks that before the failing-base handling goes live or before the wider route is switched on. The switch-on comment counts session releases only.
> WHY: With an older hub still running, a failing base replaces today's per-item holds with one issue that is not `ready`, with no board row and no notification. That is quieter than today. A medium item is likewise missing from the floor while it is planned.
Outcome: changed — Storyboard, order of arrival, step 3, and the maintainer's row: he updates the hub before the engine, and the promise "never quieter than today" is taken out. Not changed, and named there as a risk: nothing checks which release a running hub has installed, so with an older hub a failing base shows only on the issue and in `engine status`

## 4.28 — introduction — minor
> NOTE: minor
> WHERE: Walk 0, "The switch" and "What he sees on that pull request"; the frame's paragraph on the one-click answering order's count
> NOTE-TEXT: The only protection for the switch-on moment is a comment from the engine on the pull request that adds the line. That needs the engine to be running and to pass before the merge. The settings file is not among the paths this order puts on the two guarded lists, so the line can also arrive inside an item's change from either lane without his read.
> WHY: The route can go on while a count is open, or while older sessions still pull the queue, without him having seen the warning. That is the exact case the anti-goal on the count's readability is meant to exclude.
Outcome: changed — Storyboard walk 0: the settings file is on both guarded lists in claude-tweaks today, and the check keeps it on both in every repository (note 4.17), so the line cannot merge unread inside an item's change. The text also says that the engine's comment needs a running engine, and that the pull request is his alone to merge either way

## 4.29 — introduction — minor
> NOTE: minor
> WHERE: Walk 4a, "In another repository the job installs the plugin's current release", and introduction points 2 to 5
> NOTE-TEXT: In dispatch the required check changes with every plugin release, with no change in dispatch. A release that alters the sandbox rules or the choice of tests can turn the check red on every open pull request there on the day it is published. The storyboard names no way he learns that the release is the cause.
> WHY: Both lanes stop merging in dispatch and work from the check's output as if their own change were at fault. The report's "red while the base passed on the engine's machine" count shows it only afterwards.
Outcome: changed — Storyboard walk 4a, point 6: the check also runs on main after every merge and once a day, prints the engine release it used, and says when that differs from main's last green run, so a release that turns the check red shows on main with no pull request to blame. The report counts it
