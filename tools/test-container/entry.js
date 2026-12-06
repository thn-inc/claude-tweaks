'use strict';

// The one process a test run starts inside the test container (#6645). It gives the run a private temp
// directory, runs the repository's test runner in its own process group, stops that whole group when its
// standard input closes, and prints one trailing line on stderr when the runner ended by itself:
//   ct-test-entry: {"cpu_s":<n|null>,"exit":<n>}
// `cpu_s` is this run's own process tree, read from /proc/self/stat (cutime + cstime, the CPU of the
// children this process waited for), never the container-wide cgroup file: several runs enter one
// container at once and that file counts them all. Orphans the init process (`--init`) reaped are not
// counted; neither are processes that started their own process group, which the group kill cannot reach
// (fine under `docker run --rm`, a leak in a long-lived routed container). `null` means /proc/self/stat
// was unreadable (a visible gap, not a made-up 0).
// A runner killed by a signal entry did not send still "ended by itself": the line carries exit 128 + signal.
// When stdin closes in the same event-loop turn the runner exits, entry reports 137 (a stop), not the
// runner's code; read a 137 without the trailing line as a cut-off, never as a crash.
// A cleanup failure prints `ct-test-entry: could not remove <path>: <code>` (no braces) before the line.
// Maintainer tooling: nothing under tools/ ships; the checkout is mounted into the container.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { isPidAlive } = require('../../plugin/bin/lib/suite-slot');

const USER_HZ = 100; // fixed at 100 on Linux arm64 and x86
const RUN_DIR = /^ct-run-(\d+)-/;

// cutime + cstime in clock ticks, or null when /proc/self/stat is unreadable. The command name (field 2)
// may hold spaces, so fields are counted from the last ')': state is field 3, cutime 16, cstime 17.
function readChildTicks() {
  try {
    const stat = fs.readFileSync('/proc/self/stat', 'utf8');
    const f = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
    const ticks = Number(f[13]) + Number(f[14]);
    return Number.isFinite(ticks) ? ticks : null;
  } catch (_) {
    return null;
  }
}

// Removes a directory tree; a failure becomes a one-line warning (no braces, so it never reads as the
// contract line) and never decides the exit code or suppresses the trailing line.
function removeDir(dir, stderr) {
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch (err) {
    stderr.write(`ct-test-entry: could not remove ${dir}: ${err.code || err.message}\n`);
  }
}

// Removes `{tmpRoot}/ct-run-{pid}-*` directories whose pid is no longer alive.
function sweep(tmpRoot, stderr = process.stderr) {
  let names;
  try { names = fs.readdirSync(tmpRoot); } catch (_) { return; }
  for (const name of names) {
    const m = RUN_DIR.exec(name);
    if (!m || isPidAlive(Number(m[1]))) continue;
    removeDir(path.join(tmpRoot, name), stderr);
  }
}

// Resolves to the exit code.
function main(argv, deps = {}) {
  const cwd = deps.cwd || process.cwd();
  const env = deps.env || process.env;
  const stdin = deps.stdin || process.stdin;
  const stderr = deps.stderr || process.stderr;
  const childTicks = deps.childTicks || readChildTicks;
  const tmpRoot = deps.tmpRoot || env.CT_TEST_ENTRY_TMP_ROOT || '/tmp';

  sweep(tmpRoot, stderr);
  let tmpDir;
  try {
    tmpDir = fs.mkdtempSync(path.join(tmpRoot, `ct-run-${process.pid}-`));
  } catch (err) {
    stderr.write(`ct-test-entry: cannot create a temp directory under ${tmpRoot}: ${err.message}\n`);
    return Promise.resolve(1);
  }
  const cleanup = () => removeDir(tmpDir, stderr);

  return new Promise((resolve) => {
    const before = childTicks();
    const child = spawn(process.execPath, [path.join(cwd, 'tools', 'run-tests.js'), ...argv], {
      cwd,
      env: { ...env, CT_TEST_IN_CONTAINER: '1', TMPDIR: tmpDir },
      stdio: ['ignore', 'inherit', 'inherit'],
      detached: true,
      windowsHide: true,
    });

    let stopped = null; // the code to exit with once a stop (stdin close, signal) killed the group
    const onStdinEnd = () => stop(137);
    const onSigint = () => stop(130);
    const onSigterm = () => stop(143);

    function stop(code) {
      if (stopped !== null) return;
      stopped = code;
      try { process.kill(-child.pid, 'SIGKILL'); } catch (_) { /* group already gone */ }
    }

    function detach() {
      stdin.removeListener('end', onStdinEnd);
      stdin.removeListener('close', onStdinEnd);
      process.removeListener('SIGINT', onSigint);
      process.removeListener('SIGTERM', onSigterm);
      if (typeof stdin.pause === 'function') stdin.pause();
    }

    stdin.on('end', onStdinEnd);
    stdin.on('close', onStdinEnd);
    process.on('SIGINT', onSigint);
    process.on('SIGTERM', onSigterm);
    if (typeof stdin.resume === 'function') stdin.resume();

    child.on('error', (err) => {
      detach();
      cleanup();
      stderr.write(`ct-test-entry: cannot start the runner: ${err.message}\n`);
      resolve(127);
    });

    child.on('exit', (code, signal) => {
      detach();
      if (stopped === null) {
        // The group outlives its exited leader while any member remains: stop leftovers so nothing writes
        // after the trailing line and nothing outlives the run. ESRCH means none remain.
        try { process.kill(-child.pid, 'SIGKILL'); } catch (_) { /* none remain */ }
      }
      cleanup();
      const after = childTicks();
      if (stopped !== null) {
        resolve(stopped);
        return;
      }
      const exit = code === null ? 128 + (os.constants.signals[signal] || 0) : code;
      const cpu = before === null || after === null ? null : Math.round((after - before) / USER_HZ * 10) / 10;
      stderr.write(`ct-test-entry: ${JSON.stringify({ cpu_s: cpu, exit })}\n`);
      resolve(exit);
    });
  });
}

// A run inside the container is recognised by this path in its command line (setup.js's `parseRuns`).
const ENTRY_MARKER = 'tools/test-container/entry.js';

module.exports = { main, readChildTicks, sweep, ENTRY_MARKER };

if (require.main === module) {
  main(process.argv.slice(2)).then((code) => { process.exitCode = code; });
}
