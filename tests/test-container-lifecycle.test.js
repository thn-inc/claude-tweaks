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
const { routedTag, defaultGitBytes } = require('../tools/test-container/setup.js');
const { on, formatDuration, formatVm, tailLines, localDate } = require('../tools/test-container-lifecycle.js');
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

test('on with the image and container already there says so and still proves', async () => {
  const c = makeCase();
  await c.go();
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
  const code = await run(['on'], { ...c.d({ stderr, stdin: { isTTY: false } }), proc });
  assert.strictEqual(code, 1);
  assert.strictEqual(stderr.text(), `${TERMINAL}\n`);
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
