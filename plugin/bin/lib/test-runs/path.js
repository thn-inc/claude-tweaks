'use strict';

// The test path (#6629): what `ct-test-run -- <command>` does between reading the checkout's
// `testRuns` declaration and writing the cost line. Order: declaration -> not-declared answer ->
// HELD bypass -> classify (+ slow-file demotion, reason line) -> lane answer (holding, no limit: look up
// to 1 s) -> suite slot in the run's lane -> lane (limit set: after the slot) ->
// worker bound -> start the command -> run line -> row (the weights table's declared row) -> release.
//
// Exports shared with verify.js's gate (Task 6), all free of process-global state:
//   gatherInputs({ root, git, fs, commonDir, nowMs, readLines }) -> { testRuns, testFiles, exists, costLines }
//   planDeclared({ words, root, cwd, testRuns, testFiles, exists, costLines, nowMs }) -> plan | null
//   commandLine(entry, rest, bound), quoteWord(word), childEnv(baseEnv, { entryName, bound, workerEnv })
// plus runTestPath({ words, deps }) -> Promise<exit code>, which test-run.js drives.
//
// Output: the path prints nothing after the runner. Its own lines (reason, wait, unslotted) go to
// stderr before the runner starts; a not-started answer goes to stdout and ends with the
// `nothing ran (exit 2)` line. The cost line is written, never printed.
//
// Signals: while waiting for a slot the path registers no listener of its own, so a signal during
// the synchronous wait ends the process by the default action (no child, no run line; the ticket
// is reaped later by pid liveness, as suite-slot.js documents). Its own SIGINT/SIGTERM/SIGHUP
// listeners are registered right after holdSlot returns (or times out), before the child starts,
// so holdSlot's handler is never the last listener and never exits; they forward the signal to
// the child and record 128 + n. On POSIX the child leads its own process group and the group gets
// the signal, so the shell, its subshell and the runner stop together; on win32, or when the group
// kill throws, the signal goes to the child alone. SIGINT, SIGTERM, SIGHUP and (POSIX only) SIGQUIT
// are forwarded.
//
// Quoting: typed words are quoted for a POSIX shell (quoteWord). The child runs through the
// platform shell (`shell: true`), so on win32 (cmd.exe) a typed argument that holds a space or
// another shell character is not supported; plain words (`SAFE_WORD`) pass unchanged everywhere.
//
// holdSlot gets a private copy of the caller's env, never process.env.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { readTestRuns, splitWords, matchCommand } = require('./declared');
const { classify, laneOf, demoteSlow } = require('./classify');
const { globToRegExp } = require('../issues/blast-radius');
const { lstatType, canonicalRealpath } = require('../path-guard');
const { prepare, collect } = require('../test-cost/measure');
const { finishRun, removeActiveRuns } = require('../test-cost/process-starts');
const { workerCap } = require('../verify/slot');
const { laneMode, laneHoldsCall, ownCallName, takeLaneAfterSlot, writeDeclaredRow } = require('./lane');

const DAY_MS = 86400000;
const SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP'];
const POSIX_ONLY_SIGNALS = ['SIGQUIT'];
const NOTHING_RAN = 'test-run: nothing ran (exit 2).\n';
const SAFE_WORD = /^[A-Za-z0-9_/.=:,+@%^-]+$/;

function quoteWord(word) {
  const w = String(word);
  return SAFE_WORD.test(w) ? w : `'${w.replace(/'/g, "'\\''")}'`;
}

function dayOf(ms) {
  return new Date(ms).toISOString().slice(0, 10);
}

function toPosix(p) {
  return String(p).replace(/\\/g, '/');
}

// The declaration, the root-relative test file list, the path-guard `exists`, and the two-day cost-log window.
// A caller that already read the declaration passes it as `testRuns`.
// `git(args)` runs git and returns stdout (throws on failure). `testFiles` is [] unless a declaration is in force, and null when `git ls-files` failed.
function gatherInputs({ root, git, fs: fsImpl = fs, commonDir, nowMs, readLines, testRuns: preRead = null }) {
  const testRuns = preRead || readTestRuns(root, { fs: fsImpl });
  let testFiles = [];
  if (testRuns.status === 'declared') {
    let out = null;
    try {
      out = String(git(['-C', root, 'ls-files', '--cached', '--others', '--exclude-standard', '-z']));
    } catch (_err) {
      out = null;
    }
    if (out === null) {
      testFiles = null;
    } else {
      const globs = (testRuns.files || []).map((g) => globToRegExp(g));
      testFiles = [...new Set(out.split('\0').filter(Boolean).map(toPosix))].filter((f) => globs.some((re) => re.test(f)));
    }
  }
  const exists = (rel) => {
    const t = lstatType(path.join(root, rel)).type;
    if (t === 'file') return 'file';
    return t === 'directory' ? 'dir' : null;
  };
  // The cost-log window is read only when a declaration is in force: nothing else consults it.
  let costLines = null;
  if (testRuns.status === 'declared') {
    try {
      costLines = readLines(commonDir, { from: dayOf(nowMs - 2 * DAY_MS), to: dayOf(nowMs) });
    } catch (_err) {
      costLines = null;
    }
  }
  return { testRuns, testFiles, exists, costLines };
}

// The declared command the words match, classified: { entry, rest, scope, files, reason, lane }, or null.
function planDeclared({ words, root, cwd, testRuns, testFiles, exists, costLines, nowMs }) {
  if (!testRuns || testRuns.status !== 'declared') return null;
  const entry = matchCommand(testRuns.commands, words);
  if (!entry) return null;
  const rest = words.slice(splitWords(entry.run).length);
  if (testFiles === null) {
    return {
      entry, rest, scope: 'unknown', files: [], lane: laneOf('unknown'),
      reason: 'test-run: subset lane: the test files could not be listed (git ls-files failed).',
    };
  }
  let cwdRel = toPosix(path.relative(root, cwd));
  if (cwdRel === '..' || cwdRel.startsWith('../') || path.isAbsolute(cwdRel)) cwdRel = '';
  let result = classify({ words: rest, entry, testFiles, exists, cwdRel, root });
  result = demoteSlow({ result, lines: costLines, nowMs });
  return {
    entry, rest, scope: result.scope, files: result.files, reason: result.reason, lane: laneOf(result.scope),
  };
}

// The classification fields of a run line, shared by the typed path and the gate so a new field lands in both.
function classificationFields(plan, { lane, workers }) {
  return {
    scope: plan.scope,
    fileCount: plan.files.length,
    ...(plan.scope === 'quick' ? { files: plan.files } : {}),
    lane,
    workers,
  };
}

// With `via`: its text with {workers} filled, then the typed arguments after the declared `run`. Without: every typed word.
function commandLine(entry, rest, bound) {
  const tail = rest.map(quoteWord);
  if (typeof entry.via === 'string' && entry.via !== '') {
    return [entry.via.replaceAll('{workers}', String(bound)), ...tail].join(' ');
  }
  return [...splitWords(entry.run).map(quoteWord), ...tail].join(' ');
}

// A new env: the base plus HELD, the entry name, CT_TEST_WORKERS and every workerEnv name, each only when the base lacks it.
function childEnv(baseEnv, { entryName, bound, workerEnv }) {
  const env = { ...baseEnv };
  const setDefault = (key, value) => {
    if (env[key] === undefined) env[key] = value;
  };
  setDefault('CT_TEST_SUITE_SLOT_HELD', '1');
  setDefault('CT_TEST_RUN_ENTRY', entryName);
  setDefault('CT_TEST_WORKERS', String(bound));
  for (const name of workerEnv || []) setDefault(name, String(bound));
  return env;
}

function tryGit(git, args) {
  try {
    const out = String(git(args)).trim();
    return out === '' ? null : out;
  } catch (_err) {
    return null;
  }
}

// Starts `command` with inherited stdio and returns { code, spawnError, forwarded }; listeners are
// registered before the start and always removed. Forwards SIGINT/SIGTERM/SIGHUP (and SIGQUIT off
// win32) to the child.
// On POSIX the child leads its own process group and a signal goes to the whole group, so the
// `( ... )` subshell and the runner stop with the shell; elsewhere, or when the group kill throws
// (ESRCH), the signal goes to the child alone.
function runChild({
  command, cwd, env, spawn, proc, onSpawnError, platform = process.platform, killGroup = process.kill,
}) {
  const grouped = platform !== 'win32';
  return new Promise((resolve) => {
    let forwarded = null;
    let child = null;
    const listeners = (grouped ? [...SIGNALS, ...POSIX_ONLY_SIGNALS] : SIGNALS).map((sig) => {
      const fn = () => {
        forwarded = sig;
        if (!child) return;
        try {
          if (grouped && child.pid) killGroup(-child.pid, sig);
          else child.kill(sig);
        } catch (_err) {
          try { child.kill(sig); } catch (_e) { /* the child is already gone */ }
        }
      };
      proc.on(sig, fn);
      return [sig, fn];
    });
    const finish = (value) => {
      for (const [sig, fn] of listeners) proc.removeListener(sig, fn);
      resolve({ ...value, forwarded });
    };
    try {
      child = spawn(command, {
        shell: true, stdio: 'inherit', cwd, env, windowsHide: true, detached: grouped,
      });
    } catch (err) {
      onSpawnError(err);
      finish({ code: 127, spawnError: true });
      return;
    }
    let done = false;
    child.on('error', (err) => {
      if (done) return;
      done = true;
      onSpawnError(err);
      finish({ code: 127, spawnError: true });
    });
    child.on('exit', (code, signal) => {
      if (done) return;
      done = true;
      let exitCode = code;
      if (code === null || code === undefined) exitCode = 128 + (os.constants.signals[signal] || 0);
      finish({ code: exitCode, spawnError: false, signal });
    });
  });
}

function notDeclaredLines(root, testRuns, words) {
  if (testRuns && testRuns.status === 'invalid') {
    const first = (testRuns.errors && testRuns.errors[0]) || 'unreadable';
    return `test-run: testRuns in ${root}'s verify-scope.json is invalid — ${first}.\n${NOTHING_RAN}`;
  }
  const typed = words.join(' ').slice(0, 200);
  return `test-run: \`${typed}\` is not a declared test command in ${root} (testRuns in its verify-scope.json).\n${NOTHING_RAN}`;
}

async function runTestPath({ words, deps }) {
  const cwd = deps.cwd();
  const env = deps.env;
  const proc = deps.proc;
  const fsImpl = deps.fs || fs;
  const nowMs = deps.now();
  const rootOut = tryGit(deps.git, ['rev-parse', '--show-toplevel']);
  const root = rootOut === null ? null : canonicalRealpath(path.resolve(cwd, rootOut));
  const commonOut = root === null ? null : tryGit(deps.git, ['rev-parse', '--git-common-dir']);
  const commonDir = commonOut === null ? null : path.resolve(cwd, commonOut);
  const command = words.join(' ');

  // The declaration alone decides the held-slot bypass, so the file list and the cost log are read
  // after it.
  const declared = root === null ? { status: 'no-declaration' } : readTestRuns(root, { fs: fsImpl });
  const matched = declared.status === 'declared' && matchCommand(declared.commands, words) !== null;

  // A parent already holds a slot: run the typed words as typed, no slot, no bound, no line.
  if (matched && env.CT_TEST_SUITE_SLOT_HELD === '1') {
    const typed = words.map(quoteWord).join(' ');
    const result = await runChild({
      command: typed, cwd, env, spawn: deps.spawn, proc, onSpawnError: (err) => deps.stderr(`test-run: could not start the command — ${err.message}\n`),
    });
    return result.forwarded ? 128 + os.constants.signals[result.forwarded] : result.code;
  }

  const inputs = root === null
    ? { testRuns: declared, testFiles: [], exists: () => null, costLines: null }
    : gatherInputs({
      root, git: deps.git, fs: fsImpl, commonDir, nowMs, readLines: deps.readLines, testRuns: declared,
    });
  const plan = root === null ? null : planDeclared({
    words, root, cwd: canonicalRealpath(cwd), ...inputs, nowMs,
  });

  if (plan === null) {
    deps.stdout(notDeclaredLines(root === null ? cwd : root, inputs.testRuns, words));
    if (root !== null) {
      deps.appendRunLine(commonDir, {
        tool: 'test-run', event: 'answer', answer: 'not-declared', command,
      }, { worktree: root, now: deps.now });
    }
    return 2;
  }

  if (plan.reason) deps.stderr(`${plan.reason}\n`);

  const resolved = deps.resolveSlots({ root });
  const { slots, source } = resolved;
  // A deps.resolveSlots without the field keeps today's slot. The lane answer is computed before holdSlot, so the
  // look (up to 1 s) happens once and only for a holding lane and a repository with no limit.
  const limitSet = resolved.limitSet !== false;
  const laneDeps = { now: deps.now, ...(deps.laneDeps || {}) };
  const mode = laneMode({ env, deps: laneDeps });
  const holding = laneHoldsCall({ pid: proc.pid, env, limitSet, mode, deps: laneDeps });
  const fileCount = plan.files.length;
  const limit = deps.quickWaitMs;
  const privateEnv = { ...env };
  let held;
  try {
    held = deps.holdSlot({
      lane: plan.lane,
      slots,
      source,
      files: fileCount > 0 ? fileCount : null,
      tool: 'test-run',
      maxWaitMs: plan.lane === 'quick' ? limit : null,
      env: privateEnv,
      beforeRelease: () => removeActiveRuns(),
      cores: deps.cores,
      proc,
      cwd,
      limitSet,
      laneHolds: () => holding !== null,
      log: (line) => deps.stderr(`${line}\n`),
    });
  } catch (err) {
    deps.stdout(`test-run: ${err && err.message ? err.message : String(err)}\n${NOTHING_RAN}`);
    return 2;
  }

  const bound = workerCap(deps.cores, slots);
  if (held && held.timedOut) {
    deps.stderr(`test-run: quick lane full, started without a slot after ${Math.round(limit / 1000)} s.\n`);
    deps.appendUnslotted({
      dir: path.join(held.base, 'waits'),
      lane: plan.lane,
      limit: slots,
      maxWaitMs: limit,
      files: fileCount > 0 ? fileCount : null,
      pattern: false,
      tool: 'test-run',
      pid: proc.pid,
      cwd,
      queuedAtMs: held.queuedAtMs,
      waitedMs: held.waitedMs,
      now: deps.now,
      warn: (line) => deps.stderr(`${line}\n`),
    });
  }

  // A repository that set a limit takes the lane after its slot; the entry is removed, and one lane run line written,
  // when the run ends (the finally below), a signalled run included.
  const name = ownCallName({ cwd, words: ['ct-test-run', '--', ...words] });
  const laneHold = limitSet && mode !== 'off' && held
    ? takeLaneAfterSlot({ cwd, name, weight: bound, mode, env, deps: { ...laneDeps, proc } })
    : null;

  let code = 1;
  let wallMs = 0;
  let cpuMs = 0;
  let timesDir = null;
  let prepared = null;
  let collected = false;
  try {
    const line = commandLine(plan.entry, plan.rest, bound);
    // A private directory: a predictable name directly in a shared tmpdir could be a planted symlink the
    // wrapper's `>` redirect would write through. Without one, the run starts unmeasured.
    try { timesDir = fsImpl.mkdtempSync(path.join(os.tmpdir(), 'ct-test-run-')); } catch (_err) { timesDir = null; }
    const baseEnv = childEnv(privateEnv, { entryName: 'test-run', bound, workerEnv: inputs.testRuns.workerEnv });
    prepared = timesDir
      ? prepare(line, {
        timesFile: path.join(timesDir, 'times'),
        env: baseEnv,
        files: (inputs.testFiles || []).map((f) => path.join(root, f)),
        root,
        enabled: deps.counterEnabled,
      })
      : { unavailable: 'no temp dir' };
    const startMs = deps.now();
    const result = await runChild({
      command: prepared.command || line,
      cwd,
      env: prepared.env || baseEnv,
      spawn: deps.spawn,
      proc,
      onSpawnError: (err) => deps.stderr(`test-run: could not start the command — ${err.message}\n`),
    });
    wallMs = deps.now() - startMs;
    code = result.forwarded ? 128 + os.constants.signals[result.forwarded] : result.code;
    collected = true;
    const cost = collect(prepared, {
      exitCode: result.signal ? null : result.code,
      spawnError: result.spawnError,
      readFile: (p) => fsImpl.readFileSync(p, 'utf8'),
    });
    const usable = cost && !cost.unavailable ? cost : null;
    cpuMs = usable ? (usable.cpuUserMs ?? 0) + (usable.cpuSystemMs ?? 0) : 0;
    if (commonDir !== null) {
      deps.appendRunLine(commonDir, {
        tool: 'test-run',
        event: 'run',
        build: deps.build() ?? null,
        command,
        ...classificationFields(plan, { lane: plan.lane, workers: bound }),
        wallMs,
        cpuUserMs: usable ? usable.cpuUserMs : null,
        cpuSystemMs: usable ? usable.cpuSystemMs : null,
        processStarts: usable && usable.processStarts !== undefined ? usable.processStarts : null,
        exitCode: code,
        ...(usable && usable.perFile ? { perFile: usable.perFile } : {}),
      }, { worktree: root, now: deps.now });
    }
    writeDeclaredRow({
      cwd, name, workers: bound,
      costLine: {
        wallMs, cpuUserMs: usable ? usable.cpuUserMs : null, cpuSystemMs: usable ? usable.cpuSystemMs : null, exitCode: code,
      },
      takesLaneItself: limitSet, mode, env, deps: laneDeps,
    });
  } finally {
    // The counter's run folder goes when the run ended before `collect` (a throw from the child run).
    if (prepared && prepared.run && !collected) finishRun(prepared.run);
    if (timesDir) { try { fsImpl.rmSync(timesDir, { recursive: true, force: true }); } catch (_err) { /* best effort */ } }
    if (laneHold) laneHold.release({ wallMs, cpuMs });
    if (held) held.release();
  }
  return code;
}

module.exports = {
  runTestPath, planDeclared, gatherInputs, classificationFields, commandLine, quoteWord, childEnv, NOTHING_RAN,
};
