# Open Items — Prove that v6 leaves the engine's things alone

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | build | SDD ruling — Task 1's queue-pull leg runs pull4 with `passes: PASSES` (every pass, neighbour-in-flight : ratify or reverse at the Review Console (staged/sdd-ruling-1.md) | open | — |
| 2 | build | SDD ruling — Task 1 re-review concern: ratify or reverse at the Review Console (staged/sdd-ruling-2.md) | open | — |
| 3 | build | SDD ruling — Task 1 re-review concern: ratify or reverse at the Review Console (staged/sdd-ruling-3.md) | open | — |
| 4 | build | SDD ruling — Task 2 review minor 3: ratify or reverse at the Review Console (staged/sdd-ruling-4.md) | open | — |
| 5 | build | SDD ruling — Task 4 review minor 3: ratify or reverse at the Review Console (staged/sdd-ruling-5.md) | open | — |
| 6 | build | SDD ruling — Task 4 review minor 2 (skip half): ratify or reverse at the Review Console (staged/sdd-ruling-6.md) | open | — |
| 7 | build | SDD ruling — final re-review out-of-scope: ratify or reverse at the Review Console (staged/sdd-ruling-7.md) | open | — |
| 8 | build | SDD ruling — final re-review out-of-scope: ratify or reverse at the Review Console (staged/sdd-ruling-8.md) | open | — |
| 9 | build | Design fact from row 1: v6's queue pull leaves an engine-claimed item alone because of the `bot:in-progress` label (its eligibility filter, queue-pull.js), not the claim lock; with the label missing (a failed label write) the queue pull would select the item, and only dispatch's claim lock (contested on the engine's live claim) would then stop the build — storyboard 3's "the claim alone decides which lane builds" holds at the lock, with the label as the queue-pull filter | observation | reported in the PR body and to the maintainer; no v6 change (spec Non-Goals) |
| 10 | build/skill | [skill: NEW - v6-leaves-it-alone-characterization] tests/bin-lib/engine/coexistence.test.js establishes a reusable pattern no skill covers: a recording fake forge that applies writes to its own state, an assertNoChange report line naming the v6 tool and what it did, a Date-only mock clock for tools that read Date.now(), and message-matched prose pins for v6 behaviour that lives only in skill prose | observation | for /wrap-up skills curation |
