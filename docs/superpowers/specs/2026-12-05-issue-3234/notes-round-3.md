# Perspective notes — round 3
Status: done

## 3.1 — user — serious
> NOTE: serious
> WHERE: Storyboard scenes 4, 7 and 8, against the anti-goal "An old answer taken as current"
> NOTE-TEXT: A session writes to GitHub directly but reads back through the hub, so right after its own push or edit it can be served the copy from before that write, labelled "no change reported since", until GitHub's notice arrives. Scene 4 has the session take the head commit from the hub, and a pull request or issue read carries no clause for the model (only check and CI results do). Scene 7 only covers a read by a commit the session already knows.
> WHY: A session that just pushed gets the old head, waits on the old commit's checks and reports "CI passed" for a commit that is no longer the head. A session that re-reads a body it just edited sees its edit missing and repeats or overwrites it.
Outcome: changed — scene 2: the hub checks its answer with GitHub on every ask unless it checked that state in the last 10 s, so an answer is never more than 10 s behind; scenes 3 and 4: a session that has just written says when, and the hub checks again if its last check is older than the write

## 3.2 — user — serious
> NOTE: serious
> WHERE: Storyboard scene 9 (held: "the session ends its turn; the agent nudges it once") and scene 14
> NOTE-TEXT: A held session's only way back is one nudge, and the budget view shows that a hold exists but not which sessions are held or whether each was nudged and resumed. Nothing says what a hold means for a read made inside the wait of scene 6 (its four ends do not include "held"), for a subagent's read, or for a session with no turn to end and nudge.
> WHY: With 80 mostly unattended sessions, any that miss the single nudge stay stopped with nothing on the page pointing to them. The maintainer gets one notification and has to find the stranded sessions by hand.
Outcome: changed — scene 8: a refused read fails like any failed read with the reset time, for a script, a subagent or a session with no turn; the agent lists the sessions it refused and nudges each once; scene 6 has "budget low" as an end; scene 12 lists refused sessions with whether each was nudged and has resumed

## 3.3 — user — minor
> NOTE: minor
> WHERE: Storyboard scene 8, second paragraph (a `gh pr merge` typed by hand)
> NOTE-TEXT: It is unclear whether the typed merge is itself stopped when a check has failed or is unfinished, and who runs the direct read for a typed command. If it is stopped, the scene gives no way past it for a merge deliberately made with checks unfinished or with a failing check that is not required, and it contradicts "never slowed or held: a write".
> WHY: A session or the maintainer typing a merge that works today gets a refusal with no stated override, or the reader builds the wrong behaviour because the sentence can be read either way.
Outcome: changed — scene 7: the stop on a typed merge is removed; a typed `gh pr merge` is a write and is not touched

## 3.4 — user — minor
> NOTE: minor
> WHERE: Storyboard scene 9 ("slowed: … from 5 s at 30% to 60 s near 25%, inside the call") and the ownership note that the model gets only the fields it asked for
> NOTE-TEXT: The "slowed 20 s" line is drawn in the scene, but the storyboard does not say the model or the script ever sees it; only check and CI results carry a clause. A script making many reads the hub does not serve gains up to a minute per read with no visible reason.
> WHY: The session reads the delay as a hang or hits its shell timeout, then retries or works around it, which spends more of the budget the slow line is protecting.
Outcome: changed — scene 8: the call prints why it was slowed, and one call is never slowed for more than 2 minutes in total

## 3.5 — user — minor
> NOTE: minor
> WHERE: Storyboard scene 14, the budget view, against the goal "what is spending it"
> NOTE-TEXT: Spend is shown by category and by machine, not by session. `mac-mini` is missing from "by machine", although its hub answers are off and all its reads go to GitHub. A repository's last-notice time (memenu-io/app 09:12:40) cannot be told apart from a broken notice path, since the view does not count how often the 5-minute check found a change no notice reported.
> WHY: When the hold notification arrives, the maintainer cannot see which session to stop or whether notices are being lost. The numbers shown do not add up to a picture of where the spend is.
Outcome: changed — scene 12: the sessions with the most GitHub calls are listed and mac-mini is in the by-machine line; the notices row is gone because the hub takes in no notices

## 3.6 — user — minor
> NOTE: minor
> WHERE: Storyboard scene 1, steps 3 and 5 ("reports any difference"; "The maintainer turns them on per machine")
> NOTE-TEXT: The maintainer is asked to turn hub answers on per machine, but neither the budget view nor any other scene shows the result of step 3's comparison (how many reads were compared, how many differed, on which states).
> WHY: The one decision that makes sessions start trusting the hub's copies is made without the evidence that step was built to produce, or the maintainer has to know to look somewhere the storyboard does not name.
Outcome: changed — scene 1: the comparison period is gone; the reader's answer is GitHub's own, at most 10 s old, and hub answers are turned on and off per machine

## 3.7 — smallest — serious
> NOTE: serious
> WHERE: Scene 13 (a typed `gh issue view` is counted, paced and sent to GitHub) against the measure's clause on when a session may read a named state itself
> NOTE-TEXT: The storyboard builds a second way in for typed `gh` (a hook or a wrapper) but uses it only to count, pace and refuse `--watch`. The measure allows a session's own read of a named state in three cases only (a merge decision, no hub answer, a repository not enrolled), and a typed `gh issue view 3234` is none of them. The smallest version that passes the measure either answers typed named-state reads from the hub from the start or exempts typed reads in the measure; the storyboard does neither and defers it to step 1's count.
> WHY: The 30-day measure fails on the first typed issue view, or is reinterpreted after the fact. The storyboard's own example view has typed `gh` as the largest GraphQL spender (610 of 930), and GraphQL is the budget that ran out at 88 sessions.
Outcome: changed — the Measure's clause covers scripted reads of a named state and says the merge step's read and typed reads are outside it and are counted; the Frame gains the non-goal that a typed `gh` is not answered from the hub, which step 1's count may reopen in a later order

## 3.8 — smallest — minor
> NOTE: minor
> WHERE: Goal "No polling for CI", scenes 2 and 3, and step 3's widened App subscriptions and organisation approval
> NOTE-TEXT: Scene 2 says a "not modified" reply costs the App nothing, and the reader already makes that check on any copy older than 5 minutes. A reader that made the same free check on a short interval per state would pay GitHub once per change with no intake, no wider subscriptions, no organisation approval and no last-notice row. The storyboard gives no reason this is not enough; the goal names the mechanism (GitHub sends changes), not only the result (a waiting session does not poll GitHub).
> WHY: The intake is the largest part with an outside dependency, and nothing shown establishes that the measure needs it. If it is needed (for example, because of the volume of free checks), the alternatives step cannot weigh that until the reason is written down.
Outcome: changed — the intake of GitHub's notices is dropped: goal 2 says the hub asks GitHub once for every waiting session and an unchanged answer costs nothing; the Frame gains the non-goal on notices; scene 2 shows the check on each ask

## 3.9 — smallest — minor
> NOTE: minor
> WHERE: Scene 1, step 3 ("for a sample of reads the agent also reads GitHub and reports any difference")
> NOTE-TEXT: No goal or measure line needs the comparison. It adds a double read on the user token, a difference report from agent to hub and somewhere to show it, all for a phase that ends at step 5. Dropping it loses the only evidence, before hub answers are switched on, that the hub's copy matches GitHub; per-commit keys, the 5-minute check and the merge step's direct read already bound a wrong answer.
> WHY: It is temporary machinery in two repositories, and it spends the user token in exactly the weeks before any saving arrives.
Outcome: changed — scene 1: the comparison of hub answers with GitHub's on a sample of reads is dropped

## 3.10 — smallest — minor
> NOTE: minor
> WHERE: Scene 6 (10 s interval, four endings, the 6-minute "no checks" rule, the wake line)
> NOTE-TEXT: The hub's side of waiting is only scene 5 answered repeatedly at no cost, plus the refusal in scene 13. The four endings, the deadlines and the wake text are session-side behaviour, which the non-goals give to claude-tweaks. The smallest version of this order would state what the wait may rely on and drop the rest; what that loses is the single picture of how a wait ends.
> WHY: The order fixes details that another owner builds and may change, so its parts and estimate carry work it does not own.
Outcome: changed — scene 6: the scene says claude-tweaks owns the wait's script, intervals and wording, states what the wait relies on from the hub, and lists the ends

## 3.11 — smallest — minor
> NOTE: minor
> WHERE: Scene 8 (the merge step's read goes through the read path in a "direct mode": counted, never slowed, never held, never sent to the hub)
> NOTE-TEXT: The smallest version has the merge step call GitHub directly, outside the door. The measure counts the user token's spend from GitHub's own remaining count, so the read is counted either way. Dropping the mode loses only the "merge step 41" row in the budget view.
> WHY: A mode that skips slowing, holding and the hub is a bypass that other call sites could come to set, built to serve one row of the view.
Outcome: changed — scene 7: the merge step calls GitHub directly, outside the agent and the hub; the direct mode and the merge row in the view are gone

## 3.12 — ownership — serious
> NOTE: serious
> WHERE: Scene 8, second paragraph (a `gh pr merge` typed by hand), against scene 9's rules and the "Writes through the hub" non-goal
> NOTE-TEXT: The merge step is "one place in claude-tweaks" and owns the direct read before a merge, but a typed `gh pr merge` reaches the agent through a hook or wrapper and never enters that place. The storyboard does not say which part makes the direct read for a typed merge or which part stops it. If the agent or hook does, a part that "never slows or holds a write" is blocking a write on check state it does not own.
> WHY: Either a typed merge goes ahead on a hub answer the session read earlier, which is the anti-goal "the cache is never the last word before a merge", or the builder puts the merge decision in a second place with its own rules.
Outcome: changed — scene 7: a typed merge is not intercepted by any part, so no part makes a second merge decision; the Frame's anti-goal names it as the exception, resting on an answer at most 10 s old for that exact commit

## 3.13 — ownership — serious
> NOTE: serious
> WHERE: Scene 6 (the two things that do not wake the model) against scenes 9 and 10
> NOTE-TEXT: The wait owns its four ends and "the model is woken once", while the agent owns the hold, which returns the read once, ends the session's turn and nudges after the reset. When the wait falls back to direct reads (hub silent, or App under 25%) and the user token is at the hold line, both parts claim the outcome. "Held" is not one of the four ends, and nothing says whether the wait survives, who resumes it, or what the model is told.
> WHY: In the hour both budgets are low, every session waiting on CI lands in a state no part defines. The wait may keep asking a holding agent, or the turn may end with the wait lost and a nudge that does not restart it.
Outcome: changed — scene 6: "budget low" is an end of the wait, reached when the wait had fallen back to GitHub and the agent refused its read

## 3.14 — ownership — minor
> NOTE: minor
> WHERE: Scene 14, the App rows and "App · thn-inc this hour: 345 spent / the reader 141 · floor 34 · everything else 170", against "It shows what the agents reported"
> NOTE-TEXT: Agents hold only the machine credential and the user token's count, so they cannot report an App installation's remaining count or its spend by spender. No part is named as owner of that count, which the reader's 25% stop also depends on. The "floor" figure needs the floor to report its calls, and the frame puts the floor outside this order.
> WHY: The "one budget view" goal and the measure "the reader never takes an installation below 25%" rest on a number nothing owns. Built as written, the App rows are empty, or the reader stops on a count that is stale after the engine has spent.
Outcome: changed — scene 9: the hub owns the App's remaining count, taken from GitHub's replies to its own calls; scene 12 shows the reader, the floor and everything else

## 3.15 — ownership — minor
> NOTE: minor
> WHERE: Scene 14 row "did not pass an agent · writes, sessions older than the release", against scene 9's rules, scene 8 and scene 13
> NOTE-TEXT: Scene 9 has the agent deciding that a write is never slowed, and scenes 8 and 13 say a typed `gh`, including `gh pr merge`, passes the agent. The view nonetheless files writes under "did not pass an agent", so who counts writes is stated two ways. No part can know a session is "older than the release", because such a session never touches the read path that would say so.
> WHY: The 250-call margin for writes during a hold cannot be checked if no part counts writes. The measure's 30 days start on "no machine has a session older than the release", a fact with no owner.
Outcome: changed — the storyboard's opening and scene 8: writes and merges do not pass the agent and are counted only in GitHub's own total; "older than the release" is dropped, and the Measure's 30 days start on a date the maintainer sets

## 3.16 — ownership — minor
> NOTE: minor
> WHERE: Storyboard step 1 ("No hub is needed", slowed under 30%, held at 25%) against "the hub owns the values of the slow and hold lines"
> NOTE-TEXT: Step 1 ships before any agent talks to the hub, and an agent with no hub runs "on line values it last got from the hub". An agent that has never had a hub answer has no stated source for the values. In practice they will be defaults built into the agent in terminal-config, a second owner of a value the hub claims.
> WHY: The step that must be in place before the second Mac runs on numbers this order does not set. When the hub's owner raises the lines after a broken margin, a machine on built-in values keeps the old ones.
Outcome: changed — the storyboard's opening: the agent ships with the line values and takes the hub's when the hub sends others; scene 12 shows which values each machine runs on

## 3.17 — ownership — minor
> NOTE: minor
> WHERE: Scene 8, "a direct mode that only this one call site sets"
> NOTE-TEXT: The agent owns the slow and hold decision, but it lifts both on a flag the caller sets. Nothing owns keeping that flag to the merge step; the agent cannot tell the merge step from any other script on the read path.
> WHY: Any script that sets the mode escapes the hold and spends the margin reserved for merge reads and writes. The view would show those calls as "merge step", so the breach reads as normal merging.
Outcome: changed — scene 7: there is no flag; the merge step does not pass the agent at all

## 3.18 — token-cost — serious
> NOTE: serious
> WHERE: Scene 9 (held: the read returns once, the session ends its turn, the agent nudges it once) with scene 1, step 1
> NOTE-TEXT: Nothing prices a hold in model tokens or says what happens to work in flight. A held read inside a multi-read script or a subagent returns once as a failure, so after the nudge the model re-runs the script or re-sends the subagent from the start. Every held session also resumes at the same reset minute after a wait of up to an hour, which is likely long enough that each resume re-sends its whole context uncached.
> WHY: Steps 1 to 4 run with count, slow and hold as the only protection, on a fleet that already ran out on one machine, so holds will be common then. Each one costs a full-context resume per held session plus repeated subagent and script work, and nothing in the design bounds it.
Outcome: changed — scene 8: reads are slowed before any is refused, nudges after a reset are spread over two minutes, and scene 12 counts refusals, nudges and resumes; scene 1: the reader is the third of four steps, so the period with only slowing and refusing is shorter

## 3.19 — token-cost — minor
> NOTE: minor
> WHERE: Scene 9, "slowed: the delay grows … from 5 s at 30% to 60 s near 25%, inside the call"
> NOTE-TEXT: The delay is per read, but one scripted call can make many unserved reads, and nothing caps the total delay one call can gather. It is also unsaid whether the model sees the "slowed 20 s …" line or only a long call.
> WHY: A call that outlasts its tool timeout comes back as a failure. The model then re-runs it, paying another turn and repeating the reads at the moment the budget is lowest.
Outcome: changed — scene 8: the slow line is printed by the call and capped at 2 minutes per call

## 3.20 — token-cost — minor
> NOTE: minor
> WHERE: Scene 13, "The refusal is how a session learns that the wait exists … no instruction text loaded into every session"
> NOTE-TEXT: The lesson is paid again by every new session, every subagent and every session after its context is compacted, as one refused call plus one extra turn over the full context. Only `gh pr checks --watch` is shown refused; a session that re-runs plain `gh pr checks` turn by turn is merely counted and slowed.
> WHY: If most sessions wait for CI, the refusal costs more tokens than the one line of instruction it avoids. A hand-made poll loop, the most expensive pattern in tokens, stays open, and the view does not count refusals to show which case holds.
Outcome: changed — scene 1, step 4: claude-tweaks' own text that names watch commands today is changed to name the wait, and `gh run watch` is refused as well; scene 11: a loop built by hand from single reads is counted, slowed and shown by kind

## 3.21 — token-cost — minor
> NOTE: minor
> WHERE: Scene 6, the "deadline" ending ("the session decides whether to wait again")
> NOTE-TEXT: Nothing limits how many times a session waits again on a commit whose check never finishes. Each deadline wake comes after 30 minutes, so it is a full-context turn that decides only to wait again.
> WHY: An unattended session on a stuck CI run pays one such turn every half hour without end, and the cost grows with the session's context size.
Outcome: changed — scene 6: the third deadline on the same commit ends the wait as "stuck", and the session reports it and does not wait again

## 3.22 — token-cost — minor
> NOTE: minor
> WHERE: Scene 6, the "failed" ending ("woken at once with its name, without waiting for the rest")
> NOTE-TEXT: The wake carries the first failed check only. When several checks fail, the session either learns them one push at a time or reads the check list again itself.
> WHY: Each extra fix, push and wait round is at least one more wake turn and a further round of reads, where one wake listing every failure known at that moment would do.
Outcome: changed — scene 6: the "failed" end lists every check that has failed so far

## 3.23 — token-cost — minor
> NOTE: minor
> WHERE: The measure, and scene 14 (the budget view) with scene 13 (a typed read is "counted and paced but not answered by the hub")
> NOTE-TEXT: The measure and the view count GitHub calls only; nothing counts what is handed to the model. The "only the fields that were asked for" rule covers scripted reads, while typed `gh` output reaches the model whole, and in the example view typed reads are about a quarter of REST and two thirds of GraphQL passing an agent.
> WHY: The design can meet its measure while the token cost per session rises through refusals, nudges and re-runs, and the largest stream into model context stays unbounded and unseen.
Outcome: declined — what is handed to the model per session is claude-tweaks #6658's work and a non-goal of this order; scene 12 counts refusals, nudges and resumes, so a rise in them shows

## 3.24 — introduction — serious
> NOTE: serious
> WHERE: Storyboard scene 1, step 1 ("Every scripted read and every typed gh passes the agent"), with scene 13 and the owner list
> NOTE-TEXT: Step 1 puts the agent in front of every GitHub call on a machine, writes and merges included, but only step 5 has an off switch. Nothing says what a session gets when the agent is installed but hung, crashed, or older than the read path expects; only "no agent" and "no hub" are covered.
> WHY: The first thing shipped is the one piece that can stop every `gh` on a machine, it ships under a deadline, and the only way back would be an uninstall on each machine.
Outcome: changed — the storyboard's opening and scene 10: the read path reads GitHub directly when the agent does not answer within 200 ms, the agent has a switch on the machine that turns its door off, and writes and merges never pass it

## 3.25 — introduction — serious
> NOTE: serious
> WHERE: Scene 1 as a whole; Measure ("The 30 days start when no machine has a session older than the release"); scene 14 ("did not pass an agent ... sessions older than the release")
> NOTE-TEXT: Sessions started before the release keep reading GitHub uncounted and unpaced beside the new ones, and no step retires them or says who restarts them. "The release" is also not pinned to one of the three pieces (agent, read path, hub), or to whether a later release resets the count.
> WHY: During the switch only new sessions slow and hold at 25%, while old ones can still spend the shared token to zero. The 30-day window may never open, or may reopen with every release.
Outcome: changed — scene 1: a session started before the install keeps reading GitHub until it ends or the maintainer restarts it and shows as spend that did not pass an agent; the Measure's 30 days start on a date the maintainer sets, with no reference to a release

## 3.26 — introduction — serious
> NOTE: serious
> WHERE: Scene 1, steps 1 to 5; scene 9; Goal "No fleet-wide stop"
> NOTE-TEXT: From step 1 until step 5 nothing removes a read; the only relief is the slow and hold lines, with the second Mac arriving in that interval. Every agent reads the same token count, so every machine holds in the same minute and is nudged at the same reset. The steps carry no duration or exit condition, and step 1's first line values have no stated source, since "no hub is needed" yet values are "last got from the hub".
> WHY: On day one the visible change is sessions ending their turns together at the planned fleet size, possibly daily, for an unbounded period. The fleet-wide stall is swapped for a fleet-wide wait before any saving exists.
Outcome: changed — scene 1: four steps, each with a "done when"; the reader is step 3; the agent ships with the line values; scene 8 spreads the nudges after a reset

## 3.27 — introduction — serious
> NOTE: serious
> WHERE: Scene 1, step 1 ("This step is in place before the second Mac starts sessions"); Non-goals, first item
> NOTE-TEXT: The one step with a deadline consists entirely of the agent (terminal-config) and the read path (claude-tweaks 6658), which this order says it does not own and only files as parts. Nothing says what happens if the second Mac is ready first: whether it waits, or starts sessions unprotected.
> WHY: The order can ship everything it owns and still miss the event it exists for, and the maintainer has no stated rule for that day.
Outcome: changed — scene 1: steps 1 and 4 are built in the other two repositories and the order depends on them; the second Mac may start before step 1, the fleet stays at 80 in total, and until step 1 the risk is today's

## 3.28 — introduction — minor
> NOTE: minor
> WHERE: Scene 1, steps 3 and 5; scene 14
> NOTE-TEXT: Step 3 compares hub answers with GitHub's and step 5 turns hub answers on, but no rule says what comparison result permits the switch, and the budget view has no line for reported differences. Step 3 also leaves open what a repository gets if its organisation does not approve the wider subscriptions.
> WHY: The maintainer flips each machine on judgment with nothing to look at. A repository with no notices would be served with "no change reported since" for up to 5 minutes at a time.
Outcome: changed — the comparison and the wider App subscriptions are both gone, so no comparison rule or organisation approval is needed; hub answers are switched per machine and can be switched back

## 3.29 — introduction — minor
> NOTE: minor
> WHERE: Scene 13 (refusal of `gh pr checks --watch`); scene 1, step 6
> NOTE-TEXT: The refusal is not tied to a step, though typed `gh` passes the agent from step 1 and the wait it points to arrives in step 6. It also names one command shape; a refused session can fall back to `gh run watch` or a sleep-and-recheck loop, which passes as a typed read the hub does not answer.
> WHY: Refusing before step 6 leaves sessions with no way to wait. After it, the replaced habit survives as hand-rolled polling on the user token, which the goal "No polling for CI" is meant to end.
Outcome: changed — scene 1, step 4: the refusal of watch commands ships in the same step as the wait it names, and covers `gh pr checks --watch` and `gh run watch`
