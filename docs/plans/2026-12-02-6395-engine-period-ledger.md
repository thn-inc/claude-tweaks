# Open Items — End the period and delete the v6 driver on keep

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | ops | Pre-flight branch divergence: origin/main was 6 commits ahead of local main at start; the worktree caught up at creation | fixed | Post-creation catch-up merged origin/main (7a1005b6e8 to 3b66c09f8c) before any build commit |
| 2 | build | SDD ruling — Task 7 passes `base` to `proposeFileChange` as the repository's default branch read through the engine GitHub client's existing default-branch read (claim.js's `defaultBranch`), never a literal `main`: ratify or reverse at the Review Console (staged/sdd-ruling-1.md) | open | — |
| 3 | build | SDD ruling — Task 7's AC2.1 (b) behaviour test runs `another`/`stop` with no earlier `keep`, so the replace-keep path (4a) is pinned by its own tests, not (b): ratify or reverse at the Review Console (staged/sdd-ruling-2.md) | open | — |
| 4 | build | SDD ruling — the old check's expected line becomes `PR {owner/name}#{n}: auto-merge\|needs-human: ratify or reverse at the Review Console (staged/sdd-ruling-3.md) | open | — |
| 5 | build | SDD ruling — the loop settles the old check after 3 failures (a throw or a `launch` outcome), not 1, and prints the attempt count; `allowance` never settles: ratify or reverse at the Review Console (staged/sdd-ruling-4.md) | open | — |
| 6 | build | SDD ruling — the phase-1 PR body neutralizes only its free text and appends the `Fixes #{record}` line afterwards (pr-body.js's pattern), reversing my earlier `targets: [record]` instruction: ratify or reverse at the Review Console (staged/sdd-ruling-5.md) | open | — |
| 7 | build | SDD ruling — engine-small excludes singleton groups only, as driver-lane does (g.length === 1): ratify or reverse at the Review Console (staged/sdd-ruling-6.md) | open | — |
| 8 | build | SDD ruling — SKILL.md:179's skip list gains engine-small (about +14 B, inside the rail) beyond the brief's one-clause limit: ratify or reverse at the Review Console (staged/sdd-ruling-7.md) | open | — |
| 9 | build | SDD ruling — AC6.1 diffs merge-check.md and merge-verdict.js from the merge base with origin/main, not origin/main itself: ratify or reverse at the Review Console (staged/sdd-ruling-8.md) | open | — |
| 10 | build | SDD ruling — AC5.1's previous release is the newest reachable v* tag whose plugin/bin/lib/policy-schema.js does not name engine-takes-small, not simply the newest tag: ratify or reverse at the Review Console (staged/sdd-ruling-9.md) | open | — |
| 11 | build | SDD ruling — keep or another after stop withdraws stop's open engine-off pull requests (read back by branch), as replaceKeep withdraws a keep; a stop change already merged stands, and the AC3 gate: ratify or reverse at the Review Console (staged/sdd-ruling-10.md) | open | — |
| 12 | build | SDD ruling (procedural) carried as audit, not staged: every deferred minor (T2-c, T3-a, T4-a, T5-a, T5-b, T5-c) is fixed in the final wave, not deferred | observation | — |
| 13 | build | SDD ruling (procedural) carried as audit, not staged: the residuals get build's one targeted fix dispatch plus one scoped re-review | observation | — |
