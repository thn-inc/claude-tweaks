# Open Items — init: propose a verify-scope.json `ci` block from an existing PR workflow (#6452)

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | flow | Pre-flight divergence: origin/main was 17 commits ahead of the local main the worktree was cut from | fixed | Post-creation catch-up fast-forwarded the worktree branch to aeab601cb5 before any commit |
| 2 | build | SDD ruling (procedural) carried as audit, not staged: pre-flight plan corrections (Task 3 file list, Task 4 table rows, extraUnreadable parameter, harmless step keys) | observation | — |
| 3 | build | SDD ruling — normaliser is fatal when a rewrite would drop a draft-flag read from a line: ratify or reverse at the Review Console (staged/sdd-ruling-2.md) | open | — |
| 4 | build | SDD ruling — a step-level name alias is rewritten to the placeholder name aliased: ratify or reverse at the Review Console (staged/sdd-ruling-3.md) | open | — |
| 5 | build | SDD ruling (procedural) carried as audit, not staged: Task 2 alias-imports-a-draft-read finding fixed in fix round 2 (design later replaced) | observation | — |
| 6 | build | SDD ruling — an alias whose anchor is defined nowhere imports nothing (superseded by the Rule D ruling): ratify or reverse at the Review Console (staged/sdd-ruling-5.md) | open | — |
| 7 | build | SDD ruling — span shape rules for round 3 (superseded by the Rule D ruling): ratify or reverse at the Review Console (staged/sdd-ruling-6.md) | open | — |
| 8 | build | SDD ruling — draftReference skips #-led lines inside a run block, as readPullRequestWorkflow does on main: ratify or reverse at the Review Console (staged/sdd-ruling-7.md) | open | — |
| 9 | build | SDD ruling — explicit next === null FATAL branch kept; fixtures gain a draft read; perf cases sized with headroom: ratify or reverse at the Review Console (staged/sdd-ruling-8.md) | open | — |
| 10 | build | SDD ruling — span tracing replaced by Rules A, B and C (Rule C later replaced by Rule D): ratify or reverse at the Review Console (staged/sdd-ruling-9.md) | open | — |
| 11 | build | SDD ruling — Rule C unit is the step item (superseded with Rule C): ratify or reverse at the Review Console (staged/sdd-ruling-10.md) | open | — |
| 12 | build | SDD ruling — Rule B runs only after the strict detector flags something in jobs: ratify or reverse at the Review Console (staged/sdd-ruling-11.md) | open | — |
| 13 | build | SDD ruling — Rule D and the re-scoped guarantee: draftReference is trustworthy only for jobs consulted as needs.id.outputs: ratify or reverse at the Review Console (staged/sdd-ruling-12.md) | open | — |
| 14 | build | SDD ruling (procedural) carried as audit, not staged: Task 2 comment-line finding fixed by one targeted dispatch past the round cap | observation | — |
| 15 | build | SDD ruling — node-start gate: an alias-shaped token at a node start is fatal when the strict detector flags nothing: ratify or reverse at the Review Console (staged/sdd-ruling-14.md) | open | — |
| 16 | build | SDD ruling — line-based readers do not track multi-line quoted scalars (blockScalarColumn), same on main: ratify or reverse at the Review Console (staged/sdd-ruling-15.md) | open | — |
| 17 | build | SDD ruling — DRAFT_REF does not match the index form github.event['pull_request'].draft, same on main: ratify or reverse at the Review Console (staged/sdd-ruling-16.md) | open | — |
| 18 | build | Task 2 parked: an alias on a continuation line of a multi-line flow map was not seen by the node-start gate | observation | fixed in this build — 4c9f8f0ec7 (final fix wave, item 10), refined by a44abefa57 and aa4fc99814 (targeted fix T2); confirmed ADDRESSED by the fix-wave re-review and the targeted-fix re-review (C9, C3 and 15 alias shapes fatal; 158 real workflow files 0 fatal) |
| 19 | build | Task 2 parked: node-start gate false positives inside a flow collection (with: { args: --check *.py }, [make a &b]) | observation | fixed in this build — 4c9f8f0ec7 (final fix wave, item 9); confirmed ADDRESSED by the fix-wave re-review (both shapes returned unchanged, LF and CRLF, read as on main) |
| 20 | build | SDD ruling (procedural) carried as audit, not staged: Task 3's six Minor findings fixed in one fix round instead of the final fix wave | observation | — |
| 21 | build | SDD ruling (procedural) carried as audit, not staged: Task 4's header update and five Minors fixed in fix round 1 after Task 5's implementer returned | observation | — |
| 22 | build | SDD ruling — a source job that runs only on drafts gets no finding from the three new checks (a new check would be needed): ratify or reverse at the Review Console (staged/sdd-ruling-19.md) | open | — |
| 23 | build | SDD ruling — the existing draft-skip-with-ci-source check does not see a draft skip on a reusable workflow's callee job, same on main: ratify or reverse at the Review Console (staged/sdd-ruling-20.md) | open | — |
| 24 | build | SDD ruling — spec deviation: a job whose own if: reads the draft flag is not proposed, under one reason added to the spec's list: ratify or reverse at the Review Console (staged/sdd-ruling-21.md) | open | — |
| 25 | build | SDD ruling — spec deviation: ciSkipped is offered only when every if: of the job tests nothing but job outputs; one warning per other if:: ratify or reverse at the Review Console (staged/sdd-ruling-22.md) | open | — |
| 26 | build | SDD ruling — an if: that only tests job outputs is a closed grammar (onlyTestsJobOutputs): ratify or reverse at the Review Console (staged/sdd-ruling-23.md) | open | — |
| 27 | build | SDD ruling — a status call is allowed only as an operand of &&, never of \|\|: ratify or reverse at the Review Console (staged/sdd-ruling-24.md) | open | — |
| 28 | build | SDD ruling — plain --write keeps exists: exit 0 for a declaration symlink that resolves inside the root: ratify or reverse at the Review Console (staged/sdd-ruling-25.md) | open | — |
| 29 | build | SDD ruling — plain proposal mode does not read a declaration that resolves outside the root (warning, exit 0): ratify or reverse at the Review Console (staged/sdd-ruling-26.md) | open | — |
| 30 | build | SDD ruling (procedural) carried as audit, not staged: two red CI tests after the catch-up merge went into the fix wave instead of a HARD-GATE stop | observation | — |
| 31 | build | SDD ruling — spec deviation: continue-on-error or a shell other than bash or sh makes a job a candidate, under one added reason: ratify or reverse at the Review Console (staged/sdd-ruling-28.md) | open | — |
| 32 | build | SDD ruling — spec deviation: two added reasons (partial steps, pull_request_target only), one added warning, ciSkipped offer narrowed to clean gating jobs: ratify or reverse at the Review Console (staged/sdd-ruling-29.md) | open | — |
| 33 | build | SDD ruling (procedural) carried as audit, not staged: review Minors M2 and M3 fixed in the fix wave; M1 left under the DRAFT_REF ruling | observation | — |
| 34 | build | SDD ruling (procedural) carried as audit, not staged: reviewer's may-ship on two queued items is severity, not a reason: both fixed in the wave | observation | — |
| 35 | build | SDD ruling (procedural) carried as audit, not staged: residuals of the fix-wave re-review got the one targeted fix and one scoped re-review | observation | — |
| 36 | build | SDD ruling — a step with no shell: is clean only when the suite command is its last line or runs-on is plain ubuntu-/macos-: ratify or reverse at the Review Console (staged/sdd-ruling-33.md) | open | — |
| 37 | build | SDD ruling — node-start gate flow rules: open only at a node start, unclosed at a dedent or end of job is fatal, judge the rest of the line after a close: ratify or reverse at the Review Console (staged/sdd-ruling-34.md) | open | — |
| 38 | build | SDD ruling — spec deviation: a job whose if: reads an output of a job outside its needs: is not proposed, under one added reason: ratify or reverse at the Review Console (staged/sdd-ruling-35.md) | open | — |
| 39 | build | SDD ruling — a multi-line double-quoted scalar inside a flow collection can hide an alias in a gating job (multi-line quoted scalars): ratify or reverse at the Review Console (staged/sdd-ruling-36.md) | open | — |
| 40 | build | SDD ruling — a whole-step alias leaves the anchor-holder job as the single match; stands as built: ratify or reverse at the Review Console (staged/sdd-ruling-37.md) | open | — |
| 41 | build | SDD ruling — a dedented closing bracket is read as flow content, so os: [ ... ] closed at the key's indentation reads as on main: ratify or reverse at the Review Console (staged/sdd-ruling-38.md) | open | — |
| 42 | build | SDD ruling — OPEN — B1: an anchor-free workflow with a multi-line quoted or tagged scalar whose continuation starts with [ or { is left unread: ratify or reverse at the Review Console (staged/sdd-ruling-39.md) | open | — |
| 43 | build | SDD ruling — OPEN — B2: a PowerShell line continuation before a last-line suite command is still proposed: ratify or reverse at the Review Console (staged/sdd-ruling-40.md) | open | — |
| 44 | build | SDD ruling — OPEN — plain --write prints --apply localRuns / ciSkipped hints before a ci block exists: ratify or reverse at the Review Console (staged/sdd-ruling-41.md) | open | — |
| 45 | build | SDD ruling — OPEN — the mayNotFail reason text does not name the no-shell default-shell case: ratify or reverse at the Review Console (staged/sdd-ruling-42.md) | open | — |
