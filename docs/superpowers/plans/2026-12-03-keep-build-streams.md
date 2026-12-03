# Keep Build Streams at an Item's End Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Before the engine removes an ended item's folder, copy its Build workers' streams to a kept folder outside `items/`, so #6519 can read them later.

**Architecture:** One helper in `workspace.js`, `keepBuildStreams`, beside `remove`. It copies `workers/build-*.out.jsonl` and `workers/build-*.tally.jsonl` byte for byte into `kept-streams/{repository name}-{issue number}-{run}/` in the engine's folder, and returns a value (it never throws). Both ends call it just before `workspace.remove`: `accept.js` `finish` and `end.js` `endWithoutMerge` step 5. A `failed` value prints one line through the item's own print, and the removal goes ahead.

**Tech Stack:** Node 18+ (`node:fs`, `node:path`), `node --test`.

**Spec:** `.claude-tweaks/pipelines/2026-12-03T165114-spec-6544/work/6544-spec.md` (record #6544)

Scope keywords: keepBuildStreams, kept-streams

## Global Constraints

- Store only. Nothing else in the engine changes: not what a worker is given or told, not the event file, not the report, not any waiting, held or fault event. No new event and no changed event text (spec AC7).
- Copy before the rename aside (`workspace.remove` renames the folder to `items/.gone-{hex}` and deletes it).
- The kept folder is `{engine dir}/kept-streams/{repository name}-{issue number}-{run}/`. `{repository name}` is the bare name (`slug.split('/')[1]`, as `item-state.js` builds `itemDir`). `{run}` is `workspace.runOf(branch)` for the checkpoint's `branch`.
- Only regular files whose names match `/^build-\d+-\d+\.(?:out|tally)\.jsonl$/` are copied. An entry `lstat` does not show as a regular file (a symbolic link, a directory) is skipped, never followed.
- A failed copy is one printed line and does not stop the end. The item's folder is still removed and the end returns what it returns today.
- No retention rule. Streams never leave this machine: never quote a stream in a pull request, a comment or a test fixture taken from a real run.
- From `.claude/skills/engine-output-path-scrubbing/SKILL.md` (verbatim): "One engine text often has two renderings. The `waiting` or `held` event leaves the machine (other repositories and readers copy the events files), so it holds no path of this machine. The line printed to the terminal is for the person who has to fix something, so it keeps the path they must act on." The failure line here is a terminal line only (through `s.say` / `print`), never an event, so it keeps its path.
- From the same skill: "Assert the scrubbed path with the platform's separator … never a literal `/`." Build every expected path in a test with `path.join`.
- From `.claude/skills/engine-crash-and-signal-tests/SKILL.md` (verbatim): "A crash point is every atomic write and every process start". The copy adds file writes before the removal. A kill between the copy and the removal repeats the end, so the copy must be safe to repeat (it overwrites with the same bytes).
- Commit tests only where the task asks for them or the repo already keeps tests for this kind of change, sized like the neighboring test files; scratch checks stay scratch.

## Review Focus

1. An item whose folder has no `workers/` (an end before any worker ran): `{ copied: 0 }` and no line printed. Pinned in Task 1.
2. A checkpoint with no branch (`branch: null`): nothing copied, no line, no throw. Pinned in Task 1.
3. A repeat of the same end after a kill between the copy and the removal: the second copy overwrites with identical bytes and raises no fault. Pinned in Task 2 (AC5).
4. A `kept-streams` path that cannot be created (a file sitting where the folder should be): one line, and the item folder still removed. Pinned in Task 2 (AC3).
5. Review streams (`review-*.out.jsonl`) and test-command folders in `workers/` must not be copied. Pinned in Task 1.

---

### Task 1: `workspace.keepBuildStreams`, and the sweep leaves the kept folder alone

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/workspace.js`: add `keepBuildStreams` beside `remove`, export it, and add one paragraph to the header comment
- Test: `tests/bin-lib/engine/workspace.test.js`
- Test: `tests/bin-lib/engine/checkpoint.test.js`: the `sweepEngine` case (beside the existing `sweepEngine` tests near line 370)

**Interfaces:**
- Produces: `keepBuildStreams({ dir, itemDir, slug, number }) -> { copied: number, keptDir: string|null } | { failed: string }`. `dir` is the engine folder. `slug` is `owner/name`. The helper reads the run itself, inside its never-throw body: `checkpoint.readCheckpoint(itemDir)` (already imported in `workspace.js`), then `runOf(cp.branch)`. A missing checkpoint or a `null` branch means no Build visit and gives `{ copied: 0, keptDir: null }`. A checkpoint that throws (`CHECKPOINT_INVALID` / `CHECKPOINT_UNPARSEABLE`) gives `{ failed }`. `keptDir` is the folder written, or `null` when nothing was copied. `failed` is `files.collapse(err.message, 200)`, which keeps the path the person must fix (Planning Decisions in the spec). It never throws.
- Deliberate departure from the spec's Technical Approach sketch (`{ dir, itemDir, repoName, number, branch }` -> `{ copied: n }`): the helper takes `slug`, because `s.slug` and `endWithoutMerge`'s `slug` are what both callers hold. It reads `branch` itself, so a checkpoint that cannot be read cannot stop an end (plan review). `keptDir` is added for the tests.
- Consumes: `runOf(branch)` and `checkpoint.readCheckpoint` (both already in `workspace.js`'s scope), `files.collapse`.

- [ ] **Step 1: Write the failing tests** in `tests/bin-lib/engine/workspace.test.js`. Each builds a temporary engine folder `dir` with `items/widgets-7/workers/`:
  - `AC1.1: keepBuildStreams copies every build out and tally stream byte for byte into kept-streams/{name}-{n}-{run}`: write `build-1-1.out.jsonl`, `build-1-1.tally.jsonl`, `build-2-2.out.jsonl` (with a byte sequence including a non-ASCII character and no trailing newline), plus `review-7-3.out.jsonl` and a `test-abc/` directory. Write a valid checkpoint into the item folder with `branch: 'item/7-1'` (start from `plugin/engine/examples/checkpoint.json`, as `end.test.js`'s `seeded` does, via `checkpoint.writeCheckpoint`). Call with `slug: 'acme/widgets'`, `number: 7`. Assert the result is `{ copied: 3, keptDir: path.join(dir, 'kept-streams', 'widgets-7-1') }`, the kept folder lists exactly those three names, and each file's bytes `Buffer.equals` its source.
  - `AC6.1: a stream-named entry that is not a regular file is not followed or copied`: a directory named `build-3-3.out.jsonl`; on non-win32 also a symlink named `build-4-4.out.jsonl` pointing at a file outside the item folder. Assert neither appears in the kept folder and `copied` counts only regular files.
  - `no workers folder, no checkpoint, or no branch, copies nothing and makes no folder`: (a) no `workers/` -> `{ copied: 0, keptDir: null }` and no `kept-streams/`; (b) streams present but no `checkpoint.json` -> the same; (c) a checkpoint with `branch: null` and streams present -> the same.
  - `AC3.2: an unreadable checkpoint is a failed value, not a throw`: write `checkpoint.json` as `{` (does not parse). Assert the result has a `failed` string, the call did not throw, and no `kept-streams/` was made.
  - `AC5.1: a second call overwrites with the same bytes`: call twice; the second returns the same value and the bytes still equal the source.
  - `AC3.1: a failed copy is a value, not a throw`: write a regular file at `path.join(dir, 'kept-streams')`. Assert the result has a `failed` string and no `copied`, and that the call did not throw.
- [ ] **Step 2: Write the failing sweep test** in `tests/bin-lib/engine/checkpoint.test.js`: `AC4.1: sweepEngine leaves kept-streams byte-identical`. Build an engine folder with `kept-streams/widgets-7-1/build-1-1.out.jsonl`, and also a file named like a stranded temp (`.x.tmp-1-ab`) inside that kept folder, made old. Run `files.sweepEngine(dir, { minAgeMs: 0, now: Date.now() + 120000 })` and assert every file under `kept-streams/` is still there with the same bytes. Add a comment that `resume.sweepLeftovers` and the clone sweep act only inside one item folder.
- [ ] **Step 3: Run the tests and see them fail**
  Run: `node --test tests/bin-lib/engine/workspace.test.js tests/bin-lib/engine/checkpoint.test.js`
  Expected: the new `keepBuildStreams` tests FAIL (`keepBuildStreams is not a function`). The sweep test passes already; that is expected, because it pins an absence and `sweepEngine` does not change. Prove it discriminates by temporarily adding `kept-streams` to the sweep's walk in a scratch edit, seeing it go red, then reverting the scratch edit.
- [ ] **Step 4: Implement `keepBuildStreams`** in `plugin/bin/lib/engine/workspace.js`, beside `remove`. Inside one try: read the checkpoint (`null`, or a `null` branch -> `{ copied: 0, keptDir: null }`), then list `path.join(itemDir, 'workers')` (missing -> the same). Keep names matching `/^build-\d+-\d+\.(?:out|tally)\.jsonl$/` whose `fs.lstatSync(...).isFile()`. Only when at least one is kept, `fs.mkdirSync(keptDir, { recursive: true })`, then `fs.copyFileSync` each. The catch returns `{ failed: files.collapse(err && err.message, 200) }` (never `oneLine`, whose 80-character cut drops the path). Add a header-comment paragraph: what is kept, where, that it is copied before `remove`, and that no sweep deletes it.
- [ ] **Step 5: Run the tests and see them pass**
  Run: `node --test tests/bin-lib/engine/workspace.test.js tests/bin-lib/engine/checkpoint.test.js`
  Expected: PASS, 0 failures.
- [ ] **Step 6: Commit**
  `git add plugin/bin/lib/engine/workspace.js tests/bin-lib/engine/workspace.test.js tests/bin-lib/engine/checkpoint.test.js`, then `git commit -m "Add keepBuildStreams beside workspace.remove — copy an item's Build streams out (#6544)"`

### Task 2: Both ends keep the streams before removing the folder

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/accept.js`: `finish` (line ~245)
- Modify: `plugin/bin/lib/engine/end.js`: `endWithoutMerge` step 5 (line ~208), and step 5 in the header comment (line 40)
- Modify: `docs/engine-files.md`: one table row after the `items/{item}/.cloning-{hex}` row
- Test: `tests/bin-lib/engine/accept.test.js`
- Test: `tests/bin-lib/engine/end.test.js`

**Interfaces:**
- Consumes: `workspace.keepBuildStreams({ dir, itemDir, slug, number, branch })` from Task 1.
- Produces: nothing new for later tasks.

- [ ] **Step 1: Write the failing tests**
  - In `tests/bin-lib/engine/accept.test.js`: `AC1.1: an item that ends at Accept keeps its Build streams byte for byte`. Use `asked(t)`, then read every `build-*.out.jsonl` / `build-*.tally.jsonl` under `path.join(w.itemDir, 'workers')` into a name->Buffer map before `answer(w, '/answer accept')` and `run(w)`. Assert the map is non-empty (the fake world's Build wrote at least one stream). After the run, assert the folder is gone and `path.join(w.dir, 'kept-streams', 'widgets-7-' + run)` holds exactly those names with equal bytes, where `run` comes from the checkpoint's `branch` read before the answer. Also `AC7.1`: compare the events this run wrote, each with its `key` and `at` fields removed, field by field, against the same scenario run with `keepBuildStreams` stubbed to `{ copied: 0, keptDir: null }` via `t.mock.method(workspace, 'keepBuildStreams', …)` (a second world, so both runs start from the same state). Assert `deepStrictEqual` on those field-stripped event lists.
  - In `accept.test.js`: `AC5.1: a kill after the copy and before the removal copies again on the next pass with the same bytes and no fault`. Base it on the existing "a kill after the verdict's move removes the folder…" test: the first `renameSync` of `w.itemDir` throws. Assert that after the second run the kept files still equal the source bytes and no line containing `could not be kept` was printed.
  - In `tests/bin-lib/engine/end.test.js`: `AC2.1: an end without a merge keeps the Build streams (stop)` and the same for `take-out`, using `seeded(t)` with `workers/build-1-1.out.jsonl` and `workers/build-1-1.tally.jsonl` written into `w.itemDir`, `branch: 'item/7-1'`. After `endFor(s, reason)`, assert the item folder is gone and `kept-streams/widgets-7-1` holds both files with equal bytes. The take-out case seeds the checkpoint `extra` the existing take-out test uses.
  - In `end.test.js`: `AC3.1: a copy that fails prints one line, still removes the folder and returns today's result`. Write a regular file at `path.join(w.dir, 'kept-streams')`. Assert `endFor(s, 'stop')` returns the same `{ end, reason, text }` as the `AC9` test, the item folder is gone, and exactly one entry of `w.lines` contains `could not be kept`.
  - In `end.test.js`: `AC7.1: the events of an end are unchanged`: run `endFor(s, 'stop')` on a seeded world with streams and on one with `keepBuildStreams` stubbed to `{ copied: 0, keptDir: null }`. Assert the two event lists, each event with `key` and `at` removed, are `deepStrictEqual`.
- [ ] **Step 2: Run the tests and see them fail**
  Run: `node --test tests/bin-lib/engine/accept.test.js tests/bin-lib/engine/end.test.js`
  Expected: the new AC1/AC2/AC3/AC5 tests FAIL (no `kept-streams` folder; no `could not be kept` line). AC7 passes before and after; it pins an absence.
- [ ] **Step 3: Implement the two call sites**
  - `accept.js` `finish(s, verdict)`: before `workspace.remove(s.itemDir)`, call `workspace.keepBuildStreams({ dir: s.dir, itemDir: s.itemDir, slug: s.slug, number: s.number })` (the helper reads the branch itself and never throws), and on `failed` call `s.say(\`the Build streams could not be kept (${kept.failed}); the item's folder is removed all the same\`)`.
  - `end.js` step 5: the same call with `dir`, `itemDir`, `slug`, `number`, and `print(...)` with the same text, placed before `try { workspace.remove(itemDir) }`. Update header-comment step 5 to say the Build streams are copied to `kept-streams/` first.
  - `docs/engine-files.md`: add the row `| \`kept-streams/{repository name}-{issue number}-{run}/\` | In the engine's folder; an ended item's Build streams (\`build-*.out.jsonl\` and \`build-*.tally.jsonl\`), copied from \`items/{item}/workers/\` just before the item's folder is removed, at Accept or at an end without a merge. No sweep removes it, and no rule removes it yet | the engine | nothing in the engine; a person reading Build steps (#6519) |`.
- [ ] **Step 4: Run the tests and see them pass**
  Run: `node --test tests/bin-lib/engine/accept.test.js tests/bin-lib/engine/end.test.js tests/bin-lib/engine/engine-files-doc.test.js tests/bin-lib/engine/workspace.test.js`
  Expected: PASS, 0 failures.
- [ ] **Step 5: Commit**
  `git add plugin/bin/lib/engine/accept.js plugin/bin/lib/engine/end.js docs/engine-files.md tests/bin-lib/engine/accept.test.js tests/bin-lib/engine/end.test.js`, then `git commit -m "Keep an item's Build streams at Accept and at an end without a merge (#6544)"`

## Spec coverage

| Clause | Covered by |
|---|---|
| AC1 (Accept keeps streams byte for byte) | Task 1 `AC1.1` (helper), Task 2 `AC1.1` (Accept end) |
| AC2 (stop / take-out) | Task 2 `AC2.1` |
| AC3 (failed copy: one line, folder removed, same result) | Task 1 `AC3.1`, Task 2 `AC3.1` |
| AC4 (sweeps leave kept folder) | Task 1 `AC4.1` |
| AC5 (repeat pass) | Task 1 `AC5.1`, Task 2 `AC5.1` |
| AC6 (non-regular entries) | Task 1 `AC6.1` |
| AC7 (events unchanged) | Task 2 `AC7.1` |
| AC8 (doc row; stream size in PR body) | Task 2 Step 3 (doc row); the size goes into the PR body at wrap-up |

Waived AC4.2: `resume.sweepLeftovers` and the clone sweep take one item folder as their root (`resume.js` `sweepLeftovers({ itemDir, … })`, `workspace.js` clone sweep over `item`), so no test input can make them reach the engine folder's root; Task 1's sweep test carries a comment saying so.
Waived AC8.1: a documentation row and a PR-body sentence, not behavior. The doc row lands in Task 2 Step 3. The size is measured from existing replay Build streams on the maintainer's machine (no stream content is quoted) and written into the PR body by the orchestrator.

`plugin/bin/lib/engine/files.js` is read, not changed: `sweepEngine` walks only `items/` and `requests/` (spec Key Files names it for that reason).
