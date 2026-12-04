# Open Items — verify.js CI source: take a CI job skipped as not needed as the verdict (#6607)

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | ops | Pre-flight: the main checkout was 12 commits behind origin/main when the run started | observation | The worktree's post-creation catch-up fast-forwarded the branch to origin/main 73d41713b3 before any commit |
| 2 | build | SDD ruling — the not-needed verdict keeps the ready-event bound, with no margin for a draft-time run whose creation trails the ready event: ratify or reverse at the Review Console (staged/sdd-ruling-1.md) | open | — |
| 3 | build/skill | Skill observation (extends .claude/skills/regex-scan-linearity): a hand-written matcher that looks for many literal parts in order with indexOf is quadratic on repeated parts; matchesJobTemplate in plugin/bin/lib/verify/ci-source.js searches each part with KMP instead, pinned by perf/ci-job-template-linearity.test.js | open | — |
