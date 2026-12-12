# Open Items — Twelve medium items for the replay set (#7007)

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | ops | Pre-flight branch-divergence-check: origin/main was 17 commits ahead of the local main checkout; continued (auto). The worktree caught up with origin/main after creation. | open | — |
| 2 | ops | Manual step: the maintainer runs node tools/engine-replay-set.js <replay set>, reads the printed list before the first score, commits the set in its own repository, and moves the 17 small items into it (reason-not-auto: requires-judgment) | open | — |
| 3 | build | SDD ruling (procedural) carried as audit, not staged: Task 6 Step 1 saves the real run's stdout and exit code to a session tmp file (session-tmp | observation | — |
| 4 | build | SDD ruling — Task 1 review minors "protected/scored compare raw paths while screen canonicalises" and ": ratify or reverse at the Review Console (staged/sdd-ruling-1.md) | open | — |
| 5 | build | SDD ruling — Task 2 re-review minor "readPage throws on errors even when data is present": ratify or reverse at the Review Console (staged/sdd-ruling-2.md) | open | — |
| 6 | build | SDD ruling (procedural) carried as audit, not staged: Task 2 out-of-scope "a null element inside a nodes array still throws" | observation | — |
| 7 | build | SDD ruling (procedural) carried as audit, not staged: Task 3 out-of-scope "production git runner must keep .status on a failed rev-parse" | observation | — |
| 8 | build | SDD ruling — Task 4 minor "no rule.json after a mid-loop read failure": ratify or reverse at the Review Console (staged/sdd-ruling-3.md) | open | — |
| 9 | build | SDD ruling — Task 4 out-of-scope "a parentless merge is reported under check 3 before check 1": ratify or reverse at the Review Console (staged/sdd-ruling-4.md) | open | — |
| 10 | build | SDD ruling (procedural) carried as audit, not staged: Task 5 nits "double space at engine-replay-set.js:27" and "unused d.git in run()" | observation | — |
| 11 | build | SDD ruling — Task 6 minor "doc paragraph is one long line; exit codes not listed": ratify or reverse at the Review Console (staged/sdd-ruling-5.md) | open | — |
| 12 | build | SDD ruling — final-review minor "QUERY hardcodes size:medium beside SIZE_LABEL": ratify or reverse at the Review Console (staged/sdd-ruling-6.md) | open | — |
| 13 | build | SDD ruling (procedural) carried as audit, not staged: final-review minor "void root in buildSet" | observation | — |
| 14 | build | SDD ruling — fix-wave re-review out-of-scope "--path-format=absolute needs git 2.31+; submodule common-: ratify or reverse at the Review Console (staged/sdd-ruling-7.md) | open | — |
| 15 | build/skill | gh-api-module-pattern's windowsHide and path-guard rules are machine-checked only under plugin/bin/ (tests/windows-hide-spawn-conformance.test.js, tests/path-guard-conformance.test.js), so a tools/ CLI such as tools/engine-replay-set.js relies on hand-copying engine-baseline.js's runner shapes; the skill could say so. | open | — |
