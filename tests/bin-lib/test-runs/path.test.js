'use strict';
// The test path and its entry (#6629): plugin/bin/test-run.js against a fixture repository.
// Every entry child gets slotEnv(dir, extra) (a private slot dir, HELD stripped, GIT_* neutral) and a
// spawn timeout with SIGKILL, so a wait on a real machine-wide slot cannot hang the suite.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const cp = require('node:child_process');
const { slotEnv } = require('../../helpers/suite-slot-env');
const { cleanGitEnv } = require('../../helpers/git-fixtures');
const { readLines, appendRunLine } = require('../../../plugin/bin/lib/test-cost/log');
const { workerCap } = require('../../../plugin/bin/lib/verify/slot');
const { quoteWord, commandLine, childEnv, runTestPath } = require('../../../plugin/bin/lib/test-runs/path');
const { realDeps } = require('../../../plugin/bin/test-run');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const TEST_RUN = path.join(ROOT, 'plugin', 'bin', 'test-run.js');
const LAUNCHER = path.join(ROOT, 'plugin', 'bin', 'ct-test-run');
const POSIX = { skip: process.platform === 'win32' };
const LETTERS = 'abcdefghij'.split('');
const BOUND = workerCap(typeof os.availableParallelism === 'function' ? os.availableParallelism() : os.cpus().length, 1);

const RUNNER = `'use strict';
const fs = require('fs');
const e = process.env;
if (e.RUNNER_MARKER) fs.writeFileSync(e.RUNNER_MARKER, 'x');
const env = {};
for (const k of ['CT_TEST_SUITE_SLOT_HELD', 'CT_TEST_RUN_ENTRY', 'CT_TEST_WORKERS', 'FAKE_MAX_WORKERS']) env[k] = e[k] === undefined ? null : e[k];
console.log(JSON.stringify({ argv: process.argv.slice(2), env }));
if (e.RUNNER_SLEEP_MS) setTimeout(() => { if (e.RUNNER_DONE) fs.writeFileSync(e.RUNNER_DONE, 'x'); }, Number(e.RUNNER_SLEEP_MS));
process.exitCode = Number(e.FAKE_EXIT || 0);
`;

function git(root, args) {
  return cp.execFileSync('git', args, { cwd: root, env: cleanGitEnv(), encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
}

function makeFixture() {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ct-test-run-')));
  const root = path.join(dir, 'repo');
  fs.mkdirSync(path.join(root, 'tests'), { recursive: true });
  fs.mkdirSync(path.join(root, '.claude-tweaks'));
  git(root, ['init', '-q']);
  fs.writeFileSync(path.join(root, 'runner.js'), RUNNER);
  fs.writeFileSync(path.join(root, 'tests', 'runner.js'), RUNNER);
  for (const l of LETTERS) fs.writeFileSync(path.join(root, 'tests', `${l}.test.js`), '');
  fs.writeFileSync(path.join(root, '.claude-tweaks', 'verify-scope.json'), JSON.stringify({
    checks: { tests: { api: 'node runner.js' } },
    rules: [{ match: 'tests/**', suites: ['api'], static: true }],
    testRuns: {
      commands: [
        { run: 'node runner.js' },
        { run: 'node via-runner.js', via: 'node runner.js --workers {workers}' },
      ],
      files: ['tests/**/*.test.js'],
      workerEnv: ['FAKE_MAX_WORKERS'],
    },
  }));
  const slots = path.join(dir, 'slots');
  return { dir, root, slots, commonDir: path.join(root, '.git'), marker: path.join(dir, 'marker'), done: path.join(dir, 'done') };
}

const envFor = (fx, extra = {}) => slotEnv(fx.slots, extra, cleanGitEnv());
const costLines = (fx) => readLines(fx.commonDir, { from: '2000-01-01', to: '2999-12-31' });
const runLines = (fx) => costLines(fx).filter((l) => l.event === 'run');
const lastJson = (stdout) => JSON.parse(stdout.trimEnd().split('\n').pop());

function enter(fx, words, { env = {}, cwd = fx.root, timeout = 20000 } = {}) {
  return cp.spawnSync(process.execPath, [TEST_RUN, '--', ...words], {
    cwd, env: envFor(fx, env), encoding: 'utf8', timeout, killSignal: 'SIGKILL', windowsHide: true,
  });
}

// A live process whose pid a lock file can name.
function holder() {
  return cp.spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore', windowsHide: true });
}

function holdLane(fx, lane, pid) {
  const dir = path.join(fx.slots, lane);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'slot-0.lock'), JSON.stringify({ pid, startedAt: new Date().toISOString(), cwd: fx.root }));
}

// Async entry child with collected stderr, for the tests that signal it.
function enterAsync(fx, words, env) {
  const child = cp.spawn(process.execPath, [TEST_RUN, '--', ...words], {
    cwd: fx.root, env: envFor(fx, env), stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
  });
  const state = { stdout: '', stderr: '' };
  child.stdout.on('data', (d) => { state.stdout += d; });
  child.stderr.on('data', (d) => { state.stderr += d; });
  state.closed = new Promise((resolve) => {
    const timer = setTimeout(() => { child.kill('SIGKILL'); }, 20000);
    child.on('close', (code, signal) => { clearTimeout(timer); resolve({ code, signal }); });
  });
  state.child = child;
  return state;
}

// Waits (without blocking the event loop) until `cond()` holds.
async function until(cond, ms = 10000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (cond()) return true;
    await new Promise((r) => setTimeout(r, 50));
  }
  return cond();
}

function cleanup(fx, ...procs) {
  for (const p of procs) { try { p.kill('SIGKILL'); } catch (_e) { /* gone */ } }
  fs.rmSync(fx.dir, { recursive: true, force: true });
}

test('AC1.1: runs the command, passes exit code and output, appends one run line scope quick fileCount 1', () => {
  const fx = makeFixture();
  try {
    const r = enter(fx, ['node', 'runner.js', 'tests/a.test.js'], { env: { FAKE_EXIT: '3' } });
    assert.equal(r.status, 3, r.stderr);
    const out = r.stdout.trimEnd().split('\n');
    assert.equal(out.length, 1, 'nothing printed after the runner');
    assert.deepEqual(JSON.parse(out[0]).argv, ['tests/a.test.js']);
    const lines = runLines(fx);
    assert.equal(lines.length, 1);
    assert.equal(lines[0].tool, 'test-run');
    assert.equal(lines[0].scope, 'quick');
    assert.equal(lines[0].fileCount, 1);
    assert.deepEqual(lines[0].files, ['tests/a.test.js']);
    assert.equal(lines[0].lane, 'quick');
    assert.equal(lines[0].exitCode, 3);
    // AC5.1 (test-run line): the counter ships off, so the line carries processStarts null and no perFile key
    assert.equal(lines[0].processStarts, null);
    assert.equal('perFile' in lines[0], false);
  } finally { cleanup(fx); }
});

test('AC2.1: undeclared command starts no process, prints not-declared, exits 2, appends one answer line', () => {
  const fx = makeFixture();
  try {
    const r = enter(fx, ['touch', fx.marker]);
    assert.equal(r.status, 2);
    assert.equal(
      r.stdout,
      `test-run: \`touch ${fx.marker}\` is not a declared test command in ${fx.root} (testRuns in its verify-scope.json).\ntest-run: nothing ran (exit 2).\n`,
    );
    assert.equal(fs.existsSync(fx.marker), false);
    const lines = costLines(fx);
    assert.equal(lines.length, 1);
    assert.equal(lines[0].event, 'answer');
    assert.equal(lines[0].answer, 'not-declared');
    assert.equal(lines[0].tool, 'test-run');
  } finally { cleanup(fx); }
});

test('an invalid testRuns declaration answers with the invalid line first', () => {
  const fx = makeFixture();
  try {
    fs.writeFileSync(path.join(fx.root, '.claude-tweaks', 'verify-scope.json'), JSON.stringify({ checks: { tests: { api: 'x' } }, rules: [{ match: 'a/**', suites: ['api'], static: true }], testRuns: { commands: 'nope' } }));
    const r = enter(fx, ['node', 'runner.js']);
    assert.equal(r.status, 2);
    const lines = r.stdout.split('\n');
    assert.ok(lines[0].startsWith(`test-run: testRuns in ${fx.root}'s verify-scope.json is invalid — `), lines[0]);
    assert.equal(lines[1], 'test-run: nothing ran (exit 2).');
  } finally { cleanup(fx); }
});

test('usage: no command exits 2 with the usage line on stderr and the nothing-ran line on stdout', () => {
  const r = cp.spawnSync(process.execPath, [TEST_RUN, '--'], { encoding: 'utf8', timeout: 20000, killSignal: 'SIGKILL', windowsHide: true });
  assert.equal(r.status, 2);
  assert.equal(r.stderr, 'test-run: usage: ct-test-run -- <command...>\n');
  assert.equal(r.stdout, 'test-run: nothing ran (exit 2).\n');
});

test('AC3.1: held slot runs as typed with no slot dir, no worker variables, no cost line', () => {
  const fx = makeFixture();
  try {
    const r = enter(fx, ['node', 'runner.js', 'tests/a.test.js'], { env: { CT_TEST_SUITE_SLOT_HELD: '1' } });
    assert.equal(r.status, 0, r.stderr);
    const j = lastJson(r.stdout);
    assert.equal(j.env.CT_TEST_SUITE_SLOT_HELD, '1');
    assert.equal(j.env.CT_TEST_RUN_ENTRY, null);
    assert.equal(j.env.FAKE_MAX_WORKERS, null);
    assert.equal(j.env.CT_TEST_WORKERS, null);
    assert.equal(fs.existsSync(fx.slots), false);
    assert.deepEqual(costLines(fx), []);
  } finally { cleanup(fx); }
});

test('AC4.1: a quick run behind a held quick lane starts unslotted after the injected limit and logs one unslotted line', POSIX, () => {
  const fx = makeFixture();
  const h = holder();
  try {
    holdLane(fx, 'quick', h.pid);
    const r = enter(fx, ['node', 'runner.js', 'tests/a.test.js'], { env: { CT_TEST_RUN_QUICK_WAIT_MS: '200' } });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stderr, /test-run: quick lane full, started without a slot after \d+ s\./);
    const waits = fs.readdirSync(path.join(fx.slots, 'waits'))
      .flatMap((n) => fs.readFileSync(path.join(fx.slots, 'waits', n), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)));
    const unslotted = waits.filter((w) => w.event === 'unslotted');
    assert.equal(unslotted.length, 1);
    assert.equal(unslotted[0].lane, 'quick');
    assert.equal(unslotted[0].tool, 'test-run');
    // `limit` is the slot count, as on the queued line; the wait limit is `maxWaitMs`
    const queued = waits.filter((w) => w.event === 'queued');
    assert.equal(queued.length, 1);
    assert.equal(unslotted[0].queuedAt, queued[0].queuedAt, 'the unslotted line keys to its run by queuedAt');
    assert.equal(unslotted[0].pid, queued[0].pid);
    assert.equal(unslotted[0].limit, queued[0].limit);
    assert.equal(unslotted[0].maxWaitMs, 200);
    // an unslotted quick run still sets HELD, entry and workers, and logs lane quick
    const j = lastJson(r.stdout);
    assert.equal(j.env.CT_TEST_SUITE_SLOT_HELD, '1');
    assert.equal(j.env.CT_TEST_RUN_ENTRY, 'test-run');
    assert.equal(j.env.CT_TEST_WORKERS, String(BOUND));
    assert.equal(j.env.FAKE_MAX_WORKERS, String(BOUND));
    const lines = runLines(fx);
    assert.equal(lines.length, 1);
    assert.equal(lines[0].lane, 'quick');
    assert.equal(lines[0].workers, BOUND);
  } finally { cleanup(fx, h); }
});

test('AC4.2: a subset run behind a held subset lane is still waiting after the limit and printed exactly one wait line', POSIX, async () => {
  const fx = makeFixture();
  const h = holder();
  try {
    holdLane(fx, 'subset', h.pid);
    const five = LETTERS.slice(0, 5).map((l) => `tests/${l}.test.js`);
    const e = enterAsync(fx, ['node', 'runner.js', ...five], { CT_TEST_RUN_QUICK_WAIT_MS: '200', RUNNER_MARKER: fx.marker });
    assert.ok(await until(() => /waiting for a test-suite slot/.test(e.stderr)), `no wait line: ${e.stderr}`);
    // acquireSlot checks maxWaitMs only after each 2000 ms poll sleep: wait past one poll plus the 200 ms limit.
    await new Promise((r) => setTimeout(r, 3000));
    e.child.kill('SIGKILL');
    await e.closed;
    assert.equal(e.stderr.split('\n').filter((l) => /waiting for a test-suite slot/.test(l)).length, 1);
    assert.equal(fs.existsSync(fx.marker), false, 'the runner never started');
    assert.deepEqual(runLines(fx), []);
  } finally { cleanup(fx, h); }
});

test('a SIGTERM during a subset wait ends the entry promptly with no run line', POSIX, async () => {
  const fx = makeFixture();
  const h = holder();
  try {
    holdLane(fx, 'subset', h.pid);
    const five = LETTERS.slice(0, 5).map((l) => `tests/${l}.test.js`);
    const e = enterAsync(fx, ['node', 'runner.js', ...five], { RUNNER_MARKER: fx.marker });
    assert.ok(await until(() => /waiting for a test-suite slot/.test(e.stderr)), `no wait line: ${e.stderr}`);
    e.child.kill('SIGTERM');
    const res = await e.closed;
    assert.equal(res.signal, 'SIGTERM');
    assert.equal(fs.existsSync(fx.marker), false);
    assert.deepEqual(runLines(fx), []);
  } finally { cleanup(fx, h); }
});

test('AC7.1: via is started with {workers} filled and typed args after it, workerEnv set to the same bound', () => {
  const fx = makeFixture();
  try {
    const r = enter(fx, ['node', 'via-runner.js', 'tests/a.test.js']);
    assert.equal(r.status, 0, r.stderr);
    const j = lastJson(r.stdout);
    assert.deepEqual(j.argv, ['--workers', String(BOUND), 'tests/a.test.js']);
    assert.equal(j.env.FAKE_MAX_WORKERS, String(BOUND));
    assert.equal(j.env.CT_TEST_WORKERS, String(BOUND));
  } finally { cleanup(fx); }
});

test('AC8.1: the child sees CT_TEST_RUN_ENTRY=test-run', () => {
  const fx = makeFixture();
  try {
    const r = enter(fx, ['node', 'runner.js', 'tests/a.test.js']);
    const j = lastJson(r.stdout);
    assert.equal(j.env.CT_TEST_RUN_ENTRY, 'test-run');
    assert.equal(j.env.CT_TEST_SUITE_SLOT_HELD, '1');
  } finally { cleanup(fx); }
});

test('a caller-set worker variable wins', () => {
  const fx = makeFixture();
  try {
    const r = enter(fx, ['node', 'runner.js', 'tests/a.test.js'], { env: { FAKE_MAX_WORKERS: String(BOUND + 1) } });
    assert.equal(lastJson(r.stdout).env.FAKE_MAX_WORKERS, String(BOUND + 1));
  } finally { cleanup(fx); }
});

test('a caller-set CT_TEST_WORKERS wins in the child while {workers} and workerEnv carry the bound', () => {
  const fx = makeFixture();
  try {
    const r = enter(fx, ['node', 'via-runner.js', 'tests/a.test.js'], { env: { CT_TEST_WORKERS: String(BOUND + 1) } });
    assert.equal(r.status, 0, r.stderr);
    const j = lastJson(r.stdout);
    assert.equal(j.env.CT_TEST_WORKERS, String(BOUND + 1));
    assert.deepEqual(j.argv, ['--workers', String(BOUND), 'tests/a.test.js']);
    assert.equal(j.env.FAKE_MAX_WORKERS, String(BOUND));
    assert.equal(runLines(fx)[0].workers, BOUND);
  } finally { cleanup(fx); }
});

test('an unusable slot dir answers on stdout, exits 2 and starts nothing', () => {
  const fx = makeFixture();
  try {
    fs.writeFileSync(fx.slots, 'not a directory');
    const r = enter(fx, ['node', 'runner.js', 'tests/a.test.js'], { env: { RUNNER_MARKER: fx.marker } });
    assert.equal(r.status, 2);
    const lines = r.stdout.split('\n');
    assert.ok(lines[0].startsWith('test-run: suite slot unavailable — '), r.stdout);
    assert.equal(lines[1], 'test-run: nothing ran (exit 2).');
    assert.equal(fs.existsSync(fx.marker), false);
    assert.deepEqual(runLines(fx), []);
  } finally { cleanup(fx); }
});

test('a failing git ls-files classifies as unknown on the subset lane with the could-not-list reason, not a per-word one', async () => {
  const fx = makeFixture();
  try {
    const out = [];
    const deps = {
      ...realDeps,
      cwd: () => fx.root,
      env: envFor(fx),
      git: (args) => {
        if (args.includes('ls-files')) throw new Error('git ls-files failed');
        return git(fx.root, args);
      },
      spawn: (command, opts) => cp.spawn(command, { ...opts, stdio: 'ignore' }),
      stdout: (t) => out.push(t),
      stderr: (t) => out.push(t),
    };
    const code = await runTestPath({ words: ['node', 'runner.js', 'tests/a.test.js'], deps });
    assert.equal(code, 0, out.join(''));
    const text = out.join('');
    assert.ok(text.includes('test-run: subset lane: the test files could not be listed (git ls-files failed).\n'), text);
    assert.ok(!text.includes('is not a test file'), text);
    const lines = runLines(fx);
    assert.equal(lines[0].scope, 'unknown');
    assert.equal(lines[0].lane, 'subset');
  } finally { cleanup(fx); }
});

test('AC4.3: a SIGTERM to the entry forwards to the child, appends one run line with exit code 143, and leaves no slot-*.lock', POSIX, async () => {
  const fx = makeFixture();
  try {
    const e = enterAsync(fx, ['node', 'runner.js', 'tests/a.test.js'], { RUNNER_MARKER: fx.marker, RUNNER_SLEEP_MS: '2500', RUNNER_DONE: fx.done });
    assert.ok(await until(() => fs.existsSync(fx.marker)), 'the runner never started');
    e.child.kill('SIGTERM');
    const res = await e.closed;
    assert.equal(res.code, 143, e.stderr);
    // the whole process group was signalled: the runner is gone, so its done marker never appears
    await new Promise((r) => setTimeout(r, 3500));
    assert.equal(fs.existsSync(fx.done), false, 'the runner outlived the entry');
    const lines = runLines(fx);
    assert.equal(lines.length, 1);
    assert.equal(lines[0].exitCode, 143);
    const locks = fs.readdirSync(path.join(fx.slots, 'quick')).filter((n) => /^slot-.*\.lock$/.test(n));
    assert.deepEqual(locks, []);
  } finally { cleanup(fx); }
});

// The counter seam (#6628): deps.counterEnabled forces the counter on; the child gets prepared.env.
function countedDeps(fx, seen, spawnImpl) {
  const env = envFor(fx);
  for (const k of ['CT_COST_DIR', 'CT_COST_FILES', 'CT_COST_FILE', 'CT_COST_SEEN', 'CT_COST_GIT', 'GIT_TRACE2_EVENT', 'NODE_OPTIONS']) delete env[k];
  return {
    ...realDeps,
    counterEnabled: true,
    cwd: () => fx.root,
    env,
    git: (args) => git(fx.root, args),
    spawn: spawnImpl || ((command, opts) => {
      seen.push(opts.env);
      return cp.spawn(command, { ...opts, stdio: 'ignore' });
    }),
    stdout: () => {},
    stderr: () => {},
  };
}

test('counter on: the child is spawned with the counter env and the line carries a numeric processStarts', POSIX, async () => {
  const fx = makeFixture();
  try {
    const seen = [];
    const code = await runTestPath({ words: ['node', 'runner.js', 'tests/a.test.js'], deps: countedDeps(fx, seen) });
    assert.equal(code, 0);
    assert.equal(seen.length, 1);
    assert.match(seen[0].NODE_OPTIONS, /--require ".*preload\.js"/);
    assert.ok(seen[0].CT_COST_DIR);
    const line = runLines(fx)[0];
    assert.equal(typeof line.processStarts, 'number');
    assert.ok(line.processStarts >= 1, String(line.processStarts));
    assert.equal(fs.existsSync(seen[0].CT_COST_DIR), false, 'the run folder is gone');
  } finally { cleanup(fx); }
});

test('counter on: the declared test files reach the run as absolute paths under the canonical root', POSIX, async () => {
  const fx = makeFixture();
  try {
    const seen = [];
    const spawnImpl = (command, opts) => {
      seen.push({ env: opts.env, files: JSON.parse(fs.readFileSync(opts.env.CT_COST_FILES, 'utf8')) });
      return cp.spawn(command, { ...opts, stdio: 'ignore' });
    };
    await runTestPath({ words: ['node', 'runner.js', 'tests/a.test.js'], deps: countedDeps(fx, [], spawnImpl) });
    const expected = LETTERS.map((l) => path.join(fs.realpathSync(fx.root), 'tests', `${l}.test.js`));
    assert.ok(seen[0].files.length >= LETTERS.length);
    for (const f of expected) assert.ok(seen[0].files.includes(f), f);
  } finally { cleanup(fx); }
});

test('counter on: a child run that throws before collect still removes the counter run folder', POSIX, async () => {
  const fx = makeFixture();
  // os.tmpdir() follows TMPDIR: a private one shows exactly what this run left behind
  const privateTmp = fs.mkdtempSync(path.join(fx.dir, 'tmp-'));
  const savedTmp = process.env.TMPDIR;
  process.env.TMPDIR = privateTmp;
  try {
    const deps = countedDeps(fx, []);
    // the first clock read after the slot is held is the one right after `prepare`, before the child starts
    let armed = false;
    const realNow = deps.now;
    deps.holdSlot = (o) => { const h = realDeps.holdSlot(o); armed = true; return h; };
    deps.now = () => { if (armed) throw new Error('clock exploded'); return realNow(); };
    await assert.rejects(runTestPath({ words: ['node', 'runner.js', 'tests/a.test.js'], deps }), /clock exploded/);
    assert.deepEqual(fs.readdirSync(privateTmp).filter((n) => n.startsWith('ct-cost-')), []);
  } finally {
    if (savedTmp === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = savedTmp;
    cleanup(fx);
  }
});

test('counter on: the slot hold\'s beforeRelease (the signal teardown) removes the active counter run folder', POSIX, async () => {
  const fx = makeFixture();
  const privateTmp = fs.mkdtempSync(path.join(fx.dir, 'tmp-'));
  const savedTmp = process.env.TMPDIR;
  process.env.TMPDIR = privateTmp;
  try {
    const costFolders = () => fs.readdirSync(privateTmp).filter((n) => n.startsWith('ct-cost-'));
    let captured = null;
    const seen = { during: null, afterTeardown: null };
    const spawnImpl = (command, opts) => {
      // a signal arrives while the counted child runs: the hold's handler calls beforeRelease first
      seen.during = costFolders().length;
      captured();
      seen.afterTeardown = costFolders().length;
      return cp.spawn(command, { ...opts, stdio: 'ignore' });
    };
    const deps = countedDeps(fx, [], spawnImpl);
    deps.holdSlot = (o) => { captured = o.beforeRelease; return realDeps.holdSlot(o); };
    await runTestPath({ words: ['node', 'runner.js', 'tests/a.test.js'], deps });
    assert.equal(seen.during, 1, 'a counted run folder exists while the child runs');
    assert.equal(seen.afterTeardown, 0, 'the teardown removed it');
    assert.deepEqual(costFolders(), []);
  } finally {
    if (savedTmp === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = savedTmp;
    cleanup(fx);
  }
});

test('a throwing readLines fails open to quick', async () => {
  const fx = makeFixture();
  try {
    const out = [];
    const deps = {
      ...realDeps,
      cwd: () => fx.root,
      env: envFor(fx),
      git: (args) => git(fx.root, args),
      readLines: () => { throw new Error('unreadable log'); },
      spawn: (command, opts) => cp.spawn(command, { ...opts, stdio: 'ignore' }),
      stdout: (t) => out.push(t),
      stderr: (t) => out.push(t),
    };
    const code = await runTestPath({ words: ['node', 'runner.js', 'tests/a.test.js'], deps });
    assert.equal(code, 0, out.join(''));
    const lines = runLines(fx);
    assert.equal(lines.length, 1);
    assert.equal(lines[0].scope, 'quick');
    assert.equal(lines[0].lane, 'quick');
  } finally { cleanup(fx); }
});

test('AC6: a file whose last three quick runs took 40, 45 and 50 s runs on the subset lane with the slow-file reason', () => {
  const fx = makeFixture();
  try {
    const hourAgo = () => Date.now() - 3600000;
    for (const wallMs of [40000, 45000, 50000]) {
      appendRunLine(fx.commonDir, {
        tool: 'test-run', event: 'run', command: 'node runner.js tests/a.test.js', scope: 'quick', fileCount: 1, files: ['tests/a.test.js'], lane: 'quick', wallMs, exitCode: 0,
      }, { worktree: fx.root, now: hourAgo });
    }
    const r = enter(fx, ['node', 'runner.js', 'tests/a.test.js']);
    assert.equal(r.status, 0, r.stderr);
    assert.ok(r.stderr.includes('test-run: subset lane: tests/a.test.js runs 45 s, too long for the quick lane.\n'), r.stderr);
    const lines = runLines(fx);
    assert.equal(lines.length, 4);
    assert.equal(lines[3].scope, 'subset');
    assert.equal(lines[3].lane, 'subset');
  } finally { cleanup(fx); }
});

test('M5: a held slot reads neither the test file list nor the cost log', async () => {
  const fx = makeFixture();
  try {
    const out = [];
    const gitCalls = [];
    let costReads = 0;
    const deps = {
      ...realDeps,
      cwd: () => fx.root,
      env: envFor(fx, { CT_TEST_SUITE_SLOT_HELD: '1' }),
      git: (args) => { gitCalls.push(args); return git(fx.root, args); },
      readLines: () => { costReads += 1; return []; },
      spawn: (command, opts) => cp.spawn(command, { ...opts, stdio: 'ignore' }),
      stdout: (t) => out.push(t),
      stderr: (t) => out.push(t),
    };
    const code = await runTestPath({ words: ['node', 'runner.js', 'tests/a.test.js'], deps });
    assert.equal(code, 0, out.join(''));
    assert.equal(gitCalls.some((a) => a.includes('ls-files')), false, 'no git ls-files');
    assert.equal(costReads, 0, 'no cost-log read');
    assert.equal(fs.existsSync(fx.slots), false);
  } finally { cleanup(fx); }
});

test('a held slot with an undeclared command still answers not-declared and starts nothing', () => {
  const fx = makeFixture();
  try {
    const r = enter(fx, ['touch', fx.marker], { env: { CT_TEST_SUITE_SLOT_HELD: '1' } });
    assert.equal(r.status, 2, r.stderr);
    assert.equal(
      r.stdout,
      `test-run: \`touch ${fx.marker}\` is not a declared test command in ${fx.root} (testRuns in its verify-scope.json).\ntest-run: nothing ran (exit 2).\n`,
    );
    assert.equal(fs.existsSync(fx.marker), false);
  } finally { cleanup(fx); }
});

test('M6: a SIGQUIT to the entry is forwarded to the child group, which records exit code 131', POSIX, async () => {
  const fx = makeFixture();
  try {
    const e = enterAsync(fx, ['node', 'runner.js', 'tests/a.test.js'], { RUNNER_MARKER: fx.marker, RUNNER_SLEEP_MS: '2500', RUNNER_DONE: fx.done });
    assert.ok(await until(() => fs.existsSync(fx.marker)), 'the runner never started');
    e.child.kill('SIGQUIT');
    const res = await e.closed;
    assert.equal(res.code, 131, e.stderr);
    await new Promise((r) => setTimeout(r, 3500));
    assert.equal(fs.existsSync(fx.done), false, 'the runner outlived the entry');
    const lines = runLines(fx);
    assert.equal(lines.length, 1);
    assert.equal(lines[0].exitCode, 131);
  } finally { cleanup(fx); }
});

test('runs from a subdirectory', () => {
  const fx = makeFixture();
  try {
    const r = enter(fx, ['node', 'runner.js', 'a.test.js'], { cwd: path.join(fx.root, 'tests') });
    assert.equal(r.status, 0, r.stderr);
    const lines = runLines(fx);
    assert.equal(lines.length, 1);
    assert.equal(lines[0].scope, 'quick');
    assert.deepEqual(lines[0].files, ['tests/a.test.js']);
  } finally { cleanup(fx); }
});

test('quotes a path with a space', () => {
  const fx = makeFixture();
  try {
    fs.writeFileSync(path.join(fx.root, 'tests', 'sp ace.test.js'), '');
    const r = enter(fx, ['node', 'runner.js', 'tests/sp ace.test.js']);
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(lastJson(r.stdout).argv, ['tests/sp ace.test.js']);
    assert.deepEqual(runLines(fx)[0].files, ['tests/sp ace.test.js']);
  } finally { cleanup(fx); }
});

test('the reason line precedes the runner output', () => {
  const fx = makeFixture();
  try {
    const r = enter(fx, ['node', 'runner.js', 'notatest']);
    assert.equal(r.status, 0, r.stderr);
    assert.ok(r.stderr.startsWith('test-run: subset lane: notatest is not a test file of this repository (testRuns.files).\n'), r.stderr);
    assert.equal(runLines(fx)[0].lane, 'subset');
  } finally { cleanup(fx); }
});

test('quoteWord, commandLine and childEnv', () => {
  assert.equal(quoteWord('tests/a.test.js'), 'tests/a.test.js');
  assert.equal(quoteWord('a b'), "'a b'");
  assert.equal(quoteWord("it's"), "'it'\\''s'");
  assert.equal(commandLine({ run: 'node runner.js' }, ['a b', 'c'], 2), "node runner.js 'a b' c");
  assert.equal(commandLine({ run: 'node x.js', via: 'node r.js -w {workers} --x {workers}' }, ['a'], 3), 'node r.js -w 3 --x 3 a');
  const base = { CT_TEST_WORKERS: '9' };
  const env = childEnv(base, { entryName: 'test-run', bound: 2, workerEnv: ['W'] });
  assert.deepEqual(env, {
    CT_TEST_WORKERS: '9', CT_TEST_SUITE_SLOT_HELD: '1', CT_TEST_RUN_ENTRY: 'test-run', W: '2',
  });
  assert.deepEqual(base, { CT_TEST_WORKERS: '9' }, 'the base is not mutated');
});

test('the launcher passes arguments through to test-run.js', POSIX, () => {
  const r = cp.spawnSync('/bin/sh', [LAUNCHER], { encoding: 'utf8', timeout: 20000, killSignal: 'SIGKILL', windowsHide: true });
  assert.equal(r.status, 2, r.stderr);
  assert.match(r.stderr, /test-run: usage: ct-test-run -- <command\.\.\.>/);
});

// ---- #6860: the lane answer skips the slot under a lane-held call --------------------------------------------

const { laneFixture, laneChildEnv } = require('../../helpers/lane-fixture');
const { readLines: readLaneLines } = require('../../../plugin/bin/lib/lane/log');

const LANE_DAYS = { from: '2000-01-01', to: '2999-12-31' };
const WAIT_LINE = /waiting for a test-suite slot/;

// The fixture's verify-scope.json with a declared limit: the repository "set one".
function addLimit(fx) {
  const file = path.join(fx.root, '.claude-tweaks', 'verify-scope.json');
  const scope = JSON.parse(fs.readFileSync(file, 'utf8'));
  scope.concurrency = { suiteSlots: 1 };
  fs.writeFileSync(file, JSON.stringify(scope));
}

// enter() with a lane-on child env: CI and CLAUDE_CODE_REMOTE removed, the fixture's lane paths in place.
function enterLane(fx, lane, words, { env = {}, cwd = fx.root, timeout = 20000 } = {}) {
  return cp.spawnSync(process.execPath, [TEST_RUN, '--', ...words], {
    cwd, env: laneChildEnv(envFor(fx, { ...lane.env, ...env })), encoding: 'utf8', timeout, killSignal: 'SIGKILL', windowsHide: true,
  });
}

// An in-process run: the real deps over the fixture, stderr collected, the lane's clock and readers injectable.
function laneRun(fx, laneEnv, { laneDeps, deps: more = {}, words = ['node', 'runner.js', 'tests/a.test.js'], ci = false } = {}) {
  const env = laneChildEnv(envFor(fx, laneEnv));
  if (ci) env.CI = '1';
  const err = [];
  const deps = {
    ...realDeps, cwd: () => fx.root, env, git: (args) => git(fx.root, args), stdout: () => {}, stderr: (t) => err.push(t),
    ...more, laneDeps,
  };
  return { deps, err, run: () => runTestPath({ words, deps }) };
}

const waitEvents = (fx) => {
  const dir = path.join(fx.slots, 'waits');
  let names;
  try { names = fs.readdirSync(dir); } catch (_e) { return []; }
  return names.flatMap((n) => fs.readFileSync(path.join(dir, n), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l).event));
};

test('slotEnv points CT_LANE_HOME and CT_LANE_TMP under the slot dir and lets extra win', () => {
  const env = slotEnv('/x/slots', { CT_LANE_HOME: '/mine' }, {});
  assert.equal(env.CT_LANE_HOME, '/mine');
  assert.equal(env.CT_LANE_TMP, path.join('/x/slots', 'lane-tmp'));
  assert.equal(slotEnv('/x/slots', {}, {}).CT_LANE_HOME, path.join('/x/slots', 'lane-home'));
});

test('AC2.1: no limit, holding, an entry under its own pid: runs with no wait line, no queued line, HELD=1 and CT_TEST_WORKERS = BOUND, and no lane entry or run line of its own', POSIX, async () => {
  const fx = makeFixture();
  const lane = laneFixture({ mode: 'holding' });
  try {
    const r = await lane.runHeld(process.execPath, [TEST_RUN, '--', 'node', 'runner.js', 'tests/a.test.js'], { cwd: fx.root, env: laneChildEnv(envFor(fx, lane.env)), timeout: 20000 });
    assert.equal(r.code, 0, r.stderr);
    assert.doesNotMatch(r.stderr, WAIT_LINE);
    assert.equal(waitEvents(fx).includes('queued'), false);
    const j = lastJson(r.stdout);
    assert.equal(j.env.CT_TEST_SUITE_SLOT_HELD, '1');
    assert.equal(j.env.CT_TEST_WORKERS, String(BOUND));
    assert.deepEqual(fs.readdirSync(path.join(lane.tmp, 'entries')), [path.basename(r.entry)], 'only the hold entry');
    assert.equal(readLaneLines(lane.home, LANE_DAYS).some((l) => l.event === 'run'), false);
    assert.equal(fs.existsSync(fx.slots), false, 'no slot dir either');
  } finally { cleanup(fx); }
});

test('AC3.1: an entry that appears 600 fake ms after the first look skips the slot (in-process)', POSIX, async () => {
  const fx = makeFixture();
  const lane = laneFixture({ mode: 'holding' });
  try {
    let t = 0;
    const laneDeps = { effectiveMode: () => ({ mode: 'holding' }), now: () => t, sleep: (ms) => { t += ms; }, findHoldingEntry: () => (t >= 600 ? { id: 'E' } : null) };
    const { run, err } = laneRun(fx, lane.env, { laneDeps });
    assert.equal(await run(), 0);
    assert.equal(t, 600);
    assert.equal(fs.existsSync(fx.slots), false);
    assert.doesNotMatch(err.join(''), WAIT_LINE);
  } finally { cleanup(fx); }
});

test('AC3.2: no entry by 1,000 fake ms takes the slot, and stderr is byte-identical to a lane-off run for the same slot state', POSIX, async () => {
  const fx = makeFixture();
  const lane = laneFixture({ mode: 'holding' });
  const h = holder();
  try {
    holdLane(fx, 'quick', h.pid);
    const outputs = [];
    for (const mode of ['off', 'holding']) {
      let t = 0;
      const laneDeps = { effectiveMode: () => ({ mode }), now: () => t, sleep: (ms) => { t += ms; }, findHoldingEntry: () => null };
      const { run, err } = laneRun(fx, lane.env, { laneDeps, deps: { quickWaitMs: 300 } });
      assert.equal(await run(), 0);
      if (mode === 'holding') assert.equal(t, 1000);
      outputs.push(err.join(''));
    }
    assert.equal(outputs[1], outputs[0]);
    assert.match(outputs[0], /quick lane full, started without a slot/);
  } finally { cleanup(fx, h); }
});

test('AC4.1 AC4.2 AC4.3 AC4.4 AC4.5 AC4.6 AC4.7: off, recording, CI, an unreadable lane, no ancestor entry and a set limit each fall back to the held-lane path: queued, then unslotted', POSIX, async () => {
  const cases = [
    ['off', { mode: 'off' }, { laneDeps: { effectiveMode: () => ({ mode: 'off' }) } }],
    ['recording', { mode: 'recording' }, { laneDeps: { effectiveMode: () => ({ mode: 'recording' }) } }],
    ['CI', { mode: 'holding' }, { ci: true, hold: true }],
    ['mode unreadable', { mode: 'holding' }, { laneDeps: { effectiveMode: () => { throw new Error('boom'); } }, hold: true }],
    ['look unreadable', { mode: 'holding' }, { laneDeps: { effectiveMode: () => ({ mode: 'holding' }), findHoldingEntry: () => { throw new Error('boom'); } } }],
    ['no ancestor entry', { mode: 'holding' }, { holdOther: true, clock: true }],
    ['limit set', { mode: 'holding' }, { limit: true, hold: true }],
  ];
  // Every sub-case runs behind a held quick lane (as AC3.2 does), so the stderr compared holds the unslotted line.
  let baseline = null;
  for (const [label, laneOpts, o] of [['baseline', { mode: 'off' }, { laneDeps: { effectiveMode: () => ({ mode: 'off' }) } }], ...cases]) {
    const fx = makeFixture();
    const lane = laneFixture(laneOpts);
    const other = o.holdOther ? holder() : null;
    const h = holder();
    const clock = { t: 0 };
    const laneDeps = o.clock ? { effectiveMode: () => ({ mode: 'holding' }), now: () => clock.t, sleep: (ms) => { clock.t += ms; } } : o.laneDeps;
    try {
      holdLane(fx, 'quick', h.pid);
      if (o.limit) addLimit(fx);
      if (o.hold) lane.holdCall({ shellPid: process.pid });
      if (other) lane.holdCall({ shellPid: other.pid });
      const { run, err } = laneRun(fx, lane.env, { laneDeps, ci: o.ci, deps: { quickWaitMs: 300 } });
      assert.equal(await run(), 0, label);
      if (o.clock) assert.equal(clock.t, 1000, 'the look ran its full second on the fake clock');
      assert.deepEqual(waitEvents(fx), ['queued', 'unslotted'], label);
      // Each sub-case has its own fixture and holder, so only the wait line's holder pid, since-time and fixture
      // folder differ between runs, and a declared limit (the "limit set" case) drops the hint's ", or the verify-suite-slots
      // policy key" clause; those are masked, everything else compares byte for byte.
      const text = err.join('').replace(/held by pid \d+/g, 'held by pid P').replace(/since \S+Z/g, 'since T').replace(/ct-test-run-\w+/g, 'ct-test-run-X').replace(', or the verify-suite-slots policy key', '');
      if (baseline === null) baseline = text; else assert.equal(text, baseline, label);
    } finally { cleanup(fx, h, ...(other ? [other] : [])); }
  }
});

test('AC4.8: off, recording, CI and a set limit call findHoldingEntry 0 times and 0 fake ms pass before holdSlot', POSIX, async () => {
  const cases = [
    ['off', 'off', {}], ['recording', 'recording', {}], ['CI', 'holding', { ci: true }], ['limit', 'holding', { limit: true }],
  ];
  for (const [label, mode, o] of cases) {
    const fx = makeFixture();
    const lane = laneFixture({ mode });
    try {
      if (o.limit) addLimit(fx);
      let t = 0;
      let looks = 0;
      let atHold = null;
      const laneDeps = { now: () => t, sleep: (ms) => { t += ms; }, findHoldingEntry: () => { looks += 1; return null; } };
      if (!o.ci) laneDeps.effectiveMode = () => ({ mode });
      const { run } = laneRun(fx, lane.env, {
        laneDeps, ci: o.ci,
        deps: { holdSlot: (opts) => { atHold = t; return realDeps.holdSlot(opts); } },
      });
      assert.equal(await run(), 0, label);
      assert.equal(looks, 0, label);
      assert.equal(atHold, 0, label);
    } finally { cleanup(fx); }
  }
});

// Two worktrees of the fixture repository, each entered by a call the lane holds under the child's own pid (an entry
// whose shellPid is that call), each running a 1.5 s runner. Returns both runs' stderr, markers and exit promises.
function twoLaneHeldCalls(fx, lane, children) {
  git(fx.root, ['add', '-A']);
  git(fx.root, ['-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-q', '-m', 'init']);
  const wt2 = path.join(fx.dir, 'wt2');
  git(fx.root, ['worktree', 'add', '-q', wt2]);
  const call = (cwd, tag) => {
    const marker = path.join(fx.dir, 'marker-' + tag);
    const done = path.join(fx.dir, 'done-' + tag);
    const child = cp.spawn(process.execPath, [TEST_RUN, '--', 'node', 'runner.js', 'tests/a.test.js'], {
      cwd, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], timeout: 60000, killSignal: 'SIGKILL',
      env: laneChildEnv(envFor(fx, { ...lane.env, RUNNER_SLEEP_MS: '1500', RUNNER_MARKER: marker, RUNNER_DONE: done })),
    });
    lane.holdCall({ shellPid: child.pid });
    const state = { stderr: '', marker, done };
    child.stderr.on('data', (c) => { state.stderr += c; });
    state.closed = new Promise((resolve) => { child.on('close', (code) => resolve(code)); });
    children.push(child);
    return state;
  };
  return [call(fx.root, 'a'), call(wt2, 'b')];
}
const mtime = (f) => fs.statSync(f).mtimeMs;

test('AC14.1: two worktrees, each under its own lane-held call, run side by side with no wait line', POSIX, async () => {
  const fx = makeFixture();
  const lane = laneFixture({ mode: 'holding' });
  const children = [];
  try {
    const [a, b] = twoLaneHeldCalls(fx, lane, children);
    assert.deepEqual(await Promise.all([a.closed, b.closed]), [0, 0], a.stderr + b.stderr);
    assert.ok(mtime(a.marker) < mtime(b.done) && mtime(b.marker) < mtime(a.done), 'the two runs overlapped');
    assert.doesNotMatch(a.stderr + b.stderr, WAIT_LINE);
  } finally { cleanup(fx, ...children); }
});

test('AC14.2: the same two calls with concurrency.suiteSlots: 1 run one after the other, the second printing the wait line', POSIX, async () => {
  const fx = makeFixture();
  const lane = laneFixture({ mode: 'holding' });
  const children = [];
  try {
    addLimit(fx);
    const [a, b] = twoLaneHeldCalls(fx, lane, children);
    assert.deepEqual(await Promise.all([a.closed, b.closed]), [0, 0], a.stderr + b.stderr);
    assert.ok(mtime(a.marker) >= mtime(b.done) || mtime(b.marker) >= mtime(a.done), 'the intervals do not overlap');
    assert.equal([a.stderr, b.stderr].filter((s) => WAIT_LINE.test(s)).length, 1);
  } finally { cleanup(fx, ...children); }
});

test('AC16.1: a child with HELD=1 inherited from a lane-held parent takes no slot and writes no lane entry or run line', POSIX, () => {
  const fx = makeFixture();
  const lane = laneFixture({ mode: 'holding' });
  try {
    lane.holdCall({ shellPid: process.pid });
    const before = fs.readdirSync(path.join(lane.tmp, 'entries'));
    const r = enterLane(fx, lane, ['node', 'runner.js', 'tests/a.test.js'], { env: { CT_TEST_SUITE_SLOT_HELD: '1' } });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(lastJson(r.stdout).env.CT_TEST_SUITE_SLOT_HELD, '1');
    assert.equal(fs.existsSync(fx.slots), false);
    assert.deepEqual(fs.readdirSync(path.join(lane.tmp, 'entries')), before);
    assert.equal(readLaneLines(lane.home, LANE_DAYS).some((l) => l.event === 'run'), false);
  } finally { cleanup(fx); }
});

test('resolveSlots counts an unreadable declaration as a limit, one definition with the lane module', () => {
  const fx = makeFixture();
  try {
    const slotsOf = () => realDeps.resolveSlots({ root: fx.root });
    assert.equal(slotsOf().limitSet, false, 'a readable declaration without suiteSlots sets no limit');
    fs.writeFileSync(path.join(fx.root, '.claude-tweaks', 'verify-scope.json'), '{ not json');
    const r = slotsOf();
    assert.equal(r.limitSet, true);
    assert.equal(r.slots, 1, 'the slot count falls back to the other sources');
    fs.rmSync(path.join(fx.root, '.claude-tweaks', 'verify-scope.json'));
    assert.equal(slotsOf().limitSet, false, 'no declaration at all is not a limit');
  } finally { cleanup(fx); }
});


// ---- #6860: the test path takes the lane after the slot and writes its declared row ---------------------------

const { readTable, writeDeclared } = require('../../../plugin/bin/lib/lane/table');
const { repositoryOf } = require('../../../plugin/bin/lib/lane/paths');
const { ownCallName } = require('../../../plugin/bin/lib/test-runs/lane');
const EventEmitter = require('node:events');

const RUN_WORDS = ['node', 'runner.js', 'tests/a.test.js'];
const rowName = (fx, words = RUN_WORDS) => ownCallName({ cwd: fx.root, words: ['ct-test-run', '--', ...words] });
const entriesOf = (lane) => { try { return fs.readdirSync(path.join(lane.tmp, 'entries')); } catch (_e) { return []; } };
const laneRunLines = (lane) => readLaneLines(lane.home, LANE_DAYS).filter((l) => l.event === 'run');
const tableOf = (fx, lane) => readTable(lane.home, repositoryOf(fx.root).key);

// enterAsync() with a lane-on child env.
function enterAsyncLane(fx, lane, words, env = {}) {
  const child = cp.spawn(process.execPath, [TEST_RUN, '--', ...words], {
    cwd: fx.root, env: laneChildEnv(envFor(fx, { ...lane.env, ...env })), stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
  });
  const state = { stdout: '', stderr: '' };
  child.stdout.on('data', (d) => { state.stdout += d; });
  child.stderr.on('data', (d) => { state.stderr += d; });
  state.closed = new Promise((resolve) => {
    const timer = setTimeout(() => { child.kill('SIGKILL'); }, 20000);
    child.on('close', (code, signal) => { clearTimeout(timer); resolve({ code, signal }); });
  });
  state.child = child;
  return state;
}

test('AC5.1: in a limit repository on a holding machine the calls run holdSlot, lane wait, child start, child exit, lane entry removed, lane run line, slot release', POSIX, async () => {
  const fx = makeFixture();
  const lane = laneFixture({ mode: 'holding' });
  try {
    addLimit(fx);
    const calls = [];
    const laneDeps = {
      effectiveMode: () => ({ mode: 'holding' }),
      waitForRoom: () => { calls.push('lane wait'); return { startedWithoutRoom: false, waitedMs: 0, entryId: 'e1' }; },
      takeForRemoval: () => { calls.push('lane entry removed'); return {}; },
      appendLine: () => { calls.push('lane run line'); },
    };
    const spawn = () => {
      const child = new EventEmitter();
      child.pid = 0;
      calls.push('child start');
      setImmediate(() => { calls.push('child exit'); child.emit('exit', 0, null); });
      return child;
    };
    const holdSlot = () => {
      calls.push('holdSlot');
      return { lane: 'quick', index: 0, slots: 1, waitedMs: 0, base: fx.slots, release: () => calls.push('slot release') };
    };
    const { run } = laneRun(fx, lane.env, { laneDeps, deps: { spawn, holdSlot, resolveSlots: () => ({ slots: 1, source: 'declaration', limitSet: true }) } });
    assert.equal(await run(), 0);
    assert.deepEqual(calls, ['holdSlot', 'lane wait', 'child start', 'child exit', 'lane entry removed', 'lane run line', 'slot release']);
  } finally { cleanup(fx); }
});

test('AC5.3: a SIGTERM to the entry still writes exactly one lane run line and leaves no entry', POSIX, async () => {
  const fx = makeFixture();
  const lane = laneFixture({ mode: 'holding' });
  try {
    addLimit(fx);
    const e = enterAsyncLane(fx, lane, RUN_WORDS, { RUNNER_MARKER: fx.marker, RUNNER_SLEEP_MS: '5000' });
    assert.ok(await until(() => fs.existsSync(fx.marker)), 'the runner never started: ' + e.stderr);
    e.child.kill('SIGTERM');
    const res = await e.closed;
    assert.equal(res.code, 143, e.stderr);
    const lines = laneRunLines(lane);
    assert.equal(lines.length, 1);
    assert.equal(typeof lines[0].cpuMs, 'number');
    assert.equal(lines[0].weight, BOUND);
    assert.deepEqual(entriesOf(lane), []);
    assert.deepEqual(fs.readdirSync(path.join(fx.slots, 'quick')).filter((n) => /^slot-.*\.lock$/.test(n)), []);
  } finally { cleanup(fx); }
});

test('AC6.1: recording in a limit repository: slot taken, a running entry while the child runs, one run line with "waitedMs":0', POSIX, async () => {
  const fx = makeFixture();
  const lane = laneFixture({ mode: 'recording' });
  try {
    addLimit(fx);
    const e = enterAsyncLane(fx, lane, RUN_WORDS, { RUNNER_MARKER: fx.marker, RUNNER_SLEEP_MS: '1500' });
    assert.ok(await until(() => fs.existsSync(fx.marker)), 'the runner never started: ' + e.stderr);
    const names = entriesOf(lane);
    assert.equal(names.length, 1);
    const entry = JSON.parse(fs.readFileSync(path.join(lane.tmp, 'entries', names[0]), 'utf8'));
    assert.equal(entry.state, 'running');
    assert.equal(entry.kind, 'self');
    assert.equal(entry.weight, BOUND);
    assert.ok(fs.readdirSync(path.join(fx.slots, 'quick')).some((n) => /^slot-\d+\.lock$/.test(n)), 'the slot was taken');
    const res = await e.closed;
    assert.equal(res.code, 0, e.stderr);
    const lines = laneRunLines(lane);
    assert.equal(lines.length, 1);
    assert.equal(lines[0].waitedMs, 0);
    assert.equal(lines[0].mode, 'recording');
    assert.equal(lines[0].weight, BOUND);
    assert.deepEqual(entriesOf(lane), []);
  } finally { cleanup(fx); }
});

test('AC5.2: a full lane and a 41 s usual run: the test path waits 82,000 fake ms, then starts without room, and the run line carries the wait and the worker bound', POSIX, async () => {
  const fx = makeFixture();
  const lane = laneFixture({ mode: 'holding' });
  try {
    addLimit(fx);
    const repo = repositoryOf(fx.root);
    writeDeclared(lane.home, repo.key, repo.repository, rowName(fx), { source: 'declared', workers: BOUND, wallMs: 41000, cpuMs: 1, exitCode: 0 });
    lane.holdCall({ shellPid: 123, weight: 1000 });
    let t = Date.now();
    const laneDeps = {
      effectiveMode: () => ({ mode: 'holding' }), now: () => t, sleep: (ms) => { t += ms; },
      isAlive: () => true, osImpl: { availableParallelism: () => 4 }, listProcesses: () => [],
    };
    const { run } = laneRun(fx, lane.env, { laneDeps });
    assert.equal(await run(), 0);
    const lines = laneRunLines(lane);
    assert.equal(lines.length, 1);
    assert.equal(lines[0].waitedMs, 82000);
    assert.equal(lines[0].startedWithoutRoom, true);
    assert.equal(lines[0].weight, BOUND);
  } finally { cleanup(fx); }
});

test('AC6.2: mode off in a limit repository: no entry and no lane line', POSIX, () => {
  const fx = makeFixture();
  const lane = laneFixture({ mode: 'off' });
  try {
    addLimit(fx);
    const r = enterLane(fx, lane, RUN_WORDS);
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(entriesOf(lane), []);
    assert.deepEqual(laneRunLines(lane), []);
  } finally { cleanup(fx); }
});

test('AC7.1 AC7.2: after a run in recording and in holding the table holds the declared row under ". · ct-test-run -- node <files>"', POSIX, () => {
  for (const [mode, limit] of [['recording', true], ['holding', true], ['recording', false]]) {
    const fx = makeFixture();
    const lane = laneFixture({ mode });
    try {
      if (limit) addLimit(fx);
      const r = enterLane(fx, lane, RUN_WORDS);
      assert.equal(r.status, 0, r.stderr);
      const name = rowName(fx);
      assert.match(name, /^\. · ct-test-run -- node /);
      const row = tableOf(fx, lane).rows[name];
      assert.ok(row, 'no row for ' + name);
      assert.equal(row.source, 'declared');
      assert.equal(row.state, 'heavy');
      assert.equal(row.weight, BOUND);
      const cost = runLines(fx).at(-1);
      const last = row.runs.at(-1);
      assert.equal(last.wallMs, cost.wallMs);
      assert.equal(last.exitCode, cost.exitCode);
      assert.equal(last.cpuMs, Number.isFinite(cost.cpuUserMs) && Number.isFinite(cost.cpuSystemMs) ? cost.cpuUserMs + cost.cpuSystemMs : null);
      assert.equal(row.takesLaneItself, limit);
    } finally { cleanup(fx); }
  }
});

test('AC7.3: mode off writes no row', POSIX, () => {
  const fx = makeFixture();
  const lane = laneFixture({ mode: 'off' });
  try {
    const r = enterLane(fx, lane, RUN_WORDS);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(fs.existsSync(path.join(lane.home, 'weights')), false);
  } finally { cleanup(fx); }
});

test('AC13.1: a declared command that exits 1 leaves a cost line with "exitCode":1', POSIX, () => {
  const fx = makeFixture();
  const lane = laneFixture({ mode: 'recording' });
  try {
    const r = enterLane(fx, lane, RUN_WORDS, { env: { FAKE_EXIT: '1' } });
    assert.equal(r.status, 1, r.stderr);
    assert.equal(runLines(fx).at(-1).exitCode, 1);
    assert.equal(tableOf(fx, lane).rows[rowName(fx)].runs.at(-1).exitCode, 1);
  } finally { cleanup(fx); }
});

test('AC15.1: in a limit repository the ticket keeps exactly pid, startedAt, cwd (and slots) and the slot dir gains no new name', POSIX, async () => {
  const fx = makeFixture();
  const lane = laneFixture({ mode: 'holding' });
  const h = holder();
  try {
    addLimit(fx);
    holdLane(fx, 'quick', h.pid);
    const quick = path.join(fx.slots, 'quick');
    const e = enterAsyncLane(fx, lane, RUN_WORDS);
    const ticketOf = () => fs.readdirSync(quick).filter((n) => /^ticket-\d+\.json$/.test(n));
    assert.ok(await until(() => ticketOf().length > 0), 'no ticket appeared: ' + e.stderr);
    const keys = Object.keys(JSON.parse(fs.readFileSync(path.join(quick, ticketOf()[0]), 'utf8')));
    for (const k of ['pid', 'startedAt', 'cwd']) assert.ok(keys.includes(k), k);
    for (const k of keys) assert.ok(['pid', 'startedAt', 'cwd', 'slots'].includes(k), k);
    h.kill('SIGKILL');
    await e.closed;
    for (const n of [...fs.readdirSync(fx.slots), ...fs.readdirSync(quick)]) assert.match(n, /^(slot-\d+\.(lock|reclaim)|ticket-\d+\.json|subset|quick|waits)$/, n);
  } finally { cleanup(fx, h); }
});

test('AC16.2 AC16.3: a nested ct-test-run in a limit repository on a holding machine writes no row, no entry and no lane line', POSIX, () => {
  const fx = makeFixture();
  const lane = laneFixture({ mode: 'holding' });
  try {
    addLimit(fx);
    const r = enterLane(fx, lane, RUN_WORDS, { env: { CT_TEST_SUITE_SLOT_HELD: '1' } });
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(entriesOf(lane), []);
    assert.deepEqual(laneRunLines(lane), []);
    assert.equal(fs.existsSync(path.join(lane.home, 'weights')), false);
  } finally { cleanup(fx); }
});

test('a lane home whose weights folder is a file changes neither the exit code nor the output', POSIX, () => {
  const outputs = [];
  for (const broken of [false, true]) {
    const fx = makeFixture();
    const lane = laneFixture({ mode: 'recording' });
    try {
      addLimit(fx);
      if (broken) fs.writeFileSync(path.join(lane.home, 'weights'), 'not a folder');
      const r = enterLane(fx, lane, RUN_WORDS);
      assert.equal(r.status, 0, r.stderr);
      outputs.push([r.stdout, r.stderr]);
    } finally { cleanup(fx); }
  }
  assert.deepEqual(outputs[1], outputs[0]);
});
