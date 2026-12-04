# Open Items — engine Build brief: the worker is not told what Bash runs or that the Test step judges the whole suite (#6583)

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | build | SDD ruling — AC2 pin catches a stray allow rule, not a stray program named in the brief: ratify or reverse at the Review Console (staged/sdd-ruling-1.md) | open | — |
| 2 | build/skill | engine-replay-harness skill: the harness's scoring line does not report how many Build tries ran, so proving 'passes Build on its first try' (#6583 AC3) needed a scratch driver wrapping build.runBuild through the module export score-item.js calls — worth a Key Patterns line (enrichment) | open | — |
| 3 | build/skill | prose-code-twin-pin skill: #6583 adds a prose-vs-code twin outside skills — the engine's worker brief Bash line pinned to engine/sandbox.js workerSettings (git verbs, both test-command rules, any other Bash rule), one-direction for programs named only in prose — a worked example for worked-examples.md (enrichment) | open | — |
