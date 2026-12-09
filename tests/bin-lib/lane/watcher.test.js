'use strict';
const test = require('node:test');
const assert = require('node:assert');
const {
  parsePsTime, programsOf, listProcesses, readCpuTotals, descendantsOf,
  FIRST_POLL_MS, FIRST_POLL_FOR_MS, POLL_MS, GIVE_BACK_MS, OUTSIDE_LOAD_EVERY_MS,
  MINUTE_START_SLACK_MS, MARKER_KEEP_MS, CPU_TOTALS_TIMEOUT_MS,
} = require('../../../plugin/bin/lib/lane/watcher');

function fakeExec(answer) {
  const calls = [];
  const fn = (file, args, opts) => {
    calls.push({ file, args, opts });
    return typeof answer === 'function' ? answer(file, args, opts) : answer;
  };
  fn.calls = calls;
  return fn;
}
const fakeFs = (files) => ({
  readdirSync: () => Array.from(new Set(Object.keys(files).map((k) => k.split('/')[2]))).concat(['self']),
  readFileSync: (p) => {
    if (!(p in files)) throw new Error('ENOENT ' + p);
    return files[p];
  },
});
// fields after the last ")": state ppid pgrp session tty tpgid flags minflt cminflt majflt cmajflt utime stime cutime cstime
const stat = (pid, comm, ppid, u, s, cu, cs) =>
  pid + ' (' + comm + ') S ' + ppid + ' 1 1 0 -1 0 0 0 0 0 ' + u + ' ' + s + ' ' + cu + ' ' + cs + ' 20 0 1 0 5 0 0';

test('constants', () => {
  assert.deepStrictEqual(
    [FIRST_POLL_MS, FIRST_POLL_FOR_MS, POLL_MS, GIVE_BACK_MS, OUTSIDE_LOAD_EVERY_MS, MINUTE_START_SLACK_MS, MARKER_KEEP_MS, CPU_TOTALS_TIMEOUT_MS],
    [50, 5000, 1000, 30000, 60000, 2000, 600000, 5000],
  );
});

test('parsePsTime', () => {
  assert.strictEqual(parsePsTime('0:01.50'), 1500);
  assert.strictEqual(parsePsTime('12:03.25'), 723250);
  assert.strictEqual(parsePsTime('1:02:03.00'), 3723000);
  assert.strictEqual(parsePsTime('2-01:00:00.00'), 176400000);
  assert.strictEqual(parsePsTime('x'), null);
});

test('programsOf', () => {
  assert.deepStrictEqual(programsOf('node /opt/homebrew/bin/pnpm vitest run'), ['node', 'pnpm', 'vitest']);
  assert.deepStrictEqual(programsOf('/usr/local/bin/jest.js --ci'), ['jest', '--ci']);
  assert.deepStrictEqual(programsOf('python3.11 -m x'), ['python<n>.<n>', '-m', 'x']);
});

test('darwin listProcesses: ps call shape and continuation lines', () => {
  const exec = fakeExec(
    "  10     1   0:00.10 /bin/zsh -c eval 'a\nb' && pwd -P\n  11    10   1:02.00 node x.js\n",
  );
  const list = listProcesses({ platform: 'darwin', execFileSync: exec, env: { HOME: '/h' } });
  assert.strictEqual(exec.calls.length, 1);
  const c = exec.calls[0];
  assert.strictEqual(c.file, 'ps');
  assert.deepStrictEqual(c.args, ['-axww', '-o', 'pid=,ppid=,time=,command=']);
  assert.strictEqual(c.opts.env.LC_ALL, 'C');
  assert.strictEqual(c.opts.env.TZ, 'UTC');
  assert.strictEqual(c.opts.env.HOME, '/h');
  assert.strictEqual(c.opts.windowsHide, true);
  assert.deepStrictEqual(list, [
    { pid: 10, ppid: 1, cpuMs: 100, command: "/bin/zsh -c eval 'a\nb' && pwd -P" },
    { pid: 11, ppid: 10, cpuMs: 62000, command: 'node x.js' },
  ]);
});

test('darwin listProcesses: a leading line with no head is dropped, not attached', () => {
  const exec = fakeExec("orphan continuation\n  11    10   0:01.00 sleep 1\n");
  assert.deepStrictEqual(listProcesses({ platform: 'darwin', execFileSync: exec, env: {} }), [
    { pid: 11, ppid: 10, cpuMs: 1000, command: 'sleep 1' },
  ]);
});

test('linux listProcesses: stat split after the last ")", CLK_TCK once, cmdline NULs', () => {
  const exec = fakeExec((file) => {
    assert.strictEqual(file, 'getconf');
    return '200\n';
  });
  const fsImpl = fakeFs({
    '/proc/12/stat': stat(12, 'a) b (c', 7, 100, 100, 4, 6),
    '/proc/12/cmdline': 'node\0x.js\0--ci\0',
    '/proc/13/stat': stat(13, 'sh', 12, 20, 0, 0, 0),
    '/proc/13/cmdline': 'sleep\0 1\0',
  });
  const list = listProcesses({ platform: 'linux', execFileSync: exec, fsImpl, env: {} });
  assert.strictEqual(exec.calls.length, 1);
  assert.deepStrictEqual(exec.calls[0].args, ['CLK_TCK']);
  assert.strictEqual(exec.calls[0].opts.windowsHide, true);
  assert.deepStrictEqual(list, [
    { pid: 12, ppid: 7, cpuMs: 1000, command: 'node x.js --ci' },
    { pid: 13, ppid: 12, cpuMs: 100, command: 'sleep  1' },
  ]);
});

test('linux readCpuTotals: fields 14-17, an unreadable pid is left out', () => {
  const exec = fakeExec('100\n');
  const fsImpl = fakeFs({ '/proc/12/stat': stat(12, 'x', 1, 50, 50, 25, 25) });
  const m = readCpuTotals([12, 13], { platform: 'linux', execFileSync: exec, fsImpl, env: {} });
  assert.deepStrictEqual([...m], [[12, { ownMs: 1000, childrenMs: 500 }]]);
});

function rusageRow(pid, rc, user, sys, cuser, csys) {
  const b = Buffer.alloc(320);
  b.writeBigUInt64LE(BigInt(user), 16);
  b.writeBigUInt64LE(BigInt(sys), 24);
  b.writeBigUInt64LE(BigInt(cuser), 96);
  b.writeBigUInt64LE(BigInt(csys), 104);
  return pid + ' ' + rc + ' ' + b.toString('base64');
}
function timebase(numer, denom) {
  const b = Buffer.alloc(8);
  b.writeUInt32LE(numer, 0);
  b.writeUInt32LE(denom, 4);
  return b.toString('base64');
}

test('darwin readCpuTotals: one osascript call, exact ms, rc != 0 left out', () => {
  const out = [timebase(1, 1), rusageRow(12, 0, 1500000000, 500000000, 2000000, 1000000), rusageRow(13, -1, 1, 1, 1, 1)].join('\n');
  const exec = fakeExec(out);
  const m = readCpuTotals([12, 13], { platform: 'darwin', execFileSync: exec, env: {} });
  assert.strictEqual(exec.calls.length, 1);
  const c = exec.calls[0];
  assert.strictEqual(c.file, '/usr/bin/osascript');
  assert.deepStrictEqual(c.args.slice(0, 3), ['-l', 'JavaScript', '-e']);
  assert.strictEqual(typeof c.args[3], 'string');
  assert.deepStrictEqual(c.args.slice(4), ['12', '13']);
  assert.strictEqual(c.opts.timeout, 5000);
  assert.strictEqual(c.opts.windowsHide, true);
  assert.deepStrictEqual([...m], [[12, { ownMs: 2000, childrenMs: 3 }]]);
});

test('darwin readCpuTotals: a failing call throws; no pids means no call', () => {
  const boom = fakeExec(() => { throw new Error('ETIMEDOUT'); });
  assert.throws(() => readCpuTotals([12], { platform: 'darwin', execFileSync: boom, env: {} }), /ETIMEDOUT/);
  const none = fakeExec('');
  assert.strictEqual(readCpuTotals([], { platform: 'darwin', execFileSync: none, env: {} }).size, 0);
  assert.strictEqual(none.calls.length, 0);
});

test('descendantsOf is breadth-first, parent before child', () => {
  const ps = [
    { pid: 2, ppid: 1 }, { pid: 5, ppid: 2 }, { pid: 3, ppid: 1 }, { pid: 4, ppid: 3 }, { pid: 9, ppid: 8 },
  ];
  assert.deepStrictEqual(descendantsOf(1, ps).map((p) => p.pid), [2, 3, 5, 4]);
});
