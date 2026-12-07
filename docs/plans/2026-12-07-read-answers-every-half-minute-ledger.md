# Open Items — Read answers every half minute while a worker runs (#6806)

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | ops | Step 2.5 pre-flight: origin/main was 21 commits ahead of the local checkout | fixed | Post-creation catch-up merged origin/main into the worktree branch (merge 5c37ee4982) |
| 2 | build | SDD ruling — R1 — new test files (read-phases, decided-pickup, answer-read-engine) instead of additions to existing suites: ratify or reverse at the Review Console (staged/sdd-ruling-1.md) | open | — |
| 3 | build | SDD ruling — a read's behind result removes the item from asked (spec said behind adds nothing): ratify or reverse at the Review Console (staged/sdd-ruling-2.md) | open | — |
| 4 | build | SDD ruling — a settling read result enters settled at once in runItemFor: ratify or reverse at the Review Console (staged/sdd-ruling-3.md) | open | — |
| 5 | build | parked — identity.js:226 and files.js:164 list items/ folders their own way (directories only, withFileTypes) — Ruling: left as is; semantics differ from itemFolders and both files are outside this record's diff — costs if wrong: a later drift in the folder rule must be fixed in three places | observation | — |
| 6 | build | parked — checkpoint.itemDir builds the folder name independently of folderNameOf (forward direction of the same mapping) — Ruling: left as is; pre-existing code, behaviour identical, optional sharing — costs if wrong: one more place to change if the folder rule changes | observation | — |
| 7 | build | Observed outside this diff: loop.js's between-turn say() (from #6807) calls word.sayWord with no try/catch, while this build's tick wraps it; a throw there would end the engine run's turn loop — noted for the digest, not changed here | deferred | Defer-reason: tangential — digested: https://github.com/thn-inc/claude-tweaks/issues/6418#issuecomment-7498112310 |
| 8 | review | [medium] Convention — docs/plugin-structure.md:343 engine once line still said answers are read once a minute (AC18 grep matched) | fixed | fixed in 74e5348d26: now reads every half minute, also while a worker runs |
| 9 | review | [low] Ownability — answer-read.js:17 READ_BUDGET_MS/MAX_SKIP had no rationale | fixed | fixed in 74e5348d26: comments state what each bounds |
| 10 | review | [low] Ownability — answer-read.js:20 STATION map and Review fallback uncommented | fixed | fixed in 74e5348d26 |
| 11 | review | [low] Ownability — engine.js:389 settles restates book's end classification with no cross-reference | fixed | fixed in 74e5348d26: comment ties the two together |
| 12 | review | [low] Test quality — answer-read.js:43 unknown-phase and unreadable-phase paths untested (test used 'new-phase') | fixed | fixed in 74e5348d26: AC12.3 test for 'unknown' and a throwing phaseOf |
| 13 | review | [low] Test quality — decided-pickup.test.js:161,169 test names described internals | fixed | fixed in 74e5348d26: renamed to the capability |
| 14 | review | [low] Test quality — accept-keep-streams.test.js:31 bare drops answer/answeredAt from the with/without-copy comparison | accepted | intentional: the pickup fields name the answering comment, which the copy does not affect; decided-pickup.test.js pins them (comment at line 30) |
| 15 | review | [low] Test quality — decided-pickup.test.js:174 behindOf test stubs checkpoint.readCheckpoint | accepted | intentional: the stub only skips reader validation of a real file the test writes; no behaviour risk |
| 16 | review | [low] Test quality — answer-read.test.js:28 unit tests replace answers.answerWaits | accepted | intentional: restored in t.after; keeps the unit tests on selection, budget and back-off; the engine-world tests drive the real answerWaits |
| 17 | build | SDD ruling — a read's behind result goes through loop.ended under engine run: ratify or reverse at the Review Console (staged/sdd-ruling-4.md) | open | — |
| 18 | wrap-up | reflect: spec bookkeeping lines need every reader traced (R2, R4) | deferred | Defer-reason: tangential — staged proposal staged/reflect-1.md (Review Console) |
| 19 | wrap-up | reflect: implementers must never force-add or stage the SDD workspace | deferred | Defer-reason: tangential — staged proposal staged/reflect-2.md (Review Console) |
| 20 | wrap-up | reflect: suite-slot contention, Frontier 429, early catch-up log line | accepted | declined: known condition / existing record-failure path / operator slip corrected |
| 21 | wrap-up | pr — PR #6821 — this run's own pr-first PR; disposition is Phase 4's merge decision | observation | — |
| 22 | wrap-up | suite — unknown: skipped via --no-suite in the fact pack; this run's suite state is the verify pass at 7556a35 (CI test run green) and the focused re-runs after it | observation | — |
| 23 | ops | Catch-up merge before the merge gate: main moved 2 commits (#6808, #6810), 10 files conflicted | fixed | merge 553a7b2f0a keeps both sides with this part's pickup on top; AC5.2 and AC19.1 updated to #6810's window and the two-entry KNOWS |
| 24 | wrap-up | The half-minute read selects only items with a pending question, so answers in an accept's 7-day window (#6810) wait for the worker turn to end | deferred | Defer-reason: tangential — digested: https://github.com/thn-inc/claude-tweaks/issues/6418#issuecomment-7498111850 |
