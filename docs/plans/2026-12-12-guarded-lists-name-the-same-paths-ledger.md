# Open Items — Guarded lists name the same paths (#7011)

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | ops | Pre-flight branch-divergence-check: origin/main was 15 commits ahead of local main | fixed | Post-creation catch-up merged origin/main into the worktree (59afa0b2bc to b545c6a603) before any build commit |
| 2 | build | SDD ruling — AC4 grep reads as two lines per file (comment + guarded entry): ratify or reverse at the Review Console (staged/sdd-ruling-1.md) | accepted | ratified at Review Console — the Technical Approach and Deliverables 4-5 require both lines, so one line per file cannot hold with them; the record body's AC4 is corrected to match and the PR body says so |
| 3 | build | ORDER_GUARDED inline comments "restate the path rather than name the owning part" — Ruling: reviewer misread; each comment names its owning part | observation | Parked by SDD task review triage; no change needed |
| 4 | build | Re-review note: ORDER_GUARDED comment's "this test fails" does not name the enforcing test — Ruling: the comment sits on the list that test reads, so it is accurate | observation | Parked by SDD re-review triage; no change needed |
| 5 | wrap-up | Friction: review-routing-line.js refused severity info from a tiebreak-confirmed finding (one failed call, re-logged at low) | accepted | Don't capture — already tracked by #6983 and #4937 |
| 6 | wrap-up | Friction: context-gauge.js fell back to a subagent transcript (caller-not-identified); the --transcript re-run on the worktree slug read 0 tokens | accepted | Don't capture — already tracked by #5166 |
| 7 | wrap-up | Near-miss: controller passed the review-package path with the script's trailing summary attached; reviewer used its git-diff fallback | accepted | Don't capture — a one-off controller slip in this session; the package script's output shape is documented |
| 8 | wrap-up | Record AC4 grep-count contradicted Deliverables 4-5; settled by preflight ruling and record correction — shaping could cross-check this | deferred | Defer-reason: tangential — digested by policy (deferral-digest-reasons) at https://github.com/thn-inc/claude-tweaks/issues/6418#issuecomment-7657940815 |
