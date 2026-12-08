// bin/lib/hooks/permission-denied.js — PermissionDenied (#6630). Auto mode's classifier denied a tool
// call. When the denied call is a routed test run — a Bash command running `ct-test-run -- ` at a command position, or one
// the test-route decision would route as typed — routing turns off for the session in the test-route
// file (permanent; nothing turns it on again), the payload's reason is kept as deniedReason, and the
// agent is told once (on the on -> off transition) to type the command again. Any other denial changes
// nothing and prints nothing. The event fires only in auto mode, so a payload with no permission_mode
// is read as auto. Never breaks a session.
'use strict';
const ctxLib = require('./context');

const DENIED_LINE = 'claude-tweaks: auto mode denied a routed test run (ct-test-run), so test runs are not routed in this session. Type the command again.';
const REASON_MAX = 200;

function isRouted(ctx, input, session, deps) {
  const command = input.tool_input && input.tool_input.command;
  if (typeof command !== 'string') return false;
  const testRoute = require('./test-route');
  if (testRoute.runsTestRun(command, { cwd: input.cwd, routed: true })) return true;
  const decideFn = deps.decide || testRoute.decide;
  const payload = { ...input, permission_mode: input.permission_mode || 'auto' };
  const platform = typeof deps.platform === 'string' ? deps.platform : process.platform;
  const result = decideFn(payload, { env: ctx.env, homeDir: ctx.homeDir, session, platform });
  return !!result && result.action === 'route';
}

function run(ctx, deps = {}) {
  ctxLib.requireEnv(ctx);
  try {
    const input = (ctx && ctx.input) || {};
    if (input.tool_name !== 'Bash') return {};
    const { readSession, turnRoutingOff } = require('./test-route-session');
    const sid = input.session_id;
    const session = readSession(sid, ctx.env);
    if (session && session.routing === 'off') return {};
    if (!isRouted(ctx, input, session, deps)) return {};
    const patch = { v: 1, reason: 'denied' };
    if (typeof input.reason === 'string') patch.deniedReason = input.reason.slice(0, REASON_MAX);
    // Only the handler whose exclusive create of the off marker succeeded prints the line.
    if (!turnRoutingOff(sid, ctx.env, patch)) return {};
    // retry: true lets the agent re-issue the denied call. Routing is already off for the session (the
    // marker above), so the re-issued call is left as typed, never rewritten to ct-test-run again, and
    // runs as the agent typed it.
    return { exit: 0, json: { systemMessage: DENIED_LINE, hookSpecificOutput: { hookEventName: 'PermissionDenied', retry: true } } };
  } catch { /* never break a session over bookkeeping */ }
  return {};
}

module.exports = { run, DENIED_LINE };
