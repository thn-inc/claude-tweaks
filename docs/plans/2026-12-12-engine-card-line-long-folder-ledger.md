# Open Items — Make end.test.js's refusal-line tests pass at the engine's long item path (#6988)

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | review | Docs: .claude/skills/engine-output-path-scrubbing/SKILL.md:53 still stated the old detailRoom floor 50 / never-in-the-tail rule (gap-sweep, tiebreak-confirmed medium) | fixed | Fixed in ce7b4054e9 — rule updated to floor 3, kept folder wins; AC8.5 added as a pin |
| 2 | review | Coverage: cardFailureLine number argument pinned only for a one-digit item (gap-sweep, tiebreak cant-tell low) | fixed | Fixed in ce7b4054e9 — AC8.5 adds a #1007 case; hard-coding 7 turns it red (checked by reverting) |
| 3 | wrap-up | Near-miss: implementer changed detailRoom without updating the project skill that states it (.claude/skills/engine-output-path-scrubbing) | accepted | No further capture: the review gap sweep is the designed catch and caught it (fixed in ce7b4054e9); deferral-route routes the plan-check idea to digest and one instance is no evidence of recurrence |
| 4 | wrap-up | Near-miss: running one test file through runTestCommand as node --test (not the card npm command) leaves the sandbox HOME uncreated — pathScrubber gets a null realpath and pause.test.js hangs ~17 min. Memory-bound: extends engine-test-step-harness | deferred | Staged as staged/wrap-up-memory-1.md for the Review Console |
| 5 | wrap-up | pr — PR #6989 — this run's own pr-first PR; disposition is Phase 4's merge decision | observation | — |
| 6 | wrap-up | suite — residue suite probe not run (skipped via --no-suite; fact pack never re-runs the suite) — suite state from CI run 48962038609 at 63e4ad2 (45232 tests, 0 fail) and end.test.js 63/63 after the review fix | observation | — |
