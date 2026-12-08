'use strict';

// The test container's `on`, `off` and `status` commands (#6646). `on` proves the whole suite inside main's test
// container, then switches routing on; `off` switches it off and removes the container; `status` reads.
// It never requires tools/test-container.js (a require cycle): `resolveCheckout` and `proof` come in through `d`. Scene lines go to `d.stdout`, refusals (`test-container.js: …`) to `d.stderr`.
// Maintainer tooling: nothing under tools/ ships.

const fs = require('fs');
const path = require('path');
const { contentHash } = require('./test-container/image.js');
const {
  runSetup, readWorld, routedTag, originContentHash, dockerAnswers, waitForRunsToEnd, runsInside, CONTAINER, IMAGE_DIR, WAIT_LIMIT_MS,
} = require('./test-container/setup.js');
const { paths, readState, emptyState, withSetupLock, readLockOwner } = require('./test-container-state.js');
const { isPidAlive } = require('../plugin/bin/lib/suite-slot.js');

const LABEL = 'test-container.js';
const INFO_ARGS = ['info', '--format', 'NCPU={{.NCPU}} Mem={{.MemTotal}}'];
const LOCK_WAIT_MS = 10000;
const TERMINAL_REFUSAL = '`on` and `off` change every session\'s runs on this Mac, so only a person at a terminal runs them — nothing changed';
const UNKNOWN_FORMAT = 'state.json has a format this checkout does not know';

// The line for a state.json that exists but cannot be read (EACCES, EISDIR); `code` is the error's code.
const stateUnreadableLine = (code) => `state.json could not be read (${code}) — nothing changed`;

// { state } from `readState`, or { code } when the file exists but cannot be read.
function tryReadState(dir) {
  try {
    return { state: readState(dir) };
  } catch (err) {
    // A file-system error (EACCES, EISDIR); anything else is a bug and propagates.
    if (!err || typeof err.code !== 'string') throw err;
    return { code: err.code };
  }
}

// True when `command` (a `ps -o command=` line) is node running this tool: it has a `node` word, and the first
// `.js` word after it is test-container.js. Words, not arguments: ps does not quote, and a checkout path may hold
// spaces. A command that only mentions the file (an editor, a grep, another node script) is not one.
function isTestContainerCommand(command) {
  const words = command.split(/\s+/);
  const node = words.findIndex((w) => path.basename(w) === 'node');
  if (node === -1) return false;
  const script = words.slice(node + 1).find((w) => w.endsWith('.js'));
  return script !== undefined && path.basename(script) === 'test-container.js';
}

// The lock owner's command read three ways: 'foreign' (a command that is not a test-container process),
// 'unreadable' (no command could be read), or 'test-container'. Without `d.commandOf` nothing is known.
function ownerKind(d, pid) {
  if (typeof d.commandOf !== 'function') return 'test-container';
  const command = String(d.commandOf(pid));
  if (command === '') return 'unreadable';
  return isTestContainerCommand(command) ? 'test-container' : 'foreign';
}

// `42 s`, `2 min 10 s`, whole seconds.
function formatDuration(ms) {
  const total = Math.round(ms / 1000);
  if (total < 60) return `${total} s`;
  return `${Math.floor(total / 60)} min ${total % 60} s`;
}

// `8 CPUs and 25 GB`
function formatVm({ cpus, memBytes }) {
  return `${cpus} CPUs and ${Math.round(memBytes / 1e9)} GB`;
}

// The last `n` non-empty lines of `text`.
function tailLines(text, n = 10) {
  return String(text).split(/\r?\n/).filter((l) => l.trim() !== '').slice(-n);
}

// `YYYY-MM-DD` in the machine's local time zone.
function localDate(ms) {
  const t = new Date(ms);
  const pad = (v) => String(v).padStart(2, '0');
  return `${t.getFullYear()}-${pad(t.getMonth() + 1)}-${pad(t.getDate())}`;
}

// { cpus, memBytes } from `docker info --format 'NCPU=… Mem=…'`, or null when Docker does not answer.
function readVm(docker) {
  const r = docker(INFO_ARGS);
  if (r.errorCode === 'ENOENT' || r.status !== 0) return null;
  const m = /NCPU=(\d+)\s+Mem=(\d+)/.exec(String(r.stdout));
  return m ? { cpus: Number(m[1]), memBytes: Number(m[2]) } : null;
}

async function on(d, signal, stops) {
  const out = (line) => d.stdout.write(`${line}\n`);
  const say = (line) => d.stderr.write(`${LABEL}: ${line}\n`);
  const aborted = () => !!(signal && signal.aborted);

  if (!(d.stdin && d.stdin.isTTY && d.stdout && d.stdout.isTTY)) {
    say(TERMINAL_REFUSAL);
    return 1;
  }
  if (d.platform !== 'darwin') {
    say('the container saves CPU only on macOS — nothing changed');
    return 1;
  }
  const unknownFormat = () => say(`${UNKNOWN_FORMAT} — nothing changed`);
  const firstRead = tryReadState(d.dir);
  if (firstRead.code) {
    say(stateUnreadableLine(firstRead.code));
    return 1;
  }
  const first = firstRead.state;
  if (first && first.unknownVersion) {
    unknownFormat();
    return 1;
  }
  if (first && first.routing && first.routing.on === true) {
    out(`this Mac already runs its test suite in the Linux test container (since ${first.routing.since})`);
    return 0;
  }
  const dockerDown = () => say('Docker is not running — nothing changed');
  if (!readVm(d.docker)) {
    dockerDown();
    return 1;
  }
  const co = d.resolveCheckout(d);
  if (co.error) {
    say(`${co.reason} — nothing changed`);
    return 1;
  }
  const { root, main } = co;
  const noOrigin = () => say('no origin/main to build the test image from — nothing changed');
  const notMain = () => say('this checkout\'s tools/test-container/ is not what origin/main holds — nothing changed');
  const originHash = originContentHash(d.gitBytes, root);
  if (originHash === null) {
    noOrigin();
    return 1;
  }
  if (contentHash(path.join(root, IMAGE_DIR)) !== originHash) {
    notMain();
    return 1;
  }

  const r = await runSetup({ root, main, force: true }, {
    docker: d.docker, gitBytes: d.gitBytes, buildImage: d.buildImage, dir: d.dir, pid: d.pid, now: d.now,
    sleep: d.sleep, isAlive: d.isAlive, signal,
  });
  // A held lock: a live owner that is no test-container process (a crashed step's reused pid) says so.
  const heldLine = (owner) => {
    const pid = owner && owner.pid;
    if (pid && ownerKind(d, pid) === 'foreign') {
      return `the set-up lock names process ${pid}, which is not a test-container process — remove ${paths(d.dir).lock} and run on again`;
    }
    return `the set-up lock is held by process ${pid} — nothing changed`;
  };
  switch (r.result) {
    case 'lock-held':
      say(heldLine(r.owner));
      return 1;
    case 'state-unreadable':
      say(stateUnreadableLine(r.code));
      return 1;
    case 'docker-down':
      dockerDown();
      return 1;
    case 'build-failed': {
      let log = '';
      try { log = fs.readFileSync(paths(d.dir).log, 'utf8'); } catch (_) { log = ''; }
      for (const line of tailLines(log, 10)) d.stderr.write(`${line}\n`);
      say('main\'s test image did not build — nothing changed');
      return 1;
    }
    case 'aborted':
      return 1;
    case 'start-failed':
      say(`the test container did not start (${r.error}) — nothing changed`);
      return 1;
    case 'unknown-version':
      unknownFormat();
      return 1;
    case 'no-origin':
      noOrigin();
      return 1;
    case 'not-main':
      notMain();
      return 1;
    case 'built-and-started':
    case 'nothing-to-do':
      break;
    default:
      // A deliberate guard: a result this switch does not know must never fall through to the proof.
      say(`the set-up step ended with ${r.result} — nothing changed`);
      return 1;
  }

  const short = r.hash.slice(0, 7);
  const tag = routedTag(r.hash);
  out(r.built
    ? `image      built from tools/test-container/ as on origin/main (${short}), ${formatDuration(r.buildMs)}`
    : `image      ${short}, tools/test-container/ as on origin/main, already built`);
  out(r.started
    ? `container  ${CONTAINER} started, ${main} mounted read-only`
    : `container  ${CONTAINER} already running, ${main} mounted read-only`);
  const made = { container: !!r.started, image: !!r.built };
  const madeContainer = readWorld(d.docker, tag).container;
  const madeId = madeContainer ? madeContainer.id : null;

  const vm = readVm(d.docker);
  if (!vm) {
    dockerDown();
    return 1;
  }
  out(`docker     ${formatVm(vm)} for the VM`);
  if (aborted()) return 1;

  const t0 = d.now();
  let proof;
  try {
    proof = await d.proof({ root, env: d.env, d, signal, stops });
  } catch (_) {
    if (aborted()) return 1;
    proof = { code: 1, failed: null };
  }
  // A stop signal that reached the Docker client and `on` together is handled in a later turn: let it run.
  await new Promise((resolve) => setImmediate(resolve));
  if (aborted()) return 1;
  const proofMs = d.now() - t0;

  const taken = await withSetupLock(async (lock) => {
    if (aborted()) return 1;
    if (!dockerAnswers(d.docker)) {
      dockerDown();
      return 1;
    }
    const c = readWorld(d.docker, tag).container;
    if (!c || !c.running || c.id !== madeId || c.image !== tag) {
      say('the test container changed during the proof — nothing changed');
      return 1;
    }
    const currentRead = tryReadState(d.dir);
    if (currentRead.code) {
      say(stateUnreadableLine(currentRead.code));
      return 1;
    }
    const state = currentRead.state;
    if (state && state.unknownVersion) {
      unknownFormat();
      return 1;
    }
    // The Docker client exits 0 when a signal stops it, so a pass needs the suite's own `# fail 0` summary too.
    if (proof.code !== 0 || proof.failed !== 0) {
      if (typeof proof.failed !== 'number') say(`the proof run ended without a summary (exit ${proof.code}) — nothing changed`);
      else if (proof.failed === 0) say(`the proof run ended with exit ${proof.code} although its summary shows no failed test — nothing changed`);
      else say(`${proof.failed} tests failed in the container on this Mac — nothing changed`);
      // What the state says is gone is written only for a removal that succeeded.
      const removedContainer = made.container && d.docker(['rm', '-f', CONTAINER]).status === 0;
      const removedImage = made.image && d.docker(['rmi', tag]).status === 0;
      if (state && (removedContainer || removedImage)) {
        lock.write({
          ...state,
          ...(removedImage ? { image: null } : {}),
          ...(removedContainer ? { mount: null } : {}),
        });
      }
      return 1;
    }
    out(`proof      the whole suite passed in the container, read through the mount, ${formatDuration(proofMs)}`);
    const base = state || emptyState();
    lock.write({
      ...base,
      routing: base.routing && base.routing.on ? base.routing : { on: true, since: localDate(d.now()) },
      docker: { cpus: vm.cpus, memBytes: vm.memBytes },
    });
    out('this Mac now runs its test suite in the Linux test container');
    return 0;
  }, { dir: d.dir, pid: d.pid, now: d.now, isAlive: d.isAlive || isPidAlive, waitMs: LOCK_WAIT_MS, sleep: d.sleep, signal });
  if (!taken.taken) {
    if (taken.aborted) return 1;
    say(heldLine(taken.owner));
    return 1;
  }
  return taken.value;
}

const OFF_WAIT_MS = 60000;

// The test container's `off` command: stop a build under way, wait for the runs inside the container, remove the
// container and every ct-tests image, and write routing off. Routing is written off even when Docker does not
// answer, so a run started afterwards goes to macOS. `off` takes no suite slot, so it ignores the stop wiring.
async function off(d, signal) {
  const out = (line) => d.stdout.write(`${line}\n`);
  const say = (line) => d.stderr.write(`${LABEL}: ${line}\n`);
  const aborted = () => !!(signal && signal.aborted);
  const unknownFormat = () => say(`${UNKNOWN_FORMAT} — nothing changed`);

  if (!(d.stdin && d.stdin.isTTY && d.stdout && d.stdout.isTTY)) {
    say(TERMINAL_REFUSAL);
    return 1;
  }
  const firstRead = tryReadState(d.dir);
  if (firstRead.code) {
    say(stateUnreadableLine(firstRead.code));
    return 1;
  }
  const first = firstRead.state;
  if (first && first.unknownVersion) {
    unknownFormat();
    return 1;
  }

  // `waitCtl` ends the lock wait on the person's abort and on a signal that failed.
  const waitCtl = new AbortController();
  const onAbort = () => waitCtl.abort();
  if (aborted()) waitCtl.abort();
  else if (signal) signal.addEventListener('abort', onAbort, { once: true });
  let foreign = null;
  let unreadable = null;
  let signalFailure = null;
  const onHeld = (owner) => {
    const command = String(d.commandOf(owner.pid));
    if (command === '') {
      unreadable = owner;
      return;
    }
    if (!isTestContainerCommand(command)) {
      foreign = owner;
      return;
    }
    try {
      d.kill(owner.pid, 'SIGTERM');
    } catch (err) {
      if (err && err.code === 'ESRCH') return; // ended between the read and the signal
      signalFailure = { pid: owner.pid, message: err && err.message ? err.message : String(err) };
      waitCtl.abort();
    }
  };

  const pending = withSetupLock(async (lock) => {
    if (aborted()) return 1;
    const currentRead = tryReadState(d.dir);
    if (currentRead.code) {
      say(stateUnreadableLine(currentRead.code));
      return 1;
    }
    const current = currentRead.state;
    if (current && current.unknownVersion) {
      unknownFormat();
      return 1;
    }
    // Routing goes off first, so no new run enters the container during the wait below.
    const state = { ...(current || emptyState()), routing: { on: false, since: null } };
    lock.write(state);

    if (!dockerAnswers(d.docker)) {
      out('this Mac runs every test on macOS again; Docker is not running, so the container and its image were not removed — run off again when it is');
      return 0;
    }

    let announced = false;
    const waited = await waitForRunsToEnd({
      docker: d.docker, now: d.now, sleep: d.sleep, signal,
      onWait: (runs) => {
        announced = true;
        const trees = [...new Set(runs.map((r) => r.worktree))].join(', ');
        d.stdout.write(`waiting for ${runs.length} run${runs.length === 1 ? '' : 's'} inside the container (${trees}) …`);
      },
    });
    if (aborted()) return 1;
    if (announced) d.stdout.write(waited.left.length === 0 ? ' done\n' : ` still inside after ${WAIT_LIMIT_MS / 60000} minutes\n`);

    // Not removed is reported, not fatal: routing is already off, and a second `off` finishes the removal.
    const notRemoved = (what, r) => say(`could not remove ${what} (${String(r.stderr || r.stdout).replace(/\s+/g, ' ').trim() || `status ${r.status}`}) — routing is off; run off again to remove it`);
    const listed = d.docker(['images', '--format', '{{.Repository}}:{{.Tag}}', CONTAINER]);
    if (d.docker(['inspect', '--type', 'container', CONTAINER, '--format', '{{.Id}}']).status === 0) {
      const removed = d.docker(['rm', '-f', CONTAINER]);
      if (removed.status !== 0) {
        notRemoved('the test container', removed);
        return 0;
      }
    }
    // The container is gone; what the state says about it goes with it.
    // The image stays recorded only when the one named there could not be removed (or the listing failed).
    let next = { ...state, mount: null, docker: null, image: listed.status === 0 ? null : state.image };
    const stateTag = state.image ? routedTag(state.image.hash) : null;
    let failure = listed.status === 0 ? null : { what: 'the test images', result: listed };
    for (const raw of listed.status === 0 ? String(listed.stdout).split('\n') : []) {
      const tag = raw.trim();
      if (!tag.startsWith(`${CONTAINER}:`) || tag.includes('<none>')) continue;
      const removed = d.docker(['rmi', tag]);
      if (removed.status === 0) continue;
      if (!failure) failure = { what: `the test image ${tag}`, result: removed };
      if (tag === stateTag) next = { ...next, image: state.image };
    }
    lock.write(next);
    if (failure) {
      notRemoved(failure.what, failure.result);
      return 0;
    }
    out('this Mac runs every test on macOS again; the container and its image are removed');
    return 0;
  }, {
    dir: d.dir, pid: d.pid, now: d.now, isAlive: d.isAlive || isPidAlive, waitMs: OFF_WAIT_MS, sleep: d.sleep, onHeld, signal: waitCtl.signal,
  });
  let taken;
  try {
    taken = await pending;
  } finally {
    if (signal) signal.removeEventListener('abort', onAbort);
  }
  if (taken.taken) return taken.value;
  if (aborted()) return 1;
  const owner = taken.owner && taken.owner.pid;
  if (signalFailure) {
    say(`could not signal the set-up step (process ${signalFailure.pid}): ${signalFailure.message} — nothing changed`);
  } else if (foreign && foreign.pid === owner) {
    say(`the set-up lock names process ${owner}, which is not a test-container process — remove ${paths(d.dir).lock} and run off again`);
  } else if (unreadable && unreadable.pid === owner) {
    say(`the set-up lock is held by process ${owner}, whose command could not be read — nothing changed; run off again`);
  } else {
    say(`the set-up step (process ${owner}) did not stop — nothing changed`);
  }
  return 1;
}

// `YYYY-MM-DD HH:MM` in the machine's local time zone.
function localDateTime(ms) {
  const t = new Date(ms);
  const pad = (v) => String(v).padStart(2, '0');
  return `${localDate(ms)} ${pad(t.getHours())}:${pad(t.getMinutes())}`;
}

// The hash of tools/test-container/ as origin/main last fetched holds it, or null when the checkout cannot be
// resolved, has no such ref, or git is missing: `status` still answers without it.
function readOriginHash(d) {
  try {
    const co = d.resolveCheckout(d);
    if (co.error) return null;
    return originContentHash(d.gitBytes, co.root);
  } catch (_) {
    return null;
  }
}

const PAD = (label) => label.padEnd(11);

// The test container's `status` command: four lines on standard output (routing, image, docker, set-up) from the
// state file and Docker as they are now. It takes no lock, writes nothing, needs no terminal, and always
// returns 0 — a state that needs someone is said, not failed.
async function status(d) {
  const out = (label, text) => d.stdout.write(`${PAD(label)}${text}\n`);
  let state = null;
  let unreadable = null;
  try {
    state = readState(d.dir);
  } catch (err) {
    unreadable = err && err.code ? err.code : 'error';
  }
  const unknown = unreadable !== null || !!(state && state.unknownVersion);
  const vm = readVm(d.docker);
  const dockerUp = vm !== null || dockerAnswers(d.docker);

  if (unreadable !== null) {
    out('routing', `unknown: state.json could not be read (${unreadable})`);
  } else if (unknown) {
    out('routing', `unknown: ${UNKNOWN_FORMAT} — update this checkout`);
  } else if (state && state.routing && state.routing.on === true) {
    out('routing', `on since ${state.routing.since}`);
  } else {
    out('routing', 'off');
  }

  const originHash = readOriginHash(d);

  if (!unknown) {
    if (!state || !state.image) {
      out('image', 'none');
    } else {
      const hash = state.image.hash;
      const c = dockerUp ? readWorld(d.docker, routedTag(hash)).container : undefined;
      let part = 'container state unknown';
      if (c !== undefined) part = c === null ? 'no container' : (c.running ? 'container running' : 'container not running');
      const short = String(hash).slice(0, 7);
      if (originHash === null) out('image', `${short} — ${part}`);
      else if (originHash === hash) out('image', `${short}, tools/test-container/ as on origin/main — ${part}`);
      else out('image', `${short}, older than origin/main's tools/test-container/ (${originHash.slice(0, 7)}) — ${part}`);
    }
  }

  if (!vm) {
    out('docker', dockerUp ? 'running; its CPUs and memory could not be read' : 'Docker is not running — start Docker Desktop');
  } else {
    const live = formatVm(vm);
    const recorded = !unknown && state && state.docker ? state.docker : null;
    if (!recorded) out('docker', `${live} for the VM`);
    else if (recorded.cpus === vm.cpus && recorded.memBytes === vm.memBytes) out('docker', `${live} for the VM, as when routing was switched on`);
    else out('docker', `${live} for the VM now; ${formatVm(recorded)} when routing was switched on`);
  }

  if (unknown) return 0;

  let owner = null;
  try {
    owner = readLockOwner(d.dir, { isAlive: d.isAlive || isPidAlive });
  } catch (_) {
    owner = null; // a lock that cannot be read counts as no live owner
  }
  if (owner && owner.alive === true) {
    if (owner.pid && ownerKind(d, owner.pid) === 'foreign') {
      out('set-up', `lock held by process ${owner.pid}, which is not a test-container process — remove ${paths(d.dir).lock}`);
      return 0;
    }
    // Waiting: the running container still serves an older image while main's new one is ready and runs are inside it.
    let waiting = null;
    if (dockerUp && originHash !== null) {
      const w = readWorld(d.docker, routedTag(originHash));
      const c = w.container;
      if (c && c.running && c.image !== routedTag(originHash) && w.imageExists) {
        const runs = runsInside(d.docker);
        if (runs && runs.length > 0) waiting = runs;
      }
    }
    if (waiting) {
      const trees = [...new Set(waiting.map((r) => r.worktree))].join(', ');
      out('set-up', `running now, waiting for ${waiting.length} run${waiting.length === 1 ? '' : 's'} inside the container (${trees})`);
    } else {
      out('set-up', `running now (process ${owner.pid})`);
    }
    return 0;
  }
  const setup = state && state.setup;
  if (!setup) {
    out('set-up', 'never run');
    return 0;
  }
  const at = localDateTime(new Date(setup.at).getTime());
  if (setup.result === 'built-and-started') {
    out('set-up', `last run ${at}, built and started`);
  } else if (setup.result === 'nothing-to-do') {
    out('set-up', `last run ${at}, nothing to do`);
  } else if (setup.result === 'build-failed') {
    out('set-up', `last run ${at}, main's test image did not build — fix tools/test-container/ on main, or run on again`);
    const logPath = paths(d.dir).log;
    let log = '';
    try { log = fs.readFileSync(logPath, 'utf8'); } catch (_) { log = ''; }
    for (const line of tailLines(log, 10)) d.stdout.write(`${PAD('')}${line}\n`);
    d.stdout.write(`${PAD('')}full output: ${logPath}\n`);
  } else {
    out('set-up', `last run ${at}, ${setup.result}`);
  }
  return 0;
}

module.exports = { on, off, status, stateUnreadableLine, formatDuration, formatVm, tailLines, localDate, localDateTime };
