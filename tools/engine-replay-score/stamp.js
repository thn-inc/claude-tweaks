'use strict';
// The scoring stamp: a hash of the engine's process data, briefs and short convention documents, written by
// tools/engine-replay-score.js after a scoring run and checked by tests/bin-lib/engine/scored-stamp.test.js.

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { normalise } = require('../../plugin/bin/lib/engine/conventions.js');

const STAMP_PATH = 'plugin/engine/scored.json';
const PROCESS_PATH = 'plugin/engine/process.json';
const SCORED_DIRS = ['plugin/engine/briefs', 'docs/workers'];
const NOTE = 'Scored on the replay set, not judged acceptable: a ritual gate, not a regression check. Rewrite it only by running node tools/engine-replay-score.js <replay set>.';
const RERUN = 'run node tools/engine-replay-score.js <replay set>';

// Only a folder that is not there lists nothing: a folder that cannot be read, or an entry that is neither a file nor a
// folder (a link), throws, so a stamp is never written or passed over a set smaller than what is on disk.
function walk(root, rel, out) {
  let entries;
  try {
    entries = fs.readdirSync(path.join(root, rel), { withFileTypes: true });
  } catch (err) {
    if (err && err.code === 'ENOENT') return;
    throw err;
  }
  for (const e of entries) {
    // A hidden entry (.DS_Store, a swap file) or an editor backup is not tracked: stamping it would pass here and fail in CI.
    if (e.name.startsWith('.') || e.name.endsWith('~')) continue;
    const child = `${rel}/${e.name}`;
    if (e.isDirectory()) walk(root, child, out);
    else if (e.isFile()) out.push(child);
    else throw new Error(`${child} is neither a file nor a folder: the stamp scores only files`);
  }
}

function isFile(p) {
  try {
    return fs.statSync(p).isFile();
  } catch (_) {
    return false;
  }
}

function scoredFiles(root) {
  const out = [];
  if (fs.existsSync(path.join(root, PROCESS_PATH))) out.push(PROCESS_PATH);
  for (const d of SCORED_DIRS) walk(root, d, out);
  return out.sort();
}

function stampHash(root, names) {
  const h = crypto.createHash('sha256');
  for (const name of names) {
    const text = normalise(fs.readFileSync(path.join(root, name), 'utf8'));
    // Each file framed as name, byte length and text, so no two different file sets hash alike. Changing the framing
    // changes every hash: the committed stamp then fails until a scoring run rewrites it.
    h.update(`${name}\0${Buffer.byteLength(text, 'utf8')}\0${text}`);
  }
  return h.digest('hex');
}

// `state` is the { names, hash } the caller already checked: the stamp then says exactly what was checked, not a later read.
function writeStamp(root, { items, date, state = null }) {
  const scored = state ? state.names : scoredFiles(root);
  const stamp = { note: NOTE, hash: state ? state.hash : stampHash(root, scored), scored, items, date };
  fs.mkdirSync(path.dirname(path.join(root, STAMP_PATH)), { recursive: true });
  fs.writeFileSync(path.join(root, STAMP_PATH), `${JSON.stringify(stamp, null, 2)}\n`);
  return stamp;
}

function checkStamp(root) {
  const file = path.join(root, STAMP_PATH);
  if (!fs.existsSync(file)) return { ok: false, errors: [`${STAMP_PATH} does not exist: ${RERUN}`] };
  let stamp;
  try {
    stamp = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (_) {
    stamp = null;
  }
  if (!stamp || typeof stamp.hash !== 'string' || !Array.isArray(stamp.scored) || !stamp.scored.every((n) => typeof n === 'string')) {
    return { ok: false, errors: [`${STAMP_PATH} does not parse or lacks hash/scored: ${RERUN}`] };
  }
  const errors = [];
  const onDisk = scoredFiles(root);
  for (const name of onDisk) if (!stamp.scored.includes(name)) errors.push(`${name} is not in the stamp: score it`);
  for (const name of stamp.scored) {
    if (!isFile(path.join(root, name))) errors.push(`${name} is in the stamp but does not exist`);
  }
  if (errors.length === 0 && stampHash(root, stamp.scored) !== stamp.hash) {
    errors.push(`the scored files changed since they were scored: ${RERUN}`);
  }
  return { ok: errors.length === 0, errors };
}

module.exports = { STAMP_PATH, scoredFiles, stampHash, writeStamp, checkStamp };
