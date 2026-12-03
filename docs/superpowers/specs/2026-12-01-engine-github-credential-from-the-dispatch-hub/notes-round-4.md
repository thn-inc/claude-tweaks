# Perspective notes — round 4
Status: done

## 4.1 — user — serious
> NOTE: serious
> WHERE: Storyboard section 10, "What the loop requires" (against section 1, "An engine is running")
> NOTE-TEXT: The loop runs the check lines only "when it starts and when the identity file changes", but section 1 refuses any identity change while an engine is running, so the second trigger can never fire. The failure line tells the maintainer to add the app to the bypass list or take the repository off the list, and nothing says the loop looks again afterwards or that they must restart it.
> WHY: Every other setup wait in the storyboard ends by itself once the cause is gone, so the maintainer will fix the rule and walk away. The loop then keeps taking nothing in that repository, and a rule added after start is found only by a real item failing.
Outcome: changed — storyboard 10: the trigger "when the identity file changes" is gone; the loop makes its two checks when it starts and, for a repository, before the first item it takes there in this run; a failure is cleared by starting the engine again, and its line says so (4.7)

## 4.2 — user — serious
> NOTE: serious
> WHERE: Storyboard section 1, last paragraph (the probes' stand-in), against the first `engine status` example and the frame's Problem
> NOTE-TEXT: On the maintainer's machine `engine status` prints "no GitHub identity on this machine", yet `engine once` and `engine check` are said to run there "exactly as today", which the frame says means the maintainer's own login. The storyboard never shows what the stand-in is, what `engine status` prints while it is active, or whether it still applies after `engine identity hub` or under a released-version engine on that machine.
> WHY: The maintainer cannot tell from the screen which identity a command is about to act as on the one machine that exists today. The claim that a released engine there "finds no token and waits; it never becomes another identity" sits unexplained beside probes that did find the maintainer's login there, which is the silent fallback the anti-goals forbid.
Outcome: changed — storyboard 1: says what the code says: the engine's commands take their token from the keychain item only and remove every ambient token variable, so with no keychain item every `engine` command that needs GitHub stops at the missing-credential line; the probes' token came from outside those commands; a person's login is used only when that person stores their own token in the keychain item, which `engine status` names and the loop refuses

## 4.3 — user — minor
> NOTE: minor
> WHERE: Storyboard section 10, the two "may" lines and "A `not checked` line does not stop the loop"
> NOTE-TEXT: A protected branch is the kind that carries refusing rules, and it is also the case the check reports as `not checked` while the loop goes on. The advice "try one named item first" does not say that this means running a real item through to a real merge.
> WHY: The maintainer can read a block with no FAILED line as cleared and switch `engine: on`. The refusal is then first met at Merge, after a worker run, with the item holding the repository's one place.
Outcome: changed — storyboard 10: the line reads `not proven`, says the token never carries administration so only rulesets can be read, and the block ends by saying a named item must be run through to its merge before `engine: on`

## 4.4 — user — minor
> NOTE: minor
> WHERE: Storyboard section 5, "The 90 seconds", as applied to `engine status`
> NOTE-TEXT: When the agent's report is stale or missing, `engine status` waits up to 90 seconds before printing its `setup:` line. It is not said whether this repeats per repository on the list, and no example shows status with several repositories in different states.
> WHY: The command the maintainer types to find out what is wrong is slowest when the agent is dead, and it stalls again on every retry. They may read the stall as a second fault.
Outcome: changed — storyboard 5: `engine status` never waits; the 90 seconds belong to `engine check`, `engine once` and the loop; an example shows one line per repository

## 4.5 — user — minor
> NOTE: minor
> WHERE: Storyboard section 1 ("cc-router's agent has not reported…"), section 5 ("is it running?") and the section 4 table ("enrol it there", "install it there")
> NOTE-TEXT: These lines name a cause but give no next step. The agent line offers three causes with no way to tell them apart or to check or start the agent, and the repository line does not say how a repository is enrolled on the hub. Also, `engine identity hub` succeeds with "brings a token … within a minute" on a machine with no hub token, because the report cannot say `no-hub-token` before any repository is listed.
> WHY: The maintainer has to know cc-router's and the hub's commands from elsewhere. They also learn the machine is not enrolled only one step later, after being told the tokens are on their way.
Outcome: changed — storyboard 1, 4 and 5: the agent lines tell a missing report from a stale one and name `cc agent ensure` or an update; the enrolment and installation lines name the setup document's section; the report gains `machine` (`enrolled` or `no-hub-token`) and `engine identity hub` is refused on a machine with no hub token

## 4.6 — user — minor
> NOTE: minor
> WHERE: Storyboard sections 5 and 15, taking a repository off the engine's list
> NOTE-TEXT: The only way to take a repository off is to hand-edit `repositories.json`, which the loop's own failure line recommends as a fix, although identity has a command. A slip there makes the list unreadable for every repository. Typing `engine check` in the removed checkout, the natural way to look at it, puts it straight back and has a token minted for it.
> WHY: A routine action carries a risk to all repositories on the machine. The maintainer also has no way to inspect a removed repository without putting it back on the list.
Outcome: declined — removing a line by hand is how the released list works, and an unreadable list already stops every `engine` command by name whether or not tokens come; the failure line no longer recommends it (4.7); a command that takes a repository off is named in the final report as noticed outside this order

## 4.7 — smallest — serious
> NOTE: serious
> WHERE: Storyboard section 10, "What the loop requires", with the two "may merge to main" / "may write the claims branch" lines and the row "Whether the loop may take items in a repository" in section 15
> NOTE-TEXT: No goal asks for branch rules to be read, for the loop to gate on `engine check`'s lines at start and on identity change, or for the loop to refuse an identity with admin rights. The smallest version keeps three lines of the block ("reaches", "reads a commenter's permission", "a test command cannot read the token") as a typed check, and lets a refusing rule surface as the setup wait section 8 already gives. Dropping the rest loses finding a refusing rule before the first worker starts, at a cost section 10 itself puts at one item's worker runs per repository.
> WHY: The largest piece of the storyboard serves no goal, and its waits carry no `cause: credential`, so the measure cannot see it. It adds behaviour to the loop, which the non-goals say this order does not change, and it has a blind spot of its own ("not checked" when the rules need administration to read).
Outcome: changed — storyboard 10 and 15: the loop no longer reads branch rules; it requires only that a test command cannot read the token and, on the keychain path, that the fixed token's login has no admin rights; the two "may" lines stay in the typed `engine check`, where they answer 1.25. On the hub path the admin rule does not apply, because GitHub may report the app's bot as admin while the token carries no administration. This partly reverses 3.26

## 4.8 — smallest — minor
> NOTE: minor
> WHERE: Storyboard section 1 (the "keychain holds a fixed token" refusal and `engine identity keychain`) and section 14 (the warning for a keychain item added after the hub was chosen)
> NOTE-TEXT: The goals need one marker that a machine is set up for the hub path, and `github-identity.json` written by one command is that. The one-identity-per-machine rule, the way-back command and the section 14 warning serve a machine that has both a fixed token and a hub, which the storyboard says is not the maintainer's machine, and the non-goals say nobody else gets an engine. Dropping them loses the guard against falling to the keychain when the engine's folder is lost on such a machine.
> WHY: Three behaviours and their messages are built and tested for a machine that does not exist during the measured period.
Outcome: declined — a lost identity file must never turn into another identity, which is the first anti-goal; the rule costs one keychain lookup, and the way-back command is the only way to undo the choice without deleting a file by hand

## 4.9 — smallest — minor
> NOTE: minor
> WHERE: Storyboard section 1 (the "no report from the agent" refusal with its 90-second wait) and section 4 (the report written "whether or not the hub was chosen")
> NOTE-TEXT: Section 5 already has the line for a chosen hub with a silent agent ("cc-router's agent has not reported since 11:40: is it running?"). The smallest version lets the choice be made without the precondition, and the agent writes a report only once the hub is chosen. Dropping it loses catching a missing or old agent at the moment of choosing instead of at the first command.
> WHY: The same fault is diagnosed in two places, and the agent gains a duty on every machine with an engine folder, including those that never choose the hub.
Outcome: declined — the report before the choice is what lets `engine identity hub` refuse on a machine with no agent, an old agent or no hub token, at the moment of choosing and not at a later wait (2.5, 3.3, 4.5)

## 4.10 — smallest — minor
> NOTE: minor
> WHERE: Storyboard section 8, "What this order owns, for a station added later"
> NOTE-TEXT: The goals are met by a credential-fault case for each station that exists when the engine's part is built. A test that reads the process data and fails for any future step without such a case goes beyond that. Dropping it loses the automatic catch for a station added later, which would then rest on that station's own tests.
> WHY: The order takes on a standing rule over stations it does not own, and its first failures land as defects in the Merge and loop parts that the non-goals keep out of this order.
Outcome: declined — the per-step test is what keeps "a credential fault costs no worker run" true for a station added later (2.13, 2.20); the source scan was already cut (3.7), and the engine's part fixes what the test finds

## 4.11 — smallest — minor
> NOTE: minor
> WHERE: Storyboard section 4, the table of seven `engine status` line endings, one per report state and hub error code
> NOTE-TEXT: The goal is that the engine "says why", and the measure needs only `hub-unreachable` told apart from the rest. The smallest version prints the agent's state and the hub's own status and error code as they are, with one pointer to `docs/engine-setup.md`. Dropping the table loses the what-to-do sentence in the terminal for each code.
> WHY: The engine carries a copy of the hub's error vocabulary that has to follow every code the hub adds; the "any other code" row shows that this drift is already expected.
Outcome: declined — as 3.12: the per-code line is the "what to do" at the terminal, and a code the engine does not know falls to the general line

## 4.12 — ownership — serious
> NOTE: serious
> WHERE: Storyboard section 8 (a token GitHub refuses with a 401), against section 4 (the agent's tests) and section 5 (the engine's tests)
> NOTE-TEXT: Nothing owns replacing a token that the agent's tests pass but the engine cannot use. After a 401 the file still parses, names the repository and has more than 30 minutes left, so the agent asks for nothing, the engine may not call the hub, and only the agent may delete the file. The same hole exists for a file with no `login`, which the engine tests and the agent does not.
> WHY: "The step repeated when a token is there" is already true the moment the wait starts. The builder must either invent a retry rule (a tight loop of 401s) or leave the item stuck for up to half an hour after the cause is fixed. `engine status` has no line for it, and the event would carry `agent: ok`.
Outcome: changed — storyboard 4, 8 and 15: the engine removes a token file whose token GitHub refused with a 401, only while the file still holds that token, and the agent brings a new one on its next pass; a waiting step is tried again when the file holds a token other than the one that failed, known by its expiry time; a file refused for its login or permissions says how its wait ends

## 4.13 — ownership — minor
> NOTE: minor
> WHERE: Frame, why now ("must land before the loop is switched on") and non-goals; storyboard section 10 "What the loop requires" and its row in section 15
> NOTE-TEXT: The storyboard gives the loop three new duties: run the check lines, refuse an identity with admin rights, and write a waiting event. The loop belongs to another part being built now, which the frame says is not changed, and section 15 names only "the engine" as owner. Section 8 says how stations meet the new rule without changing; section 10 says nothing of the kind for the loop.
> WHY: The refusal of an admin identity is the only thing that enforces the frame's ordering rule. Until someone builds it, a loop switched on under the probes' stand-in login runs as the maintainer, and neither part's record says who builds it.
Outcome: changed — storyboard 10 and 15: the loop's two checks are built by this order's engine part, as an addition to the loop after the loop's own part (#6393) has landed, and that part's record is not changed

## 4.14 — ownership — minor
> NOTE: minor
> WHERE: Storyboard section 2 (what the hub checks) and section 15 row "Which repositories get a token"
> NOTE-TEXT: The table gives this decision to the maintainer's two acts: enrolment on the hub, and `engine check` typed on a machine where the hub was chosen. The hub, the only part that mints, checks enrolment alone. The list and the identity choice are enforced only by the agent choosing not to ask.
> WHY: Any holder of an enrolled machine's hub token can get a write token for any enrolled repository, on a machine where the hub was never chosen. "Nothing happens on a machine until the maintainer types engine identity hub" rests on a part that does not own the decision.
Outcome: accepted-risk — a machine enrolled with the hub can have a token minted for any repository enrolled there, whatever that machine's list or choice of identity says; the hub checks enrolment only and logs each mint, and a limit per machine is a hub setting, which the non-goals exclude. Storyboard 2 and 15 now say this plainly

## 4.15 — ownership — minor
> NOTE: minor
> WHERE: Storyboard section 13 (whose word counts) and the frame goal "for whatever else the hub does under the same app"
> NOTE-TEXT: The table lists two acts of the hub under the shared login. It leaves out what the hub's runs do under their run tokens (push, comment, close or merge a pull request), and what a second machine's engine does under the same login. All of those would be read by an engine as its own acts.
> WHY: The engine tells "I did this" from "someone else did this" by login. A pull request merged or closed by a hub run, or by another machine, can be taken for the engine's own finished step when it repeats from a checkpoint.
Outcome: changed — storyboard 13: the table gains a row for a run the hub started (its run tokens are the same app's) and a row for another machine's engine; nothing under the app's login is ever an answer or a grant, and the claim keeps two machines off one item

## 4.16 — ownership — minor
> NOTE: minor
> WHERE: Storyboard section 10, "the loop runs these lines itself when it starts and when the identity file changes"
> NOTE-TEXT: Section 1 says the identity cannot change while an engine is running and nothing else changes the file, so the second trigger can never fire. The changes that can happen during a run have no owner: a card switched to `engine: on` after the loop started, and a branch rule added on GitHub.
> WHY: A repository switched on while the loop runs is taken without its lines ever being run. The claim that a refusing rule is found before any worker starts does not hold for it.
Outcome: changed — storyboard 10: same change as 4.1; a repository whose card is switched to `engine: on` while the loop runs is checked before the first item taken there

## 4.17 — ownership — minor
> NOTE: minor
> WHERE: Storyboard section 8, "The engine and the hub draw on one hourly allowance, the app installation's"
> NOTE-TEXT: The allowance is shared by the engine's once-a-minute looks, the hub's own work and the hub's run tokens. No part owns the budget or a share of it.
> WHY: The engine's polling can use up the allowance the hub needs for work this order promises not to touch, and the reverse stalls every engine item. The measure counts neither, because a spent limit is not a credential wait.
Outcome: accepted-risk — the engine, the hub and the hub's runs draw on the app installation's one hourly allowance and no part budgets it; the engine's use is bounded by one item per repository and one look a minute, and a spent allowance is the existing "GitHub could not be read" fault, which costs no worker; the pre-mortem weighs it

## 4.18 — token-cost — minor
> NOTE: minor
> WHERE: Section 2 ("does not refuse a missing one") against section 8 (the credential fault is a missing, run-out or 401 token)
> NOTE-TEXT: The engine accepts a token that lacks one of the six permissions, and `engine check` has no line for permissions. What GitHub then answers at the step that needs it (a 403 or a 404 on a read, such as the CI result or a commenter's permission) is not classed anywhere. Section 8's promise and its suite test cover only a token that runs out.
> WHY: If a station reads that refusal as a fact about the item (CI failed, send back to Build), each try spends a worker run. That repeats for every item for as long as the engine's set is ahead of the hub's ask, which is a state the design creates on purpose.
Outcome: changed — storyboard 2, 5 and 8: the 403 GitHub gives an app's token that lacks a permission is the same credential fault as a 401, so it is never read as a fact about the item; `engine status` names a permission the token lacks ahead of time

## 4.19 — token-cost — minor
> NOTE: minor
> WHERE: Section 8, the row "Before an item is taken", with sections 7 and 12
> NOTE-TEXT: An item is refused only when the token is already unusable at the moment it is taken. Nothing stops the engine from taking a new item and starting a worker while the agent's report already says `refused` or `hub-unreachable` and the token has minutes left.
> WHY: The worker's result is recorded, but it cannot be pushed. It then sits through the outage, or is thrown away when the item is let go by hand on a machine taken off the hub. That is one item's worker runs per repository, which a look at the report before taking an item would save.
Outcome: declined — a worker's result is recorded before any GitHub call and is pushed when a token is there again, so a run started before an outage is not spent twice; it is thrown away only when the item is let go by hand, and section 12 stops a machine's items first

## 4.20 — token-cost — minor
> NOTE: minor
> WHERE: Section 10, the `not checked` line and "try one named item first"
> NOTE-TEXT: The token never carries administration, so on a branch whose protection needs administration to read, the two "may" lines are always `not checked` and the loop goes on. The only probe the design offers for such a repository is a whole named item.
> WHY: Where the rules are unreadable, a refusing rule is found only at Merge, after all of one item's worker runs are paid. The "found before any worker starts" bound holds only where the rules can be read.
Outcome: changed — storyboard 10: same change as 4.3; with the loop no longer reading rules (4.7), the storyboard says a refusing rule is found by `engine check` or by the first item, at one item's worker runs per repository

## 4.21 — token-cost — minor
> NOTE: minor
> WHERE: Section 9, "Such an item costs one worker run before it is found"
> NOTE-TEXT: An item that changes a file under `.github/workflows/` is found only at the push. Nothing screens it before Build (for example from the files its record names), and the worker is not told the path cannot be pushed. The cost is one worker run per such item, with the work then copied out by hand.
> WHY: The spend grows with the number of items that touch workflows rather than being paid once. Each one also holds its repository's one place until a person ends it.
Outcome: accepted-risk — as 1.20 and 3.19: an item that changes a workflow file costs one worker run each time it is granted

## 4.22 — introduction — minor
> NOTE: minor
> WHERE: Storyboard section 1 (`engine identity hub` and its answer) and the last sentence of section 2
> NOTE-TEXT: `repositories.json` already exists today, so every repository the probes put on it starts getting tokens the minute the hub is chosen. The command's answer does not name them. Section 2 says a repository gets a token only when `engine check` or `engine once` was typed "on a machine where they chose the hub", which is untrue for those earlier entries.
> WHY: On the first day the engine's reach is set by a list the maintainer built for another purpose and may not remember. The promise that "nobody puts one there without seeing it" holds only for repositories added after the switch.
Outcome: changed — storyboard 1 and 2: `engine identity hub` names every repository on the list, and section 2 says a repository gets a token when it is enrolled on the hub and on the list, whenever it was put there

## 4.23 — introduction — minor
> NOTE: minor
> WHERE: Storyboard section 1, the success line of `engine identity hub` ("brings a token for each repository on the engine's list within a minute")
> NOTE-TEXT: The command checks only that the agent reported. It does not check that the hub has the token call or that the listed repositories are enrolled, so it prints a promise it cannot know. The first-day order across the three repositories is never drawn in one place: hub deployed, agent updated, repository enrolled, sandbox proof, items drained, engine stopped, choice, `engine check`, bypass rule.
> WHY: The maintainer can make the choice, restart the engine and leave. They learn only from a later `setup` wait that the hub is older than the agent or a repository is not enrolled, and each prerequisite surfaces one refusal at a time.
Outcome: changed — storyboard 1 and 16: the success line promises nothing about the hub and says to type `engine status` in a minute; a new section draws the first day in order

## 4.24 — introduction — minor
> NOTE: minor
> WHERE: Storyboard section 1, last paragraph (the probes' stand-in), against the first `engine status` picture
> NOTE-TEXT: The maintainer's machine is drawn as "no GitHub identity", yet `engine once` and `engine check` are said to work there today under a stand-in login. What the stand-in is and how it gets in are unsaid. So is whether it still works on that machine once the hub is chosen.
> WHY: The switch on this one machine is the whole introduction. The reader cannot tell whether the old habit ends that day or stays as a way for the engine to act as the maintainer beside the bot, which is the condition the order exists to end.
Outcome: changed — storyboard 1: same change as 4.2; once the hub is chosen the engine's commands read the token file and nothing else

## 4.25 — introduction — minor
> NOTE: minor
> WHERE: Storyboard section 10 ("What the loop requires"), against the non-goal "no change to any part of slice 2 that is being built now" and "Why now"
> NOTE-TEXT: The loop's two new behaviours (running the check lines at start, taking nothing under an admin identity) are not assigned to a part. Because the engine's part is built after the loop is in the tree, the loop exists for a time without them. Nothing drawn covers that interval.
> WHY: "Must land before the loop is switched on" then rests on the maintainer's memory alone. A loop switched on early under a fixed admin token takes items that later block `engine identity hub`, and its acts cannot be told apart from the maintainer's.
Outcome: changed — storyboard 10: same change as 4.13; until this order lands, a loop started on the maintainer's machine finds no keychain item and takes nothing

## 4.26 — introduction — minor
> NOTE: minor
> WHERE: Storyboard section 1, `engine identity keychain` as "the way back"
> NOTE-TEXT: Its success output is not drawn. On the maintainer's machine it leads back to no identity at all, since no keychain item exists and the decision rules out a bot account. Every switch in either direction requires the engine stopped and every held item finished or let go by hand.
> WHY: There is no side-by-side period and no working fallback for the only user. If the hub path misbehaves in its first days, the loop cannot run until the hub path is fixed, and the storyboard never says so.
Outcome: changed — storyboard 1: the output of `engine identity keychain` is drawn, and the storyboard says that on the maintainer's machine there is no second path beside the hub, by the decision this order starts from
