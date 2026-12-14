# Review read sized by code Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** On the medium route, size Review's read in tokens (whole, cut at file boundaries, or nothing when not even one file fits), turn each open review note into a plan task by code, read the notes' fix once on its own, and word the acceptance comment's Review line for it. The small route is unchanged.

**Architecture:** A new pure module `plugin/bin/lib/engine/review-size.js` holds the sizing (through `sizeVisit`), the whole-file cut, and the note's task. `run-item.js`'s `reviewPhase` and `routePhase` branch on `cp.route === 'medium'`; the note's tasks are built by #7023's task loop (`taskPhase`, `taskTrip`, `splitPath`) as any task. New checkpoint keys record the read and the fix; a new optional event field `left` names the files a cut read did not read. `tools/engine-replay-score/score-item.js` mirrors the medium review through the same module.

**Tech Stack:** Node 18+ CommonJS, `node --test`, the engine's `engine-world.js` / `run-item-harness.js` test world (real git, fake worker, fake test runner).

**Spec:** `.claude-tweaks/pipelines/2026-12-14T124118-spec-7024/work/7024-spec.md` (record #7024). Builds on #7023 (One task a visit: `task.js`, `checkpoint.tasksOf`, `taskPhase`, `taskTrip`, `taskHold`) merged into this branch from its local ref.

## Settled readings (record gaps; the record body is corrected to match)

Readings 1, 2 and 5 were asked at plan review and answered by the orchestrating session for the owner (hub item 1517); they are final.

1. **Several notes in one read — one read per fix** (asked; Reading A). Each open note becomes its own task (appended in finding order); each is one item trip with its own `sent-back` event (`reason: "finding"`, that task's `task`). The note tasks are built by #7023's loop, each with its own Test. Once every note task is built and tested, Review reads **each note task's own change once, on its own**, in note order: the diff from the commit the note's task began at to the commit after its Test passed, limited to that task's files (#7023's `taskChanged`, `kept` included), so a merge from main between them stays out except where main touched the same files. A note task `splitTask` split is one fix: its range runs from the first split task's start to the last one's tested commit. `fixReads` (1) bounds the reads of each fix; the checkpoint keeps each fix's commit range (`reviewFix.notes[i]` `{ from, to, files }`).
2. **Several notes, too few trips left — all or nothing** (asked; Reading B). When the item's trips plus the open notes would pass `limits.medium.tripsPerItem`, no note makes a task and the item is held at Review with today's `third-trip-back` hold, cause `finding` (offers change and stop).
3. **A note's task must carry its note.** When a note task becomes current, its first visit's material is the item's material plus `finding` = that note (`findings.findingMaterial` over that one finding); #7023 otherwise resets material to `baseMaterial`.
4. **What happens after a fix read.** The fix read is sent that note alone as its finding (`openIds` = that note's id). Findings still open after it (the note again, or a new inside note it found) are set to state `listed` (left as is — the state `accept.js` already counts); no task is made again. After the last fix read the item is `reviewed`.
5. **No plan-length check for a note's task** (asked; Reading A). A note's task is bounded by sizing and `splitTask` like any task; no new hold. A plan grown past `limits.medium.plan` surfaces through the existing material check of the next read that sends it (Task 4's refusal), which is rare at about 300 characters a task.
6. **Lifetime of the read records.** They are kept across a note task's own trips (`taskTrip`, including a `tests-failed` trip `tripBack` hands to it); cleared (so the changed change is read again, sized again) by a `change` answer's trip (`resetTrips`), a trip to a fresh branch, and `tripBack`'s small path only — after its medium hand-off to `taskTrip` (run-item.js `if (cp.route === 'medium' && TASK_TRIP_REASONS.includes(reason)) return taskTrip(...)`), never above it.
7. **No read at all.** When the fixed material alone leaves no room for the first file, no worker launches: `reviewLeft` = every file, `reviewed: true`, and no reply is merged; `findings.json` is written with nothing open (the doc as it is, any finding still open from an earlier read set `listed` in the same write, else an empty valid doc), so Merge's facts step reads "no serious finding open".

## Global Constraints

- Every new branch is guarded by `cp.route === 'medium'`; a small item's Review, its `diff-too-large` hold and `findings-over-limit` hold are unchanged, and `tests/bin-lib/engine/review.test.js` and `tests/bin-lib/engine/run-item.test.js` keep their expected values (no edit to an existing assertion).
- `plugin/engine/process.json` and every brief stay byte-identical (the plan is checked against `limits.medium.plan`, not a `review.read` material limit), so no scoring stamp is staled.
- The figures: `review.read` `context` 80,000 → `may` 40,000 at `sendShare` 0.5; `fit.charsPerToken` 3; `limits.medium` `reviewReads` 1, `fixReads` 1, `tripsPerItem` 6, `plan` 16,000. Read them from `proc`; never re-type them in code.
- The characters-per-token ratio is `sizeVisit`'s alone: no code outside `visit-size.js`/`shapes.tokensFor` divides by `charsPerToken`.
- A note's task title: the note's first sentence, at most 120 characters (`shapes.PLAN_TITLE_MAX`).
- Quoted from `.claude/skills/engine-crash-and-signal-tests/SKILL.md`: "A new move goes through `mv`, never a checkpoint write followed by its own event append." · "When a new field joins the checkpoint, write its lifetime in its comment: which moves reset it, which keep it, and which count it. Then list every move that changes the visit or the branch (`hold` in `item-state.js`, Accept's question in `accept.js`, `askAgain` in `take-out.js`, `tripBack` with and without a fresh branch) and mark each against the field, and pin each move that resets or keeps it." · "For any key where empty is itself an answer, a read that throws faults the step; it never writes the empty value."
- Quoted from `.claude/skills/versioned-contract-release-fixture/SKILL.md`: "add a new field, under a name the shape's map does not already hold" (`left` is not in `FIELD_TYPES.event`) · "`tests/bin-lib/engine/engine-files-doc.test.js` pins `docs/engine-files.md`'s tables and lines to the same exports, so a shape change updates the doc in the same commit." · "Its `tableRows` reads every `|` line under `## Event kinds` as a kind row, not only the first table's, so a new field's or object's keys there go in a bullet list, never a table". Never edit `tests/fixtures/engine/release-1/` or the `*_1` literals.
- Quoted from `.claude/skills/engine-replay-harness/SKILL.md`: "A change to the order (a new trip reason, a new phase between Build and Test, a different round-trip limit) is made in the matching mirror in the same change." · "A decision the harness must take as the engine does ... goes into a shared engine module that both call." (`review-size.js` is that module.) `PARITY` records `judge-try.js` calls only; this change adds none, so it gains no case.
- Guarded paths: `plugin/bin/lib/engine/**` stops at Merge for the maintainer.

## Review Focus

1. A diff whose files include a deleted, binary or C-quoted path: `splitDiff` names each piece by its real path and never drops or merges a piece (test in Task 1).
2. A crash between writing the note tasks into `plan.json` and the moves that send them back: the restart appends nothing twice and spends each trip once (test in Task 6).
3. A note task that fails its Test: it trips like any task, keeps its `reviewFix` entry, and its fix read still reads from the commit the task began at (test in Task 7).
4. A change answer after a hold at Review: the change is read again, sized again, with fresh read counts (test in Task 7).
5. A note whose `where` holds a path outside the repository (`../x`, absolute): it is not a task file (test in Task 1).

---

### Task 1: The pure sizing, cut and note-task module

**Role:** integration

**Files:**
- Create: `plugin/bin/lib/engine/review-size.js`
- Test: `tests/bin-lib/engine/review-size.test.js`

**Interfaces:**
- Consumes: `sizeVisit({ proc, route, step, parts })` (`visit-size.js`); `findings.newSidePath` (export it if not exported); `shapes.PLAN_TITLE_MAX`; `fs` for existence.
- Produces:
  - `sizeReviewRead({ proc, diff, fixed })` → `{ diff, total, may, verdict, room }` where `diff` is the diff part's tokens, `total` all parts' tokens, `may` from `sizeVisit`, `verdict` `'whole'` | `'cut'`, and `room(chars) → boolean`: whether a diff of that many characters fits beside `fixed` (by calling `sizeVisit`). `diff` is a string or a number of characters; `fixed` is `[{ kind, chars }]` with kinds `brief`, `card`, `plan`, `finding`. Sizes on `route: 'medium'`, `step: 'review.read'`.
  - `splitDiff(text)` → `[{ path, text }]`, one piece per `diff --git ` header, in the diff's order, pieces concatenating back to `text` exactly. `path`: the `+++ b/` path via `newSidePath`, else (a deletion) the `--- a/` path, else the header's `b/` side.
  - `cutPieces(pieces, room)` → `{ kept: string, left: [path] }`: whole pieces in order while `room(keptChars + piece.text.length)`; from the first piece that does not fit, every later piece is left too (no skipping ahead).
  - `cutDiff(diff, room)` = `cutPieces(splitDiff(diff), room)`.
  - `noteTask(finding, plan, { workDir, built = [], fileExists })` → a plan task `{ n, title, files, doneWhen: [], tests: [], after, needs: [] }`; `fileExists(rel)` defaults to an `fs.statSync` file check under `workDir`.

- [ ] **Step 1: Write the failing tests** in `tests/bin-lib/engine/review-size.test.js` (proc = `shapes.loadProcess()`):
  - `AC1.1: 60,000 diff characters and 42,000 fixed are 20,000 + 14,000 = 34,000 tokens, whole under may 40,000`: `sizeReviewRead({ proc, diff: 60000, fixed: [{ kind: 'brief', chars: 3000 }, { kind: 'card', chars: 3000 }, { kind: 'plan', chars: 30000 }, { kind: 'finding', chars: 6000 }] })` deep-equals `{ diff: 20000, total: 34000, may: 40000, verdict: 'whole' }` on those keys.
  - `a read over may is cut`: diff 90,000 with the same fixed → `verdict: 'cut'`; `room(78000)` true, `room(78003)` false.
  - `AC6.1/AC6.2: cutDiff keeps whole files in order until the next would not fit`: three file pieces of 30, 40, 20 characters and `room = (c) => c <= 75` → `kept` is exactly the first piece's text, `left` names files 2 and 3 (the third would fit alone but is not sent: no skipping); no piece appears partly.
  - `splitDiff round-trips and names deleted, binary and quoted paths`: a diff with an edit of `src/a.js`, a deletion of `src/gone.js` (`+++ /dev/null`), a binary `img/x.png` (no `+++` line) and `"b/sp\303\251c.js"` → paths `['src/a.js', 'src/gone.js', 'img/x.png', 'spéc.js']` and `pieces.map(p => p.text).join('') === text`.
  - `AC3.1: a note naming src/a.js:12 and a missing file, with src/b.js in its text`: finding `{ where: 'src/a.js:12', text: 'Guard the empty case. See `src/b.js` and `src/missing.js`.' }`, a plan of 3 tasks with tasks 1 and 2 built (`built: [1, 2]` passed as `{ built }` in the third argument), `fileExists` true for `src/a.js`, `src/b.js` → `{ n: 4, title: 'Guard the empty case.', files: ['src/a.js', 'src/b.js'], doneWhen: [], tests: [], after: [1, 2], needs: [] }`.
  - `AC3.2: a note naming no existing file gets the last task's files`: `files` equals `plan.tasks[plan.tasks.length - 1].files`.
  - `a where outside the repository is never a task file`: `../x.js`, `/etc/passwd` with `fileExists` returning true → not in `files`.
  - `a title is the first sentence, at most 120 characters`: a 300-character sentence → title length 120; `noteTask(...)` validates with `shapes.validatePlan({ v: 1, tasks: [...plan.tasks, task] }, { doneWhenCount: 5 })` → ok.

- [ ] **Step 2: Run** `node --test tests/bin-lib/engine/review-size.test.js` — Expected: FAIL, cannot find module `review-size`.

- [ ] **Step 3: Implement** `review-size.js` with the interfaces above. `noteTask`'s third argument is `{ workDir, built = [], fileExists }`: `after` = `built` sorted (every built task). `files`: the `where` path (a trailing `:N` or `:N-M` dropped, as `door.js` `keyFilesOf` drops it), then each backticked path in `text` (same suffix rule), in that order, de-duplicated, kept only when repository-relative (`shapes`'s repo-relative test that `validatePlan` uses) and existing. First sentence: text up to and including the first `. `/`.\n`/end, trimmed, cut to 120.

- [ ] **Step 4: Run** the test file — Expected: PASS.

- [ ] **Step 5: Commit** `git add plugin/bin/lib/engine/review-size.js tests/bin-lib/engine/review-size.test.js` (plus `findings.js` if its export changed) — `Add review-size — a review read sized by sizeVisit, cut at whole files, and a note made a task (#7024)`.

### Task 2: The event field `left` and the checkpoint's review keys

**Role:** integration

**Files:**
- Modify: `plugin/bin/lib/engine/shapes.js` (`FIELD_TYPES.event`, `validateEvent`)
- Modify: `plugin/bin/lib/engine/checkpoint.js` (the additive-key validators beside `tasks`, line ~113, and the header comment at line ~17-21)
- Modify: `docs/engine-files.md` (`## The medium route's events` and the checkpoint additive-key paragraph ~line 377)
- Test: `tests/bin-lib/engine/shapes.test.js`
- Test: `tests/bin-lib/engine/checkpoint.test.js`

**Interfaces:**
- Produces: event field `left: string[]`, allowed only on a `finished` event at `review.read`. Checkpoint additive keys, each optional:
  - `reviewLeft: string[]` — the change's files the read did not read (present only after a cut or a no-room read).
  - `reviewFiles: integer >= 0` — the change's file count at the change read.
  - `reviewReads: { change: integer >= 0, fix: integer >= 0 }` — reads routed for the change and for its fix.
  - `reviewFix: { base: string, notes: [{ id: string, n: integer >= 1, last?: integer >= n, start?: string, from?: string, to?: string, files?: string[], card?: string, reads?: integer >= 0 }], sent: integer >= 0 }` — the commit Review read; each note's finding id, its task number (`last`: the last task a split made of it, when split), `start` (the commit its task began at, written when it first becomes current), once built and tested its commit range `from`..`to`, its files and the card its build left (`card`, null-free text), and how many times its fix was read; and how many of the notes' trips are taken (`sent <= notes.length`). `from`, `to`, `files` and `card` come together or not at all.
  - `reviewReads.fix` counts the fix reads done, all notes together; each note's own `reads` is bounded by `limits.medium.fixReads`.
  Each key's comment states its lifetime per Settled reading 6.

- [ ] **Step 1: Write the failing tests**: in `shapes.test.js` — `AC5.1: a cut read's finished event at review.read carries left and validates` (an event like the example `finished` review event plus `left: ['src/b.js']` → ok), `AC5.2: validateEvent fails left: "x"` (error names `left`), `left: [3]` fails, `left on a started event` fails. In `checkpoint.test.js` — each new key accepted in its shape and refused when wrong (`reviewFix.sent` over `notes.length`, a note with `from` but no `to`, a note's `last` under its `n`, `reviewReads.change` negative, `reviewLeft: 'x'`); a checkpoint without them still validates.
- [ ] **Step 2: Run** `node --test tests/bin-lib/engine/shapes.test.js tests/bin-lib/engine/checkpoint.test.js` — Expected: the new cases FAIL.
- [ ] **Step 3: Implement**: `left: ['array']` in `FIELD_TYPES.event` under a `// the medium route's review read (#7024)` comment; in `validateEvent`, beside the `task` check: elements must be strings, and the event must be `finished` at `review`/`read`. The four checkpoint validators beside `tasks`. Document the field (bullet list, never a table) and the keys in `docs/engine-files.md`.
- [ ] **Step 4: Run** the two files plus `node --test tests/bin-lib/engine/engine-files-doc.test.js tests/bin-lib/engine/release-compat.test.js` — Expected: PASS.
- [ ] **Step 5: Commit** — `Add the review read's left field and the checkpoint's review keys (#7024)`.

### Task 3: One file's diff in the working copy

**Role:** integration

**Files:**
- Modify: `plugin/bin/lib/engine/workspace.js` (beside `diffText`)
- Test: `tests/bin-lib/engine/workspace.test.js`

**Interfaces:**
- Consumes: the existing `changedFiles({ exec, github, workDir, base, tree })` (diff-tree accepts a commit as `tree`) for the file list.
- Produces: `fileDiff({ exec, github, workDir, base, commit, path })` → string: `diffText`'s flags with `-- <path>`; throws `WorkspaceError('too-large')` on `ENOBUFS`, `git-failed` otherwise, and refuses a `path` that is empty or starts with `-`.
- [ ] **Step 1: Write the failing tests**: in a repo with two changed files, `fileDiff` for each equals that file's piece of `diffText` (by `splitDiff` from Task 1); `changedFiles({ base, tree: commit })` lists both; an exec returning `{ error: 'ENOBUFS' }` throws `too-large`; `path: '-x'` throws.
- [ ] **Step 2: Run** `node --test tests/bin-lib/engine/workspace.test.js` — Expected: new cases FAIL.
- [ ] **Step 3: Implement** `fileDiff` and export it.
- [ ] **Step 4: Run** — Expected: PASS.
- [ ] **Step 5: Commit** — `Read one file's diff in the working copy (#7024)`.

### Task 4: Review's input on the medium route

**Role:** integration

**Files:**
- Modify: `plugin/bin/lib/engine/review.js` (`reviewInput`, `runReview`)
- Test: `tests/bin-lib/engine/review.test.js` (new cases only)

**Interfaces:**
- Produces: `reviewInput({ proc, brief, card, material, route })` and `runReview({ ctx, try, material, openIds, signal, route })`; `route` defaults to `'small'` (today's behavior, byte for byte). On `'medium'`: the `diff` kind is not checked against `material.diff` (the caller sized it), a `plan` kind is checked against `proc.limits.medium.plan`, and the sections go in the order diff, plan, finding, earlier-try. `reviewInput` also returns `sizes` with the `plan` kind's size, so the caller can size the fixed parts from it.
- [ ] **Step 1: Write the failing tests**: `a medium read is handed a diff of 60,001 characters` (no refusal; the text holds it); `a medium read carries the plan as material after the diff`; `a medium plan over limits.medium.plan is refused`; `a small read of 60,001 is still refused` (new case; existing ones untouched).
- [ ] **Step 2: Run** `node --test tests/bin-lib/engine/review.test.js` — Expected: new cases FAIL.
- [ ] **Step 3: Implement**: limits for `checkLimits`/`materialSections` on medium = `{ ...step.material, diff: Infinity, plan: proc.limits.medium.plan }` (or equivalent); nothing changes when `route` is not `'medium'`.
- [ ] **Step 4: Run** — Expected: PASS, every existing case unchanged.
- [ ] **Step 5: Commit** — `Hand a medium review read the plan, its diff sized by the caller (#7024)`.

### Task 5: The medium route's sized change read

**Role:** judgment
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/run-item.js` (`reviewPhase` ~line 1230; `afterWorker` ~line 613 for `left`)
- Test: `tests/bin-lib/engine/run-item-review-medium.test.js` (new, in place of the record's `run-item-plan.test.js`, whose harness stops at Plan; its own `mediumAtReview` helper built like `run-item-task.test.js`'s `mediumAtCheck`, on `engine-world.js` and `run-item-harness.js`)

**Interfaces:**
- Consumes: Task 1 (`sizeReviewRead`, `splitDiff`, `cutPieces`), Task 2 keys, Task 3 `fileDiff`/`changedFiles`, Task 4 `runReview({ route })`; `writtenPlan(s)`, `readText` of `plan.json`.
- Produces: `mediumRead(s, cp, { base, commit, card, finding })` → `{ material, left, files }` | `{ none: true, left, files }` (used again by Task 7's fix read). `afterWorker(..., { left })` puts `left` on the `finished` event when non-empty.

Behavior on `cp.route === 'medium'` (a change read: `reviewReads.change < limits.medium.reviewReads`): read `diffText(base, commit)`; on `too-large`, pieces = `changedFiles` then `fileDiff` per file (a file whose own diff is `too-large` does not fit). Fixed parts: brief (the review brief filled), card (`cp.startCard` or the `#{n} {title}` slot), plan (the bytes of `plan.json`), finding (open findings' material). Whole → `material.diff` the whole text. Cut → `kept`, `reviewLeft` = `left` written with the worker's start (in `startWorker`'s `extra`), `left` on the `finished` event. No room for the first file → no launch: `findings.json` written with nothing open (Settled reading 7), then one `put` of `{ reviewLeft: every file, reviewFiles, reviewReads: { change: 1, fix: 0 }, reviewed: true }` and a said line. `reviewFiles` is written at the read. No `diff-too-large` hold on this route.

- [ ] **Step 1: Write the failing tests**:
  - `AC7.1: a medium diff over 60,000 characters that fits in tokens is read whole`: one review launch, its input holds the whole diff, no `held` event, no `left` on the `finished` event.
  - `AC8.1: a medium diff that does not fit is read cut`: one launch whose diff material is the kept files only; `cp.reviewLeft` names the rest; the `finished` event at `review.read` carries that `left` and every event validates.
  - `AC4.1: a first file that alone does not fit launches no review`: no launch, `reviewLeft` = every file, `reviewed: true`.
  - `a diff git cannot hand back in one piece is read file by file`: an exec seam returning `ENOBUFS` for the whole `git diff` → a launch over the per-file pieces.
  - `AC11.1: a small item of 60,001 diff characters is still held diff-too-large`.
- [ ] **Step 2: Run** `node --test tests/bin-lib/engine/run-item-review-medium.test.js` — Expected: FAIL.
- [ ] **Step 3: Implement** the medium branch in `reviewPhase` and `left` in `afterWorker`. Size the fixed parts from `reviewInput`'s `sizes` (Task 4) with an empty diff, so the sizing counts the bytes actually sent.
- [ ] **Step 4: Run** the new file and `node --test tests/bin-lib/engine/run-item.test.js tests/bin-lib/engine/run-item-task.test.js` — Expected: PASS.
- [ ] **Step 5: Commit** — `Size the medium route's review read in tokens and cut it at whole files (#7024)`.

### Task 6: A note made a task, a trip of the item

**Role:** judgment
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/run-item.js` (`routePhase` ~line 1307; `taskPhase` ~line 759 where a task becomes current; a new `noteTrips(s, cp, doc)`)
- Modify: `plugin/bin/lib/engine/holds.js` (`testHoldFound`: no ` · done-when line` part when the task has none)
- Test: `tests/bin-lib/engine/run-item-review-medium.test.js`, `tests/bin-lib/engine/holds-task.test.js`

**Interfaces:**
- Consumes: `noteTask` (Task 1), `reviewFix`/`reviewReads` (Task 2), `checkpoint.tasksOf`, `planMod.writePlan`, `writtenPlan`, `hold`.
- Produces: on medium with open notes after a change read: `plan.json` gains one task per open note; one `sent-back` event per note task (`{ kind: 'sent-back', station: 'review', step: 'read', to: 'build', reason: 'finding', task: { n, of } }`); `tasks.itemTrips` +1 per note, the new task's `trips` 0; the last move sets `tasks.current` = the first note task, `last: { ...TASK, try: 0 }`, `reviewReads.change: 1`; `reviewFix` = `{ base: cp.commit, notes, sent }`.

Order, for a restart at any point: (1) `put` `reviewFix` with `sent: 0` (task numbers = plan length + 1 …); (2) write `plan.json` only if it does not already end with those tasks (plan length = first note n − 1 → append; = last note n → skip); (3) one `mv` per note from `sent`, each bumping `itemTrips` and `sent`, the last one also moving `last`/`current`. `routePhase` on resume with `reviewFix.sent < notes.length` continues at (2). Before (1): when `itemTrips + open notes > tripsPerItem` (all or nothing, Settled reading 2), hold: `hold(s, { reason: 'third-trip-back', where: READ, cause: 'finding', found, checked })` (today's offers for `finding`: change and stop). When a note task becomes current in `taskPhase`, its material is `{ ...baseMaterial(s), finding: [that note's findingMaterial entry] }` and its note gains `start` (the commit it begins at — the first split task's — kept on the note, since #7023 re-anchors `tasks.from` on a merge from main); when it (or the last task a split made of it) passes its Test, its note gains `from` (= its `start`), `to` (the tested commit), `files` (`taskChanged`) and `card` (`checkpoint.readCard` then). No plan-length check (Settled reading 5). When `splitPath` splits a note task, the note's `n`/`last` and every later note's numbers follow `checkpoint.renumberAfterSplit`'s renumbering, in the same move.

- [ ] **Step 1: Write the failing tests**:
  - `AC9.1/AC9.2/AC9.3: a reply with one open note naming two existing files`: `plan.json` gains one task with those two files; the next launch is `build.task` named for that task; exactly one `sent-back` with `reason: "finding"` and `task: { n: 6, of: 6 }` (for a 5-task plan); the task visit's input holds the note's text.
  - `AC2.1: a note on an item already at 6 trips`: no task, `plan.json` unchanged, a `held` event with `reason: 'third-trip-back'` at `review.read`.
  - `two notes are two tasks and two trips`: plan +2, two `sent-back` events, `itemTrips` +2; the second note task's first visit holds the second note.
  - `a kill after plan.json is written and before the sent-back moves`: `secondEngine` over the folder → plan +1 once, one `sent-back`, `itemTrips` +1 once.
  - `AC2.2: two notes with one trip left`: no task for either, the item held `third-trip-back` (all or nothing).
  - `a note task's tested commit records its fix range`: after the note task's Test passes, its `reviewFix` note has `from`, `to` and its files.
  - In `holds-task.test.js`: `a task with no done-when line has no done-when part`.
- [ ] **Step 2: Run** both files — Expected: new cases FAIL.
- [ ] **Step 3: Implement** `noteTrips` and the `routePhase` medium branch (the small branch's `tripBack` call untouched), the material on a note task becoming current, and the `testHoldFound` guard.
- [ ] **Step 4: Run** the two files plus `run-item-task.test.js` and `holds.test.js` — Expected: PASS.
- [ ] **Step 5: Commit** — `Make each review note on the medium route a task of its own, one trip each (#7024)`.

### Task 7: One read for each fix, and what is left as is

**Role:** judgment
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/run-item.js` (`reviewPhase`, `routePhase`, `taskTrip` ~line 867, `tripBack` ~line 144)
- Test: `tests/bin-lib/engine/run-item-review-medium.test.js`

**Interfaces:**
- Consumes: `mediumRead` (Task 5), `fileDiff` (Task 3), `reviewFix`, `reviewReads`, `checkpoint.readCard`.
- Produces: fix reads (Settled readings 1 and 4) when `reviewFix` is set and every note task is built and tested: for each note in order whose `reads` is under `limits.medium.fixReads`, one read of that fix only — the diff `note.from..note.to` limited to `note.files` (per-file `fileDiff`, joined in path order), sized and cut by `mediumRead`, sent the brief, **the card the note's task build left** (`checkpoint.readCard` at that note's tested commit, kept on the note as `card` when it is recorded — the same card source Task 5 uses for the change read via `cp.startCard`), the plan, and that note alone as its finding (`openIds` = `[note.id]`). Its routing: merge the pass and file outside defects as today, then set that note, if still `open`, and every finding this read newly reported that is `open`, to `listed` (notes whose fix is not yet read stay `open`), the note's `reads` +1 and `reviewReads.fix` +1, in one move; after the last note's read, `reviewed: true`. A fix read's cut does not overwrite the change read's `reviewLeft`/`reviewFiles` (it rides only on its own `finished` event). `taskTrip` keeps `reviewFix`/`reviewReads`/`reviewLeft`/`reviewFiles` on a note task's own trips and clears them (removed from the checkpoint) only on `resetTrips` or a fresh branch; `tripBack` clears them only on its small path, below its medium hand-off to `taskTrip` (Settled reading 6).

- [ ] **Step 1: Write the failing tests**:
  - `AC9.4/AC9.5: the next review launch's diff is that task's change only, and a reply with no note makes the item reviewed`.
  - `two notes are read one fix at a time`: two note tasks built and tested → two review launches, the first's diff the first note task's change only with the first note as finding, the second's the second's; `reviewReads.fix` 2; `reviewed: true` after the second.
  - `AC10.1: a note left after its fix's read is not made a task again`: the fix read's reply keeps the note open → no new task, the finding's state is `listed`, `reviewed: true`.
  - `a note task that fails its Test once still reads from the commit it began at`: its `reviewFix` entry survives the `tests-failed` trip.
  - `a change answer after a hold at Review reads the change again`: after the AC2 hold and `/answer change`, the next Review is a change read with fresh counts.
- [ ] **Step 2: Run** — Expected: FAIL.
- [ ] **Step 3: Implement** as above; list in the four keys' comments the moves that keep or clear them (Global Constraints' quote).
- [ ] **Step 4: Run** the new file, `run-item.test.js`, `run-item-task.test.js` — Expected: PASS.
- [ ] **Step 5: Commit** — `Read each note's fix once on its own, and leave a note found there as is (#7024)`.

### Task 8: The acceptance comment's Review line on the medium route

**Role:** integration

**Files:**
- Modify: `plugin/bin/lib/engine/accept.js` (`factLines` ~line 118, and its gather ~line 262-306)
- Test: `tests/bin-lib/engine/accept.test.js` (new cases)

**Interfaces:**
- Produces: `factLines({ ..., reviewRead })` where `reviewRead` is `null` (small route: today's line, byte for byte) or `{ of, left: [paths], fixed: k }`. The gather builds it from the checkpoint (`reviewFiles`, `reviewLeft`) and `findings.json` (`fixed` = findings whose id is in `reviewFix.notes` and whose state is `fixed`) when `cp.route === 'medium'`.

The line: `Review: {read}{ · fixed part}{ · notes part}. {filed}.` where `{read}` = `the whole change in one read` (no `left`) or `{of − left.length} of {of} files read in one read; not read: {left joined with ", "}`; the fixed part only when `k > 0`: `1 note made a task and fixed` / `{k} notes made tasks and fixed`; the notes part is today's (`no note left as is` or `{k} note(s) left as is: {texts}`); `{filed}` today's.

- [ ] **Step 1: Write the failing tests** (AC4.2, AC8.1's comment half, AC10.1's comment half) with exact strings: `"Review: the whole change in one read · no note left as is. No defect found outside this item."`; `"Review: the whole change in one read · 1 note made a task and fixed · no note left as is. No defect found outside this item."`; `"Review: the whole change in one read · 1 note left as is: Guard the empty case. No defect found outside this item."`; `"Review: 0 of 3 files read in one read; not read: src/a.js, src/b.js, src/c.js · no note left as is. No defect found outside this item."`; a small route's line unchanged.
- [ ] **Step 2: Run** `node --test tests/bin-lib/engine/accept.test.js` — Expected: new cases FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — Expected: PASS, existing cases unchanged.
- [ ] **Step 5: Commit** — `Word the medium route's Review line — what one read covered and the notes made tasks (#7024)`.

### Task 9: The score tool replays this station on the medium route

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `tools/engine-replay-score/score-item.js` (the Review block ~line 539-565; `reviewTries`)
- Test: `tests/engine-replay-score/score-item.test.js`

**Interfaces:**
- Consumes: `sizeReviewRead`, `cutDiff`, `noteTask` (Task 1), `runReview({ route })` (Task 4), and the medium build loop the harness already runs for #7023.
- Produces: on `route === 'medium'`: the change read sized and cut as `reviewPhase` does (no `diff-too-large`), each open note made a task through `noteTask` and built by the harness's task loop as a trip (all or nothing against the item's trips left), then one read of each note's own fix, in note order; a note left after its read is `listed`. Each mirror comment names the engine function it follows. The small route's path unchanged.

- [ ] **Step 1: Write the failing test**: `AC12.1/AC12.2: --route medium over a one-item set with a fake launcher runs the sized review read, a note's task and the read of its fix` — the fake reviewer returns one open note on its first read and none on the second; assert launch names in order include the review read, a `task-` launch for the note's task, then a second review read whose input diff is that note task's fix only; and the same set without `--route medium` makes no task launch.
- [ ] **Step 2: Run** `node --test tests/engine-replay-score/score-item.test.js` — Expected: FAIL.
- [ ] **Step 3: Implement** the mirror.
- [ ] **Step 4: Run** the file and `node --test tests/engine-replay-score/cli.test.js tests/bin-lib/engine/scored-stamp.test.js` — Expected: PASS (the stamp is untouched: no brief or process data changed).
- [ ] **Step 5: Commit** — `Replay the medium review read, a note's task and the fix read in the score tool (#7024)`.
