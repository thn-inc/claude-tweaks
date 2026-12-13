'use strict';

const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');

const { parseProjectCard, validateProjectCard } = require('../../../plugin/bin/lib/engine/shapes.js');
const { resolveBlastRadiusConfig } = require('../../../plugin/bin/lib/blast-radius-cli.js');
const { isSensitivePath } = require('../../../plugin/bin/lib/issues/blast-radius.js');
const { matchesAny } = require('../../../plugin/bin/lib/engine/paths.js');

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
  'tests/bin-lib/engine/project-card.test.js',
  'tools/engine-replay-score/stamp.js',
  'plugin/skills/**',
  'plugin/agents/**',
];

// The concrete paths factory v7 slice 4 (#6997) guards; this list came with #7011. Whichever of this part and a
// built-beside part merges second adds that part's path here; a path outside every glob of the two lists is added to
// both lists and to GUARDED in the same change, so this test fails until both lists hold it.
const ORDER_GUARDED = [
  '.claude-tweaks/policy.yml',
  '.claude-tweaks/project-card.yml',
  'tests/sandbox-refused-suites.txt',   // the refused-suites file
  'tests/loopback-suites.txt',
  'tests/bin-lib/engine/project-card.test.js', // this test: it keeps the two lists equal
  'plugin/engine/scored.json',          // One stamp for each route: the stamps
  'plugin/engine/bar.json',             // One stamp for each route: the bar
  'plugin/engine/baseline-medium.json', // Session lane baseline for a medium item
  'plugin/engine/limits.json',          // Limits table and the Needs line
];

let card;
let out;

// One message per path that the engine's matcher (the card) or merge-sensitive-paths' matcher misses.
function offLists(paths, guarded, sensitive) {
  const msgs = [];
  for (const p of paths) {
    const onCard = matchesAny(p, guarded);
    const onPolicy = isSensitivePath(p, sensitive);
    if (!onCard && !onPolicy) msgs.push(`${p} is on neither list: not matched by the card's guarded list nor by merge-sensitive-paths`);
    else if (!onCard) msgs.push(`${p} is not matched by the card's guarded list`);
    else if (!onPolicy) msgs.push(`${p} is not matched by merge-sensitive-paths`);
  }
  return msgs;
}

// Every file under a repo directory, in git's / form relative to the repo root.
function filesUnder(rel) {
  const found = [];
  for (const e of fs.readdirSync(path.join(ROOT, rel), { withFileTypes: true })) {
    const r = `${rel}/${e.name}`;
    if (e.isDirectory()) found.push(...filesUnder(r));
    else found.push(r);
  }
  return found;
}

// One message per glob that sits on one list and not the other; empty when they agree.
function listsAgree(guarded, sensitive) {
  const msgs = [];
  for (const g of guarded) if (!sensitive.includes(g)) msgs.push(`${g} is guarded but not in merge-sensitive-paths`);
  for (const g of sensitive) if (!guarded.includes(g)) msgs.push(`${g} is in merge-sensitive-paths but not guarded`);
  return msgs;
}

function readSensitive(policyText = readText(POLICY)) {
  const tmpHome = scratchDir('ct-card-home-');
  try {
    return resolveBlastRadiusConfig({
      git: () => ROOT + '\n',
      readFile: (p) => (p.endsWith(path.join('.claude-tweaks', 'policy.yml')) ? policyText : null),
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

test("the guarded list pins the card's globs, among them the stamp test and the test that keeps the two lists equal", () => {
  assert.deepEqual(card.guarded, GUARDED);
});

test('AC2.1: every guarded path is in merge-sensitive-paths, and the settings file and the card are on both lists: the order\'s "the two lists differ" test', () => {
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

test('every path this order guards is on both lists', () => {
  assert.deepEqual(offLists(ORDER_GUARDED, card.guarded, out.mergeSensitivePaths), []);
});

test('every path this order guards is on both lists: every file under plugin/engine/ on disk', () => {
  const files = filesUnder('plugin/engine');
  assert.ok(files.length > 0);
  assert.deepEqual(offLists(files, card.guarded, out.mergeSensitivePaths), []);
});

test('every path this order guards is on both lists: control, a path under no glob is on neither', () => {
  const msgs = offLists(['docs/hooks.md'], card.guarded, out.mergeSensitivePaths);
  assert.equal(msgs.length, 1);
  assert.match(msgs[0], /on neither list/);
  assert.match(msgs[0], /guarded list/);
  assert.match(msgs[0], /merge-sensitive-paths/);
});

test('every path this order guards is on both lists: dropping plugin/engine/** from merge-sensitive-paths goes red', () => {
  const copy = readSensitive(readText(POLICY).replace('plugin/engine/**, ', ''));
  const msgs = offLists(ORDER_GUARDED, card.guarded, copy.mergeSensitivePaths);
  for (const p of ['scored', 'bar', 'baseline-medium']) {
    assert.ok(msgs.includes(`plugin/engine/${p}.json is not matched by merge-sensitive-paths`), p);
  }
  assert.ok(listsAgree(card.guarded, copy.mergeSensitivePaths).includes('plugin/engine/** is guarded but not in merge-sensitive-paths'));
});

test('every path this order guards is on both lists: narrowing plugin/engine/** on both lists fails the walk', () => {
  const copy = readSensitive(readText(POLICY).replace('plugin/engine/**', 'plugin/engine/briefs/**'));
  const narrow = card.guarded.map((g) => (g === 'plugin/engine/**' ? 'plugin/engine/briefs/**' : g));
  const msgs = offLists(filesUnder('plugin/engine'), narrow, copy.mergeSensitivePaths);
  // process.json is the engine's process data and sits outside briefs/, so the narrowed globs must miss it.
  assert.ok(msgs.some((m) => m.startsWith('plugin/engine/process.json is on neither list')), msgs.join('\n'));
});

test('this test file is on both lists', () => {
  assert.equal(matchesAny('tests/bin-lib/engine/project-card.test.js', card.guarded), true);
  assert.equal(isSensitivePath('tests/bin-lib/engine/project-card.test.js', out.mergeSensitivePaths), true);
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
