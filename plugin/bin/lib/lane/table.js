'use strict';
// The per-repository weights table of the machine lane (#6855): the hook's
// lock-free reader (readTable, lookupCall) and the writers' one locked frame
// (updateTable) that nominate and the later writers go through. Nothing on the
// reader path starts a process.
const fs = require('fs');
const path = require('path');
const { tableFile, weightsDir, TABLE_RUNS_KEPT } = require('./paths');
const { withLaneLock } = require('./lock');
const { writeFileAtomic } = require('../atomic-write');
const { waitBoundMs, usualRunMs } = require('./wait-bound');

const HEAVY_COST_MS = 5000;
const JUDGE_AFTER = 3;
const RECENT = TABLE_RUNS_KEPT;
const NOT_HEAVY_DAYS = 7;
const MEASURING_DAYS = 7;
const IDLE_CORES = 0.5;
const DAY_MS = 86400000;
const TABLE_DIR_MODE = 0o700;
const TABLE_FILE_MODE = 0o600;

const isCount = (v) => Number.isFinite(v) && v >= 0;
const isPlain = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

function checkNow(now) {
  if (!Number.isFinite(now)) throw new TypeError('now must be a finite number of milliseconds');
}

const setOwn = (o, k, v) => Object.defineProperty(o, k, { value: v, enumerable: true, writable: true, configurable: true });
const emptyTable = (key) => ({ v: 1, repositoryKey: key, repository: null, rows: {} });

// -> { kind: 'table', table } | { kind: 'refusal' } | { kind: 'unparseable' }
function parseTable(text) {
  let t;
  try { t = JSON.parse(text); } catch { return { kind: 'unparseable' }; }
  if (!isPlain(t)) return { kind: 'unparseable' };
  if (t.v === 1 && isPlain(t.rows)) return { kind: 'table', table: t };
  if (Object.hasOwn(t, 'v') && t.v !== 1) return { kind: 'refusal' };
  return { kind: 'unparseable' };
}

// The tables in the weights folder that name their repository: [{ repositoryKey, repository }], each file judged by
// parseTable, so a file readTable would treat as empty is never listed. An absent folder is no tables; any other
// error reading the folder is thrown, so an unreadable folder is never mistaken for an empty one.
function listTables(home) {
  let names;
  try {
    names = fs.readdirSync(weightsDir(home));
  } catch (err) {
    if (err && err.code === 'ENOENT') return [];
    throw err;
  }
  const found = [];
  for (const name of names.filter((n) => n.endsWith('.json'))) {
    let text;
    try { text = fs.readFileSync(path.join(weightsDir(home), name), 'utf8'); } catch { continue; }
    const parsed = parseTable(text);
    if (parsed.kind !== 'table') continue;
    const { repositoryKey, repository } = parsed.table;
    if (typeof repositoryKey === 'string' && typeof repository === 'string') found.push({ repositoryKey, repository });
  }
  return found;
}

function isUnknown(row, now) {
  if (!isPlain(row) || row.state !== 'not-heavy') return false;
  const at = Date.parse(row.judgedAt);
  return Number.isFinite(at) && now - at > NOT_HEAVY_DAYS * DAY_MS;
}

function readTable(home, key, { now = Date.now() } = {}) {
  checkNow(now);
  let text;
  try { text = fs.readFileSync(tableFile(home, key), 'utf8'); } catch { return emptyTable(key); }
  const parsed = parseTable(text);
  if (parsed.kind !== 'table') return emptyTable(key);
  const t = parsed.table;
  const rows = {};
  for (const name of Object.keys(t.rows)) {
    const row = t.rows[name];
    setOwn(rows, name, isUnknown(row, now) ? { ...row, state: 'unknown' } : row);
  }
  return { v: 1, repositoryKey: t.repositoryKey ?? key, repository: t.repository ?? null, rows };
}

function lookupCall(table, commands) {
  const out = { heavy: false, weight: null, usualRunMs: null, waitBoundMs: null, takesLaneItself: false, heavyNames: [], measuringNames: [], unknownNames: [] };
  const rows = isPlain(table && table.rows) ? table.rows : {};
  let runSum = 0;
  let runKnown = true;
  for (const { name } of commands) {
    const row = Object.hasOwn(rows, name) ? rows[name] : undefined;
    const state = isPlain(row) ? row.state : undefined;
    if (state === 'heavy') {
      out.heavyNames.push(name);
      const w = Number.isFinite(row.weight) && row.weight > 0 ? row.weight : 1;
      out.weight = Math.max(out.weight ?? 0, w);
      if (isCount(row.usualRunMs)) runSum += row.usualRunMs; else runKnown = false;
      if (row.takesLaneItself === true) out.takesLaneItself = true;
    } else if (state === 'measuring') {
      out.measuringNames.push(name);
    } else if (state !== 'not-heavy') {
      out.unknownNames.push(name);
    }
  }
  if (out.heavyNames.length > 0) {
    out.heavy = true;
    out.usualRunMs = runKnown ? runSum : null;
    out.waitBoundMs = waitBoundMs(out.usualRunMs);
  }
  return out;
}

function latestActivity(row) {
  const times = [Date.parse(row.nominatedAt)];
  const last = Array.isArray(row.runs) ? row.runs.at(-1) : undefined;
  if (isPlain(last)) times.push(Date.parse(last.at));
  const ok = times.filter(Number.isFinite);
  return ok.length === 0 ? NaN : Math.max(...ok);
}

// The one writer frame: lock, read, drop stale measuring rows, change, one
// atomic rename. A change that returns null writes nothing, so the drop and the
// unparseable-file replace never reach disk alone. Throws on a lock timeout or
// a read error other than ENOENT. Command names keep argument words as typed, so a call can carry
// a secret into the table: the directory is created 0700 and the file written 0600.
function updateTable(home, key, { now = Date.now(), waitMs, env } = {}, change) {
  checkNow(now);
  return withLaneLock(home, () => {
    const file = tableFile(home, key);
    let table = emptyTable(key);
    try {
      const parsed = parseTable(fs.readFileSync(file, 'utf8'));
      if (parsed.kind === 'refusal') return null;
      if (parsed.kind === 'table') table = parsed.table;
    } catch (e) {
      if (!e || e.code !== 'ENOENT') throw e;
    }
    for (const name of Object.keys(table.rows)) {
      const row = table.rows[name];
      if (!isPlain(row)) continue;
      if (!Array.isArray(row.runs)) row.runs = [];
      if (row.state !== 'measuring') continue;
      const last = latestActivity(row);
      if (Number.isFinite(last) && now - last > MEASURING_DAYS * DAY_MS) delete table.rows[name];
    }
    const result = change(table);
    if (result === null) return null;
    fs.mkdirSync(weightsDir(home), { recursive: true, mode: TABLE_DIR_MODE });
    writeFileAtomic(file, JSON.stringify(table), { mode: TABLE_FILE_MODE });
    return result;
  }, { waitMs, env });
}

function nominate(home, key, repository, names, { now = Date.now(), waitMs, env } = {}) {
  return updateTable(home, key, { now, waitMs, env }, (table) => {
    const added = {};
    for (const name of names) {
      const held = Object.hasOwn(table.rows, name) ? table.rows[name] : undefined;
      const known = isPlain(held) && ['heavy', 'measuring', 'not-heavy'].includes(held.state) && !isUnknown(held, now);
      if (known) continue;
      setOwn(added, name, { state: 'measuring', source: 'learned', nominatedAt: new Date(now).toISOString(), judgedAt: null, reason: null, weight: null, usualRunMs: null, costMedianMs: null, startsDocker: false, takesLaneItself: false, runs: [] });
    }
    if (Object.keys(added).length === 0) return null;
    for (const name of Object.keys(added)) setOwn(table.rows, name, added[name]);
    table.repository = repository;
    return added;
  });
}

// The middle value of a sorted copy, or the mean of the two middle values for
// an even count; NaN for no values.
function median(numbers) {
  const s = [...numbers].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[m] : (s[m - 1] + s[m]) / 2;
}

// Every derived field from row.runs, never incrementally.
const numberedRuns = (row) => row.runs.filter((r) => isPlain(r) && isCount(r.cpuMs));

function recompute(row) {
  const costs = numberedRuns(row).map((r) => r.cpuMs);
  row.usualRunMs = usualRunMs(row.runs);
  row.costMedianMs = costs.length === 0 ? null : Math.round(median(costs));
  row.startsDocker = row.runs.some((r) => isPlain(r) && r.startsDocker === true);
}

function judge(row, now) {
  const numbered = numberedRuns(row);
  const before = row.state;
  if (median(numbered.map((r) => r.cpuMs)) < HEAVY_COST_MS) Object.assign(row, { state: 'not-heavy', reason: 'under-cost', weight: null });
  else {
    const roomy = numbered.filter((r) => r.withRoom && r.wallMs > 0);
    const rate = roomy.length >= JUDGE_AFTER ? median(roomy.map((r) => r.cpuMs / r.wallMs)) : null;
    if (rate !== null && rate < IDLE_CORES) Object.assign(row, { state: 'not-heavy', reason: 'idles', weight: null });
    else Object.assign(row, { state: 'heavy', reason: null, weight: rate === null ? 1 : Math.max(1, Math.round(rate)) });
  }
  if (row.state !== before) row.judgedAt = new Date(now).toISOString();
}

function recordMeasurement(home, key, name, run, { now = Date.now(), waitMs } = {}) {
  checkNow(now);
  if (!isPlain(run) || !isCount(run.wallMs)) throw new TypeError('run.wallMs must be a finite non-negative number of milliseconds');
  const entry = { at: Number.isFinite(Date.parse(run.at)) ? run.at : new Date(now).toISOString(), wallMs: run.wallMs, cpuMs: isCount(run.cpuMs) ? run.cpuMs : null, withRoom: run.withRoom === true, startsDocker: run.startsDocker === true, workers: null, exitCode: null };
  return updateTable(home, key, { now, waitMs }, (table) => {
    const row = Object.hasOwn(table.rows, name) ? table.rows[name] : undefined;
    if (!isPlain(row) || row.source === 'declared' || row.source === 'gate') return null;
    row.runs = [...row.runs.filter(isPlain), entry].slice(-RECENT);
    recompute(row);
    const numbered = numberedRuns(row).length;
    if ((row.state === 'measuring' && numbered >= JUDGE_AFTER) || (row.state === 'heavy' && numbered > 0)) judge(row, now);
    return row;
  });
}

// A declared test command or the gate: heavy from its first run, weight = workers.
function writeDeclared(home, key, repository, name, { source, workers, wallMs, cpuMs, exitCode, takesLaneItself }, { now = Date.now(), waitMs } = {}) {
  checkNow(now);
  if (source !== 'declared' && source !== 'gate') throw new TypeError("source must be 'declared' or 'gate'");
  if (!Number.isInteger(workers) || workers < 1) throw new TypeError('workers must be an integer of at least 1');
  if (!isCount(wallMs)) throw new TypeError('wallMs must be a finite non-negative number of milliseconds');
  const entry = { at: new Date(now).toISOString(), wallMs, cpuMs: isCount(cpuMs) ? cpuMs : null, withRoom: false, startsDocker: false, workers, exitCode: Number.isInteger(exitCode) ? exitCode : null };
  return updateTable(home, key, { now, waitMs }, (table) => {
    let row = Object.hasOwn(table.rows, name) ? table.rows[name] : undefined;
    const isNew = !isPlain(row);
    if (isNew) row = { nominatedAt: null, judgedAt: null, startsDocker: false, runs: [] };
    const before = isNew ? undefined : row.state;
    Object.assign(row, { source, state: 'heavy', weight: workers, reason: null, takesLaneItself: takesLaneItself === true });
    row.runs = [...row.runs.filter(isPlain), entry].slice(-RECENT);
    recompute(row);
    if (row.state !== before) row.judgedAt = entry.at;
    setOwn(table.rows, name, row);
    table.repository = repository;
    return row;
  });
}

module.exports = { writeDeclared, HEAVY_COST_MS, JUDGE_AFTER, RECENT, NOT_HEAVY_DAYS, MEASURING_DAYS, IDLE_CORES, isCount, readTable, listTables, lookupCall, nominate, recordMeasurement };
