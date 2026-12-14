---
files:
  - plugin/bin/engine.js
  - plugin/bin/lib/engine/loop.js
  - plugin/bin/lib/engine/loop-setup.js
  - plugin/bin/lib/engine/old-check.js
  - plugin/bin/lib/engine/liveness.js
  - plugin/bin/lib/engine/liveness-worker.js
  - plugin/bin/lib/engine/status.js
  - plugin/bin/lib/engine/identity.js
  - plugin/bin/lib/engine/word.js
  - plugin/bin/lib/engine/settings.js
  - plugin/bin/lib/engine/admin-labels.js
  - plugin/bin/lib/engine/admit.js
  - plugin/bin/lib/engine/door.js
  - plugin/bin/lib/engine/order.js
  - plugin/bin/lib/engine/order-close.js
  - plugin/bin/lib/engine/merge.js
  - plugin/bin/lib/engine/shapes.js
  - tests/bin-lib/engine/loop.test.js
---

# Leave the Engine Running With `engine run`

**Persona:** the maintainer of one or more repositories whose project cards are on main, at a terminal on the machine the engine is set up on (until the machine agent starts the loop at login, the maintainer types it and leaves the terminal open).
**Goal:** have the engine take small granted items by itself, one at a time per repository, without naming each one, and still be able to hand it a particular item, pause it, and see whether it is alive.
**Entry point:** `node plugin/bin/engine.js run` (no arguments), in any folder.
**Success state:** the terminal says the loop is the engine, granted items are claimed and worked in the stated order with `mode: loop` on their `planned` events, and `engine status` shows the engine running with no "silent since".

## Steps

### 1. Start the loop
- **URL:** `node plugin/bin/engine.js run` and its first line
- **Action:** type it. Typed by hand it says `the loop is the engine on this machine, in this terminal · not watched: no version exit, it finishes on {version}`. Started by the machine agent (`CLAUDE_TWEAKS_ENGINE_WATCHED=1`) it says `the loop is the engine on this machine · watched: it exits for a new plugin version (installed now: {version})`.
- **Should feel:** settled. One line says who the engine is and whether anything will restart it.
- **Should understand:**
  - The loop needs no checkout: it works the repositories on the engine's list (`repositories.json`, which an `engine` command typed in a checkout adds to) whose card on main says `engine: on`.
  - One engine per machine. When another one holds the lock, the command prints `an engine is already running on this machine (pid {pid}, since {HH:MM}) · engine run starts no second one`, exits 1 and changes nothing.
  - Any argument prints `usage: engine run` and exits 2.
  - Before its first pass the loop tries once whether a test command can read the engine's GitHub token. When that read is not denied, or could not be tried, it prints `waiting (setup): the loop takes nothing on this machine: a test command could read the engine's GitHub token here, or that read could not be tried`, takes no item and idles until a signal (or, watched, a new plugin version); see `check-who-the-engine-is-in-a-repository-6458.md`, step 4. A machine with no identity makes no try.
- **Red flags:**
  - A second engine starting beside the first, or a request file written by `engine run`.
  - An item taken after that `waiting (setup):` line, before the engine is started again.
  - A typed-by-hand loop that exits by itself when the plugin updates.

### 2. Let it take items by itself
- **URL:** the lines `#{N}  admitted · claimed · branch item/{N}-{run}` and the `planned` events in `events.jsonl`
- **Action:** grant items (`auto:build`, and `auto:merge` for those that may merge) and wait. When nothing is admissible the loop polls every 30 seconds.
- **Should feel:** orderly. Items granted to merge go first, oldest counted grant first, then items granted only to build; ties go by issue number; the order is one order across repositories. A repository with priority first on puts its `priority:high` items ahead of that.
- **Should understand:**
  - Each cycle, before its turn, the loop keeps each repository's Engine settings issue: it opens the issue, rewrites the body when its own engine is newer, replies once to each `/set` line it did not take, and publishes each line it took as a `decided` event. A repository with a note (card off, missing or invalid, or a backlog that could not be read) gets no upkeep that cycle; see `change-an-engine-setting-with-a-set-line-6811.md`.
  - One item at a time per repository; different repositories take turns in the same loop.
  - A grant counts only as the last change an account with admin rights made to the label, on or off (#6812). The loop lists the repository's open `size:low` issues that carry `ready` and reads each label's history: an item whose `auto:build` only a non-admin put on is not taken, and one whose admin grant a non-admin took off is still taken, its grant time the admin's put-on. An issue whose label history cannot be read on a pass is not taken on that pass and is read again on the next; the loop prints `{owner/name}: could not read who granted #N; it is not taken this pass` once, not every 30 seconds.
  - Behind the `engine-takes-wider` setting line (#7026) the loop also lists the repository's open parts of an order (issues with a parent and no sub-issues), asks the door about each, and takes those the door gives to the engine, granted and ordered like a small single. A part that waits for a blocking part not yet merged, or that the door gives to the session lane, is not taken; a part whose door read fails is not taken on that pass and is read again on the next. Behind the line the `size:low` and `size:medium` singles are asked of the door too (#7015), and only those it gives to the engine are listed: a medium single once the release's medium route has met its bar; a single the engine holds is listed with no door read. Without the line the loop lists small single issues only, as before. `engine status` shows the parts that wait (`pause-resume-and-read-the-engine-6388.md`, step 1).
  - Behind the same setting line (#7027) the engine closes an order's parent issue once every part is merged, by either lane: it looks right after it lands a part, and once an hour per repository over the open issues with sub-issues, so a part the session lane merged is seen too. It posts one comment, `Every part of this order is merged: #7001 (pull request #7040), ... The engine closes this issue. Reopen it if the order is not finished.` (a part closed by hand reads `#{n} (closed as completed)`, one in another repository `owner/name#n`), then closes the issue as completed and prints `{owner/name}: order #{n} is closed: every part is merged`. It does this once only: an order the maintainer reopens after that comment is left open, and a close that failed after the comment is finished on the next look with no second comment. A look that cannot read a part prints one line saying which read failed and tries again next time; the order stays open.
  - Admit's gates all apply: five questions open in a repository (holds and Accept together) admits nothing there, and the loop admits in another repository. Its `waiting (questions)` line and event are said once, not every 30 seconds.
  - A candidate admit refuses (blocked, claimed, body too long) sits out 30 minutes, then longer each time it is refused again (up to a day), so it neither starves its repository nor prints its line every poll.
  - An item the engine already holds sits out the same way when its step ends in a wait the loop does not stay up for (a fault of the setup) or a fault that does not pause the engine: it is not run again, nor a worker launched for it, every 30 seconds. A held item with an open question is still read for its answers every cycle.
  - With the hub chosen (`choose-the-engines-github-identity-6457.md`), a repository with no usable token is left out of the pass and the others are worked; its wait is written once, after 90 seconds when the agent's report gives no reason, at once when it does.
  - On either identity, a repository whose token GitHub refused when the loop read its backlog (a 401, or the 403 "Resource not accessible by integration") gets one `waiting (setup): ...` line naming the refusal and is left out: with the hub chosen until the token file holds another token, on the keychain until the engine is started again.
  - A card switched off prints `switched off in {owner/name}: nothing new is taken` once; the items the engine holds there still have their answers carried out.
  - A worker that cannot log in (its account is signed out) uses no try: the item waits on that account with `waiting (setup): the worker could not log in on account {account}: ...`, and the loop prints `not admitting new items: a worker could not log in on account {account}; that item is tried again, at most every 30 minutes` once and admits nothing new, in any repository, while that wait stands. The item is tried again on the next cycle, then a minute later, two, and so on up to every 30 minutes, without its waiting line printed again. Once the account is signed in again (`claude`, then `/login`), the next try resumes the item at the try it was on, with no `/answer`, and the loop admits again. A named hand-over (`engine once #N`) is still taken during the wait.
  - When the measured period ends, the loop asks the old merge check once between turns (see `answer-the-end-of-the-engine-period-6395.md`). Its wait for the allowance prints `the old merge check waits for the allowance: it runs when there is room` once per wait. With `cc-router` on the engine's `PATH`, it waits for an account instead, printing `the old merge check waits for an account: {text}` once per change of text (see `run-the-engine-across-accounts-with-cc-router-6556.md`). Neither wait counts as an attempt. A failed attempt prints its reason with `attempt {k} of 3`, and after the third this engine process does not ask it again.
  - An item an admin put `set-aside` on is not taken (`admit` refuses it with reason `set-aside`); once the engine holds an item the label has no effect, unless the repository's `engine-takes-wider` line is on, where an admin's label on a held item is a stop that keeps `ready` (`set-an-item-aside-and-take-priority-first-6816.md`). With `/set priority-first on` in a repository, `priority:high` items go first there, then medium and no priority, then low, each by the order above (#6816); see `set-an-item-aside-and-take-priority-first-6816.md`.
  - Each repository's `line` event in `events.jsonl` (items in line, waiting for a grant, set aside, count of larger ready items) is written when it changes, not every poll.
  - At most once every 10 minutes the loop works out the stand-ins measure and writes each repository's reading at 10, 20 or 30 merged items as a `measured` event when it changed since the last write; a new start writes every reading once more. A fault in working it out or writing it prints one line (`the stand-ins measure could not be worked out: …`, `a stand-ins reading could not be written: …`) once, and the loop keeps taking items; see `read-whether-the-stand-ins-cut-your-questions-6814.md`. In the same pass it writes each repository's count from the maintainer's mark as a `counted` event, again only when it changed, with its own fault lines (`the count from your mark could not be worked out: …`, `a count from your mark could not be written: …`), so a fault in the count leaves the readings publishing and the other way round; see `count-your-questions-from-a-mark-6953.md`. A fault line already printed is printed again only after a pass that worked without one.
- **Red flags:**
  - A build-only item taken before a merge-granted one, or a newer grant before an older one, while priority first is off.
  - A `line` event written on every pass of an unchanged backlog.
  - An item taken on a grant a non-admin, a bot or a deleted account put on.
  - Two items of one repository worked at once.
  - A part of an order taken while a part blocking it is not merged, or taken at all without the `engine-takes-wider` line.
  - The same `waiting`, `held` or `refused` line printed every 30 seconds.
  - An item the engine already holds being admitted again (a missing `bot:in-progress` label must not make the loop spin).
  - An item held at Build, or a try used, because a worker could not log in; or a new item admitted while that login wait stands.

### 3. See the loop refuse a fixed token of a login with admin rights
- **URL:** the line `waiting (setup): the loop takes nothing in {owner/name}: the keychain's fixed token belongs to a login with admin rights there, so the engine's acts could not be told from the maintainer's`, and `engine status`
- **Action:** start the loop with the keychain's fixed token belonging to a login that has admin rights in a repository on the list (for example the maintainer's own token), and grant an item there.
- **Should feel:** protected. The loop takes nothing in that repository, says why once, and goes on working the other repositories.
- **Should understand:**
  - Before the first item it takes or resumes in a repository in a run, the loop reads the permission there of the login its fixed token belongs to; `admin` refuses that repository for the rest of the run, any other answer lets it go on, and the answer is not read again in that run.
  - `engine status` prints `setup: the loop takes nothing in {owner/name}: … could not be told from the maintainer's. Store a token of an account without admin rights, or choose the hub (engine identity hub); then start the engine again.` There are two ways out: store such a token, or choose the hub (`engine identity hub`), whose tokens are the Dispatch app's own; then start the engine again. The wait ends then, even if that repository has no item yet.
  - Items the engine already holds in that repository stay at their checkpoints: the loop does not resume them under that token. `engine once #N` is not refused by this rule, so a named item can still be run to try a repository. With the maintainer's own token the maintainer's own grants do not count (a change made under the engine's own login never does), so `engine once #N` refuses `not-granted` unless another account with admin rights granted the item.
  - When GitHub cannot say the permission, the loop takes nothing there on that pass and asks again on the next one; after 10 minutes of passes that could not read it, `engine status` prints `setup: the loop takes nothing in {owner/name}: the permission of the engine's own login there could not be read from GitHub since {HH:MM}. Check that the keychain's token can read the repository; the loop asks again on every pass.`
- **Red flags:**
  - A `planned` event in a repository where the token's login has admin rights.
  - The refusal line or event repeated every 30 seconds.
  - The `setup:` line still shown after a restart with a token without admin rights.
  - `engine once` refused by this rule.

### 4. Hand it one item from a checkout
- **URL:** `node plugin/bin/engine.js once #N` typed in another terminal, in a checkout
- **Action:** type it while the loop runs.
- **Should feel:** instant. One line, `handed to the running engine (since {HH:MM}) · it is next in {owner/name} · watch it with \`engine status\``, and exit 0.
- **Should understand:** the loop takes that item next, after the step that is running, with `mode: named` on its `planned` event. A named item obeys every admit gate except the card's `engine: on` switch; one that waits at admit (five questions open) says its `waiting` line once, not every 30 seconds. The checkout's repository is added to the engine's list even though the command only hands over, so the loop reads its card from the next cycle.
- **Red flags:** more than one line; the named item taken after a self-picked one; `mode: loop` on it.

### 5. Pause, resume, and see whether it is alive
- **URL:** `engine pause`, `engine resume`, `engine status`
- **Action:** pause it. The loop stays up, prints the pause once and admits nothing. Resume it and it goes on.
- **Should feel:** in control, without the loop having to be restarted.
- **Should understand:**
  - Every engine process (the loop and `engine once` alike) touches `liveness` in the engine's folder every 30 seconds from a thread of its own; it is not an event. `engine status` says `running since {HH:MM}, silent since {HH:MM}` when an engine holds the lock but has not touched it for two minutes, and `no engine is running on this machine, silent since {HH:MM}` once it is gone. If that thread cannot run, the process says once `the liveness timer runs on the main thread: a long step can look silent` and touches from its main thread.
  - The loop also says its word in `events.jsonl`: a `word` event with its version and the list of what it knows (`repo` and `item` null), at its first pass (even while busy, unless a word under a minute old with the same version and list is already there) and then at most once a minute when it has written nothing else; paused, idle and token-read waiting passes say it too. That is what the hub reads to tell an idle engine from a stopped one. `engine once` never writes one, and `engine report` keeps words out of its figures.
  - A fault of the setup pauses the engine as it does for `engine once`; the loop then waits on the pause. The engine's own pause comment that did not land is posted when the loop starts or first sees the pause, as `engine once` does at its start. If even that pause could not be written, the loop stops with `the loop stops: a fault of the setup could not be paused, so it would come back every cycle · see \`engine status\`` and a non-zero exit, instead of retrying the fault every 30 seconds.
- **Red flags:** a paused loop admitting an item; the pause printed every poll; a loop that exits on a pause it was told to wait on; more than one `word` event in a minute from a quiet loop, or a quiet loop that writes none for over a minute.

### 6. Let a new plugin version take over
- **URL:** the line `the installed plugin version changed ({old} → {new}): the loop exits at this step's end so the machine agent starts the new one`
- **Action:** update the plugin while a watched loop runs.
- **Should feel:** safe. The running step finishes and is recorded before the loop exits 0; the next engine goes on from the checkpoint.
- **Should understand:**
  - The version is read from the Claude Code installed-plugins list, at the end of every step and while the loop is idle or paused; a pause or an allowance wait does not hold the exit back.
  - An unreadable version prints `the installed plugin version cannot be read; the loop keeps running` once.
  - A loop typed by hand (and `engine once`) never exits for a new version.
- **Red flags:** an exit in the middle of a step; an `interrupted` event for the step that was running; a typed-by-hand loop exiting for a new version.

### 7. Stop it
- **URL:** Ctrl-C, a closed terminal, or `kill`
- **Action:** stop the loop.
- **Should feel:** the same as stopping `engine once`: at most the running step is lost.
- **Should understand:** a signal during a turn ends the worker (its tokens are counted), releases the lock, stops the liveness touch and exits 130 / 143 / 129 — the same codes as `engine once`; a signal during the loop's idle wait exits the same way.
- **Red flags:** the lock left behind after a Ctrl-C; the liveness file still being touched after the loop exited.

## Origin
- Created during the build of #6393 (run `2026-12-01T160412-record-6393`), which added `engine run`, the liveness file every engine touches, `engine status`'s "silent since", and `engine once`'s "not watched: no version exit".
- Updated during the build of #6455 (run `2026-12-02T063040-record-6455`), which added step 3: the loop takes nothing, and resumes nothing, in a repository where the keychain's fixed token belongs to a login with admin rights, and `engine status` names the way out.
- Updated during the build of #6395 (run `2026-12-02T063053-spec-6395`): step 2 says the loop asks the old merge check once when the period ends, and what it prints while waiting or failing. `files:` adds `plugin/bin/lib/engine/old-check.js`.
- Updated during the build of #6457 (run `2026-12-02T142023-spec-6457`): step 2 says the loop leaves a repository with no hub token, or whose token GitHub refused on the backlog read, out of its passes. `files:` adds `plugin/bin/lib/engine/identity.js`.
- Updated at wrap-up of #6458 (run `2026-12-03T041704-spec-6458`): step 1 says the loop tries a test command's read of the engine's token once at its start, and takes nothing while that read is not denied.
- Updated during the build of #6556 (run `2026-12-03T205320-spec-6556`): step 2 says the old merge check waits for an account, not the allowance, when `cc-router` is on the engine's `PATH`.
- Updated during the build of #6668 (run `2026-12-05T131143-spec-6668`): step 2 says a worker that cannot log in makes its item wait on the account with no try used, the loop admits nothing new meanwhile, and the item is tried again on the next cycle, then backing off to at most every 30 minutes.
- Updated during the build of #6812 (run `2026-12-07T184122-spec-6812`): step 2 says the loop counts a grant only as an admin's last change to the label and lists by size, so a non-admin's take-off does not drop an item. `files:` adds `plugin/bin/lib/engine/admin-labels.js`.
- Updated during the build of #6807 (run `2026-12-07T150709-spec-6807`): step 5 says the loop writes a `word` event (version and what it knows) at its first pass and at most once a minute when quiet, and `engine once` writes none. `files:` adds `plugin/bin/lib/engine/word.js`.
- Updated during the build of #6811 (run `2026-12-07T160942-spec-6811`): step 2 says the loop keeps each repository's Engine settings issue once per cycle. `files:` adds `plugin/bin/lib/engine/settings.js`.
- Updated during the build of #6816 (run `2026-12-08T064654-spec-6816`): step 2 says the loop lists `ready` issues, skips an item an admin set aside, takes `priority:high` first where priority first is on, and writes a `line` event per repository when its line changes. `files:` adds `plugin/bin/lib/engine/admit.js` and `plugin/bin/lib/engine/shapes.js`.
- Updated at wrap-up of #6814 (run `2026-12-08T124653-spec-6814`): step 2 says the loop writes each repository's stand-ins reading as a `measured` event at most once every 10 minutes, only when it changed, and prints a fault in it once without stopping.
- Updated at wrap-up of #6953 (run `2026-12-11T081515-spec-6953`): step 2 says the loop also writes each repository's count from the mark as a `counted` event in the same ten-minute pass, with its own fault lines, and prints a fault line again after a clean pass.
- Updated at wrap-up of #7026 (run `2026-12-12T194620-spec-7026`): step 2 says the loop takes parts of an order behind the `engine-takes-wider` setting line and leaves a part whose blocker is not merged. `files:` adds `plugin/bin/lib/engine/order.js`.
- Updated during the build of #7015 (run `2026-12-13T170928-spec-7015`): step 2 says an admin's `set-aside` on a held item is a stop that keeps `ready` where `engine-takes-wider` is on.
- Updated at wrap-up of #7015 (run `2026-12-13T170928-spec-7015`): step 2 says that behind the setting line the small and medium singles are asked of the door, and a medium one is taken once its route met its bar.
- Updated during the build of #7027 (run `2026-12-13T112405-spec-7027`): step 2 says the loop closes an order's parent behind the setting line, right after a land and once an hour, once only. `files:` adds `plugin/bin/lib/engine/order-close.js` and `plugin/bin/lib/engine/merge.js`.