'use strict';
const { test } = require('node:test');
const assert = require('node:assert');
const path = require('path');
const os = require('os');
const fs = require('fs');
const { scratchDir } = require('../../helpers/tmp-dir');
const { EventEmitter } = require('events');
const { PassThrough } = require('stream');

const {
  runChecks, runOne, killTree, stopTrees, groupAlive, readProcStats, SIGNAL_GRACE_MS,
} = require(path.join(
  __dirname, '..', '..', '..', 'plugin', 'bin', 'lib', 'verify', 'run.js'));

function tmpLogDir() {
  return scratchDir('verify-run-test-');
}

// Fake spawn: records spawn order; each child completes with the scripted
// exit code on the next macrotask unless `manual` — then the test closes it.
function makeFakeSpawn(script) {
  const spawned = [];
  const spawnedOpts = [];
  const children = {};
  function spawnImpl(command, opts) {
    spawned.push(command);
    spawnedOpts.push(opts);
    const child = new EventEmitter();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.kill = () => { child.killed = true; };
    children[command] = child;
    const plan = script[command] || { exit: 0 };
    if (plan.throw) throw new Error(plan.throw);
    if (plan.output) child.stdout.end(plan.output); else child.stdout.end();
    child.stderr.end();
    if (!plan.manual) setImmediate(() => child.emit('close', plan.exit));
    if (plan.error) setImmediate(() => child.emit('error', new Error(plan.error)));
    return child;
  }
  return {
    spawnImpl, spawned, spawnedOpts, children,
  };
}

test('types and lint spawn concurrently; tests waits for both (AC1)', async () => {
  const { spawnImpl, spawned, children } = makeFakeSpawn({
    types: { manual: true }, lint: { manual: true }, tests: { exit: 0 },
  });
  const done = runChecks({
    cmds: [
      { name: 'types', command: 'types' },
      { name: 'lint', command: 'lint' },
      { name: 'tests', command: 'tests' },
    ],
    logDir: tmpLogDir(), spawnImpl,
  });
  await new Promise((r) => setImmediate(r));
  // Both stage-1 checks spawned before either completed; tests not yet spawned.
  assert.deepStrictEqual(spawned.sort(), ['lint', 'types']);
  children.types.emit('close', 0);
  children.lint.emit('close', 0);
  const results = await done;
  assert.strictEqual(spawned.length, 3);
  assert.strictEqual(spawned[2], 'tests', 'tests must spawn only after both stage-1 checks close');
  assert.strictEqual(results.find((r) => r.name === 'tests').exitCode, 0);
});

test('a supplied types failure records tests as skipped: fail-fast (AC1)', async () => {
  const { spawnImpl, spawned } = makeFakeSpawn({ types: { exit: 1 }, lint: { exit: 0 } });
  const results = await runChecks({
    cmds: [
      { name: 'types', command: 'types' },
      { name: 'lint', command: 'lint' },
      { name: 'tests', command: 'tests' },
    ],
    logDir: tmpLogDir(), spawnImpl,
  });
  assert.ok(!spawned.includes('tests'), 'tests must never spawn after a stage-1 failure');
  const tests = results.find((r) => r.name === 'tests');
  assert.deepStrictEqual(tests, { name: 'tests', command: 'tests', skipped: 'fail-fast' });
});

test('tests alone starts immediately (AC1 partial set)', async () => {
  const { spawnImpl, spawned } = makeFakeSpawn({ t: { exit: 0 } });
  const results = await runChecks({
    cmds: [{ name: 'tests', command: 't' }], logDir: tmpLogDir(), spawnImpl,
  });
  assert.deepStrictEqual(spawned, ['t']);
  assert.strictEqual(results[0].exitCode, 0);
});

test('lint+tests without types: lint failure skips tests (AC1 partial set)', async () => {
  const { spawnImpl, spawned } = makeFakeSpawn({ lint: { exit: 2 } });
  const results = await runChecks({
    cmds: [{ name: 'lint', command: 'lint' }, { name: 'tests', command: 'tests' }],
    logDir: tmpLogDir(), spawnImpl,
  });
  assert.ok(!spawned.includes('tests'));
  assert.strictEqual(results.find((r) => r.name === 'tests').skipped, 'fail-fast');
});

test('unknown names run serially after known stages, in argv order (AC9)', async () => {
  const { spawnImpl, spawned } = makeFakeSpawn({});
  await runChecks({
    cmds: [
      { name: 'smoke', command: 'smoke' },
      { name: 'types', command: 'types' },
      { name: 'e2e', command: 'e2e' },
      { name: 'tests', command: 'tests' },
    ],
    logDir: tmpLogDir(), spawnImpl,
  });
  assert.deepStrictEqual(spawned, ['types', 'tests', 'smoke', 'e2e']);
});

test('unknown checks are skipped when an earlier check failed, including a preceding unknown (AC9)', async () => {
  const { spawnImpl, spawned } = makeFakeSpawn({ smoke: { exit: 3 } });
  const results = await runChecks({
    cmds: [
      { name: 'tests', command: 'tests' },
      { name: 'smoke', command: 'smoke' },
      { name: 'e2e', command: 'e2e' },
    ],
    logDir: tmpLogDir(), spawnImpl,
  });
  assert.ok(!spawned.includes('e2e'));
  assert.strictEqual(results.find((r) => r.name === 'e2e').skipped, 'fail-fast');
  assert.strictEqual(results.find((r) => r.name === 'smoke').exitCode, 3);
});

test('continueSuitesAfterFailure: a failing tests no longer skips a later unknown check, a failing lint still skips both; off, today\'s skip stands (#3511)', async () => {
  const cmds = [
    { name: 'lint', command: 'lint' },
    { name: 'tests', command: 'tests' },
    { name: 'smoke', command: 'smoke' },
  ];
  // Option on, failing tests: the later suite still runs.
  const on = makeFakeSpawn({ tests: { exit: 1 } });
  const onResults = await runChecks({
    cmds, logDir: tmpLogDir(), spawnImpl: on.spawnImpl, continueSuitesAfterFailure: true,
  });
  assert.deepStrictEqual(on.spawned, ['lint', 'tests', 'smoke']);
  assert.strictEqual(onResults.find((r) => r.name === 'smoke').skipped, undefined);
  assert.strictEqual(onResults.find((r) => r.name === 'tests').exitCode, 1);
  // Option on, failing lint (stage 1): both suites are still skipped.
  const lintFail = makeFakeSpawn({ lint: { exit: 2 } });
  const lintResults = await runChecks({
    cmds, logDir: tmpLogDir(), spawnImpl: lintFail.spawnImpl, continueSuitesAfterFailure: true,
  });
  assert.deepStrictEqual(lintFail.spawned, ['lint']);
  assert.strictEqual(lintResults.find((r) => r.name === 'tests').skipped, 'fail-fast');
  assert.strictEqual(lintResults.find((r) => r.name === 'smoke').skipped, 'fail-fast');
  // Option off (the default): a failing tests skips the later suite, as before.
  const off = makeFakeSpawn({ tests: { exit: 1 } });
  const offResults = await runChecks({ cmds, logDir: tmpLogDir(), spawnImpl: off.spawnImpl });
  assert.deepStrictEqual(off.spawned, ['lint', 'tests']);
  assert.strictEqual(offResults.find((r) => r.name === 'smoke').skipped, 'fail-fast');
});

test('a throwing spawnImpl records a failed check with spawnError, never a silent skip (AC6)', async () => {
  const { spawnImpl } = makeFakeSpawn({ bad: { throw: 'ENOENT: no such command' } });
  const results = await runChecks({
    cmds: [{ name: 'tests', command: 'bad' }], logDir: tmpLogDir(), spawnImpl,
  });
  assert.strictEqual(results[0].exitCode, null);
  assert.ok(results[0].spawnError.includes('ENOENT'));
});

test('a child error event records a failed check with spawnError (AC6)', async () => {
  const { spawnImpl } = makeFakeSpawn({ bad: { manual: true, error: 'spawn failure' } });
  const results = await runChecks({
    cmds: [{ name: 'tests', command: 'bad' }], logDir: tmpLogDir(), spawnImpl,
  });
  assert.strictEqual(results[0].exitCode, null);
  assert.ok(results[0].spawnError.includes('spawn failure'));
});

test('spawn error in stage 1 fail-fasts downstream stages like any failure', async () => {
  const { spawnImpl, spawned } = makeFakeSpawn({ types: { throw: 'ENOENT' } });
  const results = await runChecks({
    cmds: [{ name: 'types', command: 'types' }, { name: 'tests', command: 'tests' }],
    logDir: tmpLogDir(), spawnImpl,
  });
  assert.ok(!spawned.includes('tests'));
  assert.strictEqual(results.find((r) => r.name === 'tests').skipped, 'fail-fast');
});

test('check output lands in its own {name}.log under logDir (AC2 capture half)', async () => {
  const logDir = tmpLogDir();
  const { spawnImpl } = makeFakeSpawn({ t: { exit: 0, output: 'hello from the check\n' } });
  const results = await runChecks({
    cmds: [{ name: 'tests', command: 't' }], logDir, spawnImpl,
  });
  assert.strictEqual(results[0].logPath, path.join(logDir, 'tests.log'));
  assert.strictEqual(fs.readFileSync(results[0].logPath, 'utf8'), 'hello from the check\n');
});

test('a log-open failure (unwritable logDir) records a failed check with spawnError, never a crash', async () => {
  // manual: true means the fake child never closes on its own — the only way
  // this promise can resolve is via the log-open failure path. If that path
  // is missing/broken, this test hangs instead of racing to a false pass
  // against the fake spawn's close event.
  const { spawnImpl } = makeFakeSpawn({ t: { manual: true } });
  // logDir itself doesn't exist (and its parent isn't created either), so
  // opening the log file fails (ENOENT).
  const logDir = path.join(tmpLogDir(), 'does-not-exist', 'nested');
  const results = await runChecks({
    cmds: [{ name: 'tests', command: 't' }], logDir, spawnImpl,
  });
  assert.strictEqual(results[0].exitCode, null);
  assert.strictEqual(typeof results[0].spawnError, 'string');
  assert.ok(results[0].spawnError.length > 0);
});

test('a child.stdout stream error records a failed check without crashing the process (security)', async () => {
  const logDir = tmpLogDir();
  function spawnImpl() {
    const child = new EventEmitter();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.kill = () => { child.killed = true; };
    setImmediate(() => child.stdout.emit('error', new Error('stream broke')));
    return child;
  }
  const results = await runChecks({
    cmds: [{ name: 'tests', command: 't' }], logDir, spawnImpl,
  });
  assert.strictEqual(results[0].exitCode, null);
  assert.ok(results[0].spawnError.includes('stream broke'));
});

test('a log-open failure spawns nothing, so no child is left orphaned (security, #5119)', async () => {
  const { spawnImpl, spawned } = makeFakeSpawn({ t: { manual: true } });
  const logDir = path.join(tmpLogDir(), 'does-not-exist', 'nested');
  const results = await runChecks({
    cmds: [{ name: 'tests', command: 't' }], logDir, spawnImpl,
  });
  assert.deepStrictEqual(spawned, []);
  assert.strictEqual(results[0].exitCode, null);
});

test('a real child writes straight to its log descriptor — no stdout/stderr pipe to fill while a signal grace blocks the loop (#5119)', async () => {
  const logDir = tmpLogDir();
  let child = null;
  const spawnImpl = (cmd, opts) => { child = require('child_process').spawn(cmd, opts); return child; };
  // 200 KiB on stdout, more than any platform's pipe buffer, then one stderr line.
  const script = "process.stdout.write('x'.repeat(200*1024));process.stderr.write('done')";
  const r = await runOne({
    name: 'tests', command: `"${process.execPath}" -e "${script}"`, logDir, spawnImpl, now: Date.now,
  });
  assert.strictEqual(r.exitCode, 0);
  assert.strictEqual(child.stdout, null, 'stdout is the log descriptor, not a pipe');
  assert.strictEqual(child.stderr, null, 'stderr is the log descriptor, not a pipe');
  assert.strictEqual(fs.readFileSync(r.logPath, 'utf8'), `${'x'.repeat(200 * 1024)}done`);
});

test('a failed tests check is handed to the retry hook, and a hook that returns exitCode 0 un-skips the checks behind it (#1925)', async () => {
  const { spawnImpl } = makeFakeSpawn({ 'run-tests': { exit: 1 }, 'run-other': { exit: 0 } });
  const seen = [];
  const retry = async (result, ctx) => {
    seen.push({ name: result.name, hasLogDir: typeof ctx.logDir === 'string', hasSpawn: typeof ctx.spawnImpl === 'function' });
    return { ...result, exitCode: 0, flakyRetried: ['tests/a.test.js'] };
  };
  const results = await runChecks({
    cmds: [{ name: 'tests', command: 'run-tests' }, { name: 'other', command: 'run-other' }],
    logDir: tmpLogDir(), spawnImpl, now: Date.now, retry,
  });
  assert.deepStrictEqual(seen, [{ name: 'tests', hasLogDir: true, hasSpawn: true }]);
  assert.strictEqual(results[0].exitCode, 0);
  assert.deepStrictEqual(results[0].flakyRetried, ['tests/a.test.js']);
  assert.strictEqual(results[1].exitCode, 0, 'other ran instead of being fail-fast skipped');
});

test('the retry hook is never called for types or lint, and a hook that keeps the failure keeps fail-fast (#1925 AC7)', async () => {
  const { spawnImpl } = makeFakeSpawn({ 'run-lint': { exit: 1 }, 'run-tests': { exit: 0 } });
  const seen = [];
  const retry = async (result) => { seen.push(result.name); return result; };
  const results = await runChecks({
    cmds: [{ name: 'lint', command: 'run-lint' }, { name: 'tests', command: 'run-tests' }],
    logDir: tmpLogDir(), spawnImpl, now: Date.now, retry,
  });
  assert.deepStrictEqual(seen, []);
  assert.strictEqual(results[1].skipped, 'fail-fast');
});

test('runOne is exported for retry spawns and records its log under logDir (#1925)', async () => {
  const { spawnImpl } = makeFakeSpawn({ 'run-x': { exit: 0, output: 'hi\n' } });
  const logDir = tmpLogDir();
  const r = await runOne({ name: 'tests-retry-tests-a.test.js-1', command: 'run-x', logDir, spawnImpl, now: Date.now });
  assert.strictEqual(r.exitCode, 0);
  assert.strictEqual(path.basename(r.logPath), 'tests-retry-tests-a.test.js-1.log');
  assert.strictEqual(fs.readFileSync(r.logPath, 'utf8'), 'hi\n');
});

test('runOne passes cwd through to spawnImpl when given (#2376)', async () => {
  const { spawnImpl, spawnedOpts } = makeFakeSpawn({ 'run-x': { exit: 0 } });
  await runOne({
    name: 'tests', command: 'run-x', logDir: tmpLogDir(), spawnImpl, now: Date.now, cwd: '/repo/packages/app',
  });
  assert.strictEqual(spawnedOpts[0].shell, true);
  assert.strictEqual(spawnedOpts[0].cwd, '/repo/packages/app');
  // The #1837 NO_COLOR/FORCE_COLOR env is set on every spawn regardless of cwd —
  // a property-only check rather than deepStrictEqual against the whole opts
  // object, since env spreads ...process.env and can't be pinned literally.
  assert.strictEqual(spawnedOpts[0].env.NO_COLOR, '1');
  assert.strictEqual(spawnedOpts[0].env.FORCE_COLOR, '0');
});

test('runOne omits cwd from spawn options when not given, unchanged from before #2376', async () => {
  const { spawnImpl, spawnedOpts } = makeFakeSpawn({ 'run-x': { exit: 0 } });
  await runOne({
    name: 'tests', command: 'run-x', logDir: tmpLogDir(), spawnImpl, now: Date.now,
  });
  assert.strictEqual(spawnedOpts[0].shell, true);
  assert.ok(!('cwd' in spawnedOpts[0]));
});

test('runChecks forwards cwd to every spawned check (#2376)', async () => {
  const { spawnImpl, spawnedOpts } = makeFakeSpawn({ types: { exit: 0 }, lint: { exit: 0 }, tests: { exit: 0 } });
  await runChecks({
    cmds: [
      { name: 'types', command: 'types' },
      { name: 'lint', command: 'lint' },
      { name: 'tests', command: 'tests' },
    ],
    logDir: tmpLogDir(), spawnImpl, cwd: '/repo/packages/app',
  });
  for (const opts of spawnedOpts) {
    assert.strictEqual(opts.shell, true);
    assert.strictEqual(opts.cwd, '/repo/packages/app');
  }
});

test('runOne spawns the child with NO_COLOR=1 and FORCE_COLOR=0 merged into process.env (#1837)', async () => {
  const { spawnImpl, spawnedOpts } = makeFakeSpawn({ 'run-x': { exit: 0 } });
  await runOne({
    name: 'tests', command: 'run-x', logDir: tmpLogDir(), spawnImpl, now: Date.now,
  });
  assert.strictEqual(spawnedOpts[0].env.NO_COLOR, '1');
  assert.strictEqual(spawnedOpts[0].env.FORCE_COLOR, '0');
  // The rest of process.env still rides along (e.g. PATH), unchanged.
  assert.strictEqual(spawnedOpts[0].env.PATH, process.env.PATH);
});

test('runOne never overrides a caller-set NO_COLOR/FORCE_COLOR value (#1837)', async () => {
  const priorNoColor = process.env.NO_COLOR;
  const priorForceColor = process.env.FORCE_COLOR;
  process.env.NO_COLOR = '0';
  process.env.FORCE_COLOR = '1';
  try {
    const { spawnImpl, spawnedOpts } = makeFakeSpawn({ 'run-x': { exit: 0 } });
    await runOne({
      name: 'tests', command: 'run-x', logDir: tmpLogDir(), spawnImpl, now: Date.now,
    });
    assert.strictEqual(spawnedOpts[0].env.NO_COLOR, '0');
    assert.strictEqual(spawnedOpts[0].env.FORCE_COLOR, '1');
  } finally {
    if (priorNoColor === undefined) delete process.env.NO_COLOR; else process.env.NO_COLOR = priorNoColor;
    if (priorForceColor === undefined) delete process.env.FORCE_COLOR; else process.env.FORCE_COLOR = priorForceColor;
  }
});

test('runOne merges a check env into the spawn env option, over the inherited environment, leaving the command string alone (#2779)', async () => {
  const prior = process.env.VERIFY_RUN_TEST_INHERITED;
  process.env.VERIFY_RUN_TEST_INHERITED = 'inherited';
  try {
    const { spawnImpl, spawned, spawnedOpts } = makeFakeSpawn({ 'run-x': { exit: 0 } });
    await runOne({
      name: 'foo', command: 'run-x', logDir: tmpLogDir(), spawnImpl, now: Date.now,
      env: { MY_VAR: '1', VERIFY_RUN_TEST_INHERITED: 'overridden' },
    });
    // Delivered through child_process's `env` option, not shell syntax.
    assert.deepStrictEqual(spawned, ['run-x']);
    assert.strictEqual(spawnedOpts[0].env.MY_VAR, '1');
    assert.strictEqual(spawnedOpts[0].env.VERIFY_RUN_TEST_INHERITED, 'overridden');
    // Merged with, not a replacement for, the inherited environment.
    assert.strictEqual(spawnedOpts[0].env.PATH, process.env.PATH);
    assert.strictEqual(spawnedOpts[0].env.NO_COLOR, process.env.NO_COLOR === undefined ? '1' : process.env.NO_COLOR);
  } finally {
    if (prior === undefined) delete process.env.VERIFY_RUN_TEST_INHERITED; else process.env.VERIFY_RUN_TEST_INHERITED = prior;
  }
});

test('runOne on win32 drops an inherited case variant of a check env name, so the check value is the one the child gets (#2779)', async () => {
  // Windows env names are case-insensitive and spawn keeps only the
  // lexicographically first of two case variants — an inherited upper-case
  // name would otherwise beat the check's own lower-case spelling.
  const prior = process.env.VERIFY_RUN_TEST_CASEVAR;
  process.env.VERIFY_RUN_TEST_CASEVAR = 'inherited';
  try {
    const win = makeFakeSpawn({ 'run-x': { exit: 0 } });
    await runOne({
      name: 'foo', command: 'run-x', logDir: tmpLogDir(), spawnImpl: win.spawnImpl, now: Date.now,
      env: { verify_run_test_casevar: 'mine' }, platform: 'win32',
    });
    assert.strictEqual(win.spawnedOpts[0].env.verify_run_test_casevar, 'mine');
    assert.ok(!('VERIFY_RUN_TEST_CASEVAR' in win.spawnedOpts[0].env));
    // Every other inherited name is untouched.
    assert.strictEqual(win.spawnedOpts[0].env.PATH, process.env.PATH);

    // Elsewhere names are case-sensitive: both spellings are distinct variables.
    const posix = makeFakeSpawn({ 'run-x': { exit: 0 } });
    await runOne({
      name: 'foo', command: 'run-x', logDir: tmpLogDir(), spawnImpl: posix.spawnImpl, now: Date.now,
      env: { verify_run_test_casevar: 'mine' }, platform: 'linux',
    });
    assert.strictEqual(posix.spawnedOpts[0].env.verify_run_test_casevar, 'mine');
    assert.strictEqual(posix.spawnedOpts[0].env.VERIFY_RUN_TEST_CASEVAR, 'inherited');
  } finally {
    if (prior === undefined) delete process.env.VERIFY_RUN_TEST_CASEVAR; else process.env.VERIFY_RUN_TEST_CASEVAR = prior;
  }
});

test('runChecks gives each check only its own env; a check without one spawns exactly as before (#2779)', async () => {
  const { spawnImpl, spawned, spawnedOpts } = makeFakeSpawn({ 'cmd-foo': { exit: 0 }, 'cmd-bar': { exit: 0 } });
  const results = await runChecks({
    cmds: [
      { name: 'foo', command: 'cmd-foo', env: { MY_VAR: '1' } },
      { name: 'bar', command: 'cmd-bar' },
    ],
    logDir: tmpLogDir(), spawnImpl,
  });
  const optsOf = (command) => spawnedOpts[spawned.indexOf(command)];
  assert.strictEqual(optsOf('cmd-foo').env.MY_VAR, '1');
  assert.ok(!('MY_VAR' in optsOf('cmd-bar').env));
  // The --cmd-only spawn is byte-for-byte the pre-flag options object, plus
  // #5119's stdio: stdout and stderr are the log file's own descriptor.
  const { stdio, ...rest } = optsOf('cmd-bar');
  assert.deepStrictEqual(rest, { shell: true, env: { NO_COLOR: '1', FORCE_COLOR: '0', ...process.env }, windowsHide: true });
  assert.strictEqual(stdio[0], 'pipe');
  assert.ok(Number.isInteger(stdio[1]) && stdio[1] === stdio[2], `stdout and stderr share one descriptor: ${stdio}`);
  // The env map never leaks into a recorded result (and so never into report.json).
  for (const r of results) assert.ok(!('env' in r));
});

test('runOne kills a hung child and records {timedOut:true, exitCode:null} on expiry (#3063 AC1)', async () => {
  const { spawnImpl, children } = makeFakeSpawn({ hang: { manual: true } });
  const result = await runOne({
    name: 'tests', command: 'hang', logDir: tmpLogDir(), spawnImpl, now: Date.now, timeout: 20,
  });
  assert.strictEqual(result.exitCode, null);
  assert.strictEqual(result.timedOut, true);
  assert.strictEqual(typeof result.durationMs, 'number');
  // killTree's fallback branch (the fake child has no numeric .pid) calls
  // child.kill('SIGKILL'), which the fake records as `killed`.
  assert.strictEqual(children.hang.killed, true, 'the hung child must be killed on timeout');
});

test('runOne never times out a check that finishes before its timeout, and clears the timer (#3063)', async () => {
  const { spawnImpl } = makeFakeSpawn({ x: { exit: 0 } });
  const result = await runOne({
    name: 'tests', command: 'x', logDir: tmpLogDir(), spawnImpl, now: Date.now, timeout: 1000,
  });
  assert.strictEqual(result.exitCode, 0);
  assert.strictEqual(result.timedOut, undefined);
});

test('runOne without a timeout is unaffected — no detached option, never times out (unchanged from before #3063)', async () => {
  const { spawnImpl, spawnedOpts } = makeFakeSpawn({ x: { exit: 0 } });
  const result = await runOne({
    name: 'tests', command: 'x', logDir: tmpLogDir(), spawnImpl, now: Date.now,
  });
  assert.strictEqual(result.timedOut, undefined);
  assert.ok(!('detached' in spawnedOpts[0]));
});

test('runOne adds detached:true to spawn opts only when a timeout is set, and never on win32 (#3063)', async () => {
  const posix = makeFakeSpawn({ x: { exit: 0 } });
  await runOne({
    name: 'tests', command: 'x', logDir: tmpLogDir(), spawnImpl: posix.spawnImpl, now: Date.now, timeout: 5000, platform: 'linux',
  });
  assert.strictEqual(posix.spawnedOpts[0].detached, true);

  const win = makeFakeSpawn({ x: { exit: 0 } });
  await runOne({
    name: 'tests', command: 'x', logDir: tmpLogDir(), spawnImpl: win.spawnImpl, now: Date.now, timeout: 5000, platform: 'win32',
  });
  assert.ok(!('detached' in win.spawnedOpts[0]));
});

test('runOne with track adds the child while it runs and removes it on close (#5119)', async () => {
  const { spawnImpl, children } = makeFakeSpawn({ x: { manual: true } });
  const track = new Set();
  const done = runOne({
    name: 'tests', command: 'x', logDir: tmpLogDir(), spawnImpl, now: Date.now, track,
  });
  assert.deepStrictEqual([...track], [children.x], 'tracked from spawn');
  children.x.emit('close', 0);
  await done;
  assert.strictEqual(track.size, 0, 'removed once it settles');
});

test('a tracked child is spawned detached on POSIX, never on win32; runChecks forwards track to every spawn (#5119)', async () => {
  const posix = makeFakeSpawn({ x: { exit: 0 } });
  await runOne({
    name: 'tests', command: 'x', logDir: tmpLogDir(), spawnImpl: posix.spawnImpl, now: Date.now, track: new Set(), platform: 'linux',
  });
  assert.strictEqual(posix.spawnedOpts[0].detached, true);

  const win = makeFakeSpawn({ x: { exit: 0 } });
  await runOne({
    name: 'tests', command: 'x', logDir: tmpLogDir(), spawnImpl: win.spawnImpl, now: Date.now, track: new Set(), platform: 'win32',
  });
  assert.ok(!('detached' in win.spawnedOpts[0]));

  const all = makeFakeSpawn({ types: { exit: 0 }, tests: { exit: 1 } });
  const track = new Set();
  let retryTrack = null;
  await runChecks({
    cmds: [{ name: 'types', command: 'types' }, { name: 'tests', command: 'tests' }],
    logDir: tmpLogDir(), spawnImpl: all.spawnImpl, track,
    retry: async (r, ctx) => { retryTrack = ctx.track; return r; },
  });
  const expected = process.platform === 'win32' ? undefined : true;
  assert.deepStrictEqual(all.spawnedOpts.map((o) => o.detached), [expected, expected], 'every check spawn is tracked');
  assert.strictEqual(retryTrack, track, 'the retry hook gets the same set');
  assert.strictEqual(track.size, 0);
});

test('runChecks without track spawns exactly as before — no detached option (#5119)', async () => {
  const { spawnImpl, spawnedOpts } = makeFakeSpawn({ tests: { exit: 0 } });
  await runChecks({ cmds: [{ name: 'tests', command: 'tests' }], logDir: tmpLogDir(), spawnImpl });
  assert.ok(!('detached' in spawnedOpts[0]));
});

test('runChecks forwards a per-check timeout to runOne so a hung check times out (#3063)', async () => {
  const { spawnImpl } = makeFakeSpawn({ hang: { manual: true }, ok: { exit: 0 } });
  const results = await runChecks({
    cmds: [{ name: 'tests', command: 'hang', timeout: 20 }, { name: 'later', command: 'ok' }],
    logDir: tmpLogDir(), spawnImpl,
  });
  const tests = results.find((r) => r.name === 'tests');
  assert.strictEqual(tests.exitCode, null);
  assert.strictEqual(tests.timedOut, true);
  // fail-fast still applies to a timed-out "tests" the same as any other failure.
  assert.strictEqual(results.find((r) => r.name === 'later').skipped, 'fail-fast');
});

test('killTree kills the POSIX process group via a negative pid', () => {
  const calls = [];
  killTree({ pid: 4242, kill: () => { calls.push('plain-kill'); } }, {
    platform: 'linux', kill: (pid, sig) => calls.push([pid, sig]),
  });
  assert.deepStrictEqual(calls, [[-4242, 'SIGKILL']]);
});

test('killTree uses taskkill /pid <pid> /T /F on win32', () => {
  const calls = [];
  killTree({ pid: 4242, kill: () => { calls.push('plain-kill'); } }, {
    platform: 'win32', execImpl: (cmd, args) => calls.push([cmd, args]),
  });
  assert.deepStrictEqual(calls, [['taskkill', ['/pid', '4242', '/T', '/F']]]);
});

test('killTree falls back to child.kill("SIGKILL") when the primary kill throws, or the child has no numeric pid', () => {
  let fellBack = null;
  killTree({ pid: 4242, kill: (sig) => { fellBack = sig; } }, {
    platform: 'linux', kill: () => { throw new Error('ESRCH'); },
  });
  assert.strictEqual(fellBack, 'SIGKILL');

  fellBack = null;
  killTree({ pid: undefined, kill: (sig) => { fellBack = sig; } }, { platform: 'linux' });
  assert.strictEqual(fellBack, 'SIGKILL');
});

test('killTree is a no-op, never throws, when given no child', () => {
  assert.doesNotThrow(() => killTree(null, {}));
});

// A fake process table for stopTrees: `kill(-pgid, 0)` throws ESRCH once a group is gone.
function fakeGroups(live) {
  const calls = [];
  const kill = (pid, sig) => {
    calls.push([pid, sig]);
    if (!live.has(pid)) throw Object.assign(new Error('kill ESRCH'), { code: 'ESRCH' });
    if (sig === 'SIGKILL') live.delete(pid);
  };
  return { calls, kill };
}

test('stopTrees forwards the signal to each group, polls through the grace, then SIGKILLs only the groups still alive (#5119)', () => {
  assert.strictEqual(SIGNAL_GRACE_MS, 5000);
  const live = new Set([-1001, -1002]);
  const { calls, kill } = fakeGroups(live);
  let sleeps = 0;
  const sleep = (ms) => {
    assert.strictEqual(ms, 100);
    sleeps += 1;
    if (sleeps === 2) live.delete(-1001); // this group's own teardown finishes inside the grace
  };
  const gone = { pid: 1003 }; // exited before the signal: its forward hits ESRCH
  const logged = [];
  stopTrees(new Set([{ pid: 1001 }, { pid: 1002 }, gone]), 'SIGTERM', {
    platform: 'linux', kill, sleep, graceMs: 500, pollMs: 100, procStats: () => null, log: (l) => logged.push(l),
  });
  assert.deepStrictEqual(calls.filter(([, sig]) => sig === 'SIGTERM'), [[-1001, 'SIGTERM'], [-1002, 'SIGTERM'], [-1003, 'SIGTERM']]);
  assert.deepStrictEqual(calls.filter(([, sig]) => sig === 'SIGKILL'), [[-1002, 'SIGKILL']]);
  assert.strictEqual(sleeps, 5, 'the grace is polled to its end while a group lives (unreadable /proc keeps the probe answer)');
  assert.deepStrictEqual(logged, ['verify.js: SIGTERM sent — waiting up to 0.5s for 2 check process group(s) to finish their teardown before killing them\n'],
    'the grace announces itself once, naming what it waits on and the bound');
});

test('stopTrees stops polling once every group is gone (#5119)', () => {
  const live = new Set([-1001]);
  const { calls, kill } = fakeGroups(live);
  let sleeps = 0;
  stopTrees([{ pid: 1001 }], 'SIGINT', {
    platform: 'darwin', kill, sleep: () => { sleeps += 1; live.delete(-1001); }, graceMs: 5000, pollMs: 100, log: () => {},
  });
  assert.strictEqual(sleeps, 1);
  assert.deepStrictEqual(calls.filter(([, sig]) => sig === 'SIGKILL'), []);
});

test('stopTrees on Linux ends the grace once a group holds only zombies, though the probe still answers (#5119)', () => {
  // The probe never throws: an exited, unreaped leader keeps the group visible to kill(-pgid, 0).
  const { calls, kill } = fakeGroups(new Set([-1001, -1002]));
  let table = [
    { pgrp: 1001, state: 'S' }, { pgrp: 1001, state: 'Z' }, { pgrp: 1002, state: 'R' }, { pgrp: 7, state: 'S' },
  ];
  let sleeps = 0;
  const sleep = () => {
    sleeps += 1;
    if (sleeps === 1) table = [{ pgrp: 1001, state: 'Z' }, { pgrp: 1002, state: 'Z' }, { pgrp: 7, state: 'S' }];
  };
  stopTrees([{ pid: 1001 }, { pid: 1002 }], 'SIGINT', {
    platform: 'linux', kill, sleep, graceMs: 5000, pollMs: 100, procStats: () => table, log: () => {},
  });
  assert.strictEqual(sleeps, 1, 'the zombie-only groups count as gone at the next poll');
  assert.deepStrictEqual(calls.filter(([, sig]) => sig === 'SIGKILL'), [], 'nothing left to kill');
});

test('stopTrees never announces a grace when no group outlives the signal (#5119)', () => {
  const logged = [];
  stopTrees([{ pid: 1001 }], 'SIGTERM', {
    platform: 'linux', kill: fakeGroups(new Set()).kill, sleep: () => {}, procStats: () => [], log: (l) => logged.push(l),
  });
  assert.deepStrictEqual(logged, []);
});

test('groupAlive: any probe throw counts as gone — EPERM (macOS, a group of only unreaped zombies) as well as ESRCH (#5119)', () => {
  const eperm = () => { throw Object.assign(new Error('kill EPERM'), { code: 'EPERM' }); };
  assert.strictEqual(groupAlive(1001, eperm), false);
  assert.strictEqual(groupAlive(1001, eperm, [{ pgrp: 1001, state: 'S' }]), false, 'the probe decides first');
  const ok = () => {};
  assert.strictEqual(groupAlive(1001, ok), true, 'no /proc stats: the probe answer stands');
  assert.strictEqual(groupAlive(1001, ok, []), true, 'stats naming no member keep the probe answer');
  assert.strictEqual(groupAlive(1001, ok, [{ pgrp: 1001, state: 'Z' }]), false);
  assert.strictEqual(groupAlive(1001, ok, [{ pgrp: 1001, state: 'Z' }, { pgrp: 1001, state: 'D' }]), true);
});

test('readProcStats reads state and pgrp after the last ")" of each /proc/<pid>/stat, and null when /proc is unreadable (#5119)', () => {
  const files = {
    '/proc/12/stat': '12 (a) b) c) Z 1 1001 1001 0 -1\n',
    '/proc/13/stat': '13 (node) S 12 1001 1001 0 -1\n',
  };
  const fakeFs = {
    readdirSync: () => ['12', '13', '14', 'self', 'net'],
    readFileSync: (p) => {
      if (!(p in files)) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' }); // 14 exited mid-scan
      return files[p];
    },
  };
  assert.deepStrictEqual(readProcStats(fakeFs), [{ state: 'Z', pgrp: 1001 }, { state: 'S', pgrp: 1001 }]);
  assert.strictEqual(readProcStats({ readdirSync: () => { throw new Error('ENOENT'); } }), null);
});

test('stopTrees on win32 runs taskkill at once — no signal to forward, no grace (#5119)', () => {
  const calls = [];
  stopTrees([{ pid: 4242 }], 'SIGTERM', {
    platform: 'win32', kill: (...a) => calls.push(['kill', ...a]), execImpl: (cmd, args) => calls.push([cmd, args]), sleep: () => calls.push('sleep'),
  });
  assert.deepStrictEqual(calls, [['taskkill', ['/pid', '4242', '/T', '/F']]]);
});

// ---- #6627 measurement seam -------------------------------------------------

const POSIX_ONLY = process.platform === 'win32' ? { skip: 'POSIX shell only' } : {};
const SHELL = () => '/bin/sh';
// A script that answers every command (the measured one is a wrapped string).
const anyCommand = (plan) => new Proxy({}, { get: () => plan });

test('AC3.1: with no POSIX shell the check still runs unwrapped, passes or fails as before, cost is unavailable (#6627)', async () => {
  for (const exit of [0, 1]) {
    const { spawnImpl, spawned } = makeFakeSpawn({ 'npm test': { exit } });
    const result = await runOne({
      name: 'tests', command: 'npm test', logDir: tmpLogDir(), spawnImpl, now: Date.now, measure: { findShell: () => null },
    });
    assert.strictEqual(spawned[0], 'npm test');
    assert.strictEqual(result.exitCode, exit);
    assert.strictEqual(result.command, 'npm test');
    assert.deepStrictEqual(result.cost, { unavailable: 'no POSIX shell' });
  }
});

test('measure null: the original command is spawned and the result has no cost key (#6627)', async () => {
  const { spawnImpl, spawned } = makeFakeSpawn({});
  const result = await runOne({
    name: 'tests', command: 'npm test', logDir: tmpLogDir(), spawnImpl, now: Date.now, measure: null,
  });
  assert.strictEqual(spawned[0], 'npm test');
  assert.ok(!('cost' in result));
});

test('measure on win32 leaves the command unwrapped even when a shell is found (#6627)', async () => {
  const { spawnImpl, spawned } = makeFakeSpawn({});
  const result = await runOne({
    name: 'tests', command: 'npm test', logDir: tmpLogDir(), spawnImpl, now: Date.now, measure: { platform: 'win32', findShell: SHELL },
  });
  assert.strictEqual(spawned[0], 'npm test');
  assert.deepStrictEqual(result.cost, { unavailable: 'no POSIX shell' });
});

test('a measured run spawns the wrapped command, logs the original, reads the sidecar under logDir, then removes it (#6627)', async () => {
  const { spawnImpl, spawned } = makeFakeSpawn(anyCommand({ exit: 0 }));
  const logDir = tmpLogDir();
  const reads = [];
  const timesFile = path.join(logDir, 'tests.times');
  const result = await runOne({
    name: 'tests', command: 'npm test', logDir, spawnImpl, now: Date.now,
    measure: {
      platform: 'linux', findShell: SHELL,
      readFile: (p) => { reads.push(p); return '0m0.100s 0m0.050s\n0m1.500s 0m0.250s\n'; },
    },
  });
  assert.ok(spawned[0].includes(`times 2>/dev/null > '${timesFile}'`));
  assert.ok(spawned[0].startsWith('( npm test\n)'));
  assert.deepStrictEqual(reads, [timesFile]);
  assert.strictEqual(result.command, 'npm test');
  assert.deepStrictEqual(result.cost, { cpuUserMs: 1500, cpuSystemMs: 250, processStarts: null });
  assert.ok(!fs.existsSync(timesFile));
});

// runOne reads process.env: an enclosing counted run's variables are removed for the call, then restored.
async function withoutCounterEnv(fn) {
  const names = ['CT_COST_DIR', 'CT_COST_FILES', 'CT_COST_FILE', 'CT_COST_SEEN', 'CT_COST_GIT', 'GIT_TRACE2_EVENT', 'NODE_OPTIONS'];
  const saved = names.map((k) => [k, process.env[k]]);
  for (const k of names) delete process.env[k];
  try {
    return await fn();
  } finally {
    for (const [k, v] of saved) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  }
}

test('counter on (#6628): the child is spawned with prepared.env, the declared files reach the run, and the folder is gone after', { skip: process.platform === 'win32' }, () => withoutCounterEnv(async () => {
  const { spawnImpl, spawnedOpts } = makeFakeSpawn(anyCommand({ exit: 0 }));
  const seen = [];
  const files = [path.join(os.tmpdir(), 'x', 'a.test.js')];
  const root = path.join(os.tmpdir(), 'x');
  const result = await runOne({
    name: 'tests', command: 'npm test', logDir: tmpLogDir(), now: Date.now,
    spawnImpl: (command, opts) => {
      seen.push({ dir: opts.env.CT_COST_DIR, listed: JSON.parse(fs.readFileSync(opts.env.CT_COST_FILES, 'utf8')) });
      return spawnImpl(command, opts);
    },
    env: { ONLY_FOR: 'this-check' },
    measure: {
      platform: 'linux', findShell: SHELL, readFile: () => '0m0.100s 0m0.050s\n0m1.500s 0m0.250s\n', enabled: true, files, root,
    },
  });
  assert.match(spawnedOpts[0].env.NODE_OPTIONS, /--require ".*preload\.js"/);
  assert.strictEqual(spawnedOpts[0].env.ONLY_FOR, 'this-check', 'the check\'s own env survives');
  assert.deepStrictEqual(seen[0].listed, files);
  assert.strictEqual(typeof result.cost.processStarts, 'number');
  assert.strictEqual(fs.existsSync(seen[0].dir), false);
}));

test('counter off (#6628): the child is spawned with the plain env', () => withoutCounterEnv(async () => {
  const { spawnImpl, spawnedOpts } = makeFakeSpawn(anyCommand({ exit: 0 }));
  await runOne({
    name: 'tests', command: 'npm test', logDir: tmpLogDir(), spawnImpl, now: Date.now,
    measure: { platform: 'linux', findShell: SHELL, readFile: () => '0m0.100s 0m0.050s\n0m1.500s 0m0.250s\n', enabled: false },
  });
  assert.strictEqual(spawnedOpts[0].env.CT_COST_DIR, undefined);
  assert.ok(!String(spawnedOpts[0].env.NODE_OPTIONS || '').includes('preload.js'));
}));

test('AC9.1: a check ended by its timeout has cost killed and the same verdict as without measurement (#6627)', async () => {
  const run = async (measure) => {
    const { spawnImpl } = makeFakeSpawn(anyCommand({ manual: true }));
    return runOne({
      name: 'tests', command: 'hang', logDir: tmpLogDir(), spawnImpl, now: Date.now, timeout: 5, measure,
    });
  };
  const bare = await run(null);
  const measured = await run({ platform: 'linux', findShell: SHELL });
  assert.strictEqual(measured.timedOut, true);
  assert.strictEqual(measured.exitCode, null);
  assert.strictEqual(measured.timedOut, bare.timedOut);
  assert.strictEqual(measured.exitCode, bare.exitCode);
  assert.deepStrictEqual(measured.cost, { unavailable: 'killed' });
});

test('a spawn error on a measured run records cost spawn failed (#6627)', async () => {
  const { spawnImpl } = makeFakeSpawn(anyCommand({ throw: 'boom' }));
  const result = await runOne({
    name: 'tests', command: 'x', logDir: tmpLogDir(), spawnImpl, now: Date.now, measure: { platform: 'linux', findShell: SHELL },
  });
  assert.ok(result.spawnError);
  assert.deepStrictEqual(result.cost, { unavailable: 'spawn failed' });
});

test('runChecks forwards measure to every check it runs (#6627)', async () => {
  const { spawnImpl, spawned } = makeFakeSpawn(anyCommand({ exit: 0 }));
  const results = await runChecks({
    cmds: [{ name: 'lint', command: 'a' }, { name: 'tests', command: 'b' }],
    logDir: tmpLogDir(), spawnImpl, measure: { findShell: () => null },
  });
  assert.deepStrictEqual(spawned, ['a', 'b']);
  assert.deepStrictEqual(results.map((r) => r.cost), [{ unavailable: 'no POSIX shell' }, { unavailable: 'no POSIX shell' }]);
});

// Real-process tests: a real /bin/sh (dash on the ubuntu CI image), so the
// commands stay POSIX-only syntax. Each carries a timeout so a regression
// cannot hang the suite.
const realSpawn = require('child_process').spawn;
function runReal(name, command, measure, extra = {}) {
  return runOne({
    name, command, logDir: tmpLogDir(), spawnImpl: realSpawn, now: Date.now, timeout: 20000, measure, ...extra,
  });
}

test('AC1.1: a busy child process reports cost.cpuUserMs > 0 and at most wall time times os.cpus().length (#6627)', POSIX_ONLY, async () => {
  const result = await runReal('busy', 'node -e "const e=Date.now()+300;while(Date.now()<e);"', {});
  assert.strictEqual(result.exitCode, 0);
  assert.ok(result.cost.cpuUserMs > 0, JSON.stringify(result.cost));
  assert.ok(result.cost.cpuUserMs + result.cost.cpuSystemMs <= result.durationMs * os.cpus().length);
});

test('AC1.2: exit code and log output are the same with and without measurement (#6627)', POSIX_ONLY, async () => {
  const cmd = 'echo out; echo err 1>&2; exit 3';
  const bare = await runReal('bare', cmd, null);
  const measured = await runReal('measured', cmd, {});
  assert.strictEqual(bare.exitCode, 3);
  assert.strictEqual(measured.exitCode, 3);
  assert.strictEqual(fs.readFileSync(measured.logPath, 'utf8'), fs.readFileSync(bare.logPath, 'utf8'));
  assert.strictEqual(typeof measured.cost.cpuUserMs, 'number');
});

test('a command ending in a # comment runs correctly measured (#6627)', POSIX_ONLY, async () => {
  const result = await runReal('comment', 'echo hi # trailing comment', {});
  assert.strictEqual(result.exitCode, 0);
  assert.strictEqual(fs.readFileSync(result.logPath, 'utf8'), 'hi\n');
  assert.strictEqual(typeof result.cost.cpuUserMs, 'number');
});

test('a heredoc command runs correctly measured (#6627)', POSIX_ONLY, async () => {
  const result = await runReal('heredoc', 'cat <<EOF\nline one\nEOF', {});
  assert.strictEqual(result.exitCode, 0);
  assert.strictEqual(fs.readFileSync(result.logPath, 'utf8'), 'line one\n');
});

test('a command that fails to parse fails measured and unmeasured with the same non-zero code (#6627)', POSIX_ONLY, async () => {
  const bare = await runReal('badbare', 'if', null);
  const measured = await runReal('badmeasured', 'if', {});
  assert.notStrictEqual(bare.exitCode, 0);
  assert.strictEqual(measured.exitCode, bare.exitCode);
});

test('a check killed by a signal outside the timeout reports exitCode null measured, and fails unmeasured too (#6627)', POSIX_ONLY, async () => {
  const cmd = 'node -e "process.kill(process.pid,\'SIGKILL\')"';
  const bare = await runReal('sigbare', cmd, null);
  const measured = await runReal('sigmeasured', cmd, {});
  // Unmeasured: null where /bin/sh execs the lone command (bash, newer dash),
  // 137 where it does not (the dash on the ubuntu CI image). Measured: the
  // wrapper re-raises the signal, so always null (test-cost.md's divergence).
  assert.ok([null, 137].includes(bare.exitCode), String(bare.exitCode));
  assert.strictEqual(measured.exitCode, null);
  assert.notStrictEqual(measured.timedOut, true);
  assert.strictEqual(typeof measured.cost.cpuUserMs, 'number');
});

test('an unwritable times path never changes the exit code and reads unreadable (#6627)', POSIX_ONLY, async () => {
  for (const code of [0, 3]) {
    const logDir = tmpLogDir();
    // A directory where the times file belongs: the redirection cannot open it.
    fs.mkdirSync(path.join(logDir, `unw${code}.times`));
    const result = await runOne({
      name: `unw${code}`, command: `exit ${code}`, logDir, spawnImpl: realSpawn, now: Date.now, timeout: 20000, measure: {},
    });
    assert.strictEqual(result.exitCode, code);
    assert.deepStrictEqual(result.cost, { unavailable: 'unreadable' });
    // The shell's redirect error must not reach the check log: same text as unmeasured.
    const bare = await runReal(`unwbare${code}`, `exit ${code}`, null);
    assert.strictEqual(fs.readFileSync(result.logPath, 'utf8'), fs.readFileSync(bare.logPath, 'utf8'));
  }
});

test('a relative logDir with a different cwd still writes the times file where the runner reads it (#6627)', POSIX_ONLY, async () => {
  const base = tmpLogDir();
  // Nested deeper than any `..` run in `rel`, so a wrongly cwd-resolved path
  // cannot clamp at the filesystem root and land back on `base`.
  const sub = path.join(base, ...Array(40).fill('d'));
  fs.mkdirSync(sub, { recursive: true });
  const rel = path.relative(process.cwd(), base);
  const result = await runOne({
    name: 'rel', command: 'exit 0', logDir: rel, cwd: sub, spawnImpl: realSpawn, now: Date.now, timeout: 20000, measure: {},
  });
  assert.strictEqual(result.exitCode, 0);
  assert.strictEqual(typeof result.cost.cpuUserMs, 'number', JSON.stringify(result.cost));
});

test('a numeric exit outside the re-raise allowlist keeps its code measured and never stops the shell (#6627)', POSIX_ONLY, async () => {
  for (const code of [150, 200]) {
    const bare = await runReal(`n${code}b`, `exit ${code}`, null);
    const measured = await runReal(`n${code}m`, `exit ${code}`, {});
    assert.strictEqual(bare.exitCode, code);
    assert.strictEqual(measured.exitCode, code);
    assert.notStrictEqual(measured.timedOut, true);
  }
});

test('a timeout still ends the whole process group of a measured check (#6627)', POSIX_ONLY, async () => {
  const dir = tmpLogDir();
  const pidFile = path.join(dir, 'bg.pid');
  let bgPid = null;
  try {
    // A background grandchild with a unique argument: only a group kill reaches it.
    const result = await runReal('grp', `sleep 30.6627 & echo $! > '${pidFile}'; wait`, {}, { timeout: 1500 });
    bgPid = Number(fs.readFileSync(pidFile, 'utf8'));
    assert.ok(bgPid > 0, 'the background child must have started');
    assert.strictEqual(result.timedOut, true);
    assert.strictEqual(result.exitCode, null);
    assert.deepStrictEqual(result.cost, { unavailable: 'killed' });
    let alive = true;
    for (let i = 0; i < 50 && alive; i++) {
      try { process.kill(bgPid, 0); await new Promise((r) => setTimeout(r, 100)); } catch { alive = false; }
    }
    assert.strictEqual(alive, false, 'the timeout kill must end the background child too');
  } finally {
    if (bgPid) { try { process.kill(bgPid, 'SIGKILL'); } catch { /* already gone */ } }
  }
});

test('a sidecar the killed shell writes after the timeout is removed when the child closes (#6627)', async () => {
  const { spawnImpl, children } = makeFakeSpawn(anyCommand({ manual: true }));
  const logDir = tmpLogDir();
  const timesFile = path.join(logDir, 'late.times');
  const result = await runOne({
    name: 'late', command: 'hang', logDir, spawnImpl, now: Date.now, timeout: 5, measure: { platform: 'linux', findShell: SHELL },
  });
  assert.strictEqual(result.timedOut, true);
  fs.writeFileSync(timesFile, '0m0s 0m0s\n0m1.000s 0m1.000s\n');
  Object.values(children)[0].emit('close', null);
  assert.ok(!fs.existsSync(timesFile));
});

test('runChecks onSpan reports each run check\'s own start and end, none for a skipped check, and ignores a throwing onSpan', async () => {
  let t = 1000;
  const now = () => t;
  const { spawnImpl, children } = makeFakeSpawn({ types: { manual: true }, lint: { manual: true }, tests: { manual: true } });
  const spans = [];
  const done = runChecks({
    cmds: [{ name: 'types', command: 'types' }, { name: 'lint', command: 'lint' }, { name: 'tests', command: 'tests' }],
    logDir: tmpLogDir(), spawnImpl, now, onSpan: (s) => { spans.push(s); throw new Error('ignored'); },
  });
  await new Promise((r) => setImmediate(r));
  t = 1300;
  children.types.emit('close', 0);
  await new Promise((r) => setImmediate(r));
  t = 1500;
  children.lint.emit('close', 0);
  for (let i = 0; i < 5 && !children.tests; i++) await new Promise((r) => setImmediate(r));
  t = 2600;
  children.tests.emit('close', 0);
  const results = await done;
  assert.deepStrictEqual(results.map((r) => r.exitCode), [0, 0, 0]);
  assert.deepStrictEqual(spans, [
    { name: 'types', startMs: 1000, endMs: 1300 },
    { name: 'lint', startMs: 1000, endMs: 1500 },
    { name: 'tests', startMs: 1500, endMs: 2600 },
  ]);

  const failing = makeFakeSpawn({ types: { exit: 1 }, lint: { exit: 0 } });
  const skipped = [];
  const r2 = await runChecks({
    cmds: [{ name: 'types', command: 'types' }, { name: 'lint', command: 'lint' }, { name: 'tests', command: 'tests' }],
    logDir: tmpLogDir(), spawnImpl: failing.spawnImpl, now, onSpan: (s) => skipped.push(s.name),
  });
  assert.strictEqual(r2[2].skipped, 'fail-fast');
  assert.deepStrictEqual(skipped.sort(), ['lint', 'types']);
});

test('runChecks onSpan ends a retried check\'s span after its retry settles', async () => {
  let t = 0;
  const { spawnImpl } = makeFakeSpawn({ tests: { exit: 1 } });
  const spans = [];
  await runChecks({
    cmds: [{ name: 'tests', command: 'tests' }], logDir: tmpLogDir(), spawnImpl, now: () => t,
    retry: async (r) => { t = 9000; return { ...r, exitCode: 0 }; }, onSpan: (s) => spans.push(s),
  });
  assert.deepStrictEqual(spans, [{ name: 'tests', startMs: 0, endMs: 9000 }]);
});
