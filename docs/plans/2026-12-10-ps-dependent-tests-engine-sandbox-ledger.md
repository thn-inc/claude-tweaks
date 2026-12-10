# Open Items — Make the ps-dependent tests pass under the engine's test sandbox on macOS (#6945)

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | build | SDD ruling (procedural) carried as audit, not staged: implementers ran focused files through `npm test -- <files>` (tools/run-tests.js) instead of bare `node --test` — the repo guard refuses bare node --test from scratch scripts — costs nothing if wrong (same files run) | observation | — |
| 2 | build | SDD ruling (procedural) carried as audit, not staged: the engine harness's item folder set to the real engine item length (~64 chars) after the real engine's base run (items/claude-tweaks-4493/base-test.out, 44746 tests) showed only the 11 named failures and two path.test.js failures at 117 chars vanished at 64 (t1s 56/56) — costs a re-run if wrong | observation | — |
