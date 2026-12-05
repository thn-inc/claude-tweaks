# Open Items — engine Test step: a failure that main shows in the same environment is charged to the item (#6572)

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | ops | Pre-flight branch-divergence: origin/main was ahead of the local checkout at flow start | fixed | Post-creation catch-up merged origin/main into the worktree branch (b0decb3 to 574219b) |
| 2 | build | SDD ruling — base-tests.json keys the engine version on the running plugin.json (files.engineVersion), not the installed version: ratify or reverse at the Review Console (staged/sdd-ruling-1.md) | open | — |
| 3 | build | SDD ruling — the test world detects a base run from work/.git/HEAD, and detachAt leaves untracked files for runTest's restoreTree to clean: ratify or reverse at the Review Console (staged/sdd-ruling-2.md) | open | — |
| 4 | build | SDD ruling — a cache-hit red-base wait names base-tests.json and no base-test.out (the base did not run for this item): ratify or reverse at the Review Console (staged/sdd-ruling-3.md) | open | — |
| 5 | build | SDD ruling — a red-base waiting event may exceed 300 characters; nothing caps event text and status cuts only the tail: ratify or reverse at the Review Console (staged/sdd-ruling-4.md) | open | — |
| 6 | build | SDD ruling — the AC10 kill enumeration also covers the update from main, not only the base comparison: ratify or reverse at the Review Console (staged/sdd-ruling-5.md) | open | — |
| 7 | build | SDD ruling — Task 6 minors kept as built: put-back mutant pinned by AC4 (direct), mutants as red evidence, process-wide crash seams: ratify or reverse at the Review Console (staged/sdd-ruling-6.md) | open | — |
| 8 | build | SDD ruling — the base-tests.json key ignores the item folder, so a green verdict cached by one item can charge another a trip for a path-dependent cause: ratify or reverse at the Review Console (staged/sdd-ruling-7.md) | open | — |
| 9 | build | SDD ruling (procedural) carried as audit, not staged: one targeted fix after the fix-wave re-review for the untested stop check, the printed-line order and the header skip | observation | — |
| 10 | build | SDD ruling (procedural) carried as audit, not staged: one test-only fix to pin the paths-first order of the red-base wait without a vacuous pass | observation | — |
| 11 | build/skill | engine-output-path-scrubbing diverges from the built waitFor: it says waitFor cuts the text at 300, but waitFor now scrubs the suffix for both audiences and cuts only the text to max(300 - suffix, 200), appending the suffix whole, so a waiting event can run past 300 and callers must put what must survive the printed line's 300 cut first in the suffix (#6572) | open | — |
