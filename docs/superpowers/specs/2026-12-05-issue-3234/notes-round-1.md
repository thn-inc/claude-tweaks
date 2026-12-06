# Perspective notes — round 1
Status: done

## 1.1 — user — serious
> NOTE: serious
> WHERE: Scene 7 (the user token is running low), against the goal "No fleet-wide stop" and the Measure
> NOTE-TEXT: The hold first appears at 18%, already under the 20% line the Measure sets, and it stops every session that needs the user token in the same minute. The held query is GraphQL, but 912 is the REST figure (scene 10 shows GraphQL at 4,610 of 5,000), and the answer does not say which budget is low. Nothing says whether `get` blocks until 10:42 or returns at once, whether comments and pushes are held too, or what keeps a held session from calling GitHub itself with the token it still has.
> WHY: The scene meant to show the promise kept shows the Measure missed and a seven-minute fleet-wide stall. A session that reads "held" as a failure retries or goes direct, and the budget keeps draining.
Outcome: changed — scene 9 (the hold): the hold line is 25%, above the measure's 20%; the answer names the identity and REST or GraphQL; the read waits inside the call or returns once; writes and the merge step's read are never held; the session's read path decides from GitHub's own remaining count

## 1.2 — user — serious
> NOTE: serious
> WHERE: Scenes 3 and 5 (waiting for a change, "not known yet")
> NOTE-TEXT: No scene shows a wait that ends without a change: the 10 minutes run out, GitHub's message never reaches the hub, or the hub goes down mid-wait. "As of 10:22:32" and "not known yet" read the same whether nothing has happened, nothing ever will (a commit that gets no checks), or the hub has stopped hearing. Scene 3 is labelled "wait for a change" but returns only when all seven checks are complete, though each check finishing is a change.
> WHY: A session sits for 10 minutes on checks that will never arrive, then has no stated next step. It cannot tell a quiet commit from a deaf hub, so it either polls GitHub again or trusts a stale answer.
Outcome: changed — scene 6: the wait has four stated ends (finished, deadline, hub lost, no checks); every hub answer says when the hub last heard from GitHub for the repository; scene 2: an answer held over 5 minutes is checked with GitHub before it is served

## 1.3 — user — serious
> NOTE: serious
> WHERE: Scene 6 (merge decision) and scene 1's line "the code that reads it does not change"
> NOTE-TEXT: The session must declare "for a merge decision" itself, and nothing shows what happens when it merges after a plain read. Because sessions send the merge to GitHub themselves, the hub never sees that a merge followed a cached answer. The session's code also has to handle answers GitHub never gives (not known yet, held, not served, the wait marker), which contradicts "does not change".
> WHY: The anti-goal "the cache is never the last word before a merge" rests on every session remembering a marker nobody is shown being told about. One that forgets merges on a hub answer with no warning.
Outcome: changed — scene 8: the merge step in claude-tweaks owns the direct read and no caller mark exists; the "code does not change" claim is removed from scene 2; a merge typed by hand after a hub answer is not caught, and scene 8 says so

## 1.4 — user — minor
> NOTE: minor
> WHERE: Scene 10 (budget view), against the goal "One budget view" and the Measure
> NOTE-TEXT: Spending is split by machine only, not by session or kind of call, and no line says which identity or which of REST and GraphQL it drew on. The view has no count of reads per change, which the Measure says is counted here, and scenes 6, 8 and 9 send named reads to GitHub more than once per change by design. The 10:28 warning offers nothing to do and, as far as the storyboard says, appears only on this page.
> WHY: The maintainer sees the user token is low but not which sessions or calls to cut, and cannot read from this page whether the Measure was met. They cannot pick the repeated GraphQL shapes the non-goals say should join the named set.
Outcome: changed — scene 14: spend by reason, REST and GraphQL per identity, and the reader's reads-per-change count; the Measure now reads "the hub reads GitHub at most once per change" and lists when a session reads a named state itself

## 1.5 — user — minor
> NOTE: minor
> WHERE: Scene 9 (403 machine_credential_required) and scene 8 (the 2 s wait), against "Works without the hub"
> NOTE-TEXT: A caller that cannot prove its machine gets a 403 with no body and no fall back to GitHub, unlike the unreachable-hub and not-enrolled cases. Nothing says whether a session on the new Mac before enrolment, or on a machine with a broken credential, is stopped or reads GitHub directly. Scene 8 does not say whether the 2 s wait is paid on every read while the hub is down.
> WHY: The first sessions on the second Mac may fail on every read, which is the "hub that stops sessions" anti-goal. During an outage each session may lose 2 s per read with no sign it will stop asking.
Outcome: changed — scene 12: a refused caller reads GitHub directly and its machine shows as refused in the view; scene 11: after one missed answer the read path does not ask the hub for 60 s

## 1.6 — user — minor
> NOTE: minor
> WHERE: Scene 2 ("A pull request's checks") and the named set in the non-goals
> NOTE-TEXT: The named set includes "pull request with its checks", but every checks scene asks by commit and no scene reads the pull request itself. A session usually holds a pull request number, and the storyboard does not show how it gets the head commit without a GitHub call.
> WHY: Each session spends a GitHub read to turn a number into a commit before it can ask the hub, or guesses a commit that is no longer the head. That is the duplicate read the first goal is meant to remove.
Outcome: changed — scene 4 added: the pull request is read from the hub and gives the head commit

## 1.7 — smallest — serious
> NOTE: serious
> WHERE: Storyboard title, "Serve the fleet's GitHub reads and tokens from the hub's GitHub App"
> NOTE-TEXT: The title promises that the hub serves tokens, but no goal asks for it and no scene shows a session receiving one. Every direct read in scenes 6, 8 and 9 is "on the user token", and the problem statement says the token is not the problem. The smallest version drops token serving entirely; by the frame's own account that loses nothing.
> WHY: If "tokens" stays in the title, parts and an estimate get written for a credential-handing subsystem that no goal needs and that the "more credential on the machines" anti-goal constrains. If it is already out of scope, the title misstates what is being approved.
Outcome: changed — the storyboard title drops "and tokens"; the Frame gains the non-goal "App tokens for sessions"

## 1.8 — smallest — minor
> NOTE: minor
> WHERE: Scene 7, the hold on a free-form query "which the hub does not serve"
> NOTE-TEXT: The scene does not say where "912 of 5,000 left" comes from. The smallest source is the rate-limit count GitHub already returns on each session's own responses, checked in the one place claude-tweaks 6658 is building, which needs no hub for the hold. Dropping a hub-fed count loses only freshness for a session that has not called GitHub recently.
> WHY: If the hold depends on the hub's count, the "no fleet-wide stop" goal needs a hub-to-session budget feed for calls the hub does not even serve. The hold would also be absent in scene 8, when every session falls back to direct reads at once.
Outcome: changed — scene 9: the hold is decided in the session's read path from GitHub's own remaining count, with no hub needed

## 1.9 — smallest — minor
> NOTE: minor
> WHERE: Scene 3, "wait for a change, up to 10 min" (and the second half of scene 5)
> NOTE-TEXT: The "no polling for CI" goal says a waiting session does not poll GitHub; it does not say the session may not poll the hub. Repeating the scene 2 read every few seconds meets the goal and the measure at zero GitHub calls. Dropping the held-open wait loses a few seconds of latency and adds cheap hub requests.
> WHY: The held wait is a second serving mode: up to 80 connections open for minutes, with its own timeout and restart behaviour. It must also be told apart from scene 8's "no answer within 2 s" fallback, and no goal or measure reads any of that.
Outcome: changed — scene 6: the held-open request is dropped; the session's script re-reads the hub every 10 s inside one call

## 1.10 — smallest — minor
> NOTE: minor
> WHERE: Scene 1, "The body is GitHub's own JSON, unchanged, so the code that reads it does not change"
> NOTE-TEXT: No goal asks that callers stay unchanged, and they already change to pass through the one place claude-tweaks 6658 is building. The storyboard does not say whether GitHub's change notices carry enough to rebuild these exact bodies. Scene 10's "the hub's reader 141" suggests they do not, so each notice costs a GitHub call. A smaller answer (name, status, conclusion, commit) could be filled from the notices alone; dropping exact bodies loses drop-in compatibility.
> WHY: The exact-body promise looks like the one thing that makes the hub spend budget at all, which the "reader that spends the budget it protects" anti-goal then has to police.
Outcome: declined — a shape rebuilt from GitHub's notices is a second copy of GitHub's data that can drift; the hub keeps GitHub's own answer and reads it once per change, which scenes 2 and 3 now show

## 1.11 — smallest — minor
> NOTE: minor
> WHERE: Scene 10, the per-machine split and the "Warning 10:28 … reaches 20% at 10:35" line
> NOTE-TEXT: The "one budget view" goal asks for what is left per identity and what is spending it; the measure additionally reads a count of named reads reaching GitHub per change, which the view does not show. The rate forecast and the per-machine split serve neither, and the scene 7 hold already does the protecting. Dropping them loses advance notice to a maintainer who happens to be looking, and knowing which machine is heavier.
> WHY: The forecast needs session-start tracking and a rate model, and the per-machine split needs every session to report each direct call to the hub. Both are built while the one count the measure depends on is still missing.
Outcome: changed — scene 14: the forecast is dropped for a notice when an identity crosses the hold line; the per-machine rows stay because note 1.27 needs them

## 1.12 — smallest — minor
> NOTE: minor
> WHERE: Scene 5, "the newest commit the hub knows for this pull request is 9f2c1ab"
> NOTE-TEXT: All three named reads are keyed by issue number or commit, and the anti-goal is met by answering "not known yet" for a commit the hub has no entry for. The pull-request hint needs the hub to track which commits belong to which pull request, which nothing else in the storyboard uses. Dropping it loses a diagnostic line.
> WHY: It adds a pull-request-to-commit model to the hub's stored state for one sentence in a "not known" answer.
Outcome: changed — scene 7: the pull-request hint and "not known yet" are both gone; a commit the hub has no copy for is read from GitHub once

## 1.13 — ownership — serious
> NOTE: serious
> WHERE: Scene 7 (the hold) and scene 10 (the user token row and "sessions, reads sent to GitHub")
> NOTE-TEXT: The user token's remaining count, the per-machine spend and the "held" decision have no stated owner. Those calls go from sessions straight to GitHub, the hub does not serve the held query, and nothing says the hub holds or can query the user token. Session writes and any call outside the one read path spend the same token and appear in no row.
> WHY: The part that decides to hold cannot see all the spend it is holding against, so the 912 figure and the 20% line rest on a count nobody is placed to keep across two machines, and the hold has no owner at all when the hub is unreachable (scene 8).
Outcome: changed — scenes 9 and 14: the session's read path owns the hold; each machine's agent reports the user token's remaining count to the hub once a minute; the view shows the spend no read path reported

## 1.14 — ownership — serious
> NOTE: serious
> WHERE: Why now (claude-tweaks 6658 as "the one place every session's GitHub read passes through") against scenes 1 to 9
> NOTE-TEXT: Every scene shows behaviour that lives on the session side: choosing hub or GitHub, the 2 s give-up, the fallback, the "from hub / from GitHub" line, the long wait, the hold, and the not-enrolled reroute. The frame assigns that place to the companion work and never says which of these this design owns and which it only assumes.
> WHY: Either both designs build the routing and fallback rules, or each leaves them to the other. The anti-goal "a hub outage that stops sessions" then depends on a part this design does not control.
Outcome: changed — Frame, first non-goal: this order owns the hub's reader, the change intake, the budget view and the rules the session side follows; claude-tweaks #6658 owns the session-side code; the storyboard's opening says the same

## 1.15 — ownership — minor
> NOTE: minor
> WHERE: Scene 6 and the anti-goal "the cache is never the last word before a merge"
> NOTE-TEXT: A read becomes a merge-decision read only because the caller marks it so; no part owns making sure a merge is preceded by one. The merge itself is a write the hub never sees (non-goal), so the hub cannot own it either.
> WHY: A session that omits the mark gets a hub answer and merges on it, and nothing in the design notices.
Outcome: changed — scene 8: the merge step in claude-tweaks owns the direct read before a merge

## 1.16 — ownership — minor
> NOTE: minor
> WHERE: Scene 10 (App rows, "the hub's reader / engine / the hub's runs / floor") and the anti-goal "a reader that spends the budget it protects"
> NOTE-TEXT: Four parts spend each App installation's allowance, and the anti-goal binds only the reader; nothing owns the split between them or decides which one yields when an App row runs low, and the hold in scene 7 is shown for the user token only. The title also promises tokens served from the App, yet no scene shows a session receiving one and every direct read is "on the user token", so which identity owns a session's direct reads is unstated.
> WHY: The reader can keep its own promise and the App budget can still run out, with no part responsible for the total, and the "any App installation above 20%" half of the measure has no one enforcing it.
Outcome: changed — scene 10 added: the reader stops reading GitHub when an App row is under 25% and says so; the engine and the hub's runs stay unbudgeted, as accepted on 2026-12-01, so no part owns the App's total

## 1.17 — ownership — minor
> NOTE: minor
> WHERE: Scene 10's 10:28 warning, read with the goal "no fleet-wide stop" and the measure's "an hour in which many sessions start at once"
> NOTE-TEXT: The warning predicts the 20% crossing seven minutes ahead, but no part is named as acting on it: it is not said whether the maintainer, the launcher or the hub delays the starts. The same view then shows the token at 912 at 10:36.
> WHY: A warning with no owner for the response is only a display; the burst case the measure names is handled by the later hold alone, after the line is already crossed.
Outcome: changed — scene 14: the forecast is replaced by a notice through the hub's notifications when an identity crosses the hold line; the read path's hold is what acts

## 1.18 — ownership — minor
> NOTE: minor
> WHERE: Scene 5 ("the newest commit the hub knows for this pull request is 9f2c1ab")
> NOTE-TEXT: The request names only a commit, yet the answer names a pull request, so some part must own the commit-to-pull-request link for a commit the hub has never seen; none is stated. Nor is it said which part tells "not known yet" apart from a commit that will never have checks (a wrong sha, or a push CI skips).
> WHY: Without an owner for that link the hub cannot give the scene's answer, and a session waiting on a commit that never gets checks sits out the full 10 minutes with no part responsible for ending the wait.
Outcome: changed — scene 7: the commit-to-pull-request link is dropped; "no checks" is GitHub's own answer, read by the hub, and scene 6 shows the wait ending on it

## 1.19 — token-cost — serious
> NOTE: serious
> WHERE: Storyboard scenes 3 and 5 (wait for a change, up to 10 min); goal "No polling for CI"
> NOTE-TEXT: The wait returns on "a change" and hands back the full check-runs body, but the design never says which change wakes it. Scene 5 returns as soon as the checks are "all queued", while scene 3 returns only when all seven are complete. If any change wakes it, a session waiting for CI to finish gets one wake per check transition (seven checks moving through queued, in progress and completed), each a full body and possibly a model turn.
> WHY: Today's poll can sit inside one script call that costs the model nothing while it runs. A wake per transition can turn one CI wait into a dozen or more model turns per push per session, and any wait longer than the prompt cache's lifetime makes the next turn re-read the whole conversation at full price. The GitHub calls saved are then paid for in tokens, across 80 sessions.
Outcome: changed — scene 6: one end condition (every check finished, or the deadline) inside one script call; the model is woken once

## 1.20 — token-cost — minor
> NOTE: minor
> WHERE: Storyboard scene 7 (held, try again after 10:42)
> NOTE-TEXT: The held read comes back as an answer telling the session to try again later, and the design does not say who does the waiting. A hold can last most of an hour when the budget drops early in its window, which is longer than one blocking call can cover, so the model is left to sleep, retry or look for another route. Nothing bounds the number of retries.
> WHY: Every held session spends model turns on the hold itself, and each turn after a long sleep re-reads its full context uncached. The cost grows with the number of sessions held and the length of the hold, and it lands on the whole fleet in the same low-budget hour.
Outcome: changed — scene 9: the read path waits inside the call when the reset is at most 10 minutes away, otherwise returns once with the reset time; it sends nothing on that budget before the reset

## 1.21 — token-cost — minor
> NOTE: minor
> WHERE: Storyboard scenes 1, 2 and 4 ("The body is GitHub's own JSON, unchanged")
> NOTE-TEXT: The answers are full GitHub REST objects, and the design does not say whether the session's code trims them before anything reaches the model. A check-runs list or a workflow-runs list carries several kilobytes per entry, of which a session needs a name, a status and a conclusion; an issue answer carries the whole body plus the envelope.
> WHY: If the raw body reaches the model, each read costs thousands of tokens to deliver a few dozen useful ones. That cost grows with the number of checks and runs on a commit and is paid again on every wake of a wait.
Outcome: changed — the storyboard's opening: a body goes to the reading code, which hands the model only the fields asked for; that code is claude-tweaks #6658's

## 1.22 — token-cost — minor
> NOTE: minor
> WHERE: Measure; storyboard scene 10 ("Answered from the hub with no GitHub call, last hour: 4,208")
> NOTE-TEXT: Every count in the measure and the budget view is in GitHub calls. A hub read costs nothing against GitHub, so nothing in the design limits or shows how often one session reads the same state. The 4,208 figure is one fleet total with no split by session or machine.
> WHY: The GitHub limit is the only thing that makes a re-reading session visible today. Once hub reads are free, a session that loops on the same read spends model tokens on every pass and shows up nowhere, and the companion work (#6656) is adding more reads of exactly this kind.
Outcome: changed — scene 14: the view lists the sessions with the most reads from the hub

## 1.23 — token-cost — minor
> NOTE: minor
> WHERE: Storyboard preamble ("Every answer says where it came from…") and the answer shapes across scenes 5 to 9
> NOTE-TEXT: A session now meets six answer shapes (from hub, from GitHub, not known yet, held, not served, refused) and two request flags (wait, for a merge decision). The design does not say whether the rules for them live in the reading code or in instruction text loaded into each session.
> WHY: If they live in instructions, that text is a standing cost in every one of 80 sessions, whether or not the session reads GitHub. The provenance line on every answer is also a small per-read cost that only pays off if something acts on it.
Outcome: changed — the storyboard's opening: the answer rules live in the reading code, not in instruction text loaded into a session

## 1.24 — introduction — serious
> NOTE: serious
> WHERE: Storyboard intro ("each scene is one read as a session's code makes it") and scene 1 ("the code that reads it does not change"); Why now (claude-tweaks #6658)
> NOTE-TEXT: Neither piece says how a session's read reaches the hub instead of GitHub. The only route named is the place #6658 is still building in another repository, and nothing covers reads made outside it, such as a session typing `gh pr checks --watch`, `gh run watch` or `gh api` in its shell. It is also unsaid which side ships first, and what a session started before the new claude-tweaks release was installed on its machine does.
> WHY: The hub can be complete and correct while most of the fleet still reads GitHub as today. The second Mac then arrives on the old per-session rate, and the 20% floor depends on adoption the design never describes.
Outcome: changed — scene 1 states the route and the order of introduction; scene 13 added: a `gh` call typed by hand goes straight to GitHub and shows as spend nobody reported; whether typed calls are also routed is left for the alternatives step

## 1.25 — introduction — serious
> NOTE: serious
> WHERE: Scene 6 ("for a merge decision") and scene 3 ("wait for a change"), against scene 1's claim that calling code does not change
> NOTE-TEXT: The merge mark and the wait are new forms that the caller must send, so calling code does change. The storyboard does not say that every existing merge-decision read is marked before the hub starts answering check reads. It also leaves unsaid whether the CI polling being added in #6656 lands as polling and is then rewritten.
> WHY: On the day the hub starts answering, any merge path not yet marked gets a cached check result. That is the anti-goal "an old answer taken as current", and it would occur during the switch itself.
Outcome: changed — scene 1: the merge step is switched to its direct read before any read path asks the hub, and the CI waiting of claude-tweaks #6656 is built on scene 6's wait

## 1.26 — introduction — serious
> NOTE: serious
> WHERE: Scenes 1, 2 and 4 (every answer is "as of … GitHub sent the change"); anti-goal "a reader that spends the budget it protects"
> NOTE-TEXT: There is no scene for state that last changed before the hub began listening. On the first day, and on the day each repository is enrolled, that is nearly every open issue and pull request. The storyboard shows "not known yet" only for a new commit, and does not say whether a first read goes to GitHub, whether that answer is then kept for the next session, or whether the hub backfills.
> WHY: Either the first day saves almost nothing, because each session reads the old issue itself, or the hub fills its store from the App's allowance, which the anti-goal forbids. The design does not choose.
Outcome: changed — scene 2: the first read of a state the hub has never held is read from GitHub once on the App's allowance and kept; there is no filling in advance

## 1.27 — introduction — serious
> NOTE: serious
> WHERE: Goal "works without the hub", scenes 8 and 9, and the per-machine line in scene 10
> NOTE-TEXT: A machine that is not enrolled, points at the wrong hub or runs an older claude-tweaks behaves exactly as it does today and reports no error. The budget view shows only reads it was told about ("mac-studio 2,410 · macbook 1,460"). It has no row for a machine sending nothing through the hub, and no line for budget spent that no source accounts for.
> WHY: A failed introduction on the second Mac looks the same as a working one until the user token runs out. The measure "at most once per change, as counted in the budget view" would pass while uncounted sessions drain the budget.
Outcome: changed — scene 14: a row per enrolled machine, silent ones included, and a line for user-token spend no read path reported; the Measure counts the user token from what GitHub reports as left

## 1.28 — introduction — minor
> NOTE: minor
> WHERE: Anti-goal "a caller that proves which enrolled machine it is"; non-goal "repositories not enrolled with the hub"; goal "no polling for CI"
> NOTE-TEXT: The first-day setup is not listed. It is unsaid how a new machine gets the credential that proves it, which repositories start enrolled (including the claude-tweaks repository the fleet also works in), and whether the App already receives issue, check and workflow-run events in thn-inc and memenu-io or needs each organisation to approve a change.
> WHY: Without these steps, the day the second Mac arrives becomes a discovery exercise. A missing event subscription makes scenes 2 to 5 answer "not known yet" indefinitely, with nothing saying why.
Outcome: changed — scene 1 added: day one lists the App's notices, the enrolled repositories and the machine credential

## 1.29 — introduction — minor
> NOTE: minor
> WHERE: Scene 7 ("held … try again after 10:42") and scene 10 (the LOW row and the 10:28 warning)
> NOTE-TEXT: Holding a read for seven minutes is new behaviour for sessions and for the maintainer watching them. The storyboard does not say how a held session shows that it is waiting on the budget, or what stops it retrying with a plain `gh` call. It also does not say where the budget view lives, or whether the launch-burst warning reaches the maintainer when that page is not open.
> WHY: A warning seven minutes ahead of the threshold changes nothing if it sits on an unopened page. A held session with no visible reason looks like a hang and invites the direct call the hold exists to prevent.
Outcome: changed — scene 9: a held read prints its reason in the session's output; scene 14: the view is a page on the hub and the notice goes out through the hub's notifications
