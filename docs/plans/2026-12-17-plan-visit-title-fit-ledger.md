# Open Items — Plan visit: an over-long task title costs no try (#7203)

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | ops | Pre-flight divergence: local main was 3 commits behind origin/main at run start | fixed | Post-creation catch-up fast-forwarded the worktree to origin/main 39e70cf03f before any work |
| 2 | build | SDD ruling — AC10 ("every new test fails against main's code") read as every test of new behaviour: ratify or reverse at the Review Console (staged/sdd-ruling-1.md) | open | — |
| 3 | build | SDD ruling — re-review Minor "unreachable again.errors branch in parsePlan (plan.js:203)": ratify or reverse at the Review Console (staged/sdd-ruling-2.md) | open | — |
| 4 | build | SDD ruling — a change answer at a Plan hold keeps the last refusal's reasons in the next plan visit (af: ratify or reverse at the Review Console (staged/sdd-ruling-3.md) | open | — |
| 5 | build | SDD ruling — Important 1 (reasons make a retry visit too large): ratify or reverse at the Review Console (staged/sdd-ruling-4.md) | open | — |
| 6 | build | SDD ruling — Minor 4 (parsePlan does not re-validate after the fit): ratify or reverse at the Review Console (staged/sdd-ruling-5.md) | open | — |
| 7 | build | SDD ruling — residual "reasons dropped silently when they would not fit": ratify or reverse at the Review Console (staged/sdd-ruling-6.md) | open | — |
| 8 | build | SDD ruling (procedural) carried as audit, not staged: residual "no test for a retry still too large without its reasons" and "harness splitTries | observation | — |
| 9 | build/skill | engine-replay-harness extends: planTries/splitTries now rebuild and re-size the visit each try once a refused try's reasons change its input (the skill's planTries line says the visit is built once) | open | — |
| 10 | review | review: planPhase and splitPhase's local `refused` shadowed the module-level refused(); renamed to lastRefused (plugin/bin/lib/engine/run-item.js:347) | fixed | Fixed in 6b5fe66163 (review fix wave) |
| 11 | review | review: fitTitles' first-half rule had no stated reason; comment now cites #7203's AC1 and plan review Clarification 1 (plugin/bin/lib/engine/plan.js:250) | fixed | Fixed in 6b5fe66163 (review fix wave) |
| 12 | review | review: redactNoCut left titleFull uncut with no comment; scrubPlan's header now says titleFull is scrubbed and redacted but never cut, and what bounds it (plugin/bin/lib/engine/plan.js:304) | fixed | Fixed in 6b5fe66163 (review fix wave) |
| 13 | review | review: parseSplit re-validates the fitted plan with the plan limit, unlike parsePlan, with no comment; comment now cites Clarification 2 (plugin/bin/lib/engine/plan.js:291) | fixed | Fixed in 6b5fe66163 (review fix wave) |
| 14 | review | review: parseSplit's titleFull refusal numbered the task by its place in the reply, while the other errors use the changed plan; engineFieldErrors now takes the split's offset (plugin/bin/lib/engine/plan.js:285) | fixed | Fixed in 6b5fe66163 (review fix wave) |
| 15 | review | review: finishSplit (the restart path after a passed split) did not drop splitRefused; it now drops it (plugin/bin/lib/engine/run-item.js:1918) | fixed | Fixed in 6b5fe66163 (review fix wave) |
| 16 | review | review: PLAN_TASK_OPTIONAL was exported but imported nowhere; the export is removed (plugin/bin/lib/engine/shapes.js:1140) | fixed | Fixed in 6b5fe66163 (review fix wave) |
| 17 | review | review: planVisit's too-large fallback read the key files a second time; keyFileTexts now runs once, as splitVisit's does (plugin/bin/lib/engine/plan.js:169) | fixed | Fixed in 6b5fe66163 (review fix wave) |
| 18 | review | review: plan.js TITLE_ERROR regex matches shapes.js validator error text (plugin/bin/lib/engine/plan.js:235) | accepted | Not changed: the coupling is intentional and pinned. The limit is shared through PLAN_TITLE_MAX, and the fit tests (AC1.1, Review Focus 2) go red if shapes.js rewords the message. The tiebreak judge recommended drop. |
| 19 | review | review: engine-replay-harness skill line 20 does not record that refusal reasons rebuild the visit (.claude/skills/engine-replay-harness/SKILL.md:20) | accepted | Covered by ledger row 9 (build/skill observation), which wrap-up's Skills curation row settles. No second row. |
| 20 | review | review: hard-cut branch for a title whose only space is in its second half was untested (plugin/bin/lib/engine/plan.js:250) | fixed | Fixed in 6b5fe66163: plan.test.js pins it, and the test goes red with the guard forced true. |
| 21 | review | review: refused-then-silent try path (keepRefusal null branch) was untested (plugin/bin/lib/engine/run-item.js:704) | fixed | Fixed in 6b5fe66163: run-item-plan.test.js pins it, and the test goes red with the early return removed. |
| 22 | review | review: plan brief did not tell the split planner to leave titleFull out (plugin/engine/briefs/plan.md:25) | fixed | Fixed in 6b5fe66163: the split paragraph now says to leave titleFull out. |
| 23 | review/hindsight | hindsight: run-item.js repeated the read-material, drop-keys, write-material step in judgePlan, judgeSplit and finishSplit (Missing consolidation) | fixed | Fixed in 65baeb2755: one dropMaterial helper |
