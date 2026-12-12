# Open Items — Twelve medium items for the replay set (#7007)

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | ops | Pre-flight branch-divergence-check: origin/main was 17 commits ahead of the local main checkout; continued (auto). The worktree caught up with origin/main after creation. | open | — |
| 2 | ops | Manual step: the maintainer runs node tools/engine-replay-set.js <replay set>, reads the printed list before the first score, commits the set in its own repository, and moves the 17 small items into it (reason-not-auto: requires-judgment) | open | — |
| 3 | build | SDD ruling (procedural) carried as audit, not staged: Task 6 Step 1 saves the real run's stdout and exit code to a session tmp file (session-tmp | observation | — |
| 4 | build | SDD ruling — Task 1 review minors "protected/scored compare raw paths while screen canonicalises" and ": ratify or reverse at the Review Console (staged/sdd-ruling-1.md) | open | — |
| 5 | build | SDD ruling — Task 2 re-review minor "readPage throws on errors even when data is present": ratify or reverse at the Review Console (staged/sdd-ruling-2.md) | open | — |
| 6 | build | SDD ruling (procedural) carried as audit, not staged: Task 2 out-of-scope "a null element inside a nodes array still throws" | observation | — |
| 7 | build | SDD ruling (procedural) carried as audit, not staged: Task 3 out-of-scope "production git runner must keep .status on a failed rev-parse" | observation | — |
| 8 | build | SDD ruling — Task 4 minor "no rule.json after a mid-loop read failure": ratify or reverse at the Review Console (staged/sdd-ruling-3.md) | open | — |
| 9 | build | SDD ruling — Task 4 out-of-scope "a parentless merge is reported under check 3 before check 1": ratify or reverse at the Review Console (staged/sdd-ruling-4.md) | open | — |
| 10 | build | SDD ruling (procedural) carried as audit, not staged: Task 5 nits "double space at engine-replay-set.js:27" and "unused d.git in run()" | observation | — |
| 11 | build | SDD ruling — Task 6 minor "doc paragraph is one long line; exit codes not listed": ratify or reverse at the Review Console (staged/sdd-ruling-5.md) | open | — |
| 12 | build | SDD ruling — final-review minor "QUERY hardcodes size:medium beside SIZE_LABEL": ratify or reverse at the Review Console (staged/sdd-ruling-6.md) | open | — |
| 13 | build | SDD ruling (procedural) carried as audit, not staged: final-review minor "void root in buildSet" | observation | — |
| 14 | build | SDD ruling — fix-wave re-review out-of-scope "--path-format=absolute needs git 2.31+; submodule common-: ratify or reverse at the Review Console (staged/sdd-ruling-7.md) | open | — |
| 15 | build/skill | gh-api-module-pattern's windowsHide and path-guard rules are machine-checked only under plugin/bin/ (tests/windows-hide-spawn-conformance.test.js, tests/path-guard-conformance.test.js), so a tools/ CLI such as tools/engine-replay-set.js relies on hand-copying engine-baseline.js's runner shapes; the skill could say so. | open | — |
| 16 | review | Ownability tools/engine-replay-score/build-set.js:54 — QUERY's label filter duplicated SIZE_LABEL — now built from it (resolves staged sdd-ruling-6) | fixed | fixed in a2411c23f9 (severity=low) |
| 17 | review | Convention tools/engine-replay-score/build-set.js:170 — pagination loop had no progress guard — a next page with an unmoved cursor is now a failed GitHub read | fixed | fixed in a2411c23f9 (severity=low) |
| 18 | review | Error handling tools/engine-replay-set.js:51 — --before with an out-of-range month crashed with RangeError — now exit 2 with the usage line | fixed | fixed in a2411c23f9 (severity=medium) |
| 19 | review | Ownability tools/engine-replay-score/build-set.js:186 — path rows over key files plus merged files had no comment — comment cites the spec Gotcha | fixed | fixed in a2411c23f9 (severity=low) |
| 20 | review | Ownability tools/engine-replay-score/build-set.js:185 — parentless merge reported through baseCanRun({ base: null }) — now the NO_PARENT constant | fixed | fixed in a2411c23f9 (severity=low) |
| 21 | review | Error handling tools/engine-replay-score/build-set.js:112 — merged diff read without pinned a/ b/ prefixes — --src-prefix/--dst-prefix added | fixed | fixed in a2411c23f9 (severity=low) |
| 22 | review | Error handling tools/engine-replay-score/build-set.js:180 — same-rule rerun could add a folder beside one the rule no longer chooses — set is now selected first and a dropped folder is exit 1, nothing written | fixed | fixed in a2411c23f9 (severity=medium) |
| 23 | review | Error handling tools/engine-replay-score/build-set.js:202 — git read failing mid-scan left written folders without rule.json — selection now runs before any write | fixed | fixed in a2411c23f9 (severity=low) |
| 24 | review | Test quality tests/engine-replay-score/build-set.test.js:340 — AC9.1 failure keyed on the 7th write — now keyed on item 12's merged.diff path | fixed | fixed in a2411c23f9 (severity=low) |
| 25 | review | Ownability tools/engine-replay-score/build-set.js:55 — first:10 closing pull requests cap undocumented | fixed | comment added in a2411c23f9 (severity=info) |
| 26 | review | Convention tools/engine-replay-score/build-set.js:55 — no delimiter-balance check over QUERY | accepted | accepted — the test pins the whole query argument ('query=' + QUERY) and every bracket balances; no repo convention requires a separate balance check for this maintainer tool |
| 27 | review | Convention tools/engine-replay-set.js:35 — gh host follows the checkout origin while REPO is fixed | accepted | accepted — intentional: the tool replays only thn-inc/claude-tweaks on github.com, the same host as this checkout's origin |
| 28 | review | Test quality tests/engine-replay-score/build-set.test.js:22 — pathRowsOf scored assertions read the live checkout's scored files | accepted | accepted — intentional: the scored set is this checkout's by design (spec Plan Review Clarifications, pathRowsOf keeps its signature) |
| 29 | review | Test quality tests/engine-replay-score/build-set.test.js:363 — AC11.1 counts cat-file calls through the fake git's argument shape | accepted | accepted — the fake-git seam is the suite's convention and a changed probe fails the oids assertion loudly |
| 30 | review | Architecture tools/engine-replay-score/build-set.js:32 — scored-set memo is module-level and buildSet's root is unused (contested 3a/3e) | accepted | accepted — deliberate and plan-required (pathRowsOf reads this checkout's scored set); root and CHECKOUT resolve to one checkout in every production path; removal comes with the door's own function (the header's removal condition) |
