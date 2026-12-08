# Open Items — Correct skill-authoring guidance that calls an exclusion list enough for double-quoted slots (#4666)

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | ops | Pre-flight: origin/main was 3 commits ahead of local main (branch-divergence-check) | fixed | worktree cut from origin/main 91a0045e28, so the run branch starts current; local main's own lag is reconcile's to fast-forward |
| 2 | review | Lens 3f (tiebreak-confirmed, low): parseResumeLine pointer pin checked prose only; a rename would leave a dead doc pointer | fixed | auto-applied in b80805bf8e: test asserts pr-body.js exports parseResumeLine (red on a rename, proven in a scratch extract) |
| 3 | wrap-up | Reflect: prose pin naming a code symbol should assert the symbol exists (skill-prose-conformance-tests) | fixed | applied at the Review Console (unattended approve): Key Patterns section added to .claude/skills/skill-prose-conformance-tests/SKILL.md |
| 4 | wrap-up | Reflect friction: flow Step 2.8 overlap warning over 993 open issues hit GraphQL limits (~9.5 min) | accepted | Defer-reason: tangential, deferral-route digest (rule=policy-reason): https://github.com/thn-inc/claude-tweaks/issues/6418#issuecomment-7534715368 |
| 5 | wrap-up | Reflect fresh-start: stamp refresh on merge-sensitive paths drove a 19-line docs change to xhigh review | accepted | Defer-reason: tangential, deferral-route digest (rule=policy-reason): https://github.com/thn-inc/claude-tweaks/issues/6418#issuecomment-7534715368 |
| 6 | wrap-up | pr — PR #6897 — this run's own pr-first PR; disposition is Phase 4's merge decision | observation | residue probe ownPr; resolved by Phase 4 |
| 7 | wrap-up | Residue suite probe not run (pack uses --no-suite) | observation | suite state from the verify pass stamp instead: scoped CI-sourced pass at 869a790aed (test.yml run 48186539376, 44064 pass / 0 fail; journeys 245/245) |
