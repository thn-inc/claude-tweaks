'use strict';
// The engine's account pick (#6556): before each headless worker step the engine asks
// `cc-router engine account --model <model>` which account the step runs under. Contract with terminal-config#544:
//  - exit 0, one stdout line: {"account":"<name>","configDir":"<absolute path>"}, or configDir null (or absent) for the
//    primary account, whose worker runs with CLAUDE_CONFIG_DIR unset (terminal-config#563)
//  - exit 3, one stdout line: {"none":"<reason>"} (no account has room; a wait, not a fault)
//  - any other exit: a fault, the reason on stderr.
// cc-router is run through the injected `exec` (engine-exec/exec.js) with the engine's env minus the ambient token
// variables; this file starts no process itself. Branches on `code` alone: it is null when the process did not exit
// (not found, timed out) and `error` then names why.
const path = require('node:path');
const { findOnPath } = require('../deps');
const { cleanEnvOf } = require('./claim');
const { collapse } = require('./files');

const PICK_TIMEOUT_MS = 30000;
const WHO = 'cc-router engine account';

const fault = (text) => ({ fault: collapse(text, 200) });
const nonEmpty = (v) => typeof v === 'string' && v.trim() !== '';

function ccRouterPath(env, platform = process.platform) {
  return findOnPath('cc-router', { env, platform, cwd: null });
}

function parsePick({ code, stdout, stderr, error }) {
  if (code === null || code === undefined) {
    return error === 'ETIMEDOUT' ? fault(`${WHO} did not answer within ${PICK_TIMEOUT_MS / 1000} seconds`) : fault(`${WHO} could not start: ${error}`);
  }
  const lines = String(stdout || '').split(/\r?\n/).filter((l) => l.trim() !== '');
  if (lines.length > 1 && (code === 0 || code === 3)) return fault(`${WHO} printed more than one line`);
  const line = lines[0];
  let parsed = null;
  if (line !== undefined) {
    try { parsed = JSON.parse(line); } catch { parsed = null; }
  }
  const obj = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  // The fault texts name what was wrong and never quote the line: it can hold a configDir, which must not reach an event.
  if (code === 0) {
    if (obj && nonEmpty(obj.account)) {
      if (!Object.hasOwn(obj, 'configDir') || obj.configDir === null) return { account: obj.account, configDir: null };
      if (typeof obj.configDir === 'string' && path.isAbsolute(obj.configDir)) return { account: obj.account, configDir: obj.configDir };
      return fault(`${WHO} printed no absolute configDir`);
    }
    if (line === undefined) return fault(`${WHO} printed nothing`);
    if (!obj) return fault(`${WHO} printed a line that is not JSON`);
    return fault(`${WHO} printed no account`);
  }
  if (code === 3) {
    if (obj && nonEmpty(obj.none)) return { none: obj.none };
    return fault(`${WHO} exited 3 without a reason`);
  }
  const first = String(stderr || '').split(/\r?\n/).find((l) => l.trim() !== '');
  return fault(`${WHO} exited ${code}: ${first === undefined ? 'no message' : first}`);
}

function pickAccount({ file, env, model, exec: run }) {
  return parsePick(run(file, ['engine', 'account', '--model', model], { env: cleanEnvOf(env), timeoutMs: PICK_TIMEOUT_MS }));
}

function makePicker({ env, exec, platform = process.platform }) {
  const ccRouter = ccRouterPath(env, platform);
  if (!ccRouter) return null;
  return {
    // absolute even when a relative PATH entry found it, so the lock records one machine path (#6561)
    ccRouter: path.resolve(ccRouter),
    pick(model) {
      // Looked up again on every pick on purpose: a cc-router removed since start gives its own fault below.
      const file = ccRouterPath(env, platform);
      if (!file) return { fault: "cc-router is no longer on the engine's PATH" };
      return pickAccount({ file, env, model, exec });
    },
  };
}

// What the engine records in its lock about how it picks accounts: no picker is { picked: false }; a picker that names the
// cc-router it resolved is { picked: true, ccRouter }; any other picker (an injected one) records nothing (null).
function accountsOf(picker) {
  if (picker === null || picker === undefined) return { picked: false };
  if (nonEmpty(picker.ccRouter)) return { picked: true, ccRouter: picker.ccRouter };
  return null;
}

// The one guard every caller of a picker asks through: it awaits `picker.pick(model)` and always answers one of
// { account, configDir } (configDir null for the primary account) | { none } | { fault }. A throw is a fault carrying
// its message; so is an answer that is not an object or holds none of the three. An account answer's missing configDir
// becomes null; one that is neither null nor an absolute path is the fault `the picker gave no usable configDir`.
async function askPicker(picker, model) {
  let got;
  try { got = await picker.pick(model); } catch (err) { return { fault: err && err.message ? err.message : String(err) }; }
  if (!got || typeof got !== 'object' || (got.account === undefined && got.none === undefined && got.fault === undefined)) {
    return { fault: 'the picker gave no answer' };
  }
  if (got.account !== undefined) {
    if (got.configDir === undefined || got.configDir === null) return { ...got, configDir: null };
    if (typeof got.configDir !== 'string' || !path.isAbsolute(got.configDir)) return { fault: 'the picker gave no usable configDir' };
  }
  return got;
}

// The env a worker launches with for a pick: a copy of `env` with CLAUDE_CONFIG_DIR set to the pick's folder, or removed
// for the primary account (configDir null). Removed, never set to the default ~/.claude: on macOS Claude Code keys its
// keychain login on the literal CLAUDE_CONFIG_DIR string, so a set value reads a different (on the primary, blank) entry
// than the unset default, and the worker fails to log in (#6672, terminal-config#563). Never touches its input. Any other
// configDir is a TypeError that does not quote the value, which could be a path.
function launchEnvFor(env, pick) {
  const out = { ...(env || {}) };
  if (typeof pick.configDir === 'string') out.CLAUDE_CONFIG_DIR = pick.configDir;
  else if (pick.configDir === null) delete out.CLAUDE_CONFIG_DIR;
  else throw new TypeError('launchEnvFor: pick.configDir must be a string or null');
  return out;
}

module.exports = { PICK_TIMEOUT_MS, ccRouterPath, parsePick, pickAccount, makePicker, accountsOf, askPicker, launchEnvFor };
