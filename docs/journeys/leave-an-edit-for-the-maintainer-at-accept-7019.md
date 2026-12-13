---
files:
  - plugin/bin/lib/engine/accept.js
  - plugin/bin/lib/engine/answers.js
  - plugin/bin/lib/engine/door.js
  - plugin/bin/lib/engine/admin-labels.js
  - plugin/bin/lib/engine/holds.js
  - plugin/bin/lib/engine/status.js
  - plugin/bin/lib/engine/checkpoint.js
  - plugin/bin/lib/engine/files.js
  - plugin/bin/lib/engine/shapes.js
  - plugin/bin/lib/issues/record-vocabulary.js
  - docs/engine-files.md
---

# Leave an Edit for the Maintainer at Accept

**Persona:** the maintainer who runs the factory engine on their Mac with the setting line `engine-takes-wider: on`, and who answers the engine's acceptance questions and reads `engine status`.
**Goal:** an edit on GitHub that no engine worker may make, and that no done-when line depends on, is listed at acceptance and left to the maintainer, instead of coming back as a question or stopping the item.
**Entry point:** an item admitted with the setting line on, whose builder's card carries `Needs: github {words}; done-when: no`, reaching Accept.
**Success state:** the issue is open, labelled `edit-left`, with no live claim on it; `engine status` lists it under "yours to do" until the maintainer makes the edit and closes the issue.

## Steps

### 1. Read the edit in the acceptance question
- **URL:** the acceptance question comment on the item's issue
- **Action:** open the question the engine posts after the item has merged. It carries, after the Review line, a "Left for you" line per edit.
- **Should feel:** like the engine being straight about what it could not do, with nothing to decide: the edit is named in the builder's words and the accept is the accept he already knows.
- **Should understand:**
  - The line reads `Left for you, which no worker may do: {words} (an edit on GitHub).` With several edits, identical words are collapsed into one and the line repeats once per edit; the line `No done-when line depends on it. After accept this issue stays open, labelled `edit-left`, until you close it.` follows once, after the last.
  - The lines appear only for an item admitted with the setting line on; turning the line off later does not change this item's question, and with the line absent the question is byte for byte what it was.
  - The edit's issue references (#N) are kept, but the words otherwise pass the same scrub as other model text, so mentions are neutralized.
  - There is no new answer word: the answer is `/answer accept`.
- **Red flags:**
  - A "Left for you" line on an item admitted with the line off.
  - An edit a done-when line depends on listed here (it should have been given back at Plan or Build).
  - The same words listed twice.

### 2. Accept and see the issue stay open
- **URL:** the issue, after `/answer accept` (or a stand-in's accept)
- **Action:** answer `/answer accept`. A stand-in accept ("Clean accepts") has the same effect; the engine's own act follows whoever gave the accept.
- **Should feel:** like an accept that finished the engine's side cleanly, with one plain sentence on what remains his.
- **Should understand:**
  - After the accept the engine, in order, puts its label `edit-left` on the issue, reopens it if the merge closed it, releases its claim, and posts one reply: `Carried out: /answer accept. One edit is left for you; this issue stays open until you close it.` (with `{N} edits are left for you` for several). Each step is recorded on the checkpoint's `editLeft` key, so a kill and a rerun continue from the step after the last one done.
  - The label always goes on first, so the issue is never open without it; a failed label add is tried again on the next pass.
  - The engine reopens only when the latest close was the merge's: an issue the maintainer closed by hand stays closed, and the release and reply still run.
  - The pull request body still begins `Closes #{n}.`, so the merge closes the issue first.
  - The accept's `decided` event carries `editsLeft`, the number of edits (0 for an accept with none), so the report counts them with Build-side questions.
- **Red flags:**
  - An open issue without `edit-left`, or one that still holds a live claim.
  - Two replies after a kill and rerun.
  - A reopened issue the maintainer had closed himself.

### 3. See that neither lane takes the issue again
- **URL:** the issue, and the engine's door verdict for it
- **Action:** let the engine's next passes run over the open, `ready`, granted issue.
- **Should feel:** like the issue being parked on purpose: it is open but nobody picks it up.
- **Should understand:**
  - The door's mark 3 gives the verdict `waits` with reason `edit-left`, before any lane's verdict and whatever the setting says now, because the label can only exist where the line was once on.
  - The label counts only when the latest `labeled` event for it was made by the engine's login and no `unlabeled` event came later; a label put on or put back by anyone else is no match, so no one parks an item by adding it by hand.
  - Mark 3 comes before an open blocker (mark 4); `edit-left` is also a refusal reason admission can record.
  - A window `change` or `take-out` after such an accept takes the engine's own label off and clears `editLeft`, so the item leaves the list.
- **Red flags:**
  - An engine lane building or accepting the issue again.
  - A hand-added `edit-left` waiting the issue.
  - Unreadable label events treated as "no match" instead of a failed read.

### 4. Find the edit under "yours to do" and close it
- **URL:** `engine status`, then the issue
- **Action:** run `engine status`, read the section, make the edit on GitHub, and close the issue.
- **Should feel:** like a short list of chores, labelled as not questions, that he can clear at his own pace.
- **Should understand:**
  - Per repository, `yours to do · none of these is a question` has the row `an edit left at Accept`: one line per open issue whose label counts, with the words and the age counted from the label event; with none, the row reads `none`. The section prints whatever the setting says.
  - The words come from the item's kept checkpoint (`editLeft.edits`); once the folder is removed they come from `edits-left.jsonl` in the engine's folder, then from the acceptance comment's "Left for you" line.
  - Closing the issue (or taking the label off) removes it from the list on the next `engine status`.
- **Red flags:**
  - An edit missing from the list after its folder was removed, so the words are lost.
  - A closed issue still listed.

## Not in this journey

- The `Needs: github` line and its `done-when` flag, and giving an item back when a done-when line depends on the edit.
- The report's count of edits left, and the failing-base row of "yours to do".

## Origin

Built by record #7019 (factory v7 slice 4, walk 1 after the acceptance comment, and walk 3a's door). The builder's `Needs:` line is in `name-a-need-on-the-builders-card-7016.md`; the acceptance question itself is in `answer-the-acceptance-question-6387.md`.
