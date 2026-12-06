'use strict';

// The test container's set-up step (#6646). Two contracts hold this file together:
//   1. Everything in this directory is hashed into the image's identity (`contentHash`, `originContentHash`),
//      so an edit here, a comment included, is a new image.
//   2. A run inside the container is recognised by `ENTRY_MARKER` in its command line (`parseRuns`).
// Maintainer tooling: nothing under tools/ ships.

const fs = require('fs');
const path = require('path');
const { spawnSync, spawn: childSpawn } = require('child_process');
const { hashEntries, contentHash, mountSpec, defaultDocker } = require('./image.js');
const { ENTRY_MARKER } = require('./entry.js');
const { stateDir, paths, emptyState, readState, withSetupLock } = require('../test-container-state.js');
const { isPidAlive } = require('../../plugin/bin/lib/suite-slot.js');

const WAIT_LIMIT_MS = 10 * 60 * 1000;
const RETRY_AFTER_MS = 24 * 60 * 60 * 1000;
const POLL_MS = 5000;
const CONTAINER = 'ct-tests';

const routedTag = (hash) => `ct-tests:${hash}`;

const IMAGE_DIR = 'tools/test-container';
const ORIGIN_MAIN = 'refs/remotes/origin/main';

function defaultGitBytes(args, cwd) {
  // A GIT_DIR, GIT_WORK_TREE or GIT_COMMON_DIR in the environment would redirect the read away from `cwd`.
  const env = { ...process.env };
  for (const name of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_COMMON_DIR']) delete env[name];
  const r = spawnSync('git', args, { cwd, env, windowsHide: true, maxBuffer: 64 * 1024 * 1024 });
  // A spawn error (git not installed) propagates as is; a non-zero exit carries `status`.
  if (r.error) throw r.error;
  if (r.status !== 0) {
    throw Object.assign(new Error(`git ${args[0]} failed (status ${r.status}): ${String(r.stderr || '')}`), { status: r.status });
  }
  return r.stdout;
}

// The hash `contentHash` would give tools/test-container/ as origin/main last fetched holds it, or null
// when there is no such ref. Nothing fetches.
function originContentHash(gitBytes, cwd) {
  try {
    gitBytes(['rev-parse', '--verify', '--quiet', `${ORIGIN_MAIN}^{commit}`], cwd);
  } catch (e) {
    // null only when git ran and exited non-zero; a spawn error (no git) propagates.
    if (typeof e.status === 'number') return null;
    throw e;
  }
  const tree = gitBytes(['ls-tree', '-r', '-z', '--full-tree', ORIGIN_MAIN, '--', IMAGE_DIR], cwd).toString('utf8');
  const entries = [];
  for (const record of tree.split('\0')) {
    if (!record) continue;
    const tab = record.indexOf('\t');
    const [mode, , sha] = record.slice(0, tab).split(' ');
    const file = record.slice(tab + 1);
    if (!file.startsWith(`${IMAGE_DIR}/`)) continue;
    const rel = file.slice(IMAGE_DIR.length + 1);
    if (mode !== '120000' && mode !== '100755' && mode !== '100644') continue;
    const bytes = gitBytes(['cat-file', 'blob', sha], cwd);
    if (mode === '120000') entries.push({ rel, symlink: true, target: bytes.toString('utf8') });
    else entries.push({ rel, symlink: false, exec: mode === '100755', bytes });
  }
  return hashEntries(entries);
}

// `docker top` output -> the entry processes in it. The arguments are joined with single spaces, so a
// path holding a space is not delimited: the checkout root is read from `mount` (or, with none, from the
// first ` /`) up to the marker.
function parseRuns(topStdout, mount) {
  const runs = [];
  const marker = `/${ENTRY_MARKER}`;
  const lines = String(topStdout).split('\n').slice(1);
  for (const raw of lines) {
    const line = raw.trim();
    const first = line.split(/\s+/, 1)[0];
    if (!/^\d+$/.test(first)) continue;
    const pid = Number(first);
    let at = -1;
    for (let from = line.indexOf(marker); from !== -1; from = line.indexOf(marker, from + 1)) {
      const after = line[from + marker.length];
      if (after === undefined || after === ' ') { at = from; break; }
    }
    if (at === -1) continue;
    let start = mount ? line.indexOf(mount) : -1;
    if (start === -1) start = line.indexOf(' /') + 1;
    if (start <= 0 || start > at) continue;
    runs.push({ pid, worktree: path.posix.basename(line.slice(start, at)) });
  }
  return runs;
}

function runsInside(docker) {
  const r = docker(['top', CONTAINER, '-eo', 'pid,args']);
  if (r.status !== 0) return null;
  return parseRuns(r.stdout, null);
}

// What docker holds for `tag` and for the container: { imageExists, builtAt, container }, where container is
// null or { id, running, image, mounts: [{ src, dst, rw }] }. A call that fails reads as "not there".
function readWorld(docker, tag) {
  const img = docker(['image', 'inspect', tag, '--format', '{{.Created}}']);
  const imageExists = img.status === 0;
  const builtAt = imageExists ? String(img.stdout).trim() || null : null;
  const c = docker(['inspect', '--type', 'container', CONTAINER, '--format', '{{json .}}']);
  let container = null;
  if (c.status === 0) {
    let info = null;
    try { info = JSON.parse(c.stdout); } catch (_) { info = null; }
    if (info && typeof info === 'object') {
      container = {
        id: info.Id,
        running: !!(info.State && info.State.Running),
        image: info.Config && info.Config.Image,
        mounts: (info.Mounts || []).map((m) => ({ src: m.Source, dst: m.Destination, rw: m.RW })),
      };
    }
  }
  return { imageExists, builtAt, container };
}

// Runs `docker build -t {tag} {dir}` with both output streams going to `logPath` (truncated first) and
// standard input ignored. Aborting `signal` sends the child SIGTERM. Resolves { status, aborted } on close;
// a spawn error resolves { status: 1 } with its message in the log. `env` (default process.env) is the
// child's environment.
function buildImage({ dir, tag, logPath, signal, spawn = childSpawn, env = process.env }) {
  const fd = fs.openSync(logPath, 'w');
  if (signal && signal.aborted) {
    fs.closeSync(fd);
    return Promise.resolve({ status: 1, aborted: true });
  }
  return new Promise((resolve) => {
    let aborted = false;
    let settled = false;
    let child;
    const onAbort = () => {
      aborted = true;
      try { child.kill('SIGTERM'); } catch (_) { /* already gone */ }
    };
    const finish = (status) => {
      if (settled) return;
      settled = true;
      if (signal) signal.removeEventListener('abort', onAbort);
      resolve({ status, aborted });
    };
    try {
      child = spawn('docker', ['build', '-t', tag, dir], { stdio: ['ignore', fd, fd], windowsHide: true, env });
    } catch (err) {
      fs.writeSync(fd, `${err.message}\n`);
      fs.closeSync(fd);
      finish(1);
      return;
    }
    fs.closeSync(fd);
    child.on('error', (err) => {
      try { fs.appendFileSync(logPath, `${err.message}\n`); } catch (_) { /* the log is best effort here */ }
      finish(1);
    });
    child.on('close', (code) => finish(code === null || code === undefined ? 1 : code));
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
  });
}

// True when the Docker daemon answers.
const dockerAnswers = (docker) => docker(['info', '--format', '{{.ServerVersion}}']).status === 0;

const DOCKER_DOWN = { result: 'docker-down', exit: 0, written: false };

const ABORTED = { result: 'aborted', exit: 1, written: false };

// Resolves after `ms`, or at once when `signal` aborts; the timer and the listener are removed either way.
function abortableSleep(ms, signal) {
  return new Promise((resolve) => {
    if (signal && signal.aborted) {
      resolve();
      return;
    }
    let timer = null;
    const done = () => {
      clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', done);
      resolve();
    };
    timer = setTimeout(done, ms);
    if (signal) signal.addEventListener('abort', done, { once: true });
  });
}

// True when the container exists and is running. A call that fails, or output that does not parse, reads as
// "not running".
function containerRunning(docker) {
  const r = docker(['inspect', '--type', 'container', CONTAINER, '--format', '{{json .}}']);
  if (r.status !== 0) return false;
  try {
    const info = JSON.parse(r.stdout);
    return !!(info && info.State && info.State.Running);
  } catch (_) {
    return false;
  }
}

// Waits while the container holds runs: reads `docker top` every POLL_MS until no run is inside or `limitMs`
// has passed. `onWait(runs)` is called once, with the first non-empty list. Resolves { waitedMs, left } where
// `left` is what the last successful read found still inside at the limit. A set abort flag returns at once,
// and so does a container that is gone or stopped (nothing can be inside it). A `docker top` that fails on a
// container still running is not read as "no run inside": the wait goes on, so a passing daemon error never
// lets the caller remove a container with runs in it before the limit. Every wait is a real macrotask wait,
// so the abort flag is read after each one.
async function waitForRunsToEnd({ docker, now, sleep = abortableSleep, signal, onWait, limitMs = WAIT_LIMIT_MS }) {
  const start = now();
  let announced = false;
  let lastRuns = [];
  for (;;) {
    if (signal && signal.aborted) return { waitedMs: now() - start, left: [] };
    const runs = runsInside(docker);
    if (runs === null) {
      if (!containerRunning(docker)) return { waitedMs: now() - start, left: [] };
    } else if (runs.length === 0) {
      return { waitedMs: now() - start, left: [] };
    } else {
      lastRuns = runs;
      if (!announced) {
        announced = true;
        if (typeof onWait === 'function') onWait(runs);
      }
    }
    if (now() - start >= limitMs) return { waitedMs: now() - start, left: lastRuns };
    await sleep(POLL_MS, signal);
  }
}

// Removes every ct-tests image except `tag`. A removal that fails is ignored: the next set-up tries again.
function removeOtherImages(docker, tag) {
  const listed = docker(['images', '--format', '{{.Repository}}:{{.Tag}}', CONTAINER]);
  if (listed.status !== 0) return;
  for (const raw of String(listed.stdout).split('\n')) {
    const other = raw.trim();
    if (other && other !== tag) docker(['rmi', other]);
  }
}

const lastLine = (file) => {
  let text = '';
  try { text = fs.readFileSync(file, 'utf8'); } catch (_) { return null; }
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
  return lines.length ? lines[lines.length - 1] : null;
};

// The set-up step: decide whether main's test image and container need building or starting, do it, and
// record the result. The order of the checks is docs/test-container.md's "The set-up step"; everything from
// the state read on runs under setup.lock, and the abort flag is read after every await.
async function runSetup({ root, main, force = false }, deps = {}) {
  const dir = deps.dir || stateDir();
  const docker = deps.docker || defaultDocker;
  const gitBytes = deps.gitBytes || defaultGitBytes;
  const build = deps.buildImage || buildImage;
  const pid = deps.pid || process.pid;
  const now = deps.now || Date.now;
  const sleep = deps.sleep || abortableSleep;
  const isAlive = deps.isAlive || isPidAlive;
  const signal = deps.signal;
  const readStateFn = deps.readState || readState;
  const aborted = () => !!(signal && signal.aborted);

  const outcome = await withSetupLock(async (lock) => {
    if (aborted()) return ABORTED;
    let read;
    try {
      read = readStateFn(dir);
    } catch (err) {
      // A file-system error (EACCES, EISDIR) ends the step; anything else is a bug and propagates.
      // The result is never written to state.json: the closed set of written results is unchanged.
      if (!err || typeof err.code !== 'string') throw err;
      return { result: 'state-unreadable', code: err.code, exit: 1, written: false };
    }
    if (read && read.unknownVersion) return { result: 'unknown-version', exit: 0, written: false };
    const state = read || emptyState();

    const hash = originContentHash(gitBytes, root);
    if (hash === null) return { result: 'no-origin', exit: 1, written: false };
    if (!force && !(state.routing && state.routing.on === true)) return { result: 'routing-off', exit: 0, written: false };
    if (contentHash(path.join(root, IMAGE_DIR)) !== hash) return { result: 'not-main', exit: 0, written: false };
    const last = state.setup;
    if (!force && last && last.result === 'build-failed' && last.hash === hash && now() - Date.parse(last.at) <= RETRY_AFTER_MS) {
      return { result: 'retry-later', exit: 0, written: false };
    }

    if (!dockerAnswers(docker)) return DOCKER_DOWN;

    const tag = routedTag(hash);
    const world = readWorld(docker, tag);
    const c = world.container;
    const current = !!c && c.running && c.image === tag && c.mounts.some((m) => m.dst === main && m.rw === false);

    const write = (result, extra, builtAt) => {
      const next = {
        ...state, image: { hash, builtAt }, mount: main,
        setup: { at: new Date(now()).toISOString(), result, error: null, hash },
      };
      lock.write(next);
      return { result, exit: 0, written: true, hash, ...extra };
    };

    if (world.imageExists && current) {
      removeOtherImages(docker, tag);
      return write('nothing-to-do', { built: false, started: false }, world.builtAt);
    }

    let built = false;
    let buildMs = 0;
    if (!world.imageExists) {
      const t0 = now();
      const b = await build({ dir: path.join(root, IMAGE_DIR), tag, logPath: paths(dir).log, signal });
      if (aborted() || b.aborted) return ABORTED;
      if (b.status !== 0) {
        // A build that failed because Docker went away is not a failed build: nothing is recorded.
        if (!dockerAnswers(docker)) return DOCKER_DOWN;
        const error = lastLine(paths(dir).log) || `docker build failed (status ${b.status})`;
        lock.write({ ...state, setup: { at: new Date(now()).toISOString(), result: 'build-failed', error, hash } });
        return { result: 'build-failed', exit: 0, written: true, hash, error };
      }
      built = true;
      buildMs = now() - t0;
    }

    if (c) {
      if (c.running) {
        await waitForRunsToEnd({ docker, now, sleep, signal, onWait: deps.onWait });
        if (aborted()) return ABORTED;
      }
      const removed = docker(['rm', '-f', CONTAINER]);
      if (removed.status !== 0) {
        const why = String(removed.stderr || removed.stdout).split('\n').map((l) => l.trim()).filter(Boolean).join(' ') || `status ${removed.status}`;
        return { result: 'start-failed', exit: 0, written: false, error: `could not remove the old container: ${why}` };
      }
    }
    const started = docker([
      'run', '-d', '--name', CONTAINER, '--init', '--restart', 'unless-stopped', '--mount', mountSpec(main), tag, 'sleep', 'infinity',
    ]);
    if (started.status !== 0) {
      return { result: 'start-failed', exit: 0, written: false, error: String(started.stderr || started.stdout).trim() };
    }
    const containerId = String(started.stdout).trim();
    const created = docker(['image', 'inspect', tag, '--format', '{{.Created}}']);
    const builtAt = created.status === 0 ? String(created.stdout).trim() || null : null;
    removeOtherImages(docker, tag);
    return write('built-and-started', { built, started: true, containerId, buildMs }, builtAt);
  }, { dir, pid, now, isAlive, waitMs: 0, sleep });

  if (!outcome.taken) return { result: 'lock-held', exit: 0, written: false, owner: outcome.owner };
  return outcome.value;
}

module.exports = {
  WAIT_LIMIT_MS, RETRY_AFTER_MS, POLL_MS, CONTAINER, IMAGE_DIR, routedTag, defaultGitBytes, originContentHash, parseRuns, runsInside,
  readWorld, buildImage, runSetup, dockerAnswers, waitForRunsToEnd, removeOtherImages, abortableSleep,
};
