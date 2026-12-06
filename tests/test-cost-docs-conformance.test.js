// tests/test-cost-docs-conformance.test.js — pins #6627's documentation: the check-cost fields of
// report.json, the cost log and its retention, the lower-bound and numeric-exit divergence caveats
// (plugin/skills/test/test-cost.md), the pointer in verification.md, and the plugin-structure rows.
// Every pinned clause was added in the same change, so each go-red proof mutates the live text in memory.
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { readText } = require('./helpers/read-skill');
const { missingFactsOf, assertEachPatternGoesRed, lineStartingWith } = require('./helpers/conformance-asserts');
const { RERAISE_STATUSES } = require('../plugin/bin/lib/test-cost/measure');
const { RETENTION_DAYS, LOG_DIR } = require('../plugin/bin/lib/test-cost/log');

const ROOT = path.join(__dirname, '..');
const TEST_SKILL = path.join(ROOT, 'plugin', 'skills', 'test');
const TEST_COST = path.join(TEST_SKILL, 'test-cost.md');
const VERIFICATION = path.join(TEST_SKILL, 'verification.md');
const PLUGIN_STRUCTURE = path.join(ROOT, 'docs', 'plugin-structure.md');
const RAIL_BYTES = 52500;

const checkFacts = (text, facts, label) => {
  const missing = missingFactsOf(facts);
  assert.deepEqual(missing(text), [], `${label} must state every fact (#6627)`);
  assertEachPatternGoesRed(text, facts, missing);
};

const COST_FACTS = [
  [/`cost` per check/, 'report.json carries a cost per check'],
  [/`\{ "cpuUserMs": n/, 'cpuUserMs'],
  [/"cpuSystemMs": n[,}]/, 'cpuSystemMs'],
  [/"processStarts": n/, 'processStarts'],
  [/`perFile` is present only when/, 'perFile is conditional'],
  [/`\{ "unavailable": "no POSIX shell" \}`/, 'unavailable: no POSIX shell'],
  [/`\{ "unavailable": "killed" \}`/, 'unavailable: killed'],
  [/`\{ "unavailable": "unreadable" \}`/, 'unavailable: unreadable'],
  [/`\{ "unavailable": "spawn failed" \}`/, 'unavailable: spawn failed'],
  [/For a skipped check the `cost` key is absent/, 'a skipped check has no cost key'],
  [/leaves a core of `\/bin\/sh`/, 'a core-dumping signal also leaves a /bin/sh core'],
  [/`cost: null` for a CI-answered check/, 'a CI-answered check has cost null'],
  [/lower bound/, 'the figure is a lower bound'],
  [/only descendants the command waited for/, 'only waited-for descendants count'],
  [/never rewrapped/, 'Windows is never rewrapped'],
  [/those twelve statuses/, 'the re-raise allowlist is twelve statuses'],
  [/reports `exitCode: null`/, 'a measured run reports exitCode null'],
  [/an explicit `exit` with one of them/, 'an explicit numeric exit reads as a signal death'],
  [/compound command whose final child dies by one of those signals/, 'a bash /bin/sh compound command reads as a signal death'],
  [/execs even a lone simple command varies by shell and version/, 'a lone signal-killed command can diverge too'],
  [/sum of its first run and every local retry attempt/, 'the retry-sum rule'],
  [/\/claude-tweaks-test-costs\//, 'the cost-log directory'],
  [/One line per locally run check/, 'one log line per locally run check'],
  [/under 4096 bytes/, 'the line size cap'],
  [/cut at 300 characters/, 'the command cut'],
  [/Retention is 30 days/, 'the 30-day retention'],
  [/filename date, never the mtime/, 'retention reads the filename date'],
  [/skip any line that does not parse or whose `v` is not 1/, 'reader rules: skip unparseable and v other than 1'],
  [/unknown `event` values and unknown fields/, 'reader rules: pass unknown events and fields'],
  [/null cpu fields/, 'a cost-less local check logs null cpu fields'],
  [/top-level `testRuns: \{ declared/, 'testRuns'],
  [/`uncoveredChecks` names the/, 'uncoveredChecks'],
  [/\*\*CPU\*\* column/, 'the CPU column'],
  [/core-seconds/, 'core-seconds in the CPU column'],
];

test('test-cost.md states the report fields, the cost log, retention and both caveats', () => {
  checkFacts(readText(TEST_COST), COST_FACTS, 'test-cost.md');
});

test('twin pins: the documented allowlist, directory and retention are the code constants', () => {
  const text = readText(TEST_COST);
  assert.equal(RERAISE_STATUSES.length, 12);
  assert.ok(text.includes(RERAISE_STATUSES.join(', ')), 'the twelve statuses must be listed as the code has them');
  assert.ok(text.includes(`/${LOG_DIR}/`));
  assert.ok(text.includes(`${RETENTION_DAYS} days`));
});

test('verification.md points at test-cost.md and stays under the rail', () => {
  const text = readText(VERIFICATION);
  const reading = text.slice(text.indexOf('### Reading the result'));
  assert.match(reading, /`test-cost\.md`/);
  assert.ok(Buffer.byteLength(text) <= RAIL_BYTES, `verification.md is ${Buffer.byteLength(text)} B, over ${RAIL_BYTES}`);
  const missing = missingFactsOf([[/`test-cost\.md`/, 'pointer']]);
  assert.deepEqual(missing(reading.replace(/`test-cost\.md`/g, '')), ['pointer']);
});

test('docs/plugin-structure.md: the test row lists test-cost.md and the module entries exist', () => {
  const text = readText(PLUGIN_STRUCTURE);
  const row = lineStartingWith(text, '| test |');
  checkFacts(row, [[/test-cost\.md/, 'the test row lists test-cost.md']], 'the test row');
  checkFacts(lineStartingWith(text, 'plugin/bin/lib/test-cost/'), [
    [/measure\.js/, 'measure.js'],
    [/log\.js/, 'log.js'],
  ], 'the test-cost module entry');
  checkFacts(lineStartingWith(text, 'plugin/bin/lib/verify/'), [
    [/report\.js[^;]*#6627[^;]*cost/, 'the verify module entry names report.js cost'],
  ], 'the verify module entry');
  assert.ok(fs.existsSync(TEST_COST));
});
