// tests/design-decisions-docs-conformance.test.js — #6749: the journeys and the getting-started
// Craft layer paragraph describe the scoped decisions layer, the silence rule, the routed remedy
// and "no record needed". Reading the live docs is the declared carve-out here
// (skill-prose-conformance-tests, [IL-80]): these files restate behaviour owned by
// plugin/skills/design-wrapper/decisions-layer.md and plugin/bin/design-decisions.js.
// Each assert* helper is the single assertion both the live-file test and its go-red control call.
'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { readText } = require('./helpers/read-skill');

const ROOT = path.resolve(__dirname, '..');
const read = (...p) => readText(path.join(ROOT, ...p));

const CRITIQUE = read('docs', 'journeys', 'route-design-critique-findings.md');
const RESIDUE = read('docs', 'journeys', 'review-what-an-unattended-console-left-open-3370.md');
const GETTING_STARTED = read('docs', 'getting-started.md');

function doctor(text, from, to) {
  const out = text.replace(from, to);
  assert.notEqual(out, text, `doctor: ${JSON.stringify(from)} matched nothing`);
  return out;
}

const CRITIQUE_FACTS = [
  ['the scoped-dir key', /`design-decisions-dir`/],
  ['the silence rule', /binds more than one surface/],
  ['the routed remedy', /record it in \{file\} — \{route\}/],
  ['the no-record-needed settlement', /no-record-needed/],
];

function assertCritiqueJourney(text) {
  const missing = CRITIQUE_FACTS.filter(([, re]) => !re.test(text)).map(([label]) => label);
  assert.deepEqual(missing, [], 'the critique-findings journey lost a #6749 fact');
  const fm = /^---\n([\s\S]*?)\n---/.exec(text);
  assert.ok(fm, 'the critique-findings journey has no frontmatter');
  for (const f of ['plugin/skills/design-wrapper/decisions-layer.md', 'plugin/bin/design-decisions.js']) {
    assert.ok(fm[1].includes(`  - ${f}`), `the critique-findings journey's files: omits ${f}`);
  }
}

test('#6749: the critique-findings journey describes the scoped layer, the silence rule, the routed remedy and no-record-needed', () => {
  assertCritiqueJourney(CRITIQUE);
});

test('control: a journey missing a fact or a files: entry fails assertCritiqueJourney', () => {
  const noSilence = doctor(CRITIQUE, /binds more than one surface/g, 'binds a surface');
  assert.throws(() => assertCritiqueJourney(noSilence), { message: /lost a #6749 fact/ });
  const noFile = doctor(CRITIQUE, '  - plugin/bin/design-decisions.js\n', '');
  assert.throws(() => assertCritiqueJourney(noFile), { message: /files: omits plugin\/bin\/design-decisions\.js/ });
});

function stepOneShouldUnderstand(text) {
  const line = text.split('\n').find((l) => l.startsWith('- **Should understand:** Only `pending`'));
  assert.ok(line, 'the residue journey has no step 1 Should understand pending list');
  return line;
}

function assertResidueJourney(text) {
  const line = stepOneShouldUnderstand(text);
  assert.match(line, /`design-decision-human-remedy`/, 'step 1 omits design-decision-human-remedy');
  assert.match(line, /`dismissed`.*`no-record-needed`/s, 'step 1 omits the dismissed / no-record-needed settlement');
  assert.ok(!line.includes('a shadow-dup copy'), 'step 1 lists a shadow-dup copy among the pending items');
}

test('#6749: the residue journey lists a design-decision item and its dismissal', () => {
  assertResidueJourney(RESIDUE);
});

test('control: dropping the design-decision item fails assertResidueJourney', () => {
  const mutated = doctor(RESIDUE, /`design-decision-human-remedy`/g, '`x`');
  assert.throws(() => assertResidueJourney(mutated), { message: /omits design-decision-human-remedy/ });
  const noDismissal = doctor(RESIDUE, /`dismissed` with reason `no-record-needed`/, 'settled');
  assert.throws(() => assertResidueJourney(noDismissal), { message: /omits the dismissed \/ no-record-needed settlement/ });
});

function assertGettingStarted(text) {
  const para = text.split('\n').find((l) => l.startsWith('**Craft layer:**'));
  assert.ok(para, 'getting-started has no Craft layer paragraph');
  assert.match(para, /`design-decisions-dir`/, 'the Craft layer paragraph omits design-decisions-dir');
  assert.match(para, /`covers:`/, 'the Craft layer paragraph omits covers:');
}

test('#6749: getting-started names scoped decision files in the decisions class', () => {
  assertGettingStarted(GETTING_STARTED);
});

test('control: the old two-file decisions class fails assertGettingStarted', () => {
  const mutated = doctor(GETTING_STARTED, /`design-decisions-dir`/g, '`x`');
  assert.throws(() => assertGettingStarted(mutated), { message: /omits design-decisions-dir/ });
});

test('#6749: verify-scope lists this suite among the journey readers', () => {
  const scope = JSON.parse(fs.readFileSync(path.join(ROOT, '.claude-tweaks', 'verify-scope.json'), 'utf8'));
  assert.ok(
    scope.checks.tests.journeys.includes('tests/design-decisions-docs-conformance.test.js'),
    'checks.tests.journeys omits tests/design-decisions-docs-conformance.test.js',
  );
});
