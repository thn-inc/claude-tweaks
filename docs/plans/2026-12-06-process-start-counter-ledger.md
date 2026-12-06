# Open Items — Process-start counter (#6628)

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | build | SDD ruling — COUNTER_ENABLED ships false (claude-tweaks overhead 2.40% over the 2% rule; noisy measurement): ratify or reverse at the Review Console (staged/sdd-ruling-1.md) | open | — |
| 2 | build/skill | [skill: NEW - env-preload-process-accounting] #6628 established a reusable pattern no skill covers: counting a child-process tree through the environment alone (a NODE_OPTIONS --require preload that is inert without its run-folder variable, a first-process root marker, per-file git trace2 directories, nesting guard on a live folder, test env scrubbing of the counter variables so the suite still passes inside a counted run). | observation | — |
