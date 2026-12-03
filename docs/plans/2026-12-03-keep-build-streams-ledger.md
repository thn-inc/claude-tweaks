# Open Items — Keep a Build worker's stream after the item's folder is deleted (#6544)

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | ops | Pre-flight branch-divergence-check: origin/main was 5 commits ahead of local main | acknowledged | Post-creation catch-up fast-forwarded the worktree to origin/main b268e734d6 before any commit |
| 2 | ops | File-overlap note: #6544 overlaps open #6466 on docs/engine-files.md | acknowledged | Warning only; the user named #6544 alone. Merge order decides who adapts the shared table |
| 3 | build | SDD ruling (procedural) carried as audit, not staged: Accept tests moved to sibling accept-keep-streams.test.js — accept.test.js hit run-tests-shard.test.js 100,000 ms ceiling whose own message prescribes a sibling split — costs a second file to read if wrong | observation | — |
