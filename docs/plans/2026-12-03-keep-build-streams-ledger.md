# Open Items — Keep a Build worker's stream after the item's folder is deleted (#6544)

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | ops | Pre-flight branch-divergence-check: origin/main was 5 commits ahead of local main | acknowledged | Post-creation catch-up fast-forwarded the worktree to origin/main b268e734d6 before any commit |
| 2 | ops | File-overlap note: #6544 overlaps open #6466 on docs/engine-files.md | acknowledged | Warning only; the user named #6544 alone. Merge order decides who adapts the shared table |
| 3 | build | SDD ruling (procedural) carried as audit, not staged: Accept tests moved to sibling accept-keep-streams.test.js — accept.test.js hit run-tests-shard.test.js 100,000 ms ceiling whose own message prescribes a sibling split — costs a second file to read if wrong | observation | — |
| 4 | review | Convention (low): Build-streams failure line printed the path raw at accept.js:249 and end.js:211; now passes sayScrub | fixed | Fixed in 3b7a49be5 |
| 5 | review | Convention (low): kept stream written straight to its final name at workspace.js:574; now files.writeAtomic | fixed | Fixed in 3b7a49be5 |
| 6 | review | Convention (low): workers listing used raw lstatSync at workspace.js:588; now path-guard lstatType | fixed | Fixed in 3b7a49be5 |
| 7 | review | Ownability (low): keepBuildStreams comment did not name the unparseable-branch case at workspace.js:584; comment added | fixed | Fixed in 3b7a49be5 |
| 8 | review | Test quality (low): EIO fault injection at workspace.test.js:1293 mocks fs.readFileSync by numeric fd (refactor-coupled) | accepted | Intentional pattern: a read fault must be injected at a named fs call, as the engine's other fault tests do; a syscall change fails loudly in the same commit. Tiebreak confirmed, recommended drop |
| 9 | review | Test quality (medium): AC7 event tests stub only keepBuildStreams, so an event added at accept.js:248 or end.js:210 shows in both arms; no comparison with a recorded pre-change event list | fixed | Fixed in 19a651885 at wrap-up fix-exhaust: both AC7 tests now assert each arm equals a recorded event literal; a mutant event at either call site turned both red; scoped re-review ADDRESSED, no new findings |
| 10 | review | Test quality (low): three tiebreak can't-tell findings (repeat-pass overwrite at workspace.js:574, AC5.1 second pass at accept-keep-streams.test.js:47, AC3.3 syscall coupling at workspace.test.js:1287) | accepted | Tiebreak can't-tell, digested at https://github.com/thn-inc/claude-tweaks/issues/6418#issuecomment-7387891163 |
| 11 | review | Test quality (low): branch null case not run at workspace.test.js:1269 | accepted | Refuted by tiebreak: shapes.js types the checkpoint branch as a string, so an empty branch is the valid no-Build value |
| 12 | wrap-up | pr — PR #6546 — this run's own pr-first PR; disposition is Phase 4's merge decision | observation | — |
| 13 | wrap-up | suite — residue sweep's suite probe not run (skipped via --no-suite in the fact pack) | observation | Suite state from verify: PR CI test run green on b22405f87 (tests 40637, fail 0); the merge head gets its own CI run before merge |
