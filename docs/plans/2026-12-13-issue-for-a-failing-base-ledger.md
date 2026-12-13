# Open Items — Issue for a failing base (#7001)

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | ops | Pre-flight branch-divergence-check: origin/main was 16 commits ahead of the local main the worktree branched from | fixed | Post-creation catch-up merged origin/main into the worktree branch (9d6ad2c4b6 to 6ee11fbb57) before any build commit |
| 2 | build | SDD ruling (procedural) carried as audit, not staged: Task 1 may modify plugin/bin/lib/engine/run-item.js (only the enterFailing call in testPhase, to pass installT | observation | — |
| 3 | build | SDD ruling (procedural) carried as audit, not staged: Task 1 review minor "no test asserts a path in an install tail line is scrubbed" is fixed in Task 3 | observation | — |
| 4 | build | SDD ruling — Task 1 review minor "installTail map does not guard a non-string scrub result" needs no change: ratify or reverse at the Review Console (staged/sdd-ruling-3.md) | open | — |
| 5 | build | SDD ruling — Task 2 review minor "parseBaseFailedMarker does not tolerate an embedded CR/LF beyond trim" needs no change: ratify or reverse at the Review Console (staged/sdd-ruling-4.md) | open | — |
| 6 | build | SDD ruling — Task 3 concern "... 10 more": ratify or reverse at the Review Console (staged/sdd-ruling-5.md) | open | — |
| 7 | build | SDD ruling (procedural) carried as audit, not staged: Task 3 concern "TODO/TBD in a failing line fails shapeGate" | observation | — |
| 8 | build | SDD ruling (procedural) carried as audit, not staged: Task 3 review minors "issueBody re-publishes Key Files per shrink pass (≈6s on 5,000 files)" and "machine inst | observation | — |
| 9 | build | SDD ruling — Task 3 review minor "listLines counts ids" needs no change: ratify or reverse at the Review Console (staged/sdd-ruling-8.md) | open | — |
| 10 | build | SDD ruling — Task 4 review minor "claim read before the comment, not just before the state change" needs no change: ratify or reverse at the Review Console (staged/sdd-ruling-9.md) | open | — |
| 11 | build | SDD ruling — Task 4 re-review minor "scrubOf needs ctx.dir" needs no change: ratify or reverse at the Review Console (staged/sdd-ruling-10.md) | open | — |
| 12 | build | SDD ruling — final review minor 6 (status.js/loop.js unchanged; issue line lives in failingBlock) is intended: ratify or reverse at the Review Console (staged/sdd-ruling-11.md) | open | — |
| 13 | build | SDD ruling (procedural) carried as audit, not staged: residual-after-fix-wave targeted fix (build override of SDD's single wave) for 410/404 gone handling, hourly p | observation | — |
| 14 | build | SDD ruling — re-review minor "adopt comment always uses 'fails other tests now'" is parked: ratify or reverse at the Review Console (staged/sdd-ruling-13.md) | open | — |
| 15 | build | SDD ruling (procedural) carried as audit, not staged: one more targeted fix round beyond /build's single residual override | observation | — |
| 16 | build | SDD ruling (procedural) carried as audit, not staged: a final targeted round | observation | — |
| 17 | build | SDD ruling — final re-review minors "no red run shown for claim.test.js's 410 mapping test" and "base-issue.test.js:852 com: ratify or reverse at the Review Console (staged/sdd-ruling-16.md) | open | — |
| 18 | build/skill | engine-github-call-naming extends: a gh status claim-store's classifyGhApiError does not classify (HTTP 410) reaches the engine client as network-failure; a status the engine must act on is mapped in claim.js's api and undone in claimStoreApi so v6 claim code keeps its reading (#7001) | observation | skill enrichment candidate for wrap-up |
| 19 | review | review: base-issue.js:401 pullsBetween looks up the pull request of every commit in the compare (low, 3d) | accepted | accepted — not fixed: the spec's `and {n} more` count needs every commit's pull request; the compare page bounds the lookups at 250, once per filing |
| 20 | review | review: claim.js:432 the 410 answer is mapped in the client and mapped back in claimStoreApi (low 3e, info 3a) | accepted | accepted — not fixed: deliberate and commented at both places, so v6 claim-store code keeps the answer shape it always had (tiebreak: drop) |
| 21 | review | review: base-issue.js:2 one module holds rendering and the GitHub follow logic (low, 3e) | accepted | accepted — not fixed: the I/O half already goes through pulls.must; the tiebreak judged the claim overstated (drop) |
| 22 | review | review: base-issue.test.js:476 REOPEN_LOG pins the exact read order (low, 3f) | accepted | accepted — not fixed: the pinned call sequence is deliberate; it also proves no extra GitHub call (claim read, label add) is made (tiebreak: drop) |
| 23 | review | review: base-issue.test.js:216 the fence test pins longest+1 backticks (info, 3f) | accepted | accepted — not fixed: pinning the module's stated rule is intended (tiebreak: drop) |
| 24 | review | review: base-issue.js:484 a hand close after an engine reopen reads as closed by the merge (closingPull keeps only closed events with a commit), so the engine reopens an issue the maintainer closed; and the reopen never checks that the tested base contains the closing merge (high, 3e; low, gap-sweep base-issue.js:489) | open | severity=high |
| 25 | review | review: plugin/bin/lib/engine/base-issue.js:493 reopen before ready removal; a failed removal left ready on a reopened issue (medium) | fixed | fixed in 2f0786e561 |
| 26 | review | review: plugin/bin/lib/engine/base-state.js:246 install-tail scrub had no test that observes it (medium) | fixed | fixed in df8c6569a1 |
| 27 | review | review: plugin/bin/lib/engine/base-state.js:142 retryPendingClose inverted verdictKey's join undocumented; splitVerdictKey beside verdictKey (medium) | fixed | fixed in 083263b4d0 |
| 28 | review | review: plugin/bin/lib/engine/base-state.js:475 pending close rebuilt the entry by splitting the key by hand (tiebreak console; fixed by splitVerdictKey) (medium) | fixed | fixed in 083263b4d0 |
| 29 | review | review: plugin/bin/lib/engine/base-issue.js:456 follow had no comment mapping its branches to the spec's decision table (tiebreak console) (medium) | fixed | fixed in 2f0786e561 |
| 30 | review | review: plugin/bin/lib/engine/base-state.js:381 enterFailing filed the issue from a provisional (rejudge) verdict (medium) | fixed | fixed in c60b380f66 |
| 31 | review | review: plugin/bin/lib/engine/base-issue.js:219 the failing list promised each failure's first line but the producer kept only test names (medium) | fixed | fixed in 5bcb7d2dff |
| 32 | review | review: plugin/bin/lib/engine/base-issue.js:92 local codeSpan reinvented files.codeSpan with a divergent rule (low) | fixed | fixed in 083263b4d0 |
| 33 | review | review: plugin/bin/lib/engine/base-state.js:246 install-tail lines were cut before redaction (low) | fixed | fixed in df8c6569a1 |
| 34 | review | review: tests/bin-lib/engine/run-item-base-compare.test.js:194 test name said scrubbed but the fixture had nothing to scrub (low) | fixed | fixed in df8c6569a1 |
| 35 | review | review: tests/bin-lib/engine/base-issue.test.js:280 module-level ALL_ARGS made the no-ready test order-dependent (also :690) (low) | fixed | fixed in 3df3d901af |
| 36 | review | review: plugin/bin/lib/engine/base-issue.js:534 onRetried alias of onFailing had no comment (low) | fixed | fixed in 2f0786e561 |
| 37 | review | review: plugin/bin/lib/engine/base-state.js:421 settle rejudge guard had no comment (low) | fixed | fixed in c60b380f66 |
| 38 | review | review: plugin/bin/lib/engine/base-issue.js:417 adopt recorded the key before its edit and post (low) | fixed | fixed in 2f0786e561 |
| 39 | review | review: plugin/bin/lib/engine/base-issue.js:376 a second failed fix reopened the issue with no comment (reopened marker had no base) (low) | fixed | fixed in 2f0786e561 |
| 40 | review | review: plugin/bin/lib/engine/base-issue.js:22 import cycle between base-issue and base-state hidden by lazy requires; pure helpers moved to base-verdict.js (medium) | fixed | fixed in 083263b4d0 |
| 41 | review/hindsight | hindsight: fixtures for code that renders a test failure's message must come from the producer's real output, never a hand-written name line (base-issue.test.js FIRST hid the failure-text gap) [skill: node-test-output-evidence] | deferred | staged/reflect-1.md (Review Console Skill updates) |
| 42 | wrap-up | residue sweep: the fact pack skipped the suite probe by design (--no-suite); this run's suite state is the verify stamp (scoped pass at 9e3146b, CI test run 49110006037) plus the review fix-wave re-verify (9685/9690, the one failure tests/statusline.test.js:988 outside this diff) | observation | observation — no action |
| 43 | wrap-up | reflect near-miss: pulls.closingPull answers the merge close even after a later hand close; old-check.js:191 relies on it (outside this diff) | accepted | Defer-reason: pre-existing-outside-diff — routed below the materiality floor (policy-reason) to the digest container #6418 at Review Console time |
