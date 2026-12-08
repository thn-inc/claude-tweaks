'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { runCli } = require('../../helpers/run-cli');
const { isolateGhCache, wireFixture } = require('../../helpers/gh-cache');
const { scratchDir } = require('../../helpers/tmp-dir');
const { readText } = require('../../helpers/read-skill');
const { conditionalGetter, REFUSED_CODE, _resetWaitTotal } = require('../../../plugin/bin/lib/gh-cache/conditional-get');
const { appendStop, appendWait, stopsPath, waitsPath } = require('../../../plugin/bin/lib/wait-for/marker');

const CLI = path.resolve(__dirname, '../../../plugin/bin/wait-for.js');
const MARKER_JS = path.resolve(__dirname, '../../../plugin/bin/lib/wait-for/marker.js');
const { USAGE, TARGETS } = require('../../../plugin/bin/lib/wait-for/index');

// The default getter must never read the machine cache, whoever launches the file.
let restoreGhCache = null;
before(() => { isolateGhCache({ after: (f) => { restoreGhCache = f; } }); });
after(() => { if (restoreGhCache) restoreGhCache(); });

const T = Date.parse('2026-11-16T00:00:00Z');
const SID = 'sess-1';
const ENV = { CLAUDE_CODE_SESSION_ID: SID };
const final = (agentId) => ({ agentId, at: 1, blocked: false, pending: 0 });

function tmp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ct-wait-cli-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

// A fake clock: sleep(ms) records ms, advances the clock, then calls onSleep with the
// number of sleeps so far. Bounded: the 1,001st sleep throws. `now` (epoch) and
// `monotonicNow` advance together; stepEpoch(ms) moves only the epoch, as a wall-clock
// step does.
function clock(startMs, onSleep = () => {}) {
  let t = startMs;
  let epochOffset = 0;
  const sleeps = [];
  return {
    sleeps,
    now: () => t + epochOffset,
    monotonicNow: () => t,
    stepEpoch: (ms) => { epochOffset += ms; },
    advance: (ms) => { t += ms; },
    sleep: async (ms) => {
      if (sleeps.length >= 1000) throw new Error('fake sleep called more than 1000 times');
      sleeps.push(ms);
      t += ms;
      onSleep(sleeps.length);
    },
  };
}

async function call(argv, { c, dir, env = ENV }) {
  const res = await runCli(CLI, argv, { env, deps: { now: c.now, monotonicNow: c.monotonicNow, sleep: c.sleep, tmpDir: () => dir } });
  const out = res.stdout ? JSON.parse(res.stdout) : null;
  return { ...res, out };
}

test('AC2.1: agents exits 0 after three sleeps when one of two ids gains a final stop', async (t) => {
  const dir = tmp(t);
  const c = clock(T, (n) => { if (n === 3) appendStop(SID, final('a'), { tmpDir: dir }); });
  const r = await call(['agents', '--ids', 'a,b'], { c, dir });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(c.sleeps.length, 3);
  assert.deepEqual(r.out.reported, ['a']);
  assert.deepEqual(r.out.pending, ['b']);
  assert.equal(r.out.changed, true);
  assert.equal(r.out.state, 'reported');
  assert.equal(r.out.stops, 1);
  assert.equal(r.out.bound, undefined);
  assert.equal(r.stdout.split('\n').length, 2, 'one line');
});

test('AC2.2: blocked, pending above 0 and pending null are not final', async (t) => {
  const dir = tmp(t);
  appendStop(SID, { agentId: 'a', at: 1, blocked: true, pending: 0 }, { tmpDir: dir });
  appendStop(SID, { agentId: 'a', at: 1, blocked: false, pending: 2 }, { tmpDir: dir });
  appendStop(SID, { agentId: 'a', at: 1, blocked: false, pending: null }, { tmpDir: dir });
  const c = clock(T);
  const r1 = await call(['agents', '--ids', 'a', '--max-seconds', '3'], { c, dir });
  assert.equal(r1.code, 3, r1.stderr);
  assert.equal(r1.out.bound, 'call');
  assert.equal(r1.out.stops, 3);
  assert.equal(r1.out.changed, false);
  assert.equal(r1.out.state, 'pending');
  appendStop(SID, final('a'), { tmpDir: dir });
  const r2 = await call(['agents', '--ids', 'a', '--max-seconds', '3'], { c, dir });
  assert.equal(r2.code, 0, r2.stderr);
  assert.deepEqual(r2.out.reported, ['a']);
});

test('AC3.1: agents with no change exits 3 at the call bound after ceil(max/interval) sleeps', async (t) => {
  const dir = tmp(t);
  const c = clock(T);
  const r = await call(['agents', '--ids', 'a'], { c, dir });
  assert.equal(r.code, 3, r.stderr);
  assert.equal(r.out.bound, 'call');
  assert.deepEqual(c.sleeps, new Array(100).fill(1000));
  assert.equal(r.out.elapsedSeconds, 100);
  assert.equal(r.out.stops, 0);
  assert.equal(r.out.window, 1);
  assert.equal(r.out.deadlineEpoch, T / 1000 + 1200);
});

test('AC4.1/AC4.2/AC4.3: three identical calls share one window; a fourth opens window 2', async (t) => {
  const dir = tmp(t);
  const c = clock(T);
  const argv = ['agents', '--ids', 'a,b', '--max-seconds', '150', '--window-seconds', '400'];
  const r1 = await call(argv, { c, dir });
  const r2 = await call(argv, { c, dir });
  const r3 = await call(argv, { c, dir });
  for (const r of [r1, r2, r3]) {
    assert.equal(r.code, 3, r.stderr);
    assert.equal(r.out.deadlineEpoch, T / 1000 + 400);
    assert.equal(r.out.window, 1);
  }
  assert.equal(r1.out.bound, 'call');
  assert.equal(r1.out.elapsedSeconds, 150);
  assert.equal(r2.out.bound, 'call');
  assert.equal(r2.out.elapsedSeconds, 150);
  assert.equal(r3.out.bound, 'deadline');
  assert.equal(r3.out.elapsedSeconds, 100);
  const start4 = c.now();
  const r4 = await call(argv, { c, dir });
  assert.equal(r4.out.window, 2);
  assert.equal(r4.out.deadlineEpoch, start4 / 1000 + 400);
});

// Spec: "The nearer bound ends the call; when both pass at the same poll, `bound` is `deadline`."
test('AC4.2: when the call bound and the window deadline pass at the same poll, bound is deadline', async (t) => {
  const dir = tmp(t);
  const c = clock(T);
  const argv = ['agents', '--ids', 'a', '--max-seconds', '100', '--window-seconds', '100'];
  const r1 = await call(argv, { c, dir });
  assert.equal(r1.code, 3, r1.stderr);
  assert.equal(r1.out.bound, 'deadline');
  assert.equal(r1.out.elapsedSeconds, 100);
  const r2 = await call(argv, { c, dir });
  assert.equal(r2.out.window, 2);
});

test('AC4.4: a call after an open window\'s deadline exits 3 after one poll and zero sleeps', async (t) => {
  const dir = tmp(t);
  const c = clock(T);
  const argv = ['agents', '--ids', 'a', '--max-seconds', '10', '--window-seconds', '60'];
  const r1 = await call(argv, { c, dir });
  assert.equal(r1.out.bound, 'call');
  c.advance(120000);
  const before = c.sleeps.length;
  // Count polls by wrapping the agents target's poll for this one call.
  const poll = TARGETS.agents.poll;
  let polls = 0;
  TARGETS.agents.poll = (ctx) => { polls += 1; return poll(ctx); };
  let r2;
  try {
    r2 = await call(argv, { c, dir });
  } finally {
    TARGETS.agents.poll = poll;
  }
  assert.equal(r2.code, 3, r2.stderr);
  assert.equal(r2.out.bound, 'deadline');
  assert.equal(r2.out.deadlineEpoch, T / 1000 + 60);
  assert.equal(c.sleeps.length - before, 0);
  assert.equal(polls, 1);
});

test('the last sleep before a bound is clamped to the time left', async (t) => {
  const dir = tmp(t);
  // Starts half a second past T: openedAt floors to T/1000, so the deadline is 59.5 s away.
  const c = clock(T + 500);
  const r = await call(['agents', '--ids', 'a', '--window-seconds', '60'], { c, dir });
  assert.equal(r.code, 3, r.stderr);
  assert.equal(r.out.bound, 'deadline');
  assert.deepEqual(c.sleeps, [...new Array(59).fill(1000), 500]);
});

test('a backward wall-clock step does not extend the call bound', async (t) => {
  const dir = tmp(t);
  const c = clock(T, (n) => { if (n === 3) c.stepEpoch(-3600 * 1000); });
  const r = await call(['agents', '--ids', 'a', '--max-seconds', '10'], { c, dir });
  assert.equal(r.code, 3, r.stderr);
  assert.equal(r.out.bound, 'call');
  assert.equal(r.out.elapsedSeconds, 10);
  assert.deepEqual(c.sleeps, new Array(10).fill(1000));
});

test('a window closed done and later deadline does not count toward window', async (t) => {
  const dir = tmp(t);
  const w = 'agents:a,b:1';
  appendWait(SID, { kind: 'open', window: w, target: 'agents', key: 'a,b', ids: ['a', 'b'], openedAt: 0, deadline: 60, n: 1 }, { tmpDir: dir });
  appendWait(SID, { kind: 'close', window: w, reason: 'done', at: 10 }, { tmpDir: dir });
  appendWait(SID, { kind: 'close', window: w, reason: 'deadline', at: 60 }, { tmpDir: dir });
  const r = await call(['agents', '--ids', 'a,b', '--max-seconds', '1'], { c: clock(T), dir });
  assert.equal(r.code, 3, r.stderr);
  assert.equal(r.out.window, 1);
});

test('AC4.5: a call listing an id outside the open window opens a new window 1', async (t) => {
  const dir = tmp(t);
  const c = clock(T);
  const r1 = await call(['agents', '--ids', 'a,b', '--max-seconds', '5'], { c, dir });
  const start2 = c.now();
  const r2 = await call(['agents', '--ids', 'a,c', '--max-seconds', '5'], { c, dir });
  assert.equal(r2.out.deadlineEpoch, start2 / 1000 + 1200);
  assert.notEqual(r2.out.deadlineEpoch, r1.out.deadlineEpoch);
  assert.equal(r2.out.window, 1);
  const r3 = await call(['agents', '--ids', 'b', '--max-seconds', '5'], { c, dir });
  assert.equal(r3.out.deadlineEpoch, r1.out.deadlineEpoch);
});

test('two sibling subagents of one root session: a window for a,b is not joined by a call for c', async (t) => {
  const dir = tmp(t);
  const c = clock(T);
  const r1 = await call(['agents', '--ids', 'a,b', '--max-seconds', '5'], { c, dir });
  const start2 = c.now();
  const r2 = await call(['agents', '--ids', 'c', '--max-seconds', '5'], { c, dir });
  assert.equal(r2.out.deadlineEpoch, start2 / 1000 + 1200);
  assert.notEqual(r2.out.deadlineEpoch, r1.out.deadlineEpoch);
  assert.equal(r2.out.window, 1);
});

test('AC13.1/AC13.2: each final stop is returned once', async (t) => {
  const dir = tmp(t);
  const c = clock(T);
  appendStop(SID, final('x'), { tmpDir: dir });
  const argv = ['agents', '--ids', 'x', '--max-seconds', '5'];
  const r1 = await call(argv, { c, dir });
  assert.equal(r1.code, 0, r1.stderr);
  assert.deepEqual(r1.out.reported, ['x']);
  const r2 = await call(argv, { c, dir });
  assert.equal(r2.code, 3, r2.stderr);
  assert.equal(r2.out.bound, 'call');
  appendStop(SID, final('x'), { tmpDir: dir });
  const r3 = await call(argv, { c, dir });
  assert.equal(r3.code, 0, r3.stderr);
  assert.deepEqual(r3.out.reported, ['x']);
  assert.equal(r3.out.stops, 2);
});

test('two undelivered finals deliver once', async (t) => {
  const dir = tmp(t);
  const c = clock(T);
  appendStop(SID, final('x'), { tmpDir: dir });
  appendStop(SID, final('x'), { tmpDir: dir });
  const argv = ['agents', '--ids', 'x', '--max-seconds', '5'];
  const r1 = await call(argv, { c, dir });
  assert.equal(r1.code, 0, r1.stderr);
  const r2 = await call(argv, { c, dir });
  assert.equal(r2.code, 3, r2.stderr);
});

test('two overlapping agents calls: the call whose delivered line lands second keeps waiting', async (t) => {
  const dir = tmp(t);
  appendStop(SID, final('x'), { tmpDir: dir });
  const wp = waitsPath(SID, { tmpDir: dir });
  const realWrite = fs.writeSync;
  let raced = false;
  t.mock.method(fs, 'writeSync', (fd, data, ...rest) => {
    if (!raced && typeof data === 'string' && data.includes('"kind":"delivered"')) {
      raced = true;
      fs.appendFileSync(wp, JSON.stringify({ kind: 'delivered', agentId: 'x', stop: 0, claim: 'the-other-call' }) + '\n');
    }
    return realWrite(fd, data, ...rest);
  });
  const r = await call(['agents', '--ids', 'x', '--max-seconds', '3'], { c: clock(T), dir });
  assert.equal(raced, true, 'the other call appended first');
  assert.equal(r.code, 3, r.stderr);
  assert.equal(r.out.bound, 'call');
  assert.deepEqual(r.out.reported, []);
  assert.deepEqual(r.out.pending, ['x']);
});

test('the done close: a call that reports every listed id closes its window', async (t) => {
  const dir = tmp(t);
  const c = clock(T);
  appendStop(SID, final('a'), { tmpDir: dir });
  const r1 = await call(['agents', '--ids', 'a'], { c, dir });
  assert.equal(r1.code, 0, r1.stderr);
  assert.deepEqual(r1.out.pending, []);
  c.advance(7000);
  const start2 = c.now();
  const r2 = await call(['agents', '--ids', 'a', '--max-seconds', '5'], { c, dir });
  assert.equal(r2.out.deadlineEpoch, start2 / 1000 + 1200);
  assert.notEqual(r2.out.deadlineEpoch, r1.out.deadlineEpoch);
  assert.equal(r2.out.window, 1);
});

test('AC10.2: a missing marker file runs to the bound with stops 0', async (t) => {
  const dir = tmp(t);
  const c = clock(T);
  const r = await call(['agents', '--ids', 'a', '--max-seconds', '3'], { c, dir });
  assert.equal(r.code, 3, r.stderr);
  assert.equal(r.out.stops, 0);
});

test('AC10.3: a symlink or a directory at the marker path exits 2 and is not read', { skip: process.platform === 'win32' && 'creating a symlink needs a privilege on win32' }, async (t) => {
  const dir = tmp(t);
  const p = stopsPath(SID, { tmpDir: dir });
  const argv = ['agents', '--ids', 'a', '--max-seconds', '3'];

  // (a) a symlink to a file holding a final stop: following it would exit 0.
  const target = path.join(dir, 'elsewhere.jsonl');
  fs.writeFileSync(target, JSON.stringify(final('a')) + '\n');
  fs.symlinkSync(target, p);
  const ra = await call(argv, { c: clock(T), dir });
  assert.equal(ra.code, 2);
  assert.ok(ra.stderr.includes(p), ra.stderr);
  assert.equal(ra.stdout, '');

  // (b) a dangling symlink.
  fs.unlinkSync(p);
  fs.symlinkSync(path.join(dir, 'missing.jsonl'), p);
  const rb = await call(argv, { c: clock(T), dir });
  assert.equal(rb.code, 2);
  assert.ok(rb.stderr.includes(p), rb.stderr);
  assert.equal(rb.stdout, '');

  // (c) a directory.
  fs.unlinkSync(p);
  fs.mkdirSync(p);
  const rc = await call(argv, { c: clock(T), dir });
  assert.equal(rc.code, 2);
  assert.ok(rc.stderr.includes(p), rc.stderr);
  assert.equal(rc.stdout, '');
});

test('AC10.4: a bad JSON line is skipped and the final stop after it is read', async (t) => {
  const dir = tmp(t);
  fs.writeFileSync(stopsPath(SID, { tmpDir: dir }), 'garbage\n' + JSON.stringify(final('a')) + '\n');
  const r = await call(['agents', '--ids', 'a', '--max-seconds', '3'], { c: clock(T), dir });
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(r.out.reported, ['a']);
});

test('a corrupt delivered line does not hide a later stop', async (t) => {
  const dir = tmp(t);
  appendWait(SID, { kind: 'delivered', agentId: 'x', stop: 'x' }, { tmpDir: dir });
  appendStop(SID, final('x'), { tmpDir: dir });
  const r = await call(['agents', '--ids', 'x', '--max-seconds', '3'], { c: clock(T), dir });
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(r.out.reported, ['x']);
});

test('AC12.1: agents with no session id exits 2 and names it', async (t) => {
  const dir = tmp(t);
  const r = await call(['agents', '--ids', 'a'], { c: clock(T), dir, env: {} });
  assert.equal(r.code, 2);
  assert.match(r.stderr, /CLAUDE_CODE_SESSION_ID/);
  assert.match(r.stderr, /--session/);
  assert.deepEqual(fs.readdirSync(dir), [], 'nothing touched');
  const r2 = await call(['agents', '--ids', 'a', '--max-seconds', '1', '--session', 'other'], { c: clock(T), dir, env: {} });
  assert.equal(r2.code, 3, r2.stderr);
});

test('AC12.2: a session id outside [A-Za-z0-9_-] exits 2', async (t) => {
  const dir = tmp(t);
  const r1 = await call(['agents', '--ids', 'a'], { c: clock(T), dir, env: { CLAUDE_CODE_SESSION_ID: 'a.b' } });
  assert.equal(r1.code, 2);
  const r2 = await call(['agents', '--ids', 'a', '--session', '../x'], { c: clock(T), dir });
  assert.equal(r2.code, 2);
  assert.deepEqual(fs.readdirSync(dir), [], 'nothing touched');
});

test('AC7.1: malformed invocations exit 2 with the usage', async (t) => {
  const dir = tmp(t);
  const bad = [
    ['bogus'],
    ['agents', '--ids', 'a', '--bogus', '1'],
    ['agents', '--ids'],
    ['agents', '--ids', 'a', '--max-seconds', '151'],
    ['agents', '--ids', 'a', '--window-seconds', '3601'],
    ['agents'],
    ['agents', '--ids', ''],
    ['ci', '--pr', '1', '--run', '2'],
    ['agents', '--ids', 'a', 'constructor', 'x'],
    ['agents', '--ids', 'a', '--max-seconds', '0'],
    [],
  ];
  for (const argv of bad) {
    const r = await call(argv, { c: clock(T), dir });
    assert.equal(r.code, 2, JSON.stringify(argv));
    assert.ok(r.stderr.includes(USAGE), JSON.stringify(argv));
    assert.match(r.stderr, /^wait-for\.js: /, JSON.stringify(argv));
    assert.equal(r.stdout, '', JSON.stringify(argv));
  }
  const ok1 = await call(['agents', '--ids', 'a', '--max-seconds', '150'], { c: clock(T), dir });
  assert.equal(ok1.code, 3, ok1.stderr);
  const ok2 = await call(['agents', '--ids', 'a', '--max-seconds', '1', '--window-seconds', '3600'], { c: clock(T), dir });
  assert.equal(ok2.code, 3, ok2.stderr);
});

test('AC7.2: --help exits 0 with the usage on stdout', async (t) => {
  const dir = tmp(t);
  for (const argv of [['--help'], ['agents', '--help']]) {
    const r = await runCli(CLI, argv, { env: ENV, deps: { tmpDir: () => dir } });
    assert.equal(r.code, 0);
    assert.equal(r.stdout, USAGE);
    assert.equal(r.stderr, '');
  }
  assert.ok(USAGE.includes('verify.js'));
  assert.ok(USAGE.includes('--max-seconds 150'));
});

test('AC9.1: a real process exits 0 when a second process appends a final stop after one second', { timeout: 60000 }, async (t) => {
  const dir = tmp(t);
  const sid = `ac9-${process.pid}`;
  const env = { ...process.env, TMPDIR: dir, TMP: dir, TEMP: dir };
  const waiter = spawn(process.execPath, [CLI, 'agents', '--ids', 'x', '--max-seconds', '30', '--session', sid], { env, windowsHide: true });
  let stdout = '';
  let stderr = '';
  waiter.stdout.on('data', (d) => { stdout += d; });
  waiter.stderr.on('data', (d) => { stderr += d; });
  const closed = new Promise((resolve) => waiter.on('close', resolve));
  const script =
    'setTimeout(() => { require(process.argv[1]).appendStop(process.argv[3], ' +
    "{ agentId: 'x', at: 1, blocked: false, pending: 0 }, { tmpDir: process.argv[2] }); }, 1000);";
  const writer = spawn(process.execPath, ['-e', script, MARKER_JS, dir, sid], { windowsHide: true });
  const written = new Promise((resolve) => writer.on('close', resolve));
  const [code, writerCode] = await Promise.all([closed, written]);
  assert.equal(writerCode, 0);
  assert.equal(code, 0, stderr);
  assert.deepEqual(JSON.parse(stdout).reported, ['x']);
});

// ---- pid and ci targets (Task 4) ----

// A bounded fake runner: returns or throws the next answer, throws past the end, records each query.
function scripted(answers) {
  const queries = [];
  const optsSeen = [];
  const runner = (query, opts) => {
    queries.push(query);
    optsSeen.push(opts);
    if (queries.length > answers.length) throw new Error('unexpected call');
    const a = answers[queries.length - 1];
    if (a instanceof Error) throw a;
    return a;
  };
  return { runner, queries, optsSeen };
}

// call() with extra deps (runner, isPidAlive, cwd) merged in.
async function callWith(argv, { c, dir, env = ENV, deps = {} }) {
  const res = await runCli(CLI, argv, { env, deps: { now: c.now, monotonicNow: c.monotonicNow, sleep: c.sleep, tmpDir: () => dir, ...deps } });
  return { ...res, out: res.stdout ? JSON.parse(res.stdout) : null };
}

test('AC3.1: pid with no change exits 3 at the call bound', async (t) => {
  const dir = tmp(t);
  const c = clock(T);
  let calls = 0;
  const r = await callWith(['pid', '--pid', '42'], { c, dir, deps: { isPidAlive: () => { calls += 1; return true; } } });
  assert.equal(r.code, 3, r.stderr);
  assert.equal(r.out.bound, 'call');
  assert.equal(r.out.state, 'alive');
  assert.deepEqual(c.sleeps, new Array(100).fill(1000));
  assert.equal(calls, 101);
});

test('AC3.1: ci --pr with no change reads three times at the 60 s GitHub cadence, the last sleep cut to the time left', async (t) => {
  const dir = tmp(t);
  const c = clock(T);
  const { runner, queries } = scripted(new Array(10).fill({ state: 'pending' }));
  const r = await callWith(['ci', '--pr', '7', '--max-seconds', '100'], { c, dir, deps: { runner, cwd: () => dir } });
  assert.equal(r.code, 3, r.stderr);
  assert.equal(r.out.bound, 'call');
  // A sourceless envelope reads as GitHub: 60 s between reads.
  assert.deepEqual(c.sleeps, [60000, 40000]);
  assert.equal(queries.length, 3);
  assert.equal(r.out.readFailures, 0);
});

test('AC6.1: pid exits 0 once the process is gone, and 2 for a pid that is not a positive integer', async (t) => {
  const dir = tmp(t);
  const c = clock(T);
  const answers = [true, true, false];
  let i = 0;
  const r = await callWith(['pid', '--pid', '42'], { c, dir, deps: { isPidAlive: () => answers[i++] } });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(c.sleeps.length, 2);
  assert.equal(r.out.state, 'gone');
  assert.equal(r.out.changed, true);
  for (const bad of ['0', '-3', '1.5', 'abc', '99999999999']) {
    const rb = await callWith(['pid', '--pid', bad], { c: clock(T), dir, deps: { isPidAlive: () => false } });
    assert.equal(rb.code, 2, bad);
    assert.equal(rb.stdout, '', bad);
  }
});

test('AC6.2: a real process — wait-for.js pid exits 0 after a child that lives one second exits', { timeout: 60000 }, async (t) => {
  const dir = tmp(t);
  const sid = `ac6-${process.pid}`;
  const env = { ...process.env, TMPDIR: dir, TMP: dir, TEMP: dir };
  const target = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 1000)'], { windowsHide: true });
  const targetClosed = new Promise((resolve) => target.on('close', resolve));
  const waiter = spawn(process.execPath, [CLI, 'pid', '--pid', String(target.pid), '--max-seconds', '30', '--session', sid], { env, windowsHide: true });
  let stdout = '';
  let stderr = '';
  waiter.stdout.on('data', (d) => { stdout += d; });
  waiter.stderr.on('data', (d) => { stderr += d; });
  const closed = new Promise((resolve) => waiter.on('close', resolve));
  const [code] = await Promise.all([closed, targetClosed]);
  assert.equal(code, 0, stderr);
  assert.equal(JSON.parse(stdout).state, 'gone');
});

test('AC5.1: ci --pr exits 0 with green after two sleeps', async (t) => {
  const dir = tmp(t);
  const c = clock(T);
  const { runner, queries } = scripted([{ state: 'pending' }, { state: 'pending' }, { state: 'green' }]);
  const r = await callWith(['ci', '--pr', '7'], { c, dir, deps: { runner, cwd: () => dir } });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.out.state, 'green');
  assert.equal(r.out.changed, true);
  assert.equal(c.sleeps.length, 2);
  assert.deepEqual(queries, [{ pr: 7, fresh: true }, { pr: 7 }, { pr: 7 }]);
});

for (const state of ['red', 'inherited-red', 'green']) {
  test(`AC5.2: ci --pr exits 0 on the first poll for ${state}`, async (t) => {
    const dir = tmp(t);
    const c = clock(T);
    const { runner } = scripted([{ state }]);
    const r = await callWith(['ci', '--pr', '7'], { c, dir, deps: { runner, cwd: () => dir } });
    assert.equal(r.code, 0, r.stderr);
    assert.equal(r.out.state, state);
    assert.equal(c.sleeps.length, 0);
  });
}

test('AC5.3: ci --run exits 0 when the run completes and prints its conclusion', async (t) => {
  const dir = tmp(t);
  const c = clock(T);
  const { runner, queries } = scripted([{ status: 'in_progress', conclusion: '' }, { status: 'completed', conclusion: 'success' }]);
  const pins = [];
  const r = await callWith(['ci', '--run', '99'], { c, dir, deps: { runner, cwd: () => dir, pinGhHost: (...args) => { pins.push(args); } } });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.out.state, 'completed');
  assert.equal(r.out.conclusion, 'success');
  assert.deepEqual(queries, [{ run: '99' }, { run: '99' }]);
  assert.deepEqual(pins, []);
});

test('ci --run --repo: the runner query carries the repo', async (t) => {
  const dir = tmp(t);
  const c = clock(T);
  const { runner, queries } = scripted([{ status: 'completed', conclusion: 'success' }]);
  const pins = [];
  const r = await callWith(['ci', '--run', '99', '--repo', 'acme/widgets'], { c, dir, deps: { runner, cwd: () => dir, pinGhHost: (...args) => { pins.push(args); } } });
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(queries, [{ run: '99', repo: 'acme/widgets' }]);
  assert.equal(pins.length, 1);
  assert.deepEqual(pins[0][0], { host: null, owner: 'acme', name: 'widgets' });
  assert.equal(pins[0][1].cwd, dir);
});

test('realDeps.pinGhHost is a function', () => {
  assert.equal(typeof require('../../../plugin/bin/wait-for.js').realDeps.pinGhHost, 'function');
});

test('ci --run --repo: a malformed or misplaced --repo exits 2', async (t) => {
  const bad = [
    ['ci', '--run', '9', '--repo', 'widgets'], ['ci', '--run', '9', '--repo', 'a/b/c'], ['ci', '--run', '9', '--repo', 'acme/'],
    ['ci', '--run', '9', '--repo', '../..'], ['ci', '--run', '9', '--repo', 'acme/..'], ['ci', '--run', '9', '--repo', './x'],
    ['ci', '--pr', '9', '--repo', 'acme/widgets'], ['pid', '--pid', '9', '--repo', 'acme/widgets'], ['agents', '--ids', 'x', '--repo', 'acme/widgets'],
  ];
  for (const argv of bad) {
    const dir = tmp(t);
    const { runner, queries } = scripted([]);
    const r = await callWith(argv, { c: clock(T), dir, deps: { runner, cwd: () => dir } });
    assert.equal(r.code, 2, argv.join(' '));
    assert.equal(queries.length, 0, argv.join(' '));
    if (argv[1] === '--pr') assert.match(r.stderr, /--repo is only for ci --run/);
    if (argv[0] !== 'ci') assert.match(r.stderr, /unknown flag: --repo/, argv.join(' '));
  }
});

test('realDeps.runner with a repo and no injected getter builds a cache-enabled getter from the explicit repo', () => {
  // CT_GH_CACHE_DIR (an absolute path) is the store (gh-cache/store.js); XDG_CONFIG_HOME roots the agent socket
  // path (agent-transport.js), so a scratch dir there holds no github-gate.sock and no agent is asked.
  const env = { CT_GH_CACHE_DIR: scratchDir('ct-waitfor-store-'), XDG_CONFIG_HOME: scratchDir('ct-waitfor-xdg-') };
  const r = runRealRunner({ run: 5, repo: 'acme/widgets' }, { cwd: os.tmpdir(), env, timeoutMs: 600000 }, 'HTTP/2.0 200 OK\r\nEtag: W/"x"\r\n\r\n{"status":"completed","conclusion":"success","id":5}');
  assert.deepEqual(r.out, { status: 'completed', conclusion: 'success' });
  assert.deepEqual(r.args, ['api', '-i', 'repos/acme/widgets/actions/runs/5']);
});

test('realDeps.runner keys its getter on the repo: a repo call then a no-repo call in one module load', () => {
  const cp = require('child_process');
  const real = cp.execFileSync;
  const seen = [];
  const key = require.resolve('../../../plugin/bin/wait-for.js');
  const saved = require.cache[key];
  const env = { CT_GH_CACHE_DIR: scratchDir('ct-waitfor-store-'), XDG_CONFIG_HOME: scratchDir('ct-waitfor-xdg-'), GH_REPO: 'other/elsewhere' };
  const answer = 'HTTP/2.0 200 OK\r\nEtag: W/"x"\r\n\r\n{"status":"completed","conclusion":"success","id":5}';
  try {
    cp.execFileSync = (file, args) => { seen.push(args); return args.includes('-i') ? answer : '{"status":"completed","conclusion":"success","id":5}'; };
    delete require.cache[key];
    const { runner } = require(key).realDeps;
    runner({ run: 5, repo: 'acme/widgets' }, { cwd: os.tmpdir(), env, timeoutMs: 600000 });
    runner({ run: 5 }, { cwd: os.tmpdir(), env, timeoutMs: 600000 });
  } finally {
    cp.execFileSync = real;
    if (saved) require.cache[key] = saved; else delete require.cache[key];
  }
  assert.deepEqual(seen[0], ['api', '-i', 'repos/acme/widgets/actions/runs/5']);
  assert.deepEqual(seen[1], ['api', 'repos/{owner}/{repo}/actions/runs/5']);
});

test('realDeps.runner with a repo reads that repository\'s run, not gh\'s base repo', () => {
  const getter = conditionalGetter({ repo: 'acme/widgets', env: {}, dir: scratchDir('ct-waitfor-repo-'), agent: false });
  const seen = [];
  const answers = ['HTTP/2.0 200 OK\r\n\r\n' + JSON.stringify({ status: 'completed', conclusion: 'success', id: 7 })];
  assert.deepEqual(pollRun(getter, answers, seen, { run: 7, repo: 'acme/widgets' }), { status: 'completed', conclusion: 'success' });
  assert.deepEqual(seen[0], ['api', '-i', 'repos/acme/widgets/actions/runs/7']);
});

test('AC5.4: a runner that throws on the first read exits 2', async (t) => {
  const dir = tmp(t);
  const { runner } = scripted([new Error('gh exploded')]);
  const r = await callWith(['ci', '--pr', '7'], { c: clock(T), dir, deps: { runner, cwd: () => dir } });
  assert.equal(r.code, 2);
  assert.match(r.stderr, /gh exploded/);
  assert.equal(r.stdout, '');
});

test('AC5.5: a throw after a good read counts as pending', async (t) => {
  const dir = tmp(t);
  const c = clock(T);
  const { runner } = scripted([{ state: 'pending' }, new Error('flaky'), { state: 'green' }]);
  const r = await callWith(['ci', '--pr', '7'], { c, dir, deps: { runner, cwd: () => dir } });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.out.readFailures, 1);
  assert.equal(r.out.state, 'green');
});

test('a read-failed envelope is a failed read', async (t) => {
  const dir = tmp(t);
  const first = scripted([{ state: 'read-failed' }]);
  const r1 = await callWith(['ci', '--pr', '7'], { c: clock(T), dir, deps: { runner: first.runner, cwd: () => dir } });
  assert.equal(r1.code, 2);
  assert.equal(r1.stdout, '');
  for (const bad of ['gh-absent', 'no-pr']) {
    const { runner } = scripted([{ state: 'pending' }, { state: bad }, { state: 'green' }]);
    const r = await callWith(['ci', '--pr', '7'], { c: clock(T), dir, deps: { runner, cwd: () => dir } });
    assert.equal(r.code, 0, r.stderr);
    assert.equal(r.out.readFailures, 1, bad);
  }
});

test('a non-object answer, a non-string state and a non-string status are failed reads', async (t) => {
  const dir = tmp(t);
  for (const [argv, answer] of [
    [['ci', '--pr', '7'], 'green'],
    [['ci', '--pr', '7'], { state: 3 }],
    [['ci', '--run', '9'], { status: null }],
    [['ci', '--run', '9'], null],
  ]) {
    const { runner } = scripted([answer]);
    const r = await callWith(argv, { c: clock(T), dir, deps: { runner, cwd: () => dir } });
    assert.equal(r.code, 2, JSON.stringify(answer));
  }
});

test('AC12.1: ci and pid with no session id exit 2 and name it', async (t) => {
  const dir = tmp(t);
  const boom = () => { throw new Error('must not be called'); };
  for (const argv of [['ci', '--pr', '7'], ['pid', '--pid', '42']]) {
    const r = await callWith(argv, { c: clock(T), dir, env: {}, deps: { runner: boom, isPidAlive: boom, cwd: boom } });
    assert.equal(r.code, 2);
    assert.match(r.stderr, /CLAUDE_CODE_SESSION_ID/);
  }
});

// Calls realDeps.runner with child_process.execFileSync replaced by a recorder.
function runRealRunner(query, callOpts, answer) {
  const cp = require('child_process');
  const real = cp.execFileSync;
  const seen = [];
  const key = require.resolve('../../../plugin/bin/wait-for.js');
  const saved = require.cache[key];
  let out;
  try {
    cp.execFileSync = (...a) => { seen.push(a); return answer; };
    delete require.cache[key];
    out = require(key).realDeps.runner(query, callOpts);
  } finally {
    cp.execFileSync = real;
    if (saved) require.cache[key] = saved; else delete require.cache[key];
  }
  assert.equal(seen.length, 1);
  return { out, file: seen[0][0], args: seen[0][1], opts: seen[0][2] };
}

test('realDeps.runner\'s gh call passes ghOptions, windowsHide and the gh timeout', () => {
  const { GH_TIMEOUT_MS } = require('../../../plugin/bin/lib/shared-primitives');
  const r = runRealRunner({ run: 5 }, { cwd: os.tmpdir(), env: {}, timeoutMs: 600000 }, '{"conclusion":null,"status":"queued","id":5}');
  assert.deepEqual(r.out, { conclusion: null, status: 'queued' });
  assert.equal(r.file, 'gh');
  assert.deepEqual(r.args, ['api', 'repos/{owner}/{repo}/actions/runs/5']);
  assert.equal(r.opts.windowsHide, true);
  assert.equal(r.opts.timeout, GH_TIMEOUT_MS);
  // A fixed clock: the gh timeout is what is left of the read's bound, so a moving clock would shave milliseconds off it.
  const short = runRealRunner({ run: 5 }, { cwd: os.tmpdir(), env: {}, timeoutMs: 1500, now: () => 0 }, '{"conclusion":"","status":"queued"}');
  assert.equal(short.opts.timeout, 1500, 'the gh timeout is capped by the poll timeout');
});

// #6727 (Important 2): a --run read asks the machine's agent in-process, and a slowed answer blocks for its delayMs
// before the read. The getter wait-for builds cuts that wait to what is left of the read's timeoutMs, and the gh call
// after it gets only the rest, so the call stays inside its bound. A fake clock that the recording sleep advances
// stands in for time: the bound is checked in logic, never on the wall clock.
test('AC9.2 (wait-for): a slowed agent answer\'s wait is clamped to the read\'s remaining time, and gh gets only the rest', () => {
  const slowed = wireFixture().readAnswerGoAheadSlowed; // delayMs 5000
  const read = (timeoutMs) => {
    _resetWaitTotal();
    let t = 1000;
    const slept = [];
    const ghTimeouts = [];
    const cp = require('child_process');
    const real = cp.execFileSync;
    const key = require.resolve('../../../plugin/bin/wait-for.js');
    const saved = require.cache[key];
    let result;
    try {
      cp.execFileSync = (_f, _a, o) => { ghTimeouts.push(o.timeout); return 'HTTP/2.0 200 OK\r\nEtag: W/"q"\r\n\r\n{"status":"queued","conclusion":null}'; };
      delete require.cache[key];
      const { realDeps, ciGetter } = require(key);
      const agent = { askSync: () => slowed, reportDetached: () => {} };
      const ghCache = ciGetter({ repo: 'o/r', env: {}, dir: scratchDir('ct-waitfor-slow-'), agent, stderr: () => {} });
      const sleepSync = (ms) => { slept.push(ms); t += ms; };
      try {
        result = realDeps.runner({ run: 7 }, { cwd: os.tmpdir(), env: {}, timeoutMs, ghCache, now: () => t, sleepSync });
      } catch (e) {
        result = e;
      }
    } finally {
      cp.execFileSync = real;
      if (saved) require.cache[key] = saved; else delete require.cache[key];
    }
    return { slept, ghTimeouts, result, elapsed: t - 1000 };
  };
  assert.equal(slowed.delayMs, 5000);
  const short = read(2000);
  assert.deepEqual(short.slept, [2000], 'the 5000 ms wait is cut to the 2000 ms the read has left');
  assert.deepEqual(short.ghTimeouts, [], 'no gh call starts with no time left');
  assert.ok(short.result instanceof Error && /no time left/.test(short.result.message), String(short.result));
  assert.ok(short.elapsed <= 2000, `the read ended within its bound: ${short.elapsed} ms`);
  const roomy = read(8000);
  assert.deepEqual(roomy.slept, [5000], 'a wait that fits is taken whole');
  assert.deepEqual(roomy.ghTimeouts, [3000], 'gh gets what is left of the 8000 ms bound');
  assert.deepEqual(roomy.result, { status: 'queued', conclusion: null });
});

test('a --run read bounds the sync agent ask by the read\'s remaining time', () => {
  const cp = require('child_process');
  const real = cp.execFileSync;
  const key = require.resolve('../../../plugin/bin/wait-for.js');
  const saved = require.cache[key];
  let t = 1000;
  const bounds = [];
  try {
    cp.execFileSync = () => 'HTTP/2.0 200 OK\r\nEtag: W/"q"\r\n\r\n{"status":"queued","conclusion":null}';
    delete require.cache[key];
    const { realDeps, ciGetter } = require(key);
    const agent = { askSync: (_ask, opts) => { bounds.push(opts && opts.timeoutMs); return 'NO_GATE'; }, reportDetached: () => {} };
    const ghCache = ciGetter({ repo: 'o/r', env: {}, dir: scratchDir('ct-waitfor-askbound-'), agent, stderr: () => {} });
    realDeps.runner({ run: 7 }, { cwd: os.tmpdir(), env: {}, timeoutMs: 8000, ghCache, now: () => t, sleepSync: () => {} });
  } finally {
    cp.execFileSync = real;
    if (saved) require.cache[key] = saved; else delete require.cache[key];
  }
  assert.deepEqual(bounds, [8000], 'the ask gets the 8000 ms the read has left');
});

// Calls realDeps.runner with a cache-enabled getter and a scripted gh: each answer is a string (a 2xx -i
// response) or an Error (a 304 arrives as a thrown error carrying stdout).
function pollRun(getter, answers, seen, query = { run: 7 }) {
  const cp = require('child_process');
  const real = cp.execFileSync;
  const key = require.resolve('../../../plugin/bin/wait-for.js');
  const saved = require.cache[key];
  try {
    cp.execFileSync = (file, args) => {
      seen.push(args);
      const next = answers.shift();
      if (next instanceof Error) throw next;
      return next;
    };
    delete require.cache[key];
    return require(key).realDeps.runner(query, { cwd: os.tmpdir(), env: {}, timeoutMs: 5000, ghCache: getter });
  } finally {
    cp.execFileSync = real;
    if (saved) require.cache[key] = saved; else delete require.cache[key];
  }
}

test('#6658: a --run poll sends If-None-Match, a 304 keeps the earlier status, a later 200 ends the wait', () => {
  const getter = conditionalGetter({ repo: 'o/r', env: {}, dir: scratchDir('ct-waitfor-ghc-'), agent: false });
  const ok = (etag, body) => `HTTP/2.0 200 OK\r\nEtag: ${etag}\r\n\r\n${JSON.stringify(body)}`;
  const seen = [];
  const answers = [
    ok('W/"a"', { status: 'in_progress', conclusion: null, id: 7 }),
    Object.assign(new Error('exit 1'), { stdout: 'HTTP/2.0 304 Not Modified\r\nEtag: "a"\r\n\r\n', stderr: 'gh: HTTP 304\n' }),
    ok('W/"b"', { status: 'completed', conclusion: 'success', id: 7 }),
  ];
  assert.deepEqual(pollRun(getter, answers, seen), { status: 'in_progress', conclusion: null });
  assert.deepEqual(seen[0], ['api', '-i', 'repos/{owner}/{repo}/actions/runs/7']);
  assert.deepEqual(pollRun(getter, answers, seen), { status: 'in_progress', conclusion: null });
  assert.deepEqual(seen[1], ['api', '-i', '-H', 'If-None-Match: W/"a"', 'repos/{owner}/{repo}/actions/runs/7']);
  assert.deepEqual(pollRun(getter, answers, seen), { status: 'completed', conclusion: 'success' });
  assert.deepEqual(seen[2].slice(2, 4), ['-H', 'If-None-Match: W/"a"']);
});

test('realDeps.runner spawns pr-checks.js as a child with the poll timeout, cwd and env', () => {
  const env = { PATH: '/x', GH_HOST: 'h.example' };
  const r = runRealRunner({ pr: 7 }, { cwd: os.tmpdir(), env, timeoutMs: 23456 }, '{"state":"pending"}');
  assert.deepEqual(r.out, { state: 'pending' });
  assert.equal(r.file, process.execPath);
  assert.deepEqual(r.args, [path.resolve(__dirname, '../../../plugin/bin/pr-checks.js'), '--pr', '7']);
  assert.equal(r.opts.timeout, 23456);
  assert.equal(r.opts.windowsHide, true);
  assert.equal(r.opts.env, env);
  assert.equal(r.opts.cwd, os.tmpdir());
});

test('realDeps.runner passes --fresh to pr-checks.js for a fresh query', () => {
  const r = runRealRunner({ pr: 7, fresh: true }, { cwd: os.tmpdir(), env: {}, timeoutMs: 23456 }, '{"state":"pending"}');
  assert.deepEqual(r.args, [path.resolve(__dirname, '../../../plugin/bin/pr-checks.js'), '--pr', '7', '--fresh']);
});

test('each ci poll gets timeoutMs = the time left until the call bound plus 20 s', async (t) => {
  const dir = tmp(t);
  const c = clock(T);
  const { runner, optsSeen } = scripted(new Array(10).fill({ state: 'pending' }));
  const r = await callWith(['ci', '--pr', '7', '--max-seconds', '100'], { c, dir, deps: { runner, cwd: () => dir } });
  assert.equal(r.code, 3, r.stderr);
  assert.deepEqual(optsSeen.map((o) => o.timeoutMs), [120000, 60000, 20000]);
});

test('a window deadline nearer than the call bound sets the ci poll timeout', async (t) => {
  const dir = tmp(t);
  const c = clock(T);
  const { runner, optsSeen } = scripted(new Array(10).fill({ state: 'pending' }));
  const r = await callWith(['ci', '--pr', '7', '--max-seconds', '100', '--window-seconds', '60'], { c, dir, deps: { runner, cwd: () => dir } });
  assert.equal(r.code, 3, r.stderr);
  assert.equal(r.out.bound, 'deadline');
  assert.deepEqual(optsSeen.map((o) => o.timeoutMs), [80000, 20000]);
});

test('USAGE states the real longest call for agents/pid and for ci', () => {
  assert.ok(USAGE.includes('150 s, and a ci call up to 170 s'));
  assert.ok(!/stays under the measured/.test(USAGE));
});

test('slow ci polls cannot hold a call past --max-seconds + 20 s', async (t) => {
  const dir = tmp(t);
  const c = clock(T);
  // One good read, then reads that each take as long as their timeout allows and are killed.
  let n = 0;
  const slow = (query, { timeoutMs }) => {
    n += 1;
    if (n === 1) return { state: 'pending' };
    c.advance(timeoutMs);
    throw new Error('killed at the timeout');
  };
  const r = await callWith(['ci', '--pr', '8', '--max-seconds', '100'], { c, dir, deps: { runner: slow, cwd: () => dir } });
  assert.equal(r.code, 3, r.stderr);
  assert.equal(r.out.bound, 'call');
  assert.ok(c.monotonicNow() - T <= (100 + 20) * 1000, `ended at ${(c.monotonicNow() - T) / 1000}s`);
  assert.ok(r.out.readFailures >= 1);
});

test('a ci call joining an unclosed window past its deadline gets one full-grace read, exits 3 deadline and closes it (#5602)', async (t) => {
  const dir = tmp(t);
  const c = clock(T);
  appendWait(SID, { kind: 'open', window: 'ci:pr:7:1', target: 'ci', key: 'pr:7', openedAt: T / 1000 - 3000, deadline: T / 1000 - 1800, n: 1 }, { tmpDir: dir });
  // A read that takes 3 s of fake time, like a real pr-checks.js --pr, and is killed below that.
  const slowRead = (query, { timeoutMs }) => {
    c.advance(3000);
    if (timeoutMs < 3000) throw new Error(`spawnSync ETIMEDOUT (timeout ${timeoutMs} ms)`);
    return { state: 'pending' };
  };
  const argv = ['ci', '--pr', '7', '--max-seconds', '10'];
  const r1 = await callWith(argv, { c, dir, deps: { runner: slowRead, cwd: () => dir } });
  assert.equal(r1.code, 3, r1.stderr);
  assert.equal(r1.out.bound, 'deadline');
  assert.equal(r1.out.window, 1);
  assert.ok(require('../../../plugin/bin/lib/wait-for/marker').readWaits(SID, { tmpDir: dir }).some((w) => w.kind === 'close' && w.window === 'ci:pr:7:1' && w.reason === 'deadline'), 'the window is closed');
  const r2 = await callWith(argv, { c, dir, deps: { runner: slowRead, cwd: () => dir } });
  assert.equal(r2.out.window, 2);
});

test('a --run read without a conclusion prints conclusion null', async (t) => {
  const dir = tmp(t);
  const { runner } = scripted([{ status: 'completed' }]);
  const r = await callWith(['ci', '--run', '9'], { c: clock(T), dir, deps: { runner, cwd: () => dir } });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.out.conclusion, null);
});

// A fractional monotonic clock (performance.now() returns fractional ms) must not reach a
// child-process timeout as a fraction: execFileSync rejects any non-integer timeout.
function fractionalClock() {
  const c = clock(T);
  // Each read drifts a little, as real elapsed time does between two performance.now() calls.
  let drift = 1234.5678;
  return { ...c, monotonicNow: () => { drift += 0.3217; return c.monotonicNow() + drift; } };
}

test('fractional monotonic time: every ci poll timeoutMs is an integer', async (t) => {
  const dir = tmp(t);
  const c = fractionalClock();
  const { runner, optsSeen } = scripted(new Array(10).fill({ state: 'pending' }));
  const r = await callWith(['ci', '--pr', '7', '--max-seconds', '100'], { c, dir, deps: { runner, cwd: () => dir } });
  assert.equal(r.code, 3, r.stderr);
  assert.ok(optsSeen.length > 1);
  for (const o of optsSeen) assert.ok(Number.isInteger(o.timeoutMs), `timeoutMs ${o.timeoutMs}`);
  assert.ok(optsSeen.every((o) => o.timeoutMs >= 20000), 'the 20 s floor holds after rounding');
});

test('fractional monotonic time through the real runner: execFileSync only ever sees integer timeouts', async (t) => {
  const dir = tmp(t);
  const cp = require('child_process');
  const real = cp.execFileSync;
  const key = require.resolve('../../../plugin/bin/wait-for.js');
  const saved = require.cache[key];
  const timeouts = [];
  let runner;
  try {
    cp.execFileSync = (_f, _a, o) => {
      timeouts.push(o.timeout);
      if (!Number.isInteger(o.timeout)) throw new RangeError(`The value of "timeout" is out of range. It must be an integer. Received ${o.timeout}`);
      return '{"state":"pending"}';
    };
    delete require.cache[key];
    runner = require(key).realDeps.runner;
  } finally {
    cp.execFileSync = real;
    if (saved) require.cache[key] = saved; else delete require.cache[key];
  }
  // `runner` destructured the patched execFileSync when wait-for.js loaded, so it keeps it.
  const c = fractionalClock();
  const r = await callWith(['ci', '--pr', '7', '--max-seconds', '100'], { c, dir, deps: { runner, cwd: () => dir } });
  assert.equal(r.code, 3, r.stderr);
  assert.ok(timeouts.length > 1);
  assert.ok(timeouts.every(Number.isInteger), timeouts.join(','));
});

// #6727 then #6729: a refused read (the machine's read gate said no) ends the wait budget-low at once — exit 3,
// bound budget, the refusal's resetAt — whether it is the first read or a later one.
test('ci --run: a refused read ends budget-low with the refusal resetAt, on the first read and on a later one', async (t) => {
  const refused = wireFixture().readAnswerRefused;
  const refusal = () => Object.assign(new Error(refused.text), { code: REFUSED_CODE, api: refused.api, percent: refused.percent, resetAt: refused.resetAt });
  const { realDeps } = require('../../../plugin/bin/wait-for.js');
  const reads = [
    () => JSON.stringify({ status: 'in_progress', conclusion: null }),
    () => { throw refusal(); },
  ];
  const runner = (query, o) => realDeps.runner(query, { ...o, ghCache: { get: () => reads.shift()() } });
  const dir = tmp(t);
  const c = clock(T);
  const later = await callWith(['ci', '--run', '7'], { c, dir, deps: { runner, cwd: () => dir } });
  assert.equal(later.code, 3, later.stderr);
  assert.equal(later.out.bound, 'budget');
  assert.equal(later.out.ending, 'budget-low');
  assert.equal(later.out.state, 'read-refused');
  assert.equal(later.out.resetAt, refused.resetAt);
  assert.equal(later.out.readFailures, 0, 'a refusal is not a failed read');
  assert.ok(later.out.line.includes(refused.text), later.out.line);
  assert.deepEqual(c.sleeps, [30000]);
  assert.equal(reads.length, 0);
  const refuseFirst = (query, o) => realDeps.runner(query, { ...o, ghCache: { get: () => { throw refusal(); } } });
  const dir2 = tmp(t);
  const first = await callWith(['ci', '--run', '7'], { c: clock(T), dir: dir2, deps: { runner: refuseFirst, cwd: () => dir2 } });
  assert.equal(first.code, 3, first.stderr);
  assert.equal(first.out.bound, 'budget');
  assert.equal(first.out.ending, 'budget-low');
  assert.equal(first.out.resetAt, refused.resetAt);
  assert.equal(first.stderr, '');
});

// ---- #6729: the endings, intervals and fresh first read ----

const H = 'abcdef0123456789abcdef0123456789abcdef01';
const HUB = (c) => ({ from: 'hub', commit: H, checkedAt: new Date(c.now() - 2000).toISOString() });
const GH = { from: 'github', commit: null, checkedAt: null };
// An envelope as pr-checks.js --pr prints it; the hub source is stamped 2 s before the clock's now.
const envOf = (c) => (over = {}) => ({ state: 'pending', failing: [], pending: ['test'], headRefOid: H, headRunCount: 1, checkCounts: { total: 1, finished: 0, running: 1 }, source: HUB(c), ...over });
const { MERGE_TAIL } = require('../../../plugin/bin/lib/wait-for/ci-endings');
const { readWaits } = require('../../../plugin/bin/lib/wait-for/marker');

test('AC1.1: hub envelopes sleep 10 000 ms between reads', async (t) => {
  const dir = tmp(t);
  const c = clock(T);
  const env = envOf(c);
  const { runner } = scripted([env(), env(), env(), env({ state: 'green', pending: [], checkCounts: { total: 1, finished: 1, running: 0 } })]);
  const r = await callWith(['ci', '--pr', '7'], { c, dir, deps: { runner, cwd: () => dir } });
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(c.sleeps, [10000, 10000, 10000]);
});

test('AC1.2: github envelopes sleep 60 000 ms between reads', async (t) => {
  const dir = tmp(t);
  const c = clock(T);
  const env = envOf(c);
  const { runner } = scripted([env({ source: GH }), env({ source: GH }), env({ state: 'green', pending: [], source: GH })]);
  const r = await callWith(['ci', '--pr', '7', '--max-seconds', '150'], { c, dir, deps: { runner, cwd: () => dir } });
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(c.sleeps, [60000, 60000]);
});

test('AC1.3: ci --run sleeps 30 000 ms whatever its answers carry', async (t) => {
  const dir = tmp(t);
  const c = clock(T);
  const hub = HUB(c);
  const { runner } = scripted([
    { status: 'queued', conclusion: null, source: hub },
    { status: 'in_progress', conclusion: null, source: hub },
    { status: 'completed', conclusion: 'success', source: hub },
  ]);
  const r = await callWith(['ci', '--run', '99'], { c, dir, deps: { runner, cwd: () => dir } });
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(c.sleeps, [30000, 30000]);
});

test('AC3.1 AC3.2: the first read of a new window is fresh; later reads and a joining call are not', async (t) => {
  const dir = tmp(t);
  const c = clock(T);
  const env = envOf(c);
  const one = scripted(new Array(10).fill(env({ source: GH })));
  const r1 = await callWith(['ci', '--pr', '7', '--max-seconds', '100'], { c, dir, deps: { runner: one.runner, cwd: () => dir } });
  assert.equal(r1.code, 3, r1.stderr);
  assert.ok(one.queries.length > 1);
  assert.deepEqual(one.queries[0], { pr: 7, fresh: true });
  for (const q of one.queries.slice(1)) assert.deepEqual(q, { pr: 7 });
  const two = scripted(new Array(10).fill(env({ source: GH })));
  const r2 = await callWith(['ci', '--pr', '7', '--max-seconds', '100'], { c, dir, deps: { runner: two.runner, cwd: () => dir } });
  assert.equal(r2.code, 3, r2.stderr);
  assert.equal(r2.out.window, 1, 'call 2 joined the open window');
  assert.deepEqual(two.queries[0], { pr: 7 });
});

for (const state of ['red', 'inherited-red']) {
  test(`AC4.${state === 'red' ? '1' : '2'}: ${state} with two failing checks while a third runs ends failed at once, naming both and one still running`, async (t) => {
    const dir = tmp(t);
    const c = clock(T);
    const env = envOf(c);
    const { runner } = scripted([env({ state, failing: [{ name: 'lint' }, { name: 'unit' }], pending: [], checkCounts: { total: 3, finished: 2, running: 1 } })]);
    const r = await callWith(['ci', '--pr', '7'], { c, dir, deps: { runner, cwd: () => dir } });
    assert.equal(r.code, 0, r.stderr);
    assert.equal(r.out.ending, 'failed');
    assert.equal(r.out.state, state);
    assert.equal(c.sleeps.length, 0);
    for (const part of ['lint', 'unit', '1 still running']) assert.ok(r.out.line.includes(part), r.out.line);
  });
}

test('AC5.1: green ends finished with sha7, the source phrase and the merge tail', async (t) => {
  for (const [source, phrase] of [['hub', 'from the hub, checked'], ['github', 'read from GitHub']]) {
    const dir = tmp(t);
    const c = clock(T);
    const env = envOf(c);
    const { runner } = scripted([env({ state: 'green', pending: [], checkCounts: { total: 2, finished: 2, running: 0 }, ...(source === 'github' ? { source: GH } : {}) })]);
    const r = await callWith(['ci', '--pr', '7'], { c, dir, deps: { runner, cwd: () => dir } });
    assert.equal(r.code, 0, r.stderr);
    assert.equal(r.out.ending, 'finished');
    assert.ok(r.out.line.includes(H.slice(0, 7)), r.out.line);
    assert.ok(r.out.line.includes(phrase), r.out.line);
    assert.ok(r.out.line.endsWith(MERGE_TAIL), r.out.line);
    assert.deepEqual(r.out.source, source === 'hub' ? HUB(c) : GH);
  }
});

// Three calls on one window: --max-seconds 150 at 60 s a read puts the third call's second read at 360 s.
async function noChecksSchedule(t, answer) {
  const dir = tmp(t);
  const c = clock(T);
  const argv = ['ci', '--pr', '7', '--window-seconds', '3600', '--max-seconds', '150'];
  const results = [];
  for (let i = 0; i < 3; i++) {
    const { runner } = scripted(new Array(10).fill(answer));
    results.push(await callWith(argv, { c, dir, deps: { runner, cwd: () => dir } }));
  }
  return { c, results };
}

test('AC7.1: no-ci, and pending with no entry and headRunCount 0, end no-checks only once 360 s passed since the first read', async (t) => {
  for (const answer of [{ state: 'no-ci', source: GH }, { state: 'pending', pending: [], headRunCount: 0, source: GH }]) {
    const { c, results: [r1, r2, r3] } = await noChecksSchedule(t, answer);
    for (const r of [r1, r2]) {
      assert.equal(r.code, 3, r.stderr);
      assert.equal(r.out.bound, 'call');
    }
    assert.equal(r3.code, 0, r3.stderr);
    assert.equal(r3.out.ending, 'no-checks');
    assert.ok(c.now() - T >= 360000, `ended at ${(c.now() - T) / 1000}s`);
  }
});

test('AC7.2: pending with one check entry never ends no-checks', async (t) => {
  const { results } = await noChecksSchedule(t, { state: 'pending', pending: ['test'], headRunCount: 0, source: GH });
  for (const r of results) {
    assert.equal(r.code, 3, r.stderr);
    assert.equal(r.out.bound, 'call');
    assert.equal(r.out.ending, undefined);
  }
});

// A push inside an open window: the no-checks clock restarts on the first read of the new head, so a call that
// joins the window more than 360 s after its first read does not end no-checks on the new commit at once.
test('a new head inside a window restarts the no-checks clock and makes the next read fresh', async (t) => {
  const dir = tmp(t);
  const c = clock(T);
  const env = envOf(c);
  const B = 'b'.repeat(40);
  const noChecks = { state: 'pending', failing: [], pending: [], headRunCount: 0, checkCounts: { total: 0, finished: 0, running: 0 }, headRefOid: B, source: GH };
  const r1 = await callWith(['ci', '--pr', '7', '--max-seconds', '100'], { c, dir, deps: { runner: scripted(new Array(10).fill(env({ source: GH }))).runner, cwd: () => dir } });
  assert.equal(r1.code, 3, r1.stderr);
  assert.equal(r1.out.bound, 'call');
  c.advance(320 * 1000);
  const seenB = c.now();
  const two = scripted(new Array(10).fill(env(noChecks)));
  const r2 = await callWith(['ci', '--pr', '7', '--max-seconds', '100'], { c, dir, deps: { runner: two.runner, cwd: () => dir } });
  assert.equal(r2.code, 3, r2.stderr);
  assert.equal(r2.out.window, 1, 'call 2 joined the open window');
  assert.equal(r2.out.bound, 'call');
  assert.equal(r2.out.ending, undefined, 'the first read of a new head does not end no-checks');
  assert.deepEqual(two.queries, [{ pr: 7 }, { pr: 7, fresh: true }, { pr: 7 }]);
  const firsts = readWaits(SID, { tmpDir: dir }).filter((w) => w.kind === 'first-read');
  assert.deepEqual(firsts.map((w) => [w.at, w.head]), [[T / 1000, H], [seenB / 1000, B]]);

  const three = scripted(new Array(20).fill(env(noChecks)));
  const r3 = await callWith(['ci', '--pr', '7', '--until-deadline'], { c, dir, deps: { runner: three.runner, cwd: () => dir } });
  assert.equal(r3.code, 0, r3.stderr);
  assert.equal(r3.out.ending, 'no-checks');
  const since = c.now() - seenB;
  assert.ok(since >= 360000 && since < 420000, `ended ${since / 1000}s after head B was first read`);
  for (const q of three.queries) assert.deepEqual(q, { pr: 7 }, 'an unchanged head reads without fresh');
});

test('AC8.1: a read-refused envelope ends budget-low: exit 3, bound budget, resetAt and the line', async (t) => {
  const refused = wireFixture().readAnswerRefused;
  const dir = tmp(t);
  const c = clock(T);
  const env = envOf(c);
  const { runner } = scripted([env(), { state: 'read-refused', reason: refused.text, resetAt: refused.resetAt, source: GH }]);
  const r = await callWith(['ci', '--pr', '7'], { c, dir, deps: { runner, cwd: () => dir } });
  assert.equal(r.code, 3, r.stderr);
  assert.equal(r.out.bound, 'budget');
  assert.equal(r.out.ending, 'budget-low');
  assert.equal(r.out.resetAt, refused.resetAt);
  assert.equal(r.out.readFailures, 0);
  assert.deepEqual(r.out.source, GH);
  assert.ok(r.out.line.includes(refused.resetAt), r.out.line);
  assert.ok(r.out.line.includes(refused.text), r.out.line);
  assert.ok(r.out.line.endsWith('then run the wait again'), r.out.line);
  assert.equal(c.sleeps.length, 1);
});

test('AC8.2: a refusal on the first read is budget-low too, and writes no close and no first-read record', async (t) => {
  const refused = wireFixture().readAnswerRefused;
  const dir = tmp(t);
  const c = clock(T);
  const { runner, queries } = scripted([{ state: 'read-refused', reason: refused.text, resetAt: refused.resetAt, source: GH }]);
  const r = await callWith(['ci', '--pr', '7'], { c, dir, deps: { runner, cwd: () => dir } });
  assert.equal(r.code, 3, r.stderr);
  assert.equal(r.out.bound, 'budget');
  assert.equal(r.out.ending, 'budget-low');
  assert.equal(r.out.resetAt, refused.resetAt);
  assert.equal(queries.length, 1);
  assert.deepEqual(readWaits(SID, { tmpDir: dir }).map((w) => w.kind), ['open']);
});

test('AC9.1: a stale envelope is a failed read with the reason unknown pr-checks state stale', async (t) => {
  const dir = tmp(t);
  const c = clock(T);
  const { runner } = scripted([envOf(c)({ state: 'stale' })]);
  const r = await callWith(['ci', '--pr', '7'], { c, dir, deps: { runner, cwd: () => dir } });
  assert.equal(r.code, 2);
  assert.equal(r.stdout, '');
  assert.ok(r.stderr.includes('unknown pr-checks state stale'), r.stderr);
});

test('a failed read after a good one makes the next --pr interval 60 000 ms, even on a hub window', async (t) => {
  const dir = tmp(t);
  const c = clock(T);
  const env = envOf(c);
  const { runner } = scripted([env(), new Error('flaky'), env(), env({ state: 'green', pending: [] })]);
  const r = await callWith(['ci', '--pr', '7'], { c, dir, deps: { runner, cwd: () => dir } });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.out.readFailures, 1);
  assert.deepEqual(c.sleeps, [10000, 60000, 10000]);
});

test('a good --pr read writes one first-read record per window, at the first good read', async (t) => {
  const dir = tmp(t);
  const c = clock(T);
  const env = envOf(c);
  const argv = ['ci', '--pr', '7', '--max-seconds', '30'];
  await callWith(argv, { c, dir, deps: { runner: scripted(new Array(10).fill(env())).runner, cwd: () => dir } });
  await callWith(argv, { c, dir, deps: { runner: scripted(new Array(10).fill(env())).runner, cwd: () => dir } });
  const firsts = readWaits(SID, { tmpDir: dir }).filter((w) => w.kind === 'first-read');
  assert.equal(firsts.length, 1);
  assert.equal(firsts[0].at, T / 1000);
  assert.equal(firsts[0].window, readWaits(SID, { tmpDir: dir }).find((w) => w.kind === 'open').window);
});

test('pre-existing output keys keep their values', async (t) => {
  const dir = tmp(t);
  const c = clock(T);
  const pr = await callWith(['ci', '--pr', '7', '--window-seconds', '1200'], { c, dir, deps: { runner: scripted([{ state: 'green' }]).runner, cwd: () => dir } });
  assert.equal(pr.code, 0, pr.stderr);
  const { ending, line, source, ...rest } = pr.out;
  assert.equal(ending, 'finished');
  assert.equal(typeof line, 'string');
  assert.equal(source, null);
  assert.deepStrictEqual(rest, { target: 'ci', state: 'green', changed: true, elapsedSeconds: 0, deadlineEpoch: T / 1000 + 1200, window: 1, readFailures: 0 });
  const runDir = tmp(t);
  const rc = clock(T);
  const run = await callWith(['ci', '--run', '99', '--window-seconds', '1200'], { c: rc, dir: runDir, deps: { runner: scripted([{ status: 'in_progress', conclusion: null }, { status: 'completed', conclusion: 'success' }]).runner, cwd: () => runDir } });
  assert.equal(run.code, 0, run.stderr);
  assert.deepStrictEqual(run.out, { target: 'ci', state: 'completed', changed: true, elapsedSeconds: 30, deadlineEpoch: T / 1000 + 1200, window: 1, readFailures: 0, conclusion: 'success' });
  const agentDir = tmp(t);
  appendStop(SID, final('a'), { tmpDir: agentDir });
  const ag = await call(['agents', '--ids', 'a'], { c: clock(T), dir: agentDir });
  assert.equal(ag.code, 0, ag.stderr);
  assert.deepStrictEqual(ag.out, { target: 'agents', state: 'reported', changed: true, elapsedSeconds: 0, deadlineEpoch: T / 1000 + 1200, window: 1, reported: ['a'], pending: [], stops: 1 });
});

// ---- #6729: the 30-minute CI window, the deadline line and stuck ----

const seedWindow = (dir, n, head) => {
  appendWait(SID, { kind: 'open', window: `ci:pr:7:${n}`, target: 'ci', key: 'pr:7', openedAt: T / 1000 - 10000 + n, deadline: T / 1000 - 9000 + n, n }, { tmpDir: dir });
  appendWait(SID, { kind: 'close', window: `ci:pr:7:${n}`, reason: 'deadline', at: T / 1000 - 9000 + n, ...(head ? { head } : {}) }, { tmpDir: dir });
};

test('AC11.1 AC11.2: ci --pr defaults to an 1800 s window, agents to 1200 s', async (t) => {
  const dir = tmp(t);
  const c = clock(T);
  const { runner } = scripted([{ state: 'green' }]);
  const r = await callWith(['ci', '--pr', '7'], { c, dir, deps: { runner, cwd: () => dir } });
  assert.equal(r.out.deadlineEpoch, T / 1000 + 1800);
  const dir2 = tmp(t);
  const run = await callWith(['ci', '--run', '9'], { c: clock(T), dir: dir2, deps: { runner: scripted([{ status: 'completed', conclusion: 'success' }]).runner, cwd: () => dir2 } });
  assert.equal(run.out.deadlineEpoch, T / 1000 + 1800);
  const dir3 = tmp(t);
  appendStop(SID, final('a'), { tmpDir: dir3 });
  const ag = await call(['agents', '--ids', 'a'], { c: clock(T), dir: dir3 });
  assert.equal(ag.out.deadlineEpoch, T / 1000 + 1200);
  const dir4 = tmp(t);
  const explicit = await callWith(['ci', '--pr', '7', '--window-seconds', '60'], { c: clock(T), dir: dir4, deps: { runner: scripted([{ state: 'green' }]).runner, cwd: () => dir4 } });
  assert.equal(explicit.out.deadlineEpoch, T / 1000 + 60);
});

test('AC6.1 AC6.2: deadline on the first and second window of one head, stuck on the third, deadline again after the head changes', async (t) => {
  const dir = tmp(t);
  const c = clock(T);
  const env = envOf(c);
  const argv = ['ci', '--pr', '7', '--window-seconds', '60', '--max-seconds', '150'];
  const run = (over) => callWith(argv, { c, dir, deps: { runner: scripted(new Array(30).fill(env({ source: GH, ...over }))).runner, cwd: () => dir } });
  const r1 = await run();
  const r2 = await run();
  const r3 = await run();
  const r4 = await run({ headRefOid: 'f'.repeat(40) });
  for (const r of [r1, r2, r3, r4]) { assert.equal(r.code, 3, r.stderr); assert.equal(r.out.bound, 'deadline'); }
  assert.deepEqual([r1, r2, r3, r4].map((r) => r.out.window), [1, 2, 3, 4]);
  assert.deepEqual([r1, r2, r3, r4].map((r) => r.out.ending), ['deadline', 'deadline', 'stuck', 'deadline']);
  assert.ok(r1.out.line.includes('checks finished when the window closed'), r1.out.line);
  assert.ok(r3.out.line.includes('report it and do not wait again'), r3.out.line);
  const closes = readWaits(SID, { tmpDir: dir }).filter((w) => w.kind === 'close');
  assert.deepEqual(closes.map((w) => w.head), [H, H, H, 'f'.repeat(40)]);
});

test('AC6.3: a close record with no head is not counted', async (t) => {
  const seeded = async (head) => {
    const dir = tmp(t);
    seedWindow(dir, 1, head);
    seedWindow(dir, 2, head);
    const c = clock(T);
    const env = envOf(c);
    return callWith(['ci', '--pr', '7', '--window-seconds', '60', '--max-seconds', '150'], { c, dir, deps: { runner: scripted(new Array(30).fill(env({ source: GH }))).runner, cwd: () => dir } });
  };
  const without = await seeded(null);
  assert.equal(without.out.bound, 'deadline');
  assert.equal(without.out.ending, 'deadline');
  const withHead = await seeded(H);
  assert.equal(withHead.out.ending, 'stuck');
});

test('AC8.3: after budget-low the window stays open and a later deadline on that commit counts as the first', async (t) => {
  const refused = wireFixture().readAnswerRefused;
  const dir = tmp(t);
  // One earlier deadline window on this head: the deadline below is then the second, so `deadline`; had the
  // budget-low call counted as a deadline window too, it would be the third, so `stuck`.
  seedWindow(dir, 1, H);
  const c = clock(T);
  const env = envOf(c);
  const argv = ['ci', '--pr', '7', '--window-seconds', '60', '--max-seconds', '150'];
  const a = await callWith(argv, { c, dir, deps: { runner: scripted([env({ source: GH }), { state: 'read-refused', reason: refused.text, resetAt: refused.resetAt, source: GH }]).runner, cwd: () => dir } });
  assert.equal(a.out.bound, 'budget');
  assert.equal(readWaits(SID, { tmpDir: dir }).filter((w) => w.kind === 'close' && w.window !== 'ci:pr:7:1').length, 0, 'budget-low does not close the window');
  const b = await callWith(argv, { c, dir, deps: { runner: scripted(new Array(30).fill(env({ source: GH }))).runner, cwd: () => dir } });
  assert.equal(b.out.window, 2);
  assert.equal(b.out.deadlineEpoch, a.out.deadlineEpoch);
  assert.equal(b.out.bound, 'deadline');
  assert.equal(b.out.ending, 'deadline');
  const closes = readWaits(SID, { tmpDir: dir }).filter((w) => w.kind === 'close' && w.window !== 'ci:pr:7:1');
  assert.equal(closes.length, 1);
  assert.equal(closes[0].head, H);
});

// Final review Critical 1: an ending closes the window `done`, so a later call on the PR opens its own window — a
// fresh first read, its own deadline and its own no-checks clock — instead of joining the finished one.
test('a failed, finished or no-checks ending closes its window done; the next call opens a new window and reads fresh', async (t) => {
  const B = 'b'.repeat(40);
  const noChecks = { state: 'pending', failing: [], pending: [], headRunCount: 0, checkCounts: { total: 0, finished: 0, running: 0 } };
  for (const [ending, first] of [
    ['failed', { state: 'red', failing: [{ name: 'lint', url: 'u' }], pending: [], checkCounts: { total: 1, finished: 1, running: 0 } }],
    ['finished', { state: 'green', pending: [], checkCounts: { total: 1, finished: 1, running: 0 } }],
    ['no-checks', noChecks],
  ]) {
    const dir = tmp(t);
    const c = clock(T);
    const env = envOf(c);
    const r1 = await callWith(['ci', '--pr', '7', '--until-deadline'], { c, dir, deps: { runner: scripted(new Array(20).fill(env({ source: GH, ...first }))).runner, cwd: () => dir } });
    assert.equal(r1.code, 0, r1.stderr);
    assert.equal(r1.out.ending, ending);
    const open1 = readWaits(SID, { tmpDir: dir }).find((w) => w.kind === 'open');
    assert.ok(readWaits(SID, { tmpDir: dir }).some((w) => w.kind === 'close' && w.window === open1.window && w.reason === 'done'), `${ending}: the window is closed done`);
    c.advance(7 * 60 * 1000);
    const start2 = c.now();
    const two = scripted(new Array(10).fill(env({ source: GH, headRefOid: B, ...noChecks })));
    const r2 = await callWith(['ci', '--pr', '7', '--max-seconds', '30'], { c, dir, deps: { runner: two.runner, cwd: () => dir } });
    assert.equal(r2.code, 3, `${ending}: ${r2.stderr}`);
    assert.equal(r2.out.bound, 'call', ending);
    assert.equal(r2.out.ending, undefined, `${ending}: a new commit with no checks yet does not end no-checks at once`);
    assert.equal(r2.out.deadlineEpoch, Math.floor(start2 / 1000) + 1800, `${ending}: a new window`);
    assert.equal(r2.out.window, 1, `${ending}: a done close does not count toward window`);
    assert.deepEqual(two.queries[0], { pr: 7, fresh: true }, ending);
  }
});

test('a call joins only a window of its own target: a pid window under the same key is not joined', async (t) => {
  const dir = tmp(t);
  const c = clock(T);
  // A hand-made open window whose key matches ci --pr 7's but whose target is pid.
  appendWait(SID, { kind: 'open', window: 'pid:pr:7:1', target: 'pid', key: 'pr:7', openedAt: T / 1000 - 100, deadline: T / 1000 + 50, n: 1 }, { tmpDir: dir });
  const { runner, queries } = scripted(new Array(10).fill({ state: 'pending', pending: ['test'], headRunCount: 1 }));
  const r = await callWith(['ci', '--pr', '7', '--max-seconds', '30'], { c, dir, deps: { runner, cwd: () => dir } });
  assert.equal(r.code, 3, r.stderr);
  assert.equal(r.out.deadlineEpoch, T / 1000 + 1800, 'a new ci window, not the pid one');
  assert.deepEqual(queries[0], { pr: 7, fresh: true });
});

// ---- #6729: --until-deadline ----

const FORM = [
  '                       Measured safe as a background Bash call in a top-level session and in a',
  '                       subagent of an interactive session: it runs past 180 s and wakes the caller',
  '                       once when it exits (docs/reference/blocking-wait-probe.md). A dispatched agent',
  '                       follows the Subagent Contract\'s foreground rule instead',
  '                       (plugin/skills/_shared/subagent-dispatch-core.md) and omits the flag. A caller',
  '                       that cannot start a background call omits the flag and re-issues on bound "call".',
].join('\n');

function pendingThenGreen(c) {
  const env = envOf(c);
  return scripted([...new Array(5).fill(env({ source: GH })), env({ state: 'green', pending: [], source: GH })]);
}

test('AC10.1 AC10.2: --until-deadline reads past the call bound and ends only on an ending; without it the call ends at bound call', async (t) => {
  const dir = tmp(t);
  const c = clock(T);
  const withFlag = await callWith(['ci', '--pr', '5', '--until-deadline'], { c, dir, deps: { runner: pendingThenGreen(c).runner, cwd: () => dir } });
  assert.equal(withFlag.code, 0, withFlag.stderr);
  assert.equal(withFlag.out.ending, 'finished');
  assert.equal(withFlag.out.bound, undefined);
  assert.ok(c.now() - T > 100000, 'the call outlasted the default 100 s bound');

  const dir2 = tmp(t);
  const c2 = clock(T);
  const without = await callWith(['ci', '--pr', '5'], { c: c2, dir: dir2, deps: { runner: pendingThenGreen(c2).runner, cwd: () => dir2 } });
  assert.equal(without.code, 3, without.stderr);
  assert.equal(without.out.bound, 'call');
});

test('AC10.1: --until-deadline still ends at the window deadline with bound deadline', async (t) => {
  const dir = tmp(t);
  const c = clock(T);
  const env = envOf(c);
  const { runner } = scripted(new Array(40).fill(env({ source: GH })));
  const r = await callWith(['ci', '--pr', '5', '--until-deadline', '--window-seconds', '300'], { c, dir, deps: { runner, cwd: () => dir } });
  assert.equal(r.code, 3, r.stderr);
  assert.equal(r.out.bound, 'deadline');
  assert.ok(c.now() - T >= 300000);
});

test('AC10.3: --until-deadline with agents or pid, or with --max-seconds, is exit 2 with the usage', async (t) => {
  const dir = tmp(t);
  for (const argv of [
    ['agents', '--ids', 'a', '--until-deadline'],
    ['pid', '--pid', '42', '--until-deadline'],
    ['ci', '--pr', '5', '--until-deadline', '--max-seconds', '50'],
    ['ci', '--pr', '5', '--max-seconds', '50', '--until-deadline'],
    ['ci', '--pr', '5', '--until-deadline', '--until-deadline'],
  ]) {
    const r = await call(argv, { c: clock(T), dir });
    assert.equal(r.code, 2, JSON.stringify(argv));
    assert.equal(r.stdout, '', JSON.stringify(argv));
    assert.ok(r.stderr.includes(USAGE), JSON.stringify(argv));
  }
});

test('AC16.1: the probe doc holds Task 0 for both initiators and USAGE names the form it allows', () => {
  const doc = readText(path.resolve(__dirname, '../../../docs/reference/blocking-wait-probe.md'));
  for (const part of ['## Background-call probe (#6729)', 'Top-level session', 'Task-dispatched subagent']) {
    assert.ok(doc.includes(part), part);
  }
  assert.ok(USAGE.includes(FORM), 'USAGE carries the recorded form sentence');
  assert.ok(USAGE.includes('--until-deadline'));
});
