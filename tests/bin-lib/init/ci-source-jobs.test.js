'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { execFileSync } = require('child_process');
const { listCiJobs, resolveSource, draftGatingJobs } = require(path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib', 'init', 'ci-source-jobs.js'));

const REPO_ROOT = path.join(__dirname, '..', '..', '..');

const set = (files) => Object.entries(files).map(([name, text]) => ({ workflow: `.github/workflows/${name}`, text }));

// The dispatch repo's ci.yml shape (same text as tests/merge-verification-workflow-shape.test.js).
const DISPATCH_SHAPE = [
  'name: CI',
  'on:', '  pull_request:', '  push:', '    branches: [main]',
  'concurrency:', '  group: ci-${{ github.ref }}', '  cancel-in-progress: true',
  'jobs:',
  '  changes:', '    name: Detect changes', '    runs-on: ubuntu-latest',
  '    outputs:', '      suite: ${{ steps.d.outputs.suite }}',
  '    steps:',
  '      - &step-checkout', '        uses: actions/checkout@v4',
  '      - id: d', '        run: ./detect.sh',
  '        env:', '          DRAFT: ${{ github.event.pull_request.draft }}',
  '  test:', '    name: Test (${{ matrix.package }})', '    needs: changes',
  "    if: ${{ needs.changes.outputs.suite == 'true' }}",
  '    runs-on: ubuntu-latest',
  '    strategy:', '      matrix:', '        package: [packages/core, apps/web]',
  '    services: &test-services', '      postgres:', '        image: postgres:16',
  '    steps:',
  '      - *step-checkout',
  '      - &step-carry', '        name: Carry', '        run: ./carry.sh',
  '      - run: pnpm --filter ${{ matrix.package }} test',
  '  test-shard:', '    name: Shard', '    needs: [changes]',
  "    if: ${{ needs.changes.outputs.suite == 'true' }}",
  '    runs-on: ubuntu-latest',
  '    services: *test-services',
  '    steps:',
  '      - *step-checkout',
  '      - *step-carry',
  '',
].join('\n');

test('AC5.1: a nameless job is named by its key', () => {
  const [row] = listCiJobs(set({ 'ci.yml': 'on: pull_request\njobs:\n  verify:\n    runs-on: x\n    steps:\n      - run: node tests/verify-suite.mjs go\n' }));
  assert.equal(row.state, 'read');
  assert.deepEqual(row.listed.map((j) => [j.name, j.gate, j.templated, j.stepsKnown]), [['verify', 'always', false, true]]);
});

test('AC5.2: a job in a local reusable workflow is named caller / callee and carries both if:', () => {
  const rows = listCiJobs(set({
    '_pr-validate.yml': "on: workflow_call\njobs:\n  detect-changes:\n    runs-on: x\n    steps:\n      - run: ./d.sh\n  validate-onboarding:\n    name: Unit Tests\n    needs: detect-changes\n    if: needs.detect-changes.outputs.app_changed == 'true'\n    runs-on: x\n    steps:\n      - run: npm test\n",
    'pr-validate.yml': "on:\n  pull_request:\n    branches: [main]\njobs:\n  validate:\n    name: Validate\n    if: github.actor != 'bot'\n    uses: ./.github/workflows/_pr-validate.yml\n",
  }));
  const caller = rows.find((r) => r.basename === 'pr-validate.yml');
  assert.deepEqual(caller.unopened, []);
  assert.deepEqual(caller.listed.map((j) => j.name), ['Validate / detect-changes', 'Validate / Unit Tests']);
  const unit = caller.listed[1];
  assert.deepEqual(unit.ifs, ["github.actor != 'bot'", "needs.detect-changes.outputs.app_changed == 'true'"]);
  assert.deepEqual([unit.gate, unit.gatedBy, unit.draftBehind], ['needs-output', ['detect-changes'], false]);
  assert.deepEqual(rows.find((r) => r.basename === '_pr-validate.yml').listed, []);
});

test('AC5.3: a remote uses: marks the workflow as having jobs not opened', () => {
  const [row] = listCiJobs(set({ 'ci.yml': 'on: pull_request\njobs:\n  a:\n    uses: org/repo/.github/workflows/x.yml@v1\n  b:\n    runs-on: x\n    steps:\n      - run: a\n' }));
  assert.deepEqual(row.unopened, [{ file: 'org/repo/.github/workflows/x.yml@v1', reason: 'remote reusable workflow not opened' }]);
  assert.deepEqual(row.listed.map((j) => j.name), ['b']);
});

test('AC5.4: an expression name and a matrix job named Tests are both templated', () => {
  const [row] = listCiJobs(set({ 'ci.yml': 'on: pull_request\njobs:\n  t:\n    name: Test (${{ matrix.package }})\n    strategy:\n      matrix:\n        package: [a, b]\n    runs-on: x\n    steps:\n      - run: a\n  m:\n    name: Tests\n    strategy:\n      matrix:\n        os: [ubuntu]\n    runs-on: x\n    steps:\n      - run: a\n' }));
  assert.deepEqual(row.listed.map((j) => [j.templated, j.template]), [[true, 'Test (${{ matrix.package }})'], [true, 'Tests (${{ matrix }})']]);
});

test('AC6.1, AC6.2, AC6.3: resolveSource matches a template, a matrix job, and nothing for a misspelt name', () => {
  const rows = listCiJobs(set({ 'ci.yml': DISPATCH_SHAPE, 'm.yml': 'name: Matrix\non: pull_request\njobs:\n  m:\n    name: Tests\n    strategy:\n      matrix:\n        os: [ubuntu]\n    runs-on: x\n    steps:\n      - run: a\n' }));
  assert.deepEqual(resolveSource({ workflow: 'ci.yml', job: 'Test (packages/core)' }, rows).jobs.map((j) => j.name), ['Test (${{ matrix.package }})']);
  assert.deepEqual(resolveSource({ workflow: 'm.yml', job: 'Tests (ubuntu)' }, rows).jobs.map((j) => j.name), ['Tests']);
  assert.deepEqual(resolveSource({ workflow: 'ci.yml', job: 'Tset (packages/core)' }, rows).jobs, []);
  // Review Focus 2: by repo path and by workflow name:
  assert.equal(resolveSource({ workflow: '.github/workflows/m.yml', job: 'Tests (ubuntu)' }, rows).jobs.length, 1);
  assert.equal(resolveSource({ workflow: 'Matrix', job: 'Tests (ubuntu)' }, rows).jobs.length, 1);
  assert.deepEqual(resolveSource({ workflow: 'absent.yml', job: 'x' }, rows), { workflows: [], jobs: [] });
});

test('AC6.4: matchesJobTemplate has one definition under plugin/', () => {
  const hits = execFileSync('git', ['grep', '-n', '-E', 'function matchesJobTemplate\\(', '--', 'plugin'], { cwd: REPO_ROOT, encoding: 'utf8', windowsHide: true }).trim().split('\n');
  assert.deepEqual(hits.map((h) => h.split(':')[0]), ['plugin/bin/lib/verify/ci-source.js']);
});

test('gates: the dispatch shape gives needs-output behind a draft-reading job, with alias-step jobs marked', () => {
  const [row] = listCiJobs(set({ 'ci.yml': DISPATCH_SHAPE }));
  const byName = Object.fromEntries(row.listed.map((j) => [j.name, j]));
  assert.deepEqual([byName['Detect changes'].gate, byName['Detect changes'].stepsKnown], ['always', true]);
  const t = byName['Test (${{ matrix.package }})'];
  assert.deepEqual([t.gate, t.gatedBy, t.draftBehind, t.stepsKnown], ['needs-output', ['changes'], true, false]);
  assert.deepEqual(draftGatingJobs(t), ['changes']);
  assert.deepEqual(row.partialStepJobs, ['test', 'test-shard']);
});

test('gate order: a draft skip wins over needs-output, other over always; defaults flow from job and file', () => {
  const [row] = listCiJobs(set({ 'ci.yml': "on: pull_request\ndefaults:\n  run:\n    shell: bash\njobs:\n  d:\n    if: github.event.pull_request.draft == false && needs.c.outputs.x == 'true'\n    runs-on: x\n    steps:\n      - run: a\n  o:\n    if: github.event_name != 'push'\n    runs-on: x\n    steps:\n      - run: a\n" }));
  assert.deepEqual(row.listed.map((j) => [j.name, j.gate, j.defaults]), [['d', 'draft', true], ['o', 'other', true]]);
});

test('unread and non-PR workflows list nothing: an unreadable entry, a fatal alias, a push-only workflow, a missing callee', () => {
  const rows = listCiJobs([
    { workflow: '.github/workflows/gone.yml', unreadable: 'dangling symlink — not read' },
    { workflow: '.github/workflows/fatal.yml', text: 'on: pull_request\njobs:\n  a:\n    if: *c\n    runs-on: x\n' },
    { workflow: '.github/workflows/push.yml', text: 'on: push\njobs:\n  a:\n    runs-on: x\n    steps:\n      - run: a\n' },
    { workflow: '.github/workflows/call.yml', text: 'on: pull_request\njobs:\n  a:\n    uses: ./.github/workflows/missing.yml\n' },
  ]);
  assert.deepEqual(rows.map((r) => [r.basename, r.state, r.listed.length]), [['gone.yml', 'unread', 0], ['fatal.yml', 'unread', 0], ['push.yml', 'read', 0], ['call.yml', 'read', 0]]);
  assert.equal(rows[0].reason, 'dangling symlink — not read');
  assert.equal(rows[1].reason, 'anchor or alias in jobs:');
  assert.deepEqual(rows[3].unopened, [{ file: './.github/workflows/missing.yml', reason: 'reusable workflow file not found' }]);
});
