# Open Items — The stand-in Clean accepts (#6813)

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | ops | Pre-flight branch-divergence-check: origin/main was 33 commits ahead of the local main checkout; the worktree caught up by merging origin/main. | observation | Caught up at worktree creation; no action needed. |
| 2 | build | SDD ruling — keep the spec's Decided-by sentence ("a reader that meets a by it does not know shows the : ratify or reverse at the Review Console (staged/sdd-ruling-1.md) | open | — |
| 3 | build | SDD ruling — Task 6 notice helper (noticeOnSettings) stays in accept.js, not stand-in.js as the plan's : ratify or reverse at the Review Console (staged/sdd-ruling-2.md) | open | — |
| 4 | build | SDD ruling — Task 6 double scrub in s.say(s.scrub(...)) kept: ratify or reverse at the Review Console (staged/sdd-ruling-3.md) | open | — |
| 5 | build | SDD ruling — resumedNotice's answer !== false guard stays though no test discriminates it: ratify or reverse at the Review Console (staged/sdd-ruling-4.md) | open | — |
| 6 | build | SDD ruling — Task 7 minors kept: ratify or reverse at the Review Console (staged/sdd-ruling-5.md) | open | — |
| 7 | build | SDD ruling — Task 8 minors kept: ratify or reverse at the Review Console (staged/sdd-ruling-6.md) | open | — |
| 8 | build | SDD ruling — final-review Minor 3 (error text names the settings when usedToday throws) kept: ratify or reverse at the Review Console (staged/sdd-ruling-7.md) | open | — |
| 9 | build | SDD ruling — final-review Minor 4 (a decision at 23:59 resumed after midnight lands its event next day : ratify or reverse at the Review Console (staged/sdd-ruling-8.md) | open | — |
| 10 | build | SDD ruling — final-review Important 1 fixed by clearing standIn where take-out resets verdict (keeps AC: ratify or reverse at the Review Console (staged/sdd-ruling-9.md) | open | — |
| 11 | build | SDD ruling — Task 4 review: Critical carried to Task 5 (fixed there); usedToday throw reported as error: ratify or reverse at the Review Console (staged/sdd-ruling-10.md) | open | — |
| 12 | build/skill | engine-crash-and-signal-tests could add: a count read from both events.jsonl and checkpoints must skip a checkpoint whose pending event is already appended (kill after the append, before pending is cleared), or it double-counts | observation | For /wrap-up's Skills curation row. |
| 13 | review | 3a accept.js:260 — decideStandIn turns a gather throw into needs-reading silently (no s.say) | fixed | Fixed in the review fix wave, 0b6c936f55 |
| 14 | review | 3f accept-stand-in.test.js:283/276 — AC7 stub keyed on a private helper name via the stack; the "throw on the first read" case named but missing | fixed | Fixed in the review fix wave, 0b6c936f55 |
| 15 | review | 3f stand-in.test.js:83 — AC2 fixture comment says item 12 counts through its event, but no event for item 12 exists | fixed | Fixed in the review fix wave, 34ce948d44 |
| 16 | review | 3g accept.js:477/243, take-out.js:128 — past \|\| null, the standInRule test seam and askAgain standIn: null carry no explaining comment | fixed | Fixed in the review fix wave, 0b6c936f55, 34ce948d44 |
| 17 | review | 3a shapes.js:272 / stand-in.js:24 — WHY is not tied to STAND_IN_REASONS by any test | fixed | Fixed in the review fix wave, 34ce948d44 |
| 18 | review | 3a/3f accept.js:262 — a usedToday failure is recorded as unreadable settings with no s.say, and the catch has no test | fixed | Fixed in the review fix wave, 0b6c936f55 |
| 19 | review | 3f stand-in.js:52 — usedToday's other-repository checkpoint filter is never exercised by a test | fixed | Fixed in the review fix wave, 34ce948d44 |
| 20 | review | gap-sweep accept.js:363 / run-item.js:898 — a pass ending accepted leaves the setup wait open until the window closes | fixed | Fixed in the review fix wave, 66be279a61, 0b6c936f55 |
| 21 | review | 3f accept-stand-in.test.js:637 — /notice/ matches any line, not the notice-failure message | fixed | Fixed in the review fix wave, 0b6c936f55 |
| 22 | review | 3f accept-stand-in.test.js:187 — the kill-after-append test never kills or resumes | fixed | Fixed in the review fix wave, 0b6c936f55 |
| 23 | review | gap-sweep accept.js:191 — an unreadable findings.json or events.jsonl prints facts nobody read in the posted question | fixed | Fixed in the review fix wave, 0b6c936f55 |
| 24 | review | gap-sweep docs/engine-files.md:107 — held.notice fields undocumented and placed on the wrong event | fixed | Fixed in the review fix wave, 34ce948d44 |
| 25 | review | 3a/3e report.js:347 — STAND_IN_TITLES spelled in report.js and settings.js | accepted | Don't fix: intentional — two private maps rendering different forms (quoted in the rule paragraph, unquoted in the report heading); the deputy is not a decided.by value yet, so the report needs no title for it until #6815 adds one. |
| 26 | review | 3b accept.js:361 — a recorded standIn decision is reused on resume without re-reading the switch | accepted | Don't fix: intentional and documented (a recorded decision never decides again, AC4); the window is a kill between put and the comment, and the decision was valid when recorded. |
| 27 | review | 3d stand-in.js:47/56, accept.js:263/365, 3e accept.js:237 — usedToday, readSettings and gather re-read local files per Accept question | accepted | Don't fix: not a defect — local reads once per item at Accept; a cache would risk acting on stale settings. |
| 28 | review | 3e accept.js:456 — carryVerdict carries caller-specific patch and event options | accepted | Don't fix: intentional — only the stand-in passes them, the reject branch's lastAnswer drop is deliberate and commented. |
| 29 | review | 3e accept.js:239 — the stand-in decision flow could move into its own module | accepted | Don't fix: a module-depth judgment for /claude-tweaks:deepen, not a defect; the seam comment is fixed under F4. |
| 30 | review | 3f report-stand-in.test.js:87 — the unknown-by case rewrites the figures shape | accepted | Don't fix: intentional and commented — readEvents rejects an unknown by, so editing figures is the only way to reach render with one. |
| 31 | review | 3f accept-stand-in.test.js:475 — r.end accepts merged or at-accept | accepted | Don't fix: the following assertions pin the path (exactly one new held marked needs-reading). |
| 32 | review | re-review accept.js:223/374 — after a one-off mark read failure the posted question says "The usual answer: accept." beside "it needs reading" | fixed | Fixed in 6af338aaef; question.why pinned in 1fa4ff3133 after its scoped re-review |
| 33 | review/hindsight | Structural debt: the stand-in decision flow (~130 lines) sits in accept.js shaped for one stand-in; the deputy (#6815) decides whether it generalizes (staged/reflect-1.md) | deferred | Staged for the Review Console: staged/reflect-1.md |
| 34 | review/hindsight | [skill: engine-crash-and-signal-tests] a step that returns a new end value must be checked against run-item.js's setup-wait end list (endWaits on held/merged/stopped/accepted): the stand-in's accepted end left a setup wait open until the gap sweep caught it | observation | For /wrap-up's Skills curation row. |
| 35 | wrap-up | Near-miss: no test classifies every end value the step machine returns against run-item.js's setup-wait end list (CAUSAL: systemic — the wait contract is split across accept.js end values and run-item.js's list); the gap sweep caught the accepted end | accepted | Digested (tangential, rule=policy-reason): https://github.com/thn-inc/claude-tweaks/issues/6418#issuecomment-7516559130 |
| 36 | wrap-up | Residue sweep: the suite probe did not run (skipped via --no-suite in the fact pack); the suite state comes from the verify stamp — PR CI test.yml green on 06e0e946bf (43407 pass, 0 fail) | observation | Residue probe skipped by design; suite verified by PR CI. |
