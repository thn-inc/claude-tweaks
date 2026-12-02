# Open Items — The engine's sandboxed test command still fails 30 tests on an unchanged commit (#6489)

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | build | SDD ruling (procedural) carried as audit, not staged: contract-beats-spec — `_shared/subagent-output-contract.md` over the plan's "temporary edits, … then restored" go-red steps: each mutation runs in a scratch checkout of the task's committed HEAD — the contract protects the shared tree and the proof is the same — cost if wrong: a few extra commands per task. | observation | — |
| 2 | build | SDD ruling — Task 2 rdev minor (plan-mandated) is not a defect — a different device at /dev/null needs root, and the spec asks only that the null device stay warm: ratify or reverse at the Review Console (staged/sdd-ruling-1.md) | open | — |
| 3 | build | pathScrubber in plugin/bin/lib/engine/item-state.js expects canonicalRealpath to throw, but it returns null for a missing or unreadable path, so a missing home directory makes makeState throw and the item is faulted; outside the diff, not fixed | observation | — |
| 4 | build | tests/statusline.test.js includeIf case (originUrlFromConfig) fails outside the sandbox on this machine and identically from the unchanged main checkout; not touched by this branch | observation | — |
| 5 | build/skill | git-ground-truth-test-env: extends its signature guidance — a cache signature that stats a git config path must treat /dev/null (GIT_CONFIG_GLOBAL) as a constant, because the device mtime moves on every write by any process (#6489) | observation | — |
