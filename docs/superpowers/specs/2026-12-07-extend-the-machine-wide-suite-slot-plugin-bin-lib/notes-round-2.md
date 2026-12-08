# Perspective notes — round 2
Status: done

## 2.1 — user — serious
> NOTE: serious
> WHERE: Scene 5 ("The come-back rules of Scene 4 apply to this wait too") against the frame goal that `concurrency.suiteSlots` "still holds for suites that share a database or ports"
> NOTE-TEXT: Scene 4's rules start a run on its third asking or at 10 minutes "with room or not". Applied to the repository's own limit, a second suite starts while pid 4411 still holds the shared database. The frame says today's full lane has a p90 wait of 16 minutes, so the 10-minute bound will be reached in ordinary use. No line is shown telling the agent its run started while the limit was held.
> WHY: The agent gets test failures caused by a database or port collision and reads them as failures of its own change. It then spends turns debugging code that is fine, and the suite that held the limit can fail too.
Outcome: changed — a repository's own limit is never passed. The hook waits for it at most 4 minutes; if it is still held, the hook refuses the call, names the holder and tells the caller to ask again, and nothing runs. The rule that starts a run with room or not applies to the machine lane only (storyboard round 3, Scene 5; Frame goal 8)

## 2.2 — user — serious
> NOTE: serious
> WHERE: Scene 3, nomination by call length and the three measuring runs; frame anti-goal "A call that is not a heavy run gets no slower"
> NOTE-TEXT: Any call of 5 seconds or more is nominated, then goes through the lane at weight 1 for three measuring runs, and again every 7 days. On a holding, congested machine, calls that only wait (`gh pr checks --watch`, a sleep, Scene 6's own `wait-for.js lane --max-seconds 150`) therefore queue behind test runs and can be sent back with exit 75. The storyboard also does not say whether `gh pr checks 6801 --watch` and `gh pr checks 6802 --watch` are one command or two, so the user cannot tell how often this repeats.
> WHY: An agent watching CI or waiting for the lane to clear is itself held by the lane, exactly when the machine is busiest. It loses turns to come-backs for a call that uses no CPU, which the frame says must not happen.
Outcome: changed — a command being measured never waits: it runs as typed with a watcher beside it, and only a command already measured as heavy goes through the lane. A command's name is its words with numbers left out and file paths replaced by one marker, so `gh pr checks 6801 --watch` and `gh pr checks 6802 --watch` are one command (storyboard round 3, Scene 3; Frame anti-goal 2)

## 2.3 — user — minor
> NOTE: minor
> WHERE: Scene 4, the come-back line "type it again in this folder with a time limit of 6 min or more", the background-call sentence in Scene 3, and the premise "Where it is not, the lane assumes 2 minutes"
> NOTE-TEXT: The message assumes the caller can raise its time limit and that the lane will see the new one. Nothing is shown for a run whose needed limit is above what the caller's tool allows, for a background call with no limit that is still stopped at 4 minutes with "Nothing ran", or for a session where the hook cannot read the limit and retyping changes nothing. "In this folder" is also unclear for an agent whose calls begin with `cd apps/web &&`, as Scene 2's does.
> WHY: In those cases the agent follows the instruction, gets the same answer twice, and the run then starts without room. That is two wasted turns per heavy run with no holding, short of the frame's "an answer the caller can act on".
Outcome: changed — the lane sends no caller away and prints no line asking for a longer time limit; a background call waits the same 4 minutes at most before it starts (storyboard round 3, Scenes 2 and 4)

## 2.4 — user — minor
> NOTE: minor
> WHERE: Scene 2 ("a run of a few test files weighs 1 and fits early") against Scene 3's weights table, and "the 20-second rule for small test runs" under what is gone
> NOTE-TEXT: The table holds one learned weight per command (`pnpm … vitest run` = 4), and no scene shows a one-file run or the line it prints. A reader cannot tell whether `pnpm vitest run src/a.test.ts` is told "This call weighs 4" and waits like a full suite. The maintainer cannot see in `ct-lane weights` where the weight of 1 would come from.
> WHY: Running one test file is the agent's most frequent heavy call. If it queues at the full suite's weight after the quick lane is removed, the inner loop gets slower than today and nothing on screen explains why.
Outcome: changed — a command that names files is learned as a row of its own (`pnpm … vitest run <files>`), so a one-file run weighs what one-file runs use; a declared test command weighs the workers the test path gives it (storyboard round 3, Scenes 2 and 3)

## 2.5 — user — minor
> NOTE: minor
> WHERE: Scene 2 and Scene 4, the `ct-run:` lines printed in front of the call's output
> NOTE-TEXT: The lines appear only when the call waited, and the storyboard does not say whether they go to standard output or standard error. A caller that reads the whole output as data (a JSON reporter parsed by a script or by a REPL-mode session, a line count, a diff against expected output) gets two or three extra lines only on a congested machine.
> WHY: The agent sees a parse error or a wrong count that appears only under load and cannot be reproduced on a quiet machine. It reads as a flaky tool, not as the lane.
Outcome: changed — the lane prints nothing into a call's output, on either stream: the waiting is done by the hook before the call starts (storyboard round 3, Scenes 1, 2 and 4)

## 2.6 — user — minor
> NOTE: minor
> WHERE: Frame goal "also when it runs against a temp copy outside the worktree"; no scene shows it
> NOTE-TEXT: Every scene runs inside a worktree, and the log line, the weights, the repository limit and the come-back place are all keyed on repository, worktree and folder. For a run in a temp copy, the storyboard does not say which repository's weights and `concurrency.suiteSlots` apply, what `ct-lane` shows in its repository and worktree columns, or whether a come-back from a fresh temp folder finds its place.
> WHY: A promised case cannot be judged from the picture. If a temp copy is treated as an unknown repository, its suite runs at the default weight and outside the repository's own limit, which is the shared-database case that limit exists for.
Outcome: changed — a run belongs to the repository and worktree of the session that typed it, wherever the command points, so a run against a temp copy uses that repository's weights and its own limit (storyboard round 3, Scene 1)

## 2.7 — smallest — minor
> NOTE: minor
> WHERE: Scene 4 (a caller that cannot wait that long), the frame's goal on never stranding a caller, and the Premises list
> NOTE-TEXT: The come-back path is the largest single part of the lane: exit 75, the place kept by first asking, matching a second asking on folder and heavy commands, and a wait bound from the time limit minus the command's usual run time. It rests on three premises the storyboard lists as not probed: that the hook is told the call's time limit, that a call past its limit is stopped and not moved to the background, and that the cache lasts 5 minutes. If a call past its limit moves to the background, the smallest version is one wait bounded at 10 minutes and Scene 4 goes; if it is stopped, dropping Scene 4 loses the goal outright, so the probe decides whether this part exists.
> WHY: The order would build this part, and measure it as come-backs per 100 heavy runs, before knowing it is needed, and each come-back costs an agent a turn. It also adds a second learned quantity, each command's usual run time, which only this bound and the "about N s of work" estimates use.
Outcome: changed — the come-back path is gone from the machine lane: one wait of at most 4 minutes in the hook, then the run starts. Exit 75, the kept place on the machine lane and the learned usual run time are gone with it (storyboard round 3, Scene 4; Frame goal 8)

## 2.8 — smallest — minor
> NOTE: minor
> WHERE: Scene 6, "held firings are released one per minute, the longest-held first" and the line a person reads on typing `/claude-tweaks:dispatch #6801`
> NOTE-TEXT: The goal asks only that a held claim is released when the lane clears, at 10 minutes at the latest. The one-per-minute release needs a shared record of which firings are held and since when, in a scene that says nothing is stored between runs. The notice to a person who is not held answers no goal.
> WHY: Dropping the staggered release loses only a burst of claims at the moment the lane clears, and only in recording mode, since a holding lane queues those builds' runs anyway. Keeping it adds coordination state between independent drain firings for a case the measure reports and does not test.
Outcome: changed — the one-per-minute release and the notice to a person who types a dispatch are dropped; a held firing claims when the lane clears, or after 10 minutes (storyboard round 3, Scene 6)

## 2.9 — smallest — minor
> NOTE: minor
> WHERE: Scene 7 (`ct-lane` with its running and waiting lists and the "today" line) and Scene 3 (`ct-lane weights`)
> NOTE-TEXT: The goals need one answer to anything that asks (`ct-lane state`), the log, the mode switch and the setup step. The two human views are not needed by any goal or by the measure, whose readout reads the log. Dropping them loses the maintainer's live glance, the "is it on" check in recording mode (which `ct-lane state` or `ct-lane mode` could answer), and the only window on a mis-learned weight in a table nobody can edit.
> WHY: Two rendered views with seven columns, per-run rows and five daily counters are surface to build, keep in step with the log format and test, for facts the log already holds.
Outcome: declined — same reason as 1.12: nothing else shows the live queue or the learned weights. The status view's daily counters are cut to what the log holds

## 2.10 — smallest — minor
> NOTE: minor
> WHERE: Scene 9, "`ct-lane` counts it under 'started without the lane' once the lane can be written again", and that counter in Scene 7
> NOTE-TEXT: The anti-goal asks that the run starts and says so, which the one printed line already does. Counting it later means remembering the failure somewhere other than the lane, which at that moment cannot be written. The frame's cross-check for runs the lane never saw is taken from transcripts in the readout.
> WHY: Dropping the counter loses a live number between readouts. Keeping it needs a second store whose only job is to outlive the lane's own failure, and that store is itself something that can fail.
Outcome: changed — the counter is dropped. When the lane cannot be used the run starts and the session gets one warning from the hook; nothing has to remember it (storyboard round 3, Scene 9)

## 2.11 — ownership — serious
> NOTE: serious
> WHERE: Scene 1 (the log line with wallMs, cpuMs, exitCode), Scene 6 ("an entry whose process is gone is dropped"), and the opening line that `ct-run` "waits for room and runs nothing itself"
> NOTE-TEXT: Nothing is named as the owner of a run's held weight between the end of `ct-run`'s wait and the end of the command. `ct-run` has finished by then, so the storyboard does not say whose process the live entry follows, which part releases the weight, or which part writes the closing log line. A call stopped at its time limit, a background call and a crashed session all end with no part that owns that closing step.
> WHY: Either the weight is dropped the moment the command starts, so the lane holds nothing, or it stays until some unnamed cleanup. Runs that end abnormally then leave no line in the log, which the frame says is enough on its own to measure the lane.
Outcome: changed — a watcher process, started by the hook when it lets a heavy call start, follows the call's shell: it owns the held weight, measures the CPU and writes the closing log line however the call ends (finished, stopped, moved to the background, session gone). If the watcher itself is gone, the next reader of the lane drops its entry and writes a closing line marked so (storyboard round 3, Scenes 1 and 4)

## 2.12 — ownership — serious
> NOTE: serious
> WHERE: Scene 4, the come-back rules ("nothing of the run is left in the lane", "its place is its first asking time in the lane's log", "matched on the folder and the heavy commands"), read against Scene 6's demand
> NOTE-TEXT: A sent-away run's place and its count of askings are owned by the log, while queue order, "runs ahead" and demand are computed from live entries, where that run is absent. The place is also keyed on folder and command, not on a caller, so two subagents in one worktree typing the same command share one place and one count.
> WHY: A lane that sends callers away can read as clear to dispatch while the demand is still there. Later callers can be told a shorter queue than the one the returning run rejoins. A second caller can use up the first caller's third asking and start without room.
Outcome: changed — no run is sent away from the machine lane, so a waiting run is always a live entry (the waiting hook) and is counted in demand and in the queue. Only a repository's own limit sends a caller away; its place is an entry that expires 10 minutes after the last asking and is keyed on the caller (session and agent), not on folder and command (storyboard round 3, Scenes 4 and 5)

## 2.13 — ownership — serious
> NOTE: serious
> WHERE: Scene 5 (the repository's own limit) against Scene 11 ("a newer build's test run marks the old slot when the slot is free and nobody queues for it, and never waits for it")
> NOTE-TEXT: While older and newer builds share a machine, the repository's limit has two stores and no stated owner. An older build sees it only in its own lock directory. A newer build holds it in the lane and leaves the old slot unmarked whenever that slot is busy or queued for.
> WHY: In a repository with `concurrency.suiteSlots: 1`, a newer build's suite can start unmarked while an older build's waiter then takes the old slot. Two suites then run on the shared database or ports, which breaks the older build's run in flight and so breaks an anti-goal.
Outcome: changed — while an older build has been seen on the machine in the last 14 days, a newer build's suite in a repository that has its own limit takes the old slot the old way and waits for it as today, so the limit has one store both builds read. A repository without its own limit never touches the old slot. After 14 days without an older build, the lane's own store takes over (storyboard round 3, Scene 11; Frame anti-goal 6)

## 2.14 — ownership — serious
> NOTE: serious
> WHERE: Scene 6, queue pull's hold ("released one per minute, the longest-held first", "a firing waits at most four times") against the frame's "at most 10 minutes per record" and "Nothing is stored between runs"
> NOTE-TEXT: The set of held firings, their order and each one's held-since time have no owner, because each firing waits in its own process and no state is stored. The 10-minute bound belongs to the record in the frame and to the firing in the storyboard.
> WHY: Without a shared owner, the staggered release cannot be done, so all held firings claim in the same minute the lane clears. A record passed from one firing to the next restarts its clock and can be held past the 10 minutes the goal promises.
Outcome: changed — the staggered release is dropped, so no shared list of held firings is needed. The bound belongs to the firing: it keeps its held-since time in its own run folder and claims after 10 minutes (storyboard round 3, Scene 6; Frame goal 5)

## 2.15 — ownership — minor
> NOTE: minor
> WHERE: Scenes 8 and 10, the mode ("holding (the shipped mode)", `ct-lane mode`, "only a person changes the mode"), with Scene 11's mixed builds
> NOTE-TEXT: The mode has two owners with no stated precedence: the machine's own setting, changed by a person, and the mode a plugin build ships with. It is not said which wins on a machine where a person already chose, or when sessions on builds with different shipped modes run on the same machine.
> WHY: A plugin update could override a maintainer's choice to switch holding off. Two builds on one machine could also disagree on whether the lane or today's slot lanes hold a test run.
Outcome: changed — a machine's mode is a person's choice once `ct-lane mode` was run there, and no update changes it. A machine nobody set follows the newest installed build's shipped mode, which that build writes to the machine's mode file so every build on the machine reads the same mode (storyboard round 3, Scenes 8 and 10)

## 2.16 — ownership — minor
> NOTE: minor
> WHERE: Scene 10, "Two records with a not-before date own its two steps: the replay and the switch on day 7" against "Only a person changes the mode; no script and no readout does"
> NOTE-TEXT: The day-7 switch is owned both by a work record, which an agent can pick up and carry out, and by the maintainer alone. Nothing in `ct-lane mode` tells a person from an agent.
> WHY: An agent building that record would run `ct-lane mode holding` itself, so the decision the frame reserves for the maintainer is made by the pipeline. The replay it depends on would also run while that same build loads the machine.
Outcome: changed — the two records are hand-only reminders for the maintainer, marked so dispatch never claims them; the replay and the switch are done by hand on a quiet machine (storyboard round 3, Scene 10)

## 2.17 — token-cost — serious
> NOTE: serious
> WHERE: Scene 4 (the wait bound from the call's time limit) and Premises ("Where it is not, the lane assumes 2 minutes")
> NOTE-TEXT: If the hook is not told the time limit in subagent calls, the lane can wait only 2 minutes minus the usual run time, and retyping "with a time limit of 6 min or more" changes nothing because the lane still assumes 2 minutes. Subagents make 86-91% of the heavy runs, so the come-back path becomes the normal path under congestion instead of the example's 0.5 per 100 runs.
> WHY: Each come-back is a full model turn that re-reads the subagent's whole context. Up to two extra turns per congested heavy run, across thousands of runs per day, would be spent for a run that then starts without room anyway.
Outcome: changed — the lane no longer reads or needs the call's time limit: the wait is in the hook, before the call, and no caller is told to come back. Whether a hook's waiting counts against the call's limit is the first premise to probe; if it does, the harness moves the call to the background at its limit, and the wait bound is cut to what the limit leaves (storyboard round 3, Scene 4 and Premises)

## 2.18 — token-cost — minor
> NOTE: minor
> WHERE: Premises ("The 4-minute wait bound is chosen to stay inside" the 5-minute prompt cache), Scene 4, and the Measure's cross-checks
> NOTE-TEXT: The bound covers the wait only, not the wait plus the run. Scene 4's own first call is 3 min 30 s of wait plus 1 min 30 s of run, which is exactly 5 minutes, and the retyped call with a 6-minute limit can reach 5 min 30 s. No cross-check counts cache lapses or tokens, only come-backs in turns.
> WHY: A call that returns after the cache has lapsed makes the next turn re-read the whole conversation uncached, a cost that grows with context size. The lane could win on time to verdict while costing more tokens per run, and the readout would not show it.
Outcome: changed — the 4-minute bound covers the wait only and is chosen for a subagent's 5-minute cache; the readout gets a cross-check counting heavy calls that took longer than 5 minutes from asking to end, per phase (storyboard round 3, Scene 10; Frame Measure)

## 2.19 — token-cost — minor
> NOTE: minor
> WHERE: Scene 6 (the drain firing: `queue-pull --rank`, then `wait-for.js lane --max-seconds 150`, at most four times)
> NOTE-TEXT: A held firing spends two model turns per wait, one for the wait and one to rank again, so up to about eight extra turns on the drain session's loaded context before it claims. Release at one firing per minute can add more. The hold is reported only as a count and a duration, in both phases, never as turns.
> WHY: The hold is on from day one in recording mode with "no control of its own", so its turn cost during ordinary congestion is never measured. A single call that waits and then ranks would halve it.
Outcome: changed — one call waits and then ranks (`queue-pull.js --rank --wait-lane 150`), so a held firing spends one turn per wait, four at most (storyboard round 3, Scene 6)

## 2.20 — token-cost — minor
> NOTE: minor
> WHERE: Scene 4 (the place is matched on the folder and the heavy commands; "told to come back at most twice")
> NOTE-TEXT: The two-come-back and 10-minute bounds apply per matched place, and the only instruction the agent gets is the three printed lines. An agent that retries from another folder, or with a changed heavy command, opens a new place with a fresh allowance. Nothing says what an agent that treats exit 75 as a failure is expected to do.
> WHY: The turns one heavy run can cost are bounded per place, not per agent intent. A subagent that varies its retry, or reports the exit to its parent, can spend more than the two turns the design counts, and the "come-backs per 100 heavy runs" cross-check would see them as separate first askings.
Outcome: changed — the machine lane has no come-back and no exit 75, so there is nothing for an agent to vary; the repository-limit refusal says it is not a failure of the command, and its place is keyed on the caller (storyboard round 3, Scene 5)

## 2.21 — introduction — serious
> NOTE: serious
> WHERE: Scene 11 "A session in another repository, day one", and the first not-yet-probed premise
> NOTE-TEXT: The hook puts `ct-run` in front of a call on the strength of one rule in the account's user settings. Whether a session then lets the rewritten call through also depends on things the storyboard leaves unsaid: project or managed settings, a headless or subagent session started with its own allowed-tool list, and whether an existing allow rule written for the typed command (one for `pnpm vitest`, say) still matches. No scene shows a session that has the rule and still prompts for or denies the rewritten call.
> WHY: On the day setup is run, heavy calls in unattended subagents could stop at a permission prompt or be denied. That is the lane blocking a run (fourth anti-goal), and Scene 9's "started without it" only covers a lane that cannot be read or written.
Outcome: changed — the lane never rewrites a call: the hook waits and lets the call run as typed, with the permissions it has today. The permission rule and `ct-lane setup` are gone (storyboard round 3, Scene 11)

## 2.22 — introduction — serious
> NOTE: serious
> WHERE: Scene 11 "A session still on an older build", holding mode, against Scene 5 and the goal that `concurrency.suiteSlots` still holds
> NOTE-TEXT: In holding mode a newer build's test run never waits for the old slot and marks it only when it is free with nobody queued. The older build knows only its own lock directory. Nothing says how a repository's own limit holds between an older-build session and a newer-build session in the same repository.
> WHY: A repository that declared `concurrency.suiteSlots: 1` for a shared database can get two suites at once, one from each build, for as long as mixed builds are live. That is the collision the limit exists to prevent, and it breaks a run in flight on the previous release.
Outcome: changed — same change as 2.13: one store for a repository's limit while builds are mixed (storyboard round 3, Scene 11)

## 2.23 — introduction — serious
> NOTE: serious
> WHERE: Scene 11 `ct-lane setup` ("14 sessions started earlier run without it until they are restarted"), Scene 7 "seen outside the lane", and the Measure's two 7-day phases
> NOTE-TEXT: After setup the machine runs mixed: sessions started earlier, accounts without the rule and older builds' type checks all run outside the lane. Its capacity count ("12 of 12 cores in use") and its congestion signal leave their load out, and `ct-lane` only counts outside calls in sessions its hook runs in. Nothing says what share of load must be inside the lane before recording days count or before `ct-lane mode holding` is typed, or whether the maintainer is expected to restart the long-lived sessions whose subagents carry most of the load.
> WHY: Holding with partial coverage makes covered runs wait behind load the lane cannot see, and dispatch reads "not congested" on a full machine. The recording baseline also mixes coverage levels, so the one experiment that decides the shipped mode can come out wrong.
Outcome: changed — the experiment's recording days count only from the day the lane sees 90% or more of heavy call time, by transcript; the readout prints coverage per phase and gives no verdict under 90%; the maintainer restarts long-lived sessions before day 1. On any other machine, load in sessions started before the update is unseen until they end; covered runs then wait behind it for at most 4 minutes, which is accepted as a risk (storyboard round 3, Scenes 10 and 11; Frame Measure)

## 2.24 — introduction — minor
> NOTE: minor
> WHERE: Scene 8 "holding (the shipped mode)" against Scene 10 "Only a person changes the mode"
> NOTE-TEXT: A later release makes holding the shipped mode, but the storyboard only shows a machine set up after that release. It does not say whether a machine already recording flips when the update arrives, whether a machine a person set to recording stays there, or what a machine prints on its first day of holding.
> WHY: Either an update changes a machine's mode with no person and no replay gate, removing the three slot lanes under live sessions, or existing machines stay recording and the shipped mode only reaches new ones. The reader cannot tell which.
Outcome: changed — same rule as 2.15; a machine that changes mode through an update prints one line at the first session start after it, and runs in flight keep the holds they have (storyboard round 3, Scenes 8 and 11)

## 2.25 — introduction — minor
> NOTE: minor
> WHERE: Scene 11 "A machine-limit setting that is still set", and the "gone" list
> NOTE-TEXT: The one-line notice is shown for `CT_TEST_SUITE_SLOTS` only, appears only once the lane holds, and only in the gate's report and `ct-lane`. Someone who set the machine limit (or `verify-suite-slots`) to 1 to keep suites off a shared database or port is told it no longer limits anything. Nothing carries the value over to `concurrency.suiteSlots` or warns before the switch.
> WHY: The protection disappears the moment holding is switched on or shipped. The notice lands in a report an agent reads, so the person may first learn of it from colliding suites.
Outcome: changed — a limit a person set keeps limiting, as the repository's own limit: `verify-suite-slots` in a repository's policy counts as that repository's limit, and `CT_TEST_SUITE_SLOTS` and the two like it limit the suites of the sessions that carry them. One line says to move it to `concurrency.suiteSlots`. Only the unset default of 1 stops limiting (storyboard round 3, Scene 11)

## 2.26 — introduction — minor
> NOTE: minor
> WHERE: Scene 11, "each session start says so once" and `ct-lane setup`
> NOTE-TEXT: It is not said whether the session-start line is for the agent or the person, who is meant to run `ct-lane setup` (an agent running it would add a permission rule to the person's settings), how a person reaches `ct-lane` from their own terminal, or how to decline so the line stops. It is also not said how a CI runner or cloud sandbox with the plugin installed, which the non-goals exclude, is recognised and kept quiet.
> WHY: Every session on an account that has not opted in repeats a line with no way to say no. An agent may try to change permission settings on its own, and sandboxes the lane is not for still pay the hook's timing and the notice.
Outcome: changed — there is no setup step and no session-start line about one. The lane does nothing where `CI` is set or in a cloud sandbox. A person reads the lane by typing `! ct-lane` in a session (storyboard round 3, Scenes 7 and 11)
