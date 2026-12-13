# Open Items — Parts of an order (#7026)

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | ops | Pre-flight branch-divergence-check: origin/main was 17 ahead of local main at run start (the worktree catch-up fast-forwarded it) | open | — |
| 2 | ops | Score the small route (node tools/engine-replay-score.js on the replay set) and commit the plugin/engine/scored.json it writes to PR #7060: the order material kind changes the small route's scored data, so scored-stamp.test.js is red until then (reason-not-auto: requires-judgment) | open | — |
| 3 | build | Correct the #7026 record body to the reading the build took (usage line, build.task, sizeVisit, --order headings, one place per waits row, door order behind the setting line) and say so in the PR body | open | Defer-reason: blocked-dependency (the corrections are final only once the build and review land) |
| 4 | build | SDD ruling (procedural) carried as audit, not staged: Task 6 reuses Task 5's ref-joining helper (refsText) from status.js rather than a second copy | observation | — |
| 5 | build | SDD minor: order.js OWNER_NAME accepted . and .. as owner or name | fixed | fixed in 8d44b2e2f (rejected before any call; tests added) |
| 6 | build | SDD parked (Task 4): a held part the door no longer gives to the engine is in no line-event list (a held single that is set aside shows in setAside with taken; a held part does not) | observation | Ruling: plan-mandated (every other verdict puts a part in no list; an item that waits is taken by neither lane); display-only gap noted for the digest |
| 7 | build | SDD minor: engine status --order left the exit code 0 for an unreadable blocker | fixed | fixed in 793fcc832 (code 1; tested with a discrimination run) |
| 8 | build | order.js mergedState's two oldest guards (!ref, typeof ref.repo !== 'string') have no test of their own; a later guard catches every realistic input | observation | no internal producer passes a null ref or non-string repo (blockingRefs always builds strings) |
