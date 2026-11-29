# Open Items — Fix the engine's file shapes as tested examples (#6382)

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | ops | Pre-flight branch divergence: origin/main was 1 commit ahead of local main at Step 2.5; the worktree caught up by fast-forward at creation. | fixed | Post-creation catch-up merged origin/main (6e8dcfeec3) before any build commit. |
| 2 | build | SDD ruling — validateWeights checks only sonnet and opus; other keys pass: ratify or reverse at the Review Console (staged/sdd-ruling-1.md) | open | — |
| 3 | build | SDD ruling — a finished event for an unknown step passes; worker block still checked: ratify or reverse at the Review Console (staged/sdd-ruling-2.md) | open | — |
| 4 | build/skill | [skill: NEW - versioned-contract-release-fixture] A shared file shape other repositories copy is guarded by a frozen per-release fixture of byte-copied examples plus literal snapshots (required lists only shrink, value sets only grow, field types never change), not by tests over the live examples alone — #6382's final review showed live-example tests stay green through a coordinated breaking rename. | open | — |
