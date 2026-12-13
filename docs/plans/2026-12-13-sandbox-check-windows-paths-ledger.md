# Open Items — Windows regression: sandbox-check tests assert macOS-only path spellings (#7087)

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | ops | Pre-flight branch-divergence: origin/main was 9 commits ahead of the main checkout's HEAD at run start | fixed | Post-creation catch-up merged origin/main (ff49aa7d0) into the worktree branch before any edit |
| 2 | wrap-up | Reflect near-miss: tests/statusline.test.js:988 includeIf case fails on local git 2.56.1 while PR CI passes; it escalated the express lane | deferred | Defer-reason: tangential — digested by policy (deferral-digest-reasons) at https://github.com/thn-inc/claude-tweaks/issues/6418#issuecomment-7667402330 |
| 3 | wrap-up | Reflect friction: flow Step 2.8 file-overlap warning over ~992 open records hit GitHub GraphQL resource limits after 7 minutes | deferred | Defer-reason: tangential — digested by policy (deferral-digest-reasons) at https://github.com/thn-inc/claude-tweaks/issues/6418#issuecomment-7667402330 |
| 4 | wrap-up | pr — PR #7091 — this run's own pr-first PR; disposition is Phase 4's merge decision | observation | Phase 4 merge decision |
| 5 | wrap-up | residue suite probe not run (skipped via --no-suite in the fact pack); suite state is the verify pass stamp at 98f40f6 (CI test run 49075727170, green) | observation | suite verdict taken from the runner pass stamp |
