# Open Items — One task a visit (#7023)

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | ops | Pre-flight branch-divergence-check: origin/main was 22 commits ahead of local main at worktree creation; caught up by the post-creation merge | fixed | Post-creation catch-up merged origin/main into the worktree (d0e4812617 → 2875457dea) before any build work |
| 2 | build | SDD ruling (procedural) carried as audit, not staged: T6 implements whole-test's pass path (today's test.affected try 1 move over every file changed since base) and | observation | — |
| 3 | build | SDD ruling — until #7022's plan-check.js is on this branch, every splitTask call goes through s.deps.splitTask \|\| lazy requ: ratify or reverse at the Review Console (staged/sdd-ruling-1.md) | accepted | ratified at the Review Console (unattended Approve-all default) |
| 4 | build | SDD ruling — build.task's key-file limit (60000) is replaced by sizing: ratify or reverse at the Review Console (staged/sdd-ruling-2.md) | accepted | ratified at the Review Console (unattended Approve-all default) |
| 5 | build | SDD ruling — Task 4's minor (no injectable readText on itemPoints) needs no change: ratify or reverse at the Review Console (staged/sdd-ruling-3.md) | accepted | ratified at the Review Console (unattended Approve-all default) |
| 6 | build | SDD ruling — the medium Test hold keeps today's 'Needs reading: yes …' and 'A note is at most 2,000 characters…' lines the : ratify or reverse at the Review Console (staged/sdd-ruling-4.md) | accepted | ratified at the Review Console (unattended Approve-all default) |
| 7 | build | SDD ruling — tripBack('change') on a medium item with no current task (a hold at Review or Merge after every task is built): ratify or reverse at the Review Console (staged/sdd-ruling-5.md) | accepted | ratified at the Review Console (unattended Approve-all default) |
| 8 | build | SDD ruling — runTest has no changed-files input; the per-task Test runs the card's tests.affected command over the committe: ratify or reverse at the Review Console (staged/sdd-ruling-6.md) | accepted | ratified at the Review Console (unattended Approve-all default) |
| 9 | build | SDD ruling — taskPhase runs pickGate/accountFor/establish before sizing so key files are read from the try's start tree: ratify or reverse at the Review Console (staged/sdd-ruling-7.md) | accepted | ratified at the Review Console (unattended Approve-all default) |
| 10 | build | SDD ruling — Task 6 re-review minor (reanchorPatch's git read before the closing mv on carryMerge/run-again-at-CI can throw: ratify or reverse at the Review Console (staged/sdd-ruling-8.md) | accepted | ratified at the Review Console (unattended Approve-all default) |
| 11 | build | SDD ruling — Task 8 minor 3 (AC6.1 passes on Task 6's code) needs no change: ratify or reverse at the Review Console (staged/sdd-ruling-9.md) | accepted | ratified at the Review Console (unattended Approve-all default) |
| 12 | build | SDD ruling — Task 8 minor 6 (plan-mandated: tasks.from keeps the last task's start when task n<last goes back after a whole: ratify or reverse at the Review Console (staged/sdd-ruling-10.md) | accepted | ratified at the Review Console (unattended Approve-all default) |
| 13 | build | SDD ruling — final review I1: ratify or reverse at the Review Console (staged/sdd-ruling-11.md) | accepted | ratified at the Review Console (unattended Approve-all default) |
| 14 | build | SDD ruling — final review I2: ratify or reverse at the Review Console (staged/sdd-ruling-12.md) | accepted | ratified at the Review Console (unattended Approve-all default) |
| 15 | build | SDD ruling — final review I2 (conflict): ratify or reverse at the Review Console (staged/sdd-ruling-13.md) | accepted | ratified at the Review Console (unattended Approve-all default) |
| 16 | build | SDD ruling — final review I3: ratify or reverse at the Review Console (staged/sdd-ruling-14.md) | accepted | ratified at the Review Console (unattended Approve-all default) |
| 17 | build | SDD ruling — final review minor (a task with nothing left to do): ratify or reverse at the Review Console (staged/sdd-ruling-15.md) | accepted | ratified at the Review Console (unattended Approve-all default) |
| 18 | build | SDD ruling — final review minor (split after a ceiling): ratify or reverse at the Review Console (staged/sdd-ruling-16.md) | accepted | ratified at the Review Console (unattended Approve-all default) |
| 19 | build | SDD ruling — final review minor (station naming: status shows task-test as build · task n of m, answer-read says Test) stay: ratify or reverse at the Review Console (staged/sdd-ruling-17.md) | accepted | ratified at the Review Console (unattended Approve-all default) |
| 20 | build | SDD ruling — final re-review M1: ratify or reverse at the Review Console (staged/sdd-ruling-18.md) | accepted | ratified at the Review Console (unattended Approve-all default) |
| 21 | build | SDD ruling (procedural) carried as audit, not staged: final re-review M2 | observation | — |
| 22 | build | SDD ruling (procedural) carried as audit, not staged: final re-review residue fixed at /build level (one small fix after the single SDD fix wave) rather than parked | observation | — |
| 23 | review | Test quality plugin/bin/lib/engine/run-item.js:1740 — the unknown-checkpoint-step fault had no test | fixed | fixed in cf7f500ccb |
| 24 | review | Test quality tests/bin-lib/engine/run-item-plan.test.js:56 — helper unknownStep named for retired behaviour | fixed | fixed in cf7f500ccb |
| 25 | review | Architecture plugin/bin/lib/engine/step-start.js:56 — allBuilt lazy-required plan.js with no cycle | fixed | fixed in cf7f500ccb |
| 26 | review | Architecture plugin/bin/lib/engine/step-start.js:158 — merge-from-main re-anchor kept by each caller, not the primitive | fixed | fixed in cf7f500ccb |
| 27 | review | Test quality tests/bin-lib/engine/holds-task.test.js:123 — invisible U+200B in expected literals | fixed | fixed in cf7f500ccb |
| 28 | review | Correctness plugin/bin/lib/engine/holds.js:262 — Test hold stop line promised built tasks cards stay | fixed | fixed in cf7f500ccb |
| 29 | review | Correctness plugin/bin/lib/engine/run-item.js:923 — a change answer during a Build-time split with tasks built renumbered a rewritten plan | fixed | fixed in cf7f500ccb |
| 30 | review | Correctness plugin/bin/lib/engine/run-item.js:1096 — a trip to a non-last task read the last task card | fixed | fixed in cf7f500ccb |
| 31 | review | Correctness plugin/bin/lib/engine/run-item.js:1104 — a trip to a non-last task checked conventions against the wrong range | fixed | fixed in cf7f500ccb |
| 32 | review | Correctness plugin/bin/lib/engine/run-item.js:1166 — empty doneWhen printed undefined in the hold | fixed | fixed in cf7f500ccb |
| 33 | review | Correctness plugin/bin/lib/engine/run-item.js:991 — an over-limit task entry waited on setup forever | fixed | fixed in cf7f500ccb |
| 34 | review | Correctness plugin/bin/lib/engine/workspace.js:623 — task streams deleted at an end without merge | fixed | fixed in cf7f500ccb |
| 35 | review | Correctness plugin/bin/lib/engine/item-state.js:324 — no-valid-card hold at build task showed the start card | fixed | fixed in cf7f500ccb |
| 36 | review | Test quality tests/bin-lib/engine/run-item-task.test.js:794 — garbled assertion message | fixed | fixed in cf7f500ccb |
| 37 | review | Ownability plugin/bin/lib/engine/checkpoint.js:320 — try 0 meaning undocumented in phaseOf | fixed | fixed in cf7f500ccb |
| 38 | review | Convention plugin/bin/lib/engine/run-item.js:900 — sharedOf ignored ctx.brief overrides | fixed | fixed in cf7f500ccb |
| 39 | review | Convention plugin/bin/lib/engine/report.js:172 — itemPoints repeats deputy-day readWeights | accepted | not fixed: deputy-day already requires report, so reusing its reader would add a circular require for one line |
| 40 | review | Convention plugin/bin/lib/engine/run-item.js:890 — taskStreamsOf repeats streamsOf | accepted | not fixed: two five-line readers keyed differently; a shared prefix helper saves little (tiebreak: drop) |
| 41 | review | Convention docs/plans/2026-12-14-one-task-a-visit-ledger.md:7 — ledger rows cut mid-clause | accepted | not fixed: run ledger is a pipeline artifact the wrap-up deletes; staged/ paths live in the run dir by design |
| 42 | review | Error handling plugin/bin/lib/engine/end.js:193 — closing comment says branch removed before the delete | accepted | not fixed: documented trade-off in end.js header; the set-aside path does the same and the next run retries the delete |
| 43 | review | Test quality tests/bin-lib/engine/run-item-task.test.js:661 — test pins giveBack options | accepted | not fixed: the spy is the only check on words, built and held, so the coupling buys coverage (tiebreak: drop) |
| 44 | review | Correctness plugin/bin/lib/engine/run-item.js:893 — task streams found by number across a split | accepted | not fixed: afterBuild credits every earlier visit of the item by design (build.js:354-358), so the split task inheriting its parent reads is intended |
| 45 | review | plugin/engine/process.json:49 — build.task declares material limits the task path never checks | accepted | digested (materiality floor rule floor): https://github.com/thn-inc/claude-tweaks/issues/6418#issuecomment-7709007969 |
| 46 | review | plugin/bin/lib/engine/run-item.js:908 — task state machine inline in run-item.js (877 and 908) | accepted | digested (materiality floor rule no-evidence): https://github.com/thn-inc/claude-tweaks/issues/6418#issuecomment-7709007969 |
| 47 | review | Correctness plugin/bin/lib/engine/holds.js:169 — every medium hold but the Test hold tells the maintainer stop keeps the branch, while a medium stop removes it | fixed | applied at the Review Console from staged/review-1.patch, 1dbc6a180e |
| 48 | review/hindsight | Hindsight: reproduction pairing breaks on absolute lens paths (categorise-reproduction) | accepted | digested (tangential): https://github.com/thn-inc/claude-tweaks/issues/6418#issuecomment-7709774192 |
| 49 | wrap-up | Residue sweep: the fact pack did not re-run the suite (--no-suite); suite state is the verify pass at 96eaa75 (CI test run 49362485058, 46,906 tests, 0 failed) | observation | — |
