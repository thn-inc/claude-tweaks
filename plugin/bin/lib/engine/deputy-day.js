'use strict';
// The deputy's day (#6815): the points its own calls and the trips they started cost today, and the two warnings over the
// last 7 UTC days. Nothing here multiplies by a weight: points come from baseline.js' pointsOf, as report.js' do.
//   isCall, weighs, blockPoints, pointsToday   what a call and a trip cost, per UTC day (weighs: whether a model has a weight to cost it by)
//   answersByCause                     the distinct items the deputy answered or passed on, by kind of hold and by failing test, and the warnings
//   readWeights, readEvents            weights.json (through report.js' readJson) and this machine's events.jsonl, read as the stand-in's day reads it
// Load order: report.js requires this module at its top and assigns module.exports at its end, so report is required inside
// the functions that use it, never here at the top.
const path = require('node:path');
const baseline = require('./baseline');
const files = require('./files');
const shapes = require('./shapes');
const { dayOf } = require('./stand-in');

const KIND_WARNING = '! the same kind of hold in 3 or more items: look for one cause before more are answered';
const FAILING_WARNING = '! the same failing test in 3 or more items: likely a defect in the setup, not in the items';
const WARN_AT = 3;

// A deputy call: its answer, the hold it passed on or failed on, or the call a restart cut off.
const isCall = (e) => Boolean(e) && (
  (e.kind === 'decided' && e.by === 'deputy')
  || (e.kind === 'held' && e.deputy !== null && typeof e.deputy === 'object')
  || (e.kind === 'interrupted' && e.station === 'deputy' && e.step === 'call'));

// The points of one worker block; a block with no tokens, or a model nobody weighed, costs nothing.
function blockPoints(worker, weights) {
  if (worker === null || typeof worker !== 'object') return 0;
  return baseline.pointsOf(require('./report').blockTokens(worker), weights);
}

// Whether weights.json has an entry for a model's family (or, for an id that is no family's, for the id): a call on a model nobody
// weighed would cost nothing, so the day's limit could never stop it.
const weighs = (model, weights) => weights !== null && typeof weights === 'object' && baseline.weightedKeys({ [baseline.familyOf(model) || String(model)]: true }, weights).length > 0;

const itemKey = (e) => `${e.repo}#${e.item}`;

// events (every item's, in file order) -> { own, trips, total } of `today`'s UTC date, each block worth `cost(worker)`:
// blockPoints with `weights`, unless a caller with no weights hands in its own (the report's token count). own: the worker blocks of the deputy's
// calls. trips: every other worker block whose item's newest earlier `decided` is the deputy's, up to the next `decided`.
function pointsToday({ events, weights, today, cost = (worker) => blockPoints(worker, weights) }) {
  let own = 0;
  let trips = 0;
  const lastBy = new Map();
  for (const e of events) {
    if (!e || typeof e !== 'object') continue;
    const key = itemKey(e);
    const call = isCall(e);
    if (e.worker && typeof e.at === 'string' && dayOf(e.at) === today) {
      if (call) own += cost(e.worker);
      else if (lastBy.get(key) === 'deputy') trips += cost(e.worker);
    }
    if (e.kind === 'decided') lastBy.set(key, e.by);
  }
  return { own, trips, total: own + trips };
}

const firstLine = (list) => {
  if (!Array.isArray(list) || typeof list[0] !== 'string') return null;
  const line = list[0].split(/\r?\n/)[0].trim();
  return line === '' ? null : line;
};

// events, `since`: a UTC date (`YYYY-MM-DD`); every event of that UTC date or later counts.
// byKind: the deputy's answers, by the hold's kind. passedByKind: its passes, by the hold's kind. byFailing: its answers, its
// passes and its refused run-agains, by the first line of `failing`. All three are the number of distinct items.
function answersByCause({ events, since }) {
  if (typeof since !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(since)) throw new TypeError(`answersByCause needs a UTC date as since, got ${String(since)}`);
  const kinds = new Map();
  const passed = new Map();
  const failing = new Map();
  const add = (map, name, key) => { if (!map.has(name)) map.set(name, new Set()); map.get(name).add(key); };
  for (const e of events) {
    if (!e || typeof e !== 'object' || typeof e.at !== 'string') continue;
    const day = dayOf(e.at);
    if (day === null || day < since) continue;
    const key = itemKey(e);
    let list = null;
    if (e.kind === 'decided' && e.by === 'deputy') {
      if (typeof e.hold === 'string') add(kinds, e.hold, key);
      list = e.failing;
    } else if (e.kind === 'held' && e.deputy !== null && typeof e.deputy === 'object' && (e.deputy.outcome === 'passed' || e.deputy.outcome === 'refused')) {
      list = e.deputy.failing;
      if (e.deputy.outcome === 'passed' && typeof e.reason === 'string') add(passed, e.reason, key);
    } else continue;
    const line = firstLine(list);
    if (line !== null) add(failing, line, key);
  }
  const count = (map) => Object.fromEntries([...map].map(([k, items]) => [k, items.size]));
  const byKind = count(kinds);
  const passedByKind = count(passed);
  const byFailing = count(failing);
  const warnings = [];
  if (Object.values(byKind).some((n) => n >= WARN_AT)) warnings.push(KIND_WARNING);
  if (Object.values(byFailing).some((n) => n >= WARN_AT)) warnings.push(FAILING_WARNING);
  return { byKind, passedByKind, byFailing, warnings };
}

// weights.json of the engine's folder -> { ok: weights } | { missing: true } | { invalid: text }
function readWeights(dir) {
  return require('./report').readJson(files.readText(path.join(dir, 'weights.json')), shapes.validateWeights);
}

// This machine's events.jsonl, every line that parses, in file order.
const readEvents = (dir) => shapes.parseEventLines(files.readText(path.join(dir, 'events.jsonl')) || '').map((l) => l.event).filter(Boolean);

module.exports = { KIND_WARNING, FAILING_WARNING, isCall, weighs, blockPoints, pointsToday, answersByCause, readWeights, readEvents };
