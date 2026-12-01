'use strict';
// A real Ctrl-C (#6384, Task 9): a real signal to a real process that runs the command, in a phase that blocks the event loop.
// A handler that is called directly cannot show whether the engine ever lets it run.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

const CHILD = path.join(__dirname, 'engine-signal-child.js');

// `late`: how long the test lets the child wait for the signal, as a busy machine does.
function signalled(t, where, { git = 'survives', signal = 'SIGINT', late = 0 } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'engine-signal-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const sentFile = path.join(dir, 'sent');
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [CHILD, where, git, sentFile], { env: { ...process.env, CT_TEST_SUITE_SLOT_HELD: '1' }, stdio: ['ignore', 'pipe', 'pipe'], timeout: 60000, killSignal: 'SIGKILL', windowsHide: true });
    let out = '';
    let err = '';
    let sent = false;
    child.stdout.on('data', (d) => { out += d; if (!sent && out.includes('ready\n')) { sent = true; setTimeout(() => { child.kill(signal); fs.writeFileSync(sentFile, ''); }, late); } });
    child.stderr.on('data', (d) => { err += d; });
    child.on('error', reject);
    child.on('close', (code) => {
      try { resolve({ status: code, sent, ...JSON.parse(out.trim().split('\n').pop()) }); } catch { reject(new Error(`no result (exit ${code}): ${out} ${err}`)); }
    });
  });
}

test('a closed standard output does not end the engine: the item goes on to its tested end and the lock is released', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'engine-closed-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const sentFile = path.join(dir, 'sent');
  const child = spawn(process.execPath, [CHILD, 'clone', 'closed', sentFile], { env: { ...process.env, CT_TEST_SUITE_SLOT_HELD: '1' }, stdio: ['ignore', 'pipe', 'pipe'], timeout: 60000, killSignal: 'SIGKILL', windowsHide: true });
  let err = '';
  let out = '';
  child.stderr.on('data', (d) => { err += d; });
  child.stdout.on('data', (d) => { out += d; if (out.includes('ready\n')) { child.stdout.destroy(); setTimeout(() => fs.writeFileSync(sentFile, ''), 100); } });
  const status = await new Promise((resolve, reject) => { child.on('error', reject); child.on('exit', resolve); });
  assert.ok(fs.existsSync(`${sentFile}.result`), `exit ${status}: ${err}`);
  const r = JSON.parse(fs.readFileSync(`${sentFile}.result`, 'utf8'));
  assert.deepStrictEqual([status, r.code, r.tested, r.lock], [0, 0, true, false], err);
});

const skip = process.platform === 'win32' ? 'the engine\'s signals are POSIX ones' : false;

for (const [name, where, git] of [
  ['during a clone that dies with it', 'clone', 'dies'],
  ['during a clone that survives it', 'clone', 'survives'],
  ['during a push that dies with it', 'push', 'dies'],
  ['during a push that survives it', 'push', 'survives'],
]) {
  test(`a real Ctrl-C ${name}: exit 130, no setup wait, nothing more is started, the lock is released`, { skip }, async (t) => {
    const r = await signalled(t, where, { git });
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

test('a real hangup is a stop like the others: exit 129, the lock is released, nothing more is started', { skip }, async (t) => {
  const r = await signalled(t, 'clone', { signal: 'SIGHUP' });
  assert.deepStrictEqual([r.sent, r.status, r.code], [true, 129, 129], JSON.stringify(r));
  assert.deepStrictEqual([r.launches, r.triedEight, r.lock, r.engine], [0, false, false, null]);
  assert.ok(!r.kinds.includes('waiting'));
});

test('a real termination signal between steps, seen when the last step of an item ends: the next item is not tried, exit 143', { skip }, async (t) => {
  const r = await signalled(t, 'test', { signal: 'SIGTERM', late: 2500 });
  assert.deepStrictEqual([r.sent, r.status], [true, 143], JSON.stringify(r));
  assert.strictEqual(r.tested, true, 'the step that ended is written');
  assert.strictEqual(r.triedEight, false);
  assert.strictEqual(r.lock, false);
});
