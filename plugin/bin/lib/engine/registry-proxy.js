'use strict';

// #6478: the host allow list for the engine's install sandbox. Seatbelt filters network only by address and
// port, not by host name, so the sandbox may reach this proxy's loopback port and nothing else, and the list of
// hosts lives here. The proxy tunnels `CONNECT registry.npmjs.org:443` and nothing else: the target string is
// matched exactly (another host, another port, an IP literal, a different letter case or a trailing dot all
// fail), and every refused CONNECT and every plain HTTP request is answered 403 and closed. A refused name is
// never resolved or connected to — `connect` is only called for an admitted target. node:http and node:net
// only: this directory's only child_process user is worker.js.

const http = require('node:http');
const net = require('node:net');

const REGISTRY_TARGETS = Object.freeze(['registry.npmjs.org:443']);

const REFUSED = 'HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n';

function splitTarget(target) {
  const at = target.lastIndexOf(':');
  return { host: target.slice(0, at), port: Number(target.slice(at + 1)) };
}

async function startRegistryProxy({ allowed = REGISTRY_TARGETS, connect = net.connect } = {}) {
  const seen = [];
  const sockets = new Set();
  const track = (s) => { sockets.add(s); s.on('close', () => sockets.delete(s)); };

  const server = http.createServer((req, res) => {
    seen.push({ target: req.url, how: 'http', admitted: false });
    res.writeHead(403, { Connection: 'close', 'Content-Length': '0' });
    res.end();
  });
  server.on('connection', track);

  server.on('connect', (req, clientSocket, head) => {
    const target = req.url;
    const admitted = allowed.includes(target);
    seen.push({ target, how: 'CONNECT', admitted });
    clientSocket.on('error', () => {});
    if (!admitted) { clientSocket.end(REFUSED); return; }
    const { host, port } = splitTarget(target);
    const upstream = connect(port, host);
    track(upstream);
    let opened = false;
    upstream.on('error', () => {
      upstream.destroy();
      // Before the tunnel opens the client is told, and end() closes it once that is written: destroying it here could cut the 502 off.
      if (!opened) clientSocket.end('HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
      else clientSocket.destroy();
    });
    clientSocket.on('close', () => upstream.destroy());
    upstream.on('close', () => { if (opened) clientSocket.destroy(); });
    upstream.once('connect', () => {
      opened = true;
      clientSocket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      if (head && head.length) upstream.write(head);
      upstream.pipe(clientSocket);
      clientSocket.pipe(upstream);
    });
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.off('error', reject);
      resolve();
    });
  });
  // A later error of the listening server (an accept that fails, EMFILE for one) must not become an uncaught exception that
  // takes the engine down; the connection that met it is lost and the install it served fails on its own terms.
  server.on('error', () => {});
  const { port } = server.address();

  let closing = null;
  const close = () => {
    if (!closing) {
      closing = new Promise((resolve) => server.close(() => resolve()));
      for (const s of sockets) s.destroy();
    }
    return closing;
  };

  return { port, url: `http://127.0.0.1:${port}`, seen: () => seen.slice(), close };
}

module.exports = { REGISTRY_TARGETS, startRegistryProxy };
