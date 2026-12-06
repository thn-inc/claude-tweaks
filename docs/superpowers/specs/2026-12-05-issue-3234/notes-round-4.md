# Perspective notes — round 4
Status: done

## 4.1 — user — serious
> NOTE: serious
> WHERE: Storyboard, "Who owns what" (the read path's 200 ms rule) against scenes 2, 8 and 10
> NOTE-TEXT: The read path reads GitHub directly when the agent "does not answer within 200 ms", but three scenes have the agent taking longer than that. Scene 8 slows a read by 20 s (up to 2 min) "inside the call", scene 10 has the agent wait 2 s for the hub, and scene 2's first read includes a hub round trip to GitHub. Nothing says whether 200 ms means "the agent is there" or "the answer has arrived".
> WHY: Read as written, every slowed read, every first read and every slow-hub read drops to a direct, uncounted GitHub call. The session then spends the user token exactly when it is low, and the slowing never reaches it.
Outcome: changed — the storyboard's opening and scene 10: the agent has 200 ms to say "I have it", and after that the read path waits for the agent's answer however long a delay takes; only a missing acknowledgement sends the read path to GitHub directly

## 4.2 — user — serious
> NOTE: serious
> WHERE: Goal "No fleet-wide stop" against scene 8 (refused) and scene 6 ("budget low")
> NOTE-TEXT: The goal promises sessions "slow down or wait" and "do not all fail in the same minute". At 25%, every agent sees the same user-token count within the same minute, and every session's next unserved read fails outright. The failure text gives a reset time but does not say a nudge will follow, what to do meanwhile, or whether a wait that ended "budget low" must be issued again.
> WHY: A session that gets a failed call with no instruction will retry, try a way round the door, or abandon its step. Subagents and scripts die with their work, so the user still meets a simultaneous stop, only at 25% instead of 0%.
Outcome: changed — scene 8: the refusal says the session will be nudged at the reset, to end its turn, and not to retry or go around; scene 6: "budget low" says to run the wait again after the nudge; the pause of every session with an unserved read in the same minute is named in scene 8 as a risk, capped by the measure's three hours

## 4.3 — user — serious
> NOTE: serious
> WHERE: Scene 1, steps 1 and 2 (count and slow ships before the reader and before the view)
> NOTE-TEXT: For at least the week of step 1 the hub answers nothing, so every read, scripted and typed, is slowed under 30% and refused at 25%. The page that lists refused sessions and the maintainer's notification arrive only with step 2. The fleet that already ran dry in peak hours gets the cost with none of the saving.
> WHY: In a peak hour during steps 1 and 2 all reads stop with 1,250 calls still left, earlier than they stop today. The maintainer has no place to see which sessions were refused or whether they resumed.
Outcome: changed — scene 1: the agent ships with a safety net only (slow under 15%, refuse at 5%), and the maintainer raises the lines to 30% and 25% once hub answers have been on for every machine for a week; until the view exists the agent prints its counts and notifies on the machine

## 4.4 — user — minor
> NOTE: minor
> WHERE: Scenes 3 and 4 ("a session that has just written says when", "after its own push it says so") and scene 11's `ci-wait 3299`
> NOTE-TEXT: Writes and pushes do not pass the agent or the read path, and a `git push` is not a GitHub API call at all. So nothing shows how the read path learns that this session wrote, or when. A wait named by pull request number would take the head commit from a hub answer up to 10 s old.
> WHY: The common loop of push a fix, then wait at once, can resolve to the previous commit. The session is then woken immediately with "failed" for the commit it has just replaced, and reads that as its fix failing.
Outcome: changed — scenes 3, 4 and 6: the write time is gone; a claude-tweaks script that has just written or pushed marks its next read "fresh", which skips the 10 s window, and the wait always reads the pull request fresh first

## 4.5 — user — minor
> NOTE: minor
> WHERE: "Who owns what" (the one clause the model gets) and scene 6's wake line, against the anti-goal "an old answer taken as current"
> NOTE-TEXT: The example clause "from the hub, checked 10:22:33" names no commit and gives a clock time, not an age. A model that does not know the current time cannot turn that into "how old". The phrase "a merge reads GitHub itself" does not say who does the reading.
> WHY: The model can act on a result without the two facts the anti-goal requires. It may also answer the ambiguous phrase by typing its own `gh pr checks` before every merge, adding counted reads on the user token.
Outcome: changed — the storyboard's opening and scene 6: the clause names the commit and an age ("for 9f2c1ab, from the hub, checked 8 s ago"), and the wake line says the merge step re-reads GitHub itself, so do not re-check by hand

## 4.6 — user — minor
> NOTE: minor
> WHERE: Scene 12, the budget view
> NOTE-TEXT: The page shows that a switch is off and where the lines came from. No scene shows where the maintainer flips the per-machine switch, overrides the lines or sets the window's start date. The measure line shows only hours with refusals, not the lowest point the user token or an App reached in the window, and "did not pass an agent" lumps writes, merges, old sessions and timed-out fallbacks into one number.
> WHY: The maintainer cannot tell from the page whether the measure is passing, cannot tell a broken read path from ordinary writes, and has to find the controls this order owns somewhere the storyboard never shows.
Outcome: changed — scene 12: the lines, the switches per machine and the start of the measure window are set on the page; it shows the lowest point each identity reached in the window; "did not pass an agent" lists what it can contain and stays one number because nothing can split it

## 4.7 — smallest — minor
> NOTE: minor
> WHERE: Storyboard scene 12 (the budget view), with the nudge list of scene 8
> NOTE-TEXT: Goal 4 and the measure need only four things from the page: what is left per identity, the user token's spend by route (hub did not serve, typed, not enrolled, hub did not answer, did not pass an agent), the reader's paid and "not modified" counts, and the hours with a refused read. The smallest version would drop the "most GitHub calls" per-session list, the by-machine split, the "floor 34" split of the App's spend, the per-session nudged and resumed tracking, and the notification to the maintainer.
> WHY: Each dropped line needs its own reporting (per-session counts on the agent's wire, a "resumed" signal, attribution inside the hub's other App callers), which makes step 2 larger than its done-test requires. Dropping them loses the quick way to find the one runaway session and the proof that refused sessions came back, which the maintainer would then read from the agent or the session board.
Outcome: declined — the per-session list, the machine split and the nudge tracking each answer an earlier note (3.2, 3.5, 2.6) about finding a runaway or a stranded session, and the floor's calls are already counted today

## 4.8 — smallest — minor
> NOTE: minor
> WHERE: Frame non-goals ("the override of the slow and refuse lines") and storyboard scenes 8 and 12 ("lines 30% / 25% (from the hub)" against "(built in)")
> NOTE-TEXT: No goal needs the hub to override the lines: goal 3 is met by the values the agent ships with. The smallest version would keep the lines as the agent's own setting and drop the hub-to-agent channel for them and the line-source display.
> WHY: The override adds a second direction to the agent's wire (the hub sends settings, the agent applies them and reports their source) for an adjustment the storyboard expects only "if an hour breaks the margin". Dropping it loses one-place tuning: raising the lines would mean changing the agent's setting on each machine.
Outcome: declined — the hub's lines are what lets the agent ship with a safety net and be raised once the reader is in use (4.3, 4.23); without them a change of lines is a release on every machine

## 4.9 — smallest — minor
> NOTE: minor
> WHERE: Storyboard scene 6 (the six endings of the wait, the 30 min deadline, "stuck", "no checks" after 6 min)
> NOTE-TEXT: The storyboard says claude-tweaks owns the wait's script, intervals and wording, and the frame puts session-side code outside this order, yet the scene fixes five endings that nothing on the hub depends on. The smallest version would state only what the wait relies on (scene 5's answer, at most 10 s behind, paid once per change) and the one ending that touches the agent ("budget low").
> WHY: Goal 2 is met once scripted polls of scene 5 are answered by the hub and typed watch commands are refused. The other endings become requirements this order files on another repository without a goal behind them, and can collide with what claude-tweaks' CI-waiting work (issue 6656) decides. Dropping them loses a complete picture of what the model sees at the end of a wait.
Outcome: changed — scene 6: the scene names the two things this order requires of the wait (it relies on scene 5, and it ends "budget low" on a refusal) and presents the rest as one way claude-tweaks may draw it

## 4.10 — smallest — minor
> NOTE: minor
> WHERE: Storyboard scene 1, step 3 ("The set of states it serves is confirmed against step 1's count first") and step 1's done-test (one week of counting)
> NOTE-TEXT: The goals and the measure already name the three states the reader serves, so the smallest version would build the reader for that set without waiting on a week of counts. The count would then decide only what is added later (repeated GraphQL shapes, typed reads).
> WHY: As drawn, the only part that removes duplicate reads sits behind a week of counting plus a day of the view matching, while the frame says the second Mac arrives first and the REST budget has already run out. Dropping the gate loses the check that the named set really is the most-asked one before it is built.
Outcome: changed — scene 1, step 3: the reader is built for the three named states and is not held back for the count; the week of counts decides what is added

## 4.11 — smallest — minor
> NOTE: minor
> WHERE: Storyboard scenes 3 and 4 ("this session wrote at 10:25:00"; "After its own push it says so")
> NOTE-TEXT: The write hint only matters inside the 10 s window in which the hub does not re-check, and no goal names it. The smallest version would drop the "wrote at" field and let the read path ask for a forced re-check, or read GitHub directly once after its own write.
> WHY: The hint needs the read path to learn the time of every write and push a session makes, although writes are stated not to pass the agent or the hub; that is session-side tracking this order would have to file on claude-tweaks. Dropping it without a substitute loses read-your-own-write for up to 10 s, which touches the anti-goal about an old answer taken as current, so the substitute is the part to keep.
Outcome: changed — scenes 3 and 4: the "wrote at" field is dropped for the "fresh" mark, which costs nothing when nothing changed

## 4.12 — ownership — serious
> NOTE: serious
> WHERE: Storyboard, "Who owns what" (the read path's 200 ms rule) against scenes 2, 8 and 10
> NOTE-TEXT: The read path decides "the agent did not answer" at 200 ms and reads GitHub directly. The agent, though, legitimately holds a call far longer: 5 s to 2 min when slowing, up to 2 s waiting on the hub, and a cold GitHub read in scene 2. Two parts own the decision to send a read straight to GitHub, and nothing says how the read path tells a held call from a dead agent.
> WHY: As written, every slowed read and every first read of a state times out at the read path and goes to GitHub uncounted and unslowed. Slowing would then never take effect for scripted reads, and some reads would be paid for twice.
Outcome: changed — the storyboard's opening and scene 10: one rule decides, the 200 ms acknowledgement; the agent holds a call it has acknowledged and the read path waits for it

## 4.13 — ownership — serious
> NOTE: serious
> WHERE: Scene 11 and steps 1 and 4 of scene 1 (typed `gh` reads, the refusal of watch commands)
> NOTE-TEXT: Nothing owns the piece that catches a typed `gh` command, decides whether it is a read or a write, and refuses the watch commands. The owner list gives the read path scripted reads only and the agent the door, and the hook or wrapper is left as "settled when the approach is chosen" with no repository named. `gh api` with a mutation or a POST is a case where that read-or-write decision has no owner.
> WHY: Steps 1 and 4 are filed as parts to two other repositories, and this piece lands in neither. Step 1's finish line (the share of reads typed by hand) and the rule "a typed write is not touched" both rest on it.
Outcome: changed — the storyboard's opening and scene 11: claude-tweaks owns a hook that sees each typed `gh` command, holds the list of read commands, asks the agent before a read runs and refuses the watch commands; anything not on the list, every write included, runs untouched; the Frame's first non-goal names it

## 4.14 — ownership — serious
> NOTE: serious
> WHERE: Scenes 8, 9, 10 and 11 ("the agent sends the read to GitHub", "sent to GitHub on the user token") against "Who owns what"
> NOTE-TEXT: It is not said which part makes the GitHub call on the user token when the hub does not serve a read. The agent "sends" it in scenes 9 and 10, the read path "reads GitHub directly" in scene 10, and for a typed read the `gh` process itself would send it. The owner list gives the agent only "the machine's credential" for the hub, and never says whether it holds or uses the user token for reads.
> WHY: Whoever makes the call is the only part that sees GitHub's reply, including a GraphQL query's point cost. If the agent only gates, the per-kind GraphQL figures in scene 12 and step 1's "which spend GraphQL points" have no source. If it proxies, the terminal-config part is a full GitHub proxy holding the user token, which the frame does not say.
Outcome: changed — the storyboard's opening and scenes 8 to 11: the agent only gates and counts and answers "the hub's answer", "go ahead" or "refused"; the caller makes the GitHub call with the user token as today; scene 12 shows GraphQL calls by kind and the points only as GitHub's own total

## 4.15 — ownership — minor
> NOTE: minor
> WHERE: Scenes 3 and 4 ("a session that has just written says when", "after its own push it says so")
> NOTE-TEXT: Writes and pushes pass none of the three session-side parts: not the agent, not the read path, and a typed write is "not touched". So no part owns recording when a session last wrote. The hub also compares that session-supplied time with its own last-check time, and no part owns the two clocks agreeing.
> WHY: Without an owner for the write time, the re-check in scenes 3 and 4 does not happen. A session can then get its pre-write issue body or pre-push head for up to 10 s, and start a wait on the old commit.
Outcome: changed — scene 3: no part records write times and no clocks are compared; the script that wrote marks its next read "fresh"

## 4.16 — ownership — minor
> NOTE: minor
> WHERE: Scene 8 and the Machines block of scene 12 (lines "from the hub" on two machines, "built in" on mac-mini)
> NOTE-TEXT: The user token is one budget, but each agent keeps its own remaining count, its own slow and refuse state and possibly its own line values. The view shows one user-token row without saying which agent's reading it is. It is also not said whether a machine with hub answers off still takes the hub's lines, or what lines an agent uses when the hub is unreachable.
> WHY: Machines on different lines or readings refuse at different moments, so one machine's sessions spend the 250-call margin while another's are refused. The hub's owner, who is meant to protect the 20% floor by raising the lines, then does not control every machine.
Outcome: changed — the storyboard's opening and scene 12: every reporting agent takes the hub's lines whether hub answers are on for it or not and keeps the last it got; the page shows the lowest user-token count any agent reported in the last minute

## 4.17 — ownership — minor
> NOTE: minor
> WHERE: Non-goal "Any query a session can think of", step 3 of scene 1, and scenes 8 and 10 ("a read the hub does not serve", "not served")
> NOTE-TEXT: It is not said which part holds the list of named states. Scene 10 has the hub answer "not served", which implies the agent asks the hub for every read. Scene 8 has the agent treat a compare read as unserved without showing a hub round trip.
> WHY: If the agent or the read path keeps its own copy of the list, adding a state (the GraphQL shapes the frame expects) needs releases in two or three repositories, and the copies can drift. If only the hub holds it, every unserved read costs a hub round trip, which is not counted anywhere.
Outcome: changed — the storyboard's opening and scene 2: the hub owns the list of states the reader serves and hands it to the agents with the lines; the agent asks the hub only for reads on the list

## 4.18 — token-cost — minor
> NOTE: minor
> WHERE: Storyboard scene 8, the "refused" rule ("A script or a subagent fails with it", then one nudge after the reset)
> NOTE-TEXT: A refused read fails the whole script or subagent that made it, so the model tokens already spent in that run are paid again after the reset. Nothing says what the session's model does between the refusal and the nudge: end its turn, or keep trying other routes. The nudge is one more full-context turn per refused session, about eleven minutes later in the example.
> WHY: One refusal hour costs every refused session a redone subagent or script plus a cold full-context turn, and an unattended model may spend turns on workarounds until the reset. The only bound is the measure's target of three such hours in 30 days, which is a target and not a mechanism.
Outcome: accepted-risk — a refusal costs each refused session a redone script or subagent and one cold turn after the nudge, bounded only by the measure's three hours in 30 days; scene 8 names it and the refusal text tells the session to end its turn

## 4.19 — token-cost — minor
> NOTE: minor
> WHERE: Storyboard scene 8, the "slowed" rule ("inside the call, the call prints why, and one call is never slowed for more than 2 min in total")
> NOTE-TEXT: The 2 min cap is per read, not per script or per tool call, and the reason line is printed on every slowed read. A script that makes twenty unserved reads between 30% and 25% can wait up to twenty minutes and print twenty near-identical lines into the model's context. Nothing caps the sum or collapses the lines, and unlike refusals, slowed hours are not limited by the measure.
> WHY: A tool call that outlasts the session's tool time limit is killed and the model re-runs it from the start, paying for the turn and the reads again. A call that outlasts the prompt cache's lifetime makes the next turn re-read the whole context at the uncached price. This lands on every session with unserved reads in the same peak hour.
Outcome: changed — scene 8: one script run is never slowed for more than 2 minutes in total and prints the reason once

## 4.20 — token-cost — minor
> NOTE: minor
> WHERE: Storyboard scene 6, the six endings ("the model is woken once"; "failed", "deadline", "stuck")
> NOTE-TEXT: "Woken once" holds per wait, not per commit. A slow CI costs up to three deadline wakes, each a full-context turn after 30 idle minutes, whose only decision is "wait again". "Failed" wakes the model at the first failure, so checks of the same commit that fail later have no wake and need another wait or read.
> WHY: Each deadline wake re-reads a long session's context at the uncached price for a decision the script could carry, for example one wake at the stuck point. The early failed wake can turn one fix round into several, each with its own CI wait and wake.
Outcome: declined — the wait's deadlines and wake policy are claude-tweaks' to set, as scene 6 now says; the note is passed on in the part filed for claude-tweaks

## 4.21 — token-cost — minor
> NOTE: minor
> WHERE: The read path's rule "It hands the model only the fields that were asked for", with scenes 2 and 3 ("unchanged since 10:14:07", "body: the same")
> NOTE-TEXT: The hub knows when a state is unchanged since an earlier check, but the design stops that fact at the read path. A session that re-reads the same issue or pull request still gets the same fields in full, with no short "unchanged since your read at 10:14" answer. The rules this order sets for the other two repositories do not ask for one.
> WHY: Token cost per re-read grows with the size of the issue body and the number of re-reads in a long session. The hub removes the GitHub call but none of the tokens, though the signal that would is already carried with every answer.
Outcome: declined — a short "unchanged since your read" answer is the per-session de-duplication claude-tweaks #6658 owns, a non-goal of this order, as decided for 2.19 and 3.23

## 4.22 — token-cost — minor
> NOTE: minor
> WHERE: Storyboard scene 11 ("A loop a session builds by hand out of single typed reads is counted and slowed") and scene 1, steps 1 to 3
> NOTE-TEXT: Only the watch commands are refused with a pointer to the wait, and only from step 4. A single typed `gh pr checks` or `gh run view` gets no pointer, so a model polling by hand pays one model turn per poll. Slowing stretches that loop without shortening it, and during steps 1 to 3, at least two weeks by their own done-conditions, nothing redirects it at all.
> WHY: Hand-polling is the pattern where token cost grows with CI duration, since every poll resends the session's context. The design counts it in the budget view by GitHub call, so its token cost stays invisible and unbounded.
Outcome: changed — scene 11: the third identical check read from one session within five minutes is let through with one added line naming the wait

## 4.23 — introduction — serious
> NOTE: serious
> WHERE: Storyboard scene 1, step 1 "Count and slow", read against scene 8 and "Why now"
> NOTE-TEXT: Step 1 turns on slowing at 30% and refusal at 25% for at least a week, plus step 2's day and the time to build the reader, before anything lowers demand. In that gap the hub answers no read, so every read is one "the hub cannot answer", and the second Mac and the extra polling of 6656 arrive in the same period. The storyboard names the risk before step 1 ("today's") but says nothing about the risk between step 1 and step 3.
> WHY: Every peak hour that today ends between 3,750 and 5,000 calls would stop all reads for the whole fleet in the same minute. That is the fleet-wide stop the goals rule out, arriving earlier and more often than today, with every session's failed-read fallback firing at once.
Outcome: changed — scene 1: the safety-net lines (15% and 5%) apply from step 1 until the reader is in use, the reader is not held back for the count, and the text says what protects the fleet in between

## 4.24 — introduction — minor
> NOTE: minor
> WHERE: Storyboard scene 8 "refused", and scene 1 steps 1 and 4
> NOTE-TEXT: The only change to session instructions in the rollout is step 4's text about watch commands. A refused read arrives in step 1 with nothing telling a session what to do with it, and the refusal line gives the reset time but does not say the session will be nudged.
> WHY: Sessions will meet the refusal with today's habits for a failed read: a hand-built retry loop, a fallback, a failed run or a question to the maintainer. The nudge then lands on a session that has already moved on.
Outcome: changed — scene 8: the refusal text says what to do and that a nudge follows, from step 1 on

## 4.25 — introduction — minor
> NOTE: minor
> WHERE: Storyboard scene 11 and the non-goal on typed `gh` reads
> NOTE-TEXT: Typed reads such as `gh issue view` and `gh pr view` stay the habit after all four steps, and no step says how a session learns that a hub-answered read exists for the same state. The example view shows typed reads as the largest GraphQL spender (610 of 930 that passed an agent). Watch commands get a one-line redirect in step 4; plain typed reads get none.
> WHY: The saving reaches only reads that claude-tweaks' scripts make. GraphQL, the budget that ran out at 88 sessions, can stay as loaded as today until a later order that nothing here schedules.
Outcome: changed — scene 1 and the Frame's non-goal on typed reads: after one week of counts the maintainer decides whether typed reads get an order of their own; the hook's third-read line of scene 11 points at the wait

## 4.26 — introduction — minor
> NOTE: minor
> WHERE: Storyboard scene 1, step 1's "done when", and the hub's override of the lines and notification in scenes 8 and 12
> NOTE-TEXT: Step 1 runs with no hub, yet its exit test depends on counts that have no stated reading place until step 2's page. No step says when the hub's override of the lines ships. The maintainer's notification of a refused read also belongs to the page.
> WHY: In the first week the maintainer cannot see from one place that reads were refused, and can only move a line that proves too tight by a terminal-config release on every machine.
Outcome: changed — scene 1: the agent prints its counts on the machine and notifies there; step 2 ships the page, the hub's lines and the switches and can ship before, with or after step 1

## 4.27 — introduction — minor
> NOTE: minor
> WHERE: Storyboard scene 1, step 4, and scene 11's refusal of watch commands
> NOTE-TEXT: Step 3 has a per-machine switch and a one-machine-first order. Step 4 ships the wait, the watch refusal and the text change together, with no switch, no first machine and no word on sessions already running. Step 1 says what an in-flight session gets; step 4 does not.
> WHY: If the wait misbehaves, or a session still running on the earlier claude-tweaks text has no wait command, its watch is refused with nothing to use instead. It falls back to a hand-built loop of single reads.
Outcome: changed — scene 1, step 4 and scene 12: the refusal of watch commands is switched on per machine from the page and applies only to a session whose claude-tweaks has the wait

## 4.28 — introduction — minor
> NOTE: minor
> WHERE: Measure ("the 30 days start … once every machine's agent reports"), scene 1's steps and scene 12's "Measure window"
> NOTE-TEXT: Every agent reports from step 2, so the window can open before the reader and the wait exist; the example view shows a window running with hub answers off on one machine. It is also unsaid what a machine added later gets: whether hub answers are on or off by default, and whether its arrival restarts step 1's week or the window.
> WHY: The measure could be run, and failed or passed, against a half-introduced system. Each "further machine" would join by rules the maintainer has to invent at the time.
Outcome: changed — the Measure and scene 1: the 30 days start once hub answers and the wait are on for every machine; a machine added after step 3 has hub answers on from the start and does not restart the window
