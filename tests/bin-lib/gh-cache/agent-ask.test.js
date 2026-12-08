'use strict';
// plugin/bin/lib/gh-cache/agent-ask.js and agent-ask-child.js (#6727): the read gate's client and
// its sync child. Wire shapes come from tests/fixtures/github-read-wire.json, a copy of the
// fixture at thn-inc/dispatch ee84fdf5458fdbba2acd34d37d32d9993e237b60.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const net = require('net');
const path = require('path');
const { spawnSync, spawn } = require('child_process');
const A = require('../../../plugin/bin/lib/gh-cache/agent-ask');
const { socketPath, defaultTransport } = require('../../../plugin/bin/lib/gh-cache/agent-transport');
const { startAgent, tempDir, socketDirReason, WIN32_SOCKET_REACH } = require('../../helpers/agent-socket');
const { wireFixture } = require('../../helpers/gh-cache');

const wire = wireFixture();
const CHILD = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib', 'gh-cache', 'agent-ask-child.js');
const SKIP_ROUND_TRIP = process.platform === 'win32' && !WIN32_SOCKET_REACH;

const never = new Promise(() => {});
// A timer that fires immediately only for the given ms value; every other wait never fires.
const fireAt = (target) => (ms) => (ms === target ? Promise.resolve() : never);

function fakeTransport({ acknowledged, answer, report } = {}) {
  const state = { closed: 0 };
  return {
    state,
    ask: () => ({ acknowledged, answer, close() { state.closed += 1; } }),
    report: report || (() => Promise.resolve()),
  };
}

test('isAnswer accepts every fixture answer shape and rejects the rest', () => {
  for (const k of ['readAnswerHub', 'readAnswerGoAhead', 'readAnswerGoAheadSlowed', 'readAnswerRefused', 'readAnswerWatchRefused']) {
    assert.equal(A.isAnswer(wire[k]), true, k);
  }
  for (const bad of [null, 'hub', [], {}, { answer: 'maybe' }, { answer: 'hub', status: '200', body: '' }, { answer: 'hub', status: 200 },
    { answer: 'go_ahead', delayMs: -1 }, { answer: 'go_ahead', delayMs: Infinity }, { answer: 'go_ahead' }, { answer: 'refused' }]) {
    assert.equal(A.isAnswer(bad), false, JSON.stringify(bad));
  }
});

test('an acknowledged answer in time resolves to the answer and closes the connection', async () => {
  const t = fakeTransport({ acknowledged: Promise.resolve(), answer: Promise.resolve(wire.readAnswerHub) });
  assert.deepEqual(await A.askAgent(wire.readAsk, { transport: t, timer: () => never }), wire.readAnswerHub);
  assert.equal(t.state.closed, 1);
});

test('AC5.1: a transport that never acknowledges resolves NO_ANSWER once ackMs passes, and closes', async () => {
  const t = fakeTransport({ acknowledged: never, answer: never });
  assert.equal(await A.askAgent(wire.readAsk, { transport: t, ackMs: 200, timer: fireAt(200) }), A.NO_ANSWER);
  assert.equal(t.state.closed, 1);
});

test('AC5.3: acknowledged but no answer resolves NO_ANSWER once answerMs passes, and closes', async () => {
  const t = fakeTransport({ acknowledged: Promise.resolve(), answer: never });
  assert.equal(await A.askAgent(wire.readAsk, { transport: t, answerMs: 5000, timer: fireAt(5000) }), A.NO_ANSWER);
  assert.equal(t.state.closed, 1);
});

test('AC5.4: a failed connect (acknowledged rejects NO_GATE) resolves NO_GATE; transport null too', async () => {
  const err = Object.assign(new Error('no agent'), { code: 'NO_GATE' });
  const acknowledged = Promise.reject(err);
  const answer = Promise.reject(err);
  answer.catch(() => {}); // the real transport marks both handled, too
  const t = fakeTransport({ acknowledged, answer });
  assert.equal(await A.askAgent(wire.readAsk, { transport: t, timer: () => never }), A.NO_GATE);
  assert.equal(await A.askAgent(wire.readAsk, { transport: null }), A.NO_GATE);
});

test('a CLOSED or BAD_LINE rejection is NO_ANSWER, not NO_GATE', async () => {
  for (const code of ['CLOSED', 'BAD_LINE']) {
    const err = Object.assign(new Error(code), { code });
    const t = fakeTransport({ acknowledged: Promise.resolve(), answer: Promise.reject(err) });
    assert.equal(await A.askAgent(wire.readAsk, { transport: t, timer: () => never }), A.NO_ANSWER, code);
    const u = fakeTransport({ acknowledged: Promise.reject(err), answer: never });
    assert.equal(await A.askAgent(wire.readAsk, { transport: u, timer: () => never }), A.NO_ANSWER, code);
  }
});

test('an answer failing isAnswer resolves NO_ANSWER and closes', async () => {
  const t = fakeTransport({ acknowledged: Promise.resolve(), answer: Promise.resolve({ answer: 'maybe' }) });
  assert.equal(await A.askAgent(wire.readAsk, { transport: t, timer: () => never }), A.NO_ANSWER);
  assert.equal(t.state.closed, 1);
});

test('AC5.2 (client half): reportDirectRead resolves undefined when transport.report throws or rejects', async () => {
  const throwing = { report() { throw new Error('boom'); } };
  const rejecting = { report: () => Promise.reject(new Error('boom')) };
  assert.equal(await A.reportDirectRead(wire.directReadReport, { transport: throwing }), undefined);
  assert.equal(await A.reportDirectRead(wire.directReadReport, { transport: rejecting }), undefined);
  assert.equal(await A.reportDirectRead(wire.directReadReport, { transport: null }), undefined);
});

test('reportDirectRead is bounded by answerMs when the report never settles, and closes it', async () => {
  let closed = 0;
  const sent = Object.assign(new Promise(() => {}), { close() { closed += 1; } });
  const out = await A.reportDirectRead(wire.directReadReport, { transport: { report: () => sent }, answerMs: 5000, timer: fireAt(5000) });
  assert.equal(out, undefined);
  assert.equal(closed, 1);
});

test('AC7.1: buildAsk returns exactly the fixture readAsk keys; detail is added only when given', () => {
  const base = { url: wire.readAsk.url, api: wire.readAsk.api, origin: wire.readAsk.origin, fresh: wire.readAsk.fresh, session: wire.readAsk.session };
  assert.deepEqual(Object.keys(A.buildAsk(base)).sort(), Object.keys(wire.readAsk).sort());
  assert.deepEqual(A.buildAsk(base), wire.readAsk);
  assert.deepEqual(Object.keys(A.buildAsk({ ...base, detail: 'issue view' })).sort(), [...Object.keys(wire.readAsk), 'detail'].sort());
  assert.equal(A.buildAsk({ ...base, session: '' }).session, '');
});

const ENV = { XDG_CONFIG_HOME: '/x' };
const present = () => ({ type: 'other' });

function stubClient(spawnSyncStub, extra = {}) {
  return A.agentClient({ env: ENV, platform: 'linux', spawnSync: spawnSyncStub, lstatType: () => 'socket', ackMs: 200, answerMs: 5000, ...extra });
}

test('AC6.2 (child parse): askSync reads empty, non-JSON, killed and errored children as NO_ANSWER; "NO_GATE" as NO_GATE', () => {
  const cases = [
    [{ stdout: '' }, A.NO_ANSWER],
    [{ stdout: 'garbage\n' }, A.NO_ANSWER],
    [{ stdout: '{"answer":"maybe"}\n' }, A.NO_ANSWER],
    // A killed or errored child reads as NO_ANSWER even with a valid answer line in its stdout.
    [{ signal: 'SIGKILL', stdout: JSON.stringify(wire.readAnswerGoAhead) + '\n' }, A.NO_ANSWER],
    [{ error: Object.assign(new Error('ENOBUFS'), { code: 'ENOBUFS' }), stdout: JSON.stringify(wire.readAnswerGoAhead) + '\n' }, A.NO_ANSWER],
    [{ stdout: '"NO_GATE"\n' }, A.NO_GATE],
    [{ stdout: '"NO_ANSWER"\n' }, A.NO_ANSWER],
    [{ stdout: JSON.stringify(wire.readAnswerGoAhead) + '\n' }, wire.readAnswerGoAhead],
  ];
  for (const [res, want] of cases) assert.deepEqual(stubClient(() => res).askSync(wire.readAsk), want, JSON.stringify(res));
  assert.equal(stubClient(() => { throw new Error('spawn'); }).askSync(wire.readAsk), A.NO_ANSWER);
});

test('askSync spawns the child with the pinned options', () => {
  let seen;
  stubClient((cmd, args, opts) => { seen = { cmd, args, opts }; return { stdout: '"NO_GATE"\n' }; }).askSync(wire.readAsk);
  assert.equal(seen.cmd, process.execPath);
  assert.deepEqual(seen.args, [CHILD, '--ack-ms', '200', '--answer-ms', '5000']);
  assert.equal(seen.opts.env, ENV);
  assert.equal(seen.opts.timeout, 2000 + 200 + 5000);
  assert.equal(seen.opts.maxBuffer, 8 * 1024 * 1024);
  assert.equal(seen.opts.windowsHide, true);
  assert.equal(seen.opts.input, JSON.stringify(wire.readAsk));
});

test('askSync forwards its ackMs/answerMs to the child, and derives the kill bound from them', () => {
  let seen;
  A.agentClient({ env: ENV, platform: 'linux', lstatType: () => 'socket', ackMs: 50, answerMs: 700, execPath: '/x/node',
    spawnSync: (cmd, args, opts) => { seen = { cmd, args, opts }; return { stdout: '"NO_GATE"\n' }; } }).askSync(wire.readAsk);
  assert.equal(seen.cmd, '/x/node');
  assert.deepEqual(seen.args, [CHILD, '--ack-ms', '50', '--answer-ms', '700']);
  assert.equal(seen.opts.timeout, 2000 + 50 + 700);
});

test('askSync kills its child at the smaller of the caller\'s timeoutMs and the ask bound; none left spawns nothing', () => {
  const timeouts = [];
  const client = stubClient((cmd, args, opts) => { timeouts.push(opts.timeout); return { stdout: '"NO_GATE"\n' }; });
  client.askSync(wire.readAsk, { timeoutMs: 1500 });
  client.askSync(wire.readAsk, { timeoutMs: 60000 });
  client.askSync(wire.readAsk, { timeoutMs: Infinity });
  client.askSync(wire.readAsk, {});
  assert.deepEqual(timeouts, [1500, 7200, 7200, 7200]);
  for (const timeoutMs of [0, -5]) {
    const never = stubClient(() => { throw new Error('must not spawn'); });
    assert.equal(never.askSync(wire.readAsk, { timeoutMs }), A.NO_GATE, String(timeoutMs));
  }
});

test('a transport whose ask throws synchronously resolves NO_ANSWER', async () => {
  const t = { ask() { throw new Error('connect threw'); }, report: () => Promise.resolve() };
  assert.equal(await A.askAgent(wire.readAsk, { transport: t, timer: () => never }), A.NO_ANSWER);
});

test('askSync returns NO_GATE without spawning when the socket file is missing or the gate is off', () => {
  const spawnSyncStub = () => { throw new Error('must not spawn'); };
  const missing = A.agentClient({ env: ENV, platform: 'linux', spawnSync: spawnSyncStub, lstatType: (p) => { assert.equal(p, socketPath({ env: ENV, platform: 'linux' })); return { type: 'missing' }; } });
  assert.equal(missing.askSync(wire.readAsk), A.NO_GATE);
  const off = A.agentClient({ env: { ...ENV, CT_GITHUB_GATE: 'off' }, platform: 'linux', spawnSync: spawnSyncStub, lstatType: present });
  assert.equal(off.askSync(wire.readAsk), A.NO_GATE);
});

test('reportDetached spawns a detached --report child, writes the report, and swallows errors', () => {
  const written = [];
  const events = {};
  let opts; let args; let unref = 0;
  const child = { on(n, f) { events[n] = f; }, unref() { unref += 1; }, stdin: { on() {}, end(s) { written.push(s); } } };
  const client = stubClient(null, { spawn: (cmd, a, o) => { args = a; opts = o; return child; } });
  client.reportDetached(wire.directReadReport);
  assert.deepEqual(args, [CHILD, '--report', '--ack-ms', '200', '--answer-ms', '5000']);
  assert.equal(opts.detached, true);
  assert.deepEqual(opts.stdio, ['pipe', 'ignore', 'ignore']);
  assert.equal(opts.windowsHide, true);
  assert.deepEqual(written, [JSON.stringify(wire.directReadReport)]);
  assert.equal(unref, 1);
  assert.doesNotThrow(() => events.error(new Error('late')));
  assert.doesNotThrow(() => stubClient(null, { spawn: () => { throw new Error('nope'); } }).reportDetached(wire.directReadReport));
});

test('reportDetached does not spawn when the socket file is missing or the gate is off', () => {
  for (const [env, lstatType] of [[ENV, () => ({ type: 'missing' })], [{ ...ENV, CT_GITHUB_GATE: 'off' }, present]]) {
    let spawned = 0;
    A.agentClient({ env, platform: 'linux', lstatType, spawn: () => { spawned += 1; throw new Error('must not spawn'); } }).reportDetached(wire.directReadReport);
    assert.equal(spawned, 0, JSON.stringify(env));
  }
});

const rt = { skip: SKIP_ROUND_TRIP || socketDirReason(), timeout: 15000 };

test('child end-to-end: stdin ask -> agent answers readAnswerGoAhead -> one JSON line on stdout', rt, async (t) => {
  const agent = await startAgent({ dir: tempDir(), onAsk: () => ({ ack: true, answer: wire.readAnswerGoAhead }) });
  t.after(() => agent.close());
  const res = await new Promise((resolve) => {
    const c = spawn(process.execPath, [CHILD], { env: { ...process.env, ...agent.env, CT_GITHUB_GATE: '' }, windowsHide: true });
    let out = '';
    c.stdout.on('data', (d) => { out += d; });
    c.on('close', (code) => resolve({ code, out }));
    c.stdin.end(JSON.stringify(wire.readAsk));
  });
  assert.equal(res.code, 0);
  assert.deepEqual(JSON.parse(res.out), wire.readAnswerGoAhead);
  assert.deepEqual(agent.asks, [wire.readAsk]);
});

test('child end-to-end: no agent prints "NO_GATE"; the real client round-trips through the child', rt, async (t) => {
  const dir = tempDir();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const env = { ...process.env, XDG_CONFIG_HOME: dir, CT_GITHUB_GATE: '' };
  const res = spawnSync(process.execPath, [CHILD], { input: JSON.stringify(wire.readAsk), env, encoding: 'utf8', windowsHide: true });
  assert.equal(res.status, 0);
  assert.equal(res.stdout.trim(), '"NO_GATE"');
  const agent = await startAgent({ dir: tempDir(), onAsk: () => ({ ack: true, answer: wire.readAnswerRefused }) });
  t.after(() => agent.close());
  // askSync is synchronous, so the in-process fake agent could not answer it: run it from a child.
  const driver = `const {agentClient}=require(${JSON.stringify(path.join(CHILD, '..', 'agent-ask.js'))});process.stdout.write(JSON.stringify(agentClient({env:process.env}).askSync(${JSON.stringify(wire.readAsk)})))`;
  const out = await new Promise((resolve) => {
    const c = spawn(process.execPath, ['-e', driver], { env: { ...process.env, ...agent.env, CT_GITHUB_GATE: '' }, windowsHide: true });
    let s = '';
    c.stdout.on('data', (d) => { s += d; });
    c.on('close', () => resolve(s));
  });
  assert.deepEqual(JSON.parse(out), wire.readAnswerRefused);
});

// An agent that reads the message and then never closes the connection.
async function startNeverClosing(t) {
  const dir = tempDir();
  const sockPath = path.join(dir, 'cc', 'github-gate.sock');
  fs.mkdirSync(path.dirname(sockPath), { recursive: true });
  const received = [];
  const socks = new Set();
  const server = net.createServer((s) => { socks.add(s); s.on('error', () => {}); s.on('data', (d) => received.push(d.toString())); });
  await new Promise((resolve) => server.listen(sockPath, resolve));
  t.after(async () => { for (const s of socks) s.destroy(); await new Promise((r) => server.close(r)); fs.rmSync(dir, { recursive: true, force: true }); });
  return { env: { XDG_CONFIG_HOME: dir }, received };
}

test('a report to a never-closing agent resolves within the bound', rt, async (t) => {
  const agent = await startNeverClosing(t);
  const transport = defaultTransport({ env: agent.env, platform: process.platform });
  // A recording timer: the report waits on it alone (the agent never closes), so firing it is what
  // ends the wait, and it must have been armed with answerMs.
  const armed = [];
  let fire = null;
  const timer = (ms) => { armed.push(ms); return new Promise((resolve) => { fire = resolve; }); };
  let settled = false;
  const done = A.reportDirectRead(wire.directReadReport, { transport, answerMs: 300, timer }).then((v) => { settled = true; return v; });
  for (let i = 0; i < 150 && !agent.received.join('').includes('\n'); i += 1) await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(armed, [300]);
  assert.equal(settled, false, 'the report still waits on a never-closing agent until the timer fires');
  fire();
  assert.equal(await done, undefined);
  assert.equal(agent.received.join('').trim(), JSON.stringify(wire.directReadReport));
});

test('the child honours --answer-ms (and falls back to the default on a non-numeric value)', rt, async (t) => {
  const agent = await startAgent({ dir: tempDir(), onAsk: () => 'ack-only' });
  t.after(() => agent.close());
  const run = (argv) => new Promise((resolve) => {
    const c = spawn(process.execPath, [CHILD, ...argv], { env: { ...process.env, ...agent.env, CT_GITHUB_GATE: '' }, windowsHide: true });
    let out = '';
    const t0 = Date.now();
    const killer = setTimeout(() => c.kill('SIGKILL'), 2500);
    c.stdout.on('data', (d) => { out += d; });
    c.on('close', (status, signal) => { clearTimeout(killer); resolve({ status, signal, out: out.trim(), ms: Date.now() - t0 }); });
    c.stdin.end(JSON.stringify(wire.readAsk));
  });
  const small = await run(['--ack-ms', '200', '--answer-ms', '300']);
  assert.deepEqual([small.status, small.out], [0, '"NO_ANSWER"']);
  // A garbage value falls back to the 5 s default, so the 2.5 s killer ends this child first.
  const garbage = await run(['--answer-ms', 'abc']);
  assert.equal(garbage.signal, 'SIGKILL');
});

// The --report child forwards --answer-ms to reportDirectRead, and numericFlag drops a negative value. The agent
// never closes, so the report waits out its bound: with --answer-ms 50 the child exits by itself; with -1 (rejected,
// so the 5 s default applies) or without the forwarding, the 4 s killer ends it. An outcome bounded by the killer,
// not a timing assertion. The fake agent lives in this process, so the child is spawned asynchronously.
test('the --report child honours --answer-ms and rejects a negative one', rt, async (t) => {
  const agent = await startNeverClosing(t);
  const run = (argv) => new Promise((resolve) => {
    const c = spawn(process.execPath, [CHILD, '--report', ...argv], { env: { ...process.env, ...agent.env, CT_GITHUB_GATE: '' }, windowsHide: true });
    // 4 s: room for a loaded machine's Node startup, yet below the 5 s default the -1 case must hit.
    const killer = setTimeout(() => c.kill('SIGKILL'), 4000);
    c.on('close', (status, signal) => { clearTimeout(killer); resolve({ status, signal }); });
    c.stdin.end(JSON.stringify(wire.directReadReport));
  });
  assert.deepEqual(await run(['--answer-ms', '50']), { status: 0, signal: null }, '--answer-ms 50 reaches the report wait');
  assert.equal((await run(['--answer-ms', '-1'])).signal, 'SIGKILL', 'a negative --answer-ms falls back to the 5 s default');
});

test('the --report child exits 0 within the bound although the agent never closes', rt, async (t) => {
  const agent = await startNeverClosing(t);
  // The child's bound is the 5 s default. The fake agent lives in this process, so the child is spawned
  // asynchronously (a spawnSync would block the agent from ever reading); it must exit by itself.
  const res = await new Promise((resolve) => {
    const c = spawn(process.execPath, [CHILD, '--report'], { env: { ...process.env, ...agent.env, CT_GITHUB_GATE: '' }, windowsHide: true });
    const killer = setTimeout(() => c.kill('SIGKILL'), 12000);
    c.on('close', (status, signal) => { clearTimeout(killer); resolve({ status, signal }); });
    c.stdin.end(JSON.stringify(wire.directReadReport));
  });
  assert.equal(res.signal, null);
  assert.equal(res.status, 0);
  assert.equal(agent.received.join('').trim(), JSON.stringify(wire.directReadReport));
});
