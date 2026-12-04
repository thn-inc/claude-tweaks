# Open Items — Four tests assume the temporary folder has no .claude-tweaks ancestor (#6570)

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | ops | Pre-flight branch-divergence: origin/main was 3 commits ahead of local main at flow start | observation | Post-creation catch-up merged origin/main into the worktree (864412cbb3); nothing left behind |
| 2 | build | Sweep candidate (product code, outside this diff): plugin/bin/lib/hooks/git-command.js lost-cwd trail seed (spellTrail over the whole absolute cwd, ~:3021/:605) counts the engine folder's .claude-tweaks segment, so under the engine the seed starts at 1 and a lost raw naming pipelines/ without .claude-tweaks could be denied by checkPipelineShadowGuard; no current test reaches it | open | — |
| 3 | test | AC1 harness observation: with the engine output folder at 234 characters (TMPDIR ~255), 102 tests fail on path length alone — transcript project slugs built from the whole cwd pass the 255-byte filename limit (ENAMETOOLONG in tests/helpers/close-timing.js), and the git-shim oracle cuts argv at 300 bytes; at the engine's real ~100-char shape and at AC1's 125-char run they do not occur | observation | Outside this diff: no current engine folder is that long; noted for the run digest, not a build defect |
