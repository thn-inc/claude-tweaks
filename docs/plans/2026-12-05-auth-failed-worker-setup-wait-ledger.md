# Open Items — A worker that cannot log in spends the item's tries instead of making the engine wait (#6668)

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | flow/ops | Pre-flight branch-divergence check: origin/main was 3 commits ahead of local main at Step 2.5 | accepted | Moot: reconcile fast-forwarded local main to origin/main a61ebb44 before the worktree was cut, and the post-creation catch-up merge was a no-op |
| 2 | build | SDD ruling — login-wait retry spacing: next cycle first, then doubling to a 30-minute cap, no strike: ratify or reverse at the Review Console (staged/sdd-ruling-1.md) | open | — |
| 3 | build | SDD ruling (procedural) carried as audit, not staged: fix the fix wave's three re-review residuals in one more round (b1364e542f), not park them | observation | — |
| 4 | build/skill | engine-crash-and-signal-tests extends: a loop-level admission gate that reads a wait another module writes (#6668's loginWaitOf over waiting.json) counts it only while that item can still be handed a turn (a readable checkpoint) and through the same may() the loop passes, and engine status must filter on that same predicate, or a stale wait stops admission forever or status hides a real stop. | open | — |
