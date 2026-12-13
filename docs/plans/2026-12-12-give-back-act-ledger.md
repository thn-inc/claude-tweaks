# Open Items — Give-back act (#7017)

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | ops | Pre-flight branch-divergence-check: origin/main was 17 commits ahead of local HEAD at run start | fixed | Post-creation catch-up merged origin/main into the worktree branch (59afa0b2bc to 3d9912b12c) before any build commit |
| 2 | build | SDD ruling — worker words' backticks render as quotes in the given-back comment (AC1.1 words are examples): ratify or reverse at the Review Console (staged/sdd-ruling-1.md) | open | — |
| 3 | build | SDD ruling — status test pins column 45 as a literal, not COUNT_LEAD.length: ratify or reverse at the Review Console (staged/sdd-ruling-2.md) | open | — |
| 4 | review | Arch plugin/bin/lib/engine/end.js:341 — end.js and give-back.js require each other; the cycle survives only through a lazy require inside endFor | open | severity=medium; fix now (review Step 3, ceiling medium → AUTO) |
| 5 | review | Own plugin/bin/lib/engine/give-back.js:117 — no comment on the rule large !== (first[1] === undefined) | open | severity=low; fix now (review Step 3, ceiling medium → AUTO) |
| 6 | review | Conv plugin/bin/lib/engine/give-back.js:171 — stays(...) detail lines print raw through s.say, not sayScrub; line 194 can print the real item folder path | open | severity=low; fix now (review Step 3, ceiling medium → AUTO) |
| 7 | review | Conv plugin/bin/lib/engine/give-back.js:50 — wordsOf is the third copy of the redact-then-modelWords chain (accept.js:179, end.js:101) | open | severity=low; fix now (review Step 3, ceiling medium → AUTO) |
| 8 | review | Docs docs/plugin-structure.md:165 — give-back.js missing from the engine directory entry | open | severity=low; fix now (review Step 3, ceiling medium → AUTO) |
| 9 | review | Conv plugin/bin/lib/engine/end.js:346 — header API block does not list the new exports release/endWaits/ownRunId | open | severity=low; fix now (review Step 3, ceiling medium → AUTO) |
| 10 | review | Conv plugin/bin/lib/engine/give-back.js:34 — GIVE_BACK_NEEDS is a second name for shapes.GIVEN_BACK_NEEDS | open | severity=low; fix now (review Step 3, ceiling medium → AUTO) |
| 11 | review | Conv plugin/bin/lib/engine/checkpoint.js:89 — ending validator does not check the given-back fields | open | severity=low; fix now (review Step 3, ceiling medium → AUTO) |
| 12 | review | Err plugin/bin/lib/engine/give-back.js:134 — postOnce comments read unguarded; a throw faults with a false "nothing was changed" line | open | severity=low; fix now (review Step 3, ceiling medium → AUTO) |
| 13 | review | Arch plugin/bin/lib/engine/door.js:67 — read-only door takes marker parsers from the act module (loads the whole write path) | open | severity=low; fix now (review Step 3, ceiling medium → AUTO) |
| 14 | review | Test plugin/bin/lib/engine/door.js:115 — no test pins mark 5 (failing-base) before mark 6 (given-back) | open | severity=low; fix now (review Step 3, ceiling medium → AUTO) |
| 15 | review | Own plugin/bin/lib/engine/give-back.js:183 — no comment on why claimRunId is recorded before the release | open | severity=low; fix now (review Step 3, ceiling medium → AUTO) |
| 16 | review | Own plugin/bin/lib/engine/give-back.js:153 — no comment on why the !cp.ending exemption exists | open | severity=low; fix now (review Step 3, ceiling medium → AUTO) |
| 17 | review | Perf plugin/bin/lib/engine/door.js:282 — one extra comments read per candidate | accepted | not fixed: the read decides mark 6, which AC7.1 orders before marks 7-10; reading later would change the verdict (tiebreak 07d9ecf78c44) |
| 18 | review | Perf plugin/bin/lib/engine/door.js:326 — same extra read | accepted | not fixed: same reason, the read is needed for a correct verdict (tiebreak e4290ddae251) |
| 19 | review | Test tests/bin-lib/engine/give-back.test.js:163 — tombstones counts claim PUTs | accepted | not fixed: assertEnded checks .released directly; the count is a supplementary pin (tiebreak d269db694bc0) |
| 20 | review | Test tests/bin-lib/engine/give-back.test.js:321 — AC9.1 test title overstates | accepted | not fixed: the title lists exactly what the test asserts and line 322 says the loop pass is not isolated (tiebreak c57956fd76fe) |
| 21 | review | Test tests/bin-lib/engine/status.test.js:896 — statusKinds pins export names | accepted | not fixed: matches the existing entries, no new coupling (tiebreak dfb4ac3c5b3f) |
