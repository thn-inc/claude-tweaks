# Open Items — Lane views (#6862)

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | ops | Pre-flight branch-divergence-check: local main was 14 commits behind origin/main at run start; worktree caught up by merging origin/main | open | — |
| 2 | build | SDD ruling — Weights header: "1 heavy command" is singular: ratify or reverse at the Review Console (staged/sdd-ruling-1.md) | open | — |
| 3 | build | SDD ruling — Looked-at-again date uses the local calendar date + 7 days: ratify or reverse at the Review Console (staged/sdd-ruling-2.md) | open | — |
| 4 | build | SDD ruling — Outside holder's command line is cut to 60 characters: ratify or reverse at the Review Console (staged/sdd-ruling-3.md) | open | — |
| 5 | build | SDD ruling — Running heading counts get thousands separators (targeted fix): ratify or reverse at the Review Console (staged/sdd-ruling-4.md) | open | — |
| 6 | build | SDD ruling — Header core count stays unformatted: ratify or reverse at the Review Console (staged/sdd-ruling-5.md) | open | — |
| 7 | build/skill | gh-api-module-pattern's cli-wrapper-contract write-nothing rule extends here: a read-only view whose dependency (readState) may reap pairs the fs trap and folder hashes with an all-live fixture, plus a dead-entry case that asserts the reap is the only change | observation | Skill observation for /claude-tweaks:wrap-up curation |
| 8 | review | [Ownability] plugin/bin/lane.js:452 — weights read the whole kept log with no stated reason — comment added (criterion 20) | fixed | fixed at b8bb164fb |
| 9 | review | [Performance] plugin/bin/lane.js:455 — runs counted per row by re-scanning every run line — one pass builds the counts | fixed | fixed at b8bb164fb |
| 10 | review | [Architecture] plugin/bin/lane.js:384 — lane.js parsed weights table files itself beside table.js — table.js listTables now lists them through parseTable | fixed | fixed at b8bb164fb |
| 11 | review | [Test] plugin/bin/lane.js:451 — no CLI test of weights inside a repository with no table file — added | fixed | fixed at b8bb164fb |
| 12 | review | [Test] tests/bin-lib/lane/cli-mode.test.js:417 — lock test probed only on the first now() call — probes until a call lands inside the lock | fixed | fixed at b8bb164fb |
| 13 | review | [Test] plugin/bin/lib/lane/views.js:144 — a holder with an unparseable startedAt was untested — covered | fixed | fixed at b8bb164fb |
| 14 | review | [Ownability] plugin/bin/lib/lane/views.js:228 — runs column takes the larger count with no stated reason — comment added | fixed | fixed at b8bb164fb |
| 15 | review | [Correctness] plugin/bin/lib/lane/views.js:146 — waiting list re-sorted instead of using the queue order — orderWaiting now orders it | fixed | fixed at b8bb164fb |
| 16 | review | [Error] plugin/bin/lib/lane/views.js:205 — a malformed table row crashed ct-lane weights — malformed rows are left out | fixed | fixed at b8bb164fb |
| 17 | review | [Performance] plugin/bin/lane.js:333 — the bare summary ran ps per holder for text it never prints — only --all reads holder commands | fixed | fixed at b8bb164fb |
| 18 | review | [Convention] plugin/bin/lane.js:478 — ct-lane weights --help exited 2 unlike mode/state --help — prints the view usage, exit 0 | fixed | fixed at b8bb164fb |
| 19 | review | [Test] plugin/bin/lane.js:133 — no test that realDeps carries processCommand — added | fixed | fixed at b8bb164fb |
| 20 | review | [Convention] plugin/bin/lib/lane/views.js:6 — off-cause wording maps could drift silently from mode.js causes — a test pins a reason for every cause mode.js returns (covers lane.js:156 too) | fixed | fixed at b8bb164fb |
| 21 | review | [Convention] plugin/bin/lane.js:80 — child processes start without cwd from deps.cwd() | accepted | not fixed: ps -p and lsof -p read no relative path, and reading deps.cwd() for them would fail the views in a deleted working folder (the contract warns of exactly that); matches psRunner/readCwdOf from #6856. Skill-divergence note filed as a review/skill ledger row |
| 22 | review | [Convention] plugin/bin/lib/lane/views.js:60 — median re-implemented | accepted | not fixed: a different contract (sorted input, null when empty) from table.js/state.js medians (sort a copy, NaN when empty); sharing one means editing two files outside the diff for a four-line helper |
| 23 | review | [Test] tests/bin-lib/lane/lane-views-cli.test.js:400 — smoke test uses spawnSync, not spawnCli | accepted | not fixed: spawnSync keeps the timeout and SIGKILL guard spawnCli lacks; the contract's spawnCli smoke for lane.js exists in cli-mode.test.js |
| 24 | review | [Convention] plugin/bin/lib/lane/views.js:12 — linux off reason not in the spec list | accepted | not fixed: linux is a real offBecause value mode.js returns; the spec gap is staged as build-deviation-1 |
| 25 | review | [Ownability] plugin/bin/lane.js:282 — off-line cores from laneCapacity, views from state.capacity | accepted | not fixed: deliberate, the off path must not read the lane |
| 26 | review | [Ownability] plugin/bin/lane.js:477 — router sends any -flag to views() with no comment | accepted | not fixed: behaviour correct and covered by AC8.4/AC8.5; comment-only |
| 27 | review/skill | [skill: gh-api-module-pattern] cli-wrapper-contract.md says every child process gets cwd from deps.cwd(); lane.js ps/lsof children (psRunner, readCwdOf, processCommand) read no relative path and omit it on purpose, since deps.cwd() throws in a deleted working folder — the contract could name the cwd-independent exception | open | — |
| 28 | review | [Architecture] plugin/bin/lane.js:403 — ct-lane weights computes its run counts in the CLI entry point rather than in views.js or a lib helper | accepted | tiebreak can't-tell — digested at https://github.com/thn-inc/claude-tweaks/issues/6418#issuecomment-7563976036 |
| 29 | review | [Architecture] plugin/bin/lane.js:1 — lane.js holds both the CLI and the view-assembly helpers (viewPrelude, holderView, chooseRepository, weights), with no seam of their own | accepted | tiebreak can't-tell — digested at https://github.com/thn-inc/claude-tweaks/issues/6418#issuecomment-7563976036 |
| 30 | review | [Ownability] plugin/bin/lib/lane/views.js:86 — todayDays pairs local midnight with the UTC day files and todayFigures' within filter, with no comment saying why | accepted | tiebreak can't-tell — digested at https://github.com/thn-inc/claude-tweaks/issues/6418#issuecomment-7563976036 |
| 31 | review | [Convention] plugin/bin/lane.js:406 — byCodePoint in lane.js duplicates views.js compare | accepted | tiebreak can't-tell — digested at https://github.com/thn-inc/claude-tweaks/issues/6418#issuecomment-7563976036 |
| 32 | review | [Convention] .claude/skills/gh-api-module-pattern/cli-wrapper-contract.md:4 — lens 3a appended no review/skill ledger row for the child-process cwd divergence | accepted | tiebreak can't-tell, and moot: the review/skill ledger row is now written (row 27) |
