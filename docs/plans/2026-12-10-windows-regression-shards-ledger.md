# Open Items — Shard the post-merge Windows regression job (#5685)

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | ops | Pre-flight: origin/main was ahead of local HEAD at Step 2.5 (d11db4c, then 1288382); merged into the worktree at catch-up | fixed | Fixed: post-creation catch-up merged origin/main (4920339) |
| 2 | ops | Step 2.8 file-overlap warning not computed (preflight-records over 996 open records exited 1) | acknowledged | Acknowledged: warning only, never a gate; claim proceeded on #5685 alone |
