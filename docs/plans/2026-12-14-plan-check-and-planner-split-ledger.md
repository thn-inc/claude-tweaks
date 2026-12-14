# Open Items — Plan check and the planner split (#7022)

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | ops | Pre-flight branch-divergence-check: origin/main was 20 commits ahead of the local main checkout; the worktree caught up at creation | fixed | Post-creation catch-up fast-forwarded the worktree to 6e5ed95 |
| 2 | build | SDD ruling — a change answer at the plan · split hold goes back to plan · write (planAgain): ratify or reverse at the Review Console (staged/sdd-ruling-1.md) | open | — |
| 3 | build | SDD ruling — a split visit whose plan is over plan.split's material gives back as large: ratify or reverse at the Review Console (staged/sdd-ruling-2.md) | open | — |
| 4 | build | SDD ruling — final-review findings left as they are: decision-bound or not defects: ratify or reverse at the Review Console (staged/sdd-ruling-3.md) | open | — |
| 5 | build/skill | Skill engine-replay-harness extended: planCheckTries in score-item.js now mirrors planCheckPhase and splitPhase, and shares replanOf with the engine so the replan text cannot drift (mirror list updated in the skill) | observation | — |
| 6 | review | plugin/bin/lib/engine/plan.js:241 — runSplit lazily required plan-check.js for parseSplit (require cycle) — parseSplit moved into plan.js | fixed | Fixed in 8dc0c75029 |
| 7 | review | plugin/bin/lib/engine/plan-check.js:143 — Two copies of the without helper — one exported from item-state.js | fixed | Fixed in 8dc0c75029 |
| 8 | review | tools/engine-replay-score/score-item.js:408 — planCheckTries re-implemented the give-back mapping — shared givingBack and noSplitLeft in plan-check.js, parity tests | fixed | Fixed in ccdfca1064 |
| 9 | review | plugin/bin/lib/engine/plan-check.js:160 — The no-split-left rule written twice — one noSplitLeft helper | fixed | Fixed in ccdfca1064 |
| 10 | review | plugin/bin/lib/engine/run-item.js:397 — No comment said why no-split-left is checked in the phase — comment added at each call | fixed | Fixed in ccdfca1064 |
| 11 | review | tools/engine-replay-score/score-item.js:523 — Replay priced split tokens at the write model — splitTokens priced at models.split.model | fixed | Fixed in dbef6bde49 |
| 12 | review | tools/engine-replay-score/score-item.js:693 — Plan station tokens included split visits priced at the write tier — split tokens kept apart | fixed | Fixed in dbef6bde49 |
| 13 | review | tests/engine-replay-score/score-item.test.js:1455 — Oversized visit picked by call order — picked by its missing argument | fixed | Fixed in dbef6bde49 |
| 14 | review | plugin/bin/lib/engine/plan-check.js:26 — Run-level give-back for a too-large plan visit not pinned — run test added | fixed | Fixed in fd5dc34b78 |
| 15 | review | plugin/bin/lib/engine/plan-check.js:63 — Raw planner paths reached door.pathReason — canonicalPath first, root and non-relative forms refused fail-closed | fixed | Fixed in 2d3b67aa3f |
| 16 | review | plugin/bin/lib/engine/plan.js:148 — Split visit sent the task files' text under the cap that made the task not fit — it sends a path and size listing | fixed | Fixed in e44e55d08b |
| 17 | review | plugin/bin/lib/engine/give-back.js:58 — Plan-large give-back read back as Build — readGivenBack reads station Plan; status and pull-wait print at Plan | fixed | Fixed in 9ee1be2ba5 |
| 18 | review | plugin/bin/lib/engine/run-item.js:688 — judgeSplit wrote the plan before its closing move, so a kill could split twice — splitFrom and finishSplit make it restart-safe | fixed | Fixed in a9b129e872 |
| 19 | review | plugin/bin/lib/engine/plan-check.js:147 — Re-review: startSplit could write a null splitFrom the checkpoint check refuses — left out when null | fixed | Fixed in 0171c59640 |
| 20 | review | plugin/bin/lib/engine/plan-check.js:4 — Re-review: header said checkPlan calls only the two functions it is handed — now names the path helpers too | fixed | Fixed in 0171c59640 |
| 21 | review | tools/engine-replay-score/score-item.js:410 — The replay harness calls loadRelease directly with no seam | accepted | accepted — the replay harness loads the release as the engine does at run time; no test needs a seam, and a seam used by nothing is speculative (CLAUDE.md simplicity first) |
| 22 | review | plugin/bin/lib/engine/plan-check.js:149 — startSplit and splitTask sit in plan-check.js beside the pure checkPlan | accepted | accepted — the spec's Technical Approach puts splitTask in plan-check.js for One task a visit (#7023) to call; moving it would contradict the record |
| 23 | review | plugin/bin/lib/engine/plan-check.js:3 — Header calls the module pure while it also exports moves | accepted | accepted — the header says checkPlan is pure and lists startSplit and splitTask separately as moves; the re-review's header correction (commit 0171c59640) covers the one false clause |
| 24 | review | tests/bin-lib/engine/plan-check.test.js:156 — Test asserts exact sizeOfTask call counts | accepted | accepted — the count pins AC behavior (each task sized once); loosening it would lose that pin |
| 25 | review | plugin/bin/lib/engine/run-item.js:1251 — Re-review: finishSplit writes an interrupted event yet counts the split when the tally cannot be read | accepted | accepted — deliberate and commented: the changed plan proves the split passed; a made-up finished event would be worse |
| 26 | review/hindsight | [skill: engine-crash-and-signal-tests] Crash-window pattern 'record the input's fingerprint at the start move' (startSplit splitFrom, recoverRestart finishSplit) not named in the skill | deferred | Defer-reason: tangential — staged/reflect-1.md (Destination: edit .claude/skills/engine-crash-and-signal-tests/SKILL.md) resolves at the Review Console |
