---
name: engine-crash-and-signal-tests
description: Use when adding or changing a move, a phase, a checkpoint or event write, or a stop check in the engine's step machine (`plugin/bin/lib/engine/`, `plugin/bin/engine.js`), a timer that must keep firing while a phase blocks the main thread, or a test that claims a killed or signalled engine resumes correctly. Covers killing at every write and process start, the two ways to fake a kill in-process and what each hides, why an abort flag stays false and main-thread timers stop through synchronous git phases, and sending a real signal to a real child with a handshake file. Keywords - engine, checkpoint, pending event, resume, SIGKILL, SIGINT, SIGHUP, crash window, kill between writes, signal.aborted, setImmediate, stopped, engine-world, engine-signal, liveness, worker_threads, Atomics.wait.
---

# Engine crash and signal tests

## Overview

The engine's promise is that a stop at any point costs at most the step it was in: one event per move, one commit, one worker, tokens counted once. A test that calls a handler, or that kills only in the middle of a worker, cannot show it. In #6384 the final review's end-to-end runs and kills at each write found what the per-task suites had not.

## Key Patterns

### Enumerate the crash points, do not choose them

A crash point is every atomic write and every process start (`git`, `gh`, the worker, the test command). For a new or changed move, number them by wrapping the injected seams (`exec`, `launchWorker`, `runTestCommand`, and the `fs` write, rename and link calls under `files.js`), run once to count, then run once per number: stop there, start a second engine over the same folder, and assert

- one `planned`, one `finished` and one commit per thing that happened once, and no event without its move;
- no second worker once a pass is on disk; before that, at most one repeat of Build;
- `restarts`, `ends` and `roundTrips` in the checkpoint, not only the run's result;
- each worker's tokens in exactly one event (`eventTokens` equals `tallyTokens` in `tests/bin-lib/engine/run-item.test.js`).

The whole enumeration is a scratch check for a review. Commit the points that were red, beside their neighbours in `run-item.test.js`.

### A move is one checkpoint write that carries its event

`checkpoint.move` writes the checkpoint with `pending`, appends the event by its key, then clears `pending`; `replayPending` completes it. A new move goes through `mv`, never a checkpoint write followed by its own event append. Every path that starts an engine replays the pending event of every item, the held and tested ones too (`e0b2307af0`).

### A GitHub write before its move names itself first, or is read back

A post, a push or a close on GitHub is not part of a move, so a kill between the write and the move that records it repeats the write or loses it. #6386's Merge station closes each such window one of two ways, and a new write picks one:

- **Write the intent first.** `hold` in `item-state.js` puts `asking` before `holds.ask` posts the question; the next pass withdraws a posted question that has no hold (`withdrawAsking`). `bringUpToDate` in `step-start.js`, the one update-from-main both the merge answer (`answers.js`) and the red-base Test call, puts `updating` (through `beforePush`) before the push, so a branch head equal to it is the engine's own push and not a hand change. `end.js` sets `ending.commented` before the closing comment, so a repeat never posts it twice; a kill between them loses the comment instead, and a failed post writes it back false.
- **Read the remote state back.** `holds.ask` and `fileFinding` look for their marker line among the engine's own comments or issues before they post, and a repeat of a Merge trip reads the pull request's state rather than closing or opening it again.

When one create is followed by another side-effecting call, write the first one's pointer to disk before making the second call, even when a marker read-back guards the create. #6395's `keep` (`deleteDriver` in `plugin/bin/lib/engine/period.js`) files the phase-1 record, writes `phase1: { record, repo }` to `period.json`, and only then calls `proposeFileChange` to open the change. A kill or a failed change after the filing then leaves a pointer that a later `another` or `stop` (`replaceKeep`) closes by number. Without it, finding the record again depends on a repository search that can come back empty, and the filed record is orphaned. Pin: `tests/bin-lib/engine/period.test.js`.

Each such call is a crash point in the enumeration above: stop after it and before its move, and assert one comment, one push and one closed or opened pull request. Pins: `tests/bin-lib/engine/merge.test.js` (the "kill between ... and its move" and "recorded as updating before the push" cases, and "a question posted by a hold whose move a kill took is withdrawn"), `tests/bin-lib/engine/end.test.js`.

When the engine picks one of several remote comments to act on and posts the reply announcing its pick before the move, a restart resumes the pick the remote shows instead of computing it again. #6573's `carry` in `plugin/bin/lib/engine/answers.js` (and Accept's `waitingPass` in `accept.js`) carries out the newest `/answer` of a read. If a kill lands after an older answer's `Carried out` reply and before its move, and a newer `/answer` arrives before the restart, a recomputed pick would carry out the newer answer while the older one's reply stays on the thread. `interruptedCarry` reads the engine's own replies back and carries out again the answer whose marker already holds a carried reply; each answer after it is told the question was answered. Only a reply saying the work was done marks the pick (`REPLY.carried`, or Accept's accepted reply). A refusal, a superseded reply or an already-answered reply never marks it, since the question is still open. Pins: `tests/bin-lib/engine/answers.test.js` ("AC5.4: a kill after the carried reply, then a newer answer before the restart ..."), `tests/bin-lib/engine/accept.test.js` ("the interrupted carry wins at Accept ...", "ruling: a kill after a refused change's reply ..."), `tests/bin-lib/engine/merge.test.js` ("ruling: a kill after a refused merge's reply ...").

The reply marker (`<!-- engine-reply {repo}#{n} {key} -->`) holds one reply per key, and the replier skips a key that already has one. So a second reply the engine owes the same comment after a kill takes its own key, or the dedup swallows it. A resumed carry that is then refused posts its refusal under `c{id}-refused` (`refusalKey` in `answers.js`), beside the `Carried out` reply under `c{id}`. Under the shared key the refusal was dropped, and the thread kept a false `Carried out`. The kill test for such a window asserts both replies, not only the first. Pins: `tests/bin-lib/engine/merge.test.js` ("ruling: an interrupted merge refused on its re-run ..."), `tests/bin-lib/engine/accept.test.js` ("ruling: an interrupted change refused on its re-run ...").

The same dedup swallows a post whose key a counter in the checkpoint numbers, once the issue outlives the checkpoint. A checkpoint does not outlive its admission, but the issue's marker comments do, so a counter that starts again at each admission repeats a key an earlier admission already posted, and the read-back finds that old comment and posts nothing. #6574's hold questions (`q{n}` in `<!-- engine-question {repo}#{n} q{ask} ... -->`) went silent this way on an item admitted again. `admitPath` in `plugin/bin/lib/engine/run-item.js` now seeds `asked` from `holds.highestAsk`, the highest number among the engine's own question, accept and withdrawn markers, and it reads the comments before its first write, so a failed read leaves the open wait as it is and claims nothing. A new marker key numbered from the checkpoint starts from what the issue already holds. Pins: `tests/bin-lib/engine/holds.test.js` (the `highestAsk` cases build each marker with its real formatter, and "ask posts once" repeats at a seeded count), `tests/bin-lib/engine/run-item.test.js`.

### A multi-step remote sequence records each step and reads the remote back at every step

#6387's take-out (`plugin/bin/lib/engine/take-out.js`) is several GitHub and git effects in a row: push the revert branch, open its pull request, wait for its CI run, merge it, take `ready` off, open the issue again, reply. Each effect is recorded on the checkpoint as a named step (`takeOut.step`) before the next starts, so a restart goes on from the step it reached. Two rules beyond the single-move case above:

- **Read the remote back at every step, not only the one that writes.** A human can act between any two passes: a revert pull request merged by hand while the take-out waits at `opened`, or after a red run's second question, must be noticed there (`pull().merged`), not only at the merge step. Each step's repeat reads its own remote state (`branchHead`, `findOpenPull`, `pull().merged`) before it writes.
- **Branch on an exec result's `code` alone.** The engine's exec result sets `error` on every non-zero exit, so a test like `r.code === 1 && !r.error` (git's "nothing to revert") is never true. Check `r.code`.

Add one kill test per step that asserts each effect happened exactly once. Pins: `tests/bin-lib/engine/accept-take-out.test.js` ("take-out resumes from each recorded step and repeats none", the "kill between the revert's ... call and its record" cases), `tests/bin-lib/engine/accept.test.js` ("T8: a take-out killed ... ends once").

### A second worker step shares the start, the close and the restart

#6385 added Review's `review·read` as a second worker step beside Build. It goes through the same two functions in `plugin/bin/lib/engine/run-item.js`: `startWorker` (the `started` move, which records the step in `worker.step`) and `afterWorker` (the closing move). `recoverRestart` takes the step to repeat from `cp.worker.step`, so a kill during the reviewer repeats Review, not Build. A new worker step uses both functions and adds its own crash points to the enumeration: a kill after its `started` move must restart that step.

A phase that acts on a passed worker after its closing move (Review's `route`) rebuilds its inputs from disk rather than carrying them. `lastReview` finds the passed reviewer's stream by `cp.starts`, which nothing bumps between the pass and the route. `findings.json` records the reviewer it merged (`pass.worker`), so a kill between the pass and the route, or partway through it, routes again with no new worker and no second merge. Each outside defect's state is written as soon as it is filed, and `fileFinding` looks for its marker before it creates an issue, so a stop between filings files none twice. Pins: `tests/bin-lib/engine/review.test.js` ("a kill after the pass was merged and before the route ended does not merge it twice", "an engine restart in the middle of Review uses no try", and the restart-between-create-and-write filing cases).

### A second caller of a step runner maps every outcome the first one does

#6705 gave Build a second caller of the Test step's install runner. The plan sent an `interrupted` install straight to `interruptedEnd`, but the runner's `interrupted` also carries `reason: 'silence'`, which the Test step's caller counts (`restarts.silences`, then `silenceFault` at 2). Copied without that, a hanging install would have ended the engine's run with no line and been retried forever (`fbb8006b1f`). A new caller maps every outcome and reason the runner can return as the existing caller does, through a helper both share (`runnerInterrupted`): a stop seen on the signal is the only `interruptedEnd`, and a runner-reported silence is counted. Pin it with a runner that answers `{ outcome: 'interrupted', reason: 'silence' }` while no signal fired.

A counter that both a try-ending source and a no-try source add to cannot drive a reset keyed to only one of them. Build's install silence adds to `restarts.silences` but writes no try end, while `silenceFault`'s Build rewind reset `ends` to `[]` as if every counted silence were an end, which wiped a used try; only the review's gap sweep found it (`2fb242ba6`). When a new move counts toward a shared restart counter, check every reset that counter triggers against what the move wrote, and pin it with a test that has a real end before the silences.

### A new state that reaches an existing move keeps what `drive` reads to recover it

`drive` in `plugin/bin/lib/engine/run-item.js` decides what a pass owes from checkpoint fields, not from the event log: `cp.question` at Build try 0 means a change whose `decided` event a kill took (`answers.finishDecided`), and `cp.lastAnswer && !cp.question` means any newer `/answer` gets the already-answered reply (`answers.lateAnswers`). A new state that reaches an old move breaks these predicates when it leaves a field null or set where the old states did not. #6810's window after an acceptance has no `question`, so a window `change` killed between the trip back and its `decided` move lost that event. `carryChange` now writes a stand-in question in the trip-back patch for the window (the next move clears it). Its window take-out left `lastAnswer` behind the answer while the revert ran, so `lateAnswers` replied to the take-out answer as a late one. `cutRevert`'s put now moves `lastAnswer` itself, and `drive` skips `lateAnswers` while `afterAccept` is set (`ffa3222025`). For a new state, list every `drive` predicate over the fields the state writes or clears. Then either satisfy each one (a stand-in) or gate it out, and pin both with a kill test. Pins: `tests/bin-lib/engine/accept-window.test.js` ("AC6.1: a kill between the trip back and the decided event of a change (window) ..."), `tests/bin-lib/engine/accept-take-out.test.js` ("AC7.3: a window take-out starts no worker ...").

#6806 gave `runItem` itself a second caller: the half-minute answer read (`plugin/bin/lib/engine/answer-read.js`), which runs a turn on a held item while the main flow awaits a worker, and ends it with a new end, `behind`, before any step that needs a worker or a test command. Its spec said `behind` "adds nothing" to workLoop's sets and that `loop.ended` "is not asked"; both contradicted the spec's own outcome, because `asked` (read by `nextItem`) and the picker's cooldown (`makePicker` in `plugin/bin/lib/engine/loop.js`) would each have kept the item from its turn. Each cost a fix round and a re-review, and the second was found only by the gap sweep after review. When a new end or a new caller appears, list every reader of each set and mark the end adds to or leaves alone (`asked`, `settled`, `waiting`, `queued`, the picker's `ended`), confirm each reader still reaches the stated outcome, and keep the sorting of ends where both callers ask it (`settles` and `book` in `plugin/bin/engine.js` sort ends the same way, and each names the other).

### Two in-process kills, and what each hides

| Fake | How | What it hides |
|---|---|---|
| The run never settles | `hang: true` on the fake worker or test runner (`killMidBuild`) | Nothing after the point runs, as after SIGKILL; it reaches only the awaits |
| A seam throws once | `dyingExec`, or a `now` that throws | Reaches synchronous points, but the engine's own `catch` may still write. Assert that the files are those of the kill, or copy them at the throw and put them back, as the failed-Test case does |

Then set another pid (`secondEngine`) and run again in the same world. Keep one real SIGKILL of a real child (`tests/bin-lib/engine/engine-signal.test.js`): only it shows the lock and the claim a dead process leaves.

### A stop is not seen inside a synchronous phase

Every engine phase but the worker, the test command and the minute's wait is synchronous. An `await` that resolves at once runs microtasks only, so no signal handler runs and `signal.aborted` stays false. Ask `await stopped(signal)` (`plugin/bin/lib/engine/item-state.js`), which takes two whole event loop turns (`setImmediate`) first: before each phase, before each launch, and before anything is called a fault of the setup. A terminal's Ctrl-C also reaches the `git` or `gh` child, and its death must not be read as a setup fault.

### A timer that must fire inside a synchronous phase runs on a worker thread

The same block stops every main-thread timer: no `setInterval` callback runs while `execFileSync` waits on `git` or `gh`, and one call can outlast the two-minute `LIVENESS_MS`. The liveness file (#6393) is therefore touched from a `worker_threads` Worker that `startLiveness` (`plugin/bin/lib/engine/liveness.js`) starts from a sibling file (`liveness-worker.js`) with its own clock. A timer that must keep firing through a phase takes the same shape:

- two seams: `every(ms, fn) -> cancel` runs the repeat in-process and `Worker` replaces the class. `cliDeps` in `engine-world.js` passes a no-op `every`, so a test's engine starts no thread unless the test hands one;
- a worker that emits `error` or `exit` is replaced by an unref'd main-thread interval, said once (`FALLBACK_LINE`); cancel stops whichever runs.

A timer that only has to act between synchronous calls stays on the main thread: `engineMain`'s `pauseTimer` aborts the worker or the test command, which are awaited.

Test it by blocking the thread with `Atomics.wait` and reading the file before the first `await`. Beside it, keep the case that runs the repeat on the main thread through `every` and asserts no touch during the block: it shows the block really stops timers (`tests/bin-lib/engine/loop.test.js`).

### A signal test sends a real signal, with a handshake

Calling the handler, or aborting a controller, proves nothing about whether the engine lets the handler run. `engine-signal-child.js` runs the real command over `engine-world.js`, writes `ready`, then blocks its whole process until the parent has sent the signal and made a file. The parent asserts the exit code, that nothing more was launched, that no `waiting` event was written, and that the lock is gone. Cover the child that dies with the signal and the one that survives it. Never sleep for a guessed time: the handshake replaced one in `5ecc7c7f65`.

### A loop-level gate that writes a wait caches its verdict after the write

#6455's repository gate (`makeRepoGate` in `plugin/bin/lib/engine/loop.js`) sits outside the step machine but writes `waiting` events of its own, keyed by scope (`loop-admin:`, `loop-unreadable:`). #6457's token gate (`makeTokenGate`, scope `loop-credential:`) is the second. A new gate of that kind keeps these rules:

- **Cache after the write.** A verdict is cached only once its `startWait`/`endWait` calls return, so a failed write leaves nothing cached and the next ask reads again. Pin it by making `waiting.json` a directory, asserting the throw, removing the block, and asserting a second read and exactly one wait (`loop.test.js`, "a wait write that fails caches no verdict").
- **Let `startWait`'s `written` decide the line.** The scope key makes a repeat after a restart write no second event, so print only when `written` is true.
- **End the open wait when its words change.** `startWait` keeps an open wait of the same `reason` and `cause` as it is, so a gate that writes its scope again with new text (another reason for no token, another agent word) leaves the old text in `waiting.json`, `engine status` and the events, and prints nothing. `makeTokenGate` reads the open wait, ends it when its `text` or `agent` differs from the new event, then writes and prints the new one. No per-task or lens review saw the stale text; the whole-branch review's gap sweep found it (`ff97864362`). Pin: `loop.test.js`, "a changed reason for no token ends the open wait and writes and prints the new one".
- **Answer from memory for what the gate has dropped.** `engine.js`'s `nextItem` asks the gate every pass for a held item, even in a repository taken off `repositories.json`. Reading again there rewrote the ended wait every pass (#6455 review, `b40e608c7d`). Keep a forgotten set that answers false until the list names the repository again.
- **A wait tried once at the loop's start prints at every start.** #6458's token-read wait (`TOKEN_READ_SCOPE` in `plugin/bin/lib/engine/loop-setup.js`, written by `runLoop`) is one wait for the machine, not a gate asked every pass: the loop tries once, and unless the read is denied it writes the wait and idles until a signal or a new plugin version. The scope still keeps a second start from appending a second event, but the line is printed at every start whatever `written` says, so an idle loop says why it takes nothing; the `written` rule above is for a gate asked every pass. A later start whose try is denied, or that finds no identity, calls `endWait` for the scope. A signal during the awaited try is noted through `deps.onSignal` and answered once the try settles, so the try's temporary folder is removed and the lock released first. Pins: `loop.test.js`, "a second start that still fails prints the waiting line again and appends no second event", "a later start whose try is denied ends the token-read wait", "a signal during the try returns its code once the try settles, and the lock is released".
- **A gate that reads a wait another module writes counts it only while that item can still end it.** #6668's login wait is written by the item runner (`afterWorker` in `plugin/bin/lib/engine/run-item.js`, a record carrying `login`) and read at every pick through `loginWaitOf` in `plugin/bin/lib/engine/loop-setup.js` (the picker's `admitting()`). Only a later turn of that item ends it, so the reader counts a wait only when the item's folder holds a readable checkpoint and its repository passes the same `may` the loop hands the picker (`mayTake`); otherwise a wait whose item can never be handed a turn stops admission forever. `engine status` reads it through the same leaf function and filters on the loop's own predicate as far as it can without GitHub (on `repositories.json`, with a token), never on a filter the loop does not apply: a first fix that also left out a repository whose card is off hid a wait the loop still counts (`b1364e542f`). Pins: `loop.test.js` ("F2: a login wait whose item holds no readable checkpoint stops nothing", "Review Focus 6: a login wait in a repository the loop may not take this cycle does not stop admission"), `status.test.js` ("a login wait the loop would ignore is not said ...; a switched-off card does not hide it").
- **A retry that relaunches a worker backs off.** A gate that finds out whether its cause cleared by handing the item a turn again pays a whole worker launch per retry, not a pick. #6668's plan read "retry every cycle, no cooldown", thousands of launches per item over a signed-out weekend, and plan review passed it; the final whole-branch review caught it (`b4ce98b09f`). `makePicker` counts login results per key in `loginRetries`, never as a strike: the first retry is the next cycle, then `min(POLL_MS * 2 ** n, COOLDOWN_MS)`, and any other end of the key's turn clears the count and the cooldown. A retry that launches nothing (the hub's `retryCredential`, whose item the runner holds reading no GitHub) needs no backoff. Pin: `loop.test.js`, "a turn that ended in a login wait is tried again next cycle, then backs off: no strike, capped at thirty minutes".

### A phase that can throw after its `running` write clears `engine` first

`put(s, { ...running(s) })` records the process on the checkpoint as `engine`, and `resumePrelude` in `plugin/bin/lib/engine/run-item.js` reads an `engine` whose process is gone as a dead engine: the next process counts a restart (`recoverRestart`), and a second one faults the item with "a second restart". A throw that reaches `failure()` is not a death, so a phase that can throw after its `running` write clears `engine` before the error leaves it, and lets its own error surface rather than a failed clear (`try { put(s, { engine: null }); } catch {}`, then rethrow). `tripBack`'s prepare failure does this; #6572's base comparison (`baseTest.compareWithBase` inside `testPhase`) first left `engine` set and review added the clear (`6706f3d9a4`). The kill enumeration above does not find it, since a kill there should count a restart: make a seam throw after the `running` write, then run `secondEngine` and assert no `interrupted` event with reason `engine-restart`. Pin: `tests/bin-lib/engine/run-item-base-compare.test.js`, "a throw out of the base comparison clears engine, so the next process counts no restart".

### Prepare a worker launch before its `started` move

Everything a worker launch computes that can throw, such as the launch env from an account pick (`launchEnvFor` in `plugin/bin/lib/engine/account-pick.js`, which throws a `TypeError` on a `configDir` that is neither a string nor `null`), runs before the `mv` that writes `started`. A throw then starts nothing and records nothing. A throw after the move leaves a `started` event with no worker behind it. #6672's `startWorker` first built the env inside the spawn call, after the move, and the final review moved it above (`4455792981`). Pin: `tests/bin-lib/engine/account-pick-run.test.js`.

## Anti-Patterns

| Pattern | Why It Fails in This Project |
|---|---|
| Reading `signal.aborted` after a resolved `await` | Only microtasks ran; the next phase starts after Ctrl-C |
| Asserting only the second run's result | A duplicate event, a second worker or a lost token block still ends `tested` |
| Reading GitHub between a worker's end and its closing event | A failed read throws the paid worker away (#6384, `b2e69871c6`; `headless-worker-launch`) |
| Asserting a signal name on win32 | The engine's signals are POSIX ones; skip there, as the suite does |
| Checking a worker-thread timer's effect after an `await` that follows the block | A main-thread timer fires in that turn too, so the test passes with no worker at all (#6393's planned test shape) |

## Reference

- Code: `plugin/bin/lib/engine/checkpoint.js` (`move`, `replayPending`), `plugin/bin/lib/engine/item-state.js` (`mv`, `stopped`), `plugin/bin/lib/engine/step-start.js` (`establish`), `plugin/bin/lib/engine/resume.js`, `plugin/bin/lib/engine/liveness.js` (`startLiveness`), `plugin/bin/lib/engine/liveness-worker.js`
- Tests: `tests/bin-lib/engine/run-item.test.js`, `tests/bin-lib/engine/once.test.js`, `tests/bin-lib/engine/engine-signal.test.js`, `tests/bin-lib/engine/engine-world.js`, `tests/bin-lib/engine/loop.test.js`
- Related skills: `lock-race-test-seam` (a lock or a compare-and-swap), `headless-worker-launch` (what a worker may do and what its consumer owes), `driver-step-addition` (the v6 driver's own interrupt rules)
