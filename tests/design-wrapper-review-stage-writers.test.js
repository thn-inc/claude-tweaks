// tests/design-wrapper-review-stage-writers.test.js — pins #4004: design-wrapper review mode
// stages and logs through the sanctioned CLIs, not direct run-dir writes.
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { readText } = require('./helpers/read-skill');

const MODES = path.join(__dirname, '..', 'plugin', 'skills', 'design-wrapper', 'modes');
const review = readText(path.join(MODES, 'review.md'));
const seed = readText(path.join(MODES, 'review-seed-capture.md'));

function slice(text, start, end) {
  const s = text.indexOf(start);
  assert.notEqual(s, -1, `missing "${start}"`);
  const e = text.indexOf(end, s);
  return text.slice(s, e === -1 ? text.length : e);
}

const step55 = slice(review, '### Step 5.5', '## Output to caller');
const step38a = slice(review, '**(a) Lever.**', '**(b) Design-surface gate');

test('AC1: Step 5.5 names stage-item.js and log-decision.js, no direct run-dir write', () => {
  assert.match(step55, /bin\/stage-item\.js/);
  assert.match(step55, /bin\/log-decision\.js/);
  assert.doesNotMatch(step55, /write one file to `\{run-dir\}\/staged\/`/);
  assert.doesNotMatch(step55, /Log one line per file written to `decisions\.md`/);
});

test('AC2: --allocate only on the no-match branch, never nudge or dedupe match', () => {
  assert.match(step55, /--id design-decision-nudge`\s+and \*\*never\*\* `--allocate`/);
  assert.match(step55, /On a match, stage with that file's id and \*\*no\*\* `--allocate`/);
  assert.match(step55, /--id design-decision-1 --allocate/);
  assert.equal(step55.split('--id design-decision-1 --allocate').length - 1, 1);
});

test('each log-decision.js command passes --reversibility and its text has no Reversibility clause', () => {
  const cases = [
    [step55, '--reversibility "high (staged only)"'],
    [step38a, '--reversibility "n/a (a policy read)"'],
    [seed, '--reversibility high'],
  ];
  for (const [text, flag] of cases) {
    const cmd = /node "\$\{CLAUDE_PLUGIN_ROOT\}\/bin\/log-decision\.js"[^`]*`/.exec(text);
    assert.ok(cmd, 'log-decision command present');
    assert.ok(cmd[0].includes(flag), `missing ${flag}`);
    assert.ok(cmd[0].includes('--text-file'));
  }
  assert.doesNotMatch(step55, /\{filename\}\. Remedy[^`]*Reversibility:/);
  assert.doesNotMatch(step38a, /\(source: \{source\}\)\. Reversibility:/);
  assert.doesNotMatch(seed, /Reversibility:\s/);
});

test('AC3: Step 3.8(a) and seed capture log through log-decision.js', () => {
  assert.match(step38a, /bin\/log-decision\.js/);
  assert.match(seed, /bin\/log-decision\.js/);
});
