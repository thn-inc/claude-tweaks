# Open Items — Prove the engine's identity with a real token and write the first day into the setup document

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | ops | Pre-flight branch divergence: origin/main was 4 commits ahead of local main | observation | Worktree caught up to origin/main (4ef5c52802) by the post-creation catch-up merge |
| 2 | ops | Make the scratch repository (private, one CI workflow that can fail, empty .engine-scratch at the default branch root), enrol it on the hub, run engine check in its checkout (reason-not-auto: requires-judgment) | open | — |
| 3 | ops | Run node tools/engine-identity-proof.js owner/name on a machine where the hub was chosen and write its output into #6459 (reason-not-auto: requires-signoff) | open | — |
