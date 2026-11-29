# Engine File Shapes Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Pin every file shape the engine, the machine agent and the hub must agree on as versioned example files under `plugin/engine/`, each checked by one validator in `plugin/bin/lib/engine/shapes.js`, with a fit test over the process data and a document of the decided shared-file paths.

**Architecture:** One CommonJS module (`plugin/bin/lib/engine/shapes.js`) exports one pure validator per shape (each returns `{ ok, errors }`), the closed vocabularies they enforce (event kinds, required fields, frozen field types), a minimal reader for the project card's flat YAML subset, and the fit arithmetic. The example files and the process data are plain data under `plugin/engine/`; tests under `tests/bin-lib/engine/` read them. `docs/engine-files.md` restates the closed vocabularies for the other two repositories, pinned equal to the code by a test.

**Tech Stack:** Node 18+ built-ins only (`node:fs`, `node:path`, `node:test`, `node:assert`); CI runs Node 20. No new dependency.

**Spec:** `.claude-tweaks/pipelines/2026-11-29T192453-record-6382/work/6382-spec.md` (record #6382). Normative source for every key: `docs/superpowers/specs/2026-11-28-factory-v7-slice-2-the-skeleton/storyboard.md` sections 1, 3 to 13 and "Who owns what".

Scope keywords: plugin/engine, bin/lib/engine, engine-files

## Global Constraints

- No engine logic: no lock, no admit, no worker launch, no merge. This part ships data, validators, tests and documents only.
- No new dependency; this repository adds none. `'use strict'`, CommonJS, Node built-ins only.
- A shape only ever gains fields: add new beside old, never rename. Every validator accepts unknown extra fields.
- Versions: `v` on events, checkpoints, findings, weights and allowance; `card` on the project card; `CARD {n}` as the handoff card's first line; `version` on the process data. A validator accepts any integer ≥ 1 (including one larger than it knows) and rejects a missing or non-integer one.
- An existing field's type and meaning are frozen: `FIELD_TYPES` in `shapes.js` pins each known field's allowed types, every validator enforces it on present fields, and a test checks every example field against it.
- Nothing in engine code or process data may be specific to one repository: a value that differs per repository belongs on the project card.
- The fit rule: for each worker step, `fixedLoad + brief tokens + ceil(handoffCard chars / 3) + Σ ceil(material limit chars / 3)` must be strictly less than `context / 2`. Each character count is divided by 3 and rounded up separately. The first version's recomputed sums are 30,703 of 60,000 for `implement` and 34,035 of 40,000 for `read` (the spec's 30,710 and 34,040 are rounded prose; the test recomputes and trusts neither).
- Text read from a tracked file is split on `/\r?\n/` (governing skill `windows-checkout-test-parity`, quoted): "When code parses text it reads from a tracked file (a workflow, a skill's markdown, a decisions log), add a CRLF case beside the LF one. Build it from the same string with `.replace(/\n/g, '\r\n')`, so the two cases differ only in line endings" and "The usual fix is to split on `/\r?\n/` or write `\r?\n` in the regex. Watch for a `$` anchor after `split('\n')`: each line keeps its trailing `\r`, and `.` does not match `\r`". The handoff card's 4,000-character limit counts the text with `\r\n` normalised to `\n`.
- Prose restating a code vocabulary is pinned equal (governing skill `prose-code-twin-pin`, quoted): "If a twin exists, does a conformance test pin the two equal? … a test that asserts full equality between the two sides … the prose table parsed row-for-row against the imported constant when the vocabulary's canonical form lives in the prose itself. Either shape is a real pin; a test only asserting that individual literal strings are *present* somewhere is not".
- Go-red controls run the same assertion function the positive test runs, against mutated input, and expect it to throw (factor the assertions into one function both tests call).
- Tests stay sized like neighbours such as `tests/bin-lib/driver/*.test.js`. Run each task's own test file directly (`node --test tests/bin-lib/engine/<file>.test.js`); never run the whole `npm test` inside a task.
- This repository is public: example files use only the storyboard's picture values; no local paths, account names or person names.
- Other governing skills checked and not applicable: `lib-module-split` (no module is split or moved), `bin-source-scan-conformance` (no test reads `plugin/bin` source as text), `gh-api-module-pattern` (nothing shells out).

## Review Focus

1. A Windows checkout (`core.autocrlf=true`) turns every example into CRLF text: `events.jsonl`, `handoff-card.txt` and `project-card.yml` must still parse and validate, and a card of exactly 4,000 LF characters must not become over-limit as CRLF. Tests: CRLF cases in Tasks 2 and 3.
2. A version written as a string (`"v":"2"`), a fraction (`2.5`) or zero must be rejected, while `v: 3` (newer than known) must pass. Tests: Task 2's version cases, Task 3's per-shape version cases.
3. The project card reader must fail loudly on YAML it does not support (a tab indent, a block scalar `|`, a flow map `{a: 1}`), never return a silently wrong object, and must keep a `#` inside a quoted value. Tests: Task 3's reader cases.
4. A blank or trailing line in `events.jsonl` is skipped, and a malformed line is reported with its 1-based line number, never thrown as a bare `SyntaxError`. Test: Task 2's `parseEventLines` cases.
5. A worker step's `finished` event without a `worker` block must fail, while a code step's `finished` event without one passes; a `finished` event for a step the process data does not know is not assumed to be a code step. Test: Task 2's worker-block cases.

---

### Task 1: Process data, its validator, and the fit test

**Role:** integration
**Review risk:** high

**Files:**
- Create: `plugin/engine/process.json`
- Create: `plugin/bin/lib/engine/shapes.js`
- Test: `tests/bin-lib/engine/process-fit.test.js`

**Interfaces:**
- Produces (in `shapes.js`):
  - `result(errors: string[]) -> { ok: boolean, errors: string[] }` — shared by every validator.
  - `checkVersion(value: unknown, key: string) -> string[]` — `[]` for an integer ≥ 1, else one error naming `key`.
  - `PROCESS_PATH: string` — absolute path of `plugin/engine/process.json` (resolved from `__dirname`).
  - `BRIEFS_DIR: string` — absolute path of `plugin/engine/briefs/` (does not exist yet).
  - `loadProcess(file = PROCESS_PATH) -> object` — `JSON.parse` of the file.
  - `PROCESS_REQUIRED: readonly string[]` — `process, version, routes, roundTrips, waitingForYou, worker, stations, handoffCard, fit`; `WORKER_STEP_REQUIRED: readonly string[]` — `brief, tier, tools, turns, context, tries, due`. `validateProcess` reads both lists (Task 4 pins them against the doc).
  - `validateProcess(process: object) -> { ok, errors }`.
  - `workerSteps(process: object) -> Map<string, object>` — key `"{station}.{step}"`, value the step object, for every step with `by: "worker"`.
  - `knownSteps(process: object) -> Set<string>` — every `"{station}.{step}"`.
  - `tokensFor(chars: number, charsPerToken: number) -> number` — `Math.ceil(chars / charsPerToken)`.
  - `checkFit(process: object, { measuredBriefs = {} } = {}) -> Array<{ step: string, sum: number, limit: number, ok: boolean }>` — one entry per worker step; `limit` is `context / 2`; `ok` is `sum < limit`; brief tokens are `max(pinned, measuredBriefs[brief] ?? 0)`.

- [ ] **Step 1: Write the failing test** `tests/bin-lib/engine/process-fit.test.js`

Tests (each name cites its AC clause):
- `AC6.1: the shipped process data validates` — `validateProcess(loadProcess())` is `{ ok: true, errors: [] }`.
- `AC6.1: a step that is by both or neither fails` — a deep copy with `stations.build[0].by = 'both'` fails; one with `by` deleted fails; the error names `build.implement`.
- `AC6.1: a worker step missing any of brief, tier, tools, turns, context, tries, due fails` — loop over the seven keys, delete each from `stations.review[0]` in a fresh copy, assert `ok === false` and an error names the key.
- `AC6.1: a code step carrying a worker-only key fails` — `stations.schedule[0].tier = 'standard'` fails.
- `AC6.1: back-to and route stations must name a station` — `stations.test[0]['back-to'] = 'nowhere'` fails; `routes.small.push('nowhere')` fails.
- `checkFit rounds each character count up separately` — synthetic process `{ fit: { fixedLoad: 10, charsPerToken: 3, briefs: { b: 5 } }, handoffCard: 7, stations: { s: [{ step: 'w', by: 'worker', brief: 'b', context: 100, material: { a: 4, c: 3 } }] } }` gives `[{ step: 's.w', sum: 21, limit: 50, ok: true }]` (10 + 5 + 3 + 2 + 1).
- `AC2.1: the shipped numbers fit under half of every worker step's context` — define `assertFits(process)` that runs `checkFit` and asserts every entry `ok`, with a message naming the step, its sum and limit; call it on `loadProcess()`. Also assert the entries are exactly `build.implement` and `review.read`.
- `AC2.1: raising one material limit past half the context ceiling goes red` — deep-copy the shipped data, set `stations.build[0].material['failing-output'] = 200000`, and `assert.throws(() => assertFits(copy))`.
- `pinned brief sizes are never smaller than a written brief` — for each worker step's `brief`, if `path.join(BRIEFS_DIR, brief + '.md')` exists, assert `process.fit.briefs[brief] >= tokensFor(text.length, 3)`; when no brief file exists, assert the pinned number is a positive integer (the briefs are a later part).
- `the pinned-brief check goes red on a brief larger than its pin` — `checkFit(copy, { measuredBriefs: { implement: 50000 } })` returns `ok: false` for `build.implement`.

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/bin-lib/engine/process-fit.test.js`
Expected: FAIL with `Cannot find module` for `plugin/bin/lib/engine/shapes`

- [ ] **Step 3: Write `plugin/engine/process.json`**

Copy storyboard section 1's process block exactly (`process`, `version` 1, `routes.small`, `roundTrips` 2, `waitingForYou` 5, `worker` `{ silence: 600, commandOutput: 20000 }`, every station and step with every number and material limit as shown), and add two keys beside it:
- `"handoffCard": 4000` — the card limit in characters.
- `"fit": { "fixedLoad": 9800, "charsPerToken": 3, "briefs": { "implement": 900, "review": 900 } }` — tokens; pinned until the briefs exist.

- [ ] **Step 4: Implement the Task 1 exports in `plugin/bin/lib/engine/shapes.js`**

`validateProcess` checks: `process` non-empty string; `version` via `checkVersion`; `routes` an object of arrays whose entries are keys of `stations`; `roundTrips`, `waitingForYou`, `worker.silence`, `worker.commandOutput`, `handoffCard`, `fit.fixedLoad`, `fit.charsPerToken` positive integers; `fit.briefs` an object of positive integers; `stations` an object of non-empty arrays; every step has a non-empty `step` and `by` exactly `"code"` or `"worker"`; a worker step has `brief` (string, a key of `fit.briefs`), `tier` (string), `tools` (non-empty string array), `turns`/`context`/`tries`/`due` (positive integers), and optional `material` (object of positive integers); a code step carries none of `brief`, `tier`, `tools`, `turns`, `context`, `tries`, `due`, `material`; `back-to`, when present, is a key of `stations`. Unknown keys pass. Errors name the step as `"{station}.{step}"`.

- [ ] **Step 5: Run test to verify it passes**

Run: `node --test tests/bin-lib/engine/process-fit.test.js`
Expected: PASS, every test

- [ ] **Step 6: Commit**

```bash
git add plugin/engine/process.json plugin/bin/lib/engine/shapes.js tests/bin-lib/engine/process-fit.test.js
git commit -m "Add the engine's process data and fit test — validateProcess, checkFit (#6382)"
```

### Task 2: Event lines and the checkpoint

**Role:** integration
**Review risk:** high

**Files:**
- Create: `plugin/engine/examples/events.jsonl`
- Create: `plugin/engine/examples/checkpoint.json`
- Modify: `plugin/bin/lib/engine/shapes.js`
- Test: `tests/bin-lib/engine/shapes.test.js`

**Interfaces:**
- Consumes: `result`, `checkVersion`, `loadProcess`, `workerSteps`, `knownSteps` from Task 1.
- Produces (in `shapes.js`):
  - `EXAMPLES_DIR: string` — absolute path of `plugin/engine/examples/`.
  - `VERSIONS: { event: 2, checkpoint: 1 }` (Task 3 adds keys) — the version each shape's examples carry.
  - `EVENT_KINDS: readonly string[]` — exactly `planned, started, finished, sent-back, interrupted, waiting, held, decided, stopped`.
  - `EVENT_REQUIRED: readonly string[]` — `v, key, at, repo, item, order, account, kind`.
  - `EVENT_KIND_REQUIRED: Readonly<Record<kind, string[]>>` — `planned: process, route, stations, card, models, mode`; `started: station, step, try, due`; `finished: station, step, try, outcome`; `sent-back: to, reason`; `waiting: reason`; `decided: decision, by`; `held: text`; `interrupted: []`; `stopped: []`.
  - `WORKER_REQUIRED: readonly string[]` — `model, effort, turns, firstTurn, tokens`; `FINISHED_WORKER_REQUIRED: readonly string[]` — `rewritten`, required in addition on a `finished` event's worker block only (an `interrupted` worker block may omit it — Planning Decisions); `TOKEN_KINDS` — `input, output, cacheWrite, cacheRead`.
  - `READINGS_REQUIRED: readonly string[]` — `instruction, sensitive, asked`; `validateReadings(readings: object) -> string[]` — `instruction` and `sensitive` each `{ yes: boolean, why: string }`, `asked` a string; returns errors. Used for an event's optional `readings` field (the Review step's `finished` event) and by Task 3's `validateFindings`.
  - `CHECKPOINT_REQUIRED: readonly string[]` — `v, item, process, route, card, branch, models, commit, pushed, last, roundTrips, restarts, worker, pr, at`; `last` requires `station, step, try`.
  - `FIELD_TYPES: Record<shape, Record<field, string[]>>` — allowed types per known field, from `'string' | 'integer' | 'number' | 'boolean' | 'null' | 'object' | 'array'` (`integer` means `Number.isInteger`). Event: `v` integer, `key` string, `at` string, `repo` string, `item` integer, `order` null or integer, `account` string, `kind` string, `station` string, `step` string, `try` integer, `due` string, `outcome` string, `ms` integer, `to` string, `reason` string, `text` string, `decision` string, `by` string, `process` string, `route` string, `stations` array, `card` string, `models` object, `mode` string, `worker` object, `readings` object. Checkpoint: `v` integer, `item` string, `process`, `route`, `card`, `branch`, `commit`, `at` string, `models` object, `pushed` boolean, `last` object, `roundTrips` integer, `restarts` object, `worker` null or object, `pr` null or integer.
  - `typeErrors(shape: string, obj: object) -> string[]` — checks every present field that `FIELD_TYPES[shape]` knows; unknown fields pass.
  - `validateEvent(event: object, { process = loadProcess() } = {}) -> { ok, errors }`.
  - `validateCheckpoint(checkpoint: object) -> { ok, errors }`.
  - `parseEventLines(text: string) -> Array<{ line: number, event?: object, error?: string }>` — splits on `/\r?\n/`, skips blank lines, `line` is 1-based, a line that is not JSON gets `error` naming the line.

- [ ] **Step 1: Write the failing tests** in `tests/bin-lib/engine/shapes.test.js`

- `AC1.1: every event line in the example validates` — `parseEventLines` over `events.jsonl`; no entry has `error`; every event passes `validateEvent`; the set of kinds equals `EVENT_KINDS`; ten lines (one per kind, plus a second `finished` line for `review.read` carrying `readings`).
- `AC1.1: the example checkpoint validates`.
- `AC3.1: an event and a checkpoint with an unknown extra field still validate` — add `extra: { anything: true }` to a copy of each example event and of the checkpoint.
- `AC3.2: an event or checkpoint missing a required field fails` — for every field of `EVENT_REQUIRED` and of the event's `EVENT_KIND_REQUIRED[kind]`, delete it from a copy of the example line of that kind, assert `ok === false` and an error names the field; the same for every `CHECKPOINT_REQUIRED` field and for `last.step`.
- `AC4.1: every example event and the checkpoint carry their version, and a missing or non-integer one fails` — each example's `v` equals `VERSIONS.event` / `VERSIONS.checkpoint`; copies with `v` deleted, `"2"`, `2.5` and `0` fail; a copy with `v: 3` passes.
- `an unknown event kind fails` — `kind: 'paused'` fails.
- `a worker step's finished event needs its worker block` — the example `finished` line for `build.implement` with `worker` deleted fails; a `finished` line for `schedule.workspace` without `worker` passes; a `finished` line whose `station.step` is not in `knownSteps` fails with an error naming it; the `finished` worker block missing `rewritten` or `tokens.cacheRead` fails; the example `interrupted` line (no `rewritten`) passes, and with `tokens` deleted fails.
- `the Review step's readings are checked when present` — the `review.read` finished example passes; a copy with `readings.sensitive.yes: 'no'` fails; a copy with `readings.asked` deleted fails; a `finished` line with no `readings` passes.
- `a changed field type fails` — `item: '7001'` on an event fails; `pushed: 'yes'` on the checkpoint fails; `order: 12` passes.
- `every example field has the frozen type` — for each example event and the checkpoint, every top-level field that `FIELD_TYPES` knows passes `typeErrors`, and every field the examples carry is known to `FIELD_TYPES` (so a new field must be pinned when it is added).
- `parseEventLines skips blank lines and names a malformed line` — `'{"a":1}\n\n{bad\n'` gives two entries, the second `{ line: 3, error: /line 3/ }`.
- `events and the checkpoint validate with CRLF line endings` — the example file text `.replace(/\n/g, '\r\n')` parses to the same events as the LF text.

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/bin-lib/engine/shapes.test.js`
Expected: FAIL with `ENOENT` for `plugin/engine/examples/events.jsonl` (or `validateEvent is not a function`)

- [ ] **Step 3: Write `plugin/engine/examples/events.jsonl`** — ten lines, one per kind plus a second `finished`, `v: 2`, picture values from the storyboard:
- `planned` — storyboard 3's first line, verbatim.
- `started` — storyboard 4's `started` line, verbatim.
- `finished` — storyboard 4's `finished` line for `build.implement`, verbatim (carries `worker` with `firstTurn` and `rewritten`).
- `sent-back` — storyboard 5's line with `kind: "sent-back"` and without `outcome` (`station: test`, `step: affected`, `try: 1`, `to: build`, `reason: tests-failed`, `ms`).
- `finished` for `review.read` — item 7001, `try: 2`, `outcome: "passed"`, a `worker` block (`opus`/`medium`, with `firstTurn`, `rewritten` and four token kinds) and `readings` copied from storyboard 7's findings file (`instruction`, `sensitive`, `asked`).
- `interrupted` — storyboard 6's first line with `kind: "interrupted"`, without `outcome`, `reason: "engine-restart"`, its `worker` block as the storyboard shows it (no `rewritten`).
- `waiting` — storyboard 12's line, verbatim.
- `held` — item 7002, `station: merge`, `step: facts`, `text` = storyboard 11's question block as one string with `\n` line breaks.
- `decided` — storyboard 9's line, verbatim.
- `stopped` — item 7003, `station: build`, `step: implement`, `reason: "grant-removed"` (storyboard 13: an item whose `auto:build` was removed).

- [ ] **Step 4: Write `plugin/engine/examples/checkpoint.json`** — storyboard 4's checkpoint, verbatim (`v: 1`).

- [ ] **Step 5: Implement the Task 2 exports in `shapes.js`**

`validateEvent` checks, in order: `EVENT_REQUIRED` present (`order` may be `null`); `checkVersion(v)`; `kind` in `EVENT_KINDS`; the kind's `EVENT_KIND_REQUIRED` present; `typeErrors('event', …)`; for `finished`: `"{station}.{step}"` must be in `knownSteps(process)` and, when it is in `workerSteps(process)`, `worker` must be present with `WORKER_REQUIRED` plus `FINISHED_WORKER_REQUIRED` and every `TOKEN_KINDS` key a non-negative integer; a `worker` block present on any other kind is checked against `WORKER_REQUIRED` and `TOKEN_KINDS` only; a present `readings` field is checked with `validateReadings`. `validateCheckpoint` checks `CHECKPOINT_REQUIRED`, `checkVersion(v)`, `last`'s three fields, and `typeErrors('checkpoint', …)`.

- [ ] **Step 6: Run test to verify it passes**

Run: `node --test tests/bin-lib/engine/shapes.test.js`
Expected: PASS, every test

- [ ] **Step 7: Commit**

```bash
git add plugin/engine/examples/events.jsonl plugin/engine/examples/checkpoint.json plugin/bin/lib/engine/shapes.js tests/bin-lib/engine/shapes.test.js
git commit -m "Add the engine's event and checkpoint shapes — examples and validators (#6382)"
```

### Task 3: Handoff card, findings, weights, allowance and project card

**Role:** integration
**Review risk:** high

**Files:**
- Create: `plugin/engine/examples/handoff-card.txt`
- Create: `plugin/engine/examples/findings.json`
- Create: `plugin/engine/examples/weights.json`
- Create: `plugin/engine/examples/allowance.json`
- Create: `plugin/engine/examples/project-card.yml`
- Modify: `plugin/bin/lib/engine/shapes.js`
- Test: `tests/bin-lib/engine/shapes.test.js` (extends Task 2's file)

**Interfaces:**
- Consumes: `result`, `checkVersion`, `loadProcess`, `EXAMPLES_DIR`, `VERSIONS`, `FIELD_TYPES`, `typeErrors`, `validateReadings` from Tasks 1-2.
- Produces (in `shapes.js`):
  - `VERSIONS` gains `handoffCard: 1, findings: 1, weights: 1, allowance: 1, projectCard: 1`.
  - `CARD_LABELS: readonly string[]` — `Item:, Did:, Changed:, Decided:, For the next step:, Open:, STATUS:`, in this order, after the first line `CARD {n}`.
  - `CARD_STATUSES: readonly string[]` — `done, partial, gap`.
  - `validateHandoffCard(text: string, { limit = loadProcess().handoffCard } = {}) -> { ok, errors }` — normalises `\r\n` to `\n`; first line matches `/^CARD (\d+)$/` with the integer checked by `checkVersion`; each label of `CARD_LABELS` starts a line, in order, at most once; the `STATUS:` value is in `CARD_STATUSES`; the normalised length is ≤ `limit`.
  - `FINDING_STATES` — `listed, open, fixed`, plus `/^filed #\d+$/`.
  - `FINDINGS_REQUIRED` — `v, readings, findings`; `FINDING_REQUIRED` — `id, inside, ship, where, text, state`; `WEIGHTS_REQUIRED` — `v, measured, unit`; `MODEL_WEIGHT_REQUIRED` — `input, output, cacheWrite, cacheRead`; `ALLOWANCE_REQUIRED` — `v, account, weeklyLeft, fiveHourLeft, reserve, readAt`; `RESERVE_REQUIRED` — `weekly, fiveHour`; `PROJECT_CARD_REQUIRED` — `card, engine, merge-grants-from, tests, ci, guarded, screens`. Each validator reads its list (Task 4 pins every list against the doc).
  - `validateFindings(obj) -> { ok, errors }` — `v`; `readings` via `validateReadings`; `findings` an array of `{ id: string, inside: boolean, ship: boolean, where: string, text: string, state }` with `state` in `FINDING_STATES`.
  - `validateWeights(obj) -> { ok, errors }` — `v`; `measured` string; `unit` string; at least one model key whose value has `input, output, cacheWrite, cacheRead` as non-negative numbers, and every non-reserved key (anything but `v, measured, unit`) whose value is an object is checked the same way.
  - `validateAllowance(obj) -> { ok, errors }` — `v`; `account` string; `weeklyLeft`, `fiveHourLeft` numbers; `reserve` an object with `weekly`, `fiveHour` numbers (a file with no `reserve` fails); `readAt` string.
  - `parseProjectCard(text: string) -> object` — the minimal reader; throws `Error` with a 1-based line number on anything outside the subset.
  - `validateProjectCard(obj) -> { ok, errors }` — `card` via `checkVersion`; `engine` exactly `'on'` or `'off'`; `merge-grants-from` a `YYYY-MM-DD` string; `tests.affected`, `tests.full` strings; `ci.workflow`, `ci.job`, `ci.starts-on` strings; `guarded` and `screens` string arrays (may be empty); `conventions`, when present, an array of `{ paths: string, read: string }`.
  - `FIELD_TYPES` gains entries for the four JSON shapes' top-level fields.

The reader's subset: `key: value` at indent 0; a key with no value opens a nested map (indent 2) or a sequence (`- ` items at indent 2); a sequence item is a scalar or a `key: value` that opens a map continued by `key: value` lines at indent 4; `[]` is an empty list; scalars are double-quoted, single-quoted or bare (a bare scalar matching `/^-?\d+$/` becomes a number, everything else stays a string — `on` stays `'on'`); a comment starts at `#` at line start or after whitespace, outside quotes; blank lines are skipped; lines split on `/\r?\n/`. Anything else throws: a tab in indentation, an odd indent, a block scalar (`|`, `>`), a flow map (`{`), a non-empty flow list, a duplicate key.

- [ ] **Step 1: Write the failing tests** (add to `tests/bin-lib/engine/shapes.test.js`)

- `AC1.1: every example file validates against its shape's validator` — a table `[file, read, validate]` for all seven examples (events and checkpoint from Task 2 included); each passes. The table also proves every file in `EXAMPLES_DIR` is covered: `fs.readdirSync(EXAMPLES_DIR).sort()` equals the table's file names sorted.
- `AC4.1: every example carries its version and the validators reject a missing one` — each JSON example's `v`, the card's `card`, and the handoff card's `CARD {n}` equal `VERSIONS[shape]`; removing it fails each validator (handoff card: first line `CARD`); `"1"` and `1.5` fail; `2` passes.
- `the handoff card checks its labels, status and limit` — a copy with `Decided:` removed fails; with `Open:` before `Decided:` fails; with `STATUS: finished` fails; a card padded to exactly 4,000 characters passes and to 4,001 fails.
- `the handoff card and project card validate with CRLF line endings` — `.replace(/\n/g, '\r\n')` copies pass; the 4,000-character card as CRLF still passes.
- `the findings file routes only known states` — `state: 'filed #7044'` passes, `'filed'` and `'closed'` fail; `readings.sensitive.yes: 'no'` fails.
- `an allowance file with no reserve fails` — deleting `reserve` fails; deleting `reserve.fiveHour` fails.
- `the weights file needs four token kinds per model` — deleting `opus.cacheRead` fails.
- `parseProjectCard reads the example and the second repository's card` — the example parses to an object deep-equal to the storyboard 1 values (`card: 1`, `engine: 'on'`, `tests.affected: 'npm test'`, `guarded[0]: '.github/**'`, `conventions[0]: { paths: 'plugin/skills/**', read: 'docs/workers/skill-text.md' }`, `screens: []`); storyboard 14's card, inlined in the test as a string, parses (`guarded` includes `'**/migrations/**'`, `screens` is `['web/**', 'ui/**']`, no `conventions`) and validates.
- `parseProjectCard keeps a # inside quotes and fails loudly on unsupported YAML` — `a: "x # y"` gives `'x # y'`; each of a tab-indented line, `a: |`, `a: {b: 1}`, `a: [x]` and a duplicate key throws an error naming its line number.
- `a project card with engine true or a bad date fails` — `engine: 'yes'` fails; `merge-grants-from: '15-12-2026'` fails.
- `every example field has the frozen type` — extend Task 2's test to the four JSON shapes.

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/bin-lib/engine/shapes.test.js`
Expected: FAIL with `validateHandoffCard is not a function` (or `ENOENT` for the new examples)

- [ ] **Step 3: Write the five example files**
- `handoff-card.txt` — storyboard 4's card, with its first line `CARD 1` (the version) instead of `CARD`.
- `findings.json` — storyboard 7's findings file with `"v": 1` added first.
- `weights.json` — storyboard 1's weights file with `"v": 1` added first.
- `allowance.json` — storyboard 12's allowance file with `"v": 1` added first.
- `project-card.yml` — storyboard 1's claude-tweaks card, verbatim, comments included.

- [ ] **Step 4: Implement the Task 3 exports in `shapes.js`** as listed in Interfaces.

- [ ] **Step 5: Run test to verify it passes**

Run: `node --test tests/bin-lib/engine/shapes.test.js`
Expected: PASS, every test

- [ ] **Step 6: Commit**

```bash
git add plugin/engine/examples/handoff-card.txt plugin/engine/examples/findings.json plugin/engine/examples/weights.json plugin/engine/examples/allowance.json plugin/engine/examples/project-card.yml plugin/bin/lib/engine/shapes.js tests/bin-lib/engine/shapes.test.js
git commit -m "Add the engine's card, findings, weights, allowance and project-card shapes (#6382)"
```

Proof(public-contract): `tests/bin-lib/engine/shapes.test.js` validates every example under `plugin/engine/examples/` (its file list is checked against the directory), shows an unknown extra field still validates, and checks each example field against the frozen `FIELD_TYPES` pin, so renaming, removing or retyping a shipped field turns CI red before another repository's copy can drift; `tests/bin-lib/engine/engine-files-doc.test.js` (Task 4) pins the documented vocabularies equal to the code.

### Task 4: The shared-files document, its pin, and the structure docs

**Role:** integration

**Files:**
- Create: `docs/engine-files.md`
- Modify: `docs/plugin-structure.md` (the Structure block, beside the `plugin/workflows/` lines and among the `plugin/bin/lib/*/` lines)
- Modify: `docs/REGISTRY.md` (a row for `docs/engine-files.md`; add `plugin/engine/**` to `docs/plugin-structure.md`'s auto-detect cell)
- Test: `tests/bin-lib/engine/engine-files-doc.test.js`

**Interfaces:**
- Consumes: `EVENT_KINDS`, `EVENT_REQUIRED`, `EVENT_KIND_REQUIRED`, `CHECKPOINT_REQUIRED`, `WORKER_REQUIRED`, `FINISHED_WORKER_REQUIRED`, `READINGS_REQUIRED`, `PROCESS_REQUIRED`, `WORKER_STEP_REQUIRED`, `FINDINGS_REQUIRED`, `FINDING_REQUIRED`, `WEIGHTS_REQUIRED`, `MODEL_WEIGHT_REQUIRED`, `ALLOWANCE_REQUIRED`, `RESERVE_REQUIRED`, `PROJECT_CARD_REQUIRED`, `VERSIONS`, `CARD_LABELS` from Tasks 1-3.
- Produces: `docs/engine-files.md` with these sections, in order:
  1. `## Paths` — a table `| File | Where | Written by | Read by |` naming, each in backticks: `.claude-tweaks/project-card.yml` (in a repository, on main; the maintainer; the engine); `~/.claude-tweaks/engine/` (the engine's folder on a machine); `events.jsonl` (the engine; cc-router's agent, which carries it); `allowance.json` (cc-router's agent; the engine — states that a file with no `reserve` fails its validator while the engine's reader treats an invalid or missing file as no file); `weights.json` (the maintainer; `engine report` only); `baseline.json` (setup, once; `engine report`); `lock` (the engine process that holds it; every `engine` command); `items/{repository name}-{issue number}/` (`{repository name}` is the bare repository name); and inside it `checkpoint.json`, `handoff-card.txt`, `findings.json` (the reviewer's text, written by the engine) and `workers/` (the workers' output) — each the engine's to write and read.
  2. `## Event kinds` — a table `| Kind | Required fields |`, one row per kind, required fields as comma-separated backticked names (`—` for none), plus one line naming the fields every event requires and one naming the worker block's fields.
  3. `## Required fields` — a table `| Shape | Version | Required fields |`, one row per exported list: `checkpoint`, `checkpoint.last`, `worker block`, `finished worker block` (the extra `rewritten`), `readings`, `handoff card` (its labels), `findings`, `finding`, `weights`, `model weights`, `allowance`, `allowance.reserve`, `project card`, `process data`, `worker step`.
  4. `## Versions and change` — the integer ≥ 1 rule, "a shape only gains fields", the closed nine-kind set (a new kind is a contract change that needs a release note, and a copy in another repository rejects it until it re-copies), the handoff card's `CARD {n}` first line, the `v` added to findings/weights/allowance beside the storyboard's keys, `sent-back` and `interrupted` as kinds of their own where the storyboard wrote them as `finished` outcomes, `rewritten` required only on a `finished` worker block, `readings` on the Review step's `finished` event, and "a release that changes an example says so in its release note"; the other two repositories (thn-inc/terminal-config, thn-inc/dispatch) copy the examples from a named release.
  5. `## Where the shapes live` — `plugin/engine/process.json`, `plugin/engine/examples/`, `plugin/bin/lib/engine/shapes.js`, the two test files.

- [ ] **Step 1: Write the failing test** `tests/bin-lib/engine/engine-files-doc.test.js`

- `AC5.1: the document names every decided shared-file path` — `docs/engine-files.md` exists and contains each of `.claude-tweaks/project-card.yml`, `~/.claude-tweaks/engine/`, `events.jsonl`, `allowance.json`, `weights.json`, `baseline.json`, `` `lock` ``, `items/{repository name}-{issue number}/`, `checkpoint.json`, `handoff-card.txt`, `findings.json`, `workers/`.
- `the event-kind table equals the code` — `assertDocMatchesCode(docText)` parses the `## Event kinds` table rows (split cells on unescaped `|`, strip backticks) and asserts `deepStrictEqual` of the kinds (sorted) with `EVENT_KINDS` and of each row's fields with `EVENT_KIND_REQUIRED[kind]`; it also parses every `## Required fields` row against its exported list (a fixed map from row name to constant: `checkpoint` → `CHECKPOINT_REQUIRED`, `readings` → `READINGS_REQUIRED`, `process data` → `PROCESS_REQUIRED`, … one entry per row in Produces item 3), asserts the table's row names equal the map's keys, and checks the common-fields line against `EVENT_REQUIRED` and the worker line against `WORKER_REQUIRED`. Read the doc through `tests/helpers/read-skill.js`'s `readText()`.
- `the pin goes red when a kind or field drifts` — `assert.throws(() => assertDocMatchesCode(mutated))` for three mutations of the real doc text: the `held` row deleted; `` `reason` `` removed from the `waiting` row; a `` | `paused` | — | `` row added; `` `reserve` `` removed from the `allowance` row of `## Required fields`.
- `the pin reads a CRLF copy of the document` — `assertDocMatchesCode(docText.replace(/\n/g, '\r\n'))` does not throw.
- `AC7.1: plugin-structure names the new directories and npm test finds the new tests` — `docs/plugin-structure.md` contains `plugin/engine/` and `plugin/bin/lib/engine/`; and `tools/run-tests.js`'s discovery (the exported file-walk, or `find tests -name '*.test.js'` equivalent through `fs.readdirSync` recursion if no export exists) lists `tests/bin-lib/engine/process-fit.test.js`, `tests/bin-lib/engine/shapes.test.js` and this file.

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/bin-lib/engine/engine-files-doc.test.js`
Expected: FAIL with `ENOENT` for `docs/engine-files.md`

- [ ] **Step 3: Write `docs/engine-files.md`** as listed in Produces, plain prose, no local paths.

- [ ] **Step 4: Update `docs/plugin-structure.md` and `docs/REGISTRY.md`**

Structure block: `plugin/engine/                    → The engine's shipped data (#6382): process.json (the process data — stations, steps, limits, material kinds, fit numbers) and examples/ (one versioned example per shared file shape — events.jsonl, handoff-card.txt, checkpoint.json, findings.json, project-card.yml, weights.json, allowance.json — that the engine, cc-router's agent and the hub test against); paths in docs/engine-files.md` beside the `plugin/workflows/` lines, and `plugin/bin/lib/engine/        → shapes.js — one validator per engine file shape (validateProcess, validateEvent, validateCheckpoint, validateHandoffCard, validateFindings, validateWeights, validateAllowance, validateProjectCard), the minimal project-card reader parseProjectCard, and checkFit (#6382)` among the `plugin/bin/lib/*/` lines. REGISTRY: a row `| docs/engine-files.md | The engine's shared file shapes — decided paths, writer and reader of each, event kinds and required fields, the version rule (#6382) | `plugin/engine/**`, `plugin/bin/lib/engine/**` |` after the `docs/reconcile-checks.md` row; add `` `plugin/engine/**` `` to the plugin-structure row's auto-detect cell.

- [ ] **Step 5: Run test to verify it passes**

Run: `node --test tests/bin-lib/engine/engine-files-doc.test.js`
Expected: PASS, every test

- [ ] **Step 6: Commit**

```bash
git add docs/engine-files.md docs/plugin-structure.md docs/REGISTRY.md tests/bin-lib/engine/engine-files-doc.test.js
git commit -m "Document the engine's shared file paths and pin the vocabularies (#6382)"
```

## Spec coverage

| Spec item | Task |
|---|---|
| Deliverable: process data | 1 |
| Deliverable: fit test | 1 |
| Deliverable: examples | 2, 3 |
| Deliverable: examples ship under `plugin/engine/examples/`, each with its version | 2, 3, 4 (release-note rule documented) |
| Deliverable: one validator per shape, shared module, extra fields accepted | 1, 2, 3 |
| Deliverable: tests — examples pass, broken fail, extra fields tolerated | 2, 3 |
| Deliverable: `docs/engine-files.md`, `docs/plugin-structure.md` | 4 |
| AC1.1 | 2, 3 |
| AC2.1 | 1 |
| AC3.1, AC3.2 | 2 |
| AC4.1 | 2, 3 |
| AC5.1 | 4 |
| AC6.1 | 1 |
| AC7.1 | 4 |
