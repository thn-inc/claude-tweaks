'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
  CI_PR_POLL_MS, NO_CHECKS_SECONDS, STUCK_WINDOWS, MERGE_TAIL,
  prVerdict, isNoChecks, nextPollMs, headOf, ciLine, stuckCount,
} = require('../../../plugin/bin/lib/wait-for/ci-endings');

const H = '9f2c1ab' + '0'.repeat(33);
const NOW = Date.parse('2026-12-07T10:00:02Z');
const hub = { from: 'hub', commit: H, checkedAt: '2026-12-07T10:00:00Z' };

test('constants', () => {
  assert.deepEqual({ ...CI_PR_POLL_MS }, { hub: 10000, github: 60000 });
  assert.ok(Object.isFrozen(CI_PR_POLL_MS));
  assert.equal(NO_CHECKS_SECONDS, 360);
  assert.equal(STUCK_WINDOWS, 3);
});

test('AC9.1 (unit): prVerdict maps every state row of the closed table', () => {
  const rows = [
    [{ state: 'red' }, { kind: 'end', ending: 'failed' }],
    [{ state: 'inherited-red' }, { kind: 'end', ending: 'failed' }],
    [{ state: 'green' }, { kind: 'end', ending: 'finished' }],
    [{ state: 'pending', pending: ['a'], headRunCount: 1 }, { kind: 'wait', noChecks: false }],
    [{ state: 'pending', pending: [], headRunCount: 0 }, { kind: 'wait', noChecks: true }],
    [{ state: 'no-ci' }, { kind: 'wait', noChecks: true }],
    [{ state: 'read-refused', resetAt: '2026-12-07T11:00:00Z', reason: 'budget' }, { kind: 'refused', resetAt: '2026-12-07T11:00:00Z', reason: 'budget' }],
    [{ state: 'read-refused' }, { kind: 'refused', resetAt: null, reason: '' }],
    [{ state: 'read-failed', reason: 'boom' }, { kind: 'failed-read', reason: 'the PR checks read is read-failed: boom' }],
    [{ state: 'read-failed' }, { kind: 'failed-read', reason: 'the PR checks read is read-failed' }],
    [{ state: 'gh-absent' }, { kind: 'failed-read', reason: 'the PR checks read is gh-absent' }],
    [{ state: 'stale' }, { kind: 'failed-read', reason: 'unknown pr-checks state stale' }],
    [{ state: 'no-pr' }, { kind: 'failed-read', reason: 'unknown pr-checks state no-pr' }],
  ];
  for (const [e, want] of rows) assert.deepEqual(prVerdict(e), want, e.state);
});

test('AC5.1 (unit): the finished line reads exactly like the spec example', () => {
  const e = { state: 'green', headRefOid: H, failing: [], pending: [], checkCounts: { total: 7, finished: 7, running: 0 }, source: hub };
  assert.equal(ciLine('finished', { envelope: e, nowMs: NOW }),
    'CI finished for 9f2c1ab: all 7 checks passed · from the hub, checked 2 s ago · the merge step re-reads GitHub itself, so do not re-check by hand');
  assert.equal(MERGE_TAIL, 'the merge step re-reads GitHub itself, so do not re-check by hand');
});

test('the finished line without checkCounts or a head, and a bare { state } envelope, never throws', () => {
  assert.equal(ciLine('finished', { envelope: { state: 'green' }, nowMs: NOW }),
    `CI finished for the PR head: all checks passed · read from GitHub · ${MERGE_TAIL}`);
  assert.equal(ciLine('failed', { envelope: { state: 'red' }, nowMs: NOW }),
    `CI failed for the PR head: no failing names, 0 still running · read from GitHub · ${MERGE_TAIL}`);
  assert.equal(ciLine('deadline', { envelope: { state: 'pending' }, nowMs: NOW }),
    'CI still running for the PR head: 0 checks still running when the window closed · read from GitHub · decide whether to wait again');
  assert.equal(prVerdict({ state: 'green' }).ending, 'finished');
  assert.equal(headOf({ state: 'green' }), null);
  assert.equal(headOf({ headRefOid: 'abc' }), null);
  assert.equal(headOf({ headRefOid: H }), H);
});

test('AC4.1 (unit): the failed line names every failing check and how many still run', () => {
  const e = { state: 'red', headRefOid: H, failing: ['a', 'b'], pending: ['c'], checkCounts: { total: 3, finished: 2, running: 1 }, source: hub };
  const line = ciLine('failed', { envelope: e, nowMs: NOW });
  assert.ok(line.includes('a, b failed, 1 still running'), line);
  assert.ok(line.startsWith('CI failed for 9f2c1ab:'), line);
  assert.ok(line.endsWith(MERGE_TAIL), line);
  const noCounts = ciLine('failed', { envelope: { ...e, checkCounts: undefined, pending: ['c', 'd'] }, nowMs: NOW });
  assert.ok(noCounts.includes('a, b failed, 2 still running'), noCounts);
  // pr-checks.js's own shape: { name, url, inherited? }; a nameless entry falls back to its url, then '?'.
  const objects = ciLine('failed', { envelope: { ...e, failing: [{ name: 'lint', url: 'https://ci.example/1' }, { name: 'unit', url: 'https://ci.example/2', inherited: true }] }, nowMs: NOW });
  assert.ok(objects.includes(': lint, unit failed, 1 still running'), objects);
  const nameless = ciLine('failed', { envelope: { ...e, failing: [{ url: 'https://ci.example/3' }, {}] }, nowMs: NOW });
  assert.ok(nameless.includes(': https://ci.example/3, ? failed, 1 still running'), nameless);
});

test('a GitHub source, a future checkedAt and an unparseable checkedAt', () => {
  const base = { state: 'green', headRefOid: H };
  const line = (source) => ciLine('finished', { envelope: { ...base, source }, nowMs: NOW });
  assert.ok(line({ from: 'github', commit: null, checkedAt: null }).includes(' · read from GitHub · '));
  assert.ok(line({ from: 'hub', commit: H, checkedAt: '2026-12-07T10:05:00Z' }).includes('from the hub, checked 0 s ago'));
  assert.ok(line({ from: 'hub', commit: H, checkedAt: 'nonsense' }).includes(' · read from GitHub · '));
  assert.ok(line(undefined).includes(' · read from GitHub · '));
  // No clock: the hub's own checkedAt is named, never NaN.
  const noClock = ciLine('finished', { envelope: { ...base, source: hub } });
  assert.ok(noClock.includes(' · from the hub, checked at 2026-12-07T10:00:00Z · '), noClock);
  assert.ok(!noClock.includes('NaN'), noClock);
});

test('no-checks, deadline and stuck lines', () => {
  const e = { state: 'pending', headRefOid: H, pending: ['x', 'y'], checkCounts: { total: 5, finished: 3, running: 2 }, source: hub };
  assert.equal(ciLine('no-checks', { envelope: e, nowMs: NOW }),
    'No checks for 9f2c1ab: nothing ran for this commit within 360 s · from the hub, checked 2 s ago · stop waiting');
  assert.equal(ciLine('deadline', { envelope: e, nowMs: NOW }),
    'CI still running for 9f2c1ab: 3 of 5 checks finished when the window closed · from the hub, checked 2 s ago · decide whether to wait again');
  assert.equal(ciLine('deadline', { envelope: { ...e, checkCounts: undefined }, nowMs: NOW }),
    'CI still running for 9f2c1ab: 2 checks still running when the window closed · from the hub, checked 2 s ago · decide whether to wait again');
  assert.equal(ciLine('stuck', { envelope: e, nowMs: NOW }),
    'CI still running for 9f2c1ab after 3 windows on this commit · from the hub, checked 2 s ago · report it and do not wait again');
  assert.throws(() => ciLine('bogus', { envelope: e, nowMs: NOW }), /unknown CI ending/);
});

test('AC8.1 (unit): the budget-low line holds the reset time and the refusal text and ends with then run the wait again', () => {
  assert.equal(ciLine('budget-low', { resetAt: '2026-12-07T11:00:00Z', reason: 'rate limit low' }),
    'GitHub budget low until 2026-12-07T11:00:00Z: rate limit low · then run the wait again');
  assert.equal(ciLine('budget-low', { resetAt: null, reason: 'rate limit low' }),
    'GitHub budget low until the reset: rate limit low · then run the wait again');
  // No refusal text: the line drops the colon and never prints undefined.
  assert.equal(ciLine('budget-low', { resetAt: '2026-12-07T11:00:00Z' }), 'GitHub budget low until 2026-12-07T11:00:00Z · then run the wait again');
  assert.equal(ciLine('budget-low', { resetAt: null, reason: '' }), 'GitHub budget low until the reset · then run the wait again');
});

test('isNoChecks: no-ci, and pending with no entry and headRunCount 0; never with a pending name, headRunCount above 0 or no headRunCount', () => {
  assert.equal(isNoChecks({ state: 'no-ci' }), true);
  assert.equal(isNoChecks({ state: 'pending', pending: [], headRunCount: 0 }), true);
  assert.equal(isNoChecks({ state: 'pending', pending: ['a'], headRunCount: 0 }), false);
  assert.equal(isNoChecks({ state: 'pending', pending: [], headRunCount: 2 }), false);
  assert.equal(isNoChecks({ state: 'pending', pending: [] }), false);
  assert.equal(isNoChecks({ state: 'pending' }), false);
  assert.equal(isNoChecks({ state: 'green', pending: [], headRunCount: 0 }), false);
});

test('AC1.1 AC1.2 (unit): nextPollMs is 10000 for a hub source and 60000 for github, a missing source and null', () => {
  assert.equal(nextPollMs({ source: hub }), 10000);
  assert.equal(nextPollMs({ source: { from: 'github', commit: null, checkedAt: null } }), 60000);
  assert.equal(nextPollMs({ state: 'pending' }), 60000);
  assert.equal(nextPollMs(null), 60000);
});

test('stuckCount: counts earlier deadline-first closes with the same key and head; ignores a done-first close, another head, a close without head, another key and the current window', () => {
  const key = 'o/r#9';
  const other = '1'.repeat(40);
  const open = (id, k = key, target = 'ci') => ({ kind: 'open', window: id, target, key: k });
  const close = (id, reason, head) => ({ kind: 'close', window: id, reason, ...(head ? { head } : {}) });
  const waits = [
    open('w1'), close('w1', 'deadline', H),
    open('w2'), close('w2', 'deadline', H),
    open('w3'), close('w3', 'done', H), close('w3', 'deadline', H), // done first: not counted
    open('w4'), close('w4', 'deadline', other),                       // another head
    open('w5'), close('w5', 'deadline'),                              // no head
    open('w6', 'o/r#10'), close('w6', 'deadline', H),                 // another key
    open('w7', key, 'agents'), close('w7', 'deadline', H),            // another target
    open('cur'), close('cur', 'deadline', H),                         // the current window
  ];
  assert.equal(stuckCount(waits, { key, head: H, window: 'cur' }), 2);
  assert.equal(stuckCount(waits, { key, head: H, window: 'w1' }), 2); // cur counts, w1 does not
  assert.equal(stuckCount([], { key, head: H, window: 'cur' }), 0);
});
