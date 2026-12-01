# engine GitHub credential from the Dispatch hub — design

## Frame
Status: done

Problem: On 2026-12-01 the maintainer decided that the engine acts on GitHub as the Dispatch app (`dispatch-hub-5098`), not as a separate bot account or a new app. The engine as built cannot do that. It reads one fixed token from the machine's keychain, once per process (`plugin/bin/lib/engine/claim.js`), and an app's installation token lasts one hour and is minted only by the hub, which holds the app's key. There is no path that brings a token from the hub to the engine, the engine never reads its token a second time, and no keychain item exists on the maintainer's machine: every probe of the engine so far used the maintainer's own login in its place. Until this is settled the engine has no identity of its own, so the rule "an answer or a grant counts only from an account with admin rights" (#6386) has nothing to tell apart from the maintainer.

Why now: The parts of slice 2 that are being built now (Merge #6386, the loop #6393) and the status part that has just landed (#6388) all assume the engine's identity exists. This order is not on their critical path, but it must land before the loop is switched on (`engine: on` on a project card), and the Merge part's assumption that the collaborator-permission read works with the engine's credential can only be proven with the real one.

Goals:
- The engine acts on GitHub as the Dispatch app's bot. Each token it uses reaches one repository and carries no administration permission.
- The hub mints the token, cc-router's agent on the machine brings it, and the engine reads it. The engine still makes no hub call and holds no hub credential.
- A worker and a test command can never read the token, proven by trying, as the sandbox was proven.
- The engine never acts with an expired token: it reads the token again before it is needed, also in the middle of a long step.
- When no valid token can be had on a machine that is set up for the hub path, the engine waits with `reason: setup` and says why. It never falls back to another identity by itself.
- A machine with no hub keeps working with the fixed keychain token, and `engine status` says which of the two is in use.
- The engine knows its own login, so "an action by the engine's own identity is never read as an answer" holds for the app's bot, and for whatever else the hub does under the same app.
- `docs/engine-setup.md` and `docs/engine-files.md` describe both paths as they are.

Non-goals:
- No new GitHub app and no bot account for the hub path. No engine for anyone but the maintainer (nobody else gets an engine yet).
- No change to the record of the Merge part (#6386) or to any part of slice 2 that is being built now.
- No change to who counts as an admin, to the answer rules, or to any other token the hub mints (run tokens, the hub's own).
- No engine credential path for Windows or Linux beyond what exists: the worker sandbox is proven on macOS only.
- No hub page or setting for the engine's token, and no token for a worker.

Anti-goals:
- A silent fallback: the engine using the keychain token or the maintainer's login because the hub path failed.
- A token in a log, an event, an argv, a committed file, or any place a worker or a test command can read.
- The engine calling the hub or holding a hub credential.
- A token that reaches more than one repository, or carries administration, workflows or variables permissions.
- Breaking an engine of the released version on a machine that has only the keychain token.
- The hub being down turning into lost work: an item half merged, a claim never released, an answer carried out twice.

Measure: the number of `waiting` events with reason `setup` caused by a missing, expired or refused GitHub token while the hub was reachable (target: none) — for slice 2's measured period (the loop's first 20 items or four weeks from its first item, whichever comes first); not measured when the loop took no item under the hub's identity in that period

## Storyboard
Status: done
Round: 4
File: storyboard.md

Example calls with their answers, in one file: the command that chooses the identity, the agent's call to the hub with its answer and every refusal, the files the agent writes into the engine's folder, what `engine status` and `engine check` print in each state (hub token, keychain token, nothing chosen, no token yet, hub unreachable, the agent silent, GitHub refusing the token), a long CI wait that crosses an expiry, a worker failing to read the token, taking a machine off, and whose word counts with the app as the identity. This form was chosen because every goal of the frame is a claim about what one of these calls or lines says, so a reader can check each goal against a literal example.

Revised for round 2, by note. The engine owns the choice of identity: the maintainer types `engine identity hub` or `engine identity keychain`, the engine writes `github-identity.json`, the command refuses while an item is held, and the agent only reads the file (1.1, 1.2, 1.12, 1.24, 1.26). The agent's own file is now a report under `github-tokens/` that decides nothing; every state has its line and next step, the engine names its own reason for refusing a token file, and a report older than 3 minutes reads as a silent agent (1.1, 1.4, 1.15). The first command in a repository waits up to 90 seconds for its token and writes no event (1.5, 1.21, 1.28). A token that names another repository or carries a permission beyond the six is refused on every read; `engine check`'s block is reaches, permissions, a commenter's permission, the rules on main and the claims branch, and a test command's read; the sentence "the hub path is not used" is gone and the sandbox proof is the acceptance of the engine's part (1.6, 1.9, 1.13, 1.25, 1.27). The hub keeps no minted token, reuses none and revokes none (1.7, 1.8). The state `not-github-com` is gone (1.10). A credential fault is the setup wait wherever it falls and costs no worker run (1.18). The workflow-file refusal says what state the item is in and how to end it, and the measure counts token faults only (1.3). The token file's shape, the token folder and the list of repositories each have an owner (1.16, 1.17). Whose word counts says why sharing the login changes no outcome, and that in slice 2 no answer is given on the hub (1.14, 1.29).

Revised for round 3, by note. `--with-held` moves held items to the other identity on purpose, and the refusal names no holder (2.1, 2.25). `engine identity hub` is refused unless the agent reported in the last 3 minutes, and while an engine is running; `engine identity keychain` removes the file, so each choice has one spelling, and the timed wait in the command is gone (2.5, 2.11, 2.26, 2.28). The agent writes its report whether or not the hub was chosen; the report has four states and passes the hub's own code through, with `since` and the statuses (2.9, 2.15). The 90-second grace holds whenever no reason is known (2.3). Only `engine check` and `engine once` add a repository, and what removing a line does is said (2.4, 2.16). The recognised workflow case is dropped: a refused push is the setup wait the engine already writes, with GitHub's reason, and the setup document says where the work is (2.2, 2.7). `engine check` loses the "permissions" line, fails for an identity with admin rights, and a failed rule line says what to change; the hub's part proves the commenter-permission read first (2.8, 2.24, 2.27). claude-tweaks owns the three shapes and the set of six; a file refused for its permissions has its own line; the login comes from the app's slug (2.14, 2.15, 2.18). The agent deletes only a run-out token file (2.12). Stations never see a token; a worker's result is recorded before the step's first GitHub call; a waiting item keeps its repository's one place; two standing tests hold these for stations added later; the engine's part is built after Merge and the loop (2.13, 2.19, 2.20, 2.21). The `waiting` event carries `cause` and `agent` and is written once per wait (2.17, 2.23). The probes' stand-in is named for what it was (2.24).

Revised for round 4, by note. `--with-held` is gone: a held item is never carried from one identity to another, and what cannot be finished is let go by hand (3.9, 3.23). The hub cannot be chosen while a keychain item exists, so a machine has one identity and a lost file or an older engine finds no token (3.15, 3.24). Nothing on the keychain path changes: `engine once` and `engine check` run as today, the check shows the identity's own permission without failing on it, and the storyboard says of the probes only what the evidence says (3.1, 3.10, 3.22). The loop runs the check's lines itself and takes no item where one fails, and never under an identity with admin rights; `engine once` is not gated (3.26). The credential fault is the engine's existing `NoCredentialError`, so the parts being built now comply as they are; what is relied on from Merge is named as Merge's; the source scan is dropped and one per-step test stays (3.7, 3.13). `repositories.json` is one of four owned shapes and an unreadable list is a field of the report (3.14). The engine refuses a permission beyond the six, not a missing one (3.8, 3.25). `engine identity hub` waits up to 90 seconds for the agent's report; the first screen and the success line are corrected; `engine check` says when it adds a repository; a refused-push line names the setup document's section (3.2, 3.3, 3.4, 3.5). The wait reaches the hub as an event, the claim stays the engine's, `engine report` prints the measure and `agent` has `no-entry` (3.6, 3.16, 3.18). The proof names no path of cc-router's (3.17). A spent rate limit is the existing GitHub fault, and the cost bound is reworded (3.20, 3.21).

Revised after round 4, by note; no reader round follows it. The loop no longer reads branch rules: it requires only that a test command cannot read the token and that a fixed keychain token is not that of a login with admin rights, both checked at start or when a repository is first met, and this order's engine part adds them after the loop has landed (4.1, 4.7, 4.13, 4.16, 4.25). The storyboard says why no `engine` command can act as the maintainer by itself (4.2, 4.24). The engine removes a token file GitHub refused with a 401, GitHub's 403 for a missing permission is the same fault, and a waiting step is tried again when the file holds another token (4.12, 4.18). `engine identity hub` is refused on a machine with no hub token, names every repository on the list and promises nothing about the hub; `engine identity keychain` has its output; `engine status` never waits; the agent lines say what to type; a branch whose rules cannot be read is `not proven` (4.3, 4.4, 4.5, 4.20, 4.22, 4.23, 4.26). Whose word counts gains the hub's runs and another machine's engine (4.15). A new section draws the first day in order (4.23).

Revised after the pre-mortem: sections 2, 7, 8, 10, 13, 15 and 16, and a new section 17, the identity proof. Revised after the builder check: sections 5, 6, 10 and 17 say what that check found unsaid.

What the storyboard settles, for a builder who starts from this document. `storyboard.md` is the full text, and the numbers in brackets are its sections.

- The six permissions (2): `contents: write`, `issues: write`, `pull_requests: write`, `metadata: read`, `actions: read`, `checks: read`. Never `administration`, `workflows` or `actions_variables`. The engine refuses a token file that carries a permission beyond these six and uses one that lacks one of them.
- The files (1, 2, 4, 7): the engine's folder is `~/.claude-tweaks/engine/`. claude-tweaks owns four shapes, each with a validator and an example file. `github-identity.json` is `{"v":1,"source":"hub","chosenAt":"…"}`, and no file means the keychain. The token file is `github-tokens/{host}/{owner}/{name}.json`, the hub's answer as it came: `v`, `host`, `repo`, `login`, `token`, `expiresAt`, `permissions`. The agent's report is `github-tokens/report.json`: `v`, `writtenAt`, `machine` (`enrolled` or `no-hub-token`), `list` (`ok` or `unreadable`), and `repos` keyed by `owner/name`, each with `state` (`ok`, `hub-unreachable`, `no-hub-token`, `refused`), `since`, `at`, and for a refusal `status`, `error` and `githubStatus`. `repositories.json` is an array of `owner/name`, as today. The `waiting` event gains `cause: "credential"` and `agent`, one of `ok`, `hub-unreachable`, `no-hub-token`, `refused`, `no-entry`, `silent`.
- The agent's call to the hub (2, 3): `POST {hub}/api/agent/engine-token` with `Authorization: Bearer {the machine's hub token}` and the body `{"host","owner","repo"}`. The 200 answer is the token file. The refusals are `401 unauthorized`, `403 machine_credential_required`, `404 repo_not_enrolled`, `404 no_installation`, `502 mint_failed` with GitHub's `status`, and `400 invalid_request`. The hub takes the machine from the bearer and requires only that the repository is enrolled under the app's installation.
- The times (2, 5, 6, 7): the agent passes once a minute and asks when a token file is missing, fails a test or has under 30 minutes left. The engine reads the file before every GitHub call and uses a token with 2 minutes or more left. A report older than 3 minutes is a silent agent. `engine check`, `engine once` and the loop wait up to 90 seconds for a token when the report gives no reason; `engine status` never waits. A call whose token ran out on the way gets a 401 and is tried again with the next token.
- When there is no token (7, 8): the fault is the existing `NoCredentialError`, raised also for a run-out token, a 401 and the 403 for a missing permission, and the item runner turns it into the setup wait as it does today. The claim lasts a year and needs no renewing, so it stays the engine's and no other engine can take the item. A step is tried again when the token file holds a token other than the one that failed. That a repeated step does not act twice is the Merge part's own restart rule: its checkpoint keeps the pull request, the last answer's comment id and the merge commit.
- How the token reaches `gh` and `git` (5): as today in `plugin/bin/lib/engine/claim.js`, in the child's environment for `gh` and as a host-scoped header in `GIT_CONFIG_*` variables for `git`, never in an argv. The client's token function is the only reader of a credential, and it changes from one read per process to one per call.
- The engine's login (2, 13, 17): the `login` of the token file, which the hub builds from the app's slug plus `[bot]` (`dispatch-hub-5098[bot]`); on the keychain path, what GitHub answers for "who am I". The client's test for "this actor is the engine" accepts `{slug}[bot]`, `{slug}` and `app/{slug}`.
- Keeping a worker out (11): the sandbox is not changed. It already closes the user's home folder except the working copy, and the sandbox proof gains the reads of section 11.
- The loop's two checks (10): the sandbox try is a read of the token file (on the keychain path, of the keychain item) run the way a test command is run. The admin check is the collaborator-permission read for the fixed token's own login. A check that cannot be completed counts as failed.
- The identity proof (17): `tools/engine-identity-proof.js`, maintainer-side and outside the plugin payload, run on a machine where the hub was chosen, against a scratch repository the maintainer makes, enrols on the hub and puts on the engine's list.
- The order of release (1, 16): the hub's call, the agent's pass and the engine's reader can be released in any order. A released engine never writes `github-identity.json`, the agent brings no token until that file says `hub`, and an engine without the reader ignores `github-tokens/`. The parts and what each waits for are in `## Parts`.

## Perspectives
Status: done
- Round 1: notes-round-1.md — 9 serious, 20 minor
- Round 2: notes-round-2.md — 4 serious, 24 minor
- Round 3: notes-round-3.md — 6 serious, 20 minor
- Round 4: notes-round-4.md — 4 serious, 22 minor

## Approaches
Status: done

### A. A token file the agent writes
cc-router's agent renews one file per repository in a folder of its own inside the engine's folder, and writes a report beside it. The engine reads the file before every GitHub call and tests it: the repository, a login, the time left, no permission beyond its six. This is what the storyboard shows.
Gives up: a token rests in a file only the user can read for up to an hour, where any process of the user (never a worker) can read it. The agent mints twice an hour per repository whether or not an engine runs. A repository new to the list waits up to a minute for its first token.

### B. Keychain items the agent writes
The agent stores each repository's token in the macOS keychain and renews it there. The engine reads the keychain before each call, as it reads its fixed token today, and the sandbox already closes the keychain to workers. The report stays a file.
Gives up: the hub's token and the fixed token live in one keychain, so which identity is in use is told apart by item names only, which is where a silent fallback can come back (anti-goal 1; notes 1.1 and 3.15). The login, the expiry and the permissions have to be packed into the secret's value. Each call starts one `security` process, and an item written by another program needs its access rules set for the engine.

### C. The engine asks the agent when it needs a token
No token rests anywhere. Before a call the engine runs a helper of cc-router (or asks a local socket); the helper asks the hub with the machine's hub token and hands the token back on a pipe.
Gives up: the buffer over a hub outage. The engine stops at the first call the hub cannot answer, where way A goes on for the 26 to 56 minutes its token still has; a cache would restore that and would be way A. "The engine makes no hub call" holds only in the letter (goal 2, anti-goal 3). The sandbox proof has to show that a worker cannot run the helper, which is harder to prove than a denied read. cc-router and the engine gain a contract of arguments and output on top of the shared shapes.

Chosen: A — the token's limits are plain data the engine tests on every read, a hub outage shorter than the token's remaining life is never seen, and the worker proof is a denied read of the kind already proven. The storyboard already shows this way, so nothing in the frame or the storyboard changes.

## Pre-mortem
Status: done

### 1. The six permissions do not cover what the engine really calls, and items stop in waits that never end
Likelihood: high — no call of the engine has run under an app's token; the table of six is reasoning, the one early proof is a single read, and `engine check` writes nothing
Disposition: changed — storyboard 17 (new): the engine's part ships an identity proof, run with a real token the hub minted against a scratch repository, that makes every call of the engine's GitHub client once; the client keeps a table of each call's permission with a test; storyboard 8: a 403 for a call the six do not cover has its own line, which names it a defect of the engine; storyboard 16: the proof is a step of the first day, before the first named item

### 2. An act under the app's login is misread, or the engine does not know its own acts
Likelihood: medium — GitHub may report the bot as `admin`, so the only guard is a match on a login that is built from a string and never observed, and GitHub spells a bot's login differently in its interfaces
Disposition: changed — storyboard 17: the client has one test for "this actor is the engine" that accepts every spelling, every such comparison goes through it, and the identity proof observes it on a comment, a close and a label; storyboard 13: the argument rests on the login and no longer on the permission GitHub reports for the bot

### 3. The engine waits for hours and nobody knows, because the wait is reported through the agent and the hub
Likelihood: medium — the `waiting` event is carried by the agent to the hub, and there is no second path on the maintainer's machine
Disposition: accepted-risk — a credential wait reaches the maintainer only through cc-router's agent and the hub, which are the two things that may have failed; the hub already shows a machine whose agent is silent as offline, and every setup wait of slice 2 is reported the same way

### 4. The order lands late and the loop is tried under the maintainer's own token meanwhile
Likelihood: medium — three repositories, the engine's part last by design, and the guard against a login with admin rights was in that last part
Disposition: changed — storyboard 10 and 15: the loop's refusal of a fixed token whose login has admin rights is a part of its own that waits only for the loop's part, so it lands before the rest of this order

### 5. The measure cannot say whether this worked
Likelihood: medium — the target is none while ordinary events count, the stalls it leaves out are not shown beside it, and a loop that never ran scores zero
Disposition: changed — storyboard 7: `engine report` prints the count with the waits it leaves out and the number of items the loop took under the hub's identity, and prints "not measured" when there is none; the Frame's measure says the same

### 6. It was not worth it: a bot account with a fixed token would have given the engine an identity on day one
Likelihood: medium — the approaches compare only ways to carry the same token, and the upkeep is four shared shapes, three releases, a first day of twelve steps and two proofs
Disposition: accepted-risk — the hub path's upkeep may outweigh its gain over a separate bot account for one maintainer on one machine; the decision of 2026-12-01 took the app knowingly, for tokens that last an hour and reach one repository over one more standing credential

## Builder check
Status: done

- Which six permissions the token carries, and at what level — answered in Storyboard, "What the storyboard settles" (the six permissions; storyboard.md 2) — by: conversation
- The content of the four owned shapes, the folder, the report's states and the values of `cause` and `agent` — answered in Storyboard, "What the storyboard settles" (the files; storyboard.md 1, 2, 4, 7) — by: conversation
- The agent's call to the hub, its answer, its refusals, and how the hub decides — answered in Storyboard, "What the storyboard settles" (the agent's call to the hub; storyboard.md 2, 3) — by: conversation
- The list of parts, their repositories and the order of the releases — answered in Storyboard, "What the storyboard settles" (the order of release; storyboard.md 1, 16) and in Parts — by: conversation
- The time thresholds, and a call that runs past its token's expiry — answered in Storyboard, "What the storyboard settles" (the times; storyboard.md 2, 5, 6, 7); the call that runs past expiry was settled here — by: model
- The claim and a half-finished step while there is no token — answered in Storyboard, "What the storyboard settles" (when there is no token; storyboard.md 7, 8) — by: conversation
- How a freshly read token reaches git and other child processes, and whether `claim.js` is the only consumer — answered in Storyboard, "What the storyboard settles" (how the token reaches gh and git; storyboard.md 5) — by: model
- The engine's own login and the spellings its test accepts — answered in Storyboard, "What the storyboard settles" (the engine's login; storyboard.md 2, 13, 17) — by: conversation
- How a worker is kept out, how the loop's two checks are made, and a check that cannot be completed — answered in Storyboard, "What the storyboard settles" (keeping a worker out, the loop's two checks; storyboard.md 10, 11); the check that cannot be completed and the keychain path's try were settled here — by: model
- The form of the identity proof, its scratch repository and its token — answered in Storyboard, "What the storyboard settles" (the identity proof; storyboard.md 17); who makes the scratch repository and what the proof plants were settled here — by: model

## Parts
Status: done

| # | Part | Size | Repository | Waits for | Issue |
|---|---|---|---|---|---|
| 1 | Refuse to run the loop under a fixed token of a login with admin rights | size:low | thn-inc/claude-tweaks | #6386, #6393 | thn-inc/claude-tweaks#6455 |
| 2 | Ship the shapes of the engine's hub credential with examples and validators | size:low | thn-inc/claude-tweaks | — | thn-inc/claude-tweaks#6456 |
| 3 | Mint an engine token for one repository when a machine's agent asks | size:medium | thn-inc/dispatch | — | left for thn-inc/dispatch |
| 4 | Bring the engine its tokens with the agent's pass and its report | size:medium | thn-inc/terminal-config | Mint an engine token for one repository when a machine's agent asks | left for thn-inc/terminal-config |
| 5 | Read the engine's GitHub token from the hub's token file before every call | size:high | thn-inc/claude-tweaks | Refuse to run the loop under a fixed token of a login with admin rights, Ship the shapes of the engine's hub credential with examples and validators, #6386, #6393 | thn-inc/claude-tweaks#6457 |
| 6 | Show the engine's identity in engine check and prove a worker cannot read the token | size:medium | thn-inc/claude-tweaks | Read the engine's GitHub token from the hub's token file before every call | thn-inc/claude-tweaks#6458 |
| 7 | Prove the engine's identity with a real token and write the first day into the setup document | size:medium | thn-inc/claude-tweaks | Mint an engine token for one repository when a machine's agent asks, Bring the engine its tokens with the agent's pass and its report, Show the engine's identity in engine check and prove a worker cannot read the token, #6387 | thn-inc/claude-tweaks#6459 |

Estimate: 7 parts — 2 size:low, 4 size:medium, 1 size:high. Tokens: not estimated — v6 records no per-size token use in its timing or model-profile data.

Files the parts share, and how that is ordered. Parts 1, 5, 6 and 7 change some of the same files of the engine (its loop, its status lines, its GitHub client), so they are built in that order: part 5 waits for part 1, part 6 for part 5 and part 7 for part 6, and no part needs a second link to a part it already follows through another. The loop's own part (#6393) shares files with parts 1, 5 and 6, which follow it directly or through part 5. The Accept part (#6387) shares the answer rules' file with part 7, which waits for it and moves its comparisons too. #6440 shares the command's usage line with part 5 and neither waits for the other: whichever lands second lists the verbs that exist then.

What each part holds, by the storyboard's sections:

1. The loop's refusal of a fixed keychain token whose login has admin rights in a repository, checked before the first item taken there in a run, with its `waiting` event and its `engine status` line (10). It needs nothing from the hub or the agent, so it lands as soon as Merge and the loop have.
2. The token file, the agent's report, `github-identity.json` and `repositories.json` as shapes with an example and a validator each, the `cause` and `agent` fields of the `waiting` event, and their rows in `docs/engine-files.md` with the agent named as a reader of the list (2, 4, 7). Its release is the named one the hub and the agent copy from.
3. `POST /api/agent/engine-token`: the machine from the bearer, the enrolment check, the mint narrowed to one repository and the six permissions, the answer, the six refusals and the log line without the token (2, 3). It is accepted only when a token it minted has read a commenter's permission on thn-inc/claude-tweaks for the app's own login and for a person's, with GitHub's answers and its spelling of the bot written into the record (10, 17). It also corrects the hub's own reference on the app's permissions.
4. The agent's pass once a minute: the report, the ask for each repository on the engine's list while the identity file says `hub`, the token files written user-only by a rename, and the removal of a run-out token file (2, 4).
5. The client's token function reads per call: the identity file, the token file's tests, no look at the keychain on the hub path. `engine identity hub` and `engine identity keychain` with their refusals. The `engine status` lines. `NoCredentialError` for a run-out token, a 401 and the 403 for a missing permission, the removal of a refused token file and the rule for trying a step again. The 90 seconds. The `waiting` event's fields and the line of `engine report`. The per-step test for a credential fault, and the check that a released engine runs with `github-tokens/` present (1, 5, 6, 7, 8, 9, 12, 14).
6. The identity block of `engine check`, the loop's try of a test command's read at start, and the sandbox proof's new reads (10, 11).
7. The identity proof against a scratch repository with a real hub-minted token, the table of each call's permission with its test, the client's one test for "this actor is the engine" in every spelling, and `docs/engine-setup.md` rewritten for both paths with the first day in order (13, 16, 17). This is the part that lets the maintainer switch the engine to the hub's identity.

## Approval
Status: done
Approved: 2026-12-01 — digest sha256:fe8281fe2a65e943e876eae6bb49440166484f88b8fad62e984cd6660745ef43

## Filing
Status: done
Parent: thn-inc/claude-tweaks#6454

## Decisions

- 2026-12-01 — The engine acts on GitHub as the Dispatch app (`dispatch-hub-5098`), not as a separate bot account or a new app; the hub mints a short-lived token narrowed to one repository, cc-router's agent hands it to the engine, and the fixed keychain token stays as the fallback for a machine with no hub (decided before this session, in the handoff this design starts from) — by: maintainer
- 2026-12-01 — Frame confirmed as drafted from the handoff, with three additions the model proposed: the measure (credential-caused `setup` waits while the hub was reachable, target none, over slice 2's measured period), the non-goal of no Windows or Linux credential path, and the anti-goal of no workflows or variables permission on the token — by: maintainer
- 2026-12-01 — storyboard form: example calls with their answers, one `storyboard.md` — by: maintainer
- 2026-12-01 — storyboard round 1 confirmed for the readers as drawn: the agent asks the hub for a token per repository and writes it as a file in the engine's folder beside a marker file that says the machine is on the hub path; the engine reads the file before every GitHub call and never looks at the keychain while the marker is there — by: maintainer
- 2026-12-01 — round 1 notes: 1.1 to 1.10 changed, 1.11 declined, 1.12 to 1.18 changed, 1.19 declined, 1.20 accepted-risk, 1.21 changed, 1.22 and 1.23 declined, 1.24 to 1.29 changed. Four of the changes alter what round 1 drew: the engine owns the choice of identity, made by the maintainer with `engine identity hub` or `engine identity keychain` and refused while an item is held (the agent's marker file is gone); the hub keeps no minted token and revokes none, so taking a machine off stops new tokens and the last one runs out within the hour; a credential fault is the existing setup wait and never a try or a trip back; the first command in a repository waits up to 90 seconds for its token — by: maintainer
- 2026-12-01 — storyboard round 2 confirmed for the readers, revised for the round 1 notes as listed in the Storyboard section — by: maintainer
- 2026-12-01 — round 2 notes: 2.1 to 2.5 changed, 2.6 declined, 2.7 to 2.9 changed, 2.10 declined, 2.11 to 2.21 changed, 2.22 declined, 2.23 to 2.28 changed. Three of the changes alter what was decided in round 1: the special handling of a workflow-file change is dropped, a refused push being already a setup wait that carries GitHub's reason (this reverses 1.11); held items can be moved to the other identity on purpose with `--with-held`; `engine identity hub` is refused unless cc-router's agent reported in the last 3 minutes, and while an engine is running. The engine's part is built after Merge (#6386) and the loop (#6393) are in the tree — by: maintainer
- 2026-12-01 — storyboard round 3 confirmed for the readers, revised for the round 2 notes as listed in the Storyboard section — by: maintainer
- 2026-12-01 — round 3 notes: 3.1 to 3.10 changed, 3.11 and 3.12 declined, 3.13 to 3.18 changed, 3.19 accepted-risk (the same risk as 1.20), 3.20 to 3.26 changed. Two of the changes reverse round 2: `--with-held` is dropped, so a held item is never carried to another identity and what cannot be finished is let go by hand (reverses 2.1 and 2.25); `engine check` shows an identity with admin rights without failing on it (softens 2.24). Three are new rules: the hub cannot be chosen while a keychain item exists; the loop takes no item in a repository until the check's lines pass there and never runs under an identity with admin rights, while `engine once` stays ungated; the credential fault is the engine's existing `NoCredentialError`, raised in two more cases — by: maintainer
- 2026-12-01 — storyboard round 4 confirmed for the readers, revised for the round 3 notes as listed in the Storyboard section — by: maintainer
- 2026-12-01 — the Frame's Why now was corrected: the status part (#6388) landed while this session ran — by: model
- 2026-12-01 — accepted risk: an item that changes a workflow file costs one worker run before GitHub refuses the push, because the app has no workflows permission and stopping the item earlier needs a new reason in the closed event contract — by: maintainer
- 2026-12-01 — noticed, outside this order: an issue the hub closes under the app when an inbox item is withdrawn is a close by an account without admin rights, which the Merge part does not read as `stop`; it is the same with any engine identity and is named in the final report — by: model
- 2026-12-01 — round 4 notes: 4.1 to 4.5 changed, 4.6 declined, 4.7 changed, 4.8 to 4.11 declined, 4.12 and 4.13 changed, 4.14 accepted-risk, 4.15 and 4.16 changed, 4.17 accepted-risk, 4.18 changed, 4.19 declined, 4.20 changed, 4.21 accepted-risk (the same risk as 1.20 and 3.19), 4.22 to 4.26 changed. One change partly reverses round 3: the loop no longer reads branch rules before it takes items (3.26); it refuses only a machine where a test command can read the token and, on the keychain path, a fixed token of a login with admin rights, and this order's engine part adds both to the loop after the loop's own part has landed. Three are new rules: the engine removes a token file GitHub refused with a 401; the 403 GitHub gives a token that lacks a permission is the same credential fault; `engine identity hub` is refused on a machine with no hub token and names every repository on the list — by: maintainer
- 2026-12-01 — accepted risk: a machine enrolled with the hub can have a token minted for any repository enrolled there, whatever that machine's list or choice of identity says; the hub checks enrolment only and logs each mint — by: maintainer
- 2026-12-01 — accepted risk: the engine, the hub and the hub's runs draw on the app installation's one hourly allowance at GitHub and no part budgets it; a spent allowance is the engine's existing "GitHub could not be read" fault — by: maintainer
- 2026-12-01 — noticed, outside this order: the engine has no command that takes a repository off its list; a line of `repositories.json` is removed by hand, as in the released engine — by: model
- 2026-12-01 — continued past round 4 with open serious notes 4.1, 4.2, 4.7, 4.12, each of them changed in the storyboard — by: maintainer
- 2026-12-01 — approach A chosen: cc-router's agent writes one token file per repository in the engine's folder and the engine reads and tests it before every GitHub call; keychain items written by the agent (B) and the engine asking the agent on demand (C) were weighed and not chosen — by: maintainer
- 2026-12-01 — pre-mortem: failures 1, 2, 4 and 5 changed the design, 3 and 6 are accepted risks. The engine's part gains an identity proof run with a real hub-minted token against a scratch repository, a table of each call's permission, and one test for "this actor is the engine"; the loop's refusal of a fixed token whose login has admin rights becomes a part of its own that waits only for the loop; `engine report` prints the measure with what it leaves out — by: maintainer
- 2026-12-01 — the Frame's measure gained "not measured when the loop took no item under the hub's identity in that period" (pre-mortem failure 5) — by: maintainer
- 2026-12-01 — accepted risk: a credential wait reaches the maintainer only through cc-router's agent and the hub, the two things that may have failed; the hub shows a silent machine as offline, and the engine adds no channel of its own — by: maintainer
- 2026-12-01 — accepted risk: the hub path's upkeep may outweigh its gain over a separate bot account with a fixed token for one maintainer on one machine; the decision of 2026-12-01 stands — by: maintainer
- 2026-12-01 — builder check: a call whose token ran out on the way is a 401 and is tried again with the next token, which the file by then holds — by: model
- 2026-12-01 — builder check: the token reaches `gh` and `git` as it does today (the child's environment and a host-scoped git header); only the client's token function changes, from one read per process to one per call — by: model
- 2026-12-01 — builder check: a start check of the loop that cannot be completed counts as failed; on the keychain path the sandbox try is a read of the keychain item; while GitHub cannot be read for the permission the loop takes nothing in that repository and asks again on its next pass — by: model
- 2026-12-01 — builder check: the identity proof is a maintainer-side tool outside the plugin payload; the maintainer makes the scratch repository, and the proof plants what it reads and removes what it made — by: model
- 2026-12-01 — the seven parts confirmed as listed in the Parts section: five in thn-inc/claude-tweaks, one in thn-inc/dispatch, one in thn-inc/terminal-config; the loop's refusal of a fixed token of a login with admin rights is first and the identity proof with the setup document's first day is last — by: maintainer
- 2026-12-01 — the design approved for filing: the frame, approach A, the seven parts and the estimate — by: maintainer
- 2026-12-01 — the parts approved again after the filing step's file-overlap check, before any record was created: part 5 also waits for part 1, and part 7 also waits for #6387; #6440 shares the command's usage line with part 5 and does not block it — by: maintainer
- 2026-12-01 — risk flags kept on the filed records as classified: `auth` on all five, `public-contract` on the shapes part and `irreversible-side-effect` on the identity proof's part; none removed — by: maintainer
- 2026-12-01 — filed in thn-inc/claude-tweaks: parent #6454 with parts 1, 2, 5, 6 and 7 as #6455, #6456, #6457, #6458 and #6459; parts 3 and 4 are left for thn-inc/dispatch and thn-inc/terminal-config; #6459 is without `ready` until its two blockers in those repositories are records — by: model
- 2026-12-01 — the review of the filed records raised 26 questions; each was answered in its record from the storyboard, and no part's name, size or blockers changed. Small rules settled there and not drawn in the storyboard: a permission read that stays unreadable for 10 minutes becomes a `setup` wait of its own (#6455); a 401 and the missing-permission 403 are the credential fault on the keychain path too, with nothing removed (#6457); `engine status` on the keychain path says when unexpired token files from the hub lie unused (#6457); the failed token's expiry is kept in `waiting.json` (#6457); the loop's try at start reads `github-identity.json` and the sandbox proof plants files of its own under names nothing else reads (#6458); the identity proof starts only in a repository that holds a `.engine-scratch` marker file (#6459) — by: model
- 2026-12-01 — parts 3 and 4 were filed from copies of this folder: thn-inc/dispatch#2981 under parent thn-inc/dispatch#2980, and thn-inc/terminal-config#509 under parent thn-inc/terminal-config#508; #6459 names both and has `ready`. Each repository's copy of this folder carries its own marks — by: model
- 2026-12-01 — the test command's sandbox profile gains a rule of its own that denies reads of `github-tokens/` (in #6458): the item working copies lie beside that folder, and a path opened later could otherwise open it again — by: model
