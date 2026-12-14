# Acceptance comment on the medium route Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** On the medium route, the engine's acceptance question (and the stand-in's comment, which shares `factLines`) prints the route line with tasks, a points continuation line and a wrapped numbered plan line, in walk 1's drawn order; a small item's comment stays byte-identical.

**Architecture:** `report.js` gains `itemPoints({ dir, events })` (the only module allowed to weigh tokens). `accept.js` gains a medium branch in `routeLine`, a pure `planLines(titles)` wrapper, and `gather`/`factLines` wiring that reads `plan.json` (through `plan.js` `readPlan`) and the points (through `report.itemPoints`). Everything is keyed on the last `planned` event's `route === 'medium'`.

**Tech Stack:** Node 18+ CommonJS, `node --test`.

**Spec:** `.claude-tweaks/pipelines/2026-12-14T124116-spec-7025/work/7025-spec.md`; design: `docs/superpowers/specs/2026-12-10-factory-v7-slice-4-the-full-route/storyboard.md` lines 159-178 (walk 1's comment).

Scope keywords: itemPoints, planLines

## Global Constraints

- A small item's comment is byte-identical to today's: `tests/bin-lib/engine/accept.test.js` (and every other `tests/bin-lib/engine/accept-*.test.js`) passes with no edit to its expected values.
- `plugin/bin/lib/engine/accept.js` must not contain the tokens `pointsOf`, `validateWeights` or `weights.json` (outside comments too — keep them out entirely); `tests/bin-lib/engine/report.test.js` "AC14.1" must still pass.
- Route line on medium, exactly: `Medium route · {S} stations, {T} tasks, {trips}, {restarts} · {W} workers` then a separate line `  · {P} points` (P = `points.toFixed(2)`) or `  · points not known` when points are `null`.
- On the medium route only, the trip reason `finding` reads `a finding`; every other reason keeps `-` → space.
- `T` = the `task.of` of the LAST event (file order) whose `task` is an object with an integer `of`; 0 when none (`0 tasks`). Never read from `plan.json`.
- Plan line: `The plan: 1 {title} · 2 {title} · ...`; each title → `holds.publicWords(s.scrub, title)` (that is scrub → `redactOrWithhold` → `holds.modelWords`), `null` → `plan.CANNOT_SHOW` (`'a text that cannot be shown'`, the placeholder `scrubPlan` already stores — plan-review answer 2, Reading B, so the comment shows one wording), then `files.collapse(t, 80)`. Wrapped at 110 characters (indent counted), two-space indent on each continuation line, breaking only at a space and never directly after a `·` (each `·` stays on the line of the task number after it). This reproduces walk 1's drawing exactly (see Task 2's test). The record's Deliverable said "breaking only before a ·"; the drawing (AC1) breaks inside a title at a space — this plan follows AC1 (plan-review answer 1, Reading A) and the record body was corrected to match.
- Plan line left out entirely when `plan.json` is missing, does not validate, `admit.json` cannot be read, or any read throws; the rest of the comment unchanged.
- The "Review:" line wording on the medium route is NOT this record's (#7024) — do not touch it.
- `plugin/bin/lib/engine/**` is guarded (merge stops for the maintainer) — no workaround.

## Review Focus

1. A title entirely withheld by redaction (`publicWords` → null) — expect the placeholder `plan.CANNOT_SHOW` (`'a text that cannot be shown'`), never an empty `3 ` entry. (Task 3 test.)
2. `plan.json` present but invalid, or `admit.json` absent — expect no plan line and no throw; the route line still shows the task count. (Task 3 test.)
3. `weights.json` present but invalid JSON or failing `validateWeights` — expect `  · points not known`. (Task 1 test for `itemPoints` returning null.)
4. A title carrying `@someone` — expect the posted line neutralized (`holds.quiet` already runs over the whole body; assert `@\u200B`). (Task 3 test.)
5. The stand-in's comment (`standInComment`) on a medium item prints the same route/points/plan lines. (Task 3 test.)

---

### Task 1: `report.itemPoints`

**Files:**
- Modify: `plugin/bin/lib/engine/report.js` (add function after `readJson`, ~line 168; add to `module.exports` line 1041)
- Test: `tests/bin-lib/engine/report.test.js` (append tests near the end)

**Interfaces:**
- Produces: `itemPoints({ dir, events }) -> number | null` — reads `path.join(dir, 'weights.json')` through `readJson(files.readText(...), shapes.validateWeights)`; not `ok` → `null`; else the sum of `weigh(events, weights).perEvent` points over every event (a number, 0 when no event has a worker block).
- NOTE: record #7023 (built in parallel, stacked under this branch) adds the same export with the same contract. If #7023's `itemPoints` is already in `report.js` when you start (`grep -n itemPoints plugin/bin/lib/engine/report.js`), do not add a second one: only add the tests below that are missing.

- [ ] **Step 1: Write the failing tests** (reuse the file's `ev`, `worker`, `M`, `EXAMPLE_WEIGHTS` helpers; a temp dir via `fs.mkdtempSync(path.join(os.tmpdir(), 'item-points-'))`)
  - `itemPoints: weighs the given events with the engine folder's weights` — write `EXAMPLE_WEIGHTS` to `dir/weights.json`; events = two `finished` events with sonnet workers; assert `report.itemPoints({ dir, events })` equals the sum of `report.weigh(events, EXAMPLE_WEIGHTS).perEvent` points (`Math.abs(a-b) < 1e-9`) and is `> 0`.
  - `itemPoints: no weights file is null` → `strictEqual(..., null)`.
  - `itemPoints: a weights file that is not valid is null` — `'{}'` and `'not json'` both → `null`.
  - `itemPoints: events with no worker block weigh 0` → `0`.
- [ ] **Step 2: Run** `node --test tests/bin-lib/engine/report.test.js` — Expected: FAIL (`report.itemPoints is not a function`).
- [ ] **Step 3: Implement `itemPoints`** in `report.js` per Interfaces; export it.
- [ ] **Step 4: Run** `node --test tests/bin-lib/engine/report.test.js` — Expected: PASS, including "AC14.1" (AC6.1: `accept.js` neither reads the weights file nor names `pointsOf`).
- [ ] **Step 5: Commit** `git add plugin/bin/lib/engine/report.js tests/bin-lib/engine/report.test.js` + `git commit -m "Add report.itemPoints — an item's points from the engine folder's weights (#7025)"`

### Task 2: the medium route line and the plan lines (pure)

**Files:**
- Modify: `plugin/bin/lib/engine/accept.js` — `routeLine` (lines 82-101), new `planLines` after it; export `planLines` (`module.exports`, line 943)
- Create: `tests/bin-lib/engine/accept-medium.test.js`

**Interfaces:**
- Produces: `routeLine(events, route, { points } = {}) -> string` — unchanged output for any route other than `'medium'` (the third argument is ignored there). On `'medium'` it returns the route line, then `'\n'`, then the points line (Global Constraints wording); `points` `undefined`/`null` → `points not known`.
- Produces: `planLines(titles: string[] | null) -> string[]` — `[]` for `null` or `[]`; otherwise the wrapped plan block (Global Constraints), titles taken as given (the caller cleans them).
- Algorithm for `planLines` (not determined by the tests alone): words = `['The', 'plan:']`, then for task i (0-based) the title's words split on `/\s+/`, the first prefixed `${i + 1} ` and, for i > 0, `· ` before that (so `'· 2 the'` is one unbreakable word); greedy fill: append `' ' + word` while the line stays ≤ 110 characters, else start a new line `'  ' + word`.

- [ ] **Step 1: Write the failing tests** in `accept-medium.test.js` (`'use strict'`, `node:test`, `node:assert`, require `plugin/bin/lib/engine/accept` the way `accept.test.js` line 15 does). Event helper: `const ev = (kind, f = {}) => ({ kind, repo: 'acme/widgets', item: 7, ...f })`; worker events: `ev('finished', { station: 'build', step: 'task', worker: { model: 'sonnet', tokens: {...} } })`; planned: `ev('planned', { route: 'medium', stations: ['plan','build','test','review','merge','land','accept'] })` (6 stations less accept — adjust the list so 6 remain); trips: `ev('sent-back', { to: 'build', reason: 'tests-failed' })`, `ev('sent-back', { to: 'build', reason: 'finding' })`; task fields: `task: { n: 5, of: 5 }`.
  - `medium route line: stations, tasks, trips with "a finding", workers, points` — 10 worker events (the last with `task: { n: 5, of: 5 }`), the two trips, no restart, `points: 0.58` →
    `'Medium route · 6 stations, 5 tasks, 2 trips back (tests failed, a finding), no restart · 10 workers\n  · 0.58 points'`
  - `medium route line: points null reads "points not known"` → second line `'  · points not known'`.
  - `AC4.1: a medium item with one tests-failed trip reads "1 trip back (tests failed)"` → contains `'1 trip back (tests failed)'`.
  - `medium route line: T is the latest task.of, a note's task included` — events with `task.of` 5 then a later one with `task.of` 6 → `'6 tasks'`; no task field anywhere → `'0 tasks'`.
  - `small route line is unchanged and ignores points` — planned `route: 'small'`, a `finding` trip → `'Small route · 5 stations, 1 trip back (finding), no restart · 3 workers'` (no newline) even with `{ points: 1 }`.
  - `plan lines: walk 1's five titles wrap as drawn` — titles `["the filter's parser", 'the report reads it', 'the summary line', "the journey document's example", 'the tests for a bad date']` → exactly
    `["The plan: 1 the filter's parser · 2 the report reads it · 3 the summary line · 4 the journey document's", '  example · 5 the tests for a bad date']`
  - `plan lines: 12 titles print every title, no line over 110, no line ending in "·"` — 12 titles of ~60 chars; assert each `${n} ` number 1..12 appears, `every(l => l.length <= 110)`, `!l.endsWith('·')`, continuation lines start with `'  '`.
  - `plan lines: none for null or no tasks` → `[]`.
- [ ] **Step 2: Run** `node --test tests/bin-lib/engine/accept-medium.test.js` — Expected: FAIL.
- [ ] **Step 3: Implement** `routeLine`'s medium branch and `planLines` per Interfaces; export `planLines`.
- [ ] **Step 4: Run** `node --test tests/bin-lib/engine/accept-medium.test.js tests/bin-lib/engine/accept.test.js` — Expected: PASS.
- [ ] **Step 5: Commit** `git add plugin/bin/lib/engine/accept.js tests/bin-lib/engine/accept-medium.test.js` + `git commit -m "Print the medium route line and the plan lines — tasks, a finding, points (#7025)"`

### Task 3: the medium comment, composed in the drawn order

**Files:**
- Modify: `plugin/bin/lib/engine/accept.js` — `factLines` (lines 118-140) gains a `plan = []` parameter inserted in `tail` right after the route line; `gather` (lines 237-308) computes `points` and `plan` on the medium route and passes `routeLine(events, undefined, { points })`; new requires `./report` (for `itemPoints`) and `./plan` (for `readPlan`, `doneWhenLines`).
- Test: `tests/bin-lib/engine/accept-medium.test.js` (append); `tests/bin-lib/engine/accept.test.js` (run unchanged — AC5.1)

**Interfaces:**
- Consumes: Task 1's `report.itemPoints({ dir, events })`; Task 2's `routeLine(events, route, { points })` and `planLines(titles)`; `plan.js` `readPlan(itemDir, { doneWhenCount })` (null when missing, throws when invalid) with `doneWhenCount = doneWhenLines(checkpoint.readAdmit(itemDir).issue.body).length`.
- Produces: `gather(...)` result gains `plan: string[]` (`[]` off the medium route or when unread); `factLines({ ..., plan })`. Order of `tail`: route line (with its points line), plan lines, What changed, Decided, (worker lines spliced as today), Review, Left-for-you lines (#7019, spliced as today), readings, guarded, branch.
- Rules: only when the last `planned` event's `route === 'medium'`: `points = report.itemPoints({ dir: s.dir, events })` (a throw → `null`); titles from `readPlan` cleaned per Global Constraints, `planLines(cleaned)`; any throw or a missing plan/admit → `plan: []`. Neither read touches the mark (`unread`/`failed`) — they are display-only. Off the medium route neither `itemPoints` nor `readPlan` is called.
- Check `report.js` and `plan.js` do not require `accept.js` (no cycle): `node -e "require('./plugin/bin/lib/engine/accept')"` must load.

- [ ] **Step 1: Write the failing tests.** Build a fake state for `accept.gather(s, cp, 1)` + `accept.questionText(...)`: `dir` = temp engine folder holding `events.jsonl` (one JSON event per line, `repo: 'acme/widgets'`, `item: 7`) and `weights.json` (`plugin/engine/examples/weights.json`'s text); `itemDir` = temp folder holding `plan.json` (`{ v: 1, tasks: [{ n, title, files: ['a.js'], doneWhen: [1], tests: [], after: [], needs: [] }, ...] }`) and `admit.json` (shape as `checkpoint.readAdmit` reads it — copy from an existing fixture, e.g. grep `admit.json` in `tests/bin-lib/engine/run-item-plan.test.js`; its issue body needs at least one done-when line so `doneWhenLines` counts ≥ 1); `s = { dir, itemDir, slug: 'acme/widgets', number: 7, github: { host: 'github.test' }, scrub: (t) => t }`; `cp = { pr: 44, mergeCommit: '3fa91c2' + '0'.repeat(33), guardedTouched: [] }`. A missing card/findings is fine (gather tolerates it). Choose worker tokens so `itemPoints` is a known value, and assert the printed number equals `report.itemPoints(...).toFixed(2)`.
  - `AC1: a medium item's question reads as walk 1 draws it` — events: planned medium (6 stations less accept), 10 worker events with `task.of` 5, a `tests-failed` and a `finding` trip; plan with walk 1's five titles. Assert the body's lines from index 0: the two "Built by the engine" lines, then `'Medium route · 6 stations, 5 tasks, 2 trips back (tests failed, a finding), no restart · 10 workers'`, `'  · {P} points'`, the two plan lines exactly as Task 2's walk-1 test, then a line starting `'What changed:'`; and the Review line comes before the readings/guarded lines, the verdict block after.
  - `AC2.1: with no weights file the points line reads "  · points not known"`.
  - `AC3.1: a plan of 12 tasks prints every title, wrapped, and no line of the comment's plan block is longer than 110 characters` (through `gather`).
  - `AC4.2: with no plan.json the comment has no plan line and its route line still shows the task count`; also `an invalid plan.json — no plan line, no throw` (e.g. `{ v: 2 }`).
  - `a title withheld by redaction prints the placeholder` — use a title `publicWords` withholds (look at `plugin/bin/lib/walkthrough/redact.js` for a pattern that withholds, e.g. a token-shaped secret) → `plan.CANNOT_SHOW` (`'a text that cannot be shown'`).
  - `a title with @someone is neutralized` → the posted plan line contains `'@\u200Bsomeone'`.
  - `a title over 80 characters is cut` → `files.collapse`'s cut form appears, not the full title.
  - `the stand-in's comment prints the same route, points and plan lines` — `accept.standInComment(s, facts, 1, 'mark')` with `facts = gather(...)` contains the same three-plus lines.
  - `a small item reads no plan and no points` — planned `route: 'small'` with a `plan.json` present: no line starts `'The plan:'`, no `points` line.
- [ ] **Step 2: Run** `node --test tests/bin-lib/engine/accept-medium.test.js` — Expected: FAIL (no plan line / no points line in the composed body).
- [ ] **Step 3: Implement** per Interfaces.
- [ ] **Step 4: Run** `node --test tests/bin-lib/engine/accept-medium.test.js tests/bin-lib/engine/accept.test.js tests/bin-lib/engine/accept-stand-in.test.js tests/bin-lib/engine/accept-edit-left.test.js tests/bin-lib/engine/report.test.js` — Expected: PASS with no edit to existing expected values (AC5.1: for a small item the composed comment equals today's text for the same inputs).
- [ ] **Step 5: Commit** `git add plugin/bin/lib/engine/accept.js tests/bin-lib/engine/accept-medium.test.js` + `git commit -m "Compose the medium acceptance comment — points and plan in the drawn order (#7025)"`
