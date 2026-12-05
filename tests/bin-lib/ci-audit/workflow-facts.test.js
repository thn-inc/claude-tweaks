'use strict';
// tests/bin-lib/ci-audit/workflow-facts.test.js — #5757: the facts /claude-tweaks:ci-health reads
// from a workflow file's text — each job's needs, declared timeout, matrix use and step kinds, and
// whether the workflow declares concurrency — and the unparsed reasons that stand in for a guess.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readWorkflowFacts } = require('../../../plugin/bin/lib/ci-audit/workflow-facts');

const lines = (...l) => `${l.join('\n')}\n`;

const WORKFLOW = lines(
  'name: CI',
  'on: [push]',
  'concurrency:',
  '  group: ci-${{ x }}',
  '  cancel-in-progress: true',
  'jobs:',
  '  build:',
  '    runs-on: x',
  '    steps:',
  '      - name: Checkout',
  '        uses: some/checkout@v4',
  '      - name: Install',
  '        run: npm ci',
  '      - name: Build',
  '        run: |',
  '          npm run build',
  '          echo done # not a comment',
  '  test:',
  '    name: Unit tests',
  '    needs: build',
  '    timeout-minutes: 20',
  '    strategy:',
  '      fail-fast: false',
  '      matrix:',
  '        os: [a, b]',
  '    steps:',
  '      - uses: some/setup@v1 # trailing comment',
  '        with:',
  '          version: 20',
  "      - name: 'Run tests'",
  '        run: npm test',
);

const EXPECTED_JOBS = [
  {
    id: 'build', name: 'build', needs: [], timeoutDeclared: false, matrix: false, uses: null, defaults: false, continueOnError: false, runsOn: 'x',
    steps: [
      { name: 'Checkout', kind: 'action', named: true, value: 'some/checkout@v4', lastLine: 'some/checkout@v4', conditional: false, workdir: false, continueOnError: false, shell: null },
      { name: 'Install', kind: 'command', named: true, value: 'npm ci', lastLine: 'npm ci', conditional: false, workdir: false, continueOnError: false, shell: null },
      { name: 'Build', kind: 'command', named: true, value: 'npm run build', lastLine: 'echo done # not a comment', conditional: false, workdir: false, continueOnError: false, shell: null },
    ],
  },
  {
    id: 'test', name: 'Unit tests', needs: ['build'], timeoutDeclared: true, matrix: true, uses: null, defaults: false, continueOnError: false, runsOn: null,
    steps: [
      { name: 'some/setup@v1', kind: 'action', named: false, value: 'some/setup@v1', lastLine: 'some/setup@v1', conditional: false, workdir: false, continueOnError: false, shell: null },
      { name: 'Run tests', kind: 'command', named: true, value: 'npm test', lastLine: 'npm test', conditional: false, workdir: false, continueOnError: false, shell: null },
    ],
  },
];

test('reads jobs, needs, timeout, matrix, step kinds and workflow concurrency', () => {
  const facts = readWorkflowFacts(WORKFLOW);
  assert.deepEqual(facts, { jobs: EXPECTED_JOBS, concurrencyDeclared: true, defaultsDeclared: false, unparsed: [] });
});

test('CRLF line endings and a leading BOM read identically to LF text', () => {
  const lf = readWorkflowFacts(WORKFLOW);
  assert.deepEqual(readWorkflowFacts(WORKFLOW.replace(/\n/g, '\r\n')), lf);
  assert.deepEqual(readWorkflowFacts(`﻿${WORKFLOW}`), lf);
  assert.deepEqual(readWorkflowFacts(`﻿${WORKFLOW.replace(/\n/g, '\r\n')}`), lf);
});

test('no top-level concurrency reads as not declared', () => {
  const facts = readWorkflowFacts(lines('on: [push]', 'jobs:', '  a:', '    runs-on: x', '    concurrency: g'));
  assert.equal(facts.concurrencyDeclared, false);
  assert.deepEqual(facts.unparsed, []);
  assert.equal(facts.jobs.length, 1);
});

// --- needs forms ---

const needsOf = (needsLines) => {
  const facts = readWorkflowFacts(lines('on: [push]', 'jobs:', '  a:', '    runs-on: x', '  b:', ...needsLines, '    runs-on: x'));
  assert.deepEqual(facts.unparsed, []);
  return facts.jobs.find((j) => j.id === 'b').needs;
};

test('flow-style and block-style needs both read as a list', () => {
  assert.deepEqual(needsOf(['    needs: [a, b]']), ['a', 'b']);
  assert.deepEqual(needsOf(['    needs:', '      - a', '      - b']), ['a', 'b']);
  assert.deepEqual(needsOf(['    needs:', '    - a', '    - b']), ['a', 'b'], 'an indentless sequence');
  assert.deepEqual(needsOf(["    needs: ['a', \"b\"] # both"]), ['a', 'b'], 'quoted flow items and a comment');
});

test('a scalar needs reads as a one-item list', () => {
  assert.deepEqual(needsOf(['    needs: build']), ['build']);
  assert.deepEqual(needsOf(["    needs: 'build'"]), ['build']);
});

test('a needs value the scanner cannot follow is unparsed with no jobs', () => {
  const facts = readWorkflowFacts(lines('on: [push]', 'jobs:', '  b:', '    needs: ${{ x }}', '    runs-on: x'));
  assert.deepEqual(facts, { jobs: [], concurrencyDeclared: false, defaultsDeclared: false, unparsed: ['job b needs not read'] });
});

// --- one guard per unparsed cause: each fixture trips only that guard ---

const BASE = ['on: [push]', 'jobs:', '  a:', '    runs-on: x', '    steps:'];

test('a YAML anchor is one unparsed reason and no jobs', () => {
  const facts = readWorkflowFacts(lines(...BASE, '      - name: s', '        uses: &x some/thing@v1'));
  assert.deepEqual(facts, { jobs: [], concurrencyDeclared: false, defaultsDeclared: false, unparsed: ['anchor or alias in jobs:'] });
});

test('a YAML alias is one unparsed reason and no jobs', () => {
  const facts = readWorkflowFacts(lines(...BASE, '      - name: s', '        uses: *x'));
  assert.deepEqual(facts, { jobs: [], concurrencyDeclared: false, defaultsDeclared: false, unparsed: ['anchor or alias in jobs:'] });
});

test('a tab indent is one unparsed reason and no jobs', () => {
  const facts = readWorkflowFacts(lines(...BASE, '      - name: s', '\t      run: x'));
  assert.deepEqual(facts, { jobs: [], concurrencyDeclared: false, defaultsDeclared: false, unparsed: ['tab indentation in jobs:'] });
});

test('a flow-style jobs map is one unparsed reason and no jobs', () => {
  const facts = readWorkflowFacts(lines('on: [push]', 'jobs: {a: {runs-on: x}}'));
  assert.deepEqual(facts, { jobs: [], concurrencyDeclared: false, defaultsDeclared: false, unparsed: ['jobs: flow-style map not read'] });
});

test('a flow-style job map is one unparsed reason and no jobs', () => {
  const facts = readWorkflowFacts(lines('on: [push]', 'jobs:', '  a:', '    runs-on: x', '  b: {runs-on: x}'));
  assert.deepEqual(facts, { jobs: [], concurrencyDeclared: false, defaultsDeclared: false, unparsed: ['job b flow-style map not read'] });
});

test('a flow-style step is one unparsed reason and no jobs', () => {
  const facts = readWorkflowFacts(lines(...BASE, '      - {name: s, run: x}'));
  assert.deepEqual(facts, { jobs: [], concurrencyDeclared: false, defaultsDeclared: false, unparsed: ['job a steps not read'] });
});

test('a workflow with no jobs key says so', () => {
  assert.deepEqual(readWorkflowFacts(lines('on: [push]')).unparsed, ['no jobs: key']);
  assert.deepEqual(readWorkflowFacts('').unparsed, ['no jobs: key']);
});

test('never throws on a non-string', () => {
  for (const v of [null, undefined, 42, {}]) {
    assert.deepEqual(readWorkflowFacts(v), { jobs: [], concurrencyDeclared: false, defaultsDeclared: false, unparsed: ['workflow file not read'] });
  }
});

// --- steps ---

const stepsOf = (stepLines) => {
  const facts = readWorkflowFacts(lines(...BASE, ...stepLines));
  assert.deepEqual(facts.unparsed, []);
  return facts.jobs[0].steps;
};

const cmd = (name, value, named, lastLine = value) => ({ name, kind: 'command', named, value, lastLine, conditional: false, workdir: false, continueOnError: false, shell: null });
const act = (name, value, named = false) => ({ name, kind: 'action', named, value, lastLine: value, conditional: false, workdir: false, continueOnError: false, shell: null });

test('a step with a name and neither run nor uses is skipped', () => {
  assert.deepEqual(stepsOf(['      - name: Wait', '        if: always()', '      - name: Go', '        run: x']), [
    cmd('Go', 'x', true),
  ]);
});

test('an unnamed step carries a derived name: its one-line uses or run value', () => {
  assert.deepEqual(stepsOf(['      - uses: some/setup@v1', '      - run: npm ci # install', "      - run: 'npm test'"]), [
    act('some/setup@v1', 'some/setup@v1'),
    cmd('npm ci', 'npm ci', false),
    cmd('npm test', 'npm test', false),
  ]);
});

test('an unnamed literal-block step is kept with no name and its first content line as value', () => {
  // The first content line is read even when it starts with `#`, which inside a block is content.
  assert.deepEqual(stepsOf(['      - run: |', '          npm ci', '          npm test', '      - name: Go', '        run: x']), [
    cmd(null, 'npm ci', false, 'npm test'), cmd('Go', 'x', true),
  ]);
  assert.deepEqual(stepsOf(['      - run: |-', '', '          # build', '          make', '      - uses: y']), [
    cmd(null, '# build', false, 'make'), act('y', 'y'),
  ]);
  // The block ends at the next key: a later deeper line (under `with:`) is not its first line.
  assert.deepEqual(stepsOf(['      - shell: bash', '        run: |', '        env:', '          A: 1']), [{ ...cmd(null, null, false), shell: 'bash' }]);
});

test('an unnamed folded block, continued plain value or escaped quoted value has no name and no value', () => {
  assert.deepEqual(stepsOf(['      - run: >', '          npm ci', '          --silent', '      - uses: y']), [cmd(null, null, false), act('y', 'y')]);
  assert.deepEqual(stepsOf(['      - run: npm ci', '          && npm test', '      - uses: y']), [cmd(null, null, false), act('y', 'y')]);
  // A backslash escape in a double-quoted value is not decoded: unknown, never a guessed name, and
  // the step is still listed (not dropped, not unparsed).
  assert.deepEqual(stepsOf(['      - run: "echo a\\tb"', '      - name: Go', '        run: x']), [cmd(null, null, false), cmd('Go', 'x', true)]);
});

test('a job name continued on a deeper line is unparsed', () => {
  const facts = readWorkflowFacts(lines('on: [push]', 'jobs:', '  a:', '    name: Unit', '      tests', '    runs-on: x'));
  assert.deepEqual(facts, { jobs: [], concurrencyDeclared: false, defaultsDeclared: false, unparsed: ['job a name not read'] });
});

test('a step with both run and uses is unparsed', () => {
  const facts = readWorkflowFacts(lines(...BASE, '      - name: s', '        run: x', '        uses: y'));
  assert.deepEqual(facts.unparsed, ['job a steps not read']);
  assert.deepEqual(facts.jobs, []);
});

test('an indentless step list is read', () => {
  assert.deepEqual(stepsOf(['    - name: A', '      run: x', '    - uses: y']), [cmd('A', 'x', true), act('y', 'y')]);
});

test('steps: [] reads as no steps; any other inline steps value is unparsed', () => {
  const ok = readWorkflowFacts(lines('on: [push]', 'jobs:', '  a:', '    runs-on: x', '    steps: []'));
  assert.deepEqual(ok.unparsed, []);
  assert.deepEqual(ok.jobs[0].steps, []);
  const bad = readWorkflowFacts(lines('on: [push]', 'jobs:', '  a:', '    runs-on: x', '    steps: x'));
  assert.deepEqual(bad, { jobs: [], concurrencyDeclared: false, defaultsDeclared: false, unparsed: ['job a steps not read'] });
});

test('each remaining jobs-region reason is pinned by an input where only it decides', () => {
  const reason = (...l) => readWorkflowFacts(lines('on: [push]', ...l)).unparsed;
  assert.deepEqual(reason('jobs: x'), ['jobs: not read']);
  assert.deepEqual(reason('jobs:', '  a: x'), ['job a not read']);
  assert.deepEqual(reason('jobs:', '  a:', '    timeout-minutes:', '    runs-on: x'), ['job a timeout-minutes not read']);
  assert.deepEqual(reason('jobs:', '  a:', '    runs-on: x', '  b:', '    needs:', '    runs-on: x'), ['job b needs not read']);
  // an empty flow list is no needs, not a reason
  const empty = readWorkflowFacts(lines('on: [push]', 'jobs:', '  a:', '    needs: []', '    runs-on: x'));
  assert.deepEqual([empty.unparsed, empty.jobs[0].needs], [[], []]);
});

test('a quoted "jobs" key is the jobs region', () => {
  const facts = readWorkflowFacts(lines('on: [push]', '"jobs":', '  a:', '    runs-on: x'));
  assert.deepEqual(facts.unparsed, []);
  assert.deepEqual(facts.jobs.map((j) => j.id), ['a']);
});

// --- timeout and matrix are job-level only ---

test('a step-level timeout does not set timeoutDeclared', () => {
  const facts = readWorkflowFacts(lines(...BASE, '      - name: s', '        run: x', '        timeout-minutes: 5'));
  assert.deepEqual(facts.unparsed, []);
  assert.equal(facts.jobs[0].timeoutDeclared, false);
});

test('a job-level timeout sets timeoutDeclared', () => {
  const facts = readWorkflowFacts(lines('on: [push]', 'jobs:', '  a:', '    timeout-minutes: 5', '    runs-on: x'));
  assert.equal(facts.jobs[0].timeoutDeclared, true);
});

test('a matrix key inside a step with: block does not set matrix', () => {
  const facts = readWorkflowFacts(lines(...BASE, '      - uses: y', '        with:', '          matrix: z'));
  assert.deepEqual(facts.unparsed, []);
  assert.equal(facts.jobs[0].matrix, false);
});

test('a matrix outside strategy does not set matrix', () => {
  const facts = readWorkflowFacts(lines('on: [push]', 'jobs:', '  a:', '    runs-on: x', '    env:', '      matrix: z'));
  assert.deepEqual(facts.unparsed, []);
  assert.equal(facts.jobs[0].matrix, false);
});

test('a matrix key nested below a strategy child does not set matrix', () => {
  const facts = readWorkflowFacts(lines('on: [push]', 'jobs:', '  a:', '    strategy:', '      fail-fast: false', '      other:', '        matrix: z'));
  assert.deepEqual(facts.unparsed, []);
  assert.equal(facts.jobs[0].matrix, false);
});

test('a strategy value the scanner cannot follow is unparsed', () => {
  const facts = readWorkflowFacts(lines('on: [push]', 'jobs:', '  a:', '    strategy: ${{ fromJSON(x) }}'));
  assert.deepEqual(facts, { jobs: [], concurrencyDeclared: false, defaultsDeclared: false, unparsed: ['job a strategy not read'] });
});

// --- region reasons outside jobs: and concurrency: are not this reader's ---

test('an anchor outside jobs: and concurrency: does not stop the jobs read', () => {
  // readWorkflowShape reports `anchor or alias in name:` here; only SHAPE_REASONS drops it.
  const facts = readWorkflowFacts(lines('name: &n CI', 'on: [push]', 'jobs:', '  a:', '    runs-on: x'));
  assert.deepEqual(facts.unparsed, []);
  assert.equal(facts.jobs.length, 1);
});

test('an unreadable concurrency region is unparsed and not declared', () => {
  const facts = readWorkflowFacts(lines('on: [push]', 'concurrency:', '  group: &g x', 'jobs:', '  a:', '    runs-on: x'));
  assert.equal(facts.concurrencyDeclared, false);
  assert.deepEqual(facts.unparsed, ['anchor or alias in concurrency:']);
  assert.equal(facts.jobs.length, 1);
});

test('AC1.1: a job with uses: gives that value and steps: []', () => {
  const r = readWorkflowFacts('on: pull_request\njobs:\n  validate:\n    name: Validate\n    uses: ./.github/workflows/x.yml\n  plain:\n    runs-on: ubuntu-latest\n    steps:\n      - run: npm test\n');
  assert.deepEqual(r.unparsed, []);
  assert.equal(r.jobs[0].uses, './.github/workflows/x.yml');
  assert.deepEqual(r.jobs[0].steps, []);
  assert.equal(r.jobs[1].uses, null);
  const odd = readWorkflowFacts('on: pull_request\njobs:\n  odd:\n    uses:\n  plain:\n    runs-on: x\n    steps:\n      - run: a\n');
  assert.deepEqual(odd.unparsed, []);
  assert.deepEqual(odd.jobs.map((j) => j.uses), ['', null]);
});

test('AC1.2: a step with if: and working-directory: is conditional and has a workdir', () => {
  const r = readWorkflowFacts('on: pull_request\njobs:\n  t:\n    runs-on: ubuntu-latest\n    steps:\n      - run: npm test\n        if: matrix.part == \'web\'\n        working-directory: sub\n      - run: npm run lint\n');
  assert.deepEqual(r.jobs[0].steps.map((s) => [s.conditional, s.workdir]), [[true, true], [false, false]]);
});

test('a step if: or working-directory: nested under with: sets neither conditional nor workdir', () => {
  const r = readWorkflowFacts('on: pull_request\njobs:\n  t:\n    runs-on: x\n    steps:\n      - uses: a/b@v1\n        with:\n          if: x\n          working-directory: sub\n      - run: npm test\n        with:\n          if: y\n');
  assert.deepEqual(r.unparsed, []);
  assert.deepEqual(r.jobs[0].steps.map((s) => [s.conditional, s.workdir]), [[false, false], [false, false]]);
});

test('a job uses: as a block scalar is the empty value; a double-quoted value and a trailing comment read as the plain value', () => {
  const r = readWorkflowFacts('on: pull_request\njobs:\n  b:\n    uses: >-\n      ./.github/workflows/x.yml\n  q:\n    uses: "./.github/workflows/y.yml"\n  c:\n    uses: ./.github/workflows/z.yml # the callee\n');
  assert.deepEqual(r.unparsed, []);
  assert.deepEqual(r.jobs.map((j) => j.uses), ['', './.github/workflows/y.yml', './.github/workflows/z.yml']);
});

test('continue-on-error on a step or a job, and a step shell:, are read as present whatever their value', () => {
  const r = readWorkflowFacts([
    'on: pull_request', 'jobs:',
    '  t:', '    runs-on: x', '    continue-on-error: ${{ matrix.experimental }}', '    steps:',
    '      - run: npm test', '        continue-on-error: false',
    '      - run: npm test', '        shell: bash {0}',
    "      - run: npm test", "        shell: 'sh'",
    '      - run: npm test', '        with:', '          shell: pwsh', '          continue-on-error: true',
    '  u:', '    runs-on: x', '    steps:', '      - run: a', '',
  ].join('\n'));
  assert.deepEqual(r.unparsed, []);
  assert.deepEqual(r.jobs.map((j) => j.continueOnError), [true, false]);
  assert.deepEqual(r.jobs[0].steps.map((s) => [s.continueOnError, s.shell]), [[true, null], [false, 'bash {0}'], [false, 'sh'], [false, null]]);
});

test('runsOn is a plain scalar on the key\'s own line as written; a quoted, flow, block, map or continued value is null', () => {
  const r = readWorkflowFacts([
    'on: pull_request', 'jobs:',
    '  a:', '    runs-on: ubuntu-latest # hosted',
    '  b:', '    runs-on: ${{ matrix.os }}',
    "  c:", "    runs-on: 'ubuntu-latest'",
    '  d:', '    runs-on: [self-hosted, linux]',
    '  e:', '    runs-on:', '      - self-hosted',
    '  f:', '    runs-on:', '      group: big',
    '  g:', '    runs-on: ubuntu-latest', '      more',
    '  h:', '    steps:', '      - run: a', '        runs-on: ubuntu-latest', '',
  ].join('\n'));
  assert.deepEqual(r.unparsed, []);
  assert.deepEqual(r.jobs.map((j) => j.runsOn), ['ubuntu-latest', '${{ matrix.os }}', null, null, null, null, null, null]);
});

test('a step lastLine is its value\'s last line: a one-line value, a literal block\'s last line that is not blank or #-led, else null', () => {
  const r = readWorkflowFacts([
    'on: pull_request', 'jobs:', '  t:', '    runs-on: x', '    steps:',
    '      - run: npm test',
    '      - run: |', '          npm test', '          node -v',
    '      - run: |', '          npm test', '', '          # trailing comment', '',
    '      - run: >', '          npm test', '          node -v',
    '      - run: npm test', '          && node -v', '',
  ].join('\n'));
  assert.deepEqual(r.unparsed, []);
  assert.deepEqual(r.jobs[0].steps.map((s) => [s.value, s.lastLine]), [
    ['npm test', 'npm test'], ['npm test', 'node -v'], ['npm test', 'npm test'], [null, null], [null, null],
  ]);
});

test('AC1.3: defaults and defaultsDeclared are true only when declared', () => {
  const none = readWorkflowFacts('on: pull_request\njobs:\n  t:\n    runs-on: x\n    steps:\n      - run: a\n');
  assert.equal(none.defaultsDeclared, false);
  assert.equal(none.jobs[0].defaults, false);
  const job = readWorkflowFacts('on: pull_request\njobs:\n  t:\n    runs-on: x\n    defaults:\n      run:\n        working-directory: sub\n    steps:\n      - run: a\n');
  assert.equal(job.defaultsDeclared, false);
  assert.equal(job.jobs[0].defaults, true);
  const top = readWorkflowFacts('on: pull_request\ndefaults:\n  run:\n    shell: bash\njobs:\n  t:\n    runs-on: x\n    steps:\n      - run: a\n');
  assert.equal(top.defaultsDeclared, true);
  assert.equal(top.jobs[0].defaults, false);
});
