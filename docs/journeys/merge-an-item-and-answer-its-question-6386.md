---
files:
  - plugin/bin/engine.js
  - plugin/bin/lib/engine/merge.js
  - plugin/bin/lib/engine/facts.js
  - plugin/bin/lib/engine/admin-labels.js
  - plugin/bin/lib/engine/holds.js
  - plugin/bin/lib/engine/question.js
  - plugin/bin/lib/engine/answers.js
  - plugin/bin/lib/engine/end.js
  - plugin/bin/lib/engine/workspace.js
  - plugin/bin/lib/engine/pulls.js
  - plugin/bin/lib/engine/failing-output.js
  - plugin/bin/lib/engine/run-item.js
  - plugin/bin/lib/engine/step-start.js
  - plugin/bin/lib/engine/checkpoint.js
  - tests/bin-lib/engine/merge.test.js
  - tests/bin-lib/engine/answers.test.js
  - tests/bin-lib/engine/merge-run-again.test.js
  - tests/bin-lib/engine/end.test.js
---

# Merge an Item on Six Facts and Answer Its Question on the Issue

**Persona:** the maintainer of a repository with a project card on main. An item the engine built has passed Test and Review on this machine. The maintainer reads the item's issue on GitHub from a phone or a browser, away from the terminal.
**Goal:** let the engine land the item as one squash merge when six facts hold. When one does not, answer the engine's one question on the issue and have it carried out, without touching the branch or the terminal.
**Entry point:** `node plugin/bin/engine.js once` (or `once #N`) with an item past `review · read`.
**Success state:** the item's line reads `merged as {sha7} (pull request #{n})`, then `accept               asked on https://{host}/{owner}/{repo}/issues/{n}`. The squash commit is on main, the item branch is deleted, the working copy is gone and the claim is released.

## Steps

### 1. Watch the pull request open and CI run
- **URL:** the lines `merge · open`, then a CI wait, then `merge · ci` with `finished`
- **Action:** watch or walk away. The engine opens one ready (never draft) pull request from `item/{N}-{run}`, titled from the issue, with `Closes #N.` in its body. It waits for the card's workflow run on that commit and checks again once a minute while it stays up.
- **Should feel:** hands-off. One pull request, one CI run per pass, and nothing pushed to the branch while the pull request is open.
- **Should understand:**
  - A red, cancelled or timed-out run closes the pull request and sends the item back to Build with the failing job's output, which leads with the failure blocks found anywhere in the job's log, then its totals, then the log's end: `ci-red → back to build`.
  - No run ten minutes after the pull request opened holds the item (`no-ci-run`). That hold, and a third trip back for red CI, also offer `/answer run-again` (step 3).
  - A workflow that starts on a push instead of a pull request is a fault of the setup, named once.
- **Red flags:**
  - A second pull request on the same pass.
  - A push while a pull request is open.
  - The engine exiting while the CI run is still pending.

### 2. Read the six facts
- **URL:** the facts table, six lines of the form `{fact}  yes|no   ({detail})`: granted to merge, CI green, no conflict with main, no guarded file, no screen path, no serious finding open
- **Action:** read it. All six `yes` lands the item as one squash merge, pinned to the head the facts were checked on.
- **Should feel:** checkable. Every `no` names the file, the run or the label that decided it.
- **Should understand:**
  - The card, the guarded globs and the screen globs are read from main as it is now. The guarded globs are the card's list plus the engine's own, fixed in code: the project card, `plugin/bin/engine.js`, `plugin/bin/lib/engine/**` and `plugin/engine/**`. A change to any of them is held `guarded-file` even when the card's list is edited or emptied, and the `no guarded file` detail ends `or the engine's own guarded files` (#6812).
  - `granted to merge` counts `auto:merge` only as the last change an account with admin rights made to it, on or off. A put-on by a non-admin, a bot or a deleted account is not counted; a non-admin's take-off is not counted either, and the detail ends `; taken off since by an account without admin rights, not counted`.
  - A conflict with main closes the pull request and starts Build again on a fresh branch from main (`conflict`).
  - A head that moved after the facts were read is never merged.
- **Red flags:**
  - A merge with any fact `no`.
  - A change to the engine's own code or the project card merged without the maintainer's `merge` answer.
  - `granted to merge` read from a label a non-admin put on, or failed because a non-admin took it off after an admin put it on.
  - A merge of a commit other than the one the facts saw.

### 3. Answer the question on the issue
- **URL:** the issue on GitHub. Its question comment starts `Held at Merge · {repo} #{N} · {title}`, lists what was found and what code checked, then the worker's own account (`What the worker left (its own words, not checked):` with its Did, Decided, Open and Status lines; see `answer-a-held-question-from-the-workers-account-6954.md`), then the rule for that kind of hold, `Needs reading: yes (…)` with the reason no stand-in may answer it (`a guarded file`, `a screen path`, or `not the acceptance question`), the line `A note is at most 2,000 characters; a longer one is not carried out and the question stays open.`, and the answers it takes.
- **Action:** the **maintainer**, with admin rights on the repository, posts a comment whose first line is `/answer merge`, `/answer change <note>` or `/answer stop`, or `/answer run-again` where the question offers it. The engine reads it the next time it runs on the machine, and every half minute while it stays up, also while a worker builds or tests another item (#6806).
- **Should feel:** like a short reply, not a procedure. One comment settles it, and the engine replies once saying what it did.
- **Should understand:**
  - `merge` lands the item. If main moved since CI ran, the engine first closes the pull request, brings the branch up to date and runs CI once more on a new pull request, without asking the same question again.
  - When that update merges main in, the item's base moves with it. The checkpoint's `base` and the working copy's `refs/engine/base` become the merge's second parent, the main the branch now holds, in the same move that records the merged commit. If a later trip back fails Test again, the engine compares the failure with that main and not with the older one. A failure the merged main shows too waits on the setup. A failure it does not show trips back.
  - `change <note>` closes the pull request and sends the item back to Build with the note, its trip count back at zero. A note that is only the question's own description of the answer, or the `<note>` placeholder, is refused with `change needs a note`, and the question stays open.
  - `stop` ends the item without a merge and removes `ready`.
  - `run-again` is offered only where the hold comes from a run and not from the change: a third trip back for failing tests or red CI (whose rule then reads `stop, unless the failures are not the change's own; then run again once their cause is gone.`), and `no-ci-run`. It starts no worker and counts no trip. At CI it closes the pull request, brings the branch up to date with main and opens a new pull request whose CI run is read; a red run of the same commit under the earlier pull request is never read as the new one's (#6809). At Test it brings the branch up to date with main and runs Test again on it; while a worker builds another item, it waits for Test behind that item (`answer-while-the-engine-builds-another-item-6806.md`, step 3). If the step fails again, the same kind of question comes back. When main conflicts with the branch, nothing runs: one reply says `answer change to have a build settle the conflict`, and the question stays open.
  - The hold's `held` event carries the same rule, answers, mark and note limit as a `question` block, so the hub can draw the answers without reading the comment. A note over 2,000 characters (counted in UTF-16 code units) draws one refusal reply and changes nothing.
  - An `/answer` from an account without admin rights draws one refusal reply and changes nothing. Two answers waiting in one read carry out the newer and tell the older `A later /answer to this question replaced this one; this /answer was not carried out.` An answer after the question was answered draws `This question was already answered; this /answer was not carried out.` The one exception to newest-wins: an answer whose `Carried out` reply was posted before the engine was killed is carried out again on the next run, and a newer answer posted in between is told it was already answered. If that re-run is refused, the refusal is posted as a second reply on the same answer.
- **Red flags:**
  - An answer from a non-admin carried out.
  - A hold's question that says `Needs reading: no`, or whose `/answer` lines differ from the answers its `held` event carries.
  - Two `Carried out` replies, or one carried out twice after a restart.
  - An older `/answer` carried out ahead of a newer one that waited in the same read.
  - An answer whose re-run after a restart was refused, with `Carried out` still its last reply.
  - A reply that names an account or mentions anyone.
  - A `run-again` that launches a worker, counts a trip or writes `sent-back`, or whose new pull request's CI is judged on the earlier pull request's red run.
  - After a `merge` answer brought the branch up to date, a later Test failure judged against the base the item had before the merge. For example, a failure main has since fixed is charged to the item, or the item waits on a red base that main no longer has.

### 4. Act by hand instead
- **URL:** the pull request or the issue on GitHub
- **Action:** the **maintainer** merges the pull request, closes it without merging, or closes the issue.
- **Should feel:** respected. The engine takes it as the matching answer and says so in one line, for example `The pull request was merged by hand: taken as /answer merge.`
- **Should understand:**
  - Only an admin's hand action counts. The engine's own closes, a bot's and a non-admin's are never taken as an answer.
  - A pull request closed or merged by someone else is a fault of the setup, and the engine names it.
- **Red flags:**
  - A non-admin's close read as `stop`.
  - The engine rebuilding after someone else closed its pull request.

### 5. See the item end
- **URL:** the line `merged as {sha7} (pull request #{n})`, or for an end without a merge a closing comment on the issue
- **Action:** read the issue. A merge goes on to Accept. Every end without a merge (`stop`, or `auto:build` taken off by an account with admin rights) first closes the pull request when there is one, then posts one closing comment: `The engine has stopped this item: {why}. Nothing was merged.`, then `Its branch {branch} is kept, at {sha7}.` (or `No commit of it was pushed.`; a `stop` on a medium item reads `Its branch {branch} was removed.` instead, and the engine deletes the branch, #7023), `Pull request #{n} is closed.` when there was one, and `If it is admitted again, it starts on a fresh branch from main.` The item's line reads `stopped: {why}; nothing was merged`.
- **Should feel:** final and tidy. After an end without a merge nothing of the item is left on the machine but what is kept for a person in `kept-streams/` (its Build streams, its unpushed work and its handoff card), and the branch is kept for a human to pick up (a medium item's branch is removed by a `stop`: it restarts from main, `follow-a-medium-item-task-by-task-7023.md` step 4). After a merge only the checkpoint stays, for Accept.
- **Should understand:**
  - A merge of a part of an order, behind the `engine-takes-wider` setting line, is followed by a look at its order (#7027). When every part is now merged, by either lane, the engine posts one closing comment on the order's parent, closes it as completed and prints `{owner/name}: order #{n} is closed: every part is merged` before the item goes on to Accept. A look that cannot read the order says so in one line and leaves the order open for the next look; the merge stands (`run-the-engine-loop-6393.md`, step 2).
  - A kill at any point in an end is finished by the next run, with one closing comment, one close and one claim release.
  - Before each step up to land the engine reads `auto:build` as the last change an admin made to it. A non-admin taking it off does not end the item: the terminal prints once `#N  auto:build was taken off by {login}, who has no admin rights: not counted` and the item goes on (#6812).
  - Before the item's folder is removed at an end without a merge, its Build workers' streams (`workers/build-*.out.jsonl` and their `.tally.jsonl`, and a medium item's task streams `workers/task-*` with the same endings, #7023) are copied to `kept-streams/{repository name}-{issue number}-{run}/` in the engine's folder, as at Accept (#6544). A copy that fails prints one terminal line, `the Build streams could not be kept (…); the item's folder is removed all the same`, writes no event, and the end goes on. Before the streams, the same end keeps the item's unpushed work (a binary diff from the last commit GitHub holds) as `work.patch` and its handoff card as `handoff-card.txt` in that folder (a take-out keeps the card only) and prints `kept … in …`; a keep that fails prints `the unpushed work could not be kept (…); the item's folder is kept, and the next run finishes the end`, and the folder stays until a later run keeps the work (#6898).
  - After those keeps and before the folder is removed, the end posts the worker's card on the issue as the engine's own comment (#6955): first line `The last card a worker handed on before this item was stopped (the worker's own words, not checked by the engine):`, then each line of the card, neutralized (no issue reference, closing keyword, mention, link, image, comment opener or code fence survives, a secret is redacted, and a path of this machine reads `~`, or `<engine folder>` inside the engine's folder), and last the marker `<!-- engine-card {repository name}#{number} -->`. An issue holds one such comment: a later stop edits it in place, and only when the edit is refused is a new one posted, with a line saying so. A folder with no card posts nothing, a superseded end posts nothing, and a card comment that cannot be read for or posted is said in one line naming the kept folder that holds the card; it never keeps the claim or the folder. `pick-up-a-stopped-item-from-its-issue-6955.md` follows the next owner reading it.
  - A pull request that fails to close, or a `ready` that fails to come off after `stop`, keeps the claim and the item's folder. The line says so (`…; the next run closes it again`), and the next run repeats the end from there.
  - An end repeated after its closing comment failed to post, which finds the issue claimed again by another run since, posts no comment and leaves `ready` and the new claim alone: `the closing comment is not posted: the issue has been claimed again since`.
  - An item admitted again after an end numbers its questions after the earlier admission's (`q3` after an earlier `q1` and `q2`), so every hold of the new admission posts its own question on the issue, and only answers posted after that question count for it (#6574). An `/answer` left under an earlier admission's question is never carried out for the new one.
- **Red flags:**
  - A hold of an item admitted again that posts no question, or whose marker line repeats a number an earlier admission's question already carries.
  - An answer to an earlier admission's question carried out at a new hold.
  - A second closing comment.
  - This end's claim still on the issue after the end.
  - `ready` removed, or a claim released, on an issue another run has claimed since.
  - A working copy left in the engine folder after a merge.
  - A failed copy of the Build streams that stops the end, or that writes an event.

## Origin
- Created during the build of #6386 (run `2026-12-01T054217-spec-6386`). That build added the Merge station (open, ci, facts, land, clean-up), the questions held items post on the issue, the `/answer` words, hand actions, "main moved" and the one end without a merge.
- Updated at wrap-up of #6544 (run `2026-12-03T165114-spec-6544`), which keeps an ended item's Build streams: step 5 says an end without a merge copies them to `kept-streams/` before the item's folder is removed.
- Updated during the build of #6575 (run `2026-12-04T170442-spec-6575`): the `change <note>` bullet says a note that is only the question's own description of the answer, or the `<note>` placeholder, is refused with `change needs a note`.
- Updated during the build of #6573 (run `2026-12-04T155231-spec-6573`): when several answers wait in one read the newest is carried out and each older one is told a later answer replaced it, except that an answer whose `Carried out` reply a kill cut off before its move is carried out again (step 3 Should understand and red flags).
- Updated at wrap-up of #6573 (run `2026-12-04T155231-spec-6573`): step 3 says a refused re-run of such an answer is posted as a second reply on it.
- Updated during the build of #6574 (run `2026-12-04T170547-spec-6574`), which seeds the question count at admission from the issue's engine markers: step 5 says an item admitted again asks new questions and never reads an earlier admission's answers for them.
- Updated during the build of #6582 (run `2026-12-04T170409-spec-6582`): step 1 says a red run's failing job output handed back to Build leads with the failure blocks found anywhere in its log.
- Updated during the build of #6806 (run `2026-12-07T150639-spec-6806`): step 3 says answers are read every half minute, also while a worker runs.
- Updated during the build of #6614 (run `2026-12-05T022645-record-6614`): step 3 says a `merge` answer's update also moves the item's base to the merged main, so later Test failures are compared with the main the item now contains.
- Updated during the build of #6812 (run `2026-12-07T184122-spec-6812`): step 2 says the engine's own code and the card are always guarded and `granted to merge` counts only an admin's last change; step 5 says only an admin's take-off of `auto:build` ends the item, and a non-admin's prints a not-counted line.
- Updated during the build of #6808 (run `2026-12-07T153958-spec-6808`): step 3 says a hold's question carries `Needs reading: yes (…)` and the note limit, and its `held` event carries the same as a `question` block.
- Updated during the build of #6809 (run `2026-12-07T210703-spec-6809`): steps 1 and 3 say a third trip back for red CI and `no-ci-run` offer `/answer run-again`, which runs CI again on a new pull request with no worker and no trip.
- Updated during the build of #6898 (run `2026-12-09T175429-spec-6898`): step 5 says an end without a merge keeps the item's unpushed work as `work.patch` and its handoff card beside the Build streams in `kept-streams/`, before the streams, and keeps the item's folder when that keep fails.
- Updated at wrap-up of #6954 (run `2026-12-11T080715-spec-6954`): step 3 says the hold's question carries the worker's own account between what code checked and the rule.
- Updated during the build of #6955 (run `2026-12-11T081512-spec-6955`): step 5 says an end without a merge posts the worker's card on the issue as one engine comment ending in `<!-- engine-card {repo}#{n} -->`, edited in place on a later stop.
- Updated at wrap-up of #7027 (run `2026-12-13T112405-spec-7027`), which made the engine close an order's parent: step 5 says the land of a part looks at its order and closes the parent once every part is merged.
