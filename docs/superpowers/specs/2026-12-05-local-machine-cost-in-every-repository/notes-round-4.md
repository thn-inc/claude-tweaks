# Perspective notes — round 4
Status: done

## 4.1 — user — serious
> NOTE: serious
> WHERE: Scene 3 "Slot" (a larger run waits for its lane), with Scene 7 steps 1 and 6 and Scene 8 "Many sessions, few slots"
> NOTE-TEXT: An agent whose foreground call waits in the subset or full lane is never told what to do about it. The waiting line names a pid and a duration but not "start this in the background", that advice lives only in a skill that arrives in release two and that a subagent never loads, and under the storyboard's own `2>&1 | tail -20` shape the line is not seen at all when the call times out.
> WHY: From the day a repository declares the key, a command that used to start at once can hang until the Bash call ends and then lose its place. The agent's natural reaction is to retype it in the foreground and queue from the back again, and the storyboard's own report shows full-lane waits of 96 s median and 480 s at the 90th percentile.
Outcome: changed — the wait line says what to do, the hook passes a foreground call's time limit, and the path ends its own wait 15 seconds before that limit with an answer that names the background start and closes the output; both lines and the two rules about how to type a test run ship in release one (storyboard Scene 2, Scene 3 Slot, Scene 7 step 1, Scene 8)

## 4.2 — user — minor
> NOTE: minor
> WHERE: Scene 3 "The whole suite" (the answer with exit 3) and the entry's "Nothing ran" line in Scene 2
> NOTE-TEXT: The only signals that nothing ran are an exit code and a few lines of text, and agents routinely type test commands with `| tail -3`, `| grep` or a redirect, which drop the exit code and can drop the "Nothing ran" line. The storyboard protects the runner's summary under `| tail -3` but says nothing about how an unstarted run reads through the same pipe.
> WHY: An agent, or a subagent asked only for pass or fail, can report an e2e run that never started as one with no failures.
Outcome: changed — every not-started answer goes to standard output and ends with a line that says nothing ran, so a `| tail` keeps it; that a `| grep` can drop it is stated among the limits (storyboard Scene 2, Scene 3, Scene 8)

## 4.3 — user — minor
> NOTE: minor
> WHERE: Scene 3, the three commands the whole-suite answer offers
> NOTE-TEXT: An agent mid-build with an unpushed change gets nothing usable from the three options. The CI verdict line does not say what happens when CI has no run for this change, and it starts the whole gate (types and unit on the full lane); `whole-suite` cannot start in a session that cannot ask; and "name the test files it can break" assumes the agent knows which e2e files a source change touches, which nothing tells it in a repository without a `picksFiles` command.
> WHY: The agent either guesses files, or runs the gate and spends more machine time than the e2e run it was steered away from, which is the opposite of what the answer is for.
Outcome: changed — the answer says CI's verdict exists once the change is pushed and that the gate command also runs the repository's other checks; naming the test files stays the way to check a change before that (storyboard Scene 3 The whole suite)

## 4.4 — user — minor
> NOTE: minor
> WHERE: Scene 6, the two session-start lines; Scene 5, the "test runs not routed" closing line
> NOTE-TEXT: The person has no way to say no. A maintainer who does not want the key in a repository, or whose `test*` package script is not a test run, gets the not-routed line at the start of every session for as long as agents type that spelling, and the only advice offered ("add the spelling to testRuns.commands", "init proposes the declaration") is the thing they declined. The closing line also lacks the "do not do it yourself" that the session-start lines carry.
> WHY: With 20-24 sessions a day the same notice is relayed 20 or more times, unattended sessions relay it to nobody, and an agent in an auto run may read the closing line as an instruction and edit the declaration itself.
Outcome: changed — declining init's proposal writes `"testRuns": false`, which ends routing, noticing and the not-routed lines in that repository; a spelling that is no test run goes under `testRuns.ignore`; the closing line says it is for the maintainer and not to edit the declaration in the run (storyboard Scene 1, Scene 2, Scene 5, Scene 6; Frame, Goals)

## 4.5 — user — minor
> NOTE: minor
> WHERE: Scene 5, the budget line and its OVER flag; Scene 7 step 5 (the ceiling suggested at the 90th percentile)
> NOTE-TEXT: The OVER line gives the maintainer nothing to do. The run it names "so the maintainer sees what to narrow" was chosen by an agent in a run that has already closed, and a ceiling set at the 90th percentile flags about one run in ten by construction.
> WHY: A flag that fires regularly with no next step gets ignored, so the budget goal ends up recording cost without anyone acting on it.
Outcome: changed — the readout prints, for the 90th percentile and for the largest run, how many of the window's pipeline runs each would have flagged, and says the suggested 90th percentile flags about one run in ten (storyboard Scene 7 step 5)

## 4.6 — user — minor
> NOTE: minor
> WHERE: Scene 1, the init proposal (`workerEnv VITEST_MAX_FORKS`, and the optional `via` and `picksFiles` fields)
> NOTE-TEXT: The proposal promises "bounded and recorded", but the maintainer must know things it does not tell them. `VITEST_MAX_FORKS` only bounds a vitest that runs the forks pool; a jest or pytest repository needs a hand-written `via`; and the storyboard does not say whether init works any of this out. Nothing in any report shows whether the bound actually reached the runner.
> WHY: A repository can accept the proposal, believe its test runs are bounded, and keep running unbounded workers with no signal that anything is off.
Outcome: changed — init fills `workerEnv` or `via` from a table of runners the plugin knows and says so when it knows none; the cost line carries the bound, and the report lists commands whose runs used more cores than their bound (storyboard Scene 1, Scene 3 Record, Scene 6)

## 4.7 — smallest — minor
> NOTE: minor
> WHERE: Storyboard Scene 2, the refusal for a scratch script that starts tests, with `CT_TEST_RUN_DIRECT=1` and the bypass lines
> NOTE-TEXT: The smallest version refuses only the wrapper shapes (`timeout`, `bash -c`, `env`, `xargs`), which the hook can see in the typed line, and drops reading scripts outside the checkout. The script check is porous by the storyboard's own account: a script inside the checkout or one it cannot read passes. Yet it brings a file read and text scan on every `node /tmp/x.js` call, and is the main stated source of the stale `-b` line that the newest-build fallback exists for.
> WHY: Dropping it loses the slot and the cost record for scratch scripts that loop over test runs, and the frame gives no figure for how much of the load those are. Keeping it adds a refusal that can be wrong, where a script merely contains the declared words, and those refusals and bypasses are the turns the third cross-check counts against the design.
Outcome: declined — decided in rounds 1 to 3: a scratch script that loops over test runs is the measured top offender, and the one-variable way out covers a wrong refusal

## 4.8 — smallest — minor
> NOTE: minor
> WHERE: Storyboard Scene 3, Classify, the slow-file rule (median of the last five one-file runs over 30 seconds moves the file to the subset lane)
> NOTE-TEXT: No goal asks for this rule. The non-goal says this order adds one rule to the quick lane, and Scene 3 calls the 20-second start "the one rule this order adds", yet this is a second one. The 20-second start already bounds a quick run's wait, so the smallest version drops the slow-file rule and the cost-log read it needs on every run that names a file.
> WHY: Dropping it means a slow file named alone can hold a quick slot, so more quick runs wait the full 20 seconds and start without a slot. Keeping it means the order changes quick-lane behaviour beyond what the frame says, and puts a log read on the path of the shortest runs.
Outcome: changed — the rule stays, because the anti-goal covers only test files that each run quickly; the storyboard now says it is part of this order's classifier, which asks for the subset lane, and not a rule of the quick lane (storyboard Scene 3 Classify)

## 4.9 — smallest — minor
> NOTE: minor
> WHERE: Storyboard Scene 3, Classify, the bare-word rule ("part of a test file's path") and the option-value rule
> NOTE-TEXT: The smallest classifier counts only arguments that are existing files or directories and sends everything else to the subset lane, which the storyboard already gives as the safe default. Reading a bare word as a path part is vitest and jest behaviour built into a path meant for any runner, and claude-tweaks, one of the two measured repositories, uses `node --test`. No goal needs it.
> WHY: Dropping it means `npx vitest run total` takes the subset lane and gets the one-line reason, which already tells the agent to name the file. Keeping it means every runner's bare words are read by two runners' rules, and the option-value guesswork has to be built and tested for a gain the measure does not depend on.
Outcome: declined — decided in round 3: without the bare-word reading the normal vitest and jest way of naming one test leaves the quick lane (note 2.1); where a runner reads the word differently, the only effect is the lane

## 4.10 — smallest — minor
> NOTE: minor
> WHERE: Storyboard Scenes 5 and 6, the not-routed count on three surfaces (run-close line, sweep line, daily session-start line)
> NOTE-TEXT: The goals name the closing line of a pipeline run and init's proposal as where a missing key is said; the session-start line for unrouted calls is a third surface no goal asks for. It ships in release one, in every repository with a verify declaration, and every session relays it for as long as any unrouted call is in the last 14 days.
> WHY: Dropping it means unrouted calls outside any pipeline run, in a repository nobody sweeps, are seen only when init next runs. Keeping it means that with 20 or more sessions a day the maintainer gets the same line relayed by each one, which is a turn cost the cross-checks do not count.
Outcome: changed — the session-start line stays, because it is the only notice for work outside pipeline runs (note 3.29); it now ends when the repository declares the spelling, ignores it or declines, as 4.4 (storyboard Scene 6, Scene 1)

## 4.11 — smallest — minor
> NOTE: minor
> WHERE: Storyboard Scene 3, the `whole-suite` second entry, and Scene 7 step 1, which ships both entries in release one
> NOTE-TEXT: The goal says only that the user can still ask for the whole suite by name, and that the gate already keeps such suites off the machine for its own checks. The storyboard does not say why the gate's existing by-name request cannot be the one way, so the second user-level entry, its own permission identity and its lifecycle are unjustified as written. It also ships a release before the answer that points to it.
> WHY: If the gate's route would do, the order carries a second entry to write, replace, register and explain for no goal. If it would not, the storyboard should say what the gate's route cannot run, because that is the entry's whole reason to exist.
Outcome: changed — the storyboard says why the gate's `--local` is not used (it runs every gate check, skips CI for every suite, and needs no prompt), and the `whole-suite` entry arrives in release two with the answer (storyboard Scene 3 The whole suite, Scene 7 steps 1 and 6)

## 4.12 — smallest — minor
> NOTE: minor
> WHERE: Storyboard Scene 6, "Where the script cannot reach GitHub on its own, it writes each issue's text to a file ... and the model files those files unchanged"
> NOTE-TEXT: The storyboard says the sweep can only run on the developer machine, where the cost log is, and shows no such machine on which the script cannot reach GitHub. The smallest version has the script file issues itself or report that it could not.
> WHY: Dropping it means a sweep on a machine without GitHub access files nothing and says so. Keeping it adds a second filing route through the model, and the storyboard does not say how that route finds the open issues it must not duplicate.
Outcome: changed — the filing route through the model is removed: where the script cannot reach GitHub it files nothing, says so in its first line and records no result, so the session-start line keeps showing (storyboard Scene 6)

## 4.13 — ownership — serious
> NOTE: serious
> WHERE: Scene 2, "The entry reads the declaration of the checkout the call starts in", against the hook's own read of the declaration
> NOTE-TEXT: Two parts decide whether a command is a declared test command, from two different files: the hook reads the session checkout's declaration and rewrites the call, then the entry reads the declaration of the checkout the line changed into. When they disagree the entry starts nothing, and no part owns getting the run started as typed. The hook's own log lines carry the session's checkout while the path's lines carry the call's checkout, so the same call is attributed two ways.
> WHY: A test run in another repository or an older worktree, which would have run before the plugin touched it, ends in "Nothing ran" with no command offered. That reduces an agent's work, which the anti-goals forbid, and the timing derivation misses unrouted calls logged under the session's checkout.
Outcome: changed — the declaration that counts is that of the checkout the command runs in; the hook works it out from the literal `cd`s before the command and leaves the call as typed when it cannot tell; the entry's own check is the permission safeguard, and hook and path lines carry the same checkout (storyboard Scene 2, Scene 3 Record)

## 4.14 — ownership — serious
> NOTE: serious
> WHERE: Scene 3, Slot ("Lanes and slots belong to the machine" and "a run takes a slot under its own repository's count"); the goal of answering what a slot is keyed by
> NOTE-TEXT: The slots are owned by the machine, but each repository decides for itself how many of them exist. No part owns the machine-wide number of concurrent runs per lane, so it is whatever the highest-declaring repository says.
> WHY: One repository that declares more slots raises the load for every repository on the machine. A repository at the default of one waits behind slots that another repository treats as free, so the bound the order exists to give is not set by anyone.
Outcome: accepted-risk — a lane lets through as many runs at once as the highest count any repository on the machine declares, and nothing in this order sets one number for the machine; a machine-wide count could cap a repository's work and stays outside this order, as decided in round 3 (note 3.16); stated among the limits (storyboard Scene 8)

## 4.15 — ownership — minor
> NOTE: minor
> WHERE: Scene 7 step 2, "stands down only when it does" and "So every call has exactly one guard"; the goal's 14-day deletion condition
> NOTE-TEXT: The repository hook stands down only for calls the plugin's hook routes. Calls the plugin's hook refuses, lets through under `CT_TEST_RUN_DIRECT=1`, or leaves unrouted for lack of permission still have both guards acting. The storyboard does not say whether those count as the repository hook "having to act".
> WHY: In claude-tweaks a refused call gets two refusals, and the repository hook can refuse the bypass that the plugin calls the one way out. The note that gates deletion may never stay empty for 14 days in the busiest repository.
Outcome: changed — the repository hook stands down whenever the plugin's hook handles the call (routes it, refuses it, or passes a logged bypass) and acts only on a call the plugin's hook leaves alone; its note lists those calls only (storyboard Scene 7 step 2; Frame, Goals)

## 4.16 — ownership — minor
> NOTE: minor
> WHERE: Scene 2, "A session that could not run the routed call is not routed"; Scene 3, `whole-suite` ("a session that cannot ask cannot start it")
> NOTE-TEXT: The hook predicts a permission verdict the harness owns, from two settings files and the permission mode; the storyboard names no other source of that verdict. The decision "the user asked for the whole suite" is handed entirely to the harness prompt, and in a session mode that approves without asking nothing owns it, while the answer prints the exact command to the agent.
> WHY: A wrong prediction either routes a call the harness then denies in an unattended session, or leaves routable runs unmeasured. Whole-suite runs of CI-covered suites, which the measure counts on no longer starting, start whenever no prompt stands in the way.
Outcome: changed — the hook reads three settings files, guesses toward not routing, and the limits say so; in a session whose permission mode approves commands without asking, the hook refuses the agent's `whole-suite` call and names the user's own `!` command (storyboard Scene 2, Scene 3 The whole suite, Scene 8)

## 4.17 — ownership — minor
> NOTE: minor
> WHERE: Non-goal on the quick lane and wait log (the order "builds on them" from another record); Scene 3 Classify, Slot and `waitedMs`; Scene 6, "Each figure has one source"
> NOTE-TEXT: The storyboard does not say whether the classification table, the slow-file demotion and the quick lane's lock belong to this order's path or to the record that brings the quick lane. A wait is written twice, as `waitedMs` in the cost log and in the other record's wait log. No part is named as the writer of "started without a slot", and "ended while waiting" is inferred from a missing entry.
> WHY: Two definitions of a quick run can ship. The wait and turn figures that check the anti-goal and feed the measure's cross-checks rest on a log this order does not own and on events nobody is assigned to record.
Outcome: changed — the classifier, slow-file reading included, is this order's; the lanes, their locks and counts and the wait log belong to the existing slot code and to #5761; the cost line carries no wait, and the path writes `unslotted` and `left` lines to the wait log through #5761's writer (storyboard Scene 3 Classify, Slot and Record, Scene 6; Frame, Non-goals)

## 4.18 — ownership — minor
> NOTE: minor
> WHERE: Goal "approving the order is the maintainer's acceptance of both there"; Scene 7 steps 3 and 7 ("the part applies exactly that", "dispatch's part states what dispatch declares")
> NOTE-TEXT: The maintainer's acceptance for dispatch and terminal-config is given at order approval, but neither the frame nor the storyboard shows the content of those declarations: commands, files, `workerEnv`, and whether dispatch declares `localRuns: on-request`. The part's builder therefore decides the content after acceptance was already given, and asks nothing again.
> WHY: A declaration the maintainer never saw lands in two other repositories as accepted. Whether the whole-suite answer can move the measure in dispatch at all depends on a value nobody has decided yet.
Outcome: changed — each of the two parts carries the declaration text itself (the `testRuns` object, the rule, and the repository's `localRuns`), so approving the order accepts content the maintainer has seen (storyboard Scene 7 step 3; Frame, Goals)

## 4.19 — token-cost — serious
> NOTE: serious
> WHERE: Scene 3 "Slot" (a larger run waits for its lane; "a call that ends while it waits loses its place"), Scene 7 steps 1 and 6, Scene 8 "Many sessions, few slots"
> NOTE-TEXT: A foreground call that times out while queued returns nothing but the waiting line, loses its place, and nothing bounds how often the agent retries it. The only remedy (start it in the background) is skill text that ships in release two, so the whole first window runs without it, and an agent that never loaded a skill never gets it. The waiting line itself does not tell the agent what to do.
> WHY: Each ended wait is a full model turn that buys no test result, and the retry starts at the back of the queue. At 20 or more sessions the design moves CPU waste into repeated context replays that grow with session count; it counts them but does not cap them.
Outcome: changed — as 4.1: a foreground wait ends with an answer before the call's time limit, so an ended wait costs one turn and names the background start (storyboard Scene 3 Slot, Scene 7 step 1)

## 4.20 — token-cost — minor
> NOTE: minor
> WHERE: Scene 7 step 6 (the rule lives in the build and test skills; "repository documents that tell agents to type the bare runner are not rewritten"), Scene 2 refusals, Scene 3 whole-suite answer
> NOTE-TEXT: For an agent without the skills loaded, the refusal, the subset-lane line and the whole-suite answer are the only teaching, and each one costs a turn. A fresh subagent carries nothing over from the last one. The repository's always-loaded documents keep telling every agent to type the command that is then answered and not run.
> WHY: The turn cost of refusals and answers does not fall as agents learn; it recurs once per fresh agent, so it grows with the number of dispatches. The frame does not say whether the rule is also restated in each subagent brief, which would be a per-dispatch prompt cost of its own.
Outcome: changed — as 4.26: the path's lines before a run reach an agent that loaded no skill and cost no turn, and init proposes one line for the always-loaded agent instructions; refusals and answers stay counted (storyboard Scene 3, Scene 7 step 6)

## 4.21 — token-cost — minor
> NOTE: minor
> WHERE: Scene 7 step 6 ("start a run of five or more test files in the background"), Scene 3 classify table
> NOTE-TEXT: The agent cannot see the file count the rule turns on: `npx vitest run src/checkout/` or `npx vitest run total` names 1 or 212 files, and only the path knows which. An option-value shape such as `-t "adds tax"` lands in the subset lane, and the agent learns that only from the line printed when the call returns.
> WHY: To follow the rule the agent either spends an extra listing call before each run, or guesses and pays a foreground wait and a second turn when it guessed wrong.
Outcome: changed — the background rule turns on what the agent typed: start in the background any run that does not name one to four test files by path (storyboard Scene 7 step 1)

## 4.22 — token-cost — minor
> NOTE: minor
> WHERE: Measure, cross-check "the number of test runs per pipeline run"; Scene 7 step 6 "run the narrowest test that can fail"
> NOTE-TEXT: The rule trades core-seconds for more runs, and each run is a model turn that replays the session context and adds the runner's output to it. The cross-check counts runs but states no line at which more runs cancel the saved CPU, and no figure anywhere prices a turn in tokens.
> WHY: The measure can read as a win while the token spend per pipeline run rises, and the readout gives the maintainer no way to see it.
Outcome: changed — the final readout prints test runs per pipeline run beside core-seconds for both windows, and the limits say a turn is not priced in tokens (storyboard Scene 7 step 7, Scene 8)

## 4.23 — token-cost — minor
> NOTE: minor
> WHERE: Scene 6 "What makes it recur" (both session-start lines, "every session, attended or not", "Relay this once")
> NOTE-TEXT: The line is injected, and a relay is written, in every session for as long as the condition holds. That is until a person runs the sweep, or indefinitely in a repository whose maintainer declined the `testRuns` key, since the not-routed line has no quiet state. Unattended sessions are told to relay to a user who is not there and may not act on it.
> WHY: The cost per session is small, but it scales with session count (20-24 at once, plus unattended runs) and has no end date or off switch. Sessions that cannot change anything still pay it.
Outcome: changed — as 4.4: the not-routed line has an end (declare, ignore or decline); the over-thresholds line already goes quiet after a sweep (storyboard Scene 6, Scene 1)

## 4.24 — token-cost — minor
> NOTE: minor
> WHERE: Scene 6, first paragraph ("Where the script cannot reach GitHub on its own... the model files those files unchanged")
> NOTE-TEXT: In the fallback the model must read each issue file and emit its text again as a tool argument, once per finding. The storyboard does not say who then reads the open `by:test-health` issues for the duplicate check. If the model lists them, their bodies enter its context.
> WHY: The "model reads three lines" bound holds only on the direct path. The fallback's cost grows with findings and open issues, limited only by `health-open-cap`, and the unstated read could be the largest single load in the sweep.
Outcome: changed — as 4.12: the filing route through the model is removed (storyboard Scene 6)

## 4.25 — introduction — serious
> NOTE: serious
> WHERE: Scene 7, steps 1 to 6 (release one routes and queues; release two brings the skill rule), with Scene 3 "Slot" and Scene 8 "Many sessions, few slots"
> NOTE-TEXT: Routing and queueing start in release one, but the advice that makes queueing bearable (start a run of five or more files in the background, do not wrap in `timeout`) only reaches agents in release two, at least 14 days later. The waiting line an agent sees in between names the holder's pid and says nothing about what to do.
> WHY: For the whole first window, agents in dispatch and terminal-config meet a new machine-wide queue in the foreground, their calls end while waiting and lose their place, and they retry. That costs turns on day one and inflates the baseline's "calls that ended while waiting" count.
Outcome: changed — the two rules about how to type a test run (background, on its own) and the wait lines ship in release one; release two keeps the inner-loop rule and the answer (storyboard Scene 7 steps 1 and 6, Scene 3 Slot)

## 4.26 — introduction — serious
> NOTE: serious
> WHERE: Goal "The build and test skills state the inner-loop rule"; Scene 7 step 6, including "Repository documents that tell agents to type the bare runner are not rewritten"; Scene 2 "An agent that never loaded a skill"
> NOTE-TEXT: The inner-loop rule reaches only agents that load the build or test skill, yet the storyboard itself says narrow-prompt subagents never load a skill. Always-loaded repository documents that say to type the bare runner stay as they are. A bare whole-suite run of a suite CI does not cover runs silently on the full lane with no hint toward a narrower run.
> WHY: The agents typing most inner-loop test commands may never see the rule the measure is meant to test. The second window could then show no change because the rule was not delivered, and the readout cannot tell that apart from the rule not working.
Outcome: changed — from release two the path prints one hint line before a typed whole-suite run, and init proposes one line stating the rule for the repository's agent instructions; accepting release two includes that line in claude-tweaks and dispatch (storyboard Scene 3 The whole suite, Scene 7 step 6; Frame, Goals)

## 4.27 — introduction — minor
> NOTE: minor
> WHERE: Scene 7 step 2 (the claude-tweaks repository hook stands down "only when" the plugin build routes the call; deleted after its note is empty for 14 days)
> NOTE-TEXT: The stand-down is defined for routed calls only. For a call the plugin's hook refuses (inside `timeout`, a scratch script), notices as undeclared, or leaves unrouted for lack of the permission rule, the repository hook still acts and records that it did.
> WHY: "Every call has exactly one guard" does not hold for refused calls, where the agent can get two refusals with two different suggested commands. The note may never stay empty for 14 days, so the deletion condition may never be met.
Outcome: changed — as 4.15 (storyboard Scene 7 step 2; Frame, Goals)

## 4.28 — introduction — minor
> NOTE: minor
> WHERE: Measure and Scene 7 steps 4 and 7 ("live in both repositories"); Scene 3 cost-log line
> NOTE-TEXT: Release two is a user-level plugin build that each session picks up when it starts, so "live in a repository" has no defined day. The cost line shown carries no build, and the readout counts only runs with no routed run at all.
> WHY: Long-lived sessions still on release one are routed but have neither the rule nor the whole-suite answer. Their runs land in the second window looking like release-two runs and dilute the comparison unseen.
Outcome: changed — the cost line and the run totals carry the build; the second window starts at the first pipeline run on a release-two build in both repositories, and a run counts in it only when all its test runs went through such a build (storyboard Scene 3 Record, Scene 5, Scene 7 step 7; Frame, Measure)

## 4.29 — introduction — minor
> NOTE: minor
> WHERE: Scene 2 "A test run nobody declared is noticed"; Scene 5 third budget line; Scene 6 not-routed session-start line
> NOTE-TEXT: From release one, every plugin user with a verify declaration gets a cost-log folder in their git directory, a closing line on each pipeline run, and a session-start line in every session, for as long as test-like calls were seen. No way to decline is described, short of declaring the key.
> WHY: A user or repository that chooses not to adopt `testRuns` is told so at every session start indefinitely. With many sessions a day, the announcement becomes noise that people learn to ignore.
Outcome: changed — as 4.4: a repository can decline, which ends the notices; the gate's cost figures stay (storyboard Scene 1, Scene 5, Scene 6)

## 4.30 — introduction — minor
> NOTE: minor
> WHERE: Non-goal "The quick lane and the wait log (#5761). This order builds on them"; Scene 7 step 1
> NOTE-TEXT: The arrival sequence does not say that #5761 must be live before routing is turned on in any repository, although the quick lane and the wait log both come from it.
> WHY: If a repository declares `testRuns` before the quick lane exists, one-file runs that started instantly the day before queue behind long runs. That breaks the short-run anti-goal on the first day, with no wait log to show it.
Outcome: changed — release one is blocked by #5761 (storyboard Scene 7 step 1)
