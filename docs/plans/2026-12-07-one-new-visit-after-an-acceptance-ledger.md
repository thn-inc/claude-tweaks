# Open Items — One new visit after an acceptance (#6810)

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | ops | Pre-flight divergence: origin/main was 32 commits ahead of the invoking HEAD | fixed | Worktree branch cut fresh from origin/main c54e7eed69; materialize commit 05501cfcac sits on it |
| 2 | build | SDD ruling (procedural) carried as audit, not staged: keep accept.test.js unsplit in this part — sibling parts edit it concurrently; it stays under the 100 KB floor and new window kill tests went to accept-window.test.js | observation | — |
| 3 | review | medium Documentation at plugin/bin/lib/engine/take-out.js:171: stale comment above cutRevert put: it now moves lastAnswer and clears verdict/afterAccept itself | fixed | fixed in 424736c98 |
| 4 | review | medium Documentation at plugin/bin/lib/engine/accept.js:506: runAccept order: no comment on why takeOut and question precede verdict | fixed | fixed in 424736c98 |
| 5 | review | low Documentation at plugin/bin/lib/engine/accept.js:495: isLate: unparseable createdAt reads late and only /answer comments count, undocumented | fixed | fixed in 424736c98 |
| 6 | review | low Documentation at plugin/bin/lib/engine/accept.js:16: header pass table has no row for the window pass or closing pass | fixed | fixed in 424736c98 |
| 7 | review | low Duplication at plugin/bin/lib/engine/accept.js:374: changeNotOffered re-implemented the /answer first-word grammar beside parseAnswer | fixed | fixed in 424736c98 |
