# Engine Test-step CI Job Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Run the project card's baseline test command on every PR the way the engine's Test step runs it (standalone clone at an engine-length item folder, through `runTestCommand` under the macOS Seatbelt profile) and fail the job on its verdict.

**Architecture:** A thin maintainer CLI, `tools/engine-test-step-ci.js`, clones the checkout into the folder `checkpoint.js`'s `itemDir` returns under a padded temp engine folder, then calls `worker.js`'s `runTestCommand` and maps the result to an exit code. A new `macos-latest` workflow runs it on every `pull_request`. All seams are injected so the tests run on every platform.

**Tech Stack:** Node (CommonJS, built-ins only), `node --test`, GitHub Actions.

**Spec:** `.claude-tweaks/pipelines/2026-12-12T111955-spec-6946/work/6946-spec.md` (record #6946)

**Scope keywords:** engine-test-step

## Global Constraints

- Built-in Node modules only; no npm dependencies (package.json has none). Must run on Node 20 (the repo's CI Node) and Node 22 (the workflow's).
- The tool reaches the sandbox only through `require('../plugin/bin/lib/engine/worker').runTestCommand`. `grep -n "seatbeltProfile\|sandbox-exec" tools/engine-test-step-ci.js` may find comments only.
- `ITEM_FOLDER_MIN` is a named exported constant, value `71` (the maintainer's real item folder length).
- Exit codes: `0` only on outcome `passed` with no failing-tests totals line; `1` on `failed` (reason not `launch-error`), `interrupted` or `ceiling`, or a `passed` result whose output holds a line matching `/^\s*(?:#|ℹ) fail ([1-9]\d*)\s*$/m` (the TAP or spec reporter's totals line); `2` on a setup fault (sandbox unavailable or any error `runTestCommand` throws, result reason `launch-error`, clone failed, card unreadable) or bad usage. An unwritable `--log` file is reported on stderr and turns exit `0` into `2`; it never changes a `1` (the test verdict wins). Each non-zero exit writes one line on stderr saying why.
- The failing-totals check only ever turns a pass red, never a failure green: `.claude/skills/node-test-output-evidence/SKILL.md` — "A display-only reader can afford a misread. A reader whose output gates a pass cannot." A misread here can only fail the job, so it stays fail-closed (spec `## Planning Decisions`).
- Governing skills: `windows-checkout-test-parity` — "The usual fix is to split on `/\r?\n/` or write `\r?\n` in the regex." The workflow and docs tests normalize the text they read with `.replace(/\r\n/g, '\n')` before matching. `headless-worker-launch` does not apply: this change consumes `runTestCommand` and changes nothing a test command may do. `post-merge-workflow-live-probe` does not apply: the workflow triggers on `pull_request`, so this PR's own run proves it.
- Workflow: `runs-on: macos-latest`; triggers `pull_request` (no `paths`/`paths-ignore`) and `workflow_dispatch`; workflow-level `permissions: contents: read` and no job-level `permissions:`; checkout `persist-credentials: false`, `fetch-depth: 0`; Node 22; `timeout-minutes: 60`; `concurrency` per ref with `cancel-in-progress: true`; no `GH_TOKEN`.
- Do not modify `tools/engine-sandbox-proof.js`, `plugin/bin/lib/engine/**`, `.github/workflows/test.yml` or `.github/workflows/macos-release-check.yml`.
- Commit tests only where the task asks for them or the repo already keeps tests for this kind of change, sized like the neighboring test files; scratch checks stay scratch. Touch only what the task requires — a pre-existing bug you notice is a follow-up to report, not a fix to fold in, unless the task cannot work without it. Don't reformat or "improve" adjacent code; edit in place rather than rewrite when the result is the same.

## Review Focus

1. A mkdtemp root already longer than the target: no pad is added, and the item folder is simply longer (never truncated). Test: `engineDirFor` with a 100-character root.
2. `runTestCommand` throws (e.g. `SANDBOX_UNAVAILABLE` on Linux): exit 2, the temp tree is still removed, stderr names the error. Test in Task 1.
3. `--log` names a file that cannot be written: after a passed run exit 2, after a failed run exit 1; the reason is on stderr either way. Tests in Task 1.
4. A cancelled run (SIGINT/SIGTERM) aborts the child via the signal and removes the temp tree; the outcome `interrupted` maps to 1. Test: injected result with outcome `interrupted`.
5. The source checkout's HEAD is detached (CI's PR merge commit): the clone checks out the source's `HEAD` sha detached, not the clone's default branch. Test: the recorded git calls include `checkout --detach <sha from rev-parse>`.

---

### Task 1: The CI driver `tools/engine-test-step-ci.js`

**Review risk:** high

**Files:**
- Create: `tools/engine-test-step-ci.js`
- Test: `tests/engine-test-step-ci.test.js`

**Interfaces:**
- Consumes: `runTestCommand(opts)` from `plugin/bin/lib/engine/worker.js` — opts used: `{ command, workingCopy, commandOutput, silence, outDir, engineDir, signal, env }`; resolves `{ outcome: 'passed'|'failed'|'interrupted'|'ceiling', reason: string|null, code: number|null, signal, output: string, cut, detail: string|null }`; throws on a setup fault (`err.code === 'SANDBOX_UNAVAILABLE'` when no sandbox). `itemDir(dir, repoName, number)` from `plugin/bin/lib/engine/checkpoint.js`. `parseProjectCard(text).tests.baseline` and `loadProcess().worker.silence` from `plugin/bin/lib/engine/shapes.js`.
- Produces (exports): `ITEM_FOLDER_MIN = 71`, `REPO_NAME = 'claude-tweaks'`, `ITEM_NUMBER = 1000` (fixed four-digit stand-in), `COMMAND_OUTPUT = 2000000`, `engineDirFor(root: string, min?: number) -> { engineDir: string, item: string }`, `exitCodeFor(result) -> 0|1|2`, `parseArgs(argv) -> { command: string|null, log: string|null, help: boolean } | null` (null = usage error), `defaultDeps() -> deps`, `run(argv: string[], deps?) -> Promise<number>` (the exit code; never calls `process.exit`). The `require.main === module` block wires an `AbortController` to SIGINT/SIGTERM, awaits `run`, and sets `process.exitCode`. Slice 4 parts 7–8 will reuse `run` and `engineDirFor`.
- deps shape: `{ runTestCommand, git(args: string[]) -> Promise<string> (stdout, rejects on non-zero), readCard() -> string, loadProcess, mkdtemp() -> string (real path), rm(dir), writeFile(path, text), now() -> ms, stdout(text), stderr(text), source: string (checkout to clone, default the repo root), env, signal }`.

- [ ] **Step 1: Write the failing tests** in `tests/engine-test-step-ci.test.js` (header comment: nothing here starts a process; every seam is injected). A `fakeDeps(over)` helper builds deps with a recording `git` (returns `'abc123\n'` for `rev-parse`), a real `fs.mkdtempSync` root via `tests/helpers/tmp-dir.js`, a recording `runTestCommand`, and captured stdout/stderr. Tests:
  - `AC1.3: the tool's code names no profile` reads `tools/engine-test-step-ci.js`, strips `//` comment lines, and asserts no `seatbeltProfile` or `sandbox-exec` remains.
  - `AC1.2: the default runner is worker.js's runTestCommand`: `assert.equal(defaultDeps().runTestCommand, require('../plugin/bin/lib/engine/worker').runTestCommand)`.
  - `AC2.1 AC2.2: with no --command the card's tests.baseline runs`: `readCard` returns a card fixture whose `tests.baseline` is `npm test -- --full --exclude-from x.txt`; the runner's `opts.command` equals that. A second card with `tests.baseline: echo other` yields `echo other`.
  - `--command overrides the card`: `opts.command === 'echo hi'` and `readCard` is not called.
  - `AC3.1 AC3.2 AC3.3: the working copy is <itemDir>/work and the item folder reaches ITEM_FOLDER_MIN`: `opts.workingCopy === path.join(opts.outDir, 'work')`, `opts.outDir === itemDir(opts.engineDir, 'claude-tweaks', 1000)`, `opts.outDir.length >= 71`; the closing stdout line contains `item folder ${opts.outDir.length} characters`.
  - `engineDirFor pads a short root and leaves a long one`: `engineDirFor('/t').item.length === 71` and `.item === itemDir(.engineDir, 'claude-tweaks', 1000)`; for a root exactly 1 character short of needing no pad, the item is `72` characters (the pad part is at least one character, so a 1-character shortfall gives `min + 1`); for a 100-character root, `engineDir === path.join(root, '.claude-tweaks', 'engine')` (no pad).
  - `AC3.1: the clone is standalone and detached at the source HEAD`: recorded git calls include `['clone', '--quiet', '--no-hardlinks', source, <item>/work]`, `['-C', source, 'rev-parse', 'HEAD']` and `['-C', <item>/work, 'checkout', '--quiet', '--detach', 'abc123']`.
  - `AC6.1 AC6.2 AC6.3 AC6.4: exit codes` (one `test` per mapping, so reverting one mapping turns exactly its test red): `passed` → 0; `failed` (reason null) → 1; `interrupted` → 1; `ceiling` → 1; `failed` with reason `launch-error` → 2; `passed` with output containing `# fail 3` → 1; `passed` with output containing `ℹ fail 2` → 1; `passed` with `# fail 0` → 0; passed run with `--log` to `<tmp>/missing-dir/out.log` → 2; failed run with that `--log` → 1; runner throws `Object.assign(new Error('the sandbox is not available'), { code: 'SANDBOX_UNAVAILABLE' })` → 2; `git` rejects on clone → 2 and the runner is never called; `--bogus` → 2; `--help` → 0 with usage on stdout. Each non-zero case asserts stderr is non-empty.
  - `output is printed and --log writes it`: result output `'not ok 1 - x\n# fail 1\n'` appears on stdout before the closing line; with `--log <tmp>/out.log` the file holds the output and the closing line.
  - `the temp tree is removed on success and on a thrown error`: the `mkdtemp` root no longer exists after `run` resolves, for a passed result and for a runner that throws.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test tests/engine-test-step-ci.test.js`
Expected: FAIL with `Cannot find module '../tools/engine-test-step-ci'`

- [ ] **Step 3: Implement `tools/engine-test-step-ci.js`**

Header comment in the style of `tools/engine-sandbox-proof.js`: what it runs, usage line `node tools/engine-test-step-ci.js [--command <cmd>] [--log <file>]`, why a standalone clone and an engine-length folder (linked worktree's gitfile points outside the profile; ~234-char paths hit ENAMETOOLONG), the exit codes, and `Seam: run(argv, deps)`. `engineDirFor`: `base = path.join(root, '.claude-tweaks', 'engine')`; if `itemDir(base, REPO_NAME, ITEM_NUMBER).length < min`, insert one path part of `'p'.repeat(k)` between `root` and `.claude-tweaks`, with `k = max(1, shortfall - 1)` so the item folder is at least `min` characters (exactly `min` except for a 1-character shortfall, which gives `min + 1`). `run`: parse args; resolve the command (card read only without `--command`; a card error is exit 2); `root = deps.mkdtemp()`; in `try/finally` (finally: `deps.rm(root)`): build the folders, `mkdir -p` the item folder, clone, rev-parse, checkout; call `deps.runTestCommand({ command, workingCopy, commandOutput: COMMAND_OUTPUT, silence: deps.loadProcess().worker.silence, outDir: item, engineDir, signal: deps.signal, env: deps.env })`; print `result.output`, then (if `result.detail`) the detail on stderr, then the closing line `engine-test-step: <outcome> (reason <reason|none>), exit <code|none>, <seconds>s, item folder <n> characters`; write the log file when asked; return `exitCodeFor(result)` with a one-line stderr reason when non-zero. `defaultDeps`: `git` via `child_process.execFile('git', args)` promisified, `mkdtemp` = `fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ets-')))`, `rm` = `fs.rmSync(dir, { recursive: true, force: true })`, `source` = repo root (`path.join(__dirname, '..')`), `readCard` reads `<source>/.claude-tweaks/project-card.yml`.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `node --test tests/engine-test-step-ci.test.js`
Expected: PASS, 0 failures

- [ ] **Step 5: Confirm the sandbox is reached only through runTestCommand (AC1.3)**

Run: `grep -n "seatbeltProfile\|sandbox-exec" tools/engine-test-step-ci.js`
Expected: no line, or comment lines only
Control (the grep can match): `grep -c "seatbeltProfile" plugin/bin/lib/engine/worker.js` prints a number above 0.

- [ ] **Step 6: Commit**

```bash
git add tools/engine-test-step-ci.js tests/engine-test-step-ci.test.js
git commit -m "Add tools/engine-test-step-ci.js — run the card's baseline the way the engine's Test step does (#6946)"
```

### Task 2: The `engine-test-step` workflow and its docs

**Files:**
- Create: `.github/workflows/engine-test-step.yml`
- Test: `tests/engine-test-step-ci.test.js` (append workflow tests to Task 1's file)
- Modify: `docs/plugin-structure.md` (tools list, after the `engine-sandbox-proof.js` entry on line ~196)
- Modify: `docs/engine-setup.md` (near the sandbox-proof text, line ~187-190)
- Modify: `docs/REGISTRY.md` (the `docs/engine-setup.md` row, line ~26: append two sources)

**Interfaces:**
- Consumes: Task 1's CLI: `node tools/engine-test-step-ci.js --log <file>`, exit 0/1/2.
- Produces: the job id `engine-test-step` (the name a later required check uses).

- [ ] **Step 1: Write the failing workflow tests** (append to `tests/engine-test-step-ci.test.js`; read the file as text, no YAML library):
  - `AC1.1: the job runs the tool on macos-latest`: text matches `/^  engine-test-step:$/m`, `/runs-on: macos-latest/`, `/node tools\/engine-test-step-ci\.js --log "\$RUNNER_TEMP\/engine-test-step\.log"/`, `/node-version: 22/`, `/timeout-minutes: 60/`.
  - `AC4.1: it runs on every pull request`: matches `/^  pull_request:/m` (or `/^on:[\s\S]*pull_request/m`) and `/workflow_dispatch/`; does NOT match `/^\s*paths(-ignore)?:/m`.
  - `AC5.1: its token is read-only`: exactly one `/^\s*permissions:/m` match, at column 0, followed by `  contents: read` and nothing else in that block; matches `/persist-credentials: false/` and `/fetch-depth: 0/`; does not match `/GH_TOKEN/`.
  - `it uploads the log whatever the outcome`: matches `/if: always\(\)/` and `/actions\/upload-artifact@/`; `concurrency` block has `cancel-in-progress: true`.
  - `AC9.1: the docs name the tool`: `docs/plugin-structure.md` contains `engine-test-step-ci.js (#6946`; `docs/engine-setup.md` contains `engine-test-step`; the `docs/engine-setup.md` row of `docs/REGISTRY.md` contains both `tools/engine-test-step-ci.js` and `.github/workflows/engine-test-step.yml`.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test tests/engine-test-step-ci.test.js`
Expected: FAIL with `ENOENT` on `.github/workflows/engine-test-step.yml`

- [ ] **Step 3: Write `.github/workflows/engine-test-step.yml`**

Copy the action versions, `GIT_AUTHOR_*`/`GIT_COMMITTER_*` env (name `ci`, email `ci@invalid.example`) and artifact step shape from `.github/workflows/macos-release-check.yml`'s `suite` job. One job `engine-test-step`, `name: engine Test step (macos-latest)`. `concurrency: { group: engine-test-step-${{ github.ref }}, cancel-in-progress: true }`. Steps: checkout (`fetch-depth: 0`, `persist-credentials: false`), setup-node 22, `node tools/engine-test-step-ci.js --log "$RUNNER_TEMP/engine-test-step.log"` (`shell: bash`), upload-artifact `engine-test-step-log` with `if: always()`, `retention-days: 7`, `if-no-files-found: warn`. Header comment: what it proves (the card's `tests.baseline` passes under the engine's Seatbelt profile and reduced env at an engine-length item folder, via `runTestCommand` — a profile change is picked up automatically); what it does not (the loopback and setuid-`ps` suites the card excludes — `test.yml` runs them); why no `paths:` filter (a skipped path-filtered workflow leaves a required check waiting); that making it a required check is a repository setting a human makes once `main` is green under it; that every push cancels the run in progress.

- [ ] **Step 4: Add the docs**
  - `docs/plugin-structure.md`: after the `engine-sandbox-proof.js (#6383 — …)` entry, add `engine-test-step-ci.js (#6946 — \`node tools/engine-test-step-ci.js [--command <cmd>] [--log <file>]\` runs the project card's \`tests.baseline\` the way the engine's Test step does: a standalone clone at an engine-length item folder (at least 71 characters) through \`runTestCommand\`, under the macOS Seatbelt profile; prints the output and one closing line; exit 0 passed, 1 failed or interrupted, 2 a setup fault or usage; run by .github/workflows/engine-test-step.yml on every pull request; tests in tests/engine-test-step-ci.test.js),` matching the list's comma-separated style.
  - `docs/engine-setup.md`: one sentence after the `node tools/engine-sandbox-proof.js` block: CI's `engine-test-step` job now runs the card's baseline command under the profile on every pull request (`tools/engine-test-step-ci.js`), so a change that breaks the Test step goes red at its own pull request.
  - `docs/REGISTRY.md`: append `, \`tools/engine-test-step-ci.js\`, \`.github/workflows/engine-test-step.yml\`` to the `docs/engine-setup.md` row's source list.

- [ ] **Step 5: Run the tests to verify they pass**

Run: `node --test tests/engine-test-step-ci.test.js`
Expected: PASS, 0 failures

Proof(auth): the `its token is read-only` test asserts the workflow's only `permissions:` key is the top-level block holding exactly `contents: read`, no job widens it, checkout sets `persist-credentials: false`, and the file names no `GH_TOKEN`; `runTestCommand` additionally applies `testEnv`, so no token in the runner env reaches the tests.

- [ ] **Step 6: Commit**

```bash
git add .github/workflows/engine-test-step.yml tests/engine-test-step-ci.test.js docs/plugin-structure.md docs/engine-setup.md docs/REGISTRY.md
git commit -m "Add the engine-test-step workflow — run the baseline under the engine's sandbox on every PR (#6946)"
```

### After the tasks (orchestrator, not a subagent task)

Waived AC7.1: a live-CI or PR-body criterion, done by the orchestrator after the push (below); no unit test can show it.
Waived AC7.2: a live-CI or PR-body criterion, done by the orchestrator after the push (below); no unit test can show it.
Waived AC8.1: a live-CI or PR-body criterion, done by the orchestrator after the push (below); no unit test can show it.
Waived AC8.2: a live-CI or PR-body criterion, done by the orchestrator after the push (below); no unit test can show it.
Waived AC8.3: a live-CI or PR-body criterion, done by the orchestrator after the push (below); no unit test can show it.
Waived AC8.4: a live-CI or PR-body criterion, done by the orchestrator after the push (below); no unit test can show it.
Waived AC10.1: a live-CI or PR-body criterion, done by the orchestrator after the push (below); no unit test can show it.

- Push; read `engine-test-step` on this PR's final head (AC8). A red result caused only by #6988's four `tests/bin-lib/engine/end.test.js` tests is expected; anything else is investigated.
- Throwaway-branch proof (spec Deliverable 5, AC7): only after `engine-test-step` is green on a base that passes (this branch updated from `main` once #6988 has merged), record that green run's URL, then from this branch add a real `/bin/ps` call to one test outside `tests/sandbox-refused-suites.txt`, push to a throwaway branch, open a draft PR, record the red run URL and the EPERM line, close the PR and delete the branch. Quote both in this record's PR body.
- PR body (AC10): slice 4's parts 7–8 ("Engine check command", "Engine sandbox check in claude-tweaks") should build on `tools/engine-test-step-ci.js`; recommend making `engine-test-step` a required check once `main` is green under it; merge after #6988.
