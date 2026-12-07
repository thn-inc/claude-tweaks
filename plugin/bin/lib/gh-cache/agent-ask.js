// plugin/bin/lib/gh-cache/agent-ask.js — the GitHub read gate's client (#6727).
// Asks the machine's agent (cc-router) before a GitHub read and tells "no agent" (NO_GATE) from
// "an agent that did not answer in time or answered garbage" (NO_ANSWER): both fall through to a
// direct read, but only NO_ANSWER is worth a directReadReport. Wire shapes are pinned by
// tests/fixtures/github-read-wire.json. This module owns every timeout; the transport has none.
// askSync runs the ask in a child process (agent-ask-child.js) so a synchronous caller (the
// PreToolUse hook, a sync getter) can wait; the child starts the ack clock when it writes the ask.
'use strict';
const path = require('path');
const childProcess = require('child_process');
const { defaultTransport, socketPath, homeFor } = require('./agent-transport');
const { lstatType: realLstatType } = require('../path-guard');

const NO_GATE = 'NO_GATE';
const NO_ANSWER = 'NO_ANSWER';
// The bounds' basis: ACK_MS is the wire's 200 ms acknowledgement window; the agent answers within 3 s, so
// ANSWER_MS 5 s leaves a margin; askBound is the spec's "2 000 ms plus ackMs plus answerMs" child kill bound
// (the 2 000 ms is startup slack for a Node cold start). gh-read-gate.js budgets each typed read against
// askBound under MAX_HOOK_HOLD_MS.
const ACK_MS = 200;
const ANSWER_MS = 5000;
// askSync's worst case: its child is killed this long after the spawn (startup slack plus both waits).
const askBound = (ackMs, answerMs) => 2000 + ackMs + answerMs;
const ASK_BOUND_MS = askBound(ACK_MS, ANSWER_MS);
const CHILD = path.join(__dirname, 'agent-ask-child.js');

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

function isAnswer(obj) {
  if (!isObject(obj)) return false;
  if (obj.answer === 'hub') return typeof obj.status === 'number' && typeof obj.body === 'string';
  if (obj.answer === 'go_ahead') return typeof obj.delayMs === 'number' && Number.isFinite(obj.delayMs) && obj.delayMs >= 0;
  if (obj.answer === 'refused') return typeof obj.text === 'string';
  return false;
}

// A timer that never keeps the process alive.
function defaultTimer(ms) {
  return new Promise((resolve) => { setTimeout(resolve, ms).unref(); });
}

const TIMED_OUT = Symbol('timed-out');

// Resolves the answer object, NO_GATE (no agent at the socket) or NO_ANSWER (anything else).
async function askAgent(ask, { transport, ackMs = ACK_MS, answerMs = ANSWER_MS, timer = defaultTimer } = {}) {
  if (!transport) return NO_GATE;
  let handle;
  try {
    handle = transport.ask(ask);
  } catch {
    return NO_ANSWER;
  }
  try {
    try {
      const acked = await Promise.race([handle.acknowledged.then(() => true), timer(ackMs).then(() => TIMED_OUT)]);
      if (acked === TIMED_OUT) return NO_ANSWER;
    } catch (err) {
      return err && err.code === NO_GATE ? NO_GATE : NO_ANSWER;
    }
    try {
      const answer = await Promise.race([handle.answer, timer(answerMs).then(() => TIMED_OUT)]);
      return answer !== TIMED_OUT && isAnswer(answer) ? answer : NO_ANSWER;
    } catch {
      return NO_ANSWER;
    }
  } finally {
    // Whenever we give up (or finish), drop the connection so a silent agent never keeps the process alive.
    try { handle.close(); } catch { /* already closed */ }
  }
}

// Never throws; the wait is bounded by answerMs because the transport's report has no timeout.
async function reportDirectRead(report, { transport, answerMs = ANSWER_MS, timer = defaultTimer } = {}) {
  if (!transport) return undefined;
  let sent;
  try {
    sent = transport.report(report);
    if (sent && typeof sent.catch === 'function') sent.catch(() => {});
    await Promise.race([sent, timer(answerMs)]);
  } catch { /* a report is best effort */ }
  try { if (sent && typeof sent.close === 'function') sent.close(); } catch { /* already closed */ }
  return undefined;
}

// `watch` is sent only as true (the wire's readAskWatch): an ask without it is not a watch.
function buildAsk({ url, api, origin, fresh, session, detail, watch }) {
  const ask = { url, api, origin, fresh, session };
  if (watch === true) ask.watch = true;
  if (detail !== undefined) ask.detail = detail;
  return ask;
}

function parseChildStdout(stdout) {
  const text = typeof stdout === 'string' ? stdout.trim() : '';
  if (!text) return NO_ANSWER;
  let parsed;
  try { parsed = JSON.parse(text.split('\n')[0]); } catch { return NO_ANSWER; }
  if (parsed === NO_GATE) return NO_GATE;
  return isAnswer(parsed) ? parsed : NO_ANSWER;
}

// No agent to ask: the gate is off or the socket file is absent. One env read and one lstat, no
// spawn, so a caller (the PreToolUse hook) can skip its own work on a machine with no gate.
// `homedir` (optional function, the hook context's ctx.homeDir) is the home used when env has no HOME.
function gateAbsent({ env, platform = process.platform, lstatType = realLstatType, homedir }) {
  if (env.CT_GITHUB_GATE === 'off') return true;
  const seen = lstatType(socketPath({ env, platform, homedir: homeFor(env, homedir) }));
  return (seen && typeof seen === 'object' ? seen.type : seen) === 'missing';
}

function agentClient({
  env = process.env,
  platform = process.platform,
  transport,
  spawnSync = childProcess.spawnSync,
  spawn = childProcess.spawn,
  execPath = process.execPath,
  ackMs = ACK_MS,
  answerMs = ANSWER_MS,
  lstatType = realLstatType,
  timer = defaultTimer,
  homedir,
} = {}) {
  // The child's own bounds match the parent's kill bound (timeout above is derived from the same values).
  const boundsArgv = ['--ack-ms', String(ackMs), '--answer-ms', String(answerMs)];
  const askBoundMs = askBound(ackMs, answerMs);
  const resolveTransport = () => (transport !== undefined ? transport : defaultTransport({ env, platform, homedir }));
  const noGate = () => gateAbsent({ env, platform, lstatType, homedir });
  // The child finds the socket from its env alone: with no HOME there, it gets the caller's home as HOME.
  const childEnv = () => (env.HOME || typeof homedir !== 'function' ? env : { ...env, HOME: homedir() });
  return {
    // The longest one askSync call can take, for a caller that budgets its asks (the PreToolUse hook).
    askBoundMs,
    ask(ask) {
      // The async ask runs its timeouts on `timer`; the sync child keeps its own clock.
      return askAgent(ask, { transport: resolveTransport(), ackMs, answerMs, timer });
    },
    // `timeoutMs` (optional) is the caller's time left: the child is killed at the smaller of it and askBoundMs. With
    // none left (<= 0) no ask is made and the answer is NO_GATE, so no report claims a silent agent.
    askSync(ask, { timeoutMs } = {}) {
      if (noGate()) return NO_GATE;
      const bound = typeof timeoutMs === 'number' && !Number.isNaN(timeoutMs) ? Math.min(askBoundMs, timeoutMs) : askBoundMs;
      if (bound <= 0) return NO_GATE;
      let res;
      try {
        res = spawnSync(execPath, [CHILD, ...boundsArgv], {
          input: JSON.stringify(ask),
          encoding: 'utf8',
          timeout: bound,
          maxBuffer: 8 * 1024 * 1024,
          windowsHide: true,
          env: childEnv(),
        });
      } catch {
        return NO_ANSWER;
      }
      if (!res || res.error || res.signal) return NO_ANSWER;
      return parseChildStdout(res.stdout);
    },
    reportDetached(report) {
      try {
        if (noGate()) return;
        const child = spawn(execPath, [CHILD, '--report', ...boundsArgv], {
          detached: true,
          stdio: ['pipe', 'ignore', 'ignore'],
          windowsHide: true,
          env: childEnv(),
        });
        child.on('error', () => {});
        child.stdin.on('error', () => {});
        child.stdin.end(JSON.stringify(report));
        child.unref();
      } catch { /* a report is best effort */ }
    },
  };
}

module.exports = { NO_GATE, NO_ANSWER, ASK_BOUND_MS, isAnswer, askAgent, reportDirectRead, buildAsk, gateAbsent, agentClient };
