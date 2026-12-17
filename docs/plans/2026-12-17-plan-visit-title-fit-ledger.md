# Open Items — Plan visit: an over-long task title costs no try (#7203)

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | ops | Pre-flight divergence: local main was 3 commits behind origin/main at run start | fixed | Post-creation catch-up fast-forwarded the worktree to origin/main 39e70cf03f before any work |
| 2 | build | SDD ruling — AC10 ("every new test fails against main's code") read as every test of new behaviour: ratify or reverse at the Review Console (staged/sdd-ruling-1.md) | open | — |
| 3 | build | SDD ruling — re-review Minor "unreachable again.errors branch in parsePlan (plan.js:203)": ratify or reverse at the Review Console (staged/sdd-ruling-2.md) | open | — |
| 4 | build | SDD ruling — a change answer at a Plan hold keeps the last refusal's reasons in the next plan visit (af: ratify or reverse at the Review Console (staged/sdd-ruling-3.md) | open | — |
| 5 | build | SDD ruling — Important 1 (reasons make a retry visit too large): ratify or reverse at the Review Console (staged/sdd-ruling-4.md) | open | — |
| 6 | build | SDD ruling — Minor 4 (parsePlan does not re-validate after the fit): ratify or reverse at the Review Console (staged/sdd-ruling-5.md) | open | — |
| 7 | build | SDD ruling — residual "reasons dropped silently when they would not fit": ratify or reverse at the Review Console (staged/sdd-ruling-6.md) | open | — |
| 8 | build | SDD ruling (procedural) carried as audit, not staged: residual "no test for a retry still too large without its reasons" and "harness splitTries | observation | — |
| 9 | build/skill | engine-replay-harness extends: planTries/splitTries now rebuild and re-size the visit each try once a refused try's reasons change its input (the skill's planTries line says the visit is built once) | open | — |
