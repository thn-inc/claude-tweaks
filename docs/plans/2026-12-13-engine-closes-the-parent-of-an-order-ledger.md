# Open Items — Engine closes the parent of an order (#7027)

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | ops | Step 2.5 pre-flight: origin/main was 17 commits ahead of the main checkout HEAD | acknowledged | Post-creation catch-up merged all 17 into the worktree before any build commit |
| 2 | build | SDD ruling (procedural) carried as audit, not staged: Task 1 review Minor (order.js mergedClosing can return pr null with prRepo set, or pr set with prRepo null, on | observation | — |
| 3 | build | SDD ruling (procedural) carried as audit, not staged: Task 4 re-review out-of-scope note (order-close.test.js api wrapper uses /issues\/(\d+)/.exec(...)[1] unguarde | observation | — |
| 4 | build | SDD ruling — Task 5 review Minor 2 (lookAfterLand rethrows non-GitHub errors, faulting the item with a misleading "nothing : ratify or reverse at the Review Console (staged/sdd-ruling-1.md) | accepted | ratified at the Review Console (unattended, staged/sdd-ruling-1.md): kept as the plan mandates; the review tiebreak also refuted the rethrow finding (plan-review decision pins the NoCredentialError path) |
| 5 | build | SDD ruling (procedural) carried as audit, not staged: final-review Minor 3 (closeOrder returns unreadable with no printed line when a part's state cannot be read) i | observation | — |
| 6 | build | SDD ruling (procedural) carried as audit, not staged: the fix-wave re-review's residuals (unreadable line names the wrong read and drops the error detail; closeOrde | observation | — |
| 7 | review | Convention plugin/bin/lib/engine/merge.js:381: the after-land look printed through the event scrubber; now s.sayScrub | fixed | fixed in dcc0f7aca |
| 8 | review | Docs plugin/bin/lib/engine/order-close.js:12: header claimed every call went through order.js; now lists the real calls | fixed | fixed in dcc0f7aca |
| 9 | review | Simplification plugin/bin/lib/engine/issues.js:53: closeIssue reason parameter never used; always completed | fixed | fixed in dcc0f7aca |
| 10 | review | Coverage plugin/bin/lib/engine/order-close.js:166: lookAfterLand GithubError catch untested; test added | fixed | fixed in dcc0f7aca |
| 11 | review | Coverage plugin/bin/lib/engine/order.js:95: NoCredentialError-to-unreadable in readMerged untested; assertion added | fixed | fixed in dcc0f7aca |
| 12 | review | Test quality plugin/bin/lib/engine/order-close.js:86: already-closed test did not create the race it names; fixture now closes the parent meanwhile and pins the read-last order | fixed | fixed in dcc0f7aca |
| 13 | review | Test quality tests/bin-lib/engine/order-close.test.js:423: ORDER_LOOK_MS pin sat in an unrelated test; moved to its own | fixed | fixed in dcc0f7aca |
| 14 | review | Performance plugin/bin/lib/engine/order-close.js:152 | accepted | don't fix: no cap on the hourly parents read — intended: the spec AC says there is no cap on the parents read, and each parent stops at its first unmerged part |
| 15 | review | Duplication plugin/bin/lib/engine/issues.js:54 | accepted | don't fix: closeIssue repeats period.js PATCH — intended: period.js throws through apiJson while issues.js returns ok/detail; sharing one would change period.js's error contract |
| 16 | review | Error handling plugin/bin/lib/engine/order-close.js:152 | accepted | don't fix: no per-parent guard in lookRepo — intended: only a NoCredentialError (refuses every later parent too) or a defect escapes closeOrder, and stopping is correct for both |
| 17 | review | Performance plugin/bin/lib/engine/order-close.js:69 | accepted | don't fix: reopened parent re-reads its parts hourly — intended: parts-first read order is the plan-review decision (close-only retry needs parts still merged); N+3 reads an hour |
| 18 | review | Performance plugin/bin/lib/engine/order-close.js:79 | accepted | don't fix: same as :69, the plan-review read order |
| 19 | review | Structure plugin/bin/lib/engine/order-close.js:118 | accepted | don't fix: store could split out — speculative: no bug, lib() keeps the status read light |
| 20 | review | Coverage plugin/bin/lib/engine/order-close.js:151 | accepted | don't fix: no multi-page open-issue fixture — covered: listOpenIssues paging is exercised in loop.test.js |
| 21 | review | Test quality tests/bin-lib/engine/order-close.test.js:257 | accepted | don't fix: test pins events read only after a marker — intended: saving that API call is the behaviour |
| 22 | review | Correctness plugin/bin/lib/engine/merge.js:381: after-land look assumes the parent is in the part's repository | accepted | below the materiality floor — digested at https://github.com/thn-inc/claude-tweaks/issues/6418#issuecomment-7674315664 |
| 23 | review/hindsight | [skill: engine-output-path-scrubbing] a step module's own say helper wired into a library say callback uses the event scrubber | deferred | staged staged/reflect-1.md (Destination: edit the skill's Anti-Patterns table) |
| 24 | wrap-up | Friction: the gap-sweep log instruction plus log-decision.js's own prefix wrote a doubled STAGED prefix | accepted | below the materiality floor — digested at https://github.com/thn-inc/claude-tweaks/issues/6418#issuecomment-7674315664 |
| 25 | wrap-up | Near-miss: an un-redirected npm test lost its failure to output truncation; the impact run was repeated (12 min) | accepted | don't capture: already a saved memory (test-run-pitfalls: redirect npm test to a file); a lapse, not a new learning |
| 26 | wrap-up | pr — PR #7106 — this run's own pr-first PR; disposition is Phase 4's merge decision | observation | — |
