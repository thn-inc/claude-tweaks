'use strict';

// The test path's and the gate's decisions about the machine-wide heavy-run lane (#6860): whether this
// repository set a suite limit, which lane mode applies, whether the call that started this process
// already holds the lane (the ancestry look), what the lane would call this run, and how heavy the gate is.
// Never throws: a lane failure answers the slot as today (null, false, 'off' or a weight of 1), and nothing
// here prints. Only this module reads or writes <laneHome>/notices.json (added with the notices).
//
// Every function takes an env and an injectable deps bag (laneDefaults) so tests drive the clock, the
// sleep and the lane readers; the lane's own modules (plugin/bin/lib/lane/) stay the only stores.
//
// quoteWord comes from ./path lazily (inside ownCallName): path.js requires this module, and a top-level
// destructure here would see an unfinished export object whenever path.js is loaded first.

const os = require('os');
const { effectiveMode } = require('../lane/mode');
const { findHoldingEntry, waitForRoom } = require('../lane/queue');
const { laneHome, laneTmp, ensureEntriesDir, repositoryOf } = require('../lane/paths');
const { commandsOf } = require('../lane/names');
const { writeEntry, newEntryId, takeForRemoval, readEntries } = require('../lane/entries');
const { appendLine, readLines } = require('../lane/log');
const { readTable, writeDeclared } = require('../lane/table');
const { withLaneLock } = require('../lane/lock');
const { isPidAlive } = require('../suite-slot');
const { readDeclaration, resolveScopePath, DECLARATION_PATH } = require('../verify/declaration');

const POLICY_KEY = 'verify-suite-slots';

// "This repository set a limit": a declared count, an invalid or unreadable policy entry, or an entry whose
// source is anything but the schema default. The entry's value is never the question.
function repositorySetLimit({ declaredSlots, policyEntry }) {
  try {
    if (declaredSlots !== null && declaredSlots !== undefined) return true;
    if (!policyEntry || policyEntry.invalid) return true;
    return policyEntry.source !== 'default';
  } catch {
    return true;
  }
}

// The verify-suite-slots policy entry of the folder's repository ({ value, source, invalid? }), or null
// when it cannot be read.
function readPolicyEntry({ root, env }) {
  try {
    const { resolvePolicy, callerDeps } = require('../../resolve-policy');
    const out = resolvePolicy({ keys: [POLICY_KEY] }, callerDeps({ cwd: root, env, stderr: () => {} }));
    if (!out || out.code !== 0 || !out.result) return null;
    return out.result[POLICY_KEY] || null;
  } catch {
    return null;
  }
}

// The declared suiteSlots (null when none), or UNREADABLE for a declaration that exists but does not parse or
// validate: such a file may carry a limit, so it counts as one. A missing file is "not declared".
const UNREADABLE = Symbol('unreadable');
function readDeclaredSlots(root) {
  try {
    const r = readDeclaration(resolveScopePath(DECLARATION_PATH, root, root));
    if (!r.ok) return UNREADABLE;
    return r.decl ? r.decl.concurrency.suiteSlots : null;
  } catch {
    return UNREADABLE;
  }
}

function readLimitSet({ root, env }) {
  try {
    const declared = readDeclaredSlots(root);
    if (declared === UNREADABLE) return true;
    return repositorySetLimit({ declaredSlots: declared, policyEntry: readPolicyEntry({ root, env }) });
  } catch {
    return true;
  }
}

function laneDefaults(deps = {}) {
  return {
    effectiveMode, findHoldingEntry, waitForRoom, writeEntry, ensureEntriesDir, newEntryId, takeForRemoval,
    appendLine, readLines, readEntries, readTable, writeDeclared, withLaneLock,
    now: Date.now,
    sleep: (ms) => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); },
    homedir: os.homedir(),
    tmpdir: os.tmpdir(),
    platform: process.platform,
    hostname: os.hostname(),
    osImpl: os,
    isAlive: isPidAlive,
    ...deps,
  };
}

// What the queue and state functions read from deps (laneDeps fills the rest).
function queueDeps(env, d) {
  const q = {
    env, now: d.now, sleep: d.sleep, tmpdir: d.tmpdir, homedir: d.homedir, hostname: d.hostname,
    platform: d.platform, osImpl: d.osImpl, isAlive: d.isAlive,
  };
  if (d.listProcesses) q.listProcesses = d.listProcesses;
  return q;
}

function laneMode({ env, deps }) {
  try {
    const d = laneDefaults(deps);
    return d.effectiveMode({ home: laneHome(env, d.homedir), env, platform: d.platform }).mode;
  } catch {
    return 'off';
  }
}

// The lane entry of the call this process runs under, or null. Only a holding lane and a repository without
// a limit look; the look repeats because the watcher writes the entry shortly after the call starts.
function laneHoldsCall({ pid, env, limitSet, mode, deps, lookMs = 1000, everyMs = 50 }) {
  try {
    if (limitSet) return null;
    const d = laneDefaults(deps);
    if ((mode === undefined ? laneMode({ env, deps: d }) : mode) !== 'holding') return null;
    const start = d.now();
    for (;;) {
      const found = d.findHoldingEntry({ pid, deps: queueDeps(env, d) });
      if (found) return found;
      const elapsed = d.now() - start;
      if (elapsed >= lookMs) return null;
      d.sleep(Math.min(everyMs, lookMs - elapsed));
    }
  } catch {
    return null;
  }
}

// The name the lane's hook gives this call: the typed words, quoted, named by the lane's own naming.
function ownCallName({ cwd, words }) {
  try {
    const { quoteWord } = require('./path');
    const repo = repositoryOf(cwd);
    if (!repo) return null;
    const out = commandsOf(words.map(quoteWord).join(' '), { cwd, worktreeRoot: repo.worktreeRoot });
    return out.length === 1 ? out[0].name : null;
  } catch {
    return null;
  }
}

function coresOf(check) {
  const c = check && check.cost;
  if (!c || !(check.durationMs > 0)) return 0;
  const ms = (Number.isFinite(c.cpuUserMs) ? c.cpuUserMs : 0) + (Number.isFinite(c.cpuSystemMs) ? c.cpuSystemMs : 0);
  return ms / check.durationMs;
}

// The gate's weight: types and lint run together (their cores sum); every other check runs alone.
function gateWeight(checks) {
  try {
    let stage1 = 0;
    let max = 0;
    for (const check of checks) {
      const cores = coresOf(check);
      if (check.name === 'types' || check.name === 'lint') stage1 += cores;
      else max = Math.max(max, cores);
    }
    return Math.max(1, Math.round(Math.max(max, stage1)));
  } catch {
    return 1;
  }
}

module.exports = {
  repositorySetLimit, readPolicyEntry, readLimitSet, laneDefaults, queueDeps, laneMode, laneHoldsCall, ownCallName, gateWeight,
};
