# Engine Sandbox Test Command Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the engine's sandboxed test command (`tests.affected` through `runTestCommand` under `seatbeltProfile`) able to pass on this repository: git's global config becomes absent instead of denied, and the suites that need loopback are left out by one named list.

**Architecture:** `testEnv` sets `HOME` to the command's temporary directory. `tools/run-tests.js` gains `--exclude-from <list>`, applied once to the file set every mode builds. `tests/loopback-suites.txt` names the loopback suites, the project card's `tests.affected` passes it, and a check suite proves each listed file really opens loopback. A darwin measurement through `runTestCommand` is recorded in `docs/engine-setup-measurements.md`.

**Tech Stack:** Node 18+ (CI Node 20), `node --test`, macOS Seatbelt (`sandbox-exec`).

**Spec:** `.claude-tweaks/pipelines/2026-12-01T184228-spec-6453/work/6453-spec.md` (record #6453)

Scope keywords: testEnv, tests.affected, --exclude-from, loopback-suites

## Global Constraints

- `seatbeltProfile` is unchanged: no edit to `seatbeltProfile` or the rules it emits (maintainer decision, spec "Decided"). Loopback stays closed.
- Keep `GIT_CONFIG_GLOBAL: '/dev/null'` and `GIT_CONFIG_NOSYSTEM: '1'` in `testEnv`; add only `HOME: tmpDir`.
- The card's `tests.affected` must match `admit.js`'s `AFFECTED`: `/^[A-Za-z0-9._\/:=-]+( [A-Za-z0-9._\/:=-]+)*$/`.
- The left-out suites are named in exactly one file, `tests/loopback-suites.txt`.
- Other engine parts (#6387, #6393, #6390) are building against `plugin/bin/lib/engine/` in parallel: edits there stay additive (one line in `testEnv`, one header bullet).
- run-tests.js usage errors exit 1, as every existing argument error in that file does (decided by the user at plan review: the spec's `## Plan Review Clarifications` refines AC4's exit 2 to exit 1).
- Governing skill `headless-worker-launch` (quoted verbatim, applicable rows): "| Changing the engine's rights, `seatbeltProfile` or its launch | Re-run `node tools/engine-sandbox-proof.js` on a probed platform; exit 1 (a `REACHED` or `unclear` row, or a failed control) stops the change. Never loosen a setting or drop an attempt to get `blocked` |" and "**Prove from the disk and the command's own result.** `tools/engine-sandbox-proof.js` runs each attempt unsandboxed first (a control that fails proves nothing), counts only a denial the sandbox makes as blocked, and never reads the worker's words. Run it after a change to either module, a CLI upgrade, or on a new platform, then follow `docs/journeys/prove-the-engine-sandbox-again-6383.md`." and "| Copying the probed facts into this skill or another document | They drift from the headers they came from; point at `roles.js` and `worker.js` instead |" (so the `HOME` fact goes in `sandbox.js`'s header, not into a skill).
- Governing skill `git-ground-truth-test-env` (verbatim): "**A git child that supplies ground truth about refusal or trust runs hermetic.** Set `GIT_CONFIG_NOSYSTEM=1` and `GIT_CONFIG_GLOBAL` to the literal string `'/dev/null'` — never `os.devNull`, which is `\\.\nul` on Windows and fails there" — the new live test deliberately strips these to prove `HOME` alone suffices; it must not use `os.devNull` anywhere.
- Governing skill `suite-slot-test-env` (verbatim): "Since #5319 a bare `tools/run-tests.js` (no arguments) selects test files by impact, except when `resolveRunMode` sees `CI` set to any non-empty value or `CT_TEST_SUITE_SLOT_HELD=1`; then it runs the whole set." — a test that spawns `tools/run-tests.js` must build its child env per that skill (`slotEnv`/the helpers it names), never inherit `process.env` raw.
- Governing skill `windows-checkout-test-parity`: list entries are posix-relative; compare paths through the same `path.relative(REPO_ROOT, path.resolve(REPO_ROOT, entry))` normalisation `--files-from` uses, so a Windows checkout compares like with like.

## Review Focus

- An exclusion that leaves zero files must exit 0 with a line, never reach `node --test` with no files (it would auto-discover its defaults and run everything) — Task 2 test `excluded-to-empty`.
- A whole-suite run with an exclusion on win32 must pass the explicit list (root globs would silently re-include excluded files), and an over-long list must fail loudly, never fall back to the full suite — Task 2 test `win32-whole-run-passes-explicit-list`.
- A list entry with a trailing space or CRLF line ending (Windows checkout) must resolve like the LF entry — Task 2 test `crlf-list`.
- `--exclude-from` must not change the run mode: a bare `npm test -- --exclude-from x` still impact-selects (it is pulled out of `rest` by `extractRunFlags`) — Task 2 test `mode-unchanged`.
- A listed suite that stops needing loopback (its listen removed) must fail the check rather than stay silently excluded — Task 4 test AC6.1.

---

### Task 1: `testEnv` sets `HOME` to the command's temporary directory

**Files:**
- Modify: `plugin/bin/lib/engine/sandbox.js` (`testEnv`, ~line 235; header "Test command" bullet, ~lines 32-38)
- Test: `tests/bin-lib/engine/sandbox.test.js` (existing `testEnv` test, ~line 116)
- Test: `tests/bin-lib/engine/worker.test.js` (live macOS section, after ~line 1620)
- Waived `plugin/bin/lib/engine/worker.js`: read only — `runTestCommand` already passes `testEnv(env, { tmpDir })` as the child env; Task 1's live test exercises it unchanged.

**Interfaces:**
- Produces: `testEnv(parentEnv, { tmpDir }) -> { PATH?, USER?, LANG?, HOME: tmpDir, TMPDIR: tmpDir, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' }`

- [ ] **Step 1: Update the unit test** — rename it `'AC1.1 AC1.2: testEnv pins HOME and TMPDIR to the private directory, an empty git config, and no token'` and change the expected object's `HOME` to `'/srv/run/tmp'`. Add one assertion: `Object.keys(testEnv({ ...parent, GIT_DIR: '/x', GIT_WORK_TREE: '/y' }, { tmpDir: '/t' })).filter((k) => k.startsWith('GIT_')).sort()` deep-equals `['GIT_CONFIG_GLOBAL', 'GIT_CONFIG_NOSYSTEM']`.
- [ ] **Step 2: Add the live test** in `worker.test.js`'s macOS section, using its `DARWIN`, `liveReady` and `live()` helpers:
  `test('AC2.1 AC2.2 AC2.3: git with every GIT_* variable stripped starts under the test sandbox', DARWIN, async (t) => { ... })`
  - Command: `env -u GIT_CONFIG_GLOBAL -u GIT_CONFIG_NOSYSTEM git init -q repo; echo "code=$?"`. Assert `got.outcome === 'passed'`, output matches `/code=0/`, and `repo/.git` exists in the copy.
  - Negative control, same test, independent of the host: before the run, create a throwaway directory under the real home (`path.join(os.homedir(), `.engine-home-probe-${process.pid}-${Date.now()}`)`) holding an empty `.gitconfig`, removed in `finally` (the same pattern as the existing `'a sandboxed command cannot write outside the working copy'` test). Run the same command with `HOME="<that dir>"` prepended (`HOME="..." env -u GIT_CONFIG_GLOBAL -u GIT_CONFIG_NOSYSTEM git init -q repo2; echo "code=$?"`). The profile denies reads under the home directory, so assert unconditionally that the output matches `/Operation not permitted/` and `/code=128/`, and `repo2/.git` is absent (AC2.2). On non-darwin hosts the `DARWIN` skip reason is `'the Seatbelt sandbox is macOS only'` (AC2.3).
- [ ] **Step 3: Run both to see them fail**
  Run: `node tools/run-tests.js tests/bin-lib/engine/sandbox.test.js tests/bin-lib/engine/worker.test.js`
  Expected: FAIL — the unit test's `HOME` mismatch, and the live test's first command printing `code=128` with `Operation not permitted` on this Mac.
- [ ] **Step 4: Implement** — in `testEnv`, add `HOME: tmpDir` after the `pick` spread (so it overrides the parent's). Update the header's "Test command" bullet: the command's `HOME` is its private temporary directory, so `$HOME/.gitconfig` is absent and git started without the `GIT_*` variables (a test that builds its own env) reads no global configuration instead of dying on a denied read; npm's cache and logs land there too. Name #6453.
- [ ] **Step 5: Run to verify pass** — same command as Step 3. Expected: PASS (both files).
- [ ] **Step 6: Commit**
  `git add plugin/bin/lib/engine/sandbox.js tests/bin-lib/engine/sandbox.test.js tests/bin-lib/engine/worker.test.js`
  `git commit -m "Set the test command's HOME to its private directory — git starts without a global config (#6453)"`

### Task 2: `tools/run-tests.js --exclude-from <list>`

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `tools/run-tests.js` (`extractRunFlags` ~line 515; new pure helpers beside `readFileList` ~line 139; main wiring after the mode branches, before the shard block ~line 860; argv build ~line 906; header comment ~lines 20-45; `module.exports`)
- Modify: `tests/run-tests-default-run.test.js:50` and `tests/run-tests-shard.test.js:158-160` (exact-shape assertions on `extractRunFlags`' return: add `excludeFrom: null`)
- Create: `tests/run-tests-exclude.test.js`

**Interfaces:**
- Produces: `extractRunFlags(argv) -> { rest, shard, recordDurations, full, excludeFrom: string|null }` (throws `--exclude-from needs a value` like `--shard`).
- Produces: `readExcludeList(text, { exists }) -> string[]` — drops lines whose trimmed form starts with `#`, then delegates to `readFileList` (same *.test.js / repo-relative / exists / non-empty rules and messages).
- Produces: `applyExclusion(files, excluded) -> { files: string[], left: number }` — pure; compares entries after normalising both sides with `.split(/[\\/]/).join('/')`.
- Produces: `excludeRunFiles({ files, excludeFrom, readList, log }) -> { files: string[], empty: boolean }` — the one step every mode's file set passes through: a no-op returning `{ files, empty: false }` when `excludeFrom` is `null`; otherwise reads the list through `readList(excludeFrom)` (throws propagate), applies `applyExclusion`, calls `log` with the stderr line, and sets `empty` when no file is left. Main calls it once, after the four file-set branches.
- Produces: CLI line on stderr when an exclusion is given: `run-tests.js: --exclude-from {list} left out {left} of {before} test files` (plus ` — nothing left to run` when `empty`).

- [ ] **Step 1: Write the failing tests** in `tests/run-tests-exclude.test.js` (header comment naming #6453), importing from `tools/run-tests.js`:
  - `'AC3.1 mode-unchanged: --exclude-from is a run flag and leaves the run mode alone'` — `extractRunFlags(['--exclude-from', 'l.txt'])` deep-equals `{ rest: [], shard: null, recordDurations: null, full: false, excludeFrom: 'l.txt' }`; `resolveRunMode({ ...that, env: {} })` is `'select'`; `extractRunFlags(['--exclude-from'])` throws `/--exclude-from needs a value/`.
  - `'AC3.1: applyExclusion drops every listed file and counts them'` — `applyExclusion(['tests/a.test.js','tests/b.test.js','tests/c.test.js'], ['tests/b.test.js'])` → `{ files: ['tests/a.test.js','tests/c.test.js'], left: 1 }`; a listed file absent from the set counts 0.
  - `'AC3.1 win32: a backslash list entry matches a posix file path'` — `applyExclusion(['tests/a.test.js'], ['tests\\a.test.js']).left === 1`.
  - `'AC4.1: readExcludeList refuses a missing, non-test or out-of-checkout entry, naming it'` — three cases, each `assert.throws(..., /"tests\/missing.test.js"|is not a \*\.test\.js file|is not a repo-relative path/)` with the entry in the message.
  - `'crlf-list: comments, blank lines and CRLF endings read like the LF list'` — `readExcludeList('# why\r\ntests/a.test.js\r\n\r\n', { exists: () => true })` deep-equals `['tests/a.test.js']`.
  - `'AC3.2 AC3.3 AC3.1: a real run with file operands and with --files-from leaves the listed file out'` — spawn `process.execPath tools/run-tests.js --exclude-from <tmp list> <two tiny fixture test files>` and the `--files-from` form, child env built per `suite-slot-test-env`. Assert the excluded fixture's test name is absent from stdout, the other's present, exit 0, and stderr has exactly one line matching `/--exclude-from .* left out 1 of 2 test files/`. Fixtures: write two `*.test.js` files into a scratch dir *inside the checkout* that the suite's own roots do not walk, removed in `after` (check `DEFAULT_ROOTS` and `listTestFiles` to pick the dir; if no such dir exists, use the existing tests' fixture convention for runner spawns in `tests/run-tests-isolation.test.js`).
  - `'AC4.1: a bad list exits 1 before any test runs'` — spawn with a list naming `tests/does-not-exist.test.js`; exit 1, stderr names the entry, stdout has no TAP plan.
  - `'excluded-to-empty: a run whose every file is excluded exits 0 and says so'` — spawn with one file operand that the list also names; exit 0, stderr matches `/left out 1 of 1 test files — nothing left to run/`.
  - `'win32-whole-run-passes-explicit-list'` — pure: export the decision as `testArgRoots({ roots, shard, excluding }) -> roots|null` returning `null` when `shard || excluding`, and assert `buildTestArgs(['tests/a.test.js'], testArgRoots({ roots: ['tests'], shard: null, excluding: true }), { platform: 'win32', nodeMajor: 22, concurrency: 1 })` ends with `'tests/a.test.js'` and holds no `**` glob.
  - `'AC3.1 AC3.2 whole mode: a root-operand run over a fixture directory leaves the listed file out'` — spawn `process.execPath tools/run-tests.js --exclude-from <tmp list> <fixture dir>` (a root operand gives `resolveRunMode` `'whole'` and the roots branch, run-tests.js ~line 856), child env per `suite-slot-test-env`; the fixture dir holds the same two tiny test files; assert the excluded one's test name is absent from stdout, the other's present, exit 0, one `left out 1 of 2 test files` stderr line.
  - `'AC3.1 AC3.2 impact-selected mode: a selected subset passes through the same exclusion step'` — `applyDefaultSelection({ select: () => ({ files: ['tests/a.test.js','tests/b.test.js'], reason: null, base: 'a'.repeat(40), total: 9, otherSuites: [] }), log, exit })` returns the subset; feed it to `excludeRunFiles({ files: subset, excludeFrom: 'l.txt', readList: () => ['tests/b.test.js'], log })` and assert `files` is `['tests/a.test.js']`, `empty` false, and the logged line reads `run-tests.js: --exclude-from l.txt left out 1 of 2 test files`.
  - `'AC3.3: excludeRunFiles is a no-op with no list'` — `excludeRunFiles({ files: ['x.test.js'], excludeFrom: null, readList: () => { throw new Error('read') }, log })` returns `{ files: ['x.test.js'], empty: false }` and logs nothing.
  - `--full` itself is not spawned (it walks the real suite); it shares the roots branch with the root-operand test above and differs only in which roots `listTestFiles` walks.
- [ ] **Step 2: Run to see them fail** — Run: `node tools/run-tests.js tests/run-tests-exclude.test.js` — Expected: FAIL (`readExcludeList is not a function`, etc.).
- [ ] **Step 3: Implement**
  - `extractRunFlags`: handle `--exclude-from <v>` exactly like `--record-durations` (value required, not starting with `--`); return `excludeFrom`.
  - `readExcludeList`, `applyExclusion`, `testArgRoots`, `excludeRunFiles` as in Interfaces; export all four.
  - Main: after the four file-set branches and the zero-files root check, before the shard block — call `excludeRunFiles` once with `readList` reading `readExcludeList(fs.readFileSync(excludeFrom,'utf8'), { exists: isFile })` (entries normalised as `--files-from` does) and `log` printing to stderr; on throw print `run-tests.js: --exclude-from {list}: {message}` and exit 1. When `empty`, exit 0 (before any slot is taken, as the impact `none` case does).
  - Argv: replace `buildTestArgs(files, shard ? null : roots, argOptions)` with `buildTestArgs(files, testArgRoots({ roots, shard, excluding: excludeFrom !== null }), argOptions)`; extend the shard's too-long check to the excluding case with the message `--exclude-from {list}: {reason}` (exit 1 through the existing catch), and keep the win32 full-suite fallback below it from firing on an excluding run (it would re-include the excluded files). Keep `roots` itself unchanged so the slot lane stays the full-suite lane for a whole run.
  - Header comment: one paragraph beside `--files-from`/`--shard` documenting `--exclude-from <list>` (format, every mode, the stderr line, exit 1 on a bad list, exit 0 when nothing is left, #6453).
  - Update the two exact-shape `extractRunFlags` assertions to include `excludeFrom: null`.
- [ ] **Step 4: Run to verify pass** — Run: `node tools/run-tests.js tests/run-tests-exclude.test.js tests/run-tests-default-run.test.js tests/run-tests-shard.test.js tests/run-tests-isolation.test.js` — Expected: PASS.
- [ ] **Step 5: Commit**
  `git add tools/run-tests.js tests/run-tests-exclude.test.js tests/run-tests-default-run.test.js tests/run-tests-shard.test.js`
  `git commit -m "Add run-tests.js --exclude-from — leave listed test files out of any run (#6453)"`

### Task 3: Baseline measurement — find the loopback suites

**Files:**
- Read: `plugin/bin/lib/engine/worker.js` (`runTestCommand`)
- Waived `plugin/bin/lib/engine/test-step.js`: read only — confirms the Test step runs the card line verbatim as `runTestCommand`'s `command`; nothing changes there.
- Waived `plugin/bin/lib/engine/admit.js`: read only — Task 4's card value is checked against its `AFFECTED` grammar by the card test.

No code is committed in this task; its output is the list Task 4 writes.

- [ ] **Step 1:** On this Mac, with Tasks 1-2 committed, write a scratch script (session scratchpad, never the repo) that clones this worktree's HEAD (`git clone --quiet --no-hardlinks <worktree> <tmp>/clone`, detached at HEAD) and calls `runTestCommand({ command: 'npm test -- --full', workingCopy: clone, outDir: <tmp>/out, commandOutput: 50000000, silence: 600, platform: 'darwin', env: process.env, signal })` from `plugin/bin/lib/engine/worker.js`, then writes `result.output` to a scratch file.
- [ ] **Step 2:** From the output, list every failing test file and its first error. Every file failing with `listen EPERM`/`connect EPERM` on `127.0.0.1`/`::1`/`localhost` is a loopback suite. Name every other remaining failure class (git config, `mkdtemp`, `stat`, other) with its count, for Task 5.
- [ ] **Step 3:** Report the loopback list and the remaining classes in the task's reply (raw counts quoted from the TAP summary lines).

### Task 4: The loopback list, the card, and the list check

**Files:**
- Create: `tests/loopback-suites.txt` (one entry per Task 3 loopback suite, each preceded by a `#` comment naming what it listens on)
- Modify: `.claude-tweaks/project-card.yml` (`tests.affected`)
- Modify: `tests/bin-lib/engine/project-card.test.js:71` (pins `affected: 'npm test'`)
- Create: `tests/engine-loopback-list.test.js`

**Interfaces:**
- Consumes: `readExcludeList` (Task 2), `parseProjectCard`/`validateProjectCard` from `plugin/bin/lib/engine/shapes.js`.
- Produces: card value `affected: npm test -- --exclude-from tests/loopback-suites.txt`.

- [ ] **Step 1: Write the failing tests**
  - In `project-card.test.js`, the existing card test asserts `card.tests.affected === 'npm test -- --exclude-from tests/loopback-suites.txt'` (AC5.1, AC5.3) and `validateProjectCard(card).ok` (AC5.2).
  - `tests/engine-loopback-list.test.js`:
    - `'AC5.1: the card names the one loopback list'` — the parsed card's `tests.affected` contains `--exclude-from tests/loopback-suites.txt`, and matches admit.js's `AFFECTED` regex (import it if exported, else copy the literal with a comment pointing at `admit.js:42`) — AC5.2.
    - `'AC6.1 AC6.2: every listed suite opens loopback'` — for each entry from `readExcludeList`, read its source plus the `tests/` helpers it `require`s (one level, relative requires resolving under `tests/`); assert one matches `/\.listen\(|createServer\(|net\.connect\(|createConnection\(|127\.0\.0\.1|['"]::1['"]|localhost/`, failing with the entry's name.
    - `'AC6.2: a listed file with no loopback call fails the check'` — run the check function on a temp list naming a test file known to have no loopback (e.g. `tests/run-tests-shard.test.js`) and assert it reports that entry; a temp list naming a missing file throws via `readExcludeList`. (Factor the per-entry check into a local function the two tests share.)
- [ ] **Step 2: Run to see them fail** — Run: `node tools/run-tests.js tests/engine-loopback-list.test.js tests/bin-lib/engine/project-card.test.js` — Expected: FAIL (list file missing; card value differs).
- [ ] **Step 3: Implement** — write `tests/loopback-suites.txt` from Task 3; set the card's `tests.affected` to `npm test -- --exclude-from tests/loopback-suites.txt` keeping its trailing comment aligned (comment text: `# leaves out the suites that need loopback, which the test sandbox closes (#6453)`).
- [ ] **Step 4: Run to verify pass** — same command — Expected: PASS.
- [ ] **Step 5: Commit**
  `git add tests/loopback-suites.txt .claude-tweaks/project-card.yml tests/engine-loopback-list.test.js tests/bin-lib/engine/project-card.test.js`
  `git commit -m "Leave the loopback suites out of the engine's test command — one list, checked (#6453)"`

### Task 5: Final measurement and sandbox proof

**Files:**
- Modify: `docs/engine-setup-measurements.md` ("The real `npm test`" section)
- Modify: `tests/loopback-suites.txt` only if the measurement finds another loopback suite (then re-run Task 4's tests)

- [ ] **Step 1:** With Tasks 1-4 committed, run `node tools/engine-sandbox-proof.js --affected "npm test -- --exclude-from tests/loopback-suites.txt"` on this Mac — the exact card string Task 4 writes (governing skill: a change to the test command's launch re-runs the proof). Its clone has no change against the integration base, so impact selection may run nothing or a subset: record what it ran. Then run Task 3's scratch `runTestCommand` script once more with `npm test -- --exclude-from tests/loopback-suites.txt --full` (the whole-suite fallback the engine meets when a change hits a full-suite rule, as #6390 measured), and record the two runs separately. Exit 1 from a `REACHED`/`unclear` row or failed control stops the change (AC7.1 is also checked by `git diff origin/main -- plugin/bin/lib/engine/sandbox.js` showing no change inside `seatbeltProfile`).
- [ ] **Step 2:** Rewrite "The real `npm test`" section (AC8.1, AC8.2): date, commit, Claude Code version, the command, the counts (tests, pass, fail, cancelled, skipped), the denial classes left counted by line, and each remaining failure named with its reason; update the verdict sentence. If any failure remains, add one ledger row (`hooks.js ledger-row`, phase `build`, status `open`) naming it for the maintainer's acceptance at the Review Console (AC8.3).
- [ ] **Step 3: Commit**
  `git add docs/engine-setup-measurements.md`
  `git commit -m "Record the sandboxed test command's measurement after #6453"`

## Waived AC clauses (proved by Task 5, not a committed test)

- Waived AC7.1: proved in Task 5 Step 1 by `git diff origin/main -- plugin/bin/lib/engine/sandbox.js` showing only the `testEnv` line and the header bullet, plus the sandbox proof's exit 0; `tests/bin-lib/engine/sandbox.test.js`'s existing `seatbeltProfile` tests stay unchanged and green.
- Waived AC8.1: the evidence is the committed `docs/engine-setup-measurements.md` section Task 5 Step 2 writes.
- Waived AC8.2: same section — every remaining failure is named there with its reason.
- Waived AC8.3: Task 5 Step 2's ledger row carries any remaining failure to the Review Console.

## Scope sweep (Check B) — readers that need no change

The `tests.affected`/`testEnv` keywords also hit these; each reads the card value as an opaque string or uses `testEnv` unchanged, so none changes: `plugin/bin/lib/engine/build.js` (passes `tests.affected` on as `testCommand`), `plugin/bin/lib/engine/test-step.js`, `plugin/bin/lib/engine/admit.js` (grammar check — the new value passes it), `plugin/bin/lib/engine/worker.js` (calls `testEnv`), `tests/bin-lib/engine/{admit,build,shapes,test-step}.test.js` (their own fixture cards say `npm test`, independent of this repository's card), `docs/engine-files.md` and the historical plans/specs under `docs/superpowers/` (descriptive history, not a contract).

## Spec coverage

| Spec item | Task |
|---|---|
| Deliverable 1, AC1, AC2 | Task 1 |
| Deliverable 2, AC3, AC4 | Task 2 |
| Deliverable 3, AC5 | Tasks 3-4 |
| Deliverable 4, AC6 | Task 4 |
| Deliverable 5, AC7, AC8 | Task 5 |
