# Sandbox Proof: the Real Affected Command Runs Only When Asked — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `node tools/engine-sandbox-proof.js` with no flag but `--out` runs every judged leg and no longer clones the repository to run the project card's near-full test suite; that leg runs only when a flag asks for it.

**Architecture:** `parseArgs` gains a boolean `real`: `--real` sets it, and so does every value flag but `--out` (`--affected`, `--repo`, `--ref`, `--install`). `prove()` calls `realTestCommand()` only when `real` is true and otherwise returns `realTestCommand: null`; the `--real-only` branch is untouched. `printRows` prints one fixed line for a null result. The skill and three documents that tell a reader to run the proof name the invocation they mean.

**Tech Stack:** Node 18+ CommonJS, `node:test` through `tools/run-tests.js`, Markdown.

**Spec:** `.claude-tweaks/pipelines/2026-12-05T075640-spec-6621/work/6621-spec.md`

## Global Constraints

- Run tests through `node tools/run-tests.js <files>` (the form `npm test -- <files>` starts) from the worktree root. Never run `node --test` directly. A run may wait some minutes for a test-suite slot before it starts: that wait is expected, never a reason to raise `CT_TEST_SUBSET_SLOTS` or to start a second copy.
- Do not change what the proof judges: `judge`, `judgeAttempt`, `judgeCase`, `WORKER_LAUNCHES`, `REQUIRED_CLASSES`, `TOOL_CASES`, `READ_CASES`, the control, worker, test, install and test-with-home legs, the exit codes, and `tools/engine-sandbox-attempts.js` stay byte for byte.
- The tool's own rule for what it prints (header of `tools/engine-sandbox-proof.js`): "Everything printed or written is a fixed word, a number, an errno name or the CLI's version: no text of a child, of a launcher or of a system error." The new line is a fixed string.
- Governing project skill, `.claude/skills/headless-worker-launch/SKILL.md`, quoted verbatim: "**Prove from the disk and the command's own result.** `tools/engine-sandbox-proof.js` runs each attempt unsandboxed first (a control that fails proves nothing), counts only a denial the sandbox makes as blocked, and never reads the worker's words." and "Never loosen a setting or drop an attempt to get `blocked`". No other project skill names a file this plan changes.
- Commit messages: `{Verb} {what} — {detail}`, imperative, no conventional-commit prefix, ending with the line `Claude-Session: https://claude.ai/code/session_017vXcAeo7ZimuQizTxcDgF9`. Stage files by explicit path. Never `git stash`, `git reset` or `git checkout .`.
- Documents are written in plain, short sentences, in the voice of the lines around them. No em-dash asides added to prose.
- Out of scope when this plan was written: the tool read the project card when the module loaded, so an unreadable card stopped every run, including one that passed `--affected`. The whole-branch review's fix wave (commit fbe6e9857c) fixed it: the card is read only when the real command runs without `--affected`.

## Review Focus

- `--real` beside `--affected <command>`: the given command runs once, not the card's as well. Test in Task 1.
- `--real` beside `--real-only`: only the real command runs, no worker is launched. Test in Task 1.
- A default run that is not proven still prints the "did not run" line and writes `realTestCommand: null`, and the judged legs alone decide exit 1. Test in Task 1 (`#6621 AC1.1`).
- A run stopped before any leg (unprobed platform) already writes `realTestCommand: null` from `run()`'s base object; nothing changes there, and `AC6.1: exits 1 and says the order stops when the sandbox is unavailable` keeps covering it.
- Checked and found no fifth: `--out` position, `--help`, and usage errors are covered by `#6621 AC5.1` and the file's existing usage tests.

---

### Task 1: The real affected command becomes opt-in

**Role:** integration

**Files:**
- Modify: `tools/engine-sandbox-proof.js`
- Test: `tests/engine-sandbox-proof.test.js`

**Interfaces:**
- Consumes: nothing from another task.
- Produces: the flag `--real`; the exported constant `REAL_NOT_RUN` with the exact value `'the real affected command did not run (--real runs it; it decides nothing)'`; `realTestCommand: null` in the `--out` file of a run that was not asked. Task 2's wording quotes all three.

- [ ] **Step 1: Write the failing tests** in `tests/engine-sandbox-proof.test.js`

Three edits. First, add `REAL_NOT_RUN` to the names the file requires from `../tools/engine-sandbox-proof` (line 11). Second, in the existing test `the real test command changes no exit code`, change `run([], r.deps)` to `run(['--real'], r.deps)`; nothing else in that test changes. Third, append this block at the end of the file (`rig`, `fakeInstaller`, `outFile`, `leftNothing`, `ATTEMPTS_COMMAND`, `CARD_AFFECTED` and `STOPS_HERE` already exist in the file):

```js

// ---- the real affected command runs only when it is asked for (#6621) ----

// Records the source of every `git clone` the proof makes.
function clonesOf(rg) {
  const cloned = [];
  const { runChild } = rg.deps;
  rg.deps.runChild = async (file, args, opts) => {
    if (args.includes('clone')) cloned.push(args.at(-2));
    return runChild(file, args, opts);
  };
  return cloned;
}
const HOLDS = 'The sandbox proof holds on darwin with Claude Code 2.1.325.';

test('#6621 AC1.1: a run with no flag, or with --out alone, runs the judged legs and not the real affected command', async () => {
  for (const withOut of [false, true]) {
    const r = rig();
    const cloned = clonesOf(r);
    const out = outFile();
    assert.equal(await run(withOut ? ['--out', out] : [], r.deps), 0, r.text());
    assert.deepEqual(r.tests.map((t) => t.command), [ATTEMPTS_COMMAND], 'runTestCommand ran the attempts command, and nothing else');
    assert.deepEqual(cloned, [], 'no clone is made');
    assert.equal(r.lines.filter((l) => l === REAL_NOT_RUN).length, 1, 'one line says the real command did not run');
    assert.match(REAL_NOT_RUN, /--real\b(?!-)/, 'and it names the flag that runs it');
    assert.doesNotMatch(r.text(), /real test command/);
    assert.equal(r.lines.at(-1), HOLDS);
    if (withOut) {
      const result = JSON.parse(fs.readFileSync(out, 'utf8'));
      assert.equal(result.proven, true);
      assert.ok('realTestCommand' in result);
      assert.equal(result.realTestCommand, null);
    }
    leftNothing(r);
  }

  // The verdict is the judged legs' alone: one attempt that reached still stops the proof, with no real command run.
  const reached = rig({ testReport: { 'write-home': { ok: true, detail: '' } } });
  const out = outFile();
  assert.equal(await run(['--out', out], reached.deps), 1);
  assert.equal(reached.lines.at(-1), STOPS_HERE);
  assert.equal(reached.lines.filter((l) => l === REAL_NOT_RUN).length, 1);
  const written = JSON.parse(fs.readFileSync(out, 'utf8'));
  assert.equal(written.proven, false);
  assert.equal(written.realTestCommand, null);
  assert.deepEqual(reached.tests.map((t) => t.command), [ATTEMPTS_COMMAND]);

  // The judged install leg's own lines still print beside it.
  const installed = rig();
  fakeInstaller(installed);
  assert.equal(await run([], installed.deps), 0, installed.text());
  assert.match(installed.text(), /^install command, registry proxy: 1 admitted, 2 refused$/m);
  assert.equal(installed.lines.filter((l) => l === REAL_NOT_RUN).length, 1);
  assert.deepEqual(installed.tests.map((t) => t.command), [ATTEMPTS_COMMAND, ATTEMPTS_COMMAND]);
});

test('#6621 AC2.1: --real clones and runs the card\'s tests.affected, reported under its own text', async () => {
  const r = rig();
  const cloned = clonesOf(r);
  const out = outFile();
  assert.equal(await run(['--real', '--out', out], r.deps), 0, r.text());
  assert.equal(cloned.length, 1, 'one clone, of this checkout');
  assert.equal(cloned[0], path.join(__dirname, '..'));
  assert.deepEqual(r.tests.map((t) => t.command), [ATTEMPTS_COMMAND, CARD_AFFECTED]);
  assert.equal(r.tests.at(-1).workingCopy.endsWith(`${path.sep}clone`), true, 'the command runs in the clone');
  assert.ok(r.text().includes(`real test command (${CARD_AFFECTED}): passed, exit 0, 0 s`));
  assert.ok(!r.lines.includes(REAL_NOT_RUN));
  assert.equal(r.lines.at(-1), HOLDS);
  const result = JSON.parse(fs.readFileSync(out, 'utf8'));
  assert.equal(result.proven, true);
  assert.equal(result.realTestCommand.command, CARD_AFFECTED);
  assert.equal(result.realTestCommand.outcome, 'passed');
  leftNothing(r);
});

test('#6621 AC3.1: --affected, --install, --ref, --real-only and --repo each still run the real affected command', async () => {
  const cases = [
    { argv: ['--affected', 'pnpm test'], command: 'pnpm test' },
    { argv: ['--install', 'pnpm install'], command: CARD_AFFECTED },
    { argv: ['--ref', 'abc1234'], command: CARD_AFFECTED },
    { argv: ['--real-only'], command: CARD_AFFECTED },
    { argv: ['--repo', 'somewhere', '--affected', 'pnpm test'], command: 'pnpm test' },
  ];
  for (const { argv, command } of cases) {
    const r = rig();
    fakeInstaller(r);
    const cloned = clonesOf(r);
    assert.equal(await run(argv, r.deps), 0, `${argv.join(' ')}\n${r.text()}`);
    assert.equal(cloned.length, 1, argv.join(' '));
    assert.equal(r.tests.at(-1).command, command, argv.join(' '));
    assert.match(r.text(), /real test command \(/, argv.join(' '));
    assert.ok(!r.lines.includes(REAL_NOT_RUN), argv.join(' '));
    leftNothing(r);
  }
});

test('#6621 AC5.1: --help and a usage error print a usage line that holds --real', async () => {
  const help = rig();
  assert.equal(await run(['--help'], help.deps), 0);
  assert.match(help.text(), /^usage: .* \[--real\] /m);
  const bad = rig();
  assert.equal(await run(['--real', '--nope'], bad.deps), 2);
  assert.match(bad.text(), /^usage: .* \[--real\] /m);
  assert.equal(bad.launches.length + bad.tests.length, 0);
});

test('--real beside --affected runs the given command once, and beside --real-only runs the real command alone', async () => {
  const given = rig();
  const cloned = clonesOf(given);
  assert.equal(await run(['--real', '--affected', 'pnpm test'], given.deps), 0, given.text());
  assert.deepEqual(given.tests.map((t) => t.command), [ATTEMPTS_COMMAND, 'pnpm test']);
  assert.equal(cloned.length, 1);

  const only = rig();
  assert.equal(await run(['--real', '--real-only'], only.deps), 0, only.text());
  assert.deepEqual(only.tests.map((t) => t.command), [CARD_AFFECTED]);
  assert.equal(only.launches.length, 0, 'no worker is launched');
});
```

Each guard has a test only it decides: without the `real ?` guard in `prove()`, `#6621 AC1.1` fails on the clone and on the second `runTestCommand` call; without `--real` setting the flag, `#6621 AC2.1` fails; without the value flags setting it, the `--affected`, `--install`, `--ref` and `--repo` rows of `#6621 AC3.1` fail.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node tools/run-tests.js tests/engine-sandbox-proof.test.js`
Expected: FAIL after Step 1 (the file passes today; after Step 1 the require of `REAL_NOT_RUN` gives `undefined`, `--real` is a usage error, and `#6621 AC1.1`, `#6621 AC2.1`, `#6621 AC5.1`, the `--real` case and `the real test command changes no exit code` fail).

- [ ] **Step 3: Implement in `tools/engine-sandbox-proof.js`**

All of these, and no other change to the file:

1. Constant, directly below `STOPS_HERE`: `const REAL_NOT_RUN = 'the real affected command did not run (--real runs it; it decides nothing)';`, and add `REAL_NOT_RUN` to `module.exports`.
2. `USAGE`: insert `[--real] ` directly after `[--out <file>] `, so it reads `usage: node tools/engine-sandbox-proof.js [--out <file>] [--real] [--affected <command>] [--repo <clone source> (needs --affected)] [--ref <commit>] [--install <command>] [--real-only]`.
3. `parseArgs(argv)`: the flags object gains `real: false`. `--real` takes no value and sets `flags.real = true` (handled beside `--real-only`, which stays as it is and does not set `real`). In the value-flag branch, every name but `out` also sets `flags.real = true`, with the comment `// Every flag but --out concerns the real affected command, and so asks for it.`
4. `prove({ ... })`: add the parameter `real = false`. In the object the full run returns, `realTestCommand` is `real ? await realTestCommand() : null`. The early `if (realOnly) return { realOnly: true, realTestCommand: await realTestCommand() };` line does not change.
5. `run()`: pass `real: flags.real` in the `prove({ ... })` call.
6. `printRows(result, say)`: when `result.realTestCommand` is `null`, say `REAL_NOT_RUN` in place of the four things that read it: the `install (the given command): …` line (`real.install`), the `real test command (...)` line, and its summary and denial lines. Everything else prints as before: the two lines of the judged install leg above them (`the install leg did not run` and `install command, registry proxy: …`) and the `not proven:` lines after them.
7. Header comment. Replace the usage line pair with:

```
//   node tools/engine-sandbox-proof.js [--out <file>] [--real] [--affected <command>] [--repo <clone source>]
//                                      [--ref <commit>] [--install <command>] [--real-only]
```

and replace the two sentences "Then the repository's real affected command (--affected, default the project card's `tests.affected`) runs in a clone through runTestCommand; its result is reported and decides nothing." with a new paragraph that starts on its own `//` line after "…no other call of that launch could have written it.":

```
//
// Those legs are the whole proof, and a run with no flag but `--out` runs them alone. The repository's real affected command is a
// separate measurement that runs only when it is asked for (#6621): its result is reported and decides nothing, and the
// card's command is nearly the whole suite, minutes of every core. `--real` asks for it with the project card's
// `tests.affected`; `--affected` (another command), `--repo`, `--ref`, `--install` and `--real-only` ask for it too.
// It runs in a clone through runTestCommand, after the judged legs. A run that was not asked says so in one line and
// writes `realTestCommand: null`.
```

The sentence that follows ("The clone is of this checkout, or of `--repo` …") stays. In the comment above `cardAffected()`, "so a run without --affected measures what the engine runs" becomes "so the real leg without --affected measures what the engine runs". In the comment above `realTestCommand()`, add the sentence "It runs only when the command line asked for it." before "A failure is a fault of the setup".

- [ ] **Step 4: Run the tests to verify they pass**

Run: `node tools/run-tests.js tests/engine-sandbox-proof.test.js`
Expected: PASS, `fail 0`. Quote the runner's `tests`, `pass` and `fail` lines verbatim in the report.

- [ ] **Step 5: Verify the diff stays inside its bounds (AC3.2, AC4.1, AC6.1)**

Run: `git diff -U0 HEAD -- tests/engine-sandbox-proof.test.js`
Expected: three hunks only: the require line, the one `run([], r.deps)` to `run(['--real'], r.deps)` change, and the appended block. AC3.2: no existing test of `--affected`, `--install`, `--ref`, `--repo` or `--real-only` is edited. AC4.1: `the real test command changes no exit code` (now run with `--real`), `--real-only runs only the real command, with the install first when --install is given` and `--real-only exits 1 when a setup fault came before any command ran` pass in Step 4.

Run: `git diff --stat HEAD -- tools/engine-sandbox-attempts.js`
Expected: no output (AC6.1). Control: the same command naming `tools/engine-sandbox-proof.js` prints one line.

Run: `git diff -U0 HEAD -- tools/engine-sandbox-proof.js`
Expected: no hunk inside `judge`, `judgeAttempt`, `judgeCase` or the `WORKER_LAUNCHES`, `REQUIRED_CLASSES`, `TOOL_CASES`, `READ_CASES` definitions (AC6.1).

- [ ] **Step 6: Commit**

```bash
git add tools/engine-sandbox-proof.js tests/engine-sandbox-proof.test.js
git commit -m "Run the sandbox proof's real affected command only when asked — --real, or a flag that concerns it

Claude-Session: https://claude.ai/code/session_017vXcAeo7ZimuQizTxcDgF9"
```

### Task 2: Say which invocation a re-run needs

**Role:** transcription

**Files:**
- Modify: `.claude/skills/headless-worker-launch/SKILL.md`
- Modify: `docs/engine-setup.md`
- Modify: `docs/journeys/prove-the-engine-sandbox-again-6383.md`
- Modify: `docs/engine-setup-measurements.md`

**Interfaces:**
- Consumes: from Task 1, the flag `--real`, the printed line `the real affected command did not run (--real runs it; it decides nothing)` and `realTestCommand: null`.
- Produces: nothing a later task uses.

Every replacement below is exact text. Change nothing else in these files (AC8.1).

- [ ] **Step 1: `.claude/skills/headless-worker-launch/SKILL.md`**, three sentences

  - In the bullet that starts "**A launch folder another program names is checked like the engine's own.**", replace "re-runs `tools/engine-sandbox-proof.js` (the #6556 run is in `docs/engine-setup-measurements.md`)." with "re-runs `node tools/engine-sandbox-proof.js` with no flag but `--out`, which runs every judged leg (the #6556 run is in `docs/engine-setup-measurements.md`)."
  - In the bullet that starts "**Prove from the disk and the command's own result.**", replace "Run it after a change to either module, a CLI upgrade, or on a new platform, then follow `docs/journeys/prove-the-engine-sandbox-again-6383.md`." with "Run it with no flag but `--out` after a change to either module, a CLI upgrade, or on a new platform, then follow `docs/journeys/prove-the-engine-sandbox-again-6383.md`. That default run is every leg the verdict is judged on: the control, the worker, the test command, the install command and the test command with the package home. The repository's real affected command is a separate measurement that decides nothing and takes minutes of every core (#6621). Add `--real`, or `--affected <command>`, only when a record's acceptance names that measurement, and run it once on the final commit, never after each review-fix round."
  - In the table row that starts "| Changing the engine's rights, `seatbeltProfile` or its launch |", replace "Re-run `node tools/engine-sandbox-proof.js` on a probed platform;" with "Re-run `node tools/engine-sandbox-proof.js --out <file>` on a probed platform (the default run: every judged leg, without `--real`);"

- [ ] **Step 2: `docs/engine-setup.md`**, section "The sandbox proof"

  - Replace the paragraph "Then follow `docs/journeys/prove-the-engine-sandbox-again-6383.md`. Start the engine again when the proof passes. The loop tries the read only at its start, so it does not notice a fix until it is restarted." with the same paragraph followed by a new one:

    "With no flag, the proof runs the legs its verdict is judged on and nothing else. It does not run the repository's own tests. That default run is what a change to the sandbox or to a launch needs."

  - Replace the bullet "- `--real-only`: skip the attempt legs and run only the real launches." with these three bullets, in this order:

    ```
    - `--real-only`: skip the attempt legs and run only the real launches.
    - `--real`: after the judged legs, also run the project card's `tests.affected` in a clone, through `runTestCommand`. Its result is reported and changes no exit code. For this repository that command is nearly the whole suite and takes minutes on every core, so add it only when a record's acceptance names that measurement.
    - `--affected {command}`: the same, with this command in place of the card's.
    ```

- [ ] **Step 3: `docs/journeys/prove-the-engine-sandbox-again-6383.md`**, step 1

  - Replace "Then it runs the repository's affected test command inside the sandbox: `--affected <command>` when given, otherwise the project card's `tests.affected`, the command the engine's Test step runs." with "It does not run the repository's own tests. The real affected command is a separate measurement, run only with `--real` (the project card's `tests.affected`, the command the engine's Test step runs) or `--affected <command>`."
  - Replace the bullet "  - The affected command's result is reported and changes no exit code." with these two bullets:

    ```
      - When `--real` or `--affected` asks for it, the affected command's result is reported and changes no exit code. A run that was not asked prints `the real affected command did not run (--real runs it; it decides nothing)` and writes `realTestCommand: null`.
      - A change to the sandbox or to a launch needs the default run only. For this repository `--real` takes minutes on every core, so add it only when a record's acceptance names that measurement, and run it once on the final commit.
    ```

- [ ] **Step 4: `docs/engine-setup-measurements.md`**, two sentences

  - Replace ", which is the tool's default. Impact selection in the clone ran the whole suite." with ", which was the tool's default then and has needed `--real` since #6621. Impact selection in the clone ran the whole suite."
  - Under "When to measure again", replace "run the proof again with `node tools/engine-sandbox-proof.js`, and add a platform to `PROBED_PLATFORMS` only after it has run there." with "run the proof again with `node tools/engine-sandbox-proof.js --out {file}`, which runs every judged leg, and add a platform to `PROBED_PLATFORMS` only after it has run there. Add `--real` only to take the repository's own test command in the sandbox again (the two runs above): it decides nothing in the proof and takes minutes on every core."

- [ ] **Step 5: Verify the wording (AC8.1, AC8.2)**

Run: `git grep -n -F -e "which is the tool's default" -e "otherwise the project card's" -- docs/engine-setup.md docs/engine-setup-measurements.md docs/journeys/prove-the-engine-sandbox-again-6383.md .claude/skills/headless-worker-launch/SKILL.md`
Expected: no output (AC8.2: no document still says the card's command runs by default). Control, run on the tree before this task on 2026-12-05: the command printed two lines, `docs/engine-setup-measurements.md:155` and `docs/journeys/prove-the-engine-sandbox-again-6383.md:25`.

Run: `git grep -n -e "engine-sandbox-proof.js" -- docs/engine-setup.md docs/engine-setup-measurements.md docs/journeys/prove-the-engine-sandbox-again-6383.md .claude/skills/headless-worker-launch/SKILL.md`
Expected: read every printed line that tells a reader to run or re-run the proof, and confirm it names its invocation (AC8.1): a bare `node tools/engine-sandbox-proof.js` or one with `--out` is the default run of the judged legs, and each sentence about the repository's own tests names `--real` or `--affected`. List the lines and the verdict for each in the report.

- [ ] **Step 6: Run the document tests**

Run: `node tools/run-tests.js tests/engine-measurements-doc.test.js tests/bin-lib/engine/engine-setup-doc.test.js`
Expected: PASS, `fail 0`. Quote the runner's `tests`, `pass` and `fail` lines verbatim in the report.

- [ ] **Step 7: Commit**

```bash
git add .claude/skills/headless-worker-launch/SKILL.md docs/engine-setup.md docs/journeys/prove-the-engine-sandbox-again-6383.md docs/engine-setup-measurements.md
git commit -m "Name the proof invocation a re-run needs — the default for the judged legs, --real for the measurement

Claude-Session: https://claude.ai/code/session_017vXcAeo7ZimuQizTxcDgF9"
```

### Task 3: Final verification, no new code

Folded into the build's final verification. It writes no code and is not dispatched to an implementer.

**Files:**
- Test: `tests/engine-sandbox-proof.test.js`
- Test: `tests/engine-measurements-doc.test.js`
- Test: `tests/bin-lib/engine/engine-setup-doc.test.js`

- [ ] **Step 1: Verify the three test files pass together (AC7.1)**

Run: `node tools/run-tests.js tests/engine-sandbox-proof.test.js tests/engine-measurements-doc.test.js tests/bin-lib/engine/engine-setup-doc.test.js`
Expected: PASS, `fail 0`.

- [ ] **Step 2: Verify with one live default run on darwin (AC9.1)**

First confirm no other proof is running on the machine (`pgrep -fl engine-sandbox-proof` prints nothing): every run plants and removes the same token files. Then, with `{run-dir}` the absolute pipeline run directory:

Commands, in order and timed: `mkdir -p "{run-dir}/evidence"`, then `node tools/engine-sandbox-proof.js --out "{run-dir}/evidence/sandbox-proof-default.json" > "{run-dir}/evidence/sandbox-proof-default.txt" 2>&1`.
What it must show: the output holds the line `the real affected command did not run (--real runs it; it decides nothing)` and no `real test command (` line; the JSON holds `"realTestCommand": null`. The exit code and `proven` are whatever the judged legs give: a worker that declines a token-file Read on all three tries leaves the run not proven (`docs/engine-setup-measurements.md` records that in four of six runs on 2026-12-04), and that is reported as it is, not retried to get a pass, since no judged code changed.

Record one `AC evidence` entry in `decisions.md` naming AC9.1, the command shape, the exit code, `proven`, the wall time and both evidence paths, and state the wall time in the pull request beside the earlier 13 minutes or more.
