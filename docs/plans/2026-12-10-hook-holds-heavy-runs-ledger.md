# Open Items — Hook holds heavy runs (#6859)

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | build | SDD ruling — keep repeated command names in the waiting entry's commands: ratify or reverse at the Review Console (staged/sdd-ruling-1.md) | open | — |
| 2 | build | SDD ruling — record the 300 s hold measurement in docs/hooks.md: ratify or reverse at the Review Console (staged/sdd-ruling-2.md) | open | — |
| 3 | build | SDD ruling — leave the duplicated fullLane fixture in the two holding test files: ratify or reverse at the Review Console (staged/sdd-ruling-3.md) | open | — |
| 4 | build | SDD ruling — no call-marker cleanup in AC7's finally: ratify or reverse at the Review Console (staged/sdd-ruling-4.md) | open | — |
| 5 | build | SDD ruling — assert AC12's bounds by spawnSync timeout and the run line's waitedMs: ratify or reverse at the Review Console (staged/sdd-ruling-5.md) | open | — |
| 6 | build/skill | machine-lane-tests: an AC-mandated time bound on a real hook process is asserted with spawnSync's timeout plus the run line's waitedMs, because wall-clock-budget-conformance keeps ALLOWLIST empty (enrichment) | open | — |
| 7 | build/skill | engine-replay-harness: #6859's spec Key Files named docs/hooks.md with no scoring task, and the plan missed it too; scored-stamp turned red at the fix wave's verify run (the skill's anti-pattern repeated: plan-review could check it) | open | — |
| 8 | review | lane call-entry schema hand-built twice (hook waiting entry, watcher runningEntry) — lens 3e, lane.js:210 and :204 | fixed | callEntry in plugin/bin/lib/lane/entries.js owns the field list; commit 05451fa907 |
| 9 | review | no hook-level test for a lane fault at the join — lens 3f, lane.js:231 | accepted | don't fix: a hook-level test proved non-discriminating by mutation; AC10 pins the branch, queue.test.js:339 pins the join return |
| 10 | review | lane-hold tests read the waitForRoom hand-off argument — lens 3f, lane-hold.test.js:50 | accepted | don't fix: the entry is the spec's named interface (Deliverable 'The wait', AC8); outcomes are asserted too |
| 11 | review | takesLaneItself skip misses a routed test command (typed npm test vs ct-test-run -- npm test row), so a holding-mode suite with a suite limit is held twice — gap-sweep, lane.js:191 | open | severity=high |
| 12 | review | lens 3f info row: read of lane-hold tests, no defect found — tiebreak cant-tell | accepted | digested (tiebreak-cant-tell): https://github.com/thn-inc/claude-tweaks/issues/6418#issuecomment-7581769785 |
| 13 | review/hindsight | [skill: machine-lane-tests] lane fixtures must key rows by the name their writer produces — AC9 keyed the typed npm test, the test path writes ct-test-run -- npm test | deferred | staged/reflect-1.md (skill edit, Review Console) |
