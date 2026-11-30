# Open Items — 6384: Run one named item from Schedule through Test

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | ops | Step 2.5: origin/main was 1 commit ahead of the main checkout at run start (the #6384 plan) | fixed | Worktree fast-forwarded to 47168d1ba5 before any commit |
| 2 | ops | Step 2.6 shape check: plan Tasks 2 and 4 each touch more than 5 files | accepted | auto: proceed anyway; each is one cohesive module set with its tests, and each is marked Review risk high |
