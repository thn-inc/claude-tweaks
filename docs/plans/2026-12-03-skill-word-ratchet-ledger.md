# Open Items — A size limit on skills that fails only on growth, and an authoring guide that deletes first (#6521)

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | ops | Pre-flight: origin/main was 2 commits ahead of local main at run start | fixed | Post-creation catch-up merged origin/main into the worktree branch (06f0ad0157) |
| 2 | build | Held deliverable: docs/skill-authoring.md first section (check first, delete first, one home per kind of knowledge) and Size paragraph rewrite | open | Defer-reason: blocked-external — maintainer ruling (hub item 289): the guide feeds the scored worker convention docs/workers/skill-text.md; unblocks when the measured period after slice 2 ends |
| 3 | build | tests/statusline.test.js 'originUrlFromConfig: an [includeIf] after the local origin (git answers the included url) defers to git' fails locally with git 2.56.1 (actual null, expected the included url); it fails identically on an origin/main extract and main's CI is green, so it is environmental and outside this diff | open | Defer-reason: pre-existing-outside-diff — reproduced on origin/main; route at wrap-up |
