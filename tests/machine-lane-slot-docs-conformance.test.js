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
const TEST_RUNS = path.join(TEST_SKILL, 'test-runs.md');
const VERIFICATION = path.join(TEST_SKILL, 'verification.md');
const GETTING_STARTED = path.join(ROOT, 'docs', 'getting-started.md');
const POLICY_SCHEMA = path.join(ROOT, 'plugin', 'skills', '_shared', 'policy-schema.md');

function checkFacts(text, facts, label) {
  const missing = missingFactsOf(facts);
  assert.deepEqual(missing(text), [], `${label} must state every fact (#6863)`);
  assertEveryMatchGoesRed(text, facts, missing);
}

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
  [/`concurrency\.suiteSlots` in `\.claude-tweaks\/verify-scope\.json` or `verify-suite-slots` in `\.claude-tweaks\/policy\.yml` or the user-wide factory policy/, "AC10: the limit inputs, the factory policy included"],
  [/That covers every hold the run takes, its CI-answered retry and its `--baseline` adjudication included\./, "the rule covers every hold, retries and baseline adjudication included"],
];
const COUNT_FACTS = [
  [/The count bounds only runs that take a slot: on a machine whose lane holds, the lane bounds the runs it holds for in a repository that set no limit\./, "AC9: the count bounds only runs that take a slot"],
  [/`verify-suite-slots: 1` written in `\.claude-tweaks\/policy\.yml` is a limit/, "AC9: verify-suite-slots: 1 is a limit"],
  [/a value the user-wide factory policy supplies \(`CLAUDE_TWEAKS_FACTORY_POLICY` or `~\/\.claude-tweaks\/factory-policy\.yml`, which limits every repository on the machine\)/, "a factory-policy value is a limit"],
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
const LANE_FACTS = [
  [/In mode `holding`, the slot depends on whether the project set a limit/, "the section is scoped to mode holding"],
  [/\*\*No limit set:\*\* when the lane holds the call `verify\.js` runs under \(it looks for up to 1 second; a miss takes the slot as above\)/, "the look-and-miss clause belongs to the no-limit case"],
  [/Whether or not the lane held its call, the first run in mode `holding` in such a repository prints a one-time notice/, "the notices fire on any holding run with no limit, held or not"],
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

test('Under the machine lane scopes itself to mode holding and gives the look to the no-limit case', () => {
  checkFacts(sectionOf(readText(SUITE_SLOTS), '## Under the machine lane'), LANE_FACTS, 'suite-slots.md "## Under the machine lane"');
});

const STEP_3_FACTS = [
  [/unless the lane holds for the call in a repository that set no limit/, "AC3: step 3 takes a slot unless the lane holds and no limit is set"],
  [/When it takes a slot, a quick run that waits 20 s starts without one \(`test-run: quick lane full, started without a slot after 20 s\.`/, "AC3: the 20 s rule applies when the run takes a slot, line quoted verbatim"],
];
const GATE_LINE_FACTS = [
  [/inside the slot it holds, or with none where the lane holds the call/, "the gate routes with no slot where the lane holds the call"],
  [/`lane` \(the held slot's lane, `null` when the gate holds no slot\)/, "the verify line's lane is null without a slot"],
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

test('the gate sentence says a lane-held gate holds no slot and logs a null lane', () => {
  checkFacts(lineStartingWith(readText(TEST_RUNS), 'The `run` line carries'), GATE_LINE_FACTS, 'test-runs.md gate sentence');
});

test('the unconditional slot sentences are gone from suite-slots.md', () => {
  const text = readText(SUITE_SLOTS);
  assert.doesNotMatch(text, /The machine-wide suite slot `verify\.js` queues for before it runs checks/, 'the old lead-in said every run queues (#6863)');
  assert.doesNotMatch(text, /(^|\. )`verify\.js` takes a slot from a machine-wide lock/m, 'the old opening said every run takes a slot (#6863)');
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
