'use strict';
const { test } = require('node:test');
const assert = require('node:assert');
const path = require('path');

const { parseArgs, UsageError, USAGE, EXIT_NO_VERDICT } = require(path.join(
  __dirname, '..', '..', '..', 'plugin', 'bin', 'lib', 'verify', 'args.js'));

test('parses repeatable --cmd plus --json, --log-dir, and --count-stamp', () => {
  const got = parseArgs([
    '--cmd', 'types=tsc --noEmit',
    '--cmd', 'lint=eslint .',
    '--cmd', 'tests=npm test',
    '--json', '/tmp/r.json',
    '--log-dir', '/tmp/logs',
    '--count-stamp', '/tmp/count.json',
  ]);
  assert.deepStrictEqual(got, {
    cmds: [
      { name: 'types', command: 'tsc --noEmit' },
      { name: 'lint', command: 'eslint .' },
      { name: 'tests', command: 'npm test' },
    ],
    json: '/tmp/r.json',
    logDir: '/tmp/logs',
    countStamp: '/tmp/count.json',
    gitDir: null,
    stampStatus: false,
    noStamp: false,
    scope: null,
    base: null,
    integrationBranch: null,
    changedFiles: false,
    ignoreStamp: false,
    stampSuite: false,
    run: null,
    cwd: null,
    baseline: null,
    baselineCmds: [],
    noBaselineFixed: false,
    defaultSuiteSlots: null,
    cmdEnvs: [],
  });
});

test('AC3.1: --ignore-stamp parses under --changed-files', () => {
  const got = parseArgs(['--changed-files', '--ignore-stamp', '--integration-branch', 'main']);
  assert.strictEqual(got.ignoreStamp, true);
});

test('--ignore-stamp leaves the other --changed-files flags and conflicts unchanged', () => {
  const got = parseArgs(['--changed-files', '--ignore-stamp', '--base', 'abc123', '--integration-branch', 'main']);
  assert.strictEqual(got.base, 'abc123');
  assert.strictEqual(got.integrationBranch, 'main');
  assert.throws(() => parseArgs(['--changed-files', '--ignore-stamp', '--cmd', 'tests=x']),
    { message: '--changed-files takes no --cmd' });
  assert.throws(() => parseArgs(['--changed-files', '--ignore-stamp', '--scope', 'd.json']),
    { message: '--changed-files takes no --scope' });
});

test('AC3.1: --ignore-stamp on a check run is a usage error', () => {
  const expected = { message: '--ignore-stamp applies only to --changed-files' };
  assert.throws(() => parseArgs(['--cmd', 'tests=npm test', '--ignore-stamp']), expected);
  assert.throws(() => parseArgs(['--cmd', 'tests=x', '--scope', 'd.json', '--ignore-stamp']), expected);
});

test('#3048: a bare --ignore-stamp reports the mode conflict, not the --cmd floor', () => {
  assert.throws(() => parseArgs(['--ignore-stamp']),
    { message: '--ignore-stamp applies only to --changed-files' });
});

test('AC3.1: --ignore-stamp with --stamp-status is a usage error', () => {
  assert.throws(() => parseArgs(['--stamp-status', '--ignore-stamp']),
    { message: '--ignore-stamp applies only to --changed-files' });
});

test('USAGE names --ignore-stamp on the --changed-files line', () => {
  assert.match(USAGE, /--changed-files \[--base <ref>\] \[--integration-branch <name>\] \[--ignore-stamp\]/);
});

test('--cwd sets the cwd every --cmd spawns in (#2376)', () => {
  const got = parseArgs(['--cmd', 'tests=npm test', '--cwd', '/repo/packages/app']);
  assert.strictEqual(got.cwd, '/repo/packages/app');
});

test('cwd defaults to null when --cwd is omitted', () => {
  const got = parseArgs(['--cmd', 'tests=npm test']);
  assert.strictEqual(got.cwd, null);
});

test('--cwd with --stamp-status throws UsageError (read-only mode takes no run-scoped flags)', () => {
  assert.throws(() => parseArgs(['--stamp-status', '--cwd', '/repo']), UsageError);
});

test('--cwd with --changed-files throws UsageError', () => {
  assert.throws(() => parseArgs(['--changed-files', '--cwd', '/repo']), UsageError);
});

test('json, logDir, and countStamp default to null when omitted', () => {
  const got = parseArgs(['--cmd', 'tests=npm test']);
  assert.strictEqual(got.json, null);
  assert.strictEqual(got.logDir, null);
  assert.strictEqual(got.countStamp, null);
});

test('a --cmd value keeps metacharacters and later = signs intact (AC10 parse half)', () => {
  const got = parseArgs(['--cmd', 'tests=FOO="a b" node -e "1 && 2" | cat']);
  assert.strictEqual(got.cmds[0].command, 'FOO="a b" node -e "1 && 2" | cat');
});

test('missing = in --cmd value throws UsageError', () => {
  assert.throws(() => parseArgs(['--cmd', 'testsnpm test']), UsageError);
});

test('empty name in --cmd value throws UsageError', () => {
  assert.throws(() => parseArgs(['--cmd', '=npm test']), UsageError);
});

test('empty command in --cmd value throws UsageError', () => {
  assert.throws(() => parseArgs(['--cmd', 'tests=']), UsageError);
});

test('unknown flag throws UsageError', () => {
  assert.throws(() => parseArgs(['--bogus']), UsageError);
});

test('flag missing its value throws UsageError', () => {
  assert.throws(() => parseArgs(['--cmd', 'tests=npm test', '--json']), UsageError);
});

test('zero --cmd flags throws UsageError', () => {
  assert.throws(() => parseArgs([]), UsageError);
});

test('duplicate --cmd name throws UsageError', () => {
  assert.throws(
    () => parseArgs(['--cmd', 'tests=a', '--cmd', 'tests=b']), UsageError);
});

test('a --cmd name with path-traversal or path-separator characters throws UsageError (security)', () => {
  assert.throws(() => parseArgs(['--cmd', '../../etc/passwd=echo hi']), UsageError);
  assert.throws(() => parseArgs(['--cmd', 'a/b=echo hi']), UsageError);
  assert.throws(() => parseArgs(['--cmd', 'a\\b=echo hi']), UsageError);
});

test('USAGE names every flag', () => {
  for (const flag of ['--cmd', '--json', '--log-dir', '--count-stamp']) {
    assert.ok(USAGE.includes(flag), `USAGE missing ${flag}`);
  }
});

test('USAGE documents the workaround for a monorepo with N independent typecheck commands (#2341)', () => {
  assert.match(USAGE, /only one --cmd name, "types", joins the reserved/);
  assert.match(USAGE, /combine them/);
});

test('--stamp-status parses with no --cmd and sets stampStatus (#1921)', () => {
  const parsed = parseArgs(['--stamp-status']);
  assert.strictEqual(parsed.stampStatus, true);
  assert.deepStrictEqual(parsed.cmds, []);
  assert.strictEqual(parsed.gitDir, null);
});

test('--git-dir is accepted with --stamp-status and with a run (#1921)', () => {
  assert.strictEqual(parseArgs(['--stamp-status', '--git-dir', '/g']).gitDir, '/g');
  assert.strictEqual(parseArgs(['--cmd', 'tests=node -e 0', '--git-dir', '/g']).gitDir, '/g');
  assert.throws(() => parseArgs(['--git-dir']), UsageError);
});

test('--no-stamp is a boolean flag defaulting to false (#1921)', () => {
  assert.strictEqual(parseArgs(['--cmd', 'tests=node -e 0']).noStamp, false);
  assert.strictEqual(parseArgs(['--cmd', 'tests=node -e 0', '--no-stamp']).noStamp, true);
  assert.strictEqual(parseArgs(['--cmd', 'tests=node -e 0']).stampStatus, false);
});

test('a run without --cmd is still a usage error when --stamp-status is absent (#1921)', () => {
  assert.throws(() => parseArgs(['--no-stamp']), UsageError);
});

test('USAGE names the new flags (#1921)', () => {
  for (const flag of ['--stamp-status', '--no-stamp', '--git-dir']) assert.ok(USAGE.includes(flag), flag);
});

test('--stamp-status and --cmd are mutually exclusive (#1921 final review)', () => {
  assert.throws(() => parseArgs(['--stamp-status', '--cmd', 'tests=node -e 0']), UsageError);
});

test('--scope, --base, and --integration-branch parse as value flags (#1922)', () => {
  const p = parseArgs(['--cmd', 'tests=node -e 0', '--scope', '.claude-tweaks/verify-scope.json', '--base', 'abc', '--integration-branch', 'main']);
  assert.strictEqual(p.scope, '.claude-tweaks/verify-scope.json');
  assert.strictEqual(p.base, 'abc');
  assert.strictEqual(p.integrationBranch, 'main');
  const d = parseArgs(['--cmd', 'tests=node -e 0']);
  assert.strictEqual(d.scope, null); assert.strictEqual(d.base, null); assert.strictEqual(d.integrationBranch, null);
  assert.throws(() => parseArgs(['--cmd', 'tests=x', '--scope']), UsageError);
  for (const flag of ['--scope', '--base', '--integration-branch']) assert.ok(USAGE.includes(flag), flag);
});

test('--base/--integration-branch without --scope is a usage error (#1922 review L12)', () => {
  assert.throws(() => parseArgs(['--cmd', 'tests=x', '--base', 'abc']), UsageError);
  assert.throws(() => parseArgs(['--cmd', 'tests=x', '--integration-branch', 'main']), UsageError);
  // --scope present makes both fine (existing behavior, unaffected).
  assert.doesNotThrow(() => parseArgs(['--cmd', 'tests=x', '--scope', 's.json', '--base', 'abc']));
});

test('--stamp-status rejects --base/--integration-branch (#1922 review L12)', () => {
  assert.throws(() => parseArgs(['--stamp-status', '--base', 'abc']), UsageError);
  assert.throws(() => parseArgs(['--stamp-status', '--integration-branch', 'main']), UsageError);
  // --git-dir stays fine alongside --stamp-status (existing behavior, unaffected).
  assert.doesNotThrow(() => parseArgs(['--stamp-status', '--git-dir', '/g']));
});

// #3002: --scope is now accepted alongside --stamp-status — it names the
// declaration --stamp-status composes the per-suite verdict against.
// --base/--integration-branch stay rejected even with --scope present,
// since --stamp-status never measures a diff.
test('--stamp-status accepts --scope (#3002) but still rejects --base/--integration-branch alongside it', () => {
  const p = parseArgs(['--stamp-status', '--scope', 's.json']);
  assert.strictEqual(p.scope, 's.json');
  assert.throws(() => parseArgs(['--stamp-status', '--scope', 's.json', '--base', 'abc']), UsageError);
  assert.throws(() => parseArgs(['--stamp-status', '--scope', 's.json', '--integration-branch', 'main']), UsageError);
});

test('--changed-files is a read-only mode: no --cmd, no --scope, not with --stamp-status; --base/--integration-branch allowed (#1923)', () => {
  const p = parseArgs(['--changed-files', '--integration-branch', 'main']);
  assert.strictEqual(p.changedFiles, true);
  assert.strictEqual(p.integrationBranch, 'main');
  assert.deepStrictEqual(p.cmds, []);
  assert.strictEqual(parseArgs(['--cmd', 'tests=x']).changedFiles, false);
  assert.throws(() => parseArgs(['--changed-files', '--cmd', 'tests=x']), UsageError);
  assert.throws(() => parseArgs(['--changed-files', '--scope', 's.json']), UsageError);
  assert.throws(() => parseArgs(['--changed-files', '--git-dir', '/g']), UsageError);
  assert.throws(() => parseArgs(['--changed-files', '--stamp-status']), UsageError);
  assert.ok(USAGE.includes('--changed-files'));
});

test('#1928: --run is parsed as a value flag and defaults to null', () => {
  assert.strictEqual(parseArgs(['--cmd', 'tests=node -e 0']).run, null);
  assert.strictEqual(parseArgs(['--run', '/tmp/run-x', '--cmd', 'tests=node -e 0']).run, '/tmp/run-x');
  assert.strictEqual(parseArgs(['--run', '', '--cmd', 'tests=node -e 0']).run, '');
});

test('#1928: --run is a usage error with --stamp-status or --changed-files', () => {
  assert.throws(() => parseArgs(['--stamp-status', '--run', '/tmp/run-x']), UsageError);
  assert.throws(() => parseArgs(['--changed-files', '--run', '/tmp/run-x']), UsageError);
});

test('#2779: --cmd-env attaches KEY=VALUE to the named check only, repeatable, in either argv order', () => {
  const got = parseArgs([
    '--cmd-env', 'foo=MY_VAR=1',
    '--cmd', 'foo=node check.js',
    '--cmd', 'bar=node other.js',
    '--cmd-env', 'foo=OTHER=two',
  ]);
  assert.deepStrictEqual(got.cmds, [
    { name: 'foo', command: 'node check.js', env: { MY_VAR: '1', OTHER: 'two' } },
    { name: 'bar', command: 'node other.js' },
  ]);
});

test('#2779: a --cmd-env VALUE keeps later = signs and may be empty', () => {
  const got = parseArgs(['--cmd', 'foo=x', '--cmd-env', 'foo=OPTS=a=b=c', '--cmd-env', 'foo=EMPTY=']);
  assert.deepStrictEqual(got.cmds[0].env, { OPTS: 'a=b=c', EMPTY: '' });
});

test('#2779: a --cmd-env naming a check no --cmd declares is a UsageError naming the check and the declared set', () => {
  assert.throws(
    () => parseArgs(['--cmd', 'foo=x', '--cmd', 'bar=y', '--cmd-env', 'baz=MY_VAR=1']),
    (err) => err instanceof UsageError
      && /--cmd-env "baz" names no declared --cmd \(declared: foo, bar\)/.test(err.message),
  );
});

test('#2779: malformed --cmd-env values are UsageErrors', () => {
  assert.throws(() => parseArgs(['--cmd', 'foo=x', '--cmd-env', 'foo']), UsageError);
  assert.throws(() => parseArgs(['--cmd', 'foo=x', '--cmd-env', '=MY_VAR=1']), UsageError);
  assert.throws(() => parseArgs(['--cmd', 'foo=x', '--cmd-env', 'foo=MY_VAR']), UsageError);
  assert.throws(() => parseArgs(['--cmd', 'foo=x', '--cmd-env', 'foo==1']), UsageError);
  assert.throws(() => parseArgs(['--cmd', 'foo=x', '--cmd-env', 'foo=MY VAR=1']), UsageError);
  assert.throws(() => parseArgs(['--cmd', 'foo=x', '--cmd-env']), UsageError);
  assert.throws(() => parseArgs(['--cmd', 'foo=x', '--cmd-env', 'foo=A=1', '--cmd-env', 'foo=A=2']), UsageError);
});

test('#2779: --cmd-env is a usage error in the read-only modes, which declare no check', () => {
  assert.throws(() => parseArgs(['--stamp-status', '--cmd-env', 'foo=A=1']), UsageError);
  assert.throws(() => parseArgs(['--changed-files', '--cmd-env', 'foo=A=1']), UsageError);
});

test('#2779: a variable named __proto__ stays plain data', () => {
  const got = parseArgs(['--cmd', 'foo=x', '--cmd-env', 'foo=__proto__=1']);
  assert.ok(Object.prototype.hasOwnProperty.call(got.cmds[0].env, '__proto__'));
  assert.strictEqual(Object.getPrototypeOf(got.cmds[0].env), Object.prototype);
});

test('#2779: without --cmd-env no check carries an env key (unchanged parse shape)', () => {
  const got = parseArgs(['--cmd', 'foo=x', '--cmd', 'bar=y']);
  assert.deepStrictEqual(got.cmds, [{ name: 'foo', command: 'x' }, { name: 'bar', command: 'y' }]);
  for (const c of got.cmds) assert.ok(!('env' in c));
});

test('#2779: USAGE names --cmd-env', () => {
  assert.ok(USAGE.includes('--cmd-env <name>=<KEY=VALUE>'));
});

test('#3063: --cmd-timeout attaches a millisecond value to the named check only, repeatable', () => {
  const got = parseArgs([
    '--cmd-timeout', 'foo=1500',
    '--cmd', 'foo=node check.js',
    '--cmd', 'bar=node other.js',
  ]);
  assert.deepStrictEqual(got.cmds, [
    { name: 'foo', command: 'node check.js', timeout: 1500 },
    { name: 'bar', command: 'node other.js' },
  ]);
});

test('#3063: a --cmd-timeout naming a check no --cmd declares is a UsageError naming the check and the declared set', () => {
  assert.throws(
    () => parseArgs(['--cmd', 'foo=x', '--cmd', 'bar=y', '--cmd-timeout', 'baz=1000']),
    (err) => err instanceof UsageError
      && /--cmd-timeout "baz" names no declared --cmd \(declared: foo, bar\)/.test(err.message),
  );
});

test('#3063: a second --cmd-timeout for the same check is a UsageError', () => {
  assert.throws(() => parseArgs(['--cmd', 'foo=x', '--cmd-timeout', 'foo=100', '--cmd-timeout', 'foo=200']), UsageError);
});

test('#3063: malformed --cmd-timeout values are UsageErrors', () => {
  assert.throws(() => parseArgs(['--cmd', 'foo=x', '--cmd-timeout', 'foo']), UsageError);
  assert.throws(() => parseArgs(['--cmd', 'foo=x', '--cmd-timeout', '=1000']), UsageError);
  assert.throws(() => parseArgs(['--cmd', 'foo=x', '--cmd-timeout', 'foo=0']), UsageError);
  assert.throws(() => parseArgs(['--cmd', 'foo=x', '--cmd-timeout', 'foo=-5']), UsageError);
  assert.throws(() => parseArgs(['--cmd', 'foo=x', '--cmd-timeout', 'foo=1.5']), UsageError);
  assert.throws(() => parseArgs(['--cmd', 'foo=x', '--cmd-timeout', 'foo=abc']), UsageError);
  assert.throws(() => parseArgs(['--cmd', 'foo=x', '--cmd-timeout']), UsageError);
});

test('#3063: --cmd-timeout is a usage error in the read-only modes, which declare no check', () => {
  assert.throws(() => parseArgs(['--stamp-status', '--cmd-timeout', 'foo=1000']), UsageError);
  assert.throws(() => parseArgs(['--changed-files', '--cmd-timeout', 'foo=1000']), UsageError);
});

test('#3063: without --cmd-timeout no check carries a timeout key (unchanged parse shape)', () => {
  const got = parseArgs(['--cmd', 'foo=x', '--cmd', 'bar=y']);
  for (const c of got.cmds) assert.ok(!('timeout' in c));
});

test('AC4.1: --baseline-timeout tests=600000 parses to baselineTimeouts [{name:"tests", ms:600000}]', () => {
  const got = parseArgs(['--cmd', 'tests=x', '--baseline', 'origin/main', '--baseline-cmd', 'tests=node --test {file}', '--baseline-timeout', 'tests=600000']);
  assert.deepStrictEqual(got.baselineTimeouts, [{ name: 'tests', ms: 600000 }]);
  assert.ok(!('baselineTimeouts' in parseArgs(['--cmd', 'tests=x'])));
});

test('--baseline-timeout without --baseline is a usage error', () => {
  assert.throws(() => parseArgs(['--cmd', 'tests=x', '--baseline-timeout', 'tests=1000']), (e) => e instanceof UsageError && e.message === '--baseline-timeout requires --baseline');
  assert.throws(() => parseArgs(['--stamp-status', '--baseline-timeout', 'tests=1000']), UsageError);
});

test('--baseline-timeout naming no --cmd is a usage error', () => {
  assert.throws(
    () => parseArgs(['--cmd', 'tests=x', '--baseline', 'origin/main', '--baseline-cmd', 'tests=t {file}', '--baseline-timeout', 'lint=1000']),
    (e) => e instanceof UsageError && /--baseline-timeout "lint" names no declared --cmd/.test(e.message),
  );
});

test('duplicate --baseline-timeout for one check is a usage error', () => {
  assert.throws(
    () => parseArgs(['--cmd', 'tests=x', '--baseline', 'origin/main', '--baseline-cmd', 'tests=t {file}', '--baseline-timeout', 'tests=1', '--baseline-timeout', 'tests=2']),
    (e) => e instanceof UsageError && /duplicate --baseline-timeout for tests/.test(e.message),
  );
});

test('a non-integer or non-positive --baseline-timeout ms is a usage error', () => {
  for (const bad of ['tests=10m', 'tests=0', 'tests=1.5', 'tests', '=5']) {
    assert.throws(
      () => parseArgs(['--cmd', 'tests=x', '--baseline', 'origin/main', '--baseline-cmd', 'tests=t {file}', '--baseline-timeout', bad]),
      (e) => e instanceof UsageError && /^--baseline-timeout (value must be <check-name>=<ms>|tests must be a positive integer millisecond value), got: /.test(e.message),
      bad,
    );
  }
});

test('#3063: USAGE names --cmd-timeout', () => {
  assert.ok(USAGE.includes('--cmd-timeout <name>=<ms>'));
});

test('#5119: --default-suite-slots parses to a number, null when absent', () => {
  assert.strictEqual(parseArgs(['--cmd', 'foo=x', '--default-suite-slots', '3']).defaultSuiteSlots, 3);
  assert.strictEqual(parseArgs(['--cmd', 'foo=x']).defaultSuiteSlots, null);
});

test('#5119: a --default-suite-slots value other than a positive integer is a UsageError naming the value', () => {
  for (const v of ['0', '-1', 'two', '1.5']) {
    assert.throws(
      () => parseArgs(['--cmd', 'foo=x', '--default-suite-slots', v]),
      (err) => err instanceof UsageError && err.message === `--default-suite-slots must be a positive integer, got: ${v}`,
      v,
    );
  }
});

test('#5119: --default-suite-slots is a usage error in the read-only modes', () => {
  const conflict = (err) => err instanceof UsageError
    && err.message === '--default-suite-slots applies to a check run — not to --stamp-status or --changed-files';
  assert.throws(() => parseArgs(['--stamp-status', '--default-suite-slots', '2']), conflict);
  assert.throws(() => parseArgs(['--changed-files', '--default-suite-slots', '2']), conflict);
});

test('#5119: USAGE names --default-suite-slots', () => {
  assert.ok(USAGE.includes('--default-suite-slots <n>'));
});

test('--baseline with --baseline-cmd parses (#3043)', () => {
  const got = parseArgs(['--cmd', 'tests=npm test', '--baseline', 'origin/main', '--baseline-cmd', 'tests=node --test {file}']);
  assert.strictEqual(got.baseline, 'origin/main');
  assert.deepStrictEqual(got.baselineCmds, [{ name: 'tests', template: 'node --test {file}' }]);
});

test('an empty --baseline (an unset shell variable) is a usage error, never a silent no-adjudication (#3043)', () => {
  assert.throws(() => parseArgs(['--cmd', 'tests=npm test', '--baseline', '', '--baseline-cmd', 'tests=node --test {file}']), /--baseline needs a ref, got an empty value/);
});

test('--baseline without --baseline-cmd is a usage error (#3043)', () => {
  assert.throws(() => parseArgs(['--cmd', 'tests=npm test', '--baseline', 'origin/main']), /--baseline requires at least one --baseline-cmd/);
});

test('--baseline-cmd without --baseline is a usage error (#3043)', () => {
  assert.throws(() => parseArgs(['--cmd', 'tests=npm test', '--baseline-cmd', 'tests=node --test {file}']), /--baseline-cmd requires --baseline/);
});

test('--baseline-cmd naming no --cmd is a usage error (#3043)', () => {
  assert.throws(() => parseArgs(['--cmd', 'tests=npm test', '--baseline', 'x', '--baseline-cmd', 'web=node --test {file}']), /--baseline-cmd "web" names no declared --cmd/);
});

test('--baseline-cmd template without {file} is a usage error (#3043)', () => {
  assert.throws(() => parseArgs(['--cmd', 'tests=npm test', '--baseline', 'x', '--baseline-cmd', 'tests=npm test']), /must contain \{file\}/);
});

test('duplicate --baseline-cmd name is a usage error (#3043)', () => {
  assert.throws(() => parseArgs(['--cmd', 'tests=npm test', '--baseline', 'x', '--baseline-cmd', 'tests=a {file}', '--baseline-cmd', 'tests=b {file}']), /duplicate --baseline-cmd name: tests/);
});

test('--scope: --baseline without --baseline-cmd parses — the declaration retry template is resolved by verify.js (#3511)', () => {
  const got = parseArgs(['--scope', 'd.json', '--integration-branch', 'main', '--baseline', 'origin/main']);
  assert.strictEqual(got.baseline, 'origin/main');
  assert.deepStrictEqual(got.baselineCmds, []);
});
test('--scope: --baseline-cmd naming a suite with no --cmd parses — verify.js checks it against the declaration (#3511)', () => {
  const got = parseArgs(['--scope', 'd.json', '--integration-branch', 'main', '--baseline', 'x', '--baseline-cmd', 'unit=node --test {file}']);
  assert.deepStrictEqual(got.baselineCmds.map((b) => b.name), ['unit']);
});
test('--scope: --baseline-timeout naming a suite with no --cmd parses — verify.js checks it against the declaration (#5685)', () => {
  const got = parseArgs(['--scope', 'd.json', '--integration-branch', 'main', '--baseline', 'x', '--baseline-timeout', 'unit=1000']);
  assert.deepStrictEqual(got.baselineTimeouts, [{ name: 'unit', ms: 1000 }]);
});
test('--scope: --baseline-timeout still rejects a duplicate name (#5685)', () => {
  assert.throws(() => parseArgs(['--scope', 'd.json', '--integration-branch', 'main', '--baseline', 'x', '--baseline-timeout', 'unit=1', '--baseline-timeout', 'unit=2']), /duplicate --baseline-timeout for unit/);
});
test('--scope: a --baseline-cmd template without {file} and a duplicate name are still usage errors (#3511)', () => {
  const s = ['--scope', 'd.json', '--integration-branch', 'main', '--baseline', 'x'];
  assert.throws(() => parseArgs([...s, '--baseline-cmd', 'unit=npm test']), /must contain \{file\}/);
  assert.throws(() => parseArgs([...s, '--baseline-cmd', 'unit=a {file}', '--baseline-cmd', 'unit=b {file}']), /duplicate --baseline-cmd name: unit/);
});
test('USAGE states --baseline-cmd is optional under --scope (#3511)', () => {
  assert.match(USAGE, /under --scope, --baseline-cmd is optional/);
});

test('--baseline and --baseline-cmd are rejected with --stamp-status and --changed-files, by the mode-conflict message (#3043)', () => {
  const conflict = /apply to a check run — not to --stamp-status or --changed-files/;
  assert.throws(() => parseArgs(['--stamp-status', '--baseline', 'x']), conflict);
  assert.throws(() => parseArgs(['--changed-files', '--baseline', 'x']), conflict);
  assert.throws(() => parseArgs(['--stamp-status', '--baseline-cmd', 'tests=node --test {file}']), conflict);
});

test('USAGE names --baseline and --baseline-cmd (#3043)', () => {
  for (const flag of ['--baseline', '--baseline-cmd']) assert.ok(USAGE.includes(flag), flag);
});

test('--no-baseline-fixed parses with --baseline, defaults false, and is named in USAGE (#3313)', () => {
  const on = parseArgs(['--cmd', 'tests=npm test', '--baseline', 'origin/main', '--baseline-cmd', 'tests=node --test {file}', '--no-baseline-fixed']);
  assert.strictEqual(on.noBaselineFixed, true);
  const off = parseArgs(['--cmd', 'tests=npm test', '--baseline', 'origin/main', '--baseline-cmd', 'tests=node --test {file}']);
  assert.strictEqual(off.noBaselineFixed, false);
  assert.ok(USAGE.includes('--no-baseline-fixed'));
});

test('--no-baseline-fixed without --baseline is a usage error, and is rejected in the read-only modes (#3313)', () => {
  assert.throws(() => parseArgs(['--cmd', 'tests=npm test', '--no-baseline-fixed']), /--no-baseline-fixed requires --baseline/);
  const conflict = /apply to a check run — not to --stamp-status or --changed-files/;
  assert.throws(() => parseArgs(['--stamp-status', '--no-baseline-fixed']), conflict);
  assert.throws(() => parseArgs(['--changed-files', '--no-baseline-fixed']), conflict);
});

// #2806 review: splitting parseArgs per mode must not change which UsageError
// wins when argv carries more than one error — the CLI prints that message,
// so the pre-split precedence is part of its behavior. Exact messages pinned.
const throwsExactly = (argv, message) => assert.throws(
  () => parseArgs(argv), (e) => e instanceof UsageError && e.message === message, argv.join(' '));

test('#2806: --stamp-status with --changed-files reports a more specific conflict before "separate modes"', () => {
  throwsExactly(['--stamp-status', '--changed-files', '--cmd', 'foo=x'], '--stamp-status takes no --cmd');
  throwsExactly(['--stamp-status', '--changed-files', '--scope', 's.json'], '--changed-files takes no --scope');
  throwsExactly(['--stamp-status', '--changed-files', '--git-dir', '/g'], '--changed-files takes no --git-dir');
  throwsExactly(['--stamp-status', '--changed-files', '--baseline', 'b'],
    '--baseline/--baseline-cmd apply to a check run — not to --stamp-status or --changed-files');
  throwsExactly(['--stamp-status', '--changed-files'], '--changed-files and --stamp-status are separate modes');
});

test('#2806: a duplicate --cmd-env/--cmd-timeout value wins over a read-only mode\'s "takes no --cmd"', () => {
  throwsExactly(['--stamp-status', '--cmd', 'foo=bar', '--cmd-env', 'foo=KEY=v1', '--cmd-env', 'foo=KEY=v2'],
    'duplicate --cmd-env variable for foo: KEY');
  throwsExactly(['--changed-files', '--cmd', 'foo=bar', '--cmd-timeout', 'foo=1', '--cmd-timeout', 'foo=2'],
    'duplicate --cmd-timeout for foo');
});

test('#2806: in a check run, a duplicate --cmd-timeout wins over an undeclared --cmd-timeout', () => {
  throwsExactly(['--cmd', 'foo=x', '--cmd-timeout', 'foo=100', '--cmd-timeout', 'foo=200', '--cmd-timeout', 'baz=300'],
    'duplicate --cmd-timeout for foo');
});

// #3002
test('--stamp-suite requires --scope in a check run', () => {
  assert.throws(() => parseArgs(['--cmd', 'tests=x', '--stamp-suite']), /--stamp-suite requires --scope/);
  const p = parseArgs(['--cmd', 'tests=x', '--scope', 's.json', '--no-stamp', '--stamp-suite']);
  assert.strictEqual(p.stampSuite, true);
  assert.strictEqual(parseArgs(['--cmd', 'tests=x', '--scope', 's.json']).stampSuite, false);
});

test('--stamp-suite keeps the --cmd floor that --scope alone relaxes (#3022)', () => {
  assert.doesNotThrow(() => parseArgs(['--scope', 's.json']));
  assert.throws(() => parseArgs(['--scope', 's.json', '--stamp-suite']), /--stamp-suite requires at least one --cmd/);
});

test('--stamp-suite without --no-stamp is a usage error — a chunk must never write the full pass stamp', () => {
  assert.throws(
    () => parseArgs(['--cmd', 'tests=x', '--scope', 's.json', '--stamp-suite']),
    /--stamp-suite requires --no-stamp/,
  );
});

test('--stamp-suite with --git-dir is a usage error rather than a silent no-op', () => {
  assert.throws(
    () => parseArgs(['--cmd', 'tests=x', '--scope', 's.json', '--stamp-suite', '--git-dir', '/elsewhere/.git']),
    /--stamp-suite cannot be combined with --git-dir/,
  );
});

test('--stamp-suite is rejected in the two read-only modes', () => {
  assert.throws(() => parseArgs(['--stamp-status', '--scope', 's.json', '--stamp-suite']), /--stamp-suite applies only to a check run/);
  assert.throws(() => parseArgs(['--changed-files', '--stamp-suite']), /--stamp-suite applies only to a check run/);
});

test('USAGE names --stamp-suite (#3002)', () => {
  assert.ok(USAGE.includes('--stamp-suite'));
});

test('#5369: --local parses to local: true on a check run, scoped or not', () => {
  assert.strictEqual(parseArgs(['--cmd', 'tests=npm test', '--local']).local, true);
  assert.strictEqual(parseArgs(['--scope', 'v.json', '--local']).local, true);
});

test('AC4.2: without --local the parsed result carries no local key (#5369)', () => {
  assert.strictEqual(Object.hasOwn(parseArgs(['--cmd', 'tests=npm test']), 'local'), false);
});

test('#5369: --local is a usage error in the read-only modes', () => {
  const conflict = (err) => err instanceof UsageError
    && err.message === '--local applies to a check run — not to --stamp-status or --changed-files';
  assert.throws(() => parseArgs(['--stamp-status', '--local']), conflict);
  assert.throws(() => parseArgs(['--changed-files', '--local']), conflict);
});

test('#5369: USAGE names --local and EXIT_NO_VERDICT is 3', () => {
  assert.ok(USAGE.includes('[--local]'));
  assert.ok(USAGE.includes('note: --local runs every selected suite on this machine and never consults a declared ci source; under a declaration with localRuns "on-request" a CI-declared suite runs here only with it, a --scope run CI cannot answer exits 3 (no verdict yet, never a test failure), under any declaration a --scope run whose HEAD GitHub does not know (head-not-pushed) exits 3 too (#5800), and a run naming a CI-declared suite with neither --scope nor --local exits 2 (#5369).'));
  assert.strictEqual(EXIT_NO_VERDICT, 3);
});
