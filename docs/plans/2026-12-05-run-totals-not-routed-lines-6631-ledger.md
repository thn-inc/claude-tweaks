# Open Items — Run totals and not-routed lines (#6631)

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | build | SDD ruling — docs/hooks.md and docs/workers/hooks.md left unchanged (engine scored stamp); docs/hooks.md:34 and the context-shape list stay stale until a scored change: ratify or reverse at the Review Console (staged/sdd-ruling-1.md) | open | — |
| 2 | build | SDD ruling — once-a-day session-start line prints in whichever session creates the day file, any source: ratify or reverse at the Review Console (staged/sdd-ruling-2.md) | open | — |
| 3 | build/skill | hook-event-in-process-tests skill: the event context now carries an injectable now clock (deps.now) — the skill's context shape was updated in this build; an event module needing time should take ctx.now rather than new Date() | observation | — |
