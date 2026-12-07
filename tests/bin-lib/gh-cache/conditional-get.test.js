'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { scratchDir } = require('../../helpers/tmp-dir');
const { readEntry, writeEntry } = require('../../../plugin/bin/lib/gh-cache/store');
const {
  isCacheablePath, isNotModified, tolerateNotModified, splitResponse, conditionalGetter,
} = require('../../../plugin/bin/lib/gh-cache/conditional-get');

const PATH = 'repos/{owner}/{repo}/pulls/1';
const ok = (etag, body) => `HTTP/2.0 200 OK\r\n${etag ? `Etag: ${etag}\r\n` : ''}Content-Type: application/json\r\n\r\n${body}`;
const notModified = (etag) => Object.assign(new Error('exit 1'), {
  stdout: `HTTP/2.0 304 Not Modified\r\nEtag: ${etag}\r\n\r\n`, stderr: 'gh: HTTP 304\n',
});

// A counting fake: `answers` is consumed in order, each a function of the argv; any other call throws.
function fakeRun(answers) {
  const calls = [];
  const run = (args) => {
    calls.push(args);
    const next = answers.shift();
    if (!next) throw new Error('unexpected ' + args.join(' '));
    return next(args);
  };
  return { run, calls };
}
const conditional = (etag) => (args) => {
  const want = etag ? ['api', '-i', '-H', `If-None-Match: ${etag}`, PATH] : ['api', '-i', PATH];
  if (args.join('\0') !== want.join('\0')) throw new Error('unexpected ' + args.join(' '));
};

// agent: false keeps these 304/cache tests off the machine's real GitHub read gate; the agent is
// exercised by the #6727 tests at the end of the file.
function getter(extra = {}) {
  return conditionalGetter({ repo: 'o/r', env: {}, agent: false, dir: scratchDir('ct-ghc-cg-'), ...extra });
}

test('AC1.1: a repeated read whose answer did not change is served by a 304 and the cache', () => {
  const g = getter();
  assert.equal(g.enabled, true);
  const { run, calls } = fakeRun([
    (a) => { conditional(null)(a); return ok('W/"a"', '{"n":1}'); },
    (a) => { conditional('W/"a"')(a); throw notModified('"a"'); },
  ]);
  assert.equal(g.get(PATH, run), '{"n":1}');
  assert.equal(g.get(PATH, run), '{"n":1}');
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[1].slice(2, 4), ['-H', 'If-None-Match: W/"a"']);
});

test('AC1.1: a changed answer replaces the cache', () => {
  const g = getter();
  const { run, calls } = fakeRun([
    (a) => { conditional(null)(a); return ok('W/"a"', '{"n":1}'); },
    (a) => { conditional('W/"a"')(a); throw notModified('"a"'); },
    (a) => { conditional('W/"a"')(a); return ok('W/"b"', '{"n":2}'); },
    (a) => { conditional('W/"b"')(a); throw notModified('"b"'); },
  ]);
  assert.equal(g.get(PATH, run), '{"n":1}');
  assert.equal(g.get(PATH, run), '{"n":1}');
  assert.equal(g.get(PATH, run), '{"n":2}');
  assert.equal(g.get(PATH, run), '{"n":2}');
  assert.equal(calls.length, 4);
});

test('a 304 after the entry file was deleted mid-call still returns the body of the ETag that was sent (Review Focus 1)', () => {
  const dir = scratchDir('ct-ghc-cg-');
  const g = conditionalGetter({ repo: 'o/r', env: {}, agent: false, dir });
  const { run } = fakeRun([
    (a) => { conditional(null)(a); return ok('W/"a"', '{"n":1}'); },
    (a) => {
      conditional('W/"a"')(a);
      fs.rmSync(path.join(dir, 'conditional'), { recursive: true, force: true });
      throw notModified('"a"');
    },
  ]);
  assert.equal(g.get(PATH, run), '{"n":1}');
  assert.equal(g.get(PATH, run), '{"n":1}');
});

test('a 304 after another writer replaced the entry mid-call returns the body the sent ETag was for (Review Focus 1)', () => {
  const dir = scratchDir('ct-ghc-cg-');
  const g = conditionalGetter({ repo: 'o/r', env: {}, agent: false, dir });
  const other = conditionalGetter({ repo: 'o/r', env: {}, agent: false, dir });
  const { run } = fakeRun([
    (a) => { conditional(null)(a); return ok('W/"a"', '{"n":1}'); },
    (a) => {
      conditional('W/"a"')(a);
      const inner = fakeRun([(b) => { conditional('W/"a"')(b); return ok('W/"z"', '{"n":9}'); }]);
      assert.equal(other.get(PATH, inner.run), '{"n":9}');
      throw notModified('"a"');
    },
  ]);
  assert.equal(g.get(PATH, run), '{"n":1}');
  assert.equal(g.get(PATH, run), '{"n":1}');
});

test('a corrupt entry file reads as a miss: a plain -i call without -H, no throw (Review Focus 2)', () => {
  const dir = scratchDir('ct-ghc-cg-');
  const g = conditionalGetter({ repo: 'o/r', env: {}, agent: false, dir });
  const { run } = fakeRun([
    (a) => { conditional(null)(a); return ok('W/"a"', '{"n":1}'); },
    (a) => { conditional(null)(a); return ok('W/"a"', '{"n":1}'); },
  ]);
  assert.equal(g.get(PATH, run), '{"n":1}');
  const sub = path.join(dir, 'conditional');
  for (const f of fs.readdirSync(sub)) fs.writeFileSync(path.join(sub, f), '{"etag":');
  assert.equal(g.get(PATH, run), '{"n":1}');
});

test('rate_limit, /rate_limit and graphql go out plain, with no -i, and nothing is written', () => {
  const dir = scratchDir('ct-ghc-cg-');
  const g = conditionalGetter({ repo: 'o/r', env: {}, agent: false, dir });
  for (const p of ['rate_limit', '/rate_limit', 'graphql']) {
    assert.equal(isCacheablePath(p), false, p);
    const { run, calls } = fakeRun([(a) => {
      if (a.join(' ') !== `api ${p}`) throw new Error('unexpected ' + a.join(' '));
      return 'raw-out';
    }]);
    assert.equal(g.get(p, run), 'raw-out');
    assert.equal(calls.length, 1);
  }
  assert.deepEqual(fs.readdirSync(dir), []);
  assert.equal(isCacheablePath(PATH), true);
  assert.equal(isCacheablePath('repos/{owner}/{repo}/branches/{branch}'), false, '{branch} expands per checkout');
});

test('cache off (dir omitted, CT_GH_CACHE_DIR=off): one plain call, stdout returned unchanged', () => {
  const g = conditionalGetter({ repo: 'o/r', env: { CT_GH_CACHE_DIR: 'off' } });
  assert.equal(g.enabled, false);
  const { run, calls } = fakeRun([(a) => {
    if (a.join('\0') !== ['api', PATH].join('\0')) throw new Error('unexpected ' + a.join(' '));
    return '{"raw":true}\n';
  }]);
  assert.equal(g.get(PATH, run), '{"raw":true}\n');
  assert.equal(calls.length, 1);
});

test('a 500 status in stdout is thrown and nothing is stored', () => {
  const dir = scratchDir('ct-ghc-cg-');
  const g = conditionalGetter({ repo: 'o/r', env: {}, agent: false, dir });
  const { run } = fakeRun([
    (a) => { conditional(null)(a); return 'HTTP/2.0 500 Internal Server Error\r\nEtag: W/"x"\r\n\r\noops'; },
    (a) => { conditional(null)(a); return ok('W/"a"', '{"n":1}'); },
  ]);
  assert.throws(() => g.get(PATH, run), /500/);
  assert.equal(g.get(PATH, run), '{"n":1}', 'the next call goes out without -H: nothing was stored');
});

test('a thrown non-304 error propagates unchanged (same object)', () => {
  const g = getter();
  const err = Object.assign(new Error('gh: Not Found (HTTP 404)'), { stdout: 'HTTP/2.0 404 Not Found\r\n\r\n{}' });
  const { run } = fakeRun([(a) => { conditional(null)(a); throw err; }]);
  assert.throws(() => g.get(PATH, run), (e) => e === err);
});

test('a 2xx without an Etag is returned and nothing is stored', () => {
  const dir = scratchDir('ct-ghc-cg-');
  const g = conditionalGetter({ repo: 'o/r', env: {}, agent: false, dir });
  const { run } = fakeRun([
    (a) => { conditional(null)(a); return ok(null, '{"n":1}'); },
    (a) => { conditional(null)(a); return ok(null, '{"n":1}'); },
  ]);
  assert.equal(g.get(PATH, run), '{"n":1}');
  assert.equal(g.get(PATH, run), '{"n":1}');
});

test('getAsync with a promise-returning run behaves like get for the 200/304 pair', async () => {
  const g = getter();
  const { run, calls } = fakeRun([
    async (a) => { conditional(null)(a); return ok('W/"a"', '{"n":1}'); },
    async (a) => { conditional('W/"a"')(a); throw notModified('"a"'); },
  ]);
  assert.equal(await g.getAsync(PATH, run), '{"n":1}');
  assert.equal(await g.getAsync(PATH, run), '{"n":1}');
  assert.equal(calls.length, 2);
});

test('source: a hit answers with no run call', async () => {
  const g = getter({ source: { get: () => ({ status: 'hit', body: '{"hub":1}', etag: '"h"' }) } });
  const { run, calls } = fakeRun([]);
  assert.equal(g.get(PATH, run), '{"hub":1}');
  assert.equal(await g.getAsync(PATH, run), '{"hub":1}');
  assert.equal(calls.length, 0);
});

test('source: miss, unavailable and a throwing get fall through to the conditional call', () => {
  const sources = [
    { get: () => ({ status: 'miss' }) },
    { get: () => ({ status: 'unavailable' }) },
    { get: () => { throw new Error('hub down'); } },
  ];
  for (const source of sources) {
    const g = getter({ source });
    const { run, calls } = fakeRun([(a) => { conditional(null)(a); return ok('W/"a"', '{"n":1}'); }]);
    assert.equal(g.get(PATH, run), '{"n":1}');
    assert.equal(calls.length, 1);
  }
});

test('isNotModified reads the status line only', () => {
  assert.equal(isNotModified('HTTP/2.0 304 Not Modified\r\n\r\n'), true);
  assert.equal(isNotModified('HTTP/1.1 304 Not Modified\n\n'), true);
  assert.equal(isNotModified('HTTP/2.0 200 OK\r\n\r\n304'), false);
  assert.equal(isNotModified(undefined), false);
});

test('tolerateNotModified returns a 304 throw as its stdout, rethrows anything else', async () => {
  const e304 = notModified('"a"');
  assert.equal(tolerateNotModified(() => { throw e304; })([]), e304.stdout);
  assert.equal(await tolerateNotModified(async () => { throw e304; })([]), e304.stdout);
  const other = new Error('boom');
  assert.throws(() => tolerateNotModified(() => { throw other; })([]), (e) => e === other);
  await assert.rejects(tolerateNotModified(async () => { throw other; })([]), (e) => e === other);
  assert.equal(tolerateNotModified(() => 'x')([]), 'x');
});

test('splitResponse parses status, case-insensitive headers and body for CRLF and LF', () => {
  const crlf = splitResponse('HTTP/2.0 200 OK\r\nEtag: W/"a"\r\nX-Two: b\r\n\r\n{"n":1}\r\n\r\nmore');
  assert.equal(crlf.status, 200);
  assert.equal(crlf.headers.get('etag'), 'W/"a"');
  assert.equal(crlf.headers.get('x-two'), 'b');
  assert.equal(crlf.body, '{"n":1}\r\n\r\nmore');
  const lf = splitResponse('HTTP/1.1 304 Not Modified\nETag: "a"\n\n');
  assert.equal(lf.status, 304);
  assert.equal(lf.headers.get('etag'), '"a"');
  assert.equal(lf.body, '');
});

test('an unwritable cache dir still returns the live 2xx body, without throwing (Review Focus 4)', () => {
  const root = scratchDir('ct-ghc-cg-');
  const file = path.join(root, 'a-file');
  fs.writeFileSync(file, 'x');
  const g = conditionalGetter({ repo: 'o/r', env: {}, agent: false, dir: path.join(file, 'cache') });
  assert.equal(g.enabled, true);
  const { run } = fakeRun([(a) => { conditional(null)(a); return ok('W/"a"', '{"n":1}'); }]);
  assert.equal(g.get(PATH, run), '{"n":1}');
});

test('a literal owner/repo path and its {owner}/{repo} form share one cache entry', () => {
  const g = getter();
  const literal = 'repos/o/r/x';
  const placeholder = 'repos/{owner}/{repo}/x';
  const { run, calls } = fakeRun([
    (a) => { if (a.join(' ') !== `api -i ${literal}`) throw new Error('unexpected ' + a.join(' ')); return ok('W/"a"', '{"n":1}'); },
    (a) => {
      if (a.join('\0') !== ['api', '-i', '-H', 'If-None-Match: W/"a"', placeholder].join('\0')) throw new Error('unexpected ' + a.join(' '));
      throw notModified('"a"');
    },
  ]);
  assert.equal(g.get(literal, run), '{"n":1}');
  assert.equal(g.get(placeholder, run), '{"n":1}', 'the argv keeps the placeholders; the key is shared');
  assert.equal(calls.length, 2);
});

test('getAsync: a source miss and a throwing source fall through to the conditional call', async () => {
  for (const source of [{ get: async () => ({ status: 'miss' }) }, { get: async () => { throw new Error('hub down'); } }]) {
    const g = getter({ source });
    const { run, calls } = fakeRun([async (a) => { conditional(null)(a); return ok('W/"a"', '{"n":1}'); }]);
    assert.equal(await g.getAsync(PATH, run), '{"n":1}');
    assert.equal(calls.length, 1);
  }
});

test('sync get: a source returning a promise (resolving or rejecting) reads as a miss', async () => {
  const sources = [
    { get: () => Promise.resolve({ status: 'hit', body: '{"hub":1}' }) },
    { get: () => Promise.reject(new Error('hub down')) },
  ];
  for (const source of sources) {
    const g = getter({ source });
    const { run, calls } = fakeRun([(a) => { conditional(null)(a); return ok('W/"a"', '{"n":1}'); }]);
    assert.equal(g.get(PATH, run), '{"n":1}');
    assert.equal(calls.length, 1);
  }
  await new Promise((r) => setImmediate(r)); // a rejection left unhandled would fail the run here
});

test('enabled is false when the repository key resolves to null (a cwd with no origin)', () => {
  const cwd = scratchDir('ct-ghc-noorigin-');
  execFileSync('git', ['init', '-q', cwd], { stdio: 'ignore' });
  // GH_REPO and GH_HOST blanked, so the null key comes from the missing origin, not from the shell's environment.
  const g = conditionalGetter({ cwd, env: { ...process.env, GH_REPO: '', GH_HOST: '' }, dir: scratchDir('ct-ghc-cg-') });
  assert.equal(g.enabled, false);
  const { run } = fakeRun([(a) => { if (a.join(' ') !== `api ${PATH}`) throw new Error('unexpected ' + a.join(' ')); return 'raw'; }]);
  assert.equal(g.get(PATH, run), 'raw');
});

test('a home directory that cannot be read turns the cache off instead of failing the poll', (t) => {
  t.mock.method(require('node:os'), 'homedir', () => { throw new Error('no passwd entry'); });
  const g = conditionalGetter({ repo: 'o/r', env: { ...process.env, CT_GH_CACHE_DIR: '' } });
  assert.equal(g.enabled, false);
  const { run } = fakeRun([(a) => { if (a.join(' ') !== `api ${PATH}`) throw new Error('unexpected ' + a.join(' ')); return 'raw'; }]);
  assert.equal(g.get(PATH, run), 'raw');
});

test('a 304 hit refreshes its entry, so a prune evicts an older-touched entry instead', () => {
  const dir = scratchDir('ct-ghc-cg-');
  const g = conditionalGetter({ repo: 'o/r', env: {}, agent: false, dir });
  const { run } = fakeRun([
    (a) => { conditional(null)(a); return ok('W/"a"', '{"n":1}'); },
    (a) => { conditional('W/"a"')(a); throw notModified('"a"'); },
  ]);
  assert.equal(g.get(PATH, run), '{"n":1}');
  const key = 'github.com/o/r::repos/o/r/pulls/1';
  writeEntry(dir, 'conditional', 'cold', { etag: 'c', body: 'cold' });
  const sub = path.join(dir, 'conditional');
  const old = (s) => new Date(Date.UTC(2020, 0, 1, 0, 0, s));
  for (const f of fs.readdirSync(sub)) {
    const p = path.join(sub, f);
    const t = JSON.parse(fs.readFileSync(p, 'utf8')).body === 'cold' ? old(2) : old(1);
    fs.utimesSync(p, t, t);
  }
  assert.equal(g.get(PATH, run), '{"n":1}');
  writeEntry(dir, 'conditional', 'new', { etag: 'n', body: 'new' }, { maxEntries: 2 });
  assert.equal(readEntry(dir, 'conditional', key).body, '{"n":1}');
  assert.equal(readEntry(dir, 'conditional', 'cold'), null);
});

test('#6658: a non-304 error thrown under -i is rethrown with its stdout reduced to the body', async () => {
  const body = '{"message":"Not Found","status":"404"}';
  const failing = () => Object.assign(new Error('Command failed: gh api'), {
    status: 1, stderr: 'gh: Not Found (HTTP 404)\n', stdout: `HTTP/2.0 404 Not Found\r\nContent-Type: application/json\r\n\r\n${body}`,
  });
  const g = getter();
  const run = () => { throw failing(); };
  assert.throws(() => g.get(PATH, run), (e) => e.stdout === body && e.status === 1 && e.stderr === 'gh: Not Found (HTTP 404)\n' && /Command failed/.test(e.message));
  await assert.rejects(g.getAsync(PATH, async () => { throw failing(); }), (e) => e.stdout === body && e.status === 1);
  const bare = Object.assign(new Error('boom'), { stdout: 'no preamble' });
  assert.throws(() => g.get(PATH, () => { throw bare; }), (e) => e === bare && e.stdout === 'no preamble');
});

// --- #6727: the getter asks the machine's agent before a direct GET -------------------------------
// Every ask, answer and report comes from the wire fixture (wireFixture strips `$comment`); the
// async path's agent is agentClient over a fake transport, the sync path's over a stub child. A
// report goes through reportDetached on both paths, recorded by a stub spawn.
const { wireFixture } = require('../../helpers/gh-cache');
const { startAgent, tempDir, WIN32_SOCKET_REACH } = require('../../helpers/agent-socket');
const { agentClient } = require('../../../plugin/bin/lib/gh-cache/agent-ask');
const {
  REFUSED_CODE, WAIT_TOTAL_MS, _resetWaitTotal,
} = require('../../../plugin/bin/lib/gh-cache/conditional-get');

const W = wireFixture();
const ISSUE = 'repos/{owner}/{repo}/issues/3234';
const ISSUE_URL = 'https://api.github.com/repos/o/r/issues/3234';
const NEVER = () => new Promise(() => {});

// mode: an answer object, 'never-ack', 'ack-silent' or 'no-gate' (a failed connect).
function fakeTransport(mode) {
  const asks = [];
  const transport = {
    ask(msg) {
      asks.push(msg);
      const m = typeof mode === 'function' ? mode(msg) : mode;
      if (m === 'never-ack') return { acknowledged: NEVER(), answer: NEVER(), close() {} };
      if (m === 'ack-silent') return { acknowledged: Promise.resolve(W.readAcknowledged), answer: NEVER(), close() {} };
      if (m === 'no-gate') {
        const err = Object.assign(new Error('no agent at the socket'), { code: 'NO_GATE' });
        const acknowledged = Promise.reject(err);
        const answer = Promise.reject(err);
        acknowledged.catch(() => {});
        answer.catch(() => {});
        return { acknowledged, answer, close() {} };
      }
      return { acknowledged: Promise.resolve(W.readAcknowledged), answer: Promise.resolve(m), close() {} };
    },
    report() { throw new Error('unexpected transport.report: a getter report goes through reportDetached'); },
  };
  return { transport, asks };
}

// A spawn stub standing in for reportDetached's detached child: records the report written to stdin.
function recordingSpawn({ throws = false } = {}) {
  const reports = [];
  const spawn = () => {
    if (throws) throw new Error('spawn failed');
    return { on() {}, unref() {}, stdin: { on() {}, end(text) { reports.push(JSON.parse(text)); } } };
  };
  return { spawn, reports };
}

// The client's default timer is unref'd: a real ask's socket keeps the process alive while it waits. The
// fake transport holds no handle, so a never-settling ack or answer would leave Node 20's event loop empty
// and the test cancelled; this ref'd timer stands in for the socket's handle.
const refTimer = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

function asyncAgent(mode, { spawnThrows = false, ...client } = {}) {
  const t = fakeTransport(mode);
  const r = recordingSpawn({ throws: spawnThrows });
  const agent = agentClient({ transport: t.transport, env: {}, spawn: r.spawn, lstatType: () => 'socket', timer: refTimer, ...client });
  return { agent, asks: t.asks, reports: r.reports };
}

// The sync path: a stub child prints one line, the answer JSON or "NO_GATE"/"NO_ANSWER".
function syncAgent(answer) {
  const asks = [];
  const r = recordingSpawn();
  const spawnSync = (cmd, args, opts) => {
    asks.push(JSON.parse(opts.input));
    return { status: 0, stdout: JSON.stringify(answer) + '\n' };
  };
  const agent = agentClient({ env: {}, spawnSync, spawn: r.spawn, lstatType: () => 'socket' });
  return { agent, asks, reports: r.reports };
}

// A getter with recording waits and stderr; `order` interleaves waits and runs.
function agentGetter(agent, extra = {}) {
  const waits = [];
  const notices = [];
  const order = [];
  const g = conditionalGetter({
    repo: 'o/r',
    env: {},
    dir: scratchDir('ct-ghc-cg-agent-'),
    agent,
    sleepSync: (ms) => { waits.push(ms); order.push('wait'); },
    sleep: async (ms) => { waits.push(ms); order.push('wait'); },
    stderr: (text) => { notices.push(text); },
    ...extra,
  });
  return { g, waits, notices, order };
}

const issueOk = (a) => {
  if (a.join('\0') !== ['api', '-i', ISSUE].join('\0')) throw new Error('unexpected ' + a.join(' '));
  return ok('W/"i"', '{"n":1}');
};

test('AC1.1: a 2xx hub answer resolves its body, run is never called, the cache dir gains no entry', async () => {
  const { agent, asks } = asyncAgent(W.readAnswerHub);
  const dir = scratchDir('ct-ghc-cg-agent-');
  const g = conditionalGetter({ repo: 'o/r', env: {}, dir, agent });
  const { run, calls } = fakeRun([]);
  assert.equal(await g.getAsync(ISSUE, run), W.readAnswerHub.body);
  assert.equal(calls.length, 0);
  assert.deepEqual(fs.readdirSync(dir), []);
  assert.equal(asks.length, 1);
  assert.equal(asks[0].url, ISSUE_URL);
});

test('AC1.2: a hub answer with status 404 rejects with status 404 and the answer body as stdout, as a direct 404 does', async () => {
  const { agent } = asyncAgent({ ...W.readAnswerHub, status: 404 });
  const { g } = agentGetter(agent);
  const hub = await g.getAsync(ISSUE, fakeRun([]).run).then(() => null, (e) => e);
  const direct = await getter().getAsync(ISSUE, async () => 'HTTP/2.0 404 Not Found\r\n\r\n{"message":"Not Found"}').then(() => null, (e) => e);
  assert.ok(hub && direct, 'both reads reject');
  assert.equal(hub.status, 404);
  assert.equal(hub.status, direct.status);
  assert.equal(hub.message, direct.message);
  assert.equal(hub.message, `gh api ${ISSUE}: HTTP 404`);
  assert.equal(hub.stdout, W.readAnswerHub.body);
});

test('AC2.1: go_ahead (delayMs 0) gives run the same args and returns the same value as an agent:false getter over the same cache', async () => {
  const dir = scratchDir('ct-ghc-cg-agent-');
  const plainG = conditionalGetter({ repo: 'o/r', env: {}, dir, agent: false });
  const { agent, asks } = asyncAgent(W.readAnswerGoAhead);
  const askG = conditionalGetter({ repo: 'o/r', env: {}, dir, agent, sleep: async () => { throw new Error('no wait for delayMs 0'); } });
  const seed = fakeRun([issueOk]);
  assert.equal(await plainG.getAsync(ISSUE, seed.run), '{"n":1}');
  const reply = () => { throw notModified('"i"'); };
  const viaAgent = fakeRun([reply]);
  const viaPlain = fakeRun([reply]);
  const a = await askG.getAsync(ISSUE, viaAgent.run);
  const b = await plainG.getAsync(ISSUE, viaPlain.run);
  assert.equal(asks.length, 1);
  assert.deepEqual(viaAgent.calls, viaPlain.calls);
  assert.deepEqual(viaAgent.calls[0], ['api', '-i', '-H', 'If-None-Match: W/"i"', ISSUE]);
  assert.equal(a, b);
  assert.equal(a, '{"n":1}');
});

test('AC3.1: a slowed answer calls the injected wait once with delayMs before run', async () => {
  _resetWaitTotal();
  const { agent } = asyncAgent(W.readAnswerGoAheadSlowed);
  const { g, waits, order } = agentGetter(agent);
  const { run } = fakeRun([(a) => { order.push('run'); return issueOk(a); }]);
  assert.equal(await g.getAsync(ISSUE, run), '{"n":1}');
  assert.deepEqual(waits, [W.readAnswerGoAheadSlowed.delayMs]);
  assert.deepEqual(order, ['wait', 'run']);
});

test('AC3.2: two slowed reads print the notice once', async () => {
  _resetWaitTotal();
  const { agent } = asyncAgent(W.readAnswerGoAheadSlowed);
  const { g, notices } = agentGetter(agent);
  const { run } = fakeRun([issueOk, () => { throw notModified('"i"'); }]);
  await g.getAsync(ISSUE, run);
  await g.getAsync(ISSUE, run);
  assert.equal(notices.length, 1);
  assert.ok(notices[0].includes(W.readAnswerGoAheadSlowed.notice));
});

test('AC3.3: once the total wait reached 120000 ms a further slowed answer waits 0 (the total is shared by get and getAsync)', async () => {
  _resetWaitTotal();
  assert.equal(WAIT_TOTAL_MS, 120000);
  const nearlyAll = { ...W.readAnswerGoAheadSlowed, delayMs: WAIT_TOTAL_MS - 2000 };
  const sync = agentGetter(syncAgent(nearlyAll).agent);
  sync.g.get(ISSUE, fakeRun([issueOk]).run);
  assert.deepEqual(sync.waits, [WAIT_TOTAL_MS - 2000]);
  const later = agentGetter(asyncAgent(W.readAnswerGoAheadSlowed).agent);
  await later.g.getAsync(ISSUE, fakeRun([issueOk]).run);
  assert.deepEqual(later.waits, [2000], 'the wait is cut to what is left of the total');
  await later.g.getAsync(ISSUE, fakeRun([() => { throw notModified('"i"'); }]).run);
  assert.equal(later.waits.slice(1).reduce((s, ms) => s + ms, 0), 0, 'nothing is left to wait');
});

test('AC4.1, AC4.2: a refusal rejects with code GITHUB_READ_REFUSED, message = text, resetAt, and run is never called', async () => {
  assert.equal(REFUSED_CODE, 'GITHUB_READ_REFUSED');
  const { agent } = asyncAgent(W.readAnswerRefused);
  const { g } = agentGetter(agent);
  const { run, calls } = fakeRun([]);
  await assert.rejects(g.getAsync(ISSUE, run), (e) => e.code === REFUSED_CODE
    && e.message === W.readAnswerRefused.text
    && e.resetAt === W.readAnswerRefused.resetAt
    && e.api === W.readAnswerRefused.api
    && e.percent === W.readAnswerRefused.percent);
  assert.equal(calls.length, 0);
});

// The injected timer fires at once, standing for "the clock passes 200 ms"; ackMs is set far above the
// test timeout so a client that ignored the timer could not pass.
test('AC5.1: a never-acknowledging agent: run is called, then one report with the fixture directReadReport keys, reason agent_no_answer', { timeout: 5000 }, async () => {
  const timed = [];
  const { agent, reports } = asyncAgent('never-ack', { ackMs: 60000, timer: (ms) => { timed.push(ms); return Promise.resolve(); } });
  const { g } = agentGetter(agent, { session: W.directReadReport.session });
  let reportsAtRun = null;
  const { run, calls } = fakeRun([(a) => { reportsAtRun = reports.length; return issueOk(a); }]);
  assert.equal(await g.getAsync(ISSUE, run), '{"n":1}');
  assert.equal(calls.length, 1);
  assert.equal(reportsAtRun, 0, 'the report follows the read');
  assert.equal(reports.length, 1);
  assert.deepEqual(Object.keys(reports[0]).sort(), Object.keys(W.directReadReport).sort());
  assert.deepEqual(reports[0], { ...W.directReadReport, url: ISSUE_URL });
  assert.deepEqual(timed, [60000], 'the ack race ran on the injected timer');
});

test('AC5.2: a throwing report leaves the read\'s result unchanged', async () => {
  const spawnThrows = asyncAgent('never-ack', { spawnThrows: true, ackMs: 10 });
  assert.equal(await agentGetter(spawnThrows.agent).g.getAsync(ISSUE, fakeRun([issueOk]).run), '{"n":1}');
  const throwing = {
    ask: async () => 'NO_ANSWER',
    askSync: () => 'NO_ANSWER',
    reportDetached() { throw new Error('report failed'); },
  };
  const { g } = agentGetter(throwing);
  assert.equal(await g.getAsync(ISSUE, fakeRun([issueOk]).run), '{"n":1}');
  assert.equal(g.get(ISSUE, fakeRun([() => { throw notModified('"i"'); }]).run), '{"n":1}');
});

test('AC5.3: an agent that acknowledges and then stays silent reads as NO_ANSWER once answerMs passed: run, then a report', async () => {
  const { agent, reports } = asyncAgent('ack-silent', { answerMs: 50 });
  const { g } = agentGetter(agent);
  const { run, calls } = fakeRun([issueOk]);
  assert.equal(await g.getAsync(ISSUE, run), '{"n":1}');
  assert.equal(calls.length, 1);
  assert.equal(reports.length, 1);
  assert.equal(reports[0].reason, 'agent_no_answer');
});

test('AC5.4: a failed connect reads as NO_GATE: run is called and no report is sent', async () => {
  const { agent, asks, reports } = asyncAgent('no-gate');
  const { g } = agentGetter(agent);
  const { run, calls } = fakeRun([issueOk]);
  assert.equal(await g.getAsync(ISSUE, run), '{"n":1}');
  assert.equal(asks.length, 1);
  assert.equal(calls.length, 1);
  assert.equal(reports.length, 0);
});

test('a transport whose ask throws synchronously reads as NO_ANSWER: run is called and the directReadReport is sent', async () => {
  const { agent, reports } = asyncAgent(() => { throw new Error('connect threw'); });
  const { g } = agentGetter(agent);
  const { run, calls } = fakeRun([issueOk]);
  assert.equal(await g.getAsync(ISSUE, run), '{"n":1}');
  assert.equal(calls.length, 1);
  assert.deepEqual(reports, [{ ...W.directReadReport, url: ISSUE_URL, session: '' }]);
});

test('askTimeoutMs (a number or a function of the time left) is passed to the sync ask only; none passes no bound', async () => {
  const seen = [];
  const agent = { askSync: (ask, opts) => { seen.push(opts); return 'NO_GATE'; }, ask: async (ask, opts) => { seen.push(opts); return 'NO_GATE'; }, reportDetached() {} };
  const anyRun = () => ok('W/"i"', '{"n":1}');
  const none = agentGetter(agent).g;
  none.get(ISSUE, anyRun);
  assert.deepEqual(seen, [undefined]);
  seen.length = 0;
  agentGetter(agent, { askTimeoutMs: 1234 }).g.get(ISSUE, anyRun);
  let left = 900;
  const fn = agentGetter(agent, { askTimeoutMs: () => left }).g;
  fn.get(ISSUE, anyRun);
  left = 40;
  fn.get(ISSUE, anyRun);
  await fn.getAsync(ISSUE, anyRun).catch(() => {});
  assert.deepEqual(seen, [{ timeoutMs: 1234 }, { timeoutMs: 900 }, { timeoutMs: 40 }, undefined], 'the async ask is never bounded');
});

test('a sync read with no time left makes no ask and sends no report: run is called', () => {
  let spawned = 0;
  const reports = [];
  const client = agentClient({
    env: {}, lstatType: () => 'socket',
    spawnSync: () => { spawned += 1; return { stdout: '"NO_ANSWER"\n' }; },
    spawn: () => { reports.push('spawned'); return { on() {}, unref() {}, stdin: { on() {}, end() {} } }; },
  });
  const { g } = agentGetter(client, { askTimeoutMs: () => 0 });
  const { run, calls } = fakeRun([issueOk]);
  assert.equal(g.get(ISSUE, run), '{"n":1}');
  assert.equal(spawned, 0);
  assert.equal(calls.length, 1);
  assert.deepEqual(reports, []);
});

test('AC6.1: the cases of AC1-AC5 hold for the sync get with a stub child', () => {
  const cases = [
    { name: 'hub 2xx', answer: W.readAnswerHub, value: W.readAnswerHub.body, runs: 0, reports: 0, waits: [] },
    { name: 'hub 404', answer: { ...W.readAnswerHub, status: 404 }, throws: (e) => e.status === 404 && e.stdout === W.readAnswerHub.body && e.message === `gh api ${ISSUE}: HTTP 404`, runs: 0, reports: 0, waits: [] },
    { name: 'go_ahead', answer: W.readAnswerGoAhead, value: '{"n":1}', runs: 1, reports: 0, waits: [] },
    { name: 'slowed', answer: W.readAnswerGoAheadSlowed, value: '{"n":1}', runs: 1, reports: 0, waits: [W.readAnswerGoAheadSlowed.delayMs], order: ['wait', 'run'] },
    { name: 'refused', answer: W.readAnswerRefused, throws: (e) => e.code === REFUSED_CODE && e.message === W.readAnswerRefused.text && e.resetAt === W.readAnswerRefused.resetAt, runs: 0, reports: 0, waits: [] },
    { name: 'NO_ANSWER', answer: 'NO_ANSWER', value: '{"n":1}', runs: 1, reports: 1, waits: [] },
    { name: 'NO_GATE', answer: 'NO_GATE', value: '{"n":1}', runs: 1, reports: 0, waits: [] },
    // The 2xx boundary of a hub answer: 200 and 299 answer, 199 and 300 throw the direct-read shape.
    ...[200, 299].map((status) => ({ name: `hub ${status}`, answer: { ...W.readAnswerHub, status }, value: W.readAnswerHub.body, runs: 0, reports: 0, waits: [] })),
    ...[199, 300].map((status) => ({ name: `hub ${status}`, answer: { ...W.readAnswerHub, status }, throws: (e) => e.status === status && e.stdout === W.readAnswerHub.body && e.message === `gh api ${ISSUE}: HTTP ${status}`, runs: 0, reports: 0, waits: [] })),
  ];
  for (const c of cases) {
    _resetWaitTotal();
    const { agent, asks, reports } = syncAgent(c.answer);
    const { g, waits, order } = agentGetter(agent);
    let reportsAtRun = null;
    const { run, calls } = fakeRun([(a) => { order.push('run'); reportsAtRun = reports.length; return issueOk(a); }]);
    if (c.throws) assert.throws(() => g.get(ISSUE, run), c.throws, c.name);
    else assert.equal(g.get(ISSUE, run), c.value, c.name);
    assert.equal(asks.length, 1, c.name);
    assert.equal(asks[0].url, ISSUE_URL, c.name);
    assert.equal(calls.length, c.runs, c.name);
    assert.equal(reports.length, c.reports, c.name);
    if (c.runs) assert.equal(reportsAtRun, 0, `${c.name}: the report follows the read`);
    if (c.reports) assert.deepEqual(Object.keys(reports[0]).sort(), Object.keys(W.directReadReport).sort(), c.name);
    assert.deepEqual(waits, c.waits, c.name);
    if (c.order) assert.deepEqual(order, c.order, c.name);
  }
});

test('AC7.2: every ask has exactly the fixture readAsk keys; fresh is true only when the caller passed { fresh: true }', async () => {
  const { agent, asks } = asyncAgent(W.readAnswerHub);
  const { g } = agentGetter(agent);
  const run = fakeRun([]).run;
  await g.getAsync(ISSUE, run);
  await g.getAsync(ISSUE, run, { fresh: true });
  await g.getDetailed(ISSUE, run, { fresh: true });
  await g.getDetailed(ISSUE, run);
  await g.getAsync(ISSUE, run, { fresh: 'yes' });
  assert.deepEqual(asks.map((a) => a.fresh), [false, true, true, false, false]);
  for (const a of asks) assert.deepEqual(Object.keys(a).sort(), Object.keys(W.readAsk).sort());
  assert.deepEqual(asks[0], { ...W.readAsk, url: ISSUE_URL, session: '' });
  const sync = syncAgent(W.readAnswerHub);
  const sg = agentGetter(sync.agent).g;
  sg.get(ISSUE, run, { fresh: true });
  sg.get(ISSUE, run);
  assert.deepEqual(sync.asks.map((a) => a.fresh), [true, false]);
});

test('Review Focus 2: with no CLAUDE_CODE_SESSION_ID the getter still asks with session \'\'; with it set, session is its value', async () => {
  const none = asyncAgent(W.readAnswerHub);
  await agentGetter(none.agent, { env: {} }).g.getAsync(ISSUE, fakeRun([]).run);
  assert.equal(none.asks.length, 1);
  assert.equal(none.asks[0].session, '');
  const set = asyncAgent(W.readAnswerHub);
  await agentGetter(set.agent, { env: { CLAUDE_CODE_SESSION_ID: W.readAsk.session } }).g.getAsync(ISSUE, fakeRun([]).run);
  assert.equal(set.asks[0].session, W.readAsk.session);
  const sync = syncAgent('NO_ANSWER');
  agentGetter(sync.agent, { env: {} }).g.get(ISSUE, fakeRun([issueOk]).run);
  assert.equal(sync.asks[0].session, '');
  assert.equal(sync.reports[0].session, '');
});

test('AC8.1 (getter half): agent:false never calls the transport', async () => {
  let touched = 0;
  const throwing = new Proxy({}, { get: () => () => { touched += 1; throw new Error('transport touched'); } });
  const control = conditionalGetter({ repo: 'o/r', env: {}, dir: scratchDir('ct-ghc-cg-agent-'), agent: agentClient({ transport: throwing, env: {}, spawn: recordingSpawn().spawn, lstatType: () => 'socket' }) });
  assert.equal(await control.getAsync(ISSUE, fakeRun([issueOk]).run), '{"n":1}');
  assert.ok(touched > 0, 'control: a getter with an agent does reach the transport');
  touched = 0;
  const off = conditionalGetter({ repo: 'o/r', env: {}, dir: scratchDir('ct-ghc-cg-agent-'), agent: false });
  assert.equal(await off.getAsync(ISSUE, fakeRun([issueOk]).run), '{"n":1}');
  assert.equal(off.get(ISSUE, fakeRun([() => { throw notModified('"i"'); }]).run), '{"n":1}');
  assert.equal(touched, 0);
});

// The default client, not only an injected one: with a real agent socket in the getter's env, an
// omitted `agent` asks it (control), and `agent: false` never does.
test('AC8.1 (getter half): agent:false never asks the machine\'s agent the default client would reach', { skip: process.platform === 'win32' && !WIN32_SOCKET_REACH, timeout: 15000 }, async (t) => {
  const agent = await startAgent({ dir: tempDir(), onAsk: () => ({ ack: true, answer: W.readAnswerHub }) });
  t.after(() => agent.close());
  // The default client's 200 ms ack bound can pass on a loaded machine (the read then goes to run),
  // so the control waits for the server to record the ask rather than asserting the hub body.
  const asked = async (n) => {
    for (let i = 0; i < 100 && agent.asks.length < n; i += 1) await new Promise((r) => setTimeout(r, 20));
    return agent.asks.length;
  };
  const asDefault = conditionalGetter({ repo: 'o/r', env: agent.env, dir: scratchDir('ct-ghc-cg-agent-') });
  await asDefault.getAsync(ISSUE, fakeRun([issueOk]).run);
  assert.equal(await asked(1), 1, 'control: the default client reaches the socket in env');
  const off = conditionalGetter({ repo: 'o/r', env: agent.env, dir: scratchDir('ct-ghc-cg-agent-'), agent: false });
  assert.equal(await off.getAsync(ISSUE, fakeRun([issueOk]).run), '{"n":1}');
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(agent.asks.length, 1);
});

test('a caller\'s source is asked first, and the agent only when no source was passed', async () => {
  const { agent, asks } = asyncAgent(W.readAnswerHub);
  const g = conditionalGetter({ repo: 'o/r', env: {}, dir: scratchDir('ct-ghc-cg-agent-'), agent, source: { get: () => ({ status: 'miss' }) } });
  assert.equal(await g.getAsync(ISSUE, fakeRun([issueOk]).run), '{"n":1}');
  assert.equal(asks.length, 0);
});

test('a plain path (graphql, rate_limit, cache off) never asks the agent', async () => {
  const { agent, asks } = asyncAgent(W.readAnswerHub);
  const { g } = agentGetter(agent);
  assert.equal(await g.getAsync('rate_limit', async () => 'raw'), 'raw');
  assert.equal(g.get('graphql', () => 'raw'), 'raw');
  assert.equal(asks.length, 0);
});

test('getDetailed: a hub answer carries from hub and the answer\'s commit, checkedAt, changedAt; GitHub and a plain path carry from github and nulls', async () => {
  const hubAnswer = { ...W.readAnswerHub, commit: '2dad666bbee3b9d86aceff21cc3ab970f41bf432' };
  const hub = agentGetter(asyncAgent(hubAnswer).agent).g;
  assert.deepEqual(await hub.getDetailed(ISSUE, fakeRun([]).run), {
    body: hubAnswer.body, from: 'hub', commit: hubAnswer.commit, checkedAt: hubAnswer.checkedAt, changedAt: hubAnswer.changedAt,
  });
  const github = agentGetter(asyncAgent(W.readAnswerGoAhead).agent).g;
  assert.deepEqual(await github.getDetailed(ISSUE, fakeRun([issueOk]).run), {
    body: '{"n":1}', from: 'github', commit: null, checkedAt: null, changedAt: null,
  });
  assert.deepEqual(await github.getDetailed('rate_limit', async () => 'raw'), {
    body: 'raw', from: 'github', commit: null, checkedAt: null, changedAt: null,
  });
});

// A hub answer has no ETag check against the resource gh calls, so a cwd read asks the agent only when gh's base
// repository is provably the origin the ask's url names. Each clone is a scratch repo with an origin, plus `extra`
// remotes ([name, url]) and `config` ([key, value]) entries.
function cwdClone({ extra = [], config = [] } = {}) {
  const cwd = scratchDir('ct-ghc-cg-clone-');
  const git = (...args) => execFileSync('git', ['-C', cwd, ...args], { stdio: 'ignore' });
  execFileSync('git', ['init', '-q', cwd], { stdio: 'ignore' });
  git('remote', 'add', 'origin', 'https://github.com/o/r.git');
  for (const [name, url] of extra) git('remote', 'add', name, url);
  for (const [k, v] of config) git('config', k, v);
  return cwd;
}
const CLONE_ENV = { ...process.env, GH_REPO: '', GH_HOST: '' };

// Reads once on each path; -> how many asks reached the transport.
async function cwdAsks(extraGetter, cwd) {
  const { agent, asks } = asyncAgent(W.readAnswerHub);
  const g = conditionalGetter({ cwd, env: CLONE_ENV, dir: scratchDir('ct-ghc-cg-agent-'), agent, ...extraGetter });
  const a = fakeRun([issueOk]);
  const asyncBody = await g.getAsync(ISSUE, a.run);
  const sync = syncAgent(W.readAnswerHub);
  const s = conditionalGetter({ cwd, env: CLONE_ENV, dir: scratchDir('ct-ghc-cg-agent-'), agent: sync.agent, ...extraGetter });
  const b = fakeRun([issueOk]);
  const syncBody = s.get(ISSUE, b.run);
  return { asks: asks.length + sync.asks.length, runs: a.calls.length + b.calls.length, reports: sync.reports.length, asyncBody, syncBody };
}

test('a cwd read in a clone with an upstream remote (no gh-resolved) never asks the agent and reads via run, with no report', async () => {
  const r = await cwdAsks({}, cwdClone({ extra: [['upstream', 'https://github.com/canon/r.git']] }));
  assert.deepEqual(r, { asks: 0, runs: 2, reports: 0, asyncBody: '{"n":1}', syncBody: '{"n":1}' });
  const github = await cwdAsks({}, cwdClone({ extra: [['github', 'https://github.com/canon/r.git']] }));
  assert.equal(github.asks, 0);
  assert.equal(github.runs, 2);
});

test('a cwd read with gh-resolved on a remote other than origin never asks the agent', async () => {
  const cwd = cwdClone({ extra: [['fork2', 'https://github.com/canon/r.git']], config: [['remote.fork2.gh-resolved', 'base']] });
  const r = await cwdAsks({}, cwd);
  assert.equal(r.asks, 0);
  assert.equal(r.runs, 2);
});

test('a cwd read asks the agent when origin is the only remote, or carries gh-resolved beside an upstream', async () => {
  const only = await cwdAsks({}, cwdClone());
  assert.deepEqual(only, { asks: 2, runs: 0, reports: 0, asyncBody: W.readAnswerHub.body, syncBody: W.readAnswerHub.body });
  const resolved = cwdClone({ extra: [['upstream', 'https://github.com/canon/r.git']], config: [['remote.origin.gh-resolved', 'base']] });
  const r = await cwdAsks({}, resolved);
  assert.equal(r.asks, 2);
  assert.equal(r.runs, 0);
});

test('a cwd read whose remote configuration cannot be read (git failure) never asks the agent', async () => {
  const r = await cwdAsks({ readRemotes: () => null }, cwdClone());
  assert.equal(r.asks, 0);
  assert.equal(r.runs, 2);
});

test('an explicit repo is still asked in a clone with an upstream remote', async () => {
  const r = await cwdAsks({ repo: 'o/r' }, cwdClone({ extra: [['upstream', 'https://github.com/canon/r.git']] }));
  assert.equal(r.asks, 2);
  assert.equal(r.runs, 0);
});

// getDetailedSync (#6729): the sync twin of getDetailed, which get is now the body of.
const SYNC_SHA = '2dad666bbee3b9d86aceff21cc3ab970f41bf432';

test('getDetailedSync: a hub answer carries from hub and the answer\'s commit, checkedAt, changedAt', () => {
  const hubAnswer = { ...W.readAnswerHub, commit: SYNC_SHA, checkedAt: '2026-12-06T09:14:00Z', changedAt: '2026-12-06T09:10:00Z' };
  const { g } = agentGetter(syncAgent(hubAnswer).agent);
  const { run, calls } = fakeRun([]);
  assert.deepEqual(g.getDetailedSync(ISSUE, run),
    { body: hubAnswer.body, from: 'hub', commit: SYNC_SHA, checkedAt: '2026-12-06T09:14:00Z', changedAt: '2026-12-06T09:10:00Z' });
  assert.equal(calls.length, 0);
});

test('getDetailedSync: a GitHub answer and a plain path carry from github and nulls', () => {
  const { g } = agentGetter(syncAgent(W.readAnswerGoAhead).agent);
  assert.deepEqual(g.getDetailedSync(ISSUE, fakeRun([issueOk]).run),
    { body: '{"n":1}', from: 'github', commit: null, checkedAt: null, changedAt: null });
  assert.deepEqual(g.getDetailedSync('rate_limit', () => 'raw'),
    { body: 'raw', from: 'github', commit: null, checkedAt: null, changedAt: null });
});

test('get returns exactly the body getDetailedSync returns, for a hub and a GitHub answer', () => {
  const hubAnswer = { ...W.readAnswerHub, commit: SYNC_SHA };
  const hub = agentGetter(syncAgent(hubAnswer).agent).g;
  assert.equal(hub.get(ISSUE, fakeRun([]).run), hubAnswer.body);
  assert.equal(hub.get(ISSUE, fakeRun([]).run), hub.getDetailedSync(ISSUE, fakeRun([]).run).body);
  const gh = agentGetter(syncAgent(W.readAnswerGoAhead).agent).g;
  assert.equal(gh.get(ISSUE, fakeRun([issueOk]).run), '{"n":1}');
  const other = agentGetter(syncAgent(W.readAnswerGoAhead).agent).g;
  assert.equal(other.getDetailedSync(ISSUE, fakeRun([issueOk]).run).body, '{"n":1}');
});

test('getDetailedSync passes fresh to the ask', () => {
  const fresh = syncAgent(W.readAnswerHub);
  agentGetter(fresh.agent).g.getDetailedSync(ISSUE, fakeRun([]).run, { fresh: true });
  assert.equal(fresh.asks[0].fresh, true);
  const stale = syncAgent(W.readAnswerHub);
  agentGetter(stale.agent).g.getDetailedSync(ISSUE, fakeRun([]).run);
  assert.equal(stale.asks[0].fresh, false);
});
