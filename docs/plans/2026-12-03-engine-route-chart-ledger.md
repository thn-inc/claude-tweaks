# Open Items — Draw the route from the process data, and fail when the picture is out of date (#6522)

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | ops | Pre-flight branch-divergence-check: origin/main was 2 commits ahead of the local main checkout at run start | fixed | Post-creation catch-up merged origin/main into the worktree branch (a1a4807c52 → 06f0ad0157) |
| 2 | review | Medium test-quality: CLI exit-1 stops (invalid data, id collision) untested at tools/engine-route-chart.js:126 | fixed | Fixed in 1e86d205a: run() seam plus exit-1 test, both mutations proven red |
| 3 | review | Low test-quality: back-arrow assertion expected the raw back-to name, not the sanitized id, at tests/engine-route-chart.test.js:57 | fixed | Fixed in 1e86d205a: assertion expects safe(back-to) |
