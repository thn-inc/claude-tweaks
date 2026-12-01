# Open Items — Report the measure and its guards (#6394)

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | ops | Step 2.5 pre-flight: local main was 4 commits behind origin/main | fixed | Pre-creation reconcile fast-forwarded main to origin/main (484b9165b7) before the worktree was cut; post-creation catch-up merges were no-ops |
