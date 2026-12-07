# Open Items — Wait for CI without polling (#6729)

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | ops | Pre-flight branch-divergence-check: origin/main was 15 commits ahead of local main at run start; the worktree caught up via Post-creation catch-up. | fixed | Fixed: worktree merged origin/main (fd58e2c to 3aceb36) before any build commit. |
| 2 | build | Pre-existing failure outside this diff: tests/statusline.test.js originUrlFromConfig [includeIf] case fails on origin/main 3aceb36 too (reproduced in a detached scratch worktree) | observation | Observation: not caused by this build; outside-diff notice for the digest at wrap-up. |
| 3 | build | SDD ruling (procedural) carried as audit, not staged: C1 | observation | — |
| 4 | build | SDD ruling — C2: ratify or reverse at the Review Console (staged/sdd-ruling-1.md) | open | — |
| 5 | build | SDD ruling — C3: ratify or reverse at the Review Console (staged/sdd-ruling-2.md) | open | — |
| 6 | build | SDD ruling — C4: ratify or reverse at the Review Console (staged/sdd-ruling-3.md) | open | — |
| 7 | build | SDD ruling — C5: ratify or reverse at the Review Console (staged/sdd-ruling-4.md) | open | — |
| 8 | build | SDD ruling — C6: ratify or reverse at the Review Console (staged/sdd-ruling-5.md) | open | — |
| 9 | build | SDD ruling (procedural) carried as audit, not staged: C7 | observation | — |
| 10 | build | SDD ruling — C8: ratify or reverse at the Review Console (staged/sdd-ruling-6.md) | open | — |
| 11 | build | SDD ruling — C9: ratify or reverse at the Review Console (staged/sdd-ruling-7.md) | open | — |
| 12 | build | SDD ruling — C10: ratify or reverse at the Review Console (staged/sdd-ruling-8.md) | open | — |
| 13 | build | SDD ruling — the engine scoring stamp (plugin/engine/scored.json, red scored-stamp.test.js after Task 11 changed docs/hooks: ratify or reverse at the Review Console (staged/sdd-ruling-9.md) | open | — |
| 14 | build | SDD ruling — Final-review Minor 3: ratify or reverse at the Review Console (staged/sdd-ruling-10.md) | open | — |
| 15 | build | SDD ruling — Final-review Critical 1: ratify or reverse at the Review Console (staged/sdd-ruling-11.md) | open | — |
| 16 | build | SDD ruling — residual "ci --run never closes its window done" (re-review out-of-scope observation) is parked: ratify or reverse at the Review Console (staged/sdd-ruling-12.md) | open | — |
| 17 | build | SDD ruling (procedural) carried as audit, not staged: residuals gh-read-gate.js:9 wrap, the journey's step 3 missing --until-deadline, and docs/hooks.md naming only | observation | — |
| 18 | build | SDD ruling — residual cosmetic: ratify or reverse at the Review Console (staged/sdd-ruling-13.md) | open | — |
| 19 | build/skill | pre-tool-use-gate-exemptions: extends — gh-read-gate's hint is the first gate to take the anti-pattern row's second remedy (withGuardRewrite merges a context-only hookSpecificOutput with the guard rewrite, tested on both fields); worth a worked example | observation | Observation: for wrap-up's Skills curation row. |
| 20 | build/skill | engine-replay-harness: extends — a plan whose Key Files include docs/hooks.md must budget the replay scoring run up front (its conventions hash chain into docs/workers/hooks.md turned scored-stamp red mid-build in Task 11) | observation | Observation: for wrap-up's Skills curation row. |
| 21 | build/skill | [route: D4] a child claude process started from a Code Mode session inherits CLAUDE_CODE_EXPERIMENTAL_CODE_MODE and CLAUDE_CODE_CHILD_SESSION (no run_in_background, no transcript); strip them (env -u) for any probe or replay run that must behave like a normal session | observation | Observation: memory candidate for wrap-up. |
