'use strict';

// #6478: the registry proxy admits one CONNECT target and refuses everything else without resolving it.
// The upstream is a local echo server injected as `connect`, so no test touches the real network.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');
const http = require('node:http');

const { startRegistryProxy, REGISTRY_TARGETS } = require('../../../plugin/bin/lib/engine/registry-proxy.js');

const listen = (server) => new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));

async function withProxy(fn, { failConnect = false } = {}) {
  const echo = net.createServer((s) => { s.on('error', () => {}); s.pipe(s); });
  const echoPort = await listen(echo);
  const calls = [];
  const connect = (...args) => {
    calls.push(args);
    if (failConnect) {
      const s = new net.Socket();
      setImmediate(() => s.destroy(new Error('refused')));
      return s;
    }
    return net.connect(echoPort, '127.0.0.1');
  };
  const proxy = await startRegistryProxy({ connect });
  try {
    await fn(proxy, calls);
  } finally {
    await proxy.close();
    await new Promise((r) => echo.close(r));
  }
}

// Sends a CONNECT and resolves with { status, head, socket } once the response head arrives.
function sendConnect(port, target) {
  return new Promise((resolve, reject) => {
    const s = net.connect(port, '127.0.0.1', () => s.write(`CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\n\r\n`));
    let buf = '';
    s.on('data', (d) => {
      buf += d.toString('latin1');
      const end = buf.indexOf('\r\n\r\n');
      if (end === -1) return;
      s.removeAllListeners('data');
      resolve({ status: Number(buf.split(' ')[1]), rest: buf.slice(end + 4), socket: s });
    });
    s.on('error', reject);
  });
}

const closed = (s) => new Promise((resolve) => { if (s.destroyed) resolve(); else s.on('close', resolve); });

test('REGISTRY_TARGETS is frozen to the one registry target', () => {
  assert.deepEqual([...REGISTRY_TARGETS], ['registry.npmjs.org:443']);
  assert.ok(Object.isFrozen(REGISTRY_TARGETS));
});

test('a CONNECT to registry.npmjs.org:443 is tunnelled and recorded admitted', async () => {
  await withProxy(async (proxy, calls) => {
    assert.equal(proxy.url, `http://127.0.0.1:${proxy.port}`);
    const { status, socket } = await sendConnect(proxy.port, 'registry.npmjs.org:443');
    assert.equal(status, 200);
    const echoed = new Promise((resolve) => socket.once('data', (d) => resolve(d.toString())));
    socket.write('ping');
    assert.equal(await echoed, 'ping');
    socket.destroy();
    // The tunnel is dialled to the admitted target's own port and host, as net.connect(port, host) takes them.
    assert.deepEqual(calls, [[443, 'registry.npmjs.org']]);
    assert.deepEqual(proxy.seen(), [{ target: 'registry.npmjs.org:443', how: 'CONNECT', admitted: true }]);
  });
});

for (const target of ['github.com:443', 'REGISTRY.NPMJS.ORG:443', 'registry.npmjs.org.:443', 'registry.npmjs.org:80', '104.16.0.1:443']) {
  test(`a CONNECT to ${target} is refused with 403 and never connected`, async () => {
    await withProxy(async (proxy, calls) => {
      const { status, socket } = await sendConnect(proxy.port, target);
      assert.equal(status, 403);
      await closed(socket);
      assert.equal(calls.length, 0);
      assert.deepEqual(proxy.seen(), [{ target, how: 'CONNECT', admitted: false }]);
    });
  });
}

test('a plain HTTP request is refused with 403 and never connected', async () => {
  await withProxy(async (proxy, calls) => {
    const status = await new Promise((resolve, reject) => {
      http.get({ host: '127.0.0.1', port: proxy.port, path: 'http://registry.npmjs.org/left-pad', agent: false }, (res) => {
        res.resume();
        resolve(res.statusCode);
      }).on('error', reject);
    });
    assert.equal(status, 403);
    assert.equal(calls.length, 0);
    assert.deepEqual(proxy.seen(), [{ target: 'http://registry.npmjs.org/left-pad', how: 'http', admitted: false }]);
  });
});

test('an upstream connect error answers 502', async () => {
  await withProxy(async (proxy) => {
    const { status, socket } = await sendConnect(proxy.port, 'registry.npmjs.org:443');
    assert.equal(status, 502);
    await closed(socket);
  }, { failConnect: true });
});

test('an upstream connect error answers a whole 502 and then closes the client', async () => {
  // The proxy's side of the client connection is taken as it is made, to see whether the proxy destroyed it itself.
  const make = http.createServer;
  let mine = null;
  http.createServer = (...args) => {
    const server = make(...args);
    server.on('connect', (req, socket) => { mine = socket; });
    return server;
  };
  try {
    await withProxy(async (proxy) => {
      http.createServer = make;
      const { status, rest, socket } = await sendConnect(proxy.port, 'registry.npmjs.org:443');
      assert.equal(status, 502);
      assert.equal(rest, '', 'the head is the whole answer');
      assert.equal(mine.destroyed, false, 'the proxy ends the client connection and leaves its closing to end()');
      await closed(socket);
      await closed(mine);
      assert.deepEqual(proxy.seen(), [{ target: 'registry.npmjs.org:443', how: 'CONNECT', admitted: true }]);
    }, { failConnect: true });
  } finally {
    // A throw before the callback (the proxy or the echo server not starting) must not leave the patch for later tests.
    http.createServer = make;
  }
});

test('an error of the listening server after it started does not escape', async () => {
  // The server is not exposed: take it as it is made.
  const make = http.createServer;
  let server = null;
  http.createServer = (...args) => { server = make(...args); return server; };
  let proxy;
  try {
    proxy = await startRegistryProxy({ connect: () => { throw new Error('unused'); } });
  } finally {
    http.createServer = make;
  }
  try {
    assert.doesNotThrow(() => server.emit('error', Object.assign(new Error('too many open files'), { code: 'EMFILE' })));
    // It still serves.
    const { status, socket } = await sendConnect(proxy.port, 'github.com:443');
    assert.equal(status, 403);
    socket.destroy();
  } finally {
    await proxy.close();
  }
});

test('seen() returns a copy', async () => {
  await withProxy(async (proxy) => {
    proxy.seen().push({ target: 'x' });
    assert.deepEqual(proxy.seen(), []);
  });
});

test('close() stops listening, and a second close() resolves', async () => {
  const proxy = await startRegistryProxy({ connect: () => { throw new Error('unused'); } });
  await proxy.close();
  await assert.rejects(new Promise((resolve, reject) => {
    const s = net.connect(proxy.port, '127.0.0.1', resolve);
    s.on('error', reject);
  }));
  await proxy.close();
});

test('close() destroys an open tunnel', async () => {
  await withProxy(async (proxy) => {
    const { socket } = await sendConnect(proxy.port, 'registry.npmjs.org:443');
    const gone = closed(socket);
    await proxy.close();
    await gone;
  });
});
