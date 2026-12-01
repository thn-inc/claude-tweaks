'use strict';
// The item's checkpoint and its files (#6384): items/{repo}-{n}/checkpoint.json, handoff-card.txt, admit.json and
// material.json, each written to a temporary file and renamed. The loop keeps nothing between steps that is not on
// disk, so every step starts from these files; resuming after a stop is the same path as going on.
//
// A move is crash-safe in two writes: `move` writes the checkpoint with the patch and `pending: event` in one write,
// appends the event (skipped when its key is already among the last 200 lines), then writes the checkpoint without
// `pending`. `replayPending` appends a pending event a crash left (same key, so never twice) and clears it; every
// resume calls it before anything else.
//
// `move` reads the checkpoint on disk first, so it throws CheckpointError code CHECKPOINT_DAMAGED (`reason` holds
// CHECKPOINT_INVALID or CHECKPOINT_UNPARSEABLE, `cause` the read error) when that file is damaged, before anything is
// written or appended. A caller that must act on an item whose checkpoint is damaged (hold it, say so) cannot use `move`:
// it appends the event with events.appendEvent and writes a new checkpoint with writeCheckpoint, which overwrites the
// damaged file.
//
// Beside validateCheckpoint, readCheckpoint and writeCheckpoint check the additive keys when present: base, visit,
// starts, startTree, startCard, ends, engine, bootId, committing, held, tested, pending, ending; and restarts as a map of
// "station.step" (plus "silences") to a non-negative integer. `startCard` is the card the next or running step starts from
// (null: it starts with none), written in the same checkpoint write as `startTree` so the two never disagree. `bootId` is
// the boot of the last `engine` entry and stays when `engine` is cleared: the boot the recorded processes are of. `ending` is
// null or {reason, commented, claimRunId?}: an end without a merge has begun (end.js); `claimRunId`, when present, is the run id
// of the claim it began under, kept so the retry of a closing comment that did not post can tell a later claim from its own.
const fs = require('node:fs');
const path = require('node:path');
const files = require('./files');
const { validateCheckpoint, validateEvent, STEPS } = require('./shapes');
const { completeEvent, appendEvent } = require('./events');

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isCount = (v) => Number.isInteger(v) && v >= 0;
const isStr = (v) => typeof v === 'string';
const orNull = (check) => (v) => v === null || check(v);

// key -> [check, description]; a key is checked only when present.
const ADDITIVE = Object.freeze({
  base: [isStr, 'a string'],
  visit: [isCount, 'a non-negative integer'],
  starts: [isCount, 'a non-negative integer'],
  startTree: [orNull(isStr), 'a string or null'],
  startCard: [orNull(isStr), 'a string or null'],
  ends: [(v) => Array.isArray(v) && v.every((e) => isObject(e) && isStr(e.outcome) && (e.reason === undefined || orNull(isStr)(e.reason)) && (e.card === undefined || orNull(isStr)(e.card))), 'an array of {outcome, reason, card} with string or null reason and card'],
  engine: [orNull((v) => isObject(v) && Number.isInteger(v.pid) && orNull(isStr)(v.bootId)), 'null or {pid, bootId} with a string or null bootId (null: unreadable; lock.js sameBoot)'],
  bootId: [orNull(isStr), 'a string or null'],
  committing: [orNull((v) => isObject(v) && isStr(v.tree) && isStr(v.parent)), 'null or {tree, parent}'],
  held: [orNull((v) => isObject(v) && isStr(v.reason) && isStr(v.text) && (v.question === undefined || isStr(v.question))), 'null or {reason, text, question?} with a string question'],
  tested: [(v) => typeof v === 'boolean', 'a boolean'],
  reviewed: [(v) => typeof v === 'boolean', 'a boolean'],
  pending: [orNull((v) => isObject(v) && isStr(v.key)), 'null or an event with a string key'],
  ending: [orNull((v) => isObject(v) && isStr(v.reason) && typeof v.commented === 'boolean' && (v.claimRunId === undefined || isStr(v.claimRunId))), 'null or {reason, commented, claimRunId?}'],
});

function checkpointErrors(checkpoint) {
  const errors = [...validateCheckpoint(checkpoint).errors];
  if (!isObject(checkpoint)) return errors;
  for (const [key, [check, what]] of Object.entries(ADDITIVE)) {
    if (key in checkpoint && !check(checkpoint[key])) errors.push(`${key} must be ${what}`);
  }
  if (isObject(checkpoint.restarts)) {
    for (const [k, v] of Object.entries(checkpoint.restarts)) {
      if (!isCount(v)) errors.push(`restarts.${k} must be a non-negative integer`);
    }
  }
  return errors;
}

function named(code, message) {
  const err = new Error(message);
  err.name = 'CheckpointError';
  err.code = code;
  return err;
}

const SAFE_PART = /^[A-Za-z0-9._-]+$/;
function itemDir(dir, repoName, number) {
  if (!SAFE_PART.test(repoName) || repoName === '.' || repoName === '..') throw named('CHECKPOINT_BAD_ITEM', `bad repository name ${JSON.stringify(repoName)}`);
  if (!Number.isInteger(number) || number < 1) throw named('CHECKPOINT_BAD_ITEM', `bad issue number ${JSON.stringify(number)}`);
  return path.join(dir, 'items', `${repoName}-${number}`);
}

const file = (item, name) => path.join(item, name);

function readJson(item, name) {
  const text = files.readText(file(item, name));
  if (text === null) return null;
  try { return JSON.parse(text); } catch (err) {
    throw named('CHECKPOINT_UNPARSEABLE', `${name} does not parse: ${err.message}`);
  }
}

function readCheckpoint(item) {
  const parsed = readJson(item, 'checkpoint.json');
  if (parsed === null) return null;
  const errors = checkpointErrors(parsed);
  if (errors.length) throw named('CHECKPOINT_INVALID', `checkpoint.json is invalid: ${errors.join('; ')}`);
  return parsed;
}

function writeCheckpoint(item, checkpoint, now) {
  const next = { ...checkpoint, at: files.isoOf(now) };
  const errors = checkpointErrors(next);
  if (errors.length) throw named('CHECKPOINT_INVALID', `refusing to write an invalid checkpoint: ${errors.join('; ')}`);
  files.writeJsonAtomic(file(item, 'checkpoint.json'), next);
  return next;
}

// A new object; a patch key set to undefined is removed.
function bump(checkpoint, patch) {
  const out = { ...checkpoint, ...patch };
  for (const key of Object.keys(patch)) if (patch[key] === undefined) delete out[key];
  return out;
}

// -> { checkpoint, event, written }. The event is completed and validated before anything is written.
function move({ dir, itemDir: item, checkpoint, patch = {}, event, now, account, validate }) {
  const full = completeEvent({ event, now, account });
  const verdict = (validate || validateEvent)(full);
  if (!verdict.ok) {
    const err = new Error(`invalid ${full.kind} event: ${verdict.errors.join('; ')}`);
    err.code = 'EVENT_INVALID';
    err.errors = verdict.errors;
    throw err;
  }
  // An earlier move that stopped before its append left `pending` on disk; the passed object may be a stale copy, so
  // the disk is read: that event is appended first, or the next write would overwrite it.
  let onDisk;
  try { onDisk = readCheckpoint(item); } catch (err) {
    if (err.code !== 'CHECKPOINT_INVALID' && err.code !== 'CHECKPOINT_UNPARSEABLE') throw err;
    const blocked = named('CHECKPOINT_DAMAGED', `cannot move: ${err.message}`);
    blocked.reason = err.code;
    blocked.cause = err;
    throw blocked;
  }
  if (onDisk && onDisk.pending) appendEvent({ dir, event: onDisk.pending, now, account, validate });
  const pending = writeCheckpoint(item, bump(checkpoint, { ...patch, pending: full }), now);
  const { written } = appendEvent({ dir, event: full, now, account, validate });
  const done = writeCheckpoint(item, bump(pending, { pending: undefined }), now);
  return { checkpoint: done, event: full, written };
}

// Every checkpoint under dir/items that reads and that the caller's `accept` keeps, in folder order (hidden names skipped); a
// folder whose checkpoint cannot be read is not in the list, its name goes into `damaged` for a caller that must say it. A
// folder with no checkpoint is skipped. Reads only.
function readAll(dir, { accept = () => true, damaged = new Set() } = {}) {
  let names;
  try { names = fs.readdirSync(path.join(dir, 'items')).filter((n) => !n.startsWith('.')).sort(); } catch { return []; }
  const out = [];
  for (const name of names) {
    try { const cp = readCheckpoint(path.join(dir, 'items', name)); if (cp && accept(cp)) out.push(cp); } catch { damaged.add(name); }
  }
  return out;
}

// A checkpoint's `item` ("owner/repo#N") -> { repo, number }, or null when it is not shaped so.
const itemOf = (key) => { const m = /^(.+)#(\d+)$/.exec(typeof key === 'string' ? key : ''); return m ? { repo: m[1], number: Number(m[2]) } : null; };

// Every readable checkpoint whose item is shaped "owner/repo#N" (itemOf), in folder order: what `engine status`, `engine
// check` and `engine pause` read. `damaged` collects the folder names whose checkpoint cannot be read; they still hold one.
const readItems = (dir, damaged = new Set()) => readAll(dir, { accept: (cp) => itemOf(cp.item) !== null, damaged });

// Which step a checkpoint's `last` leads to next (#6384): a pure function of the checkpoint, read by the step machine
// (run-item.js) and by `engine status`.
function phaseOf(cp) {
  const { CLAIM, WORKSPACE, IMPLEMENT, COMMIT, AFFECTED, READ } = STEPS;
  const is = (where) => cp.last.station === where.station && cp.last.step === where.step;
  if (is(CLAIM)) return 'workspace';
  if (is(WORKSPACE)) return 'implement';
  if (is(IMPLEMENT)) return cp.last.try > (cp.ends || []).length ? 'checks' : 'implement';
  if (is(COMMIT)) return 'test';
  if (is(AFFECTED)) return 'review';
  if (is(READ)) return cp.last.try > (cp.ends || []).length ? 'route' : 'review'; // #6385
  return 'unknown';
}

// Every resume calls this first. -> { replayed, written, checkpoint } (checkpoint null when the item has none).
function replayPending({ dir, itemDir: item, now, account, validate }) {
  const checkpoint = readCheckpoint(item);
  if (!checkpoint || !checkpoint.pending) return { replayed: false, written: false, checkpoint };
  const { written } = appendEvent({ dir, event: checkpoint.pending, now, account, validate });
  const cleared = writeCheckpoint(item, bump(checkpoint, { pending: undefined }), now);
  return { replayed: true, written, checkpoint: cleared };
}

const readCard = (item) => files.readText(file(item, 'handoff-card.txt'));
const writeCard = (item, text) => files.writeAtomic(file(item, 'handoff-card.txt'), text);
// The restore of a try that started with no card: the file is removed (a link is refused, never followed); absent is fine.
function removeCard(item) {
  const target = file(item, 'handoff-card.txt');
  files.refuseLink(target);
  fs.rmSync(target, { force: true });
}

function readObject(item, name) {
  const parsed = readJson(item, name);
  if (parsed !== null && !isObject(parsed)) throw named('CHECKPOINT_UNPARSEABLE', `${name} is not an object`);
  return parsed;
}
function writeObject(item, name, value) {
  if (!isObject(value)) throw named('CHECKPOINT_INVALID', `${name} must be an object`);
  files.writeJsonAtomic(file(item, name), value);
}
const readAdmit = (item) => readObject(item, 'admit.json');
const writeAdmit = (item, admit) => writeObject(item, 'admit.json', admit);
const readMaterial = (item) => readObject(item, 'material.json');
const writeMaterial = (item, material) => writeObject(item, 'material.json', material);

// The resolved path of an items/{name} folder; refuses any other path (the only kind workspace.remove may act on).
// There is no delete here: a folder a survivor of a worker can write goes only through workspace.remove (rename aside).
function assertItemFolder(item, what = 'the call') {
  const resolved = path.resolve(item);
  if (path.basename(path.dirname(resolved)) !== 'items') throw named('CHECKPOINT_BAD_ITEM', `${what} takes an items/{name} folder`);
  return resolved;
}

module.exports = {
  itemDir, checkpointErrors, readCheckpoint, writeCheckpoint, bump, move, replayPending, readAll, readItems, itemOf, phaseOf,
  readCard, writeCard, removeCard, readAdmit, writeAdmit, readMaterial, writeMaterial, assertItemFolder, ADDITIVE,
};
