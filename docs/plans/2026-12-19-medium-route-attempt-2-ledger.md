# Open Items — Medium route attempt 2: split on a repeated partial card, clearer needs, more item trips (#7216)

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | ops | pre-flight: origin/main was 7 commits ahead of local HEAD at run start; the worktree caught up to origin/main at creation | acknowledged | caught up by the post-creation merge (be607c0571); no residual divergence |
| 2 | build | SDD ruling (procedural) carried as audit, not staged: the real-planner split test lives in run-item-task.test.js, not run-item-plan.test.js (its harness cannot reach a split) | observation | — |
| 3 | build | SDD ruling — partial-card open text also lands on small-route checkpoint ends (shared judge; unused there): ratify or reverse at the Review Console (staged/sdd-ruling-1.md) | open | — |
| 4 | build/skill | engine-replay-harness: extended in this branch with the partial-card split route (judge-try partialSplitEnd shared by taskPhase and buildTries); no divergence left | observation | skill updated in the same branch (Task 5); nothing further |
