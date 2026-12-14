# Open Items — Review read sized by code (#7024)

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | ops | Pre-flight branch-divergence-check: origin/main was 22 commits ahead of local main at run start; worktree caught up with origin/main after creation | open | — |
| 2 | ops | Manual step (post-merge, maintainer): start the medium route first score on the replay set (node tools/engine-replay-score.js <the replay set> --route medium, two runs, bar 9 of 12 medium items kept and above the small route score by more than the spread) and commit the stamp the tool writes (reason-not-auto: requires-judgment) | open | — |
| 3 | build | Merge duty: when this branch merges #7023/#7022 code whose splitPath calls #7022's splitTask, renumber reviewFix.notes (n, last and later notes) in that split move and pin it with a test — a split note task must keep its fix range (spec: a note's task that does not fit is split via splitTask) | open | — |
| 4 | build | SDD ruling (procedural) carried as audit, not staged: Task 1 cutDiff test fixture corrected (30/50/20) | observation | — |
| 5 | build | SDD ruling (procedural) carried as audit, not staged: Split renumbering of review notes owed at the #7023 merge — discharged in 8189525491 | observation | — |
| 6 | build | SDD ruling (procedural) carried as audit, not staged: Task 6 read-record lifetime finding assigned to Task 7 | observation | — |
| 7 | build | SDD ruling — Raw read of the review brief in a test, allowlisted (CRLF parity): ratify or reverse at the Review Console (staged/sdd-ruling-1.md) | open | — |
| 8 | build | SDD ruling — Fix-read findings inside the change but outside the fix are listed, not filed outside: ratify or reverse at the Review Console (staged/sdd-ruling-2.md) | open | — |
| 9 | build | SDD ruling — Unreadable findings keep today's fail-closed Review wording (superseded: read part now kept): ratify or reverse at the Review Console (staged/sdd-ruling-3.md) | open | — |
| 10 | build | SDD ruling (procedural) carried as audit, not staged: Merged #7023's latest local branch mid-build for Task 9's score-tool mirror | observation | — |
| 11 | build | SDD ruling — After a conflict re-cut, note tasks rebuild without their note as finding: ratify or reverse at the Review Console (staged/sdd-ruling-4.md) | open | — |
| 12 | build | SDD ruling — A no-room review read writes no event the report can count: ratify or reverse at the Review Console (staged/sdd-ruling-5.md) | open | — |
| 13 | build | SDD ruling — A rebuilt earlier part of a note records a later note's change in its fix range: ratify or reverse at the Review Console (staged/sdd-ruling-6.md) | open | — |
| 14 | build | SDD ruling — Medium findings-over-limit hold below the no-room marker guard has no test: ratify or reverse at the Review Console (staged/sdd-ruling-7.md) | open | — |
| 15 | build/skill | engine-replay-harness extends: the score tool's mirror of a run-item decision moved into a new shared engine module (review-read.js) rather than copied, and a hold's text is matched word for word by a strictEqual test; engine-crash-and-signal-tests extends: a no-room path that writes two files puts its marker in the checkpoint first and finishes from it on re-entry | open | — |
