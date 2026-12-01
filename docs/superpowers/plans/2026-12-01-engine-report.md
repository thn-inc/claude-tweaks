# Record #6394: `engine report` — the measure and its guards — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add `engine report`, which reads the machine's `events.jsonl`, `weights.json` and `baseline.json` from the engine's folder and prints the measure (median weekly points per merged small item against a bar of one fifth of the v6 baseline) and its guards, with no write anywhere.

**Architecture:** One new module, `plugin/bin/lib/engine/report.js`, split into pure stages: `readEvents` (parse and validate lines), `itemFacts` (per-item state and the period), `weigh` (points through `baseline.js`'s `pointsOf`, the one points function), `guards` (each guard's figures), `render` (the text). An I/O shell, `runReport(args, deps)`, reads the three files and makes one read-only GitHub list call per repository through the injected `deps.createGithub`. `plugin/bin/engine.js` gains one `VERBS` row.

**Tech Stack:** Node 18+ CommonJS, `node --test`, `gh api` through the engine's `createGithub` helper (`plugin/bin/lib/engine/claim.js`), injected.

**Spec:** `.claude-tweaks/pipelines/2026-12-01T054216-record-6394/work/6394-spec.md` (record #6394), with `docs/superpowers/specs/2026-11-28-factory-v7-slice-2-the-skeleton/storyboard.md` section 15 and `docs/engine-files.md`. Where the storyboard and the shipped examples or `docs/engine-files.md` differ, the shipped files stand (spec Gotchas, last bullet).

## Global Constraints

- The plugin payload is `plugin/` only; tests under `tests/`. Repo-relative paths only in anything committed. The repository is public: no local paths, account names or person names in code, fixtures or commit messages.
- Points are computed in exactly one function: `pointsOf(tokens, weights)` in `plugin/bin/lib/engine/baseline.js`. `report.js` calls it and never multiplies a token count by a weight itself. Only `report.js` reads `weights.json` under `plugin/bin/` (it validates with `validateWeights` from `shapes.js`).
- The report writes nothing: not to GitHub (no `--method` other than GET, no `-f`/`-F`/`--field`/`--input`), not to `events.jsonl`, not to any file in the engine's folder.
- Events validate with `validateEvent(event, { process })` from `shapes.js`; the kind set is `EVENT_KINDS`. A line that is not JSON, or a known kind that fails the validator, is malformed; an object whose `kind` is not in `EVENT_KINDS` is an unknown kind. Both are counted and named in the footer, never dropped silently and never stop the report.
- Text read from a file is split on `\r?\n` (`parseEventLines` already does this and strips a BOM).
- Worker steps and the setup measurements come from the process data (`shapes.loadProcess()`): `workerSteps(proc)` names them (`build.implement`, `review.read`); `proc.fit.fixedLoad` and `proc.fit.trialRewrittenShare` (optional, 0..1) are the setup figures. No number the process data holds is written in the code.
- Thresholds: the period is 20 loop items or 28 days; "fewer than ten merged items" (merged loop items of the period, named items excluded) prints "too few items to read the bar"; a baseline with `thin: true` prints the baseline as thin and the bar as not readable. Use `THIN_BELOW` and `median` from `baseline.js` rather than a second copy.
- `plugin/bin/engine.js` is edited by four sibling parts at once (#6385, #6386, #6388, #6392): edits there are additive only — one `require` line and one `VERBS` row; `USAGE`, `run` and `once` are not touched.
- Commit style: `{Verb} {what} — {detail}`, imperative, no conventional-commit prefix; end each commit message with the session trailer the dispatcher gives you.

Governing project skills, quoted. `bin-source-scan-conformance` (applies to Task 2's scan test, which reads `plugin/bin/**/*.js` as text): "Import it: `const { stripComments, stripperVerdict, STRIPPER_VERDICT_MESSAGES } = require('./helpers/strip-comments');`. From a `tests/bin-lib/` suite the path is `../helpers/strip-comments`." · "A scan reports `misparsed` and `unparseable` as an offender, with `STRIPPER_VERDICT_MESSAGES[verdict]` as the text." · "A new suite that imports the stripper is itself a caller, and two hand-written lists must name it by test-file stem: the header comment of `tests/helpers/strip-comments.js` and `parse-signal-discipline` item 15. ... Add the stem to both lists in the commit that adds the suite. If the suite reads a source file as text, read it through `readText` from `tests/helpers/read-skill.js`, not a raw `fs.readFileSync`" · "Before a task that adds a `plugin/bin` module is called done, run the impact-selected set (`npm test`), not only the module's suites". `gh-api-module-pattern` (applies to the lane count's GitHub read): the injectable-runner seam — the GitHub helper comes in through `deps.createGithub`, never required in `report.js`, and tests pass a fake. `windows-checkout-test-parity` (applies to reading `events.jsonl`): CRLF input reads the same as LF; a CRLF copy of the example events gives the same report. `engine-crash-and-signal-tests` does not apply: the report adds no move, checkpoint or event write.

## Review Focus

- An events file with lines out of time order (the example file has two): every "after" rule (held → decided, paused → resumed, started → end) must use `at` order, not file order.
- An events file with no `mode: loop` item yet (only named items, or empty, or missing): the report prints "the loop has taken no item yet", zeros and dashes, and the named block — never throws or divides by zero.
- A `weights.json` that parses but fails `validateWeights`, or a `baseline.json` that fails `validateBaseline`: named in the output and treated as absent, never used.
- A worker block whose `byModel` names a model `weights.json` has no full entry for: a "no weight for {model}/{kind}" line per kind with tokens, and those tokens add no points.
- GitHub unreadable (no credential: `createGithub` or `api` throws; or `api` returns a failure): the lane line prints the engine's count and "v6 session lane: not read", and the report still exits 0.

---

### Task 1: Read the events and work out each item's state and the period

**Role:** integration
**Review risk:** high (decision logic)

**Files:**
- Create: `plugin/bin/lib/engine/report.js`
- Test: `tests/bin-lib/engine/report.test.js`

**Interfaces:**
- Produces: `readEvents(text: string, { process }) -> { events: Event[], malformed: { line, error }[], unknown: { line, kind }[], read: number }` — `events` holds the valid known events (each the parsed object plus `line`), sorted by `at` then `line` (stable); `read` is the count of non-blank lines.
- Produces: `itemFacts(events: Event[]) -> Facts` where `Facts = { now: string|null, period: { start, end, firstDate } | null, loop: ItemFact[], named: ItemFact[], loopKeys: Set, items: Map<key, ItemFact> }` and `ItemFact = { key: 'owner/name#n', repo, number, mode: 'loop'|'named', takenAt, inPeriod: boolean, merged, heldNow, waitingAccept, stopped, takenOut, events: Event[] }`.
- Produces: `DAY_MS`, `PERIOD_ITEMS = 20`, `PERIOD_DAYS = 28` exported constants.

Rules (spec Gotchas, verbatim where they define a word):
- `key` is `${repo}#${item}`; events with a null `item` belong to no item.
- An item's mode is its first `planned` event's `mode`; an item with no `planned` event is not taken (it can still have `refused` events).
- `now` is the latest `at` among valid events (null when none).
- The period: start = `at` of the first `planned` with `mode: loop`; it holds the first 20 loop items by `planned` time, and ends at the earlier of the 21st loop item's `planned` time and start + 28 days. `inPeriod` is true for a loop item whose `planned` time is before the end. Named items never count toward the 20.
- Merged: a `finished` event with `station: 'merge'`, `step: 'land'`, `outcome: 'passed'`.
- Held now: a `held` event at a station other than `accept` with no `decided` or `stopped` event of that item after it.
- Waiting at Accept: a `held` event at `accept` with no `decided` or `stopped` event after it.
- Stopped: a `stopped` event, or a `decided` event with `decision: 'stop'` — counted once per item.
- Taken out: a `decided` event with `decision: 'take-out'`.

- [ ] **Step 1: Write the failing tests** in `tests/bin-lib/engine/report.test.js` with an `ev(kind, fields)` helper that builds a valid v2 event (`v: 2`, a unique `key`, `repo: 'o/r'`, `order: null`, `account: 'a1'`), and one test, `real writer`, that writes its events through `events.appendEvent({ dir, event, now, account })` into a temp folder and reads the file back, so at least one fixture is the real writer's output:
  - `AC7.1: a malformed line is counted and named` — text with one valid event, one `not json`, one valid-JSON `finished` missing `outcome`: `malformed.length === 2`, each with its 1-based `line` and an `error` string; `events.length === 1`.
  - `an unknown kind is counted and named apart` — `{"kind":"nudged",...}`: `unknown` is `[{ line, kind: 'nudged' }]`, `malformed` is empty.
  - `events are put in time order` — two events written newer-first come back oldest-first.
  - `CRLF reads as LF` — the example file (`plugin/engine/examples/events.jsonl`) with `\n` replaced by `\r\n` gives the same `events` keys as the LF text.
  - `the period counts from the first loop item and named items are apart` — a named item planned first, then 3 loop items: `period.start` is the first loop `planned` time; `loop.length === 3`; `named.length === 1`.
  - `the period ends at the 21st loop item` — 21 loop items one minute apart: the 21st has `inPeriod: false`, the first 20 `true`.
  - `the period ends at 28 days` — loop items at day 0 and day 29: the second has `inPeriod: false`.
  - `item states follow the spec's words` — one item per state: merged (`merge/land passed`); held at merge with nothing after (`heldNow`); held at merge then `decided` merge (not `heldNow`); held at `accept` with nothing after (`waitingAccept`); `stopped` event and also a `decided` stop on the same item (`stopped` true, counted once); `decided` take-out (`takenOut`).
  - `held then decided is judged in time order, not file order` — the `decided` line comes first in the file with a later `at`: the item is not `heldNow`.
  - `no loop item yet` — only a named item: `period === null`, `loop` empty, no throw; empty text: `now === null`.

- [ ] **Step 2: Run to verify they fail**

Run: `node --test tests/bin-lib/engine/report.test.js`
Expected: FAIL (`Cannot find module` for `plugin/bin/lib/engine/report`).

- [ ] **Step 3: Implement `readEvents` and `itemFacts` in `plugin/bin/lib/engine/report.js`**

Use `shapes.parseEventLines` for splitting and JSON; for each parsed object: if `kind` is not in `EVENT_KINDS` (and the object is an object), push to `unknown`; else run `validateEvent(event, { process })` and push the first error (all errors joined by `; `) to `malformed` when it fails. Header comment: what the module reads, that it writes nothing, and that points come only from `baseline.pointsOf`.

- [ ] **Step 4: Run to verify they pass**

Run: `node --test tests/bin-lib/engine/report.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add plugin/bin/lib/engine/report.js tests/bin-lib/engine/report.test.js
git commit -m "Add the report's event reader and item states — period, merged, held, stopped (#6394)"
```

### Task 2: Weigh the tokens with the one points function, read the inputs, and pin it by a scan

**Role:** integration
**Review risk:** high (decision logic: which model keys are weighted, the byModel/model fallback)

**Files:**
- Modify: `plugin/bin/lib/engine/report.js`
- Modify: `plugin/bin/lib/engine/baseline.js` (export `weightedKeys` beside `pointsOf`; nothing else changes)
- Modify: `tests/helpers/strip-comments.js` (header caller list: add the stem `report`, placed as that list orders its stems)
- Modify: `.claude/skills/parse-signal-discipline/SKILL.md` (item 15's caller list: add `report`)
- Test: `tests/bin-lib/engine/report.test.js`

**Interfaces:**
- Consumes: `Event`, `ItemFact` from Task 1.
- Produces: `blockTokens(worker) -> { [weightKey]: { input, output, cacheWrite, cacheRead } }` — keyed by `familyOf(id) || id` over `worker.byModel` when it is an object with at least one key, else by `worker.model`.
- Produces: `weigh(events: Event[], weights: object|null) -> { perEvent: Map<Event, { points: number|null, tokens: number, byKind: {input,output,cacheWrite,cacheRead} (points per kind, or tokens per kind when weights is null) }>, unweighted: string[] }` — `points` is `pointsOf(blockTokens(worker), weights)` for every event that carries a `worker` block (`finished` and `interrupted`); `tokens` is the sum of the four kinds; `unweighted` is the sorted, de-duplicated list of `"{model}/{kind}"` for each key `weightedKeys` excludes and each kind with tokens above 0 under it. Per-kind points use `pointsOf` on a one-kind copy of the tokens (the other kinds zeroed), so no weight multiplication happens outside `pointsOf`.
- Produces: `readInputs(dir: string, { readText = files.readText }) -> { eventsText: string, weights: { ok: object } | { missing: true } | { invalid: string }, baseline: { ok: object } | { missing: true } | { invalid: string } }` — `weights.json` validated with `validateWeights`, `baseline.json` with `validateBaseline`; a file that does not parse is `invalid` with the parse message; a missing `events.jsonl` is `''`.

- [ ] **Step 1: Write the failing tests**
  - `points come from pointsOf: a sonnet block with 1,000,000 output tokens weighs 0.8` with the example weights (`plugin/engine/examples/weights.json`).
  - `byModel keys are weighed by family` — `byModel: { 'claude-opus-4-1': {...1e6 output} }` with alias `model: 'sonnet'` weighs as opus (1.35).
  - `a model with no full weight entry adds no points and is named` — `byModel: { 'claude-haiku-4': { input: 10, output: 0, cacheWrite: 0, cacheRead: 5 } }`: `points === 0`; `unweighted` deep-equals `['haiku/cacheRead', 'haiku/input']`.
  - `no weights: tokens only` — `weigh(events, null)` gives `points: null` and `byKind` in tokens.
  - `inputs: missing, invalid and valid files` — temp folder: none present → `{ missing: true }` for both and `eventsText === ''`; `weights.json` = `{}` → `invalid` naming the validator's errors; `baseline.json` = `not json` → `invalid`; the example weights → `ok`.
  - `AC5.1: points are computed in one function only` — a scan over every `.js` file under `plugin/bin/` and `tools/` (walk with `fs.readdirSync`, read each with `readText` from `tests/helpers/read-skill.js`; names are repo-relative): with `stripComments(raw)` (literals kept), flag any file whose text names `validateWeights` other than `plugin/bin/lib/engine/report.js`, `plugin/bin/lib/engine/shapes.js` and `tools/engine-baseline.js` (allowed by name in an `ALLOWED` map with its reason: it computes the baseline with the same weights, storyboard 15 — spec Planning Decisions), and any file whose text names `pointsOf` other than `plugin/bin/lib/engine/report.js` and `plugin/bin/lib/engine/baseline.js`; push `stripperVerdict(raw, stripped)` non-`ok` results as offenders with `STRIPPER_VERDICT_MESSAGES[verdict]`. Assert offenders deep-equal `[]`, a floor of at least 100 files walked, that `report.js` names both `validateWeights` and `pointsOf`, and that every `ALLOWED` entry names an existing file. Go-red self-test: the same matcher on the planted text `const { validateWeights } = require('./shapes');` under the name `plugin/bin/lib/engine/status.js` yields one offender, and on `/* validateWeights */` yields none.

- [ ] **Step 2: Run to verify they fail**

Run: `node --test tests/bin-lib/engine/report.test.js`
Expected: FAIL (`weigh is not a function`).

- [ ] **Step 3: Implement `blockTokens`, `weigh`, `readInputs`; export `weightedKeys` from `baseline.js`; add the stem `report` to the two caller lists**

- [ ] **Step 4: Run to verify they pass**

Run: `node --test tests/bin-lib/engine/report.test.js tests/bin-lib/engine/baseline.test.js tests/strip-comments-callers-twin.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add plugin/bin/lib/engine/report.js plugin/bin/lib/engine/baseline.js tests/bin-lib/engine/report.test.js tests/helpers/strip-comments.js .claude/skills/parse-signal-discipline/SKILL.md
git commit -m "Weigh the report's tokens through pointsOf alone — one points function, pinned by a scan (#6394)"
```

### Task 3: Work out the measure and the guards

**Role:** judgment
**Review risk:** high (decision logic)

**Files:**
- Modify: `plugin/bin/lib/engine/report.js`
- Test: `tests/bin-lib/engine/report.test.js`

**Interfaces:**
- Consumes: `readEvents`, `itemFacts`, `weigh` (Tasks 1-2).
- Produces: `figures({ facts, weighed, weights, baseline, process }) -> Figures`, where `weights` and `baseline` are `readInputs`'s tagged results (`{ ok } | { missing: true } | { invalid: string }`), unwrapped inside `figures` (the invalid message feeds the notice text). `Figures` is a plain object every render line reads from (no text in it but the notices), with these fields:
  - `header`: `{ firstDate, taken, day, byRepo: [[bareName, count]], merged, waitingAccept, held, stopped, takenOut, models: [[step, value]], modelsUnchanged: boolean, weightsDate|null }` — `day` = whole days from period start to `now`, plus 1, capped at 28; `models` from the period's first loop `planned` event's `models`; `modelsUnchanged` true when every in-period loop `planned` carries deep-equal `models`.
  - `measure`: `{ median: number|null, unit: 'points'|'tokens', baseline: { median, records, date, rule } | null, bar: number|null, verdict: 'met'|'missed'|null, notices: string[] }` — `median` over merged in-period loop items' totals (points, or tokens when weights are absent); `bar` = baseline median ÷ 5; `verdict` is set only when weights, a non-thin baseline and at least `THIN_BELOW` merged items are all present (`met` when `median <= bar`). `notices`, in this order, each only under its condition: `'no weights file: tokens only'` (missing, or invalid — then `'weights.json is not valid ({error}): tokens only'`), `'too few items to read the bar'` (fewer than ten merged in-period loop items), `'the baseline is thin: {n} records; the bar is not readable'` (baseline `thin: true`), then a fourth, `'the baseline was weighed with other weights ({baseline.weights} against {weights.measured}); the bar is not readable'`, when both files are valid and `baseline.weights !== weights.measured` (spec Planning Decisions) — `verdict` is then null too.
  - `guards`: `totalSpend` (sum over every worker event of every in-period loop item, held and stopped included, ÷ merged; null with no merged item) and its `verdict` against the same bar; `questions` (`held` events of in-period loop items ÷ merged); `refused` (`{ count, of, byReason: [[reason, n]] }` — refused events in `[period.start, period.end)` of items that are not named items, each item once under its latest reason; `of` = distinct items with a `refused` or a loop `planned` event in that window); `time` (`{ working, waitingForYou, waitingForTokens, paused, nothingToTake }` as whole percentages, by the rule below); `dearestItem` (`{ key, points, tripsBack }`), `dearestStep` (the largest single worker event's points); `starts` (`{ median, most }` of `started` events of worker steps per merged item); `tripsBack` (`[[reason, n]]` of `sent-back` events of in-period loop items, in the order `tests-failed`, `ci-red`, `convention-not-read`, `finding`, `change`, `conflict`, zero counts left out); `byKind` (`[[step, [[kind, pct]] sorted by pct desc]]` per worker step); `rewritten` (`{ pct, trialPct|null }` — sum of `rewritten` over `finished` worker blocks ÷ sum of their `input + cacheWrite + cacheRead`, and `process.fit.trialRewrittenShare × 100`); `firstTurn` (`[[step, median firstTurn]]` per worker step, plus `fixedLoad` = `process.fit.fixedLoad`); `accepted` (`{ withoutChange, answered, waiting }` — answered = items with a `decided` event at station `accept`; without a change = those whose decision is `accept` with no `change` decision of that item before it; waiting = waiting at Accept); `gap` (`{ held, of }` = in-period loop items with a `held` event of `reason: 'gap'`, of taken).
  - `named`: `{ count, median }` — named items taken, median over the merged ones (points, or tokens without weights).
  - `engineMerged`: `Set<'owner/name#n'>` of merged items, loop and named, whose `merge/land` event falls in `[period.start, min(period.end, now)]`; the render's engine count is its `.size`.
- Time split rule (spec Gotchas, verbatim): "every moment from the loop's first item to the report's "now" is counted once, in the first of these that holds: paused (between a pause and its resume); working (a step is running); waiting for tokens (a worker step waits on the allowance and nothing runs); waiting for you (nothing runs and at least one question is open); nothing to take (the rest)." Intervals, all in `at` order and clipped to `[period.start, now]`: paused = a `paused` event to the next `resumed` (else `now`); working = a `started` event to the next event of the same item whose kind is `finished`, `interrupted`, `sent-back`, `held` or `stopped` (else `now`); waiting for tokens = a `waiting` event with reason `tokens` or `no-allowance` to the next non-`waiting` event of the same scope (same item; for a null item, any event of that repo; for a null repo, any event); a question is open from a `held` event to that item's next `decided` or `stopped` (else `now`). Sweep the sorted interval boundaries and give each segment to the first class that holds. A zero-length span gives all-null percentages.

- [ ] **Step 1: Write the failing tests** (fixtures built with `ev`, weights from the example file, a baseline object built with `median`/`THIN_BELOW` from `baseline.js` and passed through `validateBaseline` in the test so it is a real shape)
  - `AC2.1: named items are not in the median` and `AC2.2: named items are printed apart` — 10 merged loop items of 0.1 points each and 2 merged named items of 5 points: `measure.median` is 0.1; `named` is `{ count: 2, median: 5 }`.
  - `AC3.1: a held item is in the total spend` and `AC3.2: a held item is not in the median` — 10 merged loop items of 0.1 and one held loop item of 1.0: `median` 0.1; `totalSpend` = 2.0 ÷ 10 = 0.2. Same with a `stopped` item.
  - `AC4.1: too few items` — 9 merged: notice present and `verdict` null; 10 merged: notice absent and `verdict` set.
  - `AC4.2: thin baseline` — `thin: true` (9 records): notice present, `verdict` null; 10 records: absent.
  - `AC4.3: tokens only` — weights null: notice `'no weights file: tokens only'`, `unit: 'tokens'`; weights present: no such notice; weights `{ invalid }`: the invalid notice.
  - `notices print in order` — all three conditions at once: notices are exactly in the order no weights, too few items, thin baseline.
  - `a baseline weighed with other weights is not read` — baseline `weights: '2026-11-01'`, weights `measured: '2026-11-28'`, 10 merged, not thin: the fourth notice is present and `verdict` null; the same dates: absent.
  - `the bar: met and missed` — baseline median 1.0 (bar 0.2), 10 merged at 0.1 → `met`; at 0.3 → `missed`.
  - `the loop's time is split by the rule` — a 100-minute fixture: paused 0-10, a step running 10-40 (with a question open 20-60 overlapping), a tokens wait 60-70, nothing after: paused 10, working 30, waiting for tokens 10, waiting for you 20, nothing to take 30.
  - `refused at admit counts each item once under its latest reason` — item A refused `blocked` then `not-small`, item B refused `blocked`, item C planned loop: `{ count: 2, of: 3, byReason: [['blocked', 1], ['not-small', 1]] }`.
  - `trips back by reason, in the report's order, zeros left out`.
  - `accepted without a change` — one item `decided` accept; one `decided` change then accept; one waiting at Accept: `{ withoutChange: 1, answered: 2, waiting: 1 }`.
  - `rewritten share and first turn` — two finished blocks: `rewritten` 100 of 10,000 context tokens → `pct` 1; `trialPct` from `process.fit.trialRewrittenShare`; `firstTurn` medians per step and `fixedLoad` from `process.fit.fixedLoad`.

- [ ] **Step 2: Run to verify they fail**

Run: `node --test tests/bin-lib/engine/report.test.js`
Expected: FAIL (`figures is not a function`).

- [ ] **Step 3: Implement `figures` in `report.js`**

- [ ] **Step 4: Run to verify they pass**

Run: `node --test tests/bin-lib/engine/report.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add plugin/bin/lib/engine/report.js tests/bin-lib/engine/report.test.js
git commit -m "Work out the report's measure and guards — median, bar, notices, time split, spend (#6394)"
```

### Task 4: Render the report, count small items by lane, and register `engine report`

**Role:** integration
**Review risk:** high (decision logic: which issues count for the v6 lane, and each GitHub failure read as "not read")

**Files:**
- Modify: `plugin/bin/lib/engine/report.js`
- Modify: `plugin/bin/engine.js` (additive: one `require` line beside the others, one `report` row in `VERBS`)
- Modify: `tests/bin-lib/engine/engine-cli.test.js:753` (the verb-table assertion: `once` and `report` present, each with a `run` function and a `usage` string; do not assert the exact key list, which the sibling parts also extend)
- Create: `tests/bin-lib/engine/fixtures/report-expected.txt`
- Test: `tests/bin-lib/engine/report.test.js`

**Interfaces:**
- Consumes: everything above.
- Produces: `render({ figures, readResult, unweighted, lanes }) -> string` (lines joined with `\n`, ending in `\n`); `laneCount({ github, repos: string[], since: string, until: string, engineMerged: Set<key> }) -> { v6: number } | { v6: null }`; `runReport(args: string[], deps) -> Promise<number>`; `USAGE = 'usage: engine report'`.
- `engine.js` row: `report: { run: report.runReport, usage: report.USAGE }` where `const report = require('./lib/engine/report');`.

The text (labels padded to 46 columns as in storyboard 15; numbers: points `toFixed(3)`, percentages whole, token counts with `toLocaleString('en-US')`, an absent number `—`):

```
items the loop took since its first on {firstDate} · {taken} of 20 · day {day} of 28
  {bareName} {count} · …
  merged {n} · waiting at Accept {n} · held {n} · stopped {n} · taken out {n}
  models: {step} {value} · … · {unchanged in the period | changed in the period}
  weights of {measured}                                   (absent: the first notice line stands here instead)

  median weekly points per merged item        {x}         (tokens only: "median tokens per merged item")
  baseline: v6 session lane, small records    {median}    computed once on {date}: {records} records' transcripts,
                                                          largest value per message, the same weights;
                                                          that lane also plans, documents and reviews in full
  counting rule: {rule}
  the bar: at most one fifth of the baseline  {bar}       {met so far | missed so far | not read}
  {each notice, one per line, in order}

guards · read these with the bar; none of them is in the median
  total spend ÷ merged items                  {x}    every worker and try, held and stopped items included{ · also under the bar | · over the bar}
  questions asked of you per merged item      {x}    every hold and every acceptance question
  refused at admit                            {count} of {of} small, ready, granted: {reason words} {n} · …
  the loop's time                             working {p}% · waiting for you {p}% · waiting for tokens {p}% · paused {p}% · nothing to take {p}%
  dearest item · dearest single step          {x} (#{n}, {k} trips back) · {y}
  worker starts per merged item               median {m} · most {k}
  trips back, by reason                       {words} {n} · …      (none: "none")
  points by kind of token                     {step}: {kind words} {p}% · …   (one line per worker step, later steps aligned under the first)
  context written again, not read from cache  {p}% of context tokens (the events' `rewritten`; the trial worker at setup: {q}%)
  first turn of a worker                      {step} {n} · … tokens (fixed load at setup: {n})
  accepted without a change                   {a} of {b} answered · {c} waiting
  held for a gap                              {a} of {b}
  old merge check on the merged diffs         not run yet: it is run once, when the period ends

small items merged in the period, by lane     engine {n} · v6 session lane {k | not read}
named by the maintainer, not counted above    {n} items, median {x}

events read {n} · malformed {m} · of an unknown kind {u}
  line {l}: {error}                    (one per malformed line, error collapsed to 160 characters)
  line {l}: kind {kind} is not one the report knows
  no weight for {model}/{kind}         (one per unweighted entry)
points are worked out here only, from the events' tokens and weights.json; the baseline is not shown on the hub
```

Reason words: a reason with its `-` read as a space (`body-too-long` → `body too long`); trips back use the spec's words — `tests-failed` "tests failed", `ci-red` "CI red", `convention-not-read` "a convention not read", `finding` "a finding", `change` "your change", `conflict` "a conflict with main". Kind words: `input` "input", `output` "output", `cacheWrite` "cache write", `cacheRead` "cache read". With no loop item the first line is `the loop has taken no item yet` and the period lines are left out; the guard lines still print with `—`. No baseline file: `baseline: no baseline.json yet; the bar is not readable`; an invalid one: `baseline: baseline.json is not valid ({error}); the bar is not readable`.

The old merge check line is fixed text in this part: the verdict file is written by the part "End the period and delete the v6 driver on keep" (#6395), which adds its reading.

Lane count: for each repository among the period's items, one call `github.api(['--paginate', `repos/${slug}/issues?state=closed&labels=size:low&since=${since}&per_page=100`, '--jq', '.[] | select(.pull_request == null) | {number, closed_at, state_reason}'])`; parse each stdout line as JSON; count issues with `state_reason === 'completed'` and `closed_at` in `[since, until]` that are not in `engineMerged`. A thrown error (no credential), a result with a non-null `failure` or `status`, or an unparseable line → `{ v6: null }` for the whole line.

`runReport(args, deps)`: any argument → print `USAGE`, return 2. Engine folder from `lock.engineDir(deps.env)` (its error message printed, return 2). `readInputs`, `readEvents` with `shapes.loadProcess()`, `itemFacts`, `weigh`, `figures`, then the lane count with `deps.createGithub({ host: 'github.com' })` (thrown → not read) — skipped (not read) when there is no period — then `deps.stdout(render(...))`, return 0.

- [ ] **Step 1: Write the failing tests**
  - `AC1.1: the report computed from the example events matches the checked-in output` — temp engine folder holding a copy of `plugin/engine/examples/events.jsonl` and `plugin/engine/examples/weights.json` and a `baseline.json` built in the test from ten records (points 0.40 … 0.58, `date: '2026-12-08'`, `rule: RULE`, `weights: '2026-11-28'`, `thin: false`, `skipped: []`, validated with `validateBaseline`); `runReport([], deps)` with a fake `createGithub` whose `api` returns two closed-completed `size:low` issues in the period: stdout equals `tests/bin-lib/engine/fixtures/report-expected.txt` byte for byte, exit 0. Generate the fixture once from the implementation, then read it line by line against the example events and correct the code (not the fixture) for any line that does not follow the spec's rules. The shipped example events are not extended: they are a shared example other repositories copy (`docs/engine-files.md`, Versions and change), and they hold no `merge/land` event, no `held` at accept, no `gap` hold and no `change` decision, and only item 7001 has a `planned` event. So the expected output shows 0 merged, the median and bar as `—` with the too-few-items notice, and zero or `—` on the guards those kinds feed. That is accepted for AC1; every guard line's arithmetic is covered by Task 3's own fixtures.
  - `AC6.1: the report writes nothing to GitHub` — every recorded `api` argv names no `--method` (or only `GET`) and none of `-f`, `-F`, `--field`, `--raw-field`, `--input`.
  - `AC6.2: the report writes nothing to the events file` — the engine folder's listing and every file's bytes are the same before and after `runReport`.
  - `GitHub unread: the lane line says so` — `createGithub` throws: the line reads `engine {n} · v6 session lane not read`, exit 0; `api` returns `{ failure: 'x' }`: the same.
  - `AC4.4: each notice line appears only under its condition` — three renders (no weights file; 9 merged; thin baseline) each contain their notice once; a render with weights, 10 merged and a full baseline contains none of the three strings.
  - `no loop item yet renders without throwing` — an engine folder with no files: exit 0, first line `the loop has taken no item yet`.
  - `engine report takes no argument` — `run(['report', 'x'], deps)` prints `usage: engine report` and returns 2.
  - In `engine-cli.test.js`, the verb-table test now asserts `once` and `report` are present with a `run` function and a `usage` string.

- [ ] **Step 2: Run to verify they fail**

Run: `node --test tests/bin-lib/engine/report.test.js`
Expected: FAIL (`runReport is not a function`). The changed `engine-cli.test.js` assertion fails too until the `VERBS` row lands; it is run in Step 4.

- [ ] **Step 3: Implement `render`, `laneCount`, `runReport`, `USAGE`; add the `require` and the `VERBS` row to `engine.js`; write the expected-output fixture**

- [ ] **Step 4: Run to verify they pass, then the impact-selected set**

Run: `node --test tests/bin-lib/engine/report.test.js tests/bin-lib/engine/engine-cli.test.js`
Expected: PASS.
Run: `npm test > "$PIPELINE_RUN_DIR/evidence/task4-npm-test.txt" 2>&1; echo exit=$?` (create the folder first with `mkdir -p`)
Expected: `exit=0`.

- [ ] **Step 5: Commit**

```bash
git add plugin/bin/lib/engine/report.js plugin/bin/engine.js tests/bin-lib/engine/report.test.js tests/bin-lib/engine/engine-cli.test.js tests/bin-lib/engine/fixtures/report-expected.txt
git commit -m "Add engine report — the measure, its guards and the small items by lane (#6394)"
```

## Spec coverage

| Spec item | Task |
|---|---|
| Deliverable: header (items, out of 20, day of 28, per repository, states, models, weights' date) | 3 (`header`), 4 (render) |
| Deliverable: the measure, baseline with how it was got, bar, three notices | 3, 4 |
| Deliverable: every guard line | 3, 4 |
| Deliverable: small items by lane; named items apart | 3 (`engineMerged`, `named`), 4 (`laneCount`) |
| Deliverable: held or stopped in total spend, not in median | 3 (AC3) |
| Deliverable: tests and the checked-in expected output | 1-4, 4 (AC1) |
| AC1.1 | Task 4 |
| AC2.1, AC2.2 | Task 3 |
| AC3.1, AC3.2 | Task 3 |
| AC4.1-AC4.4 | Tasks 3 and 4 |
| AC5.1 | Task 2 |
| AC6.1, AC6.2 | Task 4 |
| AC7.1 | Task 1 (counted), Task 4 (named in the footer) |
