'use strict';
// What a resume does about the engine that was stopped (#6384): who counts as a restart, and the sweep of what a killed
// engine can leave with no owner. Both are called by run-item.js, which re-exports them.
//
// isRestart(cp, { pid, bootId, alive }): the checkpoint's `engine` entry ({pid, bootId}, set while a worker step or Test
// runs) belongs to another process. true: that process is gone, or its boot is not this boot (its pid says nothing);
// 'live': another process of this boot with that pid is alive (two engines at once; the caller stops with one line);
// false: no entry, or this process's own.
//
// sweepLeftovers: the order is the contract. It runs on a restart and before every launch and Test (a worker or a test
// command the launcher could not see exit leaves its record too). First every recorded process is killed (`killRecorded` of
// worker.js): the one the last worker's tally names (the checkpoint's `worker`, or the last start's), and the one in each
// `workers/test-*.pid.json`. Each result is one line of the log (`notable` leaves the `gone` ones out). killRecorded's own
// answer decides, not whether `started` is set:
//   gone, killed                 go on
//   not-killed                   hold: it was signalled and was not seen to exit
//   not-identified               hold when the processes could not be listed (`listed: false`), or when the record has no
//                                start time and the boot is the same one (a process holds that pid and cannot be told from
//                                the dead worker); go on when the boot is another or the start time is a different one
// A pid file that cannot be read (a kill during its write) names no process. Under the same boot it holds while a process
// runs that started around the time the file was made (one whose start time cannot be read counts), or while the processes
// cannot be listed; it lets go when none does, or under another boot. Each is said.
// The boot is the one of the checkpoint's `engine`, else of its `bootId`.
// Only when nothing holds is anything removed: `workers/test-*/`, `workers/gone-*/`, `workers/test-*.pid.json` and the
// `worker-*.settings.json` of a dead engine in the settings directory. A hold removes nothing, so a pid file whose process
// is not killed stays with the directory it may still write to. A directory is renamed to a fresh `gone-{hex}` first and
// deleted by that name: a survivor may write under the name it knows, and could swap a part for a link while a delete
// walks it (worker.js's takeAway, workspace.js); a rename that fails deletes nothing and holds.
// `keep`: names directly under `workers/` this engine still holds open (the Build visit's package folders, run-item.js), neither
// renamed nor removed; the processes the pid files record are still killed.
// -> { hold, text, lines, notable }
const fs = require('node:fs');
const path = require('node:path');
const files = require('./files');
const { sameBoot } = require('./lock');
const { readTally } = require('./tally');
const { killRecorded, listProcesses } = require('./worker');
const { collapse } = require('./files');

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

// A command's process starts before its pid file is made, by at most two process listings.
const MADE_AFTER_MS = 10000;
const MADE_BEFORE_MS = 2000;

// The pids that may be the process of a pid file that cannot be read; null when the processes could not be listed.
function startedAround(file, workerDeps) {
  const st = fs.lstatSync(file);
  const made = st.birthtimeMs > 0 ? Math.min(st.birthtimeMs, st.mtimeMs) : st.mtimeMs;
  let processes;
  try { processes = ((workerDeps && workerDeps.listProcesses) || listProcesses)(); } catch { return null; }
  const near = (p) => {
    const started = Date.parse(`${p.started} UTC`);
    return Number.isNaN(started) || (started >= made - MADE_AFTER_MS && started <= made + MADE_BEFORE_MS);
  };
  return processes.filter(near).map((p) => p.pid);
}

function pidRecord(file) {
  let rec = null;
  try { rec = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* does not parse */ }
  return rec && Number.isInteger(rec.pid) && rec.pid > 1 ? rec : null;
}

// The last worker that was launched, or null.
function lastWorker(cp, number) {
  if (cp && cp.worker && typeof cp.worker.tally === 'string') return cp.worker;
  if (!cp || !(cp.starts > 0)) return null;
  const name = `build-${number}-${cp.starts}`;
  return { name, tally: `workers/${name}.tally.jsonl` };
}

async function sweepLeftovers({ itemDir, settingsDir, cp, number, deps, bootId, keep = [] }) {
  const workers = path.join(itemDir, 'workers');
  const lines = [];
  const notable = [];
  const holds = [];
  const say = (line) => { lines.push(line); notable.push(line); };
  const boot = cp && cp.engine ? cp.engine.bootId : ((cp && cp.bootId) || null);
  const sameAsRecorded = sameBoot(boot, bootId);
  const records = [];
  const last = lastWorker(cp, number);
  if (last) {
    let rec = null;
    try { rec = readTally(path.join(itemDir, last.tally)).worker; } catch { /* never launched: no tally */ }
    if (rec) records.push({ what: `worker ${collapse(last.name, 60)}`, record: rec });
  }
  for (const name of names(workers).filter((n) => PID_FILE.test(n))) {
    const file = path.join(workers, name);
    const what = `test command ${collapse(name, 60)}`;
    const record = pidRecord(file);
    if (record) { records.push({ what, record }); continue; }
    const pids = sameAsRecorded ? startedAround(file, deps.workerDeps) : [];
    if (pids !== null && pids.length === 0) {
      say(`${what}: its record cannot be read; ${sameAsRecorded ? 'no process that started when it was made runs' : 'the machine was started again since'}`);
      continue;
    }
    say(`${what}: its record cannot be read`);
    holds.push(pids === null ? `the record ${collapse(name, 60)} cannot be read and the processes could not be listed`
      : `the record ${collapse(name, 60)} cannot be read, and ${pids.length} process(es) that started when it was made still run (${pids.slice(0, 5).join(', ')})`);
  }
  for (const { what, record } of records) {
    const { pid } = record;
    const r = await killRecorded(record, deps.workerDeps);
    const noStart = typeof record.started !== 'string';
    const line = `${what}: process ${pid}: ${r.result}${r.notes.length ? ` (${r.notes.map((n) => collapse(n, 100)).join('; ')})` : ''}`;
    if (r.result === 'gone') lines.push(line); else say(line);
    if (r.result === 'not-killed') holds.push(`process ${pid} (${what}) was signalled and was not seen to exit`);
    else if (r.result === 'not-identified' && r.listed === false) holds.push(`the processes could not be listed, so process ${pid} (${what}) cannot be told apart`);
    else if (r.result === 'not-identified' && noStart && sameAsRecorded) holds.push(`process ${pid} (${what}) has no recorded start time and a process holds that pid`);
  }
  if (holds.length) return { hold: true, text: `a process that may still write is not accounted for: ${holds.join('; ')}`, lines, notable };
  const failed = [];
  for (const name of names(workers)) {
    if (keep.includes(name)) continue;
    const target = path.join(workers, name);
    if (PID_FILE.test(name)) { try { fs.rmSync(target, { force: true }); } catch { failed.push(name); } continue; }
    if (!/^(?:test|gone)-/.test(name)) continue;
    const aside = path.join(workers, `gone-${files.hex(8)}`);
    try { fs.renameSync(target, aside); files.removeTree(aside); } catch { failed.push(name); }
  }
  for (const name of names(settingsDir)) {
    const m = SETTINGS.exec(name);
    if (!m || Number(m[1]) === deps.pid) continue;
    try { fs.rmSync(path.join(settingsDir, name), { force: true }); } catch { failed.push(name); }
  }
  if (failed.length) return { hold: true, text: `a leftover of the stopped engine could not be removed: ${failed.map((n) => collapse(n, 60)).join(', ')}`, lines, notable };
  return { hold: false, text: null, lines, notable };
}

module.exports = { isRestart, sweepLeftovers };
