# Perspective notes — round 2
Status: done

## 2.1 — user — serious
> NOTE: serious
> WHERE: Section 8 facts step ("granted to merge"), section 11 hold table, section 13
> NOTE-TEXT: The facts step can find "granted to merge: no", because the label is read "now" and the maintainer may remove `auto:merge` mid-run or grant only `auto:build`. No row of the hold table and no sentence says what happens then. Section 13 covers only removing `auto:build`, and admission does not say whether a build-only grant is taken or refused.
> WHY: The maintainer's most natural way to say "build it, but let me look before it lands" has no shown outcome. It can end as the failure the problem names: a merge that stops with nobody asked.
Outcome: changed — admit needs only the grant to build; at Merge, an item not granted to merge is a hold like any other, asked as "merge it?" with the green pull request open, and it has its row in the table of holds (storyboard 3, 8 and 11)

## 2.2 — user — serious
> NOTE: serious
> WHERE: Sections 9 and 11, what happens after the maintainer answers
> NOTE-TEXT: Both stories end at the `decided` event. A held or Accept-pending item has given up its place, so other items have usually merged by the time the answer comes. Nothing says whether "/answer 1 merge it" lands on the old green run, runs CI again (against "one CI run per item"), or goes back to Build on a conflict and asks the same guarded-file question again; nor what the maintainer sees when a `take-out` revert no longer applies cleanly.
> WHY: The maintainer cannot tell what their answer will do. "Merge it" may become another round and another question, and "take it out" may not be possible a day later, which breaks "every hold is one question" at the moment they act on it.
Outcome: changed — every question says what each answer will do: `merge` brings the branch up to date, runs CI once more when main moved while the item waited, goes back to Build on a conflict, and does not ask the same question again unless the guarded part of the diff changed; a take-out that no longer reverts cleanly is reported on the issue as one new question; the goal on CI is reworded to once per pass through Merge (storyboard 9 and 11, the goals)

## 2.3 — user — minor
> NOTE: minor
> WHERE: Section 11, answering on the issue; section 2 `engine status` and `engine answer`
> NOTE-TEXT: An issue comment the engine cannot use (a typo, a number not offered, a missing note, an account without admin rights) is only said to be "ignored"; no reply to the maintainer is shown. The numbered answers also mean different things per hold (1 is "merge it" here, while the recommended answer elsewhere is "return to Shape" or "stop"), and `engine status` lists a hold without its options.
> WHY: With "nothing times out", a mistyped answer leaves the item parked while the maintainer believes they answered. A bare `engine answer N 1` typed from the status list can merge a guarded-file change, or close a pull request, when the maintainer meant the opposite.
Outcome: changed — answers are words that say their effect and mean the same on every question (`merge`, `change <note>`, `stop`, `accept`, `take-out`); the engine replies once on the issue to an answer it cannot use; `engine status` lists each waiting item's allowed answers (storyboard 2, 9 and 11)

## 2.4 — user — minor
> NOTE: minor
> WHERE: Sections 9 and 11, and section 17 step 4: how the maintainer learns a question exists
> NOTE-TEXT: Nothing says which account posts the question comment. The only GitHub identity in the storyboard is the maintainer's own login, and GitHub does not notify a person of their own comments. Once the engine runs unattended, a question then reaches the maintainer only when they open the hub or type `engine status`.
> WHY: A hold is asked on the record, but nobody is told. Items can sit "since yesterday" as #6990 does, and the issue carries comments in the maintainer's name that they did not write, next to the answers that must be theirs.
Outcome: changed — as 2.13: the engine posts under its own GitHub identity, so GitHub notifies the maintainer and no comment carries the maintainer's name that the maintainer did not write (storyboard 9 and 11)

## 2.5 — user — minor
> NOTE: minor
> WHERE: Section 2 `engine status`, section 10 hub card, sections 12 and 13
> NOTE-TEXT: The status listing has only "working" and "waiting for you". Three states have no line in the status example or on the hub card: an item waiting for tokens, the engine starting no worker because the allowance file is missing or stale, and a paused engine.
> WHY: A quiet floor looks the same whether there is nothing to do, the account is at the reserve, the agent has stopped writing the allowance file, or a pause was forgotten. The maintainer has to know to go and read the event file.
Outcome: changed — `engine status` and the hub show an item waiting for tokens, an engine starting nothing because the allowance file is missing or old, and a paused engine; a pause and a missing allowance are events (storyboard 2, 10, 12 and 13)

## 2.6 — user — minor
> NOTE: minor
> WHERE: Section 1 project card and weights file, section 14 `screens: yes`
> NOTE-TEXT: The card shows `care: standard` with no other value and no effect anywhere in the storyboard. It shows `screens: yes` with no place to name the screen paths that section 14's refusal depends on. The hand-written `weights.json` has no example, and nothing says what the engine does when it is missing or lacks the model a worker ran on.
> WHY: Setting up the second repository, the maintainer has to guess. A card can look valid while refusing every Dispatch item or none, and "how careful to be" from the goals becomes a field nobody can set with intent.
Outcome: changed — `care` leaves the project card and "how careful to be" leaves the goal until a second value has a stated effect; `screens` is a list of paths; the weights file is shown filled in, and with it missing, or lacking the model a worker would run on, no worker starts (the goals, storyboard 1, 12 and 14)

## 2.7 — smallest — minor
> NOTE: minor
> WHERE: Storyboard section 7, "In shadow, for the first twenty items only" (also the shadow row in section 10 and the shadow line in section 15)
> NOTE-TEXT: The guard "what Review missed that the old merge check would have stopped" is read once, at the end of the period, and the merged diffs stay on GitHub. The smallest version runs the old check over those at most twenty diffs at report time, and drops the in-engine shadow worker, the `shadow` event kind, the first-twenty counter and the hub row. Dropping them loses only the running "3 of 12" line mid-period and the per-item shadow row on the hub, which no goal asks for.
> WHY: The engine gains a third worker kind, an event kind and a hub row that live for twenty items and then have to be removed, and each item pays about a quarter more spend on the dearest model for a number nobody acts on until the period ends.
Outcome: changed — the old merge check is run once, at the end of the period, over the merged pull requests, and its result is read with the report; the shadow worker, the `shadow` event kind, the count of twenty and the hub row are gone (storyboard 7, 10 and 15, the measure)

## 2.8 — smallest — minor
> NOTE: minor
> WHERE: Storyboard section 2, `engine check` with no argument (the seven-line count of 790 open issues)
> NOTE-TEXT: No goal needs a census of the backlog, and sorting the open single issues is a non-goal. The goals need only `engine check` on one item (why it was refused) and, for the driver's deletion, one comparison against what the driver's own check admits, which is not among the seven lines shown. Dropping the census loses the "grant them to add supply" prompt and the forecast of guarded-file holds.
> WHY: The census becomes a second classifier to keep in step with admit, and lines such as "29 touch a guarded file" and "6 body over the size limit" cannot come from the one list call on labels the storyboard promises, so it grows into reading issue bodies.
Outcome: changed — the standing count the maintainer asked for stays, with only the lines the issue's labels answer; the guarded-file forecast and the body-size line are gone (both are per item, at `engine check #N`), and the count gains the comparison with what the driver's own check admits (storyboard 2 and 16)

## 2.9 — smallest — minor
> NOTE: minor
> WHERE: Storyboard section 12, "Expected" (the median of a step's past five events, else the `expect` value) and the `expect` fields in the process data
> NOTE-TEXT: The goal is only that a worker starts when the account has room above the reserve. The bar itself caps a whole item near a tenth of a point while the reserve is in whole points, so a plain "left is above reserve" check, or one fixed margin, meets it. That drops the per-step `expect` values, the per-repository median rule and its five-event switch-over, at the cost of dipping below the reserve by at most one step's spend.
> WHY: An estimator that reads its own event history is built and tested to settle a difference hundreds of times smaller than the margin it is compared against.
Outcome: changed — no estimate from past events: before a worker step the weekly room above the reserve must hold the most that step can cost, worked out from its turn and context ceilings and the weights; the `expect` values are gone (storyboard 1 and 12)

## 2.10 — smallest — minor
> NOTE: minor
> WHERE: Process data `itemCeiling`, the fourth row of the table in section 4, and the points-ceiling hold in section 11
> NOTE-TEXT: No goal asks for a points ceiling per item, and budgets are a named non-goal. An item's spend is already bounded by turns, context, tries and the round-trip limit. Dropping it loses a hard stop on the one dearest item, which the report's total-spend guard would still show.
> WHY: It adds a running points sum checked between steps, one more kind of hold and one more question for the maintainer, all for a limit the other ceilings already imply.
Outcome: changed — the item's points ceiling is gone; an item's spend is bounded by its steps' ceilings, tries and trips back, and the report shows the dearest item (storyboard 1, 4, 11 and 15)

## 2.11 — smallest — minor
> NOTE: minor
> WHERE: Project card key `care: standard` (sections 1 and 14), against the goal clause "how careful to be"
> NOTE-TEXT: Both cards carry `care: standard` and nothing in the storyboard reads it: no step, brief, tier or hold changes with its value. The smallest version drops the key until a second value exists with a stated effect, which loses nothing shown here. Otherwise the storyboard should show what a non-standard value changes.
> WHY: A setting with one value and no reader ships as part of a fixed card format, and its meaning gets invented later per repository, which is the sprawl the anti-goals name.
Outcome: changed — as 2.6: `care` leaves the project card and the goal (the goals, storyboard 1 and 14)

## 2.12 — ownership — serious
> NOTE: serious
> WHERE: Storyboard sections 8 and 9 (clean-up releases the claim, Accept waits), section 3 (what admit checks), and the "Which lane builds an item" row
> NOTE-TEXT: After clean-up the claim is released, but the issue stays open, small, ready and granted until the maintainer answers, possibly for days. The only thing marking it is `accept:pending`, which is not among the admit conditions and which v6's queue pull is never taught ("Nothing is added to v6"). The storyboard also never says whether a held item, which "gives up its place", keeps its claim.
> WHY: Between merge and the verdict nothing owns the item, so v6's lane or the engine's own admit can take an already-merged item and build it a second time. A held item has the same exposure if its claim lapses.
Outcome: changed — the engine keeps the claim from admit until the item's last decision (the verdict at Accept, a stop, or a return to Shape) and renews it daily, so a held item or one waiting at Accept is never unclaimed and its claim never reads as old (storyboard 3, 8, 9 and 11, who owns what)

## 2.13 — ownership — serious
> NOTE: serious
> WHERE: Section 11 ("Only a comment from an account with admin rights on the repository counts"), section 4 (the implement worker has Bash), and the "An answer" and "The issue's labels" rows
> NOTE-TEXT: The maintainer's ownership of answers and grants is proved only by which GitHub account wrote the comment or label. The storyboard does not say which account the engine posts, merges and closes under, or which credential a Bash-holding worker can reach. `engine answer` already writes "from the maintainer's own GitHub login" on the same machine.
> WHY: If the engine or a worker acts under that login, either can write `/answer 1` or set `auto:merge`, and the engine would record it as `by: maintainer`. That is the unlisted call made for the maintainer that the anti-goals forbid, and the one check on a guarded-file merge would not hold.
Outcome: changed — the engine acts on GitHub under its own identity, which has write but not admin rights; a worker is given no GitHub credential; an answer counts only from an account with admin rights, and a grant to merge counts only when the issue's history shows such an account set it (storyboard 4, 8 and 11, the cast, who owns what)

## 2.14 — ownership — serious
> NOTE: serious
> WHERE: Section 11 (answer 3 and the holds table: "return it to Shape"), section 9 (`take-out`), section 13 (stopped: "the branch kept"), and the "The issue's labels (shape, grant)" row
> NOTE-TEXT: Several outcomes return an item to Shape, but shape labels are written by the maintainer and no step is shown removing `ready` or changing the size. Nothing owns the kept branch, checkpoint or closed pull request of a stopped or returned item either.
> WHY: If nobody un-readies it, the item still passes every admit condition and the engine rebuilds what the maintainer just stopped. If the engine does it, the engine is writing a label the table says it does not own. A later admit also meets a leftover `item/7001` branch.
Outcome: changed — removing `ready` is a named effect of the maintainer's answer, carried out by the engine; every end without a merge posts one closing comment naming the kept branch and its last commit, removes the working copy and checkpoint and releases the claim; a later run of the same item starts a fresh numbered branch from main (storyboard 3, 9, 11 and 13, who owns what)

## 2.15 — ownership — serious
> NOTE: serious
> WHERE: Section 1 ("The card is itself guarded, so it changes only through a merge the maintainer was asked about"), the "The project card" row, and the non-goal that v6's session lane keeps building and merging
> NOTE-TEXT: Guarded files are decided only in the engine's facts step, but the engine is not the only writer of main. v6's session lane merges under its own model check and knows nothing of the card's `guarded` list. The card holds `engine: on`, the guarded list itself, and `tests.affected`, a command the engine's code runs.
> WHY: A merge from the other lane can change what the engine guards, or the command it runs, with no hold and no question. The "changed only through a held merge" ownership claim is false as written.
Outcome: changed — the project card and the settings file are listed in the repository's existing `merge-sensitive-paths` setting, which the merge check of v6's session lane already stops on, so neither lane merges a change to the card unasked; the ownership line says so and nothing in v6 changes (storyboard 1, who owns what)

## 2.16 — ownership — minor
> NOTE: minor
> WHERE: Sections 1 and 14 (project card fields `screens` and `care`), section 4 (convention chosen from the issue's key files), and the goal "a project card says... how careful to be; no rule for one repository lives in engine code"
> NOTE-TEXT: `screens: yes` names no paths, so nothing shown owns which files are screens. `care: standard` is read by no step, while tier, turns and tries sit in the process data. The screen refusal and the convention hand-out both rest on the issue's declared key files, which nothing checks against the real diff the way the guarded check is.
> WHY: Screen paths end up in engine code or nowhere, and `care` is either dead or a second owner of worker strictness. An item whose diff strays past its key files is built without the convention document, or merged touching a screen with no route for it.
Outcome: changed — `screens` is a list of paths, checked at admit against the issue's key files and at Merge against the real diff; after a commit, code compares the files really changed with the card's conventions and sends the item back once with a document its worker was not given; `care` is gone as 2.6 (storyboard 4, 8 and 14)

## 2.17 — ownership — minor
> NOTE: minor
> WHERE: Section 12 (`allowance.json` names account a1), section 4 (a worker is launched "bare... none of the session settings of the machine"), and the goal "the engine never spends the maintainer's own share"
> NOTE-TEXT: Nothing owns the choice of which account a worker's tokens are drawn from. The agent reports room for one named account, the engine stamps `account` on every event, and no part is shown binding a bare worker's credential to that account.
> WHY: If the worker runs under a different account than the one in the allowance file, the reserve check guards one account while another is spent. The event's account and points are then attributed wrongly on the hub and in the report.
Outcome: changed — cc-router's agent picks the account, starts the engine under it and writes the allowance file for that same account; the engine launches every worker under it and starts none when the file names another (storyboard 4 and 12, who owns what)

## 2.18 — token-cost — serious
> NOTE: serious
> WHERE: Storyboard section 4, "How a worker is launched", and the process data's `worker.start` and `material` limits
> NOTE-TEXT: The `start` ceiling is read from the context size of the worker's first turn, which holds the brief, card and material as well as the fixed load. The allowed material alone can exceed it: implement's limits sum to 52,000 characters and review's diff limit is 60,000 characters, roughly 13,000 to 15,000 tokens against a 12,000-token ceiling. Nothing says the engine separates fixed load from input, and with the example's own numbers item 7004 (a 16,000-character convention on a fixed load near 8,400) would already be over.
> WHY: Either allowed items are held as "a fault of the setup" after the first request is already paid for, or the ceiling is raised to fit the largest input and stops detecting growth in what the repository makes every worker load, which every turn of every worker then re-reads.
Outcome: changed — the start ceiling applies to the fixed load only, which the engine gets by taking the input it handed over from the size of the first turn; a test on the process data checks that the fixed load and the largest allowed input together leave half the context ceiling free (storyboard 1 and 4)

## 2.19 — token-cost — minor
> NOTE: minor
> WHERE: Storyboard section 4, the material limits and the ceiling row of "When a worker does not end well"; section 3, admit
> NOTE-TEXT: Only what code hands over and what Bash prints are capped; nothing is said about the size of Read, Grep and Glob results, and admit checks only the issue body. A worker's context therefore grows with the size of the files it opens, not the size of the change, and each file read is re-read on every later turn.
> WHY: A one-line fix in a very large file can hit the context ceiling after most of its tokens are spent, is not retried, and is held with "split it", which cannot help when the file, not the item, is what is large.
Outcome: changed — the brief tells a worker to read a large file in parts; a hold after a context ceiling names what filled the context, and recommends a split only when the change itself is large (storyboard 4 and 11)

## 2.20 — token-cost — minor
> NOTE: minor
> WHERE: Project card `conventions`, the `convention: 16000` limit, and the item 7004 example in section 4
> NOTE-TEXT: The limit reads as per document, and nothing bounds how many convention rows one item's key files can match, or says whether 16,000 is per document or in total. A document cut to the limit carries a line saying it was cut, and the worker has Read, so it can open the rest anyway.
> WHY: Every rule moved onto the card, as the anti-sprawl goal asks, adds up to about 4,000 tokens re-read on each turn of each matching worker. A cut document may be paid for twice, once cut and once whole.
Outcome: changed — the convention limit is one total per item; a document that fits is handed over whole and one that does not is handed over as its path with the part to read, never as a cut copy (storyboard 1 and 4)

## 2.21 — token-cost — minor
> NOTE: minor
> WHERE: Storyboard section 12, the allowance check; section 7, the shadow worker
> NOTE-TEXT: The check runs only before a worker starts, against the median of past steps, which by definition half of steps exceed. It compares against a five-hour figure although `expect` and the weights are stated in weekly points only. It does not say whether the shadow merge-check worker passes through it.
> WHY: A started worker can run up to the rest of the item ceiling (eight times `expect` in the example) on an allowance file up to ten minutes old. "Never spends the maintainer's own share" is then a tendency rather than a bound, most visibly in the five-hour window.
Outcome: changed — as 2.9 the weekly check is a bound and no longer a tendency; the five-hour window is checked plainly as above its reserve, because no five-hour weights have been measured; the two limits that remain are named: the allowance file may be ten minutes old and other sessions spend the same account (storyboard 12)

## 2.22 — token-cost — minor
> NOTE: minor
> WHERE: Storyboard section 6, restart and "Who notices what"; section 4, "Counting tokens"
> NOTE-TEXT: A restart re-runs the step from the start, never uses a try and never counts as a trip back, so repeated restarts on one step are bounded only by the item ceiling. When the agent replaces a hung or dead engine, nothing says the worker it started is killed; if that worker lives on, its further tokens are in no tally.
> WHY: An engine that hangs at the same point each time re-buys the same worker until 0.40 points are gone, and an orphaned worker's spend is missing from the event, the item card and the measure.
Outcome: changed — a second restart in the middle of the same step holds the item; before a step is run again the engine kills the worker its checkpoint names, and the agent kills the engine's whole process group when it replaces an engine (storyboard 6 and 11)

## 2.23 — token-cost — minor
> NOTE: minor
> WHERE: Process data `tier`, the `worker` block of the events (`model`, `effort`), and `care: standard` on the project card
> NOTE-TEXT: The events record a model and an effort, but the process data carries only a tier. Where a tier becomes a model, what sets effort, and what `care` changes in a worker are shown nowhere.
> WHY: Model and effort are the largest multipliers on a step's points after context. If they are set outside the data and the card, a step's cost can change with no line of the process or card changing, and the `expect` values and the measure shift unnoticed.
Outcome: changed — a step's tier is turned into a model and an effort by the plugin's one existing resolver when the item is admitted, pinned in the item's copy of the process and written in the `planned` event; the report says when the models changed within the period; `care` is gone as 2.6 (storyboard 1, 3 and 15)

## 2.24 — introduction — serious
> NOTE: serious
> WHERE: Storyboard sections 3, 8, 9 and 11 (the claim as the only thing separating the lanes), with "Nothing is added to v6"
> NOTE-TEXT: The claim is the one stated reason v6's queue pull leaves an engine item alone, and clean-up releases it at Merge. An item waiting at Accept is then open, still shaped and granted, unclaimed, and marked only with `accept:pending`, a label no v6 release knows. The storyboard also does not say whether a held item keeps its claim while "nothing times out", or what v6 does with a claim that is days old.
> WHY: During the side-by-side period a v6 session on any release can pull an already merged item and build it a second time, or take or reap a held item mid-question, so the switch breaks on the first unanswered Accept.
Outcome: changed — as 2.12: the claim is kept and renewed until the item's last decision, so no v6 session on any release pulls a merged item waiting at Accept or a held one (storyboard 8, 9 and 11)

## 2.25 — introduction — minor
> NOTE: minor
> WHERE: Section 17 steps 2 to 4, section 2 (`engine check`: "60 the engine would take now"), section 3 ("whichever claims first")
> NOTE-TEXT: The rollout goes straight from hand-named items with the maintainer watching to every small granted item in the repository, with no stage where only chosen items are fed to the unattended loop. Grants given before the engine existed, when a model merge check stood before the merge, are taken as consent to the five-facts merge. Which lane builds an item is a race the maintainer cannot steer.
> WHY: On the first day of step 4 the maintainer cannot keep an item for the session lane or let in a few at a time; the only controls are pausing the whole machine or stripping grants item by item.
Outcome: changed — a stage is added between the watched single item and the loop: `engine once` takes several named items and works them one after another unattended; when the loop is switched on, `engine check` lists the items that already carry a grant to merge, for the maintainer to read once (storyboard 2 and 17)

## 2.26 — introduction — minor
> NOTE: minor
> WHERE: Goal "Accept is the item's last question", sections 2 and 9 ("An item that is held, or waiting at Accept, gives up its place")
> NOTE-TEXT: Accept is a new duty per item for the maintainer, answered on the issue, and nothing limits how many merged items may wait there while the engine keeps admitting and merging. The storyboard does not say what `change` or `take-out` does once later items have landed on top.
> WHY: The first unattended day can end with a dozen merged, unanswered items, which turns the acceptance habit into clearing a queue, makes a late take-out a conflicting revert, and skews the "accepted without a change" guard.
Outcome: changed — the process data carries a limit on items waiting at Accept in one repository (five); at the limit the engine admits nothing more there and says so in `engine status`; what `change` and `take-out` do after later merges is as 2.2 (storyboard 1, 2 and 9)

## 2.27 — introduction — minor
> NOTE: minor
> WHERE: Section 17 step 4 ("The agent starts `engine run` at login"), the cast ("One runs per machine"), section 13
> NOTE-TEXT: A repository is switched on by its card on main, so every machine that runs the agent starts building from it at login; no machine opts in, and the only off switch for one repository is a guarded-file merge. It is unsaid whether "one item at a time in a repository" holds across machines, and a held item's answer is acted on only by the machine that has its checkpoint.
> WHY: A second machine starts work nobody asked of it and breaks the one-at-a-time non-goal, and an answered question sits untouched while the machine that owns it is closed.
Outcome: changed — a machine runs the engine only when the agent's setting on that machine says so, off by default; more than one machine running the engine is a non-goal of this order (storyboard 17, the cast, the non-goals)

## 2.28 — introduction — minor
> NOTE: minor
> WHERE: Measure ("first 20 engine-built items or four weeks"), section 15, section 17 steps 2, 5 and 6, section 16
> NOTE-TEXT: The period is not tied to a rollout step: it is unsaid whether the watched, hand-picked `--unchecked` runs of step 2 count toward the twenty, or whether the four weeks can run out before the unattended loop or Dispatch's card arrive. Only "keep" has a stated consequence; there is none for a report that misses the bar.
> WHY: The driver could be deleted on evidence from hand-picked items in one repository, and a missed bar leaves the engine, the driver and the session lane all installed with no stated way out, which is the "two code-run lanes forever" anti-goal.
Outcome: changed — the period counts from the first item the unattended loop takes; watched hand runs are reported apart and the report is split by repository; the period ends in one decision with three answers: keep (the driver is deleted), another period after a named change, or stop (the engine is switched off and the driver stays) (storyboard 15, 16 and 17, the measure)

## 2.29 — introduction — minor
> NOTE: minor
> WHERE: Section 2 ("What the maintainer can type"), section 1 (`weights.json`, `allowance.json`), section 17
> NOTE-TEXT: The storyboard types a bare `engine` and has cc-router's agent start it, but never shows how a program shipped inside the plugin becomes a shell command, or how the agent finds it after a plugin update. Nothing checks the setup itself: a hand-written weights file, a reserve in cc-router's settings, a first card on main. It is also unsaid what a plugin user without cc-router's agent gets beyond `--unchecked`.
> WHY: The first day starts with setup the design does not describe, a missing or stale weights file has no stated behaviour, and other plugin users receive an engine they can only run against their own share.
Outcome: changed — cc-router installs the `engine` command as a launcher that finds the installed plugin each time it is called, and the agent starts the engine through it; `engine status` opens with what is missing in the setup; without the agent the engine stays off and only an `--unchecked` hand run works (storyboard 2 and 17, who owns what)
