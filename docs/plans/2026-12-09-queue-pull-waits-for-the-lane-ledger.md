# Open Items — Queue pull waits for the lane (#6861)

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | ops | Pre-flight branch-divergence-check: origin/main was 14 commits ahead of the main checkout's HEAD at run start | fixed | The worktree's post-creation catch-up merged origin/main (dd8b8ea1c0); zero content diff vs origin/main. |
| 2 | build | SDD ruling (procedural) carried as audit, not staged: Task 2's never-load-lib/lane control child gets scratch lane env | observation | — |
| 3 | build | SDD ruling — Task 3 also edits the word baseline and Task 2's AC10.1 test read: ratify or reverse at the Review Console (staged/sdd-ruling-1.md) | open | — |
| 4 | build | SDD ruling — Final review: clamp waitedMs to >= 0 folded into the fix wave: ratify or reverse at the Review Console (staged/sdd-ruling-2.md) | open | — |
| 5 | build | SDD ruling — Final review: three declined-to-judge lines stand: ratify or reverse at the Review Console (staged/sdd-ruling-3.md) | open | — |
| 6 | build/skill | skill-prose-conformance-tests: a go-red control through assertGoesRed only proves some AssertionError is thrown, so when a general check also covers the pinned clause the control stays green after the clause is deleted — match the clause's own message with assert.throws(fn, /message/) (#6861's AC9.3, final review). | open | — |
