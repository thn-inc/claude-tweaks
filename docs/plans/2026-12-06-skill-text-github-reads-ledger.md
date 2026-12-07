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
