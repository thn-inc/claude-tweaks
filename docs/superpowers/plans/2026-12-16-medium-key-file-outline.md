# Medium Key-File Outline Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The medium route's plan and task visits send each key file over a process-data threshold as its path, size, line count and a short line-numbered outline, never its whole text. The door and the plan check size that same material.

**Architecture:** One pure rule lives in `plugin/bin/lib/engine/visit-size.js`. `keyFileOutline` builds the outline lines, `keyFileEntry` gives either the whole text or the outlined body, and `keyFileBound` gives an upper bound on the body from a size alone. Its two numbers come from `limits.medium.keyFileWhole` and `limits.medium.keyFileOutline` in `plugin/engine/process.json`. The rule replaces #7195's fit-based `fitKeyFiles` packing in `plan.js`, `task.js`, `plan-check.js` and `door.js`. This branch is stacked on PR #7197, whose code is already merged in, and `keyFileLines` stays for the split visit.

**Tech Stack:** Node 18+ CommonJS, `node --test`.

**Spec:** `.claude-tweaks/pipelines/2026-12-16T064229-spec-7198/work/7198-spec.md`

Scope keywords: fitKeyFiles, keyFileLines, key-file-list, listed by path and size

## Global Constraints

- `limits.medium.keyFileWhole` = 3000 and `limits.medium.keyFileOutline` = 3000 (characters). No engine code holds either number as a constant.
- Both keys go under `limits.medium` only. Do not change `fit`, any top-level key or any small-route step, so the small route's scoring stamp stays fresh.
- `plugin/engine/briefs/task.md` must not grow: it is at 2696 of its 2700-character `fit.briefs.task` estimate. `plugin/engine/briefs/plan.md` must stay within `fit.briefs.plan` × `fit.charsPerToken` (2700).
- Never edit `plugin/engine/scored.json`. Never run `tools/engine-replay-score.js`.
- Copy in briefs and docs: plain sentences, no em-dash chains, matching the surrounding style.

## Review Focus

- A Markdown key file whose headings sit inside a fenced code block must not list those lines in the outline (Task 1 test).
- A file just over `keyFileWhole` with no outline lines at all, such as JSON, must still carry its header line and stay under its bound (Task 1 test).
- An outline longer than `keyFileOutline` is cut on a whole line, with a final `... and {k} more outline lines` line that fits within the cap (Task 1 test).
- The door's size-only bound must never fall below what `keyFileEntry` sends for the same file (Task 1 property test over sizes and line counts).
- A key file the working copy does not hold is named as before in both visits, never outlined (Task 2 and Task 3 keep the existing tests).

---

### Task 1: The rule — process data, validation and the entry functions

**Files:**
- Modify: `plugin/engine/process.json` (add the two keys to `limits.medium`)
- Modify: `plugin/bin/lib/engine/shapes.js` (`LIMIT_KEYS`)
- Modify: `plugin/bin/lib/engine/visit-size.js` (add `keyFileOutline`, `keyFileEntry` and `keyFileBound`; remove `fitKeyFiles` and `bySizeThenPath` once Tasks 2 to 4 no longer call them; keep `keyFileLines`)
- Modify: `docs/engine-files.md` (the `process.json` paragraph that lists the limits keys)
- Test: `tests/bin-lib/engine/visit-size.test.js`
- Test: `tests/bin-lib/engine/process-fit.test.js`

**Interfaces:**
- Produces: `keyFileOutline(path: string, text: string) -> string[]`. Each line is `L{n}: {line}`, where `{n}` is 1-based and `{line}` is trimmed on the right and cut to 120 characters. Markdown (`.md`, `.markdown`): ATX heading lines (`#` to `######`, then a space), skipping any inside a fenced code block (use `fencedLineMask` from `plugin/bin/lib/markdown-blocks.js`). JavaScript (`.js`, `.cjs`, `.mjs`, `.ts`): column-0 lines matching `^(async\s+)?function[\s*]`, `^class\s`, `^(const|let|var)\s`, `^module\.exports` or `^(test|describe)\(`. Any other extension gives `[]`.
- Produces: `keyFileEntry({ limits, path, text }) -> { outlined: boolean, body: string }`, where `limits` is `proc.limits.medium`. When `text.length <= limits.keyFileWhole`: `{ outlined: false, body: text }`. Otherwise `body` is the header `{chars} characters, {lines} lines; an outline, not the text:` (where `{lines}` is `text.split('\n').length`), followed by one `\n` and each outline line, kept while the outline part (every line after the header, newlines included) stays at or under `limits.keyFileOutline`. When lines are left out, the last kept line is followed by `... and {k} more outline lines`, and that line also counts toward the cap.
- Produces: `keyFileBound({ limits, path, chars }) -> number`, an upper bound on the whole key-file part either visit sends for a file at `path` of `chars` characters. The body bound is `chars` when `chars <= keyFileWhole`, else the header's length with `{lines}` = `chars + 1`, plus 1, plus `keyFileOutline`. Add `path.length + 40` to it, which covers the heading and separators (`\n\n## Key files\n` and `\n\n#### {path}\n` in the plan visit; `### key-file {path}\n` and its blank line in the task visit).

- [ ] **Step 1: Write the failing tests in `visit-size.test.js`**: `keyFileOutline` gives the Markdown headings with line numbers and skips a fenced `# not a heading`; it gives the JS declarations (`function a`, `class B`, `const c`, `module.exports`, `test('x'`) with line numbers and leaves out indented ones; `.json` gives `[]`. `keyFileEntry` returns `{ outlined: false, body: text }` at exactly `keyFileWhole` characters and outlines at `keyFileWhole + 1`. A 600,000-character Markdown text with 5,000 headings gives a body whose outline part is at most `keyFileOutline` and ends with `... and {k} more outline lines`. Calling it twice on the same input gives identical bytes. `keyFileBound({ limits, path: 'docs/a.md', chars }) >= keyFileEntry(...).body.length + 'docs/a.md'.length + 22` for texts of 3001, 10,000 and 600,000 characters, each with 1 line and with one line per character. Delete the `fitKeyFiles` tests (`AC1.1`, `over with every file listed`, `refuses a malformed file entry`) and keep the `keyFileLines` test.
- [ ] **Step 2: Write the failing `process-fit.test.js` changes**: add `keyFileWhole: 3000, keyFileOutline: 3000` to `VALID_LIMITS` and to the shipped-block assertion near line 307, append both names to the `LIMIT_KEYS` pin, and add `rejects` cases for a missing `keyFileWhole` (`limits.medium: missing key keyFileWhole`) and `keyFileOutline: 0` (`limits.medium.keyFileOutline must be a positive integer`).
- [ ] **Step 3: Run** `node --test tests/bin-lib/engine/visit-size.test.js tests/bin-lib/engine/process-fit.test.js`. Expected: FAIL (`keyFileOutline is not a function`, missing keys).
- [ ] **Step 4: Implement**: add the keys to `process.json` and `LIMIT_KEYS`, then add the three functions to `visit-size.js` and export them. `visit-size.js` stays pure. Update the `docs/engine-files.md` limits sentence to list `keyFileWhole` and `keyFileOutline` (characters: the length at or under which a key file goes whole, and the most an outline may be).
- [ ] **Step 5: Run** the same command. Expected: PASS.
- [ ] **Step 6: Commit** `git commit -m "Add the medium key-file outline rule — keyFileWhole and keyFileOutline in limits.medium"`

### Task 2: Plan visit sends large key files as an outline

**Files:**
- Modify: `plugin/bin/lib/engine/plan.js` (`keyFilePieces`, `planInput` and their comments; drop the `fitKeyFiles` import)
- Modify: `plugin/engine/briefs/plan.md` (line 5)
- Modify: `docs/engine-files.md:297` (the `planSize` sentence about the `key-file-list` part)
- Test: `tests/bin-lib/engine/plan.test.js`
- Test: `tests/bin-lib/engine/run-item-plan.test.js`

**Interfaces:**
- Consumes: `keyFileEntry` from Task 1.
- Produces: in the plan visit, every held key file stays a `key-file` part named by its path, in key-file order, under `## Key files` with its `#### {path}` heading. Its body is `keyFileEntry(...).body`. The `key-file-list` part and its heading are removed from `planInput` (the split visit's list is unchanged).

- [ ] **Step 1: Write the failing tests in `plan.test.js`**: (a) `planVisit` for an item whose key files are a 600,000-character `docs/big.md` and a 300,000-character `src/big.js` returns `fits: true`, and `input.text` contains `#### docs/big.md\n600000 characters,`. (b) With every key file at or under 3000 characters, `planInput` text equals the main-branch format `\n\n## Key files\n#### a.js\nAAA` exactly, with parts `['brief','issue','done-when','key-file',...]`. (c) For the visit in (a), each `key-file` part's `chars` is at most `keyFileBound({ limits: proc.limits.medium, path, chars: text.length })`, which pins the door's bound against what the planner is actually sent. Replace the two `listed by path and size` tests (lines ~390 to 415) with (a), and keep the brief-length assertion at line 390. In `run-item-plan.test.js:157`, assert that the `src/big.js` part's tokens equal `tokensFor(('\n\n#### src/big.js\n').length + keyFileEntry(...).body.length)` instead of looking for `key-file-list`.
- [ ] **Step 2: Run** `node --test tests/bin-lib/engine/plan.test.js tests/bin-lib/engine/run-item-plan.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement**: `keyFilePieces(keyFiles, limits)` maps each held file to `#### {path}\n{keyFileEntry body}`, and `planInput` passes `proc.limits[ROUTE]` and drops `fitKeyFiles`. In `plan.md`, replace line 5 with: `- A large key file comes as its path, size, line count and an outline of numbered lines, not its text: find the part you need with Grep, then Read only that part. Search any large file and read only the part you need.` Update `docs/engine-files.md:297` so the planSize sentence says a large key file's part is its outline (#7198), not a `key-file-list` part.
- [ ] **Step 4: Run** the same command plus `tests/bin-lib/engine/process-fit.test.js`. Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "Send large key files to the planner as an outline — plan visit fits"`

### Task 3: Task visit and plan-check sizing use the outline

**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/task.js` (the key-file pieces in `taskInput` and the header comment; drop the `fitKeyFiles` import)
- Modify: `plugin/bin/lib/engine/plan-check.js` (`taskVisitParts`)
- Modify: `plugin/engine/briefs/task.md` (line 9; must not grow)
- Test: `tests/bin-lib/engine/task.test.js`
- Test: `tests/bin-lib/engine/plan-check.test.js`

**Interfaces:**
- Consumes: `keyFileEntry` from Task 1.
- Produces: in `taskInput`, each file of the task is one `key-file` piece `### key-file {path}\n{body}`, in the plan's order, with `body` taken from `keyFileEntry`, or `(not in the working copy)`. `sizes.material['key-file']` sums the bodies. In `taskVisitParts`, each file is one `key-file` part whose `chars` is `keyFileEntry`'s body length (0 for a missing file). No `key-file-list` kind remains.

- [ ] **Step 1: Write the failing tests**: in `task.test.js`, replace the `listed by path and size` assertions (lines ~110 to 139) with: a 300,000-character `src/t1.js` makes a fitting visit whose text holds `### key-file src/t1.js\n300000 characters,` and whose parts end `['key-file','key-file']`, and a small file stays byte-identical to the main format `### key-file src/shared.js\nSHARED-FILE`. In `plan-check.test.js` (lines ~192 to 220), `taskVisitParts` kinds become `['convention','issue','plan','task','key-file','key-file']`, and `sizeOfTaskFor` fits for a task naming a 300,000-character file. In `task.test.js`, each `key-file` part's `chars` for the 300,000-character file is at most `keyFileBound({ limits, path: 'src/t1.js', chars: 300000 })`.
- [ ] **Step 2: Run** `node --test tests/bin-lib/engine/task.test.js tests/bin-lib/engine/plan-check.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement** as in Interfaces. In `task.md`, replace line 9 with `- A large key file comes as its path, size and an outline of numbered lines, not its text: find the part you need with Grep, then Read only that part.` (shorter than the line it replaces).
- [ ] **Step 4: Run** the same command plus `tests/bin-lib/engine/run-item-task.test.js tests/bin-lib/engine/process-fit.test.js`. Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "Send a task's large files as an outline — task visit and plan check sizing"`

### Task 4: Door sizes the outlined material; remove the packing

**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/door.js` (`tooLarge` and its comment)
- Modify: `plugin/bin/lib/engine/visit-size.js` (remove `fitKeyFiles` and `bySizeThenPath` and their header-comment mention)
- Modify: `docs/journeys/see-why-the-engine-left-an-item-to-a-session-7015.md` (lines 31, 43, 56, 58, 62; add an "Updated during the build of #7198" line)
- Modify: `tests/bin-lib/engine/loop.test.js` only if its AC9.1 fixture fails under the new bound
- Modify: `docs/plugin-structure.md:166` (the visit-size.js entry: replace the `fitKeyFiles` description with `keyFileOutline`/`keyFileEntry`/`keyFileBound`, #7198)
- Test: `tests/bin-lib/engine/door.test.js`
- Test: `tests/engine-replay-score/score-item.test.js` (PARITY, run only)

Waived tools/engine-replay-score/score-item.js: it builds visits through `planVisit`, `taskInput` and `sizeOfTaskFor` and passes key-file texts to `taskInput` (line 496), so it holds no copy of the rule; Step 4's grep confirms no `fitKeyFiles` use remains there.
Waived docs/superpowers/plans/2026-12-15-visit-key-file-listing.md: #7195's historical plan, not current guidance.

**Interfaces:**
- Consumes: `keyFileBound` from Task 1.
- Produces: `tooLarge` sizes each step (`plan.write` as `plan`, `build.task` as `task`) from the parts brief, convention and issue, plus one `key-file` part per key file of `chars: keyFileBound({ limits: proc.limits.medium, path, chars })`. Its refusal words are `{where}'s {name} visit would be sent {tokens} tokens with its {n} key file(s), any over {keyFileWhole} characters as an outline (the brief, the conventions and the body); it may be sent {may}`, or `with no key files` when there are none. A null size still refuses as before.

- [ ] **Step 1: Write the failing tests in `door.test.js`**: an item with a 999,999-character key file gets no `too-large` verdict; an item with one 100-character and one 999,999-character key file gets none either. An item whose body alone is over the limit gets `large` with the exact new words for the plan visit (replace the two `listed by path and size` assertions at lines ~751 and ~761, recomputing the token comment above them from `keyFileBound`).
- [ ] **Step 2: Run** `node --test tests/bin-lib/engine/door.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement** `tooLarge` as in Interfaces, remove `fitKeyFiles`/`bySizeThenPath` from `visit-size.js` and every import of them, and update the journey lines to say that a large key file is sent as its outline (#7198).
- [ ] **Step 4: Verify none remain**: `git grep -n -E "fitKeyFiles|key-file-list|listed by path and size" -- plugin tests tools docs/engine-files.md docs/journeys/see-why-the-engine-left-an-item-to-a-session-7015.md` prints nothing except the split-visit wording in `plan.js` and the brief's split paragraph (which says "a list of paths and sizes").
- [ ] **Step 5: Run** `node --test tests/bin-lib/engine/door.test.js tests/bin-lib/engine/loop.test.js tests/bin-lib/engine/visit-size.test.js tests/engine-replay-score/score-item.test.js tests/bin-lib/engine/scored-stamp.test.js`. Expected: everything passes except `scored-stamp.test.js`, which reports the medium route as stale in its four lines and must not be cleared.
- [ ] **Step 6: Commit** `git commit -m "Size the door's medium visits from the outline bound — drop fitKeyFiles"`

### Task 5: Re-size the 12 replay medium items (measurement, no repository change)

**Files:**
- Waived `tools/engine-replay-score.js`: never run; the measurement calls `plan.js`'s `planVisit` directly.

- [ ] **Step 1:** In a scratch script outside the repository, for each medium item folder of the replay set (those with a `size` file reading `medium`), check out its base into a temporary working copy, read its key files with `door.js`'s `keyFilesOf`, and build the conventions as `tools/engine-replay-score/score-item.js:835` does (`paths.conventionsFor(keyFiles, card.conventions)` over the base's project card, each document's text read from the base), and call `planVisit({ proc, issue, workDir, keyFiles, conventions, missing: '' })` from this worktree's `plugin/bin/lib/engine/plan.js`.
- [ ] **Step 2:** Record a table of item, `fits`, `size.tokens`, and the largest part (kind, name and tokens) for each item, plus the count that fit. Beside it, write one line on why the split visit keeps its material (it already lists a task's files by path and size, #7022) and one on why the review read and the fix read keep theirs (they send the change's diff, never key files). All of it goes in the PR body at wrap-up. No commit.
