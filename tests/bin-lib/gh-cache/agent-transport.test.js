'use strict';
// plugin/bin/lib/gh-cache/agent-transport.js (#6727): one connection per message to the machine
// agent's Unix socket. Wire shapes come from tests/fixtures/github-read-wire.json.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { socketPath, defaultTransport } = require('../../../plugin/bin/lib/gh-cache/agent-transport');
const { startAgent, tempDir, WIN32_SOCKET_REACH } = require('../../helpers/agent-socket');
const { wireFixture } = require('../../helpers/gh-cache');

const wire = wireFixture();
const SKIP_ROUND_TRIP = process.platform === 'win32' && !WIN32_SOCKET_REACH;
const opts = { skip: SKIP_ROUND_TRIP };

async function withAgent(t, onAsk) {
  const agent = await startAgent({ dir: tempDir(), onAsk });
  t.after(() => agent.close());
  const transport = defaultTransport({ env: agent.env, platform: process.platform });
  return { agent, transport };
}

test('AC18.1: an ask round-trips the acknowledgement then readAnswerHub as one line, and a report closes with no reply', opts, async (t) => {
  const { agent, transport } = await withAgent(t, () => ({ ack: true, answer: wire.readAnswerHub }));
  const { acknowledged, answer } = transport.ask(wire.readAsk);
  await acknowledged;
  assert.deepEqual(await answer, wire.readAnswerHub);
  await transport.report(wire.directReadReport);
  assert.deepEqual(agent.reports, [wire.directReadReport]);
  assert.deepEqual(agent.asks, [wire.readAsk]);
});

test('AC18.2: no socket file at the path rejects acknowledged with code NO_GATE', async () => {
  const dir = tempDir();
  try {
    const transport = defaultTransport({ env: { XDG_CONFIG_HOME: dir }, platform: process.platform });
    const { acknowledged, answer } = transport.ask(wire.readAsk);
    answer.catch(() => {});
    await assert.rejects(acknowledged, { code: 'NO_GATE' });
    await assert.rejects(answer, { code: 'NO_GATE' });
    await assert.rejects(transport.report(wire.directReadReport), { code: 'NO_GATE' });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('AC18.3: XDG_CONFIG_HOME set and unset select the two documented paths', () => {
  assert.equal(socketPath({ env: { XDG_CONFIG_HOME: '/x' }, platform: 'linux', homedir: () => '/h' }), '/x/cc/github-gate.sock');
  assert.equal(socketPath({ env: {}, platform: 'linux', homedir: () => '/h' }), '/h/.config/cc/github-gate.sock');
  assert.equal(socketPath({ env: { XDG_CONFIG_HOME: 'C:\\x' }, platform: 'win32', homedir: () => 'C:\\h' }), 'C:\\x\\cc\\github-gate.sock');
  assert.equal(socketPath({ env: {}, platform: 'win32', homedir: () => 'C:\\h' }), 'C:\\h\\.config\\cc\\github-gate.sock');
});

test('AC18.4: the round-trip tests are skipped on win32 only while WIN32_SOCKET_REACH is false', () => {
  assert.equal(WIN32_SOCKET_REACH, false);
  assert.equal(SKIP_ROUND_TRIP, process.platform === 'win32');
});

test('a regular file at the socket path rejects with NO_GATE', async () => {
  const dir = tempDir();
  try {
    fs.mkdirSync(path.join(dir, 'cc'));
    fs.writeFileSync(path.join(dir, 'cc', 'github-gate.sock'), 'x');
    const transport = defaultTransport({ env: { XDG_CONFIG_HOME: dir }, platform: process.platform });
    const { acknowledged, answer } = transport.ask(wire.readAsk);
    answer.catch(() => {});
    await assert.rejects(acknowledged, { code: 'NO_GATE' });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('an acknowledgement and answer written in one chunk both parse', opts, async (t) => {
  const { transport } = await withAgent(t, () => ({ oneWrite: wire.readAnswerHub }));
  const { acknowledged, answer } = transport.ask(wire.readAsk);
  await acknowledged;
  assert.deepEqual(await answer, wire.readAnswerHub);
});

test('an answer line written in three chunks parses', opts, async (t) => {
  const line = JSON.stringify(wire.readAnswerHub) + '\n';
  const a = Math.floor(line.length / 3);
  const { transport } = await withAgent(t, () => ({ chunks: [line.slice(0, a), line.slice(a, 2 * a), line.slice(2 * a)] }));
  const { acknowledged, answer } = transport.ask(wire.readAsk);
  await acknowledged;
  assert.deepEqual(await answer, wire.readAnswerHub);
});

test('a garbled first line rejects both promises with BAD_LINE', opts, async (t) => {
  const { transport } = await withAgent(t, () => 'garbage');
  const { acknowledged, answer } = transport.ask(wire.readAsk);
  answer.catch(() => {});
  await assert.rejects(acknowledged, { code: 'BAD_LINE' });
  await assert.rejects(answer, { code: 'BAD_LINE' });
});

test('a connection closed before any line rejects with CLOSED, not NO_GATE', opts, async (t) => {
  const { transport } = await withAgent(t, () => 'close');
  const { acknowledged, answer } = transport.ask(wire.readAsk);
  answer.catch(() => {});
  await assert.rejects(acknowledged, { code: 'CLOSED' });
});

test('CT_GITHUB_GATE=off returns a null transport', () => {
  assert.equal(defaultTransport({ env: { CT_GITHUB_GATE: 'off', XDG_CONFIG_HOME: '/x' }, platform: 'linux' }), null);
});

test('startAgent refuses a dir whose socket path is over the Unix-socket limit, with a clear message', async () => {
  await assert.rejects(startAgent({ dir: path.join(require('os').tmpdir(), 'x'.repeat(120)) }), /Unix-socket limit/);
});
