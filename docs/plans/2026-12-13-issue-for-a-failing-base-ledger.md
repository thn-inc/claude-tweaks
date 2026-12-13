# Open Items — Issue for a failing base (#7001)

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | ops | Pre-flight branch-divergence-check: origin/main was 16 commits ahead of the local main the worktree branched from | fixed | Post-creation catch-up merged origin/main into the worktree branch (9d6ad2c4b6 to 6ee11fbb57) before any build commit |
| 2 | build | SDD ruling (procedural) carried as audit, not staged: Task 1 may modify plugin/bin/lib/engine/run-item.js (only the enterFailing call in testPhase, to pass installT | observation | — |
| 3 | build | SDD ruling (procedural) carried as audit, not staged: Task 1 review minor "no test asserts a path in an install tail line is scrubbed" is fixed in Task 3 | observation | — |
| 4 | build | SDD ruling — Task 1 review minor "installTail map does not guard a non-string scrub result" needs no change: ratify or reverse at the Review Console (staged/sdd-ruling-3.md) | open | — |
| 5 | build | SDD ruling — Task 2 review minor "parseBaseFailedMarker does not tolerate an embedded CR/LF beyond trim" needs no change: ratify or reverse at the Review Console (staged/sdd-ruling-4.md) | open | — |
| 6 | build | SDD ruling — Task 3 concern "... 10 more": ratify or reverse at the Review Console (staged/sdd-ruling-5.md) | open | — |
| 7 | build | SDD ruling (procedural) carried as audit, not staged: Task 3 concern "TODO/TBD in a failing line fails shapeGate" | observation | — |
| 8 | build | SDD ruling (procedural) carried as audit, not staged: Task 3 review minors "issueBody re-publishes Key Files per shrink pass (≈6s on 5,000 files)" and "machine inst | observation | — |
| 9 | build | SDD ruling — Task 3 review minor "listLines counts ids" needs no change: ratify or reverse at the Review Console (staged/sdd-ruling-8.md) | open | — |
| 10 | build | SDD ruling — Task 4 review minor "claim read before the comment, not just before the state change" needs no change: ratify or reverse at the Review Console (staged/sdd-ruling-9.md) | open | — |
| 11 | build | SDD ruling — Task 4 re-review minor "scrubOf needs ctx.dir" needs no change: ratify or reverse at the Review Console (staged/sdd-ruling-10.md) | open | — |
| 12 | build | SDD ruling — final review minor 6 (status.js/loop.js unchanged; issue line lives in failingBlock) is intended: ratify or reverse at the Review Console (staged/sdd-ruling-11.md) | open | — |
| 13 | build | SDD ruling (procedural) carried as audit, not staged: residual-after-fix-wave targeted fix (build override of SDD's single wave) for 410/404 gone handling, hourly p | observation | — |
| 14 | build | SDD ruling — re-review minor "adopt comment always uses 'fails other tests now'" is parked: ratify or reverse at the Review Console (staged/sdd-ruling-13.md) | open | — |
| 15 | build | SDD ruling (procedural) carried as audit, not staged: one more targeted fix round beyond /build's single residual override | observation | — |
| 16 | build | SDD ruling (procedural) carried as audit, not staged: a final targeted round | observation | — |
| 17 | build | SDD ruling — final re-review minors "no red run shown for claim.test.js's 410 mapping test" and "base-issue.test.js:852 com: ratify or reverse at the Review Console (staged/sdd-ruling-16.md) | open | — |
| 18 | build/skill | engine-github-call-naming extends: a gh status claim-store's classifyGhApiError does not classify (HTTP 410) reaches the engine client as network-failure; a status the engine must act on is mapped in claim.js's api and undone in claimStoreApi so v6 claim code keeps its reading (#7001) | observation | skill enrichment candidate for wrap-up |
