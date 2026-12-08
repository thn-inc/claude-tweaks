# Open Items — The engine's line: set aside and priority first (#6816)

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | ops | Pre-flight: origin/main was 33 commits ahead of the local main checkout at run start | observation | Worktree caught up with origin/main at creation (merge); no action needed |
| 2 | build | SDD ruling — card-note repositories are not read for settings; a note line keeps the last written orderBy: ratify or reverse at the Review Console (staged/sdd-ruling-1.md) | open | — |
| 3 | build | SDD ruling — readSettings re-reads settings comments every pass (spec Deliverable), not shared with the upkeep: ratify or reverse at the Review Console (staged/sdd-ruling-2.md) | open | — |
| 4 | build | A claim this machine holds with no checkpoint (crash between claimIssue and writeAdmit) is not released when admit then refuses the item; set-aside joins part-of-an-order and blocked on this existing run-item.js refused path | deferred | Defer-reason: pre-existing-outside-diff — run-item.js admitPath/refused is not in this diff; the same leak exists today for part-of-an-order and blocked refusals |
