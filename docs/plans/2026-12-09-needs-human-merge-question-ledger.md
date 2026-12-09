# Open Items — Always ask the needs-human merge question through AskUserQuestion (#6911)

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | ops | Pre-flight branch-divergence-check: origin/main was 11 commits ahead of local main at /flow Step 2.5 | fixed | Post-creation catch-up merged origin/main into the worktree branch (6e6a82fb7a → be0a8d136c); nothing left behind. |
| 2 | build | SDD ruling — plan-mandated --status AUTO on the answer log lines → KEPT-PROMPT — _shared/auto-decision-: ratify or reverse at the Review Console (staged/sdd-ruling-1.md) | deferred | staged/sdd-ruling-1.md |
| 3 | build | SDD ruling (procedural) carried as audit, not staged: fold Minors (cite merge-mode's human-turn sentence by location, define {n}, make the header control prove red) into fix round 1 — /build's deferral gate: fixed in this build rather than deferred; RED-not-captured is a reporting gap (per-fact controls stand in), statusline is pre-existing — both logged only. | observation | — |
| 4 | build | SDD ruling (procedural) carried as audit, not staged: re-review new Minor (the Leave PR open line's KEPT-PROMPT unpinned) folded into Task 2's dispatch, which extends the same test file — fixed in this build. | observation | — |
| 5 | build | SDD ruling — summary-template wording "before this summary renders" stands — wrap-up (and its ask) retu: ratify or reverse at the Review Console (staged/sdd-ruling-2.md) | deferred | staged/sdd-ruling-2.md |
| 6 | build | SDD ruling — move the Phase 4 citation out of wrap-up/SKILL.md into wrap-up/summary-template.md's heade: ratify or reverse at the Review Console (staged/sdd-ruling-3.md) | deferred | staged/sdd-ruling-3.md |
| 7 | build | SDD ruling — multi-spec owed merge is fixed in this build, not deferred — AC1 literally says "every pat: ratify or reverse at the Review Console (staged/sdd-ruling-4.md) | deferred | staged/sdd-ruling-4.md |
| 8 | build | SDD ruling — {reason} = merge-check's RATIONALE line rendered earlier in this session; when none is in : ratify or reverse at the Review Console (staged/sdd-ruling-5.md) | deferred | staged/sdd-ruling-5.md |
| 9 | build | SDD ruling — SKILL.md-vs-ask "last" contradiction resolved in the ask file's Placement wording (the rep: ratify or reverse at the Review Console (staged/sdd-ruling-6.md) | deferred | staged/sdd-ruling-6.md |
| 10 | build | SDD ruling (procedural) carried as audit, not staged: the 4 residual Minors pass /build's fix-now test (in-diff prose, one targeted fix) — one targeted fix dispatch + one scoped re-review, per build/dispatch.md's residual override. | observation | — |
| 11 | build | vacuous assert.doesNotMatch(m[0], /AskUserQuestion/) in the pointer test — Defer-reason: none; routed to the final review's fix wave (fixed in this build). | fixed | Fixed in this build: final-review fix wave 94bf9b8 (confirmed ADDRESSED by its scoped re-review). |
| 12 | build | widen the AC3.1 plain-text scan from wrap-up/+flow/ to all plugin/skills (git grep shows only the ask file's own "as prose" negation, which the regex does not match) — routed to the final fix wave. | fixed | Fixed in this build: final-review fix wave 94bf9b8 (confirmed ADDRESSED by its scoped re-review). |
| 13 | build | Follow-up idea (materiality verdict digest, Defer-reason: tangential): the ungranted-member and drain-overlap leave-open carve-outs in wrap-up/review-console.md resolve leave-open with no needs-human verdict, so needs-human-merge-ask.md's condition (c) never fires and a human merge decision may still be owed there — the final review's Declined-to-judge list; post to the digest at wrap-up. | observation | — |
| 14 | review | Multi-spec condition (c) quantifier ambiguous (needs-human-merge-ask.md:35) — 3c reproduced | fixed | fixed in 039bb6effd (review fix wave) |
| 15 | review | Plain-text guard matches only the literal "in plain text" (needs-human-merge-ask.md:36) — 3f reproduced + 3a | fixed | fixed in 039bb6effd (review fix wave) |
| 16 | review | flow summary-template.md:117 names a printed line as the Resume-to-merge outcome source, the ask file names decisions.md — 3a | fixed | fixed in 039bb6effd (review fix wave) |
| 17 | review | Exact AskUserQuestion count pin in the console Auto-resolution test (conformance test:143/145) — 3a, 3f | deferred | staged/review-1.patch |
| 18 | review | plugin/skills live scan claims an [IL-80] carve-out without saying why an absence sweep is safe (conformance test:107) — 3a | fixed | fixed in 039bb6effd (review fix wave) |
| 19 | review | No fail-closed rule for a dismissed/denied/errored/free-text answer (needs-human-merge-ask.md:26) — 3c | fixed | fixed in 039bb6effd (review fix wave) |
| 20 | review | No rule for a failed log-decision.js call on the answer paths (needs-human-merge-ask.md:27) — 3c | fixed | fixed in 039bb6effd (review fix wave) |
| 21 | review | A --dry-run or verify-exit-3 wrap-up could still ask and merge (needs-human-merge-ask.md:9) — 3e | fixed | fixed in 039bb6effd (review fix wave) |
| 22 | review | wrap-up SKILL.md Order paragraph does not name the ask (summary-template.md:8) — 3e | fixed | fixed in 039bb6effd (review fix wave) |
| 23 | review | Citation pin is presence-only (flow summary-template.md:117) — 3f | fixed | fixed in 039bb6effd (review fix wave) |
| 24 | review | Multispec citation not pinned to Shared teardown step 2 (multispec-review-console.md:190) — 3f | fixed | fixed in 039bb6effd (review fix wave) |
| 25 | review | Leave-PR-open description counted only inside the ask file (conformance test:155) — 3f | fixed | fixed in 039bb6effd (review fix wave) |
| 26 | review | New ask not registered in auto-mode-contract.md "What auto does NOT silence"; autonomy-ceiling zero-stall sentence uncarved (needs-human-merge-ask.md:18) — gap-sweep | fixed | fixed in 039bb6effd (review fix wave) |
| 27 | review | skill-graph.md:400 restates the merge-row mechanism — 3a; tiebreak can't-tell (evidence-unverified) | deferred | https://github.com/thn-inc/claude-tweaks/issues/6418#issuecomment-7563461207 |
| 28 | review/hindsight | Superseded conformance tests left beside their stronger replacements (Missing consolidation) | deferred | staged/reflect-1.md |
| 29 | review/hindsight | [skill: skill-prose-conformance-tests] scope a citation pin to its section, with a moved-sentence go-red control | deferred | staged/reflect-2.md |
| 30 | wrap-up | Reflect insights (5): contract-row shaping check, simplifier test deletion, quoted session-tmp output, fable 429, stale memory note | deferred | staged/wrap-up-reflect-insights.md |
| 31 | wrap-up | Multi-spec console journey Step 3 needs the Merge-answer exception (journeys row) | deferred | staged/wrap-up-journey-1.patch |
| 32 | wrap-up | Residue sweep: suite probe skipped (--no-suite, fact pack); suite state is the verify pass stamp and PR CI | observation | unknown → observation per residue-sweep.md |
| 33 | wrap-up | Review Console (unattended Approve-all): SDD rulings sdd-ruling-1..6 ratified (rows 2, 5-9); staged/review-1.patch (row 17) and staged/wrap-up-journey-1.patch (row 31) applied | fixed | applied in 685c26ce84 |
