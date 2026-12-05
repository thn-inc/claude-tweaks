# Open Items — engine check fails on a private repository whose plan allows no branch rules (#6619)

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | flow | Step 2.5 pre-flight: origin/main was 15 commits ahead of the main checkout's HEAD at run start | observation | Post-creation catch-up fast-forwarded the worktree to origin/main 0630711273 |
| 2 | build | SDD ruling — plan refusal read from the raw gh response (planRefusal flag in pulls.js refused()), not the collapsed message: ratify or reverse at the Review Console (staged/sdd-ruling-1.md) | open | — |
