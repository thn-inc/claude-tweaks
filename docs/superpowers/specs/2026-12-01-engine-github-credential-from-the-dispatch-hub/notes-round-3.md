# Perspective notes — round 3
Status: done

## 3.1 — user — serious
> NOTE: serious
> WHERE: Storyboard section 1 (last two paragraphs), section 10 (admin-rights failure), section 12 and section 14 (`engine-bot`)
> NOTE-TEXT: Section 1 says probing the other parts on the keychain path "goes on as it does today", and the next paragraph says `engine check` now fails for an identity with admin rights, which is the only identity the maintainer has ever probed with. Nothing says whether `engine once` and the loop also refuse an admin identity. Every keychain picture (`engine-bot`, `--with-held`, finishing a retired machine's items) assumes a non-admin fixed token that the one user does not have and the non-goals say will not be created.
> WHY: The maintainer cannot tell whether their current way of probing Merge and the loop stops working the day this lands. The "way out" for held items left by a probe is also drawn with a credential they do not hold, and the "neither login has admin rights" sentence does not cover items held under their own admin login.
Outcome: changed — storyboard 1, 10 and 14: nothing on the keychain path changes, `engine once` and `engine check` run as today under whatever token that path yields; `engine check` shows the identity's own permission and does not fail on it; section 14 is titled for a machine that has a fixed token; `--with-held` is gone (3.9)

## 3.2 — user — minor
> NOTE: minor
> WHERE: Storyboard section 9 (workflow files) read with section 8's second rule
> NOTE-TEXT: The line the maintainer sees is GitHub's raw text ending in "without `workflows` permission", with no "what to do" ending like every other setup line has. The remedy (copy the work from `items/{item}/work`, remove the grant) is only in a doc the line does not name. Because a waiting item stays its repository's one item, the wait also holds every later item there, which section 9 does not say.
> WHY: The message points the reader at granting the permission, which is an anti-goal and which the engine would refuse anyway. The wait can never clear by itself, and the repository's queue stands still until the maintainer happens to look and knows the manual steps.
Outcome: changed — storyboard 9: every refused-push line ends with a pointer to the setup document's section "A push GitHub refuses", and the section says the wait holds the repository's one place until the item is ended

## 3.3 — user — minor
> NOTE: minor
> WHERE: Storyboard section 1, the first `engine identity hub` and its success output; section 4 (report written only where the engine's folder exists)
> NOTE-TEXT: On a fresh machine the first `engine` command makes the engine's folder, and the agent's first report comes up to a minute later. An `engine identity hub` typed straight after is refused with "not installed, not running, or older", none of which is true. The success picture also shows `thn-inc/claude-tweaks ok` at the moment of choosing, though the agent brings no token before the file says `hub`.
> WHY: The first thing the maintainer meets is a wrong diagnosis that sends them to reinstall a working agent. After a real success they see something other than the drawn line and cannot tell whether the choice took. The 90-second wait that covers this for tokens is not given to this command.
Outcome: changed — storyboard 1: `engine identity hub` waits up to 90 seconds for the agent's report before it refuses, and its success line names the report's time and promises the tokens within a minute instead of showing one

## 3.4 — user — minor
> NOTE: minor
> WHERE: Storyboard section 1, the "no GitHub identity on this machine" screen; section 14
> NOTE-TEXT: The first screen offers `engine identity keychain` as one of two equal choices, but that command only removes `github-identity.json`, and section 14 says the keychain path is "choose nothing". On a machine with no file and no keychain item, typing it changes nothing and returns the maintainer to the same screen. No picture shows how the fixed token gets into the keychain.
> WHY: A user who takes the second offered option loops back to the same message with no hint that the real step is storing a token under `claude-tweaks-engine-github`.
Outcome: changed — storyboard 1: the first screen offers `engine identity hub`, or says where a fixed token is stored; `engine identity keychain` is no longer offered there

## 3.5 — user — minor
> NOTE: minor
> WHERE: Storyboard section 2 and section 15 (`repositories.json`), section 10 (`engine check` output)
> NOTE-TEXT: Typing `engine check` in a checkout puts that repository on the list, and the agent then mints a token for it twice an hour with no end. The check's output never says the repository was added. The only way off is editing `repositories.json` by hand, and any later `engine check` there puts it back without saying so.
> WHY: A maintainer who runs the check only to diagnose a repository enrols it for standing token minting without knowing. A repository they took off by hand returns the next time they check it.
Outcome: changed — storyboard 5: `engine check` prints one line when it adds the repository to the engine's list

## 3.6 — user — minor
> NOTE: minor
> WHERE: Frame goal "the engine waits with `reason: setup` and says why"; storyboard section 7 and the section 4 table of what to do
> NOTE-TEXT: Every picture of the engine saying why is an answer to `engine status` typed by the maintainer. Nothing shows how a maintainer who is not at the terminal learns that the loop is waiting on something only they can fix (`unauthorized`, `no_installation`, the permission-set disagreement). In the hub-unreachable case the hub cannot show it either.
> WHY: An unattended loop can stand still for hours on a fix that takes a minute. The measure only reveals it when someone counts events at the end of the period.
Outcome: changed — storyboard 7: says the `waiting` event is carried to the hub by the agent like every engine event, where slice 2's hub part shows it; while the hub is what is down, that is what the maintainer sees

## 3.7 — smallest — minor
> NOTE: minor
> WHERE: Storyboard section 8 (the three rules, the two tests, "mends what it finds there")
> NOTE-TEXT: The goals ask that a credential fault be a setup wait and that a hub outage lose no work; no goal, anti-goal or the measure asks that it "costs no worker run". The smallest version keeps the one named fault with the item runner as its only catcher, and drops the per-step coverage test, the source scan and the mending of Merge and the loop. Dropping them loses the guard against a later station turning the fault into a try, and may cost a repeated worker run.
> WHY: The engine's part gets a size set by code that is not in the tree yet, and it is the part that must land before the loop is switched on. It also reaches into parts the non-goals say this order does not change.
Outcome: changed — storyboard 8: the source scan is dropped and "mends what it finds there" is gone; the per-step test stays, because it is what holds the rule for a station added later (2.13, 2.20)

## 3.8 — smallest — minor
> NOTE: minor
> WHERE: Storyboard section 5 step 1 ("the six, none more and none missing") and section 2 (the set of six owned by claude-tweaks and copied from a named release)
> NOTE-TEXT: The goal and the anti-goal need one repository and no administration, workflows or variables permission; exact equality with a set shared across three repositories through a released example file is more than that. The smallest version refuses a file that names another repository or carries one of those three permissions. Dropping the equality loses the catch of a harmless extra permission, or of a missing one before the call that needs it.
> WHY: A hub and an engine one release apart on the set stop every item with a credential wait while the hub is reachable. That is exactly what the measure counts, for a difference no goal forbids.
Outcome: changed — storyboard 2 and 5: the engine refuses a token that carries a permission beyond its six and does not refuse a missing one; a permission is added to the engine's set first and to the hub's ask after

## 3.9 — smallest — minor
> NOTE: minor
> WHERE: Storyboard section 1 (the held-items refusal and `--with-held`) and section 12 (fourth bullet)
> NOTE-TEXT: The storyboard says moving held items between two identities without admin rights changes no answer, yet it builds a refusal for that move and a flag to get past the refusal. The smallest version drops the flag and keeps "finish or stop them first", since section 12 already has claims released by hand for a machine that is gone. Dropping it loses finishing held items under a keychain token after the hub is gone for good; if the move really is harmless, the refusal can go too.
> WHY: Two extra paths through the identity command, with their own precondition and wording, are built for one maintainer on one machine against a harm the storyboard does not name.
Outcome: changed — storyboard 1 and 12: `--with-held` is dropped; the refusal stays, and items that cannot be finished are let go by hand as the setup document says; this reverses 2.1 and 2.25

## 3.10 — smallest — minor
> NOTE: minor
> WHERE: Storyboard section 10 (second bullet, "fails here, on either path") and section 1 (last paragraph)
> NOTE-TEXT: As drawn, the hub path's identity has no admin rights, so the failure for an admin identity can only fire on the keychain path, which the frame says keeps working and section 1 says is not changed. No goal needs it. Dropping it loses a guard against the maintainer's own token sitting in the keychain item.
> WHY: The slice 2 parts being built now are probed with the maintainer's login in the keychain. Once this lands, `engine check` fails there, so the order changes how those parts are probed without the frame asking for it.
Outcome: changed — storyboard 10: the line shows the identity's own permission and says so when it is `admin`, without failing; refusing an identity with admin rights is the loop's rule (3.26)

## 3.11 — smallest — minor
> NOTE: minor
> WHERE: Storyboard section 10 (the lines "may merge to main", "may write the claims branch", "a test command cannot read the token")
> NOTE-TEXT: The goals need "reaches" (one repository) and the permission read (why now). The two "may" lines test the repository's branch rules, not the credential, and can end as `not checked`; the last line repeats the sandbox proof that goal 3 already names. Dropping the three loses finding a branch rule before a worker run (section 8 bounds that to one run per repository) and noticing a sandbox change between two runs of the proof.
> WHY: Three checks are built and kept right against GitHub's rule shapes, and none of their failures is a wait the measure counts.
Outcome: declined — the two rule lines and the test command's read answered serious notes (1.13, 1.25) and are now what the loop requires before it takes an item in a repository (3.26)

## 3.12 — smallest — minor
> NOTE: minor
> WHERE: Storyboard section 4 (the table of seven `engine status` endings, one per hub error code)
> NOTE-TEXT: "Says why" is met by the table's last row alone, which prints the agent's state and the hub's status and code as they came. The smallest version uses that one line for every refusal and keeps `hub-unreachable` and `no-hub-token` as states. Dropping the other rows loses the what-to-do text for each code.
> WHY: The engine carries a copy of the hub's error vocabulary that must be kept in step with the hub, although the agent already passes the codes through unchanged.
Outcome: declined — the per-code line is the "what to do" a person needs at the terminal; the engine and the hub need not be in step, because a code the engine does not know falls to the general line

## 3.13 — ownership — serious
> NOTE: serious
> WHERE: Storyboard section 8 (the three rules, "mends what it finds there") against the non-goal "No change to ... any part of slice 2 that is being built now"
> NOTE-TEXT: The single GitHub client, the rule "worker's result recorded before the step's first GitHub call" and "repeated from its checkpoint" are all properties of stations that belong to Merge (#6386) and the loop (#6393). The engine's part claims them, tests them and rewrites those stations after they land, while their records stay as they are. The checkpoint behaviour that is supposed to prevent a half-merged item or an answer carried out twice is owned by no part of this order.
> WHY: The anti-goal "the hub being down turning into lost work" rests on code this order neither specifies nor has seen. Merge and the loop are being built now without knowing the rules, so the engine's part either reworks stations it does not own or ships guarantees that hold only where a station happens to comply.
Outcome: changed — storyboard 8 and 15: the fault is the engine's existing `NoCredentialError`, which every station already lets through to the item runner and the item runner already turns into a setup wait, so the parts being built now comply as they are; this order only widens when the client raises it. Merge's steps being safe to repeat is named as the Merge part's own restart rule, which this order relies on and does not own

## 3.14 — ownership — serious
> NOTE: serious
> WHERE: Storyboard sections 2, 5 and 15, `repositories.json` (the engine's list)
> NOTE-TEXT: The file that decides which repositories get a token has three hands on it: the engine adds lines, the maintainer removes them by hand, and the agent in another repository reads it. It is not among the shapes claude-tweaks owns with a validator and an example, and the storyboard never shows it. Its relation to the card's `engine: on` is also unowned: the loop is not said to add a repository, so the card and the file can disagree about what the engine works.
> WHY: The agent's builder has no contract for the one engine file that drives its asks, and the report has no state for a list that does not parse after a hand edit. A repository the loop works that is not on the list becomes a credential wait that counts against the measure, with no part answerable for it.
Outcome: changed — storyboard 2, 4 and 15: `repositories.json` joins the shapes claude-tweaks owns, with an example, a validator and the agent named as its reader; a list that does not parse is a field of the agent's report and the engine's own existing refusal; the list is the superset and the loop works only repositories on it

## 3.15 — ownership — serious
> NOTE: serious
> WHERE: Storyboard sections 1 and 14 ("the file says `hub`, or there is no file"; a machine with both the hub chosen and a keychain item)
> NOTE-TEXT: The choice "keychain" has no written record. It is whatever holds when `github-identity.json` is absent, so anything that removes or ignores the file makes the choice, not the maintainer. That includes a wiped or restored engine folder, and an engine of the released version, which does not read the file.
> WHY: On the pictured machine with both set up, the engine goes on as `engine-bot` by itself, held items included, without `--with-held` ever being typed. That is the silent change of identity the first anti-goal names, and the claim "nothing else ever changes it" does not hold.
Outcome: changed — storyboard 1 and 14: the hub cannot be chosen while a keychain item exists, and `engine status` warns when one appears later; a machine has one identity, so a lost file or an engine of the released version finds no token and waits, never another identity

## 3.16 — ownership — minor
> NOTE: minor
> WHERE: Storyboard sections 7, 8 and 12, the claim on an item that waits on a credential; anti-goal "a claim never released"
> NOTE-TEXT: No part is shown owning the claim while there is no token. Section 8 only says the waiting item stays its repository's one item, and section 12 has claims "released by hand". Nothing says which part keeps the claim, lets it go, or tells the maintainer it is stuck when no write to GitHub is possible.
> WHY: The anti-goal names an unreleased claim, but the storyboard assigns it to nobody. A long outage or a machine taken off leaves a repository blocked behind one item with only a manual way out.
Outcome: changed — storyboard 7 and 12: says the claim stays the engine's through a wait (it lasts a year and needs no renewing), and is released when the item ends or by hand

## 3.17 — ownership — minor
> NOTE: minor
> WHERE: Storyboard section 11, `cat {cc-router's config folder}/hub-token`, and the cast row "A worker ... never holds any token"
> NOTE-TEXT: The location of the machine's hub token is cc-router's to decide, but the denial of it is the engine's sandbox and the engine's proof. No shared shape or named release ties the two together, unlike the token file and the report.
> WHY: If cc-router moves or renames its config folder, the proof still passes on a planted file at the old path while a worker can read the real hub token. Section 12 calls that token the stronger credential.
Outcome: changed — storyboard 11: the hub-token line is dropped; the sandbox closes the user's whole home folder by root, which the proof's existing case for a file outside the working copy shows for any path, cc-router's files included

## 3.18 — ownership — minor
> NOTE: minor
> WHERE: Measure; storyboard section 7 (`cause` and `agent`) and the section 15 row "whoever counts the measure at the end of the period"
> NOTE-TEXT: The count itself has no owner: no part, command or person is named to produce it. The `agent` field also has no value for a fresh report with no entry for the repository (off the list, or just added), so the engine must pick one of five values that do not fit.
> WHY: The measure may never be counted. If it is, the unowned case lands under `silent` or `ok` by the builder's guess, so the number cannot separate "the agent was not running" from "the repository was not on the list".
Outcome: changed — storyboard 7 and 15: `engine report` prints the count, so the measure has an owner; `agent` gains the value `no-entry`

## 3.19 — token-cost — minor
> NOTE: minor
> WHERE: Storyboard section 9 (workflow files), "Such an item costs one worker run before it is found"
> NOTE-TEXT: The cost is one full Build worker run per item that changes a file under `.github/workflows/`, and it recurs for every such item, and again if the same item is granted a second time. Nothing in the design refuses such an item before a worker starts (from the files its record names) or tells the worker those files cannot be pushed.
> WHY: The spend grows with the number of workflow-touching items instead of being a one-time discovery cost, and each one also ends in a hand copy from the item's folder.
Outcome: accepted-risk — as 1.20: an item that changes a workflow file costs one worker run each time it is granted; stopping it earlier needs a new reason in the closed event contract

## 3.20 — token-cost — minor
> NOTE: minor
> WHERE: Storyboard section 8, the one named fault ("missing, has run out, or is refused by GitHub (a 401 …)") and its two tests
> NOTE-TEXT: The no-worker-run guarantee covers a missing token, an expired token and a 401 only. The engine now shares one app installation with the hub's own GitHub work, and the storyboard does not say whether a 403 or 429 for a spent rate limit is the named fault, or something a station may read as a failed step.
> WHY: If a station reads such a refusal as a try or a trip back to Build, each occurrence costs a worker run, and neither test in section 8 would catch it because both are written against the named fault only.
Outcome: changed — storyboard 8: says a spent rate limit is not this fault but the engine's existing "GitHub could not be read" fault, which changes nothing and costs no worker, and that the engine and the hub draw on the app installation's one hourly allowance

## 3.21 — token-cost — minor
> NOTE: minor
> WHERE: Storyboard section 10, "costs at most one worker run in that repository", and section 8's second rule
> NOTE-TEXT: The bound is stated as one worker run, but a refusal of the merge to `main` (the `not checked` case, "try one named item first") falls after every station of the item has run, so what is spent before the fault shows is the item's whole set of worker runs. The bound also holds only while the stuck item stays: once it is ended without the rule being fixed, the next queued item spends the same again.
> WHY: The stated ceiling understates what the trial item costs when the outcome is to take the repository off the list, and nothing stops the same spend repeating per item.
Outcome: changed — storyboard 8 and 10: the bound is reworded to one item's worker runs per repository while the fault stands, and the loop's condition (3.26) finds a refusing rule before any worker starts

## 3.22 — introduction — serious
> NOTE: serious
> WHERE: Storyboard section 1 (last two paragraphs) and section 10, against the frame's Problem and Why now
> NOTE-TEXT: Section 1 says probing the other parts "goes on as it does today", but today's probing uses the maintainer's admin login, and section 10 makes `engine check` fail for an admin identity on either path. The storyboard never says whether `engine once` and the loop also refuse an admin identity, or only `engine check` reports it. The two texts also disagree on where that login sits: the frame says no keychain item exists, the storyboard says the token was placed in the keychain item.
> WHY: On the day the engine's part lands, the builders of Merge and the loop either lose their only probe path until hub, agent and enrolment are all in place, or the admin login keeps working in `engine once` and the loop with nothing but a failed check line to stop it.
Outcome: changed — storyboard 1 and 10: same change as 3.1; the storyboard now says only what the evidence says, that the probes stood the maintainer's login in for the missing keychain item, and that nothing here adds or removes that stand-in

## 3.23 — introduction — serious
> NOTE: serious
> WHERE: Storyboard section 1, `--with-held` and the sentence "Moving held items between two identities without admin rights changes no answer"
> NOTE-TEXT: The first real switch moves items "left by a probe", and those were made under the maintainer's login, which has admin rights. The claim that moving changes no answer covers only two identities without admin rights. Once the engine's own login is the app's bot, what it did on those items as the maintainer (a pull request closed, a label put on) is no longer its own act and reads as an admin's.
> WHY: A held probe item can be read as answered or granted by the maintainer when the engine itself made the act, so the first switch can stop or merge an item on a word nobody gave.
Outcome: changed — storyboard 1: `--with-held` is dropped (3.9); the refusal says to finish or stop held items under the identity they were started with

## 3.24 — introduction — minor
> NOTE: minor
> WHERE: Storyboard section 1 ("can land in any order") and section 14 (the hub chosen while a keychain item also exists)
> NOTE-TEXT: The landing order is argued only forwards: old engine, no file. The reverse is not covered: an engine of the released version (a rollback, or an older checkout) run on a machine where the hub was chosen does not know `github-identity.json` and reads the keychain item. Whether the released engine tolerates the agent's new `github-tokens/` folder inside its own folder is asserted, not shown.
> WHY: A rollback for an unrelated fault silently changes the identity on held items, with no line saying so. That is the silent fallback the anti-goals name, and it would arrive through a version switch.
Outcome: changed — storyboard 1, 11 and 14: covered by 3.15, since a machine where the hub was chosen has no keychain item for an older engine to read; the engine's part checks at build that the released engine runs with the agent's `github-tokens/` folder present

## 3.25 — introduction — minor
> NOTE: minor
> WHERE: Storyboard section 2 (the examples copied "from a named release", the storyboard as the copy until then) and section 5 ("the six, none more and none missing")
> NOTE-TEXT: The hub and the engine are released from different repositories, and the engine refuses any token whose set is not exactly its own six. The hub's part is built first from the storyboard's copy, and there is no step in which both sets are accepted for a while. Any correction to the set, during the first build or later, therefore needs both released at the same moment.
> WHY: Between the two releases every read is refused and every item waits on setup with the hub reachable. That is exactly what the measure counts against its target of none.
Outcome: changed — storyboard 2 and 5: same change as 3.8; the two releases need not happen at the same moment

## 3.26 — introduction — minor
> NOTE: minor
> WHERE: Frame's Why now ("must land before the loop is switched on") and storyboard sections 10 and 11
> NOTE-TEXT: Nothing shown ties switching the loop on (`engine: on` on a card) to the first-day steps. The sandbox proof's place before `engine identity hub` is a line in `docs/engine-setup.md`, `engine identity hub` tests only the agent's report, and a passed `engine check` in the repository is not shown as a condition of the loop.
> WHY: The order rests on the maintainer following the doc. The loop can be switched on for a machine or repository where the proof was never run or a check line failed, and the fault is found on a real item at the cost of a worker run.
Outcome: changed — storyboard 10 and 15: the loop runs the check's lines itself for each repository when it starts and when the identity changes, takes no item where a line fails, and never runs under an identity with admin rights; `engine once` is not gated
