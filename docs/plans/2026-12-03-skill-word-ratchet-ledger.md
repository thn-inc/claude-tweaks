# Open Items — A size limit on skills that fails only on growth, and an authoring guide that deletes first (#6521)

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | ops | Pre-flight: origin/main was 2 commits ahead of local main at run start | fixed | Post-creation catch-up merged origin/main into the worktree branch (06f0ad0157) |
| 2 | build | Held deliverable: docs/skill-authoring.md first section (check first, delete first, one home per kind of knowledge) and Size paragraph rewrite | open | Defer-reason: blocked-external — maintainer ruling (hub item 289): the guide feeds the scored worker convention docs/workers/skill-text.md; unblocks when the measured period after slice 2 ends |
| 3 | build | tests/statusline.test.js 'originUrlFromConfig: an [includeIf] after the local origin (git answers the included url) defers to git' fails locally with git 2.56.1 (actual null, expected the included url); it fails identically on an origin/main extract and main's CI is green, so it is environmental and outside this diff | open | Defer-reason: pre-existing-outside-diff — reproduced on origin/main; route at wrap-up |
| 4 | build | SDD ruling — a missing baseline file is a baseline error, not a crash: ratify or reverse at the Review Console (staged/sdd-ruling-1.md) | open | — |
| 5 | build | SDD ruling (procedural) carried as audit, not staged: T2 Step 6 passes `--baseline` with the worktree's absolute tools/skill-word-baseline.txt to the CLI run ove... | observation | — |
| 6 | build | SDD ruling (procedural) carried as audit, not staged: the re-review's minor (the indented-line test does not discriminate lowerBaseline's new untouched-indented-... | observation | — |
| 7 | build | SDD ruling — the re-review's out-of-scope note (ac4-proof.txt has no exit-code line for the two git archive steps) is handled when the PR body quotes the evidence at wrap-up: add that both extraction steps exited 0: ratify or reverse at the Review Console (staged/sdd-ruling-2.md) | open | — |
| 8 | build | SDD ruling — final-review Important 2 (a stale baseline line on main gives silent headroom, so growth up to the stale limit passes CI): ratify or reverse at the Review Console (staged/sdd-ruling-3.md) | open | — |
| 9 | build | SDD ruling — final-review minor "lowerBaseline always writes LF": ratify or reverse at the Review Console (staged/sdd-ruling-4.md) | open | — |
| 10 | build | SDD ruling — final-review minor "new-skill message suggests a plain line": ratify or reverse at the Review Console (staged/sdd-ruling-5.md) | open | — |
