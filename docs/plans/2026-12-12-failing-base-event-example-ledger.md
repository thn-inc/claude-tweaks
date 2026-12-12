# Open Items — Event example for a failing base (#6998)

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | ops | Pre-flight divergence: origin/main was 5 commits ahead of the main checkout at run start; the worktree catch-up fast-forwarded to e23036c179. | fixed | Caught up by build/worktree-setup.md Step 4's merge of origin/main (fast-forward) before the materialize commit. |
| 2 | build | SDD ruling — accepted the report-expected.txt fixture edit (day 1→6 of 28, loop-time split, events read 33→38) that follows from the spec-fixed 2026-12-14 example dates: ratify or reverse at the Review Console (staged/sdd-ruling-1.md) | open | — |
| 3 | build | SDD ruling — refuse agent beside cause base-failed: ratify or reverse at the Review Console (staged/sdd-ruling-2.md) | open | — |
| 4 | review | Review finding cc60009b7d22 (low, tests/bin-lib/engine/shapes.test.js:1138): cleared added to whole-list kind pins | accepted | Don't fix — the whole-list pins are the file's intended pattern: a new kind must be added to them deliberately, so their going red on a new kind is the point. |
| 5 | review | Review finding 7080cabb3a19 (low, plugin/bin/lib/engine/shapes.js:674): two agent refusal messages differ | accepted | Don't fix — both messages are accurate for their site, and the two never fire on the same event. |
| 6 | review | Review finding 76f879390f15 (low, tests/bin-lib/engine/fixtures/report-expected.txt:18): golden report follows the example dates | accepted | Don't fix — the fixture change follows from the spec-fixed 2026-12-14 example dates (SDD ruling 1, staged/sdd-ruling-1.md). |
| 7 | review | Review finding 1ae71cf93b98 (low, plugin/bin/lib/engine/report.js:219): cleared kind not skipped by the tokens-wait end predicate | accepted | Defer-reason: blocked-dependency — latent until #7000 writes cleared; report reading is a non-goal of #6998. deferral-route verdict digest: https://github.com/thn-inc/claude-tweaks/issues/6418#issuecomment-7654358061 |
| 8 | review | Review finding ce7e13b86148 (low, plugin/bin/lib/engine/shapes.js:677): null-repo refusal reason not commented | accepted | Don't fix — refuted at tiebreak (dropped); the rule's reason is in the spec clarification and the docs pairing contract. |
| 9 | review | Review finding 0ef38ff4c2e6 (medium, docs/engine-files.md:137): Base changed/Base failures closed-list lines missing from the doc pins | fixed | Fixed in 6b3c00c630 (review fix wave) |
| 10 | review | Review finding 1d011fede16f (medium, plugin/bin/lib/engine/shapes.js:683): no refusing test for a malformed lastPassed | fixed | Fixed in 6b3c00c630 (review fix wave) |
| 11 | review | Review finding 570b315135aa (medium, docs/engine-files.md:261): pairing contract left out the machine | fixed | Fixed in 6b3c00c630 (review fix wave) |
| 12 | review | Review finding 9c9f65dd4fac (low, docs/engine-files.md:263): cleared-through-endWait stated as present fact; replace must not write cleared | fixed | Fixed in 6b3c00c630 (review fix wave) |
| 13 | review | Review finding 75de587030e1 (low, docs/engine-files.md:265): read set did not say which event carries each field or that text may be absent | fixed | Fixed in 6b3c00c630 (review fix wave) |
| 14 | review | Review finding 2c9f7502ee64 (low, docs/journeys/change-an-engine-file-shape-6382.md:48): journey said sixteen kinds | fixed | Fixed in 6b3c00c630 (review fix wave) |
| 15 | review | Review finding a8dd60512d33 (low, plugin/bin/lib/engine/shapes.js:687): no test for the BASE_CHANGED guard with changed missing | fixed | Fixed in 6b3c00c630 (review fix wave) |
| 16 | review | Review finding 6a5bc2e183c4 (low, tests/bin-lib/engine/shapes.test.js:116): one test grouped three unrelated checks | fixed | Fixed in 6b3c00c630 (review fix wave) |
