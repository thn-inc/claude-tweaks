'use strict';

// #6945 (asked for by #6933): the case that calls claimShell and acquireShell with no listProcesses, so
// shell-claim lists processes through proc-read's real /bin/ps — the engine's test sandbox refuses to start the
// setuid-root ps, so tests/sandbox-refused-suites.txt leaves this file out of the card's tests.affected. CI
// runs it. The body moved unchanged from watcher.test.js.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { scratchDir } = require('../../helpers/tmp-dir');
const { claimShell, acquireShell, claimPath } = require('../../../plugin/bin/lib/lane/shell-claim');

const proc = (pid, ppid, command) => ({ pid, ppid, cpuMs: 0, command });
const NOW = new Date('2026-12-09T08:00:00.000Z');
const POSIX_ONLY = { skip: process.platform === 'win32' && 'the lane never starts on Windows' };

function world() {
  const claimsDir = path.join(scratchDir('lane-claims-'), 'claims');
  fs.mkdirSync(claimsDir, { recursive: true });
  const processes = [
    proc(100, 1, 'claude'), proc(201, 100, 'zsh -c eval echo hi'), proc(202, 100, 'zsh -c eval echo hi'),
    proc(301, 1, 'node /x/lane-watcher.js'), proc(302, 1, 'node /x/lane-watcher.js'), proc(303, 1, 'node /x/lane-watcher.js'),
  ];
  return { claimsDir, processes };
}

function seed(claimsDir, shellPid, body) {
  fs.writeFileSync(claimPath(claimsDir, shellPid), typeof body === 'string' ? body : JSON.stringify(body));
}

test('claimShell without listProcesses reads the real process list, never the caller\'s snapshot', POSIX_ONLY, () => {
  const { claimsDir, processes } = world();
  // a real process whose command line holds lane-watcher.js, absent from the caller's snapshot
  const child = require('node:child_process').spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)', 'lane-watcher.js'],
    { stdio: 'ignore', windowsHide: true });
  try {
    const body = JSON.stringify({ v: 1, watcherPid: child.pid, shellPid: 201, claimedAt: 'x' });
    seed(claimsDir, 201, body);
    assert.strictEqual(claimShell({ claimsDir, shellPid: 201, watcherPid: 301, processes, now: NOW }), false);
    assert.strictEqual(acquireShell({ sessionPid: 100, callText: 'echo hi', processes, claimsDir, watcherPid: 301, now: NOW }), 202);
    assert.strictEqual(fs.readFileSync(claimPath(claimsDir, 201), 'utf8'), body);
  } finally {
    child.kill();
  }
});
