# Perspective notes — round 4
Status: done

## 4.1 — user — serious
> NOTE: serious
> WHERE: Scene 5 (a repository that set its own limit), against the goal "A queued run never strands its caller" and the anti-goal "no waiter is passed over indefinitely"
> NOTE-TEXT: The caller waits for the machine first (up to 4 minutes for a 6-minute suite), then 90 seconds for the slot, and can end with exit 75 and nothing run after about 5.5 minutes. Asking again repeats both waits from the back of the line, so one caller can be refused indefinitely. The scene also does not say what the verify gate does with exit 75 in an unattended run: retry, stop as a failed gate, or report.
> WHY: In a repository with a shared database, an agent can spend turn after turn past the 5-minute cache window for no verdict. Without a stated gate behaviour, agents will read exit 75 as a test failure or loop on it.
Outcome: changed — the 90-second bound and exit 75 are gone. A suite of a repository that set a limit waits for its slot as today, and takes the slot first and the machine lane second, inside the call, through the test path itself; the hook leaves that call alone, so the two waits do not stack and no machine weight is held while it waits for its slot (storyboard, Scene 5; Frame goal 8)

## 4.2 — user — serious
> NOTE: serious
> WHERE: Scene 2 ("no separate rule for small test runs") and Scene 4 ("How long a run waits"), against the goal "Short calls never wait"
> NOTE-TEXT: The wait cap is 4 minutes minus the usual run time, so the shortest recognised runs get the longest wait. A 9-second single-file test run, the most frequent command in the example table, may wait 3 minutes 51 seconds on a full machine. Passing only helps while a core is free and no earlier call has waited 60 seconds, and the 20-second small-run rule is removed.
> WHY: An agent in a red-green loop meets the lane as a multi-minute wait before every 9-second step whenever the machine is congested. To the person watching, that is the "short calls get slow" problem the frame set out to remove.
Outcome: changed — a run waits at most twice its usual run time and at least 20 seconds; where the run fits, wait plus usual run stay inside 4 minutes 30 seconds; a run that cannot fit waits up to 4 minutes. A one-file test or a type check waits 20 seconds at most (storyboard, Scenes 2 and 4; Frame goal 8)

## 4.3 — user — minor
> NOTE: minor
> WHERE: Scene 11 (first-session line; "The day a machine first holds" gate line) and Scene 10 (`ct-lane mode holding` answer)
> NOTE-TEXT: The one-time notices go to whichever session triggers them first, which in this fleet is most likely an unattended agent. The line telling a repository that its suites may now run side by side appears once, in a gate report. The person switching to holding is not shown beforehand which repositories on the machine have no limit set.
> WHY: The person who needs to set `concurrency.suiteSlots: 1` never sees the warning. Later agents meet port or database collisions as unexplained test failures and debug them as real ones.
Outcome: changed — `ct-lane mode holding` lists, before it switches, the repositories seen on this machine that set no limit, and switches only when asked again with `--confirm` (storyboard, Scenes 10 and 11)

## 4.4 — user — minor
> NOTE: minor
> WHERE: Scene 2 (status line `waiting for the machine lane` and the one line after 30 seconds)
> NOTE-TEXT: While a call waits, the only sign for the person is a status line that is listed as not yet probed, and the explanatory line arrives only after the wait is over. Nothing says whether a subagent's wait shows in the session the person is looking at, though subagents type 86-91% of these runs. Nothing says how many such lines a congested hour produces.
> WHY: A person sees a session sit silent for up to 4 minutes, takes it for hung and stops it, which drops the entry and restarts the wait. Alternatively they get a stream of per-call lines and stop reading them.
Outcome: changed — the status text and the line shown to the person are dropped: with waits tied to a run's own length a watched call no longer stalls for minutes, and `ct-lane` answers on request (storyboard, Scene 2)

## 4.5 — user — minor
> NOTE: minor
> WHERE: Scene 3 (`ct-lane weights`, `--forget`, the Docker known limit)
> NOTE-TEXT: A command whose work runs inside Docker is shown as "not heavy: under 5 core-s" with nothing marking the reading as unreliable. The only remedy offered, `--forget`, measures it again the same way and gives the same answer. The scene also does not show what a person types for `"<command>"`: with or without the folder prefix and the `·` separator, and as typed or with `<n>` and `<files>`.
> WHY: A person who knows a row is wrong cannot correct it and may fail to match it at all. The table tells them a heavy containerised build is light, so it never enters the lane.
Outcome: changed — a row whose runs start Docker says so: its work runs where the lane cannot measure it, and declaring it as a test command is what makes it count. `--forget` is dropped (storyboard, Scene 3)

## 4.6 — user — minor
> NOTE: minor
> WHERE: Scene 10 (coverage readout, replay) and Scene 7 ("`ct-lane` is on the path inside a session")
> NOTE-TEXT: The maintainer's hand steps lack what is needed to do them. The coverage line counts unseen sessions by repository but does not name the sessions to restart. The replay needs 45 quiet minutes with dispatch "paused by hand" (how is not said) and is lost entirely if one stray heavy run starts. `ct-lane`, including the mode switch, is only shown reachable from inside a session.
> WHY: On a machine with 20-26 busy actors the maintainer can stall at the gate step, hunting for old sessions and re-running an all-or-nothing replay. The 7 counted days and the switch then slip.
Outcome: changed — the coverage report names the sessions to restart; the replay's two passes are run separately, each needing about 20 quiet minutes, and a stopped pass is simply run again; a person reaches `ct-lane` by typing `! ct-lane` in any session (storyboard, Scenes 7 and 10)

## 4.7 — smallest — minor
> NOTE: minor
> WHERE: Scene 10, `tools/lane-replay.js` and the frame's Measure sentence that makes the replay the gate before holding
> NOTE-TEXT: The replay is the largest part built for a single use: a stand-in load generator, a quiet-machine check, a lane directory and log of its own, and an emulation of today's three slot lanes. The smallest version switches to holding by hand after the recording week and reads the first holding day from the lane's log, since the switch is one command and no run can wait more than 4 minutes. Dropping it loses the before-exposure evidence on short-call latency and time to verdict, which the measure's own 7-against-7 comparison does not need.
> WHY: The order carries a second experiment harness whose only output is permission to run the real experiment, and whose worst avoided case is a few hours of waits already capped at 4 minutes.
Outcome: declined — the maintainer's standing rule is a replay before a live experiment (ruling of 2026-11-15); the replay is made easier to run instead (4.6)

## 4.8 — smallest — minor
> NOTE: minor
> WHERE: Scene 5, the 90-second wait and exit 75 on a repository's own limit, with the goal line "This takes in #5168 and #5210"
> NOTE-TEXT: This part is switched on only where the lane holds, yet the order ships recording as every machine's mode, so the goal it serves is not met on any shipped machine. Nothing in the measure needs it either: its one readout row counts refusals, and the frame names no repository on the first machine that set a limit (claude-tweaks sets none, dispatch declares none). The smallest version drops it from this order, or ships it as a slot fix that does not depend on the lane's mode.
> WHY: Two issue fixes ride on a mode that may be switched off by the verdict, so they would be built, counted as delivered, and then be inactive everywhere.
Outcome: changed — the 90-second bound and exit 75 leave this order; #5168 and #5210 stay with their own records (storyboard, Scene 5; Frame goal 8)

## 4.9 — smallest — minor
> NOTE: minor
> WHERE: Scene 6, `queue-pull.js --rank --wait-lane 240`, and the Measure's "the lane's hold and the claim hold together"
> NOTE-TEXT: The measure cannot show the claim hold earning its place: time to verdict starts at asking for a heavy run, so a held claim is outside it, and the comparison at equal demand nets out the demand the hold removes. The smallest version that meets the measure ships `ct-lane state` and leaves the queue-pull hold until after the verdict. Dropping it loses the second half of the signal goal, so dispatch would keep starting flows into a full machine during the holding week.
> WHY: The hold stays or goes on no evidence, since the readout shows only its cost (claims held and for how long), and a bad verdict could not be traced to the lane or to the claim hold.
Outcome: changed — the claim hold stays, since the order's topic asks that dispatch reads the signal; the readout gains the minutes per day the lane was congested, per phase, which is the figure the hold should lower (storyboard, Scene 10; Frame Measure)

## 4.10 — smallest — minor
> NOTE: minor
> WHERE: Scene 2, "until that earlier call has waited 60 seconds; after that nothing passes it"
> NOTE-TEXT: The anti-goal that no waiter is passed over indefinitely is already met by the rule that every run starts within 4 minutes, with room or not. The 60-second no-pass rule is a second fairness mechanism that no goal asks for. Dropping it (plain first-fit) loses some heavy runs starting with room rather than without, which the "started without room" count would show.
> WHY: A queue-ordering rule with its own threshold is built and tested without the frame saying what it protects beyond what the 4-minute cap already does.
Outcome: declined — same reason as 3.10: without the rule a full suite is passed by every lighter run until its wait runs out, and then starts without room

## 4.11 — smallest — minor
> NOTE: minor
> WHERE: Scene 2, the status line `waiting for the machine lane` and the line shown to the person after a 30-second wait
> NOTE-TEXT: No goal asks that a person watching a session be told about a wait; the goals ask that the lane answers anything that asks, which `ct-lane` does. The status text also rests on a premise listed as not yet probed, and the person line on one read in the documentation only. Dropping both loses the explanation for a pause seen in a watched session, which `ct-lane` still gives on request.
> WHY: Two display surfaces with unproven platform support sit on the hook's waiting path, where a failure costs more than the message is worth.
Outcome: changed — both display surfaces are dropped, as in 4.4 (storyboard, Scene 2)

## 4.12 — smallest — minor
> NOTE: minor
> WHERE: Scene 3 `ct-lane weights --forget` and `--all`, and Scene 7 `ct-lane --all`
> NOTE-TEXT: The goals need `ct-lane state`, `ct-lane mode` and a log that is enough on its own; the long views restate what the log holds. `--forget` is a hand correction in a design whose goal is that nothing is kept correct by hand, and rows already re-learn from recent runs and the 7-day re-look. Dropping them loses a live look at who is waiting and a quick fix for a row a person knows is wrong.
> WHY: The command surface grows to five or more forms to keep in step with the log's shape, and `--forget` invites the hand upkeep the frame rules out.
Outcome: changed — `--forget` is dropped: rows re-learn from recent runs and the 7-day re-look. The `--all` views stay, as ruled for 1.12 and 2.9 (storyboard, Scene 3)

## 4.13 — ownership — serious
> NOTE: serious
> WHERE: Scene 3, "Nominated by length" against "Who writes the table"
> NOTE-TEXT: Nothing owns writing a nomination. The hook learns a call's length but "only reads the table", and the only table writer is a watcher that ends a run, which an unknown command's first run does not have. The same gap covers declared test commands, which are "known from the first run" with no named part putting them where the hook reads.
> WHY: In a repository with no heavy command yet (every undeclared repository on day one, dispatch included), no watcher ever runs, so no nomination reaches the table and nothing is ever learned or queued.
Outcome: changed — the hook that runs after a call writes the nomination: for a call of 5 seconds or more with a command the table does not hold, it adds the row as being measured, under the lane's lock. The test path writes the rows of a repository's declared test commands when it runs them. The watcher writes measurements and the judgement (storyboard, Scene 3)

## 4.14 — ownership — minor
> NOTE: minor
> WHERE: Scene 5 and Scene 11 ("the lane replaces it"), against Scene 9 and Scene 7's "any other slot holder"
> NOTE-TEXT: For a repository that set no limit, the machine's limit moves from the slot to the lane. The slot is taken inside the run by its own entry and fails closed; the lane is taken only at a session's Bash hook and fails open. A suite started from a person's terminal, with `CI` set, or while the lane is unavailable then has no limiter and no entry in demand; and the test path's choice to skip the slot rests on the lane's mode, with no owner when the mode is off or unreadable.
> WHY: On a holding machine these runs start side by side without bound, are invisible to `ct-lane state` and dispatch's hold, and the lane-unavailable case removes both limits at once.
Outcome: changed — the test path skips the default slot only when it finds a lane entry holding for the call it runs under. From a person's terminal, with the lane unavailable or off, where `CI` is set, or when the mode cannot be read, it takes the slot as today, so a run is always limited by one of the two (storyboard, Scenes 5, 9 and 11; Frame goal 7)

## 4.15 — ownership — minor
> NOTE: minor
> WHERE: "Each machine's lane has a mode, and only a person changes it"; Scene 10's `To switch: ct-lane mode holding` lines
> NOTE-TEXT: The mode decision belongs to the maintainer, but `ct-lane` is on the path inside every session and the scripts print the exact switch command. No part is shown telling a person's call from an agent's, and the hand-only records only stop dispatch claiming the reminder.
> WHY: An agent that reads the gate line, or finds a run slow to start, can flip the mode, which skips the replay gate or breaks a 7-day phase while the output still says "set by a person".
Outcome: changed — the plugin's hook refuses an agent's Bash call that changes the lane's mode and tells it the switch is a person's; a person types `! ct-lane mode …`, which is not an agent's tool call. That a person's `!` command does not pass through the hook is listed as not yet probed (storyboard, Scene 10 and Premises)

## 4.16 — ownership — minor
> NOTE: minor
> WHERE: The lane's log: Scene 4 (`watcher-gone` written by "the next reader"), Scene 5 (refusals), Scene 6 (`claim-held`), Scene 10 readout
> NOTE-TEXT: The log that owns the measure has no single writer. The watcher writes closing lines, any concurrent reader may write the same `watcher-gone` line with only the table rewrite said to be under the lock, and queue pull writes `claim-held`. The readout also counts refusals and "most for one caller" from this log, though the limit is "not the lane's" and no part is named writing a refusal there or tying a re-ask to its first asking.
> WHY: Duplicate closing lines inflate run counts, and a refused call logs as a finished 90-second run, so time from first asking to verdict in limit-setting repositories reads shorter than it was.
Outcome: changed — a run's closing line is written by whoever removes its entry, and removing an entry succeeds for one process only, so the line is written once. The log's writers are named: the watcher (run lines), the remover of a dead entry (a watcher-gone line), queue pull (claim-held lines). Refusal lines no longer exist (storyboard, Scenes 4 and 6)

## 4.17 — ownership — minor
> NOTE: minor
> WHERE: Scene 3, "Their weight is the workers the test path gives them"; Scene 1, "the hook waits for them"
> NOTE-TEXT: For a declared test command, the weight is decided by the test path inside the call (worker count, the slot's three lanes, the small-run rule), but the hook must take that weight before the call starts. The storyboard does not say where the hook gets the figure or which side wins when they differ; cost likewise has two sources, the watcher's CPU reading and the test path's cost line.
> WHY: The hook holds a weight the run does not use, or too little, so the lane's room, the demand signal and the `ct-lane weights` rows disagree with what the test path actually ran.
Outcome: changed — for a declared test command the hook takes the weight in the row the test path wrote at that command's last run, and the test path does not change the held weight during the run; a row that was wrong is corrected when the test path writes it again. Its cost comes from the test path's cost line only (storyboard, Scene 3)

## 4.18 — ownership — minor
> NOTE: minor
> WHERE: Measure and Scene 10, `lane-readout.js --coverage` ("heavy call time, by transcript")
> NOTE-TEXT: The 90% coverage gate needs a definition of heavy for the transcript side, and no owner is named for it. If it reuses the lane's own table, the lane is being checked against its own recognition, and the example's only miss category (sessions started before the build) suggests exactly that.
> WHY: Heavy runs the lane never learned (work inside Docker, commands behind a wrapper) drop out of both numerator and denominator, so a day counts at 90% and a verdict is issued while real heavy load went unseen.
Outcome: changed — coverage is defined on the transcripts alone: of the time spent in Bash calls of 30 seconds or more, the share spent in calls the lane ran through or had already judged. The report lists the largest not-heavy commands by call time, so a wrong judgement such as work inside Docker can be seen (storyboard, Scene 10; Frame Measure)

## 4.19 — token-cost — serious
> NOTE: serious
> WHERE: Scene 4, "How long a run waits" (wait plus usual run time reaches 4 minutes), and the frame's goal that a queued run never strands its caller
> NOTE-TEXT: The cap is the design's only bound on a subagent cache lapse, and it is computed from the usual run time with 60 seconds of margin. A run that hits the cap starts without room on a full machine, where the frame's own figures put run time at 5x usual (8 s to 41-44 s), and the model's generation time before the call also counts against the 5 minutes. A command that usually runs 4 to 5 minutes fits inside the cache today and is made to wait 4 minutes, so it always lapses.
> WHY: In sustained congestion the rule moves every waiting run to within seconds of the 5-minute edge. Each crossing re-writes the subagent's whole context at uncached price, a cost that grows with context size and that 86-91% of callers (subagents) are exposed to.
Outcome: changed — the usual run time is the 90th percentile of a command's recent runs, so it grows when the machine is slow, and the budget for wait plus run is 4 minutes 30 seconds, which leaves 30 seconds under a subagent's cache. A run that starts without room on a full machine can still run long and lapse the cache; that is counted (4.20) and accepted as a risk (storyboard, Scene 4; Frame goal 8 and Measure)

## 4.20 — token-cost — minor
> NOTE: minor
> WHERE: Measure (cross-check "heavy calls that took longer than 5 minutes", the switch-off rule) and the Scene 1 log line
> NOTE-TEXT: Token cost appears only as a count of calls over 5 minutes, which is named in the verdict line but never changes the verdict, and is not weighted by how large the lapsed context was. The log line shown carries no agent id or subagent flag, so the subagent/main split cannot come from the lane's log as the last goal claims.
> WHY: Holding can be kept on a faster median while spending more tokens, with no threshold to stop it. The one token cross-check needs transcripts or a field the storyboard does not show.
Outcome: changed — the verdict has two conditions: holding stays only if it is faster above the knee and no more subagent calls per 100 heavy runs crossed 5 minutes than while recording. The log line carries whether a subagent or a main session asked (storyboard, Scenes 1 and 10; Frame Measure)

## 4.21 — token-cost — minor
> NOTE: minor
> WHERE: Scene 5, the exit 75 answer ("Ask again, or do other work first", no ticket, no place kept)
> NOTE-TEXT: Each refusal costs a full agent turn (context re-read plus the roughly 90-token message) after a 90-second wait. With no place kept and a 6-minute holder, one caller needs four or more turns, and more with every other waiter. Nothing bounds turns per caller; the readout only reports the maximum afterwards.
> WHY: Turn cost grows with contention in exactly the repositories that set a limit. "Do other work first" also invites unbounded side work from an agent that has nothing else assigned.
Outcome: changed — no refusal exists in this order, so no turn is spent on one (storyboard, Scene 5)

## 4.22 — token-cost — minor
> NOTE: minor
> WHERE: Scene 11, "What agents are told"
> NOTE-TEXT: The rule that an agent never retries or backgrounds a slow-starting run lives in skill text, but most heavy runs are typed by subagents, which see only their dispatch prompt. The storyboard does not say whether the rule is inlined into every dispatch prompt (a per-subagent cost that grows with fan-out) or left out. It also does not say whether wording that is "true in every mode" is longer or shorter than the slot-lane text it replaces.
> WHY: Either the per-dispatch and per-skill-load cost rises by an unstated amount, or the callers who matter never receive the rule and spend turns retrying a run that was only queued.
Outcome: changed — agents need no new rule: a run that starts late looks the same to an agent as one that starts at once. Skill text only loses its wording about slot lanes, the wait line and the small-run rule where a machine holds, and nothing is added to dispatch prompts (storyboard, Scene 11)

## 4.23 — token-cost — minor
> NOTE: minor
> WHERE: Scene 6, `queue-pull.js --rank --wait-lane 240` under a 5-minute time limit
> NOTE-TEXT: The claim hold waits up to 240 seconds and then ranks inside the same call, in the drain session, which typically has the largest context. That leaves under 60 seconds for ranking and model generation before a 5-minute cache or the call's time limit is passed. A drain that picks several records repeats this per pick.
> WHY: A hold that reaches 4 minutes (3 of 12 in the example) can lapse the orchestrator's cache or push the call to the background, where reading its result costs extra turns.
Outcome: changed — a held firing waits 3 minutes at most, leaving 2 minutes of its 5-minute time limit for ranking (storyboard, Scene 6; Frame goal 5)

## 4.24 — token-cost — minor
> NOTE: minor
> WHERE: Scene 2 (the line shown "to the person, not the agent" after a 30-second wait), Scene 9 (the once-per-session warning), and Premises (person line read in documentation, not probed)
> NOTE-TEXT: The claim that waiting costs the agent zero tokens rests on an unprobed channel, and the storyboard does not say where the person's line goes when the waiting call is in a subagent, where nobody is watching. It also does not say whether "once per session" for the warning means once per subagent.
> WHY: If either line lands in the transcript, every wait of 30 seconds or more adds text to a subagent's context that is re-read on each later turn, in the busiest periods and for no reader.
Outcome: changed — no line is shown per wait. A lane that cannot be used is reported by the session-start line the plugin already prints and by `ct-lane`, once per session (storyboard, Scene 9; Frame anti-goal 4)

## 4.25 — introduction — serious
> NOTE: serious
> WHERE: Goals ("A queued run never strands its caller ... takes in #5168 and #5210", and the #5169 answer) against Scene 5 and Scene 10
> NOTE-TEXT: The 90-second bound, the no-ticket refusal and the end of the default slot wait exist only on a machine that holds. This order ships recording everywhere, so on day one nothing changes for these three records on any machine. On the first machine they arrive only after 7 counted days and a replay, and leave again if the verdict switches holding off.
> WHY: The order would be reported as taking in three records whose behaviour no installed user gets, and a negative verdict withdraws the fixes together with the experiment.
Outcome: changed — the order no longer claims #5168 and #5210; they stay with their own records for the slot wait that remains. The #5169 answer is stated for machines whose lane holds, and the order ships the lane off (storyboard, Scenes 5 and 11; Frame goals 7 and 8)

## 4.26 — introduction — serious
> NOTE: serious
> WHERE: Scene 11, "The day a machine first holds", and the `ct-lane mode holding` answer in Scene 10
> NOTE-TEXT: The only warning that unset-limit suites may now run side by side is one line in a gate report, once per repository, after the switch. It goes to whichever agent runs the gate first, not to the person who typed the switch, and the switch answer names no affected repository. The replay uses CPU stand-ins, so it cannot show a database or port collision beforehand.
> WHY: Other sessions in that repository see failures that look like ordinary test failures with no mention of the lane, so agents chase or "fix" them and stop at test gates before anyone sets `concurrency.suiteSlots`.
Outcome: changed — the person who switches sees the affected repositories first (4.3), and a gate whose test check fails in a repository that set no limit while another suite of that repository ran at the same time says so in its report, with the other worktree's name and how to set a limit (storyboard, Scenes 10 and 11)

## 4.27 — introduction — minor
> NOTE: minor
> WHERE: Scene 11, "Any machine, day one" (the line printed once at the first session start on a machine)
> NOTE-TEXT: On a machine running a fleet, the first session start after an update is most likely a headless dispatch firing or a subagent's parent. The once-per-machine line is then spent where nobody reads it, which leaves the release note as the only channel.
> WHY: A person finds watcher processes and a log of their commands without having been told, and never learns that `ct-lane` or `ct-lane mode off` exist.
Outcome: changed — the order ships the lane off, so nothing arrives unannounced and no arrival line is needed; the person who turns it on is the one who knows (storyboard, Scene 11)

## 4.28 — introduction — minor
> NOTE: minor
> WHERE: Measure ("This order ships recording as every machine's mode") with Scene 6 and Scene 10
> NOTE-TEXT: Outside the first machine nothing consumes recording: the claim hold needs holding, and the replay and readout live in `tools/`, which do not ship. Yet `ct-lane mode` offers holding to every user, without the gate the maintainer uses and without saying it is unproven.
> WHY: Every other user carries a watcher and a log line per heavy run for an experiment that runs once elsewhere. One who types `ct-lane mode holding` loses the default suite limit with no way to check that it helped.
Outcome: changed — the lane ships off on every machine. The maintainer types `ct-lane mode recording` on the first machine for the experiment; which mode the plugin ships with is decided after the verdict, in a later record. `ct-lane mode holding` says it is unproven until then (storyboard, Scenes 10 and 11; Frame Measure)

## 4.29 — introduction — minor
> NOTE: minor
> WHERE: Scene 11, "What agents are told", against Scene 5's exit 75 answer
> NOTE-TEXT: The reworded skill text says an agent never retries a run that is slow to start, while the new refusal says "Ask again". Nothing says what the verify gate does with exit 75 in an unattended run, where today it simply waits. Subagents typing runs in other repositories read none of that skill text.
> WHY: On the first holding day a refused gate may be read as a failed test step, or an agent may follow the no-retry wording and drop the run.
Outcome: changed — neither text exists now: no refusal says ask again, and no skill text says never retry (storyboard, Scenes 5 and 11)

## 4.30 — introduction — minor
> NOTE: minor
> WHERE: Scene 11, "Any machine, day one", and the Premises section
> NOTE-TEXT: Every premise about the hook, the shell process and CPU reading was probed on the Mac. Arrival names only Mac machines, CI and cloud sandboxes, and does not say what a Linux or Windows developer machine gets when recording switches on with the build.
> WHY: If the watcher cannot work on such a machine, Scene 9's warning appears in every session there from day one, and the user's only remedy is a mode command they may never have been told about.
Outcome: changed — nothing runs on a machine where nobody switched the lane on. Switching it on is refused on Windows in this order; Linux is allowed and listed as not yet probed (storyboard, Scene 11 and Premises)
