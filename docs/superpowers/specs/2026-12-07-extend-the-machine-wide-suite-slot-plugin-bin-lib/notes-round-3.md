# Perspective notes — round 3
Status: done

## 3.1 — user — serious
> NOTE: serious
> WHERE: Scene 6 and Scene 10 (claim hold on in both modes), Scene 11 ("In recording mode the lane is silent"), frame Measure ("claims held ... has no control of its own")
> NOTE-TEXT: The maintainer is told recording mode "makes nothing wait" and is silent, yet from day one dispatch's drain firings hold claims for up to 10 minutes whenever demand is above capacity, which the frame says is ordinary use. No command shown turns the claim hold off: `ct-lane mode recording` keeps it, and `ct-lane` (Scene 7) has no line for firings that are holding.
> WHY: The first thing the maintainer meets is drains that claim nothing for 10 minutes, with nothing in `ct-lane` or on the hub board saying why. If the hold costs more than it saves, the only way out is to remove the build.
Outcome: changed — dispatch's claim hold belongs to holding mode only, so a machine that records changes nothing for anyone, and `ct-lane mode recording` switches the hold off. Each held wait is a line in the lane's log, and `ct-lane` counts claims held today (storyboard round 4, Scenes 6, 7 and 10; Frame goal 5 and Measure)

## 3.2 — user — serious
> NOTE: serious
> WHERE: Scene 2 ("A person sees the wait in ct-lane"), Scene 4, Scene 11 ("A machine whose mode changes through an update")
> NOTE-TEXT: While a heavy call waits up to 4 minutes in the hook, the storyboard shows nothing on screen for the person watching that session. It does not say whether `! ct-lane` can be typed while that session's own call is pending. The only notice that a machine started holding is one line at the first session start after the update, which may be a headless or subagent session nobody reads.
> WHY: A person who was never told sees a build or test call sit with no output and reads it as a hang. Stopping it drops the entry, so the retry starts its wait and its 60-second protection from zero.
Outcome: changed — while the hook waits, the session's spinner text says the call is waiting for the machine lane; after a wait of 30 seconds or more the person, not the agent, gets one line saying how long it waited. The lane's queue can be read from any other session. A stopped call loses its place, which the spinner text makes unlikely (storyboard round 4, Scenes 2 and 4)

## 3.3 — user — minor
> NOTE: minor
> WHERE: Scene 5, the refusal text an agent reads
> NOTE-TEXT: The refusal tells the agent to ask again but not how long the holder's suite usually runs, what the time is now against "held since 10:02:11", or how many times asking again is reasonable. It says "the same call" while the place is keyed on the caller, so an agent cannot tell whether a reworded call keeps its place. Each re-asking is another wait of up to 4 minutes.
> WHY: An agent with a turn budget cannot choose between asking again, doing other work or reporting blocked. It may loop through many 4-minute refusals behind a long suite, or run the tests under a command the limit does not cover, which is what the limit exists to prevent.
Outcome: changed — the hook refusal is gone. A run that waits on a limit its repository set ends after 90 seconds with exit 75, and its text gives the time now, the holder, how long the holder's suite usually runs, and says the agent can ask again or do other work first (storyboard round 4, Scene 5)

## 3.4 — user — minor
> NOTE: minor
> WHERE: Scene 10, the experiment steps (two reminder records, `lane-replay.js`, "days count from the first day at 90% or more")
> NOTE-TEXT: The reminders say day 7 and day 14, but counted days start only when the lane sees 90% of heavy call time, and nothing shown tells the maintainer during the recording phase whether counting has started or how many days are counted. The replay's gate prints the switch command without checking that. The replay also needs about 45 quiet minutes on a machine that normally has 20-26 busy actors, and nothing says how to keep the fleet off it or what a stopped replay leaves behind.
> WHY: The maintainer can switch to holding on calendar day 7 with too few counted recording days and learn it only from "no verdict" at the readout. The experiment is meant to run once.
Outcome: changed — `node tools/lane-readout.js --coverage` prints, on any day, each day's coverage and how many recording days count; the two reminders speak of counted days. The maintainer pauses dispatch by hand for the replay's quiet 45 minutes, and a stopped replay leaves nothing behind (storyboard round 4, Scene 10)

## 3.5 — user — minor
> NOTE: minor
> WHERE: Scene 9 (the lane cannot be used), Scene 6 ("A reader that gets no answer treats the lane as not congested")
> NOTE-TEXT: The failure is told once to whichever session hit it, usually an agent that can do nothing with it. What `ct-lane` prints for the maintainer when the lane is unusable is not shown. After the experiment's readout, which is a one-time `tools/` script, nothing surfaces heavy runs the lane did not see.
> WHY: A lane that is broken on a machine looks the same to the maintainer as a machine that is not congested, so it can stay off for weeks unnoticed.
Outcome: changed — when the lane cannot be read, `ct-lane` says it is unavailable and why, where a quiet machine would say not congested (storyboard round 4, Scene 9)

## 3.6 — user — minor
> NOTE: minor
> WHERE: Scene 3, the `ct-lane weights` table and the naming rule
> NOTE-TEXT: The table writes `pnpm … exec tsc --noEmit` with the filter elided but `pnpm --filter web build` with it kept, so a reader cannot tell whether runs in different packages or directories share one name and one weight. A row the maintainer knows is wrong (the Docker known limit, or a pooled name) only reports itself, with no shown way to tell the lane or force a fresh look before the 7 days pass.
> WHY: The maintainer misreads which runs a weight covers. Once runs move into containers, the maintainer watches a heavy command sit as "not heavy" with nothing to do about it.
Outcome: changed — a command's name keeps every word except numbers and file paths, and the table prints names in full, so two packages are two rows; `ct-lane weights --forget "<command>"` makes the lane measure a command afresh (storyboard round 4, Scene 3)

## 3.7 — smallest — serious
> NOTE: serious
> WHERE: Scene 5 (a repository's own limit, taken in the hook) against Scene 11's 14-day exception and the measure's cross-check "callers refused on a repository's own limit"
> NOTE-TEXT: Scene 11 says that in holding mode, while an older build was seen in the last 14 days, a repository with its own limit keeps using the old slot with today's wait line. The install itself puts an older build on the first machine at about day 0, so for the holding phase (about days 7 to 14) Scene 5's refusal, kept place and watcher release would not run there. The smallest version keeps the old slot as the repository's own limit and adds Scene 5 after the verdict; that postpones goal 8's "refused with an answer the caller can act on" and the #5168/#5210 fix for those suites.
> WHY: The order builds two implementations of one limit, and the experiment that decides the order never exercises the new one. The readout's "3 callers refused" could not be produced as drawn, and Scene 5 would first run unobserved, after the verdict.
Outcome: changed — one implementation of a repository's limit: the slot the test path and the gate take today, in the same lock directory and the same way on every build. The hook has no part in it, and the experiment's holding week measures exactly this (storyboard round 4, Scenes 5 and 11; Frame goal 7)

## 3.8 — smallest — minor
> NOTE: minor
> WHERE: Scene 5, "The place in line is an entry with no process, kept for 10 minutes after the caller's last asking"
> NOTE-TEXT: The goals ask only for a refusal the caller can act on, and goal 8 says a waiter whose process is gone leaves nothing behind; the kept place is exactly such an entry. Round 3 already removed the kept place on the machine lane. Dropping it here loses the "you are 2nd in line" text and ordering among refused callers, in a case the readout expects about three times in seven days.
> WHY: It adds processless state with its own key (session and agent), its own expiry and its own cleanup, for a rare case, and it sits against the goal it serves.
Outcome: changed — no kept place exists: a run that gives up its wait on a repository's limit leaves no ticket, as the slot's bounded wait does today (storyboard round 4, Scene 5)

## 3.9 — smallest — minor
> NOTE: minor
> WHERE: Scenes 8, 10 and 11: the shipped mode, the mode file written by the newest installed build, and the update line "this machine's lane now holds heavy runs (the shipped mode since 6.210.0)"
> NOTE-TEXT: The readout says making holding the shipped mode "is the next record", yet this storyboard already draws that flip. The smallest version is: recording unless a person ran `ct-lane mode holding`, plus the "set by a person" marker. Dropping the rest loses nothing during the experiment; the second machine needs one typed command until that next record ships.
> WHY: The flip-by-update path is built before the verdict that decides whether it is ever used, and it is the one path that changes a machine's behaviour without anyone asking.
Outcome: changed — this order ships recording as every machine's mode and a person's switch. No update changes a machine's mode. Making holding the shipped mode is a later record, after the verdict; until then the second machine needs `ct-lane mode holding` typed once (storyboard round 4, Scenes 8 and 10; Frame Measure)

## 3.10 — smallest — minor
> NOTE: minor
> WHERE: Scene 2, "until that earlier call has waited 60 seconds; after that nothing passes it"
> NOTE-TEXT: The 4-minute start-anyway rule already meets the anti-goal that no waiter is passed over indefinitely, so nothing in the goals needs the 60-second bar. Plain first-fit would drop it. The loss is that a weight-4 run on a busy machine would more often wait the full 4 minutes and start without room.
> WHY: It is a second hand-set constant in the queue order whose value nothing in the frame names. The replay could show whether it is needed before it is built.
Outcome: declined — without the rule the heaviest runs, a full suite at weight 6 above all, are passed by every lighter run and wait the full bound every time; those are the runs whose waits the problem statement measures

## 3.11 — smallest — minor
> NOTE: minor
> WHERE: Scene 11, "A machine-limit setting that is still set": `CT_TEST_SUITE_SLOTS` "and the two like it limit the suites of the sessions that carry them"
> NOTE-TEXT: Goal 7 names one repository limit, `concurrency.suiteSlots`. Reading the three environment settings as a limit on "the sessions that carry them" adds a third scope, neither the machine nor the repository. The smallest version treats `verify-suite-slots` as the repository's limit and lets the environment settings stop limiting, with the one printed line; the loss is that a person who set one to protect a shared database or port has to move it by hand.
> WHY: A per-session-group limit needs its own holder set, its own waiting and its own display in `ct-lane`, for settings the same scene tells people to move away from.
Outcome: changed — `CT_TEST_SUITE_SLOTS` and the two like it stop limiting once the lane holds. Only claude-tweaks' own test runner ever read them, and it prints one line when one is set (storyboard round 4, Scene 11)

## 3.12 — ownership — serious
> NOTE: serious
> WHERE: Scene 5 (the hook takes the repository's limit), Scene 1 (the test path under a holding call takes nothing), Scene 9 (lane unusable, the run starts anyway)
> NOTE-TEXT: The repository's own limit guards a shared database or ports and "is never passed", but its only owner is the hook in front of the call, which fails open by design. The test path inside the call owns nothing in holding mode. Nothing says who holds the limit when the lane directory cannot be read, when the hook runs out of time, or when a suite starts outside a session's Bash call.
> WHY: Two suites run against one database with neither refused, and the result reads as a flaky test. The anti-goal "the lane failing never blocks a run" and the claim "never passed" both govern this case, and the storyboard does not say which wins.
Outcome: changed — a limit a repository set is owned by the run's own entry (the test path or the gate), inside the call, and fails closed as it does today: a lock directory it cannot use ends the run with an error and starts nothing. The hook and the lane's fail-open rule do not touch it (storyboard round 4, Scene 5)

## 3.13 — ownership — serious
> NOTE: serious
> WHERE: Scene 11, "while an older build has been seen on the machine in the last 14 days", and the anti-goal that a repository's own limit holds between an older and a newer build
> NOTE-TEXT: Nothing owns the "older build seen" fact. An older build cannot announce itself; it only leaves frozen-shape tickets in the old lock directory, and under this same exception newer builds write tickets there too. It is also unsaid who holds the machine weight for a newer build's suite under the exception: the hook's entry, the old ticket counted at its worker bound, or both.
> WHY: If newer tickets count as sightings, the exception keeps itself alive and Scene 5 never applies. If they do not, an older session that takes no slot for 14 days later starts a suite beside a newer one on the shared database. The suite may also be counted twice, or hold 6 cores of lane weight while it idles in the old queue.
Outcome: changed — no older-build-seen fact is needed, because every build uses the same slot the same way. A slot holder that sits under a call the lane already holds for is not counted twice; any other slot holder is counted at its worker bound (storyboard round 4, Scenes 7 and 11)

## 3.14 — ownership — minor
> NOTE: minor
> WHERE: Scene 3, the three learning steps and the `ct-lane weights` table
> NOTE-TEXT: The hook nominates and the watchers measure, but no part is named as the one that judges a command heavy, writes its weight, counts "three runs", or re-opens a "not heavy" verdict after 7 days. The hook must read the result without starting a process, so someone must write the table it reads.
> WHY: Concurrent watchers each decide from their own view, so ten agents typing a new command at once all run outside the lane with no rule for which three count. The goal "nothing is kept correct by hand" rests on a table that nothing is said to maintain.
Outcome: changed — the watcher that ends a run appends its measurement to the log and rewrites that repository's weights table from the log, under the lane's lock; the hook only reads the table. The first three measured runs judge a command, extra runs that overlap them are measured too, and the hook treats a not-heavy row older than 7 days as unknown (storyboard round 4, Scene 3)

## 3.15 — ownership — minor
> NOTE: minor
> WHERE: Non-goal on order 6625's cost lines, Scene 1 log line (`cpuMs`), Scene 3 known limit, Scene 6 `repositoryHeavy`
> NOTE-TEXT: A run's cost has two owners: the test path's cost lines, which the frame says this order builds on, and the watcher's own CPU reading, which the storyboard writes to the lane's log. The watcher sees little CPU for work inside Docker, and `repositoryHeavy` is computed from the lane's log alone.
> WHY: The two records disagree for the same run once suites move into the container. A repository with heavy containerised suites then reads as not heavy, and queue pull never holds a claim for it.
Outcome: changed — for a declared test command the weight and the cost come from the test path (its workers and its cost line), not from the watcher. A repository is heavy by the lane weight its worktrees held over time, so suites that run in a container count (storyboard round 4, Scenes 3 and 6)

## 3.16 — ownership — minor
> NOTE: minor
> WHERE: Scene 11, "A machine-limit setting that is still set", against Scene 5
> NOTE-TEXT: The repository's own limit now has three sources (`concurrency.suiteSlots`, policy `verify-suite-slots`, and `CT_TEST_SUITE_SLOTS` with the two like it) and no stated precedence. The env form belongs to a session, not a repository, so two sessions in one repository can carry different limits.
> WHY: The session without the variable sees no limit and starts a suite while the session with it believes it holds the only place. Scene 5's line and refusal text ("you are 2nd in line") then describe a queue that only some callers are in.
Outcome: changed — a repository's limit has two sources with today's precedence: `concurrency.suiteSlots`, then the `verify-suite-slots` policy key. Environment settings are not a source (storyboard round 4, Scenes 5 and 11)

## 3.17 — ownership — minor
> NOTE: minor
> WHERE: Scene 10, `tools/lane-replay.js`, against "the lane's own log is enough to measure it"
> NOTE-TEXT: The replay runs about 96 stand-in heavy runs twice, once holding, on a machine whose mode is recording and which "no script changes". It is unsaid whether it uses the machine's real lane, log and weights or a private copy, and who owns the stand-ins' log lines.
> WHY: If it uses the real lane, synthetic runs land in the log the readout uses as its baseline and in the 7-day figures behind `repositoryHeavy` and learned weights. It would also have to hold on a machine whose mode it is forbidden to change.
Outcome: changed — the replay runs in a lane directory and log of its own, its stand-ins never enter the machine's log or weights, and the machine's mode is not touched (storyboard round 4, Scene 10)

## 3.18 — token-cost — minor
> NOTE: minor
> WHERE: Scene 4, "The 4 minutes are chosen so that a waiting subagent's 5-minute prompt cache does not lapse during the wait alone"; Measure, cross-check "heavy calls that took longer than 5 minutes from asking to end"
> NOTE-TEXT: The bound protects the cache only for runs that finish within about 60 seconds of starting. Scene 4's own example (240 s wait, then a 131 s run) is 371 s, so the subagent's whole context is re-sent uncached on its next turn. The cross-check counts such calls but has no threshold, plays no part in the verdict, and does not separate subagent callers from others.
> WHY: Holding can win on median time to verdict while the full test runs, which wait longest and run longest, cross 5 minutes more often. The verdict would still say holding, and the largest single token cost in the design would be unbounded and unweighed.
Outcome: changed — a call waits only until its wait plus the command's usual run time reaches 4 minutes; a command that usually runs longer than that waits 4 minutes. The readout splits calls over 5 minutes into subagent and main-session calls, and the verdict line names a rise (storyboard round 4, Scenes 4 and 10; Frame goal 8 and Measure)

## 3.19 — token-cost — minor
> NOTE: minor
> WHERE: Scene 5, the refusal after 4 minutes and "Ask again with the same call"
> NOTE-TEXT: Each refusal costs the caller one model turn (its whole conversation re-read) plus the refusal text, and nothing bounds how many times one caller is refused. The count grows with the caller's place in line and the length of the suites ahead of it. The cross-check counts "callers refused", not refusals per caller.
> WHY: In a repository with a one-at-a-time limit and long suites, a run several places back pays a turn every 4 minutes for as long as it waits. The readout cannot show this, because it counts the caller once.
Outcome: changed — the readout counts refusals on a repository's limit and the most for one caller (storyboard round 4, Scene 10; Frame Measure)

## 3.20 — token-cost — minor
> NOTE: minor
> WHERE: Scene 6, `node bin/queue-pull.js --rank --wait-lane 150`, made "at most four times"
> NOTE-TEXT: A held firing spends up to four model turns, each re-reading the drain session's context, and each firing pays this independently. The storyboard does not say the call carries a time limit above 150 s. Under a shorter limit the premises say the call moves to the background, which adds turns to fetch its answer.
> WHY: When the lane stays congested, which the frame says is ordinary use, every firing pays four turns and then claims anyway. The hold has no control of its own, so that turn cost is never set against a benefit.
Outcome: changed — a held firing waits once, in one call of at most 4 minutes with its time limit set above that, then claims. The hold is 4 minutes at most, not 10 (storyboard round 4, Scene 6; Frame goal 5)

## 3.21 — token-cost — minor
> NOTE: minor
> WHERE: Scene 11, "The gate's report and `ct-lane` print one line" for a machine-limit setting that is still set
> NOTE-TEXT: The line is added to every gate report an agent reads, in every run, until a person moves or removes the setting, and nothing bounds the repetition. It is also worded as an instruction ("Move it to … or remove it"), and its reader is usually an agent partway through unrelated work.
> WHY: It is a small token cost on every gate run for as long as the setting stays. It also invites an agent to spend turns editing configuration outside its task.
Outcome: changed — no line is added to gate reports for a limit that is set: the policy key stays a valid way to set a repository's limit (storyboard round 4, Scene 11)

## 3.22 — token-cost — minor
> NOTE: minor
> WHERE: Scene 9, "The hook warns the session once" next to "Nothing has to remember the failure"
> NOTE-TEXT: Warning once needs something to remember that the warning was given, and the storyboard says nothing remembers. It also leaves unsaid whether "once" is per session, per subagent or per call.
> WHY: If the warning cannot be remembered while the lane's directory is unusable, it repeats in the session's messages on every heavy call, in every subagent, in exactly the state where it changes nothing.
Outcome: changed — the warning is given once per session and remembered in the session's own temp folder, not in the lane's directory (storyboard round 4, Scene 9)

## 3.23 — token-cost — minor
> NOTE: minor
> WHERE: Scenes 3, 7 and 11, the `ct-lane` and `ct-lane weights` displays and "`! ct-lane` is how to tell it is on"
> NOTE-TEXT: Typing `! ct-lane` in a session puts the display into that session's context, where it is re-read on every later turn. No row limit is stated: the weights table keeps a row for every nominated command, not-heavy ones included, and the waiting list grows with the queue.
> WHY: The recommended way to check the lane costs more tokens the longer the lane has been learning and the busier the machine is, and the storyboard shows no short form for the "is it on" question.
Outcome: changed — `ct-lane` prints one summary line by default and the lists with `--all`; `ct-lane weights` prints heavy commands only, 20 rows at most, and the rest with `--all` (storyboard round 4, Scenes 3 and 7)

## 3.24 — introduction — serious
> NOTE: serious
> WHERE: Scene 11 "A machine-limit setting that is still set", and "What a reader of this should know is gone" (the unset default of one suite at a time)
> NOTE-TEXT: The move-it-or-remove-it line is printed only where a person set a limit. A repository that never set one, because the default of one suite at a time already kept its suites apart, gets no line. On the day its machine holds, its suites start running side by side.
> WHY: Suites that share a port or database but never declared `concurrency.suiteSlots` start colliding on the switch day, on the maintainer's machine or on any user's machine an update flips. It shows only as flaky failures, with nothing pointing at the lane.
Outcome: changed — when a machine's lane first holds, the gate prints one notice per repository that set no limit, saying its suites may now run side by side and how to set a limit. A repository whose suites collide and that never set a limit is accepted as a risk: the unset default was the machine's limit, and it already let a quick, a subset and a full run go side by side (storyboard round 4, Scene 11; Frame goal 7)

## 3.25 — introduction — serious
> NOTE: serious
> WHERE: Scene 11 "A session still on an older build" (the 14-day exception), against Scene 10's 7-day holding phase and the readout's "callers refused on a repository's limit: 3"
> NOTE-TEXT: Holding starts about 7 days after install, so an older build was seen within 14 days for the whole holding week. Suites of a repository with its own limit therefore keep the old machine-wide slot all week, and Scene 5 never runs, yet the example readout counts 3 Scene 5 refusals. The storyboard also does not say how an older build is "seen", since an older build writes nothing new.
> WHY: The holding week measures a mix of old and new for those suites, so the verdict covers an arrangement that only begins after the experiment ends. If "seen" cannot be observed, the exception either never ends or never applies, and in the second case the limit is not kept between builds.
Outcome: changed — the 14-day exception is gone, so the holding week measures what ships; the example readout's refusal row now comes from Scene 5 as drawn (storyboard round 4, Scenes 10 and 11)

## 3.26 — introduction — minor
> NOTE: minor
> WHERE: Scene 10 "The recording days count from the first day the lane sees 90%", and Scene 11 "day one" and "Sessions started before the build"
> NOTE-TEXT: The share of heavy call time the lane sees appears only in the day-14 readout. Nothing in the first days says which sessions or repositories are unseen (older hook, plugin not loaded there, command still being measured), or whether sessions and subagents in dispatch's worktrees load the plugin at all. The "replay and switch on day 7" reminder is also fixed to a date, while the count starts on a day nobody is told about.
> WHY: The maintainer can restart sessions, wait 14 days and get "no verdict: 71%", with no earlier chance to fix coverage. He can also switch to holding on day 7 after fewer than 7 counted recording days.
Outcome: changed — same change as 3.4; the coverage report also lists the sessions whose heavy calls the lane did not see, with repository and plugin build (storyboard round 4, Scene 10)

## 3.27 — introduction — minor
> NOTE: minor
> WHERE: Scene 6 and Scene 10 "The signal and queue pull's hold are on in both modes"
> NOTE-TEXT: The claim hold is the one behavior that changes on day one, for every user of the plugin. It is not behind the replay gate, `ct-lane mode` does not switch it off, and the storyboard does not say what `repositoryHeavy` answers before 7 days of log exist. The only notice is the `machine-busy` line inside a drain firing's own output.
> WHY: On a small or constantly busy machine every drain firing can lose up to 10 minutes from the first day. The person finds out only by reading a firing's transcript, and has no stated way to stop it short of removing the build.
Outcome: changed — same change as 3.1; on a machine with no log yet, no repository reads as heavy, so nothing is held until the log shows it (storyboard round 4, Scene 6)

## 3.28 — introduction — minor
> NOTE: minor
> WHERE: Scene 11 "day one" and "A machine whose mode changes through an update", and Scene 8's shipped mode
> NOTE-TEXT: Nothing announces the lane when it arrives. In recording it is silent, and `! ct-lane` helps only someone who already knows the name; whether `ct-lane` is on the path outside a session, where Scene 10 types it, is not said. Users other than the maintainer first hear of it from one line at one session start, when an update turns their machine to holding on the verdict of a different machine.
> WHY: Those users get Bash-call timing, watcher processes and a command log without knowing. Later their heavy runs wait up to 4 minutes, and a line that scrolled past in one session is their only clue to the cause and the off switch.
Outcome: changed — the first session start on a machine after the build arrives prints one line saying the lane records heavy runs there and names `ct-lane` and `ct-lane mode off`; the release note says the same. `off` is a third mode in which the hook does nothing for the lane (storyboard round 4, Scenes 10 and 11)

## 3.29 — introduction — minor
> NOTE: minor
> WHERE: Scene 2 "The agent sees no difference", and "What a reader of this should know is gone" (slot lanes, the 20-second rule, today's wait line)
> NOTE-TEXT: The mode is per machine, but skill text and docs ship per build. The storyboard does not say what agents are told about the slot lanes, the wait line and the small-run rule while some machines record and others hold. In holding, a person watching a session sees a call sit for up to 4 minutes with nothing at the call saying why.
> WHY: Instructions written for one mode are wrong on machines in the other, so agents keep habits built around lanes that no longer hold. A person who has not learned `ct-lane` reads a silent 4-minute stall as a hang and stops the call.
Outcome: changed — skill text that tells agents about slot lanes, the wait line or the small-run rule is reworded to hold in both modes: a heavy run may start late, and an agent never retries or backgrounds a run because it is slow to start (storyboard round 4, Scene 11)
