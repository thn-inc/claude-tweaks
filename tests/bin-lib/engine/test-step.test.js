'use strict';
// The engine's Test step (#6384, Task 8): the card's command goes through the sandboxed runner of worker.js and no other
// way, the working copy is put at the committed tree before and after it, and only a moved HEAD or index is a fault.
// A recording `runTestCommand` stands in for the runner; the git is real.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const LIB = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib');
const ENGINE_DIR = path.join(LIB, 'engine');
const { runTest } = require(path.join(ENGINE_DIR, 'test-step'));
const { loadProcess } = require(path.join(ENGINE_DIR, 'shapes'));
const { run } = require(path.join(LIB, 'engine-exec', 'exec'));
const { stripComments, stripperVerdict, STRIPPER_VERDICT_MESSAGES } = require('../../helpers/strip-comments');
const { walk, spawnSites } = require('../../helpers/engine-spawn-scan').spawnScan({ stripComments, stripperVerdict, STRIPPER_VERDICT_MESSAGES });
const { readText } = require('../../helpers/read-skill');

const PROC = loadProcess();
const PROJECT = { tests: { affected: 'npm test' } };

const roots = [];
test.after(() => roots.forEach((d) => fs.rmSync(d, { recursive: true, force: true })));

function world() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'engine-test-step-')));
  roots.push(root);
  const home = path.join(root, 'home');
  fs.mkdirSync(home);
  const itemDir = path.join(root, 'engine', 'items', 'widgets-7');
  const workDir = path.join(itemDir, 'work');
  fs.mkdirSync(workDir, { recursive: true });
  const sh = (...args) => {
    const r = run('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.invalid', '-c', 'init.defaultBranch=trunk', '-c', 'commit.gpgsign=false', ...args], { cwd: workDir, env: { PATH: process.env.PATH, HOME: home, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' } });
    assert.strictEqual(r.code, 0, `git ${args.join(' ')}: ${r.stderr}`);
    return r.stdout.trim();
  };
  sh('init');
  fs.writeFileSync(path.join(workDir, 'a.txt'), 'a\n');
  sh('add', '-A');
  sh('commit', '-m', 'seed');
  const github = { gitEnv: () => ({ PATH: process.env.PATH, HOME: home }), scrub: (s) => String(s), host: 'github.test' };
  const w = {
    root, itemDir, workDir, sh, tree: sh('rev-parse', 'HEAD^{tree}'), head: sh('rev-parse', 'HEAD'),
    ctx: (extra = {}) => ({ proc: PROC, projectCard: PROJECT, itemDir, workDir, exec: run, github, ...extra }),
  };
  return w;
}

// A runner that records what it was given and does `act` in the working copy; `result` is what it resolves to.
function fakeRunner(w, { result = {}, act } = {}) {
  const calls = [];
  const fn = async (opts) => {
    calls.push(opts);
    if (act) act(w, opts);
    return { outcome: 'passed', reason: null, code: 0, signal: null, output: '', cut: false, detail: null, ...result };
  };
  fn.calls = calls;
  return fn;
}

const go = (w, runner, extra = {}) => runTest({ ctx: w.ctx(extra.ctx), tree: w.tree, signal: extra.signal, runTestCommand: runner });
const status = (w) => w.sh('status', '--porcelain');

// ---- AC8.1 ----

test('AC8.1: the test command is started through runTestCommand and the engine module loads no child_process', async () => {
  const w = world();
  const runner = fakeRunner(w);
  const r = await go(w, runner);
  assert.strictEqual(r.outcome, 'passed');
  assert.strictEqual(runner.calls.length, 1);
  const o = runner.calls[0];
  assert.strictEqual(o.command, 'npm test');
  assert.strictEqual(o.workingCopy, w.workDir);
  assert.strictEqual(o.outDir, w.itemDir);
  assert.strictEqual(o.commandOutput, PROC.worker.commandOutput);
  assert.strictEqual(o.silence, PROC.worker.silence);

  // the engine's own scan (spawn-scan.test.js's matcher and walk, shared): this file is walked, and holds no load or call
  const file = path.join(ENGINE_DIR, 'test-step.js');
  const raw = readText(file);
  assert.ok(walk(ENGINE_DIR).includes(file), 'the engine walk does not reach test-step.js');
  assert.deepStrictEqual(spawnSites(raw), [], 'test-step.js loads child_process or names a spawn function (or the stripper mis-parsed it)');
  // go-red self-test: the shared matcher sees a load and a call in the same shape
  assert.ok(spawnSites("const cp = require('node:child_process'); cp.spawn('x');").length >= 2);
  // the default runner is worker.js's, the one that holds the sandbox guard
  const kept = stripComments(raw);
  assert.ok(/runTestCommand\s*=\s*require\(\s*'\.\/worker'\s*\)\.runTestCommand/.test(kept));
});

test('the command is the one handed in, else the card\'s tests.affected', async () => {
  const w = world();
  const runner = fakeRunner(w);
  await runTest({ ctx: w.ctx(), tree: w.tree, command: 'node --test x', runTestCommand: runner });
  assert.strictEqual(runner.calls[0].command, 'node --test x');
  const r = await runTest({ ctx: w.ctx({ projectCard: { tests: {} } }), tree: w.tree, runTestCommand: runner });
  assert.strictEqual(r.setupFault, true);
  assert.strictEqual(runner.calls.length, 1);
});

test('ctx.dir is the runner\'s engineDir, the folder the engine resolved', async () => {
  const w = world();
  const runner = fakeRunner(w);
  await go(w, runner, { ctx: { dir: path.join(w.root, 'engine') } });
  assert.strictEqual(runner.calls[0].engineDir, path.join(w.root, 'engine'));
});

test('ctx.outDir is the runner\'s outDir when there is one', async () => {
  const w = world();
  const runner = fakeRunner(w);
  await go(w, runner, { ctx: { outDir: path.join(w.root, 'out') } });
  assert.strictEqual(runner.calls[0].outDir, path.join(w.root, 'out'));
});

// ---- results ----

test('a failing command (outcome failed, reason null) returns the failing output and cut', async () => {
  const w = world();
  const r = await go(w, fakeRunner(w, { result: { outcome: 'failed', code: 1, output: 'not ok 1\n', cut: true } }));
  assert.strictEqual(r.outcome, 'failed');
  assert.strictEqual(r.reason, null);
  assert.strictEqual(r.output, 'not ok 1\n');
  assert.strictEqual(r.cut, true);
  assert.strictEqual(r.setupFault, false);
  assert.strictEqual(r.treeMoved, false);
});

test('failed with reason launch-error sets setupFault and is not reported as a test failure', async () => {
  const w = world();
  const r = await go(w, fakeRunner(w, { result: { outcome: 'failed', reason: 'launch-error', detail: 'sandbox-exec exit 71' } }));
  assert.strictEqual(r.setupFault, true);
  assert.strictEqual(r.reason, 'launch-error');
  assert.strictEqual(r.detail, 'sandbox-exec exit 71');
});

test('AC14.1: a failing install is faultStep install; a test command launch-error is faultStep test; a passed run is faultStep null', async () => {
  const w = world();
  const bad = fakeRunner(w, { result: { outcome: 'failed', reason: 'exit', code: 1, output: 'ERR boom\n' } });
  const installFault = await goInstall(w, fakeRunner(w), bad);
  assert.strictEqual(installFault.setupFault, true);
  assert.strictEqual(installFault.faultStep, 'install');
  const testFault = await go(w, fakeRunner(w, { result: { outcome: 'failed', reason: 'launch-error', detail: 'sandbox-exec exit 71' } }));
  assert.strictEqual(testFault.faultStep, 'test');
  assert.strictEqual((await go(w, fakeRunner(w))).faultStep, null);
  assert.strictEqual((await go(w, fakeRunner(w, { result: { outcome: 'failed', reason: null, output: 'not ok 1\n' } }))).faultStep, null, 'a failing test is no fault');
  assert.strictEqual((await go(w, fakeRunner(w), { signal: { aborted: true, reason: 'pause' } })).faultStep, null);
  assert.strictEqual((await go(w, fakeRunner(w), { ctx: { projectCard: {} } })).faultStep, 'test', 'no tests.affected');
  const moved = await go(w, fakeRunner(w, { act: () => w.sh('commit', '--allow-empty', '-m', 'x') }));
  assert.strictEqual(moved.treeMoved, true);
  assert.strictEqual(moved.faultStep, 'test');
});

test('an interrupted command is not a failure', async () => {
  for (const reason of ['pause', 'engine-restart', 'silence']) {
    const w = world();
    const r = await go(w, fakeRunner(w, { result: { outcome: 'interrupted', reason } }));
    assert.strictEqual(r.outcome, 'interrupted');
    assert.strictEqual(r.reason, reason);
    assert.strictEqual(r.setupFault, false);
    assert.strictEqual(r.treeMoved, false);
  }
});

test('an interrupted command still leaves the working copy at the tree', async () => {
  const w = world();
  await go(w, fakeRunner(w, { result: { outcome: 'interrupted', reason: 'pause' }, act: (x) => fs.writeFileSync(path.join(x.workDir, 'half.txt'), 'x') }));
  assert.strictEqual(status(w), '');
});

test('an already aborted signal is interrupted before anything runs', async () => {
  const w = world();
  const runner = fakeRunner(w);
  const r = await go(w, runner, { signal: { aborted: true, reason: 'pause' } });
  assert.strictEqual(r.outcome, 'interrupted');
  assert.strictEqual(r.reason, 'pause');
  assert.strictEqual(r.setupFault, false);
  assert.strictEqual(runner.calls.length, 0);
  const again = await go(w, runner, { signal: { aborted: true } });
  assert.strictEqual(again.reason, 'engine-restart');
});

// ---- the working copy ----

test('the working copy is put at the tree before the command and after it', async () => {
  const w = world();
  fs.writeFileSync(path.join(w.workDir, 'stray.txt'), 'left by the build step\n');
  fs.writeFileSync(path.join(w.workDir, 'a.txt'), 'edited\n');
  let seen;
  const runner = fakeRunner(w, { act: (x) => { seen = { stray: fs.existsSync(path.join(x.workDir, 'stray.txt')), a: fs.readFileSync(path.join(x.workDir, 'a.txt'), 'utf8') }; } });
  await go(w, runner);
  assert.deepStrictEqual(seen, { stray: false, a: 'a\n' });
});

test('an untracked file and a changed tracked file left by the command are not a fault and are put back', async () => {
  const w = world();
  const r = await go(w, fakeRunner(w, { act: (x) => {
    fs.writeFileSync(path.join(x.workDir, 'new.txt'), 'n\n');
    fs.writeFileSync(path.join(x.workDir, 'a.txt'), 'changed\n');
  } }));
  assert.strictEqual(r.outcome, 'passed');
  assert.strictEqual(r.treeMoved, false);
  assert.strictEqual(r.setupFault, false);
  assert.strictEqual(status(w), '');
  assert.strictEqual(fs.readFileSync(path.join(w.workDir, 'a.txt'), 'utf8'), 'a\n');
});

test('treeMoved is true when HEAD moved, and runTest makes no commit of its own', async () => {
  const w = world();
  const r = await go(w, fakeRunner(w, { act: (x) => { fs.writeFileSync(path.join(x.workDir, 'b.txt'), 'b\n'); x.sh('add', '-A'); x.sh('commit', '-m', 'sneaked'); } }));
  assert.strictEqual(r.treeMoved, true);
  assert.strictEqual(r.setupFault, true);
  assert.match(r.detail, /moved/);
  assert.ok(!r.detail.includes('\n'));
  // a clean run leaves the log as it was
  const w2 = world();
  await go(w2, fakeRunner(w2));
  assert.strictEqual(w2.sh('rev-parse', 'HEAD'), w2.head);
  assert.strictEqual(w2.sh('rev-list', '--count', 'HEAD'), '1');
});

test('treeMoved is true when HEAD moved to a commit of the same tree', async () => {
  const w = world();
  const r = await go(w, fakeRunner(w, { act: (x) => x.sh('commit', '--allow-empty', '-m', 'empty') }));
  assert.strictEqual(r.treeMoved, true);
  assert.strictEqual(r.setupFault, true);
});

test('treeMoved is true when only the index moved', async () => {
  const w = world();
  const r = await go(w, fakeRunner(w, { act: (x) => { fs.writeFileSync(path.join(x.workDir, 'b.txt'), 'b\n'); x.sh('add', 'b.txt'); } }));
  assert.strictEqual(r.treeMoved, true);
  assert.strictEqual(r.setupFault, true);
});

test('a nested repository left by the command is a setup fault with one printable line, not a throw', async () => {
  const w = world();
  const r = await go(w, fakeRunner(w, { act: (x) => {
    fs.mkdirSync(path.join(x.workDir, 'inner', '.git'), { recursive: true });
    fs.writeFileSync(path.join(x.workDir, 'inner', '.git', 'HEAD'), 'ref: refs/heads/x\n');
  } }));
  assert.strictEqual(r.setupFault, true);
  assert.strictEqual(r.outcome, 'passed');
  assert.match(r.detail, /\.git|nested|repositor/i);
  assert.ok(!/[\x00-\x1f\x7f-\x9f]/.test(r.detail));
});

test('a nested repository already in the working copy before the command is a setup fault and the command does not run', async () => {
  const w = world();
  fs.mkdirSync(path.join(w.workDir, 'inner', '.git'), { recursive: true });
  const runner = fakeRunner(w);
  const r = await go(w, runner);
  assert.strictEqual(r.setupFault, true);
  assert.strictEqual(runner.calls.length, 0);
});

test('a runTestCommand that throws is a setup fault with the detail on one line', async () => {
  const w = world();
  const runner = async () => { throw new Error('the command is not allowed\nsecond line'); };
  const r = await go(w, runner);
  assert.strictEqual(r.setupFault, true);
  assert.strictEqual(r.detail, 'the test command could not be started: the command is not allowed second line');
  assert.strictEqual(r.treeMoved, false);
  assert.strictEqual(status(w), '');
});

test('a tree that HEAD does not hold is a setup fault and the command does not run', async () => {
  const w = world();
  fs.writeFileSync(path.join(w.workDir, 'unpushed.txt'), 'never committed\n');
  w.sh('add', '-A');
  const stale = w.sh('write-tree');
  w.sh('reset');
  fs.rmSync(path.join(w.workDir, 'unpushed.txt'));
  const runner = fakeRunner(w);
  const r = await runTest({ ctx: w.ctx(), tree: stale, runTestCommand: runner });
  assert.strictEqual(r.setupFault, true);
  assert.match(r.detail, /committed|HEAD/);
  assert.strictEqual(runner.calls.length, 0);
  assert.strictEqual(r.treeMoved, false);
});

test('a runner that resolves to a non-object, or to an outcome outside passed/failed/interrupted, is a setup fault, not a throw', async () => {
  for (const answer of [undefined, null, 'passed', 7, {}, { outcome: 'weird' }, { outcome: 'PASSED' }]) {
    const w = world();
    const r = await go(w, async () => answer);
    assert.strictEqual(r.setupFault, true, JSON.stringify(answer));
    assert.ok(typeof r.detail === 'string' && !/[\x00-\x1f\x7f-\x9f]/.test(r.detail));
    assert.strictEqual(status(w), '');
  }
});

test('a tree that is only staged, never committed, is a setup fault: the index is not HEAD', async () => {
  const w = world();
  fs.writeFileSync(path.join(w.workDir, 'staged.txt'), 'staged only\n');
  w.sh('add', '-A');
  const staged = w.sh('write-tree');
  const runner = fakeRunner(w);
  const r = await runTest({ ctx: w.ctx(), tree: staged, runTestCommand: runner });
  assert.strictEqual(r.setupFault, true);
  assert.strictEqual(runner.calls.length, 0);
});

test('a runner with no usable answer still leaves the working copy at the tree', async () => {
  const w = world();
  const r = await go(w, async () => { fs.writeFileSync(path.join(w.workDir, 'half.txt'), 'x'); return { outcome: 'weird' }; });
  assert.strictEqual(r.setupFault, true);
  assert.strictEqual(status(w), '');
});

test('a runner that throws still leaves the working copy at the tree', async () => {
  const w = world();
  const r = await go(w, async () => { fs.writeFileSync(path.join(w.workDir, 'half.txt'), 'x'); fs.writeFileSync(path.join(w.workDir, 'a.txt'), 'edited\n'); throw new Error('boom'); });
  assert.strictEqual(r.setupFault, true);
  assert.match(r.detail, /boom/);
  assert.strictEqual(status(w), '');
});

test('a runner that throws and leaves a nested repository: the restore failure adds to the detail', async () => {
  const w = world();
  const r = await go(w, async () => { fs.mkdirSync(path.join(w.workDir, 'inner', '.git'), { recursive: true }); throw new Error('boom'); });
  assert.strictEqual(r.setupFault, true);
  assert.match(r.detail, /boom/);
  assert.match(r.detail, /restore|put back|\.git|nested/i);
  assert.ok(!/[\x00-\x1f\x7f-\x9f]/.test(r.detail));
});

test('the detail of the runner is collapsed to one line', async () => {
  const w = world();
  const r = await go(w, fakeRunner(w, { result: { outcome: 'failed', reason: 'launch-error', detail: 'a\nb\x1b[31m' } }));
  assert.ok(!/[\x00-\x1f\x7f-\x9f]/.test(r.detail));
});

// ---- the install (#6478): the card's tests.install runs on the committed tree before the test command ----

const INSTALL = 'pnpm install --frozen-lockfile';
const CARD = { tests: { affected: 'npm test', install: INSTALL } };
const goInstall = (w, runner, installer, extra = {}) => runTest({
  ctx: w.ctx({ projectCard: CARD, dir: path.join(w.root, 'engine'), ...extra.ctx }), tree: w.tree, signal: extra.signal,
  runTestCommand: runner, runInstallCommand: installer,
});

test('with tests.install the install runs first, then the test command with packages', async () => {
  const w = world();
  const order = [];
  const installer = fakeRunner(w, { act: () => order.push('install') });
  const runner = fakeRunner(w, { act: () => order.push('test') });
  const r = await goInstall(w, runner, installer);
  assert.strictEqual(r.outcome, 'passed');
  assert.deepStrictEqual(order, ['install', 'test']);
  const o = installer.calls[0];
  assert.strictEqual(o.command, INSTALL);
  assert.strictEqual(o.workingCopy, w.workDir);
  assert.strictEqual(o.outDir, w.itemDir);
  assert.strictEqual(o.engineDir, path.join(w.root, 'engine'));
  assert.strictEqual(o.commandOutput, PROC.worker.commandOutput);
  assert.strictEqual(o.silence, PROC.worker.silence);
  assert.strictEqual(runner.calls[0].command, 'npm test');
  assert.match(path.basename(o.packages.store), /^store$/);
  assert.strictEqual(path.dirname(o.packages.store), path.dirname(o.packages.home));
  assert.match(path.basename(path.dirname(o.packages.home)), /^test-packages-[0-9a-f]{16}$/);
  assert.strictEqual(path.dirname(path.dirname(o.packages.home)), w.itemDir, 'the folder lies in the output directory, beside the install\'s own test- folder');
  assert.deepStrictEqual(runner.calls[0].packages, { home: o.packages.home });
  assert.strictEqual(fs.existsSync(path.dirname(o.packages.home)), false, 'the per-run folder is gone after the step');
});

// A stand-in for worker's openPackages that counts opens and closes and can fail its close.
function countingPackages(w, { note = null } = {}) {
  const seen = { opens: 0, closes: 0, dirs: [] };
  const fn = (outDir) => {
    seen.opens += 1;
    const dir = path.join(outDir, `test-packages-${seen.opens}`);
    seen.dirs.push(dir);
    return { dir, store: path.join(dir, 'store'), home: path.join(dir, 'home'), close() { seen.closes += 1; return note; } };
  };
  fn.seen = seen;
  return fn;
}
const goPackaged = (w, runner, installer, openPackages, extra = {}) => runTest({
  ctx: w.ctx({ projectCard: CARD, dir: path.join(w.root, 'engine'), ...extra.ctx }), tree: w.tree, signal: extra.signal,
  runTestCommand: runner, runInstallCommand: installer, openPackages,
});

test('the per-run packages folder is opened once and closed once after a pass, a failed install, an interrupted install, a moved tree and a throwing test command', async () => {
  const cases = [
    ['a pass', (w) => [fakeRunner(w), fakeRunner(w)]],
    ['a failed install', (w) => [fakeRunner(w), fakeRunner(w, { result: { outcome: 'failed', reason: 'exit', code: 1, output: 'x\n' } })]],
    ['an interrupted install', (w) => [fakeRunner(w), fakeRunner(w, { result: { outcome: 'interrupted', reason: 'pause' } })]],
    ['a throwing install', (w) => [fakeRunner(w), async () => { throw new Error('refused'); }]],
    ['a moved tree', (w) => [fakeRunner(w), fakeRunner(w, { act: (x) => x.sh('commit', '--allow-empty', '-m', 'sneaked') })]],
    ['a throwing test command', (w) => [async () => { throw new Error('boom'); }, fakeRunner(w)]],
  ];
  for (const [label, make] of cases) {
    const w = world();
    const open = countingPackages(w);
    const [runner, installer] = make(w);
    await goPackaged(w, runner, installer, open);
    assert.deepStrictEqual({ opens: open.seen.opens, closes: open.seen.closes }, { opens: 1, closes: 1 }, label);
  }
  // An interruption of the test command itself, and an install that is interrupted by an already aborted signal.
  const w = world();
  const open = countingPackages(w);
  await goPackaged(w, fakeRunner(w, { result: { outcome: 'interrupted', reason: 'pause' } }), fakeRunner(w), open);
  assert.deepStrictEqual({ opens: open.seen.opens, closes: open.seen.closes }, { opens: 1, closes: 1 }, 'an interrupted test command');
});

test('the install and the test command get the same per-run home', async () => {
  const w = world();
  const open = countingPackages(w);
  const installer = fakeRunner(w);
  const runner = fakeRunner(w);
  await goPackaged(w, runner, installer, open);
  assert.strictEqual(installer.calls[0].packages.home, runner.calls[0].packages.home);
  assert.strictEqual(installer.calls[0].packages.home, path.join(open.seen.dirs[0], 'home'));
  assert.strictEqual(installer.calls[0].packages.store, path.join(open.seen.dirs[0], 'store'));
  assert.strictEqual('store' in runner.calls[0].packages, false, 'the test command never gets the store');
});

test('without tests.install openPackages is never called', async () => {
  const w = world();
  const open = countingPackages(w);
  const runner = fakeRunner(w);
  const r = await runTest({ ctx: w.ctx(), tree: w.tree, runTestCommand: runner, runInstallCommand: fakeRunner(w), openPackages: open });
  assert.strictEqual(r.outcome, 'passed');
  assert.strictEqual(open.seen.opens, 0);
});

test('a note from close joins the detail, and is dropped when there is no detail', async () => {
  const w = world();
  const withDetail = await goPackaged(w, fakeRunner(w, { result: { detail: 'a note' } }), fakeRunner(w), countingPackages(w, { note: 'the package folder was left' }));
  assert.match(withDetail.detail, /a note; the package folder was left/);
  const w2 = world();
  const without = await goPackaged(w2, fakeRunner(w2), fakeRunner(w2), countingPackages(w2, { note: 'the package folder was left' }));
  assert.strictEqual(without.detail, null);
  assert.strictEqual(without.outcome, 'passed');
});

test('a package folder that cannot be made is a setup fault and nothing runs', async () => {
  const w = world();
  const installer = fakeRunner(w);
  const runner = fakeRunner(w);
  const r = await goPackaged(w, runner, installer, () => { throw new Error('no space'); });
  assert.strictEqual(r.setupFault, true);
  assert.match(r.detail, /package folders .* could not be made: no space/);
  assert.strictEqual(installer.calls.length + runner.calls.length, 0);
});

test('a failed install is a setup fault with one line, and the test command does not run', async () => {
  const w = world();
  const installer = fakeRunner(w, { result: { outcome: 'failed', reason: 'exit', code: 1, output: 'progress\nERR_PNPM_X boom\n' } });
  const runner = fakeRunner(w);
  const r = await goInstall(w, runner, installer);
  assert.strictEqual(r.setupFault, true);
  assert.match(r.detail, /the install command failed \(exit 1\): ERR_PNPM_X boom/);
  assert.ok(!r.detail.includes('\n'));
  assert.strictEqual(runner.calls.length, 0);
  assert.strictEqual(status(w), '');
});

test('a failed install whose last line holds a secret-shaped value does not carry it into the detail', async () => {
  const w = world();
  const secret = 'ghp_abcdefghijklmnopqrstuvwxyz0123456789AB';
  const installer = fakeRunner(w, { result: { outcome: 'failed', reason: 'exit', code: 1, output: `progress\npostinstall: token=${secret}\n` } });
  const r = await goInstall(w, fakeRunner(w), installer);
  assert.strictEqual(r.setupFault, true);
  assert.match(r.detail, /^the install command failed \(exit 1\): /);
  assert.ok(!r.detail.includes(secret), r.detail);
  assert.ok(!r.detail.includes('ghp_'), r.detail);
});

test('an install killed by a signal names the signal', async () => {
  const w = world();
  const installer = fakeRunner(w, { result: { outcome: 'failed', reason: 'exit', code: null, signal: 'SIGKILL', output: 'x\n' } });
  const r = await goInstall(w, fakeRunner(w), installer);
  assert.match(r.detail, /the install command failed \(signal SIGKILL\): x/);
});

test('an install that cannot start is a setup fault', async () => {
  const w = world();
  const installer = fakeRunner(w, { result: { outcome: 'failed', reason: 'launch-error', code: null, detail: 'sandbox-exec exit 71', output: '' } });
  const runner = fakeRunner(w);
  const r = await goInstall(w, runner, installer);
  assert.strictEqual(r.setupFault, true);
  assert.match(r.detail, /the install command failed \(sandbox-exec exit 71\)/);
  assert.strictEqual(runner.calls.length, 0);
});

test('an interrupted install is interrupted, not a fault, and the test command does not run', async () => {
  const w = world();
  const installer = fakeRunner(w, { result: { outcome: 'interrupted', reason: 'pause' }, act: (x) => fs.writeFileSync(path.join(x.workDir, 'half.txt'), 'x') });
  const runner = fakeRunner(w);
  const r = await goInstall(w, runner, installer);
  assert.strictEqual(r.outcome, 'interrupted');
  assert.strictEqual(r.reason, 'pause');
  assert.strictEqual(r.setupFault, false);
  assert.strictEqual(r.treeMoved, false);
  assert.strictEqual(runner.calls.length, 0);
  assert.strictEqual(status(w), '');
});

test('an interrupted install whose put-back fails names the put-back in the detail and stays an interruption', async () => {
  const w = world();
  const workspace = require(path.join(ENGINE_DIR, 'workspace'));
  const real = workspace.restoreTree;
  let calls = 0;
  // The first restore is the one before the install; the second, the put-back after the interruption, fails.
  workspace.restoreTree = (...args) => {
    calls += 1;
    if (calls === 2) throw new Error('index is locked');
    return real(...args);
  };
  const runner = fakeRunner(w);
  let r;
  try {
    r = await goInstall(w, runner, fakeRunner(w, { result: { outcome: 'interrupted', reason: 'pause' } }));
  } finally {
    workspace.restoreTree = real;
  }
  assert.strictEqual(calls, 2);
  assert.strictEqual(r.outcome, 'interrupted');
  assert.strictEqual(r.setupFault, false);
  assert.strictEqual(r.detail, 'the working copy could not be put back at the committed tree: index is locked');
  assert.strictEqual(runner.calls.length, 0);
});

test('an install that throws is a setup fault with the working copy put back', async () => {
  const w = world();
  const installer = async () => { fs.writeFileSync(path.join(w.workDir, 'half.txt'), 'x'); throw new Error('profile refused'); };
  const runner = fakeRunner(w);
  const r = await goInstall(w, runner, installer);
  assert.strictEqual(r.setupFault, true);
  assert.match(r.detail, /the install command failed/);
  assert.match(r.detail, /profile refused/);
  assert.strictEqual(runner.calls.length, 0);
  assert.strictEqual(status(w), '');
});

test('an install that answers with no usable outcome is a setup fault', async () => {
  const w = world();
  const runner = fakeRunner(w);
  const r = await goInstall(w, runner, async () => null);
  assert.strictEqual(r.setupFault, true);
  assert.match(r.detail, /the install command failed/);
  assert.strictEqual(runner.calls.length, 0);
});

test('an install that edits a tracked file does not change what is tested', async () => {
  const w = world();
  const installer = fakeRunner(w, { act: (x) => fs.writeFileSync(path.join(x.workDir, 'a.txt'), 'rewritten by the install\n') });
  let seen;
  const runner = fakeRunner(w, { act: (x) => { seen = fs.readFileSync(path.join(x.workDir, 'a.txt'), 'utf8'); } });
  const r = await goInstall(w, runner, installer);
  assert.strictEqual(r.outcome, 'passed');
  assert.strictEqual(installer.calls.length, 1);
  assert.strictEqual(seen, 'a\n');
});

test('an install that moves HEAD or the index is treeMoved, and the test command does not run', async () => {
  const w = world();
  const runner = fakeRunner(w);
  const head = await goInstall(w, runner, fakeRunner(w, { act: (x) => x.sh('commit', '--allow-empty', '-m', 'sneaked') }));
  assert.strictEqual(head.treeMoved, true);
  assert.strictEqual(head.setupFault, true);
  assert.strictEqual(head.outcome, 'failed');
  assert.strictEqual(head.detail, 'HEAD or the index moved while the install command ran; the committed tree is not what would be tested');
  assert.strictEqual(runner.calls.length, 0);
  const w2 = world();
  const runner2 = fakeRunner(w2);
  const index = await goInstall(w2, runner2, fakeRunner(w2, { act: (x) => { fs.writeFileSync(path.join(x.workDir, 'b.txt'), 'b\n'); x.sh('add', 'b.txt'); } }));
  assert.strictEqual(index.treeMoved, true);
  assert.strictEqual(index.setupFault, true);
  assert.strictEqual(runner2.calls.length, 0);
});

test('an install that leaves a nested repository is a setup fault naming the put-back after the install', async () => {
  const w = world();
  const installer = fakeRunner(w, { act: (x) => fs.mkdirSync(path.join(x.workDir, 'nested', '.git'), { recursive: true }) });
  const runner = fakeRunner(w);
  const r = await goInstall(w, runner, installer);
  assert.strictEqual(r.setupFault, true);
  assert.match(r.detail, /after the install/);
  assert.strictEqual(runner.calls.length, 0);
});

test('a restore that fails after the install is named so, and the test command does not run', async () => {
  const w = world();
  const workspace = require(path.join(ENGINE_DIR, 'workspace'));
  const real = workspace.restoreTree;
  let calls = 0;
  // The first restore is the one before the install; only the second, after it, fails.
  workspace.restoreTree = (...args) => {
    calls += 1;
    if (calls === 2) throw new Error('index is locked');
    return real(...args);
  };
  const installer = fakeRunner(w);
  const runner = fakeRunner(w);
  let r;
  try {
    r = await goInstall(w, runner, installer);
  } finally {
    workspace.restoreTree = real;
  }
  assert.strictEqual(calls, 2);
  assert.strictEqual(installer.calls.length, 1);
  assert.strictEqual(r.setupFault, true);
  assert.match(r.detail, /could not be put back at the committed tree after the install: index is locked/);
  assert.strictEqual(runner.calls.length, 0);
});

test('a failed install carries the runner\'s own notes on the same one line, inside the limit', async () => {
  const w = world();
  const note = 'a temporary directory was left; the registry proxy did not close';
  const installer = fakeRunner(w, { result: { outcome: 'failed', reason: 'exit', code: 1, output: 'ERR_PNPM_X boom\n', detail: note } });
  const r = await goInstall(w, fakeRunner(w), installer);
  assert.strictEqual(r.setupFault, true);
  assert.match(r.detail, new RegExp(`the install command failed \\(exit 1\\): ERR_PNPM_X boom; ${note}`));
  // A long, many-lined note stays one printable line inside the limit.
  const long = fakeRunner(w, { result: { outcome: 'failed', reason: 'exit', code: 1, output: 'boom\n', detail: `${'left over\n'.repeat(200)}` } });
  const cut = await goInstall(w, fakeRunner(w), long);
  assert.ok(cut.detail.length <= 400, String(cut.detail.length));
  assert.ok(!/[\r\n]/.test(cut.detail));
  assert.match(cut.detail, /^the install command failed \(exit 1\): boom; left over/);
  // A launch error's detail is its reason, said once.
  const launch = fakeRunner(w, { result: { outcome: 'failed', reason: 'launch-error', code: null, detail: 'sandbox-exec exit 71', output: '' } });
  const l = await goInstall(w, fakeRunner(w), launch);
  assert.strictEqual(l.detail.split('sandbox-exec exit 71').length, 2);
});

test('without tests.install no install runs and the test command gets no packages key', async () => {
  const w = world();
  const installer = fakeRunner(w);
  const runner = fakeRunner(w);
  const r = await runTest({ ctx: w.ctx(), tree: w.tree, runTestCommand: runner, runInstallCommand: installer });
  assert.strictEqual(r.outcome, 'passed');
  assert.strictEqual(installer.calls.length, 0);
  assert.strictEqual('packages' in runner.calls[0], false);
});

// ---- installStep (#6705): the card install as a step Build runs before its worker ----

const { installStep } = require(path.join(ENGINE_DIR, 'test-step'));
const stepWith = (w, installer, open, extra = {}) => installStep({
  ctx: w.ctx({ projectCard: CARD, dir: path.join(w.root, 'engine'), ...extra.ctx }), tree: w.tree, signal: extra.signal,
  runInstallCommand: installer, openPackages: open,
});

test('installStep without tests.install opens nothing and runs nothing', async () => {
  const w = world();
  const installer = fakeRunner(w);
  const open = countingPackages(w);
  const r = await installStep({ ctx: w.ctx(), tree: w.tree, runInstallCommand: installer, openPackages: open });
  assert.deepStrictEqual(r, { packages: null });
  assert.strictEqual(open.seen.opens + installer.calls.length, 0);
});

test('installStep runs the card install once on the given tree and leaves the folders open', async () => {
  const w = world();
  const installer = fakeRunner(w, { act: (x, o) => fs.writeFileSync(path.join(o.workingCopy, 'a.txt'), 'edited\n') });
  const open = countingPackages(w);
  const r = await stepWith(w, installer, open);
  assert.strictEqual(installer.calls.length, 1);
  assert.strictEqual(installer.calls[0].command, INSTALL);
  assert.strictEqual(installer.calls[0].packages.home, r.packages.home);
  assert.strictEqual(installer.calls[0].packages.store, r.packages.store);
  assert.strictEqual(r.stopped, undefined);
  assert.strictEqual(open.seen.closes, 0);
  assert.strictEqual(status(w), '', 'the working copy is back at the tree');
});

test('AC3.1: a failed install is a stopped setup fault with the install\'s line and the folders closed', async () => {
  const w = world();
  const installer = fakeRunner(w, { result: { outcome: 'failed', reason: 'exit', code: 1, output: 'progress\nERR_PNPM_NO_LOCKFILE no lockfile\n' } });
  const open = countingPackages(w);
  const r = await stepWith(w, installer, open);
  assert.strictEqual(r.packages, undefined);
  assert.strictEqual(r.stopped.setupFault, true);
  assert.match(r.stopped.detail, /the install command failed \(exit 1\): ERR_PNPM_NO_LOCKFILE no lockfile/);
  assert.strictEqual(open.seen.closes, 1);
});

test('installStep: an interrupted install is stopped as an interruption, with the folders closed once', async () => {
  const w = world();
  const open = countingPackages(w);
  const a = await stepWith(w, fakeRunner(w, { result: { outcome: 'interrupted', reason: 'pause' } }), open);
  assert.strictEqual(a.stopped.outcome, 'interrupted');
  assert.strictEqual(a.stopped.reason, 'pause');
  assert.strictEqual(a.stopped.setupFault, false);
  assert.strictEqual(open.seen.closes, 1);
});

test('installStep: an install that moves HEAD is stopped as treeMoved, in Build\'s words, with the folders closed once', async () => {
  const w = world();
  const open = countingPackages(w);
  const b = await stepWith(w, fakeRunner(w, { act: (x) => x.sh('commit', '--allow-empty', '-m', 'sneaked') }), open);
  assert.strictEqual(b.stopped.treeMoved, true);
  assert.strictEqual(b.stopped.detail, 'HEAD or the index moved while the install command ran; the committed tree is not what the Build worker would start from');
  assert.strictEqual(open.seen.closes, 1);
});

test('installStep: an install that throws is stopped as a setup fault, with the folders closed once', async () => {
  const w = world();
  const open = countingPackages(w);
  const throwing = async () => { throw new Error('boom'); };
  const c = await stepWith(w, throwing, open);
  assert.strictEqual(c.stopped.setupFault, true);
  assert.match(c.stopped.detail, /the install command failed \(boom\)/);
  assert.strictEqual(open.seen.closes, 1);
});

test('installStep: a note from closing the folders joins the detail', async () => {
  const w = world();
  const open = countingPackages(w, { note: 'a folder was left' });
  const d = await stepWith(w, fakeRunner(w, { result: { outcome: 'failed', code: 2, output: 'x\n' } }), open);
  assert.match(d.stopped.detail, /the install command failed \(exit 2\): x; a folder was left$/);
  assert.strictEqual(open.seen.closes, 1);
});

test('installStep: a throw out of the install step closes the folders once and propagates', async () => {
  const w = world();
  const open = countingPackages(w);
  // an answer whose outcome cannot be read throws outside installFirst's own try
  const hostile = async () => ({ get outcome() { throw new Error('unreadable answer'); } });
  await assert.rejects(() => stepWith(w, hostile, open), /unreadable answer/);
  assert.strictEqual(open.seen.opens, 1);
  assert.strictEqual(open.seen.closes, 1);
});

test('installStep: a signal already aborted is interrupted before anything is opened or run (reason pause, else engine-restart)', async () => {
  for (const [abortWith, reason] of [['pause', 'pause'], [undefined, 'engine-restart'], ['other', 'engine-restart']]) {
    const w = world();
    const installer = fakeRunner(w);
    const open = countingPackages(w);
    const ac = new AbortController();
    ac.abort(abortWith);
    const r = await stepWith(w, installer, open, { signal: ac.signal });
    assert.deepStrictEqual(r, { stopped: { outcome: 'interrupted', reason, output: '', cut: false, treeMoved: false, setupFault: false, faultStep: null, detail: null } }, String(abortWith));
    assert.strictEqual(open.seen.opens + open.seen.closes + installer.calls.length, 0, String(abortWith));
  }
});

test('a package folder that cannot be made is a stopped setup fault from installStep', async () => {
  const w = world();
  const installer = fakeRunner(w);
  const r = await stepWith(w, installer, () => { throw new Error('no space'); });
  assert.strictEqual(r.stopped.setupFault, true);
  assert.match(r.stopped.detail, /the package folders for the install could not be made: no space/);
  assert.strictEqual(installer.calls.length, 0);
});

test('installStep called with runInstallCommand and openPackages undefined uses the worker module\'s', async () => {
  const w = world();
  assert.deepStrictEqual(await installStep({ ctx: w.ctx(), tree: w.tree, runInstallCommand: undefined, openPackages: undefined }), { packages: null });
  const worker = require(path.join(ENGINE_DIR, 'worker'));
  const real = worker.openPackages;
  let reached = null;
  worker.openPackages = (outDir) => { reached = outDir; throw new Error('stub reached'); };
  try {
    const r = await installStep({ ctx: w.ctx({ projectCard: CARD }), tree: w.tree, runInstallCommand: undefined, openPackages: undefined });
    assert.match(r.stopped.detail, /could not be made: stub reached/);
    assert.strictEqual(reached, w.itemDir);
  } finally {
    worker.openPackages = real;
  }
});
