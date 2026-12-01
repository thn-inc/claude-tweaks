# Engine status, check, pause and resume Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add `engine status`, `engine check [#N]`, `engine pause [--now]` and `engine resume`, the engine's self-pause on a fault of the setup, and the stop of one item when its `auto:build` grant is removed (#6388).

**Architecture:** Four new rows of `VERBS` in `plugin/bin/engine.js`, each a thin wrapper over a new module in `plugin/bin/lib/engine/` (`pause.js`, `status.js`, `check.js`), plus three shared modules (`liveness.js` for the lock-derived running state and the shared constants, `issues.js` for this part's GitHub reads and writes on top of `github.api`, `end.js` for storyboard 11's end without a merge, shared with #6386). The running engine reads `pause.json` before every step (one new optional `deps.beforeStep` seam in `run-item.js`'s `drive`) and before taking the next item, watches it for `now: true` with an interval timer that aborts the run's controller with reason `'pause'`, and writes the pause itself on a `stop` result. Every edit to `engine.js`, `run-item.js` and `checkpoint.js` is additive: new rows, new functions, inserted lines.

**Tech Stack:** Node 18+ CommonJS, `node --test`, no new dependencies; GitHub through `claim.createGithub`'s `github.api` (`gh api`), never a new `child_process` use.

**Spec:** `.claude-tweaks/pipelines/2026-12-01T054210-spec-6388/work/6388-spec.md` (storyboard sections 2, 11 and 13 in `docs/superpowers/specs/2026-11-28-factory-v7-slice-2-the-skeleton/storyboard.md`; `design.md` items 15-16).

Scope keywords: PAUSE_FILE, beforeStep, selfPause, endWithoutMerge, listOpenIssues, grantHistory, issueLabels, closePull, engineRunning, LIVENESS_MS, answersWaiting

(Phrase keywords were tried first and dropped: `engine status` / `engine check` / `grant-removed` also hit the design notes under `docs/superpowers/specs/2026-11-28-factory-v7-slice-2-the-skeleton/`, the frozen `tests/fixtures/engine/release-1/events.jsonl`, the shipped `plugin/engine/examples/events.jsonl` (no change: the `stopped`/`paused`/`resumed` lines there already match), `tests/release-block-prose-conformance.test.js` (an unrelated "engine check" of the release skill: no change), `plugin/bin/lib/engine/allowance.js` (its `waitingText` comment already says `engine status` prints that line, which Task 6 does: no change) and `plugin/bin/lib/engine/conventions.js` (its header says `engine status` reads its check: Task 6 corrects that comment). `engineState` was renamed `engineRunning` because `plugin/bin/lib/console/resolve.js` already uses the former.)

## Global Constraints

- Machine events carry `repo: null, item: null`; `paused` carries `by` (`maintainer`|`engine`), `text`, and for a self-pause `reason` (`silence`|`restart`); `resumed` carries `by` and `text`; `stopped` carries `reason: 'grant-removed'` with the station and step. No new event kind and no validator change (they exist in `shapes.js`, `docs/engine-files.md` and `plugin/engine/examples/events.jsonl`).
- Label vocabulary (spec Gotchas, verbatim): "small is `size:low`, ready is `ready`, granted is `auto:build` (to build) and `auto:merge` (to merge), claimed by a session is `bot:in-progress` on an issue the engine holds no checkpoint for on this machine, medium or large are `size:medium` and `size:high`; a count over the `backlog-fetch-limit` prints "N of at least M counted"." Take the names from `plugin/bin/lib/issues/record-vocabulary.js` (`LABELS`, `TIERS`) and `claim.IN_PROGRESS_LABEL`, never a retyped literal.
- Four sibling parts (#6385, #6386, #6392, #6394) edit `plugin/bin/engine.js` (and #6386 likely `run-item.js`) in parallel: add rows and functions, insert lines, never reflow or rewrite an existing line.
- This part's GitHub reads and writes live in `plugin/bin/lib/engine/issues.js` on top of `github.api`; no new method in `claim.js`.
- `.claude-tweaks/policy.yml`'s `merge-sensitive-paths` is only read (from main), never written.
- Times print as `HH:MM` taken from the ISO string (UTC), as `engine once`'s `hhmm` does.
- Every module under `plugin/bin/lib/engine/` passes `tests/bin-lib/engine/spawn-scan.test.js` (no `child_process`, no direct require of a lib module that loads it unless `KNOWN_SPAWNERS` lists it with a reason) and `tests/bin-lib/engine/credential-scan.test.js` (no keychain call, `KEYCHAIN_SERVICE` or token variable outside `claim.js`): the missing-credential line is `NoCredentialError`'s own message.

### Governing-skill quotes (verbatim)

`engine-crash-and-signal-tests` (governs `run-item.js`, `engine.js`, `end.js`, `pause.js` and every test that kills, pauses or signals the engine):

> A crash point is every atomic write and every process start (`git`, `gh`, the worker, the test command). For a new or changed move, number them by wrapping the injected seams (`exec`, `launchWorker`, `runTestCommand`, and the `fs` write, rename and link calls under `files.js`), run once to count, then run once per number: stop there, start a second engine over the same folder, and assert

> `checkpoint.move` writes the checkpoint with `pending`, appends the event by its key, then clears `pending`; `replayPending` completes it. A new move goes through `mv`, never a checkpoint write followed by its own event append.

> Every engine phase but the worker, the test command and the minute's wait is synchronous. An `await` that resolves at once runs microtasks only, so no signal handler runs and `signal.aborted` stays false. Ask `await stopped(signal)` (`plugin/bin/lib/engine/item-state.js`), which takes two whole event loop turns (`setImmediate`) first: before each phase, before each launch, and before anything is called a fault of the setup.

> Calling the handler, or aborting a controller, proves nothing about whether the engine lets the handler run. `engine-signal-child.js` runs the real command over `engine-world.js`, writes `ready`, then blocks its whole process until the parent has sent the signal and made a file. [...] Never sleep for a guessed time: the handshake replaced one in `5ecc7c7f65`.

> | Asserting only the second run's result | A duplicate event, a second worker or a lost token block still ends `tested` |
> | Asserting a signal name on win32 | The engine's signals are POSIX ones; skip there, as the suite does |

`gh-api-module-pattern` (governs `issues.js`, `end.js`, `pause.js`'s comment, and every fake GitHub in the new suites):

> Tests never touch real `gh`: fake runners branch on the `args` shape (`isGraphQL`, `isPost`-style lazy helpers) and `throw new Error('unexpected ' + args.join(' '))` on anything unhandled — a wrong endpoint fails loudly instead of passing silently. Record values inside the runner, assert after it returns (an `AssertionError` thrown *inside* a runner can be swallowed by the module's own try/catch).

> **A fake `gh` that returns a fixed full row ignores the `--json` field list, so a test using it cannot see the list shrink.** When a module's correctness depends on a field it requests, assert the recorded argv's field list, or make the fake project only the requested fields, and prove the assertion red by reverting the field.

> | An **already-resolved** string bound to a GraphQL `String!` variable | `-f` | `-F` type-coerces an all-numeric name (`2048`) to an Int and GraphQL rejects it (#610) |

> **Any `-f`/`-F` field flips `gh api`'s default method from `GET` to `POST`.** [...] a REST *read* that needs a query parameter passes `--method GET` explicitly

> **Reduce `gh`'s raw `labels` and `state` to plain values where the module first reads them, never at each comparison.**

> **A module may carry two runner seams, and they have opposite failure contracts.** [...] `deps.ghApi` — the `plugin/bin/lib/issues/claim-store.js` contract, which *never throws* and returns `{stdout, failure, status}` so a 404/409/422 arrives as data

> **A fake that feeds a loop is bounded, and the loop refuses the input that makes no progress.**

> A CLI that gates its origin this way joins both `ORIGIN_GATED` in `tests/gh-host-seam-conformance.test.js` and a `CLI_TABLE` row [...]

(Applied: `engine check`'s origin gate stays inside `engine.js`, which `ORIGIN_GATED` already lists; no file under `lib/engine/` calls `gateOriginRepo(`.)

`bin-source-scan-conformance` (governs every new `plugin/bin` file and the `spawn-scan.test.js` edit):

> - `tests/path-guard-conformance.test.js`: no bare `realpathSync`/`existsSync` outside the per-file allowlist.
> - `tests/path-containment-conformance.test.js`: no hand-rolled `startsWith(… path.sep)` containment test, [...] use `isPathContained`.

> If the suite reads a source file as text, read it through `readText` from `tests/helpers/read-skill.js`, not a raw `fs.readFileSync`

> Before a task that adds a `plugin/bin` module is called done, run the impact-selected set (`npm test`), not only the module's suites, and read the PR's CI: a scan of the whole tree may lie outside the selection too.

(Applied: existence checks go through `path-guard`'s `lstatType` or `files.readText` returning null; the `~` display uses `path-guard`'s `isAncestorOrSelf`, never `startsWith(home + path.sep)`.)

`windows-checkout-test-parity` (governs printed paths and the policy/card text readers):

> When code parses text it reads from a tracked file (a workflow, a skill's markdown, a decisions log), add a CRLF case beside the LF one. Build it from the same string with `.replace(/\n/g, '\r\n')`, so the two cases differ only in line endings

> Build the expected value with `path.resolve`/`path.join` when the code under test resolves or joins the path

`hook-event-in-process-tests`: read; it governs `plugin/bin/hooks.js` events, and this record adds none, so none of its rules apply.

## Review Focus

1. A `pause.json` that does not parse — the engine must read it as paused (fail closed) and `engine status` must say so; a damaged file never reads as "not paused". Test in Task 1.
2. `engine pause --now` while the engine runs but no worker or Test runs (between steps) — it must not wait its full bound; it prints that no worker was running. Test in Task 3.
3. The per-step label read fails (GitHub down) — the item must not be stopped as if the grant were gone; the run ends with "GitHub could not be read ... nothing was changed" and no `stopped` event. Test in Task 4.
4. `engine status` on a machine with an empty or missing engine folder — prints the header with `not running`, every section `(none)`, exit 0, and creates no file (no `machine-id`). Test in Task 6.
5. `engine check` in a repository with no project card on main, and a card or policy file with CRLF line endings — one line naming the missing card (exit 1, nothing counted); CRLF reads the same as LF. Test in Task 7.

## Probe record (Verbatim-command run-once, Derived-value probe)

Origin as the resolver reads it: `git remote get-url origin` → `https://github.com/thn-inc/claude-tweaks.git`; run read-only with the maintainer's `gh` on 2026-12-01:

- Count list (Task 7's `OPEN_ISSUES_QUERY`, `gh api --hostname github.com graphql --paginate --slurp -f query=… -f owner=thn-inc -f name=claude-tweaks`): exit 0, 10 pages, `totalCount` 912, 912 nodes, no `"body"` key anywhere in the answer. Independent count (`grep -o '"number":[0-9]*' | sort -u | wc -l`) 912. Partition of the 843 single issues: claimed by a session 1, medium or large 250, not shaped 267, small ready granted 46 (6 of them with `auto:merge`), small ready not granted 279.
- Label history (Task 7's batch, aliases `i4130`, `i4271`): exit 0; `auto:merge` added `2026-10-30T13:46:41Z` and `…46Z` by the maintainer's account; no `"body"` key.
- Labels-only read (Task 4's `issueLabels`, `gh api --hostname github.com --method GET repos/thn-inc/claude-tweaks/issues/4130/labels --paginate --slurp`): an array of one page of label objects (`name`, `description`, …), no `"body"` key.
- In-progress list (Task 6, `issues(states:OPEN, labels:["bot:in-progress"], …)`): exit 0, `totalCount` 6.

The spec's ASSUMPTION (one list call within `backlog-fetch-limit` 1000) holds: 912 issues in one paginated call. No engine folder exists on this machine (`~/.claude-tweaks/engine/` absent), so the real-input probe for `engine status` is the run in Task 6 Step 6 over an engine folder written by real `engine once` runs.

---

### Task 1: The pause file, `engine pause` and `engine resume`

**Role:** integration
**Review risk:** high

**Files:**
- Create: `plugin/bin/lib/engine/liveness.js`
- Create: `plugin/bin/lib/engine/pause.js`
- Modify: `plugin/bin/engine.js` (new `require` lines, two new functions `pauseVerb`/`resumeVerb`, two new `VERBS` rows)
- Modify: `docs/engine-files.md` (one new Paths row for `pause.json`)
- Modify: `docs/plugin-structure.md` (one new continuation line under the `plugin/bin/lib/engine/` row naming `liveness.js` and `pause.js`; two new command lines `node plugin/bin/engine.js pause [--now]` and `node plugin/bin/engine.js resume`)
- Test: `tests/bin-lib/engine/pause.test.js` (new)
- Modify: `tests/bin-lib/engine/engine-cli.test.js` (the `realDeps carries every seam` test: `assert.deepStrictEqual(Object.keys(engine.VERBS), ['once'])` becomes a membership check, `for (const v of ['once', 'pause', 'resume']) assert.ok(Object.hasOwn(engine.VERBS, v), v)`, so the siblings' rows do not conflict with it)
- Modify: `tests/bin-lib/engine/engine-files-doc.test.js` (add `'pause.json'` to AC5.1's list of paths)

**Interfaces:**
- Produces, `liveness.js`: `LIVENESS_MS = 2 * 60 * 1000`; `ALLOWANCE_MAX_AGE_MS` (re-exported from `allowance.js`'s `MAX_AGE_MS`, not redefined); `engineRunning({ dir, bootId, alive }) -> { running: boolean, owner: { pid, bootId, since } | null }`. It reads `lock` with `files.readText`, parses it with `lock.parseOwner`, and is running only when `alive(owner.pid)` and `lock.sameBoot(owner.bootId, bootId)`. It writes nothing.
- Produces, `pause.js`:
  - `PAUSE_FILE = 'pause.json'`, `PAUSE_POLL_MS = 1000`, `PAUSE_NOW_WAIT_MS = 30000`, `PAUSE_NOW_STEP_MS = 500`
  - `readPause(dir) -> Pause | null`. A `Pause` is `{ by: 'maintainer'|'engine', now: boolean, cause: string, at: iso, reason?: 'silence'|'restart', item?: 'owner/name#N', step?: 'station · step', outputs?: native path, commented?: boolean }`. A file that does not parse or is not an object reads as `{ by: 'maintainer', now: false, cause: 'pause.json does not parse', at: null, damaged: true }`.
  - `writePause(dir, pause)` (`files.writeJsonAtomic`), `clearPause(dir) -> boolean`
  - `answersWaiting(dir) -> string[]` (item keys `owner/name#N` of held checkpoints that carry an `answer` object; see "Decisions this plan adds", 1)
  - `runningStep(dir, { bootId, alive }) -> { item: 'owner/name#N', step: 'station · step' } | null`: the checkpoint whose `engine` is set and alive; its step is `cp.worker.step` with `.` read as ` · `, or `test · affected` when `worker` is null
  - `pauseText(pause) -> string` (the event's `text`), `pauseLines(pause, { answers, home }) -> string[]` (what `engine status` and the engine print)
  - `pauseCommand(args, ctx) -> Promise<number>` and `resumeCommand(args, ctx) -> number`, `ctx = { dir, out, now, env, bootId, alive, sleep }`

Exact texts (pin them as written):
- `pauseText`: maintainer `paused by you since {HH:MM}`; engine with `reason: 'silence'` `paused by the engine since {HH:MM} · two silences in a row on {step} (#{n})`; engine with `reason: 'restart'` `paused by the engine since {HH:MM} · two restarts in the middle of {step} (#{n})`; a damaged file `paused: pause.json in the engine's folder does not parse; \`engine resume\` removes it`.
- `pauseLines`: maintainer `[`${pauseText} · ${answers} · \`engine resume\` to go on`]` where the answers part is `1 answer waits`, `{k} answers wait`, and left out (with its ` · `) when there are none; engine silence `[pauseText, `    the two workers' output: ${tilde(outputs)}${path.sep} · mend the setup, then \`engine resume\``]`; engine restart `[pauseText, '    mend the setup, then `engine resume`']`. `tilde(p)` replaces the home folder by `~` only when `isAncestorOrSelf(home, p)` holds (`path.join('~', path.relative(home, p))`).
- `engine pause` (storyboard 13): with a running step `paused. The running step finishes ({step} on #{n}); nothing new starts. Survives a restart and a login.`; with none `paused. Nothing is running now; nothing new starts. Survives a restart and a login.`; already paused `already paused: {pauseText}` (no second event).
- `engine resume`: not paused `not paused; there is nothing to resume`; engine running `resumed. The running engine goes on (since {HH:MM}).`; none running `resumed. No engine is running on this machine: type \`engine once\` to go on with what it holds.`
- Events: `pause` appends `{ kind: 'paused', repo: null, item: null, by: 'maintainer', text: pauseText }`; `resume` appends `{ kind: 'resumed', repo: null, item: null, by: 'maintainer', text: 'resumed by you' }`, both through `events.appendEvent` with `events.accountName(env).name`. A `pause`/`resume` typed while an engine runs appends one line to `events.jsonl` beside it: one `appendFileSync` of one line, the same append the engine makes.
- Verb usages: `usage: engine pause [--now]`, `usage: engine resume`; any other argument prints the usage and returns 2. `--now` is Task 3's; in this task `pause --now` is accepted and behaves as `pause` plus `now: true` in the file.

- [ ] **Step 1: Write the failing tests** in `tests/bin-lib/engine/pause.test.js`, driving `engine.run([...], cliDeps(w).deps)` over `engine-world.js`:
  - `'engine pause writes pause.json and one paused event by the maintainer; a second pause writes no second event'`: file `{ by: 'maintainer', now: false, at }`; `w.events()` holds exactly one `paused` with `repo: null, item: null, by: 'maintainer', text: 'paused by you since 10:00'`; the second run prints `already paused: paused by you since 10:00`.
  - `'engine pause names the running step from a checkpoint the engine left running'`: produce the checkpoint with the real writer (`killMidBuild` from `once.test.js`'s pattern: a hanging worker, then `w.alivePids.add(4242)`), expect `paused. The running step finishes (build · implement on #7); nothing new starts. Survives a restart and a login.`
  - `'engine resume removes pause.json, writes resumed, and says to type engine once when no engine runs'` and `'engine resume with no pause says so and writes nothing'`.
  - `'a pause.json that does not parse reads as paused (fail closed)'`: `readPause` returns `damaged: true`, `pauseText` is the damaged line.
  - `'pauseLines: the engine's own pause names the step and the item, and the workers' output under ~'`: expected built with `path.join('~', '.claude-tweaks', 'engine', 'items', 'widgets-7', 'workers') + path.sep` from a `home` and an `outputs` built with `path.join`.

- [ ] **Step 2: Run them to see them fail**

Run: `node --test tests/bin-lib/engine/pause.test.js`
Expected: FAIL (`Cannot find module` for `plugin/bin/lib/engine/pause`, or `usage: engine once` printed for the `pause` verb)

- [ ] **Step 3: Implement** `liveness.js`, `pause.js` and the two verbs. `pauseVerb(args, deps)`/`resumeVerb(args, deps)` in `engine.js` resolve `lock.engineDir(deps.env)` (an error prints its message, exit 2), build `ctx` from `deps` (`bootId` resolved as `once` does) and call the module. Add the two `VERBS` rows below `once`'s, the docs rows, and the two test edits listed in Files.

- [ ] **Step 4: Run them to see them pass**

Run: `node --test tests/bin-lib/engine/pause.test.js tests/bin-lib/engine/engine-cli.test.js tests/bin-lib/engine/engine-files-doc.test.js tests/bin-lib/engine/spawn-scan.test.js tests/bin-lib/engine/credential-scan.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add plugin/bin/lib/engine/liveness.js plugin/bin/lib/engine/pause.js plugin/bin/engine.js docs/engine-files.md docs/plugin-structure.md tests/bin-lib/engine/pause.test.js tests/bin-lib/engine/engine-cli.test.js tests/bin-lib/engine/engine-files-doc.test.js
git commit -m "Add engine pause and resume — pause.json, paused and resumed events (refs #6388)"
```

---

### Task 2: A paused engine moves nothing

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/run-item.js` (`drive`: two inserted lines after the `cp.tested` line: `const gate = s.deps.beforeStep ? await s.deps.beforeStep(s, cp) : null;` and `if (gate) return { ...gate, taken: true };`; the `runItem` deps comment names `beforeStep`)
- Modify: `plugin/bin/engine.js` (`once`: two inserted lines after `dir` is resolved; `workLoop`: one inserted line at the top of the `for (;;)` body after the `stopped` check, one `beforeStep` key in `runItem`'s deps, one inserted `if (result.end === 'paused') return { failed };` above the `interrupted` line; `engineMain`: inserted lines after `if (stoppedBy) …`; a new function `beforeStep`)
- Test: `tests/bin-lib/engine/pause.test.js`

**Interfaces:**
- Consumes: `pause.readPause`, `pause.pauseLines`, `pause.answersWaiting` (Task 1).
- Produces: `deps.beforeStep(s, cp) -> Promise<result | null>` on `runItem`'s deps: called before every step of `drive`; a non-null result ends the item's run with that result and `taken: true`. In this task it returns `{ end: 'paused', reason: 'pause', text }` when `pause.readPause(dir)` is not null; Task 4 adds the grant check to the same function. A new `runItem` end `'paused'`.
- Behavior (every pause line here is `pauseLines(p, { answers: pause.answersWaiting(dir).length, home: deps.env.HOME })[0]`): `once` typed while paused prints `pauseLines(p, …)[0]` and returns 0 before the remote, the lock or the named list is touched (nothing saved). `workLoop` returns `{ failed }` when a pause is found before the next item is taken. `engineMain`, when not stopped by a signal and `!fault`, prints `pauseLines(p, …)[0]` once and returns `{ code: failed ? 1 : 0, goOn: false }` when a pause file is there after `workLoop` ends.

- [ ] **Step 1: Write the failing tests**
  - `'AC3.1: a paused engine carries out nothing: engine once while paused prints the pause line, exit 0, no gh call, no event, nothing saved'`: pause first, give the world a held checkpoint carrying an `answer` (written with `checkpoint.writeCheckpoint`, the real writer), run `engine once #7`; assert `out` is exactly `['paused by you since 10:00 · 1 answer waits · `engine resume` to go on\n']`, no `w.calls` entry with `file === 'gh'`, `events.jsonl` holds only the `paused` line, `named-items.json` absent.
  - `'a pause typed while the engine runs takes effect at the next step: the running step finishes, nothing new starts, exit 0'`: the worker's `act` runs `engine.run(['pause'], …)`; the Build passes and is recorded (`finished:build.implement#1`), no `build.commit` event, `out`'s last line is the pause line, exit 0, the checkpoint stays at `build · implement` with `engine: null`.
  - `'a pause found before the next item: the second named item is not taken'`: pause written in the test runner's `act` of item 7; `w.reads` has no `issue 8`; `named-items.json` keeps 8 untaken.

- [ ] **Step 2: Run them to see them fail**

Run: `node --test --test-name-pattern "AC3.1|takes effect at the next step|before the next item" tests/bin-lib/engine/pause.test.js`
Expected: FAIL (the engine works item 7 while paused)

- [ ] **Step 3: Implement** the inserted lines and `beforeStep` as stated in Interfaces.

- [ ] **Step 4: Run them to see them pass, with the neighbours**

Run: `node --test tests/bin-lib/engine/pause.test.js tests/bin-lib/engine/run-item.test.js tests/bin-lib/engine/once.test.js tests/bin-lib/engine/engine-cli.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add plugin/bin/lib/engine/run-item.js plugin/bin/engine.js tests/bin-lib/engine/pause.test.js
git commit -m "Stop a paused engine between steps — beforeStep seam in drive (refs #6388)"
```

---

### Task 3: `engine pause --now`

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `plugin/bin/engine.js` (`engineMain`: an interval timer started after the controller is made and cleared in its `finally`)
- Modify: `plugin/bin/lib/engine/pause.js` (`pauseCommand`'s `--now` wait)
- Create: `tests/bin-lib/engine/engine-pause-child.js` (the real engine as a child, over `engine-world.js`)
- Test: `tests/bin-lib/engine/pause.test.js`

**Interfaces:**
- Consumes: Task 1's `PAUSE_POLL_MS`, `PAUSE_NOW_WAIT_MS`, `PAUSE_NOW_STEP_MS`, `runningStep`, `liveness.engineRunning`.
- Produces: in `engineMain`, `setInterval(() => { try { const p = pause.readPause(dir); if (p && p.now) controller.abort('pause'); } catch { /* read again next tick */ } }, deps.pausePollMs || pause.PAUSE_POLL_MS)`, `unref()`ed, `clearInterval` in the existing `finally`. The worker launcher, Test and `stopReason` already turn reason `'pause'` into an `interrupted` end with reason `pause` that counts the worker's tokens and touches no try and no restart or silence count.
- `pause --now` writes `now: true`; with an engine running and a step running (`runningStep`), it polls every `PAUSE_NOW_STEP_MS` through `ctx.sleep` until that checkpoint's `engine` is null or `engineRunning` says no engine runs, at most `PAUSE_NOW_WAIT_MS`. Lines (storyboard 13): stopped `paused. The worker on {step} (#{n}) was stopped; its tokens are counted and the step starts again on resume.`; no step running `paused. No worker was running; nothing new starts. Survives a restart and a login.`; no engine `paused. No engine is running on this machine, so no worker was stopped; nothing starts until \`engine resume\`.`; bound reached `paused. The worker on {step} (#{n}) was told to stop and has not yet; \`engine status\` shows when it has.`

- [ ] **Step 1: Write the failing tests**
  - `'AC2.1: engine pause --now stops the running worker, uses no try and counts its tokens'` (in-process): `launchWorker` wraps `w.launch`: on its first call it starts `engine.run(['pause', '--now'], second.deps)` (with `alive` true for 4242 and a `sleep` that awaits `setImmediate`), awaits `opts.signal`'s abort (at most 5 seconds), then returns `w.launch(o)` with `{ outcome: 'interrupted', reason: o.signal.reason, tokens: 321 }`. Assert: the engine's exit 0; one `interrupted` event `build.implement#1` with `reason: 'pause'` and `worker.tokens.input === 321`; checkpoint `ends: []`, no `build.implement` key in `restarts`, no `silences`; the command printed exactly `paused. The worker on build · implement (#7) was stopped; its tokens are counted and the step starts again on resume.`
  - `'AC2.2: after engine resume, engine once starts the step again with both tries'`: continuing the same world, `resume` then `engine once` with a passing worker: `started` tries `[1, 1]`, then `finished:build.implement#1`, `cp.ends` empty before the pass, item reaches `tested`.
  - `'pause --now between steps does not wait: no worker was running'` (Review Focus 2): an engine lock alive, no checkpoint with `engine` set; the command's `sleep` is never called.
  - `'pause --now with no engine running says nothing was stopped'`.
  - `'a real engine child is stopped by pause --now typed in another process'` (skip on win32 with the reason `'the engine's signals are POSIX ones'`): `engine-pause-child.js` writes its world's `{ root, dir }` to `ENGINE_TEST_KEEP`, runs `engine once #7` with `realDeps`' timer and `alive`, and a launcher that writes `ready` to fd 1 and then awaits its abort, at most 10 seconds (the event loop stays free, as during a real worker). On `ready` the parent runs `engine.run(['pause', '--now'], …)` in-process against that `dir` with `engine.realDeps.alive` and `engine.realDeps.sleep`; assert the command's line, the child's exit 0, one `interrupted` event with reason `pause`, and no `lock` file left. The handshake is the `ready` line, never a guessed sleep.

- [ ] **Step 2: Run them to see them fail**

Run: `node --test --test-name-pattern "AC2|pause --now|real engine child" tests/bin-lib/engine/pause.test.js`
Expected: FAIL (no `interrupted` event with reason `pause`: nothing aborts the worker. The fake launchers wait for the abort at most 5 seconds in-process and 10 seconds in the child, then return as an ended worker, so the red run is bounded; the tests carry `{ timeout: 60000 }`)

- [ ] **Step 3: Implement** the timer and the `--now` wait.

- [ ] **Step 4: Run them to see them pass**

Run: `node --test tests/bin-lib/engine/pause.test.js tests/bin-lib/engine/engine-signal.test.js tests/bin-lib/engine/engine-cli.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add plugin/bin/engine.js plugin/bin/lib/engine/pause.js tests/bin-lib/engine/engine-pause-child.js tests/bin-lib/engine/pause.test.js
git commit -m "Add engine pause --now — the engine watches pause.json and stops the worker (refs #6388)"
```

---

### Task 4: Stop an item when its grant is removed

**Role:** judgment
**Review risk:** high

**Files:**
- Create: `plugin/bin/lib/engine/issues.js`
- Create: `plugin/bin/lib/engine/end.js`
- Modify: `plugin/bin/lib/engine/checkpoint.js` (one new `ADDITIVE` row `ending`)
- Modify: `plugin/bin/engine.js` (`beforeStep`: the `ending` and grant checks after the pause check)
- Modify: `plugin/bin/lib/engine/run-item.js` (`admitPath`: one inserted branch after a `not-granted` refusal, for an own claim with no checkpoint)
- Modify: `tests/bin-lib/engine/engine-world.js` (the labels route answers a `GET` with the issue's labels as one page of label objects, before it records anything in `w.labels`, and counts it in `w.labelReads`; without this every existing `engine once` test would read no `auto:build` and stop its item)
- Modify: `docs/engine-files.md` (the checkpoint's additive keys sentence gains `ending`)
- Modify: `docs/plugin-structure.md` (`issues.js`, `end.js` on Task 1's continuation line)
- Test: `tests/bin-lib/engine/pause.test.js`

Dependency callers of `drive`'s new GitHub read (Dependency-caller enumeration check): every test that runs `engine.run` over `engine-world.js` (`once.test.js`, `engine-cli.test.js`, `engine-signal-child.js` via `engine-signal.test.js`, and the new suites) reaches the labels `GET` through `w.exec`; the world edit above is their fixture. `run-item.test.js` and `step-start.test.js` call `runItem` without `beforeStep` and make no label read. `claim.test.js` keeps its own world and does not run `drive`.

**Interfaces:**
- Produces, `issues.js` (all on `github.api`, which never throws; a failed read throws `claim.GithubError`):
  - `issueLabels(github, slug, number) -> string[]`: `['--method', 'GET', `repos/${slug}/issues/${number}/labels`, '--paginate', '--slurp']`, pages flattened, reduced to names once.
  - `postComment(github, slug, number, body) -> { ok: true } | { ok: false, detail }`: `['--method', 'POST', `repos/${slug}/issues/${number}/comments`, '-f', `body=${body}`]`.
  - `closePull(github, slug, pr) -> { ok: true } | { ok: false, detail }`: `['--method', 'PATCH', `repos/${slug}/pulls/${pr}`, '-f', 'state=closed']`.
- Produces, `end.js` (for #6386 too; keep this header comment in the file): `endWithoutMerge({ github, slug, number, dir, itemDir, account, now, host, machine, reason, why, print }) -> { end: 'stopped', reason, text }`. Its steps, in order, each one safe to repeat:
  1. no `cp.ending`: one move through `checkpoint.move` with patch `{ ending: { reason, commented: false }, worker: null, engine: null }` and event `{ kind: 'stopped', repo: slug, item: number, station: cp.last.station, step: cp.last.step, reason }`; with `cp.ending` already there, no event.
  2. `ending.commented` false: write `commented: true` (`checkpoint.writeCheckpoint`), then post the closing comment once; a failed post writes `commented: false` back and prints one line.
  3. `cp.pr` an integer: `closePull`; a failure prints one line and goes on.
  4. `claim.releaseClaim({ …, runId: claim.mintRunId(number, now), reason })` (never throws; a failure prints its `detail`).
  5. `events.endWait` for scopes `item:{slug}#{n}` and `setup:{slug}#{n}`; `workspace.remove(itemDir)` (a throw prints one line; the next run finds `cp.ending` and finishes).
- Closing comment (pin it): `The engine has stopped this item: ${why}. Nothing was merged.` then, on its own line, `Its branch \`${cp.branch}\` is kept, at ${cp.commit.slice(0, 7)}.` when `cp.pushed && cp.commit`, else `No commit of it was pushed.`; then `Pull request #${cp.pr} is closed.` when there is one; then `If it is admitted again, it starts on a fresh branch from main.` For the grant `reason = 'grant-removed'`, `why = 'its \`auto:build\` grant was removed'`. Printed line: `stopped: its auto:build grant was removed; nothing was merged` (through `s.say`, so it carries `#N`).
- `checkpoint.js` row: `ending: [orNull((v) => isObject(v) && isStr(v.reason) && typeof v.commented === 'boolean'), 'null or {reason, commented}']`.
- `beforeStep` order: pause (Task 2) → `cp.ending` (finish the end) → `issueLabels` lacks `LABELS.AUTO_BUILD` → `endWithoutMerge(… reason 'grant-removed')`. A `GithubError` from `issueLabels` propagates to `runItem`'s `failure`, which ends the run "GitHub could not be read …; nothing was changed".
- A claim with no checkpoint (Planning Decisions, settled at plan review, storyboard 2: "Removing its grant ends it and releases the claim"): naming an item with `engine once #N` is asking. In `run-item.js`'s `admitPath`, one inserted branch after `admit` returns a `not-granted` refusal: `claim.readClaim`, and when the claim is this machine's own (state `own` for this machine's name and id) and no checkpoint exists, `end.endUnheldClaim({ github, slug, number, dir, account, now, host, machine, print })` runs instead of the refusal: one `stopped` event `{ repo, item, reason: 'grant-removed' }` (no station or step: none was reached), one closing comment `The engine has stopped this item: its \`auto:build\` grant was removed. Nothing was merged.` + `No checkpoint of it was on this machine, so no branch is named.` + `If it is admitted again, it starts on a fresh branch from main.`, then `claim.releaseClaim`. Order: event, comment, release; a stop before the release repeats on the next naming and the event's key dedupes the event (a second comment in that narrow window is accepted and said in the header comment). It returns `{ end: 'stopped', reason: 'grant-removed', text, taken: true }`. `engine status` still lists such a claim until it is named (AC5.1 unchanged). Test: `'a claim with no checkpoint whose grant was removed is ended when it is named: one stopped event, one comment, claim released'` and `'a claim of another machine whose grant was removed is refused not-granted and left alone'`, both in `pause.test.js` under this task's Step 1.

- [ ] **Step 1: Write the failing tests**
  - `'AC8.1: removing auto:build stops the item at the next step with a stopped event and the end-without-merge leavings'`: the worker's `act` removes `auto:build` from `w.issues.get(7).labels`; assert exit 0, one `stopped` event `{ station: 'build', step: 'implement', reason: 'grant-removed', repo: SLUG, item: 7 }`, no `build.commit` event, `w.launchCount === 1`, exactly one comment on #7 equal to the pinned text with `No commit of it was pushed.`, the claim blob is a tombstone (`released: true`), a `DELETE` of `bot:in-progress` in `w.labels`, the item folder gone (`lstatType(w.itemDir).type === 'missing'`), and the out line.
  - `'AC8.1: a grant removed after the push keeps the branch at its commit in the closing comment'`: `deps.exec` removes the label after a `git push`; the comment names `item/7-1` and the pushed commit's 7 characters (read from `w.remoteBranch('item/7-1')`), the stop lands before Test (`w.testRuns.length === 0`).
  - `'AC8.1: named again after the stop, the item is refused not-granted'`: one `refused` event with `reason: 'not-granted'`, no claim write.
  - `'endWithoutMerge closes the pull request when the checkpoint has one'`: unit call over a checkpoint written with `checkpoint.writeCheckpoint` (`pr: 51`); the fake records `PATCH repos/acme/widgets/pulls/51` with `state=closed`.
  - `'a stop that dies after its stopped event finishes on the next run without a second event or a second closing comment'`: an `exec` that throws once on the claim blob `GET`; the second `engine once` (another pid) ends it: one `stopped` event, one closing comment, folder gone.
  - `'a label read that fails stops nothing: the run ends with GitHub could not be read and no stopped event'` (Review Focus 3).
  - Scratch, not committed: the crash-point enumeration of `endWithoutMerge` the governing skill asks for (wrap `exec` and `files.js`'s writes, count, stop at each, run a second engine, assert one `stopped`, one closing comment, folder gone); commit any point that was red beside the test above.

- [ ] **Step 2: Run them to see them fail**

Run: `node --test --test-name-pattern "AC8.1|endWithoutMerge|dies after its stopped event|label read that fails" tests/bin-lib/engine/pause.test.js`
Expected: FAIL (`Cannot find module` for `end`, or the item goes on to `build.commit`)

- [ ] **Step 3: Implement** `issues.js`, `end.js`, the `ADDITIVE` row, the `beforeStep` additions, the world's labels `GET` and the doc lines.

- [ ] **Step 4: Run the engine suites**

Run: `node --test tests/bin-lib/engine/*.test.js`
Expected: PASS (every existing `engine once` test still reaches `tested`, its item granted through the world's labels `GET`)

- [ ] **Step 5: Commit**

```bash
git add plugin/bin/lib/engine/issues.js plugin/bin/lib/engine/end.js plugin/bin/lib/engine/checkpoint.js plugin/bin/lib/engine/run-item.js plugin/bin/engine.js tests/bin-lib/engine/engine-world.js tests/bin-lib/engine/pause.test.js docs/engine-files.md docs/plugin-structure.md
git commit -m "Stop an item whose auto:build grant is removed — end.js, storyboard 11's leavings (refs #6388)"
```

---

### Task 5: The engine pauses itself on a fault of the setup

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/run-item.js` (`silenceFault` and `recoverRestart`'s `stop` returns spread `item: s.where, step: stepWord(where), outputs: s.outDir` into their result: `return { ...faulted(...), item: s.where, step: stepWord(where), outputs: s.outDir };`)
- Modify: `plugin/bin/lib/engine/pause.js` (`selfPause`, `selfPauseComment`)
- Modify: `plugin/bin/engine.js` (`workLoop`: one inserted line before `if (result.stop) return …`, printing `pause.selfPause(...)`'s lines; `engineMain`: the pause line of Task 2 stays guarded by `!fault`)
- Modify: `tests/bin-lib/engine/engine-cli.test.js` (`'a fault of the setup stops the engine …'`: type `engine.run(['resume'], …)` before each second `engine once`, which the self-pause now holds back; that test's asserts are otherwise unchanged)
- Test: `tests/bin-lib/engine/pause.test.js`

Return-shape widening check: `silenceFault`/`recoverRestart` results gain three fields. `grep -n "'silences'\|'restarts'\|stop: true" tests/bin-lib/engine/*.test.js` found only field-wise asserts (`run-item.test.js:258,315,654,718,801`: `[r.end, r.reason]`, `[r.end, r.reason, r.stop]`), which the new fields leave intact; no prose cites a count of these fields.

**Interfaces:**
- Consumes: `issues.postComment` (Task 4), Task 1's file and event writers.
- Produces: `selfPause({ dir, fault: { reason: 'silences'|'restarts', item, step, outputs, text }, github, now, account }) -> string[]` (the lines to print; empty when all went well). It maps `silences → 'silence'`, `restarts → 'restart'`. When no pause file is there, it writes `{ by: 'engine', now: false, reason, cause: text, at, item, step, outputs, commented: false }` and appends one `paused` event `{ by: 'engine', reason, text: pauseText }`; when one is there it writes no second event. Then, when `commented` is not true: it writes `commented: true`, posts `selfPauseComment(reason, step)` on the faulted issue, and on a failed post writes `commented: false` back and returns `[`the engine could not post its pause on #${n} (${detail}); \`engine status\` shows the pause`]`.
- `selfPauseComment` (storyboard 13, pinned):
  - silence: `The engine has paused itself on its machine: two workers in a row went silent on {step} of this item.\nThis is a fault of the setup, not of the item; nothing is held and no answer is needed here.\nThe two workers' output is on the machine, under the engine's folder for this item.\nNothing moves, in any repository, until \`engine resume\` is typed there.`
  - restart: first line `The engine has paused itself on its machine: two restarts of the engine came in the middle of {step} of this item.`, the two-workers line left out, the other lines the same.

- [ ] **Step 1: Write the failing tests**
  - `'AC4.1: two silences in a row pause the machine and post the storyboard 13 comment once, on the faulted issue'`: two silent workers on `engine once #7 #8`; exit 1 and the existing one-line stop; exactly one comment, on #7, equal to the silence text with `build · implement`; `pause.json` `{ by: 'engine', reason: 'silence', item: 'acme/widgets#7', step: 'build · implement', commented: true }`; one `paused` event `by: 'engine', reason: 'silence', text: 'paused by the engine since 10:00 · two silences in a row on build · implement (#7)'`; then `engine once #8` prints that pause line, exit 0, no `issue 8` read, no second comment; then `selfPause` called again with the same fault posts nothing and writes no event.
  - `'AC4.1: a second restart in the same step pauses the machine; its comment names the restarts and leaves out the workers' output line'` (the existing `w3` kill pattern).
  - `'AC4.1: a comment that cannot be posted is said, the pause stands, and the next engine start posts it — exactly once overall'` (Planning Decisions, settled at plan review: AC4 as written). An engine start that finds `pause.json` with `by: 'engine'` and `commented` not true calls `selfPause`'s comment half for `pause.item` before it prints the pause line and exits; the test fails the first post, runs `engine once` while paused, and asserts exactly one comment on #7 and `commented: true`; a second paused start posts nothing more. The `commented: true`-before-post order stays (a crash between the two writes is the one window where no comment lands; the header comment says so).
  - `'engine resume after a self-pause lets engine once go on from the checkpoint'`.

- [ ] **Step 2: Run them to see them fail**

Run: `node --test --test-name-pattern "AC4.1|after a self-pause" tests/bin-lib/engine/pause.test.js`
Expected: FAIL (no comment is posted, no `pause.json` is written)

- [ ] **Step 3: Implement** the result fields, `selfPause`, the `workLoop` line and the `engine-cli.test.js` edit.

- [ ] **Step 4: Run the engine suites**

Run: `node --test tests/bin-lib/engine/*.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add plugin/bin/lib/engine/run-item.js plugin/bin/lib/engine/pause.js plugin/bin/engine.js tests/bin-lib/engine/pause.test.js tests/bin-lib/engine/engine-cli.test.js
git commit -m "Pause the engine on a fault of the setup — one comment on the faulted issue (refs #6388)"
```

---

### Task 6: `engine status`

**Role:** integration
**Review risk:** high

**Files:**
- Create: `plugin/bin/lib/engine/status.js`
- Modify: `plugin/bin/lib/engine/issues.js` (`listOpenIssues`)
- Modify: `plugin/bin/engine.js` (new function `statusVerb`, one `VERBS` row)
- Modify: `docs/plugin-structure.md` (`status.js` on the continuation line; command line `node plugin/bin/engine.js status`)
- Modify: `tests/bin-lib/engine/engine-cli.test.js` (`'status'` joins the membership list)
- Modify: `plugin/bin/lib/engine/conventions.js` (header comment only: "`engine status` reads the same check" becomes "`engine status` reads its size rule (`normalise`, `conventionLimit`) over each card's documents on main")
- Test: `tests/bin-lib/engine/status.test.js` (new)

**Interfaces:**
- Consumes: `liveness.engineRunning`, `pause.readPause`/`pauseLines`/`answersWaiting`, `allowance.readAllowance`/`roomFor`/`waitingText`, `events.readWaiting`/`accountName`, `shapes.parseEventLines`/`parseProjectCard`/`loadProcess`, `conventions.normalise`/`conventionLimit`, `run-item.phaseOf`, `claim.readClaim`, `checkpoint.readCheckpoint`.
- Produces, `issues.js`: `listOpenIssues(github, slug, { labels = [] } = {}) -> { total, issues: [{ number, title, labels: string[], parent: number | null, subIssues: number }] }`, one `['graphql', '--paginate', '--slurp', '-f', `query=${q}`, '-f', `owner=${owner}`, '-f', `name=${name}`]` call. The query (probed above): `query($owner:String!,$name:String!,$endCursor:String){ repository(owner:$owner,name:$name){ issues(states:OPEN, first:100, after:$endCursor{LABELS}){ totalCount pageInfo{ hasNextPage endCursor } nodes{ number title labels(first:100){ nodes{ name } } parent{ number } subIssues{ totalCount } } } } }`, where `{LABELS}` is `, labels:${JSON.stringify(labels)}` for a non-empty constant list; it never names `body`.
- Produces, `status.js`: `statusLines({ dir, github, now, env, bootId, alive, machine, proc }) -> { lines: string[], code: 0 | 1 }`. It writes nothing: `machine-id` is read with `files.readText` and a UUID test, never through `lock.machineId` (which creates it).
- `statusVerb(args, deps)`: any argument prints `usage: engine status`, exit 2. It builds `github = deps.createGithub({ host: 'github.com' })` and calls `github.token()` first; a `NoCredentialError` prints `engine status: refused · ${collapse(err.message, 300)}` and returns 1 before any read of the folder. Repositories come from `paths.readRepositories(dir)`, all on github.com (as `workLoop` takes them).

Lines (pin them):
- Header: `engine {plugin.json version} · {running since HH:MM | not running} · account {name} · room above your reserve: {w} weekly points, {f} five-hour points` (`w = weeklyLeft − reserve.weekly`, an integer printed as is, else one decimal), or `… · room above your reserve: unknown` when the allowance file is not ok. The version is `plugin/.claude-plugin/plugin.json`'s `version`.
- Line 2 onward: the quiet-floor lines that hold, in this order, or `setup: complete` when none does:
  1. `setup: {text}` for each open `setup` wait in `waiting.json`; `setup: {read} is {n} characters; a convention document must fit {limit}` (both numbers `toLocaleString('en-US')`) for each convention document on main of a repository's card whose `normalise`d length exceeds `conventionLimit()`.
  2. `switched off in {repo}: nothing new is taken` for each card with `engine: off` (the engine reads the card's `engine` key and nothing of the agent's).
  3. `pauseLines(pause, { answers, home })`.
  4. `waitingText(allowance, account)` when the file is not ok or `roomFor` is not ok.
  5. `not admitting in {repo}: {k} questions wait for you` when a repository's held checkpoints reach `proc.waitingForYou`.
  6. `no engine is running on this machine`, plus ` · 1 answer waits on #a and is carried out when one next runs` / ` · {k} answers wait on #a, #b and are carried out when one next runs` (no liveness file exists yet: no "silent since").
- Sections, each `(none)` when empty, rows indented two spaces, cells joined by three spaces:
  - `working`: `{repo} #{n}   {step}   try {t}   started {HH:MM}, due by {HH:MM}` for a checkpoint with `worker` (start and due from that item's last `started` event); `{repo} #{n}   test · affected   running` for `engine` set with no worker; `{repo} #{n}   {next step}   at its checkpoint` otherwise (`phaseOf`: `workspace → schedule · workspace`, `implement → build · implement`, `checks → build · commit`, `test → test · affected`). Items waiting for tokens are listed under the next section instead.
  - `waiting for tokens`: `{repo} #{n}   since {HH:MM}` for each `item:` wait with reason `tokens`.
  - `waiting for you · answer in a comment on the issue, as its first line`: `{repo} #{n}   held at {station}   {reason with - read as space}, since {HH:MM}` from the item's last `held` event (station and time), falling back to `cp.last.station`. The answer line under each question is wired by whichever of Review, Merge or Accept lands second (spec Gotchas); until then none is printed.
  - `claimed by the engine, with no checkpoint on this machine`: `{repo} #{n}` for each open issue labelled `bot:in-progress` (`listOpenIssues(…, { labels: [IN_PROGRESS_LABEL] })`) whose `readClaim` state is `own` for this machine's name and id, minus items with a checkpoint. Listed only: no write, no release. A failed read prints `  (could not be read: {detail})` and makes the code 1.

- [ ] **Step 1: Write the failing tests** in `tests/bin-lib/engine/status.test.js`. State comes from real writers (Real-writer fixture check): checkpoints, events and waits from real `engine once` runs over `engine-world.js` (a hanging worker for `working`, a gap card for a hold, an allowance without room for `tokens`), `pause.json` from `engine pause` and `selfPause`, the claim blob from `claim.claimIssue`. The GitHub is `w.github` with `api` wrapped: the `graphql` list answered from `w.issues`, every other call passed to `w.github.api`, anything else `throw new Error('unexpected ' + args.join(' '))`. In every AC1 test the rest of the floor is quiet (a live engine lock, a fresh allowance file with room), and the test asserts the whole quiet block equals its one line:
  - `'AC1.1: a convention document over its limit gives its setup line'` (a `docs/workers/skill-text.md` of 19,400 characters on main: `setup: docs/workers/skill-text.md is 19,400 characters; a convention document must fit 16,000`)
  - `'AC1.1: paused by you gives its line'`, `'AC1.1: paused by the engine gives its two lines'`, `'AC1.1: an allowance file eleven minutes old gives its line'` (`starting no worker: the allowance file is 11 minutes old`), `'AC1.1: five questions waiting in a repository gives its line'` (`not admitting in acme/widgets: 5 questions wait for you`), `'AC1.1: no engine running gives its line, without a silent-since time'`, and `'a quiet floor with nothing to say prints setup: complete'`.
  - `'AC3.1: a paused engine: engine status says how many answers wait'` (`paused by you since 10:00 · 2 answers wait · \`engine resume\` to go on`).
  - `'AC5.1: an issue the engine claimed with no checkpoint here is listed and never released'`: after `status`, the blob is unchanged, no `PUT`, no label `DELETE`, no comment. `'AC5.2: engine once #N adopts it at Build under the same claim'`: `w.claimWrites` unchanged, a `started` `build.implement` event.
  - `'the working, waiting-for-tokens and waiting-for-you sections show each item at its step'` (exact rows).
  - `'switched off: a card with engine: off gives its line'`.
  - `'a fresh machine: no engine folder prints the header and every section empty, exit 0, and creates no file'` (Review Focus 4).
  - `'AC9.1: engine status with an unreadable credential prints the refusal naming it and writes nothing'`: `createGithub` is the real `claim.createGithub` over an `exec` whose `/usr/bin/security` answers exit 44; `out` is `['engine status: refused · no GitHub credential: the keychain has no item; keychain service claude-tweaks-engine-github\n']` (build the expected text from `new claim.NoCredentialError('the keychain has no item').message`), exit 1, no `gh` call, and the engine folder's recursive listing and bytes equal before and after.

- [ ] **Step 2: Run them to see them fail**

Run: `node --test tests/bin-lib/engine/status.test.js`
Expected: FAIL (`Cannot find module` for `status`)

- [ ] **Step 3: Implement** `listOpenIssues`, `status.js`, `statusVerb` and the `VERBS` row.

- [ ] **Step 4: Run them to see them pass**

Run: `node --test tests/bin-lib/engine/status.test.js tests/bin-lib/engine/engine-cli.test.js tests/bin-lib/engine/spawn-scan.test.js tests/bin-lib/engine/credential-scan.test.js`
Expected: PASS

- [ ] **Step 5: Real-input probe.** Over a scratch engine folder left by one real `engine once` run in a scratch world (the shipped `plugin/engine/examples/events.jsonl` copied in as its `events.jsonl`, since no real engine folder exists on this machine), run `statusLines` and print it; count the example's `held` and `waiting` lines independently (`grep -c '"kind":"held"'`, `grep -c '"kind":"waiting"'`) and reconcile them with what the sections show. Record both outputs in the run's `decisions.md` (AC evidence entry, `log-decision.js --section "/build" --status AUTO --step "AC evidence"`), the full output in `$PIPELINE_RUN_DIR/evidence/status-probe.txt`.

- [ ] **Step 6: Commit**

```bash
git add plugin/bin/lib/engine/status.js plugin/bin/lib/engine/issues.js plugin/bin/lib/engine/conventions.js plugin/bin/engine.js docs/plugin-structure.md tests/bin-lib/engine/status.test.js tests/bin-lib/engine/engine-cli.test.js
git commit -m "Add engine status — the machine's items, its quiet floor and its claims (refs #6388)"
```

---

### Task 7: `engine check` and `engine check #N`

**Role:** integration
**Review risk:** high

**Files:**
- Create: `plugin/bin/lib/engine/check.js`
- Modify: `plugin/bin/lib/engine/issues.js` (`grantHistory`)
- Modify: `plugin/bin/engine.js` (new function `checkVerb`, one `VERBS` row; its origin gate is a copy of `once`'s five lines, inside `engine.js`, so `ORIGIN_GATED` stays unchanged and `once` is not refactored under the sibling parts)
- Modify: `tests/bin-lib/engine/spawn-scan.test.js` (`KNOWN_SPAWNERS` gains `'policy-schema': 'check.js calls parseFlatLines and resolveValue only, over the policy text read from main through github.fileAtMain; no function of it that starts a process is called'`)
- Modify: `docs/plugin-structure.md` (`check.js` on the continuation line; command line `node plugin/bin/engine.js check [#N]`)
- Modify: `tests/bin-lib/engine/engine-cli.test.js` (`'check'` joins the membership list)
- Test: `tests/bin-lib/engine/check.test.js` (new)
- Waived `plugin/bin/lib/driver/admission.js`: read only, `check.js` calls `evaluateAdmission`.
- Waived `.claude-tweaks/policy.yml`: read only, from main through `github.fileAtMain`.

**Interfaces:**
- Consumes: `issues.listOpenIssues` (Task 6), `admit.admit`/`CARD_PATH`, `paths.matchesAny`/`addRepository`, `checkpoint.readCheckpoint`, `shapes.parseProjectCard`/`validateProjectCard`/`loadProcess`, `driver/admission.evaluateAdmission`, `driver/lane-bounds.laneBounds`, `driver/review.reviewRequired`, `policy-schema.parseFlatLines`/`resolveValue`. The machine's id is read as Task 6 reads it (`files.readText` of `machine-id` plus the UUID test), never through `lock.machineId`, which creates the file: `engine check` writes nothing but `repositories.json` (plan review, cross-task contract).
- Produces, `issues.js`: `grantHistory(github, slug, numbers, label) -> Map<number, { at, by } | null>`: GraphQL aliases `i{n}: issue(number:{n}){ timelineItems(itemTypes:[LABELED_EVENT], last:100){ nodes{ ... on LabeledEvent{ createdAt actor{ login } label{ name } } } } }`, fifty per call, numbers checked to be integers before they go into the text; the last `LabeledEvent` of `label` per issue. No `body` field.
- Produces, `check.js`:
  - `checkRepository({ github, slug, dir, machine, proc }) -> { lines, code }`. Reads the card and `.claude-tweaks/policy.yml` from main, then one `listOpenIssues(github, slug)`. Counts the first `backlog-fetch-limit` (policy, default 1000) issues. Single issue = `parent === null && subIssues === 0`. Partition, in this order: claimed by a session (`bot:in-progress`, no checkpoint for it in `items/`), medium or large (`size:medium`|`size:high`), not shaped (no `ready` or no `size:low`), small ready granted (`auto:build`), small ready not granted. Of the granted, those with `auto:merge` get `grantHistory`, and each whose last grant is before the card's `merge-grants-from` (or cannot be read) is listed.
  - The v6 comparison: `evaluateAdmission({ number, state: 'OPEN', labels, openBlockerRefs: [], openLinkedPRs: [], routing: resolveValue('express-driver', flat['express-driver']), driverEscalated: false, keyFiles: [], bounds, reviewerOn })` over each single issue, where `bounds` is `laneBounds(policy)` and `reviewerOn` is `reviewRequired({ issue: { labels }, keyFiles: [], policyValue: policy['express-driver-review'].value, widenedBy: [] }).on`, `policy` being each key the two read (`express-driver-max-size`, `express-driver-max-key-files`, `express-driver-review`) resolved from the policy text on main with `resolveValue`, as the v6 driver resolves them, never hard-coded (plan review, cross-task contract); N = admitted, M = admitted and small, ready and granted. A test sets `express-driver-review: off` and `express-driver-max-size: medium` in the fake's policy text and asserts N follows them.
  - Guarded paths: `card.guarded` against `resolveValue('merge-sensitive-paths', …)` split on commas and trimmed (an array as is).
  - `checkItem({ github, slug, number, dir, now, account, machine, machineId, proc }) -> { lines, code }`: `admit.admit({ …, named: true })` (claims nothing, writes no event); the guarded note when any of `plan.keyFiles` matches `card.guarded`.
- `checkVerb(args, deps)`: `#N` optional (else `usage: engine check [#N]`, exit 2); outside a checkout one line, exit 2, as `once`; then `github.token()` (a `NoCredentialError` prints `engine check: refused · {message}`, exit 1, before any write); then `paths.addRepository(dir, slug)`; then the module.

Lines (pin them; the numbers in the storyboard are picture, the shapes are decided):
- `{slug}: {k} open single issues`, plus ` · {limit} of at least {total} counted` when `total > limit`.
- Count rows: `${String(n).padStart(5)} ${label.padEnd(41)}${note}` trimmed at the end: `small, ready and granted` / `(each is checked in full when its turn comes)`; `small and ready, not granted` / `(grant them to add supply)`; `not shaped`; `medium or large` / `(no route yet)`; `claimed by a session`.
- Under the granted row, when any: `        {k} of them granted to merge before {merge-grants-from}, so each will be asked at Merge:` then `          #{n} {title}` per item.
- `the v6 driver's own check admits {N} of these issues on their labels (blockers, open pull requests and key files are checked per item); the engine would take {M}` where M reads `all {N}` when M equals N and N > 0.
- `guarded paths: the card and \`merge-sensitive-paths\` hold the same list`, or `guarded paths: on the card only: {a, b} · in \`merge-sensitive-paths\` only: {c}` (each part left out when empty).
- `switched off in {slug}: nothing new is taken` when the card says `engine: off`.
- No card on main: `{slug}: there is no project card at .claude-tweaks/project-card.yml on the default branch; the engine takes nothing here`, exit 1.
- `#N`: `{slug} #{n}: would be taken` (+ ` · its key files include a guarded file, so you will be asked at Merge`); `{slug} #{n}: refused · medium (no route yet)` / `large (no route yet)` for `not-small` on a `size:medium` / `size:high` issue; `{slug} #{n}: refused · {reason}: {admit text}` otherwise; `{slug} #{n}: {text}` for `gone`; `{slug} #{n}: would be taken when its turn comes · {text}` for `queued` and `waiting`.

- [ ] **Step 1: Write the failing tests** in `tests/bin-lib/engine/check.test.js`, with a fake GitHub object `{ host, token, api, fileAtMain, defaultBranch, issue }` whose `api` answers the list query (as `--slurp` pages, projecting only the requested fields) and the timeline batch, records every argv, and throws on anything else:
  - `'AC6.1: the count path makes one list call and label-history reads for the merge-granted only, and reads no issue body'`: `issue()` throws `a body was read`; `api` throws on any argv whose query text contains `body` or whose path is `repos/{slug}/issues/{n}`; assert exactly one list call (its query text has no `body`), one timeline call naming exactly the merge-granted numbers, and the whole output. Prove the guard red: a scratch copy of `check.js` that calls `github.issue` once makes this test fail.
  - `'each open single issue lands in one count row'` (one fixture issue per row, plus a parent and a sub-issue that are not counted; exact lines), and `'a merge grant before merge-grants-from is listed to be asked at Merge, one after it is not'`.
  - `'over the backlog-fetch-limit the header says N of at least M counted'` (policy `backlog-fetch-limit: 3`).
  - `'AC7.1: a path on the card only and a path in merge-sensitive-paths only are each named'`, `'the same list on both says so'`, and the same with the card and the policy text in CRLF (built with `.replace(/\n/g, '\r\n')`).
  - `'the v6 comparison counts what evaluateAdmission admits on labels: express-driver on, and off'`.
  - `'switched off: engine: off on the card gives its line'`; `'no project card on main: one line, exit 1, nothing counted'` (Review Focus 5).
  - `'engine check #N: refused · medium (no route yet)'`, `'engine check #N: would be taken, with the guarded-file note'` (a key file under `.github/**`), each writing no event and no claim (`events.jsonl` absent, `w.blobs` empty).
  - `'engine check adds the repository to repositories.json'`.
  - `'AC9.1: engine check with an unreadable credential prints the refusal naming it and writes nothing'` (as Task 6's, for `check` and `check #7`: no `repositories.json`, no `machine-id`, no `gh` call).

- [ ] **Step 2: Run them to see them fail**

Run: `node --test tests/bin-lib/engine/check.test.js`
Expected: FAIL (`Cannot find module` for `check`)

- [ ] **Step 3: Implement** `grantHistory`, `check.js`, `checkVerb`, the `VERBS` row and the `KNOWN_SPAWNERS` row.

- [ ] **Step 4: Prove the credential refusal and run the suites**

Proof(auth): `engine status`, `engine check` and `engine check #7` are each run with the real `claim.createGithub` over an `exec` whose `/usr/bin/security find-generic-password` answers exit 44: each prints one line carrying `NoCredentialError`'s message (`no GitHub credential: the keychain has no item; keychain service claude-tweaks-engine-github`), exits 1, makes no `gh` call, and leaves the engine folder's file list and bytes identical (no `repositories.json`, no `machine-id`, no `events.jsonl`); and every new module reaches GitHub only through `deps.createGithub` → `claim.createGithub`'s `github.api`, which `tests/bin-lib/engine/credential-scan.test.js` keeps the only reader of the keychain and of a token variable under `plugin/bin/`.

Run: `node --test tests/bin-lib/engine/check.test.js tests/bin-lib/engine/status.test.js tests/bin-lib/engine/spawn-scan.test.js tests/bin-lib/engine/credential-scan.test.js tests/gh-host-seam-conformance.test.js`
Expected: PASS

- [ ] **Step 5: Real-input probe.** Run `checkRepository` once against this repository, read-only, from a scratch script whose `github.api` runs the maintainer's `gh api --hostname github.com …` (the engine's own keychain credential is not set up on this machine; if it is, run `node plugin/bin/engine.js check` instead), and compare each count row with an independent `node` count over a second `--paginate --slurp` dump (the partition of the Probe record). Record both in the run's `decisions.md` as an AC evidence entry and the full output in `$PIPELINE_RUN_DIR/evidence/check-probe.txt`.

- [ ] **Step 6: Run the impact-selected set** (governing skill: a whole-tree scan may lie outside a module's own suites)

Run: `npm test > "$PIPELINE_RUN_DIR/evidence/npm-test.txt" 2>&1; tail -n 20 "$PIPELINE_RUN_DIR/evidence/npm-test.txt"`
Expected: PASS (0 failing)

- [ ] **Step 7: Commit**

```bash
git add plugin/bin/lib/engine/check.js plugin/bin/lib/engine/issues.js plugin/bin/engine.js tests/bin-lib/engine/check.test.js tests/bin-lib/engine/spawn-scan.test.js tests/bin-lib/engine/engine-cli.test.js docs/plugin-structure.md
git commit -m "Add engine check — one label list call, the v6 comparison and the guarded-path match (refs #6388)"
```

---

## Decisions this plan adds (gaps the spec and the dispatch brief left open)

1. **Answers that wait (NEW GAP 1).** No part records an answer yet, so nothing on disk says "an answer waits". `answersWaiting` counts held checkpoints that carry an `answer` object; the part that reads answers from the issue (#6386, Merge) must write that key when it records an answer before carrying it out, or rename it here when it lands second. Until then the count is 0 on every real machine, and AC3.1's count is proven on a fixture checkpoint written with the real `checkpoint.writeCheckpoint`. Storyboard 2 ("1 answer waits") and 13 ("`engine status` says how many answers wait").
2. **`engine once` while paused saves nothing.** It prints the pause line and exits 0 without writing the named items or a hand-over request: a paused engine moves nothing (storyboard 13), and an item named during a pause is named again after `resume`.
3. **The restart comment's first sentence** reads "two restarts of the engine came in the middle of {step} of this item." (storyboard 13 fixes only "the same form").
4. **The v6 comparison's per-item facts.** `evaluateAdmission` gets the label facts from the list call, `routing` from the policy's `express-driver`, and fixed stand-ins for what labels cannot say (`openBlockerRefs: []`, `openLinkedPRs: []`, `driverEscalated: false`, `keyFiles: []`, `bounds: { sizeCeiling: 'low', maxKeyFiles: 3 }`, `reviewerOn: true`); the printed line says those are checked per item (decision 7 of the brief).
5. **`engine status`'s convention line** applies `conventions.js`'s size rule per document to each card's documents on main; the source-hash part of that check needs the long documents and stays the test's (#6389).
6. **The per-step grant read fails closed.** A failed label read ends the run as any failed GitHub read does ("nothing was changed"), never as a removed grant.
7. **`tests/bin-lib/engine/engine-cli.test.js` pins `Object.keys(engine.VERBS)` to `['once']`.** Every sibling part that adds a verb edits that line; Task 1 turns it into a membership check so the parts merge without a conflict there.

## Spec coverage

| Spec item | Task |
|---|---|
| `engine status` (header, `setup:`, sections, quiet floor, claimed with no checkpoint) | 6 |
| `engine check`, `engine check #N`, label history only for merge grants | 7 |
| `engine pause`, `pause --now`, `resume`; pause and resume are events | 1, 2, 3 |
| Self-pause, one comment, `resume` goes on | 5 |
| Stop by removing the grant, end without merge | 4 |
| Switching off (status and check say it; the loop enforces it, #6393) | 6, 7 |
| AC1.1 6 · AC2.1, AC2.2 3 · AC3.1 2, 6 · AC4.1 5 · AC5.1, AC5.2 6 · AC6.1 7 · AC7.1 7 · AC8.1 4 · AC9.1 6, 7 | |
