# Open Items — Container lifecycle on a Mac (#6646)

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | ops | Pre-flight: origin/main was 18 commits ahead of the local main checkout when the run started | observation | The worktree was fast-forwarded to origin/main 2dad666bbe before any work; the main checkout itself stays behind because it is dirty (an untracked standalone run directory that is the maintainer's to approve or clear) |
| 2 | ops | Pre-flight: the file-overlap warning against other open records could not be computed (GitHub GraphQL resource limit on a queue of 987 open records) | observation | No overlap check ran for this run; the open pull requests touching tools/test-container are checked by hand before the merge |
| 3 | build | SDD ruling — mountSpec lives in tools/test-container/image.js only: ratify or reverse at the Review Console (staged/sdd-ruling-1.md) | open | — |
| 4 | build | SDD ruling — on passes its abort signal to the proof, which stops the Docker client: ratify or reverse at the Review Console (staged/sdd-ruling-2.md) | open | — |
| 5 | build | SDD ruling — the fake Docker world records every verb; tests filter: ratify or reverse at the Review Console (staged/sdd-ruling-3.md) | open | — |
| 6 | build | SDD ruling — writeState removes its temporary file when the rename fails: ratify or reverse at the Review Console (staged/sdd-ruling-4.md) | open | — |
| 7 | build | SDD ruling — set-up with Docker not answering returns docker-down and writes nothing: ratify or reverse at the Review Console (staged/sdd-ruling-5.md) | open | — |
| 8 | build | SDD ruling — stop-signal handlers are off while on waits for a suite slot: ratify or reverse at the Review Console (staged/sdd-ruling-6.md) | open | — |
| 9 | build | SDD ruling — on keeps its guard for an unexpected set-up result: ratify or reverse at the Review Console (staged/sdd-ruling-7.md) | open | — |
| 10 | build | SDD ruling — off exits 0 after a failed container or image removal: ratify or reverse at the Review Console (staged/sdd-ruling-8.md) | open | — |
| 11 | build | SDD ruling — off writes routing off before it waits for the runs inside: ratify or reverse at the Review Console (staged/sdd-ruling-9.md) | open | — |
| 12 | build | SDD ruling — withSetupLock takes an optional abort signal: ratify or reverse at the Review Console (staged/sdd-ruling-10.md) | open | — |
| 13 | build | SDD ruling — owner check by substring and the <none> image skip stay as written: ratify or reverse at the Review Console (staged/sdd-ruling-11.md) | open | — |
| 14 | build | SDD ruling — a nothing-to-do set-up run still writes state.json (last run time): ratify or reverse at the Review Console (staged/sdd-ruling-12.md) | open | — |
| 15 | build | SDD ruling (procedural) carried as audit, not staged: residual test gaps got one targeted fix dispatch and re-review | observation | — |
| 16 | build | Not probed by the build: that Docker Desktop restarts an `unless-stopped` container after its own restart (the spec's ASSUMPTION; acceptance criterion 11's restart clause), and `on` and `off` from a real terminal (criterion 11's first and last clauses; both commands refuse without a terminal). All three are the maintainer's checks, listed in the pull request's Try it; the plan waives them as AC11.1, AC11.3 and AC11.4. The other clause of criterion 11 (`docker inspect ct-tests`) was checked on real Docker through `setup`. | observation | — |
