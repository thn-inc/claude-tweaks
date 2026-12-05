# Open Items — Take the CI verdict for conflict resolutions, type checks and lint instead of a local whole run (#6656)

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | ops | Step 2.5 pre-flight: origin/main was 2 commits ahead of local main at run start | observation | Post-creation catch-up fast-forwarded the worktree to 8cf82d1; nothing persists on this branch |
| 2 | build | Init proposal of ci.types and ci.lint sources (spec D2) waits on #6623's ci-source-proposal module | deferred | Defer-reason: blocked-dependency — #6623 not merged; wrap-up files the follow-up against its module |
| 3 | build | SDD ruling (procedural) carried as audit, not staged: Fold Task 1 review Minors into Task 2 | observation | — |
| 4 | build | SDD ruling (procedural) carried as audit, not staged: Fold plugin-structure.md:242 sweep into Task 5 | observation | — |
| 5 | build | SDD ruling (procedural) carried as audit, not staged: Apply projection-text residuals in the wrap-up PR body | observation | — |
| 6 | build | SDD ruling — Accept local-run scanner granularity and the defines tag as documented limits: ratify or reverse at the Review Console (staged/sdd-ruling-1.md) | open | — |
| 7 | build | SDD ruling — Keep the {suite} placeholder in the pinned exit-3 AUTO log template: ratify or reverse at the Review Console (staged/sdd-ruling-2.md) | open | — |
| 8 | build/skill | skill-prose-conformance-tests extension: a corpus paragraph scanner that requires an inline HTML-comment reason marker (tests/local-run-reasons-conformance.test.js, `<!-- local-run: {reason} -->`) must budget the markers against tests/skill-word-ratchet.test.js — the ratchet counts comment words, so 37 markers failed it at pre-review verify until offsetting trims landed (073c3c0) | observation | — |
