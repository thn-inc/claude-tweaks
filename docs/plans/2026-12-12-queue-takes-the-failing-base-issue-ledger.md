# Open Items — Queue takes the failing-base issue (#6999)

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | ops | Pre-flight branch-divergence-check: origin/main was 5+ commits ahead of the main checkout's HEAD at Step 2.5 | fixed | Fixed: post-creation catch-up fast-forwarded the worktree branch to ce50dd9ce0754e73ad575234bc380cabf01614ac before any work |
| 2 | build | Final whole-branch review Minor: a failing-base marker line inside a fenced code block still matches hasBaseFailedMarker | observation | Spec-settled, no change: Deliverable 1 says any line of the body and Gotchas accept that a pasted whole marker line moves the issue to the session lane; fence-awareness is for the later part Issue for a failing base to decide |
| 3 | build/skill | dispatch-queue-exclusion-addition covers adding a reason or moving a pass but not narrowing an existing pass's predicate: here the fence mirror needed no edit (runFence calls the same engineSmallExclusions) and the prose sites were the notes paragraph, the report section, the script's header bullet, the policy row and plugin-structure.md | observation | Skill enrichment candidate for wrap-up's Skills curation row |
