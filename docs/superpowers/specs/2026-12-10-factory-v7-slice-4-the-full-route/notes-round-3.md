# Perspective notes — round 3
Status: done

## 3.1 — user — serious
> NOTE: serious
> WHERE: Walk 1, "A hold on a medium item" and the table row "The item's spend reaches its most"
> NOTE-TEXT: A held medium item offers only `/answer change <note>` or `/answer stop`, and the spend hold reuses the same card. For a ceiling he must read the 61,000-token file himself to name "the part to read"; for a spent-out item he has no note to give and each answer buys one task. Stop removes the branch with tasks 1 and 2 built and sends the item to Shape, and no answer hands it to the session lane.
> WHY: This is the frame's second problem (a stop sends the item back to Shape) reappearing on the new route. If he puts `ready` back, the door gives the item to the engine again, so he cannot say "this one is for a session".
Outcome: changed — Storyboard walk 1: on the medium route a build visit that ends at the ceiling is never run again on the same input. The planner splits the task (at most twice an item), and a further ceiling gives the item back as large, so the ceiling hold is gone from the medium route and the hold drawn is today's "Held at Test". No answer word is added. Where the new setting line is on, a `set-aside` label he puts on an item is the door's reason "set aside by the maintainer" and the item is the session lane's; on an item the engine holds, the label makes the engine give the item back

## 3.2 — user — serious
> NOTE: serious
> WHERE: Walk 4b, "The machine changed", against the goal "Main cannot be green in CI and unbuildable by the engine"
> NOTE-TEXT: The notice lists version differences and says "notice 6991 is yours", but gives no next step, and the engine starts no visit in that repository while retrying hourly. After a git or system update he usually cannot roll back, so the real fix is a change to the tests or the refused-suites file. The storyboard says no record is filed for that and no item moves to the session lane.
> WHY: Every engine item in the repository stands still for an unbounded time while main is green in CI. He has to work out alone that he must write a record by hand and dispatch it by name, which is the 10 December situation for him.
Outcome: changed — Storyboard walk 4b: one kind of issue for a failing base, filed without `ready`. Its first lines say whether main or the machine changed and what he can do. For a changed machine: repair the machine (the engine tries again every hour and closes the issue itself when a base passes), or make the repository fit the machine by adding `ready` and the grant, which makes the issue a record the session lane builds. Frame: goal 4 is reworded to match

## 3.3 — user — minor
> NOTE: minor
> WHERE: Walk 0, "The score" and the policy check "scored under its bar (run 2: 8 of 12)"
> NOTE-TEXT: Only the passing score is drawn. Nothing shows what he sees or may do after a miss: whether he may run it again unchanged, which two runs the stamp records, or what is left to switch on when no candidate step is in this order.
> WHY: His first meeting with the result may be 16 points spent and a failed check with no next step. If he may simply run again until two runs pass, the bar fixed before the first score no longer means anything to him.
Outcome: changed — Storyboard walk 0 draws a score under its bar and what he may do then: change the route and score again, or not switch on. Frame, the quality gate: the stamp keeps every run made on the same scored files and the bar must hold in each, so running again unchanged cannot buy a pass

## 3.4 — user — minor
> NOTE: minor
> WHERE: Walk 0, the pull-request comment "update the sessions that pull this repository's queue" and "The first day, and the way back"
> NOTE-TEXT: He is told to update the sessions but is shown neither which sessions pull this queue nor what release each runs. The only sign of a missed one is an `engine status` line a day later that asks him the question back. An older session meanwhile builds medium items at the session price without a word.
> WHY: He has to hunt through accounts and machines from memory. Until he finds the old session, given-back items wait with no lane and medium items are paid at the dear rate, seen only afterwards in the report.
Outcome: changed — Storyboard walk 0: from this order on a claim carries the plugin release that wrote it, and the engine's comment on the pull request that changes the setting lists the last 7 days' queue pulls by release, with the last claim from an older release

## 3.5 — user — minor
> NOTE: minor
> WHERE: Walk 2, "A stopped part keeps the parts behind it waiting" and the `engine status` block "waits for a part before it"
> NOTE-TEXT: "waits for 7003" reads the same whether 7003 is being built, is held on a question, was stopped back to Shape, or sits with a session lane nobody is pulling. Where the "blocking list" lives, and how he takes a part off it, is not said.
> WHY: An order can stand still for days behind a part that is in no lane while the status looks like normal waiting. He finds out only by opening each blocking issue.
Outcome: changed — Storyboard walk 2: `engine status` prints, for each item that waits, the blocking part's lane, its state and since when, and the blocking list is named as the part's own blocked-by lines on its issue

## 3.6 — user — minor
> NOTE: minor
> WHERE: Rule "No new kind of question", "Guard, the maintainer's time", and the last row of "Who owns what"
> NOTE-TEXT: The order gives him new acts that are not questions: making a listed edit and closing that issue, closing an order's parent, starting and paying for scores, updating sessions, and deleting a given-back comment. Unlike the base-failure row, these have no notification and appear only when he runs `engine status` or reads the report. The guard counts Build-side questions only.
> WHY: His time can go up while the guard reads as met. Issues with an edit left and finished orders' parents pile up open, because nothing tells him they are waiting.
Outcome: changed — Storyboard walk 2: the engine closes an order's parent when every part is merged, with one comment (this reverses a round 1 call). Frame: the guard on the maintainer's time counts edits left for him together with Build-side questions. Storyboard walk 5: the report lists his open acts

## 3.7 — smallest — minor
> NOTE: minor
> WHERE: Walk 4b, "When it happens anyway": the "main changed" branch in which the engine builds its own fix record
> NOTE-TEXT: The goal on a failing base needs one record, no hold on each item, and a lane that can fix it. The storyboard already draws that for the case where setup fails: file the record and give it back in the same act. The smallest version uses that one path for every failing base and drops "the one item the engine works on while the base fails".
> WHY: Building on a base the engine has just judged failing is an exception to "starts no visit" and a Test step that judges by the failing tests only. That mode is scored on no replay item and serves an event the check in 4a exists to make rare. Dropping it costs one fix at the session price and a wait for a session's next pull.
Outcome: changed — Storyboard walk 4b: the engine never builds the fix for a failing base. Every such issue goes to the session lane once he has made it ready, and the engine starts no visit at all in that repository meanwhile (this reverses the part of 1.9 that was declined)

## 3.8 — smallest — minor
> NOTE: minor
> WHERE: Limits table (3c), row "A test of the item asks for something the test sandbox refuses", second option
> NOTE-TEXT: The smallest version keeps only "write the test without it" and drops letting a worker list the suite in the refused-suites file. That file is guarded, so this option ends as "Held at Merge", which is a question to the maintainer caused by a worker's limit.
> WHY: Left in, the row adds a route by which a limit reaches him, where the goal says it never does. Dropping it loses the items whose test truly needs the refused thing; they would be given back or end at today's Test hold.
Outcome: changed — Storyboard 3c and 4a: a worker may not add a suite to the refused-suites file. The engine's note says to write the test without what the sandbox refuses; an item that cannot is given back

## 3.9 — smallest — minor
> NOTE: minor
> WHERE: Walk 1, the item's "most" and the table row "The item's spend reaches its most"
> NOTE-TEXT: No goal, guard or measure asks for a spend ceiling per item; the measure is spend over all medium items. The storyboard itself says the most is "a sum of limits that code enforces" (8 tasks, 2 tries, 6 trips, 2 splits, sized visits). Tracking spend, a hold when it is reached, and an answer that raises it by one task's bound are therefore a second enforcement of the same bound.
> WHY: It adds a new reason for a Build hold on medium items, where the guard is 0.9 Build-side questions per merged item, and a raise mechanic to build and test. Dropping the enforcement and keeping the printed figure loses only a stop on a visit that costs more than its estimate.
Outcome: changed — Storyboard walk 1: no hold on spend and no raise by an answer. The plan check prints an estimate, and what bounds an item is the counts code already enforces (tasks, tries, trips back, splits, review reads)

## 3.10 — smallest — minor
> NOTE: minor
> WHERE: Section 0, "The switch": `engine-takes: small, medium, parts` beside `engine-takes-small`
> NOTE-TEXT: The frame asks for one switch per repository for the wider route. The storyboard instead replaces the small key with a list of three values. That brings a rule that the new line wins, a policy check for the two lines disagreeing, and a removal condition for the old key. One added line that only switches the wider route on would leave the old key as it is.
> WHY: The list makes states no goal uses (medium without parts, parts without small) and a migration of a committed setting that older sessions read. Dropping it loses only the ability to switch medium items and parts apart, which the measure and the report do not need.
Outcome: changed — Storyboard walk 0: one new setting line that only switches the wider route on. The old key is untouched and still decides small items, so the rule that the new line wins, the check for the two lines disagreeing and the old key's removal condition are gone

## 3.11 — smallest — minor
> NOTE: minor
> WHERE: Walk 4a, "How it is introduced", steps 1 to 4, and the `engine status` version warning
> NOTE-TEXT: The pull request that adds the check already fixes or lists everything that fails under it on main. The smallest version makes the check required from that merge. It drops the not-required period, the run of 20 green merges, the reset on a red merge, the report line for both, and the warning about the engine's version.
> WHY: While the check is not required, main can still be green in CI and unbuildable by the engine, which is the state the goal rules out. Dropping the staged start loses a trial period in which a flaky check blocks neither lane's merge.
Outcome: changed — Storyboard walk 4a: the check is required from the merge that adds it. That pull request shows it green five times on CI's machine and fixes or lists what fails on main that day. The not-required period, the run of 20 and the version warning are gone (this reverses a round 2 call); the way back is to make it not required

## 3.12 — smallest — minor
> NOTE: minor
> WHERE: "Who owns what", the hub row, and steps 1 and 3 of the arrival order (the floor labels for the plan station and the task of a visit)
> NOTE-TEXT: No goal, guard or measure needs the hub's floor to show the plan station or the task number; `engine status` already prints both. The storyboard does not say whether the floor breaks on an event it does not know or merely leaves it unlabelled. If it only leaves it unlabelled, the hub's part shrinks to the board row and notification for a failing base.
> WHY: The labels put a release of the second repository and shared example files for four events in front of the medium route, which is where the spend is saved. Dropping them loses the task and plan labels on the hub's floor.
Outcome: declined — the hub's floor places an item by a fixed list of stations and skips a visit at a station it does not know, so without the plan station a medium item is missing from the floor while it is planned. The storyboard now says so in the hub's row; the two labels stay

## 3.13 — ownership — serious
> NOTE: serious
> WHERE: Walk 2 ("A part that changes the engine's own code still stops at Merge"), door table 3a (a path no worker may write or a scored file goes to the session lane), and the rows "The stamps and the bar" and "The limits table" in Who owns what
> NOTE-TEXT: Every guarded thing in this order (the engine's own code, the limits table, the bar, the stamps, the refused-suites file) is protected by "he reads it at Merge", and the only owner shown for that stop is the engine's Merge station. The door sends exactly those items to the session lane, and a part may be built by either lane, but nothing says who stops a session-lane merge that changes a guarded file. Only scored files have a second owner, the scored-stamp test.
> WHY: A session-built part or given-back item could change the bar, a limits line, the refused-suites list or the engine's code and merge without the reading the storyboard promises. "He still reads every change to the engine" then holds only for the lane that is not sent those changes.
Outcome: changed — Storyboard, Who owns what and walk 2: a session-lane merge that changes a guarded file is stopped by the repository's setting `merge-sensitive-paths`, which exists today and names the same paths as the project card's guarded list. Every path this order guards goes on both lists, and a test fails when the two differ

## 3.14 — ownership — serious
> NOTE: serious
> WHERE: Rule "One door, one code" (reads only the issue, the setting and the stamp; nothing only one machine knows) against walk 1's schedule line, door table 3a and walk 2
> NOTE-TEXT: The door's verdict depends on things the rule does not list and no part owns for both callers. Key-file sizes come from a tree at some commit, and the setting line and the limits come from each caller's own checkout and release. Whether a blocking part is "merged" is a fact of another issue, sometimes in the other repository, with no named signal that both lanes write, and an accepted issue with an edit left stays open.
> WHY: Two callers with different checkouts or releases get different verdicts for the same item. Either neither lane takes it for a day, and the flag blames an old release, or the session lane takes an item the engine could build. A builder cannot implement both "reads only the issue" and "sizes the key files".
Outcome: changed — Storyboard, the rule "One door, one code" and 3a: the door's inputs are named. From GitHub, at main's head: the issue, the setting, the sizes of the key files, and the pull requests of the blocking parts. From the caller's release: the limits and the score stamp. "Merged" means the part's pull request is merged, whatever the state of its issue; a blocker that cannot be read waits. Two callers on the same release get the same verdict

## 3.15 — ownership — minor
> NOTE: minor
> WHERE: Walk 4b: the failing-base record, the setup-fails case and the notice; rows "The engine's code and data" and "The maintainer"
> NOTE-TEXT: The engine writes what Shape owns (`ready`, the size, the key files) and states "the engine can build this record" in the body, while the door owns the lane. The done-when line can be checked only on the engine's machine, yet in the setup-fails case the session lane builds, merges and closes the record. Nothing owns the case where that fix merges and the same tests still fail (the record is closed and is filed once per set of failing tests), and nothing owns closing the machine-changed notice.
> WHY: After a fix that does not fix, every item in the repository waits with no open record and no owner of the next step. This is the 10 December case the goal names.
Outcome: changed — Storyboard walk 4b: the engine files the issue without `ready`, so the maintainer and not the engine makes it a record (3.2), and the session lane builds it (3.7). After the fix merges the engine tests the new base, and if the same tests still fail it reopens the issue with the new output and without `ready`, so it is the maintainer's again. The engine closes its own issue when a base passes

## 3.16 — ownership — minor
> NOTE: minor
> WHERE: Walk 1's hold and acceptance comment, the line "Only his own answer can raise it", walk 3b's "the worker's card stays on the issue", against the row "The one-click answering order" ("This order changes none of them")
> NOTE-TEXT: This order adds lines to the question and to the acceptance comment, and gives `/answer change` a new effect (it raises the item's most and keeps built tasks). It adds an accept that leaves the issue open, and it posts per-task cards at a stop and at a give-back. The card, the worker's card at a stop and the count by kind are stated as the other order's. A stand-in, also the other order's, could give the answer that raises the most.
> WHY: Two orders own the same question text and what an answer does. Either the answer card does not show the price and the kept tasks, or that order is changed after all. And the most is not bounded by "his own answer" once a stand-in answers this kind of hold.
Outcome: changed — Storyboard walk 1 and Who owns what: this order adds lines to the engine's comments and changes no answer word and nothing an answer does. With the spend hold gone (3.9) no answer raises anything. The issue that stays open after accept is the engine's own act, whoever answered, and a give-back posts the worker's card through the same code as a stop

## 3.17 — ownership — minor
> NOTE: minor
> WHERE: Measure ("the baseline ... is measured from the session lane's run records as a part of this order"), arrival step 2, and the report's baseline line; absent from Who owns what
> NOTE-TEXT: The session lane's median for a medium item sets the bar (one fifth), the scoring guard (two fifths) and the cost printed for given-back items. No part is named as measuring it, holding the number, or being allowed to change it, and it is not among the guarded files as the bar and the stamps are.
> WHY: The figure the order is judged by can be re-measured or edited by any change without him reading it, and the report has no owned source for it.
Outcome: changed — Storyboard, Who owns what and the order of arrival: the baseline is measured once by a part of this order and written into the engine's guarded data with its date and the number of records, so a change to it is read at Merge

## 3.18 — ownership — minor
> NOTE: minor
> WHERE: Arrival step 1 (events "as example files that both test against") and walk 4a ("in another repository it comes from the plugin release that repository names"); absent from Who owns what
> NOTE-TEXT: The shared event examples have no owning repository: the engine sends, the hub reads, and it is unsaid where the one copy lives or who may change it. The plugin release that dispatch "names" for its check is new state with no owner, no stated place, and no word on whether it is guarded.
> WHY: Two copies of the examples drift and each side tests green against its own, which is the break step 1 exists to prevent. A stale named release makes the dispatch check green for an engine other than the one on his machine.
Outcome: changed — Storyboard, Who owns what and 4a: the shared event examples live in claude-tweaks beside the engine's event shapes, and the hub tests against that copy from the plugin release it installs. The check in another repository installs the plugin's current release, so no release is named there

## 3.19 — token-cost — serious
> NOTE: serious
> WHERE: Storyboard walk 1, the plan check ("task 2 would not fit one visit, about 140,000; a visit holds 120,000") and the "Held at Build" example; the goal that no visit ends at the ceiling because of the item's size
> NOTE-TEXT: The sizing compares what a visit is sent plus the plan's named files against the full 120,000 ceiling, with no room for what the visit itself adds (test output, edits, files the plan did not name). The storyboard's own hold shows it: 84,000 sized (61,000 + 9,000 + 14,000) ended at 118,000 after two unnamed test files. Try 2 was then run on the same input and ended "the same".
> WHY: A task sized anywhere near 120,000 is admitted and then ends at the ceiling. Those are the dearest visits the route has, they produce nothing, and they are paid twice before a hold, so the medium item's price and the ceiling goal both rest on a check that does not count the working tokens.
Outcome: changed — Storyboard walk 1: what a visit is sent plus its named files may fill at most half of the ceiling (the share is process data and scored with the route), which leaves the rest for what the visit itself adds. A visit that ended at the ceiling is never run again on the same input

## 3.20 — token-cost — serious
> NOTE: serious
> WHERE: Measure, "Guard, scoring" (building plus scoring under two fifths of the session lane's median); storyboard walk 0 (the scored-stamp test, "about 12 points") and the report in walk 5
> NOTE-TEXT: In the storyboard's own numbers scoring (17.9 points) already costs more than building all 20 medium items (14.2). The guard leaves about 9.5 points of room (2.08 against 1.61, over 20 items), which is less than one more medium-route score at 12.4. One failed bar before switch-on (the policy check example shows "run 2: 8 of 12") or one edit to a medium brief or the route's limits in the window breaks the guard, and after the window nothing bounds scores at all.
> WHY: The first weeks of a new route are when its briefs and limits get corrected. Either they stay frozen to keep the guard, or each correction costs as much as about 23 merged medium items and the guard fails on the first one.
Outcome: changed — Frame, the scoring guard: building plus scoring per merged medium item stays under half of the session lane's median. A later change to the medium route's scored files is scored with one run against the same bar, and after the window the report keeps printing scoring beside building with no standing bar. Storyboard walks 0 and 5 show it

## 3.21 — token-cost — minor
> NOTE: minor
> WHERE: Storyboard walk 1, "Its most is 2.3: every visit the limits allow, each at its limit" and "the most is a sum of limits that code enforces"
> NOTE-TEXT: The limits named are counts of visits and a context size; no limit on a single visit's spend (turns, or points) is named, and the engine checks the most only before it starts a visit. The listed terms also leave out the plan visit's own tries and the review reads of each fix (5 first reads plus up to 6 fix reads is more than "5 review reads").
> WHY: A visit that takes many turns near a full context costs several times a visit "at its limit", so the figure printed on the hold and at Accept as "at most" is an estimate that a running visit can pass, not a cap.
Outcome: changed — Storyboard walk 1: the figure is printed as an estimate with its terms, the plan visit's tries and the reads of each fix included, and nothing calls it a most (3.9)

## 3.22 — token-cost — minor
> NOTE: minor
> WHERE: Measure (engine spend per merged medium item) and "Printed beside the measure"; storyboard 3b/3c (the unchecked `Needs:` line) and the report's "given back" lines
> NOTE-TEXT: The measure can read "met" while the tokens still go to the session lane: in the example the given-back items cost about 21 points there, more than the 14.2 the engine spent on all medium items, and both lanes' figure (1.30) is above the bar (1.04). No bar exists on the share given back or on the both-lanes figure, and the `Needs:` word that sends an item to a lane about ten times dearer is unchecked.
> WHY: A planner that says `Needs:` too readily lowers the engine's own figure, because the item leaves for 0.08 points, while the total spend on medium items rises. Nothing but a later read of the report stops that.
Outcome: changed — Frame: a new guard, at most one in five of the medium items the engine takes is given back or stopped. Storyboard walk 5 prints it beside both lanes' spend

## 3.23 — token-cost — minor
> NOTE: minor
> WHERE: Storyboard, rule "One task, one visit, sized first" and walk 1 ("every visit is sent about 14,000 tokens before its files", "a fresh worker", trips back)
> NOTE-TEXT: The same 14,000 tokens go to every visit, 10 times in the walk and about 25 at the limits, and every trip back is a fresh worker that reads the task's files whole again (61,000 for one file in the hold example) to fix two failing tests. Nothing says the fixed part is ordered so repeated visits can reuse it, or that a trip back is sent the failure and the touched parts instead of the whole task.
> WHY: The repeated and re-read tokens grow with the number of tasks and trips, not with the size of the change, and can make up most of a medium item's spend. The per-task split that keeps visits under the ceiling is also what multiplies them.
Outcome: changed — Storyboard, the rule "One task, one visit" and walk 1: the fixed part of what a visit is sent comes first and is the same bytes for every visit of an item, and the score prints how much input was read from cache. A trip back is sent the failing output and the task's card, and is told to read those before any file

## 3.24 — token-cost — minor
> NOTE: minor
> WHERE: Storyboard walk 1, review ("the change is 84,000 characters and one read holds 60,000 → 2 reads, each given the plan and the list of files in the other read")
> NOTE-TEXT: The review's unit is 60,000 characters of diff, roughly 15,000 tokens, kept from the small route while a visit holds 120,000 tokens. An 84,000-character change therefore becomes two visits, each carrying a fixed send about as large as its share of the diff.
> WHY: Review cost doubles at a threshold far below what one visit can hold, and at up to one read per task it grows with the task count, with no score in this order showing that the split reads beat one whole read.
Outcome: changed — Storyboard walk 1: a review read on the medium route is sized in tokens like any visit, so a change of 84,000 characters is one read; a change is split along the plan's tasks only when it would not fit

## 3.25 — introduction — serious
> NOTE: serious
> WHERE: Storyboard 0, the engine's comment on the setting pull request and "The first day, and the way back"; arrival step 11
> NOTE-TEXT: The only pre-merge reminder to update the sessions that pull the queue sits in a comment the engine posts "when a count is open", yet the prescribed path is to merge after the count has closed, when no such comment appears. Nothing shows him which sessions pull this queue or on which release. The only detector is an `engine status` line a day later, phrased as a question.
> WHY: On the first day an older session leaves every small item to the engine, including those the new door refuses or the engine gave back. Those items sit with no lane for a day or longer, and nothing names the session at fault.
Outcome: changed — Storyboard walk 0: the engine's comment on the pull request that changes the setting is always posted, and it lists the queue pulls of the last 7 days by release (3.4); the line about an open count is added to it when one is open

## 3.26 — introduction — serious
> NOTE: serious
> WHERE: Storyboard 4a, "How it is introduced", points 2 to 4
> NOTE-TEXT: The storyboard does not say how the session lane's merge procedure treats the new check while it is not required, or what a session builder does with a red one it cannot reproduce off macOS. It is also unsaid whether an open pull request that merges before it ever got the check counts in the run of 20.
> WHY: If sessions wait for all checks, the check blocks the session lane from day one, against point 3. If they ignore it, red merges keep setting the run back to 0, the check never becomes required, and the goal that main cannot be green and unbuildable is not reached.
Outcome: changed — Storyboard walk 4a: the check is required from the merge that adds it (3.11), so both lanes' merges treat it as any required check. An open pull request gets it when it is brought up to date, which a required check asks for before the merge. A red one a session cannot reproduce off macOS is answered from the check's own output, which names each failing test and the refusal

## 3.27 — introduction — minor
> NOTE: minor
> WHERE: Storyboard 0, "Switched off (the new line removed)", against table 3a's starred row "Given back before" and "With the new line absent, the engine and the queue do exactly what they do today"
> NOTE-TEXT: The way back contradicts itself. A given-back comment "still keeps its item with the session lane" after switch-off, but that door reason is starred as applying only where the new line is present, and with the line absent both lanes behave as today.
> WHY: Built to the star, the engine takes a given-back small item again after switch-off, pays for it twice, and meets the limit as a Build hold. Built to the sentence, a repository without the line no longer behaves exactly as today.
Outcome: changed — Storyboard walk 0 and 3a: a given-back comment keeps its item with the session lane whatever the setting says, and the row loses its star. "Exactly as today" is said of every item that has no such comment, and a comment can only exist where the line was on

## 3.28 — introduction — minor
> NOTE: minor
> WHERE: Measure ("four weeks after the first switch-on", "in the two repositories together") and storyboard 0, the engine's reply "The measure's four weeks run from the first such merge"
> NOTE-TEXT: The switch is per repository and each waits for its own count to close, but the window is one clock started by the first repository. "First such merge" can also be read as the first medium item merged, not the setting's merge.
> WHY: A second repository switched on late contributes a week or two to a four-week window, so the reach guard (fewer than 20 medium items) can read as "the route did not carry the work" when it only shows a staggered switch-on.
Outcome: changed — Frame, the measure: the four weeks run from the merge of the setting in the second of the two repositories, and medium items merged before that count toward the 20. Storyboard walk 0: the engine's reply after the merge says which clock started

## 3.29 — introduction — minor
> NOTE: minor
> WHERE: Frame, the last Measure paragraph ("Only the wording of the brief … and the environment check land without it") and the anti-goal on the count; storyboard 4b and arrival step 4
> NOTE-TEXT: The failing-base handling lands at step 4 without the switch while the count is open, but it is not clearly among the named switchless changes. It replaces a hold on every item with one grant, starts no other visit, and adds an engine-filed `size:low` record that the engine builds and merges.
> WHY: Those fix records enter the 30 merged items and the per-item setup holds disappear, so the one-click answering order's count changes in what it counts. The frame says nothing in this order does that.
Outcome: changed — Frame, the last paragraph of the measure: the handling of a failing base is named among what lands without the switch. With 3.7 the fix is built by the session lane, so no fix record is among the count's merged items

## 3.30 — introduction — minor
> NOTE: minor
> WHERE: Storyboard 4a, "in another repository it comes from the plugin release that repository names", and the `engine status` version warning
> NOTE-TEXT: It is unsaid who moves the release that dispatch names when the plugin releases, or how he learns it has fallen behind other than a standing warning in `engine status`.
> WHY: In dispatch the check then tests an older sandbox and choice of tests than the engine on his machine runs. Main can again be green there and unbuildable by the engine, and a warning that shows after every release is soon read past.
Outcome: changed — Storyboard walk 4a: no release is named in another repository. Its check installs the plugin's current release, so nobody has to move a pin (3.18)
