# Open Items — The measure in the engine report (#6814)

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | ops | Pre-flight branch divergence: origin/main was 39-40 commits ahead of the main checkout at run start | observation | Worktree caught up with origin/main at creation (merge 5f50b9f820); no action needed |
| 2 | build | SDD ruling — measure.js also exports kindsLargestFirst (Task 3 consumes it): ratify or reverse at the Review Console (staged/sdd-ruling-1.md) | open | — |
| 3 | build | SDD ruling — plan-mandated duplicate assertions in measured-kind.test.js stay: ratify or reverse at the Review Console (staged/sdd-ruling-2.md) | open | — |
| 4 | build | SDD ruling — measured readings re-publish when rolling fields change (spec's settled rule kept); follow-up on cadence: ratify or reverse at the Review Console (staged/sdd-ruling-3.md) | open | — |
| 5 | build | SDD ruling — a before-item ended after S counts its whole spend in the after span (spec literal kept); follow-up: ratify or reverse at the Review Console (staged/sdd-ruling-4.md) | open | — |
| 6 | build | SDD ruling — kindOf unreachable needsReading branch: comment only, no test: ratify or reverse at the Review Console (staged/sdd-ruling-5.md) | open | — |
| 7 | build | SDD ruling — switchOnOf malformed rule: still a switch-on with rule null: ratify or reverse at the Review Console (staged/sdd-ruling-6.md) | open | — |
| 8 | build | measured event's nested objects (questions, spend, before, marked, answerToEffect, perDay) and the waitingForYou range are checked only as object/array/integer | deferred | Defer-reason: tangential — a stricter nested contract for measured is a new capability the spec did not ask for (it types them as object/array); capture as an idea |
| 9 | build/skill | engine-output-path-scrubbing extends: a terminal-only line printed by a helper outside runLoop (loop.js publishMeasures) defaults its scrubber to pathScrubber(dir, { engineFolder: false }) so a caller that omits it fails safe | observation | For /wrap-up's Skills curation row |
