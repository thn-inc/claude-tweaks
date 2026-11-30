'use strict';
// What a resume does about the engine that was stopped (#6384): who counts as a restart, and the sweep of what a killed
// engine can leave with no owner. Both are called by run-item.js, which re-exports them.
//
// isRestart(cp, { pid, bootId, alive }): the checkpoint's `engine` entry ({pid, bootId}, set while a worker step or Test
// runs) belongs to another process. true: that process is gone, or its boot is not this boot (its pid says nothing);
// 'live': another process of this boot with that pid is alive (two engines at once; the caller stops with one line);
// false: no entry, or this process's own.
//
// sweepLeftovers: the order is the contract. First every recorded process is killed (`killRecorded` of worker.js): the one
// the checkpoint's worker names, through its tally's process line, and the one in each `workers/test-*.pid.json`. Each
// result is one line of the log. killRecorded's own answer decides, not whether `started` is set:
//   gone, killed                 go on
//   not-killed                   hold: it was signalled and was not seen to exit
//   not-identified               hold when the processes could not be listed, or when the record has no start time and
//                                the boot is the same one (a process holds that pid and cannot be told from the dead
//                                worker); go on when the boot is another or the start time is a different one
// Only when nothing holds is anything removed: `workers/test-*/`, `workers/gone-*/`, `workers/test-*.pid.json` and the
// `worker-*.settings.json` of a dead engine in the settings directory. A hold removes nothing, so a pid file whose process
// is not killed stays with the directory it may still write to. -> { hold, text, lines }
const fs = require('node:fs');
const path = require('node:path');
const files = require('./files');
const { sameBoot } = require('./lock');
const { readTally } = require('./tally');
const { killRecorded } = require('./worker');
const { collapse } = require('./build');

function isRestart(cp, { pid, bootId, alive }) {
  const mine = cp && cp.engine;
  if (!mine) return false;
  if (mine.pid === pid && sameBoot(mine.bootId, bootId)) return false;
  if (sameBoot(mine.bootId, bootId) && mine.bootId !== null && bootId !== null && typeof alive === 'function' && alive(mine.pid)) return 'live';
  return true;
}

const SETTINGS = /^worker-(\d+)-[0-9a-f]+\.settings\.json$/;
const PID_FILE = /^test-.+\.pid\.json$/;

function names(dir) {
  try { return fs.readdirSync(dir); } catch (err) { if (err.code === 'ENOENT') return []; throw err; }
}

async function sweepLeftovers({ itemDir, settingsDir, cp, deps, bootId }) {
  const workers = path.join(itemDir, 'workers');
  const lines = [];
  const records = [];
  if (cp && cp.worker && typeof cp.worker.tally === 'string') {
    let rec = null;
    try { rec = readTally(path.join(itemDir, cp.worker.tally)).worker; } catch { /* never launched: no tally */ }
    if (rec) records.push({ what: `worker ${collapse(cp.worker.name, 60)}`, record: rec });
  }
  for (const name of names(workers).filter((n) => PID_FILE.test(n))) {
    let rec = null;
    try { rec = JSON.parse(fs.readFileSync(path.join(workers, name), 'utf8')); } catch { /* does not parse */ }
    records.push({ what: `test command ${collapse(name, 60)}`, record: rec });
  }
  const sameAsRecorded = sameBoot(cp && cp.engine ? cp.engine.bootId : null, bootId);
  const holds = [];
  for (const { what, record } of records) {
    const pid = record && Number.isInteger(record.pid) ? record.pid : null;
    const r = await killRecorded(record, deps.workerDeps);
    const listed = r.notes.some((n) => /could not be listed/.test(n));
    const noStart = !record || typeof record.started !== 'string';
    let line = `${what}: process ${pid}: ${r.result}`;
    if (r.notes.length) line += ` (${r.notes.map((n) => collapse(n, 100)).join('; ')})`;
    lines.push(line);
    if (r.result === 'not-killed') holds.push(`process ${pid} (${what}) was signalled and was not seen to exit`);
    else if (r.result === 'not-identified' && listed) holds.push(`the processes could not be listed, so process ${pid} (${what}) cannot be told apart`);
    else if (r.result === 'not-identified' && noStart && sameAsRecorded) holds.push(`process ${pid} (${what}) has no recorded start time and a process holds that pid`);
  }
  if (holds.length) return { hold: true, text: `a process that may still write is not accounted for: ${holds.join('; ')}`, lines };
  const failed = [];
  for (const name of names(workers)) {
    const target = path.join(workers, name);
    if (PID_FILE.test(name)) { try { fs.rmSync(target, { force: true }); } catch { failed.push(name); } continue; }
    if (!/^(?:test|gone)-/.test(name)) continue;
    try { files.removeTree(target); } catch { failed.push(name); }
  }
  for (const name of names(settingsDir)) {
    const m = SETTINGS.exec(name);
    if (!m || Number(m[1]) === deps.pid) continue;
    try { fs.rmSync(path.join(settingsDir, name), { force: true }); } catch { failed.push(name); }
  }
  if (failed.length) return { hold: true, text: `a leftover of the stopped engine could not be removed: ${failed.map((n) => collapse(n, 60)).join(', ')}`, lines };
  return { hold: false, text: null, lines };
}

module.exports = { isRestart, sweepLeftovers };
