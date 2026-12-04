# Open Items — The engine refuses every GitHub token file on Windows, so status.test.js fails there (#6560)

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | review | Test quality (info, lens 3f, tiebreak-confirmed): identity.test.js:97 AC2 test title omitted its parse fall-through assertion | fixed | Title now names the unparseable-on-win32 check, commit b8ce5928e |
| 2 | review | Test quality (info, lens 3f, tiebreak-confirmed): identity.test.js:99 the AC2 test discriminates against the guard's revert (win32 half fails at the win.none assertion) | accepted | Observation, not a defect: it confirms the new test fails with the fix reverted; nothing to change |
| 3 | review | Test quality (info, lens 3f, tiebreak cant-tell): identity.test.js:97 the AC2 test does not depend on the WIN constant | accepted | digested at https://github.com/thn-inc/claude-tweaks/issues/6418#issuecomment-7419741698 (Defer-reason: tiebreak-cant-tell; an observation, no defect named) |
| 4 | wrap-up | Reflect (light, Near-misses): verify baseline adjudication never waives a file whose failing subtest leaf names repeat under two parent tests (baseline.js:736) — why status.test.js was re-filed 5x while failing at base | deferred | Defer-reason: tangential — outside this record's diff; routed below floor to the digest: https://github.com/thn-inc/claude-tweaks/issues/6418#issuecomment-7420014890 |
