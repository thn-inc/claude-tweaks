// plugin/bin/lib/gh-cache/agent-transport.js — the GitHub read gate's socket transport (#6727).
// One Unix-domain-socket connection per message to the machine's agent (cc-router) at
// {XDG_CONFIG_HOME or ~/.config}/cc/github-gate.sock. The wire is owned by
// thn-inc/terminal-config#574 and pinned by tests/fixtures/github-read-wire.json:
//   ask:    the caller writes one JSON line; the agent replies `{"acknowledged":true}` then,
//           later, one answer line. `acknowledged` resolves on the first, `answer` on the second.
//   report: the caller writes one JSON line and the agent closes; no reply.
// No timers live here: the client (agent-ask.js) owns every timeout. Failures carry a `code`
// the client tells apart: NO_GATE (the connect itself failed: no agent), BAD_LINE (a line that
// is not the expected JSON), CLOSED (the agent closed or errored after connecting).
// CT_GITHUB_GATE=off yields a null transport (tools/run-tests.js sets it for every test file).
'use strict';
const net = require('net');
const os = require('os');
const path = require('path');

const MAX_LINE_CHARS = 4 * 1024 * 1024;

function socketPath({ env = {}, platform = process.platform, homedir = os.homedir } = {}) {
  const p = platform === 'win32' ? path.win32 : path.posix;
  const base = env.XDG_CONFIG_HOME || p.join(homedir(), '.config');
  return p.join(base, 'cc', 'github-gate.sock');
}

function failure(code, message) {
  const err = new Error(message);
  err.code = code;
  return err;
}

// Opens one connection and writes `message` as one line. `onLine(index, parsed)` runs per
// received line; `fail(err)` fires once on the first failure.
function connect(netMod, file, message, { onLine, onFail, onEnd }) {
  let connected = false;
  let buf = '';
  let index = 0;
  let failed = false;
  const fail = (err) => { if (!failed) { failed = true; onFail(err); } };
  const sock = netMod.createConnection(file);
  sock.setEncoding('utf8');
  sock.on('connect', () => {
    connected = true;
    sock.write(JSON.stringify(message) + '\n');
  });
  sock.on('data', (chunk) => {
    buf += chunk;
    // The 4 MB cap counts characters (UTF-16 units) across the whole unterminated buffer.
    if (buf.length > MAX_LINE_CHARS + 1) {
      fail(failure('BAD_LINE', 'agent line exceeds the 4 MB limit'));
      sock.destroy();
      return;
    }
    let nl;
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl);
      buf = buf.slice(nl + 1);
      let parsed;
      try { parsed = JSON.parse(line); } catch {
        fail(failure('BAD_LINE', 'agent line is not JSON'));
        sock.destroy();
        return;
      }
      if (onLine(index++, parsed) === false) { sock.destroy(); return; }
    }
  });
  sock.on('error', (err) => {
    fail(failure(connected ? 'CLOSED' : 'NO_GATE', `${connected ? 'agent connection failed' : 'no agent at the socket'}: ${err.code || err.message}`));
  });
  sock.on('close', () => {
    // Defensive: a failed connect always emits 'error' first, so this branch is not normally reached.
    if (!connected) fail(failure('NO_GATE', 'no agent at the socket'));
    else if (onEnd) onEnd(fail);
  });
  return sock;
}

// Marks a promise handled without changing what an awaiter sees.
function handled(p) { p.catch(() => {}); return p; }

// The home a socket path falls back to without XDG_CONFIG_HOME: env.HOME, else the caller's `homedir` (the hook
// context's ctx.homeDir), else os.homedir().
function homeFor(env, homedir) {
  return () => env.HOME || (typeof homedir === 'function' ? homedir() : os.homedir());
}

function defaultTransport({ env = process.env, platform = process.platform, net: netMod = net, homedir } = {}) {
  if (env.CT_GITHUB_GATE === 'off') return null;
  const file = socketPath({ env, platform, homedir: homeFor(env, homedir) });
  return {
    ask(message) {
      let resolveAck, rejectAck, resolveAnswer, rejectAnswer;
      const acknowledged = new Promise((res, rej) => { resolveAck = res; rejectAck = rej; });
      const answer = new Promise((res, rej) => { resolveAnswer = res; rejectAnswer = rej; });
      let acked = false;
      let answered = false;
      handled(acknowledged);
      handled(answer);
      const sock = connect(netMod, file, message, {
        onLine(i, parsed) {
          if (i === 0) {
            if (!parsed || parsed.acknowledged !== true) {
              const err = failure('BAD_LINE', 'first agent line is not an acknowledgement');
              rejectAck(err); rejectAnswer(err);
              return false;
            }
            acked = true;
            resolveAck();
            return true;
          }
          answered = true;
          resolveAnswer(parsed);
          return false;
        },
        onFail(err) { rejectAck(err); rejectAnswer(err); },
        onEnd(fail) {
          if (!answered) fail(failure('CLOSED', acked ? 'agent closed before the answer' : 'agent closed before the acknowledgement'));
        },
      });
      // close() drops the connection (a client that gave up on its timeout). Both promises are
      // already marked handled, so a late rejection is never unhandled; awaiters still see it.
      return { acknowledged, answer, close() { sock.destroy(); } };
    },
    report(message) {
      let sock;
      const sent = new Promise((resolve, reject) => {
        sock = connect(netMod, file, message, {
          onLine() { return true; },
          onFail: reject,
          onEnd() { resolve(); },
        });
      });
      // close() lets a caller that bounds its wait drop an agent that never closes (agent-ask.js).
      sent.close = () => sock.destroy();
      return sent;
    },
  };
}

module.exports = { socketPath, defaultTransport, homeFor };
