# Open Items — The test image and CI inside it (#6645)

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | ops | Pre-flight: origin/main was 3 commits ahead of the local base at run start (reason-not-auto: informational, nothing left to do) | observation | The post-creation catch-up merged them: branch advanced 2f6b4c87b9 to 9f2b62c124 before the first commit |
| 2 | build | SDD ruling (procedural) carried as audit, not staged: Live-proof outputs are carried between tasks by file | observation | — |
| 3 | build | SDD ruling — Task 0's runner probe puts its linked worktree inside the checkout: ratify or reverse at the Review Console (staged/sdd-ruling-1.md) | open | — |
| 4 | build | SDD ruling (procedural) carried as audit, not staged: Task 0's scratch branch is made through the GitHub API | observation | — |
| 5 | build | SDD ruling — A stray untracked file such as .DS_Store stays part of contentHash: ratify or reverse at the Review Console (staged/sdd-ruling-2.md) | open | — |
| 6 | build | SDD ruling — The image cache is also saved from main through one shared action: ratify or reverse at the Review Console (staged/sdd-ruling-3.md) | open | — |
| 7 | build | SDD ruling (procedural) carried as audit, not staged: The buildCut test gap gets one targeted fix after the fix wave | observation | — |
| 8 | build | SDD ruling — docs/decisions/0032 line 20 stays unedited: ratify or reverse at the Review Console (staged/sdd-ruling-4.md) | open | — |
