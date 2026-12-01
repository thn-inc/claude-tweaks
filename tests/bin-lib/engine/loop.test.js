'use strict';
// The engine's loop (#6393, Run the loop): the liveness file every engine process touches every 30 seconds, and what reads its age.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const LIB = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib');
const liveness = require(path.join(LIB, 'engine', 'liveness'));
const lock = require(path.join(LIB, 'engine', 'lock'));

function tmpDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'engine-loop-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
const mtime = (dir) => fs.statSync(path.join(dir, liveness.LIVENESS_FILE)).mtimeMs;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test('AC4.1: startLiveness touches at once and schedules a touch every 30 seconds; a touch writes no event', (t) => {
  const dir = tmpDir(t);
  let at = Date.parse('2026-12-01T10:00:00.000Z');
  const calls = [];
  const cancel = () => {};
  const stop = liveness.startLiveness({ dir, now: () => new Date(at), every: (ms, fn) => { calls.push({ ms, fn }); return cancel; } });
  assert.strictEqual(stop, cancel);
  assert.strictEqual(calls.length, 1);
  assert.strictEqual(calls[0].ms, 30000);
  assert.strictEqual(mtime(dir), at);
  at += 30000;
  calls[0].fn();
  assert.strictEqual(mtime(dir), at);
  assert.strictEqual(fs.existsSync(path.join(dir, 'events.jsonl')), false);
});

test('touch never throws: a dir that does not exist returns false', (t) => {
  const dir = path.join(tmpDir(t), 'missing', 'deeper');
  assert.strictEqual(liveness.touch({ dir, now: () => new Date() }), false);
  assert.strictEqual(liveness.lastTouch(dir), null);
});

test('the default liveness timer keeps touching while the main thread is blocked', async (t) => {
  const dir = tmpDir(t);
  const stop = liveness.startLiveness({ dir, now: () => new Date(), ms: 50 });
  t.after(() => stop());
  const began = Date.now();
  while (Date.now() - began < 400) { /* a synchronous chain, as the engine's execFileSync calls are */ }
  // read before the first await: only another thread can have touched the file while this one was blocked
  assert.ok(mtime(dir) > began, 'the file was touched while the main thread was blocked');
  stop();
  await sleep(300);
  const frozen = mtime(dir);
  await sleep(300);
  assert.strictEqual(mtime(dir), frozen, 'the worker is gone: the mtime stops advancing');
});

// A Worker that fails in the given way: it emits the event on the next tick, as a real one would.
const failingWorker = (event, ...args) => class {
  constructor() { this.terminated = false; this.handlers = {}; setImmediate(() => (this.handlers[event] || []).forEach((h) => h(...args))); }
  unref() {}
  on(name, fn) { (this.handlers[name] = this.handlers[name] || []).push(fn); }
  terminate() { this.terminated = true; return Promise.resolve(); }
};

for (const [event, args] of [['error', [new Error('boom')]], ['exit', [1]]]) {
  test(`a worker that emits '${event}' leaves the touches to a main-thread timer; cancel stops them`, async (t) => {
    const dir = tmpDir(t);
    const stop = liveness.startLiveness({ dir, now: () => new Date(), ms: 30, Worker: failingWorker(event, ...args) });
    t.after(() => stop());
    fs.rmSync(path.join(dir, liveness.LIVENESS_FILE));
    let back = false;
    for (let i = 0; i < 40 && !back; i++) { // up to 2 s
      if (fs.existsSync(path.join(dir, liveness.LIVENESS_FILE))) back = true; else await sleep(25);
    }
    assert.ok(back, 'the main-thread timer touched the file again');
    stop();
    await sleep(100);
    const frozen = mtime(dir);
    await sleep(150);
    assert.strictEqual(mtime(dir), frozen, 'cancel stopped the fallback');
  });
}

test('engineRunning gives silentSince only when the file is stale or no engine runs', (t) => {
  const dir = tmpDir(t);
  const now = () => new Date('2026-12-01T10:10:00.000Z');
  assert.ok(lock.acquire({ dir, pid: 777, bootId: 'boot-A', alive: () => false, now }).held);
  const alive = () => true;
  const touchAt = (iso) => { const d = new Date(iso); liveness.touch({ dir, now: () => d }); };

  touchAt('2026-12-01T10:09:50.000Z');
  assert.strictEqual(liveness.engineRunning({ dir, bootId: 'boot-A', alive, now }).silentSince, null, 'running and fresh');

  touchAt('2026-12-01T10:07:00.000Z');
  const stale = liveness.engineRunning({ dir, bootId: 'boot-A', alive, now });
  assert.strictEqual(stale.running, true);
  assert.strictEqual(stale.silentSince, '2026-12-01T10:07:00.000Z', 'running, touched 3 minutes ago');
  assert.strictEqual(liveness.engineRunning({ dir, bootId: 'boot-A', alive }).silentSince, null, 'no now given');

  const dead = liveness.engineRunning({ dir, bootId: 'boot-A', alive: () => false, now });
  assert.strictEqual(dead.running, false);
  assert.strictEqual(dead.silentSince, '2026-12-01T10:07:00.000Z', 'not running, file present');
});
