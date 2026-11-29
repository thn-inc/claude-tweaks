# Perspective notes — round 3
Status: done

## 3.1 — user — serious
> NOTE: serious
> WHERE: Section 11, the holds table row "two failed tries, two silences, two restarts on one step, or a fixed load over the start ceiling", with section 2's "an item that is held gives up its place"
> NOTE-TEXT: A setup fault holds the item it happened to hit, and the engine then admits the next item into the same fault; nothing pauses the floor, and the only cap shown is the five at Accept. The answers offered are `stop` and `change`. `stop` removes `ready` and sends a blameless item back to Shape, and no answer means "I fixed the setup, go on from the checkpoint".
> WHY: After one bad night the maintainer finds a held question on every queued item. Clearing each one throws away its finished steps and its shaped state, and each must then be re-readied by hand.
Outcome: changed — a fault of the setup (two silences or two restarts on one step) pauses the engine and holds no item; the item stays at its checkpoint and `engine resume` goes on from there, so no blameless item is sent back to Shape (storyboard 4, 6, 11 and 13)

## 3.2 — user — serious
> NOTE: serious
> WHERE: Section 11, the hold "granted to build but not to merge", read with section 2's `engine check` counts (60 granted, 8 of them granted to merge) and section 17 step 5
> NOTE-TEXT: In the pictured supply, 52 of 60 admissible items will be built and then held at Merge with "merge it?". A held item gives up its place and holds have no limit, so the loop keeps building. Step 5 tells the maintainer to read only the 8 already granted to merge and says nothing about the rest.
> WHY: The loop's first night can spend the 20-item period on open pull requests that merged nothing. Each goes stale against main and costs a second CI run or a trip back when finally answered, and the maintainer faces dozens of questions at once.
Outcome: changed — one limit in the process data covers every open question in a repository, holds and Accept together (five); at the limit the engine admits nothing more there; and the loop takes items granted to merge before items granted only to build (storyboard 1, 2, 3 and 11)

## 3.3 — user — serious
> NOTE: serious
> WHERE: Section 17 steps 2 to 4 (hand runs, before the loop), with section 11 "the engine looks at a waiting item's issue once a minute" and section 3's daily claim renewal
> NOTE-TEXT: Before step 5 no engine runs except while `engine once` is in the foreground. The storyboard never shows what `engine once` prints, when it exits, or what Ctrl-C or a closed terminal leaves behind. It does not say who reads an `/answer` typed on the issue, who renews the claim, or who resumes an interrupted hand item once that command has ended.
> WHY: The maintainer answers on the issue, as the question invites, and nothing happens. An item waiting at Accept past 72 hours has a claim v6 may break, although its change is already merged.
Outcome: changed — one engine process runs per machine, under a lock; `engine once` is that process when none is running and stays up while an item it holds waits, and its output, its exit and what Ctrl-C leaves are shown; an answer typed while no engine runs is carried out when one next starts, and `engine status` says so; the claim needs no renewal as 3.13 (storyboard 2, 3 and 17)

## 3.4 — user — minor
> NOTE: minor
> WHERE: Section 11, the hold question's line "Recommended: merge. The change is what the issue asked for and nothing else in the workflow moved."
> NOTE-TEXT: Merge is code only, yet the recommendation reads as a judgment that the diff matches the issue. The storyboard does not say who made that judgment or mark it as a templated default.
> WHY: The maintainer will read it as a checked opinion and approve a guarded-file change on it. This is the one question that stands in for the removed model check.
Outcome: changed — a hold's recommendation is fixed text for its kind and is marked as a rule; the question lists what code checked, and quotes the reviewer's own line on whether the diff does what the issue asks and only that, named as the reviewer's (storyboard 7 and 11)

## 3.5 — user — minor
> NOTE: minor
> WHERE: Section 17 step 5 ("the maintainer reads the items `engine check` lists as already granted to merge") against section 2's `engine check` output
> NOTE-TEXT: The pictured `engine check` prints only a count ("8 of them already granted to merge"), and `engine check #N` takes one number the maintainer must already know. Nothing shown lists those items.
> WHY: The one review the maintainer is asked to do before unattended merges begin cannot be done from what the tool shows. It gets skipped, or done from a separate search that may not match what the engine will take.
Outcome: changed — `engine check` lists the items already granted to merge by number and title, for each repository as it is switched on (storyboard 2 and 17)

## 3.6 — user — minor
> NOTE: minor
> WHERE: Section 9, the acceptance question posted on the issue
> NOTE-TEXT: The question gives a five-line summary and a points figure but no pull request number, merge commit or link to the diff. It does not say that the change is already on main, or what the maintainer should look at before answering.
> WHY: To give a real verdict the maintainer has to hunt for what merged. With the five-waiting cap blocking the floor, the easy path is to accept from the summary alone, which is acceptance by silence in practice.
Outcome: changed — the acceptance question names the pull request, the merge commit and the link to the diff, and says the change is already on main (storyboard 9)

## 3.7 — smallest — minor
> NOTE: minor
> WHERE: Storyboard sections 1, 4 and 12: `weights.json` as a condition for starting any worker, `points` stamped on every event, and the most-a-step-can-cost check
> NOTE-TEXT: The goals ask for tokens by kind and model on each event and for a worker to start only when the account has room above the reserve. The smallest version keeps tokens on the event, applies the weights only in `engine report`, and uses the same plain room-above-reserve check for the weekly figure that the five-hour figure already gets. That drops the rule that a missing weights file or an unlisted model stops every worker, the worst-case cost sum, and the points column on the hub card. What it loses is a single cost number on the hub and a weekly check that is tighter by at most 0.15 points, which is less than the two limits section 12 already admits (a ten-minute-old file, other sessions spending).
> WHY: As drawn, a file the measure needs only at report time can stop the whole floor, and a new model from the tier resolver halts all work until the maintainer measures again.
Outcome: changed — events carry tokens by kind and model and no points; only `engine report` applies the weights, so a missing weights file stops no worker; the room check is plainly above the reserve for both windows, and the storyboard says a step can take the account below the reserve by its own spend; the hub card shows tokens (storyboard 1, 4, 10, 12 and 15)

## 3.8 — smallest — minor
> NOTE: minor
> WHERE: Storyboard sections 1, 4 and 11: the `start` ceiling, the fixed-load reading on every worker's first turn, and its own kind of hold
> NOTE-TEXT: The goal asks only that a worker's context has a ceiling, and the `context` ceiling already counts the fixed load. The smallest version keeps the one setup measurement per repository and drops the per-worker reading (from an estimate at four characters to a token), the `start` number in the process data and on events, and the "fixed load over the start ceiling" hold. What it loses is the early label "fault of the setup": a fixed load that has grown would show up instead as workers stopped at the context ceiling, whose question already names what filled the context.
> WHY: Every worker launch carries an estimate-based check and a hold path that no goal or guard reads, and the engine can stop an item on an estimate's error.
Outcome: changed — the start ceiling, the reading of the fixed load on every worker's first turn and its hold are gone; the fixed load is measured once per repository in the first part, the first turn's size is recorded on the event as measured, and the report shows it so growth is seen (storyboard 1, 4, 11 and 15)

## 3.9 — smallest — minor
> NOTE: minor
> WHERE: Storyboard section 4, "The card is in the event so the hub can show what the step did and decided", against the hub card in section 10
> NOTE-TEXT: No goal asks the hub to show a step's handoff card, and the hub's item card as drawn in section 10 does not show it. The smallest version leaves the card text out of the `finished` event; it stays on the machine beside the checkpoint, and the acceptance question on the issue already says what was done and decided.
> WHY: Up to 4,000 characters of worker-written text travel on every worker event to the hub for a display the storyboard never draws, and the event contract fixed first in section 17 is larger than anything reads.
Outcome: changed — the handoff card is no longer in the event; it stays on the machine beside the checkpoint (storyboard 4, who owns what)

## 3.10 — smallest — minor
> NOTE: minor
> WHERE: Storyboard section 17 step 4 and section 2: `engine once` with several named items, nobody watching
> NOTE-TEXT: No goal needs a stage between one watched hand run and the loop, and the smallest version goes from step 3 straight to the loop with `engine pause` as its off switch. These items are also a third kind the measure does not name: unattended, yet marked `hand` and reported with the items "built by hand while the maintainer watches". Dropping the stage loses a rehearsal of unattended running on items the maintainer chose before the loop picks its own.
> WHY: Unattended items land in the watched-by-hand bucket of the report, so the first unattended evidence is counted apart from the measure or blurs the group it is reported with.
Outcome: changed — the stage of several named items stays, as the maintainer chose it in round 2, and the report's group is named for what it is: items named by the maintainer, watched or not, reported apart from the measure (storyboard 15 and 17, the measure)

## 3.11 — smallest — minor
> NOTE: minor
> WHERE: Storyboard section 2: the `engine check` count over all open single issues
> NOTE-TEXT: The goals need three things from this command: the per-item verdict, the line comparing the engine with the v6 driver's own check (for deleting the driver), and the items already granted to merge that the maintainer reads before the loop is switched on. The lines for not shaped, medium or large, not granted ("grant them to add supply") and claimed by a session serve no goal and sit beside the non-goal of sorting the open single issues. Dropping them loses a glance at how much supply a grant would add.
> WHY: The command grows into a backlog census that this order then has to keep correct, for a question the order says it does not answer.
Outcome: declined — the maintainer decided on 2026-11-28 that a standing count shows how many open single issues the engine can take and why it refuses the rest; it is one label query, and it now also lists the items granted to merge that the maintainer reads before the loop is switched on

## 3.12 — smallest — minor
> NOTE: minor
> WHERE: Storyboard sections 2, 9 and 11: `engine answer` writing the comment through the maintainer's own GitHub login, and `via` on the `decided` event
> NOTE-TEXT: The goal is that a hold is asked and answered on the issue, and the engine reads answers from the issue only, so the smallest version has the maintainer type the comment on the issue and drops the terminal path. That loses answering from the terminal a hand run is in, and pickup at once rather than within the one-minute look.
> WHY: The engine's own code gains a path that writes under an admin account whose comments count as answers, and a second answer route has to be built, tested and kept equal to the first, for a convenience.
Outcome: changed — `engine answer` is gone; the maintainer answers on the issue, and no engine code writes under an admin login (storyboard 2, 9 and 11, the non-goals)

## 3.13 — ownership — serious
> NOTE: serious
> WHERE: Section 3 (the claim), section 8 step 5, section 9, section 11 ("While held"), section 17 steps 2 to 4
> NOTE-TEXT: A merged item waiting at Accept, and a held item, stay open with `ready` and `auto:build`; the only thing keeping v6's queue pull off them is the engine's claim, whose life v6 also decides (it may break one older than 72 hours). Renewal needs a running engine, and the storyboard has stretches with none: the hand-run stages before the loop exists, a machine off for three days, and (unsaid) a paused engine.
> WHY: v6's session lane can take an item the engine still holds. It would rebuild a change that is already merged, or build a held item a second time, and nothing drawn notices that the engine's checkpoint and the issue now disagree.
Outcome: changed — the engine writes its claim with a time limit of one year, which every v6 release reads from the claim itself, and renews nothing; a held item or one waiting at Accept stays claimed with no engine running (storyboard 3, 9 and 11, who owns what)

## 3.14 — ownership — serious
> NOTE: serious
> WHERE: Section 2 (`engine once`, `engine answer`), section 6, section 11 ("Whose word counts"), section 17 steps 2 to 5
> NOTE-TEXT: An item started with `engine once` is owned by a foreground process that ends. Nothing says which part then reads its answer from the issue once a minute, resumes it after a reboot, or notices that this engine died, since the agent starts and watches only `engine run`. Once the loop exists, it is also unsaid whether `engine once` hands the item to the loop or runs beside it as a second writer of the checkpoints, the event file and the one-item-per-repository decision.
> WHY: In steps 2 to 4, which include the first unattended work, an answer typed on the issue is read by nobody and a reboot resumes nothing, against the goals on holds and on reboots. Later, two engine processes can each decide the same repository is free.
Outcome: changed — as 3.3: one engine process per machine under a lock; `engine once` hands its item to a running engine and otherwise is the engine, so there is one writer of the checkpoints, the event file and the one-item rule, and a reboot resumes a named item like any other (storyboard 2 and 6)

## 3.15 — ownership — serious
> NOTE: serious
> WHERE: The cast (the engine's identity, a worker), section 4 "How a worker is launched", section 11 "Whose word counts", the "An answer" and "A grant to merge" rows of the ownership table
> NOTE-TEXT: An answer and a grant to merge are owned by an admin account, yet the maintainer's admin login sits on the same machine and the engine's own command (`engine answer`) writes with it. A Build worker has Bash under the same user, and what keeps it from that login and from the engine's own token is a deny rule on `gh` and push, not the absence of the credential. Neither credential has a row saying where it is kept and which process may read it.
> WHY: The whole guard on whose word counts is that only the maintainer can write as an admin. If engine code or a worker can reach that login, a merge hold or an Accept can be answered with nobody asked, which is the anti-goal of a call made for the maintainer that is not listed.
Outcome: changed — a worker runs inside the operating system's sandbox with no network route to GitHub and no read access to the credential stores, which the first part probes; with `engine answer` gone no engine code uses the maintainer's login; both credentials have a row saying where each is kept and which process reads it. One risk is accepted by name: a session the maintainer runs on the machine acts under the maintainer's login, as today, and could write an answer (storyboard 4 and 11, the cast, who owns what)

## 3.16 — ownership — minor
> NOTE: minor
> WHERE: Section 8 steps 1 and 2, section 11 (the `change` and `merge` answers), the project card's `ci.starts-on`, the ownership table (no row for the pull request)
> NOTE-TEXT: The pull request has no owner row. When CI starts is decided by the repository's workflow file, which the card only describes and the engine may not change, so after a trip back from `ci` or a `change` answer on a hold, a push to the still-open pull request starts CI before Test and Review have run. Nothing says what the engine does when the maintainer merges or closes the pull request, or closes the issue, by hand in place of answering.
> WHY: The goal of one CI run per pass through Merge rests on a trigger the engine does not own. A hold answered by clicking Merge on GitHub leaves the item waiting without end, claimed, with no Accept question asked.
Outcome: changed — the pull request is the engine's: opened when an item reaches Merge and closed whenever the item leaves Merge without landing, so no push starts CI early; a pull request merged or closed on GitHub by an account with admin rights, or an issue closed by one, counts as the answer (storyboard 8 and 11, who owns what)

## 3.17 — ownership — minor
> NOTE: minor
> WHERE: Section 6 "Who notices what"
> NOTE-TEXT: The agent is to restart the engine "between two steps" when the installed plugin version changes, but only the engine knows where a step ends. The agent is shown reading only the touch file, and its one way to replace an engine is killing the whole process group, workers included.
> WHY: Either each plugin release kills a running worker, losing paid tokens and counting toward the second-restart hold, or the engine must own this decision by exiting at a step boundary, and the storyboard names the wrong part.
Outcome: changed — the engine itself notices a new installed plugin version at the end of a step and exits; the agent starts the new one as it does after any exit, and kills nothing for it (storyboard 6, who owns what)

## 3.18 — ownership — minor
> NOTE: minor
> WHERE: Section 7 (the finding table), section 8 fact "no serious finding open"
> NOTE-TEXT: The state "a serious finding is open" has no owner: no checkpoint field or file holds findings, the next Review worker is not handed the earlier one, and nothing says what closes one, so the sixth merge fact has no source. The table also gives a finding that is outside the item and shippable no destination, and has the engine file an issue "shaped as a bug" although shape labels are the maintainer's.
> WHY: A serious finding counts as closed only because a fresh reviewer did not raise it again. The unrouted kind of finding has only the digest left to land in, and an issue the engine shapes itself is supply the maintainer never shaped.
Outcome: changed — findings live in one file in the item's folder with a state each; on a trip back the next reviewer is handed the open ones and says for each whether it is fixed, and the merge fact reads that file; a finding outside the item that the maintainer would ship with is listed in the acceptance question; a defect outside the item is filed as an issue that is not shaped (storyboard 7 and 8, who owns what)

## 3.19 — token-cost — serious
> NOTE: serious
> WHERE: Storyboard section 12 ("the most the step can cost … for `implement`, 0.15 points"), section 4 ("bounded by its steps' ceilings"), and the Measure's one-fifth bar
> NOTE-TEXT: The 0.15 figure only comes out if the 120,000 context is written to cache once, all 60 turns read it back at the cache-read weight, and output never exceeds the context (0.024 + 0.029 + 0.096). Nothing says a worker's turns are always served from cache, and `silence: 600` allows ten-minute gaps between turns. A turn billed at the cache-write weight costs fifty times a cache-read turn by the weights file, so the real ceiling is nearer 1.4 points for `implement`.
> WHY: A step can pass the reserve check with 0.2 points of room and then spend over a point of the maintainer's own share, which the goal says never happens. The bar also rests on the same unmeasured assumption: re-billing the example item's 1.88 million cache-read tokens at cache-write weight puts it at about 0.49, the v6 baseline. Setup measures only the fixed load, and no guard reports the cache-read share.
Outcome: changed — no bound on a step's cost is claimed; the report gains a guard, the share of context tokens written again when they could have been read from cache, and the first part measures a whole trial worker and not only its start (storyboard 12, 15 and 17, the measure)

## 3.20 — token-cost — serious
> NOTE: serious
> WHERE: Storyboard section 4, "takes away the size of the input it handed over itself (at four characters to a token)", against section 1's fit test "at three characters to a token"
> NOTE-TEXT: The fixed load is measured by subtracting the handed-over input at four characters to a token, while the fit test treats the same material as three. If material really runs at three, one twelfth of its characters is counted as fixed load. By the example figures (9,710 measured, 12,000 ceiling) a review diff over about 27,500 characters, or an `implement` with a full issue and a full convention, reads as over the `start` ceiling.
> WHY: Allowed items are held as "a fault of the setup" purely because their input is large, each after a paid first turn, with `stop` as the recommended answer. The largest allowed diff (60,000 characters) can never be reviewed. The hold points the maintainer at a setup problem that does not exist.
Outcome: changed — as 3.8: the fixed-load estimate is gone, so no allowed input can read as a fault of the setup (storyboard 1 and 4)

## 3.21 — token-cost — minor
> NOTE: minor
> WHERE: Storyboard section 4, "An item's spend has no ceiling of its own", with `tries`, `roundTrips`, the silence re-run and the restart re-run
> NOTE-TEXT: The worst case for an item is never worked out, and three things that set it are unsaid. They are whether failed tries, a silence re-run and a restart re-run stack on one step visit, whether the convention send-back counts toward `roundTrips`, and whether a `change` answer resets the count. Every trip back also re-runs Review on the whole diff at the capable tier.
> WHY: By the example ceilings, three Build visits and three Reviews at two tries each come to about 1.8 points, some 35 times a usual item, before silence and restart re-runs. The reserve check sees only one step at a time, so one item can drain the week's room in pieces. The "total spend ÷ merged items" guard only shows that after the fact.
Outcome: changed — what counts is stated: a failed try and a silence each use one of a step's tries, a restart uses none, the send-back for a missing convention is a trip back, and a `change` answer starts the count of trips again; an item is at most twelve worker starts between two answers from the maintainer, and the report shows worker starts per merged item (storyboard 4, 5 and 15)

## 3.22 — token-cost — minor
> NOTE: minor
> WHERE: Storyboard section 4, table "When a worker does not end well", first row (turn or context ceiling)
> NOTE-TEXT: A worker stopped at its turn or context ceiling has by definition spent the most the step can cost, yet it leaves no card and nothing for the next worker. Nothing tells the worker it is near a ceiling so it can write its card first. After a `change` answer, a fresh worker starts with only the maintainer's note.
> WHY: The dearest way a step can end buys nothing reusable, and the follow-up worker pays again to rediscover the same files.
Outcome: changed — the brief tells a worker its turn limit and to write a card marked partial before its last turns; the next try, or the worker after a `change` answer, starts from that card (storyboard 4)

## 3.23 — token-cost — minor
> NOTE: minor
> WHERE: Storyboard section 4, convention documents ("one that does not fit is handed over as its path") and the `convention: 16000` limit
> NOTE-TEXT: In the one repository shown, the main convention document is 41,000 characters against a 16,000 total, so it is never handed over. The worker reads it with its own tools, where the material limit and the fit test do not count it. Whether a trip-back worker, whose material is "only the failing output", gets the convention or its path again is also unsaid.
> WHY: The limit bounds nothing for the case it was drawn for. The cost moves into the worker's context, where it is carried on every later turn and paid again by each fresh worker on a trip back. If the trip-back worker is not given the document, the check after commit can send the item back once more.
Outcome: changed — a convention document must fit the limit, and one that does not is a fault of the setup that `engine status` names; the order includes writing a short version of any that is too long; every Build worker of an item is handed the matching documents, also on a trip back (storyboard 1, 2 and 4)

## 3.24 — token-cost — minor
> NOTE: minor
> WHERE: Storyboard section 11, "Recommended: merge. The change is what the issue asked for and nothing else in the workflow moved", and section 1, "Only two steps of the small route start a model"
> NOTE-TEXT: A hold's recommendation and its reason are a judgment about the diff against the issue, but the engine has no model and the process data lists no step that writes it. Either it is fixed text per hold kind, or a model call exists that has no ceiling, no event and no points.
> WHY: If a model writes it, each hold carries spend that the item card, the report and the measure never count, and that the reserve check never sees.
Outcome: changed — as 3.4: no model writes a hold's recommendation; it is fixed text, and the one judgment quoted is the Review worker's, whose tokens are counted (storyboard 11)

## 3.25 — introduction — serious
> NOTE: serious
> WHERE: Section 17 steps 2 to 4 (hand runs before the loop), read with sections 3, 9 and 11
> NOTE-TEXT: In the hand-run steps no `engine run` loop exists yet, but an item built with `engine once` ends held or waiting at Accept. Once the foreground command has ended, nothing is said to read an answer typed on the issue, carry out a `change` or `take-out`, or renew the claim each day.
> WHY: The first items ever built end in a question whose main answer path (a comment on the issue) reaches nobody. After 72 hours v6 may break the claim on an item that is still open, ready and granted while its change is already merged, and build it again.
Outcome: changed — as 3.3 and 3.13: in the hand-run stages `engine once` stays up while its item waits, an answer typed with no engine running is carried out when one next starts, and the claim does not lapse (storyboard 2, 3 and 17)

## 3.26 — introduction — serious
> NOTE: serious
> WHERE: Section 16 "stop" answer, section 13 pause, section 17 step 5 (the agent's setting), read with the claim renewal in section 3
> NOTE-TEXT: Switching off is described only for new work. When the engine goes off on every project card, the agent's setting is turned off, or the machine stays off for more than three days, items held or waiting at Accept keep a claim nobody renews and a question nobody reads. Whether `pause` still renews claims and reads answers is also unsaid.
> WHY: The way back out is the unsafe direction. The side-by-side rule "nothing is added to v6" holds only while the engine runs every day, so a rollback or a holiday hands v6 items it may reclaim and rebuild while their pull request is merged or their question is open.
Outcome: changed — switching off (the card, the agent's setting, or a pause) stops new work only: claims do not lapse, and an engine that is off for a repository still carries out answers for the items it holds there; a paused engine moves nothing and says how many answers wait (storyboard 13 and 16)

## 3.27 — introduction — minor
> NOTE: minor
> WHERE: Section 3 ("whichever claims first"), section 17 step 5, and the `engine check` output in section 2
> NOTE-TEXT: After switch-on nothing routes small granted items to one lane, so the same `auto:merge` label means "merge on six facts" if the engine claims first and "merge after the model check" if a v6 session does. The one protection named, reading the items already granted to merge, has no command behind it: `engine check` prints only their count, and nothing says the reading is repeated for Dispatch at step 6.
> WHY: The maintainer grants without knowing which merge check will apply and keeps or drops the v6 queue habit by guesswork. The expensive lane can go on taking small items, or the engine can land old grants unread, and the period's twenty items are picked by timing.
Outcome: changed — the report shows how many small items each lane built in the period; the maintainer steers an item by naming it to either lane, and reads the list of 3.5 before the loop is switched on in each repository (storyboard 15 and 17)

## 3.28 — introduction — minor
> NOTE: minor
> WHERE: Section 17 steps 1 to 3 and its last line; section 2 ("a small launcher that cc-router installs")
> NOTE-TEXT: The `engine` command comes from cc-router, yet no step lists the cc-router release that installs it as a precondition of step 2. The closing line says a hand run works without cc-router's agent, without saying whether the launcher exists then. Nor is it said what the project card's `engine:` value must be for a hand run before step 5 makes `engine: on` the switch.
> WHY: The first thing typed on the first day may not exist or may refuse. The builder has to guess whether steps 2 to 4 need the card switched on, which is the same switch that later lets the loop take items unattended.
Outcome: changed — a hand run uses the plugin's own file and needs no launcher; the launcher arrives with the agent; a hand run needs a project card on main but not `engine: on`, which governs only what the loop takes by itself (storyboard 2 and 17)

## 3.29 — introduction — minor
> NOTE: minor
> WHERE: Section 6 (restart when the installed plugin version changes) and section 11 ("Nothing times out")
> NOTE-TEXT: An item carries its own copy of the process and briefs, but the engine code that resumes it is whatever release is installed that day. A held or accept-pending item can wait weeks across several releases, and nothing says a new engine must read an older checkpoint, process copy or event version, or what it tells the maintainer when it cannot.
> WHY: The anti-goal protects a v6 run in flight on the previous release but gives the engine's own waiting items no such promise. A routine plugin update can strand a claimed item mid-question with no way forward.
Outcome: changed — a checkpoint and an item's copy of the process carry a version, the example files of every version are kept as tests, and an engine must read every version an item still waits on; `engine status` lists waiting items by version (storyboard 6 and 17)

## 3.30 — introduction — minor
> NOTE: minor
> WHERE: Anti-goal "A floor number worked out afterwards and shown as a fact", non-goal "The hub's own migration", and section 10
> NOTE-TEXT: During the period most of the floor (every medium and large item, and any small one v6 claims first) is still built by the session lane, which writes no engine events. The storyboard shows only an engine item's card and does not say what the hub shows for the rest from the first day.
> WHY: Either the after-the-fact numbers stay beside the engine's measured ones with nothing telling them apart, which is the anti-goal on screen, or they go and the maintainer loses sight of most of the work on the day the engine arrives.
Outcome: changed — the floor view of this order lists an item no engine built as "built by a session, not measured", with no numbers (storyboard 10)
