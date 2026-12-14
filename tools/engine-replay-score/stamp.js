'use strict';
// The scoring stamps (#7009): one stamp for each route, each a hash of that route's own part of the engine's process data
// and its own files (the table below), written by tools/engine-replay-score.js after a scoring run and checked by
// tests/bin-lib/engine/scored-stamp.test.js. The verdict rule lives in plugin/bin/lib/engine/stamps.js (one copy), and is
// recomputed against plugin/engine/bar.json every time: "has this route ever met its bar" is never latched.

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { normalise } = require('../../plugin/bin/lib/engine/conventions.js');
const { readStamps, readBar, evaluateRoute, isObj, own } = require('../../plugin/bin/lib/engine/stamps.js');
const { canonicalJson } = require('../../plugin/bin/lib/run-manifest/facts.js');
const { median } = require('../../plugin/bin/lib/engine/baseline.js');

const STAMP_PATH = 'plugin/engine/scored.json';
const BAR_PATH = 'plugin/engine/bar.json';
const PROCESS_PATH = 'plugin/engine/process.json';
const SCORED_DIRS = ['plugin/engine/briefs', 'docs/workers'];
// The scored-files table: each row also covers the route's part of plugin/engine/process.json. The medium route's parts
// add their own briefs to its row.
const ROUTE_ROWS = {
  small: { files: ['plugin/engine/briefs/implement.md', 'plugin/engine/briefs/needs.md', 'plugin/engine/briefs/review.md'], dirs: ['docs/workers'] },
  medium: { files: ['plugin/engine/briefs/plan.md', 'plugin/engine/briefs/task.md'], dirs: [] },
};
const NOTE = 'Scored on the replay set, not judged acceptable: a ritual gate, not a regression check. Rewrite it only by running node tools/engine-replay-score.js <replay set>.';
const RERUN = 'run node tools/engine-replay-score.js <replay set>';
const RESTORE = `restore it from git (git checkout -- ${STAMP_PATH})`;
const COMMIT = '  The tool writes plugin/engine/scored.json. Commit it to this pull request. No worker can make this test pass.';
const PROCESS_KEY = 'process.json#';

const sha256 = (text) => crypto.createHash('sha256').update(text).digest('hex');
const clone = (v) => (v === undefined || v === null ? v : JSON.parse(JSON.stringify(v)));

// Only a folder that is not there lists nothing: a folder that cannot be read, or an entry that is neither a file nor a
// folder (a link), throws, so a stamp is never written or passed over a set smaller than what is on disk.
function walk(root, rel, out) {
  let entries;
  try {
    entries = fs.readdirSync(path.join(root, rel), { withFileTypes: true });
  } catch (err) {
    if (err && err.code === 'ENOENT') return;
    throw err;
  }
  for (const e of entries) {
    // A hidden entry (.DS_Store, a swap file) or an editor backup is not tracked: stamping it would pass here and fail in CI.
    if (e.name.startsWith('.') || e.name.endsWith('~')) continue;
    const child = `${rel}/${e.name}`;
    if (e.isDirectory()) walk(root, child, out);
    else if (e.isFile()) out.push(child);
    else throw new Error(`${child} is neither a file nor a folder: the stamp scores only files`);
  }
}

// Only a path that is not there is no file: any other stat failure throws, as walk does, so a row file is never left out.
function isFile(p) {
  try {
    return fs.statSync(p).isFile();
  } catch (err) {
    if (err && (err.code === 'ENOENT' || err.code === 'ENOTDIR')) return false;
    throw err;
  }
}

function stampHash(root, names) {
  const h = crypto.createHash('sha256');
  for (const name of names) {
    const text = normalise(fs.readFileSync(path.join(root, name), 'utf8'));
    // Each file framed as name, byte length and text, so no two different file sets hash alike. Changing the framing
    // changes every hash: the committed stamp then fails until a scoring run rewrites it.
    h.update(`${name}\0${Buffer.byteLength(text, 'utf8')}\0${text}`);
  }
  return h.digest('hex');
}

// The route's part of the process data: its station list, each step of those stations with no routes tag or a tag naming
// the route (keyed "{station}.{step}"), its own limits, and every other top-level key, which every route shares.
function processPart(proc, route) {
  const list = own(proc.routes, route);
  const steps = {};
  for (const s of Array.isArray(list) ? list : []) {
    const station = own(proc.stations, s);
    for (const step of Array.isArray(station) ? station : []) {
      if (!isObj(step)) continue;
      if (Array.isArray(step.routes) && !step.routes.includes(route)) continue;
      // A step with no name, or a name repeated at its station, would let one step's key hide another's edit.
      if (typeof step.step !== 'string' || step.step === '') throw new Error(`${PROCESS_PATH}: station ${s} has a step with no name`);
      const key = `${s}.${step.step}`;
      if (Object.hasOwn(steps, key)) throw new Error(`${PROCESS_PATH}: station ${s} repeats the step name ${step.step}`);
      steps[key] = step;
    }
  }
  const shared = {};
  for (const [k, v] of Object.entries(proc)) if (!['routes', 'stations', 'limits'].includes(k)) shared[k] = v;
  const part = { route: list, steps };
  if ('limits' in proc) part.limits = own(proc.limits, route);
  part.shared = shared;
  return part;
}

// The files a row names: its own files that exist and every file under its folders.
function rowFiles(root, row) {
  const out = row.files.filter((f) => isFile(path.join(root, f)));
  for (const d of row.dirs) walk(root, d, out);
  return out;
}

// Every file some route's stamp scores: plugin/engine/process.json and each row's files. build-set.js leaves out a replay
// item whose merged change touches one (its scored path row).
function scoredFiles(root, { rows = ROUTE_ROWS } = {}) {
  const out = new Set();
  if (fs.existsSync(path.join(root, PROCESS_PATH))) out.add(PROCESS_PATH);
  for (const row of Object.values(rows)) for (const name of rowFiles(root, row)) out.add(name);
  return [...out].sort();
}

// route -> { hash, scored, files }: files keys are process.json#{route} and each existing row file's repository path.
function routeState(root, route, { rows = ROUTE_ROWS } = {}) {
  const row = own(rows, route);
  if (!row) throw new Error(`the route ${route} has no row in tools/engine-replay-score/stamp.js`);
  const files = {};
  const scored = [];
  const procFile = path.join(root, PROCESS_PATH);
  if (fs.existsSync(procFile)) {
    let proc;
    try {
      proc = JSON.parse(fs.readFileSync(procFile, 'utf8'));
    } catch (err) {
      throw new Error(`${PROCESS_PATH} does not parse: ${err.message}`);
    }
    files[`${PROCESS_KEY}${route}`] = sha256(canonicalJson(processPart(proc, route)));
    scored.push(PROCESS_PATH);
  }
  for (const name of rowFiles(root, row)) {
    files[name] = sha256(normalise(fs.readFileSync(path.join(root, name), 'utf8')));
    scored.push(name);
  }
  const keys = Object.keys(files).sort();
  const hash = sha256(keys.map((k) => `${k}\0${files[k]}\n`).join(''));
  const sortedFiles = Object.fromEntries(keys.map((k) => [k, files[k]]));
  return { hash, scored: [...new Set(scored)].sort(), files: sortedFiles };
}

// Read once, never checked first: a file that is not there is no stamp; any other failure names the file and its code.
function readStampFile(root) {
  let text;
  try {
    text = fs.readFileSync(path.join(root, STAMP_PATH), 'utf8');
  } catch (err) {
    if (err && err.code === 'ENOENT') return { ok: true, stamps: null };
    return { ok: false, error: `${STAMP_PATH}: cannot be read (${(err && err.code) || 'an error'})` };
  }
  const read = readStamps(text);
  if (!read.ok) return { ok: false, error: `${STAMP_PATH}: ${read.error}` };
  return { ok: true, stamps: read };
}

function writeStampFile(root, stamps) {
  const out = { note: NOTE, v: 2, routes: stamps.routes, history: stamps.history };
  fs.mkdirSync(path.dirname(path.join(root, STAMP_PATH)), { recursive: true });
  fs.writeFileSync(path.join(root, STAMP_PATH), `${JSON.stringify(out, null, 2)}\n`);
  return out;
}

// The share, in whole percent, of what the ran lines' visits were sent that was read from another visit's cache.
function cacheShare(ran) {
  const sum = { input: 0, cacheWrite: 0, cacheRead: 0 };
  for (const l of ran) for (const k of Object.keys(sum)) sum[k] += (l.tokens && l.tokens[k]) || 0;
  const all = sum.input + sum.cacheWrite + sum.cacheRead;
  return all === 0 ? 0 : Math.round((100 * sum.cacheRead) / all);
}

const round2 = (n) => Math.round(n * 100) / 100;

// One run for a stamp, counted from the printed lines (a not-run line counts as not passed and adds nothing else).
function runOf(lines, { date, items, of, weightsRead }) {
  const ran = lines.filter((l) => !l.notRun);
  const pointed = ran.filter((l) => typeof l.points === 'number').map((l) => l.points);
  const read = weightsRead && pointed.length > 0;
  return {
    date, items, of,
    passes: ran.filter((l) => l.pass === true).length,
    points: read ? round2(pointed.reduce((a, b) => a + b, 0)) : null,
    median: read ? round2(median(pointed)) : null,
    merged: ran.filter((l) => l.mergedTests === 'passed').length,
    ceilings: ran.filter((l) => l.ceilings > 0).length,
    cache: cacheShare(ran),
    pass: ran.filter((l) => l.pass === true).map((l) => l.item),
  };
}

// The comparison run frozen when a barred route's entry starts: the latest run of the beaten route on this route's items
// of the bar's size, its current entry first, then its history newest first. Its own fields are copied, so a later run
// appended to that entry never changes it.
function frozenAgainst(stamps, route, rule) {
  const beaten = own(stamps.routes, rule.beats);
  const entries = [...(beaten ? [beaten] : []), ...[...(own(stamps.history, rule.beats) || [])].reverse()];
  for (const e of entries) {
    const r = [...e.runs].reverse().find((x) => x.items === route && x.of === rule.of && Number.isInteger(x.passes));
    if (!r) continue;
    const a = { route: rule.beats, hash: e.hash, passes: r.passes, date: r.date, of: r.of, points: r.points, median: r.median, ceilings: r.ceilings };
    for (const k of Object.keys(a)) if (a[k] === undefined) delete a[k];
    return a;
  }
  return null;
}

// Pure: stamps (null, readStamps's result or a v 2 object) and one run -> the new v 2 stamps. A run on the route's current
// files is added to its entry; a run on changed files starts a new entry and moves the old one (a legacy one included) to
// the history.
function recordRun(stamps, { route, run, state, bar }) {
  const next = { v: 2, routes: clone((stamps && stamps.routes) || {}), history: clone((stamps && stamps.history) || {}) };
  if (!Object.hasOwn(next.history, route)) next.history[route] = [];
  const cur = own(next.routes, route);
  if (cur && !cur.legacy && cur.hash === state.hash) {
    cur.runs.push(clone(run));
  } else {
    if (cur) {
      next.history[route].push(cur);
      delete next.routes[route];
    }
    const entry = { hash: state.hash, scored: [...state.scored], files: { ...state.files }, runs: [clone(run)] };
    const rule = own(bar, route);
    if (isObj(rule)) {
      // Judged after the old entry moved to the history and before the new one is added, so ev counts every earlier
      // stamp and no more. A new entry is an attempt only while no stamp of the route has met its bar: once one met,
      // attempts no longer apply. against is frozen here, when the entry starts, so a later comparison run never moves it.
      const ev = evaluateRoute(next, bar, route);
      if (!ev.everMet) entry.attempt = ev.attempts + 1;
      entry.against = frozenAgainst(next, route, rule);
    }
    next.routes[route] = entry;
  }
  // The stored verdict and spread are advisory, for a person reading the file: no reader trusts them, every reader
  // recomputes both from the runs, against and the bar it is given.
  for (const [name, entry] of Object.entries(next.routes)) {
    if (!isObj(own(bar, name))) continue;
    const ev = evaluateRoute(next, bar, name);
    entry.verdict = ev.verdict;
    entry.spread = ev.spread;
  }
  return next;
}

// The refusal line when a new stamp of this route would be one attempt too many, else null. A run on the current entry's
// files adds a run and is never refused; once any of the route's stamps met its bar, attempts no longer apply.
function attemptRefusal(stamps, { route, state, bar }) {
  const rule = own(bar, route);
  if (!isObj(rule) || !stamps) return null;
  const cur = own(stamps.routes, route);
  if (cur && !cur.legacy && cur.hash === state.hash) return null;
  const ev = evaluateRoute(stamps, bar, route);
  if (ev.everMet || ev.attempts < rule.attempts) return null;
  const Route = route.charAt(0).toUpperCase() + route.slice(1);
  return `The ${route} route has had its ${rule.attempts} scored attempts and met its bar in neither. ${Route} items stay with the session lane in this order.`;
}

function pointsText(entry, route, runs) {
  const latest = [...entry.runs].reverse().find((r) => r.items === route);
  if (!latest || typeof latest.points !== 'number') return '';
  const p = latest.points * runs;
  if (p < 0.5) return ', under 1 point';
  const n = Math.round(p);
  return `, about ${n} point${n === 1 ? '' : 's'}`;
}

const VERDICT_WORDS = { met: 'met its bar', 'under its bar': 'is under its bar', incomplete: 'has not met its bar yet' };

function message(first, route, stamps, bar) {
  const entry = stamps.routes[route];
  const ev = evaluateRoute(stamps, bar, route);
  let third;
  if (ev.verdict === null) {
    third = `  This route has no bar: one run on its ${route} items${pointsText(entry, route, 1)}.`;
  } else {
    const runs = ev.needsNext;
    third = `  The last stamp of this route ${VERDICT_WORDS[ev.verdict]}: ${runs === 1 ? 'one run' : 'two runs'}${pointsText(entry, route, runs)}.`;
  }
  return [
    `scored-stamp · ${first}`,
    `  A score is the maintainer's to start:  node tools/engine-replay-score.js <the replay set> --route ${route}`,
    third,
    COMMIT,
  ];
}

// The legacy branch, for a v 1 stamp: today's whole-file hash over the stamp's own scored list. Removal condition: delete
// it in the first change to stamp.js after the committed stamp is v 2 and no entry in its routes is legacy (the small
// route has been rescored).
function legacyChanged(root, entry, st) {
  if (st.scored.length !== entry.scored.length || st.scored.some((n, i) => n !== entry.scored[i])) return true;
  if (!entry.scored.every((n) => isFile(path.join(root, n)))) return true;
  return stampHash(root, entry.scored) !== entry.hash;
}

function changedNames(entry, st) {
  const before = entry.files || {};
  const keys = new Set([...Object.keys(before), ...Object.keys(st.files)]);
  const names = new Set();
  for (const k of keys) {
    if (before[k] !== st.files[k]) names.add(k.startsWith(PROCESS_KEY) ? PROCESS_PATH : k);
  }
  return [...names].sort();
}

// The bar file, read once: absent is no bar; a file that cannot be read or parsed is the named line, never a throw.
function readBarFile(root) {
  let text;
  try {
    text = fs.readFileSync(path.join(root, BAR_PATH), 'utf8');
  } catch (err) {
    if (err && err.code === 'ENOENT') return { ok: true, bar: null };
    return { ok: false, error: (err && err.code) || 'an error' };
  }
  return readBar(text);
}

function checkStamp(root, { rows = ROUTE_ROWS } = {}) {
  const read = readStampFile(root);
  // The tool refuses to score over a stamp it cannot read, so the remedy is to restore the file first.
  if (!read.ok) return { ok: false, errors: [`${read.error}. Restore it from git (git checkout -- ${STAMP_PATH}), then ${RERUN}`] };
  if (read.stamps === null) return { ok: false, errors: [`${STAMP_PATH} does not exist: ${RERUN}`] };
  const stamps = read.stamps;
  const b = readBarFile(root);
  if (!b.ok) return { ok: false, errors: [`scored-stamp · ${BAR_PATH} cannot be read: ${b.error}`] };
  const bar = b.bar;
  const errors = [];
  const covered = new Set();
  for (const row of Object.values(rows)) for (const name of rowFiles(root, row)) covered.add(name);
  const all = [];
  for (const d of SCORED_DIRS) walk(root, d, all);
  for (const name of all.sort()) {
    if (!covered.has(name)) errors.push(`${name} is scored by no route: add it to a route's row in tools/engine-replay-score/stamp.js`);
  }
  for (const route of Object.keys(rows)) {
    const entry = own(stamps.routes, route);
    // A route with no stamp yet needs none to change. One with earlier stamps but no current one lost its stamp.
    if (!entry) {
      if ((own(stamps.history, route) || []).length > 0) {
        errors.push(`scored-stamp · the ${route} route has earlier stamps in its history but no current stamp: ${RESTORE}, or score it:  node tools/engine-replay-score.js <the replay set> --route ${route}`);
      }
      continue;
    }
    const st = routeState(root, route, { rows });
    if (entry.legacy) {
      if (legacyChanged(root, entry, st)) errors.push(...message(`the scored files of the ${route} route changed after its last score`, route, stamps, bar));
      continue;
    }
    const names = changedNames(entry, st);
    if (names.length > 0) errors.push(...message(`${names.join(', ')} changed after the last score of the ${route} route`, route, stamps, bar));
    else if (entry.hash !== st.hash) errors.push(...message(`the scored files of the ${route} route changed after its last score`, route, stamps, bar));
    // A run on another route's items is kept for the comparison only: it does not stamp this route's own files.
    else if (!entry.runs.some((r) => r.items === route)) errors.push(...message(`the stamp of the ${route} route holds no run on its own ${route} items`, route, stamps, bar));
  }
  return { ok: errors.length === 0, errors };
}

module.exports = {
  STAMP_PATH, BAR_PATH, ROUTE_ROWS, processPart, routeState, scoredFiles, stampHash, checkStamp,
  readStampFile, writeStampFile, recordRun, attemptRefusal, runOf, cacheShare,
};
