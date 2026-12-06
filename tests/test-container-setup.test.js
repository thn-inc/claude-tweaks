'use strict';

// The test container's set-up step (#6646): the origin/main content hash, the entry marker and the
// `docker top` parser. Real-writer rule: the hash is compared with `contentHash` over a real scratch
// repository, and the marker is read from a real `node entry.js` child's `ps` line.

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const { scratchDir } = require('./helpers/tmp-dir.js');
const { waitFor, pidAlive, writeFakeDockerDir, STUB_SKIP } = require('./helpers/fake-docker.js');
const { makeWorld, fakeClock, GIT_ENV, git, makeRepo } = require('./helpers/fake-docker-world.js');
const { contentHash, mountSpec } = require('../tools/test-container/image.js');
const { paths, emptyState, readState, writeState, readLockOwner } = require('../tools/test-container-state.js');
const { ENTRY_MARKER } = require('../tools/test-container/entry.js');
const {
  originContentHash, defaultGitBytes, parseRuns, runsInside, routedTag, CONTAINER, WAIT_LIMIT_MS, RETRY_AFTER_MS, POLL_MS,
  runSetup, buildImage, waitForRunsToEnd, removeOtherImages, abortableSleep,
} = require('../tools/test-container/setup.js');

const { EventEmitter } = require('events');
const { run, parseArgs, withStopSignals } = require('../tools/test-container.js');

const ENTRY = path.join(__dirname, '..', 'tools', 'test-container', 'entry.js');
const TOOL = path.join(__dirname, '..', 'tools', 'test-container.js');
const WIN32 = process.platform === 'win32';
const NO_SYMLINKS = WIN32 && 'symlinks and POSIX ps are not available on Windows';

test('originContentHash equals contentHash for a directory committed as origin/main, with an executable file and a symlink', () => {
  const { repo, dir } = makeRepo({ symlink: !NO_SYMLINKS });
  assert.strictEqual(originContentHash(defaultGitBytes, repo), contentHash(dir));
  if (!NO_SYMLINKS) assert.ok(fs.lstatSync(path.join(dir, 'link')).isSymbolicLink());
});

test('originContentHash changes when origin/main\'s content changes and does not when only the worktree changes', () => {
  const { repo, dir } = makeRepo({ symlink: !NO_SYMLINKS });
  const before = originContentHash(defaultGitBytes, repo);
  fs.writeFileSync(path.join(dir, 'sub', 'a.txt'), 'b\n');
  assert.notStrictEqual(contentHash(dir), before, 'the worktree edit changes the directory hash');
  assert.strictEqual(originContentHash(defaultGitBytes, repo), before, 'an uncommitted edit leaves origin/main\'s hash alone');
  git(repo, ['add', '-A']);
  git(repo, ['commit', '-q', '-m', 'two']);
  git(repo, ['update-ref', 'refs/remotes/origin/main', 'HEAD']);
  const after = originContentHash(defaultGitBytes, repo);
  assert.notStrictEqual(after, before);
  assert.strictEqual(after, contentHash(dir));
});

test('originContentHash is null with no origin/main ref', () => {
  const { repo } = makeRepo({ symlink: false });
  git(repo, ['update-ref', '-d', 'refs/remotes/origin/main']);
  assert.strictEqual(originContentHash(defaultGitBytes, repo), null);
});

test('originContentHash is null when git exits non-zero and throws when git cannot be started', () => {
  const exited = () => { throw Object.assign(new Error('git rev-parse failed'), { status: 1 }); };
  assert.strictEqual(originContentHash(exited, '/x'), null);
  const missing = () => { throw Object.assign(new Error('spawnSync git ENOENT'), { code: 'ENOENT' }); };
  assert.throws(() => originContentHash(missing, '/x'), { code: 'ENOENT' });
});

test('originContentHash reads the repository of cwd even with GIT_DIR set in the environment', () => {
  const { repo, dir } = makeRepo({ symlink: !NO_SYMLINKS });
  const saved = process.env.GIT_DIR;
  process.env.GIT_DIR = path.join(repo, 'no-such-git-dir');
  try {
    assert.strictEqual(originContentHash(defaultGitBytes, repo), contentHash(dir));
  } finally {
    if (saved === undefined) delete process.env.GIT_DIR; else process.env.GIT_DIR = saved;
  }
});

test('routedTag, CONTAINER and the time constants hold their recorded values', () => {
  assert.strictEqual(routedTag('abc'), 'ct-tests:abc');
  assert.strictEqual(CONTAINER, 'ct-tests');
  assert.strictEqual(WAIT_LIMIT_MS, 10 * 60 * 1000);
  assert.strictEqual(RETRY_AFTER_MS, 24 * 60 * 60 * 1000);
  assert.strictEqual(POLL_MS, 5000);
});

const TOP = [
  'PID                 COMMAND',
  '1                   /sbin/docker-init -- sleep infinity',
  '22307               node -e setTimeout(()=>{},30000) /Users/x/Code Workspaces/repo/.claude/worktrees/w1/tools/test-container/entry.js --full',
  '22310               node /Users/x/Code Workspaces/repo/tools/test-container/entry.json x',
  '22311               sleep infinity',
].join('\n');

test('parseRuns finds an entry process, reads its worktree through a path that holds a space, and ignores other processes', () => {
  const mount = '/Users/x/Code Workspaces/repo';
  assert.deepStrictEqual(parseRuns(TOP, mount), [{ pid: 22307, worktree: 'w1' }]);
  const main = ['PID COMMAND', `9 node ${mount}/tools/test-container/entry.js a.test.js`, '10 node /Users/x/Code Workspaces/repo/tools/test-container/entry.js'].join('\n');
  assert.deepStrictEqual(parseRuns(main, mount), [{ pid: 9, worktree: 'repo' }, { pid: 10, worktree: 'repo' }]);
  assert.deepStrictEqual(parseRuns('PID COMMAND\n11 sleep infinity\n12 node entry.json', mount), []);
});

test('parseRuns without a mount reads the root from the first path', () => {
  const top = 'PID COMMAND\n5 node /work/space/tools/test-container/entry.js';
  assert.deepStrictEqual(parseRuns(top, null), [{ pid: 5, worktree: 'space' }]);
  assert.deepStrictEqual(parseRuns(top, '/not/in/line'), [{ pid: 5, worktree: 'space' }]);
});

test('parseRuns skips a line whose first field is not a number', () => {
  const top = `PID COMMAND\nabc node /w/tools/test-container/entry.js`;
  assert.deepStrictEqual(parseRuns(top, '/w'), []);
});

test('a process started through the entry process is found by the marker', { skip: NO_SYMLINKS }, async () => {
  const cwd = scratchDir('ct-setup-fx-', { realpath: true });
  const tmp = scratchDir('ct-setup-tmp-', { realpath: true });
  fs.mkdirSync(path.join(cwd, 'tools'));
  fs.writeFileSync(path.join(cwd, 'tools', 'run-tests.js'), "require('fs').writeFileSync(process.env.FX_RUNNER_PID, String(process.pid)); setInterval(() => {}, 1000);\n");
  const pidFile = path.join(cwd, 'runner.pid');
  const child = spawn(process.execPath, [ENTRY], {
    cwd, env: { ...process.env, CT_TEST_ENTRY_TMP_ROOT: tmp, FX_RUNNER_PID: pidFile }, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true,
  });
  const exited = new Promise((resolve) => child.on('close', resolve));
  child.stdout.resume();
  child.stderr.resume();
  const readRunnerPid = () => { try { return Number(fs.readFileSync(pidFile, 'utf8')) || null; } catch (_) { return null; } };
  try {
    const args = await waitFor(() => {
      const r = spawnSync('ps', ['-o', 'args=', '-p', String(child.pid)], { encoding: 'utf8', windowsHide: true });
      return r.status === 0 && r.stdout.includes(ENTRY_MARKER) ? r.stdout.trim() : null;
    }, 10000);
    assert.ok(args, 'ps never showed the entry process');
    const ps = spawnSync('ps', ['-o', 'pid=,args=', '-p', String(child.pid)], { encoding: 'utf8', windowsHide: true });
    const runs = parseRuns(`PID COMMAND\n${ps.stdout.trim()}`, null);
    assert.deepStrictEqual(runs.map((r) => r.pid), [child.pid]);
  } finally {
    // Ending stdin makes entry kill its whole process group; SIGKILL of entry alone would orphan the runner.
    child.stdin.end();
    const closed = await Promise.race([exited, new Promise((r) => setTimeout(() => r(null), 10000))]);
    if (closed === null) try { child.kill('SIGKILL'); } catch (_) { /* gone */ }
    const runnerPid = await waitFor(readRunnerPid, 1000);
    if (runnerPid) {
      const gone = await waitFor(() => !pidAlive(runnerPid), 10000);
      if (!gone) try { process.kill(runnerPid, 'SIGKILL'); } catch (_) { /* gone */ }
      assert.ok(gone, 'the fixture runner outlived the entry process');
    }
  }
});

test('runsInside returns null when docker top fails', () => {
  const calls = [];
  const docker = (args) => { calls.push(args); return { status: 1, stdout: '', stderr: 'Error response from daemon: No such container: ct-tests' }; };
  assert.strictEqual(runsInside(docker), null);
  assert.deepStrictEqual(calls, [['top', 'ct-tests', '-eo', 'pid,args']]);
});

test('runsInside parses docker top output', () => {
  const docker = () => ({ status: 0, stdout: TOP, stderr: '' });
  assert.deepStrictEqual(runsInside(docker), [{ pid: 22307, worktree: 'w1' }]);
});

// ---- runSetup: the decide / build / start / record step ----

const SELF = 4242; // the set-up's own pid in these tests
const OTHER = 9999; // a live other owner
const HOUR = 60 * 60 * 1000;
const START = Date.parse('2026-12-06T10:00:00.000Z');
const VERBS = /^(build|run|rm|rmi) /;

// A scratch repository, a scratch state folder, a world and a clock; `go(opts)` is one `runSetup` call.
function makeCase({ routing = true, state = undefined, symlink = false } = {}) {
  const { repo, dir } = makeRepo({ symlink });
  const sd = scratchDir('ct-setup-state-', { realpath: true });
  const clock = fakeClock(START);
  const world = makeWorld({ clock });
  if (state !== undefined) fs.writeFileSync(paths(sd).state, state);
  else if (routing !== null) writeState({ ...emptyState(), routing: { on: routing, since: routing ? '2026-12-01T00:00:00.000Z' : null } }, sd);
  const c = { repo, dir, sd, world, clock, tag: () => routedTag(contentHash(dir)) };
  c.deps = (extra = {}) => ({
    docker: world.docker, gitBytes: defaultGitBytes, buildImage: world.buildImage, dir: sd,
    pid: SELF, now: clock.now, sleep: clock.sleep, isAlive: (p) => p === OTHER, ...extra,
  });
  c.go = (opts = {}, extra = {}) => runSetup({ root: repo, main: repo, ...opts }, c.deps(extra));
  c.stateBytes = () => fs.readFileSync(paths(sd).state, 'utf8');
  c.state = () => readState(sd);
  c.verbs = () => world.calls.filter((x) => VERBS.test(x));
  c.commit = (name) => {
    fs.writeFileSync(path.join(dir, name), `${name}\n`);
    git(repo, ['add', '-A']);
    git(repo, ['commit', '-q', '-m', name]);
    git(repo, ['update-ref', 'refs/remotes/origin/main', 'HEAD']);
  };
  return c;
}

test('a first set-up builds, starts the container with init, unless-stopped and the read-only mount, and records built-and-started', async () => {
  const c = makeCase();
  const before = c.state();
  const r = await c.go();
  const tag = c.tag();
  assert.deepStrictEqual(c.verbs(), [`build ${tag}`, `run ${tag}`]);
  const argv = c.world.runArgs[0];
  const has = (...seq) => argv.some((_, i) => seq.every((s, j) => argv[i + j] === s));
  assert.ok(has('-d'));
  assert.ok(has('--name', 'ct-tests'));
  assert.ok(has('--init'));
  assert.ok(has('--restart', 'unless-stopped'));
  assert.ok(has('--mount', `type=bind,src=${c.repo},dst=${c.repo},readonly`));
  assert.ok(has('--mount', mountSpec(c.repo)));
  for (const flag of ['--cpus', '--memory', '-m']) assert.ok(!argv.includes(flag), `no ${flag}`);
  assert.strictEqual(r.result, 'built-and-started');
  assert.strictEqual(r.exit, 0);
  assert.strictEqual(r.written, true);
  assert.strictEqual(r.built, true);
  assert.strictEqual(r.started, true);
  assert.strictEqual(r.containerId, c.world.container.id);
  const s = c.state();
  assert.strictEqual(s.image.hash, contentHash(c.dir));
  assert.ok(typeof s.image.builtAt === 'string' && s.image.builtAt.length > 0);
  assert.strictEqual(s.mount, c.repo);
  assert.strictEqual(s.setup.result, 'built-and-started');
  assert.strictEqual(s.setup.hash, contentHash(c.dir));
  assert.strictEqual(s.setup.error, null);
  assert.deepStrictEqual(s.routing, before.routing);
  assert.strictEqual(s.docker, before.docker);
  assert.strictEqual(readLockOwner(c.sd), null);
});

test('AC5.1: with routing off, set-up builds nothing and starts nothing, also when routing was switched off after it started and before it took the lock', async () => {
  // (a) the state says off
  const a = makeCase({ routing: false });
  const bytes = a.stateBytes();
  const ra = await a.go();
  assert.strictEqual(ra.result, 'routing-off');
  assert.strictEqual(ra.exit, 0);
  assert.strictEqual(ra.written, false);
  assert.deepStrictEqual(a.verbs(), []);
  assert.strictEqual(a.stateBytes(), bytes);

  // (b) the state is read under the lock: a set-up that finds the lock held is the one that started before
  // routing went off; the next one takes the lock and reads the new state.
  const b = makeCase({ routing: true });
  fs.writeFileSync(paths(b.sd).lock, JSON.stringify({ pid: OTHER, at: new Date(START).toISOString() }));
  const held = await b.go();
  assert.strictEqual(held.result, 'lock-held');
  writeState({ ...emptyState(), routing: { on: false, since: null } }, b.sd);
  fs.unlinkSync(paths(b.sd).lock);
  const reads = [];
  const readStateSpy = (d) => { reads.push(readLockOwner(d)); return readState(d); };
  const rb = await b.go({}, { readState: readStateSpy });
  assert.strictEqual(rb.result, 'routing-off');
  assert.deepStrictEqual(b.verbs(), []);
  assert.strictEqual(reads.length, 1);
  assert.strictEqual(reads[0] && reads[0].pid, SELF, 'the state is read while the lock names the set-up');
});

test('AC6.1: set-up in a checkout whose tools/test-container differs from origin/main\'s exits without building and writes nothing', async () => {
  const c = makeCase();
  const bytes = c.stateBytes();
  fs.writeFileSync(path.join(c.dir, 'extra.txt'), 'uncommitted\n');
  const r = await c.go();
  assert.strictEqual(r.result, 'not-main');
  assert.strictEqual(r.exit, 0);
  assert.strictEqual(r.written, false);
  assert.deepStrictEqual(c.verbs(), []);
  assert.strictEqual(c.stateBytes(), bytes);
});

test('AC13.2: with no origin/main ref set-up exits 1 and writes no state.json', async () => {
  const none = makeCase({ routing: null });
  git(none.repo, ['update-ref', '-d', 'refs/remotes/origin/main']);
  const r = await none.go();
  assert.strictEqual(r.result, 'no-origin');
  assert.strictEqual(r.exit, 1);
  assert.strictEqual(r.written, false);
  assert.ok(!fs.existsSync(paths(none.sd).state), 'no state.json written');

  const off = makeCase({ routing: false });
  git(off.repo, ['update-ref', '-d', 'refs/remotes/origin/main']);
  const bytes = off.stateBytes();
  const r2 = await off.go();
  assert.strictEqual(r2.result, 'no-origin');
  assert.strictEqual(r2.exit, 1);
  assert.strictEqual(off.stateBytes(), bytes);
});

test('AC8.1: a failed build records its last line and time in state.json and the whole output in setup.log', async () => {
  const c = makeCase();
  const before = c.state();
  const output = 'step 1\nstep 2\nboom: no space left\n';
  c.world.build = { status: 1, output };
  const r = await c.go();
  assert.strictEqual(r.result, 'build-failed');
  assert.strictEqual(r.exit, 0);
  assert.strictEqual(r.written, true);
  const s = c.state();
  assert.strictEqual(s.setup.result, 'build-failed');
  assert.strictEqual(s.setup.error, 'boom: no space left');
  assert.strictEqual(s.setup.at, new Date(START).toISOString());
  assert.strictEqual(s.setup.hash, contentHash(c.dir));
  assert.strictEqual(fs.readFileSync(paths(c.sd).log, 'utf8'), output);
  assert.strictEqual(s.image, before.image);
  assert.strictEqual(s.mount, before.mount);
  assert.deepStrictEqual(s.routing, before.routing);
  assert.deepStrictEqual(c.verbs(), [`build ${c.tag()}`]);
});

test('with Docker not answering, set-up builds nothing, starts nothing and writes nothing', async () => {
  const c = makeCase();
  c.world.dockerUp = false;
  const bytes = c.stateBytes();
  const r = await c.go();
  assert.deepStrictEqual({ result: r.result, exit: r.exit, written: r.written }, { result: 'docker-down', exit: 0, written: false });
  assert.deepStrictEqual(c.verbs(), []);
  assert.deepStrictEqual(c.world.calls, ['info'], 'the one call made was the probe; no run was attempted');
  assert.strictEqual(c.stateBytes(), bytes);
  assert.strictEqual(readLockOwner(c.sd), null);
});

test('a build that fails because Docker went away is not recorded as build-failed', async () => {
  const c = makeCase();
  const bytes = c.stateBytes();
  c.world.build = { status: 1, output: 'Cannot connect to the Docker daemon\n' };
  c.world.before('build', () => { c.world.dockerUp = false; });
  const r = await c.go();
  assert.deepStrictEqual({ result: r.result, exit: r.exit, written: r.written }, { result: 'docker-down', exit: 0, written: false });
  assert.strictEqual(c.stateBytes(), bytes, 'no setup entry written');
  assert.strictEqual(c.state().setup, null);

  c.world.dockerUp = true;
  c.world.hooks = {};
  c.world.calls.length = 0;
  c.clock.advance(60 * 1000);
  await c.go();
  assert.deepStrictEqual(c.verbs(), [`build ${c.tag()}`], 'a set-up a minute later builds again');
});

test('AC8.2: a set-up started 23 hours after a failed build does nothing', async () => {
  const c = makeCase();
  c.world.build = { status: 1, output: 'boom\n' };
  await c.go();
  const bytes = c.stateBytes();
  c.world.calls.length = 0;
  c.clock.advance(23 * HOUR);
  const r = await c.go();
  assert.strictEqual(r.result, 'retry-later');
  assert.strictEqual(r.exit, 0);
  assert.strictEqual(r.written, false);
  assert.deepStrictEqual(c.verbs(), []);
  assert.strictEqual(c.stateBytes(), bytes);
});

test('AC8.3: a set-up started 25 hours after a failed build builds', async () => {
  const c = makeCase();
  c.world.build = { status: 1, output: 'boom\n' };
  await c.go();
  c.world.calls.length = 0;
  c.clock.advance(25 * HOUR);
  await c.go();
  assert.deepStrictEqual(c.verbs(), [`build ${c.tag()}`]);
});

test('AC8.4: a set-up started after origin/main\'s content changed builds at once', async () => {
  const c = makeCase();
  c.world.build = { status: 1, output: 'boom\n' };
  await c.go();
  const oldTag = c.tag();
  c.world.calls.length = 0;
  c.commit('new.txt');
  c.clock.advance(60 * 1000);
  await c.go();
  assert.notStrictEqual(c.tag(), oldTag);
  assert.deepStrictEqual(c.verbs(), [`build ${c.tag()}`]);
});

test('force skips the routing check and the 24-hour rule', async () => {
  const c = makeCase({ routing: false });
  writeState({ ...emptyState(), setup: { at: new Date(START).toISOString(), result: 'build-failed', error: 'x', hash: contentHash(c.dir) } }, c.sd);
  const plain = await c.go();
  assert.strictEqual(plain.result, 'routing-off');
  const r = await c.go({ force: true });
  assert.strictEqual(r.result, 'built-and-started');
  assert.deepStrictEqual(c.verbs(), [`build ${c.tag()}`, `run ${c.tag()}`]);
  assert.strictEqual(c.state().routing.on, false, 'set-up never touches routing');
});

test('an image that exists with a current container is nothing-to-do, and the state gains the image and mount it lacked', async () => {
  const c = makeCase();
  const tag = c.tag();
  c.world.images.add(tag);
  c.world.container = { id: 'abc123', image: tag, running: true, mount: { src: c.repo, dst: c.repo, rw: false } };
  const r = await c.go();
  assert.strictEqual(r.result, 'nothing-to-do');
  assert.strictEqual(r.exit, 0);
  assert.strictEqual(r.written, true);
  assert.deepStrictEqual(c.verbs(), []);
  const s = c.state();
  assert.strictEqual(s.setup.result, 'nothing-to-do');
  assert.strictEqual(s.image.hash, contentHash(c.dir));
  assert.strictEqual(s.mount, c.repo);
});

test('a container that is stopped, on another image or without the read-only mount is replaced', async () => {
  const tag = (c) => c.tag();
  const variants = [
    (c) => ({ id: 'a', image: tag(c), running: false, mount: { src: c.repo, dst: c.repo, rw: false } }),
    (c) => ({ id: 'b', image: 'ct-tests:old', running: true, mount: { src: c.repo, dst: c.repo, rw: false } }),
    (c) => ({ id: 'c', image: tag(c), running: true, mount: { src: c.repo, dst: c.repo, rw: true } }),
    (c) => ({ id: 'd', image: tag(c), running: true, mount: { src: c.repo, dst: '/elsewhere', rw: false } }),
  ];
  for (const make of variants) {
    const c = makeCase();
    c.world.images.add(c.tag());
    c.world.container = make(c);
    const r = await c.go();
    assert.strictEqual(r.result, 'built-and-started');
    assert.strictEqual(r.built, false, 'the image existed');
    assert.deepStrictEqual(c.verbs(), ['rm ct-tests', `run ${c.tag()}`]);
  }
});

test('a container that does not start is start-failed and writes nothing', async () => {
  const c = makeCase();
  const bytes = c.stateBytes();
  c.world.before('run', () => { c.world.container = { id: 'squatter', image: 'x', running: true, mount: null }; });
  c.world.images.add(c.tag());
  const r = await c.go();
  assert.strictEqual(r.result, 'start-failed');
  assert.strictEqual(r.exit, 0);
  assert.strictEqual(r.written, false);
  assert.ok(typeof r.error === 'string' && r.error.length > 0);
  assert.strictEqual(c.stateBytes(), bytes);
});

test('an unknown state version is left alone', async () => {
  const c = makeCase({ state: '{ "v": 2 }\n' });
  const bytes = c.stateBytes();
  const r = await c.go();
  assert.strictEqual(r.result, 'unknown-version');
  assert.strictEqual(r.exit, 0);
  assert.strictEqual(r.written, false);
  assert.deepStrictEqual(c.world.calls, []);
  assert.strictEqual(c.stateBytes(), bytes);
});

test('AC4.2: a set-up that finds the lock held exits 0 without building', async () => {
  const c = makeCase();
  fs.writeFileSync(paths(c.sd).lock, JSON.stringify({ pid: OTHER, at: new Date(START).toISOString() }));
  const bytes = c.stateBytes();
  const r = await c.go();
  assert.strictEqual(r.result, 'lock-held');
  assert.strictEqual(r.exit, 0);
  assert.strictEqual(r.written, false);
  assert.strictEqual(r.owner.pid, OTHER);
  assert.deepStrictEqual(c.world.calls, []);
  assert.strictEqual(c.stateBytes(), bytes);
  assert.strictEqual(readLockOwner(c.sd).pid, OTHER, 'the other owner\'s lock is left in place');
});

test('the lock is held from before the world is read until after state.json is written', async () => {
  const c = makeCase();
  const seen = [];
  const owner = () => { const o = readLockOwner(c.sd); return o && o.pid; };
  for (const verb of ['image inspect', 'build', 'run']) c.world.before(verb, () => seen.push([verb, owner()]));
  const r = await c.go({}, { readState: (d) => { seen.push(['readState', owner()]); return readState(d); } });
  assert.strictEqual(r.result, 'built-and-started');
  assert.deepStrictEqual(seen.map(([v]) => v), ['readState', 'image inspect', 'build', 'run', 'image inspect']);
  for (const [verb, pid] of seen) assert.strictEqual(pid, SELF, `the lock names the set-up at ${verb}`);
  assert.strictEqual(readLockOwner(c.sd), null, 'released after the write');
  assert.strictEqual(c.state().setup.result, 'built-and-started');
});

test('an abort during the build ends the set-up with nothing written and the lock released', async () => {
  const c = makeCase();
  const bytes = c.stateBytes();
  c.world.build = { status: 0, output: '', hold: true };
  const ac = new AbortController();
  const p = c.go({}, { signal: ac.signal });
  await waitFor(() => c.world.calls.some((x) => x.startsWith('build ')), 5000);
  ac.abort();
  const r = await p;
  assert.deepStrictEqual({ result: r.result, exit: r.exit, written: r.written }, { result: 'aborted', exit: 1, written: false });
  assert.deepStrictEqual(c.verbs().filter((x) => x.startsWith('run')), []);
  assert.strictEqual(c.stateBytes(), bytes);
  assert.strictEqual(readLockOwner(c.sd), null);
});

test('a git that cannot be started rejects and leaves the lock released and nothing written', async () => {
  const c = makeCase();
  const bytes = c.stateBytes();
  const missing = () => { throw Object.assign(new Error('spawnSync git ENOENT'), { code: 'ENOENT' }); };
  await assert.rejects(c.go({}, { gitBytes: missing }), { code: 'ENOENT' });
  assert.strictEqual(readLockOwner(c.sd), null);
  assert.strictEqual(c.stateBytes(), bytes);
});

test('buildImage writes the whole output to the log and kills the build when the signal aborts', { skip: STUB_SKIP }, async () => {
  const stub = writeFakeDockerDir();
  const tmp = scratchDir('ct-setup-build-', { realpath: true });
  const logPath = path.join(tmp, 'setup.log');
  const base = { ...process.env, PATH: stub.envPath };
  try {
    fs.writeFileSync(logPath, 'stale text from an earlier build\n');
    const done = await buildImage({ dir: tmp, tag: 'ct-tests:x', logPath, env: base });
    assert.deepStrictEqual(done, { status: 0, aborted: false });
    assert.strictEqual(fs.readFileSync(logPath, 'utf8').split('\n').sort().join('\n'), ['', 'fake-build-stdout', 'last-line-marker', 'step 1'].join('\n'));

    const pidFile = path.join(tmp, 'build.pid');
    const ac = new AbortController();
    const p = buildImage({
      dir: tmp, tag: 'ct-tests:x', logPath, signal: ac.signal,
      env: { ...base, FAKE_BUILD_HANG_MS: '60000', FAKE_BUILD_PID: pidFile },
    });
    const pid = await waitFor(() => { try { return Number(fs.readFileSync(pidFile, 'utf8')) || null; } catch (_) { return null; } }, 10000);
    assert.ok(pid, 'the stub build never started');
    ac.abort();
    const r = await p;
    assert.strictEqual(r.aborted, true);
    assert.notStrictEqual(r.status, 0);
    assert.ok(await waitFor(() => !pidAlive(pid), 5000), 'the build process is gone within 5 seconds');
  } finally {
    stub.remove();
  }
});

test('buildImage resolves status 1 with the message in the log when docker cannot be started', async () => {
  const tmp = scratchDir('ct-setup-build-', { realpath: true });
  const logPath = path.join(tmp, 'setup.log');
  const r = await buildImage({ dir: tmp, tag: 'ct-tests:x', logPath, env: { PATH: path.join(tmp, 'no-such-bin') } });
  assert.deepStrictEqual(r, { status: 1, aborted: false });
  assert.match(fs.readFileSync(logPath, 'utf8'), /ENOENT|spawn/);
});

// ---- the wait before a container with runs inside is replaced, image cleanup, and the kill points ----

const OLD_TAG = 'ct-tests:old';
// The run's path is the container's (POSIX, whatever the host), so it is built from the checkout's folder name, not its host path.
const runLine = (c, pid = 4711) => `${pid}               node /w/${path.basename(c.repo)}/tools/test-container/entry.js a.test.js`;

// A world that holds an old image and a running old container, as a content change leaves it.
function makeReplacingCase(opts) {
  const c = makeCase(opts);
  c.world.images.add(OLD_TAG);
  c.world.container = { id: 'old1', image: OLD_TAG, running: true, mount: { src: c.repo, dst: c.repo, rw: false } };
  return c;
}

test('waitForRunsToEnd returns at once when docker top fails or no run is inside, and when the abort flag is set', async () => {
  const sleeps = [];
  const sleep = async (ms) => { sleeps.push(ms); };
  const failing = () => ({ status: 1, stdout: '', stderr: 'Error response from daemon: No such container: ct-tests' });
  assert.deepStrictEqual(await waitForRunsToEnd({ docker: failing, now: () => 100, sleep }), { waitedMs: 0, left: [] });
  const empty = () => ({ status: 0, stdout: 'PID COMMAND\n1 sleep infinity\n', stderr: '' });
  assert.deepStrictEqual(await waitForRunsToEnd({ docker: empty, now: () => 100, sleep }), { waitedMs: 0, left: [] });
  const ac = new AbortController();
  ac.abort();
  let called = 0;
  const counting = () => { called += 1; return empty(); };
  assert.deepStrictEqual(await waitForRunsToEnd({ docker: counting, now: () => 100, sleep, signal: ac.signal }), { waitedMs: 0, left: [] });
  assert.strictEqual(called, 0, 'an abort flag that is already set reads nothing');
  assert.deepStrictEqual(sleeps, []);
});

test('waitForRunsToEnd with a limit returns what is still inside once the limit has passed', async () => {
  const c = makeReplacingCase();
  c.world.runs = [runLine(c)];
  const r = await waitForRunsToEnd({ docker: c.world.docker, now: c.clock.now, sleep: c.clock.sleep, limitMs: 3 * POLL_MS });
  assert.deepStrictEqual(r, { waitedMs: 3 * POLL_MS, left: [{ pid: 4711, worktree: path.basename(c.repo) }] });
  assert.strictEqual(c.world.calls.filter((x) => x === 'top').length, 4);
});

test('D1: waitForRunsToEnd ends at once when its signal aborts during the default poll sleep', async () => {
  const c = makeReplacingCase();
  c.world.runs = [runLine(c)];
  const ctl = new AbortController();
  c.world.before('top', () => setImmediate(() => ctl.abort()));
  const wait = waitForRunsToEnd({ docker: c.world.docker, now: () => 0, signal: ctl.signal }).then(() => 'settled');
  let guard;
  const tooSlow = new Promise((resolve) => { guard = setTimeout(() => resolve('still waiting'), POLL_MS / 2); });
  try {
    assert.strictEqual(await Promise.race([wait, tooSlow]), 'settled');
  } finally {
    clearTimeout(guard);
  }
  assert.strictEqual(c.world.calls.filter((x) => x === 'top').length, 1);
});

test('D1: abortableSleep removes its abort listener and its timer on both ends', async () => {
  const added = [];
  const removed = [];
  const signal = {
    aborted: false,
    addEventListener: (type, fn) => added.push(fn),
    removeEventListener: (type, fn) => removed.push(fn),
  };
  await abortableSleep(1, signal);
  assert.deepStrictEqual(removed, added);
  assert.strictEqual(added.length, 1);
  const ctl = new AbortController();
  ctl.abort();
  await abortableSleep(POLL_MS, ctl.signal);
});

test('AC7.1: while a run is inside the old container, set-up does not replace it before the run ends', async () => {
  const c = makeReplacingCase();
  c.world.runs = [runLine(c)];
  let tops = 0;
  c.world.before('top', () => { tops += 1; if (tops === 3) c.world.runs.length = 0; });
  const r = await c.go();
  const calls = c.world.calls;
  assert.strictEqual(r.result, 'built-and-started');
  assert.deepStrictEqual(c.verbs(), [`build ${c.tag()}`, 'rm ct-tests', `run ${c.tag()}`, `rmi ${OLD_TAG}`]);
  assert.strictEqual(calls.slice(0, calls.indexOf('rm ct-tests')).filter((x) => x === 'top').length, 3, 'three reads of the container before the removal');
  assert.strictEqual(c.clock.now() - START, 2 * POLL_MS);
});

test('a docker top that fails on a running container is not read as no run inside: the wait goes on until the run ends', async () => {
  const clock = fakeClock(0);
  const world = makeWorld({ container: { id: 'c1', image: 'ct-tests:old', running: true, mount: null }, runs: ['12 node /r/tools/test-container/entry.js'] });
  let tops = 0;
  const docker = (args) => {
    if (args[0] === 'top') {
      tops += 1;
      if (tops === 1) return { status: 1, stdout: '', stderr: 'Error response from daemon: a passing error' };
      if (tops === 3) world.runs.length = 0;
    }
    return world.docker(args);
  };
  const waited = await waitForRunsToEnd({ docker, now: clock.now, sleep: clock.sleep });
  assert.strictEqual(tops, 3);
  assert.strictEqual(waited.waitedMs, 2 * POLL_MS);
  assert.deepStrictEqual(waited.left, []);
});

test('a container that is gone ends the wait for runs at once', async () => {
  const clock = fakeClock(0);
  const world = makeWorld({ container: null });
  const waited = await waitForRunsToEnd({ docker: world.docker, now: clock.now, sleep: clock.sleep });
  assert.deepStrictEqual(waited, { waitedMs: 0, left: [] });
  assert.deepStrictEqual(world.calls, ['top', 'inspect']);
});

test('AC7.2: with a run that never ends, the container is replaced once 10 minutes have passed, and not before', async () => {
  const c = makeReplacingCase();
  c.world.runs = [runLine(c)];
  let lastTop = null;
  const removals = [];
  c.world.before('top', () => { lastTop = c.clock.now() - START; });
  c.world.before('rm', () => { removals.push(c.clock.now() - START); });
  const r = await c.go();
  assert.strictEqual(r.result, 'built-and-started');
  assert.strictEqual(removals.length, 1);
  assert.ok(removals[0] >= WAIT_LIMIT_MS, `removed at ${removals[0]} ms, before the limit`);
  assert.ok(lastTop < WAIT_LIMIT_MS + POLL_MS, `the last read was at ${lastTop} ms`);
  assert.strictEqual(c.world.calls.filter((x) => x === 'top').length, WAIT_LIMIT_MS / POLL_MS + 1);
});

test('a first set-up, with no old container, does not wait', async () => {
  const c = makeCase();
  const r = await c.go();
  assert.strictEqual(r.result, 'built-and-started');
  assert.ok(!c.world.calls.includes('top'));
});

test('a container that vanishes during the wait for runs is not an error: the new container starts and built-and-started is recorded', async () => {
  const c = makeReplacingCase();
  c.world.runs = [runLine(c)];
  c.world.before('top', () => { c.world.container = null; });
  const r = await c.go();
  assert.strictEqual(r.result, 'built-and-started');
  assert.ok(c.world.container && c.world.container.running && c.world.container.image === c.tag());
  assert.strictEqual(c.state().setup.result, 'built-and-started');
});

test('a container that exists but is not running is replaced without waiting', async () => {
  const c = makeReplacingCase();
  c.world.container.running = false;
  const r = await c.go();
  assert.strictEqual(r.result, 'built-and-started');
  assert.ok(!c.world.calls.includes('top'));
});

test('onWait receives the runs that are inside', async () => {
  const c = makeReplacingCase();
  c.world.runs = [runLine(c)];
  let tops = 0;
  c.world.before('top', () => { tops += 1; if (tops === 3) c.world.runs.length = 0; });
  const seen = [];
  await c.go({}, { onWait: (runs) => seen.push(runs) });
  assert.deepStrictEqual(seen, [[{ pid: 4711, worktree: path.basename(c.repo) }]]);
  // with no onWait given, a wait calls nothing
  const d = makeReplacingCase();
  d.world.runs = [runLine(d)];
  let n = 0;
  d.world.before('top', () => { n += 1; if (n === 2) d.world.runs.length = 0; });
  assert.strictEqual((await d.go()).result, 'built-and-started');
});

test('the old image is removed after the new container starts', async () => {
  const c = makeReplacingCase();
  const r = await c.go();
  const verbs = c.verbs();
  assert.deepStrictEqual(verbs.slice(-2), [`run ${c.tag()}`, `rmi ${OLD_TAG}`]);
  assert.deepStrictEqual([...c.world.images], [c.tag()]);
  assert.strictEqual(r.result, 'built-and-started');
});

test('a set-up that finds the container current still removes an old image', async () => {
  const c = makeCase();
  const tag = c.tag();
  c.world.images.add(tag);
  c.world.images.add(OLD_TAG);
  c.world.container = { id: 'abc123', image: tag, running: true, mount: { src: c.repo, dst: c.repo, rw: false } };
  const r = await c.go();
  assert.strictEqual(r.result, 'nothing-to-do');
  assert.deepStrictEqual(c.verbs(), [`rmi ${OLD_TAG}`]);
  assert.deepStrictEqual([...c.world.images], [tag]);
});

test('removeOtherImages ignores a removal that fails and never removes the current tag', () => {
  const c = makeCase();
  c.world.images.add('ct-tests:keep');
  c.world.images.add('ct-tests:stuck');
  const docker = (args) => (args[0] === 'rmi' && args[1] === 'ct-tests:stuck'
    ? { status: 1, stdout: '', stderr: 'conflict: image is being used' }
    : c.world.docker(args));
  removeOtherImages(docker, 'ct-tests:keep');
  assert.deepStrictEqual([...c.world.images], ['ct-tests:keep', 'ct-tests:stuck']);
  assert.ok(!c.world.calls.includes('rmi ct-tests:keep'));
});

test('buildMs is the time the build took', async () => {
  const c = makeCase();
  c.world.build = { status: 0, output: 'ok\n', ms: 1234 };
  const r = await c.go();
  assert.strictEqual(r.result, 'built-and-started');
  assert.strictEqual(r.buildMs, 1234);
});

test('an abort flag already set when the lock body starts returns aborted with no docker call and nothing written', async () => {
  const c = makeCase();
  const bytes = c.stateBytes();
  const ac = new AbortController();
  ac.abort();
  const r = await c.go({}, { signal: ac.signal });
  assert.deepStrictEqual({ result: r.result, exit: r.exit, written: r.written }, { result: 'aborted', exit: 1, written: false });
  assert.deepStrictEqual(c.world.calls, []);
  assert.strictEqual(c.stateBytes(), bytes);
  assert.strictEqual(readLockOwner(c.sd), null);
});

test('an aborted set-up writes nothing more', async () => {
  const c = makeReplacingCase();
  c.world.runs = [runLine(c)];
  const bytes = c.stateBytes();
  const ac = new AbortController();
  c.world.before('top', () => ac.abort());
  const r = await c.go({}, { signal: ac.signal });
  assert.deepStrictEqual({ result: r.result, exit: r.exit, written: r.written }, { result: 'aborted', exit: 1, written: false });
  assert.deepStrictEqual(c.verbs(), [`build ${c.tag()}`], 'the old container is neither removed nor replaced');
  assert.ok(c.world.container && c.world.container.image === OLD_TAG);
  assert.strictEqual(c.stateBytes(), bytes);
  assert.strictEqual(readLockOwner(c.sd), null);
});

test('when the old container cannot be removed, set-up is start-failed, starts nothing and writes nothing', async () => {
  const c = makeReplacingCase();
  const bytes = c.stateBytes();
  const docker = (args) => (args[0] === 'rm'
    ? { status: 1, stdout: '', stderr: 'Error response from daemon: cannot remove container\nis in use\n' }
    : c.world.docker(args));
  const r = await c.go({}, { docker });
  assert.deepStrictEqual({ result: r.result, exit: r.exit, written: r.written }, { result: 'start-failed', exit: 0, written: false });
  assert.strictEqual(r.error, 'could not remove the old container: Error response from daemon: cannot remove container is in use');
  assert.ok(!c.world.calls.some((x) => x.startsWith('run ')), 'no run was attempted');
  assert.strictEqual(c.stateBytes(), bytes);
  assert.strictEqual(readLockOwner(c.sd), null);
});

test('when the old container cannot be removed and docker says nothing, the error names the status', async () => {
  const c = makeReplacingCase();
  const docker = (args) => (args[0] === 'rm' ? { status: 1, stdout: '', stderr: '' } : c.world.docker(args));
  const r = await c.go({}, { docker });
  assert.strictEqual(r.result, 'start-failed');
  assert.strictEqual(r.error, 'could not remove the old container: status 1');
});

// The kill harness (engine-crash-and-signal-tests): a seam throws a sentinel once; the test copies state.json
// and setup.lock at the throw (set-up's own `finally` releases the lock on the way out, a SIGKILL would
// not), puts both back, and runs set-up again as another process for which the first pid is gone.
class Killed extends Error {}

const evOf = (args) => `docker:${args[0] === 'image' ? 'image inspect' : args[0]}`;

// Every point a set-up can die at: each docker call, the build, the state read under the lock and the
// state.json rename. `onEvent(label)` is called before the point takes effect and may throw.
function seams(c, onEvent) {
  return {
    docker: (args) => { onEvent(evOf(args)); return c.world.docker(args); },
    buildImage: (o) => { onEvent('build'); return c.world.buildImage(o); },
    readState: (d) => { onEvent('readState'); return readState(d); },
  };
}

async function withRenameSeam(c, onEvent, fn) {
  const real = fs.renameSync;
  fs.renameSync = (from, to) => {
    if (to === paths(c.sd).state) onEvent('rename');
    return real.call(fs, from, to);
  };
  try { return await fn(); } finally { fs.renameSync = real; }
}

const bytesOrNull = (file) => { try { return fs.readFileSync(file); } catch (_) { return null; } };
const putBack = (file, bytes) => { if (bytes === null) fs.rmSync(file, { force: true }); else fs.writeFileSync(file, bytes); };

// One clean replacing run: the list of its points.
async function cleanRunPoints() {
  const c = makeReplacingCase();
  const events = [];
  const onEvent = (e) => events.push(e);
  const r = await withRenameSeam(c, onEvent, () => c.go({}, seams(c, onEvent)));
  assert.strictEqual(r.result, 'built-and-started');
  return events;
}

// Kills the replacing set-up at point `index`, restores the files as they were at the throw, then runs
// set-up again as another process. Returns the second case and its result.
async function killAt(index) {
  const c = makeReplacingCase();
  let n = 0;
  let snap = null;
  const onEvent = () => {
    if (n++ !== index) return;
    snap = { state: bytesOrNull(paths(c.sd).state), lock: bytesOrNull(paths(c.sd).lock) };
    throw new Killed('killed');
  };
  await withRenameSeam(c, onEvent, async () => {
    await assert.rejects(c.go({}, seams(c, onEvent)), (e) => e instanceof Killed);
  });
  assert.ok(snap, `point ${index} was reached`);
  assert.ok(snap.lock && JSON.parse(snap.lock).pid === SELF, 'the lock named the first set-up at the throw');
  putBack(paths(c.sd).state, snap.state);
  putBack(paths(c.sd).lock, snap.lock);
  const second = await c.go({}, { pid: SELF + 1, isAlive: (p) => p !== SELF });
  return { c, second };
}

function assertConverged(c, second, label) {
  const tag = c.tag();
  const ct = c.world.container;
  assert.ok(ct && ct.running && ct.image === tag, `${label}: one running container on the current image`);
  assert.deepStrictEqual(ct.mount, { src: c.repo, dst: c.repo, rw: false }, `${label}: the read-only mount`);
  assert.deepStrictEqual([...c.world.images], [tag], `${label}: no leftover image`);
  const s = c.state();
  assert.strictEqual(s.image.hash, contentHash(c.dir), `${label}: state names the current hash`);
  assert.ok(['built-and-started', 'nothing-to-do'].includes(s.setup.result), `${label}: result ${s.setup.result}`);
  assert.strictEqual(second.result, s.setup.result);
  assert.deepStrictEqual(fs.readdirSync(c.sd).filter((f) => f.startsWith('setup.lock')), [], `${label}: no lock or stale lock left`);
  assert.deepStrictEqual(fs.readdirSync(c.sd).filter((f) => /\.(tmp|new)$/.test(f) || f.includes('.stale.')), [], `${label}: no .tmp, .new or .stale. file left`);
}

async function killedAtNamedPoint(find, label) {
  const events = await cleanRunPoints();
  const index = find(events);
  assert.ok(index >= 0 && index < events.length, `${label}: the point exists in a clean run`);
  const { c, second } = await killAt(index);
  assertConverged(c, second, label);
}

test('AC9.1: killed after taking the lock, the next set-up ends with one running container on the current content', async () => {
  await killedAtNamedPoint((e) => e.indexOf('readState'), 'lock');
});

test('AC9.1: killed after the build, the next set-up ends with one running container on the current content', async () => {
  await killedAtNamedPoint((e) => e.indexOf('build') + 1, 'after the build');
});

test('AC9.1: killed after removing the old container and before starting the new one, the next set-up converges', async () => {
  await killedAtNamedPoint((e) => e.indexOf('docker:run'), 'between rm and run');
});

test('AC9.1: killed after starting the new container and before writing state.json, the next set-up converges', async () => {
  await killedAtNamedPoint((e) => e.indexOf('rename'), 'before the state write');
});

test('killed at every docker call, build and state write of a replacing set-up, the next set-up converges', async () => {
  const events = await cleanRunPoints();
  for (const required of ['readState', 'build', 'docker:rm', 'docker:run', 'docker:rmi', 'rename']) {
    assert.ok(events.includes(required), `a clean replacing run has a ${required} point`);
  }
  for (let i = 0; i < events.length; i += 1) {
    const { c, second } = await killAt(i);
    assertConverged(c, second, `point ${i} (${events[i]})`);
  }
});

// ---- the setup command: parsing, the in-process command, the stop signals, and real processes ----

test('parseArgs reads on, off, setup and status, and refuses operands', () => {
  for (const command of ['on', 'off', 'setup', 'status']) {
    assert.deepStrictEqual(parseArgs([command]), { kind: 'command', command });
    assert.deepStrictEqual(parseArgs([command, 'x']), { error: `${command} takes no arguments` });
    assert.deepStrictEqual(parseArgs([command, '--full']), { error: `${command} takes no arguments` });
  }
  assert.deepStrictEqual(parseArgs(['run', 'a.js']), { kind: 'files', operands: ['a.js'] });
});

function collector() {
  const chunks = [];
  return { write(s) { chunks.push(String(s)); return true; }, text: () => chunks.join('') };
}

// `run(['setup'])` in-process over the case's world: real git on the scratch repository, the fake docker.
async function runSetupCommand(c, over = {}) {
  const stderr = collector();
  const stdout = collector();
  const proc = new EventEmitter();
  const deps = {
    docker: c.world.docker, git: (args, cwd) => git(cwd, args), cwd: c.repo, env: {}, platform: 'linux', pid: SELF,
    now: c.clock.now, isAlive: (p) => p === OTHER, stderr, stdout, proc, gitBytes: defaultGitBytes,
    buildImage: c.world.buildImage, sleep: c.clock.sleep, dir: c.sd, ...over,
  };
  const code = await run(['setup'], deps);
  return { code, stderr: stderr.text(), stdout: stdout.text(), proc };
}

test('setup in-process: a built-and-started set-up prints nothing, exits 0 and leaves no stop handlers', async () => {
  const c = makeCase();
  const r = await runSetupCommand(c);
  assert.strictEqual(r.code, 0);
  assert.strictEqual(r.stderr, '');
  assert.strictEqual(r.stdout, '');
  assert.strictEqual(c.state().setup.result, 'built-and-started');
  assert.strictEqual(r.proc.listenerCount('SIGINT'), 0);
  assert.strictEqual(r.proc.listenerCount('SIGTERM'), 0);
});

test('setup in-process: every skip prints nothing and exits 0; no origin/main exits 1 and prints nothing', async () => {
  const off = makeCase({ routing: false });
  const a = await runSetupCommand(off);
  assert.deepStrictEqual({ code: a.code, stderr: a.stderr, stdout: a.stdout }, { code: 0, stderr: '', stdout: '' });
  const held = makeCase();
  fs.writeFileSync(paths(held.sd).lock, JSON.stringify({ pid: OTHER, at: new Date(START).toISOString() }));
  const b = await runSetupCommand(held);
  assert.deepStrictEqual({ code: b.code, stderr: b.stderr, stdout: b.stdout }, { code: 0, stderr: '', stdout: '' });
  const none = makeCase();
  git(none.repo, ['update-ref', '-d', 'refs/remotes/origin/main']);
  const d = await runSetupCommand(none);
  assert.deepStrictEqual({ code: d.code, stderr: d.stderr, stdout: d.stdout }, { code: 1, stderr: '', stdout: '' });
});

test('setup in-process: Docker not answering prints nothing, exits 0 and writes nothing', async () => {
  const c = makeCase();
  c.world.dockerUp = false;
  const bytes = c.stateBytes();
  const r = await runSetupCommand(c);
  assert.deepStrictEqual({ code: r.code, stderr: r.stderr, stdout: r.stdout }, { code: 0, stderr: '', stdout: '' });
  assert.strictEqual(c.stateBytes(), bytes);
  assert.strictEqual(readLockOwner(c.sd), null);
});

test('setup in-process: a failed build prints one line naming setup.log and exits 0', async () => {
  const c = makeCase();
  c.world.build = { status: 1, output: 'boom\n' };
  const r = await runSetupCommand(c);
  assert.strictEqual(r.code, 0);
  assert.strictEqual(r.stderr, `test-container.js: main's test image did not build — see ${paths(c.sd).log}\n`);
  assert.strictEqual(r.stdout, '');
});

test('setup in-process: a container that does not start prints one line with the error and exits 0', async () => {
  const c = makeCase();
  c.world.images.add(c.tag());
  c.world.before('run', () => { c.world.container = { id: 'squatter', image: 'x', running: true, mount: null }; });
  const r = await runSetupCommand(c);
  assert.strictEqual(r.code, 0);
  const lines = r.stderr.split('\n').filter(Boolean);
  assert.strictEqual(lines.length, 1);
  assert.match(lines[0], /^test-container\.js: the test container did not start \(.+\)$/);
  assert.strictEqual(r.stdout, '');
});

test('setup in-process: a stop signal during the build aborts it, writes nothing more and exits 143', async () => {
  const c = makeCase();
  const bytes = c.stateBytes();
  c.world.build = { status: 0, output: '', hold: true };
  const proc = new EventEmitter();
  c.world.before('build', () => setImmediate(() => proc.emit('SIGTERM')));
  const r = await runSetupCommand(c, { proc });
  assert.strictEqual(r.code, 143);
  assert.strictEqual(r.stderr, '');
  assert.strictEqual(c.stateBytes(), bytes);
  assert.strictEqual(readLockOwner(c.sd), null);
  assert.strictEqual(proc.listenerCount('SIGTERM'), 0);
});

test('setup in a checkout outside the main checkout exits 2 with the line run prints', async () => {
  const c = makeCase();
  const bytes = c.stateBytes();
  const outside = scratchDir('ct-setup-outside-', { realpath: true });
  const fakeGit = (args) => (args.includes('--git-common-dir') ? path.join(c.repo, '.git') : outside);
  const r = await runSetupCommand(c, { git: fakeGit, cwd: outside });
  assert.strictEqual(r.code, 2);
  assert.strictEqual(r.stderr, "test-container.js: this checkout is outside the repository's main checkout — nothing run\n");
  assert.deepStrictEqual(c.world.calls, []);
  assert.strictEqual(c.stateBytes(), bytes, 'state.json byte-identical');
  assert.deepStrictEqual(fs.readdirSync(c.sd).sort(), ['state.json'], 'nothing else written to the state folder');
});

test('setup where the checkout cannot be resolved exits 2 with the line run prints', async () => {
  const c = makeCase();
  const broken = () => { throw new Error('not a git repository'); };
  const r = await runSetupCommand(c, { git: broken });
  assert.strictEqual(r.code, 2);
  assert.strictEqual(r.stderr, 'test-container.js: cannot resolve this git checkout (not a git repository) — nothing run\n');
  assert.deepStrictEqual(c.world.calls, []);
});

test('withStopSignals returns the body\'s code, hands it an abort signal, and removes its handlers on every path', async () => {
  const proc = new EventEmitter();
  assert.strictEqual(await withStopSignals({ proc }, async (signal) => { assert.strictEqual(signal.aborted, false); return 7; }), 7);
  assert.strictEqual(proc.listenerCount('SIGINT') + proc.listenerCount('SIGTERM'), 0);
  let seen = null;
  const code = await withStopSignals({ proc }, async (signal) => {
    assert.strictEqual(proc.listenerCount('SIGINT'), 1);
    proc.emit('SIGINT');
    await new Promise((resolve) => setImmediate(resolve));
    seen = signal.aborted;
    return 0;
  });
  assert.strictEqual(code, 130);
  assert.strictEqual(seen, true);
  assert.strictEqual(proc.listenerCount('SIGINT') + proc.listenerCount('SIGTERM'), 0);
  await assert.rejects(withStopSignals({ proc }, async () => { throw new Error('body failed'); }), /body failed/);
  assert.strictEqual(proc.listenerCount('SIGINT') + proc.listenerCount('SIGTERM'), 0);
});

// Real processes: the real tools/test-container.js over the PATH stub docker, in a scratch repository.

function setupFixture() {
  const { repo } = makeRepo({ symlink: false });
  const sd = scratchDir('ct-setup-proc-state-', { realpath: true });
  writeState({ ...emptyState(), routing: { on: true, since: '2026-12-01T00:00:00.000Z' } }, sd);
  const out = scratchDir('ct-setup-proc-out-', { realpath: true });
  return { repo, sd, out, log: path.join(out, 'docker.log'), buildPid: path.join(out, 'build.pid') };
}

function startSetup(fake, fx, extraEnv = {}) {
  const child = spawn(process.execPath, [TOOL, 'setup'], {
    cwd: fx.repo, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...GIT_ENV, CT_TEST_SUITE_SLOT_HELD: '1', CT_TEST_CONTAINER_STATE_DIR: fx.sd, PATH: fake.envPath, FAKE_DOCKER_LOG: fx.log,
      ...extraEnv,
    },
  });
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (d) => { stdout += d; });
  child.stderr.on('data', (d) => { stderr += d; });
  const done = new Promise((resolve) => {
    child.on('close', (code, signal) => resolve({ code, signal, stdout, stderr }));
  });
  return { child, done };
}

const dockerArgvs = (fx) => {
  let text = '';
  try { text = fs.readFileSync(fx.log, 'utf8'); } catch (_) { return []; }
  return text.split('\n').filter(Boolean).map((l) => JSON.parse(l));
};
const readPidFile = (file) => { try { const t = fs.readFileSync(file, 'utf8'); return /^\d+$/.test(t) ? Number(t) : null; } catch (_) { return null; } };
const killQuietly = (pid) => { try { process.kill(pid, 'SIGKILL'); } catch (_) { /* gone */ } };

test('setup over the stub builds, starts and records built-and-started, and prints nothing', { skip: STUB_SKIP }, async () => {
  const fake = writeFakeDockerDir();
  try {
    const fx = setupFixture();
    const r = await startSetup(fake, fx).done;
    assert.deepStrictEqual({ code: r.code, signal: r.signal, stdout: r.stdout, stderr: r.stderr }, { code: 0, signal: null, stdout: '', stderr: '' });
    const argvs = dockerArgvs(fx);
    assert.strictEqual(argvs.filter((a) => a[0] === 'build').length, 1);
    assert.strictEqual(argvs.filter((a) => a[0] === 'run' && a.includes('-d')).length, 1);
    assert.strictEqual(readState(fx.sd).setup.result, 'built-and-started');
    assert.strictEqual(readLockOwner(fx.sd), null);
  } finally {
    fake.remove();
  }
});

// Both children start together over one docker log and one wait file: the fake build of whichever takes the
// lock stays alive until the wait file exists, so the one that closes first is the one that found the lock held.
// Only then is the wait file created.
async function twoSetupRun() {
  const fake = writeFakeDockerDir();
  const children = [];
  let fx = null;
  try {
    fx = setupFixture();
    const waitFile = path.join(fx.out, 'build.go');
    const env = (n) => ({ FAKE_BUILD_PID: path.join(fx.out, `build-${n}.pid`), FAKE_BUILD_WAIT_FILE: waitFile });
    const a = startSetup(fake, fx, env('a'));
    const b = startSetup(fake, fx, env('b'));
    children.push(a.child, b.child);
    const tagged = [a.done.then((r) => ({ who: 'a', r })), b.done.then((r) => ({ who: 'b', r }))];
    const loser = await Promise.race(tagged);
    fs.writeFileSync(waitFile, 'go');
    const winner = (await Promise.all(tagged)).find((t) => t.who !== loser.who);
    return {
      loser: loser.r, winner: winner.r, builds: dockerArgvs(fx).filter((x) => x[0] === 'build').length,
      result: readState(fx.sd).setup.result, lock: fs.existsSync(paths(fx.sd).lock),
    };
  } finally {
    for (const child of children) killQuietly(child.pid);
    for (const n of ['a', 'b']) {
      const pid = fx && readPidFile(path.join(fx.out, `build-${n}.pid`));
      if (pid) killQuietly(pid);
    }
    fake.remove();
  }
}

test('AC4.1: two setup processes started together: exactly one builds', { skip: STUB_SKIP }, async () => {
  const r = await twoSetupRun();
  assert.strictEqual(r.builds, 1);
  assert.deepStrictEqual([r.winner.code, r.loser.code], [0, 0]);
  assert.strictEqual(r.result, 'built-and-started');
  assert.strictEqual(r.lock, false, 'no setup.lock left');
});

test('AC4.2: two setup processes started together: the other exits 0 without building', { skip: STUB_SKIP }, async () => {
  const r = await twoSetupRun();
  assert.deepStrictEqual({ code: r.loser.code, out: r.loser.stdout + r.loser.stderr }, { code: 0, out: '' });
  assert.strictEqual(r.builds, 1);
});

test('a real SIGTERM during the build ends the build, writes nothing more, removes the lock and exits 143', { skip: STUB_SKIP }, async () => {
  const fake = writeFakeDockerDir();
  let child = null;
  let buildPid = null;
  try {
    const fx = setupFixture();
    const before = fs.readFileSync(paths(fx.sd).state);
    const started = startSetup(fake, fx, { FAKE_BUILD_HANG_MS: '20000', FAKE_BUILD_PID: fx.buildPid });
    child = started.child;
    buildPid = await waitFor(() => readPidFile(fx.buildPid), 20000);
    assert.ok(buildPid, 'the stub build never started');
    child.kill('SIGTERM');
    const r = await started.done;
    assert.strictEqual(r.code, 143, r.stderr);
    assert.ok(await waitFor(() => !pidAlive(buildPid), 5000), 'the build process is gone within 5 seconds');
    assert.ok(Buffer.compare(fs.readFileSync(paths(fx.sd).state), before) === 0, 'state.json byte-identical');
    assert.ok(!fs.existsSync(paths(fx.sd).lock), 'no setup.lock left');
  } finally {
    if (child) killQuietly(child.pid);
    if (buildPid) killQuietly(buildPid);
    fake.remove();
  }
});

test('a real SIGKILL during the build leaves a lock the next setup takes over', { skip: STUB_SKIP }, async () => {
  const fake = writeFakeDockerDir();
  let child = null;
  let buildPid = null;
  try {
    const fx = setupFixture();
    const started = startSetup(fake, fx, { FAKE_BUILD_HANG_MS: '20000', FAKE_BUILD_PID: fx.buildPid });
    child = started.child;
    buildPid = await waitFor(() => readPidFile(fx.buildPid), 20000);
    assert.ok(buildPid, 'the stub build never started');
    child.kill('SIGKILL');
    const killed = await started.done;
    assert.strictEqual(killed.signal, 'SIGKILL');
    assert.strictEqual(JSON.parse(fs.readFileSync(paths(fx.sd).lock, 'utf8')).pid, child.pid, 'the lock still names the dead tool');
    killQuietly(buildPid);
    assert.ok(await waitFor(() => !pidAlive(buildPid), 5000), 'the stray fake build is gone');

    const second = await startSetup(fake, fx).done;
    assert.deepStrictEqual({ code: second.code, stdout: second.stdout, stderr: second.stderr }, { code: 0, stdout: '', stderr: '' });
    assert.strictEqual(dockerArgvs(fx).filter((a) => a[0] === 'build').length, 2);
    assert.strictEqual(readState(fx.sd).setup.result, 'built-and-started');
    assert.ok(!fs.existsSync(paths(fx.sd).lock), 'no setup.lock left');
  } finally {
    if (child) killQuietly(child.pid);
    if (buildPid) killQuietly(buildPid);
    fake.remove();
  }
});

test('a failed build is recorded, names setup.log on standard error and exits 0', { skip: STUB_SKIP }, async () => {
  const fake = writeFakeDockerDir();
  try {
    const fx = setupFixture();
    const r = await startSetup(fake, fx, { FAKE_BUILD_EXIT: '1' }).done;
    assert.strictEqual(r.code, 0);
    assert.strictEqual(r.stdout, '');
    assert.strictEqual(r.stderr, `test-container.js: main's test image did not build — see ${paths(fx.sd).log}\n`);
    assert.strictEqual(readState(fx.sd).setup.result, 'build-failed');
    const log = fs.readFileSync(paths(fx.sd).log, 'utf8');
    assert.match(log, /step 1/);
    assert.match(log, /last-line-marker/);
  } finally {
    fake.remove();
  }
});
