# Open Items — Remove the unchecked run once the allowance file is written

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | ops | Pre-flight branch divergence: origin/main was 4 commits ahead of the main checkout at Step 2.5 | fixed | Reconcile fast-forwarded main before worktree creation; worktree catch-up merges were no-ops (base 484b9165b7) |
| 2 | build | SDD ruling — keep the lock legacy-request test as a regression guard: ratify or reverse at the Review Console (staged/sdd-ruling-1.md) | accepted | ratified at Review Console — older engines only wrote booleans and the constraint is never-reject, which it pins |
| 3 | build | SDD ruling — waiting line path scrub, superseded by the fix wave (terminal prints the real path): ratify or reverse at the Review Console (staged/sdd-ruling-2.md) | accepted | ratified at Review Console — the reversal ships as built: the terminal waiting line shows the real path, events stay scrubbed (a77979f104, 8ce4fdb510) |
| 4 | build | SDD ruling — waiting-behaviour tests stay in allowance.test.js: ratify or reverse at the Review Console (staged/sdd-ruling-3.md) | accepted | ratified at Review Console — the spec places the waiting-behaviour tests in allowance.test.js |
| 5 | build/skill | Engine text has two audiences: events leave the machine and stay fully path-scrubbed (<engine folder>, ~), while a waiting line printed to the person at the terminal scrubs only home (sayScrub) so it can name a file to fix; no skill states which engine text is scrubbed how [skill: NEW - engine-output-path-scrubbing] | observation | — |
| 6 | review | Test quality (medium, item-state.js:138): the long-wait counter assertion covered only the admit-time wait; the mid-item allowance wait had none | fixed | 03ae88be1: run-item test runs 30 waiting passes at the checkpoint and asserts no restart or silence counted |
| 7 | review | Test quality (medium, gap-sweep, allowance.test.js:113): AC2.1 asserted a literal '/' in the scrubbed event path, red on win32 | fixed | 03ae88be1: the assertion builds the expected path with path.join |
| 8 | review | Architecture (low, item-state.js:136): the allowance-read-to-wait mapping was duplicated in admit.js and item-state.js | fixed | 03ae88be1: allowanceWait in allowance.js is the one mapping; both sites call it |
| 9 | review | Ownability (low, item-state.js:123 and run-item.js:516): the different scrubbing of the waiting line and event, and the unscrubbed text passed to waitSetup, had no code comment | fixed | 03ae88be1: comments on waitFor and at the waitSetup call |
| 10 | review | Test quality (low, allowance.js:44): the hand-run wait loop omitted the other-account case | fixed | 03ae88be1: other-account added to the AC2.2 shapes |
| 11 | review | Test quality (info, admit.test.js:309): tests pass the removed unchecked key as a stray key | accepted | intentional regression guard against the bypass returning; tiebreak recommended drop |
| 12 | wrap-up | pr — PR #6436 — this run's own pr-first PR; disposition is Phase 4's merge decision | observation | — |
| 13 | wrap-up | suite — residue sweep suite probe — unknown: skipped via --no-suite (fact pack); suite state comes from the verify pass stamp and PR CI | observation | — |
