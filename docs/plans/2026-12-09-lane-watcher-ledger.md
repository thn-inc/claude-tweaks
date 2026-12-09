# Open Items — Watcher (#6857)

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | ops | Pre-flight branch-divergence-check: origin/main was 8 commits ahead of local main at Step 2.5; the worktree caught up by merging origin/main after creation | fixed | Post-creation catch-up merged origin/main (95093242f1) into the worktree branch before any build work |
| 2 | ops | Step 2.8 file-overlap warning not computed: preflight-records.js hit GitHub GraphQL resource limits over ~1000 open records | observation | Informational only — claim proceeded; directOverlaps for #6857 against its own Key Files were empty in the blocker-landing call |
| 3 | build | tests/statusline.test.js originUrlFromConfig [includeIf] case fails locally on this Mac (actual null vs included url) — file untouched by this build (diff: watcher.js, lane-watcher.js, their tests, plugin-structure.md); environment-dependent git includeIf behaviour | observation | Outside this diff; PR CI (ubuntu) is the suite verdict — routed to the digest at wrap-up if CI is green |
| 4 | build | SDD ruling (procedural) carried as audit, not staged: Task 8 go-red proof runs in a scratch checkout, never an in-place edit | observation | — |
| 5 | build | SDD ruling — Task 4: keep the two inline ENOENT rethrow guards (no helper): ratify or reverse at the Review Console (staged/sdd-ruling-1.md) | accepted | ratified at Review Console — two one-line guards are clearer inline than a helper |
| 6 | build | SDD ruling — Task 8 AC13.1 burns BURN(3200); sleep 2 instead of a ~2.2 s burn: ratify or reverse at the Review Console (staged/sdd-ruling-2.md) | accepted | ratified at Review Console — under load a 2.2 s wall-clock burn measured 831-1410 ms CPU; BURN(3200) keeps the AC's cpuMs >= 1500 floor (measured 1729-3223) |
| 7 | build | SDD ruling — Unbounded shell search kept per AC 3; bounding/cancel belongs to Hook records heavy runs: ratify or reverse at the Review Console (staged/sdd-ruling-3.md) | deferred | ratified → #6852 (Cross-Spec Promise F4, owner #6858 Hook records heavy runs: cancel by callId from PostToolUse or a bounded search); origin: #6857 build SDD ruling 3; files: plugin/bin/lib/lane/shell-claim.js, plugin/bin/lib/lane/watcher.js; revisit when #6858 is built |
| 8 | build/skill | lock-race-test-seam extends: a wx claim with a stale-takeover lock (plugin/bin/lib/lane/watcher.js claimShell) was proven by a seeded interleaving harness over an fs fake (480 orderings, tests/bin-lib/lane/watcher.test.js), not file-lock.js's read seam — a wrinkle the skill does not yet name | fixed | fixed — lock-race-test-seam gained the wx-claim takeover section via learned-skills PR #6909 (66e89c7) |
| 9 | review | Convention at tests/bin-lib/lane/watcher.test.js:1 | accepted | accepted (intentional): test file size (1,805 lines) follows the 863-line module and its worker-thread claim-race harness (lock-race-test-seam); the two size findings are one |
| 10 | review | Convention at tests/bin-lib/lane/watcher.macos.test.js:42 | accepted | accepted (intentional): the macOS end-to-end test realpaths its own temp dir and cleans it in test.after; scratchDir would not change behaviour |
| 11 | review | Performance at plugin/bin/lib/lane/watcher.js:738 | accepted | accepted (intentional): process listing per poll has no push alternative; 50 ms polling is capped at 5 s by the spec's search rule |
| 12 | review | Performance at plugin/bin/lib/lane/watcher.js:165 | accepted | accepted (intentional): one osascript read per sample is the spec's chosen macOS method (Technical Approach), bounded by CPU_TOTALS_TIMEOUT_MS |
| 13 | review | Performance at plugin/bin/lib/lane/watcher.js:340 | accepted | accepted (intentional): the fresh listing after reading a claim is required for a correct staleness judgment; it costs only while two watchers contend for one shell |
| 14 | review | Architecture at plugin/bin/lib/lane/watcher.js:285 | accepted | accepted (intentional): claimShell needs a lock that answers taken at once; file-lock.js's withLock waits, and the takeover lock is a recorded spec deviation with race tests |
| 15 | review | Architecture at plugin/bin/lane-watcher.js:77 | accepted | accepted (intentional): AC 11 and AC 12 make lane-watcher.js export startWatcher: it is the contract the Hook records heavy runs part requires |
| 16 | review | Convention at plugin/bin/lib/lane/watcher.js:2: stale module header | fixed | fixed in 1a391a7493 |
| 17 | review | Convention at plugin/bin/lib/lane/watcher.js:14: unused readEntries import | fixed | fixed in 1a391a7493 |
| 18 | review | Convention at plugin/bin/lib/lane/watcher.js:403: ASSIGNMENT regex duplicated names.js's | fixed | fixed in 1a391a7493 |
| 19 | review | Convention at plugin/bin/lane-watcher.js:31: fourth inline core-count expression | fixed | fixed in 1a391a7493 |
| 20 | review | Convention at tests/bin-lib/lane/watcher.test.js:1372: duplicate RF3 label and untraceable test tags | fixed | fixed in 1a391a7493 |
| 21 | review | Error handling at plugin/bin/lib/lane/watcher.js:97: zero timebase denominator gave Infinity instead of a throw | fixed | fixed in 1a391a7493 |
| 22 | review | Error handling at plugin/bin/lane-watcher.js:59: a v1 spec without commands was deleted then threw | fixed | fixed in 1a391a7493 |
| 23 | review | Test quality at tests/bin-lib/lane/watcher.test.js:438: EEXIST injection keyed on write count | fixed | fixed in 1a391a7493 |
| 24 | review | Test quality at tests/bin-lib/lane/watcher.test.js:316: dead renameSync hook and stale comment | fixed | fixed in 1a391a7493 |
| 25 | review | Test quality at plugin/bin/lib/lane/watcher.js:717: failure ending after another process reaped the entry was untested | fixed | fixed in 1a391a7493 |
| 26 | review | Ownability at plugin/bin/lib/lane/watcher.js:488: last-match fallback unexplained | fixed | fixed in 1a391a7493 |
| 27 | review | Ownability at plugin/bin/lib/lane/watcher.js:107: rusage_info_v1 offsets unexplained | fixed | fixed in 1a391a7493 |
| 28 | review | Ownability at plugin/bin/lib/lane/watcher.js:729: no-op SIGHUP handler unexplained | fixed | fixed in 1a391a7493 |
| 29 | review | Architecture at plugin/bin/lib/lane/watcher.js:618: watch is one ~240-line closure over shared mutable locals | accepted | Defer-reason: genuinely-larger — digested (rule no-evidence); digest entry https://github.com/thn-inc/claude-tweaks/issues/6418#issuecomment-7548340261 |
| 30 | review | Convention at plugin/bin/lib/lane/watcher.js:182: descendantsOf repeats engine/worker.js's walk | accepted | Defer-reason: pre-existing-outside-diff — digested (rule policy-reason); digest entry https://github.com/thn-inc/claude-tweaks/issues/6418#issuecomment-7548340261 |
| 31 | review | Skill at tests/bin-lib/lane/watcher.test.js:444: no review/skill entry for the lock-race-test-seam extension | accepted | tiebreak can't-tell — digested; digest entry https://github.com/thn-inc/claude-tweaks/issues/6418#issuecomment-7548340261 |
| 32 | review | Architecture at plugin/bin/lib/lane/watcher.js:130: one module held five separable jobs | fixed | fixed in 8d394910a8 (split into proc-read, shell-claim, command-cpu, outside-load, watcher) |
| 33 | wrap-up | pr — PR #6903 — this run's own pr-first PR; disposition is Phase 4's merge decision | observation | — |
| 34 | wrap-up | suite — unknown: skipped via --no-suite — this run's suite state comes from the verify pass stamp (CI full suite pass on the review head) | observation | — |
