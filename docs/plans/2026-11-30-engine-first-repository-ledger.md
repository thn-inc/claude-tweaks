# Open Items — Set up claude-tweaks as the engine's first repository

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | build | SDD ruling — keep conventions.test.js asserting the 16000 limit (task-2 review Minor declined): ratify or reverse at the Review Console (staged/sdd-ruling-1.md) | open | — |
| 2 | build | SDD ruling — split the baseline: counting in plugin/bin/lib/engine/baseline.js (starts no process), command line in tools/engine-baseline.js: ratify or reverse at the Review Console (staged/sdd-ruling-2.md) | open | — |
| 3 | build | SDD ruling — a session id seen in any other run dir, of any name shape, excludes the run from the baseline: ratify or reverse at the Review Console (staged/sdd-ruling-3.md) | open | — |
| 4 | build | SDD ruling — the baseline weights any model family weights.json defines (haiku, fable included), not only opus and sonnet: ratify or reverse at the Review Console (staged/sdd-ruling-4.md) | open | — |
| 5 | review | medium Security at docs/engine-setup.md:14 — Identity permission check read .permission, which folds maintain into write — now reads .role_name, with a GitHub App check | fixed | fixed in 2e316e3e7 |
| 6 | review | medium Error handling at plugin/bin/lib/engine/baseline.js:163 — Unreadable subagents directory read as no subagents (record undercounted) — now only ENOENT/ENOTDIR mean absent | fixed | fixed in 2e316e3e7 |
| 7 | review | medium Test quality at plugin/bin/lib/engine/baseline.js:298 — validateBaseline rejection branches other than thin untested — table-driven negative cases added | fixed | fixed in 2e316e3e7 |
| 8 | review | medium Test quality at plugin/bin/lib/engine/baseline.js:196 — not-closed skip untested — test added | fixed | fixed in 2e316e3e7 |
| 9 | review | low Test quality at plugin/bin/lib/engine/baseline.js:187 — no-transcript skip untested — test added | fixed | fixed in 2e316e3e7 |
| 10 | review | low Error handling at plugin/bin/lib/engine/baseline.js:130 — Transcript with no usage counted at 0 points — now skipped as no-usage | fixed | fixed in 2e316e3e7 |
| 11 | review | low Error handling at tools/engine-baseline.js:82 — Invalid JSON weights.json reported as wrong shape — now names the parse failure (and a read failure separately) | fixed | fixed in 2e316e3e7 |
| 12 | review | low Test quality at plugin/bin/lib/engine/baseline.js:256 — Thin threshold pinned on one side only — nine-record case added | fixed | fixed in 2e316e3e7 |
| 13 | review | low Test quality at plugin/bin/lib/engine/conventions.js:46 — Missing read document and missing Source untested — tests added | fixed | fixed in 2e316e3e7 |
| 14 | review | low Error handling at plugin/bin/lib/engine/conventions.js:29 — Unreadable convention document threw out of checkConventions — now an errors entry naming the file and code | fixed | fixed in 2e316e3e7 |
| 15 | review | low Architecture at plugin/bin/lib/engine/baseline.js:215 — computeBaseline bypassed the injected fsImpl — now threaded through the archive scan and selection | fixed | fixed in 2e316e3e7 |
| 16 | review | low Test quality at tests/bin-lib/engine/baseline.test.js:118 — Ten-records test also asserted the cap and ordering — split into its own named test | fixed | fixed in 2e316e3e7 |
| 17 | review | low Convention at tools/engine-baseline.js:45 — --help/-h not handled (unlike sibling engine tools) — now prints usage and exits 0 | fixed | fixed in 2e316e3e7 |
| 18 | review | info Convention at tools/engine-baseline.js:108 — no exported realDeps | accepted | not fixed — tiebreak: real wiring already exported as defaultRunner/defaultGit; maintainer tool |
| 19 | review | info Convention at tools/engine-baseline.js:71 — relative --engine-dir/--archive resolved against process cwd, not deps.cwd | accepted | not fixed — tiebreak: deps.cwd defaults to process.cwd(), so paths resolve identically |
| 20 | review | low Security at plugin/bin/lib/engine/conventions.js:45 — no containment check on read/Source paths | accepted | not fixed — tiebreak: paths come only from the guarded card and docs/workers/**, read feeds a hash and a count only |
| 21 | review | low Error handling at plugin/bin/lib/engine/baseline.js:88 — shared-session guard skips unparseable run-states | accepted | not fixed — tiebreak: no session id is recoverable; refusing the whole baseline is disproportionate |
| 22 | review | low Error handling at plugin/bin/lib/engine/conventions.js:33 — directory Source reported as does not exist | accepted | not fixed — tiebreak: near-impossible input; message names the path |
| 23 | review | low Performance at plugin/bin/lib/engine/baseline.js:188 — gh called for every kept run before the cap | accepted | not fixed — tiebreak: ordering is by mergedAt, which only gh supplies; gh-failed runs are listed in skipped (also covers the baseline.js:227 report) |
| 24 | review | low Test quality at tests/bin-lib/engine/baseline.test.js:402 — tests depend on examples/weights.json values | accepted | not fixed — tiebreak: a re-measure breaks them loudly, fixed in the same change |
| 25 | review | info Security at .claude-tweaks/project-card.yml:152 — guarded list omits tools/engine-*.js and tests/bin-lib/engine/** | accepted | not fixed — the spec fixes the nine globs; noted for the maintainer, no change in this record |
| 26 | review/hindsight | [skill: gh-api-module-pattern] the CLI wrapper contract does not say whether tools/ maintainer CLIs are bound by it (exit-code family, realDeps, deps.cwd); both 3a agents flagged tools/engine-baseline.js and the tiebreak dropped all three | deferred | staged/reflect-1.md (edit the contract scope; Review Console) |
| 27 | review/hindsight | [route: D4] gh fact: the collaborators/{user}/permission endpoint's .permission field folds maintain into write and triage into read; .role_name gives the exact role (found reviewing docs/engine-setup.md) | open | memory note — wrap-up Skills curation routes it to the Memory row for approval |
