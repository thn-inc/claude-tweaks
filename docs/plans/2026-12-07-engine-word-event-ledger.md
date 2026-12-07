# Open Items — An engine says its version and what it knows (#6807)

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | ops | Pre-flight branch-divergence-check: origin/main was 21 commits ahead of local HEAD at run start (auto: continued; post-creation catch-up merged them) | open | — |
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
