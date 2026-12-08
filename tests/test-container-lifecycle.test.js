'use strict';

// The test container's `on` command (#6646), over the stateful fake of Docker, a real scratch repository and a
// scratch state folder. `proof` is a fake that records itself into `world.calls`.

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { EventEmitter } = require('events');
const { scratchDir } = require('./helpers/tmp-dir.js');
const { makeWorld, fakeClock, git, makeRepo } = require('./helpers/fake-docker-world.js');
const { contentHash } = require('../tools/test-container/image.js');
const { paths, emptyState, readState, writeState } = require('../tools/test-container-state.js');
const { routedTag, defaultGitBytes, runSetup } = require('../tools/test-container/setup.js');
const { on, off, status, formatDuration, formatVm, tailLines, localDate } = require('../tools/test-container-lifecycle.js');
const { run, resolveCheckout, proofRun, withStopSignals } = require('../tools/test-container.js');
const { slotLane, defaultSlotBase } = require('../plugin/bin/lib/suite-slot.js');

const SELF = 4242;
const OTHER = 9999;
const START = Date.parse('2026-12-06T10:00:00.000Z');
const TERMINAL = "test-container.js: `on` and `off` change every session's runs on this Mac, so only a person at a terminal runs them — nothing changed";
const CHANGED = 'test-container.js: the test container changed during the proof — nothing changed';

function collector(isTTY = true) {
  const chunks = [];
  return { isTTY, write(s) { chunks.push(String(s)); return true; }, text: () => chunks.join('') };
}

// A scratch repository, a scratch state folder, a world and a clock, and `go(over)` = one `on` call.
function makeCase({ routing = false, state = undefined, symlink = false, world: worldOpts = {} } = {}) {
  const { repo, dir } = makeRepo({ symlink });
  const sd = scratchDir('ct-on-state-', { realpath: true });
  const clock = fakeClock(START);
  const world = makeWorld({ clock, ...worldOpts });
  if (state !== undefined) fs.writeFileSync(paths(sd).state, state);
  else if (routing !== null) writeState({ ...emptyState(), routing: { on: routing, since: routing ? '2026-12-09' : null } }, sd);
  const c = { repo, dir, sd, world, clock, tag: () => routedTag(contentHash(dir)), proofResult: { code: 0, failed: 0 }, onProof: null };
  c.stdout = collector();
  c.stderr = collector();
  c.proof = async () => {
    world.calls.push('proof');
    if (c.onProof) c.onProof();
    return c.proofResult;
  };
  c.d = (over = {}) => ({
    docker: world.docker, gitBytes: defaultGitBytes, git: (args, cwd) => git(cwd, args), buildImage: world.buildImage, proof: c.proof,
    dir: sd, cwd: repo, env: {}, platform: 'darwin', pid: SELF, now: clock.now, sleep: clock.sleep, isAlive: (p) => p === OTHER,
    stdin: { isTTY: true }, stdout: c.stdout, stderr: c.stderr, resolveCheckout, ...over,
  });
  c.go = (over = {}, signal = undefined) => on(c.d(over), signal);
  c.bytes = () => fs.readFileSync(paths(sd).state, 'utf8');
  c.state = () => readState(sd);
  c.out = () => c.stdout.text();
  c.err = () => c.stderr.text();
  return c;
}

const ranDocker = (c) => c.world.calls.length > 0;

test('AC1.1: on without a terminal on standard input or standard output prints the terminal line, exits 1 and leaves state.json byte-identical', async () => {
  for (const over of [{ stdin: { isTTY: false } }, { stdout: collector(false) }]) {
    const c = makeCase();
    const before = c.bytes();
    const code = await c.go(over);
    assert.strictEqual(code, 1);
    assert.strictEqual(c.err(), `${TERMINAL}\n`);
    assert.deepStrictEqual(c.world.calls, []);
    assert.strictEqual(c.bytes(), before);
  }
});

test('AC2.1: on with the platform read as not darwin prints the macOS line and exits 1', async () => {
  const c = makeCase();
  assert.strictEqual(await c.go({ platform: 'linux' }), 1);
  assert.strictEqual(c.err(), 'test-container.js: the container saves CPU only on macOS — nothing changed\n');
  assert.ok(!ranDocker(c));
});

test('AC2.2: on with Docker not answering prints the Docker line and exits 1', async () => {
  const c = makeCase({ world: { dockerUp: false } });
  const before = c.bytes();
  assert.strictEqual(await c.go(), 1);
  assert.strictEqual(c.err(), 'test-container.js: Docker is not running — nothing changed\n');
  assert.strictEqual(c.bytes(), before);
  assert.ok(!c.world.calls.includes('proof'));
});

test('on with no docker binary prints the Docker line', async () => {
  const c = makeCase();
  assert.strictEqual(await c.go({ docker: () => ({ status: 1, stdout: '', stderr: '', errorCode: 'ENOENT' }) }), 1);
  assert.strictEqual(c.err(), 'test-container.js: Docker is not running — nothing changed\n');
});

test('AC3.1: on runs build, start container, read the VM, proof, write routing on, in this order', async () => {
  const c = makeCase();
  let insideProof = null;
  c.onProof = () => { insideProof = c.state().routing; };
  assert.strictEqual(await c.go(), 0);
  const tag = c.tag();
  assert.deepStrictEqual(c.world.calls.filter((x) => /^(build |run |proof$)/.test(x)), [`build ${tag}`, `run ${tag}`, 'proof']);
  const at = (x) => c.world.calls.lastIndexOf(x);
  const lastInfo = c.world.calls.slice(0, at('proof')).lastIndexOf('info');
  assert.ok(lastInfo > at(`run ${tag}`) && lastInfo < at('proof'), 'the VM is read after the container starts and before the proof');
  assert.deepStrictEqual(insideProof, { on: false, since: null });
  const s = c.state();
  const t = new Date(START);
  const pad = (v) => String(v).padStart(2, '0');
  assert.deepStrictEqual(s.routing, { on: true, since: `${t.getFullYear()}-${pad(t.getMonth() + 1)}-${pad(t.getDate())}` });
  assert.deepStrictEqual(s.docker, { cpus: 8, memBytes: 25159757824 });
  const hash = contentHash(c.dir).slice(0, 7);
  assert.deepStrictEqual(c.out().split('\n'), [
    `image      built from tools/test-container/ as on origin/main (${hash}), 0 s`,
    `container  ct-tests started, ${c.repo} mounted read-only`,
    'docker     8 CPUs and 25 GB for the VM',
    'proof      the whole suite passed in the container, read through the mount, 0 s',
    'this Mac now runs its test suite in the Linux test container',
    '',
  ]);
  assert.strictEqual(c.err(), '');
});

test('on with the image already built says so and still proves', async () => {
  const again = makeCase();
  again.world.images.add(again.tag());
  await again.go();
  assert.ok(again.out().includes('already built'));
  assert.ok(again.world.calls.includes('proof'));
});

test('AC3.2: when the proof run exits non-zero, state.json says routing off and the container and the image are removed', async () => {
  const c = makeCase();
  c.proofResult = { code: 1, failed: 3 };
  assert.strictEqual(await c.go(), 1);
  assert.strictEqual(c.err(), 'test-container.js: 3 tests failed in the container on this Mac — nothing changed\n');
  assert.strictEqual(c.world.container, null);
  assert.strictEqual(c.world.images.size, 0);
  const s = c.state();
  assert.strictEqual(s.routing.on, false);
  assert.strictEqual(s.image, null);
  assert.strictEqual(s.mount, null);
});

test('a failing proof removes only what this on made', async () => {
  const c = makeCase();
  await c.go(); // makes the image and container, routing on
  writeState({ ...c.state(), routing: { on: false, since: null } }, c.sd);
  c.world.calls.length = 0;
  c.proofResult = { code: 1, failed: 2 };
  assert.strictEqual(await c.go(), 1);
  assert.ok(c.world.container, 'the container stays');
  assert.ok(c.world.images.has(c.tag()), 'the image stays');
  assert.ok(!c.world.calls.some((x) => /^rmi? /.test(x)));
  assert.strictEqual(c.state().routing.on, false);
});

test('the proof runs with no set-up lock held, and routing is written under it', async () => {
  const c = makeCase();
  let lockInProof = null;
  c.onProof = () => { lockInProof = fs.existsSync(paths(c.sd).lock); };
  const real = fs.renameSync;
  const owners = [];
  fs.renameSync = (from, to) => {
    if (to === paths(c.sd).state) owners.push(JSON.parse(fs.readFileSync(paths(c.sd).lock, 'utf8')).pid);
    return real(from, to);
  };
  try {
    assert.strictEqual(await c.go(), 0);
  } finally {
    fs.renameSync = real;
  }
  assert.strictEqual(lockInProof, false);
  assert.strictEqual(owners.at(-1), SELF);
  assert.strictEqual(fs.existsSync(paths(c.sd).lock), false);
});

test('AC13.1: with no origin/main ref on prints the no-origin line, exits 1 and writes no state.json', async () => {
  const c = makeCase({ routing: null });
  git(c.repo, ['update-ref', '-d', 'refs/remotes/origin/main']);
  assert.strictEqual(await c.go(), 1);
  assert.strictEqual(c.err(), 'test-container.js: no origin/main to build the test image from — nothing changed\n');
  assert.strictEqual(fs.existsSync(paths(c.sd).state), false);
});

test('AC15.1: on run while routing is on prints the already-on line, exits 0 and leaves state.json byte-identical', async () => {
  const c = makeCase({ routing: true });
  const before = c.bytes();
  assert.strictEqual(await c.go(), 0);
  assert.strictEqual(c.out(), 'this Mac already runs its test suite in the Linux test container (since 2026-12-09)\n');
  assert.deepStrictEqual(c.world.calls, []);
  assert.strictEqual(c.bytes(), before);
});

test('AC16.1: with the container removed while the proof is under way, on prints the changed line, exits 1 and leaves routing as it found it', async () => {
  const gone = makeCase();
  gone.onProof = () => { gone.world.container = null; };
  gone.proofResult = { code: 137, failed: null };
  assert.strictEqual(await gone.go(), 1);
  assert.strictEqual(gone.err(), `${CHANGED}\n`);
  assert.ok(!gone.world.calls.some((x) => /^rmi? /.test(x)));
  assert.strictEqual(gone.state().routing.on, false);

  const replaced = makeCase();
  replaced.onProof = () => { replaced.world.container = { ...replaced.world.container, id: 'another-id' }; };
  replaced.proofResult = { code: 0, failed: 0 };
  assert.strictEqual(await replaced.go(), 1);
  assert.strictEqual(replaced.err(), `${CHANGED}\n`);
  assert.ok(!replaced.world.calls.some((x) => /^rmi? /.test(x)));
  assert.strictEqual(replaced.state().routing.on, false);

  const reimaged = makeCase();
  reimaged.onProof = () => { reimaged.world.container = { ...reimaged.world.container, image: 'ct-tests:other' }; };
  assert.strictEqual(await reimaged.go(), 1);
  assert.strictEqual(reimaged.err(), `${CHANGED}\n`);
});

test('AC17.1: when on\'s set-up ends with a failed build, on prints at most 10 lines of its output and the did-not-build line, runs no proof, leaves routing off and exits 1', async () => {
  const c = makeCase();
  const lines = Array.from({ length: 14 }, (_, i) => `build line ${i + 1}`);
  c.world.build = { status: 1, output: `${lines.join('\n')}\n`, hold: false };
  assert.strictEqual(await c.go(), 1);
  assert.strictEqual(c.err(), `${lines.slice(4).join('\n')}\ntest-container.js: main's test image did not build — nothing changed\n`);
  assert.ok(!c.world.calls.includes('proof'));
  assert.strictEqual(c.state().routing.on, false);
  assert.strictEqual(c.out(), '');
});

test('Review Focus 4: on in a checkout that differs from origin/main, or outside the main checkout, refuses with one line', async () => {
  const differs = makeCase();
  fs.writeFileSync(path.join(differs.dir, 'extra.txt'), 'x\n');
  assert.strictEqual(await differs.go(), 1);
  assert.strictEqual(differs.err(), "test-container.js: this checkout's tools/test-container/ is not what origin/main holds — nothing changed\n");
  assert.ok(!differs.world.calls.some((x) => /^build /.test(x)));

  const outside = makeCase();
  const elsewhere = scratchDir('ct-on-elsewhere-', { realpath: true });
  const git2 = (args) => (args.includes('--git-common-dir') ? path.join(elsewhere, '.git') : outside.repo);
  assert.strictEqual(await outside.go({ git: git2 }), 1);
  assert.strictEqual(outside.err(), "test-container.js: this checkout is outside the repository's main checkout — nothing changed\n");
  assert.ok(!outside.world.calls.some((x) => /^build /.test(x)));

  const broken = makeCase();
  assert.strictEqual(await broken.go({ git: () => { throw new Error('no git here'); } }), 1);
  assert.strictEqual(broken.err(), 'test-container.js: cannot resolve this git checkout (no git here) — nothing changed\n');
});

test('Review Focus 5: a proof that ends non-zero with no summary on an unchanged container', async () => {
  const c = makeCase();
  c.proofResult = { code: 137, failed: null };
  assert.strictEqual(await c.go(), 1);
  assert.strictEqual(c.err(), 'test-container.js: the proof run ended without a summary (exit 137) — nothing changed\n');
  assert.strictEqual(c.world.container, null);
  assert.strictEqual(c.world.images.size, 0);
  assert.strictEqual(c.state().routing.on, false);
});

test('Review Focus 1: on with a state.json it cannot read refuses and leaves it', async () => {
  const c = makeCase({ state: 'not json' });
  assert.strictEqual(await c.go(), 1);
  assert.strictEqual(c.err(), 'test-container.js: state.json has a format this checkout does not know — nothing changed\n');
  assert.strictEqual(c.bytes(), 'not json');
  assert.deepStrictEqual(c.world.calls, []);
});

test('a lock that cannot be taken after the proof leaves what on made and exits 1', async () => {
  const c = makeCase();
  c.onProof = () => fs.writeFileSync(paths(c.sd).lock, JSON.stringify({ pid: OTHER, at: new Date(START).toISOString() }));
  assert.strictEqual(await c.go(), 1);
  assert.strictEqual(c.err(), `test-container.js: the set-up lock is held by process ${OTHER} — nothing changed\n`);
  assert.ok(!c.world.calls.some((x) => /^rmi? /.test(x)));
  assert.ok(c.world.container && c.world.images.has(c.tag()));
  assert.strictEqual(c.state().routing.on, false);
  assert.strictEqual(JSON.parse(fs.readFileSync(paths(c.sd).lock, 'utf8')).pid, OTHER);
});

test('since is set only by an on that switches routing from off to on', async () => {
  const c = makeCase();
  c.onProof = () => writeState({ ...c.state(), routing: { on: true, since: '2026-12-01' } }, c.sd);
  assert.strictEqual(await c.go(), 0);
  assert.strictEqual(c.state().routing.since, '2026-12-01');
  assert.deepStrictEqual(c.state().docker, { cpus: 8, memBytes: 25159757824 });
});

test('a docker that stops answering during the set-up ends on with the Docker line and no proof', async () => {
  const c = makeCase();
  c.world.before('image inspect', () => { c.world.dockerUp = false; });
  assert.strictEqual(await c.go(), 1);
  assert.strictEqual(c.err(), 'test-container.js: Docker is not running — nothing changed\n');
  assert.ok(!c.world.calls.includes('proof'));
  assert.strictEqual(c.state().routing.on, false);
});

test('a set-up that cannot start the container ends on with the start line and no proof', async () => {
  const c = makeCase();
  const docker = (args) => (args[0] === 'run' ? { status: 1, stdout: '', stderr: 'no space left' } : c.world.docker(args));
  assert.strictEqual(await c.go({ docker }), 1);
  assert.strictEqual(c.err(), 'test-container.js: the test container did not start (no space left) — nothing changed\n');
  assert.ok(!c.world.calls.includes('proof'));
});

test('an abort during the proof returns 1 and writes nothing', async () => {
  const c = makeCase();
  const ctl = new AbortController();
  c.onProof = () => ctl.abort();
  let afterSetup = null;
  const proof = c.proof;
  c.proof = async () => { afterSetup = c.bytes(); return proof(); };
  assert.strictEqual(await c.go({ proof: (...a) => c.proof(...a) }, ctl.signal), 1);
  assert.strictEqual(c.bytes(), afterSetup, 'nothing written after the proof');
  assert.strictEqual(c.err(), '');
  assert.ok(!c.out().includes('this Mac now runs'));
});

test('a rejected proof counts as a failed run without a summary, unless the abort flag is set', async () => {
  const c = makeCase();
  assert.strictEqual(await c.go({ proof: async () => { throw new Error('spawn blew up'); } }), 1);
  assert.strictEqual(c.err(), 'test-container.js: the proof run ended without a summary (exit 1) — nothing changed\n');

  const aborted = makeCase();
  const ctl = new AbortController();
  const code = await aborted.go({ proof: async () => { ctl.abort(); throw new Error('killed'); } }, ctl.signal);
  assert.strictEqual(code, 1);
  assert.strictEqual(aborted.err(), '');
  assert.strictEqual(aborted.state().routing.on, false);
  assert.ok(aborted.world.container, 'nothing removed');
});

test('run(["on"]) dispatches through the stop signals and leaves no listener', async () => {
  const c = makeCase();
  const proc = new EventEmitter();
  const stderr = collector();
  // `on` writes its refusal while it runs inside the stop wiring: the handlers are on at that moment.
  const during = [];
  const write = stderr.write.bind(stderr);
  stderr.write = (chunk) => { during.push([proc.listenerCount('SIGINT'), proc.listenerCount('SIGTERM')]); return write(chunk); };
  const code = await run(['on'], { ...c.d({ stderr, stdin: { isTTY: false } }), proc });
  assert.strictEqual(code, 1);
  assert.strictEqual(stderr.text(), `${TERMINAL}\n`);
  assert.deepStrictEqual(during, [[1, 1]]);
  assert.strictEqual(proc.listenerCount('SIGINT'), 0);
  assert.strictEqual(proc.listenerCount('SIGTERM'), 0);
});

test('formatDuration, formatVm, tailLines and localDate give the scene-line forms', () => {
  assert.strictEqual(formatDuration(42000), '42 s');
  assert.strictEqual(formatDuration(41600), '42 s');
  assert.strictEqual(formatDuration(130000), '2 min 10 s');
  assert.strictEqual(formatDuration(60000), '1 min 0 s');
  assert.strictEqual(formatVm({ cpus: 8, memBytes: 25159757824 }), '8 CPUs and 25 GB');
  assert.deepStrictEqual(tailLines('a\n\nb\n  \nc\n', 2), ['b', 'c']);
  assert.deepStrictEqual(tailLines('a\r\nb\r\n'), ['a', 'b']);
  const ms = new Date(2026, 0, 5, 23, 30).getTime();
  assert.strictEqual(localDate(ms), '2026-01-05');
});

// ---- proofRun ----

function fakeSpawnRun(events, { code = 0, stdoutChunks = [] } = {}) {
  const spawns = [];
  const spawnRun = (cmd, args, opts) => {
    events.push('spawn');
    const child = new EventEmitter();
    child.stdin = Object.assign(new EventEmitter(), { write: () => true, end() {} });
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.kills = [];
    child.kill = (sig) => { child.kills.push(sig); setImmediate(() => child.emit('close', null, sig)); return true; };
    spawns.push({ cmd, args, opts, child });
    setImmediate(() => {
      for (const chunk of stdoutChunks) child.stdout.emit('data', Buffer.from(chunk));
      child.emit('close', code, null);
    });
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

test('proofRun runs docker exec with the entry process and --full, passes env names by name, and reads the failure count', async () => {
  const events = [];
  const root = path.join(os.tmpdir(), 'a root');
  const stdout = collector();
  const spawnRun = fakeSpawnRun(events, { code: 1, stdoutChunks: ['ok 1 - a\n', '# fail 3\n'] });
  const slot = recordingSlot(events);
  const env = { GH_TOKEN: 'secret-token', CT_TEST_SUITE_SLOT_DIR: scratchDir('ct proof slots ') };
  const d = { platform: 'darwin', env, stdout, stderr: collector(), spawnRun, slot, pid: SELF, now: () => 0, isAlive: () => true };
  const r = await proofRun({ root, env, d, signal: new AbortController().signal });
  assert.deepStrictEqual(r, { code: 1, failed: 3 });
  assert.deepStrictEqual(spawnRun.spawns[0].args, [
    'exec', '-i', '-w', root, '-e', 'CT_TEST_IN_CONTAINER=1', '-e', 'GH_TOKEN', 'ct-tests', 'node',
    path.join(root, 'tools', 'test-container', 'entry.js'), '--full',
  ]);
  assert.strictEqual(spawnRun.spawns[0].cmd, 'docker');
  assert.strictEqual(spawnRun.spawns[0].opts.stdio[1], 'pipe');
  assert.strictEqual(stdout.text(), 'ok 1 - a\n# fail 3\n');
  assert.deepStrictEqual(events, ['acquire', 'spawn', 'release']);
  assert.strictEqual(slot.acquired[0].dir, slotLane(defaultSlotBase(env, os.tmpdir()), 'full').dir);
});

test('proofRun takes no slot off darwin or with one held, reports a missing summary as null, and keeps only the last 8 KB', async () => {
  const events = [];
  const big = `${'x'.repeat(9000)}\n# fail 7\n`;
  const noSummary = fakeSpawnRun(events, { code: 137, stdoutChunks: ['# fail 7\n', 'y'.repeat(9000)] });
  const slot = recordingSlot(events);
  const base = { stdout: collector(), stderr: collector(), slot, pid: SELF, now: () => 0, isAlive: () => true };
  const linux = await proofRun({ root: '/r', env: {}, d: { ...base, platform: 'linux', env: {}, spawnRun: noSummary }, signal: new AbortController().signal });
  assert.deepStrictEqual(linux, { code: 137, failed: null }, 'the summary scrolled out of the kept tail');
  const held = await proofRun({ root: '/r', env: { CT_TEST_SUITE_SLOT_HELD: '1' }, d: { ...base, platform: 'darwin', env: {}, spawnRun: fakeSpawnRun(events, { stdoutChunks: [big] }) }, signal: new AbortController().signal });
  assert.deepStrictEqual(held, { code: 0, failed: 7 });
  assert.deepStrictEqual(slot.acquired, []);
});

test('proofRun kills the Docker client when its signal aborts and releases the slot', async () => {
  const events = [];
  // a client that stays open until it is killed
  const holding = (cmd, args, opts) => {
    const child = new EventEmitter();
    child.stdin = Object.assign(new EventEmitter(), { write: () => true, end() {} });
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.kills = [];
    child.kill = (sig) => { child.kills.push(sig); setImmediate(() => child.emit('close', null, sig)); return true; };
    holding.child = child;
    return child;
  };
  const slot = recordingSlot(events);
  const ctl = new AbortController();
  const d = { platform: 'darwin', env: { CT_TEST_SUITE_SLOT_DIR: scratchDir('ct proof slots ') }, stdout: collector(), stderr: collector(), spawnRun: holding, slot, pid: SELF, now: () => 0, isAlive: () => true };
  const pending = proofRun({ root: '/r', env: d.env, d, signal: ctl.signal });
  ctl.abort();
  const r = await pending;
  assert.deepStrictEqual(holding.child.kills, ['SIGTERM']);
  assert.deepStrictEqual(r, { code: 1, failed: null });
  assert.deepStrictEqual(events.filter((e) => e === 'acquire' || e === 'release'), ['acquire', 'release']);
});

test('a state.json that turned unreadable during the proof is left alone', async () => {
  const c = makeCase();
  const written = '{"v":2}\n';
  c.onProof = () => fs.writeFileSync(paths(c.sd).state, written);
  assert.strictEqual(await c.go(), 1);
  assert.strictEqual(c.err(), 'test-container.js: state.json has a format this checkout does not know — nothing changed\n');
  assert.strictEqual(c.bytes(), written);
  assert.ok(!c.world.calls.some((x) => /^rmi? /.test(x)));
  assert.strictEqual(fs.existsSync(paths(c.sd).lock), false);
});

// ---- fix round 1 ----

test('a failing proof records an image removal that failed as still there, and the container removal as done', async () => {
  const c = makeCase();
  c.proofResult = { code: 1, failed: 2 };
  const docker = (args) => (args[0] === 'rmi' ? { status: 1, stdout: '', stderr: 'image is in use' } : c.world.docker(args));
  assert.strictEqual(await c.go({ docker }), 1);
  assert.strictEqual(c.world.container, null);
  assert.ok(c.world.images.has(c.tag()), 'the image is still there');
  const s = c.state();
  assert.strictEqual(s.mount, null);
  assert.strictEqual(s.image.hash, contentHash(c.dir));

  const kept = makeCase();
  kept.proofResult = { code: 1, failed: 2 };
  const stubborn = (args) => (args[0] === 'rm' ? { status: 1, stdout: '', stderr: 'busy' } : kept.world.docker(args));
  assert.strictEqual(await kept.go({ docker: stubborn }), 1);
  assert.ok(kept.world.container);
  assert.ok(kept.state().mount, 'the mount stays recorded while the container is there');
  assert.strictEqual(kept.state().image, null);
});

test('with Docker not answering when the lock is taken after the proof, on says so and removes nothing', async () => {
  const c = makeCase();
  c.onProof = () => { c.world.dockerUp = false; };
  c.proofResult = { code: 1, failed: 4 };
  assert.strictEqual(await c.go(), 1);
  assert.strictEqual(c.err(), 'test-container.js: Docker is not running — nothing changed\n');
  assert.ok(!c.world.calls.some((x) => /^rmi? /.test(x)));
  assert.strictEqual(c.state().routing.on, false);
});

test('with the set-up lock held by a live process when on starts, on prints the lock-held line and builds nothing', async () => {
  const c = makeCase();
  fs.writeFileSync(paths(c.sd).lock, JSON.stringify({ pid: OTHER, at: new Date(START).toISOString() }));
  assert.strictEqual(await c.go(), 1);
  assert.strictEqual(c.err(), `test-container.js: the set-up lock is held by process ${OTHER} — nothing changed\n`);
  assert.ok(!c.world.calls.some((x) => /^(build|run) /.test(x)));
  assert.ok(!c.world.calls.includes('proof'));
});

test('on with the image built and the container running prints the already-running line and proves', async () => {
  const c = makeCase();
  await c.go();
  writeState({ ...c.state(), routing: { on: false, since: null } }, c.sd);
  c.stdout = collector();
  c.world.calls.length = 0;
  assert.strictEqual(await c.go(), 0);
  const lines = c.out().split('\n');
  assert.strictEqual(lines[0], `image      ${contentHash(c.dir).slice(0, 7)}, tools/test-container/ as on origin/main, already built`);
  assert.strictEqual(lines[1], `container  ct-tests already running, ${c.repo} mounted read-only`);
  assert.ok(c.world.calls.includes('proof'));
});

test('with Docker failing at the VM read after the set-up, on prints the Docker line, runs no proof and leaves the container', async () => {
  const c = makeCase();
  let reads = 0;
  const docker = (args) => {
    if (args[0] === 'info' && args.some((a) => a.includes('NCPU')) && (reads += 1) === 2) return { status: 1, stdout: '', stderr: 'gone' };
    return c.world.docker(args);
  };
  assert.strictEqual(await c.go({ docker }), 1);
  assert.strictEqual(c.err(), 'test-container.js: Docker is not running — nothing changed\n');
  assert.ok(!c.world.calls.includes('proof'));
  assert.ok(c.world.container);
});

test('withStopSignals ends with no listener after a suspend that is never resumed, and suspend and resume are idempotent', async () => {
  const proc = new EventEmitter();
  const count = () => proc.listenerCount('SIGINT') + proc.listenerCount('SIGTERM');
  const code = await withStopSignals({ proc }, async (signal, stops) => {
    assert.strictEqual(count(), 2);
    stops.suspend();
    stops.suspend();
    assert.strictEqual(count(), 0);
    stops.resume();
    stops.resume();
    assert.strictEqual(count(), 2);
    stops.suspend();
    return 5;
  });
  assert.strictEqual(code, 5);
  assert.strictEqual(count(), 0);
});

test('proofRun takes the slot with the stop handlers off, has them back when the client starts, and an abort set by then starts no client', async () => {
  const proc = new EventEmitter();
  const events = [];
  const seen = {};
  const slot = recordingSlot(events);
  const acquire = slot.acquireSlot;
  slot.acquireSlot = (opts) => { seen.during = [proc.listenerCount('SIGINT'), proc.listenerCount('SIGTERM')]; return acquire(opts); };
  const spawnRun = (cmd, args, opts) => {
    seen.atStart = [proc.listenerCount('SIGINT'), proc.listenerCount('SIGTERM')];
    return fakeSpawnRun(events, { code: 0, stdoutChunks: ['# fail 0\n'] })(cmd, args, opts);
  };
  const env = { CT_TEST_SUITE_SLOT_DIR: scratchDir('ct proof slots ') };
  const d = { platform: 'darwin', env, proc, stdout: collector(), stderr: collector(), spawnRun, slot, pid: SELF, now: () => 0, isAlive: () => true };
  const r = await withStopSignals(d, (signal, stops) => proofRun({ root: '/r', env, d, signal, stops }));
  assert.deepStrictEqual(r, { code: 0, failed: 0 });
  assert.deepStrictEqual(seen.during, [0, 0]);
  assert.deepStrictEqual(seen.atStart, [1, 1]);
  assert.strictEqual(proc.listenerCount('SIGINT') + proc.listenerCount('SIGTERM'), 0);

  const events2 = [];
  const ctl = new AbortController();
  const slot2 = recordingSlot(events2);
  slot2.acquireSlot = (opts) => { events2.push('acquire'); ctl.abort(); return `${opts.dir}/lock`; };
  const spawn2 = fakeSpawnRun(events2);
  const d2 = { ...d, spawnRun: spawn2, slot: slot2 };
  assert.deepStrictEqual(await proofRun({ root: '/r', env, d: d2, signal: ctl.signal }), { code: 1, failed: null });
  assert.deepStrictEqual(events2, ['acquire', 'release']);
  assert.deepStrictEqual(spawn2.spawns, []);
});

// ---- off ----

const CLOSING = 'this Mac runs every test on macOS again; the container and its image are removed';
const CLOSING_NO_DOCKER = 'this Mac runs every test on macOS again; Docker is not running, so the container and its image were not removed — run off again when it is';
const runAt = (worktree, pid = 4711) => `${pid}               node /w/${worktree}/tools/test-container/entry.js a.test.js`;

// A case whose state says routing is on, with the image and container the set-up step would have made.
function makeRoutedCase(opts = {}) {
  const c = makeCase({ routing: true, ...opts });
  const tag = c.tag();
  c.world.images.add(tag);
  c.world.container = { id: 'fakeid1', image: tag, running: true, mount: { src: c.repo, dst: c.repo, rw: false } };
  writeState({
    ...c.state(), image: { hash: contentHash(c.dir), builtAt: '2026-04-22T01:48:20.724354564Z' }, mount: c.repo,
    docker: { cpus: 8, memBytes: 25159757824 },
  }, c.sd);
  c.goOff = (over = {}, signal = undefined) => off(c.d(over), signal);
  return c;
}

test('AC1.1: off without a terminal prints the terminal line, exits 1 and leaves state.json byte-identical', async () => {
  for (const over of [{ stdin: { isTTY: false } }, { stdout: collector(false) }]) {
    const c = makeRoutedCase();
    const before = c.bytes();
    assert.strictEqual(await c.goOff(over), 1);
    assert.strictEqual(c.err(), `${TERMINAL}\n`);
    assert.deepStrictEqual(c.world.calls, []);
    assert.strictEqual(c.bytes(), before);
  }
});

test('off with a state.json it cannot read refuses and leaves it', async () => {
  const c = makeRoutedCase();
  fs.writeFileSync(paths(c.sd).state, 'not json');
  assert.strictEqual(await c.goOff(), 1);
  assert.strictEqual(c.err(), 'test-container.js: state.json has a format this checkout does not know — nothing changed\n');
  assert.strictEqual(c.bytes(), 'not json');
  assert.deepStrictEqual(c.world.calls, []);
});

test('off waits for the run inside, names its worktree, removes the container and the image, and writes routing off', async () => {
  const c = makeRoutedCase();
  c.world.runs = [runAt('engine-answers')];
  let tops = 0;
  c.world.before('top', () => { tops += 1; if (tops === 2) c.world.runs.length = 0; });
  assert.strictEqual(await c.goOff(), 0);
  assert.strictEqual(c.out(), `waiting for 1 run inside the container (engine-answers) … done\n${CLOSING}\n`);
  assert.strictEqual(c.err(), '');
  assert.deepStrictEqual(c.world.calls.slice(-2), ['rm ct-tests', `rmi ${c.tag()}`]);
  assert.strictEqual(c.world.container, null);
  assert.strictEqual(c.world.images.size, 0);
  const s = c.state();
  assert.deepStrictEqual(s.routing, { on: false, since: null });
  assert.strictEqual(s.image, null);
  assert.strictEqual(s.mount, null);
  assert.strictEqual(s.docker, null);
  assert.strictEqual(fs.existsSync(paths(c.sd).lock), false);
});

test('off removes every ct-tests image the listing shows, not only the one in state.json', async () => {
  const c = makeRoutedCase();
  c.world.images.add('ct-tests:older');
  assert.strictEqual(await c.goOff(), 0);
  assert.strictEqual(c.world.images.size, 0);
});

test('off with two runs of two worktrees prints both, and after 10 minutes removes the container anyway', async () => {
  const c = makeRoutedCase();
  c.world.runs = [runAt('a', 1), runAt('b', 2), runAt('a', 3)];
  assert.strictEqual(await c.goOff(), 0);
  assert.strictEqual(c.out(), `waiting for 3 runs inside the container (a, b) … still inside after 10 minutes\n${CLOSING}\n`);
  assert.strictEqual(c.world.container, null);
  assert.strictEqual(c.state().routing.on, false);
});

test('AC10.1: off during a build ends the build, and a set-up that then gets the lock does nothing', async () => {
  const c = makeCase({ routing: true });
  c.world.build = { status: 0, output: 'building\n', hold: true };
  const ctlA = new AbortController();
  let building;
  const started = new Promise((resolve) => { building = resolve; });
  c.world.before('build', () => building());
  const stateBefore = c.bytes();
  const deps = { docker: c.world.docker, gitBytes: defaultGitBytes, buildImage: c.world.buildImage, dir: c.sd, pid: OTHER, now: c.clock.now, sleep: c.clock.sleep, isAlive: (p) => p === OTHER, signal: ctlA.signal };
  const setup = runSetup({ root: c.repo, main: c.repo }, deps);
  let afterSetup = null;
  setup.then(() => { afterSetup = c.bytes(); });
  await started;
  assert.ok(c.world.calls.includes(`build ${c.tag()}`));
  const kills = [];
  const code = await off(c.d({
    commandOf: () => 'node tools/test-container.js setup',
    kill: (pid, sig) => { kills.push([pid, sig]); ctlA.abort(); },
  }));
  assert.strictEqual(code, 0);
  assert.deepStrictEqual(kills, [[OTHER, 'SIGTERM']]);
  const ended = await setup;
  assert.strictEqual(ended.result, 'aborted');
  assert.strictEqual(ended.written, false);
  assert.strictEqual(afterSetup, stateBefore, 'the aborted set-up wrote nothing');
  assert.deepStrictEqual(c.state().routing, { on: false, since: null });
  const again = await runSetup({ root: c.repo, main: c.repo }, { ...deps, signal: undefined });
  assert.strictEqual(again.result, 'routing-off');
  assert.strictEqual(c.world.calls.filter((x) => x.startsWith('build ')).length, 1);
});

test('Review Focus 2: off never signals a lock owner that is not a test-container process', async () => {
  const c = makeRoutedCase();
  fs.writeFileSync(paths(c.sd).lock, JSON.stringify({ pid: OTHER, at: new Date(START).toISOString() }));
  const before = c.bytes();
  const kills = [];
  assert.strictEqual(await c.goOff({ commandOf: () => '/usr/bin/some-daemon', kill: (...a) => kills.push(a) }), 1);
  assert.deepStrictEqual(kills, []);
  assert.strictEqual(c.err(), `test-container.js: the set-up lock names process ${OTHER}, which is not a test-container process — remove ${paths(c.sd).lock} and run off again\n`);
  assert.strictEqual(c.out(), '');
  assert.strictEqual(c.bytes(), before);
  assert.ok(c.world.container, 'nothing removed');
});

// A reused pid: its command line mentions the file, but it is not node running it.
const MENTIONS_ONLY = ['vim tools/test-container.js', 'grep -rn test-container.js tools', 'node /x/node_modules/eslint/bin/eslint.js tools/test-container.js'];

test('off never signals a lock owner whose command only mentions test-container.js', async () => {
  for (const command of MENTIONS_ONLY) {
    const c = makeRoutedCase();
    fs.writeFileSync(paths(c.sd).lock, JSON.stringify({ pid: OTHER, at: new Date(START).toISOString() }));
    const kills = [];
    assert.strictEqual(await c.goOff({ commandOf: () => command, kill: (...a) => kills.push(a) }), 1, command);
    assert.deepStrictEqual(kills, [], command);
    assert.strictEqual(c.err(), `test-container.js: the set-up lock names process ${OTHER}, which is not a test-container process — remove ${paths(c.sd).lock} and run off again\n`, command);
  }
});

test('off signals node running test-container.js from a checkout path that holds a space, and with a node flag before the script', async () => {
  for (const command of ['/opt/homebrew/bin/node /Users/x/Code Workspaces/ct/tools/test-container.js setup', 'node --max-old-space-size=4096 tools/test-container.js on']) {
    const c = makeRoutedCase();
    fs.writeFileSync(paths(c.sd).lock, JSON.stringify({ pid: OTHER, at: new Date(START).toISOString() }));
    const kills = [];
    assert.strictEqual(await c.goOff({ commandOf: () => command, kill: (...a) => kills.push(a) }), 1, command);
    assert.deepStrictEqual(kills, [[OTHER, 'SIGTERM']], command);
  }
});

test('off signals a test-container owner once, and says the set-up did not stop when it stays after the wait', async () => {
  const c = makeRoutedCase();
  fs.writeFileSync(paths(c.sd).lock, JSON.stringify({ pid: OTHER, at: new Date(START).toISOString() }));
  const before = c.bytes();
  const kills = [];
  assert.strictEqual(await c.goOff({ commandOf: () => 'node /x/tools/test-container.js setup', kill: (...a) => kills.push(a) }), 1);
  assert.deepStrictEqual(kills, [[OTHER, 'SIGTERM']]);
  assert.strictEqual(c.err(), `test-container.js: the set-up step (process ${OTHER}) did not stop — nothing changed\n`);
  assert.strictEqual(c.bytes(), before);
});

test('off ignores a lock owner that ended between the read and the signal', async () => {
  const c = makeRoutedCase();
  fs.writeFileSync(paths(c.sd).lock, JSON.stringify({ pid: OTHER, at: new Date(START).toISOString() }));
  const kill = () => {
    fs.unlinkSync(paths(c.sd).lock);
    throw Object.assign(new Error('no such process'), { code: 'ESRCH' });
  };
  assert.strictEqual(await c.goOff({ commandOf: () => 'node tools/test-container.js on', kill }), 0);
  assert.strictEqual(c.state().routing.on, false);
});

test('an abort flag set during the wait for the runs returns 1 and writes nothing more', async () => {
  const c = makeRoutedCase();
  c.world.runs = [runAt('a')];
  const ctl = new AbortController();
  c.world.before('top', () => ctl.abort());
  assert.strictEqual(await c.goOff({}, ctl.signal), 1);
  assert.strictEqual(c.out(), 'waiting for 1 run inside the container (a) …');
  assert.deepStrictEqual(c.state().routing, { on: false, since: null });
  assert.strictEqual(c.state().mount, c.repo);
  assert.strictEqual(c.state().image.hash, contentHash(c.dir));
  assert.ok(c.world.container);
  assert.ok(!c.world.calls.some((x) => /^rmi? /.test(x)));
});

test('Review Focus 3: off with Docker not running writes routing off and says what was left', async () => {
  const c = makeRoutedCase();
  c.world.dockerUp = false;
  assert.strictEqual(await c.goOff(), 0);
  assert.strictEqual(c.out(), `${CLOSING_NO_DOCKER}\n`);
  assert.ok(!c.world.calls.some((x) => /^rmi? /.test(x)));
  const s = c.state();
  assert.deepStrictEqual(s.routing, { on: false, since: null });
  assert.strictEqual(s.image.hash, contentHash(c.dir), 'the image stays recorded');
  assert.strictEqual(s.mount, c.repo);

  c.world.dockerUp = true;
  c.stdout = collector();
  assert.strictEqual(await c.goOff(), 0);
  assert.strictEqual(c.out(), `${CLOSING}\n`);
  assert.strictEqual(c.world.container, null);
  assert.strictEqual(c.world.images.size, 0);
  assert.strictEqual(c.state().image, null);
});

test('off with nothing to remove and routing already off still exits 0', async () => {
  const c = makeCase({ routing: null });
  assert.strictEqual(await off(c.d()), 0);
  assert.strictEqual(c.out(), `${CLOSING}\n`);
  assert.deepStrictEqual(c.state().routing, { on: false, since: null });
  assert.ok(!c.world.calls.some((x) => /^rmi? /.test(x)));
});

test('off that cannot remove an image records routing off with the container gone and the image kept, and exits 0', async () => {
  const c = makeRoutedCase();
  const docker = (args) => (args[0] === 'rmi' ? { status: 1, stdout: '', stderr: 'image is in use' } : c.world.docker(args));
  assert.strictEqual(await c.goOff({ docker }), 0);
  assert.strictEqual(c.err(), `test-container.js: could not remove the test image ${c.tag()} (image is in use) — routing is off; run off again to remove it\n`);
  assert.strictEqual(c.world.container, null);
  const s = c.state();
  assert.strictEqual(s.routing.on, false);
  assert.strictEqual(s.mount, null);
  assert.strictEqual(s.docker, null);
  assert.strictEqual(s.image.hash, contentHash(c.dir), 'the image stays recorded');
});

test('routing is already off in state.json while off waits for the runs inside', async () => {
  const c = makeRoutedCase();
  c.world.runs = [runAt('a')];
  const seen = [];
  let tops = 0;
  c.world.before('top', () => { tops += 1; if (tops === 2) c.world.runs.length = 0; });
  const sleep = (ms) => { seen.push(c.state().routing); return c.clock.sleep(ms); };
  assert.strictEqual(await c.goOff({ sleep }), 0);
  assert.deepStrictEqual(seen, [{ on: false, since: null }]);
});

test('off ends with exit 1 and nothing more when the abort comes inside the first sleep of the lock wait, and signals no later owner', async () => {
  const c = makeRoutedCase();
  const THIRD = 7777;
  fs.writeFileSync(paths(c.sd).lock, JSON.stringify({ pid: OTHER, at: new Date(START).toISOString() }));
  const before = c.bytes();
  const ctl = new AbortController();
  const kills = [];
  const sleep = (ms) => {
    ctl.abort();
    fs.writeFileSync(paths(c.sd).lock, JSON.stringify({ pid: THIRD, at: new Date(START).toISOString() }));
    return c.clock.sleep(ms);
  };
  const code = await c.goOff({
    sleep, isAlive: (p) => p === OTHER || p === THIRD, commandOf: () => 'node tools/test-container.js setup', kill: (...a) => kills.push(a),
  }, ctl.signal);
  assert.strictEqual(code, 1);
  assert.deepStrictEqual(kills, [[OTHER, 'SIGTERM']]);
  assert.strictEqual(c.bytes(), before);
  assert.strictEqual(c.out(), '');
  assert.strictEqual(c.err(), '');
});

test('off neither signals nor calls foreign an owner whose command could not be read', async () => {
  const c = makeRoutedCase();
  fs.writeFileSync(paths(c.sd).lock, JSON.stringify({ pid: OTHER, at: new Date(START).toISOString() }));
  const before = c.bytes();
  const kills = [];
  assert.strictEqual(await c.goOff({ commandOf: () => '', kill: (...a) => kills.push(a) }), 1);
  assert.deepStrictEqual(kills, []);
  assert.strictEqual(c.err(), `test-container.js: the set-up lock is held by process ${OTHER}, whose command could not be read — nothing changed; run off again\n`);
  assert.strictEqual(c.bytes(), before);
});

test('a foreign owner replaced during the wait by a test-container owner that stays gets the did-not-stop line, and only the second is signalled', async () => {
  const c = makeRoutedCase();
  const SECOND = 7777;
  fs.writeFileSync(paths(c.sd).lock, JSON.stringify({ pid: OTHER, at: new Date(START).toISOString() }));
  let swapped = false;
  const sleep = (ms) => {
    if (!swapped) {
      swapped = true;
      fs.writeFileSync(paths(c.sd).lock, JSON.stringify({ pid: SECOND, at: new Date(START).toISOString() }));
    }
    return c.clock.sleep(ms);
  };
  const kills = [];
  const commandOf = (pid) => (pid === OTHER ? '/usr/bin/some-daemon' : 'node tools/test-container.js on');
  assert.strictEqual(await c.goOff({ sleep, commandOf, isAlive: (p) => p === OTHER || p === SECOND, kill: (...a) => kills.push(a) }), 1);
  assert.deepStrictEqual(kills, [[SECOND, 'SIGTERM']]);
  assert.strictEqual(c.err(), `test-container.js: the set-up step (process ${SECOND}) did not stop — nothing changed\n`);
});

test('off reports a kill that fails for a reason other than the owner having ended, and writes nothing', async () => {
  const c = makeRoutedCase();
  fs.writeFileSync(paths(c.sd).lock, JSON.stringify({ pid: OTHER, at: new Date(START).toISOString() }));
  const before = c.bytes();
  const kill = () => { throw Object.assign(new Error('operation not permitted'), { code: 'EPERM' }); };
  assert.strictEqual(await c.goOff({ commandOf: () => 'node tools/test-container.js setup', kill }), 1);
  assert.strictEqual(c.err(), `test-container.js: could not signal the set-up step (process ${OTHER}): operation not permitted — nothing changed\n`);
  assert.strictEqual(c.bytes(), before);
  assert.strictEqual(c.out(), '');
});

test('off that cannot remove the container records routing off, keeps what is still there and exits 0', async () => {
  const c = makeRoutedCase();
  const docker = (args) => (args[0] === 'rm' ? { status: 1, stdout: '', stderr: 'busy' } : c.world.docker(args));
  assert.strictEqual(await c.goOff({ docker }), 0);
  assert.strictEqual(c.err(), 'test-container.js: could not remove the test container (busy) — routing is off; run off again to remove it\n');
  assert.strictEqual(c.state().routing.on, false);
  assert.strictEqual(c.state().mount, c.repo);
  assert.ok(c.world.images.has(c.tag()), 'the image waits for the container');
});

test('run(["off"]) dispatches through the stop signals and leaves no listener', async () => {
  const c = makeCase();
  const proc = new EventEmitter();
  const stderr = collector();
  const code = await run(['off'], { ...c.d({ stderr, stdin: { isTTY: false } }), proc });
  assert.strictEqual(code, 1);
  assert.strictEqual(stderr.text(), `${TERMINAL}\n`);
  assert.strictEqual(proc.listenerCount('SIGINT') + proc.listenerCount('SIGTERM'), 0);
});

// ---- status ----

const lines = (c) => c.out().split('\n').slice(0, -1);
const SETUP_TIME = '\\d{4}-\\d\\d-\\d\\d \\d\\d:\\d\\d';
const DID_NOT_BUILD = "main's test image did not build — fix tools/test-container/ on main, or run on again";

function snapshotDir(dir) {
  const files = {};
  for (const name of fs.readdirSync(dir)) files[name] = fs.readFileSync(path.join(dir, name), 'utf8');
  return files;
}

test('status on a Mac that was never switched on prints routing off, image none, the live VM and set-up never run', async () => {
  const c = makeCase({ routing: null });
  const nested = path.join(c.sd, 'not-made-yet');
  assert.strictEqual(await status(c.d({ dir: nested })), 0);
  assert.deepStrictEqual(lines(c), [
    'routing    off',
    'image      none',
    'docker     8 CPUs and 25 GB for the VM',
    'set-up     never run',
  ]);
  assert.strictEqual(c.err(), '');
  assert.strictEqual(fs.existsSync(nested), false, 'not even the state folder is made');
});

test('status after on prints the four scene lines', async () => {
  const c = makeCase();
  assert.strictEqual(await c.go(), 0);
  c.stdout = collector();
  assert.strictEqual(await status(c.d()), 0);
  const got = lines(c);
  assert.strictEqual(got.length, 4);
  assert.strictEqual(got[0], `routing    on since ${localDate(START)}`);
  assert.strictEqual(got[1], `image      ${contentHash(c.dir).slice(0, 7)}, tools/test-container/ as on origin/main — container running`);
  assert.strictEqual(got[2], 'docker     8 CPUs and 25 GB for the VM, as when routing was switched on');
  assert.match(got[3], new RegExp(`^set-up     last run ${SETUP_TIME}, built and started$`));
});

test('status after a second set-up that had nothing to do says so', async () => {
  const c = makeCase();
  await c.go();
  const r = await runSetup({ root: c.repo, main: c.repo }, {
    docker: c.world.docker, gitBytes: defaultGitBytes, buildImage: c.world.buildImage, dir: c.sd, pid: SELF, now: c.clock.now,
    sleep: c.clock.sleep, isAlive: () => false,
  });
  assert.strictEqual(r.result, 'nothing-to-do');
  c.stdout = collector();
  await status(c.d());
  assert.match(lines(c)[3], new RegExp(`^set-up     last run ${SETUP_TIME}, nothing to do$`));
});

test('AC12.1: status after a failed build shows at most 10 lines of build output and the path of setup.log', async () => {
  const c = makeCase();
  const built = Array.from({ length: 14 }, (_, i) => `build line ${i + 1}`);
  c.world.build = { status: 1, output: `${built.join('\n')}\n`, hold: false };
  assert.strictEqual(await c.go(), 1);
  c.stdout = collector();
  assert.strictEqual(await status(c.d()), 0);
  const got = lines(c);
  assert.strictEqual(got.length, 3 + 1 + 10 + 1);
  assert.match(got[3], new RegExp(`^set-up     last run ${SETUP_TIME}, ${DID_NOT_BUILD}$`));
  assert.deepStrictEqual(got.slice(4, 14), built.slice(4).map((l) => `           ${l}`));
  assert.strictEqual(got[14], `           full output: ${paths(c.sd).log}`);

  fs.writeFileSync(paths(c.sd).log, 'one\ntwo\nthree\n');
  c.stdout = collector();
  await status(c.d());
  assert.deepStrictEqual(lines(c).slice(4), ['           one', '           two', '           three', `           full output: ${paths(c.sd).log}`]);

  fs.unlinkSync(paths(c.sd).log);
  c.stdout = collector();
  await status(c.d());
  assert.deepStrictEqual(lines(c).slice(4), [`           full output: ${paths(c.sd).log}`]);
});

test('status beside a state that needs someone says what and who', async () => {
  const down = makeRoutedCase();
  down.world.dockerUp = false;
  assert.strictEqual(await status(down.d()), 0);
  assert.deepStrictEqual(lines(down), [
    'routing    on since 2026-12-09',
    `image      ${contentHash(down.dir).slice(0, 7)}, tools/test-container/ as on origin/main — container state unknown`,
    'docker     Docker is not running — start Docker Desktop',
    'set-up     never run',
  ]);

  const failed = makeCase();
  failed.world.build = { status: 1, output: 'boom\n', hold: false };
  await failed.go();
  failed.stdout = collector();
  await status(failed.d());
  assert.ok(lines(failed).some((l) => l.endsWith(`, ${DID_NOT_BUILD}`)));
});

test('status names the worktrees whose runs are still inside while the step waits', async () => {
  const c = makeRoutedCase();
  c.world.container = { ...c.world.container, image: 'ct-tests:oldold' };
  c.world.images.add('ct-tests:oldold');
  c.world.runs = [runAt('a', 1), runAt('b', 2)];
  fs.writeFileSync(paths(c.sd).lock, JSON.stringify({ pid: OTHER, at: new Date(START).toISOString() }));
  const before = snapshotDir(c.sd);
  assert.strictEqual(await status(c.d()), 0);
  assert.strictEqual(lines(c)[3], 'set-up     running now, waiting for 2 runs inside the container (a, b)');
  assert.deepStrictEqual(snapshotDir(c.sd), before);

  c.world.runs = [runAt('a', 1)];
  c.stdout = collector();
  await status(c.d());
  assert.strictEqual(lines(c)[3], 'set-up     running now, waiting for 1 run inside the container (a)');

  c.world.runs = [];
  c.stdout = collector();
  await status(c.d());
  assert.strictEqual(lines(c)[3], `set-up     running now (process ${OTHER})`);

  const idle = makeCase();
  fs.writeFileSync(paths(idle.sd).lock, JSON.stringify({ pid: OTHER, at: new Date(START).toISOString() }));
  await status(idle.d());
  assert.strictEqual(lines(idle)[3], `set-up     running now (process ${OTHER})`);

  const dead = makeCase();
  fs.writeFileSync(paths(dead.sd).lock, JSON.stringify({ pid: 31337, at: new Date(START).toISOString() }));
  await status(dead.d());
  assert.strictEqual(lines(dead)[3], 'set-up     never run');
});

test('status reads an older image, a changed VM and an unreadable state', async () => {
  const origin = contentHash(makeRoutedCase().dir);
  const older = makeRoutedCase();
  const stale = 'a'.repeat(64);
  writeState({ ...older.state(), image: { hash: stale, builtAt: null } }, older.sd);
  await status(older.d());
  assert.strictEqual(lines(older)[1], `image      ${stale.slice(0, 7)}, older than origin/main's tools/test-container/ (${origin.slice(0, 7)}) — container running`);

  const moved = makeRoutedCase({ world: { cpus: 4, memBytes: 8e9 } });
  await status(moved.d());
  assert.strictEqual(lines(moved)[2], 'docker     4 CPUs and 8 GB for the VM now; 8 CPUs and 25 GB when routing was switched on');

  const unrecorded = makeRoutedCase();
  writeState({ ...unrecorded.state(), docker: null }, unrecorded.sd);
  await status(unrecorded.d());
  assert.strictEqual(lines(unrecorded)[2], 'docker     8 CPUs and 25 GB for the VM');

  const unreadable = makeRoutedCase();
  fs.writeFileSync(paths(unreadable.sd).state, 'not json');
  assert.strictEqual(await status(unreadable.d()), 0);
  assert.deepStrictEqual(lines(unreadable), [
    'routing    unknown: state.json has a format this checkout does not know — update this checkout',
    'docker     8 CPUs and 25 GB for the VM',
  ]);
  assert.strictEqual(unreadable.bytes(), 'not json');

  const noOrigin = makeRoutedCase();
  git(noOrigin.repo, ['update-ref', '-d', 'refs/remotes/origin/main']);
  assert.strictEqual(await status(noOrigin.d()), 0);
  assert.strictEqual(lines(noOrigin)[1], `image      ${contentHash(noOrigin.dir).slice(0, 7)} — container running`);

  const noCheckout = makeRoutedCase();
  assert.strictEqual(await status(noCheckout.d({ git: () => { throw new Error('no git here'); } })), 0);
  assert.strictEqual(lines(noCheckout)[1], `image      ${contentHash(noCheckout.dir).slice(0, 7)} — container running`);
  assert.strictEqual(noCheckout.err(), '');

  const stopped = makeRoutedCase();
  stopped.world.container = { ...stopped.world.container, running: false };
  await status(stopped.d());
  assert.ok(lines(stopped)[1].endsWith(' — container not running'));
  const gone = makeRoutedCase();
  gone.world.container = null;
  await status(gone.d());
  assert.ok(lines(gone)[1].endsWith(' — no container'));
});

test('status with a docker that answers but whose CPU and memory cannot be read says so', async () => {
  const c = makeRoutedCase();
  const docker = (args) => (args[0] === 'info' && args.some((a) => a.includes('NCPU')) ? { status: 0, stdout: 'garbage\n', stderr: '' } : c.world.docker(args));
  assert.strictEqual(await status(c.d({ docker })), 0);
  const got = lines(c);
  assert.strictEqual(got[2], 'docker     running; its CPUs and memory could not be read');
  assert.ok(got[1].endsWith(' — container running'), 'Docker answers, so the container is read');
});

test('status with a state.json that cannot be read prints the error code, the docker line and exits 0', async () => {
  const c = makeRoutedCase();
  fs.unlinkSync(paths(c.sd).state);
  fs.mkdirSync(paths(c.sd).state);
  assert.strictEqual(await status(c.d()), 0);
  assert.deepStrictEqual(lines(c), [
    'routing    unknown: state.json could not be read (EISDIR)',
    'docker     8 CPUs and 25 GB for the VM',
  ]);
});

test('status with a setup.lock that cannot be read counts it as no live owner', async () => {
  const c = makeRoutedCase();
  fs.mkdirSync(paths(c.sd).lock);
  assert.strictEqual(await status(c.d()), 0);
  assert.strictEqual(lines(c)[3], 'set-up     never run');
});

test('status prints a result it does not know as the last run with that result', async () => {
  const c = makeRoutedCase();
  writeState({ ...c.state(), setup: { at: new Date(START).toISOString(), result: 'something-new', error: null, hash: 'x' } }, c.sd);
  assert.strictEqual(await status(c.d()), 0);
  assert.match(lines(c)[3], new RegExp(`^set-up     last run ${SETUP_TIME}, something-new$`));
});

test('status runs without a terminal and writes nothing', async () => {
  const c = makeRoutedCase();
  const before = snapshotDir(c.sd);
  assert.strictEqual(await status(c.d({ stdin: { isTTY: false }, stdout: Object.assign(c.stdout, { isTTY: false }), platform: 'linux' })), 0);
  assert.strictEqual(lines(c).length, 4);
  assert.deepStrictEqual(snapshotDir(c.sd), before);
  assert.ok(!c.world.calls.some((x) => /^(rm|rmi|run|build) /.test(x)), 'status only reads');
});

test('run(["status"]) prints the lines, exits 0 and leaves no listener', async () => {
  const c = makeCase({ routing: null });
  const proc = new EventEmitter();
  assert.strictEqual(await run(['status'], { ...c.d(), proc }), 0);
  assert.strictEqual(lines(c)[0], 'routing    off');
  assert.strictEqual(proc.listenerCount('SIGINT') + proc.listenerCount('SIGTERM'), 0);
});

// ---- final review fixes ----

const UNREADABLE = (code) => `test-container.js: state.json could not be read (${code}) — nothing changed\n`;
const asDirectory = (c) => { fs.rmSync(paths(c.sd).state, { force: true }); fs.mkdirSync(paths(c.sd).state); };

test('A1: a proof that exits 0 with no summary is a failed proof: routing stays off and what this on made is removed', async () => {
  const c = makeCase();
  c.proofResult = { code: 0, failed: null };
  assert.strictEqual(await c.go(), 1);
  assert.strictEqual(c.err(), 'test-container.js: the proof run ended without a summary (exit 0) — nothing changed\n');
  assert.strictEqual(c.world.container, null);
  assert.strictEqual(c.world.images.size, 0);
  assert.strictEqual(c.state().routing.on, false);
  assert.ok(!c.out().includes('this Mac now runs'));
});

test('A7: a proof that exits non-zero with a summary of no failed test says so, and changes nothing', async () => {
  const c = makeCase();
  c.proofResult = { code: 137, failed: 0 };
  assert.strictEqual(await c.go(), 1);
  assert.strictEqual(c.err(), 'test-container.js: the proof run ended with exit 137 although its summary shows no failed test — nothing changed\n');
  assert.strictEqual(c.state().routing.on, false);
  assert.strictEqual(c.world.container, null);
  assert.strictEqual(c.world.images.size, 0);
});

test('A2: an abort during the lock wait after the proof returns 1, prints nothing, writes nothing and leaves the container', async () => {
  const c = makeCase();
  const ctl = new AbortController();
  c.onProof = () => fs.writeFileSync(paths(c.sd).lock, JSON.stringify({ pid: OTHER, at: new Date(START).toISOString() }));
  let atAbort = null;
  const sleep = async () => {
    atAbort = { out: c.out(), bytes: c.bytes() };
    ctl.abort();
    fs.unlinkSync(paths(c.sd).lock); // the owner lets go in the same turn: only the abort check stops the write
  };
  assert.strictEqual(await c.go({ sleep }, ctl.signal), 1);
  assert.ok(atAbort, 'the wait was entered');
  assert.strictEqual(c.err(), '');
  assert.strictEqual(c.out(), atAbort.out);
  assert.strictEqual(c.bytes(), atAbort.bytes);
  assert.ok(c.world.container && c.world.images.has(c.tag()));
  assert.ok(!c.world.calls.some((x) => /^rmi? /.test(x)));
});

test('A3: a stop signal that arrives in the turn after the proof resolves ends on with 130 and changes nothing', async () => {
  const c = makeCase();
  const proc = new EventEmitter();
  let atProof = null;
  const proof = async () => {
    atProof = c.bytes();
    setImmediate(() => proc.emit('SIGINT'));
    return { code: 0, failed: null };
  };
  assert.strictEqual(await run(['on'], { ...c.d({ proof }), proc }), 130);
  assert.ok(atProof, 'the proof ran');
  assert.strictEqual(c.bytes(), atProof);
  assert.ok(!c.world.calls.some((x) => /^rmi? /.test(x)));
  assert.ok(c.world.container, 'the container is left as it is');
  assert.strictEqual(c.err(), '');
});

test('A4: on with a state.json that cannot be read prints the line, exits 1 and writes nothing', async () => {
  const c = makeCase();
  asDirectory(c);
  assert.strictEqual(await c.go(), 1);
  assert.strictEqual(c.err(), UNREADABLE('EISDIR'));
  assert.deepStrictEqual(c.world.calls, []);
  assert.ok(fs.statSync(paths(c.sd).state).isDirectory());
});

test('A4: on with a state.json that turns unreadable during the proof leaves everything as it is', async () => {
  const c = makeCase();
  c.onProof = () => asDirectory(c);
  assert.strictEqual(await c.go(), 1);
  assert.strictEqual(c.err(), UNREADABLE('EISDIR'));
  assert.ok(!c.world.calls.some((x) => /^rmi? /.test(x)));
  assert.strictEqual(fs.existsSync(paths(c.sd).lock), false);
});

test('A4: off with a state.json that cannot be read prints the line, exits 1 and writes nothing', async () => {
  const c = makeRoutedCase();
  asDirectory(c);
  assert.strictEqual(await c.goOff(), 1);
  assert.strictEqual(c.err(), UNREADABLE('EISDIR'));
  assert.deepStrictEqual(c.world.calls, []);
  assert.ok(fs.statSync(paths(c.sd).state).isDirectory());
});

test('A4: off with a state.json that turns unreadable before it takes the lock prints the line and removes nothing', async () => {
  const c = makeRoutedCase();
  let swapped = false;
  const now = () => {
    if (!swapped) { swapped = true; asDirectory(c); }
    return c.clock.now();
  };
  assert.strictEqual(await c.goOff({ now }), 1);
  assert.strictEqual(c.err(), UNREADABLE('EISDIR'));
  assert.ok(c.world.container);
  assert.ok(!c.world.calls.some((x) => /^rmi? /.test(x)));
});

test('A4: setup with a state.json that cannot be read prints the line, exits 1 and writes nothing', async () => {
  const c = makeCase();
  asDirectory(c);
  const proc = new EventEmitter();
  assert.strictEqual(await run(['setup'], { ...c.d(), proc }), 1);
  assert.strictEqual(c.err(), UNREADABLE('EISDIR'));
  assert.deepStrictEqual(c.world.calls, []);
  assert.ok(fs.statSync(paths(c.sd).state).isDirectory());
  const r = await runSetup({ root: c.repo, main: c.repo }, {
    docker: c.world.docker, gitBytes: defaultGitBytes, buildImage: c.world.buildImage, dir: c.sd, pid: SELF, now: c.clock.now,
    sleep: c.clock.sleep, isAlive: () => false,
  });
  assert.deepStrictEqual(r, { result: 'state-unreadable', code: 'EISDIR', exit: 1, written: false });
});

test('A5: on names a lock owner that is not a test-container process, and keeps the generic line for the other two readings', async () => {
  const c = makeCase();
  fs.writeFileSync(paths(c.sd).lock, JSON.stringify({ pid: OTHER, at: new Date(START).toISOString() }));
  assert.strictEqual(await c.go({ commandOf: () => '/usr/bin/some-daemon' }), 1);
  assert.strictEqual(c.err(), `test-container.js: the set-up lock names process ${OTHER}, which is not a test-container process — remove ${paths(c.sd).lock} and run on again\n`);
  assert.ok(!c.world.calls.some((x) => /^(build|run) /.test(x)));
  for (const command of ['node /x/tools/test-container.js setup', '']) {
    const d = makeCase();
    fs.writeFileSync(paths(d.sd).lock, JSON.stringify({ pid: OTHER, at: new Date(START).toISOString() }));
    assert.strictEqual(await d.go({ commandOf: () => command }), 1);
    assert.strictEqual(d.err(), `test-container.js: the set-up lock is held by process ${OTHER} — nothing changed\n`);
  }
});

test('A5: status names a lock owner that is not a test-container process, and keeps its running line for the other two readings', async () => {
  const c = makeRoutedCase();
  fs.writeFileSync(paths(c.sd).lock, JSON.stringify({ pid: OTHER, at: new Date(START).toISOString() }));
  assert.strictEqual(await status(c.d({ commandOf: () => '/usr/bin/some-daemon' })), 0);
  assert.strictEqual(lines(c)[3], `set-up     lock held by process ${OTHER}, which is not a test-container process — remove ${paths(c.sd).lock}`);
  for (const command of ['node /x/tools/test-container.js setup', '']) {
    const d = makeRoutedCase();
    fs.writeFileSync(paths(d.sd).lock, JSON.stringify({ pid: OTHER, at: new Date(START).toISOString() }));
    assert.strictEqual(await status(d.d({ commandOf: () => command })), 0);
    assert.strictEqual(lines(d)[3], `set-up     running now (process ${OTHER})`);
  }
});

test('on and status read an owner whose command only mentions test-container.js as not a test-container process', async () => {
  for (const command of MENTIONS_ONLY) {
    const c = makeCase();
    fs.writeFileSync(paths(c.sd).lock, JSON.stringify({ pid: OTHER, at: new Date(START).toISOString() }));
    assert.strictEqual(await c.go({ commandOf: () => command }), 1, command);
    assert.strictEqual(c.err(), `test-container.js: the set-up lock names process ${OTHER}, which is not a test-container process — remove ${paths(c.sd).lock} and run on again\n`, command);
    const s = makeRoutedCase();
    fs.writeFileSync(paths(s.sd).lock, JSON.stringify({ pid: OTHER, at: new Date(START).toISOString() }));
    assert.strictEqual(await status(s.d({ commandOf: () => command })), 0, command);
    assert.strictEqual(lines(s)[3], `set-up     lock held by process ${OTHER}, which is not a test-container process — remove ${paths(s.sd).lock}`, command);
  }
});

test('R1: an abort during the retake wait ends on after that sleep while the owner still holds the lock', async () => {
  const c = makeCase();
  const ctl = new AbortController();
  c.onProof = () => fs.writeFileSync(paths(c.sd).lock, JSON.stringify({ pid: OTHER, at: new Date(START).toISOString() }));
  let sleeps = 0;
  let atAbort = null;
  const sleep = async (ms) => {
    sleeps += 1;
    if (sleeps === 1) {
      atAbort = { out: c.out(), bytes: c.bytes() };
      ctl.abort();
    }
    return c.clock.sleep(ms);
  };
  assert.strictEqual(await c.go({ sleep }, ctl.signal), 1);
  assert.strictEqual(sleeps, 1);
  assert.strictEqual(c.err(), '');
  assert.strictEqual(c.out(), atAbort.out);
  assert.strictEqual(c.bytes(), atAbort.bytes);
  assert.strictEqual(JSON.parse(fs.readFileSync(paths(c.sd).lock, 'utf8')).pid, OTHER);
  assert.ok(c.world.container && c.world.images.has(c.tag()));
  assert.ok(!c.world.calls.some((x) => /^rmi? /.test(x)));
});

test('R2: a state.json that turns unreadable between on\'s first read and the set-up step prints the line, builds nothing and exits 1', async () => {
  const c = makeCase();
  const swap = (d) => { asDirectory(c); return resolveCheckout(d); };
  assert.strictEqual(await c.go({ resolveCheckout: swap }), 1);
  assert.strictEqual(c.err(), UNREADABLE('EISDIR'));
  assert.ok(!c.world.calls.some((x) => /^(build|run) /.test(x)));
  assert.ok(!c.world.calls.includes('proof'));
  assert.ok(fs.statSync(paths(c.sd).state).isDirectory());
});

test('R3a: off with an unknown-format state.json and a live test-container lock owner prints the format line and signals nobody', async () => {
  const c = makeRoutedCase();
  fs.writeFileSync(paths(c.sd).state, 'not json');
  fs.writeFileSync(paths(c.sd).lock, JSON.stringify({ pid: OTHER, at: new Date(START).toISOString() }));
  const kills = [];
  assert.strictEqual(await c.goOff({ commandOf: () => 'node /x/tools/test-container.js setup', kill: (...a) => kills.push(a) }), 1);
  assert.strictEqual(c.err(), 'test-container.js: state.json has a format this checkout does not know — nothing changed\n');
  assert.deepStrictEqual(kills, []);
  assert.strictEqual(c.bytes(), 'not json');
});

test('R3b: off with a state.json rewritten in an unknown format while it waits for the lock prints the format line and removes nothing', async () => {
  const c = makeRoutedCase();
  fs.writeFileSync(paths(c.sd).lock, JSON.stringify({ pid: OTHER, at: new Date(START).toISOString() }));
  const rewritten = '{"v":2}\n';
  const sleep = async (ms) => {
    fs.writeFileSync(paths(c.sd).state, rewritten);
    fs.unlinkSync(paths(c.sd).lock);
    return c.clock.sleep(ms);
  };
  assert.strictEqual(await c.goOff({ sleep, commandOf: () => 'node /x/tools/test-container.js setup', kill: () => {} }), 1);
  assert.strictEqual(c.err(), 'test-container.js: state.json has a format this checkout does not know — nothing changed\n');
  assert.strictEqual(c.bytes(), rewritten);
  assert.ok(c.world.container);
  assert.ok(!c.world.calls.some((x) => /^rmi? /.test(x)));
});

test('B1: off adds its abort listener once and removes it when it returns', async () => {
  const c = makeRoutedCase();
  const added = [];
  const removed = [];
  const signal = {
    aborted: false,
    addEventListener: (type, fn, opts) => added.push({ type, fn, opts }),
    removeEventListener: (type, fn) => removed.push({ type, fn }),
  };
  assert.strictEqual(await c.goOff({}, signal), 0);
  assert.strictEqual(added.length, 1);
  assert.deepStrictEqual(added[0].opts, { once: true });
  assert.deepStrictEqual(removed.map((r) => [r.type, r.fn]), [['abort', added[0].fn]]);
});
