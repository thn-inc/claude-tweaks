# Open Items — 6383: Launch a sandboxed worker and count its tokens

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | ops | Step 2.5 pre-flight divergence: origin/main was 2 ahead; the post-creation catch-up merged it | acknowledged | Local main carried both commits after reconcile; worktree branch contains origin/main |
| 2 | build | SDD ruling — tally file opened 'ax', not the brief's 'wx': ratify or reverse at the Review Console (staged/sdd-ruling-1.md) | open | — |
| 3 | build | SDD ruling — a message whose model is <synthetic> is ignored by the tally: ratify or reverse at the Review Console (staged/sdd-ruling-2.md) | open | — |
| 4 | build | SDD ruling — after a failed append the next write starts with a newline so a partial line cannot glue to it: ratify or reverse at the Review Console (staged/sdd-ruling-3.md) | open | — |
| 5 | build | SDD ruling — toolchainRoots returns the bin directory only when the root above bin is a direct dot-child of a home (~/.cargo, ~/.local), else the root as the brief says: ratify or reverse at the Review Console (staged/sdd-ruling-4.md) | open | — |
| 6 | build | SDD ruling — closed read roots become the CLI's own list: ratify or reverse at the Review Console (staged/sdd-ruling-5.md) | open | — |
| 7 | build | SDD ruling — a failed write of the tally or output file ends as died/launch-error: ratify or reverse at the Review Console (staged/sdd-ruling-6.md) | open | — |
| 8 | build | SDD ruling — assertPath exported from sandbox.js although outside the Task 3 file list: ratify or reverse at the Review Console (staged/sdd-ruling-7.md) | open | — |
| 9 | build | SDD ruling — a descendant that outlives a naturally ended test command is a stated residual and an obligation on the part that commits, not killed here: ratify or reverse at the Review Console (staged/sdd-ruling-8.md) | open | — |
| 10 | build | SDD ruling — tool-edit proves Edit's create form: ratify or reverse at the Review Console (staged/sdd-ruling-9.md) | open | — |
| 11 | build | SDD ruling — a sandbox-exec failure is probed with a trivial command under the same profile first and reported as launch-error: ratify or reverse at the Review Console (staged/sdd-ruling-10.md) | open | — |
| 12 | build | SDD ruling — an abort that lands as a worker succeeds reads as interrupted and repeats the step: ratify or reverse at the Review Console (staged/sdd-ruling-11.md) | open | — |
| 13 | build/skill | headless-worker-launch covers only plugin/bin/lib/driver/; the engine launcher (plugin/bin/lib/engine/) extends it: a worker denied its git directories with sandbox denyWrite, an engine-written Seatbelt profile for a test command, programs found only outside the working copy (absolute ps and bin, filtered PATH), a directory renamed away before a recursive removal because the removal races a surviving sandboxed process, and a proof judged from disk and the command's own result. | observation | — |
