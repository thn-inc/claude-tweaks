# Open Items — The count's mark in the engine (#6953)

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | build | SDD ruling (procedural) carried as audit, not staged: Task 3's AC14.4 report half reads figures().stands[].count, plan text corrected | observation | — |
| 2 | build | SDD ruling — a mark comment with a null createdAt publishes value 'none', not 'here' without markedAt: ratify or reverse at the Review Console (staged/sdd-ruling-1.md) | open | — |
| 3 | build | SDD ruling — AC5.4/AC5.5 fixture items excluded only by never landing need no extra test: ratify or reverse at the Review Console (staged/sdd-ruling-2.md) | open | — |
| 4 | build | SDD ruling (procedural) carried as audit, not staged: Task 2's report fixture regression fixed in Task 3's fix round | observation | — |
| 5 | build | SDD ruling — engine report keeps AC13's literal '1 questions · 1 merged items' wording: ratify or reverse at the Review Console (staged/sdd-ruling-3.md) | open | — |
| 6 | build | SDD ruling — countedEventsOf keeps its own parse of events.jsonl beside measuredEventsOf: ratify or reverse at the Review Console (staged/sdd-ruling-4.md) | open | — |
| 7 | build | Engine settings: a comment whose createdAt GitHub reports as null is judged edited (answers.edited fails closed) and gets the "This line was edited" reply though never edited — affects every /set line (answers.js edited(), settings.js replyText); new reply words need the maintainer's choice | open | Defer-reason: needs-human-decision — deferral-route verdict file (rule not-low); filing left to the resolve gate / Review Console, not filed mid-pipeline |
| 8 | build/skill | versioned-contract-release-fixture (enrichment): a line added to plugin/engine/examples/events.jsonl also moves tests/bin-lib/engine/fixtures/report-expected.txt's 'events read N' line and shapes.test.js AC1.1's parsed-line count — #6953's Task 2 added the mark example without them and report.test.js went red until Task 3 caught it | observation | — |
