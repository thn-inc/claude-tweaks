# Open Items — Container lifecycle on a Mac (#6646)

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | ops | Pre-flight: origin/main was 18 commits ahead of the local main checkout when the run started | observation | The worktree was fast-forwarded to origin/main 2dad666bbe before any work; the main checkout itself stays behind because it is dirty (an untracked standalone run directory that is the maintainer's to approve or clear) |
| 2 | ops | Pre-flight: the file-overlap warning against other open records could not be computed (GitHub GraphQL resource limit on a queue of 987 open records) | observation | No overlap check ran for this run; the open pull requests touching tools/test-container are checked by hand before the merge |
