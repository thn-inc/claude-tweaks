// tests/test-runs-docs-conformance.test.js — pins #6626's documentation: the `testRuns` key's reference
// (plugin/skills/test/test-runs.md), the pointer from test-cost.md, and the plugin-structure entries.
// Every pinned clause was added in the same change, so each go-red proof mutates the live text in memory.
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { readText } = require('./helpers/read-skill');
const { missingFactsOf, assertEveryMatchGoesRed, lineStartingWith } = require('./helpers/conformance-asserts');

const ROOT = path.join(__dirname, '..');
const TEST_SKILL = path.join(ROOT, 'plugin', 'skills', 'test');
const TEST_RUNS = path.join(TEST_SKILL, 'test-runs.md');
const TEST_COST = path.join(TEST_SKILL, 'test-cost.md');
const PLUGIN_STRUCTURE = path.join(ROOT, 'docs', 'plugin-structure.md');

const checkFacts = (text, facts, label) => {
  const missing = missingFactsOf(facts);
  assert.deepEqual(missing(text), [], `${label} must state every fact (#6626)`);
  assertEveryMatchGoesRed(text, facts, missing);
};

const RUNS_FACTS = [
  [/`testRuns: false`/, 'testRuns: false'],
  [/`commands`/, 'commands'],
  [/`run`/, 'run'],
  [/`via` is the command[^\n]*`\{workers\}`/, 'via with {workers}'],
  [/`picksFiles: true`/, 'picksFiles'],
  [/`from`/, 'from'],
  [/`suite` names the suite/, 'suite'],
  [/`files`/, 'files'],
  [/`workerEnv`/, 'workerEnv'],
  [/`ignore`/, 'ignore'],
  [/`Bash\(ct-test-run:\*\)`/, 'the permission rule'],
  [/longest/, 'the longest run wins'],
  [/plugin\/bin\/lib\/test-runs\/declared\.js/, 'the reader path'],
  [/explicit `suite` wins over the implicit/, "an explicit suite wins over the implicit rule"],
  [/`suite` and `picksFiles` may combine\./, "suite combines with picksFiles"],
  [/test-runs: root must be a non-empty path/, "the invalid-root cause"],
  [/without `\{workers\}` is valid/, "via without {workers} is valid"],
  [/is independent of/, "workerEnv is independent of {workers}"],
];

test('test-runs.md states every key, false, and the permission rule', () => {
  checkFacts(readText(TEST_RUNS), RUNS_FACTS, 'test-runs.md');
});

test('test-cost.md points at test-runs.md', () => {
  checkFacts(readText(TEST_COST), [[/test-runs\.md/, 'pointer to test-runs.md']], 'test-cost.md');
});

test('docs/plugin-structure.md lists test-runs.md and the test-runs module', () => {
  const text = readText(PLUGIN_STRUCTURE);
  assert.match(lineStartingWith(text, '| test |'), /test-runs\.md/);
  const moduleLine = lineStartingWith(text, 'plugin/bin/lib/test-runs/');
  assert.match(moduleLine, /declared\.js/);
  assert.match(moduleLine, /lane\.js/);
  assert.match(moduleLine, /takes no slot/);
});

test("policy-schema.md's verify-suite-slots row says verify.js reads only the key's source (#6860)", () => {
  const row = lineStartingWith(readText(path.join(ROOT, 'plugin', 'skills', '_shared', 'policy-schema.md')), '| `verify-suite-slots`');
  assert.doesNotMatch(row, /verify\.js never reads/);
  assert.match(row, /reads only this key's/);
});
