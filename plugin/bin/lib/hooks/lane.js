'use strict';
// The machine lane's hook handler (#6858). What it does:
//   modeChangeRefusal  PreToolUse: the deny reason when a Bash command changes the lane's mode (below).
//   beforeCall         PreToolUse on Bash: for a call holding a heavy or measuring command, in holding mode
//                      first waits for room when the call is heavy (lib/lane/queue.js's waitForRoom, #6859),
//                      then writes the call's F4 marker (`calls/<tool_use_id>`) and starts one watcher
//                      (lane-watcher.js); the marker is removed again when the watcher does not start. A call
//                      whose heavy command takes the lane itself (takesLaneItself) is skipped in every mode.
//   afterCall          PostToolUse and PostToolUseFailure on Bash: removes the marker (so the watcher's shell
//                      search stops), then nominates a call of SLOW_CALL_MS or longer as measuring.
//   skipPathCall       hooks.js's skip path: the same calls when no event handler module runs.
//   sessionStartLine   SessionStart: one line when the lane is on but cannot be used.
// Owner rule: exactly one lane call per hook process. The full path (pre-tool-use.js, post-tool-use*.js)
// makes it, or, when the Bash prefilter skips that path, hooks.js through skipPathCall; finalCommandOf is
// the one rule both use for the text that will run.
//
// modeChangeRefusal(command, cwd): the reason text when a Bash command changes the lane's mode, else
// null. The mode is a person's choice, so an agent that types `ct-lane mode <value>` is refused in
// every mode. It is best-effort against an agent typing the command (the design guards the command,
// not the file). The reason names the value in its paste line only when it is one of lib/lane/mode.js's
// MODES; any other value (garbage, a variable, an empty word) is still refused, since it may resolve to
// a mode at run time, but its paste line is the generic one, built from no agent text. Redirection words
// (`2>&1`, `>f`, `</dev/null`) are dropped before matching, as bash drops them, and `ct-lane mode
// --help` / `-h` print usage and change nothing, so they are not refused.
//
// Caught: `ct-lane mode <value>` and `node [options] <path>/lane.js mode <value>`, at any position in an
// and-or list, pipe, sequence or background list, behind `NAME=value` words, behind `env` with its options
// and assignments, behind a control word (git-command.js's COMPOUND_LEAD_WORDS) and
// behind `time`, `nohup`, `command` or `exec` with their options, and by any path to the program. The
// options whose separate value is read past are `exec -a NAME` and node's `-r`/`--require`, `--import`,
// `--loader`, `--experimental-loader` and `-C`/`--conditions`; an option that takes a separate value and is
// not in that list is read as the program word, so such a call is not caught (best-effort). `command -v` and
// `command -V` only look a name up, so they are never refused.
// Not caught, deliberately: `bash -c "…"`, `sh -c`, `eval`, a heredoc body (`bash <<EOF`), a script file,
// `xargs`, `sudo`, a command substitution, a program name held in a variable, and a direct write to mode.json.
//
// A load or read fault allows: this module never breaks a call it cannot read.

const path = require('path');
const { forEachCommandSegment, dropRedirections, COMPOUND_LEAD_WORDS } = require('./git-command');

const REFUSAL_PREFIX = "ct-lane: the lane's mode is a person's choice. Nothing changed. The person types: ! ";
const ASSIGNMENT_RE = /^[A-Za-z_][A-Za-z0-9_]*=/;
// The words read past before the program word: git-command.js's COMPOUND_LEAD_WORDS (the control words, its
// one copy) and the wrappers of READER_WRAPPER_WORDS that run the next word unchanged; sudo, doas, nice and
// xargs stay out, deliberately.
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

// The refusal text for a value, or null for `--help` / `-h` (usage, no change). The paste line carries the
// value only when it is a mode, so no agent text (`off; curl …`, a newline) reaches a line a person runs.
function refusal(value) {
  if (value === '--help' || value === '-h') return null;
  const { MODES } = require('../lane/mode');
  return `${REFUSAL_PREFIX}ct-lane mode ${MODES.includes(value) ? value : `<${MODES.join('|')}>`}`;
}

// The refusal text for one segment's words (`quoting` the walker's, for dropRedirections), or null.
function refusalOf(words, quoting) {
  const t = dropRedirections(words, quoting);
  let i = 0;
  for (;;) {
    while (i < t.length && (ASSIGNMENT_RE.test(t[i]) || COMPOUND_LEAD_WORDS.has(t[i]))) i += 1;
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
    forEachCommandSegment(command, cwd, (t, _effCwd, quoting, again, body) => {
      // `again` is a repeat visit of the same words under another cwd. `body` is a kept heredoc body's
      // segment, which may be data or run elsewhere (`psql <<EOF`, `ssh host bash <<'EOF'`; git-command.js
      // #6630), so it is not read: a heredoc body is in the header's "Not caught" list.
      if (found !== null || again || body) return;
      found = refusalOf(t, quoting);
    });
    return found;
  } catch {
    return null;
  }
}

// ---- Before a call ----

const CALL_ID_RE = /^[A-Za-z0-9_-]{1,128}$/;
// Prunes markers a crash left behind; kept longer than the watcher's SEARCH_BOUND_MS (10 min) so a live
// watcher's marker is never pruned.
const MARKER_KEEP_MS = 60 * 60 * 1000;

// The F4 marker's path for a call, or null when the id is not a safe file name.
function callMarkerPath(tmp, callId) {
  return typeof callId === 'string' && CALL_ID_RE.test(callId) ? path.join(tmp, 'calls', callId) : null;
}

// Whether the lane is on for this call: { on: false } | { on: true, mode, home, tmp, osTmp }, osTmp the system
// temp folder read once (deps.tmpdir, else os.tmpdir). Lane modules load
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
  const osTmp = tmpdir();
  return { on: true, mode, home, tmp: laneTmp(env, osTmp), osTmp };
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
// the call's F4 marker first. In holding mode a heavy call first waits for room: its waiting entry is
// written and admitted by waitForRoom, and the running entry it leaves is handed to the watcher by id
// (entryId). The marker is written only after the wait, so no watcher's shell search runs while the hook
// still waits. A lane that becomes unavailable during the wait starts the call without room and with no
// entry. Returns undefined; a fault anywhere (a throw from the wait included) ends the step quietly.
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
    const clock = typeof deps.now === 'function' ? deps.now : Date.now;
    const now = clock();
    const commands = (lane.commandsOf || require('../lane/names').commandsOf)(typed, { cwd, worktreeRoot: repo.worktreeRoot });
    const { readTable, lookupCall } = require('../lane/table');
    const table = (lane.readTable || readTable)(state.home, repo.key, { now });
    const placed = (lane.lookupCall || lookupCall)(table, commands);
    if (placed.heavyNames.length === 0 && placed.measuringNames.length === 0) return undefined;
    if (placed.takesLaneItself) return undefined;
    // A routed test command takes the lane under its routed name (`ct-test-run -- …`, test-runs/path.js), a
    // name the typed text never yields: look the final text up as well, so the suite is not held twice.
    const finalText = typeof ctx.finalCommand === 'string' ? ctx.finalCommand : typed;
    if (finalText !== typed) {
      const routed = (lane.commandsOf || require('../lane/names').commandsOf)(finalText, { cwd, worktreeRoot: repo.worktreeRoot });
      if ((lane.lookupCall || lookupCall)(table, routed).takesLaneItself) return undefined;
    }
    const env = ctx.env || {};
    const sessionPid = (lane.claudePid || require('../run-liveness/process-probe').claudePid)(env)
      ?? deps.parentPid ?? process.ppid;
    if (!Number.isInteger(sessionPid) || sessionPid <= 0) return undefined;
    const stateOf = (name) => (placed.heavyNames.includes(name) ? 'heavy'
      : placed.measuringNames.includes(name) ? 'measuring'
        : placed.unknownNames.includes(name) ? 'unknown' : 'not-heavy');
    const askedAt = new Date(now).toISOString();
    const callId = input.tool_use_id;
    const agentId = input.agent_id ?? null;
    const asker = agentId ? 'subagent' : 'main';
    const sessionId = input.session_id ?? null;
    let waited = { waitedMs: 0, startedWithoutRoom: false, entryId: null };
    if (state.mode === 'holding' && placed.heavy) {
      const pid = Number.isInteger(deps.pid) ? deps.pid : process.pid;
      const { newEntryId, callEntry } = require('../lane/entries');
      const entry = callEntry({
        id: newEntryId({ now, pid }),
        state: 'waiting',
        pid,
        callId: callId ?? null,
        sessionId,
        asker,
        agentId,
        repositoryKey: repo.key,
        repository: repo.repository,
        worktree: repo.worktree,
        commands: commands.map((c) => c.name).filter((name) => placed.heavyNames.includes(name) || placed.measuringNames.includes(name)),
        weight: placed.weight,
        waitBoundMs: placed.waitBoundMs,
        askedAt,
        startedAt: null,
        mode: 'holding',
      });
      const waitDeps = { env, homedir: ctx.homeDir(), tmpdir: state.osTmp, platform: deps.platform ?? process.platform, now: clock };
      for (const key of ['sleep', 'isAlive', 'osImpl', 'listProcesses']) if (deps[key] !== undefined) waitDeps[key] = deps[key];
      const got = (lane.waitForRoom || require('../lane/queue').waitForRoom)({ entry, deps: waitDeps });
      waited = got.unavailable
        ? { waitedMs: clock() - now, startedWithoutRoom: false, entryId: null }
        : { waitedMs: got.waitedMs, startedWithoutRoom: got.startedWithoutRoom, entryId: got.entryId };
    }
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
    const spec = {
      v: 1,
      sessionPid,
      sessionId,
      callId: callId ?? null,
      callText: typeof ctx.finalCommand === 'string' ? ctx.finalCommand : typed,
      cwd,
      agentId,
      asker,
      repositoryKey: repo.key,
      repository: repo.repository,
      worktree: repo.worktree,
      mode: state.mode,
      askedAt,
      waitedMs: waited.waitedMs,
      startedWithoutRoom: waited.startedWithoutRoom,
      entryId: waited.entryId,
      weight: placed.weight,
      commands: commands.map((c) => ({ name: c.name, words: c.words, state: stateOf(c.name) })),
      callMarker: marker,
    };
    const overrides = { env };
    if (typeof deps.spawn === 'function') overrides.spawn = deps.spawn;
    if (typeof deps.tmpdir === 'function') overrides.tmpdir = deps.tmpdir;
    if (typeof deps.now === 'function') overrides.now = deps.now;
    let started = null;
    try {
      started = (lane.startWatcher || require('../../lane-watcher').startWatcher)(spec, overrides);
    } catch { /* not started: the marker goes below */ }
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

// ---- The text that will run, and hooks.js's skip path ----

// The command a PreToolUse call will run: the updatedInput's command when a hook output (its
// hookSpecificOutput) rewrote it, else the typed one. pre-tool-use.js's laneBefore and skipPathCall share it.
function finalCommandOf(typed, hookSpecificOutput) {
  const updated = hookSpecificOutput && hookSpecificOutput.updatedInput && hookSpecificOutput.updatedInput.command;
  return typeof updated === 'string' ? updated : typed;
}

// hooks.js's skip path: the lane call for a Bash event whose event handler module will not run in this
// process (the owner rule above). `mode` is the effectiveMode result hooks.js read before requiring this
// module (so an off lane loads none of it); `earlyJson` the prefilter's output, which may carry the guard
// normalizer's updatedInput; `env` and `cwd` the process's (hook modules never read process.env or
// process.cwd()), `cwd` used when the payload names none. Returns which call it made ('before' | 'after'),
// or null; never throws.
function skipPathCall(event, input, { mode, earlyJson, env, cwd } = {}) {
  try {
    if (!input || typeof input !== 'object' || input.tool_name !== 'Bash') return null;
    const ctx = { input, cwd: input.cwd || cwd, env, homeDir: require('os').homedir };
    if (event === 'pre-tool-use') {
      const typed = input.tool_input && input.tool_input.command;
      beforeCall({ ...ctx, finalCommand: finalCommandOf(typed, earlyJson && earlyJson.hookSpecificOutput) }, { mode });
      return 'before';
    }
    if (event === 'post-tool-use' || event === 'post-tool-use-failure') {
      afterCall(ctx, { mode });
      return 'after';
    }
  } catch { /* a lane fault never breaks a session */ }
  return null;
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

module.exports = { modeChangeRefusal, REFUSAL_PREFIX, laneOn, beforeCall, afterCall, callMarkerPath, finalCommandOf, skipPathCall, sessionStartLine };
