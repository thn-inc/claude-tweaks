# Open Items — bin/hooks.sh: per-call hooks in exec form (#6700)

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | ops | Pre-flight branch-divergence-check: origin/main was 10 commits ahead of local HEAD at run start | fixed | Post-creation catch-up fast-forwarded the worktree branch to origin/main (2767cc17ca) before any commit |
| 2 | build | Pre-existing local failure: tests/statusline.test.js 'originUrlFromConfig: an [includeIf] after the local origin' fails on this Mac on an untouched origin/main extract too (outside this diff) | observation | Not caused by #6700; outside the diff — routed to the digest at wrap-up per the repo's notice-outside-diff rule |
| 3 | build | Absolute local paths with the maintainer's username remain in 4 files this branch does not touch (three older docs/superpowers/plans/* files and tests/skill-invocation.test.js), found by the final-fix sweep (outside this diff) | observation | Outside the diff — routed to the digest at wrap-up per the repo's notice-outside-diff rule; this branch's own 31 files have no hit |
| 4 | build | SDD ruling (procedural) carried as audit, not staged: Task 2 Minors 2 and 4 closed inside this build by Tasks 4 and 5, branch ships as one PR | observation | — |
| 5 | build | SDD ruling — AC3.1 launcher asserts rewritten to assert the off-PATH warning end to end: ratify or reverse at the Review Console (staged/sdd-ruling-1.md) | open | — |
| 6 | build | SDD ruling — AC7.2 sweep keeps 3 hits (AC6.1 absence assertions name the deleted functions): ratify or reverse at the Review Console (staged/sdd-ruling-2.md) | open | — |
