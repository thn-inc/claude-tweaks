---
files:
  - plugin/bin/engine.js
  - plugin/bin/lib/engine/pause.js
  - plugin/bin/lib/engine/self-pause.js
  - plugin/bin/lib/engine/status.js
  - plugin/bin/lib/engine/door.js
  - plugin/bin/lib/engine/order.js
  - plugin/bin/lib/engine/pull-wait.js
  - plugin/bin/lib/engine/claim-history.js
  - plugin/bin/lib/engine/order-close.js
  - plugin/bin/lib/engine/loop-setup.js
  - plugin/bin/lib/engine/check.js
  - plugin/bin/lib/engine/admin-labels.js
  - plugin/bin/lib/engine/end.js
  - plugin/bin/lib/engine/liveness.js
  - plugin/bin/lib/engine/lock.js
  - plugin/bin/lib/engine/run-item.js
  - tests/bin-lib/engine/pause.test.js
  - tests/bin-lib/engine/status.test.js
  - tests/bin-lib/engine/check.test.js
---

# Pause, Resume and Read the Engine With `engine pause`, `status` and `check`

**Persona:** the maintainer of a repository the engine works on. They are at a terminal on the machine the engine runs on and are about to close the lid, change a convention document, or find out why an issue has sat untouched since morning.
**Goal:** stop new work without losing any, see in one screen what the engine holds and why it starts nothing, and learn before granting an issue whether the engine would take it.
**Entry point:** `node plugin/bin/engine.js status` (then `pause`, `pause --now`, `resume`, `check`, `check #N`).
**Success state:** `engine status` shows `setup: complete` and nothing under `waiting for you`, and after `engine resume` the line reads `resumed. The running engine goes on (since {HH:MM}).`

## Steps

### 1. Read what the engine holds
- **URL:** `engine status`
- **Action:** type it. A header line (`engine {version} · running since {HH:MM}[, silent since {HH:MM}] | not running · account {name} · room above your reserve: ...`) is followed by the GitHub identity (`github: {login} · token from the hub · {owner/name} good for {N} min`, one line per repository when several are on the list, `no token: {why}` for one with none, or `github: {login} · fixed token from the keychain`), then by the quiet floor: every reason nothing new starts, one per line (`paused by you since ...`, `setup: ...`, `switched off in {owner/name}: nothing new is taken`, `not admitting new items: a worker could not log in on account {account} ({owner/name}#N)`, `not admitting in {owner/name}: {k} questions wait for you`, `no engine is running on this machine[, silent since {HH:MM}] · 1 answer waits on #N ...`), or `setup: complete` when there is none. Four sections follow (more when an item waits for a part or the engine has closed an order): `working`, then `waits for a part before it (neither lane takes these)` when any item waits, then `orders the engine closed` when the engine has closed one, `waiting for tokens`, `waiting for you · answer in a comment on the issue, as its first line`, and `claimed by the engine, with no checkpoint on this machine`. Then, for each repository on the engine's list that has a token, a block `not with the engine · {owner/name}` whose first line counts the open `ready` + `auto:build` items the door gives to the session lane, by reason (`the session lane's, by the door's reason   a screen path 14 · too long 3 · …`, or `none`), ending `list them: engine status --not-taken`, and after each such block and the `waits for the session lane's next pull` block that follows it (step 6), a block `yours to do · none of these is a question`, whose row `an edit left at Accept` lists one line per open issue carrying the engine's own `edit-left` (`#{n}  {words} · open {age}`), or `none` (`leave-an-edit-for-the-maintainer-at-accept-7019.md`, step 4). `engine status --not-taken` lists those items one per line, `  {owner/name} #{n}   {reason words}`.
- **Should feel:** like reading a ward board. Each item sits under exactly one heading, and the floor says why nothing starts before the maintainer has to ask.
- **Should understand:**
  - A repository with no token also gets its `setup: ...` line, and no GitHub read is made for it. With neither the hub chosen nor a keychain item, `status` prints the first screen (`engine: no GitHub identity on this machine ...`) and exits 1.
  - `status` follows the choice the running engine recorded at start. When that engine picks accounts with `cc-router` (or, when no running engine has recorded a choice, when `cc-router` is on the status command's own `PATH`), `account {name} · room above your reserve: ...` becomes `account picked per step · last step: {account}` (`none yet` before any step has started). There is then no allowance room segment and no allowance floor line (`run-the-engine-across-accounts-with-cc-router-6556.md`, step 5). Whenever no running engine has recorded a choice, in either header form, the header's last segment adds `(no running engine has recorded how it picks accounts; judged by this terminal's PATH)`.
  - `status` never starts, stops, writes or creates anything. It works with no engine running and before the machine was ever set up.
  - A claim it cannot read is listed with the error and the command exits 1, so the list is never silently short.
  - The answers that wait (`· 1 answer waits` on the pause line, `1 answer waits on #N` beside `no engine is running on this machine`) are counted by reading each held item's issue on GitHub, so an admin's `/answer` posted while no engine runs is counted. An issue that cannot be read is named on a line of its own, `answers on {owner/name} #N could not be read ({error}); they are not counted`, and the command exits 1.
  - The `not with the engine` block names only items whose door verdict is the session lane's (`a screen path`, `too long` for an over-long body or conventions, `set aside`, `not small`, `a part of an order`, `a failing base`, `given back`, and behind the `engine-takes-wider` setting line `a path no worker may write`, `a scored file` and `large`; see `see-why-the-engine-left-an-item-to-a-session-7015.md`); items the engine takes and items that wait are left out. Each `given back` item also gets a line of its own under the count line, read from the engine's given-back comment (`read-an-item-the-engine-gave-back-7017.md`, step 2). A repository whose reads fail prints `  (could not be read: {reason})` in place of its counts (under `--not-taken`, `  {owner/name} (could not be read: {reason})`, so with several repositories the failed one is named) and the command exits 1, while the next repository's block still prints. A repository whose list stops at the fetch limit (`backlog-fetch-limit`) ends its block with `  the list stopped at {N} issues; later ones are not counted` (`  {owner/name}: the list stopped at ...` under `--not-taken`). `--not-taken` prints the setup lines first, so a repository left out for having no token shows there too; `--order N` (or `--order owner/name#N`) prints the door's verdict for every part of an order, read only (a misused `--order` prints `usage: engine status [--order N | --order owner/name#N]`); any other argument prints `usage: engine status [--not-taken | --order N | --order owner/name#N]` and exits 2.
  - The `yours to do` block prints whatever the setting line `engine-takes-wider` says; its items are chores, not questions, so they are never counted under `waiting for you`. A repository whose reads fail there prints `  (could not be read: {reason})` in place of its rows and the command exits 1.
  - A repository whose base fails on this machine (`bases.json`) adds its block to the floor in place of a setup line: `setup · {owner/name}: main at {sha7} fails {N} tests on this machine` (or `fails its install step on this machine`), then indented lines saying whether main or this machine changed, that the engine starts no visit there, and when main is tested again (`wait-on-a-red-base-instead-of-a-trip-6572.md`, steps 3 and 4); once the engine has filed the repository's failing-base issue, one of those lines starts `issue #N is filed · ` (`act-on-the-failing-base-issue-7001.md`).
  - The `waits for a part before it` section (printed only when some item waits, which happens only behind the `engine-takes-wider` setting line) has one row per item of the engine's repositories that the door holds for a blocking part not yet merged: `waits for {refs} · {where the blocker is}`, the place being the first that applies (`with the engine, at {Station} since {HH:MM}`, `with the engine on another machine, claimed {age} ago`, `with the session lane, claimed {age} ago`, `{ref} waits itself`, `closed without a merged pull request`, `with no lane yet: \`ready\`, not claimed`, or a stop card's `with no lane since ...`). One row places one blocker: the first that waits itself, otherwise the first; a blocker that cannot be read says so on the row and the command exits 1.
  - The `orders the engine closed` section (printed only once the engine has closed an order, which happens only behind the `engine-takes-wider` setting line) has one row per order, oldest first, read from `closed-orders.json` in the engine's folder: `  {owner/name} #{n}   {k} of {k} parts merged · closed {YYYY-MM-DD}`. It keeps the last 20 per repository and makes no GitHub read; a missing or damaged file prints no section.
  - `engine status --order N` prints `order #N · {k} parts · the door's verdict today` and three fixed headings, `the engine's`, `the session lane's` and `will stop at Merge`. Each part sits under the lane the door would give it were it ready and granted, with what holds it after a comma (`#6998 small, merged`, `#7006 medium, not ready`, `#7010 small, waits for #7008`); a part naming a guarded path in its key files is also named under `will stop at Merge`. An issue with no sub-issues prints `#N is not an order: it has no parts` and exits 1. It writes nothing, to GitHub or to the engine folder.
  - `silent since {HH:MM}` is when the `liveness` file in the engine folder was last touched (every engine process touches it every 30 seconds). It follows `running since` when an engine holds the lock but has not touched the file for two minutes, and follows `no engine is running on this machine` once the engine is gone (`run-the-engine-loop-6393.md`, step 5).
- **Red flags:**
  - An item under two headings.
  - A floor that is empty while nothing runs.
  - A file or folder created in the engine's folder by `status`.
  - An item in the `not with the engine` block that `engine check #N` says would be taken.

### 2. Pause before leaving
- **URL:** `engine pause`, then `engine pause --now`
- **Action:** type `engine pause`. The running step finishes; nothing new starts: `paused. The running step finishes ({step} on #N); nothing new starts. Survives a restart and a login.` When it cannot wait, type `engine pause --now` (also on an existing `pause`). The worker is stopped, its tokens are counted, and the step starts again on resume.
- **Should feel:** safe to type at any moment. A second `pause` says `already paused: ...` and changes nothing.
- **Should understand:**
  - The pause is a file, so it survives a reboot and a login. `engine once` meeting it ends its run after the step and exits 0; the loop (`engine run`) stays up, prints the pause once and admits nothing until `engine resume`.
  - `--now` never replaces a pause the engine took itself. It only escalates one the maintainer typed.
- **Red flags:**
  - A second `paused` event for one pause.
  - A worker started after `paused.` was printed.
  - A step's tokens counted twice after `--now`.

### 3. Read and mend a pause the engine took itself
- **URL:** the floor line `paused by the engine since {HH:MM} · two silences in a row on {step} (#N)` (or `· two restarts in the middle of {step}`), and the comment on the issue
- **Action:** read the next line (`the two workers' output: ~/... · mend the setup, then \`engine resume\``), mend the setup, then type `engine resume`.
- **Should feel:** told, not surprised. Exactly one comment on the issue says the engine paused itself and that nothing moves in any repository until `engine resume`.
- **Should understand:**
  - A comment that failed to post is posted on the next start that meets the pause, exactly once.
  - `engine resume` with nothing paused says `not paused; there is nothing to resume` and exits 0.
- **Red flags:**
  - Two self-pause comments on one issue.
  - No comment at all after a start that met the pause.
  - A local path in the comment.

### 4. Ask before granting
- **URL:** `engine check` in a checkout, then `engine check #N`
- **Action:** `engine check` counts the repository's open single issues (and, behind the `engine-takes-wider` setting line, the parts of orders: its header then reads `{N} open single issues and parts`) into one row each (would be taken, the reasons it refuses, held), says `switched off in {owner/name}` when the card says `engine: off`, compares its count with the v6 driver's on the same labels, and lists the guarded paths that differ between the card and `merge-sensitive-paths`. `engine check #N` gives one line: `would be taken`, `would be taken when its turn comes`, `would be taken · it waits for room: ...`, `would be taken once a question is answered · ...`, `not taken until its repository's setup is mended · ...`, or `refused · {reason}: ...`.
- **Should feel:** decisive. One line per issue, naming the reason that decided it.
- **Should understand:**
  - The card, the convention documents and the policy are read from main on GitHub, so an edit in the checkout changes nothing until it is merged.
  - A small, ready issue is counted granted only when `auto:build`'s last change by an account with admin rights put it on, the same rule the loop applies (#6812). An issue whose label history could not be read is in neither row: the count ends with `{n} issues whose grant could not be read this time`. The merge grants asked at Merge are those an admin's last change put on before `merge-grants-from`.
  - `engine check #N`'s guarded note (`its key files include a guarded file`) counts the engine's own guarded files too: the card, `plugin/bin/engine.js`, `plugin/bin/lib/engine/**` and `plugin/engine/**`, whatever the card's `guarded` list says.
  - A refused or unmended issue exits 1. One that would be taken (now or later) exits 0.
  - Whether `engine check #N` names an allowance wait (`it waits for room`) follows the running engine's recorded account-pick choice. Only when no engine is running, or the running one recorded nothing, does it judge from `cc-router` on its own `PATH`.
  - `engine check` (the repository form, not `#N`) prints the identity block before its rows: the `github:` line, then what the engine's login reaches and may write, and whether a test command could read its token (`check-who-the-engine-is-in-a-repository-6458.md`). A `FAILED:`, `could not be read:` or `could not be tried` line there exits 1 whatever the rows say.
- **Red flags:**
  - `check` claiming, labelling or commenting on anything.
  - A refusal with no reason named.

### 5. Watch a removed grant end its claim
- **URL:** `engine status` after the maintainer removes `auto:build` (or `ready`, or the size label) from an issue the engine claimed but holds no checkpoint for
- **Action:** name the issue to `engine once #N`. It is refused (`not-granted`, `not-ready` or `not-small`), and the claim is ended with one closing comment. The issue leaves the `claimed by the engine` section.
- **Should feel:** tidy. Taking the grant back is enough, and nothing needs releasing by hand. Only an account with admin rights takes a grant back: a non-admin's take-off is not counted, and the claim stays.
- **Should understand:** an end interrupted halfway (a paused engine, a failed comment) keeps its checkpoint. The next run finishes it without a second comment.
- **Red flags:**
  - A claim that stays after the grant is gone.
  - A claim ended because a non-admin took `auto:build` off.
  - Two closing comments.
  - A closing comment posted after a later run re-claimed the issue.

### 6. See what waits for the session lane's next pull
- **URL:** `engine status`, the `waits for the session lane's next pull · {owner/name}` block after each `not with the engine` block, and the summary line at the end of that block
- **Action:** read the block. With items waiting it reads, for example:
  ```
  waits for the session lane's next pull · thn-inc/claude-tweaks
    3 items · the oldest: #5302, given back at Plan, 26 h ago
    the session lane last claimed an item here 31 h ago: #5288, from plugin 6.199.0, older than this engine's 6.201.0
    A session on that release leaves these. The engine starts no session: a pull is yours to start, or your routine's.
  ```
  The `not with the engine` block ends with the same facts on one line: `  waits for the session lane's next pull     3 · the oldest #5302, 26 h · the last session claim here 31 h ago`.
- **Should feel:** nothing waits unseen. The maintainer sees how long the oldest item has waited, and whether the last session to pull here could even take it, without opening the claims branch.
- **Should understand:**
  - "Since" is the latest of the item's `ready` put-on, its counted `auto:build` grant and, for a given-back item, the engine's given-back comment. Of two items waiting since the same time, the lower number is the oldest.
  - The last session claim is the session claim with the newest `claimedAt` on the `claims-registry` branch in the last 7 days. A claim with no recorded release prints `from no recorded release` and counts as older. A claim from the engine's own release or a later one names the release with no comparison, and the block ends with its last sentence only.
  - With no session claim in 7 days the third line reads `  no session has claimed an item here in the last 7 days`. With nothing waiting the block is one line ending `   none`, and no claim is read.
  - Reading the claims costs one list of the branch's commits plus one read per claim in the 7 days, so the block takes longer on a busy repository while items wait.
  - When the claims cannot be read, the block is its heading and one line, `  (could not be read: {reason})`; the summary line keeps the count and the oldest and ends `· the last session claim here could not be read`. When the issues cannot be read, both blocks are their heading and that one line, and there is no summary line. Either way `engine status` exits 1.
  - When the issue list stopped at the fetch limit, the block ends with the same `  the list stopped at {N} issues; later ones are not counted` line as the `not with the engine` block.
  - The engine starts no session and notifies no one; the block never names an account or a machine.
- **Red flags:**
  - An item the door gives to the session lane missing from the count.
  - A release compared against anything but this engine's own release.
  - A host, session id or machine name in the block.
  - A failed claims read shown as "no session has claimed an item here".

## Origin
- Created during the build of #6388 (run `2026-12-01T054210-spec-6388`), which added `engine pause [--now]`, `engine resume`, `engine status`, `engine check [#N]`, the engine's self-pause with its comment, and the end of an unheld claim whose grant was removed.
- Updated at wrap-up of #6386 (run `2026-12-01T054217-spec-6386`), which added held items' questions and `/answer`: step 1 now says the count of answers that wait is read from each held item's issue, and what an unreadable issue prints.
- Updated at wrap-up of #6393 (run `2026-12-01T160412-record-6393`), which added `engine run` and the liveness file: step 1 shows `silent since`, and step 2 says the loop waits on a pause instead of exiting.
- Updated at wrap-up of #6458 (run `2026-12-03T041704-spec-6458`), which added `engine check`'s identity block: step 4 says it comes before the rows and how its lines change the exit code.
- Updated during the build of #6556 (run `2026-12-03T205320-spec-6556`): step 1 says the header names the last step's account when `cc-router` is on the `PATH`.
- Updated during the build of #6561 (run `2026-12-04T170457-spec-6561`): step 1's account segment and step 4's allowance judgment follow the running engine's recorded account-pick choice, with the header's fallback note when none is recorded.
- Updated during the build of #6668 (run `2026-12-05T131143-spec-6668`): step 1's quiet floor lists `not admitting new items: a worker could not log in on account {account} ({owner/name}#N)` while a worker's login wait stops the loop admitting. `files:` adds `plugin/bin/lib/engine/loop-setup.js`, whose `loginWaitOf` decides whether that line shows.
- Updated at wrap-up of #6812 (run `2026-12-07T184122-spec-6812`): step 4 says `engine check` counts a grant only as an admin's last change, lists unreadable grants on a line of their own and counts the engine's own guarded files; step 5 says only an admin's take-off ends a claim. `files:` adds `plugin/bin/lib/engine/admin-labels.js`.
- Updated at wrap-up of #7000 (run `2026-12-12T193720-spec-7000`): step 1 says a repository whose base fails adds its `bases.json` block to the floor.
- Updated at wrap-up of #7001 (run `2026-12-13T091129-spec-7001`): step 1 says the failing-base block names the repository's filed issue, and points at steps 3 and 4 of the red-base journey (renumbered by #7016).
- Updated during the build of #7012 (run `2026-12-12T140838-spec-7012`): step 1 shows the `not with the engine` block per repository and `engine status --not-taken`, which list the items the door leaves to the session lane, with the reason. `files:` adds `plugin/bin/lib/engine/door.js`.
- Updated during the build of #7026 (run `2026-12-12T194620-spec-7026`), which added parts of an order: step 1 shows the `waits for a part before it` section and `engine status --order N`; step 4 says `engine check` counts parts behind the setting line. `files:` adds `plugin/bin/lib/engine/order.js`.
- Updated during the build of #7028 (run `2026-12-13T183439-spec-7028`): step 6 shows the `waits for the session lane's next pull` block and the summary line ending the `not with the engine` block. `files:` adds `plugin/bin/lib/engine/pull-wait.js` and `plugin/bin/lib/engine/claim-history.js`.
- Updated at wrap-up of #7019 (run `2026-12-13T054459-spec-7019`): step 1 shows the `yours to do` block printed after each repository's `not with the engine` block, listing the issues the engine left an edit on at Accept.
- Updated at wrap-up of #7015 (run `2026-12-13T170928-spec-7015`): step 1's `not with the engine` block names the three reasons the door gives behind `engine-takes-wider`: `a path no worker may write`, `a scored file` and `large`.
- Updated during the build of #7027 (run `2026-12-13T112405-spec-7027`), which made the engine close an order's parent: step 1 shows the `orders the engine closed` section. `files:` adds `plugin/bin/lib/engine/order-close.js`.