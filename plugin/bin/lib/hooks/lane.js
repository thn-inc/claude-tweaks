'use strict';
// The machine lane's hook handler (#6858). This module holds the lane's side of the PreToolUse and
// PostToolUse events; the entry points are added by the tasks of that record, one at a time.
//
// modeChangeRefusal(command, cwd): the reason text when a Bash command changes the lane's mode, else
// null. The mode is a person's choice, so an agent that types `ct-lane mode <value>` is refused in
// every mode. It is best-effort against an agent typing the command (the design guards the command,
// not the file).
//
// Caught: `ct-lane mode <value>` and `node [options] <path>/lane.js mode <value>`, at any position in an
// and-or list, pipe, sequence or background list, behind `NAME=value` words, behind `env` with its options
// and assignments, behind a control word (`if`, `then`, `do`, `else`, `elif`, `while`, `until`, `!`) and
// behind `time`, `nohup`, `command` or `exec` with their options, and by any path to the program. The
// options whose separate value is read past are `exec -a NAME` and node's `-r`/`--require`, `--import`,
// `--loader`, `--experimental-loader` and `-C`/`--conditions`; an option that takes a separate value and is
// not in that list is read as the program word, so such a call is not caught (best-effort). `command -v` and
// `command -V` only look a name up, so they are never refused.
// Not caught, deliberately: `bash -c "…"`, `sh -c`, `eval`, a script file, `xargs`, `sudo`, a command
// substitution, a program name held in a variable, and a direct write to mode.json.
//
// A load or read fault allows: this module never breaks a call it cannot read.

const path = require('path');
const { forEachCommandSegment } = require('./git-command');

const REFUSAL_PREFIX = "ct-lane: the lane's mode is a person's choice. Nothing changed. The person types: ! ";
const ASSIGNMENT_RE = /^[A-Za-z_][A-Za-z0-9_]*=/;
// The words read past before the program word. Mirrors git-command.js's processKillLead (COMPOUND_LEAD_WORDS,
// and the wrappers of READER_WRAPPER_WORDS that run the next word unchanged); sudo, doas, nice and xargs stay
// out, deliberately.
const CONTROL_WORDS = new Set(['if', 'then', 'do', 'else', 'elif', 'while', 'until', '!']);
const PASS_THROUGH_WRAPPERS = new Set(['time', 'nohup', 'command', 'exec']);
// Options whose next word is their value (exec's -a; node's names from `node --help`).
const WRAPPER_VALUE_FLAGS = { exec: new Set(['-a']) };
const NODE_VALUE_FLAGS = new Set(['-r', '--require', '--import', '--loader', '--experimental-loader', '-C', '--conditions']);

// The index of the first word from `i` that is no option, an option's separate value read past.
function skipOptions(t, i, valueFlags) {
  while (i < t.length && t[i].startsWith('-')) i += valueFlags && valueFlags.has(t[i]) ? 2 : 1;
  return i;
}

const base = (word) => path.basename(String(word));

// The value word of a `mode <value>` call whose `mode` word is at `t[i]`, or null.
function modeValue(t, i) {
  return t[i] === 'mode' && t.length > i + 1 ? t[i + 1] : null;
}

// The refusal text for a value; an empty value shows as "" so the line a person types is not cut off.
const refusal = (value) => `${REFUSAL_PREFIX}ct-lane mode ${value === '' ? '""' : value}`;

// The refusal text for one segment's words, or null.
function refusalOf(t) {
  let i = 0;
  for (;;) {
    while (i < t.length && (ASSIGNMENT_RE.test(t[i]) || CONTROL_WORDS.has(t[i]))) i += 1;
    if (i < t.length && base(t[i]) === 'env') {
      i += 1;
      while (i < t.length && (t[i].startsWith('-') || ASSIGNMENT_RE.test(t[i]))) i += 1;
    } else if (i < t.length && PASS_THROUGH_WRAPPERS.has(t[i])) {
      // `command -v name` / `command -V name` look the name up and run nothing.
      if (t[i] === 'command') {
        for (let k = i + 1; k < t.length && t[k].startsWith('-'); k += 1) if (/^-[A-Za-z]*[vV]/.test(t[k])) return null;
      }
      i = skipOptions(t, i + 1, WRAPPER_VALUE_FLAGS[t[i]]);
    } else break;
  }
  if (i >= t.length) return null;
  const program = base(t[i]);
  if (program === 'ct-lane') {
    const value = modeValue(t, i + 1);
    return value === null ? null : refusal(value);
  }
  if (program === 'node') {
    const s = skipOptions(t, i + 1, NODE_VALUE_FLAGS);
    if (s < t.length && base(t[s]) === 'lane.js') {
      const value = modeValue(t, s + 1);
      return value === null ? null : refusal(value);
    }
  }
  return null;
}

function modeChangeRefusal(command, cwd) {
  try {
    let found = null;
    forEachCommandSegment(command, cwd, (t, _effCwd, _quoting, again, body) => {
      if (found !== null || again || body) return;
      found = refusalOf(t);
    });
    return found;
  } catch {
    return null;
  }
}

// ---- Before a call ----

const CALL_ID_RE = /^[A-Za-z0-9_-]{1,128}$/;
const MARKER_KEEP_MS = 60 * 60 * 1000;

// The F4 marker's path for a call, or null when the id is not a safe file name.
function callMarkerPath(tmp, callId) {
  return typeof callId === 'string' && CALL_ID_RE.test(callId) ? path.join(tmp, 'calls', callId) : null;
}

// Whether the lane is on for this call: { on: false } | { on: true, mode, home, tmp }. Lane modules load
// only after the mode is known to be on, so a call with the lane off costs one small require.
function laneOn(ctx, deps = {}) {
  const os = require('os');
  const env = ctx.env || {};
  const lane = deps.lane || {};
  const { laneHome, laneTmp } = require('../lane/paths');
  const home = laneHome(env, ctx.homeDir());
  const effectiveMode = lane.effectiveMode || require('../lane/mode').effectiveMode;
  // deps.mode is an effectiveMode result the caller already holds (hooks.js's skip path), so mode.json is read once.
  const { mode } = deps.mode || effectiveMode({ home, env, platform: deps.platform ?? process.platform, replSession: false });
  if (mode === 'off') return { on: false };
  const tmpdir = typeof deps.tmpdir === 'function' ? deps.tmpdir : os.tmpdir;
  return { on: true, mode, home, tmp: laneTmp(env, tmpdir()) };
}

// Removes markers more than an hour old. Every error is ignored.
function pruneMarkers(dir, now) {
  const fs = require('fs');
  let names;
  try { names = fs.readdirSync(dir); } catch { return; }
  for (const name of names) {
    const file = path.join(dir, name);
    try {
      if (now - fs.lstatSync(file).mtimeMs > MARKER_KEEP_MS) fs.unlinkSync(file);
    } catch { /* gone, or not ours to remove */ }
  }
}

// PreToolUse on Bash: start one watcher for a call that holds a heavy or measuring command, and write
// the call's F4 marker first. Returns undefined; a fault anywhere ends the step quietly.
function beforeCall(ctx, deps = {}) {
  try {
    const state = laneOn(ctx, deps);
    if (!state.on) return undefined;
    const fs = require('fs');
    const lane = deps.lane || {};
    const { repositoryOf, TMP_VAR } = require('../lane/paths');
    const input = ctx.input || {};
    const cwd = input.cwd ?? ctx.cwd;
    const repo = (lane.repositoryOf || repositoryOf)(cwd);
    if (!repo) return undefined;
    const typed = input.tool_input && input.tool_input.command;
    if (typeof typed !== 'string') return undefined;
    const now = (typeof deps.now === 'function' ? deps.now : Date.now)();
    const commands = (lane.commandsOf || require('../lane/names').commandsOf)(typed, { cwd, worktreeRoot: repo.worktreeRoot });
    const { readTable, lookupCall } = require('../lane/table');
    const table = (lane.readTable || readTable)(state.home, repo.key, { now });
    const placed = (lane.lookupCall || lookupCall)(table, commands);
    if (placed.heavyNames.length === 0 && placed.measuringNames.length === 0) return undefined;
    const env = ctx.env || {};
    const sessionPid = (lane.claudePid || require('../run-liveness/process-probe').claudePid)(env)
      ?? deps.parentPid ?? process.ppid;
    if (!Number.isInteger(sessionPid) || sessionPid <= 0) return undefined;
    const stateOf = (name) => (placed.heavyNames.includes(name) ? 'heavy'
      : placed.measuringNames.includes(name) ? 'measuring'
        : placed.unknownNames.includes(name) ? 'unknown' : 'not-heavy');
    const askedAt = new Date(now).toISOString();
    const callId = input.tool_use_id;
    const { ensureOwnDir } = require('../suite-slot');
    let marker = callMarkerPath(state.tmp, callId);
    if (marker !== null) {
      try {
        const dir = path.dirname(marker);
        ensureOwnDir(dir, TMP_VAR);
        pruneMarkers(dir, now);
        fs.writeFileSync(marker, JSON.stringify({ v: 1, callId, sessionPid, at: askedAt }), { mode: 0o600 });
      } catch {
        marker = null;
      }
    }
    const agentId = input.agent_id ?? null;
    const spec = {
      v: 1,
      sessionPid,
      sessionId: input.session_id ?? null,
      callId: callId ?? null,
      callText: typeof ctx.finalCommand === 'string' ? ctx.finalCommand : typed,
      cwd,
      agentId,
      asker: agentId ? 'subagent' : 'main',
      repositoryKey: repo.key,
      repository: repo.repository,
      worktree: repo.worktree,
      mode: state.mode,
      askedAt,
      waitedMs: 0,
      startedWithoutRoom: false,
      entryId: null,
      weight: placed.weight,
      commands: commands.map((c) => ({ name: c.name, words: c.words, state: stateOf(c.name) })),
      callMarker: marker,
    };
    const overrides = { env };
    if (typeof deps.spawn === 'function') overrides.spawn = deps.spawn;
    if (typeof deps.tmpdir === 'function') overrides.tmpdir = deps.tmpdir;
    if (typeof deps.now === 'function') overrides.now = deps.now;
    const started = (lane.startWatcher || require('../../lane-watcher').startWatcher)(spec, overrides);
    if (!started || started.started !== true) {
      if (marker !== null) { try { fs.unlinkSync(marker); } catch { /* already gone */ } }
    }
  } catch {
    /* a lane fault never breaks a call */
  }
  return undefined;
}

// ---- After a call ----

const SLOW_CALL_MS = 5000;

// PostToolUse and PostToolUseFailure on Bash: end the call's F4 marker (so the watcher's search stops),
// then nominate the call's commands as measuring when the call ran 5 s or longer. nominate skips held
// rows itself. Returns undefined; a fault anywhere ends the step quietly.
function afterCall(ctx, deps = {}) {
  try {
    const state = laneOn(ctx, deps);
    if (!state.on) return undefined;
    const fs = require('fs');
    const lane = deps.lane || {};
    const input = ctx.input || {};
    const marker = callMarkerPath(state.tmp, input.tool_use_id);
    if (marker !== null) {
      try { fs.unlinkSync(marker); } catch { /* already gone */ }
    }
    if (typeof input.duration_ms !== 'number' || !(input.duration_ms >= SLOW_CALL_MS)) return undefined;
    const typed = input.tool_input && input.tool_input.command;
    if (typeof typed !== 'string') return undefined;
    const cwd = input.cwd ?? ctx.cwd;
    const { repositoryOf } = require('../lane/paths');
    const repo = (lane.repositoryOf || repositoryOf)(cwd);
    if (!repo) return undefined;
    const now = (typeof deps.now === 'function' ? deps.now : Date.now)();
    const commands = (lane.commandsOf || require('../lane/names').commandsOf)(typed, { cwd, worktreeRoot: repo.worktreeRoot });
    (lane.nominate || require('../lane/table').nominate)(state.home, repo.key, repo.repository, commands.map((c) => c.name), { now, env: ctx.env });
  } catch {
    /* a lane fault never breaks a call */
  }
  return undefined;
}

// ---- Session start ----

// SessionStart: one line when the lane is on but cannot be used, else null. Fires on startup, resume or
// an absent source (never clear or compact). Checks, in order, that the repository's table file opens
// when it exists and that the live-entries folder takes a written and deleted probe file (named
// `.probe-<pid>`, which lib/lane/entries.js readEntries skips: ENTRY_NAME, line 12, needs `<id>.json`); the first
// fault's message goes in the line. A fault in the check itself is the finding, so nothing throws.
function sessionStartLine(ctx, deps = {}) {
  try {
    const input = ctx.input && typeof ctx.input === 'object' ? ctx.input : {};
    const source = input.source;
    if (typeof source === 'string' && source !== 'startup' && source !== 'resume') return null;
    const state = laneOn(ctx, deps);
    if (!state.on) return null;
    const fs = require('fs');
    const lane = deps.lane || {};
    const { tableFile, entriesDir, repositoryOf, TMP_VAR } = require('../lane/paths');
    try {
      const repo = (lane.repositoryOf || repositoryOf)(ctx.cwd);
      if (repo) {
        try {
          fs.closeSync(fs.openSync(tableFile(state.home, repo.key), 'r'));
        } catch (err) {
          if (!err || err.code !== 'ENOENT') throw err;
        }
      }
      const dir = entriesDir(state.tmp);
      require('../suite-slot').ensureOwnDir(dir, TMP_VAR);
      const probe = path.join(dir, `.probe-${process.pid}`);
      try {
        fs.writeFileSync(probe, '', { mode: 0o600 });
      } finally {
        try { fs.unlinkSync(probe); } catch (err) { if (!err || err.code !== 'ENOENT') throw err; }
      }
    } catch (err) {
      const message = String(err && typeof err.message === 'string' ? err.message : err).replace(/\s+/g, ' ').trim();
      return `claude-tweaks: the machine lane is unavailable (${message}). Heavy runs start without it. Tell the user this once, in your first reply.`;
    }
    return null;
  } catch {
    return null;
  }
}

module.exports = { modeChangeRefusal, REFUSAL_PREFIX, laneOn, beforeCall, afterCall, callMarkerPath, sessionStartLine };
