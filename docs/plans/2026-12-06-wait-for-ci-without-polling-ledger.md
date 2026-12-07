# Open Items — Wait for CI without polling (#6729)

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | ops | Pre-flight branch-divergence-check: origin/main was 15 commits ahead of local main at run start; the worktree caught up via Post-creation catch-up. | fixed | Fixed: worktree merged origin/main (fd58e2c to 3aceb36) before any build commit. |
| 2 | build | Pre-existing failure outside this diff: tests/statusline.test.js originUrlFromConfig [includeIf] case fails on origin/main 3aceb36 too (reproduced in a detached scratch worktree) | observation | Observation: not caused by this build; outside-diff notice for the digest at wrap-up. |
