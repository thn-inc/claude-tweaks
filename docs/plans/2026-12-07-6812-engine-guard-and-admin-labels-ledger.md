# Open Items — Guard the engine's own code and count label changes only from an admin (#6812)

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | ops | Pre-flight branch-divergence-check: origin/main was 24 commits ahead of local main at run start; the worktree caught up by merging origin/main | observation | Caught up at worktree creation; no action needed |
| 2 | build | SDD ruling (procedural) carried as audit, not staged: Task 2 probe evidence persisted outside write-run-artifact (it accepts three names); the controller copied it to the run dir's evidence folder | observation | — |
| 3 | build | SDD ruling (procedural) carried as audit, not staged: Implementers ran the affected engine test set directly instead of queueing verify.js for a suite slot | observation | — |
| 4 | build | SDD ruling — AC8.1 suffix wording kept for a bot or deleted-account take-off (spec-literal text): ratify or reverse at the Review Console (staged/sdd-ruling-1.md) | open | — |
| 5 | build | SDD ruling — Process-lifetime notice dedupe shared across tests in one test-file process; tests key on distinct logins: ratify or reverse at the Review Console (staged/sdd-ruling-2.md) | open | — |
| 6 | build | SDD ruling — engine check's unreadable-grant line keeps AC14.1's literal text (no singular form, no padding): ratify or reverse at the Review Console (staged/sdd-ruling-3.md) | open | — |
| 7 | build | SDD ruling — Comment-only edit to small-route.js header despite the spec's do-not-touch (v6 behaviour unchanged): ratify or reverse at the Review Console (staged/sdd-ruling-4.md) | open | — |
| 8 | build | SDD ruling (procedural) carried as audit, not staged: Task 6 Step 6 (update from main, push, PR CI) done by /build itself rather than the implementer | observation | — |
| 9 | build | SDD ruling — grant-reads floor for admin-labels.js and facts.js checks the label token, not an .includes( site: ratify or reverse at the Review Console (staged/sdd-ruling-5.md) | open | — |
| 10 | build | Pre-existing, outside this change's behaviour: the identity proof's read-the-grant-history step cannot fail on a GitHub refusal, since a failed batch is skipped silently before and after this change; a 403 surfaces later as the own-acts check's no-grant-to-read-back line. For the run digest. | observation | — |
| 11 | build/skill | [skill: NEW - engine-label-reads] Every engine read of a label whose word counts (auto:build, auto:merge, and later priority and set-aside) goes through plugin/bin/lib/engine/admin-labels.js (labelState, buildGrant, grantStates); tests/bin-lib/engine/grant-reads.test.js fails a presence read elsewhere, and engine-world.js seeds a default admin labeled event for every auto:build issue. | observation | — |
