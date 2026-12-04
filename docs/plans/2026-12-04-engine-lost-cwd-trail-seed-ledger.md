# Open Items — Lost-cwd trail seed in an engine-shaped cwd (#6577)

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | review | 3a low: lost-cwd anchor realpath calls did not forward deps.fsImpl (pre-tool-use.js:796) | fixed | f26252c8c |
| 2 | review | 3f low: fixture comment said lnk/sub is two components below the root, it is three (shadow-guard test:458) | fixed | 4e63a5243 |
| 3 | review | 3f low: anchored seed unpinned through fileWriteTargets (redirect) and for the checkout's own .claude-tweaks/pipelines cwd (git-command.js:3027/3034, pre-tool-use.js:805) | fixed | 4e63a5243 |
