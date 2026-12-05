'use strict';
const { test } = require('node:test');
const assert = require('node:assert');
const path = require('path');
const fs = require('fs');
const { EventEmitter } = require('events');
const { scratchDir } = require('../helpers/tmp-dir');

const lib = path.join(__dirname, '..', '..', 'plugin', 'bin', 'lib');
const { acquireSlot, appendUnslotted } = require(path.join(lib, 'suite-slot.js'));
const { holdSlot } = require(path.join(lib, 'verify', 'slot.js'));

const HOLDER_PID = 4242;
const ME = 9001;

function tmp() {
  return fs.realpathSync(scratchDir('suite-slot-wait-limit-'));
}
// A live holder: a lock naming a fake pid the injected isAlive reports alive.
function plantHolder(dir) {
  fs.mkdirSync(dir, { recursive: true });
  const lock = path.join(dir, 'slot-0.lock');
  fs.writeFileSync(lock, JSON.stringify({ pid: HOLDER_PID, startedAt: new Date(0).toISOString(), cwd: '/holder' }));
  return lock;
}
// A fake clock: sleep advances it, and throws after 50 calls so a missing limit fails instead of hanging.
function clock(onSleep = () => {}) {
  const c = { t: 1000000, sleeps: 0 };
  c.now = () => c.t;
  c.sleep = (ms) => {
    c.sleeps += 1;
    if (c.sleeps > 50) throw new Error('slept 50 times: the wait never gave up');
    c.t += ms;
    onSleep(c.sleeps);
  };
  return c;
}
const alive = (pid) => pid === HOLDER_PID;
const tickets = (dir) => fs.readdirSync(dir).filter((f) => /^ticket-.*\.json$/.test(f));

test('acquireSlot returns null after maxWaitMs and removes its ticket', () => {
  const dir = tmp();
  const lock = plantHolder(dir);
  const before = fs.readFileSync(lock, 'utf8');
  const c = clock();
  const got = acquireSlot({
    dir, slots: 1, pid: ME, cwd: '/me', isAlive: alive, now: c.now, sleep: c.sleep, log: () => {}, pollMs: 2000, maxWaitMs: 20000,
  });
  assert.strictEqual(got, null);
  assert.strictEqual(c.sleeps, 10, 'gave up at the first check at or past 20 s');
  assert.deepStrictEqual(tickets(dir), []);
  assert.strictEqual(fs.readFileSync(lock, 'utf8'), before, 'the holder lock is untouched');
});

test('acquireSlot with maxWaitMs writes no acquired line on timeout', () => {
  const dir = tmp();
  plantHolder(dir);
  const c = clock();
  const waits = path.join(dir, 'waits');
  const got = acquireSlot({
    dir, slots: 1, pid: ME, cwd: '/me', isAlive: alive, now: c.now, sleep: c.sleep, log: () => {}, maxWaitMs: 4000,
    waitLog: { dir: waits, lane: 'quick', files: 1, pattern: false, tool: 'test-run', warn: () => {} },
  });
  assert.strictEqual(got, null);
  const lines = fs.readdirSync(waits).flatMap((f) => fs.readFileSync(path.join(waits, f), 'utf8').trim().split('\n')).map((l) => JSON.parse(l));
  assert.deepStrictEqual(lines.map((l) => l.event), ['queued']);
});

test('acquireSlot without maxWaitMs keeps waiting', () => {
  const dir = tmp();
  const lock = plantHolder(dir);
  const c = clock((n) => { if (n === 3) fs.unlinkSync(lock); });
  const got = acquireSlot({
    dir, slots: 1, pid: ME, cwd: '/me', isAlive: alive, now: c.now, sleep: c.sleep, log: () => {}, pollMs: 2000,
  });
  assert.strictEqual(got, lock);
  assert.strictEqual(c.sleeps, 3);
});

function fakeProc() {
  const proc = new EventEmitter();
  proc.exit = () => {};
  return proc;
}
function holdOpts(dir, over = {}) {
  const c = over.clock || clock();
  const logged = [];
  return {
    opts: {
      lane: 'subset', slots: 1, source: 'default', env: { CT_TEST_SUITE_SLOT_DIR: dir }, cores: 16, proc: fakeProc(),
      pid: ME, cwd: '/me', isAlive: alive, now: c.now, sleep: c.sleep, log: (l) => logged.push(l), ...over,
    },
    logged,
  };
}

test('holdSlot returns timedOut with a no-op release and leaves the env untouched', () => {
  const dir = tmp();
  plantHolder(path.join(dir, 'subset'));
  const { opts } = holdOpts(dir, { maxWaitMs: 6000 });
  const h = holdSlot(opts);
  assert.strictEqual(h.timedOut, true);
  assert.strictEqual(h.lane, 'subset');
  assert.strictEqual(h.waitedMs, 6000);
  assert.strictEqual(h.base, dir);
  assert.strictEqual(typeof h.release, 'function');
  h.release();
  assert.strictEqual(opts.env.CT_TEST_SUITE_SLOT_HELD, undefined);
  assert.strictEqual(opts.env.CT_TEST_WORKERS, undefined);
  assert.strictEqual(opts.proc.listenerCount('exit'), 0, 'no exit hook');
  assert.strictEqual(opts.proc.listenerCount('SIGINT'), 0, 'no signal handler');
  assert.deepStrictEqual(tickets(path.join(dir, 'subset')), []);
});

test('holdSlot tool names the wait line and the wait log', () => {
  const dir = tmp();
  plantHolder(path.join(dir, 'subset'));
  const { opts, logged } = holdOpts(dir, { maxWaitMs: 2000, tool: 'test-run' });
  const h = holdSlot(opts);
  assert.strictEqual(h.timedOut, true);
  assert.ok(logged.some((l) => l.startsWith('test-run [subset lane]: waiting')), logged.join('\n'));
  const waits = path.join(dir, 'waits');
  const lines = fs.readdirSync(waits).flatMap((f) => fs.readFileSync(path.join(waits, f), 'utf8').trim().split('\n')).map((l) => JSON.parse(l));
  const queued = lines.find((l) => l.event === 'queued');
  assert.strictEqual(queued.tool, 'test-run');
});

test('holdSlot timedOut carries the queue time the queued line stamped (#6629)', () => {
  const dir = tmp();
  plantHolder(path.join(dir, 'subset'));
  const c = clock();
  // every read of the clock moves it, so the entry time and the queue time differ
  let reads = 0;
  const now = () => { reads += 1; return c.now() + reads * 7; };
  const { opts } = holdOpts(dir, { maxWaitMs: 2000, now, sleep: c.sleep });
  const h = holdSlot(opts);
  assert.strictEqual(h.timedOut, true);
  const waits = path.join(dir, 'waits');
  const lines = fs.readdirSync(waits).flatMap((f) => fs.readFileSync(path.join(waits, f), 'utf8').trim().split('\n')).map((l) => JSON.parse(l));
  const queued = lines.find((l) => l.event === 'queued');
  assert.strictEqual(new Date(h.queuedAtMs).toISOString(), queued.queuedAt);
});

test('holdSlot defaults keep the verify.js label and tool', () => {
  const dir = tmp();
  const lock = plantHolder(path.join(dir, 'subset'));
  const c = clock((n) => { if (n === 1) fs.unlinkSync(lock); });
  const { opts, logged } = holdOpts(dir, { clock: c });
  const h = holdSlot(opts);
  assert.strictEqual(h.timedOut, undefined);
  assert.ok(logged.some((l) => l.startsWith('verify.js [subset lane]: waiting')), logged.join('\n'));
  const waits = path.join(dir, 'waits');
  const lines = fs.readdirSync(waits).flatMap((f) => fs.readFileSync(path.join(waits, f), 'utf8').trim().split('\n')).map((l) => JSON.parse(l));
  assert.strictEqual(lines.find((l) => l.event === 'queued').tool, 'verify.js');
  h.release();
});

test('appendUnslotted writes one v1 unslotted line', () => {
  const dir = path.join(tmp(), 'waits');
  const queuedAtMs = Date.UTC(2026, 11, 5, 10, 0, 0);
  const atMs = queuedAtMs + 20000;
  appendUnslotted({
    dir, lane: 'quick', limit: 1, files: 3, pattern: false, tool: 'test-run', pid: ME, cwd: '/me',
    maxWaitMs: 20000, queuedAtMs, waitedMs: 20000, now: () => atMs, warn: () => {},
  });
  const file = path.join(dir, '2026-12-05.jsonl');
  const lines = fs.readFileSync(file, 'utf8').trim().split('\n');
  assert.strictEqual(lines.length, 1);
  assert.deepStrictEqual(JSON.parse(lines[0]), {
    v: 1, event: 'unslotted', at: new Date(atMs).toISOString(), queuedAt: new Date(queuedAtMs).toISOString(),
    waitedMs: 20000, lane: 'quick', limit: 1, maxWaitMs: 20000, files: 3, pattern: false, tool: 'test-run', pid: ME, cwd: '/me',
  });
});

test('a failed unslotted write never throws', () => {
  const base = tmp();
  const dir = path.join(base, 'waits');
  fs.writeFileSync(dir, 'not a directory');
  // The warning is not asserted: the warn-once flag is module-wide, so an earlier failed write in this
  // process may already have spent it.
  assert.doesNotThrow(() => appendUnslotted({
    dir, lane: 'quick', limit: 1, files: 1, pattern: false, tool: 'test-run', pid: ME, cwd: '/me',
    queuedAtMs: 0, waitedMs: 1, now: () => 1, warn: () => {},
  }));
});
