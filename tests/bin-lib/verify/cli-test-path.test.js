'use strict';
// #6629: verify.js's gate routes a check whose command matches a declared testRuns command through
// the test path's shared planning (classifier, worker bound, entry env), inside the slot the gate
// already holds. Every child gets slotEnv (a private slot dir, HELD stripped) so the hold is real.
const { test } = require('node:test');
const assert = require('node:assert');
const path = require('path');
const os = require('os');
const fs = require('fs');
const { workerCap } = require('../../../plugin/bin/lib/verify/slot');
const { slotEnv } = require('../../helpers/suite-slot-env');
const { tmpDir, runCli, tmpGitRepo, reportAt, flakyRepo } = require('./cli-helpers');
const { matchCommand, splitWords } = require('../../../plugin/bin/lib/test-runs/declared');
const { planDeclared, gatherInputs } = require('../../../plugin/bin/lib/test-runs/path');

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

// #6628: the counter seam of verify.js. The shim (test-owned, preloaded into the gate process only through
// NODE_OPTIONS) turns the shipped-off constant on before measure.js reads it; nothing in the plugin changes.
test('counter on: the gate hands routeGateChecks\' files and root to the measured check (numeric processStarts, perFile by relative name)', POSIX, async () => {
  const r = fixture({ commands: [{ run: 'node counted-runner.js' }], files: ['tests/**/*.test.js'] });
  fs.writeFileSync(path.join(r.repo, 'counted-runner.js'), `'use strict';
const cp = require('child_process');
for (const f of process.argv.slice(2)) cp.spawnSync(process.execPath, [f], { windowsHide: true });
`);
  const shim = path.join(tmpDir(), 'counter-on.js');
  const mod = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib', 'test-cost', 'process-starts.js');
  fs.writeFileSync(shim, `const p = ${JSON.stringify(mod)}; const real = require(p); require.cache[require.resolve(p)].exports = { ...real, COUNTER_ENABLED: true };\n`);
  // an enclosing counted run's variables are blanked (all read as unset), so the gate starts its own run
  const blank = Object.fromEntries(['CT_COST_DIR', 'CT_COST_FILES', 'CT_COST_FILE', 'CT_COST_SEEN', 'CT_COST_GIT', 'GIT_TRACE2_EVENT'].map((k) => [k, '']));
  const g = await gate(r, 'node counted-runner.js tests/a.test.js tests/b.test.js', { env: { ...blank, NODE_OPTIONS: `--require "${shim}"` } });
  assert.strictEqual(g.res.code, 0, g.res.stdout + g.res.stderr);
  const line = costLines(r).find((l) => l.check === 'tests');
  assert.strictEqual(line.processStarts, 3, JSON.stringify(line));
  assert.deepStrictEqual(line.perFile.map((e) => e.file).sort(), ['tests/a.test.js', 'tests/b.test.js'], JSON.stringify(line.perFile));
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

// ---- fix round 1: a non-via check runs verbatim, a via check is rebuilt, a via check with shell syntax says so ----

const VIA = {
  commands: [{ run: 'node runner.js' }, { run: 'node via-runner.js', via: 'node runner.js --w={workers}' }],
  files: ['tests/**/*.test.js'],
  workerEnv: ['FAKE_MAX_WORKERS'],
};
const bound = () => workerCap(typeof os.availableParallelism === 'function' ? os.availableParallelism() : os.cpus().length, 1);
const viaFixture = () => {
  const r = fixture(VIA);
  fs.writeFileSync(path.join(r.repo, 'via-runner.js'), RUNNER);
  return r;
};

test('a non-via declared check with a glob is routed with its command unchanged', POSIX, async () => {
  const r = fixture(DECLARED);
  const typed = "node runner.js 'tests/*.test.js' tests/*.test.js";
  const g = await gate(r, typed);
  assert.strictEqual(g.res.code, 0, g.res.stdout + g.res.stderr);
  // the quoted glob stayed a literal word, the bare one was expanded by the shell, exactly as typed
  assert.strictEqual(g.seen.argv[0], 'tests/*.test.js');
  assert.strictEqual(g.seen.argv.length, 1 + 7);
  assert.strictEqual(g.seen.env.CT_TEST_RUN_ENTRY, 'verify');
  const line = costLines(r).find((l) => l.check === 'tests');
  assert.strictEqual(line.command, typed);
  assert.strictEqual(line.scope, 'unknown', JSON.stringify(line));
});

test('a non-via declared check holding a newline is not mangled', POSIX, async () => {
  const r = fixture(DECLARED);
  const typed = 'node runner.js tests/a.test.js\nnode runner.js tests/b.test.js';
  const g = await gate(r, typed);
  assert.strictEqual(g.res.code, 0, g.res.stdout + g.res.stderr);
  assert.deepStrictEqual(g.seen.argv, ['tests/b.test.js']);
  assert.strictEqual(g.seen.env.CT_TEST_RUN_ENTRY, 'verify');
  const line = costLines(r).find((l) => l.check === 'tests');
  assert.strictEqual(line.command, typed);
  assert.strictEqual(line.scope, 'quick', JSON.stringify(line));
});

test('a routed check\'s flaky retry gets the routed env', POSIX, async () => {
  const retry = 'node -e "require(\'fs\').writeFileSync(\'retry.env\', String(process.env.CT_TEST_RUN_ENTRY))" {file}';
  const r = flakyRepo({
    extraDecl: {
      retry: { tests: retry },
      testRuns: { commands: [{ run: 'node fail.js' }], files: ['tests/**/*.test.js'] },
    },
  });
  const res = await runCli(r.args, {
    cwd: r.repo, env: slotEnv(tmpDir(), {}), timeout: 60000, killSignal: 'SIGKILL',
  });
  assert.strictEqual(res.code, 0, res.stdout + res.stderr);
  assert.match(res.stdout, /flaky-retried: tests\/flaky\.test\.js/);
  assert.strictEqual(fs.readFileSync(path.join(r.repo, 'retry.env'), 'utf8'), 'verify');
});

test('gatherInputs reads the cost log and the file list only when testRuns is declared', () => {
  const calls = [];
  const readLines = () => { calls.push('readLines'); return []; };
  const git = (args) => { calls.push(`git ${args[2]}`); return ''; };
  const none = gatherInputs({ root: fixture(null).repo, git, commonDir: null, nowMs: Date.now(), readLines });
  assert.notStrictEqual(none.testRuns.status, 'declared');
  assert.deepStrictEqual(calls, []);
  assert.strictEqual(none.costLines, null);
  const declared = gatherInputs({ root: fixture(DECLARED).repo, git, commonDir: null, nowMs: Date.now(), readLines });
  assert.strictEqual(declared.testRuns.status, 'declared');
  assert.deepStrictEqual(calls, ['git ls-files', 'readLines']);
});

test('a via check runs the via line with the bound and the typed words after it', POSIX, async () => {
  const r = viaFixture();
  const g = await gate(r, 'node via-runner.js tests/a.test.js');
  assert.strictEqual(g.res.code, 0, g.res.stdout + g.res.stderr);
  assert.deepStrictEqual(g.seen.argv, [`--w=${bound()}`, 'tests/a.test.js']);
  assert.strictEqual(g.seen.env.CT_TEST_RUN_ENTRY, 'verify');
  const line = costLines(r).find((l) => l.check === 'tests');
  assert.strictEqual(line.command, `node runner.js --w=${bound()} tests/a.test.js`);
  assert.strictEqual(line.scope, 'quick');
});

test('a via check holding shell syntax runs as typed and prints one line', POSIX, async () => {
  const r = viaFixture();
  const g = await gate(r, 'node via-runner.js tests/a.test.js && true');
  assert.strictEqual(g.res.code, 0, g.res.stdout + g.res.stderr);
  const said = g.res.stderr.split('\n').filter((l) => l.includes('testRuns via was not applied'));
  assert.deepStrictEqual(said, ['verify.js: check "tests" starts with a declared test command but holds shell syntax, so it ran as typed (testRuns via was not applied).']);
  assert.deepStrictEqual(g.seen.argv, ['tests/a.test.js']);
  assert.strictEqual(g.seen.env.CT_TEST_RUN_ENTRY, null);
  assert.ok(!('scope' in costLines(r).find((l) => l.check === 'tests')));
});

test('a via check holding a newline is shell syntax', POSIX, async () => {
  const r = viaFixture();
  const g = await gate(r, 'node via-runner.js tests/a.test.js\ntrue');
  assert.strictEqual(g.res.code, 0, g.res.stdout + g.res.stderr);
  assert.ok(g.res.stderr.includes('testRuns via was not applied'), g.res.stderr);
  assert.strictEqual(g.seen.env.CT_TEST_RUN_ENTRY, null);
});
