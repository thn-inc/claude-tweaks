'use strict';
// #6629: verify.js's gate routes a check whose command matches a declared testRuns command through
// the test path's shared planning (classifier, worker bound, entry env), inside the slot the gate
// already holds. Every child gets slotEnv (a private slot dir, HELD stripped) so the hold is real.
const { test } = require('node:test');
const assert = require('node:assert');
const path = require('path');
const fs = require('fs');
const { slotEnv } = require('../../helpers/suite-slot-env');
const { tmpDir, runCli, tmpGitRepo, reportAt } = require('./cli-helpers');
const { matchCommand, splitWords } = require('../../../plugin/bin/lib/test-runs/declared');
const { planDeclared } = require('../../../plugin/bin/lib/test-runs/path');

const POSIX = { skip: process.platform === 'win32' };
const COST_DIR = 'claude-tweaks-test-costs';

const RUNNER = `'use strict';
const fs = require('fs');
const e = process.env;
const env = {};
for (const k of ['CT_TEST_SUITE_SLOT_HELD', 'CT_TEST_RUN_ENTRY', 'CT_TEST_WORKERS', 'FAKE_MAX_WORKERS']) env[k] = e[k] === undefined ? null : e[k];
if (e.RUNNER_OUT) fs.writeFileSync(e.RUNNER_OUT, JSON.stringify({ argv: process.argv.slice(2), env }));
`;

function fixture(testRuns) {
  const r = tmpGitRepo();
  fs.mkdirSync(path.join(r.repo, 'tests'), { recursive: true });
  fs.mkdirSync(path.join(r.repo, '.claude-tweaks'), { recursive: true });
  fs.writeFileSync(path.join(r.repo, 'runner.js'), RUNNER);
  for (const l of 'abcdefg'.split('')) fs.writeFileSync(path.join(r.repo, 'tests', `${l}.test.js`), '');
  fs.writeFileSync(path.join(r.repo, '.claude-tweaks', 'verify-scope.json'), JSON.stringify({
    checks: { tests: { api: 'node runner.js' } },
    rules: [{ match: 'tests/**', suites: ['api'], static: true }],
    ...(testRuns ? { testRuns } : {}),
  }));
  return r;
}

const DECLARED = { commands: [{ run: 'node runner.js' }], files: ['tests/**/*.test.js'], workerEnv: ['FAKE_MAX_WORKERS'] };

const costLines = (r) => {
  const dir = path.join(r.gitDir, COST_DIR);
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((f) => f.endsWith('.jsonl'))
    .flatMap((f) => fs.readFileSync(path.join(dir, f), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)));
};

const waitLines = (slots) => {
  const dir = path.join(slots, 'waits');
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).flatMap((f) => fs.readFileSync(path.join(dir, f), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)));
};

async function gate(r, cmd, { env = {}, args = [] } = {}) {
  const slots = tmpDir();
  const out = path.join(tmpDir(), 'runner-out.json');
  const res = await runCli(['--cmd', `tests=${cmd}`, '--no-stamp', ...args], {
    cwd: r.repo, env: slotEnv(slots, { RUNNER_OUT: out, ...env }), timeout: 60000, killSignal: 'SIGKILL',
  });
  return {
    res, slots, out, seen: fs.existsSync(out) ? JSON.parse(fs.readFileSync(out, 'utf8')) : null,
  };
}

test('AC9.1: a gated declared check appends one cost line with the classifier scope and takes no second slot', POSIX, async () => {
  const r = fixture(DECLARED);
  const g = await gate(r, 'node runner.js tests/a.test.js');
  assert.strictEqual(g.res.code, 0, g.res.stdout + g.res.stderr);
  const lines = costLines(r).filter((l) => l.check === 'tests');
  assert.strictEqual(lines.length, 1, JSON.stringify(lines));
  const waits = waitLines(g.slots).filter((l) => l.event === 'queued');
  assert.strictEqual(waits.length, 1, `exactly one slot taken: ${JSON.stringify(waits)}`);
  const [line] = lines;
  assert.strictEqual(line.tool, 'verify');
  assert.strictEqual(line.scope, 'quick');
  assert.strictEqual(line.fileCount, 1);
  assert.deepStrictEqual(line.files, ['tests/a.test.js']);
  assert.strictEqual(line.lane, waits[0].lane);
  assert.strictEqual(line.lane, reportAt(r).slot.lane);
  assert.strictEqual(typeof line.workers, 'number');
});

test('AC8.2: a gate check\'s child sees CT_TEST_RUN_ENTRY=verify and FAKE_MAX_WORKERS equal to CT_TEST_WORKERS', POSIX, async () => {
  const r = fixture(DECLARED);
  const g = await gate(r, 'node runner.js tests/a.test.js');
  assert.strictEqual(g.res.code, 0, g.res.stdout + g.res.stderr);
  assert.strictEqual(g.seen.env.CT_TEST_RUN_ENTRY, 'verify');
  assert.strictEqual(g.seen.env.CT_TEST_SUITE_SLOT_HELD, '1');
  assert.ok(g.seen.env.CT_TEST_WORKERS !== null);
  assert.strictEqual(g.seen.env.FAKE_MAX_WORKERS, g.seen.env.CT_TEST_WORKERS);
  assert.strictEqual(costLines(r).find((l) => l.check === 'tests').workers, Number(g.seen.env.CT_TEST_WORKERS));
});

test('a --cmd-env value wins over the path\'s env for that variable', POSIX, async () => {
  const r = fixture(DECLARED);
  const g = await gate(r, 'node runner.js tests/a.test.js', { args: ['--cmd-env', 'tests=FAKE_MAX_WORKERS=77'] });
  assert.strictEqual(g.res.code, 0, g.res.stdout + g.res.stderr);
  assert.strictEqual(g.seen.env.FAKE_MAX_WORKERS, '77');
  assert.strictEqual(g.seen.env.CT_TEST_RUN_ENTRY, 'verify');
});

test('a check whose command is not declared takes today\'s path', POSIX, async () => {
  const r = fixture(DECLARED);
  fs.writeFileSync(path.join(r.repo, 'other-runner.js'), RUNNER);
  const g = await gate(r, 'node other-runner.js');
  assert.strictEqual(g.res.code, 0, g.res.stdout + g.res.stderr);
  assert.strictEqual(g.seen.env.CT_TEST_RUN_ENTRY, null);
  const line = costLines(r).find((l) => l.check === 'tests');
  assert.ok(!('scope' in line), JSON.stringify(line));
  assert.ok(!('lane' in line), JSON.stringify(line));
});

test('a repository with no testRuns key is unchanged', POSIX, async () => {
  const r = fixture(null);
  const g = await gate(r, 'node runner.js tests/a.test.js');
  assert.strictEqual(g.res.code, 0, g.res.stdout + g.res.stderr);
  assert.strictEqual(g.seen.env.CT_TEST_RUN_ENTRY, null);
  assert.strictEqual(g.seen.env.FAKE_MAX_WORKERS, null);
  const line = costLines(r).find((l) => l.check === 'tests');
  assert.deepStrictEqual(Object.keys(line).sort(), ['at', 'check', 'command', 'cpuSystemMs', 'cpuUserMs', 'event', 'exitCode', 'processStarts', 'tool', 'v', 'wallMs', 'worktree']);
});

test('a nested gate (HELD=1 before verify started) leaves checks untouched', POSIX, async () => {
  const r = fixture(DECLARED);
  const g = await gate(r, 'node runner.js tests/a.test.js', { env: { CT_TEST_SUITE_SLOT_HELD: '1' } });
  assert.strictEqual(g.res.code, 0, g.res.stdout + g.res.stderr);
  assert.strictEqual(g.seen.env.CT_TEST_RUN_ENTRY, null);
  assert.strictEqual(g.seen.env.FAKE_MAX_WORKERS, null);
  const line = costLines(r).find((l) => l.check === 'tests');
  assert.ok(!('scope' in line), JSON.stringify(line));
});

test('npm test:perf is not a prefix match of a declared npm test', () => {
  const testRuns = { status: 'declared', commands: [{ run: 'npm test', via: null, picksFiles: false, from: null }], files: ['**/*.test.js'], workerEnv: [], ignore: [] };
  const words = splitWords('npm test:perf');
  assert.strictEqual(matchCommand(testRuns.commands, words), null);
  assert.strictEqual(planDeclared({
    words, root: '/r', cwd: '/r', testRuns, testFiles: [], exists: () => null, costLines: null, nowMs: Date.now(),
  }), null);
});
