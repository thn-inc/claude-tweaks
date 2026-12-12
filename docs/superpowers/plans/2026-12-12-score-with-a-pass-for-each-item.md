# Score with a pass for each item — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The replay score harness (`tools/engine-replay-score.js`) gives every item a pass or a fail by walk 0's rule, takes the engine's trips back to Build so an item can get that far, lays the merged change's own tests over the route's tree (printed, never part of the pass), gains `--route` and `--items`, and prints the walk-0 score block on stderr.

**Architecture:** `score-item.js` keeps mirroring `run-item.js` by hand: its `score` loop now follows `testPhase`'s `tests-failed` trip and `routePhase`'s `finding` trip through `tripBack`'s one counter against `proc.roundTrips`, as `buildVisits` already follows `conventionTrip`. The verdict is one pure function, `passOf`, and the route's stations map to harness steps through one table, `STATIONS`. A new `merged-tests.js` derives the merged test files and lays them over; a new `block.js` renders the block; the CLI parses the flags, selects items by the new optional `size` file, reads `weights.json`, and writes the stamp only for the default run.

**Tech Stack:** Node 18+ CommonJS, `node:test`, the engine's own modules under `plugin/bin/lib/engine/`, real git in throwaway repositories, fake worker launcher and test runner in tests.

**Spec:** `.claude-tweaks/pipelines/2026-12-12T141314-spec-7008/work/7008-spec.md` (record #7008)

## Global Constraints

- The limit is read from `proc.roundTrips` (2 today), never written as a number in the harness.
- Reason names come from the engine: `convention-not-read`, `tests-failed`, `finding` (`shapes.SENT_BACK_REASONS`); material keys are the engine's: `failing-output` (run-item.js `testPhase`) and `finding` = `findings.findingMaterial(doc)` (run-item.js `routePhase`).
- The held text for a trip past the limit is exactly `a third trip back to build would be needed ({reason})`.
- The five failing conditions, in this order, with these exact `failed` strings: `held: {why}`, `given back`, `a visit ended at the ceiling`, `the Test step failed`, `a finding left as is`.
- Usage line, exactly: `usage: node tools/engine-replay-score.js <replay set> [--route <name>] [--items small|medium]`.
- Route errors, exit 2: `no route {name} in the process data`; `the harness cannot replay the station {station} of the route {name} yet`.
- Size file: name `size`, words `small` and `medium` exactly; text trimmed; anything else is not run with `size holds neither small nor medium`.
- Non-default runs print `no stamp written: one stamp for each route is not in this release` and write no stamp.
- `mergedTests` is `passed`, `failed`, or `not laid over: {first line of why}` (first line cut to 200 characters, through `scrubOf`). No-test reason, exactly: `not laid over: the merged change touches no test file`; binary: `not laid over: a binary test file`.
- Never touch `tools/engine-replay-score/stamp.js` or `tests/bin-lib/engine/scored-stamp.test.js` (guarded). No test starts a real worker: use the existing fakes (`launchWorker`, `runTestCommand`, `runInstallCommand`).
- Quoted from `.claude/skills/engine-replay-harness/SKILL.md` (verbatim): "A decision the harness must take as the engine does (what a try's end means, which documents a trip hands over) goes into a shared engine module that both call." / "A change to the order (a new trip reason, a new phase between Build and Test, a different round-trip limit) is made in the matching mirror in the same change." / "Each mirror's comment names the engine function it follows." / "| Copying a piece of `run-item.js` into the harness | The copy drifts, and the harness scores tries the engine would not take |"
- Quoted from `.claude/skills/engine-output-path-scrubbing/SKILL.md` (verbatim): "Scrub once, at the edge. Every printed line goes through the CLI's `say` and `warn`, and `scoreItem` scrubs what it returns (the line through `scrubDeep`, a not-run reason through the scrubber itself). The engine modules the tool calls get an identity scrub (the `github` stand-in in `score`), because a second scrubber inside would relabel paths the edge scrubber names."
- `.claude/skills/headless-worker-launch/SKILL.md`'s replay rule (no ref, remote or object after the base) is untouched: the lay-over runs after every worker has ended and reads `merged.diff` from the replay set, never fetches anything into the clone.

## Decisions the spec leaves open (taken here)

- `passOf(line)` judges the printed line (Planning Decisions, row 1): the line gains `testsLastTime` (the last Test step passed; `false` when no Test ran), placed after `trips`, so a later part judges a kept line with the same code.
- AC2.2 writes `failed: "held: third trip back"` as shorthand; the test asserts the Deliverable's exact form `held: a third trip back to build would be needed (finding)`, which contains it.
- A Build held after a visit (gap card, last-try ceiling, no valid card) and an item held at a trip past the limit are still tested and reviewed once on the tree they left, as the harness does today ("held is scored all the same"); no further trip is taken.
- The engine's base comparison before a `tests-failed` trip (run-item.js `baseTest.compareWithBase`, #6572) is not mirrored: the harness takes the trip on every failing Test, as the spec states. A red base keeps failing and ends held, so no item passes more because of it. The mirror's comment says so.
- An empty Build (no change) takes no lay-over: `mergedTests: "not laid over: Build left no change"`.
- The block's pieces lines are not built (today's small route reports none; the medium route's parts add them). The set line reads `the set: {n} items ({s} small, {m} medium), under version control` or `..., not under version control` (the example's "in the maintainer's own workspace" is not knowable by the tool and is left out).
- Column layout: a cell is padded to its width when it fits with its gap, else followed by the gap: label width 40 gap 4, run cells width 13 gap 2, points cell width 9 gap 2. This reproduces walk 0's example rows exactly.

## Review Focus

- A `size` file with a trailing newline or CRLF (`medium\r\n`) must read as `medium` (Task 1 test).
- An item whose merged diff renames a test file to a non-test path, or a non-test file to a test path: only test paths at their merged location are written; a removed old test path is removed (Task 4 test).
- A merged test path whose first line of failure names the scratch folder must print `<scratch>`, never the absolute path (Task 4 test).
- `--route` given twice, `--route` with no value, or an unknown flag: exit 2 with the usage line (Task 6 test).
- A run where every item is not run: the block still prints, its median and cost read `-` (Task 5 test).

---

### Task 1: The optional size file

**Files:**
- Modify: `tools/engine-replay-score/replay-set.js`
- Test: `tests/engine-replay-score/replay-set.test.js`

**Interfaces:**
- Produces: `readItem` results carry `size: 'small' | 'medium'` (also on a not-run result whose size was read) and, on a usable item, `diff` (the merged diff text). An item whose `size` cannot be read (other than ENOENT) or holds another word is `{ name, notRun }` with no `size`.

- [ ] **Step 1: Write the failing tests** in `replay-set.test.js`, using the file's existing fixture helpers:
  - `'size: an absent size file is small; small and medium are read, trimmed'` — folders with no `size`, `size` = `"small\n"`, `size` = `"medium\r\n"` → `size` `'small'`, `'small'`, `'medium'`.
  - `'size: any other word is not run'` — `size` = `"large"` → `{ notRun: 'size holds neither small nor medium' }` and no `size` key.
  - `'size: a size file that cannot be read is not run with its code'` — `size` is a directory → `{ notRun: 'size cannot be read (EISDIR)' }`, no `size` key.
  - `'a usable item carries the merged diff text'` — `item.diff` equals the `merged.diff` file's text.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test tests/engine-replay-score/replay-set.test.js`
Expected: FAIL after Step 1

- [ ] **Step 3: Implement** in `readItem`: read `size` right after the name check (before the other files), so a later not-run still carries it; return `diff` beside `mergedFiles`.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `node --test tests/engine-replay-score/replay-set.test.js`
Expected: PASS

- [ ] **Step 5: Commit** `git add tools/engine-replay-score/replay-set.js tests/engine-replay-score/replay-set.test.js` and `git commit -m "Read an optional size file per replay item — small, medium, or not run"`

### Task 2: The pass rule and the station table
**Role:** integration
**Review risk:** high

**Files:**
- Modify: `tools/engine-replay-score/score-item.js`
- Test: `tests/engine-replay-score/score-item.test.js`

**Interfaces:**
- Produces: `passOf(line) -> { pass: true } | { pass: false, failed: string }`, reading `line.held`, `line.givenBack`, `line.ceilings`, `line.testsLastTime`, `line.findings` (`findings` is a findings document or null; "open" means `findings.openFindings(doc).length > 0`). `STATIONS`: frozen object `{ schedule: 'setup', build: 'build', test: 'test', review: 'review', merge: 'end', accept: 'end' }`. `unreplayable(stations: string[]) -> string | null` (the first station not in `STATIONS`). All three exported from `score-item.js`.

- [ ] **Step 1: Write the failing tests**
  - `'AC5.1: passOf pins the order of the five conditions and their exact failed strings'` — one line with every condition failing gives `failed: 'held: x'`; removing them one by one in order gives `'given back'`, `'a visit ended at the ceiling'`, `'the Test step failed'`, `'a finding left as is'`, then `{ pass: true }`.
  - `'AC9.1: each condition is the one named when it is the first failing one'` — five cases, each with only that condition failing, assert its exact string.
  - `'AC8.1: a listed finding (ship: true) does not fail the item'` — `findings` doc with one `state: 'listed'` finding passes.
  - `'a held item after a last-try ceiling reads held first'` — `{ held: 'no usable end in 2 tries (ceiling)', ceilings: 1 }` → `failed` starts `'held: '`.
  - `'STATIONS: the small route replays; a station not in the table is named'` — `unreplayable(['schedule','build','test','review','merge','accept'])` is null; `unreplayable(['schedule','plan','build'])` is `'plan'`.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test tests/engine-replay-score/score-item.test.js`
Expected: FAIL after Step 1

- [ ] **Step 3: Implement** `passOf`, `STATIONS`, `unreplayable` in `score-item.js` (pure; `givenBack` truthy is a give-back; `ceilings > 0` a ceiling; `testsLastTime !== true` the Test failure).

- [ ] **Step 4: Run the tests to verify they pass**

Run: `node --test tests/engine-replay-score/score-item.test.js`
Expected: PASS

- [ ] **Step 5: Commit** `git commit -m "Add passOf and the route station table to the replay harness — one closed rule"` (the two files only)

### Task 3: Trips back as the engine takes them, ceilings, and the verdict on the line
**Role:** judgment
**Review risk:** high

**Files:**
- Modify: `tools/engine-replay-score/score-item.js`
- Test: `tests/engine-replay-score/score-item.test.js`

**Interfaces:**
- Consumes: Task 2's `passOf`.
- Produces: `scoreItem({ item, root, scratch, proc, card, models, scrub, route = 'small', weights = null, deps, signal })`. The scoring line's keys, in order: `item, testsFirstTime, filesChanged, filesBesideMerged, tokens, findings, [held], route, pass, [failed], ceilings, trips, testsLastTime` (Task 4 adds `mergedTests`, Task 4b `points`; until then they are absent). `buildTries` returns `ceilings` (its ends with `outcome === 'ceiling'`, every try, the last included); `buildVisits` takes and returns `trips` and sums `ceilings` over its visits.

- [ ] **Step 1: Write the failing tests** (fake launcher and runner as the file's existing ones; a runner whose result is a function of its call number):
  - `'AC1.1: a failing first test then a passing one makes one trip back and passes'` — line has `trips: 1`, `testsFirstTime: false`, `pass: true`, no `failed`; the second Build's material holds `failing-output` equal to the first runner output.
  - `'AC2.1: a finding inside the change with ship false, then a fixed verdict, makes one trip back and passes'` — the second Review is handed `material.finding` and `openIds: ['f1']`; line `trips: 1`, `pass: true`.
  - `'AC2.2: a finding still open until the trips run out ends held'` — line `pass: false`, `held: 'a third trip back to build would be needed (finding)'`, `failed: 'held: a third trip back to build would be needed (finding)'` (contains `third trip back`), `trips: 2`.
  - `'AC3.1: a ceiling try continued to a finish gives ceilings 1 and fails on the ceiling'` — `ceilings: 1`, `failed: 'a visit ended at the ceiling'`, no `held`.
  - `'AC4.1: a last try at the ceiling is held, counts its ceiling, and fails on held'` — `held` matches `/^no usable end in 2 tries \(/`, `ceilings >= 1`, `failed` starts `'held: '`.
  - `'AC6.1: with roundTrips 1, a failing test then a finding ends held at the finding'` — `{ ...PROC, roundTrips: 1 }`; `held` ends `(finding)`, `trips: 1`.
  - `'AC6.2: with roundTrips 3, the item takes both trips'` — `trips: 2`, `pass: true`.
  - `'AC6.3: the convention trip counts in the same counter'` — `roundTrips: 1`, a convention-not-read trip then a failing test → `held` ends `(tests-failed)`, `trips: 1`.
  - Update existing line-shape assertions (`'AC1.1: a scored item gives the four fields'` and any `deepEqual` on a whole line) to the new keys; grep the file for `deepEqual(` on lines before editing.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test tests/engine-replay-score/score-item.test.js`
Expected: FAIL after Step 1

- [ ] **Step 3: Implement** the trip loop in `score`. Algorithm (the order is the engine's; the comment above it names `run-item.js` `testPhase`, `routePhase` and `tripBack`, and says the base comparison is not mirrored):

  ```
  trips = 0; material = first; start = null; doc = null; testsFirstTime = null
  loop:
    visit = buildVisits({ ..., material, start, trips })          // convention trips add to trips
    trips = visit.trips; material = visit.material; held = visit.held
    if visit.empty: end (no Test, no Review)
    commit; tested = Test step
    testsFirstTime ??= passed; testsLastTime = passed
    if !passed and !held:
      if trips < proc.roundTrips: trips += 1; material = { ...material, 'failing-output': tested.output };
                                  start = { tree: tree.tree, card: checkpoint.readCard(itemDir) }; continue
      held = 'a third trip back to build would be needed (tests-failed)'
    if openSize(doc) > readStep(proc).material.finding and !held: held = the engine's findingsOver text; end
    Review, handed material.finding = findingMaterial(doc) and openIds when doc has open findings
    doc = findings.mergePass(doc, read.reply.reply, ...)
    if openFindings(doc).length and !held:
      (the same openSize check, as routePhase asks it again)
      if trips < proc.roundTrips: trips += 1; material = { ...material, finding: findingMaterial(doc) }; start = as above; continue
      held = 'a third trip back to build would be needed (finding)'
    end
  ```
  The engine's findings-over text: `the open findings are {size} characters; the limit a worker can be handed is {limit}`. `reviewTries` takes `material` and `openIds` and passes them to `review.runReview`. Tokens stay the sum of every visit's Build and Review blocks; keep Build's and Review's blocks in two lists (Task 4b weighs them). Build the line, then `{ pass, failed } = passOf(line)` on the assembled line (no `givenBack` on the small route). Update the comment on `buildVisits` ("The harness takes no other trip back") and the file header to the new trips.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `node --test tests/engine-replay-score/score-item.test.js`
Expected: PASS (every existing test too, `PARITY` included)

- [ ] **Step 5: Commit** `git commit -m "Take the engine's trips back in the replay harness — tests-failed and finding share one counter"`

### Task 4: The merged change's own tests, laid over

**Files:**
- Create: `tools/engine-replay-score/merged-tests.js`
- Modify: `tools/engine-replay-score/score-item.js`
- Test: `tests/engine-replay-score/score-item.test.js`

**Interfaces:**
- Consumes: Task 1's `item.diff`; Task 3's final commit, `tree` and Test-step context.
- Produces: `mergedTestPaths(diff) -> { write: string[], remove: string[], binary: boolean }` (test path = starts `tests/`, ends `.test.js`; a rename to a test path writes the new path; a rename or delete of a test path removes the old one). `layOver({ item, workDir, itemDir, github, base, commit, tree, proc, projectCard, signal, deps }) -> Promise<'passed' | 'failed' | string>` (the string is `not laid over: ...`). The line gains `mergedTests` after `testsLastTime`.

- [ ] **Step 1: Write the failing tests**
  - `'AC10.1: a merged test file is laid over at its merged bytes and its path is given to the test command'` — merged diff changes `tests/a.test.js` at base content; the fake `runTestCommand`'s command for the lay-over run ends with `tests/a.test.js` and, when it is called, the file in its working copy holds the merged bytes; `mergedTests` is `'passed'`, and with a failing lay-over runner `'failed'`.
  - `'AC10.2: the merged tests never change the pass'` — the same item with a failing lay-over keeps `pass: true`.
  - `'AC10.3: no test file in the merged diff is not laid over'` — `mergedTests: 'not laid over: the merged change touches no test file'`, and the runner is called once (Test only).
  - `'AC7.1: a deleted and a renamed test file are removed and moved'` — merged diff deletes `tests/b.test.js` and renames `tests/c.test.js` to `tests/d.test.js`; at the lay-over run the working copy has no `b` or `c`, and `d` holds its merged content.
  - `'a binary test hunk is not laid over'` — `'not laid over: a binary test file'`.
  - `'a failure to apply is not laid over, cut to 200 characters and scrubbed'` — a diff that does not apply at the base → string starts `'not laid over: '`, length ≤ 215, contains no scratch path.
  - Review Focus: `'a test renamed to a non-test path is removed; a file renamed to a test path is written'`.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test tests/engine-replay-score/score-item.test.js`
Expected: FAIL after Step 1

- [ ] **Step 3: Implement.** Merged contents: in the item's clone, write `item.diff` to `itemDir/merged.diff`, read the base tree into a temporary index (`GIT_INDEX_FILE` under `itemDir`, `git read-tree {base}`), `git apply --cached --include=<path>...` (old and new paths), then read each written path's blob from that index. Lay over: `workspace.restoreTree` to the final tree, write/remove the files, `workspace.stageTree`, `commit-tree -p {final commit}` with the harness identity, `update-ref HEAD`, then `testStep.runTest` with `projectCard.tests.affected` plus the written paths appended (a path outside `[A-Za-z0-9._/-]` single-quoted). Any git failure or a Test setup fault/stop is `not laid over: {first line}`, never a not-run; the first line is cut to 200 characters (scrubbed at the edge with the rest of the line). Empty Build: `'not laid over: Build left no change'`, no runner call.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `node --test tests/engine-replay-score/score-item.test.js`
Expected: PASS

- [ ] **Step 5: Commit** `git commit -m "Lay the merged change's own tests over the route's tree — printed, not part of the pass"`

### Task 4b: Points per item

**Files:**
- Modify: `tools/engine-replay-score/score-item.js`
- Test: `tests/engine-replay-score/score-item.test.js`

**Interfaces:**
- Consumes: Task 3's separate Build and Review block lists; `scoreItem`'s `weights` (a validated weights object or null).
- Produces: the line's last key `points`: `null` when `weights` is null, else `baseline.pointsOf(tokensByKey, weights)` where `tokensByKey` puts Build's summed tokens under `baseline.familyOf(models.implement.model) || models.implement.model` and Review's under the same for `models.read.model` (summed when the two keys are equal).

- [ ] **Step 1: Write the failing tests**
  - `'points weigh Build under the implement model and Review under the read model'` — `MODELS` with `claude-sonnet-4-5` and `claude-opus-4-5`, weights `{ sonnet: {input:1e6,...}, opus: {...} }` → exact expected number.
  - `'AC12.2: points are null without weights'` — `weights: null` → `points: null`.
  - `'a family weights.json has no entry for adds no points'`.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test tests/engine-replay-score/score-item.test.js`
Expected: FAIL after Step 1

- [ ] **Step 3: Implement** in `score` (use `sumTokens` per list).

- [ ] **Step 4: Run the tests to verify they pass**

Run: `node --test tests/engine-replay-score/score-item.test.js`
Expected: PASS

- [ ] **Step 5: Commit** `git commit -m "Weigh each replay item's tokens into points — Build and Review by their own models"`

### Task 5: The score block

**Files:**
- Create: `tools/engine-replay-score/block.js`
- Create: `tests/engine-replay-score/block.test.js`

**Interfaces:**
- Produces: `renderBlock({ date, route, size, lines, selected, weightsRead, set: { total, small, medium, underGit } }) -> string[]` (`lines` are the run's printed lines, not-run ones included; `date` is `YYYY-MM-DD`). `ROUTE_ROWS = { small: { label: "today's small route, scored once", note: 'ceilings' }, medium: { label: 'medium route: plan, one task a visit', note: 'cache' } }`; a route not in it gets label `the {route} route` and the ceilings note.

- [ ] **Step 1: Write the failing tests** in `block.test.js`:
  - `'AC12.1: the block lines in walk 0 layout'` — 12 medium lines, 3 passing, 9 with `ceilings > 0`, points summing 3.72 with median 0.31, 8 `mergedTests: 'passed'`, set `{ total: 29, small: 17, medium: 12, underGit: true }` → exactly:
    `replay score · 2026-12-20 · 12 medium items · this score cost 3.7 points (the small route 3.7)`
    `{40 spaces}run 1        run 2        points per item (median)`
    `today's small route, scored once        3 of 12      -            0.31     9 items ended at the ceiling`
    `the merged change's own tests, laid over    8 of 12      -            printed, not part of the bar`
    `the set: 29 items (17 small, 12 medium), under version control`
  - `'AC12.2: with weights.json missing the cost reads -'` — first line contains `this score cost - points`, median cell `-`.
  - `'AC12.3: a not-run item counts as not passed and is named'` — 17 small selected, one `{ item, notRun }` → route row's run 1 cell `{passes} of 17 (1 not run)`.
  - `'the medium route note is the cache share'` — `12% of what visits were sent was read from another visit's cache` from tokens with cacheRead 12, input 80, cacheWrite 8.
  - Review Focus: `'every item not run: median and cost read -'`; `'not under version control'`; `'1 item ended at the ceiling'` (singular).

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test tests/engine-replay-score/block.test.js`
Expected: FAIL

- [ ] **Step 3: Implement** `renderBlock` per Decisions' column layout. Cost: sum of `points` over ran lines, `toFixed(1)`, or `-` unless `weightsRead`; median over ran lines with numeric `points`, `toFixed(2)`, or `-`. Ceiling note: ran lines with `ceilings > 0`, `{k} item(s) ended at the ceiling`. Cache note: `Math.round(100 * cacheRead / (input + cacheRead + cacheWrite))` over ran lines' summed `tokens` (0 when the sum is 0).

- [ ] **Step 4: Run the tests to verify they pass**

Run: `node --test tests/engine-replay-score/block.test.js`
Expected: PASS

- [ ] **Step 5: Commit** `git add tools/engine-replay-score/block.js tests/engine-replay-score/block.test.js` and `git commit -m "Render the walk-0 score block for one replay run"`

### Task 6: The CLI: --route, --items, the block, the stamp rule
**Review risk:** high

**Files:**
- Modify: `tools/engine-replay-score.js`
- Test: `tests/engine-replay-score/cli.test.js`

**Interfaces:**
- Consumes: Task 1 (`size`), Task 2 (`unreplayable`), Task 3/4b (`scoreItem`'s `route`, `weights`), Task 5 (`renderBlock`).
- Produces: `run(argv, deps)` with new deps `engineDir: () => string` (default `lock.engineDir()`); weights read with `deputy-day.readWeights(dir)` (`{ ok }` → the object; anything else, or a throw → null).

- [ ] **Step 1: Write the failing tests** in `cli.test.js` (the file's `setup`, fake `scoreItem`; update `KEYS`/`lineOf` to the new line):
  - Update `'AC1.1: one JSON line per item, in order, with the six keys'` to the new keys (AC13.2); add `'AC13.1: every stdout line parses and starts with {"item":'`.
  - `'AC11.1: --route medium with today\'s process data is exit 2'` — stderr `no route medium in the process data`, no item scored.
  - `'AC11.2: --route small --items medium scores only the medium folders'` — the fake `scoreItem` sees only folders whose `size` is `medium`, and receives `route: 'small'`.
  - `'AC11.3: --items large is exit 2'`.
  - `'a route naming a station the harness cannot replay is exit 2'` — a root whose `process.json` has `routes.medium = ['schedule','plan','build','test','review','merge','accept']` → `the harness cannot replay the station plan of the route medium yet`.
  - `'AC14.1: no flag behaves as today and writes the stamp when every item ran'` — exit 0, stamp written, stderr ends with `scored 2 of 2 items; stamp written to plugin/engine/scored.json`.
  - `'a run other than small items on the small route writes no stamp'` — `--items medium`: exit 0, no stamp, stderr has `no stamp written: one stamp for each route is not in this release`.
  - `'AC12.1: the block prints on stderr after the last item line'` — stderr holds `renderBlock`'s lines before the stamp line; its date is `deps.now()`'s UTC date; stdout holds item lines only.
  - `'AC12.2: weights.json missing gives points null and a - cost'` — `engineDir` pointing at an empty folder; the real-harness case is Task 4b's, here the block's first line contains `this score cost - points`.
  - `'an item with no known size is in no selection, is printed, and blocks the stamp'` — a folder whose `size` holds `large` beside two small ones, no flag: stdout holds its notRun line, the block's count is `2 small items`, exit 1, no stamp.
  - `'a route other than small and medium needs --items'` — a root whose `routes.other` replays: `--route other` alone is exit 2 with the usage line; `--route other --items small` runs.
  - Review Focus: `'usage: --route twice, --route with no value, or an unknown flag is exit 2 with the usage line'`; extend the existing `'usage: ...'` test's expected usage string to the new one.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test tests/engine-replay-score/cli.test.js`
Expected: FAIL after Step 1

- [ ] **Step 3: Implement.** Parse argv: one positional, `--route <name>` (default `small`), `--items <small|medium>` (default the route's size: `small` → `small`, `medium` → `medium`; any other route name needs an explicit `--items`, else exit 2 with the usage line — Planning Decisions, row 3); a repeated or valueless flag, an unknown flag, or not exactly one positional → usage, exit 2. After `setupOf` and before the scratch folder: a route not in `setup.proc.routes`, or `unreplayable(routes[name])` non-null → its message, exit 2 (a usage error class beside `ScoreError`). Select `items.filter((i) => i.size === items)`; `total` is the selection's count. An item with no known size (Planning Decisions, row 2) is in no selection: it prints its `{ item, notRun }` line, is not counted in `total` or the block, and still makes the run exit 1 with no stamp, like any item that could not run (the closing line counts it: `scored {ran} of {total} items; {k} could not run; no stamp written`, `{k}` including it). Pass `route` and `weights` to `deps.scoreItem`. Keep each printed line; after the loop (a finished run, stopped or fatal runs print no block) `warn` every `renderBlock` line with `set` from the whole set (`underGit`: `fs.existsSync(path.join(replayDir, '.git'))`). The stamp path runs only for `route === 'small' && items === 'small'`; otherwise, when every selected item ran, `warn` the no-stamp line and return 0. Update the header comment (usage, the new keys, the block, the stamp rule).

- [ ] **Step 4: Run the tests to verify they pass**

Run: `node --test tests/engine-replay-score/cli.test.js`
Expected: PASS

- [ ] **Step 5: Commit** `git commit -m "Add --route and --items to the replay score — print the block, stamp only the default run"`

### Task 7: The documents

**Files:**
- Modify: `docs/journeys/score-the-briefs-on-the-replay-set-6390.md`
- Modify: `docs/engine-setup.md`
- Test: `tests/bin-lib/engine/engine-setup-doc.test.js` (read it first; it pins parts of `docs/engine-setup.md`)

- [ ] **Step 1: Edit the journey**: remove the sentence "This is the only trip back the harness takes: a failing test or a Review finding is recorded in the line, not sent back."; describe the trips back (`tests-failed`, `finding`, `convention-not-read` in one counter against `proc.roundTrips`), the pass rule with its five `failed` strings, the line's new keys, `mergedTests`, `points`, the flags with the usage line, the `size` file and its not-run reason, the block, and the stamp rule; add `tools/engine-replay-score/block.js` and `tools/engine-replay-score/merged-tests.js` to its `files:` frontmatter. Its "Should understand" item listing the six keys becomes the full key list.
  Then edit `docs/engine-setup.md`'s "Scoring the briefs on the replay set"**: the usage line, `--route`/`--items`, the `size` file, that each item now passes or fails (rule pointer to the journey), the block on stderr, and that only `--route small --items small` writes the stamp.
- [ ] **Step 2: Verify the old sentence is gone and the docs test passes**

Run: `node --test tests/bin-lib/engine/engine-setup-doc.test.js`
Expected: PASS; and `git grep -n "only trip back the harness takes"` prints nothing.

- [ ] **Step 3: Commit** `git commit -m "Describe the replay score's pass, trips back, flags and block — journey and setup doc"`

Waived tools/engine-replay-score/stamp.js: guarded; this part needs it unchanged (Gotchas) — Task 6 only calls its existing exports.
Waived tests/bin-lib/engine/scored-stamp.test.js: guarded; no scored file (process.json, briefs, docs/workers) changes in this plan, so it stays green untouched.

## Spec coverage map

| Deliverable | Task |
|---|---|
| Item size | 1, 6 |
| Flags | 2 (table), 6 |
| Trips back | 3 |
| Ceilings counted | 3 |
| The pass | 2, 3 |
| Merged tests | 4 |
| JSON line keys, points | 3, 4, 4b |
| Score block | 5, 6 |
| Stamp writing | 6 |
| Docs | 7 |
