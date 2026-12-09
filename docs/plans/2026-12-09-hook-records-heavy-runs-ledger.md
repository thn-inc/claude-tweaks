# Open Items — Hook records heavy runs (#6858)

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | ops | Pre-flight branch-divergence-check: origin/main was 12 commits ahead of local main at Step 2.5; worktree caught up by merging origin/main at creation. | fixed | Post-creation catch-up merged origin/main (2b57723689) into the worktree branch before any work. |
| 2 | build | SDD ruling (procedural) carried as audit, not staged: Task 2's four Minors (callText fallback to typed text; parentPid ?? fallback; temp-folder cleanup in lane.test | observation | — |
| 3 | build | SDD ruling (procedural) carried as audit, not staged: Task 6's four Minors (AC7 test asserts the wd-guard-refusal event; after-call steps assert empty stdout; one r | observation | — |
| 4 | build | SDD ruling (procedural) carried as audit, not staged: one more targeted fix + scoped re-review beyond directive 12's single residual round, for the one-line 'comman | observation | — |
| 5 | build | tests/hooks-bash-prefilter.test.js assertions called shouldRunFull with no env and passed vacuously since #6630 (Task 1 deferred minor) | fixed | fixed in the final review's fix wave, commit f523289 (finding 1) |
