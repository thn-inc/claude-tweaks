# Open Items — Skill text uses the read path for named states (#6728)

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | ops | Pre-flight branch-divergence-check: origin/main was 15 commits ahead of local main; worktree catch-up fast-forwarded to 3aceb365b2 | acknowledged | Acknowledged — the post-creation catch-up merged origin/main into the worktree before any build commit |
| 2 | build | SDD ruling — R1: ratify or reverse at the Review Console (staged/sdd-ruling-1.md) | open | — |
| 3 | build | SDD ruling (procedural) carried as audit, not staged: Minor findings 1, 2+3, 4, 5 go to a fix round, not to deferral | observation | — |
| 4 | build | SDD ruling — controller finding: ratify or reverse at the Review Console (staged/sdd-ruling-3.md) | open | — |
| 5 | build | SDD ruling — R2: ratify or reverse at the Review Console (staged/sdd-ruling-4.md) | open | — |
| 6 | build | SDD ruling — wrapped occurrences (a command split across lines with no \) are joined like a \-continuation and keyed by the: ratify or reverse at the Review Console (staged/sdd-ruling-5.md) | open | — |
| 7 | build | SDD ruling (procedural) carried as audit, not staged: re-review Minor | observation | — |
| 8 | build | SDD ruling — R2 generalised: ratify or reverse at the Review Console (staged/sdd-ruling-7.md) | open | — |
| 9 | build | SDD ruling — Minor 3 (descriptive lines still naming gh issue view for a step now swapped) is fixed now, not deferred: ratify or reverse at the Review Console (staged/sdd-ruling-8.md) | open | — |
| 10 | build | SDD ruling — Minor 4 (argv-form execFileSync('gh', ['issue','view', …]) served reads outside OCCURRENCE_RE): ratify or reverse at the Review Console (staged/sdd-ruling-9.md) | open | — |
| 11 | build | SDD ruling — Minor 5 (helper double-count when an absorbed line holds its own command) fixed now: ratify or reverse at the Review Console (staged/sdd-ruling-10.md) | open | — |
| 12 | build | SDD ruling — R3: ratify or reverse at the Review Console (staged/sdd-ruling-11.md) | open | — |
| 13 | build | SDD ruling — R4: ratify or reverse at the Review Console (staged/sdd-ruling-12.md) | open | — |
| 14 | build | SDD ruling — R5: ratify or reverse at the Review Console (staged/sdd-ruling-13.md) | open | — |
| 15 | build | SDD ruling — next-actions.md:16's bare gh issue view {blocker} takes kept: unserved (bare-call rule) instead of names, does: ratify or reverse at the Review Console (staged/sdd-ruling-14.md) | open | — |
| 16 | build | SDD ruling — decomposition-mode-closeout.md:48 (bare per-sub-issue gh issue view) stays kept: unserved under the bare-call : ratify or reverse at the Review Console (staged/sdd-ruling-15.md) | open | — |
| 17 | build | SDD ruling — R6: ratify or reverse at the Review Console (staged/sdd-ruling-16.md) | open | — |
| 18 | build | SDD ruling — prose fallbacks that would also catch exit 4 (scan-procedures:140, auto-merge-short-circuit:19) stay: ratify or reverse at the Review Console (staged/sdd-ruling-17.md) | open | — |
| 19 | build | SDD ruling (procedural) carried as audit, not staged: the uncommitted tools/skill-word-baseline.txt tightening (5 limits, including untouched simplify) is restored, | observation | — |
| 20 | build | SDD ruling (procedural) carried as audit, not staged: pipeline-smoke-test/SKILL.md's ratchet overrun (1817 > 1814, from Task 5's 84c23894e6) is fixed in this round | observation | — |
| 21 | build/skill | skill-prose-conformance-tests extends: a committed inventory keyed by file, trimmed line text and occurrence number, with a closed reason list and a live-corpus checker, holds a repo-wide prose sweep — and tests/skill-word-ratchet.test.js rewrites the tracked tools/skill-word-baseline.txt on every local run, so agents running it must restore that file | observation | Observation for /wrap-up's Skills curation row |
| 22 | build/docs | docs/workers/skill-text.md may need maintainer re-stamping — Task 7 refreshed its sha256 Source line by hand after docs/skill-authoring.md gained the read-path rule; plugin/engine/scored.json's stamp is re-stamped only by tools/engine-replay-score.js. Review in wrap-up. | open | severity=high — confirmed by review (lens 3a pair + tiebreak, plugin/engine/scored.json:3 and docs/workers/skill-text.md:1); tests/bin-lib/engine/scored-stamp.test.js is red in CI. User ruled 02:07: maintainer runs node tools/engine-replay-score.js <replay set> in the worktree and commits scored.json before merge; never hand-edited. |
| 23 | review | inventory checker read the inventory and swept roots after an existsSync check (IL-146), and a missing root shrank the scan silently (github-read-inventory.js:110,173) | fixed | fixed in 1a409bb626: direct reads; a missing root is a violation |
| 24 | review | hidden exit-4 rule had no mechanical check, and the argv execFileSync form was invisible to the checker (github-read-inventory.js:141) | fixed | fixed in 1a409bb626: hidden-exit check over shell and argv forms, go-red tests |
| 25 | review | WRAPPED_RE absorbed the next line after prose ending in gh (github-read-inventory.js:49) | fixed | fixed in 1a409bb626: join only when the join completes a typed command |
| 26 | review | headless bot:blocked grant probe read without --fresh (refine-headless.md:399) | fixed | fixed in 1a409bb626 |
| 27 | review | refine body and label reads failed open: exit 4 unhandled at refine-mode.md:283, exit 1 led to false flag-back or a grant (refine-mode.md:283/399/433, refine-headless.md:399) | fixed | fixed in 1a409bb626: exit 4 ends the turn, exit 1 skips the row |
| 28 | review | new gh-read.js fences with branch logic were not executed by any test (review-effort-derivation.md:20, refine fences) | fixed | fixed in 1a409bb626: tests/github-read-snippets.test.js extracts and runs five fences |
| 29 | review | swapped rows are self-declared; only the fresh-row direction is enforced (github-read-inventory.js:206) | accepted | intentional per spec AC6 — write-before-read is a judgment a line regex cannot make |
| 30 | review | info: live-corpus test is the only non-vacuity check for the merge-path sweep; its floor is correct (skill-text-github-reads.test.js:421) — tiebreak can't-tell | accepted | no fix requested; the finding states the floor is correct. Not digested: deferral-route.js refuses --defer-reason tiebreak-cant-tell, which step3-tiebreak.md's digest bullet names (exit 2) |
| 31 | review/skill | plugin observation: step3-tiebreak.md's digest outcome says to digest with Defer-reason tiebreak-cant-tell, but bin/deferral-route.js rejects that reason (not in its vocabulary) — the digest branch cannot be followed as written | observation | for /wrap-up's upstream feedback routing |
| 32 | review/hindsight | Approach: docs/skill-authoring.md's Hidden exits template ended the exit-1 fallback with VAR=; — the fail-open shape the review found in three refine fences (Cost this session: one fix-wave follow-up round) | fixed | fixed in fc82a2fbab: the rule now says an unread value that decides a write exits 1; worker digest re-hashed |
| 33 | review/hindsight | [skill: skill-prose-conformance-tests] fake-plugin-root harness for executing gh-read.js fences (tests/github-read-snippets.test.js) | open | staged for the Review Console as a skill update |
