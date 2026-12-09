'use strict';
// The machine lane's outside-load line (#6857): once a minute, one watcher writes how many cores were
// busy with work outside the lane, competing for the minute through an exclusive-create marker file.
const nodeFs = require('node:fs');
const path = require('node:path');
const { ensureOwnDir } = require('../suite-slot');
const { machine, TMP_VAR } = require('./paths');
const { idleCores } = require('./command-cpu');

const OUTSIDE_LOAD_EVERY_MS = 60000;
const MINUTE_START_SLACK_MS = 2000;
const MARKER_KEEP_MS = 600000;

// --- The outside-load line (spec Technical Approach, "Outside load") ---

const minuteName = (minuteMs) => new Date(minuteMs).toISOString().slice(0, 16).replace(':', '-');
const MARKER_NAME = /^(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})\.marker$/;

/**
 * One watcher's share of the once-a-minute outside-load line. A sample in minute m that finds a base
 * kept in minute m - 1 competes for that minute's marker (an exclusive create); the winner writes the
 * line. A base is only kept from a sample within MINUTE_START_SLACK_MS of its minute's start, so a
 * watcher that came late in a minute does not compete for it.
 */
function createOutsideLoad({ home, tmp, hostname, cores, appendLine, fsImpl = nodeFs }) {
  const dir = path.join(tmp, 'outside-load');
  let base = null;
  let backedOff = null; // the minute a failed read gave up on
  const minuteOf = (now) => Math.floor(now / OUTSIDE_LOAD_EVERY_MS);
  const canKeep = (now) => now - minuteOf(now) * OUTSIDE_LOAD_EVERY_MS <= MINUTE_START_SLACK_MS;

  function needsSample(now) {
    const m = minuteOf(now);
    if (backedOff === m) return false;
    if (base && base.minute === m) return false;
    return Boolean(base && base.minute === m - 1) || canKeep(now);
  }

  function compete({ now, cpus, figures, laneWeight }) {
    const idle = idleCores(base.cpus, cpus);
    const elapsed = now - base.now;
    if (idle === null || !(elapsed > 0)) return;
    ensureOwnDir(dir, TMP_VAR);
    const startMs = base.minute * OUTSIDE_LOAD_EVERY_MS;
    try {
      fsImpl.writeFileSync(path.join(dir, minuteName(startMs) + '.marker'), '', { flag: 'wx' });
    } catch (e) {
      if (e && e.code === 'EEXIST') return;
      throw e;
    }
    let rise = 0;
    for (const [id, figure] of figures) rise += figure - (base.figures.get(id) ?? 0);
    const busy = cpus.length - idle;
    const coresBusyOutside = Math.round(Math.max(0, busy - rise / elapsed) * 100) / 100;
    appendLine(home, {
      event: 'outside-load', at: new Date(startMs).toISOString(), machine: machine({ hostname, cores }).name,
      coresBusyOutside, laneWeight,
    }, { now: () => now });
    for (const name of fsImpl.readdirSync(dir)) {
      const m = MARKER_NAME.exec(name);
      if (!m || Date.parse(m[1] + 'T' + m[2] + ':' + m[3] + ':00.000Z') >= now - MARKER_KEEP_MS) continue;
      try { fsImpl.unlinkSync(path.join(dir, name)); } catch (_e) { /* gone */ }
    }
  }

  function observe({ now, cpus, figures, laneWeight }) {
    const m = minuteOf(now);
    if (base && base.minute === m) return;
    const prior = base && base.minute === m - 1 ? base : null;
    base = prior;
    try {
      if (prior) compete({ now, cpus, figures, laneWeight });
    } finally {
      base = canKeep(now) ? { minute: m, now, cpus, figures } : null;
    }
  }

  // A failed read is not retried for the rest of that minute.
  const backOff = (now) => { backedOff = minuteOf(now); };

  return { observe, needsSample, backOff };
}

module.exports = { OUTSIDE_LOAD_EVERY_MS, MINUTE_START_SLACK_MS, MARKER_KEEP_MS, createOutsideLoad };
