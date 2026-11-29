# Perspective notes — round 4
Status: done

## 4.1 — user — serious
> NOTE: serious
> WHERE: Section 9 (the Accept question, "An answer the engine cannot use"), section 2 (`engine status`, "waiting for you" rows), section 11 ("Whose word counts")
> NOTE-TEXT: The storyboard never says which comments the engine treats as an attempt to answer. The question text says `/answer accept`, but `engine status` and the "Not understood" reply both list the words bare ("accept · change <note> · take-out <note>"), and the only mistake shown already starts with `/answer`. A maintainer who types "accept" as told by the status line, or who leaves an ordinary remark on an issue with an open question, cannot tell whether it will be acted on, answered with "Not understood", or ignored.
> WHY: If bare words are ignored, the item stays claimed and pending while the maintainer believes it is answered, which is the parking on a typing mistake that section 9 says cannot happen. If every comment is read as an answer, ordinary discussion on the issue draws bot replies.
Outcome: changed — only a comment whose first line starts with `/answer`, from an account with admin rights, is read as an answer; any other comment is discussion, is left alone and draws no reply; `engine status` and the "not understood" reply print the whole line to type (storyboard 2, 9 and 11)

## 4.2 — user — serious
> NOTE: serious
> WHERE: Section 7 (the review brief's two readings), section 8 (the six facts), section 9 (the Accept question), section 17 step 5
> NOTE-TEXT: The reviewer is asked whether the change alters an instruction an agent follows and whether it touches something sensitive, the two things the old merge check judged. Neither reading appears anywhere the maintainer sees: not in the six facts, not in the findings table, not in the Accept example. Step 5 asks the maintainer to read the items already granted to merge without saying what to look for or what to do with one they no longer trust.
> WHY: An item granted to merge while a model check still stood lands on a sensitive change with no hold, and the Accept question does not say the reviewer called it sensitive. That is a call made for the maintainer and not listed, and the maintainer learns of it only from the old check's run at the end of the period.
Outcome: changed — the reviewer's two readings (alters an instruction an agent follows; touches something sensitive) are written to the findings file and to the Review step's `finished` event, and a yes on either is the first line of the acceptance question, named as a model's reading; they hold nothing, since a merge is held only by facts, and the answer to one the maintainer does not want is `take-out`; arrival step 5 says what to do with a grant no longer trusted (storyboard 7, 9 and 17)

## 4.3 — user — minor
> NOTE: minor
> WHERE: Section 11 ("Merging or closing the pull request on GitHub, or closing the issue, counts as the answer"), section 9
> NOTE-TEXT: The storyboard does not say which answer each hand action stands for. Merging by hand is plainly `merge`, but closing the pull request could be `change` (which needs a note) or `stop` (which removes `ready`), and closing the issue is not mapped at all. Section 9 does not say whether closing the issue by hand at Accept counts as `accept`, though that is the most natural thing to do with an item already on main.
> WHY: The maintainer does the habitual thing on GitHub and either triggers an effect they did not mean (the item leaves the queue, `ready` removed) or triggers nothing, leaving a closed issue still claimed and listed as waiting for them.
Outcome: changed — each hand action has one meaning: the pull request merged by hand is `merge`; the pull request or the issue closed by hand during a hold is `stop`; the label `accept:approved` put on by v6's own acceptance is `accept`; the engine posts one line saying what it took the action to mean (storyboard 9 and 11, who owns what)

## 4.4 — user — minor
> NOTE: minor
> WHERE: Section 13 ("The engine pauses itself on a fault of the setup"), section 2 (the "paused by the engine since 03:14" line), section 6
> NOTE-TEXT: Every other stop reaches the maintainer as a comment on an issue, which GitHub notifies. A self-pause is shown only in `engine status` and on the hub, though it stops all work and all answers in both repositories. The line says "fix the setup" without saying what is wrong or where the two silent workers' output can be read.
> WHY: The unattended loop can stand still from 03:14 until the maintainer happens to look, with answers given meanwhile not carried out. When they do look, they have nothing to diagnose with, so the likely move is `engine resume` and the same fault again.
Outcome: changed — when the engine pauses itself it comments on the issue whose step faulted, naming the fault, where the workers' output is kept on the machine, and `engine resume`; the status line says the same (storyboard 2 and 13)

## 4.5 — user — minor
> NOTE: minor
> WHERE: Section 13 ("A paused engine moves nothing … no answer is carried out"), section 2 ("an answer written while no engine runs waits on the issue"), section 9
> NOTE-TEXT: When the engine is paused, off or not running, a correct `/answer` on the issue gets no visible response, and only `engine status` on the machine says an answer waits. A valid `change` answer also gets no acknowledgement on the issue even when the engine is running. Nothing in the question text warns of either.
> WHY: The maintainer answering from GitHub, away from the terminal, cannot tell a received answer from a lost one. They will answer again, act by hand, or assume the engine is broken. Before step 3 of the arrival, the answer waits until they know to type `engine once` again.
Outcome: changed — every answer the engine carries out gets one line of reply on the issue, and every question says that the answer is carried out when the engine next runs on the machine and that the engine replies when it has (storyboard 9, 11 and 13)

## 4.6 — user — minor
> NOTE: minor
> WHERE: Section 13 ("Stopping it, and switching it off"), section 6 ("the agent starts the engine again when it has exited")
> NOTE-TEXT: Under the loop there is no way shown to stop a running worker now. `engine pause` lets the running step finish, removing the grant is read only before the next step, and killing the engine makes the agent restart it and run the same step again. Ctrl-C works only when the terminal is the engine.
> WHY: A maintainer watching a worker go wrong, or eat into their own share of the account, must wait out the step or find the worker process by hand, in the section that promises a way to stop it.
Outcome: changed — `engine pause --now` kills the running worker; it is counted like a restart (no try used, the tokens counted) and the item stays at its checkpoint; no verb is added (storyboard 2 and 13)

## 4.7 — smallest — minor
> NOTE: minor
> WHERE: Storyboard section 3 (the item's own copy of the process data and briefs) and section 6 ("An item can wait longer than a release lasts")
> NOTE-TEXT: No goal asks for an item to finish on the process version it started with, yet the storyboard commits the engine to reading every version an item still waits on and keeping every version's example files as tests. Since nothing times out at Accept or on a hold, that set of versions has no upper bound. The smallest version stamps the checkpoint with a version and applies one rule: an item on an older version starts again at Build under the current data, as a `change` answer already does.
> WHY: The engine carries a reader for many versions from its first release. Dropping it loses only the finished steps of an item caught mid-route by a process change (their tokens are spent again and counted in the spend guard), plus the certainty that one item ran under one brief and model throughout.
Outcome: changed — an item no longer runs on its own copy of the process data and briefs; the checkpoint carries the version of the process it last ran under, and when that differs from the installed one a step that would start a worker starts again at Build under the current data, with no trip counted, while a step that is code only goes on from the checkpoint, whose shape only gains fields; the tier is still turned into a model at admit and kept on the checkpoint (storyboard 3, 4 and 6, who owns what)

## 4.8 — smallest — minor
> NOTE: minor
> WHERE: Storyboard section 2, `engine once` when an engine is already running ("handed to the running engine … it is next", "following here")
> NOTE-TEXT: Handing a named item to a running engine needs a request channel into that process, a jump in its queue order and a follow view, and no goal needs any of them. The arrival steps that use named items (2 and 4) run when no loop is up, and the measure only needs named items reported apart. The smallest version refuses with one line saying an engine is running.
> WHY: This is a priority control built at the command line while priority is a non-goal for this order. Dropping it loses the maintainer's way, once the loop is on, to put one item at the front or steer it to the engine before a v6 session claims it; the item waits its turn instead.
Outcome: changed — the hand-over to a running engine stays, written to the engine's folder as `engine pause` is, and the follow view is gone: the command prints one line and exits, and the item is watched with `engine status` or on the hub (storyboard 2)

## 4.9 — smallest — minor
> NOTE: minor
> WHERE: Storyboard section 6, "Who notices what" (the file touched every 30 seconds, the two-minute rule, the process-group kill)
> NOTE-TEXT: The goal names a reboot, resuming untold and a dead worker; it does not name a hung engine. The heartbeat file and the group kill are a second liveness contract between the plugin and cc-router's agent, on top of restart on exit, which already covers a crash. The hub already shows "no word from the engine since" for a step past its due time.
> WHY: One more file format and timing rule has to be fixed and tested on both sides before the first item. Dropping it loses automatic recovery from a hang: items wait until the maintainer sees the hub line and restarts the engine, but nothing is lost or left uncounted.
Outcome: declined — a hung engine under the unattended loop is work standing still with nobody asked, which the anti-goals name; the contract is the age of one file

## 4.10 — smallest — minor
> NOTE: minor
> WHERE: Storyboard section 2, `engine check` with no item (the breakdown of all 790 open issues)
> NOTE-TEXT: Goals and arrival need three things from this command: the per-item check, the list of items already granted to merge (read before the loop starts), and the line comparing with the v6 driver's own check. The counts of not granted, not shaped, medium or large and claimed by a session serve no goal, and sorting the open issues is a non-goal.
> WHY: It is a small census tool built inside the engine. Dropping the four counts loses the maintainer's view of where supply is stuck, which matters only if the loop runs short of twenty items in four weeks.
Outcome: declined — the maintainer decided on 2026-11-28, and again at 3.11, that a standing count shows how many open single issues the engine can take and why it refuses the rest; it is one label query

## 4.11 — smallest — minor
> NOTE: minor
> WHERE: Storyboard section 12 and section 17 steps 2 and 3, `engine once --unchecked`
> NOTE-TEXT: The flag exists for one arrival step, the first watched item before cc-router's agent writes the allowance file. Step 3 says it is then no longer needed, but nothing says it is removed. The smallest version drops it at step 3.
> WHY: Left in, the engine keeps a standing way to start workers without checking the reserve, which is the opposite of the reserve goal. Dropping it loses only the ability to run by hand while the agent is down or the allowance file is stale.
Outcome: changed — the part that brings the allowance file removes `--unchecked`; from then on a hand run with no fresh allowance file waits and says so (storyboard 12 and 17)

## 4.12 — ownership — serious
> NOTE: serious
> WHERE: Storyboard section 7 (what the review brief asks for) against section 8 (the six facts) and the hold table in section 11
> NOTE-TEXT: The reviewer is asked for the two judgments the model merge check used to make (does the change alter an instruction an agent follows, does it touch something sensitive) and for the "does what the issue asks and only that" line. No part owns what happens with the first two: the findings file routes only on inside/ship, none of the six facts reads them, and no hold row names them. The third is quoted only when something else has already held the item.
> WHY: A granted item whose reviewer says "this touches auth" or "this rewrites an agent's instructions" still lands on the six facts alone. The end-of-period guard ("which of those Review had not raised") then has no recorded place to read whether Review raised it.
Outcome: changed — as 4.2: the findings file owns the reviewer's two readings and its one line on whether the diff does what the issue asks, the Review event carries them, the acceptance question lists them, and the end-of-period comparison reads them from there (storyboard 7, 9 and 16, who owns what)

## 4.13 — ownership — serious
> NOTE: serious
> WHERE: Storyboard section 1 (the claude-tweaks project card's `guarded` list) and the "Who owns what" rows for the process data, the briefs and the project card
> NOTE-TEXT: The table gives the process data and briefs to "the plugin (shipped)", but the plugin's source sits in claude-tweaks, the repository the engine builds, and the guarded list does not cover it. The same is true of the engine's own code, including the facts step and the admin-rights check, and of the worker convention documents under `docs/workers/`. Nothing says whether a convention document is read from main or from the item's branch, as is said for the card.
> WHY: A granted small item can land a change to the review brief, a context ceiling or the code that decides holds, with nobody asked. That is the engine acting on what it does not own, and the path by which a brief gets cut without being scored on past items first.
Outcome: changed — the claude-tweaks project card guards the engine's own code, the process data, the briefs and the worker convention documents, so a change to any of them is held for the maintainer at Merge; a convention document is read from main at admit, like the card (storyboard 1 and 4, who owns what)

## 4.14 — ownership — minor
> NOTE: minor
> WHERE: Storyboard sections 1, 3, 8 and 9 (the card "the item was admitted with"), section 1 (`merge-sensitive-paths`), and section 17's last paragraph
> NOTE-TEXT: "Which paths are held for the maintainer" has three holders: the card on main now, the copy frozen at admit, and v6's `merge-sensitive-paths` list for the other lane. The frozen copy outlives any wait and is reused when a `change` answer builds a fresh branch from main days later. Which list applies to an item is settled by which lane wins the claim race.
> WHY: A path the maintainer adds to the card after an incident does not bind the up-to-five items already waiting. A path added to one list and not the other is held or not depending on which lane claimed first.
Outcome: changed — the facts step reads `guarded` and `screens` from the card on main at the moment it runs, not from the card the item was admitted with, so a path added later binds every item not yet merged; setup copies the card's whole guarded list into v6's `merge-sensitive-paths`, and `engine check` names any difference between the two lists (storyboard 1, 2 and 8, who owns what)

## 4.15 — ownership — minor
> NOTE: minor
> WHERE: Storyboard section 3 (the one-year claim) and the "Which lane builds an item" row
> NOTE-TEXT: The engine's claim lasts a year and its only releaser is the engine, at the item's last decision, working from a checkpoint that exists only on that machine. Nothing owns releasing a claim whose checkpoint is gone: a lost or replaced machine, a wiped engine folder, or a crash between `claim` and the first saved checkpoint. No command or hold covers it.
> WHY: The item stays claimed with `bot:in-progress`, v6 leaves it alone on every release, and no question is ever posted. It is parked for up to a year with nobody asked.
Outcome: changed — `engine status` lists every issue claimed under the engine's identity for which this machine has no checkpoint; naming it with `engine once` adopts it from Build under the same claim, and removing its grant ends it and releases the claim; nothing is released by itself (storyboard 2 and 3)

## 4.16 — ownership — minor
> NOTE: minor
> WHERE: Storyboard section 2 (`engine once` as the engine), section 6 ("Who notices what"), section 17 step 4, and the "Whether the engine is alive" row
> NOTE-TEXT: The table gives engine liveness and restart to cc-router's agent, but the agent acts only where its loop setting is on. In step 4, the first unattended work, the engine is a terminal `engine once` with that setting off. No part then owns noticing a hung engine, restarting it after it exits for a new plugin version, or keeping the list of named items it has not yet claimed.
> WHY: A plugin update or a hang partway through `engine once #a #b #c` ends the run with nobody told. The unclaimed items are forgotten, and a hung engine's worker runs on uncounted, the case the agent's process-group kill exists to prevent.
Outcome: changed — said plainly: in the hand-run stages nothing watches the engine; an engine started from a terminal finishes on the plugin version it started with and does not exit for a new one, the list of named items is saved in the engine's folder so the next `engine once` goes on with it, and `engine status` says since when an engine has been silent; the agent owns the engine's liveness from the loop on (storyboard 2, 6 and 17, who owns what)

## 4.17 — ownership — minor
> NOTE: minor
> WHERE: Storyboard section 2 (the quiet-floor lines, "Each of these is also an event"; `engine status` and `engine check`) against the rows for `events.jsonl` and the engine's GitHub credential
> NOTE-TEXT: The line "no engine is running on this machine · 1 answer waits" is said to be an event, but the only writer of events is the engine, which by definition is not running. `engine status` and `engine check` read issues and labels from GitHub while not being the engine process, yet the credential row says only the engine process reads the credential and the maintainer's login is never used by the engine.
> WHY: The hub cannot show that line from events alone. A builder must either let non-engine commands read the engine credential or use the maintainer's login, and either choice breaks a row of the ownership table.
Outcome: changed — "no engine is running" is not an event; the hub shows "no word from the engine since" from the events it has; the engine's credential is read by every `engine` command and never by a worker (storyboard 2, who owns what)

## 4.18 — token-cost — minor
> NOTE: minor
> WHERE: Storyboard section 4, "When a worker does not end well" (first row) and the brief's "write its card by turn 50"
> NOTE-TEXT: Leaving a card before a ceiling depends on the worker knowing its turn number and how full its context is, and nothing in the launch or the brief tells it either. A single Read of a large file is capped by nothing in the process data (`commandOutput` caps only commands), so the context ceiling is seen only after the turn that crossed it. A worker that ends that way without a card gets a second try from the same input.
> WHY: The second try repeats the same reads and ends the same way, so two full workers are paid for nothing before the hold. What the engine learned from the stream about what filled the context goes only into the maintainer's question, never into try two.
Outcome: changed — the worker writes its card as soon as it has made its first edit and keeps it up to date as it works, marked partial until it is done, and is not asked to count turns; a second try after a ceiling is handed the engine's own account of the first, taken from the stream (the files read with their sizes, and where it stopped), as a kind of material with a limit (storyboard 1 and 4)

## 4.19 — token-cost — minor
> NOTE: minor
> WHERE: The process data's worker limits (`turns`, `context`, `material`), the weights file, and the report in section 15
> NOTE-TEXT: Every limit in the process data bounds context that is read. By the storyboard's own weights and its example `implement` event, output and cache write come to about 70% of that worker's points and cache read to under 20%. Output, which follows the effort the tier resolver picks, has no limit but the turn count, and the report prints no split of points by kind.
> WHY: Once context per turn is cut, the remaining spend sits in the kinds no ceiling touches. The report cannot show which kind to go after next, or that a changed effort moved the cost; the split exists only as raw tokens on the hub's card.
Outcome: changed — the report prints the points of each worker step split by kind of token; no limit on output is added (storyboard 15)

## 4.20 — token-cost — minor
> NOTE: minor
> WHERE: Measure, guard "share of context tokens written again when they could have been read from cache"; the `worker` block of the `finished` event in section 4
> NOTE-TEXT: The event carries totals by kind and `firstTurn`, and the report says it works only from the event file. A re-written share cannot be worked out from totals: it needs the last turn's context size or a per-turn count, which only the on-disk tally sees. It is also unsaid whether a fresh worker writing the fixed load and brief again counts as "could have been read".
> WHY: The one guard that watches the token kind weighted about 50 times a cache read cannot be printed from the event line as drawn. That line is fixed first as an example file three parties test against, so the field is cheapest to add before then.
Outcome: changed — a worker's event gains one number, `rewritten`: the engine counts it turn by turn from the stream, as the cache-write tokens of a turn beyond what the context grew by since the turn before; a fresh worker's first turn counts nothing; the guard in the report and in the measure is that number over the context tokens (storyboard 4 and 15)

## 4.21 — token-cost — minor
> NOTE: minor
> WHERE: Section 8, the facts step ("the only place a guarded file or a screen path is decided") and the hold table's row "A screen path in the real diff"
> NOTE-TEXT: Code already lists the really changed files at commit in Build, yet a screen path in the real diff is acted on only at Merge. The fixed answer for that hold is `stop`.
> WHY: Every such item pays Test, an opus Review worker (up to two tries) and a CI run before a hold whose rule is to stop. In Dispatch, whose card has screen paths, that is worker spend with no merged item behind it.
Outcome: changed — code checks the really changed files against `screens` right after Build's commit and holds the item there, before Test, Review and CI are paid for; the facts step checks again; a guarded file is still decided at Merge only, where its question has the review to quote (storyboard 4, 8, 11 and 14)

## 4.22 — token-cost — minor
> NOTE: minor
> WHERE: Section 4, "What code does next": the trip back when a changed file falls under a convention the worker was not handed
> NOTE-TEXT: A miss costs a whole second Build worker and one of the item's two trips, to apply a document of at most 16,000 characters. The worker has Read and the card already maps paths to documents, but nothing gives the worker that map so it can read the document before it edits. The report shows no count of trips by reason.
> WHY: Wherever an issue's key files do not name every path the change touches, the item pays Build twice. Nobody can see from the report how often that is.
Outcome: changed — the worker's input holds the card's map of paths to convention documents, and the brief tells it to read the matching document before it edits a file under a mapped path; code still compares the changed files with the documents handed over or read, and the report shows trips back by reason (storyboard 4 and 15)

## 4.23 — token-cost — minor
> NOTE: minor
> WHERE: The `material` limits in the process data, against sections 7, 9 and 11
> NOTE-TEXT: The maintainer's note on a `change` answer and the note on a gap hold are handed to a Build worker, but `material` names no kind or limit for a note, and the shipped fit test counts only the listed kinds. For open findings over their 4,000 characters no rule is given, while the other four kinds each have one.
> WHY: A long note enters a worker unchecked and outside the sum the fit test proves. With findings over the limit, code must either cut them, so a worker is told less, or stall with no stated outcome.
Outcome: changed — the maintainer's note is a kind of material with a limit of 2,000 characters, counted in the fit test; a longer note gets one reply asking for a shorter one with the detail on the issue; open findings over their limit hold the item and are never cut (storyboard 1, 4, 9 and 11)

## 4.24 — introduction — serious
> NOTE: serious
> WHERE: Section 17 step 2 ("No other session notices anything except that a claimed item is left alone"), with section 3's claim and section 11 "Whose word counts"
> NOTE-TEXT: The side-by-side promise is shown for one v6 reader only, the queue pull. Nothing says what any other v6 session does when it meets what the engine newly leaves around: a one-year claim, an issue that is merged but still open and claimed, the `accept:pending` label, `item/N-R` branches, kept branches, and pull requests from an account it has never seen. A v6 session acts under the maintainer's login, so its merging or closing one of these counts as the maintainer's answer.
> WHY: While both lanes run, a v6 session's routine clean-up or merge could release a waiting item's claim, or answer a guarded-file hold with nobody asked. That is the anti-goal the hold exists to prevent.
Outcome: changed — the storyboard shows, for each thing the engine leaves, what a v6 session does on meeting it; three were read in v6's code (the queue pull leaves a claimed item alone, tidy keeps a live claim on an open issue and only lists it, reconcile releases a claim once its issue is closed), and the first part pins all of them with a test that runs v6's queue pull, tidy scan and reconcile against a repository holding each one; with 4.28 the engine holds no claim on a closed issue (storyboard 17)

## 4.25 — introduction — serious
> NOTE: serious
> WHERE: Section 17 steps 3 to 5, and the cast's row for cc-router's agent
> NOTE-TEXT: Every step after the first watched item waits on cc-router's agent doing new things: start the engine at login, restart it on a stale file, kill its process group, pick the account, write the allowance with the reserve, carry the event file, and bring the launcher. The frame names the agent in no goal and no non-goal, and Why now speaks only of the hub side's carrier. Nothing says who builds this, in which order, how it reaches the machine, or how the maintainer turns its setting on.
> WHY: If it does not arrive with this order, the introduction stops at step 2, with `--unchecked` runs spending the maintainer's own share. The loop never starts and the period of the measure never begins.
Outcome: changed — the frame gains a goal for what cc-router's agent does for the engine, with its parts filed in this order and left for its own repository; the arrival says which party's part each step needs, how the agent's part reaches the machine, and that the hand-run steps do not wait for it (the frame, storyboard 17)

## 4.26 — introduction — minor
> NOTE: minor
> WHERE: Section 17 step 5 and its closing paragraph ("its grant to merge then means that lane's merge check"), with `engine check` in section 2
> NOTE-TEXT: The reading of old grants happens once and covers only items that are small, ready and granted on that day. An item granted to merge earlier that becomes eligible later (shaped afterwards, or released by a session) is never read. From then on the same label means a different merge check depending on which lane wins the claim, which the maintainer cannot see when granting.
> WHY: A change can land on main on a grant given when the model check still stood, with only the six facts checked. That is a call made for the maintainer that is not listed.
Outcome: changed — the project card names the date from which a grant to merge counts for the engine; a grant put on before it is treated as a grant to build only, so the item is held at Merge with "merge it?"; the date is read from the issue's history, which the facts step already reads (storyboard 1, 8, 11 and 17)

## 4.27 — introduction — minor
> NOTE: minor
> WHERE: Section 17 closing paragraph ("whichever claims a small item first builds it") and section 16 "Not deleted"
> NOTE-TEXT: Nothing ever stops v6's session lane taking small items the engine would take: the claim race is the only rule, during the period and after `keep`. The engine works one item per repository at a time, so any v6 queue pull that runs meanwhile takes from the same list.
> WHY: The habit the engine is meant to replace has no end date. Small items keep going to the expensive lane whenever a v6 queue pull runs, unless the maintainer names them one by one.
Outcome: changed — on `keep`, v6's queue pull leaves small, ready items to the engine in a repository whose card says `engine: on`; during the period nothing in v6 changes and the race stays, so the two lanes are compared as they are (storyboard 16 and 17)

## 4.28 — introduction — minor
> NOTE: minor
> WHERE: Section 8 step 1 ("The pull request does not close the issue") and clean-up ("The claim stays"), with section 9
> NOTE-TEXT: From the first engine item on, a merged change no longer closes its issue: it stays open and claimed until the maintainer answers. The storyboard does not say what this does to anything that reads an open issue as unfinished work, starting with admit's own "no open blocker" test and the same test in v6.
> WHY: An item blocked by a merged but unanswered item would wait on the maintainer's answer in both lanes, though the code is on main. That slowdown arrives on day one and nothing announces it.
Outcome: changed — the pull request closes the issue when it merges, as a v6 merge does, and the engine releases its claim then; the acceptance question is asked on the closed issue under `accept:pending`, which v6 already reads apart from open or closed; a `change` answer claims the item and opens the issue again; so an item blocked by a merged item is free in both lanes (storyboard 3, 8, 9 and 11, who owns what)

## 4.29 — introduction — minor
> NOTE: minor
> WHERE: The cast ("A program in the plugin"), "The process, one data file shipped with the plugin", and section 16 "Deleted on keep"
> NOTE-TEXT: The engine and its process data ship inside the plugin, and the driver is deleted from the plugin on `keep`. The only user either piece names is one maintainer with two repositories, cc-router's agent and a hub. Nothing says what anyone else who installs the plugin sees of the engine, or loses with the driver.
> WHY: Someone outside the two repositories would get a command they cannot set up, lose the code-run lane with no route to the new one, and learn of both only from a release.
Outcome: changed — a non-goal is added: anyone but the maintainer running the engine; it ships with no skill, hook or help entry and does nothing in a repository without a project card or on a machine that has not opted in; the driver's deletion is announced in the release notes one release before it happens (the frame, storyboard 16)
