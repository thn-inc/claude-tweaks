'use strict';
const test = require('node:test');
const assert = require('node:assert');
const {
  parsePsTime, programsOf, listProcesses, readCpuTotals, descendantsOf, CPU_TOTALS_TIMEOUT_MS,
} = require('../../../plugin/bin/lib/lane/proc-read');
const {
  callTextForms, findShell, claimShell, acquireShell, claimPath, releaseClaim, TAKEOVER_LOCK_STALE_MS, releaseLock,
} = require('../../../plugin/bin/lib/lane/shell-claim');
const { totalsPids, callFigure, commandCpu, idleCores, laneFigures } = require('../../../plugin/bin/lib/lane/command-cpu');
const {
  OUTSIDE_LOAD_EVERY_MS, MINUTE_START_SLACK_MS, MARKER_KEEP_MS, createOutsideLoad,
} = require('../../../plugin/bin/lib/lane/outside-load');
const { FIRST_POLL_MS, FIRST_POLL_FOR_MS, POLL_MS, GIVE_BACK_MS, SEARCH_BOUND_MS, watch } = require('../../../plugin/bin/lib/lane/watcher');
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
  assert.strictEqual(c.file, '/bin/ps', 'by absolute path, so a thin hook PATH still finds it');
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

test('a garbled timebase line, or no readable row at all, makes the totals read throw', () => {
  const row = rusageRow(12, 0, 1, 1, 1, 1);
  const read = (out) => readCpuTotals([12], { platform: 'darwin', execFileSync: fakeExec(out), env: {} });
  assert.throws(() => read('junk\n' + row), /unreadable/i);
  assert.throws(() => read(timebase(1, 1) + '\njunk row\nmore junk'), /unreadable/i);
  assert.throws(() => read(timebase(1, 1)), /unreadable/i);
  assert.strictEqual(read(timebase(1, 1) + '\n' + rusageRow(12, -1, 1, 1, 1, 1)).size, 0, 'a pid that could not be read is left out, not a failure');
});

test('a timebase with a zero denominator makes the totals read throw', () => {
  const read = (out) => readCpuTotals([12], { platform: 'darwin', execFileSync: fakeExec(out), env: {} });
  assert.throws(() => read(timebase(1, 0) + '\n' + rusageRow(12, 0, 1, 1, 1, 1)), /unreadable/i);
});

test('readCpuTotals passes its env to every child it starts', () => {
  const env = { ONLY_THIS: '1' };
  const mac = fakeExec(timebase(1, 1) + '\n' + rusageRow(12, 0, 1, 1, 1, 1));
  readCpuTotals([12], { platform: 'darwin', execFileSync: mac, env });
  assert.deepStrictEqual(mac.calls[0].opts.env, env);
  const lin = fakeExec('100\n');
  readCpuTotals([12], { platform: 'linux', execFileSync: lin, fsImpl: fakeFs({ '/proc/12/stat': stat(12, 'x', 1, 1, 1, 1, 1) }), env });
  assert.strictEqual(lin.calls[0].file, 'getconf');
  assert.deepStrictEqual(lin.calls[0].opts.env, env);
});

test('releaseLock removes a lock file only while it carries the given nonce', () => {
  const dir = scratchDir('ct-rl-');
  const target = path.join(dir, 'x.lock');
  fs.writeFileSync(target, JSON.stringify({ v: 1, nonce: 'aaaa' }));
  releaseLock(target, 'bbbb', fs);
  assert.strictEqual(fs.existsSync(target), true, "another holder's nonce leaves it");
  releaseLock(target, 'aaaa', fs);
  assert.strictEqual(fs.existsSync(target), false);
  releaseLock(target, 'aaaa', fs);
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

test('findShell prefers a shell whose eval holds exactly the call text over a longer call holding it', () => {
  const evalOf = (text) => "/bin/zsh -c source /tmp/snap && eval '" + text + "' < /dev/null && pwd -P >| /tmp/cwd";
  const ps = [proc(201, 100, evalOf('npm test -- foo')), proc(205, 100, evalOf('npm test')), proc(209, 100, evalOf('npm test'))];
  assert.strictEqual(findShell({ sessionPid: 100, callText: 'npm test', processes: ps, claimed: new Set() }), 205);
  assert.strictEqual(findShell({ sessionPid: 100, callText: 'npm test', processes: ps, claimed: new Set([205, 209]) }), 201,
    'with no anchored match left, the plain substring match is the fallback');
  assert.strictEqual(findShell({ sessionPid: 100, callText: "echo 'x'", processes: [proc(7, 100, evalOf("echo '\\''x'\\'' && more")), proc(8, 100, evalOf("echo '\\''x'\\''"))], claimed: new Set() }), 8,
    'an escaped form is anchored too');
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
  const a = (watcherPid) => acquireShell({ sessionPid: 100, callText: 'echo hi', processes, listProcesses: () => processes, claimsDir, watcherPid, now: NOW });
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
  assert.strictEqual(claimShell({ claimsDir, shellPid: 201, watcherPid: 301, processes, listProcesses: () => processes, now: NOW }), true);
  assert.strictEqual(JSON.parse(fs.readFileSync(claimPath(claimsDir, 201), 'utf8')).watcherPid, 301);
});

test('AC17.2: a claim whose watcherPid runs something other than lane-watcher.js is deleted and claimed anew', () => {
  const { claimsDir, processes } = world();
  processes.push(proc(400, 1, 'vim notes.md'));
  seed(claimsDir, 201, { v: 1, watcherPid: 400, shellPid: 201, claimedAt: 'x' });
  assert.strictEqual(claimShell({ claimsDir, shellPid: 201, watcherPid: 301, processes, listProcesses: () => processes, now: NOW }), true);
  assert.strictEqual(JSON.parse(fs.readFileSync(claimPath(claimsDir, 201), 'utf8')).watcherPid, 301);
});

test('AC17.3: a claim held by a live lane-watcher.js process is skipped', () => {
  const { claimsDir, processes } = world();
  const body = JSON.stringify({ v: 1, watcherPid: 302, shellPid: 201, claimedAt: 'x' });
  seed(claimsDir, 201, body);
  assert.strictEqual(claimShell({ claimsDir, shellPid: 201, watcherPid: 301, processes, listProcesses: () => processes, now: NOW }), false);
  assert.strictEqual(fs.readFileSync(claimPath(claimsDir, 201), 'utf8'), body);
});

test('an unparseable claim file is skipped and left in place', () => {
  const { claimsDir, processes } = world();
  seed(claimsDir, 201, '{not json');
  assert.strictEqual(claimShell({ claimsDir, shellPid: 201, watcherPid: 301, processes, listProcesses: () => processes, now: NOW }), false);
  assert.strictEqual(fs.readFileSync(claimPath(claimsDir, 201), 'utf8'), '{not json');
  // acquireShell moves on to the next shell
  assert.strictEqual(acquireShell({ sessionPid: 100, callText: 'echo hi', processes, listProcesses: () => processes, claimsDir, watcherPid: 301, now: NOW }), 202);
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
    results[name] = claimShell({ claimsDir, shellPid: 201, watcherPid, processes, listProcesses: () => processes, now: NOW, fsImpl });
  };
  // B reads the stale claim, then A runs its whole claim; when B makes its first change (creating
  // the .takeover lock, under which it would unlink the stale claim), C runs its whole claim.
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
  assert.strictEqual(claimShell({ claimsDir, shellPid: 201, watcherPid: 301, processes, listProcesses: () => processes, now: NOW }), false);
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

test('claimShell: the listing is taken once, after the claim is read and before the takeover lock', () => {
  const { claimsDir, processes } = world();
  seed(claimsDir, 201, { v: 1, watcherPid: 999, shellPid: 201, claimedAt: 'x' });
  const lock = claimPath(claimsDir, 201) + '.takeover';
  const seen = [];
  // 999 is absent from a listing taken after its claim existed, so that claim's writer is gone for good:
  // a lane-watcher later running as a reused 999 cannot have written it.
  const listProcesses = () => {
    seen.push(fs.existsSync(lock));
    return seen.length === 1 ? processes : processes.concat([proc(999, 1, 'node lane-watcher.js')]);
  };
  assert.strictEqual(claimShell({ claimsDir, shellPid: 201, watcherPid: 302, processes, listProcesses, now: NOW }), true);
  assert.deepStrictEqual(seen, [false]);
  assert.strictEqual(JSON.parse(fs.readFileSync(claimPath(claimsDir, 201), 'utf8')).watcherPid, 302);
  assert.deepStrictEqual(fs.readdirSync(claimsDir), ['shell-201.claim']);
});

const lockAged = (claimsDir, ms) => fs.writeFileSync(claimPath(claimsDir, 201) + '.takeover',
  JSON.stringify({ v: 1, watcherPid: 999, claimedAt: new Date(NOW.getTime() - ms).toISOString() }));

test('claimShell: a takeover lock older than TAKEOVER_LOCK_STALE_MS is replaced and the takeover proceeds', () => {
  assert.strictEqual(TAKEOVER_LOCK_STALE_MS, 10000);
  const { claimsDir, processes } = world();
  seed(claimsDir, 201, { v: 1, watcherPid: 999, shellPid: 201, claimedAt: 'x' });
  lockAged(claimsDir, 20000);
  assert.strictEqual(claimShell({ claimsDir, shellPid: 201, watcherPid: 301, processes, listProcesses: () => processes, now: NOW }), true);
  assert.deepStrictEqual(fs.readdirSync(claimsDir), ['shell-201.claim']);
  assert.strictEqual(JSON.parse(fs.readFileSync(claimPath(claimsDir, 201), 'utf8')).watcherPid, 301);
});

test('claimShell: a takeover lock younger than TAKEOVER_LOCK_STALE_MS means taken', () => {
  const { claimsDir, processes } = world();
  seed(claimsDir, 201, { v: 1, watcherPid: 999, shellPid: 201, claimedAt: 'x' });
  lockAged(claimsDir, 1000);
  assert.strictEqual(claimShell({ claimsDir, shellPid: 201, watcherPid: 301, processes, listProcesses: () => processes, now: NOW }), false);
  assert.ok(fs.existsSync(claimPath(claimsDir, 201) + '.takeover'));
});

test('claimShell: two watchers racing on one old lock - at most one proceeds', () => {
  const { claimsDir, processes } = world();
  const lock = claimPath(claimsDir, 201) + '.takeover';
  seed(claimsDir, 201, { v: 1, watcherPid: 999, shellPid: 201, claimedAt: 'x' });
  lockAged(claimsDir, 20000);
  const results = {};
  let paused = false;
  // lockIdentity reads the lock through a descriptor: once A has opened the old lock, B runs its
  // whole claim, breaking that lock and taking the shell, before A reads what it opened.
  const racing = { ...fs, openSync: (p, flags) => {
    const fd = fs.openSync(p, flags);
    if (p === lock && !paused) {
      paused = true;
      results.b = claimShell({ claimsDir, shellPid: 201, watcherPid: 302, processes, listProcesses: () => processes, now: NOW, fsImpl: fs });
    }
    return fd;
  } };
  results.a = claimShell({ claimsDir, shellPid: 201, watcherPid: 301, processes, listProcesses: () => processes, now: NOW, fsImpl: racing });
  assert.strictEqual(paused, true, 'the second watcher ran while the first held the old lock open');
  assert.strictEqual([results.a, results.b].filter(Boolean).length, 1, JSON.stringify(results));
  assert.deepStrictEqual(fs.readdirSync(claimsDir), ['shell-201.claim']);
  assert.strictEqual(JSON.parse(fs.readFileSync(claimPath(claimsDir, 201), 'utf8')).watcherPid, results.b ? 302 : 301);
});

test('acquireShell: a findShell that keeps returning a claimed pid ends with null', () => {
  const { claimsDir, processes } = world();
  seed(claimsDir, 201, '{not json');
  const stuck = () => 201;
  assert.strictEqual(acquireShell({ sessionPid: 100, callText: 'echo hi', processes, listProcesses: () => processes, claimsDir, watcherPid: 301, now: NOW, findShellImpl: stuck }), null);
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
  const file = claimPath(claimsDir, 201);
  // Another watcher wins the create that follows the stale claim's unlink.
  let unlinked = false;
  let injected = false;
  const fsImpl = { ...real, writeFileSync: (p, j, o) => {
    if (p === file && unlinked && !injected) { injected = true; const e = new Error('EEXIST'); e.code = 'EEXIST'; throw e; }
    return real.writeFileSync(p, j, o);
  }, readFileSync: real.readFileSync, unlinkSync: (p) => {
    real.unlinkSync(p);
    if (p === file) unlinked = true;
  } };
  assert.strictEqual(claimShell({ claimsDir, shellPid: 201, watcherPid: 301, processes, listProcesses: () => processes, now: NOW, fsImpl }), false);
  assert.strictEqual(injected, true, 'the create after the unlink was the one refused');
});

// ---- Interleaving harness. Each watcher runs claimShell in its own worker thread and stops before
// every file call and every listing until the test grants it the next one, so the schedule alone
// decides the order. Listings are built when taken: the base processes, plus each watcher that has
// made its first call and not crashed (a watcher exists before it writes, never before it starts).
// A crashed watcher stops at its next call and makes no more (its finally blocks do nothing).
const { Worker } = require('node:worker_threads');
const RACE_KINDS = ['list', 'readFileSync', 'writeFileSync', 'unlinkSync', 'renameSync', 'statSync', 'openSync', 'fstatSync', 'closeSync', 'other'];
const RACE_TARGETS = ['claim', 'lock', 'marker', 'other'];
const CELLS = 8; // per worker: 0 granted, 1 arrived, 2 done, 3 result, 4 pending op, 5 started, 6 crashed

function raceWorker() {
  const { workerData } = require('node:worker_threads');
  const realFs = require('node:fs');
  const { claimShell } = require(workerData.shellClaim);
  const { index, count, runs, kinds } = workerData;
  const ctl = new Int32Array(workerData.shared);
  const b = index * 8;
  const EPOCH = count * 8;
  const crash = new Error('crashed');
  const targetOf = (p) => (typeof p !== 'string' ? 3 : /\.(break|old)-/.test(p) ? 2 : p.endsWith('.takeover') ? 1 : p.endsWith('.claim') ? 0 : 3);
  const gate = (kind, p) => {
    if (Atomics.load(ctl, b + 6)) throw crash;
    Atomics.store(ctl, b + 4, kind * 8 + targetOf(p));
    Atomics.store(ctl, b + 5, 1);
    const n = Atomics.add(ctl, b + 1, 1) + 1;
    Atomics.notify(ctl, b + 1);
    let g;
    while ((g = Atomics.load(ctl, b)) < n && !Atomics.load(ctl, b + 6)) Atomics.wait(ctl, b, g, 50);
    if (Atomics.load(ctl, b + 6)) throw crash;
  };
  const fsImpl = new Proxy(realFs, { get: (t, k) => (typeof t[k] !== 'function' ? t[k] : (...a) => {
    gate(kinds.includes(k) ? kinds.indexOf(k) : kinds.length - 1, a[0]);
    return t[k](...a);
  }) });
  for (let r = 0; r < runs.length; r++) {
    let e;
    while ((e = Atomics.load(ctl, EPOCH)) <= r) Atomics.wait(ctl, EPOCH, e, 1000);
    const run = runs[r];
    const me = run.watchers.find((w) => w.index === index);
    let result = 4;
    if (me) {
      const listProcesses = () => {
        gate(0);
        const list = run.base.slice();
        for (const w of run.watchers) {
          if (Atomics.load(ctl, w.index * 8 + 5) && !Atomics.load(ctl, w.index * 8 + 6)) {
            list.push({ pid: w.pid, ppid: 1, cpuMs: 0, command: 'node /x/lane-watcher.js' });
          }
        }
        return list;
      };
      try {
        result = claimShell({ claimsDir: run.claimsDir, shellPid: 201, watcherPid: me.pid, processes: me.snapshot,
          listProcesses, now: new Date(me.now), fsImpl }) ? 1 : 0;
      } catch (err) {
        result = err === crash ? 3 : 2;
      }
      if (Atomics.load(ctl, b + 6)) result = 3;
    }
    Atomics.store(ctl, b + 3, result);
    Atomics.store(ctl, b + 2, 1);
    Atomics.notify(ctl, b + 1);
  }
}

// runs: [{ claimsDir, base, watchers: [{ index, pid, now, snapshot }], drive(api) }]. Returns, per
// run, the results by watcher pid (1 true, 0 false, 2 threw, 3 crashed) and the calls in order.
async function raceRuns(runs) {
  const count = Math.max(...runs.map((r) => Math.max(...r.watchers.map((w) => w.index)) + 1));
  const ctl = new Int32Array(new SharedArrayBuffer(4 * (count * CELLS + 1)));
  const EPOCH = count * CELLS;
  const data = runs.map(({ claimsDir, base, watchers }) => ({ claimsDir, base, watchers }));
  const workers = [];
  for (let i = 0; i < count; i++) {
    workers.push(new Worker('(' + raceWorker.toString() + ')()', { eval: true,
      workerData: { shellClaim: require.resolve('../../../plugin/bin/lib/lane/shell-claim'), index: i, count, runs: data, kinds: RACE_KINDS, shared: ctl.buffer } }));
  }
  const errors = workers.map((w) => new Promise((_, reject) => w.on('error', reject)));
  errors.forEach((p) => p.catch(() => {}));
  const at = (i, c) => Atomics.load(ctl, i * CELLS + c);
  const settle = (i) => {
    const end = Date.now() + 30000;
    for (;;) {
      const arrived = at(i, 1);
      if (at(i, 2) || arrived === at(i, 0) + 1) return;
      if (Date.now() > end) throw new Error('watcher ' + i + ' never stopped');
      Atomics.wait(ctl, i * CELLS + 1, arrived, 20);
    }
  };
  const out = [];
  try {
    for (let r = 0; r < runs.length; r++) {
      for (let i = 0; i < count; i++) for (let c = 0; c < CELLS; c++) Atomics.store(ctl, i * CELLS + c, 0);
      Atomics.store(ctl, EPOCH, r + 1);
      Atomics.notify(ctl, EPOCH);
      for (let i = 0; i < count; i++) settle(i);
      const calls = [];
      const ran = {};
      const pending = (i) => ({ kind: RACE_KINDS[at(i, 4) >> 3], target: RACE_TARGETS[at(i, 4) & 7] });
      const api = {
        done: (i) => at(i, 2) === 1,
        pending,
        ran: (i, kind, target) => ran[i + ' ' + kind + ' ' + target] || 0,
        step(i) {
          if (api.done(i)) return;
          const p = pending(i);
          ran[i + ' ' + p.kind + ' ' + p.target] = api.ran(i, p.kind, p.target) + 1;
          ran[i + ' * ' + p.target] = api.ran(i, '*', p.target) + 1;
          calls.push(i + ':' + p.kind + ' ' + p.target);
          Atomics.add(ctl, i * CELLS, 1);
          Atomics.notify(ctl, i * CELLS);
          settle(i);
        },
        until(i, pred) { while (!api.done(i) && !pred()) api.step(i); },
        finish(i) { while (!api.done(i)) api.step(i); },
        crash(i) {
          if (api.done(i)) return;
          calls.push(i + ':crash');
          Atomics.store(ctl, i * CELLS + 6, 1);
          Atomics.notify(ctl, i * CELLS);
          settle(i);
        },
      };
      runs[r].drive(api);
      for (let i = 0; i < count; i++) api.finish(i);
      const results = {};
      for (const w of runs[r].watchers) results[w.pid] = at(w.index, 3);
      out.push({ results, calls });
    }
  } finally {
    await Promise.all(workers.map((w) => w.terminate()));
  }
  return out;
}

const RACE_NOW = NOW.getTime();
const HEX = '0123456789abcdef';
const raceLock = (ageMs) => JSON.stringify({ v: 1, watcherPid: 998, nonce: HEX, claimedAt: new Date(RACE_NOW - ageMs).toISOString() });

// One race world: the claim ('gone': its writer 999 is absent; 'reused': 999 runs vim; 'live': 304
// is a lane-watcher; 'garbled'; 'missing'), the takeover lock ('none', 'fresh', 'old', 'oldGarbled':
// an empty lock whose mtime is old), and the watchers (301, 302, 303 at indexes 0-2; each one's
// snapshot lists only the watchers before it).
function raceWorld({ claim, lock = 'none', watchers = 2, nows = [] }) {
  const claimsDir = path.join(scratchDir('lane-race-'), 'claims');
  fs.mkdirSync(claimsDir, { recursive: true });
  const base = [proc(100, 1, 'claude'), proc(201, 100, 'zsh -c eval echo hi')];
  if (claim === 'reused') base.push(proc(999, 1, 'vim notes.md'));
  if (claim === 'live') base.push(proc(304, 1, 'node /x/lane-watcher.js'));
  const file = claimPath(claimsDir, 201);
  const lockFile = file + '.takeover';
  const writer = { gone: 999, reused: 999, live: 304 }[claim];
  if (writer) fs.writeFileSync(file, JSON.stringify({ v: 1, watcherPid: writer, shellPid: 201, claimedAt: 'x' }));
  if (claim === 'garbled') fs.writeFileSync(file, '{not json');
  if (lock === 'fresh') fs.writeFileSync(lockFile, raceLock(1000));
  if (lock === 'old') fs.writeFileSync(lockFile, raceLock(20000));
  if (lock === 'oldGarbled') {
    fs.writeFileSync(lockFile, '');
    fs.utimesSync(lockFile, new Date(RACE_NOW - 20000), new Date(RACE_NOW - 20000));
  }
  const ws = [];
  for (let i = 0; i < watchers; i++) {
    ws.push({ index: i, pid: 301 + i, now: nows[i] === undefined ? RACE_NOW : nows[i],
      snapshot: base.concat(ws.map((w) => proc(w.pid, 1, 'node /x/lane-watcher.js'))) });
  }
  const initial = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
  const initialLock = fs.existsSync(lockFile) ? fs.readFileSync(lockFile, 'utf8') : null;
  return { claimsDir, base, watchers: ws, claim, lock, file, lockFile, initial, initialLock };
}

// What every interleaving must leave: at most one true; no throw; a true watcher's claim in place;
// a live or unreadable claim untouched and never taken; with no crash, an untouched claim when no
// one won, exactly one winner when the claim could be taken (stale or missing, lock not fresh),
// and no file left beyond the claim and an untouched seeded lock.
function assertRace(world, { results, calls }) {
  const why = JSON.stringify({ claim: world.claim, lock: world.lock, results, calls });
  const pids = Object.keys(results).map(Number);
  const winners = pids.filter((p) => results[p] === 1);
  const crashed = pids.some((p) => results[p] === 3);
  assert.ok(pids.every((p) => results[p] !== 2), 'a watcher threw: ' + why);
  assert.ok(winners.length <= 1, 'two owners: ' + why);
  const final = fs.existsSync(world.file) ? fs.readFileSync(world.file, 'utf8') : null;
  if (winners.length) assert.strictEqual(JSON.parse(final).watcherPid, winners[0], 'the winner lost its claim: ' + why);
  if (world.claim === 'live' || world.claim === 'garbled') {
    assert.strictEqual(winners.length, 0, why);
    assert.strictEqual(final, world.initial, 'a held claim was touched: ' + why);
  }
  if (crashed) return;
  if (!winners.length) assert.strictEqual(final, world.initial, 'a claim vanished with no owner: ' + why);
  const takeable = ['gone', 'reused', 'missing'].includes(world.claim) && (world.lock !== 'fresh' || world.claim === 'missing');
  if (takeable) assert.strictEqual(winners.length, 1, 'no owner: ' + why);
  for (const name of fs.readdirSync(world.claimsDir)) {
    if (name === 'shell-201.claim') continue;
    assert.strictEqual(name, 'shell-201.claim.takeover', 'left behind: ' + name + ' ' + why);
    assert.strictEqual(fs.readFileSync(world.lockFile, 'utf8'), world.initialLock, 'a lock left behind: ' + why);
  }
}

async function race(worldOpts, drive) {
  const world = raceWorld(worldOpts);
  const [outcome] = await raceRuns([{ ...world, drive }]);
  assertRace(world, outcome);
  return outcome;
}

const POSIX_ONLY = { skip: process.platform === 'win32' && 'the lane never starts on Windows' };
// calls on the lock so far (the create attempt, then its read)
const lockCalls = (api, i) => api.ran(i, '*', 'lock');
const aboutToReread = (api, i) => () => {
  const p = api.pending(i);
  return p.kind === 'readFileSync' && p.target === 'claim' && api.ran(i, 'readFileSync', 'claim') >= 1;
};

test('race: two breakers of one old lock - the reviewer\'s interleaving leaves one owner', POSIX_ONLY, async () => {
  // X and Y both judge the old lock old; X breaks it and takes the lock; Y then acts on the lock
  // path (which now holds X's lock); each re-reads the claim in turn.
  await race({ claim: 'gone', lock: 'old' }, (api) => {
    api.until(0, () => lockCalls(api, 0) >= 2);
    api.until(1, () => lockCalls(api, 1) >= 2);
    api.until(0, aboutToReread(api, 0));
    api.until(1, aboutToReread(api, 1));
    api.step(0);
    api.step(1);
  });
});

test('race: a holder whose now lags keeps its lock against a breaker, and finishes', POSIX_ONLY, async () => {
  // X's caller computed now 20 s ago (acquireShell reuses it across shells and listings). X takes the
  // lock and judges the claim under it; Y then runs whole; then X finishes.
  const { results } = await race({ claim: 'gone', nows: [RACE_NOW - 20000, RACE_NOW] }, (api) => {
    api.until(0, () => api.pending(0).kind === 'unlinkSync' && api.pending(0).target === 'claim');
    api.finish(1);
  });
  assert.deepStrictEqual(results, { 301: 1, 302: 0 });
});

test('race: three watchers on a stale claim, listings taken at different times, an old lock', POSIX_ONLY, async () => {
  // 303 starts late (absent from the others' listings); 301 and 302 both judge the old lock old and
  // break it in turn; 303 runs whole while both are past the break; then each re-reads the claim.
  await race({ claim: 'gone', lock: 'old', watchers: 3 }, (api) => {
    api.until(0, () => lockCalls(api, 0) >= 2);
    api.until(1, () => lockCalls(api, 1) >= 2);
    api.until(0, aboutToReread(api, 0));
    api.until(1, aboutToReread(api, 1));
    api.finish(2);
    api.step(0);
    api.step(1);
  });
});

test('race: a claim replaced between the read and the takeover lock is not taken', POSIX_ONLY, async () => {
  // X judges the stale claim and stops before the lock; Y takes the shell over whole; X's re-read
  // under the lock finds Y's claim, not the bytes it judged.
  const { results } = await race({ claim: 'gone' }, (api) => {
    api.until(0, () => api.ran(0, 'list', 'other') >= 1);
    api.finish(1);
  });
  assert.deepStrictEqual(results, { 301: 0, 302: 1 });
});

// A seeded pseudo-random walk: deterministic per seed.
function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let x = Math.imul(s ^ (s >>> 15), 1 | s);
    x ^= x + Math.imul(x ^ (x >>> 7), 61 | x);
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

test('race: seeded interleavings of two and three watchers over every claim and lock state', POSIX_ONLY, async () => {
  const worlds = [];
  const runs = [];
  let seed = 1;
  for (const claim of ['gone', 'reused', 'live', 'garbled', 'missing']) {
    for (const lock of ['none', 'fresh', 'old', 'oldGarbled']) {
      for (const watchers of [2, 3]) {
        for (let k = 0; k < 12; k++) {
          const next = rng(seed++);
          const crashOne = k % 4 === 3;
          const world = raceWorld({ claim, lock, watchers });
          worlds.push(world);
          runs.push({ ...world, drive(api) {
            const crashAt = crashOne ? 1 + Math.floor(next() * 12) : -1;
            let steps = 0;
            for (;;) {
              const live = world.watchers.map((w) => w.index).filter((i) => !api.done(i));
              if (!live.length) return;
              const i = live[Math.floor(next() * live.length)];
              if (steps++ === crashAt) { api.crash(i); continue; }
              const n = 1 + Math.floor(next() * 3);
              for (let j = 0; j < n; j++) api.step(i);
            }
          } });
        }
      }
    }
  }
  const outcomes = await raceRuns(runs);
  outcomes.forEach((o, n) => assertRace(worlds[n], o));
});

test('claimShell without listProcesses reads the real process list, never the caller\'s snapshot', POSIX_ONLY, () => {
  const { claimsDir, processes } = world();
  // a real process whose command line holds lane-watcher.js, absent from the caller's snapshot
  const child = require('node:child_process').spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)', 'lane-watcher.js'],
    { stdio: 'ignore', windowsHide: true });
  try {
    const body = JSON.stringify({ v: 1, watcherPid: child.pid, shellPid: 201, claimedAt: 'x' });
    seed(claimsDir, 201, body);
    assert.strictEqual(claimShell({ claimsDir, shellPid: 201, watcherPid: 301, processes, now: NOW }), false);
    assert.strictEqual(acquireShell({ sessionPid: 100, callText: 'echo hi', processes, claimsDir, watcherPid: 301, now: NOW }), 202);
    assert.strictEqual(fs.readFileSync(claimPath(claimsDir, 201), 'utf8'), body);
  } finally {
    child.kill();
  }
});

// ---- Task 3: per-command CPU and idle cores ----
const { commandsOf } = require('../../../plugin/bin/lib/lane/names');

const P = (pid, ppid, command) => ({ pid, ppid, cpuMs: 0, command });
const T = (rows) => new Map(Object.entries(rows).map(([pid, [ownMs, childrenMs]]) => [Number(pid), { ownMs, childrenMs }]));
const SHELL = "/bin/zsh -c source /tmp/snap && eval 'x' < /dev/null && pwd -P >| /tmp/cwd";
// A pid's assignment: its live entry, else its latest retired one (the process has gone).
const to = (assigned, pid) => {
  if (assigned.has(pid)) return assigned.get(pid).to;
  const retired = [...assigned.keys()].filter((k) => String(k).startsWith('retired:' + pid + ':'));
  return retired.length ? assigned.get(retired[retired.length - 1]).to : undefined;
};
const cmd = (text) => ({ name: text, words: text.split(' '), state: 'heavy' });

// Successive (processes, totals) pairs through commandCpu with one assigned Map; per-index maxima.
function samples(commands, pairs, shellPid = 10) {
  const assigned = new Map();
  const byCommand = commands.map(() => null);
  const docker = commands.map(() => false);
  let callMs = null;
  const each = [];
  for (const [processes, totals] of pairs) {
    const r = commandCpu({ shellPid, commands, processes, totals, assigned });
    each.push(r);
    r.byCommand.forEach((v, i) => { if (v !== null && (byCommand[i] === null || v > byCommand[i])) byCommand[i] = v; });
    r.dockerByCommand.forEach((v, i) => { if (v) docker[i] = true; });
    if (r.callMs !== null && (callMs === null || r.callMs > callMs)) callMs = r.callMs;
  }
  return { byCommand, callMs, docker, assigned, each };
}

test('AC5.1, AC5.3: tsc then vitest report 11300 and 96000, call 107300', () => {
  const commands = [cmd('pnpm exec tsc --noEmit'), cmd('pnpm vitest run')];
  const r = samples(commands, [
    [[P(10, 1, SHELL), P(11, 10, 'node /opt/homebrew/bin/pnpm exec tsc --noEmit'), P(13, 11, 'node tsc.js --noEmit')],
      T({ 10: [40, 0], 11: [300, 0], 13: [11000, 0] })],
    [[P(10, 1, SHELL), P(12, 10, 'node /opt/homebrew/bin/pnpm vitest run'), P(14, 12, 'node vitest.mjs run')],
      T({ 10: [45, 11300], 12: [500, 20000], 14: [75500, 0] })],
  ]);
  assert.deepStrictEqual(r.byCommand, [11300, 96000]);
  assert.strictEqual(r.callMs, 107300);
  assert.deepStrictEqual(r.each[1].byCommand, [0, 96000]);
  assert.strictEqual(to(r.assigned, 11), 0);
  assert.strictEqual(to(r.assigned, 12), 1);
});

test('AC5.2, AC5.4: a subtree sum counts own plus finished children', () => {
  const r = samples([cmd('make all')], [[[P(10, 1, SHELL), P(11, 10, 'make all')], T({ 10: [10, 0], 11: [200, 9000] })]]);
  assert.deepStrictEqual(r.byCommand, [9200]);
  assert.strictEqual(r.callMs, 9200);
});

test('AC5.5: a child collected into its parent is counted once', () => {
  const r = samples([cmd('make all')], [
    [[P(10, 1, SHELL), P(11, 10, 'make all'), P(12, 11, 'cc -c a.c')], T({ 10: [0, 0], 11: [100, 0], 12: [5000, 0] })],
    [[P(10, 1, SHELL), P(11, 10, 'make all')], T({ 10: [0, 0], 11: [100, 5400] })],
  ]);
  assert.deepStrictEqual(r.byCommand, [5500]);
  assert.strictEqual(r.callMs, 5500);
});

test('AC5.6: an unreadable totals sample changes no figure', () => {
  const procs = [P(10, 1, SHELL), P(11, 10, 'make all')];
  const one = commandCpu({ shellPid: 10, commands: [cmd('make all')], processes: procs, totals: null, assigned: new Map() });
  assert.deepStrictEqual(one.byCommand, [null]);
  assert.strictEqual(one.callMs, null);
  const r = samples([cmd('make all')], [
    [procs, T({ 10: [0, 0], 11: [700, 0] })],
    [procs, null],
  ]);
  assert.deepStrictEqual(r.byCommand, [700]);
  assert.strictEqual(r.callMs, 700);
  assert.strictEqual(callFigure({ shellPid: 10, processes: procs, totals: null }), null);
  assert.strictEqual(callFigure({ shellPid: 10, processes: procs, totals: T({ 11: [700, 0] }) }), null);
});

test('AC5.7: a builtin gets 0', () => {
  const r = samples([cmd('cd x'), cmd('echo y')], [[[P(10, 1, SHELL)], T({ 10: [5, 0] })]]);
  assert.deepStrictEqual(r.byCommand, [0, 0]);
  assert.strictEqual(r.callMs, 0);
});

test('a wrapper word before the program is skipped: env, nice and time match their npm child', () => {
  const root = path.resolve('/w');
  const npmChild = [P(10, 1, SHELL), P(11, 10, 'node /usr/local/bin/npm test')];
  const totals = T({ 10: [0, 0], 11: [9000, 0] });
  for (const text of ['env X=1 npm test', 'env -i -u HOME X=1 npm test', 'nice -n 10 npm test', 'nice -10 npm test', 'time npm test', 'time -p npm test',
    'nohup npm test', 'command npm test', 'X=1 Y=2 env Z=3 nice -n 5 npm test']) {
    const commands = [...commandsOf(text, { cwd: root, worktreeRoot: root }), cmd('echo done')];
    assert.strictEqual(commands.length, 2, text);
    const r = samples(commands, [[npmChild, totals]]);
    assert.deepStrictEqual(r.byCommand, [9000, 0], text);
    assert.strictEqual(to(r.assigned, 11), 0, text);
  }
});

test('a call with one command gives it the call figure, even when its first word is no process', () => {
  const root = path.resolve('/w');
  for (const text of ['npm test', 'cd apps && pnpm test $(cat x)', 'FOO=$(date) pnpm vitest run']) {
    const commands = commandsOf(text, { cwd: root, worktreeRoot: root });
    assert.strictEqual(commands.length, 1, text);
    const r = samples(commands, [[[P(10, 1, SHELL), P(11, 10, 'node /usr/local/bin/x.js')], T({ 10: [5, 0], 11: [9000, 0] })]]);
    assert.strictEqual(r.callMs, 9000, text);
    assert.deepStrictEqual(r.byCommand, [9000], text);
  }
  const unread = commandCpu({ shellPid: 10, commands: [cmd('npm test')], processes: [P(10, 1, SHELL)], totals: null, assigned: new Map() });
  assert.deepStrictEqual(unread.byCommand, [null], 'an unreadable sample still gives null');
});

test('a one-command call is marked for docker anywhere under the shell', () => {
  const root = path.resolve('/w');
  const commands = commandsOf('cd apps && pnpm test $(cat x)', { cwd: root, worktreeRoot: root });
  assert.strictEqual(commands.length, 1);
  const r = samples(commands, [[
    [P(10, 1, SHELL), P(11, 10, 'sh -c up'), P(12, 11, '/usr/local/bin/docker compose up')],
    T({ 10: [0, 0], 11: [10, 0], 12: [20, 0] }),
  ]]);
  assert.strictEqual(to(r.assigned, 11), 'other');
  assert.deepStrictEqual(r.docker, [true]);
  assert.deepStrictEqual(r.byCommand, [30]);
  const none = samples(commands, [[[P(10, 1, SHELL), P(11, 10, 'sh -c up')], T({ 10: [0, 0], 11: [10, 0] })]]);
  assert.deepStrictEqual(none.docker, [false]);
});

test('a builtin in a two-command call still gets 0', () => {
  const r = samples([cmd('cd x'), cmd('npm test')], [[[P(10, 1, SHELL), P(11, 10, 'node /usr/local/bin/npm test')], T({ 10: [5, 0], 11: [9000, 0] })]]);
  assert.deepStrictEqual(r.byCommand, [0, 9000]);
  assert.strictEqual(r.callMs, 9000);
});

test('three pnpm children go to their commands in order', () => {
  const commands = [cmd('pnpm lint'), cmd('pnpm build'), cmd('pnpm test')];
  const r = samples(commands, [
    [[P(10, 1, SHELL), P(31, 10, 'node /opt/homebrew/bin/pnpm lint')], T({ 10: [0, 0], 31: [100, 0] })],
    [[P(10, 1, SHELL), P(32, 10, 'node /opt/homebrew/bin/pnpm build')], T({ 10: [0, 100], 32: [200, 0] })],
    [[P(10, 1, SHELL), P(33, 10, 'node /opt/homebrew/bin/pnpm test')], T({ 10: [0, 300], 33: [400, 0] })],
  ]);
  assert.deepStrictEqual(r.byCommand, [100, 200, 400]);
  assert.deepStrictEqual([31, 32, 33].map((p) => to(r.assigned, p)), [0, 1, 2]);
});

test('AC16.2: a piped tail goes to its own command', () => {
  const root = path.resolve('/w');
  const commands = commandsOf('cd apps/web && pnpm vitest run 2>&1 | tail -3', { cwd: root, worktreeRoot: root });
  assert.deepStrictEqual(commands.map((c) => c.name), ['apps/web \u00b7 pnpm vitest run', 'apps/web \u00b7 tail -<n>']);
  const r = samples(commands, [[
    [P(10, 1, SHELL), P(21, 10, 'node /opt/homebrew/bin/pnpm vitest run'), P(22, 10, 'tail -3')],
    T({ 10: [0, 0], 21: [4000, 0], 22: [3, 0] }),
  ]]);
  assert.deepStrictEqual(r.byCommand, [4000, 3]);
  assert.strictEqual(r.callMs, 4003);
});

test('AC16.3: a forked subshell is looked through', () => {
  const r = samples([cmd('pnpm vitest run'), cmd('make all')], [[
    [P(10, 1, SHELL), P(20, 10, '/bin/zsh -c ( pnpm vitest run )'), P(21, 20, 'node /opt/homebrew/bin/pnpm vitest run')],
    T({ 10: [0, 0], 20: [7, 0], 21: [900, 0] }),
  ]]);
  assert.strictEqual(to(r.assigned, 20), 'look-through');
  assert.strictEqual(to(r.assigned, 21), 0);
  assert.deepStrictEqual(r.byCommand, [900, 0]);
  assert.strictEqual(r.callMs, 907);
});

test('AC16.4: an unmatched sleep adds to the call only', () => {
  const r = samples([cmd('pnpm vitest run'), cmd('make all')], [[
    [P(10, 1, SHELL), P(20, 10, 'sleep 1'), P(21, 10, 'node /opt/homebrew/bin/pnpm vitest run')],
    T({ 10: [0, 0], 20: [50, 0], 21: [900, 0] }),
  ]]);
  assert.strictEqual(to(r.assigned, 20), 'other');
  assert.deepStrictEqual(r.byCommand, [900, 0]);
  assert.strictEqual(r.callMs, 950);
});

test('a child matching a command that already has one joins the last match', () => {
  const r = samples([cmd('jest --ci'), cmd('echo y')], [
    [[P(10, 1, SHELL), P(41, 10, 'node /usr/local/bin/jest --ci')], T({ 10: [0, 0], 41: [100, 0] })],
    [[P(10, 1, SHELL), P(42, 10, 'node /usr/local/bin/jest --ci')], T({ 10: [0, 100], 42: [300, 0] })],
    [[P(10, 1, SHELL), P(43, 10, 'node /usr/local/bin/jest --ci')], T({ 10: [0, 400], 43: [200, 0] })],
  ]);
  assert.deepStrictEqual([41, 42, 43].map((p) => to(r.assigned, p)), [0, 0, 0]);
  assert.deepStrictEqual(r.byCommand, [300, 0]);
  // two matching commands, both taken: a third child joins the later one
  const two = samples([cmd('pnpm a'), cmd('pnpm b')], [[
    [P(10, 1, SHELL), P(51, 10, 'pnpm a'), P(52, 10, 'pnpm b'), P(53, 10, 'pnpm a')],
    T({ 10: [0, 0], 51: [1, 0], 52: [2, 0], 53: [4, 0] }),
  ]]);
  assert.deepStrictEqual([51, 52, 53].map((p) => to(two.assigned, p)), [0, 1, 1]);
  assert.deepStrictEqual(two.byCommand, [1, 6]);
});

test('an assignment never changes once made', () => {
  const assigned = new Map([[61, { ppid: 10, to: 'other' }]]);
  const r = commandCpu({ shellPid: 10, commands: [cmd('make all'), cmd('echo y')],
    processes: [P(10, 1, SHELL), P(61, 10, 'make all')], totals: T({ 10: [0, 0], 61: [80, 0] }), assigned });
  assert.strictEqual(to(assigned, 61), 'other');
  assert.deepStrictEqual(r.byCommand, [0, 0]);
  assert.strictEqual(r.callMs, 80);
});

test('docker under a command marks that command', () => {
  const r = samples([cmd('npm run up'), cmd('pnpm test')], [[
    [P(10, 1, SHELL), P(11, 10, 'npm run up'), P(12, 11, '/usr/local/bin/docker compose up'), P(13, 10, 'pnpm test')],
    T({ 10: [0, 0], 11: [10, 0], 12: [20, 0], 13: [30, 0] }),
  ]]);
  assert.deepStrictEqual(r.docker, [true, false]);
  assert.deepStrictEqual(r.byCommand, [30, 30]);
});

test('two commands with one name keep separate figures', () => {
  const r = samples([cmd('pnpm build'), cmd('pnpm build')], [
    [[P(10, 1, SHELL), P(71, 10, 'pnpm build')], T({ 10: [0, 0], 71: [1000, 0] })],
    [[P(10, 1, SHELL), P(72, 10, 'pnpm build')], T({ 10: [0, 1000], 72: [3000, 0] })],
  ]);
  assert.deepStrictEqual(r.byCommand, [1000, 3000]);
  assert.strictEqual(r.callMs, 4000);
});

test('totalsPids: the shell, then its descendants parent before child', () => {
  const procs = [P(1, 0, 'claude'), P(10, 1, SHELL), P(12, 11, 'b'), P(11, 10, 'a'), P(13, 10, 'c'), P(99, 1, 'x')];
  assert.deepStrictEqual(totalsPids(10, procs), [10, 11, 13, 12]);
});

test('AC6.1: idle cores from os.cpus deltas', () => {
  const core = (user, idle) => ({ model: 'x', speed: 1, times: { user, nice: 0, sys: 0, idle, irq: 0 } });
  const prev = [core(0, 0), core(0, 0), core(0, 0), core(0, 0)];
  const at = (idles) => idles.map((i) => core(100 - i, i));
  assert.strictEqual(idleCores(prev, at([30, 30, 30, 30])), 1.2);
  assert.strictEqual(idleCores(prev, at([100, 100, 100, 0])), 3);
  assert.strictEqual(idleCores(prev, at([25, 25, 25, 25])), 1);
  assert.strictEqual(idleCores(prev, at([90, 0, 0, 0])), 0.9);
  const mixed = { model: 'x', speed: 1, times: { user: 10, nice: 10, sys: 10, idle: 60, irq: 10 } };
  assert.strictEqual(idleCores([core(0, 0)], [mixed]), 0.6);
  assert.strictEqual(idleCores([mixed], [mixed]), null, 'no time passed');
  assert.strictEqual(idleCores([], [mixed]), null, 'a missing previous reading is never a delta');
  assert.strictEqual(idleCores([mixed], [mixed, mixed]), null, 'a core missing from the previous reading');
  assert.strictEqual(idleCores([core(0, 0)], [core(50, 50), core(50, 50)]), null, 'time passed, but the second core has no previous reading');
});

test('AC16.1: pnpm exec tsc and pnpm vitest children go to the two commands in that order', () => {
  const root = path.resolve('/w');
  const commands = commandsOf('pnpm exec tsc --noEmit && pnpm vitest run', { cwd: root, worktreeRoot: root });
  const r = samples(commands, [
    [[P(10, 1, SHELL), P(11, 10, 'node /opt/homebrew/bin/pnpm exec tsc --noEmit')], T({ 10: [0, 0], 11: [500, 0] })],
    [[P(10, 1, SHELL), P(12, 10, 'node /opt/homebrew/bin/pnpm vitest run')], T({ 10: [0, 500], 12: [800, 0] })],
  ]);
  assert.deepStrictEqual([11, 12].map((p) => to(r.assigned, p)), [0, 1]);
  assert.deepStrictEqual(r.byCommand, [500, 800]);
});

test('a command program is normalized like a process word: ./build.js matches its node child', () => {
  const r = samples([cmd('./build.js --x'), cmd('python3.11 -m x')], [[
    [P(10, 1, SHELL), P(11, 10, 'node build.js --x'), P(12, 10, '/usr/bin/python3.12 -m x')],
    T({ 10: [0, 0], 11: [70, 0], 12: [30, 0] }),
  ]]);
  assert.deepStrictEqual([11, 12].map((p) => to(r.assigned, p)), [0, 1]);
  assert.deepStrictEqual(r.byCommand, [70, 30]);
});

test('pid reuse: a reused pid outside the shell\'s tree adds nothing to a command', () => {
  const r = samples([cmd('make all'), cmd('echo y')], [
    [[P(10, 1, SHELL), P(11, 10, 'make all')], T({ 10: [0, 0], 11: [100, 0] })],
    [[P(10, 1, SHELL), P(11, 1, '/usr/local/bin/docker run x')], T({ 10: [0, 100], 11: [9999, 0] })],
  ]);
  assert.deepStrictEqual(r.each[1].byCommand, [0, 0]);
  assert.deepStrictEqual(r.each[1].dockerByCommand, [false, false]);
  assert.strictEqual(r.each[1].callMs, 100);
  assert.deepStrictEqual(r.byCommand, [100, 0]);
});

test('pid reuse: a reused pid that is a new shell child is a new, unassigned child', () => {
  const commands = [cmd('make all'), cmd('pnpm test')];
  // the old child seen once, gone for a sample, then its pid back as a different shell child
  const gap = samples(commands, [
    [[P(10, 1, SHELL), P(11, 10, 'make all')], T({ 10: [0, 0], 11: [100, 0] })],
    [[P(10, 1, SHELL)], T({ 10: [0, 100] })],
    [[P(10, 1, SHELL), P(11, 10, 'node /opt/homebrew/bin/pnpm test')], T({ 10: [0, 100], 11: [700, 0] })],
  ]);
  assert.strictEqual(to(gap.assigned, 11), 1);
  assert.deepStrictEqual(gap.each[2].byCommand, [0, 700]);
  // the old child was a look-through's child; its pid back with the shell as parent
  const moved = samples(commands, [
    [[P(10, 1, SHELL), P(30, 10, '/bin/zsh -c ( make all )'), P(11, 30, 'make all')], T({ 10: [0, 0], 30: [0, 0], 11: [100, 0] })],
    [[P(10, 1, SHELL), P(11, 10, 'node /opt/homebrew/bin/pnpm test')], T({ 10: [0, 100], 11: [700, 0] })],
  ]);
  assert.strictEqual(to(moved.assigned, 11), 1);
  assert.deepStrictEqual(moved.each[1].byCommand, [0, 700]);
});

test('a look-through child\'s children join the shell\'s own children in one pid order', () => {
  const r = samples([cmd('pnpm build'), cmd('pnpm test')], [[
    [P(10, 1, SHELL), P(30, 10, '/bin/zsh -c ( pnpm x )'), P(40, 10, 'pnpm x'), P(45, 30, 'pnpm x')],
    T({ 10: [0, 0], 30: [0, 0], 40: [10, 0], 45: [20, 0] }),
  ]]);
  assert.strictEqual(to(r.assigned, 30), 'look-through');
  assert.deepStrictEqual([40, 45].map((p) => to(r.assigned, p)), [0, 1]);
  assert.deepStrictEqual(r.byCommand, [10, 20]);
});

// ---- Task 4: the watch loop ----
const entriesMod = require('../../../plugin/bin/lib/lane/entries');
const { appendLine, readLines } = require('../../../plugin/bin/lib/lane/log');
const { entriesDir, machine } = require('../../../plugin/bin/lib/lane/paths');

const T0 = Date.parse('2026-12-09T10:00:00.000Z');
const iso = (ms) => new Date(ms).toISOString();
const SESSION = 100;
const WATCHER = 900;
const SH = 10;
const hcmd = (text, state = 'heavy') => ({ name: text, words: text.split(' '), state });
const shellFor = (text) => "/bin/zsh -c source /tmp/snap && eval '" + text + "' < /dev/null && pwd -P >| /tmp/cwd";

function specOf(over = {}) {
  return {
    v: 1, sessionPid: SESSION, sessionId: 'sess-1', callId: 'toolu_1', callText: 'pnpm exec tsc --noEmit', cwd: '/w',
    agentId: null, asker: 'main', repositoryKey: '/w/.git', repository: 'w', worktree: 'w', mode: 'recording',
    askedAt: iso(T0 - 2000), waitedMs: 0, startedWithoutRoom: false, entryId: null, weight: 1,
    commands: [hcmd('pnpm exec tsc --noEmit')], ...over,
  };
}

// cumulative os.cpus() readings, 4 cores; each step adds 100 per core with idle = idleCores/4 of it
const core = (user, idle) => ({ model: 'x', speed: 1, times: { user, nice: 0, sys: 0, idle, irq: 0 } });
function cpuSeries(intervals) {
  const readings = [[core(0, 0), core(0, 0), core(0, 0), core(0, 0)]];
  let idle = 0;
  let user = 0;
  for (const x of intervals) {
    idle += (x / 4) * 100;
    user += 100 - (x / 4) * 100;
    readings.push([0, 1, 2, 3].map(() => core(user, idle)));
  }
  let n = 0;
  return () => readings[Math.min(n++, readings.length - 1)];
}
const allIdle = () => { let n = 0; return () => { n += 1; return [0, 1, 2, 3].map(() => core(0, n * 100)); }; };

// A fake world: clock (sleep advances now), a listing scripted on elapsed ms, real entries and log
// over scratch dirs, and a recordMeasurement that records its calls.
function watchWorld({ spec, listing, totals, cpus, jitter = 0, recordMeasurement } = {}) {
  const home = scratchDir('ct-lw-home-');
  const tmp = scratchDir('ct-lw-tmp-');
  let t = T0;
  const sleeps = [];
  const measurements = [];
  const listedAt = [];
  const w = {
    home, tmp, sleeps, measurements, listedAt, handlers: {}, unsubs: [], tick: (ms) => { t += ms; }, dir: entriesDir(tmp), claims: path.join(tmp, 'claims'),
    entries: () => entriesMod.readEntries(entriesDir(tmp), { isPidAlive: () => true }),
    lines: () => readLines(home, { from: '2026-12-08', to: '2026-12-10' }),
  };
  w.deps = {
    now: () => t,
    sleep: async (ms) => { sleeps.push(ms); t += ms + jitter; },
    pid: WATCHER, home, tmp, hostname: 'mac.local', cores: 4,
    cpus: cpus || allIdle(),
    listProcesses: () => { listedAt.push(t - T0); return listing(t - T0, w); },
    readCpuTotals: (pids) => (totals ? totals(t - T0, pids) : new Map(pids.map((p) => [p, { ownMs: 0, childrenMs: 0 }]))),
    isAlive: () => true,
    onSignal: (sig, fn) => { (w.handlers[sig] = w.handlers[sig] || []).push(fn); return () => { w.unsubs.push(sig); }; },
    writeEntry: entriesMod.writeEntry,
    readEntries: entriesMod.readEntries,
    updateEntry: entriesMod.updateEntry,
    takeForRemoval: entriesMod.takeForRemoval,
    newEntryId: entriesMod.newEntryId,
    appendLine: (h, line, opts) => appendLine(h, line, opts),
    recordMeasurement: recordMeasurement ? (...a) => { measurements.push(a); return recordMeasurement(...a); } : (...a) => { measurements.push(a); },
    fsImpl: fs,
  };
  w.run = () => watch({ spec: spec || specOf(), deps: w.deps });
  return w;
}

// The session, and the shell (with children) while from <= e < to.
function procs(e, { from = 0, to = Infinity, sessionTo = Infinity, text = 'pnpm exec tsc --noEmit', children = [] } = {}) {
  if (e >= sessionTo) return [P(1, 0, 'launchd')];
  const out = [P(1, 0, 'launchd'), P(SESSION, 1, 'claude')];
  if (e >= from && e < to) out.push(P(SH, SESSION, shellFor(text)), ...children);
  return out;
}

test('AC15.1, AC15.3: holding mode takes over the hook\'s entry', async () => {
  let seen = null;
  const w = watchWorld({
    spec: specOf({ mode: 'holding', entryId: 'E1' }),
    listing: (e, world) => { if (seen === null) seen = world.entries(); return procs(e, { to: 2000 }); },
  });
  fs.mkdirSync(w.dir, { recursive: true });
  entriesMod.writeEntry(w.dir, { v: 1, id: 'E1', kind: 'call', state: 'running', pid: 555, shellPid: null, weight: 1, mode: 'holding' });
  await w.run();
  assert.strictEqual(seen.length, 1);
  assert.strictEqual(seen[0].entry.id, 'E1');
  assert.strictEqual(seen[0].entry.pid, WATCHER);
  assert.strictEqual(seen[0].entry.kind, 'call', 'the hook\'s fields are kept');
  assert.strictEqual(w.lines().length, 1);
});

test('AC15.2: an entry already gone is written again with the same id', async () => {
  let seen = null;
  const spec = specOf({ mode: 'holding', entryId: 'E2' });
  const w = watchWorld({ spec, listing: (e, world) => { if (seen === null) seen = world.entries(); return procs(e, { to: 2000 }); } });
  await w.run();
  assert.strictEqual(seen.length, 1);
  const { pid, startedAt, ...rest } = seen[0].entry;
  assert.strictEqual(pid, WATCHER);
  assert.strictEqual(startedAt, iso(T0));
  assert.deepStrictEqual(rest, {
    v: 1, id: 'E2', kind: 'call', state: 'running', shellPid: null, callId: 'toolu_1', sessionId: 'sess-1', asker: 'main',
    agentId: null, repositoryKey: '/w/.git', repository: 'w', worktree: 'w', commands: ['pnpm exec tsc --noEmit'], weight: 1,
    waitBoundMs: null, askedAt: spec.askedAt, mode: 'holding',
  });
});

test('AC4.1: the found shell pid is written to the entry', async () => {
  let seen = null;
  const w = watchWorld({ listing: (e, world) => { if (e === 1000) seen = world.entries(); return procs(e, { to: 3000 }); } });
  await w.run();
  assert.strictEqual(seen.length, 1);
  assert.strictEqual(seen[0].entry.shellPid, SH);
  assert.strictEqual(seen[0].entry.pid, WATCHER);
  assert.deepStrictEqual(w.entries(), []);
});

test('AC3.1, AC3.5: the search polls every 50 ms for 5 s, then every second', async () => {
  const w = watchWorld({ listing: (e) => procs(e, { from: 7000, to: 9000 }) });
  await w.run();
  assert.deepStrictEqual(w.sleeps, [...Array(100).fill(50), 1000, 1000, 1000, 1000]);
  assert.strictEqual(w.lines().length, 1);
});

test('AC3.2: no shell in 30 s gives the weight back and writes no line', async () => {
  const seen = {};
  const w = watchWorld({ listing: (e, world) => { if (e === 29000 || e === 31000) seen[e] = world.entries().length; return procs(e, { from: Infinity, sessionTo: 40000 }); } });
  await w.run();
  assert.deepStrictEqual(seen, { 29000: 1, 31000: 0 });
  assert.deepStrictEqual(w.entries(), []);
  assert.deepStrictEqual(w.lines(), []);
  assert.deepStrictEqual(w.measurements, []);
});

test('AC3.3: a late shell gets a running entry from first sight with waitedMs 0', async () => {
  let seen = null;
  const spec = specOf({ mode: 'holding', entryId: 'E3', startedWithoutRoom: true, waitedMs: 4000 });
  const w = watchWorld({ spec, listing: (e, world) => { if (e === 36000) seen = world.entries(); return procs(e, { from: 35000, to: 37000 }); } });
  await w.run();
  assert.strictEqual(seen.length, 1);
  const entry = seen[0].entry;
  assert.notStrictEqual(entry.id, 'E3');
  assert.strictEqual(entry.state, 'running');
  assert.strictEqual(entry.askedAt, iso(T0 + 35000));
  assert.strictEqual(entry.startedAt, entry.askedAt);
  assert.strictEqual(entry.shellPid, SH);
  assert.strictEqual(entry.pid, WATCHER);
  const lines = w.lines();
  assert.strictEqual(lines.length, 1);
  assert.strictEqual(lines[0].waitedMs, 0);
  assert.strictEqual(lines[0].askedAt, iso(T0 + 35000));
  assert.strictEqual('startedWithoutRoom' in lines[0], false);
  assert.strictEqual(lines[0].wallMs, 2000);
  assert.deepStrictEqual(w.entries(), []);
});

test('AC3.4: the search stops when the session is gone', async () => {
  const w = watchWorld({ listing: (e) => procs(e, { from: Infinity, sessionTo: 2000 }) });
  await w.run();
  assert.strictEqual(w.listedAt[w.listedAt.length - 1], 2000);
  assert.deepStrictEqual(w.lines(), []);
});

// F4 (#6852): the search ends with the call, or at its bound.
test('F4: a marker removed before the shell is found ends the search with no line and no entry', async () => {
  const marker = path.join(scratchDir('ct-lw-mk-'), 'toolu_1');
  fs.writeFileSync(marker, '');
  const w = watchWorld({
    spec: specOf({ callMarker: marker }),
    listing: (e) => { if (e === 2000) fs.unlinkSync(marker); return procs(e, { from: Infinity }); },
  });
  await w.run();
  assert.ok(w.listedAt[w.listedAt.length - 1] <= 2000 + POLL_MS, 'the last listing is at 2000 or the next poll');
  assert.ok(w.listedAt[w.listedAt.length - 1] >= 2000);
  assert.deepStrictEqual(w.lines(), []);
  assert.deepStrictEqual(w.entries(), []);
  assert.deepStrictEqual(w.measurements, []);
});

test('F4: a live marker does not end the search before SEARCH_BOUND_MS, and the bound ends it', async () => {
  const marker = path.join(scratchDir('ct-lw-mk-'), 'toolu_1');
  fs.writeFileSync(marker, '');
  const w = watchWorld({ spec: specOf({ callMarker: marker }), listing: (e) => procs(e, { from: Infinity }) });
  await w.run();
  const last = w.listedAt[w.listedAt.length - 1];
  assert.ok(last >= SEARCH_BOUND_MS && last <= SEARCH_BOUND_MS + POLL_MS, 'last listing ' + last);
  assert.deepStrictEqual(w.lines(), []);
  assert.deepStrictEqual(w.entries(), []);
  assert.strictEqual(fs.existsSync(marker), false, 'the marker is removed when the watcher ends');
});

test('F4: a shell found in the same poll the marker is gone is still measured', async () => {
  const marker = path.join(scratchDir('ct-lw-mk-'), 'toolu_1');
  fs.writeFileSync(marker, '');
  const w = watchWorld({
    spec: specOf({ callMarker: marker }),
    listing: (e) => { if (e === 1000) fs.rmSync(marker, { force: true }); return procs(e, { from: 1000, to: 3000 }); },
  });
  await w.run();
  const lines = w.lines();
  assert.strictEqual(lines.length, 1);
  assert.strictEqual(lines[0].ended, 'done');
  assert.strictEqual(w.measurements.length, 1);
});

test('F4: a marker removed after a listing that predates the shell: a fresh listing still claims it', async () => {
  // A background call's PostToolUse removes the marker at launch while its shell lives on.
  const marker = path.join(scratchDir('ct-lw-mk-'), 'toolu_1');
  fs.writeFileSync(marker, '');
  const w = watchWorld({
    spec: specOf({ callMarker: marker }),
    listing: (e) => { if (e === 2000) fs.unlinkSync(marker); return procs(e, { from: 2001, to: 5000 }); },
  });
  await w.run();
  const lines = w.lines();
  assert.strictEqual(lines.length, 1);
  assert.strictEqual(lines[0].ended, 'done');
  assert.strictEqual(w.measurements.length, 1);
});

test('F4: the watcher removes its marker after a normal measured run', async () => {
  const marker = path.join(scratchDir('ct-lw-mk-'), 'toolu_1');
  fs.writeFileSync(marker, '');
  const w = watchWorld({ spec: specOf({ callMarker: marker }), listing: (e) => procs(e, { to: 2000 }) });
  await w.run();
  assert.strictEqual(w.lines().length, 1);
  assert.strictEqual(fs.existsSync(marker), false);
});

test('F4: a null callMarker leaves the session-gone stop in place', async () => {
  const w = watchWorld({ spec: specOf({ callMarker: null }), listing: (e) => procs(e, { from: Infinity, sessionTo: 40000 }) });
  await w.run();
  assert.strictEqual(w.listedAt[w.listedAt.length - 1], 40000);
  assert.deepStrictEqual(w.lines(), []);
});

test('F4: a null callMarker still ends the search at SEARCH_BOUND_MS', async () => {
  const w = watchWorld({ spec: specOf({ callMarker: null }), listing: (e) => procs(e, { from: Infinity }) });
  await w.run();
  const last = w.listedAt[w.listedAt.length - 1];
  assert.ok(last >= SEARCH_BOUND_MS && last <= SEARCH_BOUND_MS + POLL_MS, 'last listing ' + last);
  assert.deepStrictEqual(w.lines(), []);
  assert.deepStrictEqual(w.entries(), []);
});

test('F4: a marker already gone before the first poll ends the search at once', async () => {
  const marker = path.join(scratchDir('ct-lw-mk-'), 'toolu_1');
  const w = watchWorld({ spec: specOf({ callMarker: marker }), listing: (e) => procs(e, { from: Infinity }) });
  await w.run();
  assert.deepStrictEqual(w.listedAt, [0]);
  assert.deepStrictEqual(w.lines(), []);
  assert.deepStrictEqual(w.entries(), []);
  assert.deepStrictEqual(w.measurements, []);
  assert.strictEqual(fs.existsSync(marker), false);
});

test('the session ending before a shell is found gives the entry back', async () => {
  const w = watchWorld({ spec: specOf({ mode: 'holding', entryId: 'E4' }), listing: (e) => procs(e, { from: Infinity, sessionTo: 1000 }) });
  fs.mkdirSync(w.dir, { recursive: true });
  entriesMod.writeEntry(w.dir, { v: 1, id: 'E4', kind: 'call', state: 'running', pid: 555, shellPid: null, weight: 1 });
  await w.run();
  assert.deepStrictEqual(w.entries(), []);
  assert.deepStrictEqual(w.lines(), []);
  assert.deepStrictEqual(w.measurements, []);
});

test('AC7.1: Scene 1 closing line', async () => {
  let claimDuring = null;
  const spec = specOf();
  const w = watchWorld({
    spec,
    jitter: 25,
    listing: (e, world) => {
      if (claimDuring === null && e > 0) claimDuring = fs.readdirSync(world.claims);
      return procs(e, { to: 8000, children: [P(11, SH, 'node /opt/homebrew/bin/pnpm exec tsc --noEmit')] });
    },
    // the child's own CPU climbs to 11,300 ms
    totals: (e) => T({ [SH]: [20, 0], 11: [Math.min(11300, 1500 * (1 + Math.floor(e / 1000))), 0] }),
  });
  await w.run();
  assert.deepStrictEqual(claimDuring, ['shell-10.claim']);
  assert.deepStrictEqual(fs.readdirSync(w.claims), [], 'the claim is removed');
  assert.deepStrictEqual(w.entries(), []);
  assert.deepStrictEqual(w.lines(), [{
    v: 1, event: 'run', askedAt: spec.askedAt, machine: 'mac', mode: 'recording', repository: 'w', repositoryKey: '/w/.git',
    worktree: 'w', asker: 'main', commands: ['pnpm exec tsc --noEmit'], weight: 1, waitedMs: 0, wallMs: 8200, cpuMs: 11300,
    perCommand: [{ name: 'pnpm exec tsc --noEmit', cpuMs: 11300 }], withRoom: true, startsDocker: false, ended: 'done',
  }]);
});

test('AC7.2: an entry reaped by another process means no line', async () => {
  const w = watchWorld({
    listing: (e, world) => {
      if (e === 1000) for (const r of world.entries()) entriesMod.takeForRemoval(r.path);
      return procs(e, { to: 3000 });
    },
  });
  await w.run();
  assert.deepStrictEqual(w.lines(), []);
  assert.deepStrictEqual(w.measurements, []);
  assert.deepStrictEqual(fs.readdirSync(w.claims), []);
});

const TSC_VITEST = 'pnpm exec tsc --noEmit && pnpm vitest run';
test('AC5.1 via watch: the run line carries perCommand 11300/96000 and cpuMs 107300', async () => {
  const kids = {
    0: [P(11, SH, 'node /opt/homebrew/bin/pnpm exec tsc --noEmit'), P(13, 11, 'node tsc.js --noEmit')],
    1000: [P(12, SH, 'node /opt/homebrew/bin/pnpm vitest run'), P(14, 12, 'node vitest.mjs run')],
  };
  const sums = { 0: T({ [SH]: [40, 0], 11: [300, 0], 13: [11000, 0] }), 1000: T({ [SH]: [45, 11300], 12: [500, 20000], 14: [75500, 0] }) };
  const w = watchWorld({
    spec: specOf({ callText: TSC_VITEST, commands: [hcmd('pnpm exec tsc --noEmit'), hcmd('pnpm vitest run')] }),
    listing: (e) => procs(e, { text: TSC_VITEST, to: 2000, children: kids[e] || [] }),
    totals: (e) => sums[e],
  });
  await w.run();
  const [line] = w.lines();
  assert.deepStrictEqual(line.perCommand, [{ name: 'pnpm exec tsc --noEmit', cpuMs: 11300 }, { name: 'pnpm vitest run', cpuMs: 96000 }]);
  assert.strictEqual(line.cpuMs, 107300);
});

async function roomOf(intervals) {
  const w = watchWorld({ cpus: cpuSeries(intervals), listing: (e) => procs(e, { to: intervals.length * 1000 - 500 }) });
  await w.run();
  return w.lines()[0].withRoom;
}
test('AC6.2: a run is with room only when every sample had a core idle', async () => {
  assert.strictEqual(await roomOf([1.2, 3.0, 1.0]), true);
  assert.strictEqual(await roomOf([1.2, 0.9, 3.0]), false);
});

test('AC8.1, AC8.3: recordMeasurement once per heavy or measuring command', async () => {
  const text = 'make all && echo hi && pnpm vitest run';
  const w = watchWorld({
    spec: specOf({ callText: text, commands: [hcmd('make all'), hcmd('echo hi', 'not-heavy'), hcmd('pnpm vitest run', 'measuring')] }),
    listing: (e) => procs(e, { text, to: 2000, children: [P(11, SH, 'make all'), P(15, 11, '/usr/local/bin/docker run x'), P(12, SH, 'node /opt/homebrew/bin/pnpm vitest run')] }),
    totals: () => T({ [SH]: [0, 0], 11: [100, 0], 15: [200, 0], 12: [700, 0] }),
  });
  await w.run();
  const gone = T0 + 2000;
  assert.deepStrictEqual(w.measurements, [
    [w.home, '/w/.git', 'make all', { at: iso(gone), wallMs: 2000, cpuMs: 300, withRoom: true, startsDocker: true }, { now: gone }],
    [w.home, '/w/.git', 'pnpm vitest run', { at: iso(gone), wallMs: 2000, cpuMs: 700, withRoom: true, startsDocker: false }, { now: gone }],
  ]);
  const [line] = w.lines();
  assert.deepStrictEqual(line.commands, ['make all', 'pnpm vitest run']);
  assert.strictEqual(line.startsDocker, true);
  assert.strictEqual(line.cpuMs, 1000);
});

test('AC8.2: a call of only not-heavy commands writes nothing to the table', async () => {
  const text = 'ls && echo hi';
  const w = watchWorld({
    spec: specOf({ callText: text, commands: [hcmd('ls', 'not-heavy'), hcmd('echo hi', 'unknown')] }),
    listing: (e) => procs(e, { text, to: 2000 }),
  });
  await w.run();
  assert.deepStrictEqual(w.measurements, []);
});

test('AC9.1: a measuring-only call holds no entry', async () => {
  const counts = [];
  const w = watchWorld({
    spec: specOf({ weight: null, commands: [hcmd('pnpm exec tsc --noEmit', 'measuring')] }),
    listing: (e, world) => { counts.push(world.entries().length); return procs(e, { to: 2000 }); },
  });
  await w.run();
  assert.ok(counts.length >= 3);
  assert.deepStrictEqual(counts.filter((n) => n !== 0), []);
  assert.deepStrictEqual(w.entries(), []);
});

test('AC9.2: its line carries measuring: true and weight 0', async () => {
  const w = watchWorld({
    spec: specOf({ weight: null, commands: [hcmd('pnpm exec tsc --noEmit', 'measuring')] }),
    listing: (e) => procs(e, { to: 2000 }),
  });
  await w.run();
  const lines = w.lines();
  assert.strictEqual(lines.length, 1);
  assert.strictEqual(lines[0].measuring, true);
  assert.strictEqual(lines[0].weight, 0);
  assert.strictEqual(lines[0].ended, 'done');
  assert.strictEqual(w.measurements.length, 1);
});

test('a shell gone at the first follow sample still gets one line', async () => {
  const w = watchWorld({ listing: (e) => procs(e, { to: 500 }) });
  await w.run();
  const lines = w.lines();
  assert.strictEqual(lines.length, 1);
  assert.strictEqual(lines[0].wallMs, 1000);
  assert.strictEqual(lines[0].withRoom, true, 'the gone sample adds its interval');
  assert.deepStrictEqual(w.entries(), []);
});

test('a name held twice gives two perCommand entries and two measurements', async () => {
  const text = 'pnpm build && pnpm build';
  const kids = { 0: [P(71, SH, 'pnpm build')], 1000: [P(72, SH, 'pnpm build')] };
  const sums = { 0: T({ [SH]: [0, 0], 71: [1000, 0] }), 1000: T({ [SH]: [0, 1000], 72: [3000, 0] }) };
  const w = watchWorld({
    spec: specOf({ callText: text, commands: [hcmd('pnpm build'), hcmd('pnpm build')] }),
    listing: (e) => procs(e, { text, to: 2000, children: kids[e] || [] }),
    totals: (e) => sums[e],
  });
  await w.run();
  assert.deepStrictEqual(w.lines()[0].perCommand, [{ name: 'pnpm build', cpuMs: 1000 }, { name: 'pnpm build', cpuMs: 3000 }]);
  assert.deepStrictEqual(w.measurements.map((m) => [m[2], m[3].cpuMs]), [['pnpm build', 1000], ['pnpm build', 3000]]);
});

test('F5: an entry gone at the shellPid update is written again with the same id and the run is measured', async () => {
  const rewrites = [];
  const w = watchWorld({
    listing: (e, world) => {
      if (e === 0) for (const r of world.entries()) fs.unlinkSync(r.path);
      return procs(e, { to: 3000 });
    },
  });
  const realWrite = w.deps.writeEntry;
  const writtenIds = [];
  w.deps.writeEntry = (dir, entry) => {
    writtenIds.push(entry.id);
    if (writtenIds.length === 2) rewrites.push(entry);
    return realWrite(dir, entry);
  };
  await w.run();
  assert.strictEqual(writtenIds.length, 2, 'the fresh entry and one rewrite');
  assert.strictEqual(rewrites[0].id, writtenIds[0], 'the same id');
  assert.strictEqual(rewrites[0].pid, WATCHER);
  assert.strictEqual(rewrites[0].shellPid, SH);
  assert.deepStrictEqual(w.entries(), [], 'the watcher removed its own entry at the end');
  assert.strictEqual(w.lines().length, 1);
  assert.strictEqual(w.lines()[0].ended, 'done');
  assert.strictEqual(w.measurements.length, 1);
});

// The reaper's take-and-put-back (#6915) around the shellPid update, in both orders of the put-back.
for (const order of ['after', 'before']) {
  test('F5 race: a reap that takes and puts back the entry ' + order + ' the rewrite keeps one entry, the watcher\'s, with its shell', async () => {
    let seenMid = null;
    let taken = null;
    let restored = null;
    let updateFired = 0;
    let writeFired = 0;
    const w = watchWorld({
      spec: specOf({ mode: 'holding', entryId: 'E5' }),
      listing: (e, world) => { if (e === 1000) seenMid = world.entries(); return procs(e, { to: 3000 }); },
    });
    fs.mkdirSync(w.dir, { recursive: true });
    const file = path.join(w.dir, 'E5.json');
    entriesMod.writeEntry(w.dir, { v: 1, id: 'E5', kind: 'call', state: 'running', pid: 555, shellPid: null, weight: 1, mode: 'holding' });
    const realUpdate = w.deps.updateEntry;
    const realWrite = w.deps.writeEntry;
    w.deps.updateEntry = (f, patch) => {
      if (!('shellPid' in patch)) return realUpdate(f, patch);
      updateFired += 1;
      taken = entriesMod.takeForRemoval(file);
      try {
        return realUpdate(f, patch);
      } finally {
        if (order === 'before') {
          restored = entriesMod.restoreEntry(file, taken);
          assert.strictEqual(restored, true);
        }
      }
    };
    w.deps.writeEntry = (dir, entry) => {
      if (taken === null) return realWrite(dir, entry);
      writeFired += 1;
      const r = realWrite(dir, entry);
      if (order === 'after') {
        restored = entriesMod.restoreEntry(file, taken);
        assert.strictEqual(restored, false, 'the rewrite already held the path');
      }
      return r;
    };
    await w.run();
    assert.strictEqual(updateFired, 1);
    assert.strictEqual(writeFired, 1);
    assert.strictEqual(seenMid.length, 1);
    assert.strictEqual(seenMid[0].entry.id, 'E5');
    assert.strictEqual(seenMid[0].entry.pid, WATCHER);
    assert.strictEqual(seenMid[0].entry.shellPid, SH);
    assert.deepStrictEqual(w.entries(), []);
    assert.strictEqual(w.lines().length, 1);
    assert.strictEqual(w.lines()[0].ended, 'done');
  });
}

test('a recordMeasurement throw skips only that command', async () => {
  const text = 'make all && pnpm vitest run';
  const w = watchWorld({
    spec: specOf({ callText: text, commands: [hcmd('make all'), hcmd('pnpm vitest run')] }),
    listing: (e) => procs(e, { text, to: 2000 }),
    recordMeasurement: (home, key, name) => { if (name === 'make all') throw new Error('table locked'); },
  });
  await w.run();
  assert.deepStrictEqual(w.measurements.map((m) => m[2]), ['make all', 'pnpm vitest run']);
  assert.strictEqual(w.lines().length, 1);
});

// ---- Task 5: the outside-load line ----
const MIN_MS = 60000;
const olWorld = () => ({ home: scratchDir('ct-ol-home-'), tmp: scratchDir('ct-ol-tmp-') });
const olWatcher = ({ home, tmp }, cores = 8) => createOutsideLoad({ home, tmp, hostname: 'mac.local', cores, appendLine, fsImpl: fs });
const zeroCpus = (cores) => Array.from({ length: cores }, () => core(0, 0));
// 1000 ticks per core since zeroCpus, idleCores of them idle
const laterCpus = (cores, idle) => Array.from({ length: cores }, () => core(1000 - (idle / cores) * 1000, (idle / cores) * 1000));
const olLines = (home) => readLines(home, { from: '2026-12-08', to: '2026-12-10' }).filter((l) => l.event === 'outside-load');

test('AC10.1: three watchers over one minute write one outside-load line', () => {
  const world = olWorld();
  const watchers = [olWatcher(world), olWatcher(world), olWatcher(world)];
  for (const w of watchers) w.observe({ now: T0 + 500, cpus: zeroCpus(8), figures: new Map(), laneWeight: 1 });
  for (const w of watchers) w.observe({ now: T0 + MIN_MS + 700, cpus: laterCpus(8, 8), figures: new Map(), laneWeight: 1 });
  const lines = olLines(world.home);
  assert.strictEqual(lines.length, 1);
  assert.strictEqual(lines[0].at, iso(T0));
  assert.strictEqual(lines[0].machine, machine({ hostname: 'mac.local', cores: 8 }).name);
  assert.deepStrictEqual(fs.readdirSync(path.join(world.tmp, 'outside-load')), ['2026-12-09T10-00.marker']);
});

test('AC10.2: coresBusyOutside is busy cores minus lane cores, floored at 0', () => {
  const run = (figuresAt, figuresNext, laneWeight = 1) => {
    const world = olWorld();
    const w = olWatcher(world);
    w.observe({ now: T0, cpus: zeroCpus(8), figures: figuresAt, laneWeight: 0 });
    w.observe({ now: T0 + MIN_MS, cpus: laterCpus(8, 2), figures: figuresNext, laneWeight });
    return olLines(world.home);
  };
  const a = run(new Map([['e1', 1000]]), new Map([['e1', 121000]]));
  assert.strictEqual(a[0].coresBusyOutside, 4);
  assert.strictEqual(a[0].laneWeight, 1);
  const b = run(new Map([['e1', 0]]), new Map([['e1', 600000]]), 3);
  assert.strictEqual(b[0].coresBusyOutside, 0);
  assert.strictEqual(b[0].laneWeight, 3);
  const c = run(new Map(), new Map([['e2', 120000]]));
  assert.strictEqual(c[0].coresBusyOutside, 4, 'an entry present only at the second sample adds its whole figure');
  const d = run(new Map(), new Map([['e2', 30000]]));
  assert.strictEqual(d[0].coresBusyOutside, 5.5);
});

test('busy cores come from the readings\' core count, not the cores the watcher was given', () => {
  const world = olWorld();
  const w = olWatcher(world, 8);
  w.observe({ now: T0, cpus: zeroCpus(4), figures: new Map(), laneWeight: 0 });
  w.observe({ now: T0 + MIN_MS, cpus: laterCpus(4, 1), figures: new Map(), laneWeight: 1 });
  const lines = olLines(world.home);
  assert.strictEqual(lines[0].coresBusyOutside, 3);
  assert.strictEqual(lines[0].machine, machine({ hostname: 'mac.local', cores: 8 }).name);
});

test('AC10.3: a watcher whose first sample came after the 2 s slack does not compete', () => {
  const world = olWorld();
  const w = olWatcher(world);
  assert.strictEqual(w.needsSample(T0 + MINUTE_START_SLACK_MS + 500), false);
  w.observe({ now: T0 + MINUTE_START_SLACK_MS + 500, cpus: zeroCpus(8), figures: new Map(), laneWeight: 1 });
  assert.strictEqual(w.needsSample(T0 + MIN_MS + MINUTE_START_SLACK_MS + 1), false, 'no base: nothing to compete with and too late to start one');
  w.observe({ now: T0 + MIN_MS + 700, cpus: laterCpus(8, 8), figures: new Map(), laneWeight: 1 });
  assert.deepStrictEqual(olLines(world.home), []);
  assert.strictEqual(fs.existsSync(path.join(world.tmp, 'outside-load')), false);
});

test('needsSample: a base wanted at the minute start, a competing sample in the next minute, nothing between', () => {
  const w = olWatcher(olWorld());
  assert.strictEqual(w.needsSample(T0 + 100), true);
  w.observe({ now: T0 + 100, cpus: zeroCpus(8), figures: new Map(), laneWeight: 1 });
  assert.strictEqual(w.needsSample(T0 + 1000), false);
  assert.strictEqual(w.needsSample(T0 + 30000), false);
  assert.strictEqual(w.needsSample(T0 + MIN_MS + 5000), true, 'a base for the previous minute competes whenever it is seen');
});

test('a sample with an unchanged CPU reading writes nothing and leaves the marker for another watcher', () => {
  const world = olWorld();
  const w = olWatcher(world);
  w.observe({ now: T0, cpus: zeroCpus(8), figures: new Map(), laneWeight: 1 });
  w.observe({ now: T0 + MIN_MS, cpus: zeroCpus(8), figures: new Map(), laneWeight: 1 });
  assert.deepStrictEqual(olLines(world.home), []);
  assert.strictEqual(fs.existsSync(path.join(world.tmp, 'outside-load', '2026-12-09T10-00.marker')), false);
});

test('AC10.4: laneFigures reads every running entry\'s call figure', () => {
  const row = (id, over) => ({ path: '/x/' + id, alive: true, entry: { id, state: 'running', shellPid: 10, weight: 1, ...over } });
  const rows = [
    row('a', {}),
    { ...row('dead', { shellPid: 20 }), alive: false },
    row('waiting', { state: 'waiting', shellPid: 30 }),
    row('noshell', { shellPid: null }),
    row('gone', { shellPid: 40 }),
  ];
  const processes = [P(10, 1, 'sh'), P(11, 10, 'make'), P(20, 1, 'sh'), P(30, 1, 'sh')];
  const totals = T({ 10: [0, 500], 11: [200, 300], 20: [0, 9], 30: [0, 9] });
  const figures = laneFigures({ rows, processes, totals });
  assert.deepStrictEqual([...figures], [['a', 1000]]);
});

test('markers older than 10 minutes are deleted by the winner', () => {
  const world = olWorld();
  const dir = path.join(world.tmp, 'outside-load');
  fs.mkdirSync(dir, { recursive: true });
  const name = (ms) => iso(ms).slice(0, 16).replace(':', '-') + '.marker';
  for (const ms of [T0 - 12 * MIN_MS, T0 - 8 * MIN_MS]) fs.writeFileSync(path.join(dir, name(ms)), '');
  fs.writeFileSync(path.join(dir, 'keep.txt'), '');
  const w = olWatcher(world);
  w.observe({ now: T0, cpus: zeroCpus(8), figures: new Map(), laneWeight: 1 });
  w.observe({ now: T0 + MIN_MS + 300, cpus: laterCpus(8, 8), figures: new Map(), laneWeight: 1 });
  assert.deepStrictEqual(fs.readdirSync(dir).sort(), ['keep.txt', name(T0 - 8 * MIN_MS), name(T0)].sort());
  assert.strictEqual(olLines(world.home).length, 1);
});

test('the current and previous minute\'s markers survive a sweep a minute apart', () => {
  const world = olWorld();
  const w = olWatcher(world);
  for (let k = 0; k < 3; k += 1) {
    const cpus = Array.from({ length: 8 }, () => core(0, k * 1000));
    w.observe({ now: T0 + k * MIN_MS + 300, cpus, figures: new Map(), laneWeight: 1 });
    w.observe({ now: T0 + k * MIN_MS + 400, cpus, figures: new Map(), laneWeight: 1 });
  }
  assert.strictEqual(fs.readdirSync(path.join(world.tmp, 'outside-load')).length, 2);
});

test('a watcher still searching for its shell competes while it holds an entry', async () => {
  let totalsReads = 0;
  const w = watchWorld({
    listing: (e) => procs(e, { from: 20000, to: 62000 }),
    totals: (e, pids) => { totalsReads += 1; return new Map(pids.map((p) => [p, { ownMs: 0, childrenMs: 0 }])); },
  });
  await w.run();
  const out = w.lines().filter((l) => l.event === 'outside-load');
  assert.strictEqual(out.length, 1, 'the base came from the search loop: the shell was not there in the first seconds of the minute');
  assert.strictEqual(out[0].at, iso(T0));
  assert.strictEqual(out[0].laneWeight, 1);
  assert.ok(totalsReads > 0);
  assert.strictEqual(w.lines().filter((l) => l.event === 'run').length, 1);
});

test('a watcher holding no entry (measuring only) never samples for outside load', async () => {
  let totalsReads = 0;
  const w = watchWorld({
    spec: specOf({ weight: null, commands: [hcmd('pnpm exec tsc --noEmit', 'measuring')] }),
    listing: (e) => procs(e, { from: 0, to: 62000 }),
    totals: (e, pids) => { totalsReads += 1; return new Map(pids.map((p) => [p, { ownMs: 0, childrenMs: 0 }])); },
  });
  await w.run();
  assert.deepStrictEqual(w.lines().filter((l) => l.event === 'outside-load'), []);
});

// ---- Task 6: failures and signals ----
const fire = (w, sig) => (w.handlers[sig] || []).forEach((f) => f());

test('AC14.1, AC14.4: a listing throw removes the entry and writes one watcher-gone line', async () => {
  const w = watchWorld({ listing: (e) => { if (e >= 2000) throw new Error('ps failed'); return procs(e); } });
  await w.run();
  assert.deepStrictEqual(w.entries(), []);
  const lines = w.lines();
  assert.strictEqual(lines.length, 1);
  assert.strictEqual(lines[0].ended, 'watcher-gone');
  assert.strictEqual(lines[0].cpuMs, null);
  assert.strictEqual('perCommand' in lines[0], false);
  assert.strictEqual(lines[0].withRoom, false);
  assert.strictEqual(lines[0].wallMs, 2000);
  assert.strictEqual(lines[0].weight, 1);
  assert.deepStrictEqual(w.measurements, []);
  assert.deepStrictEqual(fs.readdirSync(w.claims), [], 'the claim is removed');
});

test('AC14: a throw before any shell is found writes a watcher-gone line with wallMs 0', async () => {
  const w = watchWorld({ listing: (e) => { if (e >= 100) throw new Error('ps failed'); return procs(e, { from: Infinity }); } });
  await w.run();
  assert.deepStrictEqual(w.entries(), []);
  assert.deepStrictEqual(w.lines().map((l) => [l.ended, l.wallMs]), [['watcher-gone', 0]]);
});

test('AC14.2: an appendLine failure writes nothing and throws nothing', async () => {
  const w = watchWorld({ listing: (e) => { if (e >= 2000) throw new Error('ps failed'); return procs(e); } });
  w.deps.appendLine = () => { throw new Error('disk full'); };
  await w.run();
  assert.deepStrictEqual(w.entries(), []);
  assert.deepStrictEqual(w.lines(), []);
});

test('AC14.3: a table-writer throw after the closing line changes nothing more', async () => {
  const w = watchWorld({
    listing: (e) => procs(e, { to: 2000 }),
    recordMeasurement: () => { throw new Error('table locked'); },
  });
  await w.run();
  assert.deepStrictEqual(w.lines().map((l) => l.ended), ['done']);
  assert.deepStrictEqual(w.entries(), []);
});

test('AC14: an entry another process took before the failure ending means no watcher-gone line', async () => {
  const w = watchWorld({
    listing: (e, world) => {
      if (e >= 2000) {
        for (const r of world.entries()) entriesMod.takeForRemoval(r.path);
        throw new Error('ps failed');
      }
      return procs(e);
    },
  });
  await w.run();
  assert.deepStrictEqual(w.entries(), []);
  assert.deepStrictEqual(w.lines(), []);
  assert.deepStrictEqual(w.measurements, []);
});

test('AC14: a takeForRemoval that throws writes nothing and throws nothing', async () => {
  const w = watchWorld({ listing: (e) => { if (e >= 2000) throw new Error('ps failed'); return procs(e); } });
  w.deps.takeForRemoval = () => { throw new Error('rename failed'); };
  await w.run();
  assert.deepStrictEqual(w.lines(), []);
});

for (const sig of ['SIGTERM', 'SIGINT']) {
  test('AC18.1: ' + sig + ' removes the claim and leaves the entry and the log', async () => {
    let claimBefore = null;
    const w = watchWorld({
      listing: (e, world) => {
        if (e === 1000) { claimBefore = fs.readdirSync(world.claims); fire(world, sig); }
        return procs(e, { to: 5000 });
      },
    });
    await w.run();
    assert.deepStrictEqual(claimBefore, ['shell-10.claim']);
    assert.deepStrictEqual(fs.readdirSync(w.claims), []);
    const rows = w.entries();
    assert.strictEqual(rows.length, 1);
    assert.strictEqual(rows[0].entry.pid, WATCHER);
    assert.deepStrictEqual(w.lines(), []);
    assert.deepStrictEqual(w.measurements, []);
    assert.strictEqual(w.listedAt[w.listedAt.length - 1], 1000, 'the loop ends at the flag');
    assert.deepStrictEqual(w.unsubs.sort(), ['SIGHUP', 'SIGINT', 'SIGTERM']);
  });
}

test('AC18.1: a signal that arrives while the search is still running ends it', async () => {
  const w = watchWorld({ listing: (e, world) => { if (e === 200) fire(world, 'SIGTERM'); return procs(e, { from: Infinity }); } });
  await w.run();
  assert.strictEqual(w.entries().length, 1);
  assert.deepStrictEqual(w.lines(), []);
  assert.strictEqual(w.listedAt[w.listedAt.length - 1], 200);
});

test('AC18.2: SIGHUP is ignored', async () => {
  const w = watchWorld({ listing: (e, world) => { if (e === 1000) fire(world, 'SIGHUP'); return procs(e, { to: 3000 }); } });
  await w.run();
  assert.deepStrictEqual(w.lines().map((l) => l.ended), ['done']);
  assert.deepStrictEqual(w.entries(), []);
});

test('AC18.3: the entry left behind by a signal is reaped by its owner\'s death', async () => {
  const w = watchWorld({ listing: (e, world) => { if (e === 1000) fire(world, 'SIGTERM'); return procs(e, { to: 5000 }); } });
  await w.run();
  const rows = entriesMod.readEntries(w.dir, { isPidAlive: () => false });
  assert.strictEqual(rows.length, 1);
  assert.strictEqual(rows[0].alive, false);
});

const gone = (lines) => lines.map((l) => [l.ended, l.cpuMs]);
test('totals unreadable on every sample ends watcher-gone with no measurement', async () => {
  const w = watchWorld({ listing: (e) => procs(e, { to: 2000 }), totals: () => { throw new Error('osascript timed out'); } });
  await w.run();
  assert.deepStrictEqual(gone(w.lines()), [['watcher-gone', null]]);
  assert.strictEqual(w.lines()[0].wallMs, 2000);
  assert.deepStrictEqual(w.measurements, []);
  assert.deepStrictEqual(w.entries(), []);
});

test('a totals Map that leaves out the shell on every sample also ends watcher-gone', async () => {
  const w = watchWorld({ listing: (e) => procs(e, { to: 2000 }), totals: () => T({ 99: [1, 1] }) });
  await w.run();
  assert.deepStrictEqual(gone(w.lines()), [['watcher-gone', null]]);
  assert.deepStrictEqual(w.measurements, []);
});

test('one readable totals sample among failures measures normally', async () => {
  const w = watchWorld({
    listing: (e) => procs(e, { to: 3000 }),
    totals: (e) => { if (e !== 1000) throw new Error('osascript timed out'); return T({ [SH]: [0, 0] }); },
  });
  await w.run();
  assert.deepStrictEqual(gone(w.lines()), [['done', 0]]);
  assert.strictEqual(w.measurements.length, 1);
});

const measuringSpec = () => specOf({ weight: null, commands: [hcmd('pnpm exec tsc --noEmit', 'measuring')] });
test('a measuring-only call that throws or is signalled writes no line', async () => {
  const thrown = watchWorld({ spec: measuringSpec(), listing: (e) => { if (e >= 2000) throw new Error('ps failed'); return procs(e); } });
  await thrown.run();
  assert.deepStrictEqual(thrown.lines(), []);
  assert.deepStrictEqual(thrown.measurements, []);
  const signalled = watchWorld({ spec: measuringSpec(), listing: (e, world) => { if (e === 1000) fire(world, 'SIGTERM'); return procs(e, { to: 5000 }); } });
  await signalled.run();
  assert.deepStrictEqual(signalled.lines(), []);
  assert.deepStrictEqual(signalled.measurements, []);
  assert.deepStrictEqual(fs.readdirSync(signalled.claims), []);
  const unreadable = watchWorld({ spec: measuringSpec(), listing: (e) => procs(e, { to: 2000 }), totals: () => { throw new Error('x'); } });
  await unreadable.run();
  assert.deepStrictEqual(unreadable.lines(), []);
  assert.deepStrictEqual(unreadable.measurements, []);
});

test('a late-start run still records its measurement', async () => {
  const w = watchWorld({ spec: specOf({ mode: 'holding', entryId: 'E5' }), listing: (e) => procs(e, { from: 35000, to: 37000 }) });
  await w.run();
  assert.strictEqual(w.lines().length, 1);
  assert.strictEqual(w.measurements.length, 1);
});

test('a measuring-only call whose session ends before a shell is found writes nothing', async () => {
  const w = watchWorld({ spec: measuringSpec(), listing: (e) => procs(e, { from: Infinity, sessionTo: 1000 }) });
  await w.run();
  assert.deepStrictEqual(w.lines(), []);
  assert.deepStrictEqual(w.measurements, []);
});

test('a slow totals read (every read in this run, sample or outside-load) does not push the next sample later', async () => {
  const w = watchWorld({
    listing: (e) => procs(e, { to: 3000 }),
    totals: (e, pids) => { w.tick(300); return new Map(pids.map((p) => [p, { ownMs: 0, childrenMs: 0 }])); },
  });
  await w.run();
  assert.deepStrictEqual(w.listedAt, [0, 1000, 2000, 3000]);
  assert.strictEqual(w.lines().find((l) => l.event === 'run').wallMs, 3000);
});

test('the next sleep is never negative', async () => {
  const w = watchWorld({
    listing: (e) => procs(e, { to: 3000 }),
    totals: (e, pids) => { w.tick(1500); return new Map(pids.map((p) => [p, { ownMs: 0, childrenMs: 0 }])); },
  });
  await w.run();
  assert.ok(w.sleeps.length > 0 && w.sleeps.every((ms) => ms >= 0));
});

test('a failed outside-load totals read is not retried every sample of that minute', async () => {
  let outsideReads = 0;
  const w = watchWorld({
    listing: (e) => [...procs(e, { from: 25000, to: 27000 }), P(77, SESSION, 'sleep 99')],
    totals: (e, pids) => {
      if (pids.includes(77)) { outsideReads += 1; throw new Error('osascript timed out'); }
      return new Map(pids.map((p) => [p, { ownMs: 0, childrenMs: 0 }]));
    },
  });
  fs.mkdirSync(w.dir, { recursive: true });
  entriesMod.writeEntry(w.dir, { v: 1, id: 'F1', kind: 'call', state: 'running', pid: 555, shellPid: 77, weight: 1 });
  await w.run();
  assert.strictEqual(outsideReads, 1);
  assert.strictEqual(w.lines().filter((l) => l.event === 'run').length, 1);
});

// ---- Task 6 review fixes ----
test('AC18.1: a signal that arrives during a sleep ends the follow without another listing', async () => {
  const w = watchWorld({ listing: (e) => procs(e, { to: 9000 }) });
  const sleep = w.deps.sleep;
  let n = 0;
  w.deps.sleep = async (ms) => { await sleep(ms); n += 1; if (n === 2) fire(w, 'SIGTERM'); };
  await w.run();
  assert.deepStrictEqual(w.listedAt, [0, 1000], 'no listing after the sleep that saw the signal');
  assert.strictEqual(w.entries().length, 1);
  assert.deepStrictEqual(w.lines(), []);
  assert.deepStrictEqual(fs.readdirSync(w.claims), []);
});

test('AC18.1: a signal that arrives during a search sleep ends the search without another listing', async () => {
  const w = watchWorld({ listing: (e) => procs(e, { from: Infinity }) });
  const sleep = w.deps.sleep;
  let n = 0;
  w.deps.sleep = async (ms) => { await sleep(ms); n += 1; if (n === 2) fire(w, 'SIGTERM'); };
  await w.run();
  assert.deepStrictEqual(w.listedAt, [0, 50]);
  assert.deepStrictEqual(w.lines(), []);
});

test('AC14: an appendLine that throws on the done path leaves no second line', async () => {
  const w = watchWorld({ listing: (e) => procs(e, { to: 2000 }) });
  let calls = 0;
  w.deps.appendLine = () => { calls += 1; throw new Error('disk full'); };
  await w.run();
  assert.strictEqual(calls, 1, 'the closing line is tried once');
  assert.deepStrictEqual(w.lines(), []);
  assert.deepStrictEqual(w.entries(), []);
  assert.deepStrictEqual(w.measurements, []);
});

test('watch never rejects: a throwing ensureOwnDir or writeEntry before any entry is held writes nothing', async () => {
  const dirFail = watchWorld({ listing: (e) => procs(e, { to: 2000 }) });
  const blocker = path.join(dirFail.tmp, 'blocker');
  fs.writeFileSync(blocker, '');
  dirFail.deps.tmp = blocker;
  await dirFail.run();
  assert.deepStrictEqual(dirFail.lines(), []);
  const writeFail = watchWorld({ listing: (e) => procs(e, { to: 2000 }) });
  writeFail.deps.writeEntry = () => { throw new Error('disk full'); };
  await writeFail.run();
  assert.deepStrictEqual(writeFail.lines(), []);
  assert.deepStrictEqual(writeFail.entries(), []);
});

test('watch never rejects: a non-ENOENT updateEntry error with the entry held follows AC14', async () => {
  const w = watchWorld({ spec: specOf({ mode: 'holding', entryId: 'E9' }), listing: (e) => procs(e, { to: 2000 }) });
  fs.mkdirSync(w.dir, { recursive: true });
  entriesMod.writeEntry(w.dir, { v: 1, id: 'E9', kind: 'call', state: 'running', pid: 555, shellPid: null, weight: 1 });
  w.deps.updateEntry = () => { throw Object.assign(new Error('denied'), { code: 'EACCES' }); };
  await w.run();
  assert.deepStrictEqual(w.entries(), []);
  assert.deepStrictEqual(w.lines().map((l) => [l.ended, l.wallMs]), [['watcher-gone', 0]]);
});
