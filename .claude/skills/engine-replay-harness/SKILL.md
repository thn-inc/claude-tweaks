---
name: engine-replay-harness
description: Use when changing how the engine's Build, Test or Review step runs a try, a visit or a trip back (`plugin/bin/lib/engine/run-item.js`'s `implementPhase`, `checksPhase`, `conventionTrip`, `testPhase`, `routePhase`, `tripBack` and `reviewPhase`, `tries.js`, `judge-try.js`, `build.tripConventions`), adding a worker brief or another scored file, editing `tools/engine-replay-score/`, or when `tests/bin-lib/engine/scored-stamp.test.js` is red. Covers the replay harness as a second caller of the engine's steps, what is shared and what is mirrored by hand, the parity test, the scoring stamp and how to clear it, and what counts as not run. Keywords - replay set, replay harness, testPhase, brief fragment, --wider, engine-replay-score, scoreItem, buildTries, buildVisits, reviewTries, judge-try, launchEnd, buildEnd, reviewEnd, continueEnd, tripConventions, scored.json, scored-stamp, stamp, rescore, not run, empty Build, held, parity.
---

# Engine replay harness

## Overview

`tools/engine-replay-score.js` scores the engine's briefs, process data and worker convention documents on past items whose outcome is known (#6390). For each item it runs the engine's own Build, convention check, Test and Review steps in a throwaway repository that holds only the item's base, and prints one JSON line. It is a second caller of the engine's step modules. A change to how the engine runs a step can leave the harness scoring a machine the engine no longer is, and nothing in `run-item.js` points at the harness.

## Key Patterns

### The medium items come from a builder whose set is frozen once built

`tools/engine-replay-set.js` (logic in `tools/engine-replay-score/build-set.js`, #7007) builds the medium item folders by the rule fixed on 2026-12-11. The set it writes is frozen once built: it selects every item before writing any folder, refuses (exit 1, nothing written) when a folder already in the set is no longer chosen, and records the rule in `rule.json`. Any change to its checks keeps selection ahead of every write.

### Shared decisions live in engine modules; the order is mirrored by hand

The harness calls the engine's modules (`build.runBuild`, `build.afterBuild`, `build.tripConventions`, `testStep.runTest`, `baseTest.compareWithBase`, `review.runReview`, `findings.mergePass`, `tries.afterEnds`) and judges each try through `plugin/bin/lib/engine/judge-try.js` (`launchEnd`, `buildEnd`, `reviewEnd`, `continueEnd`), which `run-item.js`'s `judge` and `judgeReview` also call. The order of tries, visits and trips is mirrored by hand in `tools/engine-replay-score/score-item.js`: `buildTries` follows `implementPhase`, `buildVisits` follows `checksPhase` and `conventionTrip`, `reviewTries` follows `reviewPhase`, and `score()`'s trip loop follows `testPhase` (on a failed Test, the sandbox-refusal check first, whose refusal is a `tests-failed` trip with the table's note; then the base comparison, then the `tests-failed` trip on a green base), `routePhase` (the `finding` trip) and `tripBack` (all trips on one counter against `proc.roundTrips`). Each mirror's comment names the engine function it follows. What a trip carries forward is shared, not mirrored: every trip drops the one-trip `limit-note` through `checkpoint.carriedMaterial`, which `run-item.js`'s `materialOf` and `conventionTrip` and the harness's `buildVisits` and `tripBack` all call.

When you change one of those engine functions:

- A decision the harness must take as the engine does (what a try's end means, which documents a trip hands over) goes into a shared engine module that both call. #6390's whole-branch review found the harness judging tries by its own copy and skipping the convention trip back; both were fixed by extraction (`judge-try.js`, `build.tripConventions`), not by a second copy.
- A change to the order (a new trip reason, a new phase between Build and Test, a different round-trip limit) is made in the matching mirror in the same change.
- Add a case to `PARITY` in `tests/engine-replay-score/score-item.test.js`. It records every `judge-try.js` call from `runItem` over `tests/bin-lib/engine/engine-world.js` and from the harness for the same worker ends, and asserts that the two lists are equal and that the engine's matches a literal list. A caller that judges by its own copy records fewer calls.

### The scoring stamp

`plugin/engine/scored.json` holds a hash of `plugin/engine/process.json`, `plugin/engine/briefs/` and `docs/workers/` (`tools/engine-replay-score/stamp.js`). `tests/bin-lib/engine/scored-stamp.test.js` turns red when one of them changes, or a new file appears under them, after the last scoring run. The stamp says the files were scored, not that they are good.

- To clear it, run `node tools/engine-replay-score.js <replay set>` with a replay set kept outside every repository (one folder per item holding `issue.md`, `base` and `merged.diff`, and optionally a `size` file reading `medium` — no `size` file means a small item; `docs/engine-setup.md`), compare the lines with the previous run's, and commit the rewritten `scored.json` with the change it scored. The harness writes the stamp only when every item ran.
- Only the default run (no `--route` or `--items`: the small route on the small items) writes the stamp. A run with `--route medium` or `--items medium` that scores every item still exits 0 and prints `no stamp written: one stamp for each route is not in this release`, so the stamp test stays red; clear it with a default run.
- Never edit `scored.json` or its hash by hand, and never weaken `stamp.js` or the stamp test to get green: both are on the project card's guarded list and in `merge-sensitive-paths`.
- A new brief (a later station's worker step) is unscored until the harness runs that step. The stamp test names it (`... is not in the stamp: score it`); extend `score` in `score-item.js` to run the step before writing a stamp over it.
- A brief fragment appended only under a plan setting (`shapes.BRIEF_FRAGMENTS`; today `plugin/engine/briefs/needs.md`, which Build hands after the brief only when the admitted plan is `wider`, #7016) is in the stamp's hash from the moment it lands, but a default run never hands it to a builder, and the default run writes the stamp with or without `--wider`. A green stamp therefore does not show the fragment was scored. Score both forms, the default run and then `--wider` last, so the committed stamp comes from a run that handed builders the fragment (`docs/engine-setup.md`). A fragment behind another plan setting needs its own harness flag, passed the way `run-item.js` passes the setting to `build.runBuild`, before its stamp means anything.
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
| Planning a change to a phase `score-item.js` mirrors (`implementPhase`, `checksPhase`, `conventionTrip`, `testPhase`, `routePhase`, `tripBack`) with no task for its mirror | A record's Key Files name the engine module, not the harness, so the plan leaves the mirror out: #7016's plan added the sandbox-refusal trip to `testPhase` with no `score-item.js` task, and only `/build`'s plan alignment step caught it. Put the mirror's task, with its case in `tests/engine-replay-score/score-item.test.js`, in the plan beside the engine task |

## Reference

- Code: `tools/engine-replay-score.js`, `tools/engine-replay-score/score-item.js` (`scoreItem`, `buildTries`, `buildVisits`, `reviewTries`), `tools/engine-replay-score/replay-set.js`, `tools/engine-replay-score/stamp.js`, `plugin/bin/lib/engine/judge-try.js`, `plugin/bin/lib/engine/build.js` (`tripConventions`)
- Tests: `tests/engine-replay-score/score-item.test.js` (`PARITY`), `tests/engine-replay-score/cli.test.js`, `tests/engine-replay-score/replay-set.test.js`, `tests/bin-lib/engine/scored-stamp.test.js`
- The merged change's tests and the score block: `tools/engine-replay-score/merged-tests.js` (`layOver`, behind the line's `mergedTests`), `tools/engine-replay-score/block.js` (`renderBlock`, printed on stderr after the last item line), `tools/engine-replay-score/harness-git.js` (the harness's one git runner, used by `score-item.js` and `merged-tests.js`), `passOf` in `score-item.js` (the pass rule behind `pass` and `failed`); tests `tests/engine-replay-score/merged-tests.test.js`, `tests/engine-replay-score/block.test.js`
- Docs: `docs/engine-setup.md` ("Scoring the briefs on the replay set"), `docs/engine-files.md`, `docs/journeys/score-the-briefs-on-the-replay-set-6390.md`
- Related skills: `engine-crash-and-signal-tests` (the step machine the harness mirrors), `headless-worker-launch`, `engine-output-path-scrubbing`
