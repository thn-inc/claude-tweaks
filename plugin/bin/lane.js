#!/usr/bin/env node
'use strict';

// bin/lane.js — `ct-lane` (order #6852, record #6854): the machine lane's CLI, normally reached through
// bin/ct-lane. Today one subcommand, `mode`: print the lane's mode, switch it, or preview a switch to
// holding. Only this file writes mode.json (through lib/lane/mode.js's writeMode, under withLaneLock).
//
// Exit codes: 0 printed or switched, a holding preview included; 1 the lane is unavailable — its folder or
// mode file cannot be read or written; 2 usage, or switching on refused on this platform.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { laneHome, machine } = require('./lib/lane/paths');
const { withLaneLock } = require('./lib/lane/lock');
const {
  LINUX_SWITCH_ALLOWED, ModeUnreadableError, readMode, writeMode, holdingPreview, effectiveMode,
} = require('./lib/lane/mode');
const { readDeclaration, resolveScopePath, DECLARATION_PATH } = require('./lib/verify/declaration');

const USAGE = 'usage: ct-lane mode [off|recording|holding [--confirm]]';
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

function readCwdOf(pid) {
  if (process.platform === 'linux') return fs.readlinkSync(`/proc/${pid}/cwd`);
  const out = execFileSync('lsof', ['-a', '-d', 'cwd', '-p', String(pid), '-Fn'], {
    encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'],
  });
  const line = out.split('\n').find((l) => l.startsWith('n'));
  if (!line) throw new Error(`lsof printed no cwd for pid ${pid}`);
  return line.slice(1);
}

// Does this main checkout set a suite limit: its declaration's concurrency.suiteSlots, or a
// verify-suite-slots value from a source other than the schema default. Throws when the checkout
// cannot be read (holdingPreview lists it as not checked).
function readLimit(mainCheckout, env) {
  fs.readdirSync(mainCheckout);
  const r = readDeclaration(resolveScopePath(DECLARATION_PATH, mainCheckout, mainCheckout));
  if (r.ok && r.decl && r.decl.concurrency.suiteSlots != null) return true;
  const { resolvePolicy, callerDeps } = require('./resolve-policy');
  const out = resolvePolicy({ keys: ['verify-suite-slots'] }, callerDeps({ cwd: mainCheckout, env, stderr: () => {} }));
  return Boolean(out && out.code === 0 && out.result && out.result['verify-suite-slots'].source !== 'default');
}

const realDeps = {
  stdout: (text) => process.stdout.write(text),
  stderr: (text) => process.stderr.write(text),
  env: process.env,
  platform: process.platform,
  now: () => Date.now(),
  homedir: () => os.homedir(),
  tmpdir: () => os.tmpdir(),
  hostname: () => os.hostname(),
  cores: () => (typeof os.availableParallelism === 'function' ? os.availableParallelism() : os.cpus().length),
  listSessions: () => listSessionsWith({
    runPs: psRunner(process.env),
    readCwd: readCwdOf,
    buildTimeMs: () => fs.statSync(path.join(__dirname, '..', '.claude-plugin', 'plugin.json')).mtimeMs,
  }),
  readLimit: (mainCheckout, env = process.env) => readLimit(mainCheckout, env),
};

function homeOf(deps) {
  const env = deps.env;
  // os.homedir() only when no variable names the home (laneHome's last fallback).
  const fallback = env.CT_LANE_HOME || env.HOME || env.USERPROFILE ? '' : deps.homedir();
  return laneHome(env, fallback);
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
  const eff = stored.mode !== 'off' ? effectiveMode({ home: homeOf(deps), env: deps.env, platform: deps.platform }) : null;
  if (eff && eff.offBecause === 'unreadable') { // the file went unreadable between the two reads
    deps.stderr('ct-lane: the mode file is unreadable. The lane behaves as off. To reset it: ct-lane mode off\n');
    return 1;
  }
  deps.stdout(`${modeLine(stored)}\n`);
  const why = eff && OFF_WHY[eff.offBecause];
  if (eff && eff.mode === 'off' && why) deps.stdout(`Here the lane behaves as off: ${why}.\n`);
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
    const refused = deps.platform === 'win32' ? 'Windows' : (!LINUX_SWITCH_ALLOWED && deps.platform === 'linux' ? 'Linux' : null);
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
  if (value === 'recording') {
    let listed;
    try {
      listed = deps.listSessions();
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
  deps.stderr(`${USAGE}\n`);
  return 2;
}

const SUBCOMMANDS = { mode };

function run(argv, deps = realDeps) {
  const help = (a) => a.length === 1 && (a[0] === '--help' || a[0] === '-h');
  if (help(argv) || (argv[0] === 'mode' && help(argv.slice(1)))) {
    deps.stdout(`${USAGE}\n`);
    return 0;
  }
  if (argv.length === 0 || !Object.prototype.hasOwnProperty.call(SUBCOMMANDS, argv[0])) {
    deps.stderr(`${USAGE}\n`);
    return 2;
  }
  return SUBCOMMANDS[argv[0]](argv.slice(1), deps);
}

module.exports = { run, realDeps, SUBCOMMANDS, USAGE, listSessionsWith, psRunner };

if (require.main === module) process.exitCode = run(process.argv.slice(2), realDeps);
