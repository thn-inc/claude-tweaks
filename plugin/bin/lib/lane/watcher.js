'use strict';
// The machine lane's watcher (order #6857): follows one held call's shell and writes what it cost. It
// holds the watch loop: owning the call's entry, finding and claiming the shell (shell-claim.js),
// sampling it (proc-read.js, command-cpu.js) and the outside load (outside-load.js), then the closing
// `run` line and the table measurements. It never signals or waits on a process. The shell search ends
// when the session is gone, when the call's marker file is gone (the call ended or never ran), or at
// SEARCH_BOUND_MS (#6852 F4); the watcher removes the marker when it ends. An entry missing at the
// instant the shell is recorded (a reap's take-and-put-back, #6852 F5) is written again, as the takeover does.
const path = require('node:path');
const { ensureOwnDir } = require('../suite-slot');
const { ensureEntriesDir, entriesDir, machine, TMP_VAR } = require('./paths');
const { acquireShell, releaseClaim } = require('./shell-claim');
const { totalsPids, commandCpu, idleCores, laneFigures, runningAlive, hasListedShell } = require('./command-cpu');
const { createOutsideLoad } = require('./outside-load');
const { callEntry } = require('./entries');

const FIRST_POLL_MS = 50;
const FIRST_POLL_FOR_MS = 5000;
const POLL_MS = 1000;
const GIVE_BACK_MS = 30000;
// The search's backstop for a call that never runs and fires no after-call event to remove its marker
// (a PreToolUse deny, a cancelled call): 10 minutes, well past any wait before a shell starts.
const SEARCH_BOUND_MS = 600000;

// --- The watch loop (spec Technical Approach, "Ownership", "Give-back and the late start", "The closing line") ---

const isWatched = (c) => c.state === 'heavy' || c.state === 'measuring';

/**
 * Follow one call: own its entry, find and claim its shell, sample it until it is gone, then remove
 * the entry and write the closing run line and each heavy or measuring command's measurement.
 * Every clock, listing and lane write comes from deps.
 */
async function watch({ spec, deps }) {
  const start = deps.now();
  const weighted = spec.weight !== null && spec.weight !== undefined;
  const watched = spec.commands.map((c, i) => ({ c, i })).filter(({ c }) => isWatched(c));
  const names = watched.map(({ c }) => c.name);
  const claimsDir = path.join(deps.tmp, 'claims');
  // Directory creation goes through the real fs on purpose: ensureOwnDir and ensureEntriesDir check
  // ownership and mode, which a fake fsImpl cannot answer. deps.fsImpl is the seam for the claim and
  // lock files, whose races are what the tests interleave.
  let dir = null;
  const runningEntry = (id, askedAt, startedAt) => callEntry({
    id, state: 'running', pid: deps.pid, callId: spec.callId, sessionId: spec.sessionId, asker: spec.asker,
    agentId: spec.agentId, repositoryKey: spec.repositoryKey, repository: spec.repository, worktree: spec.worktree,
    commands: names, weight: spec.weight, waitBoundMs: null, askedAt, startedAt, mode: spec.mode,
  });

  // Own: take over the hook's entry, write it again when gone, or write a new one. Called inside the
  // failure path's try, so a throw here never rejects watch.
  let entryPath = null;
  let ownedEntry = null; // the last entry this watcher holds, so a vanished one can be written again
  const own = () => {
    ensureOwnDir(claimsDir, TMP_VAR);
    if (!weighted) return;
    dir = ensureEntriesDir(deps.tmp);
    const startedAt = new Date(start).toISOString();
    if (spec.mode === 'holding' && spec.entryId) {
      entryPath = path.join(dir, spec.entryId + '.json');
      try {
        const next = deps.updateEntry(entryPath, { pid: deps.pid });
        ownedEntry = next && typeof next === 'object' ? next : runningEntry(spec.entryId, spec.askedAt, startedAt);
      } catch (e) {
        if (!e || e.code !== 'ENOENT') throw e;
        ownedEntry = runningEntry(spec.entryId, spec.askedAt, startedAt);
        entryPath = deps.writeEntry(dir, ownedEntry);
      }
    } else {
      ownedEntry = runningEntry(deps.newEntryId({ now: start, pid: deps.pid }), spec.askedAt, startedAt);
      entryPath = deps.writeEntry(dir, ownedEntry);
    }
  };
  const giveBack = () => {
    if (entryPath) deps.takeForRemoval(entryPath);
    entryPath = null;
  };

  const outside = createOutsideLoad({
    home: deps.home, tmp: deps.tmp, hostname: deps.hostname, cores: deps.cores, appendLine: deps.appendLine, fsImpl: deps.fsImpl,
  });
  // Only a watcher that holds a running entry competes; an unreadable sample or a failed write skips
  // this observation (and the rest of that minute's tries) and never the call's own measurement.
  const observeOutside = (processes, at, readCpus) => {
    if (!entryPath || !outside.needsSample(at)) return;
    try {
      const rows = deps.readEntries(entriesDir(deps.tmp), { isPidAlive: deps.isAlive }).filter(runningAlive);
      const pids = new Set();
      for (const row of rows) {
        if (hasListedShell(row, processes)) totalsPids(row.entry.shellPid, processes).forEach((p) => pids.add(p));
      }
      const totals = deps.readCpuTotals([...pids]);
      outside.observe({
        now: at, cpus: readCpus(), figures: laneFigures({ rows, processes, totals }),
        laneWeight: rows.reduce((s, r) => s + (Number(r.entry.weight) || 0), 0),
      });
    } catch (_e) {
      try { outside.backOff(at); } catch (_e2) { /* skipped */ }
    }
  };

  let shellPid = null;
  let firstSeen;
  let late = false;
  let stopped = false;
  let removedHere = false; // this watcher removed the entry, so the closing line is its to write
  let lineAttempted = false; // the closing line is tried once, on any path
  const unsubs = [];
  // A signal removes the claim at once and leaves the entry and the log alone: the entry's owner is
  // then dead, which is what lets the next reader reap it.
  const stop = () => {
    stopped = true;
    if (shellPid !== null) releaseClaim({ claimsDir, shellPid, watcherPid: deps.pid, fsImpl: deps.fsImpl });
  };
  const runFields = () => {
    const line = {
      event: 'run',
      askedAt: late ? new Date(firstSeen).toISOString() : spec.askedAt,
      machine: machine({ hostname: deps.hostname, cores: deps.cores }).name,
      mode: spec.mode, repository: spec.repository, repositoryKey: spec.repositoryKey, worktree: spec.worktree,
      asker: spec.asker, commands: names, weight: weighted ? spec.weight : 0, waitedMs: late ? 0 : spec.waitedMs,
    };
    if (spec.startedWithoutRoom === true && !late) line.startedWithoutRoom = true;
    if (!weighted) line.measuring = true;
    return line;
  };
  // The failure ending: a held entry is removed and one watcher-gone line carries what is known. A
  // measuring-only call holds no entry and writes nothing (its run is a gap to readers); an entry
  // given back, or taken by someone else, means this watcher writes nothing on any path. Never throws.
  const goneEnd = (wallMs) => {
    try {
      if (lineAttempted) return;
      if (!removedHere) {
        if (!entryPath) return;
        const removed = deps.takeForRemoval(entryPath);
        entryPath = null;
        if (removed === null) return;
        removedHere = true;
      }
      const wall = wallMs === undefined ? (firstSeen === undefined ? 0 : deps.now() - firstSeen) : wallMs;
      lineAttempted = true;
      deps.appendLine(deps.home, {
        ...runFields(), wallMs: wall, cpuMs: null, withRoom: false, startsDocker: false, ended: 'watcher-gone',
      }, { now: deps.now });
    } catch (_e) { /* nothing escapes watch */ }
  };

  try {
    // The watcher outlives the session's terminal, so SIGHUP is ignored: without a handler its
    // default action would end the watcher.
    unsubs.push(deps.onSignal('SIGHUP', () => {}));
    unsubs.push(deps.onSignal('SIGTERM', stop));
    unsubs.push(deps.onSignal('SIGINT', stop));
    own();

    // Search: every FIRST_POLL_MS at first, then every POLL_MS; give the weight back at GIVE_BACK_MS.
    let gaveBack = false;
    let processes;
    for (;;) {
      // The marker is read before the listing (#6852 F4): a background call's after-call event removes
      // it at launch while its shell lives on, so a listing taken after the marker is seen gone still
      // holds that shell and gets one claim try; read after, a listing older than the shell would end
      // the search with the shell never claimed.
      const markerGone = typeof spec.callMarker === 'string' && !deps.fsImpl.existsSync(spec.callMarker);
      processes = deps.listProcesses();
      if (stopped) return;
      const at = deps.now();
      if (!processes.some((p) => p.pid === spec.sessionPid)) {
        giveBack();
        return;
      }
      shellPid = acquireShell({
        sessionPid: spec.sessionPid, callText: spec.callText, processes, claimsDir, watcherPid: deps.pid,
        now: at, fsImpl: deps.fsImpl, listProcesses: deps.listProcesses,
      });
      if (shellPid !== null) { firstSeen = at; break; }
      // The call ended or never ran (#6852 F4): its marker was gone before this listing, or the search has run its bound.
      if (markerGone || at - start >= SEARCH_BOUND_MS) {
        giveBack();
        return;
      }
      observeOutside(processes, at, deps.cpus);
      if (entryPath && at - start >= GIVE_BACK_MS) {
        giveBack();
        gaveBack = true;
      }
      await deps.sleep(at - start < FIRST_POLL_FOR_MS ? FIRST_POLL_MS : POLL_MS);
      if (stopped) return;
    }

    // Found: record the shell on the entry; a late shell gets a new running entry from first sight.
    late = weighted && gaveBack;
    if (late) {
      const seenAt = new Date(firstSeen).toISOString();
      ownedEntry = { ...runningEntry(deps.newEntryId({ now: firstSeen, pid: deps.pid }), seenAt, seenAt), shellPid };
      entryPath = deps.writeEntry(dir, ownedEntry);
    } else if (entryPath) {
      try {
        const next = deps.updateEntry(entryPath, { shellPid });
        if (next && typeof next === 'object') ownedEntry = next;
      } catch (e) {
        if (!e || e.code !== 'ENOENT') throw e;
        // Gone for an instant (a reap's take-and-put-back, #6852 F5): write it again with the same id.
        ownedEntry = { ...ownedEntry, pid: deps.pid, shellPid };
        entryPath = deps.writeEntry(dir, ownedEntry);
      }
    }

    // Follow: one sample at first sight, then every POLL_MS (from the start of one sample to the
    // start of the next) until the shell is gone.
    const assigned = new Map();
    const peaks = spec.commands.map(() => null);
    const docker = spec.commands.map(() => false);
    let callPeak = null;
    let readable = false; // some sample produced a call figure
    const sample = () => {
      let totals;
      try {
        totals = deps.readCpuTotals(totalsPids(shellPid, processes));
      } catch (_e) {
        totals = null;
      }
      const r = commandCpu({ shellPid, commands: spec.commands, processes, totals, assigned });
      r.byCommand.forEach((v, i) => { if (v !== null && (peaks[i] === null || v > peaks[i])) peaks[i] = v; });
      r.dockerByCommand.forEach((v, i) => { if (v) docker[i] = true; });
      if (r.callMs !== null) {
        readable = true;
        if (callPeak === null || r.callMs > callPeak) callPeak = r.callMs;
      }
    };
    sample();
    let prevCpus = deps.cpus();
    const intervals = [];
    let goneAt;
    let sampleStart = firstSeen;
    for (;;) {
      await deps.sleep(Math.max(0, POLL_MS - (deps.now() - sampleStart)));
      if (stopped) return;
      sampleStart = deps.now();
      processes = deps.listProcesses();
      if (stopped) return;
      const at = deps.now();
      const cpus = deps.cpus();
      intervals.push(idleCores(prevCpus, cpus));
      prevCpus = cpus;
      if (!processes.some((p) => p.pid === shellPid)) { goneAt = at; break; }
      observeOutside(processes, at, () => cpus);
      sample();
    }

    // End: only the process that removed the entry (or a measuring-only call) writes the line. No
    // sample with a call figure ends as a failure does.
    const wallMs = goneAt - firstSeen;
    const withRoom = intervals.length > 0 && intervals.every((x) => x !== null && x >= 1);
    if (!readable) {
      goneEnd(wallMs);
      return;
    }
    if (entryPath) {
      const removed = deps.takeForRemoval(entryPath);
      entryPath = null;
      if (removed === null) return;
      removedHere = true;
    }
    lineAttempted = true;
    deps.appendLine(deps.home, {
      ...runFields(),
      wallMs, cpuMs: callPeak, perCommand: watched.map(({ c, i }) => ({ name: c.name, cpuMs: peaks[i] })),
      withRoom, startsDocker: docker.some(Boolean), ended: 'done',
    }, { now: () => goneAt });
    const at = new Date(goneAt).toISOString();
    for (const { c, i } of watched) {
      try {
        deps.recordMeasurement(deps.home, spec.repositoryKey, c.name,
          { at, wallMs, cpuMs: peaks[i], withRoom, startsDocker: docker[i] }, { now: goneAt });
      } catch (_e) { /* one command's table write failing skips only that command */ }
    }
  } catch (_e) {
    if (!stopped) goneEnd();
  } finally {
    for (const unsub of unsubs) {
      try { if (typeof unsub === 'function') unsub(); } catch (_e) { /* gone */ }
    }
    if (shellPid !== null) releaseClaim({ claimsDir, shellPid, watcherPid: deps.pid, fsImpl: deps.fsImpl });
    if (typeof spec.callMarker === 'string') {
      try { deps.fsImpl.unlinkSync(spec.callMarker); } catch (_e) { /* already gone */ }
    }
  }
}

module.exports = { FIRST_POLL_MS, FIRST_POLL_FOR_MS, POLL_MS, GIVE_BACK_MS, SEARCH_BOUND_MS, watch };
