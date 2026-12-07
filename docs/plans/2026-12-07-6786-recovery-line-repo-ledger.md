# Open Items — Recovery line names the repository for the release hook wait (#6786)

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | ops | Pre-flight branch-divergence-check: origin/main was 15 commits ahead of the starting HEAD; the worktree was caught up by merging origin/main at creation | fixed | Post-creation catch-up merged origin/main (d09a9ee to c302c5a) before any build commit |
| 2 | build/skill | gh-api-module-pattern's 'caller-overridable REST path' paragraph could add: conditionalGetter's explicit `repo` keys the cache on that repository but never rewrites the path, so a caller passing `repo` must also write owner/name into the path (pr-state.js repoPath, ready-run.js, and now wait-for.js ci --run --repo do) or gh reads its own base repository under a cache keyed on another | observation | skill enrichment candidate for /claude-tweaks:wrap-up's Skills curation row |
| 3 | review | Review 3a (low, confirmed): --repo validation re-implemented the owner/name guard and the run path re-derived repoBase; both now reuse lib/gh-cache/pr-state.js splitRepo/repoBase | fixed | AUTO-applied in 60f1c45 |
| 4 | review | Review 3a (low, confirmed by tiebreak b3114d627735): wait-for.js ci --run --repo did not pin the gh host for the explicit repository (pinExplicitRepoHost), so a GHE origin or non-github.com default host read the wrong host | fixed | AUTO-applied in f3f6888 |
| 5 | review | Review gap-sweep (low, confirmed by tiebreak 71745fbd5052): docs/hooks.md:178, gh-read-gate.js comments and the 6729/6727 journeys said wait-for reads the cwd repository, false for ci --run --repo; the hook now denies a github.com repo-named gh run watch with ci --run N --repo o/n | fixed | AUTO-applied in c865a96; plan note updated |
