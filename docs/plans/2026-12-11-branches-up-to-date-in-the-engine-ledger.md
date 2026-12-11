# Open Items — Branches up to date in the engine (#6957)

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | build | SDD ruling (procedural) carried as audit, not staged: R1 | observation | — |
| 2 | build | SDD ruling (procedural) carried as audit, not staged: R2 | observation | — |
| 3 | build | SDD ruling — Task 2 review Minor 5 (branchesSetting reads the settings issue on every call): ratify or reverse at the Review Console (staged/sdd-ruling-3.md) | open | — |
| 4 | build | SDD ruling — Task 3 review Minor 2 (updateFromBase's own merge-base check overlaps holdsBase): ratify or reverse at the Review Console (staged/sdd-ruling-4.md) | open | — |
| 5 | build | SDD ruling — Task 3 review Minor 3 (AC8.1 fixture uses an unreachable https URL, not a missing local path): ratify or reverse at the Review Console (staged/sdd-ruling-5.md) | open | — |
| 6 | build | SDD ruling — Task 4 concern 1: ratify or reverse at the Review Console (staged/sdd-ruling-6.md) | open | — |
| 7 | build | SDD ruling — Task 4 concern 2: ratify or reverse at the Review Console (staged/sdd-ruling-7.md) | open | — |
| 8 | build | SDD ruling — Task 4 concern 3: ratify or reverse at the Review Console (staged/sdd-ruling-8.md) | open | — |
| 9 | build | SDD ruling — Task 4 concern 4: ratify or reverse at the Review Console (staged/sdd-ruling-9.md) | open | — |
| 10 | build | SDD ruling — Task 5 concern 1: ratify or reverse at the Review Console (staged/sdd-ruling-10.md) | open | — |
| 11 | build | SDD ruling — Task 5 concern 2 (A5 asserted via branchVisits.updated; Review Focus 4 via the screens check): ratify or reverse at the Review Console (staged/sdd-ruling-11.md) | open | — |
| 12 | build | SDD ruling — Task 5 deviation (branchVisit.visit = cp.visit \|\| 1): ratify or reverse at the Review Console (staged/sdd-ruling-12.md) | open | — |
| 13 | build | SDD ruling — Task 5 review Important (plan-mandated: a hold inside a Build visit keeps cp.visit, so branchVisit stays remem: ratify or reverse at the Review Console (staged/sdd-ruling-13.md) | open | — |
| 14 | build | SDD ruling — Task 5 review Minor 2 (extra settings read + fetch per visit): ratify or reverse at the Review Console (staged/sdd-ruling-14.md) | open | — |
| 15 | build | SDD ruling — Task 6 concern (plan wrote "a finding third-trip hold"; held reason is third-trip-back, cause finding): ratify or reverse at the Review Console (staged/sdd-ruling-15.md) | open | — |
| 16 | build | SDD ruling — Task 6 review ⚠️ (branchVisit: null on held moves): ratify or reverse at the Review Console (staged/sdd-ruling-16.md) | open | — |
| 17 | build | SDD ruling — Task 6 review Minor 1 (acceptance question and take-out re-ask carry no branch lines): ratify or reverse at the Review Console (staged/sdd-ruling-17.md) | open | — |
| 18 | build | SDD ruling — Task 7 review Minor 2 ("brought up to date before 1 visits"): ratify or reverse at the Review Console (staged/sdd-ruling-18.md) | open | — |
| 19 | build | SDD ruling — Task 7 review Minor 3 (docs quoting report text): ratify or reverse at the Review Console (staged/sdd-ruling-19.md) | open | — |
| 20 | build | SDD ruling — final review Important 1 reverses the Task 6 Minor 1 ruling: ratify or reverse at the Review Console (staged/sdd-ruling-20.md) | open | — |
| 21 | build | SDD ruling — fix-wave concern 1 (the rule-N settings notice now posts on the first behind visit, not the first visit): ratify or reverse at the Review Console (staged/sdd-ruling-21.md) | open | — |
| 22 | build | SDD ruling — fix-wave concern 2 (the settle path records a merge answer's own pushed merge as branchUpdate when a kill and : ratify or reverse at the Review Console (staged/sdd-ruling-22.md) | open | — |
| 23 | review | Review (gap-sweep, low): engine report counts a behind visit once per started event, so a visit with a second try or a restarted launch is counted 2-3 times (report.js:517) | deferred | Defer-reason: needs-human-decision — the fix needs an event-contract or decision choice; record proposal staged at staged/review-followup-1.md |
| 24 | review | Review (3f, low, pair-confirmed): report.test.js's 'no Test failed right after an update line' test asserts the absence of a phrase no source emits — a negative pin of a requirement planning dropped, not a check of report behavior | open | severity=low; staged test-removal patch (test-removal override) — staged/review-1.patch |
| 25 | review | Review (Convention, low): report's act line printed '1 visits'; now singular for 1 (plugin/bin/lib/engine/report.js:697) | fixed | fixed in bb1c448fb0 |
| 26 | review | Review (Error handling, low): branchBeforeVisit's bare catches dropped the fault; now said before update-failed/error (plugin/bin/lib/engine/step-start.js:160) | fixed | fixed in 53248513fb |
| 27 | review | Review (Ownability, low): comments cited plan-only D1/D2 labels; now state the rulings (plugin/bin/lib/engine/run-item.js:378) | fixed | fixed in 673a1bca33 |
| 28 | review | Review (Correctness, medium): a question after a failed Test right after an update omitted the brought-up-to-date line; branchLinesOf now counts a remembered branchUpdate (holds, accept, take-out) (plugin/bin/lib/engine/holds.js:171) | fixed | fixed in 9ebf15d054 |
| 29 | review | Review (Correctness, low): a trip to a fresh branch kept the old branch's update and conflict; tripBack now clears them, keeping behind (plugin/bin/lib/engine/merge.js:309) | fixed | fixed in 7d0cc20dd0 |
| 30 | review | Review (Test quality, info): test names carried review-round labels; removed (tests/bin-lib/engine/run-item-update-from-main.test.js:736) | fixed | fixed in d8c19504e2 |
| 31 | review | Review (low): the fetched flag crosses three layers as an implicit protocol (plugin/bin/lib/engine/run-item.js:649) | accepted | Don't fix — accepted: each step is documented and covered by the 'share one fetch of main' test; intentional, saves a git fetch per Test run |
| 32 | review | Review (low): branchBeforeVisit's polymorphic on/fetched inputs (plugin/bin/lib/engine/step-start.js:156) | accepted | Don't fix — accepted as a duplicate of the step-start.js:171 depth finding, which the Review Console carries |
| 33 | review | Review (low): countingSettings swaps settings.branchesSetting to count reads (tests/bin-lib/engine/run-item-update-from-main.test.js:806) | accepted | Don't fix — accepted: an intended test seam, restored in finally; the assertion counts reads on purpose |
| 34 | review | Review (low): a deliberately hung first engine left running (tests/bin-lib/engine/run-item-update-from-main.test.js:740) | accepted | Don't fix — accepted: it simulates a killed worker, the same idiom as step-start.test.js's shared killed helper |
| 35 | review/hindsight | Skill-worthy pattern: engine checkpoint fields scoped to a visit or a branch (branchVisits, branchUpdate, branchVisit) must be cleared or kept deliberately at every move that changes visit or branch — held, take-out, accept, and trips to a fresh branch. Two #6957 review findings (holds.js:171, merge.js:309 → run-item.js tripBack) were lifetime mistakes at transitions the plan did not list. Evidence: gap-sweep findings cb0f819802f9 and 43224e286dad, fixed in 9ebf15d054 and 7d0cc20dd0. Cost this session: one fix wave, 2 commits. [skill: NEW - engine-checkpoint-field-lifetimes] | open | for wrap-up's Skills curation row |
