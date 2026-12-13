# Planner visit and its plan Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Run the plan station on the engine's medium route: a read-only planner worker writes a JSON plan that code validates, scrubs and keeps as `plan.json`, with `planState` on the checkpoint for the next part to read.

**Architecture:** A new module `plugin/bin/lib/engine/plan.js` holds every plan-station decision (done-when lines, the visit's input and size, the launch, the reply's parse, scrub and the end of a try) so that both callers — `run-item.js`'s new `planPhase` and the replay harness's `score-item.js` — call one implementation. `shapes.js` gains `validatePlan`, `checkpoint.phaseOf` routes a medium item from `schedule.workspace` to `plan` and from a set `planState` to `plan-check` (which this part leaves to today's unknown-step fault).

**Tech Stack:** Node 18+ CommonJS, `node --test`.

**Spec:** `.claude-tweaks/pipelines/2026-12-13T170835-spec-7021/work/7021-spec.md` (record #7021). Executors read both.

Scope keywords: planState, validatePlan, doneWhenLines, planPhase

## Global Constraints

- The small route does not change: for a small item `phaseOf` after `schedule.workspace` is still `implement`, no `plan.json` is written, and `tests/bin-lib/engine/run-item.test.js` passes **without an edit to its expected values**.
- Do not change the unknown-step fault line in `drive` (`its checkpoint's last step ${...} is not one this engine knows`): with this part merged alone, `plan-check` ends there.
- `plan.write` step values come from `plugin/engine/process.json` (tools `Read`, `Grep`, `Glob`; turns 30; context 120000; tries 2; due 900; material `issue` 12000, `key-file` 90000, `convention` 16000). Never hard-code them; read them with `workerSteps(proc).get('plan.write')`. Limits: `proc.limits.medium.tasks` (8), `proc.limits.medium.plan` (16000), `sendShare` 0.5. Brief size pin: `proc.fit.briefs.plan` = 900 tokens (`tokensFor(chars, 3)`).
- A reply is never repaired: it parses (`JSON.parse` of the reply text, trimmed) and validates, or it is an end without a valid plan.
- Order of a reply's handling: parse → `validatePlan` → scrub display text (`title`, each need's `words`) with `redactOrWithhold(s.scrub(t)).text` → write. `files` and `tests` are not rewritten. A withheld string (`redactOrWithhold` returned `WITHHELD_TEXT` from `plugin/bin/lib/walkthrough/redact.js`) becomes `a text that cannot be shown`, cut to the same limit (120 for a title, 300 for words); withholding never makes the reply invalid and uses no try.
- **Never run a real `node tools/engine-replay-score.js … --route medium` scoring run** (it spends one of the medium route's 2 attempts in `plugin/engine/bar.json`). Tests use fake launchers and temp roots only. Never edit `plugin/engine/scored.json` by hand.
- Shared files with sibling parts (`shapes.js`, `checkpoint.js`, `run-item.js`, `status.js`, `docs/engine-files.md`, `score-item.js`): add, never reorder or rewrite neighbouring code. A count or full listing pinned by a test is taken from main and this part's own addition added to it.
- Commit tests only where the task asks for them or the repo already keeps tests for this kind of change, sized like the neighboring test files; scratch checks stay scratch. Touch only what the task requires — a pre-existing bug you notice is a follow-up to report, not a fix to fold in, unless the task cannot work without it. Don't reformat or "improve" adjacent code; edit in place rather than rewrite when the result is the same.
- Run a test file with `node --test <file>` typed on its own (no `timeout`, `bash -c` or script wrapper), from the worktree root.

Governing project skills (quoted verbatim; each implementer of a listed task reads the named file under `.claude/skills/` in full before starting):

- `engine-replay-harness` (Tasks 3, 5, 6): "A decision the harness must take as the engine does (what a try's end means, which documents a trip hands over) goes into a shared engine module that both call." / "A change to the order (a new trip reason, a new phase between Build and Test, a different round-trip limit) is made in the matching mirror in the same change." / "A new brief (a later station's worker step) is unscored until the harness runs that step. The stamp test names it (`{name} is scored by no route: add it to a route's row in tools/engine-replay-score/stamp.js`); extend `score` in `score-item.js` to run the step, and add the file to its route's row, before writing a stamp over it." / "Never edit `scored.json` or its hash by hand, and never weaken `stamp.js` or the stamp test to get green".
- `engine-output-path-scrubbing` (Tasks 2, 5): "`s.scrub` | the engine folder with `<engine folder>`, the home with `~` … | every event's `text`, and any other field written into an event" / "Hand `waitFor` the unscrubbed text … A new caller of `waitFor` or `waitSetup` does the same."
- `headless-worker-launch` (Task 3): "For every command an allow rule admits, list its flags that write a file, read outside the working directory …, run a program … or reach the network, and probe each one through this module's own launcher." The planner admits no command: its tools are `Read`, `Grep`, `Glob` from the process data with `testCommand: null` exactly as `runReview`'s reviewer, so no new right is opened; Task 3's test asserts the tools and the null test command.
- `engine-crash-and-signal-tests` (Task 5): "A new move goes through `mv`, never a checkpoint write followed by its own event append." / "each worker's tokens in exactly one event".
- `station-event-producer-addition`: does not apply (no `station-events.jsonl` producer is added; the engine's own `events.jsonl` moves are covered by `engine-crash-and-signal-tests`).

## Review Focus

1. A key-file path from the issue body that escapes the working copy (`../x`, an absolute path, a symlink out) — it must be treated as not held (named in the missing line), never read. Pinned in Task 2.
2. A reply wrapped in a code fence or with prose around the JSON — invalid, uses a try (never repaired). Pinned in Task 2.
3. A crash after `plan.json` is written and before the move that sets `planState: 'written'` — the next run repeats the visit and overwrites `plan.json`; no second `finished` event. Pinned in Task 5.
4. A `planState: 'written'` checkpoint whose `plan.json` is missing — damaged checkpoint (`checkpoint-damaged`), not a silent pass to `plan-check`. Pinned in Task 5.
5. A medium item's process version changing mid-run — `processChanged` must re-resolve the medium route's models (`write`, `split`, `task`, `read`), not the small route's. Pinned in Task 5 (`run-item-plan.test.js`).

---

### Task 1: `validatePlan` in shapes.js

**Role:** integration

**Files:**
- Modify: `plugin/bin/lib/engine/shapes.js` (add `validatePlan`, `PLAN_TITLE_MAX = 120`, `PLAN_WORDS_MAX = 300`; export them)
- Test: `tests/bin-lib/engine/shapes.test.js`

**Interfaces:**
- Produces: `validatePlan(plan, { doneWhenCount, planLimit } = {}) -> { ok: boolean, errors: string[] }` — same return convention as `validateFindings` (its `result(errors)` helper). `planLimit` optional: when given, `JSON.stringify(plan).length > planLimit` is an error naming `plan`. `PLAN_TITLE_MAX`, `PLAN_WORDS_MAX`.

Shape (record Deliverable 3): `{ v: 1, tasks: [...] }`; each task exactly `{ n, title, files, doneWhen, tests, after, needs }`; `n` = position (1, 2, 3 … no gap/repeat); `title` non-empty string ≤ 120; `files` array of strings, each repository-relative (no leading `/`, no `..` segment, not empty); `doneWhen` integers in 1..doneWhenCount; `tests` array of strings; `after` integers ≥ 1 and < the task's `n`; `needs` array of `{ word, words, doneWhen }` with `word` in `NEEDS_WORDS`, `words` non-empty string ≤ 300, `doneWhen` integers in 1..doneWhenCount. It does **not** check task count, empty `files`, or coverage of done-when lines (Plan check's). Every error string names its field path, e.g. `tasks[1].after`, `tasks[1].n`, `tasks[0].doneWhen`, `tasks[0].files`, `tasks[0].needs[0].word`.

- [ ] **Step 1: Write the failing tests** (in `shapes.test.js`; a helper `task(n, over)` builds a valid task):
  - AC8: a task with `needs: [{ word: 'network', words: 'to add the package yaml', doneWhen: [] }]` → `ok: true`; with `word: 'shell'` → `ok: false` and some error matches `/shell/`.
  - AC9 (shape half): a 9-task plan with `doneWhenCount: 4` → `ok: true`. Task 2 with `after: [3]` → error matching `/tasks\[1\]\.after/`; numbers 1, 3 → `/tasks\[1\]\.n/`; `doneWhen: [5]` with `doneWhenCount: 4` → `/tasks\[0\]\.doneWhen/`; file `'../x'` → `/tasks\[0\]\.files/`.
  - `v: 2` with no `tasks` → `ok: false`; title of 121 chars → error `/title/`; a plan of 16001 JSON chars with `planLimit: 16000` → error `/plan/`; `'/abs'` file → error.
- [ ] **Step 2: Run** `node --test tests/bin-lib/engine/shapes.test.js` — Expected: FAIL (`validatePlan is not a function`).
- [ ] **Step 3: Implement** `validatePlan` beside `validateFindings`, reusing `isObject`, `result`, `checkVersion` helpers where they fit. A file whose `path.posix.normalize` differs is not required to be rejected; reject leading `/`, a `..` segment (split on `/` and `\`), and empty strings.
- [ ] **Step 4: Run** the same command — Expected: PASS.
- [ ] **Step 5: Commit** `git add plugin/bin/lib/engine/shapes.js tests/bin-lib/engine/shapes.test.js && git commit -m "Add validatePlan — the plan's shape for the plan station (#7021)"` (two separate commands if the guard refuses `&&`).

### Task 2: plan.js — done-when lines, the visit's input, the reply, plan.json

**Role:** integration
**Review risk:** high

**Files:**
- Create: `plugin/bin/lib/engine/plan.js`
- Modify: `docs/engine-files.md` (item files table near line 46: a `plan.json` row, and its shape paragraph with the record's JSON example and `planState`/`planInput` checkpoint keys)
- Test: `tests/bin-lib/engine/plan.test.js` (new)
- Test: `tests/bin-lib/engine/engine-files-doc.test.js` (only if it pins the item-file listing)

**Interfaces:**
- Consumes: Task 1 `validatePlan`, `PLAN_TITLE_MAX`, `PLAN_WORDS_MAX`; `findSection` from `plugin/bin/lib/markdown-blocks.js`; `checkLimits`, `fillBrief` from `worker-material.js`; `sizeVisit` from `visit-size.js`; `readObject`, `writeObject` from `checkpoint.js`; `redactOrWithhold`, `WITHHELD_TEXT` from `../walkthrough/redact`.
- Produces (all exported from `plan.js`):
  - `PLAN_STEP = 'plan.write'`, `CANNOT_SHOW = 'a text that cannot be shown'`
  - `doneWhenLines(body: string) -> { n, text }[]` — list items of `## Acceptance Criteria` in order, numbered from 1, a `[ ] `/`[x] ` checkbox prefix dropped; `[]` with no section.
  - `keyFileTexts(workDir: string, paths: string[]) -> { path, text: string|null }[]` — `text: null` for a path not held: absent, not a regular file, absolute, with a `..` segment, or whose realpath is outside `workDir`'s realpath. Never throws for one path.
  - `planInput({ proc, brief, issue, doneWhen, keyFiles, conventions }) -> { text, parts: { kind, chars }[], sha256 }` — `issue` is the body string, `keyFiles` is `keyFileTexts`' output, `conventions` is admit.json's `[{ read, text }]` in the order kept. Throws `Error('convention is N characters; the limit is L')` when `checkLimits({ convention: conventions }, step.material)` refuses (only the convention kind is checked by limit; issue and key files are measured by size). Text order: the brief filled with `{ turns: step.turns, tasks: proc.limits.medium.tasks }`, then `## The item` + body, then `## Done-when lines` as `1. a` lines, then `## Key files` with `#### {path}` + text per held file and one line `Not in the working copy: {p1}, {p2}` when any is not held, then `## Conventions` with `#### {read}` + text. `parts`: `brief`, `issue`, `done-when`, one `key-file` per held file carrying `name: {path}`, `convention` (one part, sum of texts; omitted when none). `sha256` is the hex sha256 of `text`.
  - `sizePlanVisit({ proc, parts }) -> { fits, size }` — calls `sizeVisit({ proc, route: 'medium', step: 'plan.write', parts })`; `size` is the checkpoint's `planSize`: `{ tokens, may, parts: [{ kind, name?, tokens }] }` (each `byPart` entry with its part's `name` when it has one, in the parts' order), so a later hold or give-back can name the large part (record Technical Approach).
  - `parsePlan(text: string|null, { doneWhen, limits }) -> { ok: true, plan } | { ok: false, why }` — `JSON.parse(String(text).trim())`; then `validatePlan(plan, { doneWhenCount: doneWhen.length, planLimit: limits.medium.plan })`; `why` is the parse error or the joined errors. Never refuses on task count.
  - `scrubPlan(plan, scrub: (t) => string) -> plan` — a copy with each `title` and need `words` passed through `redactOrWithhold(scrub(t))`; `WITHHELD_TEXT` → `CANNOT_SHOW`; each cut to its max.
  - `writePlan(itemDir, plan)` → `writeObject(itemDir, 'plan.json', plan)`. `readPlan(itemDir, { doneWhenCount, planLimit }) -> plan|null` → `readObject` (null when absent); a present file that fails `validatePlan` throws a `CheckpointError` with code `CHECKPOINT_INVALID` (use the same constructor checkpoint.js's `named()` uses — export it from checkpoint.js if it is not exported).

- [ ] **Step 1: Write the failing tests** in `plan.test.js`:
  - AC1: `doneWhenLines('## Acceptance Criteria\n\n- [ ] a\n- [ ] b\n- c\n')` deepEquals `[{ n: 1, text: 'a' }, { n: 2, text: 'b' }, { n: 3, text: 'c' }]`; a body with no such section → `[]`.
  - AC2: `planInput` with brief `'BRIEF {turns} {tasks}'`, body `'BODY'`, two done-when lines, key files `[{ path: 'a.js', text: 'AAA' }, { path: 'gone.js', text: null }]`, one convention: indices of `'BRIEF 30 8'` < `'BODY'` < `'1. '` < `'#### a.js'` < conventions heading; text contains exactly one line `Not in the working copy: gone.js` and no `#### gone.js`; `parts.map(p => p.kind)` deepEquals `['brief', 'issue', 'done-when', 'key-file', 'convention']`.
  - `keyFileTexts` over a temp dir: a held file returns its text; `'../x'`, an absolute path, a missing path and a symlink pointing outside each return `text: null` (Review Focus 1).
  - `sizePlanVisit` with a `key-file` part `{ kind: 'key-file', name: 'big.js', chars: 300000 }` and the shipped process → `fits: false` and `size.parts` holds `{ kind: 'key-file', name: 'big.js', tokens: 100000 }`; with small parts → `fits: true`.
  - `parsePlan`: `'not json'` → `ok: false`; a valid plan wrapped in `'```json\n…\n```'` → `ok: false` (Review Focus 2); a valid 9-task plan → `ok: true`; `doneWhen: [5]` with 4 lines → `ok: false` and `why` matches `/doneWhen/`.
  - AC12 (module half): `scrubPlan` with a `scrub` that replaces `/HOME` with `~` turns title `'edit /HOME/x'` into `'edit ~/x'`; a title holding a credential-shaped token (use a fixture value that `redactOrWithhold` withholds — find one in `tests/` for redact.js) becomes `'a text that cannot be shown'`; `files` and `tests` are unchanged.
  - `readPlan`: absent → `null`; `{ v: 2 }` written to `plan.json` → throws with `err.name === 'CheckpointError'`; a valid plan round-trips through `writePlan`/`readPlan`.
- [ ] **Step 2: Run** `node --test tests/bin-lib/engine/plan.test.js` — Expected: FAIL (cannot find module).
- [ ] **Step 3: Implement** `plan.js` per the Interfaces block (a header comment in the house style naming #7021 and the two callers). Update `docs/engine-files.md`: a `plan.json` row (`In the item's folder; the plan the planner wrote, validated and scrubbed | the engine | the engine`) and a short paragraph giving the shape (the record's JSON example), that `files`/`tests` are kept as written, and the checkpoint's additive `planState` (`written`, `ceiling`, `too-large`), `planInput` (sha256 of the visit's input) and `planSize` (the visit's size part by part).
- [ ] **Step 4: Run** `node --test tests/bin-lib/engine/plan.test.js` and `node --test tests/bin-lib/engine/engine-files-doc.test.js` — Expected: PASS.
- [ ] **Step 5: Commit** the four paths with message `Add plan.js — done-when lines, the plan visit's input and the plan's reply (#7021)`.

### Task 3: the planner's brief and its read-only launch

**Role:** integration
**Review risk:** high

**Files:**
- Create: `plugin/engine/briefs/plan.md`
- Modify: `plugin/bin/lib/engine/plan.js` (add `runPlan`, `planEnd`)
- Modify: `tools/engine-replay-score/stamp.js:23` (`medium: { files: ['plugin/engine/briefs/plan.md'], dirs: [] }`)
- Test: `tests/bin-lib/engine/plan.test.js`
- Test: `tests/bin-lib/engine/scored-stamp.test.js` (lines 296-300, the shipped-table test: medium row now names `plan.md`; retitle it)
- Test: `tests/bin-lib/engine/process-fit.test.js` (no edit expected — its "pinned brief sizes" test now reads the real brief)

**Interfaces:**
- Consumes: Task 2's `parsePlan`; `replyText` from `review.js`; `launchWorker` from `worker.js`; `setup` from `worker-material.js`; `checkpoint.readCheckpoint/writeCheckpoint/bump`; `judgeTry.launchEnd`.
- Produces:
  - `runPlan({ ctx, try: tryNo, input, doneWhen, signal }) -> { outcome, reason, detail, block, reply, outputFile, tallyFile, name, starts, try } | { setupFault: true, detail }` — mirrors `runReview` line for line: reads the checkpoint (none → setup fault), writes `starts` +1 before the launch, name `plan-{number}-{starts}`, launches with `step = workerSteps(proc).get('plan.write')`, `input` (the text from `planInput`), `testCommand: null`; `reply` is `parsePlan(replyText(outputFile), { doneWhen, limits: ctx.proc.limits })` only when `outcome === 'ended'`, else `null`.
  - `planEnd(r) -> { early } | { ceiling: true } | { passed: true, plan } | { entry: { outcome, reason, card } }` — the one decision both callers use: `judgeTry.launchEnd(r)` first (returned as `{ early }`); `r.outcome === 'ceiling'` → `{ ceiling: true }` (final, never another try); ended with `r.reply.ok` → passed; any other end → `entry` with `card: 'invalid'` for an ended worker whose reply failed and `card: 'none'` for a dead process, `reason` the launcher's (so `tries.familyOf` reads `silence` and `no-valid-card` as today).

Brief content (`plan.md`, ≤ 2700 characters so it stays within `fit.briefs.plan` 900 tokens at 3 chars/token): you read and write no file beyond reading with Read, Grep and Glob; you have at most `{turns}` turns; reply with one JSON object, the plan, and nothing else (no fence, no prose); at most `{tasks}` tasks; the shape `{ "v": 1, "tasks": [ { "n", "title", "files", "doneWhen", "tests", "after", "needs" } ] }` with one line on each field (files the task touches, repository-relative; the numbers of the done-when lines it satisfies; the tests that show it; the lower-numbered tasks it builds on; `needs` only for something no engine worker may do, each `{ "word", "words", "doneWhen" }` with a word of the closed list — github, sandbox, protected, network, tool, remove, rename, other — and your own words); every done-when line of the item belongs to at least one task. Use exactly the tokens `{turns}` and `{tasks}` and no other `{…}`.

- [ ] **Step 1: Write the failing tests** in `plan.test.js` (a fake `launchWorker` writes a stream-json output file whose last `result` line carries the reply, as `tests/bin-lib/engine/review.test.js` does):
  - AC4: the fake launcher receives `opts.step.tools` deepEqual `['Read', 'Grep', 'Glob']` and `opts.testCommand === null`; `opts.name === 'plan-7-1'` for item 7 with `starts: 0`, and the checkpoint on disk has `starts: 1` before the launcher is called.
  - a valid plan reply → `r.reply.ok === true`; `planEnd(r)` → `{ passed: true, plan }`; a `'not json'` reply → `planEnd(r).entry.card === 'invalid'`; `outcome: 'ceiling'` → `{ ceiling: true }`.
  - the shipped brief: `fillBrief(readText(BRIEFS_DIR/plan.md), { turns: 30, tasks: 8 })` does not throw and contains `'30'` and `'8'`.
  - `scored-stamp.test.js`: the shipped-table test expects `medium: { files: ['plugin/engine/briefs/plan.md'], dirs: [] }`.
- [ ] **Step 2: Run** `node --test tests/bin-lib/engine/plan.test.js` — Expected: FAIL (`runPlan is not a function`).
- [ ] **Step 3: Implement** `runPlan`, `planEnd`, write the brief, edit the medium row.
- [ ] **Step 4: Run** `node --test tests/bin-lib/engine/plan.test.js`, `node --test tests/bin-lib/engine/scored-stamp.test.js`, `node --test tests/bin-lib/engine/process-fit.test.js` — Expected: PASS each (the stamp test passes because the medium route has no stamp yet — `checkStamp` skips a route with no entry and no history).
- [ ] **Step 5: Commit** those paths: `Add the planner's brief and its read-only launch (#7021)`.

### Task 4: route plumbing — phaseOf, planState, NEXT_STEP, the medium route's models

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/checkpoint.js` (`phaseOf` at lines 286-304; `ADDITIVE` gains `planState`, `planInput` and `planSize`; header comment lists them)
- Modify: `plugin/bin/lib/engine/status.js:37` (`NEXT_STEP` gains `plan: 'plan · write'`)
- Modify: `plugin/bin/lib/engine/admit.js` (lines 99-106 and 157: `modelsFor(proc, policy, route = 'small')` resolves `routeWorkerSteps(proc, route)`; admit passes `ROUTE`)
- Modify: `plugin/bin/lib/engine/run-item.js:272` (`processChanged` passes `cp.route || 'small'` to `modelsFor`)
- Modify: `tools/engine-replay-score.js:59` callers of `modelsFor` only if they must pass the route (read them; a small-route default needs no edit)
- Test: `tests/bin-lib/engine/checkpoint.test.js`
- Test: `tests/bin-lib/engine/status.test.js`
- Test: `tests/bin-lib/engine/admit.test.js`
- Test: `tests/bin-lib/engine/run-item.test.js` (run, never edited — AC15.1)

**Interfaces:**
- Produces: `phaseOf(cp)` returns `'plan'` after `schedule.workspace` when `cp.route === 'medium'` (else `'implement'`, unchanged); at `plan.write`: `'plan-check'` when `cp.planState` is set, else `'plan'`. `ADDITIVE.planState`: one of `written`, `ceiling`, `too-large`; `ADDITIVE.planInput`: a 64-hex string. `ADDITIVE.planSize`: `{ tokens, may, parts }` with non-negative integer `tokens`/`may` and `parts` an array of `{ kind: string, name?: string, tokens: integer }`. `modelsFor(proc, policy, route = 'small')`.

- [ ] **Step 1: Write the failing tests:**
  - checkpoint.test: `phaseOf` of `last: schedule.workspace` with `route: 'medium'` → `'plan'`; with `route: 'small'` → `'implement'` (AC15 phaseOf half); `last: plan.write` with no `planState` → `'plan'`; with `planState: 'ceiling'` → `'plan-check'`; `'too-large'` → `'plan-check'` (AC10 phaseOf half); `writeCheckpoint` refuses `planState: 'bogus'` and accepts `'written'`.
  - status.test: an item at `schedule.workspace` on the medium route is shown with `plan · write` (follow the neighbouring NEXT_STEP test's form).
  - admit.test: AC13 — `Object.keys(modelsFor(proc, {}, 'medium')).sort()` deepEquals `['read', 'split', 'task', 'write']`; `modelsFor(proc, {})` keys sort to `['implement', 'read']`; `plannedEvent({ plan: { …, route: 'medium', stations: [...proc.routes.medium], models: modelsFor(proc, {}, 'medium') }, … })` validates with `validateEvent`.
- [ ] **Step 2: Run** each test file — Expected: FAIL on the new cases.
- [ ] **Step 3: Implement** the four edits.
- [ ] **Step 4: Run** `node --test tests/bin-lib/engine/checkpoint.test.js`, `…/status.test.js`, `…/admit.test.js`, `…/run-item.test.js` — Expected: PASS, with run-item.test.js unedited.
- [ ] **Step 5: Commit** `Route a medium item to the plan station — phaseOf, planState, NEXT_STEP, models (#7021)`.

### Task 5: planPhase in the step machine

**Role:** judgment
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/run-item.js` (new `planPhase`; `drive` dispatches `plan` and reads the plan at `plan-check`; `afterWorker` takes `where = PLAN_WRITE`; `recoverRestart` maps a `plan.write` worker; `silenceFault` rewinds plan's silence ends; header comment gains the plan rows)
- Test: `tests/bin-lib/engine/run-item-plan.test.js` (new; built on `tests/bin-lib/engine/engine-world.js` and the helpers `run-item.test.js` uses)

**Interfaces:**
- Consumes: Tasks 2-4 (`doneWhenLines`, `keyFileTexts`, `planInput`, `sizePlanVisit`, `runPlan`, `planEnd`, `scrubPlan`, `writePlan`, `readPlan`, `phaseOf`); `startWorker`, `afterWorker`, `pickGate`, `accountFor`, `hold`, `put`, `mv`, `waitSetup`, `silenceFault` in run-item/item-state.

Behaviour to implement (the record's Deliverables 6-8):

1. `planPhase(s, cp)`: `ends` = `cp.ends` when `last` is `plan.write`, else `[]`. `tries.afterEnds({ ends, silences, tries: step.tries })`: `fault` → `silenceFault(s, cp, PLAN_WRITE)`; `hold` → `hold(s, { reason: 'no-valid-card', where: PLAN_WRITE, checked: 'both tries of plan · write ended', found: ['plan · write used its 2 tries, each ending with no valid plan or a dead process'] })` (use `step.tries` in the text). Build the input from `checkpoint.readAdmit` (body, `keyFiles`, `conventions`) and `ensureCopy`'s working copy; a convention over its limit → `waitSetup` with the unscrubbed message at `PLAN_WRITE` (as Build does). Size it: not `fits` → one `put` (checkpoint alone, no event — name it in the header's list of event-less writes; settled at plan review: the event-examples part fixes no shape for this end, and Plan check's give-back is the item's first event after it) of `{ last: { ...PLAN_WRITE, try: 0 }, planState: 'too-large', planInput: sha256, planSize: size }` and return `null` (no pick, no worker). Otherwise `pickGate`, `accountFor`, stop check, `startWorker(s, cp, PLAN_WRITE, { prefix: 'plan', tryNo, step, extra: { ends, planInput: sha256, planSize: size }, pick })` (so `planInput` and `planSize` are on the checkpoint at every end), `runPlan`, then `afterWorker(..., { where: PLAN_WRITE, ends })`. Do not call `processChanged` here (a changed process is taken up when Build starts).
2. `afterWorker` with `where === PLAN_WRITE` judges with `planEnd` (a `judgePlan(s, cp, r, ends)` beside `judgeReview`); tries from `workerSteps(proc).get('plan.write').tries`. Passed: `writePlan(s.itemDir, scrubPlan(plan, s.scrub))` **before** the closing move; the move's patch is `{ planState: 'written', last: { ...PLAN_WRITE, try: tryNo } }`; the `finished` event carries `outcome: 'passed'` and `tasks: plan.tasks.length` (shape of `plugin/engine/examples/events.jsonl` line 41). Ceiling: patch `{ planState: 'ceiling', last: { ...PLAN_WRITE, try: tryNo } }`, `finished` with `outcome: 'ceiling'`. Other ends: `ends` grows, `last: { ...PLAN_WRITE, try: ends.length }`, silences counted as `judgeReview` does. Build's and Review's paths stay byte-for-byte in behaviour.
3. `drive`: `phase === 'plan'` → `planPhase`. `phase === 'plan-check'`: when `cp.planState === 'written'`, `readPlan` with the admitted body's done-when count and `limits.medium.plan`; a `null` result throws the same `CheckpointError` (`plan.json is missing`); then fall through to the unchanged unknown-step fault line. `closeBuildPackages` already runs for every phase other than `implement`.
4. `recoverRestart`: a worker whose `step` is `keyOf(PLAN_WRITE)` maps to `PLAN_WRITE`. `silenceFault` at `PLAN_WRITE`: `reset = { ends: <non-silence ends>, last: { ...PLAN_WRITE, try: <their count> } }`.

Failure-path table:

| call | failure | next move | log |
|---|---|---|---|
| `readAdmit` / `readPlan` | damaged file | throw → `failure` → `faulted` `checkpoint-damaged`, nothing changed | the fault line |
| `planInput` | convention over limit | `waitSetup` at plan · write, no try | waiting event |
| `sizePlanVisit` | does not fit | `put` `planState: 'too-large'`, no worker | printed line `plan · too large to send` via `s.say` |
| `runPlan` | setup fault | `afterWorker`'s fault branch (wait, no try) | as Build |
| `runPlan` | invalid reply / dead | an end, a try used; 2 → `no-valid-card` hold | finished/interrupted event |
| `writePlan` | throws | `afterWorker`'s guard → fault, step repeated, no try | as Build |

- [ ] **Step 1: Write the failing tests** in `run-item-plan.test.js` (a medium item whose checkpoint starts at `last: schedule.workspace` with `route: 'medium'`, medium `models` and an `admit.json` whose body has a 4-line `## Acceptance Criteria`; a fake `launchWorker` scripts the replies):
  - AC3: a valid 4-task reply → `plan.json` passes `validatePlan`, checkpoint `last` is `plan.write`, `planState === 'written'`, `planInput` is 64 hex, `planSize.tokens` > 0; exactly one `started` and one `finished` event at `plan`/`write`, both pass `validateEvent`, the finished one with `tasks: 4`; the run's result is today's unknown-step fault naming `plan · write`.
  - AC4 (engine half): the launcher got tools `['Read', 'Grep', 'Glob']` and `testCommand: null`.
  - AC5: replies `'not json'` then a valid plan → two launches, `plan.json` written. Two invalid replies → result `end: 'held'`, the `held` event's reason `no-valid-card` and station `plan`.
  - AC6: outcome `ceiling` → one launch, no `plan.json`, `planState: 'ceiling'`.
  - AC7: a key file of 300,000 characters in the working copy → no launch, `planState: 'too-large'`, `planSize.parts` names that key file, and no event at `plan.write` is appended.
  - AC10: a checkpoint at `plan.write` with `planState: 'ceiling'` run again → no launch; same with `'too-large'`.
  - AC11: `planState: 'written'` and `plan.json` = `{ v: 2 }` → result `end: 'faulted'`, `reason: 'checkpoint-damaged'`; `planState` still `'written'` on disk. Same reason with `plan.json` absent (Review Focus 4).
  - AC12 (engine half): a reply whose title holds the home path is written with `~`; a title `redactOrWithhold` withholds is written as `'a text that cannot be shown'` and `planState === 'written'` with one launch.
  - AC14: a checkpoint with `worker: { step: 'plan.write', … }` and a dead `engine` record (the restart fixture `run-item.test.js` uses for Build) → one `interrupted` event with reason `engine-restart` at `plan`/`write`, `ends` unchanged, then the visit runs again.
  - Review Focus 3: a `plan.json` already on disk with `planState` unset (the crash window) → the visit runs once and the file is overwritten; one `finished` event.
  - Review Focus 5: a medium checkpoint at `build.implement` try 0 whose `process` differs from the installed one, run with a `deps.beforeStep` that returns a gate on its second call (so the run stops right after `processChanged`'s `buildAgain` write, before any launch): the checkpoint's `models` keys sort to `['read', 'split', 'task', 'write']`. What Build does next with a medium item is the task-a-visit part's, not asserted here.
- [ ] **Step 2: Run** `node --test tests/bin-lib/engine/run-item-plan.test.js` — Expected: FAIL.
- [ ] **Step 3: Implement** per the behaviour list.
- [ ] **Step 4: Run** `node --test tests/bin-lib/engine/run-item-plan.test.js` and `node --test tests/bin-lib/engine/run-item.test.js` — Expected: PASS; `git diff --stat tests/bin-lib/engine/run-item.test.js` prints nothing (AC15).
- [ ] **Step 5: Commit** `Run the planner visit at the plan station (#7021)`.

### Task 6: the replay harness runs the plan station on the medium route

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `tools/engine-replay-score.js` (line ~160: `modelsFor(proc, policy, route)` with the route being scored, so a medium run's `models` carry `write`)
- Modify: `tools/engine-replay-score/score-item.js` (`STATIONS` at line 535 gains `plan: 'plan'`; a `planTries` mirror of `planPhase`; `score` runs it before Build when `route === 'medium'`; `passOf` reads a plan end)
- Test: `tests/engine-replay-score/score-item.test.js`
- Test: `tests/engine-replay-score/cli.test.js` (line 441: the medium route is no longer refused at `plan`; keep a refusal test by using a route the harness still cannot replay — a temp process with an unknown station)

**Interfaces:**
- Consumes: `doneWhenLines`, `keyFileTexts`, `planInput`, `sizePlanVisit`, `runPlan`, `planEnd`, `scrubPlan`, `writePlan` from `plugin/bin/lib/engine/plan.js`; `tries.afterEnds`.
- Consumes also: `models.write` from the CLI's `modelsFor(proc, policy, route)`; the planner's ctx takes its model and effort from `models.write` as `buildTries` takes Build's from `models.implement`.
- Produces: `planTries({ ctx, itemDir, workDir, issue, keyFiles, conventions, proc, signal }) -> { planState: 'written'|'ceiling'|'too-large'|null, held: boolean, tokens }` (comment: "follows run-item.js planPhase"); a medium line with `planState` other than `written`, or `held`, ends the item there with `pass: false` and later stations not run. The replayed item's working copy is the one `score` already makes for Build; `plan.json` is written to the item's folder.

- [ ] **Step 1: Write the failing tests** in `score-item.test.js` (one-item set and fake launcher as the existing medium/small cases do):
  - AC17: `scoreItem({ …, route: 'medium', models: modelsFor(proc, {}, 'medium') })` with a fake launcher replying a valid plan to the `plan-` worker writes `plan.json` in the item's folder, and the plan launch's `opts.model` is `models.write`'s model; the same item with `route: 'small'` writes none. A CLI test (`cli.test.js`) runs `--route medium` with a fake `scoreItem` and asserts it received `models` with a `write` key.
  - AC16: a fake planner ending at `ceiling` → the line's `pass === false` and no Build worker launched.
  - cli.test.js:441 rewritten so `--route medium` is no longer refused at the plan station.
- [ ] **Step 2: Run** `node --test tests/engine-replay-score/score-item.test.js` — Expected: FAIL.
- [ ] **Step 3: Implement.** Decisions come from `plan.js` only (no copy of `planEnd` in the harness).
- [ ] **Step 4: Run** `node --test tests/engine-replay-score/score-item.test.js`, `node --test tests/engine-replay-score/cli.test.js`, `node --test tests/bin-lib/engine/scored-stamp.test.js` — Expected: PASS.
- [ ] **Step 5: Commit** `Replay the plan station on the medium route (#7021)`.

## Spec coverage map

| Spec item | Task |
|---|---|
| Deliverable 1 (brief) | 3 |
| Deliverable 2 (plan.js) | 2, 3 |
| Deliverable 3 (validatePlan) | 1 |
| Deliverable 4 (plan.json, readPlan) | 2, 5 |
| Deliverable 5 (handling order, scrub) | 2, 5 |
| Deliverable 6 (phaseOf, drive) | 4, 5 |
| Deliverable 7 (planPhase) | 5 |
| Deliverable 8 (ends) | 3, 5 |
| Deliverable 9 (planned event, modelsFor) | 4 |
| Deliverable 10 (engine-files.md) | 2 |
| Deliverable 11 (score tool) | 6 |
| AC1.1, AC1.2, AC2.1, AC2.2 | 2 |
| AC3.1 | 5 |
| AC4.1 | 3 (module), 5 (engine) |
| AC5.1, AC5.2 | 5 |
| AC6.1, AC7.1 | 5 |
| AC8.1, AC8.2, AC9.1 | 1 |
| AC9.2 | 1 (each fails naming the field), 5 (an invalid reply uses a try, via AC5.1's path) |
| AC10.1, AC10.2 | 4 (phaseOf), 5 (no launch) |
| AC11.1 | 5 |
| AC12.1, AC12.2 | 2 (scrubPlan), 5 (written by the engine, visit passed) |
| AC13.1, AC13.2 | 4 |
| AC14.1 | 5 |
| AC15.1 | 4 (phaseOf), 5 (run-item.test.js unedited) |
| AC16.1, AC17.1, AC17.2 | 6 |
