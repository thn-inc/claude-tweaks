'use strict';
// A real Ctrl-C (#6384, Task 9): a real signal to a real process that runs the command, in a phase that blocks the event loop.
// A handler that is called directly cannot show whether the engine ever lets it run.
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const { spawn } = require('node:child_process');

const CHILD = path.join(__dirname, 'engine-signal-child.js');

function signalled(where, git = 'survives', signal = 'SIGINT') {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [CHILD, where, git], { env: { ...process.env, CT_TEST_SUITE_SLOT_HELD: '1' }, stdio: ['ignore', 'pipe', 'pipe'], timeout: 60000, killSignal: 'SIGKILL', windowsHide: true });
    let out = '';
    let err = '';
    let sent = false;
    child.stdout.on('data', (d) => { out += d; if (!sent && out.includes('ready\n')) { sent = true; child.kill(signal); } });
    child.stderr.on('data', (d) => { err += d; });
    child.on('error', reject);
    child.on('close', (code) => {
      try { resolve({ status: code, sent, ...JSON.parse(out.trim().split('\n').pop()) }); } catch { reject(new Error(`no result (exit ${code}): ${out} ${err}`)); }
    });
  });
}

const skip = process.platform === 'win32' ? 'the engine\'s signals are POSIX ones' : false;

for (const [name, where, git] of [
  ['during a clone that dies with it', 'clone', 'dies'],
  ['during a clone that survives it', 'clone', 'survives'],
  ['during a push that dies with it', 'push', 'dies'],
  ['during a push that survives it', 'push', 'survives'],
]) {
  test(`a real Ctrl-C ${name}: exit 130, no setup wait, nothing more is started, the lock is released`, { skip }, async () => {
    const r = await signalled(where, git);
    assert.strictEqual(r.sent, true);
    assert.deepStrictEqual([r.status, r.code], [130, 130], JSON.stringify(r));
    assert.ok(!r.kinds.includes('waiting'), JSON.stringify(r.lines));
    assert.strictEqual(r.launches, where === 'clone' ? 0 : 1);
    assert.strictEqual(r.tested, false);
    assert.strictEqual(r.triedEight, false, 'the next item is not tried');
    assert.strictEqual(r.lock, false);
    assert.strictEqual(r.engine, null);
  });
}

test('a real termination signal between steps, seen when the last step of an item ends: the next item is not tried, exit 143', { skip }, async () => {
  const r = await signalled('test', 'survives', 'SIGTERM');
  assert.deepStrictEqual([r.sent, r.status], [true, 143], JSON.stringify(r));
  assert.strictEqual(r.tested, true, 'the step that ended is written');
  assert.strictEqual(r.triedEight, false);
  assert.strictEqual(r.lock, false);
});
