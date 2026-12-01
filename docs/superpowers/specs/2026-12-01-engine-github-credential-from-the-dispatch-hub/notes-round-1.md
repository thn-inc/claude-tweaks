# Perspective notes — round 1
Status: done

## 1.1 — user — serious
> NOTE: serious
> WHERE: Storyboard sections 1, 5 and 13 (set up once; the first-time message; "no hub on this machine")
> NOTE-TEXT: Every message assumes cc-router's agent is running and already knows the engine path, and no message covers the case where it is not. With no identity file (agent old, stopped or never started), status says "fixed token from the keychain (no hub on this machine)" on a machine that is enrolled. With a stale identity file (agent died after a good pass), the state still reads `ok` and "the agent brings one within a minute" is untrue.
> WHY: The maintainer's own machine has no keychain item, so the first thing they meet is a message pointing at the keychain path the decision rejected. A dead agent gives an endless wait with a cause the engine cannot name, although `writtenAt` is there to detect it.
Outcome: changed — storyboard 1 and 5: the engine owns the choice of identity (`github-identity.json`, written by `engine identity hub`), a machine with no choice and no keychain item is told both ways to set one up, and the agent's report carries its time so a report older than 3 minutes reads "cc-router's agent has not reported since …"

## 1.2 — user — serious
> NOTE: serious
> WHERE: Storyboard section 13 ("Moving a machine ... is done while the engine holds no item") against sections 1 and 4 (the agent starts by itself; the identity file is removed when the machine is not enrolled)
> NOTE-TEXT: The maintainer is told to switch identity only while the engine holds no item, but has no lever for it. The switch to the hub happens on the agent's first pass, and the switch back to the keychain happens when the agent removes the identity file. Nothing shows the engine refusing or announcing a switch while it holds an item.
> WHY: The first real switch (from the maintainer's own login used in every probe so far) can land mid-item. The engine's earlier comments and pull request then belong to an admin login whose acts count as answers. An un-enrolment with a keychain item present is the silent fallback the anti-goals forbid.
Outcome: changed — storyboard 1: `engine identity hub` and `engine identity keychain` are the only switch and refuse while the engine holds an item; the agent never changes the identity

## 1.3 — user — minor
> NOTE: minor
> WHERE: Storyboard section 8, the workflow-file refusal ("Remove the item's grant to end it; a workflow change is landed by hand")
> NOTE-TEXT: The refusal is reported as `setup`, though nothing on the machine is wrong and nothing the maintainer sets up can fix it. "Remove the item's grant to end it" does not say what state the item is left in, whether other items in the repository go on, or how to know beforehand which items will hit it.
> WHY: The maintainer learns only after a full build that the item can never be pushed, reads "setup" as a machine fault, and has to guess the way out.
Outcome: changed — storyboard 9: the line says the item cannot be landed by the engine, that it stays at its checkpoint with its work kept, that nothing else in that repository is taken until it ends, and how to end it; Frame: the measure counts token faults only

## 1.4 — user — minor
> NOTE: minor
> WHERE: Storyboard sections 3, 4 and 7 (the agent's states and the status wording for them)
> NOTE-TEXT: Only `repo-not-enrolled` is shown with a next step. `hub-unreachable` says what happened but not what to do. `refused` folds together a revoked hub token (re-enrol the machine), a GitHub mint failure and a malformed request, and no wording is shown for it, `no-installation` or `not-github-com`.
> WHY: For the causes the maintainer can fix (re-enrol the machine, install the app, a repository on another host), they see a wait without the one fact that tells them which fix applies.
Outcome: changed — storyboard 3 and 4: every state has its line and next step; `refused` is split into `machine-refused`, `mint-failed` and `refused` with the hub's status, and `machine-not-enrolled` is added

## 1.5 — user — minor
> NOTE: minor
> WHERE: Storyboard section 5, the first `engine once` in a repository ("no GitHub token yet ... waiting: setup")
> NOTE-TEXT: The first command in every new repository ends in `waiting: setup` by design, because the repository only gets on the agent's list by typing that command. The picture does not say whether the command keeps waiting and goes on when the token arrives, or has ended and must be typed again.
> WHY: The maintainer either retypes blindly or leaves a command they think is still working. A wait that every new repository produces also reads like the fault the measure says should never occur while the hub is reachable.
Outcome: changed — storyboard 5: the first command in a repository waits up to 90 seconds for its token and writes no event unless that runs out; what happens then is said per command

## 1.6 — user — minor
> NOTE: minor
> WHERE: Storyboard sections 1 and 9 ("proves the identity once per repository, before the loop is switched on"; `engine check` "writes nothing")
> NOTE-TEXT: Nothing shown remembers or displays that a repository was checked, and nothing stops or warns when the loop is switched on for a repository that was not. The check also tries reads only, so the three write permissions are reported as granted but never exercised.
> WHY: The maintainer can switch the loop on believing the identity is proven when the check was never run there. A write that fails then shows up first on a real item.
Outcome: changed — storyboard 5 and 10: the engine refuses on every read a token file that names another repository or carries a permission beyond the six, so the limits do not rest on a remembered command; `engine check` still writes nothing, and reads the branch rules instead (1.25)

## 1.7 — smallest — minor
> NOTE: minor
> WHERE: Storyboard section 11 (Revoking), with the hub's "record of each engine token it handed out" in the cast and section 14, and the 401 retry in section 8
> NOTE-TEXT: No goal, anti-goal or measure asks for revocation, yet it brings a store of live GitHub tokens at the hub, revoke calls on three hub events, and the engine's "read the file once more and retry" path. The smallest version drops all of it and lets a token run out within its hour, keeping only "a 401 is a setup fault, never an answer about the item". Dropping it loses up to 60 minutes of a live one-repository token after a machine is retired or its hub token is revoked.
> WHY: The hub gains a new place where usable tokens are kept, and three repositories gain work, for a window the frame never names as a problem.
Outcome: changed — storyboard 12 and the cast: the hub keeps no token and revokes none; revoking a machine stops new tokens and the last one runs out within the hour; the hub logs each mint without the token; the 401 retry is gone from section 8

## 1.8 — smallest — minor
> NOTE: minor
> WHERE: Storyboard section 2, last paragraph (the hub answers with the same token while its last one has more than 35 minutes left)
> NOTE-TEXT: The agent already asks only when the file is missing, unreadable or under 30 minutes, which by itself gives two tokens an hour per repository. The hub-side reuse matters only when an agent keeps asking because it cannot write its file, and it needs the hub to keep each token readable. The smallest version mints on every ask; dropping the reuse loses a cap on GitHub mint calls from a broken agent (at most 60 an hour per repository).
> WHY: It is the second reason the hub must store tokens, so the stored-token record cannot be dropped while this stays, and nothing in the goals pays for it.
Outcome: changed — storyboard 2: the hub mints on every ask; the agent asks only when the file fails a test

## 1.9 — smallest — minor
> NOTE: minor
> WHERE: Storyboard section 9 (`engine check`), the lines "reads an issue", "reads the claims branch", "reads workflow runs", and the closing sentence about the keychain token
> NOTE-TEXT: The goals and the why-now need three lines: "reaches" (one repository), "permissions" (exactly the six, so no administration), and "reads a commenter's permission" (the Merge part's assumption). The other three reads repeat what "permissions" already shows, and running the block on the keychain path yields two lines of `not checked`. Dropping them loses early notice of a granted permission that still does not cover an endpoint, which the first real item would show as a setup fault anyway.
> WHY: The proof grows to six probes and a second mode, each to build and keep true, where three probes on the hub path cover what the frame asks to be proven.
Outcome: changed — storyboard 10: the lines "reads an issue", "reads the claims branch" and "reads workflow runs" are gone; the block is reaches, permissions, a commenter's permission, the two rule lines (1.25) and the sandboxed read (1.13); with the keychain token the first two lines are left out

## 1.10 — smallest — minor
> NOTE: minor
> WHERE: Storyboard sections 2, 4 and 5: `host` in the request and the answer, the `github.com/` level in the token path, the "name this host" check, the `no_installation` wording "no app for that host", and the state `not-github-com`
> NOTE-TEXT: The hub path serves github.com only and no goal names a second host, so the smallest version drops the host from the wire, the path, the engine's check and the state list. The storyboard also says the engine's list names no host, so it does not show how the agent could ever arrive at `not-github-com`. Dropping it loses a wire shape and file layout that are ready for a second host.
> WHY: A field, a path level, a validation and a state are built and tested for a case the design says cannot occur.
Outcome: changed — storyboard 4: the state `not-github-com` is dropped (the engine's list holds github.com repositories only); the host stays in the request, the file and the path, because the engine's client and the hub's mint are both per host

## 1.11 — smallest — minor
> NOTE: minor
> WHERE: Storyboard section 8, the workflow-file paragraph and its `setup:` message
> NOTE-TEXT: The storyboard itself says a refused workflow push "is the same for any identity without that right", and no goal asks the engine to recognise that refusal and word it. The smallest version leaves it to whatever the engine does with a refused push today. Dropping it loses the plain sentence that tells the maintainer to land a workflow change by hand.
> WHY: It adds a recognised case to the push path that the frame does not ask for, and as a `setup` wait caused by the identity while the hub is reachable it may count against the measure's target of none.
Outcome: declined — without the recognised case the wait shows GitHub's raw refusal and no way to end it; the wording is kept and made plainer (1.3)

## 1.12 — ownership — serious
> NOTE: serious
> WHERE: Storyboard sections 4, 5 and 13 (`github-identity.json` as the switch), against the anti-goal "a silent fallback"
> NOTE-TEXT: Which identity the engine uses is decided by whether `github-identity.json` exists, and the agent alone writes and removes that file; the engine reads its absence as "no hub" and takes the keychain item. So an agent that has not yet made a pass, is not installed, or removes the file because the machine was de-enrolled or forgotten hands the engine the other identity. Section 13's rule that a move happens "while the engine holds no item" is owned by nobody.
> WHY: On a machine that has both, the engine changes login by itself, possibly in the middle of an item whose claim, comments and pull request belong to the other login. That is the silent fallback the frame forbids, caused by a part the engine does not own.
Outcome: changed — storyboard 1, 4, 5 and 15: `github-identity.json` is written by the engine from the maintainer's command and only read by the agent; no file or an absent agent never selects another identity

## 1.13 — ownership — serious
> NOTE: serious
> WHERE: Storyboard section 10 ("the proof fails and the hub path is not used"), section 9 and section 1 ("the maintainer does nothing")
> NOTE-TEXT: No part owns the result of either proof. The agent starts bringing tokens on any enrolled machine without being asked, and nothing shown lets a failed sandbox proof stop the agent from writing or the engine from reading. Likewise nothing records that `engine check` passed, or stops `engine: on` without it.
> WHY: "The hub path is not used" is a decision with no part to carry it out, so a token can sit where a worker can read it while the proof is red. The one-repository and six-permission limits are then checked only when the maintainer remembers to type a command.
Outcome: changed — storyboard 10 and 11: the sentence "the hub path is not used" is removed; the sandbox proof is the acceptance of the engine's part and is run again by the rule in its own header, `engine check` tries the read as a test command on the machine every time it is typed, and the limits are checked on every read (1.6)

## 1.14 — ownership — serious
> NOTE: serious
> WHERE: Storyboard section 12, the row for the hub acting as `dispatch-hub-5098[bot]`
> NOTE-TEXT: The hub and the engine act under one login, and the engine treats every act by that login as nothing. An issue the hub closes because the maintainer withdrew an inbox item is therefore a maintainer decision that the engine discards. Nothing says which part owns the closed issue or pull request the hub leaves behind, or how the engine tells the hub's act from its own.
> WHY: An item the maintainer withdrew on the hub can go on being worked or merged. The rule that hub answers must reach the issue under the maintainer's login rests on a part this order says it does not change, with no owner here to hold it to that.
Outcome: changed — storyboard 13: says why sharing the login changes no outcome (only an admin account's act counts and no bot's label is a grant, whoever the engine is), lists what the hub writes under the app, and names the withdrawn-inbox-item close as a gap of slice 2's rules that this order does not change

## 1.15 — ownership — serious
> NOTE: serious
> WHERE: Storyboard sections 4, 5 and 7 (the `state` in the identity file; the engine's "says why" texts), and the Measure
> NOTE-TEXT: The cause of a missing token is owned only by the agent's last written state, but two cases leave that state at `ok` while the engine has no token. One is an agent that is not running. The other is a file the agent counts as good (readable, over 30 minutes left) that the engine rejects (wrong mode, does not parse, names another repository). The engine also promises "the agent brings one within a minute" for a part it does not own.
> WHY: The engine waits with `reason: setup` and cannot say why, or says something untrue, and nobody repairs the file until it nears expiry. These are exactly the waits the measure counts (credential cause, hub reachable), and no part can attribute them.
Outcome: changed — storyboard 4 and 5: the engine names its own reason when it refuses a token file; the agent applies the same tests on every pass and replaces a file that fails; "within a minute" is said only while the agent's report is fresh

## 1.16 — ownership — minor
> NOTE: minor
> WHERE: Storyboard section 4 ("the hub's answer as it came") and section 14
> NOTE-TEXT: The token file's shape is set by the hub, written by the agent and strictly checked by the engine, across three repositories, and no part is named as owner of that shape or its `v`. The engine's folder is also written by two parts, with no word on which creates it and sets 0700.
> WHY: A change to the hub's answer makes the engine's "must parse" fail on every machine at once. Each part can also assume the other set the folder's mode.
Outcome: changed — storyboard 2, 4 and 15: claude-tweaks owns the token file's shape (validator and example file) and the other two repositories copy the example; the engine makes its folder, the agent makes `github-tokens/` inside it

## 1.17 — ownership — minor
> NOTE: minor
> WHERE: Storyboard sections 1, 4 and 5 (`repositories.json`, the `not-github-com` state, "take it off the engine's list")
> NOTE-TEXT: The engine adds a repository to the list as a side effect of any `engine` command typed in a checkout, and that alone makes the agent fetch a write-capable token for it. Nothing owns taking an entry off, deleting its token file, or naming the host, which the list leaves out and the agent must supply.
> WHY: The decision "this repository gets an engine token" is made by accident rather than by anyone. The status text tells the maintainer to do something no part offers, and the list only grows.
Outcome: changed — storyboard 2, 4 and 15: a repository gets a token when the maintainer enrolled it on the hub and typed an `engine` command in its checkout; removing its line from `repositories.json` takes it off, and the agent then deletes its token file

## 1.18 — token-cost — serious
> NOTE: serious
> WHERE: Storyboard sections 6, 7 and 8 (waiting with `reason: setup`), and the anti-goal "the hub being down turning into lost work"
> NOTE-TEXT: The only wait shown is the cheapest one: Merge waiting for CI, with no worker running. The design does not say what happens when the token runs out or is refused (401) around a step a worker carried out, for example the push after a long Build or a call that had already started. Section 7 only says a step that "had not started a call" is not counted as a try.
> WHY: A worker step is where almost all model tokens are spent. If a credential fault there counts as a try or sends the item back to Build, every hub outage over 26 minutes and every revoked token costs a full worker run again for each item in flight.
Outcome: changed — storyboard 8: a missing, expired or refused token is the setup wait at the checkpoint wherever it falls; it adds no try and no trip back, and a worker's pass is recorded before any GitHub call, so no worker runs twice

## 1.19 — token-cost — minor
> NOTE: minor
> WHERE: Storyboard section 7, 12:11 to 12:37 ("the engine goes on with the token it has")
> NOTE-TEXT: While the identity file already says `hub-unreachable` and the token has minutes left, nothing stops the engine from starting a new worker step that will outlast the token. The design sets no rule such as "start no worker step unless the token outlives it or the agent's last result was ok".
> WHY: The engine spends a whole worker run on a result it knows it cannot push. If the base branch moves or the claim lapses before the hub is back, that run is paid for again.
Outcome: declined — with 1.18 a worker's run is kept and pushed when a token is back; it is never thrown away because the token ran out

## 1.20 — token-cost — minor
> NOTE: minor
> WHERE: Storyboard section 8, the refused push of a change under `.github/workflows/`
> NOTE-TEXT: The refusal is found only at push, after the worker has spent the whole step producing the change. The design does not say the worker is told up front that workflow files are out of reach, nor that the item is not sent back to Build while the grant stays on.
> WHY: Each item that touches a workflow file costs a full worker run that can never land. If the loop retries before the maintainer removes the grant, that cost repeats.
Outcome: accepted-risk — an item that changes a workflow file costs one worker run before GitHub refuses the push; stopping it earlier needs a new refusal or hold reason in the closed event contract, which belongs to the Merge part

## 1.21 — token-cost — minor
> NOTE: minor
> WHERE: Storyboard section 5, the first `engine once` in a repository ("waiting: setup", the agent brings a token within a minute)
> NOTE-TEXT: The command returns at once with `waiting: setup` instead of waiting the minute the agent needs. The design does not say who types it; if it is an agent session, that session has to notice, wait and call again.
> WHY: A wait the command could absorb for free becomes extra model turns, once per new repository and again after any gap in the token.
Outcome: changed — storyboard 5: same change as 1.5, the command absorbs the wait

## 1.22 — token-cost — minor
> NOTE: minor
> WHERE: Storyboard sections 1 and 5 (`repositories.json` grows when an `engine` command is typed in a checkout; `engine status` prints a setup line per repository)
> NOTE-TEXT: The list only grows, and each listed repository that is not enrolled adds a standing `setup:` line to `engine status` until the maintainer acts. Nothing bounds the status output or removes a repository from the list.
> WHY: If a session or the status part reads `engine status` regularly, every read carries a block that grows with the number of checkouts ever used, not with what is being worked on.
Outcome: declined — a `setup:` line appears only for a repository with a fault and ends when the fault or the list entry is gone; `engine status` is read by a person, not loaded by a worker

## 1.23 — token-cost — minor
> NOTE: minor
> WHERE: Measure
> NOTE-TEXT: The measure counts setup waits while the hub was reachable. It does not count worker steps run again, or thrown away, because of a credential fault.
> WHY: The design could hit its target of none while still paying for repeated worker runs during outages and revocations, and nobody would see it.
Outcome: declined — after 1.18 a credential fault re-runs no worker by rule, which a test of the part proves; a count that is zero by rule would add a field to the closed event contract

## 1.24 — introduction — serious
> NOTE: serious
> WHERE: Storyboard section 1 ("the maintainer does nothing: the agent starts bringing tokens") against section 13 ("Moving a machine from one identity to the other is done while the engine holds no item")
> NOTE-TEXT: The switch of identity is triggered by the agent writing `github-identity.json`, not by anything the maintainer does, and nothing makes it wait until the engine holds no item. The only machine that exists today runs the engine under the maintainer's own admin login, so this is exactly the switch where the old identity is one whose word counts. The reverse move has the same gap: un-enrolling removes the identity file and the engine goes to a leftover keychain item by itself.
> WHY: An item held across the switch has claims, comments and a pull request written by the admin login, which the section 12 rules then read as the maintainer's acts (a close "by hand", a grant label) instead of the engine's own.
Outcome: changed — storyboard 1: same change as 1.2 and 1.12; the switch is a command the maintainer types, refused while an item is held, in both directions

## 1.25 — introduction — serious
> NOTE: serious
> WHERE: Storyboard section 1 ("Nothing new is created on GitHub") and section 9 (`engine check` "writes nothing")
> NOTE-TEXT: Every probe so far ran as an admin; the engine now becomes a bot with no administration permission, and the one-time proof tries only reads. Nothing says what happens when a write that worked for the admin is refused for the bot: a squash merge or a claims-branch push under branch rules, or a merge that needs an approval. No setup step is named for it either, and section 8 covers only workflow files.
> WHY: The first sign that the new identity cannot merge or write a claim would come in the middle of a real item, after `engine check` showed every line ok.
Outcome: changed — storyboard 10: `engine check` reads the rules GitHub applies to main and to the claims branch and fails when one would refuse the engine; a write that is still refused on a real item is a setup wait that costs no worker (1.18)

## 1.26 — introduction — minor
> NOTE: minor
> WHERE: Storyboard sections 2 to 5, across the three repositories in the cast (hub, cc-router's agent, engine)
> NOTE-TEXT: Three separately released pieces must all be present, and the order they ship in is not stated, nor what each half-way state does. A new agent with a hub that lacks the endpoint writes the identity file with `refused`, which parks the engine on setup with the keychain shut off. A new agent beside the released engine puts live tokens in the engine's folder before anything says that engine's sandbox closes it.
> WHY: During the switch the engine can stop for a reason the status text describes as a hub refusal, or a token can sit on disk under an engine version whose sandbox was never proven against that folder.
Outcome: changed — storyboard 1 and 15: the three pieces can land in any order, because nothing happens until `engine identity hub` is typed and only the new engine has it; an agent that meets an older hub reports `refused` with the status

## 1.27 — introduction — minor
> NOTE: minor
> WHERE: Storyboard section 1 ("proves the identity once per repository, before the loop is switched on") and section 10 ("the proof fails and the hub path is not used")
> NOTE-TEXT: Both proofs are described as coming before use, but nothing ties them to it. `engine: on` does not ask for a passed `engine check`, and no mechanism is shown that keeps the hub path unused when the sandbox proof fails, while the agent has already started bringing tokens unasked.
> WHY: The ordering rests on the maintainer remembering it; a repository added later to the engine's list gets tokens and a running loop without the check ever being typed.
Outcome: changed — storyboard 5, 10 and 11: same change as 1.6 and 1.13

## 1.28 — introduction — minor
> NOTE: minor
> WHERE: Storyboard section 5 (the first `engine` command in a repository: "no GitHub token yet … waiting: setup") and the Measure
> NOTE-TEXT: The repository joins the engine's list only when an `engine` command is typed in it, so the first command in every repository, including the first `engine check`, always ends in a setup wait and has to be typed again a minute later. Whether that wait writes a `waiting` event is not said.
> WHY: The first-day experience of each repository is a failure by design, and if it is an event it is a credential-caused setup wait with the hub reachable, which the measure's target of none cannot meet.
Outcome: changed — storyboard 5: same change as 1.5; the bounded wait writes no event

## 1.29 — introduction — minor
> NOTE: minor
> WHERE: Storyboard section 12 (the hub's row, and "an answer given on the hub has to reach the issue under the maintainer's login … not changed here")
> NOTE-TEXT: From the day the engine shares the app's login, anything the maintainer does through the hub that lands on GitHub under the app (a grant label, a comment, a close) counts as nothing, and for a comment there is not even the one-reply refusal other accounts get. The frame does not say the hub's question part lands first, or how the maintainer learns that acting through the hub no longer counts.
> WHY: If the identity lands before that part, the maintainer answers on the hub, sees no reaction, and finds out only from an item that stays waiting.
Outcome: changed — storyboard 13: corrected; in slice 2 the hub only shows a hold and the answer is typed on the issue, so nothing the maintainer does on the hub reaches an engine item under the app
