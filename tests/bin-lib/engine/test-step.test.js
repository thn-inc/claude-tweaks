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

const NAMES = /\bchild_process\b|(?<![.\w$])(?:execFileSync|execFile|execSync|spawnSync|spawn|fork|exec)\s*\(|\.\s*(?:execFileSync|execFile|execSync|spawnSync|spawn|fork)\s*\(/;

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

  const file = path.join(ENGINE_DIR, 'test-step.js');
  const raw = readText(file);
  const kept = stripComments(raw);
  const blank = stripComments(raw, { literals: 'blank' });
  for (const [mode, text] of [['keep', kept], ['blank', blank]]) {
    const verdict = stripperVerdict(raw, text);
    assert.strictEqual(verdict, 'ok', `${STRIPPER_VERDICT_MESSAGES[verdict]} (${mode} mode)`);
  }
  assert.ok(!NAMES.test(kept) && !NAMES.test(blank), 'test-step.js names a way to start a process');
  // the default runner is worker.js's, the one that holds the sandbox guard
  assert.ok(/require\(\s*'\.\/worker'\s*\)/.test(kept) && /runTestCommand\s*=\s*require\(\s*'\.\/worker'\s*\)\.runTestCommand/.test(kept));
  // the same walk spawn-scan.test.js does covers this file
  const walked = [];
  (function walk(dir) {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (e.isDirectory()) walk(path.join(dir, e.name));
      else if (e.isFile() && /\.[cm]?js$/.test(e.name)) walked.push(path.relative(ENGINE_DIR, path.join(dir, e.name)));
    }
  })(ENGINE_DIR);
  assert.ok(walked.includes('test-step.js'));
  // go-red self-test: the matcher sees a spawn and a load
  assert.ok(NAMES.test("const cp = require('node:child_process');"));
  assert.ok(NAMES.test('spawn(x)'));
  assert.ok(NAMES.test('deps.execFileSync (a, b)'));
  assert.ok(!NAMES.test('const ctx = { exec: run };'));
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

test('the detail of the runner is collapsed to one line', async () => {
  const w = world();
  const r = await go(w, fakeRunner(w, { result: { outcome: 'failed', reason: 'launch-error', detail: 'a\nb\x1b[31m' } }));
  assert.ok(!/[\x00-\x1f\x7f-\x9f]/.test(r.detail));
});
