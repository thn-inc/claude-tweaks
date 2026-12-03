---
files:
  - tools/engine-replay-score.js
  - tools/engine-replay-score/score-item.js
  - tools/engine-replay-score/replay-set.js
  - tools/engine-replay-score/stamp.js
  - tests/bin-lib/engine/scored-stamp.test.js
  - plugin/engine/process.json
  - plugin/engine/briefs/*.md
---

# Score a Brief Change on the Replay Set Before It Ships

**Persona:** the maintainer who has just edited one of the engine's briefs (say `plugin/engine/briefs/review.md`) to cut its tokens. They are on the Mac the engine runs on, with the replay set of past small items in a folder outside this repository and last run's output lines saved beside it.
**Goal:** find out, on past items whose outcome is known, whether the changed brief still does the work before it ships, and get the stamp the repository's test demands.
**Entry point:** `node tools/engine-replay-score.js <replay set>`, from the checkout that holds the edit.
**Success state:** one JSON line per item on stdout, `scored {n} of {n} items; stamp written to plugin/engine/scored.json` on stderr, exit 0, and `tests/bin-lib/engine/scored-stamp.test.js` green again.

## Steps

### 1. See that the edit is held until it is scored
- **URL:** `node tools/run-tests.js tests/bin-lib/engine/scored-stamp.test.js`
- **Action:** run the stamp test after editing the brief. It fails with `the scored files changed since they were scored: run node tools/engine-replay-score.js <replay set>`. A new brief or `docs/workers/` file fails with `{name} is not in the stamp: score it`.
- **Should feel:** expected, not alarming. The test names exactly what to run.
- **Should understand:** the stamp covers `plugin/engine/process.json`, every file under `plugin/engine/briefs/` and every file under `docs/workers/`. Line endings do not count, and neither do dot-files or `~` backups. These files and the stamp logic are all guarded, so the change also reaches the maintainer at merge.
- **Red flags:** the test passing after an edit to a scored file, or failing on a `.DS_Store`.

### 2. Run the replay set
- **URL:** `node tools/engine-replay-score.js <replay set>`
- **Action:** pass the folder of item folders. Each one is named by its issue number and holds `issue.md`, `base` (one full commit id) and `merged.diff`. Each item is built, tested and reviewed in a throwaway clone that holds the item's base and its history and nothing later, so no worker can reach the merged answer. The workers get today's briefs, process data and convention documents. A line prints as soon as its item finishes.
- **Should feel:** slow but legible. Each line arrives on its own; nothing is pushed and the repository is untouched until the end.
- **Should understand:**
  - A scoring line holds `item`, `testsFirstTime`, `filesChanged`, `filesBesideMerged`, `tokens` (input, output, cacheWrite, cacheRead) and `findings`.
  - Build and Review each get the engine's own tries, so a worker that ends without a usable result is tried again as the engine would try it, and the line's tokens count every try.
  - After Build passes, the convention check runs as the engine's does. A change whose convention document the workers neither read nor were handed goes back to Build with that document, and the new visit gets its tries afresh. This is the only trip back the harness takes: a failing test or a Review finding is recorded in the line, not sent back.
  - When the engine would have held the item after Build (a gap card; on the last try a ceiling, a partial card or no valid card; or a third convention trip back, `a third trip back to build would be needed (convention-not-read)`) but the worker finished its turn and left a change, that change is tested and reviewed anyway, and the line carries a seventh key, `held`, with the reason.
  - When the worker finished its turn but Build left no change at all, that is scored too, not reported as not run. The line has `testsFirstTime: false` (nothing was tested), empty `filesChanged` and `filesBesideMerged`, the tokens of the Build tries that ran, and `findings: null` (Review is not run on an empty diff). `held` names why, for example `no usable end in 2 tries (ended with no change)` or `a gap card: {question} (no change)`.
  - No line names the replay set's location, the scratch folder, the checkout or the home folder: they print as `<replay set>`, `<scratch>`, `<checkout>` and `~`.
- **Red flags:** an absolute path in any printed line; a line missing one of the six keys.

### 3. Read the lines against last run's
- **URL:** stdout, beside the previous run's saved lines
- **Action:** compare the two runs item by item: did the tests pass the first time, did the worker change files the merged change never touched, did the tokens fall, and did Review still find what it found before?
- **Should feel:** a judgment the maintainer owns. The harness decides nothing; workers are nondeterministic, so one item's change is a question, not a verdict.
- **Should understand:** the stamp says the files were scored, not that the scores were good. A cheaper brief that finds less is the anti-goal, and only this reading catches it.
- **Red flags:** treating exit 0 as approval of the change.

### 4. Handle an item that could not run
- **URL:** a line `{"item":"…","notRun":"<reason>"}` and the stderr line `scored {k} of {n} items; {n-k} could not run; no stamp written`
- **Action:** read the reason, then fix the item in the replay set, for example by fixing its `base`, filling an empty `issue.md`, or replacing a `merged.diff` that names no file. Alternatively, accept a worker outcome the harness could not score, such as `the Build worker had no usable end in 2 tries (died (exit))`. Then run again.
- **Should feel:** firm. No item is skipped quietly, and the exit code is 1 until every item has run.
- **Should understand:**
  - Not run is for an item the harness could not carry to a scoring line. These are all of its reasons:
    - **The item folder:** the name is not an issue number; `issue.md`, `base` or `merged.diff` cannot be read; `issue.md` is empty; `base` does not hold one full commit id; or `merged.diff` names no file.
    - **The clone:** the clone fails; the base commit is not in this checkout; or the project card at the base has no usable `tests.affected`.
    - **Build:**
      - the worker could not start (a fault of the setup, a material kind over its limit, a launch error);
      - the worker was stopped;
      - it printed nothing in two tries in a row;
      - its tries ran out and the last worker died, was stopped, or left a stream cut short (a gap card whose stream is cut short says the worker met a gap it cannot settle);
      - the worker's tree could not be staged;
      - a convention document the trip back must hand over is not in this checkout, or the documents would be over the convention limit.
    - **Test:** the local commit fails; or the test command could not run on its commit, or was stopped.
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
- **Action:** commit the brief change and the rewritten stamp together. The stamp holds a note, the hash, the scored file names, the item count and the date.
- **Should feel:** a ritual completed, so the change can go to review.
- **Should understand:** the stamp is never written by hand. Running the harness is the only way to make the test green.
- **Red flags:** a stamp edited without a run; a stamp whose `items` is smaller than the replay set.

## Origin

Built by record #6390 (factory v7 slice 2, storyboard 1's scoring task).
