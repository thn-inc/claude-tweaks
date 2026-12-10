# Open Items — Shard the post-merge Windows regression job (#5685)

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | ops | Pre-flight: origin/main was ahead of local HEAD at Step 2.5 (d11db4c, then 1288382); merged into the worktree at catch-up | fixed | Fixed: post-creation catch-up merged origin/main (4920339) |
| 2 | ops | Step 2.8 file-overlap warning not computed (preflight-records over 996 open records exited 1) | acknowledged | Acknowledged: warning only, never a gate; claim proceeded on #5685 alone |
| 3 | build | SDD ruling — T1's test asserts on baseline.js's real run names (tests-baseline-<slug>, the isolated and: ratify or reverse at the Review Console (staged/sdd-ruling-1.md) | open | — |
| 4 | build | SDD ruling — T3 keeps `continue-on-error: true` on the file job's download step and pins it: ratify or reverse at the Review Console (staged/sdd-ruling-2.md) | open | — |
| 5 | build | SDD ruling — closeFixedIssues must skip records titled "… (not adjudicated)": ratify or reverse at the Review Console (staged/sdd-ruling-3.md) | open | — |
| 6 | build | SDD ruling — the two residual comment nits after the fix-wave re-review (file-issue.js:12 says "names n: ratify or reverse at the Review Console (staged/sdd-ruling-4.md) | open | — |
| 7 | build | Parked observation: file-issue.js grew to ~880 lines; the final review agreed no change is needed now | observation | Observation: no change needed; a shard-module split only pays off if the file keeps growing |
| 8 | ops | CI/CD change: .github/workflows/windows-regression.yml reshaped into base + 12-shard matrix + file job (reason-not-auto: requires-signoff) — branch dispatches 48654698366 and 48657593190 exercised it live; first main runs after merge are the real proof (AC6) | open | — |
