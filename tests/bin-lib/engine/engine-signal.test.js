'use strict';
// A real Ctrl-C (#6384, Task 9): a real signal to a real process that runs the command, in a phase that blocks the event loop.
// A handler that is called directly cannot show whether the engine ever lets it run.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

const engine = require(path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'engine.js'));
const { world, cliDeps, cardText, goodIssue } = require('./engine-world');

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

test('a closed standard output does not end the engine: the item goes on to its reviewed end and the lock is released', async (t) => {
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
  assert.deepStrictEqual([status, r.code, r.reviewed, r.lock], [0, 0, true, false], err);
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
    assert.strictEqual(r.reviewed, false);
    assert.strictEqual(r.triedEight, false, 'the next item is not tried');
    assert.strictEqual(r.lock, false);
    assert.strictEqual(r.engine, null);
  });
}

test('a real Ctrl-C during the hub token wait of engine once: exit 130, the lock is released, no item is tried', { skip }, async (t) => {
  const r = await signalled(t, 'token');
  assert.strictEqual(r.sent, true);
  assert.deepStrictEqual([r.status, r.code], [130, 130], JSON.stringify(r));
  assert.strictEqual(r.lock, false, 'a sibling engine once must not hand its item to a dead process');
  assert.deepStrictEqual([r.launches, r.triedEight, r.kinds], [0, false, []]);
  assert.ok(r.lines.some((l) => l.includes('waiting for a GitHub token')), JSON.stringify(r.lines));
});

test('a real hangup is a stop like the others: exit 129, the lock is released, nothing more is started', { skip }, async (t) => {
  const r = await signalled(t, 'clone', { signal: 'SIGHUP' });
  assert.deepStrictEqual([r.sent, r.status, r.code], [true, 129, 129], JSON.stringify(r));
  assert.deepStrictEqual([r.launches, r.triedEight, r.lock, r.engine], [0, false, false, null]);
  assert.ok(!r.kinds.includes('waiting'));
});

test('a real hard kill leaves the lock and the claim; the next engine process takes them over and finishes the item', { skip }, async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'engine-killed-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const env = { ...process.env, CT_TEST_SUITE_SLOT_HELD: '1', ENGINE_TEST_KEEP: path.join(dir, 'kept.json') };
  const child = spawn(process.execPath, [CHILD, 'push', 'survives', path.join(dir, 'sent')], { env, stdio: ['ignore', 'pipe', 'pipe'], timeout: 60000, killSignal: 'SIGKILL', windowsHide: true });
  child.stdout.on('data', (d) => { if (String(d).includes('ready')) child.kill('SIGKILL'); });
  const signal = await new Promise((resolve, reject) => { child.on('error', reject); child.on('exit', (code, s) => resolve(s)); });
  assert.strictEqual(signal, 'SIGKILL');
  const kept = JSON.parse(fs.readFileSync(env.ENGINE_TEST_KEEP, 'utf8'));
  t.after(() => fs.rmSync(kept.root, { recursive: true, force: true }));
  const lockOwner = JSON.parse(fs.readFileSync(path.join(kept.dir, 'lock'), 'utf8'));
  assert.strictEqual(lockOwner.pid, child.pid, 'the dead engine\'s lock is still there');
  // the next engine, in this process: over the folder and the remote the dead one left, with the engine's own liveness check
  const w = world(t);
  for (const name of ['engine', 'remote.git']) {
    fs.rmSync(path.join(w.root, name), { recursive: true, force: true });
    fs.cpSync(path.join(kept.root, name), path.join(w.root, name), { recursive: true });
  }
  w.issues.set(8, goodIssue({ number: 8, title: 'Another thing' }));
  w.queue.push({ act: ({ workDir }) => fs.appendFileSync(path.join(workDir, 'src', 'a.js'), '// eight\n'), card: cardText('done') });
  const { deps, out } = cliDeps(w, { pid: process.pid, alive: engine.realDeps.alive });
  assert.strictEqual(await engine.run(['once'], deps), 0, out.join(''));
  assert.deepStrictEqual([w.cp().reviewed, w.cp().roundTrips], [true, 0]);
  assert.deepStrictEqual(w.launches.map((l) => l.name), ['build-8-1'], 'the Build that had passed was not run again');
  assert.ok(!fs.existsSync(path.join(w.dir, 'lock')));
});

test('a real termination signal between steps, seen when the last step of an item ends: the next item is not tried, exit 143', { skip }, async (t) => {
  const r = await signalled(t, 'review', { signal: 'SIGTERM', late: 2500 });
  assert.deepStrictEqual([r.sent, r.status], [true, 143], JSON.stringify(r));
  // the reviewer's end is written; its routing is left for the next run
  assert.deepStrictEqual(r.last, { station: 'review', step: 'read', try: 1 }, 'the step that ended is written');
  assert.strictEqual(r.triedEight, false);
  assert.strictEqual(r.lock, false);
});
