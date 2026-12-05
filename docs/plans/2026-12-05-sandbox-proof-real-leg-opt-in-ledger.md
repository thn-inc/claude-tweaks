# Open Items — Sandbox proof runs the card's near-full test suite on every run although that leg decides nothing (#6621)

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | ops | Pre-flight: the main checkout was 17 commits behind origin/main when the run started. | fixed | The worktree's post-creation catch-up fast-forwarded the branch to origin/main aeab601cb5 before its first commit; nothing left to do. |
| 2 | build | SDD ruling — fold the lazy project-card read into the fix wave (the file is in this diff; a default run never uses the card yet died on a card fault): ratify or reverse at the Review Console (staged/sdd-ruling-1.md) | open | — |
| 3 | build | SDD ruling — fold the parser defect where a value flag swallows the next flag (`--out --real`) into the fix wave (a value that starts with `--` is now a usage error): ratify or reverse at the Review Console (staged/sdd-ruling-2.md) | open | — |
| 4 | build | SDD ruling — the journey sentence "runs the attempts three ways" stands (a later bullet in the same step names the two #6478 ways): ratify or reverse at the Review Console (staged/sdd-ruling-3.md) | open | — |
| 5 | build | SDD ruling — the test "what a launcher says is printed with nothing of the machine" keeps `run([])` (the real leg prints only summary lines): ratify or reverse at the Review Console (staged/sdd-ruling-4.md) | open | — |
| 6 | build/skill | Skill observation (extends `.claude/skills/headless-worker-launch`): when a leg of `tools/engine-sandbox-proof.js` becomes opt-in, every test that reached it through the default `run([])` silently stops covering it (the engine-folder test lost its real-leg check until the whole-branch review caught it), so a change to the default invocation needs a sweep of the tests that call `run([])` for a leg they no longer reach. | open | — |
