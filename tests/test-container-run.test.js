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
const { chmodDenialSkip } = require('./helpers/root.js');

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

// A read-only directory is how these tests make a removal fail: a real chmod denial simulation (skipped on win32 and under root).
const NO_LOCK = chmodDenialSkip('running as uid 0, where the removal succeeds').skip;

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

// A stdin stand-in that never ends; the stderr that records what entry writes is `collector()` (below).
function inertStdin() {
  const stdin = new EventEmitter();
  stdin.resume = () => {};
  return stdin;
}

test('a runner that cannot start prints one line, resolves 127, removes the temp directory and prints no trailing line', async () => {
  const fx = makeFixture('process.exit(0);');
  const missingCwd = path.join(fx.cwd, 'no-such-directory');
  const stderr = collector();
  const code = await main([], { cwd: missingCwd, env: process.env, stdin: inertStdin(), stderr, tmpRoot: fx.tmp });
  assert.strictEqual(code, 127);
  const lines = stderr.text().split('\n').filter(Boolean);
  assert.strictEqual(lines.length, 1, stderr.text());
  assert.ok(lines[0].startsWith('ct-test-entry: cannot start the runner: '), stderr.text());
  assert.doesNotMatch(stderr.text(), /ct-test-entry: \{/);
  assert.deepStrictEqual(ctRunDirs(fx.tmp), []);
});

test('a temp root that does not exist prints one line, resolves 1 and starts no runner', async () => {
  const fx = makeFixture("require('fs').writeFileSync(require('path').join(__dirname, 'ran'), 'x');");
  const absent = path.join(fx.tmp, 'absent-temp-root');
  const stderr = collector();
  const code = await main([], { cwd: fx.cwd, env: process.env, stdin: inertStdin(), stderr, tmpRoot: absent });
  assert.strictEqual(code, 1);
  const lines = stderr.text().split('\n').filter(Boolean);
  assert.strictEqual(lines.length, 1, stderr.text());
  assert.ok(lines[0].startsWith(`ct-test-entry: cannot create a temp directory under ${absent}: `), stderr.text());
  assert.doesNotMatch(stderr.text(), /ct-test-entry: \{/);
  assert.strictEqual(fs.existsSync(path.join(fx.cwd, 'tools', 'ran')), false, 'a runner was started');
});

test('an unreadable cpu counter prints cpu_s null with the runner\'s exit code, on every platform', async () => {
  const fx = makeFixture('process.exit(Number(process.env.FX_EXIT));');
  const stderr = collector();
  const code = await main([], { cwd: fx.cwd, env: { ...process.env, FX_EXIT: '6' }, stdin: inertStdin(), stderr, tmpRoot: fx.tmp, childTicks: () => null });
  assert.strictEqual(code, 6);
  const lines = stderr.text().split('\n').filter(Boolean);
  assert.strictEqual(lines[lines.length - 1], 'ct-test-entry: {"cpu_s":null,"exit":6}');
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

// --- test-container.js run ---

const os = require('os');
const { run, parseArgs, dockerRunArgs } = require('../tools/test-container.js');
const { contentHash, ciTag } = require('../tools/test-container/image.js');
const { slotLane, defaultSlotBase } = require('../plugin/bin/lib/suite-slot.js');
const { writeFakeDockerDir, STUB_SKIP, STUB_SKIP_REASON } = require('./helpers/fake-docker.js');

const TOOL = path.join(__dirname, '..', 'tools', 'test-container.js');
const PID = 4242;
const DEAD_PID = 777001;
const LIVE_PID = 777002;
const OUTSIDE_LINE = "test-container.js: this checkout is outside the repository's main checkout — nothing run";

// A main checkout (its directory name holds a space), optionally with a linked worktree under it, each holding
// the image's source directory so `contentHash` reads a real tree. `git` answers the two rev-parse calls.
function makeCheckout({ linked = false } = {}) {
  const main = scratchDir('ct run main ', { realpath: true });
  const root = linked ? path.join(main, '.claude', 'worktrees', 'w1') : main;
  fs.mkdirSync(path.join(root, 'tools', 'test-container'), { recursive: true });
  fs.writeFileSync(path.join(root, 'tools', 'test-container', 'Dockerfile'), 'FROM scratch\n');
  const git = (args) => (args.includes('--git-common-dir') ? path.join(main, '.git') : root);
  return { main, root, git, hash: contentHash(path.join(root, 'tools', 'test-container')) };
}

function collector() {
  const chunks = [];
  return { write(s) { chunks.push(String(s)); return true; }, text: () => chunks.join('') };
}

// Records every docker call into `events` ("docker:<args>"); `inspectOk` makes `image inspect` succeed,
// `images` is the listing `docker images` prints, `buildStatus` the build's status.
function fakeDocker(events, { inspectOk = false, images = '', buildStatus = 0, onBuild = null, imagesResult = null } = {}) {
  const calls = [];
  const docker = (args, opts) => {
    calls.push({ args, opts });
    events.push(`docker:${args.join(' ')}`);
    if (args[0] === 'images') return imagesResult || { status: 0, stdout: images, stderr: '' };
    if (args[0] === 'image') return { status: inspectOk ? 0 : 1, stdout: '', stderr: inspectOk ? '' : 'No such image' };
    if (args[0] === 'build' && onBuild) onBuild();
    if (args[0] === 'build') return { status: buildStatus, stdout: '', stderr: buildStatus ? 'boom' : '' };
    return { status: 0, stdout: '', stderr: '' };
  };
  docker.calls = calls;
  return docker;
}

// A fake `docker run` client: records command, args, options and its stdin pipe; after the optional `before`
// hook it emits the stderr chunks and closes with `code` (or the `signal`).
function fakeSpawnRun(events, { code = 0, chunks = [], before = null, hold = false, error = null } = {}) {
  const spawns = [];
  const spawnRun = (cmd, args, opts) => {
    events.push('run');
    const child = new EventEmitter();
    child.stdin = new EventEmitter();
    child.stdin.writes = 0;
    child.stdin.ends = 0;
    child.stdin.write = () => { child.stdin.writes += 1; return true; };
    child.stdin.end = () => { child.stdin.ends += 1; };
    child.stderr = new EventEmitter();
    child.kills = [];
    child.kill = (sig) => { child.kills.push(sig); setImmediate(() => child.emit('close', null, sig)); return true; };
    spawns.push({ cmd, args, opts, child });
    if (before) before(child);
    if (error) {
      // The client could not start: `error` is emitted and the process never closes.
      setImmediate(() => child.emit('error', error));
    } else if (!hold) {
      setImmediate(() => {
        for (const c of chunks) child.stderr.emit('data', Buffer.from(c));
        child.emit('close', code, null);
      });
    }
    return child;
  };
  spawnRun.spawns = spawns;
  return spawnRun;
}

function recordingSlot(events) {
  const acquired = [];
  return {
    acquired,
    ensureOwnDir() {},
    acquireSlot(opts) { events.push('acquire'); acquired.push(opts); return `${opts.dir}/lock`; },
    releaseSlot() { events.push('release'); },
  };
}

// Runs `run` over fakes; every dependency is overridable through `over`.
async function runWith(argv, { co = makeCheckout(), over = {}, docker: dockerOpts = {}, spawn: spawnOpts = {}, env = {} } = {}) {
  const events = [];
  const docker = fakeDocker(events, dockerOpts);
  const spawnRun = fakeSpawnRun(events, spawnOpts);
  const slot = recordingSlot(events);
  const stderr = collector();
  let t = 0;
  const deps = {
    docker, git: co.git, cwd: co.root, env: { CT_TEST_SUITE_SLOT_DIR: scratchDir('ct run slots '), ...env }, platform: 'linux',
    pid: PID, now: () => (t += 2500), isAlive: (p) => p === LIVE_PID || p === PID, stderr, spawnRun, slot,
    proc: new EventEmitter(), ...over,
  };
  const code = await run(argv, deps);
  return { code, events, docker, spawnRun, slot, stderr, co, deps, lines: stderr.text().split('\n').filter(Boolean) };
}

const tagFor = (co) => `ct-tests-run:${co.hash}-${PID}`;
const dockerCalls = (r, verb) => r.docker.calls.filter((c) => c.args[0] === verb);

test("AC3.1: run prints the two image lines in order on standard error and exits with the container's exit code", async () => {
  const r = await runWith(['run', 'tests/a.test.js'], { spawn: { code: 3 } });
  assert.strictEqual(r.code, 3);
  assert.strictEqual(r.lines[0], `image      built from this worktree's tools/test-container/ (${r.co.hash}), 2.5s`);
  assert.strictEqual(r.lines[r.lines.length - 1], `image      ${r.co.hash} removed`);
});

test('AC3.2: run removes its image after the container exits, also when the container fails', async () => {
  const r = await runWith(['run', 'tests/a.test.js'], { spawn: { code: 5 } });
  assert.strictEqual(r.code, 5);
  assert.deepStrictEqual(r.events.slice(-2), ['run', `docker:rmi ${tagFor(r.co)}`]);
  assert.deepStrictEqual(dockerCalls(r, 'rmi').map((c) => c.args), [['rmi', tagFor(r.co)]]);
});

test('AC3.3: run leaves no container behind because it starts none without --rm', async () => {
  const r = await runWith(['run', 'tests/a.test.js']);
  const { cmd, args } = r.spawnRun.spawns[0];
  assert.strictEqual(cmd, 'docker');
  assert.strictEqual(args[0], 'run');
  for (const flag of ['--rm', '-i', '--init']) assert.ok(args.includes(flag), `missing ${flag}`);
  assert.ok(!args.includes('-d') && !args.includes('--detach') && !args.includes('-t'));
});

test('the mount is a --mount argv element with readonly and survives a space in the path', async () => {
  const r = await runWith(['run', 'tests/a.test.js']);
  assert.ok(r.co.main.includes(' '), 'the fixture path has no space');
  const { args } = r.spawnRun.spawns[0];
  assert.strictEqual(args[args.indexOf('--mount') + 1], `type=bind,src=${r.co.main},dst=${r.co.main},readonly`);
  assert.strictEqual(args[args.indexOf('-w') + 1], r.co.root);
  const tagAt = args.indexOf(tagFor(r.co));
  assert.deepStrictEqual(args.slice(tagAt + 1), ['node', path.join(r.co.root, 'tools', 'test-container', 'entry.js'), 'tests/a.test.js']);
  assert.ok(args.includes('-e') && args.includes('CT_TEST_IN_CONTAINER=1'));
});

test("the working directory is the calling checkout's root; a linked worktree under the main checkout is accepted", async () => {
  const co = makeCheckout({ linked: true });
  const r = await runWith(['run', 'tests/a.test.js'], { co });
  assert.strictEqual(r.code, 0);
  const { args } = r.spawnRun.spawns[0];
  assert.strictEqual(args[args.indexOf('-w') + 1], co.root);
  assert.strictEqual(args[args.indexOf('--mount') + 1], `type=bind,src=${co.main},dst=${co.main},readonly`);
  assert.deepStrictEqual(dockerCalls(r, 'build')[0].args, ['build', '-t', tagFor(co), path.join(co.root, 'tools', 'test-container')]);
  assert.ok(args.includes(path.join(co.root, 'tools', 'test-container', 'entry.js')));
});

test('a checkout outside the main checkout prints the one-line refusal, exits 2, and calls no docker', async () => {
  const main = makeCheckout();
  const elsewhere = makeCheckout();
  const r = await runWith(['run', 'tests/a.test.js'], { co: elsewhere, over: { git: (args) => (args.includes('--git-common-dir') ? path.join(main.main, '.git') : elsewhere.root) } });
  assert.strictEqual(r.code, 2);
  assert.deepStrictEqual(r.lines, [OUTSIDE_LINE]);
  assert.deepStrictEqual(r.docker.calls, []);
  assert.deepStrictEqual(r.spawnRun.spawns, []);
  assert.ok(!r.events.includes('acquire'));
});

test('a sibling directory whose name starts with the main checkout\'s name is outside it', async () => {
  const main = makeCheckout();
  const sibling = `${main.main}-other`;
  fs.mkdirSync(sibling);
  try {
    const r = await runWith(['run', 'tests/a.test.js'], { co: main, over: { git: (args) => (args.includes('--git-common-dir') ? path.join(main.main, '.git') : sibling) } });
    assert.strictEqual(r.code, 2);
    assert.deepStrictEqual(r.lines, [OUTSIDE_LINE]);
  } finally {
    fs.rmSync(sibling, { recursive: true, force: true });
  }
});

test('usage errors exit 2 and build nothing', async () => {
  for (const argv of [[], ['run'], ['run', '--'], ['bogus'], ['bogus', 'tests/a.test.js'], ['run', 'tests/a.test.js', '--', '--full'], ['run', '--full']]) {
    const r = await runWith(argv);
    assert.strictEqual(r.code, 2, JSON.stringify(argv));
    assert.ok(r.lines.length >= 1, `no usage message for ${JSON.stringify(argv)}`);
    assert.deepStrictEqual(r.docker.calls, [], JSON.stringify(argv));
    assert.deepStrictEqual(r.spawnRun.spawns, []);
  }
});

test('parseArgs reads files and flags forms', () => {
  assert.deepStrictEqual(parseArgs(['run', 'a.js', 'b.js']), { kind: 'files', operands: ['a.js', 'b.js'] });
  assert.deepStrictEqual(parseArgs(['run', '--', '--full', '--shard=1/2']), { kind: 'flags', operands: ['--full', '--shard=1/2'] });
  assert.ok(parseArgs(['run']).error);
  assert.ok(parseArgs(['run', 'a.js', '--', '--full']).error);
});

test('AC6.2: an image tagged with a dead pid is removed before the build; one with a live pid is kept', async () => {
  const co = makeCheckout();
  const dead = `ct-tests-run:${co.hash}-${DEAD_PID}`;
  const live = `ct-tests-run:${co.hash}-${LIVE_PID}`;
  const r = await runWith(['run', 'tests/a.test.js'], { co, docker: { images: `${dead}\n${live}\nct-tests-run:<none>\n` } });
  assert.deepStrictEqual(dockerCalls(r, 'images')[0].args, ['images', '--format', '{{.Repository}}:{{.Tag}}', 'ct-tests-run']);
  const removed = dockerCalls(r, 'rmi').map((c) => c.args[1]);
  assert.deepStrictEqual(removed, [dead, tagFor(co)]);
  assert.ok(r.events.indexOf(`docker:rmi ${dead}`) < r.events.findIndex((e) => e.startsWith('docker:build')), 'the sweep ran after the build');
});

test('the ct-test-entry line is dropped from forwarded stderr and other lines are kept', async () => {
  const r = await runWith(['run', 'tests/a.test.js'], { spawn: { chunks: ['first\nct-test-entry: {"cpu_s":1.5,', '"exit":1}\nct-test-entry: could not remove /x: EACCES\nlast'] } });
  const text = r.stderr.text();
  assert.ok(!text.includes('"cpu_s"'), text);
  assert.ok(text.includes('first\n'));
  assert.ok(text.includes('ct-test-entry: could not remove /x: EACCES\n'));
  assert.ok(text.includes('last\n'));
});

test('the slot is taken on darwin before the build and released after, and not taken elsewhere', async () => {
  const mac = await runWith(['run', 'tests/a.test.js'], { over: { platform: 'darwin' } });
  const iAcquire = mac.events.indexOf('acquire');
  assert.ok(iAcquire >= 0 && iAcquire < mac.events.findIndex((e) => e.startsWith('docker:build')), mac.events.join(' | '));
  assert.strictEqual(mac.events[mac.events.length - 1], 'release');
  assert.ok(mac.events.indexOf('release') > mac.events.findIndex((e) => e.startsWith('docker:rmi')));
  assert.strictEqual(mac.slot.acquired.length, 1);
  const a = mac.slot.acquired[0];
  assert.strictEqual(a.label, 'test-container.js');
  assert.strictEqual(a.cwd, mac.co.root);
  assert.strictEqual(a.pid, PID);
  const linux = await runWith(['run', 'tests/a.test.js'], { over: { platform: 'linux' } });
  assert.deepStrictEqual(linux.slot.acquired, []);
  assert.ok(!linux.events.includes('acquire') && !linux.events.includes('release'));
});

test('the slot is released when the build fails', async () => {
  const r = await runWith(['run', 'tests/a.test.js'], { over: { platform: 'darwin' }, docker: { buildStatus: 1 } });
  assert.strictEqual(r.code, 1);
  assert.deepStrictEqual(r.spawnRun.spawns, []);
  assert.strictEqual(r.events[r.events.length - 1], 'release');
  assert.ok(!r.events.some((e) => e.startsWith('docker:rmi')), 'removed an image that was never built');
});

test('one file operand takes the quick lane, five take the subset lane, flags take the full lane', async () => {
  const lane = async (argv) => {
    const r = await runWith(argv, { over: { platform: 'darwin' } });
    const a = r.slot.acquired[0];
    const base = defaultSlotBase(r.deps.env, os.tmpdir());
    assert.strictEqual(a.waitLog.dir, path.join(base, 'waits'));
    return { a, base, wl: a.waitLog };
  };
  const one = await lane(['run', 'a.js']);
  assert.deepStrictEqual({ dir: one.a.dir, slotsVar: one.a.slotsVar, lane: one.wl.lane, files: one.wl.files }, { dir: slotLane(one.base, 'quick').dir, slotsVar: 'CT_TEST_QUICK_SLOTS', lane: 'quick', files: 1 });
  const five = await lane(['run', 'a.js', 'b.js', 'c.js', 'd.js', 'e.js']);
  assert.deepStrictEqual({ dir: five.a.dir, slotsVar: five.a.slotsVar, lane: five.wl.lane, files: five.wl.files }, { dir: slotLane(five.base, 'subset').dir, slotsVar: 'CT_TEST_SUBSET_SLOTS', lane: 'subset', files: 5 });
  const full = await lane(['run', '--', '--full']);
  assert.deepStrictEqual({ dir: full.a.dir, slotsVar: full.a.slotsVar, lane: full.wl.lane }, { dir: slotLane(full.base, 'full').dir, slotsVar: 'CT_TEST_SUITE_SLOTS', lane: 'full' });
});

test('a run that already holds a slot (CT_TEST_SUITE_SLOT_HELD=1) takes none', async () => {
  const r = await runWith(['run', 'tests/a.test.js'], { over: { platform: 'darwin' }, env: { CT_TEST_SUITE_SLOT_HELD: '1' } });
  assert.deepStrictEqual(r.slot.acquired, []);
  assert.ok(!r.events.includes('acquire'));
});

test('on darwin the real slot is held while the container runs and gone afterwards', async () => {
  const slotDir = scratchDir('ct run real slots ');
  const co = makeCheckout();
  const locks = () => {
    const out = [];
    for (const sub of ['', 'quick', 'subset']) {
      try { out.push(...fs.readdirSync(path.join(slotDir, sub)).filter((n) => /\.lock$/.test(n))); } catch (_) { /* absent */ }
    }
    return out;
  };
  let during = null;
  const events = [];
  const stderr = collector();
  const code = await run(['run', 'tests/a.test.js'], {
    docker: fakeDocker(events), git: co.git, cwd: co.root, env: { CT_TEST_SUITE_SLOT_DIR: slotDir }, platform: 'darwin', pid: process.pid,
    now: Date.now, isAlive: () => true, stderr, proc: new EventEmitter(),
    spawnRun: fakeSpawnRun(events, { before: () => { during = locks(); } }),
  });
  assert.strictEqual(code, 0);
  assert.strictEqual(during.length, 1, `locks while running: ${during}`);
  assert.deepStrictEqual(locks(), []);
});

test('env names are passed by name only when set, and HOME, PATH and TMPDIR are never passed', async () => {
  const env = { GIT_AUTHOR_NAME: 'a b', GH_TOKEN: 'secret', CI: 'true', HOME: '/home/x', PATH: '/bin', TMPDIR: '/t', GIT_COMMITTER_EMAIL: 'c@d' };
  const r = await runWith(['run', 'tests/a.test.js'], { over: { env } });
  const { args, opts } = r.spawnRun.spawns[0];
  const names = args.map((a, i) => (args[i - 1] === '-e' ? a : null)).filter(Boolean);
  assert.deepStrictEqual(names, ['CT_TEST_IN_CONTAINER=1', 'GIT_AUTHOR_NAME', 'GIT_COMMITTER_EMAIL', 'GH_TOKEN', 'CI']);
  assert.ok(!args.some((a) => /secret|home\/x|a b|c@d/.test(a)), 'a value reached the argv');
  assert.strictEqual(opts.env, env);
});

test('a loaded ct-tests-ci:{hash} image is used without a build call, prints the loaded first image line, runs that tag, is not removed, and prints no second image line', async () => {
  const co = makeCheckout();
  const r = await runWith(['run', 'tests/a.test.js'], { co, docker: { inspectOk: true } });
  assert.strictEqual(r.code, 0);
  assert.deepStrictEqual(dockerCalls(r, 'image')[0].args, ['image', 'inspect', ciTag(co.hash)]);
  assert.deepStrictEqual(dockerCalls(r, 'build'), []);
  assert.deepStrictEqual(dockerCalls(r, 'rmi'), []);
  assert.deepStrictEqual(r.lines, [`image      ${co.hash} loaded, not built`]);
  const { args } = r.spawnRun.spawns[0];
  assert.ok(args.includes(ciTag(co.hash)));
  assert.ok(!args.some((a) => a.startsWith('ct-tests-run:')));
});

test("with no loaded image the build path runs and the run's own tag is removed", async () => {
  const r = await runWith(['run', 'tests/a.test.js']);
  assert.strictEqual(dockerCalls(r, 'image').length, 1);
  assert.strictEqual(dockerCalls(r, 'build').length, 1);
  assert.deepStrictEqual(dockerCalls(r, 'rmi').map((c) => c.args), [['rmi', tagFor(r.co)]]);
  assert.ok(r.spawnRun.spawns[0].args.includes(tagFor(r.co)));
  assert.ok(r.lines[0].startsWith('image      built from'));
});

test("the Docker client gets a stdin pipe of its own: stdio[0] is 'pipe', nothing is written to it and it is never ended, and the caller's stdin is never passed", async () => {
  const r = await runWith(['run', 'tests/a.test.js']);
  const { opts, child } = r.spawnRun.spawns[0];
  assert.deepStrictEqual(opts.stdio, ['pipe', 'inherit', 'pipe']);
  assert.strictEqual(opts.windowsHide, true);
  assert.strictEqual(child.stdin.writes, 0);
  assert.strictEqual(child.stdin.ends, 0);
  assert.ok(!opts.stdio.includes(process.stdin) && !opts.stdio.includes(0));
});

test('a flags run passes the flags after the entry path', async () => {
  const r = await runWith(['run', '--', '--full', '--shard=1/2']);
  const { args } = r.spawnRun.spawns[0];
  assert.deepStrictEqual(args.slice(-3), [path.join(r.co.root, 'tools', 'test-container', 'entry.js'), '--full', '--shard=1/2']);
});

test('dockerRunArgs builds the argv without joining operands into a string', () => {
  const args = dockerRunArgs({ main: '/m m', root: '/m m/w', tag: 't:1', env: { CI: '1' }, operands: ['a b.js'] });
  assert.deepStrictEqual(args.slice(0, 5), ['run', '--rm', '-i', '--init', '--mount']);
  assert.strictEqual(args[args.length - 1], 'a b.js');
});

test('SIGTERM forwards to the Docker client, then the image is removed and run exits 143', { timeout: 10000 }, async () => {
  const proc = new EventEmitter();
  const r = await runWith(['run', 'tests/a.test.js'], {
    over: { proc },
    spawn: { hold: true, before: () => setImmediate(() => proc.emit('SIGTERM')) },
  });
  assert.strictEqual(r.code, 143);
  assert.deepStrictEqual(r.spawnRun.spawns[0].child.kills, ['SIGTERM']);
  assert.deepStrictEqual(dockerCalls(r, 'rmi').map((c) => c.args), [['rmi', tagFor(r.co)]]);
  assert.strictEqual(r.lines[r.lines.length - 1], `image      ${r.co.hash} removed`);
  assert.strictEqual(proc.listenerCount('SIGTERM'), 0);
  assert.strictEqual(proc.listenerCount('SIGINT'), 0);
});

test('a "No such image" removal failure after a SIGTERM that arrived while the client ran, following a finished build, is still reported', { timeout: 10000 }, async () => {
  const proc = new EventEmitter();
  const events = [];
  const inner = fakeDocker(events, {});
  const docker = (args, opts) => (args[0] === 'rmi' ? { status: 1, stdout: '', stderr: 'Error: No such image' } : inner(args, opts));
  const r = await runWith(['run', 'tests/a.test.js'], {
    over: { proc, docker },
    spawn: { hold: true, before: () => setImmediate(() => proc.emit('SIGTERM')) },
  });
  assert.strictEqual(r.code, 143);
  assert.ok(r.lines.includes(`image      ${r.co.hash} could not be removed: Error: No such image`), r.lines.join('\n'));
});

test('SIGINT exits 130', { timeout: 10000 }, async () => {
  const proc = new EventEmitter();
  const r = await runWith(['run', 'tests/a.test.js'], { over: { proc }, spawn: { hold: true, before: () => setImmediate(() => proc.emit('SIGINT')) } });
  assert.strictEqual(r.code, 130);
  assert.deepStrictEqual(r.spawnRun.spawns[0].child.kills, ['SIGINT']);
});

// The build call is synchronous, so in a real process a signal's handler runs only on a later loop turn. The
// tests schedule the emit the same way (`setImmediate` inside `onBuild`): an emit that ran the handler inside
// the build would set the flag before run() ever looked, and so could not tell code that yields a turn from
// code that does not.
test('a SIGTERM during the build starts no container, removes the image, releases the slot and exits 143', async () => {
  const proc = new EventEmitter();
  const r = await runWith(['run', 'tests/a.test.js'], { over: { proc, platform: 'darwin' }, docker: { onBuild: () => setImmediate(() => proc.emit('SIGTERM')) } });
  assert.strictEqual(r.code, 143);
  assert.deepStrictEqual(r.spawnRun.spawns, []);
  assert.deepStrictEqual(dockerCalls(r, 'rmi').map((c) => c.args), [['rmi', tagFor(r.co)]]);
  assert.strictEqual(r.lines[r.lines.length - 1], `image      ${r.co.hash} removed`);
  assert.strictEqual(r.events[r.events.length - 1], 'release');
  assert.strictEqual(proc.listenerCount('SIGTERM'), 0);
  assert.strictEqual(proc.listenerCount('SIGINT'), 0);
});

test('a SIGINT during the build exits 130 without starting a container', async () => {
  const proc = new EventEmitter();
  const r = await runWith(['run', 'tests/a.test.js'], { over: { proc }, docker: { onBuild: () => setImmediate(() => proc.emit('SIGINT')) } });
  assert.strictEqual(r.code, 130);
  assert.deepStrictEqual(r.spawnRun.spawns, []);
  assert.deepStrictEqual(dockerCalls(r, 'rmi').map((c) => c.args), [['rmi', tagFor(r.co)]]);
});

test('a SIGINT during a build that then fails exits 130, starts no container, releases the slot and leaves no signal listener', async () => {
  const proc = new EventEmitter();
  const r = await runWith(['run', 'tests/a.test.js'], {
    over: { proc, platform: 'darwin' },
    docker: { buildStatus: 1, onBuild: () => setImmediate(() => proc.emit('SIGINT')) },
  });
  assert.strictEqual(r.code, 130);
  assert.deepStrictEqual(r.spawnRun.spawns, []);
  assert.strictEqual(r.events[r.events.length - 1], 'release');
  // The cut-off build may have tagged the image, so its removal is attempted (and reported) once.
  assert.deepStrictEqual(dockerCalls(r, 'rmi').map((c) => c.args), [['rmi', tagFor(r.co)]]);
  assert.strictEqual(proc.listenerCount('SIGTERM'), 0);
  assert.strictEqual(proc.listenerCount('SIGINT'), 0);
});

test('a removal of the image a cut-off build never made, failing with "No such image", prints nothing and the exit is still the signal\'s', async () => {
  const proc = new EventEmitter();
  const events = [];
  const inner = fakeDocker(events, { buildStatus: 1, onBuild: () => setImmediate(() => proc.emit('SIGTERM')) });
  const docker = (args, opts) => (args[0] === 'rmi' ? { status: 1, stdout: '', stderr: 'Error: No such image' } : inner(args, opts));
  const r = await runWith(['run', 'tests/a.test.js'], { over: { proc, docker } });
  assert.strictEqual(r.code, 143);
  assert.deepStrictEqual(r.spawnRun.spawns, []);
  assert.deepStrictEqual(r.lines.filter((l) => /removed|removal/.test(l)), [], r.lines.join('\n'));
});

test('a failed removal after a cut-off build for any other reason is still reported, and the exit is still the signal\'s', async () => {
  const proc = new EventEmitter();
  const events = [];
  const inner = fakeDocker(events, { buildStatus: 1, onBuild: () => setImmediate(() => proc.emit('SIGTERM')) });
  const docker = (args, opts) => (args[0] === 'rmi' ? { status: 1, stdout: '', stderr: 'Error: conflict: image is being used' } : inner(args, opts));
  const r = await runWith(['run', 'tests/a.test.js'], { over: { proc, docker } });
  assert.strictEqual(r.code, 143);
  assert.ok(r.lines.includes(`image      ${r.co.hash} could not be removed: Error: conflict: image is being used`), r.lines.join('\n'));
});

test('a "No such image" removal failure on a run no signal stopped is still reported', async () => {
  const events = [];
  const inner = fakeDocker(events, {});
  const docker = (args, opts) => (args[0] === 'rmi' ? { status: 1, stdout: '', stderr: 'Error: No such image' } : inner(args, opts));
  const r = await runWith(['run', 'tests/a.test.js'], { over: { docker } });
  assert.ok(r.lines.includes(`image      ${r.co.hash} could not be removed: Error: No such image`), r.lines.join('\n'));
});

test('the signal handlers are removed on every return path', async () => {
  const proc = new EventEmitter();
  await runWith(['run', 'tests/a.test.js'], { over: { proc } });
  await runWith(['run', 'tests/a.test.js'], { over: { proc }, docker: { buildStatus: 1 } });
  await runWith(['run', 'tests/a.test.js'], { over: { proc }, docker: { inspectOk: true } });
  assert.strictEqual(proc.listenerCount('SIGTERM') + proc.listenerCount('SIGINT'), 0);
});

test('a comma or double quote in the main checkout path CSV-quotes the mount fields; any other path is left as is', () => {
  const mount = (main) => { const a = dockerRunArgs({ main, root: main, tag: 't', env: {}, operands: [] }); return a[a.indexOf('--mount') + 1]; };
  assert.strictEqual(mount('/a b/c'), 'type=bind,src=/a b/c,dst=/a b/c,readonly');
  assert.strictEqual(mount('/a,b'), 'type=bind,"src=/a,b","dst=/a,b",readonly');
  assert.strictEqual(mount('/a"b'), 'type=bind,"src=/a""b","dst=/a""b",readonly');
});

test('with Docker not installed run says so once, builds nothing and exits 1', async () => {
  const r = await runWith(['run', 'tests/a.test.js'], { over: { platform: 'darwin' }, docker: { imagesResult: { status: 1, stdout: '', stderr: 'spawn docker ENOENT', errorCode: 'ENOENT' } } });
  assert.strictEqual(r.code, 1);
  assert.deepStrictEqual(r.lines, ['test-container.js: docker is not installed or not on PATH — nothing run']);
  assert.deepStrictEqual(dockerCalls(r, 'build'), []);
  assert.deepStrictEqual(r.spawnRun.spawns, []);
  // Found before the slot is taken: a machine without Docker never waits in the slot queue.
  assert.ok(!r.events.includes('acquire') && !r.events.includes('release'), r.events.join(' | '));
  assert.deepStrictEqual(r.slot.acquired, []);
});

test('a failing image listing (no spawn error: the daemon cannot be reached) says so once, takes no slot, builds nothing, starts no container and exits 1', async () => {
  const r = await runWith(['run', 'tests/a.test.js'], { over: { platform: 'darwin' }, spawn: { code: 3 }, docker: { imagesResult: { status: 1, stdout: '', stderr: 'Cannot connect to the Docker daemon\nIs it running?' } } });
  assert.strictEqual(r.code, 1);
  assert.deepStrictEqual(r.lines, ['test-container.js: docker cannot list images (Cannot connect to the Docker daemon Is it running?) — nothing run']);
  assert.deepStrictEqual(dockerCalls(r, 'build'), []);
  assert.deepStrictEqual(dockerCalls(r, 'rmi'), []);
  assert.deepStrictEqual(r.spawnRun.spawns, []);
  // Found before the slot is taken: a machine whose daemon is down never waits in the slot queue.
  assert.ok(!r.events.includes('acquire') && !r.events.includes('release'), r.events.join(' | '));
  assert.deepStrictEqual(r.slot.acquired, []);
});

test('a docker client that cannot start prints one line, exits 1 and still removes the built image', async () => {
  const r = await runWith(['run', 'tests/a.test.js'], { spawn: { error: new Error('spawn docker EACCES\nblocked') } });
  assert.strictEqual(r.code, 1);
  assert.ok(r.lines.includes('test-container.js: could not start docker: spawn docker EACCES blocked'), r.lines.join('\n'));
  assert.deepStrictEqual(dockerCalls(r, 'rmi').map((c) => c.args), [['rmi', tagFor(r.co)]]);
  assert.strictEqual(r.lines[r.lines.length - 1], `image      ${r.co.hash} removed`);
});

test('a stale image that cannot be removed is reported with the reason and the run goes on', async () => {
  const co = makeCheckout();
  const dead = `ct-tests-run:${co.hash}-${DEAD_PID}`;
  const events = [];
  const inner = fakeDocker(events, { images: `${dead}\n` });
  const docker = (args, opts) => (args[0] === 'rmi' && args[1] === dead ? { status: 1, stdout: '', stderr: 'Error: conflict:\nimage is being used' } : inner(args, opts));
  const r = await runWith(['run', 'tests/a.test.js'], { co, over: { docker } });
  assert.strictEqual(r.code, 0);
  assert.ok(r.lines.includes(`test-container.js: could not remove stale image ${dead} (Error: conflict: image is being used)`), r.lines.join('\n'));
  assert.strictEqual(r.spawnRun.spawns.length, 1);
});

// The real-process pair: the real CLI over a fake `docker` executable.

const FAKE_DOCKER_SKIP = STUB_SKIP && `${STUB_SKIP_REASON} (and stdin pipes and SIGKILL are POSIX behavior)`;

// A fixture checkout of its own: a scratch git repository (no commit) holding a copy of the image's Dockerfile,
// so the real CLI resolves main == root == the fixture wherever this checkout sits (a linked worktree outside
// the main checkout would otherwise be refused before the CLI calls docker).
function makeFixtureCheckout() {
  const dir = scratchDir('ct run fixture ', { realpath: true });
  const env = { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' };
  for (const name of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_COMMON_DIR']) delete env[name];
  const init = spawnSync('git', ['init', '-q'], { cwd: dir, env, encoding: 'utf8', windowsHide: true });
  assert.strictEqual(init.status, 0, init.stderr);
  const imageDir = path.join(dir, 'tools', 'test-container');
  fs.mkdirSync(imageDir, { recursive: true });
  fs.copyFileSync(path.join(__dirname, '..', 'tools', 'test-container', 'Dockerfile'), path.join(imageDir, 'Dockerfile'));
  return dir;
}

function startRun(fake, extraEnv, stdio) {
  const out = scratchDir('ct run proc ', { realpath: true });
  const files = { pid: path.join(out, 'pid'), result: path.join(out, 'result'), log: path.join(out, 'log') };
  const child = spawn(process.execPath, [TOOL, 'run', 'tests/a.test.js'], {
    cwd: makeFixtureCheckout(), windowsHide: true, stdio,
    env: {
      ...process.env, CT_TEST_SUITE_SLOT_HELD: '1', PATH: fake.dir + path.delimiter + process.env.PATH,
      FAKE_DOCKER_PID: files.pid, FAKE_DOCKER_RESULT: files.result, FAKE_DOCKER_LOG: files.log, ...extraEnv,
    },
  });
  return { child, files };
}

const readPid = (file) => { try { const t = fs.readFileSync(file, 'utf8'); return /^\d+$/.test(t) ? Number(t) : null; } catch (_) { return null; } };
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (_) { return false; } };

test('a run started with standard input from /dev/null completes with exit 0 and the fake client saw no end-of-input', { skip: FAKE_DOCKER_SKIP }, async () => {
  const fake = writeFakeDockerDir();
  let child = null;
  try {
    const started = startRun(fake, { FAKE_DOCKER_RUN_MS: '1500' }, ['ignore', 'pipe', 'pipe']);
    child = started.child;
    const { files } = started;
    let stderr = '';
    child.stderr.on('data', (d) => { stderr += d; });
    let stdout = '';
    child.stdout.on('data', (d) => { stdout += d; });
    const code = await new Promise((resolve) => child.on('close', resolve));
    assert.strictEqual(code, 0, stderr);
    assert.strictEqual(fs.readFileSync(files.result, 'utf8'), 'timeout');
    // The fake build writes `fake-build-stdout` to its stdout and the fake container writes nothing, so a run that
    // printed anything itself, or captured the build instead of streaming it to stderr, shows here.
    assert.strictEqual(stdout, '');
    assert.match(stderr, /fake-build-stdout/);
    assert.match(stderr, /image {6}built from this worktree's tools\/test-container\//);
    assert.match(stderr, /image {6}[0-9a-f]{64} removed/);
  } finally {
    if (child) killQuietly(child.pid);
    fake.remove();
  }
});

test("AC6.3: a SIGKILL of run ends the fake client's standard input within 5 seconds (it exits by end-of-input, not by its timeout) and no stale process of it stays", { skip: FAKE_DOCKER_SKIP }, async () => {
  const fake = writeFakeDockerDir();
  let child = null;
  let clientPid = null;
  try {
    const started = startRun(fake, { FAKE_DOCKER_RUN_MS: '15000' }, ['ignore', 'ignore', 'ignore']);
    child = started.child;
    const { files } = started;
    clientPid = await waitFor(() => readPid(files.pid), 20000);
    assert.ok(clientPid, 'the fake docker client never started');
    // No verdict yet: an end-of-input read after the kill was caused by the kill, not already there.
    assert.strictEqual(fs.existsSync(files.result), false, 'the fake client had already reached a verdict before the kill');
    const killedAt = Date.now();
    process.kill(child.pid, 'SIGKILL');
    const verdict = await waitFor(() => { try { return fs.readFileSync(files.result, 'utf8'); } catch (_) { return null; } }, 5000);
    const gone = await waitFor(() => !alive(clientPid), 5000);
    assert.strictEqual(verdict, 'eof', `the client ended by ${verdict} after ${Date.now() - killedAt} ms`);
    assert.ok(gone, 'the fake client process is still alive');
  } finally {
    if (child) killQuietly(child.pid);
    if (clientPid) killQuietly(clientPid);
    fake.remove();
  }
});

// Acceptance criterion 5. Runs only inside the test container, where the checkout is mounted read-only.
test('AC5: a test that writes beside itself fails with a read-only file system error', { skip: process.env.CT_TEST_IN_CONTAINER !== '1' && 'runs only inside the test container (CT_TEST_IN_CONTAINER=1), where the checkout is mounted read-only' }, () => {
  const probe = path.join(__dirname, `ct-readonly-probe-${process.pid}-${Date.now()}.tmp`);
  let code = null;
  try {
    fs.writeFileSync(probe, 'x');
  } catch (err) {
    code = err.code;
  }
  if (code === null) fs.rmSync(probe, { force: true });
  assert.strictEqual(code, 'EROFS', `writing beside the test file ${code === null ? 'succeeded' : `failed with ${code}`}`);
});
