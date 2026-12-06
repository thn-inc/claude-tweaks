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
  assert.deepEqual(fs.readdirSync(dir), []);
});

test('an unparseable lock is taken over', async () => {
  const dir = dirFor();
  writeLock(dir, '{');
  assert.deepEqual(readLockOwner(dir, { isAlive: () => true }), { pid: null, at: null, alive: false });
  const r = await withSetupLock(() => 1, { dir, pid: 5, isAlive: () => true });
  assert.deepEqual(r, { taken: true, value: 1 });
  assert.deepEqual(fs.readdirSync(dir), []);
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
  assert.deepEqual(fs.readdirSync(dir), ['setup.lock']);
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

test('withSetupLock(fn) with no dir uses the state folder CT_TEST_CONTAINER_STATE_DIR names', async (t) => {
  const dir = dirFor();
  const before = process.env.CT_TEST_CONTAINER_STATE_DIR;
  process.env.CT_TEST_CONTAINER_STATE_DIR = dir;
  t.after(() => {
    if (before === undefined) delete process.env.CT_TEST_CONTAINER_STATE_DIR;
    else process.env.CT_TEST_CONTAINER_STATE_DIR = before;
  });
  let seen = null;
  const r = await withSetupLock(() => {
    seen = fs.existsSync(paths(dir).lock);
    return 'v';
  });
  assert.deepEqual(r, { taken: true, value: 'v' });
  assert.equal(seen, true);
  assert.deepEqual(fs.readdirSync(dir), []);
});

test('the wait makes one last attempt after the final sleep: a lock released during it is taken', async () => {
  const dir = dirFor();
  writeLock(dir, { pid: 111, at: 'x' });
  let t = 0;
  const r = await withSetupLock(() => 'got it', {
    dir,
    pid: 222,
    isAlive: () => true,
    waitMs: 500,
    now: () => t,
    async sleep(ms) {
      t += ms;
      if (t > 500) fs.unlinkSync(paths(dir).lock); // the owner releases during the sleep that crosses the limit
    },
  });
  assert.deepEqual(r, { taken: true, value: 'got it' });
  assert.deepEqual(fs.readdirSync(dir), []);
});

test('writeState leaves no temporary file when writing it fails', (t) => {
  const dir = dirFor();
  const real = fs.writeFileSync;
  t.mock.method(fs, 'writeFileSync', (file, ...rest) => {
    if (String(file).endsWith('.tmp')) {
      real(file, 'partial');
      throw Object.assign(new Error('disk full'), { code: 'ENOSPC' });
    }
    return real(file, ...rest);
  });
  assert.throws(() => writeState(state.emptyState(), dir), /disk full/);
  assert.deepEqual(fs.readdirSync(dir), []);
});

test('writeState removes the temporary files a killed writer left, and only those', () => {
  const dir = dirFor();
  fs.writeFileSync(path.join(dir, 'state.json.4242.aaaaaaaaaaaa.tmp'), 'partial');
  fs.writeFileSync(path.join(dir, 'setup.log'), 'log');
  writeState(state.emptyState(), dir);
  assert.deepEqual(fs.readdirSync(dir).sort(), ['setup.log', 'state.json']);
});

test('taking the lock removes setup.lock.*.new and setup.lock.stale.* files of dead pids and leaves a live pid\'s alone', async () => {
  const dir = dirFor();
  const files = {
    deadNew: 'setup.lock.999991.aaaaaaaaaaaa.new',
    liveNew: 'setup.lock.555.bbbbbbbbbbbb.new',
    deadStale: 'setup.lock.stale.999991.cccccccccccc',
    liveStale: 'setup.lock.stale.555.dddddddddddd',
  };
  for (const f of Object.values(files)) fs.writeFileSync(path.join(dir, f), '{}');
  const r = await withSetupLock(() => 1, { dir, pid: 5, isAlive: (pid) => pid !== 999991 });
  assert.equal(r.taken, true);
  assert.deepEqual(fs.readdirSync(dir).sort(), [files.liveNew, files.liveStale].sort());
});
