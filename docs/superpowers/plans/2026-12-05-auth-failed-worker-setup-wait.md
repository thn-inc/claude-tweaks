# A worker that cannot log in makes the engine wait — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Build or Review worker that dies because its account cannot authenticate becomes a `setup` wait on that account (no try used), the loop admits no new item while that wait stands, and the wait clears itself when a later worker authenticates.

**Architecture:** The launcher (`worker.js`) recognises the measured auth-death stream and adds `authFailed` to its result; `runBuild`/`runReview` pass it through; `judge-try.js`'s `launchEnd` (shared with the replay harness) turns it into a fault, so `run-item.js`'s existing no-try fault path writes the setup wait, marked in `waiting.json` with a `login` record key (not a new event cause — the event vocabulary leaves the machine). The loop's picker reads that marker and admits nothing while it is open; `engine status` says so.

**Tech Stack:** Node 18+, `node --test`, no dependencies.

**Spec:** `.claude-tweaks/pipelines/2026-12-05T131143-spec-6668/work/6668-spec.md` (record #6668)

Scope keywords: authFailed, authentication_failed, loginWaitOf

## Global Constraints

- The measured auth-death shape (2026-12-05, `build-4411-1.out.jsonl`): an `assistant` line with top-level `"error":"authentication_failed"` and `"is_api_error_message":true`, `message.content[0].text` = `Failed to authenticate: OAuth session expired and could not be refreshed`, `message.model` = `<synthetic>`, all usage 0; then a `result` line with `"subtype":"success"`, `"is_error":true`, `"terminal_reason":"api_error"`, `"num_turns":1`, `"result"` = the same text; the process exits non-zero, no signal; the tally counts 0 turns.
- An auth death is: the launcher's natural end is `died` (not a signal), the stream carried an `assistant` line with `error === 'authentication_failed'`, and the tally counted 0 main-thread turns. Anything else keeps today's behaviour (Deliverable 4): a crash, a signal, a non-auth API error, or an auth error after turns ran (the working copy may hold that try's edits, so it stays a used try). Settled at planning (spec `## Planning Decisions`): an API error before any turn with no `authentication_failed` line is a used try, not a login wait.
- The launcher's outcome vocabulary (`ended | died | ceiling | interrupted`, reasons) is unchanged; `authFailed` is an extra field present only on an auth death (no widened shape on any other end).
- No new `waiting` event `cause`: `shapes.js`'s `WAIT_CAUSES` stays `['credential']`. The marker is the `record` key `login` (the account name) beside the event in `waiting.json`.
- Every new line of text that can hold worker output goes through `waitFor` (which scrubs for the event and `sayScrub`s for the terminal); the error line is collapsed to 200 characters first (`collapse` from `files.js`).
- Retry cadence (settled at planning, then at final review; spec `## Planning Decisions`): an item whose turn ended in a login wait is tried again on the next loop cycle first, then backs off (cooldown = min(POLL_MS * 2 ** n, COOLDOWN_MS), n the key's login results in a row before this one, kept in its own `loginRetries` map) while the login still fails, with no strike, picked or not — every-cycle relaunches had no bound on events and files; the wait clears on the pick that authenticates (Deliverable 3).
- The admission gate only counts a login wait whose repository the loop may resume this cycle (`mayTake(repo)`): a waiting item the loop cannot hand a turn (its repository skipped for a missing or refused token, or refused by the repository gate) could never clear its wait, and must not stop admission machine-wide forever.
- Repo test rules: commit tests beside their neighbours; quote real `node --test` output; `npm test` must pass (AC5).

## Review Focus

1. **A non-auth API error before any turn** (an overloaded or rate-limited result, `is_error` with `terminal_reason: api_error`, no `authentication_failed` line) — must stay a used try, never a setup wait that blocks the whole loop. Pinned in Task 1.
2. **An auth error after turns ran** (a token that expires mid-try) — stays a used try. Pinned in Task 1.
3. **A different setup fault at the same item scope while the login wait is open** (the next run's material limits, a picker fault) — must not keep the stale `login` marker and its old text blocking admission. Pinned in Task 2.
4. **An engine restart while the login wait is open** — admission stays blocked on the new process (the gate reads `waiting.json`, never memory). Pinned in Task 3.
5. **The item ends while the login wait is open** (stopped, merged, taken out) — `end.js`'s `endWaits` ends `setup:{repo}#{n}`, so admission resumes. Pinned in Task 3 (no open marker → admitting).
6. **The waiting item's repository is skipped this cycle** (no usable token, a refused token, the repository gate's refusal) — its login wait does not block admission elsewhere. Pinned in Task 3.
7. **The engine is stopped while the login wait would be written** — `waitSetup` returns `interrupted`; the result carries no `login`, so no login retry rule applies to a stopped run. Pinned in Task 2.

---

### Task 1: The launcher recognises an auth death

**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/worker.js` (header comment's outcome table; `streamReader`; `naturalEnd`; the `launchWorker` return)
- Modify: `plugin/bin/lib/engine/build.js` (`runBuild`'s return), `plugin/bin/lib/engine/review.js` (`runReview`'s return)
- Modify: `tests/bin-lib/engine/engine-world.js` (`w.launch` returns `authFailed` when the queue entry has one)
- Test: `tests/bin-lib/engine/worker.test.js`

**Interfaces:**
- Produces: the launch result `{ outcome: 'died', reason: 'exit', detail, block, tallyFile, outputFile, authFailed: string }` on an auth death, where `authFailed` is the assistant line's first text content collapsed to 200 characters; the key is absent otherwise. `runBuild` and `runReview` results carry `authFailed` the same way (present only when the launch had it). The engine-world fake: a queue entry `{ outcome: 'died', reason: 'exit', authFailed: '<line>' }` returns that field.

- [ ] **Step 1: Write the failing tests** in `worker.test.js`, beside "a died worker says how", using `launched()`, `r.say`, `r.exit`:
  - `an auth-failed stream is a died worker with authFailed naming the error line` — say the measured `assistant` line (top-level `error: 'authentication_failed'`, `is_api_error_message: true`, `message: { model: '<synthetic>', role: 'assistant', usage: {all 0}, content: [{ type: 'text', text: 'Failed to authenticate: OAuth session expired and could not be refreshed' }] }`) and the measured `result` line (`subtype: 'success'`, `is_error: true`, `terminal_reason: 'api_error'`, `num_turns: 1`, `result`: the same text); `r.exit(1)`. Assert `done.outcome === 'died'`, `done.reason === 'exit'`, `done.authFailed === 'Failed to authenticate: OAuth session expired and could not be refreshed'`.
  - `a non-auth API error before any turn is a died worker with no authFailed` — result `is_error: true`, `terminal_reason: 'api_error'`, `result: 'Overloaded'`, no assistant error line, exit 1 → `'authFailed' in done === false`.
  - `an auth error after a turn ran keeps no authFailed` — one real assistant turn with `stop_reason: 'tool_use'` and non-zero usage (so the tally counts it), then the auth line and result, exit 1 → no `authFailed`.
  - `an auth-failed stream ended by a signal keeps no authFailed` — the auth lines, then the child exits by `SIGTERM` (the rig's signal exit) → no `authFailed`.
- [ ] **Step 2: Run** `node --test tests/bin-lib/engine/worker.test.js` — Expected: the first test FAILS (`authFailed` undefined), the other three pass.
- [ ] **Step 3: Implement.** `streamReader` keeps `authLine` (first `assistant` object with `error === 'authentication_failed'`: its first `content` text, else `'authentication_failed'`) and the last observed `turn.turns` (0 when none), returned from `end()` beside `result` and `faults`. `naturalEnd(run, result, stderr, { authLine, turns })` adds `authFailed: collapse(authLine, 200)` to its `died` end only when `authLine !== null`, `turns === 0` and `!exitSignal`. `launchWorker`'s return spreads `authFailed` only when the end has it; a `run.cause` end (silence, stop, launch error) never has it. Extend the header's outcome table with one line for `authFailed`. `runBuild` and `runReview` add `...(launch.authFailed ? { authFailed: launch.authFailed } : {})` to their returns. In engine-world's `w.launch`, return `...(b.authFailed ? { authFailed: b.authFailed } : {})`.
- [ ] **Step 4: Run** `node --test tests/bin-lib/engine/worker.test.js` — Expected: all pass.
- [ ] **Step 5: Commit** `worker.js`, `build.js`, `review.js`, `engine-world.js`, `worker.test.js`: `Recognise a worker that cannot log in — the launcher names the auth error (#6668)`.

### Task 2: An auth death is a setup wait on the account, no try used

**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/judge-try.js` (`launchEnd`)
- Modify: `plugin/bin/lib/engine/run-item.js` (`afterWorker`'s fault branch)
- Modify: `plugin/bin/lib/engine/item-state.js` (`waitFor`: an open login wait is ended before any other wait of its scope is written)
- Test: `tests/bin-lib/engine/run-item.test.js`, `tests/engine-replay-score/score-item.test.js`

**Interfaces:**
- Consumes: Task 1's `r.authFailed` on a Build or Review result.
- Produces: `launchEnd(r)` → `{ fault: \`the worker could not log in: ${r.authFailed}\`, login: r.authFailed }` when `r.outcome === 'died' && r.authFailed`, checked after `setupFault`/`refused` and before `launch-error`. `afterWorker`, when `end.login !== undefined`: `acct = account || s.account`; `waitSetup(s, \`the worker could not log in on account ${acct}: ${end.login}\`, where, { ...(account ? { account } : {}), record: { login: acct }, replace: true })`, and the returned result gains `login: acct` only when its `end === 'waiting'` (a stop during `waitSetup` returns `interrupted` with no wait written, and carries no `login`). The `waiting.json` record of scope `setup:{repo}#{n}` then holds `login: '<account>'`. Exported from `item-state.js`: nothing new.

- [ ] **Step 1: Write the failing tests** in `run-item.test.js`, beside the launch-error fault test:
  - `AC1: a worker that cannot log in is a setup wait on its account: no try used, the item stays at its checkpoint` — queue `{ outcome: 'died', reason: 'exit', card: null, authFailed: 'Failed to authenticate: OAuth session expired and could not be refreshed' }`. Assert `[r.end, r.reason]` = `['waiting', 'setup']`, `r.login` = the engine's account, `seq(w).slice(-3)` = `['started:build.implement#1', 'interrupted:build.implement#1:exit', 'waiting:build.implement:setup']`, `w.cp().ends` deep-equals `[]`, the waiting event's text includes the account name and `Failed to authenticate`, and `waiting.json`'s `setup:` record has `login` equal to the account.
  - `AC1 with a picked account: the wait names the picked account` — run with a picker answering `{ account: 'second', configDir }` (as the #6556 tests do); assert the waiting event's `account === 'second'` and the record's `login === 'second'`.
  - `AC3: once the worker authenticates, Build resumes at try 1 of 2 with no answer, and the login wait ends` — after the AC1 run, queue `edit()`; run again; assert the new `started` event has `try: 1`, the run reaches `reviewed`, no `held` event, and `waiting.json` has no `setup:` scope.
  - `AC4: a worker that dies by a signal is still a used try` — queue `{ outcome: 'died', reason: 'exit', card: null, detail: 'signal SIGKILL: no result' }` (no `authFailed`); assert `w.cp().ends.length === 1` and no `waiting` event.
  - `a reviewer that cannot log in is a setup wait at review, no review try used` — reviewQueue `{ outcome: 'died', reason: 'exit', authFailed: '...' }` after a passing Build; assert `['waiting','setup']`, the review ends unchanged (empty), and the wait's step is Review's read.
  - `Review Focus 7: a stop while the login wait would be written leaves no login on the result` — run with a signal that is aborted when the auth-death worker returns (as the existing stop-during-fault tests do); assert `r.end === 'interrupted'`, `'login' in r === false`, and no `setup:` scope in `waiting.json`.
  - `Review Focus 3: a different setup fault after a login wait replaces it, so no stale login marker stays` — after the AC1 run, make the next run fault at the same step another way (a picker that answers a fault, or `deps.launchWorker` throwing); assert the open `setup:` record has no `login` key and its text is the new fault's.
  - In `score-item.test.js`, a test outside the `PARITY` loop: `parity: an auth death is a launch fault to the engine and the harness alike` — the engine world's queue `{ outcome: 'died', reason: 'exit', authFailed: 'Failed to authenticate: x' }`, the harness's `endsLauncher` build end the same; with `recordJudging()` assert both `seen` lists start with the same launch-fault entry, the engine run ends `waiting`/`setup`, and the harness line has a `notRun` that includes `could not log in`.
- [ ] **Step 2: Run** `node --test tests/bin-lib/engine/run-item.test.js tests/engine-replay-score/score-item.test.js` — Expected: the AC1, AC3, review and Review Focus 3 tests and the auth parity test FAIL; AC4 passes.
- [ ] **Step 3: Implement** `launchEnd`'s branch and `afterWorker`'s login case as the Interfaces block says (the closing `interrupted` event is unchanged). In `waitFor`, before `startWait`: read the open record of the scope; when it has a `login` key and this call's `record` has none, `endWaits(s, mine)` first. Update `judge-try.js`'s header line that lists what `launchEnd` finds.
- [ ] **Step 4: Run** the same command — Expected: all pass. Then `node --test tests/bin-lib/engine/` — Expected: no new failures.
- [ ] **Step 5: Commit** `judge-try.js`, `run-item.js`, `item-state.js`, both test files: `Make a worker that cannot log in a setup wait on its account, not a used try (#6668)`.

### Task 3: The loop admits nothing while a login wait stands, and retries it

**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/loop.js` (`loginWaitOf`, `makePicker`, `runLoop`, the header's list)
- Test: `tests/bin-lib/engine/loop.test.js`

**Interfaces:**
- Consumes: Task 2's `waiting.json` record key `login` and the run result's `login`.
- Produces: `loginWaitOf(dir, may = () => true) -> { scope, repo, account, text } | null` (the first open wait whose record has a string `login` and whose event's `repo` passes `may`; `text` is its event text), exported. `makePicker({ ..., admitting = () => true })`: `pick` returns `null` when `admitting()` is false. `ended(item, result)`: a result with `login !== undefined` is treated as `retried` is today — no cooldown set, no strike counted, any earlier cooldown and strike for the key cleared — for a picked and an unpicked item alike, so the next cycle hands the item a turn again.

- [ ] **Step 1: Write the failing tests** in `loop.test.js`, beside the makePicker cases:
  - `AC2: while a login wait is open the picker admits no new item` — `makePicker({ items: ITEMS, ..., admitting: () => false }).pick(() => true)` is `null`; with `admitting: () => true` it returns the first item.
  - `loginWaitOf reads the open login wait from waiting.json, and none after it ends` — write a wait with `events.startWait({ ..., record: { login: 'personal' } })` at scope `setup:o/r#1`; assert `loginWaitOf(dir).account === 'personal'`; `events.endWait` it; assert `null`. A setup wait with no `login` record → `null`.
  - `a turn that ended in a login wait is tried again next cycle: no cooldown, no strike` — `ended(item, { end: 'waiting', reason: 'setup', login: 'personal', taken: true })` for a picked and an unpicked (`named: false`) item; assert `cooling(key)` is false at `now` and `strikes.has(key)` is false; contrast: the same result without `login` on the unpicked item does cool it (today's setup-wait rule, unchanged).
  - `Review Focus 6: a login wait in a repository the loop may not take this cycle does not stop admission` — `loginWaitOf(dir, (repo) => repo !== 'o/r')` is `null` for a wait at `setup:o/r#1`; through `runLoop`, the waiting item's repository in the token gate's `skip` set and a ready item in another repository: that item is admitted.
  - `AC2 through the loop: a second ready item is not admitted while the first waits on its login` — with the file's existing `runLoop` harness, two candidates in one repository list (or two repositories), the first item's turn ending in a login wait (its `engineMain` stub writes the record and returns the login result); assert the second item is never handed to a turn while the wait stays open, one line naming the account is printed, and once the wait is ended the second item is picked.
  - `Review Focus 4: a new loop process admits nothing while an earlier one's login wait is open` — the wait written before `runLoop` starts; assert no item is handed out.
- [ ] **Step 2: Run** `node --test tests/bin-lib/engine/loop.test.js` — Expected: the new tests FAIL (`loginWaitOf` undefined / item handed out).
- [ ] **Step 3: Implement.** `runLoop` passes `admitting: () => loginWaitOf(dir, mayTake) === null` to `makePicker` (read at every `pick`, so a wait written mid-turn stops the next pick of the same turn), and prints `not admitting new items: a worker could not log in on account {account}; that item is tried again every cycle` once per distinct wait text (kept like `accountSaid`), through `sayScrub`. In `ended`, fold `result.login !== undefined` into the existing `retried` condition. Add a header bullet for the login gate.
- [ ] **Step 4: Run** `node --test tests/bin-lib/engine/loop.test.js` — Expected: all pass.
- [ ] **Step 5: Commit** `loop.js`, `loop.test.js`: `Admit no new item while a worker cannot log in, and retry it every cycle (#6668)`.

### Task 4: `engine status` says the loop is not admitting, and the docs say why

**Files:**
- Modify: `plugin/bin/lib/engine/status.js` (the quiet floor, after the setup lines)
- Modify: `docs/engine-files.md` (`waiting.json`'s row: the `login` record key), `docs/engine-setup.md` (the loop section: a worker that cannot log in)
- Test: `tests/bin-lib/engine/status.test.js`

**Interfaces:**
- Consumes: `loopModule.loginWaitOf(dir)` from Task 3 (status.js requires `./loop` only if that creates no cycle — otherwise move `loginWaitOf` to `loop-setup.js` and re-export it from `loop.js`; check `require` order first).

- [ ] **Step 1: Write the failing test** beside `AC1.1: an open setup wait gives its setup line`: `an open login wait says the loop admits no new item` — write the login wait; assert the output has the setup line with the wait's text and a line `not admitting new items: a worker could not log in on account personal`.
- [ ] **Step 2: Run** `node --test tests/bin-lib/engine/status.test.js` — Expected: FAIL.
- [ ] **Step 3: Implement** the floor line when `loginWaitOf(dir)` is not null; add the docs sentences (engine-files: `login` — the account a worker could not log in on, #6668; engine-setup: the item waits on its account, no try used, the loop admits no new item, `engine status` says so, and the wait ends by itself when a later worker logs in — fix the account's login, e.g. `claude` → `/login` for that account).
- [ ] **Step 4: Run** `node --test tests/bin-lib/engine/status.test.js tests/bin-lib/engine/scored-stamp.test.js` — Expected: PASS (the stamp is untouched: no brief, process or `docs/workers/` file changed).
- [ ] **Step 5: Commit** `status.js`, `status.test.js`, both docs: `Say in engine status that the loop admits nothing while a worker cannot log in (#6668)`.

### Task 5: Whole suite (AC5)

- [ ] **Step 1: Run** `npm test -- --full > {scratch}/npm-test.txt 2>&1` and read its summary. Expected: `# fail 0`. Re-run any failing file alone before concluding it is a regression (CLAUDE.md's load note).
