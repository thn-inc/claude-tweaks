# One Stamp for Each Route Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the one scoring stamp with one stamp for each route (small, medium), each hashing only its own scored files, keeping every run made on those files, and giving the medium route a bar (`plugin/engine/bar.json`) its stamp met or missed, read by a pure shipped reader (`plugin/bin/lib/engine/stamps.js`).

**Architecture:** `plugin/bin/lib/engine/stamps.js` is pure and shipped: it validates both stamp shapes (`v: 1`, `v: 2`) and the bar, and holds the one closed verdict rule (`judge`) that every reader recomputes from the runs, `against` and the bar. `tools/engine-replay-score/stamp.js` (maintainer-side) owns the scored-files table, the per-route hash of the route's part of the process data and its files, `checkStamp` per route with the four-line message, the `v: 1` legacy branch, and the pure `recordRun`/`attemptRefusal` the tool uses. `tools/engine-replay-score/block.js` renders the score block's stamp lines from the stamp file; `tools/engine-replay-score.js` refuses a third attempt before scoring and writes the route's run after it.

**Tech Stack:** Node 18+ CommonJS, `node:test`, `node:crypto`; no dependencies.

**Spec:** `.claude-tweaks/pipelines/2026-12-12T194113-spec-7009/work/7009-spec.md` (record #7009)

Scope keywords: scored.json, scoredFiles, stampHash, writeStamp, checkStamp, one stamp for each route is not in this release, is not in the stamp

## Global Constraints

- Every test uses fixture runs and a fake `scoreItem`; nothing calls the real score (spec Gotchas: "A score is the maintainer's to start and costs points; every test uses fixture runs and never calls the real score").
- Do not rewrite the committed `plugin/engine/scored.json` by hand; it stays `v: 1` in this change and must still pass `checkStamp` and `readStamps` (AC10).
- `plugin/bin/lib/engine/stamps.js` requires nothing from `tools/` and does no file IO; `tools/engine-replay-score/stamp.js` requires the verdict rule from it (one copy of the rule).
- The bar file, byte for byte: `{ "v": 1, "medium": { "passes": 9, "of": 12, "fixed": "2026-12-11", "beats": "small", "attempts": 2 } }` (pretty-printed with 2-space indent, trailing newline).
- The stamp-test message lines and the block lines are exact copy from the spec (Tasks 2 and 3 quote them); keep the two spaces after `start:`.
- Everything the tool prints passes its path scrubber; no line built here carries a path other than repository-relative ones (`engine-output-path-scrubbing`).
- Governing project skill `engine-replay-harness` (quoted verbatim): "Never edit `scored.json` or its hash by hand, and never weaken `stamp.js` or the stamp test to get green: both are on the project card's guarded list and in `merge-sensitive-paths`." and "The harness writes the stamp only when every item ran." Its sentence "Only the default run (no `--route` or `--items`: the small route on the small items) writes the stamp. A run with `--route medium` or `--items medium` that scores every item still exits 0 and prints `no stamp written: one stamp for each route is not in this release`, so the stamp test stays red; clear it with a default run." is made false by this change and is rewritten in Task 5. `versioned-contract-release-fixture` does not apply: `scored.json` and `bar.json` are not engine examples or `shapes.js` validators.
- "Has this route ever met its bar" is never latched: `evaluateRoute` recomputes every earlier and current entry against the `bar` it is given (in the tool and the stamp test, `plugin/engine/bar.json` as it is in the checkout), so `needs`, `priorSpread`, `everMet` and the attempt rule (`attemptRefusal`, `recordRun`'s `attempt`) all follow today's bar; a stored `verdict` is never read (decided at plan review: a latch would let a stamp keep its privilege after the bar was raised, and the design fixes the bar before the first score).
- Commit messages: `{Verb} {what} — {detail}`.

## Review Focus

1. A `v: 2` stamp with a run missing `passes` or with `of: 0` — `readStamps` must return `{ ok: false }`, never throw; pinned in Task 1 (`readStamps rejects a malformed run`).
2. A medium run whose `of` differs from the bar's `of` — `under its bar` with "a run of 11 items, the bar counts 12"; pinned in Task 1.
3. A stamp file that does not parse when the tool starts — the tool exits 1 before scoring and does not overwrite it; pinned in Task 4.
4. A file under `plugin/engine/briefs/` no row names — the stamp test names it with the add-it-to-a-row line; pinned in Task 2.
5. A scored file edited while the run is going — no stamp written (route-scoped start/end state); pinned in Task 4 by the existing during-run test, updated.

---

### Task 1: The pure reader, the verdict rule and the bar

**Role:** judgment
**Review risk:** high

**Files:**
- Create: `plugin/bin/lib/engine/stamps.js`
- Create: `plugin/engine/bar.json`
- Test: `tests/bin-lib/engine/stamps.test.js`

**Interfaces:**
- Produces (all exported from `stamps.js`):
  - `readStamps(text: string) -> { ok: true, v: 1|2, routes: {[route]: Entry}, history: {[route]: Entry[]} } | { ok: false, error: string }`. A `v: 1` file (`{ note, hash, scored, items, date }`) becomes `routes.small = { hash, scored, legacy: true, runs: [{ date, items: 'small', of: items, passes: null, points: null }] }`, `history: {}`. Any other `v`, a parse error or a wrong field type gives `{ ok: false }`.
  - `Entry = { hash: string, scored: string[], files: {[key]: string}, runs: Run[], attempt?: int, against?: { route, hash, passes, date, of, points, median?, ceilings? } | null, verdict?: string, spread?: number|null, legacy?: true }`.
  - `Run = { date: 'YYYY-MM-DD', items: string, of: int>=1, passes: int>=0|null, points: number|null, median?: number|null, merged?: int, ceilings?: int, cache?: int|null, pass?: string[] }` (`passes: null` only on a legacy entry).
  - `readBar(text: string) -> { ok: true, bar } | { ok: false, error }`; `bar = { v: 1, [route]: { passes, of, fixed, beats, attempts } }` (ints `1 <= passes <= of`, `fixed` a `YYYY-MM-DD` date, `beats` a route name, `attempts >= 1`).
  - `judge({ runs, against, rule, needs, priorSpread }) -> { verdict: 'met'|'under its bar'|'incomplete', spread: number|null, reason: string|null, misses: int[], beats: int[] }` (`misses` = 1-based run numbers under `rule.passes`; `beats` = `passes - against.passes` per run).
  - `evaluateRoute(stamps, bar, route) -> { verdict, spread, reason, misses, beats, needs, needsNext: 1|2, everMet: boolean, attempts: int, entry: Entry|null }` — `verdict` is `'none'` with no current entry, `null` for a route with no rule in `bar`.
  - `routeVerdict(stamps, bar, route) -> { verdict: 'met'|'under its bar'|'incomplete'|'none'|null, short: string|null, runs: Run[], reason: string|null }`; `stamps` is `readStamps`'s result (an `{ ok: false }` gives `none`), `bar` is `readBar`'s `.bar` (or null).
  - `ordinal(n: int) -> string` ('third', 'fourth', … for the block's "A third run" line; numerals past 'tenth').

- [ ] **Step 1: Write the failing tests** in `tests/bin-lib/engine/stamps.test.js`, with a `med(passesList, { against = 3, of = 12, items = 'medium' })` fixture helper building a `v: 2` stamps object, and `BAR` read from `plugin/engine/bar.json`:
  - `AC1.1: runs of 10 and 9 against 3 are met` — `routeVerdict(..., 'medium').verdict === 'met'`.
  - `AC1.2: a third run adds a run and a third run of 8 turns it under its bar` — three runs kept (`runs.length === 3`), verdict `'under its bar'`.
  - `AC2.1: a first medium stamp with one run of 10 is incomplete; with 10 and 8 it is under its bar`.
  - `AC3.1: after a met stamp, a new entry with one run of 9 that beats the comparison by more than the earlier spread is met` (history holds the met entry with runs 10 and 9 vs 3, spread 1; the new entry one run of 9 vs 3); and with one run of 4 vs 3 (beats by 1, spread 1) it is `under its bar`.
  - `AC5.1: runs of 10 and 9 against a small run of 9 are under its bar`, and `judge` returns `beats: [1, 0]`, `spread: 1`.
  - `AC10.1: the committed plugin/engine/scored.json reads through readStamps` (`ok: true`, `v: 1`).
  - `AC11.1: routeVerdict gives none for the medium route on the committed stamp`; and on it the small route gives `verdict: null` and `short` = the committed hash's first 7 characters.
  - `AC13.1: a stored verdict of met whose runs miss the bar gives under its bar` and `AC13.2: raising passes in a bar fixture turns a met stamp under its bar` (bar with `passes: 10` over runs 10 and 9).
  - `AC14.1: a stamp with v 3 gives readStamps ok false and routeVerdict none`; also unparseable text and `'{}'` give `none`, and `routeVerdict` never throws on them.
  - `a medium stamp with no small run on the medium items is under its bar` — reason exactly `the small route has not been scored on the medium items`.
  - `a run of 11 items is under its bar` — reason exactly `a run of 11 items, the bar counts 12`.
  - `a medium run on the small items is under its bar` — reason exactly `a run on the small items, the bar counts medium items`.
  - `readStamps rejects a malformed run` — `passes` missing, `of: 0`, `runs` not an array, `history.medium` not an array: each `{ ok: false }`.
  - `readBar reads plugin/engine/bar.json` — deep-equals the Global Constraints value; `readBar` rejects `passes > of` and a missing `attempts`.
  - `AC18.1: plugin/engine/bar.json and plugin/engine/scored.json are matched by both guarded lists` — `isSensitivePath(p, mergeSensitivePaths)` from `plugin/bin/lib/issues/blast-radius.js` with the policy value read the way `scored-stamp.test.js`'s `readSensitive()` reads it, and `matchesAny(p, card.guarded)` from `plugin/bin/lib/engine/paths.js` over `parseProjectCard`'s `guarded`.
  Proof(public-contract): tests/bin-lib/engine/stamps.test.js reads the committed v1 plugin/engine/scored.json and a v2 fixture through readStamps, asserts routeVerdict returns none (never throws) for v3, unparseable text and a missing route, and asserts the verdict is recomputed from runs, against and bar.json while the stored verdict is ignored — the exact reader contract the door of a later release consumes.
  - `everMet is recomputed against the bar given, never latched` — history holds an entry with runs 10 and 9 vs 3 and stored `verdict: 'met'`; with `BAR` `everMet === true`, `needsNext === 1`; with a bar fixture `passes: 10` the same stamps give `everMet === false`, `needsNext === 2`, and `attemptRefusal` (Task 2) applies the attempt count again.
  - `evaluateRoute counts attempts` — history of two entries with `attempt` 1 and 2 plus no current: `attempts === 2`, `everMet === false`, `needsNext === 2`.

- [ ] **Step 2: Run to see it fail**
  Run: `node --test tests/bin-lib/engine/stamps.test.js`
  Expected: FAIL (Cannot find module '…/plugin/bin/lib/engine/stamps')

- [ ] **Step 3: Implement `stamps.js` and write `plugin/engine/bar.json`.** The rule, closed (spec Deliverable "The verdict"):
  1. `against` missing or its `passes` not an integer → `under its bar`, reason "the small route has not been scored on the medium items" (route names from `rule.beats` and the barred route).
  2. Any run with `items !== route` → `under its bar`, "a run on the {items} items, the bar counts {route} items"; any run with `of !== rule.of` → "a run of {of} items, the bar counts {rule.of}".
  3. `runs.length < needs` → `incomplete` (whatever the runs pass).
  4. `spread` = max − min passes when two or more runs, else `priorSpread` (null → `under its bar`, "no earlier spread to compare with").
  5. `met` when every run has `passes >= rule.passes` and `passes - against.passes > spread`; else `under its bar`.
  `evaluateRoute` walks `history[route]` oldest first then the current entry, recomputing each with `judge` against the bar it is given (never latched, never a stored `verdict`): `needs` is 1 once an earlier entry recomputed `met`, else 2; `priorSpread` is the last met entry's spread. It never reads a stored `verdict`. `attempts` = entries (history + current) carrying an integer `attempt`.

- [ ] **Step 4: Run to see it pass**
  Run: `node --test tests/bin-lib/engine/stamps.test.js`
  Expected: PASS

- [ ] **Step 5: Commit**
  `git add plugin/bin/lib/engine/stamps.js plugin/engine/bar.json tests/bin-lib/engine/stamps.test.js`
  `git commit -m "Add the stamp reader and the medium bar — readStamps, routeVerdict, one closed verdict rule"`

### Task 2: One stamp for each route in stamp.js and the stamp test

**Role:** judgment
**Review risk:** high

**Files:**
- Modify: `tools/engine-replay-score/stamp.js` (whole module: table, route state, check, legacy branch, `recordRun`, `attemptRefusal`, file read/write)
- Modify: `tests/bin-lib/engine/scored-stamp.test.js`
- Create: `tests/engine-replay-score/stamp-routes.test.js`

**Interfaces:**
- Consumes: `readStamps`, `readBar`, `evaluateRoute` from Task 1.
- Produces (exported from `stamp.js`):
  - `STAMP_PATH = 'plugin/engine/scored.json'`, `BAR_PATH = 'plugin/engine/bar.json'`, `ROUTE_ROWS = { small: { files: ['plugin/engine/briefs/implement.md', 'plugin/engine/briefs/review.md'], dirs: ['docs/workers'] }, medium: { files: [], dirs: [] } }` (each row also covers the route's part of `plugin/engine/process.json`).
  - `processPart(proc: object, route: string) -> { route, steps, limits?, shared }` and `canonical(value) -> string` (keys sorted at every depth, no whitespace).
  - `routeState(root, route) -> { hash, scored: string[], files: {[key]: hex} }` — keys: `process.json#{route}` and each existing row file's repo path; throws on a link or an unreadable folder (today's `walk` rule).
  - `stampHash(root, names)` — unchanged (the legacy branch's whole-file hash).
  - `checkStamp(root) -> { ok, errors: string[] }` — `errors` is a flat list of lines.
  - `readStampFile(root) -> { ok: true, stamps: object|null } | { ok: false, error }` (`stamps: null` when the file is absent) and `writeStampFile(root, stamps)` (writes `{ note, v: 2, routes, history }`, 2-space indent, trailing newline).
  - `recordRun(stamps|null, { route, run: Run, state, bar }) -> object` (pure; returns the new `v: 2` stamps).
  - `attemptRefusal(stamps|null, { route, state, bar }) -> string|null`.

- [ ] **Step 1: Write the failing tests.**
  In `scored-stamp.test.js`: `tempRoot()` also copies `plugin/engine/bar.json`; add a `legacyStamp(root)` helper writing today's `v: 1` shape with `stampHash(root, names)`; replace the `writeStamp` uses with `writeStampFile(root, recordRun(null, { route: 'small', run, state: routeState(root, 'small'), bar }))`. Keep and adapt the CRLF, fixed-hash, no-absolute-path, hidden-file, link and unreadable-folder tests. Tests:
  - `AC10.1: the committed stamp passes checkStamp` (kept: `checkStamp(ROOT)` holds).
  - `AC17.1: a v1 stamp whose files changed fails with the legacy first line` — errors deep-equal:
    ```
    scored-stamp · the scored files of the small route changed after its last score
      A score is the maintainer's to start:  node tools/engine-replay-score.js <the replay set> --route small
      This route has no bar: one run on its small items.
      The tool writes plugin/engine/scored.json. Commit it to this pull request. No worker can make this test pass.
    ```
  - `AC17.2: the small route's message names This route has no bar` — a `v: 2` small entry whose latest small run has `points: 0.9`, then an edit to `docs/workers/hooks.md`: line 3 is `  This route has no bar: one run on its small items, under 1 point.` and with `points: 6.3` `  This route has no bar: one run on its small items, about 6 points.`
  - `AC7.1: the failure for a changed medium file is exactly four lines` — fixture: the table's medium row extended in the test through a `rows` override (see Step 3) to `files: ['plugin/engine/briefs/plan.md']`, a met medium entry (two runs 10 and 9 vs 3, `points` 6.3 and 6.1, `history.medium: []`), then append to `plan.md`; errors deep-equal:
    ```
    scored-stamp · plugin/engine/briefs/plan.md changed after the last score of the medium route
      A score is the maintainer's to start:  node tools/engine-replay-score.js <the replay set> --route medium
      The last stamp of this route met its bar: one run, about 6 points.
      The tool writes plugin/engine/scored.json. Commit it to this pull request. No worker can make this test pass.
    ```
  - `AC7.2: the parenthesis is not printed` — no error line includes `(Under its bar`.
  - `AC7.3: under its bar the third line says two runs` — runs 10 and 8: `  The last stamp of this route is under its bar: two runs, about 13 points.` (8's run has `points: 6.4`; 6.4 × 2 = 12.8 → 13); an incomplete entry reads `  The last stamp of this route has not met its bar yet: two runs, …`.
  - `a file no row names is scored by no route` — a new `plugin/engine/briefs/plan.md` with the real table: errors include `plugin/engine/briefs/plan.md is scored by no route: add it to a route's row in tools/engine-replay-score/stamp.js`.
  In `stamp-routes.test.js` (fixture process data with `routes.small`, `routes.medium` naming a `plan` station, a shared `build` station whose steps include one untagged, one tagged `["medium"]`, and a `limits` block keyed by route):
  - `AC6.1: changing implement.md fails the small route's check and not the medium route's`.
  - `AC6.2: changing the medium route's own stations fails the medium check and not the small`.
  - `AC6.3: with no medium entry, changing a medium scored file fails nothing`.
  - `AC12.1: editing an untagged step at a station both routes name stales both`; `AC12.2: editing a step tagged medium, routes.medium or limits.medium stales only medium` (three cases); `AC12.3: editing roundTrips stales both`.
  - `AC1.2: a run on unchanged files adds a run and replaces none` — `recordRun` three times on the same state: `routes.medium.runs.length === 3`, `history.medium.length === 0`.
  - `a run on changed files starts a new entry and moves the old one to the history`, with the new entry's `attempt === 2` while none met, and no `attempt` once an entry met.
  - `AC15.1: a small run on the medium items made after a medium stamp started leaves its against and verdict unchanged`.
  - `a new medium stamp freezes against from the latest small run on the medium items with of equal to the bar's of` — `against` deep-equals `{ route: 'small', hash, passes, date, of, points, median, ceilings }` copied from that run; a later small run on the medium items with other points leaves every field of it unchanged.
  - `AC4.2: the real third attempt is refused` — `history.medium` = [an entry with `attempt: 1` under its bar] and a current medium entry with `attempt: 2` under its bar (built by two `recordRun` calls on two different states, not by hand), then a third, changed state: `attemptRefusal` returns the refusal line; the current entry's own state returns `null`.
  - `AC4.1: with two earlier medium stamps under their bar, a new medium state is refused` — `attemptRefusal` returns exactly `The medium route has had its 2 scored attempts and met its bar in neither. Medium items stay with the session lane in this order.`; the same state as the current entry's hash returns `null`; once any entry met, `null`.
  - `a v1 stamp is read as the small route's entry and the next small run writes v2` — `recordRun(readStamps(v1).… )` gives `v: 2`, the legacy entry in `history.small`.

- [ ] **Step 2: Run to see it fail**
  Run: `node --test tests/bin-lib/engine/scored-stamp.test.js tests/engine-replay-score/stamp-routes.test.js`
  Expected: FAIL (`routeState is not a function` / missing exports)

- [ ] **Step 3: Implement.** Decisions the tests do not fix:
  - `processPart`: `route = proc.routes?.[name]`; `steps` = for each station `s` in that list, each step of `proc.stations[s]` with no `routes` tag or a tag including `name`, keyed `"{s}.{step.step}"` (the rule `routeSteps` in `shapes.js` will hold once Routes as data adds it); `limits = proc.limits?.[name]` only when `proc.limits` exists; `shared` = every top-level key but `routes`, `stations`, `limits`. File hash: sha256 of `normalise(text)`; process key's hash: sha256 of `canonical(part)`; route hash: sha256 over sorted keys framed `"{key}\0{hash}\n"`.
  - `checkStamp(root, { rows = ROUTE_ROWS } = {})`: the `rows` parameter is the test seam for a medium row with files (the shipped row is empty). Order of errors: the parse error alone (as today, `… does not parse or lacks …`) when `readStamps` fails; else "scored by no route" lines, then each route of `rows` in order. A route with no entry is not checked. `v: 1` → legacy branch: fails when the small row's current file list differs from `stamp.scored`, a listed file is missing, or `stampHash(root, stamp.scored) !== hash`. `v: 2` → changed names = keys whose hash differs or that appear on one side only, `process.json#*` shown as `plugin/engine/process.json`, sorted, joined with `, `.
  - Third line: route with no rule → "This route has no bar: one run on its {route} items[, {points}]." Route with a rule → "The last stamp of this route {met its bar | is under its bar | has not met its bar yet}: {one run | two runs}[, {points}]." with runs = `evaluateRoute(...).needsNext`. Points = the latest run on the route's own items × runs needed; `< 0.5` → `under 1 point`, else `about {n} point(s)`; omitted when that run's `points` is null. The bar comes from `readBar` over `BAR_PATH` (absent → no rule). A `bar.json` that is present but does not parse or fails `readBar` is never read as "no rule": `checkStamp` returns that error alone, `scored-stamp · plugin/engine/bar.json cannot be read: {error}` (test: `a bar.json that does not parse fails the stamp test with a named line`).
  - `recordRun`: same hash as the current non-legacy entry → append the run; else move the current entry (legacy included) to `history[route]` and start `{ hash, scored, files, runs: [run] }`; for a route with a rule also `attempt` (count + 1) while `!everMet`, and `against` from the `rule.beats` route's current entry then its history, newest first: the latest run with `items === route` and `of === rule.of`, as `{ route: rule.beats, hash: thatEntry.hash, passes, date, of, points, median, ceilings }` — that run's own fields copied (frozen), so a later small run appended to the same small entry never changes what the block prints for the comparison — or `null` (no such run: the stamp is `under its bar` with "the small route has not been scored on the medium items" and still counts as an attempt, as the spec's closed rule says; Task 5's documents tell the maintainer to run `--route small --items medium` first). Then store the advisory `verdict` and `spread` from `evaluateRoute` on each barred route's current entry.
  - Delete `writeStamp` and `scoredFiles` (no other caller after Task 4; prove with `git grep -n -w -E "writeStamp|scoredFiles" -- tools tests plugin` after Task 4).

- [ ] **Step 4: Run to see it pass**
  Run: `node --test tests/bin-lib/engine/scored-stamp.test.js tests/engine-replay-score/stamp-routes.test.js tests/bin-lib/engine/stamps.test.js`
  Expected: PASS

- [ ] **Step 5: Commit**
  `git add tools/engine-replay-score/stamp.js tests/bin-lib/engine/scored-stamp.test.js tests/engine-replay-score/stamp-routes.test.js`
  `git commit -m "Hash and check one stamp for each route — per-route process part, runs, legacy v1 branch"`

### Task 3: The score block's stamp lines

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `tools/engine-replay-score/block.js`
- Test: `tests/engine-replay-score/block.test.js`

**Interfaces:**
- Consumes: `evaluateRoute`, `ordinal` (Task 1).
- Produces: `runOf(lines, { date, items, of, weightsRead }) -> Run` (`passes` = lines with `pass === true`; `points` = sum when `weightsRead` and any numeric, else null; `median` likewise; `merged` = `mergedTests === 'passed'`; `ceilings` = lines with `ceilings > 0`; `cache` = the cache share percent; `pass` = item names that passed), and `renderBlock({ …today's args, stamps?, bar? })` — with `stamps` (a `v: 2` or normalized `v: 1` object) the block adds the stamp lines; without, it is today's block unchanged.

- [ ] **Step 1: Write the failing tests** (keep today's tests unchanged):
  - `AC8.1: the block after a met medium score` — stamps with small entry `4c1e9a2…` (a run `items: 'medium'`, 3 of 12, points 3.7, median 0.31, ceilings 9) and medium entry `9d07b31…` (runs 10 and 9 of 12, points 6.3 and 6.1, median 0.52 on the current run, merged 8 and 8, cache 12, against passes 3), `route: 'medium'`, `size: 'medium'`: the output contains, in this order, exactly these lines (the "pieces used" lines belong to a later part and are not printed):
    ```
    replay score · 2026-12-20 · 12 medium items · this score cost 16.1 points (the small route 3.7 · the medium route 12.4)
                                            run 1        run 2        points per item (median)
    today's small route, scored once        3 of 12      -            0.31     9 items ended at the ceiling
    medium route: plan, one task a visit    10 of 12     9 of 12      0.52     12% of what visits were sent was read from another visit's cache
    spread between the two runs             1 item
    the merged change's own tests, laid over    8 of 12      8 of 12      printed, not part of the bar
    the bar, fixed on 2026-12-11            9 of 12 in every run kept            met
    beats the small route by more than the spread, in every run kept             met (by 7 and by 6)
    the set: 29 items (17 small, 12 medium), under version control
    stamps in the release: the small route 4c1e9a2 · the medium route 9d07b31 (2 runs kept)
    ```
  - `AC9.1: the block after a medium score under its bar` (runs 10 and 8, attempt 1) contains these lines, in order:
    ```
    the bar, fixed on 2026-12-11            9 of 12 in every run kept            not met (run 2)
    stamps in the release: the small route 4c1e9a2 · the medium route 9d07b31 (2 runs kept, under its bar)
      The door of this release gives no medium item to the engine. A third run on the same files cannot change that.
      Change the route (a brief, a limit) and score the changed route with two runs, or leave medium items
      with the session lane. This was attempt 1 of 2: if the changed route misses its bar too, medium items
      stay with the session lane in this order. Parts of an order and the rest of this order do not wait for it.
    ```
    and its medium row starts with `medium route: plan, one task a visit    10 of 12     8 of 12      0.52`.
  - `AC2.2: the under-the-bar lines say attempt 1 of 2 from bar.json` — with a bar fixture `attempts: 3` they say `attempt 1 of 3`.
  - `the last attempt under its bar says medium items stay` (attempt 2 of 2): the lines after the stamps line are `  The door of this release gives no medium item to the engine. A third run on the same files cannot change that.` then `  This was attempt 2 of 2: medium items stay with the session lane in this order.` then `  Parts of an order and the rest of this order do not wait for it.`
  - `an incomplete medium stamp` — bar line ends `not met yet (1 of 2 runs kept)`, stamps line ends `(1 run kept, incomplete)`, no spread line.
  - `a small route block adds only the stamps line` — today's five lines, then `stamps in the release: the small route 4c1e9a2`.
  - `runOf counts passes, points, merged and ceilings` over `walk0()`.

- [ ] **Step 2: Run to see it fail**
  Run: `node --test tests/engine-replay-score/block.test.js`
  Expected: FAIL

- [ ] **Step 3: Implement.** Layout decisions: the verdict column of the bar and beats lines starts at character 77 (`"the bar, fixed on …".padEnd(40) + "9 of 12 in every run kept".padEnd(37)`; the beats label `.padEnd(77)`); one run column per kept run, at least two; the small row in a medium block is printed from the fields frozen in `against` (its `passes`, `median` and `ceilings` note), never looked up in the small entry; "spread between the two runs" for two runs, "spread between the {n} runs" for more, omitted for one; bar value: `met`, `not met (run k)` / `not met (runs k and m)` for runs under `rule.passes`, `not met yet ({n} of {needs} runs kept)`, or `not met ({reason})`; beats value `met (by a and by b)` / `not met (by …)`; stamps line names each route with an entry (`short` = first 7 of its hash) and, for a barred route, `({n} run(s) kept[, under its bar | , incomplete])`; the under lines take the ordinal of runs kept + 1, "two runs" or "one run" from `needsNext`, and `attempt {attempt} of {rule.attempts}`, with the last-attempt variant when `attempt === rule.attempts` and no "This was attempt" sentence when the entry has no `attempt`. Header cost for a medium block = `against.points` + the sum of the medium entry's runs' points, "-" when any is null.

- [ ] **Step 4: Run to see it pass**
  Run: `node --test tests/engine-replay-score/block.test.js`
  Expected: PASS

- [ ] **Step 5: Commit**
  `git add tools/engine-replay-score/block.js tests/engine-replay-score/block.test.js`
  `git commit -m "Print the score block's stamp lines — runs, spread, bar, beats, stamps, under-the-bar"`

### Task 4: The tool writes per route and refuses a third attempt

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `tools/engine-replay-score.js` (header comment, `scoredState`, run flow, exit codes)
- Test: `tests/engine-replay-score/cli.test.js`

**Interfaces:**
- Consumes: `routeState`, `readStampFile`, `writeStampFile`, `recordRun`, `attemptRefusal`, `ROUTE_ROWS`, `BAR_PATH`, `STAMP_PATH` (Task 2); `readBar` (Task 1); `runOf`, `renderBlock` with `stamps`/`bar` (Task 3).

- [ ] **Step 1: Write the failing tests** (`checkout()` also copies `plugin/engine/bar.json`; replace the "a run other than small items on the small route writes no stamp" test and the `stamp.items` assertions):
  - `AC16.1: the refusal of a third attempt happens before the fake scoreItem is called once` — a stamp fixture with two medium history entries (attempts 1 and 2, both under) and a `routes.medium` in the process data (via `withRoutes` and a harness-replayable station list): `run([set, '--route', 'medium'])` exits 1, `scored === 0`, stderr includes the refusal line, and `AC4.1`: the stamp file is byte-identical afterwards and the home directory holds nothing.
  - `AC16.2: the real third attempt is refused before scoring` — the fixture of Task 2's `AC4.2` (one history entry with `attempt: 1`, a current entry with `attempt: 2`, both under), the medium route's files changed: exit 1, `scored === 0`, stderr includes the refusal line, the stamp file byte-identical.
  - `a bar.json that does not parse stops the run before scoring` — exit 1, `scored === 0`, stderr `engine-replay-score.js: plugin/engine/bar.json cannot be read; no stamp written`, the stamp file unchanged.
  - `AC2.1: --route small --items medium keeps the run in the small route's entry` — exit 0, `routes.small.runs[0].items === 'medium'`.
  - `a default run writes a v2 stamp with one small run` — exit 0, `checkStamp(root).ok`, `v === 2`, `routes.small.runs[0]` has `of: 3`, `passes: 3`, `date: '2026-12-02'`.
  - `a second default run on unchanged files keeps two runs`.
  - `a stamp file that does not parse stops the run before scoring` — exit 1, `scored === 0`, stderr `engine-replay-score.js: plugin/engine/scored.json cannot be read; no stamp written`, file unchanged.
  - `a route with no row writes no stamp` — the `other` route test: stderr includes `no stamp written: the route other has no row in tools/engine-replay-score/stamp.js`.
  - `AC12.1` (existing block test): the printed block equals `renderBlock` given the written stamp and bar.
  - keep the during-run-change and unreadable-file tests green on the route-scoped state.

- [ ] **Step 2: Run to see it fail**
  Run: `node --test tests/engine-replay-score/cli.test.js`
  Expected: FAIL

- [ ] **Step 3: Implement.** After the route and station checks: read the bar (`readBar` over `BAR_PATH`; absent → null; present but `{ ok: false }` → `ScoreError('plugin/engine/bar.json cannot be read; no stamp written')`, exit 1 before scoring), read the stamp file (`{ ok: false }` → `ScoreError('plugin/engine/scored.json cannot be read; no stamp written')`), take `startState = routeState(root, route)` for a route in `ROUTE_ROWS`, and when `attemptRefusal(...)` returns text, print it and exit 1 before the sandbox, replay-set and scratch steps. After the items: a route with no row prints the no-row line and exits 0; otherwise check the end state as today, build `run = runOf(printed, { date, items: wanted, of: total, weightsRead })`, re-read the stamp file, `writeStampFile(root, recordRun(stamps, { route, run, state: endState, bar }))`, and print the block from the written stamp (block printing moves after the write; a failed write prints the block without the stamp lines, as today). Rewrite the header comment's stamp sentences to the new behavior and drop "one stamp for each route is not in this release".

- [ ] **Step 4: Run to see it pass**
  Run: `node --test tests/engine-replay-score/cli.test.js tests/engine-replay-score/block.test.js tests/engine-replay-score/stamp-routes.test.js tests/bin-lib/engine/scored-stamp.test.js`
  Expected: PASS; then `git grep -n -w -E "writeStamp|scoredFiles" -- tools tests plugin` prints nothing.

- [ ] **Step 5: Commit**
  `git add tools/engine-replay-score.js tests/engine-replay-score/cli.test.js`
  `git commit -m "Write each route's run and refuse a third attempt — engine-replay-score"`

### Task 5: Documents and the harness skill

**Role:** integration

**Files:**
- Modify: `docs/engine-files.md` (the `plugin/engine/scored.json` bullet near line 431; add a `plugin/engine/bar.json` bullet beside it)
- Modify: `docs/engine-setup.md` (the scoring paragraph at line 164)
- Modify: `docs/journeys/score-the-briefs-on-the-replay-set-6390.md` (lines 20 and 83, and a step on runs, attempts and the message)
- Modify: `docs/plugin-structure.md` (line 20's `plugin/engine/` entry: bar.json and the per-route stamp; line 196's engine-replay-score entry: stamp per route; and the `plugin/bin/lib/engine/` module list: `stamps.js`)
- Modify: `.claude/skills/engine-replay-harness/SKILL.md` (the scoring-stamp section)
- Test: `tests/bin-lib/engine/engine-files-doc.test.js`, `tests/bin-lib/engine/engine-setup-doc.test.js` (run, not edited)
- Waived plugin/engine/scored.json: read only — Task 1's AC10.1/AC11.1 tests and Task 2's AC10.1 test read the committed v1 stamp; nothing in this change writes it (the tool writes it only when the maintainer scores).
- Waived plugin/engine/process.json: read only — Task 2's tests copy it into temp roots; no scored file changes here.
- Waived tests/bin-lib/engine/engine-setup-doc.test.js: run in Task 5 Step 3, not edited.
- No change (scope-keyword hits outside this mechanism): `plugin/bin/lib/verify/stamp.js`, `plugin/bin/verify.js`, `tests/bin-lib/verify/stamp.test.js`, `tests/bin-lib/verify/cli-scoped-pass-anchor.test.js`, `tests/acceptance-packet-cli.test.js` (the verification runner's own pass stamp, a different stamp); `docs/plans/2026-12-01-engine-replay-score-ledger.md` and `docs/superpowers/specs/2026-12-10-factory-v7-slice-4-the-full-route/{design,evidence,storyboard}.md` (history and the design this change implements).
- No change: `docs/journeys/draw-the-engine-route-6522.md:46` (a change to `process.json` still changes the stamp of the route whose part changed; the sentence stays true), `docs/journeys/set-up-the-engines-first-repository-6389.md:74,95`, `plugin/skills/build/docs-sync.md:22`.

- [ ] **Step 1: Edit the documents.** Say: one stamp for each route; what each row covers (the route's part of `process.json`, its briefs, `docs/workers/` for the small route only — a named risk for medium items); a run cannot be thrown away (same files add a run); two runs for a route that never met its bar, one after; at most `attempts` (2) scored medium attempts before the first switch-on, the tool's refusal line; `bar.json`'s fields and that a reader recomputes the verdict from it; the stamp test's four-line message; `--route small --items medium` is the comparison run, scored before a medium attempt starts (a medium stamp started without it is under its bar and still spends an attempt); the committed stamp stays `v: 1` until the next score writes `v: 2`, which must happen before a change to the process data that adds the medium route (a `v: 1` stamp hashes the whole file).
- [ ] **Step 2: Sweep the old behavior in three forms**
  Run: `git grep -n -i -e "one stamp for each route is not in this release" -e "only the default run" -e "is not in the stamp" -- . ':!.claude-tweaks/pipelines' ':!docs/superpowers/plans' ':!docs/plans/*-ledger.md' ':!docs/superpowers/specs'`
  Expected: no output. (Control: on the base, `git grep -n -F "one stamp for each route is not in this release" HEAD~6 -- docs/engine-setup.md` matches line 164.)
- [ ] **Step 3: Run the doc tests**
  Run: `node --test tests/bin-lib/engine/engine-files-doc.test.js tests/bin-lib/engine/engine-setup-doc.test.js tests/bin-lib/engine/scored-stamp.test.js`
  Expected: PASS
- [ ] **Step 4: Commit**
  `git add docs/engine-files.md docs/engine-setup.md docs/journeys/score-the-briefs-on-the-replay-set-6390.md docs/plugin-structure.md .claude/skills/engine-replay-harness/SKILL.md`
  `git commit -m "Describe one stamp for each route — bar.json, runs, attempts, the stamp test's message"`
