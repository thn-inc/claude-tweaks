# Open Items — Run engine workers on the primary account with CLAUDE_CONFIG_DIR unset when cc-router answers configDir null (#6672)

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | ops | Pre-flight branch divergence: origin/main was 3 commits ahead of local main at run start | acknowledged | Absorbed by the worktree's post-creation catch-up merge (200b1d0 to 103367d); nothing left to do |
| 2 | build | SDD ruling — askPicker normalizes an account answer's configDir (absent → null, unusable → fault): ratify or reverse at the Review Console (staged/sdd-ruling-1.md) | open | — |
