# Key files listed by path and size — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The medium route's plan visit, task visit, plan-check task sizing and the door's `too-large` mark send a key file too large to fit as one list line (its path and size) instead of its whole text, so items naming large files stop being refused before any worker starts.

**Architecture:** One pure shared function, `fitKeyFiles` in `plugin/bin/lib/engine/visit-size.js`, decides which key files go whole and which are listed, against a step's send limit; `keyFileLines` there is the one wording of a list line (the split visit's, `splitInput`). Each caller keeps its own rendering and hands `fitKeyFiles` a `piecesOf` callback that sizes its own key-file pieces. Every file goes whole when the visit fits that way, so a visit that fits today is byte-identical.

**Tech Stack:** Node 18+ CommonJS, `node --test`.

**Spec:** `.claude-tweaks/pipelines/2026-12-15T191731-spec-7195/work/7195-spec.md` (#7195)

## Global Constraints

- The plan visit is sized against `plan.write` (context 120000, `limits.medium.sendShare` 0.5 → may 60000 tokens); the task visit against `build.task` (same numbers today). Read them from the process data; never hard-code them in code.
- List line wording is the split visit's, exactly: `- {path}: {N} characters` (`1 character` for one) and `- {path}: not in the working copy`.
- A file the working copy does not hold is rendered as it is today (plan: the `Not in the working copy: …` line; task: `### key-file {path}\n(not in the working copy)`), never as a sized list line.
- Which files are listed is deterministic: files go whole smallest first, ties in path order (plain `<` string compare), the same answer on every call with the same input.
- No change to `plugin/engine/process.json`, `scored.json`, `bar.json` or a small-route brief (`implement.md`, `review.md`, `needs.md`): the small route's stamp must stay valid. The medium route has no stamp today, so editing `plan.md`/`task.md` needs no scoring run.
- Governing project skill `engine-replay-harness`, quoted: "A decision the harness must take as the engine does (what a try's end means, which documents a trip hands over) goes into a shared engine module that both call." / "Never edit `scored.json` or its hash by hand, and never weaken `stamp.js` or the stamp test to get green" / anti-pattern "Copying a piece of `run-item.js` into the harness — The copy drifts, and the harness scores tries the engine would not take".
- Governing project skill `engine-door-marks`, quoted: "A failed or unclear read throws (`GithubError`, `unreadableError`, `DoorSetupError`) or is reported as unreadable; it never counts as no size, the line off or no stamp." and "Insert it in place; never reorder the marks around it (the header calls the order a contract)." This plan adds no mark and no reason: `MARKS`, `REASONS`, `REASON_WORDS`, `REFUSED_REASONS` stay as they are; only `tooLarge`'s sizing and words change.
- Other project skills naming these files (`engine-crash-and-signal-tests`, `engine-label-reads`, `blocker-surface-parity`, `headless-worker-launch`, `engine-output-path-scrubbing`, `gh-api-module-pattern`): none apply — no new move, label read, blocker rule, worker launch, published path text or `gh` call.

## Review Focus

1. A key file whose text is shorter than its list line (a tiny file) on a visit that fits whole: it must stay whole (Task 1's all-whole-first rule; test in Task 1).
2. Every key file listed and the visit still over the limit: plan visit stays `too-large` (run-item's planPhase), task visit splits, door returns `large` naming the visit (Tasks 2–4 tests).
3. Two files of equal size straddling the limit: path order decides, whatever the input order (Task 1 test).
4. A key file missing from the working copy beside a listed one: the missing one keeps today's rendering and is never sized as a list line (Tasks 2–3 tests).
5. A door item with a key file GitHub gives no size for still reads `large` with today's words, never as listable (Task 4 test).

---

### Task 1: `fitKeyFiles` and `keyFileLines` in visit-size.js

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/visit-size.js`
- Modify: `plugin/bin/lib/engine/plan.js` (`splitInput` only: its list built by `keyFileLines`, bytes unchanged)
- Test: `tests/bin-lib/engine/visit-size.test.js`

**Interfaces:**
- Produces: `keyFileLines(files: Array<{ path: string, chars: number|null }>) -> string` — one line per file in the given order, joined by `\n`; `chars === null` → `- {path}: not in the working copy`, else `- {path}: {chars} character(s)` (`character` when 1).
- Produces: `fitKeyFiles({ proc, route, step, parts, files, piecesOf }) -> { whole: Entry[], listed: Entry[], size }` where `Entry` is `{ path: string, chars: number }`, `parts` is the visit's other parts (`[{ kind, chars }]`), `files` is `Entry[]` (only files the working copy holds), `piecesOf(whole: Entry[], listed: Entry[]) -> [{ kind, chars }]` returns the caller's key-file parts for that choice, and `size` is `sizeVisit`'s result for `[...parts, ...piecesOf(whole, listed)]`. `whole` and `listed` are the same entry objects as in `files`, in `files`' order, so `keyFileLines(listed)` renders the list directly. Both exported from visit-size.js.

- [ ] **Step 1: Write the failing tests** in `tests/bin-lib/engine/visit-size.test.js` (use `loadProcess()`, route `medium`, step `plan.write`, a `piecesOf` that returns one `key-file` part per whole path with that file's chars and, when `listed` is non-empty, one `key-file-list` part of `keyFileLines(listed).length` chars; assert on `whole.map((f) => f.path)` and `listed.map((f) => f.path)`):
  - `'keyFileLines words a line as the split visit does'`: `[{path:'a.js',chars:3},{path:'b',chars:1},{path:'gone.js',chars:null}]` → `'- a.js: 3 characters\n- b: 1 character\n- gone.js: not in the working copy'`.
  - `'AC1.1: fitKeyFiles lists the largest files and the visit fits'`: files `small.js` 300, `mid.js` 90000, `big.js` 600000 chars → whole paths `['small.js','mid.js']`, listed paths `['big.js']`, `size.fits` true.
  - `'AC1.2: every file whole when that fits, even a file shorter than its list line'`: files `a.js` 3, `b.js` 3 → `listed` `[]`, `whole` both.
  - `'AC2.1: smallest whole first, path order on ties, the same answer for any input order and on every call'`: `parts` sized so exactly one of two 90000-char files fits whole (a `brief` part of 60000 chars plus `z.js` and `a.js` at 90000 chars each: 20000 + 30000 + the list line fits, 20000 + 60000 does not) → whole paths `['a.js']`, listed paths `['z.js']`; the same result with the files array reversed, and two calls deep-equal.
  - `'fitKeyFiles: over with every file listed does not fit, nothing whole'`: a `brief` part of 200000 chars and one file of 10 chars → whole paths `[]`, listed paths `['x.js']`, `size.fits` false.
- [ ] **Step 2: Run** `node --test tests/bin-lib/engine/visit-size.test.js` — Expected: FAIL (`fitKeyFiles is not a function`).
- [ ] **Step 3: Implement** both functions in visit-size.js. Algorithm of `fitKeyFiles`: (a) size with every file whole; if it fits return it (`listed` `[]`). (b) Otherwise sort a copy of `files` by `chars` ascending, then `path` (`<`); start with none whole; for each file in that order, size the visit with it added to the whole set; keep it if the visit fits, else stop. (c) Return the chosen sets in `files`' order with the size of that choice (also when nothing went whole). Validate `files` entries (string path, non-negative integer chars) with an Error naming the index, as `sizeVisit` does for parts. Update the module header comment to name the new functions. In `plan.js`'s `splitInput`, build `list` with `keyFileLines(files.map((f) => ({ path: f.path, chars: f.text === null ? null : f.text.length })))` and drop its local `sizeOf`.
- [ ] **Step 4: Run** `node --test tests/bin-lib/engine/visit-size.test.js tests/bin-lib/engine/plan.test.js` — Expected: PASS (the split tests pin `splitInput`'s bytes unchanged).
- [ ] **Step 5: Commit** `git add plugin/bin/lib/engine/visit-size.js plugin/bin/lib/engine/plan.js tests/bin-lib/engine/visit-size.test.js` then `git commit -m "Add fitKeyFiles — the one choice of which key files a visit sends whole and which it lists (#7195)"`.

### Task 2: The plan visit lists a key file too large to send

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/plan.js` (`keyFilePieces`, `planInput`; header comment of `planInput`)
- Modify: `plugin/engine/briefs/plan.md`
- Test: `tests/bin-lib/engine/plan.test.js`

**Interfaces:**
- Consumes: `fitKeyFiles`, `keyFileLines` (Task 1).
- Produces: `planInput`'s signature and return shape unchanged; its parts may now include one `{ kind: 'key-file-list', chars }` part (no `name`), placed right after the key-file parts. `planVisit` unchanged (it calls `planInput`).

- [ ] **Step 1: Write the failing tests** in `tests/bin-lib/engine/plan.test.js`:
  - `'AC1.1: a plan visit over plan.write with whole key files lists the largest by path and size, and fits'`: `planInput` with key files `a.js` (`'AAA'`), `big.js` (`'x'.repeat(300000)`), `gone.js` (text null) → the text contains `'\n\n## Key files listed by path and size\n- big.js: 300000 characters'`, does not contain `'#### big.js'`, still contains `'#### a.js\nAAA'` and `'Not in the working copy: gone.js'`; parts' kinds are `['brief','issue','done-when','key-file','key-file','key-file-list']`; `plan.sizePlanVisit({ proc, parts }).fits` is true; the parts' chars add up to the text's length. And `planVisit` over a temp dir holding `a.js` and a 300000-char `big.js` → `fits` true.
  - `'AC1.2: a plan visit that fits with every file whole is byte-identical to before'`: for key files `a.js` `'AAA'` and `gone.js` null with one convention, assert the text equals the literal built as today: brief + `'\n\n## The item\n' + issue` + done-when section + `'\n\n## Key files\n#### a.js\nAAA'` + `'\n\nNot in the working copy: gone.js'` + the conventions section (build the expected string in the test from those pieces and the filled brief, as the existing AC2 test reads it).
  - `'every key file listed and still over: planVisit does not fit'`: an issue of 200000 chars plus one 10-char key file → `fits` false and the key file is listed.
- [ ] **Step 2: Run** `node --test tests/bin-lib/engine/plan.test.js` — Expected: FAIL on the two new AC1 tests.
- [ ] **Step 3: Implement.** `keyFilePieces(keyFiles, listed)` renders the held, not-listed files and the missing line exactly as today (the `## Key files` heading on the first of them; when every held file is listed and none is missing there are no such pieces), then, when `listed` is non-empty, one piece `{ kind: 'key-file-list', text: `\n\n## Key files listed by path and size\n${keyFileLines(listedFiles)}` }`. In `planInput`, build the other pieces first, then call `fitKeyFiles({ proc, route: ROUTE, step: PLAN_STEP, parts: <other pieces as {kind, chars}>, files: <held key files as {path, chars: text.length}>, piecesOf: (whole, listed) => keyFilePieces(keyFiles, listed).map(p => ({ kind: p.kind, chars: p.text.length })) })` and render with its `listed` (entries; `keyFilePieces` reads their paths to skip those files and renders `keyFileLines(listed)`). Keep the piece order brief, issue, done-when, key files (whole, missing, list), conventions, note, missing. Update the comment above `planInput` to say a key file too large to send goes as a list line. In `plan.md`, replace the Rules line `- Search a large file and read only the part you need.` with `- A key file too large to send whole comes under "Key files listed by path and size" as its path and size, not its text: read the part you need with Read. Search any large file and read only the part you need.`
- [ ] **Step 4: Run** `node --test tests/bin-lib/engine/plan.test.js tests/bin-lib/engine/scored-stamp.test.js` — Expected: PASS.
- [ ] **Step 5: Commit** `git add plugin/bin/lib/engine/plan.js plugin/engine/briefs/plan.md tests/bin-lib/engine/plan.test.js` then `git commit -m "List a plan visit's key file too large to send by its path and size (#7195)"`.

### Task 3: The task visit and the plan check's task sizing list a key file too large to send

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/task.js` (`taskInput`, header comment)
- Modify: `plugin/bin/lib/engine/plan-check.js` (`taskVisitParts`, its comment)
- Modify: `plugin/engine/briefs/task.md`
- Test: `tests/bin-lib/engine/task.test.js`, `tests/bin-lib/engine/plan-check.test.js`

**Interfaces:**
- Consumes: `fitKeyFiles`, `keyFileLines` (Task 1).
- Produces: `taskInput`'s signature unchanged; its `parts` may include one `key-file-list` part after the key-file parts, and `sizes.material['key-file-list']` its section's chars. `taskVisitParts({ proc, plan, task, issue, card, workDir })` takes `proc` (new in its destructuring) and may return a `key-file-list` part; `sizeOfTaskFor` passes its `proc` through to it (today it calls `taskVisitParts({ plan, task, issue, card, workDir })` without one, plan-check.js:124–125).

- [ ] **Step 1: Write the failing tests.** In `tests/bin-lib/engine/task.test.js`:
  - `'AC3.1: a task visit over build.task with whole key files lists the largest by path and size, and fits'`: `FIVE[0]` with `src/t1.js` text `'x'.repeat(300000)` and `src/shared.js` `'SHARED-FILE'` → the own part ends with `'### key-file src/shared.js\nSHARED-FILE\n\n### Key files listed by path and size\n- src/t1.js: 300000 characters\n'`, contains no `'### key-file src/t1.js'`, parts' kinds end `['key-file','key-file-list']`, `task.sizeTaskVisit` fits, parts' chars add to the text's length, and `sizes.material['key-file-list']` equals `'- src/t1.js: 300000 characters'.length`.
  - `'AC3.1: a task visit that fits with every file whole is byte-identical to before'`: keep the existing AC2.1 and order tests passing unchanged (they are the byte pin) and add one literal-text assertion for a fitting task.
  - Rewrite the existing `'sizeTaskVisit over may does not fit'` test: a 60001-char key file now fits (listed or whole); make the visit over by a `shared` string of 200000 chars instead, and assert `fits` false with the key files listed.
  In `tests/bin-lib/engine/plan-check.test.js`: `'taskVisitParts: a key file too large for a build visit is one key-file-list part, and sizeOfTaskFor fits'` with a 300000-char file in `workDir` → kinds `['convention','issue','plan','task','key-file','key-file-list']` (one small file whole, the big one listed) and `sizeOfTaskFor(...)(task, plan).fits` true; the existing `taskVisitParts` test keeps passing.
- [ ] **Step 2: Run** `node --test tests/bin-lib/engine/task.test.js tests/bin-lib/engine/plan-check.test.js` — Expected: FAIL on the new tests.
- [ ] **Step 3: Implement.** `taskInput`: build the non-key-file pieces as today; held key files are the task's files with a string text in `material['key-file']`; call `fitKeyFiles({ proc, route: ROUTE, step: TASK_STEP, parts: [{kind:'shared',chars:shared.length}, ...other own pieces' chars, ...missing-file pieces' chars], files, piecesOf })` where `piecesOf` sizes the whole held files' `### key-file {printable(path)}\n{text}` pieces and, when any are listed, one `### Key files listed by path and size\n{keyFileLines(listed, paths through printable)}` piece (with their `\n\n` separators as the final rendering adds them). Render the key-file pieces in the plan's file order (whole and missing as today, listed ones skipped), then the list piece last. `sizes.material['key-file']` counts only the whole files' bodies and missing placeholders; when any file is listed, set `sizes.material['key-file-list']` to the list section's chars (its text after the heading line, as `key-file` counts bodies after theirs), so `sizes.total` still accounts for it. Update the header comment ("A key file is not limited: it is sized …") to say a file too large to send goes as a list line. `taskVisitParts`: add `proc` to its destructuring and have `sizeOfTaskFor` pass `proc`; replace the per-file `key-file` parts with the parts `fitKeyFiles({ proc, route: 'medium', step: 'build.task', parts: <the other parts>, files: <held files {path, chars}>, piecesOf })` chose (a `key-file` part per whole file, one `key-file-list` part of `keyFileLines`'s length when any are listed); a file the working copy does not hold stays a 0-char `key-file` part. In `task.md` Rules, replace `- Search a large file and read only the part you need.` with `- A key file too large to send whole comes under "Key files listed by path and size" as its path and size, not its text: read the part you need with Read. Search any large file and read only the part you need.`
- [ ] **Step 4: Run** `node --test tests/bin-lib/engine/task.test.js tests/bin-lib/engine/plan-check.test.js tests/bin-lib/engine/run-item-plan.test.js tests/bin-lib/engine/scored-stamp.test.js` — Expected: PASS.
- [ ] **Step 5: Commit** `git add plugin/bin/lib/engine/task.js plugin/bin/lib/engine/plan-check.js plugin/engine/briefs/task.md tests/bin-lib/engine/task.test.js tests/bin-lib/engine/plan-check.test.js` then `git commit -m "List a task visit's key file too large to send by its path and size (#7195)"`.

### Task 4: The door's too-large mark sizes both visits with the key files listed

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/door.js` (`tooLarge` only)
- Test: `tests/bin-lib/engine/door.test.js`

**Interfaces:**
- Consumes: `fitKeyFiles`, `keyFileLines` (Task 1).
- Produces: `tooLarge(facts, release, ctx)` — same signature; returns null when both visits fit with the key files listed.

- [ ] **Step 1: Write the failing tests** in `tests/bin-lib/engine/door.test.js` (the `#7015` medium block):
  - `'AC4.1: a medium item whose large key file fits once listed is the engine\'s'`: `MED({ keyFileSizes: [{ path: 'big.js', chars: 600000 }] })` → `engineMedium`; also with two files of 180003 chars each.
  - `'AC4.2: over with every key file listed is large, the words naming the plan visit'`: `MED({ conventionChars: 3000, keyFileSizes: [{ path: 'big.js', chars: 999999 }] })` with a body sized so brief (900) + conventions (1000) + body + the list line (`'- big.js: 999999 characters'`, 27 chars, 9 tokens) totals 60001 tokens → `['session','large']`, text `acme/widgets#7's plan visit would be sent 60001 tokens with its 1 key file(s) listed by path and size (the brief, the conventions and the body); it may be sent 60000`; one token less (60000) → `engineMedium`. Replace the old `'#7015 AC4.1: one token over 60000 - F …'` test with this one.
  - `'AC4.2: with the plan visit raised, over with every key file listed is large, the words naming the task visit'`: replace the old `'#7015 AC6.1 AC6.2: one key file alone …'` test; raise `plan.write`'s context to 400000 in a cloned proc as that test does, and assert the text `acme/widgets#7's task visit would be sent {N} tokens with its 1 key file(s) listed by path and size (the brief, the conventions and the body); it may be sent 60000` for a body putting the task visit one token over.
  - Keep `'#7015: a size:high item is large; a key file GitHub gives no size for is large'` passing unchanged (null size still `names big.js, a file GitHub gives no size for`).
  - Update `factsWith`: put `too-large` on as `conventionChars: 180003` (60001 tokens, over with every key file listed) instead of the 180003-char key file, and rewrite the comment above `ONLY` to say so; the `CARRY`/`ONLY` rows and the mark-order lists stay as they are.
- [ ] **Step 2: Run** `node --test tests/bin-lib/engine/door.test.js` — Expected: FAIL on AC4.1/AC4.2.
- [ ] **Step 3: Implement** `tooLarge`: keep the `chars === null` loop and its words first (a file GitHub gives no size for is `large` as today — never listable). Then for `plan.write` and then `build.task` (each step's brief tokens from `proc.fit.briefs[routeSteps(proc,'medium').get(step).brief] * proc.fit.charsPerToken`), call `fitKeyFiles({ proc, route: 'medium', step, parts: [brief, { kind: 'convention', chars: facts.conventionChars }, { kind: 'issue', chars: facts.issue.body.length }], files: sizes, piecesOf })` with `piecesOf` giving a `key-file` part per whole file and one `key-file-list` part of `keyFileLines(listed).length` (`listed` being `fitKeyFiles`' entries, here the `{ path, chars }` of `facts.keyFileSizes`); the first that does not fit returns `session('large', `${ctx.where}'s {task|plan} visit would be sent ${size.tokens} tokens ${listedWords} (the brief, the conventions and the body); it may be sent ${size.may}`)`, `listedWords` being `with its ${n} key file(s) listed by path and size` (`n` = `sizes.length`), or `with no key files` when there are none. Else null. Update `tooLarge`'s comment if it has one.
- [ ] **Step 4: Run** `node --test tests/bin-lib/engine/door.test.js tests/bin-lib/engine/shapes.test.js tests/bin-lib/engine/release-compat.test.js tests/bin-lib/engine/engine-files-doc.test.js tests/bin-lib/engine/status.test.js` — Expected: PASS.
- [ ] **Step 5: Commit** `git add plugin/bin/lib/engine/door.js tests/bin-lib/engine/door.test.js` then `git commit -m "Door sizes the plan and task visits with large key files listed (#7195)"`.

### Task 5: Docs, and the replay harness checked

**Role:** integration

**Files:**
- Modify: `docs/plugin-structure.md` (the `plugin/bin/lib/engine/` row: `visit-size.js`, `plan.js`, `task.js`, `door.js` entries)
- Modify: `docs/journeys/see-why-the-engine-left-an-item-to-a-session-7015.md` (the `large` bullet, "an item whose plan visit, or one key file alone, is too large")
- Modify (only if it describes what a visit carries): `docs/engine-files.md`, `docs/engine-setup.md`
- Waived `tools/engine-replay-score/score-item.js`: read in this task — it builds visits only through `planVisit`, `keyFileTexts` + `taskInput` + `sizeTaskVisit` and `sizeOfTaskFor` (lines ~496–503, 671, 756) and sizes nothing itself, so no mirror changes.
- Waived `tests/engine-replay-score/score-item.test.js`: no mirror changes, so no new `PARITY` case; run in Step 3.

- [ ] **Step 1: Sweep the old wording.** Run `git grep -n -i -e "key file alone" -e "tokens alone" -e "whole text of every key file" -e "every key file whole" -e "one key file alone" -- docs plugin tools` and `git grep -n -e "keyFilePieces" -e "taskVisitParts" -e "sizeVisit" -- docs`; update each hit that describes the old behavior (a visit sends every key file whole; the door's per-file alone check) to the new one in one sentence, citing #7195. Add `fitKeyFiles`/`keyFileLines` to `visit-size.js`'s entry in docs/plugin-structure.md. Record the grep output in the commit message body if any hit is left unchanged, with why.
- [ ] **Step 2: Confirm score-item.js does no sizing of its own:** `git grep -n -e "sizeVisit" -e "key-file" -e "chars" -- tools/engine-replay-score/score-item.js` — Expected: only calls through `planMod`/`taskMod`/`planCheck`, no own part sizing.
- [ ] **Step 3: Run** `node --test tests/engine-replay-score/score-item.test.js tests/bin-lib/engine/scored-stamp.test.js tests/bin-lib/engine/plan.test.js tests/bin-lib/engine/task.test.js tests/bin-lib/engine/door.test.js tests/bin-lib/engine/plan-check.test.js tests/bin-lib/engine/visit-size.test.js tests/bin-lib/engine/run-item-plan.test.js` — Expected: PASS (AC6.1: the `PARITY` cases in score-item.test.js and the stamp test pass).
- [ ] **Step 4: Commit** the doc files changed: `git add <each changed doc>` then `git commit -m "Docs: a visit lists a key file too large to send by its path and size (#7195)"`.

## Controller verification (not dispatched)

After the whole-branch review, the controller measures AC5 on the replay set at `/Users/thomasholknielsen/Code Workspaces/factory/replay/engine-set` with its own `.runs/plan-size.js` (`node .runs/plan-size.js <worktree> <set> <tmp out>`), writes the output to `$PIPELINE_RUN_DIR/evidence/plan-size-7195.txt`, logs an `AC evidence` decision entry, and puts the 12 items' tokens/may/fits in the PR body.

Waived AC5.1: a measurement over an out-of-repo replay set, run by the controller (above), not a committed test.
Waived AC5.2: the PR body is written by the controller from that measurement.
Waived AC6.2: the change touches neither the small route's part of `process.json` nor a small-route brief, so no small rescore is owed.
