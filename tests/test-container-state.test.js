'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { scratchDir } = require('./helpers/tmp-dir');
const state = require('../tools/test-container-state');

const { paths, readState, writeState, readLockOwner, withSetupLock } = state;

function dirFor() {
  return scratchDir('ct-state-', { realpath: true });
}

function writeLock(dir, content) {
  fs.writeFileSync(paths(dir).lock, typeof content === 'string' ? content : JSON.stringify(content));
}

test('stateDir reads CT_TEST_CONTAINER_STATE_DIR and falls back to ~/.claude-tweaks/test-container', () => {
  assert.equal(state.stateDir({ CT_TEST_CONTAINER_STATE_DIR: '/x/y' }), '/x/y');
  assert.equal(state.stateDir({ CT_TEST_CONTAINER_STATE_DIR: '' }), path.join(os.homedir(), '.claude-tweaks', 'test-container'));
  assert.equal(state.stateDir({}), path.join(os.homedir(), '.claude-tweaks', 'test-container'));
});

test('readState returns null for a missing file and the written object after writeState', () => {
  const dir = path.join(dirFor(), 'sub');
  assert.equal(readState(dir), null);
  const s = { ...state.emptyState(), routing: { on: true, since: 'then' } };
  writeState(s, dir);
  assert.deepEqual(readState(dir), s);
  const text = fs.readFileSync(paths(dir).state, 'utf8');
  assert.ok(text.endsWith('\n'));
  assert.match(text, /"v": 1/);
  assert.deepEqual(fs.readdirSync(dir).filter((f) => f.endsWith('.tmp')), []);
});

test('readState reads an unknown version, invalid JSON and a non-object as unknownVersion', () => {
  const dir = dirFor();
  for (const text of ['{"v":2}', 'not json', '[]', '"x"']) {
    fs.writeFileSync(paths(dir).state, text);
    assert.deepEqual(readState(dir), { unknownVersion: true }, text);
  }
});

test('writeState replaces the file by rename: a reader never sees a partial file', (t) => {
  const dir = dirFor();
  writeState(state.emptyState(), dir);
  const before = fs.readFileSync(paths(dir).state);
  const real = fs.renameSync;
  let calls = 0;
  t.mock.method(fs, 'renameSync', (...args) => {
    calls += 1;
    if (calls === 1) throw new Error('boom');
    return real(...args);
  });
  assert.throws(() => writeState({ ...state.emptyState(), routing: { on: true, since: 'x' } }, dir), /boom/);
  assert.deepEqual(fs.readFileSync(paths(dir).state), before);
  assert.deepEqual(fs.readdirSync(dir).filter((f) => f.endsWith('.tmp')), []);
});

test('withSetupLock runs fn under a lock that names its pid and removes it afterwards', async () => {
  const dir = dirFor();
  const r = await withSetupLock(
    () => {
      const o = readLockOwner(dir, { isAlive: () => true });
      assert.equal(o.pid, process.pid);
      assert.equal(o.alive, true);
      return 'v';
    },
    { dir },
  );
  assert.deepEqual(r, { taken: true, value: 'v' });
  assert.equal(fs.existsSync(paths(dir).lock), false);
});

test('the lock is still held while an async body is pending', async () => {
  const dir = dirFor();
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const first = withSetupLock(() => gate, { dir, pid: 111, isAlive: () => true });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(fs.existsSync(paths(dir).lock), true);
  const second = await withSetupLock(() => 'never', { dir, pid: 222, isAlive: () => true });
  assert.equal(second.taken, false);
  assert.equal(second.owner.pid, 111);
  release('done');
  assert.deepEqual(await first, { taken: true, value: 'done' });
  assert.equal(fs.existsSync(paths(dir).lock), false);
});

test('the lock is released when the body rejects', async () => {
  const dir = dirFor();
  await assert.rejects(
    withSetupLock(async () => {
      throw new Error('body failed');
    }, { dir }),
    /body failed/,
  );
  assert.equal(fs.existsSync(paths(dir).lock), false);
});

test('AC9.2: a lock whose owner process is gone is taken over', async () => {
  const dir = dirFor();
  writeLock(dir, { pid: 999991, at: '2026-01-01T00:00:00.000Z' });
  let ran = false;
  const r = await withSetupLock(
    () => {
      ran = true;
      assert.equal(readLockOwner(dir, { isAlive: () => true }).pid, 5);
    },
    { dir, pid: 5, isAlive: (pid) => pid !== 999991 },
  );
  assert.equal(r.taken, true);
  assert.equal(ran, true);
  assert.deepEqual(fs.readdirSync(dir).filter((f) => f.includes('.stale.')), []);
});

test('an unparseable lock is taken over', async () => {
  const dir = dirFor();
  writeLock(dir, '{');
  assert.deepEqual(readLockOwner(dir, { isAlive: () => true }), { pid: null, at: null, alive: false });
  const r = await withSetupLock(() => 1, { dir, pid: 5, isAlive: () => true });
  assert.deepEqual(r, { taken: true, value: 1 });
  assert.deepEqual(fs.readdirSync(dir).filter((f) => f.includes('.stale.')), []);
});

test('readLockOwner: missing lock is null, a lock with no positive integer pid is not alive', () => {
  const dir = dirFor();
  assert.equal(readLockOwner(dir, { isAlive: () => true }), null);
  writeLock(dir, { pid: -3, at: 'x' });
  assert.deepEqual(readLockOwner(dir, { isAlive: () => true }), { pid: null, at: null, alive: false });
});

test('two takers of one stale lock: the second, interleaved between the first\'s read and its rename, wins and the first is refused', async () => {
  const dir = dirFor();
  writeLock(dir, { pid: 999991, at: '2026-01-01T00:00:00.000Z' });
  const isAlive = (pid) => pid !== 999991;
  let releaseB;
  const gateB = new Promise((resolve) => {
    releaseB = resolve;
  });
  let bPromise;
  let fired = 0;
  const a = await withSetupLock(() => 'A ran', {
    dir,
    pid: 100,
    isAlive,
    hooks: {
      afterRead() {
        fired += 1;
        // B takes the stale lock completely; its body stays pending, so the lock is live.
        bPromise = withSetupLock(() => gateB, { dir, pid: 200, isAlive });
      },
    },
  });
  assert.equal(fired, 1);
  assert.equal(a.taken, false);
  assert.equal(a.owner.pid, 200);
  assert.equal(readLockOwner(dir, { isAlive }).pid, 200);
  assert.deepEqual(fs.readdirSync(dir).filter((f) => f.includes('.stale.')), []);
  releaseB('b');
  assert.deepEqual(await bPromise, { taken: true, value: 'b' });
});

test('waitMs polls until the owner releases, and onHeld is called once per owner', async () => {
  const dir = dirFor();
  writeLock(dir, { pid: 111, at: 'x' });
  const held = [];
  const sleeps = [];
  const r = await withSetupLock(() => 'got it', {
    dir,
    pid: 222,
    isAlive: () => true,
    waitMs: 10000,
    now: () => 1000,
    onHeld: (o) => held.push(o.pid),
    async sleep(ms) {
      sleeps.push(ms);
      if (sleeps.length === 2) fs.unlinkSync(paths(dir).lock);
    },
  });
  assert.deepEqual(r, { taken: true, value: 'got it' });
  assert.deepEqual(held, [111]);
  assert.deepEqual(sleeps, [250, 250]);
});

test('waitMs returns taken: false once the limit passes', async () => {
  const dir = dirFor();
  writeLock(dir, { pid: 111, at: 'x' });
  let t = 0;
  const r = await withSetupLock(() => 'never', {
    dir,
    pid: 222,
    isAlive: () => true,
    waitMs: 500,
    now: () => t,
    async sleep(ms) {
      t += ms;
    },
  });
  assert.equal(r.taken, false);
  assert.equal(r.owner.pid, 111);
});

test('an aborted signal ends the wait after one sleep, skips onHeld for an owner first seen after the abort, and leaves only the other lock', async () => {
  const dir = dirFor();
  writeLock(dir, { pid: 111, at: 'x' });
  const ctl = new AbortController();
  const held = [];
  const sleeps = [];
  let t = 0;
  const r = await withSetupLock(() => 'never', {
    dir,
    pid: 222,
    isAlive: () => true,
    waitMs: 10000,
    now: () => t,
    signal: ctl.signal,
    onHeld: (o) => held.push(o.pid),
    async sleep(ms) {
      t += ms;
      sleeps.push(ms);
      ctl.abort();
      writeLock(dir, { pid: 333, at: 'y' });
    },
  });
  assert.equal(r.taken, false);
  assert.equal(r.aborted, true);
  assert.equal(r.owner.pid, 111);
  assert.deepEqual(sleeps, [250]);
  assert.deepEqual(held, [111]);
  assert.deepEqual(fs.readdirSync(dir), ['setup.lock']);
  assert.equal(readLockOwner(dir, { isAlive: () => true }).pid, 333);
});

test('a signal aborted before the wait calls no onHeld and does not sleep', async () => {
  const dir = dirFor();
  writeLock(dir, { pid: 111, at: 'x' });
  const ctl = new AbortController();
  ctl.abort();
  let calls = 0;
  let t = 0;
  const r = await withSetupLock(() => 'never', {
    dir, pid: 222, isAlive: () => true, waitMs: 10000, now: () => t, signal: ctl.signal,
    onHeld: () => { calls += 1; },
    async sleep(ms) { calls += 1; t += ms; },
  });
  assert.equal(r.taken, false);
  assert.equal(r.aborted, true);
  assert.equal(calls, 0);
  assert.deepEqual(fs.readdirSync(dir), ['setup.lock']);
});

test('lock.write refuses with LOCK_LOST when the lock no longer names this pid', async () => {
  const dir = dirFor();
  writeState(state.emptyState(), dir);
  const before = fs.readFileSync(paths(dir).state);
  await withSetupLock(
    (lock) => {
      assert.equal(lock.stillHeld(), true);
      writeLock(dir, { pid: 4242, at: 'x' });
      assert.equal(lock.stillHeld(), false);
      assert.throws(
        () => lock.write({ ...state.emptyState(), routing: { on: true, since: 'x' } }),
        (err) => err.code === 'LOCK_LOST',
      );
    },
    { dir, pid: 7, isAlive: () => true },
  );
  assert.deepEqual(fs.readFileSync(paths(dir).state), before);
  // the lock now names another pid, so ours did not unlink it
  assert.equal(readLockOwner(dir, { isAlive: () => true }).pid, 4242);
});

test('lock.write writes the state while the lock is held', async () => {
  const dir = dirFor();
  await withSetupLock((lock) => lock.write({ ...state.emptyState(), routing: { on: true, since: 'x' } }), { dir });
  assert.equal(readState(dir).routing.on, true);
});
