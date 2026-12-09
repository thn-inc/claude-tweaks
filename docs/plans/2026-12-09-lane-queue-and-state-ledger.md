# Open Items — Lane queue and state (#6856)

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | ops | Pre-flight branch-divergence-check: origin/main was 8 commits ahead of local main at run start; worktree caught up by merge at creation | open | — |
| 2 | build/skill | lock-race-test-seam extends: this build proved lock and guard tests red with a node --require preload that rewrites the module at load (no scratch worktree, shared tree untouched), and held the lane lock in busy-lock tests by hand-making the lock dir with a live owner pid — both worth documenting beside the read-seam pattern | open | — |
