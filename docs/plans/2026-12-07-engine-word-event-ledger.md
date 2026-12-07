# Open Items — An engine says its version and what it knows (#6807)

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | ops | Pre-flight branch-divergence-check: origin/main was 21 commits ahead of local HEAD at run start (auto: continued; post-creation catch-up merged them) | fixed | resolved by the post-creation catch-up merge da56bb463a; branch has 0 commits behind origin/main at wrap-up (rev-list HEAD...origin/main = 20 0) |
| 2 | build | SDD ruling (procedural) carried as audit, not staged: implementers of T1-T3 treat the plan-stated interim red (report golden, baseline, engine-files-doc) as not theirs to fix | observation | — |
| 3 | build | SDD ruling (procedural) carried as audit, not staged: Task 3-5 implementers ran the engine fallback test set instead of verify.js --local (suite slot held elsewhere) | observation | — |
| 4 | build | Final review triage: word.js intro omitted the first-pass rule; AC9.2 paused half lacked the 60 s gap; AC9.2 idle half leaked an inline spy — all three fixed in the final fix wave (a062a0e6d) | fixed | fixed in a062a0e6d; scoped re-review ADDRESSED |
| 5 | build | Final review triage: AC10.1 writes its 55 s event via appendEvent in onSleep rather than a real turn — reviewer: fine as is, the test still tells the two rules apart | observation | — |
| 6 | build | Final review triage: the events.jsonl carrier row names no source version of the agent or hub — reviewer: fine as is, matches both sources at their current state | observation | — |
| 7 | build | Final review note: the 200-line DEDUP_LINES window now spans about 200 idle minutes of word events; a crash between append and checkpoint clear followed by >3 h paused could let replayPending rewrite a key — reviewer: fine as is, recommends a digest line | observation | — |
| 8 | review/code | word.js first-pass word held back by any word under a minute old, whatever its version/list; header and docs/engine-files.md overstated the rule (3e/3a/3f/3g, refutation confirmed, debate converged medium) | fixed | fixed in 79768eb6b5; AC7.4 red on the old code |
| 9 | review/code | loop.js say block split the token-try comment from its code (3a) | fixed | fixed in 79768eb6b5 |
| 10 | review/code | word.js first branch lacked a comment on its words-only rule (3g) | fixed | comment added in 79768eb6b5 |
| 11 | review/code | loop.js:405 say() unguarded: a failed word write ends engine run (gap-sweep, tiebreak confirmed medium) | accepted | spec Technical Approach settles it: a word write that throws ends engine run like every other event write; SDD final review ruled the same |
| 12 | review/code | word.js:20 engineVersion() re-read every pass (3d) | accepted | negligible cost; tiebreak recommended drop |
| 13 | review/code | loop.test.js:2792 AC9 spy asserts the first flag (3f) | accepted | AC9 pins one call per pass and the first flag; coupling intended |
| 14 | wrap-up | Reflect: the spec first-pass rule contradicted its stated intent (restart onto other code wrote no new word) — caught at review, fixed in 79768eb6b5; staged reflect-1 (decline) | observation | — |
| 15 | wrap-up | Reflect: affected-set test runs queued 9-18 min per task behind the single machine-wide suite slot — staged reflect-2 (decline, machine cost order) | observation | — |
| 16 | wrap-up | Reflect: SDD task-brief and review-package print "wrote <path>: N lines" / "<path>: N commit(s), N bytes"; pasting that output as a path cost three correction messages — memory-bound learning | observation | — |
| 17 | wrap-up | pr — PR #6822 — this run's own pr-first PR; disposition is Phase 4's merge decision | observation | — |
| 18 | wrap-up | suite — residue suite probe unknown: skipped via --no-suite in the fact pack; suite state taken from the verify pass stamp at 7e0704aa74 (CI test run green) and the review child's engine-suite run at 79768eb6b5 | observation | — |
