# Open Items — Limits table and the Needs line (#7016)

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | ops | Pre-flight divergence: local main was 17 commits behind origin/main at run start; the worktree caught up to origin/main (3d9912b12c) at creation. | observation | Caught up at worktree creation; nothing left behind. |
| 2 | ops | Score the small route on its 17 items in both forms of the brief (without and with the Needs lines) with node tools/engine-replay-score.js <replay set>, and commit the plugin/engine/scored.json it writes to this PR (reason-not-auto: requires-judgment). | open | — |
| 3 | build | SDD ruling — sandbox note rides its own limit-note material kind, never the maintainer's note slot: ratify or reverse at the Review Console (staged/sdd-ruling-1.md) | open | — |
| 4 | build | SDD ruling — the Needs: other hold line is posted after the model-words path, so backticks show as single quotes: ratify or reverse at the Review Console (staged/sdd-ruling-2.md) | open | — |
| 5 | build | SDD ruling — any line starting Needs: that does not parse makes the card invalid (the spec's rule, now documented): ratify or reverse at the Review Console (staged/sdd-ruling-3.md) | open | — |
| 6 | build | SDD ruling — the replay harness mirror and a --wider flag are built in this PR, outside the record's Key Files: ratify or reverse at the Review Console (staged/sdd-ruling-4.md) | open | — |
| 7 | build | SDD ruling — a default replay run writes the stamp with or without --wider; the orchestrator scores both forms, --wider last: ratify or reverse at the Review Console (staged/sdd-ruling-5.md) | open | — |
| 8 | build/skill | engine-replay-harness extends: a brief fragment appended only under plan.wider (BRIEF_FRAGMENTS) is scored through the harness's --wider flag, and a default run stamps it whether or not it ran — the skill's 'a new brief is unscored until the harness runs it' rule needs a line on fragments; also, the plan missed the harness mirror until /build's alignment step (a testPhase trip added with no score-item.js task) | open | — |
