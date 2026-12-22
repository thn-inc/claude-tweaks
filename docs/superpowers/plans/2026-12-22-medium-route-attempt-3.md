# Medium route attempt 3 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give the medium route's task visit 160,000 tokens of room at the same 60,000-token send cap, allow 10 tasks, make every `large` give-back name the reason that applies (engine and replay harness alike), and allow a third scored medium attempt.

**Architecture:** A worker step may carry an optional `send` ceiling (tokens) in `plugin/engine/process.json`; `sizeVisit` and `checkFit` use it in place of `context × sendShare` for that step, so only `build.task` changes. The give-back words already come from `plan-check.js`'s `largeWords`; the Build-time large comment stops ignoring them, a new cause names the "cannot renumber" case, and the harness line carries the same words.

**Tech Stack:** Node 18+ CommonJS, `node --test`.

**Spec:** `.claude-tweaks/pipelines/2026-12-22T070505-spec-7222/work/7222-spec.md` (record #7222)

**Scope keywords:** sendShare, limits.medium.tasks, no-split-left, largeWords, givenBackComment, attempts

## Global Constraints

- Spec values, verbatim: "The medium build step (`plugin/engine/process.json`, the `implement` entry with `"routes": ["medium"]`) gets a context of 160,000, while what a medium task visit may be sent stays at 60,000." (In the file that step is named `task` — `build.task`, `"routes": ["medium"]`; `build.implement` is the small route's.) "The plan and review steps and the small route are unchanged; the small stamp must stay valid." "`limits.medium.tasks` 8 → 10." "`plugin/engine/bar.json` `medium.attempts` 2 → 3 … `passes`, `of`, `beats` and `fixed` do not change."
- Nothing in this build runs `tools/engine-replay-score.js` or writes `plugin/engine/scored.json`. `tests/bin-lib/engine/scored-stamp.test.js` AC10.1 goes red for the medium route on this branch and only the orchestrator's rescore clears it: never edit, weaken or skip it to get green.
- Do not change `process.json`'s shared part (any top-level key other than `routes`, `stations`, `limits`) or any step the small route runs: `tools/engine-replay-score/stamp.js`'s `processPart` hashes those into the small stamp.
- Quoted from `.claude/skills/engine-replay-harness/SKILL.md` (governs `run-item.js`, `plan-check.js`, `score-item.js`, `stamp.js`, `scored-stamp.test.js`):
  - "A decision the harness must take as the engine does (what a try's end means, which documents a trip hands over) goes into a shared engine module that both call."
  - "A change to the order (a new trip reason, a new phase between Build and Test, a different round-trip limit) is made in the matching mirror in the same change."
  - "Never edit `scored.json` or its hash by hand, and never weaken `stamp.js` or the stamp test to get green: both are on the project card's guarded list and in `merge-sensitive-paths`."
  - "A test that reads the committed `scored.json` holds for every shape the tool can write (today `v: 1` and `v: 2`): branch on `readStamps`' result and never pin the committed file's `v` or its top-level fields"
- Quoted from `.claude/skills/engine-output-path-scrubbing/SKILL.md` (governs `give-back.js`'s comment): "Accept's `modelLine`, `cardComment` and the given-back comment's `wordsOf` (`plugin/bin/lib/engine/give-back.js`) all call it [`holds.publicWords`]." The Build large line's words go through the existing `shown`/`wordsOf`, as the Plan large line's already do.
- Waived AC6.1: CI state, not a unit test — the flow's Test step and the PR checks verify it (every check green except `scored-stamp.test.js` AC10.1 for the medium route, and the macOS engine sandbox log naming only that test).
- Expand-contract: a give-back ending written by the previous release and finished by this one (`resumeGiveBack`) carries `words` set by `largeWords`; a `null` `words` on a Build large ending renders the old sentence, so no in-flight ending changes shape.
- Commit style: `{Verb} {what} — {detail}`. Repository is public: no local paths, account names or emails in commits or text.
- Waived: a `PARITY` case in `tests/engine-replay-score/score-item.test.js` — `PARITY` records `judge-try.js` calls over `engine-world.js`, which "drives no medium item" (engine-replay-harness skill), and this change adds no judge-try call. Engine/harness agreement on the give-back words is pinned by Task 3's and Task 4's tests both asserting against the shared `planCheck.largeWords`. The existing `PARITY` test must stay green.

## Review Focus

1. A step with `send` larger than its `context`, or `send` on a code step — `validateProcess` refuses both (Task 1 tests).
2. `checkFit` over the shipped data still lists every worker step as fitting, with `build.task`'s limit 60000, not 80000 (Task 1).
3. A Build-time split whose new plan is over the task limit, with a task already built — comment and harness line both name the task limit (Tasks 3, 4).
4. A review-note task appended after the plan (`noteTasks`) still never counts against the raised limit (Task 2 keeps the existing noteTasks tests at the new number).
5. A third medium attempt on changed files is accepted and a fourth after three misses refused, with the refusal naming 3 (Task 5).

---

### Task 1: A per-step send ceiling, and 160,000 for build.task

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/shapes.js` (`WORKER_ONLY_KEYS` ~line 48, `validateStep` worker branch ~lines 204-225, `checkFit` ~line 320, the fit comment ~lines 286-291)
- Modify: `plugin/bin/lib/engine/visit-size.js` (`sizeVisit` ~line 33, header comment)
- Modify: `plugin/engine/process.json` (`stations.build`'s `task` step: `"context": 160000`, add `"send": 60000`)
- Modify: `docs/engine-files.md` (the `plugin/engine/process.json` paragraph, ~line 484: name the optional per-step `send`)
- Test: `tests/bin-lib/engine/process-fit.test.js`, `tests/bin-lib/engine/visit-size.test.js`

**Interfaces:**
- Produces: optional worker-step key `send` (positive integer tokens, at most the step's `context`). `sizeVisit` returns `may = step.send` when the step has one, else `Math.floor(context * limits.sendShare)` (unchanged). `checkFit` entry `limit = step.send` when present, else `step.context * share` (unchanged).

- [ ] **Step 1: Write the failing tests** in `process-fit.test.js`:
  - `test('AC1.1: build.task holds 160000 and a medium task visit may be sent 60000')` — `sizeVisit({ proc: loadProcess(), route: 'medium', step: 'build.task', parts: [] })` has `holds === 160000` and `may === 60000`.
  - `test('AC1.2: every other step\'s send cap is its value before #7222')` — `checkFit(loadProcess()).map((e) => [e.step, e.limit])` deepEquals `[['plan.write', 60000], ['plan.split', 60000], ['build.implement', 60000], ['build.task', 60000], ['review.read', 40000]]`; and `sizeVisit(...).may` for medium `plan.write`, `plan.split`, `review.read` is 60000, 60000, 40000.
  - rejects cases (same `rejects` helper): `send` of `0`, `1.5`, `'60000'` → `'build.task: send must be a positive integer no more than context'`; `send: 200000` (over 160000) → same message; `p.stations.schedule[0].send = 1` → `'schedule.admit: a code step must not carry send'`.
  - `test('a step\'s send ceiling replaces the route share')` — copy, `limits.medium.sendShare = 0.4`: `build.task` `checkFit` limit stays 60000 and `sizeVisit` `may` stays 60000; `plan.write` limit becomes 48000.
  - Update `'checkFit takes the share of a step from the limits of the routes that run it'`: `delete task(p).send` and set `task(p).context = 120000` first so it still measures the share (its 57768/48000 values hold).
  - In `visit-size.test.js`, one case: a copied process whose `build.task` has `send: 1000` gives `fits: false` for a part over 1000 tokens and `may: 1000`.
- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test tests/bin-lib/engine/process-fit.test.js tests/bin-lib/engine/visit-size.test.js`
Expected: FAIL after Step 1 (AC1.1 holds 120000; `send` not validated).
- [ ] **Step 3: Implement.** Add `'send'` to `WORKER_ONLY_KEYS` (not to `WORKER_STEP_REQUIRED`; the AC test pinning `WORKER_STEP_REQUIRED`'s list stays as is). In the worker branch: `if ('send' in step && !(isPosInt(step.send) && (!isPosInt(step.context) || step.send <= step.context))) errors.push(\`\${name}: send must be a positive integer no more than context\`)`. `sizeVisit` and `checkFit` read `step.send` as in Interfaces; update both comments to say a step's own `send` replaces the share. Edit `process.json` `build.task`. Update `docs/engine-files.md`'s process paragraph: a worker step may carry `send`, the most a visit of that step may be sent in tokens, in place of its route's `sendShare` of its `context` (today only `build.task`: 160,000 context, 60,000 send).
- [ ] **Step 4: Run** the two test files plus `node --test tests/bin-lib/engine/task.test.js tests/bin-lib/engine/plan-check.test.js tests/bin-lib/engine/door.test.js` — Expected: PASS.
- [ ] **Step 5: Commit** — `Add a per-step send ceiling — build.task gets 160,000 context at the same 60,000 send cap (#7222)`

### Task 2: limits.medium.tasks 10

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `plugin/engine/process.json` (`limits.medium.tasks`: 10)
- Modify: `docs/journeys/read-an-item-the-engine-gave-back-7017.md` (line 34's "the plan needs more than 8 tasks" → 10)
- Test: `tests/bin-lib/engine/plan-check.test.js`
- Test: `tests/bin-lib/engine/process-fit.test.js` — `'limits.medium values'`: tasks 10
- Test: `tests/bin-lib/engine/run-item-plan.test.js` — the `over-tasks` fixture `spread(9)`
- Test: `tests/bin-lib/engine/run-item-review-medium.test.js` — ~line 1124, "five planner tasks and four note tasks"

**Interfaces:** Consumes Task 1's `process.json`. Produces nothing new.

- [ ] **Step 1: Write the failing tests** in `plan-check.test.js`: `test('AC2.1: limits.medium.tasks is 10')` (`loadProcess().limits.medium.tasks === 10`); `test('AC2.2: a plan of 10 tasks passes the plan check')` (`check({ plan: aPlan(10), doneWhen: lines(10) })` → `{ kind: 'passed' }`); `test('AC2.2: 11 tasks are given back as large, over-tasks')` (`aPlan(11)` → `{ kind: 'give-back-large', cause: 'over-tasks' }`). Rewrite the existing 9-task and noteTasks cases to `limit + 1` planner tasks (derive from `proc.limits.medium.tasks`, never a literal), and the pinned words table's `'the plan needs more than 8 tasks'` to 10. Fix every other test the new limit turns wrong: grep `tests/` for `spread(9)`, `aPlan(9)`, `broken(9)`, `more than 8 tasks`, `tasks: 8` and for assertions `> proc.limits.medium.tasks`; derive the counts from `proc.limits.medium.tasks` where the test means "over the limit". Leave a test's own fixture literal (e.g. `plan.test.js`'s `fillBrief(..., { tasks: 8 })`) alone.
- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test tests/bin-lib/engine/plan-check.test.js`
Expected: FAIL after Step 1 on AC2.1/AC2.2 (limit is 8).
- [ ] **Step 3: Implement** `limits.medium.tasks: 10` in `process.json`; update the 7017 journey line.
- [ ] **Step 4: Run** `node --test tests/bin-lib/engine/plan-check.test.js tests/bin-lib/engine/process-fit.test.js tests/bin-lib/engine/run-item-plan.test.js tests/bin-lib/engine/run-item-review-medium.test.js tests/bin-lib/engine/plan.test.js` — Expected: PASS.
- [ ] **Step 5: Commit** — `Raise limits.medium.tasks to 10 — a split plan has room for one more task (#7222)`

### Task 3: A large give-back names the reason that applies (engine)

**Role:** judgment
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/plan-check.js` (`LARGE_CAUSES`, `largeWords`, header comment's cause list)
- Modify: `plugin/bin/lib/engine/run-item.js` (`planPhase` ~line 325, `planCheckPhase`'s `noRenumber` ~line 424)
- Modify: `plugin/bin/lib/engine/give-back.js` (`givenBackComment`'s `large` Build head ~line 62)
- Modify: `docs/journeys/follow-a-medium-item-task-by-task-7023.md` (~lines 69-70: the give-back's first line is the cause; the replan/renumber bullet names its own sentence; add the over-the-task-limit case), `docs/journeys/read-an-item-the-engine-gave-back-7017.md` (the Build large first line)
- Test: `tests/bin-lib/engine/plan-check.test.js`, `tests/bin-lib/engine/give-back.test.js`, `tests/bin-lib/engine/run-item-task.test.js`

**Interfaces:**
- Produces: `LARGE_CAUSES` gains `'no-renumber'`, `'split-ceiling'` and `'split-too-large'` (it lists every cause `largeWords` words); `largeWords('no-renumber', proc, 'build')` → `'the plan would change around the tasks already built'` (any other `where` throws via `refuse`); `largeWords('split-ceiling', proc)` → `'the split visit ended at the ceiling'` and `largeWords('split-too-large', proc)` → `'the split visit is too large to start'` (the strings `run-item.js` ~lines 478 and 740 and `score-item.js` ~lines 779 and 808 type by hand today; both sides now call `largeWords`). `no-split-left` keeps its two sentences, and each caller picks the one whose trigger applies: `'build'` ("a build visit ended at the ceiling …") only when the task's build visit ended at the context ceiling; `'plan'` ("a task does not fit a visit …") when the split was asked because a visit does not fit — `splitPath` called from the does-not-fit branches (~lines 1053, 1056) and `planCheckPhase`'s `split` verdict with none left (~line 434), whatever station `backTo` names. `splitPath(s, cp, n, { workLeft, trigger })` takes `trigger: 'ceiling' | 'fit' | 'partial'` from its three call sites (~996 ceiling, ~1010 partial, ~1053/1056 fit); `partial` reaches `splitPath` only with a split left (the ~1006 guard), so it never gives back there. The `where` (station) passed to `giveBack` is unchanged everywhere: only the words change. `givenBackComment({ where: 'build', need: 'large', words })`: first line `The engine gives this item back: ${shown(words)}.` when `words` is a string; when `words` is `null`/`undefined`, the old sentence `The engine gives this item back: a build visit ended at the ceiling and the planner has no split left.` Lines 2-3 and the closing sentence are unchanged.

- [ ] **Step 1: Write the failing tests.**
  - `plan-check.test.js`: `test('AC3.1: largeWords no-renumber names the built tasks, never no split left')` — equals the string above and does not match `/no split left/`; `LARGE_CAUSES` includes it.
  - `give-back.test.js`: `test('AC3.1: the Build large form names its cause')` — `givenBackComment({ where: 'build', need: 'large', words: 'the plan needs more than 10 tasks', built: 'x', points: 1, repoName: 'r', number: 9, release: '1.0.0' })` first line `'The engine gives this item back: the plan needs more than 10 tasks.'`, `readGivenBack` still `{ station: 'Build', need: 'large', words: null, points: '1.00' }`. Update the existing `'ignored'`-words assertion (line ~68) to this behavior; keep AC2.1's `words: null` case asserting the old sentence (the in-flight fallback).
  - `run-item-task.test.js`: `test('AC3.1: a Build-time split that leaves the plan over the task limit gives back naming the task limit, not no split left')` — with the file's existing world/fixtures and a proc copy whose `limits.medium.tasks` equals the plan's task count: task 1 passes and is built, task 2's visit ends at the context ceiling, the split reply turns task 2 into two tasks; assert the give-back args (as the file's line ~663 test reads them) are `{ where: 'build', need: 'large', words: planCheck.largeWords('over-tasks', proc), built: <task 1's words> }`, the posted comment's first line is `The engine gives this item back: ${planCheck.largeWords('over-tasks', proc)}.`, and `cp.splits` is 1 (a split remains). Add `test('AC3.1: a Build-time split the plan check cannot renumber gives back as no-renumber')` for the replan-at-Build route (`noRenumber`): words `planCheck.largeWords('no-renumber', proc, 'build')`. Add `test('AC3.1: a task visit that does not fit, with no split left, gives back naming the fit, not the ceiling')` (proc copy with `limits.medium.splits = 0` and a task whose visit does not fit): words `planCheck.largeWords('no-split-left', proc, 'plan')`. In `plan-check.test.js`, pin `largeWords('split-ceiling', proc)` and `largeWords('split-too-large', proc)` to the two strings above. Then grep `tests/` for `'a build visit ended at the ceiling and the planner has no split left'` and keep each hit only where the item truly had no split left (`splits` at `limits.medium.splits`); a hit on the renumber route takes the new words.
- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test tests/bin-lib/engine/plan-check.test.js tests/bin-lib/engine/give-back.test.js tests/bin-lib/engine/run-item-task.test.js`
Expected: FAIL after Step 1 (no `no-renumber` cause; the Build head ignores `words`).
- [ ] **Step 3: Implement.** Add the causes and their words in `plan-check.js`. In `run-item.js`, `noRenumber` and `planPhase`'s Build-split give-back pass `planCheck.largeWords('no-renumber', s.proc, 'build')`; `splitPath` takes `trigger` and words a no-split-left give-back `largeWords('no-split-left', s.proc, trigger === 'ceiling' ? 'build' : 'plan')`; `planCheckPhase`'s `split`-with-none-left words it with `'plan'` while still giving back at `backTo`; the split visit's own give-backs (~lines 478, 740) call `largeWords('split-too-large' | 'split-ceiling', s.proc)`. In `give-back.js`, the Build large head uses `words` as in Interfaces. Update the two journeys' sentences to match the new first lines.
- [ ] **Step 4: Run** the three files plus `node --test tests/bin-lib/engine/run-item-give-back.test.js tests/bin-lib/engine/run-item-plan.test.js tests/bin-lib/engine/status.test.js tests/bin-lib/engine/pull-wait.test.js` — Expected: PASS.
- [ ] **Step 5: Commit** — `Name the real cause in a Build give-back as large — over the task limit or no renumber, never no split left while splits remain (#7222)`

### Task 4: The replay harness carries the same give-back words

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `tools/engine-replay-score/score-item.js` (`taskBuilds`' `splitPath` ~lines 472-489, `planCheckTries`' `noRenumber` ~line 845, `score()`'s plan-station line ~line 988 and final line ~lines 1099/1218, the comments at ~lines 133 and 374)
- Modify: `docs/journeys/score-the-briefs-on-the-replay-set-6390.md` (the scoring line's keys: add `givenBackWords`), `docs/engine-setup.md` (line ~194, the sentence naming `givenBack` on a Plan or Build give-back: the line also carries `givenBackWords`)
- Test: `tests/engine-replay-score/score-item.test.js`

**Interfaces:**
- Consumes: Task 3's `planCheck.largeWords` causes `no-renumber`, `split-ceiling`, `split-too-large`, and its trigger rule for `no-split-left` (`'build'` only after a context ceiling, `'plan'` for a visit that does not fit or the plan check's split verdict with none left).
- Produces: a scoring line given back by the plan check or a split (Plan or Build) carries `givenBackWords` — the `words` the engine's give-back act receives for that verdict (`planCheck.givingBack(...).words`, `largeWords(...)`, or the split visit's own sentence). A Build card's `Needs:` give-back carries none (unchanged).

- [ ] **Step 1: Write the failing tests** in `score-item.test.js`, using `taskLauncher`, `score`, `PROC` and a proc copy as the neighbouring split tests do:
  - `test('AC3.2: a Build-time split that leaves the plan over the task limit is given back naming the task limit, as the engine words it')` — proc copy with `limits.medium.tasks` = PLAN's task count; task 1 passes, task 2 ends at the context ceiling, the split reply splits task 2 in two: `r.line.givenBack === 'large'`, `r.line.givenBackWords === planCheck.largeWords('over-tasks', proc)`, `splitsOf(l).length === 1`.
  - Extend the existing `'a task visit that ends at the context ceiling … with no split left the item is given back as large'` test: `b.r.line.givenBackWords === planCheck.largeWords('no-split-left', PROC, 'build')`.
  - `test('AC3.2: a plan given back at Plan carries the plan check\'s words')` — a plan over the task limit: `r.line.givenBackWords === planCheck.largeWords('over-tasks', proc)`.
  - `test('AC3.2: a task visit that does not fit, with no split left, carries the fit sentence')` — proc copy with `limits.medium.splits = 0`, a task whose visit does not fit: `givenBackWords === planCheck.largeWords('no-split-left', proc, 'plan')`.
  - `test('AC3.2: a split visit that ends at the ceiling carries the shared split-ceiling words')` — `givenBackWords === planCheck.largeWords('split-ceiling', proc)`.
- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test tests/engine-replay-score/score-item.test.js`
Expected: FAIL after Step 1 (`givenBackWords` undefined).
- [ ] **Step 3: Implement.** `splitPath` takes the split's trigger (the ceiling return at ~line 185 vs the does-not-fit `{ split: true }` returns at ~lines 554/557 vs the partial `workLeft` path; thread it through `buildTries`' result) and returns `{ givenBack: 'large', words }` on each give-back (no split left: `largeWords('no-split-left', proc, trigger === 'ceiling' ? 'build' : 'plan')`; split visit: `sp.givenBack`, now `largeWords('split-too-large' | 'split-ceiling', proc)` at ~lines 779 and 808; plan check: `check.words`); `planCheckTries`' `noRenumber` uses `largeWords('no-renumber', proc, 'build')` and its `split`-with-none-left uses the `'plan'` sentence, as Task 3's `planCheckPhase` does; `taskBuilds`' `out` and `score()` carry `words` to the line as `givenBackWords` (plan-station line: `check.words`). Update the comments naming what the line carries, and the two docs.
- [ ] **Step 4: Run** `node --test tests/engine-replay-score/score-item.test.js tests/engine-replay-score/cli.test.js tests/engine-replay-score/block.test.js` — Expected: PASS (the `PARITY` test included).
- [ ] **Step 5: Commit** — `Carry the engine's give-back words on the replay line — givenBackWords mirrors the comment's cause (#7222)`

### Task 5: A third scored medium attempt

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `plugin/engine/bar.json` (`medium.attempts`: 3)
- Modify: `docs/engine-setup.md` (line ~194: "at most `attempts` (2)" → 3, "a third is refused" → "a fourth", the quoted refusal → `3 scored attempts`), `docs/engine-files.md` (line ~489: "2 attempts" → 3), `docs/journeys/score-the-briefs-on-the-replay-set-6390.md` (line ~108: `attempts` (2) → 3, "A third is refused" → "A fourth", the refusal text)
- Test: `tests/engine-replay-score/stamp-routes.test.js` — reads the real `bar.json`
- Test: `tests/engine-replay-score/cli.test.js` — copies the real `bar.json`
- Test: `tests/bin-lib/engine/scored-stamp.test.js` — add only

Waived tools/engine-replay-score/stamp.js: read only — `attemptRefusal` reads `rule.attempts` from `bar.json`, so Task 5's Step 1 tests exercise it unchanged.

**Interfaces:** Consumes Tasks 1-2's `process.json` (the small route's part must be unchanged).

- [ ] **Step 1: Write the failing tests.**
  - `stamp-routes.test.js`: `REFUSAL` → `'The medium route has had its 3 scored attempts and met its bar in neither. Medium items stay with the session lane in this order.'`; `test('AC4.1: bar.json medium.attempts is 3 and the bar is otherwise unchanged')` — `BAR.medium` deepEquals `{ passes: 9, of: 12, fixed: '2026-12-11', beats: 'small', attempts: 3 }`; `test('AC4.2: a third medium attempt on changed files is accepted')` — two earlier under-bar medium entries (history + current, attempts 1 and 2): `attemptRefusal(..., { state: <changed state> }) === null`, and `recordRun` gives the new entry `attempt: 3`; rework the existing `'AC4.2: the real third attempt is refused'` and `'AC4.1: with two earlier medium stamps …'` tests into `test('AC4.3: a fourth attempt after three misses is refused')` with three under-bar entries.
  - `cli.test.js`: `REFUSAL` text with 3; AC16.1/AC16.2 seed three under-bar medium entries (`under(1,…)`, `under(2,…)`, `under(3,…)`) so the fourth is refused before `scoreItem` runs; add `test('AC4.2: a third attempt is scored, not refused')` seeding two.
  - `scored-stamp.test.js` (add, never weaken): `test('AC5.1: the small route\'s stamp still holds: its files did not change')` — read the committed stamp with `readStampFile` (branch on its result; never pin `v`), and assert `routeState(ROOT, 'small').hash === stamps.routes.small.hash`.
- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test tests/engine-replay-score/stamp-routes.test.js tests/engine-replay-score/cli.test.js`
Expected: FAIL after Step 1 (attempts is 2).
- [ ] **Step 3: Implement** `bar.json` `attempts: 3` and the three doc edits. Then sweep for stale statements: `git grep -n -E "attempts. \(2\)|2 scored attempts|A third is refused|more than 8 tasks|120,000" -- docs plugin tools tests` and fix each hit that states the medium route's current value (leave `docs/superpowers/specs/**` design history).
- [ ] **Step 4: Run** `node --test tests/engine-replay-score/stamp-routes.test.js tests/engine-replay-score/cli.test.js tests/bin-lib/engine/stamps.test.js tests/bin-lib/engine/scored-stamp.test.js` — Expected: PASS except `scored-stamp.test.js`'s `'AC10.1: the committed stamp passes checkStamp'`, red only for the medium route (`process.json changed after the last score of the medium route`); AC5.1 passes.
- [ ] **Step 5: Commit** — `Allow a third scored medium attempt — bar.json medium.attempts 3 (#7222)`
