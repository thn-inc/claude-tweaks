# Open Items — Take the CI verdict for conflict resolutions, type checks and lint instead of a local whole run (#6656)

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | ops | Step 2.5 pre-flight: origin/main was 2 commits ahead of local main at run start | observation | Post-creation catch-up fast-forwarded the worktree to 8cf82d1; nothing persists on this branch |
| 2 | build | Init proposal of ci.types and ci.lint sources (spec D2) waits on #6623's ci-source-proposal module | deferred | Defer-reason: blocked-dependency — #6623 not merged; wrap-up files the follow-up against its module |
