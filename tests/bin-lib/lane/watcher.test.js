'use strict';
const test = require('node:test');
const assert = require('node:assert');
const {
  parsePsTime, programsOf, listProcesses, readCpuTotals, descendantsOf,
  FIRST_POLL_MS, FIRST_POLL_FOR_MS, POLL_MS, GIVE_BACK_MS, OUTSIDE_LOAD_EVERY_MS,
  MINUTE_START_SLACK_MS, MARKER_KEEP_MS, CPU_TOTALS_TIMEOUT_MS,
  callTextForms, findShell, claimShell, acquireShell, claimPath, releaseClaim, TAKEOVER_LOCK_STALE_MS,
} = require('../../../plugin/bin/lib/lane/watcher');
const fs = require('node:fs');
const path = require('node:path');
const { scratchDir } = require('../../helpers/tmp-dir');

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

const proc = (pid, ppid, command) => ({ pid, ppid, cpuMs: 0, command });
const NOW = new Date('2026-12-09T08:00:00.000Z');

test('callTextForms: verbatim, both quote escapes, then the \\012 variants, deduplicated', () => {
  assert.deepStrictEqual(callTextForms('plain'), ['plain']);
  assert.deepStrictEqual(callTextForms("a'b"), ["a'b", "a'\"'\"'b", "a'\\''b"]);
  assert.deepStrictEqual(callTextForms('a\nb'), ['a\nb', 'a\\012b']);
  assert.strictEqual(callTextForms("x'\ny").length, 6);
});

test('AC1.1: findShell returns the session child holding the call text', () => {
  const ps = [proc(100, 1, 'claude'), proc(202, 100, 'zsh -c eval make test'), proc(201, 100, 'zsh -c eval make test')];
  assert.strictEqual(findShell({ sessionPid: 100, callText: 'make test', processes: ps, claimed: new Set() }), 201);
});

test('AC1.2: it ignores a matching grandchild, a match under another session pid, and a claimed shell', () => {
  const base = { sessionPid: 100, callText: 'make test', claimed: new Set() };
  assert.strictEqual(findShell({ ...base, processes: [proc(300, 201, 'make test')] }), null);
  assert.strictEqual(findShell({ ...base, processes: [proc(201, 999, 'make test')] }), null);
  assert.strictEqual(findShell({ ...base, processes: [proc(201, 100, 'make test')], claimed: new Set([201]) }), null);
});

test('findShell matches the quote-escaped and \\012 forms', () => {
  const find = (callText, command) => findShell({ sessionPid: 1, callText, processes: [proc(5, 1, command)], claimed: new Set() });
  assert.strictEqual(find("echo 'x'", "zsh -c eval 'echo '\"'\"'x'\"'\"''"), 5);
  assert.strictEqual(find("echo 'x'", "zsh -c 'echo '\\''x'\\'''"), 5);
  assert.strictEqual(find("'a\nb'", "zsh -c eval 'a\\012b'"), 5);
  // a real newline, through the darwin continuation-line join
  const listed = listProcesses({ platform: 'darwin', env: {}, execFileSync: () => "  5  1  0:00.10 zsh -c eval 'a\nb'\n" });
  assert.strictEqual(findShell({ sessionPid: 1, callText: "'a\nb'", processes: listed, claimed: new Set() }), 5);
  assert.strictEqual(find('other', 'zsh -c eval x'), null);
});

function world() {
  const claimsDir = path.join(scratchDir('lane-claims-'), 'claims');
  fs.mkdirSync(claimsDir, { recursive: true });
  const processes = [
    proc(100, 1, 'claude'), proc(201, 100, 'zsh -c eval echo hi'), proc(202, 100, 'zsh -c eval echo hi'),
    proc(301, 1, 'node /x/lane-watcher.js'), proc(302, 1, 'node /x/lane-watcher.js'), proc(303, 1, 'node /x/lane-watcher.js'),
  ];
  return { claimsDir, processes };
}

test('AC2.1, AC2.2: two watchers claim two identical calls\' shells', () => {
  const { claimsDir, processes } = world();
  const a = (watcherPid) => acquireShell({ sessionPid: 100, callText: 'echo hi', processes, claimsDir, watcherPid, now: NOW });
  const first = a(301);
  const second = a(302);
  assert.deepStrictEqual([first, second], [201, 202]);
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(claimPath(claimsDir, 201), 'utf8')),
    { v: 1, watcherPid: 301, shellPid: 201, claimedAt: NOW.toISOString() });
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(claimsDir, 'shell-202.claim'), 'utf8')),
    { v: 1, watcherPid: 302, shellPid: 202, claimedAt: NOW.toISOString() });
  assert.strictEqual(a(303), null);
});

function seed(claimsDir, shellPid, body) {
  fs.writeFileSync(claimPath(claimsDir, shellPid), typeof body === 'string' ? body : JSON.stringify(body));
}

test('AC17.1: a claim whose watcherPid is gone is deleted and claimed anew', () => {
  const { claimsDir, processes } = world();
  seed(claimsDir, 201, { v: 1, watcherPid: 999, shellPid: 201, claimedAt: 'x' });
  assert.strictEqual(claimShell({ claimsDir, shellPid: 201, watcherPid: 301, processes, now: NOW }), true);
  assert.strictEqual(JSON.parse(fs.readFileSync(claimPath(claimsDir, 201), 'utf8')).watcherPid, 301);
});

test('AC17.2: a claim whose watcherPid runs something other than lane-watcher.js is deleted and claimed anew', () => {
  const { claimsDir, processes } = world();
  processes.push(proc(400, 1, 'vim notes.md'));
  seed(claimsDir, 201, { v: 1, watcherPid: 400, shellPid: 201, claimedAt: 'x' });
  assert.strictEqual(claimShell({ claimsDir, shellPid: 201, watcherPid: 301, processes, now: NOW }), true);
  assert.strictEqual(JSON.parse(fs.readFileSync(claimPath(claimsDir, 201), 'utf8')).watcherPid, 301);
});

test('AC17.3: a claim held by a live lane-watcher.js process is skipped', () => {
  const { claimsDir, processes } = world();
  const body = JSON.stringify({ v: 1, watcherPid: 302, shellPid: 201, claimedAt: 'x' });
  seed(claimsDir, 201, body);
  assert.strictEqual(claimShell({ claimsDir, shellPid: 201, watcherPid: 301, processes, now: NOW }), false);
  assert.strictEqual(fs.readFileSync(claimPath(claimsDir, 201), 'utf8'), body);
});

test('RF5: an unparseable claim file is skipped and left in place', () => {
  const { claimsDir, processes } = world();
  seed(claimsDir, 201, '{not json');
  assert.strictEqual(claimShell({ claimsDir, shellPid: 201, watcherPid: 301, processes, now: NOW }), false);
  assert.strictEqual(fs.readFileSync(claimPath(claimsDir, 201), 'utf8'), '{not json');
  // acquireShell moves on to the next shell
  assert.strictEqual(acquireShell({ sessionPid: 100, callText: 'echo hi', processes, claimsDir, watcherPid: 301, now: NOW }), 202);
});

test('findShell: an empty call text matches nothing', () => {
  const ps = [proc(201, 100, 'zsh -c eval x')];
  assert.strictEqual(findShell({ sessionPid: 100, callText: '', processes: ps, claimed: new Set() }), null);
});

test('claimShell: three watchers on one stale claim leave exactly one owner', () => {
  const { claimsDir, processes } = world();
  const file = claimPath(claimsDir, 201);
  seed(claimsDir, 201, { v: 1, watcherPid: 999, shellPid: 201, claimedAt: 'x' });
  const results = {};
  const run = (name, watcherPid, fsImpl) => {
    results[name] = claimShell({ claimsDir, shellPid: 201, watcherPid, processes, now: NOW, fsImpl });
  };
  // B reads the stale claim, then A runs its whole claim; when B makes its first change (a rename
  // aside or the takeover lock), C runs its whole claim.
  let paused = false;
  let cRan = false;
  const afterFirstChange = () => {
    if (cRan) return;
    cRan = true;
    run('c', 303, fs);
  };
  const racing = { ...fs,
    readFileSync: (p, enc) => {
      const text = fs.readFileSync(p, enc);
      if (p === file && !paused) { paused = true; run('a', 301, fs); }
      return text;
    },
    renameSync: (x, y) => { fs.renameSync(x, y); afterFirstChange(); },
    writeFileSync: (p, j, o) => {
      fs.writeFileSync(p, j, o);
      if (String(p).endsWith('.takeover')) afterFirstChange();
    },
  };
  run('b', 302, racing);
  const winners = Object.keys(results).filter((k) => results[k]);
  assert.strictEqual(winners.length, 1, JSON.stringify(results));
  const owner = { a: 301, b: 302, c: 303 }[winners[0]];
  assert.deepStrictEqual(fs.readdirSync(claimsDir), ['shell-201.claim']);
  assert.strictEqual(JSON.parse(fs.readFileSync(file, 'utf8')).watcherPid, owner);
});

test('claimShell: a takeover lock left by another watcher leaves the shell taken', () => {
  const { claimsDir, processes } = world();
  seed(claimsDir, 201, { v: 1, watcherPid: 999, shellPid: 201, claimedAt: 'x' });
  lockAged(claimsDir, 1000);
  assert.strictEqual(claimShell({ claimsDir, shellPid: 201, watcherPid: 301, processes, now: NOW }), false);
  assert.strictEqual(JSON.parse(fs.readFileSync(claimPath(claimsDir, 201), 'utf8')).watcherPid, 999);
});

test('claimShell: staleness is judged against a listing taken after the claim was read', () => {
  const { claimsDir, processes } = world();
  // watcher 303 started after this watcher's snapshot (processes) and already wrote its claim
  seed(claimsDir, 201, { v: 1, watcherPid: 303, shellPid: 201, claimedAt: 'x' });
  const fresh = processes.concat([proc(304, 1, 'node /x/lane-watcher.js')]);
  const snapshot = processes.filter((p) => p.pid !== 303);
  const listProcesses = () => fresh;
  assert.strictEqual(claimShell({ claimsDir, shellPid: 201, watcherPid: 302, processes: snapshot, listProcesses, now: NOW }), false);
  assert.strictEqual(JSON.parse(fs.readFileSync(claimPath(claimsDir, 201), 'utf8')).watcherPid, 303);
  assert.deepStrictEqual(fs.readdirSync(claimsDir), ['shell-201.claim']);
});

test('claimShell: the listing is taken again under the takeover lock', () => {
  const { claimsDir, processes } = world();
  seed(claimsDir, 201, { v: 1, watcherPid: 999, shellPid: 201, claimedAt: 'x' });
  let calls = 0;
  // the first listing says 999 is gone; by the second, a lane-watcher runs as 999
  const listProcesses = () => { calls += 1; return calls === 1 ? processes : processes.concat([proc(999, 1, 'node lane-watcher.js')]); };
  assert.strictEqual(claimShell({ claimsDir, shellPid: 201, watcherPid: 302, processes, listProcesses, now: NOW }), false);
  assert.strictEqual(calls, 2);
  assert.strictEqual(JSON.parse(fs.readFileSync(claimPath(claimsDir, 201), 'utf8')).watcherPid, 999);
  assert.deepStrictEqual(fs.readdirSync(claimsDir), ['shell-201.claim']);
});

const lockAged = (claimsDir, ms) => fs.writeFileSync(claimPath(claimsDir, 201) + '.takeover',
  JSON.stringify({ v: 1, watcherPid: 999, claimedAt: new Date(NOW.getTime() - ms).toISOString() }));

test('claimShell: a takeover lock older than TAKEOVER_LOCK_STALE_MS is replaced and the takeover proceeds', () => {
  assert.strictEqual(TAKEOVER_LOCK_STALE_MS, 10000);
  const { claimsDir, processes } = world();
  seed(claimsDir, 201, { v: 1, watcherPid: 999, shellPid: 201, claimedAt: 'x' });
  lockAged(claimsDir, 20000);
  assert.strictEqual(claimShell({ claimsDir, shellPid: 201, watcherPid: 301, processes, now: NOW }), true);
  assert.deepStrictEqual(fs.readdirSync(claimsDir), ['shell-201.claim']);
  assert.strictEqual(JSON.parse(fs.readFileSync(claimPath(claimsDir, 201), 'utf8')).watcherPid, 301);
});

test('claimShell: a takeover lock younger than TAKEOVER_LOCK_STALE_MS means taken', () => {
  const { claimsDir, processes } = world();
  seed(claimsDir, 201, { v: 1, watcherPid: 999, shellPid: 201, claimedAt: 'x' });
  lockAged(claimsDir, 1000);
  assert.strictEqual(claimShell({ claimsDir, shellPid: 201, watcherPid: 301, processes, now: NOW }), false);
  assert.ok(fs.existsSync(claimPath(claimsDir, 201) + '.takeover'));
});

test('claimShell: two watchers racing on one old lock - at most one proceeds', () => {
  const { claimsDir, processes } = world();
  const lock = claimPath(claimsDir, 201) + '.takeover';
  seed(claimsDir, 201, { v: 1, watcherPid: 999, shellPid: 201, claimedAt: 'x' });
  lockAged(claimsDir, 20000);
  const results = {};
  let paused = false;
  const racing = { ...fs, readFileSync: (p, enc) => {
    const text = fs.readFileSync(p, enc);
    if (p === lock && !paused) {
      paused = true;
      results.b = claimShell({ claimsDir, shellPid: 201, watcherPid: 302, processes, now: NOW, fsImpl: fs });
    }
    return text;
  } };
  results.a = claimShell({ claimsDir, shellPid: 201, watcherPid: 301, processes, now: NOW, fsImpl: racing });
  assert.strictEqual([results.a, results.b].filter(Boolean).length, 1, JSON.stringify(results));
  assert.deepStrictEqual(fs.readdirSync(claimsDir), ['shell-201.claim']);
  assert.strictEqual(JSON.parse(fs.readFileSync(claimPath(claimsDir, 201), 'utf8')).watcherPid, results.b ? 302 : 301);
});

test('acquireShell: a findShell that keeps returning a claimed pid ends with null', () => {
  const { claimsDir, processes } = world();
  seed(claimsDir, 201, '{not json');
  const stuck = () => 201;
  assert.strictEqual(acquireShell({ sessionPid: 100, callText: 'echo hi', processes, claimsDir, watcherPid: 301, now: NOW, findShellImpl: stuck }), null);
});

test('releaseClaim: removes only a claim that parses and holds this watcher', () => {
  const { claimsDir } = world();
  const file = claimPath(claimsDir, 201);
  seed(claimsDir, 201, { v: 1, watcherPid: 302, shellPid: 201, claimedAt: 'x' });
  assert.strictEqual(releaseClaim({ claimsDir, shellPid: 201, watcherPid: 301 }), false);
  assert.ok(fs.existsSync(file));
  seed(claimsDir, 201, '{not json');
  assert.strictEqual(releaseClaim({ claimsDir, shellPid: 201, watcherPid: 301 }), false);
  assert.ok(fs.existsSync(file));
  seed(claimsDir, 201, { v: 1, watcherPid: 301, shellPid: 201, claimedAt: 'x' });
  assert.strictEqual(releaseClaim({ claimsDir, shellPid: 201, watcherPid: 301 }), true);
  assert.ok(!fs.existsSync(file));
  assert.strictEqual(releaseClaim({ claimsDir, shellPid: 201, watcherPid: 301 }), false);
});

test('claimShell: losing the retry race after deleting a stale claim returns false', () => {
  const { claimsDir, processes } = world();
  seed(claimsDir, 201, { v: 1, watcherPid: 999, shellPid: 201, claimedAt: 'x' });
  const real = fs;
  let writes = 0;
  const fsImpl = { ...real, writeFileSync: (p, j, o) => {
    writes += 1;
    if (writes === 3) { const e = new Error('EEXIST'); e.code = 'EEXIST'; throw e; }
    return real.writeFileSync(p, j, o);
  }, readFileSync: real.readFileSync, unlinkSync: real.unlinkSync };
  assert.strictEqual(claimShell({ claimsDir, shellPid: 201, watcherPid: 301, processes, now: NOW, fsImpl }), false);
});
