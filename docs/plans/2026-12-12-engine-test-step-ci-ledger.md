# Open Items — Run the suite in CI under the engine's macOS test sandbox (#6946)

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | build | SDD ruling — mkdtemp root under /tmp so the item folder matches the engine's real length: ratify or reverse at the Review Console (staged/sdd-ruling-1.md) | open | — |
| 2 | build | SDD ruling — mkdtemp prefix /tmp/ets (22-char root) so the item folder is exactly 71: ratify or reverse at the Review Console (staged/sdd-ruling-2.md) | open | — |
| 3 | build | SDD ruling — plugin-structure exit-code finding verified addressed by the controller: ratify or reverse at the Review Console (staged/sdd-ruling-3.md) | open | — |
| 4 | ops | New CI workflow .github/workflows/engine-test-step.yml (macos-latest, every pull_request, contents: read) — review the workflow diff before merge (reason-not-auto: requires-signoff) | open | — |
| 5 | ops | Make engine-test-step a required status check on main once main is green under it (after #6988 merges) — a branch-protection setting outside the diff (reason-not-auto: requires-signoff) | open | — |
