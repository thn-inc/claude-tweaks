# Report by route and for the door Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `node plugin/bin/engine.js report` prints, after today's blocks, the by-route block, the scoring block, the all-in line, the door block, "yours to do, open now", "main failed in the engine" and the "engine sandbox" check row that factory v7 slice 4 is judged by (storyboard walk 5).

**Architecture:** A new pure module `plugin/bin/lib/engine/report-route.js` works out the window and every new block's figures from the events, the inputs `report.js` reads, and GitHub facts handed in; it also holds the GitHub readers (each failing into a "not read" value for its own rows) and the line renderer. `report.js` stays the only place points are worked out: it hands the new module its weighed values (`valueOf`/`totalOf`) and never lets it read weights.

**Tech Stack:** Node 18+ CommonJS, `node --test`, gh through `claim.js`'s `createGithub` client (`api(args, callName)`).

**Spec:** `.claude-tweaks/pipelines/2026-12-14T124128-spec-7029/work/7029-spec.md` (record #7029); the drawing is `docs/superpowers/specs/2026-12-10-factory-v7-slice-4-the-full-route/storyboard.md` section 5.

Scope keywords: report-route, routeLines, report-expected

## Global Constraints

- Points: only `report.js`'s `weigh` makes them. No new module reads `weights.json` or names `pointsOf` (report.test.js "AC14.1" must still pass unchanged).
- Today's period (20 loop items or 28 days) and today's blocks are untouched; for the example folder every line of `report-expected.txt` up to and including the "credential waits" line stays byte-identical.
- The new blocks use their own window and print its dates in their own heading.
- Every GitHub read is one paged call per repository per kind, through a call name listed in `claim.js` `CALL_PERMISSIONS` at read level; a failed read makes only its own rows print `not read ({reason})`, the way `laneCount` does. A programming fault (TypeError, ReferenceError, RangeError…) propagates (`isExpectedFault` in report.js).
- Text read from events, GitHub or files is printed through `files.collapse`.
- Items given back are costed at the session lane's baseline median of their size, never at a figure from the session lane's own run.
- Nothing in the report starts or stops the engine; it prints.
- Row labels, guard texts and row order are walk 5's, verbatim; the numbers are the fixture's.
- The auth proof (Task 1's Proof(auth) line): every new GitHub call name added to CALL_PERMISSIONS maps to a read level of a permission ENGINE_PERMISSIONS already grants (contents, actions, issues), a call name not in the table throws CallNameError before any request, and call-permissions.test.js's scan finds each new name made in report-route.js — asserted in Task 1's tests.

## Review Focus

- A repository whose policy history cannot be read while the other's can: the blocks print "the setting's merge could not be read: {reason}" and nothing else (never a window from one repository's half) — test in Task 1.
- An item with no `route` on its `planned` event (written by an engine before the routes): counts as small, never as medium, never dropped — test in Task 3.
- A `held` question still open at `now` counts in the median wait to `now`, and a `held` event at a station not in plan/build/test/review and a reason not accept/guarded-file counts only in the total — test in Task 3.
- A `baseline-medium.json` that parses but is invalid (wrong rule text, `size` low) is refused with its reason, not read as no file — test in Task 2.
- A stamp run with `points: null` (a legacy v 1 entry) is shown as not recorded and adds 0 to the sum, never NaN — test in Task 5.

---

## Settled readings (record gaps, decided here and stated in the PR body)

1. **Column widths.** Labels pad to 40 columns, each of the three value columns to 12, then the tail — measured from walk 5's text, pinned by the walk-5 fixture.
2. **Need columns in the door.** Walk 5 predates #7018's `protected` and `github` needs; the new door block prints all of `report.js`'s `DOOR_NEEDS` columns, as today's door block does. The walk-5 expected text carries all of them (`… · remove or rename 0 · protected 0 · github 0`). Orchestrator's final answer (hub item 1516), 2026-12-14; the record's AC example corrected to match.
3. **Today's door block stays** on today's period; the new "the door · same period" block is the window's. Both print when the wider route is on.
4. **Placement.** The new blocks print after the "credential waits" line and before the "events read …" footer.
5. **`laneCount` is not changed**: today's small-items line must print the same. The window's session-lane merges come from a new reader that tells the engine's merges apart the way `laneCount` does (the record's Key Files line said `laneCount` would grow; the Deliverables and AC "today's report blocks print the same lines" support a separate reader).
6. **The window with the line in one repository only** does not open (orchestrator's final answer, hub item 1516, overriding the earlier reading that it starts at that merge): the blocks print one line, `the wider route is on in {repo} since {date}; the window opens when it is merged in the second repository`, and nothing else of the window's blocks. Medium items the engine merges in the first repository before then still count toward the 20 once the window opens (they fall after `earliest`).
7. **The window holds the 20th medium merge**: its end is the earlier of start + 28 days and the 20th medium land's time, inclusive.
8. **Scoring labels** are mechanical: `the {route} route` + ` on the {items} items` when the runs' items differ from the route + `, attempt {n}` when attempt > 1 + `, {one|two|…} run(s)` when more than one run, then the points summed to one decimal.
9. **"required since it landed"** is the commit date of the first main commit of `.github/workflows/engine-test-step.yml` whose file holds `engine sandbox (macOS)` (same reader as the setting line). A repository whose history never holds it adds nothing to the row; with none, the row prints `not in any repository`.
10. **Points of a failing-base fix** (orchestrator's final answer, hub item 1516): the row prints `{n} points` only when the issue's `fixRuns` rows carry a numeric `points` field (the sum over those rows), otherwise `points not recorded`. `fixRuns` rows as #7002 writes them (`issue`, `pr`, `head`) carry none, so the walk-5 fixture prints `points not recorded`; the record's AC example is corrected to match.

---

### Task 1: The window and the file-history reader

**Role:** integration
**Review risk:** high

**Files:**
- Create: `plugin/bin/lib/engine/report-route.js`
- Create: `tests/bin-lib/engine/report-route.test.js`
- Modify: `plugin/bin/lib/engine/claim.js` (`CALL_PERMISSIONS`, near line 115)
- Test: `tests/bin-lib/engine/call-permissions.test.js`

**Interfaces:**
- Produces: `fileHistory({ github, slug, path }) -> [{ sha, at, text|null }]` oldest first: one paged GraphQL query per repository (call name `'read the history of a file on main'`, contents read) over `defaultBranchRef`'s `history(path:)` with each commit's `file(path:)` blob text (null when the file is absent at that commit). `firstCommitHolding({ github, slug, path, holds }) -> { at: ISO, sha } | null` is the oldest row whose text holds (throws the client's error; callers catch); `at` is the commit's committed date. (Controller ruling at Task 1 review: one paged call per repository per kind; the per-commit 'read a file at a commit' read was removed.)
- Produces: `settingHolds(text) -> boolean`: the policy text holds `engine-takes-wider: on` as a flat line (parse with `claim.js`'s `parseFlatLines` the way `door.js` `readSetting` does).
- Produces: `windowOf({ merges, mediumLands, now }) -> { state: 'off' } | { state: 'unread', reason } | { state: 'one', repo, at } | { state: 'on', start, earliest, end, open, repos }`. `'one'`: the line is merged in exactly one of two or more repositories (Settled reading 6). `merges`: `[{ repo, at|null, error? }]` one per repository; `mediumLands`: `[{ repo, at }]` of the engine's medium merges. `start` = latest merge, `earliest` = first merge, `end` = min(start + 28 days, the 20th medium land counted from `earliest` over the repositories whose line is on), `open` = `now <= end`, `repos` = the slugs whose line is on.
- Produces: `readWindow({ githubFor, repos, mediumLands, now }) -> windowOf's result`; any repository's read failing gives `{ state: 'unread', reason }`.

- [ ] **Step 1: Write the failing tests** in `report-route.test.js` with a fake client whose `api(args, call)` answers by call name:
  - `windowOf: no line in any repository is off` → `{ state: 'off' }`.
  - `windowOf: the line in one repository only opens no window` → `{ state: 'one', repo: 'A', at: 2027-01-09 }`.
  - `windowOf: starts at the later merge, medium lands from the earlier count toward 20`: merges A 2027-01-09, B 2027-01-12; 20 medium lands, two of them (one in A, one in B) between 01-09 and 01-12 → `start` 2027-01-12, `earliest` 2027-01-09, `end` = the 20th land's time (AC "each repository … both count toward the 20" and "the window starts at the later setting merge").
  - `windowOf: 28 days when fewer than 20`; `windowOf: a later removal of the line does not end it` (the reader returns the first holding commit; removal is never read).
  - `readWindow: one repository unreadable is unread` → `{ state: 'unread', reason: 'HTTP 403' }`.
  - `firstCommitHolding: oldest holding commit wins` (three commits, the second and third hold the line → the second's date).
  - In `call-permissions.test.js`: `'read the history of a file on main'` is `{ permission: 'contents', level: 'read' }` and `'read a file at a commit'` is not in the table; an unlisted name throws `CallNameError` (Proof(auth)).
Proof(auth): call-permissions.test.js asserts 'read the history of a file on main' is contents read (and Task 7 adds 'list the runs of a workflow' as actions read), and Task 4 adds 'search closed issues and their closing pull requests' as pull_requests read, all within shapes.js ENGINE_PERMISSIONS, and that an unlisted call name throws CallNameError before any request is made.

- [ ] **Step 2: Run** `node --test tests/bin-lib/engine/report-route.test.js tests/bin-lib/engine/call-permissions.test.js` — Expected: FAIL (module missing; names missing).
- [ ] **Step 3: Implement** the four functions and add the two call names to `CALL_PERMISSIONS`. The default branch comes from `claim.js` `readDefaultBranch`.
- [ ] **Step 4: Run** the same command — Expected: PASS (including the existing scan test, which now finds both names made in report-route.js).
- [ ] **Step 5: Commit** `git commit -m "Add the route window and the file-history reader — report-route.js (#7029)"`

### Task 2: The medium baseline and the stamps as report inputs

**Role:** integration

**Files:**
- Modify: `plugin/bin/lib/engine/report.js` (`readInputs`, `decode`)
- Test: `tests/bin-lib/engine/report.test.js`

**Interfaces:**
- Produces: `readInputs(dir, { readText, engineDir })` gains `baselineMedium: { ok } | { missing: true } | { invalid }` (from `{engineDir}/baseline-medium.json` through `baseline.validateCommittedBaseline`, refusing `size !== 'size:medium'` and `rule !== baseline.ruleFor('size:medium')`) and `stamps` (`stamps.readStamps` of `{engineDir}/scored.json`, `{ ok: false, error }` when unreadable). `engineDir` defaults to `plugin/engine` (release.js's `ENGINE_DIR` path).
- Produces: `decode` adds `mediumBase: { median, count, date } | { refused: reason } | null`: refused with `weights of {file's weights} against {weights.json measured}` when they differ (the comparison sits here so no new module reads the weights). The rule text, when shown, is cut at `baseline.ruleFor('size:medium').length`, never `RULE.length`.

- [ ] **Step 1: Write the failing tests**: `readInputs reads a valid baseline-medium.json` (fixture via `committedBaseline` of a medium full baseline); `a baseline-medium.json with other weights is refused` → `decode(...).mediumBase.refused` matches `/weights/`; `a low-size committed baseline is refused as medium`; `no file is null`; `readInputs reads scored.json v 2`.
- [ ] **Step 2: Run** `node --test tests/bin-lib/engine/report.test.js` — Expected: the new tests FAIL.
- [ ] **Step 3: Implement** in report.js.
- [ ] **Step 4: Run** — Expected: PASS, "AC14.1" still passes.
- [ ] **Step 5: Commit** `Read the medium baseline and the stamps in the report — report.js (#7029)`

### Task 3: The by-route figures

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/report-route.js`
- Test: `tests/bin-lib/engine/report-route.test.js`

**Interfaces:**
- Consumes: `windowOf`'s result; from report.js `decode`: `facts`, `valueOf(e)`, `totalOf(item)`, `workerEvents(item)`, `b` (small baseline), `mediumBase`, `isLand`; the session lane's merges (Task 4's `lane`, shape `{ bySize: { small: [entry], medium: [entry] }, givenBack: [entry] } | { notRead: reason }`, entry `{ key, number, closedAt, olderRelease, givenBack }`; Task 3's tests build this shape by hand). `otherActs` is attached by Task 8's wiring, not by `routeFigures`.
- Produces: `routeOf(item) -> 'small'|'medium'` (the `planned` event's `route`, absent → small); `isPart(item)` (any event with a non-null `order`).
- Produces: `routeFigures({ facts, window, valueOf, totalOf, workerEvents, small, medium, lane, now }) -> { small, medium, parts }` where each column is `{ engineMerged, laneMerged, laneOlder, laneGivenBack, medianPoints, spendPerMerged, baseline, bar, barVerdict, bothLanes, taken, givenBack, stopped, guard, questions: { all, accept, guarded, buildSide, editsLeft, together, togetherVerdict }, waiting: { now, medianMs }, ceilings, readsCut, dearest, cacheShare }` (fields that walk 5 leaves blank for a column are `null`), plus `otherActs` filled by Task 5.
- Rules (record's table, verbatim): small items count from `window.start`, medium items from `window.earliest` and only in `window.repos`; both to `window.end`. Spend ÷ merged includes stopped and given-back items. Bar = baseline / 5, met when ≤. Both lanes = (engine spend + baseline median × lane merged) ÷ (engine merged + lane merged). Small guard: given back ÷ small taken ≤ 1/10. Medium guard: (given back + stopped) ÷ medium taken ≤ 1/5. Questions: `held` events counted when asked; reason `accept` → at Accept, `guarded-file` → at Merge on a guarded path, station plan/build/test/review → Build-side, others total only; edits left = accept `decided` events with `editsLeft >= 1`; each ÷ merged of the route; together = Build-side + edits left, guard ≤ 0.9 (medium only). Median wait: each `held` to its item's next `decided`/`stopped` (to `now` while open). Ceilings: `finished` worker events with `outcome: 'ceiling'` ÷ worker `finished` events, by station; reads cut: `finished` `review.read` events carrying `left`. Cache share: Σ`cacheRead` ÷ Σ(`input + cacheWrite + cacheRead`) over medium items' worker blocks (`blockTokens` from report.js, exported already). Dearest: highest `totalOf` per route.

- [ ] **Step 1: Write the failing tests** (events built by a small helper in the test file): `routeOf: no route is small`; `parts: an event with order counts the item as a part`; `given-back guard flips: 5 of 24 given back or stopped is not met` and `small guard: 4 of 34 is not met` (AC "Each guard flips"); `Build-side and edits left at 0.95 is not met`; `held reasons by kind` (one each of accept, guarded-file, a build-station hold, a `gap` hold at merge → total 4, gap only in total); `an open question waits to now`; `a medium merge before the later setting merge counts in the medium column`; `a repository without the line adds nothing to medium`; `a session-lane small merge between earliest and start is not counted, a medium one is`; `no medium baseline: baseline and bar null`.
- [ ] **Step 2: Run** `node --test tests/bin-lib/engine/report-route.test.js` — Expected: new tests FAIL.
- [ ] **Step 3: Implement** `routeOf`, `isPart`, `routeFigures`.
- [ ] **Step 4: Run** — Expected: PASS.
- [ ] **Step 5: Commit** `Work out the by-route figures — report-route.js (#7029)`

### Task 4: The session lane's merges and claims from GitHub

**Role:** integration

**Files:**
- Modify: `plugin/bin/lib/engine/report-route.js`
- Test: `tests/bin-lib/engine/report-route.test.js`

**Interfaces:**
- Produces: `readLane({ githubFor, repos, since, until, engineMerged, givenBackKeys, engineRelease }) -> { bySize: { small: [...], medium: [...] }, givenBack: [...] } | { notRead: reason }` where each entry is `{ key, number, closedAt, olderRelease, givenBack }`.
- One GraphQL `search` per repository (a new call name `'search closed issues and their closing pull requests'`, `{ permission: 'pull_requests', level: 'read' }` added to `CALL_PERMISSIONS` in this task, commented `// its answer is pull request facts` like `'read whether a blocking part is merged'`; the test in `call-permissions.test.js` pins it), paginated, query `repo:{slug} is:issue is:closed reason:completed closed:>={since date}` with nodes `number closedAt stateReason labels(first:20){nodes{name}} timelineItems(itemTypes:[CLOSED_EVENT],last:1){nodes{... on ClosedEvent{closer{__typename ... on PullRequest{number merged mergedAt}}}}} comments(last:100){nodes{body author{login}}}` — verified live (the query then without `author`) 2026-12-14 against thn-inc/claude-tweaks (one call returned #7026 with its merged closer #7060). An issue counts when its closer is a merged pull request, its close time is in [since, until], its size label is `size:low` or `size:medium`, and its key is not in `engineMerged`. Given back = key in `givenBackKeys` (the `given-back` events) or a comment by the engine's own account (`engineMatcher(github, slug)`, as door.js `readGivenBackComment` filters) whose last line `given-back-marker.js` `markerNeed` reads. A marker older than the last 100 comments is not seen; such an item still counts as given back through its `given-back` event. `since` is `window.earliest` (Task 8 passes it); Task 3 filters small session-lane merges by `window.start` and medium ones by `window.earliest`. A given-back item whose issue is still open is counted only in "given back" (it is in no search result).
- Claims: `claim-history.js` `sessionClaims(github, slug, { since })`; an entry's `olderRelease` is true when its issue's claim has no release or `issues/claims.js` `isOlderRelease(release, engineRelease)` (engineRelease as `status.js` obtains it). A claims read failing makes only `olderRelease` `null` ("not read" in that tail).

- [ ] **Step 1: Write the failing tests** with a fake client: `a given-back medium item closed by a merged session PR counts in merged and in given back`; `an engine-merged issue is left out`; `a closer that did not merge is left out`; `the marker comment alone marks given back`; `a marker comment by another account does not`; `a given-back item whose issue is still open counts only in given back`; `a claim with no release is an older release`; `a search that fails is not read` → `{ notRead: 'HTTP 502' }`.
- [ ] **Step 2: Run** the test file — Expected: FAIL.
- [ ] **Step 3: Implement** `readLane`.
- [ ] **Step 4: Run** — Expected: PASS.
- [ ] **Step 5: Commit** `Read the session lane's merges for the route window — report-route.js (#7029)`

### Task 5: Scoring, the all-in line and his other acts

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/report-route.js`
- Test: `tests/bin-lib/engine/report-route.test.js`

**Interfaces:**
- Consumes: `readInputs(...).stamps` (Task 2), `routeFigures` (Task 3), `firstCommitHolding`'s history call.
- Produces: `scoringFigures(stamps) -> { entries: [{ label, points|null }], total } | { notRead: reason }` over every entry of `routes` and `history` (oldest first per route), labels per Settled reading 8, `points` = Σ runs' `points` (null runs add 0; an entry whose runs are all null is `null`).
- Produces: `allInFigures({ medium, scoring, mediumBase, window }) -> { building, scoring, givenBackCost, givenBackCount, total, mergedByEither, perItem, guard, verdict }`: building = engine's spend on medium items taken in the window; given-back cost = medium given back × medium baseline median; per item = total ÷ (medium items the engine took that either lane merged); guard = medium median ÷ 2; verdict `met` when ≤, `null` when no medium baseline, a refused one, or the window has ended (`window.open === false`).
- Produces: `readyAtOf({ githubFor, issues }) -> Map<'{slug}#{number}', ISO|null> | { notRead }`: `issues` is `[{ slug, number }]`, every failing-base issue `bases.json` names (failing entries' `issue` and every `fixRuns` key, per repository); one issue-events read per issue (call `'read the history of an issue'`), the time of the first `labeled` event for `ready` (null when never made ready). Task 7 consumes the same Map.
- Produces: `readOtherActs({ githubFor, repos, window, stamps, readyAt }) -> { madeReady, scoresStarted, stampsCommitted }`, each a number or `{ notRead }`: scores started = stamp runs dated in the window; stamps committed = main commits of `plugin/engine/scored.json` in the window (the history call of Task 1); made ready = entries of `readyAt` whose time is in the window (`{ notRead }` when `readyAt` is).

- [ ] **Step 1: Write the failing tests**: `readyAtOf: the first ready label's time, null when never labelled, notRead on a failed read`; `made ready counts only times in the window`; `scoring sums every entry, history included` (four entries 3.7, 12.4, 1.8, 6.2 → total 24.1); `a legacy null-points run is not recorded and adds 0`; `all in: 14.2 + 24.1 + 3 × 5.2 over 23 is 2.34, met against 2.60`; `one more score of 6.2 makes 2.61, not met` (AC); `after the window's end the all-in prints no verdict`; `no medium baseline: no all-in verdict`.
- [ ] **Step 2: Run** — Expected: FAIL.
- [ ] **Step 3: Implement** the three functions.
- [ ] **Step 4: Run** — Expected: PASS.
- [ ] **Step 5: Commit** `Work out scoring and the all-in line — report-route.js (#7029)`

### Task 6: The door block

**Role:** integration

**Files:**
- Modify: `plugin/bin/lib/engine/report-route.js`
- Test: `tests/bin-lib/engine/report-route.test.js`

**Interfaces:**
- Consumes: `report.js`'s `givenBackCounts`, `DOOR_NEEDS`; `door.js` `REASON_WORDS`; `readLane` (Task 4); baselines.
- Produces: `doorFigures({ facts, window, lane, small, medium, editLeftOpen, now }) -> { laneByReason, givenBack: { byNeed, plan, build, points, mediumCount, smallCount, mediumCost, smallCost }, setAside, unnamedNeeds: { count, words: [[text, n]] }, editsLeft, editIssuesOpen, sentBackNotes: [[note, n]], waitedOverDay: { count, longestMs, lastClaimOlder } }`.
- Sources: lane by reason = each session-lane-merged item's latest `refused` event's `reason` in `REASON_WORDS` words (largest first); given back = `givenBackCounts` over the window's events plus the costs at each size's baseline median; set aside = items with a `decided` `set-aside` answer at a hold (counted with stopped in Task 3); unnamed needs = `held` events whose `text` has a line starting `The builder says, not checked: `, grouped by the rest of the line; edits left = Σ `editsLeft` of accept `decided` events; open edit issues = `readEditLeftOpen` (open issues labelled `edit-left`, call `'list open issues'`, one per repository); sent back = `sent-back` events with `note`, grouped by note; waited over a day = items the engine refused (left for the session lane) whose wait from the refusal to their session claim (or `now`) exceeds 24 h, the longest, and whether the newest session claim in the window is an older release.

- [ ] **Step 1: Write the failing tests**: `given back by need and where, costed at the baseline medians` (3 medium × 5.2 ≈ 16, 2 small × 1.918 ≈ 3.8); `held with a need the table does not name groups the builder's words`; `sent back groups the engine's own note`; `waited for a session pull over a day` (one 31 h, one 2 h → 1 item… in fixture 2 items, longest 31 h); `an edit-left read failing is not read only for its row`.
- [ ] **Step 2: Run** — Expected: FAIL.
- [ ] **Step 3: Implement** `doorFigures` and `readEditLeftOpen`.
- [ ] **Step 4: Run** — Expected: PASS.
- [ ] **Step 5: Commit** `Work out the door block for the route window — report-route.js (#7029)`

### Task 7: Yours to do, main failed in the engine, the "engine sandbox" check

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/report-route.js`, `plugin/bin/lib/engine/claim.js` (one call name)
- Test: `tests/bin-lib/engine/report-route.test.js`, `tests/bin-lib/engine/call-permissions.test.js`

**Interfaces:**
- Produces: `yoursFigures({ editLeftOpen, bases, readyAt, now }) -> { editLeft: [{ number, ageMs }], failingOpenCount: n }` (open failing-base issues not yet made ready, read from Task 5's `readyAt` Map).
- Produces: `failingDays({ facts, window, bases, readyAt })` (`readyAt`: Task 5's `readyAtOf` Map; `readyAfterMs` = its time − the issue's failing `since`, null when null or not read) -> { mainChanged, machineChanged, issues: [{ number, readyAfterMs|null, rounds, points, itemsKept, keptMs, questions }] } | { notRead }`: episodes are the `waiting` events with base-failed `changed` (`main`/`machine`) to the `cleared` (cause `base-failed`) event; rounds = `base-state.js` `fixRunsOf(dir, repo, issue).length` (kept after the base passes); points = Σ the rows' numeric `points` fields when at least one row carries one, else `null` (printed `points not recorded`, Settled reading 10); items kept = items with a base-failed wait in the episode, kept time = the episode's span; questions = `held` events in the span. `bases.json` unreadable → `{ notRead }` for this row only.
- Produces: `readSandboxCheck({ githubFor, repos, window, passedBases }) -> { since, redBeforeMerge, redWhileBasePassed, redAfterRelease } | { notRead }`: `since` per Settled reading 9; one paged runs read per repository (`repos/{slug}/actions/workflows/engine-test-step.yml/runs?created=>={date}`, call name `'list the runs of a workflow'`, `{ permission: 'actions', level: 'read' }`); red before a merge = distinct pull requests with a failed `pull_request` run in the window; red while the base passed = failed `push` runs on main at a sha the engine recorded passing (`bases.json` pass base and `cleared` events' `base`); red after a release = failed `push` runs on main whose display title starts `chore(main): release`.

- [ ] **Step 1: Write the failing tests**: `two fixRuns rows after the base passed print 2 rounds` (AC); `rows with no points field print points not recorded, rows with points print their sum` (AC); `the check's runs read failing is not read and other rows print` (AC); `red before a merge counts distinct pull requests`; `'list the runs of a workflow' is actions read` (call-permissions test, Proof(auth)); `failingOpenCount counts open issues not yet made ready`.
- [ ] **Step 2: Run** both test files — Expected: FAIL.
- [ ] **Step 3: Implement** the three functions and the call name.
- [ ] **Step 4: Run** — Expected: PASS.
- [ ] **Step 5: Commit** `Work out the failing-base days and the sandbox check row — report-route.js (#7029)`

### Task 8: Render, wire into the report, fixtures and the doc

**Role:** integration

**Files:**
- Modify: `plugin/bin/lib/engine/report-route.js` (`routeLines`)
- Modify: `plugin/bin/lib/engine/report.js` (`figures`, `render`, `runReport`)
- Create: `tests/bin-lib/engine/fixtures/route-walk5.js` (builds the walk-5 engine folder and fake GitHub)
- Create: `tests/bin-lib/engine/fixtures/route-walk5-expected.txt`
- Modify: `tests/bin-lib/engine/fixtures/report-expected.txt`
- Modify: `tests/bin-lib/engine/report-measure.test.js`
- Modify: `docs/engine-setup.md`
- Modify: `docs/engine-files.md` (add `engine report` to the Read-by cell of `scored.json` and `bases.json` where it is not named)
- Modify: `docs/journeys/read-whether-the-engine-is-worth-it-6394.md` (the report journey: add a step that reads the new blocks)
- Test: `tests/bin-lib/engine/report-route.test.js`
- Test: `tests/bin-lib/engine/report.test.js`
- Test: `tests/bin-lib/engine/engine-setup-doc.test.js`

**Interfaces:**
- Produces: `routeLines(routeFig, { safe }) -> string[]`: walk 5's lines, labels verbatim; `state: 'off'` → the one line `the wider route is not on in any repository`; `'unread'` → `the setting's merge could not be read: {reason}`; `'one'` → the one line `the wider route is on in {repo} since {date}; the window opens when it is merged in the second repository` (repo is the slug, date `YYYY-MM-DD`); no medium baseline → baseline row `no baseline for a medium item yet; the bar is not readable` and no verdict on the bar and all-in rows; refused → `baseline-medium.json is not valid ({reason}); the bar is not readable`.
- `figures` gains `route` (all of Tasks 1–7's figures); `runReport` runs the readers with the same `githubFor` as `laneCount`; `render` pushes `routeLines` plus a blank line after the "credential waits" line, before the footer.

- [ ] **Step 1: Write the failing tests**: `the walk-5 folder prints walk 5's blocks` — runReport on `route-walk5.js`'s folder and fake GitHub, the output from the "by route ·" line to the "engine sandbox" row equals `route-walk5-expected.txt` (walk 5's text with the door's need columns of Settled reading 2); `the line in one repository only prints the one line and no other block`; `the example folder: today's lines unchanged and the off line` — `report-expected.txt`'s lines through "credential waits" unchanged, then `the wider route is not on in any repository`; `no medium baseline line` (AC text); `report-measure`: the medium measure beside the small one.
- [ ] **Step 2: Run** `node --test tests/bin-lib/engine/report-route.test.js tests/bin-lib/engine/report.test.js tests/bin-lib/engine/report-measure.test.js` — Expected: FAIL.
- [ ] **Step 3: Implement** `routeLines` and the wiring; build the walk-5 fixture so every figure in walk 5 comes out (31/20/6 merged, 4/3/0 lane, the points and baselines, the guards and the door counts); update `report-expected.txt` with the off line; extend `docs/engine-setup.md`'s report section with the new blocks and where each number comes from (the record's source table) and the new GitHub reads, and pin it in `engine-setup-doc.test.js`.
- [ ] **Step 4: Run** the three files plus `node --test tests/bin-lib/engine/engine-setup-doc.test.js tests/bin-lib/engine/call-permissions.test.js` — Expected: PASS.
- [ ] **Step 5: Commit** `Print the route, door and failing-base blocks in the report — report.js, report-route.js (#7029)`
