# Perspective notes — round 1
Status: done

## 1.1 — user — serious
> NOTE: serious
> WHERE: Scenes 2, 4 and 9 — what the agent sees when the lane speaks
> NOTE-TEXT: Every scene shows a bare command at a prompt, but agents mostly type `cd x && pnpm vitest run 2>&1 | tail -20` or `… | grep -E "error|FAIL"`. The storyboard does not say where the `ct-run:` lines and exit 75 go when the command is piped, chained or filtered.
> WHY: A filter can drop "Nothing ran" and the pipe returns its own exit 0, so the agent reads empty output as a pass. That breaks the frame's promise of "an answer the caller can act on" in the most common call shape.
Outcome: changed — the lane's waiting, its lines and exit 75 come from one step the hook puts in front of the whole call, before any `cd`, pipe or filter of the call's own, so `… 2>&1 | tail -20` cannot hide them and the call's exit code is 75; a call takes the lane once for all heavy commands in it (storyboard round 2, Scenes 2 and 4)

## 1.2 — user — serious
> NOTE: serious
> WHERE: Scene 4 — "this call cannot wait longer", and the unprobed premise about lengthening the time limit
> NOTE-TEXT: The scene stops the wait at 4 minutes but does not say how the lane knows this caller's limit. It also does not say whether the lane stops early enough for the run itself to fit in what is left of the call. What the caller sees when a run starts late and the limit lands mid-run is not shown.
> WHY: A run that starts with seconds left is cut off with CPU spent and no verdict, and no "come back" line. The agent retypes and the load the lane was meant to smooth is paid twice.
Outcome: changed — the hook reads the call's own time limit, and the lane waits at most the smaller of 4 minutes and that limit minus the command's usual run time on this machine, so a run is not started into a limit it cannot meet; when that leaves no time to wait, the call is told at once which time limit to retype with (storyboard round 2, Scene 4; Frame goal 8)

## 1.3 — user — serious
> NOTE: serious
> WHERE: Scene 6 — drain and hub hold while congested; the frame's goal "holds a test-heavy claim … and releases it when it clears"
> NOTE-TEXT: The hold has no stated upper bound, no "start it anyway" on the board, and no stated behaviour when `wait-for` times out still congested or the state file is stale. The frame holds "test-heavy" claims, but the storyboard holds every build launch and never says how a claim is judged test-heavy. The Scene 10 readout has no line for claims held or for how long.
> WHY: The frame says the knee is reached in ordinary use, so "congested" may be the normal daytime state. The maintainer would then watch "queued · machine busy" for hours with no estimate and no override, and the readout could call holding faster without counting that delay.
Outcome: changed — queue pull holds a record at most 10 minutes and then claims it; a state that cannot be read counts as not congested; a typed dispatch is never held; only repositories whose own log shows heavy builds are held; the readout has a line for claims held and for how long (storyboard round 2, Scenes 6 and 10; Frame goal 5 and Measure)

## 1.4 — user — minor
> NOTE: minor
> WHERE: Scene 4 — "type the same command again in this folder: it keeps its place", held for 10 minutes
> NOTE-TEXT: The message does not tell the agent that the place expires, nor that "same command" must match exactly (an added `| tail` or flag may lose it). With "about 9 min of work" ahead, 4-minute calls and the agent's own turn time, a third come-back can fall outside the 10 minutes.
> WHY: An agent that does one other step first, or retypes a slightly different command, goes to the back of the line without being told. The longest waits are then the ones most likely to restart.
Outcome: changed — the place is matched on the folder and the heavy commands in the call, not the call's whole text, and the come-back line says the place is kept for 10 minutes from the first asking (storyboard round 2, Scene 4)

## 1.5 — user — minor
> NOTE: minor
> WHERE: Scene 3 — "it took 95 seconds, so the lane notes it"; Scene 7 running list
> NOTE-TEXT: Nothing shows what happens to a command that is long because it never ends, such as a dev server, watch mode or a run sent to the background. The storyboard does not say whether it is learned as heavy, queued the next time, or left holding cores in `ct-lane` for hours.
> WHY: An agent starting a dev server on a full machine would be told to wait or come back for something that is not a run with a verdict. The maintainer would see lane room held by a process that is nearly idle, with "about N min of work" estimates that mean nothing.
Outcome: changed — a command is heavy only when its runs cost 5 core-seconds or more and use half a core or more on average while they run, so an idle dev server or watch mode is not heavy; a background call of a heavy command goes through the lane as well, and a never-ending command that does stay busy holds its weight for as long as it runs (storyboard round 2, Scene 3)

## 1.6 — user — minor
> NOTE: minor
> WHERE: Scene 10 — `ct-lane replay` "on a quiet machine", `ct-lane mode holding`, `ct-lane readout` verdict line
> NOTE-TEXT: The replay is two passes of about an hour each with the fleet stopped, on the only machine there is, and the scene does not say how the tool checks quiet or what it prints if it is not. It is also unsaid whether `mode holding` refuses without a passed gate, what prompts the maintainer on day 7 and day 14, and whether "Holding is switched off" is done by the readout itself or by the maintainer.
> WHY: The maintainer has to know to idle everything for two hours and to come back twice on the right days. A read command that silently changes the mode, or a verdict nobody acts on, leaves the lane in a state the maintainer did not choose.
Outcome: changed — the replay covers the busiest 20 minutes, twice, refuses to start on a machine that is not quiet and stops if a real heavy run starts; two time-gated records own the day-7 switch and the day-14 readout; `ct-lane mode` switches whenever it is asked, and the replay gate is the maintainer's own step on the first machine (storyboard round 2, Scene 10; Frame Measure)

## 1.7 — smallest — serious
> NOTE: serious
> WHERE: Measure (the fallback "keeps only the recording and the signal dispatch reads") against Scene 6's definition of congested
> NOTE-TEXT: The frame's own smallest version is recording plus the signal, but Scene 6 defines congested as "a run has waited 60 seconds or more", and in recording mode nothing waits. As drawn, the signal can never read congested in that version, so the fallback keeps a part that does nothing. The claim hold is also outside the measure in the holding branch, so no branch shows it earning its place.
> WHY: If holding fails its test, the order ships a log and a dead signal, and dispatch still starts test-heavy flows into a full machine. The signal needs a definition that works without holding (for example weight asked for against capacity), or the fallback should drop it.
Outcome: changed — congestion is demand above capacity, not a run having waited, so the signal works when the lane holds nothing (storyboard round 2, Scene 6; Frame goal 5). The claim hold is on in both phases and has no control of its own: its effect is reported (claims held, for how long), not tested, and that part is an accepted risk (Frame Measure)

## 1.8 — smallest — minor
> NOTE: minor
> WHERE: Scene 6 (the hub board holding launches, the one-line notice) and Scene 8 ("the board shows each machine's line")
> NOTE-TEXT: The goal asks only that dispatch hold a test-heavy claim, and the `queue-pull.js --rank` exchange already does that. The smallest version drops the hub's launch hold and the per-machine board lines, which depend on the unprobed cc-router premise (terminal-config#584) and sit in a second repository. Dropping them loses only that a hub-launched build starts while congested, and its runs queue in the lane anyway.
> WHY: The order takes on a cross-repository dependency that no goal needs. Holding a flow or build launch also sits close to the anti-goal that only heavy runs and test-heavy claims are delayed.
Outcome: changed — the hub's launch hold and the per-machine board lines leave this order; they go to the later order that places work across machines, which needs the same carrier from cc-router (storyboard round 2, Scene 6; Frame non-goals)

## 1.9 — smallest — minor
> NOTE: minor
> WHERE: Scene 2, "A run of one to four test files that has waited 20 seconds starts without the lane, as it does today"
> NOTE-TEXT: No goal needs this carry-over. A small run already weighs little, starts ahead of heavier runs that do not fit, and leaves the lane if it costs under 5 core-seconds. The smallest version drops it and loses only a hard 20-second ceiling for small test runs on a full machine.
> WHY: It keeps a hand-written rule (count the test files) beside learned weights, which the "nothing is kept correct by hand" goal rules out. It also adds runs to "started without the lane", the share the fourth cross-check tries to keep low.
Outcome: changed — the 20-second rule for one to four test files is gone once the lane holds: a small run weighs little and fits early. This replaces order #6625's rule for the holding phase; while the lane only records, today's lanes and that rule run as today (storyboard round 2, Scene 2)

## 1.10 — smallest — minor
> NOTE: minor
> WHERE: Scene 10, `ct-lane replay --hour` and `ct-lane readout` as lane commands
> NOTE-TEXT: The measure needs one replay and one 14-day readout, each used once. Scene 8 shows the second machine holding on day one with no replay, so neither is used again. The smallest version runs both as maintainer-side scripts over the lane's log and ships only `ct-lane mode`; nothing in the goals is lost.
> WHY: A CPU stand-in replayer and a phase-comparison report become permanent surface in every install, for a decision made once on one machine.
Outcome: changed — the replay and the readout are maintainer scripts under `tools/` in claude-tweaks, not shipped commands; the shipped `ct-lane` keeps the status view, `state`, `mode` and `weights` (storyboard round 2, Scene 10)

## 1.11 — smallest — minor
> NOTE: minor
> WHERE: Scene 4 and the Premises line that the hook can lengthen a call's time limit
> NOTE-TEXT: The goal (an answer the caller can act on, no ticket left behind) is met by exit 75 plus the kept first-asking time alone. The smallest version drops the time-limit lengthening and loses only some "told to come back" turns for waits between the default limit and 10 minutes.
> WHY: The scene's "4 min" figure rests on an unprobed harness behaviour. If the probe fails, the scene must be redrawn, although the goal never needed it.
Outcome: changed — the hook no longer lengthens a call's time limit; the come-back line names the time limit to retype with (storyboard round 2, Scene 4 and Premises)

## 1.12 — smallest — minor
> NOTE: minor
> WHERE: Scene 7 (`ct-lane` running/waiting/today view) and Scene 3 (`ct-lane weights` table)
> NOTE-TEXT: The goals ask for a published depth (`ct-lane state`) and a log that is enough to measure; no goal asks for a human view. The smallest version drops both tables. That loses the maintainer's at-a-glance picture and the only place that shows why a command was classed heavy or not.
> WHY: Two formatted views and a daily summary line are built and kept in step with the log, where a one-off query over the log would answer the same questions.
Outcome: declined — nothing shows the live queue today (record 6001's stuck holder was found by hand), and weights nobody keeps by hand must be readable to be trusted; both views stay

## 1.13 — ownership — serious
> NOTE: serious
> WHERE: Scene 6 ("The lane keeps one small file up to date"), with the anti-goal "a dead holder's weight is reclaimed"
> NOTE-TEXT: The only parts named are the hook (rewrites a call), `ct-run` (lives for one run) and `ct-lane` (reads). Nothing is named that runs between runs, yet the state file changes by the clock alone: `oldestWaitS`, "clear again once no run has waited that long for 2 minutes", and reclaiming a dead holder's weight. No part owns writing `congested` back to false when the last waiter or holder has died or left.
> WHY: A stale `congested:true` is acted on by `queue-pull`, `wait-for` and the hub, so claims and launches stay held with no part responsible for clearing them. That is the "delays only while the lane is congested" anti-goal broken by an unowned file.
Outcome: changed — no state file is kept: `ct-lane state` computes the answer when it is asked, from the live entries and the last minute of the lane's log, after dropping entries whose process is gone, so nothing can go stale between runs (storyboard round 2, Scene 6)

## 1.14 — ownership — serious
> NOTE: serious
> WHERE: Scene 3 ("It runs as typed, with no wait and no wrapper. It took 95 seconds, so the lane notes it")
> NOTE-TEXT: An unwrapped run has no `ct-run` around it, so no named part times it or writes the note. The same gap applies to a command that "leaves the lane again" and later grows heavy. The frame says dispatch declares no test commands, so this unowned observer is the only way dispatch's `tsc` and `vitest` runs ever enter the lane; it also judges by wall time, where the goal says CPU.
> WHY: If nothing owns observing unwrapped calls, the load the problem describes never reaches the lane. If the hook owns it by wall time, congestion itself decides what is heavy and the table flaps between two owners with different measures.
Outcome: changed — the plugin's two Bash hooks time each call and only nominate a command whose call took 5 seconds or more (under that, a run on one core cannot reach the 5 core-second floor); the lane's own CPU measurement decides whether it is heavy; a command measured as not heavy is not nominated again for 7 days (storyboard round 2, Scene 3)

## 1.15 — ownership — serious
> NOTE: serious
> WHERE: Scene 5 (repository's own limit) against Scene 6 ("congested while a run has waited 60 seconds or more")
> NOTE-TEXT: Two limits produce waits, the repository's `suiteSlots` and the machine lane, but one signal reads "a run has waited". It is unsaid whether a run waiting only on its repository's limit counts in `waiting`, `oldestWaitS` and `congested`, or whether it holds machine weight while it waits. It is also unsaid which runs the repository limit covers: declared suites only, or a learned `vitest run` an agent typed against the same database.
> WHY: As written, Scene 5's wait of 2 min 12 s marks the machine congested at 5 of 12 cores, and dispatch and the hub hold builds for a limit the machine does not own. A typed, learned test run may also bypass the repository limit and collide on the shared database.
Outcome: changed — a run takes its repository's limit first and the machine lane second; while it waits on its repository's limit it holds no machine weight and is not counted in demand, and `ct-lane` lists it apart. The limit covers the repository's declared test commands and its gate's checks, not a learned command, and `ct-lane weights` says which (storyboard round 2, Scenes 3, 5 and 7)

## 1.16 — ownership — serious
> NOTE: serious
> WHERE: Goal "dispatch holds a test-heavy claim", and Scene 6 (drain, hub board, typed `/claude-tweaks:dispatch`)
> NOTE-TEXT: No part owns deciding that a claim is test-heavy: the drain holds every record ("nothing is claimed") and the hub holds every launch that starts a build. The hold is also made in two places for the same record (`queue-pull` for #6801 and the hub for `flow-ct6801`), with no owner named for which one releases it or how many release when the lane clears. The hub's hold sits outside this design's parts and depends on an unprobed cc-router report.
> WHY: A record with no heavy runs is delayed, against the anti-goal that only heavy runs and test-heavy claims are delayed. Each holder also acts independently on one boolean, so the same record can be started twice or all held work released at once.
Outcome: changed — one holder, queue pull; the lane decides test-heavy per repository from its own log (worktrees whose heavy runs cost a median of 5 core-minutes or more over 7 days), so a repository with no heavy runs is never held; held firings are released one per minute, oldest first, so they do not all claim at once (storyboard round 2, Scene 6; Frame goal 5)

## 1.17 — ownership — minor
> NOTE: minor
> WHERE: Scene 8 ("Nothing was copied or set on the Mac Studio", shown `holding`) against Scene 10 ("The lane starts in recording mode", `ct-lane mode holding`)
> NOTE-TEXT: Mode is shown as per-machine state set by a person after a replay gate, yet the second machine is holding on its first day with nothing set and zero learned weights. It is unsaid who owns mode per machine and whether `ct-lane mode holding` checks the replay verdict. It is also unsaid who switches holding off after the readout: the `readout` command itself or the maintainer.
> WHY: Either the second machine skips the go-live gate the measure depends on, or it does need something set, which breaks the "nothing copied or configured" goal. A switch-off with no owner leaves holding on after a failed readout.
Outcome: changed — mode belongs to the machine and only `ct-lane mode`, run by a person, changes it; the readout prints its verdict and the command and changes nothing; every machine starts recording until the first machine's verdict changes the shipped default (storyboard round 2, Scenes 8 and 10)

## 1.18 — ownership — minor
> NOTE: minor
> WHERE: Intro ("the plugin's hook puts `ct-run -- ` before a heavy command", "`ct-test-run` … keeps working") and Scene 1 ("The verify gate takes the lane the same way, once for the checks it runs")
> NOTE-TEXT: Three parts can each take the lane for one run: the hook's prefix on the typed command, a repository script that itself calls `ct-test-run`, and the gate holding for its checks. Nothing says which yields when one is nested inside another.
> WHY: A nested entry weighs the run twice, or on a full lane waits behind its own outer hold. It also writes two log lines for one run, which skews the learned weights and the measure.
Outcome: changed — the outermost entry takes the lane: a call the hook already holds for, a `ct-test-run` inside a script and the gate's own checks find the hold above them and take and log nothing in the lane (storyboard round 2, Scene 1)

## 1.19 — token-cost — serious
> NOTE: serious
> WHERE: Scene 4 (a caller that cannot wait that long), with the goal "a queued run never strands its caller" and the cross-check "turns the lane costs agents"
> NOTE-TEXT: Nothing bounds how many times one run is told to come back, and each time is a full model round-trip that re-reads the caller's whole context with nothing run. The scene's own figures (4-minute call limit, 9 minutes of work ahead, place held 10 minutes) already imply two or more bounces, and a queue longer than the hold loses the place and starts again at the back. Keeping the place also depends on a model retyping the identical command in the same folder, which agents often do not (an added pipe or flag).
> WHY: Token cost per heavy run grows with queue length and caller context size without a ceiling. Because turns are only a cross-check with no threshold, holding stays on however many turns it costs.
Outcome: changed — a run is told to come back at most twice, and never waits past 10 minutes from its first asking: after either, it starts and is counted as started without room. Time to verdict counts from the first asking, so come-back time is inside the measure, and the readout gives come-backs per 100 heavy runs (storyboard round 2, Scenes 4 and 10; Frame goal 8 and Measure)

## 1.20 — token-cost — serious
> NOTE: serious
> WHERE: Premises, "whether the hook can lengthen a call's time limit" (not yet probed), as used by Scene 4 and the example counts in Scenes 7 and 10
> NOTE-TEXT: The come-back rate, the lane's main token cost, rests entirely on this unprobed premise. If the hook cannot lengthen the limit, every wait longer than the caller's own default limit costs a turn. The example figures (7 told to come back out of 1,912 runs, 61 in a week) then do not match the congested state the storyboard itself shows (oldest wait 3 min 10 s, 9 minutes of work ahead).
> WHY: The design could be approved on a turn cost that is an order of magnitude too low. The frame names no fallback for when the premise fails.
Outcome: changed — the premise is gone: nothing depends on the hook lengthening a time limit. The wait bound comes from the call's own limit, which the hook reads; whether it can read it in every session kind is listed as a premise to probe, with the fallback named there (storyboard round 2, Scene 4 and Premises)

## 1.21 — token-cost — minor
> NOTE: minor
> WHERE: Scene 6, the drain firing (queue-pull --rank, wait-for lane --max-seconds 150, queue-pull --rank)
> NOTE-TEXT: A held pick costs the drain session three model round-trips at best. Because the lane only clears after 2 minutes with no 60-second waiter, a 150-second wait will often expire unchanged and the loop repeats. Nothing says how many rounds a drain makes before it ends or gives up, and the drain is the session with the largest context.
> WHY: Under sustained congestion, which the frame calls ordinary, each drain spends a turn every 150 seconds for as long as it lasts, multiplied by the number of drains waiting.
Outcome: changed — a held drain waits at most four times (10 minutes), then claims (storyboard round 2, Scene 6)

## 1.22 — token-cost — minor
> NOTE: minor
> WHERE: Scenes 2 and 4 (waiting inside the call, up to the tool's 10-minute ceiling), and the measure
> NOTE-TEXT: The design turns many slow short calls into fewer long idle waits inside one call. It does not say how a wait of several minutes relates to the caller's prompt cache lifetime. A caller whose cache expires while it is queued pays for its whole context again at the uncached rate on the next turn, and neither the measure nor a cross-check counts this.
> WHY: Time to verdict can improve while the token cost per heavy run rises, most for the callers with the largest contexts, and the readout would not show it.
Outcome: changed — one call waits at most 4 minutes, chosen to stay inside a 5-minute prompt cache; the 5 minutes is an assumption and is listed as one (storyboard round 2, Scene 4 and Premises)

## 1.23 — token-cost — minor
> NOTE: minor
> WHERE: Scene 4, "the lane does not let it run into that limit while queued"
> NOTE-TEXT: The scene guards the limit only while the run is queued. It does not say the lane leaves room for the run's own duration, which it knows from the log's wallMs. A run that starts late in the call can be cut off by the limit mid-run.
> WHY: A cut-off run costs the turn, the CPU it already used and a full repeat of the run. That is more expensive than telling the caller to come back before starting.
Outcome: changed — same change as 1.2: the wait leaves room for the command's usual run time inside the call's limit (storyboard round 2, Scene 4)

## 1.24 — token-cost — minor
> NOTE: minor
> WHERE: Scenes 2, 4, 5 and 9, the `ct-run:` lines added to the command's output
> NOTE-TEXT: The scenes show two or three added lines per waited run but do not state a maximum. The "still waiting after 4 min" line leaves open whether progress lines repeat during a long wait. At roughly 2,000 heavy runs a day these lines land in agent context every time.
> WHY: Without a stated fixed line count per call, output added to each caller's context can grow with wait length. It is paid again on every later turn of that session.
Outcome: changed — the lane adds no line when a run starts at once, two when it waited, three when it is told to come back, and never a repeating progress line (storyboard round 2, Scenes 1, 2 and 4)

## 1.25 — introduction — serious
> NOTE: serious
> WHERE: Measure and Scene 10 (recording phase), against "What a reader of this should know is gone"
> NOTE-TEXT: The lane's first 7 or more days are in recording mode, which "holds nothing", but nothing says what today's suite slot does in that time. Either the three lanes and the slot count keep holding beside the recording lane, or they are already gone and claude-tweaks' full-suite runs start unqueued. It is also unsaid whether `concurrency.suiteSlots` holds in recording mode.
> WHY: If the old slot is gone from day one, the first week removes the only protection the machine has, and suites sharing a database collide. If it stays, the baseline is "old lanes plus recording", so the readout compares holding against a different thing than the measure names, and the switch day changes two things at once. Order 6625's windows are touched either way.
Outcome: changed — while the lane only records, today's three slot lanes keep holding exactly as now and `concurrency.suiteSlots` holds in both modes; the baseline of the measure is today's arrangement with the lane recording, and switching to holding replaces today's lanes (storyboard round 2, Scene 10; Frame Measure)

## 1.26 — introduction — serious
> NOTE: serious
> WHERE: Anti-goal on runs in flight on the previous release, and Scene 7's "(older build, counted by its slot)" line
> NOTE-TEXT: The side-by-side period is shown only from the new lane's side. Nothing shows what an older build experiences once type checks and builds also take holds in the lock directory it reads, whether its waiters get the "nothing passes it after 60 seconds" protection, or what weight its hold counts as (Scene 7 gives a full `npm test` weight 1).
> WHY: An older build counts holders against its fixed lane width. Thousands of new type-check holds could keep it waiting far longer than today while new-build runs that "fit" start ahead of it, which is the in-flight breakage the anti-goal forbids.
Outcome: changed — the lane keeps its entries in a directory of its own; an older build keeps its lock directory, sees there what it sees today (test runs only, never a type check) and waits as it does today; its holds count in the lane at its worker bound, 6 on 12 cores, not 1 (storyboard round 2, Scenes 7 and 11; Frame anti-goal 6)

## 1.27 — introduction — serious
> NOTE: serious
> WHERE: Scene 8 (second machine, first day) against Scene 10 and the Measure
> NOTE-TEXT: Scene 10 says the lane starts in recording mode and may hold only after a replay gate that a person runs, yet Scene 8 shows the Mac Studio "holding" on its first day with "nothing copied or set". Scene 8 also shows vitest weighing 4 with "0 learned", while Scene 3's default weight is 1. How a machine other than the first one reaches holding is unsaid, and the same goes for any other install of the plugin.
> WHY: Either the second machine holds without the gate the design relies on, or it sits in recording until someone knows to run two commands, which breaks "a second machine needs nothing copied or configured". Other users of the shipped plugin would get recording forever, or holding ungated.
Outcome: changed — every machine starts recording; the gate and the two weeks run once, on the first machine, and its verdict changes the shipped default in a later release. Scene 8 is redrawn as a machine set up after that verdict, with every weight at the default of 1 until it is learned (storyboard round 2, Scenes 8 and 10)

## 1.28 — introduction — minor
> NOTE: minor
> WHERE: Goal "In any repository, every heavy local run…" and the storyboard's opening line that "the plugin's hook" adds `ct-run --`
> NOTE-TEXT: Nothing states what a session in another repository needs on day one for the hook to be there. A dispatch worktree session or subagent has to have the plugin loaded at a build that carries the hook, and a session started before the update presumably keeps its old hook. In recording mode the lane prints nothing, so no agent or person learns it exists except by running `ct-lane`.
> WHY: The load the frame names sits in dispatch's subagents. If those sessions do not carry the new hook on the switch day, the lane meters claude-tweaks' own runs and misses the 58 hours it was built for, and only the "never saw" cross-check would show it, after the fact.
Outcome: changed — a new scene shows day one in another repository: the plugin build that has the lane, one user-level permission rule per machine for the lane's steps, which run nothing themselves, added by one command; sessions started before the update are not covered until restarted; `ct-lane` shows heavy runs seen outside the lane (storyboard round 2, Scene 11). This replaces order #6625's one rule per repository for calls the lane handles

## 1.29 — introduction — minor
> NOTE: minor
> WHERE: "What a reader of this should know is gone" (`verify-suite-slots`, `CT_TEST_SUITE_SLOTS` "and the two like it")
> NOTE-TEXT: No scene shows what someone sees when one of the removed settings is still set in their policy, environment or a script. It is unsaid whether it is ignored silently, reported once, or still honoured for a period.
> WHY: A person or script that sets a slot count out of habit would believe it still limits the machine, and nothing would tell them it does not.
Outcome: changed — a machine-limit setting that is still set (`verify-suite-slots`, `CT_TEST_SUITE_SLOTS` and the two like it) prints one line, in the gate's report and in `ct-lane`, saying it no longer limits the machine once the lane holds (storyboard round 2, Scene 11)

## 1.30 — introduction — minor
> NOTE: minor
> WHERE: Scene 6 (congestion signal) against the Measure's fallback "keeps only the recording and the signal dispatch reads"
> NOTE-TEXT: Congestion is defined as "a run has waited 60 seconds or more", but in recording mode nothing waits. During the recording week, and in the fallback where holding is switched off, the signal as defined can never read congested, and it is unsaid whether dispatch holds claims in those phases.
> WHY: The fallback would keep a signal that never fires, and the "machine busy" line on the board would first appear on the switch day, with no earlier period to check it against.
Outcome: changed — same change as 1.7: the signal is demand above capacity and works while the lane only records (storyboard round 2, Scene 6)
