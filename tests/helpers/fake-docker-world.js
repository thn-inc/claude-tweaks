'use strict';
// A stateful in-process fake of Docker and a fake clock, for the test container's set-up step (#6646).
//
// makeWorld(...) answers the verbs the set-up step uses in the shapes recorded from real Docker Desktop
// (the plan's Global Constraints, "Recorded probes"): `info`, `image inspect`, `images`, `inspect`, `top`,
// `run -d`, `rm -f`, `rmi`. It keeps what those verbs change: `world.images` (a Set of tags),
// `world.container` ({ id, image, running, mount: { src, dst, rw } } or null) and `world.runs` (the `top`
// lines after the header). `world.calls` lists every verb in call order: `info`, `image inspect {tag}`,
// `images`, `inspect`, `top`, `run {tag}`, `rm ct-tests`, `rmi {tag}` and, for `world.buildImage`,
// `build {tag}`. `world.runArgs` holds the argv of each `run`.
// `world.build` ({ status, output, hold, ms }) drives `world.buildImage`: it writes `output` to `opts.logPath`,
// adds the tag to `world.images` when `status === 0`, and resolves on `setImmediate` after advancing the
// `clock` option (a fakeClock) by `ms` (default 0); with `hold` it resolves only when `opts.signal` aborts,
// with { status: 1, aborted: true }.
// `world.before(verb, fn)` calls `fn(args)` before that verb takes effect (verbs: the docker verbs above and
// `build`); `fn` may throw, which makes the verb throw.
// With `dockerUp: false` every docker call answers status 1, "Cannot connect to the Docker daemon"; the
// call is still listed in `world.calls`.
// fakeClock(startMs) -> { now, sleep, advance }: `sleep(ms)` adds `ms` to the clock and resolves on
// `setImmediate`, a macrotask, so abort handlers and other promises run.
// The file also holds the scratch-repository helper: makeRepo({ symlink }) -> { repo, dir } is a real git
// repository with tools/test-container/ committed and refs/remotes/origin/main at HEAD; `git(repo, args)` runs
// git there under a hermetic environment (GIT_ENV).

const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { scratchDir } = require('./tmp-dir.js');

const CONTAINER = 'ct-tests';
const NO_DAEMON = 'Cannot connect to the Docker daemon at unix:///var/run/docker.sock. Is the docker daemon running?';

function ok(stdout = '') {
  return { status: 0, stdout, stderr: '' };
}

function fail(stderr) {
  return { status: 1, stdout: '', stderr };
}

// The --mount value `mountSpec` writes: plain, or CSV-quoted fields.
function parseMount(spec) {
  const fields = [];
  const re = /(?:"((?:[^"]|"")*)"|([^,]*))(?:,|$)/g;
  let m;
  while ((m = re.exec(spec)) !== null && m[0] !== '') {
    fields.push(m[1] !== undefined ? m[1].replace(/""/g, '"') : m[2]);
  }
  const out = { src: null, dst: null, rw: true };
  for (const f of fields) {
    if (f.startsWith('src=')) out.src = f.slice(4);
    else if (f.startsWith('dst=')) out.dst = f.slice(4);
    else if (f === 'readonly') out.rw = false;
  }
  return out;
}

function makeWorld({
  images = [], container = null, runs = [], cpus = 8, memBytes = 25159757824, dockerUp = true, clock = null,
} = {}) {
  const world = {
    images: new Set(images),
    container,
    runs: [...runs],
    cpus,
    memBytes,
    dockerUp,
    calls: [],
    runArgs: [],
    build: { status: 0, output: 'build ok\n', hold: false },
    hooks: {},
    nextId: 1,
  };

  world.before = (verb, fn) => { world.hooks[verb] = fn; };
  const hook = (verb, args) => { if (world.hooks[verb]) world.hooks[verb](args); };

  // The entry `world.calls` gets for a docker call, or null for a verb the fake does not know.
  const callLabel = (verb, args) => {
    switch (verb) {
      case 'info': case 'images': case 'inspect': case 'top': return verb;
      case 'image inspect': return `image inspect ${args[2]}`;
      case 'run': return `run ${args[args.indexOf('sleep') - 1]}`;
      case 'rm': case 'rmi': return `${verb} ${args[args.length - 1]}`;
      default: return null;
    }
  };

  world.docker = (args) => {
    const verb = args[0] === 'image' ? `image ${args[1]}` : args[0];
    // A call is recorded before the daemon answers, so a call made while Docker is down still shows.
    const label = callLabel(verb, args);
    if (label !== null) world.calls.push(label);
    if (!world.dockerUp) return fail(NO_DAEMON);
    switch (verb) {
      case 'info':
        hook('info', args);
        if (args.some((a) => a.includes('.ServerVersion'))) return ok('27.3.1\n');
        return ok(`NCPU=${world.cpus} Mem=${world.memBytes}\n`);
      case 'image inspect': {
        const tag = args[2];
        hook('image inspect', args);
        return world.images.has(tag) ? ok('2026-04-22T01:48:20.724354564Z\n') : fail(`Error response from daemon: No such image: ${tag}`);
      }
      case 'images':
        hook('images', args);
        return ok([...world.images].map((t) => `${t}\n`).join(''));
      case 'inspect': {
        hook('inspect', args);
        const c = world.container;
        if (!c) return fail(`Error response from daemon: No such container: ${CONTAINER}`);
        const mounts = c.mount ? [{ Source: c.mount.src, Destination: c.mount.dst, RW: c.mount.rw }] : [];
        return ok(`${JSON.stringify({
          Id: c.id,
          State: { Running: c.running },
          Config: { Image: c.image },
          Mounts: mounts,
          HostConfig: { RestartPolicy: { Name: 'unless-stopped' }, Init: true, NanoCpus: 0, Memory: 0 },
        })}\n`);
      }
      case 'top': {
        hook('top', args);
        if (!world.container || !world.container.running) return fail(`Error response from daemon: No such container: ${CONTAINER}`);
        return ok(`${['PID                 COMMAND', ...world.runs].join('\n')}\n`);
      }
      case 'run': {
        const at = args.indexOf('sleep');
        const tag = args[at - 1];
        hook('run', args);
        world.runArgs.push(args);
        if (world.container) return fail(`docker: Error response from daemon: Conflict. The container name "/${CONTAINER}" is already in use.`);
        const id = `fakeid${String(world.nextId++).padStart(58, '0')}`;
        const spec = args[args.indexOf('--mount') + 1];
        world.container = { id, image: tag, running: true, mount: spec === undefined ? null : parseMount(spec) };
        return ok(`${id}\n`);
      }
      case 'rm':
        hook('rm', args);
        // Real Docker (29.9.3, probed 2026-12-06): a forced removal of a missing container prints nothing, exit 0.
        if (!world.container) return ok();
        world.container = null;
        return ok(`${CONTAINER}\n`);
      case 'rmi': {
        const tag = args[args.length - 1];
        hook('rmi', args);
        if (!world.images.has(tag)) return fail(`Error response from daemon: No such image: ${tag}`);
        world.images.delete(tag);
        return ok(`Untagged: ${tag}\n`);
      }
      default:
        return fail(`fake docker: unsupported ${args.join(' ')}`);
    }
  };

  world.buildImage = (opts) => {
    world.calls.push(`build ${opts.tag}`);
    hook('build', opts);
    fs.writeFileSync(opts.logPath, world.build.output);
    if (!world.dockerUp) return Promise.resolve({ status: 1, aborted: false });
    if (world.build.hold) {
      return new Promise((resolve) => {
        const done = () => resolve({ status: 1, aborted: true });
        if (opts.signal && opts.signal.aborted) done();
        else if (opts.signal) opts.signal.addEventListener('abort', done, { once: true });
      });
    }
    return new Promise((resolve) => setImmediate(() => {
      if (clock && world.build.ms) clock.advance(world.build.ms);
      if (world.build.status === 0) world.images.add(opts.tag);
      resolve({ status: world.build.status, aborted: false });
    }));
  };

  return world;
}

function fakeClock(startMs) {
  let t = startMs;
  return {
    now: () => t,
    sleep: (ms) => new Promise((resolve) => { t += ms; setImmediate(resolve); }),
    advance: (ms) => { t += ms; },
  };
}

const GIT_ENV = (() => {
  const env = { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' };
  for (const name of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_COMMON_DIR']) delete env[name];
  return env;
})();

function git(repo, args) {
  const r = spawnSync('git', [
    '-c', 'core.autocrlf=false', '-c', 'user.name=T', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false',
    ...args,
  ], { cwd: repo, env: GIT_ENV, encoding: 'utf8', windowsHide: true });
  assert.strictEqual(r.status, 0, r.stderr);
  return r.stdout.trim();
}

// A scratch repository with tools/test-container/ committed and refs/remotes/origin/main set to HEAD.
function makeRepo({ symlink = true } = {}) {
  const repo = scratchDir('ct setup repo ', { realpath: true });
  git(repo, ['init', '-q']);
  const dir = path.join(repo, 'tools', 'test-container');
  fs.mkdirSync(path.join(dir, 'sub'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'Dockerfile'), 'FROM scratch\n');
  // On win32 there is no executable bit on disk, and Git for Windows may still give a file with a shebang
  // line mode 100755, so the two hashing paths (disk, git tree) could read it differently: no shebang there.
  fs.writeFileSync(path.join(dir, 'run.sh'), process.platform === 'win32' ? 'echo hi\n' : '#!/bin/sh\necho hi\n');
  fs.chmodSync(path.join(dir, 'run.sh'), 0o755);
  fs.writeFileSync(path.join(dir, 'sub', 'a.txt'), 'a\n');
  if (symlink) fs.symlinkSync('Dockerfile', path.join(dir, 'link'));
  fs.writeFileSync(path.join(repo, 'README'), 'outside\n');
  git(repo, ['add', '-A']);
  git(repo, ['commit', '-q', '-m', 'one']);
  git(repo, ['update-ref', 'refs/remotes/origin/main', 'HEAD']);
  return { repo, dir };
}

module.exports = { makeWorld, fakeClock, CONTAINER, GIT_ENV, git, makeRepo };
