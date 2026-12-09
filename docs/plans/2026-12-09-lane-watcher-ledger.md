# Open Items — Watcher (#6857)

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | ops | Pre-flight branch-divergence-check: origin/main was 8 commits ahead of local main at Step 2.5; the worktree caught up by merging origin/main after creation | fixed | Post-creation catch-up merged origin/main (95093242f1) into the worktree branch before any build work |
| 2 | ops | Step 2.8 file-overlap warning not computed: preflight-records.js hit GitHub GraphQL resource limits over ~1000 open records | observation | Informational only — claim proceeded; directOverlaps for #6857 against its own Key Files were empty in the blocker-landing call |
