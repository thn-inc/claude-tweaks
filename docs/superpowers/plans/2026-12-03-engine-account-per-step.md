# Engine Account Per Step Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Before each worker step, on a machine where `cc-router` is on the engine's `PATH`, the engine asks `cc-router engine account --model <model>` for an account and starts the worker under the printed config folder; without `cc-router`, nothing changes.

**Architecture:** One new module, `plugin/bin/lib/engine/account-pick.js`, finds `cc-router`, runs it and parses its one JSON line. The engine builds one picker at start (`engine.js` `run`) and hands it to the item runner and the old merge check as `deps.picker`. When a picker exists, the step's gate is the pick instead of `allowance.json`. The picked folder reaches the worker through the launch's `env` (`CLAUDE_CONFIG_DIR`), which `build.js`, `review.js` and `worker.js` already pass through unchanged. The picked account goes on the step's `started` event, its closing event, the tally header and the checkpoint's worker record.

**Tech Stack:** Node 18+, `node:test`, `node:child_process` `spawnSync`.

**Spec:** `.claude-tweaks/pipelines/2026-12-03T205320-spec-6556/work/6556-spec.md`

Scope keywords: allowanceWait, allowanceGate, engine.realDeps

## Global Constraints

- The contract is terminal-config#544's stated output: `cc-router engine account [--model <model>]` prints one JSON line `{"account":"<hub name>","configDir":"<absolute CLAUDE_CONFIG_DIR>"}` with exit 0, `{"none":"<reason, one line>"}` with exit 3, or one stderr line with exit 1. Parse only that one JSON line.
- Never put a config folder path in an event. The account name goes on events; `configDir` never does (`engine-output-path-scrubbing`: hand `waitFor`/`waitSetup` unscrubbed text, they scrub).
- Change nothing else in the engine: not briefs, process data, steps or what a worker is told. `plugin/engine/process.json`, `plugin/engine/briefs/` and `docs/workers/` stay byte-identical (the scoring stamp must stay green).
- Without `cc-router` (no picker), every existing test passes unchanged, the allowance check runs at all four places, and the engine's own account is used.
- No test may run the real `cc-router`: this machine has one on `PATH`. A test either gets no picker or a picker over a fake.
- The engine never falls back to another account by itself.
- A step resumed after a kill or a restart runs the pick again; no `configDir` is stored anywhere.
- Spec gap reading (posted on #6556): exit 3 (`none`) is a `tokens` wait at the step (item scope, the process stays up and retries as for the allowance today, storyboard 12); every other pick failure is a `setup` wait naming it.

Governing skills, quoted:

- `tests/bin-lib/engine/spawn-scan.test.js` header: "The engine starts a process in one place (#6383): lib/engine/worker.js, where every start goes through the sandbox guard. Any other file under lib/engine/ that loads child_process or calls a spawn function is a way around it." And `plugin/bin/lib/engine-exec/exec.js`: "The engine's one place to start a process that is not a worker (#6384): `gh`, `git`, `security`, `sysctl`. Every engine process start other than lib/engine/worker.js goes through here". So `account-pick.js` never requires `child_process`; it takes an injected `exec` with `exec.run`'s shape, and `engine.js` wires `execRun`.
- `engine-crash-and-signal-tests`: "**Branch on an exec result's `code` alone.** The engine's exec result sets `error` on every non-zero exit, so a test like `r.code === 1 && !r.error` (git's \"nothing to revert\") is never true. Check `r.code`."
- `engine-crash-and-signal-tests`: "### A second worker step shares the start, the close and the restart" — the pick's account rides `startWorker`, `afterWorker` and `recoverRestart`, which both Build and Review use.
- `engine-output-path-scrubbing`: "`waitFor` scrubs twice from the same input: `s.scrub` for the event, `s.sayScrub` for the line. Text that a caller already passed through `s.scrub` reaches the terminal as `<engine folder>/...`, and the person cannot act on it. … A new caller of `waitFor` or `waitSetup` does the same." And "Build the expected event text with `path.join('<engine folder>', 'allowance.json')` and the expected line with `path.join(dir, 'allowance.json')`, never a literal `/`".
- `headless-worker-launch`: "**Pass a resolved folder from every launch site.** A deny rule keyed to a folder the engine resolves … protects that folder only where the caller passes it … When a rule takes a resolved path, check every caller of `launchWorker` and `runTestCommand` passes the one the engine uses." The picked `CLAUDE_CONFIG_DIR` is passed from every worker launch site: `startWorker` (Build, Review) and `old-check.js`. And "**Prove from the disk and the command's own result.** `tools/engine-sandbox-proof.js` … Run it after a change to either module" (Task 4).
- `engine-replay-harness`: "A change to the order (a new trip reason, a new phase between Build and Test, a different round-trip limit) is made in the matching mirror in the same change." This change keeps the order (the pick sits where the allowance gate sat) and the harness runs with no picker, so `score-item.js` is unchanged; `tests/engine-replay-score/score-item.test.js` is run in Task 2 to show it.

Waived plugin/bin/lib/engine/worker.js: read only — `launchWorker` already takes `opts.env`; Task 2 Step 1 asserts the picked folder reaches its opts.
Waived plugin/bin/lib/engine/sandbox.js: read only — `workerEnv` already picks `CLAUDE_CONFIG_DIR` from the env it is handed.
Waived plugin/bin/lib/engine/build.js: read only — `runBuild` passes `ctx.env` and `ctx.account` through (Task 2).
Waived plugin/bin/lib/engine/review.js: read only — `runReview` passes `ctx.env` and `ctx.account` through (Task 2).
Waived plugin/bin/lib/engine/allowance.js: unchanged, kept for the path without cc-router (Task 2 AC4.1).
Waived plugin/bin/lib/engine/events.js: unchanged — `completeEvent` already keeps a caller-set `account` (Task 2).
Waived plugin/bin/lib/engine/checkpoint.js: unchanged — the worker record is a free object (`shapes.js` `worker: ['null', 'object']`).
Waived AC6.1: proven by Task 4 Step 3 running `tools/engine-sandbox-proof.js` (it needs the real CLI, so it is not a committed test); its last line goes in the PR.

## Review Focus

- `cc-router` prints extra stdout lines (a warning before the JSON): must be a fault, not a guess at which line counts. Pinned in Task 1 (`more than one line`).
- `cc-router` hangs: the pick must time out (30 s) and become a setup wait, not block the engine. Pinned in Task 1 (timeout case).
- `cc-router` prints a relative or empty `configDir`: must be a fault, never a launch with it. Pinned in Task 1.
- A pick fault's stderr names a path under the engine folder or home: the event text must be scrubbed. Pinned in Task 2 (AC8 test also greps for the fake's `configDir`).
- A Build try and its Review read in one item get different accounts, and a kill between `started` and the end is resumed: the `interrupted` event names the account the dead worker ran under. Pinned in Task 2 (restart case).

---

### Task 1: The pick module

**Role:** integration

**Files:**
- Create: `plugin/bin/lib/engine/account-pick.js`
- Modify: `plugin/bin/lib/engine/claim.js` (export `cleanEnvOf`; nothing else)
- Test: `tests/bin-lib/engine/account-pick.test.js`

**Interfaces:**
- Consumes: `findOnPath(name, { env, platform, cwd })` from `plugin/bin/lib/deps.js` (pass `cwd: null`).
- Produces:
  - `PICK_TIMEOUT_MS = 30000`
  - cc-router is given the engine's `env` with `claim.js`'s `AMBIENT` token variables removed: export `cleanEnvOf` from `plugin/bin/lib/engine/claim.js` (today module-private) and use it (spec Plan Review Clarifications)
  - `ccRouterPath(env, platform = process.platform) -> string | null`
  - `parsePick({ code, stdout, stderr, error }) -> { account, configDir } | { none } | { fault }`, pure, over `engine-exec`'s result shape, branching on `code` alone
  - `pickAccount({ file, env, model, exec }) -> same result`: one `exec(file, ['engine', 'account', '--model', model], { env: cleanEnvOf(env), timeoutMs: PICK_TIMEOUT_MS })`
  - `makePicker({ env, exec, platform = process.platform }) -> null | { pick(model) }`: `null` when `ccRouterPath` finds nothing at creation; otherwise `pick(model)` re-resolves the path every call (gone → `{ fault: "cc-router is no longer on the engine's PATH" }`) and calls `pickAccount`
  - No `require('child_process')` in this file (`spawn-scan.test.js`).

Fault texts (exact, each cut to 200 with `files.collapse`):
- `code === null` and `error === 'ETIMEDOUT'`: `cc-router engine account did not answer within 30 seconds`
- `code === null` otherwise: `cc-router engine account could not start: {error}`
- stdout with more than one non-empty line: `cc-router engine account printed more than one line`
- exit 0, the line not JSON or lacking a non-empty string `account` and an absolute string `configDir` (`path.isAbsolute`): `cc-router engine account printed no account: {the line, or "nothing"}`
- exit 3 without a non-empty string `none`: `cc-router engine account exited 3 without a reason`
- any other exit: `cc-router engine account exited {status}: {first stderr line, or "no message"}`

- [ ] **Step 1: Write the failing tests** — `parsePick` cases: `{"account":"a2","configDir":"/x/.claude-a2"}` with code 0 → `{ account: 'a2', configDir: '/x/.claude-a2' }`; `{"none":"every account is past its weekly threshold"}` with code 3 → `{ none: 'every account is past its weekly threshold' }`; each fault text above, one test each, asserting the exact string (`AC3.1`: code 1 with a stderr line, and code 0 with a non-JSON line); a trailing newline after the line is accepted. `pickAccount` with an injected `exec` asserts it was called with `['engine', 'account', '--model', 'sonnet']` (`AC5.1`), `timeoutMs: 30000`, and the given env minus the token variables (a `GH_TOKEN` and a `GITHUB_TOKEN` in the given env are not passed; `HOME` and a `CLAUDE_CONFIG_DIR` are). `makePicker` with an `env` whose `PATH` is an empty temp dir returns `null`; with a dir holding an executable `cc-router` returns a picker, and after the file is removed `pick('opus')` returns the "no longer on the engine's PATH" fault. One POSIX-only test (skip on `win32`) runs a real fake script through `require('plugin/bin/lib/engine-exec/exec').run`: write `cc-router` into a temp dir with first line `#!${process.execPath}` that prints `{"account":"a1","configDir":"<tmp>/cfg-a1"}`, chmod 755, and assert `makePicker({ env: { PATH: dir }, exec: run }).pick('haiku')` returns it; a second script exiting 3 with `{"none":"no room"}` returns `{ none: 'no room' }`.
- [ ] **Step 2: Run the tests**

Run: `node --test tests/bin-lib/engine/account-pick.test.js`
Expected: FAIL (`Cannot find module .../account-pick`).
- [ ] **Step 3: Implement** the interfaces above in `plugin/bin/lib/engine/account-pick.js`, with a header comment naming the contract with terminal-config#544.
- [ ] **Step 4: Run** `node --test tests/bin-lib/engine/account-pick.test.js` — Expected: PASS.
- [ ] **Step 5: Commit** `git add plugin/bin/lib/engine/account-pick.js tests/bin-lib/engine/account-pick.test.js` then `git commit -m "Add the engine's account pick — runs cc-router engine account and parses its one line"`.

### Task 2: The pick at each Build and Review step

**Role:** judgment
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/item-state.js` (add `pickGate` beside `allowanceGate`, export it)
- Modify: `plugin/bin/lib/engine/run-item.js` (`implementPhase`, the Review read path, `startWorker`, `afterWorker`, `recoverRestart`, `admitPath`)
- Modify: `plugin/bin/lib/engine/admit.js` (`admit` takes `checkAllowance = true`)
- Test: `tests/bin-lib/engine/account-pick-run.test.js` (new, over `engine-world.js`)

**Interfaces:**
- Consumes: Task 1's `makePicker`/picker `{ pick(model) }`; `s.deps.picker` (absent or `null` → today's path).
- Produces:
  - `async pickGate(s, where, model) -> { gate, pick }`: no picker → `{ gate: allowanceGate(s, where), pick: null }`. With a picker: an account → `endWaits(s, MACHINE, 'item')`, `{ gate: null, pick: { account, configDir } }`; `none` → `endWaits(s, MACHINE)`, `{ gate: waitFor(s, 'tokens', \`no account has room: ${none}\`, { scope: 'item', where }), pick: null }`; `fault` → `{ gate: await waitSetup(s, \`the account for this step could not be picked: ${fault}\`, where), pick: null }`.
  - `startWorker(s, cp, where, { prefix, tryNo, step, extra, pick })`: with `pick`, the worker record is `{ name, step, try, tally, account: pick.account }`, the `started` event carries `account: pick.account`, and the launch ctx has `account: pick.account` and `env: { ...(s.deps.env || process.env), CLAUDE_CONFIG_DIR: pick.configDir }`. Without `pick`, it is exactly as today.
  - `afterWorker(..., { account })`: when `account` is given, the closing event (`finished` or `interrupted`) carries it.
  - `recoverRestart`: its `interrupted` event carries `cp.worker.account` when the record has one.
  - `admit({ ..., checkAllowance })`: when `false`, the `allowanceWait` call is skipped. `admitPath` passes `checkAllowance: !s.deps.picker`.

Ordering: in `implementPhase` and the Review read path, the pick takes the place of the `allowanceGate` call, in the same position. The model is `splitModel(cp.models[where.step]).model`, the same value `startWorker` launches with.

Proof(auth): the worker's credentials folder (`CLAUDE_CONFIG_DIR`) is the picked `configDir` and nothing else. A test asserts the launch opts' `env.CLAUDE_CONFIG_DIR` equals each step's picked folder, and `checkLaunch` still refuses a picked folder inside the working copy (a test with the fake printing `configDir` = the item's `work/` folder ends in a setup wait, no worker started). Task 4 runs `tools/engine-sandbox-proof.js` after the change.

- [ ] **Step 1: Write the failing tests** in `tests/bin-lib/engine/account-pick-run.test.js`. Use `world`, `runWith`, `cardText` from `./engine-world`, `go = (w, extra) => runWith(w, runItem, extra)`, and a fake picker `fakePicker(answers)` whose `pick(model)` records `model` and returns the next answer. No test builds a picker from the real `PATH`. Tests:
  - AC1.1: answers `[{ account: 'a1', configDir: <tmp>/cfg-a1 }, { account: 'a2', configDir: <tmp>/cfg-a2 }]`, one Build edit and the default review. `w.launches[0].opts.env.CLAUDE_CONFIG_DIR` is cfg-a1 and `w.reviewLaunches[0].opts.env.CLAUDE_CONFIG_DIR` is cfg-a2. The `started` and `finished` events of `build · implement` have `account: 'a1'`, those of `review · read` have `account: 'a2'`, and the tally header of each names its account.
  - AC2.1, AC2.2: answers `[{ none: 'every account is past its weekly threshold' }]`: `r.end === 'waiting'`, `r.reason === 'tokens'`, no launch, one `waiting` event whose text contains the reason. Then answers `[{ account: 'a1', ... }, { account: 'a1', ... }]` and a Build edit: the next `go` runs the step (`w.launches.length === 1`).
  - AC3.1, AC3.2: answers `[{ fault: 'cc-router engine account exited 1: settings unreadable' }]` → `waiting`/`setup`, no launch, the event text names the failure.
  - AC4.1: no picker: the existing allowance tests in `run-item.test.js` are unchanged and pass; add one test here: with no picker and `w.allowance({ weeklyLeft: 5 })`, `go` waits `tokens` (the allowance is still read).
  - AC5.1: the models the fake recorded equal `[splitModel(w.cp().models.implement).model, splitModel(models.read).model]` for a Build then Review run.
  - AC7.1 (Build/Review/admission part): with a picker and `w.allowance({ weeklyLeft: 1 })`, the item is admitted and both steps run on the picked account (`r.end === 'reviewed'`).
  - AC8.1: after the AC1 run, no line of `events.jsonl` contains `cfg-a1` or `cfg-a2`; a fault text naming `path.join(w.dir, 'x')` reaches the event as `path.join('<engine folder>', 'x')`.
  - Restart: a Build worker with `hang: true` on account `a1`, then a fresh `go` after the engine "restarts" (as the existing restart tests in `run-item.test.js` do): the `interrupted` event names `a1`, and the step's next `started` event names the account of the new pick.
  - Working-copy folder: a fake answering `configDir: w.workDir` ends in a `setup` wait and starts no worker.
- [ ] **Step 2: Run the tests**

Run: `node --test tests/bin-lib/engine/account-pick-run.test.js`
Expected: FAIL (the launches carry no picked `CLAUDE_CONFIG_DIR`; `pickGate` is not exported).
- [ ] **Step 3: Implement** the interfaces above.
- [ ] **Step 4: Run** `node --test tests/bin-lib/engine/account-pick-run.test.js tests/bin-lib/engine/run-item.test.js tests/bin-lib/engine/admit.test.js tests/bin-lib/engine/allowance.test.js tests/engine-replay-score/score-item.test.js` — Expected: PASS (the replay harness is unchanged: it calls `build.runBuild`/`review.runReview` with its own ctx and no picker, and the `PARITY` cases stay equal).
- [ ] **Step 5: Commit** the five files: `git commit -m "Pick the account before each Build and Review worker — cc-router's pick replaces the allowance gate when it is on PATH"`.

### Task 3: The engine's picker, the old merge check and status

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `plugin/bin/engine.js` (`realDeps.makePicker`, one picker per `run`, passed to `runItem` deps, the loop and `status`)
- Modify: `plugin/bin/lib/engine/loop.js` (pass `picker: deps.picker` to `runIfDue`, and to the `runItem` deps it builds, if it builds any; the `account` reason's line)
- Modify: `plugin/bin/lib/engine/old-check.js` (`runIfDue` takes `picker = null`)
- Modify: `plugin/bin/lib/engine/status.js` (`statusLines` takes `picked = false`)
- Modify: `tests/bin-lib/engine/engine-pause-child.js` (add `makePicker: null` to the spread of `engine.realDeps`)
- Modify: `tests/bin-lib/engine/engine-signal-child.js` (add `makePicker: null` to the spread of `engine.realDeps`; `grep -rn "engine.realDeps" tests/` finds no other)
- Test: `tests/bin-lib/engine/account-pick-engine.test.js` (new: the old-check, status and engine-run cases below)
- Test (run, unchanged): `tests/bin-lib/engine/old-check.test.js`, `tests/bin-lib/engine/status.test.js`, `tests/bin-lib/engine/engine-cli.test.js`, `tests/bin-lib/engine/engine-signal.test.js`, `tests/bin-lib/engine/pause.test.js`, `tests/bin-lib/engine/loop.test.js`, `tests/bin-lib/engine/allowance.test.js`

**Interfaces:**
- Consumes: Task 1's `makePicker`; Task 2's `deps.picker` contract.
- Produces:
  - `realDeps.makePicker = ({ env }) => accountPick.makePicker({ env, exec: execRun })`. At the top of `run(argv, deps)`: `picker = deps.picker !== undefined ? deps.picker : (deps.makePicker ? deps.makePicker({ env: deps.env }) : null)`, decided once per engine process and put on the deps every caller reads. A test's deps without `makePicker` and `picker` get `null`.
  - `runIfDue({ ..., picker = null })`: with a picker, in place of the `allowanceWait` line, compute the old check's model (`splitModel(modelsFor(proc, {})[readStep(proc).step]).model`) and pick. `none`/`fault` → `{ ran: false, reason: 'account', text }` with `text` = `no account has room: {none}` or the fault text (no line printed here); `loop.js` prints `the old merge check waits for an account: {text}` once per change of `text` (as it prints the allowance line once), and treats `account` like `allowance` (not a failed attempt); a pick → launch opts get `account: pick.account` and `env: { ...env, CLAUDE_CONFIG_DIR: pick.configDir }`.
  - `statusLines({ ..., picked = false })`: when `picked`, the header's `account {name}` segment reads `account picked per step · last step: {account}` (the `account` of the newest `started` event in `events.jsonl`, or `none yet`), and the `room above your reserve` segment is left out; `readAllowance` is not called and no allowance waiting line is added to the floor (`status.js`'s `waitingText(allowance, account)` push). When not `picked`, the header and floor are unchanged. `picked` is the status process's own finding (cc-router on its own `PATH`); Task 4's docs say so. `engine.js`'s status verb passes `picked: picker !== null`.

- [ ] **Step 1: Write the failing tests** in `tests/bin-lib/engine/account-pick-engine.test.js`:
  - old check: with `picker` answering `{ account: 'a3', configDir: <tmp>/cfg-a3 }` and an allowance file at its reserve, a due check launches with `opts.account === 'a3'` and `opts.env.CLAUDE_CONFIG_DIR === <tmp>/cfg-a3` (AC7.1, the old-check part); with `{ none: 'no room' }` it returns `{ ran: false, reason: 'account', text: 'no account has room: no room' }` and launches nothing; a loop test shows the line `the old merge check waits for an account: no account has room: no room` printed once over two cycles and no failed-attempt count.
  - status: `picked: true` with a `started` event of account `a2` → header contains `account picked per step · last step: a2` and not `room above your reserve`, and with `allowance.json` missing or at its reserve no allowance waiting line appears; with no `started` event → `last step: none yet`; `picked` absent → today's header.
  - engine run: a test driving `engine.run(['once', '#7'], cliDeps(w, { makePicker: () => fakePicker([...]) }))` shows the picker reaches the item (a launch with the picked folder).
- [ ] **Step 2: Run the tests**

Run: `node --test tests/bin-lib/engine/account-pick-engine.test.js`
Expected: FAIL.
- [ ] **Step 3: Implement** the interfaces above.
- [ ] **Step 4: Run** `node --test tests/bin-lib/engine/` — Expected: PASS, including `engine-signal.test.js` and `pause.test.js`, whose children now pass `makePicker: null`.
- [ ] **Step 5: Commit** the changed files: `git commit -m "Give the engine one picker when cc-router is on PATH — the old merge check and status use it too"`.

### Task 4: Docs and the sandbox proof

**Files:**
- Modify: `docs/engine-setup.md` (a section `## The account each worker runs under`)
- Modify: `docs/engine-files.md` (the `allowance.json` row; the worker record's optional `account`; the `started`/closing events' account)
- Modify: `docs/plugin-structure.md` (the `plugin/bin/lib/engine/` entry gains `account-pick.js (cc-router's pick of each worker step's account through the engine's injected exec, #6556)`; the `engine.js once` command line's account sentence adds that with cc-router on the engine's `PATH` each worker step runs under the account cc-router picks)

**Interfaces:**
- Consumes: Tasks 1-3's behavior.
- Produces: docs only.

Content to state, in the docs' own plain style, naming no person, account or machine (`engine-setup-doc.test.js` AC5.1 scans for them):
- With `cc-router` on the engine's `PATH` when the engine starts: before each worker step (Build, Review, the old merge check) the engine runs `cc-router engine account --model <the step's model>` and starts the worker with `CLAUDE_CONFIG_DIR` set to the printed folder; the step's events, tally and status name that account; `allowance.json` is not read; exit 3 is a `tokens` wait with cc-router's reason; any other failure is a `setup` wait naming it; the engine never picks another account itself. `cc-router` installed or removed while the engine runs is noticed at the next engine start (removed mid-run: each step waits with "no longer on the engine's PATH").
- Without `cc-router`: the account the engine was started under, and the `allowance.json` check, as before.
- `engine status` says `account picked per step · last step: {account}` on the first path, judged by cc-router on the status command's own `PATH`.
- `engine-files.md`: the `allowance.json` row adds "read only when the engine runs without cc-router"; the worker record sentence becomes `{name, step, try, tally}` plus `account` when the account was picked for the step.

- [ ] **Step 1: Edit** both docs.
- [ ] **Step 2: Run the tests**

Run: `node --test tests/bin-lib/engine/engine-setup-doc.test.js tests/bin-lib/engine/engine-files-doc.test.js tests/bin-lib/engine/scored-stamp.test.js`
Expected: PASS.
- [ ] **Step 3: Run the sandbox proof** `node tools/engine-sandbox-proof.js` (per `docs/engine-setup.md` "The sandbox proof") and keep its last line for the PR (AC6.1). Expected: its last line says the proof holds. A proof that does not hold stops the build.
- [ ] **Step 4: Commit** `git add docs/engine-setup.md docs/engine-files.md docs/plugin-structure.md` then `git commit -m "Document how the engine picks each worker's account — with and without cc-router"`.
