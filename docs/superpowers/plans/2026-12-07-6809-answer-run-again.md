# The answer `/answer run-again` Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add the engine answer `/answer run-again`, offered only on holds a run caused (a third trip back from failing tests or red CI, and `no-ci-run`), which runs Test or CI again on the branch brought up to date with main, with no worker and no trip.

**Architecture:** One new row in `WORDS` (`answers.js`), one offer rule in `holds.js` keyed on a new `cause` the `tripBack` hold passes, one carrying-out path `carryRunAgain` beside `carryMerge` that reuses `step-start.js`'s `bringUpToDate`, and one new optional checkpoint key `ciSeen` that the CI step uses to leave an earlier pull request's runs of the same commit unread.

**Tech Stack:** Node 18+ CommonJS, `node --test`.

**Spec:** record #6809, materialized at `.claude-tweaks/pipelines/2026-12-07T210703-spec-6809/work/6809-spec.md` (Overview, Deliverables, Acceptance Criteria 1-20, Technical Approach, Gotchas, Planning Decisions). Scope keywords: carryRunAgain, run-again, ciSeen, offersFor, tripBack cause.

**Re-planned 2026-12-07** from the plan reviewed at specify (`674e7d8`): #6808 and #6807 merged into the key files since. Task 1 now extends #6808's merged `holds.js` (`ruleOf`, `effectFor`, `holdBlock`); Tasks 2-5 are unchanged. Every `## Planning Decisions` line holds.

**Execution:** per-task (tasks share `answers.js`, `holds.js`, `merge.js`; no batching).

**Line numbers** cited below for test files were read before #6808 merged unless a task says otherwise; locate each by its quoted content.

## Global Constraints

- The answer word is `run-again`, usage `/answer run-again`, no `<note>` (takes no note). It is the first key of `WORDS`; the older keys keep their relative order.
- No offer set holds both `merge` and `run-again`. `run-again` is offered only on `third-trip-back` with cause `tests-failed` or `ci-red`, and on `no-ci-run`. Offers there are exactly `['run-again', 'change', 'stop']`. Every other offer set is unchanged.
- Run again starts no worker, writes no `sent-back` event, never touches `roundTrips`, `visit` or `ends`, and is never routed through `tripBack`.
- Carry order: head check and update/push (`bringUpToDate`), then `replied()`, then one `state.mv` move that clears the hold and writes one `decided` event `{kind: 'decided', ...where, decision: 'run-again', by: 'maintainer'}` (`decidedEvent(where, 'run-again')`). The event means "carried out", not "ran" or "passed".
- Conflict with main: refuse with `REPLY.notCarried('main conflicts with the branch, so the step cannot run again on it; answer change to have a build settle the conflict', takesLine(offers))`, move `lastAnswer` to `self` with `state.put`, return `null`; no push, no worker, no `decided`, no trip.
- Moved branch: refuse with `REPLY.notCarried('the branch moved on GitHub since the facts were checked, and not by the engine', takesLine(offers))`, same `lastAnswer` move.
- Rule text for a third trip from `tests-failed` or `ci-red`: `stop, unless the failures are not the change's own; then run again once their cause is gone.` `no-ci-run` and every other kind keep `stop.` or their own rule.
- Effect texts (`WORDS['run-again']`): `test`: `runs Test again on the branch brought up to date with main: no worker, no trip. If it fails again, this question comes back`; `ci`: `closes the pull request and opens a new one from the branch brought up to date with main, whose CI run is read: no worker, no trip. If it fails again, this question comes back`.
- Text this part writes to events or the terminal goes through `s.scrub` (engine-output-path-scrubbing). This part adds no new GitHub call name (it reuses `closePullIfOpen`, `pulls.runsFor`, `pulls.findOpenPull`, `openPull`), so `CALL_PERMISSIONS` is unchanged.
- The plan and the code are in a public repository: repository-relative paths only.

## Governing project skills (quoted verbatim)

- `engine-crash-and-signal-tests`: "A move is one checkpoint write that carries its event. `checkpoint.move` writes the checkpoint with `pending`, appends the event by its key, then clears `pending`; `replayPending` completes it. A new move goes through `mv`, never a checkpoint write followed by its own event append." And: "A post, a push or a close on GitHub is not part of a move, so a kill between the write and the move that records it repeats the write or loses it." Applied: the close (`closePullIfOpen`) and the push precede the reply and the move; AC12 and AC15 pin the kill windows.
- `engine-output-path-scrubbing`: "`s.scrub` ... every event's `text`, and any other field written into an event". Applied: the one printed line goes through `s.scrub`.
- `engine-github-call-naming`: applies only when a GitHub call is added, renamed or removed; none is, so it does not apply.

## Probed premises (the spec's three `ASSUMPTION` bullets, run against the checkout)

1. **Confirmed.** `.github/workflows/test.yml` has a bare `pull_request:` trigger, so GitHub's default types (`opened`, `synchronize`, `reopened`) apply. A repository that narrows the types gets the `no-ci-run` hold (AC16), which offers `run-again` again.
2. **Reversed.** The `no-ci-run` wait is written at `plugin/bin/lib/engine/merge.js:145` with `scope: 'repo'`, whose key is `repo:{slug}` (`item-state.js` `scopeOf`). Nothing in `answers.js` or `merge.js` ends it: `run-item.js:899` ends only `setup:{slug}#{n}`, and the only `endWaits(s, 'repo', ...)` is `run-item.js:204`, on the admission of a new item. A `change` answer today leaves it open as well. Corrected fact (settled at planning): the run-again carry at CI itself ends the `repo` wait when the hold's `question.kind` is `no-ci-run`, by `state.endWaits(s, 'repo')` called before `replied()` and before the move, so a kill between them runs it again through `interruptedCarry`; `ciStep` does not end it. Task 4 does this and tests it, including the kill case.
3. **Confirmed.** `pulls.findOpenPull` (`pulls.js:96-103`) lists `state=open` pull requests of the branch only, so after the close `openStep` opens a new one.

A gap the spec does not name: `checkpoint.js:38` `ANSWERS = ['merge', 'change', 'stop', 'accept', 'take-out']` validates every `question.offers` entry, so `run-again` must be added there (Task 1) or the hold's checkpoint write throws.

## Review Focus

1. A run-again at CI on an unchanged main (`current`): the new pull request's CI must not read the earlier pull request's red run of the same commit. Tasks 3 and 4.
2. Kill after the pull request was closed and before the reply: one reply, one `decided`, one new pull request. Task 4.
3. `ciSeen` for a different commit than the one read changes nothing; a checkpoint without `ciSeen` reads as before. Task 3.
4. A question posted before this change (offers `['change', 'stop']`) answered `/answer run-again` draws the "does not take run-again" reply and carries nothing out. Task 2.
5. A `no-ci-run` run-again leaves no open `repo` setup wait. Task 4.

## Consumer and sole-site records

- Sole raiser of `third-trip-back`: `grep -rn "third-trip-back" plugin/bin` prints `shapes.js:262` (list of held reasons), `run-item.js:125` (`tripBack`'s hold) and `holds.js:18` (the row). `tripBack` callers (`grep -n "tripBack(" plugin/bin/lib/engine/*.js`): `accept.js:325`, `answers.js:356`, `merge.js:174` (`ci-red`), `merge.js:285` and `:295` (`conflict`), `run-item.js:553` (`convention-not-read`), `:650` (`tests-failed`), `:815` (`finding`). Only `tests-failed` and `ci-red` get `run-again`; the others get the unchanged offers through their own `reason`.
- Readers of `question.offers`: `holds.js:110` (`ask`), `answers.js:184` and `:326`, `accept.js:289`, `item-state.js:258` (writer), `checkpoint.js:63` (validator). `WORDS` readers outside `answers.js`: `holds.js:86-88` (must change), `accept.js:114` and `take-out.js:57` (read only the `ACCEPT_OFFERS` and `AGAIN_OFFERS` words, which `run-again` is not in: no change). `DESCRIPTIONS`, `interruptedCarry` and `lateAnswers` derive from `WORDS` and need no edit.
- Tests asserting `['change', 'stop']` offers: `holds.test.js:98-99` and `:248`, `answers.test.js:70-72`, `review.test.js:565` (a `gap` hold, unchanged), `merge.test.js:215` (`no-ci-run`, becomes `['run-again', 'change', 'stop']`), `merge.test.js:1072` (CI third trip, becomes the same), `checkpoint.test.js:123` (an old-shape question, unchanged and still valid).

## File Structure

- Modify `plugin/bin/lib/engine/answers.js`: `WORDS['run-again']` first; `carryRunAgain`; dispatch in `carry`.
- Modify `plugin/bin/lib/engine/holds.js`: `offersFor(reason, { atFacts, cause })`, the second rule text, `ruleOf`, step-named effect line in `questionText`, `ask` passes `cause`.
- Modify `plugin/bin/lib/engine/run-item.js`: `tripBack`'s hold desc gains `cause: reason`.
- Modify `plugin/bin/lib/engine/checkpoint.js`: `ANSWERS` gains `run-again`; new optional key `ciSeen`, its validator and its line in the additive-key comment.
- Modify `plugin/bin/lib/engine/merge.js`: `ciStep` leaves out the runs `ciSeen` names.
- Modify `docs/engine-files.md`: the `run-again` decision, offers, `ciSeen`, the third place main is brought in.
- Tests (the run-again cases go in the existing files the spec's Key Files name, so criterion 20's own command runs them): `tests/bin-lib/engine/holds.test.js` and `tests/bin-lib/engine/answers.test.js` (Task 1), `tests/bin-lib/engine/run-item-update-from-main.test.js` (Task 2), `tests/bin-lib/engine/merge.test.js` (Tasks 3 and 4), `tests/bin-lib/engine/report.test.js` and `tests/bin-lib/engine/checkpoint.test.js` (small cases in Tasks 1, 3 and 4).

---

### Task 1: The word, the offers, the rule and the effect lines

**Role:** integration
**Review risk:** high

**Built on #6808 (merged, `381accdf14`).** `holds.js` already has `ruleOf(reason, rule)` (a caller's own rule text, else the row's), `effectFor(pr)` (the comment's and the block's effect text per word), `holdBlock`, and `ask` scrubbing a caller's `desc.rule` once so `question.rule` and the comment's rule line are one value. `question.answerRows(offers, effectOf)` lists rows in `WORDS` key order. Extend these; do not add a parallel path.

**Files:**
- Modify: `plugin/bin/lib/engine/answers.js:15-41` (`WORDS`)
- Modify: `plugin/bin/lib/engine/holds.js` (`HOLDS` row for `third-trip-back`, `offersFor`, `effectFor`, `ruleOf`, `holdBlock`, `questionText`, `ask`)
- Modify: `plugin/bin/lib/engine/run-item.js:121-127` (`tripBack`'s hold desc)
- Modify: `plugin/bin/lib/engine/checkpoint.js:38` (`ANSWERS`, and the `question` validator message)
- Modify (new tests appended; Step 2 runs this file): `tests/bin-lib/engine/holds.test.js` (new cases; the offers loop: `no-ci-run` now offers `run-again`; the rules table keeps `'third-trip-back': 'stop.'`)
- Modify (cases appended, run in Step 4): `tests/bin-lib/engine/answers.test.js` (parsing, and the `WORDS` order pin), `tests/bin-lib/engine/checkpoint.test.js`, `tests/bin-lib/engine/run-item-update-from-main.test.js` (the `held` event's `question.rule` and run-again row for `tests-failed`), `tests/bin-lib/engine/merge.test.js` (the same for `ci-red`; and the two stale offer assertions, `:215` for `no-ci-run` and `:1072` for the CI third trip, now expect `['run-again','change','stop']`)

**Interfaces:**
- Produces: `WORDS['run-again'] = { usage: '/answer run-again', test, ci }` (first key; no `withPr`/`withoutPr`); `holds.RAN_RULE` (string); `holds.ruleFor(reason, cause = null) -> string` (exported); `holds.offersFor(reason, { atFacts = false, cause = null } = {}) -> string[]`; `effectFor(pr, station)`; `questionText({ ..., cause })`; `ask` reads `desc.cause`. `tripBack`'s third-trip hold desc carries `cause: reason`.
- Consumes: nothing from other tasks.

- [ ] **Step 1: Write the failing tests.**
  - `holds.test.js`, `AC1.1 AC1.2 AC1.3: offers by cause`: `offersFor('third-trip-back', { cause: 'tests-failed' })`, `{ cause: 'ci-red' }` and `offersFor('no-ci-run')` deep-equal `['run-again', 'change', 'stop']`; `offersFor('third-trip-back')` and causes `finding`, `conflict`, `convention-not-read` deep-equal `['change', 'stop']`. `AC1.4`: the existing offers loop expects `['run-again','change','stop']` for `no-ci-run` under both `atFacts` values; every other reason as today.
  - `AC3.2`: for every `Object.keys(HOLDS)` reason, each cause in `[null, 'tests-failed', 'ci-red', 'finding', 'conflict', 'convention-not-read']` and each `atFacts`, the offers never hold both `merge` and `run-again`.
  - `AC4.1 AC4.2 AC4.3`: `questionText` for `third-trip-back`, `station: 'test'`, `cause: 'tests-failed'`, offers from `offersFor`: a line starting `  /answer run-again` then the `test` effect text, before the `  /answer change` line, and the line `The rule for this kind of hold: stop, unless the failures are not the change's own; then run again once their cause is gone.`. With `station: 'merge'`, cause `ci-red`: the run-again line carries the `ci` text. Cause `finding`: no `/answer run-again` line, rule line `stop.`. `ruleFor('third-trip-back', 'finding') === 'stop.'`, `ruleFor('no-ci-run') === 'stop.'`.
  - `RAN_RULE` holds no `@` (the #6808 build note: `quiet` escapes at-mentions in the comment only, so an `@` would make `question.rule` and the comment differ).
  - `answers.test.js`, `AC2.1 AC2.2 AC2.3`: `parseAnswer('/answer run-again', ['run-again','change','stop'])` deep-equals `{ kind: 'answer', word: 'run-again', note: '' }`; with ` now please` appended: `unusable`, why `` `run-again` takes no note ``; offers `['change','stop']`: `unusable`, why `this question does not take run-again`. `AC3.1`: `Object.keys(WORDS)` deep-equals `['run-again', 'merge', 'change', 'stop', 'accept', 'take-out']` (update the existing order pin).
  - `AC4.4`: the `held` event's `question.rule` is the RAN_RULE text and `question.answers[0]` is `{ word: 'run-again', usage: '/answer run-again', effect: <test text> }` for a third trip from `tests-failed` (in `run-item-update-from-main.test.js`), and the same rule with the `ci` effect for `ci-red` (in `merge.test.js`).
  - `checkpoint.test.js`: a checkpoint whose `question.offers` is `['run-again','change','stop']` validates; the existing old-shape `['change','stop']` question still validates.

- [ ] **Step 2: Run to verify they fail**

Run: `node --test tests/bin-lib/engine/holds.test.js`
Expected: FAIL after Step 1

- [ ] **Step 3: Implement**
  - `answers.js`: `'run-again'` first in `WORDS` with `usage: '/answer run-again'` and the `test` and `ci` texts from Global Constraints. Check every reader of `WORDS[w].withPr` / `.withoutPr` / `.usage` in `answers.js` (`DESCRIPTIONS`, `takesLine`, `interruptedCarry`, `lateAnswers`) handles a row with `test`/`ci` instead; extend `DESCRIPTIONS` if it reads `withPr`.
  - `checkpoint.js`: `ANSWERS = ['run-again', 'merge', 'change', 'stop', 'accept', 'take-out']`; add `run-again` to the validator's message.
  - `holds.js`: `RAN_RULE` constant (the exact text above); `RAN_CAUSES = ['tests-failed', 'ci-red']`; `ruleFor(reason, cause)` returns `RAN_RULE` for `third-trip-back` with a cause in `RAN_CAUSES`, else `rowOf(reason).rule`. `offersFor` returns `['run-again', ...UNMERGED]` for `no-ci-run` or `third-trip-back` with such a cause, else as today. `effectFor(pr, station)`: for `run-again` return `WORDS['run-again'][station === 'test' ? 'test' : 'ci']`, other words as today; `holdBlock` and `questionText` pass the station. `questionText` accepts `cause` and, when no rule override is passed, uses `ruleFor(reason, cause)`. `ask` reads `cause` from `desc`, passes it to `offersFor`, and uses `rule !== undefined ? rule : ruleFor(reason, cause)` as the rule it scrubs and passes on, so the comment and `question.rule` share it. Export `RAN_RULE` and `ruleFor`.
  - `run-item.js` `tripBack`: add `cause: reason` to the third-trip hold desc. `item-state.js` `hold` passes the whole desc to `holds.ask`; no change there.

- [ ] **Step 4: Run to verify they pass**

Run: `node --test tests/bin-lib/engine/holds.test.js tests/bin-lib/engine/answers.test.js tests/bin-lib/engine/checkpoint.test.js tests/bin-lib/engine/run-item-update-from-main.test.js tests/bin-lib/engine/merge.test.js tests/bin-lib/engine/question.test.js`
Expected: PASS.

- [ ] **Step 5: Discrimination.** Remove `ruleFor`'s cause branch and see the rule assertion go red; remove `run-again` from `ANSWERS` and see the checkpoint test go red; make `effectFor` ignore the station and see the `ci` effect assertion go red.

- [ ] **Step 6: Commit** (`Add the run-again word, offers and effect lines — #6809`).

---

### Task 2: Carrying out run-again at Test

**Role:** judgment
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/answers.js` (`carryRunAgain`; `carry`'s dispatch at `:418-420`)
- Modify (new tests appended; Step 2 runs this file): `tests/bin-lib/engine/run-item-update-from-main.test.js`, using the helpers it already imports (`world`, `go`, `goTest`, `edit`, `seq`, `kinds`, `failedOut`, `trunkCommit`, `secondEngine`) and its `itemPushes`
- Modify (the AC19 case appended, run in Step 4): `tests/bin-lib/engine/answers.test.js`

**Interfaces:**
- Consumes (Task 1): the word and the offers. Harness helpers already in use: `world`, `go`, `goTest`, `edit`, `seq`, `kinds`, `failedOut`, `trunkCommit`, `redBaseWait`, `secondEngine`, and `comment` (as used in `merge.test.js`).
- Produces: `carryRunAgain(s, cp, { id, self, where, replied, refuse }) -> null | result` in `answers.js`, called from `carry` as `if (parsed.word === 'run-again') return carryRunAgain(s, fresh, opts);` before the `carryMerge` fallback. Task 4 fills in its CI branch.

- [ ] **Step 1: Write the failing tests** in `tests/bin-lib/engine/run-item-update-from-main.test.js` (the AC19 case in `tests/bin-lib/engine/answers.test.js`, which defines `comment` at `:185`; copy that one line into the first file). A helper builds the hold: `world(t)`, `roundTrips: 2` written with `checkpoint.writeCheckpoint(w.itemDir, checkpoint.bump(w.cp(), { roundTrips: 2 }), w.ctx().now)`, one `edit`, a failing test run and a passing base run queued, `go(w)` gives held `third-trip-back`.
  - `AC5.1 AC5.2 AC5.3 AC5.4 AC5.5 AC5.6`: the held checkpoint has `question.offers` `['run-again','change','stop']`; after `comment(w, '/answer run-again')` and `go(w)`: `w.launches.length` unchanged, no `sent-back` event, `roundTrips` 2, exactly one `decided` event matching `{decision: 'run-again', by: 'maintainer', station: 'test', step: 'affected'}`, one reply `Carried out: /answer run-again.`, and `w.testRuns` gains exactly one run.
  - `AC6.1 AC6.2`: with `trunkCommit(w, 't.txt', 'from main\n')` before the answer: one push of a merge; checkpoint `commit` is that merge and `base` equals `${commit}^2` before Test runs; with a passing test queued the pass ends `tested` and Review follows (no `sent-back` in `seq`).
  - `AC7.1 AC7.2`: a second failing test: held `third-trip-back` again with a new question comment (`asked` one higher), offers include `run-again`, `roundTrips` 2.
  - `AC10.1 AC10.2 AC10.3` (moved branch): the remote branch advanced by another hand: one reply starting `This /answer could not be carried out: the branch moved on GitHub since the facts were checked, and not by the engine.`, `lastAnswer` equals that comment's id, `held` stays, `question` unchanged.
  - `AC11.1 AC11.2 AC11.3 AC11.4`: a conflicting `trunkCommit(w, 'src/a.js', ...)`: no push (`itemPushes` empty), no launch, no `sent-back`, no `decided`, `roundTrips` 2, one reply containing `main conflicts with the branch, so the step cannot run again on it; answer change to have a build settle the conflict`, `lastAnswer` moved, hold open with the same question id.
  - `AC12.1`: a kill after the reply and before the move (faked in-process per `engine-crash-and-signal-tests`, then a `secondEngine` pass): one `Carried out` reply, at most one push, one `decided`.
  - `AC19.1 AC19.2`: a hold written with the old offers `['change','stop']` (a question posted before this change), answered `/answer run-again`: one reply `That answer cannot be used: this question does not take run-again.` (AC19.1) and nothing is carried out: zero `decided` events, no push, `held` still set (AC19.2).

- [ ] **Step 2: Run to verify they fail**

Run: `node --test tests/bin-lib/engine/run-item-update-from-main.test.js`
Expected: FAIL after Step 1

- [ ] **Step 3: Implement `carryRunAgain(s, cp, { id, self, where, replied, refuse })`** in `answers.js` (`lazy()` for `state`, `start`, `workspace`, `shapes`):
  1. `const atCi = where.station === 'merge'`. At Test no `beforeMerge`.
  2. `const r = start.bringUpToDate(s, cp, atCi ? { beforePush: closePull } : {})`, where `closePull` closes the pull request once (`state.closePullIfOpen`); at CI it is also called after a `current` or `merged` result (changed at review: `beforeMerge` closed it before a conflict was known).
  3. `moved` and `conflict`: refuse as in Global Constraints (`refuse(...)`, `state.put(s, { lastAnswer: self })`, `s.say(s.scrub(...))`, `return null`). `push-refused`: `return state.waitSetup(s, r.detail || \`the branch ${cp.branch} could not be pushed\`, where, { suffix: state.PUSH_REFUSED_SUFFIX })`.
  4. `current` or `merged` at Test: `replied()`, then `state.mv(s, { lastAnswer: id, held: null, question: null, updating: null, baseRed: null, ...(r.state === 'merged' ? { commit: r.commit, base: r.base, pushed: true, startTree: workspace.headTree(state.at(s)) } : {}) }, decidedEvent(where, 'run-again'))`. Leave `last` alone: `phaseOf` runs Test next (`checkpoint.js:210`). Say `answer carried out: run-again; Test runs again on {branch}` (short commit added when `merged`) through `s.scrub`; return `null`.
  5. The CI branch (`atCi`) throws `new Error('run-again at CI')` for now; Task 4 writes it.
  6. When #6806 (`pickupOf`, `s.deps.behind`) is on main, spread `pickupOf(s, c)` into the `decided` event and add `behind: s.deps.behind` to the Test move when set; built before #6806, add nothing.
- Never call `tripBack`; never write `roundTrips`, `visit` or `ends`.

- [ ] **Step 4: Run to verify they pass**

Run: `node --test tests/bin-lib/engine/run-item-update-from-main.test.js tests/bin-lib/engine/answers.test.js`
Expected: PASS.

- [ ] **Step 5: Discrimination.** Move `replied()` after `state.mv` (AC12.1 goes red); drop `baseRed: null` from the move (a `baseRed` test goes red); make `conflict` take `merge.conflictTrip` (AC11 goes red).

- [ ] **Step 6: Commit** (`Carry out run-again at Test — #6809`).

---

### Task 3: `ciSeen` — the CI step leaves out earlier runs of the same commit

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/checkpoint.js` (additive-key comment at `:18-24`, validator table near `:62`)
- Modify: `plugin/bin/lib/engine/merge.js:121-130` (`ciStep`)
- Modify (new tests appended; Step 2 runs this file): `tests/bin-lib/engine/merge.test.js`, using its own `opened`, `ciRun`, `go`
- Modify (the `ciSeen` validator cases appended, run in Step 4): `tests/bin-lib/engine/checkpoint.test.js`

**Interfaces:**
- Produces: checkpoint key `ciSeen`: `null | { commit: string, runs: number[] }`; `ciStep` reads `cp.ciSeen`. A checkpoint without the key reads as `null`.

- [ ] **Step 1: Write the failing tests**
  - `checkpoint.test.js`: `ciSeen` accepts `null` and `{ commit: 'a'.repeat(40), runs: [11, 12] }`; rejects `{ commit: 5, runs: [] }`, `{ commit: 'a'.repeat(40), runs: ['x'] }` and a bare string.
  - `tests/bin-lib/engine/merge.test.js`, `AC17.1 AC17.2 AC17.3 AC17.4`: in `opened(t)` with `ciRun(w, { conclusion: 'failure' })` present for the checkpoint's commit, write `ciSeen: { commit: cp.commit, runs: [that run's id] }` with `checkpoint.writeCheckpoint(w.itemDir, checkpoint.bump(w.cp(), { ciSeen }), w.ctx().now)`: `go(w)` ends `{ end: 'waiting', reason: 'ci' }`, no `sent-back`, no hold. Add a second run with a higher id that `ciSeen` does not name, green: `go(w)` goes on to `facts`. With that second run red and `roundTrips` 2: held `third-trip-back`. With `ciSeen.commit` a different sha, the first (red) run is read as before and takes the `ci-red` trip.

- [ ] **Step 2: Run to verify they fail**

Run: `node --test tests/bin-lib/engine/merge.test.js`
Expected: FAIL after Step 1

- [ ] **Step 3: Implement.** `checkpoint.js`: validator `ciSeen: [orNull((v) => isObject(v) && isStr(v.commit) && Array.isArray(v.runs) && v.runs.every((n) => Number.isInteger(n))), 'null or {commit, runs} with a string commit and integer run ids']`; add `ciSeen` to the comment's additive-key list. `merge.js` `ciStep`: after `runs` is read, `const seen = cp.ciSeen && cp.ciSeen.commit === cp.commit ? cp.ciSeen.runs : []` and `const fresh = runs.filter((r) => !seen.includes(r.id))`; the push-event check keeps reading all `runs`; `latest(fresh.filter((r) => r.event === 'pull_request'))` replaces the current `latest(...)` call. No time comparison.

- [ ] **Step 4: Run to verify they pass**

Run: `node --test tests/bin-lib/engine/merge.test.js tests/bin-lib/engine/checkpoint.test.js`
Expected: PASS.

- [ ] **Step 5: Discrimination.** Remove the `ciSeen.commit === cp.commit` test (the different-commit case goes red); read `runs` instead of `fresh` (AC17.1 goes red).

- [ ] **Step 6: Commit** (`Leave earlier runs of a commit unread after a run-again — #6809`).

---

### Task 4: Carrying out run-again at CI (red CI and no run)

**Role:** judgment
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/answers.js` (`carryRunAgain`'s CI branch from Task 2)
- Modify (new tests appended; Step 2 runs this file; Task 1 already updated the offer assertions at `:215` and `:1072`): `tests/bin-lib/engine/merge.test.js`
- Modify (the AC18.1 case beside `:190`; run in Step 4): `tests/bin-lib/engine/report.test.js`

**Interfaces:**
- Consumes: Task 2's `carryRunAgain`; Task 3's `ciSeen`; `pulls.runsFor(s.github, s.slug, { workflow, headSha })` with the card's workflow as `ciStep` reads it (`checkpoint.readAdmit(s.itemDir).projectCard.ci.workflow`); `state.endWaits(s, 'repo')`; `shapes.STEPS.READ`.
- Produces: the CI move `{ lastAnswer: id, held: null, question: null, updating: null, pr: null, ciOnMain: null, last: { ...shapes.STEPS.READ, try: (cp.ends || []).length + 1 } }` plus the keys named in Step 3.

- [ ] **Step 1: Write the failing tests** in `tests/bin-lib/engine/merge.test.js` (on its own `opened(t)`, `ciRun`, `comment`, `go`, `questions`, `replies`, `decisions`, `w.pulls`, `w.cp()`, `kinds`), and the AC18.1 case in `tests/bin-lib/engine/report.test.js`:
  - `AC8.1 AC8.2 AC8.3 AC8.4`: `roundTrips: 2`, `ciRun(w, { conclusion: 'failure' })`, `go` gives held `third-trip-back` with offers `['run-again','change','stop']` (Task 1 already updated the assertions at `:1072` and `:215`). `comment(w, '/answer run-again')`, `go(w)`: `w.cp().pr` is null, the old pull request is `closed`; the next `go` opens a pull request with a different number; while only the earlier red run exists for the same commit the step reports `{ end: 'waiting', reason: 'ci' }`, with no `sent-back` and no new held event.
  - `AC9.1 AC9.2`: the `no-ci-run` hold (as at `:203-214`) answered run-again: the pull request is closed, a new one opens on the next pass, `roundTrips` unchanged, `w.launches` unchanged. Reversed-premise assertion: `readWaiting(w.dir)` has no `repo:acme/widgets` key after the carry.
  - `AC13.1 AC13.2`: the remote branch moved by another hand: the old pull request is still `open`, the `could not be carried out: the branch moved` reply follows, `lastAnswer` moved, hold open.
  - `AC14.1 AC14.2 AC14.3`: main moved and the push refused (the harness's push-refusal switch, as at `run-item-update-from-main.test.js:243`): the result is `waiting` `setup` at `merge · ci`, hold and question stay, the old pull request `closed`, no reply posted; once the push is allowed the next pass carries the same answer out with one reply and one new pull request.
  - `AC15.1 AC15.2 AC15.3`: a kill after `closePullIfOpen` and before the reply (in-process, per `engine-crash-and-signal-tests`): the next pass makes no second close call, posts one reply, writes one `decided`, opens one pull request.
  - `AC16.1`: after a run-again, no `pull_request` run for the new pull request for 10 minutes (`w.tick`): held `no-ci-run` with offers `['run-again','change','stop']`.
  - `AC11.5`: a conflicting main at CI: the pull request stays `open` and no close call is made (changed at review), one refusal reply, the hold open with the same question.
  - `AC9.3`: a kill between `endWaits` and the move at a `no-ci-run` hold (faked in-process per `engine-crash-and-signal-tests`, then a second pass): the second pass carries the answer out once, one reply, one `decided`, and no open `repo` wait.
  - `AC18.1` in `tests/bin-lib/engine/report.test.js`, beside `:190`: a `held` event followed by a `decided` event with `decision: 'run-again'` is not counted as held now (`report.js:76-78` needs no change).

- [ ] **Step 2: Run to verify they fail**

Run: `node --test tests/bin-lib/engine/merge.test.js`
Expected: FAIL after Step 1

- [ ] **Step 3: Implement the CI branch.** On `current`: read `pulls.runsFor` for `cp.commit` with the card's workflow (as `merge.js:121-122`) and set `ciSeen = { commit: cp.commit, runs: runs.map((r) => r.id) }`; on `merged`: `ciSeen = null` plus `commit`, `base`, `pushed: true`. This read comes before `replied()`, so a failing read leaves the answer unreplied. Then `replied()`, then one `state.mv` with the CI move and those keys and `decidedEvent(where, 'run-again')`; when `cp.question.kind === 'no-ci-run'`, `state.endWaits(s, 'repo')` is called before `replied()` and the move (so a kill after it re-runs the carry through `interruptedCarry`); say `answer carried out: run-again; CI runs again on {branch}` (short commit when merged) through `s.scrub`; return `null`. The next pass is Merge's `open`, which opens a new pull request.

- [ ] **Step 4: Run to verify they pass**

Run: `node --test tests/bin-lib/engine/merge.test.js tests/bin-lib/engine/answers.test.js tests/bin-lib/engine/report.test.js`
Expected: PASS.

- [ ] **Step 5: Discrimination.** Drop `ciSeen` from the `current` move (AC8.4 and AC17.1 go red); drop the `endWaits` call (the AC9 wait assertion goes red); remove `beforeMerge` (AC13.1 goes red only if it asserts the pull request is still open on a moved branch, which it does).

- [ ] **Step 6: Commit** (`Carry out run-again at CI — #6809`).

---

### Task 5: The shapes doc and the final run

**Role:** integration

**Files:**
- Modify: `docs/engine-files.md:131` region
- Test: `tests/bin-lib/engine/engine-files-doc.test.js`
- Waived `tests/bin-lib/engine/call-permissions.test.js`: only run in Step 3, to prove no new GitHub call name is needed.

**Interfaces:** Consumes the key and decision names from Tasks 1-4.

- [ ] **Step 1:** Run `node --test tests/bin-lib/engine/engine-files-doc.test.js` and read what it pins, so the doc edit satisfies it. Expected: PASS before the edit.

- [ ] **Step 2: Edit the doc.** In the checkpoint paragraph: `question.offers` may contain `run-again`; the additive key `ciSeen` (`null` or `{commit, runs}`: the card workflow's run ids of `commit` that existed when a run-again at CI found the branch up to date, which the CI step never reads; only the run-again move at CI writes it). Name the `decided` decision `run-again` and what it means (the hold cleared and the step set to run again, not that it ran or passed). Name the run-again update as the third place main is brought in, beside the red-base update and the `merge` answer. Grep the doc for the old two-places wording and for descriptive phrases of the old behaviour (`brought in`, `red-base update`, `the merge answer`); update each hit or record it as no-change.

- [ ] **Step 3: Run criterion 20 (AC20.1: its command passes and the grep prints at least one line; AC20.2: the grep control)**

Run: `node --test tests/bin-lib/engine/answers.test.js tests/bin-lib/engine/holds.test.js tests/bin-lib/engine/merge.test.js tests/bin-lib/engine/run-item-update-from-main.test.js tests/bin-lib/engine/engine-files-doc.test.js`
Expected: PASS. These are the files that now hold every run-again case.

Run: `grep -F "run-again" docs/engine-files.md`
Expected: at least one line (control, recorded once before the edit: the same grep prints nothing).

Run: `node --test tests/bin-lib/engine/report.test.js tests/bin-lib/engine/checkpoint.test.js tests/bin-lib/engine/call-permissions.test.js`
Expected: PASS (the files criterion 20 leaves out, which the plan also edits or must keep green).

- [ ] **Step 4:** Do not run the whole suite locally; push and read the PR's CI for the full verdict.

- [ ] **Step 5: Commit** (`Document the run-again answer in the engine files — #6809`).

---

## Spec coverage

| Spec item | Task |
|---|---|
| Deliverable 1 (`WORDS` row) | 1 |
| Deliverable 2 (`offersFor`, `cause`) | 1 |
| Deliverable 3 (rule, run-again line) | 1 |
| Deliverable 4 (Test carry) | 2 |
| Deliverable 5 (CI carry) | 4 |
| Deliverable 6 (`ciSeen`) | 3, 4 |
| Deliverable 7 (doc) | 5 |
| AC1-AC4 | 1 |
| AC5-AC7, AC10-AC12, AC19 | 2 |
| AC8, AC9, AC13-AC16, AC18 | 4 |
| AC17 | 3 |
| AC20 | 5 |

Waived `plugin/bin/lib/engine/report.js`: the build only reads it to confirm any `decided` clears `heldNow` (`report.js:76-78`); Task 4's AC18.1 is the proof and nothing there changes.
Waived `plugin/bin/lib/engine/step-start.js`, `plugin/bin/lib/engine/item-state.js`, `plugin/bin/lib/engine/pulls.js`, `plugin/bin/lib/engine/shapes.js`: read-only reuse (`bringUpToDate`; `closePullIfOpen`, `endWaits`, `waitSetup`; `runsFor`, `findOpenPull`; `HELD_REASONS`, `STEPS`) named by Tasks 2 and 4.

## Non-Goals kept out

The deputy, the hub card, the half-minute read while a worker runs (a later part adds `run-again` to what that read carries), the engine's list of what it knows, run again on any other hold, and GitHub's own re-run call.
