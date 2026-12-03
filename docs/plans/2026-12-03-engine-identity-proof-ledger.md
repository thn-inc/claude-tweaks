# Open Items — Prove the engine's identity with a real token and write the first day into the setup document

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | ops | Pre-flight branch divergence: origin/main was 4 commits ahead of local main | observation | Worktree caught up to origin/main (4ef5c52802) by the post-creation catch-up merge |
| 2 | ops | Make the scratch repository (private, one CI workflow that can fail, empty .engine-scratch at the default branch root), enrol it on the hub, run engine check in its checkout (reason-not-auto: requires-judgment) | open | — |
| 3 | ops | Run node tools/engine-identity-proof.js owner/name on a machine where the hub was chosen and write its output into #6459 (reason-not-auto: requires-signoff) | open | — |
| 4 | build | SDD ruling (procedural) carried as audit, not staged: T1 may add a minimal `POST git/refs` route to engine-world.js (additive, default behaviour unchanged) or us... | observation | — |
| 5 | build | SDD ruling (procedural) carried as audit, not staged: in T5's AC1 coverage test, `pulls.viewerLogin` is listed as exempt alongside must/json/lastClosed/isEngine,... | observation | — |
| 6 | build | SDD ruling (procedural) carried as audit, not staged: fix all 4 in this build (fix-now: cheap, in touched code) — fix round 1 sent to the implementer. | observation | — |
| 7 | build | SDD ruling (procedural) carried as audit, not staged: fold the test into Task 3 dispatch (fix-now, cheap, Task 3 touches claim.js) — why: avoids a separate fix r... | observation | — |
| 8 | build | SDD ruling — fix 1-3 now (dead guards, space, narrow allow list) — fix-now: cheap, touched code. Ruling: Minor 4 (allow ...: ratify or reverse at the Review Console (staged/sdd-ruling-5.md) | open | — |
| 9 | build | SDD ruling — fix Important + all 4 Minor in round 1 (fix-now: cheap, touched code). Ruling: fake-world quirks (merge lea...: ratify or reverse at the Review Console (staged/sdd-ruling-6.md) | open | — |
| 10 | build | SDD ruling (procedural) carried as audit, not staged: fix all 3 now (fix-now: cheap doc/test edits). Fix round 1 sent. | observation | — |
| 11 | build | SDD ruling — fix 1,2,3,4,6 in one fix wave (fix-now). Ruling: finding 5 — keep the login-only predicate the spec fixes (...: ratify or reverse at the Review Console (staged/sdd-ruling-8.md) | open | — |
| 12 | build/skill | Adding a GitHub call to the engine now needs a CALL_PERMISSIONS entry in claim.js, the call name as a string literal at the call site, and a forwarder on the call-permissions.test.js allow list (function declaration plus its forwarded expression); no skill covers it [skill: NEW - engine-github-call-naming] | observation | — |
