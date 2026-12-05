# Open Items — Cut the GitHub API calls each session makes (#6658)

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | ops | Pre-flight divergence: origin/main was 3 commits ahead of local HEAD at Step 2.5 (reason-not-auto: requires-judgment) | fixed | Worktree post-creation catch-up fast-forwarded the branch to origin/main c7bb080 before any build commit |
| 2 | build | StatusContext EXPECTED/startedAt not live-captured | deferred | Defer-reason: needs-verification — whether the GraphQL rollup lists expected-but-unposted required statuses that REST omits; branch protection still blocks the merge itself |
| 3 | build | SDD ruling — pr-checks.js holds one conditional getter per invocation, created in T4 and reused by T5's readers: ratify or reverse at the Review Console (staged/sdd-ruling-1.md) | open | — |
| 4 | build | SDD ruling — the -i error-stdout fix goes in conditional-get.js (rethrow non-304 errors with body-only stdout), not per caller: ratify or reverse at the Review Console (staged/sdd-ruling-2.md) | open | — |
| 5 | build | SDD ruling — >100 check runs/statuses: ratify or reverse at the Review Console (staged/sdd-ruling-3.md) | open | — |
| 6 | build | SDD ruling — duplicate head-runs read in ready-run.js:222 vs pr-state (different cache keys): ratify or reverse at the Review Console (staged/sdd-ruling-4.md) | open | — |
| 7 | build | SDD ruling — Task 5 readers gain an optional validated `repo` (owner/name) param for the driver, whose cwd is not the record repo: ratify or reverse at the Review Console (staged/sdd-ruling-5.md) | open | — |
| 8 | build | SDD ruling — host-qualified ctx.repo: ratify or reverse at the Review Console (staged/sdd-ruling-6.md) | open | — |
| 9 | build | SDD ruling — bare ctx.repo host exposure: ratify or reverse at the Review Console (staged/sdd-ruling-7.md) | open | — |
| 10 | build | SDD ruling — cwd-form identity reads keep gh's base-repo semantics; entries carry form cwd\|explicit, a cwd read hits only cwd-confirmed entries, an explicit read hits either: ratify or reverse at the Review Console (staged/sdd-ruling-8.md) | open | — |
| 11 | build | SDD ruling — a <24 h identity hit may stand in for a usable gh in the forge probe (plan-mandated, AC2.1): ratify or reverse at the Review Console (staged/sdd-ruling-9.md) | open | — |
| 12 | build | SDD ruling — no per-site cache-hit test for the four CLIs: ratify or reverse at the Review Console (staged/sdd-ruling-10.md) | open | — |
| 13 | build | SDD ruling — merge-verification.test.js:557-560 live CLI smoke stays live (deliberate drift smoke; this build did not add its call): ratify or reverse at the Review Console (staged/sdd-ruling-11.md) | open | — |
| 14 | build | SDD ruling — stale-visibility framing was inverted in the plan (Review Focus 5) and code comments: a stale PRIVATE widens exposure (LINKED_PRIVATE), not a stale public: ratify or reverse at the Review Console (staged/sdd-ruling-12.md) | open | — |
| 15 | build | SDD ruling — forge-detection.md row 3 carry dropped: ratify or reverse at the Review Console (staged/sdd-ruling-13.md) | open | — |
| 16 | build | SDD ruling — express-lane keeps its unconditional fresh gh issue view (step 2 restored byte-for-byte): ratify or reverse at the Review Console (staged/sdd-ruling-14.md) | open | — |
| 17 | build | SDD ruling — I3 agent-run merge-gate watch loop (pr-first-merge.md Step 2.5: gh pr checks + gh run list every 30 s ≤15 min): ratify or reverse at the Review Console (staged/sdd-ruling-15.md) | open | — |
| 18 | build | SDD ruling — closed with no record: ratify or reverse at the Review Console (staged/sdd-ruling-16.md) | open | — |
| 19 | build | SDD ruling (procedural) carried as audit, not staged: update from main by merge commit, never rebase | observation | — |
