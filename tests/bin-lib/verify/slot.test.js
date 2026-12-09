'use strict';
const { test } = require('node:test');
const assert = require('node:assert');
const path = require('path');
const os = require('os');
const fs = require('fs');
const { scratchDir } = require('../../helpers/tmp-dir');
const { EventEmitter } = require('events');

const {
  resolveSuiteSlots, chooseLane, workerCap, holdSlot, SlotUnavailableError,
} = require(path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib', 'verify', 'slot.js'));

test('resolveSuiteSlots: the declaration wins over the flag, the flag over the default (#5119)', () => {
  assert.deepStrictEqual(resolveSuiteSlots({ declared: 2, flag: 3 }), { slots: 2, source: 'declaration' });
  assert.deepStrictEqual(resolveSuiteSlots({ declared: null, flag: 3 }), { slots: 3, source: 'flag' });
  assert.deepStrictEqual(resolveSuiteSlots({ declared: null, flag: null }), { slots: 1, source: 'default' });
});

test('chooseLane: null with no local check, full when a full suite runs, subset otherwise (#5119)', () => {
  assert.strictEqual(chooseLane({ localCheckCount: 0, fullSuiteRuns: true }), null);
  assert.strictEqual(chooseLane({ localCheckCount: 2, fullSuiteRuns: true }), 'full');
  assert.strictEqual(chooseLane({ localCheckCount: 2, fullSuiteRuns: false }), 'subset');
});

test('workerCap: cores / (2 * slots), floored, never below 1 (#5119)', () => {
  assert.strictEqual(workerCap(16, 1), 8);
  assert.strictEqual(workerCap(16, 4), 2);
  assert.strictEqual(workerCap(3, 2), 1);
  assert.strictEqual(workerCap(1, 1), 1);
});

// holdSlot runs in-process against a temp CT_TEST_SUITE_SLOT_DIR, an injected env object (never
// process.env, which this suite's runner sets CT_TEST_SUITE_SLOT_HELD=1 in) and a fake `proc`
// whose `exit` only records its code.
function tmpSlotDir() {
  return fs.realpathSync(scratchDir('verify-slot-test-'));
}
function fakeProc() {
  const proc = new EventEmitter();
  proc.exits = [];
  proc.exit = (code) => { proc.exits.push(code); };
  return proc;
}
function hold(dir, over = {}) {
  const proc = over.proc || fakeProc();
  const env = over.env || { CT_TEST_SUITE_SLOT_DIR: dir };
  const h = holdSlot({
    lane: 'full', slots: 1, source: 'default', env, cores: 16, proc,
    sleep: () => { throw new Error('holdSlot waited where a slot was free'); }, log: () => {},
    ...over,
  });
  return { h, proc, env };
}
const lockFile = (dir, i = 0) => path.join(dir, `slot-${i}.lock`);

test('holdSlot returns null under CT_TEST_SUITE_SLOT_HELD=1 and creates no lock (#5119 AC7.1)', () => {
  const dir = path.join(tmpSlotDir(), 'never-created');
  const { h, proc } = hold(dir, { env: { CT_TEST_SUITE_SLOT_DIR: dir, CT_TEST_SUITE_SLOT_HELD: '1' } });
  assert.strictEqual(h, null);
  assert.strictEqual(fs.existsSync(dir), false, 'not even the lock dir is created');
  assert.strictEqual(proc.listenerCount('exit'), 0);
  assert.strictEqual(hold(dir, { lane: null }).h, null, 'no lane: nothing to queue for');
  assert.strictEqual(fs.existsSync(dir), false);
});

test('holdSlot sets CT_TEST_SUITE_SLOT_HELD and CT_TEST_WORKERS while held and restores them on release (#5119 AC7.2)', () => {
  const dir = tmpSlotDir();
  const preset = hold(dir, { slots: 2, env: { CT_TEST_SUITE_SLOT_DIR: dir, CT_TEST_WORKERS: '7' } });
  assert.strictEqual(preset.env.CT_TEST_SUITE_SLOT_HELD, '1');
  assert.strictEqual(preset.env.CT_TEST_WORKERS, '7', 'a caller-set worker count wins');
  preset.h.release();
  assert.ok(!('CT_TEST_SUITE_SLOT_HELD' in preset.env), 'an unset HELD is unset again');
  assert.strictEqual(preset.env.CT_TEST_WORKERS, '7');

  const unset = hold(dir, { slots: 2 });
  assert.strictEqual(unset.env.CT_TEST_SUITE_SLOT_HELD, '1');
  assert.strictEqual(unset.env.CT_TEST_WORKERS, String(workerCap(16, 2)));
  assert.strictEqual(unset.env.CT_TEST_WORKERS, '4');
  unset.h.release();
  assert.ok(!('CT_TEST_WORKERS' in unset.env));
  assert.ok(!('CT_TEST_SUITE_SLOT_HELD' in unset.env));
});

test('holdSlot\'s hold names the lock dir it acquired under (#5150)', () => {
  const dir = tmpSlotDir();
  const { h } = hold(dir);
  try {
    assert.strictEqual(h.base, dir);
  } finally {
    h.release();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('holdSlot release is idempotent, removes slot-<index>.lock and every listener it added (#5119)', () => {
  const dir = tmpSlotDir();
  const { h, proc } = hold(dir);
  assert.deepStrictEqual({ lane: h.lane, index: h.index, slots: h.slots, source: h.source }, {
    lane: 'full', index: 0, slots: 1, source: 'default',
  });
  assert.ok(fs.existsSync(lockFile(dir, h.index)));
  for (const ev of ['exit', 'SIGINT', 'SIGTERM', 'SIGHUP']) assert.strictEqual(proc.listenerCount(ev), 1, ev);
  h.release();
  assert.strictEqual(fs.existsSync(lockFile(dir, h.index)), false);
  for (const ev of ['exit', 'SIGINT', 'SIGTERM', 'SIGHUP']) assert.strictEqual(proc.listenerCount(ev), 0, ev);
  fs.writeFileSync(lockFile(dir), JSON.stringify({ pid: process.pid + 1, cwd: '/other', startedAt: 'x' }));
  assert.doesNotThrow(() => h.release());
  assert.ok(fs.existsSync(lockFile(dir)), 'a second release never deletes a later holder\'s lock');
});

test('holdSlot: a subset-lane hold locks under subset/, never the full lane (#5119)', () => {
  const dir = tmpSlotDir();
  const { h } = hold(dir, { lane: 'subset' });
  assert.ok(fs.existsSync(path.join(dir, 'subset', 'slot-0.lock')));
  assert.strictEqual(fs.existsSync(lockFile(dir)), false);
  h.release();
});

test('holdSlot: a signal with no other listener runs beforeRelease, releases, and exits 128+n (#5119)', () => {
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    const dir = tmpSlotDir();
    const order = [];
    const { proc } = hold(dir, { beforeRelease: (got) => order.push([got, fs.existsSync(lockFile(dir)) ? 'kill-while-held' : 'kill-after-release']) });
    proc.emit(sig);
    assert.deepStrictEqual(order, [[sig, 'kill-while-held']], `${sig}: beforeRelease gets the signal received, while the slot is held`);
    assert.strictEqual(fs.existsSync(lockFile(dir)), false, sig);
    assert.deepStrictEqual(proc.exits, [128 + os.constants.signals[sig]], sig);
  }
});

test('holdSlot: adjudication\'s own signal handler still runs and is the only one to exit (#5119)', () => {
  const dir = tmpSlotDir();
  const order = [];
  const { proc } = hold(dir, { beforeRelease: () => order.push('kill') });
  // Like adjudicate()'s handler: remove the scratch, then exit — a real process.exit emits 'exit'.
  proc.on('SIGTERM', () => {
    order.push('adjudicator');
    proc.exit(143);
    proc.emit('exit', 143);
  });
  proc.emit('SIGTERM');
  assert.deepStrictEqual(order, ['kill', 'adjudicator']);
  assert.deepStrictEqual(proc.exits, [143], 'exit is called once, by the later listener');
  assert.strictEqual(fs.existsSync(lockFile(dir)), false, 'released once the later listener exits');
  assert.strictEqual(proc.listenerCount('SIGTERM'), 1, 'only the adjudicator\'s own listener remains');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('holdSlot: a beforeRelease that throws is named on stderr and the signal is still handled, a later listener included (#5150)', () => {
  for (const later of [false, true]) {
    const dir = tmpSlotDir();
    const logged = [];
    const { proc } = hold(dir, { beforeRelease: () => { throw new Error('kill failed'); }, log: (l) => logged.push(l) });
    const seen = [];
    if (later) proc.on('SIGTERM', () => { seen.push('adjudicator'); proc.exit(143); proc.emit('exit', 143); });
    proc.emit('SIGTERM');
    assert.deepStrictEqual(logged, ['verify.js: stopping the running checks on SIGTERM failed — kill failed']);
    assert.deepStrictEqual(seen, later ? ['adjudicator'] : [], `later listener ${later}`);
    assert.deepStrictEqual(proc.exits, [143], 'exit is called once');
    assert.strictEqual(fs.existsSync(lockFile(dir)), false, 'the slot is released');
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('holdSlot: with a later signal listener the slot is still held while that listener runs — kill, remove, then release (#5150)', () => {
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    const dir = tmpSlotDir();
    const { proc } = hold(dir);
    const seen = [];
    proc.on(sig, () => { seen.push(fs.existsSync(lockFile(dir)) ? 'held' : 'released'); });
    proc.emit(sig);
    assert.deepStrictEqual(seen, ['held'], `${sig}: a waiter on this slot cannot start while the later listener removes the scratch`);
    assert.deepStrictEqual(proc.exits, [], `${sig}: the later listener exits, not holdSlot`);
    proc.emit('exit', 128 + os.constants.signals[sig]);
    assert.strictEqual(fs.existsSync(lockFile(dir)), false, `${sig}: the exit hook releases`);
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('holdSlot: the exit hook frees the slot on any exit path (#5119)', () => {
  const dir = tmpSlotDir();
  const { proc } = hold(dir);
  proc.emit('exit', 1);
  assert.strictEqual(fs.existsSync(lockFile(dir)), false);
});

test('holdSlot reads the core count only once it holds a slot, from cpus() where availableParallelism is missing (Node before 18.14) (#5119)', () => {
  const dir = tmpSlotDir();
  const { h, env } = hold(dir, { cores: undefined, osImpl: { cpus: () => new Array(40).fill({}) } });
  assert.strictEqual(env.CT_TEST_WORKERS, String(workerCap(40, 1)));
  h.release();
  const tooEarly = () => { throw new Error('the core count was read before the early return'); };
  const nested = hold(dir, {
    cores: undefined, osImpl: { availableParallelism: tooEarly, cpus: tooEarly }, env: { CT_TEST_SUITE_SLOT_DIR: dir, CT_TEST_SUITE_SLOT_HELD: '1' },
  });
  assert.strictEqual(nested.h, null);
});

test('holdSlot: the wait line names only concurrency.suiteSlots when the declaration set the count (#5119)', () => {
  for (const [source, namesPolicy] of [['declaration', false], ['flag', true], ['default', true]]) {
    const dir = tmpSlotDir();
    fs.writeFileSync(lockFile(dir), JSON.stringify({ pid: process.pid, cwd: '/holder', startedAt: new Date().toISOString() }));
    const lines = [];
    const { h } = hold(dir, {
      source, pid: process.pid + 1, log: (l) => lines.push(l), sleep: () => fs.unlinkSync(lockFile(dir)),
    });
    assert.strictEqual(lines.length, 1, source);
    assert.ok(lines[0].includes('concurrency.suiteSlots in .claude-tweaks/verify-scope.json'), `${source}: ${lines[0]}`);
    assert.strictEqual(lines[0].includes('verify-suite-slots'), namesPolicy, `${source}: ${lines[0]}`);
    h.release();
  }
});

test('holdSlot: a lock dir it cannot use throws SlotUnavailableError naming itself and carrying the cause (#5119)', () => {
  const file = path.join(tmpSlotDir(), 'not-a-dir');
  fs.writeFileSync(file, '');
  assert.throws(() => hold(file), (err) => err instanceof SlotUnavailableError && /^suite slot unavailable — \S/.test(err.message));
});

test('holdSlot: index is the slot taken (#5119)', () => {
  const dir = tmpSlotDir();
  fs.writeFileSync(lockFile(dir, 0), JSON.stringify({ pid: process.pid, cwd: '/holder', startedAt: new Date().toISOString() }));
  const { h } = hold(dir, { slots: 2, pid: process.pid + 1 });
  assert.strictEqual(h.index, 1);
  assert.ok(fs.existsSync(lockFile(dir, 1)));
  h.release();
  assert.ok(fs.existsSync(lockFile(dir, 0)), 'the live holder\'s lock is untouched');
});

test('#5761 chooseLane: quick when every local check is quick and no full suite runs', () => {
  assert.strictEqual(chooseLane({ localCheckCount: 1, fullSuiteRuns: false, quick: true }), 'quick');
  assert.strictEqual(chooseLane({ localCheckCount: 2, fullSuiteRuns: true, quick: true }), 'full');
  assert.strictEqual(chooseLane({ localCheckCount: 0, fullSuiteRuns: false, quick: true }), null);
  assert.strictEqual(chooseLane({ localCheckCount: 1, fullSuiteRuns: false }), 'subset', 'quick defaults to false');
});

// Every wait-log line under `<dir>/waits`, parsed, in file order.
function waitLines(dir) {
  const waits = path.join(dir, 'waits');
  return fs.readdirSync(waits).sort().flatMap((name) => fs.readFileSync(path.join(waits, name), 'utf8').trim().split('\n').map((l) => JSON.parse(l)));
}

test('#5761 holdSlot: a quick hold locks under quick/ and logs queued/acquired/released with tool verify.js', () => {
  const dir = tmpSlotDir();
  // A fixed clock that advances 1000 ms per read: the lock's startedAt and the released line's time
  // both come from it, so heldMs is exact only when release hands releaseSlot the same clock.
  let clock = Date.parse('2026-12-04T12:00:00.000Z');
  const now = () => { clock += 1000; return clock; };
  const { h } = hold(dir, { lane: 'quick', files: 4, now });
  assert.strictEqual(h.lane, 'quick');
  assert.ok(fs.existsSync(path.join(dir, 'quick', 'slot-0.lock')));
  assert.strictEqual(fs.existsSync(lockFile(dir)), false, 'never the full lane');
  assert.strictEqual(fs.existsSync(path.join(dir, 'subset')), false, 'never the subset lane');
  const lockStartedMs = Date.parse(JSON.parse(fs.readFileSync(path.join(dir, 'quick', 'slot-0.lock'), 'utf8')).startedAt);
  h.release();
  assert.strictEqual(fs.existsSync(path.join(dir, 'quick', 'slot-0.lock')), false);
  const lines = waitLines(dir);
  assert.deepStrictEqual(lines.map((l) => l.event), ['queued', 'acquired', 'released']);
  const [queued, acquired, released] = lines;
  assert.deepStrictEqual(
    { lane: queued.lane, files: queued.files, pattern: queued.pattern, tool: queued.tool, limit: queued.limit, pid: queued.pid },
    { lane: 'quick', files: 4, pattern: false, tool: 'verify.js', limit: 1, pid: process.pid },
  );
  for (const l of [acquired, released]) {
    assert.strictEqual(l.lane, 'quick');
    assert.strictEqual(l.index, 0);
    assert.strictEqual(l.queuedAt, queued.queuedAt);
  }
  // The released line is stamped by the injected clock, not the wall clock.
  assert.ok(Date.parse(released.at) <= clock, `released.at ${released.at} is past the injected clock`);
  assert.strictEqual(released.heldMs, Date.parse(released.at) - lockStartedMs);
  assert.ok(released.heldMs >= 1000 && released.heldMs < 60000, `heldMs ${released.heldMs} on the injected clock`);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('#5761 holdSlot: files defaults to null on the queued line', () => {
  const dir = tmpSlotDir();
  const { h } = hold(dir, { lane: 'subset' });
  h.release();
  const [queued] = waitLines(dir);
  assert.strictEqual(queued.event, 'queued');
  assert.strictEqual(queued.lane, 'subset');
  assert.strictEqual(queued.files, null);
  assert.strictEqual(queued.tool, 'verify.js');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('#5761 holdSlot: a nested hold (CT_TEST_SUITE_SLOT_HELD=1) writes no wait line and creates no waits/', () => {
  const dir = tmpSlotDir();
  const { h } = hold(dir, { lane: 'quick', files: 1, env: { CT_TEST_SUITE_SLOT_DIR: dir, CT_TEST_SUITE_SLOT_HELD: '1' } });
  assert.strictEqual(h, null);
  assert.strictEqual(fs.existsSync(path.join(dir, 'waits')), false);
  assert.strictEqual(hold(dir, { lane: null }).h, null);
  assert.strictEqual(fs.existsSync(path.join(dir, 'waits')), false, 'no lane: no log either');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('#5761 AC12.1: a quick-lane wait prints "verify.js [quick lane]: waiting for a test-suite slot"', () => {
  const dir = tmpSlotDir();
  const holder = 424242;
  const quickLock = path.join(dir, 'quick', 'slot-0.lock');
  fs.mkdirSync(path.dirname(quickLock), { recursive: true });
  fs.writeFileSync(quickLock, JSON.stringify({ pid: holder, cwd: '/holder', startedAt: new Date().toISOString() }));
  const lines = [];
  const { h } = hold(dir, {
    lane: 'quick', isAlive: (p) => p === holder, log: (l) => lines.push(l), sleep: () => fs.unlinkSync(quickLock),
  });
  assert.strictEqual(lines.length, 1, JSON.stringify(lines));
  assert.ok(lines[0].startsWith('verify.js [quick lane]: waiting for a test-suite slot'), lines[0]);
  assert.ok(lines[0].includes(quickLock), lines[0]);
  h.release();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('AC2.1: limitSet false and a holding lane take no slot, write no wait line and set HELD and CT_TEST_WORKERS = workerCap(cores, 1) (#6860)', () => {
  const dir = path.join(tmpSlotDir(), 'never-created');
  const { h, proc, env } = hold(dir, { slots: 3, limitSet: false, laneHolds: () => true, env: { CT_TEST_SUITE_SLOT_DIR: dir } });
  assert.strictEqual(h.laneHeld, true);
  assert.strictEqual(h.lane, null);
  assert.strictEqual(h.waitedMs, 0);
  assert.strictEqual(env.CT_TEST_SUITE_SLOT_HELD, '1');
  assert.strictEqual(env.CT_TEST_WORKERS, String(workerCap(16, 1)));
  assert.strictEqual(fs.existsSync(dir), false, 'no lock dir, no waits/');
  assert.strictEqual(proc.listenerCount('exit'), 0);
  h.release();
  h.release();
  assert.ok(!('CT_TEST_SUITE_SLOT_HELD' in env));
  assert.ok(!('CT_TEST_WORKERS' in env));
});

test('a caller-set CT_TEST_WORKERS wins under a lane-held hold and is kept on release (#6860)', () => {
  const dir = path.join(tmpSlotDir(), 'never-created');
  const { h, env } = hold(dir, {
    limitSet: false, laneHolds: () => true, env: { CT_TEST_SUITE_SLOT_DIR: dir, CT_TEST_WORKERS: '3' },
  });
  assert.strictEqual(env.CT_TEST_WORKERS, '3');
  h.release();
  assert.strictEqual(env.CT_TEST_WORKERS, '3');
  assert.ok(!('CT_TEST_SUITE_SLOT_HELD' in env));
});

test('AC4.6: limitSet true never asks the lane and takes the slot as today (#6860)', () => {
  const dir = tmpSlotDir();
  let calls = 0;
  const { h } = hold(dir, { limitSet: true, laneHolds: () => { calls += 1; return true; } });
  assert.strictEqual(calls, 0);
  assert.strictEqual(h.index, 0);
  assert.ok(!h.laneHeld);
  h.release();
});

test('AC16.1: CT_TEST_SUITE_SLOT_HELD=1 returns null before asking the lane (#6860)', () => {
  const dir = path.join(tmpSlotDir(), 'never-created');
  let calls = 0;
  const { h } = hold(dir, {
    limitSet: false, laneHolds: () => { calls += 1; return true; }, env: { CT_TEST_SUITE_SLOT_DIR: dir, CT_TEST_SUITE_SLOT_HELD: '1' },
  });
  assert.strictEqual(h, null);
  assert.strictEqual(calls, 0);
});

test('a laneHolds that throws takes the slot as today (#6860)', () => {
  const dir = tmpSlotDir();
  const { h } = hold(dir, { limitSet: false, laneHolds: () => { throw new Error('lane read failed'); } });
  assert.strictEqual(h.index, 0);
  assert.ok(!h.laneHeld);
  h.release();
});

test('a lane that does not hold (laneHolds false) takes the slot as today (#6860)', () => {
  const dir = tmpSlotDir();
  const { h } = hold(dir, { limitSet: false, laneHolds: () => false });
  assert.strictEqual(h.index, 0);
  assert.ok(!h.laneHeld);
  h.release();
});
