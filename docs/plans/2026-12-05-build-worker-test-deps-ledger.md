# Open Items — The Build worker cannot run tests on a repository whose card names tests.install (#6705)

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | ops | Pre-flight branch divergence: origin/main was 7 commits ahead of local main at run start (reason-not-auto: requires-judgment) | fixed | Post-creation catch-up merged origin/main into the worktree branch at d8cd7b9ca6 |
| 2 | build | SDD ruling — a silent Build install counts as a silence; only an engine stop ends quietly: ratify or reverse at the Review Console (staged/sdd-ruling-1.md) | accepted | ratified at Review Console — the spec makes a failed install a setup wait and an interrupted one an interruption, and an uncounted silence would end the engine quietly and retry forever |
| 3 | build | SDD ruling — a wait between Build tries closes the install folder, so the next try installs again: ratify or reverse at the Review Console (staged/sdd-ruling-2.md) | open | — |
| 4 | review | gap-sweep medium: two silent Build installs reached silenceFault(IMPLEMENT), which wiped a used try-1 end (run-item.js:329) | fixed | silenceFault drops only silence ends; regression test added (commit 2fb242ba6) |
| 5 | review | 3f medium: no run-item test pinned a stop arriving after the Build install passed (run-item.js:325) | fixed | test added (commit 2fb242ba6) |
| 6 | review | 3f low: the runItem finally that closes the Build folders when a run returns mid-Build had no test (run-item.js:977) | fixed | covered by the new silence-rewind test's first run (commit 2fb242ba6) |
| 7 | review | 3e low: s.buildPackages bolted on after makeState instead of declared in item-state.js (run-item.js:958) | fixed | declared in makeState (commit 158ecef18) |
| 8 | review | 3a low: sandbox.js header lacked the probe facts for the Build worker's home read (sandbox.js:111) | fixed | date, platform, CLI version and proof result added (commit 158ecef18) |
| 9 | review | 3a low: installStep inlines the stop-reason mapping instead of item-state.js's stopReason (test-step.js:126) | accepted | intentional in-module pattern: test-step.js:162 already inlines the same mapping and the module does not import item-state.js's dependency graph; the tiebreak judge confirmed the duplication and recommended drop |
| 10 | review | 3f low: the stale-folder sweep assertion's planting is never witnessed (run-item.test.js:1164) | accepted | tiebreak digest (evidence-unverified; the judge refuted it from the code); routed to the digest: https://github.com/thn-inc/claude-tweaks/issues/6418#issuecomment-7455918846 |
| 11 | review/hindsight | [skill: engine-crash-and-signal-tests] a counter shared by try-ending and no-try silences must not drive a rewind keyed to one of them | fixed | applied at Review Console: rule added to .claude/skills/engine-crash-and-signal-tests/SKILL.md |
| 12 | wrap-up | Reflect (near-miss): a second caller of a step runner must map the runner's silence as the first caller does — staged for the Review Console as staged/reflect-2.md (edit to engine-crash-and-signal-tests) | observation | — |
