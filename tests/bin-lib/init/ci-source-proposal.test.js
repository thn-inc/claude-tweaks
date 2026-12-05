'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const LIB = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib', 'init');
const { listCiJobs } = require(path.join(LIB, 'ci-source-jobs.js'));
const { proposeCiSources } = require(path.join(LIB, 'ci-source-proposal.js'));

const rowsOf = (files) => listCiJobs(Object.entries(files).map(([name, text]) => ({ workflow: `.github/workflows/${name}`, text })));
const P = (over) => proposeCiSources({ tests: null, toolScoped: false, ci: null, localRuns: null, ciSkipped: null, rows: [], rootScripts: {}, ...over });

// The dispatch repo's ci.yml shape (same text as ci-source-jobs.test.js).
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

const ALWAYS = 'on: pull_request\njobs:\n  verify:\n    runs-on: x\n    steps:\n      - uses: actions/checkout@v4\n      - run: node tests/verify-suite.mjs go\n      - run:   node tests/verify-suite.mjs zsh  \n';

test('AC11.1: a nameless always-run job running two suite commands verbatim proposes both, offers localRuns, no ciSkipped', () => {
  const r = P({ tests: { go: 'node tests/verify-suite.mjs go', zsh: 'node tests/verify-suite.mjs zsh' }, rows: rowsOf({ 'ci.yml': ALWAYS }) });
  assert.deepEqual(r.proposed, [
    { suite: 'go', workflow: 'ci.yml', job: 'verify', warnings: [] },
    { suite: 'zsh', workflow: 'ci.yml', job: 'verify', warnings: [] },
  ]);
  assert.deepEqual([r.notProposed, r.localRuns, r.ciSkipped, r.unreadable], [[], true, [], []]);
});

const CALLEE = (step) => `on: workflow_call\njobs:\n  detect-changes:\n    runs-on: x\n    steps:\n      - run: ./d.sh\n  validate-onboarding:\n    name: Unit Tests\n    needs: detect-changes\n    if: needs.detect-changes.outputs.app_changed == 'true'\n    runs-on: x\n${step}`;
const CALLER = 'on:\n  pull_request:\n    branches: [main]\njobs:\n  validate:\n    name: Validate\n    uses: ./.github/workflows/_pr-validate.yml\n';
const SCRIPTS = { test: 'node --test tests/' };

test('AC12.1: npm test in a callee job behind a job output proposes caller / callee and offers ciSkipped', () => {
  const rows = rowsOf({ '_pr-validate.yml': CALLEE('    steps:\n      - run: npm test\n'), 'pr-validate.yml': CALLER });
  const r = P({ tests: 'node --test tests/', rows, rootScripts: SCRIPTS });
  assert.deepEqual(r.proposed, [{ suite: 'tests', workflow: 'pr-validate.yml', job: 'Validate / Unit Tests', warnings: ['runs only for PRs into the filtered branches'] }]);
  assert.deepEqual([r.ciSkipped, r.localRuns], [['tests'], true]);
});

for (const [label, step] of Object.entries({
  'working-directory: sub': '    steps:\n      - run: npm test\n        working-directory: sub\n',
  'a step-level if:': '    steps:\n      - run: npm test\n        if: always()\n',
  'a job defaults:': '    defaults:\n      run:\n        working-directory: sub\n    steps:\n      - run: npm test\n',
})) {
  test(`AC12.2: the same step with ${label} is not judged, with that job as its candidate`, () => {
    const rows = rowsOf({ '_pr-validate.yml': CALLEE(step), 'pr-validate.yml': CALLER });
    const r = P({ tests: 'node --test tests/', rows, rootScripts: SCRIPTS });
    assert.deepEqual(r.proposed, []);
    assert.deepEqual(r.notProposed, [{ suite: 'tests', reason: 'a step runs it under a step-level if:, a working-directory or defaults: — not judged', candidates: ['Validate / Unit Tests'] }]);
  });
}

const ONE = (on, jobHead) => `${on}jobs:\n  t:\n${jobHead}    runs-on: x\n    steps:\n      - run: npm run check\n`;
const REASONS = [
  ['AC13.1', 'two jobs running the command', 'on: pull_request\njobs:\n  a:\n    runs-on: x\n    steps:\n      - run: npm run check\n  b:\n    runs-on: x\n    steps:\n      - run: npm run check\n', 'more than one job runs it', ['a', 'b']],
  ['AC13.2', 'a matrix job', ONE('on: pull_request\n', '    name: Tests\n    strategy:\n      matrix:\n        os: [ubuntu]\n'), "the job's name depends on a matrix or an expression — declare it by hand as Tests (${{ matrix }})", ['Tests']],
  ['AC13.3', 'a paths filter on the PR trigger', ONE('on:\n  pull_request:\n    paths: [src/**]\n', ''), 'the workflow has a paths filter, so some PRs get no run and each verify would wait out waitSeconds', ['t']],
  ['AC13.4', 'types: [opened]', ONE('on:\n  pull_request:\n    types: [opened]\n', ''), 'the workflow does not run on a push to the PR', ['t']],
  ['AC13.5', 'a job-level draft skip', ONE('on: pull_request\n', '    if: github.event.pull_request.draft == false\n'), 'the job skips draft PRs', ['t']],
  ['AC13.6', 'a gating job that reads the draft flag', "on: pull_request\njobs:\n  changes:\n    runs-on: x\n    steps:\n      - run: ./d.sh\n        env:\n          D: ${{ github.event.pull_request.draft }}\n  t:\n    needs: changes\n    if: needs.changes.outputs.suite == 'true'\n    runs-on: x\n    steps:\n      - run: npm run check\n", "job changes reads the PR's draft flag and decides whether this job runs", ['t']],
];
for (const [id, label, text, reason, candidates] of REASONS) {
  test(`${id}: not proposed — ${label}`, () => {
    const r = P({ tests: 'vitest run', rows: rowsOf({ 'ci.yml': text }), rootScripts: { check: 'vitest run' } });
    assert.deepEqual(r.proposed, []);
    assert.deepEqual(r.notProposed, [{ suite: 'tests', reason, candidates }]);
  });
}

test('an already-sourced suite whose job is gated on a job output is offered ciSkipped, draft read behind it or not', () => {
  const rows = rowsOf({ 'ci.yml': DISPATCH_SHAPE });
  const over = { tests: { core: 'pnpm --filter core test' }, ci: { core: { workflow: 'ci.yml', job: 'Test (packages/core)' } }, rows };
  assert.deepEqual([P(over).ciSkipped, P(over).localRuns, P(over).proposed, P(over).notProposed], [['core'], true, [], []]);
  assert.deepEqual(P({ ...over, ciSkipped: 'not-needed' }).ciSkipped, []);
});

test('AC14.1: a suite that already has a ci source is never proposed or listed', () => {
  const rows = rowsOf({ 'ci.yml': ALWAYS });
  const r = P({ tests: { go: 'node tests/verify-suite.mjs go', zsh: 'node tests/verify-suite.mjs zsh' }, ci: { go: { workflow: 'ci.yml', job: 'verify' } }, rows });
  assert.deepEqual(r.proposed.map((p) => p.suite), ['zsh']);
  assert.deepEqual(r.notProposed, []);
  const declared = P({ tests: { go: 'x', zsh: 'y' }, ci: { go: { workflow: 'ci.yml', job: 'verify' }, zsh: { workflow: 'ci.yml', job: 'verify' } }, localRuns: 'on-request', rows });
  assert.deepEqual([declared.proposed, declared.notProposed, declared.localRuns], [[], [], false]);
});

test('AC14.2: a tool-scoped checks.tests gives an empty proposal', () => {
  const r = P({ tests: 'vitest related {base}', toolScoped: true, rows: rowsOf({ 'ci.yml': ALWAYS }) });
  assert.deepEqual(r, { proposed: [], notProposed: [], localRuns: false, ciSkipped: [], unreadable: [], prWorkflows: 1 });
});

test('AC14.3: an unparsed PR workflow gives not judged for an unmatched suite and is listed in unreadable', () => {
  const rows = listCiJobs([{ workflow: '.github/workflows/ci.yml', text: 'on: pull_request\njobs:\n  a:\n    if: *c\n    runs-on: x\n' }]);
  const r = P({ tests: 'npm run x', rows });
  assert.deepEqual(r.notProposed, [{ suite: 'tests', reason: 'not judged: .github/workflows/ci.yml was not read', candidates: [] }]);
  assert.deepEqual(r.unreadable, [{ workflow: '.github/workflows/ci.yml', reason: 'anchor or alias in jobs:' }]);
});

test('no workflow at all, a push-only workflow, and a fully read PR workflow with no match all read as no job', () => {
  for (const rows of [[], rowsOf({ 'p.yml': 'on: push\njobs:\n  a:\n    runs-on: x\n    steps:\n      - run: npm run x\n' }), rowsOf({ 'ci.yml': ALWAYS })]) {
    assert.deepEqual(P({ tests: 'npm run x', rows }).notProposed, [{ suite: 'tests', reason: 'no PR workflow job runs this command', candidates: [] }]);
  }
  assert.deepEqual([[], rowsOf({ 'p.yml': 'on: push\njobs:\n  a:\n    runs-on: x\n    steps:\n      - run: a\n' }), rowsOf({ 'ci.yml': ALWAYS })].map((rows) => P({ tests: 'npm run x', rows }).prWorkflows), [0, 0, 1]);
});

test('matching: surrounding whitespace matches, an extra argument does not, a later line of a block does not', () => {
  const rows = rowsOf({ 'ci.yml': 'on: pull_request\njobs:\n  a:\n    runs-on: x\n    steps:\n      - run: npm run check -- --ci\n      - run: |\n          echo start\n          npm run check\n' });
  assert.deepEqual(P({ tests: 'npm run check', rows }).proposed, []);
  const ws = rowsOf({ 'ci.yml': 'on: pull_request\njobs:\n  a:\n    runs-on: x\n    steps:\n      - run: "  npm run check "\n' });
  assert.deepEqual(P({ tests: ' npm run check', rows: ws }).proposed.map((p) => p.job), ['a']);
});

test('a gate of other proposes with its warning; a remote uses: and an alias-step job are unreadable', () => {
  const other = rowsOf({ 'ci.yml': "on: pull_request\njobs:\n  a:\n    if: github.event_name != 'push'\n    runs-on: x\n    steps:\n      - run: npm run check\n" });
  assert.deepEqual(P({ tests: 'npm run check', rows: other }).proposed[0].warnings, ["job-level if: github.event_name != 'push' can skip the job; a skipped job leaves no verdict"]);
  const remote = rowsOf({ 'ci.yml': 'on: pull_request\njobs:\n  a:\n    uses: org/repo/.github/workflows/x.yml@v1\n' });
  assert.deepEqual(P({ tests: 'npm run check', rows: remote }).notProposed[0].reason, 'not judged: org/repo/.github/workflows/x.yml@v1 was not read');
  const alias = rowsOf({ 'ci.yml': 'on: pull_request\njobs:\n  a:\n    runs-on: x\n    steps:\n      - *shared\n' });
  assert.deepEqual(P({ tests: 'npm run check', rows: alias }).unreadable, [{ workflow: '.github/workflows/ci.yml', reason: 'step alias in jobs: steps not fully read' }]);
});
