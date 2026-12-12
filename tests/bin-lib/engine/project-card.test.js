'use strict';

const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const { parseProjectCard, validateProjectCard } = require('../../../plugin/bin/lib/engine/shapes.js');
const { resolveBlastRadiusConfig } = require('../../../plugin/bin/lib/blast-radius-cli.js');
const { isSensitivePath } = require('../../../plugin/bin/lib/issues/blast-radius.js');

const ROOT = path.join(__dirname, '..', '..', '..');
const { readText } = require(path.join(ROOT, 'tests', 'helpers', 'read-skill'));
const { scratchDir, removeScratchDir } = require(path.join(ROOT, 'tests', 'helpers', 'tmp-dir'));
const CARD = path.join(ROOT, '.claude-tweaks', 'project-card.yml');
const POLICY = path.join(ROOT, '.claude-tweaks', 'policy.yml');
const WORKFLOW = path.join(ROOT, '.github', 'workflows', 'test.yml');

const GUARDED = [
  '.github/**',
  '.claude-tweaks/policy.yml',
  '.claude-tweaks/project-card.yml',
  'CLAUDE.md',
  '.claude/**',
  'plugin/bin/engine.js',
  'plugin/bin/lib/engine/**',
  'plugin/engine/**',
  'docs/workers/**',
  'tests/loopback-suites.txt',
  'tests/sandbox-refused-suites.txt',
  'tests/bin-lib/engine/scored-stamp.test.js',
  'tools/engine-replay-score/stamp.js',
  'plugin/skills/**',
  'plugin/agents/**',
];

let card;
let out;

// One message per glob that sits on one list and not the other; empty when they agree.
function listsAgree(guarded, sensitive) {
  const msgs = [];
  for (const g of guarded) if (!sensitive.includes(g)) msgs.push(`${g} is guarded but not in merge-sensitive-paths`);
  for (const g of sensitive) if (!guarded.includes(g)) msgs.push(`${g} is in merge-sensitive-paths but not guarded`);
  return msgs;
}

function readSensitive() {
  const tmpHome = scratchDir('ct-card-home-');
  try {
    return resolveBlastRadiusConfig({
      git: () => ROOT + '\n',
      readFile: (p) => (p.endsWith(path.join('.claude-tweaks', 'policy.yml')) ? readText(POLICY) : null),
      runDir: null,
      env: { HOME: tmpHome },
      homeDir: tmpHome,
    });
  } finally {
    removeScratchDir(tmpHome);
  }
}

before(() => {
  card = parseProjectCard(readText(CARD));
  out = readSensitive();
});

test('AC1.1: the card validates against the project-card shape', () => {
  assert.deepEqual(validateProjectCard(card), { ok: true, errors: [] });
});

test('the card says engine: on, with merge grants counted from the day the loop was switched on', () => {
  assert.equal(card.engine, 'on');
  assert.equal(card['merge-grants-from'], '2026-12-05');
});

test("the card names this repository's test command and CI job", () => {
  assert.deepEqual(card.tests, { affected: 'npm test -- --exclude-from tests/loopback-suites.txt --exclude-from tests/sandbox-refused-suites.txt', baseline: 'npm test -- --full --exclude-from tests/loopback-suites.txt --exclude-from tests/sandbox-refused-suites.txt', full: 'ci' });
  assert.deepEqual(card.ci, { workflow: 'test.yml', job: 'test', 'starts-on': 'pull-request' });
  const wf = readText(WORKFLOW);
  const jobsAt = wf.indexOf('\njobs:');
  assert.notEqual(jobsAt, -1, 'test.yml has a top-level jobs: block');
  const jobs = wf.slice(jobsAt);
  assert.match(jobs, /^  test:\s*$/m);
  const on = wf.slice(0, jobsAt);
  assert.match(on, /^on:/m, 'test.yml has an on: block before jobs:');
  assert.match(on, /^\s+pull_request:/m);
  assert.deepEqual(card.screens, []);
});

test('the guarded list is the nine engine globs, the two lists the Test step leaves suites out by, the stamp test, the stamp module and the shipped agent instructions', () => {
  assert.deepEqual(card.guarded, GUARDED);
});

test('AC2.1: every guarded path is in merge-sensitive-paths, and the settings file and the card are on both lists', () => {
  assert.deepEqual(listsAgree(card.guarded, out.mergeSensitivePaths), []);
  for (const g of ['.claude-tweaks/policy.yml', '.claude-tweaks/project-card.yml']) {
    assert.ok(card.guarded.includes(g), g);
    assert.ok(out.mergeSensitivePaths.includes(g), g);
  }
});

test('AC2.1 control: a list missing one glob does not agree', () => {
  const missing = listsAgree(card.guarded, out.mergeSensitivePaths.slice(1));
  assert.equal(missing.length, 1);
  assert.match(missing[0], /\.github\/\*\*/);
  const extra = listsAgree(card.guarded, [...out.mergeSensitivePaths, 'docs/**']);
  assert.equal(extra.length, 1);
  assert.match(extra[0], /docs\/\*\*/);
});

test("v6's matcher reads the card's globs", () => {
  const yes = [
    '.github/workflows/test.yml', '.claude-tweaks/policy.yml', '.claude-tweaks/project-card.yml', 'CLAUDE.md',
    '.claude/settings.json', 'plugin/bin/engine.js', 'plugin/bin/lib/engine/shapes.js', 'plugin/engine/process.json',
    'plugin/engine/examples/weights.json', 'docs/workers/hooks.md', 'plugin/skills/flow/SKILL.md',
    'plugin/skills/_shared/github-pr-scan.md', 'plugin/agents/qa-agent.md',
  ];
  const no = ['plugin/bin/lib/flow/pr-body.js', 'docs/hooks.md', 'plugin/bin/lib/engine.js', 'plugin/bin/engine.json', 'docs/CLAUDE.md', '.claude-tweaks/verify-scope.json'];
  for (const p of yes) assert.equal(isSensitivePath(p, out.mergeSensitivePaths), true, p);
  for (const p of no) assert.equal(isSensitivePath(p, out.mergeSensitivePaths), false, p);
});

test('a worker\'s change to the sandbox-refused list stops at Merge as a guarded file', () => {
  const { noGuarded, guardedGlobs } = require('../../../plugin/bin/lib/engine/facts.js');
  const verdict = noGuarded({ files: [{ path: 'tests/sandbox-refused-suites.txt' }], guarded: guardedGlobs(card) });
  assert.equal(verdict.ok, false);
  assert.match(verdict.detail, /tests\/sandbox-refused-suites\.txt/);
});
