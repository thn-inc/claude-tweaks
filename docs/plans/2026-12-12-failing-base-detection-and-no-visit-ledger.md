# Open Items — Failing base detection and no visit (#7000)

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | ops | Pre-flight branch-divergence-check: origin/main was 17 commits ahead of local HEAD | fixed | Post-creation catch-up merged origin/main into the worktree branch (59afa0b2bc → 3d9912b12c) before any work |
| 2 | build | SDD ruling (procedural) carried as audit, not staged: T6 consumes runBaseAt (T5) for a cached red, though T6's Interfaces line lists only enterFailing | observation | — |
| 3 | build | SDD ruling (procedural) carried as audit, not staged: T6's "machineFacts({ run: s.exec })" means the item state's exec (at(s).exec, the engine-exec run seam) | observation | — |
| 4 | build | SDD ruling (procedural) carried as audit, not staged: Task 3's implementer is dispatched while Task 2's (read-only) review runs | observation | — |
| 5 | build | SDD ruling (procedural) carried as audit, not staged: Task 2 minor (scrub claim in the test name 'all holds every failing line…' unbacked: the fixture holds no path | observation | — |
| 6 | build | SDD ruling — minor 2 (ignored build outputs carry between base runs): ratify or reverse at the Review Console (staged/sdd-ruling-1.md) | open | — |
| 7 | build | SDD ruling — minor 4 (takeAway's failed delete throws before cloning) and minor 5 (assert order): ratify or reverse at the Review Console (staged/sdd-ruling-2.md) | open | — |
| 8 | build | SDD ruling — failing.machineThen carries lastPass.machine plus at (the last pass's time), so the block can date the machine: ratify or reverse at the Review Console (staged/sdd-ruling-3.md) | open | — |
| 9 | build | SDD ruling (procedural) carried as audit, not staged: Task 4's four minors (testIdOf ' #' cut, failingBlock null lastPassed, recordPass NaN endedAt, untested defaul | observation | — |
| 10 | build | SDD ruling — contract-beats-spec: apply or decline at the Review Console (staged/build-deviation-1.md) | open | — |
| 11 | build | SDD ruling (procedural) carried as audit, not staged: (superseded by the next contract-beats-spec ruling) contract-beats-spec | observation | — |
| 12 | build | SDD ruling — contract-beats-spec: apply or decline at the Review Console (staged/build-deviation-2.md) | open | — |
| 13 | build | SDD ruling — minor 3 (install-step engine faults read as failure install): ratify or reverse at the Review Console (staged/sdd-ruling-4.md) | open | — |
| 14 | build | SDD ruling — plan-mandated finding: ratify or reverse at the Review Console (staged/sdd-ruling-5.md) | open | — |
| 15 | build | SDD ruling (procedural) carried as audit, not staged: Task 6's two new minors are folded into Task 7's dispatch, which edits run-item.js | observation | — |
| 16 | build | SDD ruling — plan-mandated finding: ratify or reverse at the Review Console (staged/sdd-ruling-6.md) | open | — |
| 17 | build | SDD ruling (procedural) carried as audit, not staged: merge.test.js AC2.1 (red since Task 6's cached-red fresh run) is updated in Task 7's fix round, the next imple | observation | — |
| 18 | build | SDD ruling — minor 5 (test helpers clearFailing between runs): ratify or reverse at the Review Console (staged/sdd-ruling-7.md) | open | — |
| 19 | build | SDD ruling — /answer stop at Accept stays unread while failing: ratify or reverse at the Review Console (staged/sdd-ruling-8.md) | open | — |
| 20 | build | SDD ruling — minor (a failing entry for a repository off repositories.json still prints in status): ratify or reverse at the Review Console (staged/sdd-ruling-9.md) | open | — |
| 21 | build | SDD ruling — minor (status-level coverage of 'fails {n} now' and no-fact-differs): ratify or reverse at the Review Console (staged/sdd-ruling-10.md) | open | — |
| 22 | build | SDD ruling — final-review minor 8 (bases/ folder collision a-b/c vs a/b-c): ratify or reverse at the Review Console (staged/sdd-ruling-11.md) | open | — |
| 23 | build/skill | engine-crash-and-signal-tests extends: a wait that ends with an event (endWait's `event` option) stores the ending in waiting.json first, and startWait finishes a half-ended record, so a kill between the cleared event and the scope removal writes the cleared event once (events.js, #7000) | open | — |
| 24 | review | Convention (low) plugin/bin/lib/engine/base-state.js:4: review finding, confirmed | fixed | fixed in d287e8b491 |
| 25 | review | Convention (low) plugin/bin/lib/engine/base-state.js:25: review finding, confirmed | fixed | fixed in d287e8b491 |
| 26 | review | Convention (medium) plugin/bin/lib/engine/base-state.js:205: review finding, confirmed | fixed | fixed in d287e8b491 |
| 27 | review | Convention (low) plugin/bin/lib/engine/base-state.js:35: review finding, confirmed | fixed | fixed in d287e8b491 |
| 28 | review | Error handling (medium) plugin/bin/lib/engine/base-state.js:427: review finding, confirmed | fixed | fixed in d287e8b491 |
| 29 | review | Error handling (medium) plugin/bin/lib/engine/loop.js:773: review finding, confirmed | fixed | fixed in d287e8b491 |
| 30 | review | Error handling (low) plugin/bin/lib/engine/base-state.js:339: review finding, confirmed | fixed | fixed in d287e8b491 |
| 31 | review | Test quality (low) tests/bin-lib/engine/run-item-failing-base.test.js:27: review finding, confirmed | fixed | fixed in d287e8b491 |
| 32 | review | Test quality (low) tests/bin-lib/engine/loop.test.js:3861: review finding, confirmed | fixed | fixed in d287e8b491 |
| 33 | review | Test quality (low) tests/bin-lib/engine/run-item-base-compare.test.js:289: review finding, confirmed | fixed | fixed in d287e8b491 |
| 34 | review | Test quality (low) plugin/bin/lib/engine/run-item.js:966: review finding, confirmed | fixed | fixed in d287e8b491 |
| 35 | review | Ownability (low) plugin/bin/lib/engine/base-state.js:400: review finding, confirmed | fixed | fixed in d287e8b491 |
| 36 | review | Test quality (medium) plugin/bin/lib/engine/answers.js:507: the change-then-stop test could not see a reply to the change (tiebreak cant-tell, vacuity) | fixed | fixed in d287e8b491: the test asserts on the change comment's own id; the lens's mutant (a reply to the unread change) now turns it red |
| 37 | review | Test quality (low) tests/bin-lib/engine/run-item-failing-base.test.js:107: c.id > 92 guard always true (tiebreak cant-tell) | fixed | fixed in d287e8b491 with the answers.js:507 row |
| 38 | review | Test quality (low) tests/bin-lib/engine/loop.test.js:3861: assert.ok(trunk) asserts nothing (tiebreak cant-tell) | fixed | fixed in d287e8b491: the test asserts the item's base and merge parent are main's new head |
| 39 | review | Architecture (medium) plugin/bin/lib/engine/base-state.js:3: module mixes the store/render side and the run/retry side | deferred | staged/review-followup-1.md (Defer-reason: genuinely-larger, about 15 files) |
| 40 | review | Performance (low) plugin/bin/lib/engine/loop.js:813: mayAdmit re-reads bases.json per picked item | accepted | not fixed: the per-pick read is what keeps a repository whose base starts failing mid-turn from admitting its next item; a once-per-cycle read would admit it |
| 41 | review | Error handling (low) plugin/bin/lib/engine/loop.js:652: retryFailing has no catch | accepted | by design (tiebreak: drop): a failed state write ending engine run is the loop's rule (loop.js:308); the one unintended escape, sweepCopies, is fixed in d287e8b491 |
| 42 | review | Performance (info) plugin/bin/lib/engine/base-state.js:352: main head read every 30 s cycle per failing repository | accepted | intended (tiebreak: drop): the comment at baseRunDue says the head is read once per cycle; the cost is bounded |
| 43 | review | Architecture (low) plugin/bin/lib/engine/loop.js:620: retryBases closure inside runLoop | accepted | tiebreak: drop — it follows the neighbouring askOldCheck closure's pattern and the loop tests drive it; the module split record covers the run side |
| 44 | review | Architecture (low) plugin/bin/lib/engine/loop.js:612: per-loop printer state beside the loop | accepted | tiebreak: drop — per-loop on purpose so a test engine does not outlive it (comment at 612) |
| 45 | review | Architecture (low) plugin/bin/lib/engine/run-item.js:735: base ctx built by hand in two places | accepted | the two builders differ on purpose (the loop's own client and printer, the item's machine facts); d287e8b491 writes the whole ctx contract at runBaseAt and names both builders, and the base-state split record is where a shared builder would go |
| 46 | review | Test quality (low) tests/bin-lib/engine/run-item-failing-base.test.js:50: branch-dependent assertion | accepted | tiebreak: drop — both branches assert no step written, in the form each phase allows |
| 47 | review | Test quality (low) tests/bin-lib/engine/run-item-base-kills.test.js:140: resume clears the failing state | accepted | tiebreak: drop — deliberate (line 139); the gate on a resumed item is covered by AC5.1 |
| 48 | review | Test quality (low) tests/bin-lib/engine/base-state.test.js:172: pins the machineFacts seams | accepted | tiebreak: drop — the seam is the documented injection point and git version the named fact source |
| 49 | review | Test quality (info) tests/bin-lib/engine/base-state.test.js:292: mocks pulls.branchHead | accepted | tiebreak: drop — an accepted GitHub-boundary seam |
| 50 | review | Ownability (info) plugin/bin/lib/engine/base-state.js:408: rejudge-after-retest branch has no comment | accepted | tiebreak: drop — the branch reads plainly beside the rejudge doc at 362 |
| 51 | review/hindsight | [skill: engine-output-path-scrubbing] a library result that feeds both an event and a printed line stays unscrubbed; each consumer scrubs for its audience (base-state.js:205, #7000) | deferred | staged/reflect-1.md (skill edit at the Review Console) |
