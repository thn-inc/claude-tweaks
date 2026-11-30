'use strict';
// The engine's file writes (#6384): every shared file of the engine's folder is written to a temporary name in the
// same directory and renamed, so no reader sees a half-written file, and a destination that is a link is refused
// (a write must not follow a link out of the folder). lock.js, events.js and checkpoint.js share these.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { lstatType } = require('../path-guard');

const hex = (bytes = 8) => crypto.randomBytes(bytes).toString('hex');

function fileError(code, message) {
  const err = new Error(message);
  err.code = code;
  return err;
}

// Throws when `file` is a link; returns the lstat type otherwise ('missing', 'file', 'directory', ...).
function refuseLink(file) {
  const { type } = lstatType(file);
  if (type === 'symlink') throw fileError('ENGINE_FILE_IS_LINK', `${path.basename(file)} is a link; the engine does not write through links`);
  return type;
}

// Text of a regular file, or null when absent; a link or a non-file is refused, not followed.
function readText(file) {
  const type = refuseLink(file);
  if (type === 'missing') return null;
  if (type !== 'file') throw fileError('ENGINE_FILE_NOT_FILE', `${path.basename(file)} is not a regular file`);
  return fs.readFileSync(file, 'utf8');
}

function tempName(file) {
  return path.join(path.dirname(file), `.${path.basename(file)}.tmp-${process.pid}-${hex(4)}`);
}

// Write `text` to a fresh private temporary file beside `file`; returns its path. The caller renames or links it.
function writeTemp(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = tempName(file);
  try {
    fs.writeFileSync(tmp, text, { flag: 'wx', mode: 0o600 });
  } catch (err) {
    try { fs.unlinkSync(tmp); } catch { /* not created */ }
    throw err;
  }
  return tmp;
}

function writeAtomic(file, text) {
  refuseLink(file);
  const tmp = writeTemp(file, text);
  try {
    fs.renameSync(tmp, file);
  } catch (err) {
    try { fs.unlinkSync(tmp); } catch { /* already gone */ }
    throw err;
  }
}

const writeJsonAtomic = (file, value) => writeAtomic(file, `${JSON.stringify(value, null, 2)}\n`);

module.exports = { hex, fileError, refuseLink, readText, tempName, writeTemp, writeAtomic, writeJsonAtomic };
