'use strict';

// The test path's and the gate's decisions about the machine-wide heavy-run lane (#6860): whether this
// repository set a suite limit, which lane mode applies, whether the call that started this process
// already holds the lane (the ancestry look), what the lane would call this run, and how heavy the gate is.
// Never throws: a lane failure answers the slot as today (null, false, 'off' or a weight of 1), and nothing
// here prints. Only this module reads or writes <laneHome>/notices.json (the first-hold notice's once-per-repository record).
//
// Every function takes an env and an injectable deps bag (laneDefaults) so tests drive the clock, the
// sleep and the lane readers; the lane's own modules (plugin/bin/lib/lane/) stay the only stores.
//
// quoteWord comes from ./path lazily (inside ownCallName): path.js requires this module, and a top-level
// destructure here would see an unfinished export object whenever path.js is loaded first.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { effectiveMode } = require('../lane/mode');
const { findHoldingEntry, waitForRoom } = require('../lane/queue');
const { laneHome, laneTmp, ensureEntriesDir, entriesDir, repositoryOf, machine } = require('../lane/paths');
const { commandsOf } = require('../lane/names');
const { writeEntry, newEntryId, takeForRemoval, readEntries } = require('../lane/entries');
const { appendLine, readLines } = require('../lane/log');
const { readTable, writeDeclared } = require('../lane/table');
const { waitBoundMs } = require('../lane/wait-bound');
const { laneCapacity } = require('../lane/weight');
const { withLaneLock } = require('../lane/lock');
const { writeFileAtomic } = require('../atomic-write');
const { isPidAlive } = require('../suite-slot');
const { readDeclaration, resolveScopePath, DECLARATION_PATH } = require('../verify/declaration');

const POLICY_KEY = 'verify-suite-slots';

const FIRST_HOLD_NOTICE = "verify: this machine's lane now holds heavy runs, so this repository's suites no longer wait for a slot and may run side by side. If they share a database or a port, set concurrency.suiteSlots: 1 in .claude-tweaks/verify-scope.json.";

const pad2 = (n) => String(n).padStart(2, '0');
const clockText = (ms) => { const t = new Date(ms); return pad2(t.getHours()) + ':' + pad2(t.getMinutes()); };

function collisionText(worktree, fromMs, toMs) {
  return `verify: these tests failed while another suite of this repository was running (${worktree}, ${clockText(fromMs)} to ${clockText(toMs)}). This repository set no limit, so its suites run side by side on this machine. If they share a database or a port, set concurrency.suiteSlots: 1 in .claude-tweaks/verify-scope.json.`;
}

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

// The one composition of "set a limit". The callers that already hold the declared count or the policy entry
// pass them; undefined reads them here.
function readLimitSet({ root, env, declaredSlots, policyEntry }) {
  try {
    const declared = declaredSlots === undefined ? readDeclaredSlots(root) : declaredSlots;
    if (declared === UNREADABLE) return true;
    return repositorySetLimit({ declaredSlots: declared, policyEntry: policyEntry === undefined ? readPolicyEntry({ root, env }) : policyEntry });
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
    proc: process,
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

// The row's weight in this repository's weights table, or null (no row, no repository, unreadable).
function rowWeight({ cwd, name, env, deps }) {
  try {
    const row = tableRow({ cwd, name, env, deps });
    return row && Number.isFinite(row.weight) ? row.weight : null;
  } catch {
    return null;
  }
}

function tableRow({ cwd, name, env, deps }) {
  const d = laneDefaults(deps);
  const repo = repositoryOf(cwd);
  if (!repo || name === null || name === undefined) return null;
  const table = d.readTable(laneHome(env, d.homedir), repo.key, { now: d.now() });
  return Object.hasOwn(table.rows, name) ? table.rows[name] : null;
}

const SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP'];
const NO_HOLD = () => ({ startedWithoutRoom: false, waitedMs: 0, release() {} });

// Takes the lane for a run that already holds its slot: one kind "self" entry, and on release one run line.
// holding waits for room (at most the row's wait bound, then starts without room); recording only writes the
// running entry. A no-op hold on mode off, no repository, no name, or any failure.
function takeLaneAfterSlot({ cwd, name, weight, mode, env, deps }) {
  try {
    if ((mode !== 'holding' && mode !== 'recording') || name === null || name === undefined) return NO_HOLD();
    const d = laneDefaults(deps);
    const repo = repositoryOf(cwd);
    if (!repo) return NO_HOLD();
    const home = laneHome(env, d.homedir);
    const tmp = laneTmp(env, d.tmpdir);
    const row = tableRow({ cwd, name, env, deps: d });
    const askedAt = new Date(d.now()).toISOString();
    const entry = {
      v: 1, id: d.newEntryId({ now: d.now() }), kind: 'self', state: 'waiting', pid: process.pid, shellPid: null,
      callId: null, sessionId: null, asker: null, agentId: null, repositoryKey: repo.key, repository: repo.repository,
      worktree: repo.worktree, commands: [name], weight,
      waitBoundMs: waitBoundMs(row && Number.isFinite(row.usualRunMs) ? row.usualRunMs : null),
      askedAt, startedAt: null, mode,
    };
    let waitedMs = 0;
    let startedWithoutRoom = false;
    if (mode === 'holding') {
      // holdSlot's signal listeners are registered by now, and a JS listener cannot run while waitForRoom blocks
      // the thread; its presence also turns off Node's default exit. Take them off for the wait so a signal ends
      // the process (the slot lock and the waiting entry are reclaimed by their dead-pid rules), then put them back.
      const proc = d.proc;
      const parked = SIGNALS.map((sig) => [sig, proc.listeners(sig)]);
      for (const [sig] of parked) proc.removeAllListeners(sig);
      let r;
      try {
        r = d.waitForRoom({ entry, deps: queueDeps(env, d) });
      } finally {
        for (const [sig, fns] of parked) for (const fn of fns) proc.on(sig, fn);
      }
      if (r.unavailable) return NO_HOLD();
      waitedMs = r.waitedMs;
      startedWithoutRoom = r.startedWithoutRoom === true;
    } else {
      d.writeEntry(d.ensureEntriesDir(tmp), { ...entry, state: 'running', startedAt: askedAt });
    }
    const file = path.join(entriesDir(tmp), entry.id + '.json');
    let released = false;
    return {
      startedWithoutRoom, waitedMs,
      release({ wallMs, cpuMs }) {
        if (released) return;
        released = true;
        try {
          if (!d.takeForRemoval(file)) return;
          const line = {
            event: 'run', askedAt, machine: machine({ hostname: d.hostname, cores: laneCapacity({ osImpl: d.osImpl }) }).name,
            mode, repository: repo.repository, repositoryKey: repo.key, worktree: repo.worktree, asker: null,
            commands: [name], weight, waitedMs,
          };
          if (startedWithoutRoom) line.startedWithoutRoom = true;
          Object.assign(line, { wallMs, cpuMs, perCommand: [{ name, cpuMs }], withRoom: false, startsDocker: false, ended: 'done' });
          d.appendLine(home, line, { now: d.now });
        } catch { /* the lane fails open */ }
      },
    };
  } catch {
    return NO_HOLD();
  }
}

function writeRow({ cwd, name, source, workers, wallMs, cpuMs, exitCode, takesLaneItself, mode, env, deps }) {
  try {
    if ((mode !== 'recording' && mode !== 'holding') || name === null || name === undefined) return null;
    const d = laneDefaults(deps);
    const repo = repositoryOf(cwd);
    if (!repo) return null;
    return d.writeDeclared(laneHome(env, d.homedir), repo.key, repo.repository, name,
      { source, workers, wallMs, cpuMs, exitCode, takesLaneItself }, { now: d.now() });
  } catch {
    return null;
  }
}

// A declared test command's row: heavy from its first run, weight = workers.
function writeDeclaredRow({ cwd, name, workers, costLine, takesLaneItself, mode, env, deps }) {
  const c = costLine || {};
  const cpuMs = Number.isFinite(c.cpuUserMs) && Number.isFinite(c.cpuSystemMs) ? c.cpuUserMs + c.cpuSystemMs : null;
  return writeRow({ cwd, name, source: 'declared', workers, wallMs: c.wallMs, cpuMs, exitCode: c.exitCode, takesLaneItself, mode, env, deps });
}

// The gate's one row, named by its own call: weight from the checks' cores, cpu the sum of their cpu.
function writeGateRow({ cwd, name, checks, wallMs, exitCode, takesLaneItself, mode, env, deps }) {
  let cpuMs = null;
  try {
    for (const check of checks) {
      const c = check && check.cost;
      if (c && Number.isFinite(c.cpuUserMs) && Number.isFinite(c.cpuSystemMs)) cpuMs = (cpuMs || 0) + c.cpuUserMs + c.cpuSystemMs;
    }
  } catch { cpuMs = null; }
  return writeRow({ cwd, name, source: 'gate', workers: gateWeight(checks), wallMs, cpuMs, exitCode, takesLaneItself, mode, env, deps });
}

// The once-per-repository first-hold line: the text the first time a holding lane meets a repository that set
// no limit, null every time after (and for any other mode, a limit, no repository, or any failure). The
// read-modify-write of notices.json runs under the lane's lock, so two gates at once print it once.
function firstHoldNotice({ repositoryKey, mode, limitSet, env, deps, waitMs }) {
  try {
    if (mode !== 'holding' || limitSet || !repositoryKey) return null;
    const d = laneDefaults(deps);
    const home = laneHome(env, d.homedir);
    const file = path.join(home, 'notices.json');
    return d.withLaneLock(home, () => {
      let state = { v: 1, firstHold: {} };
      try {
        const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
        if (parsed && parsed.v === 1 && parsed.firstHold && typeof parsed.firstHold === 'object') state = parsed;
      } catch { /* missing or unparseable reads as empty */ }
      if (Object.hasOwn(state.firstHold, repositoryKey)) return null;
      state.firstHold[repositoryKey] = new Date(d.now()).toISOString();
      writeFileAtomic(file, JSON.stringify(state));
      return FIRST_HOLD_NOTICE;
    }, { waitMs, env });
  } catch {
    return null;
  }
}

// The collision line for a failed tests-family check: the earliest other-worktree run of this repository that
// overlapped the check's own span [startMs, endMs] and ran a command the weights table knows as declared or
// gate. Null when nothing overlapped, the repository set a limit, the mode is not holding, or on any failure.
function collisionNotice({ repositoryKey, worktree, startMs, endMs, mode, limitSet, env, deps }) {
  try {
    if (mode !== 'holding' || limitSet || !repositoryKey) return null;
    const d = laneDefaults(deps);
    const home = laneHome(env, d.homedir);
    const tmp = laneTmp(env, d.tmpdir);
    const rows = d.readTable(home, repositoryKey, { now: d.now() }).rows;
    const heavy = (commands) => Array.isArray(commands) && commands.some((n) => Object.hasOwn(rows, n) && (rows[n].source === 'declared' || rows[n].source === 'gate'));
    const day = (ms) => new Date(ms).toISOString().slice(0, 10);
    const spans = [];
    for (const l of d.readLines(home, { from: day(startMs - 86400000), to: day(endMs) })) {
      if (!l || l.event !== 'run') continue;
      const from = Date.parse(l.askedAt) + (Number.isFinite(l.waitedMs) ? l.waitedMs : 0);
      spans.push({ l, from, to: from + l.wallMs });
    }
    for (const { entry, alive } of d.readEntries(entriesDir(tmp), { isPidAlive: d.isAlive })) {
      if (!alive) continue;
      const from = Date.parse(entry.startedAt || entry.askedAt);
      spans.push({ l: entry, from, to: d.now() });
    }
    let best = null;
    for (const s of spans) {
      if (s.l.repositoryKey !== repositoryKey || s.l.worktree === worktree || !heavy(s.l.commands)) continue;
      if (!Number.isFinite(s.from) || !Number.isFinite(s.to) || s.from > endMs || s.to < startMs) continue;
      if (!best || s.from < best.from) best = s;
    }
    return best ? collisionText(best.l.worktree, best.from, best.to) : null;
  } catch {
    return null;
  }
}

module.exports = {
  FIRST_HOLD_NOTICE, collisionText, firstHoldNotice, collisionNotice,
  rowWeight, takeLaneAfterSlot, writeDeclaredRow, writeGateRow,
  repositorySetLimit, readPolicyEntry, readLimitSet, readDeclaredSlots, UNREADABLE, laneDefaults, queueDeps, laneMode, laneHoldsCall, ownCallName, gateWeight,
};
