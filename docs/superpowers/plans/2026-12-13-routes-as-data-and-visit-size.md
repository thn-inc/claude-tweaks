# Routes as Data and the Size of Every Visit — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Put the engine's medium route into `plugin/engine/process.json` as data (route list, `plan` station, `build.task`, per-step route tags, a per-route `limits` block) and add `sizeVisit`, the one pure function that sizes a visit before it starts, while a small item is handled exactly as today.

**Architecture:** A route stays a list of station names. An optional `routes` tag on a step says which routes run it at a shared station; `shapes.js` gains `routeSteps`/`routeWorkerSteps` and the validator rules for the tag and for `limits`. A new `visit-size.js` turns characters per part into tokens at `fit.charsPerToken`. Every consumer that must not change for a small item reads `routeWorkerSteps(proc, 'small')`, and a source scan keeps it that way.

**Tech Stack:** Node 18+ CommonJS, `node --test`, Mermaid (generated doc).

**Spec:** `.claude-tweaks/pipelines/2026-12-13T073521-spec-7014/work/7014-spec.md` (record #7014). Storyboard: `docs/superpowers/specs/2026-12-10-factory-v7-slice-4-the-full-route/storyboard.md` ("One task, one visit, sized first", walk 1).

## Global Constraints

- Do not change `fit.charsPerToken` (3): the static fit check and `old-check.js` read it for small items too.
- `PROCESS_REQUIRED` and `WORKER_STEP_REQUIRED` in `shapes.js` gain nothing: every new key (`limits`, a step's `routes`) is optional (`tests/bin-lib/engine/release-compat.test.js` freezes them).
- No `limits.small` entry; `roundTrips` and `handoffCard` stay top-level and the small route keeps reading them there.
- Nothing changes for a small item: its `planned` event (`models` keys `implement` and `read`), its limits, its route. Existing tests that build a small item (`admit.test.js`, `run-item.test.js`, `report.test.js`) pass without an edit to their expected values.
- `review.read` stays one untagged step shared by both routes.
- In `build`, keep `implement` first and `commit` last in file order (`implement`, `task`, `commit`): `tools/engine-sandbox-proof.js` launches `proc.stations[station][0]`.
- Never edit `plugin/engine/scored.json` by hand. From the `engine-replay-harness` project skill, verbatim: "Never edit `scored.json` or its hash by hand, and never weaken `stamp.js` or the stamp test to get green: both are on the project card's guarded list and in `merge-sensitive-paths`." The small route's rescore is the controller's step after the last task (see "After the tasks"), not a task.
- Commit subjects: `{Verb} {what} — {detail}` (imperative, no conventional-commit prefix). Stage specific files only.
- Run a single test file with `node --test <file>`; before a task is called done also run `npm test` (impact-selected) — from `bin-source-scan-conformance`, verbatim: "Before a task that adds a `plugin/bin` module is called done, run the impact-selected set (`npm test`), not only the module's suites, and read the PR's CI: a scan of the whole tree may lie outside the selection too."
- A test that reads a source file as text reads it through `readText` from `tests/helpers/read-skill.js`, never a raw `fs.readFileSync` (the `raw-markdown-read` scan flags it).
- Governing skill for Task 4's scan, `bin-source-scan-conformance` — read `.claude/skills/bin-source-scan-conformance/SKILL.md` in full before writing the scan. Its rules, verbatim:
  - "Import it: `const { stripComments, stripperVerdict, STRIPPER_VERDICT_MESSAGES } = require('./helpers/strip-comments');`. From a `tests/bin-lib/` suite the path is `../helpers/strip-comments`." (From `tests/bin-lib/engine/` it is `../../helpers/strip-comments`.)
  - "When a scan uses blank mode, it computes the blank-mode text once and hands that same text to both `stripperVerdict(raw, stripped)` and its matcher, so the mis-parse check judges what the matcher reads."
  - "A new suite that imports the stripper is itself a caller, and two hand-written lists must name it by test-file stem: the header comment of `tests/helpers/strip-comments.js` and `parse-signal-discipline` item 15. [...] Add the stem to both lists in the commit that adds the suite."
  - Anti-patterns: "Counting tokens in stripped text with no verdict check"; "A scan with no floor on matched sites"; "Self-tests that cover only the happy path"; "Walking `plugin/bin` with `fs.readdirSync(dir, { recursive: true })` [...] use the manual `withFileTypes` walk".
- Governing skill for `tools/engine-replay-score/score-item.js` (`engine-replay-harness`): Task 2's edit there (Step 3a) only changes how `build.implement` is looked up, not the order of tries, visits or trips, so its PARITY rule does not apply; no other rule of that skill applies to this plan beyond the stamp rule above.
- Other skills naming files here (`engine-label-reads`, `single-source-constant-guard`, `driver-step-addition`) cover label reads, constants and driver steps, none of which this plan touches.

## Review Focus

1. A step `routes` tag that is not an array, is empty, or holds a non-string — the validator names the step and the key, never throws (Task 1 test `RF1`).
2. `routeSteps` / `sizeVisit` called with a route name the process data does not know — a throw naming the route, not an empty map that sizes against nothing (Task 1 test `RF2`).
3. `sizeVisit` with `parts` that is not an array, an empty array, or a part with no `kind` — not an array or a bad kind throws naming it; an empty list sizes to 0 tokens and fits (Task 3 test `RF3`).
4. `sendShare` given as a string (`"0.5"`) or `NaN` — the validator rejects it like `0` and `1.5` (Task 1 test `RF4`).
5. A step tagged for two routes (`["small", "medium"]`) — the chart labels it with both and draws each in-station edge once (Task 5 test `RF5`).

---

### Task 1: Validate the route tag and the limits block; route-scoped step maps

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/shapes.js` (`validateProcess`, `validateStep`, after `knownSteps`: `routeSteps`, `routeWorkerSteps`; `module.exports`)
- Test: `tests/bin-lib/engine/process-fit.test.js`

**Interfaces:**
- Produces: `routeSteps(proc, route) -> Map<'station.step', step>` — the steps of the stations `proc.routes[route]` lists, in route order then file order within a station, less any step whose `routes` array does not include `route`; code steps included. Throws `Error('unknown route ' + JSON.stringify(route))` when `proc.routes` has no own key `route`.
- Produces: `routeWorkerSteps(proc, route) -> Map` — `routeSteps` filtered to `by === 'worker'`.
- Produces: `LIMIT_KEYS` (frozen array, exported): `['sendShare', 'tasks', 'tripsPerTask', 'tripsPerItem', 'splits', 'reviewReads', 'fixReads', 'plan', 'card']`.

The tests build their process data as a deep copy (`structuredClone(loadProcess())`) with a medium route added by a helper in the test file (`withMedium(proc)`: adds `routes.medium = ['schedule', 'build', 'test', 'review', 'merge', 'accept']`, tags `build.implement` `['small']`, adds a `build.task` worker step tagged `['medium']` (a copy of `implement` with `step: 'task'`, `routes: ['medium']`), and `limits.medium` with valid values) — Task 2 ships the real data, so these tests must not depend on it.

- [ ] **Step 1: Write the failing tests** in `tests/bin-lib/engine/process-fit.test.js`. Error strings are pinned exactly (each names the key):

```js
// valid baseline
test('route tags and limits: a valid medium copy validates', () => {
  assert.deepStrictEqual(validateProcess(withMedium(base())), { ok: true, errors: [] });
});
// AC5.1 .. AC5.10 — one test each, asserting errors includes the exact string:
// AC5.1  build.task routes ['large']                       -> 'build.task: routes names unknown route "large"'
// AC5.2  routes.medium without 'test', test.affected tagged ['medium'] -> 'test.affected: routes names medium, whose list does not name station test'
// AC5.3  build.implement and build.commit both tagged ['medium'] -> 'routes.small: station build has no step for this route'
// AC5.4  limits.large = {...valid}                         -> 'limits.large: not a route'
// AC5.5  delete limits.medium.tasks                        -> 'limits.medium: missing key tasks'
// AC5.6  limits.medium.extra = 1                           -> 'limits.medium: unknown key extra'
// AC5.7  limits.medium.charsPerToken = 3                   -> 'limits.medium: unknown key charsPerToken'
// AC5.8  limits.medium.tasks = 0                           -> 'limits.medium.tasks must be a positive integer'
// AC5.9  limits.medium.sendShare = 0                       -> 'limits.medium.sendShare must be a number greater than 0 and at most 1'
// AC5.10 limits.medium.sendShare = 1.5                     -> (same message as AC5.9)
// RF4    sendShare '0.5' and NaN                           -> (same message as AC5.9)
// RF1    routes: 'small' / [] / [3] on build.implement     -> 'build.implement: routes must be a non-empty array of route names'
// limits not an object -> 'limits must be an object'; limits.medium not an object -> 'limits.medium must be an object'
// a copy with no limits key at all still validates (limits optional)
// PROCESS_REQUIRED and WORKER_STEP_REQUIRED unchanged (deepStrictEqual against today's lists)

test('routeSteps / routeWorkerSteps over a medium copy', () => {
  const p = withMedium(base());
  assert.deepStrictEqual([...routeSteps(p, 'small').keys()], ['schedule.admit', 'schedule.claim', 'schedule.workspace', 'build.implement', 'build.commit', 'test.affected', 'review.read', 'merge.open', 'merge.ci', 'merge.facts', 'merge.land', 'merge.clean-up', 'accept.ask']);
  assert.deepStrictEqual([...routeSteps(p, 'medium').keys()].filter((k) => k.startsWith('build.')), ['build.task', 'build.commit']);
  assert.deepStrictEqual([...routeWorkerSteps(p, 'small').keys()], ['build.implement', 'review.read']);
  assert.deepStrictEqual([...routeWorkerSteps(p, 'medium').keys()], ['build.task', 'review.read']);
});
test('RF2: routeSteps throws naming an unknown route', () => {
  assert.throws(() => routeSteps(base(), 'large'), /unknown route "large"/);
  assert.throws(() => routeWorkerSteps(base(), 'toString'), /unknown route "toString"/);
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test tests/bin-lib/engine/process-fit.test.js`
Expected: FAIL (`routeSteps is not a function`, missing error strings).

- [ ] **Step 3: Implement** in `shapes.js`:
  - In `validateStep`: when `'routes' in step` and it is not a non-empty array of non-empty strings, push `${name}: routes must be a non-empty array of route names`. (Route membership needs `proc.routes`, so do it in `validateProcess`.)
  - In `validateProcess`, after the stations loop, when `proc.routes` and `stations` are objects: for each step with a valid `routes` array, each named route that is not an own key of `proc.routes` → `${station}.${step}: routes names unknown route "${r}"`; a known route whose list lacks the station → `${station}.${step}: routes names ${r}, whose list does not name station ${station}`. Then for each route and each station its list names (that exists), when no step of that station is untagged or tagged with the route → `routes.${route}: station ${station} has no step for this route`.
  - `limits` (only when present): not an object → `limits must be an object`; per key not an own key of `proc.routes` → `limits.${k}: not a route`; a value that is not an object → `limits.${k} must be an object`; else each `LIMIT_KEYS` key missing → `limits.${k}: missing key ${key}`, each key not in `LIMIT_KEYS` → `limits.${k}: unknown key ${key}`; `sendShare` must be `typeof number`, finite, `> 0` and `<= 1`, else `limits.${k}.sendShare must be a number greater than 0 and at most 1`; every other present key `isPosInt`, else `limits.${k}.${key} must be a positive integer`.
  - `routeSteps`/`routeWorkerSteps` as in Interfaces; build on `stepsWhere`'s step objects (keep its duplicate-step throw) and use an own-key check for the route.
  - Export `routeSteps`, `routeWorkerSteps`, `LIMIT_KEYS`.
  - Comment above `workerSteps`: `workerSteps`/`knownSteps` are for checks over the whole file (`checkFit`, the event validator's step index) and for reading one named step (`workerSteps(proc).get('build.implement')`); anything that depends on a route reads `routeSteps`/`routeWorkerSteps`.

- [ ] **Step 4: Run** `node --test tests/bin-lib/engine/process-fit.test.js tests/bin-lib/engine/shapes.test.js tests/bin-lib/engine/release-compat.test.js` — Expected: PASS.

- [ ] **Step 5: Commit** — `Validate route tags and route limits — add routeSteps and routeWorkerSteps`.

---

### Task 2: Ship the medium route's data

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `plugin/engine/process.json`
- Modify: `plugin/bin/lib/engine/shapes.js` (`STEPS` only)
- Modify: `plugin/bin/lib/engine/admit.js:98-105` (Step 3a, before the data edit; `modelsFor` → `routeWorkerSteps(proc, ROUTE)`; `ROUTE` is already `'small'`)
- Modify: `plugin/bin/lib/engine/door.js:76-81` (Step 3a; `limits` → `routeWorkerSteps(proc, 'small')`; this function moved here from `admit.js` after the record was written — the record's "`admit.js` `limits()`" means it)
- Modify: `plugin/bin/lib/engine/conventions.js:20-27` (Step 3a; `conventionLimit`)
- Modify: `plugin/bin/lib/engine/report.js:363` (Step 3a; `guardFigures`: `shapes.routeWorkerSteps(proc, 'small')`)
- Modify: `tools/engine-replay-score/score-item.js` (Step 3a; lines 29 and 218: `routeWorkerSteps(proc, 'small').get('build.implement')`)
- Test: `tests/bin-lib/engine/admit.test.js` (add AC10.1, edit no expected value)
- Test: `tests/bin-lib/engine/conventions.test.js` (run unchanged)
- Test: `tests/bin-lib/engine/report.test.js` (run unchanged)
- Test: `tests/bin-lib/engine/run-item.test.js` (run unchanged)
- Test: `tests/bin-lib/engine/door.test.js` (run unchanged)
- Test: `tests/engine-replay-score/score-item.test.js` (run unchanged)
- Test: `tests/engine-replay-score/cli.test.js` (run unchanged)
- `tools/engine-replay-score.js` — no edit: its only route-dependent read is `modelsFor` (line 160), fixed through `admit.js`.
- Test: `tests/bin-lib/engine/process-fit.test.js` (the pinned `checkFit` step list; the "briefs are written by a later part" allowance must also cover `plan` and `task`)
- Test: `tests/bin-lib/engine/shapes.test.js:962` (the pinned `STEPS` key list)

**Interfaces:**
- Consumes: Task 1's `routeSteps`, `routeWorkerSteps`, validator.
- Produces: `STEPS.PLAN_WRITE` = `{ station: 'plan', step: 'write' }`, `STEPS.PLAN_CHECK` (`plan.check`), `STEPS.PLAN_SPLIT` (`plan.split`), `STEPS.TASK` (`build.task`); `loadProcess().limits.medium`.

- [ ] **Step 1: Write the failing tests** (process-fit.test.js unless noted):

```js
test('AC1.1: the shipped process data validates and names the medium route', () => {
  assert.deepStrictEqual(validateProcess(loadProcess()), { ok: true, errors: [] });
  assert.deepStrictEqual(loadProcess().routes.medium, ['schedule', 'plan', 'build', 'test', 'review', 'merge', 'accept']);
});
test('AC8.1/AC8.2: routeSteps of the shipped data', () => { /* small: the 13 keys listed in Task 1's test, exactly; medium: same keys with
  'plan.write', 'plan.check', 'plan.split' after 'schedule.workspace' and 'build.task' in place of 'build.implement' */ });
test('AC9.1/AC9.2: routeWorkerSteps of the shipped data', () => { /* small: ['build.implement','review.read']; medium: ['plan.write','plan.split','build.task','review.read'] */ });
test('AC11.1: checkFit lists every worker step, all ok', () => {
  const fit = checkFit(loadProcess());
  assert.deepStrictEqual(fit.map((f) => f.step), ['plan.write', 'plan.split', 'build.implement', 'build.task', 'review.read']);
  assert.ok(fit.every((f) => f.ok));
});
test('AC13.1 (shipped half): limits.medium holds no charsPerToken; fit.charsPerToken is 3', () => { /* both asserts */ });
test('limits.medium values', () => assert.deepStrictEqual(loadProcess().limits.medium,
  { sendShare: 0.5, tasks: 8, tripsPerTask: 2, tripsPerItem: 6, splits: 2, reviewReads: 1, fixReads: 1, plan: 16000, card: 4000 }));
// admit.test.js — new test (AC10.1): Object.keys(modelsFor(loadProcess(), {})).sort() deep-equals ['implement', 'read']
// shapes.test.js:962 — the pinned key list becomes:
// ['ADMIT','CLAIM','WORKSPACE','PLAN_WRITE','PLAN_CHECK','PLAN_SPLIT','IMPLEMENT','TASK','COMMIT','AFFECTED','READ','OPEN','CI','FACTS','LAND','CLEAN_UP','ASK']
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test tests/bin-lib/engine/process-fit.test.js tests/bin-lib/engine/shapes.test.js tests/bin-lib/engine/admit.test.js`
Expected: FAIL after Step 1 (AC10.1 passes today and must keep passing after Step 3).

- [ ] **Step 3a: Convert the five small-route consumers first** (listed in Files) to `routeWorkerSteps(proc, 'small')` / `routeWorkerSteps(proc, ROUTE)`; import `routeWorkerSteps` and drop an unused `workerSteps` import. Done before the data edit so no commit of this task changes a small item's `planned.models` or `guardFigures` (plan review: otherwise `run-item.test.js` and `report.test.js` would go red in this task's commit). `score-item.js:218` is already a `.get(` read; it is converted anyway because the record names it.
- [ ] **Step 3: Edit `process.json`** (keep its compact style):
  - `"routes": { "small": [...unchanged], "medium": ["schedule", "plan", "build", "test", "review", "merge", "accept"] }`.
  - `fit.briefs` gains `"plan": 900, "task": 900` (keep `implement`, `review`, `needs`).
  - A `"limits": { "medium": { ...the values above } }` block (after `fit`).
  - A `"plan"` station placed between `schedule` and `build` in `stations`: `write` (worker, brief `plan`, tier `capable`, tools `["Read", "Grep", "Glob"]`, turns 30, context 120000, tries 2, due 900, material `{ "issue": 12000, "key-file": 90000, "convention": 16000 }`), `check` (`"by": "code"`), `split` (worker, same brief/tier/tools/turns/context/tries/due, material `{ "plan": 16000, "key-file": 90000 }`).
  - `build.implement` gains `"routes": ["small"]`. A new `build.task` between `implement` and `commit`: worker, brief `task`, `"routes": ["medium"]`, tier/tools/turns/context/tries/due copied from `implement` (`standard`, `["Read","Write","Edit","Bash"]`, 60, 120000, 2, 1200), material `{ "issue": 12000, "convention": 16000, "failing-output": 20000, "finding": 4000, "note": 2000, "limit-note": 400, "earlier-try": 2000, "plan": 16000, "task": 4000, "key-file": 60000 }` (every `implement` kind copied — `limit-note` landed with #7016 after the record was written — plus the three new kinds). No `back-to` on the new steps. Every other step stays untagged.
  - Expected `checkFit` sums (fixedLoad 10063 + brief 900 + card 1334 + materials, each rounded up): `plan.write` 51,631, `plan.split` 47,631, `build.task` 57,768 — all under 60,000.
- [ ] **Step 4: Add the four `STEPS` entries** in `shapes.js` in route order (`PLAN_WRITE`, `PLAN_CHECK`, `PLAN_SPLIT` after `WORKSPACE`; `TASK` after `IMPLEMENT`).
- [ ] **Step 5: Run** `node --test tests/bin-lib/engine/process-fit.test.js tests/bin-lib/engine/shapes.test.js tests/bin-lib/engine/read-phases.test.js tests/bin-lib/engine/release-compat.test.js tests/bin-lib/engine/admit.test.js tests/bin-lib/engine/run-item.test.js tests/bin-lib/engine/report.test.js tests/bin-lib/engine/conventions.test.js tests/bin-lib/engine/door.test.js tests/engine-replay-score/score-item.test.js tests/engine-replay-score/cli.test.js` — Expected: PASS with no expected-value edit to any existing test (AC15.1: `git diff --stat` on `admit.test.js` shows only the added test; `run-item.test.js` and `report.test.js` unchanged). `tests/bin-lib/engine/scored-stamp.test.js` is expected to FAIL from here until the controller's rescore (the committed stamp hashes the small route's data, which this task changes); do not touch it. Then `npm test`.
- [ ] **Step 6: Commit** — `Add the medium route to the process data — plan station, build.task, route tags, limits.medium; small-route consumers read the small route`.

---

### Task 3: Size a visit (`visit-size.js`)

**Role:** integration
**Review risk:** high

**Files:**
- Create: `plugin/bin/lib/engine/visit-size.js`
- Test: `tests/bin-lib/engine/visit-size.test.js`

**Interfaces:**
- Consumes: `routeSteps`, `knownSteps`, `tokensFor` from `./shapes`.
- Produces: `routeLimits(proc, route) -> object` — `proc.limits[route]` (own key); throws `Error('the ' + route + ' route has no limits block')` when `proc.limits` or the entry is absent.
- Produces: `sizeVisit({ proc, route, step, parts }) -> { tokens: number, byPart: [{ kind, tokens }], holds: number, may: number, fits: boolean }`.

Check order and exact throw texts (each names its cause): (1) `!knownSteps(proc).has(step)` → `sizeVisit: unknown step ${step}`; (2) `routeLimits(proc, route)` (an unknown route also throws via `routeSteps`'s `unknown route`); (3) `!routeSteps(proc, route).has(step)` → `sizeVisit: ${step} is not a step of the ${route} route`; (4) the step has no `context` → `sizeVisit: ${step} is a code step (no context)`; (5) `parts` not an array → `sizeVisit: parts must be an array`; a part whose `kind` is not a non-empty string → `sizeVisit: part ${i} has no kind`; whose `chars` is not a non-negative integer → `sizeVisit: part ${i} (${kind}) chars must be a non-negative integer, got ${JSON.stringify(chars)}`. Then `tokens` per part = `tokensFor(chars, proc.fit.charsPerToken)`, `holds = step.context`, `may = Math.floor(holds * routeLimits(...).sendShare)`, `fits = tokens <= may`. Header comment: pure — reads no file, spawns nothing, calls no network; every later sizing (plan visit, task visit, split visit, review read, the door's "too large to plan") calls it.

- [ ] **Step 1: Write the failing tests** (`loadProcess()` is the shipped data from Task 2):

```js
test('AC2.1: 63,000 characters for build.task fit', () => {
  const r = sizeVisit({ proc: loadProcess(), route: 'medium', step: 'build.task', parts: [{ kind: 'key-file', chars: 63000 }] });
  assert.deepStrictEqual(r, { tokens: 21000, byPart: [{ kind: 'key-file', tokens: 21000 }], holds: 120000, may: 60000, fits: true });
});
test('AC3.1: 213,000 characters do not fit (walk 1, task 2)', () => { /* tokens 71000, may 60000, fits false */ });
test('AC4.1: two 1-character parts size to 2 tokens', () => { /* tokens 2, byPart tokens [1, 1] */ });
test('AC6.1: sizeVisit throws naming the cause', () => {
  const proc = loadProcess();
  const call = (over) => () => sizeVisit({ proc, route: 'medium', step: 'build.task', parts: [], ...over });
  assert.throws(call({ step: 'build.nope' }), /unknown step build\.nope/);
  assert.throws(call({ step: 'plan.check' }), /plan\.check is a code step/);
  assert.throws(call({ step: 'build.implement' }), /build\.implement is not a step of the medium route/);
  assert.throws(call({ route: 'small', step: 'build.implement' }), /the small route has no limits block/);
  assert.throws(call({ parts: [{ kind: 'diff', chars: -1 }] }), /part 0 \(diff\) chars must be a non-negative integer, got -1/);
  assert.throws(call({ parts: [{ kind: 'diff', chars: 1.5 }] }), /got 1\.5/);
});
test('AC13.1 (rate half): fit.charsPerToken drives sizeVisit on both routes', () => {
  // a copy with fit.charsPerToken 4 and limits.small = copy of limits.medium (the shipped data has no limits.small):
  // build.task on medium with 63,000 chars -> 15750 tokens; build.implement on small with 63,000 chars -> 15750 tokens
  // (both 21000 at the shipped rate of 3)
});
test('RF3: parts edge cases', () => { /* [] -> tokens 0, byPart [], fits true; 'x' -> /parts must be an array/; [{ chars: 1 }] -> /part 0 has no kind/ */ });
test('routeLimits returns the block and throws for a route with none', () => { /* medium -> deepEqual limits.medium; small -> /the small route has no limits block/ */ });
test('review.read on the medium route may be sent 40,000', () => { /* holds 80000, may 40000 */ });
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test tests/bin-lib/engine/visit-size.test.js`
Expected: FAIL (module not found).
- [ ] **Step 3: Implement** `visit-size.js` per Interfaces; `module.exports = { routeLimits, sizeVisit }`.
- [ ] **Step 4: Run** `node --test tests/bin-lib/engine/visit-size.test.js` — Expected: PASS. Then `npm test` (impact-selected).
- [ ] **Step 5: Commit** — `Add sizeVisit — size a visit in tokens per part before it starts`.

---

### Task 4: The `workerSteps(` scan

**Role:** integration
**Review risk:** high

**Files:**
- Create: `tests/bin-lib/engine/route-steps-scan.test.js`
- Modify: `tests/helpers/strip-comments.js` (header caller list: add `route-steps-scan`), `.claude/skills/parse-signal-discipline/SKILL.md` (item 15 caller list: add `route-steps-scan`)

**Interfaces:**
- Consumes: Task 2's converted consumers (Step 3a).
- Produces: `checkWorkerStepsCalls(rel, raw) -> { offenders: [{ rel, line, text }], allowed: number, verdict }` defined only within the test file (used by the tree walk and by the go-red cases).

The scan rule: outside `plugin/bin/lib/engine/shapes.js`, every `workerSteps(` call (identifier boundary on the left, so `routeWorkerSteps(` does not match; `shapes.workerSteps(` does) in `plugin/bin/**/*.js` and `tools/**/*.js` must be immediately followed, after its balanced argument list, by `.get(` (reading one named step). Allowed sites after Task 2: `plugin/bin/lib/engine/build.js:56`, `plugin/bin/lib/engine/item-state.js:93`, `plugin/bin/lib/engine/review.js:20` — proven by `git grep -n "workerSteps(" -- plugin/bin tools` at plan time (10 hits: 4 `.get(` sites — the three above and `score-item.js:218`, which Task 2 converts anyway because the record names it — 2 in `shapes.js`, and 4 offenders Task 2 converts: `admit.js:100`, `conventions.js:22`, `door.js:78`, `report.js:363`).

- [ ] **Step 1: Write the failing tests** in `route-steps-scan.test.js`:

```js
test('AC7.1: no workerSteps( call outside shapes.js but a .get( read', () => {
  // walk plugin/bin and tools with a manual withFileTypes walk (skip node_modules); floor: >= 400 files walked
  // run stripComments(raw, { literals: 'blank' }) once per file, stripperVerdict(raw, stripped) — a non-ok verdict is an offender
  // assert offenders === [] and allowed >= 3 (the floor on matched .get( sites)
});
test('AC7.1 go-red: a planted workerSteps(proc).values() is an offender', () => {
  // text: the converted plugin/bin/lib/engine/conventions.js with "routeWorkerSteps(proc, 'small')" replaced by "workerSteps(proc)" -> 1 offender, its line named
});
test('go-red: shapes.workerSteps(ctx.process).values(), a call split over lines, and a call after a template literal holding "//" are offenders', () => {});
test('a .get( read is allowed; routeWorkerSteps( is not matched; a workerSteps( inside a string or comment is not a call', () => {});
test('a stripper mis-parse is an offender (planted: a regex right after ")" that blanks a workerSteps( call)', () => {});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test tests/bin-lib/engine/route-steps-scan.test.js`
Expected: FAIL (`checkWorkerStepsCalls` not yet written). Once the matcher exists, prove the tree walk discriminates: edit `conventions.js` back to `workerSteps(proc)` in the working tree, see the walk name it, then restore the file with `git checkout -- plugin/bin/lib/engine/conventions.js`.
- [ ] **Step 3: Write `checkWorkerStepsCalls`** and the walk in the test file.
- [ ] **Step 4: Add `route-steps-scan`** to the caller lists in `tests/helpers/strip-comments.js`'s header and `parse-signal-discipline` item 15.
- [ ] **Step 5: Run** `node --test tests/bin-lib/engine/route-steps-scan.test.js tests/strip-comments-callers-twin.test.js` — Expected: PASS. Then `npm test`.
- [ ] **Step 6: Commit** — `Scan workerSteps( call sites — route-dependent reads go through routeWorkerSteps`.

---

### Task 5: Draw routes per step in the route chart; document the shapes

**Role:** integration

**Files:**
- Modify: `tools/engine-route-chart.js` (`nodeLine`, `renderRouteChart`)
- Modify: `docs/engine-route.md` — regenerate with `node tools/engine-route-chart.js`; never edit by hand
- Modify: `docs/engine-files.md` ("Where the shapes live", the `plugin/engine/process.json` bullet)
- Test: `tests/engine-route-chart.test.js`
- Test: `tests/bin-lib/engine/engine-files-doc.test.js` (must stay green)

**Interfaces:**
- Consumes: Task 1's `routeSteps` (or the same tag rule), Task 2's data.

Rules: a step with a `routes` tag gets `<br/>${routes.join(', ')}` appended to its label (`implement<br/>worker: implement<br/>small`). Inside a station, edges are drawn per route over that route's steps at the station (`routeSteps` order); an edge drawn by several routes is drawn once; it is unlabelled when every route that lists the station draws it, else labelled `-- {routes} -->`. Between stations, each route's edge runs from its own last step at one station to its own first step at the next (so `plan__split` → `build__task` for medium, `schedule__workspace` → `build__implement` for small), labelled with route names as today when there is more than one route. A station no route names keeps its file-order edges.

- [ ] **Step 1: Write the failing tests** in `tests/engine-route-chart.test.js`:

```js
test('AC12.1: the chart of the shipped data', () => {
  // run(['--out', tmp]) -> 0; readText(tmp) === readText('docs/engine-route.md');
  // it contains 'subgraph plan["plan"]', 'implement<br/>worker: implement<br/>small', 'task<br/>worker: task<br/>medium';
  // no line matches /build__implement\b.*-->.*build__task\b/
});
test('in-station edges per route: implement -> commit and task -> commit, each labelled with its route', () => {});
test('RF5: a step tagged for two routes is labelled with both and each in-station edge is drawn once', () => {});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test tests/engine-route-chart.test.js`
Expected: FAIL after Step 1.
- [ ] **Step 3: Implement**, then regenerate: `node tools/engine-route-chart.js`.
- [ ] **Step 4: Edit `docs/engine-files.md`**: in the `process.json` bullet, say that `routes` maps each route to its list of station names; that a step's optional `routes` tag names the routes that run it at a shared station (an untagged step belongs to every route whose list names its station, and within a station a route runs its steps in file order); and that the optional `limits` block holds, per route, what is scoped to that route (`sendShare`, `tasks`, `tripsPerTask`, `tripsPerItem`, `splits`, `reviewReads`, `fixReads`, `plan` and `card` in characters), while limits every route shares (`roundTrips`, `handoffCard`, `fit`) stay top-level; and that `plugin/bin/lib/engine/visit-size.js`'s `sizeVisit` sizes a visit from them at `fit.charsPerToken`. Keep the existing sentences.
- [ ] **Step 5: Run** `node --test tests/engine-route-chart.test.js tests/bin-lib/engine/engine-files-doc.test.js` — Expected: PASS. Then `npm test`.
- [ ] **Step 6: Commit** — `Draw route-tagged steps in the route chart — regenerate engine-route.md, document routes and limits`.

---

## After the tasks (controller, not a task)

AC14.1 (as decided at plan review — Reading B): `tests/bin-lib/engine/scored-stamp.test.js` is red from Task 2 on, because the committed `plugin/engine/scored.json` hashes the small route's data, and even a v2 small stamp hashes `fit` (shared) and `build.implement` (now tagged). No worker can clear it. The controller, last of all:

1. Merges `origin/main` into the branch (keeping both parts' additions per the record's Shared-files gotcha) and re-runs the affected suites.
2. Rescores the small route once with `node tools/engine-replay-score.js <replay set>` against the 17-item replay set the slice-4 orchestrator named, and commits only the tool-written `plugin/engine/scored.json`.
3. Posts the before/after comparison (previous scored lines vs this run's) on the PR.
4. If #7026 (PR #7060, re-scoring the same route) merges before this PR does, merges main again and rescores on top of it.

The medium route has no stamp yet and needs none (its row in `stamp.js` stays empty until its briefs land).

Waived AC14.1: proven by the existing scored-stamp test passing after the controller's rescore of the small route; no new test.
Waived AC15.1: proven by the unchanged existing suites run in Task 2 Step 5; no new test.
Waived tools/engine-replay-score.js: read only; its modelsFor call is covered by the admit.js change (Task 2 Step 3a) and AC10.1.
Waived plugin/engine/scored.json: written only by the tool in the controller's rescore after the tasks.
