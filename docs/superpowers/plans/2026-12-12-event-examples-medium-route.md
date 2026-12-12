# Event examples for the medium route — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix, in example lines, the shape of the plan station's events and a build visit's task, and add the closed `NEEDS_WORDS` list, so the hub (thn-inc/dispatch) can be built against the examples before the engine writes them.

**Architecture:** `plugin/bin/lib/engine/shapes.js` gains one exported frozen list (`NEEDS_WORDS`) and two optional event fields (`task`, `tasks`) checked in `validateEvent`. `plugin/engine/examples/events.jsonl` gains nine lines for item 7010 at its end. `docs/engine-files.md` gains a section "The medium route's events". No event kind is added.

**Tech Stack:** Node 18+ CommonJS, `node:test` run through `node tools/run-tests.js`.

**Spec:** `.claude-tweaks/pipelines/archive/2026-12-12T171801-spec-7020/work/7020-spec.md` (record #7020)

Scope keywords: NEEDS_WORDS

## Global Constraints

- Add-only contract (`docs/engine-files.md` "Versions and change"): no required list gains a field, no known field changes type, no kind is added or removed. `EVENT_KINDS.length` stays what main holds (16 at plan time; the record's "15" predates siblings).
- `NEEDS_WORDS` = `['github', 'sandbox', 'protected', 'network', 'tool', 'remove', 'rename', 'other']`, in that order, frozen, exported from `shapes.js` — the only spelling of the list in code.
- The example file stays LF with exactly one newline after the last line. Its existing lines stay byte-identical (`git diff` shows only added lines at the end).
- Counts are main's value plus this part's own: example lines = main's count + 9 (33 + 9 = 42 at plan time). If a sibling merges first, re-read main's count at the pre-merge catch-up and add 9 to it.
- Step names are fixed with the process data's (Routes as data and the size of every visit): plan station `write`, `check`, `split`; build station `task`.
- Commit subjects: `{Verb} {what} — {detail}`, no conventional-commit prefix.
- Public contract: every new example line still validates under release 1's frozen required lists and field types (tests/bin-lib/engine/release-compat.test.js passes unchanged), and each of the nine lines with `task`/`tasks` deleted validates under today's validator, so a copied validator in thn-inc/dispatch or cc-router that accepts unknown fields keeps accepting every line.

## Review Focus

- `task` given as an array (`[2, 5]`) or `null`: must fail as "task must be object" — `typeErrors` handles arrays/null via `typeOf`; Task 2 pins both.
- `task.n`/`task.of` given as a numeric string (`"2"`) or a float (`2.5`): must fail naming `task.n` / `task.of`; Task 2 pins both.
- `tasks` on a `finished` event whose station is `plan` but step is `check`: must fail (only `plan.write` and `plan.split` carry it); Task 2 pins it.
- The guard test must not trip on unrelated arrays that hold only one of the two words (e.g. the fs-mutator lists that hold `'rename'`) and must ignore comments; Task 1 pins both.
- A merge that drops or reorders the 7010 lines while another sibling adds lines (total unchanged): must fail by name; Task 3's ordered-presence check pins it.

## Build-time facts (probed 2026-12-12 against origin/main 45f3c57775)

- `validateEvent` already accepts all nine lines below (unknown steps pass on common fields; unknown fields pass). `knownSteps` does not yet hold any `plan.*` or `build.task` step, so Routes as data has not merged: the `knownSteps` check deliverable belongs to whichever of the two merges second — re-check at the pre-merge catch-up; if `knownSteps(loadProcess())` then includes `plan.write`, add that check to `shapes.test.js` in this branch.
- Appending the nine lines changes exactly four tests on main: `shapes.test.js` "AC1.1: every event line in the example validates" (count), `shapes.test.js` "every example field has the frozen type" (needs `task`/`tasks` in `FIELD_TYPES.event` — Task 2), and two `report.test.js` tests comparing against `tests/bin-lib/engine/fixtures/report-expected.txt` (the report aggregates over every item in the file, so a new item moves its period counts). `engine-cli.test.js`, `accept.test.js`, `release-compat.test.js`, `measured-kind.test.js` pass unchanged.
- Record correction: the record's AC "report.test.js passes without an edit to its expected values" cannot hold — the report counts the whole file. Resolved per the Technical Approach and the remaining ACs: `report.test.js`'s code is untouched; its fixture `report-expected.txt` is updated by exactly the eight aggregate lines listed in Task 3.

---

### Task 1: The closed Needs list and its guard

**Files:**
- Modify: `plugin/bin/lib/engine/shapes.js` (add the constant near the other closed vocabularies, e.g. beside `SENT_BACK_REASONS`; add it to `module.exports`)
- Create: `tests/bin-lib/engine/needs-list-scan.test.js`

**Interfaces:**
- Produces: `NEEDS_WORDS: readonly string[]` exported from `plugin/bin/lib/engine/shapes.js`. Exported helper in the test file is not needed by other tasks.

- [ ] **Step 1: Write the failing test** `tests/bin-lib/engine/needs-list-scan.test.js` (header comment in the style of `set-aside-label-scan.test.js`: what it guards, its recall limits). It defines `findNeedsCopies(code: string): {line:number,text:string}[]` — runs the source through `stripComments` from `tests/helpers/strip-comments` (check `stripperVerdict` the way `set-aside-label-scan.test.js` does), then finds every array literal (`[` … matching `]`, no nesting needed beyond skipping string contents) whose string literals (`'…'`, `"…"`, `\`…\``) include both `network` and `rename`. Tests:
  - `NEEDS_WORDS is the eight words of walk 3b, in order, frozen`: `assert.deepStrictEqual([...NEEDS_WORDS], ['github','sandbox','protected','network','tool','remove','rename','other'])`; `assert.ok(Object.isFrozen(NEEDS_WORDS))`.
  - `no module under plugin/bin other than shapes.js spells the Needs list`: walk every `.js` under `plugin/bin` recursively, skip `plugin/bin/lib/engine/shapes.js`, assert `findNeedsCopies` is empty for each, message naming file:line.
  - `shapes.js holds exactly one spelling`: `findNeedsCopies(shapes.js source).length === 1`.
  - `the scan finds a planted copy`: `findNeedsCopies("const X = ['github', 'network', 'rename'];").length === 1`; also with double quotes and with the array split across lines.
  - `the scan ignores a comment and an array with only one of the words`: `findNeedsCopies("// ['network', 'rename']\nconst M = ['writeFile', 'rename'];")` is empty.

- [ ] **Step 2: Run test to verify it fails**

Run: `node tools/run-tests.js tests/bin-lib/engine/needs-list-scan.test.js`
Expected: FAIL (NEEDS_WORDS is undefined)

- [ ] **Step 3: Add `const NEEDS_WORDS = Object.freeze(['github', 'sandbox', 'protected', 'network', 'tool', 'remove', 'rename', 'other'])` to `shapes.js`** with a one-line comment: the closed `Needs:` list (walk 3b); read by the planner's task need, the plan check, the Limits table and Give-back act; no event field reads it yet. Export it.

- [ ] **Step 4: Run test to verify it passes**

Run: `node tools/run-tests.js tests/bin-lib/engine/needs-list-scan.test.js tests/bin-lib/engine/shapes.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add plugin/bin/lib/engine/shapes.js tests/bin-lib/engine/needs-list-scan.test.js
git commit -m "Add NEEDS_WORDS to the engine shapes — the closed Needs list and a guard against a second copy"
```

### Task 2: The task and tasks event fields

**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/shapes.js` — `FIELD_TYPES.event` (around line 328) and `validateEvent`
- Test: `tests/bin-lib/engine/shapes.test.js`

**Interfaces:**
- Consumes: nothing from Task 1.
- Produces: `FIELD_TYPES.event.task = ['object']`, `FIELD_TYPES.event.tasks = ['integer']`; `validateEvent` error strings below (Task 3's lines rely on them passing).

- [ ] **Step 1: Write the failing tests** in `shapes.test.js` (append near the other per-field tests). Base events built inline (`v:2, key:'k'.repeat(16), at:'2026-12-10T10:00:00.000Z', repo:'o/r', item:7010, order:null, account:'a1'`): a `started` at `build.task` (`try:1, due:'2026-12-10T10:20:00Z'`), a `finished` at `plan.write` (`try:1, outcome:'passed'`), a `held` (`text:'t'`).
  - `task and tasks are pinned types`: `assert.deepStrictEqual(FIELD_TYPES.event.task, ['object'])`, `assert.deepStrictEqual(FIELD_TYPES.event.tasks, ['integer'])`.
  - `a task on started, finished and sent-back passes, and an extra key passes`: `{task:{n:2,of:5}}` on started/finished(build.task)/sent-back (`to:'build', reason:'tests-failed'`) → `{ ok: true, errors: [] }`; `{task:{n:2,of:5,title:'x'}}` → ok.
  - `a bad task fails, naming the field`: for each of `{n:6,of:5}`, `{n:0,of:5}`, `{n:2}`, `3`, `[2,5]`, `null`, `{n:'2',of:5}`, `{n:2,of:2.5}`: `r.ok === false` and `r.errors.some((m) => m.startsWith('task'))`.
  - `task on a held event fails`: `{...held, task:{n:1,of:2}}` → errors include `'task is allowed only on started, finished and sent-back events'`.
  - `tasks rides only on a finished event at plan.write or plan.split`: `tasks:4` on finished `plan.write` and `plan.split` → ok; `tasks:0` → errors include `'tasks must be a positive integer'`; `tasks:4` on the `started` event, on a finished `build.task`, on a finished `plan.check` → errors include `'tasks is allowed only on a finished event at plan.write or plan.split'`.

- [ ] **Step 2: Run test to verify it fails**

Run: `node tools/run-tests.js tests/bin-lib/engine/shapes.test.js`
Expected: FAIL after Step 1 (task/tasks not pinned; no task/tasks errors)

- [ ] **Step 3: Implement in `shapes.js`**: add `task: ['object'], tasks: ['integer']` to `FIELD_TYPES.event` with a comment (`// the medium route's task of a visit and the plan's task count (#7020)`). In `validateEvent`, after `typeErrors`, add the checks with exactly these messages: `task is allowed only on started, finished and sent-back events`; when `event.task` is an object: `task.n must be a positive integer` / `task.of must be a positive integer` (missing, non-integer, or < 1), and when both are valid and `n > of`: `task.n must not exceed task.of`; when `isInt(event.tasks)` and `< 1`: `tasks must be a positive integer`; when `'tasks' in event` and not (`kind === 'finished'` and `station === 'plan'` and `step` is `write` or `split`): `tasks is allowed only on a finished event at plan.write or plan.split`. Whether `task.of` equals the latest `tasks` is not checked (events are history).

- [ ] **Step 4: Run tests to verify they pass**

Run: `node tools/run-tests.js tests/bin-lib/engine/shapes.test.js tests/bin-lib/engine/release-compat.test.js tests/bin-lib/engine/engine-files-doc.test.js`
Expected: PASS (release-compat unchanged)

- [ ] **Step 5: Commit**

```bash
git add plugin/bin/lib/engine/shapes.js tests/bin-lib/engine/shapes.test.js
git commit -m "Add the task and tasks event fields — optional, checked by kind and step"
```

### Task 3: Nine example lines for item 7010

**Files:**
- Modify: `plugin/engine/examples/events.jsonl` (append nine lines)
- Modify: `tests/bin-lib/engine/shapes.test.js` (AC1.1 count; two new tests)
- Modify: `tests/bin-lib/engine/fixtures/report-expected.txt` (eight aggregate lines)

**Interfaces:**
- Consumes: Task 2's `task`/`tasks` types (otherwise "every example field has the frozen type" fails).

- [ ] **Step 1: Write the failing tests** in `shapes.test.js`:
  - In "AC1.1: every event line in the example validates": change `assert.strictEqual(parsed.length, 33)` to `42` (main's count + 9).
  - New `the nine medium-route lines for 7010 are present, in order`: `EVENTS.filter((e) => e.item === 7010).map((e) => [e.kind, e.station, e.step, e.task ? \`${e.task.n}/${e.task.of}\` : null, e.tasks ?? null])` deep-equals `[['planned','schedule','admit',null,null],['started','plan','write',null,null],['finished','plan','write',null,4],['finished','plan','check',null,null],['started','plan','split',null,null],['finished','plan','split',null,5],['started','build','task','2/5',null],['finished','build','task','2/5',null],['sent-back','test','affected','3/5',null]]`. (Present in order only — not "the last nine lines": a sibling part appending after this one must keep it green.)
  - New `each 7010 line validates with task and tasks deleted`: for each 7010 event, delete `task`/`tasks` on a copy → `{ ok: true, errors: [] }`.

- [ ] **Step 2: Run test to verify it fails**

Run: `node tools/run-tests.js tests/bin-lib/engine/shapes.test.js`
Expected: FAIL after Step 1 (33 lines, no 7010 lines)

- [ ] **Step 3: Append exactly these nine lines** to `plugin/engine/examples/events.jsonl` (append with a file write that keeps the existing bytes; the file ends with one `\n`):

```jsonl
{"v":2,"key":"a710…","at":"2026-12-10T09:00:01.000Z","repo":"thn-inc/claude-tweaks","item":7010,"order":null,"account":"a1","kind":"planned","station":"schedule","step":"admit","process":"build-an-item@1","route":"medium","stations":["schedule","plan","build","test","review","merge","accept"],"card":"5c2e81a","models":{"write":"opus/medium","split":"opus/medium","task":"sonnet/medium","read":"opus/medium"},"mode":"loop"}
{"v":2,"key":"a711…","at":"2026-12-10T09:00:05.000Z","repo":"thn-inc/claude-tweaks","item":7010,"order":null,"account":"a1","kind":"started","station":"plan","step":"write","try":1,"due":"2026-12-10T09:20:05Z"}
{"v":2,"key":"a712…","at":"2026-12-10T09:06:12.300Z","repo":"thn-inc/claude-tweaks","item":7010,"order":null,"account":"a1","kind":"finished","station":"plan","step":"write","try":1,"outcome":"passed","ms":367300,"worker":{"model":"opus","effort":"medium","turns":14,"firstTurn":13940,"rewritten":610,"tokens":{"input":6100,"output":4210,"cacheWrite":26800,"cacheRead":301200}},"tasks":4}
{"v":2,"key":"a713…","at":"2026-12-10T09:06:20.000Z","repo":"thn-inc/claude-tweaks","item":7010,"order":null,"account":"a1","kind":"finished","station":"plan","step":"check","try":1,"outcome":"split","ms":1200}
{"v":2,"key":"a714…","at":"2026-12-10T09:06:25.000Z","repo":"thn-inc/claude-tweaks","item":7010,"order":null,"account":"a1","kind":"started","station":"plan","step":"split","try":1,"due":"2026-12-10T09:26:25Z"}
{"v":2,"key":"a715…","at":"2026-12-10T09:10:40.500Z","repo":"thn-inc/claude-tweaks","item":7010,"order":null,"account":"a1","kind":"finished","station":"plan","step":"split","try":1,"outcome":"passed","ms":255500,"worker":{"model":"opus","effort":"medium","turns":9,"firstTurn":13940,"rewritten":420,"tokens":{"input":4300,"output":2950,"cacheWrite":25100,"cacheRead":188400}},"tasks":5}
{"v":2,"key":"a716…","at":"2026-12-10T09:11:00.000Z","repo":"thn-inc/claude-tweaks","item":7010,"order":null,"account":"a1","kind":"started","station":"build","step":"task","try":1,"due":"2026-12-10T09:31:00Z","task":{"n":2,"of":5}}
{"v":2,"key":"a717…","at":"2026-12-10T09:17:44.100Z","repo":"thn-inc/claude-tweaks","item":7010,"order":null,"account":"a1","kind":"finished","station":"build","step":"task","try":1,"outcome":"passed","ms":404100,"worker":{"model":"sonnet","effort":"medium","turns":31,"firstTurn":12310,"rewritten":820,"tokens":{"input":10400,"output":7650,"cacheWrite":30200,"cacheRead":744300}},"task":{"n":2,"of":5}}
{"v":2,"key":"a718…","at":"2026-12-10T09:19:02.000Z","repo":"thn-inc/claude-tweaks","item":7010,"order":null,"account":"a1","kind":"sent-back","station":"test","step":"affected","try":1,"to":"build","reason":"tests-failed","ms":78000,"task":{"n":3,"of":5}}
```

Then update `tests/bin-lib/engine/fixtures/report-expected.txt` — only these lines change (old → new):
  - `items the loop took since its first on 2026-12-09 · 1 of 20 · day 1 of 28` → `… · 2 of 20 · day 2 of 28`
  - `  claude-tweaks 1` → `  claude-tweaks 2`
  - `  models: implement sonnet/medium · read opus/medium · unchanged in the period` → `… · changed in the period`
  - `refused at admit … 2 of 3 small, ready, granted: not small 1 · set aside 1` → `2 of 4 …`
  - the loop's time row: `working 24% · waiting for you 0% · waiting for tokens 49% · paused 0% · nothing to take 27%` → `working 6% · waiting for you 0% · waiting for tokens 88% · paused 0% · nothing to take 6%`
  - `trips back, by reason … tests failed 1` → `tests failed 2`
  - `held for a gap … 0 of 1` → `0 of 2`
  - `events read 33 · malformed 0 · of an unknown kind 0` → `events read 42 · …`
  Keep column padding as in the file. Verify by running the report test, not by hand-diffing.

Proof(public-contract): release-compat.test.js passes unchanged over the new lines, and Task 3's "each 7010 line validates with task and tasks deleted" test shows a copied validator that ignores unknown fields accepts every new line.

- [ ] **Step 4: Run tests to verify they pass**

Run: `node tools/run-tests.js tests/bin-lib/engine/shapes.test.js tests/bin-lib/engine/report.test.js tests/bin-lib/engine/engine-cli.test.js tests/bin-lib/engine/accept.test.js tests/bin-lib/engine/release-compat.test.js tests/bin-lib/engine/measured-kind.test.js`
Expected: PASS. Then `git diff origin/main -- plugin/engine/examples/events.jsonl` shows only nine added lines; `tail -c 1 plugin/engine/examples/events.jsonl | od -c` shows `\n`.

- [ ] **Step 4b: Conditional knownSteps check.** Run `node -e "const s=require('./plugin/bin/lib/engine/shapes.js');console.log(s.knownSteps(s.loadProcess()).has?s.knownSteps(s.loadProcess()).has('plan.write'):[...s.knownSteps(s.loadProcess())].includes('plan.write'))"`. If it prints `true` (Routes as data has merged), add to `shapes.test.js` a test `every station.step in the example file is a step of the process data` asserting each example event carrying both `station` and `step` has `${station}.${step}` in `knownSteps(loadProcess())`, and run it. If it prints `false`, add nothing; the controller re-runs this check at the pre-merge catch-up.

- [ ] **Step 5: Commit**

```bash
git add plugin/engine/examples/events.jsonl tests/bin-lib/engine/shapes.test.js tests/bin-lib/engine/fixtures/report-expected.txt
git commit -m "Add the medium route's example events — nine lines for item 7010"
```

### Task 4: Document the medium route's events

**Files:**
- Modify: `docs/engine-files.md` — new `## The medium route's events` section after `## The counted event`, before `## The Engine settings issue`
- Test: `tests/bin-lib/engine/engine-files-doc.test.js`

- [ ] **Step 1: Write the failing test** in `engine-files-doc.test.js`: `the medium route's events section names the plan station's and build's steps and the two fields`: using the file's `section(docText(), "The medium route's events")`, the joined text includes each of `\`plan.write\``, `\`plan.check\``, `\`plan.split\``, `\`build.task\``, `\`task\``, `\`tasks\``; and the "## Event kinds" sentence still reads `The closed set of sixteen kinds.` (unchanged count wording).

- [ ] **Step 2: Run test to verify it fails**

Run: `node tools/run-tests.js tests/bin-lib/engine/engine-files-doc.test.js`
Expected: FAIL after Step 1 (no such section)

- [ ] **Step 3: Write the section** (short, plain sentences, the document's own style): the plan station's steps `write` (the planner's visit), `check` (code; no worker block; outcome `split` sends the plan to `split`) and `split` (a planner visit that splits a task); the build station's `task` on the medium route; the step names are fixed with the process data's. Then the two optional fields: `task`, an object `{ n, of }` on `started`, `finished` and `sent-back` events — `n` the task's number in the plan, `of` the plan's task count when the event was written, both positive integers, `n` at most `of`, extra keys ignored; `tasks`, a positive integer on a `finished` event at `plan.write` or `plan.split` only — the plan's whole task count after that step (a split's count replaces the one before). Whether a later `task.of` equals the latest `tasks` is the engine's to keep, not the validator's. Both fields only gain meaning, never change shape. The example lines are item 7010's in `plugin/engine/examples/events.jsonl`. No new kind: the count of kinds stays sixteen.

- [ ] **Step 4: Run tests to verify they pass**

Run: `node tools/run-tests.js tests/bin-lib/engine/engine-files-doc.test.js tests/bin-lib/engine/measured-kind.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add docs/engine-files.md tests/bin-lib/engine/engine-files-doc.test.js
git commit -m "Document the medium route's events — plan steps, build.task, task and tasks"
```
