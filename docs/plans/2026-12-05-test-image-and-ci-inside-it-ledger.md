# Open Items — The test image and CI inside it (#6645)

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | ops | Pre-flight: origin/main was 3 commits ahead of the local base at run start (reason-not-auto: informational, nothing left to do) | observation | The post-creation catch-up merged them: branch advanced 2f6b4c87b9 to 9f2b62c124 before the first commit |
| 2 | build | SDD ruling (procedural) carried as audit, not staged: Live-proof outputs are carried between tasks by file | observation | — |
| 3 | build | SDD ruling — Task 0's runner probe puts its linked worktree inside the checkout: ratify or reverse at the Review Console (staged/sdd-ruling-1.md) | open | — |
| 4 | build | SDD ruling (procedural) carried as audit, not staged: Task 0's scratch branch is made through the GitHub API | observation | — |
| 5 | build | SDD ruling — A stray untracked file such as .DS_Store stays part of contentHash: ratify or reverse at the Review Console (staged/sdd-ruling-2.md) | open | — |
| 6 | build | SDD ruling — The image cache is also saved from main through one shared action: ratify or reverse at the Review Console (staged/sdd-ruling-3.md) | open | — |
| 7 | build | SDD ruling (procedural) carried as audit, not staged: The buildCut test gap gets one targeted fix after the fix wave | observation | — |
| 8 | build | SDD ruling — docs/decisions/0032 line 20 stays unedited: ratify or reverse at the Review Console (staged/sdd-ruling-4.md) | open | — |
| 9 | build/skill | .claude/skills/windows-checkout-test-parity lines 10 and 132 described test.yml as npm test on ubuntu-latest with a zsh install step; both statements were stale after this change and were reworded on this branch (commit f96c30477c) | observation | — |
| 10 | build/skill | [skill: NEW - test-image-change] Changing the test image touches pinned places that must move together: the Dockerfile ARG pins, the fixed-format lines of docs/test-container.md, assertPinned and its one-mutation-per-fact tests, the content hash (so CI builds and saves once and the shard logs must be re-read for `loaded, not built`), and the in-image probe plus the whole-suite run recorded under Live checks | observation | — |
| 11 | build | Noticed outside the diff: the engine starts git for some calls with an environment that has no PATH, so git must be in /bin or /usr/bin; a host whose only git is elsewhere (for example a Homebrew-only install) would get ENOENT (tests/bin-lib/engine/claim.test.js showed it inside the first image) | observation | — |
| 12 | build | Noticed outside the diff: tests/statusline.test.js "originUrlFromConfig: an [includeIf] after the local origin … defers to git" (#6532) fails on this Mac host and passes inside the container (two whole-suite container runs, 0 failures) | observation | — |
| 13 | build | Noticed: the shard job keeps timeout-minutes 15; a shard that misses the cache builds the image itself (91 s cold build measured in build-image) and tests took about 90 s per shard, so the bound holds with room; no change made | observation | — |
| 14 | build | Noticed: every change under tools/test-container/ (entry.js and image.js included, which the image does not copy in) changes the content hash and costs one cold image build in CI; the spec defines the whole directory as the image content, so this is as designed | observation | — |
| 15 | build | Noticed: an outage of snapshot.debian.org, github.com release downloads or kernel.org fails build-image on a cache miss; pull requests that do not change the image are unaffected while main holds the cache entry | observation | — |
