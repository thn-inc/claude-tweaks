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
