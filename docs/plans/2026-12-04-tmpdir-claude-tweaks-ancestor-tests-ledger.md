# Open Items — Four tests assume the temporary folder has no .claude-tweaks ancestor (#6570)

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | ops | Pre-flight branch-divergence: origin/main was 3 commits ahead of local main at flow start | observation | Post-creation catch-up merged origin/main into the worktree (864412cbb3); nothing left behind |
| 2 | build | Sweep candidate (product code, outside this diff): plugin/bin/lib/hooks/git-command.js lost-cwd trail seed (spellTrail over the whole absolute cwd, ~:3021/:605) counts the engine folder's .claude-tweaks segment, so under the engine the seed starts at 1 and a lost raw naming pipelines/ without .claude-tweaks could be denied by checkPipelineShadowGuard; no current test reaches it | open | — |
