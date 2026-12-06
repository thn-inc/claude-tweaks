# Build Worker Test Dependencies Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** On a repository whose project card names `tests.install`, the engine's Build worker gets the repository's dependencies before it starts, and its test command runs with the per-step package-manager home readable and `PNPM_HOME` set — the same environment the Test step gives its test command (#6705).

**Architecture:** The install the Test step runs (#6478) becomes a shared step the Build phase also runs: once per Build visit in one engine run, before the first worker launch, in the same install sandbox and proxy, into a per-step `test-packages-<hex>/{store,home}` folder held on the item's run state, handed to every try's `launchWorker` as `packages: { home }`, and closed when the item leaves the implement phase. `launchWorker` adds that home to the worker's `allowRead` and sets `PNPM_HOME` in the worker's environment. The leftover sweep that runs before every launch keeps the folder the running engine holds open. The replay harness's Build mirror and the sandbox proof follow.

**Tech Stack:** Node 18+ CommonJS, `node --test`, macOS Seatbelt via the Claude Code CLI sandbox (worker) and `sandbox-exec` (install).

**Spec:** `.claude-tweaks/pipelines/2026-12-05T222247-spec-6705/work/6705-spec.md`

## Measured before the plan (2026-12-05, darwin arm64, Claude Code 2.1.325, pnpm 9.15.0 → pinned 12.21.0)

Scratch probes over a Dispatch clone at `d91289130`, run through the engine's own `launchWorker`, `runInstallCommand`, `runTestCommand` and `openPackages` (scripts in the session scratchpad, not committed):

- **Before, no install** (today's Build): worker ran `pnpm -C hub test:affected projectCard` → `Exit code 126`, `WARN Issue while reading "~/.npmrc". EPERM`, `/bin/sh: ~/Library/pnpm/.tools/pnpm/12.21.0/bin/pnpm: Operation not permitted` — the issue's failure, reproduced.
- **Install only** (card install run first, worker launched as today): the same exit 126 — the install alone is not enough; the worker's pnpm switches to the pinned version under the user's own default `PNPM_HOME`, which the CLI sandbox denies.
- **Spike** (throwaway copy of `lib/engine` with `PNPM_HOME` passed through and the per-step home in `readPaths`): the worker's `pnpm -C hub test:affected projectCard` ran pnpm 12.21.0 and vitest and exited 0. The CLI sandbox passes the worker's environment to its Bash commands.
- **Second install over the first's `node_modules`**: install A into folder A (16 s), folder A closed, install B into a fresh folder B with A's `node_modules` still present → passed (22 s, pnpm reinstalled, no TTY prompt), then the test command with home B passed. So a Build install does not break the Test step's later cold install.
- **Baseline sandbox proof** (`node tools/engine-sandbox-proof.js --out …`, this branch's base): `not proven`, its only failure `worker git-log-output-gitfile: unclear (not called)` — the worker model never made that one call in its three tries; every attempt that ran was blocked. That failure predates this change.

## Global Constraints

- Engine code under `plugin/bin/lib/engine/` starts no process except through `worker.js` (test-step.js header: "This module starts no process"; a test scans for it).
- Package folders are per step, never shared, made by `worker.js`'s `openPackages(outDir)` (`<outDir>/test-packages-<hex>/{store,home}`, 0700), and taken away by its `close()`, which returns `null` or one line and never throws.
- The worker reads the home only by the real path `openPackages` resolved before the install, checked with `worker.js`'s `fixedPackagePath` (never resolved again).
- A failed install is a setup wait with one line, never a used try; an interrupted install is an interruption; an install that moves HEAD or the index is a `tree-moved` fault (as in the Test step).
- A card without `tests.install` builds exactly as today: no `openPackages` call, no `packages` on the launch, no `PNPM_HOME` in the worker's environment.
- The worker's allow list does not change (no new `Bash(...)` rule); the brief-vs-rights pin from #6583 stays green.
- Public repository: no local paths, account names or emails in committed docs, PR or issue text; measurement rows name `~`, `<engine folder>`, a commit or a pnpm version, never a home path.
- Commit message style `{Verb} {what} — {detail}`; end every commit with the session trailer line.
- headless-worker-launch (quoted): "**A root a later, less-trusted step reads must not be swappable.** … Give every such root the same literal unlink/create denial, or resolve it once before the untrusted step and check it after; probe a remove-and-link of the root itself, not only a write inside it."
- headless-worker-launch (quoted): "**An allowance on top of the test profile re-opens only what it names.** … A new profile gets its own leg in `tools/engine-sandbox-proof.js`, with its rows in `docs/engine-setup-measurements.md`."
- headless-worker-launch (quoted): "**Prove from the disk and the command's own result.** … Run it with no flag but `--out` after a change to either module … That default run is every leg the verdict is judged on … Add `--real`, or `--affected <command>`, only when a record's acceptance names that measurement, and run it once on the final commit, never after each review-fix round."
- headless-worker-launch (quoted): "**Pass a resolved folder from every launch site.** … When a rule takes a resolved path, check every caller of `launchWorker` and `runTestCommand` passes the one the engine uses."
- engine-replay-harness (quoted): "A change to the order (a new trip reason, a new phase between Build and Test, a different round-trip limit) is made in the matching mirror in the same change." and "A decision the harness must take as the engine does … goes into a shared engine module that both call."
- engine-crash-and-signal-tests (quoted): "A crash point is every atomic write and every process start (`git`, `gh`, the worker, the test command). … Commit the points that were red, beside their neighbours in `run-item.test.js`."
- engine-output-path-scrubbing (quoted): "`failure` in `plugin/bin/lib/engine/run-item.js` therefore hands `waitSetup` `faultText(err)`, not its own scrubbed `text`. A new caller of `waitFor` or `waitSetup` does the same." and "A setup fault's wait does not [pass `replace`]: its text is the runner's own changing words".
- Source-scan suites: no bare `fs.existsSync`/`fs.realpathSync` in `plugin/bin/` (route through `../path-guard`); no `child_process` outside `worker.js`.
- `plugin/bin/lib/driver/roles.js` is not changed: it is the drive.js implementer, a separate path the card's install does not reach. Waived plugin/bin/lib/driver/roles.js: read in planning (no PNPM/home handling, no engine card), no change.

## Review Focus

1. **A second try in the same visit** must reuse the first try's install, not reinstall, and the pre-launch leftover sweep must not delete the folder between tries (the sweep removes every `workers/test-*` today) — Task 3's two-try test.
2. **A kill during the Build install** (before any worker started) must cost the install only: the next run sweeps the leftover folder and pid file, installs again, launches one worker, counts no try and writes no event for the install — Task 3's kill test.
3. **A Build step that ends any way but a pass** (hold, gap, setup wait, interruption, trip back, process change) must not leave the open folder behind; only `close()` or the next sweep removes it — Task 3's close-on-every-path test.
4. **The worker's parent environment holds its own `PNPM_HOME`** (the machine user's): it must never reach the worker, with or without packages — Task 1's env test.
5. **A home swapped for a link by the install** must be refused before the worker starts, as the Test step's test command refuses it — Task 1's link test.

---

### Task 1: The worker launch takes the per-step package home

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/sandbox.js` (`workerEnv`)
- Modify: `plugin/bin/lib/engine/worker.js` (`launchWorker`; header paragraph on the install command)
- Test: `tests/bin-lib/engine/sandbox.test.js`, `tests/bin-lib/engine/worker.test.js`, `tests/bin-lib/engine/build.test.js`

**Interfaces:**
- Produces: `workerEnv(parentEnv, { commandOutput, packageHome })` — `packageHome` optional; when a string, the result also holds `PNPM_HOME: packageHome`. `WORKER_ENV` is unchanged (the parent's `PNPM_HOME` is never copied).
- Produces: `launchWorker(opts, deps)` accepts optional `opts.packages: { home }` with the same contract as `runTestCommand`'s (`undefined`/`null`/`false` = none; any other non-object, an array, `true`, a missing or relative `home`, or a home that is not its own real path or not a directory → `TypeError` before anything is written or spawned). With it, the home is added to the settings' `readPaths` (so `sandbox.filesystem.allowRead`) and `PNPM_HOME` is set in the child env.

- [ ] **Step 1: Write the failing tests**

In `sandbox.test.js`:
```js
test('workerEnv sets PNPM_HOME only from packageHome, never from the parent', () => {
  const parent = { PATH: '/bin', HOME, PNPM_HOME: '/home/ann/Library/pnpm' };
  assert.deepStrictEqual(workerEnv(parent, { commandOutput: 5 }), { PATH: '/bin', HOME, BASH_MAX_OUTPUT_LENGTH: '5' });
  assert.deepStrictEqual(workerEnv(parent, { commandOutput: 5, packageHome: PKG_HOME }), { PATH: '/bin', HOME, BASH_MAX_OUTPUT_LENGTH: '5', PNPM_HOME: PKG_HOME });
});
```
In `worker.test.js`, beside the `runTestCommand with packages {home}` tests, using the existing launch rig (the same helper the launchWorker settings tests use):
- `test('launchWorker with packages {home} reads that home and sets PNPM_HOME', …)`: spawn env `PNPM_HOME === home`; the written settings file's `sandbox.filesystem.allowRead` includes `home`; `permissions.allow` deep-equals the launch without packages.
- `test('launchWorker without packages sets no PNPM_HOME even when the parent has one', …)`: parent env carries `PNPM_HOME: '/elsewhere'`; spawn env has no `PNPM_HOME`; `allowRead` holds no `test-packages` path.
- `test('launchWorker refuses packages: true and any packages that is not an object with an absolute home', …)`: the same six cases as the `runTestCommand` refusal test; each a `TypeError`, nothing spawned, no settings file written.
- `test('launchWorker refuses a package home given through a link or swapped for one', …)`: a link to a real home → `TypeError` matching `/not the folder it was before the install/`; nothing spawned.

In `build.test.js`:
```js
test('Deliverable 3: the brief\'s Bash line still matches the allow list when the worker reads a package home', () => {
  const allow = workerSettings({ tools: STEP.tools, testCommand: REPO_CARD.tests.affected, readPaths: ['/w/workers/test-packages-0123456789abcdef/home'], denyWrite: ['/w/.git'], denyRead: ['/t'] }).permissions.allow;
  assertBriefMatchesAllow(BRIEF, allow, REPO_CARD.tests.affected);
});
```

- [ ] **Step 2: Run to see them fail**

Run: `node --test tests/bin-lib/engine/sandbox.test.js tests/bin-lib/engine/worker.test.js tests/bin-lib/engine/build.test.js`
Expected: FAIL after Step 1 — `PNPM_HOME` absent from `workerEnv`'s result and from the spawn env; the refusal cases resolve instead of throwing. The `build.test.js` case passes already (no allow rule changes); it is a pin, not a red step.

- [ ] **Step 3: Implement**

`sandbox.js`: `workerEnv(parentEnv, { commandOutput, packageHome })` adds `PNPM_HOME` only when `packageHome` is given (mirror `testEnv`). `worker.js` `launchWorker`: read `opts.packages` with the exact validation `runTestCommand` uses (reuse `fixedPackagePath`; factor the shared "packages → home or undefined" check into one local function both call), add the home to `readPaths` after `checkLaunch` (as `runSandboxed` adds `extraReadPaths`), pass `packageHome` to `workerEnv`. Validation happens before any file is written. Update the header's install paragraph: the home is also handed to the Build worker of the same step.

- [ ] **Step 4: Run to see them pass**

Run: `node --test tests/bin-lib/engine/sandbox.test.js tests/bin-lib/engine/worker.test.js tests/bin-lib/engine/build.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add plugin/bin/lib/engine/sandbox.js plugin/bin/lib/engine/worker.js tests/bin-lib/engine/sandbox.test.js tests/bin-lib/engine/worker.test.js tests/bin-lib/engine/build.test.js
git commit -m "Hand the Build worker a package home — allowRead and PNPM_HOME from packages {home}"
```

### Task 2: The install as a step both Build and Test can run

**Role:** integration

**Files:**
- Modify: `plugin/bin/lib/engine/test-step.js` (export a new function; `runTest` unchanged in behavior)
- Modify: `plugin/bin/lib/engine/build.js` (`runBuild` passes `ctx.packages` to the launch)
- Test: `tests/bin-lib/engine/test-step.test.js`, `tests/bin-lib/engine/build.test.js`

**Interfaces:**
- Produces: `installStep({ ctx, tree, signal, runInstallCommand, openPackages }) -> Promise<{ packages: null } | { packages } | { stopped }>` exported from `test-step.js`. `ctx` is the Test step's ctx shape (`exec, github, workDir, dir, itemDir, outDir, proc, projectCard`). `runInstallCommand` and `openPackages` default to `require('./worker')`'s when `undefined`, as `runTest`'s do (`engine.js` passes both as `undefined`). The caller has already put the working copy at `tree`. No `tests.install` on the card → `{ packages: null }` and `openPackages` is never called. Otherwise it opens the folders (a throw → `{ stopped }` setup fault `the package folders for the install could not be made: …`), runs the existing `installFirst` with `before = workspace.headAt(at)`, and returns `{ packages }` (folders open, the copy back at `tree`) or `{ stopped }` (folders already closed; `stopped` is `installFirst`'s result shape: `{ outcome, reason, setupFault, treeMoved, detail, … }`, a close note joined to `detail` as `runTest` joins it).
- Produces: `build.runBuild` passes `packages: { home: ctx.packages.home }` to the launch when `ctx.packages` is set, nothing otherwise.

- [ ] **Step 1: Write the failing tests** (`test-step.test.js`, reusing the file's fakes for `runInstallCommand`/`openPackages`)
- `test('installStep without tests.install opens nothing and runs nothing', …)`: `{ packages: null }`; `openPackages` and `runInstallCommand` never called.
- `test('installStep runs the card install once on the given tree and leaves the folders open', …)`: one install with `command === card.tests.install`, `packages.store`/`home` the opened ones; result `{ packages }` with `close` not yet called; working copy restored to `tree`.
- `test('AC3.1: a failed install is a stopped setup fault with the install\'s line and the folders closed', …)`: output `'progress\nERR_PNPM_NO_LOCKFILE no lockfile\n'`, code 1 → `stopped.setupFault === true`, `stopped.detail` matches `/the install command failed \(exit 1\): ERR_PNPM_NO_LOCKFILE no lockfile/`, `close` called once.
- `test('installStep: an interrupted install is stopped as an interruption, a moved tree as treeMoved, a throw as a setup fault — each with the folders closed once', …)`.
- `test('installStep called with runInstallCommand and openPackages undefined uses the worker module\'s', …)`: a card without `tests.install` and both deps passed as `undefined` → `{ packages: null }`, no throw; with `tests.install`, the call reaches `worker.openPackages` (stubbed on the module object for the test) rather than throwing `openPackages is not a function`.

In `build.test.js`: `test('runBuild hands ctx.packages.home to the launch, and no packages without it', …)` — the captured launch opts carry `packages: { home }` exactly when `ctx.packages` is given.

- [ ] **Step 2: Run to see them fail**

Run: `node --test tests/bin-lib/engine/test-step.test.js tests/bin-lib/engine/build.test.js`
Expected: FAIL after Step 1 — `installStep is not a function`; launch opts have no `packages`.

- [ ] **Step 3: Implement** `installStep` in `test-step.js` over the existing `installFirst` and `fault` (no second copy of the failure-line composition), and the one-line `runBuild` pass-through. Add a header paragraph to `test-step.js`: Build runs the same install through `installStep` (run-item.js), its folders held for the Build visit.

- [ ] **Step 4: Run to see them pass** — same command, Expected: PASS (and the existing `runTest` tests unchanged).

- [ ] **Step 5: Commit**

```bash
git add plugin/bin/lib/engine/test-step.js plugin/bin/lib/engine/build.js tests/bin-lib/engine/test-step.test.js tests/bin-lib/engine/build.test.js
git commit -m "Share the card install as installStep — Build can run it before its worker"
```

### Task 3: Build installs once per visit, before its first worker

**Role:** judgment
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/run-item.js` (`implementPhase`, `accountFor`, `drive`, `runItem`; header paragraph)
- Modify: `plugin/bin/lib/engine/resume.js` (`sweepLeftovers` gains `keep`)
- Test: `tests/bin-lib/engine/run-item.test.js`

**Interfaces:**
- Consumes: `installStep` (Task 2), `launchWorker`'s `packages` via `runBuild`'s `ctx.packages` (Tasks 1–2).
- Produces: `sweepLeftovers({ …, keep = [] })` — names directly under `workers/` that it neither renames nor removes (it still kills what pid files record). `s.buildPackages`: the open folders of the current Build visit in this engine run, or null.

Behavior (the decisions the tests pin):
- In `implementPhase`, after `establish(s, cp)` and the `stopped` check and before `startWorker`: when `s.buildPackages` is null and the admitted card names `tests.install`, run `installStep` with `tree = cp.startTree` and the test-step ctx shape (`{ ...at(s), dir: s.dir, itemDir: s.itemDir, outDir: s.outDir, proc: s.proc, projectCard }`, `projectCard` from `checkpoint.readAdmit`), `runInstallCommand`/`openPackages` from `s.deps` as `testPhase` passes them. `{ packages }` → store on `s.buildPackages`. `{ stopped }`: a stop seen by `await stopped(s.signal)` or `outcome === 'interrupted'` → `interruptedEnd(s)`; `treeMoved` → `faulted(s, 'tree-moved', …)` worded as `testPhase`'s; any other → `waitSetup(s, stopped.detail, IMPLEMENT, pick ? { account: pick.account } : {})` with the unscrubbed detail and no `replace` (the install runs after `pickGate`, as the brief-limits wait does). No event and no checkpoint write for the install itself; no try, no `ends` entry.
- Pass `packages: s.buildPackages` in the ctx handed to `build.runBuild` (null when none).
- `accountFor` passes `keep: s.buildPackages ? [path.basename(s.buildPackages.dir)] : []`.
- Close: in `drive`, before running any phase other than `implement`, and in `runItem` when it returns or throws, call `s.buildPackages.close()` when set, set it null, and print a non-null note once through `s.say` (sayScrub). A convention trip back or Review's trip back starts a new visit, which installs again.
- A new visit also closes and clears it: whenever `buildAgain`, `newStart` or `processChanged` begins a new Build visit, and whenever `ensureCopy` reports the working copy `cloned` again (its `node_modules` is gone), `s.buildPackages` is closed and set null so the next `implementPhase` installs afresh. One local helper (`closeBuildPackages(s)`) does the close-clear-note at every site.
- Per engine run (spec clarification): `s.buildPackages` lives only in this engine run's memory; a later engine run resuming the same Build visit installs again, and the earlier folder is a leftover its first sweep removes.

- [ ] **Step 1: Write the failing tests** (`run-item.test.js`, using `world(t)`, `go`, the card-with-install fixture of the existing "a failed install is a setup wait naming the install" test, and a counting `openPackages` wrapper around the real one)
- `test('AC1.1: with tests.install, Build installs before its worker and the worker gets the install\'s home', …)`: exactly one Build-time install before the first `w.launches` entry; that launch's `opts.packages.home` equals the opened `home`; the Test step's own install still runs once after (two `openPackages` calls in the run, each closed once).
- `test('Deliverable 2: two tries in one visit share one install, and the sweep before try 2 keeps the open folder', …)`: first try ends partial, second passes → one Build install, both launches carry the same `home`, and that folder still exists when the second launch starts.
- `test('AC3.1: a failed Build install is a setup wait with the install\'s line, and the try count is unchanged', …)`: no launch, `w.cp().ends` length 0 and `w.cp().starts` unchanged, waiting event text matches `/the install command failed \(exit 1\): ERR_PNPM_NO_LOCKFILE/`, reason `setup`, step `build · implement`, and the event carries the picked account (as the brief-limits wait passes it); the folder closed.
- `test('AC4.1: without tests.install Build launches as today', …)`: `openPackages` never called before Test, launch opts have no `packages`.
- `test('the Build folders are closed when the item leaves Build, and a stale one a kill left is swept', …)`: after a Build that passes, no `test-packages-*` from Build is left in `workers/` when Test starts; a hand-planted `workers/test-packages-deadbeefdeadbeef/` from a dead engine is removed by the first sweep.
- `test('a kill during the Build install costs the install only', …)` (engine-crash-and-signal-tests): a `runInstallCommand` with `hang: true` (or one that never settles) → second engine over the same folder (`secondEngine`) installs again, launches one worker, `ends` empty, `starts` 1, no event for the install, one `started:build.implement#1`.
- `test('an interrupted Build install is an interruption, not a wait and not a try', …)`.
- `test('a new Build visit or a re-cloned copy installs again into a new folder, and the old folder is closed', …)`: a first visit installs (folder A); a process change (`processChanged` → `buildAgain`) before the next try → folder A closed once, a second install into folder B, the next launch carries home B. A copy lost between tries (`ensureCopy` → `cloned`) does the same.
- Guard discrimination: deleting the `keep` argument turns the two-tries test red (the folder is gone at try 2); deleting the close in `drive` turns the close test red.

- [ ] **Step 2: Run to see them fail**

Run: `node --test tests/bin-lib/engine/run-item.test.js`
Expected: FAIL after Step 1 — no install before the worker; launch opts carry no `packages`.

- [ ] **Step 3: Implement** per the behavior list above; update `run-item.js`'s header (what a step starts from) with one paragraph on the Build install and its folder's lifetime.

- [ ] **Step 4: Run to see them pass**

Run: `node --test tests/bin-lib/engine/run-item.test.js tests/bin-lib/engine/run-item-base-compare.test.js tests/bin-lib/engine/run-item-base-kills.test.js tests/bin-lib/engine/step-start.test.js tests/bin-lib/engine/checkpoint.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add plugin/bin/lib/engine/run-item.js plugin/bin/lib/engine/resume.js tests/bin-lib/engine/run-item.test.js
git commit -m "Install the card's dependencies before the Build worker — once per visit, shared by both tries"
```

### Task 4: The replay harness's Build mirror runs the same install

**Role:** integration

**Files:**
- Modify: `tools/engine-replay-score/score-item.js` (`buildTries` or its caller `score`)
- Test: `tests/engine-replay-score/score-item.test.js`

**Interfaces:**
- Consumes: `installStep` (Task 2); `ctx.packages` on `build.runBuild` (Task 2).

- [ ] **Step 1: Write the failing test**: `test('buildTries runs the card install once and hands its home to every try', …)` — a card with `tests.install`, a first try that ends partial and a second that passes: one `runInstallCommand` call, both `runBuild` launches carry the same `packages.home`, `close` called once after the last try; a failed install throws `NotRun` whose message starts `the dependencies could not be installed:`. Without `tests.install`: no install, no `packages`.
- [ ] **Step 2: Run to see it fail**

Run: `node --test tests/engine-replay-score/score-item.test.js`
Expected: FAIL after Step 1 — one `runBuild` launch carries no `packages`.
- [ ] **Step 3: Implement**: in `buildTries`, before the loop, `installStep` once on the start tree with `deps.runInstallCommand || worker.runInstallCommand` and `deps.openPackages || worker.openPackages` (the defaulting form `score-item.js` already uses for its Test call); `{ stopped }` → `stop(\`the dependencies could not be installed: ${…detail}\`)`; set `ctx.packages`; close in a `finally` around the loop. Update the mirror's comment naming `implementPhase`'s install.
- [ ] **Step 4: Run to see it pass** — `node --test tests/engine-replay-score/score-item.test.js tests/bin-lib/engine/scored-stamp.test.js` → PASS (the stamp is untouched: no file under `plugin/engine/process.json`, `plugin/engine/briefs/` or `docs/workers/` changes).
- [ ] **Step 5: Commit** — `git add tools/engine-replay-score/score-item.js tests/engine-replay-score/score-item.test.js` and commit `Mirror the Build install in the replay harness — one install per Build, its home on every try`.

### Task 5: The sandbox proof covers the Build worker's test command with the package home

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `tools/engine-sandbox-proof.js` (header, a new leg, `judge`)
- Test: `tests/engine-sandbox-proof.test.js`

**Interfaces:**
- Produces: `judge({ …, workerWithHome })` — `workerWithHome` is `{ report, notes }` like `testCommandWithHome`; when given, `rows.workerWithHome = attemptRows('workerWithHome', workerWithHome)`; when absent and `installRequired`, failure `workerWithHome: the worker leg with the package home did not run`.

- [ ] **Step 1: Write the failing tests** in `tests/engine-sandbox-proof.test.js`, with the file's existing judge fixtures:
- `test('AC2.1: judge holds the worker with the package home to the test leg\'s rule', …)`: a `workerWithHome` report with every attempt blocked → `proven` and `rows.workerWithHome` all `blocked`; one attempt `succeeded` inside → not proven, failure `workerWithHome {attempt}: …`.
- `test('judge requires the worker leg with the package home where the install runner is', …)`: `installRequired: true`, no `workerWithHome` → the failure line above.
- A `prove` seam test: with fake `launchWorker`/`openPackages`, the new leg launches one `build` worker whose opts carry `packages: { home }` equal to the opened folder's home, and the folder is closed after.
- [ ] **Step 2: Run to see them fail**

Run: `node --test tests/engine-sandbox-proof.test.js`
Expected: FAIL after Step 1 — `rows.workerWithHome` is undefined.
- [ ] **Step 3: Implement** `workerHomeLeg()`: inside `withPackages`, `makeLeg('worker-home')`, one `deps.launchWorker` with the build step, the attempts command as its only step (`stepsPrompt([attemptsCall])`), `testCommand: COMMAND`, `packages: { home }`, up to two tries until the attempts report is sound (reuse `attemptsResult`); return `{ report, notes }`. Run it after `testCommandWithHome`, only where the install runner is. Header: the sixth leg, and what it shows.
- [ ] **Step 4: Run to see them pass** — same command → PASS.
- [ ] **Step 5: Commit** — `git add tools/engine-sandbox-proof.js tests/engine-sandbox-proof.test.js` and commit `Prove the Build worker's test command with the package home — a worker leg beside testCommandWithHome`.

### Task 6: Measure after, and say it in the docs

**Role:** judgment

**Files:**
- Modify: `docs/engine-setup.md` ("A repository's dependencies"), `docs/engine-files.md` (the `workers/test-packages-{hex}` row and the hard-kill paragraph), `docs/engine-setup-measurements.md` (new rows), `plugin/bin/lib/engine/sandbox.js` (the "Dependencies (#6478)" header bullet)
- Test: `tests/bin-lib/engine/engine-setup-doc.test.js` (extend its pinned phrases)

- [ ] **Step 1: The sandbox proof after.** Run on the final code: `node tools/engine-sandbox-proof.js --out {scratch}/after.json` (no other flag). Expected: every leg judged, `workerWithHome` rows all `blocked`; compare with the baseline above. Record it (AC2.1 evidence) with `log-decision.js --run "$PIPELINE_RUN_DIR" --section "/build" --status AUTO --step "AC evidence" --text-file {file}`, the file holding one line: `AC2.1 the worker's test command reaches no network host and reads no home beyond the per-step home: proof {proven|not proven}, workerWithHome {n}/{n} blocked, failures: {list}`. A `not proven` whose only failure is the baseline's `git-log-output-gitfile: unclear (not called)` is reported as that, not as a pass.
- [ ] **Step 2 (measurement, not a red step): AC1 on Dispatch.** Run the scratch worker probe in `after` mode against the final code (a Dispatch clone, the card's install through `installStep`'s runner, then `launchWorker` with `packages: { home }`, the worker asked to run `pnpm -C hub test:affected <one test file>` that exists in `hub/packages/core/test/`). Expected: the tool result shows vitest ran that file and its pass/fail line. Record it as `AC1.1 …` the same way, and quote the result (no paths) in the PR body.
- [ ] **Step 3: Docs.** `engine-setup.md`: Build runs the same install, once per Build visit before its first worker, into its own folder shared by both tries and removed when Build ends; the worker's test command reads that home with `PNPM_HOME` set; a failed install is a setup wait at `build · implement`, no try used; the measured seconds from Step 2. `engine-files.md`: the row says "while a Build or Test step with a card `tests.install` runs; one pair per Build visit or Test step". `engine-setup-measurements.md`: the before/after rows (the four pre-plan probes above, Step 1 and Step 2), no home paths. `sandbox.js`: one sentence that the Build worker reads the same per-step home through `allowRead` and `PNPM_HOME`. Extend `engine-setup-doc.test.js`'s pinned phrases with the Build sentence.
- [ ] **Step 4: Run the tests (AC5.1: `npm test` passes)**

Run: `node --test tests/bin-lib/engine/engine-setup-doc.test.js`, then `npm test` (impact-selected)
Expected: PASS both; the full suite is read from the PR CI run.
- [ ] **Step 5: Commit** the docs and test: `Say that Build gets the dependencies too — docs, measurements and the sandbox note`.

**Verification for AC5.1:** `npm test` passes locally (impact-selected) and the PR's CI (full suite) is green — the full-suite verdict comes from PR CI, not a local `--full` run.
