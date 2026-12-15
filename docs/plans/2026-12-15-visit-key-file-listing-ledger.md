# Open Items — Plan and task visits list a key file too large to send by its path and size (#7195)

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | ops | Pre-flight branch-divergence-check: origin/main was 2 commits ahead of local HEAD at Step 2.5 (auto: continued). | observation | Post-creation catch-up fast-forwarded the worktree to origin/main 2ace86fced; no residual divergence. |
| 2 | build | SDD ruling (procedural) carried as audit, not staged: final fix wave residual got one targeted fix + one scoped re-review (both addressed, ce46c94bc1) | observation | — |
| 3 | build | Architecture deviation — AC1.2 byte-identity vs the Deliverable 2 brief edit: apply or decline at the Review Console (staged/build-deviation-1.md) | open | — |
| 4 | build/skill | Skill observation (engine-replay-harness): the medium route sizes a visit's key files in four places — plan.js planInput, task.js taskInput, plan-check.js taskVisitParts/sizeOfTaskFor, door.js tooLarge; #7195's record named three and plan authoring caught the fourth (plan-check), which would have re-split every listed task. A key-file sizing change plans all four. | observation | — |
