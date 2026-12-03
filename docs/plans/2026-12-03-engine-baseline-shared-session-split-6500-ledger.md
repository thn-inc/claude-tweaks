# Open Items — The engine baseline splits a shared session's tokens between its runs by working folder (#6500)

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | ops | Pre-flight branch-divergence-check: origin/main was 6 commits ahead of the local checkout's HEAD (reason-not-auto: requires-judgment) | fixed | Worktree caught up with origin/main by the post-creation merge (fast-forward to 2d6fcca0ed) before the materialize commit |
| 2 | build | SDD ruling — Ruling 4 (two-transcript shared-session) applies only to sessions of two or more record runs: ratify or reverse at the Review Console (staged/sdd-ruling-1.md) | open | — |
| 3 | build | SDD ruling — AC6.1 second variant compares points with assertClose, not strict equality: ratify or reverse at the Review Console (staged/sdd-ruling-2.md) | open | — |
| 4 | build | SDD ruling — RULE's two-transcript clause scoped to multi-run sessions: ratify or reverse at the Review Console (staged/sdd-ruling-3.md) | open | — |
| 5 | build | SDD ruling — RULE leaves "a lone run is counted whole" implied: ratify or reverse at the Review Console (staged/sdd-ruling-4.md) | open | — |
| 6 | build | SDD ruling — RULE omits the run's-own-second-id clause (docs and header state it): ratify or reverse at the Review Console (staged/sdd-ruling-5.md) | open | — |
| 7 | build | SDD ruling — report.js prints the counting rule cut at RULE.length, not 1000: ratify or reverse at the Review Console (staged/sdd-ruling-6.md) | open | — |
| 8 | build/skill | transcript-payload-verification extends: every main and subagent assistant line carries a string cwd and no message.id spans two cwds (two real drain sessions, 75 files, 5485 lines, 2026-12-03), which readUsage keepCwd and the engine baseline's split rely on | observation | — |
