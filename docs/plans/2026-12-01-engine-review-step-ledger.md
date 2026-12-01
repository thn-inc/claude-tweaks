# Open Items — Review an item and keep its findings (#6385)

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | ops | Pre-flight branch-divergence-check: local main was 4 commits behind origin/main at run start | fixed | Worktree caught up with origin/main at creation (HEAD 484b9165 = origin/main); nothing left behind |
| 2 | build | SDD ruling — Same-where dedupe covers the same pass; filing copies an already-filed same-where state: ratify or reverse at the Review Console (staged/sdd-ruling-1.md) | open | — |
| 3 | build | SDD ruling — Finding marker is a visible last line and a hit must also carry the finding text: ratify or reverse at the Review Console (staged/sdd-ruling-2.md) | open | — |
| 4 | build | SDD ruling — engine.js long header comment line left as is (additive-only edits there): ratify or reverse at the Review Console (staged/sdd-ruling-3.md) | open | — |
| 5 | build | SDD ruling (procedural) carried as audit, not staged: Step-column consistency folded into Task 5 | observation | — |
| 6 | build | SDD ruling — Two different defects at one path:line become one issue (plan-review decision): ratify or reverse at the Review Console (staged/sdd-ruling-4.md) | open | — |
| 7 | build | SDD ruling — At most 5 new filings per pass; over it holds findings-over-limit: ratify or reverse at the Review Console (staged/sdd-ruling-5.md) | open | — |
| 8 | build | SDD ruling — Issue body cuts a finding text to stay under 60000 characters: ratify or reverse at the Review Console (staged/sdd-ruling-6.md) | open | — |
| 9 | build | Engine-wide: s.say runs every line through collapse, which squeezes runs of spaces, so every step column (stepColumn, the hand-padded build/test literals) prints as one space; pre-existing, outside this diff | observation | Noticed outside the diff (pre-existing in run-item.js/item-state.js/files.js): route to the materiality digest at wrap-up |
| 10 | build/skill | engine-crash-and-signal-tests extends: a second worker step (review·read) now shares the started/closing moves; recoverRestart takes its step from cp.worker.step, and a route phase after a worker reads the passed worker's stream by cp.starts so a kill between pass and route re-routes without a new worker | observation | for /wrap-up skills curation |
