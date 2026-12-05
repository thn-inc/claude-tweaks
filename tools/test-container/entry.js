'use strict';

// The one process a test run starts inside the test container (#6645). It gives the run a private temp
// directory, runs the repository's test runner in its own process group, stops that whole group when its
// standard input closes, and prints one trailing line on stderr when the runner ended by itself:
//   ct-test-entry: {"cpu_s":<n|null>,"exit":<n>}
// `cpu_s` is this run's own process tree, read from /proc/self/stat (cutime + cstime, the CPU of the
// children this process waited for), never the container-wide cgroup file: several runs enter one
// container at once and that file counts them all. Orphans the init process (`--init`) reaped are not
// counted. `null` means /proc/self/stat was unreadable (a visible gap, not a made-up 0).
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

// Removes `{tmpRoot}/ct-run-{pid}-*` directories whose pid is no longer alive.
function sweep(tmpRoot) {
  let names;
  try { names = fs.readdirSync(tmpRoot); } catch (_) { return; }
  for (const name of names) {
    const m = RUN_DIR.exec(name);
    if (!m || isPidAlive(Number(m[1]))) continue;
    fs.rmSync(path.join(tmpRoot, name), { recursive: true, force: true });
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

  sweep(tmpRoot);
  const tmpDir = fs.mkdtempSync(path.join(tmpRoot, `ct-run-${process.pid}-`));
  const cleanup = () => fs.rmSync(tmpDir, { recursive: true, force: true });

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
      const after = childTicks();
      detach();
      cleanup();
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

module.exports = { main, readChildTicks, sweep };

if (require.main === module) {
  main(process.argv.slice(2)).then((code) => { process.exitCode = code; });
}
