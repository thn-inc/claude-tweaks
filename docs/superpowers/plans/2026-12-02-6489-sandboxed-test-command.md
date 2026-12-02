# Sandboxed test command (#6489) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The card's test command passes inside the engine's sandbox on a commit with no item change.

**Architecture:** Every remaining failure was traced inside `runTestCommand` on the branch base (6baac841ce: 28 failures in 15 files). Six files' tests are fixed, one product module is fixed (`repo-info-cache.js`), and three tests that need the real `ps` move to two files of their own, which a second list leaves out of `tests.affected`. The sandbox itself (`plugin/bin/lib/engine/sandbox.js`, `worker.js`) is not touched.

**Tech Stack:** Node `node --test`, no dependencies.

**Spec:** `.claude-tweaks/pipelines/2026-12-02T181418-spec-6489/work/6489-spec.md`

Scope keywords: `exclude-from`, `loopback-suites`

## Global Constraints

- Loopback stays closed (#6453). No change to `plugin/bin/lib/engine/sandbox.js` or `worker.js`; nothing the sandbox permits changes. A fix that seems to need a widening stops and is reported as NEEDS_CONTEXT.
- No test is skipped, deleted or weakened. A changed test is shown red once by mutating the behaviour it covers.
- This repository is public: no machine paths, host names or person names in code, docs or commit messages.
- `*.test.js` fixtures in `tests/` use `tests/helpers/tmp-dir.js` `scratchDir` or `os.tmpdir()`, never `/tmp` or `/private/tmp`.
- Commit style `{Verb} {what} — {detail}`, ending with the line `Claude-Session: https://claude.ai/code/session_01QXpjcUuePuCgoyJ8TAZdhF`.
- Run only the files a task touches: `node tools/run-tests.js <files>`. Never `cd`; use `git -C <worktree>` or the worktree as cwd.

## Traced causes (the evidence each task rests on)

| File | Tests | Cause |
|---|---|---|
| `tests/bin-lib/declined-learning/store.test.js` | 1 | hard-codes `/private/tmp` on darwin |
| `tests/bin-lib/dispatch/queue-pull-shims.test.js` | 1 | the gh shim's env has no `TMPDIR`, so a child's `os.tmpdir()` is `/tmp` |
| `tests/bin-lib/driver/worker.test.js` (AC10.1) | 1 | the fixture's env has no `TMPDIR`, so git's external-diff temp file goes to `/tmp` |
| `tests/wrap-up-closing-records-array-fill.test.js` | 12 | zsh writes here-string files under `TMPPREFIX`, default `/tmp/zsh` |
| `tests/bin-lib/phase-exit/phase-exit.test.js` | 1 | the product caps the logged command at 200 characters; a long `TMPDIR` passes it (#5924) |
| `tests/bin-lib/verify/baseline.test.js` (#3167) | 1 | a `node_modules` directory above `TMPDIR` |
| `tests/hooks-repo-info-cache.test.js`, `tests/hooks-repo-info-store.test.js`, `tests/hooks-env-params.test.js` | 5 | product bug: `GIT_CONFIG_GLOBAL=/dev/null` puts the null device's changing mtime in the signature |
| `tests/hooks-denial-run-dir.test.js`, `tests/hooks-dispatcher.test.js`, `tests/hooks-post-tool-use-adhoc-rundir.test.js` | 3 | the sandbox refuses to start the setuid `/bin/ps` |
| `tests/bin-lib/engine/allowance.test.js`, `tests/bin-lib/engine/once.test.js` | 4 | the product caps the waiting line; a long `TMPDIR` passes the caps |
| `tests/bin-lib/run-liveness/index.test.js`, `tests/bin-lib/run-liveness/process-probe.test.js`, `tests/bin-lib/reconcile/archive-merged-live-skip.test.js` | 3 | the same `ps` refusal |

`tests/bin-lib/engine/allowance.test.js` (3 tests) and `once.test.js` (1) passed in the base runs only because the probe path was short. Under an 80+ character `TMPDIR` they fail: the product caps the path at 200 characters and the line after it, and the expected text does not. A real engine item folder is longer than the probe's, so they are fixed (Task 6).

## Review Focus

- A `GIT_CONFIG_GLOBAL` naming a regular file: an edit to it must still miss the cache (Task 2).
- `--exclude-from` given twice, once, and with a broken second list (Task 4).
- A new list entry whose suite needs no `ps`: the check must refuse it (Task 5).
- The `ps` suites in PR CI, where nothing is left out: they must run (Task 5, AC8.1).
- A run with both lists that leaves nothing: exits 0 without taking a slot (Task 4).

---

### Task 1: Tests that assume a temp directory or path length

**Files:**
- Modify: `tests/bin-lib/declined-learning/store.test.js:462-485`
- Modify: `tests/bin-lib/dispatch/queue-pull-shims.test.js:376`
- Modify: `tests/bin-lib/driver/worker.test.js:1308`
- Modify: `tests/wrap-up-closing-records-array-fill.test.js` (both `spawnSync(shell.cmd …)` calls)

**Interfaces:**
- Consumes: nothing.
- Produces: nothing other tasks use.

- [ ] **Step 1: `#4360` case.** `const base = os.tmpdir();` on every platform. Replace the comment: the darwin quirk it records did not reproduce on Node 20, 22 or 26 outside the sandbox, and `process.cwd()` threw `ENOENT` inside it too. The precondition throw in the child stays, so the test still proves the cwd is gone (AC6.2).
- [ ] **Step 2: shim env.** Add `TMPDIR: root` to the `env` object in `ghShims`, so the node fallback's `os.tmpdir()` is the test's own directory. Keep the assertions.
- [ ] **Step 3: lens fixture.** `const base = { PATH: process.env.PATH, HOME: home, TMPDIR: root };` in `lensEnvFixture`. `TMPDIR` is already an allowed worker variable (`ENV_ALLOW`).
- [ ] **Step 4: zsh.** Both `spawnSync(shell.cmd, …)` calls take `env: { ...process.env, TMPPREFIX: path.join(dir, 'zsh') }`.
- [ ] **Step 5: Verify outside the sandbox.**

Run: `node tools/run-tests.js tests/bin-lib/declined-learning/store.test.js tests/bin-lib/dispatch/queue-pull-shims.test.js tests/bin-lib/driver/worker.test.js tests/wrap-up-closing-records-array-fill.test.js`
Expected: PASS, with no more skips than before.

- [ ] **Step 6: Go-red, one behaviour mutation per changed test** (temporary edits, each red run quoted in the report, then restored; `git diff` empty for the mutated file): `#4360` — make `storePath` return an absolute path when the cwd is gone; gh shim — make the generated fallback exit 0 on an unhandled argv; AC10.1 — remove one pinned setting from `lensGitEnv`; zsh — make the live block word-split an unquoted expansion (the frozen pre-change form) and confirm a zsh case fails.
- [ ] **Step 7: Commit** `Create test files under the run's own temp directory — no test assumes /tmp (#6489)`

### Task 2: `repoInfo`'s cache never warms when git's global config is the null device

**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/hooks/repo-info-cache.js` (`configKey`, and the `configs:` header comment)
- Modify: `docs/hooks.md` (the "repoInfo cache" section's stat-key bullet)
- Test: `tests/hooks-repo-info-cache.test.js`

**Interfaces:**
- Consumes: nothing.
- Produces: `configKey(p)` returns the fixed string `'null-device'` for `/dev/null` when its stat is a character device; every other path keeps `"{mtimeNs}:{size}:{ino}"` or `'missing'`.

- [ ] **Step 1: Write the failing test** (read `docs/hooks.md` and `.claude/rules`-level guidance in `docs/hooks.md` first):

```js
test('#6489: a null-device global config does not change the signature as the device is written to', (t) => {
  isolateRepoInfoCache(t);
  const dir = gitRepo();
  const env = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null' };
  let tick = 0n;
  const real = fs.statSync;
  t.mock.method(fs, 'statSync', (p, opts) => {
    const st = real(p, opts);
    if (p === '/dev/null') Object.defineProperty(st, 'mtimeNs', { value: (tick += 1n) });
    return st;
  });
  const a = repoSignature(dir, env);
  const b = repoSignature(dir, env);
  assert.ok(a && b);
  assert.deepStrictEqual(a.configs.find(([p]) => p === '/dev/null'), ['/dev/null', 'null-device']);
  assert.deepStrictEqual(a, b);
});
```

Skip on win32 with a stated reason. Add one more test: an edit to a regular-file `GIT_CONFIG_GLOBAL` still changes the signature (write the file, take a signature, change its size, assert the two differ).

- [ ] **Step 2: Run to see it fail.**

Run: `node tools/run-tests.js tests/hooks-repo-info-cache.test.js`
Expected: FAIL after Step 1 (`'null-device'` missing)

- [ ] **Step 3: Implement.** In `configKey`: stat first; `if (p === '/dev/null' && st && st.isCharacterDevice()) return 'null-device';`. One comment line saying why: the null device reads empty whatever its mtime, and its mtime moves on every write.
- [ ] **Step 4: docs.** In the `configs` header comment and the docs bullet, add: the null device contributes a constant, because its mtime moves on every write while its content never does.
- [ ] **Step 5: Run to see it pass.**

Run: `node tools/run-tests.js tests/hooks-repo-info-cache.test.js tests/hooks-repo-info-store.test.js tests/hooks-env-params.test.js`
Expected: PASS
- [ ] **Step 6: Commit** `Keep the repoInfo cache warm when git's global config is the null device — its mtime is not a change (#6489)`

### Task 3: Tests that assume a short path, a bare ancestor chain, or a readable start time

**Files:**
- Modify: `tests/bin-lib/phase-exit/phase-exit.test.js:695-715`
- Modify: `tests/bin-lib/verify/baseline.test.js:532-560`
- Modify: `tests/hooks-denial-run-dir.test.js:88`
- Modify: `tests/hooks-dispatcher.test.js:586`
- Modify: `tests/hooks-post-tool-use-adhoc-rundir.test.js:94`

**Interfaces:**
- Consumes: `pidStartTime(pid)` from `plugin/bin/lib/run-liveness/process-probe.js`.
- Produces: nothing other tasks use.

- [ ] **Step 1: phase-exit.** Compare the event's `command` to `` `git -C ${wt} push origin ${BRANCH}`.slice(0, 200) `` and assert `command.length <= 200` so the product's cap is named. Read the product line (`plugin/bin/lib/phase-exit/phase-exit.js`, the `.slice(0, 200)`) and quote it in the comment. The pre-tool-use twin has no long-path assumption (grep recorded: `tests/hooks-pre-tool-use.test.js` asserts only the event type).
- [ ] **Step 2: baseline.** In the `#3167` test, the head directory must have no `node_modules` above it on any machine: replace `const outer = scratchDir('baseline-head-')` with a path that does not exist at the filesystem root (`path.join(path.parse(os.tmpdir()).root, 'baseline-no-such-head')`), and use that string where the test used `fs.realpathSync(outer)`. Keep every assertion. No skip.
- [ ] **Step 3: the three hook tests.** Replace `if (process.platform !== 'win32') assert.strictEqual(typeof owner.pidStartedAt, 'string');` with `assert.strictEqual(owner.pidStartedAt, pidStartTime(process.pid));` (import it). This asserts the exact value the probe gives; where the probe cannot answer, both are `null`. Task 5's suite proves in CI that the probe answers.
- [ ] **Step 4: Verify.**

Run: `node tools/run-tests.js tests/bin-lib/phase-exit/phase-exit.test.js tests/bin-lib/verify/baseline.test.js tests/hooks-denial-run-dir.test.js tests/hooks-dispatcher.test.js tests/hooks-post-tool-use-adhoc-rundir.test.js`
Expected: PASS. Also run `phase-exit.test.js` with `env TMPDIR=<a directory path of 80 or more characters that exists>`: PASS (#5924).
- [ ] **Step 5: Go-red, one behaviour mutation per changed test** (temporary edits, each red run quoted, then restored; `git diff` empty for product code): phase-exit — change the product's `slice(0, 200)` to `slice(0, 100)`; baseline — make the realpath helper return its argument unresolved; hooks — make the owner-block writer drop `pidStartedAt`, and confirm each of the three hook tests (denial, record-worktree, ad-hoc) fails.
- [ ] **Step 6: Commit** `Compare capped commands and probe values, not fixed shapes — tests hold under any temp directory (#6489)`

### Task 4: `--exclude-from` takes more than one list

**Files:**
- Modify: `tools/run-tests.js` (`extractRunFlags`, the main-flow read of the list, the header, the refusal text only if its label changes)
- Modify: `docs/plugin-structure.md:176`
- Test: `tests/run-tests-exclude.test.js`

**Interfaces:**
- Consumes: nothing.
- Produces: `extractRunFlags(argv).excludeFrom` is `string[] | null` (null when the flag is absent; in order). Each list is read and checked on its own; the exit-1 message names the list that is broken. The stderr line keeps its shape: `--exclude-from {paths joined by ", "} left out {n} of {m} test files`. A single list prints the same text as today. `excludeRunFiles`, `excludingArgsTooLong` and `testArgRoots` keep taking one label string (the joined one) or null.

- [ ] **Step 1: Failing tests**: `extractRunFlags(['--exclude-from', 'a.txt', '--exclude-from=b.txt']).excludeFrom` deep-equals `['a.txt', 'b.txt']`; the existing single-flag test's expectation becomes `['l.txt']`; a spawned run with two lists over three fixture files leaves out both listed files and prints one line naming both lists; a missing second list exits 1 and names that list only; `--record-durations` with either still exits 1.
- [ ] **Step 2: Run to see it fail.**

Run: `node tools/run-tests.js tests/run-tests-exclude.test.js`
Expected: FAIL after Step 1
- [ ] **Step 3: Implement**, and update the header paragraph and `docs/plugin-structure.md` to say the flag may be repeated.
- [ ] **Step 4:** the same command — Expected: PASS
- [ ] **Step 5: Commit** `Let --exclude-from be given more than once — each list keeps its own reason (#6489)`

### Task 5: The suites that need the real `ps`, left out by name

**Files:**
- Create: `tests/bin-lib/run-liveness/real-ps.test.js`
- Create: `tests/bin-lib/reconcile/archive-merged-real-ps.test.js`
- Modify: `tests/bin-lib/run-liveness/index.test.js` (the `AC3.1` case leaves)
- Modify: `tests/bin-lib/run-liveness/process-probe.test.js` (the "own pid" case leaves)
- Modify: `tests/bin-lib/reconcile/archive-merged-live-skip.test.js` (the "falsely interrupted" case leaves)
- Create: `tests/sandbox-refused-suites.txt`
- Create: `tests/engine-refused-list.test.js`
- Modify: `.claude-tweaks/project-card.yml`
- Modify: `.claude-tweaks/policy.yml:13`
- Modify: `tests/bin-lib/engine/project-card.test.js:72`
- Modify: `docs/REGISTRY.md:23`
- Modify: `docs/journeys/keep-loopback-suites-out-of-the-engines-test-step-6453.md:15`
- Modify: `.claude/skills/headless-worker-launch/SKILL.md:86`

**Interfaces:**
- Consumes: Task 4's repeatable `--exclude-from`; `readExcludeList` from `tools/run-tests.js`.
- Produces: the card's `tests.affected`, exactly `npm test -- --exclude-from tests/loopback-suites.txt --exclude-from tests/sandbox-refused-suites.txt`.

Task 4 must land first.

- [ ] **Step 1: Move** the three tests, bodies unchanged, with the fixture helpers they need (require a shared helper if one exists; copy only a short local fixture). The source files keep every other test. Evidence the moves lost nothing: the names appear exactly once across the old and new files.
- [ ] **Step 2: The list.** `tests/sandbox-refused-suites.txt`: a header comment saying it holds suites that need what the sandbox refuses on purpose, that CI runs them, and that `tests.affected` passes it; then, above each entry, `# refused: setuid ps — <one line: which test, and that the sandbox refuses to start the setuid-root ps>`. Entries: the two new files. Nothing else.
- [ ] **Step 3: The check** `tests/engine-refused-list.test.js` (AC5.1 AC5.2 AC7.1 AC7.2 AC8.1), modelled on `tests/engine-loopback-list.test.js`: (a) the card names both lists and passes `AFFECTED` and `validateProjectCard`; (b) every entry exists; (c) the comment line right above each entry starts with `# refused: ` followed by a cause in a fixed set, today only `setuid ps` (the spec's sentence "opening it is a widening (criterion 4), and a suite that truly needs it is a candidate for leaving out (criterion 5)." is the ground; the list header states it: the sandbox refuses to start a setuid program, and these suites need the real `ps`); (d) for `setuid ps`, the suite's source requires `run-liveness/process-probe` and calls `pidStartTime(`; (e) negatives: a missing file, an entry with no comment, an unknown cause, an entry whose suite does not call `pidStartTime`, each fail; (f) `.github/workflows/test.yml` contains no `--exclude-from`.
- [ ] **Step 4: Card and policy.** `tests.affected` as above with its trailing comment updated; add `tests/sandbox-refused-suites.txt` to the card's `guarded:` with a reason and to `policy.yml`'s `merge-sensitive-paths`. The guarded list and the policy list must stay the same set. In `tests/bin-lib/engine/project-card.test.js` update the pinned `tests.affected` value, add `tests/sandbox-refused-suites.txt` to the `GUARDED` array, and update the title of the test that counts it. Add the list to the docs/REGISTRY.md row for `docs/engine-setup-measurements.md`. Update the journey's entry-point command and the skill's row to the new card command.
- [ ] **Step 5: Verify.**

Run: `node tools/run-tests.js tests/engine-refused-list.test.js tests/engine-loopback-list.test.js tests/bin-lib/engine/project-card.test.js tests/bin-lib/run-liveness/real-ps.test.js tests/bin-lib/run-liveness/index.test.js tests/bin-lib/run-liveness/process-probe.test.js tests/bin-lib/reconcile/archive-merged-real-ps.test.js tests/bin-lib/reconcile/archive-merged-live-skip.test.js tests/run-tests-exclude.test.js`
Expected: PASS
- [ ] **Step 6: Go-red** for the check: each negative in (e) is its own test.
- [ ] **Step 7: Commit** `Leave the suites that need ps out of the engine's Test step by name — the sandbox refuses setuid programs (#6489)`

### Task 6: Engine waiting-line tests that assume a short path

**Files:**
- Modify: `tests/bin-lib/engine/allowance.test.js` (the two `AC2.1` tests and "waitingText for no file names the allowance file and the account")
- Modify: `tests/bin-lib/engine/once.test.js` (`AC7.1`)

**Interfaces:**
- Consumes: `collapse(v, max = 200)` from `plugin/bin/lib/engine/files.js`; the caps the product applies on the printed line (read them from `plugin/bin/engine.js` and `plugin/bin/lib/engine/allowance.js`).
- Produces: nothing.

- [ ] **Step 1: Fix the expectations.** Build the expected text with the product's own caps (`collapse` for the path, the line's own cap after it), so a short path is checked in full as today and a long one is checked at the cap. Read the `~` test first: what prints there must come from the product's rule, not from a short path. No product change; a fix that needs one stops as NEEDS_CONTEXT.
- [ ] **Step 2: Verify.** `node tools/run-tests.js tests/bin-lib/engine/allowance.test.js tests/bin-lib/engine/once.test.js` passes with the default `TMPDIR` and with `env TMPDIR=<an existing directory path of 100 or more characters>`.
- [ ] **Step 3: Go-red:** change the 200 in `collapse` to 100 (temporary): the tests fail under the long `TMPDIR`; make `waitingText` omit the path: they fail under the default. Restore.
- [ ] **Step 4: Commit** `Check the engine's waiting line at its own caps — the tests hold under any temp path (#6489)`

### Task 7: The measurement (the controller runs this, not a subagent)

**Files:**
- Modify: `docs/engine-setup-measurements.md` ("The real `npm test`")

- [ ] **Step 1:** per-file sandboxed run of every file in the traced table: all pass.
- [ ] **Step 2:** from the branch's final code commit, on a quiet machine, `tools/engine-sandbox-proof.js` with the card's unmodified `tests.affected` (its default): exit 0, fail 0, cancelled 0 (AC1.1). The same card command with ` --full` through `--affected`: exit 0, fail 0, cancelled 0. Both runs' counts are recorded. The `--full` run is the non-empty proof: on a commit with no change the card's command may select no test file, and then it records `tests 0` and says so plainly.
- [ ] **Step 3:** write the date, commit, Claude Code version and counts; replace the old verdict and failure table with the table of causes and outcomes; remove "The engine's test step cannot pass this repository's whole suite yet." (AC2.1–AC2.3). Keep the earlier measurements' history in one sentence.
- [ ] **Step 4: Commit** `Record the passing sandboxed run — the card's test command passes on an unchanged commit (#6489)`

## Acceptance criteria map

| Clause | Where it is proved |
|---|---|
| AC1.1 | Task 7 Step 2 (the sandboxed run) |
| AC2.1, AC2.2, AC2.3 | Task 7 Step 3 (the document) |
| AC3.1 | end check: `git diff` of `plugin/bin/lib/engine/` is empty; `tests/bin-lib/engine/sandbox.test.js` still passes |
| AC4.1, AC4.2, AC4.3 | Global Constraints; the same empty diff |
| AC5.1, AC5.3 | the traced-causes table; Task 5 |
| AC5.2 | Task 5 Step 3(c) |
| AC6.1 | Task 1; the traced-causes table |
| AC6.2 | Task 1 Step 1 and Step 5; Task 7 Step 1 |
| AC7.1, AC7.2 | Task 5 Step 3 |
| AC8.1 | Task 5 Step 3(f) |
| AC9.1 | each task's go-red step |

Waived tests/helpers/git-template.js: the trace ends in `queue-pull-shims.test.js`'s env, so it is only read
Waived tests/bin-lib/dispatch/queue-pull-oracle.js: read only
Waived tests/hooks-repo-info-store.test.js: run in Task 2 Step 5, not edited
Waived tests/hooks-env-params.test.js: run in Task 2 Step 5, not edited
Waived plugin/bin/lib/run-liveness/process-probe.js: read only
Waived plugin/bin/lib/engine/sandbox.js: read only; no change is allowed
Waived plugin/bin/lib/engine/worker.js: read only; no change is allowed
Waived tools/engine-sandbox-proof.js: run, not edited
Waived tests/engine-loopback-list.test.js: the model for Task 5 Step 3, run in its verification
Waived tests/loopback-suites.txt: read only
