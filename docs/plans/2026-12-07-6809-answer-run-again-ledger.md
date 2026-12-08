# Open Items — The answer Run again (#6809)

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | ops | Pre-flight branch-divergence-check: origin/main was 25 commits ahead of local HEAD | fixed | Post-creation catch-up merged origin/main into the worktree branch (37fce1792c) before any build commit |
| 2 | build | SDD ruling (procedural) carried as audit, not staged: #6806's pickupOf / s.deps.behind are not on main (grep finds no pickupOf) | observation | — |
| 3 | build | SDD ruling (procedural) carried as audit, not staged: plan line numbers for test files predate #6808 | observation | — |
| 4 | build | SDD ruling (procedural) carried as audit, not staged: Task 1 review minors folded into Task 2's dispatch (explicit merge branch + refuse an unknown word in carry; n | observation | — |
| 5 | build | SDD ruling — unknown-word refusal text "a held question does not carry out {word}" kept: ratify or reverse at the Review Console (staged/sdd-ruling-1.md) | open | — |
| 6 | build | SDD ruling (procedural) carried as audit, not staged: Task 2 review minors 1 (AC12.1 exact push count + cp.commit === remote), 3 (s.scrub on the unknown-word say li | observation | — |
| 7 | build | SDD ruling (procedural) carried as audit, not staged: Task 3 review minors (AC17.2/AC17.3 give the seen run the higher id so dropping the filter goes red; drop the | observation | — |
| 8 | build | SDD ruling — CI run-again tests live in the new tests/bin-lib/engine/merge-run-again.test.js, not merge.test.js: ratify or reverse at the Review Console (staged/sdd-ruling-2.md) | open | — |
| 9 | build | SDD ruling — the copied harness in merge-run-again.test.js stays: ratify or reverse at the Review Console (staged/sdd-ruling-3.md) | fixed | Review Step 3 (3a/3f copied harness, tiebreak-confirmed low) reversed the ruling: the shared helpers moved into tests/bin-lib/engine/merge-harness.js (2f78228) and trunkCommit comes from run-item-harness.js (6660a76) |
| 10 | build | SDD ruling (procedural) carried as audit, not staged: Task 4 review minors 1 (factsStep applies the ciSeen filter; AC17.2 runs through to clean-up again), 2 (AC14 a | observation | — |
| 11 | build | SDD ruling — Important 1 (an older engine rejects a checkpoint whose question.offers holds run-again as CHECKPOINT_INVALID,: ratify or reverse at the Review Console (staged/sdd-ruling-4.md) | open | — |
| 12 | build | SDD ruling — Minor 1 (a conflict at CI closes the PR and the refusal reply does not say so): ratify or reverse at the Review Console (staged/sdd-ruling-5.md) | fixed | Review Step 3 (3a, tiebreak-confirmed medium) reversed the ruling: at CI the pull request is closed only just before the push, so a conflict refusal leaves it open (6660a76; AC11.5 now asserts open and no close call) |
| 13 | build | SDD ruling — Minor 2 (third-trip-back HOLDS row lists UNMERGED): ratify or reverse at the Review Console (staged/sdd-ruling-6.md) | open | — |
| 14 | build | Task 5 review minor: the AC17.2 test discarded go(w)'s result | fixed | Fixed in e3d948db99: the test captures the result and asserts it is neither faulted nor held |
| 15 | build | Build deviation — the spec's downgrade claim is wrong: apply or decline at the Review Console (staged/build-deviation-1.md) | open | — |
| 16 | build/skill | engine-crash-and-signal-tests: a decided event written in the same move as the patch that clears held must read that patch (behindOf(s, patch)), since the on-disk checkpoint still shows the hold — an enrichment worth documenting beside the move rule | observation | Skill observation for /wrap-up's Skills curation |
| 17 | review/hindsight | Hindsight (approach): the re-plan kept the KNOWS entry out of scope after #6807 merged; no step re-resolves "the part built second" duties against merged siblings | deferred | staged/reflect-1.md (Destination: record) — the KNOWS entry itself was fixed in review (f5cf3b0) |
