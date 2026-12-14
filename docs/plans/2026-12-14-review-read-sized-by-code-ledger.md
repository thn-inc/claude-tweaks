# Open Items — Review read sized by code (#7024)

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | ops | Pre-flight branch-divergence-check: origin/main was 22 commits ahead of local main at run start; worktree caught up with origin/main after creation | open | — |
| 2 | ops | Manual step (post-merge, maintainer): start the medium route first score on the replay set (node tools/engine-replay-score.js <the replay set> --route medium, two runs, bar 9 of 12 medium items kept and above the small route score by more than the spread) and commit the stamp the tool writes (reason-not-auto: requires-judgment) | open | — |
| 3 | build | Merge duty: when this branch merges #7023/#7022 code whose splitPath calls #7022's splitTask, renumber reviewFix.notes (n, last and later notes) in that split move and pin it with a test — a split note task must keep its fix range (spec: a note's task that does not fit is split via splitTask) | open | — |
