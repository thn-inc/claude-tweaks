# Skill text for every mode Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Reword the suite-slot text in the test skill, `docs/getting-started.md` and the `verify-suite-slots` policy row so that every sentence holds with the machine lane off, recording or holding, and pin the new facts in a conformance test.

**Architecture:** Wording only. `plugin/skills/test/suite-slots.md` states the rule for when a run takes a slot once, in its opening paragraph. Every other file adds the condition "when the run takes a slot" and points there. One new `node --test` suite pins each reworded fact and proves that each one goes red when removed from the live text in memory.

**Tech Stack:** Markdown skill files; `node --test` with `tests/helpers/conformance-asserts.js` (`missingFactsOf`, `assertEveryMatchGoesRed`, `sectionOf`, `lineStartingWith`) and `tests/helpers/read-skill` (`readText`).

**Spec:** `.claude-tweaks/pipelines/2026-12-10T064913-spec-6863/work/6863-spec.md` (record #6863)

## Global Constraints

- Wording only: no code change. The wait line (`waiting for a test-suite slot`), the quick lane's `test-run: quick lane full, started without a slot after 20 s.` line and every other printed string stay as they are (spec Non-Goals).
- Do not add a line to `plugin/skills/build/dispatch.md`, `plugin/skills/_shared/subagent-dispatch-core.md` or any `plugin/skills/*/SKILL.md` (AC7).
- Do not touch `docs/plugin-structure.md`, `docs/journeys/` or `docs/decisions/`. A sibling build, #6858, is editing `docs/plugin-structure.md` right now.
- In `suite-slots.md`, these stay byte for byte: `## Lanes` (table and bullets); `## The lock` except the "every project's runs queue" sentence; the `concurrency` block and `CT_TEST_SUITE_SLOTS` paragraphs of `## How many slots`; and `## While a slot is held`'s list, code block, signal paragraph and `report.json` paragraph (AC11).
- `plugin/skills/test/verification.md` is at 52,499 B against `RAIL_BYTES` 52,500 (`plugin/bin/lib/skill-audit/budgets.js`), so its two edits must not grow it. The texts below were measured: net −2 B, leaving 52,497 B. Use them exactly as written. Measure afterwards with `node -e "console.log(require('./plugin/bin/lib/skill-audit/context-cost.js').measuredBytes('plugin/skills/test/verification.md'))"`, which must print `{ bytes: 52497 }` (or less).
- `plugin/skills/_shared/policy-schema.md` goes from 51,551 B to 51,735 B, which is under the rail. `suite-slots.md` goes from 11,495 B to 13,226 B.
- Keep `docs/getting-started.md` line 11 a single line, edited in place.
- Plain-language style: say what happens, with no history of the order.
- The text follows the shipped code (`plugin/bin/lib/test-runs/lane.js`: `repositorySetLimit`, `laneHoldsCall`, `takeLaneAfterSlot`; `plugin/bin/lib/lane/mode.js` `envOffCause`: `CI`, `CLAUDE_CODE_REMOTE`, platform; `plugin/bin/lib/verify/slot.js` `laneHeldHold`: `CT_TEST_SUITE_SLOT_HELD=1`, `CT_TEST_WORKERS = workerCap(cores, 1)`). In mode `off` a repository with a limit takes only its slot, because `takeLaneAfterSlot` returns `NO_HOLD`. So the text says "and the lane after it where the lane holds", not "in every mode, then the lane".
- Governing project skill `skill-prose-conformance-tests` (`.claude/skills/skill-prose-conformance-tests/SKILL.md`), quoted: "When one region must state many facts, use a missing-facts predicate and prove each fact returns exactly itself." … "Keep the patterns non-global" … "`assertEveryMatchGoesRed` is the helper's global-strip form, for a region that deliberately states a fact more than once". The spec names `assertEveryMatchGoesRed`, and every fact below was checked in memory: each strip makes `missingFactsOf` return exactly that one fact.
- Governing project skill `policy-key-addition`, quoted: "State the value the resolver returns for unset, set and malformed input, from the code, not from intent." The row keeps "Unset resolves `1`; `3` resolves `3`; a malformed value … resolves `1` with `invalid: true`". "Measure `wc -c` on `_shared/policy-schema.md` against `RAIL_BYTES`": done above, 51,735 B.
- `suite-slot-test-env` and `windows-checkout-test-parity` cover suites that spawn slot-taking runs or differ on Windows. This change adds neither, so no rule from them applies.

## Review Focus

1. A reader on a holding machine in a repository with no limit reads `## How many slots`'s list ending `3. 1` and expects one suite at a time. The new lead-in sentence says the count bounds only runs that take a slot (Task 1, COUNT_FACTS).
2. A reader in a repository that wrote `verify-suite-slots: 1` expects that the lane lifted the limit. The text says any value written, `1` included, is a limit (Task 1, COUNT_FACTS; Task 2, ROW_FACTS).
3. A run typed in a person's terminal on a holding machine still takes a slot. The opening's "every other run" list names it (Task 1, OPENING_FACTS).
4. An old sentence survives in one of the five files. Task 2 Step 6 runs AC2's five greps and AC8's grep, and Task 2 Step 7 runs AC12's sweep.
5. `verification.md` grows past the rail. The Task 2 measurement step and the `rail:` tests in the full suite catch it.

Waived AC2.1: grep checks, run as Task 2 Step 6 (not a committed test).
Waived AC6.1: existing `tests/bin-lib/verify/snippet-conformance.test.js` passes unchanged (Task 2 Step 8).
Waived AC7.1: existing tests pass unchanged (Task 2 Step 8); the diff-stat check is Task 2 Step 6.
Waived AC7.2: the `git diff --stat` check, Task 2 Step 6.
Waived AC11.1: a `git diff` read, Task 2 Step 6.
Waived AC12.1: a `git grep` sweep, Task 2 Step 7.

Waived .claude-tweaks/verify-scope.json: named only as where `concurrency.suiteSlots` lives; the text cites it, nothing reads or changes it (Task 1 Step 3).
Waived .claude-tweaks/policy.yml: named only as where `verify-suite-slots` is written; nothing reads or changes it (Task 1 Step 3).
Waived tests/test-runs-docs-conformance.test.js: the model the new suite follows; run unchanged in Task 2 Step 8.
Waived plugin/bin/lib/test-runs/lane.js: read at plan time to check the text against the shipped rule (Global Constraints); not changed.
Waived plugin/bin/lib/verify/slot.js: read at plan time for `laneHeldHold`'s env (Global Constraints); not changed.

The scope sweep for this plan is criterion 12's `git grep` (Task 2 Step 7), not a `Scope keywords:` line. A keyword sweep also matches `docs/superpowers/specs/2026-12-07-extend-the-machine-wide-suite-slot-plugin-bin-lib/design.md`, `notes-round-3.md` and `storyboard.md`. These stay unchanged. They are the order's design record, and the spec's sweep (criterion 12) leaves out all of `docs/superpowers`.

---

### Task 1: suite-slots.md says when a run takes a slot

**Role:** transcription

**Files:**
- Modify: `plugin/skills/test/suite-slots.md` (line 1 lead-in, line 5 opening paragraph, `## How many slots` lead-in, `## The lock` first sentence, `## While a slot is held` `CT_TEST_WORKERS` paragraph, `## Under the machine lane` lead and closing, `## Sizing`)
- Create: `tests/machine-lane-slot-docs-conformance.test.js`

**Interfaces:**
- Produces: `tests/machine-lane-slot-docs-conformance.test.js` with `ROOT`, `TEST_SKILL`, `checkFacts(text, facts, label)`, which Task 2 appends to.

- [ ] **Step 1: Write the failing test.** Create `tests/machine-lane-slot-docs-conformance.test.js` with exactly:

```js
// tests/machine-lane-slot-docs-conformance.test.js — pins #6863's rewording: the suite-slot text says when a run
// takes a slot, so every sentence holds with the machine lane off, recording or holding. Every pinned clause was
// added in the same change, so each go-red proof strips the clause from the live text in memory.
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { readText } = require('./helpers/read-skill');
const { missingFactsOf, assertEveryMatchGoesRed, lineStartingWith, sectionOf } = require('./helpers/conformance-asserts');

const ROOT = path.join(__dirname, '..');
const TEST_SKILL = path.join(ROOT, 'plugin', 'skills', 'test');
const SUITE_SLOTS = path.join(TEST_SKILL, 'suite-slots.md');

const checkFacts = (text, facts, label) => {
  const missing = missingFactsOf(facts);
  assert.deepEqual(missing(text), [], `${label} must state every fact (#6863)`);
  assertEveryMatchGoesRed(text, facts, missing);
};

const LEAD_FACTS = [
  [/a `verify\.js` run takes before its checks, when it takes one/, "AC8: the lead-in conditions the slot"],
  [/the three lanes, how many slots a project gets, what a held slot sets for its children, and how to size it/, "AC8: the lead-in still names lanes, count, children, sizing"],
  [/Read when a run prints `waiting for a test-suite slot`, a report carries `slot`, or a project wants more than one slot\./, "AC8: the lead-in still says when to read the file"],
];
const OPENING_FACTS = [
  [/takes no slot only when the machine's lane is in mode `holding` and holds for the call the run runs under, and the repository set no limit/, "AC1: no slot only when the lane holds and no limit is set"],
  [/a repository that set a limit takes its slot first, in every mode, and the lane after it/, "AC1: a limit set takes the slot first, then the lane"],
  [/\*\*Every other run\*\* takes the slot as this file describes: the lane is `off` or `recording`/, "AC1: every other run takes the slot (off or recording)"],
  [/the lane is unavailable \(`CI` set/, "AC10: CI set makes the lane unavailable"],
  [/in a cloud or Routine sandbox/, "AC10: a cloud sandbox"],
  [/one typed in a person's terminal/, "AC10: a run typed in a person's terminal"],
  [/`concurrency\.suiteSlots` in `\.claude-tweaks\/verify-scope\.json` or `verify-suite-slots` in `\.claude-tweaks\/policy\.yml`/, "AC10: the two limit inputs"],
];
const COUNT_FACTS = [
  [/The count bounds only runs that take a slot: on a machine whose lane holds, the lane bounds the runs it holds for in a repository that set no limit\./, "AC9: the count bounds only runs that take a slot"],
  [/`verify-suite-slots: 1` written in `\.claude-tweaks\/policy\.yml` is a limit/, "AC9: verify-suite-slots: 1 is a limit"],
  [/the `--default-suite-slots` value the skills pass is not one \(an unset key is passed as `1` and still counts as no limit\)/, "AC9: the flag value is not a limit"],
];
const LOCK_FACTS = [
  [/every run that takes a slot, from every project, queues in it together/, "AC9: every run that takes a slot queues in the lock dir"],
];
const HELD_FACTS = [
  [/`CT_TEST_WORKERS` is set only below a `verify\.js` that holds a slot or that runs where the lane holds for the call \(there `max\(1, floor\(cores \/ 2\)\)`, the one-slot value\)/, "AC9: CT_TEST_WORKERS under a lane-held run"],
];
const SIZING_FACTS = [
  [/For runs that take a slot, a 30-minute suite/, "AC9: the queue example applies to runs that take a slot"],
  [/sets `concurrency\.suiteSlots`, so its suites keep their own limit when the machine's lane holds/, "AC9: a shared database or port sets concurrency.suiteSlots"],
];

test('AC8.1 AC8.2: the lead-in conditions the slot and still says what the file covers and when to read it', () => {
  checkFacts(readText(SUITE_SLOTS).split('\n', 1)[0], LEAD_FACTS, 'suite-slots.md lead-in');
});

test('AC1.1 AC1.2 AC1.3 AC1.4 AC10.1: the opening paragraph carries the rule and its inputs', () => {
  checkFacts(sectionOf(readText(SUITE_SLOTS), '# Suite slots'), OPENING_FACTS, 'suite-slots.md opening');
});

test('AC9.1: How many slots says the count bounds only runs that take a slot and what counts as a limit', () => {
  checkFacts(sectionOf(readText(SUITE_SLOTS), '## How many slots'), COUNT_FACTS, 'suite-slots.md "## How many slots"');
});

test('AC9.2: The lock says every run that takes a slot queues in the lock dir together', () => {
  checkFacts(sectionOf(readText(SUITE_SLOTS), '## The lock'), LOCK_FACTS, 'suite-slots.md "## The lock"');
});

test('AC9.3: While a slot is held says when CT_TEST_WORKERS is set under a lane-held run', () => {
  checkFacts(sectionOf(readText(SUITE_SLOTS), '## While a slot is held'), HELD_FACTS, 'suite-slots.md "## While a slot is held"');
});

test('AC9.4: Sizing scopes the queue example and says a shared resource sets concurrency.suiteSlots', () => {
  checkFacts(sectionOf(readText(SUITE_SLOTS), '## Sizing'), SIZING_FACTS, 'suite-slots.md "## Sizing"');
});
```

- [ ] **Step 2: Run it to see it fail.**
Run: `node --test tests/machine-lane-slot-docs-conformance.test.js`
Expected: FAIL. All six tests fail with "must state every fact (#6863)".

- [ ] **Step 3: Apply the edits to `plugin/skills/test/suite-slots.md`.** Each old text occurs exactly once. Use an exact-string replace; the `\n` in new texts are real newlines.

Edit 1: replace

```text
The machine-wide suite slot `verify.js` queues for before it runs checks (#5119) — the three lanes,
```

with

```text
The machine-wide suite slot a `verify.js` run takes before its checks, when it takes one (#5119) — when a run takes a slot, the three lanes,
```

Edit 2: replace

```text
Several sessions on one machine each running a full suite at once is the cost this bounds. `verify.js` takes a slot from a machine-wide lock before it runs a local check, holds it through the checks and their flaky retries, then releases it.
```

with

```text
Several sessions on one machine each running a full suite at once is the cost this bounds. A `verify.js` run that takes a slot takes it from a machine-wide lock before it runs a local check, holds it through the checks and their flaky retries, then releases it. Whether a run takes one depends on the machine's heavy-run lane (`ct-lane mode`) and on whether the repository set a limit, `concurrency.suiteSlots` in `.claude-tweaks/verify-scope.json` or `verify-suite-slots` in `.claude-tweaks/policy.yml` (`## How many slots` says what counts):

- **No slot:** a run takes no slot only when the machine's lane is in mode `holding` and holds for the call the run runs under, and the repository set no limit. The lane bounds those runs instead (`## Under the machine lane`).
- **A limit set:** a repository that set a limit takes its slot first, in every mode, and the lane after it where the lane holds.
- **Every other run** takes the slot as this file describes: the lane is `off` or `recording`; the lane is unavailable (`CI` set, `CLAUDE_CODE_REMOTE` set in a cloud or Routine sandbox, a platform the lane does not run on such as Windows, a mode or lane file that cannot be read); or no lane-held call is above the run (one typed in a person's terminal, where the hook does not run; one left running in the background after its call ended; the first runs of a declared command the lane does not yet hold as heavy).

`report.json` tells them apart: a run that took no slot has no `slot` field.
```

Edit 3: replace

```text
The slot count, applied to all three lanes, is the first of:
```

with

```text
The count bounds only runs that take a slot: on a machine whose lane holds, the lane bounds the runs it holds for in a repository that set no limit. `verify-suite-slots: 1` written in `.claude-tweaks/policy.yml` is a limit, like any value there or a declared `concurrency.suiteSlots`; the `--default-suite-slots` value the skills pass is not one (an unset key is passed as `1` and still counts as no limit). The count, applied to all three lanes, is the first of:
```

Edit 4: replace

```text
one per machine: every project's `verify.js` runs queue in it together.
```

with

```text
one per machine: every run that takes a slot, from every project, queues in it together.
```

Edit 5: replace

```text
`CT_TEST_WORKERS` is set only below a `verify.js` that holds a slot, and a nested `verify.js` there inherits it.
```

with

```text
`CT_TEST_WORKERS` is set only below a `verify.js` that holds a slot or that runs where the lane holds for the call (there `max(1, floor(cores / 2))`, the one-slot value), and a nested `verify.js` there inherits it.
```

Edit 6: replace

```text
When `ct-lane mode` says `holding` and the lane holds the call `verify.js` runs under (it looks for up to 1 second; a miss takes the slot as above), the slot depends on whether the project set a limit: `concurrency.suiteSlots` in the declaration or the `verify-suite-slots` policy key, a 1 written in either included. The default of 1 a skill passes as `--default-suite-slots` is not a limit.
```

with

```text
When the lane holds the call `verify.js` runs under (it looks for up to 1 second; a miss takes the slot as above), the slot depends on whether the project set a limit (`## How many slots`):
```

Edit 7: replace

```text
In mode off or recording, with `CI` set, or when no held call is found, the slot works exactly as this file describes above. `docs/journeys/
```

with

```text
`docs/journeys/
```

Edit 8: replace

```text
A 30-minute suite with 9 sessions at 1 slot is a queue of about 4.5 hours, so raise the count until the shared resource, not the queue, is the limit.
```

with

```text
For runs that take a slot, a 30-minute suite with 9 sessions at 1 slot is a queue of about 4.5 hours, so raise the count until the shared resource, not the queue, is the limit. A repository whose suites share a database or a port sets `concurrency.suiteSlots`, so its suites keep their own limit when the machine's lane holds.
```

The `## Under the machine lane` section now opens with Edit 6's sentence, keeps its two bullets unchanged and ends with the journey pointer. The opening paragraph carries the rule, so the section no longer repeats the off/recording/CI list.

- [ ] **Step 4: Run the test to see it pass.**
Run: `node --test tests/machine-lane-slot-docs-conformance.test.js`
Expected: PASS, 6 tests.

- [ ] **Step 5: Run the existing suites that read `suite-slots.md`.**
Run: `node --test tests/bin-lib/suite-slot/suite-slot.test.js tests/bin-lib/verify/snippet-conformance.test.js tests/verify-local-runs-docs-conformance.test.js`
Expected: PASS. `suite-slot.test.js` pins `/applied to all three lanes/` in `## How many slots`, which Edit 3 keeps.

- [ ] **Step 6: Commit.**

```bash
git add plugin/skills/test/suite-slots.md tests/machine-lane-slot-docs-conformance.test.js
git commit -m "Reword suite-slots.md for every lane mode — state when a run takes a slot (#6863)"
```

### Task 2: the other four files point to suite-slots.md

**Role:** transcription

**Files:**
- Modify: `plugin/skills/test/test-runs.md` (step 3, the `CT_TEST_SUITE_SLOT_HELD` sentence)
- Modify: `plugin/skills/test/verification.md` (line 50, the Foreground rule's queue-wait sentence on line 58)
- Modify: `docs/getting-started.md` (line 11, the `concurrency` sentence)
- Modify: `plugin/skills/_shared/policy-schema.md` (line 289, the `verify-suite-slots` row's meaning cell)
- Modify: `tests/machine-lane-slot-docs-conformance.test.js` (append)

**Interfaces:**
- Consumes: `ROOT`, `TEST_SKILL`, `checkFacts`, `readText`, `lineStartingWith` from Task 1's test file.

- [ ] **Step 1: Write the failing tests.** Append to `tests/machine-lane-slot-docs-conformance.test.js` exactly:

```js

const TEST_RUNS = path.join(TEST_SKILL, 'test-runs.md');
const VERIFICATION = path.join(TEST_SKILL, 'verification.md');
const GETTING_STARTED = path.join(ROOT, 'docs', 'getting-started.md');
const POLICY_SCHEMA = path.join(ROOT, 'plugin', 'skills', '_shared', 'policy-schema.md');

const STEP_3_FACTS = [
  [/unless the lane holds for the call in a repository that set no limit/, "AC3: step 3 takes a slot unless the lane holds and no limit is set"],
  [/When it takes a slot, a quick run that waits 20 s starts without one \(`test-run: quick lane full, started without a slot after 20 s\.`/, "AC3: the 20 s rule applies when the run takes a slot, line quoted verbatim"],
];
const SLOT_HELD_FACTS = [
  [/`1` while a slot is held, where the lane holds the run, or when the run is unslotted/, "AC10: CT_TEST_SUITE_SLOT_HELD is 1 where the lane holds the run"],
];
const VERIFY_POINTER_FACTS = [
  [/A run that takes a machine-wide slot queues for it first; `suite-slots\.md` in this skill's directory says when/, "AC10: the line 50 pointer"],
];
const FOREGROUND_FACTS = [
  [/When the run takes a slot \(`suite-slots\.md` says when\), its queue wait counts against that timeout too/, "AC4: the queue wait counts when the run takes a slot"],
  [/set a `verify\.js` call's `timeout` to the 600s foreground ceiling/, "AC4: the 600s ceiling"],
];
const GETTING_STARTED_FACTS = [
  [/one suite at a time only where the machine's lane does not hold the run/, "AC5: getting-started's condition"],
];
const ROW_FACTS = [
  [/one suite at a time only where the machine's lane does not hold the run/, "AC5: the row's condition"],
  [/Unset resolves `1`/, "AC5: Unset resolves 1"],
];

test('AC3.1 AC3.2 AC10.2: test-runs.md step 3 conditions the slot and keeps the quick-lane line verbatim', () => {
  checkFacts(lineStartingWith(readText(TEST_RUNS), '3. Take a suite slot'), STEP_3_FACTS, 'test-runs.md step 3');
});

test("AC10.2: test-runs.md says CT_TEST_SUITE_SLOT_HELD is 1 where the lane holds the run", () => {
  checkFacts(lineStartingWith(readText(TEST_RUNS), "A repository's own runner may read"), SLOT_HELD_FACTS, 'test-runs.md CT_TEST_SUITE_SLOT_HELD sentence');
});

test('AC10.3: verification.md points to suite-slots.md for when a run takes a slot', () => {
  checkFacts(lineStartingWith(readText(VERIFICATION), 'A run that takes a machine-wide slot'), VERIFY_POINTER_FACTS, 'verification.md slot pointer');
});

test('AC4.1 AC4.2 AC10.3: the Foreground rule counts the queue wait when the run takes a slot and keeps the 600s ceiling', () => {
  checkFacts(lineStartingWith(readText(VERIFICATION), '**Foreground rule.**'), FOREGROUND_FACTS, 'verification.md Foreground rule');
});

test("AC5.1 AC10.4: getting-started.md conditions one suite at a time on the lane", () => {
  checkFacts(lineStartingWith(readText(GETTING_STARTED), '**Verify scope**'), GETTING_STARTED_FACTS, 'getting-started.md Verify scope');
});

test("AC5.1 AC5.2 AC10.4: the verify-suite-slots row conditions one suite at a time and keeps Unset resolves 1", () => {
  checkFacts(lineStartingWith(readText(POLICY_SCHEMA), '| `verify-suite-slots`'), ROW_FACTS, 'policy-schema.md verify-suite-slots row');
});
```

- [ ] **Step 2: Run them to see them fail.**
Run: `node --test tests/machine-lane-slot-docs-conformance.test.js`
Expected: FAIL. The six new tests fail (the line-50 test fails because `lineStartingWith` finds no line); Task 1's six still pass.

- [ ] **Step 3: Run AC2's greps on the unchanged tree.** Each must print one line before the edit (spec Gotchas):

```bash
grep -F "takes a slot from a machine-wide lock before it runs a local check" plugin/skills/test/suite-slots.md
grep -F "3. Take a suite slot in that scope's lane. A quick run" plugin/skills/test/test-runs.md
grep -F "The runner queues for a machine-wide slot before it runs a check" plugin/skills/test/verification.md
grep -F "reruns behind that shared slot" docs/getting-started.md
```

(The two `suite-slots.md` greps of AC2 and AC8, `runs queue in it together` and `queues for before it runs checks`, were matched before Task 1, at plan time.)

- [ ] **Step 4: Apply the edits.** Each old text occurs exactly once; use an exact-string replace.

`plugin/skills/test/test-runs.md`:

Edit 1: replace

```text
3. Take a suite slot in that scope's lane. A quick run that waits 20 s starts without a slot (
```

with

```text
3. Take a suite slot in that scope's lane, unless the lane holds for the call in a repository that set no limit (`suite-slots.md` says when a run takes a slot). When it takes a slot, a quick run that waits 20 s starts without one (
```

Edit 2: replace

```text
(`1` while a slot is held or the run is unslotted;
```

with

```text
(`1` while a slot is held, where the lane holds the run, or when the run is unslotted;
```

`plugin/skills/test/verification.md` (byte-neutral, net −2 B; see Global Constraints):

Edit 1: replace

```text
The runner queues for a machine-wide slot before it runs a check; `suite-slots.md` in this skill's directory has the lanes, the resolution order and the held-slot environment.
```

with

```text
A run that takes a machine-wide slot queues for it first; `suite-slots.md` in this skill's directory says when, and has the lanes, the resolution order and the held-slot environment.
```

Edit 2: replace

```text
The suite slot's queue wait (`suite-slots.md`) counts against that timeout too: with fewer slots than concurrent sessions, a run can queue behind several full suites before its checks start.
```

with

```text
When the run takes a slot (`suite-slots.md` says when), its queue wait counts against that timeout too: with fewer slots than sessions, it can wait behind several full suites first.
```

`docs/getting-started.md`:

Edit 1: replace

```text
`verify.js` queues its checks and its `--baseline` reruns behind that shared slot, and without the block falls back to the `verify-suite-slots` policy key, then 1.
```

with

```text
A `verify.js` run that takes a slot (`plugin/skills/test/suite-slots.md` says when) queues its checks and its `--baseline` reruns for it; without the block the count falls back to the `verify-suite-slots` policy key, then 1, which is one suite at a time only where the machine's lane does not hold the run.
```

`plugin/skills/_shared/policy-schema.md`:

Edit 1: replace

```text
Positive integer: how many suites and baseline adjudications may run at once machine-wide. A `concurrency.suiteSlots` declared in `.claude-tweaks/verify-scope.json` wins over it. Unset resolves `1`;
```

with

```text
Positive integer: how many suites and baseline adjudications that take a slot (`test/suite-slots.md` says when) may run at once machine-wide. A `concurrency.suiteSlots` declared in `.claude-tweaks/verify-scope.json` wins over it. Unset resolves `1`, one suite at a time only where the machine's lane does not hold the run; any value written, `1` included, is a limit the lane keeps;
```

- [ ] **Step 5: Run the test to see it pass.**
Run: `node --test tests/machine-lane-slot-docs-conformance.test.js`
Expected: PASS, 12 tests.

- [ ] **Step 6: Check AC2, AC7, AC8, AC11 and the rail.**

```bash
grep -F "takes a slot from a machine-wide lock before it runs a local check" plugin/skills/test/suite-slots.md
grep -F "runs queue in it together" plugin/skills/test/suite-slots.md
grep -F "3. Take a suite slot in that scope's lane. A quick run" plugin/skills/test/test-runs.md
grep -F "The runner queues for a machine-wide slot before it runs a check" plugin/skills/test/verification.md
grep -F "reruns behind that shared slot" docs/getting-started.md
grep -F "queues for before it runs checks" plugin/skills/test/suite-slots.md
git diff --stat origin/main -- plugin/skills/build/dispatch.md plugin/skills/_shared/subagent-dispatch-core.md 'plugin/skills/*/SKILL.md'
git diff origin/main -- plugin/skills/test/suite-slots.md
node -e "console.log(require('./plugin/bin/lib/skill-audit/context-cost.js').measuredBytes('plugin/skills/test/verification.md'))"
```

Expected: each `grep` and the `--stat` print nothing. The `suite-slots.md` diff changes no line inside `## Lanes`, the `concurrency` block or `CT_TEST_SUITE_SLOTS` paragraphs of `## How many slots`, or `## While a slot is held`'s list, code block, signal paragraph and `report.json` paragraph; in `## The lock` only the first paragraph's "one per machine: …" sentence changes. The rail measure prints `{ bytes: 52497 }`.

- [ ] **Step 7: Re-run AC12's sweep.**

```bash
git grep -n -i -E "suite slot|one suite at a time|verify-suite-slots|CT_TEST_WORKERS|quick lane" -- plugin/skills docs ':!docs/journeys' ':!docs/decisions' ':!docs/superpowers' ':!docs/plugin-structure.md'
```

Expected: outside the five reworded files, only `docs/donts.md:23`, `docs/test-container.md` (lines 29, 30, 163), `plugin/skills/_shared/express-lane.md:16`, `plugin/skills/_shared/policy-schema-coverage.md:102`, `plugin/skills/_shared/policy-schema-efficiency-budgets.md:13` and `plugin/skills/build/dispatch.md:14`, which is the set the spec's Current State lists and the set this sweep printed at plan time. Any other hit is a sentence of the same kind added since; reword it the same way.

- [ ] **Step 8: Run the pinned suites the spec names.**
Run: `node --test tests/build-dispatch-slot-queue-fallback-conformance.test.js tests/verify-local-runs-docs-conformance.test.js tests/test-runs-docs-conformance.test.js tests/pipelines-push-first-local-runs-conformance.test.js tests/bin-lib/verify/snippet-conformance.test.js tests/bin-lib/suite-slot/suite-slot.test.js tests/policy-verify-suite-slots.test.js tests/policy-key-naming.test.js tests/policy-schema-metadata.test.js`
Expected: PASS.

- [ ] **Step 9: Commit.**

```bash
git add plugin/skills/test/test-runs.md plugin/skills/test/verification.md docs/getting-started.md plugin/skills/_shared/policy-schema.md tests/machine-lane-slot-docs-conformance.test.js
git commit -m "Point the slot sentences at suite-slots.md — test-runs, verification, getting-started, policy row (#6863)"
```
