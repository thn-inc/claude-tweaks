# Open Items — Make engine status report the running loop's account-pick choice, not its own PATH's (#6561)

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | build | SDD ruling — Task 1: add a discriminating input for validAccounts picked===true: ratify or reverse at the Review Console (staged/sdd-ruling-1.md) | open | — |
| 2 | build | SDD ruling — Task 1: fold review Minors 1/3/4 into fix round 1; Minors 2/5 not defects: ratify or reverse at the Review Console (staged/sdd-ruling-2.md) | open | — |
| 3 | build | SDD ruling — Task 4: pin checkVerb live.running guard with a dead-pid lock test: ratify or reverse at the Review Console (staged/sdd-ruling-3.md) | open | — |
| 4 | build | SDD ruling (procedural) carried as audit, not staged: Task 4: fold r.code assertion Minor into fix round 1 | observation | — |
| 5 | build | SDD ruling — Final review: fix the 6388 journey note residual in this build: ratify or reverse at the Review Console (staged/sdd-ruling-5.md) | open | — |
| 6 | review | Review 3a/3e (low, confirmed by tiebreak): the recorded-choice rule and its live.running guard were written twice (status.js:177, engine.js:545) | fixed | fixed in 6f332b62d2 — engineRunning returns accounts only for a running engine; both callers read it as is |
| 7 | review | Review 3a (low, confirmed by tiebreak): the recorded ccRouter could be relative when a relative PATH entry found cc-router (account-pick.js:60) | fixed | fixed in b6b4587d34 — makePicker exposes path.resolve of the hit; relative-PATH test added |
| 8 | review | Review 3f (info, confirmed by tiebreak): lock.test.js:514 test name said exact lock text but pins only key names and order | fixed | fixed in 6f332b62d2 — test renamed to say lock keys |
| 9 | review | Review 3f (info, confirmed by tiebreak): lock.test.js:529 pins validAccounts rejecting a function input, which no observable lock behaviour depends on | accepted | Don't fix — the test documents the writer guard's input domain and costs nothing; the tiebreak recommended drop |
| 10 | review | Review 3f (info, confirmed by tiebreak): lock.test.js:520 malformed-accounts case list discriminates each validAccounts clause (positive note) | accepted | No action — a positive observation, nothing to fix |
| 11 | review/skill | [skill: engine-output-path-scrubbing] extends — a machine-local path kept in on-disk state only this machine reads (the lock's accounts.ccRouter), kept out of owner views by ownerView's field allowlist; the skill covers events and printed lines only (lock.js:107, liveness.js:88) | open | for wrap-up's Skills curation row |
| 12 | review | Review tiebreak can't-tell (low/info): engine.js:544 unguarded lock read in check (run() catches it as a one-line fault); account-pick-engine.test.js:228 allowance-read spy; account-pick-engine.test.js:242 leak guards | accepted | digested (tiebreak-cant-tell) — https://github.com/thn-inc/claude-tweaks/issues/6418#issuecomment-7422849701 |
