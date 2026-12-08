#!/usr/bin/env node
'use strict';

// `test-container.js run` (#6645): runs the repository's tests inside the pinned Linux test image.
//   node tools/test-container.js run <test file>…       the named files
//   node tools/test-container.js run -- <runner flags>  e.g. `-- --full` or `-- --shard=1/4`
// It builds the image from the calling checkout's tools/test-container/ (or uses a loaded
// ct-tests-ci:{hash} image, building nothing), starts one throwaway container with the repository's main
// checkout mounted read-only, runs tools/test-container/entry.js in it, passes the container's output
// through, and removes the image it built. Exit code: the run's; 2 for a usage error or a checkout outside
// the main checkout. Standard output carries the container's output and nothing of this tool's own: every
// message here goes to standard error, so a shard log that tees standard output ends in the runner's summary.
//   node tools/test-container.js setup                  the set-up step (#6646): build and start main's test container;
//                                                       prints a line only for a failed build or a container that did not start
//   node tools/test-container.js on                     prove the whole suite in the container, then route runs there (#6646)
//   node tools/test-container.js off                    stop a build under way, remove the container and image, route runs to macOS (#6646)
//   node tools/test-container.js status                 what routing, the image, Docker and the set-up step are doing now (#6646); changes nothing
// A SIGINT or SIGTERM during `setup`, `on` or `off` aborts it (exit 130/143).
// Maintainer tooling: nothing under tools/ ships.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const { StringDecoder } = require('string_decoder');
const { contentHash, build, defaultDocker, ciTag, mountSpec } = require('./test-container/image.js');
const suiteSlot = require('../plugin/bin/lib/suite-slot.js');
const { runLane } = require('./run-tests.js');
const { stateDir, paths } = require('./test-container-state.js');
const { runSetup, defaultGitBytes, buildImage, abortableSleep, CONTAINER } = require('./test-container/setup.js');
const { on, off, status, stateUnreadableLine } = require('./test-container-lifecycle.js');

const LABEL = 'test-container.js';
const RUN_REPO = 'ct-tests-run';
const STALE_TAG = /^ct-tests-run:[0-9a-f]+-(\d+)$/;
const ENTRY_LINE = /^ct-test-entry: \{.*\}$/;
const PASS_ENV = ['GIT_AUTHOR_NAME', 'GIT_AUTHOR_EMAIL', 'GIT_COMMITTER_NAME', 'GIT_COMMITTER_EMAIL', 'GH_TOKEN', 'CI'];
const USAGE = [
  'usage: node tools/test-container.js run <test file>…',
  '       node tools/test-container.js run -- <runner flags>',
  '       node tools/test-container.js on',
  '       node tools/test-container.js off',
  '       node tools/test-container.js setup',
  '       node tools/test-container.js status',
].join('\n');
const SIGNAL_EXIT = { SIGINT: 130, SIGTERM: 143 };
const COMMANDS = ['on', 'off', 'setup', 'status'];

// { kind: 'files' | 'flags', operands } or { kind: 'command', command } or { error }. `run files…`, `run -- flags…`
// and the four operand-less commands are the only forms.
function parseArgs(argv) {
  if (COMMANDS.includes(argv[0])) {
    return argv.length > 1 ? { error: `${argv[0]} takes no arguments` } : { kind: 'command', command: argv[0] };
  }
  if (argv[0] !== 'run') return { error: argv.length ? `unknown command ${JSON.stringify(argv[0])}` : 'no command' };
  const rest = argv.slice(1);
  if (rest[0] === '--') {
    return rest.length > 1 ? { kind: 'flags', operands: rest.slice(1) } : { error: 'no runner flags after --' };
  }
  if (rest.length === 0) return { error: 'no test files' };
  const odd = rest.find((a) => a === '--' || a.startsWith('-'));
  if (odd) return { error: `${odd} among test files (runner flags go after a leading --, and cannot be mixed with files)` };
  return { kind: 'files', operands: rest };
}

// The `docker run` argv. Elements, never a joined string, so a space in a path survives.
function dockerRunArgs({ main, root, tag, env, operands }) {
  const envArgs = [];
  for (const name of PASS_ENV) if (env[name] !== undefined) envArgs.push('-e', name);
  // The mount is the main checkout, the working directory the calling checkout's root: a linked worktree's
  // `.git` file points into the main checkout's git directory, so the tests' git commands need the main
  // checkout visible at its own path (docs/test-container.md, "The read-only checkout").
  return [
    'run', '--rm', '-i', '--init',
    '--mount', mountSpec(main),
    '-w', root, '-e', 'CT_TEST_IN_CONTAINER=1', ...envArgs,
    tag, 'node', path.join(root, 'tools', 'test-container', 'entry.js'), ...operands,
  ];
}

function defaultGit(args, cwd) {
  // A GIT_DIR, GIT_WORK_TREE or GIT_COMMON_DIR in the environment would redirect the read away from `cwd`,
  // as tools/test-container/setup.js's defaultGitBytes also guards.
  const env = { ...process.env };
  for (const name of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_COMMON_DIR']) delete env[name];
  const r = spawnSync('git', args, { cwd, env, encoding: 'utf8', windowsHide: true });
  if (r.error) throw r.error;
  if (r.status !== 0) throw new Error(String(r.stderr || `git exited ${r.status}`).trim());
  return r.stdout.replace(/\r?\n$/, '');
}

// The command line of process `pid`, or '' when it cannot be read.
function defaultCommandOf(pid) {
  try {
    const r = spawnSync('ps', ['-o', 'command=', '-p', String(pid)], { encoding: 'utf8', windowsHide: true });
    return r.status === 0 ? String(r.stdout).trim() : '';
  } catch (_) {
    return '';
  }
}

const oneLine = (s) => String(s).replace(/\s+/g, ' ').trim();

// Forwards the client's stderr line by line, dropping the entry's one `ct-test-entry: {...}` line.
function lineForwarder(stderr) {
  const decoder = new StringDecoder('utf8');
  let pending = '';
  const emit = (line, end) => { if (!ENTRY_LINE.test(line)) stderr.write(line + end); };
  return {
    push(chunk) {
      pending += decoder.write(chunk);
      let at;
      while ((at = pending.indexOf('\n')) >= 0) {
        emit(pending.slice(0, at), '\n');
        pending = pending.slice(at + 1);
      }
    },
    flush() {
      pending += decoder.end();
      if (pending) emit(pending, '\n');
      pending = '';
    },
  };
}

// Starts the Docker client with a standard-input pipe of its own that is held open, never written to and
// never ended: it closes only when this process dies, which the client forwards to the entry as
// end-of-input. `stop` is run()'s one record of a stop signal: a signal that arrives while the client runs is
// forwarded to it. Resolves to the client's exit code, or 130/143 when a stop signal arrived.
function runClient(d, args, stop, onStdout) {
  return new Promise((resolve) => {
    const forwarder = lineForwarder(d.stderr);
    let settled = false;
    const settle = (code) => {
      if (settled) return;
      settled = true;
      stop.child = null;
      forwarder.flush();
      resolve(stop.signal ? SIGNAL_EXIT[stop.signal] : code);
    };
    const child = d.spawnRun('docker', args, { stdio: ['pipe', onStdout ? 'pipe' : 'inherit', 'pipe'], env: d.env, windowsHide: true });
    stop.child = child;
    if (child.stdin) child.stdin.on('error', () => {});
    if (onStdout) child.stdout.on('data', onStdout);
    child.stderr.on('data', (chunk) => forwarder.push(chunk));
    child.on('error', (err) => {
      d.stderr.write(`${LABEL}: could not start docker: ${oneLine(err.message)}\n`);
      settle(1);
    });
    child.on('close', (code) => settle(code === null || code === undefined ? 1 : code));
  });
}

// { main, root } for the calling checkout, or { error, reason }: `error` is the line `run` and `setup` print
// (the caller exits 2), `reason` the bare cause, which `on` words its own way.
function resolveCheckout(d) {
  let main;
  let root;
  const refuse = (reason) => ({ error: `${LABEL}: ${reason} — nothing run`, reason });
  try {
    const commonDir = d.git(['rev-parse', '--path-format=absolute', '--git-common-dir'], d.cwd);
    const top = d.git(['rev-parse', '--show-toplevel'], d.cwd);
    main = fs.realpathSync(path.dirname(commonDir));
    root = fs.realpathSync(top);
  } catch (err) {
    return refuse(`cannot resolve this git checkout (${oneLine(err.message)})`);
  }
  const rel = path.relative(main, root);
  if (rel !== '' && (rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel))) {
    return refuse('this checkout is outside the repository\'s main checkout');
  }
  return { main, root };
}

// Runs `fn(signal, stops)` with SIGINT and SIGTERM handlers on `d.proc` that record the signal and abort `signal`.
// `stops.suspend()` takes the handlers off (the signals' default action applies, e.g. while a synchronous wait
// for a suite slot would otherwise queue them) and `stops.resume()` puts them back; both are idempotent.
// Resolves the signal's exit code (130/143) when one arrived, else `fn`'s code. The handlers come off on every path.
async function withStopSignals(d, fn) {
  const controller = new AbortController();
  let received = null;
  const handlers = Object.keys(SIGNAL_EXIT).map((sig) => [sig, () => {
    if (!received) received = sig;
    controller.abort();
  }]);
  let installed = false;
  const stops = {
    suspend() {
      if (!installed) return;
      installed = false;
      for (const [sig, handler] of handlers) d.proc.off(sig, handler);
    },
    resume() {
      if (installed) return;
      installed = true;
      for (const [sig, handler] of handlers) d.proc.on(sig, handler);
    },
  };
  stops.resume();
  try {
    const code = await fn(controller.signal, stops);
    return received ? SIGNAL_EXIT[received] : code;
  } finally {
    stops.suspend();
  }
}

// Takes a suite slot in the lane a host run of the same operands would take (`laneFlags`: runner flags name a
// full run, else `fileCount` files decide). Returns { lockPath, waitLog } for `d.slot.releaseSlot`.
function takeSlot(d, { laneFlags, fileCount, root, say }) {
  const laneName = runLane({ roots: laneFlags ? [] : null, fileCount });
  const slotBase = suiteSlot.defaultSlotBase(d.env, os.tmpdir());
  d.slot.ensureOwnDir(slotBase, suiteSlot.SLOT_DIR_VAR);
  const lane = suiteSlot.slotLane(slotBase, laneName);
  const waitLog = { dir: path.join(slotBase, 'waits'), lane: laneName, files: fileCount, pattern: false, tool: LABEL };
  const lockPath = d.slot.acquireSlot({
    dir: lane.dir,
    slotsVar: lane.slotsVar,
    label: LABEL,
    waitLog,
    slots: suiteSlot.resolveSlots(d.env, (m) => say(m), lane.slotsVar, LABEL, lane.defaultSlots),
    pid: d.pid,
    cwd: root,
    isAlive: d.isAlive,
    now: d.now,
    sleep: (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms),
    log: (m) => say(m),
  });
  return { lockPath, waitLog };
}

// The proof run `on` makes: the whole suite through the entry process inside the running container, with
// standard output written through to `d.stdout` and its last 8 KB kept for the `# fail N` summary. Aborting
// `signal` kills the Docker client. Resolves { code, failed }, `failed` a number or null.
async function proofRun({ root, env, d, signal, stops }) {
  if (signal && signal.aborted) return { code: 1, failed: null };
  const say = (line) => d.stderr.write(`${line}\n`);
  const stop = { signal: null, child: null };
  const onAbort = () => { if (stop.child) stop.child.kill('SIGTERM'); };
  let slotted = null;
  let tail = Buffer.alloc(0);
  try {
    if (d.platform === 'darwin' && env.CT_TEST_SUITE_SLOT_HELD !== '1') {
      // The slot wait is synchronous: a stop signal's handler could not run during it, so the handlers come off
      // for the wait and the signal's default action applies, as for `run`, which installs its own only after.
      if (stops) stops.suspend();
      try {
        slotted = takeSlot(d, { laneFlags: true, fileCount: 0, root, say });
      } finally {
        if (stops) stops.resume();
      }
      if (signal && signal.aborted) return { code: 1, failed: null };
    }
    const envArgs = [];
    for (const name of PASS_ENV) if (env[name] !== undefined) envArgs.push('-e', name);
    const args = [
      'exec', '-i', '-w', root, '-e', 'CT_TEST_IN_CONTAINER=1', ...envArgs,
      CONTAINER, 'node', path.join(root, 'tools', 'test-container', 'entry.js'), '--full',
    ];
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
    const code = await runClient(d, args, stop, (chunk) => {
      d.stdout.write(chunk);
      tail = Buffer.concat([tail, Buffer.from(chunk)]);
      if (tail.length > 8192) tail = tail.subarray(tail.length - 8192);
    });
    const counts = [...tail.toString('utf8').matchAll(/^# fail (\d+)$/gm)];
    return { code, failed: counts.length ? Number(counts[counts.length - 1][1]) : null };
  } finally {
    if (signal) signal.removeEventListener('abort', onAbort);
    if (slotted) d.slot.releaseSlot(slotted.lockPath, d.pid, { waitLog: slotted.waitLog });
  }
}

// `setup`, `on`, `off` and `status` are implemented here. `status` takes no stop signals: it reads and returns.
async function runCommand(command, d) {
  const say = (line) => d.stderr.write(`${line}\n`);
  if (command === 'status') return status({ ...d, resolveCheckout });
  if (command === 'on') {
    return withStopSignals(d, (signal, stops) => on({ ...d, resolveCheckout, proof: d.proof || proofRun }, signal, stops));
  }
  if (command === 'off') {
    return withStopSignals(d, (signal) => off(d, signal));
  }
  const co = resolveCheckout(d);
  if (co.error) {
    say(co.error);
    return 2;
  }
  return withStopSignals(d, async (signal) => {
    const r = await runSetup({ root: co.root, main: co.main }, {
      docker: d.docker, gitBytes: d.gitBytes, buildImage: d.buildImage, dir: d.dir, pid: d.pid, now: d.now,
      sleep: d.sleep, isAlive: d.isAlive, signal,
    });
    if (r.result === 'state-unreadable') say(`${LABEL}: ${stateUnreadableLine(r.code)}`);
    if (r.result === 'build-failed') say(`${LABEL}: main's test image did not build — see ${paths(d.dir).log}`);
    if (r.result === 'start-failed') say(`${LABEL}: the test container did not start (${oneLine(r.error)})`);
    return r.exit;
  });
}

async function run(argv, deps = {}) {
  const d = {
    docker: defaultDocker, git: defaultGit, cwd: process.cwd(), env: process.env, platform: process.platform,
    pid: process.pid, now: Date.now, isAlive: suiteSlot.isPidAlive, stderr: process.stderr, spawnRun: spawn,
    slot: suiteSlot, proc: process, gitBytes: defaultGitBytes, buildImage, stdout: process.stdout, stdin: process.stdin,
    sleep: abortableSleep,
    kill: (pid, sig) => process.kill(pid, sig), commandOf: defaultCommandOf, ...deps,
  };
  if (!d.dir) d.dir = stateDir(d.env);
  const say = (line) => d.stderr.write(`${line}\n`);

  const parsed = parseArgs(argv);
  if (parsed.error) {
    say(`${LABEL}: ${parsed.error}`);
    say(USAGE);
    return 2;
  }

  if (parsed.kind === 'command') return runCommand(parsed.command, d);

  const checkout = resolveCheckout(d);
  if (checkout.error) {
    say(checkout.error);
    return 2;
  }
  const { main, root } = checkout;

  // Images an earlier run left (it was killed before its own cleanup): tagged with a pid no longer alive.
  // This is the first Docker call, so it is also where a missing Docker (ENOENT) or an unreachable daemon
  // (the listing exits non-zero) shows, before a slot is taken: a machine whose Docker cannot work must not
  // wait in the slot queue (on a Mac, minutes) just to fail at the build. Both stop here with one line.
  // Nothing is held yet, so a stop signal here keeps its default action.
  const listing = d.docker(['images', '--format', '{{.Repository}}:{{.Tag}}', RUN_REPO]);
  if (listing.errorCode === 'ENOENT') {
    say(`${LABEL}: docker is not installed or not on PATH — nothing run`);
    return 1;
  }
  if (listing.status !== 0) {
    say(`${LABEL}: docker cannot list images (${oneLine(listing.stderr)}) — nothing run`);
    return 1;
  }
  for (const line of listing.stdout.split(/\r?\n/)) {
    const m = STALE_TAG.exec(line.trim());
    if (!m || d.isAlive(Number(m[1]))) continue;
    const rm = d.docker(['rmi', line.trim()]);
    if (rm.status !== 0) say(`${LABEL}: could not remove stale image ${line.trim()} (${oneLine(rm.stderr)})`);
  }

  let lockPath = null;
  let waitLog = null;
  let tag = null;
  let hash = null;
  let built = false;
  let buildCut = false;
  const stop = { signal: null, child: null };
  let handlers = null;
  try {
    if (d.platform === 'darwin' && d.env.CT_TEST_SUITE_SLOT_HELD !== '1') {
      // The lane a host run of the same operands would take: file operands name a subset, flags a full run.
      const fileCount = parsed.kind === 'files' ? parsed.operands.length : 0;
      ({ lockPath, waitLog } = takeSlot(d, { laneFlags: parsed.kind === 'flags', fileCount, root, say }));
    }

    // From here a stop signal is recorded (and forwarded to the container client once it runs) instead of
    // killing this process mid-cleanup. Node cannot run a handler during the synchronous build, so the flag
    // is read after a turn of the event loop. While waiting for a slot nothing is held yet, so the default
    // action is right there.
    handlers = Object.keys(SIGNAL_EXIT).map((sig) => [sig, () => {
      stop.signal = sig;
      if (stop.child) stop.child.kill(sig);
    }]);
    for (const [sig, fn] of handlers) d.proc.on(sig, fn);

    const imageDir = path.join(root, 'tools', 'test-container');
    hash = contentHash(imageDir);
    if (d.docker(['image', 'inspect', ciTag(hash)]).status === 0) {
      tag = ciTag(hash);
      say(`image      ${hash} loaded, not built`);
    } else {
      tag = `${RUN_REPO}:${hash}-${d.pid}`;
      const t0 = d.now();
      try {
        build(imageDir, tag, { docker: d.docker });
      } catch (err) {
        say(`${LABEL}: ${err.message.trimEnd()}`);
        // The build call is synchronous, so a signal that arrived during it has not run its handler yet:
        // yield one loop turn before reading the flag. A build cut off by the signal may still have tagged
        // the image, so the finally tries to remove it; a removal that fails because the image does not
        // exist is the expected outcome there and prints nothing.
        await new Promise((resolve) => setImmediate(resolve));
        if (stop.signal) {
          built = true;
          buildCut = true;
          return SIGNAL_EXIT[stop.signal];
        }
        tag = null;
        return 1;
      }
      built = true;
      say(`image      built from this worktree's tools/test-container/ (${hash}), ${((d.now() - t0) / 1000).toFixed(1)}s`);
    }

    await new Promise((resolve) => setImmediate(resolve));
    if (stop.signal) return SIGNAL_EXIT[stop.signal];
    return await runClient(d, dockerRunArgs({ main, root, tag, env: d.env, operands: parsed.operands }), stop);
  } finally {
    if (built) {
      const rm = d.docker(['rmi', tag]);
      // Silent only for a failed removal of a cut-off build's image that Docker says does not exist (buildCut is
      // set only after a stop signal): every other failed removal is printed.
      const neverBuilt = rm.status !== 0 && buildCut && /No such image/i.test(rm.stderr || '');
      if (!neverBuilt) say(rm.status === 0 ? `image      ${hash} removed` : `image      ${hash} could not be removed: ${oneLine(rm.stderr)}`);
    }
    if (lockPath) d.slot.releaseSlot(lockPath, d.pid, { waitLog });
    if (handlers) for (const [sig, fn] of handlers) d.proc.off(sig, fn);
  }
}

module.exports = { run, parseArgs, dockerRunArgs, resolveCheckout, withStopSignals, proofRun };

if (require.main === module) {
  run(process.argv.slice(2)).then((code) => { process.exitCode = code; }, (err) => {
    process.stderr.write(`${LABEL}: ${err && err.message ? err.message : err}\n`);
    process.exitCode = 1;
  });
}
