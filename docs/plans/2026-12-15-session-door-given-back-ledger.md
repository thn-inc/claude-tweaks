# Open Items — Session queue's door cannot see a given-back record (#7116)

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | build | no test pins appOf's !Array.isArray guard (defensive; GitHub always sends an object; commentWriteAccess refuses an array anyway) — Ruling: the guard stands untested | observation | — |
| 2 | build/skill | engine-github-call-naming's "Asking whether an actor is the engine" gains a wrinkle: a client that cannot know the engine's login declares `knowsEngine: false` (door-github.js), and the door's given-back read then trusts write access (admin-labels.js commentWriteAccess) instead of engineMatcher — worth a line in that skill | observation | — |
| 3 | review | Review lens 3g: commentWriteAccess Bot branch and readGivenBackComment lacked the rationale comments (App rule, lane tie-break) | fixed | Fixed in 9d89204bfb |
| 4 | review | Review lens 3a: commenter-permission GithubError built inline instead of reusing unreadableError | fixed | Fixed in 8680c20e76 (unreadableError takes a who argument) |
| 5 | review | Review lens 3b: an unreadable User permission on a newer given-back marker hides an older believed marker | deferred | Defer-reason: needs-human-decision — changes the maintainer-decided fail-closed rule; staged/review-followup-1.md |
| 6 | wrap-up | Reflect: review-routing-line.js has no info severity though the tiebreak can return info for a routed finding | deferred | Defer-reason: pre-existing-outside-diff — digested by policy (deferral-digest-reasons) at https://github.com/thn-inc/claude-tweaks/issues/6418#issuecomment-7726598508 |
| 7 | wrap-up | pr — PR #7173 — this run's own pr-first PR; disposition is Phase 4's merge decision | observation | — |
| 8 | wrap-up | suite — residue suite probe not run (skipped via --no-suite in the fact pack); suite state from the CI-sourced pass stamp at 7caeca840e (tests and journeys pass) | observation | — |
