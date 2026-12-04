# Engine answers: the newest /answer wins — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** When several usable `/answer` comments wait on one engine question in the same read, carry out the newest and reply to each older one that a later answer replaced it.

**Architecture:** Today `carry` (`plugin/bin/lib/engine/answers.js`) and the Accept station's `waitingPass` (`plugin/bin/lib/engine/accept.js`) act on the first `answer`-kind comment of the read and reply "already answered" to every later `/answer`. Both change to a two-step shape. First, a scan posts the non-answer replies (not-admin, edited, unusable) exactly as today and collects every `answer`-kind comment. Second, the last collected answer is carried out, and the earlier ones get the new `REPLY.superseded`. Those replies are posted by the carried word's own `replied()` path, so the crash ordering "reply before move, marker-deduplicated" is unchanged.

**Tech Stack:** Node 18+, `node --test`, the engine's fake world (`tests/bin-lib/engine/engine-world.js`).

**Spec:** `.claude-tweaks/pipelines/2026-12-04T155231-spec-6573/work/6573-spec.md`

**Scope keywords:** REPLY.already, first answer wins, later answers of the read

## Global Constraints

- The new reply text is exactly: `A later /answer to this question replaced this one; this /answer was not carried out.` It is the key `superseded` in the frozen `REPLY` table in `answers.js`.
- `REPLY.already` and `lateAnswers` stay unchanged. An `/answer` arriving after the question was answered on an earlier pass still gets `This question was already answered; this /answer was not carried out.`
- Never edit `plugin/bin/lib/engine/test-step.js` or `plugin/bin/lib/engine/run-item.js`: a sibling run (#6572) is building there.
- The archived #6386 spec and `docs/superpowers/plans/2026-12-01-merge-station-6386.md` are historical and stay as written.
- Governing skill `engine-crash-and-signal-tests` (`.claude/skills/engine-crash-and-signal-tests/SKILL.md`), quoted verbatim:
  - "A post, a push or a close on GitHub is not part of a move, so a kill between the write and the move that records it repeats the write or loses it. #6386's Merge station closes each such window one of two ways, and a new write picks one:"
  - "**Read the remote state back.** `holds.ask` and `fileFinding` look for their marker line among the engine's own comments or issues before they post, and a repeat of a Merge trip reads the pull request's state rather than closing or opening it again."
  - "Each such call is a crash point in the enumeration above: stop after it and before its move, and assert one comment, one push and one closed or opened pull request."
  The superseded replies are new posts before a move. They use the existing `replier` (marker `c{id}`, read back before posting), so a repeat after a kill posts nothing twice. AC5's test is the crash-point pin for them.
- Governing skill `engine-output-path-scrubbing`: the new reply holds no path. It goes through `replier`, which already scrubs (`s.scrub(text)`), so there is nothing to add.
- Governing skill `engine-github-call-naming`: no new GitHub call is added. Replies use the existing `pulls.postComment` through `replier`, so there is nothing to add.
- Scope and edit discipline: "Commit tests only where the task asks for them or the repo already keeps tests for this kind of change, sized like the neighboring test files; scratch checks stay scratch. Touch only what the task requires — a pre-existing bug you notice is a follow-up to report, not a fix to fold in, unless the task cannot work without it. Don't reformat or "improve" adjacent code; edit in place rather than rewrite when the result is the same."

## Review Focus

1. A newer `/answer` that is unusable (wrong word, edited, not admin) never displaces an older usable one. The newest *usable* answer wins (AC4's test).
2. The newest answer is a merge that cannot be carried out (the branch moved, not by the engine). Older answers must still get a reply, because `lastAnswer` moves past them (AC6's test).
3. A kill after the replies and before the move: the rerun carries out the same newest answer and posts no reply twice (AC5's test).
4. Take-out at Accept that asks again (`askAgain`): the other answers of the read still get exactly one reply each (Task 2 Step 1's take-out case).
5. Exactly one usable answer in the read: behaviour is byte-identical to today (AC8: the existing single-answer tests stay green).

---

### Task 1: `carry` carries out the newest answer of a read

**Role:** judgment
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/answers.js`: `REPLY` (add `superseded`), `carry`, `carryMerge`'s refusal path (the `refuse` callback the caller passes), and the comments at the old lines 269, 349 and 355 that describe first-wins
- Test: `tests/bin-lib/engine/answers.test.js`: replace `first valid answer wins; a later one draws one already-answered reply`, and add the AC2–AC5 tests
- Test: `tests/bin-lib/engine/merge.test.js`: add the AC1 and AC6 tests beside `a change answer to a third-trip-back hold…` and `a push by anyone else onto the held branch…`. Rewrite `a merge answer that cannot be carried out leaves a later answer of the same read to be read` (its premise, that an older merge is tried first, no longer holds) as `AC2.4: a merge then a stop in one read: the stop is carried out, the merge superseded, nothing merged`, asserting `replies(w)` equals `['Carried out: /answer stop.', SUPERSEDED]`, `decisions(w)` equals `[['stop', 'maintainer']]`, and `merges(w).length === 0`

**Interfaces:**
- Produces: `REPLY.superseded` (string, the exact text in Global Constraints), exported through the existing `REPLY` export. Task 2 uses it.

- [ ] **Step 1: Write the failing tests.** Each test name starts with its AC clause ids. `SUPERSEDED` is a new test constant holding the exact text.
  - `merge.test.js` `AC1.1 AC1.2 AC1.3 AC1.4: a change then a stop on a third-trip-back hold: the stop is carried out, the change superseded`. Reach the hold as the existing third-trip-back test does (`opened`, `roundTrips: 2`, a failing `ciRun`). Then `comment(w, '/answer change fix it')` and `comment(w, '/answer stop')`, and one `go(w)`. Assert `[r.end, r.reason]` equals `['stopped', 'stop']`, `decisions(w)` equals `[['stop', 'maintainer']]`, `kinds(w, 'sent-back')` equals `[]`, and `replies(w)` equals `['Carried out: /answer stop.', SUPERSEDED]`. Assert the carried reply's full body includes the stop comment's marker `c{stopId} -->` and the superseded reply's includes `c{changeId} -->`. A second `go(w)` adds no reply and no `decided` event.
  - `answers.test.js` `AC2.1 AC2.2 AC2.3: a merge, a plain comment and a stop in one read: the stop wins`. Use `held(t)`, then `/answer merge`, `great` and `/answer stop`. Assert `r.end === 'stopped'`, `replies(w)` equals `['Carried out: /answer stop.', SUPERSEDED]` (none for `great`), and `merges(w) === 0`.
  - `answers.test.js` `AC3.1: an unusable later answer keeps its own reply, not already-answered`. Use `held(t)`, then `/answer stop` and `/answer frobnicate`. Assert `r.end === 'stopped'` and that `replies(w)` equals `['That answer cannot be used: the word after /answer is not an answer word. This question takes: /answer merge, /answer change <note>, /answer stop.', 'Carried out: /answer stop.']`. The unusable reply is posted during the scan, before the carried one.
  - `answers.test.js` `AC4.1: an edited newer answer does not displace an older usable one`. Use `held(t)`, then `/answer change fix it` and `/answer stop` with the stop comment's `updatedAt` set later, as in the existing edited-comment test. Assert `decisions` (the `decided` events' `decision`) equals `['change']`, and that the replies include `Carried out: /answer change.` and the edited reply, with no superseded reply.
  - `answers.test.js` `AC5.1 AC5.2 AC5.3: a kill between the replies and the move of a two-answer read`. Use `held(t)`, then `/answer merge` and `/answer stop`. Copy the existing `a kill between the reply and the move` subtest's `now` throw, triggered once `replies(w).length === 2` with no `decided` event. After the kill, assert `[kinds(w,'decided').length, replies(w).length]` equals `[0, 2]`. Rerun: `r.end === 'stopped'`, `[kinds(w,'decided').length, replies(w).length, merges(w)]` equals `[1, 2, 0]`.
  - `merge.test.js` `AC6.1 AC6.2 AC6.3: a change then a refused merge: the merge gets its not-carried reply, the change is superseded, the hold stays open`. Use `heldGuarded(t)`, `foreignPush(w, w.cp().branch)`, `trunkCommit(w)`, then `/answer change fix it` and `/answer merge`, and one `go(w)`. Assert `[r.end, r.reason]` equals `['held', 'guarded-file']`. Assert `replies(w)` contains the existing `NOT_CARRIED` text (on the merge's marker) and `SUPERSEDED` (on the change's marker), exactly two replies. Assert `decisions(w)` equals `[]`, `w.pulls.get(PR).state === 'open'`, the push count is unchanged, and `w.cp().lastAnswer` equals the merge comment's id. A second `go(w)` adds no reply.
  - Replace `first valid answer wins; a later one draws one already-answered reply` in `answers.test.js` with `newest valid answer wins; an older one draws one superseded reply`. Use `/answer stop` then `/answer merge` (in that order). Assert `r.end === 'merged'`, `replies(w)` equals `['Carried out: /answer merge.', SUPERSEDED]`, and one `decided` merge. A second `go(w)` adds nothing.

- [ ] **Step 2: Run the tests to verify they fail.**
  Run: `node --test tests/bin-lib/engine/answers.test.js tests/bin-lib/engine/merge.test.js`
  Expected: FAIL. The new tests fail, because the first answer of the read is carried out and the others get `REPLY.already`. Every other test passes.

- [ ] **Step 3: Implement in `answers.js`.**
  - Add `superseded` to `REPLY`.
  - Restructure `carry`'s loop. Scan the whole `batch` with `readComment`. Post the not-admin, edited and unusable replies as today, and collect `{ c, parsed }` for each `answer`. With none collected, keep today's tail: `lastAnswer` moves to the last comment read, then `heldOut()`. Otherwise take the last collected answer as the one carried out, with `older` the rest. Its `replied()` posts `REPLY.carried(parsed.word)` on it, then `REPLY.superseded` on each of `older`. Its `refuse(text)` posts `text` on it, then `REPLY.superseded` on each of `older`. `id` stays `batch[batch.length - 1].id`. `await state.stopped(s.signal)` stays immediately before dispatching to `stopItem`, `carryChange` or `carryMerge`, after every scan reply.
  - Rewrite the three comments that say the first answer wins, or that a later stop or change is read after a refused merge, so they state the newest-wins rule.

- [ ] **Step 4: Run the tests to verify they pass.**
  Run: `node --test tests/bin-lib/engine/answers.test.js tests/bin-lib/engine/merge.test.js tests/bin-lib/engine/holds.test.js tests/bin-lib/engine/pause.test.js tests/bin-lib/engine/status.test.js tests/bin-lib/engine/loop.test.js`
  Expected: PASS, 0 failures. A failure in an existing multi-answer test is a test that pinned first-wins. Rewrite its assertions to the newest-wins outcome and name it in the task report.

- [ ] **Step 5: Commit.**
  ```bash
  git add plugin/bin/lib/engine/answers.js tests/bin-lib/engine/answers.test.js tests/bin-lib/engine/merge.test.js
  git commit -m "Carry out the newest /answer of a read — older answers get a superseded reply (#6573)"
  ```

### Task 2: the Accept question follows the same rule; the journey doc describes it

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/accept.js`: `waitingPass` (the loop, `later` becomes `others`) and its header comment (the old line 340) and inline comments (the old lines 360, 368)
- Modify: `plugin/bin/lib/engine/take-out.js`: the `later` option of `askAgain` and `cutRevert` is renamed `others`, and the comment at the old lines 99–100 is rewritten so the other answers of the read are each told a later answer replaced them. `cutRevert` also calls `others()` on its clean-revert path, after the `stopped` check and before `put(s, { takeOut: { step: 'pushing', … } })`. Otherwise `openRevert`'s later `mv` moves `lastAnswer` to the take-out answer and the older answers never get a reply (plan review finding 1). The reply is marker-deduplicated, so a repeat after a kill posts nothing twice.
- Modify: `docs/journeys/merge-an-item-and-answer-its-question-6386.md`, line 59
- Test: `tests/bin-lib/engine/accept.test.js`: replace `a later /answer of the same read gets the already-answered reply; the first answer wins`, and add the AC7 test

**Interfaces:**
- Consumes: `REPLY.superseded` from Task 1 (`require('./answers')`, already imported as `REPLY` in `accept.js`).

- [ ] **Step 1: Write the failing tests** in `accept.test.js`.
  - Replace the first-answer-wins test with `AC7.1 AC7.2: an accept then a change of one read: the change is carried out, the accept superseded`. Reach the question with `askedChange(t)` as `AC2.1: change claims the item…` does, then `answer(w, '/answer accept')` and `answer(w, '/answer change handle the empty list too')`, and `runOn(w)`. Assert `.end === 'at-build'` and decideds `[['accept','ask','change','maintainer']]`. Assert the replies' first lines equal `['Carried out: /answer change.', SUPERSEDED]`, with the superseded reply's body including `c{acceptId} -->`. Assert `accept:approved` is not among `w.issues.get(7).labels`.
  - `the newest answer of a read wins at Accept: a take-out then an accept accepts, the take-out superseded`. Use `asked(t)`, then `/answer take-out not this` and `/answer accept`. Assert `(await run(w)).end === 'accepted'` and that the two replies are `Accepted. #7 is done.…` (accept's marker) and `SUPERSEDED` (the take-out's marker).
  - `an accept then a take-out whose revert is clean: the accept is superseded once the revert is cut`. Reach a clean take-out the way the existing clean take-out tests in `accept.test.js` do, with `/answer accept` posted before `/answer take-out <note>`. After the pass that cuts and pushes the revert, assert the accept comment has exactly one engine reply, `SUPERSEDED`. After the take-out's later passes (the revert pull request opened), assert there is still exactly one reply on the accept and that `lastAnswer` is the take-out's id.
  - `a change refused at Accept (no auto:build grant) still tells the older accept it was replaced`. Use `asked(t)` on an issue without `auto:build`, as the existing no-grant change test does, then `/answer accept` and `/answer change handle it`. Assert the change gets the `This /answer could not be carried out: the issue has no auto:build grant…` reply, the accept gets `SUPERSEDED`, the question stays (`w.cp().question` is not null), and there is no `decided` event.

- [ ] **Step 2: Run the tests to verify they fail.**
  Run: `node --test tests/bin-lib/engine/accept.test.js`
  Expected: FAIL on the four new tests (the first answer is carried out, or an older answer gets no reply). Every other test passes.

- [ ] **Step 3: Implement.**
  - In `waitingPass`, apply the same two-step shape as Task 1's `carry`: scan, post the non-answer replies as today (including `REPLY_ACCEPT.noteTooLong`), and collect the answers. Carry out the last one. `others` posts `REPLY.superseded` on each earlier collected answer. Pass it to `cutRevert` as `others`, call it from `replied()` after the carried reply, and call it from `refuse(text)` after posting `text` on the carried answer, so `carryChange`'s three refusal branches (no grant, claimed by another run, reopen failed) also reply to the older answers (plan review finding 2). With none collected, keep today's tail (`lastAnswer`, then the label verdict, then the `accept:pending` put-back).
  - In `take-out.js`, rename `later` to `others` and update its comment.
  - Journey doc line 59: keep the non-admin sentence. Replace the second sentence with: two answers waiting in one read carry out the newer and tell the older `A later /answer to this question replaced this one; this /answer was not carried out.`; an answer after the question was answered draws `This question was already answered; this /answer was not carried out.`

- [ ] **Step 4: Run the tests to verify they pass.**
  Run: `node --test tests/bin-lib/engine/accept.test.js tests/bin-lib/engine/accept-keep-streams.test.js tests/bin-lib/engine/answers.test.js tests/bin-lib/engine/merge.test.js`
  Expected: PASS, 0 failures.
  Run: `git grep -n "first one won\|the first answer wins\|first valid answer wins" -- plugin/ docs/journeys/` (AC10.1)
  Expected: no output, exit 1.

- [ ] **Step 5: Commit.**
  ```bash
  git add plugin/bin/lib/engine/accept.js plugin/bin/lib/engine/take-out.js docs/journeys/merge-an-item-and-answer-its-question-6386.md tests/bin-lib/engine/accept.test.js
  git commit -m "Carry out the newest /answer at Accept too, and describe the rule in the journey (#6573)"
  ```

## AC coverage

Waived AC8.1: no new test. The existing single-answer tests in `answers.test.js`, `accept.test.js` and `merge.test.js` are the proof, run unchanged in Task 1 Step 4 and Task 2 Step 4.
Waived AC9.1: no new test. `lateAnswers` is not edited, and Task 1 Step 3 touches only `carry`, `carryMerge`'s caller callbacks and `REPLY`.
Waived AC9.2: no new test. The existing `an /answer after the question was answered draws one already-answered reply on a later pass` and `a late /answer accept or take-out on a hold question that was answered is told it was answered` tests assert it, and they run unchanged in Task 1 Step 4.

- AC10.1: Task 2 Step 4's `git grep`.
