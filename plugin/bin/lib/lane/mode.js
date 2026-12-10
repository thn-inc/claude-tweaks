'use strict';
// The machine lane's mode file (order #6852): off | recording | holding, who may be off for what
// reason, and the preview of which repositories a switch to holding would leave unlimited.
// Readers never create anything; callers of writeMode hold withLaneLock.
const fs = require('node:fs');
const path = require('node:path');
const { modeFile, weightsDir } = require('./paths');

const MODES = ['off', 'recording', 'holding'];
// docs/reference/heavy-run-lane-probes.md ## Results row "linux": pass, measured 2026-12-08
const LINUX_SWITCH_ALLOWED = true;
// docs/reference/heavy-run-lane-probes.md ## Results row "repl-mode": pass, measured 2026-12-08
const REPL_MODE_OFF = false;

class ModeUnreadableError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ModeUnreadableError';
    this.code = 'MODE_UNREADABLE';
  }
}

function readMode(home) {
  const file = modeFile(home);
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (err) {
    if (err && err.code === 'ENOENT') return { mode: 'off', since: null, setBy: null };
    throw err;
  }
  let v;
  try {
    v = JSON.parse(text);
  } catch (err) {
    throw new ModeUnreadableError(`not valid JSON (${err.message})`);
  }
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new ModeUnreadableError('not a JSON object');
  if (v.v !== 1) throw new ModeUnreadableError(`v is ${JSON.stringify(v.v)}, not 1`);
  if (!MODES.includes(v.mode)) throw new ModeUnreadableError(`unknown mode ${JSON.stringify(v.mode)}`);
  // A fourth unreadable case, added in the spec's Build Alignment section: a mode without a real date.
  if (typeof v.since !== 'string' || !/^\d{4}-\d{2}-\d{2}T/.test(v.since) || Number.isNaN(Date.parse(v.since))) throw new ModeUnreadableError(`since ${JSON.stringify(v.since)} is not a date`);
  return { mode: v.mode, since: v.since, setBy: v.setBy === undefined ? null : v.setBy };
}

// writeMode's requires are lazy: the hook's hot path reads the mode and never writes it.
function writeMode(home, mode, now, { machine, previous }) {
  const { writeFileAtomic } = require('../atomic-write');
  const { appendLine } = require('./log');
  const record = { v: 1, mode, since: new Date(now).toISOString(), setBy: 'person' };
  fs.mkdirSync(home, { recursive: true });
  writeFileAtomic(modeFile(home), JSON.stringify(record));
  const logged = appendLine(home, { event: 'mode', at: record.since, machine, mode, previous }, { now: () => now });
  return { record, logged };
}

// The platform a switch to on is refused on: 'windows' | 'linux' | null. The one place the refusal is decided.
function platformOffCause(platform, { linuxAllowed = LINUX_SWITCH_ALLOWED } = {}) {
  if (platform === 'win32') return 'windows';
  if (!linuxAllowed && platform === 'linux') return 'linux';
  return null;
}

// The environment and platform causes that force the lane off, in precedence order; null when none applies.
function envOffCause({ env, platform, replSession = false }, { replModeOff = REPL_MODE_OFF, linuxAllowed = LINUX_SWITCH_ALLOWED } = {}) {
  if (env.CI) return 'ci';
  if (env.CLAUDE_CODE_REMOTE) return 'cloud';
  const platformCause = platformOffCause(platform, { linuxAllowed });
  if (platformCause) return platformCause;
  if (replModeOff && replSession) return 'repl';
  return null;
}

function effectiveMode({ home, env, platform, replSession = false }) {
  const off = (offBecause) => ({ mode: 'off', offBecause });
  const cause = envOffCause({ env, platform, replSession });
  if (cause) return off(cause);
  let stored;
  try {
    stored = readMode(home);
  } catch {
    return off('unreadable');
  }
  return { mode: stored.mode, offBecause: null };
}

function holdingPreview({ home, readLimit }) {
  const dir = weightsDir(home);
  let names;
  try {
    names = fs.readdirSync(dir);
  } catch (err) {
    if (err && err.code === 'ENOENT') return { noLimit: [], notChecked: [] };
    throw err;
  }
  const noLimit = new Set();
  const notChecked = new Set();
  for (const name of names.filter((n) => n.endsWith('.json'))) {
    let table;
    try {
      table = JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'));
    } catch {
      continue;
    }
    if (!table || table.v !== 1 || typeof table.repositoryKey !== 'string' || typeof table.repository !== 'string') continue;
    // Only a key ending in .git names a checkout whose main folder we can read; a bare repository or any
    // other shape has none, so it is listed as not checked (spec AC 19).
    if (path.basename(table.repositoryKey) !== '.git') {
      notChecked.add(table.repository);
      continue;
    }
    let limited;
    try {
      limited = readLimit(path.dirname(table.repositoryKey));
    } catch {
      notChecked.add(table.repository);
      continue;
    }
    if (limited === false) noLimit.add(table.repository);
  }
  const sorted = (s) => [...s].sort((a, b) => a.localeCompare(b, 'en'));
  return { noLimit: sorted(noLimit), notChecked: sorted(notChecked) };
}

module.exports = { MODES, LINUX_SWITCH_ALLOWED, REPL_MODE_OFF, ModeUnreadableError, readMode, writeMode, effectiveMode, envOffCause, platformOffCause, holdingPreview };
