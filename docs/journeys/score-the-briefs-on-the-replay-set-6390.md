---
files:
  - tools/engine-replay-score.js
  - tools/engine-replay-score/score-item.js
  - tools/engine-replay-score/replay-set.js
  - tools/engine-replay-score/merged-tests.js
  - tools/engine-replay-score/block.js
  - tools/engine-replay-score/harness-git.js
  - tools/engine-replay-score/stamp.js
  - tools/engine-replay-set.js
  - tools/engine-replay-score/build-set.js
  - tests/bin-lib/engine/scored-stamp.test.js
  - plugin/engine/process.json
  - plugin/bin/lib/engine/stamps.js
  - plugin/engine/bar.json
  - plugin/engine/scored.json
  - plugin/engine/limits.json
  - plugin/bin/lib/engine/limits.js
  - plugin/bin/lib/engine/plan.js
  - plugin/engine/briefs/*.md
---

# Score a Brief Change on the Replay Set Before It Ships

**Persona:** the maintainer who has just edited one of the engine's briefs (say `plugin/engine/briefs/review.md`) to cut its tokens. They are on the Mac the engine runs on, with the replay set of past small items in a folder outside this repository and last run's output lines saved beside it.
**Goal:** find out, on past items whose outcome is known, whether the changed brief still does the work before it ships, and get the stamp the repository's test demands.
**Entry point:** `node tools/engine-replay-score.js <replay set> [--route <name>] [--items small|medium] [--wider]`, from the checkout that holds the edit. With no flag it scores the small route on the small items, with the builder's brief as it is when the setting line `engine-takes-wider` is absent.
**Success state:** one JSON line per item on stdout, the score block and `scored {n} of {n} items; stamp written to plugin/engine/scored.json` on stderr, exit 0, and `tests/bin-lib/engine/scored-stamp.test.js` green again. A route with a bar (the medium route) may need a second run on the same files before the test is satisfied.

## Steps

### 1. See that the edit is held until it is scored
- **URL:** `node tools/run-tests.js tests/bin-lib/engine/scored-stamp.test.js`
- **Action:** run the stamp test after editing the brief. It fails with `scored-stamp · plugin/engine/briefs/review.md changed after the last score of the small route` and the three lines below it (a `v: 1` stamp, which kept no per-file hashes, says `scored-stamp · the scored files of the small route changed after its last score`). A route whose stamp holds only a comparison run on another route's items fails with `scored-stamp · the stamp of the small route holds no run on its own small items` until that route is scored on its own items. A brief or `docs/workers/` file that no route's row covers fails with `{name} is scored by no route: add it to a route's row in tools/engine-replay-score/stamp.js`.
- **Should feel:** expected, not alarming. The test names exactly what to run. Its message has four lines: what changed and for which route, the command to run, whether the route's last stamp met its bar, and that the tool writes the file and it is committed to the pull request. The third line has these forms: `The last stamp of this route met its bar: one run, about {p} points.`, `... is under its bar: two runs, ...`, and, for a stamp still short of its runs, `... has not met its bar yet: two runs, ...`. A route with no bar says `This route has no bar: one run on its small items[, about {p} points].` A `bar.json` that is there but does not parse fails the test with one line that names the file.
- **Should understand:** there is one stamp for each route in `plugin/engine/scored.json`. A route's stamp covers that route's part of `plugin/engine/process.json` (its stations, steps and limits, and what every route shares), its briefs, and, for the small route, every file under `docs/workers/` (a named risk for medium items). A change to the medium route's part leaves the small route's stamp as it was. Line endings do not count, and neither do dot-files or `~` backups. These files and the stamp logic are all guarded, so the change also reaches the maintainer at merge.
- **Red flags:** the test passing after an edit to a scored file, or failing on a `.DS_Store`.

### 2. Run the replay set
- **URL:** `node tools/engine-replay-score.js <replay set> [--route <name>] [--items small|medium] [--wider]`
- **Action:** pass the folder of item folders. Each one is named by its issue number and holds `issue.md`, `base` (one full commit id) and `merged.diff`. The medium items' folders, `size` file included, are built by `node tools/engine-replay-set.js` (`docs/engine-setup.md`). Each item is built, tested and reviewed in a throwaway clone that holds the item's base and its history and nothing later, so no worker can reach the merged answer. The workers get today's briefs, process data and convention documents. A line prints as soon as its item finishes. The flags choose what to score and in which form of the brief. `--wider` gives every Build the admitted plan's wider setting, so the builder's input carries `plugin/engine/briefs/needs.md` after the brief, as the engine does for a record whose door read `engine-takes-wider: on` (#7016); without it the brief is today's, byte for byte. The flag may be given once; a second one exits 2 with the usage line. `--route {name}` names a route in the process data (`no route {name} in the process data` and exit 2 when there is none; `the harness cannot replay the station {station} of the route {name} yet` and exit 2 when it has a station the harness cannot run). `--items small|medium` picks the items by size; it defaults to the route's own size (small for the small route, medium for the medium route), any other route needs an explicit `--items`, and any other word exits 2 with the usage line. The size is the word `small` or `medium` in an optional `size` file in the item folder, trimmed. An item with no such file is small. An item whose size is not known (a folder name that is no issue number, a `size` file holding another word, or one that cannot be read) is in no selection: it prints its `notRun` line, is not counted in the selected total, and still blocks the stamp and makes the run exit 1. On the medium route (`--route medium`) the plan station runs first, through the engine's own plan code: the planner worker writes the item's `plan.json`, and a plan visit that ends at the ceiling, too large to send, or held after two invalid replies ends the item there as not passed, with its `planState` on the line. Then the engine's own plan check runs on the plan (#7022): a task whose build visit would not fit is split by a planner visit (at most `limits.medium.splits` times), a gap in the plan sends the planner back once with what it missed, and a plan the engine would give back at Plan (too large, a path the door refuses, a need no engine worker may meet) ends the item there with `givenBack` and `failed: given back`. A run without `--route medium` runs no plan check. On the medium route Build then runs one plan task a visit, as the engine does (#7023): each task's visit is followed by its checks, a local commit and its own Test, and once every task is built the whole change is tested once; a failure of the whole change goes back to the task whose tests or files name the failing file, else the last. A task visit that ends at the context ceiling or does not fit is split by the planner and the plan checked again, or, with no split left, the item is given back as large at Build (`givenBack: large`, `failed: given back`).
- **Should feel:** slow but legible. Each line arrives on its own; nothing is pushed and the repository is untouched until the end.
- **Should understand:**
  - A scoring line holds `item`, `testsFirstTime`, `filesChanged`, `filesBesideMerged`, `tokens` (input, output, cacheWrite, cacheRead), `findings`, then `held` (only when the engine would have held the item), `givenBack` (only when a Build worker's card named a give-back need under `--wider`, or the plan check gave the item back at Plan on the medium route), `route`, `pass`, `failed` (only when `pass` is false), `ceilings`, `trips`, `testsLastTime`, `mergedTests` and `points`. A medium-route line also carries `planState`: `written`, `ceiling`, `too-large`, or `null` when the planner gave no valid plan in its tries (the line then carries `held: no usable plan in {n} tries ({why})`).
  - Build and Review each get the engine's own tries, so a worker that ends without a usable result is tried again as the engine would try it, and the line's tokens count every try.
  - After Build passes, the convention check runs as the engine's does. A change whose convention document the workers neither read nor were handed goes back to Build with that document, and the new visit gets its tries afresh.
  - Trips back follow the engine's order. A failing Test sends the item back to Build with the failing output (`tests-failed`). A Review finding sends it back with the finding (`finding`). A convention document not read sends it back as above (`convention-not-read`). A failing Test whose failure block for a test file the item changed holds a refusal the limits table (`plugin/engine/limits.json`) names, such as `ps: operation not permitted`, goes back to Build before any base comparison, with the table's own note for that refusal (no worker words it), on the same trip count. A block of a file the item did not change, or a block with no file, takes the trip above. If that check throws, stderr prints `item N: the sandbox-refusal check was skipped: {why}` and the item takes the trip above. The four share one count against the process's `roundTrips`; `trips` is that count. On the medium route each trip back goes to a task and counts against `limits.medium`'s trips per task and per item instead (`trips` then adds the task trips), and past either the line carries `held: task {n} would need another trip back to build ({reason}): {used} of {per task} trips for the task, {used} of {per item} for the item`. Past the limit the engine would hold the item, so the line carries `held: a third trip back to build would be needed ({reason})`, and the tree it left is tested and reviewed once more with no further trip. Before a `tests-failed` trip the failing tests are first run on the base, as the engine's Test step does: a green base takes the trip, and a red base holds the item with no trip counted (`held: the base {short id} fails on this machine too, so the failure is the setup's, not the item's; no trip was counted`).
  - Each item passes or fails. `pass` is false, with `failed` holding the first of these that applies, when: `held: {why}`; `the plan station ended at {state}` (medium route only: the plan ended at `ceiling` or `too-large`, and nothing was built, tested or reviewed); `given back` (a Build worker's card named a give-back need on its `Needs:` line, under `--wider`; the line carries `givenBack` with the need); `a visit ended at the ceiling`; `the Test step failed`; `a finding left as is`. `ceilings` counts the visits' tries that ended at a ceiling, and `testsLastTime` is whether the last Test step passed (false when no Test ran).
  - When the engine would have held the item after Build (a gap card; on the last try a ceiling, a partial card or no valid card; or a trip back past the limit) but the worker finished its turn and left a change, that change is tested and reviewed anyway, and the line carries `held` with the reason.
  - When a Build worker's card names a give-back need on its `Needs:` line under `--wider` (judge-try's `givesBackAtBuild`, the engine's own decision), the item is given back, not held: as the engine commits nothing and runs no Test or Review after a give-back, the harness tries no further Build, tests and reviews nothing, and the line has `givenBack` (the need), `failed: given back`, empty `filesChanged`, `findings: null` and `mergedTests: not laid over: the item was given back at Build`.
  - When the worker finished its turn but Build left no change at all, that is scored too, not reported as not run. The line has `testsFirstTime: false` (nothing was tested), empty `filesChanged` and `filesBesideMerged`, the tokens of the Build tries that ran, and `findings: null` (Review is not run on an empty diff). `held` names why, for example `no usable end in 2 tries (ended with no change)` or `a gap card: {question} (no change)`.
  - `mergedTests` says how the merged change's own test files fared when laid over the worker's tree after every worker ended: `passed`, `failed`, or `not laid over: {first line of why}` (for example `not laid over: the merged change touches no test file`, `not laid over: a binary test file`, `not laid over: Build left no change` or `not laid over: the plan station ended the item`). It reads `merged.diff` from the replay set and fetches nothing into the clone.
  - `points` is the item's cost in points: Build's tokens are counted under the implement model's family (on the medium route, whose every Build visit is a task's, under the task model's family) and Review's under the read model's family (the family from `baseline.familyOf`, else the model id), and `baseline.pointsOf` prices them with `weights.json`. On the medium route the plan's tokens, and any replan's, are counted under the write model's family, and any split's under the split step's model's family. Tokens of a family `weights.json` has no entry for add no points. `points` is `null` when `weights.json` cannot be read.
  - No line names the replay set's location, the scratch folder, the checkout or the home folder: they print as `<replay set>`, `<scratch>`, `<checkout>` and `~`.
- **Red flags:** an absolute path in any printed line; a line missing one of its keys.

### 3. Read the lines and the block against last run's
- **URL:** stdout, beside the previous run's saved lines, and the score block on stderr
- **Action:** compare the two runs item by item: did the item pass, did the tests pass the first time, did the worker change files the merged change never touched, did the tokens fall, and did Review still find what it found before?
- **Should feel:** a judgment the maintainer owns. The harness judges each item's route by a fixed rule but gives no verdict on whether the scored change is good; workers are nondeterministic, so one item's change is a question, not a verdict.
- **Should understand:** after the last line, stderr prints the score block: one table for the run, with the date, the route, the size, the set (`the set: {n} items ({s} small, {m} medium), under version control` or `..., not under version control`) and a row for the route with its points. For a route with a bar the block shows a column for each run kept, the small route's frozen comparison row, the spread between the runs, and whether the bar and the beat are met; then a line `stamps in the release` and, when the route is under its bar, what that means for the door. A pass is the harness's verdict on one item, not a verdict on the change. The stamp says the files were scored, not that the scores were good. A cheaper brief that finds less is the anti-goal, and only this reading catches it.
- **Red flags:** treating exit 0 as approval of the change.

### 4. Handle an item that could not run
- **URL:** a line `{"item":"…","notRun":"<reason>"}` and the stderr line `scored {k} of {n} items; {n-k} could not run; no stamp written`
- **Action:** read the reason, then fix the item in the replay set, for example by fixing its `base`, filling an empty `issue.md`, or replacing a `merged.diff` that names no file. Alternatively, accept a worker outcome the harness could not score, such as `the Build worker had no usable end in 2 tries (died (exit))`. Then run again.
- **Should feel:** firm. No item is skipped quietly, and the exit code is 1 until every item has run.
- **Should understand:**
  - Not run is for an item the harness could not carry to a scoring line. These are all of its reasons:
    - **The item folder:** the name is not an issue number; `size` holds neither `small` nor `medium` (`size holds neither small nor medium`) or cannot be read (`size cannot be read ({code})`); `issue.md`, `base` or `merged.diff` cannot be read; `issue.md` is empty; `base` does not hold one full commit id; or `merged.diff` names no file.
    - **The clone:** the clone fails; the base commit is not in this checkout; or the project card at the base has no usable `tests.affected`.
    - **Plan** (medium route only): the models hold no write tier for the medium route; the Plan visit could not be built (a convention document over its limit); the Plan step could not start; the Plan worker was stopped; or it printed nothing in two tries in a row.
    - **Build:**
      - the worker could not start (a fault of the setup, a material kind over its limit, a launch error);
      - the worker was stopped;
      - it printed nothing in two tries in a row;
      - its tries ran out and the last worker died, was stopped, or left a stream cut short (a gap card whose stream is cut short says the worker met a gap it cannot settle);
      - the worker's tree could not be staged;
      - a convention document the trip back must hand over is not in this checkout, or the documents would be over the convention limit.
    - **Test:** the local commit fails; the test command could not run on its commit, or was stopped; or, before a trip back for failing tests, the test command could not run on the base, or was stopped there.
    - **Review:**
      - the diff is over the review material limit;
      - `git diff` fails;
      - the Review worker gave no usable reply (it could not start or was stopped, or none of its tries gave a valid reply);
      - it printed nothing in two tries in a row.
    - **Anything else that throws:** the step that threw is named.
  - A Build worker that finished its turn and changed nothing is a measurement, so it is scored (step 2) and counts as run for the stamp. A Review worker that gives no usable reply is not scored: the item is not run.
  - The stamp is also withheld when a scored file changes during the run, cannot be read, or the run is stopped by a signal. Each of these prints its own line.
- **Red flags:** a stamp written after any not-run item.

### 5. Commit the stamp with the change
- **URL:** `plugin/engine/scored.json`
- **Action:** commit the brief change and the rewritten stamp together. Every run on a route that has a row writes into that route's stamp. A run with `--wider` writes into it as one without does: the flag changes what the builder is handed, not the stamp. A route with no row prints its score and `no stamp written: the route {name} has no row in tools/engine-replay-score/stamp.js`. A stamp holds its hash, the scored file names, a hash for each of them, its runs (date, items, item count, passes, points, median, merged, ceilings, cache and the passing items), and, for a barred route, the comparison run frozen when it started, its attempt number, its verdict and its spread.
- **Should feel:** a ritual completed, so the change can go to review. A change to a brief that reaches the small route, such as the Needs fragment, is scored in both forms: the default run, then the run with `--wider` last, so the stamp's last run handed builders `needs.md`.
- **Should understand:** the stamp is never written by hand. Running the harness is the only way to make the test green. The committed stamp is the per-route `v: 2` form, and the small route was rescored with the change that added the medium route.
- **Red flags:** a stamp edited without a run; a run whose item count differs from the number of items of that size in the replay set; a run on a set with no item of the selected size, which exits 2 with `the replay set holds no {size} item` and writes none.

### 6. Score the medium route: runs, attempts and the bar
- **URL:** `node tools/engine-replay-score.js <replay set> --route small --items medium`, then `node tools/engine-replay-score.js <replay set> --route medium`
- **Action:** score the small route on the medium items first, then the medium route. Score the medium route a second time on the same files. Read the block's bar and beat lines.
- **Should feel:** a bar to meet, not a verdict to argue with. The block says which run missed and by how much.
- **Should understand:**
  - A run on the same files adds a run to the route's stamp, so a run cannot be thrown away. A route that has never met its bar needs two runs, one after the other; once one of its stamps has met it, one run is enough.
  - `plugin/engine/bar.json` holds the bar (the medium route: 9 of 12 medium items, beating the small route) and the `attempts` (2) the route may spend before the first switch-on. A run on changed files starts a new attempt. A third is refused before anything runs, with `The medium route has had its 2 scored attempts and met its bar in neither. Medium items stay with the session lane in this order.` and exit 1.
  - The beat is measured against the small route's run on the medium items, frozen into the stamp when the attempt starts. A medium stamp started with no such run is under its bar (`the small route has not been scored on the medium items`) and still counts as an attempt, so score the small route on the medium items first.
  - Nothing latches. The verdict is recomputed from `bar.json` every time anyone reads it, so raising the bar can turn a stamp that met its bar into one under it. A `bar.json` that is there but does not parse stops the tool with exit 1, scoring and writing nothing.
- **Red flags:** a medium run before the small route has been scored on the medium items; a verdict read from the stamp file instead of the block or the test.

## Origin

Built by record #6390 (factory v7 slice 2, storyboard 1's scoring task). Record #7008 (factory v7 slice 4, walk 0's score) added the pass per item, the trips back, the merged change's own tests, `--route`/`--items` and the score block. Record #7016 (factory v7 slice 4, the limits table and the Needs line) added `--wider`, so the small route is scored with and without the Needs lines, and the sandbox-refusal trip. Record #7007 (factory v7 slice 4) added `tools/engine-replay-set.js`, which builds the 12 medium items' folders, `size` file included, by the rule fixed on 2026-12-11. Record #7009 gave each route its own stamp, the bar and the attempts.
- Updated by #7021 (Planner visit and its plan): the medium route replays the plan station.
- Updated by #7022 (Plan check and the planner split): on the medium route the plan check and the planner split run after the plan station, and an item the check gives back at Plan carries `givenBack`.
