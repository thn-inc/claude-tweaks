# Open Items — Give the engine's Test step the repository's dependencies (#6478)

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | ops | Pre-flight: local main was 5 commits behind origin/main at run start (flow Step 2.5, auto continued) | fixed | Post-creation catch-up merged origin/main into the worktree branch (574219bd58 to 6f9811a564) before any work; nothing left behind. |
| 2 | build/skill | [skill: NEW - engine-sandbox-allowance-addition] Adding a Seatbelt allowance to the engine (#6478's install sandbox): filtered subpath rules only (an appended bare allow never beats a filtered deny), every path in its real spelling (a link-spelled subpath is denied), the token-folder deny repeated last, refusals for paths that hold a home, a closed root, the working copy, the tmpDir or a token folder, a proof leg per new profile with its rows in the measurements doc, and per-run folders under workers/test-* so the resume sweep covers a crash | open | — |
