# Open Items — Checkout-writing tests use the temporary directory (#6644)

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | wrap-up | Near-miss: exit-code-conformance's discrimination test now proves the health-core directory sweep on a temporary directory instead of the real one (same function, real directory still scanned clean right after) | accepted | Don't capture — the sweep function is unchanged and the real directory is still read in the same test; no weaker than before in what it can catch |
| 2 | wrap-up | Near-miss: a cp -Rc copy of a linked worktree keeps a .git file pointing at the real worktree, so git run inside the copy acts on the real one; caught in the implementer brief before any command ran | accepted | Routed to memory (staged for the Review Console's memory row); no code change |
