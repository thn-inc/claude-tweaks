# Open Items — engine answers: an answer left on the issue is carried out hours later, ahead of a newer one (#6573)

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | ops | Pre-flight branch-divergence: origin/main was 3 commits ahead of local main at start; the worktree caught up at creation | fixed | worktree merged origin/main 864412cbb3 at creation (post-creation catch-up) |
| 2 | build | SDD ruling — an interrupted carry is carried out again, ahead of newer answers: ratify or reverse at the Review Console (staged/sdd-ruling-1.md) | open | — |
| 3 | build | SDD ruling — only a carried reply marks an interrupted carry, never a refusal: ratify or reverse at the Review Console (staged/sdd-ruling-2.md) | open | — |
| 4 | build/skill | engine-crash-and-signal-tests extends: when the engine picks one of several remote comments to act on and that choice can change between passes, a marker-deduplicated reply freezes the first pick, so a restart must resume the choice already announced on the remote (interruptedCarry in answers.js) rather than recompute it | observation | for /wrap-up skills curation |
