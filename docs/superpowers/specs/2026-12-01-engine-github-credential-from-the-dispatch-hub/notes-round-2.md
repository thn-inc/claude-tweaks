# Perspective notes — round 2
Status: done

## 2.1 — user — serious
> NOTE: serious
> WHERE: Storyboard sections 1, 7 and 12 (the identity command refuses while an item is held; the hub unreachable; taking a machine off)
> NOTE-TEXT: `engine identity` refuses in both directions while an item's folder exists and says "Finish or stop them first", but nothing shows how to finish or stop an item when no token can be had. On a machine whose hub is gone for good or whose hub token was revoked, finishing needs GitHub, and no stop that works without a token is drawn.
> WHY: The maintainer is locked in: they cannot switch to the keychain to get out, and the held items and their claims stay until they delete folders by hand. That is the anti-goal "a claim never released".
Outcome: changed — storyboard 1 and 12: `engine identity hub --with-held` and `engine identity keychain --with-held` move the held items to the other identity and say so; the plain command still refuses and names the flag

## 2.2 — user — minor
> NOTE: minor
> WHERE: Storyboard section 9 (workflow files)
> NOTE-TEXT: The message says "Remove its grant to end it, and land the change by hand", but not where the kept work is (path or branch; the push was refused, so it is not on GitHub). It also does not say whether ending the item keeps that work. The line appears only when the maintainer types `engine status`, while the item blocks everything else in the repository.
> WHY: The maintainer may remove the grant first, as the sentence orders it, and find the work gone. Or the repository's loop stands still for days because nothing told them.
Outcome: changed — storyboard 9: `docs/engine-setup.md` says the work of an item whose push was refused is only in the item's folder on the machine and is to be copied before the grant is removed

## 2.3 — user — minor
> NOTE: minor
> WHERE: Storyboard sections 5 and 7 against the Measure (a token older than an hour when the engine next looks)
> NOTE-TEXT: Only the first command in a repository gets a 90-second grace. After the machine sleeps or restarts for over an hour, the engine's first look finds a run-out token and a stale report, writes the `waiting` event and prints "cc-router's agent has not reported since …: is it running?". The agent would have fixed it within a minute.
> WHY: The maintainer gets a false alarm on an ordinary morning. Each one is a setup wait "while the hub was reachable", which the measure counts against a target of none.
Outcome: changed — storyboard 5: the 90-second grace holds whenever the engine finds no usable token and the agent's report gives no reason (it is stale, or says ok), not only for the first command in a repository

## 2.4 — user — minor
> NOTE: minor
> WHERE: Storyboard sections 2, 4, 5 and 15 (how a repository joins and leaves `repositories.json`)
> NOTE-TEXT: Any `engine` command typed in a checkout, even `engine status`, adds that repository to the list, although section 5 says `status` and `check` end "having written nothing". The only way off is hand-editing `repositories.json`. What `engine identity hub` prints when typed outside a checkout, with an empty list, is not shown.
> WHY: A status look in a repository never meant for the engine leaves the agent asking the hub every minute. It also leaves a permanent `setup:` line the maintainer must trace to a file nobody told them to edit.
Outcome: changed — storyboard 1, 2 and 5: only `engine check` and `engine once` add a repository to the list, as built; `engine status` adds none; what `engine identity hub` prints with an empty list is shown; "having written nothing" now reads "nothing on GitHub and no event"

## 2.5 — user — minor
> NOTE: minor
> WHERE: Storyboard sections 1, 5 and 11 (the "is it running?" line; what must be true before `engine identity hub`)
> NOTE-TEXT: "cc-router's agent has not reported yet: is it running?" is the only line for three causes: an agent not installed, one not running, and one that predates this order. Section 1 allows the last by letting the pieces land in any order. The on-screen prompt also offers `engine identity hub` without the steps that come first (the sandbox proof, the machine and the repository enrolled).
> WHY: The maintainer checks that the agent is running, finds it is, and has nowhere to go next. Or they choose the hub before the proof that section 11 says comes first.
Outcome: changed — storyboard 1 and 4: the agent writes its report every pass whether or not the hub was chosen, `engine identity hub` refuses unless a report of the last 3 minutes is there, and the refusal names the three causes; the status prompt points at the setup steps that come first

## 2.6 — user — minor
> NOTE: minor
> WHERE: Storyboard section 13 (whose word counts; the engine and the hub share one login)
> NOTE-TEXT: The section settles what counts under the rules, but not what the maintainer sees. A comment, close or label by `dispatch-hub-5098[bot]` looks the same whether the engine or the hub did it, and nothing marks which.
> WHY: Reading an issue afterwards, the maintainer cannot tell who acted. In the withdrawn-item gap they see the bot close the issue and then see the same bot go on building it.
Outcome: declined — the engine's comments and the hub's each say what they are (a question, a closing comment, "Withdrawn from dispatch inbox item"); a signature line would change every comment text of the Merge part

## 2.7 — smallest — minor
> NOTE: minor
> WHERE: Storyboard section 9 (workflow files)
> NOTE-TEXT: No goal asks for this part. The condition holds for any identity without the `workflows` right, the token already lacks it by not asking, and section 10's last line already turns a refused write into a setup wait that names the refusal. The smallest version drops the look at the engine's own change, the special sentence, and the rule that nothing else in the repository is taken; it loses only the tailored wording, which one line in `docs/engine-setup.md` can carry.
> WHY: The order grows a new engine behaviour (a whole repository held by one item) outside its frame. It also files that behaviour under `reason: setup`, the reason the measure counts, with only free text to keep it out of the count.
Outcome: changed — storyboard 9: the recognised case is dropped; a refused push is the setup wait the engine already writes, and its text carries GitHub's own reason, which names the file and the missing right; this reverses 1.11

## 2.8 — smallest — minor
> NOTE: minor
> WHERE: Storyboard section 10 (`engine check` block)
> NOTE-TEXT: The goals and the why-now need three of the six lines: "reaches", "reads a commenter's permission", and "a test command cannot read the token". The two "may" lines read branch rules, which no goal names, and by the storyboard's own words they often end as `not checked`. The "permissions" line can never fail, because section 5 already gives no token unless the file says exactly the six, and the four-line keychain variant adds work to a path the frame only asks to keep working.
> WHY: Half the block is work the frame does not ask for, and one line always prints `ok`, which reads as a proof without being one. Dropping the two rule lines loses an early warning: a required approval on `main` would be found at the first real item's Merge instead.
Outcome: changed — storyboard 10: the "permissions" line is dropped, because GitHub offers no call that says them again and the file is tested on every read; the two rule lines stay, they answered 1.25; the keychain variant is the same lines without "reaches"

## 2.9 — smallest — minor
> NOTE: minor
> WHERE: Storyboard section 4 (the report's eight states and their `engine status` lines)
> NOTE-TEXT: The goal is that the engine "says why", and the measure needs only one distinction: the hub was reachable or it was not. The smallest version keeps `report.json` with `ok`, `hub-unreachable`, and the hub's own error code passed through as it came, with the what-to-do sentences in `docs/engine-setup.md`. It drops the mapping of six hub answers to six named states with six fixed lines.
> WHY: The state names become a third vocabulary beside the hub's error codes and the engine's own reasons, kept in step across three repositories. Dropping it means the maintainer reads `repo_not_enrolled` and looks up the fix instead of reading it in the terminal.
Outcome: changed — storyboard 4: the report keeps four states (`ok`, `hub-unreachable`, `no-hub-token`, `refused`) and passes the hub's own error code and status through; the engine has one line per hub code and a general one for a code it does not know

## 2.10 — smallest — minor
> NOTE: minor
> WHERE: Storyboard sections 2 to 4 (`host` in the request, the answer, the token file path and the `no_installation` text)
> NOTE-TEXT: Nothing in the goals needs a second GitHub host; the non-goals say the engine is for the maintainer only and no new app is made. The smallest version drops the `host` key, the `github.com/` folder level, the engine's host test on every read, and "or the hub has no app for that host".
> WHY: Every piece carries and tests a value that has one possible content, and the hub gains a refusal branch nobody can reach. Dropping it means a later second host needs a `v` bump of the shared file shape.
Outcome: declined — as 1.10: the host stays in the request, the file and the path because the engine's client and the hub's mint are both per host; "no app for that host" is a refusal the hub's mint already has

## 2.11 — smallest — minor
> NOTE: minor
> WHERE: Storyboard section 1 (`engine identity keychain`, `"source":"keychain"`, and the 90-second wait inside `engine identity hub`)
> NOTE-TEXT: The storyboard says no file already means the keychain, so the `keychain` value and its command are a second way to say the same thing. The 90-second wait for the agent's report repeats what `engine status` shows a minute later. The smallest version is `engine identity hub` plus one way back that removes the file, both still refused while an item is held.
> WHY: Two spellings of one state (file absent, file says `keychain`) must be handled alike by the engine and the agent forever, and the command grows a timed wait with its own failure sentence. Dropping them loses a written record that the keychain was chosen on purpose, and the instant confirmation after the choice.
Outcome: changed — storyboard 1 and 14: one spelling, `engine identity keychain` removes `github-identity.json`; the timed wait inside `engine identity hub` is gone, replaced by the check of 2.5

## 2.12 — smallest — minor
> NOTE: minor
> WHERE: Storyboard sections 2, 4 and 15 (the hub's log of minted tokens; the agent deleting token files and the `github-tokens/` folder)
> NOTE-TEXT: No goal or anti-goal needs the mint log. The deletes guard a token that dies within the hour, sits in a folder the sandbox closes, and is never read once the identity is not `hub` or the repository is off the list. The smallest version drops both.
> WHY: The agent gains delete paths in a folder inside the engine's own, and the hub gains a log with nothing in the frame reading it. Dropping them loses the trail of which machine was given a token when, and leaves a dead-or-dying token file on disk for up to an hour.
Outcome: changed — storyboard 4: the agent deletes only a token file whose token has run out, and never the folder; the hub's one log line per mint stays, because a write token handed to a machine should leave a trace of which machine and when

## 2.13 — ownership — serious
> NOTE: serious
> WHERE: Non-goal "no change to the Merge part or any part of slice 2 being built now", against storyboard sections 5, 8, 9 and 10
> NOTE-TEXT: The rules this order states are carried out inside code that Merge (#6386), the loop (#6393) and status (#6388) own. These are the token pick before every GitHub call, a 401 never read as an answer about the item, the setup wait at a Merge checkpoint, "nothing else in this repository is taken", and the new `engine status` lines. Section 8's test covers only "each station that exists when the part is built", and the frame forbids changing those parts' records, so nothing owns the rules at a station that lands later.
> WHY: A Merge CI wait or a loop take built after this part can keep one token for a whole step, or read a 401 as "this commenter has no admin rights", and no record or test would catch it. The goal "never acts with an expired token, also in the middle of a long step" would then hold only by luck of landing order.
Outcome: changed — storyboard 8 and 15, Frame: the engine's part is built after Merge and the loop are in the tree and mends what it finds there; stations never see a token, because the one GitHub client picks it per call and raises one named fault that only the item runner may catch; a standing test fails for a step of the process data without a credential-fault case, and a source scan fails for another module that catches the fault. The Frame now says the status part has landed

## 2.14 — ownership — minor
> NOTE: minor
> WHERE: Sections 2, 4, 5 and 15: the six permissions, the agent's tests and the engine's tests of the token file
> NOTE-TEXT: The set of six has two holders and no named owner: the hub decides what to ask for and the engine accepts only exactly that set. The agent's own test of a good file leaves permissions out, so a file the engine refuses on permissions is reported `ok` and kept for 30 minutes. The line "cc-router's agent replaces it on its next pass" is then untrue, and no state in the section 4 table tells the maintainer what to do.
> WHY: The first time the set changes in one repository before the other, every engine waits for setup with a reachable hub and a report that says `ok`. That is the case the measure targets at none.
Outcome: changed — storyboard 2, 5 and 15: claude-tweaks owns the set of six in the token example and the hub asks for the set its copy names; a file refused for its permissions gets its own line ("the hub and the engine disagree about the set: update the older one"), and "the agent replaces it" is said only for the faults the agent tests

## 2.15 — ownership — minor
> NOTE: minor
> WHERE: Sections 4 and 15: `report.json`, `github-identity.json` and `repositories.json`
> NOTE-TEXT: Only the token file's shape has a named owner with a validator. These three files also cross the repository line, and section 15 names their writers but not who owns their shape or the closed list of report states. The status lines already need what the example report does not carry: GitHub's status for `mint-failed`, the hub's status for `refused`, and a "since" time for `hub-unreachable` where `at` reads as the last ask. Nothing is said about how the hub's and the agent's copies of the example are kept in step.
> WHY: The agent and the engine can each change their side alone. The agent then stops bringing tokens, or the engine has no line for a state, and the maintainer sees a setup wait with a wrong or empty reason.
Outcome: changed — storyboard 2, 4 and 15: claude-tweaks owns the shapes of the identity file, the token file and the report, each with a validator and an example the other two repositories copy from a named release; the report carries `since`, the hub's code and both statuses

## 2.16 — ownership — minor
> NOTE: minor
> WHERE: Sections 2, 4 and 15: taking a repository off `repositories.json`
> NOTE-TEXT: The engine writes the file, but removal is the maintainer editing it by hand, and the agent then deletes that repository's token file. Unlike `engine identity`, nothing refuses the removal while an item of that repository is held. Any `engine` command typed in that checkout adds the line back.
> WHY: A held item can lose its token mid-step through an edit no part guards. A repository the maintainer took off also returns by itself the next time they type `engine status` there, so "which repositories get a token" is not fully the maintainer's decision.
Outcome: changed — storyboard 5 and 15: removing a repository's line is the maintainer's act and is said plainly: its token is no longer renewed, an item held there waits with that reason, and `engine check` in its checkout puts it back

## 2.17 — ownership — minor
> NOTE: minor
> WHERE: The measure, against sections 7 and 9: the `waiting` event with reason `setup`
> NOTE-TEXT: No part owns the facts the measure counts by. The event carries the cause only as free text, whether the hub was reachable lives only in `report.json`, which is rewritten every pass, and the workflow-file wait of section 9 uses the same kind and reason while "the measure does not count it".
> WHY: At the end of the measured period, the count has to be rebuilt by reading event text by hand. Nothing recorded then separates a credential fault with a reachable hub from an outage or a workflow-file item.
Outcome: changed — storyboard 7 and 15: a `waiting` event caused by the credential carries two additive fields, `cause` and `agent` (what the agent last reported), so the measure is counted from the events; a refused push has no `cause` of that kind

## 2.18 — ownership — minor
> NOTE: minor
> WHERE: Sections 2, 5 and 13: the engine's own login
> NOTE-TEXT: On the hub path the engine takes its login from the `login` field the hub wrote. The engine tests the repository, the permissions and the expiry on every read, but never the login, and the storyboard does not say where the hub gets it or what the login is while no token file passes.
> WHY: The rule "its own acts are never answers" rests on a value that another part owns and nobody checks. A wrong or missing login would go unnoticed until a later order lets an act under the app count for something.
Outcome: changed — storyboard 2 and 5: the hub composes the login from the app's slug, and the engine refuses a token file with an empty login; a wrong login changes nothing today, because no act of a bot counts

## 2.19 — token-cost — serious
> NOTE: serious
> WHERE: Storyboard section 10, last line ("A write that GitHub still refuses on a real item is a setup wait ... and costs no worker"), against sections 8 and 9
> NOTE-TEXT: Only the workflow-file case says "nothing else in this repository is taken until it ends". For any other write-only refusal (a required approval on main, a restricted push, a branch whose rules were "not checked"), reads still succeed, so nothing stops the loop from taking the next item and running its Build worker. A green `engine check` is advice ("try one named item first"), not a condition for the loop to take items.
> WHY: One wrong branch rule could spend a full worker run on every queued item in that repository, all of them then stuck at Merge behind the same fault. The cost grows with queue length rather than being capped at one run, and it draws down the weekly room shown in `engine status`.
Outcome: changed — storyboard 8: an item that waits on setup is still its repository's one item, so the next item there is queued, as admit does today; a refusal of every write costs at most one worker run per repository, and a test of the part shows it

## 2.20 — token-cost — minor
> NOTE: minor
> WHERE: Storyboard section 8, the closing test sentence ("at each station that exists when the part is built")
> NOTE-TEXT: The proof that a credential fault adds no try and writes no `sent-back` event covers only the stations present when this part is built. Nothing says a station added later (the loop is still being built) must pass the same test.
> WHY: A later station that reads an expired or refused token as an ordinary failure would send the item back to Build, which is a second full worker run for a fault that needed none.
Outcome: changed — storyboard 8: the standing test of 2.13 covers a station added later

## 2.21 — token-cost — minor
> NOTE: minor
> WHERE: Storyboard section 8, the table rows "After a worker ended" and "At Merge" ("the step waits and is repeated from its checkpoint")
> NOTE-TEXT: The promise is stated in worker runs ("No second worker"), not in model calls. The storyboard does not say whether any repeated step (the checks after Build, "the facts" at Merge) contains a model call that is not a worker, or whether its result is kept in the checkpoint.
> WHY: If such a step does call a model, every credential wait repeats that call, and a flapping hub or a token that runs out several times in one long CI wait multiplies it with nothing bounding the count.
Outcome: changed — storyboard 8: for every worker step, the worker's result is recorded before the step's first GitHub call, so no step that ran a model is repeated for a credential fault; the standing test checks it per worker step

## 2.22 — token-cost — minor
> NOTE: minor
> WHERE: Storyboard section 9 ("Such an item costs one worker run before it is found")
> NOTE-TEXT: The cost is bounded at one worker run per item but not per period, and the measure deliberately does not count it. Nothing in the design counts how many worker runs end at a refused workflow push.
> WHY: A repository whose items often touch `.github/workflows/` pays a full Build each time, only for the item to stop and block the repository. With no count, the frame's "not this order's" deferral of an earlier stop cannot be revisited on evidence.
Outcome: declined — the wait's event carries GitHub's reason, so the refused pushes can be counted from the events when the accepted risk is looked at again; no new counter

## 2.23 — token-cost — minor
> NOTE: minor
> WHERE: Storyboard sections 7 and 8 ("one `waiting` event"; "the item is not taken; it keeps its place") and section 5's per-repository `engine status` lines
> NOTE-TEXT: It is not said whether "one event" is per wait, per item, or per look. For items that are not taken during an outage, it is not said whether each loop pass writes another event. The status lines grow by one sentence per repository in `repositories.json`, which only shrinks by hand-editing.
> WHY: Any session or later part that reads the event log or `engine status` with a model pays for text that grows with outage length and with every checkout an `engine` command was ever typed in, unless the event is written once per wait.
Outcome: changed — storyboard 7: the event is written once per wait, which the engine's `waiting.json` already keeps, also for an item that was not taken

## 2.24 — introduction — serious
> NOTE: serious
> WHERE: Problem ("every probe of the engine so far used the maintainer's own login in its place") against storyboard sections 1 and 14
> NOTE-TEXT: The storyboard never says how the engine runs under the maintainer's login today, or what happens to that way of running once the new engine lands. Section 1 shows the maintainer's machine as "no GitHub identity", so the stand-in is either cut off or still open, and neither is drawn. The only way back from a faulty hub path is `engine identity keychain`, which on this machine points at an item that does not exist.
> WHY: If the stand-in stays open, the engine can still act as the maintainer and the anti-goal fails without anyone choosing it. If it closes when the engine's part lands, probing of the slice 2 parts being built now stops until the hub's and the agent's pieces in two other repositories also land.
Outcome: changed — storyboard 1 and 10: says the stand-in was the maintainer's token placed in the keychain item for probes, never a path of the engine; the keychain path is unchanged, so probing goes on; `engine check` now fails when the engine's own login has admin rights, on either path

## 2.25 — introduction — minor
> NOTE: minor
> WHERE: Storyboard section 1, the refusal while the engine holds an item
> NOTE-TEXT: The refusal is drawn only for a machine that already chose the hub. The maintainer's machine may hold item folders left by probes run under the maintainer's login, and the storyboard does not show what `engine identity hub` prints then, or under which identity those items are finished or stopped.
> WHY: The first command of the introduction may be refused, with a line that names the wrong holder. "Finish or stop them first" then asks for an identity the machine does not have.
Outcome: changed — storyboard 1: the refusal names no holder ("held on this machine"), and `--with-held` is the way through for items left by probes

## 2.26 — introduction — minor
> NOTE: minor
> WHERE: Storyboard section 1 ("the three pieces can land in any order") and the states table in section 4
> NOTE-TEXT: The table has a line for a hub older than the agent, but none for an agent older than the engine. There, `engine identity hub` prints "has not reported yet: is it running?" although the agent is running and only lacks the new pass. Nothing shows the maintainer that all three pieces are present before the choice is made.
> WHY: The maintainer is sent to restart an agent that needs an update. The choice stands, so the engine then waits on setup, the very event the measure counts.
Outcome: changed — storyboard 1: same change as 2.5; an agent older than the engine writes no report, so the choice is refused with that cause named

## 2.27 — introduction — minor
> NOTE: minor
> WHERE: Storyboard section 10, the two "may" lines, against Why now (the proof with the real credential)
> NOTE-TEXT: Until now the engine acted with an admin login, so the first `engine check` as the bot is the first time the rules on `main` and `claims-registry` meet an account without admin rights. The storyboard shows the FAILED and "not checked" lines but no setup step that gives the app its place in those rules. That check can run only after all three pieces have landed.
> WHY: The first day probably ends at a FAILED line or at "try one named item first", with nothing saying what to change on GitHub. The assumption the Merge part rests on is tested last, when a miss costs the most.
Outcome: changed — storyboard 10: a failed rule line ends with what to change on GitHub; the hub's part is accepted only when a token it minted has read a commenter's permission on thn-inc/claude-tweaks, so the Merge part's assumption is proven by the first part that can start

## 2.28 — introduction — minor
> NOTE: minor
> WHERE: Storyboard sections 1 and 14 (no `github-identity.json` means the keychain; hub chosen while a keychain item also exists)
> NOTE-TEXT: An engine process of the released version that is already running reads the keychain token once and never looks at `github-identity.json`. The refusal in section 1 guards held items, not a running older process. So after `engine identity hub` on a machine with a keychain item, the old process acts as the keychain identity beside new commands acting as the app's bot.
> WHY: Two identities work the same repositories during the switch. Each reads the other's acts as those of some other account without admin rights, not as its own.
Outcome: changed — storyboard 1: `engine identity` refuses while an engine process holds the lock
