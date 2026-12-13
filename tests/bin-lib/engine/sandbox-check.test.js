'use strict';
// plugin/bin/lib/engine/sandbox-check.js (#7003): the clone, the Test step run and its verdict, the header and release lines.
// The git is real (a fixture checkout in a scratch dir); the runners are fakes that throw on any input they do not expect, and
// the platform is injected, so nothing here needs macOS or starts a sandbox.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { scratchDir } = require('../../helpers/tmp-dir');
const LIB = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib');
const S = require(path.join(LIB, 'engine', 'sandbox-check'));
const { itemDir } = require(path.join(LIB, 'engine', 'checkpoint'));
const { run } = require(path.join(LIB, 'engine-exec', 'exec'));

const RELEASE = '6.201.0';
const BASELINE = 'npm test -- --full --exclude-from tests/sandbox-refused-suites.txt';
const AFFECTED = 'npm test -- --exclude-from tests/sandbox-refused-suites.txt';
const cardText = ({ install = false, affected = AFFECTED, baseline = BASELINE, guarded = ['.claude-tweaks/policy.yml', 'tests/sandbox-refused-suites.txt'] } = {}) => [
  'card: 1',
  'engine: on',
  'merge-grants-from: 2026-12-05',
  'tests:',
  `  affected: ${affected}`,
  `  baseline: ${baseline}`,
  ...(install ? ['  install: npm ci'] : []),
  '  full: ci',
  'ci:',
  '  workflow: test.yml',
  '  job: test',
  '  starts-on: pull-request',
  'guarded:',
  ...guarded.map((g) => `  - ${g}`),
  'screens: []',
  '',
].join('\n');

// A checkout with a card, a policy and one list, committed; origin/HEAD names `branch` (none when null).
const POLICY = 'merge-sensitive-paths: .claude-tweaks/policy.yml,tests/sandbox-refused-suites.txt\n';
function checkout({ card = cardText(), branch = 'main', policy = POLICY, files = {} } = {}) {
  const dir = scratchDir('sbx-src-');
  const home = scratchDir('sbx-home-');
  const env = { PATH: process.env.PATH, HOME: home, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
  const sh = (args, cwd = dir) => {
    const r = run('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.invalid', '-c', 'init.defaultBranch=work', '-c', 'commit.gpgsign=false', ...args], { cwd, env });
    assert.equal(r.code, 0, `git ${args.join(' ')}: ${r.stderr}`);
    return r.stdout.trim();
  };
  sh(['init', '-q']);
  fs.mkdirSync(path.join(dir, '.claude-tweaks'));
  fs.mkdirSync(path.join(dir, 'tests'));
  if (card !== null) fs.writeFileSync(path.join(dir, '.claude-tweaks', 'project-card.yml'), card);
  if (policy !== null) fs.writeFileSync(path.join(dir, '.claude-tweaks', 'policy.yml'), policy);
  fs.writeFileSync(path.join(dir, 'tests', 'sandbox-refused-suites.txt'), 'tests/x.test.js\n');
  for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), text);
  fs.writeFileSync(path.join(dir, 'a.txt'), 'committed\n');
  sh(['add', '-A']);
  sh(['commit', '-q', '-m', 'seed']);
  if (branch !== null) {
    sh(['update-ref', `refs/remotes/origin/${branch}`, 'HEAD']);
    sh(['symbolic-ref', 'refs/remotes/origin/HEAD', `refs/remotes/origin/${branch}`]);
  }
  return { dir, home, sh, head: sh(['rev-parse', 'HEAD']) };
}

const unexpected = (what) => async (opts) => { throw new Error(`unexpected ${what} ${opts && opts.command}`); };

// A test runner that accepts only `expect` and answers `result`, after `act(opts)`.
function runner({ expect = BASELINE, result = {}, act } = {}) {
  const calls = [];
  const fn = async (opts) => {
    if (opts.command !== expect) throw new Error(`unexpected ${opts.command}`);
    calls.push(opts);
    const extra = act ? await act(opts) : undefined;
    return { outcome: 'passed', reason: null, code: 0, signal: null, output: '', cut: false, detail: null, ...result, ...extra };
  };
  fn.calls = calls;
  return fn;
}

function world(over = {}, fixture = {}) {
  const w = checkout(fixture);
  const calls = { out: [], roots: [], logs: [], clones: [] };
  const deps = {
    source: w.dir,
    platform: 'darwin',
    env: { PATH: process.env.PATH, HOME: w.home },
    exec: run,
    runTestCommand: runner(),
    runInstallCommand: unexpected('install'),
    openPackages: () => { throw new Error('unexpected openPackages'); },
    runPlainTestCommand: unexpected('rerun'),
    mkdtemp: () => { const dir = scratchDir('sbx-'); calls.roots.push(dir); return dir; },
    writeFile: (file, text) => calls.logs.push({ file, text }),
    stdout: (text) => calls.out.push(text),
    engineVersion: () => RELEASE,
    onClone: (wc) => calls.clones.push(wc),
    ...over,
  };
  const lines = () => calls.out.map((t) => { assert.ok(t.endsWith('\n')); return t.slice(0, -1); });
  return { w, deps, calls, lines };
}
const check = (deps, opts = {}) => S.runSandboxCheck({ lastGreen: null, command: null, log: null, ...opts }, deps);
// The first temp root `world` made, by the real path of its parent: the form git and the scrubber print.
const tempRoot = (calls) => fs.realpathSync(path.dirname(calls.roots[0])) + path.sep + path.basename(calls.roots[0]);
// A test that drives the verb with platform 'darwin' injected and asserts a printed working-copy path. The verb exits 2
// before any clone on every other platform (AC18.1), so a working copy with win32 separators is never printed; on a win32
// host it would read <root>\..., which the edge scrubber's whole-prefix rule (ROOT_END: `/`, not `\`) leaves alone.
const MACOS_PRINTED_PATHS = { skip: process.platform === 'win32' && 'the verb exits 2 before any clone on win32 (AC18.1), so a win32-separated working copy is never printed' };

const PASSED = `engine sandbox (macOS) · engine ${RELEASE} - passed`;
const FAILED = `engine sandbox (macOS) · engine ${RELEASE} - failed`;
const NO_EARLIER = '  main has no earlier green run of this check';
const UNNAMED = "  the tests fail under the engine's test sandbox";
const NOT_NODE = "  the command's output is not node --test output, so the engine cannot name the failing tests; its last 20 lines:";
const NO_NAMES = "  the engine cannot name the failing tests in the command's node --test output; its last 20 lines:";
const MERGED = "  Merged, this change would stop the engine's Test step in this repository.";
const WRITE = '  Write the tests without what the sandbox refuses. A suite that cannot be is listed in';
const HINT_REFUSED = [MERGED, WRITE, '  tests/sandbox-refused-suites.txt; that file is guarded, so the maintainer reads the change before it merges.'];
const PASS_OUTSIDE = (n) => `  ${n} tests pass in the ordinary test job and fail under the engine's test sandbox:`;
const FAIL_OUTSIDE = (n) => `  ${n} tests fail outside the sandbox too:`;
const NOT_RUN = (n) => `  ${n} tests could not be run again outside the sandbox:`;
const listed = (file, name, line) => `    ${file} › ${name}        ${line}`;

// node --test's spec reporter (Node 23 and later), in the shape probed on Node 26: the failing section lists each test as
// `test at {file}:{line}:{col}`, `✖ {name} ({ms}ms)`, then its error.
const specOut = (tests) => [
  `ℹ tests ${tests.length + 1}`, 'ℹ pass 1', `ℹ fail ${tests.length}`, '', '✖ failing tests:', '',
  ...tests.flatMap((t) => [`test at ${t.file}:2:1`, `✖ ${t.name} (0.368667ms)`, `  Error: ${t.line}`, '']),
].join('\n');
// node --test's TAP reporter (Node 22), in the shape probed: the failing file is the block's location, the line its error.
const tapOut = (tests) => [
  'TAP version 13',
  ...tests.flatMap((t, i) => [`not ok ${i + 1} - ${t.name}`, '  ---', '  duration_ms: 0.36', `  location: '${t.file}:2:1'`, "  failureType: 'testCodeFailure'", `  error: '${t.line}'`, "  code: 'ERR_TEST_FAILURE'", '  ...']),
  `1..${tests.length}`, `# tests ${tests.length}`, '# pass 0', `# fail ${tests.length}`, '',
].join('\n');
// A runner that records every call and answers by `answer(opts)`.
function recorder(answer = () => { throw new Error('unexpected rerun'); }) {
  const calls = [];
  const fn = async (opts) => { calls.push(opts); return answer(opts); };
  fn.calls = calls;
  return fn;
}

test('AC5.1 AC5.2: all pass and guards hold → exit 0, first line passed, then the release line', async () => {
  const { deps, lines } = world();
  assert.equal(await check(deps), 0);
  assert.deepEqual(lines(), [PASSED, NO_EARLIER]);
  assert.equal(deps.runTestCommand.calls.length, 1);
});

test('AC2.1: --last-green 6.200.0 with engine 6.201.0 prints the release-changed line', async () => {
  const { deps, lines } = world();
  assert.equal(await check(deps, { lastGreen: '6.200.0' }), 0);
  assert.equal(lines()[1], "  main's last green run of this check used engine 6.200.0: the release changed since, and may be the cause");
  const same = world();
  await check(same.deps, { lastGreen: RELEASE });
  assert.equal(same.lines()[1], "  main's last green run of this check used engine 6.201.0, the same release");
});

test('AC2.2: no --last-green prints main has no earlier green run', async () => {
  const { deps, lines } = world();
  await check(deps);
  assert.equal(lines()[1], NO_EARLIER);
  assert.equal(S.releaseLine({ branch: null, lastGreen: null, release: RELEASE }), '  the default branch has no earlier green run of this check');
});

test('AC8.1 AC8.2: --last-green v6.200.0 reads 6.200.0; --last-green main exits 2', async () => {
  assert.deepEqual(S.parseSandboxArgs(['--last-green', 'v6.200.0']), { lastGreen: '6.200.0', command: null, log: null, help: false });
  assert.equal(S.parseSandboxArgs(['--last-green', '6.200.0-rc.1']).lastGreen, '6.200.0-rc.1');
  assert.equal(S.parseSandboxArgs(['--last-green', 'main']), null);
  assert.equal(S.parseSandboxArgs(['--last-green', '6.200']), null);
  assert.equal(S.parseSandboxArgs(['--last-green']), null);
  assert.equal(S.parseSandboxArgs(['--bogus', 'x']), null);
  assert.equal(S.parseSandboxArgs(['constructor', 'x']), null);
  assert.equal(S.parseSandboxArgs(['--help']).help, true);

  const bad = world();
  const out = [];
  assert.equal(await S.runSandboxVerb(['--last-green', 'main'], { stdout: (t) => out.push(t), cwd: () => bad.w.dir }), 2);
  assert.deepEqual(out, [`${S.USAGE_SANDBOX}\n`]);
  assert.equal(S.USAGE_SANDBOX, 'usage: engine sandbox [--last-green <release>] [--command <cmd>] [--log <file>]');

  const good = world();
  const handlers = [];
  let offs = 0;
  const verbDeps = { ...good.deps, source: undefined, cwd: () => good.w.dir, onSignal: (h) => { handlers.push(h); return () => { offs += 1; }; } };
  assert.equal(await S.runSandboxVerb(['--last-green', 'v6.200.0'], verbDeps), 0);
  assert.equal(good.lines()[1], "  main's last green run of this check used engine 6.200.0: the release changed since, and may be the cause");
  assert.equal(handlers.length, 1);
  assert.equal(offs, 1);
});

test('runSandboxVerb: a signal through onSignal interrupts the run as an engine restart, exit 1', async () => {
  let handler = null;
  let offs = 0;
  const signalled = runner({
    act: (opts) => {
      handler('SIGINT');
      assert.equal(opts.signal.aborted, true);
      return { outcome: 'interrupted', reason: opts.signal.reason };
    },
  });
  const { w, deps, lines } = world({ runTestCommand: signalled });
  const verbDeps = { ...deps, cwd: () => w.dir, onSignal: (h) => { handler = h; return () => { offs += 1; }; } };
  assert.equal(await S.runSandboxVerb([], verbDeps), 1);
  assert.deepEqual(lines(), ['engine sandbox: the run was interrupted: engine-restart']);
  assert.equal(offs, 1);
});

test("AC15.1 AC15.2: origin/HEAD at trunk reads trunk's; none reads the default branch's", async () => {
  const trunk = world({}, { branch: 'trunk' });
  await check(trunk.deps, { lastGreen: RELEASE });
  assert.equal(trunk.lines()[1], "  trunk's last green run of this check used engine 6.201.0, the same release");
  const none = world({}, { branch: null });
  await check(none.deps, { lastGreen: RELEASE });
  assert.equal(none.lines()[1], "  the default branch's last green run of this check used engine 6.201.0, the same release");
});

test('AC7.1: a launch-error exits 2 with the could-not-start line and no failing list', async () => {
  const { deps, lines } = world({ runTestCommand: runner({ result: { outcome: 'failed', reason: 'launch-error', code: null, detail: 'sandbox-exec: refused', output: 'not ok 1 - x\n' } }) });
  assert.equal(await check(deps), 2);
  assert.deepEqual(lines(), ['engine sandbox: the test sandbox could not start on this machine: sandbox-exec: refused']);
});

test('AC7.1: a runner throwing SANDBOX_UNAVAILABLE exits 2 the same way', async () => {
  const thrown = async () => { throw Object.assign(new Error('the sandbox is not available'), { code: 'SANDBOX_UNAVAILABLE' }); };
  const { deps, lines } = world({ runTestCommand: thrown });
  assert.equal(await check(deps), 2);
  assert.deepEqual(lines(), ['engine sandbox: the test sandbox could not start on this machine: the test command could not be started: the sandbox is not available']);
});

test("AC19.1: a setup fault exits 2 with the Test step's detail, never a failing list", async () => {
  const packages = (outDir) => {
    const store = path.join(outDir, 'pk', 'store');
    const home = path.join(outDir, 'pk', 'home');
    fs.mkdirSync(store, { recursive: true });
    fs.mkdirSync(home, { recursive: true });
    return { store, home, close: () => null };
  };
  const install = async (opts) => {
    if (opts.command !== 'npm ci') throw new Error(`unexpected ${opts.command}`);
    return { outcome: 'failed', reason: null, code: 1, signal: null, output: 'npm ERR! boom\n', detail: null };
  };
  const inst = world({ runInstallCommand: install, openPackages: packages, runTestCommand: unexpected('test') }, { card: cardText({ install: true }) });
  assert.equal(await check(inst.deps), 2);
  assert.deepEqual(inst.lines(), ['engine sandbox: the tests could not be run: the install command failed (exit 1): npm ERR! boom']);

  const moved = runner({
    act: (opts) => {
      const r = run('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.invalid', 'commit', '-q', '--allow-empty', '-m', 'moved'], { cwd: opts.workingCopy, env: { PATH: process.env.PATH, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' } });
      assert.equal(r.code, 0, r.stderr);
      return { outcome: 'failed', code: 1, output: 'not ok 1 - x\n# fail 1\n' };
    },
  });
  const tm = world({ runTestCommand: moved });
  assert.equal(await check(tm.deps), 2);
  assert.deepEqual(tm.lines(), ['engine sandbox: the tests could not be run: HEAD or the index moved while the test command ran; the committed tree is not what was tested']);
});

test('AC11.1: passed with ℹ fail 3 exits 1 with the passed-but-failing line; passed with # fail 2 exits 1', async () => {
  const cases = [
    ['ℹ tests 9\nℹ pass 6\nℹ fail 3\n', ['    ℹ tests 9', '    ℹ pass 6', '    ℹ fail 3']],
    ['TAP version 13\n# tests 6\n# pass 4\n# fail 2\n', ['    TAP version 13', '    # tests 6', '    # pass 4', '    # fail 2']],
  ];
  for (const [output, tail] of cases) {
    const { deps, lines } = world({ runTestCommand: runner({ result: { output } }) });
    assert.equal(await check(deps), 1);
    // node --test output naming no failing test still gets its last lines
    assert.deepEqual(lines(), [FAILED, NO_EARLIER, '  the command passed but its output reports failing tests', UNNAMED, NO_NAMES, ...tail, ...HINT_REFUSED]);
  }
});

test('AC11.2: a passed vitest output holding "fail 3" in another form exits 0', async () => {
  const { deps, lines } = world({ runTestCommand: runner({ result: { output: ' Test Files  2 passed\n      Tests  3 fail | 9 passed\nfail 3\n' } }) });
  assert.equal(await check(deps), 0);
  assert.deepEqual(lines(), [PASSED, NO_EARLIER]);
});

test('AC11.3: failed with no failing line exits 1', async () => {
  const { deps, lines } = world({ runTestCommand: runner({ result: { outcome: 'failed', code: 1, output: 'something broke\n' } }) });
  assert.equal(await check(deps), 1);
  assert.deepEqual(lines().slice(0, 2), [FAILED, NO_EARLIER]);
});

test('AC11.4: interrupted by a signal exits 1 with the interrupted line', async () => {
  for (const reason of ['engine-restart', 'pause']) {
    const { deps, lines } = world({ runTestCommand: runner({ result: { outcome: 'interrupted', reason, code: null } }) });
    assert.equal(await check(deps), 1);
    assert.deepEqual(lines(), [`engine sandbox: the run was interrupted: ${reason}`]);
  }
});

test('AC11.4: a test stopped by the silence limit (a ceiling) is a failed run: header, release line, lists, hint', async () => {
  const quiet = { file: 'tests/a.test.js', name: 'x', line: 'boom' };
  const { deps, lines } = world({
    runTestCommand: runner({ result: { outcome: 'interrupted', reason: 'silence', code: null, output: specOut([quiet]) } }),
    runPlainTestCommand: recorder(() => ({ outcome: 'failed', reason: null, code: 1, output: specOut([quiet]), cut: false })),
  });
  assert.equal(await check(deps), 1);
  assert.deepEqual(lines(), [FAILED, NO_EARLIER, FAIL_OUTSIDE(1), listed(quiet.file, quiet.name, quiet.line), ...HINT_REFUSED]);
  const bare = world({ runTestCommand: runner({ result: { outcome: 'interrupted', reason: 'silence', code: null, output: '' } }) });
  assert.equal(await check(bare.deps), 1);
  assert.deepEqual(bare.lines().slice(0, 3), [FAILED, NO_EARLIER, UNNAMED]);
});

test('AC6.1: a silence-stopped run still gets the guard check: the miss line prints and the exit is 1', async () => {
  const miss = '  tests/sandbox-refused-suites.txt is not in merge-sensitive-paths: a change to it would merge unread';
  const { deps, lines } = world(
    { runTestCommand: runner({ result: { outcome: 'interrupted', reason: 'silence', code: null, output: '' } }) },
    { policy: 'merge-sensitive-paths: .claude-tweaks/policy.yml\n' },
  );
  assert.equal(await check(deps), 1);
  const out = lines();
  assert.equal(out[0], FAILED);
  assert.equal(out[out.length - 1], miss);
});

test('AC18.1: platform linux or win32 exits 2 with the macOS-only line and starts nothing', async () => {
  for (const platform of ['linux', 'win32']) {
    const never = (what) => () => { throw new Error(`${what} was called`); };
    const { deps, lines } = world({
      platform, exec: never('exec'), mkdtemp: never('mkdtemp'), runTestCommand: never('runTestCommand'),
      runInstallCommand: never('runInstallCommand'), openPackages: never('openPackages'), loadProcess: never('loadProcess'),
    });
    assert.equal(await check(deps), 2);
    assert.deepEqual(lines(), ["engine sandbox: the engine's test sandbox exists on macOS only"]);
  }
});

test('AC9.1: an edited tracked file is tested at HEAD and the edit stays in the checkout', async () => {
  let seen = null;
  const { w, deps } = world({ runTestCommand: runner({ act: (opts) => { seen = fs.readFileSync(path.join(opts.workingCopy, 'a.txt'), 'utf8'); } }) });
  fs.writeFileSync(path.join(w.dir, 'a.txt'), 'edited\n');
  assert.equal(await check(deps), 0);
  assert.equal(seen, 'committed\n');
  assert.equal(fs.readFileSync(path.join(w.dir, 'a.txt'), 'utf8'), 'edited\n');
});

test('AC10.1: the working copy is a standalone clone at <item>/work, detached at the checkout HEAD', async () => {
  let inside = null;
  const { w, deps, calls } = world({
    runTestCommand: runner({
      act: (opts) => {
        const env = { PATH: process.env.PATH, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
        inside = {
          gitDir: fs.lstatSync(path.join(opts.workingCopy, '.git')).isDirectory(),
          head: run('git', ['rev-parse', 'HEAD'], { cwd: opts.workingCopy, env }).stdout.trim(),
          branch: run('git', ['symbolic-ref', '-q', 'HEAD'], { cwd: opts.workingCopy, env }).code,
        };
      },
    }),
  });
  assert.equal(await check(deps), 0);
  const opts = deps.runTestCommand.calls[0];
  const item = itemDir(opts.engineDir, 'claude-tweaks', 1000);
  assert.equal(opts.workingCopy, path.join(item, 'work'));
  assert.equal(opts.outDir, path.join(item, 'workers'));
  assert.ok(item.length >= S.ITEM_FOLDER_MIN);
  assert.equal(opts.commandOutput, S.COMMAND_OUTPUT);
  assert.deepEqual(inside, { gitDir: true, head: w.head, branch: 1 });
  assert.deepEqual(calls.clones, [opts.workingCopy]);
});

test('the clone, the HEAD read and the checkout pass their operands after --end-of-options; the clone gets the long timeout', async () => {
  const seen = [];
  const recording = (file, args, opts) => { if (file === 'git') seen.push({ args, cwd: opts.cwd, env: opts.env, timeoutMs: opts.timeoutMs }); return run(file, args, opts); };
  const { w, deps } = world({ exec: recording });
  assert.equal(await check(deps), 0);
  const wc = deps.runTestCommand.calls[0].workingCopy;
  // git names the checkout's root by its real path, with forward slashes on win32 (D:/a/...): each path git printed is
  // compared through path.resolve, the identity on POSIX
  const top = fs.realpathSync(w.dir);
  const first = (sub, flag) => {
    const c = seen.find((s) => s.args[0] === sub && s.args.includes(flag));
    assert.ok(c, `no git ${sub} ${flag} call in ${JSON.stringify(seen.map((s) => s.args))}`);
    return c;
  };
  const operandsAfterSeparator = (c) => {
    const at = c.args.indexOf('--end-of-options');
    assert.ok(at > 0, `no --end-of-options in ${JSON.stringify(c.args)}`);
    return c.args.slice(at + 1);
  };
  const clone = first('clone', '--no-hardlinks');
  const [cloneSource, cloneTarget] = operandsAfterSeparator(clone);
  assert.deepEqual([path.resolve(cloneSource), cloneTarget], [top, wc]);
  assert.equal(clone.timeoutMs, S.CLONE_TIMEOUT_MS);
  assert.equal(S.CLONE_TIMEOUT_MS, 600000);
  const head = first('rev-parse', '--verify');
  assert.equal(head.args.at(-1), 'HEAD');
  assert.equal(path.resolve(head.cwd), top);
  const detach = first('checkout', '--detach');
  assert.deepEqual(operandsAfterSeparator(detach), [w.head]);
  assert.equal(detach.cwd, wc);
  for (const c of [clone, head, detach]) {
    assert.equal(c.env.GIT_CONFIG_GLOBAL, '/dev/null');
    assert.equal(c.env.GIT_CONFIG_SYSTEM, '/dev/null');
  }
});

// An exec that answers `result` to the first git call `match(args)` picks, and runs every other call for real.
const failingGit = (match, result) => {
  let hit = false;
  return (file, args, opts) => {
    if (file === 'git' && !hit && match(args)) {
      hit = true;
      return { code: null, signal: null, stdout: '', stderr: '', error: null, ...result };
    }
    return run(file, args, opts);
  };
};

test('a failed git call exits 2 with its git message and removes the temp tree', async () => {
  const cases = [
    [(a) => a[0] === 'clone', { code: 128, stderr: 'fatal: repository not found\n' }, 'git clone failed: fatal: repository not found'],
    [(a) => a[0] === 'rev-parse' && a.includes('--verify'), { code: 128, stderr: "fatal: ambiguous argument 'HEAD'\n" }, "git rev-parse failed: fatal: ambiguous argument 'HEAD'"],
    [(a) => a[0] === 'checkout', { code: 1 }, 'git checkout failed: exit 1'],
    [(a) => a[0] === 'checkout', { error: 'ETIMEDOUT' }, 'git checkout failed: ETIMEDOUT'],
  ];
  for (const [match, result, message] of cases) {
    const { deps, calls, lines } = world({ exec: failingGit(match, result), runTestCommand: unexpected('test') });
    assert.equal(await check(deps), 2);
    assert.deepEqual(lines(), [`engine sandbox: the tests could not be run: ${message}`]);
    assert.equal(calls.roots.length, 1);
    assert.equal(fs.existsSync(calls.roots[0]), false);
  }
});

test('run from a subdirectory of the checkout, the verb clones the checkout root', async () => {
  const seen = [];
  const recording = (file, args, opts) => { if (file === 'git') seen.push(args); return run(file, args, opts); };
  const { w, deps, lines } = world({ exec: recording });
  const verbDeps = { ...deps, source: undefined, cwd: () => path.join(w.dir, 'tests') };
  assert.equal(await S.runSandboxVerb([], verbDeps), 0);
  assert.deepEqual(lines(), [PASSED, NO_EARLIER]);
  const clone = seen.find((a) => a[0] === 'clone');
  // git prints the root with forward slashes on win32 (D:/a/...); path.resolve is the identity on POSIX
  assert.equal(path.resolve(clone[clone.indexOf('--end-of-options') + 1]), fs.realpathSync(w.dir));
});

test('a folder in no git repository exits 2 as a setup fault and makes no temp tree', async () => {
  const dir = scratchDir('sbx-norepo-');
  // a gitfile naming no repository stops git here, whatever repository holds the scratch folder
  fs.writeFileSync(path.join(dir, '.git'), 'gitdir: /nonexistent-7003\n');
  const { deps, calls, lines } = world({ source: dir, runTestCommand: unexpected('test') });
  assert.equal(await check(deps), 2);
  assert.equal(lines().length, 1);
  assert.match(lines()[0], /^engine sandbox: the tests could not be run: git rev-parse failed: fatal: /);
  assert.deepEqual(calls.roots, []);
});

test('AC10.2: engineDirFor pads a short root to ITEM_FOLDER_MIN and leaves a long one', () => {
  assert.equal(S.ITEM_FOLDER_MIN, 71);
  const short = S.engineDirFor('/t');
  assert.equal(short.item.length, 71);
  assert.equal(short.item, itemDir(short.engineDir, 'claude-tweaks', 1000));
  const fixed = itemDir(path.join('x', '.claude-tweaks', 'engine'), 'claude-tweaks', 1000).length - 1;
  const oneShort = S.engineDirFor('x'.repeat(S.ITEM_FOLDER_MIN - fixed - 1));
  assert.equal(oneShort.item.length, 72);
  const long = '/' + 'r'.repeat(99);
  assert.equal(S.engineDirFor(long).engineDir, path.join(long, '.claude-tweaks', 'engine'));
  // the /tmp root the real run uses (22 characters) reaches exactly the engine length
  assert.equal(S.engineDirFor('/private/tmp/etsabcdef').item.length, S.ITEM_FOLDER_MIN);
});

test('AC20.1: tracked, untracked, HEAD and index of the checkout are unchanged after a run', async () => {
  const { w, deps } = world();
  fs.writeFileSync(path.join(w.dir, 'a.txt'), 'edited\n');
  fs.writeFileSync(path.join(w.dir, 'untracked.txt'), 'u\n');
  fs.writeFileSync(path.join(w.dir, 'staged.txt'), 's\n');
  w.sh(['add', 'staged.txt']);
  const snap = () => ({
    status: w.sh(['--no-optional-locks', 'status', '--porcelain']),
    head: w.sh(['rev-parse', 'HEAD']),
    index: fs.readFileSync(path.join(w.dir, '.git', 'index')).toString('hex'),
    files: ['a.txt', 'untracked.txt', 'staged.txt'].map((f) => fs.readFileSync(path.join(w.dir, f), 'utf8')),
  });
  const before = snap();
  assert.equal(await check(deps), 0);
  assert.deepEqual(snap(), before);
});

test('AC20.2: the temp tree is removed on pass, fail and a thrown error', async () => {
  const pass = world();
  assert.equal(await check(pass.deps), 0);
  const fail = world({ runTestCommand: runner({ result: { outcome: 'failed', code: 1 } }) });
  assert.equal(await check(fail.deps), 1);
  const thrown = world({ loadProcess: () => { throw new Error('process data unreadable'); } });
  assert.equal(await check(thrown.deps), 2);
  assert.deepEqual(thrown.lines(), ['engine sandbox: the tests could not be run: process data unreadable']);
  for (const w of [pass, fail, thrown]) {
    assert.equal(w.calls.roots.length, 1);
    assert.equal(fs.existsSync(w.calls.roots[0]), false);
  }
});

test('AC20.3: a failed removal turns a pass into exit 2', async () => {
  const { deps, lines } = world({ rm: () => { throw Object.assign(new Error('busy'), { code: 'EBUSY' }); } });
  assert.equal(await check(deps), 2);
  assert.deepEqual(lines(), [PASSED, NO_EARLIER, 'engine sandbox: the temporary tree could not be removed: EBUSY']);
});

test('AC16.6: a missing card exits 2 even with --command', async () => {
  const missing = world({ runTestCommand: unexpected('test') }, { card: null });
  assert.equal(await check(missing.deps, { command: 'echo hi' }), 2);
  assert.deepEqual(missing.lines(), ['engine sandbox: the project card cannot be read: there is no project card at .claude-tweaks/project-card.yml']);
  const invalid = world({ runTestCommand: unexpected('test') }, { card: 'card: 1\nengine: on\n' });
  assert.equal(await check(invalid.deps, { command: 'echo hi' }), 2);
  assert.match(invalid.lines()[0], /^engine sandbox: the project card cannot be read: it is not valid \(merge-grants-from is required; /);
  assert.equal(invalid.lines().length, 1);
});

test('a dep handed as undefined falls back to its default, as engine.js hands its runners', async () => {
  const { deps, lines } = world({ exec: undefined, onClone: undefined });
  assert.equal(await check(deps), 0);
  assert.deepEqual(lines(), [PASSED, NO_EARLIER]);
});

test('--command replaces the card baseline', async () => {
  const { deps } = world({ runTestCommand: runner({ expect: 'echo hi' }) });
  assert.equal(await check(deps, { command: 'echo hi' }), 0);
  assert.equal(deps.runTestCommand.calls.length, 1);
});

test('--log writes the test output, then every printed line; an unwritable log turns a pass into exit 2', async () => {
  const { deps, calls, lines } = world({ runTestCommand: runner({ result: { output: 'ok 1 - x\n# fail 0' } }) });
  assert.equal(await check(deps, { log: 'out.log' }), 0);
  assert.deepEqual(calls.logs, [
    { file: 'out.log', text: 'ok 1 - x\n# fail 0\n' },
    { file: 'out.log', text: `ok 1 - x\n# fail 0\n${PASSED}\n${NO_EARLIER}\n` },
  ]);
  assert.deepEqual(lines(), [PASSED, NO_EARLIER]);

  const unwritable = () => { throw Object.assign(new Error('no dir'), { code: 'ENOENT' }); };
  const passed = world({ writeFile: unwritable });
  assert.equal(await check(passed.deps, { log: 'x.log' }), 2);
  assert.equal(passed.lines().at(-1), 'engine sandbox: the log file could not be written: ENOENT');
  const failed = world({ writeFile: unwritable, runTestCommand: runner({ result: { outcome: 'failed', code: 1 } }) });
  assert.equal(await check(failed.deps, { log: 'x.log' }), 1);
});

test('the edge scrubber prints the clone root as <clone> and home as ~ (given and real form)', async () => {
  const base = scratchDir('sbx-scrub-', { realpath: true });
  const real = (name) => { const p = path.join(base, name); fs.mkdirSync(p); return p; };
  const link = (target, name) => { const p = path.join(base, name); fs.symlinkSync(target, p); return p; };
  const clone = real('clone-real');
  const home = real('home-real');
  const checkout = path.join(home, 'code', 'repo');
  fs.mkdirSync(checkout, { recursive: true });
  const cloneLink = link(clone, 'clone-link');
  const homeLink = link(home, 'home-link');
  const scrub = S.edgeScrubber({ clone: cloneLink, checkout, home: homeLink });
  assert.equal(scrub(`${cloneLink}/w and ${clone}/w`), '<clone>/w and <clone>/w');
  assert.equal(scrub(`${homeLink}/a, ${home}/b.`), '~/a, ~/b.');
  assert.equal(scrub(`at ${checkout}/x and ${home}x`), `at <checkout>/x and ${home}x`);
});

test('through a run, a detail naming the working copy prints it under <clone> and home as ~', MACOS_PRINTED_PATHS, async () => {
  const named = runner({ act: (opts) => ({ outcome: 'failed', reason: 'launch-error', detail: `cannot start in ${opts.workingCopy} with ${deps.env.HOME}/cache` }) });
  const { deps, calls, lines } = world({ runTestCommand: named });
  assert.equal(await check(deps), 2);
  const wc = calls.clones[0];
  const root = tempRoot(calls);
  assert.ok(wc.startsWith(root));
  // HOME is the injected env's (a scratch dir), not this machine's os.homedir()
  assert.deepEqual(lines(), [`engine sandbox: the test sandbox could not start on this machine: cannot start in <clone>${wc.slice(root.length)} with ~/cache`]);
});

test('a detail runTest cut inside the clone root or the home prints the fragment as its label', async () => {
  // runTest collapses a setup fault's detail to 400 characters (397 and the ... mark) before the edge scrubber sees it
  const padFor = (prefix, root) => `${'x'.repeat(397 - prefix.length - 1 - (root.length - 3))} `;
  const cutInside = (prefix, root) => `${prefix}${padFor(prefix, root)}${root}/work/rest`;
  let root = null;
  const clone = runner({
    act: () => ({ outcome: 'failed', reason: 'launch-error', detail: cutInside('at ', root) }),
  });
  const c = world({ runTestCommand: clone, mkdtemp: () => { const dir = scratchDir('sbx-'); root = fs.realpathSync(dir); return dir; } });
  assert.equal(await check(c.deps), 2);
  assert.deepEqual(c.lines(), [`engine sandbox: the test sandbox could not start on this machine: at ${padFor('at ', root)}<clone>...`]);

  let home = null;
  const homed = runner({ act: () => ({ outcome: 'failed', reason: 'launch-error', detail: cutInside('in ', home) }) });
  const h = world({ runTestCommand: homed });
  home = h.deps.env.HOME;
  assert.equal(await check(h.deps), 2);
  assert.deepEqual(h.lines(), [`engine sandbox: the test sandbox could not start on this machine: in ${padFor('in ', home)}~...`]);
  // a line no earlier step cut keeps a text that merely ends like a root
  assert.equal(S.edgeScrubber({ home })(`see ${home.slice(0, -3)}`), `see ${home.slice(0, -3)}`);
});

test('a cut fragment is labelled only where a path can start', () => {
  const scrub = S.edgeScrubber({ clone: '/nonexistent-7003/etsXYZ' });
  assert.equal(scrub('dir ab/n...'), 'dir ab/n...');
  assert.equal(scrub('log at ./nonex...'), 'log at ./nonex...');
  assert.equal(scrub('log at /nonex...'), 'log at <clone>...');
  assert.equal(scrub('path="/nonex...'), 'path="<clone>...');
  assert.equal(scrub('/nonexistent-7003/e...'), '<clone>...');
  assert.equal(scrub('err >/nonex...'), 'err ><clone>...');
  assert.equal(scrub('file:///nonexistent-7003/et...'), 'file://<clone>...');
  assert.equal(scrub('\x1b[0m/nonexistent-7003/e...'), '\x1b[0m<clone>...');
  assert.equal(scrub('a|/nonex...'), 'a|<clone>...');
  assert.equal(scrub('err [0m/nonexistent-7003/e...'), 'err [0m<clone>...');
  assert.equal(scrub('[1;31m/nonex...'), '[1;31m<clone>...');
  // a 24-bit colour code is longer than any fixed window behind the fragment, with or without its ESC
  assert.equal(scrub('\x1b[38;2;255;255;255m/nonex...'), '\x1b[38;2;255;255;255m<clone>...');
  assert.equal(scrub('err [38;2;255;255;255m/nonex...'), 'err [38;2;255;255;255m<clone>...');
  assert.equal(scrub('[48;2;10;20;30m/nonexistent-7003/e...'), '[48;2;10;20;30m<clone>...');
  assert.equal(scrub('a[1 b2m/nonex...'), 'a[1 b2m/nonex...');
});

test('a cut fragment that begins several roots is named by the shortest', () => {
  const scrub = S.edgeScrubber({ checkout: '/nonexistent-7003/user/code/repo', home: '/nonexistent-7003/user' });
  assert.equal(scrub('x /nonexistent-7003/us...'), 'x ~...');
  assert.equal(scrub('x /nonexistent-7003/user/code/re...'), 'x ~/code/re...');
});

test('a passed output with a long run of blank lines before ℹ fail 1 exits 1', async () => {
  const output = `ℹ tests 1\n${'\n'.repeat(200000)}ℹ fail 1\n`;
  const { deps, lines } = world({ runTestCommand: runner({ result: { output } }) });
  assert.equal(await check(deps), 1);
  assert.deepEqual(lines(), [FAILED, NO_EARLIER, '  the command passed but its output reports failing tests', UNNAMED, NO_NAMES, ...Array(19).fill('    '), '    ℹ fail 1', ...HINT_REFUSED]);
});

test("a GH_TOKEN in the caller's env reaches no git call", async () => {
  const seen = [];
  const recording = (file, args, opts) => { if (file === 'git') seen.push(opts.env); return run(file, args, opts); };
  const { w, deps } = world({ exec: recording });
  deps.env = { ...deps.env, GH_TOKEN: 'ghp_secret', GITHUB_TOKEN: 'ghs_secret' };
  assert.equal(await check(deps), 0);
  assert.ok(seen.length >= 4, `only ${seen.length} git calls recorded`);
  for (const env of seen) {
    assert.equal(env.GH_TOKEN, undefined);
    assert.equal(env.GITHUB_TOKEN, undefined);
    assert.equal(env.HOME, w.home);
  }
});

test("the default runners are worker.js's and the default temp root is made under /tmp", () => {
  const worker = require(path.join(LIB, 'engine', 'worker'));
  const d = S.defaultSandboxDeps();
  assert.equal(d.runTestCommand, worker.runTestCommand);
  assert.equal(d.runInstallCommand, worker.runInstallCommand);
  assert.equal(d.openPackages, worker.openPackages);
  assert.equal(d.runPlainTestCommand, worker.runPlainTestCommand);
  assert.equal(d.maxListed, S.MAX_LISTED);
  assert.equal(d.rerunPool, S.RERUN_POOL);
  assert.ok(S.RERUN_POOL >= 1 && S.RERUN_POOL <= 4, `RERUN_POOL ${S.RERUN_POOL}`);
  const dir = d.mkdtemp();
  try {
    assert.match(path.basename(dir), /^ets/);
    // /tmp when it is writable; inside the engine's test sandbox it is not, and the root falls back to os.tmpdir().
    let tmpWritable = false;
    try { fs.rmSync(fs.mkdtempSync('/tmp/ets-probe-'), { recursive: true, force: true }); tmpWritable = true; } catch { /* not writable */ }
    const expected = tmpWritable ? fs.realpathSync('/tmp') : fs.realpathSync(require('node:os').tmpdir());
    if (process.platform !== 'win32') assert.equal(fs.realpathSync(path.dirname(dir)), expected);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the default removal leaves nothing of the tree behind, not even a renamed sibling', () => {
  const parent = scratchDir('sbx-rm-');
  const dir = path.join(parent, 'root');
  fs.mkdirSync(path.join(dir, 'a'), { recursive: true });
  S.defaultSandboxDeps().rm(dir);
  assert.deepEqual(fs.readdirSync(parent), []);
});

// --- the failing lists, the rerun outside the sandbox, the hint and the guard check ---

const TWO_LISTS = 'npm test -- --exclude-from tests/loopback-suites.txt --exclude-from tests/sandbox-refused-suites.txt';
const twoListWorld = (over) => world(over, {
  card: cardText({ affected: TWO_LISTS, baseline: `${TWO_LISTS} --full`, guarded: ['.claude-tweaks/policy.yml', 'tests/**'] }),
  policy: 'merge-sensitive-paths: .claude-tweaks/policy.yml,tests/**\n',
  files: { 'tests/loopback-suites.txt': 'tests/y.test.js\n' },
});
const LIVE = 'tests/bin-lib/run-liveness.test.js';
const eleven = [{ file: LIVE, name: 'a live pid reads as live', line: 'ps: operation not permitted' },
  ...Array.from({ length: 10 }, (_, i) => ({ file: LIVE, name: `a refused probe ${i + 1}`, line: 'ps: operation not permitted' }))];
const DRAWN = [
  'engine sandbox (macOS) · engine 6.201.0 - failed',
  "  main's last green run of this check used engine 6.201.0, the same release",
  "  11 tests pass in the ordinary test job and fail under the engine's test sandbox:",
  '    tests/bin-lib/run-liveness.test.js › a live pid reads as live        ps: operation not permitted',
  '    ... 10 more',
  "  Merged, this change would stop the engine's Test step in this repository.",
  '  Write the tests without what the sandbox refuses. A suite that cannot be is listed in',
  '  tests/sandbox-refused-suites.txt; that file is guarded, so the maintainer reads the change before it merges.',
];
const failedWith = (output, extra = {}) => runner({ result: { outcome: 'failed', code: 1, output, ...extra } });
const passedRerun = () => recorder(() => ({ outcome: 'passed', reason: null, code: 0, output: 'ℹ tests 11\nℹ pass 11\nℹ fail 0\n', cut: false, detail: null }));

test('AC1.1: 11 sandbox-only failures print the drawn block exactly', async () => {
  const rerun = passedRerun();
  const { deps, lines, calls } = world({ runTestCommand: failedWith(specOut(eleven)), runPlainTestCommand: rerun, maxListed: 1 });
  assert.equal(await check(deps, { lastGreen: '6.201.0' }), 1);
  assert.deepEqual(lines(), DRAWN);
  assert.deepEqual(S.listLines(eleven, { max: 1 }), DRAWN.slice(3, 5));
  // one rerun for the one failing file, as the card's affected command with that file, outside the sandbox
  assert.equal(rerun.calls.length, 1);
  const r = rerun.calls[0];
  assert.equal(r.command, `${AFFECTED} '${LIVE}'`);
  // the temporary engine folder the sandboxed run used, never the user's own
  assert.equal(r.engineDir, deps.runTestCommand.calls[0].engineDir);
  assert.ok(r.engineDir.startsWith(fs.realpathSync(path.dirname(calls.roots[0]))));
  assert.equal(r.workingCopy, deps.runTestCommand.calls[0].workingCopy);
  assert.equal(r.outDir, deps.runTestCommand.calls[0].outDir);
  assert.equal(r.commandOutput, S.COMMAND_OUTPUT);
  assert.equal(r.silence, deps.runTestCommand.calls[0].silence);
  assert.equal(r.env, deps.env);
});

test('AC1.1: with MAX_LISTED the same run lists 10 and ... 1 more', async () => {
  const { deps, lines } = world({ runTestCommand: failedWith(specOut(eleven)), runPlainTestCommand: passedRerun() });
  assert.equal(await check(deps, { lastGreen: '6.201.0' }), 1);
  assert.equal(S.MAX_LISTED, 10);
  assert.deepEqual(lines().slice(2, 14), [PASS_OUTSIDE(11), ...eleven.slice(0, 10).map((t) => listed(t.file, t.name, t.line)), '    ... 1 more']);
  assert.deepEqual(lines().slice(14), HINT_REFUSED);
});

test('AC3.1 AC3.2: a test failing inside and outside is listed under fail outside too and not counted as sandbox-only', async () => {
  const both = { file: 'tests/a.test.js', name: 'fails anywhere', line: 'expected 1 to equal 2' };
  const other = { file: 'tests/a.test.js', name: 'needs ps', line: 'ps: operation not permitted' };
  const only = { file: 'tests/b.test.js', name: 'needs ps too', line: 'ps: operation not permitted' };
  const rerun = recorder((opts) => {
    if (opts.command === `${AFFECTED} 'tests/a.test.js'`) return { outcome: 'failed', reason: null, code: 1, output: tapOut([both]), cut: false };
    if (opts.command === `${AFFECTED} 'tests/b.test.js'`) return { outcome: 'passed', reason: null, code: 0, output: '', cut: false };
    throw new Error(`unexpected ${opts.command}`);
  });
  const { deps, lines } = world({ runTestCommand: failedWith(specOut([both, other, only])), runPlainTestCommand: rerun });
  assert.equal(await check(deps), 1);
  assert.deepEqual(lines(), [
    FAILED, NO_EARLIER,
    PASS_OUTSIDE(2), listed(other.file, other.name, other.line), listed(only.file, only.name, only.line),
    FAIL_OUTSIDE(1), listed(both.file, both.name, both.line),
    ...HINT_REFUSED,
  ]);
  assert.equal(rerun.calls.length, 2);
});

test('a rerun failing with output that is not node --test output lists its tests as failing outside too', async () => {
  const t = { file: 'tests/a.test.js', name: 'x', line: 'boom' };
  const rerun = recorder(() => ({ outcome: 'failed', reason: null, code: 1, output: 'Segmentation fault\n', cut: false }));
  const { deps, lines } = world({ runTestCommand: failedWith(specOut([t])), runPlainTestCommand: rerun });
  assert.equal(await check(deps), 1);
  assert.deepEqual(lines().slice(2, 4), [FAIL_OUTSIDE(1), listed(t.file, t.name, t.line)]);
});

test('AC4.1 AC4.2: two lists join with " or " and say those files are guarded; one list is the drawn sentence', async () => {
  assert.deepEqual(S.hintLines(['tests/sandbox-refused-suites.txt']), HINT_REFUSED);
  assert.deepEqual(S.hintLines(['tests/loopback-suites.txt', 'tests/sandbox-refused-suites.txt']), [
    MERGED, WRITE, '  tests/loopback-suites.txt or tests/sandbox-refused-suites.txt; those files are guarded, so the maintainer reads the change before it merges.',
  ]);
  assert.deepEqual(S.hintLines([]), [MERGED, '  Write the tests without what the sandbox refuses.']);
  const t = { file: 'tests/x.test.js', name: 'x', line: 'boom' };
  const sandboxed = runner({ expect: `${TWO_LISTS} --full`, result: { outcome: 'failed', code: 1, output: specOut([t]) } });
  const { deps, lines } = twoListWorld({ runTestCommand: sandboxed, runPlainTestCommand: passedRerun() });
  assert.equal(await check(deps), 1);
  assert.deepEqual(lines().slice(-1), ['  tests/loopback-suites.txt or tests/sandbox-refused-suites.txt; those files are guarded, so the maintainer reads the change before it merges.']);
});

test('AC6.1: merge-sensitive-paths without tests/sandbox-refused-suites.txt exits 1 with the miss line though tests pass', async () => {
  const { deps, lines } = world({}, { policy: 'merge-sensitive-paths: .claude-tweaks/policy.yml\n' });
  assert.equal(await check(deps), 1);
  assert.deepEqual(lines(), [FAILED, NO_EARLIER, '  tests/sandbox-refused-suites.txt is not in merge-sensitive-paths: a change to it would merge unread']);
});

test('AC6.2: a card guarded list without .claude-tweaks/policy.yml exits 1 with the guarded-list line', async () => {
  const { deps, lines } = world({}, { card: cardText({ guarded: ['tests/sandbox-refused-suites.txt'] }) });
  assert.equal(await check(deps), 1);
  assert.deepEqual(lines(), [FAILED, NO_EARLIER, "  .claude-tweaks/policy.yml is not on the project card's guarded list: a change to it would merge unread"]);
});

test('AC6.3: an entry tests/** covers the file', async () => {
  const { deps, lines } = world({}, { card: cardText({ guarded: ['.claude-tweaks/policy.yml', 'tests/**'] }), policy: 'merge-sensitive-paths: .claude-tweaks/**,tests/**\n' });
  assert.equal(await check(deps), 0);
  assert.deepEqual(lines(), [PASSED, NO_EARLIER]);
});

test("AC12.1 AC12.2: a failed vitest run (pnpm -C hub test:baseline) exits 1, prints the not-node line and its last 20 lines, makes no rerun, heading the tests fail under the engine's test sandbox", async () => {
  const vitest = [' RUN  v2.1.0 /hub', ...Array.from({ length: 24 }, (_, i) => ` ✓ src/t${i}.test.ts (3 tests) 12ms`), ' FAIL  src/a.test.ts > reads the clock', 'AssertionError: expected 1 to be 2', '', ' Test Files  1 failed | 24 passed (25)', '      Tests  1 failed | 72 passed (73)', ''].join('\n');
  const rerun = recorder();
  const card = cardText({ affected: 'pnpm -C hub test:baseline', baseline: 'pnpm -C hub test:baseline', guarded: ['.claude-tweaks/policy.yml'] });
  const { deps, lines } = world({ runTestCommand: runner({ expect: 'pnpm -C hub test:baseline', result: { outcome: 'failed', code: 1, output: vitest } }), runPlainTestCommand: rerun }, { card, policy: 'merge-sensitive-paths: .claude-tweaks/policy.yml\n' });
  assert.equal(await check(deps), 1);
  const tail = vitest.split('\n').slice(-21, -1).map((l) => `    ${l.trim().replace(/ +/g, ' ')}`);
  assert.equal(tail.length, 20);
  assert.deepEqual(lines(), [FAILED, NO_EARLIER, UNNAMED, NOT_NODE, ...tail, MERGED, '  Write the tests without what the sandbox refuses.']);
  assert.equal(rerun.calls.length, 0);
});

test("AC13.1: node --test output with tests.affected starting yarn lists under n tests fail under the engine's test sandbox and makes no rerun", async () => {
  const tests = [{ file: 'tests/a.test.js', name: 'a', line: 'ps: operation not permitted' }, { file: 'tests/b.test.js', name: 'b', line: null }];
  const rerun = recorder();
  const card = cardText({ affected: 'yarn test', baseline: 'yarn test --all', guarded: ['.claude-tweaks/policy.yml'] });
  const output = specOut(tests).replace('  Error: null', '    at file:///x/tests/b.test.js:3:9');
  const { deps, lines } = world({ runTestCommand: runner({ expect: 'yarn test --all', result: { outcome: 'failed', code: 1, output } }), runPlainTestCommand: rerun }, { card, policy: 'merge-sensitive-paths: .claude-tweaks/policy.yml\n' });
  assert.equal(await check(deps), 1);
  assert.deepEqual(lines(), [
    FAILED, NO_EARLIER, "  2 tests fail under the engine's test sandbox:",
    listed('tests/a.test.js', 'a', 'ps: operation not permitted'), listed('tests/b.test.js', 'b', '(no failure line)'),
    MERGED, '  Write the tests without what the sandbox refuses.',
  ]);
  assert.equal(rerun.calls.length, 0);
  assert.equal(S.rerunnable({ tests: { affected: 'yarn test' } }), false);
  assert.equal(S.rerunnable({ tests: { affected: 'node --test tests' } }), true);
  assert.equal(S.rerunnable({ tests: { affected: 'npm test' } }), true);
  assert.equal(S.rerunnable({ tests: { affected: 'npm tester' } }), false);
  assert.equal(S.rerunnable({ tests: { affected: 'nodemon x' } }), false);
});

test('AC14.1: a card naming no --exclude-from list passes the guard check on the settings file alone', async () => {
  const card = cardText({ affected: 'npm test', baseline: 'npm test -- --full', guarded: ['.claude-tweaks/policy.yml'] });
  const { deps, lines } = world({ runTestCommand: runner({ expect: 'npm test -- --full' }) }, { card, policy: 'merge-sensitive-paths: .claude-tweaks/policy.yml\n' });
  assert.equal(await check(deps), 0);
  assert.deepEqual(lines(), [PASSED, NO_EARLIER]);
});

test('AC17.1: --exclude-from=tests/a.txt is found like the spaced form', () => {
  const card = { tests: { affected: 'npm test -- --exclude-from=tests/a.txt', baseline: 'npm test -- --exclude-from tests/b.txt --exclude-from=tests/a.txt --full' } };
  assert.deepEqual(S.excludeLists(card), ['tests/a.txt', 'tests/b.txt']);
  assert.deepEqual(S.excludeLists({ tests: { affected: 'npm test', baseline: 'npm test -- --exclude-from' } }), []);
  const misses = S.guardMisses({ card: { ...card, guarded: ['.claude-tweaks/policy.yml', 'tests/b.txt'] }, policyText: 'merge-sensitive-paths: .claude-tweaks/policy.yml,tests/**\n', exists: () => true });
  assert.deepEqual(misses, ["  tests/a.txt is not on the project card's guarded list: a change to it would merge unread"]);
});

test('a list path missing from the checkout is a miss', async () => {
  const card = cardText({ affected: 'npm test -- --exclude-from tests/missing.txt', guarded: ['.claude-tweaks/policy.yml', 'tests/**'] });
  const { deps, lines } = world({}, { card, policy: 'merge-sensitive-paths: .claude-tweaks/policy.yml,tests/**\n' });
  assert.equal(await check(deps), 1);
  assert.deepEqual(lines(), [FAILED, NO_EARLIER, "  tests/missing.txt is named by the project card's test commands but is not in the checkout"]);
});

test('a policy with no merge-sensitive-paths misses every path', async () => {
  const card = { tests: { affected: 'npm test -- --exclude-from tests/r.txt', baseline: 'npm test' }, guarded: ['.claude-tweaks/policy.yml', 'tests/r.txt'] };
  const expected = ['  .claude-tweaks/policy.yml is not in merge-sensitive-paths: a change to it would merge unread', '  tests/r.txt is not in merge-sensitive-paths: a change to it would merge unread'];
  assert.deepEqual(S.guardMisses({ card, policyText: 'autonomy: trusted\n', exists: () => true }), expected);
  assert.deepEqual(S.guardMisses({ card, policyText: null, exists: () => true }), expected);
  // a policy file missing from the clone is a miss of its own
  const { deps, lines } = world({}, { policy: null });
  assert.equal(await check(deps), 1);
  assert.deepEqual(lines(), [FAILED, NO_EARLIER,
    '  .claude-tweaks/policy.yml is not in the checkout: merge-sensitive-paths cannot guard anything',
    '  tests/sandbox-refused-suites.txt is not in merge-sensitive-paths: a change to it would merge unread']);
});

test('a failing file with a glob character is never rerun and is listed as could not be run again', async () => {
  const globbed = [{ file: 'tests/a[1].test.js', name: 'x', line: 'boom' }, { file: 'tests/b*.test.js', name: 'y', line: 'boom' }];
  const rerun = recorder();
  const { deps, lines } = world({ runTestCommand: failedWith(specOut(globbed)), runPlainTestCommand: rerun });
  assert.equal(await check(deps), 1);
  assert.deepEqual(lines().slice(2, 5), [NOT_RUN(2), listed('tests/a[1].test.js', 'x', 'boom'), listed('tests/b*.test.js', 'y', 'boom')]);
  assert.equal(rerun.calls.length, 0);
});

test('a rerun that times out (interrupted silence) is could not be run again', async () => {
  // a launch error or a thrown error keeps its cause in the refusal column; a quiet rerun has none to keep
  const answers = [
    [() => ({ outcome: 'interrupted', reason: 'silence', code: null, output: '', cut: false, notes: [] }), 'boom'],
    [() => ({ outcome: 'failed', reason: 'launch-error', code: null, output: '', cut: false, notes: ['spawn ENOENT', 'later note'] }), 'boom (rerun failed: spawn ENOENT)'],
    [() => ({ outcome: 'failed', reason: 'launch-error', code: null, output: '', cut: false, notes: [] }), 'boom (rerun failed: launch-error)'],
    [() => { throw new Error('the test command could not be started'); }, 'boom (rerun failed: the test command could not be started)'],
  ];
  for (const [answer, refusal] of answers) {
    const t = { file: 'tests/a.test.js', name: 'x', line: 'boom' };
    const rerun = recorder(answer);
    const { deps, lines } = world({ runTestCommand: failedWith(specOut([t])), runPlainTestCommand: rerun });
    assert.equal(await check(deps), 1);
    assert.deepEqual(lines(), [FAILED, NO_EARLIER, NOT_RUN(1), listed(t.file, t.name, refusal), ...HINT_REFUSED]);
    assert.equal(rerun.calls.length, 1);
  }
});

test('a rerun that throws shows the first line of its error, collapsed and scrubbed, in the refusal column', MACOS_PRINTED_PATHS, async () => {
  const t = { file: 'tests/a.test.js', name: 'x', line: 'boom' };
  const rerun = recorder((opts) => { throw new Error(`cannot   start in ${opts.workingCopy}\n    at worker.js:1:1`); });
  const { deps, calls, lines } = world({ runTestCommand: failedWith(specOut([t])), runPlainTestCommand: rerun });
  assert.equal(await check(deps), 1);
  const wc = calls.clones[0];
  const root = tempRoot(calls);
  assert.ok(wc.startsWith(root));
  assert.deepEqual(lines().slice(2, 4), [NOT_RUN(1), listed(t.file, t.name, `boom (rerun failed: cannot start in <clone>${wc.slice(root.length)})`)]);
});

test('a cut spec output with no failing section exits 1 with the unnamed heading and (the output was cut)', async () => {
  const { deps, lines } = world({ runTestCommand: failedWith('[output cut: 1200 of 2400000 characters kept]\nℹ tests 40\nℹ pass 38\nℹ fail 2\n', { cut: true }) });
  assert.equal(await check(deps), 1);
  assert.deepEqual(lines(), [
    FAILED, NO_EARLIER, UNNAMED, NO_NAMES,
    '    [output cut: 1200 of 2400000 characters kept]', '    ℹ tests 40', '    ℹ pass 38', '    ℹ fail 2',
    '  (the output was cut)', ...HINT_REFUSED,
  ]);
});

test('an abort during the reruns exits 1 with the interrupted line', async () => {
  const tests = [{ file: 'tests/a.test.js', name: 'x', line: 'boom' }, { file: 'tests/b.test.js', name: 'y', line: 'boom' }];
  const answers = [
    (controller) => () => { controller.abort('engine-restart'); return { outcome: 'interrupted', reason: 'engine-restart', code: null, output: '', cut: false }; },
    (controller) => () => { controller.abort('engine-restart'); throw new Error('the launch was stopped before it started'); },
    (controller) => () => { controller.abort('pause'); return { outcome: 'failed', reason: null, code: 1, output: '', cut: false }; },
  ];
  // with a second file left and with none: the stop is read after the rerun that saw it, not only before the next
  for (const [answer, failing] of answers.flatMap((a) => [[a, tests], [a, tests.slice(0, 1)]])) {
    const controller = new AbortController();
    const rerun = recorder(answer(controller));
    // the policy misses a list too: an interrupted run prints no guard-miss line after the interrupted one
    const { deps, lines } = world({ runTestCommand: failedWith(specOut(failing)), runPlainTestCommand: rerun, signal: controller.signal }, { policy: 'merge-sensitive-paths: .claude-tweaks/policy.yml\n' });
    assert.equal(await check(deps), 1);
    const reason = controller.signal.reason === 'pause' ? 'pause' : 'engine-restart';
    assert.deepEqual(lines(), [`engine sandbox: the run was interrupted: ${reason}`]);
    assert.equal(rerun.calls.length, 1);
  }
});

test('an interrupted Test step prints no guard-miss line after the interrupted one', async () => {
  const { deps, lines } = world({ runTestCommand: runner({ result: { outcome: 'interrupted', reason: 'pause', code: null } }) }, { policy: null });
  assert.equal(await check(deps), 1);
  assert.deepEqual(lines(), ['engine sandbox: the run was interrupted: pause']);
});

test('a listed name naming the clone path prints <clone>', MACOS_PRINTED_PATHS, async () => {
  const named = runner({ act: (opts) => ({ outcome: 'failed', code: 1, output: specOut([{ file: 'tests/x.test.js', name: `reads ${opts.workingCopy}/fixture.json`, line: 'boom' }]) }) });
  const { deps, calls, lines } = world({ runTestCommand: named, runPlainTestCommand: passedRerun() });
  assert.equal(await check(deps), 1);
  const wc = calls.clones[0];
  const root = tempRoot(calls);
  assert.ok(wc.startsWith(root));
  assert.equal(lines()[3], listed('tests/x.test.js', `reads <clone>${wc.slice(root.length)}/fixture.json`, 'boom'));
  assert.ok(!lines().some((l) => l.includes(root)));
});

test('a 200000-character output with no newline gives its tail as one cut line', async () => {
  const { deps, lines } = world({ runTestCommand: failedWith('x'.repeat(200000)) });
  assert.equal(await check(deps), 1);
  assert.deepEqual(lines(), [FAILED, NO_EARLIER, UNNAMED, NOT_NODE, `    ${'x'.repeat(197)}...`, ...HINT_REFUSED]);
});

test('the rerun command is tests.affected plus the one file', async () => {
  // TAP (Node 22's default) with the location absolute in the working copy: the file is read relative to it
  const tap = runner({ expect: `${TWO_LISTS} --full`, act: (opts) => ({ outcome: 'failed', code: 1, output: tapOut([{ file: `${opts.workingCopy}/tests/x.test.js`, name: 'x', line: 'boom' }]) }) });
  const rerun = recorder((opts) => {
    if (opts.command !== "npm test -- --exclude-from tests/loopback-suites.txt --exclude-from tests/sandbox-refused-suites.txt 'tests/x.test.js'") throw new Error(`unexpected ${opts.command}`);
    return { outcome: 'passed', reason: null, code: 0, output: '', cut: false };
  });
  const { deps, lines } = twoListWorld({ runTestCommand: tap, runPlainTestCommand: rerun });
  assert.equal(await check(deps), 1);
  assert.equal(rerun.calls.length, 1);
  assert.deepEqual(lines().slice(2, 4), [PASS_OUTSIDE(1), listed('tests/x.test.js', 'x', 'boom')]);
});

test('lastLines keeps the last 20 lines of an output, blank ones included', () => {
  assert.deepEqual(S.lastLines(''), []);
  assert.deepEqual(S.lastLines('a\n'), ['a']);
  assert.deepEqual(S.lastLines('\n\na\n\nb'), ['', '', 'a', '', 'b']);
  const many = Array.from({ length: 30 }, (_, i) => `l${i}`).join('\n');
  assert.deepEqual(S.lastLines(`${many}\n`), Array.from({ length: 20 }, (_, i) => `l${i + 10}`));
});

test('a failing path with a space and a quote reaches the rerun as one single-quoted shell word', async () => {
  const t = { file: "tests/it's a.test.js", name: 'x', line: 'boom' };
  const rerun = recorder(() => ({ outcome: 'passed', reason: null, code: 0, output: '', cut: false }));
  const { deps, lines } = world({ runTestCommand: failedWith(specOut([t])), runPlainTestCommand: rerun });
  assert.equal(await check(deps), 1);
  assert.equal(rerun.calls.length, 1);
  assert.equal(rerun.calls[0].command, `${AFFECTED} 'tests/it'\\''s a.test.js'`);
  assert.deepEqual(lines().slice(2, 4), [PASS_OUTSIDE(1), listed(t.file, 'x', 'boom')]);
});

test('a null test name prints (unnamed test) and never matches a null name in the rerun', async () => {
  assert.deepEqual(S.listLines([{ file: 'tests/a.test.js', name: null, line: null }]), ['    tests/a.test.js › (unnamed test)        (no failure line)']);
  // spec ✖ lines with no duration parse to a null name
  const unnamed = ['ℹ tests 2', 'ℹ fail 2', '', '✖ failing tests:', '', 'test at tests/a.test.js:2:1', '✖ odd', '  Error: boom', ''].join('\n');
  const failedAgain = recorder(() => ({ outcome: 'failed', reason: null, code: 1, output: unnamed, cut: false }));
  const f = world({ runTestCommand: failedWith(unnamed), runPlainTestCommand: failedAgain });
  assert.equal(await check(f.deps), 1);
  assert.deepEqual(f.lines().slice(2, 4), [FAIL_OUTSIDE(1), listed('tests/a.test.js', '(unnamed test)', 'boom')]);
  // a rerun naming another test in the file still counts against the unnamed one
  const other = specOut([{ file: 'tests/a.test.js', name: 'y', line: 'boom' }]);
  const g = world({ runTestCommand: failedWith(unnamed), runPlainTestCommand: recorder(() => ({ outcome: 'failed', reason: null, code: 1, output: other, cut: false })) });
  assert.equal(await check(g.deps), 1);
  assert.deepEqual(g.lines().slice(2, 3), [FAIL_OUTSIDE(1)]);
  const p = world({ runTestCommand: failedWith(unnamed), runPlainTestCommand: passedRerun() });
  assert.equal(await check(p.deps), 1);
  assert.deepEqual(p.lines().slice(2, 4), [PASS_OUTSIDE(1), listed('tests/a.test.js', '(unnamed test)', 'boom')]);
});

test('a missing settings file has its own line, not the card-list one', () => {
  const card = { tests: { affected: 'npm test', baseline: 'npm test' }, guarded: ['.claude-tweaks/policy.yml'] };
  assert.deepEqual(S.guardMisses({ card, policyText: null, exists: () => false }), ['  .claude-tweaks/policy.yml is not in the checkout: merge-sensitive-paths cannot guard anything']);
});

test('a node --test rerun that fails naming no test lists its tests as failing outside too', async () => {
  const t = { file: 'tests/a.test.js', name: 'x', line: 'boom' };
  const rerun = recorder(() => ({ outcome: 'failed', reason: null, code: 1, output: 'ℹ tests 1\nℹ pass 0\nℹ fail 1\n', cut: false }));
  const { deps, lines } = world({ runTestCommand: failedWith(specOut([t])), runPlainTestCommand: rerun });
  assert.equal(await check(deps), 1);
  assert.deepEqual(lines().slice(2, 4), [FAIL_OUTSIDE(1), listed(t.file, t.name, t.line)]);
});

test('--log holds the test output before the reruns start, so a job cancelled during them still has it', async () => {
  const t = { file: 'tests/a.test.js', name: 'x', line: 'boom' };
  const out = specOut([t]);
  const logFile = path.join(scratchDir('sbx-log-'), 'out.log');
  let seen = null;
  const rerun = recorder(() => {
    seen = fs.existsSync(logFile) ? fs.readFileSync(logFile, 'utf8') : null;
    return { outcome: 'failed', reason: null, code: 1, output: out, cut: false };
  });
  const { deps, lines } = world({ runTestCommand: failedWith(out), runPlainTestCommand: rerun, writeFile: (file, text) => fs.writeFileSync(file, text) });
  assert.equal(await check(deps, { log: logFile }), 1);
  assert.equal(rerun.calls.length, 1);
  assert.equal(seen, `${out}\n`);
  assert.equal(fs.readFileSync(logFile, 'utf8'), `${out}\n${lines().map((l) => `${l}\n`).join('')}`);
});

test("TAP composed as runTestCommand composes it lists and counts each failing test once", async () => {
  const { createFailureCollector, composeFailingOutput } = require(path.join(LIB, 'engine', 'failing-output'));
  // worker.js's runSandboxed: the collector fed the whole output, then composed with the kept tail
  const composed = (text) => {
    const collector = createFailureCollector({ limit: S.COMMAND_OUTPUT });
    collector.feed(text, 'stdout');
    return composeFailingOutput(collector.result(), { tail: text, total: text.length, limit: S.COMMAND_OUTPUT });
  };
  const tests = [{ file: 'tests/a.test.js', name: 'x', line: 'boom' }, { file: 'tests/a.test.js', name: 'y', line: 'bang' }, { file: 'tests/b.test.js', name: 'z', line: 'boom' }];
  const output = composed(tapOut(tests));
  // the composed text holds every failure block twice: the kept blocks, then the tail
  assert.equal(output.split('not ok 1 - x').length - 1, 2);
  const rerun = passedRerun();
  const { deps, lines } = world({ runTestCommand: failedWith(output), runPlainTestCommand: rerun });
  assert.equal(await check(deps), 1);
  assert.deepEqual(lines(), [FAILED, NO_EARLIER, PASS_OUTSIDE(3), ...tests.map((t) => listed(t.file, t.name, t.line)), ...HINT_REFUSED]);
  assert.deepEqual(rerun.calls.map((c) => c.command), [`${AFFECTED} 'tests/a.test.js'`, `${AFFECTED} 'tests/b.test.js'`]);
  // with no rerun, the count is the distinct tests too
  const card = cardText({ affected: 'yarn test', baseline: 'yarn test --all', guarded: ['.claude-tweaks/policy.yml'] });
  const y = world({ runTestCommand: runner({ expect: 'yarn test --all', result: { outcome: 'failed', code: 1, output } }) }, { card, policy: 'merge-sensitive-paths: .claude-tweaks/policy.yml\n' });
  assert.equal(await check(y.deps), 1);
  assert.deepEqual(y.lines().slice(2, 6), ["  3 tests fail under the engine's test sandbox:", ...tests.map((t) => listed(t.file, t.name, t.line))]);
});

test('the reruns run up to rerunPool at once, each file once, and the lists keep the log order', async () => {
  const tests = ['a', 'b', 'c', 'd', 'e'].map((f) => ({ file: `tests/${f}.test.js`, name: f, line: 'boom' }));
  let active = 0;
  let peak = 0;
  // later files finish first, so the completion order is the reverse of the log order
  const rerun = recorder(async (opts) => {
    active += 1;
    peak = Math.max(peak, active);
    const at = tests.findIndex((t) => opts.command.endsWith(`'${t.file}'`));
    await new Promise((resolve) => setTimeout(resolve, (tests.length - at) * 15));
    active -= 1;
    // the third file fails outside too
    return at === 2
      ? { outcome: 'failed', reason: null, code: 1, output: specOut([tests[2]]), cut: false, notes: [] }
      : { outcome: 'passed', reason: null, code: 0, output: '', cut: false, notes: [] };
  });
  const { deps, lines } = world({ runTestCommand: failedWith(specOut(tests)), runPlainTestCommand: rerun, rerunPool: 3 });
  assert.equal(await check(deps), 1);
  assert.equal(peak, 3);
  assert.equal(rerun.calls.length, 5);
  assert.deepEqual(rerun.calls.map((c) => c.command).sort(), tests.map((t) => `${AFFECTED} '${t.file}'`).sort());
  const outside = tests.filter((_, i) => i !== 2);
  assert.deepEqual(lines(), [
    FAILED, NO_EARLIER,
    PASS_OUTSIDE(4), ...outside.map((t) => listed(t.file, t.name, t.line)),
    FAIL_OUTSIDE(1), listed(tests[2].file, tests[2].name, tests[2].line),
    ...HINT_REFUSED,
  ]);
});

test('a stop seen by one rerun starts no new rerun and waits for the ones running', async () => {
  const tests = ['a', 'b', 'c', 'd'].map((f) => ({ file: `tests/${f}.test.js`, name: f, line: 'boom' }));
  let running = 0;
  let endedAfterStop = 0;
  const rerun = recorder(async (opts) => {
    running += 1;
    const first = opts.command.endsWith("'tests/a.test.js'");
    await new Promise((resolve) => setTimeout(resolve, first ? 5 : 30));
    running -= 1;
    if (first) return { outcome: 'interrupted', reason: 'engine-restart', code: null, output: '', cut: false, notes: [] };
    endedAfterStop += 1;
    return { outcome: 'passed', reason: null, code: 0, output: '', cut: false, notes: [] };
  });
  const { deps, lines } = world({ runTestCommand: failedWith(specOut(tests)), runPlainTestCommand: rerun, rerunPool: 2 });
  assert.equal(await check(deps), 1);
  assert.deepEqual(lines(), ['engine sandbox: the run was interrupted: engine-restart']);
  // a and b started together; c and d never started; b was awaited before the run ended
  assert.equal(rerun.calls.length, 2);
  assert.equal(endedAfterStop, 1);
  assert.equal(running, 0);
});
