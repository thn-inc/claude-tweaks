#!/usr/bin/env node
'use strict';
// tools/lane-probes/hook-log.js — #6853: throwaway PreToolUse/PostToolUse probe hook. Reads the hook
// payload from stdin and appends JSONL to $LANE_PROBE_LOG: {t, phase: 'start', ev, id, cmd, timeout,
// agent, agentType, ppid} (PostToolUse adds duration, interrupted); a PreToolUse then appends the same
// line with phase 'end' on every firing, PostToolUse included (a PreToolUse cmd containing SLOWMARK
// sleeps 20 s first). LANE_PROBE_CLAIM=1 makes a PreToolUse also spawn shell-claim.js detached; when
// CLAUDE_PID or the command is missing it logs a shell-claim line with shellPid null and an error instead. No LANE_PROBE_LOG = do nothing.
// Prints nothing on stdout or stderr and exits 0 on every path, errors included.

const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');

function build(p) {
  const input = p.tool_input || {};
  const resp = p.tool_response || {};
  const line = {
    t: Date.now(),
    phase: 'start',
    ev: p.hook_event_name,
    id: p.tool_use_id,
    cmd: input.command,
    agent: p.agent_id || null,
    ppid: process.ppid,
  };
  if (input.timeout !== undefined) line.timeout = input.timeout;
  if (p.agent_type !== undefined) line.agentType = p.agent_type;
  if (p.hook_event_name === 'PostToolUse') {
    const d = p.duration_ms !== undefined ? p.duration_ms : resp.duration_ms;
    if (d !== undefined) line.duration = d;
    if (resp.interrupted !== undefined) line.interrupted = resp.interrupted;
  }
  return line;
}

async function main(deps) {
  const log = deps.env.LANE_PROBE_LOG;
  if (!log) return;
  let raw = '';
  for await (const c of deps.stdin) raw += c;
  const p = JSON.parse(raw);
  if (!p || typeof p !== 'object') return;
  const append = (l) => fs.appendFileSync(log, JSON.stringify(l) + '\n');
  const line = build(p);
  append(line);
  if (p.hook_event_name === 'PreToolUse' && deps.env.LANE_PROBE_CLAIM === '1') {
    if (!deps.env.CLAUDE_PID || typeof line.cmd !== 'string') {
      append({ t: Date.now(), ev: 'shell-claim', callId: line.id, shellPid: null, error: deps.env.CLAUDE_PID ? 'no command' : 'no CLAUDE_PID' });
    } else {
      try {
        const child = spawn(process.execPath, [
          path.join(__dirname, 'shell-claim.js'),
          '--session', String(deps.env.CLAUDE_PID),
          '--call', String(line.id),
          '--text', String(line.cmd),
          '--log', log,
          '--claim-dir', path.join(path.dirname(log), 'claims'),
        ], { detached: true, stdio: 'ignore' });
        child.on('error', () => {});
        child.unref();
      } catch (_) { /* swallowed */ }
    }
  }
  if (p.hook_event_name === 'PreToolUse' && typeof line.cmd === 'string' && line.cmd.includes('SLOWMARK')) await new Promise((r) => setTimeout(r, 20000));
  append({ ...line, t: Date.now(), phase: 'end' });
}

// Always resolves 0: every error is swallowed and nothing is printed.
function run(deps = {}) {
  return main({ env: process.env, stdin: process.stdin, ...deps }).catch(() => {}).then(() => 0);
}

module.exports = { run, build };

if (require.main === module) {
  run().then((c) => { process.exitCode = c; });
}
