# Open Items — Recovery line names the repository for the release hook wait (#6786)

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | ops | Pre-flight branch-divergence-check: origin/main was 15 commits ahead of the starting HEAD; the worktree was caught up by merging origin/main at creation | fixed | Post-creation catch-up merged origin/main (d09a9ee to c302c5a) before any build commit |
| 2 | build/skill | gh-api-module-pattern's 'caller-overridable REST path' paragraph could add: conditionalGetter's explicit `repo` keys the cache on that repository but never rewrites the path, so a caller passing `repo` must also write owner/name into the path (pr-state.js repoPath, ready-run.js, and now wait-for.js ci --run --repo do) or gh reads its own base repository under a cache keyed on another | observation | skill enrichment candidate for /claude-tweaks:wrap-up's Skills curation row |
