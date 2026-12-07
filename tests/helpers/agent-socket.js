'use strict';
// A fake machine agent (cc-router) for the GitHub read gate's tests (#6727): a Unix-domain
// socket server at {dir}/cc/github-gate.sock speaking the one-line wire the fixture
// tests/fixtures/github-read-wire.json pins. A message with a `reason` is a report (no reply);
// anything else is an ask, answered by onAsk's verdict.
//
// macOS limits a socket path to 104 bytes (docs/hooks.md): keep `dir` short (tempDir() below).
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');
const { wireFixture } = require('./gh-cache');

// Whether the round-trip tests run on win32. False because the windows-latest runner's listen on the socket path was
// refused (EACCES), so reach is unmeasured; see docs/hooks.md, "Measured: hook holds and socket reach".
const WIN32_SOCKET_REACH = false;

const MAX_SOCKET_PATH_BYTES = 103;

// A short dir for a socket. tools/run-tests.js points TMPDIR at a long per-run directory, so the
// system temp dir is tried only when the socket path fits under it, then /tmp (win32 never binds one
// here: its round-trip tests are skipped while WIN32_SOCKET_REACH is false). A sandbox can refuse
// /tmp too (#6781): then there is no socket dir, and the reason says why instead of a throw.
// Returns { dir, reason }: one of them null. The parameters exist for tests; defaults are the real ones.
function socketDir({ tmpdir = os.tmpdir(), fallback = '/tmp', mkdtemp = fs.mkdtempSync, platform = process.platform } = {}) {
  const room = MAX_SOCKET_PATH_BYTES - Buffer.byteLength('/gg-XXXXXX/cc/github-gate.sock');
  const fits = platform === 'win32' || Buffer.byteLength(tmpdir) <= room;
  const candidates = platform === 'win32' ? [tmpdir] : fits ? [tmpdir, fallback] : [fallback];
  const refused = [];
  for (const base of candidates) {
    try {
      return { dir: mkdtemp(path.join(base, 'gg-')), reason: null };
    } catch (e) {
      refused.push(`${base} (${e.code || e.message})`);
    }
  }
  const tooLong = fits ? '' : `the temp dir ${tmpdir} is too long for a ${MAX_SOCKET_PATH_BYTES}-byte socket path; `;
  return { dir: null, reason: `no socket directory here: ${tooLong}mkdtemp refused in ${refused.join(', ')}` };
}

// The dir, or null when there is none (socketDirReason() says why). close() removes it.
function tempDir(opts) {
  return socketDir(opts).dir;
}

// False when a socket dir can be made here, else the reason: a test that needs one passes it as
// { skip: reason }. False, not null: node:test skips a test whose skip option is null. The default
// probe runs once per process and leaves nothing behind.
let defaultReason;
function socketDirReason(opts) {
  if (!opts && defaultReason !== undefined) return defaultReason;
  const { dir, reason } = socketDir(opts);
  if (dir) fs.rmSync(dir, { recursive: true, force: true });
  if (!opts) defaultReason = reason || false;
  return reason || false;
}

// onAsk(ask) -> 'silent' | 'ack-only' | 'garbage' | 'close' | { ack: true, answer: object }
//   | { firstLine: object } (that object as the first line instead of the acknowledgement)
//   | { oneWrite: object } (acknowledgement and answer lines in a single write)
//   | { chunks: string[] } (the answer line written in pieces after the acknowledgement)
async function startAgent({ dir, onAsk = () => 'silent', onReport = () => {} }) {
  const sockPath = path.join(dir, 'cc', 'github-gate.sock');
  if (Buffer.byteLength(sockPath) > MAX_SOCKET_PATH_BYTES) {
    throw new Error(`socket path is ${Buffer.byteLength(sockPath)} bytes, over the ${MAX_SOCKET_PATH_BYTES}-byte Unix-socket limit: use a shorter dir (${sockPath})`);
  }
  fs.mkdirSync(path.dirname(sockPath), { recursive: true });
  const asks = [];
  const reports = [];
  const sockets = new Set();
  const connectionsClosed = { count: 0 };
  const server = net.createServer((sock) => {
    sockets.add(sock);
    sock.on('close', () => { sockets.delete(sock); connectionsClosed.count += 1; });
    sock.on('error', () => {});
    let buf = '';
    let handled = false;
    sock.on('data', (d) => {
      buf += d.toString('utf8');
      const nl = buf.indexOf('\n');
      if (nl < 0 || handled) return;
      handled = true;
      const message = JSON.parse(buf.slice(0, nl));
      if (message.reason !== undefined) {
        reports.push(message);
        onReport(message);
        sock.end();
        return;
      }
      asks.push(message);
      const verdict = onAsk(message);
      if (verdict === 'silent') return;
      if (verdict === 'close') { sock.destroy(); return; }
      if (verdict === 'garbage') { sock.write('not json\n'); return; }
      if (verdict.firstLine) { sock.write(JSON.stringify(verdict.firstLine) + '\n'); return; }
      const ackLine = JSON.stringify(wireFixture().readAcknowledged) + '\n';
      if (verdict.oneWrite) { sock.write(ackLine + JSON.stringify(verdict.oneWrite) + '\n'); return; }
      sock.write(ackLine);
      if (verdict === 'ack-only') return;
      if (verdict.chunks) {
        let i = 0;
        const next = () => {
          if (i >= verdict.chunks.length || sock.destroyed) return;
          sock.write(verdict.chunks[i++]);
          setTimeout(next, 5);
        };
        next();
        return;
      }
      sock.write(JSON.stringify(verdict.answer) + '\n');
    });
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(sockPath, resolve);
  });
  return {
    path: sockPath,
    env: { XDG_CONFIG_HOME: dir },
    asks,
    reports,
    connectionsClosed,
    async close() {
      for (const s of sockets) s.destroy();
      await new Promise((resolve) => server.close(resolve));
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

// The same fake agent in a child process, for a caller that blocks this process while it waits on
// the agent (askSync's spawnSync, a real `node hooks.js` child): an in-process server could not
// answer until the wait was over. `verdict` is what onAsk returns for every ask ('silent',
// 'garbage', { ack: true, answer }, …). The child prints one `{"ready":true}` line, then one
// `{"ask":…}` or `{"report":…}` line per message; asks and reports fill as those lines arrive.
// close() kills that child by its own pid and removes `dir`.
async function startAgentProcess({ dir, verdict = 'silent' }) {
  const { spawn } = require('child_process');
  const child = spawn(process.execPath, [__filename, '--serve', dir, JSON.stringify(verdict)], {
    stdio: ['ignore', 'pipe', 'inherit'],
    windowsHide: true,
  });
  const asks = [];
  const reports = [];
  let buf = '';
  await new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('exit', (code) => reject(new Error(`agent process exited early (code ${code})`)));
    child.stdout.on('data', (d) => {
      buf += d.toString('utf8');
      let nl;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = JSON.parse(buf.slice(0, nl));
        buf = buf.slice(nl + 1);
        if (line.ready) resolve();
        else if (line.ask) asks.push(line.ask);
        else if (line.report) reports.push(line.report);
      }
    });
  });
  child.removeAllListeners('exit');
  return {
    path: path.join(dir, 'cc', 'github-gate.sock'),
    env: { XDG_CONFIG_HOME: dir },
    asks,
    reports,
    async close() {
      if (child.exitCode === null && child.signalCode === null) {
        const gone = new Promise((resolve) => child.once('exit', resolve));
        child.kill();
        await gone;
      }
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

module.exports = { startAgent, startAgentProcess, tempDir, socketDirReason, WIN32_SOCKET_REACH, MAX_SOCKET_PATH_BYTES };

if (require.main === module && process.argv[2] === '--serve') {
  const verdict = JSON.parse(process.argv[4]);
  const say = (obj) => process.stdout.write(JSON.stringify(obj) + '\n');
  startAgent({ dir: process.argv[3], onAsk: (ask) => { say({ ask }); return verdict; }, onReport: (report) => say({ report }) })
    .then(() => say({ ready: true }));
}
