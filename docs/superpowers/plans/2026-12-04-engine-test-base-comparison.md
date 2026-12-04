# Engine Test Step Base Comparison Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** When the engine's Test step fails an item, run the tests on the item's base in the same environment. A red base counts no trip: the item waits at Test, and before it is tested again its branch is brought up to date with main.

**Architecture:** A new module, `plugin/bin/lib/engine/base-test.js`, holds the baseline command choice, the failing-line extraction, the `base-tests.json` cache, and the comparison itself. The comparison puts `work/` at the base (detached), calls `test-step.js`'s `runTest` with the base's tree, then returns the copy to the item's branch through `step-start.js`'s `ensureCopy`. `run-item.js`'s `testPhase` calls it after a failed item run, and at its start brings the branch up to date (`workspace.updateFromBase`) while `baseRed` is set. `workspace.js` gains three small git helpers; `checkpoint.js` gains one additive key.

**Tech Stack:** Node 20+ CommonJS, `node:test`, real git against a bare repository in the engine-world harness.

**Spec:** `.claude-tweaks/pipelines/2026-12-04T164418-spec-6572/work/6572-spec.md` (record #6572)

## Global Constraints

- The card key is `tests.baseline`, optional; when absent the base runs `tests.affected`.
- `tests.baseline` follows admit's `AFFECTED` rule: `/^[A-Za-z0-9._\/:=-]+( [A-Za-z0-9._\/:=-]+)*$/`. Breaking it is a setup wait at admit with the text `tests.baseline may hold only letters, digits and ._/:=-, in words one space apart`.
- This repository's card value: `npm test -- --full --exclude-from tests/loopback-suites.txt --exclude-from tests/sandbox-refused-suites.txt`.
- The cache file is `base-tests.json` in the engine's folder, `{ "v": 1, "entries": [...] }`. An entry is `{repo, base, command, version, outcome, lines, at}`, with at most 20 entries per repository (the oldest dropped first). A file that does not parse is replaced, never thrown over.
- The base output file is `items/{item}/base-test.out`.
- The checkpoint key is `baseRed`: `null` or `{base, command}` (strings).
- A failing-test line is a line whose start, after leading whitespace is trimmed, is `not ok ` or `✖ `. At most 3 are quoted.
- No new event kind. A red base is a `waiting` event with reason `setup` at `test · affected`.
- No module under `lib/engine/` other than `worker.js` loads `child_process`; git goes through `workspace.js`'s hardened `caller`.
- Do not touch `plugin/bin/lib/engine/answers.js` or `plugin/bin/lib/engine/holds.js`: a sibling session is changing them (#6573–#6575).


Waived plugin/bin/lib/engine/test-step.js: read only. Task 4 calls `runTest` with its existing `command` parameter, which overrides the card's `tests.affected`, so the base run needs no new parameter.
Waived plugin/bin/lib/engine/merge.js: read only. Task 5 calls `conflictTrip(s, cp, { files, where, tripBack, materialOf })` with its existing signature.

### Rules from the governing project skills (quoted verbatim)

- `engine-crash-and-signal-tests`: "A crash point is every atomic write and every process start (`git`, `gh`, the worker, the test command)." "A new move goes through `mv`, never a checkpoint write followed by its own event append." "The merge answer's update in `answers.js` puts `updating` (through `beforePush`) before the push, so a branch head equal to it is the engine's own push and not a hand change." "Each such call is a crash point in the enumeration above: stop after it and before its move, and assert one comment, one push and one closed or opened pull request."
- `engine-output-path-scrubbing`: "`waitFor` scrubs twice from the same input: `s.scrub` for the event, `s.sayScrub` for the line. Text that a caller already passed through `s.scrub` reaches the terminal as `<engine folder>/...`, and the person cannot act on it." "Assert the scrubbed path with the platform's separator": "Build the expected event text with `path.join('<engine folder>', 'allowance.json')` and the expected line with `path.join(dir, 'allowance.json')`, never a literal `/`."
- `versioned-contract-release-fixture`: "Every validator accepts unknown extra fields (`shapes.js` header), which is what makes adding a field safe for a copied older validator." "`gained required field X` | Make X optional: add it to `FIELD_TYPES` and leave the required list alone". `tests.baseline` is never added to `PROJECT_CARD_SECTIONS.tests`.
- `engine-github-call-naming`: this change adds no new GitHub call name. It uses `pulls.branchHead` and `s.github.defaultBranch`, and `updateFromBase`'s existing `git fetch` and push. If an implementer needs another call, it goes through that skill's call table.
- `headless-worker-launch`: the base run goes through `runTestCommand` through `runTest` and nothing else, so no allow rule, deny rule or sandbox key changes.
- `engine-replay-harness`: does not apply. Its scored functions (`implementPhase`, `checksPhase`, `conventionTrip`, `reviewPhase`) are not touched, nor are briefs or `docs/workers/`.

### Spec coverage map

| Clause | Test |
|---|---|
| AC1.1, AC1.2, AC1.3 | Task 4 `AC1: a red base counts no trip` |
| AC2.1, AC2.2 | Task 4 `AC2: a green base trips back as today` |
| AC3.1, AC3.2, AC3.3, AC3.4 | Task 4 `AC3: the base runs tests.baseline when the card has it, else tests.affected` |
| AC4.1, AC4.2 | Task 4 `AC4: the working copy is back at the item's commit after ...` |
| AC5.1, AC5.2, AC5.3, AC5.4 | Task 4 `AC5: a second failure on the same base starts no base run`; Task 2 `record and lookup round trip by the whole key; any part changed misses`, `an unparseable base-tests.json is replaced, not thrown` |
| AC6.1, AC6.2, AC6.3, AC6.4 | Task 5 `AC6: after main moved, the branch is brought up to date and Test runs on the merge` |
| AC7.1, AC7.2, AC7.3 | Task 5 `AC7: main not moved — tested again on the same commit; a second red waits with no base run` |
| AC8.1 | Task 5 `AC8: an update that conflicts takes the conflict trip` |
| AC9.1 | Task 6 `AC9: an item waiting on a red base keeps the rest of its repository queued` |
| AC10.1, AC10.2, AC10.3 | Task 6 `AC10: a kill at each write and process start of the comparison resumes into a repeated Test with no trip`, `a kill during the base run repeats Test on the item's commit`; Task 5 `a kill between beforePush and the push merges again and pushes once`, `a base run killed while baseRed is set leaves no detached copy for the update`, `a kill after the update push takes the pushed merge on` |
| AC11.1, AC11.2, AC11.3 | Task 1 `project card: tests.baseline is optional and must be a string`, `setup: a tests.baseline outside the allowed characters waits` |
| AC12.1 | Task 6 `engine-files-doc.test.js` path list, and Task 1's doc paragraph |
| AC12.2 | `/build` Common Step 5's verification (the full suite); not a task step |

## Review Focus

1. A kill while `work/` is detached at the base must never let Review read the base tree. The Test restart path repeats Test on the item's commit (Task 6 test `a kill during the base run repeats Test on the item's commit`).
2. A kill after the update merge was pushed but before the checkpoint move must adopt the pushed merge commit, not merge again and push non-fast-forward (Task 5 test `a kill after the update push takes the pushed merge on`).
3. After the update, `cp.base` must name the merged main head; otherwise Review's diff (`diffText(base, commit)`) shows main's changes as the item's (Task 5 test asserts the diff against the new base holds only the item's file).
4. The existing tests that queue item failures keep their meaning: the world's base runner defaults to `passed`, so a failure still trips back (Task 3 harness seam; the existing `tests-failed` tests stay unchanged and green).
5. A base run that is itself a setup fault (`launch-error`) or interrupted must neither count a trip nor read as red (Task 4 tests).

---

### Task 1: The `tests.baseline` card key

**Files:**
- Modify: `plugin/bin/lib/engine/shapes.js` (`validateProjectCard`)
- Modify: `plugin/bin/lib/engine/admit.js` (after the `tests.affected` `AFFECTED` check, about line 264)
- Modify: `.claude-tweaks/project-card.yml` (under `tests:`)
- Modify: `plugin/engine/examples/project-card.yml` (a commented `# baseline:` line under `tests:`)
- Modify: `docs/engine-files.md` (the rule paragraph after `Engine values`)
- Test: `tests/bin-lib/engine/shapes.test.js`
- Test: `tests/bin-lib/engine/admit.test.js`

**Interfaces:**
- Produces: `card.tests.baseline` — an optional string on a valid card.

Proof(public-contract): Task 1's `validateProjectCard` test accepts a card with and without `tests.baseline`. The existing `engine-files-doc.test.js` pin keeps the `project card tests` required row at `affected`, `full`, so the new key is optional and a card from before this change still validates. An engine of the previous release reads a card carrying the key unchanged, because the validator accepts keys it does not know (`shapes.js` header: "accepts unknown extra fields").

- [ ] **Step 1: Write the failing tests**

In `shapes.test.js`, test `project card: tests.baseline is optional and must be a string`. It asserts that `validateProjectCard` returns `ok: true` for the existing valid card and for the same card with `tests.baseline: 'npm test -- --full'`, and `ok: false` with an error `tests.baseline must be a string` for `tests.baseline: 5`.

In `admit.test.js`, test `setup: a tests.baseline outside the allowed characters waits`. It uses the file's `cardWith(CARD.replace('full: ci', 'baseline: "npm test && ls"\n  full: ci'))` and asserts `[r.ok, r.waiting] === [false, 'setup']`, with `r.text` including `tests.baseline may hold only`. The same card with `baseline: npm test -- --full` gives `ok: true`.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node tools/run-tests.js tests/bin-lib/engine/shapes.test.js tests/bin-lib/engine/admit.test.js`
Expected: FAIL after Step 1. The `5` card validates, and the `&&` card is admitted.

- [ ] **Step 3: Implement**

In `validateProjectCard`, after the sections loop: when `card.tests` is an object and `'baseline' in card.tests` and the value is not a string, push `tests.baseline must be a string`. In `admit.js`, when `card.tests.baseline !== undefined && !AFFECTED.test(card.tests.baseline)`, return `setup('tests.baseline may hold only letters, digits and ._/:=-, in words one space apart')`.

Add `baseline: npm test -- --full --exclude-from tests/loopback-suites.txt --exclude-from tests/sandbox-refused-suites.txt` to this repository's card, with a trailing comment saying it is what the Test step runs on the base when the item's tests fail. Add a commented `# baseline: npm test -- --full` line to the example card.

In `docs/engine-files.md`, after the `tests.affected` rule paragraph, add one paragraph. It says `tests.baseline` is optional, follows the same rule, is the command the Test step runs on the item's base when `tests.affected` fails (else `tests.affected`), and should run the suite whole when `tests.affected` selects tests by the change.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `node tools/run-tests.js tests/bin-lib/engine/shapes.test.js tests/bin-lib/engine/admit.test.js tests/bin-lib/engine/engine-files-doc.test.js tests/bin-lib/engine/project-card.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add plugin/bin/lib/engine/shapes.js plugin/bin/lib/engine/admit.js .claude-tweaks/project-card.yml plugin/engine/examples/project-card.yml docs/engine-files.md tests/bin-lib/engine/shapes.test.js tests/bin-lib/engine/admit.test.js
git commit -m "Add the optional tests.baseline card key — the command the Test step runs on the base (refs #6572)"
```

### Task 2: Base-test helpers: command, failing lines, cache, engine version, checkpoint key

**Files:**
- Create: `plugin/bin/lib/engine/base-test.js`
- Modify: `plugin/bin/lib/engine/files.js` (export `engineVersion`)
- Modify: `plugin/bin/lib/engine/status.js` (its `version()` returns `files.engineVersion()`; drop its own `PLUGIN_JSON` read)
- Modify: `plugin/bin/lib/engine/checkpoint.js` (`ADDITIVE.baseRed`)
- Test: `tests/bin-lib/engine/base-test.test.js`
- Test: `tests/bin-lib/engine/checkpoint.test.js`

**Interfaces:**
- Produces, from `base-test.js`:
  - `baselineCommand(card) -> string`
  - `failingLines(output: string, max = 3) -> string[]` (each passed through `files.collapse(line, 160)`)
  - `cacheFile(dir) -> string`
  - `lookup(dir, key) -> {outcome, lines} | null`
  - `record(dir, key, {outcome, lines}, nowMs) -> void`
  - `outFile(itemDir) -> string`
  - `MAX_PER_REPO = 20`

  where `key` is `{repo, base, command, version}`.
- Produces, from `files.js`: `engineVersion() -> string`, the `version` of `plugin/.claude-plugin/plugin.json` read relative to `files.js`, `'unknown'` when unreadable. This deliberately departs from the spec's Technical Approach ("the installed version the engine already reads for its own update check"). The sandbox profile and test launch that make the environment are the running code's, and an engine that sees a newer installed version exits at its next version check (`loop.js`), so the running version is the one a verdict belongs to. `installedVersionOf` also needs the loop's `deps`, which `engine once` items lack. Logged for Common Step 4.5 as an update-the-spec deviation.
- Produces, from `checkpoint.js`: `baseRed` accepted as `null` or `{base: string, command: string}`.

- [ ] **Step 1: Write the failing tests**

`base-test.test.js`:

- `baselineCommand prefers tests.baseline and falls back to tests.affected`: `{tests:{affected:'a', baseline:'b'}}` → `'b'`; `{tests:{affected:'a'}}` → `'a'`; `baseline: ''` → `'a'`.
- `failingLines picks not ok and ✖ lines, trimmed, at most max`: `'ok 1\nnot ok 2 - x\n  ✖ y (3ms)\nnot ok 4\nnot ok 5\n'` → `['not ok 2 - x', '✖ y (3ms)', 'not ok 4']`; `''` → `[]`.
- `record and lookup round trip by the whole key; any part changed misses`: record `{repo:'a/b', base:'c1', command:'t', version:'1'}` as `{outcome:'failed', lines:['not ok 1']}`, then look it up. Each of the four fields changed in turn gives `null`.
- `record keeps at most 20 per repository, the oldest dropped`: after 21 records for `a/b` with distinct bases, the first base misses and the 21st hits. A record for `c/d` is untouched.
- `an unparseable base-tests.json is replaced, not thrown`: write `{` to `cacheFile(dir)`. Then `lookup` returns `null`, and a following `record` and `lookup` hit.

`checkpoint.test.js`: in the existing round-trip test style, `baseRed` of `{base:'a', command:'b'}` and `null` round trip. `baseRed: 5` and `{base:'a'}` are refused with `/baseRed must be/`.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node tools/run-tests.js tests/bin-lib/engine/base-test.test.js tests/bin-lib/engine/checkpoint.test.js`
Expected: FAIL. `Cannot find module` for base-test.js; the checkpoint accepts `baseRed: 5`.

- [ ] **Step 3: Implement** the signatures above. `record` reads the file (`files.readText` plus `JSON.parse` in a try, falling back to `{v:1, entries:[]}`), drops an entry with the same key, appends `{...key, outcome, lines, at: isoOf(nowMs)}`, keeps the last `MAX_PER_REPO` for `key.repo`, and writes with `files.writeJsonAtomic`. `status.js` keeps its `engine ${version()}` line unchanged in output.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `node tools/run-tests.js tests/bin-lib/engine/base-test.test.js tests/bin-lib/engine/checkpoint.test.js tests/bin-lib/engine/status.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add plugin/bin/lib/engine/base-test.js plugin/bin/lib/engine/files.js plugin/bin/lib/engine/status.js plugin/bin/lib/engine/checkpoint.js tests/bin-lib/engine/base-test.test.js tests/bin-lib/engine/checkpoint.test.js
git commit -m "Add the base-test helpers and the baseRed checkpoint key (refs #6572)"
```

### Task 3: Workspace helpers and the world's base runner

**Files:**
- Modify: `plugin/bin/lib/engine/workspace.js` (three functions, exported)
- Modify: `tests/bin-lib/engine/engine-world.js` (`w.testRunner` routes base runs)
- Test: `tests/bin-lib/engine/workspace.test.js`

**Interfaces:**
- Produces, from `workspace.js`:
  - `detachAt({exec, github, workDir, commit}) -> void`: `checkHex`, `assertNoNestedRepo`, `clearIndexLock`, then `checkout -f --detach {commit}`.
  - `setBaseRef({exec, github, workDir, base}) -> void`: `update-ref refs/engine/base {base}`.
  - `secondParent({exec, github, workDir, commit}) -> string`: `rev-parse --verify {commit}^2`.
- Produces, in engine-world: a run whose working copy's `.git/HEAD` does not start with `ref:` is a base run. It takes from `w.baseQueue` (default `{}`, meaning passed), its options are pushed to `w.baseRuns`, and everything else stays as today's `w.testQueue` and `w.testRuns`.

- [ ] **Step 1: Write the failing tests** in `workspace.test.js`, using that file's real-git fixtures:
  - `detachAt puts HEAD at the commit, detached, and the tree is the commit's`. Afterwards `headTree` equals the base commit's tree, and `symbolic-ref -q HEAD` exits 1.
  - `setBaseRef moves refs/engine/base`.
  - `secondParent names a merge commit's second parent`, on a merge made by `updateFromBase` in the fixture.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node tools/run-tests.js tests/bin-lib/engine/workspace.test.js`
Expected: FAIL after Step 1 (`detachAt is not a function`).

- [ ] **Step 3: Implement** the three functions and the world's routing, as the Interfaces block says.

- [ ] **Step 4: Run:** `node tools/run-tests.js tests/bin-lib/engine/workspace.test.js tests/bin-lib/engine/run-item.test.js tests/bin-lib/engine/once.test.js tests/bin-lib/engine/step-start.test.js`. Expected: PASS. No base run happens yet, so the existing suites are unchanged.

- [ ] **Step 5: Commit**

```bash
git add plugin/bin/lib/engine/workspace.js tests/bin-lib/engine/engine-world.js tests/bin-lib/engine/workspace.test.js
git commit -m "Add detachAt, setBaseRef and secondParent to the engine workspace; route base runs in the test world (refs #6572)"
```

### Task 4: Compare with the base after a failed Test

**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/base-test.js` (`compareWithBase`)
- Modify: `plugin/bin/lib/engine/run-item.js` (`testPhase`; `tripBack`'s move also writes `baseRed: null` when `cp.baseRed` is set)
- Test: `tests/bin-lib/engine/run-item.test.js`

**Interfaces:**
- Consumes: Task 2's helpers, Task 3's `detachAt`, `runTest` from `test-step.js`, `ensureCopy` from `step-start.js`, `workspace.restoreTree` and `workspace.headTree`.
- Produces: `compareWithBase(s, cp, { tree, command, version, testCtx, runTestCommand }) -> Promise<{ verdict: 'red'|'green'|'setup'|'interrupted', lines: string[], cached: boolean, detail: string|null, reason: string|null, ran: boolean }>`. `testCtx` is the `ctx` `testPhase` already hands `runTest`. On a cache hit it starts nothing (`ran: false`). Otherwise:
  1. `detachAt` `cp.base`.
  2. `runTest` with the base's head tree and `command`.
  3. In a `finally`, `ensureCopy(s, cp)` then `restoreTree(tree)`, so the working copy is back on the item's branch, commit and tree after any outcome or throw.
  4. A setup fault gives `setup`, and interrupted gives `interrupted`; neither is recorded in the cache.
  5. Otherwise write `outFile(s.itemDir)` with the output, `record` the verdict, and answer `red` for `failed` or `green` for `passed`.

`testPhase`, when the item's run is `failed` and `cp.base` is a string:

- **`green`:** today's `tripBack`.
- **`red`:**
  - `put(s, { engine: null, baseRed: { base: cp.base, command } })`.
  - Then `waitSetup(s, text, AFFECTED, { suffix })`. `text` is `the base ${cp.base.slice(0,7)} fails ${command} on this machine too, so the failure is the setup's, not the item's; no trip was counted: ${lines.join('; ') || 'no failing test line in its output'}`. `suffix` is ` · the base's output: ${outFile} · its verdict is kept in ${cacheFile}; remove that entry to test the base again`.
  - Both are passed unscrubbed: `waitFor` scrubs the event.
- **`setup`:** `put(s, {engine: null})`, then `waitSetup(s, detail, AFFECTED)`.
- **`interrupted`:** the same `interrupted` move today's item stop makes.

With no `cp.base`, it is today's `tripBack`. A Test pass's move writes `baseRed: null` when it is set. A base run that throws (a `detachAt` or `ensureCopy` git failure; `runTest` itself turns a runner throw into a setup fault) propagates out of `testPhase` exactly as a throw from the item run does today. `failure()` turns a `WorkspaceError` into a setup wait at the checkpoint, `engine` stays for the restart path, and no trip is counted. The AC4 throw case asserts the setup wait and `roundTrips` 0 as well as the restored copy.

- [ ] **Step 1: Write the failing tests** in `run-item.test.js`, with the world's queues:
  - `AC1: a red base counts no trip`.
    - Queue: `w.testQueue` gets `{result:{outcome:'failed', output:'not ok 1 - x\n'}}`, and `w.baseQueue` gets `{result:{outcome:'failed', output:'not ok 1 - x\n✖ y\n'}}`.
    - Result: `r.end === 'waiting'` and `r.reason === 'setup'`.
    - No `sent-back` event is written.
    - The checkpoint keeps `roundTrips` 0 and `visit` 1, its `last` is `build·commit`, and `baseRed.base === cp.base`.
    - One `waiting` event at `test.affected` has text holding the base's 7-char sha and `not ok 1 - x; ✖ y`.
  - `AC2: a green base trips back as today`. The base queue is left at its default. Expect one `sent-back:test.affected#1:tests-failed`, `roundTrips` 1, and material `failing-output` equal to the item's output.
  - `AC3: the base runs tests.baseline when the card has it, else tests.affected`. Check `w.baseRuns[0].command` for both cards (`w.files` card text with and without `baseline:`), and `w.testRuns[0].command === 'npm test'` for both.
  - `AC4: the working copy is back at the item's commit after a green, a red, a throwing and a setup-fault base run`. After each, `git rev-parse HEAD` in `w.workDir` equals `cp.commit`, `symbolic-ref HEAD` is the item branch, and `write-tree` equals the commit's tree.
  - `AC5: a second failure on the same base starts no base run`. After the AC1 wait, run again with one more failed item result queued. Expect `w.baseRuns.length === 1`, waiting again, and no `sent-back`.
  - `a base run that is a setup fault waits on setup and counts no trip`: the base queue gets `{result:{outcome:'failed', reason:'launch-error', detail:'sandbox-exec exit 71'}}`.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node tools/run-tests.js tests/bin-lib/engine/run-item.test.js`
Expected: FAIL after Step 1. AC1 sees a `sent-back` event, and `baseRuns` is empty.

- [ ] **Step 3: Implement** `compareWithBase` and the `testPhase` branches above. The version is `files.engineVersion()`, the command is `baselineCommand(admitted.projectCard)`, and `runTestCommand` is `s.deps.runTestCommand`.

- [ ] **Step 4: Run:** `node tools/run-tests.js tests/bin-lib/engine/run-item.test.js tests/bin-lib/engine/once.test.js tests/bin-lib/engine/step-start.test.js tests/bin-lib/engine/engine-cli.test.js tests/bin-lib/engine/test-step.test.js`. Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add plugin/bin/lib/engine/base-test.js plugin/bin/lib/engine/run-item.js tests/bin-lib/engine/run-item.test.js
git commit -m "Compare a failed Test with the item's base — a red base waits on setup and counts no trip (refs #6572)"
```

### Task 5: Bring the branch up to date before testing again while the base is red

**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/run-item.js` (`testPhase` start; a helper `updateFromMain(s, cp)` beside it)
- Test: `tests/bin-lib/engine/run-item.test.js`

**Interfaces:**
- Consumes: `workspace.updateFromBase`, `workspace.setBaseRef`, `workspace.secondParent`, `pulls.branchHead`, `merge.conflictTrip`, `ensureCopy`, `PUSH_REFUSED_SUFFIX`.
- Produces: `updateFromMain(s, cp) -> Promise<null | result>`, called at the top of `testPhase` after `accountFor` when `cp.baseRed` is set.
  - **First, a recorded `updating`:**
    - When `cp.updating` is a string, read `pulls.branchHead(s.github, s.slug, cp.branch)`.
    - If it equals `cp.updating`, take that commit on: `ensureCopy(s, {...cp, commit: it, pushed: true})`, then do the `merged` move below with it.
    - If it equals `cp.commit`, clear `updating` and go on. The `ensureCopy` below drops a local merge the push never carried.
    - Otherwise answer `waitSetup(s, 'the branch {branch} moved on GitHub while the engine brought it up to date, and not by the engine', AFFECTED)`.
  - **Always `ensureCopy(s, cp)` first**, as `answers.js`'s `carryMerge` does, so `work/` is on `cp.branch` at `cp.commit`. This covers a copy a killed base run left detached at the base, and an unpushed local merge a kill left at HEAD.
  - **Then `updateFromBase`** with `branch: cp.branch`, `baseRef: s.github.defaultBranch(s.slug)` and `beforePush: (c) => put(s, { updating: c })`:
    - **`current`:** `put(s, { updating: null })`, then null; Test runs on the same commit.
    - **`merged` and pushed:**
      - `base = secondParent(r.commit)`, then `setBaseRef(base)`.
      - `put(s, { commit: r.commit, base, pushed: true, startTree: headTree, baseRed: null, updating: null })`.
      - Say `test · affected      main moved: {branch} brought up to date at {sha7}; tested again, no trip counted`.
      - Answer null; `testPhase` re-reads the checkpoint and tests the new commit in the same pass.
    - **`merged` not pushed:** `waitSetup(s, r.detail || 'the branch {branch} could not be pushed', AFFECTED, { suffix: PUSH_REFUSED_SUFFIX })`.
    - **`conflict`:** `put(s, { baseRed: null })`, then `merge.conflictTrip(s, checkpoint.readCheckpoint(s.itemDir), { files: r.files, where: AFFECTED, tripBack, materialOf })`.

- [ ] **Step 1: Write the failing tests** in `run-item.test.js`. Move trunk the way `merge.test.js`'s `trunkCommit` does (copy the four-line helper into this file):
  - `AC6: after main moved, the branch is brought up to date and Test runs on the merge`.
    - Setup: reach the AC1 wait, commit on trunk (a new file `t.txt`), queue a passing item run, and stop the world after Test passes with the existing `beforeStep`/`untilMerge` pattern.
    - The remote item branch head is a merge commit whose second parent is the new trunk head.
    - `cp.commit` is that merge, `cp.base` is the trunk head, and `baseRed` is null.
    - One `finished:test.affected#1=passed`, no `sent-back`, `roundTrips` 0.
    - `git diff --name-only {cp.base} {cp.commit}` in the working copy lists only the item's `src/a.js`.
  - `AC7: main not moved — tested again on the same commit; a second red waits with no base run`. Expect `cp.commit` unchanged, `w.baseRuns.length === 1`, waiting, and no `sent-back`.
  - `AC8: an update that conflicts takes the conflict trip`: trunk edits `src/a.js` on the same line. Expect one `sent-back:test.affected#1:conflict`.
  - `a kill between beforePush and the push merges again and pushes once`. Wrap `w.exec` so the first git `push` after the AC1 wait throws before running it. Expect `cp.updating` set and the remote head still `cp.commit`. The next run lands one merge commit on the remote; the push list holds exactly one item-branch push after the kill, and Test passes.
  - `a base run killed while baseRed is set leaves no detached copy for the update`. After the AC1 wait, remove the `base-tests.json` entry, queue a failed item run and a hanging base run (`{hang: true}`), and run. A second engine then runs with main moved, and the update succeeds (no `the working copy is not on` fault).
  - `a kill after the update push takes the pushed merge on`. Wrap `w.exec` so the first git `push` after the AC1 wait throws `killed here` after it ran, as `merge.test.js` line 1004 does. Expect `cp.updating` to equal the remote head. The next run takes it on: no second merge, `cp.commit` is that head, and Test passes.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node tools/run-tests.js tests/bin-lib/engine/run-item.test.js`
Expected: FAIL after Step 1. AC6's remote head is still the pre-merge commit.

- [ ] **Step 3: Implement** `updateFromMain` and its call.

- [ ] **Step 4: Run:** `node tools/run-tests.js tests/bin-lib/engine/run-item.test.js tests/bin-lib/engine/merge.test.js tests/bin-lib/engine/step-start.test.js`. Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add plugin/bin/lib/engine/run-item.js tests/bin-lib/engine/run-item.test.js
git commit -m "Bring an item up to date with main before testing it again while its base is red (refs #6572)"
```

### Task 6: Kills, the queued sibling, and the docs

**Files:**
- Modify: `docs/engine-files.md` (Paths rows for `base-tests.json` and `items/{item}/base-test.out`; `baseRed` in the checkpoint's additive-key paragraph, with its meaning)
- Test: `tests/bin-lib/engine/run-item.test.js`
- Test: `tests/bin-lib/engine/admit.test.js`
- Test: `tests/bin-lib/engine/engine-files-doc.test.js`

- [ ] **Step 1: Write the failing tests**
  - `run-item.test.js`, `AC10: a kill at each write and process start of the comparison resumes into a repeated Test with no trip`. This is the `engine-crash-and-signal-tests` enumeration.
    - Wrap the seams `exec`, `runTestCommand` and the `files.js` writes (`writeAtomic`, `writeJsonAtomic`) for the AC1 path, and run once to count the crash points between the item run's end and the wait.
    - Then, for each point, kill there with a throwing seam. For an await, use the never-settling run.
    - Start a second engine on the same folder with a passing item run queued, and assert:
      - the run that follows repeats Test on `cp.commit` on the item branch;
      - `roundTrips` is 0;
      - there is no `sent-back`;
      - at most one `waiting` event per started wait.
    - Commit the enumerated points as one data-driven test.
  - `run-item.test.js`, `a kill during the base run repeats Test on the item's commit`.
    - The base queue gets `{hang: true}`, so the engine is killed while `work/` is detached at the base.
    - A second world run on the same folder (the file's existing kill-and-resume pattern) queues a passing item run. Its `act` records `git rev-parse HEAD` and `git symbolic-ref HEAD` of `opts.workingCopy`.
    - Assert that the recorded HEAD is the item's commit on its branch.
    - Assert one `interrupted:test.affected` with reason `engine-restart`, no `sent-back`, and `roundTrips` 0.
  - `admit.test.js`, `AC9: an item waiting on a red base keeps the rest of its repository queued`: `seedItem(w, 61, { ends: [], last: { station: 'build', step: 'commit', try: 1 }, baseRed: { base: 'a'.repeat(40), command: 'npm test' } })` gives `[r.ok, r.queued] === [false, true]` and text `acme/widgets#61 is being worked`.
  - `engine-files-doc.test.js`: add `'base-tests.json'` and `'base-test.out'` to the AC5.1 path list.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node tools/run-tests.js tests/bin-lib/engine/run-item.test.js tests/bin-lib/engine/admit.test.js tests/bin-lib/engine/engine-files-doc.test.js`
Expected: FAIL after Step 1 on the doc's missing paths; the kill and AC9 tests may already pass and are kept as the proofs AC9 and AC10 ask for.

- [ ] **Step 3: Write the docs rows.** `base-tests.json`: in the engine's folder; the Test step's base verdicts, `{v, entries}`, written and read by the engine. `items/{item}/base-test.out`: the last base run's output, written by the engine and read by a person. `baseRed`: `null` or `{base, command}`. It means the item's last Test failed and so did its base on this machine. It is cleared by a Test pass, by the update that brings main in, and by any trip back. Widen the `updating` sentence to say it is also written by that update, before its push, with the same meaning: a repeat takes that commit as the branch's head.

- [ ] **Step 4: Run:** `node tools/run-tests.js tests/bin-lib/engine/run-item.test.js tests/bin-lib/engine/admit.test.js tests/bin-lib/engine/engine-files-doc.test.js tests/bin-lib/engine/checkpoint.test.js`. Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add docs/engine-files.md tests/bin-lib/engine/run-item.test.js tests/bin-lib/engine/admit.test.js tests/bin-lib/engine/engine-files-doc.test.js
git commit -m "Prove a killed base run and a queued sibling; document base-tests.json, base-test.out and baseRed (refs #6572)"
```
