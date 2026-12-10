'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { scratchDir } = require('../../helpers/tmp-dir');
process.env.CT_LANE_HOME = scratchDir('ct-q-home-');
process.env.CT_LANE_TMP = scratchDir('ct-q-tmp-');
const Q = require('../../../plugin/bin/lib/lane/queue');
const { workerCap } = require('../../../plugin/bin/lib/verify/slot');
const { listSlotHolders } = require('../../../plugin/bin/lib/suite-slot');
const { writeEntry, readEntries, takeForRemoval } = require('../../../plugin/bin/lib/lane/entries');
const { ensureEntriesDir, entriesDir, lockPath } = require('../../../plugin/bin/lib/lane/paths');
const { withLaneLock } = require('../../../plugin/bin/lib/lane/lock');
const { acquireLock, releaseLock } = require('../../../plugin/bin/lib/file-lock');
const { waitBoundMs } = require('../../../plugin/bin/lib/lane/wait-bound');
const { readState } = require('../../../plugin/bin/lib/lane/state');
const { chmodDenialSkip } = require('../../helpers/root');

function mk(over = {}) {
  return {
    v: 1, id: '1000-' + process.pid + '-abc', kind: 'call', state: 'waiting', pid: process.pid, shellPid: null,
    callId: 'toolu_1', sessionId: 's1', asker: 'main', agentId: null, repositoryKey: '/r/.git', repository: 'r',
    worktree: 'w', commands: ['test'], weight: 2, waitBoundMs: 1000, askedAt: '2026-12-08T10:00:00.000Z',
    startedAt: null, mode: 'recording', ...over,
  };
}
const holder = (pid, over = {}) => ({ lane: 'full', index: 0, pid, cwd: '/x', startedAt: 't', ...over });

test('AC1.1 AC1.2: laneCapacity reads availableParallelism, else cpus().length', () => {
  assert.equal(Q.laneCapacity({ osImpl: { availableParallelism: () => 12 } }), 12);
  assert.equal(Q.laneCapacity({ osImpl: { cpus: () => new Array(18).fill({}) } }), 18);
  assert.equal(Q.laneCapacity({ osImpl: { availableParallelism: 5, cpus: () => [1, 2] } }), 2);
});

test('AC2.1 AC2.2: hasRoom', () => {
  assert.equal(Q.hasRoom({ inUse: 8, weight: 4, capacity: 12 }), true);
  assert.equal(Q.hasRoom({ inUse: 9, weight: 4, capacity: 12 }), false);
  assert.equal(Q.hasRoom({ inUse: 0, weight: 14, capacity: 12 }), true);
  assert.equal(Q.hasRoom({ inUse: 1, weight: 14, capacity: 12 }), false);
});

test('AC3.1: a lighter later call passes a heavier earlier one until it has waited 60 s', () => {
  const T = Date.parse('2026-12-08T10:00:00.000Z');
  const earlier = mk({ id: 'a', weight: 6, askedAt: new Date(T).toISOString() });
  const later = mk({ id: 'b', weight: 2, askedAt: new Date(T + 1000).toISOString() });
  const waiting = [later, earlier];
  assert.equal(Q.mayAdmit({ entry: later, waiting, inUse: 8, capacity: 12, now: T + 59000 }), true);
  assert.equal(Q.mayAdmit({ entry: later, waiting, inUse: 8, capacity: 12, now: T + 60000 }), false);
});

test('AC3.2: of two waiting calls that both fit, the earlier is admitted first', () => {
  const T = '2026-12-08T10:00:00.000Z';
  const a = mk({ id: 'a', weight: 2, askedAt: T });
  const b = mk({ id: 'b', weight: 2, askedAt: '2026-12-08T10:00:01.000Z' });
  const now = Date.parse(T) + 1000;
  assert.equal(Q.mayAdmit({ entry: a, waiting: [a, b], inUse: 0, capacity: 12, now }), true);
  assert.equal(Q.mayAdmit({ entry: b, waiting: [a, b], inUse: 0, capacity: 12, now }), false);
  const c = mk({ id: 'c', askedAt: T });
  const d2 = mk({ id: 'd', askedAt: T });
  assert.deepEqual(Q.orderWaiting([d2, c]).map((e) => e.id), ['c', 'd']);
  assert.equal(Q.mayAdmit({ entry: d2, waiting: [c, d2], inUse: 0, capacity: 12, now }), false);
});

test('mayAdmit: a candidate missing from waiting is ordered after every waiting entry', () => {
  const earlier = mk({ id: 'a', weight: 2 });
  const ghost = mk({ id: 'z', weight: 2, askedAt: '2026-12-08T09:00:00.000Z' });
  const now = Date.parse(earlier.askedAt) + 1000;
  assert.equal(Q.mayAdmit({ entry: ghost, waiting: [earlier], inUse: 0, capacity: 12, now }), false);
});

test('orderWaiting leaves running entries out', () => {
  assert.deepEqual(Q.orderWaiting([mk({ id: 'r', state: 'running' }), mk({ id: 'w' })]).map((e) => e.id), ['w']);
});

test('AC6.1 AC6.3 AC6.4: a live slot holder outside the lane adds floor(capacity/2); a stale lock adds 0; subset and quick count the same', () => {
  const base = scratchDir('ct-q-');
  const put = (sub, name, pid) => {
    const dir = sub ? path.join(base, sub) : base;
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, name), JSON.stringify({ pid, cwd: '/x', startedAt: 't' }));
  };
  put('', 'slot-0.lock', 101);
  put('subset', 'slot-0.lock', 102);
  put('quick', 'slot-0.lock', 103);
  put('', 'slot-1.lock', 999);
  const holders = listSlotHolders(base, { isAlive: (pid) => pid !== 999 });
  const r = Q.weightInUse({ entries: [], holders, processes: [], capacity: 12 });
  assert.equal(r.inUse, 18);
  assert.equal(r.outsideHolders.length, 3);
  assert.ok(r.outsideHolders.every((h) => h.weight === 6));
});

test('AC6.2: a holder under a running entry\'s recorded shell adds 0', () => {
  const processes = [{ pid: 500, ppid: 400 }, { pid: 400, ppid: 300 }, { pid: 300, ppid: 1 }];
  const run = (shellPid) => Q.weightInUse({
    entries: [mk({ state: 'running', shellPid, weight: 4 })], holders: [holder(500)], processes, capacity: 12,
  });
  const under = run(300);
  assert.equal(under.inUse, 4);
  assert.deepEqual(under.outsideHolders, []);
  assert.equal(run(999).inUse, 10);
});

test('AC19.1: a slot holder that is, or descends from, a self entry\'s owner adds 0, running or waiting (#6860: slot first, lane second)', () => {
  const self = mk({ kind: 'self', state: 'running', pid: 500, weight: 0 });
  const processes = [{ pid: 501, ppid: 500 }, { pid: 500, ppid: 1 }];
  assert.equal(Q.weightInUse({ entries: [self], holders: [holder(500)], processes, capacity: 12 }).inUse, 0);
  assert.equal(Q.weightInUse({ entries: [self], holders: [holder(501)], processes, capacity: 12 }).inUse, 0);
  const waitingSelf = { ...self, state: 'waiting' };
  assert.equal(Q.weightInUse({ entries: [waitingSelf], holders: [holder(500)], processes, capacity: 12 }).inUse, 0);
  assert.equal(Q.weightInUse({ entries: [waitingSelf], holders: [holder(777)], processes, capacity: 12 }).inUse, 6);
});

test('AC20.1: the outside holder\'s weight is workerCap(capacity, 1)', () => {
  for (const c of [1, 2, 12, 18]) {
    assert.equal(Q.weightInUse({ entries: [], holders: [holder(5)], processes: [], capacity: c }).inUse, workerCap(c, 1));
  }
});

test('AC8.1 AC8.2: ancestorsOf stops at pid 1, at an unknown pid, and on a cycle', () => {
  assert.deepEqual(Q.ancestorsOf(5, [{ pid: 5, ppid: 4 }, { pid: 4, ppid: 1 }]), [5, 4]);
  assert.deepEqual(Q.ancestorsOf(5, [{ pid: 5, ppid: 4 }]), [5, 4]);
  assert.deepEqual(Q.ancestorsOf(7, [{ pid: 7, ppid: 8 }, { pid: 8, ppid: 7 }]), [7, 8]);
});

test('a null process listing counts every holder', () => {
  const r = Q.weightInUse({ entries: [mk({ state: 'running', shellPid: 300, weight: 4 })], holders: [holder(500)], processes: null, capacity: 12 });
  assert.equal(r.outsideHolders.length, 1);
  assert.equal(r.inUse, 10);
});

test('needsProcesses', () => {
  assert.equal(Q.needsProcesses({ entries: [mk({ state: 'running', shellPid: 3 })], holders: [] }), false);
  assert.equal(Q.needsProcesses({ entries: [mk({ shellPid: 3 })], holders: [holder(1)] }), false);
  assert.equal(Q.needsProcesses({ entries: [mk({ kind: 'self', state: 'running' })], holders: [holder(1)] }), true);
});

test('listProcesses parses ps output and returns null when ps throws', () => {
  let seen;
  const rows = Q.listProcesses({ env: {}, exec: (cmd, args, opts) => { seen = opts; return '  1     0\n 42     1\n'; } });
  assert.deepEqual(rows, [{ pid: 1, ppid: 0 }, { pid: 42, ppid: 1 }]);
  assert.equal(seen.windowsHide, true);
  assert.equal(seen.env.LC_ALL, 'C');
  assert.equal(Q.listProcesses({ exec: () => { throw new Error('no ps'); } }), null);
});

test('laneDeps fills only absent keys', () => {
  const d = Q.laneDeps({ now: () => 5 });
  assert.equal(d.now(), 5);
  assert.equal(typeof d.sleep, 'function');
  assert.equal(d.platform, process.platform);
  assert.equal(Q.laneDeps({ platform: 'x' }).platform, 'x');
});

const QUEUE_JS = path.resolve(__dirname, '../../../plugin/bin/lib/lane/queue.js');
const ENTRIES_JS = path.resolve(__dirname, '../../../plugin/bin/lib/lane/entries.js');
const T0 = Date.parse('2026-12-09T10:00:00.000Z');
const OTHER = 4343001;
const eaccesFs = () => ({ readdirSync: () => { const e = new Error('denied'); e.code = 'EACCES'; throw e; } });
const DEAD_PID = 4343999;
let wseq = 0;

function lane({ alive = (pid) => pid === process.pid || pid === OTHER, env = {} } = {}) {
  const home = scratchDir('ct-qw-home-');
  const tmp = scratchDir('ct-qw-tmp-');
  const slots = scratchDir('ct-qw-slots-');
  const f = { home, tmp, t: T0, sleeps: 0 };
  f.deps = {
    env: { CT_LANE_HOME: home, CT_LANE_TMP: tmp, CT_TEST_SUITE_SLOT_DIR: slots, ...env },
    tmpdir: os.tmpdir(), homedir: os.homedir(), hostname: 'mac.local', platform: 'darwin',
    osImpl: { availableParallelism: () => 12 }, listProcesses: () => [],
    isAlive: (pid) => alive(pid, f),
    now: () => f.t,
    sleep: (ms) => { f.sleeps += 1; if (f.onSleep) f.onSleep(f.sleeps); f.t += ms; },
  };
  return f;
}

function laneEntry(over = {}) {
  wseq += 1;
  return mk({ id: 'w' + wseq + '-' + process.pid, askedAt: new Date(T0).toISOString(), waitBoundMs: 60000, ...over });
}

function put(f, over) {
  const e = laneEntry(over);
  writeEntry(ensureEntriesDir(f.tmp), e);
  return e;
}

const entryFiles = (f) => { try { return fs.readdirSync(entriesDir(f.tmp)).filter((n) => n.endsWith('.json')); } catch { return []; } };
const readFileEntry = (f, id) => JSON.parse(fs.readFileSync(path.join(entriesDir(f.tmp), id + '.json'), 'utf8'));

test('listProcesses bounds the ps call with LIST_TIMEOUT_MS, so a hung ps cannot hold the lane lock', () => {
  let seen = null;
  const rows = Q.listProcesses({ env: {}, exec: (cmd, args, opts) => { seen = opts; return '  42     1\n'; } });
  assert.deepEqual(rows, [{ pid: 42, ppid: 1 }]);
  assert.equal(seen.timeout, Q.LIST_TIMEOUT_MS);
  assert.equal(Q.LIST_TIMEOUT_MS, 2000);
});

function holdLock(home) {
  fs.mkdirSync(home, { recursive: true });
  const held = acquireLock(lockPath(home), { waitMs: 0 });
  assert.ok(held, 'the test could not take the lane lock');
  return () => releaseLock(held);
}

test('AC4.1 AC4.2: a call that never gets room returns after its entry\'s waitBoundMs, marked running', () => {
  assert.equal(waitBoundMs(null), 20000);
  const f = lane();
  put(f, { state: 'running', weight: 12, pid: process.pid, startedAt: new Date(T0).toISOString() });
  const me = laneEntry({ weight: 4, waitBoundMs: 20000 });
  const r = Q.waitForRoom({ entry: me, deps: f.deps });
  assert.deepEqual(r, { startedWithoutRoom: true, waitedMs: 20000, entryId: me.id });
  const onDisk = readFileEntry(f, me.id);
  assert.equal(onDisk.state, 'running');
  assert.equal(onDisk.startedAt, new Date(T0 + 20000).toISOString());
});

test('AC4.2: an entry whose waitBoundMs is null waits waitBoundMs(null), 20 s', () => {
  const f = lane();
  put(f, { state: 'running', weight: 12, startedAt: new Date(T0).toISOString() });
  const me = laneEntry({ weight: 4, waitBoundMs: null });
  assert.deepEqual(Q.waitForRoom({ entry: me, deps: f.deps }), { startedWithoutRoom: true, waitedMs: 20000, entryId: me.id });
});

test('AC4.3: a call that gets room after 38 s returns startedWithoutRoom false and waitedMs 38000', () => {
  const f = lane({ alive: (pid, fx) => pid === process.pid || (pid === OTHER && fx.t < T0 + 38000) });
  put(f, { state: 'running', weight: 12, pid: OTHER, shellPid: 777, startedAt: new Date(T0).toISOString() });
  const me = laneEntry({ weight: 4, waitBoundMs: 60000 });
  assert.deepEqual(Q.waitForRoom({ entry: me, deps: f.deps }), { startedWithoutRoom: false, waitedMs: 38000, entryId: me.id });
  assert.equal(readFileEntry(f, me.id).state, 'running');
});

test('AC4.4: while waiting, the caller\'s entry is a waiting entry with its own pid and counts in demand', () => {
  const f = lane();
  const blocker = put(f, { state: 'running', weight: 12, startedAt: new Date(T0).toISOString() });
  const me = laneEntry({ weight: 4, waitBoundMs: 20000 });
  let seen = null;
  f.onSleep = (n) => {
    if (n !== 1) return;
    const mine = readEntries(entriesDir(f.tmp), { isPidAlive: () => true }).map((r) => r.entry).filter((e) => e.id !== blocker.id);
    seen = { mine, state: readState({ deps: f.deps }) };
  };
  Q.waitForRoom({ entry: me, deps: f.deps });
  assert.ok(seen, 'sleep was called');
  assert.equal(seen.mine.length, 1);
  assert.equal(seen.mine[0].state, 'waiting');
  assert.equal(seen.mine[0].pid, process.pid);
  assert.equal(seen.state.waiting, 1);
  assert.equal(seen.state.waitingWeight, 4);
});

test('AC5.1 AC5.2 AC5.3: two waitForRoom callers in two processes are never both running', async () => {
  const home = scratchDir('ct-qw5-home-');
  const tmp = scratchDir('ct-qw5-tmp-');
  const slots = scratchDir('ct-qw5-slots-');
  const env = { ...process.env, CT_LANE_HOME: home, CT_LANE_TMP: tmp, CT_TEST_SUITE_SLOT_DIR: slots };
  const script = 'const Q=require(process.argv[1]);const {takeForRemoval}=require(process.argv[2]);const path=require("path");'
    + 'const {entriesDir}=require(path.join(path.dirname(process.argv[1]),"paths"));'
    + 'const id="c-"+process.pid;const entry={v:1,id,kind:"call",state:"waiting",pid:process.pid,shellPid:null,callId:"t",sessionId:"s",'
    + 'asker:"main",agentId:null,repositoryKey:"/r/.git",repository:"r",worktree:"w",commands:["test"],weight:7,waitBoundMs:60000,'
    + 'askedAt:new Date().toISOString(),startedAt:null,mode:"recording"};'
    + 'const r=Q.waitForRoom({entry,deps:{osImpl:{availableParallelism:()=>12}}});'
    + 'if(!r.unavailable){Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,2000);takeForRemoval(path.join(entriesDir(process.env.CT_LANE_TMP),id+".json"));}'
    + 'process.stdout.write(JSON.stringify({...r,done:Date.now()}));';
  const runs = Array.from({ length: 2 }, () => new Promise((resolve, reject) => {
    const c = spawn(process.execPath, ['-e', script, QUEUE_JS, ENTRIES_JS], { env, timeout: 30000, killSignal: 'SIGKILL', windowsHide: true });
    let out = '';
    let err = '';
    c.stdout.on('data', (b) => { out += b; });
    c.stderr.on('data', (b) => { err += b; });
    c.on('error', reject);
    c.on('close', (code) => (code === 0 ? resolve(out) : reject(new Error('child exit ' + code + ': ' + err))));
  }));
  const dir = entriesDir(tmp);
  let maxRunning = 0;
  let samples = 0;
  const sampler = setInterval(() => {
    let names = [];
    try { names = fs.readdirSync(dir).filter((n) => n.endsWith('.json')); } catch { return; }
    let running = 0;
    for (const n of names) {
      try { if (JSON.parse(fs.readFileSync(path.join(dir, n), 'utf8')).state === 'running') running += 1; } catch { /* mid-rename */ }
    }
    samples += 1;
    maxRunning = Math.max(maxRunning, running);
  }, 50);
  let outs;
  try {
    outs = (await Promise.all(runs)).map((s) => JSON.parse(s));
  } finally {
    clearInterval(sampler);
  }
  assert.ok(samples > 0, 'the parent sampled the entries dir');
  assert.ok(maxRunning <= 1, 'never two running entries at once, saw ' + maxRunning);
  outs.sort((a, b) => a.done - b.done);
  assert.equal(outs[0].unavailable, undefined);
  assert.equal(outs[1].unavailable, undefined);
  assert.equal(outs[1].startedWithoutRoom, false);
});

test('admission runs under the lane lock', () => {
  const f = lane();
  const me = laneEntry({ weight: 2 });
  let code = null;
  let fired = false;
  const baseAlive = f.deps.isAlive;
  f.deps.isAlive = (pid) => {
    if (!fired && entryFiles(f).length > 0) {
      fired = true;
      try { withLaneLock(f.home, () => {}, { waitMs: 0 }); code = 'ACQUIRED'; } catch (err) { code = err.code; }
    }
    return baseAlive(pid);
  };
  const r = Q.waitForRoom({ entry: me, deps: f.deps });
  assert.equal(fired, true, 'the seam fired');
  assert.equal(code, 'LOCK_TIMEOUT');
  assert.equal(r.startedWithoutRoom, false);
});

test('AC18.1 AC18.2: a dead waiter never blocks the queue', () => {
  const f = lane();
  put(f, { state: 'running', weight: 8, startedAt: new Date(T0).toISOString() });
  const dead = put(f, { weight: 6, pid: DEAD_PID, askedAt: new Date(T0 - 90000).toISOString() });
  const me = laneEntry({ weight: 2 });
  assert.deepEqual(Q.waitForRoom({ entry: me, deps: f.deps }), { startedWithoutRoom: false, waitedMs: 0, entryId: me.id });
  assert.equal(f.sleeps, 0);
  assert.equal(fs.existsSync(path.join(entriesDir(f.tmp), dead.id + '.json')), false);
});

test('AC17.2: waitForRoom returns unavailable at once on an fs that throws EACCES', () => {
  const f = lane();
  f.deps.fs = eaccesFs();
  const r = Q.waitForRoom({ entry: laneEntry(), deps: f.deps });
  assert.deepEqual(r, { startedWithoutRoom: false, waitedMs: 0, entryId: null, unavailable: 'EACCES: denied' });
  assert.equal(f.sleeps, 0);
});

test('AC17.3: a lane home that cannot be written returns unavailable at once, never waiting on the lock', chmodDenialSkip('root bypasses mode bits'), () => {
  const f = lane();
  fs.chmodSync(f.home, 0o555);
  try {
    const r = Q.waitForRoom({ entry: laneEntry({ waitBoundMs: 3000 }), deps: f.deps });
    assert.equal(r.startedWithoutRoom, false);
    assert.equal(r.waitedMs, 0);
    assert.equal(r.entryId, null);
    assert.match(r.unavailable, /^EACCES: /);
    assert.equal(f.sleeps, 0);
    assert.deepEqual(entryFiles(f), []);
  } finally {
    fs.chmodSync(f.home, 0o755);
  }
});

test('a busy lane lock skips the poll and keeps waiting', () => {
  const f = lane({ env: { CLAUDE_TWEAKS_LOCK_WAIT_MS: '0' } });
  const release = holdLock(f.home);
  try {
    f.onSleep = (n) => { if (n === 2) release(); };
    const me = laneEntry({ weight: 2, waitBoundMs: 20000 });
    const r = Q.waitForRoom({ entry: me, deps: f.deps });
    assert.deepEqual(r, { startedWithoutRoom: false, waitedMs: 2000, entryId: me.id });
    assert.equal(f.sleeps, 2);
  } finally {
    release();
  }
});

test('a lane lock still busy at the bound starts at the bound', () => {
  const f = lane({ env: { CLAUDE_TWEAKS_LOCK_WAIT_MS: '0' } });
  const release = holdLock(f.home);
  try {
    const me = laneEntry({ weight: 2, waitBoundMs: 20000 });
    assert.deepEqual(Q.waitForRoom({ entry: me, deps: f.deps }), { startedWithoutRoom: true, waitedMs: 20000, entryId: me.id });
    const onDisk = readFileEntry(f, me.id);
    assert.equal(onDisk.state, 'running');
    assert.equal(onDisk.startedAt, new Date(T0 + 20000).toISOString());
  } finally {
    release();
  }
});

test('an error after the entry is written removes the entry', () => {
  const f = lane();
  const blocker = put(f, { state: 'running', weight: 12, startedAt: new Date(T0).toISOString() });
  let calls = 0;
  f.deps.osImpl = { availableParallelism: () => { calls += 1; if (calls === 2) throw new Error('boom'); return 12; } };
  const me = laneEntry({ weight: 4 });
  const r = Q.waitForRoom({ entry: me, deps: f.deps });
  assert.deepEqual(r, { startedWithoutRoom: false, waitedMs: 0, entryId: null, unavailable: 'ERROR: boom' });
  assert.deepEqual(entryFiles(f), [blocker.id + '.json']);
});

test('a vanished own entry returns unavailable', () => {
  const f = lane();
  put(f, { state: 'running', weight: 12, startedAt: new Date(T0).toISOString() });
  const me = laneEntry({ weight: 4 });
  f.onSleep = (n) => { if (n === 1) fs.unlinkSync(path.join(entriesDir(f.tmp), me.id + '.json')); };
  const r = Q.waitForRoom({ entry: me, deps: f.deps });
  assert.equal(r.startedWithoutRoom, false);
  assert.equal(r.entryId, null);
  assert.equal(r.unavailable, 'ERROR: the lane entry ' + me.id + ' vanished while waiting');
});

test('AC22.1: waitForRoom writes nothing to stdout or stderr', () => {
  const writes = [];
  const out = process.stdout.write;
  const err = process.stderr.write;
  process.stdout.write = (...a) => { writes.push(['out', a]); return true; };
  process.stderr.write = (...a) => { writes.push(['err', a]); return true; };
  const results = [];
  try {
    const a = lane();
    results.push(Q.waitForRoom({ entry: laneEntry({ weight: 2 }), deps: a.deps }));
    const b = lane();
    put(b, { state: 'running', weight: 12, startedAt: new Date(T0).toISOString() });
    results.push(Q.waitForRoom({ entry: laneEntry({ weight: 4, waitBoundMs: 20000 }), deps: b.deps }));
    const c = lane();
    c.deps.fs = eaccesFs();
    results.push(Q.waitForRoom({ entry: laneEntry(), deps: c.deps }));
  } finally {
    process.stdout.write = out;
    process.stderr.write = err;
  }
  assert.deepEqual(writes, []);
  assert.equal(results[0].startedWithoutRoom, false);
  assert.equal(results[1].startedWithoutRoom, true);
  assert.equal(typeof results[2].unavailable, 'string');
});

test('AC8.1 AC8.2 AC8.3: findHoldingEntry returns the running entry whose shell pid is an ancestor, or null', () => {
  const f = lane();
  f.deps.listProcesses = () => [{ pid: 500, ppid: 400 }, { pid: 400, ppid: 1 }];
  const holding = put(f, { state: 'running', shellPid: 400, startedAt: new Date(T0).toISOString() });
  assert.equal(Q.findHoldingEntry({ pid: 500, deps: f.deps }).id, holding.id);
  assert.equal(Q.findHoldingEntry({ pid: 999, deps: f.deps }), null);
  assert.equal(Q.findHoldingEntry({ pid: 400, deps: f.deps }).id, holding.id, 'the asking pid itself is in the chain');
  const g = lane();
  g.deps.listProcesses = () => [{ pid: 500, ppid: 400 }, { pid: 400, ppid: 1 }];
  put(g, { state: 'running', shellPid: null, startedAt: new Date(T0).toISOString() });
  assert.equal(Q.findHoldingEntry({ pid: 500, deps: g.deps }), null);
});

test('findHoldingEntry reads a lane it cannot read as not holding', () => {
  const f = lane();
  put(f, { state: 'running', shellPid: 400, startedAt: new Date(T0).toISOString() });
  f.deps.listProcesses = () => { const e = new Error('denied'); e.code = 'EACCES'; throw e; };
  assert.equal(Q.findHoldingEntry({ pid: 500, deps: f.deps }), null);
  const g = lane();
  g.deps.isAlive = () => { throw new Error('boom'); };
  put(g, { state: 'running', shellPid: 400, startedAt: new Date(T0).toISOString() });
  g.deps.listProcesses = () => [{ pid: 500, ppid: 400 }, { pid: 400, ppid: 1 }];
  assert.equal(Q.findHoldingEntry({ pid: 500, deps: g.deps }), null);
});
