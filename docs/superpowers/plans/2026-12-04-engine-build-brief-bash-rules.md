# Engine Build brief: Bash and Test-step rules Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Tell the engine's Build worker what its Bash may run, that it checks its change with its own test files appended, and that the Test step (not the worker) judges the whole suite, so a finished change ends `STATUS: done`.

**Architecture:** The worker-facing text lives only in `plugin/engine/briefs/implement.md` (the scored file; `{test}` is filled by `build.buildInput` from the project card's `tests.affected`). A test in `tests/bin-lib/engine/build.test.js` pins the brief's Bash line to the allow list the engine actually hands the Build worker, `workerSettings` in `plugin/bin/lib/engine/sandbox.js`, in both directions.

**Tech Stack:** Node 18+, `node --test`, no dependencies.

**Spec:** `.claude-tweaks/pipelines/2026-12-04T170235-spec-6583/work/6583-spec.md` (record #6583)

## Global Constraints

- Premise corrected at build: the engine's Build worker is launched by `plugin/bin/lib/engine/worker.js` with `sandbox.workerSettings({ tools, testCommand, readPaths, denyWrite, denyRead })` — allow = the step's non-Bash tools, `Bash(<test>)`, `Bash(<test> *)`, then `GIT_RULES` (`Bash(git status *)`, `Bash(git diff *)`, `Bash(git log *)`, `Bash(git show *)`, `Bash(git ls-files *)`). `plugin/bin/lib/driver/roles.js` `implementerSettings` is the driver's (`drive.js`), which never reads this brief. AC2 pins against `workerSettings`.
- Deliverable 2, decided: brief wording, no new card key. The brief says to add test files "and if that run shows the runner ignored them" stop; reason: every worker-facing sentence stays in the scored brief that `plugin/engine/scored.json` hashes, and this repository's runner (`tools/run-tests.js`) takes file operands.
- `plugin/engine/briefs/implement.md` must stay at or under `fit.briefs.implement` (900) × `fit.charsPerToken` (3) = 2700 characters raw (`tests/bin-lib/engine/process-fit.test.js` "pinned brief sizes are never smaller than a written brief"). Today 1243.
- `fillBrief` throws on any `{token}` other than `{turns}`, `{test}`, `{card}`: add no new token.
- From the `engine-replay-harness` project skill, verbatim: "Never edit `scored.json` or its hash by hand, and never weaken `stamp.js` or the stamp test to get green: both are on the project card's guarded list and in `merge-sensitive-paths`." and "To clear it, run `node tools/engine-replay-score.js <replay set>` with a replay set kept outside every repository … and commit the rewritten `scored.json` with the change it scored. The harness writes the stamp only when every item ran." — the re-stamp is the maintainer's (Deliverable 3); no task touches `scored.json`.
- From the `prose-code-twin-pin` project skill, verbatim: "a test only asserting that individual literal strings are *present* somewhere is not — a citation sweep proves nothing about the fourth case someone adds later." — AC2 is a full-equality pin, both directions.
- `headless-worker-launch` project skill: not applicable — no allow or deny rule, sandbox key or launch flag changes; `sandbox.js` is only read.
- Scope and edit discipline: "Commit tests only where the task asks for them or the repo already keeps tests for this kind of change, sized like the neighboring test files; scratch checks stay scratch. Touch only what the task requires — a pre-existing bug you notice is a follow-up to report, not a fix to fold in, unless the task cannot work without it. Don't reformat or "improve" adjacent code; edit in place rather than rewrite when the result is the same."
- `project-maturity: established`: the existing brief-statement test (`build.test.js` "the brief says the three statements…") is the characterization test; it is updated, not deleted.

Waived `plugin/bin/lib/driver/roles.js`: read only (premise check above); the driver's allow list is not this brief's.
Waived `plugin/bin/lib/engine/build.js`: read only; the brief needs no new fill value (Deliverable 2 decision).
Waived `plugin/engine/scored.json`: re-stamped by the maintainer before merge (Deliverable 3), never by a task.
Waived `tests/bin-lib/engine/scored-stamp.test.js`: read only; red on this branch until the maintainer's re-stamp.

Waived AC3.1: live replay evidence, run by the controller after the tasks (see "After the tasks"), not a committed test.
Waived AC4.1: the maintainer's re-score and re-stamp (Deliverable 3), asked on the hub.
Waived AC5.1: the whole suite, run by Common Step 5 and CI after the re-stamp.
Waived AC6.1: a `### Key Files` bullet parsed as a criterion (it sits under Acceptance Criteria), not a criterion — Task 1 modifies the file.
Waived AC7.1: a `### Key Files` bullet, not a criterion — read only, see the premise correction above.
Waived AC8.1: a `### Key Files` bullet, not a criterion — no new fill value.
Waived AC9.1: a `### Key Files` bullet, not a criterion — maintainer re-stamp.
Waived AC10.1: a `### Key Files` bullet, not a criterion — read only.

## Review Focus

- A runner that ignores or refuses appended file operands: the worker must stop re-running and may still end done, its criteria resting on the Test step — pinned by AC1's rule sentence check (Task 1).
- The card's `tests.affected` carries a trailing `# comment`: the rendered `{test}` must be the parsed command without it — Task 1 renders with the real card through `parseProjectCard`.
- A Bash rule added to `workerSettings` (a new `GIT_RULES` entry, or any other `Bash(` rule) later: the AC2 pin must go red (a new non-Bash tool is the existing "every tool the brief names" test's, one direction) — Task 2's go-red controls.
- A brief edit that drops a git verb from the Bash line: AC2 pin goes red — Task 2 control (c).
- The brief growing past its pin: `process-fit.test.js` (Task 1 Step 4 runs it).

---

### Task 1: The brief's Rules and card STATUS lines

**Role:** integration

**Files:**
- Modify: `plugin/engine/briefs/implement.md` (Rules list; the card's STATUS: partial line)
- Test: `tests/bin-lib/engine/build.test.js` (tests "{turns}, {test} and {card} are read…" ~line 174 and "the brief says the three statements…" ~line 224; add one AC1 test)

**Interfaces:**
- Consumes: `build.buildInput({ proc, brief, card, material, projectCard })` → `{ text }`; `parseProjectCard(text)` from `plugin/bin/lib/engine/shapes.js`.
- Produces: the brief line beginning `- Bash runs only the test command and ` (Task 2 parses it).

- [ ] **Step 1: Write the failing tests**

In `build.test.js` extend line 16's `shapes` destructure to `{ loadProcess, workerSteps, BRIEFS_DIR, parseProjectCard }`, then add, next to the existing brief tests, a module constant `REPO_CARD = parseProjectCard(readText(path.join(__dirname, '..', '..', '..', '.claude-tweaks', 'project-card.yml')))` and:

```js
const RULES = [
  'Bash runs only the test command and git status, git diff, git log, git show and git ls-files, each alone in its call: no pipe, ;, &&, redirect, cd or other program. A refused command is refused in any shape: do not retry it in another.',
  'To check your change, run the test command with the test files you changed, or that cover your change, added at the end. If that run shows the runner ignored or refused them, do not run the test command again: the Test step will, and your criteria rest on it.',
  'Do not run the test command without test files added: after you finish, the Test step runs it as given, the whole suite included. An acceptance criterion that asks for the whole suite is shown there, not by you. A failure in a file the item does not touch goes in Open: and is no reason for partial.',
  'STATUS: done when the item\'s own criteria are shown with the commands you may run, or rest on the Test step. STATUS: partial, with what is left in Open:, only for work left undone.',
];
test('AC1.1: the rendered brief for this repository\'s card holds every Deliverable 1 rule, with {test} filled in', () => {
  const { text } = build.buildInput({ proc: PROC, brief: BRIEF, card: 't', material: {}, projectCard: REPO_CARD });
  for (const rule of RULES) assert.ok(text.includes(rule), rule);
  assert.ok(text.includes(`- The test command is: ${REPO_CARD.tests.affected}\n`));
  assert.ok(!REPO_CARD.tests.affected.includes('#'), 'the card comment is not part of the command');
  assert.ok(!/\{test\}/.test(text));
});
```

In "{turns}, {test} and {card} are read…" replace `'exactly as given: npm test'` with `'The test command is: npm test'` and `'exactly as given: make check'` with `'The test command is: make check'`. In "the brief says the three statements…" replace the `'Run the test command exactly as given: {test}'` assertion with `assert.ok(BRIEF.includes('- The test command is: {test}'))` and add `assert.ok(!BRIEF.includes('until the work is finished'))`.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test tests/bin-lib/engine/build.test.js`
Expected: FAIL after Step 1 — AC1.1 and the two updated tests fail on the current brief.

- [ ] **Step 3: Edit `plugin/engine/briefs/implement.md`**

Exact copy the spec fixes (Rules list, in this order; the card section's second bullet replaced):

```
Rules
- Search a large file and read only the part you need.
- You have {turns} turns.
- Change files with Edit or Write, never with a shell redirect.
- Bash runs only the test command and git status, git diff, git log, git show and git ls-files, each alone in its call: no pipe, ;, &&, redirect, cd or other program. A refused command is refused in any shape: do not retry it in another.
- The test command is: {test}
- To check your change, run the test command with the test files you changed, or that cover your change, added at the end. If that run shows the runner ignored or refused them, do not run the test command again: the Test step will, and your criteria rest on it.
- Do not run the test command without test files added: after you finish, the Test step runs it as given, the whole suite included. An acceptance criterion that asks for the whole suite is shown there, not by you. A failure in a file the item does not touch goes in Open: and is no reason for partial.
- Read a convention document with the Read tool, never a shell command. Before you edit under a mapped path, read its document.
- Do not commit, push or run a git command that writes.
```

and in "The card": `- STATUS: done when the item's own criteria are shown with the commands you may run, or rest on the Test step. STATUS: partial, with what is left in Open:, only for work left undone.` in place of the `STATUS: partial … until the work is finished; then STATUS: done.` line. Everything else unchanged.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `node --test tests/bin-lib/engine/build.test.js tests/bin-lib/engine/process-fit.test.js`
Expected: PASS (every test). Then `wc -c plugin/engine/briefs/implement.md` prints at most 2700.

- [ ] **Step 5: Commit**

```bash
git add plugin/engine/briefs/implement.md tests/bin-lib/engine/build.test.js
git commit -m "Tell the engine Build worker what Bash runs and that the Test step judges the whole suite — refs #6583"
```

### Task 2: Pin the brief's Bash line to `workerSettings`

**Role:** integration
**Review risk:** high

**Files:**
- Test: `tests/bin-lib/engine/build.test.js` (add two tests and one helper)

**Interfaces:**
- Consumes: Task 1's brief line `- Bash runs only the test command and …`; `workerSettings` from `plugin/bin/lib/engine/sandbox.js`; `STEP.tools` (`workerSteps(PROC).get('build.implement').tools`); `REPO_CARD` (Task 1).
- Produces: `assertBriefMatchesAllow(brief: string, allow: string[], testCommand: string): void` (test-file local).

- [ ] **Step 1: Write the pin and its go-red controls**

Add `const { workerSettings } = require(path.join(LIB, 'engine', 'sandbox'));` beside the other engine requires.

`bashShapeOfBrief(brief)` → `{ test: boolean, git: string[] /*sorted verbs*/, other: [] }` from the one line starting `- Bash runs only `: `test` is whether it names `the test command`; `git` is every `git ([a-z][a-z-]*)` match on that line. `bashShapeOfAllow(allow, testCommand)` → same shape from the `Bash(…)` entries: `Bash(<testCommand>)` and `Bash(<testCommand> *)` set `test`; `/^Bash\(git ([a-z][a-z-]*) \*\)$/` adds a verb; any other `Bash(` entry goes in `other` verbatim. `assertBriefMatchesAllow` asserts `deepStrictEqual` of the two shapes, and that the line exists.

```js
function engineAllow(testCommand) {
  return workerSettings({ tools: STEP.tools, testCommand, readPaths: [], denyWrite: ['/w/.git'], denyRead: ['/t'] }).permissions.allow;
}
test('AC2.1: the brief\'s Bash line matches the Build worker\'s allow list for this repository\'s card, both ways', () => {
  assertBriefMatchesAllow(BRIEF, engineAllow(REPO_CARD.tests.affected), REPO_CARD.tests.affected);
});
test('AC2.1 go-red: a new allow rule with no brief line, or a brief line with no rule, fails the pin', () => {
  const cmd = REPO_CARD.tests.affected;
  const allow = engineAllow(cmd);
  assert.throws(() => assertBriefMatchesAllow(BRIEF, [...allow, 'Bash(git blame *)'], cmd));          // (a) new git rule
  assert.throws(() => assertBriefMatchesAllow(BRIEF, [...allow, 'Bash(npm run lint *)'], cmd));       // (b) new non-git rule
  assert.throws(() => assertBriefMatchesAllow(BRIEF.replace('git show and ', ''), allow, cmd));       // (c) brief drops a verb
  assert.throws(() => assertBriefMatchesAllow(BRIEF, allow.filter((r) => !r.startsWith(`Bash(${cmd}`)), cmd)); // (d) no test rule
  assert.throws(() => assertBriefMatchesAllow(BRIEF.replace(/^- Bash runs only .*\n/m, ''), allow, cmd));   // (e) no Bash line
});
```

If `workerSettings` rejects the placeholder `denyWrite`/`denyRead` paths, use a `fs.mkdtempSync` directory under `os.tmpdir()` (cleaned in `test.after`) — the values only have to pass its checks.

- [ ] **Step 2: Run to verify the pin passes on Task 1's brief and every control throws**

Run: `node --test tests/bin-lib/engine/build.test.js`
Expected: PASS. Then prove the pin can fail on the real file: temporarily delete `git ls-files` from the brief's Bash line, re-run, expect AC2.1 FAIL; restore the line (Edit back), re-run, expect PASS.

- [ ] **Step 3: Commit**

```bash
git add tests/bin-lib/engine/build.test.js
git commit -m "Pin the engine implement brief's Bash line to workerSettings' allow list — refs #6583"
```

## After the tasks (controller, not dispatched)

- **AC3.1** — replay #4271 against this branch's brief: a replay set outside every repository (session scratch) holding `4271/issue.md` (`gh issue view 4271` title as `# ` heading + body), `4271/base` (`git rev-parse 574219bd58^` — the commit #4271 merged onto, ≥ 864412cbb) and `4271/merged.diff` (`git show --format= 574219bd58`), run `node tools/engine-replay-score.js {set}` from a scratch clone of this branch (so the harness's one-item stamp write never lands in the worktree). Pass: the scoring line has no `held` key, and its Build ended on the first try with no note. Full output → `$PIPELINE_RUN_DIR/evidence/ac3-replay-4271.txt`; one `decisions.md` `AC evidence` entry; the line quoted in the PR body.
- **AC4.1** — the maintainer re-runs `node tools/engine-replay-score.js <replay set>` on the kept set and commits `plugin/engine/scored.json`; the PR says the score did not drop. Asked on the hub at that point.
- **AC5.1** — `npm test` passes after the re-stamp (the stamp test is red until then).
