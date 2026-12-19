# Open Items — Medium route attempt 2: split on a repeated partial card, clearer needs, more item trips (#7216)

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | ops | pre-flight: origin/main was 7 commits ahead of local HEAD at run start; the worktree caught up to origin/main at creation | acknowledged | caught up by the post-creation merge (be607c0571); no residual divergence |
| 2 | build | SDD ruling (procedural) carried as audit, not staged: the real-planner split test lives in run-item-task.test.js, not run-item-plan.test.js (its harness cannot reach a split) | observation | — |
| 3 | build | SDD ruling — partial-card open text also lands on small-route checkpoint ends (shared judge; unused there): ratify or reverse at the Review Console (staged/sdd-ruling-1.md) | open | — |
| 4 | build/skill | engine-replay-harness: extended in this branch with the partial-card split route (judge-try partialSplitEnd shared by taskPhase and buildTries); no divergence left | observation | skill updated in the same branch (Task 5); nothing further |
| 5 | review | low Convention — plugin/bin/lib/engine/judge-try.js:26: WORK_LEFT_MAX duplicated process.json plan.split work-left limit with nothing tying them; a judge-try test now holds them equal and the comment names the twin | fixed | fixed in 5ca65d3661 |
| 6 | review | low Convention — plugin/bin/lib/engine/judge-try.js:110: partialSplitEnd restated tries.afterEnds deciding-end rule; both now call tries.decidingEnd | fixed | fixed in 5ca65d3661 |
| 7 | review | low Ownability — plugin/bin/lib/engine/judge-try.js:106: partialSplitEnd comment did not name afterEnds as the rule it must match; it now names tries.decidingEnd | fixed | fixed in 5ca65d3661 |
| 8 | review | low Ownability — plugin/bin/lib/engine/run-item.js:1003: taskPhase comment said both tries ended on a partial card; it now says the deciding end is one (two partial ends, or a turns ceiling then a partial one) | fixed | fixed in 5ca65d3661 |
| 9 | review | low Test quality — tests/bin-lib/engine/run-item-task.test.js:853: test name said a split without a partial card; renamed to a split reached by a context ceiling | fixed | fixed in 5ca65d3661 |
| 10 | review | low Test quality — tools/engine-replay-score/score-item.js:189: no harness mirror case for a turns ceiling then a partial card; score-item.test.js case added (red with the split branch disabled) | fixed | fixed in 5ca65d3661 |
| 11 | review | medium Architecture — plugin/bin/lib/engine/run-item.js:1009: the partial-card split planner reads a working copy that still holds the tries edits, which are dropped; the work-left heading now says the edits are not kept and each new task starts from the last commit | fixed | fixed in 5ca65d3661 |
| 12 | review | low Docs — plugin/engine/briefs/task.md:20: the brief made any handed card Open: lines the worker work; scoped to a partial card (2695 of 2700 characters) | fixed | fixed in 5ca65d3661 |
| 13 | review | low Docs — docs/engine-files.md:291: the sentence claiming planSize lists a work-left part described a value never written; removed | fixed | fixed in 5ca65d3661 |
| 14 | review | low Architecture — plan.js:162: splitInput's work-left heading names one cause (two partial ends) | accepted | no change: the only source of workLeft is that cause (taskPhase and its harness mirror); a caller-supplied heading is speculative until a second source exists. The heading was reworded in 5ca65d3661 for the medium finding and keeps its single cause. |
| 15 | review | low Test quality — run-item-task.test.js:788: two tests share the AC3: prefix | accepted | no change: both cover AC3's no-split-left hold, one per end ordering; an AC id naming more than one test is this suite's normal practice |
