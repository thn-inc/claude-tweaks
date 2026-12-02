# Open Items — Check each filed part against the design session's storyboard (#6399)

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | build | SDD ruling — brief --reader part-check routes to composePartCheckBrief before composeBrief: ratify or reverse at the Review Console (staged/sdd-ruling-1.md) | accepted | ratified at Review Console — composeBrief's unknown-reader list stays the seven design-session readers; cost if wrong: one extra reader name in composeBrief's refusal text |
| 2 | build | SDD ruling — check-parts: reader-not-done wins over malformed-reply when STATUS is BLOCKED/NEEDS_CONTEXT: ratify or reverse at the Review Console (staged/sdd-ruling-2.md) | accepted | ratified at Review Console — the status is the reader's own verdict; cost if wrong: a garbled BLOCKED reply reads as reader-not-done rather than unusable (both fail closed) |
| 3 | build | Task 3 minor: the Blockers check entry in mechanical-handoff.md's OUTPUT FORMAT list was unpinned | fixed | Fixed in 16c360c0b9 — pinned in tests/specify-part-check-conformance.test.js |
| 4 | wrap-up | Reflect: a per-run route for plan-at-specify would remove design filing's shared policy.yml edit | deferred | Defer-reason: tangential — below floor, digest #6418 (materiality-fb2bb4e2) |
| 5 | wrap-up | Reflect: the handoff continuation skipped the tiebreak dispatch to save context, degrading the review | deferred | Defer-reason: tangential — below floor, digest #6418 (materiality-105fc163) |
| 6 | wrap-up | Reflect: pr-early-open writes the local run-dir path into the public PR body's Resume line | accepted | Already tracked by open record #6421; this run scrubbed its own PR body |
| 7 | wrap-up | Reflect: local tests passed while CI on Node 20 failed on assert.partialDeepStrictEqual | accepted | Don't capture — CI caught it before merge as designed (fixed in aaa4f6d) |
| 8 | wrap-up | pr — PR #6487 — this run's own pr-first PR; disposition is Phase 4's merge decision | observation | — |
| 9 | wrap-up | suite — residue probe did not run the suite (fact pack, --no-suite); suite state is the PR's CI on the head | observation | — |
