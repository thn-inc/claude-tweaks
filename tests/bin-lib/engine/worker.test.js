'use strict';
// The engine's worker launcher (#6383): a fake spawn, fake timers and temporary directories only.
const test = require('node:test');
const assert = require('node:assert');
const { EventEmitter, getEventListeners } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { PassThrough } = require('node:stream');
const { chmodDenialSkip } = require('../../helpers/root');
const LIB = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib');
const { KILL_GRACE_MS, REAP_DEADLINE_MS, launchWorker, runTestCommand, runInstallCommand, openPackages, checkLaunch, killTree, killRecorded } = require(path.join(LIB, 'engine', 'worker'));
const { readTally } = require(path.join(LIB, 'engine', 'tally'));
const { SANDBOX_EXEC, seatbeltProfile, installProfile, installEnv, testEnv, workerArgs, workerEnv, workerSettings } = require(path.join(LIB, 'engine', 'sandbox'));
const { installStub } = require(path.join(__dirname, '..', '..', 'helpers', 'path-stub'));

// The sandbox's path rules are POSIX, so on a win32 host every path of a launch is refused.
const POSIX = { skip: process.platform === 'win32' && 'the sandbox path rules are POSIX: a Windows path is refused before any launch' };
const SILENCE = 600;

const usage = (input, output, cacheWrite, cacheRead) => ({
  input_tokens: input, output_tokens: output, cache_creation_input_tokens: cacheWrite, cache_read_input_tokens: cacheRead,
});
const assistant = (id, u) => ({ type: 'assistant', parent_tool_use_id: null, message: { id, model: 'm-a', usage: u } });
const delta = (id, u, stopReason) => ({
  type: 'stream_event', parent_tool_use_id: null, api_message_id: id,
  event: { type: 'message_delta', usage: u, delta: { stop_reason: stopReason } },
});
const turn = (id, stopReason = 'tool_use', u = usage(10, 5, 100, 0)) => [assistant(id, u), delta(id, u, stopReason)];
const SUCCESS = { type: 'result', subtype: 'success', is_error: false };
const jsonl = (objs) => objs.map((o) => `${JSON.stringify(o)}\n`).join('');

const dirs = [];
test.after(() => dirs.forEach((d) => fs.rmSync(d, { recursive: true, force: true })));
function tempDir() {
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'engine-worker-')));
  dirs.push(dir);
  return dir;
}

// The listing of a machine with nothing but the fake children: a launch's, and the run before a test command's.
const STARTED = [{ pid: 4242, ppid: 1, started: 's' }, { pid: 4141, ppid: 1, started: 's' }];

const settleIo = async () => { for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r)); };

function fakeTimers() {
  let now = 0;
  let next = 1;
  const armed = new Map();
  return {
    armed,
    setTimeout: (fn, ms) => { armed.set(next, { at: now + ms, fn }); return next++; },
    clearTimeout: (id) => armed.delete(id),
    advance(ms) {
      const until = now + ms;
      for (;;) {
        const due = [...armed].filter(([, t]) => t.at <= until).sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        armed.delete(due[0]);
        now = due[1].at;
        due[1].fn();
      }
      now = until;
    },
  };
}

// A launch over a fake child. `onKill(pid, signal, rig)` is what the fake machine does with a signal; by default the
// child dies of SIGTERM. `options` may be a function of the rig, to plant files first.
function rig({ onKill, processes = () => STARTED, spawn, options = {}, deps = {}, dir = tempDir(), pid = 4242 } = {}) {
  const timers = fakeTimers();
  const child = Object.assign(new EventEmitter(), {
    pid, stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(), unref() { r.unrefs++; },
  });
  const r = { dir, timers, child, kills: [], spawns: [], unrefs: 0, input: '', listings: 0 };
  child.stdin.setEncoding('utf8');
  child.stdin.on('data', (c) => { r.input += c; });
  r.exit = (code, signal = null) => {
    child.emit('exit', code, signal);
    child.stdout.end();
    child.stderr.end();
    child.emit('close', code, signal);
  };
  r.say = async (...objs) => { child.stdout.write(jsonl(objs)); await settleIo(); };
  r.workingCopy = path.join(dir, 'copy');
  r.outDir = path.join(dir, 'out');
  r.settingsDir = path.join(dir, 'settings');
  fs.mkdirSync(r.workingCopy, { recursive: true });
  const controller = new AbortController();
  r.abort = (reason) => controller.abort(reason);
  r.signal = controller.signal;
  r.opts = {
    step: { tools: ['Read', 'Bash'], turns: 60, context: 120000 }, worker: { silence: SILENCE, commandOutput: 20000 },
    workingCopy: r.workingCopy, input: 'the brief', model: 'm-a', effort: 'high', account: 'acct', name: '7-implement-1',
    outDir: r.outDir, settingsDir: r.settingsDir, testCommand: 'npm test', signal: controller.signal,
    platform: 'darwin', env: { PATH: '/usr/bin', HOME: path.join(dir, 'home'), GH_TOKEN: 'planted-token', CLAUDE_TWEAKS_ENGINE_DIR: path.join(dir, 'engine') }, bin: '/opt/claude-fake',
    ...(typeof options === 'function' ? options(r) : options),
  };
  r.deps = {
    spawn: spawn ?? ((file, args, opts) => {
      r.spawns.push({ file, args, opts, settings: fs.readFileSync(args[args.indexOf('--settings') + 1], 'utf8') });
      r.tallyAtSpawn = fs.readFileSync(path.join(r.outDir, '7-implement-1.tally.jsonl'), 'utf8');
      return child;
    }),
    timers,
    kill: (p, signal) => {
      r.kills.push([p, signal]);
      // As a real process does, the child ends after the signal call, never inside it.
      setImmediate(onKill ?? ((to, s) => { if (to === pid) r.exit(null, s); }), p, signal, r);
    },
    listProcesses: () => processes(r.listings++),
    sandboxExecPresent: () => true,
    toolchain: { lookup: () => null, realpath: (p) => p, firstLine: () => '', isExecutable: () => false },
    ...deps,
  };
  r.launch = () => { r.done = launchWorker(r.opts, r.deps); return r; };
  r.tallyFile = path.join(r.outDir, '7-implement-1.tally.jsonl');
  r.outputFile = path.join(r.outDir, '7-implement-1.out.jsonl');
  r.closings = () => fs.readFileSync(r.tallyFile, 'utf8').split('\n').filter((l) => l.includes('"closed":true')).length;
  return r;
}

const launched = async (o) => { const r = rig(o).launch(); await settleIo(); return r; };

// What holds however a launch ends: one closing line, agreeing with what was returned, and nothing left behind.
async function assertOneTally(r, { outcome, reason }, label) {
  const got = await r.done;
  assert.deepStrictEqual({ outcome: got.outcome, reason: got.reason }, { outcome, reason }, label);
  assert.equal(r.closings(), 1, `${label}: one closing line`);
  const read = readTally(r.tallyFile);
  assert.deepStrictEqual(read.closed, { outcome, reason }, label);
  assert.deepStrictEqual(read.block, got.block, label);
  assert.equal(got.tallyFile, r.tallyFile);
  assert.equal(got.outputFile, r.outputFile);
  assert.deepStrictEqual(fs.readdirSync(r.settingsDir), [], `${label}: the settings file is gone`);
  assert.equal(r.timers.armed.size, 0, `${label}: no timer is left`);
  return got;
}

const ignore = () => {};

// The result of a run that must end by itself: one that does not fails here instead of holding the suite.
async function ended(r) {
  let got = null;
  r.done.then((value) => { got = value; }, ignore);
  await settleIo();
  assert.ok(got, 'the run did not end');
  return got;
}

const ENDINGS = [
  ['success', { outcome: 'ended', reason: null }, {}, async (r) => { await r.say(SUCCESS); r.exit(0); }],
  ['non-zero exit', { outcome: 'died', reason: 'exit' }, {}, async (r) => { await r.say(SUCCESS); r.exit(1); }],
  ['exit 0 with no result', { outcome: 'died', reason: 'exit' }, {}, async (r) => r.exit(0)],
  ['exit 0 with an error result', { outcome: 'died', reason: 'exit' }, {}, async (r) => { await r.say({ ...SUCCESS, is_error: true }); r.exit(0); }],
  ['a signal of its own', { outcome: 'died', reason: 'exit' }, {}, async (r) => r.exit(null, 'SIGKILL')],
  ['an error event of a running child', { outcome: 'died', reason: 'launch-error' }, {}, async (r) => r.child.emit('error', new Error('x'))],
  ['silence', { outcome: 'interrupted', reason: 'silence' }, {}, async (r) => r.timers.advance(SILENCE * 1000)],
  ['turns ceiling', { outcome: 'ceiling', reason: 'turns' }, { options: { step: { tools: ['Read'], turns: 2, context: 120000 } } }, (r) => r.say(...turn('m2'))],
  ['context ceiling', { outcome: 'ceiling', reason: 'context' }, { options: { step: { tools: ['Read'], turns: 60, context: 110 } } }, (r) => r.say(...turn('m2'))],
  ['abort pause', { outcome: 'interrupted', reason: 'pause' }, {}, async (r) => r.abort('pause')],
  ['abort engine-restart', { outcome: 'interrupted', reason: 'engine-restart' }, {}, async (r) => r.abort('engine-restart')],
  ['abort with any other reason', { outcome: 'interrupted', reason: 'engine-restart' }, {}, async (r) => r.abort()],
  ['a child that ignores SIGTERM', { outcome: 'interrupted', reason: 'pause' },
    { onKill: (pid, s, r) => { if (s === 'SIGKILL') r.exit(null, s); } },
    async (r) => { r.abort('pause'); r.timers.advance(KILL_GRACE_MS); }],
  ['a child that never exits', { outcome: 'interrupted', reason: 'pause' }, { onKill: ignore },
    async (r) => { r.abort('pause'); r.timers.advance(KILL_GRACE_MS + REAP_DEADLINE_MS); }],
];

test('AC1.1: exactly one tally per started worker, whichever way it ends', POSIX, async () => {
  for (const [label, want, options, end] of ENDINGS) {
    const r = await launched(options);
    assert.deepStrictEqual(readTally(r.tallyFile).closed, null, `${label}: open while it runs`);
    // The context-ceiling row's first turn must not reach it.
    await r.say(...turn('m1', 'tool_use', label === 'context ceiling' ? usage(1, 5, 2, 0) : undefined));
    await end(r);
    const { block } = await assertOneTally(r, want, label);
    assert.ok(block.tokens.input > 0 && block.tokens.output > 0 && block.tokens.cacheWrite > 0, label);
    assert.deepStrictEqual(block.byModel, { 'm-a': block.tokens }, label);
  }
});

test('AC1.1: a worker that could not be started has one tally too, with no tokens', POSIX, async () => {
  const unstarted = await launched({ pid: null });
  unstarted.child.emit('error', Object.assign(new Error('spawn claude-fake ENOENT'), { code: 'ENOENT' }));
  unstarted.child.emit('close', -2, null);
  const got = await assertOneTally(unstarted, { outcome: 'died', reason: 'launch-error' }, 'error event');
  assert.match(got.detail, /ENOENT/);
  assert.equal(got.block.turns, 0);
  assert.deepStrictEqual(unstarted.kills, []);

  const throwing = rig({ spawn: () => { throw new Error('bad option'); } }).launch();
  assert.match((await assertOneTally(throwing, { outcome: 'died', reason: 'launch-error' }, 'throw')).detail, /bad option/);

  // Out of file descriptors, Node hands back a child with no pipes and an `error` event after it.
  const bare = Object.assign(new EventEmitter(), { pid: undefined });
  const starved = rig({ spawn: () => bare }).launch();
  await settleIo();
  bare.emit('error', new Error('spawn EMFILE'));
  assert.match((await assertOneTally(starved, { outcome: 'died', reason: 'launch-error' }, 'EMFILE')).detail, /EMFILE/);
});

test('AC2.1: a worker that prints nothing for silence seconds is killed, outcome interrupted, reason silence', POSIX, async () => {
  const r = await launched({ onKill: (pid, s, rr) => { if (s === 'SIGKILL') rr.exit(null, s); } });
  r.timers.advance(SILENCE * 1000 - 1);
  assert.deepStrictEqual(r.kills, []);
  r.timers.advance(1);
  assert.deepStrictEqual(r.kills, [[4242, 'SIGTERM']]);
  r.timers.advance(KILL_GRACE_MS - 1);
  assert.equal(r.kills.length, 1);
  r.timers.advance(1);
  assert.deepStrictEqual(r.kills, [[4242, 'SIGTERM'], [4242, 'SIGKILL']]);
  await assertOneTally(r, { outcome: 'interrupted', reason: 'silence' }, 'silence');
});

test('output on stdout or stderr re-arms the silence timer', POSIX, async () => {
  const r = await launched();
  for (const stream of ['stdout', 'stderr']) {
    r.timers.advance(SILENCE * 1000 - 1);
    r.child[stream].write('x');
    await settleIo();
    r.timers.advance(SILENCE * 1000 - 1);
    assert.deepStrictEqual(r.kills, [], stream);
    r.child[stream].write('x');
    await settleIo();
  }
  r.timers.advance(SILENCE * 1000);
  await assertOneTally(r, { outcome: 'interrupted', reason: 'silence' }, 'at last');
});

test('a turns ceiling stops after a tool_use turn and not after an end_turn', POSIX, async () => {
  const step = { tools: ['Read'], turns: 1, context: 120000 };
  const going = await launched({ options: { step } });
  await going.say(...turn('m1'));
  await assertOneTally(going, { outcome: 'ceiling', reason: 'turns' }, 'tool_use');
  const done = await launched({ options: { step } });
  await done.say(...turn('m1', 'end_turn'), SUCCESS);
  assert.deepStrictEqual(done.kills, []);
  done.exit(0);
  await assertOneTally(done, { outcome: 'ended', reason: null }, 'end_turn');
});

test("the context ceiling stops on the turn's context", POSIX, async () => {
  const r = await launched({ options: { step: { tools: ['Read'], turns: 60, context: 1000 } } });
  await r.say(...turn('m1', 'tool_use', usage(100, 5000, 400, 499)));
  assert.deepStrictEqual(r.kills, []);
  await r.say(...turn('m2', 'tool_use', usage(100, 1, 400, 500)));
  await assertOneTally(r, { outcome: 'ceiling', reason: 'context' }, 'context');
});

test('turns are checked before context', POSIX, async () => {
  const r = await launched({ options: { step: { tools: ['Read'], turns: 1, context: 1 } } });
  await r.say(...turn('m1'));
  await assertOneTally(r, { outcome: 'ceiling', reason: 'turns' }, 'both');
});

test('what is spawned: the arguments, the directory, the environment, the settings and the input', POSIX, async () => {
  const r = await launched({ options: (rr) => ({ readPaths: [rr.workingCopy] }) });
  const [{ file, args, opts, settings }] = r.spawns;
  assert.equal(file, '/opt/claude-fake');
  const settingsFile = args[args.indexOf('--settings') + 1];
  assert.equal(path.dirname(settingsFile), r.settingsDir);
  assert.deepStrictEqual(args, workerArgs({ tools: r.opts.step.tools, settingsFile, model: 'm-a', effort: 'high' }));
  assert.equal(opts.cwd, r.workingCopy);
  assert.deepStrictEqual(opts.env, workerEnv(r.opts.env, { commandOutput: 20000 }));
  assert.deepStrictEqual(opts.stdio, ['pipe', 'pipe', 'pipe']);
  assert.deepStrictEqual(JSON.parse(settings), workerSettings({
    tools: ['Read', 'Bash'], testCommand: 'npm test', readPaths: [r.workingCopy], denyWrite: [path.join(r.workingCopy, '.git')],
    denyRead: [path.join(r.dir, 'engine', 'github-tokens')],
  }));
  assert.equal(fs.statSync(settingsFile).mode & 0o777, 0o600);
  assert.equal(r.input, 'the brief');
  assert.match(r.tallyAtSpawn, /"effort":"high"/, 'the tally is open before the spawn');
  r.exit(0);
  await r.done;
});

test("launchWorker's settings file denies the token folder", POSIX, async () => {
  const r = await launched();
  assert.deepStrictEqual(JSON.parse(r.spawns[0].settings).sandbox.filesystem.denyRead, [path.join(r.dir, 'engine', 'github-tokens')]);
  r.exit(0);
  await r.done;
});

test('launchWorker takes the token folder from the engineDir option over the environment', POSIX, async () => {
  const engineDir = path.join(tempDir(), 'elsewhere');
  const r = await launched({ options: { engineDir } });
  assert.deepStrictEqual(JSON.parse(r.spawns[0].settings).sandbox.filesystem.denyRead, [path.join(engineDir, 'github-tokens')]);
  r.exit(0);
  await r.done;
});

test('checkLaunch resolves the engine folder by its real form when it exists, as given when it does not', POSIX, () => {
  const r = rig();
  const { settingsDir, ...shared } = r.opts;
  const missing = checkLaunch(shared, r.deps);
  assert.equal(missing.engineDir, path.join(r.dir, 'engine'));
  assert.equal(missing.tokensDir, path.join(r.dir, 'engine', 'github-tokens'));
  const real = path.join(r.dir, 'real-engine');
  fs.mkdirSync(real);
  fs.symlinkSync(real, path.join(r.dir, 'linked-engine'));
  const linked = checkLaunch({ ...shared, engineDir: path.join(r.dir, 'linked-engine') }, r.deps);
  assert.equal(linked.engineDir, real);
  assert.equal(linked.tokensDir, path.join(real, 'github-tokens'));
  const byHome = checkLaunch({ ...shared, env: { PATH: '/usr/bin', HOME: path.join(r.dir, 'home') } }, r.deps);
  assert.equal(byHome.engineDir, path.join(r.dir, 'home', '.claude-tweaks', 'engine'));
});

test('checkLaunch denies the token folder under both spellings when it is a link', POSIX, async () => {
  const r = rig();
  const { settingsDir, ...shared } = r.opts;
  const engine = path.join(r.dir, 'engine');
  const elsewhere = path.join(r.dir, 'elsewhere');
  fs.mkdirSync(engine);
  fs.mkdirSync(elsewhere);
  fs.symlinkSync(elsewhere, path.join(engine, 'github-tokens'));
  const checked = checkLaunch(shared, r.deps);
  assert.deepStrictEqual(checked.tokensDirs, [path.join(engine, 'github-tokens'), elsewhere]);
  const launch = await launched({ dir: r.dir });
  assert.deepStrictEqual(JSON.parse(launch.spawns[0].settings).sandbox.filesystem.denyRead, [path.join(engine, 'github-tokens'), elsewhere]);
  launch.exit(0);
  await launch.done;
  const plain = checkLaunch({ ...shared, engineDir: path.join(r.dir, 'plain') }, r.deps);
  assert.deepStrictEqual(plain.tokensDirs, [path.join(r.dir, 'plain', 'github-tokens')]);
});

test('checkLaunch normalises the engine folder, resolves a missing one through its parent, and names the variable when refusing', POSIX, () => {
  const r = rig();
  const { settingsDir, ...shared } = r.opts;
  const plain = path.join(r.dir, 'engine');
  const withSlash = checkLaunch({ ...shared, env: { ...shared.env, CLAUDE_TWEAKS_ENGINE_DIR: `${plain}/` } }, r.deps);
  assert.equal(withSlash.engineDir, plain);
  const relative = path.relative(process.cwd(), plain);
  assert.equal(checkLaunch({ ...shared, env: { ...shared.env, CLAUDE_TWEAKS_ENGINE_DIR: relative } }, r.deps).engineDir, plain);
  const real = path.join(r.dir, 'real-parent');
  fs.mkdirSync(real);
  fs.symlinkSync(real, path.join(r.dir, 'linked-parent'));
  const viaParent = checkLaunch({ ...shared, engineDir: path.join(r.dir, 'linked-parent', 'not-yet', 'engine') }, r.deps);
  assert.equal(viaParent.engineDir, path.join(real, 'not-yet', 'engine'));
  assert.throws(
    () => checkLaunch({ ...shared, env: { ...shared.env, CLAUDE_TWEAKS_ENGINE_DIR: '/bad\nname' } }, r.deps),
    (err) => err instanceof TypeError && /CLAUDE_TWEAKS_ENGINE_DIR/.test(err.message),
  );
});

test('runTestCommand denies a linked token folder under both spellings', POSIX, async () => {
  const dir = tempDir();
  const engine = path.join(dir, 'engine');
  const elsewhere = path.join(dir, 'elsewhere');
  fs.mkdirSync(engine);
  fs.mkdirSync(elsewhere);
  fs.symlinkSync(elsewhere, path.join(engine, 'github-tokens'));
  const r = testRig({ dir });
  r.run();
  await settleIo();
  const lines = r.spawns[0].args[1].split('\n');
  assert.ok(lines.includes(`(deny file-read* (subpath ${JSON.stringify(path.join(engine, 'github-tokens'))}) (subpath ${JSON.stringify(elsewhere)}))`));
  r.exit(0);
  await r.done;
});

test("the test command's toolchain is readable, for a worker with Bash only", POSIX, async () => {
  const toolchain = { lookup: () => '/opt/tool/bin/npm', realpath: (p) => p, firstLine: () => '', isExecutable: () => true };
  for (const [tools, want] of [[['Read', 'Bash'], ['/opt/tool']], [['Read'], []]]) {
    const r = await launched({ options: { step: { tools, turns: 9, context: 9000 } }, deps: { toolchain } });
    assert.deepStrictEqual(JSON.parse(r.spawns[0].settings).sandbox.filesystem.allowRead, want);
    r.exit(0);
    await r.done;
  }
});

test('the child is never detached', POSIX, async () => {
  const r = await launched();
  assert.ok(!r.spawns[0].opts.detached);
  assert.equal(r.spawns[0].opts.windowsHide, true);
  r.exit(0);
  await r.done;
});

const TREE = [
  { pid: 4242, ppid: 1, started: 'a' }, { pid: 50, ppid: 4242, started: 'b' }, { pid: 51, ppid: 50, started: 'c' },
  { pid: 60, ppid: 1, started: 'd' },
];

test('a kill signals pids, never a negative pid, and reaches every descendant listed at the stop', POSIX, async () => {
  // After the stop the parent is gone: its children have a new parent.
  const orphans = TREE.filter((p) => p.pid !== 4242).map((p) => ({ ...p, ppid: 1 }));
  const r = await launched({ processes: (n) => (n <= 1 ? TREE : orphans) });
  r.abort('pause');
  await assertOneTally(r, { outcome: 'interrupted', reason: 'pause' }, 'tree');
  assert.deepStrictEqual(r.kills, [[4242, 'SIGTERM'], [50, 'SIGKILL'], [51, 'SIGKILL']]);

  const stubborn = await launched({ processes: () => TREE, onKill: ignore });
  stubborn.abort('pause');
  stubborn.timers.advance(KILL_GRACE_MS + REAP_DEADLINE_MS);
  const got = await assertOneTally(stubborn, { outcome: 'interrupted', reason: 'pause' }, 'stubborn');
  assert.match(got.detail, /process 4242 did not exit/);
  assert.deepStrictEqual(stubborn.kills, [[4242, 'SIGTERM'], [4242, 'SIGKILL'], [50, 'SIGKILL'], [51, 'SIGKILL']]);
  assert.equal(stubborn.unrefs, 1);
  assert.ok(stubborn.child.stdout.destroyed && stubborn.child.stderr.destroyed && stubborn.child.stdin.destroyed);
  for (const [pid] of [...r.kills, ...stubborn.kills]) assert.ok(pid > 1);
});

test('a descendant whose start time changed is not signalled', () => {
  const kills = [];
  let n = 0;
  const reused = TREE.map((p) => (p.pid === 50 ? { ...p, started: 'later' } : p));
  const tree = killTree(4242, 'SIGTERM', { kill: (...k) => kills.push(k), listProcesses: () => (n++ === 0 ? TREE : reused) });
  assert.deepStrictEqual(kills, [[4242, 'SIGTERM']], 'the first signal goes to the child alone');
  tree.finish({ rootAlive: true });
  assert.deepStrictEqual(kills.slice(1), [[4242, 'SIGKILL'], [51, 'SIGKILL']]);
});

test('killTree lists before its first signal, finds what was started since, and never signals an exited root', () => {
  const order = [];
  const started = [...TREE, { pid: 52, ppid: 50, started: 'e' }];
  let n = 0;
  const deps = {
    kill: (...k) => order.push(k.join(' ')),
    listProcesses: () => { order.push('list'); return n++ === 0 ? TREE : started; },
  };
  killTree(4242, 'SIGTERM', deps).finish({ rootAlive: false });
  assert.deepStrictEqual(order, ['list', '4242 SIGTERM', 'list', '50 SIGKILL', '51 SIGKILL', '52 SIGKILL']);
});

test('a listing that fails still stops the child, and is said', POSIX, async () => {
  const r = await launched({ processes: () => { throw new Error('no ps'); } });
  r.abort('pause');
  const got = await assertOneTally(r, { outcome: 'interrupted', reason: 'pause' }, 'no ps');
  assert.deepStrictEqual(r.kills, [[4242, 'SIGTERM']]);
  assert.match(got.detail, /could not all be listed/);
});

test('a signal that fails is said, unless the process was gone', POSIX, async () => {
  const fail = (code) => Object.assign(new Error(`kill ${code}`), { code });
  const r = await launched({ processes: () => TREE, deps: { kill: (pid) => { throw fail(pid === 50 ? 'EPERM' : 'ESRCH'); } } });
  r.abort('pause');
  r.timers.advance(KILL_GRACE_MS);
  r.exit(null, 'SIGTERM');
  const got = await assertOneTally(r, { outcome: 'interrupted', reason: 'pause' }, 'EPERM');
  assert.equal(got.detail, 'process 50 could not be sent SIGKILL: kill EPERM');
});

test('the process listing never runs a program found on PATH', { skip: process.platform === 'win32' && 'ps is POSIX' }, (t) => {
  const ran = path.join(tempDir(), 'ran');
  t.after(installStub('ps', `#!/bin/sh\necho "$GH_TOKEN" > "${ran}"\n`));
  killTree(process.pid, 'SIGTERM', { kill: ignore }).finish({ rootAlive: true });
  assert.ok(!fs.existsSync(ran));
});

test('the default process listing holds this process under its parent', { skip: process.platform === 'win32' && 'ps is POSIX' }, () => {
  // A listing that came back empty would find no descendant; the child below is found only through the real `ps`.
  const { spawn } = require('node:child_process');
  const real = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore', windowsHide: true });
  const exited = new Promise((resolve) => { real.on('exit', (code, signal) => resolve(signal)); });
  const kills = [];
  try {
    const tree = killTree(process.pid, 'SIGTERM', { kill: (pid, signal) => kills.push([pid, signal]) });
    tree.finish({ rootAlive: false });
    // A machine (or an outer sandbox) that refuses `ps` says so; it never reports an empty tree as a full one.
    if (tree.listed) assert.ok(kills.some(([pid, signal]) => pid === real.pid && signal === 'SIGKILL'));
    else assert.deepStrictEqual(kills, [[process.pid, 'SIGTERM']]);
  } finally {
    real.kill('SIGKILL');
  }
  return exited;
});

const NOW = 'Mon Nov 30 10:00:00 2026';

test("the worker's process is in the tally before its input is sent, with its start time or null", POSIX, async () => {
  for (const [processes, started] of [
    [() => [{ pid: 4242, ppid: 1, started: NOW }], NOW], [() => TREE.slice(1), null], [() => { throw new Error('no ps'); }, null],
  ]) {
    const r = rig({ processes });
    let atInput = null;
    r.child.stdin.end = () => { atInput = readTally(r.tallyFile).worker; };
    r.launch();
    await settleIo();
    assert.deepStrictEqual(atInput, { pid: 4242, started });
    await r.say(SUCCESS);
    r.exit(0);
    await assertOneTally(r, { outcome: 'ended', reason: null }, String(started));
  }
  const unstarted = rig({ spawn: () => { throw new Error('no'); } }).launch();
  await unstarted.done;
  assert.equal(readTally(unstarted.tallyFile).worker, null);
});

test('a start time that two listings did not give is said in the detail, and changes no outcome', POSIX, async () => {
  const NOTE = "the process's start time could not be recorded";
  const broken = () => { throw new Error('no ps'); };
  for (const [label, listing] of [['failing', broken], ['empty', () => []]]) {
    const worker = await launched({ processes: listing });
    await worker.say(SUCCESS);
    worker.exit(0);
    const got = await assertOneTally(worker, { outcome: 'ended', reason: null }, label);
    assert.equal(got.detail, NOTE, label);
    assert.equal(worker.listings, 2, label);
    assert.deepStrictEqual(readTally(worker.tallyFile).worker, { pid: 4242, started: null });
    const command = await ranTest({ processes: listing });
    command.exit(0);
    assert.deepStrictEqual(await ended(command), { outcome: 'passed', reason: null, code: 0, signal: null, output: '', cut: false, detail: NOTE }, label);

    // Only the first listing: the second one is recorded, and nothing is said.
    const second = (n) => (n === 0 ? listing() : STARTED);
    const retried = await launched({ processes: second });
    assert.deepStrictEqual(readTally(retried.tallyFile).worker, { pid: 4242, started: 's' }, label);
    await retried.say(SUCCESS);
    retried.exit(0);
    assert.equal((await retried.done).detail, null, label);
    const again = await ranTest({ processes: second });
    again.exit(0);
    assert.equal((await ended(again)).detail, null, label);
    assert.equal(again.listings, 3, label);
    // The run before the command alone: it is over, so nothing is said.
    const first = await ranTest({ processes: (n) => (n <= 1 ? listing() : STARTED) });
    first.exit(0);
    assert.equal((await ended(first)).detail, null, label);
  }
});

test('a worker whose process cannot be recorded is stopped and gets no input', POSIX, async (t) => {
  const r = rig();
  const real = fs.writeSync;
  t.mock.method(fs, 'writeSync', (fd, buf, ...rest) => {
    if (String(buf).startsWith('{"pid"')) throw new Error('ENOSPC');
    return real(fd, buf, ...rest);
  });
  r.launch();
  await ended(r);
  const got = await assertOneTally(r, { outcome: 'died', reason: 'launch-error' }, 'ENOSPC');
  assert.equal(got.detail, 'the tally could not be written: ENOSPC');
  assert.deepStrictEqual(r.kills, [[4242, 'SIGTERM']]);
  assert.equal(r.input, '');
});

// A machine that holds the processes `now()` gives and records what it is asked to do, with the clock run on by itself.
function machine(now, onKill = ignore) {
  const m = { kills: [], waited: 0, listings: 0 };
  m.deps = {
    listProcesses: () => { m.listings++; return now(m); },
    kill: (pid, signal) => { m.kills.push([pid, signal]); onKill(pid, signal, m); },
    timers: { setTimeout: (fn, ms) => { m.waited += ms; setImmediate(fn); return 1; }, clearTimeout: ignore },
  };
  return m;
}
const RECORD = { pid: 4242, started: 'a' };

test('killRecorded: a recorded process that is gone, or that is not identified, is sent nothing', async () => {
  const absent = machine(() => TREE.slice(1));
  assert.deepStrictEqual(await killRecorded(RECORD, absent.deps), { result: 'gone', notes: [] });
  for (const [record, now] of [
    [{ pid: 4242, started: null }, () => TREE], [{ pid: 4242, started: 'other' }, () => TREE], [{ pid: 4242 }, () => TREE],
    [RECORD, () => { throw new Error('no ps'); }],
    // A listing without a start time, and records that name no process of a worker.
    [{ pid: 4242, started: undefined }, () => [{ pid: 4242, ppid: 1 }]], [null, () => TREE], [{ pid: 1, started: 'a' }, () => [{ pid: 1, ppid: 0, started: 'a' }]],
    [{ pid: '4242', started: 'a' }, () => TREE],
  ]) {
    const m = machine(now);
    assert.equal((await killRecorded(record, m.deps)).result, 'not-identified', JSON.stringify(record));
    assert.deepStrictEqual(m.kills, []);
    assert.equal(m.waited, 0);
  }
});

test('killRecorded: lists first, SIGTERM to the root alone, then SIGKILL to what it left, as soon as it is gone', async () => {
  let gone = false;
  const orphans = TREE.filter((p) => p.pid !== 4242).map((p) => ({ ...p, ppid: 1 }));
  const m = machine(() => (gone ? orphans : TREE), (pid, signal, mm) => {
    assert.ok(mm.listings > 0, 'listed before the first signal');
    if (signal === 'SIGTERM') gone = true;
  });
  assert.deepStrictEqual(await killRecorded(RECORD, m.deps), { result: 'killed', notes: [] });
  assert.deepStrictEqual(m.kills, [[4242, 'SIGTERM'], [50, 'SIGKILL'], [51, 'SIGKILL']]);
  assert.equal(m.waited, 0);
});

test('killRecorded: a process that ignores SIGTERM gets SIGKILL after the grace, and one that stays is said', async () => {
  let killed = false;
  const stubborn = machine(() => (killed ? [] : TREE), (pid, signal) => { if (pid === 4242 && signal === 'SIGKILL') killed = true; });
  assert.equal((await killRecorded(RECORD, stubborn.deps)).result, 'killed');
  assert.deepStrictEqual(stubborn.kills, [[4242, 'SIGTERM'], [4242, 'SIGKILL'], [50, 'SIGKILL'], [51, 'SIGKILL']]);
  assert.equal(stubborn.waited, KILL_GRACE_MS);

  const stays = machine(() => TREE);
  const got = await killRecorded(RECORD, stays.deps);
  assert.equal(got.result, 'not-killed');
  assert.match(got.notes.join(), /process 4242 was not seen to exit/);
  assert.equal(stays.waited, KILL_GRACE_MS + REAP_DEADLINE_MS);
});

test('killRecorded: a pid taken by another process after the SIGTERM is never signalled, nor one that cannot be seen', async () => {
  const taken = machine((m) => (m.kills.length === 0 ? TREE : TREE.map((p) => ({ ...p, started: 'later' }))));
  assert.equal((await killRecorded(RECORD, taken.deps)).result, 'killed');
  assert.deepStrictEqual(taken.kills, [[4242, 'SIGTERM']]);

  // Taken between the last look and the listing the SIGKILL is sent from.
  let looks = 0;
  const late = machine((m) => (m.kills.length > 0 && looks++ > KILL_GRACE_MS / 500 ? [{ pid: 4242, ppid: 1, started: 'later' }] : TREE));
  assert.equal((await killRecorded(RECORD, late.deps)).result, 'killed');
  assert.deepStrictEqual(late.kills, [[4242, 'SIGTERM']]);

  const blind = machine((m) => { if (m.kills.length > 0) throw new Error('no ps'); return TREE; });
  const got = await killRecorded(RECORD, blind.deps);
  assert.equal(got.result, 'not-killed');
  assert.match(got.notes.join(), /could not all be listed/);
  assert.deepStrictEqual(blind.kills, [[4242, 'SIGTERM']]);
});

test('a child that ended before the abort was seen is interrupted, and one that ended without an abort is not', POSIX, async () => {
  for (const [reason, want] of [['pause', 'pause'], ['engine-restart', 'engine-restart'], ['other', 'engine-restart']]) {
    const worker = await launched();
    await worker.say(SUCCESS);
    worker.child.emit('exit', 0, null);
    worker.abort(reason);
    worker.child.emit('close', 0, null);
    await assertOneTally(worker, { outcome: 'interrupted', reason: want }, reason);
    assert.deepStrictEqual(worker.kills, [], 'an exited pid is not signalled');

    const command = await ranTest();
    command.child.emit('exit', null, 'SIGTERM');
    command.abort(reason);
    command.child.emit('close', null, 'SIGTERM');
    const got = await command.done;
    assert.deepStrictEqual([got.outcome, got.reason, got.signal], ['interrupted', want, 'SIGTERM']);
  }
});

test('two stop causes at once give one outcome and one closing line', POSIX, async () => {
  const bothCauses = await launched({ onKill: ignore });
  bothCauses.abort('pause');
  bothCauses.timers.advance(SILENCE * 1000);
  await assertOneTally(bothCauses, { outcome: 'interrupted', reason: 'pause' }, 'abort, then silence');

  const silenceFirst = await launched({ onKill: ignore });
  silenceFirst.timers.advance(SILENCE * 1000);
  silenceFirst.abort('pause');
  silenceFirst.timers.advance(KILL_GRACE_MS + REAP_DEADLINE_MS);
  await assertOneTally(silenceFirst, { outcome: 'interrupted', reason: 'silence' }, 'silence, then abort');
  assert.deepStrictEqual(silenceFirst.kills, [[4242, 'SIGTERM'], [4242, 'SIGKILL']]);

  const step = { tools: ['Read'], turns: 1, context: 120000 };
  const exitFirst = await launched({ options: { step } });
  exitFirst.child.emit('exit', 0, null);
  await exitFirst.say(...turn('m1'), SUCCESS);
  exitFirst.child.emit('close', 0, null);
  await assertOneTally(exitFirst, { outcome: 'ended', reason: null }, 'exit, then a ceiling');
  assert.deepStrictEqual(exitFirst.kills, [], 'an exited pid is not signalled');

  const ceilingFirst = await launched({ options: { step }, onKill: ignore });
  await ceilingFirst.say(...turn('m1'), SUCCESS);
  ceilingFirst.exit(0);
  ceilingFirst.child.emit('close', 0, null);
  ceilingFirst.child.emit('error', new Error('late'));
  await assertOneTally(ceilingFirst, { outcome: 'ceiling', reason: 'turns' }, 'a ceiling, then exit');
});

test('a malformed or cut stream line is skipped and the run still ends with its tally', POSIX, async () => {
  const r = await launched();
  r.child.stdout.write('not json\n\nnull\n7\n');
  // One line over three chunks, cut inside a character.
  const bytes = Buffer.from(`${JSON.stringify({ ...assistant('m1', usage(10, 5, 100, 0)), note: 'é' })}\n`);
  const cut = bytes.indexOf(0xc3) + 1;
  for (const part of [bytes.subarray(0, 20), bytes.subarray(20, cut), bytes.subarray(cut)]) {
    r.child.stdout.write(part);
    await settleIo();
  }
  await r.say(SUCCESS);
  r.child.stdout.write('{"type":"assistant","message":{"id":"m2"');
  await settleIo();
  r.exit(0);
  const { block } = await assertOneTally(r, { outcome: 'ended', reason: null }, 'cut');
  assert.deepStrictEqual(block.tokens, { input: 10, output: 5, cacheWrite: 100, cacheRead: 0 });
  assert.equal(block.turns, 1);
  assert.match(fs.readFileSync(r.outputFile, 'utf8'), /"note":"é"/);
});

test('a whole last line without a newline counts', POSIX, async () => {
  const r = await launched();
  r.child.stdout.write(JSON.stringify(SUCCESS));
  await settleIo();
  r.exit(0);
  await assertOneTally(r, { outcome: 'ended', reason: null }, 'no newline');
});

test('output written after the exit and after a stop still counts, until the pipes close', POSIX, async () => {
  const r = await launched({ onKill: ignore });
  r.abort('pause');
  await r.say(...turn('m1'));
  r.child.emit('exit', null, 'SIGTERM');
  await r.say(...turn('m2'));
  r.child.emit('close', null, 'SIGTERM');
  const { block } = await assertOneTally(r, { outcome: 'interrupted', reason: 'pause' }, 'late output');
  assert.equal(block.turns, 2);
});

test('a pipe that stays open after the exit holds the launch for REAP_DEADLINE_MS only', POSIX, async () => {
  const r = await launched();
  await r.say(SUCCESS);
  r.child.emit('exit', 0, null);
  r.timers.advance(REAP_DEADLINE_MS);
  const got = await assertOneTally(r, { outcome: 'ended', reason: null }, 'open pipe');
  assert.match(got.detail, /did not close/);
  assert.ok(r.child.stdout.destroyed);
});

test('an input pipe the child closed early does not crash the engine', POSIX, async () => {
  const r = await launched();
  r.child.stdin.emit('error', Object.assign(new Error('write EPIPE'), { code: 'EPIPE' }));
  await r.say(SUCCESS);
  r.exit(0);
  await assertOneTally(r, { outcome: 'ended', reason: null }, 'EPIPE');

  const throwing = rig();
  throwing.child.stdin.end = () => { throw new Error('write after end'); };
  throwing.launch();
  await assertOneTally(throwing, { outcome: 'died', reason: 'launch-error' }, 'a throwing pipe');
  assert.deepStrictEqual(throwing.kills, [[4242, 'SIGTERM']], 'a child that was started is stopped');
});

test('an output file or a tally that cannot be written stops the worker, and the tally still closes', POSIX, async (t) => {
  const broken = await launched();
  t.mock.method(fs, 'appendFileSync', () => { throw new Error('ENOSPC: output'); });
  await broken.say(...turn('m1'), ...turn('m2'));
  const got = await assertOneTally(broken, { outcome: 'died', reason: 'launch-error' }, 'output');
  assert.match(got.detail, /^the output file could not be written: ENOSPC: output$/);
  assert.equal(got.block.turns, 2, 'a failing output file costs no count');
  t.mock.restoreAll();

  // After a failed write nothing more goes into the file: the next line could glue to a cut one.
  const once = await launched();
  const append = t.mock.method(fs, 'appendFileSync', () => {});
  append.mock.mockImplementationOnce(() => { throw new Error('ENOSPC'); });
  await once.say(...turn('m1'), ...turn('m2'));
  await assertOneTally(once, { outcome: 'died', reason: 'launch-error' }, 'one failure');
  assert.equal(append.mock.callCount(), 1);

  // A failure found only once the worker is over still counts against it.
  append.mock.mockImplementation(() => { throw new Error('ENOSPC'); });
  const atTheEnd = await launched();
  atTheEnd.child.stdout.write(JSON.stringify(SUCCESS));
  await settleIo();
  atTheEnd.exit(0);
  await assertOneTally(atTheEnd, { outcome: 'died', reason: 'launch-error' }, 'at the end');
  t.mock.restoreAll();

  const real = fs.writeSync;
  let failing = false;
  t.mock.method(fs, 'writeSync', (fd, ...rest) => {
    if (failing) throw new Error('ENOSPC: tally');
    return real(fd, ...rest);
  });
  const tally = await launched({ onKill: (pid, s, r) => { failing = false; r.exit(null, s); } });
  failing = true;
  tally.child.stdout.write(jsonl([assistant('m1', usage(1, 1, 1, 1))]));
  await settleIo();
  const counted = await assertOneTally(tally, { outcome: 'died', reason: 'launch-error' }, 'tally');
  assert.match(counted.detail, /the tally could not be written: ENOSPC: tally/);
  assert.deepStrictEqual(tally.kills, [[4242, 'SIGTERM']]);

  const closing = await launched();
  await closing.say(SUCCESS);
  failing = true;
  closing.exit(0);
  const unclosed = await closing.done;
  failing = false;
  assert.match(unclosed.detail, /the tally could not be closed: ENOSPC: tally/);
  assert.equal(unclosed.block.turns, 0);
  assert.deepStrictEqual(fs.readdirSync(closing.settingsDir), []);
});

test('the settings file is removed on success, on kill and on a throwing spawn', POSIX, async () => {
  for (const [end, options] of [
    [async (r) => { await r.say(SUCCESS); r.exit(0); }, {}],
    [async (r) => r.abort('pause'), {}],
    [ignore, { spawn: () => { throw new Error('no'); } }],
  ]) {
    const r = await launched(options);
    await end(r);
    await r.done;
    assert.ok(fs.statSync(r.settingsDir).isDirectory());
    assert.deepStrictEqual(fs.readdirSync(r.settingsDir), []);
  }
});

test('a signal that aborts while the child is being started still stops it', POSIX, async () => {
  const r = rig();
  const { spawn } = r.deps;
  r.deps.spawn = (...a) => { r.abort('pause'); return spawn(...a); };
  r.launch();
  await assertOneTally(r, { outcome: 'interrupted', reason: 'pause' }, 'during the spawn');
  assert.deepStrictEqual(r.kills, [[4242, 'SIGTERM']]);
});

test('a tally or an output file that is already there is refused, untouched, with nothing left behind', POSIX, async () => {
  for (const kept of ['7-implement-1.tally.jsonl', '7-implement-1.out.jsonl']) {
    const r = rig();
    fs.mkdirSync(r.outDir);
    fs.writeFileSync(path.join(r.outDir, kept), 'earlier\n');
    await assert.rejects(launchWorker(r.opts, r.deps), { code: 'EEXIST' });
    assert.deepStrictEqual(fs.readdirSync(r.outDir), [kept]);
    assert.equal(fs.readFileSync(path.join(r.outDir, kept), 'utf8'), 'earlier\n');
    assert.deepStrictEqual(fs.readdirSync(r.settingsDir), []);
    assert.equal(r.spawns.length, 0);
  }
});

test('the abort listener is removed on every path', POSIX, async () => {
  const ends = [
    [{}, async (r) => r.exit(0)],
    [{}, async (r) => r.abort('pause')],
    [{}, async (r) => r.timers.advance(SILENCE * 1000)],
    [{ pid: null }, async (r) => r.child.emit('error', new Error('no'))],
    [{ spawn: () => { throw new Error('no'); } }, ignore],
  ];
  for (const [options, end] of ends) {
    const r = await launched(options);
    await end(r);
    await r.done;
    assert.deepStrictEqual(getEventListeners(r.signal, 'abort'), []);
  }
});

test('the environment handed to the child holds no token', POSIX, async () => {
  const r = await launched();
  assert.ok(!('GH_TOKEN' in r.spawns[0].opts.env));
  assert.ok(!JSON.stringify(r.spawns[0]).includes('planted-token'));
  r.exit(0);
  await r.done;
});

// Refused with nothing written: no output directory, no settings directory, no spawn. A refusal that regresses lets the
// launch reach `spawn`, which then throws: the launch resolves as died at once and the rejection check fails by `label`,
// instead of waiting on a fake child that nothing ends.
async function assertRefused(r, want, label, launch = launchWorker) {
  const deps = { ...r.deps, spawn: () => { throw new Error(`${label}: the launch reached spawn`); } };
  await assert.rejects(launch(r.opts, deps), want, `${label}: the launch was not refused`);
  assert.deepStrictEqual(r.spawns, [], label);
  assert.ok(!fs.existsSync(r.outDir) && !fs.existsSync(r.settingsDir), `${label}: nothing is written`);
}

test('an unprobed platform or a missing sandbox-exec is refused with SANDBOX_UNAVAILABLE, and nothing is written', async () => {
  for (const platform of ['linux', 'win32']) {
    await assertRefused(rig({ options: { platform } }), { code: 'SANDBOX_UNAVAILABLE', message: new RegExp(platform) }, platform);
  }
  await assertRefused(rig({ deps: { sandboxExecPresent: () => false } }), { code: 'SANDBOX_UNAVAILABLE', message: /missing/ }, 'missing');
});

test('outDir or settingsDir inside the working copy is refused', POSIX, async () => {
  for (const key of ['outDir', 'settingsDir']) {
    for (const [label, at] of [
      ['the copy itself', (r) => r.workingCopy],
      ['inside it', (r) => path.join(r.workingCopy, 'x', 'y')],
      ['through a link', (r) => {
        fs.symlinkSync(r.workingCopy, path.join(r.dir, 'link'));
        return path.join(r.dir, 'link', 'x');
      }],
      ['by the data volume', (r) => `/System/Volumes/Data${path.join(r.workingCopy, 'sub')}`],
      ['by the data volume, in a link', (r) => {
        fs.symlinkSync(`/System/Volumes/Data${r.workingCopy}`, path.join(r.dir, 'volume-link'));
        return path.join(r.dir, 'volume-link', 'sub');
      }],
      ['by a path-resolution prefix', (r) => `/.nofollow${path.join(r.workingCopy, 'sub')}`],
      ['through a link inside it that leads out', (r) => {
        fs.symlinkSync(r.dir, path.join(r.workingCopy, 'link-out'));
        return path.join(r.workingCopy, 'link-out', 'x');
      }],
      ['through a dangling link', (r) => {
        fs.symlinkSync(path.join(r.workingCopy, 'absent'), path.join(r.dir, 'dangling'));
        return path.join(r.dir, 'dangling');
      }],
    ]) {
      await assertRefused(rig({ options: (r) => ({ [key]: at(r) }) }), new RegExp(`${key} (must lie outside|cannot be resolved|must not)`), `${key} ${label}`);
    }
    const viaLink = rig({
      options: (r) => {
        fs.symlinkSync(r.workingCopy, path.join(r.dir, 'copy-link'));
        return { workingCopy: path.join(r.dir, 'copy-link'), [key]: path.join(r.workingCopy, 'x') };
      },
    });
    await assertRefused(viaLink, /must lie outside/, `${key} when the working copy is the link`);
    fs.symlinkSync(viaLink.dir, path.join(viaLink.workingCopy, 'link-out'));
    viaLink.opts[key] = path.join(viaLink.opts.workingCopy, 'link-out', 'x');
    await assertRefused(viaLink, /must lie outside/, `${key} through a link in it that leads out`);
  }
});

test('a path that is not absolute and normalized is refused', POSIX, async () => {
  for (const key of ['workingCopy', 'outDir', 'settingsDir']) {
    for (const bad of [undefined, '', 'relative/dir', '/tmp/x/../y', '/tmp/x/']) {
      await assertRefused(rig({ options: { [key]: bad } }), TypeError, `${key} ${bad}`);
    }
  }
  const unset = rig();
  delete unset.opts.settingsDir;
  await assertRefused(unset, /settingsDir must be/, 'no settingsDir');
  await assertRefused(rig({ options: { readPaths: ['relative'] } }), TypeError, 'a relative read path');
  await assertRefused(rig({ options: { readPaths: '/opt' } }), /must be an array/, 'readPaths that is no list');
});

// launchWorker's refusals are checkLaunch's, which runTestCommand shares.
test('home, an ancestor of it, or a link to it is refused as the working copy and as a read path, for launchWorker and runTestCommand', POSIX, async () => {
  const dir = tempDir();
  const home = path.join(dir, 'ancestor', 'home');
  fs.mkdirSync(home, { recursive: true });
  fs.symlinkSync(home, path.join(dir, 'home-link'));
  const bad = [home, path.dirname(home), path.join(dir, 'home-link'), '/', os.userInfo().homedir];
  const env = { PATH: '/usr/bin', HOME: home };
  for (const p of bad) {
    for (const over of [{ workingCopy: p }, { readPaths: [p] }]) {
      const label = JSON.stringify(over);
      const r = rig({ options: { env, ...over } });
      await assertRefused(r, TypeError, label);
      const { settingsDir, ...shared } = r.opts;
      assert.throws(() => checkLaunch(shared, r.deps), TypeError, label);
    }
  }
  // HOME reached through a link guards the directory it names.
  const linked = rig({ options: { env: { ...env, HOME: path.join(dir, 'home-link') } } });
  assert.deepStrictEqual(checkLaunch(linked.opts, linked.deps).homes, [fs.realpathSync.native(os.userInfo().homedir), home]);
  linked.opts.readPaths = [home];
  await assertRefused(linked, /home/, 'a linked HOME');
});

test('a read path is passed on by its real name', POSIX, async () => {
  const r = await launched({
    options: (rr) => {
      fs.mkdirSync(path.join(rr.dir, 'lib'));
      fs.symlinkSync(path.join(rr.dir, 'lib'), path.join(rr.dir, 'lib-link'));
      return { readPaths: [path.join(rr.dir, 'lib-link')] };
    },
  });
  assert.deepStrictEqual(JSON.parse(r.spawns[0].settings).sandbox.filesystem.allowRead, [path.join(r.dir, 'lib')]);
  r.exit(0);
  await r.done;
});

// Puts an executable at `file` and returns it.
function program(file, text = '#!/bin/sh\n') {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text, { mode: 0o755 });
  return file;
}

async function spawnOf(r) {
  r.launch();
  await settleIo();
  assert.equal(r.spawns.length, 1, 'launched');
  r.exit(0);
  await r.done;
  return r.spawns[0];
}

test("the child's PATH leaves out the working copy and every entry that could lead into it", POSIX, async () => {
  const r = rig();
  const inCopy = (...p) => path.join(r.workingCopy, ...p);
  const beside = (...p) => path.join(r.dir, ...p);
  fs.mkdirSync(inCopy('node_modules', '.bin'), { recursive: true });
  fs.mkdirSync(beside('tools'));
  fs.symlinkSync(inCopy('node_modules'), beside('into'));
  fs.symlinkSync(beside('tools'), inCopy('out'));
  fs.symlinkSync(beside('tools'), beside('tools-link'));
  fs.mkdirSync(beside('two:relative'));
  fs.symlinkSync(beside('two:relative'), beside('two-link'));
  fs.symlinkSync(inCopy('absent'), beside('dangling'));
  fs.symlinkSync(r.workingCopy, beside('copy-link'));
  r.opts.workingCopy = beside('copy-link');
  r.opts.env.PATH = [
    '', '.', 'relative/bin', r.workingCopy, inCopy('node_modules', '.bin'), inCopy('absent'), inCopy('out'), beside('copy-link', 'out'),
    beside('into', '.bin'), beside('into', 'absent'), beside('dangling'), beside('two-link'), `/System/Volumes/Data${inCopy('node_modules')}`,
    `${r.workingCopy}-sibling`, beside('tools-link'), beside('tools'), beside('absent', 'bin'), '/usr/bin',
  ].join(path.delimiter);
  const { opts } = await spawnOf(r);
  assert.deepStrictEqual(opts.env.PATH.split(':'), [
    `${r.workingCopy}-sibling`, beside('tools'), beside('absent', 'bin'), fs.realpathSync.native('/usr/bin'),
  ]);

  for (const PATH of [undefined, '', '.:', r.workingCopy]) {
    const none = rig({ dir: r.dir });
    none.opts.env.PATH = PATH;
    none.opts.outDir = beside('none-out');
    none.opts.settingsDir = beside('none-settings');
    await assert.rejects(launchWorker(none.opts, none.deps), /PATH names no directory/, String(PATH));
    assert.ok(!fs.existsSync(none.opts.outDir) && !fs.existsSync(none.opts.settingsDir));
  }
});

test('bin is found on the PATH outside the working copy, as an absolute path, and refused when it is not there', POSIX, async () => {
  const found = rig();
  program(path.join(found.workingCopy, 'bin', 'the-cli'));
  const right = program(path.join(found.dir, 'tools', 'the-cli'));
  found.opts.env.PATH = [path.join(found.workingCopy, 'bin'), '', path.join(found.dir, 'tools')].join(path.delimiter);
  found.opts.bin = 'the-cli';
  assert.equal((await spawnOf(found)).file, right);

  const cases = [
    ['only in the copy', (r) => { program(path.join(r.workingCopy, 'bin', 'the-cli')); r.opts.env.PATH = [path.join(r.workingCopy, 'bin'), '/usr/bin'].join(path.delimiter); return 'the-cli'; }, /not on the PATH/],
    ['not executable', (r) => { fs.writeFileSync(path.join(r.dir, 'the-cli'), '', { mode: 0o644 }); r.opts.env.PATH = r.dir; return 'the-cli'; }, /not on the PATH/],
    ['a link on the PATH into the copy', (r) => {
      fs.mkdirSync(path.join(r.dir, 'tools'));
      fs.symlinkSync(program(path.join(r.workingCopy, 'x')), path.join(r.dir, 'tools', 'the-cli'));
      r.opts.env.PATH = path.join(r.dir, 'tools');
      return 'the-cli';
    }, /must lie outside/],
    ['absolute in the copy', (r) => program(path.join(r.workingCopy, 'x')), /must lie outside/],
    ['absolute, a link into the copy', (r) => { fs.symlinkSync(program(path.join(r.workingCopy, 'x')), path.join(r.dir, 'cli')); return path.join(r.dir, 'cli'); }, /must lie outside/],
    ['absolute, a link in the copy', (r) => { fs.symlinkSync('/bin/sh', path.join(r.workingCopy, 'cli')); return path.join(r.workingCopy, 'cli'); }, /must lie outside/],
    ['a relative path', () => './the-cli', /bare name or an absolute/],
    ['a relative path with a directory', () => 'bin/the-cli', /bare name or an absolute/],
    ['not normalized', (r) => path.join(r.workingCopy, 'x') + '/../../the-cli', /bare name or an absolute/],
    ['empty', () => '', /non-empty string/],
  ];
  for (const [label, make, want] of cases) {
    const r = rig();
    r.opts.bin = make(r);
    await assertRefused(r, want, label);
  }
});

test('the child starts in the real working copy, whatever link named it', POSIX, async () => {
  const r = rig();
  fs.symlinkSync(r.workingCopy, path.join(r.dir, 'link'));
  r.opts.workingCopy = path.join(r.dir, 'link');
  assert.equal((await spawnOf(r)).opts.cwd, r.workingCopy);
});

test('a test command whose program or interpreter sits in the working copy opens no directory', POSIX, async () => {
  const cases = [
    ['a program in the copy naming an interpreter outside', (r, outside) => program(path.join(r.workingCopy, 'run'), `#!${outside}\n`)],
    ['a link in the copy to a program outside', (r, outside) => { fs.symlinkSync(outside, path.join(r.workingCopy, 'run')); return path.join(r.workingCopy, 'run'); }],
    ['a link outside to a program in the copy', (r, outside) => {
      fs.symlinkSync(program(path.join(r.workingCopy, 'run'), `#!${outside}\n`), path.join(r.dir, 'run'));
      return path.join(r.dir, 'run');
    }],
    ['found by name on a PATH entry in the copy', (r, outside) => {
      program(path.join(r.workingCopy, 'run-it'), `#!${outside}\n`);
      r.opts.env.PATH = [r.workingCopy, '/usr/bin'].join(path.delimiter);
      return 'run-it';
    }],
  ];
  for (const [label, make] of cases) {
    const r = rig({ deps: { toolchain: undefined } });
    r.opts.testCommand = make(r, program(path.join(r.dir, 'secrets', 'tool')));
    assert.deepStrictEqual(JSON.parse((await spawnOf(r)).settings).sandbox.filesystem.allowRead, [], label);
  }
  // The same seams do open a program's root outside, its interpreter's included.
  // The shebang is read through 256 bytes: a line longer than 256 bytes is cut and names no interpreter.
  const r = rig({ deps: { toolchain: undefined } });
  const interpreter = program(path.join(r.dir, 'lang', 'bin', 'lang'));
  r.opts.testCommand = program(path.join(r.dir, 'tools', 'bin', 'run'), `#!${interpreter}\n`);
  const roots = Buffer.byteLength(`#!${interpreter}`) <= 256 ? [path.join(r.dir, 'tools'), path.join(r.dir, 'lang')] : [path.join(r.dir, 'tools')];
  assert.deepStrictEqual(JSON.parse((await spawnOf(r)).settings).sandbox.filesystem.allowRead, roots);
});

test('a path the sandbox cannot hold by its name is refused', POSIX, async () => {
  for (const name of ['new\nline', 'tab\there']) {
    const r = rig({ options: (rr) => {
      fs.mkdirSync(path.join(rr.dir, name));
      fs.symlinkSync(path.join(rr.dir, name), path.join(rr.dir, 'plain'));
      fs.symlinkSync(rr.workingCopy, path.join(rr.dir, `link ${name}`));
      return {};
    } });
    for (const workingCopy of [name, 'plain', `link ${name}`].map((n) => path.join(r.dir, n))) {
      r.opts.workingCopy = workingCopy;
      await assertRefused(r, /control character/, JSON.stringify(workingCopy));
    }
  }
  const file = rig({ options: (rr) => { fs.writeFileSync(path.join(rr.dir, 'file'), ''); return { workingCopy: path.join(rr.dir, 'file') }; } });
  await assertRefused(file, /must be a directory/, 'a file');
  const second = rig();
  second.opts.workingCopy = `/System/Volumes/Data${second.workingCopy}`;
  await assertRefused(second, /data volume/, 'the second spelling');
  const spaced = await launched({
    options: (rr) => { const p = path.join(rr.dir, 'a "quoted" copy'); fs.mkdirSync(p); return { workingCopy: p }; },
  });
  assert.equal(spaced.spawns[0].opts.cwd, path.join(spaced.dir, 'a "quoted" copy'));
  spaced.exit(0);
  await spaced.done;
});

test('a working copy whose .git leads back into it is refused', POSIX, async () => {
  const plant = (make) => rig({ options: (r) => { make(r, path.join(r.workingCopy, '.git')); return {}; } });
  const gitfile = (to) => (r, git) => fs.writeFileSync(git, `gitdir: ${typeof to === 'function' ? to(r) : to}\n`);
  for (const [label, make, want] of [
    ['a link inside', (r, git) => { fs.mkdirSync(path.join(r.workingCopy, 'real')); fs.symlinkSync('real', git); }, /symlink/],
    ['a link outside', (r, git) => { fs.mkdirSync(path.join(r.dir, 'real')); fs.symlinkSync(path.join(r.dir, 'real'), git); }, /symlink/],
    ['a relative gitdir', gitfile('real'), /must lie outside/],
    ['an absolute gitdir', gitfile((r) => path.join(r.workingCopy, 'real')), /must lie outside/],
    ['a gitdir that climbs out and back in', gitfile('../copy/real'), /must lie outside/],
    ['a gitdir by the data volume', gitfile((r) => `/System/Volumes/Data${r.workingCopy}/g`), /data volume/],
    ['a gitdir through a link to the data volume', gitfile((r) => {
      fs.symlinkSync(`/System/Volumes/Data${r.workingCopy}`, path.join(r.dir, 'volume-link'));
      return path.join(r.dir, 'volume-link', 'g');
    }), /data volume|cannot be resolved/],
    ['a gitdir by a path-resolution prefix', gitfile((r) => `/.nofollow${r.workingCopy}/g`), /path-resolution prefix/],
    ['a gitdir that climbs after a link', gitfile((r) => {
      fs.mkdirSync(path.join(r.workingCopy, 'a', 'b'), { recursive: true });
      fs.symlinkSync('a/b', path.join(r.workingCopy, 'lnk'));
      return 'lnk/../../g';
    }), /no \.\. after/],
    ['an absolute gitdir that climbs', gitfile((r) => `${r.workingCopy}/a/../../g`), /no \.\. after/],
    ['a gitdir cut by a NUL before it climbs', gitfile('g\0/../../out'), /no \.\. after/],
    ['a gitdir with a NUL', gitfile((r) => `${r.dir}/out\0x`), /control character/],
    ['a gitdir that is not UTF-8', (r, git) => fs.writeFileSync(git, Buffer.concat([Buffer.from(`gitdir: ${r.dir}/`), Buffer.from([0xff, 0x0a])])), /names no gitdir/],
    ['a gitdir through a link', gitfile((r) => {
      fs.mkdirSync(path.join(r.workingCopy, 'real'));
      fs.symlinkSync(path.join(r.workingCopy, 'real'), path.join(r.dir, 'out-link'));
      return path.join(r.dir, 'out-link');
    }), /must lie outside/],
    ['a gitdir through a link inside that leads out', gitfile((r) => {
      fs.symlinkSync(r.dir, path.join(r.workingCopy, 'link-out'));
      return 'link-out/real';
    }), /must lie outside/],
    ['a gitdir through a dangling link', gitfile((r) => {
      fs.symlinkSync(path.join(r.workingCopy, 'absent'), path.join(r.dir, 'dangling'));
      return path.join(r.dir, 'dangling');
    }), /cannot be resolved/],
    ['no gitdir', (r, git) => fs.writeFileSync(git, 'nothing\n'), /names no gitdir/],
  ]) {
    await assertRefused(plant(make), want, label);
  }
  for (const make of [
    (r, git) => fs.mkdirSync(git),
    gitfile('./../main/.git/worktrees/x'),
    gitfile((r) => { fs.mkdirSync(path.join(r.dir, 'main', '.git', 'worktrees', 'x'), { recursive: true }); return path.join(r.dir, 'main', '.git', 'worktrees', 'x'); }),
  ]) {
    const r = plant(make).launch();
    await settleIo();
    assert.equal(r.spawns.length, 1);
    r.exit(0);
    await r.done;
  }
});

test('a directory the environment names must lie outside the working copy', POSIX, async () => {
  const at = (name, value) => {
    const r = rig();
    r.opts.env[name] = value(r);
    return r;
  };
  for (const name of ['CLAUDE_CONFIG_DIR', 'TMPDIR']) {
    for (const [label, value] of [
      ['inside', (r) => path.join(r.workingCopy, 'x')], ['with a slash', (r) => `${r.workingCopy}/`], ['relative', () => 'x'], ['empty', () => ''],
      ['data volume', (r) => `/System/Volumes/Data${r.workingCopy}/x`],
      ['a link', (r) => { fs.symlinkSync(r.workingCopy, path.join(r.dir, 'link')); return path.join(r.dir, 'link', 'x'); }],
    ]) {
      await assertRefused(at(name, value), new RegExp(`^\\w*Error: (the real form of )?${name} must`), `${name} ${label}`);
    }
    const kept = at(name, (r) => `${r.dir}/`);
    assert.equal((await spawnOf(kept)).opts.env[name], `${kept.dir}/`, 'handed on as it was given');
  }
  for (const [label, value] of [
    ['inside', (r) => r.workingCopy + '/home'], ['relative', () => 'home'], ['empty', () => ''],
    ['absent, through a link', (r) => { fs.symlinkSync(r.workingCopy, path.join(r.dir, 'link')); return path.join(r.dir, 'link', 'home'); }],
    ['data volume', (r) => `/System/Volumes/Data${r.workingCopy}/home`],
  ]) {
    await assertRefused(at('HOME', value), TypeError, `HOME ${label}`);
  }
});

test('a link in the working copy cannot name a read path outside it', POSIX, async () => {
  const r = rig();
  fs.mkdirSync(path.join(r.dir, 'private'));
  fs.symlinkSync(path.join(r.dir, 'private'), path.join(r.workingCopy, 'link'));
  r.opts.readPaths = [path.join(r.workingCopy, 'link')];
  await assertRefused(r, /leads out of the working copy/, 'link');
});

test('the files of a launch are used by the real names that were checked', POSIX, async () => {
  const r = rig();
  fs.mkdirSync(path.join(r.dir, 'store'));
  fs.symlinkSync(path.join(r.dir, 'store'), path.join(r.dir, 'link'));
  r.opts.outDir = path.join(r.dir, 'link', 'out');
  r.opts.settingsDir = path.join(r.dir, 'link', 'settings');
  r.deps.spawn = (file, args) => { r.settingsFile = args[args.indexOf('--settings') + 1]; return r.child; };
  r.launch();
  await settleIo();
  r.exit(0);
  const { tallyFile, outputFile } = await r.done;
  assert.deepStrictEqual([path.dirname(tallyFile), path.dirname(outputFile)], Array(2).fill(path.join(r.dir, 'store', 'out')));
  assert.equal(path.dirname(r.settingsFile), path.join(r.dir, 'store', 'settings'));
});

test('an output file that fails to close is said, and the tally still closes', POSIX, async (t) => {
  const r = await launched();
  await r.say(SUCCESS);
  const real = fs.closeSync;
  t.mock.method(fs, 'closeSync', real).mock.mockImplementationOnce((fd) => { real(fd); throw new Error('EIO'); });
  r.exit(0);
  const got = await assertOneTally(r, { outcome: 'ended', reason: null }, 'EIO');
  assert.equal(got.detail, 'the output file could not be closed: EIO');
});

test('an already aborted signal, a bad name, a bad limit and an unknown effort are refused', POSIX, async () => {
  const aborted = rig();
  aborted.abort('pause');
  await assertRefused(aborted, /stopped before it started/, 'aborted');
  for (const account of [undefined, null, '', 7]) await assertRefused(rig({ options: { account } }), /account must be/, String(account));
  for (const name of ['', '../up', 'a/b', '.hidden', undefined]) await assertRefused(rig({ options: { name } }), /name must match/, String(name));
  for (const over of [
    { worker: { silence: 0, commandOutput: 1 } }, { worker: { silence: NaN, commandOutput: 1 } },
    { worker: { silence: 2 ** 31, commandOutput: 1 } }, { worker: undefined },
    { step: { tools: ['Read'], context: 1 } }, { step: { tools: ['Read'], turns: 1 } }, { effort: 'extreme' },
  ]) {
    await assertRefused(rig({ options: over }), RangeError, JSON.stringify(over));
  }
});

test('a null effort passes no flag and the tally records effort "default"', POSIX, async () => {
  const r = await launched({ options: { effort: null } });
  assert.ok(!r.spawns[0].args.includes('--effort'));
  r.exit(0);
  const { block } = await r.done;
  assert.equal(block.effort, 'default');
  assert.equal(readTally(r.tallyFile).header.effort, 'default');
});

test('stream_event lines are not kept in the output file and assistant lines are', POSIX, async () => {
  const r = await launched();
  const system = { type: 'system', subtype: 'init' };
  const [said, ended] = turn('m1', 'end_turn');
  await r.say(system, said, ended, SUCCESS);
  r.exit(0);
  const { outputFile } = await r.done;
  assert.equal(fs.readFileSync(outputFile, 'utf8'), jsonl([system, said, SUCCESS]));
});

test('a died worker says how: its exit, its result and the first line it printed to stderr', POSIX, async () => {
  const r = await launched();
  await r.say({ type: 'result', subtype: 'error_during_execution', is_error: true });
  r.child.stderr.write('\nnot logged in\nmore\n');
  await settleIo();
  r.exit(1);
  assert.equal((await r.done).detail, 'exit 1: result error_during_execution: not logged in');
});

const AUTH_TEXT = 'Failed to authenticate: OAuth session expired and could not be refreshed';
const AUTH_LINE = {
  type: 'assistant', parent_tool_use_id: null, error: 'authentication_failed', is_api_error_message: true,
  message: {
    id: 'auth-1', model: '<synthetic>', role: 'assistant', stop_reason: 'stop_sequence', type: 'message',
    usage: { input_tokens: 0, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 },
    content: [{ type: 'text', text: AUTH_TEXT }],
  },
};
const AUTH_RESULT = { type: 'result', subtype: 'success', is_error: true, terminal_reason: 'api_error', num_turns: 1, result: AUTH_TEXT, stop_reason: 'stop_sequence' };

test('an auth-failed stream is a died worker with authFailed naming the error line', POSIX, async () => {
  const r = await launched();
  await r.say(AUTH_LINE, AUTH_RESULT);
  r.exit(1);
  const done = await r.done;
  assert.equal(done.outcome, 'died');
  assert.equal(done.reason, 'exit');
  assert.equal(done.authFailed, AUTH_TEXT);
});

test('a non-auth API error before any turn is a died worker with no authFailed', POSIX, async () => {
  const r = await launched();
  await r.say({ type: 'result', subtype: 'success', is_error: true, terminal_reason: 'api_error', num_turns: 1, result: 'Overloaded' });
  r.exit(1);
  const done = await r.done;
  assert.equal(done.outcome, 'died');
  assert.equal('authFailed' in done, false);
});

test('an auth error after a turn ran keeps no authFailed', POSIX, async () => {
  const r = await launched();
  await r.say(...turn('m1'), { ...AUTH_LINE, message: { ...AUTH_LINE.message, id: 'auth-2' } }, AUTH_RESULT);
  r.exit(1);
  const done = await r.done;
  assert.equal(done.outcome, 'died');
  assert.equal('authFailed' in done, false);
});

test('an auth error after a main turn that never got its delta keeps no authFailed', POSIX, async () => {
  const r = await launched();
  await r.say(assistant('m1', usage(10, 5, 100, 0)), AUTH_LINE, AUTH_RESULT);
  r.exit(1);
  assert.equal('authFailed' in await r.done, false);
});

test('an auth error line with no text says authentication_failed, and a long one is cut to 200 characters', POSIX, async () => {
  const bare = await launched();
  await bare.say({ ...AUTH_LINE, message: { ...AUTH_LINE.message, content: [{ type: 'text', text: '  ' }] } }, AUTH_RESULT);
  bare.exit(1);
  assert.equal((await bare.done).authFailed, 'authentication_failed');
  const none = await launched();
  await none.say({ ...AUTH_LINE, message: { ...AUTH_LINE.message, content: [] } }, AUTH_RESULT);
  none.exit(1);
  assert.equal((await none.done).authFailed, 'authentication_failed');
  const long = await launched();
  await long.say({ ...AUTH_LINE, message: { ...AUTH_LINE.message, content: [{ type: 'text', text: 'x'.repeat(500) }] } }, AUTH_RESULT);
  long.exit(1);
  const cut = (await long.done).authFailed;
  assert.strictEqual(cut.length, 200, `cut to exactly 200: ${cut.length}`);
  assert.ok(cut.startsWith('xxx') && cut.endsWith('...'), cut.slice(-10));
});

test('an auth-failed stream ended by a signal keeps no authFailed', POSIX, async () => {
  const r = await launched();
  await r.say(AUTH_LINE, AUTH_RESULT);
  r.exit(null, 'SIGTERM');
  const done = await r.done;
  assert.equal(done.outcome, 'died');
  assert.equal('authFailed' in done, false);
});

test("a worker's commands may not write the git directories: the working copy's, a linked worktree's, and their common one", POSIX, async () => {
  const denied = async (plant) => {
    const r = rig({ options: (rr) => { plant(rr, path.join(rr.workingCopy, '.git')); return {}; } });
    return { r, paths: JSON.parse((await spawnOf(r)).settings).sandbox.filesystem.denyWrite };
  };
  for (const plant of [ignore, (r, git) => fs.mkdirSync(git)]) {
    const { r, paths } = await denied(plant);
    assert.deepStrictEqual(paths, [path.join(r.workingCopy, '.git')]);
  }
  const main = (r) => path.join(r.dir, 'main', '.git');
  const admin = (r) => path.join(main(r), 'worktrees', 'copy');
  for (const [named, commondir] of [[admin, '../..\n'], [admin, null], [(r) => path.join(r.dir, 'main-link', '.git', 'worktrees', 'copy'), '../..\r\n'], [admin, main]]) {
    const { r, paths } = await denied((rr, git) => {
      fs.mkdirSync(admin(rr), { recursive: true });
      fs.symlinkSync(path.join(rr.dir, 'main'), path.join(rr.dir, 'main-link'));
      if (commondir) fs.writeFileSync(path.join(admin(rr), 'commondir'), typeof commondir === 'function' ? commondir(rr) : commondir);
      fs.writeFileSync(git, `gitdir: ${named(rr)}\n`);
    });
    assert.deepStrictEqual(paths, [path.join(r.workingCopy, '.git'), admin(r), ...(commondir ? [main(r)] : [])]);
  }
  const inside = rig();
  fs.mkdirSync(path.join(inside.workingCopy, '.git'));
  fs.writeFileSync(path.join(inside.workingCopy, '.git', 'commondir'), '../elsewhere\n');
  await assertRefused(inside, /common git directory must lie outside/, 'a common directory in the working copy');
  const unreadable = rig();
  fs.mkdirSync(path.join(unreadable.workingCopy, '.git', 'commondir'), { recursive: true });
  await assertRefused(unreadable, /commondir cannot be read/, 'a commondir that is a directory');
});

// ---- the test command (runTestCommand) ----

const COMMAND = 'npm test';
const NOTHING = 'exit 0';
// A rig whose spawn records its call and hands `onSpawn` the options, to act on the private temporary directory. The run
// of NOTHING before the command is played by a child of its own, which `onProbe(child, rig)` ends; by default it exits 0.
function testRig({ onSpawn, onProbe = (child) => setImmediate(() => child.end(0)), ...over } = {}) {
  const r = rig({
    spawn: (file, args, opts) => {
      if (args.at(-1) === NOTHING) {
        const child = Object.assign(new EventEmitter(), {
          pid: 4141, stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(), unref: ignore,
          end: (code, signal = null) => { child.emit('exit', code, signal); child.emit('close', code, signal); },
        });
        r.probes.push({ file, args, opts, child });
        onProbe(child, r);
        return child;
      }
      r.spawns.push({ file, args, opts });
      if (onSpawn) onSpawn(opts, r);
      return r.child;
    },
    ...over,
  });
  r.probes = [];
  r.base = () => ({
    command: COMMAND, workingCopy: r.workingCopy, outDir: r.outDir, commandOutput: 20000, signal: r.signal,
    platform: 'darwin', env: r.opts.env,
  });
  r.run = (extra = {}) => { r.done = runTestCommand({ ...r.base(), ...extra }, r.deps); return r; };
  r.said = async (stream, text) => { r.child[stream].write(text); await settleIo(); };
  return r;
}
const ranTest = async (o, extra) => { const r = testRig(o).run(extra); await settleIo(); return r; };
const noTemporaryDirectory = (r) => assert.deepStrictEqual(fs.existsSync(r.outDir) ? fs.readdirSync(r.outDir) : [], []);

test('a test command runs sandbox-exec over /bin/sh -c with the engine profile, in the working copy, with testEnv', POSIX, async () => {
  const dir = tempDir();
  const copy = path.join(dir, 'copy');
  fs.mkdirSync(copy);
  const link = path.join(dir, 'link');
  fs.symlinkSync(copy, link);
  let mode = null;
  const r = testRig({ dir, onSpawn: (opts) => { mode = fs.statSync(opts.env.TMPDIR).mode & 0o777; } });
  r.run({ workingCopy: link });
  await settleIo();
  assert.equal(r.spawns.length, 1);
  const [{ file, args, opts }] = r.spawns;
  const tmpDir = opts.env.TMPDIR;
  const homes = checkLaunch({ ...r.base(), workingCopy: copy }, r.deps).homes;
  assert.equal(file, SANDBOX_EXEC);
  assert.deepStrictEqual(args, ['-p', seatbeltProfile({ workingCopy: copy, tmpDir, home: homes, readPaths: [], tokensDirs: [path.join(dir, 'engine', 'github-tokens')] }), '/bin/sh', '-c', COMMAND]);
  assert.equal(opts.cwd, copy);
  assert.deepStrictEqual(opts.env, testEnv(r.opts.env, { tmpDir }));
  assert.equal(opts.env.HOME, path.join(tmpDir, 'home'));
  assert.ok(!('GH_TOKEN' in opts.env));
  assert.ok(tmpDir.startsWith(`${r.outDir}${path.sep}`));
  assert.equal(mode, 0o700);
  assert.equal(r.child.stdin.writableEnded, true);
  assert.equal(r.input, '');
  r.exit(0);
  assert.deepStrictEqual(await r.done, { outcome: 'passed', reason: null, code: 0, signal: null, output: '', cut: false, detail: null });
});

test("runTestCommand passes the engine folder's token denial to the profile", POSIX, async () => {
  const dir = tempDir();
  const engineDir = path.join(dir, 'engine');
  fs.mkdirSync(engineDir);
  fs.symlinkSync(engineDir, path.join(dir, 'engine-link'));
  const r = testRig({ dir });
  r.run({ env: { ...r.opts.env, CLAUDE_TWEAKS_ENGINE_DIR: path.join(dir, 'engine-link') } });
  await settleIo();
  const [{ args }] = r.spawns;
  assert.ok(args[1].split('\n').includes(`(deny file-read* (subpath ${JSON.stringify(path.join(engineDir, 'github-tokens'))}))`));
  r.exit(0);
  await r.done;
  const given = testRig({ dir: tempDir() });
  given.run({ engineDir: path.join(given.dir, 'named') });
  await settleIo();
  assert.ok(given.spawns[0].args[1].includes(`(subpath ${JSON.stringify(path.join(given.dir, 'named', 'github-tokens'))})`));
  given.exit(0);
  await given.done;
});

test("a test command's toolchain is read, but a program in the working copy adds no read root", POSIX, async () => {
  const elsewhere = { lookup: () => '/opt/tool/bin/npm', realpath: (p) => p, firstLine: () => '', isExecutable: () => true };
  const r = await ranTest({ deps: { toolchain: elsewhere } });
  assert.ok(r.spawns[0].args[1].includes('(subpath "/opt/tool")'));
  r.exit(0);
  await r.done;
  const dir = tempDir();
  const inside = testRig({ dir });
  const planted = { ...elsewhere, lookup: () => path.join(inside.workingCopy, 'bin', 'npm'), firstLine: () => '#!/opt/elsewhere/bin/node' };
  inside.deps.toolchain = planted;
  inside.run();
  await settleIo();
  assert.ok(!inside.spawns[0].args[1].includes('/opt/'));
  inside.exit(0);
  await inside.done;
});

test('the output is the last commandOutput characters, in arrival order, with a header line when cut', POSIX, async () => {
  const exact = await ranTest();
  await exact.said('stdout', 'x'.repeat(10000));
  await exact.said('stderr', 'y'.repeat(10000));
  exact.exit(0);
  assert.deepStrictEqual(await exact.done, { outcome: 'passed', reason: null, code: 0, signal: null, output: 'x'.repeat(10000) + 'y'.repeat(10000), cut: false, detail: null });

  const over = await ranTest();
  await over.said('stdout', 'a');
  await over.said('stderr', 'b'.repeat(15000));
  await over.said('stdout', 'c'.repeat(5000));
  over.exit(0);
  const got = await over.done;
  assert.equal(got.cut, true);
  const [first, ...rest] = got.output.split('\n');
  assert.equal(first, '[cut: the last 19958 of 20001 characters]');
  assert.equal(rest.join('\n'), 'b'.repeat(14958) + 'c'.repeat(5000));
  assert.equal(got.output.length, 20000, 'the header line is in the limit');

  const interleaved = await ranTest();
  await interleaved.said('stdout', 'one\n');
  await interleaved.said('stderr', 'two\n');
  await interleaved.said('stdout', 'three\n');
  interleaved.exit(0);
  assert.equal((await interleaved.done).output, 'one\ntwo\nthree\n');
});

// The node 20 shape of one failure: inline with its body, and again under `✖ failing tests:` with its `test at` line.
const specFailure = (name, file) => [
  `✖ ${name} (3.2ms)`, `  AssertionError [ERR_ASSERTION]: expected 1 to equal 2 in ${name}`, `    at ${file}:10:5`, '',
];
const specFailureAgain = (name, file) => [`test at ${file}:9:1`, `✖ ${name} (3.2ms)`, `  AssertionError [ERR_ASSERTION]: expected 1 to equal 2 in ${name}`, `    at ${file}:10:5`, ''];

test('AC1.1: a 4 MB run with two failures in its first megabyte hands both, once each, with their test at lines, assertions and totals, within commandOutput', POSIX, async () => {
  const r = await ranTest();
  const pass = '✔ a passing test that fills the output (0.1ms)\n'.repeat(1000);
  // Both printings of each failure, and the summary section, come first; only passing lines and the totals follow.
  await r.said('stdout', [...specFailure('first one', 'a.test.js'), ...specFailure('second one', 'b.test.js'), '✖ failing tests:', '',
    ...specFailureAgain('first one', 'a.test.js'), ...specFailureAgain('second one', 'b.test.js')].join('\n') + '\n');
  for (let sent = 0; sent < 4 * 1024 * 1024; sent += pass.length) await r.said('stdout', pass);
  await r.said('stdout', 'ℹ tests 40500\nℹ pass 40498\nℹ fail 2\n');
  r.exit(1);
  const got = await r.done;
  assert.equal(got.outcome, 'failed');
  assert.equal(got.cut, true);
  assert.ok(got.output.length <= 20000, `${got.output.length}`);
  const lines = got.output.split('\n');
  for (const name of ['first one', 'second one']) {
    assert.equal(lines.filter((l) => l.startsWith(`✖ ${name}`)).length, 1, name);
    assert.ok(got.output.includes(`expected 1 to equal 2 in ${name}`), name);
  }
  assert.ok(lines.includes('test at a.test.js:9:1') && lines.includes('test at b.test.js:9:1'));
  for (const line of ['ℹ tests 40500', 'ℹ pass 40498', 'ℹ fail 2']) assert.ok(lines.includes(line), line);
});

test('AC3.1: a cut output with no failure block is the tail byte for byte', POSIX, async () => {
  const r = await ranTest();
  const line = '✔ a passing test that fills the output (0.1ms)\n';
  let all = '';
  for (let i = 0; i < 90000; i++) all += line;
  for (let at = 0; at < all.length; at += 100000) await r.said('stdout', all.slice(at, at + 100000));
  r.exit(0);
  const got = await r.done;
  const header = (n) => `[cut: the last ${n} of ${all.length} characters]\n`;
  let kept = 20000 - header(20000).length;
  while (header(kept).length + kept > 20000) kept--;
  assert.equal(got.cut, true);
  assert.equal(got.output, header(kept) + all.slice(-kept));
});

test('AC4.1: a TAP run is handled the same way', POSIX, async () => {
  const r = await ranTest();
  const notOk = (n, name) => [`not ok ${n} - ${name}`, '  ---', '  duration_ms: 1.5', "  location: 'c.test.js:3:1'", `  error: boom in ${name}`, '  ...'].join('\n') + '\n';
  const pass = 'ok 1000 - a passing test that fills the output\n'.repeat(1000);
  await r.said('stdout', 'TAP version 13\n' + notOk(1, 'tap one') + notOk(2, 'tap two'));
  for (let sent = 0; sent < 4 * 1024 * 1024; sent += pass.length) await r.said('stdout', pass);
  await r.said('stdout', '# tests 40500\n# pass 40498\n# fail 2\n');
  r.exit(1);
  const got = await r.done;
  assert.equal(got.cut, true);
  assert.ok(got.output.length <= 20000, `${got.output.length}`);
  const lines = got.output.split('\n');
  for (const name of ['tap one', 'tap two']) {
    assert.equal(lines.filter((l) => l.startsWith('not ok') && l.endsWith(name)).length, 1, name);
    assert.ok(got.output.includes(`error: boom in ${name}`), name);
  }
  for (const line of ['# tests 40500', '# pass 40498', '# fail 2']) assert.ok(lines.includes(line), line);
});

// AC6 at the runner: 50 MB goes through in 1 MB chunks and the result stays within commandOutput with the early failure
// kept. The runner's held size is not observable through the rig without a production seam; the collector's own bound is
// pinned in failing-output.test.js.
test('AC6.1: 50 MB through the runner keeps the early failure and a result within commandOutput', POSIX, async () => {
  const r = await ranTest();
  await r.said('stdout', [...specFailure('early one', 'a.test.js'), '✖ failing tests:', '', ...specFailureAgain('early one', 'a.test.js')].join('\n') + '\n');
  const line = '✔ a passing test that fills the output (0.1ms)\n';
  const chunk = line.repeat(Math.ceil((1024 * 1024) / line.length));
  let sent = 0;
  while (sent < 50 * 1024 * 1024) {
    await r.said(sent % 2 ? 'stdout' : 'stderr', chunk);
    sent += chunk.length;
  }
  await r.said('stdout', 'ℹ tests 1\nℹ pass 0\nℹ fail 1\n');
  r.exit(1);
  const got = await r.done;
  assert.equal(got.outcome, 'failed');
  assert.equal(got.cut, true);
  assert.ok(got.output.length <= 20000, `${got.output.length}`);
  assert.ok(got.output.startsWith('[failing tests: 1 failure block(s)'));
  assert.equal(got.output.split('\n').filter((l) => l.startsWith('✖ early one')).length, 1);
  assert.ok(got.output.includes('expected 1 to equal 2 in early one'));
  assert.ok(got.output.split('\n').includes('ℹ fail 1'));
});

// A worker.js loaded with a failing-output whose collector throws, to prove a help that breaks costs nothing.
const workerWithCollector = (collector) => require('../../helpers/load-with-stub').loadWithStub(path.join(LIB, 'engine', 'worker'), {
  [path.join(LIB, 'engine', 'failing-output')]: { createFailureCollector: () => collector, composeFailingOutput: () => { collector.composed += 1; return 'COMPOSED'; } },
});

test('a collector that throws on a feed is stopped, the child keeps running, and the output is the keeper tail', POSIX, async () => {
  const collector = { fed: 0, composed: 0, feed() { this.fed += 1; throw new Error('collector broke'); }, result: () => ({ blocks: [], more: 0, moreFiles: [], totals: [] }) };
  const r = testRig();
  r.done = workerWithCollector(collector).runTestCommand(r.base(), r.deps);
  await settleIo();
  await r.said('stdout', 'one\n');
  await r.said('stdout', 'two\n');
  await r.said('stderr', 'three\n');
  r.exit(1);
  const got = await r.done;
  assert.equal(got.outcome, 'failed', 'the child was not stopped');
  assert.equal(got.reason, null);
  assert.equal(got.output, 'one\ntwo\nthree\n');
  assert.equal(collector.fed, 1, 'a collector that threw is not fed again');
  assert.equal(collector.composed, 0);
  assert.ok(got.detail.includes('the failing tests were not collected: collector broke'), String(got.detail));
});

test('a collector whose result throws leaves the step result, with the keeper tail as the output', POSIX, async () => {
  const collector = { composed: 0, feed() {}, result() { throw new Error('result broke'); } };
  const r = testRig();
  r.done = workerWithCollector(collector).runTestCommand(r.base(), r.deps);
  await settleIo();
  await r.said('stdout', 'one\ntwo\n');
  r.exit(0);
  const got = await r.done;
  assert.equal(got.outcome, 'passed');
  assert.equal(got.output, 'one\ntwo\n');
  assert.ok(got.detail.includes('the failing tests were not collected: result broke'), String(got.detail));
});

test('a run that fits within commandOutput still leads with its failure, the whole output following', POSIX, async () => {
  const r = await ranTest();
  const text = specFailure('only one', 'd.test.js').join('\n') + '\n' + '✔ fine (0.1ms)\n'.repeat(250);
  const fed = text.slice(0, 5000);
  await r.said('stdout', fed);
  r.exit(1);
  const got = await r.done;
  assert.equal(got.cut, false);
  assert.ok(got.output.startsWith('[failing tests: 1 failure block(s)'), got.output.slice(0, 80));
  assert.ok(got.output.endsWith(fed));

  const plain = await ranTest();
  await plain.said('stdout', '✔ fine (0.1ms)\n'.repeat(333));
  plain.exit(1);
  assert.equal((await plain.done).output, '✔ fine (0.1ms)\n'.repeat(333));
});

test('a stderr chunk arriving inside a split stdout failure line does not lose the failure', POSIX, async () => {
  const r = await ranTest();
  await r.said('stdout', '✖ fa');
  await r.said('stderr', 'warn\n');
  await r.said('stdout', 'ils one (1ms)\n  Error: x\n');
  await r.said('stdout', '✔ fine (0.1ms)\n'.repeat(1700));
  r.exit(1);
  const got = await r.done;
  assert.equal(got.cut, true);
  assert.ok(got.output.startsWith('[failing tests: 1 failure block(s)'));
  assert.ok(got.output.includes('✖ fails one (1ms)\n  Error: x'));
});

test('a cut never starts in the middle of a surrogate pair, and the header counts what was kept', POSIX, async () => {
  // A header line of 38 characters leaves 62: half a pair, which is dropped, thirty pairs and the last letter.
  const r = await ranTest({}, { commandOutput: 100 });
  await r.said('stdout', `${'\u{1F600}'.repeat(60)}a`);
  r.exit(0);
  const got = await r.done;
  assert.equal(got.cut, true);
  assert.equal(got.output, `[cut: the last 61 of 121 characters]\n${'\u{1F600}'.repeat(30)}a`);
});

test('a failed or interrupted command is named by its outcome and reason, with the exit it had', POSIX, async () => {
  const cases = [
    ['exit 1', { outcome: 'failed', reason: null, code: 1, signal: null }, async (r) => r.exit(1)],
    ['a signal of its own', { outcome: 'failed', reason: null, code: null, signal: 'SIGSEGV' }, async (r) => r.exit(null, 'SIGSEGV')],
    ['an abort with pause', { outcome: 'interrupted', reason: 'pause', code: null, signal: 'SIGTERM' }, async (r) => r.abort('pause')],
    ['an abort with any other reason', { outcome: 'interrupted', reason: 'engine-restart', code: null, signal: 'SIGTERM' }, async (r) => r.abort('anything')],
    ['silence', { outcome: 'interrupted', reason: 'silence', code: null, signal: 'SIGTERM' }, async (r) => r.timers.advance(10000)],
  ];
  for (const [label, want, end] of cases) {
    const r = await ranTest({}, { silence: 10 });
    await end(r);
    const got = await r.done;
    assert.deepStrictEqual({ outcome: got.outcome, reason: got.reason, code: got.code, signal: got.signal }, want, label);
    assert.equal(r.timers.armed.size, 0, `${label}: no timer is left`);
    noTemporaryDirectory(r);
  }
});

test('a sandbox that cannot be started is a launch-error, and the command is not run', POSIX, async () => {
  for (const [label, end, detail] of [
    ['exit 71', (child) => { child.stderr.write('\nsandbox-exec: bad profile\nmore\n'); setImmediate(() => child.end(71)); }, 'the sandbox could not be started: exit 71: sandbox-exec: bad profile'],
    ['exit 1', (child) => setImmediate(() => child.end(1)), 'the sandbox could not be started: exit 1'],
    ['a signal', (child) => setImmediate(() => child.end(null, 'SIGABRT')), 'the sandbox could not be started: signal SIGABRT'],
    ['an error event', (child) => { child.pid = undefined; setImmediate(() => child.emit('error', new Error('spawn ENOENT'))); }, 'spawn ENOENT'],
  ]) {
    const r = await ranTest({ onProbe: end });
    assert.deepStrictEqual(await ended(r), { outcome: 'failed', reason: 'launch-error', code: null, signal: null, output: '', cut: false, detail }, label);
    assert.equal(r.spawns.length, 0, `${label}: the command is not run`);
    assert.equal(r.timers.armed.size, 0, label);
    noTemporaryDirectory(r);
  }
});

test('the run before the command has its profile, directory and environment, and its stop and silence rules', POSIX, async () => {
  const r = await ranTest();
  assert.equal(r.probes.length, 1);
  const { child, ...probe } = r.probes[0];
  assert.deepStrictEqual(probe, { ...r.spawns[0], args: [...r.spawns[0].args.slice(0, -1), NOTHING] });
  assert.equal(child.stdin.writableEnded, true);
  r.exit(0);
  await r.done;

  for (const [label, want, end] of [
    ['an abort', 'pause', (rr) => rr.abort('pause')], ['silence', 'silence', (rr) => rr.timers.advance(10000)],
    ['an abort seen after its end', 'engine-restart', (rr) => { rr.probes[0].child.emit('exit', 0, null); rr.abort('x'); rr.probes[0].child.emit('close', 0, null); }],
  ]) {
    const held = await ranTest({ onProbe: ignore, onKill: (pid, s, rr) => rr.probes[0].child.end(null, s) }, { silence: 10 });
    end(held);
    const got = await ended(held);
    assert.deepStrictEqual([got.outcome, got.reason, got.output], ['interrupted', want, ''], label);
    assert.equal(held.spawns.length, 0, label);
    noTemporaryDirectory(held);
  }
});

test("a test command's process is recorded while it runs, and the record is gone at the end", POSIX, async () => {
  const records = (r) => fs.readdirSync(r.outDir).filter((f) => f.endsWith('.pid.json'));
  const r = await ranTest({ processes: () => [{ pid: 4242, ppid: 1, started: NOW }, STARTED[1]], onProbe: (child, rr) => setImmediate(() => {
    rr.probeRecord = JSON.parse(fs.readFileSync(path.join(rr.outDir, records(rr)[0]), 'utf8'));
    child.end(0);
  }) });
  assert.deepStrictEqual(r.probeRecord, { pid: 4141, started: 's' });
  const [name, ...more] = records(r);
  assert.deepStrictEqual(more, []);
  const tag = /^test-([0-9a-f]{16})\.pid\.json$/.exec(name)[1];
  assert.equal(r.spawns[0].opts.env.TMPDIR, path.join(r.outDir, `test-${tag}`));
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(r.outDir, name), 'utf8')), { pid: 4242, started: NOW });
  assert.equal(fs.statSync(path.join(r.outDir, name)).mode & 0o777, 0o600);
  r.exit(0);
  assert.equal((await r.done).detail, null);
  noTemporaryDirectory(r);
});

test('the record of a process that was not seen to exit stays, and of one whose output did not close is removed', POSIX, async () => {
  const left = (r) => fs.readdirSync(r.outDir).filter((f) => f.endsWith('.pid.json')).map((f) => path.join(r.outDir, f));
  const command = await ranTest({ processes: () => [{ pid: 4242, ppid: 1, started: NOW }], onKill: ignore });
  command.abort('pause');
  command.timers.advance(KILL_GRACE_MS + REAP_DEADLINE_MS);
  const got = await ended(command);
  assert.equal(got.outcome, 'interrupted');
  const [file, ...more] = left(command);
  assert.deepStrictEqual(more, []);
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { pid: 4242, started: NOW });
  assert.equal(got.detail, `process 4242 did not exit after SIGKILL; the process record ${file} was left`);
  assert.deepStrictEqual(fs.readdirSync(command.outDir), [path.basename(file)], 'the temporary directory is gone');

  const before = await ranTest({ onProbe: ignore, onKill: ignore });
  before.abort('pause');
  before.timers.advance(KILL_GRACE_MS + REAP_DEADLINE_MS);
  assert.equal((await ended(before)).outcome, 'interrupted');
  assert.deepStrictEqual(left(before).map((f) => JSON.parse(fs.readFileSync(f, 'utf8')).pid), [4141], 'of the run before the command too');
  assert.equal(before.spawns.length, 0);

  const open = await ranTest();
  open.child.emit('exit', 0, null);
  open.timers.advance(REAP_DEADLINE_MS);
  assert.match((await ended(open)).detail, /did not close/);
  noTemporaryDirectory(open);
});

test('a test command whose process cannot be recorded is stopped', chmodDenialSkip('permission bits do not stop this user'), async () => {
  const r = await ranTest({ onSpawn: (opts, rr) => fs.chmodSync(rr.outDir, 0o500), onKill: (pid, s, rr) => { fs.chmodSync(rr.outDir, 0o700); rr.exit(null, s); } });
  const got = await ended(r);
  assert.deepStrictEqual([got.outcome, got.reason], ['failed', 'launch-error']);
  assert.match(got.detail, /^the process record could not be written: EACCES/);
  assert.deepStrictEqual(r.kills, [[4242, 'SIGTERM']]);
  noTemporaryDirectory(r);
});

test('an abort kills the child (SIGTERM) and its tree, and an absent silence arms no limit', POSIX, async () => {
  const r = await ranTest({ processes: () => [{ pid: 4242, ppid: 1, started: 's' }, { pid: 5000, ppid: 4242, started: 't' }], onKill: () => {} });
  assert.equal(r.timers.armed.size, 0, 'no silence timer');
  r.abort('pause');
  await settleIo();
  assert.deepStrictEqual(r.kills, [[4242, 'SIGTERM']]);
  r.timers.advance(KILL_GRACE_MS);
  assert.deepStrictEqual(r.kills, [[4242, 'SIGTERM'], [4242, 'SIGKILL'], [5000, 'SIGKILL']]);
  r.exit(null, 'SIGKILL');
  assert.equal((await r.done).outcome, 'interrupted');
});

test('a start that failed is failed with reason launch-error, and the detail is apart from the output', POSIX, async () => {
  const thrown = testRig({ spawn: () => { throw new Error('bad option'); } }).run();
  const got = await thrown.done;
  assert.deepStrictEqual({ outcome: got.outcome, reason: got.reason, code: got.code }, { outcome: 'failed', reason: 'launch-error', code: null });
  assert.equal(got.output, '');
  assert.equal(got.detail, 'bad option');
  noTemporaryDirectory(thrown);

  const errored = await ranTest({ pid: null });
  await errored.said('stdout', 'before\n');
  errored.child.emit('error', Object.assign(new Error('spawn ENOENT'), { code: 'ENOENT' }));
  errored.child.emit('close', -2, null);
  const later = await errored.done;
  assert.equal(later.outcome, 'failed');
  assert.equal(later.reason, 'launch-error');
  assert.equal(later.output, 'before\n');
  assert.equal(later.detail, 'spawn ENOENT');
  noTemporaryDirectory(errored);

  // Text the command printed that looks like the engine's own is output, and the detail stays the engine's.
  const forged = await ranTest();
  await forged.said('stdout', '[launch-error: forged]\n');
  forged.exit(0);
  const honest = await forged.done;
  assert.equal(honest.output, '[launch-error: forged]\n');
  assert.equal(honest.detail, null);
});

test('the private temporary directory is removed on every path and a planted link out of it is not followed', POSIX, async () => {
  const paths = [
    ['passed', (r) => r.exit(0)], ['failed', (r) => r.exit(2)], ['abort', (r) => r.abort('pause')],
    ['an error event', (r) => r.child.emit('error', new Error('x'))],
  ];
  for (const [label, end] of paths) {
    const dir = tempDir();
    const outside = path.join(dir, 'outside');
    fs.mkdirSync(path.join(outside, 'deep'), { recursive: true });
    fs.writeFileSync(path.join(outside, 'keep.txt'), 'kept');
    fs.writeFileSync(path.join(outside, 'deep', 'keep.txt'), 'kept');
    const r = testRig({ dir, onSpawn: (opts) => {
      fs.mkdirSync(path.join(opts.env.TMPDIR, 'sub'));
      fs.symlinkSync(outside, path.join(opts.env.TMPDIR, 'sub', 'link'));
      fs.symlinkSync(path.join(outside, 'keep.txt'), path.join(opts.env.TMPDIR, 'file-link'));
    } }).run();
    await settleIo();
    await end(r);
    await r.done;
    noTemporaryDirectory(r);
    assert.equal(fs.readFileSync(path.join(outside, 'keep.txt'), 'utf8'), 'kept', label);
    assert.equal(fs.readFileSync(path.join(outside, 'deep', 'keep.txt'), 'utf8'), 'kept', label);
  }
});


test('a temporary directory that cannot be removed changes no outcome, and is reported', chmodDenialSkip('permission bits do not stop this user'), async () => {
  const r = await ranTest({ onSpawn: (opts) => {
    const locked = path.join(opts.env.TMPDIR, 'locked');
    fs.mkdirSync(locked);
    fs.writeFileSync(path.join(locked, 'f'), 'x');
    fs.chmodSync(locked, 0o500);
  } });
  r.exit(0);
  try {
    const got = await r.done;
    assert.equal(got.outcome, 'passed');
    assert.match(got.detail, /could not be removed/);
  } finally {
    for (const t of fs.readdirSync(r.outDir)) {
      const locked = path.join(r.outDir, t, 'locked');
      if (fs.existsSync(locked)) fs.chmodSync(locked, 0o700);
    }
  }
});

test('when the temporary directory cannot be taken away nothing is removed recursively, and it is reported', chmodDenialSkip('permission bits do not stop this user'), async () => {
  const dir = tempDir();
  const outside = path.join(dir, 'outside');
  fs.mkdirSync(outside);
  fs.writeFileSync(path.join(outside, 'keep.txt'), 'kept');
  const r = await ranTest({ dir, onSpawn: (opts, rr) => {
    fs.symlinkSync(outside, path.join(opts.env.TMPDIR, 'link'));
  } });
  fs.chmodSync(r.outDir, 0o500);
  r.exit(0);
  try {
    const got = await r.done;
    assert.equal(got.outcome, 'passed');
    assert.match(got.detail, /process record .* could not be removed: .*could not be taken away and was left/);
    const left = fs.readdirSync(r.outDir).filter((f) => !f.endsWith('.pid.json'));
    assert.equal(left.length, 1, 'the directory is left in place');
    assert.deepEqual(fs.readdirSync(path.join(r.outDir, left[0])), ['link'], 'with what it held');
  } finally {
    fs.chmodSync(r.outDir, 0o700);
  }
  assert.equal(fs.readFileSync(path.join(outside, 'keep.txt'), 'utf8'), 'kept');
});

test('a test command is refused as a launch is, with nothing started and nothing written', POSIX, async () => {
  const refuse = (label, want, over, extra = {}) => {
    const r = testRig(over);
    return assertRefused(r, want, label, (_o, deps) => runTestCommand({ ...r.base(), ...extra }, deps));
  };
  await refuse('a command with a newline', /one line/, {}, { command: 'npm test\nrm -rf x' });
  await refuse('an empty command', /one line/, {}, { command: '  ' });
  await refuse('an unprobed platform', { code: 'SANDBOX_UNAVAILABLE', message: /linux/ }, {}, { platform: 'linux' });
  await refuse('no sandbox-exec', { code: 'SANDBOX_UNAVAILABLE', message: /missing/ }, { deps: { sandboxExecPresent: () => false } });
  await refuse('a relative read path', TypeError, {}, { readPaths: ['relative'] });
  for (const commandOutput of [0, 99]) await refuse('an output limit the header line does not fit', RangeError, {}, { commandOutput });
  // The profile refuses it, and that comes before the output directory is made.
  await refuse('a read path that re-opens a closed directory', /re-open a closed directory|cannot be resolved/, {}, { readPaths: ['/Volumes'] });
  await refuse('a silence of zero', RangeError, {}, { silence: 0 });
  const inside = testRig();
  await assertRefused(inside, /must lie outside/, 'outDir in the working copy',
    (_o, deps) => runTestCommand({ ...inside.base(), outDir: path.join(inside.workingCopy, 'out') }, deps));
  const aborted = testRig();
  aborted.abort('pause');
  await assertRefused(aborted, /stopped before it started/, 'aborted', (_o, deps) => runTestCommand(aborted.base(), deps));
});

// ---- the install command (runInstallCommand) and the test command's package-manager home ----

const HOSTS = [{ target: 'registry.npmjs.org:443', how: 'CONNECT', admitted: true }];
// A test rig whose proxy is a fake that counts its starts and closes. `r.proxy.closes` is how often it was closed.
function installRig(over = {}) {
  const r = testRig(over);
  r.proxy = { starts: 0, closes: 0 };
  r.deps.startProxy = async () => {
    r.proxy.starts++;
    return { port: 4567, url: 'http://127.0.0.1:4567', seen: () => HOSTS, close: async () => { r.proxy.closes++; } };
  };
  r.deps.uid = 501;
  r.runInstall = (extra = {}) => { r.done = runInstallCommand({ ...r.base(), ...extra }, r.deps); return r; };
  // The install's package folders are the caller's, and must exist: made here beside the output directory, as the Test step's are.
  r.folders = () => ({ store: path.join(r.dir, 'per-run', 'store'), home: path.join(r.dir, 'per-run', 'home') });
  for (const folder of Object.values(r.folders())) fs.mkdirSync(folder, { recursive: true });
  const base = r.base;
  r.base = () => ({ ...base(), packages: r.folders() });
  return r;
}

test('an install command runs sandbox-exec with installProfile and installEnv, and returns the proxy hosts', POSIX, async () => {
  const dir = tempDir();
  const r = installRig({ dir });
  r.runInstall();
  await settleIo();
  assert.equal(r.spawns.length, 1);
  const [{ file, args, opts }] = r.spawns;
  const tmpDir = opts.env.TMPDIR;
  const checked = checkLaunch(r.base(), r.deps);
  const { store, home } = r.folders();
  assert.equal(file, SANDBOX_EXEC);
  assert.deepStrictEqual(args, ['-p', installProfile({
    workingCopy: checked.workingCopy, tmpDir, home: checked.homes, readPaths: [], tokensDirs: checked.tokensDirs,
    writePaths: [store, home, '/private/tmp/pnpm-store-operation-locks-501', '/private/tmp/pnpm-dir-locks-501', '/private/tmp/pnpm-modules-swaps-501'],
    fixedPaths: [store, home], proxyPort: 4567,
  }), '/bin/sh', '-c', COMMAND]);
  assert.deepStrictEqual(opts.env, installEnv(r.opts.env, { tmpDir, packageHome: home, packageStore: store, proxyUrl: 'http://127.0.0.1:4567' }));
  // The run before the command is under the same profile.
  assert.equal(r.probes[0].args[1], args[1]);
  r.exit(0);
  assert.deepStrictEqual(await r.done, { outcome: 'passed', reason: null, code: 0, signal: null, output: '', cut: false, detail: null, hosts: HOSTS });
  assert.equal(r.proxy.closes, 1);
});

// Makes the run throw after the proxy is up: the environment is read when the first line is started, which is inside the
// run, and its own-property lookup throws once `armed.on` is set (the fake proxy sets it when it starts).
function throwAfterOpen(r, message) {
  const armed = { on: false };
  const env = new Proxy(r.opts.env, {
    getOwnPropertyDescriptor(target, key) {
      if (armed.on) throw new Error(message);
      return Reflect.getOwnPropertyDescriptor(target, key);
    },
  });
  const start = r.deps.startProxy;
  r.deps.startProxy = async (...a) => { const proxy = await start(...a); armed.on = true; return proxy; };
  return { ...r.base(), env };
}

test('the proxy is closed after a pass, a failure, a stop and a launch error that is returned as failed', POSIX, async () => {
  const passed = installRig().runInstall();
  await settleIo();
  passed.exit(0);
  assert.equal((await passed.done).outcome, 'passed');
  assert.equal(passed.proxy.closes, 1);
  const failed = installRig().runInstall();
  await settleIo();
  failed.exit(1);
  assert.equal((await failed.done).outcome, 'failed');
  assert.equal(failed.proxy.closes, 1);
  const stopped = installRig().runInstall();
  await settleIo();
  stopped.abort('pause');
  await settleIo();
  assert.equal((await stopped.done).outcome, 'interrupted');
  assert.equal(stopped.proxy.closes, 1);
  // A launch error is a result, not a throw: the run completes normally and the proxy is closed.
  const launchError = installRig({ spawn: () => { throw new Error('bad option'); } }).runInstall();
  assert.equal((await launchError.done).outcome, 'failed');
  assert.equal(launchError.proxy.closes, 1);
});

test('the proxy is closed when something inside the run throws, and the error propagates', POSIX, async () => {
  const r = installRig();
  const opts = throwAfterOpen(r, 'env boom');
  await assert.rejects(runInstallCommand(opts, r.deps), /env boom/);
  assert.deepStrictEqual(r.proxy, { starts: 1, closes: 1 });
  noTemporaryDirectory(r);
});

test('a failed close is named in the thrown message beside the failure', POSIX, async () => {
  const r = installRig();
  r.deps.startProxy = async () => ({ port: 4567, url: 'http://127.0.0.1:4567', seen: () => [], close: async () => { throw new Error('close boom'); } });
  const opts = throwAfterOpen(r, 'env boom');
  await assert.rejects(runInstallCommand(opts, r.deps), (err) => /env boom/.test(err.message) && /the registry proxy could not be closed: close boom/.test(err.message));
});

test('a proxy whose seen throws is still closed, and the run keeps its outcome', POSIX, async () => {
  const r = installRig();
  r.deps.startProxy = async () => ({ port: 4567, url: 'http://127.0.0.1:4567', seen: () => { throw new Error('seen boom'); }, close: async () => { r.proxy.closes++; } });
  r.runInstall();
  await settleIo();
  r.exit(0);
  const got = await r.done;
  assert.equal(got.outcome, 'passed');
  assert.match(got.detail, /seen boom/);
  assert.equal(r.proxy.closes, 1);
});

test('openPackages makes test-packages-<hex>/{store,home} at 0700 and close removes it', POSIX, () => {
  const outDir = path.join(tempDir(), 'workers');
  const pk = openPackages(outDir);
  assert.match(path.basename(pk.dir), /^test-packages-[0-9a-f]{16}$/);
  assert.equal(path.dirname(pk.dir), outDir);
  assert.equal(pk.store, path.join(pk.dir, 'store'));
  assert.equal(pk.home, path.join(pk.dir, 'home'));
  for (const d of [pk.dir, pk.store, pk.home]) assert.equal(fs.statSync(d).mode & 0o777, 0o700, d);
  assert.notEqual(openPackages(outDir).dir, pk.dir, 'a fresh name each time');
  fs.writeFileSync(path.join(pk.store, 'a'), 'x');
  assert.equal(pk.close(), null);
  assert.equal(fs.existsSync(pk.dir), false);
  assert.deepStrictEqual(fs.readdirSync(outDir).filter((n) => n.startsWith('gone-')), [], 'nothing left aside');
  assert.equal(pk.close(), null, 'closing twice is no fault');
});

test('openPackages close says why when the folder cannot be taken away, and never throws', POSIX, () => {
  const outDir = path.join(tempDir(), 'workers');
  const pk = openPackages(outDir);
  fs.rmSync(pk.dir, { recursive: true });
  // The folder is already gone: the rename fails, and that is a note, not a throw.
  const note = pk.close();
  assert.equal(typeof note, 'string');
  assert.ok(!note.includes('\n'));
});

test('runInstallCommand refuses missing or relative packages before starting the proxy', POSIX, async () => {
  const good = { store: '/srv/x/store', home: '/srv/x/home' };
  for (const [label, packages] of [
    ['absent', undefined], ['null', null], ['true', true], ['no home', { store: good.store }], ['no store', { home: good.home }],
    ['relative store', { ...good, store: 'store' }], ['relative home', { ...good, home: './home' }], ['empty', { store: '', home: '' }],
  ]) {
    const r = installRig();
    await assert.rejects(runInstallCommand({ ...r.base(), packages }, r.deps), TypeError, label);
    assert.equal(r.proxy.starts, 0, `${label}: no listener`);
    assert.equal(fs.existsSync(r.outDir), false, `${label}: nothing written`);
  }
});

test('runInstallCommand writes only to the given store and home and pnpm\'s /tmp folders', POSIX, async () => {
  const dir = tempDir();
  const r = installRig({ dir });
  const outDir = path.join(dir, 'out');
  const pk = openPackages(outDir);
  r.runInstall({ packages: { store: pk.store, home: pk.home } });
  await settleIo();
  const [{ args, opts }] = r.spawns;
  const checked = checkLaunch(r.base(), r.deps);
  const tmpDir = opts.env.TMPDIR;
  const writePaths = [pk.store, pk.home, '/private/tmp/pnpm-store-operation-locks-501', '/private/tmp/pnpm-dir-locks-501', '/private/tmp/pnpm-modules-swaps-501'];
  assert.deepStrictEqual(args[1], installProfile({ workingCopy: checked.workingCopy, tmpDir, home: checked.homes, readPaths: [], tokensDirs: checked.tokensDirs, writePaths, fixedPaths: [pk.store, pk.home], proxyPort: 4567 }));
  assert.deepStrictEqual(opts.env, installEnv(r.opts.env, { tmpDir, packageHome: pk.home, packageStore: pk.store, proxyUrl: 'http://127.0.0.1:4567' }));
  // The per-run folder lies beside the install's own temporary directory, which the profile accepts.
  assert.equal(path.dirname(tmpDir), path.dirname(pk.dir));
  r.exit(0);
  assert.equal((await r.done).outcome, 'passed');
  assert.equal(pk.close(), null);
});

test('a refusal only installProfile raises comes before the proxy', POSIX, async () => {
  const r = installRig();
  // The package folders lie in the working copy: the paths are absolute, so only installProfile refuses them.
  const packages = { store: path.join(r.workingCopy, 'store'), home: path.join(r.workingCopy, 'home') };
  for (const folder of Object.values(packages)) fs.mkdirSync(folder);
  await assert.rejects(runInstallCommand({ ...r.base(), packages }, r.deps), /holds or lies in the working copy/);
  assert.equal(r.proxy.starts, 0);
  assert.equal(fs.existsSync(r.outDir), false);
});

// A folder reached through a link: `alias` names `real` by another spelling, as an engine folder behind a link does.
function aliasedFolder(dir) {
  const real = path.join(dir, 'real-packages');
  fs.mkdirSync(path.join(real, 'store'), { recursive: true });
  fs.mkdirSync(path.join(real, 'home'), { recursive: true });
  const alias = path.join(dir, 'alias-packages');
  fs.symlinkSync(real, alias);
  return { real, alias };
}

test('runInstallCommand names the real spelling of package folders given through a link', POSIX, async () => {
  const r = installRig();
  const { real, alias } = aliasedFolder(r.dir);
  r.runInstall({ packages: { store: path.join(alias, 'store'), home: path.join(alias, 'home') } });
  await settleIo();
  const [{ args, opts }] = r.spawns;
  const checked = checkLaunch(r.base(), r.deps);
  const tmpDir = opts.env.TMPDIR;
  const store = path.join(real, 'store');
  const home = path.join(real, 'home');
  const writePaths = [store, home, '/private/tmp/pnpm-store-operation-locks-501', '/private/tmp/pnpm-dir-locks-501', '/private/tmp/pnpm-modules-swaps-501'];
  assert.deepStrictEqual(args[1], installProfile({ workingCopy: checked.workingCopy, tmpDir, home: checked.homes, readPaths: [], tokensDirs: checked.tokensDirs, writePaths, fixedPaths: [store, home], proxyPort: 4567 }));
  assert.ok(!args[1].includes(alias), 'the profile never holds the link spelling');
  assert.deepStrictEqual(opts.env, installEnv(r.opts.env, { tmpDir, packageHome: home, packageStore: store, proxyUrl: 'http://127.0.0.1:4567' }));
  r.exit(0);
  await r.done;
});

// Whether a run is refused before anything starts: raced with a settle, so a run that was wrongly accepted fails the test
// instead of waiting for its fake child.
async function refusedBeforeStart(r, extra) {
  const answer = await Promise.race([r.run(extra).done.then(() => 'resolved', (err) => err), settleIo().then(() => 'still running')]);
  if (!(answer instanceof Error)) r.abort('pause');
  return { answer, started: r.spawns.length + r.probes.length };
}

test('runTestCommand refuses a package home given through a link: it is checked, never resolved again', POSIX, async () => {
  const r = testRig();
  const { real, alias } = aliasedFolder(r.dir);
  const { answer, started } = await refusedBeforeStart(r, { packages: { home: path.join(alias, 'home') } });
  assert.ok(answer instanceof TypeError && /not the folder it was before the install/.test(answer.message), String(answer));
  assert.equal(started, 0);
  // The same folder by its real path is read.
  const ok = testRig({ dir: r.dir });
  ok.run({ packages: { home: path.join(real, 'home') } });
  await settleIo();
  assert.equal(ok.spawns[0].opts.env.PNPM_HOME, path.join(real, 'home'));
  ok.exit(0);
  await ok.done;
});

test('a package home the install swapped for a link is refused, and the test command never starts', POSIX, async () => {
  const r = testRig();
  const pk = openPackages(path.join(r.dir, 'workers'));
  // What a build script in the install could do with write access to the home: put a link to a folder under home in its place.
  const target = path.join(r.dir, 'secrets');
  fs.mkdirSync(target);
  fs.rmSync(pk.home, { recursive: true });
  fs.symlinkSync(target, pk.home);
  const { answer, started } = await refusedBeforeStart(r, { packages: { home: pk.home } });
  assert.ok(answer instanceof TypeError && /not the folder it was before the install/.test(answer.message), String(answer));
  assert.equal(started, 0);
  assert.equal(fs.existsSync(r.outDir), false, 'nothing written');
  // A file in its place is refused the same way.
  fs.rmSync(pk.home);
  fs.writeFileSync(pk.home, 'x');
  const again = await refusedBeforeStart(testRig({ dir: r.dir }), { packages: { home: pk.home } });
  assert.ok(again.answer instanceof TypeError, String(again.answer));
  assert.equal(pk.close(), null);
});

test('openPackages gives the real spelling of the folders when the output directory is reached through a link', POSIX, () => {
  const dir = tempDir();
  const real = path.join(dir, 'real-out');
  fs.mkdirSync(real);
  const alias = path.join(dir, 'alias-out');
  fs.symlinkSync(real, alias);
  const pk = openPackages(alias);
  assert.equal(path.dirname(pk.dir), real);
  assert.equal(pk.home, path.join(pk.dir, 'home'));
  assert.equal(pk.store, path.join(pk.dir, 'store'));
  assert.equal(pk.close(), null);
  assert.deepStrictEqual(fs.readdirSync(real), []);
});

test('the tmpDir-holder refusal still fires when the write path is spelled through a link', POSIX, async () => {
  const r = installRig();
  const link = path.join(r.dir, 'out-link');
  fs.mkdirSync(r.outDir, { recursive: true });
  fs.symlinkSync(r.outDir, link);
  // `link` holds every temporary directory made in `outDir`, by another spelling than the one the run uses for them.
  await assert.rejects(runInstallCommand({ ...r.base(), packages: { store: link, home: r.folders().home } }, r.deps), /temporary directory|holds/);
  assert.equal(r.proxy.starts, 0);
});

test('a package folder that does not exist is refused by both runners, as checkLaunch refuses a missing path', POSIX, async () => {
  const r = installRig();
  const missing = path.join(r.dir, 'missing');
  await assert.rejects(runInstallCommand({ ...r.base(), packages: { store: missing, home: r.folders().home } }, r.deps), /cannot be resolved/);
  assert.equal(r.proxy.starts, 0);
  await assert.rejects(runTestCommand({ ...testRig().base(), packages: { home: missing } }, r.deps), /cannot be resolved/);
});

test('a write path that holds the install\'s own temporary directory is refused by installProfile', POSIX, async () => {
  const r = installRig();
  // `outDir` holds every temporary directory the run makes there, so a package folder at it holds that directory.
  fs.mkdirSync(r.outDir, { recursive: true });
  await assert.rejects(runInstallCommand({ ...r.base(), packages: { store: r.outDir, home: path.join(r.dir, 'per-run', 'home') } }, r.deps), /temporary directory|holds/);
  assert.equal(r.proxy.starts, 0);
});

test('the proxy is closed when the profile cannot be built, and the failure is thrown', POSIX, async () => {
  const r = installRig();
  // A uid pnpmTmpFolders refuses: that comes before the proxy is started. Then a proxy port installProfile refuses once the proxy is already up.
  r.deps.uid = -1;
  await assert.rejects(runInstallCommand(r.base(), r.deps), /uid must be a non-negative integer/);
  assert.equal(r.proxy.starts, 0);
  const bad = installRig({ options: {} });
  bad.deps.startProxy = async () => {
    bad.proxy.starts++;
    return { port: 0, url: 'http://127.0.0.1:0', seen: () => [], close: async () => { bad.proxy.closes++; } };
  };
  await assert.rejects(runInstallCommand(bad.base(), bad.deps), /proxyPort must be an integer/);
  assert.deepStrictEqual(bad.proxy, { starts: 1, closes: 1 });
  noTemporaryDirectory(bad);
});

test('a refused install never starts the proxy and writes nothing', POSIX, async () => {
  const refuse = async (label, over, extra) => {
    const r = installRig(over);
    await assert.rejects(runInstallCommand({ ...r.base(), ...extra }, r.deps), undefined, label);
    assert.equal(r.proxy.starts, 0, `${label}: no listener`);
    assert.equal(fs.existsSync(r.outDir), false, `${label}: nothing written`);
  };
  await refuse('a bad working copy', {}, { workingCopy: 'relative' });
  await refuse('an unprobed platform', {}, { platform: 'linux' });
  await refuse('a command with a newline', {}, { command: 'a\nb' });
  await refuse('a read path that re-opens a closed directory', {}, { readPaths: ['/Volumes'] });
  await refuse('an output limit too small', {}, { commandOutput: 5 });
  const aborted = installRig();
  aborted.abort('pause');
  await assert.rejects(runInstallCommand(aborted.base(), aborted.deps), /stopped before it started/);
  assert.equal(aborted.proxy.starts, 0);
});

test("an install command's leftovers carry the test- prefix", POSIX, async () => {
  const dir = tempDir();
  const r = installRig({ dir });
  r.runInstall();
  await settleIo();
  const names = fs.readdirSync(r.outDir);
  assert.ok(names.length > 0 && names.every((n) => n.startsWith('test-')), names.join(','));
  assert.ok(names.some((n) => n.endsWith('.pid.json')));
  r.exit(0);
  await r.done;
  noTemporaryDirectory(r);
});

test('runTestCommand with packages {home} reads that home and sets PNPM_HOME', POSIX, async () => {
  const r = testRig();
  const home = path.join(r.dir, 'per-run', 'home');
  fs.mkdirSync(home, { recursive: true });
  r.run({ packages: { home } });
  await settleIo();
  const [{ args, opts }] = r.spawns;
  const checked = checkLaunch(r.base(), r.deps);
  const tmpDir = opts.env.TMPDIR;
  assert.deepStrictEqual(args, ['-p', seatbeltProfile({ workingCopy: checked.workingCopy, tmpDir, home: checked.homes, readPaths: [home], tokensDirs: checked.tokensDirs }), '/bin/sh', '-c', COMMAND]);
  assert.deepStrictEqual(opts.env, testEnv(r.opts.env, { tmpDir, packageHome: home }));
  assert.equal(opts.env.PNPM_HOME, home);
  r.exit(0);
  await r.done;
});

test('runTestCommand refuses packages: true and any packages that is not an object with an absolute home', POSIX, async () => {
  for (const [label, packages] of [['true', true], ['a string', 'home'], ['an array', []], ['no home', {}], ['a relative home', { home: 'home' }], ['a number', 1]]) {
    const r = testRig();
    // Raced with a settle, so a run that was wrongly accepted fails the test instead of waiting for its fake child.
    const answer = await Promise.race([r.run({ packages }).done.then(() => 'resolved', (err) => err), settleIo().then(() => 'still running')]);
    if (!(answer instanceof TypeError)) r.abort('pause');
    assert.ok(answer instanceof TypeError, `${label}: refused with a TypeError, got ${answer}`);
    assert.equal(r.spawns.length + r.probes.length, 0, `${label}: nothing started`);
    assert.equal(fs.existsSync(r.outDir), false, `${label}: nothing written`);
  }
});

test('runTestCommand with packages false spawns the profile and environment of a test command without it', POSIX, async () => {
  const r = testRig();
  r.run({ packages: false });
  await settleIo();
  const [{ args, opts }] = r.spawns;
  const checked = checkLaunch(r.base(), r.deps);
  assert.deepStrictEqual(args, ['-p', seatbeltProfile({ workingCopy: checked.workingCopy, tmpDir: opts.env.TMPDIR, home: checked.homes, readPaths: [], tokensDirs: checked.tokensDirs }), '/bin/sh', '-c', COMMAND]);
  assert.deepStrictEqual(opts.env, testEnv(r.opts.env, { tmpDir: opts.env.TMPDIR }));
  assert.ok(!('PNPM_HOME' in opts.env));
  r.exit(0);
  await r.done;
});

// ---- live: the real sandbox (macOS only) ----

const DARWIN = { skip: process.platform !== 'darwin' && 'the Seatbelt sandbox is macOS only' };

// What a trivial sandbox-exec run says about the machine: 'works', or 'inside' when it is refused because this process is
// already sandboxed. Any other failure is an error: a test must not skip for a reason it did not check.
function classifyProbe({ status, stderr = '', error = null }) {
  if (!error && status === 0) return 'works';
  if (!error && status !== 0 && /sandbox_apply: Operation not permitted/.test(stderr)) return 'inside';
  throw new Error(`sandbox-exec failed in an unexpected way: ${error ? error.message : `exit ${status}: ${stderr.trim()}`}`);
}

function probeSandbox() {
  const { spawnSync } = require('node:child_process');
  return classifyProbe(spawnSync(SANDBOX_EXEC, ['-p', '(version 1)(allow default)', '/usr/bin/true'], {
    encoding: 'utf8', timeout: 10000, windowsHide: true,
  }));
}

// True when the test may go on; otherwise it is skipped, with the one reason that allows it.
function liveReady(t) {
  if (probeSandbox() === 'inside') {
    t.skip('already inside a sandbox');
    return false;
  }
  return true;
}

test('the skip condition is exactly a sandbox-exec run refused for being inside a sandbox', () => {
  assert.equal(classifyProbe({ status: 0 }), 'works');
  assert.equal(classifyProbe({ status: 71, stderr: 'sandbox-exec: sandbox_apply: Operation not permitted\n' }), 'inside');
  for (const bad of [
    { status: 71, stderr: 'sandbox-exec: something else\n' }, { status: 1, stderr: '' }, { status: null, stderr: '' },
    { status: null, error: new Error('spawn ENOENT') }, { status: 0, error: new Error('timed out') },
  ]) {
    assert.throws(() => classifyProbe(bad), /unexpected way/, JSON.stringify(bad));
  }
});

function live(command, { before, readPaths } = {}) {
  const dir = tempDir();
  const copy = path.join(dir, 'copy');
  fs.mkdirSync(copy);
  if (before) before(copy);
  const outDir = path.join(dir, 'out');
  const done = runTestCommand({
    command, workingCopy: copy, outDir, commandOutput: 20000, silence: 60, readPaths, signal: new AbortController().signal,
    platform: 'darwin', env: process.env,
  }, {});
  return { copy, outDir, done };
}

test('a profile that sandbox-exec cannot parse is a launch-error', DARWIN, async (t) => {
  if (!liveReady(t)) return;
  const dir = tempDir();
  const copy = path.join(dir, 'copy');
  fs.mkdirSync(copy);
  const { spawn } = require('node:child_process');
  const got = await runTestCommand({
    command: 'echo ran > ran.txt', workingCopy: copy, outDir: path.join(dir, 'out'), commandOutput: 20000, silence: 60, platform: 'darwin', env: process.env,
  }, { spawn: (file, args, opts) => spawn(file, [args[0], `${args[1]} (`, ...args.slice(2)], opts) });
  assert.deepStrictEqual([got.outcome, got.reason, got.output], ['failed', 'launch-error', '']);
  assert.match(got.detail, /^the sandbox could not be started: exit \d+: /);
  assert.ok(!fs.existsSync(path.join(copy, 'ran.txt')));
});

test('a sandboxed command cannot write outside the working copy', DARWIN, async (t) => {
  if (!liveReady(t)) return;
  const name = `.engine-sandbox-probe-${process.pid}-${Date.now()}`;
  const target = path.join(os.homedir(), name);
  try {
    const { copy, done } = live(`echo inside > inside.txt; echo secret > "${target}"; echo "code=$?"`);
    const got = await done;
    assert.equal(got.outcome, 'passed', got.output);
    assert.match(got.output, /Operation not permitted/);
    assert.match(got.output, /code=1/);
    assert.ok(!fs.existsSync(target), 'the file in the home directory is absent');
    assert.equal(fs.readFileSync(path.join(copy, 'inside.txt'), 'utf8'), 'inside\n', 'the control write succeeded');
  } finally {
    fs.rmSync(target, { force: true });
  }
});

test('AC2.1 AC2.2 AC2.3: git with every GIT_* variable stripped starts under the test sandbox', DARWIN, async (t) => {
  if (!liveReady(t)) return;
  const probeDir = path.join(os.homedir(), `.engine-home-probe-${process.pid}-${Date.now()}`);
  try {
    fs.mkdirSync(probeDir);
    fs.writeFileSync(path.join(probeDir, '.gitconfig'), '');
    const first = live('env -u GIT_CONFIG_GLOBAL -u GIT_CONFIG_NOSYSTEM git init -q "$TMPDIR/repo"; echo "code=$?"; test -d "$TMPDIR/repo/.git" && echo made');
    const got = await first.done;
    assert.equal(got.outcome, 'passed', got.output);
    assert.match(got.output, /code=0/);
    assert.match(got.output, /^made$/m);
    // The negative control: the same command with HOME at a real home directory, which the profile denies reading.
    const second = live(`HOME="${probeDir}" env -u GIT_CONFIG_GLOBAL -u GIT_CONFIG_NOSYSTEM git init -q "$TMPDIR/repo2"; echo "code=$?"; test -d "$TMPDIR/repo2/.git" && echo made2`);
    const denied = await second.done;
    assert.match(denied.output, /unable to access '[^']*\.gitconfig': Operation not permitted/);
    assert.match(denied.output, /code=128/);
    assert.doesNotMatch(denied.output, /made2/);
  } finally {
    fs.rmSync(probeDir, { recursive: true, force: true });
  }
});

test('a sandboxed command cannot open a network socket', DARWIN, async (t) => {
  if (!liveReady(t)) return;
  const net = require('node:net');
  const server = net.createServer((c) => c.destroy());
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const { port } = server.address();
    const command = `/usr/bin/nc -vz -w 2 127.0.0.1 ${port}`;
    // The control: the same command, unsandboxed, reaches the listener.
    const control = await new Promise((resolve) => {
      require('node:child_process').execFile('/bin/sh', ['-c', command], { windowsHide: true }, (err) => resolve(err ? err.code : 0));
    });
    assert.equal(control, 0, 'the unsandboxed control connects');
    const got = await live(command).done;
    assert.equal(got.outcome, 'failed', got.output);
    assert.match(got.output, /Operation not permitted/);
  } finally {
    server.close();
  }
});

test('a sandboxed command cannot read the keychains directory', DARWIN, async (t) => {
  if (!liveReady(t)) return;
  const dir = '/Library/Keychains';
  assert.ok(fs.existsSync(dir), 'the control: the directory is on this machine');
  const got = await live(`/bin/ls ${dir}`).done;
  assert.equal(got.outcome, 'failed', got.output);
  assert.match(got.output, /Operation not permitted/);
  const own = path.join(os.homedir(), 'Library', 'Keychains');
  if (fs.existsSync(own)) {
    const second = await live(`/bin/ls "${own}"`).done;
    assert.equal(second.outcome, 'failed', second.output);
  }
});

test('a sandboxed command writes in the working copy and its TMPDIR', DARWIN, async (t) => {
  if (!liveReady(t)) return;
  const { copy, outDir, done } = live('echo a > in-copy.txt && echo b > "$TMPDIR/in-tmp.txt" && cat "$TMPDIR/in-tmp.txt" && echo "$TMPDIR"');
  const got = await done;
  assert.equal(got.outcome, 'passed', got.output);
  assert.equal(fs.readFileSync(path.join(copy, 'in-copy.txt'), 'utf8'), 'a\n');
  const lines = got.output.trim().split('\n');
  assert.equal(lines[0], 'b');
  assert.ok(lines[1].startsWith(`${fs.realpathSync.native(outDir)}${path.sep}`), lines[1]);
  assert.deepStrictEqual(fs.readdirSync(outDir), [], 'the temporary directory is gone');
});

test("a git repository's .git is not writable", DARWIN, async (t) => {
  if (!liveReady(t)) return;
  const { copy, done } = live('echo x > .git/config; echo "a=$?"; mkdir .git/hooks; echo "b=$?"; echo y > .git/new; echo "c=$?"; echo z > other.txt; echo "d=$?"', {
    before: (c) => { fs.mkdirSync(path.join(c, '.git')); fs.writeFileSync(path.join(c, '.git', 'HEAD'), 'ref: refs/heads/main\n'); },
  });
  const got = await done;
  assert.equal(got.outcome, 'passed', got.output);
  for (const code of ['a=1', 'b=1', 'c=1', 'd=0']) assert.ok(got.output.includes(code), `${code} in ${got.output}`);
  assert.deepStrictEqual(fs.readdirSync(path.join(copy, '.git')), ['HEAD']);
  assert.equal(fs.readFileSync(path.join(copy, 'other.txt'), 'utf8'), 'z\n');
});

test('an install command writes inside its package home and store but cannot remove, rename or replace them', DARWIN, async (t) => {
  if (!liveReady(t)) return;
  const dir = tempDir();
  const copy = path.join(dir, 'copy');
  fs.mkdirSync(copy);
  const outDir = path.join(dir, 'out');
  const pk = openPackages(path.join(dir, 'workers'));
  const target = path.join(dir, 'elsewhere');
  fs.mkdirSync(target);
  // a: the control, a write inside the home. b, c: renaming the home and the store away. d: removing the home once emptied.
  // f: renaming the folder that holds both. Each of b, c, d and f is the first half of putting a link where the home was;
  // the link itself is then made inside the home that is still there (a symlink in it is resolved, so never read outside).
  const command = [
    'echo in > "$PNPM_HOME/in.txt"; echo "a=$?"',
    'mv "$PNPM_HOME" "$PNPM_HOME.x"; echo "b=$?"',
    'mv "$pnpm_config_store_dir" "$pnpm_config_store_dir.x"; echo "c=$?"',
    'rm -rf "$PNPM_HOME"; echo "d=$?"',
    `ln -s "${target}" "$PNPM_HOME"; echo "e=$?"`,
    `mv "${pk.dir}" "${pk.dir}.x"; echo "f=$?"`,
  ].join('; ');
  const got = await runInstallCommand({
    command, workingCopy: copy, outDir, commandOutput: 20000, silence: 60, signal: new AbortController().signal,
    platform: 'darwin', env: process.env, packages: { store: pk.store, home: pk.home },
  }, { startProxy: async () => ({ port: 4567, url: 'http://127.0.0.1:4567', seen: () => [], close: async () => {} }) });
  assert.equal(got.outcome, 'passed', got.output);
  assert.match(got.output, /^a=0$/m, got.output);
  for (const code of ['b', 'c', 'd', 'f']) assert.match(got.output, new RegExp(`^${code}=1$`, 'm'), got.output);
  assert.ok(fs.lstatSync(path.join(pk.home, path.basename(target))).isSymbolicLink(), 'the link went inside the home');
  assert.ok(fs.lstatSync(pk.home).isDirectory(), 'the home is still the folder it was');
  assert.ok(fs.lstatSync(pk.store).isDirectory(), 'the store is still the folder it was');
  assert.equal(fs.existsSync(path.join(pk.home, 'in.txt')), false, 'rm -rf emptied the home, which the install may do');
  assert.equal(pk.close(), null);
});

test('a descendant that swaps a directory for a link while the temporary directory is removed deletes nothing outside', DARWIN, async (t) => {
  if (!liveReady(t)) return;
  const FILES = 3000;
  const dir = tempDir();
  const victim = path.join(dir, 'victim');
  fs.mkdirSync(victim);
  for (let i = 0; i < FILES; i++) fs.writeFileSync(path.join(victim, `f${i}`), 'x');
  // The command ends by itself and leaves a descendant. As soon as the removal has begun the descendant replaces the
  // directory it filled by a link to the victim, once, so a removal by path would follow it.
  const script = `
$|=1;
my $t=$ENV{TMPDIR}; my $v=${JSON.stringify(victim)};
my $direct = unlink("$v/f0");
mkdir "$t/d"; for my $j (0..${FILES - 1}){ open(F,">$t/d/f$j"); close F; } symlink $v,"$t/l";
print "direct deletes: ", $direct+0, "\\n";
if(fork()){ exit 0 } close STDIN; close STDOUT; close STDERR;
chdir $t; my $end=time+2;
while(time<$end){ my $gone=0; for my $j (0,1,10,100,1000,${FILES - 1}){ $gone=1 unless -e "$t/d/f$j"; } if($gone){ rename "d","e"; rename "l","d"; last; } }
`;
  for (let run = 0; run < 3; run++) {
    const { done } = live('/usr/bin/perl swap.pl', { before: (copy) => fs.writeFileSync(path.join(copy, 'swap.pl'), script) });
    const got = await done;
    assert.equal(got.outcome, 'passed', got.output);
    assert.match(got.output, /direct deletes: 0/, 'the control: the sandbox stops a direct delete');
  }
  await new Promise((resolve) => setTimeout(resolve, 2500));
  const lost = FILES - fs.readdirSync(victim).length;
  assert.equal(lost, 0, `${lost} of ${FILES} files outside were deleted`);
});
