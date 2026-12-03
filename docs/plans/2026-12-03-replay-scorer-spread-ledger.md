# Open Items — Report the run-to-run spread of the replay scorers before any comparison (#6518)

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | ops | Pre-flight branch-divergence-check: origin/main was 2 commits ahead of local main at run start | fixed | Post-creation catch-up merged origin/main into the worktree branch (a1a4807c52 to 06f0ad0157) before any build commit |
| 2 | build | SDD ruling — spec wins over the brief: fewer-than-3-runs tests cover the reference side too: ratify or reverse at the Review Console (staged/sdd-ruling-1.md) | accepted | ratified at Review Console — the spec AC1 says either side, spec wins over the brief |
| 3 | build | SDD ruling — widen IDENTITY_RE to the harness-indented judge line (plan Task 4): ratify or reverse at the Review Console (staged/sdd-ruling-2.md) | accepted | ratified at Review Console — AC4 cannot be met without accepting the harness-indented judge line (pre-existing defect the task cannot work without) |
| 4 | wrap-up | Reflect (full): a workflow agent's computed task arrives behind a harness preamble with every line indented two spaces; column-0 parsers of agent transcripts match nothing (live score judged 0/33 until IDENTITY_RE accepted leading whitespace) [route: D4] | observation | — |
