'use strict';

// #6945 review: the lane-held CLI tests hold the spawned child's own pid so the engine's sandbox never needs ps,
// which leaves findHoldingEntry's climb over the real process list untested end to end. This case holds this
// test process and looks from a child it spawns, so the walk must read the real ps listing to climb from the
// child to its parent. The engine's test sandbox refuses to start the setuid-root ps, so
// tests/sandbox-refused-suites.txt leaves this file out of the card's tests.affected. CI runs it.

const test = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const { laneFixture } = require('../../helpers/lane-fixture');
const { findHoldingEntry } = require('../../../plugin/bin/lib/lane/queue');

const POSIX_ONLY = { skip: process.platform === 'win32' && 'the lane never starts on Windows' };

test('findHoldingEntry with no injected process list climbs the real ps listing from a child to the held parent', POSIX_ONLY, () => {
  const lane = laneFixture({ mode: 'holding' });
  const env = { ...process.env, ...lane.env };
  lane.holdCall({ shellPid: process.pid });
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore', windowsHide: true });
  try {
    const held = findHoldingEntry({ pid: child.pid, deps: { env } });
    assert.ok(held, 'the entry held under this process is found from its child');
    assert.strictEqual(held.shellPid, process.pid);
    // pid 1's chain never reaches this process, so a hit above came from the climb, not from any entry at all
    assert.strictEqual(findHoldingEntry({ pid: 1, deps: { env } }), null);
  } finally {
    child.kill();
  }
});
