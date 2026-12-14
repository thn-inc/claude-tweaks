---
files:
  - plugin/bin/engine.js
  - plugin/bin/lib/engine/run-item.js
  - plugin/bin/lib/engine/resume.js
  - plugin/bin/lib/engine/admit.js
  - plugin/bin/lib/engine/door.js
  - plugin/bin/lib/engine/order.js
  - plugin/bin/lib/engine/admin-labels.js
  - plugin/bin/lib/engine/allowance.js
  - plugin/bin/lib/engine/item-state.js
  - plugin/bin/lib/engine/lock.js
  - plugin/bin/lib/engine/review.js
  - plugin/bin/lib/engine/findings.js
  - plugin/bin/lib/engine/worker-material.js
  - plugin/bin/lib/engine/failing-output.js
  - plugin/bin/lib/engine/worker.js
  - plugin/bin/lib/engine/answers.js
  - plugin/engine/briefs/implement.md
  - plugin/engine/briefs/review.md
  - tests/bin-lib/engine/once.test.js
  - tests/bin-lib/engine/allowance.test.js
  - tests/bin-lib/engine/engine-signal.test.js
  - tests/bin-lib/engine/review.test.js
---

# Run One Named Item Through Build, Test and Review With `engine once`

**Persona:** the maintainer of a repository that has a project card on main, sitting at a terminal in a checkout of it on the machine the engine is set up on (macOS, with the engine's GitHub credential in the keychain).
**Goal:** take one small, ready, granted issue from Schedule to a passed Review without steering the work, and be able to close the lid at any moment and lose no more than the running step.
**Entry point:** `node plugin/bin/engine.js once #N`.
**Success state:** the last line of the item reads `review · read passed`, the branch `item/{N}-{run}` is on GitHub, `findings.json` in the item's folder holds the reviewer's readings and findings, the issue is claimed for a year, and the exit code is 0.

## Steps

### 1. Name the item and become the engine
- **URL:** `node plugin/bin/engine.js once #N` and its first line
- **Action:** type it in the checkout. With a fresh allowance file the first line is `no engine is running on this machine: this terminal is the engine until it exits · not watched: no version exit`. With no allowance file the run prints that it waits, naming the file and the account, and stays up until a fresh file appears or Ctrl-C (exit 130). With `cc-router` on the engine's `PATH` there is no allowance gate: the engine does not read `allowance.json`, and each Build and Review step runs on the account `cc-router engine account` picks for it (see `run-the-engine-across-accounts-with-cc-router-6556.md`).
- **Should feel:** plain about who does what. The terminal either is the engine or hands the item to the one that is.
- **Should understand:**
  - An engine that already runs takes the item: one line, `handed to the running engine (since {HH:MM}) · it is next in {owner/name} · ...`, and exit 0.
  - The running engine takes a named item even while it admits nothing new because a worker could not log in (`engine status`: `not admitting new items: a worker could not log in on account {account} ...`). The named item's worker meets the same login until that account is signed in again.
  - Without `cc-router` on the engine's `PATH`, with no fresh allowance file (missing, unreadable, no reserve, older than ten minutes, or for another account) the item waits like any loop item: one line `waiting (no-allowance): starting no worker: there is no allowance file at ~/.claude-tweaks/engine/allowance.json; the engine cannot see how much room account {name} has` (or the reason that applies), then the file is read again once a minute and the item goes on by itself when a fresh file with room above the reserve appears. There is no flag to run without it: `--unchecked` is an unknown argument (usage line, exit 2).
- **Red flags:**
  - More than one line when an engine already runs.
  - A refused command that left a claim, a checkpoint or a lock.
  - Without `cc-router`, with no allowance file: a claim, a checkpoint or a worker before a fresh file appears, the waiting line printed again every minute, the engine exiting by itself, or a `paused` event.

### 2. Read why an item was not admitted
- **URL:** the line `refused ({reason}): ...`
- **Action:** match the reason (`claimed`, `not-ready`, `not-granted`, `edit-left`, `blocked`, `part-not-merged`, `failing-base`, `given-back`, `not-small`, `set-aside`, `part-of-an-order`, `body-too-long`, `screen-path`, `conventions-too-long`; behind `engine-takes-wider` also `large`, `no-write-path` and `scored-file`), fix it on the issue, and name the item again.
- **Should feel:** specific. The line names the number or the path that decided it.
- **Should understand:**
  - The project card, the convention documents and the policy are read from main on GitHub, so an edit in the checkout changes nothing until it is merged.
  - The reasons come from one function, the door (`plugin/bin/lib/engine/door.js`), read in the order listed above: the first that matches decides. A foreign claim comes first, then an issue that is closed, not `ready` or not granted, then the engine's own `edit-left` label, then an open blocker. An item with two reasons is refused with the earlier one. A blocked item that is also set aside or a part of an order is refused `blocked`. Behind the `engine-takes-wider` setting line a blocker holds the item until it is merged, not just closed: the wait reads `{owner/name}#N waits for {refs}: a blocking issue is not merged` (`part-not-merged`), a part of an order goes on to its size instead of being refused `part-of-an-order` (only the parent of an order is), and size is read last, after the key-file paths and lengths: a screen path, a path no worker may write (`no-write-path`), a scored file of this release (`scored-file`), too long (small route only), then too large to plan (`large`, medium route only; `see-why-the-engine-left-an-item-to-a-session-7015.md`). The size label then gives the route: `size:high` is refused `large`, and `size:medium` is `not-small` until the release's medium route has met its bar.
  - `edit-left` reads `{owner/name}#N carries the engine's edit-left: an edit on GitHub is left for the maintainer, who closes the issue once it is made`. It counts only when the label's latest change was the engine's own `labeled`, so one a person puts on or puts back is no match, and it is read whatever the setting line `engine-takes-wider` now says (`leave-an-edit-for-the-maintainer-at-accept-7019.md`, step 3).
  - A part of an order that goes on to be built gets its order as material: the parent's title and body follow the part's own body under the heading `### The order this part belongs to`, cut to 4,000 characters (`plugin/engine/process.json`, `build.implement`) with a first line `[order: the last {n} characters are cut; the first 4000 follow]` when it is longer, and counted in the visit's size.
  - `failing-base` reads `{owner/name}#N carries the engine's failing-base marker: it is the session lane's whatever its size`. It is given to an issue whose body holds the engine's `<!-- engine-base-failed … -->` line as a whole line, whatever its size label.
  - `not-granted` reads `{owner/name}#N has no auto:build grant from an account with admin rights`: `auto:build` counts only as the last change an admin made to it, on or off, so a label a non-admin, a bot or a deleted account put on is refused, and a non-admin's take-off of an admin's grant is not (#6812).
- **Red flags:** a second `refused` event for the same item and reason; a claim on a refused item; an item admitted on an `auto:build` only a non-admin put on.

### 3. Watch Build and Test
- **URL:** the lines `admitted · claimed · branch ...`, `build · implement    worker started ...`, `build · commit       pushed ...`, `test · affected      passed ...`
- **Action:** watch or walk away. A failing test prints `→ back to build (trip N of 2)` and a fresh worker starts with the failing output, which leads with every failing test's block found in the whole output (node's spec reporter or TAP, each once), then the pass/fail totals, then as much of the output's end as fits.
- **Should feel:** unhurried. Every line is a move that is already on disk. A line the run of an item prints starts with `#{N}` and two spaces, which the lines quoted in these steps leave out.
- **Should understand:** a visit has two tries, an item has two trips back, and a third holds it (`third-trip-back`). A held item with a question has its answers read on every start, named or not, and starts no worker until an answer moves it: with none, it prints `held ({reason}): ...` and exits 1. The Build worker's brief opens with the limits of its working copy: Bash runs only the card's test command and `git status`, `git diff`, `git log`, `git show` and `git ls-files`, each alone in its call; it runs the test command in the form the brief shows, with its own test files added at the end; and the whole suite is not its to prove, since some tests fail inside its sandbox with or without its change and the Test step, which runs the command as the card gives it, is the judge. Its card says `done` once the item's own criteria are shown, and `partial` only for work left undone. A Build or Review worker that cannot log in (its account is signed out) uses no try: the run prints `waiting (setup): the worker could not log in on account {account}: ...` and exits 1 with the item at its checkpoint. Once that account is signed in again (`claude`, then `/login`), `engine once` goes on at the try it was on.
- **Red flags:**
  - A try used, or the item held, because a worker could not log in.
  - A Build that ends `partial` (`ceiling` or `card partial`) on a finished change, or a card that names a refused piped or chained command: the brief's Bash rules and the worker's allow list have drifted.
  - A change under a card `screens` path that reached Test.
  - A trip back whose failing output, in the item's `material.json`, holds no failing test although the test command printed one: the worker gets a passing tail and changes nothing.
  - A local path, a token or a person's name in `events.jsonl`.

### 4. Read what the reviewer found
- **URL:** the lines `review · read worker started ...` and `review · read passed`, the `finished` event of `review · read` in `events.jsonl`, and `items/{name}-{N}/findings.json` in the engine's folder
- **Action:** after Test passes, a read-only reviewer reads the whole diff. Read its three readings (does the change alter an instruction an agent follows, does it touch something sensitive, does it do what the issue asks and only that) and each finding's state. An inside finding you would not ship sends the item back to Build with the finding (`finding → back to build`). A defect outside the item becomes a new issue with no labels, its number in the finding's state (`filed #N`).
- **Should feel:** informed, not blocked. The readings say what to look at when the item is later asked about. They never hold the item.
- **Should understand:**
  - A diff over 60,000 characters, open findings over 4,000 characters, or more than five new outside defects in one pass hold the item instead of being cut or filed.
  - Two replies with no valid JSON hold it as `no-valid-card`. A reply counts as valid when it holds its object in a ```` ```json ```` or bare ```` ``` ```` fence (the last such fence when there are several), as the whole reply, or after a sentence of prose with the object starting its own line and running to the end of the reply. An unfenced reply with two objects, or with prose after the object, is still refused.
  - Before `review · read passed`, the reviewer's own line reads `review · read replied · {n} turns · {minutes}`: the reply was accepted and is being routed.
  - An item that passed Test under the previous release goes on into Review when it is named again. One that already passed Review prints `already passed Review; a later part goes on from here`.
- **Red flags:**
  - A `ready` or grant label on an issue the reviewer filed.
  - A local path, an `@` mention that notifies someone, or the same defect filed twice.
  - A reviewer that edited a file or ran a command.

### 5. Stop it and go on
- **URL:** Ctrl-C (exit 130), a closed terminal (129), a reboot; then `engine once` with no item
- **Action:** stop it in the middle of Build or Review. Type `engine once` again: it kills a worker that is still alive, counts its tokens once, restores the working copy and repeats only that step. A reviewer's reply that was already accepted is routed without starting a new reviewer.
- **Should feel:** boring. Going on is the same command as starting.
- **Should understand:** a restart uses no try and no trip. A second restart in the middle of the same step (or two silences in a row) stops the engine with one line naming the fault, and the engine pauses itself. Until `engine resume`, `engine once` prints the pause and exits 0 without touching anything (`pause-resume-and-read-the-engine-6388.md`, step 3).
- **Red flags:**
  - Two `planned` events, two claims or two commits for one item.
  - A worker started while an earlier one may still be alive.

## Origin
- Created during the build of #6384 (run `2026-11-30T184001-spec-6384`), which added the `engine once` command, the lock, the checkpoints and events, admit, the claim, the working copy, the Build and Test steps and the resume.
- Updated during the build of #6392 (run `2026-12-01T054207-spec-6392`), which removed `--unchecked`: a hand run with no fresh allowance file now waits like the loop and names the file and the account.
- Updated during the build of #6385 (run `2026-12-01T054203-spec-6385`), which added the Review step: the read-only reviewer, `findings.json` and the routing of each finding.
- Updated during the build of #6388 (run `2026-12-01T054210-spec-6388`), which made a fault of the setup pause the engine: the next `engine once` meets the pause instead of trying the step again.
- Updated during the build of #6386 (run `2026-12-01T054217-spec-6386`), which added the Merge station: a held item with a question has its answers read on every start of `engine once`, named or not.
- Updated during the build of #6483 (run `2026-12-02T213235-record-6483`): a Review reply that opens with prose and then gives its JSON object unfenced is accepted.
- Updated during the build of #6556 (run `2026-12-03T205320-spec-6556`): step 1 says there is no allowance gate when `cc-router` is on the engine's `PATH`, and each step's account is picked.
- Updated during the build of #6583 (run `2026-12-04T170235-spec-6583`): step 3 says what the Build worker's brief tells it about Bash, adding its test files to the test command, the Test step and `done` versus `partial`.
- Updated during the build of #6582 (run `2026-12-04T170409-spec-6582`): step 3 says the failing output a trip back hands the worker leads with the failing tests, then the totals, then the output's end, with a red flag for a failing output that holds no failing test.
- Updated at wrap-up of #6668 (run `2026-12-05T131143-spec-6668`): step 3 says a worker that cannot log in uses no try and the run waits on its account, and step 1 says a running engine in that login wait still takes a named item.
- Updated at wrap-up of #6812 (run `2026-12-07T184122-spec-6812`): step 2 says `not-granted` means no `auto:build` counted on by an admin's last change. `files:` adds `plugin/bin/lib/engine/admin-labels.js`.
- Updated during the build of #7012 (run `2026-12-12T140838-spec-7012`): step 2 lists the reasons in the door's reading order, adds `failing-base`, and says the earlier reason decides for an item with two.
- Updated during the build of #7005 (run `2026-12-12T145615-spec-7005`): step 3 says the Build worker's brief opens with the limits of its working copy — the Bash rule, the test command's form, and that the whole suite is not the worker's to prove.
- Updated during the build of #7026 (run `2026-12-12T194620-spec-7026`): step 2 adds `part-not-merged`, says a part of an order goes on to its size behind the `engine-takes-wider` setting line, and says a built part gets its order's body as material. `files:` adds `plugin/bin/lib/engine/order.js`.
- Updated at wrap-up of #7019 (run `2026-12-13T054459-spec-7019`): step 2 adds `edit-left`, the engine's own label on an accepted issue with an edit left for the maintainer, read after not granted and before an open blocker.
- Updated during the build of #7015 (run `2026-12-13T170928-spec-7015`): step 2 adds the refusal reasons `large`, `no-write-path` and `scored-file`, which the door gives behind `engine-takes-wider`.
- Updated at wrap-up of #7015 (run `2026-12-13T170928-spec-7015`): step 2 gives the order the setting line reads the key-file paths, lengths and size in, and the earlier note's step number is corrected.
