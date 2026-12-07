# Open Items — Read answers every half minute while a worker runs (#6806)

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | ops | Step 2.5 pre-flight: origin/main was 21 commits ahead of the local checkout | fixed | Post-creation catch-up merged origin/main into the worktree branch (merge 5c37ee4982) |
| 2 | build | SDD ruling — R1 — new test files (read-phases, decided-pickup, answer-read-engine) instead of additions to existing suites: ratify or reverse at the Review Console (staged/sdd-ruling-1.md) | open | — |
| 3 | build | SDD ruling — a read's behind result removes the item from asked (spec said behind adds nothing): ratify or reverse at the Review Console (staged/sdd-ruling-2.md) | open | — |
| 4 | build | SDD ruling — a settling read result enters settled at once in runItemFor: ratify or reverse at the Review Console (staged/sdd-ruling-3.md) | open | — |
| 5 | build | parked — identity.js:226 and files.js:164 list items/ folders their own way (directories only, withFileTypes) — Ruling: left as is; semantics differ from itemFolders and both files are outside this record's diff — costs if wrong: a later drift in the folder rule must be fixed in three places | observation | — |
| 6 | build | parked — checkpoint.itemDir builds the folder name independently of folderNameOf (forward direction of the same mapping) — Ruling: left as is; pre-existing code, behaviour identical, optional sharing — costs if wrong: one more place to change if the folder rule changes | observation | — |
| 7 | build | Observed outside this diff: loop.js's between-turn say() (from #6807) calls word.sayWord with no try/catch, while this build's tick wraps it; a throw there would end the engine run's turn loop — noted for the digest, not changed here | observation | — |
