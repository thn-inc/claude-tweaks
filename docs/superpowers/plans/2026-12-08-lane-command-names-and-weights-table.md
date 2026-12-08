# Lane command names and the weights table Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give the machine lane its command names, its repository key, its per-repository weights table (reader, `lookupCall`, the three writers and the judgement rules) and its wait bound, as functions later parts call.

**Architecture:** Three new modules under `plugin/bin/lib/lane/` (`wait-bound.js`, `names.js`, `table.js`) and two functions added to `paths.js`. Everything on the hook's path (`commandsOf`, `repositoryKey`, `repositoryOf`, `readTable`, `lookupCall`) reads the filesystem only and starts no process. The three writers are a read-modify-write of one JSON file per repository under `withLaneLock`, written with `writeFileAtomic`.

**Tech Stack:** Node 18+ (CI runs Node 20), CommonJS, `node:test`; real git only in the `repositoryKey` parity fixtures.

**Spec:** /Users/thomasholknielsen/Code Workspaces/claude-tweaks/.claude/worktrees/flow-spec-6855/.claude-tweaks/pipelines/2026-12-08T215229-spec-6855/work/6855-spec.md

Scope keywords: commandsOf, displayName, readTable, lookupCall, recordMeasurement, writeDeclared, usualRunMs, TABLE_RUNS_KEPT

(`repositoryKey`, `repositoryOf`, `waitBoundMs` and `nominate` are left off the sweep on purpose: each already appears in files this change does not touch and that do not use the new functions — `repositoryKey`/`waitBoundMs` as lane entry and log fields in `log.js`, `mode.js` and their tests, `repositoryOf` as an unrelated helper in `plugin/bin/design-session.js` and `plugin/bin/lib/issues/author-association.js`, `nominate` in design prose and `plugin/bin/lib/code-health/candidates-test-hygiene.js`.)

## Global Constraints

Spec Gotchas, verbatim (every task):

- "Nothing on the hook's path may start a process: `commandsOf`, `repositoryKey`, `repositoryOf`, `readTable` and `lookupCall` run in the hook before every Bash call once the lane is on. No `git rev-parse` in `repositoryKey`; read `.git` and `commondir` from the filesystem."
- "Keep `names.js`'s requires light: `fs`, `path` and `../hooks/git-command` only, so loading it costs the hook little."
- "`forEachShellSegment` can hand the same segment to the handler more than once (once per possible cwd, `again` true after the first); name only the first."
- "`quoting.spanKinds` marks a quoted `">"` as `d` and a bare one as `b`, which is what `dropRedirections` reads; call it rather than matching operators by hand."
- "The hook after a call nominates every unknown command of a long call, filters and builtins included (`tail -<n>`, `echo`). That is by design: the measuring runs judge them not heavy. Do not add a skip list."
- "Cost is CPU, never wall time: a run on a full machine takes longer but costs the same, so all runs count for the heavy judgement; only the weight and the idle test need runs with room."
- "There is no hysteresis: a `heavy` row becomes `not-heavy` at the write that brings its recent median under 5 core-seconds, and a heavy row on a machine that never has room keeps weight 1. Both are the design's rules."
- "A row's `runs` array is capped at 20; recompute every derived field from that array on each write, never incrementally."
- "Every writer is a read-modify-write of one JSON file: take `withLaneLock`, read, change, `writeFileAtomic`. The hook before a call reads without the lock, so a write must replace the file in one rename (AC 27)."
- "A name is a stored key: changing how `commandsOf` makes names leaves every learned row under its old name and starts those commands over as unknown. Treat a change to the naming rules as a change to the table's contract, made by expand-contract."
- "Tests pass `exists` (or build their own fixture folder) so no name depends on files of the machine running the suite."

Spec values, verbatim: `MIN_WAIT_MS = 20000`; `FIT_LIMIT_MS = 270000`; `FIT_MAX_RUN_MS = 250000`; `NO_FIT_WAIT_MS = 240000`; `HEAVY_COST_MS = 5000`, `JUDGE_AFTER = 3`, `RECENT = 20`, `NOT_HEAVY_DAYS = 7`, `MEASURING_DAYS = 7`, `IDLE_CORES = 0.5`; the name separator is space, U+00B7, space (` · `); `<n>`, `<files>`, `<outside>`; the table file is `{ v: 1, repositoryKey, repository, rows: { <name>: Row } }` at `tableFile(home, repositoryKey)`.

Repository rules (every task that writes under `plugin/bin/`):

- `RECENT` is `TABLE_RUNS_KEPT` imported from `plugin/bin/lib/lane/paths.js` (already 20 there), and `usualRunMs` uses the same import: no second literal 20 for the run cap.
- `tests/path-guard-conformance.test.js` counts every `realpathSync` and `existsSync` token under `plugin/bin/` against an exact per-file ALLOWLIST with a reason. Each new token gets its entry in the same task (Tasks 2 and 3). The realpath is the JS `fs.realpathSync`, never `.native`/`canonicalRealpath`, for the reason `commonDirFromFs` in `plugin/bin/claude-tweaks-statusline.js` states: "Plain JS realpath, never .native / canonicalRealpath. On POSIX that matches git, which resolves symlinks and keeps the input's letter case."
- `names.js` cannot require `shared-primitives.js` (light-require Gotcha), so its folder is `pathImpl.relative(...)` split on `pathImpl.sep` and joined with `/` inline — `relativeDisplayId`'s rule, written out.
- Test style matches `tests/bin-lib/lane/*.test.js`: `'use strict'`, `node:test` + `node:assert/strict`, temp dirs from `scratchDir` (`tests/helpers/tmp-dir.js`), children spawned with `windowsHide: true`, expected paths built with `path.resolve`/`path.join`.
- Commit messages: `{Verb} {what} — {detail}`, no conventional prefixes.

### Governing project skills (verbatim)

**lock-race-test-seam** (Task 6):
- "A two-process "concurrent append" test stays green with the lock deleted."
- "Inject a read seam into the locked function (`appendRow({ readLedger })` in `plugin/bin/lib/stage-item/ledger.js`) and, from inside the seam, attempt the second write in-process. The seam runs after the first call has read and before it writes, which is the one moment the lock exists to protect:"
- "Keep the two-child test too when the spec's AC names it: it proves the CLI path end to end, not the lock."
- "Delete the `withLock` wrapper (or the lock acquisition) and run the seam test: the interleaved append must succeed, the assertion on `LOCK_TIMEOUT` must fail. A race test not run against the lock-removed code has not been shown to test the lock."
- "Expose `waitMs` as an option on the locked function and give the second writer `waitMs: 0`: it takes the lock only if it is already free, with no wall-clock budget."

**git-ground-truth-test-env** (Task 2):
- "**A git child that supplies ground truth about refusal or trust runs hermetic.** Set `GIT_CONFIG_NOSYSTEM=1` and `GIT_CONFIG_GLOBAL` to the literal string `'/dev/null'` — never `os.devNull`, which is `\\.\nul` on Windows and fails there"
- "**Prove both under the runner.** Run `node tools/run-tests.js --files-from <list>`, never only a bare `node --test`: the runner's env is part of the test's input."
- "Write that list from git's own discovery steps first, before the spec's list of inputs, and check each item off in the code or name it as an accepted divergence in the docs:"
- "Any file whose content you read must be a regular file, checked on the open descriptor: a named pipe at `commondir` blocks the process for ever."

**windows-checkout-test-parity** (Tasks 2, 3):
- "| A path emitted as an ID in a report, JSON row or glob | `toPosix` at the producer, never on a path later opened with `fs` |"
- "Take the module itself as a parameter, defaulting to the platform-native one, and let the two OS-independent namespaces stand in for the real platforms on any host, including ubuntu-only CI:"
- "On the test side, the matching rule is the `path.resolve` row in `SKILL.md`'s Anti-Patterns. Build the expected value with `path.resolve`/`path.join` when the code under test resolves or joins the path"

**suite-slot-test-env** (Tasks 2, 6) — only its hang rule applies; no test here spawns `verify.js` or `tools/run-tests.js`, so `slotEnv` does not:
- "A test that waits on a slot-holding child bounds it with the spawn's own `timeout` and `killSignal: 'SIGKILL'` (`spawnVerifyWithScript` in `cli.test.js`), so a stuck child becomes a failed assertion, never a stuck suite. Never assert a wall-clock budget to catch a hang: under bounded test concurrency and sibling sessions, elapsed time tracks machine load, not the code."

**shell-scanner-bash-differential** (Task 3) — `names.js` changes no rule of `git-command.js` and reads only the walker's output (tokens, `spanKinds`), so the bash-oracle and mutant rules for scanner changes do not apply; the new-consumer rule does:
- "Before the final review, replay the recorded Bash commands from the local transcript store (`$CLAUDE_CONFIG_DIR/projects`, else `~/.claude/projects`, the store `tools/guard-refusals.js` reads) through the consumer's throwing inner function (`judgeOrThrow`), never its catching wrapper, which turns a throw into a silent allow."
- "The replay reads commands; it never runs one."

**parse-signal-discipline** (Tasks 2, 4, 5):
- "**A raw fs read's error code owes the same split as a shell-out's exit code (item 8), one level lower.** `fs.readdirSync` throwing `ENOENT` ("this path doesn't exist") and throwing anything else (`EACCES`, `ENOTDIR`, `EIO`, a transient I/O hiccup) are not the same signal: the first is genuine non-applicability, the second is "couldn't tell.""
- "Pin each invalid input with its own assertion: `NaN`, `undefined` and `null` all slip past a `>=` comparison."
- "**A map keyed by text parsed from a log line or event owes own-property reads and writes, because the parsed key can be `__proto__` or `constructor`.**"

**regex-scan-linearity** (Task 3):
- "| Runs on text no caller bounds | Probe it, pin it in `perf/` |"
- "Wall-clock budgets live in `perf/{name}-linearity.test.js`, run by `npm run test:perf`, never by `npm test`."
- "The file header names the record, says it is deliberately not part of `npm test`, gives `Run with: npm run test:perf`, and lists each shape found with its pre-fix time."
- "Assert the verdict as well as the time, as the #3412 and #4581 files do, so a fix that changes the answer is caught."

**gh-api-module-pattern** (`caching-and-locks.md`, Task 6): "Do not set `CLAUDE_TWEAKS_LOCK_WAIT_MS` around a lock call: that env var is the test-only knob, and a long-hold caller passes `waitMs`." — the 10-child test passes `waitMs` to `recordMeasurement`.

**single-source-constant-guard** — none of its rules apply: it governs writing an anti-scatter guard test, and this plan adds none. Its intent is kept by importing `TABLE_RUNS_KEPT` (above).

No other project skill names `plugin/bin/lib/lane/`, `git-command.js` or `worktree-detect.js` in a rule this change exercises (grep of `.claude/skills`: `pre-tool-use-gate-exemptions` is about deny gates, `prose-code-twin-pin` about the heredoc vocabularies, `run-directory-fact-packs` about run-dir packs).

### Read-only files (Verify-then-maybe-change)

No Technical Approach or Gotchas sentence names a file to verify or read back by path (Check F lists none); these are the files the build reads and leaves unchanged:


- `plugin/bin/lib/hooks/git-command.js` — read-only; the walker probes below were run against it on 2026-12-08, and Task 3's AC2, AC18 and AC19 tests pin the behavior `names.js` relies on.
- `plugin/bin/lib/hooks/worktree-detect.js` — read-only; Task 2 Step 3 follows `mainCheckoutRoot`'s rule (ENOENT walks up, any other stat error is null).
- `plugin/bin/lib/test-runs/path.js` — read-only; its `path.resolve(cwd, git rev-parse --git-common-dir)` is the formula Task 2's parity tests compare against.
- `plugin/bin/lib/test-cost/log.js` — read-only; reading CPU is a Non-Goal, the watcher passes `cpuMs` in.
- `plugin/bin/lib/atomic-write.js` — read-only; Task 4 Step 3 calls `writeFileAtomic` (it does not create the `weights/` folder, so the writer does).
- `plugin/bin/lib/lane/lock.js` — read-only; Task 4 Step 3 calls `withLaneLock(home, fn, { waitMs })`, which throws `LOCK_TIMEOUT` instead of running unlocked.
- `plugin/bin/lib/hooks/bash-prefilter.js` — read-only; Task 3's load test keeps `names.js`'s require set to the walker alone.
- `tests/hooks-git-command.test.js` — no change; no walker rule changes.

### Walker probes (`git-command.js`, 2026-12-08)

Each row: call → segments handed to `handler(tokens, effCwd, quoting, again)` with `cwd = '/wt'`.
- `cd apps/web && pnpm vitest run 2>&1 | tail -3` → `[cd apps/web]@/wt`, `[pnpm vitest run 2>&1]@/wt/apps/web` (`dropRedirections` → `pnpm vitest run`), `[tail -3]@/wt/apps/web`.
- `bash -c "npm run build && npm test"` → one segment `["bash","-c","npm run build && npm test"]`, spanKinds of the third word all `d`.
- `echo $(npm test | tail -1) done` → `[echo $(npm test]`, `[tail -1]`, `[done]`; the `$(` is `bb` in spanKinds.
- `` echo `npm test; ls` x `` → `` [echo `npm test] ``, `` [ls` x] ``; the backticks are `b`.
- `git commit -m "$(cat msg.txt)" && npm test` → `[git commit -m $(cat msg.txt)]` (last word all `d`), `[npm test]`.
- `echo $((1+2)) && ls` → `[echo $((1+2))]`, `[ls]`.
- `cd - && npm test` and `cd $DIR && npm test` → the `npm test` segment arrives with `effCwd: null`.
- `FOO=1 cd apps/web && pnpm vitest run` → `[FOO=1 cd apps/web]@/wt` (assignment not dropped by the walker), `[pnpm vitest run]@/wt/apps/web`.
- `cd apps/web || pnpm vitest run` → `[pnpm vitest run]@/wt`.
- `npm run build & npm test` → two segments, both `@/wt`.
- `echo ">" x &> f <in.txt >out.log` → `dropRedirections` keeps `echo > x` (quoted `>` is `d`).
- `{ cd apps/web; pnpm test; } ; ls` → `ls` twice: `@/wt` with `again: false`, then `@/wt/apps/web` with `again: true`.
- `cat <<EOF\nnpm test\nEOF` → only `[cat <<EOF]` (a data reader's body is not walked); `bash <<EOF\nnpm run build\nEOF` → `[bash <<EOF]` then `[npm run build]`.
- `""`, `"   "`, `"# just a comment"` → no segment.
- `pnpm vitest run "src/my file.test.ts"` → last word `src/my file.test.ts`, all `d`.
- `path.win32`: `forEachShellSegment('cd apps/web && pnpm test', 'C:\\wt', h, { pathImpl: path.win32 })` → `pnpm test` at `C:\wt\apps\web`; `path.win32.relative` gives `apps\web`.
- Walker timing (one run, this machine): 20000 `npm test; ` segments 83 ms; one 200000-digit word 63 ms; 20000 unclosed `$(` 41 ms; 20000 unclosed backticks 20 ms; 20000 path words 31 ms; 100000 words 25 ms — linear, so `perf/lane-names-linearity.test.js` measures `names.js`'s own work on top.

## Review Focus

1. A session whose working folder is reached through a symlink (macOS `/tmp`, `/var`): `repositoryOf` returns the real worktree root, so a lexical cwd would name every command `<outside>`; `commandsOf` realpaths `cwd` before walking. Test in Task 3.
2. A quoted existing path holding a space (this checkout's own path has one: `Code Workspaces`): as the spec says (`## Planning Decisions`, settled at planning), a word holding blanks is always split on blanks and each piece is judged on its own, with no whole-word path check first, so `"src/my file.test.ts"` keeps its pieces unless a piece itself exists. Test in Task 3.
3. A table file of the right version but the wrong shape (`rows` not an object, a row that is `null` or lacks fields): `readTable` and `lookupCall` never throw on the hook's path, a heavy row without a numeric weight counts as weight 1, and writers treat a missing `runs` as `[]`. Test in Task 4.
4. A clock or a stored date that cannot be read: `now` that is `NaN` or `null` throws a `TypeError` in every function that takes it, and a row whose `nominatedAt`/`judgedAt`/`at` does not parse is never dropped and never read as unknown. Test in Task 4.
5. A table file that exists but cannot be read (`EISDIR`: a folder at the table path): `readTable` reads it as empty, as the spec says, but a writer throws and leaves it alone — "couldn't read" is never "absent" for a write that would replace the file. Test in Task 4.

---

### Task 1: Wait bound and usual run time

**Role:** integration
**Review risk:** high

**Files:**
- Create: `plugin/bin/lib/lane/wait-bound.js`
- Test: `tests/bin-lib/lane/wait-bound.test.js`

**Interfaces:**
- Consumes: `TABLE_RUNS_KEPT` (20) from `plugin/bin/lib/lane/paths.js`.
- Produces: `MIN_WAIT_MS`, `FIT_LIMIT_MS`, `FIT_MAX_RUN_MS`, `NO_FIT_WAIT_MS`; `waitBoundMs(usualRunMs: number|null): number`; `usualRunMs(runs: Array<{ wallMs: number }>): number|null` (runs oldest first).

- [ ] **Step 1: Write the failing test**

```js
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const W = require('../../../plugin/bin/lib/lane/wait-bound');

const secs = (list) => list.map((s) => ({ wallMs: s * 1000, cpuMs: null, exitCode: 0 }));

test('AC7.1: waitBoundMs is min(max(20, 2u), 270 − u) seconds up to 250 s and 240 s above', () => {
  assert.equal(W.waitBoundMs(null), 20000);
  const rows = [[8000, 20000], [9000, 20000], [41000, 82000], [150000, 120000], [250000, 20000], [250001, 240000], [360000, 240000]];
  for (const [u, want] of rows) assert.equal(W.waitBoundMs(u), want, String(u));
  assert.deepEqual([W.MIN_WAIT_MS, W.FIT_LIMIT_MS, W.FIT_MAX_RUN_MS, W.NO_FIT_WAIT_MS], [20000, 270000, 250000, 240000]);
});

test('AC8.1: usualRunMs is the nearest-rank 90th percentile of the last 20 runs (the 18th smallest of 20)', () => {
  const twenty = secs([7, 3, 19, 1, 12, 20, 5, 16, 9, 2, 14, 18, 6, 11, 4, 17, 8, 13, 10, 15]);
  assert.equal(W.usualRunMs(twenty), 18000);
  // an older 21st run sits outside the last 20 (counting it would give 19000)
  assert.equal(W.usualRunMs([{ wallMs: 999999 }, ...twenty]), 18000);
  assert.equal(W.usualRunMs(secs([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])), 9000);
  assert.equal(W.usualRunMs([{ wallMs: 8200 }, { wallMs: 8200 }, { wallMs: 8200 }]), 8200);
  assert.equal(W.usualRunMs([]), null);
});

test('AC8.1: every run counts, a cpuMs: null run and a non-zero exitCode included', () => {
  assert.equal(W.usualRunMs([{ wallMs: 1000, cpuMs: 5000, exitCode: 0 }, { wallMs: 60000, cpuMs: null, exitCode: 1 }]), 60000);
});
// Plan review: invalid numbers
test('usualRunMs skips a run whose wallMs is NaN, Infinity, negative or missing; waitBoundMs never returns NaN', () => {
  assert.equal(W.usualRunMs([{ wallMs: NaN }, { wallMs: 8000 }]), 8000);
  assert.equal(W.usualRunMs([{ wallMs: Infinity }, { wallMs: 8000 }]), 8000);
  assert.equal(W.usualRunMs([{ wallMs: -5 }, { wallMs: 8000 }]), 8000);
  assert.equal(W.usualRunMs([{ wallMs: undefined }]), null);
  assert.equal(W.waitBoundMs(W.usualRunMs([{ wallMs: NaN }])), 20000);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/bin-lib/lane/wait-bound.test.js`
Expected: FAIL with "Cannot find module '../../../plugin/bin/lib/lane/wait-bound'"

- [ ] **Step 3: Implement `waitBoundMs` and `usualRunMs` in `plugin/bin/lib/lane/wait-bound.js`**

Work in milliseconds so every result is an integer: for `u <= FIT_MAX_RUN_MS` the bound is `Math.min(Math.max(MIN_WAIT_MS, 2 * u), FIT_LIMIT_MS - u)`, above it `NO_FIT_WAIT_MS`, and `null` gives `MIN_WAIT_MS`. The header comment says why 270 s: wait plus usual run stay 30 s under the 5-minute prompt cache a waiting subagent's next turn reads (storyboard Scene 4). Nearest rank:

```js
function usualRunMs(runs) {
  const recent = runs.slice(-TABLE_RUNS_KEPT).map((r) => r.wallMs).filter((v) => Number.isFinite(v) && v >= 0).sort((a, b) => a - b);
  if (recent.length === 0) return null;
  return recent[Math.ceil(0.9 * recent.length) - 1];
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test tests/bin-lib/lane/wait-bound.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add plugin/bin/lib/lane/wait-bound.js tests/bin-lib/lane/wait-bound.test.js
git commit -m "Add the lane wait bound — waitBoundMs and the nearest-rank usual run time"
```

### Task 2: Repository key from the filesystem

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/lane/paths.js`
- Modify: `tests/bin-lib/lane/paths.test.js`
- Modify: `tests/path-guard-conformance.test.js`

**Interfaces:**
- Produces: `repositoryKey(cwd: string): string|null` — the absolute real path of the git common directory; `repositoryOf(cwd: string): { key: string, repository: string, worktree: string, worktreeRoot: string } | null`. Both exported from `paths.js` beside its existing exports.

- [ ] **Step 1: Write the failing tests (append to `tests/bin-lib/lane/paths.test.js`)**

```js
const cp = require('child_process');
const { gitRepo, linkedWorktreeOf, fixtureGit } = require('../../helpers/git-fixtures');

// Ground truth runs hermetic (git-ground-truth-test-env rule 2), with the discovery variables removed.
const HERMETIC = { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' };
for (const k of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_COMMON_DIR']) delete HERMETIC[k];
const gitCommon = (cwd) => fs.realpathSync(path.resolve(cwd,
  cp.execFileSync('git', ['rev-parse', '--git-common-dir'], { cwd, env: HERMETIC, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }).trim()));
const PATHS_JS = path.resolve(__dirname, '../../../plugin/bin/lib/lane/paths.js');
const adminOf = (wt) => /^gitdir: (.+)$/m.exec(fs.readFileSync(path.join(wt, '.git'), 'utf8'))[1].trim();

test('AC6.1: repositoryKey answers <main>/.git from the main checkout, a subfolder and a linked worktree', () => {
  const main = fs.realpathSync(gitRepo());
  fs.mkdirSync(path.join(main, 'sub'));
  const wt = linkedWorktreeOf(main);
  const want = path.join(main, '.git');
  assert.equal(P.repositoryKey(main), want);
  assert.equal(P.repositoryKey(path.join(main, 'sub')), want);
  assert.equal(P.repositoryKey(wt), want);
});

test('AC6.1: repositoryKey and repositoryOf start no process (child_process stubbed to throw)', () => {
  const main = fs.realpathSync(gitRepo());
  const wt = linkedWorktreeOf(main);
  const names = ['spawn', 'spawnSync', 'execFileSync', 'execFile', 'execSync', 'exec', 'fork'];
  const saved = names.map((n) => cp[n]);
  for (const n of names) cp[n] = () => { throw new Error('process started: ' + n); };
  try {
    assert.equal(P.repositoryKey(wt), path.join(main, '.git'));
    assert.equal(P.repositoryOf(wt).worktreeRoot, wt);
  } finally {
    names.forEach((n, i) => { cp[n] = saved[i]; });
  }
});

test('AC6.1: repositoryKey and repositoryOf are null outside any repository', () => {
  const out = scratchDir('ct-lane-norepo-', { realpath: true });
  assert.throws(() => gitCommon(out)); // git agrees: not a repository
  assert.equal(P.repositoryKey(out), null);
  assert.equal(P.repositoryOf(out), null);
});

test('AC6.2: repositoryOf names the main checkout folder, the worktree folder and the worktree root', () => {
  const main = fs.realpathSync(gitRepo());
  const wt = linkedWorktreeOf(main);
  const key = path.join(main, '.git');
  assert.deepEqual(P.repositoryOf(wt), { key, repository: path.basename(main), worktree: path.basename(wt), worktreeRoot: wt });
  assert.deepEqual(P.repositoryOf(main), { key, repository: path.basename(main), worktree: path.basename(main), worktreeRoot: main });
});

test('AC6.3: parity with git rev-parse --git-common-dir from a main checkout, a linked worktree, a relative gitdir: and a submodule', () => {
  const main = fs.realpathSync(gitRepo());
  fs.mkdirSync(path.join(main, 'sub'));
  const wt = linkedWorktreeOf(main);
  // a relative gitdir:, read from a subfolder so resolving it against the cwd would be wrong
  const rel = linkedWorktreeOf(main);
  fs.writeFileSync(path.join(rel, '.git'), 'gitdir: ' + path.relative(rel, adminOf(rel)).split(path.sep).join('/') + '\n');
  fs.mkdirSync(path.join(rel, 'deep'));
  // a submodule: <super>/.git/modules/mod is its common directory
  const sup = fs.realpathSync(gitRepo());
  fixtureGit(['-C', sup, '-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', main, 'mod']);
  const mod = path.join(sup, 'mod');
  for (const cwd of [main, path.join(main, 'sub'), wt, path.join(rel, 'deep'), mod]) {
    assert.equal(P.repositoryKey(cwd), gitCommon(cwd), cwd);
  }
  const modKey = path.join(sup, '.git', 'modules', 'mod');
  assert.deepEqual(P.repositoryOf(mod), { key: modKey, repository: 'mod', worktree: 'mod', worktreeRoot: mod });
});

test('AC6.3: parity holds from a cwd reached through a symlink', { skip: process.platform === 'win32' && 'symlinks need privileges on Windows' }, () => {
  const main = fs.realpathSync(gitRepo());
  fs.mkdirSync(path.join(main, 'sub'));
  const link = path.join(scratchDir('ct-lane-link-'), 'link');
  fs.symlinkSync(main, link);
  for (const cwd of [link, path.join(link, 'sub')]) assert.equal(P.repositoryKey(cwd), gitCommon(cwd), cwd);
  assert.equal(P.repositoryOf(path.join(link, 'sub')).worktreeRoot, main);
});

test('a .git file with no gitdir: line, or naming a folder that is not there, reads as null and never as the enclosing repository', () => {
  const main = fs.realpathSync(gitRepo());
  for (const [dir, text] of [['nogit', 'not a gitfile\n'], ['gone', 'gitdir: ../nowhere\n']]) {
    fs.mkdirSync(path.join(main, dir));
    fs.writeFileSync(path.join(main, dir, '.git'), text);
    assert.equal(P.repositoryKey(path.join(main, dir)), null, dir);
  }
});

test('a named pipe at .git or at commondir reads as null without blocking', { skip: process.platform === 'win32' && 'no mkfifo on Windows' }, () => {
  const main = fs.realpathSync(gitRepo());
  const wt = linkedWorktreeOf(main);
  fs.rmSync(path.join(adminOf(wt), 'commondir'));
  cp.execFileSync('mkfifo', [path.join(adminOf(wt), 'commondir')]);
  fs.mkdirSync(path.join(main, 'pipe'));
  cp.execFileSync('mkfifo', [path.join(main, 'pipe', '.git')]);
  // in a child, so a blocking open fails through the spawn timeout instead of hanging this file
  const r = cp.spawnSync(process.execPath, ['-e',
    'const P=require(process.argv[1]);process.stdout.write(JSON.stringify([P.repositoryKey(process.argv[2]),P.repositoryKey(process.argv[3])]))',
    PATHS_JS, wt, path.join(main, 'pipe')], { encoding: 'utf8', timeout: 20000, killSignal: 'SIGKILL', windowsHide: true });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout), [null, null]);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/bin-lib/lane/paths.test.js`
Expected: FAIL with "P.repositoryKey is not a function"

- [ ] **Step 3: Implement `repositoryKey` and `repositoryOf` in `plugin/bin/lib/lane/paths.js`**

Add `const fs = require('fs')`. One local helper `real(p)` (try `fs.realpathSync(p)`, `null` on any throw) holds the file's only `realpathSync` token. A local `readRegular(p)` opens with `fs.constants.O_RDONLY | (fs.constants.O_NONBLOCK || 0)`, checks `fs.fstatSync(fd).isFile()` on the descriptor, then reads it — the rule `readRegularFile` in `plugin/bin/lib/hooks/repo-info-cache.js` follows — and tells ENOENT apart from every other failure. Both exports share one internal `locate(cwd) -> { key, worktreeRoot } | null`:

1. `start = real(cwd)`; `null` → `null`.
2. From `start` up to the root, `fs.statSync(path.join(dir, '.git'))`: ENOENT or ENOTDIR → next parent; any other error → `null` (`mainCheckoutRoot`'s rule). A directory → the common dir is `dir/.git`. A file → `readRegular` (any failure → `null`), strip trailing `\r`/`\n` only, require the exact prefix `gitdir: ` (else `null`); `admin = real(path.resolve(dir, target))` (`null` → `null`; `dir` is already physical, which is what git resolves a relative target against); `readRegular(path.join(admin, 'commondir'))`: ENOENT → the common dir is `admin` (a submodule); any other failure, or empty after stripping trailing `\r`/`\n` → `null`; else `path.resolve(admin, content)`. Any other kind (pipe, socket) → `null`. `worktreeRoot = dir`.
3. `key = real(commonDir)`; `null` → `null`.

`repositoryOf`: `repository` is `path.basename(path.dirname(key))` when `path.basename(key) === '.git'`, else `path.basename(key)`; `worktree = path.basename(worktreeRoot)`. The header comment lists the accepted divergences from git's discovery (git-ground-truth-test-env): a `commondir` inside a `.git` directory is not read; `HEAD`, `objects` and `refs` are not validated; ownership and `safe.directory` are not checked; no config file is read; `GIT_DIR`, `GIT_WORK_TREE`, `GIT_COMMON_DIR`, `GIT_CEILING_DIRECTORIES` and `GIT_DISCOVERY_ACROSS_FILESYSTEM` are ignored; a bare repository is not found (spec Gotcha); a win32 gitfile that crosses a junction is not refused.

- [ ] **Step 4: Add the path-guard allowlist entry**

In `tests/path-guard-conformance.test.js`'s `ALLOWLIST`, in path order: `'lib/lane/paths.js': { realpathSync: 1, reason: 'real() resolves the session cwd, a gitfile admin folder and the git common dir with the JS realpath, so the lane key equals realpath(path.resolve(cwd, git rev-parse --git-common-dir)) on POSIX (the commonDirFromFs ruling); a throw is null, which every caller reads as no repository, leaving the call alone.' }`.

- [ ] **Step 5: Run the tests to verify they pass**

Run: `node --test tests/bin-lib/lane/paths.test.js`
Expected: PASS

Run: `node --test tests/path-guard-conformance.test.js`
Expected: PASS

- [ ] **Step 6: Prove the parity tests under the runner (git-ground-truth-test-env rule 3)**

Run: `node tools/run-tests.js tests/bin-lib/lane/paths.test.js`
Expected: PASS with 0 failures (the runner's `GIT_CONFIG_COUNT` pairs and `GIT_TEMPLATE_DIR` in effect)

- [ ] **Step 7: Commit**

```bash
git add plugin/bin/lib/lane/paths.js tests/bin-lib/lane/paths.test.js tests/path-guard-conformance.test.js
git commit -m "Add repositoryKey and repositoryOf to lane paths — the git common directory read from the filesystem"
```

### Task 3: Command names

**Role:** judgment
**Review risk:** high

**Files:**
- Create: `plugin/bin/lib/lane/names.js`
- Test: `tests/bin-lib/lane/names.test.js`
- Create: `perf/lane-names-linearity.test.js`
- Modify: `tests/path-guard-conformance.test.js`

**Interfaces:**
- Consumes: `forEachShellSegment(command, cwd, handler, opts)` and `dropRedirections(tokens, { raw, leadQuoted, spanKinds })` from `plugin/bin/lib/hooks/git-command.js`; `repositoryOf(cwd)` from Task 2 (tests only).
- Produces: `commandsOf(callText: string, { cwd: string, worktreeRoot: string, exists?: (p: string) => boolean = fs.existsSync, pathImpl?: typeof path = path }): Array<{ name: string, folder: string, words: string[] }>` in call order; `displayName(folder: string, words: string[]): string`; constants `SEPARATOR = ' · '`, `OUTSIDE = '<outside>'`, `FILES = '<files>'`, `NUMBER = '<n>'`.

- [ ] **Step 1: Write the failing test**

```js
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { scratchDir } = require('../../helpers/tmp-dir');
const { gitRepo } = require('../../helpers/git-fixtures');
const N = require('../../../plugin/bin/lib/lane/names');
const P = require('../../../plugin/bin/lib/lane/paths');

const ROOT = path.resolve('/wt'); // not on disk: names.js keeps it as given, and every test passes exists
const has = (...rel) => { const s = new Set(rel.map((r) => path.resolve(ROOT, r))); return (p) => s.has(p); };
const names = (call, exists = has()) => N.commandsOf(call, { cwd: ROOT, worktreeRoot: ROOT, exists }).map((c) => c.name);

test('AC1.1: one command named ". · pnpm --filter web exec tsc --noEmit", the separator space U+00B7 space', () => {
  const out = N.commandsOf('pnpm --filter web exec tsc --noEmit', { cwd: ROOT, worktreeRoot: ROOT, exists: has() });
  assert.deepEqual(out, [{ name: '. \u00b7 pnpm --filter web exec tsc --noEmit', folder: '.', words: ['pnpm', '--filter', 'web', 'exec', 'tsc', '--noEmit'] }]);
  assert.equal(N.displayName('apps/web', ['pnpm', 'test']), 'apps/web \u00b7 pnpm test');
});

test('AC2.1: a leading cd is no command, the folder follows it, and 2>&1 is not in the name', () => {
  assert.deepEqual(names('cd apps/web && pnpm vitest run 2>&1 | tail -3'), ['apps/web · pnpm vitest run', 'apps/web · tail -<n>']);
});

test('AC3.1: the leading assignment is dropped and two neighbouring existing paths become one <files>', () => {
  const call = 'NODE_OPTIONS=--max-old-space-size=4096 pnpm vitest run src/board/board.test.ts src/board/cell.test.ts';
  assert.deepEqual(names(call, has('src/board/board.test.ts', 'src/board/cell.test.ts')), ['. · pnpm vitest run <files>']);
});
test('AC3.2: a path that does not exist keeps its word, digits replaced by <n>', () => {
  const call = 'NODE_OPTIONS=--max-old-space-size=4096 pnpm vitest run src/board/board.test.ts src/board/cell2.test.ts';
  assert.deepEqual(names(call, has('src/board/board.test.ts')), ['. · pnpm vitest run <files> src/board/cell<n>.test.ts']);
});

test('AC4.1: digits become <n>', () => assert.deepEqual(names('gh pr checks 6801 --watch'), ['. · gh pr checks <n> --watch']));
test('AC4.2: a lone & splits two commands', () => assert.deepEqual(names('npm run build & npm test'), ['. · npm run build', '. · npm test']));
test('AC4.3: bash -c "…" is one command whose third word is the inner text with numbers and paths replaced', () => {
  assert.deepEqual(names('bash -c "npm run build && npm test"'), ['. · bash -c npm run build && npm test']);
  assert.deepEqual(names('bash -c "vitest run src/a.test.ts --shard 2"', has('src/a.test.ts')), ['. · bash -c vitest run <files> --shard <n>']);
});

test('AC5.1: a command run from a folder outside the worktree is <outside>, and repositoryOf answers for the session cwd', () => {
  const repo = fs.realpathSync(gitRepo());
  const where = P.repositoryOf(repo);
  const out = N.commandsOf('cd /tmp/copy-812 && pnpm vitest run', { cwd: repo, worktreeRoot: where.worktreeRoot, exists: () => false });
  assert.deepEqual(out.map((c) => c.name), ['<outside> · pnpm vitest run']);
  assert.deepEqual(where, { key: path.join(repo, '.git'), repository: path.basename(repo), worktree: path.basename(repo), worktreeRoot: repo });
});

test('AC18.1: an unquoted $( or backtick substitution makes the call one command named from its whole text', () => {
  assert.deepEqual(names('echo $(npm test | tail -1) done'), ['. · echo $(npm test | tail -<n>) done']);
  assert.deepEqual(names('echo `npm test; ls` x'), ['. · echo `npm test; ls` x']);
});
test('AC18.2: a substitution inside double quotes stays one word of its command', () => {
  assert.deepEqual(names('git commit -m "$(cat msg.txt)" && npm test'), ['. · git commit -m $(cat msg.txt)', '. · npm test']);
});
test('AC18.3: $((1+2)) is arithmetic and splits nothing', () => {
  assert.deepEqual(names('echo $((1+2)) && ls'), ['. · echo $((<n>+<n>))', '. · ls']);
});

test('AC19.1: a folder the walker cannot place (cd -, cd to an unset variable) is <outside>', () => {
  assert.deepEqual(names('cd - && npm test'), ['<outside> · npm test']);
  assert.deepEqual(names('cd $DIR && npm test'), ['<outside> · npm test']);
});
test('AC19.2: FOO=1 cd apps/web is still a cd', () => assert.deepEqual(names('FOO=1 cd apps/web && pnpm vitest run'), ['apps/web · pnpm vitest run']));
test('AC19.3: cd x || y leaves y in the first folder', () => assert.deepEqual(names('cd apps/web || pnpm vitest run'), ['. · pnpm vitest run']));

test('AC20.1: with folders build and test present, npm run build and npm run test keep two names', () => {
  assert.deepEqual(names('npm run build && npm run test', has('build', 'test')), ['. · npm run build', '. · npm run test']);
});
test('AC20.1: each path-word condition decides on its own (exists true for everything)', () => {
  const all = () => true;
  assert.deepEqual(names('./run.sh go', all), ['. · ./run.sh go']); // the first word
  assert.deepEqual(names('tsc --outDir=dist/x', all), ['. · tsc --outDir=dist/x']); // starts with -
  assert.deepEqual(names('npm run build', all), ['. · npm run build']); // holds neither / nor .
  assert.deepEqual(names('vitest run src/missing.ts'), ['. · vitest run src/missing.ts']); // does not exist
  assert.deepEqual(names('vitest run a/x b/y --bail c/z', all), ['. · vitest run <files> --bail <files>']);
});
test('AC20.2: pnpm eslint . is <files>', () => assert.deepEqual(names('pnpm eslint .', has('.')), ['. · pnpm eslint <files>']));
test('AC20.3: one existing path alone is one <files>', () => assert.deepEqual(names('pnpm vitest run src/a.test.ts', has('src/a.test.ts')), ['. · pnpm vitest run <files>']));
test('AC20.4: bash -c text is normalised piece by piece, split on blanks and joined with one space', () => {
  assert.deepEqual(names('bash -c "vitest   run src/a.test.ts  src/b.test.ts"', has('src/a.test.ts', 'src/b.test.ts')), ['. · bash -c vitest run <files>']);
});

test('a segment handed again under another cwd is named once (its first visit)', () => {
  assert.deepEqual(names('{ cd apps/web; pnpm test; } ; ls'), ['apps/web · pnpm test', '. · ls']);
});
test('no command for an empty, blank or comment-only call', () => {
  for (const call of ['', '   ', '# just a comment']) assert.deepEqual(names(call), [], JSON.stringify(call));
});
test('the folder is in / form under path.win32', () => {
  const out = N.commandsOf('cd apps/web && pnpm test', { cwd: 'C:\\wt', worktreeRoot: 'C:\\wt', exists: () => false, pathImpl: path.win32 });
  assert.deepEqual(out.map((c) => c.name), ['apps/web · pnpm test']);
});

// Review Focus 1
test('a cwd reached through a symlink names commands relative to the worktree, not <outside>', { skip: process.platform === 'win32' && 'symlinks need privileges on Windows' }, () => {
  const base = scratchDir('ct-lane-names-', { realpath: true });
  const wt = path.join(base, 'wt');
  fs.mkdirSync(path.join(wt, 'apps', 'web'), { recursive: true });
  fs.symlinkSync(wt, path.join(base, 'link'));
  const out = N.commandsOf('pnpm test && cd apps/web && pnpm test', { cwd: path.join(base, 'link'), worktreeRoot: wt, exists: () => false });
  assert.deepEqual(out.map((c) => c.name), ['. · pnpm test', 'apps/web · pnpm test']);
});
// Review Focus 2
test('a quoted word holding blanks is always split: an existing path with a space is judged piece by piece', () => {
  assert.deepEqual(names('pnpm vitest run "src/my file.test.ts"', has('src/my file.test.ts')), ['. · pnpm vitest run src/my file.test.ts']);
  assert.deepEqual(names('pnpm vitest run "src/a.ts src/b.ts"', has('src/a.ts', 'src/b.ts')), ['. · pnpm vitest run <files>']);
});

test('names.js loads no plugin/bin module but the walker', () => {
  const NAMES_JS = path.resolve(__dirname, '../../../plugin/bin/lib/lane/names.js');
  const r = spawnSync(process.execPath, ['-e',
    'require(process.argv[1]);process.stdout.write(JSON.stringify(Object.keys(require.cache)))', NAMES_JS], { encoding: 'utf8', windowsHide: true });
  assert.equal(r.status, 0, r.stderr);
  const bin = path.resolve(__dirname, '../../../plugin/bin') + path.sep;
  const loaded = JSON.parse(r.stdout).filter((p) => p.startsWith(bin)).map((p) => path.relative(bin, p).split(path.sep).join('/')).sort();
  assert.deepEqual(loaded, ['lib/hooks/git-command.js', 'lib/lane/names.js']);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/bin-lib/lane/names.test.js`
Expected: FAIL with "Cannot find module '../../../plugin/bin/lib/lane/names'"

- [ ] **Step 3: Implement `commandsOf` and `displayName` in `plugin/bin/lib/lane/names.js`**

Requires `fs`, `path` and `../hooks/git-command` only. `displayName(folder, words)` returns `folder + SEPARATOR + words.join(' ')`; every returned command's `name` is `displayName(folder, words)`. Decisions the tests leave to the code:

- The walk starts at the real path of `cwd` (one `fs.realpathSync` in a try; on a throw, `cwd` as given). That is the file's only `realpathSync` token, and the default `exists = fs.existsSync` its only `existsSync` token. `forEachShellSegment` gets `{ pathImpl }`.
- Whole-call rule: a segment whose `quoting.raw[i]` holds, at characters marked `b` in `quoting.spanKinds[i]`, a backtick, or a `$(` whose next character is not `(`, makes the whole call one command. Its folder is the start folder's; its words are `String(callText).split(/\s+/).filter(Boolean)` with `/\d+/g` → `<n>` and no path replaced.
- Every other segment, first visit only (`again` falsy), in the spec's order 1–5. Keep words aligned with `quoting` by running `dropRedirections` over positions: `const kept = dropRedirections(t.map((_, i) => i), quoting)` (it decides from `raw`, `spanKinds` and `leadQuoted` only, so the kept tokens are the kept positions). An assignment word is a `raw[i]` matching `/^[A-Za-z_][A-Za-z0-9_]*=/` with every character up to and including the `=` marked `b`; drop them while they lead. Skip the segment when no word is left or the first is `cd`, `pushd` or `popd`.
- Path words read the walker's values `t`. A word holding blanks is always split on `/\s+/` first (the spec's rule, settled at planning in `## Planning Decisions`: no whole-word path check comes first); its pieces are judged as below (each counts as a non-first word), runs of path pieces collapse to one `<files>`, and the pieces are joined with one space. A word without blanks is a path word when it is not the first word, has no leading `-`, holds `/` or `.`, `effCwd !== null`, and `exists(pathImpl.resolve(effCwd, word))`. Runs of neighbouring path words collapse to one `<files>`. Then `/\d+/g` → `<n>` on every word that is not `<files>`.
- `folder`: `<outside>` when `effCwd` is `null` or `worktreeRoot` is falsy; else `rel = pathImpl.relative(worktreeRoot, effCwd)`: `''` → `.`; `rel === '..'`, `rel.startsWith('..' + pathImpl.sep)` or `pathImpl.isAbsolute(rel)` → `<outside>`; else `rel.split(pathImpl.sep).join('/')`.
- No regex here has a nested quantifier; each scan is one pass over one word.

Deleting any one path-word condition turns its row in "each path-word condition decides on its own" red; deleting the `again` filter turns "named once" red; dropping the realpath turns Review Focus 1's test red.

- [ ] **Step 4: Add the path-guard allowlist entry**

In `tests/path-guard-conformance.test.js`'s `ALLOWLIST`, in path order: `'lib/lane/names.js': { existsSync: 1, realpathSync: 1, reason: 'existsSync is the default exists() that turns an argument word into <files> in a command name: presence is the whole question, nothing at the path is read, written or trusted, and tests inject their own; realpathSync resolves the session cwd once so a symlinked cwd names folders against the real worktree root repositoryOf returns, falling back to the cwd as given on a throw.' }`.

- [ ] **Step 5: Run the tests to verify they pass**

Run: `node --test tests/bin-lib/lane/names.test.js`
Expected: PASS

Run: `node --test tests/path-guard-conformance.test.js`
Expected: PASS

- [ ] **Step 6: Pin linearity in `perf/lane-names-linearity.test.js`**

Header per regex-scan-linearity: record #6855, "deliberately NOT part of `npm test`", `Run with: npm run test:perf`, and each shape with its measured time (the walker probe above found no super-linear shape). `BUDGET_MS = 2000`; each test times one `commandsOf` call (`cwd` and `worktreeRoot` `path.resolve('/wt')`) with `performance.now()` and asserts the verdict and the time:
- `'npm test; '.repeat(20000)` → 20000 commands, every name `. · npm test`;
- `'echo ' + '1'.repeat(200000)` → `['. · echo <n>']`;
- `'echo ' + '$(a '.repeat(20000)` → one command of 20001 words;
- `'pnpm vitest run ' + 'src/a.test.ts '.repeat(20000)` with `exists: () => true` → `['. · pnpm vitest run <files>']`;
- `'bash -c "' + 'a/b '.repeat(50000) + '"'` with `exists: (p) => !p.includes(' ')` → `['. · bash -c <files>']`.

Run: `node --test perf/lane-names-linearity.test.js`
Expected: PASS, 5 tests

- [ ] **Step 7: Replay the recorded Bash commands through `commandsOf` (shell-scanner-bash-differential)**

A scratch script outside the repository (never committed) reads every `*.jsonl` under `$CLAUDE_CONFIG_DIR/projects` (else `~/.claude/projects`), collects each `tool_use` block with `name: 'Bash'` and a string `input.command`, de-duplicates, and calls `commandsOf(cmd, { cwd: '/wt', worktreeRoot: '/wt', exists: () => false })` directly, one try/catch per command. It prints: files read, calls, distinct calls, throws (the first 5 throwing commands cut to 80 characters), names produced, distinct names, whole-call commands, an independent count of distinct calls matching `` /\$\((?!\()|`/ `` (an upper bound on the whole-call count, since it ignores quoting), and the 30 most frequent names. It reads commands; it never runs one.

Run: `mkdir -p "$PIPELINE_RUN_DIR/evidence"`, then the script with its stdout redirected to `"$PIPELINE_RUN_DIR/evidence/lane-names-replay.txt"`
Expected: throws 0; whole-call commands ≤ the independent count; the 30 names read as command names (no stray quote, no `$(` fragment outside a whole-call name). A throw or a fragment is a Step 3 bug: fix it, add its command as a test row, re-run.

Record it: `node "${CLAUDE_PLUGIN_ROOT}/bin/log-decision.js" --run "$PIPELINE_RUN_DIR" --section "/build" --status AUTO --step "AC evidence" --text-file "{text-file}"`, the text file holding one line: the replay's purpose (names.js over recorded Bash calls, per shell-scanner-bash-differential), the script's command shape, the distinct-call, throw, whole-call and independent counts, and the evidence path.

- [ ] **Step 8: Commit**

```bash
git add plugin/bin/lib/lane/names.js tests/bin-lib/lane/names.test.js perf/lane-names-linearity.test.js tests/path-guard-conformance.test.js
git commit -m "Add lane command names — commandsOf and displayName over the shell-segment walker"
```

### Task 4: Weights table reader, lookupCall and nominate

**Role:** integration
**Review risk:** high

**Files:**
- Create: `plugin/bin/lib/lane/table.js`
- Test: `tests/bin-lib/lane/table.test.js`

**Interfaces:**
- Consumes: `tableFile(home, key)`, `weightsDir(home)`, `TABLE_RUNS_KEPT` from `paths.js`; `withLaneLock(home, fn, { waitMs })` from `lock.js`; `writeFileAtomic(path, text)` from `../atomic-write`; `waitBoundMs`, `usualRunMs` from Task 1; `commandsOf` from Task 3 (tests only).
- Produces (exported): `HEAVY_COST_MS`, `JUDGE_AFTER`, `RECENT`, `NOT_HEAVY_DAYS`, `MEASURING_DAYS`, `IDLE_CORES`; `readTable(home, key, { now = Date.now() } = {}): { v: 1, repositoryKey, repository, rows }`; `lookupCall(table, commands: Array<{ name: string }>): { heavy, weight, usualRunMs, waitBoundMs, takesLaneItself, heavyNames, measuringNames, unknownNames }`; `nominate(home, key, repository, names: string[], { now = Date.now(), waitMs, read } = {}): { [name]: Row } | null` — the rows it added, or `null` when it added none or met a `v`-not-1 file. Also `isCount(v: unknown): boolean` — `Number.isFinite(v) && v >= 0`, the one numeric test `lookupCall`, `recompute`, `judge` and `writeDeclared` use.
- Produces (internal, used by Tasks 5 and 6): `updateTable(home, key, { now, waitMs, read = fs.readFileSync }, change: (table) => result | null): result | null`, the one writer frame; `isUnknown(row, now): boolean` (`state: 'not-heavy'` and `judgedAt` parses to more than `NOT_HEAVY_DAYS` before `now`).

- [ ] **Step 1: Write the failing test**

```js
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const cp = require('child_process');
const { scratchDir } = require('../../helpers/tmp-dir');
const T = require('../../../plugin/bin/lib/lane/table');
const N = require('../../../plugin/bin/lib/lane/names');
const { tableFile } = require('../../../plugin/bin/lib/lane/paths');
const { withLaneLock } = require('../../../plugin/bin/lib/lane/lock');

const KEY = '/r/.git';
const DAY = 86400000;
const NOW = Date.parse('2026-12-08T10:00:00.000Z');
const iso = (ms) => new Date(ms).toISOString();
const home = () => scratchDir('ct-lane-tbl-');
const put = (h, t) => { fs.mkdirSync(path.dirname(tableFile(h, KEY)), { recursive: true }); fs.writeFileSync(tableFile(h, KEY), typeof t === 'string' ? t : JSON.stringify(t)); };
const disk = (h) => fs.readFileSync(tableFile(h, KEY), 'utf8');
const row = (over) => ({ state: 'heavy', source: 'learned', nominatedAt: iso(NOW), judgedAt: iso(NOW), reason: null, weight: 1, usualRunMs: null, costMedianMs: null, startsDocker: false, takesLaneItself: false, runs: [], ...over });
const table = (rows) => ({ v: 1, repositoryKey: KEY, repository: 'dispatch', rows });
const ROOT = path.resolve('/wt');
const cmds = (call) => N.commandsOf(call, { cwd: ROOT, worktreeRoot: ROOT, exists: () => false });
const BUILD = '. · pnpm --filter web build';
const EMPTY = { v: 1, repositoryKey: KEY, repository: null, rows: {} };

test('AC9.1: nominate adds a measuring learned row with nominatedAt now and no runs', () => {
  const h = home();
  const want = { state: 'measuring', source: 'learned', nominatedAt: iso(NOW), judgedAt: null, reason: null, weight: null, usualRunMs: null, costMedianMs: null, startsDocker: false, takesLaneItself: false, runs: [] };
  assert.deepEqual(T.nominate(h, KEY, 'dispatch', [BUILD], { now: NOW }), { [BUILD]: want });
  assert.deepEqual(JSON.parse(disk(h)), { v: 1, repositoryKey: KEY, repository: 'dispatch', rows: { [BUILD]: want } });
});
test('AC9.2: a second nominate of the same name changes nothing', () => {
  const h = home();
  T.nominate(h, KEY, 'dispatch', [BUILD], { now: NOW });
  const before = disk(h);
  assert.equal(T.nominate(h, KEY, 'dispatch', [BUILD], { now: NOW + 1000 }), null);
  assert.equal(disk(h), before);
});
test('AC9.3: lookupCall reports a nominated command under measuring and the call as not heavy', () => {
  const h = home();
  T.nominate(h, KEY, 'dispatch', [BUILD], { now: NOW });
  assert.deepEqual(T.lookupCall(T.readTable(h, KEY, { now: NOW }), [{ name: BUILD }]),
    { heavy: false, weight: null, usualRunMs: null, waitBoundMs: null, takesLaneItself: false, heavyNames: [], measuringNames: [BUILD], unknownNames: [] });
});

test('AC11.2: a not-heavy row judged more than 7 days ago reads as unknown, and nominate replaces it whole', () => {
  const h = home();
  const name = '. · pnpm eslint <files>';
  put(h, table({ [name]: row({ state: 'not-heavy', reason: 'under-cost', runs: [{ at: iso(NOW), wallMs: 4000, cpuMs: 3000, withRoom: true, startsDocker: false, workers: null, exitCode: 0 }] }) }));
  const later = NOW + 7 * DAY + 1000;
  assert.equal(T.readTable(h, KEY, { now: NOW + 7 * DAY }).rows[name].state, 'not-heavy');
  assert.equal(T.readTable(h, KEY, { now: later }).rows[name].state, 'unknown');
  assert.deepEqual(T.lookupCall(T.readTable(h, KEY, { now: later }), [{ name }]).unknownNames, [name]);
  const out = T.nominate(h, KEY, 'dispatch', [name], { now: later });
  assert.deepEqual([out[name].state, out[name].runs, out[name].nominatedAt, out[name].judgedAt], ['measuring', [], iso(later), null]);
});

test('AC16.2: readTable takes no lock, and a missing or unreadable table reads as empty', () => {
  const h = home();
  assert.deepEqual(T.readTable(h, KEY, { now: NOW }), EMPTY);
  put(h, table({ x: row() }));
  withLaneLock(h, () => assert.equal(T.readTable(h, KEY, { now: NOW }).rows.x.state, 'heavy'));
  const d = home();
  fs.mkdirSync(tableFile(d, KEY), { recursive: true }); // EISDIR
  assert.deepEqual(T.readTable(d, KEY, { now: NOW }), EMPTY);
});

const SCENE3 = table({
  '. · pnpm --filter web exec tsc --noEmit': row({ weight: 1, usualRunMs: 8000, costMedianMs: 11000 }),
  '. · pnpm --filter hub exec tsc --noEmit': row({ weight: 1, usualRunMs: 22000, costMedianMs: 27000 }),
  'apps/web · pnpm vitest run': row({ weight: 4, usualRunMs: 41000, costMedianMs: 96000 }),
  'apps/web · pnpm vitest run <files>': row({ weight: 1, usualRunMs: 9000, costMedianMs: 9000 }),
  [BUILD]: row({ state: 'measuring', judgedAt: null, weight: null }),
  '. · pnpm eslint <files>': row({ state: 'not-heavy', reason: 'under-cost', weight: null, usualRunMs: 4000, costMedianMs: 3000 }),
  '. · pnpm --filter web dev': row({ state: 'not-heavy', reason: 'idles', weight: null, costMedianMs: 40000 }),
  '. · gh pr checks <n> --watch': row({ state: 'not-heavy', reason: 'under-cost', weight: null, usualRunMs: 90000, costMedianMs: 0 }),
  '. · docker compose run web-e2e': row({ state: 'not-heavy', reason: 'under-cost', weight: null, usualRunMs: 180000, costMedianMs: 2000, startsDocker: true }),
});

test('AC17.1: on Scene 3, the Scene 2 call is heavy, weight 4, wait bound 82 s', () => {
  assert.deepEqual(T.lookupCall(SCENE3, cmds('cd apps/web && pnpm vitest run 2>&1 | tail -3')), {
    heavy: true, weight: 4, usualRunMs: 41000, waitBoundMs: 82000, takesLaneItself: false,
    heavyNames: ['apps/web · pnpm vitest run'], measuringNames: [], unknownNames: ['apps/web · tail -<n>'] });
});
test('AC17.2: two heavy commands take the heavier weight and the summed usual run', () => {
  const t = table({ '. · pnpm exec tsc --noEmit': row({ weight: 1, usualRunMs: 8000 }), '. · pnpm vitest run': row({ weight: 4, usualRunMs: 41000 }) });
  const out = T.lookupCall(t, cmds('pnpm exec tsc --noEmit && pnpm vitest run'));
  assert.deepEqual([out.heavy, out.weight, out.usualRunMs, out.waitBoundMs], [true, 4, 49000, 98000]);
  const none = T.lookupCall(table({ '. · pnpm vitest run': row({ weight: 4, usualRunMs: null }) }), cmds('pnpm vitest run'));
  assert.deepEqual([none.usualRunMs, none.waitBoundMs], [null, 20000]);
});
test('AC17.3: a heavy row with takesLaneItself makes the call takesLaneItself; a not-heavy command adds nothing', () => {
  const t = table({ '. · npm test': row({ source: 'declared', weight: 6, takesLaneItself: true, nominatedAt: null }) });
  assert.equal(T.lookupCall(t, cmds('npm test')).takesLaneItself, true);
  assert.deepEqual(T.lookupCall(SCENE3, cmds('pnpm --filter web dev')), {
    heavy: false, weight: null, usualRunMs: null, waitBoundMs: null, takesLaneItself: false, heavyNames: [], measuringNames: [], unknownNames: [] });
});

test('AC25.1: a writer drops a measuring row whose latest activity is more than 7 days old', () => {
  const h = home();
  put(h, table({
    old: row({ state: 'measuring', judgedAt: null, weight: null, nominatedAt: iso(NOW - 8 * DAY) }),
    active: row({ state: 'measuring', judgedAt: null, weight: null, nominatedAt: iso(NOW - 8 * DAY), runs: [{ at: iso(NOW - 2 * DAY), wallMs: 1, cpuMs: 1, withRoom: false, startsDocker: false, workers: null, exitCode: 0 }] }),
  }));
  T.nominate(h, KEY, 'dispatch', ['new'], { now: NOW });
  assert.deepEqual(Object.keys(JSON.parse(disk(h)).rows).sort(), ['active', 'new']);
});
test('AC25.2: heavy, not-heavy and declared rows are never dropped, however old', () => {
  const h = home();
  const old = iso(NOW - 400 * DAY);
  put(h, table({ a: row({ nominatedAt: old, judgedAt: old }), b: row({ state: 'not-heavy', reason: 'under-cost', nominatedAt: old, judgedAt: old }), c: row({ source: 'declared', nominatedAt: null, judgedAt: old }) }));
  T.nominate(h, KEY, 'dispatch', ['new'], { now: NOW });
  assert.deepEqual(Object.keys(JSON.parse(disk(h)).rows).sort(), ['a', 'b', 'c', 'new']);
});

test('AC26.1: nominate replaces an unparseable table, starting from an empty one', () => {
  const h = home();
  put(h, '{');
  T.nominate(h, KEY, 'dispatch', [BUILD], { now: NOW });
  assert.deepEqual(Object.keys(JSON.parse(disk(h)).rows), [BUILD]);
});
test('AC26.2: nominate leaves a table whose v is not 1 untouched and returns null', () => {
  const h = home();
  put(h, '{"v":2,"rows":{}}');
  assert.equal(T.nominate(h, KEY, 'dispatch', [BUILD], { now: NOW }), null);
  assert.equal(disk(h), '{"v":2,"rows":{}}');
});
test('AC26.3: readTable reads an unparseable table and a v-not-1 table as empty', () => {
  for (const text of ['{', '{"v":2,"rows":{"x":{}}}']) {
    const h = home();
    put(h, text);
    assert.deepEqual(T.readTable(h, KEY, { now: NOW }), EMPTY, text);
  }
});

test('readTable, lookupCall and commandsOf start no process', () => {
  const h = home();
  put(h, SCENE3);
  const names = ['spawn', 'spawnSync', 'execFileSync', 'execFile', 'execSync', 'exec', 'fork'];
  const saved = names.map((n) => cp[n]);
  for (const n of names) cp[n] = () => { throw new Error('process started: ' + n); };
  try {
    assert.equal(T.lookupCall(T.readTable(h, KEY, { now: NOW }), cmds('cd apps/web && pnpm vitest run')).weight, 4);
  } finally {
    names.forEach((n, i) => { cp[n] = saved[i]; });
  }
});

// Review Focus 3
test('a v:1 table of the wrong shape never throws on the hook path', () => {
  for (const text of ['{"v":1,"rows":null}', '{"v":1,"rows":[]}', '{"v":1}']) {
    const h = home();
    put(h, text);
    assert.deepEqual(T.readTable(h, KEY, { now: NOW }).rows, {}, text);
  }
  const t = table({ '. · npm test': null, '. · ls': { state: 'heavy' } });
  assert.deepEqual(T.lookupCall(t, cmds('npm test')).unknownNames, ['. · npm test']);
  assert.equal(T.lookupCall(t, cmds('ls')).weight, 1);
});
// Plan review: invalid numbers
test('lookupCall reads a NaN, Infinity or negative weight as 1 and a non-finite usualRunMs as none', () => {
  for (const bad of [NaN, Infinity, -2]) {
    const out = T.lookupCall(table({ '. · npm test': row({ weight: bad, usualRunMs: bad }) }), cmds('npm test'));
    assert.deepEqual([out.heavy, out.weight, out.usualRunMs, out.waitBoundMs], [true, 1, null, 20000], String(bad));
  }
});
// Review Focus 4
test('now that is NaN or null throws a TypeError; a stored date that does not parse is never dropped or read as unknown', () => {
  const h = home();
  for (const now of [NaN, null]) {
    assert.throws(() => T.readTable(h, KEY, { now }), TypeError);
    assert.throws(() => T.nominate(h, KEY, 'dispatch', [BUILD], { now }), TypeError);
  }
  put(h, table({ m: row({ state: 'measuring', judgedAt: null, weight: null, nominatedAt: 'garbage' }), n: row({ state: 'not-heavy', reason: 'under-cost', judgedAt: 'garbage' }) }));
  assert.equal(T.readTable(h, KEY, { now: NOW }).rows.n.state, 'not-heavy');
  T.nominate(h, KEY, 'dispatch', ['new'], { now: NOW });
  assert.deepEqual(Object.keys(JSON.parse(disk(h)).rows).sort(), ['m', 'n', 'new']);
});
// Review Focus 5
test('a writer throws on a table path it cannot read (EISDIR) and leaves it alone', () => {
  const h = home();
  fs.mkdirSync(tableFile(h, KEY), { recursive: true });
  assert.throws(() => T.nominate(h, KEY, 'dispatch', [BUILD], { now: NOW }), { code: 'EISDIR' });
  assert.ok(fs.statSync(tableFile(h, KEY)).isDirectory());
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/bin-lib/lane/table.test.js`
Expected: FAIL with "Cannot find module '../../../plugin/bin/lib/lane/table'"

- [ ] **Step 3: Implement `readTable`, `lookupCall`, `nominate` and the writer frame in `plugin/bin/lib/lane/table.js`**

- `now` is milliseconds since the epoch; every function that takes it throws `TypeError` unless `Number.isFinite(now)`. Times are stored as `new Date(now).toISOString()` and read with `Date.parse`; a `NaN` there never counts as old.
- A file is a table when it parses to a plain object with `v === 1` and `rows` a plain object (not `null`, not an array). It is a refusal when it parses to an object with an own `v` that is not 1. Any other file that exists is unparseable.
- `readTable`: `fs.readFileSync` in one try; any read error, a refusal or an unparseable file → `{ v: 1, repositoryKey: key, repository: null, rows: {} }`. Otherwise `{ v: 1, repositoryKey: table.repositoryKey, repository: table.repository ?? null, rows }`, where each row that `isUnknown(row, now)` is a copy with `state: 'unknown'`. No lock.
- `lookupCall`: each command's row is read with `Object.hasOwn(table.rows, name)`. A row with `state` `heavy`, `measuring` or `not-heavy` is placed by it; every other case (no row, a non-object row, `state: 'unknown'`, any other value) is unknown. Lists keep call order, one entry per command. A heavy row's weight is its `weight` when that is a positive finite number, else 1. `usualRunMs` is the sum over heavy commands, `null` when any heavy row's is not a finite number ≥ 0 (`isCount`, below); `waitBoundMs` is `waitBoundMs(usualRunMs)` when heavy, else `null`.
- `updateTable`: inside `withLaneLock(home, fn, { waitMs })` — read with `read(file, 'utf8')` (ENOENT → empty table; any other error propagates, so nothing is written); a refusal returns `null` without calling `change`; an unparseable file becomes an empty table marked replaced; drop every `measuring` row whose latest activity (`nominatedAt`, or its last run's `at` when later) parses to more than `MEASURING_DAYS` before `now`; call `change(table)`; write `JSON.stringify(table)` with `writeFileAtomic` (after `fs.mkdirSync(weightsDir(home), { recursive: true })`) only when `change` returned non-`null`; the measuring-row drop and the unparseable-file replace ride that write and are never written alone, so a writer that changes no row leaves the file byte-identical (AC23 as written — `Decided by the user at planning` in the spec's `## Planning Decisions`); return `change`'s result. A row whose `runs` is not an array is read as `runs: []`.
- `nominate`: for each name the table does not hold (`Object.hasOwn`) or holds as unknown, set the row exactly as AC9.1's `want` with `nominatedAt: new Date(now).toISOString()`; set `table.repository = repository`; return the added rows keyed by name, or `null`.

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test tests/bin-lib/lane/table.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add plugin/bin/lib/lane/table.js tests/bin-lib/lane/table.test.js
git commit -m "Add the lane weights table reader — readTable, lookupCall, nominate and the locked writer frame"
```

### Task 5: recordMeasurement and the judgement rules

**Role:** judgment
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/lane/table.js`
- Test: `tests/bin-lib/lane/table.test.js`

**Interfaces:**
- Consumes: `updateTable` (Task 4); `usualRunMs` (Task 1); `RECENT`.
- Produces: `recordMeasurement(home, key, name, run: { at: string, wallMs: number, cpuMs: number|null, withRoom: boolean, startsDocker: boolean }, { now = Date.now(), waitMs, read } = {}): Row | null`; internal `recompute(row)` (sets `usualRunMs`, `costMedianMs` and `startsDocker` from `row.runs`) and `median(numbers)`, both reused by Task 6.

- [ ] **Step 1: Write the failing tests (append to `tests/bin-lib/lane/table.test.js`)**

```js
const run = (cpuMs, wallMs, withRoom, over = {}) => ({ at: iso(NOW), wallMs, cpuMs, withRoom, startsDocker: false, ...over });
const learn = (h, name, runs, t0 = NOW) => {
  T.nominate(h, KEY, 'dispatch', [name], { now: t0 });
  let out = null;
  runs.forEach((r, i) => { out = T.recordMeasurement(h, KEY, name, r, { now: t0 + (i + 1) * 1000 }); });
  return out;
};
const three = (cpuMs, wallMs, withRoom) => [1, 2, 3].map(() => run(cpuMs, wallMs, withRoom));

test('AC10.1: three runs of 11 300 cpu-ms over 8 200 wall-ms with room judge heavy, weight 1, usualRunMs 8200', () => {
  const r = learn(home(), BUILD, three(11300, 8200, true));
  assert.deepEqual([r.state, r.weight, r.usualRunMs, r.costMedianMs, r.reason, r.judgedAt], ['heavy', 1, 8200, 11300, null, iso(NOW + 3000)]);
  assert.equal(learn(home(), BUILD, three(11300, 8200, true).slice(0, 2)).state, 'measuring');
});
test('AC10.2: three of 96 000 cpu-ms over 41 000 wall-ms with room judge heavy, weight 2', () => {
  assert.equal(learn(home(), BUILD, three(96000, 41000, true)).weight, 2);
});
test('AC10.3: with only two of the three runs having room it is heavy with weight 1', () => {
  const r = learn(home(), BUILD, [run(96000, 41000, true), run(96000, 41000, true), run(96000, 41000, false)]);
  assert.deepEqual([r.state, r.weight], ['heavy', 1]);
});

test('AC11.1: three runs of 3 000 cpu-ms judge not-heavy, under-cost, judgedAt set', () => {
  const r = learn(home(), BUILD, three(3000, 4000, true));
  assert.deepEqual([r.state, r.reason, r.judgedAt], ['not-heavy', 'under-cost', iso(NOW + 3000)]);
});
test('AC11.2: through the real writers, that row reads as unknown 7 days and one second later, and nominate resets it', () => {
  const h = home();
  learn(h, BUILD, three(3000, 4000, true));
  const later = NOW + 3000 + 7 * DAY + 1000;
  assert.equal(T.readTable(h, KEY, { now: later }).rows[BUILD].state, 'unknown');
  assert.equal(T.nominate(h, KEY, 'dispatch', [BUILD], { now: later })[BUILD].state, 'measuring');
});

test('AC12.1: 40 000 cpu-ms over 300 000 wall-ms with room (0.13 cores) judge not-heavy, idles', () => {
  const r = learn(home(), BUILD, three(40000, 300000, true));
  assert.deepEqual([r.state, r.reason], ['not-heavy', 'idles']);
});
test('AC12.2: the same three with no room judge heavy, weight 1', () => {
  const r = learn(home(), BUILD, three(40000, 300000, false));
  assert.deepEqual([r.state, r.weight, r.reason], ['heavy', 1, null]);
});

test('AC13.1: a heavy row becomes not-heavy, under-cost, at the write that takes its recent median under 5 000', () => {
  const h = home();
  learn(h, BUILD, three(11300, 8200, true));
  let r;
  for (let i = 0; i < 3; i++) r = T.recordMeasurement(h, KEY, BUILD, run(1000, 8200, true), { now: NOW + 10000 + i });
  assert.equal(r.state, 'heavy'); // median (1000 + 11300) / 2 = 6150
  r = T.recordMeasurement(h, KEY, BUILD, run(1000, 8200, true), { now: NOW + 20000 });
  assert.deepEqual([r.state, r.reason, r.judgedAt], ['not-heavy', 'under-cost', iso(NOW + 20000)]);
});
test('AC13.2: a cpuMs: null run counts for the usual run time but not for cost or weight', () => {
  const h = home();
  learn(h, BUILD, three(96000, 41000, true));
  const r = T.recordMeasurement(h, KEY, BUILD, run(null, 60000, true), { now: NOW + 9000 });
  assert.deepEqual([r.usualRunMs, r.costMedianMs, r.weight, r.runs.length], [60000, 96000, 2, 4]);
});

test('AC14.1: startsDocker holds while any of the last 20 runs has it', () => {
  const h = home();
  let r = learn(h, BUILD, [run(1000, 1000, true, { startsDocker: true })]);
  assert.equal(r.startsDocker, true);
  for (let i = 0; i < 19; i++) r = T.recordMeasurement(h, KEY, BUILD, run(1000, 1000, true), { now: NOW + 5000 + i });
  assert.equal(r.startsDocker, true);
  r = T.recordMeasurement(h, KEY, BUILD, run(1000, 1000, true), { now: NOW + 6000 });
  assert.deepEqual([r.startsDocker, r.runs.length], [false, 20]);
});

test('AC21.1: a measuring row whose three runs all have cpuMs null stays measuring', () => {
  assert.equal(learn(home(), BUILD, three(null, 5000, true)).state, 'measuring');
});
test('AC21.2: a heavy row whose recent runs all have cpuMs null keeps its state and weight', () => {
  const h = home();
  const nulls = [1, 2, 3].map(() => ({ ...run(null, 41000, true), workers: null, exitCode: 0 }));
  put(h, table({ [BUILD]: row({ weight: 2, usualRunMs: 41000, runs: nulls }) }));
  const r = T.recordMeasurement(h, KEY, BUILD, run(null, 41000, true), { now: NOW });
  assert.deepEqual([r.state, r.weight, r.costMedianMs, r.judgedAt], ['heavy', 2, null, iso(NOW)]);
});

test('AC22.1: an even count takes the mean of the two middle values (4 000, 4 000, 6 000 plus 6 000 is 5 000: stays heavy)', () => {
  const h = home();
  const runs = [4000, 4000, 6000].map((c) => ({ ...run(c, 5000, false), workers: null, exitCode: 0 }));
  put(h, table({ [BUILD]: row({ weight: 1, runs }) }));
  const r = T.recordMeasurement(h, KEY, BUILD, run(6000, 5000, false), { now: NOW });
  assert.deepEqual([r.state, r.costMedianMs], ['heavy', 5000]);
});

test('AC23.1: on a declared or gate row recordMeasurement leaves the file byte-identical and returns null', () => {
  for (const source of ['declared', 'gate']) {
    const h = home();
    put(h, table({ [BUILD]: row({ source, weight: 6, nominatedAt: null }) }));
    const before = disk(h);
    assert.equal(T.recordMeasurement(h, KEY, BUILD, run(1000, 1000, true), { now: NOW }), null);
    assert.equal(disk(h), before);
  }
});
test('AC23.2: on a not-heavy row inside its 7 days it appends and recomputes, keeping state, reason and judgedAt', () => {
  const h = home();
  learn(h, BUILD, three(3000, 4000, true));
  const r = T.recordMeasurement(h, KEY, BUILD, run(3000, 90000, true, { startsDocker: true }), { now: NOW + DAY });
  assert.deepEqual([r.state, r.reason, r.judgedAt, r.runs.length, r.usualRunMs, r.costMedianMs, r.startsDocker],
    ['not-heavy', 'under-cost', iso(NOW + 3000), 4, 90000, 3000, true]);
});
test('AC23.3: for a name the table does not hold it writes nothing and returns null', () => {
  const h = home();
  assert.equal(T.recordMeasurement(h, KEY, BUILD, run(1000, 1000, true), { now: NOW }), null);
  assert.equal(fs.existsSync(tableFile(h, KEY)), false);
  T.nominate(h, KEY, 'dispatch', ['other'], { now: NOW });
  const before = disk(h);
  assert.equal(T.recordMeasurement(h, KEY, BUILD, run(1000, 1000, true), { now: NOW }), null);
  assert.equal(disk(h), before);
});
// Plan review: invalid numbers
test('a NaN, Infinity or negative cpuMs is stored as null and judged as no reading; a non-finite or negative wallMs throws', () => {
  for (const bad of [NaN, Infinity, -1]) {
    const h = home();
    T.nominate(h, KEY, 'dispatch', [BUILD], { now: NOW });
    let r;
    for (let i = 0; i < 3; i++) r = T.recordMeasurement(h, KEY, BUILD, run(bad, 8200, true), { now: NOW + i });
    assert.deepEqual([r.state, r.costMedianMs, r.runs.map((x) => x.cpuMs)], ['measuring', null, [null, null, null]], String(bad));
    assert.throws(() => T.recordMeasurement(h, KEY, BUILD, run(1000, bad, true), { now: NOW + 9 }), TypeError, String(bad));
  }
  assert.throws(() => T.recordMeasurement(home(), KEY, BUILD, run(1000, undefined, true), { now: NOW }), TypeError);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/bin-lib/lane/table.test.js`
Expected: FAIL with "T.recordMeasurement is not a function"

- [ ] **Step 3: Implement `recordMeasurement`, `recompute` and `median` in `plugin/bin/lib/lane/table.js`**

Through `updateTable`. No row (`Object.hasOwn`), or a `declared`/`gate` row → `null`, nothing changed. Otherwise append `{ at, wallMs, cpuMs, withRoom, startsDocker, workers: null, exitCode: null }`, keep the last `RECENT`, and `recompute(row)`: `usualRunMs` from Task 1; `costMedianMs = Math.round(median(...))` of the runs whose `cpuMs` is a number, `null` when none; `startsDocker` true when any run has it. Then by state, as the spec's table says: `not-heavy` stops there; `measuring` with fewer than `JUDGE_AFTER` numbered runs, or `heavy` with none, stops there; anything else is judged. A number here is `isCount(v)` (Task 4's `isCount`): `recordMeasurement` throws `TypeError` when `run.wallMs` is not a count, and stores a `cpuMs` that is neither a count nor `null` as `null`, so NaN, Infinity and negative CPU never reach a median (parse-signal-discipline: each invalid input pinned by its own assertion):

```js
function judge(row, now) {
  const numbered = row.runs.filter((r) => isCount(r.cpuMs));
  const before = row.state;
  if (median(numbered.map((r) => r.cpuMs)) < HEAVY_COST_MS) Object.assign(row, { state: 'not-heavy', reason: 'under-cost' });
  else {
    const roomy = numbered.filter((r) => r.withRoom && r.wallMs > 0);
    const rate = roomy.length >= JUDGE_AFTER ? median(roomy.map((r) => r.cpuMs / r.wallMs)) : null;
    if (rate !== null && rate < IDLE_CORES) Object.assign(row, { state: 'not-heavy', reason: 'idles' });
    else Object.assign(row, { state: 'heavy', reason: null, weight: rate === null ? 1 : Math.max(1, Math.round(rate)) });
  }
  if (row.state !== before) row.judgedAt = new Date(now).toISOString();
}
```

`median` sorts a copy ascending and returns the middle value, or the mean of the two middle values for an even count (unrounded; only `costMedianMs` is rounded). A `not-heavy` verdict leaves `weight` as it was. Return the row as written.

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test tests/bin-lib/lane/table.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add plugin/bin/lib/lane/table.js tests/bin-lib/lane/table.test.js
git commit -m "Add recordMeasurement to the lane table — heavy, not-heavy and weight judged from CPU cost"
```

### Task 6: writeDeclared, the lock proofs and the structure entry

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/lane/table.js`
- Test: `tests/bin-lib/lane/table.test.js`
- Modify: `docs/plugin-structure.md`

**Interfaces:**
- Consumes: `updateTable`, `recompute` (Tasks 4, 5); `recordMeasurement(home, key, name, run, { now, waitMs, read })` (Task 5).
- Produces: `writeDeclared(home, key, repository, name, { source: 'declared'|'gate', workers: number, wallMs: number, cpuMs: number|null, exitCode: number|null, takesLaneItself: boolean }, { now = Date.now(), waitMs, read } = {}): Row | null`.

- [ ] **Step 1: Write the failing tests (append to `tests/bin-lib/lane/table.test.js`)**

```js
const { spawn } = require('child_process');
const TABLE_JS = path.resolve(__dirname, '../../../plugin/bin/lib/lane/table.js');
const TEST = '. · npm test';
const declared = (over = {}) => ({ source: 'declared', workers: 6, wallMs: 30000, cpuMs: 90000, exitCode: 0, takesLaneItself: true, ...over });

test('AC15.1: writeDeclared makes a heavy row from its first call with weight 6 and takesLaneItself', () => {
  const r = T.writeDeclared(home(), KEY, 'dispatch', TEST, declared(), { now: NOW });
  assert.deepEqual([r.state, r.source, r.weight, r.takesLaneItself, r.reason, r.nominatedAt, r.judgedAt, r.usualRunMs, r.costMedianMs],
    ['heavy', 'declared', 6, true, null, null, iso(NOW), 30000, 90000]);
  assert.deepEqual(r.runs, [{ at: iso(NOW), wallMs: 30000, cpuMs: 90000, withRoom: false, startsDocker: false, workers: 6, exitCode: 0 }]);
});
test('AC15.2: a later call with workers 4 sets weight 4', () => {
  const h = home();
  T.writeDeclared(h, KEY, 'dispatch', TEST, declared(), { now: NOW });
  const r = T.writeDeclared(h, KEY, 'dispatch', TEST, declared({ workers: 4 }), { now: NOW + 1000 });
  assert.deepEqual([r.weight, r.judgedAt, r.runs.length], [4, iso(NOW), 2]);
});
test('AC15.3: source gate works the same way with the weight the gate passes', () => {
  const r = T.writeDeclared(home(), KEY, 'dispatch', '. · npm run gate', declared({ source: 'gate', workers: 3, takesLaneItself: false }), { now: NOW });
  assert.deepEqual([r.state, r.source, r.weight, r.takesLaneItself], ['heavy', 'gate', 3, false]);
});
test('AC24.1: writeDeclared turns a learned row into a heavy row of the given source, keeping its runs', () => {
  const h = home();
  learn(h, TEST, three(3000, 4000, true));
  const r = T.writeDeclared(h, KEY, 'dispatch', TEST, declared(), { now: NOW + DAY });
  assert.deepEqual([r.state, r.source, r.reason, r.weight, r.runs.length, r.judgedAt], ['heavy', 'declared', null, 6, 4, iso(NOW + DAY)]);
});
test('AC24.2: a later writeDeclared with the other source sets that source', () => {
  const h = home();
  T.writeDeclared(h, KEY, 'dispatch', TEST, declared(), { now: NOW });
  assert.equal(T.writeDeclared(h, KEY, 'dispatch', TEST, declared({ source: 'gate' }), { now: NOW + 1 }).source, 'gate');
});
test('AC24.3: a run with a non-zero exitCode counts in usualRunMs and costMedianMs', () => {
  const h = home();
  T.writeDeclared(h, KEY, 'dispatch', TEST, declared({ wallMs: 1000, cpuMs: 1000 }), { now: NOW });
  const r = T.writeDeclared(h, KEY, 'dispatch', TEST, declared({ wallMs: 9000, cpuMs: 9000, exitCode: 1 }), { now: NOW + 1 });
  assert.deepEqual([r.usualRunMs, r.costMedianMs], [9000, 5000]);
});

test('AC26.1: every writer that changes a row replaces an unparseable table, starting from an empty one; one that changes none leaves it byte-identical', () => {
  const h = home();
  put(h, '{');
  assert.equal(T.recordMeasurement(h, KEY, BUILD, run(1, 1, true), { now: NOW }), null);
  assert.equal(disk(h), '{');
  put(h, '{');
  T.writeDeclared(h, KEY, 'dispatch', TEST, declared(), { now: NOW });
  assert.deepEqual(Object.keys(JSON.parse(disk(h)).rows), [TEST]);
});
test('AC26.2: every writer leaves a table whose v is not 1 untouched and returns null', () => {
  const h = home();
  put(h, '{"v":2,"rows":{}}');
  assert.equal(T.recordMeasurement(h, KEY, BUILD, run(1, 1, true), { now: NOW }), null);
  assert.equal(T.writeDeclared(h, KEY, 'dispatch', TEST, declared(), { now: NOW }), null);
  assert.equal(disk(h), '{"v":2,"rows":{}}');
});
// Plan review: invalid numbers
test('writeDeclared throws TypeError for workers that is not an integer of at least 1 and for a wallMs that is not a count', () => {
  for (const workers of [0, -1, 1.5, NaN, Infinity, undefined]) {
    assert.throws(() => T.writeDeclared(home(), KEY, 'dispatch', TEST, declared({ workers }), { now: NOW }), TypeError, String(workers));
  }
  for (const wallMs of [NaN, -1, Infinity]) {
    assert.throws(() => T.writeDeclared(home(), KEY, 'dispatch', TEST, declared({ wallMs }), { now: NOW }), TypeError, String(wallMs));
  }
  const r = T.writeDeclared(home(), KEY, 'dispatch', TEST, declared({ cpuMs: NaN }), { now: NOW });
  assert.equal(r.runs[0].cpuMs, null);
});

test("AC16.1: a second writer attempted between the first writer's read and its write is refused with LOCK_TIMEOUT", () => {
  const h = home();
  T.nominate(h, KEY, 'dispatch', [BUILD], { now: NOW });
  let inner = null;
  const read = (file, enc) => {
    const text = fs.readFileSync(file, enc);
    try { T.recordMeasurement(h, KEY, BUILD, run(2, 2, true), { now: NOW + 2, waitMs: 0 }); } catch (err) { inner = err; }
    return text;
  };
  const first = T.recordMeasurement(h, KEY, BUILD, run(1, 1, true), { now: NOW + 1, read });
  assert.equal(inner && inner.code, 'LOCK_TIMEOUT');
  assert.equal(first.runs.length, 1);
  assert.equal(JSON.parse(disk(h)).rows[BUILD].runs.length, 1);
  assert.equal(T.recordMeasurement(h, KEY, BUILD, run(2, 2, true), { now: NOW + 2 }).runs.length, 2);
});

const child = (args, script) => new Promise((resolve, reject) => {
  const c = spawn(process.execPath, ['-e', script, ...args], { windowsHide: true, timeout: 60000, killSignal: 'SIGKILL' });
  let out = '';
  let err = '';
  c.stdout.on('data', (b) => { out += b; });
  c.stderr.on('data', (b) => { err += b; });
  c.on('error', reject);
  c.on('close', (code) => (code === 0 ? resolve(out) : reject(new Error('child exit ' + code + ': ' + err))));
});
const WRITER = 'const T=require(process.argv[1]);const [h,k,n,t,goAt]=process.argv.slice(2);while(Date.now()<Number(goAt)){}'
  + 'const now=Number(t);T.recordMeasurement(h,k,n,{at:new Date(now).toISOString(),wallMs:1000,cpuMs:1000,withRoom:false,startsDocker:false},{now,waitMs:30000});';
const READER = 'const fs=require("fs");let reads=0,failures=0;'
  + 'while(!fs.existsSync(process.argv[2])){try{JSON.parse(fs.readFileSync(process.argv[1],"utf8"));reads++;}catch(e){failures++;}}'
  + 'process.stdout.write(JSON.stringify({reads,failures}));';

test('AC16.1: 10 child processes each recording once on the same row leave exactly 10 runs; AC27.1: a reader parsing in a loop never fails', async () => {
  const h = home();
  T.nominate(h, KEY, 'dispatch', [BUILD], { now: NOW });
  const stop = path.join(h, 'stop');
  const reader = child([tableFile(h, KEY), stop], READER);
  const goAt = String(Date.now() + 1500);
  await Promise.all(Array.from({ length: 10 }, (_, i) => child([TABLE_JS, h, KEY, BUILD, String(NOW + i + 1), goAt], WRITER)));
  fs.writeFileSync(stop, '');
  const seen = JSON.parse(await reader);
  const runs = JSON.parse(disk(h)).rows[BUILD].runs;
  assert.equal(runs.length, 10);
  assert.equal(new Set(runs.map((r) => r.at)).size, 10);
  assert.equal(seen.failures, 0);
  assert.ok(seen.reads > 0);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/bin-lib/lane/table.test.js`
Expected: FAIL with "T.writeDeclared is not a function"

- [ ] **Step 3: Implement `writeDeclared` in `plugin/bin/lib/lane/table.js`**

Before the lock, throw `TypeError` unless `Number.isInteger(workers) && workers >= 1` and `isCount(wallMs)`; store a `cpuMs` that is neither a count nor `null` as `null`. Through `updateTable`. A new row starts as `{ nominatedAt: null, judgedAt: null, startsDocker: false, runs: [] }`. Set `source`, `state: 'heavy'`, `weight: workers`, `reason: null` and `takesLaneItself`; append `{ at: new Date(now).toISOString(), wallMs, cpuMs, withRoom: false, startsDocker: false, workers, exitCode }`, keep the last `RECENT`, `recompute(row)`; `judgedAt = new Date(now).toISOString()` when `state` changed (a new row counts as changed); `table.repository = repository`; return the row.

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test tests/bin-lib/lane/table.test.js`
Expected: PASS

- [ ] **Step 5: Add the three modules to `docs/plugin-structure.md`'s `plugin/bin/lib/lane/` entry**

On line 101, right after "`mode.js (mode.json — readMode, writeMode, effectiveMode, envOffCause, holdingPreview)`", insert: "`, names.js (#6855: commandsOf — a call's commands, each named <folder> · <words> with digits as <n> and existing paths as <files>, a call holding an unquoted substitution named whole; displayName), table.js (the per-repository weights table: readTable without the lock, lookupCall — a call's heaviness, weight and wait bound — and the writers nominate, recordMeasurement and writeDeclared under withLaneLock, with the judgement rules) and wait-bound.js (waitBoundMs, usualRunMs); paths.js also has repositoryKey/repositoryOf (the git common directory read from the filesystem, no process)`". The entry stays one line.

Run: `grep -c "names.js (#6855: commandsOf" docs/plugin-structure.md`
Expected: `1`

- [ ] **Step 6: Commit**

```bash
git add plugin/bin/lib/lane/table.js tests/bin-lib/lane/table.test.js docs/plugin-structure.md
git commit -m "Add writeDeclared and the lock proofs to the lane table — declared and gate rows, a 10-writer race and a reader"
```

- [ ] **Step 7: Prove the seam test guards the lock (lock-race-test-seam)**

Extract `git archive HEAD` into a fresh scratch folder (never a linked worktree), delete the `withLaneLock(` wrapper in `updateTable` there so its body runs unlocked, and run the seam test in that folder.

Run: `node --test --test-name-pattern "second writer attempted" tests/bin-lib/lane/table.test.js` (cwd: the scratch folder)
Expected: FAIL — `inner` is `null` (the interleaved write went through) and the file holds 1 run after 2 writes. Discard the scratch folder.
