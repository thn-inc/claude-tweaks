# Open Items — Medium plan visit reads key files instead of receiving them whole (#7198)

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | ops | Pre-flight branch divergence: origin/main was 2 commits ahead of the local main checkout at flow start; worktree caught up at creation | open | — |
| 2 | build | SDD ruling (procedural) carried as audit, not staged: fitKeyFiles tests kept through Tasks 1-3, removed with the code in Task 4 | observation | — |
| 3 | review | keyFileBound fell below what is sent when keyFileWhole is set above header + keyFileOutline and the size is in bytes (gap-sweep, visit-size.js:101) | fixed | commit 375094a812: the bound covers a whole file at keyFileWhole whatever the two limits; test proven red on revert |
| 4 | review | keyFileBound +40 slack had no stated derivation (lens 3g, visit-size.js:102) | fixed | commit 375094a812: KEY_FILE_FRAMING named, with the plan and task headings it covers |
| 5 | review | door.js copied plan.js's two plan-visit headings as literals (lens 3a, door.js:255) | fixed | commit 375094a812: PLAN_HEADINGS shared through visit-size, used by plan.js and door.js |
| 6 | review | OUTLINE_LINE_MAX 120 had no stated reason (lenses 3a, 3g, visit-size.js:45) | fixed | commit 375094a812: comment states it is a format constant and why |
| 7 | review | door.test.js done-when test hardcoded 12 for PLAN_FRAMING (lens 3f, door.test.js:803) | fixed | commit 375094a812: uses PLAN_FRAMING |
| 8 | review | .markdown branch of keyFileOutline had no test (lens 3f, visit-size.js:53) | fixed | commit 375094a812: test added |
| 9 | review | run-item-plan.test.js re-derives the plan key-file heading as a literal (lens 3f, run-item-plan.test.js:162) | accepted | intentional: the test pins the exact heading text the planner is sent |
| 10 | review | docs/engine-setup-measurements.md covers plugin/bin/lib/engine/** and process.json but was not updated (lens 3i, informational) | accepted | no change needed: build Common Step 6.5 assessed it — the fixed load and sandbox proof it records do not depend on the two limits.medium keys |
| 11 | review/hindsight | [skill: engine-door-marks] a door bound built from GitHub's byte size must stay an upper bound for every setting of the limits it reads; test with a multibyte fixture and limits set apart | deferred | staged/reflect-1.md (Destination: edit .claude/skills/engine-door-marks/SKILL.md) — resolves at the Review Console |
