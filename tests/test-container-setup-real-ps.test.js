'use strict';

// #6751: the test-container set-up case that reads a real `node entry.js` child's command line through the
// real `ps` — the engine's test sandbox refuses to start the setuid-root /bin/ps, so
// tests/sandbox-refused-suites.txt leaves this file out of the card's tests.affected. CI runs it. The body
// moved unchanged from test-container-setup.test.js.

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const { scratchDir } = require('./helpers/tmp-dir.js');
const { waitFor, pidAlive } = require('./helpers/fake-docker.js');
const { ENTRY_MARKER } = require('../tools/test-container/entry.js');
const { parseRuns } = require('../tools/test-container/setup.js');

const ENTRY = path.join(__dirname, '..', 'tools', 'test-container', 'entry.js');
const WIN32 = process.platform === 'win32';
const NO_SYMLINKS = WIN32 && 'symlinks and POSIX ps are not available on Windows';

test('a process started through the entry process is found by the marker', { skip: NO_SYMLINKS }, async () => {
  const cwd = scratchDir('ct-setup-fx-', { realpath: true });
  const tmp = scratchDir('ct-setup-tmp-', { realpath: true });
  fs.mkdirSync(path.join(cwd, 'tools'));
  fs.writeFileSync(path.join(cwd, 'tools', 'run-tests.js'), "require('fs').writeFileSync(process.env.FX_RUNNER_PID, String(process.pid)); setInterval(() => {}, 1000);\n");
  const pidFile = path.join(cwd, 'runner.pid');
  const child = spawn(process.execPath, [ENTRY], {
    cwd, env: { ...process.env, CT_TEST_ENTRY_TMP_ROOT: tmp, FX_RUNNER_PID: pidFile }, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true,
  });
  const exited = new Promise((resolve) => child.on('close', resolve));
  child.stdout.resume();
  child.stderr.resume();
  const readRunnerPid = () => { try { return Number(fs.readFileSync(pidFile, 'utf8')) || null; } catch (_) { return null; } };
  try {
    const args = await waitFor(() => {
      const r = spawnSync('ps', ['-o', 'args=', '-p', String(child.pid)], { encoding: 'utf8', windowsHide: true });
      return r.status === 0 && r.stdout.includes(ENTRY_MARKER) ? r.stdout.trim() : null;
    }, 10000);
    assert.ok(args, 'ps never showed the entry process');
    const ps = spawnSync('ps', ['-o', 'pid=,args=', '-p', String(child.pid)], { encoding: 'utf8', windowsHide: true });
    const runs = parseRuns(`PID COMMAND\n${ps.stdout.trim()}`, null);
    assert.deepStrictEqual(runs.map((r) => r.pid), [child.pid]);
  } finally {
    // Ending stdin makes entry kill its whole process group; SIGKILL of entry alone would orphan the runner.
    child.stdin.end();
    const closed = await Promise.race([exited, new Promise((r) => setTimeout(() => r(null), 10000))]);
    if (closed === null) try { child.kill('SIGKILL'); } catch (_) { /* gone */ }
    const runnerPid = await waitFor(readRunnerPid, 1000);
    if (runnerPid) {
      const gone = await waitFor(() => !pidAlive(runnerPid), 10000);
      if (!gone) try { process.kill(runnerPid, 'SIGKILL'); } catch (_) { /* gone */ }
      assert.ok(gone, 'the fixture runner outlived the entry process');
    }
  }
});
