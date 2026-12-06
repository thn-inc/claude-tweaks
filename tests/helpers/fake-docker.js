'use strict';
// A fake `docker` executable for the real-process tests of the test container (#6645).
//
// The script is a node program that answers the few subcommands `tools/test-container.js` and
// `tools/test-container/image.js` use, so a test can run the real code against it with no Docker. It is a
// PATH stub like the `git`/`gh` ones in path-stub.js, so it skips on win32 (STUB_SKIP, the same value).
//
// Behavior, set by environment variables of the process that runs it:
//   images, rmi         exit 0, no output
//   image inspect       exit 1 ("No such image"), so a caller takes its build path
//   build               stdout "fake-build-stdout", stderr "step 1" then "last-line-marker", exit
//                       FAKE_BUILD_EXIT (default 0); with FAKE_BUILD_STDERR_E=N, stderr is instead N
//                       two-byte characters ("é") and a newline, to test a byte-bounded stderr tail;
//                       with FAKE_BUILD_PID it first writes its pid there, and with FAKE_BUILD_HANG_MS=N
//                       it stays alive N ms before producing its output and exiting; with
//                       FAKE_BUILD_WAIT_FILE it instead stays alive until that file exists (polled every
//                       25 ms), then produces its output and exits as usual, or after 20000 ms
//                       prints "fake-docker: FAKE_BUILD_WAIT_FILE never appeared" on stderr and exits 3
//   info                prints "NCPU=8 Mem=25159757824", exit 0
//   inspect, top        exit 1 (no such container; inspect also prints "Error response from daemon: No such container")
//   run -d              prints a 64-hex container id and exits 0 at once (the set-up step's detached start)
//   run                 (without -d) writes its pid to FAKE_DOCKER_PID, then waits: when its standard input reaches
//                       end-of-input it writes "eof" to FAKE_DOCKER_RESULT and exits 0; after
//                       FAKE_DOCKER_RUN_MS (default 15000) it writes "timeout" and exits 0
//   every call          appends its argv as one JSON line to FAKE_DOCKER_LOG when that is set
// installFakeDocker() puts the stub first on this process's PATH and returns the restore function;
// writeFakeDockerDir() writes it without touching process.env.PATH and returns { envPath, remove }.

const { installStub, writeStubDir, STUB_SKIP, STUB_SKIP_REASON } = require('./path-stub');

const SCRIPT = `#!/usr/bin/env node
const fs = require('fs');
const argv = process.argv.slice(2);
if (process.env.FAKE_DOCKER_LOG) fs.appendFileSync(process.env.FAKE_DOCKER_LOG, JSON.stringify(argv) + '\\n');
const cmd = argv[0];
if (cmd === 'image') {
  process.stderr.write('Error: No such image\\n');
  process.exit(1);
} else if (cmd === 'build') {
  if (process.env.FAKE_BUILD_PID) fs.writeFileSync(process.env.FAKE_BUILD_PID, String(process.pid));
  const finish = () => {
    process.stdout.write('fake-build-stdout\\n');
    if (process.env.FAKE_BUILD_STDERR_E) process.stderr.write('\\u00e9'.repeat(Number(process.env.FAKE_BUILD_STDERR_E)) + '\\n');
    else process.stderr.write('step 1\\nlast-line-marker\\n');
    process.exit(Number(process.env.FAKE_BUILD_EXIT || 0));
  };
  if (process.env.FAKE_BUILD_WAIT_FILE) {
    const started = Date.now();
    const poll = setInterval(() => {
      if (fs.existsSync(process.env.FAKE_BUILD_WAIT_FILE)) { clearInterval(poll); finish(); }
      else if (Date.now() - started > 20000) {
        clearInterval(poll);
        process.stderr.write('fake-docker: FAKE_BUILD_WAIT_FILE never appeared\\n');
        process.exit(3);
      }
    }, 25);
  } else if (process.env.FAKE_BUILD_HANG_MS) setTimeout(finish, Number(process.env.FAKE_BUILD_HANG_MS));
  else finish();
} else if (cmd === 'info') {
  process.stdout.write('NCPU=8 Mem=25159757824\\n');
} else if (cmd === 'inspect') {
  process.stderr.write('Error response from daemon: No such container\\n');
  process.exit(1);
} else if (cmd === 'top') {
  process.exit(1);
} else if (cmd === 'run' && argv.includes('-d')) {
  process.stdout.write('0123456789abcdef'.repeat(4) + '\\n');
} else if (cmd === 'run') {
  fs.writeFileSync(process.env.FAKE_DOCKER_PID, String(process.pid));
  let settled = false;
  const done = (why) => {
    if (settled) return;
    settled = true;
    clearTimeout(timer);
    fs.writeFileSync(process.env.FAKE_DOCKER_RESULT, why);
    process.exit(0);
  };
  const timer = setTimeout(() => done('timeout'), Number(process.env.FAKE_DOCKER_RUN_MS || 15000));
  process.stdin.on('data', () => {});
  process.stdin.on('end', () => done('eof'));
  process.stdin.resume();
} else {
  process.exit(0);
}
`;

function installFakeDocker() {
  return installStub('docker', SCRIPT);
}

function writeFakeDockerDir() {
  return writeStubDir('docker', SCRIPT);
}

// Polls `fn` every 25 ms until it returns a truthy value (returned) or `ms` pass (null).
async function waitFor(fn, ms) {
  const end = Date.now() + ms;
  for (;;) {
    const v = fn();
    if (v) return v;
    if (Date.now() > end) return null;
    await new Promise((r) => setTimeout(r, 25));
  }
}

function pidAlive(pid) {
  try { process.kill(pid, 0); return true; } catch (_) { return false; }
}

module.exports = { installFakeDocker, writeFakeDockerDir, waitFor, pidAlive, STUB_SKIP, STUB_SKIP_REASON };
