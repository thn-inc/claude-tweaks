# Open Items — Session lane baseline for a medium item (#7006)

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | ops | Pre-flight: origin/main was 17 commits ahead of the main checkout at run start; the worktree caught up at creation | fixed | No post-merge action: the worktree was created at origin/main's tip (caught up at creation, logged in decisions.md); nothing outstanding for this run |
| 2 | build | SDD ruling — skip reason built as size.replace(':', '-') (not-size-low / not-size-medium), not the plan's size.slice(5): ratify or reverse at the Review Console (staged/sdd-ruling-1.md) | accepted | ratified at Review Console — the spec's reasons and AC1.1/AC1.2 name not-size-*; the plan text was wrong |
| 3 | build | SDD ruling — ruleFor test pins the medium rule's opening with startsWith (the plan's '60-character' literal is 59 characters): ratify or reverse at the Review Console (staged/sdd-ruling-2.md) | accepted | ratified at Review Console — the literal itself is what the plan meant |
| 4 | build | SDD ruling — no test drives tools/engine-baseline.js's failed-validation exit: ratify or reverse at the Review Console (staged/sdd-ruling-3.md) | accepted | ratified at Review Console — committedBaseline of any computeBaseline result always validates, so the branch is defensive and unreachable without a test-only seam |
| 5 | wrap-up | Residue sweep: suite probe not run (skipped via --no-suite, fact pack); suite state comes from the verify pass stamp and PR CI | observation | — |
