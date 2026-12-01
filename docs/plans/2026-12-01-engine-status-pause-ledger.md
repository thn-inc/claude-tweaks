# Open Items — Show the engine's status and pause or stop it (#6388)

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | ops | Pre-flight branch-divergence check: origin/main was 4 commits ahead of local HEAD at Step 2.5; the main checkout was fast-forwarded by reconcile before the worktree was cut and post-creation catch-up was a no-op | observation | Informational — worktree cut from origin/main tip 484b9165; no divergence remains |
| 2 | build | Task 2 parked: a pause landing during the engine once minute sleep (waiting for room) is seen only after the sleep | observation | Observation: nothing moves in that window and the brief asks no more; final review agreed |
| 3 | build | Task 4 parked: each stop also gets releaseClaim's own agent-claim-release marker comment beside the closing comment (two comments per stop) | observation | Observation: existing v6 claim-protocol behaviour; the brief requires the closing comment once; final review agreed |
| 4 | build | Task 4 parked: a paused engine leaves a half-done end half done | observation | Observation: storyboard 13 "a paused engine moves nothing" and the spec Planning Decisions; the end finishes on resume; final review agreed |
| 5 | build | SDD ruling — Self-pause comment retry lives in the paused start (pausedAtStart): ratify or reverse at the Review Console (staged/sdd-ruling-1.md) | open | — |
| 6 | build | SDD ruling — VERBS one-line table reshaped into a multi-line table: ratify or reverse at the Review Console (staged/sdd-ruling-2.md) | open | — |
| 7 | build | SDD ruling — pause --now escalates an existing maintainer pause in place: ratify or reverse at the Review Console (staged/sdd-ruling-3.md) | open | — |
| 8 | build | SDD ruling — A claim blob that does not parse is listed by engine status, exit 1: ratify or reverse at the Review Console (staged/sdd-ruling-4.md) | open | — |
| 9 | build | SDD ruling — engine check #N maps each admit wait reason to its own verdict line: ratify or reverse at the Review Console (staged/sdd-ruling-5.md) | open | — |
| 10 | build | Final-fix re-review parked: in the self-pause marker put-back EEXIST case a renamed .comment-posting.stale-{hex} copy stays in the engine folder unswept | observation | Observation: harmless clutter (no reader matches it; one small file per three-way start race needing a stale marker); Ruling: left as is — further fix rounds past the authorized one cost more than this buys |
| 11 | build | Final-fix re-review parked: in that same three-way race two starts can both read commented:false and both post the self-pause comment | observation | Observation: the window predates the fix (base 618cb5c had it), needs a stale marker plus three simultaneous paused starts; Ruling: accepted — AC4 holds on every non-racing path; revisit only if a duplicate pause comment is ever seen |
| 12 | review/hindsight | Missing consolidation: the boot-id-or-null read was written twice in engine.js's new pause/resume and status verbs | fixed | bootOrNull helper in f3c79f8df; engine suites 972/972 |
