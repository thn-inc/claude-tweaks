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
  - plugin/engine/limits.json
  - plugin/bin/lib/engine/limits.js
  - plugin/engine/briefs/*.md
---

# Score a Brief Change on the Replay Set Before It Ships

**Persona:** the maintainer who has just edited one of the engine's briefs (say `plugin/engine/briefs/review.md`) to cut its tokens. They are on the Mac the engine runs on, with the replay set of past small items in a folder outside this repository and last run's output lines saved beside it.
**Goal:** find out, on past items whose outcome is known, whether the changed brief still does the work before it ships, and get the stamp the repository's test demands.
**Entry point:** `node tools/engine-replay-score.js <replay set> [--route <name>] [--items small|medium] [--wider]`, from the checkout that holds the edit. With no flag it scores the small route on the small items, with the builder's brief as it is when the setting line `engine-takes-wider` is absent.
**Success state:** one JSON line per item on stdout, the score block and `scored {n} of {n} items; stamp written to plugin/engine/scored.json` on stderr, exit 0, and `tests/bin-lib/engine/scored-stamp.test.js` green again.

## Steps

### 1. See that the edit is held until it is scored
- **URL:** `node tools/run-tests.js tests/bin-lib/engine/scored-stamp.test.js`
- **Action:** run the stamp test after editing the brief. It fails with `the scored files changed since they were scored: run node tools/engine-replay-score.js <replay set>`. A new brief or `docs/workers/` file fails with `{name} is not in the stamp: score it`.
- **Should feel:** expected, not alarming. The test names exactly what to run.
- **Should understand:** the stamp covers `plugin/engine/process.json`, every file under `plugin/engine/briefs/` and every file under `docs/workers/`. Line endings do not count, and neither do dot-files or `~` backups. These files and the stamp logic are all guarded, so the change also reaches the maintainer at merge.
- **Red flags:** the test passing after an edit to a scored file, or failing on a `.DS_Store`.

### 2. Run the replay set
- **URL:** `node tools/engine-replay-score.js <replay set> [--route <name>] [--items small|medium] [--wider]`
- **Action:** pass the folder of item folders. Each one is named by its issue number and holds `issue.md`, `base` (one full commit id) and `merged.diff`. The medium items' folders, `size` file included, are built by `node tools/engine-replay-set.js` (`docs/engine-setup.md`). Each item is built, tested and reviewed in a throwaway clone that holds the item's base and its history and nothing later, so no worker can reach the merged answer. The workers get today's briefs, process data and convention documents. A line prints as soon as its item finishes. The flags choose what to score and in which form of the brief. `--wider` gives every Build the admitted plan's wider setting, so the builder's input carries `plugin/engine/briefs/needs.md` after the brief, as the engine does for a record whose door read `engine-takes-wider: on` (#7016); without it the brief is today's, byte for byte. The flag may be given once; a second one exits 2 with the usage line. `--route {name}` names a route in the process data (`no route {name} in the process data` and exit 2 when there is none; `the harness cannot replay the station {station} of the route {name} yet` and exit 2 when it has a station the harness cannot run). `--items small|medium` picks the items by size; it defaults to the route's own size (small for the small route, medium for the medium route), any other route needs an explicit `--items`, and any other word exits 2 with the usage line. The size is the word `small` or `medium` in an optional `size` file in the item folder, trimmed. An item with no such file is small. An item whose size is not known (a folder name that is no issue number, a `size` file holding another word, or one that cannot be read) is in no selection: it prints its `notRun` line, is not counted in the selected total, and still blocks the stamp and makes the run exit 1.
- **Should feel:** slow but legible. Each line arrives on its own; nothing is pushed and the repository is untouched until the end.
- **Should understand:**
  - A scoring line holds `item`, `testsFirstTime`, `filesChanged`, `filesBesideMerged`, `tokens` (input, output, cacheWrite, cacheRead), `findings`, then `held` (only when the engine would have held the item), `route`, `pass`, `failed` (only when `pass` is false), `ceilings`, `trips`, `testsLastTime`, `mergedTests` and `points`.
  - Build and Review each get the engine's own tries, so a worker that ends without a usable result is tried again as the engine would try it, and the line's tokens count every try.
  - After Build passes, the convention check runs as the engine's does. A change whose convention document the workers neither read nor were handed goes back to Build with that document, and the new visit gets its tries afresh.
  - Trips back follow the engine's order. A failing Test sends the item back to Build with the failing output (`tests-failed`). A Review finding sends it back with the finding (`finding`). A convention document not read sends it back as above (`convention-not-read`). A failing Test whose failure block for a test file the item changed holds a refusal the limits table (`plugin/engine/limits.json`) names, such as `ps: operation not permitted`, goes back to Build before any base comparison, with the table's own note for that refusal (no worker words it), on the same trip count. A block of a file the item did not change, or a block with no file, takes the trip above. If that check throws, stderr prints `item N: the sandbox-refusal check was skipped: {why}` and the item takes the trip above. The four share one count against the process's `roundTrips`; `trips` is that count. Past the limit the engine would hold the item, so the line carries `held: a third trip back to build would be needed ({reason})`, and the tree it left is tested and reviewed once more with no further trip. Before a `tests-failed` trip the failing tests are first run on the base, as the engine's Test step does: a green base takes the trip, and a red base holds the item with no trip counted (`held: the base {short id} fails on this machine too, so the failure is the setup's, not the item's; no trip was counted`).
  - Each item passes or fails. `pass` is false, with `failed` holding the first of these that applies, when: `held: {why}`; `given back` (no station of today's small route gives an item back, so it never fails an item yet); `a visit ended at the ceiling`; `the Test step failed`; `a finding left as is`. `ceilings` counts the visits' tries that ended at a ceiling, and `testsLastTime` is whether the last Test step passed (false when no Test ran).
  - When the engine would have held the item after Build (a gap card; on the last try a ceiling, a partial card or no valid card; or a trip back past the limit) but the worker finished its turn and left a change, that change is tested and reviewed anyway, and the line carries `held` with the reason.
  - When the worker finished its turn but Build left no change at all, that is scored too, not reported as not run. The line has `testsFirstTime: false` (nothing was tested), empty `filesChanged` and `filesBesideMerged`, the tokens of the Build tries that ran, and `findings: null` (Review is not run on an empty diff). `held` names why, for example `no usable end in 2 tries (ended with no change)` or `a gap card: {question} (no change)`.
  - `mergedTests` says how the merged change's own test files fared when laid over the worker's tree after every worker ended: `passed`, `failed`, or `not laid over: {first line of why}` (for example `not laid over: the merged change touches no test file`, `not laid over: a binary test file` or `not laid over: Build left no change`). It reads `merged.diff` from the replay set and fetches nothing into the clone.
  - `points` is the item's cost in points: Build's tokens are counted under the implement model's family and Review's under the read model's family (the family from `baseline.familyOf`, else the model id), and `baseline.pointsOf` prices them with `weights.json`. Tokens of a family `weights.json` has no entry for add no points. `points` is `null` when `weights.json` cannot be read.
  - No line names the replay set's location, the scratch folder, the checkout or the home folder: they print as `<replay set>`, `<scratch>`, `<checkout>` and `~`.
- **Red flags:** an absolute path in any printed line; a line missing one of its keys.

### 3. Read the lines and the block against last run's
- **URL:** stdout, beside the previous run's saved lines, and the score block on stderr
- **Action:** compare the two runs item by item: did the item pass, did the tests pass the first time, did the worker change files the merged change never touched, did the tokens fall, and did Review still find what it found before?
- **Should feel:** a judgment the maintainer owns. The harness judges each item's route by a fixed rule but gives no verdict on whether the scored change is good; workers are nondeterministic, so one item's change is a question, not a verdict.
- **Should understand:** after the last line, stderr prints the score block: one table for the run, with the date, the route, the size, the set (`the set: {n} items ({s} small, {m} medium), under version control` or `..., not under version control`) and a row for the route with its points. A pass is the harness's verdict on one item, not a verdict on the change. The stamp says the files were scored, not that the scores were good. A cheaper brief that finds less is the anti-goal, and only this reading catches it.
- **Red flags:** treating exit 0 as approval of the change.

### 4. Handle an item that could not run
- **URL:** a line `{"item":"…","notRun":"<reason>"}` and the stderr line `scored {k} of {n} items; {n-k} could not run; no stamp written`
- **Action:** read the reason, then fix the item in the replay set, for example by fixing its `base`, filling an empty `issue.md`, or replacing a `merged.diff` that names no file. Alternatively, accept a worker outcome the harness could not score, such as `the Build worker had no usable end in 2 tries (died (exit))`. Then run again.
- **Should feel:** firm. No item is skipped quietly, and the exit code is 1 until every item has run.
- **Should understand:**
  - Not run is for an item the harness could not carry to a scoring line. These are all of its reasons:
    - **The item folder:** the name is not an issue number; `size` holds neither `small` nor `medium` (`size holds neither small nor medium`) or cannot be read (`size cannot be read ({code})`); `issue.md`, `base` or `merged.diff` cannot be read; `issue.md` is empty; `base` does not hold one full commit id; or `merged.diff` names no file.
    - **The clone:** the clone fails; the base commit is not in this checkout; or the project card at the base has no usable `tests.affected`.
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
- **Action:** commit the brief change and the rewritten stamp together. Only the default run (`--route small --items small`) writes the stamp, with or without `--wider` (the flag changes what the builder is handed, not the stamp); any other run prints `no stamp written: one stamp for each route is not in this release` and writes none. The stamp holds a note, the hash, the scored file names, the item count and the date.
- **Should feel:** a ritual completed, so the change can go to review. A change to a brief that reaches the small route, such as the Needs fragment, is scored in both forms: the default run, then the run with `--wider` last, which prints its lines and writes no stamp of its own.
- **Should understand:** the stamp is never written by hand. Running the harness is the only way to make the test green.
- **Red flags:** a stamp edited without a run; a stamp whose `items` differs from the number of small items in the replay set (the stamp counts the selected small items only, so medium items do not count); a run on a set with no item of the selected size, which exits 2 with `the replay set holds no {size} item` and writes none.

## Origin

Built by record #6390 (factory v7 slice 2, storyboard 1's scoring task). Record #7008 (factory v7 slice 4, walk 0's score) added the pass per item, the trips back, the merged change's own tests, `--route`/`--items` and the score block. Record #7016 (factory v7 slice 4, the limits table and the Needs line) added `--wider`, so the small route is scored with and without the Needs lines, and the sandbox-refusal trip. Record #7007 (factory v7 slice 4) added `tools/engine-replay-set.js`, which builds the 12 medium items' folders, `size` file included, by the rule fixed on 2026-12-11.
