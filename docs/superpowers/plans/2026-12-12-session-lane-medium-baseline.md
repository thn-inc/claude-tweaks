# Session Lane Baseline for a Medium Item Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Measure the session lane's median weighted points per merged `size:medium` record with `baseline.js`'s existing counting rule, and commit the result as guarded engine data at `plugin/engine/baseline-medium.json`.

**Architecture:** `computeBaseline` gains one `size` parameter (`size:low` default, `size:medium`); every other rule is unchanged. A pure projection, `committedBaseline`, drops every per-record detail but record, pr, mergedAt and points, so no session id, run id, token count or path reaches the public repository. `tools/engine-baseline.js --size medium` writes that projection into the checkout the tool runs from (the `root` dep); without `--size` the tool behaves exactly as today.

**Tech Stack:** Node 18+ CommonJS, `node:test`, no dependencies.

**Spec:** `.claude-tweaks/pipelines/2026-12-12T193202-spec-7006/work/7006-spec.md` (record #7006)

Scope keywords: baseline-medium, committedBaseline, validateCommittedBaseline

## Global Constraints

- `RULE` stays exported and byte-identical; `ruleFor('size:low') === RULE`; `ruleFor('size:medium')` is `RULE` with its one `size:low` replaced by `size:medium`.
- Skip reason is `not-size-low` for size:low (as today) and `not-size-medium` for size:medium.
- Committed form keys, in this order: `['v', 'size', 'median', 'count', 'date', 'rule', 'weights', 'thin', 'records', 'skipped']`; each record's keys `['record', 'pr', 'mergedAt', 'points']`; `skipped` entries `{ record, reason }` sorted by record number. `v: 1`.
- `validateCommittedBaseline`: `v` integer ≥ 1; `size` ∈ {`size:low`, `size:medium`}; `median` non-negative number; `count` positive integer equal to `records.length`; `date` and `weights` `YYYY-MM-DD` strings; `rule` non-empty string; `thin === (count < 10)`; unknown fields accepted.
- Tool stdout on success: `baseline: size:medium, median {points} points over {count} records, measured {date}; written to plugin/engine/baseline-medium.json`; thin adds a second line `the baseline is thin: {count} records; the report will say the bar is not readable`; no qualifying record: write nothing, exit 1, `baseline: no size:medium record qualifies; nothing written`. `--size` other than `low`/`medium` → exit 2 with the usage line.
- `root` is a `deps` field only (never a flag); default `path.join(__dirname, '..')`. The archive still resolves through git's common dir ([IL-127]). `weights.json` is read from the engine folder exactly as today.
- Public repository: the committed file holds record numbers, PR numbers, dates and points only — no session id, run id, account, machine or path.
- Governing skill `gh-api-module-pattern` (cli-wrapper-contract.md), quoted: "The entry contract covers `plugin/bin/` CLIs that tests call in-process. It does not cover the maintainer CLIs under `tools/`. Those are not shipped (`docs/decisions/0015-*`), so they follow their siblings' vocabulary instead. Exit 0 means done, 1 a failure or missing input, and 2 a usage error. `--help` or `-h` prints the usage line and exits 0. They need no `realDeps` or `deps.cwd()`."
- Governing skill `headless-worker-launch`, quoted: "Requiring a `plugin/bin/lib` module from outside `lib/engine/` into an engine file other than `worker.js` | `tests/bin-lib/engine/spawn-scan.test.js` reads only the required module's own text for a `child_process` load, so a module that starts processes two requires away passes it. Walk the module's own requires before adding it." — `baseline.js` gains no new require.
- Governing skill `bin-source-scan-conformance`: `baseline.js` gains no fs call (the projection is pure), so its path-guard rules are not touched.

## Review Focus

1. A computed baseline with `median: null` (no record counted) must never be written as committed data — the tool exits 1 before projecting (Task 3 test "none qualifying").
2. `committedBaseline` given extra fields on a computed record (tokens, sessionId, runId, unattributedTokens) keeps none of them — pinned by the key-list and the "sessionId"/"runId"/ABSOLUTE checks (Task 2).
3. `--size` given twice or with no value: treated like other value flags (`--size` needs a value → exit 2); a second `--size` takes the last value, like `--archive` (Task 3 test).
4. A computed `skipped` list arriving unsorted must come out sorted by record number (Task 2 test).
5. A run without `--size` must write nothing under `root` (Task 3 test) — the default path is unchanged.

---

### Task 1: The `size` parameter and `ruleFor`

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/baseline.js`
- Test: `tests/bin-lib/engine/baseline.test.js`

**Interfaces:**
- Produces: `SIZES = ['size:low', 'size:medium']` (exported), `ruleFor(size) -> string` (throws a `TypeError` for a size not in `SIZES`), `computeBaseline({ ..., size = 'size:low' })` whose result keeps today's keys exactly (`{ v, median, records, date, rule, weights, thin, skipped }` — no `size` key, so a no-size run is byte-for-byte today's result) and whose `rule` is `ruleFor(size)`. `qualify(sel, { configDirs, runner, size })` checks `size` and skips with `not-${size.slice(5)}`.
- `validateBaseline` is unchanged and keeps accepting today's small `baseline.json` (`rule` must still equal `RULE`).

- [ ] **Step 1: Write the failing tests** (append to `baseline.test.js`; extend the `world()` helper's `addQualifying` with an optional `size` label, default `'size:low'`)
  - `test('AC1.1: size:medium counts only medium records and skips each low one as not-size-medium', …)` — fixture with records 1–3 `size:low` and 4–6 `size:medium`; `computeBaseline({ archiveDir, configDirs, weights, runner, now, size: 'size:medium' })`: `records.map(r => r.record)` deep-equals `[6, 5, 4]`; `skipped` includes `{record: 1, reason: 'not-size-medium'}`, 2 and 3 likewise; `rule === ruleFor('size:medium')`.
  - `test('AC1.2: with no size the result is today\'s', …)` — same fixture, no `size`: records `[3, 2, 1]`, medium ones skipped `not-size-low`, `rule === RULE`.
  - `test('AC2.1: 31 qualifying medium records count the 30 most recently merged; the oldest is over-cap', …)` — 31 medium records with distinct `mergedAt`; `records.length === 30`; `skipped` contains `{ record: <oldest>, reason: 'over-cap' }`.
  - `test('ruleFor: size:low is RULE and size:medium is RULE with its one size:low replaced', …)` — `assert.strictEqual(ruleFor('size:low'), RULE)`; `assert.strictEqual(RULE.split('size:low').length, 2)`; `assert.strictEqual(ruleFor('size:medium'), RULE.replace('size:low', 'size:medium'))`; and pin the medium string's first 60 characters literally: `'The thirty most recently merged size:medium records that v6'`; `assert.throws(() => ruleFor('size:large'), TypeError)`.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test tests/bin-lib/engine/baseline.test.js`
Expected: FAIL after Step 1 (`ruleFor` is not a function; size ignored)

- [ ] **Step 3: Implement** — `SIZE_LABEL` becomes the default of a `size` parameter threaded `computeBaseline → qualify`; build `ruleFor` from `RULE` by replacing its one `size:low`; validate `size` against `SIZES` at the top of `computeBaseline` (`TypeError` otherwise). Update the module's header comment to name the medium baseline in one sentence. Add `SIZES` and `ruleFor` to `module.exports`.

- [ ] **Step 4: Run the tests to verify they pass** — `node --test tests/bin-lib/engine/baseline.test.js` → all pass, every pre-existing case unchanged.

- [ ] **Step 5: Commit** — `git add plugin/bin/lib/engine/baseline.js tests/bin-lib/engine/baseline.test.js`; message `Add a size parameter to computeBaseline — size:medium counts medium records by the same rule (#7006)`.

### Task 2: The committed form

**Role:** integration

**Files:**
- Modify: `plugin/bin/lib/engine/baseline.js`
- Test: `tests/bin-lib/engine/baseline.test.js`

**Interfaces:**
- Consumes: Task 1's `computeBaseline` result (`{ v, median, records, date, rule, weights, thin, skipped }`) and `SIZES`/`ruleFor`.
- Produces: `committedBaseline(full) -> { v: 1, size, median, count, date, rule, weights, thin, records: [{ record, pr, mergedAt, points }], skipped: [{ record, reason }] }` (`size` is the one entry of `SIZES` whose `ruleFor(size) === full.rule` — a rule matching none throws a `TypeError`; `count = records.length`, `thin = count < THIN_BELOW`, `skipped` copied as `{record, reason}` and sorted ascending by record); `validateCommittedBaseline(obj) -> { ok, errors }` via `shapes.js`' `result`. Both exported.

- [ ] **Step 1: Write the failing tests** (append)
  - `test('AC3.1: the committed form has exactly its keys, no path and no session or run id', …)` — compute from a fixture of three medium records; `Object.keys(c)` deep-equals the ten keys in Global Constraints order; each record's keys deep-equal `['record', 'pr', 'mergedAt', 'points']`; `const text = JSON.stringify(c, null, 2)`; `ABSOLUTE = /(^|[\s"'\`(])(\/Users\/|\/home\/|[A-Za-z]:\\)/m` (copied from `scored-stamp.test.js`) does not match `text`; `text` includes neither `sessionId` nor `runId`; `validateCommittedBaseline(c)` is `{ ok: true, errors: [] }`; `c.weights === WEIGHTS.measured`.
  - `test('AC2.2: nine qualifying medium records give thin: true in the committed form', …)`.
  - `test('AC10.1: three skip reasons come through as { record, reason }, sorted by record number', …)` — call `committedBaseline` on a hand-built full baseline whose `skipped` is `[{record: 9, reason: 'no-pr'}, {record: 2, reason: 'over-cap'}, {record: 5, reason: 'not-size-medium'}]`: result `skipped` deep-equals `[{record: 2, reason: 'over-cap'}, {record: 5, reason: 'not-size-medium'}, {record: 9, reason: 'no-pr'}]`.
  - `test('committedBaseline reads the size from the rule and refuses an unknown rule', …)` — a size:low computed result gives `size: 'size:low'`, a size:medium one `size: 'size:medium'`; `committedBaseline({ ...full, rule: 'other' })` throws `TypeError`.
  - `test('validateCommittedBaseline refuses each broken field and accepts an unknown one', …)` — from a valid object, each of: `v: 0`, `v: 1.5`, `size: 'size:large'`, `median: -1`, `count: 0`, `count` ≠ `records.length`, `date: '2026-1-1'`, `weights: ''`, `rule: ''`, `thin` flipped → `ok: false`; `{ ...valid, extra: 1 }` and `v: 2` → `ok: true`.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test tests/bin-lib/engine/baseline.test.js`
Expected: FAIL after Step 1 (`committedBaseline` is not a function)

- [ ] **Step 3: Implement** the two functions as specified in Interfaces; `validateCommittedBaseline` checks `records` is an array of `{record (pos int), pr (pos int), mergedAt (non-empty string), points (non-negative number)}` and `skipped` an array of `{record (pos int), reason (non-empty string)}`.

- [ ] **Step 4: Run** the file — all pass.

- [ ] **Step 5: Commit** — message `Add committedBaseline and its validator — the public projection of a computed baseline (#7006)`.

### Task 3: `tools/engine-baseline.js --size`

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `tools/engine-baseline.js`
- Test: `tests/bin-lib/engine/baseline.test.js`

**Interfaces:**
- Consumes: `computeBaseline({ ..., size })`, `committedBaseline`, `validateCommittedBaseline` (Tasks 1–2).
- Produces: `run(argv, deps)` accepts `--size low|medium`; `deps.root` (default `path.join(__dirname, '..')`); writes `path.join(root, 'plugin', 'engine', 'baseline-medium.json')` with `writeFileAtomic` (pretty JSON + trailing newline) under `--size medium`. `USAGE` names `[--size low|medium]`.

- [ ] **Step 1: Write the failing tests** (append; extend `w.io()`'s deps with `root: <scratch dir>` only in the new tests)
  - `test('AC4.1: --size medium writes plugin/engine/baseline-medium.json under root and prints one line', …)` — ten qualifying medium records (not thin); `run(['--size', 'medium', '--archive', w.archive, '--config-dir', w.config, '--engine-dir', w.engine], deps)` → 0; file at `path.join(root, 'plugin', 'engine', 'baseline-medium.json')` parses, passes `validateCommittedBaseline`, `size === 'size:medium'`, `weights === WEIGHTS.measured`; `stdout` equals exactly the one Global Constraints line with the file's median, count and date (no thin line); engine folder holds only `weights.json`.
  - `test('AC4.2: --size large exits 2 with the usage line', …)` — and `--size` with no value exits 2.
  - `test('AC4.3: no --size writes baseline.json in the engine folder as today and nothing under root', …)` — `fs.existsSync(path.join(root, 'plugin'))` is false.
  - `test('AC7.1: --help names --size', …)` — `run(['--help'], deps)` → 0, stdout includes `--size`.
  - `test('AC8.1, AC8.2: with no root dep the file goes under the folder above tools/, and the archive still resolves through git\'s common dir', …)` — inject a fake `fs` seam: add `deps.writeFile` (default `writeFileAtomic`) and assert the path it receives is `path.join(<repo root of this checkout>, 'plugin', 'engine', 'baseline-medium.json')`; the archive comes from a fake `deps.git` returning a common dir, proving it still resolves through git.
  - `test('AC9.1: nine qualifying records write thin: true, exit 0 and print the thin line', …)`.
  - `test('AC9.2: no qualifying medium record writes nothing and exits 1', …)` — only low records; exit 1; stderr equals `baseline: no size:medium record qualifies; nothing written\n` (written through `fail(1, 'no size:medium record qualifies; nothing written')`, whose prefix supplies `baseline: ` once); stdout is empty; nothing under root.
  - `test('--size low behaves exactly as no --size', …)` and `test('the last --size wins', …)`.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test tests/bin-lib/engine/baseline.test.js`
Expected: FAIL after Step 1 (unknown argument: --size)

- [ ] **Step 3: Implement** — `--size` joins `VALUE_FLAGS`; map `low → size:low`, `medium → size:medium`, anything else → `fail(2, …)` plus `USAGE` on stderr. Under medium: compute, then if `b.records.length === 0` fail(1, the no-qualifying line); else project, validate (a failed validation is exit 1 naming the errors), `fs.mkdirSync(dirname, { recursive: true })`, write, print the line(s). The success line's median is shown to four decimals like today's line (`Number(m.toFixed(4))`); the file keeps it unrounded. Update the header comment and the doc line for the new flag and the `root` dep.

- [ ] **Step 4: Run** the file — all pass.

- [ ] **Step 5: Commit** — message `Add --size medium to tools/engine-baseline.js — writes the committed medium baseline into the checkout (#7006)`.

### Task 4: The measured file (orchestrator, not a subagent)

**Role:** judgment

**Files:**
- Create: `plugin/engine/baseline-medium.json` (written by the tool, never by hand)
- Test: `tests/bin-lib/engine/baseline.test.js`

This is the real-input probe, run right after the tool ships (Task 3).

- [ ] **Step 1: Write the failing tests** (append)
  - `test('AC5.1, AC5.2: the committed medium baseline exists, validates and is size:medium (red while the file is absent)', …)` — reads `plugin/engine/baseline-medium.json` from the repository (`path.join(__dirname, '..', '..', '..', 'plugin', 'engine', 'baseline-medium.json')`); asserts it exists, `validateCommittedBaseline` passes, `size === 'size:medium'`, and the ABSOLUTE pattern, `sessionId` and `runId` do not occur in its text.
  - `test('AC6.1: the medium baseline is on both guarded lists', …)` — `isSensitivePath('plugin/engine/baseline-medium.json', mergeSensitivePaths)` (from `plugin/bin/lib/issues/blast-radius.js`, the list read via `resolveBlastRadiusConfig` the way `tests/bin-lib/engine/project-card.test.js` reads it) is true, and `matchesAny('plugin/engine/baseline-medium.json', card.guarded)` (from `plugin/bin/lib/engine/paths.js`, the card via `parseProjectCard`) is true.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test tests/bin-lib/engine/baseline.test.js`
Expected: FAIL after Step 1 (AC5.1: file absent)

- [ ] **Step 3: Measure** from the worktree: `node tools/engine-baseline.js --size medium --config-dir ~/.claude --config-dir <each ~/.claude-accounts/*/ folder holding projects/>` (literal paths). Record the printed line(s) to the run's `decisions.md` as an `AC evidence` entry and the full output to `$PIPELINE_RUN_DIR/evidence/baseline-medium.txt`. Independent count: `jq '.count, (.records|length), (.skipped|group_by(.reason)|map({(.[0].reason): length})|add)'` over the file, reconciled with the printed count. Exit 1 (no qualifying record) stops the task: log it and ask the orchestrator path (open item), never hand-write the file.

- [ ] **Step 4: Run** the file — all pass.

- [ ] **Step 5: Commit** — `git add plugin/engine/baseline-medium.json tests/bin-lib/engine/baseline.test.js`; message `Commit the measured session-lane baseline for a medium item (#7006)`.

### Task 5: Documents

**Role:** integration

**Files:**
- Modify: `docs/engine-files.md` (the `## Paths` table row after `baseline.json`; the `## Where the shapes live` bullet for `baseline.js`)
- Modify: `docs/engine-setup.md` (`## The baseline` gains `### The medium baseline`)
- Modify: `docs/plugin-structure.md` (the `plugin/engine/` entry names `baseline-medium.json`; the `engine-baseline.js` tools entry names `--size`)
- Test: `tests/bin-lib/engine/engine-files-doc.test.js`, `tests/bin-lib/engine/engine-setup-doc.test.js`

- [ ] **Step 1: Write the failing tests** (append)
  - `engine-files-doc.test.js`: `test('#7006: the paths table has a baseline-medium.json row and the shapes bullet names its fields', …)` — a `## Paths` row whose first cell is `\`plugin/engine/baseline-medium.json\`` and whose cells name `tools/engine-baseline.js --size medium` and `engine report`; the `## Where the shapes live` section includes `validateCommittedBaseline` and each of the ten field names in ticks.
  - `engine-setup-doc.test.js`: `test('#7006: the baseline section has the medium baseline step', …)` — `section(text, '## The baseline')` includes `### The medium baseline`, `node tools/engine-baseline.js --size medium`, `plugin/engine/baseline-medium.json`, `--config-dir` and `before the first switch-on`. The existing twelve-step first-day test stays unchanged.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test tests/bin-lib/engine/engine-files-doc.test.js tests/bin-lib/engine/engine-setup-doc.test.js`
Expected: FAIL after Step 1

- [ ] **Step 3: Write the prose.** engine-files.md row: `| \`plugin/engine/baseline-medium.json\` | In the repository, guarded data (both guarded lists hold \`plugin/engine/**\`) | \`tools/engine-baseline.js --size medium\`, run by the maintainer before the first switch-on and committed | \`engine report\`, from the release that prints the medium route's bar |`. Shapes bullet: `committedBaseline`/`validateCommittedBaseline` and the ten fields with one clause each (`weights` is `weights.json`'s `measured` date; `thin` true exactly when `count` is under ten; fields are only added to, never renamed or retyped). engine-setup.md subsection: what it is (the median per merged `size:medium` record by the same counting rule), the command with one `--config-dir` per account's config folder, that it writes into the checkout and the maintainer commits it, that only record and PR numbers, dates and points are kept, that a thin result is still committed, and to measure again if `weights.json` is rewritten before the switch-on. No personal path, account or host (the AC5.1 scanner). Edit the small-baseline paragraph that says `baseline.json` "is never committed" only if it would now read as covering the medium file.

- [ ] **Step 4: Run** both files — all pass.

- [ ] **Step 5: Commit** — message `Document the committed medium baseline — engine-files row and bullet, setup step (#7006)`.

## Spec coverage map

| Spec item | Task |
|---|---|
| Deliverable 1 (size param, skip reasons) | 1 |
| Deliverable 2 (ruleFor) | 1 |
| Deliverable 3 (committedBaseline, validator) | 2 |
| Deliverable 4 (tool --size, root, lines, exits) | 3 |
| Deliverable 5 (docs) | 5 |
| Deliverable 6 (measured file committed) | 4 |
| AC1.1, AC1.2 | 1 |
| AC2.1 | 1; AC2.2 | 2 |
| AC3.1 | 2 |
| AC4.1, AC4.2, AC4.3 | 3 |
| AC5.1 | 4 |
| AC6.1 | 4 |
| AC7.1 | 3 |
| AC8.1 | 3 |
| AC9.1, AC9.2 | 3 |
| AC10.1 | 2 |

