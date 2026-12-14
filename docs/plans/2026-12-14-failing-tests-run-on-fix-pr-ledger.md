# Open Items — Failing tests run on the fix pull request (#7002)

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | ops | Pre-flight branch-divergence-check: origin/main was 19 commits ahead of the local main checkout at flow start; worktree caught up on creation | observation | Post-creation catch-up merged origin/main (d0e4812 to 1f0547f); nothing further needed |
| 2 | build | The failing-base state's failing lines name no test file on real node --test output (spec and TAP print the test name only; the file is on a separate test at line or TAP location:), so base-issue.js keyFiles lists none and the fix run falls back to the whole base command; recording each failing test's file in the base run would give the issue real Key Files and the fix run its operands | open | Defer-reason: genuinely-larger — it changes the failing state's stored lines and verdict keys that Failing base detection (#7000) and Issue for a failing base (#7001) own; follow-up record proposed at wrap-up |
| 3 | build | tests/statusline.test.js originUrlFromConfig [includeIf] fails on this machine when run alone; the branch does not touch statusline code (seen in tasks 1 and 2 impact runs) | observation | Environment-specific to this machine's git config; untouched by #7002's diff; CI is the suite verdict |
