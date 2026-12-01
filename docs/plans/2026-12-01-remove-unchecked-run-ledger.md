# Open Items — Remove the unchecked run once the allowance file is written

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | ops | Pre-flight branch divergence: origin/main was 4 commits ahead of the main checkout at Step 2.5 | fixed | Reconcile fast-forwarded main before worktree creation; worktree catch-up merges were no-ops (base 484b9165b7) |
| 2 | build | SDD ruling — keep the lock legacy-request test as a regression guard: ratify or reverse at the Review Console (staged/sdd-ruling-1.md) | open | — |
| 3 | build | SDD ruling — waiting line path scrub, superseded by the fix wave (terminal prints the real path): ratify or reverse at the Review Console (staged/sdd-ruling-2.md) | open | — |
| 4 | build | SDD ruling — waiting-behaviour tests stay in allowance.test.js: ratify or reverse at the Review Console (staged/sdd-ruling-3.md) | open | — |
| 5 | build/skill | Engine text has two audiences: events leave the machine and stay fully path-scrubbed (<engine folder>, ~), while a waiting line printed to the person at the terminal scrubs only home (sayScrub) so it can name a file to fix; no skill states which engine text is scrubbed how [skill: NEW - engine-output-path-scrubbing] | observation | — |
