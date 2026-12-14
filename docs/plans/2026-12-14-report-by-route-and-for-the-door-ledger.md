# Open Items — Report by route and for the door (#7029)

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | ops | Pre-flight divergence: origin/main was 22 commits ahead of the main checkout HEAD at flow start; caught up by the post-creation merge of origin/main | fixed | Merged origin/main into the worktree at creation (2875457dea) |
| 2 | ops | Stacked start on open blockers #7023 and #7002 per the orchestrating session; merge origin/main again when either lands | open | — |
| 3 | build | SDD ruling (procedural) carried as audit, not staged: Task 1 also exports fileHistory({ github, slug, path, since? }) -> [{ sha, at }] (the commits list firstCommit | observation | — |
| 4 | build | SDD ruling (procedural) carried as audit, not staged: Task 6's unit test uses one refused item waiting 31 h and one 2 h → "1 item · the longest 31 h"; the walk-5 fi | observation | — |
| 5 | build | SDD ruling — per-commit file reads in firstCommitHolding conflict with the spec's "one paged call per repository per kind": ratify or reverse at the Review Console (staged/sdd-ruling-1.md) | open | — |
| 6 | build | SDD ruling — window membership: ratify or reverse at the Review Console (staged/sdd-ruling-2.md) | open | — |
| 7 | build | SDD ruling — held questions are counted by the held event's own time in the window; "waiting now" is every open hold of the: ratify or reverse at the Review Console (staged/sdd-ruling-3.md) | open | — |
| 8 | build | SDD ruling — parts.laneMerged counts session-lane entries whose issue has a parent order (lane entries gain order: number\|n: ratify or reverse at the Review Console (staged/sdd-ruling-4.md) | open | — |
| 9 | build | SDD ruling — all-in mergedByEither = medium engineMerged + session-lane medium merges of items the engine took (lane entrie: ratify or reverse at the Review Console (staged/sdd-ruling-5.md) | open | — |
| 10 | build | SDD ruling — walk 5's scoring entry labels ("both briefs", "after a change to its plan brief, one run") cannot be derived f: ratify or reverse at the Review Console (staged/sdd-ruling-6.md) | open | — |
| 11 | build | SDD ruling — "waited for a session pull over a day" runs from the engine's refusal to the item's first session claim after : ratify or reverse at the Review Console (staged/sdd-ruling-7.md) | open | — |
| 12 | build | SDD ruling — "set aside by you on a hold" = items in the window set stopped while held (a decided 'stop' after a held event: ratify or reverse at the Review Console (staged/sdd-ruling-8.md) | open | — |
| 13 | build | SDD ruling — a failing-base episode is tied to its issue by the issue body's engine-base-failed marker sha7 matching the ba: ratify or reverse at the Review Console (staged/sdd-ruling-9.md) | open | — |
| 14 | build | SDD ruling — an episode starts at its first base-failed waiting event of any verdict (cannot-tell included, matching bases.: ratify or reverse at the Review Console (staged/sdd-ruling-10.md) | open | — |
| 15 | build | SDD ruling — "the session lane's, by reason" counts the items the door left for the session lane in the window (the engine': ratify or reverse at the Review Console (staged/sdd-ruling-11.md) | open | — |
| 16 | build | SDD ruling — readyAtOf reads the union of bases.json's failing-base issues and the marker-search issues, so a marker-tied i: ratify or reverse at the Review Console (staged/sdd-ruling-12.md) | open | — |
| 17 | build | SDD ruling (procedural) carried as audit, not staged: tests/engine-identity-proof.test.js must stay green | observation | — |
| 18 | build | SDD ruling (procedural) carried as audit, not staged: both calls are pure, the list is a handful of issues | observation | — |
| 19 | build | SDD ruling — the sandbox check's "red while the base passed" and "red on main after a release" count every non-pull_request: ratify or reverse at the Review Console (staged/sdd-ruling-13.md) | open | — |
