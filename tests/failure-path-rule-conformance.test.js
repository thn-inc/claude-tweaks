'use strict';
const { test } = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const { readText } = require('./helpers/read-skill');

const ROOT = path.join(__dirname, '..');
const read = (p) => readText(path.join(ROOT, p));

function assertRule(text) {
  assert.match(text, /Every agent dispatch and CLI call in step prose states its failure path/);
  assert.match(text, /next move on failure and the log line it writes/);
  for (const kind of ['retry once', 'fall back to a named rung', 'surface and stop']) {
    assert.ok(text.includes(kind), `missing next-move kind: ${kind}`);
  }
}

function assertCheck(text) {
  assert.match(text, /\*\*Failure-path table check:\*\*/);
  assert.match(text, /adds or changes a step that dispatches an agent or runs a CLI/);
  assert.match(text, /call → failure mode → next move → log line/);
  assert.match(text, /before its prose is written/);
}

const RULE = 'docs/skill-authoring.md';
const CHECK = 'plugin/skills/build/plan-authoring-checks.md';

test('AC1: skill-authoring carries the failure-path rule and three next-move kinds', () => {
  assertRule(read(RULE));
});

test('AC2: plan-authoring-checks carries the failure-path table check and trigger', () => {
  assertCheck(read(CHECK));
});

test('AC3: go-red controls — each assertion fails without its text', () => {
  const rule = read(RULE).replace('surface and stop', 'x');
  assert.throws(() => assertRule(rule));
  const rule2 = read(RULE).replace('Every agent dispatch and CLI call in step prose states its failure path', 'x');
  assert.throws(() => assertRule(rule2));
  const check = read(CHECK).replace('adds or changes a step that dispatches an agent or runs a CLI', 'x');
  assert.throws(() => assertCheck(check));
  const check2 = read(CHECK).replace('call → failure mode → next move → log line', 'x');
  assert.throws(() => assertCheck(check2));
});
