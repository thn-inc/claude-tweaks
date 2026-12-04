# Open Items — engine holds: question numbers continue across admissions (#6574)

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | build | SDD ruling — AC4.1 first-pass check counts only engine-marker comments: ratify or reverse at the Review Console (staged/sdd-ruling-1.md) | open | — |
| 2 | build | SDD ruling — highestAsk kept beside markerLine in holds.js: ratify or reverse at the Review Console (staged/sdd-ruling-2.md) | open | — |
| 3 | build | SDD ruling — renamed module-level test helpers in holds.test.js kept: ratify or reverse at the Review Console (staged/sdd-ruling-3.md) | open | — |
| 4 | build | SDD ruling — isMine guard proof via the AC2.1 assertions: ratify or reverse at the Review Console (staged/sdd-ruling-4.md) | open | — |
| 5 | build | SDD ruling — one extra comments read per fresh admission kept: ratify or reverse at the Review Console (staged/sdd-ruling-5.md) | open | — |
| 6 | review | Architecture (low, 3e) holds.js:47 — highestAsk's regex not tied to the marker formatters | fixed | 1827f0ab6: withdrawnLine exported; the highestAsk test builds question, accept and withdrawn markers with their real formatters |
| 7 | review | Test quality (low, 3f) holds.js:55 — no test pins numeric ordering at q10 over q9 | fixed | 1827f0ab6: q10-over-q9 assertion added to the AC1.1 highestAsk test |
| 8 | review | Test quality (low, 3f) run-item.js:209 — no test pins a crash-repeat at a seeded count | fixed | 1827f0ab6: holds.test.js 'ask posts once' now repeats at a seeded count and asserts the repeat finds its own q2, not q1 |
| 9 | review | Test quality (info, 3f, tiebreak-confirmed) holds.test.js:303 — highestAsk unit test requires take-out.js markerLine | accepted | Don't fix: intentional — building the accept marker with take-out's own formatter is what ties highestAsk's parser to the producer (the architecture finding's fix); the tiebreak judge recommended drop for the same reason |
| 10 | review | Security (low, 3b, tiebreak can't-tell) holds.js:48 — q(digits) unbounded, Infinity seed | accepted | digested (tiebreak-cant-tell, rule=tiebreak-cant-tell): https://github.com/thn-inc/claude-tweaks/issues/6418#issuecomment-7422322094 |
