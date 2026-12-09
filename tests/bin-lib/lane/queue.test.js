'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { scratchDir } = require('../../helpers/tmp-dir');
process.env.CT_LANE_HOME = scratchDir('ct-q-home-');
process.env.CT_LANE_TMP = scratchDir('ct-q-tmp-');
const Q = require('../../../plugin/bin/lib/lane/queue');
const { workerCap } = require('../../../plugin/bin/lib/verify/slot');
const { listSlotHolders } = require('../../../plugin/bin/lib/suite-slot');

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

test('AC19.1: a slot holder that is, or descends from, a running self entry\'s owner adds 0', () => {
  const self = mk({ kind: 'self', state: 'running', pid: 500, weight: 0 });
  const processes = [{ pid: 501, ppid: 500 }, { pid: 500, ppid: 1 }];
  assert.equal(Q.weightInUse({ entries: [self], holders: [holder(500)], processes, capacity: 12 }).inUse, 0);
  assert.equal(Q.weightInUse({ entries: [self], holders: [holder(501)], processes, capacity: 12 }).inUse, 0);
  const waitingSelf = { ...self, state: 'waiting' };
  assert.equal(Q.weightInUse({ entries: [waitingSelf], holders: [holder(500)], processes, capacity: 12 }).inUse, 6);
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
