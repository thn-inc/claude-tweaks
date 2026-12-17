# Plan visit: an over-long task title costs no try — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A medium-route plan reply whose only fault is a task title over 120 characters is accepted with the title shortened in code (full text kept in `titleFull`), and a refused plan · write or plan · split try hands its reasons to the next try, in the engine and in the replay harness.

**Architecture:** Title fitting and the refusal-reason cut are pure helpers in `plugin/bin/lib/engine/plan.js`, called by `parsePlan`/`parseSplit` and by both callers of the plan steps (`run-item.js` and `tools/engine-replay-score/score-item.js`). The engine keeps the reasons in `material.json` (keys `refused` and `splitRefused`, life cycle of the replan's `missing`); the harness keeps them in a loop variable. `planVisit`/`splitVisit` add one `refused` part.

**Tech Stack:** Node 20+ CommonJS, `node --test`.

**Spec:** `.claude-tweaks/pipelines/2026-12-17T133426-spec-7203/work/7203-spec.md` (record #7203)

**Scope keywords:** PLAN_TITLE_MAX, titleFull, parsePlan, parseSplit, planVisit, splitVisit

## Global Constraints

- `PLAN_TITLE_MAX` stays 120 (`plugin/bin/lib/engine/shapes.js`); a stored `title` is always at most 120 characters.
- Never edit `plugin/engine/process.json` or `plugin/engine/scored.json`, and never run `tools/engine-replay-score.js`. The plan brief stays within its `fit.briefs.plan` pin of 900 tokens (the existing test "the shipped brief fills with turns and tasks, holds only those tokens, and fits its pin" in `tests/bin-lib/engine/plan.test.js`).
- The refusal-reason cut is a constant in `plan.js` (`PLAN_REFUSED_MAX = 2000` characters), never a `process.json` material limit.
- Do not add tests to `tests/bin-lib/engine/shapes.test.js` (106 KB): `validatePlan`'s new cases go in `tests/bin-lib/engine/plan.test.js`. `tests/engine-replay-score/score-item.test.js` is 137 KB with a `tools/test-durations.json` entry (53,618 ms against the 100,000 ms cap): add at most two short tests there.
- Governing skill `engine-replay-harness`, quoted: "A decision the harness must take as the engine does (what a try's end means, which documents a trip hands over) goes into a shared engine module that both call." / "A change to the order (a new trip reason, a new phase between Build and Test, a different round-trip limit) is made in the matching mirror in the same change." / "Never edit `scored.json` or its hash by hand, and never weaken `stamp.js` or the stamp test to get green".
- Governing skill `engine-crash-and-signal-tests`, quoted: "A new move goes through `mv`, never a checkpoint write followed by its own event append." This plan adds no move: the reasons are a `material.json` write inside `judgePlan`/`judgeSplit`, before `afterWorker`'s closing move, as `judgePlan`'s existing `missing` drop already is.
- Governing skill `engine-output-path-scrubbing`: `scrubPlan`'s words "leave the machine on an event or a comment" (plan.js comment), so `titleFull` passes the same path scrub and `redactOrWithhold` as `title`. The refusal reasons go only into the next planner visit on this machine and are not scrubbed.
- Commit tests only where the task asks for them or the repo already keeps tests for this kind of change, sized like the neighboring test files; scratch checks stay scratch. Touch only what the task requires — a pre-existing bug you notice is a follow-up to report, not a fix to fold in, unless the task cannot work without it. Don't reformat or "improve" adjacent code; edit in place rather than rewrite when the result is the same.

## Review Focus

1. A title exactly 120 characters long is untouched and gets no `titleFull` (boundary) — Task 1 test.
2. A title with no whitespace in its first half (one long path or word) is cut hard to 119 characters plus `…`; a 200-character title whose only space is at index 30 is cut there (31 characters with `…`) — Task 1 tests.
3. A `title` that is empty or not a string is still refused (the same error text as an over-long title) — Task 1 test.
4. A reply that is over the plan's character limit *and* has a long title is refused (the limit is measured on the reply as written) — Task 1 test.
5. A dead or silent second plan try leaves the first try's reasons in `material.json`, so the third visit after a change answer still carries them; a passed plan drops them — Task 3 test (pass drop) and code review (dead try).

---

### Task 1: Fit over-long titles in parsePlan and parseSplit; validatePlan accepts titleFull; scrubPlan scrubs it; the brief says so

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/plan.js` (`parsePlan`, `parseSplit`, `scrubPlan`, new `fitTitles`, exports)
- Modify: `plugin/bin/lib/engine/shapes.js` (`validatePlan`, a new frozen `PLAN_TASK_OPTIONAL = ['titleFull']` beside `PLAN_TASK_KEYS`)
- Modify: `plugin/engine/briefs/plan.md` (the limits sentence)
- Test: `tests/bin-lib/engine/plan.test.js`

**Interfaces:**
- Produces: `plan.fitTitles(plan) -> plan` (a copy; each task whose `title` is a string longer than `PLAN_TITLE_MAX` gets `title` shortened and `titleFull` set to the original; other tasks unchanged). `parsePlan`/`parseSplit` keep their signatures and `{ ok, plan } | { ok: false, why }` results.

- [ ] **Step 1: Write the failing tests** in `tests/bin-lib/engine/plan.test.js`, using the file's `aTask`/`aPlan` helpers and `DW = [{n:1,text:'a'}]`-style done-when lists as `parsePlan` tests already do:
  - `AC1.1 AC1.2 AC1.3: parsePlan accepts a reply whose only faults are over-long titles, shortening each at a word boundary and keeping titleFull` — a 2-task plan, task 1 title = 30 words of `'word '` (≈150 chars), task 2 title `'short'`. Assert `ok: true`; task 1 `title.length <= 120`, `title.endsWith('…')`, `title.slice(0, -1)` is a prefix of the original ending at a whole word (the original's next char is a space); `titleFull` equals the original; task 2 has no `titleFull` key.
  - `Review Focus 1: a title of exactly 120 characters is kept as is, with no titleFull`.
  - `Review Focus 2: a title with no whitespace in its first half is cut hard to 119 characters and …` — `'x'.repeat(200)` → `'x'.repeat(119) + '…'`; and `'x'.repeat(30) + ' ' + 'y'.repeat(169)` → `'x'.repeat(30) + '…'` (its only space is in its first half).
  - `AC1.3: a reply task carrying its own titleFull is refused, by parsePlan and by parseSplit's replacement tasks` — `why` names `tasks[0].titleFull`.
  - `AC2.1: parseSplit accepts replacement tasks whose only fault is an over-long title` — split task 1 of `aPlan(2)` into one task with a 150-char title; assert `ok`, the replacement's `title.length <= 120` and `titleFull` the original.
  - `AC3.1 Review Focus 3: a long title beside another fault is refused and why names both` — one task with a 150-char title and `doneWhen: [9]` (out of range): `ok: false`, `why` matches `/tasks\[0\]\.title must be/` and `/tasks\[0\]\.doneWhen/`. Also an empty `title: ''` alone is refused.
  - `Review Focus 4: a reply over the plan's character limit with a long title is refused` — call `parsePlan` with `limits` whose `medium.plan` is below the reply's length; `ok: false`, `why` matches `/plan is longer than/`.
  - `AC7.1 AC7.2: validatePlan accepts a non-empty string titleFull and refuses an empty or non-string one; readPlan reads a plan.json with titleFull` — `shapes.validatePlan` with `{ doneWhenCount: 1 }`; `titleFull: ''` and `titleFull: 3` each give an error naming `tasks[0].titleFull`; `writePlan` then `readPlan` round-trips a plan with `titleFull`.
  - `AC8.1: scrubPlan scrubs and redacts titleFull and does not cut it` — model on the existing AC12 scrubPlan test: a `titleFull` of 300 chars holding a home path comes back with the path scrubbed and length > 120.
  - `AC9.1: the plan brief says a title over its limit is shortened and any other broken limit refuses the reply` — read `plugin/engine/briefs/plan.md`; assert it contains `A title over its limit is shortened` and `any other limit is refused and uses a try`.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node tools/run-tests.js tests/bin-lib/engine/plan.test.js`
Expected: FAIL on the new tests (titles refused, `titleFull is not a task field`, brief text absent).

- [ ] **Step 3: Implement**
  - `shapes.js`: `PLAN_TASK_OPTIONAL = Object.freeze(['titleFull'])`; the "is not a task field" check accepts keys in either list; when `'titleFull' in t` and it is not a non-empty string, push `${at}.titleFull must be a non-empty string`. No length cap on `titleFull`. Export the constant.
  - `plan.js` `fitTitles` (Plan Review Clarification 1): for a title over `PLAN_TITLE_MAX`, when the title has whitespace at an index below `Math.ceil(title.length / 2)`, cut at its last whitespace at an index ≤ `PLAN_TITLE_MAX - 1` and `trimEnd()`; otherwise take the first `PLAN_TITLE_MAX - 1` characters. Append `'…'`.
  - `parsePlan`/`parseSplit` (Clarification 3): before validating, refuse a reply task (for `parseSplit`, a replacement task) that carries `titleFull`, with the error `tasks[i].titleFull is written by the engine, not the planner` joined into `why` with any `validatePlan` errors.
  - `parsePlan`: validate as today (with `planLimit`). If not ok and *every* error is a title error for a task whose `title` is a non-empty string longer than `PLAN_TITLE_MAX` (match `/^tasks\[(\d+)\]\.title must be a non-empty string of at most ${PLAN_TITLE_MAX} characters$/` and check that task), run `fitTitles` and validate the fitted plan again **without** `planLimit`; ok → `{ ok: true, plan: fitted }`. Otherwise return today's `why` (all errors joined).
  - `parseSplit`: same rule on the changed plan (its `why` keeps the `the changed plan is not valid: ` prefix); its `planLimit` check stays on the changed plan, `titleFull` included (Clarification 2).
  - `scrubPlan`: when a task has `titleFull`, set it to the path scrub + `redactOrWithhold` result (`CANNOT_SHOW` when withheld), never sliced.
  - `plan.md`: replace `A reply that breaks any of these limits is refused and uses a try.` with `A title over its limit is shortened for you, its full text kept. A reply that breaks any other limit is refused and uses a try, and the next try is told why.` (must contain the two AC9.1 phrases verbatim).

- [ ] **Step 4: Run the tests to verify they pass**

Run: `node tools/run-tests.js tests/bin-lib/engine/plan.test.js tests/bin-lib/engine/shapes.test.js tests/bin-lib/engine/process-fit.test.js tests/bin-lib/engine/scored-stamp.test.js`
Expected: PASS (the brief-pin test included; scored-stamp unchanged because the medium route has no stamp entry).

- [ ] **Step 5: Commit** `git add` the four files; `git commit -m "Fit an over-long plan task title in code — titleFull keeps the full text"`

### Task 2: The plan and split visits carry the last refusal's reasons

**Role:** integration

**Files:**
- Modify: `plugin/bin/lib/engine/plan.js` (`planInput`, `splitInput`, `planVisit`, `splitVisit`, new `PLAN_REFUSED_MAX`, new `refusalOf`, exports)
- Test: `tests/bin-lib/engine/plan.test.js`

**Interfaces:**
- Consumes: nothing from Task 1.
- Produces: `PLAN_REFUSED_MAX = 2000`; `refusalOf(r) -> string | null` — for a plan or split launch result `r` (`runPlan`/`runSplit`'s), the reply's `why` cut to `PLAN_REFUSED_MAX` when `r.outcome === 'ended' && r.reply && r.reply.ok === false`, else `null`. `planVisit({ ..., refused })` and `splitVisit({ ..., refused })` take an optional string; `planInput`/`splitInput` take it too and, when it is a non-empty string, append a last part `{ kind: 'refused', text: '\n\n## Why your last reply was refused\n' + refused }`.

- [ ] **Step 1: Write the failing tests**
  - `AC4.1: planInput with refused adds a last refused part under its heading; none adds nothing` — model on the existing "planInput: a missing text adds a missing part" test; assert the last part's kind is `refused`, the text ends with the heading and the reasons, parts' chars sum to the text length, and with `refused` undefined no `refused` part exists.
  - `AC4.2: splitInput with refused adds the same last part` — model on the existing splitInput parts test.
  - `refusalOf reads a refused reply's why cut to PLAN_REFUSED_MAX, and null for a passed reply, a dead or silent worker, or a ceiling` — a `why` of 3000 chars comes back 2000 long.

- [ ] **Step 2: Run** `node tools/run-tests.js tests/bin-lib/engine/plan.test.js` — Expected: FAIL on the new tests.

- [ ] **Step 3: Implement** the Interfaces above; `planVisit`/`splitVisit` pass `refused` through and size the visit with the new part included.

- [ ] **Step 4: Run** the same command — Expected: PASS, the existing "AC1.2: a plan visit that fits with every file whole is byte-identical to before" included.

- [ ] **Step 5: Commit** `git commit -m "Plan and split visits carry the last refusal's reasons"`

### Task 3: The engine keeps a refused try's reasons and hands them to the next try

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/run-item.js` (`judgePlan`, `judgeSplit`, `planPhase`, `splitPhase`)
- Test: `tests/bin-lib/engine/run-item-plan.test.js`

**Interfaces:**
- Consumes: `planMod.refusalOf`, `planVisit({ refused })`, `splitVisit({ refused })` (Task 2).

- [ ] **Step 1: Write the failing tests** (engine-world, `mediumAt`; the launcher records each launch's `input`, as the AC4 test reads `w.launches[0].input`):
  - `AC4.1 AC4.3: a refused plan reply's reasons reach the second plan · write try, never a split visit` — queue a reply with one task whose title is 150 chars and `doneWhen: [9]`, then `reply()`; assert `w.launches[1].input` contains `## Why your last reply was refused`, `tasks[0].title must be` and `tasks[0].doneWhen`; `w.launches[0].input` does not contain the heading.
  - `AC5.1: a passed plan leaves no refused key in material.json` — after the run above, `checkpointMod.readMaterial(w.itemDir)` is null or has no `refused`.
  - `AC4.2 AC4.3 AC5.2: a refused split reply's reasons reach the second plan · split try, and a passed split leaves no splitRefused` — extend the pattern of "AC10.1: a split reply that is not JSON, then one that is": the second `split-` launch's input holds the heading and the JSON parse reason; the plan · write launches' inputs never hold a split reason; afterwards no `splitRefused` in material.json.
  - `AC1.1 run: a reply whose only fault is a long title is written on the first try, the full title kept` — queue one reply whose task 1 title is 150 chars: one plan launch, `plan.json`'s task 1 has `title.length <= 120` and `titleFull`.
  - `AC5.1 AC5.2: a refusal key never reaches Build — split refused, held, change answer, the plan passes, and the task visit starts` — extend "a change answer to the no-valid-card hold at plan · split runs the planner again": after the second plan passes, `material.json` holds neither `refused` nor `splitRefused`, and the run reaches the task phase (no `limit is 0` throw).

- [ ] **Step 2: Run** `node tools/run-tests.js tests/bin-lib/engine/run-item-plan.test.js` — Expected: FAIL on the first three (the AC1.1 run may already pass after Task 1; keep it as the end-to-end pin).

- [ ] **Step 3: Implement**
  - `judgePlan`: on the non-passed path, `const refused = planMod.refusalOf(r)`; when non-null write `{ ...(checkpoint.readMaterial(s.itemDir) || {}), refused }` before returning. On the passed path drop `refused` and `splitRefused` alongside `missing` (one `without(material, ['missing', 'refused', 'splitRefused'])` write, only when any is present) — Clarification 4.
  - `judgeSplit`: the same with key `splitRefused`; a passed split drops `splitRefused`.
  - `planPhase`: pass `refused: material === null ? undefined : material.refused` to `planVisit`. `splitPhase`: read material and pass `material.splitRefused` to `splitVisit`.

- [ ] **Step 4: Run** `node tools/run-tests.js tests/bin-lib/engine/run-item-plan.test.js tests/bin-lib/engine/run-item.test.js tests/bin-lib/engine/plan-check.test.js` — Expected: PASS.

- [ ] **Step 5: Commit** `git commit -m "Engine hands a refused plan or split try's reasons to the next try"`

### Task 4: The replay harness mirrors it

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `tools/engine-replay-score/score-item.js` (`planTries`, `splitTries`)
- Test: `tests/engine-replay-score/score-item.test.js`

**Interfaces:**
- Consumes: `planMod.refusalOf`, `planVisit({ refused })`, `splitVisit({ refused })` (Task 2).

- [ ] **Step 1: Write the failing tests** (at most two, beside "a plan reply that is not a plan uses a try, the next is fresh, and a valid one is written"; `planLauncher`'s `fn.calls` hold each launch's `opts`, whose `input` is the visit text):
  - `AC6.1: the harness sends the second plan try the first try's refusal reasons` — `reply: (n) => (n === 1 ? 'not json' : JSON.stringify(PLAN))`; `l.calls[1].input` contains `## Why your last reply was refused`; `l.calls[0].input` does not.
  - `AC6.1: the harness sends the second split try the first split try's refusal reasons` — reuse the setup of "the planner split: two invalid replies hold the item no-valid-card" with `splitReply: (n) => (n === 1 ? 'not json' : <valid>)` or, if that is long, assert on the two invalid replies' second `split-` call input.

- [ ] **Step 2: Run** `node tools/run-tests.js tests/engine-replay-score/score-item.test.js` — Expected: FAIL on the new tests.

- [ ] **Step 3: Implement** — in `planTries`, keep `let refused = null`; after an end that is not passed, set `const next = planMod.refusalOf(r)`; when `next !== null` set `refused = next` and `visit = null` so the next pass rebuilds and re-sizes it with `planVisit({ ..., refused })` (a too-large rebuilt visit ends at `too-large` as the first does). In `splitTries`, move the visit build into the loop the same way, keeping its too-large give-back. Each mirror's comment names `run-item.js`'s `judgePlan`/`planPhase` and `judgeSplit`/`splitPhase`.

- [ ] **Step 4: Run** `node tools/run-tests.js tests/engine-replay-score/score-item.test.js tests/run-tests-shard.test.js` — Expected: PASS. Then `wc -c tests/engine-replay-score/score-item.test.js`; its file duration stays under the 100,000 ms cap.

- [ ] **Step 5: Commit** `git commit -m "Replay harness hands a refused plan or split try's reasons to the next try"`

## Controller notes (not implementer tasks)

- Waived AC10.1: proven by each task's Step 2 run against the pre-change code (red before green), and by the controller reverting the source changes of each task once before review.
- Waived AC11.1: the PR body, written at wrap-up — states that the replay run kept no plan reply, and quotes the 5 held lines' reasons (items 6561, 6809, 6810, 6811, 6853) as title-length errors only.
- Waived tests/bin-lib/engine/shapes.test.js: the file is 106 KB, so `validatePlan`'s new cases go in `tests/bin-lib/engine/plan.test.js` (Task 1 Step 1); Task 1 Step 4 still runs shapes.test.js.
- Waived plugin/engine/scored.json: never edited; read only by the stamp test Task 1 Step 4 runs.
- Waived tests/bin-lib/engine/scored-stamp.test.js: read-only check, run in Task 1 Step 4.
- Waived AC9.2: checked by the controller — `git diff --name-only origin/main...HEAD` lists neither `plugin/engine/process.json` nor `plugin/engine/scored.json`; the pin half is Task 1 Step 4's brief-pin test.
