# Open Items — Watcher (#6857)

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | ops | Pre-flight branch-divergence-check: origin/main was 8 commits ahead of local main at Step 2.5; the worktree caught up by merging origin/main after creation | fixed | Post-creation catch-up merged origin/main (95093242f1) into the worktree branch before any build work |
| 2 | ops | Step 2.8 file-overlap warning not computed: preflight-records.js hit GitHub GraphQL resource limits over ~1000 open records | observation | Informational only — claim proceeded; directOverlaps for #6857 against its own Key Files were empty in the blocker-landing call |
| 3 | build | tests/statusline.test.js originUrlFromConfig [includeIf] case fails locally on this Mac (actual null vs included url) — file untouched by this build (diff: watcher.js, lane-watcher.js, their tests, plugin-structure.md); environment-dependent git includeIf behaviour | observation | Outside this diff; PR CI (ubuntu) is the suite verdict — routed to the digest at wrap-up if CI is green |
| 4 | build | SDD ruling (procedural) carried as audit, not staged: Task 8 go-red proof runs in a scratch checkout, never an in-place edit | observation | — |
| 5 | build | SDD ruling — Task 4: keep the two inline ENOENT rethrow guards (no helper): ratify or reverse at the Review Console (staged/sdd-ruling-1.md) | open | — |
| 6 | build | SDD ruling — Task 8 AC13.1 burns BURN(3200); sleep 2 instead of a ~2.2 s burn: ratify or reverse at the Review Console (staged/sdd-ruling-2.md) | open | — |
| 7 | build | SDD ruling — Unbounded shell search kept per AC 3; bounding/cancel belongs to Hook records heavy runs: ratify or reverse at the Review Console (staged/sdd-ruling-3.md) | open | — |
| 8 | build/skill | lock-race-test-seam extends: a wx claim with a stale-takeover lock (plugin/bin/lib/lane/watcher.js claimShell) was proven by a seeded interleaving harness over an fs fake (480 orderings, tests/bin-lib/lane/watcher.test.js), not file-lock.js's read seam — a wrinkle the skill does not yet name | open | — |
