# Open Items — Record the room-rule shares from 20 hours of room samples (#6882)

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | ops | Pre-flight branch-divergence-check: origin/main was 5 commits ahead of local main at run start | fixed | Post-creation catch-up merged origin/main into the worktree branch (a2882222db) before any edit |
| 2 | wrap-up | Near-miss: tests/statusline.test.js includeIf originUrlFromConfig case fails on this Mac (baseline-adjudicated; green in PR CI) | accepted | Don't capture: already filed as #6532 (host ~/.gitconfig includeIf dependency); nothing new to add |
| 3 | wrap-up | Friction: Step 2.8 file-overlap warning ran 7.5 min over 995 open issues and failed with GraphQL 'Resource limits for this query exceeded' | accepted | Don't capture: already filed as #5623 (unbounded overlap warning exhausts GraphQL on a large queue) |
| 4 | wrap-up | Residue sweep: test-suite probe not run (skipped via --no-suite); suite state taken from the verify pass stamp (PR CI test run 48237277540 green on 6bb88aa9bc) | observation | Observation: the probe was deliberately skipped; CI verification covers the suite |
