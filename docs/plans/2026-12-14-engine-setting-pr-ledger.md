# Open Items — Engine comment on the setting pull request (#7030)

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | ops | Pre-flight branch-divergence-check: origin/main was 20-21 commits ahead of local main at run start; post-creation catch-up merged it into the worktree | fixed | Post-creation catch-up merged origin/main (d0e4812617 to 6e5ed952c1) |
| 2 | build | SDD ruling — flatOrNull skips YAML markers and list items: ratify or reverse at the Review Console (staged/sdd-ruling-1.md) | open | — |
| 3 | build | SDD ruling — rebase-merged line change gets no reply: ratify or reverse at the Review Console (staged/sdd-ruling-2.md) | open | — |
| 4 | build | SDD ruling — door grant verdict replaces the auto:build label filter: apply or decline at the Review Console (staged/build-deviation-1.md) | open | — |
| 5 | build | tests/statusline.test.js originUrlFromConfig [includeIf] fails in the scoped verify runs; it fails identically on a clean origin/main checkout on this machine (environmental git include config; the file is on verify-scope.json's flaky list) | observation | Observed only; not caused by this diff (reproduced on origin/main) |
| 6 | build | A pending setting-prs.json row settled on a later pass takes that pass's time as commentedAt, not the comment's own time | observation | Nothing reads commentedAt's value; recorded for whoever reads the file |
| 7 | review | medium Error handling setting-pr.js:387 — a refused comment ended the whole pass, so later settings PRs and replies waited | fixed | Fixed in 2758484f91: each pull request and reply row is isolated; tested |
| 8 | review | medium Architecture setting-pr.js:395 — one unreadable merged row blocked every later reply | fixed | Fixed in 2758484f91: per-row isolation; tested |
| 9 | review | medium Test quality setting-pr.js:274 — the 7-day claim window was not pinned | fixed | Fixed in 2758484f91: test asserts since= of exactly 7 days |
| 10 | review | medium Correctness (gap-sweep) setting-pr.js:353 — pull requests into a non-default branch were commented on | fixed | Fixed in 2758484f91: openPulls keeps baseRef/defaultBranch; only default-branch PRs count; tested |
| 11 | review | medium Correctness (gap-sweep) setting-pr.js:47 — lineOn ignored engine-takes-small, unlike door.settingOf | fixed | Fixed in 2758484f91: lineOn uses door.settingOf; tested |
| 12 | review | low Convention setting-pr.js:175 — publish reimplemented holds.quiet with a narrower regex | fixed | Fixed in 2758484f91 |
| 13 | review | low Convention setting-pr.js:55 — ago duplicated accept.ageText | fixed | Fixed in 2758484f91 |
| 14 | review | low Convention setting-pr.js:244 — label literals instead of record-vocabulary | fixed | Fixed in 2758484f91 |
| 15 | review | low Convention setting-pr.js:245 — medium filter ignored the door's small-first route precedence | fixed | Fixed in 2758484f91; tested |
| 16 | review | low Test quality setting-pr.js:241 — own-release X.Y.Z refusal untested | fixed | Fixed in 2758484f91: test added |
| 17 | review | low Test quality setting-pr.js:185 — readState validRow filter untested | fixed | Fixed in 2758484f91: test added |
| 18 | review | low Ownability setting-pr.js:418 — reply condition unexplained | fixed | Fixed in 2758484f91: comment names the three clauses and the rebase limit |
| 19 | review | low Performance setting-pr.js:365 — an unparseable settings file is re-read every cycle | accepted | Intentional: the spec deliverable says a head file that does not parse "is read again next cycle"; the cost is three reads a cycle only while such a PR is open |
| 20 | review | low Convention loop.js:891 — the pass's try/catch block repeats the orders and merge passes' shape | accepted | Intentional house pattern: each loop pass keeps its own block with its own failure wording (tiebreak: three copies, cosmetic) |
| 21 | review | info Security setting-pr.js:383 — the comment posts queue aggregates on any settings PR, fork included | accepted | Intentional per spec (the comment serves the maintainer who merges; fork PRs get it too); the counts come from public labels and claims |
| 22 | review | low Error handling setting-pr.js:209 — a state-file write fault escapes the pass | accepted | Intentional: a disk fault in the engine folder fails every engine write loudly, the house behaviour |
| 23 | review | low Performance setting-pr.js:376 — a persistently refused comment re-gathers the door each cycle | accepted | Intentional: a retry must post current counts, so the gather is the retry's own cost; bounded while the refusal lasts |
| 24 | review | info Test quality setting-pr.test.js:601 — test names cite review rounds | accepted | Cosmetic: the rest of each name states the behaviour |
| 25 | review/hindsight | Skill-worthy: engine code read the setting a second way instead of through door.settingOf/readSetting (two review mediums) [skill: engine-label-reads] | deferred | Staged staged/reflect-1.md (Destination: edit .claude/skills/engine-label-reads/SKILL.md) for the Review Console |
| 26 | review | medium Error handling setting-pr.js:325 (fix-wave re-review) — isolated failures shared one unread memo key, so several failing PRs reprinted every cycle; a mid-pass memo.delete also undid the clean gate | fixed | Fixed in 720626bde3: per-line set of the last pass's lines; mid-pass deletes removed; tested red on 2758484f91 |
| 27 | wrap-up | Friction: dispatched agents sent 18 sh -c cd-and-chain commands the harness worktree guard refused, despite the SHELL DISCIPLINE line | accepted | Routed below the materiality floor to the digest (https://github.com/thn-inc/claude-tweaks/issues/6418#issuecomment-7699857999); tangential to #7030 |
| 28 | wrap-up | Near-miss: the fix wave's per-item isolation broke the unread-line dedupe (one memo key, several texts); caught by the fix-wave re-review | accepted | Don't capture: fixed in-run (720626bde3) with a test that was red on the earlier code; CAUSAL: terminal (the one-failure-per-pass invariant changed with the fix) |
| 29 | wrap-up | Near-miss: using LABELS.READY pulled setting-pr.js into the ready-gate rule 7 roster; caught by the scoped verify | accepted | Don't capture: the conformance test worked as designed and its message names the fix; classified in a52e41156f |
| 30 | wrap-up | Surprise/Fresh start: the gap-sweep agent, not the 14 angle lenses, found both correctness defects (default branch, engine-takes-small) — a second reader of the door's setting | accepted | Don't capture separately: the domain pattern is staged as staged/reflect-1.md (engine-label-reads edit); the review-process observation is one run (n=1) |
| 31 | wrap-up | Residue sweep: the suite probe did not run (fact pack, skipped via --no-suite) | observation | Suite state comes from the verify stamp and PR #7148 CI, not this probe; every other probe ran with no findings (this run's own PR #7148 is the expected open PR) |
