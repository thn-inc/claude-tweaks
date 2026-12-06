'use strict';

// test-cost/measure — CPU cost of one check, read from the POSIX shell's own
// `times` builtin (#6627). The check's command is wrapped so the shell waits
// for it in a subshell, then writes `times` (line 2 = waited-for children) to
// a file the caller reads back after the run.
//
// The figure is a LOWER BOUND: only descendants the command waited for are
// counted. A check ended by its timeout, or whose shell was killed before it
// wrote the times file, has no figure at all (`{ unavailable: 'killed' }`);
// there is never a partial one.
//
// Windows is never rewrapped: `shell: true` there is cmd.exe, and a POSIX
// wrapper would change the dialect.
//
// Signals: a POSIX shell reports a signal death and a numeric `exit 128+n` as
// the same status, so the wrapper re-raises only an allowlist of terminating
// signals numbered the same on Linux and macOS, keeping `exitCode: null` for a
// check whose own command died by a signal. Every other status exits
// numerically and unchanged. `times` is a POSIX special builtin, so it runs as
// `command times 2>/dev/null > file`: a failed redirection must not exit the
// shell and change the check's verdict. Known side effect: QUIT, ILL, TRAP,
// ABRT, FPE and SEGV dump core by default, so with core dumps enabled a check
// whose child died that way also leaves a core of /bin/sh.

const { lstatType } = require('../path-guard');
const { startRun, finishRun, COUNTER_ENABLED } = require('./process-starts');

const SH = '/bin/sh';

// Statuses 128+n for HUP 1, INT 2, QUIT 3, ILL 4, TRAP 5, ABRT 6, FPE 8,
// KILL 9, SEGV 11, PIPE 13, ALRM 14, TERM 15.
const RERAISE_STATUSES = Object.freeze([129, 130, 131, 132, 133, 134, 136, 137, 139, 141, 142, 143]);

function defaultExists(p) {
  const t = lstatType(p).type;
  return t !== 'missing' && t !== 'unreadable';
}

function findPosixShell({ platform = process.platform, exists = defaultExists } = {}) {
  if (platform === 'win32') return null;
  return exists(SH) ? SH : null;
}

// `env` (the child's environment) is what the process-start counter extends: with it, the result carries
// the env to spawn with and the counter's `run`; without it no counter starts and no `env` key is added.
function prepare(command, {
  timesFile, platform = process.platform, findShell, env, files, root, enabled = COUNTER_ENABLED,
} = {}) {
  const shell = (findShell || (() => findPosixShell({ platform })))();
  if (platform === 'win32' || !shell) return { unavailable: 'no POSIX shell' };
  const quoted = `'${String(timesFile).replace(/'/g, "'\\''")}'`;
  const wrapped =
    `( ${command}\n); __ct_s=$?; command times 2>/dev/null > ${quoted}; ` +
    `case $__ct_s in ${RERAISE_STATUSES.join('|')}) kill -$((__ct_s-128)) $$;; esac; ` +
    'exit $__ct_s';
  if (!env) return { command: wrapped, timesFile };
  const run = startRun({ env, files, root, enabled });
  return { command: wrapped, timesFile, env: run.env, run };
}

// bash 4+ prints `times` with the locale's decimal separator: `0m0,006s`.
const TIME_TOKEN = /^(\d+)m(\d+)(?:[.,](\d+))?s$/;

function tokenToMs(token) {
  const m = TIME_TOKEN.exec(token);
  if (!m) return null;
  const frac = m[3] ? Number(`0.${m[3]}`) : 0;
  return Math.round((Number(m[1]) * 60 + Number(m[2]) + frac) * 1000);
}

function parseTimes(text) {
  if (typeof text !== 'string') return null;
  const line = text.split('\n')[1];
  if (line === undefined) return null;
  const tokens = line.trim().split(/\s+/);
  if (tokens.length !== 2) return null;
  const user = tokenToMs(tokens[0]);
  const system = tokenToMs(tokens[1]);
  if (user === null || system === null) return null;
  return { cpuUserMs: user, cpuSystemMs: system };
}

function cpuCost(prepared, { exitCode, timedOut, spawnError, readFile }) {
  if (timedOut) return { unavailable: 'killed' };
  if (spawnError) return { unavailable: 'spawn failed' };
  let parsed = null;
  try {
    parsed = parseTimes(readFile(prepared.timesFile));
  } catch (_err) {
    parsed = null;
  }
  if (parsed) return parsed;
  return { unavailable: exitCode === null ? 'killed' : 'unreadable' };
}

// The CPU figures plus the counter's `processStarts` (null when it did not run) and, when it found one,
// `perFile`. An unavailable result is returned as is, without counts. The run folder goes in every case.
function collect(prepared, opts = {}) {
  if (prepared.unavailable) return prepared;
  let counts;
  try {
    const cost = cpuCost(prepared, opts);
    if (cost.unavailable) return cost;
    counts = finishRun(prepared.run);
    return { ...cost, processStarts: counts.processStarts, ...(counts.perFile ? { perFile: counts.perFile } : {}) };
  } finally {
    if (!counts) finishRun(prepared.run);
  }
}

function sumCosts(costs) {
  let any = false;
  let cpuUserMs = 0;
  let cpuSystemMs = 0;
  let processStarts = 0;
  let counted = true;
  for (const c of costs || []) {
    if (!c) continue;
    if (c.unavailable) return c;
    any = true;
    cpuUserMs += c.cpuUserMs;
    cpuSystemMs += c.cpuSystemMs;
    if (typeof c.processStarts === 'number') processStarts += c.processStarts;
    else counted = false;
  }
  return any ? { cpuUserMs, cpuSystemMs, processStarts: counted ? processStarts : null } : null;
}

module.exports = { RERAISE_STATUSES, findPosixShell, prepare, parseTimes, collect, sumCosts };
