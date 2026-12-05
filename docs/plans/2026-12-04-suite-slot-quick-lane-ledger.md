# Open Items — Give short test runs a quick lane in the suite-slot queue (#5761)

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | build | SDD ruling (procedural) carried as audit, not staged: later implementers skip the verify.js impact run and use the targeted fallback set (Task 1's impact run ran 15+ min under load; Common Step 5 runs the branch's impact set once) | observation | — |
| 2 | build | SDD ruling — quickReplay.leftOut counts every replay-eligible run (subset or quick) left out of the replay: ratify or reverse at the Review Console (staged/sdd-ruling-1.md) | open | — |
| 3 | review | Convention (low): count-to-lane rule written inline three times (plugin/bin/verify.js:985, :1131, tools/run-tests.js:110) | fixed | isQuickFileCount in suite-slot.js, commit aadc34da54 |
| 4 | review | Convention (low): wait-log day-file pattern defined twice (tools/slot-waits.js:57, suite-slot.js) | fixed | WAIT_LOG_DAY_FILE exported from suite-slot.js, commit aadc34da54 |
| 5 | review | Architecture (low): KNOWN_LANES copies the library's LANE_NAMES (tools/slot-waits.js:59) | fixed | slot-waits.js reads LANE_NAMES, commit aadc34da54 |
| 6 | review | Error handling (low): unbounded replay array throws RangeError on a huge --slots or logged limit (tools/slot-waits.js:173, :140) | fixed | replay allocates at most one slot per run; regression test added, commit aadc34da54 |
| 7 | review | Convention (low): local runCli duplicate of cli-helpers runCli (tests/bin-lib/verify/ci-cli.test.js:73) | fixed | ci-cli.test.js imports the shared runCli, commit aadc34da54 |
| 8 | review | Test quality (low): nearest-rank percentile pinned only at n=1 and n=3 (tools/slot-waits.js:129) | fixed | n=4 test added; floor mutant shown to give median 3000 vs 2000, commit aadc34da54 |
| 9 | review | Test quality (low): --files-from no-wait test said to not pin the quick lane (tests/run-tests-isolation.test.js:944) | accepted | false positive: SLOT_LOCKS readdirSync throws when quick/ was never created, so the assertion discriminates; stale comment fixed in aadc34da54 |
| 10 | review | Convention (low): nearest-rank percentile reimplemented beside ci-audit/phases.js percentile (tools/slot-waits.js:126) | accepted | intentional: different contract (0-100 scale, null on empty); reuse would couple a maintainer tool to ci-audit |
| 11 | review | Convention (info): verify.js imports from suite-slot directly, not via lib/verify/slot.js (plugin/bin/verify.js:29) | accepted | intentional: direct import of a shared library rule; a re-export would add indirection with no second caller |
| 12 | review/hindsight | [skill: suite-slot-test-env] lane assertions in runner tests that work only by readdirSync throwing on a missing quick/ dir are misread by reviewers; name the lane explicitly | deferred | staged/reflect-1.md (skill edit, Review Console) |
