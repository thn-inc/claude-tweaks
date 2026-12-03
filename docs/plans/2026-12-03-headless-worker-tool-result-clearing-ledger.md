# Open Items — Find out whether a headless worker can drop old tool results (#6520)

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | ops | Pre-flight branch-divergence-check: origin/main was 2 commits ahead of local HEAD at run start | fixed | Post-creation catch-up merged origin/main into the worktree branch (a1a4807c52 → 06f0ad0157) |
| 2 | wrap-up | Near-miss: trial parser read context_management from assistant events, where stream-json never carries it, and reported 0 clears | fixed | Recounted from message_delta events before posting; gotcha added to candidate #6540 |
| 3 | wrap-up | Near-miss: composed PR body put an absolute local path in the Resume line of a public PR | accepted | Line made repo-relative on PR #6538 (parser still accepts it); the defect is already tracked by #6421 and #6510, so nothing new filed |
