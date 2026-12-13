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
