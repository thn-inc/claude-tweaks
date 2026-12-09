// bin/lib/hooks/harness-refusal.js — the text fragments of Claude Code's own
// worktree-isolation Bash refusal ("This session is isolated in the worktree …
// Refusing to run it — …"), measured 2026-10-16 against Claude Code 2.1.x
// (#2783, #3304). #3819 widened it to the sibling templates: the subject noun is
// "This session" or "This agent", and a worktree whose working directory is gone
// ends "Refusing to run there" instead (the agent-noun and worktree-gone templates
// were measured 2026-10-28 against Claude Code 2.1.302). This is the one place a
// wording update lands: post-tool-use-failure.js (the regex, via
// classifyRefusal), bash-prefilter.js (the signatures) and timing/turn-class.js
// (the nouns and clause, for its guard-refusal class, #4521) and
// tools/guard-refusals/transcripts.js and trace.js (the signatures) derive from it.
// tools/upstream-drift/manifest.yml's `claude-code` entry asserts each fragment
// against the installed binary, and tests/harness-refusal-drift-pin.test.js keeps
// that manifest and this module in lockstep.
//
// The pattern is anchored at the start of `error` (#4523), so command output that
// merely quotes a refusal is not one. A 2026-11-26 probe on 2.1.325 showed the
// session-guard and `${noun}` worktree-gone `error` begin with the noun (the agent
// guard was measured 2026-10-28). The session-noun and fixed worktree-gone
// templates were unreachable headless but are noun-first literals behind the same
// shell-error wrapper. Re-probe that `error` still starts with the noun,
// per the repo-local `upstream-repin` skill, whenever the `claude-code` floor in
// tools/upstream-drift/manifest.yml is raised.
//
// Requires nothing, by contract: bash-prefilter.js loads it on every failed Bash
// call, so any require here moves cost onto each of them.
'use strict';

const SESSION_NOUN = 'This session';
const AGENT_NOUN = 'This agent';
const ISOLATION_CLAUSE = ' is isolated in the worktree ';
const REFUSAL_SIGNATURE = 'Refusing to run it';
const WORKTREE_GONE_SIGNATURE = 'Refusing to run there';

// The lost-context template (#4525, Claude Code 2.1.302): "The working-directory isolation context for
// this agent was lost, so this command would run in the parent session's directory instead of this agent's
// worktree (…). Refusing to run it. Retry the command; …". It carries neither noun nor the isolation clause,
// so it has its own start anchor; its tail is REFUSAL_SIGNATURE.
const LOST_CONTEXT_PREFIX = 'The working-directory isolation context for this agent was lost';

// Signature tails, for the prefilter's start-anchored check on the parsed `error` (#4523).
const REFUSAL_SIGNATURES = Object.freeze([REFUSAL_SIGNATURE, WORKTREE_GONE_SIGNATURE]);

// Fragments: the two nouns, the isolation clause, the two signatures, then the lost-context prefix.
const REFUSAL_FRAGMENTS = Object.freeze([SESSION_NOUN, AGENT_NOUN, ISOLATION_CLAUSE, REFUSAL_SIGNATURE, WORKTREE_GONE_SIGNATURE, LOST_CONTEXT_PREFIX]);

function escapeRegex(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const HARNESS_ISOLATION_REFUSAL_RE = new RegExp(
  '^(?:(' + escapeRegex(SESSION_NOUN) + '|' + escapeRegex(AGENT_NOUN) + ')' + escapeRegex(ISOLATION_CLAUSE)
  + '[\\s\\S]*?(' + escapeRegex(REFUSAL_SIGNATURE) + '|' + escapeRegex(WORKTREE_GONE_SIGNATURE) + ')'
  + '|(' + escapeRegex(LOST_CONTEXT_PREFIX) + ')[\\s\\S]*?' + escapeRegex(REFUSAL_SIGNATURE) + ')',
);

// Who was refused (`actor`) and by which template (`variant`), or null when the
// text is not a harness isolation refusal.
function classifyRefusal(text) {
  if (typeof text !== 'string') return null;
  const m = HARNESS_ISOLATION_REFUSAL_RE.exec(text);
  if (!m) return null;
  // The lost-context template carries no noun (m[1] unset): it is always the agent.
  let variant = 'guard';
  if (m[3]) variant = 'isolation-lost';
  else if (m[2] === WORKTREE_GONE_SIGNATURE) variant = 'worktree-gone';
  return {
    actor: m[1] === SESSION_NOUN ? 'session' : 'agent',
    variant,
  };
}

module.exports = {
  SESSION_NOUN, AGENT_NOUN, ISOLATION_CLAUSE, REFUSAL_SIGNATURE, WORKTREE_GONE_SIGNATURE, LOST_CONTEXT_PREFIX,
  REFUSAL_SIGNATURES, REFUSAL_FRAGMENTS, HARNESS_ISOLATION_REFUSAL_RE, classifyRefusal, escapeRegex,
};
