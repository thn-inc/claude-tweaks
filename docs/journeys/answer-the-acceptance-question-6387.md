---
files:
  - plugin/bin/lib/engine/accept.js
  - plugin/bin/lib/engine/question.js
  - plugin/bin/lib/engine/take-out.js
  - plugin/bin/lib/engine/answers.js
  - plugin/bin/lib/engine/merge.js
  - plugin/bin/lib/engine/status.js
  - plugin/bin/lib/engine/admit.js
  - plugin/bin/lib/engine/end.js
  - plugin/bin/lib/engine/workspace.js
  - plugin/bin/lib/engine/checkpoint.js
  - plugin/bin/lib/engine/pulls.js
  - plugin/bin/engine.js
  - plugin/bin/lib/engine/stand-in.js
  - tests/bin-lib/engine/accept.test.js
  - tests/bin-lib/engine/accept-take-out.test.js
  - tests/bin-lib/engine/accept-keep-streams.test.js
  - tests/bin-lib/engine/accept-window.test.js
  - plugin/bin/lib/engine/run-item.js
  - plugin/bin/lib/engine/report.js
  - tests/bin-lib/engine/accept-medium.test.js
---

# Answer the Acceptance Question on a Merged Item

**Persona:** the maintainer of a repository the engine works in. An item the engine built has merged: its issue is closed and unclaimed, and the change is already on main. The maintainer reads the issue on GitHub from a phone or a browser, days later perhaps, away from the terminal.
**Goal:** give the item's last verdict — keep it, send it back with a note, or take it out — with one comment on the issue, and have the engine carry it out without touching a branch or the terminal.
**Entry point:** the engine's acceptance comment on the closed issue, and the `accept:pending` label beside it.
**Success state:** one reply on the issue saying what was done (`Accepted. #N is done.`, or that a change or a take-out was carried out); the label reads `accept:approved`, or the item is back at Build on a fresh branch, or a revert is merged and the issue is open again without `ready`; `engine status` no longer lists the item as waiting. An accepted item stays open to one change or a take-out for 7 days (step 6).

## Steps

### 1. Read the acceptance question
- **URL:** the closed issue. The engine's comment starts `Built by the engine and already on main: pull request #{n}, merged as {sha7}` with the diff link, then the route line, what changed, the worker's own open note and status (`Left open, in the worker's words: "…"` and `The worker's status: …`, each only when its card has that text), what was decided, the review's notes and outside defects, the guarded files touched, then four lines — `Needs reading: yes (…)` or `Needs reading: no (…)`, `The usual answer: accept.` or `No usual answer: {why}.`, `It came to you because {reason}.`, and `A note is at most 2,000 characters; a longer one is not carried out and the question stays open.` — and the three answers.
- **Action:** read it. When the reviewer read either of its first two readings as yes, that reading is the first line, marked `That is a model's reading and not a check.`
- **Should feel:** like a closing summary you can judge in a minute — the pull request, the merge commit and the diff are one click away, and nothing needs to be done today.
- **Should understand:**
  - The change is already on main; this question decides whether it stays.
  - On the medium route the route line reads `Medium route · {S} stations, {T} tasks, {trips}, {restarts} · {W} workers` (a `finding` trip reads `a finding`), followed by `  · {P} points` (`  · points not known` when the engine's weights cannot be read), then `The plan: 1 {title} · 2 {title} · …`, wrapped at 110 characters with each `·` kept beside the task number after it. A title redaction leaves nothing of reads `a text that cannot be shown`; with no readable plan the plan line is left out and the rest of the comment is unchanged. A small item's comment has none of these lines.
  - `Needs reading: no` appears only when review left no note, the reviewer's verdict is "nothing sensitive", no guarded file or screen path was touched (or you answered its merge yourself), the item was not changed after its merge, and no deputy answered a hold of it. Any fact the engine cannot read (a merge made by hand, a checkpoint from before this release, an unreadable history) marks it `Needs reading: yes` with that reason, and then there is no usual answer. The same facts reach the hub as the `question` block on the `held` event, so the board shows the same mark and answers.
  - When the stand-in "Clean accepts" is on and the question needs no reading, the engine accepts for you instead of asking (journey `let-the-stand-in-accept-a-clean-item-6813`). Otherwise `It came to you because …` names why no stand-in answered: it needs reading, the stand-in is off, the settings could not be read, you handed over a rule number this engine does not run, or the day's limit is used up.
  - Nothing is accepted by silence: the item waits as `accept:pending` for as long as it takes, and `engine status` lists it under waiting for you with its age.
  - The answer is carried out when the engine next runs on the machine, or within half a minute while it is up, also while a worker builds or tests another item (#6806), and it replies when it has. When several answers wait by then, the newest is carried out and each older one is told `A later /answer to this question replaced this one; this /answer was not carried out.`
  - The one exception to newest-wins: an `accept` or `change` whose reply (`Accepted. #N is done.` or `Carried out: /answer change.`) was posted before the engine was killed is carried out again on the next run, and a newer answer posted in between is told `This question was already answered; this /answer was not carried out.` If that re-run is refused, the refusal is posted as a second reply on the same answer, so the thread never ends on a reply saying it was carried out.
- **Red flags:**
  - A question on an issue whose merge did not happen.
  - A second acceptance question for the same merge.
  - A model's reading presented as a check.
  - A plan line, a task count or a points line on a small item's comment, or a wrapped plan line ending on a `·`.
  - A task title in the plan line shown unredacted, or with a live `@mention`.
  - `Needs reading: no` on an item merged by hand, or with a note left open.
  - An older `/answer` carried out ahead of a newer one that waited in the same read.
  - An answer whose re-run after a restart was refused, with `Accepted` or `Carried out` still its last reply.

### 2. Accept
- **URL:** the issue
- **Action:** the **maintainer**, with admin rights, comments `/answer accept` as the first line.
- **Should feel:** final. One line back, and the item is done.
- **Should understand:**
  - The engine sets `accept:approved`, removes `accept:pending`, replies once and records the verdict; the hub stops showing the item as waiting.
  - v6's own acceptance counts too: `accept:approved` put on by an admin is taken as `accept`; `accept:changes-requested` put on by an admin ends the item as it stands. A label put on before the question was posted, by a non-admin, or by the engine itself is never a verdict.
  - The item is not closed for good yet: for 7 days after the acceptance, whoever gave it (the maintainer or a stand-in), the item still takes a change or a take-out from an admin's comment (step 6). The `decided` event carries `openUntil` and `openTo`, which the hub draws as "open to you until …". The working copy is removed at once; the rest of the item's folder stays until the window closes.
  - When the folder is finally removed (the window closing with nothing carried out, or a changes-requested verdict), its Build workers' streams (`workers/build-*.out.jsonl` and their `.tally.jsonl`) are copied, byte for byte, to `kept-streams/{repository name}-{issue number}-{run}/` in the engine's folder (#6544). They stay there for reading Build steps later and never leave the machine. A copy that fails prints one terminal line, `the Build streams could not be kept (…); the item's folder is removed all the same`, naming the path to fix, and the item still ends.
- **Red flags:**
  - `accept:pending` left beside `accept:approved`.
  - A verdict taken from a non-admin's comment or label.
  - Two `Accepted` replies after a restart.
  - The item's folder gone with no `kept-streams/{repository name}-{issue number}-{run}/` beside it, though Build ran.
  - A failed copy that stops the item from ending, or that writes an event.

### 3. Send it back with a note
- **URL:** the issue
- **Action:** the **maintainer** comments `/answer change <note>` (the note at most 2,000 characters).
- **Should feel:** like reopening a ticket with one sentence of direction — the engine does the rest.
- **Should understand:**
  - The engine claims the item first, then opens the issue again, so no other lane can take it in between; then it starts a fresh branch `item/{N}-{run+1}` from main and builds with the note. Test, Review, Merge and Accept follow again, with the trip count back at zero.
  - A note over 2,000 characters gets one reply asking for a shorter one, and nothing else happens.
  - A note that is only the question's own description of an answer (copied from the question, backticks or not), or the `<note>` placeholder, is refused with `change needs a note` (`take-out needs a note` for a take-out), and the question stays open (#6575).
  - An item gets one change after its merge. Once it has had it, its next acceptance question offers only `/answer accept` and `/answer take-out <note>` and says `Changed once after its merge. A further change is a new item.`; a further `/answer change` from an admin gets one reply saying so, and nothing else happens.
  - If the item's `auto:build` grant was removed, or another run holds the issue, or the issue cannot be opened again, the engine replies once that the answer was not carried out and the question stays.
- **Red flags:**
  - The issue reopened before the claim was written.
  - A second branch number after a restart.
  - "Carried out" followed by a close for a removed grant.

### 4. Take it out
- **URL:** the issue, then the revert pull request it names
- **Action:** the **maintainer** comments `/answer take-out <note>`.
- **Should feel:** safe. The revert goes through its own pull request and CI run before anything lands, and nothing is forced.
- **Should understand:**
  - The engine opens a revert pull request from `revert/{N}-{run}` with the note in its body, waits for that pull request's own CI run, merges it, removes `ready` and `accept:pending` while the issue is still closed, opens the issue again, and replies once naming the revert pull request and its merge commit. The item returns to Shape.
  - Each step is recorded before the next starts, so a restart goes on from the step it reached and repeats none.
  - A pull request merged by hand as more than one commit is never partly reverted: the engine says it has no record of making the merge as one squash commit and asks again.
  - A revert pull request merged by hand — while the engine waits for its CI run, or after a red run left the second question — is read back, and the take-out goes on from the merge; an answer then waiting is not carried out. One merged at another commit than the engine's revert is a fault of the setup, never recorded as the take-out.
  - As at Accept, the item's Build streams are copied to `kept-streams/{repository name}-{issue number}-{run}/` before its folder is removed (#6544). Before the streams, the end keeps the item's handoff card there as `handoff-card.txt` and prints `kept the handoff card in …`; a take-out keeps no `work.patch`, since its working copy holds the revert, not the item's work. A keep that fails prints `the unpushed work could not be kept (…); the item's folder is kept, and the next run finishes the end`, and the folder stays until a later run keeps the card (#6898).
  - After those keeps, the take-out's end posts the worker's last card on the issue as the engine's own comment ending in `<!-- engine-card {repository name}#{number} -->`, neutralized as at a `stop`, and edits that comment in place when the issue already holds one (#6955). `pick-up-a-stopped-item-from-its-issue-6955.md` follows the next owner reading it.
- **Red flags:**
  - A revert merged before its own CI run is green.
  - `ready` still on the reopened issue.
  - A second revert pull request, merge or reopen after a restart.

### 5. Answer the second question when a take-out cannot land
- **URL:** the issue. The engine's second question starts `The merge of #N can no longer be taken out cleanly: …` (naming the merges that changed the same lines), or `The merge of #N cannot be taken out: main no longer carries this change, so a revert would change nothing.`, or says why the revert did not land (a red CI run, no run within ten minutes, GitHub refusing the merge, the revert pull request closed without a merge). Under that first line it says `Needs reading: yes (not the acceptance question)` and the 2,000-character note limit, then the two answers.
- **Action:** the **maintainer** answers `/answer change <note>` (have a build undo it) or `/answer accept` (leave it in).
- **Should feel:** informed — the engine says what stopped it and leaves the choice to you.
- **Should understand:**
  - An unclean revert, or one main no longer needs, changes nothing on GitHub but the question; a revert pull request that did not land is left open for reading until the answer, then closed with its branch.
  - Rate limits and transient errors are retried, not turned into a question.
- **Red flags:**
  - A question claiming a CI failure when no run happened.
  - An open revert pull request left behind after the answer.

### 6. Change or take out an accepted item within 7 days
- **URL:** the accepted, closed issue
- **Action:** an **admin** comments `/answer change <note>` (only while the item has not had its one change) or `/answer take-out <note>`, any time in the 7 days after the acceptance.
- **Should feel:** like a safety net, not a loophole — the verdict was final enough to ship, and still undoable for a week.
- **Should understand:**
  - A change takes `accept:approved` off, opens the issue again and sends the item back to Build on a fresh branch from main with the note, as in step 3; the change already on main stays. It is the item's one change after its merge.
  - A take-out takes `accept:approved` off and reverts the merge through its own pull request and CI run, exactly as in step 4, and the take-out comment gets no other reply than the revert's.
  - The engine reads the issue once a cycle while the window is open; nothing is posted and nothing changes when no answer is there.
  - An answer is on time when GitHub dated the comment strictly before the window's end. An answer dated at or after it gets one reply, `Change and Take out were open until {date}. A further change is a new item.`, and is not carried out; the first pass after the end then removes the item's folder.
  - The window treats a stand-in's acceptance exactly like the maintainer's own.
- **Red flags:**
  - A take-out in the window answered with "not carried out" while its revert goes ahead.
  - A second change carried out after the item's one change.
  - A late answer carried out, or one answered twice after a restart.
  - `engine status` listing an item in its window as working or waiting.

## Origin
- Created during the build of #6387 (run `2026-12-01T160402-record-6387`). That build added the Accept station: the acceptance question on the closed issue, the `accept`, `change` and `take-out` answers, v6's verdict labels, the second question for a take-out that cannot land, and the pending list in `engine status`.
- Updated during the build of #6544 (run `2026-12-03T165114-spec-6544`), which keeps the item's Build streams in `kept-streams/` when Accept or a take-out ends it (steps 2 and 4).
- Updated at wrap-up of #6575 (run `2026-12-04T170442-spec-6575`): step 3 says a note that is only the question's own description, or the `<note>` placeholder, is refused.
- Updated during the build of #6573 (run `2026-12-04T155231-spec-6573`): the newest of several waiting answers is carried out and each older one is told a later answer replaced it (step 1).
- Updated at wrap-up of #6573 (run `2026-12-04T155231-spec-6573`): step 1 names the one exception, an answer whose reply a kill cut off before its move, and the refusal reply its re-run can draw; `files:` names `accept-take-out.test.js`, where that build moved the take-out tests out of `accept.test.js`.
- Updated during the build of #6808 (run `2026-12-07T153958-spec-6808`): the acceptance question says whether it needs reading, its usual answer, why it came to you and the note limit (step 1); the second question says it needs reading and the note limit (step 5); `files:` names `question.js`.
- Updated during the build of #6810 (run `2026-12-07T160925-spec-6810`): an accept opens a 7-day window for one change or a take-out (step 6, step 2), and an item gets one change after its merge (step 3).
- Updated at wrap-up of #6806 (run `2026-12-07T150639-spec-6806`): step 1 says an answer is read every half minute while the engine is up, also while a worker runs.
- Updated during the build of #6813 (run `2026-12-08T064704-spec-6813`): step 1 says the stand-in may accept a question that needs no reading, and lists the reasons no stand-in answered.
- Updated at wrap-up of #6898 (run `2026-12-09T175429-spec-6898`): step 4 says a take-out's end keeps the item's handoff card beside its Build streams in `kept-streams/`, keeps no `work.patch`, and keeps the item's folder when that keep fails.
- Updated at wrap-up of #6954 (run `2026-12-11T080715-spec-6954`): step 1 lists the worker's open note and status lines after what changed; see `answer-a-held-question-from-the-workers-account-6954.md`.
- Updated at wrap-up of #6955 (run `2026-12-11T081512-spec-6955`): step 4 says a take-out's end posts the worker's card on the issue as the engine's one card comment, edited in place on a later end.
- Updated during the build of #7025 (run `2026-12-14T124116-spec-7025`): step 1 says the medium route's comment names its tasks and points and prints the plan it was built from; `files:` names `report.js` and `accept-medium.test.js`.
