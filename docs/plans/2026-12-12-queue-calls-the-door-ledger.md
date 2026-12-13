# Open Items — Queue calls the door (#7013)

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | ops | Step 2.5 divergence: origin/main was 17 commits ahead of the local main checkout at run start; the worktree caught up by fast-forward at creation | fixed | Post-creation catch-up merged origin/main into the worktree branch (59afa0b2bc to 3d9912b12c) |
| 2 | build | SDD ruling (procedural) carried as audit, not staged: Task 2 may leave Task 3's fixture parity rows red | observation | — |
| 3 | build | SDD ruling — No resolvable integration branch prints the policy-unreadable Warning: ratify or reverse at the Review Console (staged/sdd-ruling-1.md) | accepted | Ratified at the Review Console (unattended auto-resolve); Defers: no |
| 4 | build | SDD ruling — fakeRun answers git show and ls-tree in queue-pull-fixtures.js: ratify or reverse at the Review Console (staged/sdd-ruling-2.md) | accepted | Ratified at the Review Console (unattended auto-resolve); Defers: no |
| 5 | build | SDD ruling — Fix the door's absent-conventions crash in this build: ratify or reverse at the Review Console (staged/sdd-ruling-3.md) | accepted | Ratified at the Review Console (unattended auto-resolve); Defers: no |
| 6 | build | SDD ruling (procedural) carried as audit, not staged: Task 4 fix re-review on the Fast tier | observation | — |
| 7 | build | SDD ruling — Final reviewer's declined-to-judge lines set aside: ratify or reverse at the Review Console (staged/sdd-ruling-4.md) | accepted | Ratified at the Review Console (unattended auto-resolve); Defers: no |
| 8 | build | SDD ruling (procedural) carried as audit, not staged: One targeted fix for two residual fix-wave minors | observation | — |
| 9 | build/skill | dispatch-queue-exclusion-addition extends: a pass may now ask the door per record (engine-small, #7013) through plugin/bin/lib/dispatch/door-github.js over deps.run, with the fence's runFence sharing the same code; the skill does not yet mention a pass that makes per-record GitHub reads | fixed | Skill names the per-record door shape and its cost (4d809e3e9b) |
| 10 | review | door-github.js re-implemented claim.js refused/must/parse/defaultBranch/fileAtMain and skipped checkSlug (3a/3e, medium) | fixed | Shared helpers exported from claim.js; door-github.js calls them and runs checkSlug (4d809e3e9b) |
| 11 | review | door-github.js:44 GRAPHQL_FAILED fallback was dead (guard tested the whole message) (gap-sweep, low) | fixed | Guard tests the detail; test added (4d809e3e9b) |
| 12 | review | door-github.test.js:168 passed a stray second argument to api() (3f, low) | fixed | Dropped (4d809e3e9b) |
| 13 | review | engine-small.js:21 POLICY_PATH copy of door.js not pinned (3a, low) | fixed | Kept local (door loads lazily), comment plus equality test (4d809e3e9b) |
| 14 | review | engine-small.js:108 per-record door reads unbounded when GitHub fails systemically (3d, medium) | fixed | Circuit breaker after 2 consecutive GitHub read failures; test added (4d809e3e9b) |
| 15 | review | engine-small.js:109 NoCredentialError branch untested; name-matched set uncommented (3f/3g, low) | fixed | Test added; comment on string matching (4d809e3e9b) |
| 16 | review | queue-pull.js:1329 door client built eagerly; a throw became a step error (3e, low) | fixed | Lazy openDoor; a throw leaves in-line records unread; test added (4d809e3e9b) |
| 17 | review | queue-pull.js:128 PASSES row said mcp fails-open though the pass excludes on files (gap-sweep, low) | fixed | mcp column set to same (4d809e3e9b) |
| 18 | review | queue-pull.test.js:4373 AC2.1 wider arm never gave the door the wider setting (3f, low) | fixed | Policy written where the door reads it; setting asserted per arm (4d809e3e9b); resolves console item cef9adf4cf0b |
| 19 | review | small-route.test.js:17 pinned the whole export list; :70 re-derived the removed predicate (3f, low) | fixed | Asserts isSmallRoute absent; literal [1, 6] (4d809e3e9b) |
| 20 | review | base-failed-marker.js:5 comment said the queue reads the marker (3a, low) | fixed | Comment names the door (4d809e3e9b) |
| 21 | review | queue-pull.js:1541 door-over-gh wiring twice (3e, low) | accepted | Tiebreak: doorReader is shared; each caller keeps a one-line gh adapter that must differ |
| 22 | review | queue-pull.test.js:4493 unresolved-slug test stubs the door client (3f, low) | accepted | Tiebreak: the doorReader unresolved-slug path is tested directly (line ~4549) |
| 23 | review | engine-small.js:128 a failed permission read is cached for the pull (gap-sweep, medium) | accepted | Tiebreak: admin-labels.js documents the null cache as deliberate; records wait one pull only |
| 24 | review | engine-small.js:115 a door-held blocked record prints no stderr line (gap-sweep, low) | accepted | Tiebreak: the entry is still written to the exclusions file the drain reports from |
| 25 | review | engine-small.js:109 an unexpected throw for one record aborts the whole pass, so every gathered entry is dropped (3c, low) | fixed | Applied staged/review-1.patch at the Review Console (unattended auto-resolve) in 4a256516b4 |
| 26 | wrap-up | pr — PR #7058 — this run's own pr-first PR; disposition is Phase 4's merge decision | observation | — |
| 27 | wrap-up | suite — residue probe skipped via --no-suite — suite state taken from the verify pass at b3f1972bdc (PR CI test run 49048884646: 45528 pass, 0 fail) | observation | — |
