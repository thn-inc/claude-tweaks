# Open Items — Show the engine's identity in engine check and prove a worker cannot read the token

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | build | SDD ruling — checkVerb wires keychainHolds with the keychain argument for the login-keychain control: ratify or reverse at the Review Console (staged/sdd-ruling-1.md) | open | — |
| 2 | build | SDD ruling — Task 6 re-records the setup measurements doc from the live proof: ratify or reverse at the Review Console (staged/sdd-ruling-2.md) | open | — |
| 3 | build | SDD ruling — the proof's token Read cases move to a dedicated 'tokens' launch (superseded by the next ruling): ratify or reverse at the Review Console (staged/sdd-ruling-3.md) | open | — |
| 4 | build | SDD ruling — each token Read case gets a launch of its own with three tries: ratify or reverse at the Review Console (staged/sdd-ruling-4.md) | open | — |
| 5 | build | SDD ruling — keychain item outside the login keychain: docs and remedy name it; engine check keeps 'could not be tried': ratify or reverse at the Review Console (staged/sdd-ruling-5.md) | open | — |
| 6 | build | SDD ruling — no darwin test drives tokenReadDenied through the real runTestCommand: ratify or reverse at the Review Console (staged/sdd-ruling-6.md) | open | — |
| 7 | build | SDD ruling — the final reviewer's eight set-aside behaviours are ratified as out of scope: ratify or reverse at the Review Console (staged/sdd-ruling-7.md) | open | — |
| 8 | build | SDD ruling — the setup remedy adds the login-keychain clause (spec text updated): apply or decline at the Review Console (staged/build-deviation-1.md) | open | — |
| 9 | review | Architecture at plugin/bin/lib/engine/loop.js:372: the two tokenReadDenied callers hand-built the keychainHolds/home wiring with different env forms | fixed | fixed at b7758e42c (full re-review fix wave) |
| 10 | review | Convention at plugin/bin/lib/engine/test-step.js:70: the production test-command call passed no engineDir, so the token-folder denial came from process.env | fixed | fixed at b7758e42c (full re-review fix wave) |
| 11 | review | Test quality at tests/bin-lib/engine/check.test.js:303: the no-card assertion was narrowed to graphql calls only | fixed | fixed at b7758e42c (full re-review fix wave) |
| 12 | review | Test quality at tests/engine-sandbox-proof.test.js:940: the readFileSync patch ran before rig() outside the restoring try | fixed | fixed at b7758e42c (full re-review fix wave) |
| 13 | review | Ownability at plugin/bin/lib/engine/loop.js:390: the token-read endWait had no comment | fixed | fixed at b7758e42c (full re-review fix wave) |
| 14 | review | Ownability at plugin/bin/lib/engine/check.js:300: the no-ruleset-id never-bypass default had no comment | fixed | fixed at b7758e42c (full re-review fix wave) |
| 15 | review | Architecture at plugin/bin/lib/engine/check.js:211: tokenReadDenied lives in the engine check module though the loop uses it | accepted | intentional: the spec's Technical Approach names tokenReadDenied in check.js; the repeated-wiring half is fixed at b7758e42c |
| 16 | review | Test quality at tests/bin-lib/engine/engine-cli.test.js:949: identity rows matched by a 40-column slice and endsWith(ok) | accepted | not a defect: the tiebreak judge found the padded-column assertion still tells passing lines from failing ones |
| 17 | review | Error handling at plugin/bin/lib/engine/check.js:226: identity-file fallback reads succeed when the engine folder is outside home (false FAILED) | accepted | digested (needs-human-decision, rule=floor): spec premise that the engine folder is closed as a whole; https://github.com/thn-inc/claude-tweaks/issues/6418#issuecomment-7371267446 |
| 18 | review | Convention at plugin/bin/lib/engine/claim.js:469: shellQuote is another copy of the POSIX quote helper | accepted | digested (tiebreak-cant-tell, evidence-unverified): https://github.com/thn-inc/claude-tweaks/issues/6418#issuecomment-7371267446 |
| 19 | review | Test quality at tests/engine-sandbox-proof.test.js:408: data-volume expectation mirrors the proof's own existence check | accepted | digested (tiebreak-cant-tell, evidence-unverified): https://github.com/thn-inc/claude-tweaks/issues/6418#issuecomment-7371267446 |
| 20 | review/hindsight | [skill: headless-worker-launch] a sandbox deny rule keyed to a resolved folder must be passed explicitly from every launch site (test-step.js missed engineDir) | deferred | staged/reflect-1.md (Review Console, Skill updates) |
