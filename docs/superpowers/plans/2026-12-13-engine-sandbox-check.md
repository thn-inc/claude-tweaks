# Engine Sandbox Check in claude-tweaks Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn `.github/workflows/engine-test-step.yml` into the required `engine sandbox (macOS)` check that calls `node plugin/bin/engine.js sandbox` on every pull request, on main after each merge and once a day, and holds no test list or sandbox rule of its own.

**Architecture:** The workflow stays thin: the command (#7003) decides what runs and what counts. Two inline bash steps carry the only state the command cannot read itself: the release of main's last green run, looked up with a read-only token and passed as `--last-green`, and, on main after a green run, the release the command printed, uploaded as the `engine-release` artifact. The wrapper `tools/engine-test-step-ci.js` loses its only caller and is retired with its test (plan review, Reading B; noted in the PR body). A shape test reads the workflow as text and also runs its two bash steps against a fake `gh` and fixture output.

**Tech Stack:** GitHub Actions YAML, bash, Node 22 `node --test`.

**Spec:** `.claude-tweaks/pipelines/2026-12-13T043506-spec-7004/work/7004-spec.md` (record #7004)

Scope keywords: engine-test-step, engine-test-step-ci, engine Test step (macos-latest)

## Global Constraints

- The job keeps the id `engine-test-step` and takes the display name `engine sandbox (macOS)`, exactly; no `engine-sandbox.yml` is added.
- Triggers: `pull_request` (no `paths`/`branches` filter), `push` to `main`, `schedule` with `cron: '17 4 * * *'`, `workflow_dispatch`.
- Permissions exactly `contents: read` and `actions: read`; no job asks for a write permission.
- Concurrency group `engine-test-step-${{ github.event_name }}-${{ github.ref }}`, `cancel-in-progress: ${{ github.event_name == 'pull_request' }}` (plan review, Reading A: the literal stays; an in-progress run on main is never cancelled, but a pending one may be superseded by a newer merge's run, which tests a main containing the older merge — Task 3's doc says so).
- Keep: `runs-on: macos-latest`, checkout with `fetch-depth: 0` and `persist-credentials: false`, Node 22, `timeout-minutes: 120`, the always-uploaded `engine-test-step-log` artifact.
- The run line is `node plugin/bin/engine.js sandbox --log "$RUNNER_TEMP/engine-test-step.log"`, plus `--last-green <release>` when one was found. No `--exclude-from`, no `sandbox-exec`, no test file, no `npm test`, `run-tests.js`, `node --test` or `tools/engine-test-step-ci.js` anywhere in the workflow.
- Lookup: `gh run list --workflow engine-test-step.yml --branch main --status success --limit 20 --json databaseId,event`, taking the first run whose event is not `pull_request` (build ruling: a fork's pull request from a branch named `main` matches `--branch main` but never uploads), then `gh run download <id> --name engine-release` giving `engine-release.txt` with one line. A missing, expired or unreadable artifact or a failed `gh` call means no `--last-green`; the lookup step never fails the job.
- Upload condition exactly `success() && github.ref == 'refs/heads/main'`; the release is taken from the command's first stdout line `engine sandbox (macOS) · engine {release} - passed` by that fixed pattern.
- A test the sandbox refuses is rewritten or listed under a known cause; the sandbox is never widened. A flaky test is fixed, never listed.
- Public repository: no local paths, account names or e-mail addresses in any committed text (`tests/bin-lib/engine/engine-setup-doc.test.js` scans the doc).
- Governing skill `windows-checkout-test-parity` (the shape test reads tracked text): "A Windows checkout with Git's default `core.autocrlf=true` therefore reads every tracked text file with `\r\n` line endings" — the shape test normalizes `\r\n` to `\n` before matching, and its bash-running tests skip on win32.
- Governing skill `post-merge-workflow-live-probe`: the `push` and `schedule` paths run only after the merge; they are proven on main right after it (recorded for the orchestrator in the PR body — this run does not merge).
- Governing skill `headless-worker-launch` (names `tools/engine-test-step-ci.js`): its sentence about the tool is rewritten to name `plugin/bin/lib/engine/sandbox-check.js` alone as the launch site; no rule changes.

The risk proof for the record's kept flag lives in Task 1.

## Review Focus

- A fork's pull request (restricted token): `gh run list` fails; the job must still run the command, with no `--last-green`. Pinned in Task 1 (fake `gh` exits 1).
- An artifact holding junk (a path, a shell metacharacter, two lines): only a version-shaped first line is used. Pinned in Task 1.
- A red run on main: no `engine-release` upload, so the next PR compares against the last green release. Pinned by the upload condition literal in Task 1.
- A run on main whose stdout lacks the verdict line: the release step fails rather than uploading an empty release. Pinned in Task 1.
- A rename of the job display name after it is required orphans the branch rule: the literal is pinned (Task 1) and the doc says so (Task 3).

---

### Task 1: The workflow and its shape test

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `.github/workflows/engine-test-step.yml`
- Create: `tests/engine-sandbox-workflow.test.js`
- Test (read-only, run in Step 4 for AC9.1): `tests/verify-scope-declaration.test.js`

**Interfaces:**
- Produces: workflow steps with `id: last-green` (writes `release=<value or empty>` to `$GITHUB_OUTPUT`), the sandbox run step (writes stdout to `$RUNNER_TEMP/engine-sandbox.out` via `tee`), and an `id: release` step that writes `$RUNNER_TEMP/engine-release.txt`. Step names: `Read the release of main's last green run`, `Run the engine sandbox check`, `Take the release this run used`.

Proof(auth): the workflow's token is `contents: read` + `actions: read` only (the shape test fails on any `write` permission), the checkout keeps `persist-credentials: false`, `GH_TOKEN` appears only in the lookup step's `env` (the shape test fails if the sandbox run step or the job carries it), and the artifact's release text reaches the run step only through `env` after a version-pattern check, never through a `${{ }}` expression spliced into a script (the shape test fails on `${{ steps.` inside a `run:` block).

- [ ] **Step 1: Write the failing shape test** `tests/engine-sandbox-workflow.test.js`. Read the workflow with `readText` (`tests/helpers/read-skill`) and `.replace(/\r\n/g, '\n')`. Helper `stepRun(text, name)` returns the `run: |` block of the step whose `- name:` is `name` (dedented). Tests, named with clause ids:
  - `AC1.1: engine-test-step.yml is the only workflow that runs engine.js sandbox, and no engine-sandbox.yml exists` — scan every `.github/workflows/*.yml`; exactly one file contains `engine.js sandbox`; `engine-sandbox.yml` absent.
  - `AC1.2: the job engine-test-step is named engine sandbox (macOS), runs on macos-latest, and runs on pull_request (no paths or branches), push to main, one daily schedule and workflow_dispatch` — match `/^  engine-test-step:\n    name: engine sandbox \(macOS\)$/m`, `runs-on: macos-latest`; the `on:` block equals exactly `on:\n  pull_request:\n  push:\n    branches: [main]\n  schedule:\n    - cron: '17 4 * * *'\n  workflow_dispatch:\n`; no `paths`/`paths-ignore`/`branches-ignore` key anywhere; exactly one `- cron:`.
  - `AC1.3 / AC3.1: the shape test pins the job name, concurrency, upload condition and cron as literals` — literal `includes` of `name: engine sandbox (macOS)`, `group: engine-test-step-${{ github.event_name }}-${{ github.ref }}`, `cancel-in-progress: ${{ github.event_name == 'pull_request' }}`, `if: success() && github.ref == 'refs/heads/main'` (on both the release step and the `engine-release` upload: count 2), `cron: '17 4 * * *'`.
  - `AC2.1 / AC2.2: the workflow calls node plugin/bin/engine.js sandbox and holds no list, sandbox rule or other suite runner` — contains `node plugin/bin/engine.js sandbox --log "$RUNNER_TEMP/engine-test-step.log"`; no line matches `--exclude-from`, `sandbox-exec`, `\.test\.js`, `npm test`, `run-tests\.js`, `node --test`, `tools/engine-test-step-ci\.js`. Control: each forbidden string appended to the text as a `run:` line is caught (one assertion per string).
  - `AC4.1 / AC4.2: permissions are exactly contents: read and actions: read, and no job asks for write` — one `permissions:` block, equal to `permissions:\n  contents: read\n  actions: read\n` followed by a non-indented line; no `: write` anywhere. `GH_TOKEN` occurs exactly once, inside the lookup step; no `${{ steps.` inside any `run:` block.
  - `kept facts: checkout fetch-depth 0 and persist-credentials false, Node 22, timeout 120, the log uploaded always` — the four pins from the retired `tests/engine-test-step-ci.test.js` (`fetch-depth: 0`, `persist-credentials: false`, `node-version: 22`, `timeout-minutes: 120`, the `engine-test-step-log` upload with `if: always()`).
  - `AC5.2: the lookup passes main's last green release, and none when there is no earlier green run or gh fails` (skip on win32) — run `stepRun(text, "Read the release of main's last green run")` under `bash -eo pipefail` with `PATH` led by a temp dir holding a fake `gh` script, `RUNNER_TEMP` and `GITHUB_OUTPUT` in a temp dir, `GITHUB_REPOSITORY=o/r`. Cases (each: exit 0, the `GITHUB_OUTPUT` file's `release=` line): list prints `4711` and download writes `6.196.0` → `release=6.196.0`; list prints nothing → `release=`; list exits 1 → `release=`; download exits 1 → `release=`; artifact line `6.196.0; rm -rf x` → `release=`; artifact `v6.196.0` → `release=v6.196.0`. The fake `gh` records its argv; assert the list call is `run list --repo o/r --workflow engine-test-step.yml --branch main --status success --limit 1 --json databaseId --jq .[0].databaseId // empty` and the download is `run download 4711 --repo o/r --name engine-release --dir <RUNNER_TEMP>/last-green`.
  - `AC5.1: a green run's first line gives the uploaded release, and a run with no verdict line fails the step` (skip on win32) — run `stepRun(text, 'Take the release this run used')` with `$RUNNER_TEMP/engine-sandbox.out` = `engine sandbox (macOS) · engine 6.196.0 - passed\n  main has no earlier green run of this check\n` → exit 0, `engine-release.txt` = `6.196.0\n`; with the verdict on line 2 → non-zero; with `- failed` → non-zero. Also assert the run step's script passes `--last-green "$LAST_GREEN"` only when `LAST_GREEN` is non-empty (run it with a fake `node` that prints its argv as the verdict line source: argv with `LAST_GREEN=6.1.0` ends `--last-green 6.1.0`; with it empty holds no `--last-green`).

- [ ] **Step 2: Run it to see it fail.** Run: `node --test tests/engine-sandbox-workflow.test.js` Expected: FAIL (job name, triggers, run line).

- [ ] **Step 3: Rewrite `.github/workflows/engine-test-step.yml` in place.** Header comment: what it proves (the command's verdict under the sandbox), that the workflow only calls the command and holds no test list or sandbox rule, that `engine sandbox (macOS)` is the required check's name and renaming the workflow or job orphans it, the no-paths-filter reason, and the main/schedule runs and the release artifact. Steps in order: checkout (unchanged), setup-node 22 (unchanged), `Read the release of main's last green run` (`id: last-green`, `shell: bash`, `env: GH_TOKEN: ${{ github.token }}`; every `gh` call guarded so the step always exits 0; validates the first line against `^v?[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?$`; writes `release=$release` to `$GITHUB_OUTPUT`), `Run the engine sandbox check` (`shell: bash`, `env: LAST_GREEN: ${{ steps.last-green.outputs.release }}`; builds an `args` array, runs `node plugin/bin/engine.js sandbox --log "$RUNNER_TEMP/engine-test-step.log" "${args[@]}" | tee "$RUNNER_TEMP/engine-sandbox.out"`; bash's `-eo pipefail` keeps the command's exit code), `Take the release this run used` (`id: release`, the upload condition; `sed -n -E '1s/^engine sandbox \(macOS\) · engine ([^ ]+) - passed$/\1/p'` into `engine-release.txt`, then `[ -s ... ]` or exit 1 with a one-line reason), `actions/upload-artifact@v7` `engine-release` (the upload condition, `path: ${{ runner.temp }}/engine-release.txt`, `retention-days: 90`, `if-no-files-found: error`), then the log upload (unchanged, `if: always()`). Keep the `env:` git identity block and its comment.

- [ ] **Step 4: Run the shape test and the workflow-scan suites.** Run: `node --test tests/engine-sandbox-workflow.test.js tests/verify-scope-declaration.test.js tests/merge-verification-workflow-shape.test.js` Expected: PASS (AC9.1).

- [ ] **Step 5: Commit** `.github/workflows/engine-test-step.yml tests/engine-sandbox-workflow.test.js` — "Call engine sandbox from engine-test-step — the required engine sandbox (macOS) check". The controller pushes right after this task so the changed workflow's first run starts (Task 4 reads it).

### Task 2: Retire tools/engine-test-step-ci.js

**Role:** integration

**Files:**
- Delete: `tools/engine-test-step-ci.js`
- Delete: `tests/engine-test-step-ci.test.js`
- Modify: `plugin/bin/lib/engine/sandbox-check.js` (header comment lines 3-4 only)
- Modify: `docs/plugin-structure.md` (the `sandbox-check.js` entry's "`tools/engine-test-step-ci.js` wraps it" clause)
- Modify: `docs/REGISTRY.md` (the `docs/engine-setup.md` row: drop the tool, keep `.github/workflows/engine-test-step.yml`)
- Modify: `.claude/skills/headless-worker-launch/SKILL.md` (line 75's tool sentence)
- Modify: `docs/journeys/check-a-change-under-the-engine-sandbox-7003.md`
- Modify: `docs/journeys/read-a-red-engine-test-step-6946.md`
- No change: `tests/bin-lib/engine/test-step.test.js` (Check B hit on its `engine-test-step-` temp-dir prefix; unrelated)
- Test: `tests/engine-sandbox-workflow.test.js`

**Interfaces:** Consumes Task 1's step and job names.

- [ ] **Step 1: Add the failing test** `retired: nothing names tools/engine-test-step-ci.js, and the registry row still names the workflow` to `tests/engine-sandbox-workflow.test.js`: `tools/engine-test-step-ci.js` does not exist; none of the files in this task's Modify list contains `engine-test-step-ci`; the REGISTRY `docs/engine-setup.md` row includes `.github/workflows/engine-test-step.yml`.
- [ ] **Step 2: Run it.** `node --test tests/engine-sandbox-workflow.test.js` Expected: FAIL.
- [ ] **Step 3: Delete the two files and edit the references.** The journeys: `read-a-red-engine-test-step-6946.md` names the job `engine sandbox (macOS)`, the step `node plugin/bin/engine.js sandbox --log "$RUNNER_TEMP/engine-test-step.log"`, drops the tool's own `engine-test-step: running engine sandbox in` line (the job log starts at the verdict line), and its step 3 reproduces with `node plugin/bin/engine.js sandbox --log {file}` (or `--command`); its `files:` frontmatter swaps the tool for `plugin/bin/lib/engine/sandbox-check.js` when not already listed. Keep the history lines ("Created during the build of #6946…") as history, adding one sentence that #7004 retired the wrapper. `check-a-change-…-7003.md`: drop the tool from `files:` and from its Action line (point at the CI job `engine sandbox (macOS)` instead). Leave the `onClone` seam in `sandbox-check.js` alone (its own test uses it); change only the comment.
- [ ] **Step 4: Run.** `node --test tests/engine-sandbox-workflow.test.js tests/bin-lib/engine/sandbox-check.test.js` Expected: PASS.
- [ ] **Step 5: Commit** the deletions and edits by explicit path — "Retire tools/engine-test-step-ci.js — the workflow calls engine sandbox itself".

### Task 3: docs/engine-setup.md — the required check

**Role:** integration

**Files:**
- Modify: `docs/engine-setup.md` (line ~213's CI paragraph, "The sandbox check" section's tool mentions at ~219 and ~240, new section)
- Modify: `tests/bin-lib/engine/engine-setup-doc.test.js`

- [ ] **Step 1: Write the failing doc test** `#7004: the engine sandbox check section says what the check runs, that it is required from its merge, the way back, and why the name is pinned`: section `## The engine sandbox check` exists right after `## The sandbox check` and includes `engine sandbox (macOS)`, `node plugin/bin/engine.js sandbox`, `--last-green`, `engine-release`, `required`, `not required`, `never by widening the sandbox`, `orphans`, `superseded`, `tests/engine-sandbox-workflow.test.js`, `### The first run`; `scanForPersonal(body)` is empty. In the existing `describe engine sandbox` test, replace the word `'engine-test-step: running engine sandbox in'` with `'engine sandbox (macOS)'` and assert the whole doc no longer contains `engine-test-step-ci`.
- [ ] **Step 2: Run.** `node --test tests/bin-lib/engine/engine-setup-doc.test.js` Expected: FAIL.
- [ ] **Step 3: Write the section.** After "## The sandbox check": the check, the workflow, its triggers (every pull request, main after every merge, daily at 04:17 UTC, by hand), that it runs exactly `node plugin/bin/engine.js sandbox` from the pull request's own tree so a change to the sandbox, the card or the lists is checked by itself; that the workflow only calls the command and holds no test list or sandbox rule, enforced by `tests/engine-sandbox-workflow.test.js`; the `--last-green` lookup and the `engine-release` artifact (uploaded only by a green run on main); that the check is required in main's branch rules from the merge that adds it, and making it not required is the way back, the maintainer's call; a red run after a runner or image change with no repository change is diagnosed first from its output, fixed by rewriting a test or listing a suite under a known cause, never by widening the sandbox, and un-requiring is the maintainer's call meanwhile; on main a run in progress is never cancelled, but a pending run may be superseded by a newer merge's run, which tests a main that contains the older merge; renaming the workflow or the job `engine sandbox (macOS)` orphans the required check, so the name is pinned. A `### The first run` subsection holds a placeholder line Task 4 fills (date, runner image, failing set). Rewrite line ~213 to say the `engine sandbox (macOS)` job runs `engine sandbox` itself; in "The sandbox check" replace "the same run `tools/engine-test-step-ci.js` makes in CI" with "the same run the `engine sandbox (macOS)` check makes in CI" and delete the closing tool paragraph.
- [ ] **Step 4: Run.** `node --test tests/bin-lib/engine/engine-setup-doc.test.js tests/engine-sandbox-workflow.test.js` Expected: PASS.
- [ ] **Step 5: Commit** — "Document the engine sandbox (macOS) check — required from its merge, the way back".

### Task 4: The first run's failing set (controller, after Task 1's push)

**Executor:** controller — it reads CI, so it is not dispatched.

**Files:**
- Modify: `docs/engine-setup.md` (`### The first run`)
- Modify (only if the first run names a failure): the failing test files the run names
- Modify: `tests/sandbox-refused-suites.txt` (only for a listed suite)
- Modify: `tests/engine-refused-list.test.js` (only for a new refusal kind)
- Modify: `tests/loopback-suites.txt` (only for a suite that listens)
- Modify: `tests/engine-loopback-list.test.js` (only for a new listener kind)
- Modify (only if the first green run takes over 60 minutes): `.github/workflows/engine-test-step.yml` (`timeout-minutes`) and `tests/engine-sandbox-workflow.test.js` (its pin)
- Reconcile (from #6469 and #6933; modify only if they fail on CI's machine): `tests/bin-lib/declined-learning/store.test.js`, `tests/bin-lib/dispatch/queue-pull-shims.test.js`, `tests/helpers/git-template.js`, `tests/bin-lib/reconcile/archive-merged-live-skip.test.js`, `tests/bin-lib/run-liveness/index.test.js`, `tests/bin-lib/run-liveness/process-probe.test.js`, `tests/hooks-denial-run-dir.test.js`, `tests/hooks-dispatcher.test.js`, `tests/hooks-post-tool-use-adhoc-rundir.test.js`, `tests/bin-lib/engine/allowance.test.js`, `tests/bin-lib/engine/once.test.js`, `tests/bin-lib/driver/worker.test.js`, `tests/bin-lib/phase-exit/phase-exit.test.js`, `tests/hooks-repo-info-cache.test.js`, `tests/hooks-repo-info-store.test.js`, `tests/hooks-env-params.test.js`, `tests/wrap-up-closing-records-array-fill.test.js`, `tests/bin-lib/lane/watcher.test.js` (#6933's real-ps case, now `tests/bin-lib/lane/watcher-real-ps.test.js`, already listed)

- [ ] **Step 1:** Wait for the first `engine sandbox (macOS)` run on the pushed Task 1 head; read its verdict and lists and the runner image (job log's "Runner Image" block).
- [ ] **Step 1b: Timeout.** Read the first green run's job duration. If it is over 60 minutes, set `timeout-minutes` to twice the duration rounded up to the next 5 minutes, and update the shape test's `timeout-minutes` pin in the same commit; otherwise keep 120 and record the duration in `### The first run`.
- [ ] **Step 2:** Reconcile #6469's 29 tests and #6933's case (Files: Reconcile list) against the first run's failing set: each gets one disposition — rewritten, listed, or shown passing on CI's machine (named in `### The first run` with the run link). Then, for each failing test: rewrite it when it can show what it tests without what the sandbox refuses; list its suite only when the refused capability is what the test is about, under a comment naming a cause the list's test knows (a new kind adds its `CAUSES` entry and reach check). A test failing only now and then is fixed, never listed. Run each touched file with `node --test <file>`.
- [ ] **Step 2b: Run the list tests** — `AC8.1: every listed suite has its cause comment, and both list tests pass` (the existing tests of `tests/engine-refused-list.test.js` and `tests/engine-loopback-list.test.js` are its proof). Run: `node --test tests/engine-refused-list.test.js tests/engine-loopback-list.test.js` Expected: PASS (run whether or not a list changed).
- [ ] **Step 3:** Fill `### The first run` with the run's date, the runner image and version, and the failing set it found (or "none"), with the run's link. Run `node --test tests/bin-lib/engine/engine-setup-doc.test.js`; commit.

### Final step: five green runs (controller, after wrap-up's last push)

Counting: a re-run of the job counts as one run when it completes; a cancelled run neither counts nor breaks the row. On a red run among them: read its failing test, fix it (a test that fails only now and then is fixed, never listed), push, and restart the count at zero on the new head.

Waived AC6.1: proven operationally, not by a test — five consecutive completed green runs of `engine sandbox (macOS)` on the PR's final head (the `pull_request` run plus re-runs and `workflow_dispatch` runs on the branch), linked in the PR description with the runner image and #6946's green run.
Waived AC7.1: proven by those five runs on CI's macOS machines (each is `node plugin/bin/engine.js sandbox` exiting 0 at the head).
Waived AC8.1: no new test owed — Task 4 Step 2b runs the two existing list tests, which check every listed suite's cause comment.
Waived AC10.1: proven by the PR's `test` workflow (full suite in CI).
