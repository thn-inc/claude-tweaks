# Open Items — Keep the local run-dir path out of the PR body's Resume line (#6421)

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | build | SDD ruling — Normalize a pasted relative PIPELINE_RUN_DIR once at flow entry: ratify or reverse at the Review Console (staged/sdd-ruling-1.md) | open | — |
| 2 | build | SDD ruling (procedural) carried as audit, not staged: Pre-flight: focused runs via run-tests.js, affected set via verify.js before commit | observation | — |
| 3 | build | SDD ruling (procedural) carried as audit, not staged: Fold two Task 3 minors into the fix round | observation | — |
| 4 | build | SDD ruling (procedural) carried as audit, not staged: Pin the Task 3 guards in a second fix round | observation | — |
| 5 | build | SDD ruling (procedural) carried as audit, not staged: Hand the duplicated pr-body.js comment to the simplify pass | observation | — |
| 6 | review | Relative run-dir predicate written four times with different edges (pr-body.js:67, run-dir-resolve.js:251, resumeVerdict, snippet case) — lenses 3e x2, tiebreak-confirmed low | fixed | 4d6c80c52: run-dir-guard.js isRepoRelativeRunDir is the one rule; resumeVerdict and the resolver read it; snippet case is its shell twin |
| 7 | review | flow/SKILL.md:120 Step 1 item 0 normalized a relative value containing .. into an absolute path the resolver only checks against the checkout root — lens 3b, tiebreak-confirmed low | fixed | 4d6c80c52: item 0 now normalizes only a relative value without .., so an escape stays on the resolver's isUnderPipelines path |
| 8 | review | pr-body.js comments: stale parser-twin name (:78, info), removal-condition em-dash form (:85), unexplained forward-slash rebuild (:129) — lenses 3a, 3g, tiebreak-confirmed | fixed | 4d6c80c52: comment names formatResumeLine; Removal condition: colon form; slash-conversion rationale added |
| 9 | review | Test gaps: bare-pipelines assertion weak (hooks-run-dir-resolve.test.js:88), separator branch untested (run-dir-resolve.js:250), Windows-absolute placeholder untested (pr-body.js:69), real-process resume line unpinned (pr-resume-line-cli.test.js:160) — lens 3f, tiebreak-confirmed low | fixed | 4d6c80c52: bare dir pinned to Step 2's run; backslash spelling pinned as not anchored; D:\old placeholder case; linked-worktree CLI test asserts the resume line; snippet bare-dir test proven red without the fix |
| 10 | review | run-dir-resolution.md:14 restates the relative-anchoring rule pipeline-run-dir.md owns — lens 3a, tiebreak-confirmed low, recommendation drop | accepted | Intentional: this file owns the resolution order its own Bash snippet implements; the clause documents the snippet's relative-form line and agrees with the Anchoring owner |
