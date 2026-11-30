'use strict';
// The engine's worker launcher (#6383): the only module under lib/engine/ that starts a process. It starts one bare
// headless `claude -p` in the sandbox sandbox.js describes, keeps its token tally on disk and stops it at its limits.
//
// A launch resolves to { outcome, reason, detail, block, tallyFile, outputFile }.
//   ended        (reason null)                         a success result and exit 0
//   died         (launch-error | exit)                 not started, or the engine could not go on recording it | any other end
//   ceiling      (turns | context)                     stopped after a main-thread turn that would have gone on
//   interrupted  (silence | engine-restart | pause)    stopped by the silence limit or by the caller's signal
// `ended` says nothing about the work. The first cause wins: a later one changes nothing, the child's own exit
// included. A refused launch throws, with no file written. Once the spawn was tried the promise resolves and the tally
// is closed exactly once; when the closing line itself cannot be written, `detail` says so and the next engine closes
// the tally. `detail` may carry text the child printed: untrusted.
//
// Stopping. SIGTERM to the child; after KILL_GRACE_MS, or as soon as the child has exited, SIGKILL to the child and
// its descendants. They are listed before the first signal, because a dead parent's children cannot be found any
// more, and signalled only while their start time still matches, so a reused pid is never hit. A child that has not
// exited REAP_DEADLINE_MS after the SIGKILL is named in `detail` and left. The child is never detached and no signal
// goes to a process group: it shares the engine's, which the machine agent stops as one. A process that a worker left
// behind when it ended by itself is not found.
//
// Programs. The CLI itself runs outside the sandbox and starts programs by name with the working copy as its
// directory. So the working copy, which an earlier worker wrote, may not supply one: the child's PATH, `bin` and the
// toolchain's read roots all leave it out (`programsFor`). This module itself starts only `bin`, /bin/ps and
// SANDBOX_EXEC, by absolute path; `bin` and /bin/ps with an environment picked here (workerEnv, none), SANDBOX_EXEC with
// testEnv's. Not covered: a link in a PATH directory, or `bin` itself, that goes through the working copy and out of it
// again; a caller's read path outside the working copy that is a link leading through the working copy and out again; an
// `outDir`, PATH entry or `bin` under the CLI's own scratch root in /tmp (the CLI's sandbox makes that root writable to a
// worker).
//
// A test command (`runTestCommand`) runs `sandbox-exec` with seatbeltProfile over `/bin/sh -c`, stdin empty and closed,
// in the working copy, with a private temporary directory (mode 0700, made under `outDir` by a fresh random name) as its
// TMPDIR. It resolves to { outcome: passed|failed|interrupted, reason, code, signal, output, cut, detail }. `passed` is
// exit 0; any other exit, or a signal of its own, is `failed`, as is a start that failed (reason launch-error); an abort
// or silence is `interrupted` (reasons pause, engine-restart, silence); `reason` is null otherwise. A failure of
// `sandbox-exec` itself (exit 71, a profile it cannot parse) is not told apart: it reads as `failed` with reason null.
// `output` is stdout and stderr in arrival order, the last `commandOutput` UTF-16 code units of it, all of it the
// command's: when it was longer, `cut` is true and its first line says how much is kept. What the engine has to say (the
// launch error, a signal that could not be sent, a pipe that did not close, a temporary directory that was not removed)
// is `detail`, null when there is nothing; it may carry text the child caused: untrusted.
//
// The temporary directory is taken away before it is removed. A command that exits by itself can leave a descendant
// that still writes there, and removing by path while it swaps a subdirectory for a link would delete what the link
// leads to, with the engine's authority (measured: 2881 of 3000 outside files lost on Node 20.12, 2998 on 22.23). So the
// engine renames it to a fresh sibling under `outDir`, which the profile does not make writable (refused if it were),
// and removes that: Seatbelt matches the new path, so a survivor can no longer write there. When the rename fails
// nothing is removed recursively, and `detail` says so. Open file descriptors a survivor already holds keep working.
//
// Residual, an obligation on the part that commits: a descendant that outlives a command that ended by itself is not
// killed, and keeps write access to the working copy after the verdict. The part that commits must commit the tree
// that was tested, not read the working copy again, and treat the working copy as still writable.

const cp = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { isAncestorOrSelf, resolveTarget, lstatType, canonicalRealpath } = require('../path-guard');
const { createTally } = require('./tally');
const {
  PROBED_PLATFORMS, SANDBOX_EXEC, workerSettings, workerArgs, workerEnv, testEnv, seatbeltProfile, assertNotHome, assertPath,
  assertCommand, toolchainRoots,
} = require('./sandbox');

const KILL_GRACE_MS = 5000;
const REAP_DEADLINE_MS = 5000;
const MAX_TIMER_MS = 2 ** 31 - 1;
const LIST_TIMEOUT_MS = 2000;
const PS = '/bin/ps';
const STDERR_KEPT = 2000;
const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

const describe = (err) => String((err && (err.message || err.code)) || err).split('\n')[0];

// ---- default seams ----

// Every process as { pid, ppid, started }. The start time is compared as text, so the locale and zone are pinned.
function listProcesses() {
  const out = cp.execFileSync(PS, ['-axo', 'pid=,ppid=,lstart='], {
    encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: LIST_TIMEOUT_MS, maxBuffer: 2 ** 24,
    windowsHide: true, env: { LC_ALL: 'C', TZ: 'UTC' },
  });
  return out.split('\n').flatMap((line) => {
    const m = /^(\d+)\s+(\d+)\s+(\S.*)$/.exec(line.trim());
    return m ? [{ pid: Number(m[1]), ppid: Number(m[2]), started: m[3] }] : [];
  });
}

function isExecutable(file) {
  try {
    if (!fs.statSync(file).isFile()) return false;
    fs.accessSync(file, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

// At most the first 256 bytes, cut at the first line break.
function firstLine(file) {
  const fd = fs.openSync(file, 'r');
  try {
    const buf = Buffer.alloc(256);
    return buf.toString('utf8', 0, fs.readSync(fd, buf, 0, 256, 0)).split('\n')[0];
  } finally {
    fs.closeSync(fd);
  }
}

// toolchainRoots' file-system seams. X_OK is POSIX, as every probed platform is.
function realToolchain(lookup) {
  return {
    lookup,
    realpath: canonicalRealpath,
    firstLine,
    isExecutable,
  };
}

const withDefaults = (deps) => ({
  spawn: cp.spawn,
  timers: { setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: (timer) => clearTimeout(timer) },
  kill: (pid, signal) => process.kill(pid, signal),
  listProcesses,
  sandboxExecPresent: () => isExecutable(SANDBOX_EXEC),
  ...deps,
});

// ---- refusals ----

// The account's own home and HOME, by their real forms. A relative or empty HOME would mean the working copy to the child.
function homesOf(env) {
  let own;
  try { own = os.userInfo().homedir; } catch { /* HOME alone guards; with neither, assertNotHome refuses */ }
  if (env.HOME !== undefined && !path.isAbsolute(String(env.HOME))) throw new TypeError('HOME must be an absolute path');
  return [...new Set([own, env.HOME].filter(Boolean).map((h) => canonicalTarget(h, 'a home')))];
}

// The real form of a path that may not exist yet. Throws when a part of it exists and cannot be resolved.
function canonicalTarget(p, name) {
  const target = resolveTarget(p);
  if (target.state !== 'resolved') throw new Error(`${name} cannot be resolved (${target.state}): ${p}`);
  return target.path;
}

// The real form of `p`, which must lie outside the working copy (given by each of its spellings) by its name and by its
// real form. assertPath refuses the spellings under which no comparison holds.
function outsideTarget(p, name, copies) {
  assertPath(p, name);
  const real = canonicalTarget(p, name);
  assertPath(real, `the real form of ${name}`);
  if ([p, real].some((form) => copies.some((copy) => isAncestorOrSelf(copy, form)))) {
    throw new Error(`${name} must lie outside the working copy`);
  }
  return real;
}

// The sandbox protects `.git` by its path. A `.git` that leads to a directory inside the working copy would leave the
// real git directory writable under its other name.
function assertGitDirectory(workingCopy) {
  const git = path.join(workingCopy, '.git');
  const { type } = lstatType(git);
  if (type === 'missing' || type === 'directory') return;
  if (type !== 'file') throw new Error(`the working copy's .git must be a directory or a gitfile, got ${type}`);
  const bytes = fs.readFileSync(git);
  const text = bytes.toString('utf8');
  if (!text.startsWith('gitdir: ') || !Buffer.from(text).equals(bytes)) throw new Error("the working copy's .git file names no gitdir");
  let end = text.length;
  while (text[end - 1] === '\n' || text[end - 1] === '\r') end--;
  const named = text.slice('gitdir: '.length, end);
  // The kernel follows a link before the `..` after it, and path.resolve does not. Only leading `..` parts read the same
  // either way, the working copy being a real path.
  const parts = named.split('/').filter((p) => p !== '' && p !== '.');
  const climb = named.startsWith('/') ? 0 : parts.findIndex((p) => p !== '..');
  if (parts.slice(climb).includes('..')) throw new Error("the working copy's gitdir must hold no .. after its first name");
  outsideTarget(path.resolve(workingCopy, named), "the working copy's gitdir", [workingCopy]);
}

// macOS ends TMPDIR in a slash.
const withoutTrailingSlash = (p) => (typeof p === 'string' && p.length > 1 && p.endsWith('/') ? p.slice(0, -1) : p);

// Every refusal a launch makes, before anything is written. `settingsDir`, and the directories the worker's environment
// names, are checked when the options have that key. Returns the real form of each path, which is the one to use, and
// the homes they were checked against.
function checkLaunch(opts, deps) {
  const { workingCopy, readPaths = [], signal, platform = process.platform, env = process.env } = opts;
  const probed = PROBED_PLATFORMS.includes(platform);
  if (!probed || !withDefaults(deps).sandboxExecPresent()) {
    const why = probed ? `${SANDBOX_EXEC} is missing` : `${platform} was not probed`;
    throw Object.assign(new Error(`the sandbox is not available: ${why}`), { code: 'SANDBOX_UNAVAILABLE' });
  }
  if (signal && signal.aborted) throw new Error('the launch was stopped before it started');
  if (!Array.isArray(readPaths)) throw new TypeError('readPaths must be an array');
  const opened = [workingCopy, ...readPaths];
  for (const p of opened) assertPath(p, 'a path the sandbox opens');
  const homes = homesOf(env);
  assertNotHome(opened, { homes, realpath: canonicalRealpath });
  const real = opened.map((p) => canonicalRealpath(p));
  for (const p of real) assertPath(p, 'the real form of a path the sandbox opens');
  const [realCopy, ...realReads] = real;
  if (lstatType(realCopy).type !== 'directory') throw new TypeError('workingCopy must be a directory');
  const copies = [workingCopy, realCopy];
  // A link in the working copy is the worker's to point.
  const inside = (p) => copies.some((copy) => isAncestorOrSelf(copy, p));
  readPaths.forEach((p, i) => {
    if (inside(p) && !inside(realReads[i])) throw new Error(`the read path ${JSON.stringify(p)} leads out of the working copy`);
  });
  const outDir = outsideTarget(opts.outDir, 'outDir', copies);
  let settingsDir = null;
  if ('settingsDir' in opts) {
    settingsDir = outsideTarget(opts.settingsDir, 'settingsDir', copies);
    for (const name of ['CLAUDE_CONFIG_DIR', 'TMPDIR']) {
      if (env[name] !== undefined) outsideTarget(withoutTrailingSlash(env[name]), name, copies);
    }
  }
  assertGitDirectory(realCopy);
  return { workingCopy: realCopy, readPaths: realReads, outDir, settingsDir, homes };
}

// What may start programs for a launch, with the working copy left out. `real(p)` is the path's real form, or null when
// the path, by its name or its real form, lies in the working copy, or cannot be compared (a second spelling of the
// data volume, a part that will not resolve). A directory that does not exist yet goes by its nearest existing parent.
// `dirs` is PATH's entries by their real form, so a link on the way to one cannot be pointed elsewhere later; a real
// form that holds a ':' would read as two entries and is left out.
function programsFor({ workingCopy, env = process.env }, checked) {
  const real = (p) => {
    const target = resolveTarget(p);
    if (target.state !== 'resolved') return null;
    const forms = [path.resolve(p), target.path];
    try {
      for (const form of forms) assertPath(form, 'a program path');
    } catch {
      return null;
    }
    const inside = forms.some((form) => [workingCopy, checked.workingCopy].some((copy) => isAncestorOrSelf(copy, form)));
    return inside ? null : target.path;
  };
  const entries = typeof env.PATH === 'string' ? env.PATH.split(':') : [];
  const dirs = [...new Set(entries.filter((d) => path.isAbsolute(d)).map(real).filter((d) => d !== null && !d.includes(':')))];
  if (dirs.length === 0) throw new Error('PATH names no directory outside the working copy');
  return { real, dirs, lookup: (name) => dirs.map((d) => path.join(d, name)).find(isExecutable) ?? null };
}

// The program to spawn, as an absolute path outside the working copy.
function resolveBin(bin, programs) {
  if (typeof bin !== 'string' || bin === '') throw new TypeError('bin must be a non-empty string');
  if (path.isAbsolute(bin) ? path.resolve(bin) !== bin : bin.includes('/')) {
    throw new TypeError(`bin must be a bare name or an absolute, normalized path, got ${JSON.stringify(bin)}`);
  }
  const file = path.isAbsolute(bin) ? bin : programs.lookup(bin);
  if (file === null) throw new Error(`bin ${JSON.stringify(bin)} is not on the PATH outside the working copy`);
  if (programs.real(file) === null) throw new Error(`bin ${JSON.stringify(bin)} must lie outside the working copy`);
  return file;
}

// The read roots of a command's toolchain. A program in the working copy adds none: its first line is the worker's to
// write and would name any directory as an interpreter's, and a working copy called `bin` would open its parent.
function toolchainReads(command, { checked, programs, toolchain }) {
  const seams = toolchain || realToolchain(programs.lookup);
  const realpath = (p) => (programs.real(p) === null ? null : seams.realpath(p));
  return toolchainRoots(command, { homes: checked.homes, ...seams, realpath });
}

function assertCount(value, name, max = Number.MAX_SAFE_INTEGER) {
  if (!Number.isInteger(value) || value < 1 || value > max) {
    throw new RangeError(`${name} must be a positive integer of at most ${max}, got ${String(value)}`);
  }
}

function assertWorkerOptions({ step, worker, input, model, name }) {
  if (!step || !Array.isArray(step.tools)) throw new TypeError('step.tools must be an array');
  assertCount(step.turns, 'step.turns');
  assertCount(step.context, 'step.context');
  assertCount(worker && worker.silence, 'worker.silence', Math.floor(MAX_TIMER_MS / 1000));
  assertCount(worker.commandOutput, 'worker.commandOutput');
  if (typeof input !== 'string') throw new TypeError('input must be a string');
  if (typeof model !== 'string' || model === '') throw new TypeError('model must be a non-empty string');
  if (typeof name !== 'string' || !NAME.test(name)) throw new TypeError(`name must match ${NAME}`);
}

// ---- stopping a process and its descendants ----

// Returns what is worth saying: nothing when the signal was sent or the process was gone already.
function signalPid(pid, signal, deps) {
  if (!Number.isInteger(pid) || pid <= 1) return null;
  try {
    deps.kill(pid, signal);
    return null;
  } catch (err) {
    return err && err.code === 'ESRCH' ? null : `process ${pid} could not be sent ${signal}: ${describe(err)}`;
  }
}

function descendantsOf(roots, processes) {
  const children = new Map();
  for (const p of processes) {
    if (!children.has(p.ppid)) children.set(p.ppid, []);
    children.get(p.ppid).push(p);
  }
  const seen = new Set(roots);
  const found = [];
  const queue = [...roots];
  while (queue.length > 0) {
    for (const p of children.get(queue.shift()) ?? []) {
      if (seen.has(p.pid)) continue;
      seen.add(p.pid);
      found.push(p);
      queue.push(p.pid);
    }
  }
  return found;
}

// Lists the descendants of `pid`, then signals `pid` alone. The returned `finish({ rootAlive })` sends SIGKILL to `pid`
// (unless it has exited) and to every descendant whose start time still matches, with any they started since. `listed`
// is false once a listing failed: a descendant may then have been missed. `notes` says each signal that failed.
function killTree(pid, signal, deps) {
  const own = withDefaults(deps);
  const tree = { listed: true, notes: [], finish };
  const send = (target, what) => {
    const note = signalPid(target, what, own);
    if (note !== null && !tree.notes.includes(note)) tree.notes.push(note);
  };
  const list = () => {
    try {
      return own.listProcesses();
    } catch {
      tree.listed = false;
      return [];
    }
  };
  const known = descendantsOf([pid], list());
  send(pid, signal);

  function finish({ rootAlive }) {
    const reused = (p) => known.some((k) => k.pid === p.pid && k.started !== p.started);
    const now = rootAlive || known.length > 0 ? list().filter((p) => !reused(p)) : [];
    const still = known.filter((k) => now.some((p) => p.pid === k.pid)).map((k) => k.pid);
    const since = descendantsOf([...(rootAlive ? [pid] : []), ...still], now).map((p) => p.pid);
    for (const target of [...(rootAlive ? [pid] : []), ...still, ...since]) send(target, 'SIGKILL');
  }
  return tree;
}

// ---- running one child ----

const launchError = (detail) => ({ outcome: 'died', reason: 'launch-error', detail });

// Starts one child and waits for its end. Resolves, never rejects, to { cause, code, exitSignal, notes }: `cause` is
// the first thing that stopped it, null when it ended by itself. `onStdout` and `onStderr` get (chunk, stop); a throw
// from either stops the child. A `silenceMs` of null means no silence limit. Once this resolves every timer and the
// abort listener are gone and no further chunk is delivered.
function supervise({ file, args, options, input, silenceMs, signal, onStdout, onStderr }, deps) {
  return new Promise((resolve) => {
    let child = null;
    let cause = null;
    let exit = null;
    let tree = null;
    let settled = false;
    let silenceTimer = null;
    let phaseTimer = null;
    const notes = [];

    const clear = (timer) => { if (timer !== null) deps.timers.clearTimeout(timer); };
    const nextPhase = (fn, ms) => {
      clear(phaseTimer);
      phaseTimer = deps.timers.setTimeout(fn, ms);
    };

    function settle() {
      if (settled) return;
      settled = true;
      clear(silenceTimer);
      clear(phaseTimer);
      if (signal) signal.removeEventListener('abort', onAbort);
      if (tree && !tree.listed) notes.push('the processes it started could not all be listed');
      if (tree) notes.push(...tree.notes);
      resolve({ cause, code: exit && exit.code, exitSignal: exit && exit.signal, notes });
    }

    // Settles without the child's `close`: nothing may keep the engine open for a child or a pipe that does not end.
    function abandon(note) {
      notes.push(note);
      settle();
      for (const s of [child.stdin, child.stdout, child.stderr]) s.destroy();
      child.unref();
    }

    function stop(why) {
      if (settled || cause || exit) return;
      cause = why;
      clear(silenceTimer);
      tree = killTree(child.pid, 'SIGTERM', deps);
      nextPhase(onGrace, KILL_GRACE_MS);
    }

    function onGrace() {
      tree.finish({ rootAlive: true });
      nextPhase(() => abandon(`process ${child.pid} did not exit after SIGKILL`), REAP_DEADLINE_MS);
    }

    function onExit(code, exitSignal) {
      if (exit || settled) return;
      exit = { code, signal: exitSignal };
      if (tree) tree.finish({ rootAlive: false });
      // The last output may follow the exit; a process that holds the pipe open must not hold the engine.
      nextPhase(() => abandon('its output did not close after it exited'), REAP_DEADLINE_MS);
    }

    function onError(err) {
      if (settled || exit) return;
      if (Number.isInteger(child.pid)) {
        stop(launchError(describe(err)));
        return;
      }
      cause ??= launchError(describe(err));
      settle();
    }

    function onAbort() {
      stop({ outcome: 'interrupted', reason: signal.reason === 'pause' ? 'pause' : 'engine-restart', detail: null });
    }

    function heard() {
      if (silenceMs === null || cause || exit || settled) return;
      clear(silenceTimer);
      silenceTimer = deps.timers.setTimeout(
        () => stop({ outcome: 'interrupted', reason: 'silence', detail: null }), silenceMs);
    }

    const deliver = (handler) => (chunk) => {
      if (settled) return;
      heard();
      try {
        handler(chunk, stop);
      } catch (err) {
        stop(launchError(describe(err)));
      }
    };

    try {
      child = deps.spawn(file, args, { ...options, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    } catch (err) {
      cause = launchError(describe(err));
      settle();
      return;
    }
    try {
      child.on('error', onError);
      child.on('exit', onExit);
      child.on('close', (code, exitSignal) => {
        onExit(code, exitSignal);
        settle();
      });
      // Node gives no pipes when it is out of file descriptors; its `error` event follows.
      if (!child.stdin) return;
      // A pipe the child closed early (EPIPE) decides nothing: the child's own end does.
      for (const s of [child.stdin, child.stdout, child.stderr]) s.on('error', () => {});
      for (const [s, handler] of [[child.stdout, onStdout], [child.stderr, onStderr]]) {
        s.setEncoding('utf8');
        s.on('data', deliver(handler));
      }
      if (signal) signal.addEventListener('abort', onAbort);
      heard();
      child.stdin.end(input);
      if (signal && signal.aborted) onAbort();
    } catch (err) {
      onError(err);
    }
  });
}

// ---- a worker ----

// Calls `onLine` for each whole line of the chunks fed to it; `flush` gives the last line, which may be cut.
function lineSplitter(onLine) {
  let rest = '';
  return {
    feed(chunk) {
      const lines = (rest + chunk).split('\n');
      rest = lines.pop();
      lines.forEach(onLine);
    },
    flush() {
      const line = rest;
      rest = '';
      onLine(line);
    },
  };
}

function parseObject(line) {
  try {
    const obj = JSON.parse(line);
    return obj && typeof obj === 'object' ? obj : null;
  } catch {
    return null;
  }
}

// Reads a worker's stdout: every line into the tally, all but `stream_event` lines into the output file, and a stop at
// a ceiling. `faults` holds each file that could not be written, once. Tokens come first, so a failing output file
// costs no count.
function streamReader({ step, tally, outputFd }) {
  const faults = [];
  let stop = () => {};
  let result = null;
  const write = (what, fn) => {
    try {
      return fn();
    } catch (err) {
      if (!faults.some((f) => f.what === what)) faults.push({ what, err });
      stop(launchError(null));
      return null;
    }
  };
  const lines = lineSplitter((line) => {
    if (line.trim() === '') return;
    const obj = parseObject(line);
    const turn = obj && write('tally', () => tally.observe(obj));
    if (turn && turn.stopReason === 'tool_use') {
      const ceiling = turn.turns >= step.turns ? 'turns' : turn.context >= step.context ? 'context' : null;
      if (ceiling) stop({ outcome: 'ceiling', reason: ceiling, detail: null });
    }
    if (obj && obj.type === 'result') result = obj;
    const broken = faults.some((f) => f.what === 'output file');
    if (!broken && (!obj || obj.type !== 'stream_event')) write('output file', () => fs.appendFileSync(outputFd, `${line}\n`));
  });
  return {
    feed(chunk, stopChild) {
      stop = stopChild;
      lines.feed(chunk);
    },
    // The worker is over: the last line may still count, and can stop nothing.
    end() {
      stop = () => {};
      lines.flush();
      return { result, faults: faults.map((f) => `the ${f.what} could not be written: ${describe(f.err)}`) };
    },
  };
}

// The outcome of a worker that nothing stopped: `ended` needs both a success result and exit 0.
function naturalEnd({ code, exitSignal }, result, stderr) {
  const succeeded = result !== null && result.subtype === 'success' && result.is_error !== true;
  if (code === 0 && succeeded) return { outcome: 'ended', reason: null, detail: null };
  const how = exitSignal ? `signal ${exitSignal}` : `exit ${code}`;
  const said = succeeded ? null : result === null ? 'no result' : `result ${String(result.subtype)}`;
  const line = stderr.split('\n').find((l) => l.trim() !== '');
  return { outcome: 'died', reason: 'exit', detail: [how, said, line && line.trim()].filter(Boolean).join(': ') };
}

// Creates `file` for this launch alone and records it in `made` before a byte is written.
function createExclusive(file, flag, made) {
  const fd = fs.openSync(file, flag, 0o600);
  made.push(file);
  return fd;
}

async function launchWorker(opts, deps) {
  const {
    step, worker, input, model, effort = null, account, name, testCommand = null, signal,
    env = process.env, bin = 'claude',
  } = opts;
  const own = withDefaults(deps);
  // The key is always there for a worker, so a missing settingsDir is refused.
  const checked = checkLaunch({ ...opts, settingsDir: opts.settingsDir }, own);
  const { outDir, settingsDir } = checked;
  assertWorkerOptions(opts);
  // The caller's read paths, and the toolchain of the one command a worker with Bash may run.
  const programs = programsFor(opts, checked);
  const file = resolveBin(bin, programs);
  const roots = testCommand !== null && step.tools.includes('Bash')
    ? toolchainReads(testCommand, { checked, programs, toolchain: own.toolchain })
    : [];
  const readPaths = [...new Set([...checked.readPaths, ...roots])];
  const settings = workerSettings({ tools: step.tools, testCommand, readPaths });
  const settingsFile = path.join(settingsDir, `worker-${process.pid}-${crypto.randomBytes(8).toString('hex')}.settings.json`);
  const args = workerArgs({ tools: step.tools, settingsFile, model, effort });
  const childEnv = workerEnv({ ...env, PATH: programs.dirs.join(':') }, { commandOutput: worker.commandOutput });
  const tallyFile = path.join(outDir, `${name}.tally.jsonl`);
  const outputFile = path.join(outDir, `${name}.out.jsonl`);

  const settingsMade = [];
  const outputMade = [];
  let outputFd = null;
  let tally = null;
  try {
    fs.mkdirSync(outDir, { recursive: true });
    fs.mkdirSync(settingsDir, { recursive: true });
    const settingsFd = createExclusive(settingsFile, 'wx', settingsMade);
    try {
      fs.writeFileSync(settingsFd, JSON.stringify(settings, null, 2));
    } finally {
      fs.closeSync(settingsFd);
    }
    outputFd = createExclusive(outputFile, 'ax', outputMade);
    // From here to the close, nothing throws: the tally is closed on every path.
    tally = createTally(tallyFile, { model, effort, account });
    const reader = streamReader({ step, tally, outputFd });
    let stderr = '';
    const run = await supervise({
      file, args, options: { cwd: checked.workingCopy, env: childEnv }, input, silenceMs: worker.silence * 1000, signal,
      onStdout: reader.feed,
      onStderr: (chunk) => { stderr = (stderr + chunk).slice(0, STDERR_KEPT); },
    }, own);
    const { result, faults } = reader.end();
    const end = run.cause ?? (faults.length > 0 ? launchError(null) : naturalEnd(run, result, stderr));
    const details = [end.detail, ...faults, ...run.notes];
    const fd = outputFd;
    outputFd = null;
    try {
      fs.closeSync(fd);
    } catch (err) {
      details.push(`the output file could not be closed: ${describe(err)}`);
    }
    let block;
    try {
      block = tally.close({ outcome: end.outcome, reason: end.reason });
    } catch (err) {
      block = tally.block();
      details.push(`the tally could not be closed: ${describe(err)}`);
    }
    return {
      outcome: end.outcome, reason: end.reason, detail: details.filter(Boolean).join('; ') || null,
      block, tallyFile, outputFile,
    };
  } finally {
    // Still open only when the launch was refused by a file that is already there; then no output file of its own stays.
    if (outputFd !== null) {
      try { fs.closeSync(outputFd); } catch { /* the refusal is what the caller needs */ }
    }
    for (const file of tally === null ? [...settingsMade, ...outputMade] : settingsMade) {
      try { fs.rmSync(file, { force: true }); } catch { /* a failed removal changes no outcome */ }
    }
  }
}

// ---- a test command ----

// The last `limit` code units of what is fed to it, without holding the rest.
function tailKeeper(limit) {
  let tail = '';
  let total = 0;
  return {
    feed(chunk) {
      total += chunk.length;
      tail += chunk;
      if (tail.length > limit) tail = tail.slice(-limit);
    },
    // A cut that left half of a surrogate pair at the start drops that half; the header counts what stays.
    result() {
      const cut = total > limit;
      const kept = cut && /^[\uDC00-\uDFFF]/.test(tail) ? tail.slice(1) : tail;
      return { cut, text: cut ? `[cut: the last ${kept.length} of ${total} characters]\n${kept}` : kept };
    },
  };
}

async function runTestCommand(opts, deps) {
  const { command, workingCopy, commandOutput, silence, signal, platform = process.platform, env = process.env } = opts;
  const own = withDefaults(deps);
  const checked = checkLaunch({ workingCopy, readPaths: opts.readPaths, outDir: opts.outDir, signal, platform, env }, own);
  assertCommand(command);
  assertCount(commandOutput, 'commandOutput');
  if (silence !== undefined) assertCount(silence, 'silence', Math.floor(MAX_TIMER_MS / 1000));
  const programs = programsFor({ workingCopy, env }, checked);
  const roots = toolchainReads(command, { checked, programs, toolchain: own.toolchain });
  const readPaths = [...new Set([...checked.readPaths, ...roots])];

  // Every refusal that depends on the directory's name comes before anything is written. The names are fresh and
  // random; the sibling it is taken away to must lie outside every path the profile makes writable.
  const tag = crypto.randomBytes(8).toString('hex');
  const tmpDir = path.join(checked.outDir, `test-${tag}`);
  const taken = path.join(checked.outDir, `gone-${tag}`);
  const profile = seatbeltProfile({ workingCopy: checked.workingCopy, tmpDir, home: checked.homes, readPaths });
  if ([checked.workingCopy, tmpDir].some((writable) => isAncestorOrSelf(writable, taken))) {
    throw new Error('the temporary directory cannot be taken away to a place the command cannot write');
  }

  fs.mkdirSync(checked.outDir, { recursive: true });
  fs.mkdirSync(tmpDir, { mode: 0o700 });
  let result = null;
  let failure = null;
  try {
    const keeper = tailKeeper(commandOutput);
    const run = await supervise({
      file: SANDBOX_EXEC, args: ['-p', profile, '/bin/sh', '-c', command],
      options: { cwd: checked.workingCopy, env: testEnv(env, { tmpDir }) }, input: '',
      silenceMs: silence === undefined ? null : silence * 1000, signal,
      onStdout: keeper.feed, onStderr: keeper.feed,
    }, own);
    const { cut, text } = keeper.result();
    const { cause } = run;
    result = {
      outcome: cause ? (cause.outcome === 'died' ? 'failed' : cause.outcome) : run.code === 0 ? 'passed' : 'failed',
      reason: cause ? cause.reason : null, code: run.code ?? null, signal: run.exitSignal ?? null, output: text, cut,
      notes: [...(cause && cause.detail ? [cause.detail] : []), ...run.notes],
    };
  } catch (err) {
    failure = err;
  }
  const removal = takeAway(tmpDir, taken);
  if (failure) {
    if (removal.length > 0) failure.message += ` (${removal.join('; ')})`;
    throw failure;
  }
  const { notes, ...rest } = result;
  return { ...rest, detail: [...notes, ...removal].join('; ') || null };
}

// Renames the directory to `taken`, then removes that. Returns what is worth saying. A rename that failed leaves the
// directory where it is: removing it by its name could be redirected by a descendant that swaps a part for a link.
function takeAway(dir, taken) {
  try {
    fs.renameSync(dir, taken);
  } catch (err) {
    return [`the temporary directory ${dir} could not be taken away and was left: ${describe(err)}`];
  }
  try {
    fs.rmSync(taken, { recursive: true, force: true });
    return [];
  } catch (err) {
    return [`the temporary directory ${taken} could not be removed: ${describe(err)}`];
  }
}

module.exports = { KILL_GRACE_MS, REAP_DEADLINE_MS, launchWorker, runTestCommand, checkLaunch, killTree };
