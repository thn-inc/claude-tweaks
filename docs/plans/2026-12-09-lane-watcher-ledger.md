# Open Items — Watcher (#6857)

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | ops | Pre-flight branch-divergence-check: origin/main was 8 commits ahead of local main at Step 2.5; the worktree caught up by merging origin/main after creation | fixed | Post-creation catch-up merged origin/main (95093242f1) into the worktree branch before any build work |
| 2 | ops | Step 2.8 file-overlap warning not computed: preflight-records.js hit GitHub GraphQL resource limits over ~1000 open records | observation | Informational only — claim proceeded; directOverlaps for #6857 against its own Key Files were empty in the blocker-landing call |
| 3 | build | tests/statusline.test.js originUrlFromConfig [includeIf] case fails locally on this Mac (actual null vs included url) — file untouched by this build (diff: watcher.js, lane-watcher.js, their tests, plugin-structure.md); environment-dependent git includeIf behaviour | observation | Outside this diff; PR CI (ubuntu) is the suite verdict — routed to the digest at wrap-up if CI is green |
