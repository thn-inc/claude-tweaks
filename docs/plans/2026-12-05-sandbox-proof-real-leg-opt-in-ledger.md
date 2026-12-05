# Open Items — Sandbox proof runs the card's near-full test suite on every run although that leg decides nothing (#6621)

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | ops | Pre-flight: the main checkout was 17 commits behind origin/main when the run started. | fixed | The worktree's post-creation catch-up fast-forwarded the branch to origin/main aeab601cb5 before its first commit; nothing left to do. |
