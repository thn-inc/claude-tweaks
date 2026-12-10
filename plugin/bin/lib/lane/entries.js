// The heavy-run lane's live entries: one JSON file per live call in <entriesDir>/<id>.json (#6854).
// Writers go through a pid-suffixed temp file and a rename, so a reader never sees half an entry.
// takeForRemoval is the remove-once: one atomic rename picks a single winner, and only the winner
// may write a closing log line.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { writeFileAtomic, renameWithRetry } = require('../atomic-write');
const suiteSlot = require('../suite-slot');

const ENTRY_NAME = /^([A-Za-z0-9._-]+)\.json$/;
const RESIDUE_NAME = /^[A-Za-z0-9._-]+\.json\.(?:tmp|removing)-(\d+)$/;

function newEntryId({ now = Date.now(), pid = process.pid } = {}) {
  return `${now}-${pid}-${crypto.randomBytes(4).toString('hex')}`;
}

// A call entry with the fields part #6854 (Lane files and mode) defines, in that order; shellPid is null
// until the watcher finds the call's shell. The hook's waiting entry and the watcher's running entry
// both come from here, so the field list has one owner.
function callEntry({
  id, state, pid, callId, sessionId, asker, agentId, repositoryKey, repository, worktree, commands, weight, waitBoundMs,
  askedAt, startedAt, mode,
}) {
  return {
    v: 1, id, kind: 'call', state, pid, shellPid: null, callId, sessionId, asker, agentId, repositoryKey, repository,
    worktree, commands, weight, waitBoundMs, askedAt, startedAt, mode,
  };
}

function writeEntry(dir, entry) {
  if (!entry || entry.v !== 1 || typeof entry.id !== 'string' || !ENTRY_NAME.test(entry.id + '.json')) {
    throw new TypeError('lane entry needs v: 1 and a string id of letters, digits, dot, underscore or dash');
  }
  const file = path.join(dir, entry.id + '.json');
  writeFileAtomic(file, JSON.stringify(entry));
  return file;
}

function readEntry(file) {
  try {
    const entry = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (entry && typeof entry === 'object' && entry.v === 1) return entry;
  } catch { /* unreadable or half-written: skipped */ }
  return null;
}

function readEntries(dir, { isPidAlive = suiteSlot.isPidAlive } = {}) {
  let names;
  try { names = fs.readdirSync(dir).sort(); } catch { return []; }
  const rows = [];
  for (const name of names) {
    const residue = RESIDUE_NAME.exec(name);
    if (residue) {
      if (!isPidAlive(Number(residue[1]))) {
        try { fs.unlinkSync(path.join(dir, name)); } catch { /* ENOENT or gone: ignored */ }
      }
      continue;
    }
    if (!ENTRY_NAME.test(name)) continue;
    const file = path.join(dir, name);
    const entry = readEntry(file);
    if (entry) rows.push({ path: file, entry, alive: Boolean(isPidAlive(entry.pid)) });
  }
  return rows;
}

// Only the entry's owner calls this, and only while its entry is live: an update racing another
// process's takeForRemoval would recreate the file.
function updateEntry(file, patch) {
  const current = JSON.parse(fs.readFileSync(file, 'utf8'));
  const next = { ...current, ...patch, v: current.v, id: current.id };
  writeFileAtomic(file, JSON.stringify(next));
  return next;
}

function takeForRemoval(file, deps = {}) {
  const { readFileSync = fs.readFileSync, renameSync = fs.renameSync, unlinkSync = fs.unlinkSync } = deps;
  const mine = `${file}.removing-${process.pid}`;
  try {
    renameWithRetry(file, mine, { rename: renameSync });
  } catch (err) {
    if (err && err.code === 'ENOENT') return null;
    throw err;
  }
  let entry = null;
  // An unparseable file was never a valid entry, so the winner removes it and no closing line is owed.
  try { entry = JSON.parse(readFileSync(mine, 'utf8')); } catch { /* removed below, returns null */ }
  try { unlinkSync(mine); } catch { /* ENOENT ignored */ }
  return entry;
}

// Puts a taken entry back unless something already holds its path (the owner recreated it, or another
// writer did): the temp file is hard-linked into place, and link fails with EEXIST rather than clobbering.
function restoreEntry(file, entry) {
  const tmp = `${file}.tmp-${process.pid}`;
  try {
    fs.writeFileSync(tmp, JSON.stringify(entry));
    fs.linkSync(tmp, file);
    return true;
  } catch (err) {
    if (err && err.code === 'EEXIST') return false;
    throw err;
  } finally {
    try { fs.unlinkSync(tmp); } catch { /* ENOENT ignored */ }
  }
}

module.exports = { newEntryId, callEntry, writeEntry, readEntries, updateEntry, takeForRemoval, restoreEntry };
