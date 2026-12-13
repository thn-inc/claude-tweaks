'use strict';
// The engine's worker launcher (#6383): the only module under lib/engine/ that starts a process. It starts one bare
// headless `claude -p` in the sandbox sandbox.js describes, keeps its token tally on disk and stops it at its limits.
//
// A launch resolves to { outcome, reason, detail, block, tallyFile, outputFile }, plus `authFailed` on an auth death.
//   ended        (reason null)                         a success result and exit 0
//   died         (launch-error | exit)                 not started, or the engine could not go on recording it | any other end
//                                                      `authFailed` (the error line, 200 characters at most) only on a died worker
//                                                      whose stream held an authentication_failed line, no turn and no signal
//   ceiling      (turns | context)                     stopped after a main-thread turn that would have gone on
//   interrupted  (silence | engine-restart | pause)    stopped by the silence limit or by the caller's signal, or ended
//                                                      by itself with that signal aborted by the time its end was seen
// `ended` says nothing about the work. The first cause wins: a later one changes nothing, the child's own exit
// included. A refused launch throws, with no file written. Once the spawn was tried the promise resolves and the tally
// is closed exactly once; when the closing line itself cannot be written, `detail` says so and the next engine closes
// the tally. `detail` and `authFailed` may carry text the child printed: untrusted.
//
// Stopping. SIGTERM to the child; after KILL_GRACE_MS, or as soon as the child has exited, SIGKILL to the child and
// its descendants. They are listed before the first signal, because a dead parent's children cannot be found any
// more, and signalled only while their start time still matches, so a reused pid is never hit. A child that has not
// exited REAP_DEADLINE_MS after the SIGKILL is named in `detail` and left. The child is never detached and no signal
// goes to a process group: it shares the engine's, which the machine agent stops as one. A process that a worker left
// behind when it ended by itself is not found.
//
// The next engine. A worker can outlive an engine that was killed hard. So its process is written to its tally as
// {"pid","started"} before its input is sent (with no input `claude -p` does no work), and a test command's to
// `{outDir}/test-<tag>.pid.json`, removed once that process was seen to exit and left otherwise (`detail` says so); what
// cannot be recorded is stopped. `killRecorded` kills a recorded process that is still the same one. One recorded without
// its start time (two listings gave none; the run goes on and `detail` says so) is never signalled. A process is not
// recorded for the moment between its start and the listing. A hard kill also leaves, with no owner, `worker-*.settings.json` in
// the settings directory and `test-*` or `gone-*` directories and `test-*.pid.json` files in the output directory: the
// part that resumes an item must kill what the pid files name and then sweep them all.
//
// Programs. The CLI itself runs outside the sandbox and starts programs by name with the working copy as its
// directory. So the working copy, which an earlier worker wrote, may not supply one: the child's PATH, `bin` and the
// toolchain's read roots all leave it out (`programsFor`). This module itself starts only `bin`, /bin/ps,
// SANDBOX_EXEC and /bin/sh, by absolute path; `bin` with workerEnv's environment, /bin/ps with a pinned locale and zone alone,
// SANDBOX_EXEC and /bin/sh with testEnv's. Not covered: a link in a PATH directory, or `bin` itself, that goes through the working
// copy and out of it again; a caller's read path outside the working copy that is a link leading through the working
// copy and out again; an `outDir`, PATH entry or `bin` under the CLI's own scratch root in /tmp (the CLI's sandbox
// makes that root writable to a worker).
//
// The unsandboxed rerun (`runPlainTestCommand`) starts `/bin/sh -c` by that absolute path with testEnv's environment, and
// nothing else: no `sandbox-exec`, no profile, no start-up run. It is the deliberate unsandboxed path, for `engine sandbox`
// on a maintainer's or CI machine only. Every other command keeps the default launch (the profile under `sandbox-exec`, after
// the start-up run), which is unchanged when `runSandboxed` is given no `launchFor` and no `probe`.
// A test command (`runTestCommand`) runs `sandbox-exec` with seatbeltProfile over `/bin/sh -c`, stdin empty and closed,
// in the working copy, with a private temporary directory (mode 0700, made under `outDir` by a fresh random name) as its
// TMPDIR. It resolves to { outcome: passed|failed|interrupted, reason, code, signal, output, cut, detail }. `passed` is
// exit 0; any other exit, or a signal of its own, is `failed`, as is a start that failed (reason launch-error); an abort
// or silence is `interrupted` (reasons pause, engine-restart, silence); `reason` is null otherwise. Before the command,
// `exit 0` runs under the same profile and the same rules: when that fails, `sandbox-exec` or the profile did (exit 71, a
// profile it cannot parse), the command is not run and the result is `failed` with reason launch-error, a fault of the
// setup. `output` is at most `commandOutput` UTF-16 code units and leads with the failure blocks found in the whole
// output (stdout and stderr in arrival order), then the totals lines, then as much of its end as fits (failing-output.js);
// when none was found it is today's text: all of the output, or, when that was longer, the first line says how much is
// kept and the rest is the end of it. `cut` is true when the whole output was longer than `commandOutput`.
// What the engine has to say (the launch error, a signal that could not be sent, a pipe that did not close, a file or
// directory that was not removed) is `detail`, null when there is nothing; it may carry text the child caused: untrusted.
//
// The install command (`runInstallCommand`) is a test command with three differences: its profile also lets it write the
// package store and package manager home that the caller gives (`packages: { store, home }`, from `openPackages`: one pair
// per Test step, never shared) and pnpm's per-user folders in /tmp, and reach the loopback port of a registry proxy this
// module starts before the run and closes after it on every path; its environment names those folders and the proxy; and
// its result also holds `hosts`, what the proxy was asked for. Everything else is shared: the refusals (the proxy is
// started only after all of them), the supervision, the process record and the take-away. Its temporary directory and
// process record keep the `test-` names, so one sweep finds both kinds; so does `openPackages`' folder. The home of that pair is
// also handed to the Build worker of the same step (`launchWorker`'s `packages: { home }`, the same checks): readable, and
// named in its PNPM_HOME; the worker's allow list does not change, and without `packages` it has no PNPM_HOME at all.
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
const { createFailureCollector, composeFailingOutput } = require('./failing-output');
const { engineDir: defaultEngineDir } = require('./lock');
const { tokensDir: tokensFolder } = require('./paths');
const { collapse } = require('./files');
const { startRegistryProxy } = require('./registry-proxy');
const {
  PROBED_PLATFORMS, SANDBOX_EXEC, workerSettings, workerArgs, workerEnv, testEnv, seatbeltProfile, installProfile, installEnv, pnpmTmpFolders, assertNotHome, assertPath,
  assertCommand, toolchainRoots,
} = require('./sandbox');

const KILL_GRACE_MS = 5000;
const REAP_DEADLINE_MS = 5000;
const MAX_TIMER_MS = 2 ** 31 - 1;
const LIST_TIMEOUT_MS = 2000;
const LOOK_MS = 500;
const PS = '/bin/ps';
const STDERR_KEPT = 2000;
const MIN_OUTPUT = 100;
// What runs first under a test command's profile: it fails only when `sandbox-exec` or the profile does.
const NOTHING = 'exit 0';
const NO_START_TIME = "the process's start time could not be recorded";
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
  return { lookup, realpath: canonicalRealpath, firstLine, isExecutable };
}

const withDefaults = (deps) => ({
  spawn: cp.spawn,
  timers: { setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: (timer) => clearTimeout(timer) },
  kill: (pid, signal) => process.kill(pid, signal),
  listProcesses,
  sandboxExecPresent: () => isExecutable(SANDBOX_EXEC),
  startProxy: () => startRegistryProxy(),
  uid: process.getuid ? process.getuid() : undefined,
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

// What git reads for this working copy, as real paths: `.git`, the git directory a gitfile names (a linked worktree's),
// and the common directory that one names. The sandbox protects each by its path, and a `.git` that leads to a directory
// inside the working copy would leave the real git directory writable under its other name.
function gitPathsOf(workingCopy) {
  const git = path.join(workingCopy, '.git');
  const { type } = lstatType(git);
  if (type === 'missing') return [git];
  const gitDir = type === 'directory' ? git : gitfileTarget(workingCopy, git, type);
  let named;
  try {
    named = fs.readFileSync(path.join(gitDir, 'commondir'), 'utf8').replace(/[\r\n]+$/, '');
  } catch (err) {
    if (err.code !== 'ENOENT') throw new Error(`the working copy's commondir cannot be read: ${describe(err)}`);
    return [...new Set([git, gitDir])];
  }
  return [...new Set([git, gitDir, outsideTarget(path.resolve(gitDir, named), "the working copy's common git directory", [workingCopy])])];
}

function gitfileTarget(workingCopy, git, type) {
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
  return outsideTarget(path.resolve(workingCopy, named), "the working copy's gitdir", [workingCopy]);
}

// macOS ends TMPDIR in a slash.
const withoutTrailingSlash = (p) => (typeof p === 'string' && p.length > 1 && p.endsWith('/') ? p.slice(0, -1) : p);

// Every refusal a launch makes, before anything is written. `settingsDir`, and the directories the worker's environment
// names, are checked when the options have that key. Returns the real form of each path, which is the one to use, and
// the homes they were checked against.
function checkLaunch(opts, deps) {
  const { workingCopy, readPaths = [], signal, platform = process.platform, env = process.env, sandboxed = true } = opts;
  const probed = PROBED_PLATFORMS.includes(platform);
  // An unsandboxed run (`runPlainTestCommand`) starts no `sandbox-exec`, so its availability and platform do not matter.
  if (sandboxed && (!probed || !withDefaults(deps).sandboxExecPresent())) {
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
  // The engine's folder as the engine process resolves it, by its real form when it exists: a rule with another
  // spelling protects nothing.
  // A folder that does not exist yet goes by its nearest existing parent; a trailing slash or a relative name is
  // normalised first.
  const named = path.resolve(opts.engineDir ?? defaultEngineDir(env));
  const target = resolveTarget(named);
  const engineDir = target.state === 'resolved' ? target.path : named;
  try {
    assertPath(engineDir, 'the engine folder');
  } catch (err) {
    throw new TypeError(`${err.message} (the engine folder comes from the engineDir option, else CLAUDE_TWEAKS_ENGINE_DIR, else the home directory)`);
  }
  // The token folder by its real form too, when it is a link: Seatbelt matches the target, so both spellings are denied.
  const tokensDir = tokensFolder(engineDir);
  const tokensReal = canonicalRealpath(tokensDir);
  const tokensDirs = tokensReal === null || tokensReal === tokensDir ? [tokensDir] : [tokensDir, tokensReal];
  return { workingCopy: realCopy, readPaths: realReads, outDir, settingsDir, homes, gitPaths: gitPathsOf(realCopy), engineDir, tokensDir, tokensDirs };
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

function assertWorkerOptions({ step, worker, input, model, account, name }) {
  if (!step || !Array.isArray(step.tools)) throw new TypeError('step.tools must be an array');
  assertCount(step.turns, 'step.turns');
  assertCount(step.context, 'step.context');
  assertCount(worker && worker.silence, 'worker.silence', Math.floor(MAX_TIMER_MS / 1000));
  assertCount(worker.commandOutput, 'worker.commandOutput');
  if (typeof input !== 'string') throw new TypeError('input must be a string');
  if (typeof model !== 'string' || model === '') throw new TypeError('model must be a non-empty string');
  if (typeof account !== 'string' || account === '') throw new TypeError('account must be a non-empty string');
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
// is false once a listing failed: a descendant may then have been missed. `notes` says each signal that failed. A caller
// that did not start `pid` passes `identified`, its record and the listing that record was found in: `finish` then signals
// `pid` only while its start time still matches.
function killTree(pid, signal, deps, identified = null) {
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
  const known = descendantsOf([pid], identified ? identified.processes : list());
  send(pid, signal);

  function finish({ rootAlive }) {
    const reused = (p) => known.some((k) => k.pid === p.pid && k.started !== p.started);
    const now = rootAlive || known.length > 0 ? list().filter((p) => !reused(p)) : [];
    const root = rootAlive && (identified === null || now.some((p) => isSameProcess(p, identified.record))) ? [pid] : [];
    const still = known.filter((k) => now.some((p) => p.pid === k.pid)).map((k) => k.pid);
    const since = descendantsOf([...root, ...still], now).map((p) => p.pid);
    for (const target of [...root, ...still, ...since]) send(target, 'SIGKILL');
  }
  return tree;
}

const isSameProcess = (a, b) => a.pid === b.pid && a.started === b.started;

// A process this engine started, as it is recorded for the next one. `started` is null when two listings gave none.
function processRecord(pid, deps) {
  for (let listing = 1; listing <= 2; listing++) {
    try {
      const found = deps.listProcesses().find((p) => p.pid === pid);
      if (found) return { pid, started: found.started };
    } catch { /* listed once more */ }
  }
  return { pid, started: null };
}

// Kills a process an earlier engine recorded as { pid, started }, with its descendants, by the steps of a stop. Resolves
// to { result, notes }:
//   gone            no process has the pid; what it may have left behind cannot be found
//   killed          it was signalled and has exited, its listed descendants were signalled
//   not-killed      it was signalled, and was not seen to exit within REAP_DEADLINE_MS of the SIGKILL
//   not-identified  a process has the pid and its start time is not the recorded one (null never matches), or the
//                   processes could not be listed (`listed: false` then): nothing was signalled
async function killRecorded(record, deps) {
  const own = withDefaults(deps);
  if (!record || !Number.isInteger(record.pid) || record.pid <= 1) return { result: 'not-identified', notes: [] };
  const look = () => {
    let processes;
    try { processes = own.listProcesses(); } catch { return { processes: [], state: 'unknown' }; }
    const found = processes.find((p) => p.pid === record.pid);
    const same = found && typeof record.started === 'string' && isSameProcess(found, record);
    return { processes, state: same ? 'same' : found ? 'other' : 'absent' };
  };
  const isOver = (state) => state === 'absent' || state === 'other';
  // Looks until the process is over or `ms` have passed.
  const watch = async (ms) => {
    let { state } = look();
    for (let waited = 0; !isOver(state) && waited < ms; waited += LOOK_MS) {
      await new Promise((resolve) => { own.timers.setTimeout(resolve, LOOK_MS); });
      ({ state } = look());
    }
    return state;
  };

  const first = look();
  if (first.state === 'absent') return { result: 'gone', notes: [] };
  if (first.state === 'unknown') return { result: 'not-identified', notes: ['the processes could not be listed'], listed: false };
  if (first.state !== 'same') return { result: 'not-identified', notes: [] };
  const tree = killTree(record.pid, 'SIGTERM', own, { record, processes: first.processes });
  let state = await watch(KILL_GRACE_MS);
  tree.finish({ rootAlive: !isOver(state) });
  if (!isOver(state)) state = await watch(REAP_DEADLINE_MS);
  const notes = [...(tree.listed ? [] : ['the processes it started could not all be listed']), ...tree.notes];
  return isOver(state) ? { result: 'killed', notes }
    : { result: 'not-killed', notes: [...notes, `process ${record.pid} was not seen to exit after SIGKILL`] };
}

// ---- running one child ----

const launchError = (detail) => ({ outcome: 'died', reason: 'launch-error', detail });

// Starts one child and waits for its end. Resolves, never rejects, to { cause, code, exitSignal, exited, notes }:
// `exited` is whether the child was seen to exit, and `cause` the first thing that stopped it, null when it ended by itself
// with `signal` not aborted: who stops the engine may signal the child with it, and the child's end can then be seen before
// the engine's own abort. `onStart` gets { pid, started } of
// a child that runs, before any input does. `onStdout` and `onStderr` get (chunk, stop); a throw from any of the three
// stops the child. A `silenceMs` of null means no silence limit. Once this resolves every timer and the
// abort listener are gone and no further chunk is delivered.
function supervise({ file, args, options, input, silenceMs, signal, onStart, onStdout, onStderr }, deps) {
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
      if (signal && signal.aborted) cause ??= aborted();
      if (tree && !tree.listed) notes.push('the processes it started could not all be listed');
      if (tree) notes.push(...tree.notes);
      resolve({ cause, code: exit && exit.code, exitSignal: exit && exit.signal, exited: exit !== null, notes });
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

    const aborted = () => ({ outcome: 'interrupted', reason: signal.reason === 'pause' ? 'pause' : 'engine-restart', detail: null });

    function onAbort() {
      stop(aborted());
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
      if (Number.isInteger(child.pid)) {
        const record = processRecord(child.pid, deps);
        if (record.started === null) notes.push(NO_START_TIME);
        onStart(record);
      }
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
  let authLine = null;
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
    if (authLine === null && obj && obj.type === 'assistant' && obj.error === 'authentication_failed') {
      const content = obj.message && Array.isArray(obj.message.content) ? obj.message.content : [];
      const text = content.find((c) => c && c.type === 'text' && typeof c.text === 'string');
      authLine = text && text.text.trim() !== '' ? text.text : 'authentication_failed';
    }
    if (turn && turn.stopReason === 'tool_use') {
      let ceiling = null;
      if (turn.turns >= step.turns) ceiling = 'turns';
      else if (turn.context >= step.context) ceiling = 'context';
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
      // The tally's own count of main-thread turns: a turn that never got its closing delta still counts.
      return { result, authLine, turns: tally.block().turns, faults: faults.map((f) => `the ${f.what} could not be written: ${describe(f.err)}`) };
    },
  };
}

// The outcome of a worker that nothing stopped: `ended` needs both a success result and exit 0.
function naturalEnd({ code, exitSignal }, result, stderr, { authLine, turns }) {
  const succeeded = result !== null && result.subtype === 'success' && result.is_error !== true;
  if (code === 0 && succeeded) return { outcome: 'ended', reason: null, detail: null };
  const how = exitSignal ? `signal ${exitSignal}` : `exit ${code}`;
  const said = succeeded ? null : result === null ? 'no result' : `result ${String(result.subtype)}`;
  const line = stderr.split('\n').find((l) => l.trim() !== '');
  const died = { outcome: 'died', reason: 'exit', detail: [how, said, line && line.trim()].filter(Boolean).join(': ') };
  // A worker that could not log in says so on one line and never takes a turn; a signal's end says nothing about the login.
  return authLine !== null && turns === 0 && !exitSignal ? { ...died, authFailed: collapse(authLine, 200) } : died;
}

// A process the next engine could not find must not run: its record is written or it is stopped.
function recorded(where, write) {
  try {
    write();
  } catch (err) {
    throw new Error(`${where} could not be written: ${describe(err)}`);
  }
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
  const packageDir = packageHomeOf(opts.packages);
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
  const readPaths = [...new Set([...checked.readPaths, ...roots, ...(packageDir === undefined ? [] : [packageDir])])];
  const settings = workerSettings({ tools: step.tools, testCommand, readPaths, denyWrite: checked.gitPaths, denyRead: checked.tokensDirs });
  const settingsFile = path.join(settingsDir, `worker-${process.pid}-${crypto.randomBytes(8).toString('hex')}.settings.json`);
  const args = workerArgs({ tools: step.tools, settingsFile, model, effort });
  const childEnv = workerEnv({ ...env, PATH: programs.dirs.join(':') }, { commandOutput: worker.commandOutput, packageHome: packageDir });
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
    tally = createTally(tallyFile, { model, effort, account });
    // From here to the close, nothing throws: the tally is closed on every path.
    const reader = streamReader({ step, tally, outputFd });
    let stderr = '';
    const run = await supervise({
      file, args, options: { cwd: checked.workingCopy, env: childEnv }, input, silenceMs: worker.silence * 1000, signal,
      onStart: (record) => recorded('the tally', () => tally.recordProcess(record)),
      onStdout: reader.feed,
      onStderr: (chunk) => { stderr = (stderr + chunk).slice(0, STDERR_KEPT); },
    }, own);
    const { result, authLine, turns, faults } = reader.end();
    const end = run.cause ?? (faults.length > 0 ? launchError(null) : naturalEnd(run, result, stderr, { authLine, turns }));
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
      block, tallyFile, outputFile, ...(end.authFailed ? { authFailed: end.authFailed } : {}),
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

// The last of what is fed to it, without holding the rest: at most `limit` code units, the header line of a cut included.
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
      if (total <= limit) return { cut: false, text: tail, total };
      const header = (count) => `[cut: the last ${count} of ${total} characters]\n`;
      const rest = tail.slice(header(limit).length);
      const kept = /^[\uDC00-\uDFFF]/.test(rest) ? rest.slice(1) : rest;
      return { cut: true, text: `${header(kept.length)}${kept}`, total };
    },
  };
}

// The failure collector as a help, not a fact: a throw from it or from the composer stops it, the output stays the keeper's
// tail, and what happened is said (`fault`). A throw from a feed must not reach the supervisor, which would stop the child.
function guardedCollector(limit) {
  let live = true;
  let collector = null;
  const state = { fault: null };
  const stop = (err) => {
    live = false;
    state.fault = describe(err);
  };
  try {
    collector = createFailureCollector({ limit });
  } catch (err) {
    stop(err);
  }
  return {
    state,
    feed(chunk, stream) {
      if (!live) return;
      try {
        collector.feed(chunk, stream);
      } catch (err) {
        stop(err);
      }
    },
    compose(tail, total) {
      if (!live) return null;
      try {
        return composeFailingOutput(collector.result(), { tail, total, limit });
      } catch (err) {
        stop(err);
        return null;
      }
    },
  };
}

// The launch both kinds of command share: the refusals, then the run of `exit 0` and the command under one profile. The
// caller gives `profileFor(tmpDir, readPaths, opened)` and `envFor(tmpDir, opened)`. `launchFor(line)` is the program and
// arguments of one line (default: `sandbox-exec` with the profile over `/bin/sh -c`); `probe: false` leaves out the `exit 0`
// run before the command, for a launch with no profile to check. With neither given, the launch is the default one, unchanged:
// the profile, `sandbox-exec` and the start-up probe. Only `runPlainTestCommand` gives them. With a `session` ({ open, close })
// the profile is first made with no `opened`, to find its refusals before anything is written, and again once `open` has
// returned, which is after every refusal; `close` runs on every path after that, a throw included.
async function runSandboxed(args, own) {
  const { checked, command, commandOutput, silence, signal, workingCopy, env, profileFor, envFor, session = null, probe = true } = args;
  assertCommand(command);
  assertCount(commandOutput, 'commandOutput');
  // The header line of a cut must fit.
  if (commandOutput < MIN_OUTPUT) throw new RangeError(`commandOutput must be at least ${MIN_OUTPUT}, got ${commandOutput}`);
  if (silence !== undefined) assertCount(silence, 'silence', Math.floor(MAX_TIMER_MS / 1000));
  // The read paths are the profile's alone: a launch with no profile (`launchFor`) has none, and no refusal of theirs.
  let readPaths = [];
  if (!args.launchFor) {
    const programs = programsFor({ workingCopy, env }, checked);
    const roots = toolchainReads(command, { checked, programs, toolchain: own.toolchain });
    readPaths = [...new Set([...checked.readPaths, ...roots, ...(args.extraReadPaths ?? [])])];
  }

  // Every refusal that depends on the directory's name comes before anything is written. The names are fresh and
  // random; the sibling it is taken away to must lie outside every path the profile makes writable.
  const tag = crypto.randomBytes(8).toString('hex');
  const tmpDir = path.join(checked.outDir, `test-${tag}`);
  const taken = path.join(checked.outDir, `gone-${tag}`);
  const pidFile = path.join(checked.outDir, `test-${tag}.pid.json`);
  let profile = profileFor(tmpDir, readPaths, null);
  if ([checked.workingCopy, tmpDir].some((writable) => isAncestorOrSelf(writable, taken))) {
    throw new Error('the temporary directory cannot be taken away to a place the command cannot write');
  }

  fs.mkdirSync(checked.outDir, { recursive: true });
  fs.mkdirSync(tmpDir, { mode: 0o700 });
  let result = null;
  let failure = null;
  let opened = null;
  const closeNotes = [];
  try {
    if (session) {
      opened = await session.open();
      profile = profileFor(tmpDir, readPaths, opened);
    }
    // Runs one line under the profile, its process recorded while it is supervised.
    const runLine = async (line, ...feeds) => {
      const made = [];
      const run = await supervise({
        ...(args.launchFor ? args.launchFor(line) : { file: SANDBOX_EXEC, args: ['-p', profile, '/bin/sh', '-c', line] }),
        options: { cwd: checked.workingCopy, env: envFor(tmpDir, opened) }, input: '',
        silenceMs: silence === undefined ? null : silence * 1000, signal,
        onStart: (record) => recorded('the process record', () => {
          const fd = createExclusive(pidFile, 'wx', made);
          try {
            fs.writeFileSync(fd, JSON.stringify(record));
          } finally {
            fs.closeSync(fd);
          }
        }),
        onStdout: (chunk) => feeds.forEach((f) => f.feed(chunk, 'stdout')),
        onStderr: (chunk) => feeds.forEach((f) => f.feed(chunk, 'stderr')),
      }, own);
      // A process that was not seen to exit is the one the next engine has to find.
      for (const file of made) {
        if (!run.exited) {
          run.notes.push(`the process record ${file} was left`);
          continue;
        }
        try {
          fs.rmSync(file, { force: true });
        } catch (err) {
          run.notes.push(`the process record ${file} could not be removed: ${describe(err)}`);
        }
      }
      return run;
    };
    const startUp = tailKeeper(STDERR_KEPT);
    const keeper = tailKeeper(commandOutput);
    const collector = guardedCollector(commandOutput);
    let run;
    if (probe) {
      run = await runLine(NOTHING, startUp);
      if (run.cause === null && run.code === 0) {
        const { notes } = run;
        run = await runLine(command, keeper, collector);
        // That run is over: what matters now is whether the command's own process was recorded.
        run.notes.unshift(...notes.filter((note) => note !== NO_START_TIME));
      } else if (run.cause === null) {
        const line = startUp.result().text.split('\n').find((l) => l.trim() !== '');
        const how = run.exitSignal ? `signal ${run.exitSignal}` : `exit ${run.code}`;
        const detail = ['the sandbox could not be started', how, line && line.trim()].filter(Boolean).join(': ');
        run = { ...run, cause: launchError(detail), code: null, exitSignal: null };
      }
    } else {
      run = await runLine(command, keeper, collector);
    }
    const { cut, text, total } = keeper.result();
    // The keeper's `[cut: …]` header is never reached: the composed tail is always shorter than the kept text. `?? text` is
    // the no-block path (AC3), the tail byte for byte; it is also what a collector that threw leaves.
    const output = collector.compose(text, total) ?? text;
    if (collector.state.fault) run.notes.push(`the failing tests were not collected: ${collector.state.fault}`);
    const { cause } = run;
    result = {
      outcome: cause ? (cause.outcome === 'died' ? 'failed' : cause.outcome) : run.code === 0 ? 'passed' : 'failed',
      reason: cause ? cause.reason : null, code: run.code ?? null, signal: run.exitSignal ?? null, output, cut,
      notes: [...(cause && cause.detail ? [cause.detail] : []), ...run.notes],
    };
  } catch (err) {
    failure = err;
  } finally {
    if (session) {
      try {
        await session.close();
      } catch (err) {
        closeNotes.push(`the registry proxy could not be closed: ${describe(err)}`);
      }
    }
  }
  const removal = takeAway(tmpDir, taken);
  if (failure) {
    const said = [...closeNotes, ...removal];
    if (said.length > 0) failure.message += ` (${said.join('; ')})`;
    throw failure;
  }
  const { notes, ...rest } = result;
  return { ...rest, detail: [...notes, ...closeNotes, ...removal].join('; ') || null };
}

// The per-run package folders of one Test step (#6478): `<outDir>/test-packages-<hex>/{store,home}`, mode 0700, for the
// install command to write and the test command to read. Not shared, so a build script cannot alter what a later item
// installs or runs (measured 2026-12-04, sandbox.js's "Dependencies" bullet). The `test-` prefix is what lets the sweep of
// `workers/test-*/` after a crash remove it. `close()` takes it away as the temporary directory is, by a rename and then
// a removal, and returns null or one line saying why it could not; it never throws.
// The three paths it returns are real, resolved here once, before any install runs: the test command checks the home it is
// given against that spelling and never resolves it again (`fixedPackagePath`).
function openPackages(outDir) {
  const tag = crypto.randomBytes(8).toString('hex');
  const made = path.join(outDir, `test-packages-${tag}`);
  // A recursive mkdir leaves an existing folder's mode alone, so each one is set.
  for (const folder of [path.join(made, 'store'), path.join(made, 'home')]) {
    fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
    fs.chmodSync(folder, 0o700);
  }
  fs.chmodSync(made, 0o700);
  const dir = canonicalRealpath(made);
  if (dir === null) throw new Error(`the package folder ${made} cannot be resolved`);
  const store = path.join(dir, 'store');
  const home = path.join(dir, 'home');
  let closed = false;
  return {
    dir, store, home,
    close() {
      if (closed) return null;
      closed = true;
      try {
        const gone = path.join(outDir, `gone-${tag}`);
        try {
          fs.renameSync(dir, gone);
        } catch (err) {
          return `the package folder ${dir} could not be taken away and was left: ${describe(err)}`;
        }
        fs.rmSync(gone, { recursive: true, force: true });
        return null;
      } catch (err) {
        return `the package folder could not be removed: ${describe(err)}`;
      }
    },
  };
}

const absolutePath = (value, what) => {
  if (typeof value === 'string' && path.isAbsolute(value)) return value;
  const got = typeof value === 'string' ? JSON.stringify(value) : typeof value;
  throw new TypeError(`${what} must be an absolute path, got ${got}`);
};

// A package folder by its real form, as checkLaunch does the engine folder: Seatbelt matches the real spelling only, so a
// rule written through a link protects, and allows, nothing. A folder that does not exist is refused.
function realPackagePath(value, what) {
  const real = canonicalRealpath(absolutePath(value, what));
  if (real === null) throw new TypeError(`${what} cannot be resolved: it must be an existing folder`);
  return real;
}

// The package home a test command reads, after an install ran with write access to it. It is checked, never resolved again:
// a build script in the install could have put a link in its place, and resolving that would put the link's target, any
// folder under home among them, into the profile as readable. So the home must be given by the real path it had before the
// install (openPackages resolves it then) and still be that folder, not a link. The install profile also denies removing or
// creating it (sandbox.js, installProfile's `fixedPaths`); this is the same guard, on the reading side.
function fixedPackagePath(value, what) {
  const given = absolutePath(value, what);
  const real = canonicalRealpath(given);
  if (real === null) throw new TypeError(`${what} cannot be resolved: it must be an existing folder`);
  if (real !== given || lstatType(given).type !== 'directory') {
    throw new TypeError(`${what} is not the folder it was before the install: it must be given by its real path and still be a folder, not a link`);
  }
  return given;
}

// The package home of an optional `packages: { home }`, checked by fixedPackagePath, or undefined for none (`undefined`, `null`,
// `false`). Any other non-object, an array and `true` included, is refused. Shared by the test command and the Build worker.
function packageHomeOf(packages) {
  if (packages === undefined || packages === null || packages === false) return undefined;
  if (typeof packages !== 'object' || Array.isArray(packages)) throw new TypeError('packages must be an object with a home, got ' + JSON.stringify(packages));
  return fixedPackagePath(packages.home, 'packages.home');
}

// A test command; `packages: { home }` makes the Test step's package manager home readable and names it in PNPM_HOME.
// Any other non-object value, `true` included, is refused rather than read as "use some default folder": the test command
// reads only the home it is handed. `false` and `undefined` mean none.
async function runTestCommand(opts, deps) {
  const { command, workingCopy, commandOutput, silence, signal, platform = process.platform, env = process.env, packages } = opts;
  const packageDir = packageHomeOf(packages);
  const own = withDefaults(deps);
  const checked = checkLaunch({ workingCopy, readPaths: opts.readPaths, outDir: opts.outDir, engineDir: opts.engineDir, signal, platform, env }, own);
  return runSandboxed({
    checked, command, commandOutput, silence, signal, workingCopy, env, extraReadPaths: packageDir === undefined ? [] : [packageDir],
    profileFor: (tmpDir, readPaths) => seatbeltProfile({ workingCopy: checked.workingCopy, tmpDir, home: checked.homes, readPaths, tokensDirs: checked.tokensDirs }),
    envFor: (tmpDir) => testEnv(env, { tmpDir, packageHome: packageDir }),
  }, own);
}

// A test command with no sandbox, for the rerun of a file that failed under one (#7003): `/bin/sh -c` in the working copy with
// testEnv's environment and private temporary directory, the process record, output cap and take-away of a sandboxed run,
// and no `sandbox-exec`, profile or start-up run. The result is runTestCommand's.
async function runPlainTestCommand(opts, deps) {
  const { command, workingCopy, commandOutput, silence, signal, platform = process.platform, env = process.env } = opts;
  const own = withDefaults(deps);
  const checked = checkLaunch({ workingCopy, outDir: opts.outDir, engineDir: opts.engineDir, signal, platform, env, sandboxed: false }, own);
  return runSandboxed({
    checked, command, commandOutput, silence, signal, workingCopy, env, probe: false,
    launchFor: (line) => ({ file: '/bin/sh', args: ['-c', line] }),
    profileFor: () => null,
    envFor: (tmpDir) => testEnv(env, { tmpDir }),
  }, own);
}

// The install command: a test command that may also write the given package folders and pnpm's folders in /tmp, and
// reach the registry proxy's loopback port, which it starts around the run. `hosts` is what the proxy saw.
async function runInstallCommand(opts, deps) {
  const { command, workingCopy, commandOutput, silence, signal, platform = process.platform, env = process.env, packages } = opts;
  if (packages === null || typeof packages !== 'object') throw new TypeError('packages must be an object with a store and a home');
  const store = realPackagePath(packages.store, 'packages.store');
  const home = realPackagePath(packages.home, 'packages.home');
  const own = withDefaults(deps);
  const checked = checkLaunch({ workingCopy, readPaths: opts.readPaths, outDir: opts.outDir, engineDir: opts.engineDir, signal, platform, env }, own);
  const writePaths = [store, home, ...pnpmTmpFolders(own.uid)];
  let proxy = null;
  let hosts = [];
  const session = {
    async open() {
      proxy = await own.startProxy();
      return { port: proxy.port, url: proxy.url };
    },
    async close() {
      if (!proxy) return;
      try {
        hosts = proxy.seen();
      } finally {
        await proxy.close();
      }
    },
  };
  const result = await runSandboxed({
    checked, command, commandOutput, silence, signal, workingCopy, env, session,
    // Before the proxy exists the profile is made with a stand-in port, to find its refusals.
    profileFor: (tmpDir, readPaths, opened) => installProfile({
      workingCopy: checked.workingCopy, tmpDir, home: checked.homes, readPaths, tokensDirs: checked.tokensDirs, writePaths,
      fixedPaths: [store, home], proxyPort: opened ? opened.port : 1,
    }),
    envFor: (tmpDir, opened) => installEnv(env, { tmpDir, packageHome: home, packageStore: store, proxyUrl: opened.url }),
  }, own);
  return { ...result, hosts };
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

module.exports = { KILL_GRACE_MS, REAP_DEADLINE_MS, launchWorker, runTestCommand, runPlainTestCommand, runInstallCommand, openPackages, checkLaunch, killTree, killRecorded, listProcesses };
