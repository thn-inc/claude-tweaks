# Open Items — engine check fails on a private repository whose plan allows no branch rules (#6619)

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | flow | Step 2.5 pre-flight: origin/main was 15 commits ahead of the main checkout's HEAD at run start | observation | Post-creation catch-up fast-forwarded the worktree to origin/main 0630711273 |
| 2 | build | SDD ruling — plan refusal read from the raw gh response (planRefusal flag in pulls.js refused()), not the collapsed message: ratify or reverse at the Review Console (staged/sdd-ruling-1.md) | open | — |
| 3 | review | Convention (low): planRefusal set as an undeclared GithubError property in pulls.js refused() — pulls.js:47 | fixed | Fixed in ce20b8fce — pulls.js header now names the planRefusal flag and its one reader |
| 4 | review | Test quality (low): no near-miss 403 fixture for the plan-refusal match — pulls.js:44 | fixed | Fixed in ce20b8fce — pulls.test.js pins a 403 sharing only the start of the plan sentence; a loosened regex goes red |
| 5 | review | Ownability (low): answeredPlan on the stand-in ruleset read had no stated reason — engine-identity-proof.js:388 | fixed | Fixed in ce20b8fce — comment now says the stand-in read gets the plan 403 too |
| 6 | review | Ownability (low): catch reassigns err and call with no comment — engine-identity-proof.js:158 | fixed | Fixed in ce20b8fce — one-line comment explains the visibility-read failure is reported under its own call |
| 7 | review | Convention (info): plan-wording literal in both engine-identity-proof.js:68 (PLAN_NOTE) and check.js (PLAN_WORDS) | accepted | Accepted — intentional: two separate outputs (the proof's note, check's may line), each pinned by its own test; exporting would couple the maintainer tool to check.js output wording; tiebreak recommended drop |
| 8 | review | Test quality (low): pulls.test.js:668 asserts the planRefusal flag directly | accepted | Accepted — intentional: planRefusal is a documented contract between refused() and planAllowsNoRules (pulls.js header, docs/plugin-structure.md), not a private detail; tiebreak recommended drop |
