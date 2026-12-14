# Open Items — Engine comment on the setting pull request (#7030)

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | ops | Pre-flight branch-divergence-check: origin/main was 20-21 commits ahead of local main at run start; post-creation catch-up merged it into the worktree | fixed | Post-creation catch-up merged origin/main (d0e4812617 to 6e5ed952c1) |
| 2 | build | SDD ruling — flatOrNull skips YAML markers and list items: ratify or reverse at the Review Console (staged/sdd-ruling-1.md) | open | — |
| 3 | build | SDD ruling — rebase-merged line change gets no reply: ratify or reverse at the Review Console (staged/sdd-ruling-2.md) | open | — |
| 4 | build | SDD ruling — door grant verdict replaces the auto:build label filter: apply or decline at the Review Console (staged/build-deviation-1.md) | open | — |
| 5 | build | tests/statusline.test.js originUrlFromConfig [includeIf] fails in the scoped verify runs; it fails identically on a clean origin/main checkout on this machine (environmental git include config; the file is on verify-scope.json's flaky list) | observation | Observed only; not caused by this diff (reproduced on origin/main) |
| 6 | build | A pending setting-prs.json row settled on a later pass takes that pass's time as commentedAt, not the comment's own time | observation | Nothing reads commentedAt's value; recorded for whoever reads the file |
