'use strict';
const { test } = require('node:test');
const assert = require('node:assert');
const path = require('path');

const {
  gitInfo, gitDir, composeReport, writeReportAtomic, dirtyFilePaths, testRunsFor,
} = require(path.join(
  __dirname, '..', '..', '..', 'plugin', 'bin', 'lib', 'verify', 'report.js'));

const PASSING = {
  name: 'tests', command: 'npm test', exitCode: 0, durationMs: 10,
  logPath: '/tmp/l/tests.log', summary: 'tests 5, pass 5, fail 0',
  failingRegion: null, counts: { tests: 5, pass: 5, fail: 0 },
};

test('composeReport keys checks by name and carries AC3 per-check fields', () => {
  const report = composeReport({
    checks: [PASSING], startedAt: '2026-08-18T14:00:00.000Z', durationMs: 12,
    git: { sha: 'abc', dirty: false },
  });
  assert.deepStrictEqual(report.checks.tests, {
    command: 'npm test', exitCode: 0, durationMs: 10,
    logPath: '/tmp/l/tests.log', summary: 'tests 5, pass 5, fail 0',
    failingRegion: null, counts: { tests: 5, pass: 5, fail: 0 }, cost: null,
  });
  assert.strictEqual(report.pass, true);
  assert.strictEqual(report.sha, 'abc');
  assert.strictEqual(report.dirty, false);
  assert.strictEqual(report.startedAt, '2026-08-18T14:00:00.000Z');
  assert.strictEqual(report.durationMs, 12);
});

test('counts is omitted from the entry when null (spec: never guessed/partial)', () => {
  const report = composeReport({
    checks: [{ ...PASSING, counts: null }],
    startedAt: 'x', durationMs: 1, git: { sha: null, dirty: null },
  });
  assert.ok(!('counts' in report.checks.tests));
});

test('countsUnparsed is carried on the entry when set, omitted otherwise (#1837)', () => {
  const withField = composeReport({
    checks: [{ ...PASSING, counts: null, countsUnparsed: { family: 'generic' } }],
    startedAt: 'x', durationMs: 1, git: { sha: null, dirty: null },
  });
  assert.deepStrictEqual(withField.checks.tests.countsUnparsed, { family: 'generic' });
  const without = composeReport({
    checks: [{ ...PASSING, counts: null }],
    startedAt: 'x', durationMs: 1, git: { sha: null, dirty: null },
  });
  assert.ok(!('countsUnparsed' in without.checks.tests));
});

test('a failing check flips pass and keeps its real exit code (AC4)', () => {
  const report = composeReport({
    checks: [{ ...PASSING, exitCode: 7, failingRegion: 'not ok 1' }],
    startedAt: 'x', durationMs: 1, git: { sha: null, dirty: null },
  });
  assert.strictEqual(report.pass, false);
  assert.strictEqual(report.checks.tests.exitCode, 7);
});

test('a spawn-error check flips pass and carries spawnError (AC6)', () => {
  const report = composeReport({
    checks: [{ name: 'lint', command: 'nope', exitCode: null, spawnError: 'ENOENT', durationMs: 1, logPath: '/tmp/l/lint.log' }],
    startedAt: 'x', durationMs: 1, git: { sha: null, dirty: null },
  });
  assert.strictEqual(report.pass, false);
  assert.strictEqual(report.checks.lint.spawnError, 'ENOENT');
});

test('a skipped check carries {skipped} in place of an exit code and does not affect pass (AC3)', () => {
  const report = composeReport({
    checks: [PASSING, { name: 'e2e', command: 'x', skipped: 'fail-fast' }],
    startedAt: 'x', durationMs: 1, git: { sha: null, dirty: null },
  });
  assert.deepStrictEqual(report.checks.e2e, { command: 'x', skipped: 'fail-fast' });
  assert.strictEqual(report.pass, true);
});

test('a timed-out check carries {timedOut:true} and flips pass, same as any other null-exit failure (#3063 AC1)', () => {
  const report = composeReport({
    checks: [{
      name: 'tests', command: 'hang', exitCode: null, timedOut: true, durationMs: 20, logPath: '/tmp/l/tests.log',
    }],
    startedAt: 'x', durationMs: 1, git: { sha: null, dirty: null },
  });
  assert.strictEqual(report.pass, false);
  assert.strictEqual(report.checks.tests.timedOut, true);
});

test('a check that did not time out carries no timedOut key (unchanged entry shape)', () => {
  const report = composeReport({
    checks: [PASSING], startedAt: 'x', durationMs: 1, git: { sha: null, dirty: null },
  });
  assert.ok(!('timedOut' in report.checks.tests));
});

test('gitInfo returns nulls when git is unavailable (AC3 outside-a-repo)', () => {
  const throwing = () => { throw new Error('not a repo'); };
  assert.deepStrictEqual(gitInfo(throwing), { sha: null, dirty: null });
});

test('gitInfo derives sha and dirty from the injected exec', () => {
  const fake = (cmd, args) => (args[0] === 'rev-parse' ? 'abc123\n' : ' M file.js\n');
  assert.deepStrictEqual(gitInfo(fake), { sha: 'abc123', dirty: true });
  const clean = (cmd, args) => (args[0] === 'rev-parse' ? 'abc123\n' : '');
  assert.deepStrictEqual(gitInfo(clean), { sha: 'abc123', dirty: false });
});

test('gitInfo and gitDir pass windowsHide on every git spawn, gitDir keeps cwd (#3854)', () => {
  const calls = [];
  const fake = (cmd, args, opts) => {
    calls.push([cmd, args, opts]);
    return 'abc123\n';
  };
  gitInfo(fake);
  gitDir(fake, '/repo');
  assert.strictEqual(calls.length, 3);
  for (const [, , opts] of calls) assert.strictEqual(opts.windowsHide, true);
  assert.strictEqual(calls[2][2].cwd, '/repo');
});

test('dirtyFilePaths returns null when git fails (#2987)', () => {
  const throwing = () => { throw new Error('not a repo'); };
  assert.strictEqual(dirtyFilePaths(throwing), null);
});

test('dirtyFilePaths parses a handed raw status without asking git, and asks git when none is handed (#5773)', () => {
  const calls = [];
  const fake = (...a) => { calls.push(a); return ' M asked.js\0'; };
  assert.deepStrictEqual(dirtyFilePaths(fake, ' M handed.js\0R  new.js\0old.js\0'), ['handed.js', 'new.js', 'old.js']);
  assert.deepStrictEqual(calls, []);
  assert.deepStrictEqual(dirtyFilePaths(fake, ''), [], 'an empty handed status is a clean tree, not a missing one');
  assert.deepStrictEqual(dirtyFilePaths(fake, null), ['asked.js']);
  assert.deepStrictEqual(dirtyFilePaths(fake), ['asked.js']);
  assert.strictEqual(calls.length, 2);
});

test('dirtyFilePaths parses -z porcelain output, one record per changed/untracked file (#2987)', () => {
  const fake = () => ' M a.js\0?? dir/b.js\0';
  assert.deepStrictEqual(dirtyFilePaths(fake), ['a.js', 'dir/b.js']);
});

test('dirtyFilePaths reports both paths of a rename — the deleted source still counts as dirty (#2987)', () => {
  const fake = () => 'R  dist/a.js\0src/a.js\0';
  assert.deepStrictEqual(dirtyFilePaths(fake), ['dist/a.js', 'src/a.js']);
});

test('dirtyFilePaths reports only the new path of a copy — its source is unchanged (#2987)', () => {
  const fake = () => 'C  dist/a.js\0src/a.js\0';
  assert.deepStrictEqual(dirtyFilePaths(fake), ['dist/a.js']);
});

test('dirtyFilePaths asks git to expand untracked directories into files (#2987)', () => {
  let argv = null;
  const fake = (cmd, args) => { argv = args; return ''; };
  dirtyFilePaths(fake);
  assert.ok(argv.includes('--untracked-files=all'), `argv was ${JSON.stringify(argv)}`);
  assert.ok(argv.includes('-z'), `argv was ${JSON.stringify(argv)}`);
});

test('dirtyFilePaths returns [] on a clean tree (#2987)', () => {
  const fake = () => '';
  assert.deepStrictEqual(dirtyFilePaths(fake), []);
});

test('testCountRegression is omitted when null (#881, mirrors counts-never-guessed convention)', () => {
  const report = composeReport({
    checks: [PASSING], startedAt: 'x', durationMs: 1, git: { sha: null, dirty: null },
  });
  assert.ok(!('testCountRegression' in report));
});

test('testCountRegression is carried on the report when non-null (#881)', () => {
  const regression = { previousTests: 10, currentTests: 8, droppedBy: 2 };
  const report = composeReport({
    checks: [PASSING], startedAt: 'x', durationMs: 1, git: { sha: null, dirty: null },
    testCountRegression: regression,
  });
  assert.deepStrictEqual(report.testCountRegression, regression);
});

test('writeReportAtomic writes a pid-suffixed temp file then renames it over the target (AC3)', () => {
  const calls = [];
  const writeFile = (p, content) => calls.push(['write', p, content]);
  const rename = (from, to) => calls.push(['rename', from, to]);
  writeReportAtomic({ pass: true }, '/out/report.json', { writeFile, rename });
  assert.strictEqual(calls[0][0], 'write');
  assert.ok(calls[0][1].startsWith(path.join('/out', 'report.json.tmp-')), 'tmp path is pid-suffixed, not a fixed name');
  assert.deepStrictEqual(JSON.parse(calls[0][2]), { pass: true });
  assert.deepStrictEqual(calls[1], ['rename', calls[0][1], '/out/report.json']);
});

test('writeReportAtomic: two different-pid writers no longer collide on the tmp filename (fixes the shared `.tmp` bug)', () => {
  const writePaths = [];
  const writeFile = (p) => writePaths.push(p);
  const rename = () => {};

  const originalPid = process.pid;
  try {
    Object.defineProperty(process, 'pid', { value: 111, configurable: true });
    writeReportAtomic({ pass: true }, '/out/report.json', { writeFile, rename });
    Object.defineProperty(process, 'pid', { value: 222, configurable: true });
    writeReportAtomic({ pass: true }, '/out/report.json', { writeFile, rename });
  } finally {
    Object.defineProperty(process, 'pid', { value: originalPid, configurable: true });
  }

  assert.notStrictEqual(writePaths[0], writePaths[1], 'two different-pid writers use two different tmp paths');
  assert.ok(writePaths[0].endsWith('.tmp-111'));
  assert.ok(writePaths[1].endsWith('.tmp-222'));
});

test('gitDir resolves a relative rev-parse answer against cwd and returns an absolute path (#1921)', () => {
  const exec = (cmd, args) => {
    assert.strictEqual(cmd, 'git');
    assert.deepStrictEqual(args, ['rev-parse', '--git-dir']);
    return '.git\n';
  };
  assert.strictEqual(gitDir(exec, '/repo'), path.resolve('/repo', '.git'));
});

test('gitDir keeps an already-absolute worktree git dir rather than joining it to cwd (#1921)', () => {
  const exec = () => '/repo/.git/worktrees/wt\n';
  assert.strictEqual(gitDir(exec, '/elsewhere'), path.resolve('/repo/.git/worktrees/wt'));
});

test('gitDir returns null when git fails (outside a checkout) (#1921)', () => {
  const exec = () => { throw new Error('fatal: not a git repository'); };
  assert.strictEqual(gitDir(exec, '/tmp'), null);
});

test('composeReport carries a scope object when given one and omits it otherwise (#1922)', () => {
  const git = { sha: 'abc', dirty: false };
  const checks = [{ name: 'tests', command: 'x', exitCode: 0, durationMs: 1, logPath: '/l' }];
  const without = composeReport({ checks, startedAt: 't', durationMs: 1, git });
  assert.ok(!('scope' in without));
  const scope = { mode: 'scoped', suites: ['api'], static: true, base: 'fff', unmatched: [], changedFiles: ['apps/api/a.ts'] };
  const withScope = composeReport({ checks, startedAt: 't', durationMs: 1, git, scope });
  assert.deepStrictEqual(withScope.scope, scope);
});

test('composeReport carries flakyRetried/retryFailed/retryAttempts/retryDecision on a check entry and flakyEscalation at top level only when non-empty (#1925)', () => {
  const retried = {
    name: 'tests', command: 'x', exitCode: 0, durationMs: 1, logPath: '/l/tests.log',
    flakyRetried: ['tests/a.test.js'],
    retryAttempts: [
      { file: 'tests/a.test.js', attempt: 1, exitCode: 0, logPath: '/l/r1.log', durationMs: 1 },
      { file: 'tests/b.test.js', attempt: 1, exitCode: null, logPath: '/l/r2.log', durationMs: 1, spawnError: 'ENOENT' },
    ],
    retryDecision: { retry: true, files: ['tests/a.test.js'] },
  };
  const plain = { name: 'lint', command: 'y', exitCode: 0, durationMs: 1, logPath: '/l/lint.log' };
  const git = { sha: 'abc', dirty: false };
  const report = composeReport({ checks: [retried, plain], startedAt: 't', durationMs: 2, git, flakyEscalation: [{ file: 'tests/a.test.js', hits: 5 }] });
  assert.deepStrictEqual(report.checks.tests.flakyRetried, ['tests/a.test.js']);
  assert.deepStrictEqual(report.checks.tests.retryAttempts, [
    { file: 'tests/a.test.js', attempt: 1, exitCode: 0, logPath: '/l/r1.log' },
    { file: 'tests/b.test.js', attempt: 1, exitCode: null, logPath: '/l/r2.log', spawnError: 'ENOENT' },
  ]);
  assert.deepStrictEqual(report.checks.tests.retryDecision, { retry: true, files: ['tests/a.test.js'] });
  assert.strictEqual('flakyRetried' in report.checks.lint, false);
  assert.deepStrictEqual(report.flakyEscalation, [{ file: 'tests/a.test.js', hits: 5 }]);
  const none = composeReport({ checks: [plain], startedAt: 't', durationMs: 2, git, flakyEscalation: [] });
  assert.strictEqual('flakyEscalation' in none, false);
  const failed = composeReport({ checks: [{ ...plain, name: 'tests', exitCode: 1, retryFailed: ['tests/a.test.js'], flakyRetried: [] }], startedAt: 't', durationMs: 2, git });
  assert.deepStrictEqual(failed.checks.tests.retryFailed, ['tests/a.test.js']);
  assert.strictEqual('flakyRetried' in failed.checks.tests, false);
});

test('composeReport omits baselineAdjudicated when none is passed and carries it verbatim when given; pass stays raw (#3043)', () => {
  const failing = { ...PASSING, exitCode: 1 };
  const git = { sha: 'abc', dirty: false };
  const plain = composeReport({ checks: [failing], startedAt: 't', durationMs: 1, git });
  assert.strictEqual('baselineAdjudicated' in plain, false);
  assert.strictEqual('baselineAdjudicated' in composeReport({ checks: [failing], startedAt: 't', durationMs: 1, git, baselineAdjudicated: null }), false);
  const adjudicated = { base: 'main', baseSha: 'f'.repeat(40), eligible: true, verdict: 'pass', failingFiles: ['tests/a.test.js'], baselineFailing: ['tests/a.test.js'], flakyPassed: [], attributable: [] };
  const report = composeReport({ checks: [failing], startedAt: 't', durationMs: 1, git, baselineAdjudicated: adjudicated });
  assert.deepStrictEqual(report.baselineAdjudicated, adjudicated);
  assert.strictEqual(report.pass, false);
});

test('composeReport omits preExistingAdjudicated when none is passed and carries it verbatim when given; pass stays raw (#3129)', () => {
  const failing = { ...PASSING, exitCode: 1 };
  const git = { sha: 'abc', dirty: false };
  const plain = composeReport({ checks: [failing], startedAt: 't', durationMs: 1, git });
  assert.strictEqual('preExistingAdjudicated' in plain, false);
  assert.strictEqual('preExistingAdjudicated' in composeReport({ checks: [failing], startedAt: 't', durationMs: 1, git, preExistingAdjudicated: null }), false);
  const adjudicated = { declared: ['tests/known-shallow.test.js'], matched: ['tests/known-shallow.test.js'] };
  const report = composeReport({ checks: [failing], startedAt: 't', durationMs: 1, git, preExistingAdjudicated: adjudicated });
  assert.deepStrictEqual(report.preExistingAdjudicated, adjudicated);
  assert.strictEqual(report.pass, false);
});

const GIT = { sha: 'abc', dirty: false };
const entryOf = (check) => composeReport({ checks: [check], startedAt: 't', durationMs: 1, git: GIT }).checks[check.name];

test('a measured check carries cost { cpuUserMs, cpuSystemMs }; an unavailable cost is carried as-is (#6627)', () => {
  assert.deepStrictEqual(entryOf({ ...PASSING, cost: { cpuUserMs: 120, cpuSystemMs: 30 } }).cost, { cpuUserMs: 120, cpuSystemMs: 30 });
  assert.deepStrictEqual(entryOf({ ...PASSING, cost: { unavailable: 'killed' } }).cost, { unavailable: 'killed' });
  assert.strictEqual(entryOf(PASSING).cost, null);
});

test('AC2.1: a check whose verdict came from CI has cost: null and a skipped check\'s entry is unchanged', () => {
  const ci = entryOf({ ...PASSING, ci: { runId: 41 }, cost: { cpuUserMs: 1, cpuSystemMs: 1 } });
  assert.ok(Object.hasOwn(ci, 'cost'));
  assert.strictEqual(ci.cost, null);
  assert.deepStrictEqual(entryOf({ name: 'e2e', command: 'x', skipped: 'fail-fast', cost: { cpuUserMs: 1, cpuSystemMs: 1 } }), { command: 'x', skipped: 'fail-fast' });
});

test('retryAttempts entries do not carry per-attempt cost (#6627)', () => {
  const e = entryOf({ ...PASSING, retryAttempts: [{ file: 'a', attempt: 1, exitCode: 0, logPath: '/l', cost: { cpuUserMs: 1, cpuSystemMs: 1 } }] });
  assert.deepStrictEqual(e.retryAttempts, [{ file: 'a', attempt: 1, exitCode: 0, logPath: '/l' }]);
});

test('AC7.1: testRuns.declared is null, false or true for an absent, declined or declared key', () => {
  assert.deepStrictEqual(testRunsFor(undefined, { unit: 'node --test' }), { declared: null, uncoveredChecks: [] });
  assert.deepStrictEqual(testRunsFor(false, { unit: 'node --test' }), { declared: false, uncoveredChecks: [] });
  assert.strictEqual(testRunsFor({ commands: [{ run: 'node --test' }] }, 'node --test').declared, true);
});

test('AC7.1: uncoveredChecks lists a checks.tests check whose command no declared run starts', () => {
  const tests = { unit: 'node --test tests/a', e2e: 'FOO=1 cd web && npx playwright test' };
  assert.deepStrictEqual(testRunsFor({ commands: [{ run: 'node --test' }] }, tests), { declared: true, uncoveredChecks: ['e2e'] });
  assert.deepStrictEqual(testRunsFor({ commands: [{ run: 'node --test' }, { run: 'npx playwright' }] }, tests), { declared: true, uncoveredChecks: [] });
});

test('uncoveredChecks drops leading assignments and repeated cd prefixes before matching', () => {
  const run = { commands: [{ run: 'npx playwright' }] };
  assert.deepStrictEqual(testRunsFor(run, { e2e: 'FOO=1 BAR=2 cd web && cd sub && npx playwright test' }).uncoveredChecks, []);
  assert.deepStrictEqual(testRunsFor(run, { e2e: 'cd web && npx vitest' }).uncoveredChecks, ['e2e']);
});

test('uncoveredChecks matches token-wise, not by substring', () => {
  assert.deepStrictEqual(testRunsFor({ commands: [{ run: 'node --test' }] }, { unit: 'node --testing' }).uncoveredChecks, ['unit']);
  assert.deepStrictEqual(testRunsFor({ commands: [{ run: 'node --test' }] }, { unit: '  node   --test   x ' }).uncoveredChecks, []);
});

test('a string checks.tests is the single check named tests', () => {
  assert.deepStrictEqual(testRunsFor({ commands: [{ run: 'vitest' }] }, 'node --test').uncoveredChecks, ['tests']);
  assert.deepStrictEqual(testRunsFor({ commands: [{ run: 'node --test' }] }, 'node --test').uncoveredChecks, []);
});

test('a present value with no usable commands declares true with no runs, so every check is uncovered', () => {
  for (const raw of [{ files: ['a'] }, true, [], { commands: 'x' }, { commands: [null, 3, { run: 7 }, {}] }]) {
    assert.deepStrictEqual(testRunsFor(raw, { a: 'x', b: 'y' }), { declared: true, uncoveredChecks: ['a', 'b'] }, JSON.stringify(raw));
  }
});

test('a commands entry is read for its run only', () => {
  const r = testRunsFor({ commands: [{ run: 'npx playwright', suite: 'tests', picksFiles: true }] }, { e2e: 'npx playwright test' });
  assert.deepStrictEqual(r, { declared: true, uncoveredChecks: [] });
});

test('testRunsFor treats null as absent', () => {
  assert.deepStrictEqual(testRunsFor(null, 'node --test'), { declared: null, uncoveredChecks: [] });
});

test('testRunsFor tolerates absent or odd checks.tests', () => {
  for (const t of [undefined, null, 5, []]) assert.deepStrictEqual(testRunsFor({ commands: [] }, t), { declared: true, uncoveredChecks: [] });
});

test('composeReport always sets top-level testRuns, defaulting to declared null', () => {
  assert.deepStrictEqual(composeReport({ checks: [PASSING], startedAt: 't', durationMs: 1, git: GIT }).testRuns, { declared: null, uncoveredChecks: [] });
  const given = { declared: true, uncoveredChecks: ['e2e'] };
  assert.deepStrictEqual(composeReport({ checks: [PASSING], startedAt: 't', durationMs: 1, git: GIT, testRuns: given }).testRuns, given);
});
