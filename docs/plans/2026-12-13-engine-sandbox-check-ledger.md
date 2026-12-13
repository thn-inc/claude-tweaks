# Open Items — Engine sandbox check in claude-tweaks (#7004)

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | ops | Pre-flight divergence: origin/main was 8 commits ahead of local main at run start; worktree caught up by the post-creation merge | observation | Caught up at worktree creation (bda7a7ca5b) |
| 2 | ops | Make `engine sandbox (macOS)` a required check in main's branch rules when merging this PR (reason-not-auto: requires-signoff) | acknowledged | Acknowledged (autonomy unattended) — staged as one record proposal staged/ops-ack-7004.md |
| 3 | ops | Maintainer reads the changes to tests/sandbox-refused-suites.txt and tests/loopback-suites.txt at the merge (reason-not-auto: requires-signoff) | acknowledged | Acknowledged (autonomy unattended) — staged as one record proposal staged/ops-ack-7004.md |
| 4 | build | SDD ruling — Pre-flight: the workflow header names "the shape test" without its .test.js path (AC2 forbids the token on every workflow line): ratify or reverse at the Review Console (staged/sdd-ruling-1.md) | open | — |
| 5 | build | SDD ruling — Task 1: the --last-green lookup skips pull_request runs (--limit 20 --json databaseId,event) instead of the spec literal --limit 1: ratify or reverse at the Review Console (staged/sdd-ruling-2.md) | open | — |
| 6 | build | SDD ruling (procedural) carried as audit, not staged: Task 1: the four Minor findings were fixed in fix round 1, not deferred | observation | — |
| 7 | build | SDD ruling — Task 2: journey Origin lines name "the CI wrapper tool under tools/" rather than its file name: ratify or reverse at the Review Console (staged/sdd-ruling-4.md) | open | — |
| 8 | build | SDD ruling (procedural) carried as audit, not staged: Task 2: the journey step 3 sentence fix folded into Task 3 dispatch | observation | — |
| 9 | build | SDD ruling (procedural) carried as audit, not staged: Controller: Tasks 2-3 not pushed until the first CI run of the changed workflow completes | observation | — |
| 10 | build | SDD ruling (procedural) carried as audit, not staged: Controller: final whole-branch review ran over Tasks 1-3 while Task 4 waits on CI; Task 4 edits get their own scoped review | observation | — |
| 11 | ops | CI/CD pipeline change: .github/workflows/engine-test-step.yml (triggers, permissions actions: read, concurrency, job renamed engine sandbox (macOS), release lookup and upload) — surface the diff for the maintainer's review at merge (reason-not-auto: requires-signoff) | acknowledged | Acknowledged (autonomy unattended) — staged as one record proposal staged/ops-ack-7004.md |
