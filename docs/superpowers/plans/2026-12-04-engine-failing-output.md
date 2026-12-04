# Engine failing-output leads with the failing tests — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The output a failed Test (and a red CI run) hands the next Build worker leads with every failing test's block, deduplicated, then the totals lines, then as much of the tail as the limit leaves — instead of only the last 20,000 characters.

**Architecture:** A new pure module, `plugin/bin/lib/engine/failing-output.js`, holds a streaming failure collector (bounded memory) and one composer. `worker.js` `runTestCommand` feeds the collector beside its existing tail keeper and composes whenever a failure block was found, cut or not (Plan Review Clarification: Deliverable 1 has no exception for output that fits); `pulls.js` `jobLog` composes over the whole CI log before its cut; `worker-material.js` composes when it cuts a `failing-output` longer than the step's limit. Output with no failure block is today's text, byte for byte.

**Tech Stack:** Node 18+ CommonJS, `node:test`, no dependencies.

**Spec:** `.claude-tweaks/pipelines/2026-12-04T170409-spec-6582/work/6582-spec.md` (record #6582)

Scope keywords: tailKeeper, jobLog, cutTail

## Global Constraints

- `plugin/engine/process.json`, `plugin/engine/briefs/`, `docs/workers/` and `plugin/engine/scored.json` stay unchanged (Deliverable 6), so `tests/bin-lib/engine/scored-stamp.test.js` stays green with no re-score.
- No failure block found (a crash, a timeout, a runner printing neither format) → the material is today's tail, unchanged, byte for byte (Deliverable 5, AC3).
- The 3.9 MB output is never held whole: the runner holds the tail plus the collected failures, bounded (Deliverable 2, AC6).
- When the failure blocks alone exceed the limit, the first ones are kept whole and one line says how many more failed and names their files (Deliverable 3).
- Governing project skills: none of `.claude/skills/` applies. `engine-github-call-naming` (no new GitHub call: `jobLog`'s one `api` call is unchanged), `headless-worker-launch` (no sandbox rule, role or launch flag changes), `engine-crash-and-signal-tests` (no new move, checkpoint write or process start) and `engine-output-path-scrubbing` (the material goes to a worker, not to an event or a printed line) were each checked against the files below.
- Scope and edit discipline: "Commit tests only where the task asks for them or the repo already keeps tests for this kind of change, sized like the neighboring test files; scratch checks stay scratch. Touch only what the task requires — a pre-existing bug you notice is a follow-up to report, not a fix to fold in, unless the task cannot work without it. Don't reformat or "improve" adjacent code; edit in place rather than rewrite when the result is the same."
- Maturity `established`: for any task modifying pre-existing behavior, write a full characterization test covering edge cases before changing it.
- `#6572` (in flight) also edits `run-item.js` `testPhase`; this plan does not touch `run-item.js` at all, which keeps the overlap to none.

## Recognised formats (from real output, node 24 locally and node 20 in CI)

Every line is matched after stripping a leading GitHub Actions timestamp (`/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z /`); a kept block holds the stripped lines.

- **node spec reporter.** Under `✖ failing tests:` node prints, per failure: `test at <file>:<line>:<col>`, then `✖ <name> (<n>ms)`, then the error lines indented deeper than the `✖` line (whitespace-only lines inside count when a deeper line follows), ending at the first non-empty line not indented deeper. Node 24 prints the inline `✖ <name> (<n>ms)` with no body; node 20 prints the inline `✖` line with its indented body. A block is a `✖` line that has a `test at` line just before it **or** at least one deeper body line; a bodiless `✖` line with no `test at` line (node 24's inline line, the `✖ failing tests:` heading) is not a block.
- **TAP.** A block is a `not ok <n> - <name>` line (any indent) and the lines after it indented deeper (its YAML `---` … `...`), possibly none: a bodiless `not ok` line is a block. A block whose body holds `failureType: 'subtestsFailed'` (a parent of failed subtests) is dropped.
- **Dedup key:** the block's lines without its `test at` line, with a trailing ` (<number>ms)` removed from the `✖` line. A repeat is skipped; a repeat that carries a `test at` line where the first copy has none upgrades the first copy: a kept block is replaced in place (and moved to `more` if the longer text no longer fits within `limit`); an overflowed one has its `(file not named)` entry in `moreFiles` replaced by the `test at` file. The collector remembers, per dedup hash, whether the first copy was kept or overflowed and whether it had a file.
- **Its own lines.** The collector reads a composed text's own lines too, so composing twice loses nothing: `[N more failed, in: a, b]` adds N to `more` and its names to `moreFiles`; the `[failing tests: …]` and `[the last … characters of the output]` lines are skipped.
- **Streams.** `feed(chunk, stream)` keeps one partial-line carry per stream name, so a stderr chunk that arrives in the middle of a stdout line never joins it.
- **File of a block:** `test at <file>:<line>:<col>` or TAP `location: '<file>:<line>:<col>'`, with `:<line>:<col>` removed; neither present → `(file not named)`.
- **Totals lines:** `ℹ tests N`, `ℹ pass N`, `ℹ fail N` (spec) and `# tests N`, `# pass N`, `# fail N` (TAP), in order, the last 30 kept.

## Review Focus

1. A line split across two chunks (and a chunk split inside a surrogate pair) — the collector must match the whole line, never half of it. Owned by Task 1.
2. Two different failures that share a test name (two files each with `fails one`) — both survive dedup. Owned by Task 1.
3. A single failure block longer than the limit — kept, cut to the room left, never dropped and never over the limit. Owned by Task 1.
4. A run whose whole output fits within `commandOutput` — with no failure block, returned exactly as today; with one, it still leads with it, and the whole output follows as the tail when there is room. Owned by Task 2.
5. A failing-output already composed by `runTestCommand` and then cut again by a smaller material limit — the failures still lead. Owned by Task 3.

---

### Task 1: The failure collector and composer

**Role:** judgment
**Review risk:** high

**Files:**
- Create: `plugin/bin/lib/engine/failing-output.js`
- Create: `tests/bin-lib/engine/failing-output.test.js`
- Modify: `docs/plugin-structure.md:161` — add `failing-output.js` to the `plugin/bin/lib/engine/` list, after `worker-material.js`: "failing-output.js (the failing tests of a long test output: `createFailureCollector`, bounded, fed chunk by chunk, and `composeFailingOutput`/`leadWithFailures`, which put every failure block first, then the totals lines, then the tail, #6582)"

**Interfaces:**
- Produces:
  - `createFailureCollector({ limit: number }) -> { feed(chunk: string, stream?: string = 'out'): void, result(): Collected, heldSize(): number }` — `heldSize()` is the characters held (kept blocks, the open block, the partial line, totals, file names); it never exceeds `2 * limit + 8000`.
  - `Collected = { blocks: Array<{ text: string, file: string }>, more: number, moreFiles: string[], totals: string[] }` — `blocks` total at most `limit` characters; blocks found after that are counted in `more`, their files in `moreFiles` (unique, first 20, each at most 200 characters). The dedup set holds at most 10,000 sha1 hashes; past that, a block is counted without dedup.
  - `composeFailingOutput(collected: Collected, { tail: string, total: number, limit: number }) -> string | null` — `null` when `blocks` is empty and `more` is 0. Otherwise a string of at most `limit` characters, in this exact shape (lines joined by `\n`):
    ```
    [failing tests: {kept} failure block(s) from the whole output, each once]
    {kept blocks, joined by a blank line}
    [{more} more failed, in: {files joined by ", "}]        ← only when more > 0
    {totals lines}
    [the last {t} of {total} characters of the output]      ← omitted, with its tail, when fewer than 200 characters are left
    {the last t characters of tail, a leading lone low surrogate dropped}
    ```
    Blocks are taken in order while they fit; a block that does not fit is added to `more` (its file to the names). When even the first block does not fit, it is kept cut to the room left, its last line `[this block is cut]`.
  - `leadWithFailures(text: string, limit: number) -> string | null` — collects over `text` and composes with `tail: text.slice(-limit)`, `total: text.length`.

- [ ] **Step 1: Write the failing tests** in `tests/bin-lib/engine/failing-output.test.js` (each test name cites its AC clause; fixtures are literal strings built in the file, shaped like the real output above):
  - `AC1.1: node spec blocks are kept once each, with their test at line and assertion lines, plus the totals` — a node-20-shaped stream (inline `✖ fails one (0.5ms)` with a 3-line indented body, later `✖ failing tests:`, `test at tests/a.test.js:4:1`, the same `✖` line and body) and a second failure the same way → `result().blocks` has 2 entries, each text starts with `test at `, `blocks.map((b) => b.file)` equals `['tests/a.test.js', 'tests/b.test.js']`; `totals` equals `['ℹ tests 10', 'ℹ pass 8', 'ℹ fail 2']`.
  - `AC2.1: more blocks than fit keep the first whole and name how many more and their files` — node-20-shaped: 12 failures of ~1,000 characters each across 3 files, each printed inline first (no `test at`) and again under `✖ failing tests:` with `test at`, `limit: 5000` → composed text ≤ 5000, holds the first blocks whole, and a line matching `/^\[(\d+) more failed, in: .*tests\/c\.test\.js/m` whose count plus the kept count is 12, with no `(file not named)` in it.
  - `a composed text collected again keeps its more-count and files` — `leadWithFailures(composed, 3000)` of the AC2.1 output → its `[N more failed, in: …]` line counts the same 12 failures in all and still names `tests/c.test.js`.
  - `a stderr chunk inside a split stdout line does not corrupt it` — `feed('✖ fa', 'stdout')`, `feed('noise\n', 'stderr')`, `feed('ils one (1ms)\n  Error: x\n', 'stdout')` → one block whose first line is `✖ fails one (1ms)`.
  - `AC3.1: no failure block composes to null` — passing lines only, and a `✖ failing tests:` heading with nothing after it → `composeFailingOutput(...)` is `null`; `leadWithFailures('ok\n'.repeat(9000), 100)` is `null`.
  - `AC4.1: TAP not ok blocks are kept with their YAML, and a subtestsFailed parent is dropped` — the TAP shape above (nested `not ok 1 - inner fails`, parent `not ok 3 - group` with `failureType: 'subtestsFailed'`) → 2 blocks (`fails one`, `inner fails`), files from `location:`; totals `['# tests 5', '# pass 2', '# fail 3']`.
  - `AC5.1: GitHub Actions timestamps are stripped before matching` — every line prefixed `2026-12-03T10:56:40.8530039Z ` → same blocks as without the prefix, and no kept line starts with a digit-led timestamp.
  - `AC6.1: 50 MB fed in 64 KB chunks keeps heldSize bounded` — 50 MB of passing lines with 3 failure blocks spread through it, `limit: 20000`; after every chunk `heldSize() <= 2 * 20000 + 8000`; the 3 blocks are found.
  - `a line split across chunks is matched whole` — the same stream fed one character at a time gives the same `result()` as fed whole.
  - `two failures sharing a name in different files both survive` — two blocks named `fails one`, different `test at` files and stack paths → 2 blocks.
  - `a single block longer than the limit is kept cut, within the limit` — one block of 30,000 characters, `limit: 20000` → text ≤ 20000, contains `[this block is cut]`.
  - `the tail is omitted when fewer than 200 characters are left` — blocks filling all but 150 characters → no `[the last ` line.

- [ ] **Step 2: Run to verify they fail**

Run: `node tools/run-tests.js tests/bin-lib/engine/failing-output.test.js`
Expected: FAIL — `Cannot find module` for `failing-output`.

- [ ] **Step 3: Implement `failing-output.js`** with the interfaces above; a header comment states the two formats, the dedup key, the bounds and the composed shape. Line splitting keeps the partial last line between `feed` calls (cut to `limit` characters if it grows past it); pending whitespace-only lines inside a block are held until the next line decides whether they belong to it.

- [ ] **Step 4: Run to verify they pass**

Run: `node tools/run-tests.js tests/bin-lib/engine/failing-output.test.js`
Expected: PASS, all tests.

- [ ] **Step 5: Real-input probe (scratch, not committed).** Run `leadWithFailures` over two real red CI job logs, fetched with `gh api --allow-escape-sequences repos/thn-inc/claude-tweaks/actions/jobs/{id}/logs` and stripped of escapes the way `pulls.js` `jobLog` does (`.replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '').replace(/\x1b/g, '')`):
  - job `144197968568` (run 47090531304, 3,502,461 bytes, TAP; its one failure, `not ok 7656`, sits 7,800 lines before the end), `limit 20000` → expect a string ≤ 20000 that holds `not ok 7656 - no test file reads a repo-rooted markdown path`, `location: '/home/runner/work/claude-tweaks/claude-tweaks/tests/raw-markdown-read-conformance.test.js:532:1'`, `[failing tests: 1 failure block(s)`, and the totals `# tests 9315`, `# pass 9314`, `# fail 1`. Today's `text.slice(-20000)` of the same log holds only the job's git clean-up lines.
  - job `145115721574` (18,657 bytes, no failure block), `limit 5000` → expect `null`.
  Quote both outputs' first 400 characters and lengths in the task report verbatim. A mismatch is a defect in Step 3, fixed before Task 2.

- [ ] **Step 6: Commit**

```bash
git add plugin/bin/lib/engine/failing-output.js tests/bin-lib/engine/failing-output.test.js docs/plugin-structure.md
git commit -m "Add the engine's failing-output collector and composer — failures first, then totals, then the tail (#6582)"
```

### Task 2: runTestCommand leads with the failures

**Role:** integration

**Files:**
- Modify: `plugin/bin/lib/engine/worker.js` — `tailKeeper` (`result()` also returns `total`), `runTestCommand` (feed a collector beside `keeper`, stdout chunks as `'stdout'` and stderr chunks as `'stderr'`; `output` is `composeFailingOutput(collector.result(), { tail: text, total, limit: commandOutput }) ?? text`, cut or not; `cut` keeps the keeper's value), and the header comment at lines 48-49 ("`output` is … the end of it") rewritten to say the output leads with the failure blocks found in the whole output, then the totals, then as much of its end as fits, and is today's text (all of it, or the end of it) when none was found.
- Modify: `docs/plugin-structure.md:161` — test-step.js's "reads the failing output's tail" becomes "reads the failing output, which leads with the failing tests".
- Test: `tests/bin-lib/engine/worker.test.js`
- No change: `plugin/bin/lib/engine/test-step.js` and `run-item.js` pass `output` through as they do; `check.js`'s `Operation not permitted` probe reads `output` of a command that prints no failure block, so its text is unchanged.

**Interfaces:**
- Consumes: `createFailureCollector`, `composeFailingOutput` from Task 1.
- Produces: `runTestCommand`'s result shape unchanged (`{ outcome, reason, code, signal, output, cut, detail }`); `cut` keeps its meaning (the whole output was longer than `commandOutput`).

- [ ] **Step 1: Write the failing tests** (next to `the output is the last commandOutput characters…`, using `testRig`/`ranTest`/`said`):
  - `AC1.1: a 4 MB run with two failures in its first megabyte hands both, once each, with their test at lines, assertions and totals, within commandOutput` — feed node-20-shaped output: two failures (inline with body, and again under `✖ failing tests:` with `test at`) inside the first 1 MB, then passing `✔` lines to 4 MB, then `ℹ tests 40500`, `ℹ pass 40498`, `ℹ fail 2`; exit 1 → `outcome: 'failed'`, `cut: true`, `output.length <= 20000`, each failure's `✖` line occurs exactly once, both `test at` lines and assertion lines are present, the three totals lines are present.
  - `AC3.1: a cut output with no failure block is today's tail byte for byte` — 4 MB of passing lines → `output` equals `'[cut: the last ' + n + ' of ' + total + ' characters]\n' + lastN`, computed independently in the test.
  - `AC4.1: a TAP run is handled the same way` — 4 MB TAP with two `not ok` blocks early → both blocks once, `# fail 2` present, ≤ 20000.
  - `a run that fits within commandOutput still leads with its failure, the whole output following` — 5,000 characters holding one failure → `output` starts with `[failing tests: 1 failure block(s)`, ends with the whole fed text, `cut: false`; and a 5,000-character run with no failure equals the fed text.
  - `a stderr chunk arriving inside a split stdout failure line does not lose the failure` — stdout `'✖ fa'`, stderr `'warn\n'`, stdout `'ils one (1ms)\n  Error: x\n'`, then 25,000 characters of passing lines → the failure block leads the output.
- [ ] **Step 2: Run to verify they fail**

Run: `node tools/run-tests.js tests/bin-lib/engine/worker.test.js`
Expected: FAIL after Step 1 — the AC1.1, AC4.1, fits-whole and stderr-interleave tests; AC3.1 and the no-failure half pass already (characterization of today).
- [ ] **Step 3: Implement** the worker.js changes listed in Files.
- [ ] **Step 4: Run to verify they pass** — same command; PASS, every existing worker.test.js test included.
- [ ] **Step 5: Commit**

```bash
git add plugin/bin/lib/engine/worker.js tests/bin-lib/engine/worker.test.js docs/plugin-structure.md
git commit -m "Lead runTestCommand's cut output with the failing tests — the tail alone when none (#6582)"
```

### Task 3: The material cut keeps the failures

**Role:** integration

**Files:**
- Modify: `plugin/bin/lib/engine/worker-material.js` — `cutTail`: for `kind === 'failing-output'` and text longer than `limit`, use `leadWithFailures(text, limit)` when it is not `null` (`size` = its length); otherwise today's header-and-tail, unchanged. Comments at lines 6, 10 and 35 say a cut `failing-output` keeps its failure blocks first.
- Modify: `plugin/bin/lib/engine/build.js:21-22` — the same sentence in its material comment.
- Test: `tests/bin-lib/engine/build.test.js` (where `buildInput`'s cut is tested today, near line 137)

**Interfaces:**
- Consumes: `leadWithFailures` from Task 1.
- Produces: `materialSections`/`buildInput` signatures unchanged.

- [ ] **Step 1: Write the failing test** `a failing-output over its limit keeps its failure blocks first` — material `'failing-output'` = one TAP `not ok` block, then 25,000 characters of `ok` lines, the step limit 20000 → the `### failing-output` section holds the `not ok` block and is at most 20000 characters; and `a re-cut composed failing-output keeps its more-count` — material that is already a composed text with a `[7 more failed, in: tests/c.test.js]` line, cut to a smaller limit → the section still has a `more failed` line counting at least 7 and naming `tests/c.test.js`. The existing test at line 137 (no failure block) keeps passing unchanged (AC3.1's characterization at this layer).
- [ ] **Step 2: Run to verify it fails**

Run: `node tools/run-tests.js tests/bin-lib/engine/build.test.js`
Expected: FAIL after Step 1 — the new test (the `not ok` block is cut away).
- [ ] **Step 3: Implement** the `cutTail` change.
- [ ] **Step 4: Run to verify it passes** — same command; PASS.
- [ ] **Step 5: Commit**

```bash
git add plugin/bin/lib/engine/worker-material.js plugin/bin/lib/engine/build.js tests/bin-lib/engine/build.test.js
git commit -m "Keep the failure blocks when a failing-output is cut to the material limit (#6582)"
```

### Task 4: Red CI output leads with the failures

**Role:** integration

**Files:**
- Modify: `plugin/bin/lib/engine/pulls.js` — `jobLog`: return `leadWithFailures(text, max)` when it is not `null` (cut or not, as in Task 2), else today's `text.length > max ? text.slice(-max) : text`; its comment ("The last `max` characters of a job's log") says the failure blocks lead when there are any.
- No change: `plugin/bin/lib/engine/merge.js` — `output.slice(-outputMax(s))` cuts nothing, since `jobLog` returns at most `outputMax(s)` characters and the fallback line is short. `jobLog` consumer, pick-one: it hands the one returned string on as `failing-output`.
- No change: `tools/engine-identity-proof.js`, `tests/engine-identity-proof.test.js` — `jobLog` consumers that only prove the call is permitted; they read no log content, so the composition changes nothing they assert.
- No change: `docs/superpowers/plans/2026-12-01-merge-station-6386.md`, `docs/superpowers/plans/2026-12-03-engine-identity-proof.md` — dated plans, historical records never rewritten.
- Test: `tests/bin-lib/engine/pulls.test.js`, `tests/bin-lib/engine/merge.test.js`

**Interfaces:**
- Consumes: `leadWithFailures` from Task 1.
- Produces: `jobLog(github, slug, jobId, max) -> string` unchanged in signature and failure behavior (`''`).

- [ ] **Step 1: Write the failing tests**
  - `pulls.test.js`: `AC5.1: jobLog leads with the failure blocks of a log longer than max` — a timestamp-prefixed TAP log of 100,000 characters with one `not ok` block in its first 10% and `max` 20000 → result ≤ 20000, holds the block (timestamps stripped) and `# fail 1`. The existing `jobLog keeps the last max characters…` test stays unchanged (its logs hold no failure block). The existing merge test `ci red closes the pull request…` (a bodiless `not ok 1` log) keeps passing: its line still reaches the worker.
  - `merge.test.js`: `AC5.1: a red CI run's long log hands the next worker its failure blocks` — copy `ci red closes the pull request…` with `w.logs.set(JOB, …)` set to such a log longer than `commandOutput` → `w.launches[1].input` includes the `not ok` line and its `location:` line.
- [ ] **Step 2: Run to verify they fail**

Run: `node tools/run-tests.js tests/bin-lib/engine/pulls.test.js tests/bin-lib/engine/merge.test.js`
Expected: FAIL after Step 1 — the two new tests.
- [ ] **Step 3: Implement** the `jobLog` change.
- [ ] **Step 4: Run to verify they pass** — same command; PASS.
- [ ] **Step 5: Commit**

```bash
git add plugin/bin/lib/engine/pulls.js tests/bin-lib/engine/pulls.test.js tests/bin-lib/engine/merge.test.js
git commit -m "Lead a red CI run's handed-back log with its failure blocks (#6582)"
```

### Final verification (Common Step 5)

Waived AC7.1: `npm test` passing is proven by `/claude-tweaks:build` Common Step 5's verification run over the whole branch, not by a task's test step.

## Spec paths and scope-keyword hits that need no change

Waived plugin/engine/process.json: limits unchanged (Deliverable 6); no task edits it.
Waived plugin/engine/scored.json: no scored file changes, so the stamp stands.
Waived tests/bin-lib/engine/scored-stamp.test.js: stays green because no scored file changes; run by Common Step 5.
Waived plugin/bin/lib/engine/run-item.js: passes `r.output` through unchanged; the composition happens inside `runTestCommand` (Task 2).
Waived plugin/bin/lib/engine/merge.js: its `output.slice(-outputMax(s))` cuts nothing once `jobLog` returns at most `outputMax(s)` characters (Task 4).

Check B's other hits name a scope keyword without changing behavior: `test-step.js`, `check.js`, `sandbox.js`, `shapes.js` (read or validate `commandOutput`, unchanged), their tests and the proof tools, `tests/bin-lib/engine/process-fit.test.js`, `tests/bin-lib/engine/run-item.test.js` (asserts material equals the runner's `output`, still true), and dated plans and design notes under `docs/superpowers/` and `docs/engine-setup-measurements.md` (historical records, never rewritten).
