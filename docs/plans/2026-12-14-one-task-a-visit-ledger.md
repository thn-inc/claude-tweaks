# Open Items — One task a visit (#7023)

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | ops | Pre-flight branch-divergence-check: origin/main was 22 commits ahead of local main at worktree creation; caught up by the post-creation merge | fixed | Post-creation catch-up merged origin/main into the worktree (d0e4812617 → 2875457dea) before any build work |
| 2 | build | SDD ruling (procedural) carried as audit, not staged: T6 implements whole-test's pass path (today's test.affected try 1 move over every file changed since base) and | observation | — |
| 3 | build | SDD ruling — until #7022's plan-check.js is on this branch, every splitTask call goes through s.deps.splitTask \|\| lazy requ: ratify or reverse at the Review Console (staged/sdd-ruling-1.md) | open | — |
| 4 | build | SDD ruling — build.task's key-file limit (60000) is replaced by sizing: ratify or reverse at the Review Console (staged/sdd-ruling-2.md) | open | — |
| 5 | build | SDD ruling — Task 4's minor (no injectable readText on itemPoints) needs no change: ratify or reverse at the Review Console (staged/sdd-ruling-3.md) | open | — |
| 6 | build | SDD ruling — the medium Test hold keeps today's 'Needs reading: yes …' and 'A note is at most 2,000 characters…' lines the : ratify or reverse at the Review Console (staged/sdd-ruling-4.md) | open | — |
| 7 | build | SDD ruling — tripBack('change') on a medium item with no current task (a hold at Review or Merge after every task is built): ratify or reverse at the Review Console (staged/sdd-ruling-5.md) | open | — |
| 8 | build | SDD ruling — runTest has no changed-files input; the per-task Test runs the card's tests.affected command over the committe: ratify or reverse at the Review Console (staged/sdd-ruling-6.md) | open | — |
| 9 | build | SDD ruling — taskPhase runs pickGate/accountFor/establish before sizing so key files are read from the try's start tree: ratify or reverse at the Review Console (staged/sdd-ruling-7.md) | open | — |
| 10 | build | SDD ruling — Task 6 re-review minor (reanchorPatch's git read before the closing mv on carryMerge/run-again-at-CI can throw: ratify or reverse at the Review Console (staged/sdd-ruling-8.md) | open | — |
| 11 | build | SDD ruling — Task 8 minor 3 (AC6.1 passes on Task 6's code) needs no change: ratify or reverse at the Review Console (staged/sdd-ruling-9.md) | open | — |
| 12 | build | SDD ruling — Task 8 minor 6 (plan-mandated: tasks.from keeps the last task's start when task n<last goes back after a whole: ratify or reverse at the Review Console (staged/sdd-ruling-10.md) | open | — |
| 13 | build | SDD ruling — final review I1: ratify or reverse at the Review Console (staged/sdd-ruling-11.md) | open | — |
| 14 | build | SDD ruling — final review I2: ratify or reverse at the Review Console (staged/sdd-ruling-12.md) | open | — |
| 15 | build | SDD ruling — final review I2 (conflict): ratify or reverse at the Review Console (staged/sdd-ruling-13.md) | open | — |
| 16 | build | SDD ruling — final review I3: ratify or reverse at the Review Console (staged/sdd-ruling-14.md) | open | — |
| 17 | build | SDD ruling — final review minor (a task with nothing left to do): ratify or reverse at the Review Console (staged/sdd-ruling-15.md) | open | — |
| 18 | build | SDD ruling — final review minor (split after a ceiling): ratify or reverse at the Review Console (staged/sdd-ruling-16.md) | open | — |
| 19 | build | SDD ruling — final review minor (station naming: status shows task-test as build · task n of m, answer-read says Test) stay: ratify or reverse at the Review Console (staged/sdd-ruling-17.md) | open | — |
| 20 | build | SDD ruling — final re-review M1: ratify or reverse at the Review Console (staged/sdd-ruling-18.md) | open | — |
| 21 | build | SDD ruling (procedural) carried as audit, not staged: final re-review M2 | observation | — |
| 22 | build | SDD ruling (procedural) carried as audit, not staged: final re-review residue fixed at /build level (one small fix after the single SDD fix wave) rather than parked | observation | — |
