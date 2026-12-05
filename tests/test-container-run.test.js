'use strict';

// The test container's entry process and run command (#6645). Real-writer rule: every assertion about
// entry's output reads a real `node entry.js` child, never a hand-written line.

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { EventEmitter } = require('events');
const { spawn, spawnSync } = require('child_process');
const { scratchDir } = require('./helpers/tmp-dir.js');

// --- entry.js ---

const ENTRY = path.join(__dirname, '..', 'tools', 'test-container', 'entry.js');
const { main } = require(ENTRY);

const TRAILING = /^ct-test-entry: \{"cpu_s":(null|\d+(\.\d)?),"exit":(\d+)\}$/;
const PROC_STAT_READABLE = (() => {
  try { fs.readFileSync('/proc/self/stat', 'utf8'); return true; } catch (_) { return false; }
})();
const NO_GROUPS = process.platform === 'win32' && 'process groups and POSIX signals do not exist on Windows; entry runs only in Linux containers';

// A scratch checkout-shaped directory holding only the fixture runner, plus a second directory as temp root.
function makeFixture(runnerSource) {
  const cwd = scratchDir('ct-entry-fx-', { realpath: true });
  const tmp = scratchDir('ct-entry-tmp-', { realpath: true });
  fs.mkdirSync(path.join(cwd, 'tools'));
  fs.writeFileSync(path.join(cwd, 'tools', 'run-tests.js'), runnerSource);
  return { cwd, tmp };
}

const REPORTING_RUNNER = `
const fs = require('fs');
console.log(JSON.stringify({
  argv: process.argv.slice(2), marker: process.env.CT_TEST_IN_CONTAINER, tmpdir: process.env.TMPDIR,
  cwd: process.cwd(), existed: fs.existsSync(process.env.TMPDIR),
}));
console.error('runner-noise');
process.exit(Number(process.env.FX_EXIT || 0));
`;

// Never answers SIGTERM, spawns a grandchild, then reports both pids to FX_PIDS.
const HANGING_RUNNER = `
const { spawn } = require('child_process');
const fs = require('fs');
process.on('SIGTERM', () => {});
const gc = spawn('sleep', ['600'], { stdio: 'ignore', windowsHide: true });
fs.writeFileSync(process.env.FX_PIDS + '.part', JSON.stringify({ runner: process.pid, grand: gc.pid }));
fs.renameSync(process.env.FX_PIDS + '.part', process.env.FX_PIDS);
setInterval(() => {}, 1000);
`;

// Spawns a grandchild, reports its pid to FX_PIDS, then exits 0 while the grandchild lives on.
const LEAVING_RUNNER = `
const { spawn } = require('child_process');
const fs = require('fs');
const gc = spawn('sleep', ['600'], { stdio: 'ignore', windowsHide: true });
fs.writeFileSync(process.env.FX_PIDS, JSON.stringify({ grand: gc.pid }));
gc.unref();
`;

const SELF_KILLED_RUNNER = "process.kill(process.pid, 'SIGKILL');";

// Leaves a directory in its own TMPDIR that the test user cannot remove (a file inside a 0o500 directory).
const LOCKING_RUNNER = `
const fs = require('fs');
const path = require('path');
const d = path.join(process.env.TMPDIR, 'locked');
fs.mkdirSync(d);
fs.writeFileSync(path.join(d, 'f'), 'x');
fs.chmodSync(d, 0o500);
process.exit(4);
`;

const CPU_RUNNER = `
if (process.env.FX_MODE === 'busy') { const end = Date.now() + 1000; while (Date.now() < end); }
else setTimeout(() => {}, 1000);
`;

// Starts a real entry child. Its standard input is a pipe the test holds open (closing it is the stop signal).
function startEntry(fx, args = [], extraEnv = {}) {
  const child = spawn(process.execPath, [ENTRY, ...args], {
    cwd: fx.cwd,
    env: { ...process.env, CT_TEST_ENTRY_TMP_ROOT: fx.tmp, ...extraEnv },
    stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, timeout: 30000, killSignal: 'SIGKILL',
  });
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (d) => { stdout += d; });
  child.stderr.on('data', (d) => { stderr += d; });
  const done = new Promise((resolve) => {
    child.on('close', (code, signal) => resolve({ code, signal, stdout, stderr, pid: child.pid }));
  });
  return { child, done };
}

async function runEntry(fx, args, extraEnv) {
  const { child, done } = startEntry(fx, args, extraEnv);
  const result = await done;
  child.stdin.destroy();
  return result;
}

async function waitFor(fn, ms) {
  const end = Date.now() + ms;
  for (;;) {
    const v = fn();
    if (v) return v;
    if (Date.now() > end) return null;
    await new Promise((r) => setTimeout(r, 25));
  }
}

function pidGone(pid) {
  try { process.kill(pid, 0); return false; } catch (e) { return e.code === 'ESRCH'; }
}

function killQuietly(pid) {
  try { process.kill(pid, 'SIGKILL'); } catch (_) { /* already gone */ }
}

// Starts entry over the hanging runner and returns once the runner and its grandchild have reported.
async function startHanging(fx) {
  const pidsFile = path.join(fx.cwd, 'pids.json');
  const run = startEntry(fx, [], { FX_PIDS: pidsFile });
  const pids = await waitFor(() => {
    try { return JSON.parse(fs.readFileSync(pidsFile, 'utf8')); } catch (_) { return null; }
  }, 10000);
  if (!pids) {
    killQuietly(run.child.pid);
    assert.fail('the hanging fixture runner never reported its pids');
  }
  return { ...run, pids };
}

function ctRunDirs(root) {
  return fs.readdirSync(root).filter((n) => n.startsWith('ct-run-'));
}

test('entry passes arguments, sets the marker and a private TMPDIR, and removes that directory after the run', async () => {
  const fx = makeFixture(REPORTING_RUNNER);
  const r = await runEntry(fx, ['tests/a b.test.js', '--flag']);
  assert.strictEqual(r.code, 0, r.stderr);
  const seen = JSON.parse(r.stdout);
  assert.deepStrictEqual(seen.argv, ['tests/a b.test.js', '--flag']);
  assert.strictEqual(seen.marker, '1');
  assert.strictEqual(seen.cwd, fx.cwd);
  assert.strictEqual(path.dirname(seen.tmpdir), fx.tmp);
  assert.strictEqual(seen.existed, true);
  assert.deepStrictEqual(ctRunDirs(fx.tmp), []);
});

test("entry's temp directory is named ct-run-{its own pid}-{random} under the temp root", async () => {
  const fx = makeFixture(REPORTING_RUNNER);
  const r = await runEntry(fx, []);
  const m = /^ct-run-(\d+)-[A-Za-z0-9]+$/.exec(path.basename(JSON.parse(r.stdout).tmpdir));
  assert.ok(m, r.stdout);
  assert.strictEqual(Number(m[1]), r.pid);
});

test("entry prints the trailing line last, with the runner's exit code and a numeric or null cpu_s", async () => {
  const fx = makeFixture(REPORTING_RUNNER);
  const r = await runEntry(fx, [], { FX_EXIT: '3' });
  const lines = r.stderr.split('\n').filter(Boolean);
  assert.strictEqual(lines[0], 'runner-noise');
  const m = TRAILING.exec(lines[lines.length - 1]);
  assert.ok(m, r.stderr);
  assert.strictEqual(m[3], '3');
  if (!PROC_STAT_READABLE) assert.strictEqual(m[1], 'null');
});

test("entry exits with the runner's exit code", async () => {
  const fx = makeFixture(REPORTING_RUNNER);
  assert.strictEqual((await runEntry(fx, [], { FX_EXIT: '7' })).code, 7);
  assert.strictEqual((await runEntry(fx, [], { FX_EXIT: '0' })).code, 0);
});

test("AC6.1: closing entry's stdin kills a runner that ignores SIGTERM and spawns a grandchild, and no pid of either is alive within 5 seconds", { skip: NO_GROUPS }, async () => {
  const fx = makeFixture(HANGING_RUNNER);
  const run = await startHanging(fx);
  try {
    assert.strictEqual(pidGone(run.pids.runner), false);
    assert.strictEqual(pidGone(run.pids.grand), false);
    run.child.stdin.end();
    await run.done;
    const gone = await waitFor(() => pidGone(run.pids.runner) && pidGone(run.pids.grand), 5000);
    assert.ok(gone, `still alive: runner ${!pidGone(run.pids.runner)}, grandchild ${!pidGone(run.pids.grand)}`);
    assert.deepStrictEqual(ctRunDirs(fx.tmp), []);
  } finally {
    killQuietly(run.pids.runner);
    killQuietly(run.pids.grand);
    killQuietly(run.child.pid);
  }
});

test('a stdin close prints no trailing line', { skip: NO_GROUPS }, async () => {
  const fx = makeFixture(HANGING_RUNNER);
  const run = await startHanging(fx);
  try {
    run.child.stdin.end();
    const r = await run.done;
    assert.doesNotMatch(r.stderr, /ct-test-entry:/);
    assert.strictEqual(r.code, 137);
  } finally {
    killQuietly(run.pids.runner);
    killQuietly(run.pids.grand);
    killQuietly(run.child.pid);
  }
});

for (const [signal, code] of [['SIGTERM', 143], ['SIGINT', 130]]) {
  test(`${signal} to entry stops the whole group and removes the temp directory without a trailing line, exiting ${code}`, { skip: NO_GROUPS }, async () => {
    const fx = makeFixture(HANGING_RUNNER);
    const run = await startHanging(fx);
    try {
      run.child.kill(signal);
      const r = await run.done;
      assert.doesNotMatch(r.stderr, /ct-test-entry:/);
      assert.strictEqual(r.code, code);
      const gone = await waitFor(() => pidGone(run.pids.runner) && pidGone(run.pids.grand), 5000);
      assert.ok(gone, `the group outlived ${signal} to entry`);
      assert.deepStrictEqual(ctRunDirs(fx.tmp), []);
    } finally {
      killQuietly(run.pids.runner);
      killQuietly(run.pids.grand);
      killQuietly(run.child.pid);
    }
  });
}

test("a runner that exits by itself leaves no grandchild alive, and the trailing line is still last", { skip: NO_GROUPS }, async () => {
  const fx = makeFixture(LEAVING_RUNNER);
  const pidsFile = path.join(fx.cwd, 'pids.json');
  let grand = null;
  try {
    const r = await runEntry(fx, [], { FX_PIDS: pidsFile });
    grand = JSON.parse(fs.readFileSync(pidsFile, 'utf8')).grand;
    const lines = r.stderr.split('\n').filter(Boolean);
    assert.ok(TRAILING.test(lines[lines.length - 1]), r.stderr);
    assert.strictEqual(r.code, 0);
    assert.ok(await waitFor(() => pidGone(grand), 5000), 'the runner\'s grandchild outlived the run');
  } finally {
    if (grand) killQuietly(grand);
  }
});

test('a runner killed by a signal entry did not send still gets a trailing line with exit 128 + signal', { skip: NO_GROUPS }, async () => {
  const fx = makeFixture(SELF_KILLED_RUNNER);
  const r = await runEntry(fx, []);
  const lines = r.stderr.split('\n').filter(Boolean);
  const m = TRAILING.exec(lines[lines.length - 1]);
  assert.ok(m, r.stderr);
  assert.strictEqual(m[3], '137');
  assert.strictEqual(r.code, 137);
});

const NO_LOCK = (process.platform === 'win32' && 'a read-only directory does not block removal the same way on Windows')
  || (typeof process.getuid === 'function' && process.getuid() === 0 && 'running as uid 0, where the removal succeeds');

function unlock(dir) {
  try { fs.chmodSync(dir, 0o700); } catch (_) { /* already gone */ }
}

test('a failed removal of the swept directory warns, and the run still starts, exits with the runner\'s code and prints the trailing line last', { skip: NO_LOCK }, async () => {
  const fx = makeFixture(REPORTING_RUNNER);
  const dead = spawnSync(process.execPath, ['-e', ''], { windowsHide: true });
  const stuck = path.join(fx.tmp, `ct-run-${dead.pid}-x`);
  const locked = path.join(stuck, 'locked');
  fs.mkdirSync(locked, { recursive: true });
  fs.writeFileSync(path.join(locked, 'f'), 'x');
  fs.chmodSync(locked, 0o500);
  try {
    const r = await runEntry(fx, [], { FX_EXIT: '5' });
    const lines = r.stderr.split('\n').filter(Boolean);
    assert.ok(lines.some((l) => l.startsWith(`ct-test-entry: could not remove ${stuck}: `)), r.stderr);
    assert.ok(TRAILING.test(lines[lines.length - 1]), r.stderr);
    assert.strictEqual(r.code, 5);
    assert.strictEqual(JSON.parse(r.stdout).existed, true);
  } finally {
    unlock(locked);
  }
});

test('a failed removal of the run\'s own temp directory warns before the trailing line, and the exit code is the runner\'s', { skip: NO_LOCK }, async () => {
  const fx = makeFixture(LOCKING_RUNNER);
  let left = null;
  try {
    const r = await runEntry(fx, []);
    left = ctRunDirs(fx.tmp)[0];
    assert.ok(left, 'the locked directory should have survived');
    const lines = r.stderr.split('\n').filter(Boolean);
    const warn = lines.findIndex((l) => l.startsWith('ct-test-entry: could not remove '));
    assert.ok(warn >= 0 && !lines[warn].includes('{'), r.stderr);
    assert.ok(warn < lines.length - 1);
    assert.ok(TRAILING.test(lines[lines.length - 1]), r.stderr);
    assert.strictEqual(r.code, 4);
  } finally {
    if (left) unlock(path.join(fx.tmp, left, 'locked'));
  }
});

test("entry sweeps a dead run's temp directory and keeps a live one's", async () => {
  const fx = makeFixture('process.exit(0);');
  const dead = spawnSync(process.execPath, ['-e', ''], { windowsHide: true });
  assert.ok(dead.pid, 'no pid for the finished probe child');
  const deadDir = path.join(fx.tmp, `ct-run-${dead.pid}-x`);
  const liveDir = path.join(fx.tmp, `ct-run-${process.pid}-x`);
  const oddDir = path.join(fx.tmp, 'ct-run-notapid-x');
  for (const d of [deadDir, liveDir, oddDir]) fs.mkdirSync(d);
  const stdin = new EventEmitter();
  stdin.resume = () => {};
  const code = await main([], { cwd: fx.cwd, env: process.env, stdin, stderr: { write() {} }, tmpRoot: fx.tmp });
  assert.strictEqual(code, 0);
  assert.strictEqual(fs.existsSync(deadDir), false);
  assert.strictEqual(fs.existsSync(liveDir), true);
  assert.strictEqual(fs.existsSync(oddDir), true);
});

test('two entries running at once each report only their own cpu_s', { skip: !PROC_STAT_READABLE && '/proc/self/stat is unreadable here (macOS, Windows); runs on the Linux runner and inside the image' }, async () => {
  const fx = makeFixture(CPU_RUNNER);
  const a = startEntry(fx, [], { FX_MODE: 'busy' });
  const b = startEntry(fx, [], { FX_MODE: 'sleep' });
  const [ra, rb] = await Promise.all([a.done, b.done]);
  a.child.stdin.destroy();
  b.child.stdin.destroy();
  const cpu = (r) => {
    const m = TRAILING.exec(r.stderr.split('\n').filter(Boolean).pop());
    assert.ok(m, r.stderr);
    return Number(m[1]);
  };
  assert.ok(cpu(rb) < 0.3, `sleeper reported ${cpu(rb)}`);
  assert.ok(cpu(ra) >= 0.5, `busy runner reported ${cpu(ra)}`);
});
