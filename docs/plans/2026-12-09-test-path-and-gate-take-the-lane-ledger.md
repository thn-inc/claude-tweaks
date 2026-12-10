# Open Items — Test path and gate take the lane (#6860)

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | ops | Pre-flight branch-divergence-check: origin/main was 14 commits ahead of local main at run start | fixed | Post-creation catch-up merged origin/main into the worktree branch (6e6a82fb7a → e750dfe9a0) before any build commit. |
| 2 | build | SDD ruling — lazy require of quoteWord in lane.js ownCallName avoids the path.js ↔ lane.js import cycle: ratify or reverse at the Review Console (staged/sdd-ruling-1.md) | open | — |
| 3 | build | SDD ruling — takeLaneAfterSlot returns the no-op hold for a null call name: ratify or reverse at the Review Console (staged/sdd-ruling-2.md) | open | — |
| 4 | build | SDD ruling — an existing but unreadable verify-scope.json counts as a limit set: ratify or reverse at the Review Console (staged/sdd-ruling-3.md) | open | — |
| 5 | build | SDD ruling — lane-fixture holdCall takes repository from the caller (default null): ratify or reverse at the Review Console (staged/sdd-ruling-4.md) | open | — |
| 6 | build | SDD ruling — collisionNotice reads run lines from the UTC day before the check's start: ratify or reverse at the Review Console (staged/sdd-ruling-5.md) | open | — |
| 7 | build | SDD ruling — verify.js installs its own signal teardown under a lane-held checks' hold: ratify or reverse at the Review Console (staged/sdd-ruling-6.md) | open | — |
| 8 | build | Task 9 minor: run-tests-lane.test.js left a ct-test-runs entry in the outer runner's TMPDIR | fixed | Fixed in the final fix wave (56d4ec6169): run() gives the inner runner a private TMPDIR/TMP/TEMP via scratchDir. |
| 9 | build/skill | suite-slot-test-env: slotEnv (and run-tests.js withSandbox) now set CT_LANE_HOME/CT_LANE_TMP to private never-created paths so slot tests never see a real holding lane — the skill's slotEnv description should say so (diverges). | observation | — |
| 10 | review | In a limit repository the run's own waiting kind:'self' lane entry is admitted against a total that counts the run's own slot ticket (same pid) as an outside holder, so a gate whose weight is above cap/2 never gets room and waits its full bound every run (plugin/bin/lib/test-runs/lane.js:225 via lane/weight.js weightInUse) | open | severity=high |
