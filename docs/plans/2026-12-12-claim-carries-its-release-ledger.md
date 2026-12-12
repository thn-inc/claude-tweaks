# Open Items — Claim carries its release (#7010)

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | ops | Pre-flight branch-divergence: local main was 13+ commits behind origin/main at flow start | fixed | Post-creation catch-up merged origin/main into the worktree branch (59afa0b2bc → c637128243) |
| 2 | build | SDD Task 4 minor: issue-claims.md state-paragraph wrap and unguarded fileContent parse in the snippet test | fixed | Fixed in the final-review fix wave, commit 451afd5; scoped re-review ADDRESSED |
| 3 | build/skill | Extends engine golden tests: an engine-written comment that carries the plugin release must be normalized in the golden (deputy.test.js levelOf maps "release":"X.Y.Z" to <release>), or every release-please bump turns it red — worth a line in the engine-replay-harness or engine-crash-and-signal-tests skill | observation | Observation for wrap-up's Skills curation row |
