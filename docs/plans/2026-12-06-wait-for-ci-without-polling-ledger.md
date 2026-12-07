# Open Items — Wait for CI without polling (#6729)

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | ops | Pre-flight branch-divergence-check: origin/main was 15 commits ahead of local main at run start; the worktree caught up via Post-creation catch-up. | fixed | Fixed: worktree merged origin/main (fd58e2c to 3aceb36) before any build commit. |
| 2 | build | Pre-existing failure outside this diff: tests/statusline.test.js originUrlFromConfig [includeIf] case fails on origin/main 3aceb36 too (reproduced in a detached scratch worktree) | observation | Observation: not caused by this build; outside-diff notice for the digest at wrap-up. |
| 3 | build | SDD ruling (procedural) carried as audit, not staged: C1 | observation | — |
| 4 | build | SDD ruling — C2: ratify or reverse at the Review Console (staged/sdd-ruling-1.md) | open | — |
| 5 | build | SDD ruling — C3: ratify or reverse at the Review Console (staged/sdd-ruling-2.md) | open | — |
| 6 | build | SDD ruling — C4: ratify or reverse at the Review Console (staged/sdd-ruling-3.md) | open | — |
| 7 | build | SDD ruling — C5: ratify or reverse at the Review Console (staged/sdd-ruling-4.md) | open | — |
| 8 | build | SDD ruling — C6: ratify or reverse at the Review Console (staged/sdd-ruling-5.md) | open | — |
| 9 | build | SDD ruling (procedural) carried as audit, not staged: C7 | observation | — |
| 10 | build | SDD ruling — C8: ratify or reverse at the Review Console (staged/sdd-ruling-6.md) | open | — |
| 11 | build | SDD ruling — C9: ratify or reverse at the Review Console (staged/sdd-ruling-7.md) | open | — |
| 12 | build | SDD ruling — C10: ratify or reverse at the Review Console (staged/sdd-ruling-8.md) | open | — |
| 13 | build | SDD ruling — the engine scoring stamp (plugin/engine/scored.json, red scored-stamp.test.js after Task 11 changed docs/hooks: ratify or reverse at the Review Console (staged/sdd-ruling-9.md) | open | — |
| 14 | build | SDD ruling — Final-review Minor 3: ratify or reverse at the Review Console (staged/sdd-ruling-10.md) | open | — |
| 15 | build | SDD ruling — Final-review Critical 1: ratify or reverse at the Review Console (staged/sdd-ruling-11.md) | open | — |
| 16 | build | SDD ruling — residual "ci --run never closes its window done" (re-review out-of-scope observation) is parked: ratify or reverse at the Review Console (staged/sdd-ruling-12.md) | open | — |
| 17 | build | SDD ruling (procedural) carried as audit, not staged: residuals gh-read-gate.js:9 wrap, the journey's step 3 missing --until-deadline, and docs/hooks.md naming only | observation | — |
| 18 | build | SDD ruling — residual cosmetic: ratify or reverse at the Review Console (staged/sdd-ruling-13.md) | open | — |
| 19 | build/skill | pre-tool-use-gate-exemptions: extends — gh-read-gate's hint is the first gate to take the anti-pattern row's second remedy (withGuardRewrite merges a context-only hookSpecificOutput with the guard rewrite, tested on both fields); worth a worked example | observation | Observation: for wrap-up's Skills curation row. |
| 20 | build/skill | engine-replay-harness: extends — a plan whose Key Files include docs/hooks.md must budget the replay scoring run up front (its conventions hash chain into docs/workers/hooks.md turned scored-stamp red mid-build in Task 11) | observation | Observation: for wrap-up's Skills curation row. |
| 21 | build/skill | [route: D4] a child claude process started from a Code Mode session inherits CLAUDE_CODE_EXPERIMENTAL_CODE_MODE and CLAUDE_CODE_CHILD_SESSION (no run_in_background, no transcript); strip them (env -u) for any probe or replay run that must behave like a normal session | observation | Observation: memory candidate for wrap-up. |
| 22 | review | Review (gap-sweep, tiebreak medium): release/execute.md:322 recovery line omits --repo {owner}/{repo} (the file's line-224 rule) and is not pasteable outside a session — spec-mandated wait-for.js form vs the file's own rule needs a decision | deferred | Defer-reason: needs-human-decision — staged as a record proposal at staged/review-followup-1.md for the Review Console to file |
| 23 | review | Review (gap-sweep, tiebreak medium): the ready-run GraphQL read per poll in draft-gated repos and the per-poll commits/{sha} read remain after requirementFirst | accepted | Digested (needs-human-decision, rule=run-cap): https://github.com/thn-inc/claude-tweaks/issues/6418#issuecomment-7471740072 |
| 24 | review | Review (3e, tiebreak can't-tell): wait-for/index.js imports REFUSED_CODE from gh-cache/conditional-get | accepted | Digested (tiebreak-cant-tell): https://github.com/thn-inc/claude-tweaks/issues/6418#issuecomment-7471740072 |
| 25 | review | Review (3f, tiebreak low, drop): gh-read-gate.test.js:748 getuid mock depends on call order inside checks-count.js | accepted | Don't fix: the call-order mock deliberately simulates a file swapped between the read-side and write-side owner checks; a refactor that changed the order fails loudly (tiebreak recommendation: drop) |
| 26 | review | Review (3a, refuted by tiebreak): subagent-dispatch-core.md rewrite dropped the release/execute.md poll pointer | accepted | Refuted by the tiebreak: the pointer (release/execute.md's re-render poll, 20 s, 15 attempts) is still at line 131 |
| 27 | review | Review (Convention, low): plugin/bin/lib/hooks/checks-count.js:27 — checks-count.js copied marker.js's foreignOwner and safe-read sequence (3a pair, 3e x2; tiebreak confirmed) | fixed | Fixed in b384b56488 (review fix wave) |
| 28 | review | Review (Architecture, low): plugin/bin/lib/hooks/checks-count.js:16 — hooks/ depended on wait-for/marker for SESSION_ID_RE; helpers now in lib/session-file/ | fixed | Fixed in b384b56488 (review fix wave) |
| 29 | review | Review (Security, low): plugin/bin/lib/hooks/gh-read-gate.js:359 — the hint's text regex was quadratic on long commands; replaced with a linear check | fixed | Fixed in b384b56488 (review fix wave) |
| 30 | review | Review (Correctness, medium): plugin/bin/lib/hooks/gh-read-gate.js:289 — the wait line dropped a -R/--repo/GH_REPO repository; such commands are now left alone | fixed | Fixed in b384b56488 (review fix wave) |
| 31 | review | Review (Correctness, low): plugin/bin/lib/hooks/gh-read-gate.js:307 — the hint counted two reads of one PR in one command (merge-gate loop); now once per command | fixed | Fixed in b384b56488 (review fix wave) |
| 32 | review | Review (Correctness, medium): plugin/bin/lib/wait-for/index.js:282 — the no-checks clock was anchored to the window's first read; now per head, restarted on a new head | fixed | Fixed in b384b56488 (review fix wave) |
| 33 | review | Review (Ownability, low): plugin/bin/lib/wait-for/index.js:274 — first-read record persisted with no reason; comment added | fixed | Fixed in b384b56488 (review fix wave) |
| 34 | review | Review (Ownability, low): plugin/bin/lib/wait-for/index.js:399 — stuck threshold off-by-one unexplained; comment added | fixed | Fixed in b384b56488 (review fix wave) |
| 35 | review | Review (Ownability, low): plugin/bin/lib/wait-for/index.js:38 — targets-seam contract omitted end and nextMs; comment updated | fixed | Fixed in b384b56488 (review fix wave) |
| 36 | review | Review (Docs, low): plugin/bin/lib/wait-for/index.js:81 — USAGE claimed --until-deadline measured safe in a Task-dispatched subagent; reworded to the measured seats | fixed | Fixed in b384b56488 (review fix wave) |
| 37 | review | Review (Test quality, low): tests/bin-lib/wait-for/cli.test.js:466 — test name described the old 30 s cadence; renamed | fixed | Fixed in b384b56488 (review fix wave) |
| 38 | review | Review (Architecture, medium): plugin/bin/lib/pr-checks/source.js:33 — answerSource re-spelled pr-state.js's URL grammar (contested 3g/3e, tiebreak medium); reads now carry a kind tag | fixed | Fixed in b384b56488 (review fix wave) |
| 39 | review | Review (Convention, info): plugin/bin/pr-checks.js:225 — isRefusal duplicated ready-run.js's helper; now exported once | fixed | Fixed in b384b56488 (review fix wave) |
| 40 | review | Review (Performance, medium): plugin/bin/lib/wait-for/ci-endings.js:12 — the ready-run GraphQL read ran on every 10 s poll; skipped when nothing waits on a ready run (remainder digested) | fixed | Fixed in b384b56488 (review fix wave) |
| 41 | review | Review (Ownability, low): plugin/bin/lib/wait-for/index.js:286 — ci --pr's done close was not in Build Deviations; recorded in the spec | fixed | Fixed in b384b56488 (review fix wave) |
| 42 | review/hindsight | Hindsight (convention): the review fix made the hint's text test linear but pinned no perf/ budget, which .claude/skills/regex-scan-linearity requires [skill: regex-scan-linearity] | fixed | Fixed in c7f1351e82: perf/gh-read-gate-hint-linearity.test.js (fails on the old regex) |
| 43 | review/hindsight | Hindsight (skill-worthy): a gate that denies or hints with a replacement command must carry the original command's target or stand down [skill: pre-tool-use-gate-exemptions] | deferred | Staged for the Review Console's Skill updates: staged/reflect-1.md |
