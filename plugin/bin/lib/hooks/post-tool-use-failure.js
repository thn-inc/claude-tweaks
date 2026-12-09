// bin/lib/hooks/post-tool-use-failure.js — log tier only (#2783 Deliverable 2).
// Claude Code's own worktree-isolation Bash guard refuses a command in a
// worktree-isolated session or agent ("This session|This agent is isolated in the
// worktree … Refusing to run it|there …"; the text lives in harness-refusal.js,
// which #3819 widened to the agent noun and the worktree-gone template). No PreToolUse/PostToolUse
// consumer sees that refusal; the harness reports it as a PostToolUseFailure whose
// `error` is the full refusal text (measured 2026-10-16 with a headless probe — the
// hooks docs do not state it). Every ordinary non-zero exit fires the same event,
// so only the refusal-text signature counts. The one other failure it reads is a routed test
// run whose `ct-test-run` is not on the session's PATH (#6630): it turns routing off for the
// session in the test-route file (permanent; nothing turns it on again) and prints one line, the
// first time only. Never breaks a session.
'use strict';
const ctxLib = require('./context');

const { HARNESS_ISOLATION_REFUSAL_RE, classifyRefusal } = require('./harness-refusal');
// Defined in the session leaf, where the prefilter reads it too; re-exported here under the same name.
const { TEST_RUN_NOT_FOUND_RE } = require('./test-route-session');
const COMMAND_EXCERPT_CHARS = 200;
const NOT_FOUND_LINE = "claude-tweaks: ct-test-run was not found on this session's PATH, so test runs are not routed in this session. Type the command again.";

// The line to print when this failure turns routing off, else null (no match, already off, or another
// handler's exclusive create of the off marker won: only that one prints).
function routingOffLine(ctx, input) {
  if (typeof input.error !== 'string' || !TEST_RUN_NOT_FOUND_RE.test(input.error)) return null;
  // `error` is the command's whole output, so only a call that ran ct-test-run as a segment's program
  // (the routed rewrite puts it there) counts.
  const { runsTestRun } = require('./test-route');
  if (!runsTestRun(input.tool_input && input.tool_input.command, { cwd: input.cwd })) return null;
  const { readSession, turnRoutingOff } = require('./test-route-session');
  const sid = input.session_id;
  const session = readSession(sid, ctx.env);
  if (session && session.routing === 'off') return null;
  return turnRoutingOff(sid, ctx.env, { v: 1, reason: 'not-found' }) ? NOT_FOUND_LINE : null;
}

function run(ctx) {
  ctxLib.requireEnv(ctx);
  try {
    const input = (ctx && ctx.input) || {};
    if (input.tool_name !== 'Bash') return {};
    // #6858: the lane ends the call's marker and nominates a slow call first, in its own try; lane.js is required lazily.
    try { require('./lane').afterCall({ input, cwd: ctx.cwd, env: ctx.env, homeDir: ctx.homeDir }, { spawn: ctx.spawn }); } catch { /* a lane fault never breaks a call */ }
    const line = routingOffLine(ctx, input);
    if (line) return { exit: 0, json: { hookSpecificOutput: { hookEventName: 'PostToolUseFailure', additionalContext: line } } };
    const refusal = classifyRefusal(input.error);
    if (!refusal) return {};
    const toolInput = input.tool_input || {};
    const command = typeof toolInput.command === 'string' ? toolInput.command.slice(0, COMMAND_EXCERPT_CHARS) : null;
    const { dir, attribution } = ctxLib.resolveDenialRunDir(ctx);
    const testTag = ctx.env.CT_HOOKS_TEST_MODE === '1' ? { test: true } : null;
    ctxLib.appendEvent(dir, 'wd-guard-refusal', { tool: 'Bash', reason: 'harness-worktree-isolation', actor: refusal.actor, variant: refusal.variant, command, ...testTag }, attribution);
  } catch { /* never break a session over bookkeeping */ }
  return {};
}

module.exports = { run, HARNESS_ISOLATION_REFUSAL_RE, TEST_RUN_NOT_FOUND_RE, NOT_FOUND_LINE };
