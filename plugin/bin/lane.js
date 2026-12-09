#!/usr/bin/env node
'use strict';

// bin/lane.js — `ct-lane` (order #6852, records #6854, #6856, #6862): the machine lane's CLI, normally reached
// through bin/ct-lane. `ct-lane [--all]`: the lane's one-line summary, or with --all its running and waiting
// lists (read-only views, lib/lane/views.js; `weights` is the third view). `mode`: print the lane's mode, switch
// it, or preview a switch to holding; only this file writes mode.json (through lib/lane/mode.js's writeMode,
// under withLaneLock). `state [--repository <name>]`: print the lane's congestion and hold as one JSON line.
//
// Exit codes: 0 printed or switched, a holding preview included, and the views' off and unavailable lines too
// (a view never fails a caller); 1 for `mode` and `state`: the lane is unavailable — its folder or mode file
// cannot be read or written (for `state`: the unavailable line on stdout); 2 usage, or switching on refused
// on this platform; `weights` also exits 1 for its repository refusals.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { laneHome, machine, repositoryOf, weightsDir } = require('./lib/lane/paths');
const { readState } = require('./lib/lane/state');
const { listProcesses, laneCapacity, LIST_TIMEOUT_MS } = require('./lib/lane/queue');
const { readTable } = require('./lib/lane/table');
const { readLines } = require('./lib/lane/log');
const { summaryLine, allLists, todayFigures, todayDays, offLine, unavailableLine, weightsTable } = require('./lib/lane/views');
const { isPidAlive } = require('./lib/suite-slot');
const { coreCount } = require('./lib/core-count');
const { withLaneLock } = require('./lib/lane/lock');
const {
  ModeUnreadableError, readMode, writeMode, holdingPreview, envOffCause, platformOffCause, effectiveMode,
} = require('./lib/lane/mode');
const { readDeclaration, resolveScopePath, DECLARATION_PATH } = require('./lib/verify/declaration');

const MODE_USAGE = 'usage: ct-lane mode [off|recording|holding [--confirm]]';
const STATE_USAGE = 'usage: ct-lane state [--repository <name>]';
const VIEW_USAGE = 'usage: ct-lane [--all] | ct-lane weights [--repository <name>] [--all]';
const USAGE = 'usage:\n  ct-lane [--all]\n  ct-lane weights [--repository <name>] [--all]\n  ct-lane state [--repository <name>]\n  ct-lane mode [off|recording|holding [--confirm]]';
const NOTE = "  If a repository's suites share a database or a port, set concurrency.suiteSlots: 1 in its .claude-tweaks/verify-scope.json first.";

// Sessions started before this build: ps lines are `<pid> <lstart: 5 words> <command...>`.
function listSessionsWith({ runPs, readCwd, buildTimeMs }) {
  let text;
  let builtMs;
  try {
    builtMs = buildTimeMs();
    text = runPs();
  } catch (err) {
    return { ok: false, reason: err && err.message ? err.message : String(err) };
  }
  const sessions = [];
  let nonEmpty = 0;
  let parsed = 0;
  for (const line of String(text).split('\n')) {
    if (line.trim()) nonEmpty += 1;
    const words = line.trim().split(/\s+/);
    if (words.length < 7) continue;
    const pid = Number(words[0]);
    const startedMs = Date.parse(words.slice(1, 6).join(' '));
    if (!Number.isInteger(pid) || pid <= 0 || Number.isNaN(startedMs)) continue;
    parsed += 1;
    const command = words.slice(6);
    // A claude process carrying --chrome-native-host is the Chrome extension's native-messaging helper,
    // not a Claude Code session, so it never runs the lane and is not listed.
    if (path.basename(command[0]) !== 'claude' || command.some((w) => w.startsWith('--chrome-native-host'))) continue;
    if (startedMs >= builtMs) continue;
    let name;
    try {
      const cwd = readCwd(pid);
      name = cwd ? path.basename(cwd) : '';
    } catch (_err) {
      name = '';
    }
    sessions.push({ pid, startedMs, name: name || `pid ${pid}` });
  }
  if (nonEmpty > 0 && parsed === 0) return { ok: false, reason: 'could not read the start time of any running process' };
  sessions.sort((a, b) => a.startedMs - b.startedMs);
  return { ok: true, sessions };
}

// ps prints lstart in the caller's locale; Date.parse only reads the C-locale shape.
function psRunner(env, exec = execFileSync) {
  return () => exec('ps', ['-A', '-o', 'pid=,lstart=,command='], {
    encoding: 'utf8', windowsHide: true, maxBuffer: 16 * 1024 * 1024, env: { ...env, LC_ALL: 'C', LANG: 'C' },
  });
}

function readCwdOf(pid, env) {
  if (process.platform === 'linux') return fs.readlinkSync(`/proc/${pid}/cwd`);
  const out = execFileSync('lsof', ['-a', '-d', 'cwd', '-p', String(pid), '-Fn'], {
    encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'], env,
  });
  const line = out.split('\n').find((l) => l.startsWith('n'));
  if (!line) throw new Error(`lsof printed no cwd for pid ${pid}`);
  return line.slice(1);
}

// Does this main checkout set a suite limit: its declaration's concurrency.suiteSlots, or a
// verify-suite-slots value from a source other than the schema default. Throws when the checkout,
// its declaration or its policy cannot be read or holds an invalid value (holdingPreview lists it as not checked): a limit
// that cannot be read is not the same as no limit.
function readLimit(mainCheckout, env) {
  fs.readdirSync(mainCheckout);
  const r = readDeclaration(resolveScopePath(DECLARATION_PATH, mainCheckout, mainCheckout));
  if (!r.ok) throw new Error(r.errors.join('; '));
  if (r.decl && r.decl.concurrency.suiteSlots != null) return true;
  const { resolvePolicy, callerDeps } = require('./resolve-policy');
  const out = resolvePolicy({ keys: ['verify-suite-slots'] }, callerDeps({ cwd: mainCheckout, env, stderr: () => {} }));
  if (!out || out.code !== 0 || !out.result) throw new Error(out && out.message ? out.message : 'could not resolve verify-suite-slots');
  const entry = out.result['verify-suite-slots'];
  if (entry.invalid) throw new Error('verify-suite-slots in policy.yml is not a valid value');
  return entry.source !== 'default';
}

const realDeps = {
  stdout: (text) => process.stdout.write(text),
  stderr: (text) => process.stderr.write(text),
  env: process.env,
  platform: process.platform,
  now: () => Date.now(),
  homeDir: () => os.homedir(),
  tmpdir: () => os.tmpdir(),
  hostname: () => os.hostname(),
  cwd: () => process.cwd(),
  isAlive: isPidAlive,
  listProcesses,
  osImpl: os,
  cores: () => coreCount(),
  listSessions: (env = process.env) => listSessionsWith({
    runPs: psRunner(env),
    readCwd: (pid) => readCwdOf(pid, env),
    buildTimeMs: () => fs.statSync(path.join(__dirname, '..', '.claude-plugin', 'plugin.json')).mtimeMs,
  }),
  readLimit: (mainCheckout, env = process.env) => readLimit(mainCheckout, env),
  processCommand: (pid, env = process.env) => execFileSync('ps', ['-o', 'command=', '-p', String(pid)], {
    encoding: 'utf8', windowsHide: true, timeout: LIST_TIMEOUT_MS, env: { ...env, LC_ALL: 'C' },
  }).trim(),
};

// os.homedir() only when no variable names the home (laneHome's last fallback).
function homeFallback(deps) {
  const env = deps.env;
  return (env.CT_LANE_HOME || env.HOME || env.USERPROFILE) ? '' : deps.homeDir();
}

function homeOf(deps) {
  return laneHome(deps.env, homeFallback(deps));
}

function modeLine(stored) {
  if (!stored.since) return 'off (as shipped). Nothing is recorded and nothing waits. To record: ct-lane mode recording';
  const head = `${stored.mode} since ${stored.since.slice(0, 10)}, set by a person.`;
  if (stored.mode === 'recording') return `${head} The lane recognises, weighs and logs heavy runs; nothing waits.`;
  if (stored.mode === 'holding') return `${head} No update changes it.`;
  return `${head} Nothing is recorded and nothing waits.`;
}

const OFF_WHY = {
  ci: 'CI is set',
  cloud: 'this is a cloud session (CLAUDE_CODE_REMOTE is set)',
  windows: 'this is Windows',
  linux: 'this is Linux',
};

const REFUSED_WORD = { windows: 'Windows', linux: 'Linux' };

const unavailable = (deps, err) => {
  deps.stderr(`ct-lane: the machine lane is unavailable (${(err && err.code) || 'ERROR'}: ${err && err.message ? err.message : String(err)}). Nothing changed.\n`);
  return 1;
};

function sessionsLine(listed) {
  if (!listed.ok) return `could not list the sessions started before this build (${listed.reason}). Restart long-lived sessions so they run the lane.`;
  const names = [...listed.sessions].sort((a, b) => a.startedMs - b.startedMs).map((s) => s.name);
  if (names.length === 0) return null;
  if (names.length === 1) return `1 session started before this build runs without the lane until it is restarted: ${names[0]}`;
  return `${names.length} sessions started before this build run without the lane until they are restarted: ${names.join(', ')}`;
}

// The second line a stored on-mode earns when this shell forces the lane off; null when none does.
function offHereLine(stored, deps) {
  const why = stored.mode !== 'off' && OFF_WHY[envOffCause({ env: deps.env, platform: deps.platform })];
  return why ? `Here the lane behaves as off: ${why}.` : null;
}

function status(deps) {
  let stored;
  try {
    stored = readMode(homeOf(deps));
  } catch (err) {
    if (err instanceof ModeUnreadableError) {
      deps.stderr(`ct-lane: the mode file is unreadable (${err.message}). The lane behaves as off. To reset it: ct-lane mode off\n`);
      return 1;
    }
    return unavailable(deps, err);
  }
  deps.stdout(`${modeLine(stored)}\n`);
  const offHere = offHereLine(stored, deps);
  if (offHere) deps.stdout(`${offHere}\n`);
  return 0;
}

function preview(deps) {
  let found;
  try {
    found = holdingPreview({ home: homeOf(deps), readLimit: (dir) => deps.readLimit(dir, deps.env) });
  } catch (err) {
    return unavailable(deps, err);
  }
  const out = [
    "Not switched yet. Holding is unproven until the first machine's verdict. On this machine it changes two things:",
    "- dispatch's queue pull holds claims while the lane is congested, for 3 minutes at most",
    found.noLimit.length
      ? `- suites of these repositories, which set no limit, stop waiting for a slot and may run side by side: ${found.noLimit.join(', ')}`
      : '- no repository seen on this machine is without a suite limit',
    NOTE,
  ];
  if (found.notChecked.length) out.push(`  Not checked, because their checkout is gone or unreadable: ${found.notChecked.join(', ')}`);
  out.push('To switch: ct-lane mode holding --confirm');
  deps.stdout(`${out.join('\n')}\n`);
  return 0;
}

function switchTo(value, deps) {
  if (value !== 'off') {
    const refused = REFUSED_WORD[platformOffCause(deps.platform)];
    if (refused) {
      deps.stderr(`ct-lane: switching the lane on is refused on ${refused} in this order. Nothing changed.\n`);
      return 2;
    }
  }
  const home = homeOf(deps);
  let written;
  try {
    written = withLaneLock(home, () => {
      let previous;
      try {
        previous = readMode(home).mode;
      } catch (_err) {
        previous = 'off'; // an unreadable mode file counts as off, and the switch replaces it
      }
      return writeMode(home, value, deps.now(), { machine: machine({ hostname: deps.hostname(), cores: deps.cores() }).name, previous });
    });
  } catch (err) {
    return unavailable(deps, err);
  }
  deps.stdout(`${modeLine(written.record)}\n`);
  const offHere = offHereLine(written.record, deps);
  if (offHere) deps.stdout(`${offHere}\n`);
  if (value === 'recording') {
    let listed;
    try {
      listed = deps.listSessions(deps.env);
    } catch (err) {
      listed = { ok: false, reason: err && err.message ? err.message : String(err) };
    }
    const line = sessionsLine(listed);
    if (line) deps.stdout(`${line}\n`);
  }
  if (written.logged && written.logged.written === false) {
    deps.stderr(`ct-lane: the mode line could not be logged (${written.logged.reason}).\n`);
  }
  return 0;
}

function mode(args, deps) {
  if (args.length === 0) return status(deps);
  if (args.length === 1 && (args[0] === 'off' || args[0] === 'recording')) return switchTo(args[0], deps);
  if (args.length === 1 && args[0] === 'holding') return preview(deps);
  if (args.length === 2 && args[0] === 'holding' && args[1] === '--confirm') return switchTo('holding', deps);
  deps.stderr(`${MODE_USAGE}\n`);
  return 2;
}

function stateDeps(deps) {
  return {
    env: deps.env, tmpdir: deps.tmpdir(), homedir: homeFallback(deps), now: deps.now, isAlive: deps.isAlive,
    listProcesses: deps.listProcesses, osImpl: deps.osImpl, hostname: deps.hostname(), platform: deps.platform,
  };
}

// The steps every view shares: the mode (off prints its line), then the lane's state (unavailable prints its
// line). Either way the view is done with exit 0; otherwise the home, the machine name, the state and the time.
function viewPrelude(deps) {
  const home = homeOf(deps);
  const cores = laneCapacity({ osImpl: deps.osImpl });
  const name = machine({ hostname: deps.hostname(), cores }).name;
  const eff = effectiveMode({ home, env: deps.env, platform: deps.platform });
  if (eff.mode === 'off') {
    deps.stdout(`${offLine(name, cores, eff.offBecause)}\n`);
    return { code: 0 };
  }
  const now = deps.now();
  const result = readState({ now, deps: stateDeps(deps) });
  if (result.unavailable) {
    deps.stdout(`${unavailableLine(name, result.unavailable)}\n`);
    return { code: 0 };
  }
  return { home, machine: name, state: result, now };
}

const COMMAND_CUT = 60;

// The slot holder's command: ps's line after the first ' -- ' (the runner's own arguments), cut to 60.
function holderCommand(deps, pid) {
  try {
    const line = String(deps.processCommand(pid, deps.env)).trim();
    const at = line.indexOf(' -- ');
    const command = (at === -1 ? line : line.slice(at + 4)).trim().slice(0, COMMAND_CUT);
    return command || 'suite slot';
  } catch (_err) {
    return 'suite slot';
  }
}

function holderView(deps, holder) {
  let found = null;
  try {
    found = holder.cwd ? repositoryOf(holder.cwd) : null;
  } catch (_err) {
    found = null;
  }
  return { ...holder, command: holderCommand(deps, holder.pid), repository: found ? found.repository : null, worktree: found ? found.worktree : null };
}

function views(args, deps) {
  if (!(args.length === 0 || (args.length === 1 && args[0] === '--all'))) {
    deps.stderr(`${VIEW_USAGE}\n`);
    return 2;
  }
  const pre = viewPrelude(deps);
  if (pre.code !== undefined) return pre.code;
  const { home, state: st, now } = pre;
  const lines = readLines(home, todayDays(now));
  const view = { state: st, holders: st.outsideHolders.map((h) => holderView(deps, h)), today: todayFigures(lines, now), now };
  deps.stdout(`${args.length ? allLists(view) : summaryLine(view)}\n`);
  return 0;
}

const STATE_KEYS = ['v', 'machine', 'at', 'mode', 'capacity', 'running', 'waiting', 'waitingWeight', 'demand',
  'demandLastMinute', 'congested', 'repositoryHeavy', 'hold'];

function state(args, deps) {
  let which;
  if (args.length === 0) {
    let found = null;
    try {
      found = repositoryOf(deps.cwd());
    } catch (_err) {
      found = null; // an unreadable working folder is outside any repository
    }
    which = found ? { repositoryKey: found.key } : {};
  } else if (args.length === 2 && args[0] === '--repository' && args[1] !== '' && !args[1].startsWith('--')) {
    which = { repository: args[1] };
  } else {
    deps.stderr(`${STATE_USAGE}\n`);
    return 2;
  }
  const result = readState({ ...which, deps: stateDeps(deps) });
  if (result.unavailable) {
    deps.stdout(`ct-lane: the machine lane is unavailable (${result.unavailable}).\n`);
    return 1;
  }
  deps.stdout(`${JSON.stringify(Object.fromEntries(STATE_KEYS.map((k) => [k, result[k]])))}\n`);
  return 0;
}

// [--repository <name>] [--all], any order, each at most once; null for anything else.
function parseWeightsArgs(args) {
  const out = { repository: null, all: false };
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--all' && !out.all) {
      out.all = true;
    } else if (args[i] === '--repository' && out.repository === null && i + 1 < args.length && args[i + 1] !== '' && !args[i + 1].startsWith('--')) {
      out.repository = args[i + 1];
      i += 1;
    } else {
      return null;
    }
  }
  return out;
}

// The repositories that have a weights table on this machine: { repositoryKey, repository } from each *.json
// file that parses as v 1 with both strings. An absent folder is no tables; any other read error surfaces.
function tablesOnMachine(home) {
  let names;
  try {
    names = fs.readdirSync(weightsDir(home));
  } catch (err) {
    if (err && err.code === 'ENOENT') return [];
    throw err;
  }
  const found = [];
  for (const name of names.filter((n) => n.endsWith('.json'))) {
    try {
      const t = JSON.parse(fs.readFileSync(path.join(weightsDir(home), name), 'utf8'));
      if (t && t.v === 1 && typeof t.repositoryKey === 'string' && typeof t.repository === 'string') {
        found.push({ repositoryKey: t.repositoryKey, repository: t.repository });
      }
    } catch (_err) {
      // not a table
    }
  }
  return found;
}

const byCodePoint = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

// Which table to show: { key, repository } or { refusal } (a stderr line, exit 1).
function chooseRepository(parsed, home, deps) {
  if (parsed.repository !== null) {
    const tables = tablesOnMachine(home);
    const match = tables.filter((t) => t.repository === parsed.repository);
    if (match.length === 1) return { key: match[0].repositoryKey, repository: match[0].repository };
    if (match.length > 1) {
      const keys = match.map((t) => t.repositoryKey).sort(byCodePoint);
      return { refusal: `ct-lane: ${match.length} repositories on this machine are named ${parsed.repository}: ${keys.join(', ')}. Run ct-lane weights from inside the one you mean.` };
    }
    const names = [...new Set(tables.map((t) => t.repository))].sort(byCodePoint);
    return { refusal: `ct-lane: no repository named ${parsed.repository} on this machine. Repositories with a weights table: ${names.length ? names.join(', ') : 'none'}` };
  }
  let found = null;
  try {
    found = repositoryOf(deps.cwd());
  } catch (_err) {
    found = null;
  }
  if (!found) return { refusal: 'ct-lane: name a repository with --repository <name>' };
  return { key: found.key, repository: found.repository };
}

function weights(args, deps) {
  const parsed = parseWeightsArgs(args);
  if (!parsed) {
    deps.stderr(`${VIEW_USAGE}\n`);
    return 2;
  }
  const pre = viewPrelude(deps);
  if (pre.code !== undefined) return pre.code;
  const { home, state: st, now } = pre;
  let chosen;
  try {
    chosen = chooseRepository(parsed, home, deps);
  } catch (err) {
    deps.stderr(`ct-lane: the weights folder is unreadable (${err.code || 'ERROR'}: ${err.message}).\n`);
    return 1;
  }
  if (chosen.refusal) {
    deps.stderr(`${chosen.refusal}\n`);
    return 1;
  }
  const table = readTable(home, chosen.key, { now });
  const lines = readLines(home, { from: '1970-01-01', to: new Date(now).toISOString().slice(0, 10) });
  const runs = lines.filter((l) => l.event === 'run' && l.repositoryKey === table.repositoryKey && Array.isArray(l.commands));
  const rows = Object.keys(table.rows).map((name) => ({
    name, row: table.rows[name], runCount: runs.filter((l) => l.commands.includes(name)).length,
  }));
  deps.stdout(`${weightsTable(rows, { machine: pre.machine, cores: st.capacity, repository: table.repository || chosen.repository, all: parsed.all })}\n`);
  return 0;
}

const SUBCOMMANDS = { mode, state, weights };

function run(argv, deps = realDeps) {
  const help = (a) => a.length === 1 && (a[0] === '--help' || a[0] === '-h');
  if (help(argv)) {
    deps.stdout(`${USAGE}\n`);
    return 0;
  }
  if (argv[0] === 'mode' && help(argv.slice(1))) {
    deps.stdout(`${MODE_USAGE}\n`);
    return 0;
  }
  if (argv[0] === 'state' && help(argv.slice(1))) {
    deps.stdout(`${STATE_USAGE}\n`);
    return 0;
  }
  if (argv.length === 0 || argv[0].startsWith('-')) return views(argv, deps);
  if (!Object.prototype.hasOwnProperty.call(SUBCOMMANDS, argv[0])) {
    deps.stderr(`${USAGE}\n`);
    return 2;
  }
  return SUBCOMMANDS[argv[0]](argv.slice(1), deps);
}

module.exports = { run, realDeps, SUBCOMMANDS, USAGE, VIEW_USAGE, viewPrelude, MODE_USAGE, STATE_USAGE, listSessionsWith, psRunner };

if (require.main === module) process.exitCode = run(process.argv.slice(2), realDeps);
