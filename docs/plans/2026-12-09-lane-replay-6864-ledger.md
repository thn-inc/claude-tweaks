# Open Items — Lane replay script (#6864)

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | ops | Pre-flight branch-divergence-check: origin/main was 14 commits ahead of local main at run start. | fixed | Caught up at worktree creation: merge commit c6722b58eb brought origin/main into worktree-flow-record-6864. |
| 2 | build | SDD ruling (procedural) carried as audit, not staged: Task 5, not Task 6, writes the stand-in spec files (plan typo) | observation | — |
| 3 | build | SDD ruling (procedural) carried as audit, not staged: Task 5 replaces the pass placeholder, Task 7 the compare placeholder | observation | — |
| 4 | build | SDD ruling (procedural) carried as audit, not staged: Task 4's run-level tests seed a usable day log | observation | — |
| 5 | build | SDD ruling — AC6 holding-bound test asserts 46000 (plan example said 48000): ratify or reverse at the Review Console (staged/sdd-ruling-1.md) | open | — |
| 6 | build | SDD ruling — resolveWidth keeps its copy of test-run.js resolveSlots, pinned by a parity test: ratify or reverse at the Review Console (staged/sdd-ruling-2.md) | open | — |
| 7 | build | SDD ruling — --compare runs before the day-log read: ratify or reverse at the Review Console (staged/sdd-ruling-3.md) | open | — |
| 8 | build | SDD ruling — wide compare-table cells get one separating space instead of padEnd(12): ratify or reverse at the Review Console (staged/sdd-ruling-4.md) | open | — |
| 9 | build/skill | suite-slot-test-env extends: a fake-clock test world needs a clock ceiling (sleep throws past window end + 1 h) so a stop path that ignores its halt fails on an assertion instead of looping to an out-of-memory crash — the fake-clock analogue of the skill's 'a hang fails through the spawn timeout' rule (tests/lane-replay.test.js fakeWorld) | observation | Skill observation for wrap-up's Skills curation row. |
