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
