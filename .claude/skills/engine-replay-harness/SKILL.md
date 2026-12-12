---
name: engine-replay-harness
description: Use when changing how the engine's Build or Review step runs a try, a visit or a trip back (`plugin/bin/lib/engine/run-item.js`'s `implementPhase`, `checksPhase`, `conventionTrip` and `reviewPhase`, `tries.js`, `judge-try.js`, `build.tripConventions`), adding a worker brief or another scored file, editing `tools/engine-replay-score/`, or when `tests/bin-lib/engine/scored-stamp.test.js` is red. Covers the replay harness as a second caller of the engine's steps, what is shared and what is mirrored by hand, the parity test, the scoring stamp and how to clear it, and what counts as not run. Keywords - replay set, replay harness, engine-replay-score, scoreItem, buildTries, buildVisits, reviewTries, judge-try, launchEnd, buildEnd, reviewEnd, continueEnd, tripConventions, scored.json, scored-stamp, stamp, rescore, not run, empty Build, held, parity.
---

# Engine replay harness

## Overview

`tools/engine-replay-score.js` scores the engine's briefs, process data and worker convention documents on past items whose outcome is known (#6390). For each item it runs the engine's own Build, convention check, Test and Review steps in a throwaway repository that holds only the item's base, and prints one JSON line. It is a second caller of the engine's step modules. A change to how the engine runs a step can leave the harness scoring a machine the engine no longer is, and nothing in `run-item.js` points at the harness.

## Key Patterns

### Shared decisions live in engine modules; the order is mirrored by hand

The harness calls the engine's modules (`build.runBuild`, `build.afterBuild`, `build.tripConventions`, `testStep.runTest`, `baseTest.compareWithBase`, `review.runReview`, `findings.mergePass`, `tries.afterEnds`) and judges each try through `plugin/bin/lib/engine/judge-try.js` (`launchEnd`, `buildEnd`, `reviewEnd`, `continueEnd`), which `run-item.js`'s `judge` and `judgeReview` also call. The order of tries, visits and trips is mirrored by hand in `tools/engine-replay-score/score-item.js`: `buildTries` follows `implementPhase`, `buildVisits` follows `checksPhase` and `conventionTrip`, `reviewTries` follows `reviewPhase`, and `score()`'s trip loop follows `testPhase` (the base comparison, then the `tests-failed` trip on a green base), `routePhase` (the `finding` trip) and `tripBack` (all trips on one counter against `proc.roundTrips`). Each mirror's comment names the engine function it follows.

When you change one of those engine functions:

- A decision the harness must take as the engine does (what a try's end means, which documents a trip hands over) goes into a shared engine module that both call. #6390's whole-branch review found the harness judging tries by its own copy and skipping the convention trip back; both were fixed by extraction (`judge-try.js`, `build.tripConventions`), not by a second copy.
- A change to the order (a new trip reason, a new phase between Build and Test, a different round-trip limit) is made in the matching mirror in the same change.
- Add a case to `PARITY` in `tests/engine-replay-score/score-item.test.js`. It records every `judge-try.js` call from `runItem` over `tests/bin-lib/engine/engine-world.js` and from the harness for the same worker ends, and asserts that the two lists are equal and that the engine's matches a literal list. A caller that judges by its own copy records fewer calls.

### The scoring stamp

`plugin/engine/scored.json` holds one stamp for each route (`tools/engine-replay-score/stamp.js`). A route's stamp hashes that route's part of `plugin/engine/process.json` (its stations, steps and limits, and what every route shares), its briefs, and `docs/workers/` for the small route only (a named risk for medium items). `tests/bin-lib/engine/scored-stamp.test.js` turns red for a route whose files changed after its last scoring run, and for a file under `plugin/engine/briefs/` or `docs/workers/` that no route's row covers. Its message has four lines; the third says whether the route's last stamp `met its bar: one run`, `is under its bar: two runs` or `has not met its bar yet: two runs`, and a route with no bar says `This route has no bar: one run on its small items`. The stamp says the files were scored, not that they are good.

- To clear it, run `node tools/engine-replay-score.js <replay set>` with a replay set kept outside every repository (one folder per item holding `issue.md`, `base` and `merged.diff`; `docs/engine-setup.md`), compare the lines with the previous run's, and commit the rewritten `scored.json` with the change it scored. The harness writes a run into the stamp only when every item ran. A run on the same files adds a run to the route's stamp (a run cannot be thrown away); a run on changed files starts a new stamp and moves the old one to the history.
- Clear a route with a run of that route: the default run for the small route, `--route medium` for the medium route. A route with no row in `stamp.js` prints its score and `no stamp written: the route {name} has no row in tools/engine-replay-score/stamp.js`. A `--items` run that is not the route's own (`--route small --items medium`) is a comparison run: it is written into the small route's stamp as a run on medium items, and it does not clear the stamp test: a small stamp holding only such runs fails (`holds no run on its own small items`) until the small route is scored on its own items.
- `plugin/engine/bar.json` holds each barred route's bar and `attempts`. The verdict is recomputed from the runs and the current `bar.json` on every read and the stored verdict is informational; no reader uses it: "has this route ever met its bar" is not latched, so raising the bar can turn a stamp that met it into one under it. A route needs two runs until one of its stamps has met its bar, one after that. A medium route that has had `attempts` (2) scored attempts without meeting its bar is refused before anything runs (exit 1, nothing written).
- Score `--route small --items medium` before a medium attempt. The beat is measured against that run, frozen into the medium stamp as `against` when the attempt starts. A medium stamp started without it is under its bar (`the small route has not been scored on the medium items`) and still counts as an attempt.
- A route with earlier stamps in its history but no current stamp fails with a named line: score it. An unreadable or unparseable `scored.json` is restored with `git checkout -- plugin/engine/scored.json`, then scored: the tool refuses to score over it.
- A `bar.json` that is there but does not parse stops the tool (exit 1, nothing scored or written) and fails the stamp test with one named line. Do not fix it by deleting the file: a missing `bar.json` means no route has a bar.
- The committed stamp is still in its first form (no `v` field, one hash over the whole process data) until the maintainer's next score writes `v: 2`. Rescore the small route before a change to `process.json` adds the medium route, or the first-form stamp goes red for the small route too.
- Never edit `scored.json` or its hash by hand, and never weaken `stamp.js` or the stamp test to get green: both are on the project card's guarded list and in `merge-sensitive-paths`.
- A new brief (a later station's worker step) is unscored until the harness runs that step. The stamp test names it (`{name} is scored by no route: add it to a route's row in tools/engine-replay-score/stamp.js`); extend `score` in `score-item.js` to run the step, and add the file to its route's row, before writing a stamp over it.
- Editing a long document a `docs/workers/*.md` file is written from (its first line, `Source: {path} sha256 {hex}`, names it: today `docs/hooks.md` and `docs/skill-authoring.md`) stales that worker document's hash (`tests/bin-lib/engine/conventions.test.js`), and refreshing the hash changes a file under `docs/workers/`, so the stamp needs a scoring run too. When the edit changes no worker rule, put the text where the long document already sends readers instead (#6577 moved a lost-cwd detail out of `docs/hooks.md` into `plugin/skills/_shared/policy-schema-coverage.md`, which `docs/hooks.md` names as the one place each gate's reading is stated); otherwise budget the scoring run with the change. Start that run only after the last edit to the long document on the branch, a final-review fix wave included: #6700 started its scoring run before a review fix edited `docs/hooks.md` again, stopped it at 4 of 17 items, and scored twice.

### A measurement is not a not-run

The harness judges each item's route by a fixed rule but gives no verdict on whether the scored change is good; it reports. A Build whose workers ended with no change is an empty Build: its line has no files, Build's tokens, `findings: null` and `held`. A Build the engine would hold (a gap card; on the last try a ceiling, a partial card or no valid card; a trip back past the process's `roundTrips`) is scored on the tree it left, with `held` naming why. The line carries the harness's verdict (`pass`, and `failed` when it is false), `trips` and `mergedTests`; a lay-over that could not be made (`not laid over: ...`) is a measurement too, never a not-run. Not-run is only for what the harness could not run: a setup fault, a stopped or dead last worker, a stream that is not whole, a failed git call. A run with any not-run item writes no stamp, so calling a measurement not-run blocks the stamp for a result the harness did get (#6390 first did this, and reversed it in the same run).

A worker that died on a session or usage limit is a not-run, not a measurement, and `tools/engine-replay-score.js` has no flag that picks one item (`--route` and `--items` choose by route and size), so the one recovery is the whole set again: #6858 lost its last item's Review worker to a usage limit, printed "scored 16 of 17 items; 1 could not run; no stamp written", and spent about 40 more minutes on a full rerun. Start a scoring run with account headroom for the whole set, and keep the partial run's lines to compare against.

A scoring line does not say how many Build tries ran: a line without `held` reads the same whether Build passed on its first try or its second. To show a "first try" criterion, run `scoreItem` from a small driver that wraps `build.runBuild` on the module export before the run (`score-item.js` calls it through the module, so the wrap sees every try) and logs each try's outcome and card status beside the line (#6583's AC3, `ac3-replay-4271.txt` in its run directory). If such criteria keep coming, add the try count to the line instead.

Judge a re-score on the measure the change targets, by its totals. Between single runs of the same item, review findings and files beside the merged diff swing by one either way, so a rule that fails the stamp when any item is worse on any measure flags noise: #6583's brief change cut held Builds from 17 to 11 with no item going the wrong way, while that rule flagged 9 of 17 items, almost all ±1. Name the targeted measure before scoring, report the swings beside it, and do not gate on them. Held counts swing further: two runs of identical scored bytes held 1 Build and then 10, every one "no usable end in 2 tries (a partial card)" (#6858), so a held count alone never judges a brief change.

### Rules kept in other skills

- What a replayed worker can read (no ref, remote or object after the base): `headless-worker-launch`.
- The harness's own path scrubber: `engine-output-path-scrubbing`.

## Anti-Patterns

| Pattern | Why It Fails in This Project |
|---|---|
| Copying a piece of `run-item.js` into the harness | The copy drifts, and the harness scores tries the engine would not take |
| Changing an engine phase without opening its mirror in `score-item.js` | Nothing in `run-item.js` names the harness, and the parity cases cover only the judging calls |
| Hand-writing `scored.json` to clear a red stamp test | The stamp then says a scoring ran that never did |
| Reporting a Build that changed nothing as not run | A worker that produced nothing is a measurement; the not-run also blocks the stamp |
| Planning a change whose Key Files name `docs/hooks.md` or `docs/skill-authoring.md` with no scoring task | The edit stales a `docs/workers/*.md` source hash, refreshing it changes a scored file, and `scored-stamp.test.js` turns red mid-build: #6729 hit it in Task 11 and again when a review fix wave edited `docs/hooks.md`. Put the scoring run in the plan up front, and re-score after any later fix that edits either document |

## Reference

- Code: `tools/engine-replay-score.js`, `tools/engine-replay-score/score-item.js` (`scoreItem`, `buildTries`, `buildVisits`, `reviewTries`), `tools/engine-replay-score/replay-set.js`, `tools/engine-replay-score/stamp.js`, `plugin/bin/lib/engine/judge-try.js`, `plugin/bin/lib/engine/build.js` (`tripConventions`)
- Tests: `tests/engine-replay-score/score-item.test.js` (`PARITY`), `tests/engine-replay-score/cli.test.js`, `tests/engine-replay-score/replay-set.test.js`, `tests/bin-lib/engine/scored-stamp.test.js`
- The merged change's tests and the score block: `tools/engine-replay-score/merged-tests.js` (`layOver`, behind the line's `mergedTests`), `tools/engine-replay-score/block.js` (`renderBlock`, printed on stderr after the last item line), `tools/engine-replay-score/harness-git.js` (the harness's one git runner, used by `score-item.js` and `merged-tests.js`), `passOf` in `score-item.js` (the pass rule behind `pass` and `failed`); tests `tests/engine-replay-score/merged-tests.test.js`, `tests/engine-replay-score/block.test.js`
- Docs: `docs/engine-setup.md` ("Scoring the briefs on the replay set"), `docs/engine-files.md`, `docs/journeys/score-the-briefs-on-the-replay-set-6390.md`
- Related skills: `engine-crash-and-signal-tests` (the step machine the harness mirrors), `headless-worker-launch`, `engine-output-path-scrubbing`
