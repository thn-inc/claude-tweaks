# Perspective notes — round 2
Status: done

## 2.1 — user — serious
> NOTE: serious
> WHERE: Scene 6 (the wake message) and scene 8 (last sentence), against the anti-goal "An old answer taken as current"
> NOTE-TEXT: The model is woken with "checks finished, all success, commit 9f2c1ab", with no mark that this came from the hub, how old it is, or that it is not good enough for a merge. The read path hands the model only the fields asked for, so the source and age stay in the script. Scene 8 then admits that a merge typed by hand after a hub answer is caught by nothing.
> WHY: The most natural next step for a session told "all success" is to merge. That is the one case the anti-goal says must never rest on the cache, and the model has nothing in front of it to say so.
Outcome: changed — scene 6: the wake line says "from the hub, read 10:22:33 · a merge reads GitHub itself"; scene 8: a `gh pr merge` typed by hand gets the merge step's direct read first and stops on a failed or unfinished check

## 2.2 — user — serious
> NOTE: serious
> WHERE: Scene 9 (the hold) and scene 14, against the goal "No fleet-wide stop"
> NOTE-TEXT: The storyboard's own example hour has the hub working as designed and the user token still at 24.8%, so holds look routine, not rare. Every session with a read the hub does not serve (the largest line in the view, 2,050) then holds in the same minute. When the reset is more than 10 minutes away the read returns "held until…" with no data, and nothing says what the session does next.
> WHY: A session handed "held until 11:20" has to guess whether to stop, skip the check or carry on without the state. Across 80 sessions that is the same-minute stall the frame promises to remove, lasting up to most of an hour.
Outcome: changed — scene 9: a read is slowed inside the call under 30% and held only at 25%; a held session ends its turn with the reason and the agent nudges it once after the reset; scene 14 is redrawn as a normal hour

## 2.3 — user — serious
> NOTE: serious
> WHERE: Scenes 2 to 9 and scene 14's "GraphQL left" column, against the problem statement (GraphQL ran out at 88 sessions)
> NOTE-TEXT: Every scene is a REST URL and the hold in scene 9 is on "user token, REST". No scene shows a session making a GraphQL read, a GraphQL budget running low, or a hold on it, although the view shows a GraphQL column.
> WHY: The one run-out with a recorded session count was GraphQL. A session whose reads go through GraphQL today cannot tell from this picture whether anything changes for it, or what happens when that budget drops.
Outcome: changed — scene 9 says REST and GraphQL are counted separately with the same two lines; scene 13 and scene 14 show typed `gh issue view` and `gh pr view` spending GraphQL points, which step 1's count has to confirm

## 2.4 — user — serious
> NOTE: serious
> WHERE: Scene 6, "wait until every check of 9f2c1ab has finished" and its four ends
> NOTE-TEXT: The wait ends when every check that exists has finished, and nothing says how it knows the set is complete. If checks appear in stages (a first job finishes before later jobs are created), the model can be woken with "finished, all success" for a partial set. A check that fails early is also not reported until the rest finish or the deadline passes.
> WHY: The session acts on a green result that is not the whole of CI, or sits for minutes on a run that has already failed. Either way the single wake message it gets is misleading.
Outcome: changed — scene 6: the wait ends at once on the first failed check, and "finished" means every CI run of the commit is complete, not every check that exists

## 2.5 — user — minor
> NOTE: minor
> WHERE: Scene 10 (the App's budget is low) read together with scene 6's four ends
> NOTE-TEXT: A session already inside a wait when the reader stops reading GitHub has no matching end: the hub still answers, so it is not "hub lost", but its answers stop being refreshed. Scene 10 also sends each not-served read to the user token with no stated pace for a waiting script.
> WHY: A waiting session either keeps re-reading a copy that can no longer change until its deadline, or falls to GitHub every 10 s on the user token, and the model is not told which happened.
Outcome: changed — scene 6: when the hub answers "not served" during a wait, the script reads GitHub directly once a minute and the wake line says so

## 2.6 — user — minor
> NOTE: minor
> WHERE: Scene 14, the budget view
> NOTE-TEXT: The two largest lines of user-token spend, "reads the hub does not serve 2,050" and "not reported by any read path 1,450", are single lumps with no machine, session or kind of read. The mac-mini row "nothing through the hub in the last hour" does not say whether the machine is idle, on an older release or failing to reach the hub.
> WHY: The maintainer opens the view during a hold to find what is spending the budget, and the answer for over 90% of the hour's spend is a total he cannot act on.
Outcome: changed — scene 14: reads the hub does not serve and typed `gh` are broken down by kind and by machine; each machine row says whether its agent reports, whether hub answers are on, and how many sessions are older than the release

## 2.7 — smallest — serious
> NOTE: serious
> WHERE: Measure, against scene 9 (the hold) and scenes 2 to 7 (the reader and the intake of change notices)
> NOTE-TEXT: The smallest version that meets the measure's outcome clauses (no identity under 20%, no run-out in 30 days) is scene 9 alone plus the once-a-minute remaining count, and scene 9 says it needs no hub. Scene 14's own example shows this: with the reader answering 2,400 reads, the user token is still at 24.8% and only the hold keeps it above 20%. Dropping the reader would lose time: sessions would sit held for longer, and the measure does not count held time.
> WHY: A fleet held for half of every hour passes the measure, so nothing shows whether the reader and the intake earned their cost over the hold alone. The order of introduction also never places the hold, the one hub-free piece that could ship before the second Mac arrives.
Outcome: changed — the Measure counts held hours (at most three in the 30 days); scene 1: counting, slowing and holding ship first, before the second Mac, and the set the reader serves is confirmed against that count

## 2.8 — smallest — minor
> NOTE: minor
> WHERE: Scene 14, the line "the hub's reader 141 · engine 96 · the hub's runs 74 · floor 34"
> NOTE-TEXT: The measure needs only the App's remaining count and the reader's own reads per change. Splitting the rest between engine, runs and floor means counting calls inside three subsystems this order does not list as its own. The smallest version shows "the reader 141 · everything else 204".
> WHY: Three extra instrumentation jobs ride in on one line of the view. Dropping the split loses only the name of which other App consumer drained it when scene 10 fires.
Outcome: changed — scene 14: the App row shows the reader, the floor (already counted) and everything else as one figure

## 2.9 — smallest — minor
> NOTE: minor
> WHERE: Scene 14, "Most reads from the hub: flow-spec-3301 212 …" and "Notice sent 10:35 through the hub's notifications"
> NOTE-TEXT: No goal needs either. The ranking orders sessions by reads that cost no GitHub call, so it says nothing about what is spending a budget. The notice tells the maintainer what the page's HOLD row and each held session's output already say.
> WHY: The ranking makes the read path identify each session to the hub for a figure nobody acts on, and the notice adds a notification kind to build and maintain. Dropping the notice loses being told without looking; dropping the ranking loses nothing the measure counts.
Outcome: changed — scene 14: the ranking of sessions is dropped; the notice is kept, sent once when an agent reports a hold, because it reaches the maintainer when the page is closed

## 2.10 — smallest — minor
> NOTE: minor
> WHERE: The preamble's "Every answer says … how many GitHub calls it cost and on which identity … and when the hub last heard from GitHub for that repository"
> NOTE-TEXT: The anti-goal on old answers needs two things on an answer: which commit it is for and when it was read. No rule in any scene acts on the per-answer cost, the identity, or the last-heard time. The read path hands the model only the fields asked for, so no reader of these stamps is shown.
> WHY: Every answer carries three fields that nothing consumes; the budget view already counts cost by identity. Dropping last-heard loses a signal of a dead notice feed, which scene 2's 5-minute check already guards.
Outcome: changed — the storyboard's opening: an answer carries where it came from, its commit and its read time; cost and identity are counted by the agent, not stamped; GitHub's last notice per repository moves to scene 14

## 2.11 — smallest — minor
> NOTE: minor
> WHERE: Scene 6, the 10 s cadence, the four ends, and the "no checks" end where "the hub read GitHub again to be sure"
> NOTE-TEXT: Goal 2 is met on the hub side by scene 5's answer plus the intake; the wait itself is session code that scene 1 gives to claude-tweaks 6656. The smallest version keeps "a waiting session re-reads scene 5" and the hub-lost rule of once a minute. It drops the "no checks" end, the only one that asks the hub for a forced re-read outside once-per-change.
> WHY: The forced re-read is a second guard against a missed notice beside the 5-minute check, and it breaks the measure's "at most once per change" count. Dropping it loses about three minutes in spotting a commit whose first check notice never arrived.
Outcome: changed — scene 6: the forced re-read is gone; "no checks" ends the wait after 6 minutes, and scene 2's 5-minute check is what catches a missed notice; scene 2 says no caller can make the hub read

## 2.12 — ownership — serious
> NOTE: serious
> WHERE: Measure (no identity under 20%); scene 9 hold line; scene 10; scene 14 spend breakdown
> NOTE-TEXT: No part owns the 20% floor on either budget; the parts in the storyboard each own only a slice of the spend. On the user token the hold stops only scripted, reported reads the hub cannot answer, while writes, merge reads, hand-typed `gh` and older sessions (1,450 of 3,760 in the example hour) answer to nothing. On the App the reader stops only itself, while the engine, the hub's runs and the floor "are not slowed".
> WHY: The measure holds the design to a floor that spenders outside it can break. A hold that starts 30 minutes before the reset leaves 250 calls of margin against roughly 24 unreported calls a minute, so the order can ship every part and still fail its own measure.
Outcome: changed — scene 9: the agent owns the user token's floor for every read, scripted or typed; writes and merge reads have the 250-call margin between the 25% hold line and the 20% floor; the hub owns the line values. The Measure's App clause is narrowed to the reader, and an App installation taken low by the engine or the hub's runs is a named risk nobody in this order owns

## 2.13 — ownership — serious
> NOTE: serious
> WHERE: "Who owns what" list; scene 1 item 3; scene 9 ("the machine's agent fetched this minute"); scene 14 (agent sends the count once a minute)
> NOTE-TEXT: The machine's agent holds the credential that proves the machine, fetches the user token's count for the hold, and reports that count to the hub, yet it is not in the ownership list and neither the hub nor claude-tweaks is said to own it. The read path is session-side claude-tweaks code, and nothing says who hands it the agent's credential or the agent's count.
> WHY: Scene 12 refuses any caller without the machine credential, so if nobody owns that hand-off the read path is refused everywhere and the saving is zero. If it is solved ad hoc, every session reads a machine credential, which sits against the "no more credential on the machines" anti-goal.
Outcome: changed — the storyboard's opening and the Frame's first non-goal: cc-router's agent in thn-inc/terminal-config is a named owner; the read path asks the local agent, which holds the credential and asks the hub; the anti-goal now says no session reads the machine's credential

## 2.14 — ownership — minor
> NOTE: minor
> WHERE: Scene 8 ("the merge step never asks the hub … no caller has to remember to mark a read"); scene 9 ("never held … the merge step's read"); scene 14 ("reported by read paths … merge decisions 41")
> NOTE-TEXT: The merge read has two owners. Scene 8 gives it to the merge step as a read that stays off the hub by construction, but scenes 9 and 14 have the read path exempting it from the hold and reporting it as a merge decision. That means it passes through the read path and something has to mark it as a merge read.
> WHY: If the read path is what recognises a merge read, the "never the last word before a merge" guarantee rests on a flag the read path honours, which is the marking scene 8 says is not needed. The two teams can each assume the other enforces it.
Outcome: changed — scene 8: the merge step's read goes through the read path in a direct mode that only that one call site sets; the agent counts it and never slows, holds or reroutes it

## 2.15 — ownership — minor
> NOTE: minor
> WHERE: Scene 9 (the 25% hold line, decided by each read path); scene 10 (the reader's 25% line); scene 14 ("HOLD … read paths are holding until 10:42" and the notice)
> NOTE-TEXT: The hub is said to own the rules, but the rule values live in claude-tweaks code and each read path decides its hold alone from its own count. The hub's page and notice then state as fact that "read paths are holding", a decision the hub neither makes nor is told about. Nothing says whether the hub hands the values to the read path or each release carries its own copy.
> WHY: With machines on different claude-tweaks releases (scene 1c), or a session whose last-seen count differs from the agent's, the hub announces a hold that some sessions are not in. The hub's owner also cannot change a line without a claude-tweaks release.
Outcome: changed — scene 9 and scene 14: the hub hands the line values to the agents, the agents decide, and the view and the notice show what the agents reported

## 2.16 — ownership — minor
> NOTE: minor
> WHERE: Scene 11 ("does not ask the hub again for 60 s"); scene 9 ("sends nothing on that budget before then", "its own last response"); scene 14 ("each read path reports once a minute")
> NOTE-TEXT: The read path is described as a place in code that reads pass through, but it is given state that outlives one read: the 60 s back-off, the hold-until time, the last count seen and the per-minute tallies. Nothing says what holds that state, or whether it is per call, per session or per machine.
> WHY: Per call, the back-off and the "returns once" hold do nothing and no one is alive to send the minute report. Per session, 80 sessions each pay the 2 s timeout and hold on 80 different counts. The rules this order owns mean different things depending on an owner it has not named.
Outcome: changed — the storyboard's opening and scene 11: the pause after a missed hub answer, the slow and hold state and the counts live in the machine's agent, once per machine

## 2.17 — ownership — minor
> NOTE: minor
> WHERE: Scene 6 (the wait and its four ends, "no checks … the hub read GitHub again to be sure"); scene 1d
> NOTE-TEXT: The wait is not in the ownership list: #6656 is "built on" it, but nothing says whether the hub order, the read path or #6656 owns its 10 s and 10 min numbers and its four ends. The "no checks" end has the hub read GitHub because of a 2-minute clock only the waiting script holds, so the script causes a spend on the App's budget that the hub is said to own.
> WHY: A caller-triggered re-read is a way for sessions to spend the App's allowance outside "one read per change", once per waiting session on every commit with no checks. An unowned wait is also likely to be built twice, or with different ends on each side.
Outcome: changed — the storyboard's opening and scene 6: claude-tweaks owns the wait, this order states its rules, and no caller can make the hub read GitHub

## 2.18 — token-cost — serious
> NOTE: serious
> WHERE: Storyboard scene 9, the hold rule "otherwise the read returns once with 'held until 10:42'"
> NOTE-TEXT: When the reset is more than 10 minutes away, the held read goes back to the model, and nothing says what the model does until then or what wakes it. Scene 14 shows reads the hub does not serve as the largest bucket (2,050 an hour), so at peak this is the common case for up to 80 sessions, not an edge. A retry returns "held" at once, so each retry is a full model turn.
> WHY: The wait moves from GitHub's budget to the token bill: held sessions either stall with no defined wake, or loop on sleep-and-retry turns that each re-read the whole session context, with no bound on the number of turns.
Outcome: changed — scene 9: a held read returns once, the session ends its turn, the agent nudges it once after the reset, and a held session does not retry

## 2.19 — token-cost — minor
> NOTE: minor
> WHERE: Frame, Measure; storyboard scene 14 ("Most reads from the hub: flow-spec-3301 212") and scenes 2, 3 and 9, where one session reads issue 3234 three times
> NOTE-TEXT: A hub answer costs no GitHub budget, which removes the only brake on how often a session reads, and neither the measure nor the budget view counts what is handed to the model. A session that asks again for a state it already holds gets "body: the same" in full, although the hub knows nothing changed since that session's last read.
> WHY: Token cost per read is unchanged while read count is free to grow, and an issue body is one field of unbounded size that can be delivered into the same context many times an hour without anyone seeing it.
Outcome: declined — a session re-reading a state it already holds is the per-session de-duplication claude-tweaks #6658 owns, a non-goal of this order; the read time on each answer lets the read path tell that nothing changed

## 2.20 — token-cost — minor
> NOTE: minor
> WHERE: Storyboard scene 6, the four ends of the wait ("deadline … the session decides whether to wait again", "hub lost")
> NOTE-TEXT: A CI run longer than 10 minutes costs one model turn per extra 10 minutes, with no cap on re-waits and no stated typical CI duration to size the deadline against. It is also unclear whether "hub lost" wakes the model or the script carries on to a real end, as the text says both.
> WHY: Each wake is a turn over the whole session context, likely after the prompt cache has lapsed during the wait. A deadline shorter than the usual CI run multiplies that across every waiting session, and a wake on "hub lost" spends a turn that decides nothing.
Outcome: changed — scene 6: the default deadline is 30 minutes, and a lost hub or a low App budget does not wake the model

## 2.21 — token-cost — minor
> NOTE: minor
> WHERE: Storyboard, "Who owns what": "The rules live in that code, not in instruction text loaded into a session"
> NOTE-TEXT: The model still has to act on results it has not seen before (held until, deadline, hub lost, no checks, not served, an answer's age and commit) and has to know to call the wait instead of typing `gh pr checks --watch` as in scene 13. The design does not say whether that knowledge rides in every answer or in text loaded into each session, or how large it is.
> WHY: Either form is a per-session or per-answer token cost across 80 sessions that the design currently counts as zero. Without it, the model falls back to hand-typed `gh`, whose untrimmed output lands in context.
Outcome: changed — scene 13: a typed watch command is refused in one line that names the wait, so the knowledge arrives when it is needed and no instruction text is loaded into every session; the wake line of scene 6 says what it is

## 2.22 — token-cost — minor
> NOTE: minor
> WHERE: Storyboard, "Every answer says where it came from … how many GitHub calls it cost and on which identity … when the hub last heard from GitHub"
> NOTE-TEXT: The body is trimmed to the fields asked for, but nothing says the provenance line is trimmed the same way before it reaches the model. The anti-goal needs commit and age only for check and CI results; call counts and identity are for the budget view, not for the model.
> WHY: A fixed line of accounting detail on each of thousands of reads an hour stays in every session's context for the rest of its turns, for information the model does not use.
Outcome: changed — the storyboard's opening: the model gets the fields it asked for and, with a check or CI result, one clause naming the source and read time; nothing else of the provenance reaches it

## 2.23 — introduction — serious
> NOTE: serious
> WHERE: Storyboard scene 13 and the "Who owns what" list, against scene 1's order of introduction
> NOTE-TEXT: Nothing in the introduction tells a session's model that the read path's `get` and wait exist, or that they replace its habit of typing `gh pr checks --watch` and `gh api`. The rules are said to live in code, not in instruction text, and a typed `gh` is not served, held or reported. The frame does not say what share of today's reads are typed by hand rather than scripted.
> WHY: If a large share of reads are typed, the habit survives day one and those reads keep spending the user token. A session whose scripted read is held (scene 9) can also just type the same read by hand, so the hold pushes work onto the one path it does not cover.
Outcome: changed — scene 13: a typed `gh` passes the agent: counted, slowed or held, a watch form refused with the wait's name; how it reaches the agent is settled with the approach, and serving common typed reads from the hub depends on step 1's count

## 2.24 — introduction — serious
> NOTE: serious
> WHERE: Scene 1, order of introduction a to d, against "Why now"
> NOTE-TEXT: The order places the reader, the merge step, the read path and the CI wait, but not the hold, the per-minute reporting, the budget view or the low-budget notice. It also does not say which steps are in place when the second Mac arrives or when claude-tweaks 6656 ships. Step a changes nothing for any session, and the hold (which scene 9 says needs no hub) has no stated position.
> WHY: The second Mac and the extra CI polling can both land while only step a exists. The fleet would then be larger and busier on the same token, with no saving and no hold, which is the run-out the frame says it is racing.
Outcome: changed — scene 1: six steps in order (count, slow and hold; the budget view; the reader, compared; the merge step; hub answers used; the wait), with step 1 in place before the second Mac and #6656's polling counted and slowed if it ships early

## 2.25 — introduction — minor
> NOTE: minor
> WHERE: Scene 1 step c ("A session started before the release keeps reading GitHub as today") and scene 14's "not reported by any read path" row
> NOTE-TEXT: During the switch, sessions on the new release are held at 25% while older sessions on the same token keep spending without a hold. The budget view lumps old sessions with writes and typed `gh` in one number. Nothing says how long an old session lives, whether it is restarted, or how the maintainer sees that a machine has finished switching.
> WHY: Updated sessions stall for spend they did not cause. The maintainer cannot tell a finished switch from a half-finished one, so "after the last part ships" in the measure has no observable start.
Outcome: changed — scene 14: each machine row shows how many live sessions are older than the release; the Measure's 30 days start when no machine has one

## 2.26 — introduction — minor
> NOTE: minor
> WHERE: Scene 1, day-one item 1 (the App receives notices for pull requests, check runs, check suites and workflow runs)
> NOTE-TEXT: This is listed as a state that already holds, with no step in a to d. It does not say who widens the App's subscriptions, whether each organisation must approve them, or how anyone confirms notices are arriving for a repository before a machine starts asking the hub. A widened App subscription normally needs approval per installation.
> WHY: If one organisation's approval lags, the hub's copies there are never marked changed. Scene 6's wait then only sees progress at the 5-minute recheck, and "hub last heard from GitHub" shows a time that nothing acts on.
Outcome: changed — scene 1, step 3: widening the App's subscriptions is a named step the maintainer does, with the approval question checked there; scene 14 shows GitHub's last notice per repository

## 2.27 — introduction — minor
> NOTE: minor
> WHERE: Scene 1 step c ("machine by machine, as each machine installs the claude-tweaks release") and the anti-goal "A hub outage that stops sessions"
> NOTE-TEXT: Installing the release is the only switch shown. There is no stated way to turn hub reads off for a machine or the fleet without changing the install on each machine. Nothing is checked on the first machine before moving to the next, and no period compares hub answers with GitHub's while nothing depends on them.
> WHY: The 2 s give-up covers a hub that is down or slow, not one that is wrong. A reader fault found on day one would have to be backed out machine by machine, while running sessions keep the code they started with.
Outcome: changed — scene 1, steps 3 and 5: the reader's answers are compared with GitHub's on a sample before any session depends on them, and hub answers are turned on and off per machine from the hub with no install change

## 2.28 — introduction — minor
> NOTE: minor
> WHERE: Scene 1, day-one items 2 and 3; scene 14's row "mac-mini enrolled · nothing through the hub in the last hour"
> NOTE-TEXT: The storyboard does not say what a machine needs besides the release: where the read path learns the hub's address, how session code reaches the agent credential, or whether the new Mac must enrol before or after installing. It also does not say who enrols the repositories or how a newly created one gets enrolled. The view shows a silent machine but not why.
> WHY: A machine with the release but a missing setting falls back to GitHub on every read and looks the same as an idle one. The saving is then absent on that machine with no prompt to fix it.
Outcome: changed — scene 1: a machine enrols with the hub, which gives its agent the hub's address and credential, then installs the release; the read path finds the agent locally; scene 14 says why a machine is silent
