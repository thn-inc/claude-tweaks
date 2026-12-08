# Open Items — Lane files and mode (#6854)

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | ops | Pre-flight branch divergence: origin/main was 44 commits ahead of local main at Step 2.5; the worktree caught up by merging origin/main at creation | fixed | Fixed by the post-creation catch-up merge bb4e85934e (origin/main merged into the worktree branch before any build commit) |
| 2 | build | SDD ruling (procedural) carried as audit, not staged: Task 4 review minors fixed inside Task 5 | observation | — |
| 3 | build | SDD ruling — Bare ct-lane mode names why the lane behaves as off: ratify or reverse at the Review Console (staged/sdd-ruling-2.md) | open | — |
| 4 | build | SDD ruling — Holding preview still runs on Windows: ratify or reverse at the Review Console (staged/sdd-ruling-3.md) | open | — |
| 5 | build | SDD ruling — updateEntry race with takeForRemoval stays deferred: ratify or reverse at the Review Console (staged/sdd-ruling-4.md) | open | — |
| 6 | build | SDD ruling (procedural) carried as audit, not staged: One more targeted fix for the AC 18-shaped residual | observation | — |
| 7 | build | updateEntry can recreate an entry another process took between its read and rename (plugin/bin/lib/lane/entries.js); safe while only the owner updates or removes its live entry | deferred | Defer-reason: blocked-dependency — who removes an entry when is the Watcher part (#6857); staged as SDD ruling sdd-ruling-4 |
| 8 | build/docs | FAIL_CLOSED_KEYS lists outside this diff omit stationEvent (#5902) and listSessions (#6854): .claude/skills/gh-api-module-pattern/cli-wrapper-contract.md and docs/journeys/call-a-plugin-bin-cli-in-process-from-a-test-5374.md | fixed | Fixed in 0aefe6e29d — both lists now name stationEvent and listSessions |
