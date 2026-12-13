# Open Items — Edit left for the maintainer (#7019)

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | ops | Pre-flight: origin/main was 9 commits ahead of the main checkout's HEAD at run start; the worktree caught up with origin/main after creation (fast-forward to ff49aa7d06). | fixed | resolved at run start: the worktree fast-forwarded to origin/main (ff49aa7d06) right after creation; nothing to action post-merge |
| 2 | build | SDD ruling — no ready-gate roster row for accept.js's 'ready' removal: ratify or reverse at the Review Console (staged/sdd-ruling-1.md) | open | — |
| 3 | build | SDD ruling — final-review Important 1 (stand-in accept leaves the edit's words off GitHub and, after the window, out of eng: ratify or reverse at the Review Console (staged/sdd-ruling-2.md) | open | — |
| 4 | build | SDD ruling — final-review Minor 2 (the edit-left reply says "Carried out: /answer accept." after a stand-in or label accept: ratify or reverse at the Review Console (staged/sdd-ruling-3.md) | open | — |
| 5 | build | SDD ruling — final-review Minor 3 (a foreign claim on the reopened issue makes the release step stop the item at a setup fa: ratify or reverse at the Review Console (staged/sdd-ruling-4.md) | open | — |
| 6 | build | SDD ruling — no test for status.js's ENOENT/EISDIR exemption on the edits-left read: ratify or reverse at the Review Console (staged/sdd-ruling-5.md) | open | — |
| 7 | review | medium correctness accept.js:258 — a failed edits read at Accept became [] and a human accept dropped the edit silently | fixed | severity=medium; fixed in 4f2bd3b4ce (question waits a pass with a setup fault) |
| 8 | review | medium correctness accept.js:397 — the stand-in recorded askedEdits [] on a failed read | fixed | severity=medium; fixed in 4f2bd3b4ce (setup fault, nothing recorded) |
| 9 | review | low correctness accept.js:760 — window take-out after edit-left took ready off before the revert was known (gap sweep) | fixed | severity=low; fixed in db89ca20cf (claim first, ready kept) |
| 10 | review | medium test-quality accept.js:669 — window-change order test asserted only >= 0 | fixed | severity=medium; fixed in db89ca20cf |
| 11 | review | low accept.js:531 / status.js:200 — kept edits read per issue; newest-line rule unstated | fixed | severity=low; fixed in ab48873e0b |
| 12 | review | low accept.js:451 — askedEdits source had no comment | fixed | severity=low; fixed in 4f2bd3b4ce |
| 13 | review | low holds.js:125 / status.js:178 — copied escape chain and its inverse | fixed | severity=low; fixed in 21e3fc5dd9 |
| 14 | review | low tests accept-edit-left.test.js:393/394/321 and status.js:194 — source pins, CI-wait catch, per-issue events read | accepted | not fixed, intentional (AC6.1/AC6.2 pins; catch needed for the CI wait; events read decides the label actor, bounded by FETCH_LIMIT) |
| 15 | review | medium architecture accept.js:701 — /dispatch queue pull has no edit-left exclusion | deferred | Defer-reason: genuinely-larger (a queue-pull pass touches about 13 dispatch registration sites); staged/review-followup-1.md |
| 16 | review/hindsight | [skill: engine-crash-and-signal-tests] a checkpoint key whose empty value is a valid answer is never written from a failed read | deferred | staged/reflect-1.md (edit the project skill at the Review Console) |
| 17 | review/hindsight | claim-taking code now appears twice in accept.js (carryChange and the edit-left take-out) | accepted | accepted as-is: the two differ on purpose (a change refuses with a reply when another run holds the claim; a take-out has no refusal flow and faults), so a shared helper would hide the difference |
| 18 | wrap-up | tradeoff: an unreadable edits read now faults at accept · ask every pass until the file reads again, rather than accepting without the edit | accepted | accepted: a visible, retried fault beats a silently lost maintainer duty; the trigger is a corrupt or unreadable file in a folder only the engine writes |
| 19 | wrap-up | [route: D4] tools/run-tests.js given an empty file list runs the whole suite instead of nothing | deferred | staged/wrap-up-memory-1.md (Memory row, Review Console) |
| 20 | wrap-up | [journey] run-one-named-item-with-engine-once-6384.md — step 2 omits the edit-left refused reason and its place in the door order (staged/wrap-up-journey-1.md) | open | — |
| 21 | wrap-up | [journey] pause-resume-and-read-the-engine-6388.md — step 1 omits the yours-to-do block engine status now prints (staged/wrap-up-journey-2.md) | open | — |
| 22 | wrap-up | edit-left label had no label-bootstrap row, version bump or taxonomy row | fixed | fixed in a66f06c707 |
