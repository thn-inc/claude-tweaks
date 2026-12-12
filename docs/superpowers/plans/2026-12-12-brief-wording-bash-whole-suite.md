# Brief wording on Bash and the whole suite — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give the engine Build worker's brief a first block, `Limits of this working copy`, that states how Bash may be used, shows the form of the test command, and says the whole suite is not the worker's to prove — with the old `Rules` bullets trimmed so nothing is said twice.

**Architecture:** Wording only. `plugin/engine/briefs/implement.md` gains a three-bullet block between its opening paragraph and `Rules`; `tests/bin-lib/engine/build.test.js` follows the new wording and gains one order test on the rendered brief (`build.buildInput` with this repository's project card). No code, no process data, no sandbox change.

**Tech Stack:** Node 18+, `node --test`.

**Spec:** `.claude-tweaks/pipelines/2026-12-12T145615-spec-7005/work/7005-spec.md` (record #7005)

## Global Constraints

- The block's text is fixed by the spec (Deliverables). Heading line `Limits of this working copy`, then exactly these three bullets in this order:
  - `- Bash runs only the test command and git status, git diff, git log, git show and git ls-files, each alone in its call: no pipe, ;, &&, redirect, cd or other program. A refused command is refused in any shape: do not retry it in another.`
  - `- Run the test command in this form, with the test files you changed, or that cover your change, added at the end: {test} <test file> <test file>`
  - `- The whole suite is not yours to prove. Some tests fail inside your sandbox with or without your change; the Test step runs the command as the card gives it and is the judge. Show each done-when line by its own tests. A failure in a file the item does not touch goes in Open: and is no reason for partial.`
- The brief stays at or under 2,700 characters (900 tokens at 3 chars/token). Do not touch `plugin/engine/process.json`. Measured draft: 2,281 characters.
- Do not add a `{token}` that `build.js` does not fill (`{turns}`, `{test}`, `{card}` only). `<test file>` is literal brief text.
- Do not touch `plugin/bin/lib/engine/sandbox.js`, `plugin/engine/briefs/review.md`, `plugin/engine/scored.json`, `tools/engine-replay-score/stamp.js`, or `tests/bin-lib/engine/scored-stamp.test.js`.
- From `.claude/skills/engine-replay-harness/SKILL.md` (quoted): "Never edit `scored.json` or its hash by hand, and never weaken `stamp.js` or the stamp test to get green: both are on the project card's guarded list and in `merge-sensitive-paths`."
- From `.claude/skills/prose-code-twin-pin/worked-examples.md` (quoted): "`tests/bin-lib/engine/build.test.js`'s `bashShapeOfBrief` parses the span between the fixed lead-in \"Bash runs only \" and the tail \", each alone in its call\", splits it on \", \" and \" and \", and sorts each item into the test command, a `git <verb>`, or `other`" — keep both anchors byte for byte; the twin tests' assertions do not change.
- From `.claude/skills/headless-worker-launch/SKILL.md` (quoted): "The brief's `- Bash runs only …` line is pinned both ways against `workerSettings` in `tests/bin-lib/engine/build.test.js`. A change to a Bash allow rule therefore edits that line in the same change, and the edited brief needs a replay re-score (`engine-replay-harness`)." — the re-score is the maintainer's manual step (ledger row 2), never a builder's.
- Expected end state: `tests/bin-lib/engine/scored-stamp.test.js` is red on this branch until the maintainer commits the stamp; every other test is green.

## Review Focus

- Deictic reference left dangling by the move: the kept `Rules` sentence "If that run shows the runner ignored or refused them, …" pointed at the old sixth bullet's removed first sentence. Re-resolved here (plan-authoring Deictic-reference check) to "If a run with test files added shows the runner ignored or refused them, …" — a gap in the record settled by this plan; the record body and the PR body say so.
- A card whose `tests.affected` differs from `npm test` (e.g. `make check`): `{test}` is filled in both places, and the brief never types the command (existing test at line 216). Covered by the existing `{turns}, {test} and {card}` test, unchanged.
- Rule lines vs the convention map: the rendered text appends the convention map (`- <glob>: read <doc>`) after the brief, so "every other rule line" means the brief's own `- ` lines before `Conventions (`. The new test scopes to that.
- The Bash line keeps its `- Bash runs only ` start and `, each alone in its call` tail, so `bashShapeOfBrief` still finds and parses it (AC5.1, existing twin tests).

---

### Task 1: The limits block in the brief, test-first

**Role:** transcription
**Review risk:** high

**Files:**
- Modify: `plugin/engine/briefs/implement.md`
- Test: `tests/bin-lib/engine/build.test.js:279-291` (`RULES` and the AC1.1 test), plus one new test after it

**Interfaces:**
- Consumes: `build.buildInput({ proc, brief, card, material, projectCard }) -> { text, sizes }` (existing), `REPO_CARD` (line 26), `PROC`, `BRIEF` (existing module constants).
- Produces: nothing new for later tasks.

- [ ] **Step 1: Write the failing tests**

Replace the `RULES` array (lines 279-284) with:

```js
const RULES = [
  'Bash runs only the test command and git status, git diff, git log, git show and git ls-files, each alone in its call: no pipe, ;, &&, redirect, cd or other program. A refused command is refused in any shape: do not retry it in another.',
  `Run the test command in this form, with the test files you changed, or that cover your change, added at the end: ${REPO_CARD.tests.affected} <test file> <test file>`,
  'The whole suite is not yours to prove. Some tests fail inside your sandbox with or without your change; the Test step runs the command as the card gives it and is the judge. Show each done-when line by its own tests. A failure in a file the item does not touch goes in Open: and is no reason for partial.',
  'If a run with test files added shows the runner ignored or refused them, do not run the test command again: the Test step will, and your criteria rest on it.',
  'Do not run the test command without test files added: after you finish, the Test step runs it as given.',
  'STATUS: done when the item\'s own criteria are shown with the commands you may run, or rest on the Test step. STATUS: partial, with what is left in Open:, only for work left undone.',
];
```

Add a new test right after the existing `AC1.1: the rendered brief …` test (line 291), named and asserting:

```js
test('AC1.1, AC2.1, AC3.1: the rendered brief opens with the limits block, before Rules, and says nothing twice', () => {
  const { text } = build.buildInput({ proc: PROC, brief: BRIEF, card: 't', material: {}, projectCard: REPO_CARD });
  const lines = text.split('\n');
  const head = lines.indexOf('Limits of this working copy');
  const rules = lines.indexOf('Rules');
  assert.ok(head > 0 && head < rules, 'the heading line comes before the Rules line');
  assert.ok(lines[head + 1].startsWith('- Bash runs only the test command'));
  assert.ok(lines[head + 2].startsWith('- Run the test command in this form,'));
  assert.ok(lines[head + 3].startsWith('- The whole suite is not yours to prove.'));
  // AC1.1: once, and before every other rule line of the brief (the convention map after the brief is not a rule)
  assert.strictEqual(text.split('Bash runs only the test command').length - 1, 1);
  const mapAt = lines.findIndex((l) => l.startsWith('Conventions ('));
  const own = (mapAt === -1 ? lines : lines.slice(0, mapAt)).map((l, i) => [l, i]).filter(([l]) => l.startsWith('- '));
  assert.ok(own[0][0].startsWith('- Bash runs only the test command'), 'the Bash line is the first rule line');
  // AC2.1
  assert.ok(lines.findIndex((l) => l.startsWith('- The whole suite is not yours to prove.')) < rules);
  assert.strictEqual(text.split('Open: and is no reason for partial').length - 1, 1);
  assert.ok(text.includes(`${REPO_CARD.tests.affected} <test file> <test file>`));
  // AC3.1
  const afterRules = lines.slice(rules + 1).join('\n');
  assert.ok(!afterRules.includes('To check your change, run the test command'));
  assert.ok(!afterRules.includes('An acceptance criterion that asks for the whole suite'));
});
```

Leave the fixed-sentence test (lines 265-277), the `{turns}, {test} and {card}` test (215-225) and the twin tests (293-340) as they are — their assertions hold on the new brief.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test tests/bin-lib/engine/build.test.js`
Expected: FAIL after Step 1 — `AC1.1: the rendered brief for this repository's card holds every Deliverable 1 rule` (the new `Run the test command in this form` rule is missing) and the new `AC1.1, AC2.1, AC3.1` test (no `Limits of this working copy` line).

- [ ] **Step 3: Edit `plugin/engine/briefs/implement.md`**

Insert, between the opening paragraph's blank line and `Rules`, the heading line and the three bullets from Global Constraints, followed by one blank line. In `Rules`:
- remove the `- Bash runs only …` bullet (it is now the block's first bullet, moved whole);
- replace `- To check your change, run the test command with the test files you changed, or that cover your change, added at the end. If that run shows …` with `- If a run with test files added shows the runner ignored or refused them, do not run the test command again: the Test step will, and your criteria rest on it.`;
- in the `- Do not run the test command without test files added: …` bullet, delete the two trailing sentences ` An acceptance criterion that asks for the whole suite is shown by the Test step or CI, not by you. A failure in a file the item does not touch goes in Open: and is no reason for partial.`
Every other line stays byte for byte (`- The test command is: {test}` included).

- [ ] **Step 4: Run the tests to verify they pass**

Run: `node --test tests/bin-lib/engine/build.test.js`
Expected: PASS, 0 failures (the twin tests `Deliverable 3: …` and `AC2.1: the brief's Bash line matches …` pass unchanged — AC5.1).

Run: `node --test tests/bin-lib/engine/process-fit.test.js`
Expected: PASS (AC6.1).

- [ ] **Step 5: Commit**

```bash
git add plugin/engine/briefs/implement.md tests/bin-lib/engine/build.test.js
git commit -m "Open the Build brief with its working-copy limits — Bash, the test command's form, the whole suite (#7005)"
```

### Task 2: Evidence for the stamp state, the size and the untouched files

**Role:** transcription

**Files:**
- Waived `plugin/engine/process.json`: read-only, Step 2's diff shows it untouched (AC4.1).
- Waived `plugin/engine/scored.json`: written only by the maintainer's score run (Manual Steps, ledger row 2); Step 1 shows the stamp test red (AC8.1).
- Waived `tests/bin-lib/engine/scored-stamp.test.js`: run, never edited (Step 1).
- Waived `tools/engine-replay-score.js`: the maintainer's tool; no task runs or edits it (ledger row 2).
- Waived `tools/engine-replay-score/stamp.js`: guarded; never edited (Global Constraints).
- Waived `tests/bin-lib/engine/process-fit.test.js`: run in Task 1 Step 4, never edited (AC6.1).
- Waived `tests/sandbox-refused-suites.txt`: background for the whole-suite sentence; not read or changed.
- Waived `tests/loopback-suites.txt`: background for the whole-suite sentence; not read or changed.

- [ ] **Step 1: The stamp test is red after Task 1, and only for the scored-files reason (AC8.1)**

`mkdir -p "$PIPELINE_RUN_DIR/evidence"`, then run `node --test tests/bin-lib/engine/scored-stamp.test.js` with its output in `$PIPELINE_RUN_DIR/evidence/scored-stamp.txt`. Expected after Task 1: FAIL with "the scored files changed since they were scored: run node tools/engine-replay-score.js <replay set>", and no other failing assertion. Log one `AC evidence` entry (`log-decision.js … --status AUTO --step "AC evidence" --text-file`) naming AC8.1 (red before the stamp, as the criterion expects) and the evidence path.

- [ ] **Step 2: Size and untouched-file checks (scratch; AC4.1, AC7.1)**

Run each, appending output to `$PIPELINE_RUN_DIR/evidence/size-and-untouched.txt`:

Run: `node -e "process.stdout.write(String(require('fs').readFileSync('plugin/engine/briefs/implement.md','utf8').length))"`
Expected: a number ≤ 2700 (2281 on the draft) — AC4.1.

Run: `git diff --stat origin/main -- plugin/engine/process.json`
Expected: empty — AC4.1.

Run: `git diff --stat origin/main -- plugin/bin/lib/engine/sandbox.js plugin/engine/briefs/review.md`
Expected: empty — AC7.1.

Control (Absence-grep control check): `git diff --stat origin/main -- plugin/engine/briefs/implement.md` prints one changed-file line, proving the form prints when a file differs.

Log one `AC evidence` entry naming AC4.1 and AC7.1, the commands, the results and the evidence path. No commit — scratch checks stay scratch.

Waived AC8.2: a report statement, not a test — the build handoff and PR body name `scored-stamp.test.js` as the only red test and the PR as waiting for the maintainer's score.

## Spec coverage

| AC | Covered by |
|---|---|
| AC1.1 | Task 1 new test |
| AC2.1 | Task 1 new test |
| AC3.1 | Task 1 new test |
| AC4.1 | Task 2 Step 2 (scratch, evidence in run dir) |
| AC5.1 | Task 1 Step 4 (existing twin tests, unchanged) |
| AC6.1 | Task 1 Step 4 (process-fit.test.js) |
| AC7.1 | Task 2 Step 2 (scratch, evidence in run dir) |
| AC8.1 | Task 2 Step 1 (red half); green half is the maintainer's stamp commit |
| AC8.2 | Waived (report statement) |
