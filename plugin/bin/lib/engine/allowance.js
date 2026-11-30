'use strict';
// The engine's reader of allowance.json (#6384), the file cc-router's agent writes: how much of this account's weekly
// and five-hour allowance is left, and the reserve the engine keeps back.
//  - readAllowance -> { ok: true, file } or { ok: false, reason, detail }; `reason` is one of
//    missing, unreadable (does not parse, fails validateAllowance, or a readAt that is not a date or lies more than a
//    minute ahead), no-reserve, stale (readAt more than ten minutes before `now`; the file's mtime is never used),
//    other-account. `now` is injected. An age of exactly ten minutes is not older.
//  - noFile(reason): missing, unreadable and no-reserve count as "no file" (storyboard 12): a hand run prints the
//    refusal and starts no worker, and --unchecked overrides these and nothing else. stale and other-account wait
//    with or without --unchecked, and a valid file's reserve test (roomFor) always applies.
const path = require('node:path');
const files = require('./files');
const { validateAllowance } = require('./shapes');

// The ten minutes and the minute of clock skew are the allowance file's own freshness contract, not process data.
const MAX_AGE_MS = 10 * 60 * 1000;
const FUTURE_SKEW_MS = 60 * 1000;
const NO_FILE = new Set(['missing', 'unreadable', 'no-reserve']);

function toMs(now) {
  const v = typeof now === 'function' ? now() : now;
  const ms = v instanceof Date ? v.getTime() : new Date(v === undefined ? Date.now() : v).getTime();
  if (!Number.isFinite(ms)) throw new Error(`readAllowance needs a valid now, got ${String(v)}`);
  return ms;
}

// readAt is an ISO date-time with Z or an offset: Date.parse alone also reads local-time and free-form text.
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/;

// A value from the file, as one printable run of text for a status line: control characters become spaces, capped.
const oneLine = (v) => { const t = String(v).replace(/[\x00-\x1f\x7f-\x9f]+/g, ' ').replace(/ +/g, ' ').trim(); return t.length > 80 ? `${t.slice(0, 77)}...` : t; };

const allowanceFile = (dir) => path.join(dir, 'allowance.json');
const no = (reason, detail, extra = {}) => ({ ok: false, reason, detail, ...extra });

// `account` is the engine's account name, or { name, source } as events.js's accountName gives it.
function readAllowance({ dir, now, account }) {
  const name = account && typeof account === 'object' ? account.name : account;
  let text;
  try { text = files.readText(allowanceFile(dir)); } catch (err) { return no('unreadable', oneLine(err.message)); }
  if (text === null) return no('missing', 'there is no allowance file');
  let file;
  try { file = JSON.parse(text); } catch (err) { return no('unreadable', 'allowance.json does not parse'); }
  if (file && typeof file === 'object' && !Array.isArray(file) && !('reserve' in file)) return no('no-reserve', 'the allowance file has no reserve');
  const verdict = validateAllowance(file);
  if (!verdict.ok) return no('unreadable', `allowance.json is not valid: ${verdict.errors.map(oneLine).join('; ')}`);
  const readAt = ISO.test(file.readAt) ? Date.parse(file.readAt) : NaN;
  if (!Number.isFinite(readAt)) return no('unreadable', `readAt is not an ISO date-time with a zone`);
  const age = toMs(now) - readAt;
  if (age < -FUTURE_SKEW_MS) return no('unreadable', 'readAt is more than a minute in the future');
  if (age > MAX_AGE_MS) return no('stale', `the allowance file is ${Math.floor(age / 60000)} minutes old`, { ageMinutes: Math.floor(age / 60000) });
  if (file.account !== name) return no('other-account', `the allowance file names account ${file.account}`, { fileAccount: file.account });
  return { ok: true, file };
}

// Room only strictly above the reserve, on both: -> { ok, short: 'weekly' | 'fiveHour' | null }
function roomFor(file) {
  if (!(file.weeklyLeft > file.reserve.weekly)) return { ok: false, short: 'weekly' };
  if (!(file.fiveHourLeft > file.reserve.fiveHour)) return { ok: false, short: 'fiveHour' };
  return { ok: true, short: null };
}

const noFile = (reason) => NO_FILE.has(reason);

const SOURCE_NOTE = Object.freeze({
  variable: 'the name came from CLAUDE_TWEAKS_ENGINE_ACCOUNT',
  'config-dir': 'the name came from CLAUDE_CONFIG_DIR and can differ from the launcher\'s form',
  default: 'no account name is set, so the default applies',
});

// The one line `engine status` prints for a refused read. `account` is { name, source }.
function waitingText(result, account) {
  if (result.ok) {
    const room = roomFor(result.file);
    if (room.ok) return '';
    const key = room.short === 'weekly' ? 'weekly' : 'fiveHour';
    return `starting no worker: ${oneLine(result.file[key + 'Left'])} ${room.short === 'weekly' ? 'weekly' : 'five-hour'} points are left and the reserve is ${oneLine(result.file.reserve[key])}`;
  }
  const lead = 'starting no worker:';
  switch (result.reason) {
    case 'missing': return `${lead} there is no allowance file`;
    case 'no-reserve': return `${lead} the allowance file has no reserve`;
    case 'unreadable': return `${lead} the allowance file cannot be read (${oneLine(result.detail)})`;
    case 'stale': return `${lead} the allowance file is ${result.ageMinutes} minutes old`;
    case 'other-account': {
      const acc = account && typeof account === 'object' ? account : { name: account, source: null };
      const note = SOURCE_NOTE[acc.source];
      return `${lead} the allowance file names account ${oneLine(result.fileAccount)}, this engine runs as ${oneLine(acc.name)}${note ? ` (${note})` : ''}`;
    }
    default: return `${lead} ${oneLine(result.detail)}`;
  }
}

module.exports = { readAllowance, roomFor, noFile, waitingText, MAX_AGE_MS, FUTURE_SKEW_MS };
