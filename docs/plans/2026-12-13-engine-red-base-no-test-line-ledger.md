# Open Items — Engine stops on every start after a red base that named no failing test (#7101)

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | ops | Pre-flight branch-divergence-check: origin/main was 16 commits ahead of local main at run start; post-creation catch-up merged them into the worktree. | fixed | Resolved at worktree creation: the catch-up merged origin/main in. At wrap-up the branch is 0 commits behind origin/main (git rev-list --count HEAD..origin/main = 0) and PR #7102 is MERGEABLE. Nothing is left to action after merge. |
| 2 | build | SDD ruling (procedural) carried as audit, not staged: Task 1 minors 1-2 (missing-tests case asserts only doesNotThrow; write-back not asserted) folded into Task 2's brief — same test file, fix-n | observation | — |
| 3 | build | SDD ruling (procedural) carried as audit, not staged: the controller recorded it from its own scratch-checkout revert runs (artifacts/revert-red.txt, AC evidence entry in decisions.md); the impl | observation | — |
| 4 | wrap-up | Residue sweep: suite probe not run (pack-fed, skipped via --no-suite) | observation | Suite state taken from the verify pass stamp instead: CI test run 49101073239 on HEAD efb73a8, 45853 pass / 0 fail; journeys 245/245 |
