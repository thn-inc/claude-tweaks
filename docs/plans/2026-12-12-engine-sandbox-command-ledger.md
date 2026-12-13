# Open Items — Engine check command (#7003)

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | ops | Step 2.5 pre-flight: local main was 17 commits behind origin/main at run start; the worktree catch-up fast-forwarded to origin/main | acknowledged | Worktree fast-forwarded to 3d9912b12c at creation; nothing to do |
| 2 | build | parked — no runTestCommand test pinned worker.js programsFor's PATH-names-no-directory refusal (only a launchWorker test did) | fixed | Added a runTestCommand refusal-list case — d1e75445d5 |
| 3 | build | minor (deferred): failingTestsByFile threw on a TAP name holding U+2028/U+2029 (extract.js:317) | fixed | Skip an unparsable TAP name, characterization test first — fd425794e0 |
| 4 | build | SDD ruling — runSandboxCheck takes a maxListed dep (default MAX_LISTED) that the report renderer passes to listLines; T4's AC1.1 test sets maxListed: 1 through it: ratify or reverse at the Review Console (staged/sdd-ruling-1.md) | open | — |
| 5 | build | SDD ruling — an interrupted run prints only the interrupted line and runs no guard check (exit 1 either way): ratify or reverse at the Review Console (staged/sdd-ruling-2.md) | open | — |
| 6 | build | SDD ruling — the wrapper's one line (engine-test-step: running engine sandbox in {working copy}) is the tool's own line and prints the raw clone path, not the module's scrubbed form: ratify or reverse at the Review Console (staged/sdd-ruling-3.md) | open | — |
| 7 | build | SDD ruling — keep ctx.proc.worker.commandOutput = COMMAND_OUTPUT (2,000,000): ratify or reverse at the Review Console (staged/sdd-ruling-4.md) | open | — |
| 8 | build | SDD ruling — --log keeps writing the raw test output: ratify or reverse at the Review Console (staged/sdd-ruling-5.md) | open | — |
| 9 | build | SDD ruling — sandbox-check.test.js keeps real git per case (~50 s under load): ratify or reverse at the Review Console (staged/sdd-ruling-6.md) | open | — |
| 10 | build | SDD ruling (procedural) carried as audit, not staged: the 24-bit colour-code window fix (anchor ANSI_END on the last '[' before the fragment, no fixed 16-char slice) is folded into Task 4's dispatch | observation | — |
| 11 | build | SDD ruling — list lines are not cut (review minor 6): ratify or reverse at the Review Console (staged/sdd-ruling-8.md) | open | — |
| 12 | build | SDD ruling — the engine-cli real-deps test keeps swapping worker.runTestCommand on the module (restored with t.after): ratify or reverse at the Review Console (staged/sdd-ruling-9.md) | open | — |
| 13 | build | SDD ruling — no rerun time/file budget: ratify or reverse at the Review Console (staged/sdd-ruling-10.md) | open | — |
| 14 | build | SDD ruling — node --test output naming no failing test keeps the bare heading without the 20-line tail: ratify or reverse at the Review Console (staged/sdd-ruling-11.md) | open | — |
| 15 | build/skill | engine-output-path-scrubbing extends: a caller that receives text the engine already cut (runTest's 400-char setup detail) cannot scrub first, so sandbox-check.js scrubs, then rewrites a trailing proper prefix of a root (after a non-path-name character, or a colour code) to the root's label — worth documenting as the after-the-cut case | observation | — |
| 16 | build/ops | Review the .github/workflows/engine-test-step.yml diff — header comments only (they now say the tool runs engine sandbox's module through runTest); the workflow's steps are unchanged (reason-not-auto: requires-signoff) | open | — |
