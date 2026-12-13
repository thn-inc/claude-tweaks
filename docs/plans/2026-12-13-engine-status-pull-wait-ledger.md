# Open Items — Engine status shows what waits for a pull (#7028)

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | ops | Pre-flight branch-divergence: origin/main was 8 commits ahead of the local main checkout at run start; the worktree's post-creation catch-up merged them | fixed | caught up at worktree creation (d0e4812617 → 0a09f3be05) |
| 2 | build | SDD ruling — claims read cost kept per spec (~55 s/repo while items wait), documented; follow-up needs a human design call: ratify or reverse at the Review Console (staged/sdd-ruling-1.md) | open | — |
| 3 | build | SDD ruling — given-back comment time counts toward since only for a given-back item (AC7), no change: ratify or reverse at the Review Console (staged/sdd-ruling-2.md) | open | — |
| 4 | review/hindsight | Hindsight — claim-history.js keeps a pass-through CLAIM_MESSAGE alias of issues/claims.js's CLAIM_COMMIT_MESSAGE (staged/reflect-1.md) | accepted | accepted: pinned equal by claim-history.test.js:99, cosmetic; the other hindsight lenses (approach, structure, convention, skill-worthy) found nothing |
